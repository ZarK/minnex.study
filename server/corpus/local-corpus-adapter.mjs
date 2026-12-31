// Self-describing corpus adapter for `minnex.study-corpus/1` packs (both local personal imports
// under <studyHome>/local-packs/ and 3rd-party publisher feeds).
//
// Any pack carrying a valid `corpus.json` (`format: "minnex.study-corpus/1"`), one or more
// normalized `study-chapters/1` edition files, and an optional `names.json` (`minnex.work-names/3`
// or `minnex.work-names/4`) registers dynamically into CorpusRegistry so Reading, Table of
// Contents, Full-Text Search, Notes/Anchors, and People/Places work identically to built-in works
// and survive server restart automatically.

import { buildChapteredProseAdapter } from './chaptered-prose-adapter.mjs'
import { printedDivisionLabels } from './chaptered-prose.mjs'
import { corpusError } from './corpus-error.mjs'
import { annotateWithClaims } from './prose-names.mjs'
import {
  NAME_PACK_ASSET_ID,
  NAME_PACK_FORMAT_V4,
  NAME_PACK_LISTS,
  NAME_PACK_SOURCE,
  namePackClaims,
  placeClaimsOf,
  readNamePack,
} from './work-names.mjs'
import { normalizeIdentityObject } from './entity-ids.mjs'
import { WIKIDATA_SOURCE } from './three-musketeers-names.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, sortEntityReferences } from '../graph/corpus-graph.mjs'
import { buildThreeMusketeersPlaceIndex } from '../atlas/three-musketeers-places.mjs'

export const STUDY_CORPUS_FORMAT = 'minnex.study-corpus/1'
export const STUDY_CHAPTERS_FORMAT = 'study-chapters/1'
export { NAME_PACK_FORMAT_V4 }

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/u
const DIVISION_SEGMENT_RE = /^(?:[vbpcs]\d{1,4}[a-z]?|(?![vbpcs]\d+[a-z]*$)[a-z][a-z0-9-]{2,})$/u
const EXCERPT_FIELDS = new Set([
  'excerpt', 'excerpts', 'quote', 'quotes', 'context', 'contexts',
  'snippet', 'snippets', 'passage', 'passages', 'sentence', 'sentences', 'text',
])

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyText = (value) => typeof value === 'string' && value.trim().length > 0
const isWholeNumber = (value, min = 0) => Number.isInteger(value) && value >= min

function isRelationSentenceIndex(path, key, item) {
  return key === 'sentence' && /^pack\.relations\[\d+\]$/u.test(path) && isWholeNumber(item, 0)
}

function findExcerptField(rootValue, rootPath = 'pack') {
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

/** Validates a `minnex.study-corpus/1` manifest object and returns a list of problem strings. */
export function validateStudyCorpusManifest(manifest) {
  if (!isRecord(manifest)) return ['corpus.json must be a JSON object']
  const problems = []
  if (manifest.format !== STUDY_CORPUS_FORMAT) {
    problems.push(`format must be ${STUDY_CORPUS_FORMAT}`)
  }
  if (!isNonEmptyText(manifest.workId) || !ID_RE.test(manifest.workId)) {
    problems.push('workId must be a lowercase slug (letters, digits, hyphens)')
  }
  if (manifest.worldId !== undefined && (!isNonEmptyText(manifest.worldId) || !ID_RE.test(manifest.worldId))) {
    problems.push('worldId must be a lowercase slug when provided')
  }
  if (!isNonEmptyText(manifest.title)) {
    problems.push('title is required')
  }
  if (manifest.setting !== undefined && manifest.setting !== null) {
    if (!isRecord(manifest.setting)) {
      problems.push('setting must be an object or null')
    } else {
      const start = manifest.setting.startYear ?? manifest.setting.startTick
      const end = manifest.setting.endYear ?? manifest.setting.endTick
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) {
        problems.push('setting requires integer startYear/endYear (or startTick/endTick) with start <= end')
      }
    }
  }
  if (!Array.isArray(manifest.editions) || manifest.editions.length === 0) {
    problems.push('editions must be a non-empty list')
  } else {
    const editionIds = new Set()
    for (const [index, edition] of manifest.editions.entries()) {
      const at = `editions[${index}]`
      if (!isRecord(edition)) {
        problems.push(`${at} must be an object`)
        continue
      }
      const edId = edition.id ?? edition.editionId
      if (!isNonEmptyText(edId) || !ID_RE.test(edId)) {
        problems.push(`${at}.id must be a lowercase slug`)
      } else if (editionIds.has(edId)) {
        problems.push(`${at}.id repeats ${edId}`)
      } else {
        editionIds.add(edId)
      }
      if (!isNonEmptyText(edition.label)) problems.push(`${at}.label is required`)
      if (!isNonEmptyText(edition.language)) problems.push(`${at}.language is required`)
      if (!isNonEmptyText(edition.file) && !isNonEmptyText(edition.entryAsset) && !isNonEmptyText(edition.assetId)) {
        problems.push(`${at} must name its file, entryAsset, or assetId`)
      }
    }
  }
  const namesPath = typeof manifest.namesAsset === 'string'
    ? manifest.namesAsset
    : (isRecord(manifest.namesAsset) ? manifest.namesAsset.path : null)
  if (manifest.namesAsset !== undefined && manifest.namesAsset !== null && !isNonEmptyText(namesPath)) {
    problems.push('namesAsset must be a non-empty file path when provided')
  }
  return problems
}

