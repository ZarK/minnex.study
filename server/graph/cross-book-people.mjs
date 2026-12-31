// Cross-book person reconciliation pack validator, pure in-memory index, and mtime/size-cached
// loader consumed by GraphService / EntityJourneyService.
//
// Format: `minnex.cross-book-people/1` — strictly IDs, labels, QIDs, basis, catalog resourceIds,
// and structured anomaly reasons with ZERO raw literary prose.
//
// Dynamic library awareness:
//   - Callers pass an `isInstalled` predicate `(member) => boolean` or a `Set`/`Iterable` of
//     installed `workId` / `resourceId` values to filter or partition members dynamically against
//     the books actually fetched on this device.
//   - `clusterForEntity` and `siblingsForEntity` hide cross-book links whenever fewer than 2
//     distinct works in the cluster are installed (so Atlas plots & live passage links only ever
//     touch installed books).
//   - `partitionSiblingsForEntity` / `partitionSiblingsByInstalled` separate installed siblings
//     from not-yet-installed Library entries (`available`) so the UI can show a calm
//     "Available in the Library" link with each entry's catalog `resourceId`.

import { readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CROSS_BOOK_PEOPLE_FORMAT = 'minnex.cross-book-people/1'

export const VALID_BASES = Object.freeze([
  'wikidata',
  'bible-wikidata',
  'cycle',
  'verified-name',
])
const VALID_BASES_SET = new Set(VALID_BASES)

export const VALID_MATCH_METHODS = Object.freeze([
  'qid',
  'verified-name-era',
  'bible-tipnr-bridge',
  'cycle-name',
  'cycle-alias',
  'odyssey-bridge',
  'edda-myth',
])
const VALID_MATCH_METHODS_SET = new Set(VALID_MATCH_METHODS)

const QID_RE = /^Q\d+$/u
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/u

// A cross-book pack never carries raw prose from any book or corpus.
const FORBIDDEN_PROSE_FIELDS = new Set([
  'excerpt',
  'excerpts',
  'quote',
  'quotes',
  'context',
  'contexts',
  'snippet',
  'snippets',
  'passage',
  'passages',
  'sentence',
  'sentences',
  'text',
  'verseText',
])

const DEFAULT_REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const DEFAULT_CROSS_BOOK_PEOPLE_PATH = join(
  DEFAULT_REPOSITORY_ROOT,
  'reviewed-sources',
  'cross-book-people.json',
)

const isText = (value) => typeof value === 'string' && value.trim().length > 0
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isWholeNumber = (value, min = 0) => Number.isInteger(value) && value >= min
const isIsoDate = (value) => typeof value === 'string' && ISO_DATE_RE.test(value) && Number.isFinite(Date.parse(value))

function findForbiddenProseField(value, path) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = findForbiddenProseField(value[i], `${path}[${i}]`)
      if (found) return found
    }
    return null
  }
  if (!isRecord(value)) return null
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_PROSE_FIELDS.has(key)) return `${path}.${key}`
    const found = findForbiddenProseField(item, `${path}.${key}`)
    if (found) return found
  }
  return null
}

function workKeyOf(member) {
  return `${member.corpusId ?? ''}\0${member.workId ?? ''}`
}

function distinctWorkCount(members) {
  const seen = new Set()
  for (const member of members ?? []) seen.add(workKeyOf(member))
  return seen.size
}

/**
 * Normalizes a caller-supplied installed filter (predicate function, Set, or Iterable of
 * installed `workId` / `resourceId` strings) into a `(member) => boolean` predicate, or `null`
 * when no filter was provided.
 */
function toInstalledPredicate(filter) {
  if (typeof filter === 'function') return (member) => Boolean(filter(member))
  if (filter instanceof Set) {
    return (member) => Boolean(
      (member?.workId && filter.has(member.workId))
      || (member?.resourceId && filter.has(member.resourceId)),
    )
  }
  if (filter && typeof filter[Symbol.iterator] === 'function' && typeof filter !== 'string') {
    const set = new Set(filter)
    return (member) => Boolean(
      (member?.workId && set.has(member.workId))
      || (member?.resourceId && set.has(member.resourceId)),
    )
  }
  return null
}

/**
 * Validates a `minnex.cross-book-people/1` pack. Returns an array of problem descriptions;
 * an empty array means the pack is valid and safe to load.
 *
 * @param {unknown} pack
 * @returns {string[]}
 */
