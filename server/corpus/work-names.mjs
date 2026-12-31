// Name packs: the people, places, events and groups a Work's text names, each with the exact forms the
// text prints, built from the text itself by the scripts in scripts/data. A pack is an asset of its Work's
// corpus resource (asset id `names`): it is downloaded, validated, updated and removed together with the
// text, and read through the resource store with the edition it was built from. It is the same kind of
// claim list the reviewed books carry (Three Musketeers, Heimskringla), so reading, the graph and the atlas
// read it through the paths they already have, with no code per book.

import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { appendAll } from '../array-safe.mjs'
import { REVIEWED_BOOK_PERSON_CORRECTIONS, REVIEWED_BOOK_PERSON_ITEMS } from '../lineage/lineage-people.mjs'
import { legacyQidOf, normalizeIdentityObject } from './entity-ids.mjs'
import { annotateWithClaims, formIsPrinted, isNameForm } from './prose-names.mjs'

export const NAME_PACK_FORMAT = 'memex.work-names/2'
export const NAME_PACK_FORMAT_V2 = 'memex.work-names/2'
export const NAME_PACK_FORMAT_V3 = 'minnex.work-names/3'
export const NAME_PACK_FORMAT_V4 = 'minnex.work-names/4'
export const NAME_PACK_FORMATS = Object.freeze([NAME_PACK_FORMAT_V2, NAME_PACK_FORMAT_V3, NAME_PACK_FORMAT_V4, 'memex.work-names/3'])
const ACCEPTED_FORMATS = new Set(NAME_PACK_FORMATS)
export const NAME_PACK_ASSET_ID = 'names'
export const NAME_PACK_BUILDER = Object.freeze({ id: 'memex-work-names', version: 2 })
export const NAME_PACK_BUILDER_V3 = Object.freeze({ id: 'minnex-work-names', version: 3 })
export const NAME_PACK_BUILDER_V4 = Object.freeze({ id: 'minnex-work-names', version: 4 })
export const NAME_PACK_SOURCE = Object.freeze({ id: 'work-names', label: 'Names found in the text', kind: 'book' })
// A name a pack keeps with no identity: found in the text, claimed to be nothing more.
export const NAMED_IN_TEXT = 'named in the text'

export const PLACE_SPATIAL_ROLES = Object.freeze(['site', 'river', 'sea', 'region', 'country', 'island', 'sector', 'station', 'room'])
const SPATIAL_ROLE_SET = new Set(PLACE_SPATIAL_ROLES)
const EXACT_SPATIAL_ROLES = new Set(['site', 'station', 'room'])
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
export const PERSON_PLACE_RELATION_ROLES = Object.freeze([
  'located-at',
  'travels-to',
  'departed-from',
  'arrived-at',
  'passes-through',
  'origin-of',
  'mentioned-with',
])
const RELATION_ROLE_SET = new Set(PERSON_PLACE_RELATION_ROLES)
export const RELATION_FRAMES = Object.freeze(['current', 'flashback', 'future', 'hypothetical'])
const RELATION_FRAME_SET = new Set(RELATION_FRAMES)
export const RELATION_CONFIDENCES = Object.freeze(['high', 'medium', 'low'])
const RELATION_CONFIDENCE_SET = new Set(RELATION_CONFIDENCES)

// What a pack must reach to be released (M7 requirements 17 and 18): of the names an independent reading of
// three chapters lists that occur three or more times in the work, the share the pack holds; of the pack's
// entries in those chapters, the share that are right in kind and in identity or location.
export const NAME_PACK_THRESHOLDS = Object.freeze({ coverage: 0.9, correctness: 0.95 })

// The quality block of a pack converted from format 1, which was never measured. Only such a pack may carry it.
export const NOT_MEASURED = Object.freeze({ method: 'not measured', chapters: Object.freeze([]), reference: Object.freeze({ names: 0, recurring: 0 }), coverage: null, correctness: null, checkedEntries: 0 })
const CONVERTED_FORMAT = 'memex.work-names/1'

/** The entry lists of a pack and the kind every entry of each list has. */
export const NAME_PACK_LISTS = Object.freeze({ people: 'person', places: 'place', events: 'event', groups: 'group' })

// A pack carries no text from the book beyond the names it prints: no field may hold a passage.
const EXCERPT_FIELDS = new Set(['excerpt', 'excerpts', 'quote', 'quotes', 'context', 'contexts', 'snippet', 'snippets', 'passage', 'passages', 'sentence', 'sentences', 'text'])

const isText = (value) => typeof value === 'string' && value.trim().length > 0
const isWholeNumber = (value, minimum = 0) => Number.isInteger(value) && value >= minimum
const isShare = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/u.test(value) && Number.isFinite(Date.parse(value))
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// A v3 person–place relation may carry a numeric 0-based sentence index (`sentence: 0`), never prose text.
const isRelationSentenceIndex = (path, key, item) => key === 'sentence' && /^pack\.relations\[\d+\]$/u.test(path) && isWholeNumber(item, 0)

function excerptFieldIn(rootValue, rootPath) {
  const stack = [[rootValue, rootPath]]
  while (stack.length > 0) {
    const [value, path] = stack.pop()
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) {
        stack.push([value[index], `${path}[${index}]`])
      }
      continue
    }
    if (!isRecord(value)) continue
    const entries = Object.entries(value)
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const [key, item] = entries[index]
      if (EXCERPT_FIELDS.has(key) && !isRelationSentenceIndex(path, key, item)) return `${path}.${key}`
      stack.push([item, `${path}.${key}`])
    }
  }
  return null
}

function qualityProblems(pack) {
  const quality = pack.quality
  if (!isRecord(quality)) return ['no quality block']
  if (pack.format === NAME_PACK_FORMAT_V4) {
    const problems = []
    if (!isText(quality.method)) problems.push('quality has no method')
    if (quality.chapters !== undefined && (!Array.isArray(quality.chapters) || !quality.chapters.every(isText))) {
      problems.push('quality chapters must be text entries')
    }
    if (quality.reference !== undefined && (!isRecord(quality.reference) || !isWholeNumber(quality.reference.names) || !isWholeNumber(quality.reference.recurring) || quality.reference.recurring > quality.reference.names)) {
      problems.push('quality has no reference counts')
    }
    if (quality.checkedEntries !== undefined && !isWholeNumber(quality.checkedEntries, 0)) {
      problems.push('quality checkedEntries is not a whole number')
    }
    if (quality.coverage !== undefined && quality.coverage !== null && !isShare(quality.coverage)) {
      problems.push('quality coverage is not a share')
    }
    if (quality.correctness !== undefined && quality.correctness !== null && !isShare(quality.correctness)) {
      problems.push('quality correctness is not a share')
    }
    return problems
  }
  if (quality.method === NOT_MEASURED.method) {
    // Only a pack converted from format 1 says it was not measured; a pack built now is measured or not released.
    if (pack.convertedFrom?.format !== CONVERTED_FORMAT) return ['quality not measured, and the pack is not a converted format 1 pack']
    return quality.coverage === null && quality.correctness === null ? [] : ['quality not measured but gives numbers']
  }
  const problems = []
  if (!isText(quality.method)) problems.push('quality has no method')
  if (quality.narrativeChapters !== undefined && !isWholeNumber(quality.narrativeChapters, 1)) {
    problems.push('quality narrativeChapters is not a positive whole number')
  }
  const requiredChapters = isWholeNumber(quality.narrativeChapters, 1) ? Math.min(3, quality.narrativeChapters) : 3
  if (!Array.isArray(quality.chapters) || quality.chapters.length < requiredChapters || !quality.chapters.every(isText)) {
    problems.push('quality names fewer than three chapters')
  }
  if (!isRecord(quality.reference) || !isWholeNumber(quality.reference.names) || !isWholeNumber(quality.reference.recurring) || quality.reference.recurring > quality.reference.names) problems.push('quality has no reference counts')
  if (!isWholeNumber(quality.checkedEntries, 1)) problems.push('quality checked no entries')
  if (!isShare(quality.coverage)) problems.push('quality coverage is not a share')
  else if (quality.coverage < NAME_PACK_THRESHOLDS.coverage) problems.push(`coverage ${quality.coverage} is below ${NAME_PACK_THRESHOLDS.coverage}`)
  if (!isShare(quality.correctness)) problems.push('quality correctness is not a share')
  else if (quality.correctness < NAME_PACK_THRESHOLDS.correctness) problems.push(`correctness ${quality.correctness} is below ${NAME_PACK_THRESHOLDS.correctness}`)
  return problems
}

function normalizePackPoint(point, { isV4 = false, packWorldId = 'earth' } = {}) {
  if (!isRecord(point)) return null
  if (!isText(point.featureId)) return null
  if (point.worldId !== undefined && (!isText(point.worldId) || !SLUG_RE.test(point.worldId))) return null
  if (point.surfaceId !== undefined && (!isText(point.surfaceId) || !SLUG_RE.test(point.surfaceId))) return null
  if (point.levelId !== undefined && (!isText(point.levelId) || !SLUG_RE.test(point.levelId))) return null
  if (point.crs !== undefined && point.crs !== 'spherical-lonlat' && point.crs !== 'planar-bounds') return null

  const hasLonLat = typeof point.lon === 'number' && typeof point.lat === 'number' && Number.isFinite(point.lon) && Number.isFinite(point.lat)
  const hasXY = typeof point.x === 'number' && typeof point.y === 'number' && Number.isFinite(point.x) && Number.isFinite(point.y)
  if (!hasLonLat && !hasXY) return null
  if (hasXY && !hasLonLat && !isV4 && !(point.worldId && point.worldId !== 'earth') && point.crs !== 'planar-bounds') {
    return null
  }

  const effectiveWorldId = point.worldId ?? packWorldId ?? 'earth'
  const planarAllowed = (effectiveWorldId && effectiveWorldId !== 'earth') || point.crs === 'planar-bounds'
  const coordX = hasXY ? point.x : point.lon
  const coordY = hasXY ? point.y : point.lat

  if (hasLonLat && hasXY && (point.lon !== point.x || point.lat !== point.y)) return null
  if (!planarAllowed && (Math.abs(coordX) > 180 || Math.abs(coordY) > 90)) return null

  return {
    ...point,
    lon: coordX,
    lat: coordY,
    x: coordX,
    y: coordY,
  }
}