/** Validates and parses a `study-chapters/1` JSON buffer into the chaptered-prose parsed shape. */
export function parseStudyChapters(bytes, fallback = {}) {
  let raw
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch (error) {
    throw new Error(`Chaptered edition file is not valid JSON: ${error.message}`)
  }
  if (!isRecord(raw) || raw.format !== STUDY_CHAPTERS_FORMAT) {
    throw new Error(`Edition content must have format "${STUDY_CHAPTERS_FORMAT}".`)
  }
  if (!Array.isArray(raw.books) || raw.books.length === 0) {
    throw new Error('Edition content must contain at least one chapter.')
  }
  const seenSlugs = new Set()
  const books = []
  for (let index = 0; index < raw.books.length; index += 1) {
    const chapter = raw.books[index]
    if (!isRecord(chapter)) throw new Error(`books[${index}] must be an object.`)
    const slug = isNonEmptyText(chapter.slug) ? chapter.slug.trim() : `c${index + 1}`
    const segments = slug.split('/')
    if (!segments.every((segment) => DIVISION_SEGMENT_RE.test(segment))) {
      throw new Error(`books[${index}] has invalid division slug "${slug}".`)
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`books[${index}] duplicates division slug "${slug}".`)
    }
    seenSlugs.add(slug)
    const title = isNonEmptyText(chapter.title) ? chapter.title.trim() : `Chapter ${index + 1}`
    if (!Array.isArray(chapter.units) || chapter.units.length === 0) {
      throw new Error(`Chapter "${title}" has no readable paragraphs.`)
    }
    const units = []
    for (let uIndex = 0; uIndex < chapter.units.length; uIndex += 1) {
      const unit = chapter.units[uIndex]
      const text = typeof unit === 'string' ? unit.trim() : (typeof unit?.text === 'string' ? unit.text.trim() : '')
      if (!text) continue
      const token = isRecord(unit) && isNonEmptyText(String(unit.unit ?? ''))
        ? String(unit.unit).replace(/^u/u, '')
        : String(units.length + 1)
      const normalized = { unit: token, text }
      if (isRecord(unit) && isNonEmptyText(unit.paragraphStyle)) normalized.paragraphStyle = unit.paragraphStyle
      if (isRecord(unit) && Array.isArray(unit.footnotes) && unit.footnotes.length > 0) {
        normalized.footnotes = unit.footnotes.filter((note) => typeof note === 'string' && note.trim().length > 0)
      }
      units.push(normalized)
    }
    if (units.length === 0) throw new Error(`Chapter "${title}" has no non-empty text units.`)
    books.push({ slug, title, units })
  }

  const dividers = new Map()
  if (Array.isArray(raw.dividers)) {
    for (const entry of raw.dividers) {
      if (Array.isArray(entry) && entry.length === 2 && isNonEmptyText(entry[0]) && isNonEmptyText(entry[1])) {
        dividers.set(entry[0], entry[1])
      } else if (isRecord(entry) && isNonEmptyText(entry.path) && isNonEmptyText(entry.title)) {
        dividers.set(entry.path, entry.title)
      }
    }
  }

  const settingSource = raw.setting ?? fallback.setting ?? null
  let settingPeriod = null
  if (isRecord(settingSource)) {
    const startYear = settingSource.startYear ?? settingSource.startTick
    const endYear = settingSource.endYear ?? settingSource.endTick
    if (Number.isInteger(startYear) && Number.isInteger(endYear) && startYear <= endYear) {
      settingPeriod = {
        startYear,
        endYear,
        place: isNonEmptyText(settingSource.place) ? settingSource.place : null,
        name: isNonEmptyText(settingSource.name) ? settingSource.name : null,
        subject: isNonEmptyText(settingSource.subject) ? settingSource.subject : 'Pack setting',
        authority: isNonEmptyText(settingSource.authority) ? settingSource.authority : null,
      }
    }
  }

  return {
    workId: raw.workId ?? fallback.workId,
    editionId: raw.editionId ?? fallback.editionId,
    language: raw.language ?? fallback.language ?? 'eng',
    books,
    dividers,
    edition: {
      title: raw.title ?? fallback.title ?? '',
      author: raw.author ?? fallback.author ?? '',
      translator: raw.translator ?? '',
      language: raw.language ?? fallback.language ?? 'eng',
      settingPeriod,
    },
  }
}

