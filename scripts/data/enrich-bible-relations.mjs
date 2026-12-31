#!/usr/bin/env node
// Production contextual Bible spatial-relations extractor using our benchmark-winning
// P10 (`P10-anchored-bins-nothink`) + P10v (`P10v-anchored-nothink-verify`) architecture
// on `gemma-4-31b-it` (`chat_template_kwargs: { enable_thinking: false }`).
//
// Produces a translation-independent OSIS relations pack (`format: "minnex.bible-relations/1"`)
// keyed strictly by canonical IDs (`bible:tipnr:...`, `openbible:...`, `bible:osis:BOOK.C.V`)
// with ZERO raw Bible prose stored anywhere in the output JSON.
//
// Examples:
//   node scripts/data/enrich-bible-relations.mjs --scope nt --dry-run
//   node scripts/data/enrich-bible-relations.mjs --books MRK,MAT,LUK,JHN,ACT --url http://127.0.0.1:8080/v1
//   node scripts/data/enrich-bible-relations.mjs --scope all --concurrency 2 --out reviewed-sources/bible-relations.json

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

import { LineCache } from './build-cache.mjs'
import { readTarGzipEntries } from '../../server/archive.mjs'
import { indexByOsis, parseOpenBibleAncient } from '../../server/atlas/bible-geography.mjs'
import {
  auditBibleRelationsGrounding,
  filterGroundedBibleRelations,
} from '../../server/atlas/bible-relations-grounding.mjs'
import {
  BOOK_NAME_TO_OSIS,
  bookDisplayTitle,
  buildBookOrderIndex,
  parseEdition,
} from '../../server/corpus/bible-adapter.mjs'
import { parseTipnr } from '../../server/graph/tipnr.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../../server/resource-catalog.mjs'
import { ResourceStore } from '../../server/resource-store.mjs'
import { currentStudyPaths } from '../../server/study-paths.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

// ---- 1. Constants, schemas & priority book ordering ---------------------------------------------------------

export const BIBLE_RELATIONS_FORMAT = 'minnex.bible-relations/1'
export const STRATEGY_P10 = 'P10-anchored-bins-nothink'
export const STRATEGY_P10V = 'P10v-anchored-nothink-verify'

export const DEFAULT_EDITION_ID = 'ebible-engbsb'
export const FALLBACK_EDITION_IDS = Object.freeze([
  'ebible-engbsb',
  'web-updated',
  'american-standard',
  'ebible-eng-rv',
  'ebible-enggnv',
  'ebible-eng-kjv',
])
export const DEFAULT_URL = process.env.MINNEX_LLM_URL ?? 'http://127.0.0.1:8080/v1'
export const DEFAULT_MODEL = 'gemma-4-31b-it'
export const DEFAULT_CONCURRENCY = 2
export const DEFAULT_CACHE_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'bible-relations')
export const DEFAULT_PACKS_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'packs')
export const DEFAULT_STORE_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'resource-store')
export const DEFAULT_OUT_PATH = join(root, 'reviewed-sources', 'bible-relations.json')

export const DEFAULT_WINDOW_OPTIONS = Object.freeze({
  maxTargetUnits: 8,
  maxTargetWords: 750,
  contextUnits: 4,
})
export const DEFAULT_VERIFY_BATCH_SIZE = 10
export const DEFAULT_MAX_TOKENS = 4096
export const DEFAULT_MAX_PEOPLE_PER_WINDOW = 30
export const DEFAULT_TOP_PROTAGONISTS = 3
export const DEFAULT_TIMEOUT_MS = 5 * 60_000

export const PHYSICAL_ROLES = Object.freeze(['departed-from', 'arrived-at', 'passes-through', 'located-at'])
export const KEPT_OUTPUT_ROLES = Object.freeze([...PHYSICAL_ROLES, 'origin-of'])
export const ALL_PROMPT_ROLES = Object.freeze([...KEPT_OUTPUT_ROLES, 'mentioned-with'])
export const ACTIVE_FRAMES = Object.freeze(['current', 'flashback'])
export const ALL_PROMPT_FRAMES = Object.freeze(['current', 'flashback', 'future', 'hypothetical'])
export const CONFIDENCES = Object.freeze(['high', 'medium', 'low'])

const PHYSICAL_ROLE_SET = new Set(PHYSICAL_ROLES)
const KEPT_OUTPUT_ROLE_SET = new Set(KEPT_OUTPUT_ROLES)
const ALL_PROMPT_ROLE_SET = new Set(ALL_PROMPT_ROLES)
const ACTIVE_FRAME_SET = new Set(ACTIVE_FRAMES)
const ACCEPTED_FRAME_SET = new Set([...ALL_PROMPT_FRAMES, 'dialogue'])
const CONFIDENCE_SET = new Set(CONFIDENCES)

export const FORBIDDEN_PROSE_KEYS = Object.freeze([
  'text',
  'excerpt',
  'quote',
  'snippet',
  'passage',
  'verseText',
  'ev',
  'evidence',
  'verb',
  'reason',
  'verifyReason',
  'context',
])

