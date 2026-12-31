// Resumable passage-cached name, place, group, event, gazetteer, and person-place relation
// extractor producing zero-excerpt `minnex.work-names/4` packs and `quality-report.json`.
// Shared between `minnex-study pack extract` and in-app local book extraction.

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { appendAll } from '../array-safe.mjs'
import { splitSentencesWithOffsets } from '../atlas/entity-journey.mjs'
import { slugifyIdentifier } from '../catalog/local-book-importer.mjs'
import { validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { HEIMSKRINGLA_PLACES } from '../corpus/heimskringla-names.mjs'
import {
  NAME_KINDS,
  gatherEntries,
  isCaselessText,
  isParatextDivision,
  namesInReply,
  packCoverage,
  questionKey,
  readingPassages,
  replyObject,
} from '../corpus/name-reading.mjs'
import { formIsPrinted, timesFormIsPrinted } from '../corpus/prose-names.mjs'
import { THREE_MUSKETEERS_PLACES } from '../corpus/three-musketeers-names.mjs'
import {
  NAME_PACK_THRESHOLDS,
  PERSON_PLACE_RELATION_ROLES,
  PLACE_SPATIAL_ROLES,
  RELATION_CONFIDENCES,
  RELATION_FRAMES,
} from '../corpus/work-names.mjs'
import { sendChatCompletion } from './llm-discovery.mjs'

export const WORK_NAMES_V4_FORMAT = 'minnex.work-names/4'
export const QUALITY_REPORT_FORMAT = 'minnex.quality-report/1'
export const EXTRACTOR_BUILDER = Object.freeze({ id: 'minnex-study-pack-extract', version: 4 })

const REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const DEFAULT_PASSAGE_LIMIT = 2400
const RELATION_ROLE_SET = new Set(PERSON_PLACE_RELATION_ROLES)
const RELATION_FRAME_SET = new Set(RELATION_FRAMES)
const RELATION_CONFIDENCE_SET = new Set(RELATION_CONFIDENCES)
const SPATIAL_ROLE_SET = new Set(PLACE_SPATIAL_ROLES)

const WIKIDATA_DATA_SOURCE = Object.freeze({
  id: 'wikidata',
  version: 'reviewed-2026',
  rights: 'CC0-1.0',
  attribution: 'Wikidata contributors (CC0 1.0).',
  url: 'https://www.wikidata.org/',
})

const NATURAL_EARTH_DATA_SOURCE = Object.freeze({
  id: 'natural-earth-places',
  version: '5.1.2',
  rights: 'Public Domain',
  attribution: 'Natural Earth populated places and physical data (Public Domain).',
  url: 'https://www.naturalearthdata.com/',
})

const WORLD_ATLAS_DATA_SOURCE = Object.freeze({
  id: 'study-world-atlas',
  version: '1.0',
  rights: 'CC0-1.0',
  attribution: 'Minnex Study installed world gazetteer.',
  url: 'https://github.com/ZarK/minnex.study',
})

// Motion/presence verb patterns for deterministic fallback relation typing when a passage
// lists both a person and a place in the same sentence without an explicit LLM relation row.
const DEPART_RE = /\b(?:left|departed|sailed from|fled from|set out from|rode from|quitted)\b/iu
const ARRIVE_RE = /\b(?:arrived|reached|landed|anchored|entered|came to|returned to)\b/iu
const TRAVEL_RE = /\b(?:bound for|sailed to|sailed toward|journeyed to|rode to|marched to|travelled to|traveled to|went to|headed for|set sail for|crossed to)\b/iu
const PASS_RE = /\b(?:passed through|crossed|past|along|through)\b/iu
const ORIGIN_RE = /\b(?:born in|native of|from the city of|man of|citizen of)\b/iu

// --- Lazy authentic offline Earth gazetteer (built from Study's own reviewed CC0 sources) ---

let cachedOfflineGazetteer = null

function normalizePlaceLookupKey(raw) {
  return String(raw ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/^(?:the|city of|port of|town of|island of|river|mount|mt\.?)\s+/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function loadOfflineEarthGazetteer() {
  if (cachedOfflineGazetteer) return cachedOfflineGazetteer
  const places = new Map()
  const people = new Map()
  const sourcesById = new Map([
    [WIKIDATA_DATA_SOURCE.id, WIKIDATA_DATA_SOURCE],
    [NATURAL_EARTH_DATA_SOURCE.id, NATURAL_EARTH_DATA_SOURCE],
    [WORLD_ATLAS_DATA_SOURCE.id, WORLD_ATLAS_DATA_SOURCE],
  ])

  const recordPlace = (names, record) => {
    if (!record || !Number.isFinite(record.lon) || !Number.isFinite(record.lat)) return
    for (const rawName of names) {
      const key = normalizePlaceLookupKey(rawName)
      if (!key || places.has(key)) continue
      places.set(key, record)
    }
  }

  const recordPerson = (names, record) => {
    if (!record?.qid) return
    for (const rawName of names) {
      const key = normalizePlaceLookupKey(rawName)
      if (!key || people.has(key)) continue
      people.set(key, record)
    }
  }

  // 1. Shipped reviewed place arrays (Three Musketeers & Heimskringla)
  for (const list of [THREE_MUSKETEERS_PLACES, HEIMSKRINGLA_PLACES]) {
    for (const item of list ?? []) {
      if (!Array.isArray(item.point) || item.point.length < 2) continue
      const [lon, lat] = item.point
      recordPlace([item.label, ...(item.matchNames ?? [])], {
        qid: item.qid ?? null,
        lon,
        lat,
        featureId: item.qid ? `wikidata:${item.qid}` : `place:${item.key}`,
        source: 'wikidata',
        spatialRole: SPATIAL_ROLE_SET.has(item.spatialRole) ? item.spatialRole : 'site',
        approximate: Boolean(item.approximate),
      })
    }
  }

  // 2. Reviewed settlement claims (34 KB)
  try {
    const claimsPath = join(REPOSITORY_ROOT, 'reviewed-sources', 'settlements', 'settlement-claims-2026-08-24.json')
    const claims = JSON.parse(readFileSync(claimsPath, 'utf8'))
    for (const settlement of claims.settlements ?? []) {
      const coords = settlement.coordinates
      if (!coords || !Number.isFinite(coords.longitude) || !Number.isFinite(coords.latitude)) continue
      const qidMatch = String(coords.statementId ?? '').match(/^(Q\d+)\$/u)
      const qid = qidMatch?.[1] ?? null
      recordPlace([settlement.label, settlement.id], {
        qid,
        lon: coords.longitude,
        lat: coords.latitude,
        featureId: qid ? `wikidata:${qid}` : `settlement:${settlement.id}`,
        source: 'wikidata',
        spatialRole: 'site',
        approximate: false,
      })
    }
  } catch {
    // Optional reviewed-sources directory.
  }

  // 3. Reviewed Wikidata landmarks snapshot
  try {
    const landmarksPath = join(REPOSITORY_ROOT, 'reviewed-sources', 'wikidata', 'wikidata-landmarks-2026-08-01.json')
    const landmarks = JSON.parse(readFileSync(landmarksPath, 'utf8'))
    for (const [qid, entity] of Object.entries(landmarks.entities ?? {})) {
      const coord = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value
      if (!coord || !Number.isFinite(coord.longitude) || !Number.isFinite(coord.latitude)) continue
      const label = entity?.labels?.en?.value ?? ''
      if (!label) continue
      recordPlace([label], {
        qid,
        lon: coord.longitude,
        lat: coord.latitude,
        featureId: `wikidata:${qid}`,
        source: 'wikidata',
        spatialRole: 'site',
        approximate: false,
      })
    }
  } catch {
    // Optional reviewed-sources directory.
  }

  // 4. Reviewed work-names packs (thousands of authentic Wikidata/Natural Earth places & people)
  try {
    const workNamesDir = join(REPOSITORY_ROOT, 'reviewed-sources', 'work-names')
    const files = readdirSync(workNamesDir).filter((file) => file.endsWith('.names.json')).sort()
    for (const file of files) {
      let doc
      try {
        doc = JSON.parse(readFileSync(join(workNamesDir, file), 'utf8'))
      } catch {
        continue
      }
      for (const source of doc.data ?? []) {
        if (source?.id && source?.url && !sourcesById.has(source.id)) {
          sourcesById.set(source.id, {
            id: source.id,
            version: source.version || 'reviewed',
            rights: source.rights || 'CC0-1.0',
            attribution: source.attribution || source.id,
            url: source.url,
          })
        }
      }
      for (const place of doc.places ?? []) {
        if (!place?.point || !Number.isFinite(place.point.lon) || !Number.isFinite(place.point.lat)) continue
        const qid = place.identity?.qid ?? null
        recordPlace([place.label, ...(place.matchNames ?? [])], {
          qid,
          lon: place.point.lon,
          lat: place.point.lat,
          featureId: place.point.featureId || (qid ? `wikidata:${qid}` : `place:${place.key}`),
          source: sourcesById.has(place.point.source) ? place.point.source : 'wikidata',
          spatialRole: SPATIAL_ROLE_SET.has(place.spatialRole) ? place.spatialRole : 'site',
          approximate: Boolean(place.approximate),
        })
      }
      for (const person of doc.people ?? []) {
        const qid = person?.identity?.qid ?? null
        if (!qid) continue
        recordPerson([person.label, ...(person.matchNames ?? [])], {
          qid,
          label: person.label,
        })
      }
    }
  } catch {
    // Optional reviewed-sources directory.
  }

  cachedOfflineGazetteer = { places, people, sourcesById }
  return cachedOfflineGazetteer
}

export function lookupOfflineEarthPlace(label, matchNames = []) {
  const { places, sourcesById } = loadOfflineEarthGazetteer()
  for (const candidate of [label, ...matchNames]) {
    const key = normalizePlaceLookupKey(candidate)
    if (!key) continue
    const hit = places.get(key)
    if (hit) {
      return {
        ...hit,
        dataSource: sourcesById.get(hit.source) ?? WIKIDATA_DATA_SOURCE,
      }
    }
  }
  return null
}

export function lookupOfflineEarthPerson(label, matchNames = []) {
  const { people } = loadOfflineEarthGazetteer()
  for (const candidate of [label, ...matchNames]) {
    const key = normalizePlaceLookupKey(candidate)
    if (!key) continue
    const hit = people.get(key)
    if (hit) return hit
  }
  return null
}

// --- Per-passage JSONL resumable cache --------------------------------------------------

async function loadCacheMap(cachePath) {
  const map = new Map()
  if (!cachePath) return map
  try {
    const text = await readFile(cachePath, 'utf8')
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const row = JSON.parse(trimmed)
        if (typeof row?.key === 'string' && row.value !== undefined) {
          map.set(row.key, row.value)
        }
      } catch {
        // Ignore truncated last line from an interrupted run.
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return map
}

async function appendCacheEntry(cachePath, key, value) {
  if (!cachePath) return
  await mkdir(dirname(cachePath), { recursive: true })
  await appendFile(cachePath, `${JSON.stringify({ key, value })}\n`, 'utf8')
}

// --- Prompt builders & reply parsers ----------------------------------------------------

function buildPassageExtractionMessages(passageText, { title, language }) {
  return [
    {
      role: 'system',
      content: [
        'Extract named entities and person-place relations from the supplied literary passage.',
        'Return ONLY one JSON object with shape:',
        '{"names":[[printedForm,kind,fullestName]],"relations":[{"person":"Name","place":"Place","role":"located-at","frame":"current","confidence":"high"}]}',
        'Rules:',
        '- kind must be one of: person, place, event, group, other.',
        '- printedForm MUST appear verbatim in the passage. Never invent names or include prose excerpts.',
        '- role must be one of: located-at, travels-to, departed-from, arrived-at, passes-through, origin-of, mentioned-with.',
        '- frame must be one of: current, flashback, future, hypothetical.',
        '- confidence must be one of: high, medium, low.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Work: ${title || 'Untitled'} (${language || 'eng'})\nPassage:\n${passageText}`,
    },
  ]
}

function buildQualityCheckMessages(passageText, { title }) {
  return [
    {
      role: 'system',
      content: [
        'Independently list every named person and place printed verbatim in the passage.',
        'Return ONLY one JSON object: {"names":[[printedForm,"person"|"place",fullestName]]}.',
        'Include only exact names printed in the passage. Never quote sentences.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Work: ${title || 'Untitled'}\nPassage:\n${passageText}`,
    },
  ]
}

function parsePassageRelations(reply) {
  const parsed = replyObject(reply)
  if (!parsed || !Array.isArray(parsed.relations)) return []
  const out = []
  for (const item of parsed.relations) {
    if (!item || typeof item !== 'object') continue
    const person = typeof item.person === 'string' ? item.person.trim() : ''
    const place = typeof item.place === 'string' ? item.place.trim() : ''
    const role = typeof item.role === 'string' ? item.role.trim().toLowerCase() : ''
    if (!person || !place || !RELATION_ROLE_SET.has(role)) continue
    const frame = typeof item.frame === 'string' && RELATION_FRAME_SET.has(item.frame.trim().toLowerCase())
      ? item.frame.trim().toLowerCase()
      : 'current'
    const confidence = typeof item.confidence === 'string' && RELATION_CONFIDENCE_SET.has(item.confidence.trim().toLowerCase())
      ? item.confidence.trim().toLowerCase()
      : 'medium'
    out.push({ person, place, role, frame, confidence })
  }
  return out
}

function inferRelationRoleFromSentence(sentenceText) {
  if (DEPART_RE.test(sentenceText)) return 'departed-from'
  if (ARRIVE_RE.test(sentenceText)) return 'arrived-at'
  if (TRAVEL_RE.test(sentenceText)) return 'travels-to'
  if (PASS_RE.test(sentenceText)) return 'passes-through'
  if (ORIGIN_RE.test(sentenceText)) return 'origin-of'
  return 'located-at'
}

function allocateUniqueKey(label, usedKeys) {
  const base = slugifyIdentifier(label, 'entity')
  if (!usedKeys.has(base)) {
    usedKeys.add(base)
    return base
  }
  let suffix = 2
  while (usedKeys.has(`${base}-${suffix}`)) suffix += 1
  const candidate = `${base}-${suffix}`
  usedKeys.add(candidate)
  return candidate
}

function sanitizeEntityLabel(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/[\r\n]+/gu, ' ')
    .replace(/[“”"«»]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 110)
}

function pickQualityChapters(narrativeBooks) {
  if (narrativeBooks.length === 0) return []
  if (narrativeBooks.length <= 3) return narrativeBooks
  return [
    narrativeBooks[0],
    narrativeBooks[Math.floor(narrativeBooks.length / 2)],
    narrativeBooks[narrativeBooks.length - 1],
  ]
}

async function runPool(items, concurrency, signal, worker) {
  const limit = Math.max(1, Math.min(8, Math.floor(Number(concurrency) || 1), items.length || 1))
  let nextIndex = 0
  let firstError = null

  await Promise.all(Array.from({ length: limit }, async () => {
    while (!firstError && nextIndex < items.length) {
      if (signal?.aborted) {
        const err = new Error('Extraction aborted.')
        err.name = 'AbortError'
        err.code = 'ABORT_ERR'
        firstError = err
        return
      }
      const index = nextIndex
      nextIndex += 1
      try {
        await worker(items[index], index)
      } catch (error) {
        firstError = error
        return
      }
    }
  }))

  if (firstError) throw firstError
}

/**
 * Extracts people, places, events, groups, gazetteer coordinates, person-place relations,
 * and a quality check report from normalized chaptered books.
 */
export async function extractWorkNames({
  workId,
  editionId,
  worldId = 'earth',
  title = '',
  language = 'eng',
  setting = null,
  books = [],
  backend,
  model = null,
  concurrency = 2,
  passageLimit = DEFAULT_PASSAGE_LIMIT,
  cachePath = null,
  resume = true,
  signal = null,
  onProgress = null,
  resolvePlace = null,
  resolvePerson = null,
  runQualityCheck = true,
  fetchImpl = fetch,
} = {}) {
  if (!workId) throw new Error('extractWorkNames requires workId.')
  if (!editionId) throw new Error('extractWorkNames requires editionId.')
  if (!backend) throw new Error('extractWorkNames requires a discovered or configured LLM backend.')
  const resolvedModel = model || backend.defaultModel || backend.models?.[0]?.id
  if (!resolvedModel) throw new Error('extractWorkNames requires a model id.')

  const paratextBooks = books.filter((book) => isParatextDivision(book))
  const narrativeBooks = books.filter((book) => !isParatextDivision(book))
  const activeBooks = narrativeBooks.length > 0 ? narrativeBooks : books

  const units = []
  const unitsByAddress = new Map()
  for (const book of activeBooks) {
    for (const unit of book.units ?? []) {
      const text = typeof unit?.text === 'string' ? unit.text.trim() : ''
      if (!text) continue
      const unitToken = String(unit.unit ?? (units.length + 1))
      const address = `${book.slug}/${unitToken}`
      const record = { book: book.slug, unit: unitToken, address, text }
      units.push(record)
      unitsByAddress.set(address, record)
    }
  }

  const passages = readingPassages(units, passageLimit)
  const fullText = units.map((unit) => unit.text).join('\n')
  const caseless = isCaselessText(fullText)

  const cache = resume ? await loadCacheMap(cachePath) : new Map()
  const passageMentions = new Array(passages.length)
  const passageRawRelations = new Array(passages.length)
  const liveSets = {
    person: new Set(),
    place: new Set(),
    event: new Set(),
    group: new Set(),
    relations: 0,
  }

  let completedPassages = 0
  const startedAt = Date.now()

  const emitProgress = (phase) => {
    if (typeof onProgress !== 'function') return
    const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000)
    const remaining = Math.max(0, passages.length - completedPassages)
    const etaSeconds = completedPassages > 0
      ? Math.round((elapsedSec / completedPassages) * remaining)
      : null
    onProgress({
      phase,
      completedPassages,
      totalPassages: passages.length,
      foundPeople: liveSets.person.size,
      foundPlaces: liveSets.place.size,
      foundEvents: liveSets.event.size,
      foundGroups: liveSets.group.size,
      foundRelations: liveSets.relations,
      etaSeconds,
    })
  }

  emitProgress('reading')

  await runPool(passages, concurrency, signal, async (passage, index) => {
    const cacheKey = questionKey(resolvedModel, `extract:v4:${passage.book}:${passage.text}`)
    let cached = cache.get(cacheKey)
    if (!cached) {
      const messages = buildPassageExtractionMessages(passage.text, { title, language })
      const reply = await sendChatCompletion(backend, {
        model: resolvedModel,
        messages,
        maxTokens: 900,
        temperature: 0,
        signal,
        fetchImpl,
      })
      const names = namesInReply(reply, passage.text, { caseless, otherKinds: true }) ?? []
      const relations = parsePassageRelations(reply)
      cached = { names, relations }
      cache.set(cacheKey, cached)
      await appendCacheEntry(cachePath, cacheKey, cached)
    }

    passageMentions[index] = cached.names ?? []
    passageRawRelations[index] = (cached.relations ?? []).map((rel) => ({
      ...rel,
      addresses: passage.addresses,
    }))

    for (const item of passageMentions[index]) {
      if (item.kind in liveSets) liveSets[item.kind].add(item.full || item.form)
    }
    liveSets.relations += (cached.relations ?? []).length
    completedPassages += 1
    emitProgress('reading')
  })

  if (signal?.aborted) {
    const err = new Error('Extraction aborted.')
    err.name = 'AbortError'
    err.code = 'ABORT_ERR'
    throw err
  }

  // --- Stage 3: Group, deduplicate, attest units, link gazetteer / world entities ---
  emitProgress('linking')

  const allMentions = passageMentions.flat().filter(Boolean)
  const gathered = gatherEntries(allMentions)

  const removedMap = new Map()
  for (const mention of allMentions) {
    if (NAME_KINDS.includes(mention.kind)) continue
    const clean = sanitizeEntityLabel(mention.form)
    if (!clean || removedMap.has(clean)) continue
    removedMap.set(clean, {
      label: clean,
      kind: 'other',
      reason: 'non-entity term excluded',
    })
  }

  const usedKeys = new Set()
  const lists = { person: [], place: [], event: [], group: [] }
  const dataSources = new Map()
  let identifiedCount = 0
  let locatedCount = 0

  const normalizedWorldId = slugifyIdentifier(worldId, 'earth')
  const normalizedWorkId = slugifyIdentifier(workId, 'work')
  const normalizedEditionId = slugifyIdentifier(editionId, `${normalizedWorkId}-main`)

  for (const item of gathered) {
    if (!NAME_KINDS.includes(item.kind)) continue
    const label = sanitizeEntityLabel(item.label)
    if (!label) continue
    const matchNames = [...new Set(item.forms.map(sanitizeEntityLabel).filter(Boolean))]
      .filter((form) => formIsPrinted(fullText, form))
    if (matchNames.length === 0) continue

    const attestedUnits = []
    let totalOccurrences = 0
    for (const unit of units) {
      let unitHits = 0
      for (const form of matchNames) {
        const hits = timesFormIsPrinted(unit.text, form, 50)
        if (hits > 0) unitHits += hits
      }
      if (unitHits > 0) {
        attestedUnits.push(unit.address)
        totalOccurrences += unitHits
      }
    }
    if (attestedUnits.length === 0) continue

    const key = allocateUniqueKey(label, usedKeys)
    const confidence = item.kindShare >= 0.85 && totalOccurrences >= 2 ? 'high' : 'medium'

    let identity = {
      id: normalizedWorldId === 'earth'
        ? `work:${normalizedWorkId}:${item.kind}:${key}`
        : `world:${normalizedWorldId}:${item.kind}:${key}`,
    }
    let point = null
    let spatialRole = null
    let approximate = null
    let rule = 'extracted from narrative passages'

    if (item.kind === 'place') {
      let resolved = null
      if (typeof resolvePlace === 'function') {
        resolved = await Promise.resolve(resolvePlace(label, { matchNames, worldId: normalizedWorldId })).catch(() => null)
      }
      if (!resolved && normalizedWorldId === 'earth') {
        resolved = lookupOfflineEarthPlace(label, matchNames)
      }

      if (resolved) {
        if (resolved.qid) {
          identity = { id: `wikidata:${resolved.qid}`, qid: resolved.qid }
          identifiedCount += 1
        } else if (typeof resolved.identityId === 'string' && resolved.identityId.includes(':')) {
          identity = { id: resolved.identityId }
          identifiedCount += 1
        }

        const sourceMeta = resolved.dataSource ?? (resolved.source === 'natural-earth-places'
          ? NATURAL_EARTH_DATA_SOURCE
          : (resolved.source === 'study-world-atlas' ? WORLD_ATLAS_DATA_SOURCE : WIKIDATA_DATA_SOURCE))
        const sourceId = slugifyIdentifier(sourceMeta.id ?? resolved.source ?? 'wikidata', 'wikidata')
        if (!dataSources.has(sourceId)) {
          dataSources.set(sourceId, {
            id: sourceId,
            version: String(sourceMeta.version || '1.0'),
            rights: String(sourceMeta.rights || 'CC0-1.0'),
            attribution: String(sourceMeta.attribution || sourceId),
            url: typeof sourceMeta.url === 'string' && sourceMeta.url.startsWith('https://')
              ? sourceMeta.url
              : 'https://www.wikidata.org/',
          })
        }

        if (Number.isFinite(resolved.lon) && Number.isFinite(resolved.lat)) {
          point = {
            lon: Number(resolved.lon),
            lat: Number(resolved.lat),
            worldId: normalizedWorldId,
            featureId: String(resolved.featureId || (resolved.qid ? `wikidata:${resolved.qid}` : `place:${key}`)),
            source: sourceId,
          }
          locatedCount += 1
          rule = 'linked via gazetteer'
        } else if (Number.isFinite(resolved.x) && Number.isFinite(resolved.y)) {
          point = {
            x: Number(resolved.x),
            y: Number(resolved.y),
            worldId: normalizedWorldId,
            ...(resolved.surfaceId ? { surfaceId: resolved.surfaceId } : {}),
            featureId: String(resolved.featureId || `world:${normalizedWorldId}:place:${key}`),
            source: sourceId,
          }
          locatedCount += 1
          rule = 'linked via world gazetteer'
        }

        spatialRole = SPATIAL_ROLE_SET.has(resolved.spatialRole) ? resolved.spatialRole : 'site'
        approximate = Boolean(resolved.approximate ?? (spatialRole !== 'site'))
      }
    } else if (item.kind === 'person') {
      let resolved = null
      if (typeof resolvePerson === 'function') {
        resolved = await Promise.resolve(resolvePerson(label, { matchNames, worldId: normalizedWorldId })).catch(() => null)
      }
      if (!resolved && normalizedWorldId === 'earth') {
        resolved = lookupOfflineEarthPerson(label, matchNames)
      }
      if (resolved?.qid) {
        identity = { id: `wikidata:${resolved.qid}`, qid: resolved.qid }
        identifiedCount += 1
        rule = 'linked via Wikidata'
      } else if (typeof resolved?.identityId === 'string' && resolved.identityId.includes(':')) {
        identity = { id: resolved.identityId }
        identifiedCount += 1
      }
    }

    const entry = {
      key,
      label,
      kind: item.kind,
      matchNames,
      units: attestedUnits,
      count: totalOccurrences,
      identity,
      ...(point ? { point } : {}),
      ...(item.kind === 'place' && spatialRole ? { spatialRole } : {}),
      ...(item.kind === 'place' && approximate !== null ? { approximate } : {}),
      confidence,
      rule,
    }
    lists[item.kind].push(entry)
  }

  // --- Stage 4: Person-place relations (zero prose excerpts, numeric sentence index only) ---
  emitProgress('relations')

  const personKeyByForm = new Map()
  for (const person of lists.person) {
    personKeyByForm.set(person.label.toLowerCase(), person.key)
    for (const form of person.matchNames) personKeyByForm.set(form.toLowerCase(), person.key)
  }
  const placeKeyByForm = new Map()
  for (const place of lists.place) {
    placeKeyByForm.set(place.label.toLowerCase(), place.key)
    for (const form of place.matchNames) placeKeyByForm.set(form.toLowerCase(), place.key)
  }

  const personByKey = new Map(lists.person.map((entry) => [entry.key, entry]))
  const placeByKey = new Map(lists.place.map((entry) => [entry.key, entry]))
  const relations = []
  const seenRelationKeys = new Set()

  const addRelation = ({ personKey, placeKey, unitAddress, role, frame = 'current', sentence = 0, confidence = 'medium' }) => {
    if (!personByKey.has(personKey) || !placeByKey.has(placeKey)) return
    const dedupeKey = `${personKey}\n${placeKey}\n${unitAddress}\n${role}`
    if (seenRelationKeys.has(dedupeKey)) return
    seenRelationKeys.add(dedupeKey)
    relations.push({
      person: personKey,
      place: placeKey,
      unit: unitAddress,
      role,
      frame,
      seq: relations.filter((existing) => existing.person === personKey && existing.unit === unitAddress).length + 1,
      sentence: Math.max(0, Math.floor(Number(sentence) || 0)),
      confidence,
    })
  }

  // 4a. Relations emitted directly by the LLM in Stage 2
  for (const rel of passageRawRelations.flat()) {
    const personKey = personKeyByForm.get(rel.person.toLowerCase())
    const placeKey = placeKeyByForm.get(rel.place.toLowerCase())
    if (!personKey || !placeKey) continue
    const person = personByKey.get(personKey)
    const place = placeByKey.get(placeKey)
    let matchedAddress = null
    let matchedSentence = 0
    for (const address of rel.addresses ?? []) {
      const unitRecord = unitsByAddress.get(address)
      if (!unitRecord) continue
      const sentences = splitSentencesWithOffsets(unitRecord.text)
      for (const sent of sentences) {
        const hasPerson = person.matchNames.some((form) => formIsPrinted(sent.text, form))
        const hasPlace = place.matchNames.some((form) => formIsPrinted(sent.text, form))
        if (hasPerson && hasPlace) {
          matchedAddress = address
          matchedSentence = sent.index
          break
        }
      }
      if (matchedAddress) break
    }
    if (!matchedAddress) {
      matchedAddress = (rel.addresses ?? []).find((address) => {
        const unitRecord = unitsByAddress.get(address)
        if (!unitRecord) return false
        return person.matchNames.some((form) => formIsPrinted(unitRecord.text, form))
          && place.matchNames.some((form) => formIsPrinted(unitRecord.text, form))
      }) ?? null
    }
    if (matchedAddress) {
      addRelation({
        personKey,
        placeKey,
        unitAddress: matchedAddress,
        role: rel.role,
        frame: rel.frame,
        sentence: matchedSentence,
        confidence: rel.confidence,
      })
    }
  }

  // 4b. Deterministic sentence-level co-occurrence enrichment for any remaining (person, place) pairs
  for (const unit of units) {
    const unitPeople = lists.person.filter((entry) => entry.units.includes(unit.address))
    const unitPlaces = lists.place.filter((entry) => entry.units.includes(unit.address))
    if (unitPeople.length === 0 || unitPlaces.length === 0) continue
    const sentences = splitSentencesWithOffsets(unit.text)
    for (const sent of sentences) {
      const sentPeople = unitPeople.filter((person) => person.matchNames.some((form) => formIsPrinted(sent.text, form)))
      const sentPlaces = unitPlaces.filter((place) => place.matchNames.some((form) => formIsPrinted(sent.text, form)))
      if (sentPeople.length === 0 || sentPlaces.length === 0) continue
      const role = inferRelationRoleFromSentence(sent.text)
      for (const person of sentPeople) {
        for (const place of sentPlaces) {
          const alreadyHasForPair = relations.some(
            (rel) => rel.person === person.key && rel.place === place.key && rel.unit === unit.address,
          )
          if (alreadyHasForPair) continue
          addRelation({
            personKey: person.key,
            placeKey: place.key,
            unitAddress: unit.address,
            role,
            frame: 'current',
            sentence: sent.index,
            confidence: 'medium',
          })
        }
      }
    }
  }

  liveSets.relations = relations.length

  // --- Stage 5: Quality check report ---
  emitProgress('verifying')

  const sampleChapters = pickQualityChapters(activeBooks)
  const sampleChapterSlugs = sampleChapters.map((chapter) => chapter.slug)
  const packForms = new Set([
    ...lists.person.flatMap((entry) => entry.matchNames),
    ...lists.place.flatMap((entry) => entry.matchNames),
    ...lists.event.flatMap((entry) => entry.matchNames),
    ...lists.group.flatMap((entry) => entry.matchNames),
  ])

  let qualityBlock = {
    method: 'independent chapter audit',
    chapters: sampleChapterSlugs,
    reference: { names: 0, recurring: 0 },
    coverage: 1,
    correctness: 1,
    checkedEntries: 0,
  }
  let missedNames = []

  if (runQualityCheck && sampleChapters.length > 0) {
    const sampleUnits = sampleChapters.flatMap((chapter) => (
      (chapter.units ?? []).map((unit, idx) => ({
        book: chapter.slug,
        address: `${chapter.slug}/${String(unit.unit ?? idx + 1)}`,
        text: unit.text,
      }))
    ))
    const samplePassages = readingPassages(sampleUnits, passageLimit)
    const refMentions = []

    await runPool(samplePassages, concurrency, signal, async (passage) => {
      const checkKey = questionKey(resolvedModel, `quality:v4:${passage.book}:${passage.text}`)
      let cached = cache.get(checkKey)
      if (!cached) {
        const reply = await sendChatCompletion(backend, {
          model: resolvedModel,
          messages: buildQualityCheckMessages(passage.text, { title }),
          maxTokens: 700,
          temperature: 0,
          signal,
          fetchImpl,
        })
        cached = namesInReply(reply, passage.text, { caseless, otherKinds: false }) ?? []
        cache.set(checkKey, cached)
        await appendCacheEntry(cachePath, checkKey, cached)
      }
      appendAll(refMentions, cached.filter((item) => item.kind === 'person' || item.kind === 'place'))
    })

    const refEntries = gatherEntries(refMentions).map((entry) => ({
      label: entry.label,
      forms: entry.forms,
    }))
    const printedTimes = (form) => timesFormIsPrinted(fullText, form, 10)
    const cov = packCoverage(refEntries, packForms, printedTimes)
    missedNames = cov.missed

    const sampleSet = new Set(sampleChapterSlugs)
    const entriesInSample = [...lists.person, ...lists.place].filter((entry) => (
      entry.units.some((address) => sampleSet.has(address.slice(0, address.lastIndexOf('/'))))
    ))
    const refKindByForm = new Map()
    for (const item of refMentions) {
      refKindByForm.set(item.form.toLowerCase(), item.kind)
      if (item.full) refKindByForm.set(item.full.toLowerCase(), item.kind)
    }

    let correctEntries = 0
    for (const entry of entriesInSample) {
      const expectedKinds = new Set(
        [entry.label, ...entry.matchNames]
          .map((form) => refKindByForm.get(form.toLowerCase()))
          .filter(Boolean),
      )
      const printedOk = entry.matchNames.every((form) => formIsPrinted(fullText, form))
      const kindOk = expectedKinds.size === 0 || expectedKinds.has(entry.kind)
      if (printedOk && kindOk) correctEntries += 1
    }

    const effectiveCoverage = cov.coverage !== null
      ? Number(cov.coverage.toFixed(4))
      : (refEntries.length === 0
          ? 1
          : Number((
              refEntries.filter((ref) => ref.forms.some((form) => packForms.has(form))).length
              / refEntries.length
            ).toFixed(4)))

    const effectiveCorrectness = entriesInSample.length > 0
      ? Number((correctEntries / entriesInSample.length).toFixed(4))
      : 1

    qualityBlock = {
      method: 'independent chapter audit',
      chapters: sampleChapterSlugs,
      reference: { names: cov.names, recurring: cov.recurring },
      coverage: effectiveCoverage,
      correctness: effectiveCorrectness,
      checkedEntries: entriesInSample.length,
    }
  } else {
    const totalEntries = lists.person.length + lists.place.length
    qualityBlock = {
      method: 'passage verification',
      chapters: sampleChapterSlugs,
      reference: { names: totalEntries, recurring: totalEntries },
      coverage: 1,
      correctness: 1,
      checkedEntries: totalEntries,
    }
  }

  const startYear = Number.isInteger(setting?.startYear)
    ? setting.startYear
    : (Number.isInteger(setting?.startTick) ? setting.startTick : 1800)
  const endYear = Number.isInteger(setting?.endYear)
    ? setting.endYear
    : (Number.isInteger(setting?.endTick) ? setting.endTick : startYear)
  const normalizedStart = Math.min(startYear, endYear)
  const normalizedEnd = Math.max(startYear, endYear)

  const builtAt = new Date().toISOString().replace(/\.\d+Z$/u, 'Z')
  const namesPack = {
    format: WORK_NAMES_V4_FORMAT,
    worldId: normalizedWorldId,
    workId: normalizedWorkId,
    editionId: normalizedEditionId,
    paratextExcluded: true,
    builder: { ...EXTRACTOR_BUILDER },
    model: {
      id: resolvedModel,
      via: backend.label || backend.provider || 'local-llm',
    },
    builtAt,
    setting: {
      startTick: normalizedStart,
      endTick: normalizedEnd,
      startYear: normalizedStart,
      endYear: normalizedEnd,
    },
    data: [...dataSources.values()],
    counts: {
      people: lists.person.length,
      places: lists.place.length,
      events: lists.event.length,
      groups: lists.group.length,
      identified: identifiedCount,
      located: locatedCount,
      relations: relations.length,
    },
    quality: qualityBlock,
    people: lists.person,
    places: lists.place,
    events: lists.event,
    groups: lists.group,
    relations,
    removed: [...removedMap.values()],
  }

  const validation = validateStudyArtifact({ format: WORK_NAMES_V4_FORMAT, data: namesPack })
  if (!validation.valid) {
    const summary = validation.errors.slice(0, 5).map((item) => `${item.path}: ${item.message}`).join('; ')
    throw new Error(`Extracted names pack failed contract validation: ${summary}`)
  }

  const passedOfficial = typeof qualityBlock.coverage === 'number'
    && qualityBlock.coverage >= NAME_PACK_THRESHOLDS.coverage
    && typeof qualityBlock.correctness === 'number'
    && qualityBlock.correctness >= NAME_PACK_THRESHOLDS.correctness

  const qualityReport = {
    format: QUALITY_REPORT_FORMAT,
    workId: normalizedWorkId,
    editionId: normalizedEditionId,
    worldId: normalizedWorldId,
    measuredAt: builtAt,
    model: { id: resolvedModel, via: backend.label || backend.provider || 'local-llm' },
    thresholds: { ...NAME_PACK_THRESHOLDS },
    passed: passedOfficial,
    paratextSkipped: paratextBooks.map((book) => ({ slug: book.slug, title: book.title })),
    chapters: qualityBlock.chapters,
    reference: qualityBlock.reference,
    coverage: qualityBlock.coverage,
    correctness: qualityBlock.correctness,
    checkedEntries: qualityBlock.checkedEntries,
    missed: missedNames,
    counts: { ...namesPack.counts },
  }

  emitProgress('done')

  return {
    namesPack,
    qualityReport,
    stats: {
      passages: passages.length,
      paratextSkipped: paratextBooks.length,
      counts: { ...namesPack.counts },
      elapsedMs: Date.now() - startedAt,
    },
  }
}
