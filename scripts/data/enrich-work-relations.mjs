#!/usr/bin/env node
// Resumable, incremental offline enrichment tool that upgrades reviewed v2 name packs
// (memex.work-names/2) to v3 (minnex.work-names/3):
//
//   node scripts/data/enrich-work-relations.mjs --work an-egyptian-princess --skip-llm --dry-run
//   node scripts/data/enrich-work-relations.mjs --list-order
//   node scripts/data/enrich-work-relations.mjs --all --url <llm-url> --model <id> --cache <folder> [--verify] [--mode window|pair] [--gpu-lock <folder>] [--apps <Node apps folder>]
//
// What an enrichment pass does:
// 1. Removes resurrected non-name/demonym forms recorded in pack.removed (e.g. "Spartan", "Athenian").
// 2. Excludes paratext divisions (Prefaces/Introductions/Forewords/Notes) and never reads unit.footnotes.
// 3. Classifies places into spatialRole ('site' | 'river' | 'sea' | 'region' | 'country' | 'island')
//    from Wikidata P31 (when cached/fetched) or deterministic heuristics, setting approximate: true
//    whenever spatialRole !== 'site'.
// 4. Extracts person–place relations[] ('departed-from' | 'arrived-at' | 'passes-through' | 'located-at' |
//    'travels-to' | 'origin-of' | 'mentioned-with') with temporal/modal frame ('current' | 'flashback' |
//    'future' | 'hypothetical') and within-unit seq — storing ZERO raw prose quotes.
//    In --skip-llm mode, uses deterministic narrative/dialogue + motion/presence scoring; with --url
//    and --model, defaults to P10 contextual sliding-window extraction (P10-anchored-bins-nothink, with
//    optional --verify Pass 2 P10v verifier and chat_template_kwargs: { enable_thinking: false }), cached
//    per-window and per-batch in <cache>/<workId>/relations-p10.jsonl (--mode pair selects legacy P0).
// 5. Prioritizes --all and --list-order by language & historical age: Norwegian (no/nb/nn/nor/nob/nno)
//    and English (en/eng) works FIRST, sorted oldest historical setting first (BCE -> earliest CE ->
//    modern), followed by other languages sorted oldest historical setting first.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { LineCache } from './build-cache.mjs'
import { chat, nodeEndpoint, routeFunctions } from './memex-node-chat.mjs'
import { isApproximateRole, spatialRoleOfItem, wikidataClient } from './wikidata-names.mjs'
import { readInstalledEdition } from './work-text.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../../server/corpus/historical-literature-works.mjs'
import * as nameReading from '../../server/corpus/name-reading.mjs'
import { compileNameClaims, findNameClaims, formIsPrinted, isNameForm } from '../../server/corpus/prose-names.mjs'
import {
  NAME_PACK_BUILDER_V3,
  NAME_PACK_FORMAT_V3,
  NAME_PACK_LISTS,
  PERSON_PLACE_RELATION_ROLES,
  PLACE_SPATIAL_ROLES,
  RELATION_CONFIDENCES,
  RELATION_FRAMES,
  unprintedForms,
  validatePack,
} from '../../server/corpus/work-names.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'
import { currentStudyPaths } from '../../server/study-paths.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_REVIEWED_DIR = join(root, 'reviewed-sources', 'work-names')

// ---- 1. Corpus priority ordering (Norwegian & English first, oldest historical setting first) ---------------

export const PRIORITY_LANGUAGES = Object.freeze(new Set(['no', 'nb', 'nn', 'nor', 'nob', 'nno', 'en', 'eng']))

export function normalizeLanguageCode(code) {
  return String(code ?? '').trim().toLowerCase().split(/[-_]/u)[0]
}

export function isPriorityLanguage(code) {
  return PRIORITY_LANGUAGES.has(normalizeLanguageCode(code))
}

/** Formats an astronomical year (0 = 1 BCE, -527 = 528 BCE, 1 = 1 CE) concisely for CLI output. */
export function formatHistoricalYear(year) {
  if (!Number.isFinite(year)) return 'unknown'
  return year <= 0 ? `${1 - year} BCE` : `${year} CE`
}

/**
 * Resolves priority metadata for a work from the corpus registry/catalog and optional loaded pack.
 * Tier 0: Norwegian (`no`/`nb`/`nn`/`nor`/`nob`/`nno`) and English (`en`/`eng`).
 * Tier 1: All other languages.
 */
export function workPriorityMetadata(workId, { pack = null, works = HISTORICAL_LITERATURE_WORKS, catalog = releaseResourceCatalog } = {}) {
  const work = works.find((candidate) => candidate.id === workId) ?? null
  const resource = catalog.find((candidate) => candidate.validator?.workId === workId || candidate.id === workId) ?? null
  const edition = work?.editions?.find((candidate) => candidate.id === pack?.editionId) ?? work?.editions?.[0] ?? null
  const language = normalizeLanguageCode(edition?.language ?? resource?.language ?? work?.originalLanguage ?? '')
  const startYear = Number.isInteger(resource?.shelf?.startYear)
    ? resource.shelf.startYear
    : Number.isInteger(pack?.setting?.startYear)
      ? pack.setting.startYear
      : Infinity
  const endYear = Number.isInteger(resource?.shelf?.endYear)
    ? resource.shelf.endYear
    : Number.isInteger(pack?.setting?.endYear)
      ? pack.setting.endYear
      : startYear
  return {
    workId,
    title: work?.title ?? resource?.title ?? workId,
    language: language || 'unknown',
    tier: isPriorityLanguage(language) ? 0 : 1,
    startYear,
    endYear,
  }
}

/**
 * Sorts works so Norwegian & English works run first (oldest historical setting first: furthest BCE ->
 * earliest CE -> modern), followed by all other languages sorted oldest historical setting first.
 */
export function prioritizeWorks(items) {
  return [...items].sort((left, right) => {
    const leftTier = left.tier ?? (isPriorityLanguage(left.language) ? 0 : 1)
    const rightTier = right.tier ?? (isPriorityLanguage(right.language) ? 0 : 1)
    if (leftTier !== rightTier) return leftTier - rightTier
    const leftStart = Number.isFinite(left.startYear) ? left.startYear : Infinity
    const rightStart = Number.isFinite(right.startYear) ? right.startYear : Infinity
    if (leftStart !== rightStart) return leftStart - rightStart
    const leftEnd = Number.isFinite(left.endYear) ? left.endYear : Infinity
    const rightEnd = Number.isFinite(right.endYear) ? right.endYear : Infinity
    if (leftEnd !== rightEnd) return leftEnd - rightEnd
    return String(left.workId ?? '').localeCompare(String(right.workId ?? ''))
  })
}

// ---- 2. Paratext detection ----------------------------------------------------------------------------------

const PARATEXT_SLUG_SEGMENT_RE = /^(?:preface|prefatory|foreword|introduction|introducci[oó]n|introductory$|introductory[-_ ]note|translator(?:-?s)?[-_ ](?:preface|introduction|note)|author(?:-?s)?[-_ ](?:preface|introduction|note|epistle)|editor(?:-?s)?[-_ ](?:preface|introduction|note)|publisher(?:-?s)?[-_ ]note|note[-_ ]by|note[-_ ]on[-_ ]the|dedication|dedicatory[-_ ]epistle|subscribers[-_ ]?names|list[-_ ]of[-_ ]subscribers|advertisement|appendix|appendices|vocabulary|glossary|footnotes|endnotes|notes|bibliography|list[-_ ]of[-_ ](?:the[-_ ])?(?:more[-_ ]important[-_ ]|principal[-_ ]|more[-_ ]recent[-_ ])?(?:works|books|sources|references|authorities|dissertations|articles|illustrations|maps|plates)|works[-_ ](?:referred[-_ ]to|cited|consulted)|concerning[-_ ]the[-_ ](?:translation|original|edition|text)|dissertations[-_ ]on|articles[-_ ]on|original[-_ ]arrangement|contents$|table[-_ ]of[-_ ]contents|chronology$|index$|errata$|colophon$|abbreviations$|postscript$|biographical[-_ ]sketch|front[-_ ]matter)(?:$|[-_ ])/iu
const PARATEXT_TITLE_RE = /^(?:preface\b|prefatory\s+(?:note|remarks|observations|notice)\b|preliminary\s+(?:remarks|notes?|observations|notice|essay|sketch)\b|foreword\b|introduction\b|introducci[oó]n\b|introductory(?:\s+(?:note|remarks|observations|notice|essay)\b|\.?$)|translator['’]?s\s+(?:preface|introduction|note)\b|author['’]?s\s+(?:preface|introduction|note|epistle)\b|editor['’]?s\s+(?:preface|introduction|note)\b|publisher['’]?s\s+note\b|note\s+by\b|note\s+on\s+the\b|dedication\b|dedicatory\s+epistle\b|subscribers['’]?\s+names\b|advertisement\b|appendix\b|appendices\b|(?:a\s+)?vocabulary\b|glossary\b|footnotes\b|endnotes\b|bibliography\b|list\s+of\s+(?:the\s+)?(?:more\s+important|principal|more\s+recent)?\s*(?:works|books|sources|references|authorities|dissertations|articles|illustrations|maps|plates|subscribers)\b|a\s+list\s+of\s+(?:the\s+)?(?:more\s+important|principal|more\s+recent)?\s*(?:works|books|sources|references|authorities|dissertations|articles|subscribers)\b|works\s+(?:referred\s+to|cited|consulted)\b|concerning\s+the\s+(?:translation|original|edition|text)\b|the\s+original\s+arrangement\b|table\s+of\s+contents\b|contents\s*\.?$|chronology\s+of\b|index\s*\.?$|errata\b|abbreviations\b|postscript\s*\.?$)/iu

/** Whether a chapter slug (e.g. `preface-to-the-second-german-edition`, `v2/editor-s-preface`) is paratext. */
export function isParatextSlug(slug) {
  const raw = String(slug ?? '').trim()
  if (!raw) return false
  if (typeof nameReading.isParatextDivision === 'function' && nameReading.isParatextDivision({ slug: raw })) return true
  const parts = raw.split('/')
  return parts.some((segment) => PARATEXT_SLUG_SEGMENT_RE.test(segment))
}

/** Whether a parsed book/division is editorial paratext (Prefaces, Introductions, Forewords, Notes). */
export function isParatextDivision(book) {
  if (!book) return false
  if (book.paratext === true) return true
  if (typeof nameReading.isParatextDivision === 'function' && nameReading.isParatextDivision(book)) return true
  if (isParatextSlug(book.slug)) return true
  if (typeof book.title === 'string' && PARATEXT_TITLE_RE.test(book.title.trim())) return true
  return false
}

export function isParatextUnitAddress(address, paratextSlugs = null) {
  const slash = String(address ?? '').lastIndexOf('/')
  const chapter = slash >= 0 ? address.slice(0, slash) : String(address ?? '')
  if (paratextSlugs?.has(chapter)) return true
  return isParatextSlug(chapter)
}

// ---- 3. Resurrected removed-form cleanup --------------------------------------------------------------------

// Reasons in pack.removed that mean the form itself is a title, common noun, or demonym (never a valid entity form).
export const REJECTED_REMOVED_KINDS = Object.freeze(new Set([
  'a title on its own',
  'no name',
  'a title written before names',
  'a title in the plural',
  'other',
]))

/**
 * Removes forms resurrected by the v2 capital-letter miner bug (forms that stage 2 already rejected into
 * `pack.removed` with a non-name reason). Drops an entry when all of its forms were resurrected; strips
 * only the resurrected alias when the entry retains legitimate printed forms.
 */
export function pruneResurrectedForms(pack) {
  const rejectedForms = new Set(
    (pack.removed ?? [])
      .filter((entry) => entry && REJECTED_REMOVED_KINDS.has(entry.kind) && typeof entry.label === 'string')
      .map((entry) => entry.label),
  )
  const removedEntries = []
  const prunedForms = []
  if (rejectedForms.size === 0) return { pack: structuredClone(pack), removedEntries, prunedForms }

  const next = structuredClone(pack)
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    const surviving = []
    for (const entry of next[list] ?? []) {
      const keptForms = entry.matchNames.filter((form) => !rejectedForms.has(form))
      const droppedForms = entry.matchNames.filter((form) => rejectedForms.has(form))
      if (droppedForms.length === 0) {
        surviving.push(entry)
        continue
      }
      if (keptForms.length === 0) {
        removedEntries.push({ kind: entry.kind, key: entry.key, label: entry.label, forms: droppedForms })
        continue
      }
      prunedForms.push({ kind: entry.kind, key: entry.key, label: entry.label, forms: droppedForms })
      entry.matchNames = keptForms
      if (!keptForms.includes(entry.label)) entry.label = keptForms[0]
      if (Array.isArray(entry.notNames)) {
        const validNotNames = entry.notNames.filter((phrase) => keptForms.some((form) => phrase.length > form.length && formIsPrinted(phrase, form)))
        if (validNotNames.length > 0) entry.notNames = validNotNames
        else delete entry.notNames
      }
      surviving.push(entry)
    }
    next[list] = surviving
  }
  return { pack: next, removedEntries, prunedForms }
}

// ---- 4. Place spatialRole classification (Wikidata P31 + offline heuristics) -------------------------------

const SPATIAL_ROLE_SET = new Set(PLACE_SPATIAL_ROLES)

// Well-known historical & world QIDs for fast zero-network --skip-llm classification.
const KNOWN_QID_SPATIAL_ROLES = Object.freeze({
  // Rivers
  Q3392: 'river', // Nile
  Q34589: 'river', // Euphrates
  Q35591: 'river', // Tigris
  Q5089: 'river', // Ganges
  Q7348: 'river', // Indus
  Q257785: 'river', // Halys / Kızılırmak
  Q217466: 'river', // Sangarius / Sakarya
  Q684421: 'river', // Thermodon
  Q1653: 'river', // Danube
  Q584: 'river', // Rhine
  Q19686: 'river', // Thames
  Q1471: 'river', // Seine
  Q13712: 'river', // Tiber
  Q626: 'river', // Volga
  Q1469: 'river', // Loire
  Q602: 'river', // Rhône
  Q1644: 'river', // Elbe
  Q552: 'river', // Oder
  Q548: 'river', // Vistula
  Q49104: 'river', // Rubicon
  Q1497: 'river', // Mississippi
  Q3783: 'river', // Amazon
  Q3542: 'river', // Niger
  Q3503: 'river', // Congo
  Q40059: 'river', // Jordan
  Q191529: 'river', // Orontes
  Q3549: 'river', // Amu Darya / Oxus
  Q483272: 'river', // Syr Darya / Jaxartes
  Q40855: 'river', // Dnieper
  Q1229: 'river', // Don
  Q14309: 'river', // Po
  Q10965: 'river', // Ebro
  Q14294: 'river', // Tagus
  Q14305: 'river', // Guadalquivir
  Q80011: 'river', // Berezina
  Q3554: 'river', // Yellow River
  Q5413: 'river', // Yangtze
  // Seas, oceans, gulfs, straits, lakes
  Q23406: 'sea', // Red Sea
  Q4918: 'sea', // Mediterranean Sea
  Q34575: 'sea', // Aegean Sea
  Q166: 'sea', // Black Sea
  Q5484: 'sea', // Caspian Sea
  Q545: 'sea', // Baltic Sea
  Q1693: 'sea', // North Sea
  Q97: 'sea', // Atlantic Ocean
  Q98: 'sea', // Pacific Ocean
  Q1239: 'sea', // Indian Ocean
  Q13924: 'sea', // Adriatic Sea
  Q37495: 'sea', // Ionian Sea
  Q38882: 'sea', // Tyrrhenian Sea
  Q34675: 'sea', // Persian Gulf
  Q6514: 'sea', // Dardanelles / Hellespont
  Q35958: 'sea', // Bosphorus
  Q35367: 'sea', // Sea of Marmara
  Q34640: 'sea', // English Channel
  Q23703: 'sea', // Arabian Sea
  Q38684: 'sea', // Dead Sea
  Q126982: 'sea', // Sea of Galilee
  Q5513: 'sea', // Lake Baikal
  Q5505: 'sea', // Lake Victoria
  // Countries, empires, kingdoms, realms
  Q79: 'country', // Egypt
  Q83311: 'country', // Persia / Iran (historical)
  Q794: 'country', // Iran
  Q11772: 'country', // Ancient Greece / Hellas
  Q41: 'country', // Greece
  Q620765: 'country', // Lydia
  Q3853673: 'country', // Media
  Q1016: 'country', // Libya
  Q48685: 'country', // Kingdom of Judah
  Q208475: 'country', // Edom
  Q193896: 'country', // Malta (historical/state)
  Q233: 'country', // Malta
  Q142: 'country', // France
  Q29: 'country', // Spain
  Q38: 'country', // Italy
  Q183: 'country', // Germany
  Q159: 'country', // Russia
  Q20: 'country', // Norway
  Q34: 'country', // Sweden
  Q35: 'country', // Denmark
  Q189: 'country', // Iceland
  Q145: 'country', // United Kingdom
  Q21: 'country', // England
  Q22: 'country', // Scotland
  Q25: 'country', // Wales
  Q27: 'country', // Ireland
  Q36: 'country', // Poland
  Q43: 'country', // Turkey
  Q40: 'country', // Austria
  Q28: 'country', // Hungary
  Q55: 'country', // Netherlands
  Q31: 'country', // Belgium
  Q39: 'country', // Switzerland
  Q45: 'country', // Portugal
  Q148: 'country', // China
  Q17: 'country', // Japan
  Q668: 'country', // India
  Q408: 'country', // Australia
  Q30: 'country', // United States
  Q928: 'country', // Philippines
  Q258: 'country', // South Africa
  Q115: 'country', // Ethiopia
  Q1049: 'country', // Sudan
  Q858: 'country', // Syria
  Q796: 'country', // Iraq
  Q2277: 'country', // Roman Empire
  Q17167: 'country', // Roman Republic
  Q12544: 'country', // Byzantine Empire
  Q12560: 'country', // Ottoman Empire
  Q389688: 'country', // Achaemenid Empire
  Q83958: 'country', // Macedonia
  Q38872: 'country', // Prussia
  Q172107: 'country', // Polish–Lithuanian Commonwealth
  Q131964: 'country', // Austrian Empire
  Q34266: 'country', // Russian Empire
  Q70972: 'country', // Kingdom of France
  Q179876: 'country', // Kingdom of England
  Q2196956: 'country', // Kingdom of Norway
  // Islands & archipelagos
  Q34374: 'island', // Crete
  Q156882: 'island', // Samos
  Q644636: 'island', // Cyprus (island)
  Q229: 'island', // Cyprus
  Q128087: 'island', // Lesbos
  Q188527: 'island', // Naxos
  Q19740031: 'island', // Sardinia (ancient)
  Q1462: 'island', // Sardinia
  Q4951156: 'island', // Sicily (ancient)
  Q1460: 'island', // Sicily
  Q216768: 'island', // Astypalaea
  Q13526212: 'island', // Ikaria
  Q2696558: 'island', // Pharos
  Q245062: 'island', // Philae
  Q43048: 'island', // Rhodes
  Q14112: 'island', // Corsica
  Q179210: 'island', // Chios
  Q173096: 'island', // Delos
  Q184775: 'island', // Ithaca
  Q223: 'island', // Greenland
  Q23666: 'island', // Great Britain
  Q22890: 'island', // Ireland (island)
  Q42000: 'island', // Tahiti
  Q34497: 'island', // Saint Helena
  Q45328: 'island', // Elba
  // Regions, historical regions, provinces, mountain ranges, continents
  Q12824780: 'region', // Asia Minor / Anatolia
  Q51614: 'region', // Anatolia
  Q221353: 'region', // Arabia
  Q620874: 'region', // Ionia
  Q41642: 'region', // Phoenicia
  Q132646: 'region', // Bactria
  Q122443: 'region', // Attica
  Q28227: 'region', // Barbary
  Q12837: 'region', // Iberian Peninsula / Iberia
  Q2250397: 'region', // Lower Italy / Southern Italy
  Q11767: 'region', // Mesopotamia
  Q135028: 'region', // Nubia
  Q621672: 'region', // Pontus
  Q768515: 'region', // Thebais
  Q484725: 'region', // Alborz / Elburs mountain range
  Q38060: 'region', // Gaul
  Q62646: 'region', // Germania
  Q46: 'region', // Europe
  Q48: 'region', // Asia
  Q15: 'region', // Africa
  Q49: 'region', // North America
  Q18: 'region', // South America
  Q6583: 'region', // Sahara
  Q1286: 'region', // Alps
  Q12831: 'region', // Pyrenees
  Q18869: 'region', // Caucasus
  Q7779: 'region', // Peloponnese
  Q103945: 'region', // Thessaly
  Q169835: 'region', // Thrace
  Q620864: 'region', // Phrygia
  Q193377: 'region', // Cappadocia
  Q200037: 'region', // Cilicia
  Q207671: 'region', // Caria
  Q193353: 'region', // Lycia
  Q213679: 'region', // Syria (historical region)
  Q23792: 'region', // Palestine
  Q173090: 'region', // Galilee
  Q483134: 'region', // Judea
  Q131210: 'region', // Crimea
  Q212: 'country', // Ukraine
  Q179876: 'country', // Kingdom of England
  Q186096: 'region', // Normandy
  Q12130: 'region', // Brittany
  Q1179: 'region', // Aquitaine
  Q1173: 'region', // Burgundy
  Q10309: 'region', // Gascony
  Q16641: 'region', // Provence
  Q1273: 'region', // Tuscany
  Q1210: 'region', // Lombardy
  Q5783: 'region', // Andalusia
  Q5705: 'region', // Catalonia
  Q5765: 'region', // Castile
  Q4040: 'region', // Aragon
  Q172579: 'region', // Silesia
  Q105492: 'region', // Pomerania
  Q37490: 'region', // Siberia
})

const KNOWN_RIVER_NAMES_RE = /^(?:(?:the\s+)?(?:river\s+)?(?:nile|euphrates|tigris|ganges|indus|halys|sangarius|thermodon|danube|rhine|thames|seine|tiber|volga|loire|rh[oô]ne|elbe|oder|vistula|rubicon|mississippi|amazon|niger|congo|orontes|oxus|jaxartes|dnieper|berezina|ebro|tagus|guadalquivir|meuse|moselle|scheldt|garonne|marne|somme|niemen|niem[eé]n|dvina|ural|ob|yenisei|lena|mekong|yangtze|hwang-ho)|.+\s+(?:river|brook|creek|stream|canal)|(?:river|r[ií]o|fleuve|fluss|elv)\s+.+)$/iu
const KNOWN_SEA_NAMES_RE = /^(?:(?:the\s+)?(?:red\s+sea|black\s+sea|dead\s+sea|caspian(?:\s+sea)?|mediterranean(?:\s+sea)?|aegean(?:\s+sea)?|adriatic(?:\s+sea)?|ionian\s+sea|baltic(?:\s+sea)?|north\s+sea|atlantic(?:\s+ocean)?|pacific(?:\s+ocean)?|indian\s+ocean|english\s+channel|persian\s+gulf|hellespont|bosph?orus|propontis|euxine|skagerrak|kattegat)|.+\s+(?:sea|ocean|gulf|strait|straits|bay|lake|fjord|sound|channel)|(?:sea|gulf|bay|lake|strait)\s+of\s+.+)$/iu
const KNOWN_ISLAND_NAMES_RE = /^(?:(?:the\s+)?(?:crete|samos|cyprus|lesbos|rhodes|naxos|chios|delos|ithaca|sardinia|sicily|corsica|iceland|greenland|tahiti|elba|astypalaea|ikaria|pharos|philae|st\.?\s+helena|saint\s+helena)|.+\s+(?:island|islands|isle|isles|archipelago)|(?:island|isle)\s+of\s+.+)$/iu
const KNOWN_COUNTRY_NAMES_RE = /^(?:(?:the\s+)?(?:egypt|persia|greece|hellas|lydia|media|libya|judah|edom|france|spain|italy|germany|russia|norway|sweden|denmark|england|scotland|wales|ireland|poland|turkey|austria|hungary|holland|netherlands|belgium|switzerland|portugal|china|japan|india|australia|ethiopia|syria|prussia|macedonia|macedon|bohemia|bavaria|saxony|venice|muscovy|tartary|abyssinia)|.+\s+(?:empire|kingdom|republic|principality|duchy|sultanate|caliphate|commonwealth)|(?:kingdom|empire|republic|duchy|principality)\s+of\s+.+)$/iu
const KNOWN_REGION_NAMES_RE = /^(?:(?:the\s+)?(?:asia\s+minor|anatolia|arabia|ionia|phoenicia|bactria|attica|barbary|iberia|lower\s+italy|upper\s+egypt|lower\s+egypt|mesopotamia|nubia|pontus|thebais|gaul|germania|europe|asia|africa|sahara|alps|pyrenees|caucasus|elburs|peloponnese|thessaly|thrace|phrygia|cappadocia|cilicia|caria|lycia|galilee|judea|palestine|crimea|normandy|brittany|aquitaine|burgundy|gascony|provence|tuscany|lombardy|andalusia|catalonia|castile|aragon|silesia|siberia|ukraine|scandinavia|britain|britannia|hispania|gallia|italia|levant|maghreb|orient|west\s+indies|east\s+indies)|.+\s+(?:region|province|peninsula|desert|mountains|range|valley|plain|steppe|delta|satrapy|coast|highlands|lowlands))$/iu

/** Deterministic offline spatialRole heuristic for a place entry (used in --skip-llm or when Wikidata P31 isn't fetched). */
export function classifyPlaceHeuristic(entry) {
  if (SPATIAL_ROLE_SET.has(entry?.spatialRole)) return entry.spatialRole
  const featureId = entry?.point?.featureId ?? ''
  if (/^country:/u.test(featureId)) return 'country'
  if (/^region:/u.test(featureId)) return 'region'
  const qid = entry?.identity?.qid ?? (/^wikidata:(Q\d+)$/u.exec(featureId)?.[1] ?? null)
  if (qid && KNOWN_QID_SPATIAL_ROLES[qid]) return KNOWN_QID_SPATIAL_ROLES[qid]
  const names = [entry?.label, ...(entry?.matchNames ?? [])].filter((name) => typeof name === 'string')
  for (const name of names) {
    if (KNOWN_RIVER_NAMES_RE.test(name)) return 'river'
    if (KNOWN_SEA_NAMES_RE.test(name)) return 'sea'
  }
  for (const name of names) {
    if (KNOWN_COUNTRY_NAMES_RE.test(name)) return 'country'
    if (KNOWN_ISLAND_NAMES_RE.test(name)) return 'island'
    if (KNOWN_REGION_NAMES_RE.test(name)) return 'region'
  }
  if (entry?.approximate === true) return 'country'
  return 'site'
}

/**
 * Classifies every place entry in `places`, mutating clones with `spatialRole` and `approximate`.
 * When `fetchWikidata` is true and a `wikidata` client is given, batch-fetches P31 classes from Wikidata
 * (cached on disk via LineCache) and falls back to `classifyPlaceHeuristic` when no QID is present.
 */
export async function classifyPlaces(places, { wikidata = null, fetchWikidata = false, languages = ['en'] } = {}) {
  const byQid = new Map()
  if (fetchWikidata && wikidata) {
    const qids = [...new Set(places.map((place) => place.identity?.qid).filter((qid) => typeof qid === 'string' && /^Q\d+$/u.test(qid)))]
    if (qids.length > 0) {
      const items = await wikidata.items(qids, languages)
      for (const item of items) byQid.set(item.qid, item)
    }
  }
  const roleCounts = Object.fromEntries(PLACE_SPATIAL_ROLES.map((role) => [role, 0]))
  let approximateCount = 0
  const classified = places.map((place) => {
    const item = place.identity?.qid ? byQid.get(place.identity.qid) : null
    const role = item ? spatialRoleOfItem(item) : classifyPlaceHeuristic(place)
    const approximate = isApproximateRole(role)
    roleCounts[role] = (roleCounts[role] ?? 0) + 1
    if (approximate) approximateCount += 1
    const copy = { ...place, spatialRole: role }
    if (approximate) copy.approximate = true
    else delete copy.approximate
    return copy
  })
  return { places: classified, roleCounts, approximateCount }
}

// ---- 5. Sentence splitting, dialogue ranges & deterministic relation scoring --------------------------------

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'st', 'prof', 'gen', 'col', 'capt', 'lt', 'sgt', 'maj', 'adm', 'rev', 'hon',
  'sr', 'jr', 'no', 'vol', 'ch', 'chap', 'fig', 'pp', 'ed', 'tr', 'vs', 'etc', 'eg', 'ie', 'cf', 'viz',
  'm', 'mme', 'mlle', 'mm', 'd', 'dn', 'srta', 'v', 'fr', 'hr', 'herr', 'frau',
])