function normalizeV4Identity(identity) {
  const normalized = normalizeIdentityObject(identity)
  if (!normalized) return {}
  return {
    ...(normalized.qid ? { qid: normalized.qid } : {}),
    authorityId: normalized.id,
    identityId: normalized.id,
    ...(normalized.referenceUrl ? { referenceUrl: normalized.referenceUrl } : {}),
  }
}

function normalizeV4Point(point, sources, packWorldId = 'earth') {
  if (!isRecord(point)) return null
  const lon = typeof point.lon === 'number' ? point.lon : (typeof point.x === 'number' ? point.x : null)
  const lat = typeof point.lat === 'number' ? point.lat : (typeof point.y === 'number' ? point.y : null)
  if (lon === null || lat === null || !Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const effectiveWorldId = isNonEmptyText(point.worldId) ? point.worldId : packWorldId
  const planarAllowed = (effectiveWorldId && effectiveWorldId !== 'earth') || point.crs === 'planar-bounds'
  if (!planarAllowed && (Math.abs(lon) > 180 || Math.abs(lat) > 90)) return null
  const source = sources.get(point.source)
  return {
    point: [lon, lat],
    ...(effectiveWorldId ? { worldId: effectiveWorldId } : {}),
    ...(isNonEmptyText(point.surfaceId) ? { surfaceId: point.surfaceId } : {}),
    ...(isNonEmptyText(point.levelId) ? { levelId: point.levelId } : {}),
    featureId: isNonEmptyText(point.featureId) ? point.featureId : `${lon},${lat}`,
    source: source
      ? { id: source.id, label: source.attribution ?? source.id, kind: 'gazetteer', rights: source.rights ?? '', url: source.url ?? '' }
      : { id: point.source ?? 'local', label: point.source ?? 'Pack gazetteer', kind: 'gazetteer', rights: '', url: '' },
  }
}

function parseV4NamePack(pack) {
  const problems = []
  if (!isNonEmptyText(pack.workId)) problems.push('no workId')
  if (!isNonEmptyText(pack.editionId)) problems.push('no editionId')
  const excerpt = findExcerptField(pack, 'pack')
  if (excerpt) problems.push(`${excerpt} holds prose text from the book`)
  const packWorldId = isNonEmptyText(pack.worldId) ? pack.worldId : 'earth'
  const sources = new Map()
  if (Array.isArray(pack.data)) {
    for (const [index, source] of pack.data.entries()) {
      if (!isRecord(source) || !isNonEmptyText(source.id)) {
        problems.push(`data[${index}] has no id`)
      } else {
        sources.set(source.id, source)
      }
    }
  }
  const lists = {}
  const keys = new Set()
  for (const [listName, kind] of Object.entries(NAME_PACK_LISTS)) {
    const entries = pack[listName] ?? []
    if (!Array.isArray(entries)) {
      problems.push(`${listName} is not a list`)
      continue
    }
    lists[listName] = []
    for (const [index, entry] of entries.entries()) {
      const at = `${listName}[${index}]`
      if (!isRecord(entry) || !isNonEmptyText(entry.key) || !isNonEmptyText(entry.label)) {
        problems.push(`${at} requires key and label`)
        continue
      }
      if (keys.has(entry.key)) {
        problems.push(`${at} repeats key ${entry.key}`)
        continue
      }
      keys.add(entry.key)
      if (!Array.isArray(entry.matchNames) || entry.matchNames.length === 0 || !entry.matchNames.every(isNonEmptyText)) {
        problems.push(`${at} requires non-empty matchNames`)
        continue
      }
      if (entry.kind !== undefined && entry.kind !== kind) {
        problems.push(`${at} has mismatched kind ${entry.kind}`)
        continue
      }
      const idFields = normalizeV4Identity(entry.identity)
      const base = {
        key: entry.key,
        label: entry.label,
        matchNames: entry.matchNames,
        ...(Array.isArray(entry.notNames) ? { notNames: entry.notNames } : {}),
        ...(idFields.qid ? { qid: idFields.qid } : {}),
        ...(idFields.authorityId ? { authorityId: idFields.authorityId, identityId: idFields.identityId } : {}),
        ...(idFields.referenceUrl ? { referenceUrl: idFields.referenceUrl } : {}),
        confidence: isNonEmptyText(entry.confidence) ? entry.confidence : 'medium',
      }
      if (kind === 'place') {
        const located = normalizeV4Point(entry.point, sources, packWorldId)
        const spatial = {
          ...(isNonEmptyText(entry.spatialRole) ? { spatialRole: entry.spatialRole } : {}),
          ...(entry.approximate === true ? { approximate: true } : entry.approximate === false ? { approximate: false } : {}),
        }
        lists[listName].push(located ? { ...base, ...spatial, ...located } : { ...base, ...spatial, point: null })
      } else {
        lists[listName].push(base)
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`The names pack is not whole: ${problems.slice(0, 5).join('; ')}`)
  }
  return {
    format: pack.format,
    ...(isNonEmptyText(pack.worldId) ? { worldId: pack.worldId } : {}),
    workId: pack.workId,
    editionId: pack.editionId,
    setting: pack.setting ?? null,
    claims: {
      workId: pack.workId,
      editionId: pack.editionId,
      ...(isNonEmptyText(pack.worldId) ? { worldId: pack.worldId } : {}),
      setting: pack.setting ?? null,
      people: lists.people ?? [],
      places: placeClaimsOf({ places: lists.places ?? [] }),
      events: lists.events ?? [],
      groups: lists.groups ?? [],
      ...(Array.isArray(pack.relations) ? { relations: pack.relations } : {}),
    },
    counts: {
      people: (lists.people ?? []).length,
      places: (lists.places ?? []).length,
      events: (lists.events ?? []).length,
      groups: (lists.groups ?? []).length,
    },
  }
}

/**
 * Reads and validates a pack's `names.json` supporting `memex.work-names/2`,
 * `minnex.work-names/3` (and `memex.work-names/3`), and `minnex.work-names/4`.
 */
export function readStudyNamePack(bytes) {
  let raw
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch (error) {
    throw new Error(`The names pack is not JSON: ${error.message}`)
  }
  if (!isRecord(raw)) throw new Error('The names pack must be a JSON object.')
  if (raw.format === NAME_PACK_FORMAT_V4) {
    return parseV4NamePack(raw)
  }
  const pack = readNamePack(bytes)
  const claims = namePackClaims(pack)
  return {
    format: pack.format,
    workId: pack.workId,
    editionId: pack.editionId,
    setting: pack.setting ?? null,
    claims,
    counts: {
      people: pack.people.length,
      places: pack.places.length,
      events: pack.events.length,
      groups: pack.groups.length,
    },
  }
}

function referenceLabelForUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./iu, '')
  } catch {
    return url
  }
}

