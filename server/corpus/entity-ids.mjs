// Canonical `<authority>:<id>` entity identifier parser, validator, and equivalence helpers.
//
// Supported canonical authorities:
// - `wikidata:Q1405` <-> legacy bare `Q1405` (resolved identically across Reading, Graph, Lineage, and Atlas)
// - `world:<worldId>:<kind>:<slug>` (e.g. `world:oz:person:princess-ozma`, `world:middle-earth:realm:gondor`)
// - `work:<workId>:<kind>:<key>` (local unlinked work-scoped entity)
// - `pleiades:<digits>`, `geonames:<digits>`, and generic `<authority>:<localId>`

export const QID_RE = /^Q\d+$/u
export const WIKIDATA_CANONICAL_RE = /^wikidata:(Q\d+)$/u
const WIKIDATA_LOOSE_RE = /^wikidata:(Q\d+)$/iu
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const ENTITY_KIND_RE = /^[a-z][a-z0-9-]{0,31}$/u
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/u
const WORLD_ENTITY_RE = /^world:([a-z0-9][a-z0-9._-]{0,63}):([a-z][a-z0-9-]{0,31}):([a-z0-9][a-z0-9._-]{0,127})$/u
const WORK_ENTITY_RE = /^work:([a-z0-9][a-z0-9._-]{0,63}):([a-z][a-z0-9-]{0,31}):([a-z0-9][a-z0-9._-]{0,127})$/u
const PLEIADES_RE = /^pleiades:(\d+)$/u
const GEONAMES_RE = /^geonames:(\d+)$/u
const GENERIC_AUTHORITY_RE = /^([a-z][a-z0-9-]{1,31}):([A-Za-z0-9._:-]{1,160})$/u
const HTTPS_URL_RE = /^https:\/\/\S+$/u
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/**
 * Extracts a legacy Wikidata QID (`Q1405`) from either bare `Q1405` or canonical `wikidata:Q1405`.
 * Returns `null` for non-Wikidata authorities (`world:...`, `work:...`, `pleiades:...`) or invalid input.
 */
export function legacyQidOf(id) {
  if (typeof id !== 'string') return null
  const trimmed = id.trim()
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return null
  if (QID_RE.test(trimmed)) return trimmed
  const wiki = trimmed.match(WIKIDATA_LOOSE_RE)
  return wiki ? wiki[1].toUpperCase() : null
}

/**
 * Normalizes a canonical `<authority>:<id>` string or legacy bare Wikidata QID into its canonical
 * `<authority>:<id>` form (`Q1405` -> `wikidata:Q1405`), returning `null` when malformed.
 */
export function normalizeCanonicalEntityId(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return null

  if (QID_RE.test(trimmed)) {
    return `wikidata:${trimmed}`
  }

  const colon = trimmed.indexOf(':')
  if (colon <= 0) return null

  const authority = trimmed.slice(0, colon).toLowerCase()
  const rest = trimmed.slice(colon + 1)
  if (!rest) return null

  if (authority === 'wikidata') {
    const wiki = trimmed.match(WIKIDATA_LOOSE_RE)
    return wiki ? `wikidata:${wiki[1].toUpperCase()}` : null
  }
  if (authority === 'world') {
    const candidate = `world:${rest}`
    return WORLD_ENTITY_RE.test(candidate) ? candidate : null
  }
  if (authority === 'work') {
    const candidate = `work:${rest}`
    return WORK_ENTITY_RE.test(candidate) ? candidate : null
  }
  if (authority === 'pleiades') {
    const candidate = `pleiades:${rest}`
    return PLEIADES_RE.test(candidate) ? candidate : null
  }
  if (authority === 'geonames') {
    const candidate = `geonames:${rest}`
    return GEONAMES_RE.test(candidate) ? candidate : null
  }
  const candidate = `${authority}:${rest}`
  return GENERIC_AUTHORITY_RE.test(candidate) ? candidate : null
}

/** True when `raw` is already a valid canonical `<authority>:<id>` identifier (not a bare QID). */
export function isCanonicalEntityId(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed.includes(':')) return false
  return normalizeCanonicalEntityId(trimmed) !== null
}

/** Parses a canonical entity ID or bare Wikidata QID into structured authority parts, or `null`. */
export function parseCanonicalEntityId(raw) {
  const id = normalizeCanonicalEntityId(raw)
  if (!id) return null
  const wiki = id.match(WIKIDATA_CANONICAL_RE)
  if (wiki) {
    return { id, authority: 'wikidata', localId: wiki[1], qid: wiki[1] }
  }
  const world = id.match(WORLD_ENTITY_RE)
  if (world) {
    return {
      id,
      authority: 'world',
      localId: `${world[1]}:${world[2]}:${world[3]}`,
      worldId: world[1],
      kind: world[2],
      slug: world[3],
    }
  }
  const work = id.match(WORK_ENTITY_RE)
  if (work) {
    return {
      id,
      authority: 'work',
      localId: `${work[1]}:${work[2]}:${work[3]}`,
      workId: work[1],
      kind: work[2],
      key: work[3],
    }
  }
  const colon = id.indexOf(':')
  return {
    id,
    authority: id.slice(0, colon),
    localId: id.slice(colon + 1),
  }
}