/**
 * Splits a reading unit into sentences with exact UTF-16 `start` and `end` offsets in `text`.
 * Avoids splitting on honorific abbreviations (`Mr.`, `St.`, `M.`) and single-letter initials (`A. v.`).
 */
export function splitSentences(text) {
  const raw = String(text ?? '')
  if (!raw.trim()) return []
  const sentences = []
  let start = 0
  while (start < raw.length && /\s/u.test(raw[start])) start += 1

  const boundary = /([.!?。！？…]+)(?:[”’"»」』)\]]*)/gu
  for (const match of raw.matchAll(boundary)) {
    const punct = match[1]
    const end = match.index + match[0].length
    const nextChar = raw[end]
    // Must be at end of text or followed by whitespace (except CJK fullwidth punctuation which needs no space).
    const cjkStop = /[。！？]/u.test(punct)
    if (!cjkStop && end < raw.length && !/\s/u.test(nextChar)) continue
    if (punct === '.') {
      const before = raw.slice(start, match.index)
      const wordMatch = /([\p{L}]+)$/u.exec(before)
      if (wordMatch) {
        const word = wordMatch[1]
        const lower = word.toLowerCase()
        if (ABBREVIATIONS.has(lower)) continue
        // Single-letter initial (e.g. "A. v. Humboldt", "H. Brugsch"): don't split before another capitalized word.
        if (word.length === 1 && /^\s+[\p{Lu}v]/u.test(raw.slice(end))) continue
      }
    }
    const piece = raw.slice(start, end)
    if (piece.trim().length > 0) {
      sentences.push({ index: sentences.length, start, end, text: piece })
    }
    start = end
    while (start < raw.length && /\s/u.test(raw[start])) start += 1
  }
  if (start < raw.length) {
    const tail = raw.slice(start).trimEnd()
    if (tail.length > 0) {
      sentences.push({ index: sentences.length, start, end: start + tail.length, text: tail })
    }
  }
  return sentences
}

/**
 * Finds direct-speech quotation ranges `[start, end]` inside a paragraph (`“...”`, `"..."`, `«...»`, `「...」`).
 * An unclosed opening quote at the start of a multi-paragraph speech extends to the end of the paragraph.
 */
export function dialogueRanges(text) {
  const raw = String(text ?? '')
  const ranges = []
  const pairs = [
    ['“', '”'],
    ['«', '»'],
    ['「', '」'],
    ['『', '』'],
    ['„', '“'],
  ]
  for (const [open, close] of pairs) {
    let from = -1
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i] === open && from === -1) from = i
      else if (raw[i] === close && from !== -1) {
        ranges.push([from, i + 1])
        from = -1
      }
    }
    if (from !== -1) ranges.push([from, raw.length])
  }
  // Straight double quotes "..."
  let straightOpen = -1
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '"') {
      if (straightOpen === -1) straightOpen = i
      else {
        ranges.push([straightOpen, i + 1])
        straightOpen = -1
      }
    }
  }
  if (straightOpen !== -1) ranges.push([straightOpen, raw.length])
  return ranges
}

export function isInDialogue(ranges, start, end) {
  return ranges.some(([from, to]) => start >= from && end <= to)
}

const ROLE_PRIORITY = Object.freeze({
  'departed-from': 5,
  'arrived-at': 5,
  'passes-through': 5,
  'travels-to': 4,
  'located-at': 3,
  'origin-of': 2,
  'mentioned-with': 1,
})
const CONFIDENCE_PRIORITY = Object.freeze({ high: 3, medium: 2, low: 1 })