function entryProblems(list, kind, entries, dataIds, keys, { isV4 = false, packWorldId = 'earth' } = {}) {
  const problems = []
  for (const [index, entry] of entries.entries()) {
    const at = `${list}[${index}]`
    if (!isRecord(entry)) {
      problems.push(`${at} is not an object`)
      continue
    }
    if (!isText(entry.key)) problems.push(`${at} has no key`)
    else if (keys.has(entry.key)) problems.push(`${at} repeats the key ${entry.key}`)
    else keys.add(entry.key)
    if (!isText(entry.label)) problems.push(`${at} has no label`)
    if (entry.kind !== kind) problems.push(`${at} is not a ${kind}`)
    if (!Array.isArray(entry.matchNames) || entry.matchNames.length === 0 || !entry.matchNames.every(isText)) problems.push(`${at} has no printed forms`)
    // A phrase that is not the entry holds one of its printed forms, or it could never win over it.
    if (entry.notNames !== undefined && !(Array.isArray(entry.notNames) && entry.notNames.every((phrase) => typeof phrase === 'string' && Array.isArray(entry.matchNames) && entry.matchNames.some((form) => phrase.length > form.length && formIsPrinted(phrase, form))))) problems.push(`${at} has a phrase that is not built on a printed form`)
    const hasUnits = Array.isArray(entry.units) && entry.units.length > 0 && entry.units.every(isText)
    if (!hasUnits && !isWholeNumber(entry.count, 1)) problems.push(`${at} has neither units nor a count`)
    if (entry.identity !== undefined) {
      if (isV4) {
        if (!normalizeIdentityObject(entry.identity)) problems.push(`${at} has an identity that is not a canonical entity id`)
      } else if (!(isRecord(entry.identity) && typeof entry.identity.qid === 'string' && /^Q\d+$/u.test(entry.identity.qid))) {
        problems.push(`${at} has an identity that is not a Wikidata item`)
      }
    }
    if (entry.point !== undefined) {
      const normalizedPoint = normalizePackPoint(entry.point, { isV4, packWorldId })
      if (!normalizedPoint) problems.push(`${at} has a point that is not a location`)
      else if (!dataIds.has(entry.point.source)) problems.push(`${at} has a point whose source the pack does not credit`)
    }
    if (entry.spatialRole !== undefined) {
      if (kind !== 'place') problems.push(`${at} has spatialRole on a ${kind}`)
      else if (!SPATIAL_ROLE_SET.has(entry.spatialRole)) problems.push(`${at} has an unknown spatialRole ${entry.spatialRole}`)
    }
    if (entry.approximate !== undefined) {
      if (kind !== 'place') problems.push(`${at} has approximate on a ${kind}`)
      else if (typeof entry.approximate !== 'boolean') problems.push(`${at} has approximate that is not a boolean`)
    }
    if (!isText(entry.confidence)) problems.push(`${at} has no confidence`)
    if (!isText(entry.rule)) problems.push(`${at} has no rule`)
  }
  return problems
}

function relationProblems(relations, personKeys, placeKeys) {
  if (!Array.isArray(relations)) return ['relations is not a list']
  const problems = []
  for (const [index, rel] of relations.entries()) {
    const at = `relations[${index}]`
    if (!isRecord(rel)) {
      problems.push(`${at} is not an object`)
      continue
    }
    if (!isText(rel.person)) problems.push(`${at} has no person`)
    else if (personKeys && !personKeys.has(rel.person)) problems.push(`${at} names an unknown person ${rel.person}`)
    if (!isText(rel.place)) problems.push(`${at} has no place`)
    else if (placeKeys && !placeKeys.has(rel.place)) problems.push(`${at} names an unknown place ${rel.place}`)
    if (!isText(rel.unit)) problems.push(`${at} has no unit`)
    if (!RELATION_ROLE_SET.has(rel.role)) problems.push(`${at} has an unknown role ${rel.role}`)
    if (rel.frame !== undefined && !RELATION_FRAME_SET.has(rel.frame)) problems.push(`${at} has an unknown frame ${rel.frame}`)
    if (rel.seq !== undefined && !(Number.isSafeInteger(rel.seq) && rel.seq >= 1)) problems.push(`${at} has a seq that is not a positive integer`)
    if (rel.sentence !== undefined && !isWholeNumber(rel.sentence, 0)) problems.push(`${at} has a sentence index that is not a whole number`)
    if (rel.confidence !== undefined && !RELATION_CONFIDENCE_SET.has(rel.confidence)) problems.push(`${at} has an unknown confidence ${rel.confidence}`)
    if (rel.start !== undefined && !isWholeNumber(rel.start, 0)) problems.push(`${at} has a start offset that is not a whole number`)
    if (rel.end !== undefined && !isWholeNumber(rel.end, 0)) problems.push(`${at} has an end offset that is not a whole number`)
    if (isWholeNumber(rel.start, 0) && isWholeNumber(rel.end, 0) && rel.end < rel.start) problems.push(`${at} has an end offset before its start`)
  }
  return problems
}

function settingHasValidSpan(setting, isV4) {
  if (!isRecord(setting)) return false
  const hasYears = Number.isInteger(setting.startYear) && Number.isInteger(setting.endYear)
  const hasTicks = Number.isInteger(setting.startTick) && Number.isInteger(setting.endTick)
  if (!isV4) return hasYears && setting.startYear <= setting.endYear
  if (!hasYears && !hasTicks) return false
  if (hasYears && setting.startYear > setting.endYear) return false
  if (hasTicks && setting.startTick > setting.endTick) return false
  return true
}