export function validateCrossBookPeoplePack(pack) {
  if (!isRecord(pack)) return ['pack is not an object']
  const problems = []

  if (pack.format !== CROSS_BOOK_PEOPLE_FORMAT) {
    problems.push(`format must be ${CROSS_BOOK_PEOPLE_FORMAT}, got ${String(pack.format)}`)
  }
  if (!isIsoDate(pack.generatedAt)) {
    problems.push('generatedAt must be an ISO-8601 date/timestamp')
  }

  if (!isRecord(pack.sources)) {
    problems.push('sources is not an object')
  } else {
    if (!isWholeNumber(pack.sources.workNamesCount, 0)) problems.push('sources.workNamesCount must be a non-negative integer')
    for (const flag of ['hasBible', 'hasLineage', 'hasOdyssey']) {
      if (typeof pack.sources[flag] !== 'boolean') problems.push(`sources.${flag} must be a boolean`)
    }
    if (pack.sources.hasEddas !== undefined && typeof pack.sources.hasEddas !== 'boolean') {
      problems.push('sources.hasEddas must be a boolean when present')
    }
  }

  const proseField = findForbiddenProseField(pack, 'pack')
  if (proseField) problems.push(`${proseField} contains forbidden raw prose field`)

  const clusterIds = new Set()
  const qidClusterOwners = new Map()
  const entityOwners = new Map()
  const basisCounts = { wikidata: 0, 'bible-wikidata': 0, cycle: 0, 'verified-name': 0 }
  let totalMembers = 0

  if (!Array.isArray(pack.clusters)) {
    problems.push('clusters is not an array')
  } else {
    for (let i = 0; i < pack.clusters.length; i += 1) {
      const cluster = pack.clusters[i]
      const at = `clusters[${i}]`
      if (!isRecord(cluster)) {
        problems.push(`${at} is not an object`)
        continue
      }
      if (!isText(cluster.id)) {
        problems.push(`${at} has no id`)
      } else if (clusterIds.has(cluster.id)) {
        problems.push(`${at} repeats cluster id ${cluster.id}`)
      } else {
        clusterIds.add(cluster.id)
      }
      if (!isText(cluster.label)) problems.push(`${at} has no label`)
      if (!VALID_BASES_SET.has(cluster.basis)) {
        problems.push(`${at} has invalid basis ${String(cluster.basis)}`)
      } else {
        basisCounts[cluster.basis] += 1
      }
      if (cluster.qid !== undefined && cluster.qid !== null) {
        if (typeof cluster.qid !== 'string' || !QID_RE.test(cluster.qid)) {
          problems.push(`${at} has invalid qid ${String(cluster.qid)}`)
        } else if (qidClusterOwners.has(cluster.qid)) {
          problems.push(`${at} repeats qid ${cluster.qid} already owned by ${qidClusterOwners.get(cluster.qid)}`)
        } else {
          qidClusterOwners.set(cluster.qid, cluster.id ?? at)
        }
      } else if (cluster.basis === 'wikidata' || cluster.basis === 'bible-wikidata') {
        problems.push(`${at} with basis ${cluster.basis} requires a qid`)
      }
      if (cluster.cycleId !== undefined && !isText(cluster.cycleId)) {
        problems.push(`${at} has invalid cycleId`)
      }

      if (!Array.isArray(cluster.members) || cluster.members.length < 2) {
        problems.push(`${at} must have at least 2 members`)
        continue
      }
      const memberWorks = new Set()
      const memberEntitiesInCluster = new Set()
      for (let j = 0; j < cluster.members.length; j += 1) {
        const member = cluster.members[j]
        const mat = `${at}.members[${j}]`
        if (!isRecord(member)) {
          problems.push(`${mat} is not an object`)
          continue
        }
        totalMembers += 1
        if (!isText(member.entityId)) {
          problems.push(`${mat} has no entityId`)
        } else {
          if (memberEntitiesInCluster.has(member.entityId)) {
            problems.push(`${mat} duplicates entityId ${member.entityId} inside cluster`)
          } else {
            memberEntitiesInCluster.add(member.entityId)
          }
          if (entityOwners.has(member.entityId)) {
            problems.push(`${mat} entityId ${member.entityId} already belongs to cluster ${entityOwners.get(member.entityId)}`)
          } else {
            entityOwners.set(member.entityId, cluster.id ?? at)
          }
        }
        if (!isText(member.corpusId)) problems.push(`${mat} has no corpusId`)
        if (!isText(member.workId)) problems.push(`${mat} has no workId`)
        if (!isText(member.label)) problems.push(`${mat} has no label`)
        if (!VALID_MATCH_METHODS_SET.has(member.matchMethod)) {
          problems.push(`${mat} has invalid matchMethod ${String(member.matchMethod)}`)
        }
        if (member.resourceId !== undefined && !isText(member.resourceId)) {
          problems.push(`${mat} has invalid resourceId`)
        }
        if (isText(member.corpusId) && isText(member.workId)) {
          memberWorks.add(workKeyOf(member))
        }
      }
      if (memberWorks.size < 2) {
        problems.push(`${at} (${cluster.id ?? 'unknown'}) must span at least 2 distinct works`)
      }
    }
  }

  if (!Array.isArray(pack.anomalies)) {
    problems.push('anomalies is not an array')
  } else {
    for (let i = 0; i < pack.anomalies.length; i += 1) {
      const anomaly = pack.anomalies[i]
      const at = `anomalies[${i}]`
      if (!isRecord(anomaly)) {
        problems.push(`${at} is not an object`)
        continue
      }
      if (!isText(anomaly.entityId)) problems.push(`${at} has no entityId`)
      if (!isText(anomaly.workId)) problems.push(`${at} has no workId`)
      if (!isText(anomaly.label)) problems.push(`${at} has no label`)
      if (typeof anomaly.qid !== 'string' || !QID_RE.test(anomaly.qid)) problems.push(`${at} has invalid qid`)
      if (!isText(anomaly.reason)) problems.push(`${at} has no reason`)
      if (!isText(anomaly.detail)) problems.push(`${at} has no detail`)
    }
  }

  if (!isRecord(pack.stats)) {
    problems.push('stats is not an object')
  } else {
    if (Array.isArray(pack.clusters) && pack.stats.clusters !== pack.clusters.length) {
      problems.push(`stats.clusters (${pack.stats.clusters}) does not match clusters.length (${pack.clusters.length})`)
    }
    if (pack.stats.members !== totalMembers) {
      problems.push(`stats.members (${pack.stats.members}) does not match total members (${totalMembers})`)
    }
    if (Array.isArray(pack.anomalies) && pack.stats.anomaliesFlagged !== pack.anomalies.length) {
      problems.push(`stats.anomaliesFlagged (${pack.stats.anomaliesFlagged}) does not match anomalies.length (${pack.anomalies.length})`)
    }
    if (!isRecord(pack.stats.byBasis)) {
      problems.push('stats.byBasis is not an object')
    } else {
      for (const basis of VALID_BASES) {
        if (pack.stats.byBasis[basis] !== basisCounts[basis]) {
          problems.push(`stats.byBasis.${basis} (${pack.stats.byBasis[basis]}) does not match counted ${basisCounts[basis]}`)
        }
      }
    }
  }

  return problems
}