const NON_PRESENCE_GENITIVE_RE = /\b(?:gods|goddess|laws|customs|manners|habits|wine|wines|gold|silver|ships|fleet|fleets|navy|army|armies|troops|soldiers|war|wars|battle|peace|treaty|news|tidings|rumours|rumors|ambassadors|envoys|messengers|letters|letter|message|messages|people|inhabitants|citizens|priests|merchants|women|men|language|tongue|art|arts|wisdom|learning|history|climate|sun|sky|air|soil|shores|borders|frontier|frontiers|coast|trade|wares|goods|products|fashion|style|costume|dress|speech)\s+of\s+(?:the\s+)?$/iu
const ORIGIN_PRE_PLACE_RE = /\b(?:born\s+(?:in|at)|native\s+of|citizen\s+of|hailing\s+from|hailed\s+from|comes?\s+from|came\s+originally\s+from|originally\s+from|exile\s+from|exiled\s+from|banished\s+from|son\s+of|daughter\s+of|king\s+of|queen\s+of|prince\s+of|princess\s+of|ruler\s+of|monarch\s+of|emperor\s+of|pharaoh\s+of|satrap\s+of|tyrant\s+of|governor\s+of|lord\s+of|lady\s+of|duke\s+of|duchess\s+of|earl\s+of|count\s+of|baron\s+of|bishop\s+of|archbishop\s+of|chief\s+of|sovereign\s+of|heir\s+of|throne\s+of|crown\s+of)\s+(?:the\s+)?$/iu
const ORIGIN_POST_PLACE_RE = /^\s+(?:is|was)\s+(?:my|his|her|our|their)\s+(?:home|homeland|native\s+(?:land|city|country|town|isle|island)|birthplace|fatherland|motherland|country)\b/iu
const TRAVEL_PRE_PLACE_RE = /\b(?:travell?ed|travell?ing|journeyed|journeying|voyaged|sailed|sailing|embarked|disembarked|landed|landing|arrived|arriving|reached|reaching|entered|entering|approached|neared|marched|marching|rode|riding|walked|walking|hastened|hurried|sped|fled|fleeing|escaped|escaping|retreated|retreating|returned|returning|went|gone|going|came|come|coming|set\s+out|set\s+sail|bound|headed|proceeded|advanced|crossed|crossing|passed|passing|departed|departing|left|leaving|quitted|quit|migrated|sent|conducted|escorted|brought|carried|led|accompanied|followed|pursued|repaired|betook\s+\w+\s+to|reiste|kom|dro|seilte|alla|arriva|partit|fue|lleg[oó]|sali[oó]|kam|zog)\b(?:\s+[\p{L}\p{M}'’-]+){0,6}\s+(?:to|into|toward|towards|for|at|in|from|through|across|over|beyond|upon|near|by|off\s+to|back\s+to|out\s+of|til|fra|[àa]|pour|de|nach)\s+(?:the\s+)?$/iu
const TRAVEL_TRANSITIVE_RE = /\b(?:reached|reaching|entered|entering|left|leaving|quitted|quit|approached|neared|crossed|crossing|visited|visiting|invaded|besieged|conquered|sacked|occupied|boarded)\s+(?:the\s+)?$/iu
const STRONG_LOCATED_RE = /\b(?:lived|living|dwelt|dwelled|dwelling|resided|residing|stayed|staying|remained|remaining|tarried|sojourned|lodged|waited|waiting|met|meeting|known|knew|stood|standing|sat|sitting|lay|lying|slept|rested|wintered|camped|encamped|stationed|posted|served|serving|ruled|reigned|died|perished|fell|buried|imprisoned|detained|found|discovered|seen|beheld|born\s+and\s+bred|bodde|levde|oppholdt\s+seg|demeurait|viv[ií]a)\b(?:\s+[\p{L}\p{M}'’-]+){0,5}\s+(?:in|at|on|upon|near|by|beside|before|within|outside|around|about|on\s+the\s+banks\s+of|i|på|ved|[àa]|en)\s+(?:the\s+)?$/iu
const COPULA_LOCATED_RE = /\b(?:was|were|is|are|had\s+been|has\s+been|being|still|now|then|already|here|there)\b(?:\s+[\p{L}\p{M}'’-]+){0,4}\s+(?:in|at|on|upon|near|by|beside|within|on\s+the\s+banks\s+of)\s+(?:the\s+)?$/iu
const SIMPLE_LOCATIVE_RE = /\b(?:in|at|upon|near|beside|on\s+the\s+banks\s+of|washed\s+by)\s+(?:the\s+)?$/iu
const NEGATION_RE = /\b(?:never|not|no\s+longer|scarcely|hardly|refused\s+to|forbade|forbidden\s+to|unable\s+to|cannot|could\s+not|would\s+not|did\s+not|will\s+not|shall\s+not|aldri|ikke)\b/iu
const COUNTERFACTUAL_RE = /\b(?:if|unless|would|should|could|might|may|will|shall|wish|wished|hope|hoped|dream|dreamed|suppose|imagine|promised|threatened|free\s+to|longing\s+for|had\s+[\p{L}'’-]+\s+been)\b/iu
const MENTION_CUE_RE = /\b(?:spoke|speaking|spoken|talked|talking|told|telling|said|saying|asked|replied|answered|heard|hearing|remembered|recalled|thought|dreamed|wrote|written|read|named|called|famous|celebrated|renowned|custom|habit|manner|fashion|wrought|made|woven|built|grown|imported|in\s+all|throughout\s+all|compare|compared|like|as\s+in|than\s+in|news\s+from|tidings\s+from|letter\s+from|ambassadors?\s+from|envoys?\s+from|war\s+(?:with|against))\b/iu

/**
 * Deterministic sentence-level classifier for one `(person, place)` span pair inside a unit.
 * Distinguishes physical travel (`travels-to`), physical presence (`located-at`), personal origin/title
 * (`origin-of`), and passive/dialogue/distant co-occurrence (`mentioned-with`).
 */
export function classifyRelationDeterministic(unitText, sentenceObj, pSpan, lSpan, { sameSentence = true, inDialogue = false } = {}) {
  if (!sameSentence || !sentenceObj) {
    return { role: 'mentioned-with', confidence: 'low' }
  }
  const sentStart = sentenceObj.start
  const sentText = sentenceObj.text
  const pRelStart = pSpan.start - sentStart
  const pRelEnd = pSpan.end - sentStart
  const lRelStart = lSpan.start - sentStart
  const lRelEnd = lSpan.end - sentStart

  const beforePlaceFull = sentText.slice(0, lRelStart)
  const beforePlaceWindow = beforePlaceFull.slice(Math.max(0, beforePlaceFull.length - 85))
  // Bound immediate clause window after a semicolon/em-dash/colon when testing direct verb attachment.
  const clauseCut = Math.max(beforePlaceWindow.lastIndexOf(';'), beforePlaceWindow.lastIndexOf('—'), beforePlaceWindow.lastIndexOf(':'))
  const beforePlace = clauseCut >= 0 ? beforePlaceWindow.slice(clauseCut + 1) : beforePlaceWindow
  const afterPlace = sentText.slice(lRelEnd, Math.min(sentText.length, lRelEnd + 55))

  const between = pRelEnd <= lRelStart
    ? sentText.slice(pRelEnd, lRelStart)
    : lRelEnd <= pRelStart
      ? sentText.slice(lRelEnd, pRelStart)
      : ''
  const distance = between.length

  // 1. Explicit non-presence genitives ("gods of Egypt", "laws of Sparta", "war with Persia").
  if (NON_PRESENCE_GENITIVE_RE.test(beforePlace)) {
    return { role: 'mentioned-with', confidence: 'medium' }
  }

  // 2. Direct personal origin epithet ("Phanes of Halicarnassus", "Athens is my home", "Amasis, King of Egypt").
  if (pRelEnd <= lRelStart && /^\s*,?\s*(?:the\s+)?(?:of|from)\s+(?:the\s+)?$/iu.test(between)) {
    return { role: 'origin-of', confidence: 'high' }
  }
  if (ORIGIN_POST_PLACE_RE.test(afterPlace) && distance <= 70) {
    return { role: 'origin-of', confidence: 'high' }
  }
  if (ORIGIN_PRE_PLACE_RE.test(beforePlace) && distance <= 70) {
    return { role: 'origin-of', confidence: inDialogue ? 'medium' : 'high' }
  }

  // 3. Check whether the verb phrase right before the place is negated or counterfactual/modal.
  const verbWindow = beforePlace.slice(Math.max(0, beforePlace.length - 55))
  const negated = NEGATION_RE.test(verbWindow)
  const counterfactual = COUNTERFACTUAL_RE.test(beforePlace)

  // 4. Physical travel / movement cues.
  if (!negated && !counterfactual && (TRAVEL_PRE_PLACE_RE.test(beforePlace) || TRAVEL_TRANSITIVE_RE.test(beforePlace))) {
    const direct = distance <= 90
    return { role: 'travels-to', confidence: !inDialogue && direct ? 'high' : 'medium' }
  }

  // 5. Explicit physical presence / residence cues ("known Phanes in Sais", "dwelt in Memphis").
  if (!negated && !counterfactual && STRONG_LOCATED_RE.test(beforePlace) && distance <= 100) {
    return { role: 'located-at', confidence: !inDialogue && distance <= 80 ? 'high' : 'medium' }
  }

  // 6. Copula + locative ("Phanes was in Babylon", "Nitetis is at Sais") or close narrative `in/at <Place>`.
  if (!negated && !counterfactual && !MENTION_CUE_RE.test(beforePlaceWindow)) {
    if (COPULA_LOCATED_RE.test(beforePlace) && distance <= 80) {
      return { role: 'located-at', confidence: inDialogue ? 'low' : 'medium' }
    }
    if (!inDialogue && SIMPLE_LOCATIVE_RE.test(beforePlace) && distance <= 55) {
      return { role: 'located-at', confidence: 'low' }
    }
  }

  // 7. Default: co-mention without established presence or movement.
  return { role: 'mentioned-with', confidence: inDialogue ? 'medium' : 'low' }
}

function minimalExcerpt(unitText, sentences, pSpan, lSpan, sameSentence, maxChars = 560) {
  if (sameSentence) {
    const sent = sentences[pSpan.sentenceIndex]?.text ?? unitText
    if (sent.length <= maxChars) return sent.replace(/\s+/gu, ' ').trim()
    const lo = Math.min(pSpan.start, lSpan.start)
    const hi = Math.max(pSpan.end, lSpan.end)
    const pad = Math.max(40, Math.floor((maxChars - (hi - lo)) / 2))
    return unitText.slice(Math.max(0, lo - pad), Math.min(unitText.length, hi + pad)).replace(/\s+/gu, ' ').trim()
  }
  const sA = sentences[pSpan.sentenceIndex]
  const sB = sentences[lSpan.sentenceIndex]
  if (!sA || !sB) return unitText.slice(0, maxChars).replace(/\s+/gu, ' ').trim()
  const [first, second] = sA.index <= sB.index ? [sA, sB] : [sB, sA]
  const joined = second.index === first.index + 1 ? `${first.text} ${second.text}` : `${first.text} … ${second.text}`
  if (joined.length <= maxChars) return joined.replace(/\s+/gu, ' ').trim()
  const half = Math.floor(maxChars / 2) - 4
  return `${first.text.slice(0, half).trim()} … ${second.text.slice(0, half).trim()}`.replace(/\s+/gu, ' ')
}

function sentenceIndexOf(sentences, offset) {
  for (let i = 0; i < sentences.length; i += 1) {
    if (offset >= sentences[i].start && offset < sentences[i].end) return i
  }
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    if (offset >= sentences[i].start) return i
  }
  return 0
}

const STANDALONE_BRACKET_NOTE_RE = /^\[[\s\S]+\]$/u

/**
 * Extracts all `(person, place, unit)` co-occurrence candidates across non-paratext narrative units
 * (never reading `unit.footnotes`). Each candidate includes numeric sentence index, UTF-16 `[start, end]`,
 * deterministic classification, and an in-memory minimal excerpt for optional LLM classification
 * (the excerpt is NEVER written to the output pack).
 */
export function extractCoOccurrences(books, people, places, { locatedOnly = false, skipStandaloneBracketNotes = true } = {}) {
  const targetPlaces = locatedOnly ? places.filter((place) => Boolean(place.point)) : places
  if (people.length === 0 || targetPlaces.length === 0) return []
  const claims = [
    ...people.map((entry) => ({ key: entry.key, label: entry.label, kind: 'person', matchNames: entry.matchNames, ...(entry.notNames ? { notNames: entry.notNames } : {}) })),
    ...targetPlaces.map((entry) => ({ key: entry.key, label: entry.label, kind: 'place', matchNames: entry.matchNames, ...(entry.notNames ? { notNames: entry.notNames } : {}) })),
  ]
  const { pattern, claimByForm } = compileNameClaims(claims)
  if (!pattern) return []

  const candidates = []
  for (const book of books) {
    if (isParatextDivision(book)) continue
    for (const unit of book.units) {
      const text = unit.text ?? ''
      if (!text.trim()) continue
      if (skipStandaloneBracketNotes && STANDALONE_BRACKET_NOTE_RE.test(text.trim())) continue

      const personSpans = new Map()
      const placeSpans = new Map()
      for (const match of text.matchAll(pattern)) {
        const claim = claimByForm.get(match[0])
        if (!claim?.key) continue
        const span = { key: claim.key, label: claim.label, start: match.index, end: match.index + match[0].length }
        const bucket = claim.kind === 'person' ? personSpans : placeSpans
        let list = bucket.get(claim.key)
        if (!list) { list = []; bucket.set(claim.key, list) }
        list.push(span)
      }
      if (personSpans.size === 0 || placeSpans.size === 0) continue

      const sentences = splitSentences(text)
      const quotes = dialogueRanges(text)
      for (const list of [...personSpans.values(), ...placeSpans.values()]) {
        for (const span of list) span.sentenceIndex = sentenceIndexOf(sentences, span.start)
      }

      const unitAddress = `${book.slug}/${unit.unit}`
      for (const [personKey, pList] of personSpans) {
        for (const [placeKey, lList] of placeSpans) {
          let best = null
          for (const pSpan of pList) {
            for (const lSpan of lList) {
              const sameSentence = pSpan.sentenceIndex === lSpan.sentenceIndex
              const inDialogue = isInDialogue(quotes, lSpan.start, lSpan.end)
              const sentenceObj = sentences[pSpan.sentenceIndex] ?? null
              const deterministic = classifyRelationDeterministic(text, sentenceObj, pSpan, lSpan, { sameSentence, inDialogue })
              const distance = Math.abs(pSpan.start - lSpan.start)
              const score = (sameSentence ? 1000 : 0) + (ROLE_PRIORITY[deterministic.role] ?? 0) * 100 + (CONFIDENCE_PRIORITY[deterministic.confidence] ?? 0) * 10 - Math.min(9, distance / 200)
              if (!best || score > best.score) {
                best = { pSpan, lSpan, sameSentence, inDialogue, deterministic, score }
              }
            }
          }
          if (!best) continue
          const { pSpan, lSpan, sameSentence, inDialogue, deterministic } = best
          candidates.push({
            person: personKey,
            place: placeKey,
            personLabel: pSpan.label,
            placeLabel: lSpan.label,
            unit: unitAddress,
            sentence: pSpan.sentenceIndex,
            start: Math.min(pSpan.start, lSpan.start),
            end: Math.max(pSpan.end, lSpan.end),
            sameSentence,
            inDialogue,
            excerpt: minimalExcerpt(text, sentences, pSpan, lSpan, sameSentence),
            deterministic,
          })
        }
      }
    }
  }
  return candidates
}

// ---- 6. Batched & disk-cached LLM relation classification (legacy P0 pair mode + P10/P10v contextual window mode) ---

const RELATION_ROLE_SET = new Set(PERSON_PLACE_RELATION_ROLES)
const RELATION_FRAME_SET = new Set(RELATION_FRAMES)
const CONFIDENCE_SET = new Set(RELATION_CONFIDENCES)
const PHYSICAL_ROLE_SET = new Set(['departed-from', 'arrived-at', 'passes-through', 'travels-to', 'located-at'])
const ACTIVE_FRAME_SET = new Set(['current', 'flashback'])

export const P10_DEFAULT_OPTIONS = Object.freeze({
  maxTargetUnits: 12,
  maxTargetWords: 1200,
  contextUnits: 3,
  maxPeoplePerWindow: 35,
  minProtagonists: 5,
  skipZeroPeopleWindows: true,
  verifyBatchSize: 10,
  maxTokens: 4096,
  verifyMaxTokens: 4096,
})

export const P10_RULES = [
  'Rules:',
  '1. Strict place anchoring: Each target unit is pre-annotated with either `[unitId | places: p1, p2]` or `[unitId | no places]`. Emit entries ONLY for `(unit, place)` pairs explicitly listed in `[unitId | places: ...]` of TARGET UNITS. Skip all `[unitId | no places]` units (shown only for pronoun continuity) and NEVER emit for read-only CONTEXT units or carry over a place from another unit.',
  '2. Explicit reject bins: For EVERY `(unit, place)` listed in `[unitId | places: ...]`, assign each relevant person from `PEOPLE` either a physical spatial role (`departed-from`, `arrived-at`, `passes-through`, `located-at`), `origin-of`, OR explicitly put plans/orders/dreams/prophecies in `f: "future"`, hypotheticals/conditionals in `f: "hypothetical"`, and non-present mentions/wrong-subject clauses/epistle greetings/failed arrivals/comparisons in `role: "mentioned-with"`. NEVER use `"future"` as a `"role"`.',
  '3. Strict subject ownership & epithets: Attribute physical roles (`departed-from`, `arrived-at`, `passes-through`, `located-at`) ONLY to the grammatical actor(s) physically at or moving with respect to the place. Place non-present people from another clause\'s subject, relative clauses ("citizens who dwelt in Verona"), dialogue mentions, hearsay, comparisons, failed/negated arrivals ("did not come"), or letter/epistle greetings ("to the elders in Ravenna") in `role: "mentioned-with"`. Put origin epithets, homelands, and titles ("Marcus of Ostia", "King of Capua") in `role: "origin-of"`, never `located-at`.',
  '4. Pronouns, groups, attrition & secondary people: Resolve he/she/they/we/I (and Norwegian han/hun/de/vi/jeg) using CONTEXT and earlier target units. When a group moves or stays ("they departed from Capua", "vi kom til Bergen"), emit for EACH named roster person currently in that group — and DROP anyone who stayed behind or parted ways earlier! Also extract physical events for secondary characters, quoted narrators/speakers (in a quoted diary/letter/speech, "I"/"we" refers to that speaker, not the main narrator), and historical figures or earlier explorers.',
  '5. Multi-leg order (`s: 1, 2, 3`) & appositive parent regions: When one unit describes movement from A (via B) to C, emit SEPARATE entries in chronological travel order with increasing `s`: `departed-from` A (`s: 1`), `passes-through` B (`s: 2`), `arrived-at` C (`s: 3`). Use `located-at` for stationary presence or action. When a unit names both a town/site and its appositive parent region ("Capua, a town of Latium") and both are listed in `[places: ...]`, emit BOTH explicitly anchored places.',
  '6. `current` memoir/storyline vs `flashback` recollection: `f: "current"` is the main narrative storyline of the text, EVEN in past-tense or first-person memoir ("I sailed from Ostia", "vi drog fra Capua"). Use `f: "flashback"` ONLY for an embedded recollection, backstory, or recounted earlier voyage told from a different scene or time (e.g. a speaker recounting past travels while sitting elsewhere, or an account of an earlier explorer). ALWAYS extract real past presence/travel from recollections with `f: "flashback"`. Use `f: "future"` for plans/commands/dreams/prophecies not yet undertaken, and `f: "hypothetical"` for conditional or counterfactual travel.',
  '7. Strict IDs: Use ONLY exact `id` strings from `PEOPLE` and `PLACES`, and exact unit IDs (without the `| places: ...` annotation) from `TARGET UNITS`.',
].join('\n')

// Zero-leakage generic fictional examples (marcus, elena, tomas, lucia; ostia, capua, tiber, ravenna, verona, latium).
export const P10_FEW_SHOT_EXAMPLES = [
  'Examples (fictional):',
  'Ex1 (multi-leg + group pronoun + attrition + [no places] skipped; DO NOT emit for CONTEXT):',
  'PEOPLE: marcus: Marcus | elena: Elena | tomas: Tomas',
  'PLACES: ostia: Ostia | capua: Capua | tiber: Tiber | ravenna: Ravenna',
  'CONTEXT: [ex1/1] Marcus, Tomas, and Elena reached Ostia, where Elena stayed behind to guard the ship.',
  'TARGET:',
  '[ex1/2 | places: capua, tiber, ravenna] The next dawn they departed from Capua through the Tiber valley to Ravenna.',
  '[ex1/3 | no places] There they rested until evening.',
  '-> {"r":[{"u":"ex1/2","p":"marcus","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"marcus","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"marcus","l":"ravenna","role":"arrived-at","f":"current","s":3},{"u":"ex1/2","p":"tomas","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"tomas","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"tomas","l":"ravenna","role":"arrived-at","f":"current","s":3}]}',
  '',
  'Ex2 (explicit reject bins: wrong-subject mentioned-with + future plan + epistle greeting + quoted flashback):',
  'PEOPLE: tomas: Tomas | marcus: Marcus',
  'PLACES: verona: Verona | ravenna: Ravenna | ostia: Ostia',
  'TARGET:',
  '[ex2/1 | places: verona, ravenna, ostia] Tomas, who lived in Verona, told Marcus he planned to visit Ravenna, saying, "Last winter I sailed to Ostia."',
  '[ex2/2 | places: ravenna] Tomas sent greetings to the elders in Ravenna.',
  '-> {"r":[{"u":"ex2/1","p":"tomas","l":"verona","role":"located-at","f":"current","s":1},{"u":"ex2/1","p":"marcus","l":"verona","role":"mentioned-with","f":"current","s":1},{"u":"ex2/1","p":"tomas","l":"ravenna","role":"arrived-at","f":"future","s":2},{"u":"ex2/1","p":"tomas","l":"ostia","role":"arrived-at","f":"flashback","s":3},{"u":"ex2/2","p":"tomas","l":"ravenna","role":"mentioned-with","f":"current","s":1}]}',
  '',
  'Ex3 (origin epithet + appositive parent region + [no places] skipped):',
  'PEOPLE: marcus: Marcus | lucia: Lucia',
  'PLACES: ostia: Ostia | capua: Capua | latium: Latium',
  'TARGET:',
  '[ex3/1 | places: ostia, capua, latium] Marcus of Ostia met Lucia in Capua, a town of Latium.',
  '[ex3/2 | no places] Then they spoke until nightfall.',
  '-> {"r":[{"u":"ex3/1","p":"marcus","l":"ostia","role":"origin-of","f":"current","s":1},{"u":"ex3/1","p":"marcus","l":"capua","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"marcus","l":"latium","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"lucia","l":"capua","role":"located-at","f":"current","s":1},{"u":"ex3/1","p":"lucia","l":"latium","role":"located-at","f":"current","s":1}]}',
].join('\n')

function stripThinkBlocks(text) {
  return String(text ?? '')
    .replace(/<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/giu, '')
    .trim()
}

function extractJsonPayload(reply) {
  const cleaned = stripThinkBlocks(reply)
  if (!cleaned) return { parsed: null, error: 'empty reply' }
  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim()
  try {
    const parsed = JSON.parse(unfenced)
    if (parsed && typeof parsed === 'object') return { parsed, error: null }
    return { parsed: null, error: 'JSON root is not an object' }
  } catch (directError) {
    const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/iu.exec(cleaned)
    if (fenceMatch) {
      try {
        const parsed = JSON.parse(fenceMatch[1].trim())
        if (parsed && typeof parsed === 'object') return { parsed, error: null }
      } catch { /* fall through */ }
    }
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
        if (parsed && typeof parsed === 'object') return { parsed, error: null }
      } catch { /* fall through */ }
    }
    return { parsed: null, error: directError.message }
  }
}

function foldLookupText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
}

function stripLeadingArticle(folded) {
  return folded.replace(/^(?:the|a|an)\s+/u, '').trim()
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function countWords(text) {
  const trimmed = String(text ?? '').trim()
  return trimmed ? trimmed.split(/\s+/u).length : 0
}

function unitChapterPrefix(unitId) {
  const id = String(unitId ?? '').trim()
  const lastSep = Math.max(id.lastIndexOf('/'), id.lastIndexOf('.'))
  return lastSep > 0 ? id.slice(0, lastSep) : ''
}

function normalizeP10Role(raw) {
  const token = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/gu, '-')
  if (RELATION_ROLE_SET.has(token)) return token
  if (token === 'passed-through' || token === 'pass-through') return 'passes-through'
  if (token === 'depart-from') return 'departed-from'
  if (token === 'arrive-at') return 'arrived-at'
  return null
}

function normalizeP10Frame(raw, { defaultFrame = 'current' } = {}) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return defaultFrame
  const token = String(raw).trim().toLowerCase()
  if (RELATION_FRAME_SET.has(token)) return token
  if (token === 'past' || token === 'recollection' || token === 'retrospective') return 'flashback'
  if (token === 'present' || token === 'narrative' || token === 'actual') return 'current'
  if (token === 'plan' || token === 'planned' || token === 'prophecy' || token === 'command') return 'future'
  if (token === 'conditional' || token === 'counterfactual' || token === 'negated' || token === 'unreal') return 'hypothetical'
  return null
}

function normalizeP10Confidence(raw, fallback = 'medium') {
  const token = String(raw ?? '').trim().toLowerCase()
  return CONFIDENCE_SET.has(token) ? token : fallback
}

function isActivePhysicalPrediction(pred) {
  return Boolean(pred) && PHYSICAL_ROLE_SET.has(pred.role) && ACTIVE_FRAME_SET.has(pred.frame ?? 'current')
}

function deduplicateP10Predictions(predictions) {
  const bestByKey = new Map()
  const orderedKeys = []
  for (const pred of predictions) {
    const key = `${pred.unit}\0${pred.person}\0${pred.place}`
    const existing = bestByKey.get(key)
    if (!existing) {
      bestByKey.set(key, pred)
      orderedKeys.push(key)
      continue
    }
    const existingPhys = isActivePhysicalPrediction(existing) ? 1 : 0
    const nextPhys = isActivePhysicalPrediction(pred) ? 1 : 0
    const existingFrameRank = existing.frame === 'current' ? 2 : existing.frame === 'flashback' ? 1 : 0
    const nextFrameRank = pred.frame === 'current' ? 2 : pred.frame === 'flashback' ? 1 : 0
    const existingScore = existingPhys * 1000 + (ROLE_PRIORITY[existing.role] ?? 0) * 100 + existingFrameRank * 10 + (CONFIDENCE_PRIORITY[existing.confidence] ?? 0)
    const nextScore = nextPhys * 1000 + (ROLE_PRIORITY[pred.role] ?? 0) * 100 + nextFrameRank * 10 + (CONFIDENCE_PRIORITY[pred.confidence] ?? 0)
    if (nextScore > existingScore) {
      bestByKey.set(key, pred)
    }
  }
  return orderedKeys.map((key) => bestByKey.get(key))
}

function collectNarrativeUnits(books, { skipStandaloneBracketNotes = true } = {}) {
  const units = []
  const byChapter = new Map()
  const chapterTitles = new Map()
  for (const book of books ?? []) {
    if (isParatextDivision(book)) continue
    const chapterSlug = String(book.slug ?? '')
    if (typeof book.title === 'string' && book.title.trim()) {
      chapterTitles.set(chapterSlug, book.title.trim())
    }
    let chapterList = byChapter.get(chapterSlug)
    if (!chapterList) { chapterList = []; byChapter.set(chapterSlug, chapterList) }
    for (const unit of book.units ?? []) {
      const text = String(unit?.text ?? '')
      if (!text.trim()) continue
      if (skipStandaloneBracketNotes && STANDALONE_BRACKET_NOTE_RE.test(text.trim())) continue
      const entry = {
        id: `${chapterSlug}/${unit.unit}`,
        book: chapterSlug,
        unit: String(unit.unit),
        text,
        globalIndex: units.length,
        chapterIndex: chapterList.length,
      }
      units.push(entry)
      chapterList.push(entry)
    }
  }
  return { units, byChapter, chapterTitles }
}

/**
 * Splits non-paratext book divisions into non-overlapping P10 `[CONTEXT]` + `[TARGET]` sliding windows:
 * - Respects division/chapter boundaries (never leaks context or targets across chapters).
 * - Each target chunk holds at most `maxTargetUnits` (default 12) units and `maxTargetWords` (default 1200) words.
 * - Each window carries up to `contextUnits` (default 3) immediately preceding same-division units as read-only context.
 */
export function buildBookContextTargetWindows(
  books,
  {
    maxTargetUnits = P10_DEFAULT_OPTIONS.maxTargetUnits,
    maxTargetWords = P10_DEFAULT_OPTIONS.maxTargetWords,
    contextUnits = P10_DEFAULT_OPTIONS.contextUnits,
    skipStandaloneBracketNotes = true,
  } = {},
) {
  const { byChapter } = collectNarrativeUnits(books, { skipStandaloneBracketNotes })
  const maxUnits = Math.max(1, Math.floor(Number(maxTargetUnits) || P10_DEFAULT_OPTIONS.maxTargetUnits))
  const maxWords = Math.max(1, Math.floor(Number(maxTargetWords) || P10_DEFAULT_OPTIONS.maxTargetWords))
  const ctxLimit = contextUnits === undefined || contextUnits === null
    ? P10_DEFAULT_OPTIONS.contextUnits
    : Math.max(0, Math.floor(Number(contextUnits) || 0))

  const windows = []
  for (const [chapterSlug, chapterUnits] of byChapter.entries()) {
    let cursor = 0
    while (cursor < chapterUnits.length) {
      const chunkStart = cursor
      const targetUnits = []
      let targetWordCount = 0
      while (cursor < chapterUnits.length) {
        const words = countWords(chapterUnits[cursor].text)
        if (targetUnits.length > 0 && (targetUnits.length >= maxUnits || targetWordCount + words > maxWords)) {
          break
        }
        targetUnits.push(chapterUnits[cursor])
        targetWordCount += words
        cursor += 1
      }
      const ctxStart = Math.max(0, chunkStart - ctxLimit)
      const ctxSlice = ctxLimit > 0 ? chapterUnits.slice(ctxStart, chunkStart) : []
      windows.push({
        windowIndex: windows.length,
        chapterSlug,
        startIndex: targetUnits[0].globalIndex,
        endIndex: targetUnits[targetUnits.length - 1].globalIndex + 1,
        chapterStartIndex: chunkStart,
        chapterEndIndex: cursor,
        contextUnits: ctxSlice,
        targetUnits,
        targetWordCount,
        targetUnitIds: new Set(targetUnits.map((u) => u.id)),
      })
    }
  }
  return windows
}

function buildSurfacePlacePattern(form) {
  const clean = String(form ?? '').normalize('NFC').trim()
  if (!clean) return null
  const normalized = clean
    .replace(/Hierusalem/giu, 'Jerusalem')
    .replace(/[’‘`]/gu, "'")
  let out = ''
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (/[\s-]/u.test(ch)) {
      if (!out.endsWith('[\\s-]+')) out += '[\\s-]+'
      continue
    }
    if (ch === "'") {
      out += "['’]"
      continue
    }
    // Support Early Modern orthographic equivalences (`I/J`, `U/V`, `Hierusalem/Jerusalem`).
    if (i === 0 && /^jerusalem$/iu.test(normalized)) {
      out += '(?:Hier|Jer|Ier)usalem'
      break
    }
    if (ch === 'i' || ch === 'I' || ch === 'j' || ch === 'J') {
      out += '[IJij]'
    } else if (ch === 'u' || ch === 'U' || ch === 'v' || ch === 'V') {
      out += '[UVuv]'
    } else {
      out += escapeRegExp(ch)
    }
  }
  if (!out) return null
  // Allow possessive `'s`/`’s` for all forms, and Norwegian/Germanic inflections (`s`, `et`, `en`, `ne`) for 4+ char forms.
  const suffix = clean.length >= 4 ? "(?:['’]s|s|et|en|ne)?" : "(?:['’]s)?"
  return `${out}${suffix}`
}

function compileSurfacePlaceMatcher(places) {
  const exactClaims = []
  const fallbackForms = []
  const seenFallbackForm = new Map()
  const ambiguousFallback = new Set()
  const notNameSet = new Set()

  for (const place of places ?? []) {
    if (!place?.key) continue
    const rawForms = [...new Set([
      place.label,
      ...(Array.isArray(place.matchNames) ? place.matchNames : []),
      ...(Array.isArray(place.aliases) ? place.aliases : []),
    ].map((f) => String(f ?? '').trim()).filter(Boolean))]
    const validExact = rawForms.filter((form) => isNameForm(form))
    if (validExact.length > 0) {
      exactClaims.push({
        key: place.key,
        label: place.label ?? place.key,
        matchNames: validExact,
        ...(Array.isArray(place.notNames) && place.notNames.length > 0 ? { notNames: place.notNames } : {}),
      })
    }
    for (const phrase of place.notNames ?? []) {
      const folded = foldLookupText(phrase)
      if (folded) notNameSet.add(folded)
    }
    for (const form of rawForms) {
      const folded = foldLookupText(form)
      if (!folded) continue
      const existing = seenFallbackForm.get(folded)
      if (existing && existing !== place.key) {
        ambiguousFallback.add(folded)
      } else {
        seenFallbackForm.set(folded, place.key)
        fallbackForms.push({ form, folded, key: place.key })
      }
    }
  }

  let exactCompiled = { pattern: null, claimByForm: new Map() }
  if (exactClaims.length > 0) {
    try {
      exactCompiled = compileNameClaims(exactClaims)
    } catch {
      exactCompiled = { pattern: null, claimByForm: new Map() }
    }
  }

  // Deduplicate and build per-form fallback matchers (only for Latin/Greek/Cyrillic forms where inflections apply).
  const fallbackEntries = []
  const addedFolded = new Set()
  const allNotNames = [...notNameSet]
    .sort((a, b) => b.length - a.length)
  for (const item of fallbackForms.sort((a, b) => b.form.length - a.form.length)) {
    if (ambiguousFallback.has(item.folded) || addedFolded.has(item.folded)) continue
    addedFolded.add(item.folded)
    // Skip CJK/unspaced forms (exactCompiled already matches them without word boundaries).
    if (!/[\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}]/u.test(item.form)) continue
    const body = buildSurfacePlacePattern(item.form)
    if (!body) continue
    const matchingNotNames = allNotNames.filter((phrase) => phrase.includes(item.folded) && phrase.length > item.folded.length)
    fallbackEntries.push({
      key: item.key,
      folded: item.folded,
      pattern: new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu'),
      notNamePatterns: matchingNotNames.map((phrase) => new RegExp(escapeRegExp(phrase).replace(/\s+/gu, '\\s+'), 'giu')),
    })
  }

  return { exactCompiled, fallbackEntries }
}

function matchOverlapsNotName(text, matchStart, matchEnd, notNamePatterns) {
  for (const re of notNamePatterns) {
    re.lastIndex = 0
    let hit
    while ((hit = re.exec(text)) !== null) {
      const hitStart = hit.index
      const hitEnd = hit.index + hit[0].length
      if (matchStart >= hitStart && matchEnd <= hitEnd) return true
    }
  }
  return false
}

/**
 * Deterministically computes the ordered list of canonical `place.key`s attested in each narrative unit,
 * combining `place.units` attestations from the pack with exact claim matching and alias/inflection surface
 * fallback (respecting `notNames` and requiring capitalized matches in cased scripts).
 */
export function detectBookUnitPlaces(units, places) {
  const placeOrder = new Map()
  const attestedByUnit = new Map()
  for (let idx = 0; idx < (places ?? []).length; idx += 1) {
    const place = places[idx]
    if (!place?.key) continue
    placeOrder.set(place.key, idx)
    for (const unitAddress of place.units ?? []) {
      let set = attestedByUnit.get(unitAddress)
      if (!set) { set = new Set(); attestedByUnit.set(unitAddress, set) }
      set.add(place.key)
    }
  }

  const { exactCompiled, fallbackEntries } = compileSurfacePlaceMatcher(places)
  const detectedByUnit = new Map()

  for (const unit of units ?? []) {
    const text = String(unit?.text ?? '').normalize('NFC')
    const earliestPos = new Map()
    const record = (key, pos) => {
      const prev = earliestPos.get(key)
      if (prev === undefined || pos < prev) earliestPos.set(key, pos)
    }

    // 1. Authoritative pack.places[].units attestations.
    const packAttested = attestedByUnit.get(unit.id)
    if (packAttested) {
      for (const key of packAttested) record(key, Number.MAX_SAFE_INTEGER)
    }

    // 2. Exact claim matches (provides exact reading-order offsets + catches places when place.units was omitted).
    if (exactCompiled.pattern && text) {
      for (const match of text.matchAll(exactCompiled.pattern)) {
        const claim = exactCompiled.claimByForm.get(match[0])
        if (!claim?.key) continue
        record(claim.key, match.index)
      }
    }

    // 3. Surface alias / inflection / archaic spelling fallback (e.g. Norwegian "Bergens", "Grønlands", "Hierusalem").
    if (fallbackEntries.length > 0 && text) {
      const foldedText = foldLookupText(text)
      for (const entry of fallbackEntries) {
        if (earliestPos.has(entry.key) && earliestPos.get(entry.key) < Number.MAX_SAFE_INTEGER) continue
        entry.pattern.lastIndex = 0
        let match
        while ((match = entry.pattern.exec(text)) !== null) {
          // Require capitalization in cased scripts so lowercase common nouns ("bath", "reading", "march") never anchor falsely.
          if (!isNameForm(match[0])) continue
          if (entry.notNamePatterns.length > 0 && matchOverlapsNotName(text, match.index, match.index + match[0].length, entry.notNamePatterns)) {
            continue
          }
          record(entry.key, match.index)
          break
        }
        // Quick guard: if packAttested already had it without exact offset, check foldedText only to keep deterministic order.
        if (earliestPos.get(entry.key) === Number.MAX_SAFE_INTEGER && foldedText.includes(entry.folded)) {
          record(entry.key, foldedText.indexOf(entry.folded))
        }
      }
    }

    const ordered = [...earliestPos.entries()]
      .sort((a, b) => a[1] - b[1] || (placeOrder.get(a[0]) ?? 0) - (placeOrder.get(b[0]) ?? 0))
      .map(([key]) => key)
    detectedByUnit.set(unit.id, ordered)
  }

  return detectedByUnit
}

// First-person pronouns across corpus languages (English "I" matched case-sensitively so lowercase
// Norwegian/Italian/Latin preposition "i" does not suppress skipping pure-geography windows).
const FIRST_PERSON_UPPER_I_RE = /\bI\b/u
const FIRST_PERSON_PRONOUN_RE = /\b(?:me|my|mine|myself|we|us|our|ours|ourselves|jeg|eg|meg|mig|min|mitt|mine|vi|oss|os|vår|vårt|våre|vor|vort|vore|je|moi|mon|ma|mes|nous|notre|nos|yo|mi|mío|mía|nosotros|nosotras|nuestro|nuestra|nuestros|nuestras|io|mio|mia|miei|mie|noi|nostro|nostra|nostri|nostre|ich|mich|mir|mein|meine|meinen|meinem|wir|uns|unser|unsere|ego|mihi|nobis|noster)\b|\b[jm]['’]/iu

/** Whether `text` contains a first-person narrator pronoun across supported corpus languages. */
export function hasFirstPersonPronoun(text) {
  const raw = String(text ?? '')
  return FIRST_PERSON_UPPER_I_RE.test(raw) || FIRST_PERSON_PRONOUN_RE.test(raw)
}

function buildPersonUnitPresence(units, people, { chapterTitles = null } = {}) {
  const personUnits = new Map()
  const unitPeople = new Map()
  const chapterTitleHasPerson = new Set()
  const record = (personKey, unitId) => {
    let pSet = personUnits.get(personKey)
    if (!pSet) { pSet = new Set(); personUnits.set(personKey, pSet) }
    pSet.add(unitId)
    let uSet = unitPeople.get(unitId)
    if (!uSet) { uSet = new Set(); unitPeople.set(unitId, uSet) }
    uSet.add(personKey)
  }

  for (const person of people ?? []) {
    if (!person?.key) continue
    for (const unitId of person.units ?? []) record(person.key, unitId)
  }

  // Exact surface scan fills in any people whose `units` array was omitted (e.g. unit tests) or partial.
  const validClaims = (people ?? [])
    .map((person) => {
      const forms = [...new Set([
        person.label,
        ...(Array.isArray(person.matchNames) ? person.matchNames : []),
        ...(Array.isArray(person.aliases) ? person.aliases : []),
      ].map((f) => String(f ?? '').trim()).filter((f) => f && isNameForm(f)))]
      if (forms.length === 0) return null
      return {
        key: person.key,
        label: person.label ?? person.key,
        matchNames: forms,
        ...(Array.isArray(person.notNames) && person.notNames.length > 0 ? { notNames: person.notNames } : {}),
      }
    })
    .filter(Boolean)

  if (validClaims.length > 0) {
    try {
      const { pattern, claimByForm } = compileNameClaims(validClaims)
      if (pattern) {
        for (const unit of units ?? []) {
          if (!unit?.text) continue
          for (const match of unit.text.matchAll(pattern)) {
            const claim = claimByForm.get(match[0])
            if (claim?.key) record(claim.key, unit.id)
          }
        }
        if (chapterTitles) {
          for (const [slug, title] of chapterTitles.entries()) {
            if (!title) continue
            for (const match of title.matchAll(pattern)) {
              const claim = claimByForm.get(match[0])
              if (claim?.key) {
                chapterTitleHasPerson.add(slug)
                break
              }
            }
          }
        }
      }
    } catch { /* ignore malformed synthetic claims */ }
  }

  return { personUnits, unitPeople, chapterTitleHasPerson }
}

/**
 * Returns true if a P10 window could plausibly yield a grounded person–place relation:
 * - any unit in the same chapter up through the end of `win.targetUnits` attests a person in `people`
 *   (covering target units, preceding context units, and earlier same-chapter antecedents), OR
 * - the chapter's title attests a person in `people` (biography chapters), OR
 * - any unit in `win.contextUnits` or `win.targetUnits` uses a first-person narrator pronoun.
 * Otherwise the window is pure geography/ethnography with zero grounded person antecedent and can be
 * safely skipped (avoiding both wasted LLM calls and hallucinated book-protagonist attributions).
 */
export function windowHasPotentialPerson(win, chapterUnits, unitPeople, chapterTitleHasPerson = null) {
  if (chapterTitleHasPerson?.has(win.chapterSlug)) return true
  const list = Array.isArray(chapterUnits) ? chapterUnits : []
  if (list.length > 0) {
    const endIdx = Math.min(list.length, win.chapterEndIndex ?? list.length)
    for (let i = 0; i < endIdx; i += 1) {
      if ((unitPeople.get(list[i].id)?.size ?? 0) > 0) return true
    }
  } else {
    for (const u of [...(win.contextUnits ?? []), ...(win.targetUnits ?? [])]) {
      if ((unitPeople.get(u.id)?.size ?? 0) > 0) return true
    }
  }
  for (const u of [...(win.contextUnits ?? []), ...(win.targetUnits ?? [])]) {
    if (hasFirstPersonPronoun(u.text)) return true
  }
  return false
}

/**
 * Selects up to `maxPeoplePerWindow` (default 35) people for a P10 window so pronoun-only
 * paragraphs (`he`/`she`/`they`/`we`/`vi`) resolve cleanly to canonical `pack.people` keys:
 * 1. All people attested in `window.targetUnits` (always included).
 * 2. People attested in `window.contextUnits` (most recent first).
 * 3. Guaranteed top `minProtagonists` (default 5) book-level protagonists by frequency.
 * 4. Preceding same-chapter active people (most recent antecedent first), then remaining chapter people.
 * 5. Remaining top book protagonists until `maxPeoplePerWindow` is reached.
 */
export function selectWindowPeopleRoster(
  win,
  people,
  {
    chapterUnits = [],
    unitPeople = new Map(),
    personUnits = new Map(),
    maxPeoplePerWindow = P10_DEFAULT_OPTIONS.maxPeoplePerWindow,
    minProtagonists = P10_DEFAULT_OPTIONS.minProtagonists,
  } = {},
) {
  if (!Array.isArray(people) || people.length === 0) return []
  const byKey = new Map(people.map((p) => [p.key, p]))
  const bookFreq = (person) => personUnits.get(person.key)?.size ?? person.units?.length ?? person.count ?? 0
  const rankedProtagonists = [...people].sort((a, b) => bookFreq(b) - bookFreq(a) || a.key.localeCompare(b.key))
  if (people.length <= maxPeoplePerWindow) {
    // Still put window-active people first so the model scans active actors immediately.
    const activeSet = new Set()
    for (const u of [...(win.targetUnits ?? []), ...(win.contextUnits ?? [])]) {
      for (const k of unitPeople.get(u.id) ?? []) activeSet.add(k)
    }
    return [
      ...rankedProtagonists.filter((p) => activeSet.has(p.key)),
      ...rankedProtagonists.filter((p) => !activeSet.has(p.key)),
    ]
  }

  const selected = []
  const seen = new Set()
  const add = (key, { force = false } = {}) => {
    if (seen.has(key)) return
    const person = byKey.get(key)
    if (!person) return
    if (!force && selected.length >= maxPeoplePerWindow) return
    seen.add(key)
    selected.push(person)
  }

  // 1. Target-unit people (always included).
  const targetCounts = new Map()
  for (const u of win.targetUnits ?? []) {
    for (const key of unitPeople.get(u.id) ?? []) {
      targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1)
    }
  }
  for (const [key] of [...targetCounts.entries()].sort((a, b) => b[1] - a[1] || bookFreq(byKey.get(b[0])) - bookFreq(byKey.get(a[0])))) {
    add(key, { force: true })
  }

  // 2. Context-unit people (closest preceding unit first).
  const contextUnits = win.contextUnits ?? []
  for (let i = contextUnits.length - 1; i >= 0; i -= 1) {
    const keys = [...(unitPeople.get(contextUnits[i].id) ?? [])]
      .sort((a, b) => bookFreq(byKey.get(b)) - bookFreq(byKey.get(a)))
    for (const key of keys) add(key)
  }

  // 3. Guaranteed top book protagonists (ensures narrator/leads are always resolvable in pronoun-heavy chapters).
  for (const protagonist of rankedProtagonists.slice(0, minProtagonists)) {
    add(protagonist.key)
  }

  // 4. Preceding same-chapter active people (most recent first).
  const ctxStartChapterIdx = Math.max(0, (win.chapterStartIndex ?? 0) - contextUnits.length)
  for (let i = ctxStartChapterIdx - 1; i >= 0 && selected.length < maxPeoplePerWindow; i -= 1) {
    const u = chapterUnits[i]
    if (!u) continue
    const keys = [...(unitPeople.get(u.id) ?? [])]
      .sort((a, b) => bookFreq(byKey.get(b)) - bookFreq(byKey.get(a)))
    for (const key of keys) add(key)
  }

  // 5. Remaining same-chapter people (by chapter frequency then book frequency).
  if (selected.length < maxPeoplePerWindow && chapterUnits.length > 0) {
    const chapterCounts = new Map()
    for (const u of chapterUnits) {
      for (const key of unitPeople.get(u.id) ?? []) {
        if (!seen.has(key)) chapterCounts.set(key, (chapterCounts.get(key) ?? 0) + 1)
      }
    }
    for (const [key] of [...chapterCounts.entries()].sort((a, b) => b[1] - a[1] || bookFreq(byKey.get(b[0])) - bookFreq(byKey.get(a[0])))) {
      add(key)
      if (selected.length >= maxPeoplePerWindow) break
    }
  }

  // 6. Remaining top book protagonists up to cap.
  for (const protagonist of rankedProtagonists) {
    if (selected.length >= maxPeoplePerWindow) break
    add(protagonist.key)
  }

  return selected
}

function formatP10Header({ workTitle = null, language = 'English', setting = null } = {}) {
  const era = setting && Number.isInteger(setting.startYear) && Number.isInteger(setting.endYear)
    ? `${formatHistoricalYear(setting.startYear)}–${formatHistoricalYear(setting.endYear)}`
    : null
  return [
    workTitle ? `Work: ${workTitle}` : null,
    language ? `Language: ${language}` : null,
    era ? `Setting: ${era}` : null,
  ].filter(Boolean).join(' | ')
}

function formatCompactEntityRoster(title, entries) {
  const lines = [`${title} (exact id):`]
  for (const entry of entries ?? []) {
    const label = entry.label ?? entry.key
    const aliases = [...new Set([
      ...(Array.isArray(entry.matchNames) ? entry.matchNames : []),
      ...(Array.isArray(entry.aliases) ? entry.aliases : []),
    ].map((a) => String(a ?? '').trim()).filter((a) => a && a !== label))].slice(0, 6)
    const suffix = aliases.length > 0 ? ` (${aliases.join(', ')})` : ''
    lines.push(`${entry.key}: ${label}${suffix}`)
  }
  return lines.join('\n')
}

/**
 * Builds the benchmark-winning `P10` (`P10-anchored-bins-nothink`) sliding-window prompt for one
 * book window, annotating every target unit inline with `[unitId | places: ...]` or `[unitId | no places]`.
 */
export function buildP10WindowPrompt({
  win,
  people,
  places,
  detectedPlacesByUnit,
  workTitle = null,
  language = 'English',
  setting = null,
}) {
  const contextUnits = win?.contextUnits ?? []
  const targetUnits = win?.targetUnits ?? []
  const sections = [
    'Classify person–place relationships for every place-anchored target unit `[unitId | places: ...]` in TARGET UNITS.',
    '',
    P10_RULES,
    '',
    P10_FEW_SHOT_EXAMPLES,
    '',
    'Output JSON only (return {"r":[]} if no person in PEOPLE relates to any anchored place):',
    '{"r":[{"u":"unitId","p":"personId","l":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","f":"current|flashback|future|hypothetical","s":1}]}',
    '',
    formatP10Header({ workTitle, language, setting }),
    '',
    formatCompactEntityRoster('PEOPLE', people),
    '',
    formatCompactEntityRoster('PLACES', places),
  ]

  if (contextUnits.length > 0) {
    const ctxLines = [
      'CONTEXT (read-only — use ONLY to resolve pronouns like he/she/they/we and track who stayed behind; DO NOT emit events for these units):',
      ...contextUnits.map((u) => `[${u.id}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`),
    ]
    sections.push('', ctxLines.join('\n'))
  }

  const targetLines = [
    'TARGET UNITS (emit ONLY for units annotated `[unitId | places: ...]`; skip `[unitId | no places]`):',
    ...targetUnits.map((u) => {
      const detected = detectedPlacesByUnit?.get?.(u.id) ?? []
      const tag = detected.length > 0 ? `places: ${detected.join(', ')}` : 'no places'
      return `[${u.id} | ${tag}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`
    }),
  ]
  sections.push('', targetLines.join('\n'))

  return sections.join('\n')
}

function createWindowEntityResolvers(targetUnits, people, places) {
  const exactUnit = new Map()
  const foldedUnit = new Map()
  const punctUnit = new Map()
  const ambiguousPunctUnit = new Set()

  for (const unit of targetUnits ?? []) {
    const id = String(unit.id)
    exactUnit.set(id, id)
    const folded = foldLookupText(id)
    foldedUnit.set(folded, id)
    const pKey = folded.replace(/[\s:/._-]+/gu, '/')
    if (punctUnit.has(pKey) && punctUnit.get(pKey) !== id) ambiguousPunctUnit.add(pKey)
    else punctUnit.set(pKey, id)
  }
  for (const k of ambiguousPunctUnit) punctUnit.delete(k)

  const resolveUnitSingle = (raw) => {
    if (raw === null || raw === undefined) return null
    const cleaned = String(raw).trim().replace(/^\[+|\]+$/gu, '').trim()
    if (!cleaned) return null
    if (exactUnit.has(cleaned)) return exactUnit.get(cleaned)
    const folded = foldLookupText(cleaned)
    if (foldedUnit.has(folded)) return foldedUnit.get(folded)
    const pKey = folded.replace(/[\s:/._-]+/gu, '/')
    if (punctUnit.has(pKey)) return punctUnit.get(pKey)
    return null
  }

  const resolveUnit = (raw) => {
    const direct = resolveUnitSingle(raw)
    if (direct) return direct
    const str = String(raw ?? '').trim().replace(/^\[+|\]+$/gu, '').trim()
    if (str.includes('|')) return resolveUnitSingle(str.split('|')[0].trim())
    return null
  }

  const buildLookup = (entries, { allowStripArticle = false } = {}) => {
    const exactId = new Map()
    const foldedId = new Map()
    const aliasMap = new Map()
    const ambiguous = new Set()
    const register = (rawKey, canonicalKey) => {
      const f = foldLookupText(rawKey)
      if (!f) return
      const existing = aliasMap.get(f)
      if (existing && existing !== canonicalKey) ambiguous.add(f)
      else aliasMap.set(f, canonicalKey)
    }
    for (const entry of entries ?? []) {
      if (!entry?.key) continue
      const key = String(entry.key)
      exactId.set(key, key)
      foldedId.set(foldLookupText(key), key)
      if (entry.label) {
        register(entry.label, key)
        if (allowStripArticle) register(stripLeadingArticle(foldLookupText(entry.label)), key)
      }
      for (const alias of [...(entry.matchNames ?? []), ...(entry.aliases ?? [])]) {
        register(alias, key)
        if (allowStripArticle) register(stripLeadingArticle(foldLookupText(alias)), key)
      }
    }
    for (const f of ambiguous) aliasMap.delete(f)

    const resolveSingle = (raw) => {
      if (raw === null || raw === undefined) return null
      const str = String(raw).trim()
      if (!str) return null
      if (exactId.has(str)) return exactId.get(str)
      const folded = foldLookupText(str)
      if (foldedId.has(folded)) return foldedId.get(folded)
      if (aliasMap.has(folded)) return aliasMap.get(folded)
      if (allowStripArticle) {
        const stripped = stripLeadingArticle(folded)
        if (foldedId.has(stripped)) return foldedId.get(stripped)
        if (aliasMap.has(stripped)) return aliasMap.get(stripped)
      }
      return null
    }

    return (raw) => {
      if (Array.isArray(raw)) {
        const ids = []
        for (const item of raw) {
          const hit = resolveSingle(item)
          if (hit && !ids.includes(hit)) ids.push(hit)
        }
        return ids
      }
      const single = resolveSingle(raw)
      if (single) return [single]
      if (typeof raw === 'string' && /[,;]/u.test(raw)) {
        const parts = raw.split(/[,;]/u).map((part) => part.trim()).filter(Boolean)
        const hits = parts.map((part) => resolveSingle(part))
        if (hits.length > 0 && hits.every(Boolean)) return [...new Set(hits)]
      }
      return []
    }
  }

  return {
    resolveUnit,
    resolvePeople: buildLookup(people, { allowStripArticle: false }),
    resolvePlaces: buildLookup(places, { allowStripArticle: true }),
  }
}

/**
 * Parses a P10 Pass 1 JSON reply accepting compact (`r`, `u/p/l/role/f/s/c`) and long
 * (`relations`, `unit/person/place/role/frame/seq/confidence`) keys, resolving against target units and rosters.
 */
export function parseP10RelationsReply(reply, { targetUnits, people, places }) {
  const { parsed, error } = extractJsonPayload(reply)
  if (!parsed) return { validJson: false, validSchema: false, predictions: [], unresolvedCount: 0, error }
  const list = Array.isArray(parsed.r)
    ? parsed.r
    : Array.isArray(parsed.relations)
      ? parsed.relations
      : Array.isArray(parsed.events)
        ? parsed.events
        : Array.isArray(parsed)
          ? parsed
          : null
  if (!list) return { validJson: true, validSchema: false, predictions: [], unresolvedCount: 0, error: 'missing r/relations array' }

  const resolvers = createWindowEntityResolvers(targetUnits, people, places)
  const predictions = []
  let unresolvedCount = 0
  const seqCounters = new Map()

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const unit = resolvers.resolveUnit(item.u ?? item.unit)
    const resolvedPeople = resolvers.resolvePeople(item.p ?? item.person ?? item.actor)
    const resolvedPlaces = resolvers.resolvePlaces(item.l ?? item.place ?? item.location)
    const role = normalizeP10Role(item.role ?? item.rel)
    const frame = normalizeP10Frame(item.f ?? item.frame, { defaultFrame: 'current' })
    const confidence = normalizeP10Confidence(item.c ?? item.confidence, 'medium')

    if (!unit || resolvedPeople.length === 0 || resolvedPlaces.length === 0 || !role || !frame) {
      unresolvedCount += 1
      continue
    }

    const rawSeq = Number(item.s ?? item.seq)
    for (const person of resolvedPeople) {
      for (const place of resolvedPlaces) {
        const counterKey = `${unit}\0${person}`
        const nextAuto = (seqCounters.get(counterKey) ?? 0) + 1
        const seq = Number.isSafeInteger(rawSeq) && rawSeq >= 1 ? rawSeq : nextAuto
        seqCounters.set(counterKey, Math.max(nextAuto, seq))
        predictions.push({ person, place, unit, role, frame, seq, confidence })
      }
    }
  }

  return { validJson: true, validSchema: true, predictions, unresolvedCount, error: null }
}

function surroundingSameChapterUnits(units, unitIndex, windowLen = 4) {
  if (!Array.isArray(units) || units.length === 0 || unitIndex < 0 || unitIndex >= units.length) return []
  const prefix = units[unitIndex]?.book ?? unitChapterPrefix(units[unitIndex]?.id)
  let runStart = unitIndex
  while (runStart > 0 && (units[runStart - 1]?.book ?? unitChapterPrefix(units[runStart - 1]?.id)) === prefix) runStart -= 1
  let runEnd = unitIndex + 1
  while (runEnd < units.length && (units[runEnd]?.book ?? unitChapterPrefix(units[runEnd]?.id)) === prefix) runEnd += 1

  const runLen = runEnd - runStart
  if (runLen <= windowLen) return units.slice(runStart, runEnd)

  const beforeIdeal = Math.max(1, windowLen - 2)
  let start = unitIndex - beforeIdeal
  if (start < runStart) start = runStart
  if (start + windowLen > runEnd) start = runEnd - windowLen
  return units.slice(start, start + windowLen)
}

/**
 * Builds the `P10v` Pass 2 batched physical-claim verification prompt with up to 4 same-chapter
 * surrounding units (`>>>` marking the target unit).
 */
export function buildP10VerifyPrompt({
  claimsBatch,
  units,
  unitOrder,
  peopleByKey,
  placesByKey,
  workTitle = null,
  language = 'English',
  setting = null,
}) {
  const lines = [
    'Audit each candidate physical person–place claim against its 4-unit surrounding context (target unit marked ">>>").',
    formatP10Header({ workTitle, language, setting }),
    '',
    'Audit EVERY item against these 3 strict criteria:',
    '1. Grammatical subject & attrition: Is <person> truly the grammatical actor physically at or moving with respect to <place> in the ">>>" unit — or does <place> belong to another person, a relative clause ("citizens who dwelt in X"), a different clause\'s subject, or someone who stayed behind / parted ways in an earlier unit? If NOT physically present/moving, set keep: false and role: "mentioned-with".',
    '2. Actual presence/travel vs non-presence trap: Is this real present or flashback physical travel/presence — or is it a future plan/order/dream/prophecy (keep: false, frame: "future"), a hypothetical/conditional/negated/failed arrival (keep: false, frame: "hypothetical" or role: "mentioned-with"), an epistle/letter greeting or dialogue hearsay/comparison (keep: false, role: "mentioned-with"), or an origin epithet/title ("X of Y", "King of Y") without physical presence there (keep: false, role: "origin-of")?',
    '3. Exact role, frame & order: If keep: true, verify whether "role" (departed-from | arrived-at | passes-through | located-at) and "frame" ("current" for the main storyline/memoir even in past tense, vs "flashback" ONLY for an embedded recollection/backstory of an earlier journey told from another scene or time) are exact, and preserve "seq" unless the chronological within-unit order is clearly wrong.',
    '',
    'Answer with JSON only:',
    '{"verdicts":[{"id":0,"keep":true,"role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1}]}',
    '',
    'Claims to audit:',
  ]

  for (const [idx, claim] of claimsBatch.entries()) {
    const uIdx = unitOrder.get(claim.unit) ?? -1
    const ctx = surroundingSameChapterUnits(units, uIdx, 4)
    const person = peopleByKey.get(claim.person)
    const personAliases = [...new Set([
      ...(person?.matchNames ?? []),
      ...(person?.aliases ?? []),
    ].map((a) => String(a ?? '').trim()).filter((a) => a && a !== person?.label))].slice(0, 6)
    const personDesc = personAliases.length > 0 ? `${person?.label ?? claim.person}; aliases: ${personAliases.join(', ')}` : (person?.label ?? claim.person)

    const place = placesByKey.get(claim.place)
    const placeAliases = [...new Set([
      ...(place?.matchNames ?? []),
      ...(place?.aliases ?? []),
    ].map((a) => String(a ?? '').trim()).filter((a) => a && a !== place?.label))].slice(0, 6)
    const placeDesc = placeAliases.length > 0 ? `${place?.label ?? claim.place}; aliases: ${placeAliases.join(', ')}` : (place?.label ?? claim.place)

    lines.push(`--- Item ${idx} ---`)
    lines.push(`Claim: person=${claim.person} (${personDesc}) | place=${claim.place} (${placeDesc}) | unit=${claim.unit} | proposed role=${claim.role}, frame=${claim.frame}, seq=${claim.seq}`)
    lines.push('Context:')
    for (const u of ctx) {
      const marker = u.id === claim.unit ? '>>> ' : '    '
      lines.push(`${marker}[${u.id}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`)
    }
  }

  return lines.join('\n')
}

/** Parses a `P10v` Pass 2 verification reply into `Map<id, { keep, role, frame, seq }>`. */
export function parseP10VerifyReply(reply, expectedLength) {
  const { parsed, error } = extractJsonPayload(reply)
  if (!parsed) return { validJson: false, validSchema: false, verdicts: new Map(), error }
  const list = Array.isArray(parsed.verdicts)
    ? parsed.verdicts
    : Array.isArray(parsed)
      ? parsed
      : null
  if (!list) return { validJson: true, validSchema: false, verdicts: new Map(), error: 'missing verdicts array' }

  const verdicts = new Map()
  for (const [pos, entry] of list.entries()) {
    if (!entry || typeof entry !== 'object') continue
    const id = Number.isInteger(entry.id) ? entry.id : (list.length === expectedLength ? pos : -1)
    if (id < 0 || id >= expectedLength) continue
    const keep = typeof entry.keep === 'boolean' ? entry.keep : null
    const role = normalizeP10Role(entry.role)
    const frame = normalizeP10Frame(entry.frame, { defaultFrame: null })
    const rawSeq = Number(entry.seq)
    const seq = Number.isSafeInteger(rawSeq) && rawSeq >= 1 ? rawSeq : null
    verdicts.set(id, { keep, role, frame, seq })
  }
  return { validJson: true, validSchema: verdicts.size > 0 || expectedLength === 0, verdicts, error: null }
}

export function p10WindowCacheKey(model, enableThinking, prompt) {
  return createHash('sha256')
    .update(`p10-win-v1\n${model}\nthink=${Boolean(enableThinking)}\n${prompt}`)
    .digest('hex')
}

export function p10VerifyCacheKey(model, verifyEnableThinking, prompt) {
  return createHash('sha256')
    .update(`p10v-batch-v1\n${model}\nthink=${Boolean(verifyEnableThinking)}\n${prompt}`)
    .digest('hex')
}

function deterministicFallbackForWindow(win, people, places, detectedPlaceSets) {
  const synthBook = [{
    slug: win.chapterSlug,
    units: win.targetUnits.map((u) => ({ unit: u.unit, text: u.text })),
  }]
  const candidates = extractCoOccurrences(synthBook, people, places, {
    locatedOnly: false,
    skipStandaloneBracketNotes: false,
  })
  const seqCounters = new Map()
  const out = []
  for (const candidate of candidates) {
    if (!win.targetUnitIds.has(candidate.unit)) continue
    if (!detectedPlaceSets.get(candidate.unit)?.has(candidate.place)) continue
    const counterKey = `${candidate.unit}\0${candidate.person}`
    const seq = (seqCounters.get(counterKey) ?? 0) + 1
    seqCounters.set(counterKey, seq)
    out.push({
      person: candidate.person,
      place: candidate.place,
      unit: candidate.unit,
      role: candidate.deterministic.role,
      frame: 'current',
      seq,
      confidence: candidate.deterministic.confidence,
    })
  }
  return out
}

/**
 * Extracts contextual person–place relations across non-paratext book divisions using our
 * benchmark-winning `P10` (`P10-anchored-bins-nothink`) sliding `[CONTEXT]` + `[TARGET]` window
 * method, with optional Pass 2 `P10v` batched physical-claim verification (`verify: true`),
 * deterministic per-unit place-anchor filtering, and resumable `LineCache` persistence
 * (`<cache>/<workId>/relations-p10.jsonl`). Output relations NEVER contain prose text.
 */
export async function extractContextualRelationsWithLlm(books, people, places, {
  ask = null,
  url = null,
  model = 'unknown',
  cache = null,
  language = 'English',
  setting = null,
  workTitle = null,
  locatedOnly = false,
  skipStandaloneBracketNotes = true,
  maxTargetUnits = P10_DEFAULT_OPTIONS.maxTargetUnits,
  maxTargetWords = P10_DEFAULT_OPTIONS.maxTargetWords,
  contextUnits = P10_DEFAULT_OPTIONS.contextUnits,
  maxPeoplePerWindow = P10_DEFAULT_OPTIONS.maxPeoplePerWindow,
  minProtagonists = P10_DEFAULT_OPTIONS.minProtagonists,
  skipZeroPeopleWindows = P10_DEFAULT_OPTIONS.skipZeroPeopleWindows,
  verify = false,
  verifyBatchSize = P10_DEFAULT_OPTIONS.verifyBatchSize,
  maxTokens = P10_DEFAULT_OPTIONS.maxTokens,
  verifyMaxTokens = P10_DEFAULT_OPTIONS.verifyMaxTokens,
  enableThinking = false,
  verifyEnableThinking = false,
  concurrency = 3,
  includeRejectedNoise = false,
  onProgress = null,
  fetchImpl = fetch,
  sleepImpl = undefined,
} = {}) {
  const targetPlaces = locatedOnly ? (places ?? []).filter((place) => Boolean(place?.point)) : (places ?? [])
  const { units, byChapter, chapterTitles } = collectNarrativeUnits(books, { skipStandaloneBracketNotes })
  const emptyStats = {
    mode: verify ? 'p10v' : 'p10',
    total: 0,
    totalWindows: 0,
    activeWindows: 0,
    skippedZeroPlaceWindows: 0,
    skippedZeroPeopleWindows: 0,
    cachedHits: 0,
    cachedWindowHits: 0,
    verifyCachedHits: 0,
    llmCalls: 0,
    pass1LlmCalls: 0,
    verifyLlmCalls: 0,
    fallbackCount: 0,
    fallbackWindows: 0,
    verifyFallbackClaims: 0,
    verifiedClaimsCount: 0,
    demotedByVerifyCount: 0,
    omittedNoiseCount: 0,
    unresolvedOutputsCount: 0,
  }
  if (units.length === 0 || !Array.isArray(people) || people.length === 0 || targetPlaces.length === 0) {
    return { relations: [], stats: emptyStats }
  }

  const callModel = ask
    ? (prompt, tokens, meta) => ask(prompt, tokens, meta)
    : url
      ? (prompt, tokens, meta) => openAiChat(url, {
        model,
        prompt,
        maxTokens: tokens,
        enableThinking: meta?.enableThinking ?? enableThinking,
        fetchImpl,
        ...(sleepImpl ? { sleepImpl } : {}),
      })
      : null
  if (!callModel) throw new Error('extractContextualRelationsWithLlm requires either `ask` or `url`.')

  const unitOrder = new Map(units.map((u, idx) => [u.id, idx]))
  const peopleByKey = new Map(people.map((p) => [p.key, p]))
  const placesByKey = new Map(targetPlaces.map((p) => [p.key, p]))

  const windows = buildBookContextTargetWindows(books, {
    maxTargetUnits,
    maxTargetWords,
    contextUnits,
    skipStandaloneBracketNotes,
  })
  const detectedPlacesByUnit = detectBookUnitPlaces(units, targetPlaces)
  const detectedPlaceSets = new Map(
    [...detectedPlacesByUnit.entries()].map(([unitId, placeKeys]) => [unitId, new Set(placeKeys)]),
  )

  const placeWindows = windows.filter((win) => (
    win.targetUnits.some((u) => (detectedPlaceSets.get(u.id)?.size ?? 0) > 0)
  ))
  const skippedZeroPlaceWindows = windows.length - placeWindows.length

  if (placeWindows.length === 0) {
    return {
      relations: [],
      stats: { ...emptyStats, totalWindows: windows.length, skippedZeroPlaceWindows },
    }
  }

  const { personUnits, unitPeople, chapterTitleHasPerson } = buildPersonUnitPresence(units, people, { chapterTitles })

  const activeWindows = skipZeroPeopleWindows
    ? placeWindows.filter((win) => windowHasPotentialPerson(win, byChapter.get(win.chapterSlug) ?? [], unitPeople, chapterTitleHasPerson))
    : placeWindows
  const skippedZeroPeopleWindows = placeWindows.length - activeWindows.length

  if (activeWindows.length === 0) {
    return {
      relations: [],
      stats: { ...emptyStats, totalWindows: windows.length, skippedZeroPlaceWindows, skippedZeroPeopleWindows },
    }
  }

  let cachedWindowHits = 0
  let pass1LlmCalls = 0
  let fallbackWindows = 0
  let unresolvedOutputsCount = 0
  let completedWindows = 0

  const windowPredictions = new Array(activeWindows.length)
  let nextWin = 0
  const workerCount = Math.max(1, Math.min(Math.floor(Number(concurrency) || 1), activeWindows.length))

  async function processWindow(win, idx) {
    const chapterUnits = byChapter.get(win.chapterSlug) ?? []
    const windowPeople = selectWindowPeopleRoster(win, people, {
      chapterUnits,
      unitPeople,
      personUnits,
      maxPeoplePerWindow,
      minProtagonists,
    })

    // Places roster: all places attested in targetUnits (first) + contextUnits (for reading continuity).
    const windowPlaceKeys = []
    const seenPlace = new Set()
    for (const u of [...win.targetUnits, ...win.contextUnits]) {
      for (const pKey of detectedPlacesByUnit.get(u.id) ?? []) {
        if (!seenPlace.has(pKey) && placesByKey.has(pKey)) {
          seenPlace.add(pKey)
          windowPlaceKeys.push(pKey)
        }
      }
    }
    const windowPlaces = windowPlaceKeys.map((k) => placesByKey.get(k))

    const prompt = buildP10WindowPrompt({
      win,
      people: windowPeople,
      places: windowPlaces,
      detectedPlacesByUnit,
      workTitle,
      language,
      setting,
    })

    const cacheKey = p10WindowCacheKey(model, enableThinking, prompt)
    if (cache?.has(cacheKey)) {
      const saved = cache.get(cacheKey)
      if (saved && Array.isArray(saved.predictions)) {
        cachedWindowHits += 1
        windowPredictions[idx] = saved.predictions.filter((pred) => (
          pred
          && win.targetUnitIds.has(pred.unit)
          && detectedPlaceSets.get(pred.unit)?.has(pred.place)
          && peopleByKey.has(pred.person)
          && placesByKey.has(pred.place)
          && RELATION_ROLE_SET.has(pred.role)
          && RELATION_FRAME_SET.has(pred.frame)
        ))
        completedWindows += 1
        onProgress?.({ stage: 'pass1', done: completedWindows, total: activeWindows.length, cachedHits: cachedWindowHits, llmCalls: pass1LlmCalls })
        return
      }
    }

    let parsed = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        pass1LlmCalls += 1
        // On a retry after parse/schema failure (e.g. JSON truncation on an unusually dense 12-unit
        // expedition window), widen the token ceiling while staying safely inside a 16k context window.
        const attemptMaxTokens = attempt === 0
          ? maxTokens
          : Math.min(8192, Math.max(maxTokens, Math.round(maxTokens * 1.5)))
        const reply = await callModel(prompt, attemptMaxTokens, {
          stage: 'p10-window',
          enableThinking,
          windowIndex: win.windowIndex,
          attempt,
        })
        const candidate = parseP10RelationsReply(reply, {
          targetUnits: win.targetUnits,
          people: windowPeople,
          places: windowPlaces,
        })
        if (candidate.validSchema) {
          parsed = candidate
          break
        }
      } catch {
        // HTTP/transport error: stop retrying this window and fall back deterministically (without caching failure).
        parsed = null
        break
      }
    }

    if (parsed?.validSchema) {
      unresolvedOutputsCount += parsed.unresolvedCount
      // Deterministic per-unit place-anchor filter: drop any prediction whose place is not attested in that unit.
      const anchored = parsed.predictions
        .filter((pred) => (
          win.targetUnitIds.has(pred.unit)
          && detectedPlaceSets.get(pred.unit)?.has(pred.place)
          && peopleByKey.has(pred.person)
          && placesByKey.has(pred.place)
        ))
        .map((pred) => ({
          person: pred.person,
          place: pred.place,
          unit: pred.unit,
          role: pred.role,
          frame: pred.frame,
          seq: pred.seq,
          confidence: pred.confidence,
        }))
      cache?.set(cacheKey, { stage: 'p10-window', predictions: anchored })
      windowPredictions[idx] = anchored
    } else {
      fallbackWindows += 1
      windowPredictions[idx] = deterministicFallbackForWindow(win, windowPeople, windowPlaces, detectedPlaceSets)
    }

    completedWindows += 1
    onProgress?.({ stage: 'pass1', done: completedWindows, total: activeWindows.length, cachedHits: cachedWindowHits, llmCalls: pass1LlmCalls })
  }

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextWin < activeWindows.length) {
      const idx = nextWin
      nextWin += 1
      await processWindow(activeWindows[idx], idx)
    }
  }))

  let mergedPredictions = deduplicateP10Predictions(windowPredictions.flat().filter(Boolean))

  // ---- Optional Pass 2 (`P10v` batched physical-claim verifier) -------------------------------------------
  let verifyCachedHits = 0
  let verifyLlmCalls = 0
  let verifyFallbackClaims = 0
  let verifiedClaimsCount = 0
  let demotedByVerifyCount = 0

  if (verify) {
    const physicalClaims = []
    const passthrough = []
    for (const pred of mergedPredictions) {
      if (isActivePhysicalPrediction(pred)) physicalClaims.push(pred)
      else passthrough.push(pred)
    }
    verifiedClaimsCount = physicalClaims.length

    if (physicalClaims.length > 0) {
      const batchLen = Math.max(1, Math.floor(Number(verifyBatchSize) || P10_DEFAULT_OPTIONS.verifyBatchSize))
      const batches = []
      for (let i = 0; i < physicalClaims.length; i += batchLen) {
        batches.push(physicalClaims.slice(i, i + batchLen))
      }

      const batchOutcomes = new Array(batches.length)
      let nextBatch = 0
      let completedBatches = 0
      const verifyWorkers = Math.max(1, Math.min(Math.floor(Number(concurrency) || 1), batches.length))

      await Promise.all(Array.from({ length: verifyWorkers }, async () => {
        while (nextBatch < batches.length) {
          const bIdx = nextBatch
          nextBatch += 1
          const batch = batches[bIdx]
          const verifyPrompt = buildP10VerifyPrompt({
            claimsBatch: batch,
            units,
            unitOrder,
            peopleByKey,
            placesByKey,
            workTitle,
            language,
            setting,
          })
          const vKey = p10VerifyCacheKey(model, verifyEnableThinking, verifyPrompt)

          let verdictsMap = null
          if (cache?.has(vKey)) {
            const saved = cache.get(vKey)
            if (saved && Array.isArray(saved.verdicts)) {
              verifyCachedHits += 1
              verdictsMap = new Map(saved.verdicts)
            }
          }

          if (!verdictsMap) {
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                verifyLlmCalls += 1
                const reply = await callModel(verifyPrompt, verifyMaxTokens, {
                  stage: 'p10v-verify',
                  enableThinking: verifyEnableThinking,
                  batchIndex: bIdx,
                  attempt,
                })
                const parsedVerify = parseP10VerifyReply(reply, batch.length)
                if (parsedVerify.validSchema) {
                  verdictsMap = parsedVerify.verdicts
                  cache?.set(vKey, {
                    stage: 'p10v-batch',
                    verdicts: [...verdictsMap.entries()],
                  })
                  break
                }
              } catch {
                verdictsMap = null
                break
              }
            }
          }

          batchOutcomes[bIdx] = { batch, verdictsMap }
          completedBatches += 1
          onProgress?.({ stage: 'pass2-verify', done: completedBatches, total: batches.length, cachedHits: verifyCachedHits, llmCalls: verifyLlmCalls })
        }
      }))

      const verified = []
      for (const { batch, verdictsMap } of batchOutcomes) {
        for (let i = 0; i < batch.length; i += 1) {
          const claim = batch[i]
          const verdict = verdictsMap?.get(i) ?? null
          if (!verdict) {
            verifyFallbackClaims += 1
            verified.push(claim)
            continue
          }
          let nextRole = verdict.role ?? claim.role
          let nextFrame = verdict.frame ?? claim.frame
          const nextSeq = verdict.seq ?? claim.seq
          if (verdict.keep === false && PHYSICAL_ROLE_SET.has(nextRole) && ACTIVE_FRAME_SET.has(nextFrame)) {
            nextRole = 'mentioned-with'
          }
          const stillPhysical = PHYSICAL_ROLE_SET.has(nextRole) && ACTIVE_FRAME_SET.has(nextFrame)
          if (!stillPhysical) demotedByVerifyCount += 1
          verified.push({
            person: claim.person,
            place: claim.place,
            unit: claim.unit,
            role: nextRole,
            frame: nextFrame,
            seq: nextSeq,
            confidence: stillPhysical && verdict.keep === true ? 'high' : claim.confidence,
          })
        }
      }
      mergedPredictions = deduplicateP10Predictions([...passthrough, ...verified])
    }
  }

  // ---- Final compact filtering & deterministic ordering (ZERO prose fields) -------------------------------
  let omittedNoiseCount = 0
  const kept = []
  for (const pred of mergedPredictions) {
    const isRejectedNoise = pred.role === 'mentioned-with' || !ACTIVE_FRAME_SET.has(pred.frame)
    if (!includeRejectedNoise && isRejectedNoise) {
      omittedNoiseCount += 1
      continue
    }
    kept.push({
      person: pred.person,
      place: pred.place,
      unit: pred.unit,
      role: pred.role,
      frame: pred.frame,
      seq: Number.isSafeInteger(pred.seq) && pred.seq >= 1 ? pred.seq : 1,
      confidence: normalizeP10Confidence(pred.confidence, 'medium'),
    })
  }

  kept.sort((left, right) => (
    (unitOrder.get(left.unit) ?? 0) - (unitOrder.get(right.unit) ?? 0)
    || left.person.localeCompare(right.person)
    || left.seq - right.seq
    || left.place.localeCompare(right.place)
  ))

  return {
    relations: kept,
    stats: {
      mode: verify ? 'p10v' : 'p10',
      total: kept.length,
      totalWindows: windows.length,
      activeWindows: activeWindows.length,
      skippedZeroPlaceWindows,
      skippedZeroPeopleWindows,
      cachedHits: cachedWindowHits + verifyCachedHits,
      cachedWindowHits,
      verifyCachedHits,
      llmCalls: pass1LlmCalls + verifyLlmCalls,
      pass1LlmCalls,
      verifyLlmCalls,
      fallbackCount: fallbackWindows + verifyFallbackClaims,
      fallbackWindows,
      verifyFallbackClaims,
      verifiedClaimsCount,
      demotedByVerifyCount,
      omittedNoiseCount,
      unresolvedOutputsCount,
    },
  }
}

