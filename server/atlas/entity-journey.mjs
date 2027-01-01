// Server-side entity journey assembly & sentence-level presence scoring (pure helpers +
// lightweight service).
//
// Replaces 60+ per-unit client round-trips with one GET /api/atlas/entity-journey?id=... call:
//   1. Loads the entity's passages, located places, dated events, era/setting, and unit text +
//      entity spans in one server pass (zero N+1 HTTP calls, zero GPU required).
//   2. Excludes paratext divisions (Prefaces, Introductions, Forewords, editorial notes) by
//      default unless `includeParatext=1`.
//   3. Consumes pre-processed v3 name-pack `relations[]` AND `bible-relations.json`
//      (`format: "minnex.bible-relations/1"`) FIRST when present — supporting rich directional
//      roles (`departed-from`, `arrived-at`, `passes-through`, `travels-to`, `located-at`),
//      narrative frames (`current`, `flashback`, `future`, `hypothetical`), pronoun-resolved
//      Bible verse injection, within-unit `seq` multi-leg expansion, and multi-book anthology
//      metadata (`bookId`, `bookLabel`, `books`, `breakLinesAtBookBoundary`) with zero runtime
//      LLM cost.
//   4. Otherwise falls back to deterministic clause- and sentence-level + speech/narrative +
//      presence/movement-verb scoring with Early Modern orthographic span matching, and centers
//      each stop's `excerpt` on the best subject + place sentence.

import { maxNumber, minBy } from '../array-safe.mjs'
import { readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import {
  addressSortKey as bibleAddressSortKey,
  bookLabelForOsis,
  buildBookOrderIndex,
  findEarlyModernOccurrences,
  formatOsisDisplayAddress,
  parseAddress as parseBibleAddress,
} from '../corpus/bible-adapter.mjs'
import { getCorpusEntry } from '../corpus/corpus-registry.mjs'
import { historicalLiteratureAdapter } from '../corpus/historical-literature-adapter.mjs'
import { isParatextDivision } from '../corpus/name-reading.mjs'
import { readWorkEdition, workEdition } from '../corpus/three-musketeers-edition.mjs'
import { NAME_PACK_ASSET_ID, personPlaceRelationsOf } from '../corpus/work-names.mjs'
import { BIBLE_DEUTEROCANON_RESOURCE_IDS } from '../graph/bible-deuterocanon-semantics.mjs'
import { releaseResourceCatalog } from '../resource-catalog.mjs'

const DEFAULT_REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const DEFAULT_BIBLE_RELATIONS_PATH = join(DEFAULT_REPOSITORY_ROOT, 'reviewed-sources', 'bible-relations.json')
const BIBLE_BOOK_ORDER = buildBookOrderIndex(releaseResourceCatalog)
const BIBLE_RELATIONS_FORMAT = 'minnex.bible-relations/1'

const PHYSICAL_RELATION_ROLES = new Set(['departed-from', 'arrived-at', 'passes-through', 'travels-to', 'located-at'])
const ALL_RELATION_ROLES = new Set(['departed-from', 'arrived-at', 'passes-through', 'travels-to', 'located-at', 'origin-of', 'mentioned-with'])
const ACTIVE_RELATION_FRAMES = new Set(['current', 'flashback'])
const CONFIDENCE_WEIGHT = Object.freeze({ high: 3, medium: 2, low: 1 })
const VALID_SPATIAL_ROLES = new Set(['site', 'island', 'river', 'sea', 'region', 'country'])
const BROAD_HISTORICAL_ROLES = new Set(['country', 'region'])
const MAX_CONTAINMENT_POINTS = 200
const MAX_HISTORICAL_POSITION_PLACES = 100

const ORDINAL_DYNASTY_OF_RE = /^(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty\s+\w+|thirtieth|thirty\s+\w+|\d+(?:st|nd|rd|th))\s+dynasty\s+of\s+)/u

const POLITICAL_PREFIXES = [
  'the ',
  'democratic republic of ',
  'federal republic of ',
  'islamic republic of ',
  'people s republic of ',
  'peoples republic of ',
  'arab republic of ',
  'united kingdom of ',
  'old kingdom of ',
  'middle kingdom of ',
  'new kingdom of ',
  'ancient kingdom of ',
  'grand duchy of ',
  'kingdom of ',
  'republic of ',
  'empire of ',
  'duchy of ',
  'principality of ',
  'crown of ',
  'state of ',
  'land of ',
  'county of ',
  'earldom of ',
  'lordship of ',
  'commonwealth of ',
  'sultanate of ',
  'caliphate of ',
  'khanate of ',
  'dominion of ',
  'realm of ',
  'archduchy of ',
  'margraviate of ',
  'electorate of ',
  'free city of ',
  'province of ',
  'anglo saxon ',
]

const POLITICAL_SUFFIXES = [
  ' empire',
  ' kingdom',
  ' republic',
  ' commonwealth',
  ' duchy',
  ' principality',
  ' sultanate',
  ' caliphate',
  ' khanate',
  ' dynasty',
]

// Bare modifiers that must never stand alone after stripping a political suffix
// (e.g. "United Kingdom" stays "united kingdom" rather than collapsing to "united").
const GENERIC_POLITY_MODIFIERS = new Set([
  'united',
  'new',
  'old',
  'middle',
  'upper',
  'lower',
  'north',
  'south',
  'east',
  'west',
  'northern',
  'southern',
  'eastern',
  'western',
  'holy',
  'great',
  'first',
  'second',
  'third',
  'latin',
  'free',
])

// Common English/European abbreviations that end with a period without ending a sentence.
const ABBREVIATION_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|Gen|Col|Capt|Lt|Rev|Hon|No|Vol|Ch|cf|vs|etc|e\.g|i\.e|B\.\s*C|A\.\s*D|p|pp|Herod|Herodot|Diod|Plut|Strab|Xenoph|Diog|[A-Z])\.$/u

/**
 * Splits a paragraph into sentences with exact UTF-16 `[start, end)` offsets into `text`.
 *
 * @param {string} text
 * @returns {Array<{ index: number, start: number, end: number, text: string }>}
 */