const TIPNR_MEMBER_MATCH = /Proper Nouns\/TIPNR.*\.txt$/
const OPENBIBLE_ANCIENT_MEMBER_MATCH = /\/data\/ancient\.jsonl$/
const OSIS_VERSE_RE = /^bible:osis:([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/
const TIPNR_PERSON_ID_RE = /^bible:tipnr:.+$/
const OPENBIBLE_PLACE_ID_RE = /^openbible:[A-Za-z0-9._-]+$/
const ISRAEL_NODE_ID = 'bible:tipnr:Israel@Gen.25.26-Rev'

// Narrative priority book ordering:
// - NT: Gospels + Acts first (MRK, MAT, LUK, JHN, ACT), then ROM..REV in canonical order (27 books).
// - OT: Historical narrative books first (GEN..EST, JON, DAN), then remaining writings/prophets (39 books).
// - ALL: NT first, then OT (66 books).
export const NT_PRIORITY_BOOKS = Object.freeze([
  'MRK', 'MAT', 'LUK', 'JHN', 'ACT',
  'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL',
  '1TH', '2TH', '1TI', '2TI', 'TIT', 'PHM',
  'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV',
])

export const OT_PRIORITY_BOOKS = Object.freeze([
  'GEN', 'EXO', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT',
  '1SA', '2SA', '1KI', '2KI', '1CH', '2CH',
  'EZR', 'NEH', 'EST', 'JON', 'DAN',
  'LEV', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG',
  'ISA', 'JER', 'LAM', 'EZK',
  'HOS', 'JOL', 'AMO', 'OBA', 'MIC', 'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL',
])

export const ALL_PRIORITY_BOOKS = Object.freeze([
  ...NT_PRIORITY_BOOKS,
  ...OT_PRIORITY_BOOKS,
])

const KNOWN_BOOK_SET = new Set(ALL_PRIORITY_BOOKS)

/**
 * Resolves `--scope nt|ot|all` or `--books <csv>` into a prioritized list of OSIS book codes.
 */
export function selectBibleBooks({ scope = 'all', books = null } = {}) {
  const rawBooks = Array.isArray(books)
    ? books
    : typeof books === 'string' && books.trim()
      ? books.split(',').map((token) => token.trim()).filter(Boolean)
      : []

  if (rawBooks.length > 0) {
    const resolved = []
    const seen = new Set()
    for (const token of rawBooks) {
      const upper = token.toUpperCase()
      const mapped = KNOWN_BOOK_SET.has(upper)
        ? upper
        : BOOK_NAME_TO_OSIS.get(token.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim())
      if (!mapped) {
        throw new Error(`Unknown Bible book "${token}". Use canonical OSIS book codes like MRK, MAT, LUK, JHN, ACT, GEN.`)
      }
      if (!seen.has(mapped)) {
        seen.add(mapped)
        resolved.push(mapped)
      }
    }
    return { scope: 'custom', books: resolved }
  }

  const normalizedScope = String(scope ?? 'all').trim().toLowerCase()
  if (normalizedScope === 'nt') return { scope: 'nt', books: [...NT_PRIORITY_BOOKS] }
  if (normalizedScope === 'ot') return { scope: 'ot', books: [...OT_PRIORITY_BOOKS] }
  if (normalizedScope === 'all') return { scope: 'all', books: [...ALL_PRIORITY_BOOKS] }
  throw new Error(`Invalid --scope "${scope}". Expected one of: nt, ot, all.`)
}

// ---- 2. Storage safety & read-only pack / evidence loading --------------------------------------------------

const PROTECTED_WRITE_ROOTS = Object.freeze([
  join(homedir(), 'Minnex'),
  join(homedir(), 'Memex'),
  join(homedir(), 'Library', 'Application Support', 'Minnex'),
  join(homedir(), 'Library', 'Application Support', 'Memex'),
  join(homedir(), 'Library', 'Application Support', 'Memex.Study'),
].map((dir) => resolve(dir)))

/** Refuses any write into live user Minnex / Memex / Study application storage. */
export function assertSafeWritableDir(targetPath, label = 'path') {
  const resolved = resolve(targetPath)
  for (const protectedRoot of PROTECTED_WRITE_ROOTS) {
    if (resolved === protectedRoot || resolved.startsWith(`${protectedRoot}${sep}`)) {
      throw new Error(`Refusing to write ${label} inside protected application storage: ${resolved}`)
    }
  }
}

/** Resolves the default read-only installed Study packs directory when present (never mutated). */
export function defaultSeedPacksDir() {
  try {
    const candidate = currentStudyPaths()?.packs
    return candidate && existsSync(candidate) ? candidate : null
  } catch {
    return null
  }
}

/**
 * Finds an installed pack version directory inside one of `searchDirs` (strictly read-only).
 * Prefers `packs.json` active folder pointers when present, else scans `<dir>/<resourceId>/<version>`.
 */
export function findInstalledPackDir(resourceId, searchDirs = []) {
  for (const rawDir of searchDirs) {
    if (!rawDir) continue
    const baseDir = resolve(rawDir)
    if (!existsSync(baseDir)) continue

    // 1. Check packs.json active folder index if present.
    const indexFile = join(baseDir, 'packs.json')
    if (existsSync(indexFile)) {
      try {
        const index = JSON.parse(readFileSync(indexFile, 'utf8'))
        const folder = index?.packs?.[resourceId]?.folder
        if (typeof folder === 'string' && folder.trim()) {
          const candidate = join(baseDir, folder)
          if (existsSync(candidate)) return candidate
        }
      } catch {
        // Ignore malformed packs.json and fall through to directory scan.
      }
    }

    // 2. Scan `<baseDir>/<resourceId>/<version>` subdirectories.
    const resourceDir = join(baseDir, resourceId)
    if (!existsSync(resourceDir)) continue
    let entries = []
    try {
      entries = readdirSync(resourceDir, { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink()))
        .map((entry) => join(resourceDir, entry.name))
        .sort()
        .reverse()
    } catch {
      entries = []
    }
    if (entries.length > 0) return entries[0]
  }
  return null
}

function findPackAssetFile(packVersionDir, { exactName = null, prefix = null, suffix = null } = {}) {
  if (!packVersionDir || !existsSync(packVersionDir)) return null
  if (exactName) {
    const exact = join(packVersionDir, exactName)
    if (existsSync(exact)) return exact
  }
  const files = readdirSync(packVersionDir).filter((name) => !name.startsWith('.'))
  const match = files.find((name) => {
    if (prefix && !name.startsWith(prefix)) return false
    if (suffix && !name.endsWith(suffix)) return false
    return true
  })
  return match ? join(packVersionDir, match) : null
}

/**
 * Creates an isolated `ResourceStore` pointed at `storeDir` and `packsDir` (never touching live Study dirs).
 */
export async function createIsolatedResourceStore({
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  fetchImplementation,
  lookupImplementation,
} = {}) {
  assertSafeWritableDir(packsDir, 'packsDir')
  assertSafeWritableDir(storeDir, 'storeDir')
  await mkdir(packsDir, { recursive: true })
  await mkdir(storeDir, { recursive: true })
  const store = new ResourceStore(storeDir, {
    packStoreRoot: packsDir,
    reviewedSourceRoot: root,
    maxConcurrentAcquisitions: 1,
    ...(fetchImplementation ? { fetchImplementation } : {}),
    ...(lookupImplementation ? { lookupImplementation } : {}),
  })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  return store
}

async function acquirePackIntoCache(resourceId, {
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  catalog = releaseResourceCatalog,
  store = null,
} = {}) {
  assertSafeWritableDir(packsDir, 'packsDir')
  assertSafeWritableDir(storeDir, 'storeDir')
  const resource = catalog === releaseResourceCatalog
    ? findResourceDefinition(resourceId)
    : catalog.find((entry) => entry.id === resourceId)
  if (!resource) {
    throw new Error(`Resource "${resourceId}" is not in releaseResourceCatalog.`)
  }
  const activeStore = store ?? await createIsolatedResourceStore({ packsDir, storeDir })
  const state = await activeStore.acquire(resource)
  if (state?.status === 'error') {
    const msg = state.failure?.message ?? 'Resource acquisition failed.'
    const cause = state.failure?.details?.cause ? ` (${state.failure.details.cause})` : ''
    throw new Error(`Failed to acquire ${resourceId}: ${msg}${cause}`)
  }
  const installed = findInstalledPackDir(resourceId, [packsDir])
  if (!installed) {
    throw new Error(`Resource ${resourceId} finished acquiring but no pack folder appeared in ${packsDir}.`)
  }
  return installed
}

/**
 * Loads STEPBible TIPNR people + OpenBible places from `bible-evidence` strictly read-only
 * (preferring `packsDir`, then read-only `seedPacksDir`, auto-fetching into `packsDir` only if missing).
 */
export async function loadBibleEvidence({
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  seedPacksDir = defaultSeedPacksDir(),
  autoFetch = true,
  catalog = releaseResourceCatalog,
  store = null,
  log = null,
} = {}) {
  let packDir = findInstalledPackDir('bible-evidence', [packsDir, seedPacksDir])
  if (!packDir) {
    if (!autoFetch) {
      throw new Error(`bible-evidence pack not found in ${[packsDir, seedPacksDir].filter(Boolean).join(' or ')} (and auto-fetch is disabled).`)
    }
    log?.('Fetching bible-evidence into isolated packs cache...')
    packDir = await acquirePackIntoCache('bible-evidence', { packsDir, storeDir, catalog, store })
  }

  const stepFile = findPackAssetFile(packDir, { prefix: 'step-bible', suffix: '.tar.gz' })
  const openBibleFile = findPackAssetFile(packDir, { prefix: 'open-bible', suffix: '.tar.gz' })
  if (!stepFile || !openBibleFile) {
    throw new Error(`Incomplete bible-evidence pack in ${packDir}: expected step-bible*.tar.gz and open-bible*.tar.gz.`)
  }

  const [stepMembers, obMembers] = await Promise.all([
    readTarGzipEntries(stepFile, (name) => TIPNR_MEMBER_MATCH.test(name)),
    readTarGzipEntries(openBibleFile, (name) => OPENBIBLE_ANCIENT_MEMBER_MATCH.test(name)),
  ])
  const tipnrBuffer = [...stepMembers.values()][0]
  const ancientBuffer = [...obMembers.values()][0]
  if (!tipnrBuffer) throw new Error(`TIPNR proper-noun file not found inside ${stepFile}.`)
  if (!ancientBuffer) throw new Error(`data/ancient.jsonl not found inside ${openBibleFile}.`)

  const tipnr = parseTipnr(tipnrBuffer.toString('utf8'))
  const openBiblePlaces = parseOpenBibleAncient(ancientBuffer)
  const tipnrIndex = buildTipnrPeopleIndex(tipnr)
  const openBibleIndex = buildOpenBibleIndex(openBiblePlaces)

  return {
    packDir,
    tipnr,
    openBiblePlaces,
    tipnrIndex,
    openBibleIndex,
  }
}

/**
 * Loads a Bible USFM edition (defaulting to modern English `ebible-engbsb`, auto-fetching into
 * isolated `packsDir` via `ResourceStore` when not yet installed, or falling back cleanly to an
 * already-installed English edition such as `ebible-enggnv` when default auto-fetch fails).
 */
export async function loadBibleEdition(editionId = DEFAULT_EDITION_ID, {
  packsDir = DEFAULT_PACKS_DIR,
  storeDir = DEFAULT_STORE_DIR,
  seedPacksDir = defaultSeedPacksDir(),
  autoFetch = true,
  explicitEdition = false,
  fallbackEditions = FALLBACK_EDITION_IDS,
  catalog = releaseResourceCatalog,
  store = null,
  log = null,
} = {}) {
  const searchDirs = [packsDir, seedPacksDir]
  const readUsfmFromDir = (id, dir) => {
    const resource = catalog.find((entry) => entry.id === id)
    const assetName = resource?.assets?.find((asset) => asset.id === 'usfm')?.name ?? null
    const zipPath = findPackAssetFile(dir, { exactName: assetName, suffix: '.zip' })
    if (!zipPath) return null
    const bytes = readFileSync(zipPath)
    const parsedBooks = parseEdition(bytes)
    if (!Array.isArray(parsedBooks) || parsedBooks.length === 0) return null
    return {
      editionId: id,
      language: resource?.language ?? 'eng',
      title: resource?.title ?? id,
      packDir: dir,
      zipPath,
      parsedBooks,
    }
  }

  // 1. Check if requested edition is already installed in packsDir or read-only seedPacksDir.
  const existingDir = findInstalledPackDir(editionId, searchDirs)
  if (existingDir) {
    const loaded = readUsfmFromDir(editionId, existingDir)
    if (loaded) return loaded
  }

  // 2. Auto-fetch requested edition into isolated packsDir via ResourceStore.
  let fetchError = null
  if (autoFetch) {
    try {
      log?.(`Fetching Bible edition ${editionId} into ${packsDir}...`)
      const fetchedDir = await acquirePackIntoCache(editionId, { packsDir, storeDir, catalog, store })
      const loaded = readUsfmFromDir(editionId, fetchedDir)
      if (loaded) return loaded
      fetchError = new Error(`Fetched ${editionId} into ${fetchedDir}, but no readable USFM zip was found.`)
    } catch (error) {
      fetchError = error
    }
  }

  // 3. When using the default edition (not an explicit user override), fall back cleanly to any installed English edition.
  if (!explicitEdition) {
    for (const candidateId of fallbackEditions) {
      if (candidateId === editionId) continue
      const candidateDir = findInstalledPackDir(candidateId, searchDirs)
      if (!candidateDir) continue
      const loaded = readUsfmFromDir(candidateId, candidateDir)
      if (loaded) {
        if (fetchError) {
          log?.(`Warning: could not fetch ${editionId} (${fetchError.message}); falling back to installed ${candidateId}.`)
        }
        return loaded
      }
    }
  }

  if (fetchError) throw fetchError
  throw new Error(`Bible edition "${editionId}" is not installed in ${searchDirs.filter(Boolean).join(' or ')} (and auto-fetch is disabled).`)
}

// ---- 3. TIPNR people & OpenBible place indices (zero hardcoded names) ---------------------------------------

function foldText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
}

export function slugifyEntity(text) {
  const slug = String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return slug || 'entity'
}

/** Strips trailing OpenBible numeric disambiguator (`"Galilee 1"` -> `"Galilee"`). */
export function stripPlaceDisambiguator(label) {
  return String(label ?? '').replace(/\s+\d+$/u, '').trim() || String(label ?? '').trim()
}

/** Parses `bible:osis:BOOK.C.V` into `{ book, chapter, verse, chapterKey, unitId }` or null. */
export function parseOsisVerse(osis) {
  const match = typeof osis === 'string' ? OSIS_VERSE_RE.exec(osis) : null
  if (!match) return null
  const book = match[1]
  const chapter = Number(match[2])
  const verse = Number(match[3])
  return {
    book,
    chapter,
    verse,
    chapterKey: `${book}.${chapter}`,
    unitId: `${book}.${chapter}.${verse}`,
  }
}

function humanizeTipnrBaseKey(tipnrId) {
  const body = String(tipnrId ?? '').replace(/^bible:tipnr:/u, '')
  const rawName = body.split('@', 1)[0] ?? body
  const spaced = rawName
    .replace(/([a-z])([A-Z])/gu, (_, a, b) => `${a} ${b.toLowerCase()}`)
    .replace(/[_]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : ''
}

function cleanTipnrDisplayLabel(node) {
  const raw = String(node?.label ?? '').trim()
  if (raw && !/^\[.*\]$/u.test(raw)) return raw
  return humanizeTipnrBaseKey(node?.id) || raw || 'Person'
}

function conciseSummaryNote(summary, maxLen = 68) {
  const clean = String(summary ?? '').replace(/\s+/gu, ' ').trim()
  if (!clean) return ''
  // Take first sentence or clause up to maxLen.
  const firstSentence = clean.split(/(?<=[.!?])\s+/u)[0] ?? clean
  if (firstSentence.length <= maxLen) return firstSentence.replace(/[.]+$/u, '')
  const cut = firstSentence.slice(0, maxLen)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\s]+$/u, '')}…`
}

function isUnsafeTipnrForm(nodeId, form) {
  const clean = String(form ?? '').trim()
  if (!clean || /^\[.*\]$/u.test(clean)) return true
  // Mirror server/graph/bible-graph.mjs: TIPNR's Deut 32:8 variant row prints "God" on Israel.
  if (nodeId === ISRAEL_NODE_ID && foldText(clean) === 'god') return true
  return false
}

/**
 * Builds fast lookup indices for TIPNR people (`node.kind === 'person'`), filtering out
 * collective `Group` and `Form (verb)` sub-records (including `(same form as previous)`
 * continuations of `Group` rows such as Judah->"Jews", Jesus->"Christian", Javan->"Greek")
 * so book-level frequency and chapter rosters reflect genuine individual person attestations
 * with ZERO hardcoded character names.
 */
export function buildTipnrPeopleIndex(tipnr) {
  const peopleById = new Map()
  const peopleByOsis = new Map()
  const chapterPeopleCounts = new Map() // "MRK.1" -> Map<personId, verseCount>
  const chapterPeopleVerses = new Map() // "MRK.1" -> Map<personId, number[]>
  const bookCountsByBook = new Map()    // "MRK"   -> Map<personId, verseCount>

  const attestationsByNodeId = tipnr?.nameAttestationsByNodeId instanceof Map
    ? tipnr.nameAttestationsByNodeId
    : new Map()
  const nameFormsByNodeId = tipnr?.nameFormsByNodeId instanceof Map
    ? tipnr.nameFormsByNodeId
    : new Map()

  for (const node of tipnr?.nodes ?? []) {
    if (!node || node.kind !== 'person' || typeof node.id !== 'string') continue

    const label = cleanTipnrDisplayLabel(node)
    const isUnnamed = /^\[.*\]$/u.test(String(node.label ?? '').trim())
    const attestations = attestationsByNodeId.get(node.id)

    const osisSet = new Set()
    const forms = []
    const seenForms = new Set()
    const addForm = (form) => {
      const trimmed = String(form ?? '').trim()
      if (!trimmed || isUnsafeTipnrForm(node.id, trimmed)) return
      const key = foldText(trimmed)
      if (!key || seenForms.has(key)) return
      seenForms.add(key)
      forms.push(trimmed)
    }

    if (Array.isArray(attestations) && attestations.length > 0) {
      let effectiveSig = ''
      for (const att of attestations) {
        if (att.significance !== '(same form as previous)') {
          effectiveSig = att.significance ?? ''
        }
        // Exclude collective demonym/people-group and verbal sub-records from individual person rosters.
        if (effectiveSig === 'Group' || effectiveSig === 'Form (verb)') continue
        addForm(att.form)
        for (const ref of att.corpusRefs ?? []) {
          if (typeof ref?.start === 'string' && OSIS_VERSE_RE.test(ref.start)) {
            osisSet.add(ref.start)
          }
        }
      }
    } else {
      // Fallback for synthetic/minimal test graphs without sub-record attestations.
      addForm(label)
      for (const form of nameFormsByNodeId.get(node.id) ?? []) addForm(form)
      for (const ref of node.corpusRefs ?? []) {
        if (typeof ref?.start === 'string' && OSIS_VERSE_RE.test(ref.start)) {
          osisSet.add(ref.start)
        }
      }
    }

    if (!isUnnamed) addForm(label)
    const aliases = forms.filter((form) => foldText(form) !== foldText(label))

    const record = {
      id: node.id,
      label,
      aliases,
      forms,
      summary: typeof node.summary === 'string' ? node.summary : '',
      isUnnamed,
      totalRefs: osisSet.size,
      osisSet,
    }
    peopleById.set(node.id, record)

    for (const osis of osisSet) {
      const parsed = parseOsisVerse(osis)
      if (!parsed) continue

      let verseBucket = peopleByOsis.get(osis)
      if (!verseBucket) {
        verseBucket = []
        peopleByOsis.set(osis, verseBucket)
      }
      verseBucket.push(record)

      let chCounts = chapterPeopleCounts.get(parsed.chapterKey)
      if (!chCounts) {
        chCounts = new Map()
        chapterPeopleCounts.set(parsed.chapterKey, chCounts)
      }
      chCounts.set(node.id, (chCounts.get(node.id) ?? 0) + 1)

      let chVerses = chapterPeopleVerses.get(parsed.chapterKey)
      if (!chVerses) {
        chVerses = new Map()
        chapterPeopleVerses.set(parsed.chapterKey, chVerses)
      }
      let vList = chVerses.get(node.id)
      if (!vList) {
        vList = []
        chVerses.set(node.id, vList)
      }
      vList.push(parsed.verse)

      let bkCounts = bookCountsByBook.get(parsed.book)
      if (!bkCounts) {
        bkCounts = new Map()
        bookCountsByBook.set(parsed.book, bkCounts)
      }
      bkCounts.set(node.id, (bkCounts.get(node.id) ?? 0) + 1)
    }
  }

  // Sort book-level frequencies descending (purely data-driven protagonist ranking).
  const bookPeopleFrequency = new Map()
  for (const [bookCode, countsMap] of bookCountsByBook) {
    const ranked = [...countsMap.entries()]
      .map(([id, count]) => ({ id, count, person: peopleById.get(id) }))
      .filter((entry) => entry.person && !entry.person.isUnnamed)
      .sort((a, b) => b.count - a.count || b.person.totalRefs - a.person.totalRefs || a.id.localeCompare(b.id))
    bookPeopleFrequency.set(bookCode, ranked)
  }

  return {
    peopleById,
    peopleByOsis,
    chapterPeopleCounts,
    chapterPeopleVerses,
    bookCountsByBook,
    bookPeopleFrequency,
    topBookProtagonists(bookCode, limit = DEFAULT_TOP_PROTAGONISTS) {
      const ranked = bookPeopleFrequency.get(bookCode) ?? []
      return ranked.slice(0, Math.max(0, limit)).map((entry) => entry.person)
    },
  }
}

/**
 * Builds fast lookup indices for OpenBible places, deduplicated per canonical OSIS verse address.
 */
export function buildOpenBibleIndex(openBiblePlaces) {
  const placesById = new Map()
  const placesByOsis = new Map()
  const placeIdSetByOsis = new Map()

  const rawByOsis = indexByOsis(openBiblePlaces ?? [])
  for (const place of openBiblePlaces ?? []) {
    if (!place?.id) continue
    placesById.set(place.id, place)
  }

  for (const [osis, places] of rawByOsis) {
    const deduped = []
    const idSet = new Set()
    for (const place of places) {
      if (!place?.id || idSet.has(place.id)) continue
      idSet.add(place.id)
      deduped.push(place)
    }
    if (deduped.length > 0) {
      placesByOsis.set(osis, deduped)
      placeIdSetByOsis.set(osis, idSet)
    }
  }

  return {
    placesById,
    placesByOsis,
    placeIdSetByOsis,
    attests(osis, placeId) {
      return placeIdSetByOsis.get(osis)?.has(placeId) ?? false
    },
  }
}

// ---- 4. Context + Target windowing, OpenBible anchoring & 1:1 readable slug rosters -------------------------

function countWords(text) {
  const trimmed = String(text ?? '').trim()
  return trimmed ? trimmed.split(/\s+/u).length : 0
}

/** Extracts the chapter/book prefix before the last `.` or `/` in a unit ID (`MRK.1.9` -> `MRK.1`). */
export function unitChapterPrefix(unitId) {
  const id = String(unitId ?? '').trim()
  const lastSep = Math.max(id.lastIndexOf('.'), id.lastIndexOf('/'))
  return lastSep > 0 ? id.slice(0, lastSep) : ''
}

/**
 * Splits ordered chapter units into non-overlapping target chunks bounded by `maxTargetUnits` (8)
 * and `maxTargetWords` (750), attaching up to `contextUnits` (4) immediately preceding verses from
 * the same chapter as read-only CONTEXT.
 */
export function buildContextTargetWindows(
  units,
  {
    maxTargetUnits = DEFAULT_WINDOW_OPTIONS.maxTargetUnits,
    maxTargetWords = DEFAULT_WINDOW_OPTIONS.maxTargetWords,
    contextUnits = DEFAULT_WINDOW_OPTIONS.contextUnits,
  } = {},
) {
  const list = Array.isArray(units) ? units : []
  if (list.length === 0) return []

  const maxUnits = Math.max(1, Math.floor(Number(maxTargetUnits) || DEFAULT_WINDOW_OPTIONS.maxTargetUnits))
  const maxWords = Math.max(1, Math.floor(Number(maxTargetWords) || DEFAULT_WINDOW_OPTIONS.maxTargetWords))
  const ctxLimit = contextUnits === undefined || contextUnits === null
    ? DEFAULT_WINDOW_OPTIONS.contextUnits
    : Math.max(0, Math.floor(Number(contextUnits) || 0))

  const windows = []
  let runStart = 0

  while (runStart < list.length) {
    const prefix = unitChapterPrefix(list[runStart]?.id)
    let runEnd = runStart + 1
    while (runEnd < list.length && unitChapterPrefix(list[runEnd]?.id) === prefix) {
      runEnd += 1
    }

    let cursor = runStart
    while (cursor < runEnd) {
      const chunkStart = cursor
      const targetUnits = []
      let targetWordCount = 0

      while (cursor < runEnd) {
        const words = countWords(list[cursor]?.text)
        if (targetUnits.length > 0 && (targetUnits.length >= maxUnits || targetWordCount + words > maxWords)) {
          break
        }
        targetUnits.push(list[cursor])
        targetWordCount += words
        cursor += 1
      }

      const ctxStart = Math.max(runStart, chunkStart - ctxLimit)
      const ctxSlice = ctxLimit > 0 ? list.slice(ctxStart, chunkStart) : []

      windows.push({
        windowIndex: windows.length,
        chapterPrefix: prefix,
        startIndex: chunkStart,
        endIndex: cursor,
        contextUnits: ctxSlice,
        targetUnits,
        targetWordCount,
        targetUnitIds: new Set(targetUnits.map((u) => u.id)),
      })
    }

    runStart = runEnd
  }

  return windows
}

function normalizeEarlyModernText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘`]/gu, "'")
    .replace(/(?<![\p{L}\p{N}])hierusalem/gu, 'ierusalem')
    .replace(/j/gu, 'i')
    .replace(/v/gu, 'u')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function findEarliestFormPosition(normalizedText, forms) {
  let best = Infinity
  for (const rawForm of forms) {
    const normForm = normalizeEarlyModernText(rawForm).replace(/\s+/gu, ' ').trim()
    if (!normForm) continue
    const pattern = escapeRegExp(normForm).replace(/[\s-]+/gu, '[\\s-]+')
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?:'s|s)?(?![\\p{L}\\p{N}])`, 'u')
    const match = re.exec(normalizedText)
    if (match && match.index < best) best = match.index
  }
  return best
}