export function relationCacheKey(model, candidate) {
  return createHash('sha256')
    .update(`rel-v3\n${model}\n${candidate.person}\n${candidate.place}\n${candidate.unit}\n${candidate.sentence}\n${candidate.excerpt}`)
    .digest('hex')
}

export function buildRelationBatchPrompt(batch, { language = 'English', setting = null } = {}) {
  const era = setting && Number.isInteger(setting.startYear) && Number.isInteger(setting.endYear)
    ? ` set in ${formatHistoricalYear(setting.startYear)}–${formatHistoricalYear(setting.endYear)}`
    : ''
  const lines = [
    `Classify the narrative relationship between each person and place in these excerpts from a book in ${language}${era}.`,
    'Choose exactly one role for each item:',
    '- "travels-to": the person physically travels, arrives, departs, sails, marches, rides, flees, returns, or is escorted/sent to or from the place in this passage.',
    '- "located-at": the person is physically present, living, dwelling, staying, waiting, meeting, dying, or acting at/in the place in this passage.',
    '- "origin-of": the place is named as the person\'s birthplace, homeland, ancestry, or personal title of origin/rulership (e.g. "Phanes of Halicarnassus", "King of Persia") without narrating physical presence there right now.',
    '- "mentioned-with": the person and place merely appear together (spoken of in dialogue, hypothetical/negated travel, comparison, news/hearsay, or unrelated sentences).',
    'Give confidence: "high", "medium", or "low".',
    'Answer with JSON only: {"relations":[{"id":0,"role":"located-at|travels-to|origin-of|mentioned-with","confidence":"high|medium|low"}]}',
    'Items:',
  ]
  for (const [index, item] of batch.entries()) {
    lines.push(`${index}. Person: ${item.personLabel} | Place: ${item.placeLabel} | Excerpt: ${item.excerpt}`)
  }
  return lines.join('\n')
}