/**
 * Separates a sibling member list into `{ installed, available }` using a dynamic installed
 * predicate or Set/Iterable of installed `workId`/`resourceId` values. Each returned member copy
 * carries `installed: boolean`.
 *
 * @param {Array<object>} siblings
 * @param {((member: object) => boolean) | Set<string> | Iterable<string> | null | undefined} isInstalled
 * @returns {{ installed: Array<object>, available: Array<object> }}
 */
export function partitionSiblingsByInstalled(siblings, isInstalled) {
  const list = Array.isArray(siblings) ? siblings : []
  const predicate = toInstalledPredicate(isInstalled)
  if (!predicate) {
    return {
      installed: list.map((member) => ({ ...member, installed: true })),
      available: [],
    }
  }
  const installed = []
  const available = []
  for (const member of list) {
    const isPresent = predicate(member)
    const annotated = { ...member, installed: isPresent }
    if (isPresent) installed.push(annotated)
    else available.push(annotated)
  }
  return { installed, available }
}

/**
 * Builds a fast in-memory lookup index from a validated `minnex.cross-book-people/1` pack.
 * Returns `null` for null/invalid packs.
 *
 * @param {object | null | undefined} pack
 * @param {{ validate?: boolean }} [options]
 */
export function indexCrossBookPeople(pack, { validate = true } = {}) {
  if (!isRecord(pack)) return null
  if (validate && validateCrossBookPeoplePack(pack).length > 0) return null

  const byEntityId = new Map()
  const byClusterId = new Map()
  const byQid = new Map()
  const anomalyByEntityId = new Map()

  for (const cluster of pack.clusters ?? []) {
    byClusterId.set(cluster.id, cluster)
    if (cluster.qid) byQid.set(cluster.qid, cluster)
    for (const member of cluster.members ?? []) {
      byEntityId.set(member.entityId, cluster)
    }
  }

  for (const anomaly of pack.anomalies ?? []) {
    if (!anomalyByEntityId.has(anomaly.entityId)) {
      anomalyByEntityId.set(anomaly.entityId, anomaly)
    }
  }

  function filterCluster(cluster, options = {}) {
    if (!cluster) return null
    const predicate = toInstalledPredicate(options?.isInstalled ?? options?.installed)
    if (!predicate) return cluster

    const installedMembers = []
    const availableMembers = []
    const annotatedMembers = []
    for (const member of cluster.members) {
      const present = predicate(member)
      const annotated = { ...member, installed: present }
      annotatedMembers.push(annotated)
      if (present) installedMembers.push(annotated)
      else availableMembers.push(annotated)
    }
    const hasInstalledCrossBook = distinctWorkCount(installedMembers) >= 2

    if (options.includeAvailable) {
      return {
        ...cluster,
        members: annotatedMembers,
        installedMembers,
        availableMembers,
        hasInstalledCrossBook,
      }
    }

    if (!hasInstalledCrossBook) return null
    return {
      ...cluster,
      members: installedMembers,
    }
  }

  /**
   * Returns the reconciliation cluster for `entityId`, or `null`.
   * When `{ isInstalled }` or `{ installed }` is provided, filters members dynamically to the
   * user's installed library and returns `null` if `entityId` is not installed or fewer than 2
   * distinct works in the cluster are installed (unless `{ includeAvailable: true }` is set).
   */
  function clusterForEntity(entityId, options = {}) {
    if (!isText(entityId)) return null
    const cluster = byEntityId.get(entityId) ?? null
    if (!cluster) return null
    const predicate = toInstalledPredicate(options?.isInstalled ?? options?.installed)
    if (!predicate) return cluster
    const self = cluster.members.find((member) => member.entityId === entityId)
    if (!options?.includeAvailable && (!self || !predicate(self))) return null
    return filterCluster(cluster, options)
  }

  /**
   * Returns the sibling members of `entityId` (excluding `entityId` itself).
   * - Without an installed filter: returns all sibling members in the cluster.
   * - With `{ isInstalled }` / `{ installed }` (default `includeAvailable: false`): returns ONLY
   *   installed siblings (annotated with `installed: true`), or `[]` whenever `entityId` is not
   *   installed or fewer than 2 distinct works in the cluster are installed.
   * - With `{ isInstalled, includeAvailable: true }`: returns all sibling members annotated with
   *   `installed: boolean`.
   * - Pass `{ excludeSameWork: true }` to exclude same-work alias keys.
   */
  function siblingsForEntity(entityId, options = {}) {
    if (!isText(entityId)) return []
    const cluster = byEntityId.get(entityId)
    if (!cluster) return []
    const self = cluster.members.find((member) => member.entityId === entityId)
    const excludeSameWork = Boolean(options?.excludeSameWork)
    const rawSiblings = cluster.members.filter((member) => (
      member.entityId !== entityId
      && (!excludeSameWork || !self || workKeyOf(member) !== workKeyOf(self))
    ))

    const predicate = toInstalledPredicate(options?.isInstalled ?? options?.installed)
    if (!predicate) return rawSiblings

    if (options?.includeAvailable) {
      return rawSiblings.map((member) => ({ ...member, installed: predicate(member) }))
    }

    if (!self || !predicate(self)) return []
    const installedInCluster = cluster.members.filter((member) => predicate(member))
    if (distinctWorkCount(installedInCluster) < 2) return []
    return rawSiblings
      .filter((member) => predicate(member))
      .map((member) => ({ ...member, installed: true }))
  }

  /**
   * Partitions the sibling members of `entityId` into `{ cluster, installed, available, hasInstalledCrossBook }`
   * for dynamic library UX:
   * - `installed` holds siblings from installed books ONLY when at least 2 distinct works in the
   *   cluster are installed (so live cross-book journeys / links stay strictly on installed books
   *   and never activate for a single-work alias).
   * - `available` holds not-yet-installed Library books (with `resourceId`) for calm discovery.
   */
  function partitionSiblingsForEntity(entityId, isInstalled, options = {}) {
    if (!isText(entityId)) {
      return { cluster: null, installed: [], available: [], hasInstalledCrossBook: false }
    }
    const cluster = byEntityId.get(entityId) ?? null
    if (!cluster) {
      return { cluster: null, installed: [], available: [], hasInstalledCrossBook: false }
    }
    const self = cluster.members.find((member) => member.entityId === entityId)
    const excludeSameWork = Boolean(options?.excludeSameWork)
    const rawSiblings = cluster.members.filter((member) => (
      member.entityId !== entityId
      && (!excludeSameWork || !self || workKeyOf(member) !== workKeyOf(self))
    ))
    const predicate = toInstalledPredicate(isInstalled)
    if (!predicate) {
      return {
        cluster,
        installed: rawSiblings.map((member) => ({ ...member, installed: true })),
        available: [],
        hasInstalledCrossBook: true,
      }
    }
    const selfInstalled = Boolean(self && predicate(self))
    const installedInCluster = cluster.members.filter((member) => predicate(member))
    const hasInstalledCrossBook = selfInstalled && distinctWorkCount(installedInCluster) >= 2
    const { installed, available } = partitionSiblingsByInstalled(rawSiblings, predicate)
    return {
      cluster,
      installed: hasInstalledCrossBook ? installed : [],
      available,
      hasInstalledCrossBook,
    }
  }

  function clusterById(clusterId, options = {}) {
    if (!isText(clusterId)) return null
    return filterCluster(byClusterId.get(clusterId) ?? null, options)
  }

  function clusterByQid(qid, options = {}) {
    if (!isText(qid)) return null
    return filterCluster(byQid.get(qid) ?? null, options)
  }

  function anomalousQidForEntity(entityId) {
    if (!isText(entityId)) return null
    return anomalyByEntityId.get(entityId) ?? null
  }

  return {
    format: pack.format,
    generatedAt: pack.generatedAt,
    sources: pack.sources,
    stats: pack.stats,
    clusters: pack.clusters,
    anomalies: pack.anomalies,
    byEntityId,
    byClusterId,
    byQid,
    anomalyByEntityId,
    clusterForEntity,
    siblingsForEntity,
    partitionSiblingsForEntity,
    clusterById,
    clusterByQid,
    anomalousQidForEntity,
  }
}

