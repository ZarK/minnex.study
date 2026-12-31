// Immutable, deterministic realm color identity for the world atlas worker.
//
// Every historical realm and present-day country receives a 100% stateless, immutable
// `colorSlot` derived solely from its canonical polity identity (`wikidata:<qid>` or
// normalized display name) and baked directly onto GeoJSON feature properties BEFORE
// `geojson-vt` slices vector tiles.
//
// Because color assignment has zero worker-local mutable state and zero neighbor-graph
// recoloring:
//   - Every query worker thread produces byte-for-byte identical colors for every tile
//   - Adjacent Web Mercator tiles of a polygon NEVER tear or split colors at tile seams
//   - Zooming, panning, and stepping through years or reigns NEVER jump or flicker colors
//   - Neighbor separation comes from clean double-stroke borders (ink line + paper casing)
//
// Keep TERRITORY_PALETTE strictly synchronized with
// src/components/atlas/world/territory-colors.ts (asserted by tests/territory-colors.test.mjs).

export const TERRITORY_PALETTE = Object.freeze([
  Object.freeze({ name: 'terracotta-rose', hex: '#d66f62' }),
  Object.freeze({ name: 'antique-ochre', hex: '#d49b55' }),
  Object.freeze({ name: 'dusty-mauve', hex: '#b37b9a' }),
  Object.freeze({ name: 'sage-moss', hex: '#6eaa93' }),
  Object.freeze({ name: 'slate-cerulean', hex: '#668fb8' }),
  Object.freeze({ name: 'olive-brass', hex: '#b1a154' }),
  Object.freeze({ name: 'warm-sienna', hex: '#a96c55' }),
  Object.freeze({ name: 'soft-periwinkle', hex: '#7c8fc7' }),
  Object.freeze({ name: 'verdigris-teal', hex: '#5d9f9b' }),
  Object.freeze({ name: 'laurel-green', hex: '#89a36f' }),
  Object.freeze({ name: 'apricot-clay', hex: '#cf8b68' }),
  Object.freeze({ name: 'muted-heather', hex: '#977ba8' }),
])

export function fnv1aSlot(seed, modulus = TERRITORY_PALETTE.length) {
  if (modulus <= 0) return 0
  const text = String(seed ?? '')
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % modulus
}

export function normalizePolityIdentityName(name) {
  const trimmed = String(name ?? '').normalize('NFKC').trim()
  const unwrapped = trimmed.match(/^\((.*)\)$/u)
  const core = unwrapped ? unwrapped[1].trim() : trimmed
  return core.replace(/\s+/gu, ' ').toLowerCase()
}

export function canonicalTerritoryIdentityKey({ wikidataId = null, name = '', id = '' } = {}) {
  const qid = typeof wikidataId === 'string' ? wikidataId.trim() : ''
  if (qid) return `wikidata:${qid}`
  const normalizedName = normalizePolityIdentityName(name)
  if (normalizedName) return `name:${normalizedName}`
  return `id:${String(id ?? '')}`
}

export function immutableTerritoryColorSlot(identityKey, preferredSlot = null) {
  const paletteSize = TERRITORY_PALETTE.length
  if (
    typeof preferredSlot === 'number'
    && Number.isInteger(preferredSlot)
    && preferredSlot >= 0
    && preferredSlot < paletteSize
  ) {
    return preferredSlot
  }
  return fnv1aSlot(identityKey, paletteSize)
}

export function isCoveredUmbrellaName(name, territoryType, coveredParents) {
  if (territoryType === 'RELATION') return false
  const trimmed = String(name ?? '').trim()
  return /^\(.*\)$/u.test(trimmed) && Boolean(coveredParents?.has(trimmed))
}

/**
 * Pure stateless territory color planner mapping each feature id to its immutable
 * palette slot and uniform double-stroke border mode. Independent of feature order,
 * viewport, zoom level, neighboring realms, or worker session history.
 *
 * @param {readonly { id: string|number, name?: string, wikidataId?: string|null, identityKey?: string, preferredSlot?: number }[]} features
 * @returns {Map<string, { colorSlot: number, borderMode: 'dark', isEnclave: false, identityKey: string }>}
 */
export function planTerritoryColors(features) {
  const plan = new Map()
  for (const feature of features ?? []) {
    if (!feature) continue
    const key = String(feature.id)
    if (plan.has(key)) continue
    const identityKey = typeof feature.identityKey === 'string' && feature.identityKey.trim()
      ? feature.identityKey.trim()
      : canonicalTerritoryIdentityKey({
          wikidataId: feature.wikidataId ?? null,
          name: feature.name ?? '',
          id: key,
        })
    const colorSlot = immutableTerritoryColorSlot(identityKey, feature.preferredSlot)
    plan.set(key, {
      colorSlot,
      borderMode: 'dark',
      isEnclave: false,
      identityKey,
    })
  }
  return plan
}