export function parseRelationBatchReply(reply, expectedLength) {
  const text = String(reply ?? '').trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  let parsed
  try { parsed = JSON.parse(text) } catch { return new Map() }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.relations) ? parsed.relations : null
  if (!list) return new Map()
  const answers = new Map()
  for (const [pos, entry] of list.entries()) {
    if (!entry || typeof entry !== 'object') continue
    const id = Number.isInteger(entry.id) ? entry.id : (list.length === expectedLength ? pos : -1)
    if (id < 0 || id >= expectedLength) continue
    const role = typeof entry.role === 'string' ? entry.role.trim().toLowerCase() : ''
    if (!RELATION_ROLE_SET.has(role)) continue
    const rawConf = typeof entry.confidence === 'string' ? entry.confidence.trim().toLowerCase() : 'medium'
    const confidence = CONFIDENCE_SET.has(rawConf) ? rawConf : 'medium'
    answers.set(id, { role, confidence })
  }
  return answers
}

/**
 * Classifies co-occurrence candidates using a batched LLM caller with per-`(person, place, unit)`
 * disk cache (`LineCache`). Interrupted runs resume instantly from the cache.
 * Output objects NEVER contain raw prose excerpts.
 */
export async function classifyRelationsWithLlm(candidates, { ask, model, cache, language = 'English', setting = null, batchSize = 12, concurrency = 1, onProgress = null } = {}) {
  const results = new Array(candidates.length)
  const uncached = []
  let cachedHits = 0
  let llmCalls = 0
  let fallbackCount = 0

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]
    const key = relationCacheKey(model, candidate)
    if (cache?.has(key)) {
      const saved = cache.get(key)
      if (saved && RELATION_ROLE_SET.has(saved.role)) {
        results[i] = { role: saved.role, confidence: CONFIDENCE_SET.has(saved.confidence) ? saved.confidence : 'medium' }
        cachedHits += 1
        continue
      }
    }
    uncached.push({ index: i, key, candidate })
  }

  const slices = []
  for (let at = 0; at < uncached.length; at += batchSize) {
    slices.push(uncached.slice(at, at + batchSize))
  }

  let nextSlice = 0
  let completed = 0
  const workers = Math.max(1, Math.min(Number(concurrency) || 1, slices.length || 1))

  async function processSlice(slice) {
    const prompt = buildRelationBatchPrompt(slice.map((item) => item.candidate), { language, setting })
    const maxTokens = Math.max(400, slice.length * 80)
    let parsed = new Map()
    try {
      llmCalls += 1
      const reply = await ask(prompt, maxTokens)
      parsed = parseRelationBatchReply(reply, slice.length)
    } catch {
      parsed = new Map()
    }

    const missing = []
    for (let pos = 0; pos < slice.length; pos += 1) {
      const verdict = parsed.get(pos)
      if (verdict) {
        results[slice[pos].index] = verdict
        cache?.set(slice[pos].key, verdict)
      } else {
        missing.push(slice[pos])
      }
    }

    // Retry any single item missed in a batch reply individually once, then fall back deterministically.
    for (const item of missing) {
      let verdict = null
      if (slice.length > 1) {
        try {
          llmCalls += 1
          const singlePrompt = buildRelationBatchPrompt([item.candidate], { language, setting })
          const singleReply = await ask(singlePrompt, 240)
          verdict = parseRelationBatchReply(singleReply, 1).get(0) ?? null
        } catch {
          verdict = null
        }
      }
      if (verdict) {
        results[item.index] = verdict
        cache?.set(item.key, verdict)
      } else {
        fallbackCount += 1
        results[item.index] = item.candidate.deterministic
      }
    }

    completed += slice.length
    if (onProgress) onProgress({ done: Math.min(completed, uncached.length), total: uncached.length, cachedHits, llmCalls })
  }

  await Promise.all(Array.from({ length: workers }, async () => {
    while (nextSlice < slices.length) {
      const slice = slices[nextSlice]
      nextSlice += 1
      await processSlice(slice)
    }
  }))

  const relations = candidates.map((candidate, index) => {
    const verdict = results[index] ?? candidate.deterministic
    return {
      person: candidate.person,
      place: candidate.place,
      unit: candidate.unit,
      sentence: candidate.sentence,
      role: verdict.role,
      confidence: verdict.confidence,
      start: candidate.start,
      end: candidate.end,
    }
  })
  return { relations, stats: { total: relations.length, cachedHits, llmCalls, fallbackCount } }
}

