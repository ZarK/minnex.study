// Named seas, lakes, and rivers from Natural Earth. Modern names only — historical
// sea names are a later package overlay, never hardcoded here.

import { appendAll } from '../../array-safe.mjs'
import { labelAxisForPolygon } from './label-axis.mjs'

export const WORLD_WATER_NAME_BUDGET = 16
export const REGIONAL_WATER_NAME_BUDGET = 48

const MARINE_MINZOOM = {
  ocean: 0,
  sea: 2,
  gulf: 3,
  bay: 4,
  strait: 5,
  channel: 5,
  sound: 6,
  fjord: 8,
  lagoon: 7,
  generic: 5,
  reef: 6,
  inlet: 8,
  river: 6,
}

const CAPS_CLASSES = new Set(['ocean', 'sea', 'gulf', 'strait'])
const CONTINENTAL_CLASSES = new Set(['ocean', 'sea', 'gulf'])

export function marineMinZoom(featurecla, scalerank, minLabel) {
  const kind = String(featurecla || '').toLowerCase()
  const mapped = MARINE_MINZOOM[kind]
  const rank = Number.isFinite(scalerank) ? scalerank : 9
  const classZoom = typeof mapped === 'number' ? mapped : Math.min(10, Math.max(0, rank))
  const rankCap = rank <= 1 ? 2 : rank <= 3 ? 4 : 24
  const atlasZoom = Math.min(classZoom, rankCap)
  if (typeof minLabel === 'number' && Number.isFinite(minLabel)) {
    if (CONTINENTAL_CLASSES.has(kind) || (kind === 'bay' && rank <= 1)) {
      return Math.min(minLabel, atlasZoom)
    }
    return Math.max(minLabel, classZoom)
  }
  return atlasZoom
}

export function marineMaxZoom(maxLabel) {
  if (typeof maxLabel === 'number' && Number.isFinite(maxLabel) && maxLabel > 0) return maxLabel
  return 24
}

export function riverMinZoom(scalerank) {
  const rank = Number.isFinite(scalerank) ? scalerank : 9
  if (rank <= 1) return 1.5
  if (rank <= 3) return 3
  if (rank <= 5) return 5
  if (rank <= 7) return 7
  return 9
}

export function marineDisplayName(name, namealt, featurecla) {
  const base = typeof name === 'string' ? name.trim() : ''
  if (base === '') return null
  const alt = typeof namealt === 'string' ? namealt.trim() : ''
  const kind = String(featurecla || '').toLowerCase()
  const titled = CAPS_CLASSES.has(kind) ? base.toUpperCase() : base
  if (alt !== '' && alt.toLowerCase() !== base.toLowerCase()) return `${titled} (${alt})`
  return titled
}

export function uniqueByName(features) {
  const seen = new Set()
  const unique = []
  for (const feature of features) {
    const name = typeof feature.properties?.name === 'string' ? feature.properties.name.trim() : ''
    if (name === '') continue
    const key = name.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(feature)
  }
  return unique
}

export function buildMarineLabels(parsedFeatures) {
  const labels = []
  const seen = new Set()
  for (const [index, feature] of parsedFeatures.entries()) {
    const properties = feature.properties ?? {}
    const featurecla = typeof properties.featurecla === 'string' ? properties.featurecla.toLowerCase() : ''
    const display = marineDisplayName(properties.name, properties.namealt || properties.name_alt, featurecla)
    if (!display) continue
    const key = display.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    const axis = labelAxisForPolygon(feature.geometry)
    if (!axis) continue
    const scalerank = typeof properties.scalerank === 'number' ? properties.scalerank : 9
    labels.push({
      type: 'Feature',
      id: `marine:${properties.ne_id ?? index}`,
      geometry: axis,
      properties: {
        id: `marine:${properties.ne_id ?? index}`,
        kind: 'water-name',
        name: display,
        featureClass: featurecla || 'sea',
        scalerank,
        minzoom: marineMinZoom(featurecla, scalerank, properties.min_label),
        maxzoom: marineMaxZoom(properties.max_label),
      },
    })
  }
  return uniqueByName(labels)
}

export function buildLakeLabels(parsedFeatures) {
  const labels = []
  const seen = new Set()
  for (const [index, feature] of parsedFeatures.entries()) {
    const properties = feature.properties ?? {}
    const name = typeof properties.name === 'string' ? properties.name.trim() : ''
    if (name === '') continue
    const key = name.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    const axis = labelAxisForPolygon(feature.geometry)
    if (!axis) continue
    const scalerank = typeof properties.scalerank === 'number' ? properties.scalerank : 9
    const minLabel = typeof properties.min_label === 'number' ? properties.min_label : 3 + Math.min(scalerank, 6)
    labels.push({
      type: 'Feature',
      id: `lake:${properties.ne_id ?? index}`,
      geometry: axis,
      properties: {
        id: `lake:${properties.ne_id ?? index}`,
        kind: 'water-name',
        name,
        featureClass: 'lake',
        scalerank,
        minzoom: minLabel,
        maxzoom: marineMaxZoom(properties.max_label),
      },
    })
  }
  return labels
}

export function buildRiverLabels(parsedFeatures) {
  const byName = new Map()
  for (const [index, feature] of parsedFeatures.entries()) {
    const properties = feature.properties ?? {}
    const name = typeof properties.name === 'string' ? properties.name.trim() : ''
    if (name === '') continue
    const scalerank = typeof properties.scalerank === 'number' ? properties.scalerank : 9
    const coordinates = feature.geometry
    if (!Array.isArray(coordinates) || coordinates.length === 0) continue
    const key = name.toUpperCase()
    const existing = byName.get(key)
    if (!existing) {
      byName.set(key, { index, name, scalerank, coordinates: coordinates.slice() })
      continue
    }
    appendAll(existing.coordinates, coordinates)
    if (scalerank < existing.scalerank) existing.scalerank = scalerank
  }
  return [...byName.values()].map((entry) => ({
    type: 'Feature',
    id: `river:${entry.index}`,
    geometry: { type: 'MultiLineString', coordinates: entry.coordinates },
    properties: {
      id: `river:${entry.index}`,
      kind: 'river-name',
      name: entry.name,
      featureClass: 'river',
      scalerank: entry.scalerank,
      minzoom: riverMinZoom(entry.scalerank),
      maxzoom: 24,
    },
  }))
}

export function namesAtZoom(features, zoom, budget) {
  const visible = features
    .filter((feature) => {
      const minzoom = feature.properties?.minzoom
      const maxzoom = feature.properties?.maxzoom
      if (typeof minzoom === 'number' && zoom < minzoom) return false
      if (typeof maxzoom === 'number' && zoom >= maxzoom) return false
      return true
    })
    .sort((left, right) => (left.properties.scalerank ?? 9) - (right.properties.scalerank ?? 9))
  return visible.slice(0, budget)
}
