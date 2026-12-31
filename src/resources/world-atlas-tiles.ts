import type { WorldLayerId } from '../domain/world-atlas'
import { apiUrl } from './api-url.ts'

export const WORLD_ATLAS_TILE_LAYERS: readonly WorldLayerId[] = [
  'landuse',
  'territories',
  'settlements',
  'activity',
  'landmarks',
  'biomes',
  'periodlanduse',
]

export const WORLD_ATLAS_YEAR_TILE_LAYERS: readonly WorldLayerId[] = [
  'landuse',
  'territories',
  'settlements',
  'activity',
  'landmarks',
  'periodlanduse',
]

export function worldAtlasTileTemplate(
  layer: WorldLayerId,
  year: number,
  grain: 'year' | 'month' | 'day' | 'hour' = 'year',
  offsetMs = 0,
): string {
  const path = `/api/atlas/world/tiles/${layer}/{z}/{x}/{y}.pbf`
  if (layer === 'biomes') return apiUrl(path)
  const params = new URLSearchParams({ year: String(year) })
  const usesExactDate = layer === 'landmarks' || layer === 'settlements'
  if (usesExactDate && grain !== 'year') params.set('grain', grain)
  if (usesExactDate && offsetMs > 0) params.set('offset', String(offsetMs))
  return apiUrl(`${path}?${params.toString()}`)
}