const GEO_PREFIX_RE = /^(?:sea|lake|mount|mt|river|brook|valley|plain|wilderness|desert|island|isle|region|land|city|town|hill|pool|gate|port|harbor|harbour|cape|gulf|bay)\s+/iu

function isPlausiblePlaceAlias(displayLabel, alias) {
  if (GEO_PREFIX_RE.test(alias)) return true
  const baseLetters = foldText(displayLabel).replace(/[^a-z]+/gu, '')
  const aliasLetters = foldText(alias).replace(/[^a-z]+/gu, '')
  if (baseLetters.length < 3 || aliasLetters.length < 3) return false
  // Share a 4-char (or 3-char for short names) contiguous root stem (e.g. Phoenicia/Syrophoenician, Bethlehem/Beth-lehem).
  const stemLen = Math.min(4, baseLetters.length, aliasLetters.length)
  for (let i = 0; i <= baseLetters.length - stemLen; i += 1) {
    if (aliasLetters.includes(baseLetters.slice(i, i + stemLen))) return true
  }
  return false
}

/**
 * Allocates 1:1 readable short slugs (`galilee`, `jordan`, `nazareth`, or `bethlehem-1`/`bethlehem-2`
 * on collision) for a window's OpenBible places, choosing clean display labels and text-relevant
 * non-colliding aliases.
 */
export function allocatePlaceSlugs(places, windowText = '') {
  const uniquePlaces = [...new Map((places ?? []).map((p) => [p.id, p])).values()]
  const strippedCounts = new Map()
  for (const place of uniquePlaces) {
    const stripped = foldText(stripPlaceDisambiguator(place.label))
    strippedCounts.set(stripped, (strippedCounts.get(stripped) ?? 0) + 1)
  }

  const allDisplayFolded = new Set(
    uniquePlaces.map((p) => foldText(stripPlaceDisambiguator(p.label))),
  )
  const normWindowText = normalizeEarlyModernText(windowText)

  const usedSlugs = new Set()
  const entries = []
  const slugToId = new Map()
  const idToSlug = new Map()

  for (const place of uniquePlaces) {
    const stripped = stripPlaceDisambiguator(place.label)
    const collides = (strippedCounts.get(foldText(stripped)) ?? 0) > 1
    const displayLabel = collides ? place.label : stripped
    const baseSlug = slugifyEntity(displayLabel)

    let slug = baseSlug
    let suffix = 2
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`
      suffix += 1
    }
    usedSlugs.add(slug)
    slugToId.set(slug, place.id)
    idToSlug.set(place.id, slug)

    // Keep aliases that are distinct from displayLabel, do not collide with another place's
    // display label in this window, are plausible geographical variants, and appear in the window text.
    const candidateForms = [...new Set((place.nameForms ?? []).map((f) => String(f ?? '').trim()).filter(Boolean))]
      .filter((form) => {
        const folded = foldText(form)
        if (!folded || folded === foldText(displayLabel) || folded === foldText(place.label)) return false
        if (allDisplayFolded.has(folded)) return false
        if (form.length > 36) return false
        return isPlausiblePlaceAlias(displayLabel, form)
      })

    const matchedInWindow = candidateForms.filter(
      (form) => findEarliestFormPosition(normWindowText, [form]) < Infinity,
    )
    const aliases = (matchedInWindow.length > 0 ? matchedInWindow : []).slice(0, 4)

    entries.push({
      id: slug,
      canonicalId: place.id,
      label: displayLabel,
      rawLabel: place.label,
      aliases,
    })
  }

  return { entries, slugToId, idToSlug }
}

/**
 * Selects up to `maxPeoplePerWindow` (default 30) TIPNR people for a window in strict priority order:
 *   1. People attested in `window.targetUnits`
 *   2. People attested in `window.contextUnits`
 *   3. Top `topProtagonists` (default 3) book-level narrative protagonists (purely frequency-driven)
 *   4. Remaining people attested elsewhere in the same chapter (nearest verse first)
 */
export function selectWindowPeople({
  bookCode,
  chapterKey,
  window,
  tipnrIndex,
  maxPeoplePerWindow = DEFAULT_MAX_PEOPLE_PER_WINDOW,
  topProtagonists = DEFAULT_TOP_PROTAGONISTS,
}) {
  const cap = Math.max(1, Math.floor(Number(maxPeoplePerWindow) || DEFAULT_MAX_PEOPLE_PER_WINDOW))
  const chCounts = tipnrIndex.chapterPeopleCounts.get(chapterKey) ?? new Map()
  const chVerses = tipnrIndex.chapterPeopleVerses.get(chapterKey) ?? new Map()
  const bkCounts = tipnrIndex.bookCountsByBook.get(bookCode) ?? new Map()

  const targetCounts = new Map()
  for (const unit of window.targetUnits) {
    for (const person of tipnrIndex.peopleByOsis.get(unit.osis) ?? []) {
      targetCounts.set(person.id, (targetCounts.get(person.id) ?? 0) + 1)
    }
  }

  const contextCounts = new Map()
  for (const unit of window.contextUnits) {
    for (const person of tipnrIndex.peopleByOsis.get(unit.osis) ?? []) {
      contextCounts.set(person.id, (contextCounts.get(person.id) ?? 0) + 1)
    }
  }

  const protagonists = tipnrIndex.topBookProtagonists(bookCode, topProtagonists)
  const targetVerseStart = window.targetUnits[0]?.verse ?? 1
  const targetVerseEnd = window.targetUnits[window.targetUnits.length - 1]?.verse ?? targetVerseStart

  const distanceToWindow = (personId) => {
    const verses = chVerses.get(personId)
    if (!verses || verses.length === 0) return Infinity
    let minDist = Infinity
    for (const v of verses) {
      const d = v < targetVerseStart ? targetVerseStart - v : v > targetVerseEnd ? v - targetVerseEnd : 0
      if (d < minDist) minDist = d
    }
    return minDist
  }

  const selected = []
  const seen = new Set()
  const addPerson = (person) => {
    if (!person || seen.has(person.id) || selected.length >= cap) return
    seen.add(person.id)
    selected.push(person)
  }

  // Tier 1: attested in target units (named before unnamed, then higher target/book count).
  const tier1 = [...targetCounts.keys()]
    .map((id) => tipnrIndex.peopleById.get(id))
    .filter(Boolean)
    .sort((a, b) =>
      Number(a.isUnnamed) - Number(b.isUnnamed)
      || (targetCounts.get(b.id) ?? 0) - (targetCounts.get(a.id) ?? 0)
      || (bkCounts.get(b.id) ?? 0) - (bkCounts.get(a.id) ?? 0)
      || a.id.localeCompare(b.id),
    )
  for (const p of tier1) addPerson(p)

  // Tier 2: attested in context units.
  const tier2 = [...contextCounts.keys()]
    .filter((id) => !seen.has(id))
    .map((id) => tipnrIndex.peopleById.get(id))
    .filter(Boolean)
    .sort((a, b) =>
      Number(a.isUnnamed) - Number(b.isUnnamed)
      || (contextCounts.get(b.id) ?? 0) - (contextCounts.get(a.id) ?? 0)
      || (bkCounts.get(b.id) ?? 0) - (bkCounts.get(a.id) ?? 0)
      || a.id.localeCompare(b.id),
    )
  for (const p of tier2) addPerson(p)

  // Tier 3: top book-level protagonists (frequency-driven, zero hardcoding).
  for (const p of protagonists) addPerson(p)

  // Tier 4: remaining people attested elsewhere in the same chapter (nearest verse first).
  const tier4 = [...chCounts.keys()]
    .filter((id) => !seen.has(id))
    .map((id) => tipnrIndex.peopleById.get(id))
    .filter(Boolean)
    .sort((a, b) =>
      Number(a.isUnnamed) - Number(b.isUnnamed)
      || distanceToWindow(a.id) - distanceToWindow(b.id)
      || (chCounts.get(b.id) ?? 0) - (chCounts.get(a.id) ?? 0)
      || (bkCounts.get(b.id) ?? 0) - (bkCounts.get(a.id) ?? 0)
      || a.id.localeCompare(b.id),
    )
  for (const p of tier4) addPerson(p)

  return selected
}

/**
 * Allocates 1:1 readable short slugs for a window's TIPNR people (`jesus`, `peter`, or
 * `john-1`/`john-2` when two distinct TIPNR people share the same display label in the window,
 * automatically appending concise TIPNR summary disambiguators on collisions).
 */
export function allocatePersonSlugs(people) {
  const uniquePeople = [...new Map((people ?? []).map((p) => [p.id, p])).values()]
  const labelCounts = new Map()
  for (const person of uniquePeople) {
    const key = foldText(person.label)
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1)
  }

  // Count alias occurrences across distinct people to drop ambiguous aliases.
  const aliasOwners = new Map()
  for (const person of uniquePeople) {
    const allForms = new Set([person.label, ...(person.aliases ?? [])].map(foldText).filter(Boolean))
    for (const f of allForms) {
      aliasOwners.set(f, (aliasOwners.get(f) ?? 0) + 1)
    }
  }

  const usedSlugs = new Set()
  const entries = []
  const slugToId = new Map()
  const idToSlug = new Map()

  for (const person of uniquePeople) {
    const collides = (labelCounts.get(foldText(person.label)) ?? 0) > 1
    const baseSlug = slugifyEntity(person.label)
    let slug = collides ? `${baseSlug}-1` : baseSlug
    let suffix = collides ? 2 : 2
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`
      suffix += 1
    }
    usedSlugs.add(slug)
    slugToId.set(slug, person.id)
    idToSlug.set(person.id, slug)

    const note = (collides || person.isUnnamed) ? conciseSummaryNote(person.summary) : ''
    const displayLabel = note ? `${person.label} — ${note}` : person.label
    const safeAliases = (person.aliases ?? [])
      .filter((alias) => {
        const f = foldText(alias)
        return f && f !== foldText(person.label) && (aliasOwners.get(f) ?? 0) <= 1
      })
      .slice(0, 5)

    entries.push({
      id: slug,
      canonicalId: person.id,
      label: displayLabel,
      shortLabel: person.label,
      aliases: safeAliases,
      ambiguousLabel: collides,
    })
  }

  return { entries, slugToId, idToSlug }
}