/** What is wrong with a pack, as a list of problems; an empty list means it can be released and read. */
export function validatePack(pack) {
  if (!isRecord(pack)) return ['not an object']
  const problems = []
  const isV4 = pack.format === NAME_PACK_FORMAT_V4
  const packWorldId = isText(pack.worldId) ? pack.worldId : 'earth'
  if (!ACCEPTED_FORMATS.has(pack.format)) problems.push(`format ${pack.format}`)
  if (pack.worldId !== undefined && (!isText(pack.worldId) || !SLUG_RE.test(pack.worldId))) problems.push('worldId is not a valid slug')
  if (!isText(pack.workId)) problems.push('no workId')
  if (!isText(pack.editionId)) problems.push('no editionId')
  if (!isRecord(pack.builder) || !isText(pack.builder.id) || !isWholeNumber(pack.builder.version, 2)) problems.push('no builder and version')
  if (!isV4 || pack.model !== undefined) {
    if (!isRecord(pack.model) || !isText(pack.model.id) || !isText(pack.model.via)) problems.push('no model')
  }
  if (!isDate(pack.builtAt)) problems.push('no build date')
  if (!settingHasValidSpan(pack.setting, isV4)) problems.push('no setting years')
  if (pack.paratextExcluded !== undefined && typeof pack.paratextExcluded !== 'boolean') problems.push('paratextExcluded is not a boolean')
  const dataIds = new Set()
  if (!Array.isArray(pack.data)) problems.push('data is not a list')
  else {
    for (const [index, source] of pack.data.entries()) {
      // Every data source says its version, its rights and how it is credited (M7 requirement 14).
      if (!isRecord(source) || !['id', 'version', 'rights', 'attribution', 'url'].every((field) => isText(source[field]))) problems.push(`data[${index}] does not give its id, version, rights, attribution and address`)
      else if (!/^https:\/\//u.test(source.url)) problems.push(`data[${index}] has an address that is not https`)
      else if (dataIds.has(source.id)) problems.push(`data[${index}] repeats ${source.id}`)
      else dataIds.add(source.id)
    }
  }
  appendAll(problems, qualityProblems(pack))
  const keys = new Set()
  const listKeys = {}
  for (const [list, kind] of Object.entries(NAME_PACK_LISTS)) {
    if (!Array.isArray(pack[list])) {
      problems.push(`${list} is not a list`)
      continue
    }
    appendAll(problems, entryProblems(list, kind, pack[list], dataIds, keys, { isV4, packWorldId }))
    listKeys[list] = new Set(pack[list].map((entry) => entry?.key).filter(isText))
    if (pack.counts?.[list] !== pack[list].length) problems.push(`counts.${list} is not the number of ${list}`)
  }
  if (pack.relations !== undefined) {
    appendAll(problems, relationProblems(pack.relations, listKeys.people ?? null, listKeys.places ?? null))
    if (Array.isArray(pack.relations) && pack.counts?.relations !== undefined && pack.counts.relations !== pack.relations.length) problems.push('counts.relations is not the number of relations')
  }
  if (!Array.isArray(pack.removed) || !pack.removed.every((entry) => isRecord(entry) && isText(entry.label) && isText(entry.kind))) problems.push('removed is not a list of names and reasons')
  const excerpt = excerptFieldIn(pack, 'pack')
  if (excerpt) problems.push(`${excerpt} holds text from the book`)
  return problems
}

/**
 * Normalizes a validated v2/v3/v4 name pack so `entry.identity` carries both canonical `id` and
 * Wikidata `qid`, `entry.point` exposes both `lon`/`lat` and `x`/`y` aliases, and `setting`
 * exposes both tick and year bounds.
 */
export function normalizeNamePack(pack) {
  if (!isRecord(pack)) return pack
  const isV4 = pack.format === NAME_PACK_FORMAT_V4
  const packWorldId = isText(pack.worldId) ? pack.worldId : 'earth'
  const normalizeEntry = (entry) => {
    const normalizedIdentity = entry.identity ? normalizeIdentityObject(entry.identity) : null
    const normalizedPoint = entry.point ? normalizePackPoint(entry.point, { isV4, packWorldId }) : null
    if (!normalizedIdentity && !normalizedPoint) return entry
    return {
      ...entry,
      ...(normalizedIdentity ? { identity: normalizedIdentity } : {}),
      ...(normalizedPoint ? { point: normalizedPoint } : {}),
    }
  }
  const setting = isRecord(pack.setting)
    ? {
        ...pack.setting,
        ...(Number.isInteger(pack.setting.startTick) && !Number.isInteger(pack.setting.startYear) ? { startYear: pack.setting.startTick } : {}),
        ...(Number.isInteger(pack.setting.endTick) && !Number.isInteger(pack.setting.endYear) ? { endYear: pack.setting.endTick } : {}),
      }
    : pack.setting
  const normalizedLists = Object.fromEntries(
    Object.keys(NAME_PACK_LISTS)
      .filter((list) => Array.isArray(pack[list]))
      .map((list) => [list, pack[list].map(normalizeEntry)]),
  )
  return { ...pack, setting, ...normalizedLists }
}

/** A pack read from its installed bytes; one that is not whole is refused with what is wrong with it. */
export function readNamePack(bytes) {
  let pack
  try {
    pack = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch (error) {
    throw new Error(`The names pack is not JSON: ${error.message}`)
  }
  const problems = validatePack(pack)
  if (problems.length > 0) throw new Error(`The names pack is not whole: ${problems.slice(0, 5).join('; ')}`)
  return normalizeNamePack(pack)
}

/**
 * The printed forms of a pack that do not occur in the text, each with the entry it belongs to.
 * Legacy v2 packs (`format === 'memex.work-names/2'` without `paratextExcluded: true`) may include
 * forms lifted into `unit.footnotes` by later parser improvements; v3 packs with `paratextExcluded: true`
 * (and synthetic claim subsets without a v2 format tag) are checked against `unit.text` only.
 */
export function unprintedForms(pack, books) {
  const footnoteText = (note) => (typeof note === 'string' ? note : (typeof note?.text === 'string' ? note.text : ''))
  const includeFootnotes = pack?.format === NAME_PACK_FORMAT_V2 && pack?.paratextExcluded !== true
  const activeBooks = pack?.paratextExcluded === true ? books.filter((book) => !book.paratext) : books
  const text = includeFootnotes
    ? activeBooks.flatMap((book) => book.units.flatMap((unit) => [
      unit.text,
      ...(Array.isArray(unit.footnotes) ? unit.footnotes.map(footnoteText).filter(Boolean) : []),
    ])).join('\n')
    : activeBooks.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')
  const missing = []
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    for (const entry of pack[list]) for (const form of entry.matchNames) if (!formIsPrinted(text, form)) missing.push({ key: entry.key, form })
  }
  return missing
}

// Names reviewed as not to be marked in a Work, kept as hashes of the printed form so the list carries no name.
// The list ships with the app, so one that cannot be read or is not whole stops the load instead of marking
// every name it was meant to leave out.
const exclusionFile = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'name-exclusions.json'), 'utf8'))
if (exclusionFile.format !== 'memex.name-exclusions/1' || !Array.isArray(exclusionFile.exclusions)
  || !exclusionFile.exclusions.every((entry) => typeof entry.workId === 'string' && Array.isArray(entry.formSha256) && entry.formSha256.every((hash) => /^[0-9a-f]{64}$/u.test(hash)))) {
  throw new Error('server/corpus/name-exclusions.json is not a whole exclusion list.')
}
const excluded = new Set(exclusionFile.exclusions.flatMap((entry) => entry.formSha256.map((hash) => `${entry.workId}
${hash}`)))

/** A pack without the claims the exclusion list holds: whatever a build wrote, they are not marked. */
export const exclusionKey = (workId, form) => `${workId}
${createHash('sha256').update(form.normalize('NFC')).digest('hex')}`

export function withoutExcluded(pack, list = excluded) {
  const kept = (claim) => !claim.matchNames.some((form) => list.has(exclusionKey(pack.workId, form)))
  const lists = Object.keys(NAME_PACK_LISTS).filter((name) => Array.isArray(pack[name]))
  const next = { ...pack, ...Object.fromEntries(lists.map((name) => [name, pack[name].filter(kept)])) }
  if (Array.isArray(pack.relations)) {
    const people = new Set((next.people ?? []).map((entry) => entry.key))
    const places = new Set((next.places ?? []).map((entry) => entry.key))
    next.relations = pack.relations.filter((rel) => people.has(rel.person) && places.has(rel.place))
  }
  return next
}

// Short names for the data sources the atlas shows a located place came from; any other source is shown
// by its credit line.
const SOURCE_LABELS = {
  'reba-cities': 'Historical cities (Reba et al.)',
  'natural-earth-countries': 'Natural Earth',
  'natural-earth-places': 'Natural Earth',
  pleiades: 'Pleiades',
  wikidata: 'Wikidata',
}

const APPROXIMATE_NOTE = 'A point in the middle of the country, not a boundary.'
const SPATIAL_ROLE_NOTES = Object.freeze({
  country: APPROXIMATE_NOTE,
  river: 'An approximate anchor along the river course, not a single point.',
  sea: 'An approximate point in the sea, not a boundary.',
  region: 'An approximate point in the region, not a boundary.',
  island: 'An approximate point on the island, not a boundary.',
  sector: 'An approximate anchor inside the sector, not a boundary.',
})

/**
 * The place claims of a set of places, forwarding `spatialRole` and `approximate` onto each claim,
 * and adding an honest note when a place's coordinates are an approximate representative point.
 */