/** Deterministic-only conversion of co-occurrence candidates to compact v3 relations[] (zero text quotes). */
export function deterministicRelationsOf(candidates) {
  return candidates.map((candidate) => ({
    person: candidate.person,
    place: candidate.place,
    unit: candidate.unit,
    sentence: candidate.sentence,
    role: candidate.deterministic.role,
    confidence: candidate.deterministic.confidence,
    start: candidate.start,
    end: candidate.end,
  }))
}

/** Fallback co-occurrence relations from unit overlap alone when full installed edition text is unavailable. */
export function unitOverlapFallbackRelations(people, places, { locatedOnly = false } = {}) {
  const targetPlaces = locatedOnly ? places.filter((place) => Boolean(place.point)) : places
  const placesByUnit = new Map()
  for (const place of targetPlaces) {
    for (const unit of place.units ?? []) {
      let list = placesByUnit.get(unit)
      if (!list) { list = []; placesByUnit.set(unit, list) }
      list.push(place.key)
    }
  }
  const relations = []
  for (const person of people) {
    for (const unit of person.units ?? []) {
      const coPlaces = placesByUnit.get(unit)
      if (!coPlaces) continue
      for (const placeKey of coPlaces) {
        relations.push({ person: person.key, place: placeKey, unit, role: 'mentioned-with', confidence: 'low' })
      }
    }
  }
  return relations
}