/** Orders OpenBible place slugs attested at one verse by earliest surface match in the verse text. */
export function orderVersePlaceSlugs(verseText, places, placeEntriesById) {
  const normText = normalizeEarlyModernText(verseText)
  const ranked = places.map((place, idx) => {
    const entry = placeEntriesById.get(place.id)
    const forms = [
      entry?.label,
      stripPlaceDisambiguator(place.label),
      place.label,
      ...(entry?.aliases ?? []),
      ...(place.nameForms ?? []).slice(0, 8),
    ].filter(Boolean)
    const pos = findEarliestFormPosition(normText, forms)
    return { slug: entry.id, label: entry.label, pos, idx }
  })
  ranked.sort((a, b) => a.pos - b.pos || a.label.localeCompare(b.label) || a.idx - b.idx)
  return ranked.map((item) => item.slug)
}

/**
 * Builds all chapter-scoped `[CONTEXT]` + `[TARGET]` micro-windows for a single Bible chapter,
 * skipping windows where ZERO target verses have any OpenBible place.
 */
export function buildChapterWindows(book, chapter, {
  tipnrIndex,
  openBibleIndex,
  maxTargetUnits = DEFAULT_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_WINDOW_OPTIONS.contextUnits,
  maxPeoplePerWindow = DEFAULT_MAX_PEOPLE_PER_WINDOW,
  topProtagonists = DEFAULT_TOP_PROTAGONISTS,
} = {}) {
  const bookCode = book.book
  const chapterNumber = chapter.chapter
  const chapterKey = `${bookCode}.${chapterNumber}`

  const chapterUnits = (chapter.verses ?? []).map((verse) => {
    const osis = `bible:osis:${bookCode}.${chapterNumber}.${verse.verse}`
    return {
      id: `${bookCode}.${chapterNumber}.${verse.verse}`,
      osis,
      book: bookCode,
      chapter: chapterNumber,
      verse: verse.verse,
      text: String(verse.text ?? '').replace(/\s+/gu, ' ').trim(),
    }
  })

  const allWindows = buildContextTargetWindows(chapterUnits, {
    maxTargetUnits,
    maxTargetWords,
    contextUnits,
  })

  const activeWindows = []
  let skippedWindows = 0
  let placeBearingVerses = 0

  for (const unit of chapterUnits) {
    if ((openBibleIndex.placesByOsis.get(unit.osis)?.length ?? 0) > 0) {
      placeBearingVerses += 1
    }
  }

  for (const win of allWindows) {
    // Collect all OpenBible places attested in targetUnits.
    const targetPlaces = []
    const seenPlaceIds = new Set()
    for (const unit of win.targetUnits) {
      for (const place of openBibleIndex.placesByOsis.get(unit.osis) ?? []) {
        if (!seenPlaceIds.has(place.id)) {
          seenPlaceIds.add(place.id)
          targetPlaces.push(place)
        }
      }
    }

    // Skip windows with ZERO OpenBible places in targetUnits!
    if (targetPlaces.length === 0) {
      skippedWindows += 1
      continue
    }

    const selectedPeople = selectWindowPeople({
      bookCode,
      chapterKey,
      window: win,
      tipnrIndex,
      maxPeoplePerWindow,
      topProtagonists,
    })

    if (selectedPeople.length === 0) {
      skippedWindows += 1
      continue
    }

    const windowText = win.targetUnits.map((u) => u.text).join('\n')
    const placesRoster = allocatePlaceSlugs(targetPlaces, windowText)
    const peopleRoster = allocatePersonSlugs(selectedPeople)
    const placeEntriesById = new Map(placesRoster.entries.map((entry) => [entry.canonicalId, entry]))

    const anchoredPlaceSlugsByUnit = new Map()
    for (const unit of win.targetUnits) {
      const versePlaces = openBibleIndex.placesByOsis.get(unit.osis) ?? []
      if (versePlaces.length > 0) {
        anchoredPlaceSlugsByUnit.set(unit.id, orderVersePlaceSlugs(unit.text, versePlaces, placeEntriesById))
      } else {
        anchoredPlaceSlugsByUnit.set(unit.id, [])
      }
    }

    activeWindows.push({
      ...win,
      bookCode,
      chapterNumber,
      chapterKey,
      windowKey: `${chapterKey}#w${win.windowIndex}`,
      peopleRoster,
      placesRoster,
      anchoredPlaceSlugsByUnit,
    })
  }

  return {
    bookCode,
    chapterNumber,
    chapterKey,
    chapterUnits,
    totalWindows: allWindows.length,
    activeWindows,
    skippedWindows,
    totalVerses: chapterUnits.length,
    placeBearingVerses,
  }
}

// ---- 5. Exact P10 & P10v prompts (verbatim winning benchmark architecture) ----------------------------------

const ROUND3_RULES = [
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
const P10_FEW_SHOT_EXAMPLES = [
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

function formatCompactRoster(title, entries) {
  const lines = [`${title} (exact id):`]
  for (const entry of entries ?? []) {
    const aliases = [...new Set((entry.aliases ?? []).map((a) => String(a ?? '').trim()).filter((a) => a && a !== entry.label))]
    const suffix = aliases.length > 0 ? ` (${aliases.join(', ')})` : ''
    lines.push(`${entry.id}: ${entry.label}${suffix}`)
  }
  return lines.join('\n')
}

function formatContextLines(units) {
  const lines = ['CONTEXT (read-only — use ONLY to resolve pronouns like he/she/they/we and track who stayed behind; DO NOT emit events for these units):']
  for (const unit of units) {
    lines.push(`[${unit.id}] ${String(unit.text ?? '').replace(/\s+/gu, ' ').trim()}`)
  }
  return lines.join('\n')
}

function formatAnchoredTargetLines(targetUnits, anchoredPlaceSlugsByUnit) {
  const lines = ['TARGET UNITS (emit ONLY for units annotated `[unitId | places: ...]`; skip `[unitId | no places]`):']
  for (const unit of targetUnits) {
    const slugs = anchoredPlaceSlugsByUnit.get(unit.id) ?? []
    const tag = slugs.length > 0 ? `places: ${slugs.join(', ')}` : 'no places'
    const cleanText = String(unit.text ?? '').replace(/\s+/gu, ' ').trim()
    lines.push(`[${unit.id} | ${tag}] ${cleanText}`)
  }
  return lines.join('\n')
}

/** Builds the Pass 1 `P10-anchored-bins-nothink` prompt for one Bible chapter micro-window. */
export function buildP10BiblePrompt({
  bookTitle,
  chapterNumber,
  editionId = DEFAULT_EDITION_ID,
  language = 'eng',
  window,
}) {
  const header = `Work/Scene: Bible — ${bookTitle} ${chapterNumber} (${editionId}) | Language: ${language} | Genre: bible`
  const sections = [
    'Classify person–place relationships for every place-anchored target unit `[unitId | places: ...]` in TARGET UNITS.',
    '',
    ROUND3_RULES,
    '',
    P10_FEW_SHOT_EXAMPLES,
    '',
    'Output JSON only (return {"r":[]} if no person in PEOPLE relates to any anchored place):',
    '{"r":[{"u":"unitId","p":"personId","l":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","f":"current|flashback|future|hypothetical","s":1}]}',
    '',
    header,
    '',
    formatCompactRoster('PEOPLE', window.peopleRoster.entries),
    '',
    formatCompactRoster('PLACES', window.placesRoster.entries),
  ]

  if (window.contextUnits.length > 0) {
    sections.push('')
    sections.push(formatContextLines(window.contextUnits))
  }

  sections.push('')
  sections.push(formatAnchoredTargetLines(window.targetUnits, window.anchoredPlaceSlugsByUnit))

  return sections.join('\n')
}

/**
 * Returns up to `windowLen` (default 4) surrounding verses from the SAME continuous chapter around
 * `unitIndex` (2 preceding + target + 1 following when available).
 */
export function surroundingSamePrefixUnits(units, unitIndex, windowLen = 4) {
  if (!Array.isArray(units) || units.length === 0 || unitIndex < 0 || unitIndex >= units.length) return []
  const prefix = unitChapterPrefix(units[unitIndex]?.id)
  let runStart = unitIndex
  while (runStart > 0 && unitChapterPrefix(units[runStart - 1]?.id) === prefix) runStart -= 1
  let runEnd = unitIndex + 1
  while (runEnd < units.length && unitChapterPrefix(units[runEnd]?.id) === prefix) runEnd += 1

  const runLen = runEnd - runStart
  if (runLen <= windowLen) return units.slice(runStart, runEnd)

  const beforeIdeal = Math.max(1, windowLen - 2)
  let start = unitIndex - beforeIdeal
  if (start < runStart) start = runStart
  if (start + windowLen > runEnd) start = runEnd - windowLen
  return units.slice(start, start + windowLen)
}

/** Builds the Pass 2 `P10v` batched physical-claim verifier prompt (4 surrounding verses + `>>>`). */
export function buildP10vBibleVerifyPrompt({
  bookTitle,
  editionId = DEFAULT_EDITION_ID,
  language = 'eng',
  claimsBatch,
  chapterUnitsByKey,
  tipnrIndex,
  openBibleIndex,
}) {
  const lines = [
    'Audit each candidate physical person–place claim against its 4-unit surrounding context (target unit marked ">>>").',
    `Work/Scene: Bible — ${bookTitle} (${editionId}) | Language: ${language} | Genre: bible`,
    '',
    'Audit EVERY item against these 3 strict criteria:',
    '1. Grammatical subject & attrition: Is <person> truly the grammatical actor physically at or moving with respect to <place> in the ">>>" unit — or does <place> belong to another person, a relative clause ("citizens who dwelt in X"), a different clause\'s subject, or someone who stayed behind / parted ways in an earlier unit? If NOT physically present/moving, set keep: false and role: "mentioned-with".',
    '2. Actual presence/travel vs non-presence trap: Is this real present or flashback physical travel/presence — or is it a future plan/order/dream/prophecy (keep: false, frame: "future"), a hypothetical/conditional/negated/failed arrival (keep: false, frame: "hypothetical" or role: "mentioned-with"), an epistle/letter greeting or dialogue hearsay/comparison (keep: false, role: "mentioned-with"), or an origin epithet/title ("X of Y", "King of Y") without physical presence there (keep: false, role: "origin-of")?',
    '3. Exact role, frame & order: If keep: true, verify whether "role" (departed-from | arrived-at | passes-through | located-at) and "frame" ("current" for the main storyline/memoir even in past tense, vs "flashback" ONLY for an embedded recollection/backstory of an earlier journey told from another scene or time) are exact, and preserve "seq" unless the chronological within-unit order is clearly wrong.',
    '',
    'Answer with JSON only:',
    '{"verdicts":[{"id":0,"keep":true,"role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1,"reason":"brief reason"}]}',
    '',
    'Claims to audit:',
  ]

  for (const [idx, claim] of claimsBatch.entries()) {
    const parsedOsis = parseOsisVerse(claim.osis)
    const chKey = parsedOsis?.chapterKey ?? ''
    const unitId = parsedOsis?.unitId ?? claim.osis
    const chUnits = chapterUnitsByKey.get(chKey) ?? []
    const uIdx = chUnits.findIndex((u) => u.osis === claim.osis)
    const ctx = surroundingSamePrefixUnits(chUnits, uIdx, 4)

    const personRec = tipnrIndex.peopleById.get(claim.person)
    const personSlug = claim.personSlug ?? slugifyEntity(personRec?.label ?? claim.person)
    const personName = claim.personDisplay ?? personRec?.label ?? claim.person
    const personAliases = (personRec?.aliases ?? []).slice(0, 5)
    const personDesc = personAliases.length > 0 ? `${personName}; aliases: ${personAliases.join(', ')}` : personName

    const placeRec = openBibleIndex.placesById.get(claim.place)
    const placeSlug = claim.placeSlug ?? slugifyEntity(stripPlaceDisambiguator(placeRec?.label ?? claim.place))
    const placeName = stripPlaceDisambiguator(placeRec?.label ?? claim.place)

    lines.push(`--- Item ${idx} ---`)
    lines.push(`Claim: person=${personSlug} (${personDesc}) | place=${placeSlug} (${placeName}) | unit=${unitId} | proposed role=${claim.role}, frame=${claim.frame}, seq=${claim.seq}`)
    lines.push('Context:')
    for (const u of ctx) {
      const marker = u.osis === claim.osis ? '>>> ' : '    '
      lines.push(`${marker}[${u.id}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`)
    }
  }

  return lines.join('\n')
}

// ---- 6. JSON extraction, entity resolvers, normalization & deduplication ------------------------------------

export function stripThinkBlocks(text) {
  const raw = String(text ?? '')
  const thoughts = []
  const cleaned = raw.replace(/<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/giu, (_full, inner) => {
    thoughts.push(inner.trim())
    return ''
  })
  return { cleaned: cleaned.trim(), inlineReasoning: thoughts.join('\n').trim() }
}

export function extractJsonPayload(reply) {
  const { cleaned } = stripThinkBlocks(reply)
  if (!cleaned) return { parsed: null, strict: false, error: 'empty reply' }

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim()

  try {
    const parsed = JSON.parse(unfenced)
    if (parsed && typeof parsed === 'object') return { parsed, strict: true, error: null }
    return { parsed: null, strict: false, error: 'JSON root is not an object/array' }
  } catch (directError) {
    const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/iu.exec(cleaned)
    if (fenceMatch) {
      try {
        const parsed = JSON.parse(fenceMatch[1].trim())
        if (parsed && typeof parsed === 'object') return { parsed, strict: false, error: null }
      } catch { /* fall through */ }
    }
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
        if (parsed && typeof parsed === 'object') return { parsed, strict: false, error: null }
      } catch { /* fall through */ }
    }
    return { parsed: null, strict: false, error: directError.message }
  }
}

