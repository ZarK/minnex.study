import type { AtlasCredit } from '../domain/world-atlas'
import { apiUrl } from './api-url.ts'

// The engraved ground is a passive presentation source, not a WorldLayerId. Keeping
// its routes and vocabulary separate prevents the Biome character visibility control
// (and the temporary landscape-browsing lens) from changing the atlas background.

export const WORLD_MAP_ART_VECTOR_SOURCE_ID = 'world-map-art'

export const WORLD_MAP_ART_VECTOR_LAYERS = ['ground_art', 'relief_art', 'shore_art'] as const

// The pack's build-time open-water points far from any coast, where a decoration may sit.
export const WORLD_MAP_ART_DECOR_CANDIDATE_LAYER = 'decor_art'
export type WorldMapArtVectorLayer = (typeof WORLD_MAP_ART_VECTOR_LAYERS)[number]

export const WORLD_MAP_ART_RASTER_LAYERS = ['biome-wash', 'water-depth', 'coast-band', 'dem'] as const
export type WorldMapArtRasterLayer = (typeof WORLD_MAP_ART_RASTER_LAYERS)[number]

export const WORLD_MAP_ART_REGISTERS = ['world', 'region', 'battle'] as const
export type WorldMapArtRegister = (typeof WORLD_MAP_ART_REGISTERS)[number]

export const WORLD_MAP_ART_REGISTER_ZOOMS: Readonly<Record<WorldMapArtRegister, {
  minZoom: number
  fullFrom: number
  fullUntil: number
  maxZoom: number
}>> = {
  world: { minZoom: 0, fullFrom: 0, fullUntil: 3.6, maxZoom: 4.4 },
  region: { minZoom: 3.6, fullFrom: 4.4, fullUntil: 7.6, maxZoom: 8.4 },
  battle: { minZoom: 7.6, fullFrom: 8.4, fullUntil: 13, maxZoom: 13 },
}

export interface WorldMapArtMeta {
  available: boolean
  snapshotYear: number | null
  sourceLabel: string
  credits: readonly AtlasCredit[]
  registers: readonly WorldMapArtRegister[]
  limits: WorldMapArtLimits
}

export interface WorldMapArtLimits {
  vectorMaximumZoom: number
  rasterMaximumZoom: number
  rasterTileSize: number
}

export function worldMapArtMetaUrl(year: number): string {
  return apiUrl(`/api/atlas/world/map-art/meta?${new URLSearchParams({ year: String(year) }).toString()}`)
}

export function worldMapArtVectorTileTemplate(year: number): string {
  return apiUrl(`/api/atlas/world/map-art/tiles/{z}/{x}/{y}.pbf?${new URLSearchParams({ year: String(year) }).toString()}`)
}

export function worldMapArtRasterTileTemplate(layer: WorldMapArtRasterLayer, year: number): string {
  return apiUrl(`/api/atlas/world/map-art/rasters/${layer}/{z}/{x}/{y}.png?${new URLSearchParams({ year: String(year) }).toString()}`)
}

export function worldMapArtSpriteUrls(palette: string): { json: string; png: string } {
  const safePalette = encodeURIComponent(palette)
  const base = `/api/atlas/world/map-art/sprites/${safePalette}`
  return { json: apiUrl(`${base}.json`), png: apiUrl(`${base}.png`) }
}

export function readWorldMapArtMeta(value: unknown): WorldMapArtMeta | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.available !== 'boolean') return null
  const snapshotYear = record.snapshotYear
  if (snapshotYear !== null && (typeof snapshotYear !== 'number' || !Number.isInteger(snapshotYear))) return null
  const sourceLabel = typeof record.sourceLabel === 'string' ? record.sourceLabel.trim() : ''
  if (record.available && sourceLabel === '') return null
  if (!record.limits || typeof record.limits !== 'object') return null
  const limits = record.limits as Record<string, unknown>
  if (!isBoundedInteger(limits.vectorMaximumZoom, 0, 14)
    || !isBoundedInteger(limits.rasterMaximumZoom, 0, 8)
    || !isBoundedInteger(limits.rasterTileSize, 16, 512)) return null
  const credits = Array.isArray(record.credits)
    ? record.credits.filter(isAtlasCredit)
    : []
  const registers = Array.isArray(record.registers)
    ? record.registers.filter((entry): entry is WorldMapArtRegister => typeof entry === 'string' && WORLD_MAP_ART_REGISTERS.includes(entry as WorldMapArtRegister))
    : []
  return {
    available: record.available,
    snapshotYear: snapshotYear as number | null,
    sourceLabel,
    credits,
    registers,
    limits: {
      vectorMaximumZoom: limits.vectorMaximumZoom,
      rasterMaximumZoom: limits.rasterMaximumZoom,
      rasterTileSize: limits.rasterTileSize,
    },
  }
}

function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
}

function isAtlasCredit(value: unknown): value is AtlasCredit {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return ['id', 'label', 'attribution', 'license', 'licenseUrl', 'url', 'version']
    .every((key) => typeof record[key] === 'string' && record[key] !== '')
}