export function placeClaimsOf({ places }) {
  return places.map((place) => {
    const spatialRole = SPATIAL_ROLE_SET.has(place.spatialRole) ? place.spatialRole : undefined
    const approximate = place.approximate === true || (place.approximate !== false && spatialRole !== undefined && !EXACT_SPATIAL_ROLES.has(spatialRole))
    const note = place.note ?? (approximate ? (SPATIAL_ROLE_NOTES[spatialRole] ?? APPROXIMATE_NOTE) : undefined)
    return {
      ...place,
      ...(spatialRole ? { spatialRole } : {}),
      ...(approximate ? { approximate: true } : {}),
      ...(note ? { note } : {}),
    }
  })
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
const PHYSICAL_RELATION_ROLES = new Set(['departed-from', 'arrived-at', 'passes-through', 'travels-to', 'located-at'])
const ACTIVE_RELATION_FRAMES = new Set(['current', 'flashback'])
const CONFIDENCE_PRIORITY = Object.freeze({ high: 3, medium: 2, low: 1 })

function relationRank(relation) {
  const frame = relation.frame ?? 'current'
  const activePhysical = PHYSICAL_RELATION_ROLES.has(relation.role) && ACTIVE_RELATION_FRAMES.has(frame) ? 1 : 0
  const frameRank = frame === 'current' ? 2 : frame === 'flashback' ? 1 : 0
  return activePhysical * 1000 + (ROLE_PRIORITY[relation.role] ?? 0) * 100 + frameRank * 10 + (CONFIDENCE_PRIORITY[relation.confidence] ?? 0)
}

function compareRelationSeq(left, right) {
  const leftSeq = Number.isSafeInteger(left?.seq) && left.seq >= 1 ? left.seq : Number.MAX_SAFE_INTEGER
  const rightSeq = Number.isSafeInteger(right?.seq) && right.seq >= 1 ? right.seq : Number.MAX_SAFE_INTEGER
  return leftSeq - rightSeq
}

/**
 * Pre-processed person–place relations from a v3 name pack (or `parsed.namePack`), indexed by person key,
 * by unit address (`<book>/<unit>`), by `(person, unit)` (sorted by `seq` asc for multi-leg journeys),
 * and by `(person, place, unit)` for fast runtime consumption by `server/atlas/entity-journey.mjs`.
 * Returns empty structures for v2 packs or null input.
 */
export function personPlaceRelationsOf(pack) {
  const relations = Array.isArray(pack?.relations) ? pack.relations : []
  const byPerson = new Map()
  const byUnit = new Map()
  const byPersonUnit = new Map()
  const byTriple = new Map()
  for (const relation of relations) {
    if (!relation?.person || !relation?.place || !relation?.unit) continue
    let personList = byPerson.get(relation.person)
    if (!personList) { personList = []; byPerson.set(relation.person, personList) }
    personList.push(relation)

    let unitList = byUnit.get(relation.unit)
    if (!unitList) { unitList = []; byUnit.set(relation.unit, unitList) }
    unitList.push(relation)

    const puKey = `${relation.person}\n${relation.unit}`
    let puList = byPersonUnit.get(puKey)
    if (!puList) { puList = []; byPersonUnit.set(puKey, puList) }
    puList.push(relation)

    const tripleKey = `${relation.person}\n${relation.place}\n${relation.unit}`
    const existing = byTriple.get(tripleKey)
    if (!existing || relationRank(relation) > relationRank(existing)) byTriple.set(tripleKey, relation)
  }
  for (const puList of byPersonUnit.values()) {
    if (puList.length > 1) puList.sort(compareRelationSeq)
  }
  return {
    relations,
    byPerson,
    byUnit,
    byPersonUnit,
    byTriple,
    forPerson: (personKey) => byPerson.get(personKey) ?? [],
    forUnit: (unitAddress) => byUnit.get(unitAddress) ?? [],
    forPersonUnit: (personKey, unitAddress) => byPersonUnit.get(`${personKey}\n${unitAddress}`) ?? [],
    find: (personKey, placeKey, unitAddress) => byTriple.get(`${personKey}\n${placeKey}\n${unitAddress}`) ?? null,
    [Symbol.iterator]: () => relations[Symbol.iterator](),
  }
}

/**
 * The claims of a pack in the shape reading, the graph and the atlas take: the names the exclusion list
 * holds are left out, an identity is a `qid`, and a location is a `[lon, lat]` point with its source.
 */
export function namePackClaims(pack) {
  const kept = withoutExcluded(pack)
  const sources = new Map((pack.data ?? []).map((source) => [source.id, source]))
  const packWorldId = isText(pack.worldId) ? pack.worldId : undefined
  const claim = (entry) => {
    const normalizedIdentity = entry.identity ? normalizeIdentityObject(entry.identity) : null
    const qid = normalizedIdentity?.qid ?? legacyQidOf(entry.identity?.id ?? entry.identity?.qid)
    const identityId = normalizedIdentity?.id ?? (qid ? `wikidata:${qid}` : undefined)
    const referenceUrl = normalizedIdentity?.referenceUrl
    return {
      key: entry.key,
      label: entry.label,
      matchNames: entry.matchNames,
      ...(entry.notNames ? { notNames: entry.notNames } : {}),
      ...(qid ? { qid } : {}),
      ...(identityId ? { identityId, authorityId: identityId } : {}),
      ...(referenceUrl ? { referenceUrl } : {}),
      confidence: entry.confidence,
    }
  }
  const place = (entry) => {
    const spatial = {
      ...(entry.spatialRole ? { spatialRole: entry.spatialRole } : {}),
      ...(entry.approximate === true ? { approximate: true } : entry.approximate === false ? { approximate: false } : {}),
    }
    if (!entry.point) return { ...claim(entry), ...spatial, point: null }
    const coordX = typeof entry.point.x === 'number' ? entry.point.x : entry.point.lon
    const coordY = typeof entry.point.y === 'number' ? entry.point.y : entry.point.lat
    const source = sources.get(entry.point.source)
    const pointWorldId = entry.point.worldId ?? packWorldId
    return {
      ...claim(entry),
      ...spatial,
      point: [coordX, coordY],
      ...(pointWorldId ? { worldId: pointWorldId } : {}),
      ...(entry.point.surfaceId ? { surfaceId: entry.point.surfaceId } : {}),
      ...(entry.point.levelId ? { levelId: entry.point.levelId } : {}),
      ...(entry.point.crs ? { crs: entry.point.crs } : {}),
      featureId: entry.point.featureId,
      source: source
        ? { id: source.id, label: SOURCE_LABELS[source.id] ?? source.attribution, kind: 'gazetteer', rights: source.rights, url: source.url }
        : { id: entry.point.source ?? 'local', label: entry.point.source ?? 'Gazetteer', kind: 'gazetteer', rights: '', url: '' },
    }
  }
  const setting = isRecord(pack.setting)
    ? {
        ...pack.setting,
        ...(Number.isInteger(pack.setting.startTick) && !Number.isInteger(pack.setting.startYear) ? { startYear: pack.setting.startTick } : {}),
        ...(Number.isInteger(pack.setting.endTick) && !Number.isInteger(pack.setting.endYear) ? { endYear: pack.setting.endTick } : {}),
      }
    : pack.setting
  return {
    workId: pack.workId,
    editionId: pack.editionId,
    ...(packWorldId ? { worldId: packWorldId } : {}),
    setting,
    ...(typeof pack.paratextExcluded === 'boolean' ? { paratextExcluded: pack.paratextExcluded } : {}),
    people: kept.people.map(claim),
    places: placeClaimsOf({ places: kept.places.map(place) }),
    events: kept.events.map(claim),
    groups: kept.groups.map(claim),
    ...(Array.isArray(kept.relations) ? { relations: kept.relations } : {}),
  }
}

export const NORSE_MULTILINGUAL_NAMES_FORMAT = 'minnex.norse-multilingual-names/1'
export const NORSE_PROJECTION_LANGUAGES = Object.freeze(['nob', 'nno', 'isl', 'non'])
const NORSE_PROJECTION_LANGUAGE_SET = new Set(NORSE_PROJECTION_LANGUAGES)

const DEFAULT_REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const DEFAULT_NORSE_MULTILINGUAL_NAMES_PATH = join(
  DEFAULT_REPOSITORY_ROOT,
  'reviewed-sources',
  'norse-multilingual-names.json',
)
export const DEFAULT_REVIEWED_WORK_NAMES_DIR = join(
  DEFAULT_REPOSITORY_ROOT,
  'reviewed-sources',
  'work-names',
)

const norseNamesCache = new Map()
const reviewedWorkPackCache = new Map()

const NORSE_LANG_ALIASES = Object.freeze({
  nb: 'nob',
  no: 'nob',
  nob: 'nob',
  nn: 'nno',
  nno: 'nno',
  is: 'isl',
  isl: 'isl',
  on: 'non',
  non: 'non',
  en: 'eng',
  eng: 'eng',
})

/** Normalizes a language tag (ISO 639-1/3) for Norse multilingual name resolution. */
export function normalizeNorseLanguage(language) {
  if (typeof language !== 'string') return null
  const key = language.trim().toLowerCase()
  return NORSE_LANG_ALIASES[key] ?? null
}

/** Whether a language code is one of the Nordic/Old Norse projection target languages. */
export function isNorseProjectionLanguage(language) {
  const normalized = normalizeNorseLanguage(language)
  return Boolean(normalized && NORSE_PROJECTION_LANGUAGE_SET.has(normalized))
}

/** Clears the cached Norse multilingual proper-name pack (for tests or hot reload). */
export function clearNorseMultilingualNamesCache() {
  norseNamesCache.clear()
}

/** Clears the cached reviewed work-name packs (for tests or hot reload). */
export function clearReviewedWorkNamePackCache() {
  reviewedWorkPackCache.clear()
}

/**
 * Synchronously loads `reviewed-sources/norse-multilingual-names.json` with mtime + size caching.
 * Returns `null` gracefully if missing, unreadable, or invalid (never throws during reading).
 */
export function loadNorseMultilingualNamesSync(filePath) {
  const resolvedPath = filePath === null || filePath === ''
    ? null
    : (typeof filePath === 'string'
        ? filePath
        : (process.env.MINNEX_STUDY_NORSE_MULTILINGUAL_NAMES || DEFAULT_NORSE_MULTILINGUAL_NAMES_PATH))
  if (!resolvedPath) return null

  let info
  try {
    info = statSync(resolvedPath)
  } catch {
    norseNamesCache.delete(resolvedPath)
    return null
  }

  const cached = norseNamesCache.get(resolvedPath)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.pack

  try {
    const raw = JSON.parse(readFileSync(resolvedPath, 'utf8'))
    if (!raw || typeof raw !== 'object' || raw.format !== NORSE_MULTILINGUAL_NAMES_FORMAT) {
      norseNamesCache.delete(resolvedPath)
      return null
    }
    const pack = {
      format: raw.format,
      languages: Array.isArray(raw.languages) ? raw.languages : [],
      byQid: raw.byQid && typeof raw.byQid === 'object' ? raw.byQid : {},
      byEntity: raw.byEntity && typeof raw.byEntity === 'object' ? raw.byEntity : {},
      byName: raw.byName && typeof raw.byName === 'object' ? raw.byName : {},
    }
    norseNamesCache.set(resolvedPath, { mtimeMs: info.mtimeMs, size: info.size, pack })
    return pack
  } catch {
    norseNamesCache.delete(resolvedPath)
    return null
  }
}

/**
 * Synchronously loads a Work's reviewed canonical name pack from `reviewed-sources/work-names/<workId>.names.json`
 * with mtime + size caching, used when projecting an installed canonical pack onto a sibling Norse edition.
 * Returns `null` gracefully if missing or invalid.
 */
export function loadReviewedWorkNamePackSync(workId, dirPath) {
  if (typeof workId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(workId)) return null
  const baseDir = dirPath === null || dirPath === ''
    ? null
    : (typeof dirPath === 'string'
        ? dirPath
        : (process.env.MINNEX_STUDY_WORK_NAMES_DIR || DEFAULT_REVIEWED_WORK_NAMES_DIR))
  if (!baseDir) return null
  const filePath = join(baseDir, `${workId}.names.json`)

  let info
  try {
    info = statSync(filePath)
  } catch {
    reviewedWorkPackCache.delete(filePath)
    return null
  }

  const cached = reviewedWorkPackCache.get(filePath)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.pack

  try {
    const pack = readNamePack(readFileSync(filePath))
    if (pack.workId !== workId) return null
    reviewedWorkPackCache.set(filePath, { mtimeMs: info.mtimeMs, size: info.size, pack })
    return pack
  } catch {
    reviewedWorkPackCache.delete(filePath)
    return null
  }
}

// Common words, pronouns, titles and prepositions in English/Norwegian/Icelandic/Old Norse that must
// never be emitted as standalone proper-name forms by declension or orthographic expansion.
const NORSE_STOPWORDS = new Set([
  'the', 'and', 'for', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out', 'his', 'she',
  'him', 'who', 'now', 'man', 'men', 'son', 'king', 'queen', 'earl', 'lord', 'lady', 'god', 'sea', 'land',
  'kong', 'konge', 'dronning', 'jarl', 'bonde', 'mann', 'menn', 'sønn', 'son', 'datter', 'dotter',
  'han', 'hun', 'hon', 'den', 'det', 'dei', 'dem', 'der', 'her', 'som', 'med', 'til', 'fra', 'frå', 'paa',
  'på', 'for', 'var', 'ble', 'blev', 'vart', 'men', 'eller', 'ikke', 'ikkje', 'eigi', 'ekki', 'hann', 'hún',
  'þeir', 'þær', 'þau', 'hans', 'hennar', 'þeirra', 'þat', 'það', 'þá', 'þó', 'því', 'eða', 'með', 'við',
  'yfir', 'undir', 'fyrir', 'eftir', 'frá', 'konungr', 'konungur', 'maðr', 'maður', 'sonr', 'sonur', 'dóttir',
  'saga', 'soga', 'edda', 'thing', 'ting', 'þing', 'skip', 'herr', 'her', 'land', 'landi', 'lands',
])

function isSafeNorseForm(form) {
  if (typeof form !== 'string') return false
  const trimmed = form.trim()
  if (trimmed.length < 3 || trimmed.length > 60) return false
  if (!isNameForm(trimmed)) return false
  if (NORSE_STOPWORDS.has(trimmed.toLowerCase())) return false
  return true
}

/**
 * Generates safe orthographic variants for a Norse/Norwegian/Icelandic proper name:
 * - Old Norse / Icelandic: `ö` <-> `ǫ` (Finnur Jónsson uses `ǫ`/`Ǫ`), `ø` <-> `ö` (for `non`)
 * - Norwegian (`nob`/`nno`): historical `å` <-> `aa` on proper names >= 4 chars
 */
export function norseOrthographicVariants(form, language) {
  if (!isSafeNorseForm(form)) return []
  const lang = normalizeNorseLanguage(language)
  const out = new Set([form.trim()])
  if (lang === 'non' || lang === 'isl') {
    for (const current of [...out]) {
      if (/[öÖ]/u.test(current)) out.add(current.replace(/ö/gu, 'ǫ').replace(/Ö/gu, 'Ǫ'))
      if (/[ǫǪ]/u.test(current)) out.add(current.replace(/ǫ/gu, 'ö').replace(/Ǫ/gu, 'Ö'))
      if (lang === 'non' && /ø/u.test(current)) out.add(current.replace(/ø/gu, 'ö'))
      if (lang === 'non' && /ö/u.test(current)) out.add(current.replace(/ö/gu, 'ø'))
      if (lang === 'non' && /œ/u.test(current)) out.add(current.replace(/œ/gu, 'æ'))
    }
  } else if (lang === 'nob' || lang === 'nno') {
    for (const current of [...out]) {
      if (current.length >= 4 && /[åÅ]/u.test(current)) {
        out.add(current.replace(/Å/gu, 'Aa').replace(/å/gu, 'aa'))
      }
      if (current.length >= 4 && /(?:Aa|aa)/u.test(current)) {
        out.add(current.replace(/Aa/gu, 'Å').replace(/aa/gu, 'å'))
      }
    }
  }
  return [...out].filter(isSafeNorseForm)
}

// Irregular single-word Old Norse / Icelandic personal-name paradigms (nom, acc, dat, gen).
const IRREGULAR_NORSE_PARADIGMS = Object.freeze({
  Egill: ['Egill', 'Egil', 'Egli', 'Egils'],
  Ketill: ['Ketill', 'Ketil', 'Katli', 'Ketils'],
  Þorkell: ['Þorkell', 'Þorkel', 'Þorkatli', 'Þorkeli', 'Þorkels'],
  Njáll: ['Njáll', 'Njál', 'Njáli', 'Njáls'],
  Óðinn: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'],
  Þórr: ['Þórr', 'Þór', 'Þóri', 'Þórs'],
  Þórarinn: ['Þórarinn', 'Þórarin', 'Þórarni', 'Þórarins'],
  Skarpheðinn: ['Skarpheðinn', 'Skarpheðin', 'Skarpheðni', 'Skarpheðins'],
  Hákon: ['Hákon', 'Hákoni', 'Hákonar'],
  Hálfdan: ['Hálfdan', 'Hálfdani', 'Hálfdanar'],
  Magnús: ['Magnús', 'Magnúsi', 'Magnúss', 'Magnúsar'],
  Sigurðr: ['Sigurðr', 'Sigurð', 'Sigurði', 'Sigurðar'],
  Sigurður: ['Sigurður', 'Sigurð', 'Sigurði', 'Sigurðar'],
  Björn: ['Björn', 'Bjǫrn', 'Birni', 'Bjarnar'],
  Bjǫrn: ['Bjǫrn', 'Björn', 'Birni', 'Bjarnar'],
  Arinbjörn: ['Arinbjörn', 'Arinbjǫrn', 'Arinbirni', 'Arinbjarnar'],
  Þorbjörn: ['Þorbjörn', 'Þorbjǫrn', 'Þorbirni', 'Þorbjarnar'],
  Hallbjörn: ['Hallbjörn', 'Hallbjǫrn', 'Hallbirni', 'Hallbjarnar'],
  Auðr: ['Auðr', 'Auði', 'Auðar'],
  Auður: ['Auður', 'Auði', 'Auðar'],
  Unnr: ['Unnr', 'Unni', 'Unnar'],
  Unnur: ['Unnur', 'Unni', 'Unnar'],
  Þórðr: ['Þórðr', 'Þórð', 'Þórði', 'Þórðar'],
  Þórður: ['Þórður', 'Þórð', 'Þórði', 'Þórðar'],
  Bárðr: ['Bárðr', 'Bárð', 'Bárði', 'Bárðar'],
  Bárður: ['Bárður', 'Bárð', 'Bárði', 'Bárðar'],
  Hörðr: ['Hörðr', 'Hǫrðr', 'Hörð', 'Hörði', 'Harðar'],
  Hörður: ['Hörður', 'Hörð', 'Hörði', 'Harðar'],
  Noregr: ['Noregr', 'Noreg', 'Noregi', 'Noregs', 'Nóregr', 'Nóreg', 'Nóregi', 'Nóregs'],
  Nóregr: ['Nóregr', 'Nóreg', 'Nóregi', 'Nóregs', 'Noregr', 'Noreg', 'Noregi', 'Noregs'],
  Noregur: ['Noregur', 'Noreg', 'Noregi', 'Noregs'],
  Svíþjóð: ['Svíþjóð', 'Svíþjóðu', 'Svíþjóðar'],
  Agðir: ['Agðir', 'Ögðum', 'Ǫgðum', 'Agða'],
  Uppsalir: ['Uppsalir', 'Uppsali', 'Uppsölum', 'Uppsǫlum', 'Uppsala'],
  Niðaróss: ['Niðaróss', 'Niðarós', 'Niðarósi'],
  Björgvin: ['Björgvin', 'Bjǫrgvin', 'Björgvinjar', 'Bjǫrgvinjar'],
  Valhöll: ['Valhöll', 'Valhǫll', 'Valhöllu', 'Valhǫllu', 'Valhallar'],
  Sogn: ['Sogn', 'Sogni', 'Sogns'],
  Víkin: ['Víkin', 'Víkinni', 'Víkurinnar', 'Vík', 'Víkur'],
  Alþingi: ['Alþingi', 'Alþingis'],
})

// Authentic weak masculine `-i` and weak feminine `-a` Norse/Icelandic lemmas so oblique datives
// ending in `-i` (e.g. `Þóri`, `Egli`, `Óðni`, `Haraldi`) or oblique masculines ending in `-a`
// (e.g. `Loka`, `Snorra`, `Helga`) are NEVER mis-declined into bogus forms (`Þóra`, `Egla`, `Loku`).
const WEAK_MASC_I_LEMMAS = new Set([
  'Ari', 'Atli', 'Bersi', 'Bjarni', 'Bolli', 'Bragi', 'Flosi', 'Freyr', 'Gauti', 'Gísli', 'Grani',
  'Helgi', 'Högni', 'Hǫgni', 'Ingi', 'Kári', 'Kolli', 'Loki', 'Sinfjötli', 'Sinfjǫtli', 'Skaði',
  'Skarði', 'Skíði', 'Skúli', 'Snorri', 'Sóti', 'Súlki', 'Tryggvi', 'Vali', 'Váli', 'Árni', 'Tóki',
])
const WEAK_FEM_A_LEMMAS = new Set([
  'Ása', 'Ásta', 'Bera', 'Bergþóra', 'Freyja', 'Gróa', 'Hallbera', 'Helga', 'Inga', 'Katla',
  'Nanna', 'Ragna', 'Þóra', 'Þórhalla', 'Angrboða',
])
// Safe Anglicized English saga name -> Icelandic/Old Norse stem adaptation for unlinked saga entries.
function adaptAnglicizedNorseName(word, lang, kind) {
  if (kind !== 'person' || (lang !== 'isl' && lang !== 'non')) return []
  if (!/^[A-Z][a-zA-Z-]+$/u.test(word) || word.length < 4) return []
  const candidates = []
  let stem = word
  if (/^Thor/u.test(stem)) {
    if (/^Thor(?:olf|ir|d|unn|a|in|ar)/u.test(stem)) stem = `Þór${stem.slice(4)}`
    else stem = `Þor${stem.slice(4)}`
  } else if (/^Thrond/u.test(stem)) {
    stem = `Þránd${stem.slice(6)}`
  } else if (/^Thurid/u.test(stem)) {
    stem = `Þuríð${stem.slice(6)}`
  } else if (/^Skallagrim$/u.test(stem)) {
    candidates.push(lang === 'isl' ? 'Skalla-Grímur' : 'Skalla-Grímr', lang === 'isl' ? 'Skallagrímur' : 'Skallagrímr')
  } else if (/^Kveldulf$/u.test(stem)) {
    candidates.push(lang === 'isl' ? 'Kveld-Úlfur' : 'Kveld-Úlfr', lang === 'isl' ? 'Kveldúlfur' : 'Kveldúlfr')
  }

  const end = lang === 'isl' ? 'ur' : 'r'
  if (/olf$/u.test(stem)) candidates.push(`${stem.slice(0, -3)}ólf${end}`)
  else if (/ulf$/u.test(stem)) candidates.push(`${stem.slice(0, -3)}úlf${end}`)
  else if (/grim$/u.test(stem)) candidates.push(`${stem.slice(0, -4)}grím${end}`)
  else if (/stein$/u.test(stem)) candidates.push(`${stem}n`)
  else if (/b(?:j|i)orn$/u.test(stem)) candidates.push(`${stem.replace(/b(?:j|i)orn$/u, 'björn')}`)
  else if (/vald$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/leif$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/finn$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/brand$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/geir$/u.test(stem)) candidates.push(lang === 'non' ? `${stem}r` : stem)
  else if (/ketil$/u.test(stem)) candidates.push(`${stem}l`)
  else if (/kel$/u.test(stem)) candidates.push(`${stem}l`)
  else if (/hild$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/gerd$/u.test(stem)) candidates.push(`${stem.slice(0, -1)}ð${end}`)
  else if (/rid$/u.test(stem) && /^(?:Þu|Gu|Si|Ás|As)/u.test(stem)) candidates.push(`${stem.slice(0, -3)}ríð${end}`)
  else if (/mund$/u.test(stem)) candidates.push(`${stem}${end}`)
  else if (/mod$/u.test(stem) && stem.startsWith('Þor')) candidates.push(`${stem.slice(0, -3)}móð${end}`)
  else if (/d$/u.test(stem) && /^(?:Þór|Bár|Hör)/u.test(stem)) candidates.push(`${stem.slice(0, -1)}ð${end}`)
  else if (stem !== word) candidates.push(stem)

  return candidates.filter(isSafeNorseForm)
}

function declineSingleNorseWord(word, lang, kind) {
  const out = new Set([word])
  const addAll = (...items) => {
    for (const item of items) out.add(item)
  }
  if (Object.hasOwn(IRREGULAR_NORSE_PARADIGMS, word)) {
    for (const f of IRREGULAR_NORSE_PARADIGMS[word]) out.add(f)
    return [...out]
  }
  if (lang === 'nob' || lang === 'nno') {
    if (word.length >= 3 && !/[sxz]$/iu.test(word)) out.add(`${word}s`)
    return [...out]
  }
  if (lang !== 'isl' && lang !== 'non') return [...out]

  if (kind === 'place') {
    if (/land$/u.test(word) && word.length >= 6) {
      addAll(`${word}i`, `${word}s`)
      if (lang === 'non') out.add(`${word}z`)
    } else if (/fj[öǫ]rð(?:ur|r)$/u.test(word)) {
      const base = word.replace(/fj[öǫ]rð(?:ur|r)$/u, '')
      addAll(`${base}fjörður`, `${base}fjörðr`, `${base}fjǫrðr`, `${base}fjörð`, `${base}fjǫrð`, `${base}firði`, `${base}fjarðar`)
    } else if (/heim(?:ur|r)$/u.test(word)) {
      const base = word.replace(/heim(?:ur|r)$/u, '')
      addAll(`${base}heimur`, `${base}heimr`, `${base}heim`, `${base}heimi`, `${base}heims`)
    } else if (/garð(?:ur|r)$/u.test(word)) {
      const base = word.replace(/garð(?:ur|r)$/u, '')
      addAll(`${base}garður`, `${base}garðr`, `${base}garð`, `${base}garði`, `${base}garðs`)
    } else if (/eyjar$/u.test(word)) {
      const base = word.slice(0, -5)
      addAll(`${base}eyjum`, `${base}eyja`)
    } else if (/ey$/u.test(word) && word.length >= 4) {
      addAll(`${word}ju`, `${word}jar`)
    } else if (/m[öǫ]rk$/u.test(word) && word.length >= 6) {
      const base = word.slice(0, -4)
      addAll(`${base}mörk`, `${base}mǫrk`, `${base}merkur`, `${base}merkr`)
    } else if (/nes$/u.test(word) && word.length >= 5) {
      addAll(`${word}i`, `${word}s`)
    } else if (/fell$/u.test(word) && word.length >= 6) {
      addAll(`${word}i`, `${word}s`)
    } else if (/borg$/u.test(word) && word.length >= 4) {
      addAll(`${word}u`, `${word}ar`)
    } else if (/vík$/u.test(word) && word.length >= 3) {
      out.add(`${word}ur`)
    } else if (/dal(?:ur|r)$/u.test(word)) {
      const base = word.replace(/dal(?:ur|r)$/u, '')
      addAll(`${base}dalur`, `${base}dalr`, `${base}dal`, `${base}dali`, `${base}dals`, `${base}dalar`)
    } else if (/staðir$/u.test(word)) {
      const base = word.slice(0, -6)
      addAll(`${base}staði`, `${base}stöðum`, `${base}stǫðum`, `${base}staða`)
    } else if (/ríki$/u.test(word)) {
      out.add(`${word}s`)
    }
    return [...out]
  }

  // Personal names (masculine & feminine Old Norse / Icelandic)
  if (/(?:hild|gerð|ríð|laug)(?:ur|r)$/u.test(word)) {
    const stem = word.replace(/(?:ur|r)$/u, '')
    addAll(`${stem}ur`, `${stem}r`, `${stem}i`, `${stem}ar`)
  } else if (/dís$/u.test(word) && word.length >= 5) {
    addAll(`${word}i`, `${word}ar`)
  } else if (/(?:rún|unn)$/u.test(word) && word.length >= 4) {
    addAll(`${word}u`, `${word}i`, `${word}ar`)
  } else if (/bj[öǫ]rn$/u.test(word)) {
    const base = word.slice(0, -5)
    addAll(`${base}björn`, `${base}bjǫrn`, `${base}birni`, `${base}bjarnar`)
  } else if (/ur$/u.test(word) && word.length >= 5) {
    const stem = word.slice(0, -2)
    addAll(`${stem}r`, stem, `${stem}i`)
    if (/(?:urð|órð|árð|örð|arð|valð|vald|mund|rð)$/u.test(stem)) {
      addAll(`${stem}ar`, `${stem}s`)
    } else {
      out.add(`${stem}s`)
      if (lang === 'non' && /d$/u.test(stem)) out.add(`${stem}z`)
    }
  } else if (/[^aeiouyáéíóúýæøöǫr]r$/u.test(word) && word.length >= 4) {
    const stem = word.slice(0, -1)
    addAll(`${stem}ur`, stem, `${stem}i`)
    if (/(?:urð|órð|árð|örð|arð|mund|rð)$/u.test(stem)) {
      addAll(`${stem}ar`, `${stem}s`)
    } else {
      out.add(`${stem}s`)
      if (lang === 'non' && /d$/u.test(stem)) out.add(`${stem}z`)
    }
  } else if (/ir$/u.test(word) && word.length >= 4) {
    const stem = word.slice(0, -2)
    addAll(`${stem}i`, `${stem}is`)
  } else if (/(?:ll|nn|rr)$/u.test(word) && word.length >= 4) {
    const stem = word.slice(0, -1)
    addAll(stem, `${stem}i`, `${stem}s`)
  } else if (/(?:geir|nar|stein|var|mar)$/u.test(word) && word.length >= 5) {
    addAll(`${word}i`, `${word}s`)
    if (/(?:nar|geir)$/u.test(word)) out.add(`${word}r`)
  } else if (WEAK_MASC_I_LEMMAS.has(word)) {
    // Weak masculine `-i` (Snorri/Snorra, Helgi/Helga, Gísli/Gísla, Flosi/Flosa, Kári/Kára, Loki/Loka)
    out.add(`${word.slice(0, -1)}a`)
  } else if (WEAK_FEM_A_LEMMAS.has(word)) {
    // Weak feminine `-a` (Freyja/Freyju, Þóra/Þóru, Helga/Helgu, Bergþóra/Bergþóru)
    out.add(`${word.slice(0, -1)}u`)
  } else if (/(?:dan|tan|kon|fin|grim|olf|ulf|mund|vald|leif|brand)$/u.test(word)) {
    addAll(`${word}i`, `${word}s`)
    if (/dan$/u.test(word)) out.add(`${word}ar`)
  }
  return [...out]
}

/**
 * Generates safe inflected and orthographically normalized forms for a proper name in Norwegian
 * (`nob`/`nno`), Icelandic (`isl`), or Old Norse (`non`). Returns only capitalized proper-name forms.
 */
export function declineNorseProperName(form, language, kind = 'person') {
  if (!isSafeNorseForm(form)) return []
  const lang = normalizeNorseLanguage(language)
  if (!lang || lang === 'eng') return [form.trim()]
  const trimmed = form.trim()
  const out = new Set([trimmed])

  const parts = trimmed.split(/\s+/u)
  if (parts.length === 1) {
    const seeds = [trimmed, ...adaptAnglicizedNorseName(trimmed, lang, kind)]
    for (const seed of seeds) {
      for (const declined of declineSingleNorseWord(seed, lang, kind)) {
        for (const variant of norseOrthographicVariants(declined, lang)) out.add(variant)
      }
    }
    return [...out].filter(isSafeNorseForm)
  }

  // Multi-word Norwegian (`nob`/`nno`): genitive `-s` on the whole phrase + `å` <-> `aa` variants
  if (lang === 'nob' || lang === 'nno') {
    for (const variant of norseOrthographicVariants(trimmed, lang)) {
      out.add(variant)
      if (!/[sxz]$/iu.test(variant)) out.add(`${variant}s`)
    }
    return [...out].filter(isSafeNorseForm)
  }

  // Multi-word Old Norse / Icelandic (`non`/`isl`): patronymics (`<First> <Stem>son` / `dóttir`) and
  // weak epithets (`<First> <epithet-i>`, e.g. `Haraldr hárfagri` -> `Harald hárfagra` / `Haraldi hárfagra`).
  if (parts.length === 2 && kind === 'person') {
    const [first, second] = parts
    const firstDecl = declineSingleNorseWord(first, lang, 'person')
    if (/son$/u.test(second)) {
      const patStem = second.slice(0, -3)
      const secondForms = [second, `${patStem}syni`, `${patStem}sonar`]
      // Pair nominative/accusative with -son, dative with -syni, genitive with -sonar
      for (const f of firstDecl) {
        if (/i$/u.test(f) && !/i$/u.test(first)) out.add(`${f} ${patStem}syni`)
        else if (/(?:s|z|ar)$/u.test(f) && !/(?:s|z|ar)$/u.test(first)) out.add(`${f} ${patStem}sonar`)
        else out.add(`${f} ${second}`)
      }
      // Also preserve direct pairing when first name is invariant in dative/genitive (e.g. Magnús)
      if (first === 'Magnús') {
        for (const s of secondForms) out.add(`Magnús ${s}`)
      }
    } else if (/dóttir$/u.test(second)) {
      const patStem = second.slice(0, -6)
      for (const f of firstDecl) {
        if (/(?:u|i|ar)$/u.test(f) && f !== first) out.add(`${f} ${patStem}dóttur`)
        else out.add(`${f} ${second}`)
      }
    } else if (/^[a-záéíóúýæøöǫþð]+i$/u.test(second) && second.length >= 4) {
      // Weak masculine epithet (e.g. `hárfagri`, `góði`, `harðráði`, `rauði`, `skakki`, `blindi`, `kyrri`)
      const oblEpithet = `${second.slice(0, -1)}a`
      const firstIsNomR = /(?:ur|r)$/u.test(first) && !/ir$/u.test(first)
      for (const f of firstDecl) {
        const isNom = f === first || (firstIsNomR && /(?:ur|r)$/u.test(f) && !/ar$/u.test(f))
        if (isNom) out.add(`${f} ${second}`)
        else out.add(`${f} ${oblEpithet}`)
      }
    }
  }

  for (const current of [...out]) {
    for (const variant of norseOrthographicVariants(current, lang)) out.add(variant)
  }
  return [...out].filter(isSafeNorseForm)
}

function lookupLanguageOrder(language) {
  const lang = normalizeNorseLanguage(language)
  if (lang === 'nob') return ['nob', 'nno']
  if (lang === 'nno') return ['nno', 'nob']
  if (lang === 'isl') return ['isl', 'non']
  if (lang === 'non') return ['non', 'isl']
  return lang ? [lang] : []
}

function collectPackBucketForms(bucket, langOrder) {
  if (!bucket || typeof bucket !== 'object') return []
  const out = []
  const seen = new Set()
  for (const lang of langOrder) {
    const list = bucket[lang]
    if (!Array.isArray(list)) continue
    for (const form of list) {
      if (typeof form === 'string' && form.trim() && !seen.has(form.trim())) {
        seen.add(form.trim())
        out.push(form.trim())
      }
    }
  }
  return out
}

/**
 * Resolves localized Norse/Norwegian/Icelandic/Old Norse forms for a single entity claim from
 * `reviewed-sources/norse-multilingual-names.json`, combined with optional 4-case declension.
 */
export function norseFormsForEntry(multilingualPack, {
  qid = null,
  workId = null,
  key = null,
  label = null,
  matchNames = [],
  kind = 'person',
  language = null,
  allowSingleWord = true,
  allowByName = true,
  entityOverridesQid = false,
  decline = true,
} = {}) {
  const lang = normalizeNorseLanguage(language)
  if (!lang || lang === 'eng') return []
  const langOrder = lookupLanguageOrder(lang)
  const rawForms = []
  const seenRaw = new Set()
  const addRaw = (list) => {
    for (const form of list) {
      if (typeof form !== 'string') continue
      const trimmed = form.trim()
      if (!trimmed || seenRaw.has(trimmed)) continue
      if (!allowSingleWord && !/\s/u.test(trimmed)) continue
      seenRaw.add(trimmed)
      rawForms.push(trimmed)
    }
  }

  if (multilingualPack) {
    const entityBucket = workId && key ? multilingualPack.byEntity?.[`${workId}:${key}`] : null
    if (entityBucket) {
      addRaw(collectPackBucketForms(entityBucket, langOrder))
    }
    // When `entityOverridesQid` is set (e.g. Heimskringla distinguishing city Nidaros from region
    // Trondhjem/Trondheim), keep the work-specific bucket authoritative rather than mixing in the
    // modern city label from `byQid`.
    if (qid && !(entityBucket && entityOverridesQid)) {
      addRaw(collectPackBucketForms(multilingualPack.byQid?.[qid], langOrder))
    }
    if (allowByName) {
      const nameKeys = new Set([label, ...(matchNames ?? [])].filter((v) => typeof v === 'string' && v.trim()))
      for (const name of nameKeys) {
        addRaw(collectPackBucketForms(multilingualPack.byName?.[name.trim()], langOrder))
      }
    }
  }

  const out = []
  const seenOut = new Set()
  const pushForm = (form) => {
    if (!isSafeNorseForm(form)) return
    if (!allowSingleWord && !/\s/u.test(form)) return
    if (seenOut.has(form)) return
    seenOut.add(form)
    out.push(form)
  }

  for (const form of rawForms) {
    if (decline) {
      for (const declined of declineNorseProperName(form, lang, kind)) pushForm(declined)
    } else {
      for (const variant of norseOrthographicVariants(form, lang)) pushForm(variant)
    }
  }

  // Also apply safe Norse declension / adaptation to clean single-word or Norse-like matchNames
  // when projecting saga packs onto Icelandic / Old Norse / Norwegian editions.
  if (decline) {
    for (const form of matchNames ?? []) {
      if (typeof form !== 'string' || !isSafeNorseForm(form)) continue
      for (const declined of declineNorseProperName(form, lang, kind)) pushForm(declined)
    }
  }

  return out
}

function effectivePersonQid(workId, entry) {
  const nodeId = `${workId}:person:${entry.key}`
  if (Object.hasOwn(REVIEWED_BOOK_PERSON_CORRECTIONS, nodeId)) return REVIEWED_BOOK_PERSON_CORRECTIONS[nodeId]
  if (entry.qid) return entry.qid
  if (Object.hasOwn(REVIEWED_BOOK_PERSON_ITEMS, nodeId)) return REVIEWED_BOOK_PERSON_ITEMS[nodeId]
  return null
}

function packEntryWeight(packEntry) {
  if (!packEntry) return 0
  if (Array.isArray(packEntry.units) && packEntry.units.length > 0) return packEntry.units.length
  return Number.isFinite(packEntry.count) ? packEntry.count : 0
}

/**
 * Projects a canonical work name pack onto a sibling Norse/Norwegian/Icelandic/Old Norse edition
 * (`nob`, `nno`, `isl`, `non`), augmenting each entity's `matchNames` with localized forms while
 * preserving canonical `key`, `label`, `qid`, place coordinates, `notNames`, and ambiguity guards.
 * Unit-anchored `relations` are omitted unless `options.unitAligned === true`.
 */
export function projectClaimsForNorseEdition(pack, editionId, language, options = {}) {
  const lang = normalizeNorseLanguage(language)
  if (!pack || !isNorseProjectionLanguage(lang)) return null
  const multilingualPack = options.multilingualPack !== undefined
    ? options.multilingualPack
    : loadNorseMultilingualNamesSync()
  const baseClaims = namePackClaims(pack)
  const keptPack = withoutExcluded(pack)

  const weightByKey = new Map()
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    for (const raw of keptPack[list] ?? []) weightByKey.set(raw.key, packEntryWeight(raw))
  }

  const allEntries = [
    ...baseClaims.people.map((entry) => ({ list: 'people', kind: 'person', entry })),
    ...baseClaims.places.map((entry) => ({ list: 'places', kind: 'place', entry })),
    ...baseClaims.events.map((entry) => ({ list: 'events', kind: 'event', entry })),
    ...baseClaims.groups.map((entry) => ({ list: 'groups', kind: 'group', entry })),
  ]

  // Track every original printed form from the base pack so a projected form never collides with
  // another entry's original form.
  const originalFormOwner = new Map()
  const effectiveQidByKey = new Map()
  const hasSingleWordByKey = new Map()
  const hasMultiWordByKey = new Map()
  for (const { kind, entry } of allEntries) {
    const effQid = kind === 'person' ? effectivePersonQid(pack.workId, entry) : (entry.qid ?? null)
    if (effQid) effectiveQidByKey.set(entry.key, effQid)
    const hasSingle = entry.matchNames.some((f) => !/\s/u.test(f.trim()))
    const hasMulti = entry.matchNames.some((f) => /\s/u.test(f.trim()))
    hasSingleWordByKey.set(entry.key, hasSingle)
    hasMultiWordByKey.set(entry.key, hasMulti)
    for (const form of entry.matchNames) {
      if (!originalFormOwner.has(form)) originalFormOwner.set(form, entry.key)
    }
  }

  // Gather candidate projected forms per entry.
  const candidatesByForm = new Map() // form -> Array<{ key, effQid, hasDirectQid, fromEntityOverride, kind, weight, hasSingle, hasMulti }>
  for (const { kind, entry } of allEntries) {
    const effQid = effectiveQidByKey.get(entry.key) ?? null
    const hasDirectQid = Boolean(entry.qid)
    const hasEntityBucket = Boolean(multilingualPack?.byEntity?.[`${pack.workId}:${entry.key}`])
    const hasSingle = hasSingleWordByKey.get(entry.key)
    const hasMulti = hasMultiWordByKey.get(entry.key)
    const weight = weightByKey.get(entry.key) ?? 0
    const forms = norseFormsForEntry(multilingualPack, {
      qid: effQid,
      workId: pack.workId,
      key: entry.key,
      label: entry.label,
      matchNames: entry.matchNames,
      kind,
      language: lang,
      allowSingleWord: true,
      allowByName: true,
      decline: true,
    })
    for (const form of forms) {
      if (entry.matchNames.includes(form)) continue
      const existingOrigOwner = originalFormOwner.get(form)
      if (existingOrigOwner && existingOrigOwner !== entry.key) {
        // Never steal a form that already belongs to another entity in the canonical pack.
        continue
      }
      if (!candidatesByForm.has(form)) candidatesByForm.set(form, [])
      candidatesByForm.get(form).push({
        key: entry.key,
        effQid,
        hasDirectQid,
        fromEntityOverride: hasEntityBucket,
        kind,
        weight,
        hasSingle,
        hasMulti,
      })
    }
  }

  // Assign projected forms cleanly:
  // - Single candidate -> assign directly.
  // - Multiple candidates sharing the SAME effective Wikidata QID -> assign to the best-matching
  //   alias entry (multi-word entry for multi-word form, single-word entry for single-word form,
  //   preferring direct `identity.qid` on the pack, tie-broken by passage count) so `compileNameClaims`
  //   never drops a valid alias as ambiguous.
  // - Explicit single work-scoped `byEntity` override beating a generic `byName` fallback of the
  //   same kind (e.g. `faereyinga-saga:throndham` vs `throndheim`) -> explicit override wins.
  // - Multiple candidates with DIFFERENT identities -> drop to preserve the ambiguity guard!
  const additionsByKey = new Map()
  const addFor = (key, form) => {
    if (!additionsByKey.has(key)) additionsByKey.set(key, [])
    additionsByKey.get(key).push(form)
  }

  for (const [form, candidates] of candidatesByForm) {
    if (candidates.length === 1) {
      addFor(candidates[0].key, form)
      continue
    }
    const qids = new Set(candidates.map((c) => c.effQid).filter(Boolean))
    if (qids.size === 1 && candidates.every((c) => c.effQid)) {
      const isMultiForm = /\s/u.test(form)
      const sorted = [...candidates].sort((a, b) => {
        const aMatch = isMultiForm ? Number(a.hasMulti && !a.hasSingle) : Number(a.hasSingle)
        const bMatch = isMultiForm ? Number(b.hasMulti && !b.hasSingle) : Number(b.hasSingle)
        if (aMatch !== bMatch) return bMatch - aMatch
        if (a.hasDirectQid !== b.hasDirectQid) return Number(b.hasDirectQid) - Number(a.hasDirectQid)
        const aMulti = isMultiForm ? Number(a.hasMulti) : Number(a.hasSingle)
        const bMulti = isMultiForm ? Number(b.hasMulti) : Number(b.hasSingle)
        if (aMulti !== bMulti) return bMulti - aMulti
        if (a.weight !== b.weight) return b.weight - a.weight
        return a.key.localeCompare(b.key)
      })
      addFor(sorted[0].key, form)
      continue
    }
    const entityOverrides = candidates.filter((c) => c.fromEntityOverride)
    const kinds = new Set(candidates.map((c) => c.kind))
    if (entityOverrides.length === 1 && kinds.size === 1) {
      addFor(entityOverrides[0].key, form)
    }
    // Otherwise genuinely ambiguous across distinct entities -> intentionally omitted.
  }

  const augment = (entry) => {
    const added = additionsByKey.get(entry.key)
    if (!added || added.length === 0) return entry
    return { ...entry, matchNames: [...entry.matchNames, ...added] }
  }

  const { relations, ...withoutRelations } = baseClaims
  return {
    ...withoutRelations,
    ...(options.unitAligned && relations ? { relations } : {}),
    editionId,
    projectedFromEditionId: pack.editionId,
    language: lang,
    people: baseClaims.people.map(augment),
    places: baseClaims.places.map(augment),
    events: baseClaims.events.map(augment),
    groups: baseClaims.groups.map(augment),
  }
}

