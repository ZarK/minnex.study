import type { WorldFeature, WorldFeatureDetail, WorldViewport } from '../../../domain/world-atlas'

function namedWaterBounds(coordinates: unknown): { west: number; south: number; east: number; north: number } | null {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  const visit = (value: unknown) => {
    if (!Array.isArray(value)) return
    if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      const lon = value[0]
      const lat = value[1]
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return
      if (lon < west) west = lon
      if (lat < south) south = lat
      if (lon > east) east = lon
      if (lat > north) north = lat
      return
    }
    for (const entry of value) visit(entry)
  }
  visit(coordinates)
  if (!Number.isFinite(west)) return null
  return { west, south, east, north }
}

export function namedWaterFeaturesFromPhysical(physical: {
  marineLabels?: { features?: readonly { id?: unknown; geometry?: WorldFeature['geometry']; properties?: Record<string, unknown> }[] }
  lakeLabels?: { features?: readonly { id?: unknown; geometry?: WorldFeature['geometry']; properties?: Record<string, unknown> }[] }
  riverLabels?: { features?: readonly { id?: unknown; geometry?: WorldFeature['geometry']; properties?: Record<string, unknown> }[] }
} | null | undefined): WorldFeature[] {
  const named = [
    ...(physical?.marineLabels?.features ?? []),
    ...(physical?.lakeLabels?.features ?? []),
    ...(physical?.riverLabels?.features ?? []),
  ].flatMap((feature) => {
    const id = typeof feature.id === 'string' ? feature.id : typeof feature.properties?.id === 'string' ? feature.properties.id : ''
    const name = typeof feature.properties?.name === 'string' ? feature.properties.name : ''
    if (id === '' || name === '' || !feature.geometry) return []
    const kind = feature.properties?.kind === 'river-name' ? 'river-name' as const : 'water-name' as const
    return [{
      type: 'Feature' as const,
      id,
      geometry: feature.geometry,
      properties: {
        id,
        kind,
        name,
        featureClass: feature.properties?.featureClass,
        scalerank: feature.properties?.scalerank,
        minzoom: feature.properties?.minzoom,
        maxzoom: feature.properties?.maxzoom,
      },
    }]
  })
  return named.sort((left, right) => namedWaterRank(left) - namedWaterRank(right))
}

export function isNamedWaterFeatureId(featureId: string | null | undefined): boolean {
  return typeof featureId === 'string' && /^(marine|lake|river):/.test(featureId)
}

export function namedWaterRank(feature: WorldFeature): number {
  const rank = Number(feature.properties.scalerank)
  return Number.isFinite(rank) ? rank : 9
}

export function namedWatersInView(
  features: readonly WorldFeature[],
  viewport: Pick<WorldViewport, 'west' | 'south' | 'east' | 'north'> | null,
  zoom: number,
): WorldFeature[] {
  const visible = features.filter((feature) => {
    const minzoom = typeof feature.properties.minzoom === 'number' ? feature.properties.minzoom : 0
    const maxzoom = typeof feature.properties.maxzoom === 'number' ? feature.properties.maxzoom : 24
    if (zoom < minzoom || zoom >= maxzoom) return false
    if (!viewport) return true
    const bounds = namedWaterBounds(feature.geometry.coordinates)
    if (!bounds) return false
    return bounds.west <= viewport.east && bounds.east >= viewport.west
      && bounds.south <= viewport.north && bounds.north >= viewport.south
  })
  return [...visible].sort((left, right) => namedWaterRank(left) - namedWaterRank(right))
}

export function namedWaterFeatureDetail(feature: WorldFeature): WorldFeatureDetail {
  const river = feature.properties.kind === 'river-name'
  const name = typeof feature.properties.name === 'string' ? feature.properties.name : 'Named water'
  const featureClass = typeof feature.properties.featureClass === 'string' ? feature.properties.featureClass : (river ? 'river' : 'water')
  return {
    id: feature.id,
    kind: river ? 'river-name' : 'water-name',
    name,
    description: river
      ? 'Modern river name from Natural Earth. This name does not change with the year.'
      : 'Modern water name from Natural Earth. This name does not change with the year.',
    time: { startYear: null, endYear: null, label: 'All times' },
    about: {
      note: 'Historical names for the same waters arrive later as a separate overlay.',
    },
    identifiers: { featureClass },
  }
}