export function splitSentencesWithOffsets(text) {
  const source = String(text ?? '')
  if (!source.trim()) return []
  const sentences = []
  let start = 0
  const boundaryRe = /([.!?。！？…]+)(?:[”’"»」』)\]]*)(?=\s+|$)/gu

  const pushSlice = (rawStart, rawEnd) => {
    let s = rawStart
    let e = rawEnd
    while (s < e && /\s/u.test(source[s])) s += 1
    while (e > s && /\s/u.test(source[e - 1])) e -= 1
    if (e > s) {
      sentences.push({ index: sentences.length, start: s, end: e, text: source.slice(s, e) })
    }
  }

  for (const match of source.matchAll(boundaryRe)) {
    const punct = match[1]
    const matchEnd = match.index + match[0].length
    // Avoid splitting after abbreviations ("B. C.", "Mr.", "Herodot.", initials "A.").
    if (punct === '.') {
      const beforePunct = source.slice(Math.max(start, match.index - 24), match.index + 1)
      if (ABBREVIATION_RE.test(beforePunct)) {
        // Keep abbreviations intact when followed by a word or numeral (e.g. "B. C. a bark", "Herod. III. 44.")
        const rest = source.slice(matchEnd).trimStart()
        if (rest.length > 0) continue
      }
      // Also avoid splitting "B. C." when "B." is followed by "C."
      const lookahead = source.slice(matchEnd).trimStart()
      if (/^(?:C|D)\./u.test(lookahead) && /\b[BA]\.$/u.test(beforePunct)) continue
    }
    pushSlice(start, matchEnd)
    start = matchEnd
  }
  if (start < source.length) pushSlice(start, source.length)
  return sentences
}

/**
 * Computes UTF-16 ranges inside quoted dialogue (`“...”`, `"..."`, `«...»`, `「...」`, `『...』`).
 * Handles multi-paragraph open quotes (a paragraph opening with `“` that runs past the end).
 *
 * @param {string} text
 * @returns {Array<{ start: number, end: number }>}
 */
export function quotedRangesOf(text) {
  const source = String(text ?? '')
  const ranges = []
  const stack = []
  const openers = new Map([['“', '”'], ['«', '»'], ['「', '」'], ['『', '』']])
  const closers = new Set(['”', '»', '」', '』'])
  let straightOpen = -1

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (openers.has(ch)) {
      stack.push({ start: i, close: openers.get(ch) })
    } else if (closers.has(ch)) {
      let matched = -1
      for (let j = stack.length - 1; j >= 0; j -= 1) {
        if (stack[j].close === ch) { matched = j; break }
      }
      if (matched !== -1) {
        const opened = stack.splice(matched)[0]
        ranges.push({ start: opened.start, end: i + 1 })
      } else if (ranges.length === 0 && i > 0) {
        // Closing quote with no prior opener in this paragraph: continuation of dialogue from previous paragraph.
        ranges.push({ start: 0, end: i + 1 })
      }
    } else if (ch === '"') {
      if (straightOpen === -1) {
        straightOpen = i
      } else {
        ranges.push({ start: straightOpen, end: i + 1 })
        straightOpen = -1
      }
    }
  }
  if (straightOpen !== -1) ranges.push({ start: straightOpen, end: source.length })
  for (const unclosed of stack) ranges.push({ start: unclosed.start, end: source.length })
  ranges.sort((a, b) => a.start - b.start || a.end - b.end)
  return ranges
}

/** Whether a UTF-16 offset falls strictly inside any quoted speech range. */
export function isInsideQuotes(offset, ranges) {
  for (const range of ranges) {
    if (offset >= range.start && offset < range.end) return true
    if (range.start > offset) break
  }
  return false
}

// --- Scoring cue patterns ------------------------------------------------------------------

// Geographic container nouns that preserve locative meaning even with "of <Place>"
// (e.g. "to the shores of Cyprus", "in the land of Egypt", "on the banks of the Nile",
// "from the coastes of Tyrus", "into the parts of Galile").
const GEO_CONTAINER_OF_RE = /\b(?:in|at|to|into|unto|vnto|from|on|upon|near|neere|by|along|towards?|through|across|before|within|beside)\s+(?:the\s+)?(?:(?:middes|midst)\s+of\s+(?:the\s+)?)?(?:city|citie|town|towne|village|port|harbour|harbor|land|lande|country|countrey|kingdom|province|island|shores?|coasts?|coastes|banks?|walls?|gates?|borders?|boundaries|parts?|plains?|valley|mouth|delta|outskirts|neighbourhood|neighborhood|precincts|temple|palace|court)\s+of\s+(?:the\s+)?$/iu

// Bare "of <Place>" immediately before the place span (epithets, titles, possessives).
const PLAIN_OF_RE = /\bof\s+(?:the\s+)?$/iu

// Office-holder / origin epithets ("governor of Cappadocia", "viceroy of Lydia", "satrap of Phrygia")
// naming someone else's domain rather than asserting the subject's physical presence in that place.
const OFFICE_TITLE_EPITHET_OF_RE = /\b(?:viceroy|satrap|governor|king|queen|emperor|empress|prince|princess|duke|duchess|marquis|marquess|count|countess|earl|baron|lord|lady|bishop|archbishop|patriarch|ruler|tyrant|monarch|sovereign|chief|chieftain|commander|general|admiral|envoy|ambassador|delegate|exile|exiles|native|natives|citizen|citizens|inhabitant|inhabitants|mercenary|mercenaries)\s+of\s+(?:the\s+)?$/iu

// Superlatives & idioms that mention a region without asserting presence ("in all Egypt").
const SUPERLATIVE_IN_RE = /\bin\s+all\s+(?:the\s+)?$/iu

// Hostile, geopolitical, abstract, or reportive prepositions ("war with Egypt", "ships from Samos").
const NON_PRESENCE_BEFORE_RE = /\b(?:against|war\s+with|peace\s+with|alliance\s+with|treaty\s+with|belonging\s+to|subject\s+to|tributary\s+to|conquer(?:ed|ing)?|subdued?|ruled\s+over|enmity\s+to|hatred\s+of|envy\s+of|longing\s+for|speaking\s+of|spoken\s+of|dreamed\s+of|thought\s+of|heard\s+of|knew\s+of|news\s+from|letters?\s+from|messages?\s+from|tidings\s+from|ships?\s+from|fleet\s+from|troops?\s+from|soldiers?\s+from|archers?\s+from|mercenaries\s+from|merchants?\s+from|envoys?\s+from|ambassadors?\s+from|wine\s+from|gold\s+from|gifts?\s+from|heroes\s+of|heart\s+of|power\s+of|customs\s+of|laws\s+of|gods\s+of|melodies\s+of)\s+(?:the\s+)?$/iu

// Counterfactual or negated presence ("hadst thou never entered Egypt", "Had Phanes been murdered in Egypt").
const COUNTERFACTUAL_RE = /\b(?:hadst\s+thou\s+never|never\s+(?:entered|visited|seen|reached|gone|come|been|stayed|lived|dwelt|returned|sailed|set\s+foot)|would\s+never\s+(?:enter|visit|go|come|return)|could\s+not\s+(?:enter|reach|stay|remain|return)|had\s+[^,;.]{0,35}\bbeen\s+(?:murdered|slain|killed|captured|seized)\s+(?:in|at))\b/iu

// Movement verbs indicating travel to/from/through a place.
const MOVEMENT_VERB_RE = /\b(?:arrived|arrive|arriving|reached|reach|reaching|sailed|sail|sailing|went|go|goe|going|gone|came|come|comming|coming|fled|flee|fleeing|marched|march|marching|entered|entred|enter|entering|left|leave|leaving|quitted|quit|returned|return|returning|journeyed|iourneyed|journey|journeying|travelled|traveled|travel|travelling|traveling|departed|depart|departing|escaped|escape|escaping|rode|ride|riding|landed|land|landing|embarked|embark|set\s+out|set\s+sail|hastened|hasten|hurried|hurry|proceeded|proceed|crossed|cross|passed|pass|bound\s+for|on\s+(?:his|her|their|my|our)\s+way)\b/iu

// Transitive movement verbs that take a place directly without a preposition ("reached Memphis", "entered Egypt", "left Sais").
const TRANSITIVE_MOVEMENT_RE = /\b(?:reached|reach|reaching|entered|entred|enter|entering|left|leave|leaving|quitted|quit|crossed|cross|passed|pass)\s+(?:the\s+)?(?:city\s+of\s+|citie\s+of\s+|land\s+of\s+|lande\s+of\s+|island\s+of\s+|borders?\s+of\s+|shores?\s+of\s+|coasts?\s+of\s+|coastes\s+of\s+)?$/iu

// Named-place appositive prefix ("into a place which is called Gethsemane", "to a city called Nazareth").
const NAMED_PLACE_PREFIX = '(?:(?:a|an|the|that|this)\\s+(?:place|city|citie|town|towne|village|country|countrey|land|lande|region|province|island|mountain|mount|hill|desert|wilderness|wildernesse|garden|house|street|streete)\\s+(?:(?:which|that)\\s+(?:is|was)\\s+)?(?:called|named)\\s+)?'

// Movement preposition leading into the place span (includes archaic "unto"/"vnto" and "a place called ...").
const MOVEMENT_PREP_RE = new RegExp(`\\b(?:to|into|unto|vnto|toward|towards|from|at|in|for|through|across|by|up|vp|down|downe|upon|vpon|near|neere|washed\\s+by)\\s+(?:the\\s+)?(?:(?:middes|midst)\\s+of\\s+(?:the\\s+)?)?(?:city\\s+of\\s+|citie\\s+of\\s+|town\\s+of\\s+|towne\\s+of\\s+|land\\s+of\\s+|lande\\s+of\\s+|island\\s+of\\s+|shores?\\s+of\\s+|coasts?\\s+of\\s+|coastes\\s+of\\s+|banks?\\s+of\\s+|gates?\\s+of\\s+|walls?\\s+of\\s+|borders?\\s+of\\s+|parts?\\s+of\\s+|garden\\s+wall,\\s+washed\\s+by\\s+the\\s+)?${NAMED_PLACE_PREFIX}$`, 'iu')

// Static location / presence verbs (includes biographical presence verbs like born/borne/baptized).
const LOCATED_VERB_RE = /\b(?:dwelt|dwell|dwelling|lived|live|living|stayed|stay|staying|resided|reside|lodged|lodge|remained|remain|remaining|abode|waited|wait|tarried|tarry|stood|stand|standing|sat|sit|sitting|lay|lying|slept|sleep|found|met|meet|known|knew|seen|saw|was|were|is|am|been|bene|kept|held|spent|spend|assembled|encamped|stationed|received|greeted|tarrying|born|borne|baptized|crucified|buried|preached|preaching|taught|teaching)\b/iu

// Direct locative preposition before the place span (excludes bare "from" so "ships from Samos" never scores as present).
const LOCATIVE_PREP_RE = new RegExp(`\\b(?:in|at|into|through|across|near|neere|beside|along|within|upon|vpon|on|washed\\s+by)\\s+(?:the\\s+)?(?:(?:middes|midst)\\s+of\\s+(?:the\\s+)?)?(?:city\\s+of\\s+|citie\\s+of\\s+|town\\s+of\\s+|towne\\s+of\\s+|land\\s+of\\s+|lande\\s+of\\s+|island\\s+of\\s+|shores?\\s+of\\s+|coasts?\\s+of\\s+|coastes\\s+of\\s+|banks?\\s+of\\s+|gates?\\s+of\\s+|walls?\\s+of\\s+|borders?\\s+of\\s+|parts?\\s+of\\s+|plains?\\s+of\\s+)?${NAMED_PLACE_PREFIX}$`, 'iu')

// Movement preposition after a direct-to preposition ("to <Place>") when paired with a movement verb.
const DIRECTIONAL_TO_RE = /\b(?:to|into|unto|vnto|toward|towards|through|across)\s+(?:the\s+)?$/iu

// Clause-level subject-switch signals between `sub` and `plc` when `sub < plc`.
const CLAUSE_SWITCH_BEHOLD_RE = /,\s*(?:beholde?|loe?)\b/iu
const CLAUSE_SWITCH_EXISTENTIAL_RE = /\bthere\s+(?:came|come|went|was|were|stood|sat|dwelt|lived|arose)\b/iu
const CLAUSE_SWITCH_EPISTLE_RE = /\b(?:to|unto|vnto)\s+(?:all\s+)?(?:the\s+)?(?:saints?|saintes?|church(?:es)?|brethren|faithfull?)\b/iu
const CLAUSE_SWITCH_RELATIVE_PLACE_RE = /\b(?:who|which)\s+(?:are|were|dwelt|dwell|lived|live|stayed|abode|remained)\s+(?:at|in)\b/iu
const CLAUSE_SWITCH_REPORTING_THAT_RE = /\b(?:said|saide|sayd|saying|told|testified|testifying|confirming|proving|declared|preached|heard|knew|wrote|answered)\b[^.;]{0,40}\bthat\b/iu
const CLAUSE_SWITCH_NEW_SUBJECT_RE = /,\s*(?!(?:and|or|nor|yet|but|he|hee|she|shee|they|we|wee|I|who|which|whose|whom|while|when|where|washed|called|named|a\s+citie|a\s+city|in|at|on|by|near|neere|with|from|to|into|unto|vnto|through)\b)[A-Za-z][a-z]+(?:\s+[a-z]+){0,3}\s+(?:came|went|arrived|departed|returned|fled|marched|sailed|dwelt|lived|stayed|was|were|is|are|testified|confirmed|preached|said|told)\b/iu

const ROLE_WEIGHT = Object.freeze({
  'departed-from': 5,
  'arrived-at': 5,
  'passes-through': 5,
  'travels-to': 4,
  'located-at': 3,
  'origin-of': 2,
  'mentioned-with': 1,
})

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function stripPlaceDisambiguator(label) {
  return String(label ?? '').replace(/\s+\d+$/u, '').trim()
}

function findLabelSpans(text, label) {
  const clean = stripPlaceDisambiguator(label)
  if (!clean) return []
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(clean)}(?![\\p{L}\\p{N}])`, 'gu')
  const spans = []
  for (const match of text.matchAll(pattern)) {
    spans.push({ start: match.index, end: match.index + match[0].length, label: clean })
  }
  if (spans.length > 0) return spans
  return findEarlyModernOccurrences(text, clean)
}

function sentenceForOffset(sentences, offset) {
  for (const sentence of sentences) {
    if (offset >= sentence.start && offset <= sentence.end) return sentence
  }
  return sentences[0] ?? null
}

function isPossessiveOrGenitiveSubject(text, span, sentenceStart) {
  const after = text.slice(span.end, span.end + 3)
  if (/^[’']s\b/u.test(after) || /^[’'](?:\s|$)/u.test(after)) return true
  const before = text.slice(Math.max(sentenceStart, span.start - 40), span.start)
  if (/\b(?:of|for\s+the\s+\w+\s+of)\s+(?:(?:the\s+)?(?:Lord|King|Christ|Jesus|Iesus|Jesvs|IESVS)\s+)?$/iu.test(before)) return true
  // Temporal limit endpoint ("vntill Christ", "until the Christ") — never a spatial actor.
  if (/\b(?:until|vntill|vntil|till)\s+(?:the\s+)?$/iu.test(before)) return true
  // Theological/epistle prepositional phrase ("in Christ Jesus", "to the Saints in Christ Iesus").
  if (/\bin\s+(?:Christ|the\s+Lord)\s+$/iu.test(before)) return true
  if (/\b(?:to|unto|vnto)\s+(?:all\s+)?(?:the\s+)?(?:saints?|saintes?|church(?:es)?|brethren|faithfull?)\b[^.;:]{0,40}\bin\s+$/iu.test(before)) return true
  return false
}

function isCleanFrontedLocative(text, plc, sub, sentenceStart) {
  const beforePlc = text.slice(sentenceStart, plc.start).trim()
  if (!/^(?:(?:and|but|now|then|while|when|so|yet)\s+)?(?:in|at|from|near|neere|by|on|upon|vpon|within|throughout)\s+(?:the\s+)?(?:(?:city|citie|town|towne|land|lande|country|countrey|island|region|province|shores?|coasts?|coastes|borders?|parts?)\s+of\s+(?:the\s+)?)?$/iu.test(beforePlc)) {
    return false
  }
  const between = text.slice(plc.end, sub.start)
  if (between.length > 25) return false
  if (/[;:]|\b(?:that|until|vntill|vntil|till|confirming|proving|testified|testifying|saying|said|told|preached)\b/iu.test(between)) {
    return false
  }
  return true
}

function hasClauseSwitchBetween(between) {
  return (
    between.includes(';')
    || CLAUSE_SWITCH_BEHOLD_RE.test(between)
    || CLAUSE_SWITCH_EXISTENTIAL_RE.test(between)
    || CLAUSE_SWITCH_EPISTLE_RE.test(between)
    || CLAUSE_SWITCH_RELATIVE_PLACE_RE.test(between)
    || CLAUSE_SWITCH_REPORTING_THAT_RE.test(between)
    || CLAUSE_SWITCH_NEW_SUBJECT_RE.test(between)
  )
}

function trimAroundRange(text, rangeStart, rangeEnd, maxChars) {
  if (text.length <= maxChars) return text.trim()
  const mid = Math.floor((rangeStart + rangeEnd) / 2)
  let winStart = Math.max(0, mid - Math.floor(maxChars / 2))
  let winEnd = Math.min(text.length, winStart + maxChars)
  if (winEnd - winStart < maxChars) winStart = Math.max(0, winEnd - maxChars)
  if (rangeStart < winStart) {
    winStart = Math.max(0, rangeStart - 20)
    winEnd = Math.min(text.length, winStart + maxChars)
  }
  if (winStart > 0) {
    const nextSpace = text.indexOf(' ', winStart)
    if (nextSpace !== -1 && nextSpace < rangeStart) winStart = nextSpace + 1
  }
  if (winEnd < text.length) {
    const prevSpace = text.lastIndexOf(' ', winEnd)
    if (prevSpace > rangeEnd && prevSpace > winStart + 20) winEnd = prevSpace
  }
  const prefix = winStart > 0 ? '…' : ''
  const suffix = winEnd < text.length ? '…' : ''
  return `${prefix}${text.slice(winStart, winEnd).trim()}${suffix}`
}

/**
 * Generates a clean excerpt centered on the best sentence containing subject + place.
 *
 * @param {string} text
 * @param {Array<{ start: number, end: number }>} subjectSpans
 * @param {Array<{ start: number, end: number }>} placeSpans
 * @param {{ sentenceIndex?: number | null, sentences?: ReturnType<typeof splitSentencesWithOffsets>, maxChars?: number }} [options]
 */
export function buildCenteredExcerpt(text, subjectSpans, placeSpans, options = {}) {
  const source = String(text ?? '').trim()
  if (!source) return ''
  const maxChars = options.maxChars ?? 240
  const sentences = options.sentences ?? splitSentencesWithOffsets(source)
  if (sentences.length === 0) return trimAroundRange(source, 0, Math.min(source.length, maxChars), maxChars)

  if (Number.isInteger(options.sentenceIndex) && sentences[options.sentenceIndex]) {
    const chosen = sentences[options.sentenceIndex]
    const subIn = subjectSpans.find((s) => s.start >= chosen.start && s.end <= chosen.end)
    const plcIn = placeSpans.find((p) => p.start >= chosen.start && p.end <= chosen.end)
    if (chosen.text.length <= maxChars) return chosen.text
    const lo = Math.min(subIn?.start ?? chosen.start, plcIn?.start ?? chosen.start) - chosen.start
    const hi = Math.max(subIn?.end ?? lo + 20, plcIn?.end ?? lo + 20) - chosen.start
    return trimAroundRange(chosen.text, Math.max(0, lo), Math.min(chosen.text.length, hi), maxChars)
  }

  // Best case: both subject and place in the same sentence.
  let bestSame = null
  for (const sub of subjectSpans) {
    const subSent = sentenceForOffset(sentences, sub.start)
    if (!subSent) continue
    for (const plc of placeSpans) {
      const plcSent = sentenceForOffset(sentences, plc.start)
      if (!plcSent || plcSent.index !== subSent.index) continue
      const distance = Math.abs(sub.start - plc.start)
      if (!bestSame || distance < bestSame.distance) bestSame = { sentence: subSent, sub, plc, distance }
    }
  }
  if (bestSame) {
    const { sentence, sub, plc } = bestSame
    if (sentence.text.length <= maxChars) return sentence.text
    const lo = Math.max(0, Math.min(sub.start, plc.start) - sentence.start)
    const hi = Math.min(sentence.text.length, Math.max(sub.end, plc.end) - sentence.start)
    return trimAroundRange(sentence.text, lo, hi, maxChars)
  }

  // Second best: closest subject sentence + place sentence pair.
  if (subjectSpans.length > 0 && placeSpans.length > 0) {
    let bestPair = null
    for (const sub of subjectSpans) {
      const subSent = sentenceForOffset(sentences, sub.start)
      if (!subSent) continue
      for (const plc of placeSpans) {
        const plcSent = sentenceForOffset(sentences, plc.start)
        if (!plcSent) continue
        const gap = Math.abs(subSent.index - plcSent.index)
        const charGap = Math.abs(sub.start - plc.start)
        if (!bestPair || gap < bestPair.gap || (gap === bestPair.gap && charGap < bestPair.charGap)) {
          bestPair = { subSent, plcSent, sub, plc, gap, charGap }
        }
      }
    }
    if (bestPair) {
      const ordered = bestPair.subSent.index <= bestPair.plcSent.index
        ? [{ sent: bestPair.subSent, span: bestPair.sub }, { sent: bestPair.plcSent, span: bestPair.plc }]
        : [{ sent: bestPair.plcSent, span: bestPair.plc }, { sent: bestPair.subSent, span: bestPair.sub }]
      if (bestPair.gap === 1) {
        const combined = `${ordered[0].sent.text} ${ordered[1].sent.text}`
        if (combined.length <= maxChars) return combined
      }
      const half = Math.max(60, Math.floor((maxChars - 5) / 2))
      const firstPart = trimAroundRange(ordered[0].sent.text, ordered[0].span.start - ordered[0].sent.start, ordered[0].span.end - ordered[0].sent.start, half).replace(/…$/u, '').trimEnd()
      const secondPart = trimAroundRange(ordered[1].sent.text, ordered[1].span.start - ordered[1].sent.start, ordered[1].span.end - ordered[1].sent.start, half).replace(/^…/u, '').trimStart()
      return `${firstPart} … ${secondPart}`
    }
  }

  // Single-span fallback (e.g., a place's own passages or unmatched label).
  const anchor = placeSpans[0] ?? subjectSpans[0]
  if (anchor) {
    const sent = sentenceForOffset(sentences, anchor.start)
    if (sent) {
      return trimAroundRange(sent.text, anchor.start - sent.start, anchor.end - sent.start, maxChars)
    }
  }
  return trimAroundRange(sentences[0].text, 0, Math.min(sentences[0].text.length, maxChars), maxChars)
}

/**
 * Scores a `(subject, place)` pair within a single reading unit.
 * Consumes a pre-processed v3 / Bible `relation` FIRST when present; otherwise falls back to
 * deterministic clause- and sentence-level + speech/narrative + presence/movement-verb scoring.
 *
 * @param {{
 *   text: string,
 *   subjectSpans?: Array<{ start: number, end: number }>,
 *   placeSpans?: Array<{ start: number, end: number }>,
 *   subjectLabel?: string,
 *   placeLabel?: string,
 *   isPlaceSelf?: boolean,
 *   promoteFlashback?: boolean,
 *   relation?: {
 *     role: 'departed-from' | 'arrived-at' | 'passes-through' | 'travels-to' | 'located-at' | 'origin-of' | 'mentioned-with',
 *     frame?: 'current' | 'flashback' | 'future' | 'hypothetical',
 *     seq?: number | null,
 *     sentence?: number,
 *     confidence?: string,
 *   } | null,
 *   maxExcerptChars?: number,
 * }} input
 */
export function scoreEntityPlaceInUnit(input) {
  const text = String(input.text ?? '')
  const sentences = splitSentencesWithOffsets(text)
  const quotes = quotedRangesOf(text)
  const subjectSpans = input.subjectSpans?.length > 0
    ? input.subjectSpans
    : (input.subjectLabel ? findLabelSpans(text, input.subjectLabel) : [])
  const placeSpans = input.placeSpans?.length > 0
    ? input.placeSpans
    : (input.placeLabel ? findLabelSpans(text, input.placeLabel) : [])
  const maxChars = input.maxExcerptChars ?? 240

  // 1. Pre-processed v3 / Bible relation pack wins with zero runtime LLM cost.
  //    Guard against noisy non-high-confidence `located-at` claims where EVERY mention of the
  //    place in the paragraph is strictly an office-holder or origin epithet (e.g. "Mithrobuzanes,
  //    governor of Cappadocia" at the Battle of the Granicus), never the subject's physical site.
  if (input.relation && ALL_RELATION_ROLES.has(input.relation.role)) {
    let role = input.relation.role
    const frame = input.relation.frame ?? 'current'
    const seq = Number.isInteger(input.relation.seq) && input.relation.seq >= 1 ? input.relation.seq : null
    if (
      role === 'located-at'
      && input.relation.confidence !== 'high'
      && text.length > 0
      && placeSpans.length > 0
      && placeSpans.every((span) => {
        const sent = sentenceForOffset(sentences, span.start)
        const before = text.slice(Math.max(sent?.start ?? 0, span.start - 48), span.start)
        return OFFICE_TITLE_EPITHET_OF_RE.test(before) && !GEO_CONTAINER_OF_RE.test(before)
      })
    ) {
      role = 'mentioned-with'
    }
    const isPhysical = PHYSICAL_RELATION_ROLES.has(role)
    const isPresent = isPhysical && (frame === 'current' || (frame === 'flashback' && Boolean(input.promoteFlashback)))
    const presenceTier = isPresent ? 'present' : 'mentioned'
    const sentenceIndex = Number.isInteger(input.relation.sentence) ? input.relation.sentence : null
    return {
      presenceTier,
      relationRole: role,
      frame,
      ...(seq !== null ? { seq } : {}),
      excerpt: buildCenteredExcerpt(text, subjectSpans, placeSpans, { sentenceIndex, sentences, maxChars }),
      sameSentence: true,
      inQuotes: false,
      sentenceIndex,
      source: 'relation-pack',
      verifiedTravel: isPresent && input.relation.confidence !== 'low',
    }
  }

  // 2. A place's own passages are always located at that place.
  if (input.isPlaceSelf) {
    const first = placeSpans[0] ?? subjectSpans[0]
    const sent = first ? sentenceForOffset(sentences, first.start) : sentences[0]
    return {
      presenceTier: 'present',
      relationRole: 'located-at',
      excerpt: buildCenteredExcerpt(text, placeSpans, placeSpans, { sentenceIndex: sent?.index ?? null, sentences, maxChars }),
      sameSentence: true,
      inQuotes: first ? isInsideQuotes(first.start, quotes) : false,
      sentenceIndex: sent?.index ?? null,
      source: 'heuristic',
      verifiedTravel: false,
    }
  }

  // 3. Deterministic sentence-level + speech/narrative + presence/movement scoring.
  let best = null
  const consider = (candidate) => {
    if (!best) { best = candidate; return }
    if (candidate.score !== best.score) {
      if (candidate.score > best.score) best = candidate
      return
    }
    if (candidate.sameSentence !== best.sameSentence) {
      if (candidate.sameSentence) best = candidate
      return
    }
    if (candidate.inQuotes !== best.inQuotes) {
      if (!candidate.inQuotes) best = candidate
      return
    }
    if (candidate.distance < best.distance) best = candidate
  }

  for (const sub of subjectSpans) {
    const subSent = sentenceForOffset(sentences, sub.start)
    if (!subSent) continue
    const subInQuotes = isInsideQuotes(sub.start, quotes)
    const possessiveSub = isPossessiveOrGenitiveSubject(text, sub, subSent.start)

    for (const plc of placeSpans) {
      const plcSent = sentenceForOffset(sentences, plc.start)
      if (!plcSent) continue
      const plcInQuotes = isInsideQuotes(plc.start, quotes)
      const sameSentence = subSent.index === plcSent.index
      const distance = sub.start <= plc.start ? Math.max(0, plc.start - sub.end) : Math.max(0, sub.start - plc.end)

      if (!sameSentence) {
        consider({
          presenceTier: 'mentioned',
          relationRole: 'mentioned-with',
          sameSentence: false,
          inQuotes: subInQuotes || plcInQuotes,
          sentenceIndex: null,
          distance,
          score: ROLE_WEIGHT['mentioned-with'],
        })
        continue
      }

      const before60 = text.slice(Math.max(plcSent.start, plc.start - 60), plc.start)
      const immediateBefore = text.slice(Math.max(plcSent.start, plc.start - 36), plc.start)
      const between = sub.start <= plc.start ? text.slice(sub.end, plc.start) : text.slice(plc.end, sub.start)
      const sentenceWindow = text.slice(Math.max(plcSent.start, Math.min(sub.start, plc.start) - 40), Math.min(plcSent.end, Math.max(sub.end, plc.end) + 60))

      const isGeoContainerOf = GEO_CONTAINER_OF_RE.test(before60)
      const isPlainOf = PLAIN_OF_RE.test(immediateBefore) && !isGeoContainerOf
      const isSuperlativeIn = SUPERLATIVE_IN_RE.test(immediateBefore)
      const isNonPresence = NON_PRESENCE_BEFORE_RE.test(before60)
      const isCounterfactual = COUNTERFACTUAL_RE.test(sentenceWindow)

      const after40 = text.slice(plc.end, Math.min(plcSent.end, plc.end + 40))
      const isHomeOrigin = /^\s+is\s+(?:my|his|her|their|our)\s+(?:home|birthplace|native\s+(?:land|city|town|country)|fatherland|mother-country)\b/iu.test(after40)

      // Origin epithet right after the subject: "Phanes of Athens", "Aristomachus of Sparta",
      // or explicit home statement ("My name is Phanes, and Athens is my home").
      if (isPlainOf || isHomeOrigin) {
        const directOrigin = isHomeOrigin || (sub.start < plc.start && distance <= 16 && /^(?:,\s*)?of(?:\s+the)?$/iu.test(between.trim()))
        consider({
          presenceTier: 'mentioned',
          relationRole: directOrigin ? 'origin-of' : 'mentioned-with',
          sameSentence: true,
          inQuotes: subInQuotes || plcInQuotes,
          sentenceIndex: subSent.index,
          distance,
          score: directOrigin ? ROLE_WEIGHT['origin-of'] : ROLE_WEIGHT['mentioned-with'],
        })
        continue
      }

      if (isSuperlativeIn || isNonPresence || isCounterfactual) {
        consider({
          presenceTier: 'mentioned',
          relationRole: 'mentioned-with',
          sameSentence: true,
          inQuotes: subInQuotes || plcInQuotes,
          sentenceIndex: subSent.index,
          distance,
          score: ROLE_WEIGHT['mentioned-with'],
        })
        continue
      }

      // Subject outside quote while place is inside speech (speaker attribution, not subject's action).
      if (subInQuotes !== plcInQuotes) {
        consider({
          presenceTier: 'mentioned',
          relationRole: 'mentioned-with',
          sameSentence: true,
          inQuotes: true,
          sentenceIndex: subSent.index,
          distance,
          score: ROLE_WEIGHT['mentioned-with'],
        })
        continue
      }

      // Inspect movement & presence cues in the ±60 char window around the place span.
      const beforeClause = before60.includes(';') ? before60.slice(before60.lastIndexOf(';') + 1) : before60
      const hasMovementVerb = MOVEMENT_VERB_RE.test(beforeClause)
      const hasTransitiveMovement = TRANSITIVE_MOVEMENT_RE.test(beforeClause)
      const hasMovementPrep = MOVEMENT_PREP_RE.test(beforeClause)
      const hasMovementCue = hasTransitiveMovement || (hasMovementVerb && hasMovementPrep)

      const hasLocatedVerb = LOCATED_VERB_RE.test(beforeClause)
      const hasLocativePrep = LOCATIVE_PREP_RE.test(beforeClause) || isGeoContainerOf
      const hasDirectionalTo = DIRECTIONAL_TO_RE.test(beforeClause)
      const hasLocatedCue = hasLocatedVerb && hasLocativePrep

      const hasSemicolonBetween = between.includes(';')
      const hasRelativeDiversion = distance > 35 && /,\s*(?:who|which)\b/iu.test(between)
      const reverseOrderInvalid = plc.start < sub.start && !isCleanFrontedLocative(text, plc, sub, plcSent.start)
      const clauseSwitched = sub.start < plc.start && hasClauseSwitchBetween(between)
      const placeInOtherRelativeClause = CLAUSE_SWITCH_RELATIVE_PLACE_RE.test(beforeClause)

      let role = 'mentioned-with'
      let tier = 'mentioned'

      if (!possessiveSub && !hasSemicolonBetween && !hasRelativeDiversion && !reverseOrderInvalid && !clauseSwitched && !placeInOtherRelativeClause) {
        if (!subInQuotes && !plcInQuotes) {
          // Narrative sentence: presence/movement cues in the same clause establish physical presence.
          if (hasMovementCue && distance <= 110) {
            tier = 'present'
            role = 'travels-to'
          } else if (hasLocatedCue && distance <= 110) {
            tier = 'present'
            role = 'located-at'
          } else if (hasLocativePrep && distance <= 65) {
            tier = 'present'
            role = 'located-at'
          } else if (hasDirectionalTo && hasMovementVerb && distance <= 110) {
            tier = 'present'
            role = 'travels-to'
          }
        } else {
          // Both inside quoted speech: only promote a tight, direct "[Subject] <verb> <Place>" report
          // (e.g. "So Phanes has gone to Arabia", "As long as Phanes was in Babylon").
          const tightDirect = sub.start < plc.start && distance <= 45 && !/[,;:—–]/u.test(between)
          if (tightDirect && hasMovementCue) {
            tier = 'present'
            role = 'travels-to'
          } else if (tightDirect && hasLocatedCue) {
            tier = 'present'
            role = 'located-at'
          }
        }
      }

      consider({
        presenceTier: tier,
        relationRole: role,
        sameSentence: true,
        inQuotes: subInQuotes || plcInQuotes,
        sentenceIndex: subSent.index,
        distance,
        score: ROLE_WEIGHT[role],
      })
    }
  }

  if (!best) {
    return {
      presenceTier: 'mentioned',
      relationRole: 'mentioned-with',
      excerpt: buildCenteredExcerpt(text, subjectSpans, placeSpans, { sentences, maxChars }),
      sameSentence: false,
      inQuotes: false,
      sentenceIndex: null,
      source: 'heuristic',
      verifiedTravel: false,
    }
  }

  return {
    presenceTier: best.presenceTier,
    relationRole: best.relationRole,
    excerpt: buildCenteredExcerpt(text, subjectSpans, placeSpans, {
      sentenceIndex: best.sameSentence ? best.sentenceIndex : null,
      sentences,
      maxChars,
    }),
    sameSentence: best.sameSentence,
    inQuotes: best.inQuotes,
    sentenceIndex: best.sentenceIndex,
    source: 'heuristic',
    verifiedTravel: false,
  }
}

// --- Entity / unit key helpers -------------------------------------------------------------

/** Extracts the short entity key from a graph node id ("an-egyptian-princess:person:phanes" -> "phanes"). */
export function extractEntityKey(entityId) {
  if (typeof entityId !== 'string' || entityId.length === 0) return ''
  const parts = entityId.split(':')
  return parts.length >= 3 ? parts.slice(2).join(':') : entityId
}

/**
 * Normalizes a chaptered-prose canonical address into the short unit address stored in name packs
 * ("historical-literature:prose:an-egyptian-princess/b1/c1/u8" -> "b1/c1/8").
 */
export function normalizePackUnitKey(address) {
  if (typeof address !== 'string') return ''
  const scope = historicalLiteratureAdapter.parseAddress(address)
  if (scope?.book && scope?.unitStart !== undefined) return `${scope.book}/${scope.unitStart}`
  const colonIdx = address.lastIndexOf(':')
  if (colonIdx !== -1) {
    const tail = address.slice(colonIdx + 1)
    const firstSlash = tail.indexOf('/')
    if (firstSlash !== -1) {
      const bookAndUnit = tail.slice(firstSlash + 1).replace(/\/u(\d+)$/u, '/$1')
      if (/^.+?\/\d+$/u.test(bookAndUnit)) return bookAndUnit
    }
  }
  return address.replace(/\/u(\d+)$/u, '/$1')
}

function formatYear(year) {
  if (!Number.isSafeInteger(year)) return ''
  return year <= 0 ? `${1 - year} BCE` : `${year} CE`
}

function formatYearSpan(startYear, endYear) {
  if (!Number.isSafeInteger(startYear)) return ''
  if (!Number.isSafeInteger(endYear) || endYear === startYear) return formatYear(startYear)
  if (startYear <= 0 && endYear <= 0) return `${1 - startYear}–${1 - endYear} BCE`
  if (startYear > 0 && endYear > 0) return `${startYear}–${endYear} CE`
  return `${formatYear(startYear)} – ${formatYear(endYear)}`
}

/**
 * Mirrors src/domain/journey.ts `personYears()` priority: dated offices > lifetime > books era.
 */
export function computeEntityEra(person, entityEra) {
  if (person) {
    const datedOffices = (person.offices ?? []).filter((office) => Number.isSafeInteger(office.start?.year))
    if (datedOffices.length > 0) {
      const startYear = minBy(datedOffices, (office) => office.start.year)
      const ends = datedOffices.map((office) => office.end?.year ?? office.start.year).filter((year) => Number.isSafeInteger(year))
      const endYear = maxNumber(ends, startYear)
      return {
        startYear,
        endYear,
        label: 'the years of their offices',
        timeLabel: formatYearSpan(startYear, endYear),
        note: 'From the offices the Rulers and families records give them.',
        moveLabel: `${formatYear(startYear)}, when they took office`,
      }
    }
    const born = person.born?.year
    const died = person.died?.year
    const first = Number.isSafeInteger(born) ? born : Number.isSafeInteger(died) ? died : undefined
    if (first !== undefined) {
      const endYear = Number.isSafeInteger(died) && died >= first ? died : first
      return {
        startYear: first,
        endYear,
        label: 'their lifetime',
        timeLabel: formatYearSpan(first, endYear),
        note: 'From the record of their life in Wikidata.',
        moveLabel: `${formatYear(first)}, the start of their life`,
      }
    }
  }
  if (entityEra && Number.isSafeInteger(entityEra.startYear)) {
    return {
      startYear: entityEra.startYear,
      ...(Number.isSafeInteger(entityEra.endYear) ? { endYear: entityEra.endYear } : {}),
      label: entityEra.label ?? '',
      timeLabel: entityEra.timeLabel ?? '',
    }
  }
  return null
}

function foldLatinText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('ø', 'o')
    .replaceAll('æ', 'ae')
    .replaceAll('œ', 'oe')
    .replaceAll('ð', 'd')
    .replaceAll('þ', 'th')
    .replaceAll('ł', 'l')
    .replaceAll('ß', 'ss')
}

const TOPONYM_QUALIFIER_RE = /\s+(?:(?:sur|en|upon|on|am|an\s+der)\s+.+|(?:le|la)\s+(?:grand|grande|petit|petite))$/u

function canonicalPlaceToken(value) {
  return foldLatinText(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bst\b/gu, 'saint')
    .trim()
}

function stripToponymQualifier(token) {
  if (!token) return null
  const stripped = token.replace(TOPONYM_QUALIFIER_RE, '').trim()
  return stripped.length >= 5 && stripped !== token ? stripped : null
}

function buildNamePackPlaceLookup(namePackPlacesByKey) {
  if (!namePackPlacesByKey) return null
  if (namePackPlacesByKey.byKey instanceof Map && namePackPlacesByKey.byFoldedKey instanceof Map) {
    return namePackPlacesByKey
  }
  if (!(namePackPlacesByKey instanceof Map) || namePackPlacesByKey.size === 0) return null
  const byKey = namePackPlacesByKey
  const byFoldedKey = new Map()
  const byQid = new Map()
  const byFoldedLabel = new Map()
  for (const [key, packPlace] of byKey) {
    if (!packPlace) continue
    const foldedKey = canonicalPlaceToken(key)
    if (foldedKey && !byFoldedKey.has(foldedKey)) byFoldedKey.set(foldedKey, packPlace)
    const qid = extractPlaceQid(packPlace)
    if (qid && !byQid.has(qid)) byQid.set(qid, packPlace)
    const foldedLabel = canonicalPlaceToken(packPlace.label)
    if (foldedLabel && !byFoldedLabel.has(foldedLabel)) byFoldedLabel.set(foldedLabel, packPlace)
  }
  return { byKey, byFoldedKey, byQid, byFoldedLabel }
}

function lookupPackPlaceFor(rawPlace, placeKey, packLookup) {
  if (!packLookup) return null
  if (placeKey && packLookup.byKey.has(placeKey)) return packLookup.byKey.get(placeKey)
  if (Array.isArray(rawPlace?.packKeys)) {
    for (const packKey of rawPlace.packKeys) {
      if (packLookup.byKey.has(packKey)) return packLookup.byKey.get(packKey)
    }
  }
  const foldedKey = canonicalPlaceToken(placeKey)
  if (foldedKey && packLookup.byFoldedKey.has(foldedKey)) return packLookup.byFoldedKey.get(foldedKey)
  const rawQid = extractPlaceQid(rawPlace)
  if (rawQid && packLookup.byQid.has(rawQid)) return packLookup.byQid.get(rawQid)
  const foldedLabel = canonicalPlaceToken(rawPlace?.label)
  if (foldedLabel && packLookup.byFoldedLabel.has(foldedLabel)) return packLookup.byFoldedLabel.get(foldedLabel)
  return null
}

function buildPlaceMatchProfile(locatedPlace, rawPlace = null, namePackPlacesByKey = null) {
  const packLookup = buildNamePackPlaceLookup(namePackPlacesByKey)
  const packPlace = lookupPackPlaceFor(rawPlace ?? locatedPlace, locatedPlace.key, packLookup)
  const exactKeys = new Set()
  const tokens = new Set()
  const qids = new Set()

  const addExact = (value) => {
    if (typeof value === 'string' && value.length > 0) exactKeys.add(value)
  }
  const addToken = (value) => {
    const token = canonicalPlaceToken(value)
    if (!token || token.length < 2) return
    tokens.add(token)
    const stem = stripToponymQualifier(token)
    if (stem) tokens.add(stem)
  }
  const addQid = (qid) => {
    if (typeof qid === 'string' && qid.length > 0) qids.add(qid)
  }

  addExact(locatedPlace.id)
  addExact(locatedPlace.key)
  for (const id of locatedPlace.entityIds ?? []) addExact(id)
  for (const key of rawPlace?.packKeys ?? []) addExact(key)

  addToken(locatedPlace.key)
  addToken(locatedPlace.label)
  for (const key of rawPlace?.packKeys ?? []) addToken(key)
  for (const form of rawPlace?.matchNames ?? []) addToken(form)
  if (packPlace) {
    addExact(packPlace.key)
    addToken(packPlace.key)
    addToken(packPlace.label)
  }

  addQid(extractPlaceQid(rawPlace ?? locatedPlace, packPlace))
  if (packLookup && Array.isArray(rawPlace?.packKeys)) {
    for (const packKey of rawPlace.packKeys) {
      addQid(extractPlaceQid(packLookup.byKey.get(packKey)))
    }
  }

  return { exactKeys, tokens, qids }
}

/**
 * Normalizes a territory, country, or region display name into canonical containment keys:
 * lowercased, diacritic-stripped, with common political prefixes/suffixes removed
 * ("Kingdom of Norway" -> ["norway"], "Achaemenid Empire" -> ["achaemenid"]).
 *
 * @param {string} name
 * @returns {string[]}
 */
export function normalizeContainerKeys(name) {
  if (typeof name !== 'string') return []
  let text = name.trim()
  if (!text) return []
  const wrapped = text.match(/^\((.+)\)$/u)
  if (wrapped) text = wrapped[1].trim()
  text = text.replace(/\s*\([^)]*\)\s*$/u, '').trim()
  text = stripPlaceDisambiguator(text)
  text = foldLatinText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!text) return []

  let stripped = text.replace(ORDINAL_DYNASTY_OF_RE, '').trim()
  let changed = true
  while (changed) {
    changed = false
    for (const prefix of POLITICAL_PREFIXES) {
      if (stripped.startsWith(prefix)) {
        const rest = stripped.slice(prefix.length).trim()
        if (rest.length >= 2) {
          stripped = rest
          changed = true
          break
        }
      }
    }
  }

  changed = true
  while (changed) {
    changed = false
    for (const suffix of POLITICAL_SUFFIXES) {
      if (stripped.endsWith(suffix)) {
        const rest = stripped.slice(0, stripped.length - suffix.length).trim()
        if (rest.length >= 2 && !GENERIC_POLITY_MODIFIERS.has(rest)) {
          stripped = rest
          changed = true
          break
        }
      }
    }
  }

  return stripped ? [stripped] : []
}

function pointKeyOf(point) {
  return `${Number(point[0]).toFixed(6)},${Number(point[1]).toFixed(6)}`
}

function realmIdKey(rawId) {
  if (rawId === null || rawId === undefined) return null
  if (typeof rawId === 'number' && Number.isSafeInteger(rawId)) return `territory:${rawId}`
  if (typeof rawId !== 'string') return null
  const trimmed = rawId.trim()
  if (!trimmed) return null
  if (/^\d+$/u.test(trimmed)) return `territory:${trimmed}`
  return trimmed
}

function wikidataKey(rawQid) {
  if (typeof rawQid !== 'string') return null
  const match = rawQid.trim().match(/\b(Q\d+)\b/u)
  return match ? `wikidata:${match[1]}` : null
}

function realmContainerKeys(realm) {
  if (!realm || typeof realm !== 'object') return []
  const keys = []
  for (const normalized of normalizeContainerKeys(realm.name)) keys.push(normalized)
  const idKey = realmIdKey(realm.id)
  if (idKey) keys.push(idKey)
  const qidKey = wikidataKey(realm.wikidata ?? realm.wikidataId)
  if (qidKey) keys.push(qidKey)
  return keys
}

function extractPlaceQid(place, namePackPlace = null) {
  for (const candidate of [
    place?.qid,
    namePackPlace?.qid,
    namePackPlace?.identity?.qid,
    place?.featureId,
    namePackPlace?.featureId,
    place?.geometry?.source?.url,
    ...(Array.isArray(place?.provenance) ? place.provenance.map((entry) => entry?.url) : []),
  ]) {
    if (typeof candidate !== 'string') continue
    const match = candidate.match(/\b(Q\d+)\b/u)
    if (match) return match[1]
  }
  return null
}

function buildPlaceContainerKeys(locatedPlace, rawPlace, realms = [], namePackPlace = null) {
  const keys = new Set()
  const add = (value) => {
    if (typeof value === 'string' && value.trim()) keys.add(value.trim())
  }

  if (Array.isArray(rawPlace?.containerKeys)) {
    for (const key of rawPlace.containerKeys) add(key)
  }

  const role = locatedPlace.spatialRole
  const selfNameKeys = normalizeContainerKeys(locatedPlace.label)
  const placeQid = extractPlaceQid(rawPlace, namePackPlace)
  const placeQidKey = placeQid ? `wikidata:${placeQid}` : null

  if (role === 'country') {
    // Countries occupy the broadest rank: scope their keys to this country itself (its own
    // name, own QID, and only realms from pointRealms matching that name/QID) so overarching
    // empires or modern unions (e.g. Achaemenid Empire over Egypt, United Kingdom over England)
    // never cross-contaminate sibling countries.
    for (const key of selfNameKeys) add(key)
    if (placeQidKey) add(placeQidKey)
    const selfNameSet = new Set(selfNameKeys)
    for (const realm of realms) {
      const realmNames = normalizeContainerKeys(realm?.name)
      const realmQidKey = wikidataKey(realm?.wikidata ?? realm?.wikidataId)
      const matchesSelf = realmNames.some((n) => selfNameSet.has(n))
        || (placeQidKey !== null && realmQidKey === placeQidKey)
      if (!matchesSelf) continue
      for (const key of realmContainerKeys(realm)) add(key)
    }
  } else {
    for (const realm of realms) {
      for (const key of realmContainerKeys(realm)) add(key)
    }
    if (role === 'region') {
      for (const key of selfNameKeys) add(key)
      if (placeQidKey) add(placeQidKey)
    }
  }

  return [...keys]
}

function toLocatedPlace(place, namePackPlacesByKey = null, realmsByPointKey = null, defaultWorldId = null) {
  const key = extractEntityKey(place?.id)
  const packLookup = buildNamePackPlaceLookup(namePackPlacesByKey)
  const packPlace = lookupPackPlaceFor(place, key, packLookup)
  const geometry = place?.geometry
  let coordinates = null
  let precision = 'exact'
  if (geometry && (geometry.kind === 'point' || geometry.kind === 'approximate')) {
    coordinates = geometry.coordinates
    precision = geometry.kind === 'point' ? 'exact' : 'approximate'
  } else if (packPlace?.point && typeof packPlace.point.x === 'number' && typeof packPlace.point.y === 'number') {
    coordinates = [packPlace.point.x, packPlace.point.y]
    precision = packPlace.approximate ? 'approximate' : 'exact'
  } else if (packPlace?.point && typeof packPlace.point.lon === 'number' && typeof packPlace.point.lat === 'number') {
    coordinates = [packPlace.point.lon, packPlace.point.lat]
    precision = packPlace.approximate ? 'approximate' : 'exact'
  }
  if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return null
  if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return null
  const rawRole = place.spatialRole ?? packPlace?.spatialRole
  const spatialRole = typeof rawRole === 'string' && VALID_SPATIAL_ROLES.has(rawRole) ? rawRole : undefined
  const worldId = place.worldId ?? geometry?.worldId ?? packPlace?.point?.worldId ?? (defaultWorldId && defaultWorldId !== 'earth' ? defaultWorldId : undefined)
  const surfaceId = place.surfaceId ?? geometry?.surfaceId ?? packPlace?.point?.surfaceId
  const levelId = place.levelId ?? geometry?.levelId ?? packPlace?.point?.levelId
  const located = {
    id: place.id,
    key,
    label: place.label,
    point: [coordinates[0], coordinates[1]],
    precision,
    kind: 'place',
    ...(spatialRole ? { spatialRole } : {}),
    ...(typeof worldId === 'string' && worldId ? { worldId } : {}),
    ...(typeof surfaceId === 'string' && surfaceId ? { surfaceId } : {}),
    ...(typeof levelId === 'string' && levelId ? { levelId } : {}),
  }
  if (place.entityIds && place.entityIds.length > 0) located.entityIds = [...place.entityIds]
  const realms = realmsByPointKey instanceof Map ? (realmsByPointKey.get(pointKeyOf(located.point)) ?? []) : []
  const containerKeys = buildPlaceContainerKeys(located, place, realms, packPlace)
  if (containerKeys.length > 0) located.containerKeys = containerKeys
  return located
}

function datedEventMap(datedEvents) {
  const byAddress = new Map()
  for (const event of datedEvents ?? []) {
    const year = Number.isSafeInteger(event.startYear) ? event.startYear : (Number.isSafeInteger(event.endYear) ? event.endYear : null)
    if (year === null) continue
    for (const address of event.addresses ?? []) {
      if (!byAddress.has(address)) byAddress.set(address, { year, yearLabel: event.timeLabel || formatYear(year) })
    }
  }
  return byAddress
}

function preferredEditionIdFor(corpora, corpusId, workId) {
  const corpus = corpora.find((entry) => entry.id === corpusId)
  if (!corpus) return ''
  const installed = corpus.editions.filter((edition) => edition.installed && (edition.workId ?? corpus.id) === workId)
  const english = installed.find((edition) => String(edition.language ?? '').toLowerCase().startsWith('en'))
  return (english ?? installed[0])?.id ?? ''
}

function bookOfAddress(corpusId, address) {
  if (corpusId === historicalLiteratureAdapter.corpusId) {
    return historicalLiteratureAdapter.parseAddress(address)?.book ?? null
  }
  if (corpusId === 'bible') {
    return parseBibleAddress(address)?.book ?? null
  }
  return null
}

function compareTuples(left, right) {
  if (!left || !right) return left ? -1 : right ? 1 : 0
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === b) continue
    if (a === undefined) return -1
    if (b === undefined) return 1
    return a < b ? -1 : 1
  }
  return 0
}

/** Deterministic canonical Bible reading-order comparator for `bible:osis:...` addresses. */
export function compareBibleAddresses(leftAddress, rightAddress) {
  return compareTuples(
    bibleAddressSortKey(leftAddress, BIBLE_BOOK_ORDER),
    bibleAddressSortKey(rightAddress, BIBLE_BOOK_ORDER),
  )
}

function relationRank(relation) {
  return (ROLE_WEIGHT[relation?.role] ?? 0) * 10 + (CONFIDENCE_WEIGHT[relation?.confidence] ?? 0)
}

function normalizeRelationRecord(relation, defaultUnit = '') {
  if (!relation || typeof relation !== 'object') return null
  if (!ALL_RELATION_ROLES.has(relation.role)) return null
  const person = typeof relation.person === 'string' ? relation.person : ''
  const place = typeof relation.place === 'string' ? relation.place : ''
  const unit = typeof relation.osis === 'string' && relation.osis
    ? relation.osis
    : (typeof relation.unit === 'string' && relation.unit ? relation.unit : defaultUnit)
  if (!person || !place || !unit) return null
  const frame = typeof relation.frame === 'string' && relation.frame ? relation.frame : 'current'
  const seq = Number.isInteger(relation.seq) && relation.seq >= 1 ? relation.seq : null
  const confidence = typeof relation.confidence === 'string' && relation.confidence ? relation.confidence : 'high'
  return {
    person,
    place,
    ...(typeof relation.osis === 'string' && relation.osis ? { osis: relation.osis } : {}),
    unit,
    role: relation.role,
    frame,
    seq,
    confidence,
    ...(Number.isInteger(relation.sentence) ? { sentence: relation.sentence } : {}),
  }
}

function sortUnitRelations(list) {
  return [...list].sort((left, right) => {
    const leftSeq = Number.isInteger(left.seq) && left.seq >= 1 ? left.seq : Number.MAX_SAFE_INTEGER
    const rightSeq = Number.isInteger(right.seq) && right.seq >= 1 ? right.seq : Number.MAX_SAFE_INTEGER
    if (leftSeq !== rightSeq) return leftSeq - rightSeq
    return relationRank(right) - relationRank(left)
  })
}

function dedupeAndSortUnitRelations(list) {
  const byPlaceSeq = new Map()
  for (const relation of list) {
    const key = `${relation.place}\n${relation.seq ?? ''}`
    const existing = byPlaceSeq.get(key)
    if (!existing || relationRank(relation) > relationRank(existing)) {
      byPlaceSeq.set(key, relation)
    }
  }
  return sortUnitRelations([...byPlaceSeq.values()])
}

/**
 * Indexes a `bible-relations.json` (`format: "minnex.bible-relations/1"`) pack by
 * `person` (`bible:tipnr:...`) -> `Map<osis, Array<{ place, role, frame, seq, confidence }>>`
 * sorted by `seq` ascending. Returns `null` for invalid/null input.
 */
export function indexBibleRelations(pack) {
  if (!pack || typeof pack !== 'object' || !Array.isArray(pack.relations)) return null
  if (pack.format !== undefined && pack.format !== BIBLE_RELATIONS_FORMAT) return null

  const byPerson = new Map()
  const byPersonShortKey = new Map()
  const ambiguousShortKeys = new Set()
  const shortKeyOwner = new Map()
  const completedBooks = new Set(
    Array.isArray(pack.booksCompleted)
      ? pack.booksCompleted.filter((book) => typeof book === 'string' && book.length > 0)
      : [],
  )

  for (const raw of pack.relations) {
    const relation = normalizeRelationRecord(raw)
    if (!relation) continue
    const osis = relation.osis ?? relation.unit
    let personMap = byPerson.get(relation.person)
    if (!personMap) {
      personMap = new Map()
      byPerson.set(relation.person, personMap)
    }
    let list = personMap.get(osis)
    if (!list) {
      list = []
      personMap.set(osis, list)
    }
    list.push(relation)

    const shortKey = extractEntityKey(relation.person)
    if (shortKey && shortKey !== relation.person) {
      const prevOwner = shortKeyOwner.get(shortKey)
      if (prevOwner && prevOwner !== relation.person) {
        ambiguousShortKeys.add(shortKey)
        byPersonShortKey.delete(shortKey)
      } else if (!ambiguousShortKeys.has(shortKey)) {
        shortKeyOwner.set(shortKey, relation.person)
        byPersonShortKey.set(shortKey, personMap)
      }
    }
  }

  for (const personMap of byPerson.values()) {
    for (const [osis, list] of personMap) {
      personMap.set(osis, dedupeAndSortUnitRelations(list))
    }
  }

  const resolvePersonMap = (personId) => (
    byPerson.get(personId)
    ?? byPersonShortKey.get(personId)
    ?? byPersonShortKey.get(extractEntityKey(personId))
    ?? null
  )

  const forPerson = (personId) => resolvePersonMap(personId) ?? new Map()

  const forPersonUnit = (personId, osis) => resolvePersonMap(personId)?.get(osis) ?? []

  const find = (personId, placeId, osis) => {
    const unitRelations = forPersonUnit(personId, osis)
    let best = null
    for (const relation of unitRelations) {
      if (relation.place !== placeId) continue
      if (!best || relationRank(relation) > relationRank(best)) best = relation
    }
    return best
  }

  const physicalUnitsForPerson = (personId) => {
    const personMap = resolvePersonMap(personId)
    if (!personMap) return []
    const units = []
    for (const [osis, list] of personMap) {
      if (list.some((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && ACTIVE_RELATION_FRAMES.has(rel.frame))) {
        units.push(osis)
      }
    }
    return units
  }

  return {
    format: pack.format ?? BIBLE_RELATIONS_FORMAT,
    completedBooks,
    byPerson,
    forPerson,
    forPersonUnit,
    find,
    physicalUnitsForPerson,
    hasCompletedBook: (bookId) => completedBooks.has(bookId),
  }
}

export function relationMatchesPlace(relation, place, options = null) {
  if (!relation || !place) return false
  if (
    relation.place === place.id
    || relation.place === place.key
    || (Array.isArray(place.entityIds) && place.entityIds.includes(relation.place))
  ) {
    return true
  }
  const packLookup = buildNamePackPlaceLookup(options?.namePackLookup ?? options?.namePackPlacesByKey ?? null)
  const profile = options?.profile ?? buildPlaceMatchProfile(place, options?.rawPlace ?? place, packLookup)
  if (profile.exactKeys.has(relation.place)) return true

  const relToken = canonicalPlaceToken(relation.place)
  const relPackPlace = packLookup
    ? (packLookup.byKey.get(relation.place) ?? (relToken ? packLookup.byFoldedKey.get(relToken) : null) ?? null)
    : null

  if (relPackPlace && profile.qids.size > 0) {
    const relQid = extractPlaceQid(relPackPlace)
    if (relQid && profile.qids.has(relQid)) return true
  }

  if (relToken && relToken.length >= 2) {
    if (profile.tokens.has(relToken)) return true
    const relStem = stripToponymQualifier(relToken)
    if (relStem && profile.tokens.has(relStem)) return true
  }

  if (relPackPlace) {
    const labelToken = canonicalPlaceToken(relPackPlace.label)
    if (labelToken && labelToken.length >= 2) {
      if (profile.tokens.has(labelToken)) return true
      const labelStem = stripToponymQualifier(labelToken)
      if (labelStem && profile.tokens.has(labelStem)) return true
    }
  }

  return false
}

function resolveSubjectRelationKeys(entity, subjectKey, relationsIndex, namePackPeople = null) {
  const keys = []
  const add = (value) => {
    if (typeof value === 'string' && value.length > 0 && !keys.includes(value)) keys.push(value)
  }
  add(entity.id)
  add(subjectKey)
  if (!relationsIndex || !Array.isArray(namePackPeople) || namePackPeople.length === 0) return keys

  const hasDirect = keys.some((key) => {
    const found = typeof relationsIndex.forPerson === 'function'
      ? relationsIndex.forPerson(key)
      : relationsIndex.byPerson?.get(key)
    return Array.isArray(found) ? found.length > 0 : (found instanceof Map && found.size > 0)
  })
  if (hasDirect) return keys

  const entityLabelToken = canonicalPlaceToken(entity.label)
  const entityKeyToken = canonicalPlaceToken(subjectKey)
  for (const person of namePackPeople) {
    if (!person?.key) continue
    const personKeyToken = canonicalPlaceToken(person.key)
    const personLabelToken = canonicalPlaceToken(person.label)
    const matches = (
      (entityKeyToken && personKeyToken === entityKeyToken)
      || (entityLabelToken && personLabelToken === entityLabelToken)
      || (Array.isArray(person.matchNames) && person.matchNames.some((form) => {
        const formToken = canonicalPlaceToken(form)
        return (entityLabelToken && formToken === entityLabelToken) || (entityKeyToken && formToken === entityKeyToken)
      }))
    )
    if (matches) add(person.key)
  }
  return keys
}

function prosePhysicalUnitsForPerson(relationsIndex, personKeys) {
  if (!relationsIndex) return []
  const units = []
  const seen = new Set()
  for (const personKey of personKeys) {
    const entries = typeof relationsIndex.forPerson === 'function'
      ? relationsIndex.forPerson(personKey)
      : (relationsIndex.byPerson?.get(personKey) ?? [])
    if (!Array.isArray(entries)) continue
    for (const raw of entries) {
      const rel = normalizeRelationRecord(raw)
      if (!rel) continue
      if (!PHYSICAL_RELATION_ROLES.has(rel.role) || !ACTIVE_RELATION_FRAMES.has(rel.frame)) continue
      if (seen.has(rel.unit)) continue
      seen.add(rel.unit)
      units.push(rel.unit)
    }
  }
  return units
}

function packUnitKeyToHistoricalAddress(workId, packUnitKey) {
  if (!workId || typeof packUnitKey !== 'string' || !packUnitKey) return null
  if (historicalLiteratureAdapter.parseAddress(packUnitKey)) return packUnitKey
  const match = packUnitKey.match(/^(.+)\/u?(\d{1,5})$/u)
  if (!match) return null
  return historicalLiteratureAdapter.unitAddress(workId, match[1], match[2])
}

function formatProseUnitDisplayAddress(address, unitRecord = null) {
  if (unitRecord?.book && unitRecord?.unit !== undefined) {
    return historicalLiteratureAdapter.unitDisplayAddress(unitRecord.book, unitRecord.unit)
  }
  const scope = historicalLiteratureAdapter.parseAddress(address)
  if (scope?.book && scope?.unitStart !== undefined) {
    return historicalLiteratureAdapter.unitDisplayAddress(scope.book, scope.unitStart)
  }
  return address
}

function compareHistoricalLiteratureAddresses(leftAddress, rightAddress, unitOrderByAddress = null) {
  const leftKey = historicalLiteratureAdapter.addressSortKey(leftAddress)
  const rightKey = historicalLiteratureAdapter.addressSortKey(rightAddress)
  if (leftKey && rightKey) return compareTuples(leftKey, rightKey)
  if (unitOrderByAddress instanceof Map) {
    const leftOrd = unitOrderByAddress.get(leftAddress)
    const rightOrd = unitOrderByAddress.get(rightAddress)
    if (leftOrd !== undefined && rightOrd !== undefined) return leftOrd - rightOrd
  }
  return leftAddress < rightAddress ? -1 : leftAddress > rightAddress ? 1 : 0
}

function getUnitRelationsForEntity(relationsIndex, entityId, subjectKey, unitKeys, subjectRelationKeys = null) {
  if (!relationsIndex) return []
  const personKeys = Array.isArray(subjectRelationKeys) && subjectRelationKeys.length > 0
    ? subjectRelationKeys
    : (entityId === subjectKey ? [entityId] : [entityId, subjectKey])

  if (typeof relationsIndex.forPersonUnit === 'function') {
    for (const personKey of personKeys) {
      for (const unitKey of unitKeys) {
        const found = relationsIndex.forPersonUnit(personKey, unitKey)
        if (Array.isArray(found) && found.length > 0) {
          return dedupeAndSortUnitRelations(found.map((rel) => normalizeRelationRecord(rel, unitKey)).filter(Boolean))
        }
      }
    }
    return []
  }

  if (relationsIndex.byPersonUnit instanceof Map) {
    for (const personKey of personKeys) {
      for (const unitKey of unitKeys) {
        const found = relationsIndex.byPersonUnit.get(`${personKey}\n${unitKey}`)
        if (Array.isArray(found) && found.length > 0) {
          return dedupeAndSortUnitRelations(found.map((rel) => normalizeRelationRecord(rel, unitKey)).filter(Boolean))
        }
      }
    }
  }

  if (typeof relationsIndex.forPerson === 'function') {
    const unitKeySet = new Set(unitKeys)
    for (const personKey of personKeys) {
      const personEntries = relationsIndex.forPerson(personKey)
      if (Array.isArray(personEntries) && personEntries.length > 0) {
        const matched = personEntries
          .filter((rel) => unitKeySet.has(rel.unit) || unitKeySet.has(rel.osis))
          .map((rel) => normalizeRelationRecord(rel))
          .filter(Boolean)
        if (matched.length > 0) return dedupeAndSortUnitRelations(matched)
      }
    }
  }

  return []
}

function findFallbackRelation(relationsIndex, entityId, subjectKey, place, unitKeys, subjectRelationKeys = null, placeProfile = null) {
  if (!relationsIndex || typeof relationsIndex.find !== 'function') return null
  const personKeys = Array.isArray(subjectRelationKeys) && subjectRelationKeys.length > 0
    ? subjectRelationKeys
    : (entityId === subjectKey ? [entityId] : [entityId, subjectKey])
  const placeKeys = [...new Set([place.id, place.key, ...(place.entityIds ?? []), ...(placeProfile?.exactKeys ?? [])].filter(Boolean))]
  for (const personKey of personKeys) {
    for (const placeKey of placeKeys) {
      for (const unitKey of unitKeys) {
        const found = relationsIndex.find(personKey, placeKey, unitKey)
        if (found) return normalizeRelationRecord(found, unitKey)
      }
    }
  }
  return null
}

function countPhysicalLegBuckets(relations) {
  if (relations.length === 0) return 0
  const seqSet = new Set(relations.map((rel) => rel.seq).filter((seq) => Number.isInteger(seq) && seq >= 1))
  return Math.max(1, seqSet.size)
}

function matchSubjectSpans(unitSpans, entity, subjectKey) {
  const cleanEntityLabel = stripPlaceDisambiguator(entity.label)
  return unitSpans.filter((span) => (
    span.key === subjectKey
    || span.key === entity.id
    || span.nodeId === entity.id
    || (entity.label && span.label === entity.label)
    || (cleanEntityLabel && span.label === cleanEntityLabel)
  ))
}

function matchPlaceSpans(unitSpans, place) {
  const cleanPlaceLabel = stripPlaceDisambiguator(place.label)
  return unitSpans.filter((span) => (
    span.key === place.key
    || span.key === place.id
    || span.nodeId === place.id
    || (Array.isArray(place.entityIds) && (place.entityIds.includes(span.nodeId) || place.entityIds.includes(span.key)))
    || span.label === place.label
    || (cleanPlaceLabel && span.label === cleanPlaceLabel)
  ))
}

/**
 * Pure assembly over pre-loaded entity passages, unit records, places, and optional v3 / Bible relations.
 * Exported directly for deterministic unit tests and benchmark scripts without HTTP or disk I/O.
 */
export function assembleEntityJourney({
  entity,
  era = null,
  setting = null,
  subjectPlaces = [],
  references = [],
  datedEvents = [],
  placesByAddress,
  unitsByAddress,
  paratextBooks = new Set(),
  relationsIndex = null,
  bibleRelations = null,
  namePackPlacesByKey = null,
  namePackPeople = null,
  realmsByPointKey = null,
  defaultWorldId = null,
  editionId = '',
  includeParatext = false,
}) {
  const subjectKey = extractEntityKey(entity.id)
  const subjectPlaceIds = new Set(subjectPlaces.map((place) => place.id))
  const eventsByAddress = datedEventMap(datedEvents)
  const isBible = entity.corpusId === 'bible'
  const namePackLookup = buildNamePackPlaceLookup(namePackPlacesByKey)
  const locatePlaceWithProfile = (rawPlace) => {
    const located = toLocatedPlace(rawPlace, namePackLookup, realmsByPointKey, defaultWorldId)
    if (!located) return null
    return { located, profile: buildPlaceMatchProfile(located, rawPlace, namePackLookup) }
  }

  const resolvedBibleRelations = isBible && bibleRelations
    ? (typeof bibleRelations.forPersonUnit === 'function' ? bibleRelations : indexBibleRelations(bibleRelations))
    : null
  const effectiveRelationsIndex = resolvedBibleRelations ?? relationsIndex
  const subjectRelationKeys = resolveSubjectRelationKeys(entity, subjectKey, effectiveRelationsIndex, namePackPeople)
  const workCoveredByPack = Boolean(
    !isBible
    && effectiveRelationsIndex
    && Array.isArray(effectiveRelationsIndex.relations)
    && effectiveRelationsIndex.relations.length > 0,
  )

  // Pronoun-resolved unit injection: when a relation pack has physical active-frame relations for
  // units not already in references AND placesByAddress has matching located places for them,
  // merge and sort in canonical reading order.
  let mergedReferences = [...references]
  if (isBible && resolvedBibleRelations && entity.kind !== 'place') {
    const existingAddresses = new Set(mergedReferences.map((ref) => ref.address))
    let injectedAny = false
    for (const osis of resolvedBibleRelations.physicalUnitsForPerson(entity.id)) {
      if (existingAddresses.has(osis)) continue
      const rawPlaces = placesByAddress?.get(osis) ?? []
      const locatedEntries = rawPlaces.map(locatePlaceWithProfile).filter(Boolean)
      const unitRelations = resolvedBibleRelations.forPersonUnit(entity.id, osis)
        .filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && ACTIVE_RELATION_FRAMES.has(rel.frame))
      if (locatedEntries.some(({ located, profile }) => unitRelations.some((rel) => relationMatchesPlace(rel, located, { namePackLookup, profile })))) {
        existingAddresses.add(osis)
        mergedReferences.push({ address: osis, displayAddress: formatOsisDisplayAddress(osis) })
        injectedAny = true
      }
    }
    if (injectedAny) {
      mergedReferences.sort((left, right) => compareBibleAddresses(left.address, right.address))
    }
  } else if (!isBible && effectiveRelationsIndex && entity.kind !== 'place') {
    const existingAddresses = new Set(mergedReferences.map((ref) => ref.address))
    const packKeyToKnownAddress = new Map()
    const unitOrder = new Map()
    if (unitsByAddress instanceof Map) {
      let ordinal = 0
      for (const address of unitsByAddress.keys()) {
        unitOrder.set(address, ordinal)
        ordinal += 1
        packKeyToKnownAddress.set(normalizePackUnitKey(address), address)
        packKeyToKnownAddress.set(address, address)
      }
    }
    if (placesByAddress instanceof Map) {
      for (const address of placesByAddress.keys()) {
        const normalizedKey = normalizePackUnitKey(address)
        if (!packKeyToKnownAddress.has(normalizedKey)) packKeyToKnownAddress.set(normalizedKey, address)
        if (!packKeyToKnownAddress.has(address)) packKeyToKnownAddress.set(address, address)
      }
    }
    let injectedAny = false
    for (const packUnitKey of prosePhysicalUnitsForPerson(effectiveRelationsIndex, subjectRelationKeys)) {
      const address = packKeyToKnownAddress.get(packUnitKey)
        ?? (entity.corpusId === historicalLiteratureAdapter.corpusId
          ? packUnitKeyToHistoricalAddress(entity.workId, packUnitKey)
          : packUnitKey)
      if (!address || existingAddresses.has(address)) continue
      const unitRecord = unitsByAddress?.get(address) ?? null
      const slug = unitRecord?.book ?? bookOfAddress(entity.corpusId, address)
      const isParatext = Boolean(
        unitRecord?.paratext
        || (slug && paratextBooks.has(slug))
        || (slug && isParatextDivision(slug)),
      )
      if (isParatext && !includeParatext) continue
      const rawPlaces = placesByAddress?.get(address) ?? []
      const locatedEntries = rawPlaces.map(locatePlaceWithProfile).filter(Boolean)
      if (locatedEntries.length === 0) continue
      const unitKeys = packUnitKey === address ? [address] : [packUnitKey, address]
      const unitRelations = getUnitRelationsForEntity(effectiveRelationsIndex, entity.id, subjectKey, unitKeys, subjectRelationKeys)
        .filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && ACTIVE_RELATION_FRAMES.has(rel.frame))
      if (locatedEntries.some(({ located, profile }) => unitRelations.some((rel) => relationMatchesPlace(rel, located, { namePackLookup, profile })))) {
        existingAddresses.add(address)
        mergedReferences.push({ address, displayAddress: formatProseUnitDisplayAddress(address, unitRecord) })
        injectedAny = true
      }
    }
    if (injectedAny) {
      mergedReferences.sort((left, right) => compareHistoricalLiteratureAddresses(left.address, right.address, unitOrder))
    }
  }

  let paratextSkipped = 0
  const keptRefs = []
  for (const ref of mergedReferences) {
    const unitRecord = unitsByAddress?.get(ref.address)
    const slug = unitRecord?.book ?? bookOfAddress(entity.corpusId, ref.address)
    const isParatext = Boolean(
      unitRecord?.paratext
      || (slug && paratextBooks.has(slug))
      || (slug && isParatextDivision(slug)),
    )
    if (isParatext && !includeParatext) {
      paratextSkipped += 1
      continue
    }
    keptRefs.push(ref)
  }

  // Pre-pass: decide whether recalled `flashback` physical stops should be promoted to `present`
  // (generic Odyssey Book 9 rule: when an entity has < 2 `current` present stops and >= 2
  // `flashback` physical stops, promote flashback physical stops so recalled voyages still render!).
  let currentPresentStops = 0
  let flashbackPhysicalStops = 0
  if (entity.kind !== 'place') {
    for (const ref of keptRefs) {
      const rawPlaces = placesByAddress.get(ref.address) ?? []
      const locatedEntries = rawPlaces.map(locatePlaceWithProfile).filter(Boolean)
      if (locatedEntries.length === 0) continue

      const packUnitKey = normalizePackUnitKey(ref.address)
      const unitKeys = packUnitKey === ref.address ? [ref.address] : [packUnitKey, ref.address]
      const unitRelations = getUnitRelationsForEntity(effectiveRelationsIndex, entity.id, subjectKey, unitKeys, subjectRelationKeys)

      const matchedRelations = []
      if (unitRelations.length > 0) {
        for (const rel of unitRelations) {
          if (locatedEntries.some(({ located, profile }) => relationMatchesPlace(rel, located, { namePackLookup, profile }))) {
            matchedRelations.push(rel)
          }
        }
      } else if (effectiveRelationsIndex && typeof effectiveRelationsIndex.find === 'function') {
        for (const { located, profile } of locatedEntries) {
          const fallbackRel = findFallbackRelation(effectiveRelationsIndex, entity.id, subjectKey, located, unitKeys, subjectRelationKeys, profile)
          if (fallbackRel) matchedRelations.push(fallbackRel)
        }
      }

      const currentPhysical = matchedRelations.filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && rel.frame === 'current')
      const flashbackPhysical = matchedRelations.filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && rel.frame === 'flashback')
      currentPresentStops += countPhysicalLegBuckets(currentPhysical)
      flashbackPhysicalStops += countPhysicalLegBuckets(flashbackPhysical)

      const bookId = isBible ? (parseBibleAddress(ref.address)?.book ?? null) : null
      const bookCoveredByPack = Boolean(bookId && effectiveRelationsIndex?.hasCompletedBook?.(bookId))
      const unitCoveredByPack = bookCoveredByPack || workCoveredByPack
      if (matchedRelations.length === 0 && !unitCoveredByPack) {
        const unitRecord = unitsByAddress?.get(ref.address) ?? null
        const unitText = unitRecord?.text ?? ''
        const unitSpans = unitRecord?.spans ?? []
        const subjectSpans = matchSubjectSpans(unitSpans, entity, subjectKey)
        const anyHeuristicPresent = locatedEntries.some(({ located }) => (
          scoreEntityPlaceInUnit({
            text: unitText,
            subjectSpans,
            placeSpans: matchPlaceSpans(unitSpans, located),
            subjectLabel: entity.label,
            placeLabel: located.label,
            isPlaceSelf: false,
            relation: null,
          }).presenceTier === 'present'
        ))
        if (anyHeuristicPresent) currentPresentStops += 1
      }
    }
  }
  const promoteFlashbacks = currentPresentStops < 2 && flashbackPhysicalStops >= 2

  const stops = []
  const unmappedPassages = []
  const summaryByPlaceId = new Map()
  const verifiedTravelPlaces = new Set()
  const bookStatsById = new Map()

  const recordBookStop = (bookId, bookLabel, presenceTier) => {
    if (!bookId) return
    const existing = bookStatsById.get(bookId) ?? {
      id: bookId,
      label: bookLabel ?? bookLabelForOsis(bookId),
      presentCount: 0,
      totalCount: 0,
    }
    existing.totalCount += 1
    if (presenceTier === 'present') existing.presentCount += 1
    bookStatsById.set(bookId, existing)
  }

  keptRefs.forEach((ref, index) => {
    const readItem = index + 1
    const rawPlaces = placesByAddress.get(ref.address) ?? []
    const locatedEntries = rawPlaces.map(locatePlaceWithProfile).filter(Boolean)
    if (locatedEntries.length === 0) {
      unmappedPassages.push({
        address: ref.address,
        displayAddress: ref.displayAddress ?? ref.address,
        corpusId: entity.corpusId,
        workId: entity.workId,
        editionId,
        readItem,
      })
      return
    }

    const unitRecord = unitsByAddress?.get(ref.address) ?? null
    const unitText = unitRecord?.text ?? ''
    const unitSpans = unitRecord?.spans ?? []
    const packUnitKey = normalizePackUnitKey(ref.address)
    const unitKeys = packUnitKey === ref.address ? [ref.address] : [packUnitKey, ref.address]
    const bookId = isBible ? (parseBibleAddress(ref.address)?.book ?? null) : null
    const bookLabel = bookId ? bookLabelForOsis(bookId) : null
    const bookCoveredByPack = Boolean(bookId && effectiveRelationsIndex?.hasCompletedBook?.(bookId))
    const unitCoveredByPack = bookCoveredByPack || workCoveredByPack

    const subjectSpans = matchSubjectSpans(unitSpans, entity, subjectKey)
    const unitRelations = entity.kind === 'place'
      ? []
      : getUnitRelationsForEntity(effectiveRelationsIndex, entity.id, subjectKey, unitKeys, subjectRelationKeys)

    const sentences = splitSentencesWithOffsets(unitText)
    const scoredEntries = []
    const matchedPlaceIds = new Set()

    const scorePlaceWithRelation = (place, relation, isPlaceSelf) => {
      const placeSpans = matchPlaceSpans(unitSpans, place)
      let scored
      if (!isPlaceSelf && !relation && unitCoveredByPack) {
        scored = {
          presenceTier: 'mentioned',
          relationRole: 'mentioned-with',
          frame: 'current',
          excerpt: buildCenteredExcerpt(unitText, subjectSpans, placeSpans, { sentences }),
          sameSentence: true,
          inQuotes: false,
          sentenceIndex: null,
          source: 'relation-pack',
          verifiedTravel: false,
        }
      } else {
        scored = scoreEntityPlaceInUnit({
          text: unitText,
          subjectSpans,
          placeSpans,
          subjectLabel: entity.label,
          placeLabel: place.label,
          isPlaceSelf,
          relation,
          promoteFlashback: promoteFlashbacks,
        })
      }
      if (scored.verifiedTravel) verifiedTravelPlaces.add(place.id)
      return {
        ...place,
        presenceTier: scored.presenceTier,
        relationRole: scored.relationRole,
        ...(scored.frame ? { frame: scored.frame } : {}),
        ...(Number.isInteger(scored.seq) ? { seq: scored.seq } : {}),
        excerpt: scored.excerpt,
        subjectEntityKey: subjectKey,
        placeEntityKey: place.key,
        source: scored.source,
      }
    }

    if (unitRelations.length > 0) {
      for (const relation of unitRelations) {
        for (const { located: place, profile } of locatedEntries) {
          if (!relationMatchesPlace(relation, place, { namePackLookup, profile })) continue
          matchedPlaceIds.add(place.id)
          scoredEntries.push(scorePlaceWithRelation(place, relation, false))
        }
      }
    }

    for (const { located: place, profile } of locatedEntries) {
      if (matchedPlaceIds.has(place.id)) continue
      const isPlaceSelf = entity.kind === 'place' && (
        subjectPlaceIds.has(place.id)
        || place.id === entity.id
        || place.key === subjectKey
      )
      const fallbackRelation = (!isPlaceSelf && unitRelations.length === 0)
        ? findFallbackRelation(effectiveRelationsIndex, entity.id, subjectKey, place, unitKeys, subjectRelationKeys, profile)
        : null
      scoredEntries.push(scorePlaceWithRelation(place, fallbackRelation, isPlaceSelf))
    }

    // Update placeSummary once per distinct place in this unit (preferring present over mentioned).
    const unitPlaceSummary = new Map()
    for (const entry of scoredEntries) {
      const existing = unitPlaceSummary.get(entry.id)
      if (!existing || (entry.presenceTier === 'present' && existing.presenceTier !== 'present')) {
        unitPlaceSummary.set(entry.id, entry)
      }
    }
    for (const entry of unitPlaceSummary.values()) {
      const summary = summaryByPlaceId.get(entry.id) ?? {
        id: entry.id,
        key: entry.key,
        label: entry.label,
        point: { lon: entry.point[0], lat: entry.point[1] },
        precision: entry.precision,
        presentCount: 0,
        mentionedCount: 0,
        totalCount: 0,
      }
      summary.totalCount += 1
      if (entry.presenceTier === 'present') summary.presentCount += 1
      else summary.mentionedCount += 1
      summaryByPlaceId.set(entry.id, summary)
    }

    const event = eventsByAddress.get(ref.address)

    // Within-unit `seq` expansion: when >= 2 verified relation-pack physical places carry distinct
    // `seq` values (e.g. Mark 1:9 Nazareth -> Jordan, Mark 7:31 Tyre -> Decapolis -> Sea of Galilee),
    // emit ordered single-place stops in `seq` order so the map draws crisp directional arrows.
    const presentPackSeqEntries = scoredEntries.filter((entry) => (
      entry.source === 'relation-pack'
      && entry.presenceTier === 'present'
      && Number.isInteger(entry.seq)
    ))
    const distinctSeqs = [...new Set(presentPackSeqEntries.map((entry) => entry.seq))].sort((a, b) => a - b)

    if (distinctSeqs.length >= 2) {
      for (const seqVal of distinctSeqs) {
        const rawBucket = presentPackSeqEntries.filter((entry) => entry.seq === seqVal)
        const dedupedBucket = []
        const seenPlaceIds = new Set()
        for (const entry of rawBucket) {
          if (seenPlaceIds.has(entry.id)) continue
          seenPlaceIds.add(entry.id)
          dedupedBucket.push(entry)
        }
        // When an appositive town + parent region share the same `seq` (e.g. Nazareth in Galilee),
        // prefer the exact site for the leg stop so the map draws crisp site-to-site arrows.
        const exactBucket = dedupedBucket.filter((entry) => entry.precision === 'exact')
        const legEntries = (exactBucket.length >= 1 && exactBucket.length < dedupedBucket.length)
          ? exactBucket
          : dedupedBucket

        for (const leg of legEntries) {
          stops.push({
            address: ref.address,
            displayAddress: ref.displayAddress ?? ref.address,
            corpusId: entity.corpusId,
            workId: entity.workId,
            editionId,
            readItem,
            places: [leg],
            ...(leg.worldId ? { worldId: leg.worldId } : {}),
            ...(leg.surfaceId ? { surfaceId: leg.surfaceId } : {}),
            ...(leg.levelId ? { levelId: leg.levelId } : {}),
            presenceTier: leg.presenceTier,
            relationRole: leg.relationRole,
            ...(leg.frame ? { frame: leg.frame } : {}),
            seq: seqVal,
            excerpt: leg.excerpt,
            subjectEntityKey: subjectKey,
            placeEntityKey: leg.placeEntityKey,
            ...(bookId ? { bookId, bookLabel } : {}),
            ...(event ? { year: event.year, yearLabel: event.yearLabel } : {}),
          })
          recordBookStop(bookId, bookLabel, leg.presenceTier)
        }
      }
      return
    }

    // Standard single-stop emission: deduplicate by place id, preferring present > role weight.
    const dedupedByPlace = new Map()
    for (const entry of scoredEntries) {
      const existing = dedupedByPlace.get(entry.id)
      const better = !existing
        || (entry.presenceTier === 'present' && existing.presenceTier !== 'present')
        || (entry.presenceTier === existing.presenceTier && (ROLE_WEIGHT[entry.relationRole] ?? 0) > (ROLE_WEIGHT[existing.relationRole] ?? 0))
      if (better) dedupedByPlace.set(entry.id, entry)
    }
    const scoredPlaces = [...dedupedByPlace.values()]

    // Single-seq appositive disambiguation for relation-pack stops (e.g. "Bethlehem in Judea"):
    // when exact site(s) and approximate parent region(s) are both `present` from a relation
    // pack at the same unit, pin the stop to the exact site(s) (parent regions remain in
    // `placeSummary`). Whenever >= 2 places are `present` in the same unit, exclude `mentioned`
    // co-mentions from `stopPlaces` so downstream multi-place clusters never pull P10-rejected
    // places (such as Gadeira in Arrian 7.1.2) into `Likely here`.
    const presentPlaces = scoredPlaces.filter((place) => place.presenceTier === 'present')
    const allPresentFromPack = presentPlaces.length >= 2 && presentPlaces.every((place) => place.source === 'relation-pack')
    const exactPresent = presentPlaces.filter((place) => place.precision === 'exact')
    const approxPresent = presentPlaces.filter((place) => place.precision === 'approximate')
    const stopPlaces = presentPlaces.length >= 2
      ? (allPresentFromPack && exactPresent.length >= 1 && approxPresent.length >= 1
        ? exactPresent
        : presentPlaces)
      : scoredPlaces

    // Primary stop summary chooses the strongest scored place (preferring present, then role weight, then exact precision).
    const sortedForPrimary = [...stopPlaces].sort((left, right) => (
      (right.presenceTier === 'present' ? 1 : 0) - (left.presenceTier === 'present' ? 1 : 0)
      || (ROLE_WEIGHT[right.relationRole] ?? 0) - (ROLE_WEIGHT[left.relationRole] ?? 0)
      || (right.precision === 'exact' ? 1 : 0) - (left.precision === 'exact' ? 1 : 0)
    ))
    const primary = sortedForPrimary[0]
    const stopPresentCount = stopPlaces.filter((place) => place.presenceTier === 'present').length

    const stop = {
      address: ref.address,
      displayAddress: ref.displayAddress ?? ref.address,
      corpusId: entity.corpusId,
      workId: entity.workId,
      editionId,
      readItem,
      places: stopPlaces,
      ...(primary.worldId ? { worldId: primary.worldId } : {}),
      ...(primary.surfaceId ? { surfaceId: primary.surfaceId } : {}),
      ...(primary.levelId ? { levelId: primary.levelId } : {}),
      presenceTier: primary.presenceTier,
      relationRole: primary.relationRole,
      ...(primary.frame ? { frame: primary.frame } : {}),
      ...(Number.isInteger(primary.seq) ? { seq: primary.seq } : {}),
      excerpt: primary.excerpt,
      subjectEntityKey: subjectKey,
      ...(stopPlaces.length === 1 || stopPresentCount === 1
        ? { placeEntityKey: primary.placeEntityKey }
        : {}),
      ...(bookId ? { bookId, bookLabel } : {}),
      ...(event ? { year: event.year, yearLabel: event.yearLabel } : {}),
    }
    stops.push(stop)
    recordBookStop(bookId, bookLabel, primary.presenceTier)
  })

  const placeSummary = [...summaryByPlaceId.values()].sort((left, right) => (
    right.presentCount - left.presentCount
    || right.totalCount - left.totalCount
    || left.label.localeCompare(right.label)
  ))

  const books = isBible
    ? [...bookStatsById.values()].sort((left, right) => (
      (BIBLE_BOOK_ORDER.get(left.id) ?? Number.MAX_SAFE_INTEGER)
      - (BIBLE_BOOK_ORDER.get(right.id) ?? Number.MAX_SAFE_INTEGER)
    ))
    : null

  return {
    entity: {
      id: entity.id,
      key: subjectKey,
      label: entity.label,
      kind: entity.kind,
      corpusId: entity.corpusId,
      workId: entity.workId,
      editionId,
      ...(entity.era ? { era: entity.era } : {}),
    },
    era,
    setting,
    subjectPlaces,
    includeParatext,
    totalPassages: keptRefs.length,
    paratextSkipped,
    hasVerifiedTravel: verifiedTravelPlaces.size >= 2,
    ...(isBible ? { breakLinesAtBookBoundary: true, books } : {}),
    stops,
    unmappedPassages,
    unmappedCount: unmappedPassages.length,
    placeSummary,
  }
}

/**
 * Creates the server-side EntityJourneyService with lightweight per-sourceVersion caching
 * for parsed chaptered-prose editions and mtime-cached `bible-relations.json` loading.
 */
export function createEntityJourneyService({
  graphService,
  atlasService,
  corpusService,
  lineageService,
  resourceStore,
  worldAtlasService = null,
  bibleRelationsPath,
}) {
  const workCache = new Map()
  let bibleRelationsCache = null

  function resolveBibleRelationsPath() {
    if (bibleRelationsPath === null || bibleRelationsPath === '') return null
    if (typeof bibleRelationsPath === 'string') return bibleRelationsPath
    return process.env.MINNEX_STUDY_BIBLE_RELATIONS || DEFAULT_BIBLE_RELATIONS_PATH
  }

  async function loadBibleRelations() {
    const filePath = resolveBibleRelationsPath()
    if (!filePath) return null
    let info
    try {
      info = await stat(filePath)
    } catch {
      bibleRelationsCache = null
      return null
    }
    if (
      bibleRelationsCache
      && bibleRelationsCache.filePath === filePath
      && bibleRelationsCache.mtimeMs === info.mtimeMs
      && bibleRelationsCache.size === info.size
    ) {
      return bibleRelationsCache.index
    }
    try {
      const raw = JSON.parse(await readFile(filePath, 'utf8'))
      const index = indexBibleRelations(raw)
      bibleRelationsCache = { filePath, mtimeMs: info.mtimeMs, size: info.size, index }
      return index
    } catch {
      bibleRelationsCache = null
      return null
    }
  }

  async function loadHistoricalWorkContext(workId) {
    const edition = workEdition(workId)
    if (!edition || !resourceStore) return null
    const manifest = await resourceStore.readActiveManifest(edition.resourceId).catch(() => null)
    if (!manifest) return null
    const cacheKey = `${edition.resourceId}:${manifest.sourceVersion}:${workId}`
    if (!workCache.has(cacheKey)) {
      const promise = readWorkEdition(resourceStore, workId).then(({ parsed, edition: resolvedEdition }) => {
        const unitsByAddress = new Map()
        const packKeyToAddress = new Map()
        const unitOrderByAddress = new Map()
        const paratextBooks = new Set()
        let ordinal = 0
        for (const book of parsed.books) {
          const paratext = isParatextDivision(book)
          if (paratext) paratextBooks.add(book.slug)
          for (const unit of book.units) {
            const address = historicalLiteratureAdapter.unitAddress(workId, book.slug, unit.unit)
            const packKey = `${book.slug}/${unit.unit}`
            packKeyToAddress.set(packKey, address)
            unitOrderByAddress.set(address, ordinal)
            ordinal += 1
            unitsByAddress.set(address, {
              address,
              book: book.slug,
              unit: unit.unit,
              paratext,
              text: unit.text,
              spans: unit.spans ?? [],
            })
          }
        }
        const relationsIndex = parsed.namePack ? personPlaceRelationsOf(parsed.namePack) : null
        return { parsed, edition: resolvedEdition, unitsByAddress, packKeyToAddress, unitOrderByAddress, paratextBooks, relationsIndex }
      })
      workCache.set(cacheKey, promise)
      promise.catch(() => {
        if (workCache.get(cacheKey) === promise) workCache.delete(cacheKey)
      })
    }
    return workCache.get(cacheKey)
  }

  async function loadDynamicLocalWorkContext(corpusId) {
    if (!resourceStore) return null
    const entry = getCorpusEntry(corpusId)
    if (!entry?.dynamic || !entry.resourceId) return null
    const manifest = await resourceStore.readActiveManifest(entry.resourceId).catch(() => null)
    if (!manifest) return null
    const cacheKey = `${entry.resourceId}:${manifest.sourceVersion}:local-names`
    if (!workCache.has(cacheKey)) {
      const promise = (async () => {
        const asset = await resourceStore.readInstalledAsset(entry.resourceId, NAME_PACK_ASSET_ID)
          .catch(() => resourceStore.readInstalledAsset(entry.resourceId, 'names.json'))
          .catch(() => null)
        if (!asset?.bytes) return null
        const buf = Buffer.isBuffer(asset.bytes) ? asset.bytes : Buffer.from(asset.bytes)
        const text = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b
          ? gunzipSync(buf).toString('utf8')
          : buf.toString('utf8')
        const namePack = JSON.parse(text)
        const relationsIndex = personPlaceRelationsOf(namePack)
        return {
          parsed: { namePack },
          edition: null,
          unitsByAddress: null,
          packKeyToAddress: null,
          unitOrderByAddress: null,
          paratextBooks: new Set(),
          relationsIndex,
          worldId: typeof entry.worldId === 'string' && entry.worldId ? entry.worldId : null,
        }
      })()
      workCache.set(cacheKey, promise)
      promise.catch(() => {
        if (workCache.get(cacheKey) === promise) workCache.delete(cacheKey)
      })
    }
    return workCache.get(cacheKey)
  }

  async function entityJourney(entityId, { includeParatext = false } = {}) {
    const passages = await graphService.entityPassages(entityId)
    if (!passages) return null
    const entity = passages.entity
    const isBible = entity.corpusId === 'bible'
    const corpusEntry = getCorpusEntry(entity.corpusId)
    const defaultWorldId = typeof corpusEntry?.worldId === 'string' && corpusEntry.worldId && corpusEntry.worldId !== 'earth'
      ? corpusEntry.worldId
      : null

    const [person, settingResult, subjectPlacesRaw, workContext, bibleRelations] = await Promise.all([
      lineageService?.bookPerson ? lineageService.bookPerson(entityId).catch(() => null) : Promise.resolve(null),
      corpusService?.setting ? corpusService.setting(entity.corpusId, entity.workId).catch(() => ({ setting: null })) : Promise.resolve({ setting: null }),
      entity.kind === 'place' && atlasService?.placesForEntity
        ? atlasService.placesForEntity(entityId).catch(() => [])
        : Promise.resolve([]),
      entity.corpusId === historicalLiteratureAdapter.corpusId
        ? loadHistoricalWorkContext(entity.workId).catch(() => null)
        : (corpusEntry?.dynamic
          ? loadDynamicLocalWorkContext(entity.corpusId).catch(() => null)
          : Promise.resolve(null)),
      isBible ? loadBibleRelations().catch(() => null) : Promise.resolve(null),
    ])

    const references = [...passages.references]
    const seenAddresses = new Set(references.map((ref) => ref.address))

    // Look up places for every reference in one server pass (in-memory index lookup in AtlasService).
    const placesByAddress = new Map()
    await Promise.all(references.map(async (ref) => {
      const places = await atlasService.placesForReference(entity.corpusId, ref.address).catch(() => [])
      placesByAddress.set(ref.address, places)
    }))

    const subjectKey = extractEntityKey(entity.id)
    const namePackPlacesByKey = Array.isArray(workContext?.parsed?.namePack?.places)
      ? new Map(workContext.parsed.namePack.places.map((place) => [place.key, place]))
      : null
    const namePackPeople = Array.isArray(workContext?.parsed?.namePack?.people)
      ? workContext.parsed.namePack.people
      : null
    const namePackLookup = buildNamePackPlaceLookup(namePackPlacesByKey)
    const subjectRelationKeys = resolveSubjectRelationKeys(
      entity,
      subjectKey,
      isBible ? bibleRelations : workContext?.relationsIndex,
      namePackPeople,
    )

    // Pronoun-resolved Bible verse injection: fetch places for verses attested by bible-relations
    // where the entity is physically present via pronoun ("he"/"they") even if TIPNR didn't tag
    // the entity name in that verse (e.g. MAT.4.13, MRK.1.21, MRK.7.31, LUK.19.1, JHN.4.5).
    if (isBible && bibleRelations && entity.kind !== 'place') {
      const candidateUnits = bibleRelations
        .physicalUnitsForPerson(entity.id)
        .filter((osis) => !seenAddresses.has(osis))
      await Promise.all(candidateUnits.map(async (osis) => {
        const places = await atlasService.placesForReference(entity.corpusId, osis).catch(() => [])
        const locatedEntries = places
          .map((rawPlace) => {
            const located = toLocatedPlace(rawPlace)
            return located ? { located, profile: buildPlaceMatchProfile(located, rawPlace) } : null
          })
          .filter(Boolean)
        const unitRelations = bibleRelations
          .forPersonUnit(entity.id, osis)
          .filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && ACTIVE_RELATION_FRAMES.has(rel.frame))
        if (locatedEntries.some(({ located, profile }) => unitRelations.some((rel) => relationMatchesPlace(rel, located, { profile })))) {
          placesByAddress.set(osis, places)
          seenAddresses.add(osis)
          references.push({ address: osis, displayAddress: formatOsisDisplayAddress(osis) })
        }
      }))
    } else if (!isBible && workContext?.relationsIndex && entity.kind !== 'place') {
      // Pronoun-resolved prose unit injection: fetch places for paragraphs attested by v3
      // name-pack relations where the entity is physically present via pronoun/epithet even
      // without a literal person-name mention in that paragraph.
      const candidatePackUnits = prosePhysicalUnitsForPerson(workContext.relationsIndex, subjectRelationKeys)
      const candidates = []
      for (const packUnitKey of candidatePackUnits) {
        const address = workContext.packKeyToAddress?.get(packUnitKey)
          ?? packUnitKeyToHistoricalAddress(entity.workId, packUnitKey)
        if (!address || seenAddresses.has(address)) continue
        const unitRecord = workContext.unitsByAddress?.get(address) ?? null
        const slug = unitRecord?.book ?? bookOfAddress(entity.corpusId, address)
        const isParatext = Boolean(
          unitRecord?.paratext
          || (slug && workContext.paratextBooks?.has(slug))
          || (slug && isParatextDivision(slug)),
        )
        if (isParatext && !includeParatext) continue
        candidates.push({ packUnitKey, address, unitRecord })
      }
      await Promise.all(candidates.map(async ({ packUnitKey, address, unitRecord }) => {
        const places = await atlasService.placesForReference(entity.corpusId, address).catch(() => [])
        if (places.length === 0) return
        const locatedEntries = places
          .map((rawPlace) => {
            const located = toLocatedPlace(rawPlace, namePackLookup)
            return located ? { located, profile: buildPlaceMatchProfile(located, rawPlace, namePackLookup) } : null
          })
          .filter(Boolean)
        if (locatedEntries.length === 0) return
        const unitKeys = packUnitKey === address ? [address] : [packUnitKey, address]
        const unitRelations = getUnitRelationsForEntity(workContext.relationsIndex, entity.id, subjectKey, unitKeys, subjectRelationKeys)
          .filter((rel) => PHYSICAL_RELATION_ROLES.has(rel.role) && ACTIVE_RELATION_FRAMES.has(rel.frame))
        if (locatedEntries.some(({ located, profile }) => unitRelations.some((rel) => relationMatchesPlace(rel, located, { namePackLookup, profile })))) {
          placesByAddress.set(address, places)
          seenAddresses.add(address)
          references.push({ address, displayAddress: formatProseUnitDisplayAddress(address, unitRecord) })
        }
      }))
    }

    // Canonical reading order when the corpus adapter can sort its addresses.
    if (corpusService && typeof corpusService.compareAddresses === 'function') {
      const entry = getCorpusEntry(entity.corpusId)
      if (typeof entry?.adapter?.addressSortKey === 'function') {
        references.sort((left, right) => corpusService.compareAddresses(entity.corpusId, left.address, right.address))
      }
    } else if (isBible) {
      references.sort((left, right) => compareBibleAddresses(left.address, right.address))
    } else if (entity.corpusId === historicalLiteratureAdapter.corpusId) {
      references.sort((left, right) => compareHistoricalLiteratureAddresses(left.address, right.address, workContext?.unitOrderByAddress))
    }

    const era = computeEntityEra(person, entity.era)
    const setting = settingResult?.setting ?? null

    const eraSource = Number.isSafeInteger(era?.startYear)
      ? era
      : (Number.isSafeInteger(setting?.startYear)
        ? setting
        : (Number.isSafeInteger(workContext?.parsed?.namePack?.setting?.startYear)
          ? workContext.parsed.namePack.setting
          : null))
    const eraStartYear = Number.isSafeInteger(eraSource?.startYear) ? eraSource.startYear : null
    const eraEndYear = Number.isSafeInteger(eraSource?.endYear) ? eraSource.endYear : null
    const containmentYears = [...new Set([eraStartYear, eraEndYear, 2020].filter(Number.isSafeInteger))]
    const historicalYears = [...new Set(
      [
        eraStartYear,
        ...(eraStartYear !== null && eraEndYear !== null && eraEndYear - eraStartYear >= 4
          ? [Math.round((eraStartYear + eraEndYear) / 2)]
          : []),
        eraEndYear,
      ].filter((year) => Number.isSafeInteger(year) && year < 1900),
    )]

    const resolveSpatialRole = (rawPlace) => {
      const key = extractEntityKey(rawPlace?.id)
      const packPlace = lookupPackPlaceFor(rawPlace, key, namePackLookup)
      const rawRole = rawPlace?.spatialRole ?? packPlace?.spatialRole
      return typeof rawRole === 'string' && VALID_SPATIAL_ROLES.has(rawRole) ? rawRole : undefined
    }

    const broadPlacesByKey = new Map()
    const collectBroadHistoricalPlace = (rawPlace) => {
      const geometry = rawPlace?.geometry
      if (!geometry || (geometry.kind !== 'point' && geometry.kind !== 'approximate')) return
      const coordinates = geometry.coordinates
      if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return
      if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return
      const key = extractEntityKey(rawPlace.id)
      if (!key || broadPlacesByKey.has(key) || broadPlacesByKey.size >= MAX_HISTORICAL_POSITION_PLACES) return
      const packPlace = lookupPackPlaceFor(rawPlace, key, namePackLookup)
      const rawRole = rawPlace.spatialRole ?? packPlace?.spatialRole
      if (!BROAD_HISTORICAL_ROLES.has(rawRole)) return
      broadPlacesByKey.set(key, {
        key,
        label: rawPlace.label,
        qid: extractPlaceQid(rawPlace, packPlace),
        point: [coordinates[0], coordinates[1]],
        spatialRole: rawRole,
      })
    }
    if (historicalYears.length > 0 && !defaultWorldId) {
      for (const rawPlace of subjectPlacesRaw) collectBroadHistoricalPlace(rawPlace)
      for (const placeList of placesByAddress.values()) {
        for (const rawPlace of placeList) collectBroadHistoricalPlace(rawPlace)
      }
    }

    const loadHistoricalPositions = async () => {
      const byKey = new Map()
      if (
        historicalYears.length === 0
        || broadPlacesByKey.size === 0
        || !worldAtlasService
        || typeof worldAtlasService.historicalPlacePositions !== 'function'
      ) {
        return byKey
      }
      try {
        const response = await worldAtlasService.historicalPlacePositions({
          years: historicalYears,
          places: [...broadPlacesByKey.values()],
        })
        if (!Array.isArray(response)) return byKey
        for (const entry of response) {
          if (
            entry
            && typeof entry.key === 'string'
            && Array.isArray(entry.point)
            && entry.point.length >= 2
            && Number.isFinite(Number(entry.point[0]))
            && Number.isFinite(Number(entry.point[1]))
          ) {
            byKey.set(entry.key, [Number(entry.point[0]), Number(entry.point[1])])
          }
        }
      } catch {
        // World map is optional: gracefully degrade without historical repositioning.
      }
      return byKey
    }

    let unitsByAddress = workContext?.unitsByAddress ?? null
    let editionId = workContext?.edition?.id ?? ''
    const paratextBooks = workContext?.paratextBooks ?? new Set()
    const relationsIndex = workContext?.relationsIndex ?? null

    // For non-historical-literature corpora (Bible, Odyssey, Eddas), read only units that have located places
    // (including any injected pronoun-resolved Bible verses so KWIC excerpts work seamlessly!).
    const loadUnits = async () => {
      if (unitsByAddress || !corpusService) return
      unitsByAddress = new Map()
      const corpora = await corpusService.listCorpora().catch(() => [])
      editionId = preferredEditionIdFor(corpora, entity.corpusId, entity.workId)
      if (editionId) {
        const mappedAddresses = references
          .map((ref) => ref.address)
          .filter((address) => (placesByAddress.get(address)?.length ?? 0) > 0)
        await Promise.all(mappedAddresses.map(async (address) => {
          try {
            const passage = await corpusService.passage(entity.corpusId, [editionId], address)
            const unit = passage.editions?.[0]?.units?.[0]
            if (unit) {
              unitsByAddress.set(address, {
                address,
                book: null,
                paratext: false,
                text: unit.text ?? '',
                spans: unit.entities ?? [],
              })
            }
          } catch {
            // Unreadable unit simply scores without text.
          }
        }))
      }
    }

    const [historicalPositionsByKey] = await Promise.all([loadHistoricalPositions(), loadUnits()])

    // Clone broad country/region places with era-accurate coordinates (keeping precision:
    // 'approximate' and never mutating cached AtlasService place objects). Exact cities/towns,
    // islands, rivers, and seas remain untouched at their true geographic coordinates.
    const applyHistoricalPosition = (rawPlace) => {
      if (historicalPositionsByKey.size === 0 || !rawPlace?.geometry) return rawPlace
      const key = extractEntityKey(rawPlace.id)
      const repositioned = historicalPositionsByKey.get(key)
      if (!repositioned) return rawPlace
      const role = resolveSpatialRole(rawPlace)
      if (!BROAD_HISTORICAL_ROLES.has(role)) return rawPlace
      return {
        ...rawPlace,
        geometry: {
          ...rawPlace.geometry,
          kind: 'approximate',
          coordinates: [repositioned[0], repositioned[1]],
        },
      }
    }

    const effectiveSubjectPlacesRaw = historicalPositionsByKey.size > 0
      ? subjectPlacesRaw.map(applyHistoricalPosition)
      : subjectPlacesRaw
    const effectivePlacesByAddress = historicalPositionsByKey.size > 0
      ? new Map([...placesByAddress.entries()].map(([address, list]) => [address, list.map(applyHistoricalPosition)]))
      : placesByAddress

    const uniquePointsByKey = new Map()
    const collectContainmentPoint = (rawPlace) => {
      const coordinates = rawPlace?.geometry?.coordinates
      if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return
      if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return
      const kind = rawPlace?.geometry?.kind
      if (kind !== 'point' && kind !== 'approximate') return
      const key = pointKeyOf(coordinates)
      if (!uniquePointsByKey.has(key) && uniquePointsByKey.size < MAX_CONTAINMENT_POINTS) {
        uniquePointsByKey.set(key, [coordinates[0], coordinates[1]])
      }
    }
    for (const rawPlace of effectiveSubjectPlacesRaw) collectContainmentPoint(rawPlace)
    for (const placeList of effectivePlacesByAddress.values()) {
      for (const rawPlace of placeList) collectContainmentPoint(rawPlace)
    }

    const loadRealmsByPointKey = async () => {
      const realmsByPointKey = new Map()
      if (defaultWorldId || !worldAtlasService || typeof worldAtlasService.pointRealms !== 'function' || uniquePointsByKey.size === 0) {
        return realmsByPointKey
      }
      const pointEntries = [...uniquePointsByKey.entries()]
      const points = pointEntries.map(([, point]) => point)
      try {
        const response = await worldAtlasService.pointRealms({ years: containmentYears, points })
        if (!Array.isArray(response)) return realmsByPointKey
        for (let index = 0; index < response.length && index < pointEntries.length; index += 1) {
          const item = response[index]
          let key = pointEntries[index][0]
          let realms = null
          if (Array.isArray(item)) {
            realms = item
          } else if (item && typeof item === 'object' && Array.isArray(item.realms)) {
            if (Array.isArray(item.point) && item.point.length >= 2 && Number.isFinite(Number(item.point[0])) && Number.isFinite(Number(item.point[1]))) {
              key = pointKeyOf(item.point)
            }
            realms = item.realms
          }
          if (realms && realms.length > 0) realmsByPointKey.set(key, realms)
        }
      } catch {
        // World map is optional: gracefully degrade without polygon containment.
      }
      return realmsByPointKey
    }

    const realmsByPointKey = await loadRealmsByPointKey()
    const subjectPlaces = effectiveSubjectPlacesRaw
      .map((place) => toLocatedPlace(place, namePackPlacesByKey, realmsByPointKey, defaultWorldId))
      .filter(Boolean)

    return assembleEntityJourney({
      entity,
      era,
      setting,
      subjectPlaces,
      references,
      datedEvents: passages.datedEvents ?? [],
      placesByAddress: effectivePlacesByAddress,
      unitsByAddress: unitsByAddress ?? new Map(),
      paratextBooks,
      relationsIndex,
      bibleRelations,
      namePackPlacesByKey,
      namePackPeople,
      realmsByPointKey,
      defaultWorldId,
      editionId,
      includeParatext: Boolean(includeParatext),
    })
  }

  return {
    entityJourney,
    markResourcesDirty() {
      workCache.clear()
      bibleRelationsCache = null
    },
    markResourceDirty(resourceId) {
      if (!resourceId) {
        workCache.clear()
        bibleRelationsCache = null
        return
      }
      for (const key of [...workCache.keys()]) {
        if (key.startsWith(`${resourceId}:`)) workCache.delete(key)
      }
      if (resourceId === 'bible-evidence' || BIBLE_DEUTEROCANON_RESOURCE_IDS.includes(resourceId)) {
        bibleRelationsCache = null
      }
    },
  }
}