function buildLocalNodes(parsed, corpusId, workId, editionId, adapter) {
  const claimMetaByKey = new Map()
  for (const listName of ['people', 'places', 'events', 'groups']) {
    for (const claim of parsed.namePack?.[listName] ?? []) {
      if (!claim?.key) continue
      claimMetaByKey.set(claim.key, {
        authorityId: claim.authorityId ?? claim.identityId ?? null,
        referenceUrl: claim.referenceUrl ?? null,
      })
    }
  }
  const nodes = []
  for (const entity of parsed.entities ?? []) {
    if ((entity.attestations?.length ?? 0) === 0) continue
    const meta = claimMetaByKey.get(entity.key)
    const provenance = [NAME_PACK_SOURCE]
    if (entity.qid) provenance.push({ ...WIKIDATA_SOURCE, url: `https://www.wikidata.org/wiki/${entity.qid}` })
    if (meta?.referenceUrl) {
      provenance.push({
        id: `reference:${entity.key}`,
        label: referenceLabelForUrl(meta.referenceUrl),
        kind: 'reference',
        url: meta.referenceUrl,
      })
    }
    const authorityIds = []
    const authorityId = entity.authorityId ?? meta?.authorityId
    if (authorityId) authorityIds.push(authorityId)
    else if (entity.qid) authorityIds.push(`wikidata:${entity.qid}`)
    const node = {
      id: `${workId}:${entity.kind}:${entity.key}`,
      kind: entity.kind,
      label: entity.label,
      corpusId,
      workId,
      corpusRefs: entity.attestations.map((attestation) => {
        const address = adapter.unitAddress(workId, attestation.book, attestation.unit)
        return {
          corpusId,
          workId,
          editionId,
          start: address,
          end: address,
          displayAddress: adapter.unitDisplayAddress(attestation.book, attestation.unit, workId, parsed),
        }
      }),
      groupIds: [],
      provenance,
      alternatives: [],
    }
    if (authorityIds.length > 0) node.authorityIds = authorityIds
    if (entity.description) node.summary = entity.description
    nodes.push(node)
  }
  return nodes
}