/**
 * Marks the names of a pack in one parsed edition and lists them as its entities. A pack holds the forms one
 * edition prints, so a non-Norse edition it was not built from is left unmarked. When a sibling edition of the
 * same Work is in Norwegian (`nob`/`nno`), Icelandic (`isl`), or Old Norse (`non`), the pack's canonical entities
 * are projected onto the sibling edition using `norse-multilingual-names.json` and Norse declensions, keeping
 * entity keys, Wikidata QIDs, and place coordinates identical while scoping unit-anchored relations safely.
 */
export function annotateFromPack(parsed, pack, editionId, options = {}) {
  if (!pack) return parsed
  let claims
  if (editionId === pack.editionId) {
    claims = namePackClaims(pack)
  } else {
    const language = options?.language ?? parsed?.language ?? parsed?.edition?.language ?? null
    if (!isNorseProjectionLanguage(language)) return parsed
    if (parsed?.workId && pack.workId && parsed.workId !== pack.workId) return parsed
    claims = projectClaimsForNorseEdition(pack, editionId, language, options)
    if (!claims) return parsed
  }
  const others = [...claims.events.map((entry) => ({ ...entry, kind: 'event' })), ...claims.groups.map((entry) => ({ ...entry, kind: 'group' }))]
  const annotated = annotateWithClaims(parsed, claims.people, claims.places, NAME_PACK_SOURCE, (entry) => (entry.qid ? 'historical figure' : NAMED_IN_TEXT), others)
  const marked = { ...annotated, namePack: claims }
  // A book with no period in its own subject headings is set in the years the pack was built for (the Library's
  // shelf, or the years its builder gave), so the map opens on them when it shows the book's places.
  if (marked.edition?.settingPeriod || !pack.setting) return marked
  const startYear = pack.setting.startYear ?? pack.setting.startTick
  const endYear = pack.setting.endYear ?? pack.setting.endTick
  if (!Number.isInteger(startYear) || !Number.isInteger(endYear)) return marked
  const formatPeriodYear = (year) => (year <= 0 ? `${1 - year} BCE` : `${year} CE`)
  const spanLabel = startYear === endYear ? formatPeriodYear(startYear) : `${formatPeriodYear(startYear)}–${formatPeriodYear(endYear)}`
  return { ...marked, edition: { ...marked.edition, settingPeriod: { startYear, endYear, place: null, name: null, subject: `Set in ${spanLabel}, as the Library gives it`, authority: null } } }
}

// The books whose people and places a person reviewed by hand: each curated name module registers its
// own counts when it loads, so shared code names no book.
const reviewedNames = new Map()

/** Records that a Work carries a reviewed name list of this many people and places. */
export function registerReviewedNames(workId, { people, places }) {
  reviewedNames.set(workId, { people, places })
}

/** The names asset of a catalog resource, or null when it has none. */
export const namePackAssetOf = (resource) => resource?.assets?.find((asset) => asset.id === NAME_PACK_ASSET_ID) ?? null

/**
 * What a corpus resource has of people and places in its text, for the Library to say before and after
 * download: 'reviewed' (a list a person checked), 'found' (the counts its names pack is pinned to in the
 * catalog), or 'none'.
 */
export function namesStatus(resource) {
  const reviewed = reviewedNames.get(resource.validator?.workId)
  if (reviewed) return { status: 'reviewed', ...reviewed }
  const pinned = namePackAssetOf(resource) ? resource.validator?.names : null
  if (!pinned) return { status: 'none' }
  return { status: 'found', people: pinned.people, places: pinned.places, events: pinned.events, groups: pinned.groups }
}