/** True when two entity identifiers resolve to the same canonical entity (`wikidata:Q1405` === `Q1405`). */
export function canonicalEntityIdsEqual(left, right) {
  const a = normalizeCanonicalEntityId(left)
  const b = normalizeCanonicalEntityId(right)
  return Boolean(a && b && a === b)
}

export function isWikidataEntityId(raw) {
  return legacyQidOf(raw) !== null
}

export function isWorldEntityId(raw) {
  return typeof raw === 'string' && WORLD_ENTITY_RE.test(raw.trim())
}

export function worldIdOfEntityId(raw) {
  if (typeof raw !== 'string') return null
  const match = raw.trim().match(WORLD_ENTITY_RE)
  return match ? match[1] : null
}

export function isWorkEntityId(raw) {
  return typeof raw === 'string' && WORK_ENTITY_RE.test(raw.trim())
}

export function buildWorldEntityId(worldId, kind, slug) {
  const w = String(worldId ?? '').trim()
  const k = String(kind ?? '').trim()
  const s = String(slug ?? '').trim()
  if (!SLUG_RE.test(w) || !ENTITY_KIND_RE.test(k) || !ENTITY_SLUG_RE.test(s)) {
    throw new Error(`WORLD_ENTITY_ID_INVALID:${w}:${k}:${s}`)
  }
  return `world:${w}:${k}:${s}`
}

export function buildWorkEntityId(workId, kind, key) {
  const w = String(workId ?? '').trim()
  const k = String(kind ?? '').trim()
  const s = String(key ?? '').trim()
  if (!SLUG_RE.test(w) || !ENTITY_KIND_RE.test(k) || !ENTITY_SLUG_RE.test(s)) {
    throw new Error(`WORK_ENTITY_ID_INVALID:${w}:${k}:${s}`)
  }
  return `work:${w}:${k}:${s}`
}

/**
 * Validates and normalizes a `work-names` `identity` object (`{ id }` or `{ qid }` or both),
 * always populating canonical `id` and preserving legacy `qid` for Wikidata items.
 * Returns `null` when invalid or when `id` and `qid` contradict each other.
 */
export function normalizeIdentityObject(identity) {
  if (!isRecord(identity)) return null
  const hasId = identity.id !== undefined
  const hasQid = identity.qid !== undefined
  if (!hasId && !hasQid) return null

  let canonicalId = null
  let qid = null

  if (hasId) {
    if (typeof identity.id !== 'string' || !identity.id.includes(':')) return null
    canonicalId = normalizeCanonicalEntityId(identity.id)
    if (!canonicalId) return null
    qid = legacyQidOf(canonicalId)
  }

  if (hasQid) {
    if (typeof identity.qid !== 'string' || !QID_RE.test(identity.qid)) return null
    if (canonicalId) {
      if (canonicalId.startsWith('wikidata:') && qid !== identity.qid) return null
      if (!canonicalId.startsWith('wikidata:')) return null
    } else {
      qid = identity.qid
      canonicalId = `wikidata:${qid}`
    }
  }

  if (identity.label !== undefined && (typeof identity.label !== 'string' || identity.label.trim().length === 0)) {
    return null
  }
  if (identity.referenceUrl !== undefined && (typeof identity.referenceUrl !== 'string' || !HTTPS_URL_RE.test(identity.referenceUrl))) {
    return null
  }

  return {
    id: canonicalId,
    ...(qid ? { qid } : {}),
    ...(identity.label !== undefined ? { label: identity.label.trim() } : {}),
    ...(identity.referenceUrl !== undefined ? { referenceUrl: identity.referenceUrl } : {}),
  }
}

/** Returns a safe https:// reference URL for a canonical entity ID when one is known. */
export function externalReferenceUrlForEntity(canonicalId, explicitReferenceUrl = null) {
  if (typeof explicitReferenceUrl === 'string' && HTTPS_URL_RE.test(explicitReferenceUrl)) {
    return explicitReferenceUrl
  }
  const parsed = parseCanonicalEntityId(canonicalId)
  if (!parsed) return null
  if (parsed.authority === 'wikidata' && parsed.qid) {
    return `https://www.wikidata.org/wiki/${parsed.qid}`
  }
  if (parsed.authority === 'pleiades') {
    return `https://pleiades.stoa.org/places/${parsed.localId}`
  }
  return null
}