export function normalizeRole(raw) {
  const token = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/gu, '-')
  if (ALL_PROMPT_ROLE_SET.has(token)) return token
  if (token === 'passed-through' || token === 'pass-through') return 'passes-through'
  if (token === 'depart-from') return 'departed-from'
  if (token === 'arrive-at') return 'arrived-at'
  return null
}

export function normalizeFrame(raw, { defaultFrame = 'current' } = {}) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return defaultFrame
  const token = String(raw).trim().toLowerCase()
  if (ACCEPTED_FRAME_SET.has(token)) return token
  if (token === 'past' || token === 'recollection' || token === 'retrospective') return 'flashback'
  if (token === 'present' || token === 'narrative' || token === 'actual') return 'current'
  if (token === 'plan' || token === 'planned' || token === 'prophecy' || token === 'command') return 'future'
  if (token === 'conditional' || token === 'counterfactual' || token === 'negated' || token === 'unreal') return 'hypothetical'
  return null
}

export function normalizeConfidence(raw, fallback = 'medium') {
  const token = String(raw ?? '').trim().toLowerCase()
  return CONFIDENCE_SET.has(token) ? token : fallback
}

function stripLeadingArticle(folded) {
  return folded.replace(/^(?:the|a|an)\s+/u, '').trim()
}

function buildCanonicalEntityResolver(entries, { allowStripArticle = false } = {}) {
  const exactMap = new Map()
  const foldedMap = new Map()
  const aliasMap = new Map()
  const ambiguousAliases = new Set()

  const registerAlias = (rawKey, canonicalId) => {
    const key = foldText(rawKey)
    if (!key) return
    const existing = aliasMap.get(key)
    if (existing && existing !== canonicalId) ambiguousAliases.add(key)
    else aliasMap.set(key, canonicalId)
  }

  for (const entry of entries ?? []) {
    const canonicalId = entry.canonicalId
    if (!canonicalId) continue
    exactMap.set(entry.id, canonicalId)
    exactMap.set(canonicalId, canonicalId)
    foldedMap.set(foldText(entry.id), canonicalId)
    foldedMap.set(foldText(canonicalId), canonicalId)

    // Register unambiguous labels/aliases (never register colliding short labels!).
    if (!entry.ambiguousLabel) {
      registerAlias(entry.shortLabel ?? entry.label, canonicalId)
      if (allowStripArticle) registerAlias(stripLeadingArticle(foldText(entry.shortLabel ?? entry.label)), canonicalId)
    }
    registerAlias(entry.label, canonicalId)
    if (entry.rawLabel) registerAlias(entry.rawLabel, canonicalId)
    for (const alias of entry.aliases ?? []) {
      registerAlias(alias, canonicalId)
      if (allowStripArticle) registerAlias(stripLeadingArticle(foldText(alias)), canonicalId)
    }
  }
  for (const key of ambiguousAliases) aliasMap.delete(key)

  const resolveSingle = (raw) => {
    if (raw === null || raw === undefined) return null
    const str = String(raw).trim()
    if (!str) return null
    if (exactMap.has(str)) return exactMap.get(str)
    const folded = foldText(str)
    if (foldedMap.has(folded)) return foldedMap.get(folded)
    if (aliasMap.has(folded)) return aliasMap.get(folded)
    if (allowStripArticle) {
      const stripped = stripLeadingArticle(folded)
      if (foldedMap.has(stripped)) return foldedMap.get(stripped)
      if (aliasMap.has(stripped)) return aliasMap.get(stripped)
    }
    return null
  }

  return function resolveMany(raw) {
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
      const ids = parts.map((part) => resolveSingle(part))
      if (ids.length > 0 && ids.every(Boolean)) return [...new Set(ids)]
    }
    return []
  }
}

export function createWindowResolvers(window) {
  const exactUnitToOsis = new Map()
  const foldedUnitToOsis = new Map()
  const punctUnitToOsis = new Map()

  for (const unit of window.targetUnits) {
    exactUnitToOsis.set(unit.id, unit.osis)
    exactUnitToOsis.set(unit.osis, unit.osis)
    foldedUnitToOsis.set(foldText(unit.id), unit.osis)
    foldedUnitToOsis.set(foldText(unit.osis), unit.osis)
    punctUnitToOsis.set(foldText(unit.id).replace(/[\s:/._-]+/gu, '.'), unit.osis)
  }

  const resolveSingleUnit = (raw) => {
    if (raw === null || raw === undefined) return null
    const cleaned = String(raw).trim().replace(/^\[+|\]+$/gu, '').trim()
    if (!cleaned) return null
    if (exactUnitToOsis.has(cleaned)) return exactUnitToOsis.get(cleaned)
    const noPrefix = cleaned.replace(/^bible:osis:/iu, '').trim()
    if (exactUnitToOsis.has(noPrefix)) return exactUnitToOsis.get(noPrefix)
    const folded = foldText(noPrefix)
    if (foldedUnitToOsis.has(folded)) return foldedUnitToOsis.get(folded)
    const punct = folded.replace(/[\s:/._-]+/gu, '.')
    if (punctUnitToOsis.has(punct)) return punctUnitToOsis.get(punct)
    return null
  }

  const resolveUnitOsis = (raw) => {
    const direct = resolveSingleUnit(raw)
    if (direct) return direct
    const str = String(raw ?? '').trim().replace(/^\[+|\]+$/gu, '').trim()
    if (str.includes('|')) return resolveSingleUnit(str.split('|')[0].trim())
    return null
  }

  const personEntryById = new Map(window.peopleRoster.entries.map((e) => [e.canonicalId, e]))
  const placeEntryById = new Map(window.placesRoster.entries.map((e) => [e.canonicalId, e]))

  return {
    resolveUnitOsis,
    resolvePeople: buildCanonicalEntityResolver(window.peopleRoster.entries, { allowStripArticle: false }),
    resolvePlaces: buildCanonicalEntityResolver(window.placesRoster.entries, { allowStripArticle: true }),
    personEntry: (id) => personEntryById.get(id) ?? null,
    placeEntry: (id) => placeEntryById.get(id) ?? null,
  }
}

/** Parses a Pass 1 `P10` compact JSON reply into canonical `(osis, person, place)` claims. */
export function parseP10Reply(reply, resolvers) {
  const { parsed, strict, error } = extractJsonPayload(reply)
  if (!parsed) {
    return { validJson: false, validSchema: false, predictions: [], unresolved: [], error }
  }
  const list = Array.isArray(parsed.r)
    ? parsed.r
    : Array.isArray(parsed.relations)
      ? parsed.relations
      : Array.isArray(parsed.events)
        ? parsed.events
        : Array.isArray(parsed)
          ? parsed
          : null
  if (!list) {
    return { validJson: true, validSchema: false, predictions: [], unresolved: [], error: 'missing r/relations array' }
  }

  const predictions = []
  const unresolved = []
  const seqCounters = new Map()

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rawUnit = item.u ?? item.unit ?? item.osis
    const rawPerson = item.p ?? item.person ?? item.actor
    const rawPlace = item.l ?? item.place ?? item.location
    const rawRole = item.role ?? item.rel
    const rawFrame = item.f ?? item.frame
    const rawSeq = item.s ?? item.seq
    const rawConf = item.c ?? item.confidence

    const osis = resolvers.resolveUnitOsis(rawUnit)
    const people = resolvers.resolvePeople(rawPerson)
    const places = resolvers.resolvePlaces(rawPlace)
    const role = normalizeRole(rawRole)
    const frame = normalizeFrame(rawFrame, { defaultFrame: 'current' })
    const confidence = normalizeConfidence(rawConf, 'medium')

    if (!osis || people.length === 0 || places.length === 0 || !role || !frame) {
      unresolved.push({
        rawUnit,
        rawPerson,
        rawPlace,
        rawRole,
        rawFrame,
      })
      continue
    }

    const explicitSeq = Number(rawSeq)
    for (const person of people) {
      for (const place of places) {
        const counterKey = `${osis}\0${person}`
        const nextAuto = (seqCounters.get(counterKey) ?? 0) + 1
        const seq = Number.isInteger(explicitSeq) && explicitSeq > 0 ? explicitSeq : nextAuto
        seqCounters.set(counterKey, Math.max(nextAuto, seq))
        const pEntry = resolvers.personEntry(person)
        const lEntry = resolvers.placeEntry(place)
        predictions.push({
          osis,
          person,
          place,
          role,
          frame,
          seq,
          confidence,
          personSlug: pEntry?.id ?? null,
          personDisplay: pEntry?.label ?? null,
          placeSlug: lEntry?.id ?? null,
        })
      }
    }
  }

  return { validJson: true, validSchema: true, strict, predictions, unresolved, error: null }
}

/** Parses a Pass 2 `P10v` verifier reply. */
export function parseP10vVerifyReply(reply, expectedLength) {
  const { parsed, strict, error } = extractJsonPayload(reply)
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
    const role = normalizeRole(entry.role)
    const frame = normalizeFrame(entry.frame, { defaultFrame: null })
    const seq = Number.isInteger(Number(entry.seq)) && Number(entry.seq) > 0 ? Number(entry.seq) : null
    verdicts.set(id, { keep, role, frame, seq })
  }
  return { validJson: true, validSchema: verdicts.size > 0 || expectedLength === 0, strict, verdicts, error: null }
}

export function isPhysicalActiveClaim(claim) {
  return Boolean(claim && PHYSICAL_ROLE_SET.has(claim.role) && ACTIVE_FRAME_SET.has(claim.frame ?? 'current'))
}

export function isKeptOutputRelation(claim) {
  return Boolean(claim && KEPT_OUTPUT_ROLE_SET.has(claim.role) && ACTIVE_FRAME_SET.has(claim.frame ?? 'current'))
}

const DEDUP_ROLE_RANK = Object.freeze({
  'departed-from': 5,
  'arrived-at': 5,
  'passes-through': 5,
  'located-at': 4,
  'origin-of': 2,
  'mentioned-with': 1,
})
const DEDUP_CONF_RANK = Object.freeze({ high: 3, medium: 2, low: 1 })

/** Deduplicates claims by `(osis, person, place)` keeping the strongest spatial classification. */
export function deduplicateRelations(claims) {
  const bestByKey = new Map()
  const orderedKeys = []
  for (const claim of claims ?? []) {
    const key = `${claim.osis}\0${claim.person}\0${claim.place}`
    const existing = bestByKey.get(key)
    if (!existing) {
      bestByKey.set(key, claim)
      orderedKeys.push(key)
      continue
    }
    const existingScore = (isPhysicalActiveClaim(existing) ? 100 : 0)
      + (DEDUP_ROLE_RANK[existing.role] ?? 0) * 10
      + (DEDUP_CONF_RANK[existing.confidence] ?? 0)
    const nextScore = (isPhysicalActiveClaim(claim) ? 100 : 0)
      + (DEDUP_ROLE_RANK[claim.role] ?? 0) * 10
      + (DEDUP_CONF_RANK[claim.confidence] ?? 0)
    if (nextScore > existingScore) {
      bestByKey.set(key, claim)
    }
  }
  return orderedKeys.map((key) => bestByKey.get(key))
}

// ---- 7. OpenAI-compatible HTTP client & concurrency limiter -------------------------------------------------

const DEFAULT_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 10_000, 20_000])

export function normalizeOpenAiChatUrl(baseUrl) {
  const clean = String(baseUrl ?? '').trim().replace(/\/+$/u, '')
  if (!clean) throw new Error('OpenAI-compatible --url is empty.')
  if (/\/chat\/completions$/u.test(clean)) return clean
  if (/\/v1$/u.test(clean)) return `${clean}/chat/completions`
  return `${clean}/v1/chat/completions`
}