// ---- 7. End-to-end pack upgrade (v2 -> v3) ------------------------------------------------------------------

/**
 * Upgrades an existing v2 (or v3) work-names pack to `minnex.work-names/3`:
 * - removes resurrected `pack.removed` forms
 * - excludes paratext divisions and footnotes
 * - classifies places with `spatialRole` & `approximate`
 * - computes compact sentence-level `relations[]` (deterministic or GPU LLM)
 * - validates with `validatePack`
 */
export async function enrichPack(pack, {
  parsed = null,
  skipLlm = true,
  mode = 'window',
  verify = false,
  verifyBatchSize = P10_DEFAULT_OPTIONS.verifyBatchSize,
  maxTargetUnits = P10_DEFAULT_OPTIONS.maxTargetUnits,
  maxTargetWords = P10_DEFAULT_OPTIONS.maxTargetWords,
  contextUnits = P10_DEFAULT_OPTIONS.contextUnits,
  maxPeoplePerWindow = P10_DEFAULT_OPTIONS.maxPeoplePerWindow,
  skipZeroPeopleWindows = P10_DEFAULT_OPTIONS.skipZeroPeopleWindows,
  enableThinking = false,
  verifyEnableThinking = false,
  workTitle = null,
  ask = null,
  url = null,
  model = null,
  via = null,
  cache = null,
  wikidata = null,
  fetchWikidata = false,
  locatedOnly = false,
  batchSize = 12,
  concurrency = 1,
  language = 'English',
  builtAt = new Date().toISOString().slice(0, 10),
  onProgress = null,
} = {}) {
  const beforeCounts = {
    people: pack.people.length,
    places: pack.places.length,
    events: pack.events.length,
    groups: pack.groups.length,
    located: pack.places.filter((place) => Boolean(place.point)).length,
    relations: pack.relations?.length ?? 0,
  }

  // Step 1: Prune resurrected forms from pack.removed.
  const { pack: pruned, removedEntries, prunedForms } = pruneResurrectedForms(pack)

  // Step 2: Filter paratext divisions and footnotes.
  const paratextSlugs = new Set()
  const narrativeBooks = parsed ? parsed.books.filter((book) => {
    if (isParatextDivision(book)) { paratextSlugs.add(book.slug); return false }
    return true
  }) : null

  let paratextUnitsRemoved = 0
  const paratextOnlyEntriesRemoved = []

  if (narrativeBooks && narrativeBooks.length > 0) {
    // Re-attest surviving entries strictly against non-paratext narrative unit.text (never unit.footnotes).
    const allEntries = Object.keys(NAME_PACK_LISTS).flatMap((list) => pruned[list].map((entry) => ({ list, entry })))
    const claims = allEntries.map(({ entry }, index) => ({
      key: String(index),
      label: entry.label,
      matchNames: entry.matchNames,
      ...(entry.notNames ? { notNames: entry.notNames } : {}),
    }))
    const standing = findNameClaims(narrativeBooks, claims)
    const nextLists = Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, []]))
    for (const [index, { list, entry }] of allEntries.entries()) {
      const found = (standing.get(String(index)) ?? []).map((where) => `${where.book}/${where.unit}`)
      const prevParatext = (entry.units ?? []).filter((address) => isParatextUnitAddress(address, paratextSlugs)).length
      paratextUnitsRemoved += prevParatext
      if (found.length === 0) {
        paratextOnlyEntriesRemoved.push({ kind: entry.kind, key: entry.key, label: entry.label })
        continue
      }
      // Keep only printed forms that actually stand in narrativeBooks so unprintedForms(v3, parsed.books) === [].
      const narrativeText = narrativeBooks.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')
      const printedForms = entry.matchNames.filter((form) => formIsPrinted(narrativeText, form))
      if (printedForms.length === 0) {
        paratextOnlyEntriesRemoved.push({ kind: entry.kind, key: entry.key, label: entry.label })
        continue
      }
      const updated = { ...entry, matchNames: printedForms, units: found }
      if (!printedForms.includes(updated.label)) updated.label = printedForms[0]
      if (Array.isArray(updated.notNames)) {
        const validNotNames = updated.notNames.filter((phrase) => printedForms.some((form) => phrase.length > form.length && formIsPrinted(phrase, form)))
        if (validNotNames.length > 0) updated.notNames = validNotNames
        else delete updated.notNames
      }
      nextLists[list].push(updated)
    }
    for (const list of Object.keys(NAME_PACK_LISTS)) pruned[list] = nextLists[list]
  } else {
    // No installed edition text: filter out paratext unit addresses by slug pattern.
    for (const list of Object.keys(NAME_PACK_LISTS)) {
      const kept = []
      for (const entry of pruned[list]) {
        if (!Array.isArray(entry.units)) { kept.push(entry); continue }
        const filtered = entry.units.filter((address) => !isParatextUnitAddress(address, paratextSlugs))
        paratextUnitsRemoved += entry.units.length - filtered.length
        if (filtered.length === 0) {
          paratextOnlyEntriesRemoved.push({ kind: entry.kind, key: entry.key, label: entry.label })
          continue
        }
        kept.push({ ...entry, units: filtered })
      }
      pruned[list] = kept
    }
  }

  // Step 3: Classify place spatialRole & approximate.
  const { places: classifiedPlaces, roleCounts, approximateCount } = await classifyPlaces(pruned.places, { wikidata, fetchWikidata })
  pruned.places = classifiedPlaces

  // Step 4: Extract & classify person–place relations[].
  let relations = []
  let relationStats = { total: 0, cachedHits: 0, llmCalls: 0, fallbackCount: 0, textAvailable: Boolean(narrativeBooks && narrativeBooks.length > 0) }
  if (narrativeBooks && narrativeBooks.length > 0) {
    if (!skipLlm && (ask || url) && model) {
      if (mode === 'pair') {
        const pairAsk = ask ?? ((prompt, maxTokens) => openAiChat(url, { model, prompt, maxTokens, enableThinking }))
        const candidates = extractCoOccurrences(narrativeBooks, pruned.people, pruned.places, { locatedOnly })
        const classified = await classifyRelationsWithLlm(candidates, {
          ask: pairAsk,
          model,
          cache,
          language,
          setting: pruned.setting,
          batchSize,
          concurrency,
          onProgress,
        })
        relations = classified.relations
        relationStats = { ...classified.stats, mode: 'pair', textAvailable: true }
      } else {
        const extracted = await extractContextualRelationsWithLlm(narrativeBooks, pruned.people, pruned.places, {
          ask,
          url,
          model,
          cache,
          language,
          setting: pruned.setting,
          workTitle: workTitle ?? workPriorityMetadata(pruned.workId, { pack: pruned }).title,
          locatedOnly,
          maxTargetUnits,
          maxTargetWords,
          contextUnits,
          maxPeoplePerWindow,
          skipZeroPeopleWindows,
          verify,
          verifyBatchSize,
          enableThinking,
          verifyEnableThinking,
          concurrency,
          onProgress,
        })
        relations = extracted.relations
        relationStats = { ...extracted.stats, textAvailable: true }
      }
    } else {
      const candidates = extractCoOccurrences(narrativeBooks, pruned.people, pruned.places, { locatedOnly })
      relations = deterministicRelationsOf(candidates)
      relationStats = { total: relations.length, mode: 'deterministic', cachedHits: 0, llmCalls: 0, fallbackCount: 0, textAvailable: true }
    }
  } else {
    relations = unitOverlapFallbackRelations(pruned.people, pruned.places, { locatedOnly })
    relationStats = { total: relations.length, mode: 'unit-overlap', cachedHits: 0, llmCalls: 0, fallbackCount: 0, textAvailable: false }
  }

  // Assemble v3 pack.
  const v3 = {
    ...pruned,
    format: NAME_PACK_FORMAT_V3,
    builder: NAME_PACK_BUILDER_V3,
    ...(skipLlm ? {} : { model: { id: model ?? pruned.model?.id ?? 'unknown', via: via ?? pruned.model?.via ?? 'Direct OpenAI-compatible HTTP' } }),
    builtAt: builtAt ?? pruned.builtAt,
    paratextExcluded: true,
    counts: {
      people: pruned.people.length,
      places: pruned.places.length,
      events: pruned.events.length,
      groups: pruned.groups.length,
      identified: pruned.people.filter((entry) => Boolean(entry.identity)).length,
      located: pruned.places.filter((entry) => Boolean(entry.point)).length,
      relations: relations.length,
    },
    relations,
  }

  const problems = validatePack(v3)
  if (problems.length > 0) {
    throw new Error(`Enriched v3 pack for ${v3.workId} failed validation: ${problems.slice(0, 8).join('; ')}`)
  }
  const missingForms = parsed ? unprintedForms(v3, parsed.books) : []

  const relationRoleCounts = Object.fromEntries(PERSON_PLACE_RELATION_ROLES.map((role) => [role, 0]))
  for (const rel of relations) relationRoleCounts[rel.role] = (relationRoleCounts[rel.role] ?? 0) + 1

  const personStats = (personKey) => {
    const mine = relations.filter((rel) => rel.person === personKey)
    const byRole = Object.fromEntries(PERSON_PLACE_RELATION_ROLES.map((role) => [role, 0]))
    const presentPlaces = new Set()
    const allPlaces = new Set()
    for (const rel of mine) {
      byRole[rel.role] = (byRole[rel.role] ?? 0) + 1
      allPlaces.add(rel.place)
      if (PHYSICAL_ROLE_SET.has(rel.role) && ACTIVE_FRAME_SET.has(rel.frame ?? 'current')) presentPlaces.add(rel.place)
    }
    return { total: mine.length, byRole, uniquePlaces: allPlaces.size, presentPlaces: presentPlaces.size }
  }

  return {
    pack: v3,
    metrics: {
      workId: v3.workId,
      before: beforeCounts,
      after: v3.counts,
      removedResurrectedEntries: removedEntries,
      prunedResurrectedForms: prunedForms,
      paratextDivisionsSkipped: [...paratextSlugs],
      paratextUnitsRemoved,
      paratextOnlyEntriesRemovedCount: paratextOnlyEntriesRemoved.length,
      spatialRoleCounts: roleCounts,
      approximatePlaces: approximateCount,
      relationRoleCounts,
      relationStats,
      unprintedFormsCount: missingForms.length,
      personStats,
    },
  }
}