/**
 * Builds a complete `corpus-registry.mjs` entry for a `minnex.study-corpus/1` resource.
 */
export function buildStudyCorpusEntry(resource, manifest) {
  const corpusId = manifest.workId
  const workId = manifest.workId
  const worldId = manifest.worldId ?? 'earth'
  const authors = Array.isArray(manifest.authors) && manifest.authors.length > 0
    ? manifest.authors.filter(isNonEmptyText)
    : (Array.isArray(manifest.author)
      ? manifest.author.filter(isNonEmptyText)
      : (isNonEmptyText(manifest.author) ? [manifest.author.trim()] : []))
  const hasNames = Boolean(
    manifest.namesAsset
    || (resource.assets ?? []).some((asset) => asset.id === NAME_PACK_ASSET_ID),
  )

  const workEditions = manifest.editions.map((edition, index) => {
    const editionId = edition.id ?? edition.editionId
    const entryPath = edition.file ?? edition.entryAsset
    const matchedAsset = entryPath
      ? (resource.assets ?? []).find((asset) => asset.name === entryPath || asset.id === edition.assetId)
      : null
    const assetId = edition.assetId ?? matchedAsset?.id ?? `edition-${index + 1}`
    return {
      id: editionId,
      label: edition.label,
      language: edition.language,
      resourceId: resource.id,
      assetIds: [assetId],
      spinePaths: Array.isArray(edition.spinePaths) ? edition.spinePaths : [],
    }
  })

  const works = [
    {
      id: workId,
      title: manifest.title,
      authors,
      originalLanguage: manifest.language ?? workEditions[0]?.language ?? 'eng',
      editions: workEditions,
    },
  ]

  const baseAdapter = buildChapteredProseAdapter({
    corpusId,
    label: manifest.title,
    works,
  })

  // Track chapter ordering per edition as editions are parsed so search result sorting works even
  // when a local corpus manifest didn't list explicit spinePaths.
  const discoveredOrdinals = new Map()

  const adapter = {
    ...baseAdapter,
    worldId,
    editionsMetadata(catalog) {
      const target = catalog.find((candidate) => candidate.id === resource.id)
      if (!target) return []
      const namesPresent = (target.assets ?? []).some((asset) => asset.id === NAME_PACK_ASSET_ID)
      return workEditions.map((edition) => ({
        id: edition.id,
        corpusId,
        workId,
        label: edition.label,
        language: edition.language,
        scheme: 'prose',
        rights: target.rights,
        attribution: target.attribution,
        sourceName: target.sourceName,
        resourceId: target.id,
        assetId: edition.assetIds[0],
        assetIds: [...edition.assetIds, ...(namesPresent ? [NAME_PACK_ASSET_ID] : [])],
        ...(namesPresent ? { optionalAssetIds: [NAME_PACK_ASSET_ID] } : {}),
      }))
    },
    worksMetadata(catalog) {
      const editions = this.editionsMetadata(catalog)
      if (editions.length === 0) return []
      return [{
        id: workId,
        corpusId,
        worldId,
        title: manifest.title,
        authors: [...authors],
        originalLanguage: manifest.language ?? editions[0].language,
        editionIds: editions.map((edition) => edition.id),
      }]
    },
    parseEdition(assets, descriptor) {
      const files = Array.isArray(assets)
        ? new Map(assets.map((asset) => [asset.assetId, asset.bytes]))
        : new Map([[descriptor.assetId, assets]])
      const editionBytes = files.get(descriptor.assetId)
      if (!editionBytes) throw new Error(`Missing edition content asset ${descriptor.assetId} for ${workId}.`)
      const parsed = parseStudyChapters(editionBytes, {
        workId,
        editionId: descriptor.id,
        title: manifest.title,
        author: authors[0] ?? '',
        language: descriptor.language ?? manifest.language ?? 'eng',
        setting: manifest.setting ?? null,
      })
      parsed.books.forEach((book, index) => {
        if (!discoveredOrdinals.has(book.slug)) discoveredOrdinals.set(book.slug, index)
      })
      const labels = printedDivisionLabels(parsed)
      const namesBytes = files.get(NAME_PACK_ASSET_ID)
      let result = parsed
      if (namesBytes) {
        const namePack = readStudyNamePack(namesBytes)
        const otherClaims = [
          ...(namePack.claims.events ?? []).map((claim) => ({ ...claim, kind: 'event' })),
          ...(namePack.claims.groups ?? []).map((claim) => ({ ...claim, kind: 'group' })),
        ]
        result = annotateWithClaims(
          parsed,
          namePack.claims.people ?? [],
          namePack.claims.places ?? [],
          NAME_PACK_SOURCE,
          (claim) => (claim.qid ? 'historical' : 'character'),
          otherClaims,
        )
        result.namePack = namePack.claims
      }
      if (labels) result.divisionLabels = labels
      return result
    },
    addressSortKey(address) {
      const baseKey = baseAdapter.addressSortKey(address)
      if (baseKey) return baseKey
      const scope = baseAdapter.parseAddress(address)
      if (!scope || scope.work !== workId) return null
      const ordinal = discoveredOrdinals.get(scope.book)
      if (ordinal !== undefined) {
        return [0, ordinal, scope.unitStart === undefined ? -1 : Number(scope.unitStart)]
      }
      const chapterNum = scope.book.match(/(\d+)/u)
      return [0, chapterNum ? Number(chapterNum[1]) : 0, scope.unitStart === undefined ? -1 : Number(scope.unitStart)]
    },
  }

  async function loadPrimaryParsed(resourceStore) {
    const edition = workEditions[0]
    if (!edition) return null
    const manifestRecord = await resourceStore.readActiveManifest(resource.id).catch(() => null)
    if (!manifestRecord) return null
    const editionAsset = await resourceStore.readInstalledAsset(resource.id, edition.assetIds[0])
    const assets = [{ assetId: edition.assetIds[0], bytes: editionAsset.bytes }]
    if (hasNames) {
      const namesAsset = await resourceStore.readInstalledAsset(resource.id, NAME_PACK_ASSET_ID).catch(() => null)
      if (namesAsset) assets.push({ assetId: NAME_PACK_ASSET_ID, bytes: namesAsset.bytes })
    }
    const parsed = adapter.parseEdition(assets, { id: edition.id, workId, language: edition.language, assetId: edition.assetIds[0] })
    return { parsed, edition, sourceVersion: manifestRecord.sourceVersion }
  }

  // Memoize places index per resource sourceVersion so repeated passage/entity queries stay fast.
  let cachedPlacesKey = null
  let cachedPlacesIndex = null

  async function loadPlacesIndex(placeSources) {
    const resourceStore = placeSources?.resourceStore
    if (!resourceStore || !hasNames) return { index: new Map(), places: [], byKey: new Map() }
    const manifestRecord = await resourceStore.readActiveManifest(resource.id).catch(() => null)
    if (!manifestRecord) {
      cachedPlacesKey = null
      cachedPlacesIndex = null
      return { index: new Map(), places: [], byKey: new Map() }
    }
    const key = `${resource.id}@${manifestRecord.sourceVersion}`
    if (cachedPlacesKey === key && cachedPlacesIndex) return cachedPlacesIndex
    const loaded = await loadPrimaryParsed(resourceStore).catch(() => null)
    if (!loaded?.parsed?.namePack) return { index: new Map(), places: [], byKey: new Map() }
    const built = buildThreeMusketeersPlaceIndex(
      loaded.parsed,
      adapter,
      workId,
      loaded.edition.id,
      loaded.parsed.namePack.places,
    )
    cachedPlacesKey = key
    cachedPlacesIndex = built
    return built
  }

  return {
    id: corpusId,
    label: manifest.title,
    scheme: 'prose',
    worldId,
    dynamic: true,
    resourceId: resource.id,
    adapter,

    collectUnits(parsed, scope) {
      const book = adapter.findBook(parsed, scope.book)
      return {
        units: book ? adapter.passageUnits(book, scope) : [],
        book: book ?? null,
      }
    },

    decorateUnits: (units, lookups) => adapter.decorateUnits(
      units,
      lookups.resolveCorpusEntityId
        ? (label, key) => lookups.resolveCorpusEntityId(corpusId, label, key)
        : null,
    ),

    async align({ scope, address, baseParsed, targetEditionIds }) {
      const book = adapter.findBook(baseParsed, scope.book)
      const baseUnits = book ? adapter.passageUnits(book, scope) : []
      if (baseUnits.length === 0) {
        throw corpusError('unknown-address', `${address} is not present in the base edition.`)
      }
      return adapter.alignment(address, targetEditionIds)
    },

    ...(hasNames ? {
      graph: {
        resourceIds: [resource.id],
        build: async (resourceStore) => {
          const loaded = await loadPrimaryParsed(resourceStore)
          if (!loaded?.parsed?.namePack) {
            return { workId, nodes: [], edges: [], groups: [], memberships: [], events: [], warnings: [], normalizedLabelIndex: buildNormalizedLabelIndex([]) }
          }
          const nodes = buildLocalNodes(loaded.parsed, corpusId, workId, loaded.edition.id, adapter)
          sortEntityReferences(nodes, adapter)
          return {
            workId,
            nodes,
            edges: deriveCoMentionEdges(nodes, []),
            groups: [],
            memberships: [],
            events: [],
            warnings: [],
            normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
          }
        },
      },
      places: async (placeSources, address) => (await loadPlacesIndex(placeSources)).index.get(address) ?? [],
      placesForEntity: async (placeSources, entityId) => {
        const [, kind, key] = entityId.split(':')
        if (kind !== 'place') return []
        const place = (await loadPlacesIndex(placeSources)).byKey.get(key)
        return place ? [place] : []
      },
    } : {}),
  }
}