export function createLimiter(concurrency = DEFAULT_CONCURRENCY) {
  const limit = Math.max(1, Math.floor(Number(concurrency) || 1))
  let active = 0
  const queue = []
  return function runLimited(fn) {
    return new Promise((resolvePromise, rejectPromise) => {
      const start = () => {
        active += 1
        Promise.resolve()
          .then(fn)
          .then(resolvePromise, rejectPromise)
          .finally(() => {
            active -= 1
            if (queue.length > 0) queue.shift()()
          })
      }
      if (active < limit) start()
      else queue.push(start)
    })
  }
}

/**
 * Sends a single chat completion request directly to an OpenAI-compatible HTTP endpoint
 * with `chat_template_kwargs: { enable_thinking: false }`, `temperature: 0`, `max_tokens: 4096`,
 * `AbortController` timeout, and exponential backoff retries on 429/5xx/network errors.
 */
export async function openAiChatRequest(
  baseUrl,
  {
    model = DEFAULT_MODEL,
    messages,
    maxTokens = DEFAULT_MAX_TOKENS,
    enableThinking = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = 3,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    fetchImpl = fetch,
    sleepImpl = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const endpoint = normalizeOpenAiChatUrl(baseUrl)
  const payload = {
    model,
    messages,
    temperature: 0,
    max_tokens: maxTokens,
    chat_template_kwargs: { enable_thinking: Boolean(enableThinking) },
  }
  const bodyText = JSON.stringify(payload)
  const startedAt = performance.now()
  let lastError = null

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error(`OpenAI chat request timed out after ${timeoutMs} ms`)), timeoutMs)
      : null
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: bodyText,
        signal: controller.signal,
      })
      if (response.status === 429 || response.status >= 500) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        lastError = new Error(`OpenAI chat answered ${response.status}: ${text}`)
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
        const text = (await response.text().catch(() => '')).slice(0, 300)
        const error = new Error(`OpenAI chat answered ${response.status}: ${text}`)
        error.nonRetryable = true
        throw error
      }
      const raw = await response.text()
      let body
      try {
        body = JSON.parse(raw)
      } catch (parseError) {
        lastError = new Error(`OpenAI chat returned invalid HTTP JSON: ${parseError.message}`)
        if (attempt < maxRetries) {
          const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      const latencyMs = Math.round(performance.now() - startedAt)
      const choice = body?.choices?.[0] ?? {}
      const message = choice?.message ?? {}
      const rawContent = typeof message.content === 'string' ? message.content : ''
      const { cleaned } = stripThinkBlocks(rawContent)
      const usageRaw = body?.usage ?? {}
      const promptTokens = Number(usageRaw.prompt_tokens) || 0
      const completionTokens = Number(usageRaw.completion_tokens) || 0
      const totalTokens = Number(usageRaw.total_tokens) || (promptTokens + completionTokens)
      return {
        content: cleaned,
        finishReason: choice?.finish_reason ?? null,
        usage: { promptTokens, completionTokens, totalTokens },
        latencyMs,
        model: body?.model ?? model,
        error: null,
      }
    } catch (error) {
      if (error?.nonRetryable || attempt >= maxRetries) {
        return {
          content: '',
          finishReason: 'error',
          usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          latencyMs: Math.round(performance.now() - startedAt),
          model,
          error: error?.message ?? String(error),
        }
      }
      lastError = error
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
      await sleepImpl(delayMs)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  return {
    content: '',
    finishReason: 'error',
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    latencyMs: Math.round(performance.now() - startedAt),
    model,
    error: lastError?.message ?? 'OpenAI chat request failed',
  }
}

// ---- 8. Per-book & full-Bible P10 + P10v extraction with LineCache & atomic checkpoints ---------------------

function promptCacheKey(stage, { model, editionId, label, prompt }) {
  const hash = createHash('sha256').update(prompt).digest('hex').slice(0, 20)
  return `${stage}|${model}|${editionId}|${label}|${hash}`
}

/**
 * Strips all internal/temporary fields, returning ONLY the 7 canonical zero-prose output fields.
 */
export function toCanonicalRelationRecord(claim) {
  return {
    person: claim.person,
    place: claim.place,
    osis: claim.osis,
    role: claim.role,
    frame: claim.frame,
    seq: Number.isInteger(claim.seq) && claim.seq > 0 ? claim.seq : 1,
    confidence: normalizeConfidence(claim.confidence, 'medium'),
  }
}

/** Sorts canonical relations deterministically in canonical Bible reading order (book -> chapter -> verse -> person -> seq -> place). */
export function sortCanonicalRelations(relations, bookOrder = buildBookOrderIndex(releaseResourceCatalog)) {
  return [...relations].sort((left, right) => {
    const a = parseOsisVerse(left.osis)
    const b = parseOsisVerse(right.osis)
    const aBook = a ? (bookOrder.get(a.book) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
    const bBook = b ? (bookOrder.get(b.book) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
    if (aBook !== bBook) return aBook - bBook
    if ((a?.chapter ?? 0) !== (b?.chapter ?? 0)) return (a?.chapter ?? 0) - (b?.chapter ?? 0)
    if ((a?.verse ?? 0) !== (b?.verse ?? 0)) return (a?.verse ?? 0) - (b?.verse ?? 0)
    if (left.person !== right.person) return left.person.localeCompare(right.person)
    if (left.seq !== right.seq) return left.seq - right.seq
    if (left.place !== right.place) return left.place.localeCompare(right.place)
    return left.role.localeCompare(right.role)
  })
}

export function computeRelationCounts(relations) {
  let physicalCurrent = 0
  let physicalFlashback = 0
  const people = new Set()
  const places = new Set()
  const verses = new Set()
  const books = new Set()

  for (const rel of relations) {
    if (PHYSICAL_ROLE_SET.has(rel.role)) {
      if (rel.frame === 'current') physicalCurrent += 1
      else if (rel.frame === 'flashback') physicalFlashback += 1
    }
    people.add(rel.person)
    places.add(rel.place)
    verses.add(rel.osis)
    const parsed = parseOsisVerse(rel.osis)
    if (parsed) books.add(parsed.book)
  }

  return {
    relations: relations.length,
    physicalCurrent,
    physicalFlashback,
    people: people.size,
    places: places.size,
    verses: verses.size,
    books: books.size,
  }
}

/** Builds a complete `minnex.bible-relations/1` output document with consistent counts and canonical sorting. */
export function buildOutputDocument({
  model = DEFAULT_MODEL,
  verify = true,
  editionId = DEFAULT_EDITION_ID,
  builtAt = new Date().toISOString().slice(0, 10),
  scope = 'all',
  booksCompleted = [],
  relations = [],
  bookOrder = buildBookOrderIndex(releaseResourceCatalog),
}) {
  const cleanRelations = sortCanonicalRelations(
    deduplicateRelations(relations.filter(isKeptOutputRelation)).map(toCanonicalRelationRecord),
    bookOrder,
  )
  return {
    format: BIBLE_RELATIONS_FORMAT,
    model,
    strategy: verify ? STRATEGY_P10V : STRATEGY_P10,
    editionId,
    builtAt,
    scope,
    counts: computeRelationCounts(cleanRelations),
    booksCompleted: [...booksCompleted],
    relations: cleanRelations,
  }
}

/** Validates a `minnex.bible-relations/1` document, guaranteeing canonical IDs, consistent counts, and ZERO raw prose. */
export function validateBibleRelationsPack(doc) {
  const errors = []
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['Document is not an object.'] }
  if (doc.format !== BIBLE_RELATIONS_FORMAT) errors.push(`Invalid format: expected ${BIBLE_RELATIONS_FORMAT}, got ${doc.format}.`)
  if (typeof doc.model !== 'string' || !doc.model.trim()) errors.push('Missing model.')
  if (doc.strategy !== STRATEGY_P10 && doc.strategy !== STRATEGY_P10V) errors.push(`Invalid strategy: ${doc.strategy}.`)
  if (typeof doc.editionId !== 'string' || !doc.editionId.trim()) errors.push('Missing editionId.')
  if (typeof doc.builtAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(doc.builtAt)) errors.push(`Invalid builtAt date: ${doc.builtAt}.`)
  if (typeof doc.scope !== 'string' || !doc.scope.trim()) errors.push('Missing scope.')
  if (!Array.isArray(doc.booksCompleted)) errors.push('booksCompleted must be an array.')
  if (!Array.isArray(doc.relations)) errors.push('relations must be an array.')

  const allowedKeys = new Set(['person', 'place', 'osis', 'role', 'frame', 'seq', 'confidence'])
  if (Array.isArray(doc.relations)) {
    for (let i = 0; i < doc.relations.length; i += 1) {
      const rel = doc.relations[i]
      if (!rel || typeof rel !== 'object') {
        errors.push(`relations[${i}] is not an object.`)
        continue
      }
      for (const key of Object.keys(rel)) {
        if (FORBIDDEN_PROSE_KEYS.includes(key)) {
          errors.push(`relations[${i}] contains forbidden prose/intermediate key "${key}".`)
        } else if (!allowedKeys.has(key)) {
          errors.push(`relations[${i}] contains unexpected key "${key}".`)
        }
      }
      if (typeof rel.person !== 'string' || !TIPNR_PERSON_ID_RE.test(rel.person)) {
        errors.push(`relations[${i}].person is not a canonical bible:tipnr: ID: ${rel.person}`)
      }
      if (typeof rel.place !== 'string' || !OPENBIBLE_PLACE_ID_RE.test(rel.place)) {
        errors.push(`relations[${i}].place is not a canonical openbible: ID: ${rel.place}`)
      }
      if (typeof rel.osis !== 'string' || !OSIS_VERSE_RE.test(rel.osis)) {
        errors.push(`relations[${i}].osis is not a canonical bible:osis:BOOK.C.V address: ${rel.osis}`)
      }
      if (!KEPT_OUTPUT_ROLE_SET.has(rel.role)) {
        errors.push(`relations[${i}].role is not allowed in output: ${rel.role}`)
      }
      if (!ACTIVE_FRAME_SET.has(rel.frame)) {
        errors.push(`relations[${i}].frame is not allowed in output: ${rel.frame}`)
      }
      if (!Number.isInteger(rel.seq) || rel.seq < 1) {
        errors.push(`relations[${i}].seq must be a positive integer: ${rel.seq}`)
      }
      if (!CONFIDENCE_SET.has(rel.confidence)) {
        errors.push(`relations[${i}].confidence is invalid: ${rel.confidence}`)
      }
    }

    const expectedCounts = computeRelationCounts(doc.relations)
    for (const [field, expectedValue] of Object.entries(expectedCounts)) {
      if (doc.counts?.[field] !== expectedValue) {
        errors.push(`counts.${field} mismatch: expected ${expectedValue}, got ${doc.counts?.[field]}.`)
      }
    }
  }

  return { ok: errors.length === 0, errors }
}

/** Writes JSON atomically via sibling temp file + rename so checkpoints are never half-written. */
export function writeJsonAtomic(filePath, data) {
  assertSafeWritableDir(filePath, 'output file')
  const resolved = resolve(filePath)
  mkdirSync(dirname(resolved), { recursive: true })
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`
  const payload = `${JSON.stringify(data, null, 2)}\n`
  try {
    writeFileSync(tmpPath, payload, 'utf8')
    renameSync(tmpPath, resolved)
  } catch (error) {
    try { unlinkSync(tmpPath) } catch { /* ignore */ }
    throw error
  }
}

/**
 * Applies TIPNR person–verse grounding (`filterGroundedBibleRelations` / `auditBibleRelationsGrounding`)
 * to an existing `minnex.bible-relations/1` pack document, recomputing canonical sorting and all
 * summary counts (`relations`, `physicalCurrent`, `physicalFlashback`, `people`, `places`, `verses`, `books`).
 */
export function pruneBibleRelationsDocument(
  doc,
  tipnrSource,
  {
    bookOrder = buildBookOrderIndex(releaseResourceCatalog),
    groundingOptions = {},
  } = {},
) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.relations)) {
    throw new Error('Cannot prune bible-relations document: missing relations array.')
  }
  const beforeCounts = computeRelationCounts(doc.relations)
  const audit = auditBibleRelationsGrounding(doc.relations, tipnrSource, groundingOptions)
  const cleanRelations = sortCanonicalRelations(
    deduplicateRelations(audit.kept.filter(isKeptOutputRelation)).map(toCanonicalRelationRecord),
    bookOrder,
  )
  const document = {
    format: doc.format ?? BIBLE_RELATIONS_FORMAT,
    model: doc.model ?? DEFAULT_MODEL,
    strategy: doc.strategy ?? STRATEGY_P10V,
    editionId: doc.editionId ?? DEFAULT_EDITION_ID,
    builtAt: doc.builtAt ?? new Date().toISOString().slice(0, 10),
    scope: doc.scope ?? 'all',
    counts: computeRelationCounts(cleanRelations),
    booksCompleted: Array.isArray(doc.booksCompleted) ? [...doc.booksCompleted] : [],
    relations: cleanRelations,
  }
  return {
    document,
    beforeCounts,
    afterCounts: document.counts,
    audit,
  }
}

/**
 * Extracts spatial relations for one parsed Bible book via Pass 1 (`P10`) + optional Pass 2 (`P10v`),
 * with per-window and per-batch `LineCache` persistence and strict deterministic OpenBible + TIPNR grounding post-filtering.
 */
export async function extractBookRelations(book, {
  tipnrIndex,
  openBibleIndex,
  editionId = DEFAULT_EDITION_ID,
  language = 'eng',
  model = DEFAULT_MODEL,
  url = DEFAULT_URL,
  verify = true,
  concurrency = DEFAULT_CONCURRENCY,
  maxTokens = DEFAULT_MAX_TOKENS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  verifyBatchSize = DEFAULT_VERIFY_BATCH_SIZE,
  windowOptions = DEFAULT_WINDOW_OPTIONS,
  maxPeoplePerWindow = DEFAULT_MAX_PEOPLE_PER_WINDOW,
  topProtagonists = DEFAULT_TOP_PROTAGONISTS,
  groundTipnr = true,
  groundingOptions = {},
  pass1Cache = null,
  pass2Cache = null,
  dryRun = false,
  callLlm = null,
  fetchImpl = fetch,
} = {}) {
  const bookCode = book.book
  const bookTitle = bookDisplayTitle(book)
  const chapterUnitsByKey = new Map()
  const activeWindows = []
  let totalChapters = 0
  let totalVerses = 0
  let placeBearingVerses = 0
  let totalWindows = 0
  let skippedWindows = 0

  for (const chapter of book.chapters ?? []) {
    totalChapters += 1
    const built = buildChapterWindows(book, chapter, {
      tipnrIndex,
      openBibleIndex,
      ...windowOptions,
      maxPeoplePerWindow,
      topProtagonists,
    })
    chapterUnitsByKey.set(built.chapterKey, built.chapterUnits)
    totalVerses += built.totalVerses
    placeBearingVerses += built.placeBearingVerses
    totalWindows += built.totalWindows
    skippedWindows += built.skippedWindows
    for (const win of built.activeWindows) activeWindows.push(win)
  }

  const stats = {
    book: bookCode,
    title: bookTitle,
    chapters: totalChapters,
    verses: totalVerses,
    placeBearingVerses,
    totalWindows,
    activeWindows: activeWindows.length,
    skippedWindows,
    pass1Calls: 0,
    pass1CacheHits: 0,
    pass1Errors: 0,
    pass1Claims: 0,
    pass1DroppedByOpenBible: 0,
    pass2Batches: 0,
    pass2Calls: 0,
    pass2CacheHits: 0,
    pass2Errors: 0,
    pass2AuditedClaims: 0,
    pass2DemotedClaims: 0,
    droppedByTipnrGrounding: 0,
    keptRelations: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    durationMs: 0,
  }

  if (dryRun) {
    // Check how many Pass 1 windows are already cached without calling any LLM.
    for (const win of activeWindows) {
      if (pass1Cache) {
        const prompt = buildP10BiblePrompt({
          bookTitle,
          chapterNumber: win.chapterNumber,
          editionId,
          language,
          window: win,
        })
        const key = promptCacheKey('p10-v1', { model, editionId, label: win.windowKey, prompt })
        if (pass1Cache.has(key)) stats.pass1CacheHits += 1
      }
    }
    return { book: bookCode, relations: [], stats }
  }

  const startedAt = performance.now()
  const runLimited = createLimiter(concurrency)
  const invokeLlm = callLlm ?? (async ({ prompt, stage, label }) => openAiChatRequest(url, {
    model,
    messages: [{ role: 'user', content: prompt }],
    maxTokens,
    enableThinking: false,
    timeoutMs,
    fetchImpl,
    stage,
    label,
  }))

  // --- Pass 1: P10-anchored-bins-nothink ---
  const pass1Outputs = await Promise.all(activeWindows.map((win) => runLimited(async () => {
    const prompt = buildP10BiblePrompt({
      bookTitle,
      chapterNumber: win.chapterNumber,
      editionId,
      language,
      window: win,
    })
    const resolvers = createWindowResolvers(win)
    const key = promptCacheKey('p10-v1', { model, editionId, label: win.windowKey, prompt })

    let res
    let fromCache = false
    if (pass1Cache?.has(key)) {
      res = pass1Cache.get(key)
      fromCache = true
      stats.pass1CacheHits += 1
    } else {
      stats.pass1Calls += 1
      res = await invokeLlm({ prompt, stage: 'pass1-p10', label: win.windowKey, window: win })
      stats.promptTokens += res?.usage?.promptTokens ?? 0
      stats.completionTokens += res?.usage?.completionTokens ?? 0
      stats.totalTokens += res?.usage?.totalTokens ?? 0
    }

    const parsed = res?.error
      ? { validJson: false, validSchema: false, predictions: [], unresolved: [], error: res.error }
      : parseP10Reply(res?.content ?? '', resolvers)

    if (!parsed.validSchema) {
      stats.pass1Errors += 1
      return { win, predictions: [] }
    }

    if (!fromCache && pass1Cache) {
      pass1Cache.set(key, {
        content: res.content,
        finishReason: res.finishReason ?? null,
        model: res.model ?? model,
      })
    }

    // Strict deterministic OpenBible + TIPNR + target-unit post-filter!
    const validTargetOsis = new Set(win.targetUnits.map((u) => u.osis))
    const filtered = []
    for (const pred of parsed.predictions) {
      if (!validTargetOsis.has(pred.osis)) continue
      if (!tipnrIndex.peopleById.has(pred.person)) continue
      if (!openBibleIndex.attests(pred.osis, pred.place)) {
        stats.pass1DroppedByOpenBible += 1
        continue
      }
      filtered.push(pred)
    }
    return { win, predictions: filtered }
  })))

  const pass1Deduped = deduplicateRelations(pass1Outputs.flatMap((entry) => entry.predictions))
  stats.pass1Claims = pass1Deduped.length

  // --- Pass 2: P10v batched physical-claim verifier ---
  let finalCandidates = pass1Deduped
  if (verify) {
    const physicalClaims = []
    const passthrough = []
    for (const claim of pass1Deduped) {
      if (isPhysicalActiveClaim(claim)) physicalClaims.push(claim)
      else passthrough.push(claim)
    }

    const batchSize = Math.max(1, Math.floor(Number(verifyBatchSize) || DEFAULT_VERIFY_BATCH_SIZE))
    const batches = []
    for (let i = 0; i < physicalClaims.length; i += batchSize) {
      batches.push(physicalClaims.slice(i, i + batchSize))
    }
    stats.pass2Batches = batches.length
    stats.pass2AuditedClaims = physicalClaims.length

    const verifyOutputs = await Promise.all(batches.map((batch, batchIndex) => runLimited(async () => {
      const label = `${bookCode}#v${batchIndex}`
      const prompt = buildP10vBibleVerifyPrompt({
        bookTitle,
        editionId,
        language,
        claimsBatch: batch,
        chapterUnitsByKey,
        tipnrIndex,
        openBibleIndex,
      })
      const key = promptCacheKey('p10v-v1', { model, editionId, label, prompt })

      let res
      let fromCache = false
      if (pass2Cache?.has(key)) {
        res = pass2Cache.get(key)
        fromCache = true
        stats.pass2CacheHits += 1
      } else {
        stats.pass2Calls += 1
        res = await invokeLlm({ prompt, stage: 'pass2-p10v', label, batch })
        stats.promptTokens += res?.usage?.promptTokens ?? 0
        stats.completionTokens += res?.usage?.completionTokens ?? 0
        stats.totalTokens += res?.usage?.totalTokens ?? 0
      }

      const parsed = res?.error
        ? { validJson: false, validSchema: false, verdicts: new Map(), error: res.error }
        : parseP10vVerifyReply(res?.content ?? '', batch.length)

      if (!parsed.validSchema) {
        stats.pass2Errors += 1
        return { batch, verdicts: new Map() }
      }

      if (!fromCache && pass2Cache) {
        pass2Cache.set(key, {
          content: res.content,
          finishReason: res.finishReason ?? null,
          model: res.model ?? model,
        })
      }

      return { batch, verdicts: parsed.verdicts }
    })))

    const verified = []
    for (const { batch, verdicts } of verifyOutputs) {
      for (let i = 0; i < batch.length; i += 1) {
        const claim = batch[i]
        const verdict = verdicts.get(i)
        if (!verdict) {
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
        if (!stillPhysical) stats.pass2DemotedClaims += 1
        const nextConfidence = verdict.keep === true && stillPhysical ? 'high' : claim.confidence
        verified.push({
          ...claim,
          role: nextRole,
          frame: nextFrame,
          seq: nextSeq,
          confidence: nextConfidence,
        })
      }
    }

    finalCandidates = deduplicateRelations([...passthrough, ...verified])
  }

  // Final deterministic OpenBible, output-role/frame, and TIPNR grounding post-filter (zero prose, compact output).
  const openBibleKept = finalCandidates
    .filter((claim) =>
      isKeptOutputRelation(claim)
      && tipnrIndex.peopleById.has(claim.person)
      && openBibleIndex.attests(claim.osis, claim.place),
    )
    .map(toCanonicalRelationRecord)

  let kept = openBibleKept
  if (groundTipnr) {
    const grounded = filterGroundedBibleRelations(openBibleKept, tipnrIndex, groundingOptions)
    stats.droppedByTipnrGrounding = openBibleKept.length - grounded.length
    kept = grounded
  }

  stats.keptRelations = kept.length
  stats.durationMs = Math.round(performance.now() - startedAt)

  return {
    book: bookCode,
    relations: kept,
    stats,
  }
}