// ---- 8. Direct OpenAI-compatible HTTP chat helper (used when --apps is omitted) -----------------------------

const DEFAULT_HTTP_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 10_000, 20_000])

function normalizeChatUrl(baseUrl) {
  const clean = String(baseUrl ?? '').trim().replace(/\/+$/u, '')
  if (!clean) throw new Error('OpenAI-compatible --url is empty.')
  if (/\/chat\/completions$/u.test(clean)) return clean
  if (/\/v1$/u.test(clean)) return `${clean}/chat/completions`
  return `${clean}/v1/chat/completions`
}

/**
 * Direct OpenAI-compatible `/v1/chat/completions` helper sending explicit
 * `chat_template_kwargs: { enable_thinking: false }` by default so Gemma 4 on llama.cpp/vLLM
 * never enters unconstrained thinking loops when non-thinking extraction is requested.
 */
export async function openAiChat(
  baseUrl,
  {
    model,
    prompt,
    messages = null,
    maxTokens = 4096,
    enableThinking = false,
    reasoningEffort = null,
    timeoutMs = 5 * 60_000,
    maxRetries = 3,
    retryDelaysMs = DEFAULT_HTTP_RETRY_DELAYS_MS,
    fetchImpl = fetch,
    sleepImpl = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const endpoint = normalizeChatUrl(baseUrl)
  const chatMessages = Array.isArray(messages) ? messages : [{ role: 'user', content: prompt }]
  const payload = {
    model,
    temperature: 0,
    max_tokens: maxTokens,
    messages: chatMessages,
    ...(typeof enableThinking === 'boolean'
      ? { chat_template_kwargs: { enable_thinking: enableThinking } }
      : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  }
  const bodyText = JSON.stringify(payload)
  let lastError = null

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error(`LLM request timed out after ${timeoutMs} ms`)), timeoutMs)
      : null
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: bodyText,
        signal: controller.signal,
      })
      if (response.status === 429 || response.status >= 500) {
        const text = (await response.text().catch(() => '')).slice(0, 200)
        lastError = new Error(`LLM endpoint answered ${response.status}: ${text}`)
        if (attempt < maxRetries) {
          const retryAfterSec = Number(response.headers?.get?.('retry-after'))
          const fallbackDelay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 60_000)
            : fallbackDelay
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      if (!response.ok) {
        const text = (await response.text().catch(() => '')).slice(0, 200)
        const error = new Error(`LLM endpoint answered ${response.status}: ${text}`)
        error.nonRetryable = true
        throw error
      }
      const raw = await response.text()
      let body
      try {
        body = JSON.parse(raw)
      } catch (parseError) {
        lastError = new Error(`LLM endpoint returned invalid JSON: ${parseError.message}`)
        if (attempt < maxRetries) {
          const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      return stripThinkBlocks(body?.choices?.[0]?.message?.content ?? '')
    } catch (error) {
      if (error?.nonRetryable || attempt >= maxRetries) throw error
      lastError = error
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
      await sleepImpl(delayMs)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  throw lastError ?? new Error('LLM request failed.')
}

// ---- 9. GPU lock (same protocol as build-work-names.mjs) ----------------------------------------------------

function processRuns(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

async function acquireGpuLock(gpuLock, label) {
  if (!gpuLock) return () => {}
  const lockOwner = join(gpuLock, 'owner.txt')
  const release = () => {
    try {
      if (readFileSync(lockOwner, 'utf8').startsWith(`pid ${process.pid} `)) {
        unlinkSync(lockOwner)
        rmdirSync(gpuLock)
      }
    } catch { /* already released or not ours */ }
  }
  for (let waited = 0; ; waited += 30) {
    try {
      mkdirSync(gpuLock)
      writeFileSync(lockOwner, `pid ${process.pid} enrich-work-relations ${label}, since ${new Date().toISOString()}\n`)
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const holder = Number(/^pid (\d+) /u.exec(existsSync(lockOwner) ? readFileSync(lockOwner, 'utf8') : '')?.[1])
      if (holder && !processRuns(holder)) {
        console.log(`GPU lock held by ended pid ${holder}; taking over ${gpuLock}`)
        unlinkSync(lockOwner)
        rmdirSync(gpuLock)
        continue
      }
      if (waited % 300 === 0) console.log(`GPU lock busy (${gpuLock}); waiting...`)
      await new Promise((done) => setTimeout(done, 30_000))
    }
  }
  process.on('exit', release)
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))
  return release
}

// ---- 10. CLI ------------------------------------------------------------------------------------------------

function printQueue(queue) {
  console.log(`Prioritized corpus queue (${queue.length} works — Norwegian & English oldest-first, then other languages oldest-first):`)
  for (const [index, item] of queue.entries()) {
    const tierLabel = item.tier === 0 ? 'NO/EN' : 'OTHER'
    const era = `${formatHistoricalYear(item.startYear)}–${formatHistoricalYear(item.endYear)}`
    console.log(`  ${String(index + 1).padStart(2, ' ')}. [${tierLabel}] ${item.language.padEnd(4)} ${era.padEnd(20)} ${item.workId}`)
  }
}

function discoverPacks(sourceDir) {
  return readdirSync(sourceDir)
    .filter((name) => name.endsWith('.names.json'))
    .sort()
    .map((name) => {
      const workId = name.replace(/\.names\.json$/u, '')
      const file = join(sourceDir, name)
      const pack = JSON.parse(readFileSync(file, 'utf8'))
      return { ...workPriorityMetadata(workId, { pack }), file, pack }
    })
}

async function main() {
  const args = process.argv.slice(2)
  const option = (name) => {
    const inlinePrefix = `--${name}=`
    const inline = args.find((arg) => arg.startsWith(inlinePrefix))
    if (inline !== undefined) return inline.slice(inlinePrefix.length)
    const idx = args.indexOf(`--${name}`)
    return idx >= 0 ? args[idx + 1] : undefined
  }
  const flag = (name) => args.includes(`--${name}`)

  const workFlag = option('work')
  const allFlag = flag('all')
  const listOrder = flag('list-order')
  const skipLlm = flag('skip-llm')
  const dryRun = flag('dry-run')
  const locatedOnly = flag('located-only')
  const fetchWikidata = flag('fetch-wikidata') || (!skipLlm && !flag('no-wikidata'))
  const sourceDir = option('source') ? resolve(option('source')) : DEFAULT_REVIEWED_DIR
  const outDir = option('out') ? resolve(option('out')) : sourceDir
  const packsDir = option('packs') ? resolve(option('packs')) : currentStudyPaths().packs
  const appsDir = option('apps') ? resolve(option('apps')) : null
  const url = option('url') ?? null
  const model = option('model') ?? null
  const cacheDir = option('cache') ? resolve(option('cache')) : null
  const gpuLock = option('gpu-lock') ? resolve(option('gpu-lock')) : null
  const mode = String(option('mode') ?? 'window').trim().toLowerCase()
  if (mode !== 'window' && mode !== 'pair') {
    console.error(`Invalid --mode "${mode}". Expected "window" (P10 default) or "pair" (legacy P0).`)
    process.exit(2)
  }
  const verify = flag('verify')
  const enableThinking = flag('enable-thinking')
  const verifyBatchSize = Math.max(1, Number(option('verify-batch-size') ?? P10_DEFAULT_OPTIONS.verifyBatchSize))
  const maxTargetUnits = Math.max(1, Number(option('max-target-units') ?? P10_DEFAULT_OPTIONS.maxTargetUnits))
  const maxTargetWords = Math.max(1, Number(option('max-target-words') ?? P10_DEFAULT_OPTIONS.maxTargetWords))
  const contextUnits = Math.max(0, Number(option('context-units') ?? P10_DEFAULT_OPTIONS.contextUnits))
  const maxPeoplePerWindow = Math.max(1, Number(option('max-people') ?? P10_DEFAULT_OPTIONS.maxPeoplePerWindow))
  const batchSize = Math.max(1, Number(option('batch-size') ?? 12))
  const concurrency = Math.max(1, Number(option('concurrency') ?? 3))
  const reasoningEffort = option('reasoning-effort') ?? null
  const onlyInstalled = flag('only-installed')
  const shardArg = option('shard') ?? null
  const limit = option('limit') ? Math.max(1, Number(option('limit'))) : null

  if (!listOrder && !workFlag && !allFlag) {
    console.error([
      'Usage:',
      '  enrich-work-relations.mjs --list-order [--source <folder>]',
      '  enrich-work-relations.mjs --work <workId> [--skip-llm] [--dry-run] [--packs <folder>] [--out <folder>]',
      '  enrich-work-relations.mjs --all --url <llm-url> --model <id> --cache <folder> [--mode window|pair] [--verify] [--concurrency <N>] [--apps <Node apps folder>] [--gpu-lock <folder>] [--packs <folder>] [--dry-run]',
    ].join('\n'))
    process.exit(2)
  }

  const allItems = prioritizeWorks(discoverPacks(sourceDir))
  if (listOrder) {
    printQueue(allItems)
    return
  }

  let selected = workFlag
    ? allItems.filter((item) => item.workId === workFlag)
    : allItems
  if (selected.length === 0) {
    console.error(`No reviewed names pack found for work "${workFlag}" in ${sourceDir}.`)
    process.exit(1)
  }
  if (onlyInstalled && packsDir) {
    selected = selected.filter((item) => existsSync(join(packsDir, item.workId)))
  }
  if (shardArg) {
    const match = /^(\d+)\/(\d+)$/u.exec(shardArg)
    if (!match) {
      console.error(`Invalid --shard "${shardArg}" (expected <1..N>/<N>, e.g. 1/2).`)
      process.exit(2)
    }
    const shardIndex = Number(match[1])
    const shardTotal = Number(match[2])
    if (shardIndex < 1 || shardIndex > shardTotal) {
      console.error(`Invalid --shard "${shardArg}": index must be between 1 and ${shardTotal}.`)
      process.exit(2)
    }
    selected = selected.filter((_, idx) => (idx % shardTotal) === (shardIndex - 1))
  }
  if (limit) selected = selected.slice(0, limit)

  if (!skipLlm && (!url || !model || !cacheDir)) {
    console.error('LLM mode requires --url <llm-url> --model <id> --cache <folder> (or pass --skip-llm for deterministic mode).')
    process.exit(2)
  }

  if (dryRun || allFlag) printQueue(selected)

  let ask = null
  const via = appsDir ? 'Minnex Node' : 'Direct OpenAI-compatible HTTP'
  if (!skipLlm) {
    if (appsDir) {
      const socket = nodeEndpoint(appsDir)
      await routeFunctions(socket, { url, label: 'Model backend on this computer', functions: { 'name-relations': model } })
      ask = (prompt, maxTokens, meta = {}) => chat(socket, {
        model,
        functionName: 'name-relations',
        maxTokens,
        options: {
          chat_template_kwargs: { enable_thinking: typeof meta?.enableThinking === 'boolean' ? meta.enableThinking : enableThinking },
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        },
        messages: [{ role: 'user', content: prompt }],
      })
    } else {
      ask = (prompt, maxTokens, meta = {}) => openAiChat(url, {
        model,
        prompt,
        maxTokens,
        enableThinking: typeof meta?.enableThinking === 'boolean' ? meta.enableThinking : enableThinking,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      })
    }
  }

  const releaseLock = !skipLlm ? await acquireGpuLock(gpuLock, workFlag ?? 'all') : () => {}
  try {
    for (const [index, item] of selected.entries()) {
      const { workId, title, pack, language, startYear, endYear } = item
      let parsed = null
      if (packsDir && existsSync(join(packsDir, workId))) {
        try {
          const loaded = await readInstalledEdition(root, workId, packsDir)
          parsed = loaded.parsed
        } catch (error) {
          console.warn(`${workId}: could not read installed edition from ${packsDir} (${error.message}); using pack units only.`)
        }
      }

      const workCacheDir = cacheDir ? join(cacheDir, workId) : null
      if (workCacheDir) mkdirSync(workCacheDir, { recursive: true })
      const cacheFilename = mode === 'pair' ? 'relations.jsonl' : 'relations-p10.jsonl'
      const relationCache = workCacheDir ? new LineCache(join(workCacheDir, cacheFilename)) : null
      const wikidata = fetchWikidata && workCacheDir
        ? wikidataClient({ cache: new LineCache(join(workCacheDir, 'wikidata.jsonl')) })
        : null

      const started = Date.now()
      const { pack: v3, metrics } = await enrichPack(pack, {
        parsed,
        skipLlm,
        mode,
        verify,
        verifyBatchSize,
        maxTargetUnits,
        maxTargetWords,
        contextUnits,
        maxPeoplePerWindow,
        enableThinking,
        verifyEnableThinking: enableThinking,
        workTitle: title,
        ask,
        model,
        via,
        cache: relationCache,
        wikidata,
        fetchWikidata: Boolean(fetchWikidata && wikidata),
        locatedOnly,
        batchSize,
        concurrency,
        language,
        onProgress: ({ stage = 'relations', done, total, cachedHits, llmCalls }) => {
          const step = mode === 'pair' ? batchSize * 5 : 10
          if (done === total || done % step === 0) {
            console.log(`  [${workId}] ${stage} ${done}/${total} (${cachedHits} cached, ${llmCalls} LLM calls)`)
          }
        },
      })
      const elapsedSec = ((Date.now() - started) / 1000).toFixed(2)
      const modeLabel = skipLlm
        ? 'deterministic (--skip-llm)'
        : `${mode === 'pair' ? 'P0 pair' : (verify ? 'P10v window+verify' : 'P10 window')} (${model})`

      console.log(`\n=== [${index + 1}/${selected.length}] ${workId} (${language}, ${formatHistoricalYear(startYear)}–${formatHistoricalYear(endYear)}) — ${modeLabel} in ${elapsedSec}s ===`)
      console.log(`  Format: ${pack.format} -> ${v3.format} (paratextExcluded=${v3.paratextExcluded}, edition text=${metrics.relationStats.textAvailable ? 'installed' : 'unavailable'})`)
      console.log(`  Before: people=${metrics.before.people}, places=${metrics.before.places} (${metrics.before.located} located), events=${metrics.before.events}, groups=${metrics.before.groups}`)
      console.log(`  After:  people=${metrics.after.people}, places=${metrics.after.places} (${metrics.after.located} located), events=${metrics.after.events}, groups=${metrics.after.groups}, relations=${metrics.after.relations}`)
      console.log(`  Cleanup: resurrectedEntriesRemoved=${metrics.removedResurrectedEntries.length} [${metrics.removedResurrectedEntries.map((e) => `${e.kind}:${e.label}`).join(', ') || 'none'}], resurrectedFormsPruned=${metrics.prunedResurrectedForms.length}, paratextDivisions=${metrics.paratextDivisionsSkipped.length}, paratextUnitsStripped=${metrics.paratextUnitsRemoved}, paratextOnlyEntriesDropped=${metrics.paratextOnlyEntriesRemovedCount}`)
      console.log(`  Spatial roles: ${JSON.stringify(metrics.spatialRoleCounts)} (approximate=${metrics.approximatePlaces})`)
      const windowInfo = Number.isInteger(metrics.relationStats.totalWindows)
        ? `, windows=${metrics.relationStats.activeWindows}/${metrics.relationStats.totalWindows} (${metrics.relationStats.skippedZeroPlaceWindows} zero-place${metrics.relationStats.skippedZeroPeopleWindows ? `, ${metrics.relationStats.skippedZeroPeopleWindows} zero-people` : ''} skipped)`
        : ''
      const verifyInfo = verify && Number.isInteger(metrics.relationStats.verifiedClaimsCount)
        ? `, verified=${metrics.relationStats.verifiedClaimsCount} (demoted=${metrics.relationStats.demotedByVerifyCount})`
        : ''
      console.log(`  Relations: ${JSON.stringify(metrics.relationRoleCounts)} (cachedHits=${metrics.relationStats.cachedHits}, llmCalls=${metrics.relationStats.llmCalls}, fallbacks=${metrics.relationStats.fallbackCount}${windowInfo}${verifyInfo})`)
      console.log(`  Validation: validatePack=OK, unprintedForms=${metrics.unprintedFormsCount}`)

      // Highlight key characters (Phanes if present, plus top 3 by relation count).
      const relCountByPerson = new Map()
      for (const rel of v3.relations) relCountByPerson.set(rel.person, (relCountByPerson.get(rel.person) ?? 0) + 1)
      const featuredKeys = [...relCountByPerson.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key]) => key)
      if (relCountByPerson.has('phanes') && !featuredKeys.includes('phanes')) featuredKeys.unshift('phanes')
      if (featuredKeys.length > 0) {
        console.log('  Sample character relations:')
        for (const key of featuredKeys) {
          const person = v3.people.find((entry) => entry.key === key)
          const stats = metrics.personStats(key)
          console.log(`    - ${person?.label ?? key} (${key}): total=${stats.total}, departed=${stats.byRole['departed-from']}, arrived=${stats.byRole['arrived-at']}, passes=${stats.byRole['passes-through']}, located-at=${stats.byRole['located-at']}, travels-to=${stats.byRole['travels-to']}, origin-of=${stats.byRole['origin-of']}, mentioned-with=${stats.byRole['mentioned-with']} (${stats.presentPlaces} present / ${stats.uniquePlaces} total places)`)
        }
      }

      if (!dryRun) {
        mkdirSync(outDir, { recursive: true })
        const outFile = join(outDir, `${workId}.names.json`)
        writeFileSync(outFile, `${JSON.stringify(v3, null, 1)}\n`)
        console.log(`  Wrote: ${outFile}`)
      } else {
        console.log('  [dry-run] No files written.')
      }
    }
  } finally {
    releaseLock()
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