// ---- mtime + size cached loader (mirrors loadBibleRelations in server/atlas/entity-journey.mjs) ----

const fileCache = new Map()

/** Clears the cached file-backed cross-book index (useful in tests or after pack updates). */
export function clearCrossBookPeopleCache() {
  fileCache.clear()
}

/**
 * Loads and indexes `reviewed-sources/cross-book-people.json` (or a caller-provided path) with
 * mtime + size caching. Returns `null` gracefully when the file is missing, unreadable, or invalid.
 *
 * @param {string | null} [filePath]
 * @returns {Promise<ReturnType<typeof indexCrossBookPeople>>}
 */
export async function loadCrossBookPeopleIndex(filePath) {
  const resolvedPath = filePath === null || filePath === ''
    ? null
    : (typeof filePath === 'string'
        ? filePath
        : (process.env.MINNEX_STUDY_CROSS_BOOK_PEOPLE || DEFAULT_CROSS_BOOK_PEOPLE_PATH))
  if (!resolvedPath) return null

  let info
  try {
    info = await stat(resolvedPath)
  } catch {
    fileCache.delete(resolvedPath)
    return null
  }

  const cached = fileCache.get(resolvedPath)
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    return cached.index
  }

  try {
    const raw = JSON.parse(await readFile(resolvedPath, 'utf8'))
    const index = indexCrossBookPeople(raw)
    if (!index) {
      fileCache.delete(resolvedPath)
      return null
    }
    fileCache.set(resolvedPath, { mtimeMs: info.mtimeMs, size: info.size, index })
    return index
  } catch {
    fileCache.delete(resolvedPath)
    return null
  }
}