/**
 * Runs the Bible spatial-relations extractor across all selected books in priority order,
 * persisting per-window & per-batch caches and writing an atomic checkpoint to `outPath`
 * after EVERY completed book (unless `dryRun` is true).
 */
export async function extractBibleRelations({
  parsedBooks,
  selectedBooks,
  scope = 'all',
  editionId = DEFAULT_EDITION_ID,
  language = 'eng',
  tipnrIndex,
  openBibleIndex,
  model = DEFAULT_MODEL,
  url = DEFAULT_URL,
  verify = true,
  concurrency = DEFAULT_CONCURRENCY,
  maxTokens = DEFAULT_MAX_TOKENS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  verifyBatchSize = DEFAULT_VERIFY_BATCH_SIZE,
  windowOptions = DEFAULT_WINDOW_OPTIONS,
  maxPeoplePerWindow = DEFAULT_MAX_PEOPLE_PER_WINDOW,
  topProtagonists = DEFAULT_TOP_PROTAGONISTS,
  groundTipnr = true,
  groundingOptions = {},
  cacheDir = DEFAULT_CACHE_DIR,
  outPath = DEFAULT_OUT_PATH,
  dryRun = false,
  builtAt = new Date().toISOString().slice(0, 10),
  callLlm = null,
  fetchImpl = fetch,
  bookOrder = buildBookOrderIndex(releaseResourceCatalog),
  onBookComplete = null,
} = {}) {
  if (!dryRun && cacheDir) assertSafeWritableDir(cacheDir, 'cache directory')
  if (!dryRun && outPath) assertSafeWritableDir(outPath, 'output file')

  const pass1Cache = cacheDir ? new LineCache(join(cacheDir, 'pass1-p10.jsonl')) : null
  const pass2Cache = cacheDir && verify ? new LineCache(join(cacheDir, 'pass2-p10v.jsonl')) : null

  const parsedByCode = new Map((parsedBooks ?? []).map((b) => [b.book, b]))
  const targetBooks = []
  const missingBooks = []
  for (const code of selectedBooks) {
    const found = parsedByCode.get(code)
    if (found) targetBooks.push(found)
    else missingBooks.push(code)
  }

  const booksCompleted = []
  const allRelations = []
  const bookStats = []

  for (let idx = 0; idx < targetBooks.length; idx += 1) {
    const book = targetBooks[idx]
    const result = await extractBookRelations(book, {
      tipnrIndex,
      openBibleIndex,
      editionId,
      language,
      model,
      url,
      verify,
      concurrency,
      maxTokens,
      timeoutMs,
      verifyBatchSize,
      windowOptions,
      maxPeoplePerWindow,
      topProtagonists,
      groundTipnr,
      groundingOptions,
      pass1Cache,
      pass2Cache,
      dryRun,
      callLlm,
      fetchImpl,
    })

    bookStats.push(result.stats)
    booksCompleted.push(book.book)
    for (const rel of result.relations) allRelations.push(rel)

    const checkpointDoc = buildOutputDocument({
      model,
      verify,
      editionId,
      builtAt,
      scope,
      booksCompleted,
      relations: allRelations,
      bookOrder,
    })

    if (!dryRun && outPath) {
      writeJsonAtomic(outPath, checkpointDoc)
    }

    onBookComplete?.({
      index: idx + 1,
      total: targetBooks.length,
      book: book.book,
      stats: result.stats,
      checkpointCounts: checkpointDoc.counts,
    })
  }

  const document = buildOutputDocument({
    model,
    verify,
    editionId,
    builtAt,
    scope,
    booksCompleted,
    relations: allRelations,
    bookOrder,
  })

  const totals = {
    books: targetBooks.length,
    missingBooks,
    chapters: bookStats.reduce((s, b) => s + b.chapters, 0),
    verses: bookStats.reduce((s, b) => s + b.verses, 0),
    placeBearingVerses: bookStats.reduce((s, b) => s + b.placeBearingVerses, 0),
    totalWindows: bookStats.reduce((s, b) => s + b.totalWindows, 0),
    activeWindows: bookStats.reduce((s, b) => s + b.activeWindows, 0),
    skippedWindows: bookStats.reduce((s, b) => s + b.skippedWindows, 0),
    pass1Calls: bookStats.reduce((s, b) => s + b.pass1Calls, 0),
    pass1CacheHits: bookStats.reduce((s, b) => s + b.pass1CacheHits, 0),
    pass1Errors: bookStats.reduce((s, b) => s + b.pass1Errors, 0),
    pass2Batches: bookStats.reduce((s, b) => s + b.pass2Batches, 0),
    pass2Calls: bookStats.reduce((s, b) => s + b.pass2Calls, 0),
    pass2CacheHits: bookStats.reduce((s, b) => s + b.pass2CacheHits, 0),
    pass2Errors: bookStats.reduce((s, b) => s + b.pass2Errors, 0),
    pass2DemotedClaims: bookStats.reduce((s, b) => s + b.pass2DemotedClaims, 0),
    droppedByTipnrGrounding: bookStats.reduce((s, b) => s + b.droppedByTipnrGrounding, 0),
    promptTokens: bookStats.reduce((s, b) => s + b.promptTokens, 0),
    completionTokens: bookStats.reduce((s, b) => s + b.completionTokens, 0),
    totalTokens: bookStats.reduce((s, b) => s + b.totalTokens, 0),
    durationMs: bookStats.reduce((s, b) => s + b.durationMs, 0),
  }

  return { document, bookStats, totals }
}

// ---- 9. CLI -------------------------------------------------------------------------------------------------

const VALUE_OPTIONS = new Set([
  'scope',
  'books',
  'edition',
  'url',
  'model',
  'concurrency',
  'cache',
  'out',
  'packs',
  'store-dir',
  'seed-packs',
  'timeout-ms',
  'max-tokens',
  'verify-batch-size',
  'max-target-units',
  'max-target-words',
  'context-units',
  'max-people',
  'top-protagonists',
])
const BOOLEAN_FLAGS = new Set(['no-verify', 'dry-run', 'no-fetch', 'prune-ungrounded', 'help', 'h'])

export function parseCliArgs(argv) {
  const options = new Map()
  const flags = new Set()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h') { flags.add('help'); continue }
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (BOOLEAN_FLAGS.has(name)) {
      flags.add(name)
      continue
    }
    if (eq >= 0) {
      options.set(name, arg.slice(eq + 1))
      continue
    }
    if (VALUE_OPTIONS.has(name)) {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        options.set(name, next)
        i += 1
      }
      continue
    }
    throw new Error(`Unknown CLI flag: ${arg}`)
  }
  return {
    option: (name) => options.get(name),
    flag: (name) => flags.has(name),
  }
}

function usageText() {
  return [
    'Usage:',
    '  node scripts/data/enrich-bible-relations.mjs [options]',
    '',
    'Options:',
    '  --scope <nt|ot|all>        Book scope in narrative priority order (default: all — NT first, then OT)',
    '  --books <csv>              Explicit comma-separated OSIS books (e.g. MRK,MAT,LUK,JHN,ACT)',
    `  --edition <id>             Bible USFM edition ID (default: ${DEFAULT_EDITION_ID}; falls back to installed English edition if offline)`,
    `  --url <url>                OpenAI-compatible chat endpoint (default: ${DEFAULT_URL})`,
    `  --model <id>               Model ID (default: ${DEFAULT_MODEL})`,
    `  --concurrency <N>          Max in-flight LLM requests per book (default: ${DEFAULT_CONCURRENCY})`,
    `  --cache <dir>              LineCache persistence dir (default: ${DEFAULT_CACHE_DIR})`,
    `  --out <file>               Output JSON path, atomically checkpointed per book (default: ${DEFAULT_OUT_PATH})`,
    `  --packs <dir>              Isolated packs cache dir (default: ${DEFAULT_PACKS_DIR})`,
    `  --store-dir <dir>          Isolated ResourceStore dir (default: ${DEFAULT_STORE_DIR})`,
    '  --seed-packs <dir>         Optional read-only seed packs directory (default: Study Packs dir if present)',
    '  --no-verify                Run Pass 1 P10 only without Pass 2 P10v verifier',
    '  --no-fetch                 Do not auto-fetch missing packs via ResourceStore',
    '  --prune-ungrounded         Prune ungrounded relations from existing --out using TIPNR attestations (zero LLM calls)',
    '  --dry-run                  Load packs and report exact window/skip/cache counts without calling the LLM or writing --out',
    '  --help, -h                 Show this help message',
  ].join('\n')
}

async function main() {
  const { option, flag } = parseCliArgs(process.argv.slice(2))
  if (flag('help')) {
    console.log(usageText())
    return
  }

  const { scope, books: selectedBooks } = selectBibleBooks({
    scope: option('scope') ?? 'all',
    books: option('books') ?? null,
  })
  const explicitEdition = option('edition') !== undefined
  const requestedEditionId = option('edition') ?? DEFAULT_EDITION_ID
  const url = option('url') ?? DEFAULT_URL
  const model = option('model') ?? DEFAULT_MODEL
  const concurrency = Math.max(1, Math.floor(Number(option('concurrency') ?? DEFAULT_CONCURRENCY) || DEFAULT_CONCURRENCY))
  const cacheDir = resolve(option('cache') ?? DEFAULT_CACHE_DIR)
  const outPath = resolve(option('out') ?? DEFAULT_OUT_PATH)
  const packsDir = resolve(option('packs') ?? DEFAULT_PACKS_DIR)
  const storeDir = resolve(option('store-dir') ?? DEFAULT_STORE_DIR)
  const seedPacksDir = option('seed-packs') !== undefined ? resolve(option('seed-packs')) : defaultSeedPacksDir()
  const verify = !flag('no-verify')
  const dryRun = flag('dry-run')
  const autoFetch = !flag('no-fetch')
  const pruneUngrounded = flag('prune-ungrounded')

  const log = (msg) => console.error(msg)

  if (pruneUngrounded) {
    if (!existsSync(outPath)) {
      throw new Error(`Cannot prune ungrounded relations: input file not found at ${outPath}`)
    }
    log(`Loading bible-evidence (TIPNR) read-only to prune ungrounded relations from ${outPath}...`)
    const evidence = await loadBibleEvidence({ packsDir, storeDir, seedPacksDir, autoFetch, log })
    const existingDoc = JSON.parse(readFileSync(outPath, 'utf8'))
    const { document, beforeCounts, afterCounts, audit } = pruneBibleRelationsDocument(
      existingDoc,
      evidence.tipnr,
    )
    const validation = validateBibleRelationsPack(document)
    if (!validation.ok) {
      throw new Error(`Pruned output validation failed: ${validation.errors.slice(0, 5).join('; ')}`)
    }
    if (!dryRun) {
      writeJsonAtomic(outPath, document)
    }
    log(
      `${dryRun ? 'DRY RUN ' : ''}PRUNED ${outPath}: `
      + `${beforeCounts.relations} -> ${afterCounts.relations} relations `
      + `(dropped ${beforeCounts.relations - afterCounts.relations}; `
      + `physicalCurrent ${beforeCounts.physicalCurrent} -> ${afterCounts.physicalCurrent}, `
      + `physicalFlashback ${beforeCounts.physicalFlashback} -> ${afterCounts.physicalFlashback}, `
      + `people ${beforeCounts.people} -> ${afterCounts.people}, `
      + `places ${beforeCounts.places} -> ${afterCounts.places}, `
      + `verses ${beforeCounts.verses} -> ${afterCounts.verses}, `
      + `books ${beforeCounts.books} -> ${afterCounts.books})`,
    )
    if (dryRun) {
      console.log(JSON.stringify({ dryRun: true, outPath, beforeCounts, afterCounts, stats: audit.stats }, null, 2))
    }
    return
  }

  const timeoutMs = Math.max(1000, Math.floor(Number(option('timeout-ms') ?? DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS))
  const maxTokens = Math.max(256, Math.floor(Number(option('max-tokens') ?? DEFAULT_MAX_TOKENS) || DEFAULT_MAX_TOKENS))
  const verifyBatchSize = Math.max(1, Math.floor(Number(option('verify-batch-size') ?? DEFAULT_VERIFY_BATCH_SIZE) || DEFAULT_VERIFY_BATCH_SIZE))
  const maxPeoplePerWindow = Math.max(1, Math.floor(Number(option('max-people') ?? DEFAULT_MAX_PEOPLE_PER_WINDOW) || DEFAULT_MAX_PEOPLE_PER_WINDOW))
  const topProtagonists = Math.max(0, Math.floor(Number(option('top-protagonists') ?? DEFAULT_TOP_PROTAGONISTS) || DEFAULT_TOP_PROTAGONISTS))
  const windowOptions = {
    maxTargetUnits: Math.max(1, Math.floor(Number(option('max-target-units') ?? DEFAULT_WINDOW_OPTIONS.maxTargetUnits) || DEFAULT_WINDOW_OPTIONS.maxTargetUnits)),
    maxTargetWords: Math.max(1, Math.floor(Number(option('max-target-words') ?? DEFAULT_WINDOW_OPTIONS.maxTargetWords) || DEFAULT_WINDOW_OPTIONS.maxTargetWords)),
    contextUnits: option('context-units') !== undefined
      ? Math.max(0, Math.floor(Number(option('context-units')) || 0))
      : DEFAULT_WINDOW_OPTIONS.contextUnits,
  }

  log(`Loading bible-evidence (TIPNR + OpenBible) and Bible edition (${requestedEditionId})...`)
  const evidence = await loadBibleEvidence({ packsDir, storeDir, seedPacksDir, autoFetch, log })
  const edition = await loadBibleEdition(requestedEditionId, {
    packsDir,
    storeDir,
    seedPacksDir,
    autoFetch,
    explicitEdition,
    log,
  })

  const strategy = verify ? STRATEGY_P10V : STRATEGY_P10
  log(
    `Loaded edition=${edition.editionId} (${edition.parsedBooks.length} books), `
    + `TIPNR people=${evidence.tipnrIndex.peopleById.size}, `
    + `OpenBible places=${evidence.openBibleIndex.placesById.size} across ${evidence.openBibleIndex.placesByOsis.size} verses.`,
  )
  log(
    `Running ${strategy} on model=${model} | scope=${scope} (${selectedBooks.length} books) | `
    + `concurrency=${concurrency}${dryRun ? ' | DRY RUN' : ` | out=${outPath}`}`,
  )

  const { document, bookStats, totals } = await extractBibleRelations({
    parsedBooks: edition.parsedBooks,
    selectedBooks,
    scope,
    editionId: edition.editionId,
    language: edition.language,
    tipnrIndex: evidence.tipnrIndex,
    openBibleIndex: evidence.openBibleIndex,
    model,
    url,
    verify,
    concurrency,
    maxTokens,
    timeoutMs,
    verifyBatchSize,
    windowOptions,
    maxPeoplePerWindow,
    topProtagonists,
    cacheDir,
    outPath,
    dryRun,
    onBookComplete: ({ index, total, book, stats, checkpointCounts }) => {
      if (dryRun) return
      log(
        `  [${index}/${total}] ${book.padEnd(3)} (${stats.title}): `
        + `win=${stats.activeWindows}/${stats.totalWindows} `
        + `p1=${stats.pass1Calls}call/${stats.pass1CacheHits}hit `
        + (verify ? `p2=${stats.pass2Calls}call/${stats.pass2CacheHits}hit(-${stats.pass2DemotedClaims}) ` : '')
        + `rels=${stats.keptRelations} (cum=${checkpointCounts.relations}) `
        + `in ${(stats.durationMs / 1000).toFixed(1)}s`,
      )
    },
  })

  if (dryRun) {
    const skipPct = totals.totalWindows > 0 ? ((totals.skippedWindows / totals.totalWindows) * 100).toFixed(1) : '0.0'
    const verseSkipPct = totals.verses > 0 ? (((totals.verses - totals.placeBearingVerses) / totals.verses) * 100).toFixed(1) : '0.0'
    console.log(JSON.stringify({
      dryRun: true,
      editionId: edition.editionId,
      model,
      strategy,
      scope,
      booksRequested: selectedBooks.length,
      booksMatched: totals.books,
      missingBooks: totals.missingBooks,
      chapters: totals.chapters,
      verses: totals.verses,
      placeBearingVerses: totals.placeBearingVerses,
      versesSkippedPct: Number(verseSkipPct),
      totalWindows: totals.totalWindows,
      activeWindows: totals.activeWindows,
      skippedWindows: totals.skippedWindows,
      windowsSkippedPct: Number(skipPct),
      pass1CachedWindows: totals.pass1CacheHits,
      pass1PendingWindows: totals.activeWindows - totals.pass1CacheHits,
      books: bookStats.map((b) => ({
        book: b.book,
        title: b.title,
        chapters: b.chapters,
        verses: b.verses,
        placeBearingVerses: b.placeBearingVerses,
        activeWindows: b.activeWindows,
        totalWindows: b.totalWindows,
        skippedWindows: b.skippedWindows,
        pass1Cached: b.pass1CacheHits,
      })),
    }, null, 2))
    return
  }

  const validation = validateBibleRelationsPack(document)
  if (!validation.ok) {
    throw new Error(`Output validation failed: ${validation.errors.slice(0, 5).join('; ')}`)
  }

  log(
    `DONE: ${document.counts.relations} relations `
    + `(physicalCurrent=${document.counts.physicalCurrent}, physicalFlashback=${document.counts.physicalFlashback}, `
    + `people=${document.counts.people}, places=${document.counts.places}, verses=${document.counts.verses}, books=${document.counts.books}) `
    + `-> ${outPath}`,
  )
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
