// Installed worlds & multi-surface scene client, planar projection math, custom-era
// calendar formatting/parsing, SurfaceManifest projection for Map Studio, and shared
// active-world context (so opening a book in Reading automatically primes Atlas to that
// book's world).

import { useCallback, useEffect, useState } from 'react'

import type { CategoryIconName, TimeBehaviorKey } from '../domain/category-icons'
import {
  EARTH_SURFACE_MANIFEST,
  SEMANTIC_LAYER_SLOT_ORDER,
  filterVisibleWorlds,
  shouldShowLineageWorldSwitcher,
  shouldShowWorldSurfaceSwitcher,
  type SemanticLayerSlotId,
  type SurfaceCraftCapabilities,
  type SurfaceKind,
  type SurfaceLayerSlotDescriptor,
  type SurfaceManifest,
  type SurfaceSummary,
  type WorldSummary,
} from '../domain/surface-manifest.ts'

export { filterVisibleWorlds, shouldShowLineageWorldSwitcher, shouldShowWorldSurfaceSwitcher }
import type { AtlasCredit, WorldFeature, WorldFeatureCollection, WorldLayerId } from '../domain/world-atlas'
import { apiUrl } from './api-url.ts'

export interface WorldCalendarEra {
  id: string
  label: string
  shortLabel: string
  direction: 'down' | 'up'
  startTick: number | null
  endTick: number | null
  displayOrigin?: 0 | 1
}

export interface WorldCalendarMilestone {
  tick: number
  label: string
  description?: string
  surfaceId?: string
}

export interface WorldCalendar {
  id: string
  label: string
  unitLabel?: string
  epochTick: number
  minTick: number
  maxTick: number
  defaultTick: number
  eras: readonly WorldCalendarEra[]
  scrubberMilestones?: readonly WorldCalendarMilestone[]
}

export interface SphericalSurfaceSpatial {
  crs: 'spherical-lonlat'
  radiusKm?: number
  bounds?: readonly [number, number, number, number]
  defaultCenter?: readonly [number, number]
  defaultZoom?: number
  minZoom?: number
  maxZoom?: number
}

export interface PlanarSurfaceSpatial {
  crs: 'planar-bounds'
  bounds: readonly [number, number, number, number]
  unitScaleKm: number
  origin?: 'bottom-left' | 'top-left' | 'center'
  defaultCenter?: readonly [number, number]
  defaultZoom?: number
  minZoom?: number
  maxZoom?: number
}

export type WorldSurfaceSpatial = SphericalSurfaceSpatial | PlanarSurfaceSpatial

export interface WorldSurfaceLevel {
  levelId: string
  label: string
  elevationOrder: number
  default?: boolean
  floorplanAsset?: string
}

export interface WorldSurfacePortal {
  portalId: string
  label: string
  fromPosition: readonly [number, number]
  fromLevelId?: string
  targetSurfaceId: string
  targetPosition?: readonly [number, number]
  targetLevelId?: string
  targetZoom?: number
  kind?: 'landing-site' | 'orbital-transfer' | 'region-zoom' | 'interior-entry' | 'warp-lane' | 'stairwell'
  targetSurfaceTitle?: string
  targetSurfaceKind?: SurfaceKind | null
  targetCrs?: 'spherical-lonlat' | 'planar-bounds' | null
}

export interface WorldSurfaceCraft {
  waterLines?: boolean
  coastalRipples?: boolean
  periodShips?: boolean
  decals?: boolean
  graticule?: boolean
  compassRose?: boolean
  engravedMapArt?: boolean
}

export interface WorldSurfaceStylePreset {
  id: string
  label: string
  groundHex?: string
  waterHex?: string
  inkHex?: string
  accentHex?: string
  reliefOn?: boolean
}

export interface WorldSurfaceSemanticSlotSpec {
  label: string
  description?: string
  sourceAsset?: string
  sourceFormat?: string
  timeBehavior?: 'follows-tick' | 'follows-year' | 'nearest-snapshot' | 'all-times' | 'reference'
  defaultVisible?: boolean
  defaultOpacity?: number
  defaultBlend?: 'tint' | 'multiply' | 'soft-light'
  elevationEncoding?: string
  elevationRangeMeters?: readonly [number, number]
  optionalPackId?: string
}

export interface InstalledWorldSurface {
  worldId: string
  surfaceId: string
  parentSurfaceId: string | null
  title: string
  subtitle?: string
  kind: SurfaceKind
  defaultTick?: number
  timelineBounds?: { minTick: number; maxTick: number }
  scrubberMilestones?: readonly WorldCalendarMilestone[]
  spatial: WorldSurfaceSpatial
  calendarEras: readonly WorldCalendarEra[]
  semanticLayers: readonly string[]
  semanticLayerSlots: Readonly<Record<string, WorldSurfaceSemanticSlotSpec>>
  craft: WorldSurfaceCraft
  stylePresets?: readonly WorldSurfaceStylePreset[]
  levels: readonly WorldSurfaceLevel[]
  portals: readonly WorldSurfacePortal[]
}

export interface InstalledWorld {
  worldId: string
  version: string
  title: string
  summary: string
  trustTier: 'official' | 'publisher' | 'local'
  builtIn: boolean
  packId?: string
  defaultSurfaceId: string
  entityNamespace: string
  calendar: WorldCalendar
  surfaces: readonly InstalledWorldSurface[]
}

export interface CustomWorldSceneTileLayer {
  slotId: string
  label: string
  format: string
  urlTemplate: string
  minZoom: number
  maxZoom: number
  elevationEncoding?: string
  elevationRangeMeters?: readonly [number, number]
}

export interface CustomWorldScene {
  schemaVersion: 1
  worldId: string
  surfaceId: string
  title: string
  levelId: string | null
  kind: SurfaceKind
  spatial: WorldSurfaceSpatial
  craft: WorldSurfaceCraft
  stylePresets: readonly WorldSurfaceStylePreset[]
  calendar: WorldCalendar
  year: { internal: number; label: string }
  levels: readonly WorldSurfaceLevel[]
  portals: readonly WorldSurfacePortal[]
  tileLayers: Readonly<Record<string, CustomWorldSceneTileLayer>>
  layers: {
    land: WorldFeatureCollection
    floorplan: WorldFeatureCollection
    polities: WorldFeatureCollection
    settlements: WorldFeatureCollection
    sites: WorldFeatureCollection
    detailNetwork: WorldFeatureCollection
    environment: WorldFeatureCollection
    traces: WorldFeatureCollection
  }
  counts: {
    land: number
    floorplan: number
    polities: number
    settlements: number
    sites: number
    detailNetwork: number
    environment: number
    traces: number
    portals: number
  }
  credits: readonly AtlasCredit[]
}

// ---- Pure custom-calendar formatting & parsing -------------------------------------------

/** Derives the effective calendar bounds, default tick, and milestones for a surface. */
export function effectiveSurfaceCalendar(
  world: InstalledWorld,
  surface: InstalledWorldSurface | null | undefined,
): WorldCalendar {
  const base = world.calendar
  if (!surface) return base
  const minTick = typeof surface.timelineBounds?.minTick === 'number'
    ? surface.timelineBounds.minTick
    : base.minTick
  const maxTick = typeof surface.timelineBounds?.maxTick === 'number'
    ? surface.timelineBounds.maxTick
    : base.maxTick
  const rawDefault = typeof surface.defaultTick === 'number' ? surface.defaultTick : base.defaultTick
  const defaultTick = Math.min(maxTick, Math.max(minTick, rawDefault))
  const scrubberMilestones = Array.isArray(surface.scrubberMilestones) && surface.scrubberMilestones.length > 0
    ? surface.scrubberMilestones
    : base.scrubberMilestones
  return {
    ...base,
    minTick,
    maxTick,
    defaultTick,
    ...(scrubberMilestones ? { scrubberMilestones } : {}),
  }
}

export function formatWorldTick(tick: number, calendar: WorldCalendar | null | undefined): string {
  if (!Number.isSafeInteger(tick)) return ''
  const eras = calendar?.eras ?? []
  const matched = eras.find((era) => (
    (era.startTick === null || tick >= era.startTick)
    && (era.endTick === null || tick <= era.endTick)
  ))
  if (!matched) {
    return tick <= 0 ? `${1 - tick} BCE` : `${tick} CE`
  }
  const origin = matched.displayOrigin === 0 ? 0 : 1
  let displayNumber: number
  if (matched.direction === 'down') {
    const anchor = typeof matched.endTick === 'number' ? matched.endTick : 0
    displayNumber = (anchor - tick) + origin
  } else {
    const anchor = typeof matched.startTick === 'number' ? matched.startTick : 1
    displayNumber = (tick - anchor) + origin
  }
  const formatted = displayNumber >= 10_000
    ? displayNumber.toLocaleString('en-US')
    : String(displayNumber)
  return `${formatted} ${matched.shortLabel}`
}

export type WorldTickEntry =
  | { kind: 'ok'; year: number }
  | { kind: 'invalid' }
  | { kind: 'out-of-range' }

export function parseWorldTickInput(text: string, calendar: WorldCalendar): WorldTickEntry {
  const cleaned = String(text ?? '').trim().replaceAll(',', '').replace(/\s+/g, ' ')
  if (!cleaned) return { kind: 'invalid' }
  const match = cleaned.match(/^(-?\d{1,7})(?:\s+([A-Za-z0-9._-]{1,24}))?$/i)
  if (!match) return { kind: 'invalid' }
  const magnitude = Number(match[1])
  if (!Number.isSafeInteger(magnitude)) return { kind: 'invalid' }
  const eraToken = (match[2] ?? '').toLowerCase()

  let tick: number
  if (eraToken) {
    const era = calendar.eras.find((candidate) => (
      candidate.shortLabel.toLowerCase() === eraToken
      || candidate.id.toLowerCase() === eraToken
      || candidate.label.toLowerCase() === eraToken
    ))
    if (!era) return { kind: 'invalid' }
    const origin = era.displayOrigin === 0 ? 0 : 1
    if (magnitude < origin) return { kind: 'invalid' }
    if (era.direction === 'down') {
      const anchor = typeof era.endTick === 'number' ? era.endTick : 0
      tick = anchor - (magnitude - origin)
    } else {
      const anchor = typeof era.startTick === 'number' ? era.startTick : 1
      tick = anchor + (magnitude - origin)
    }
  } else {
    tick = magnitude
  }

  if (tick < calendar.minTick || tick > calendar.maxTick) {
    return { kind: 'out-of-range' }
  }
  return { kind: 'ok', year: tick }
}

// ---- Pure planar-bounds <-> flat Mercator isotropic projection ---------------------------

// Maps planar bounds `[minX, minY, maxX, maxY]` isotropically into flat Web Mercator space
// centered at (0, 0) spanning at most ±60° longitude. Because Y maps linearly in Mercator-Y
// radians (rather than raw latitude degrees), planar squares stay exact pixel squares and
// Euclidean proportions hold everywhere inside the planar frame.
const PLANAR_MAX_SPAN_RAD = (120 * Math.PI) / 180

function planarProjectionParams(spatial: PlanarSurfaceSpatial) {
  const [minX, minY, maxX, maxY] = spatial.bounds
  const width = Math.max(1e-9, maxX - minX)
  const height = Math.max(1e-9, maxY - minY)
  const scale = PLANAR_MAX_SPAN_RAD / Math.max(width, height)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const ySign = spatial.origin === 'top-left' ? -1 : 1
  return { minX, minY, maxX, maxY, width, height, scale, cx, cy, ySign }
}

export function planarToMapCoords(
  x: number,
  y: number,
  spatial: PlanarSurfaceSpatial,
): [number, number] {
  const { scale, cx, cy, ySign } = planarProjectionParams(spatial)
  const lngRad = (x - cx) * scale
  const lng = Math.max(-175, Math.min(175, (lngRad * 180) / Math.PI))
  const mercY = (y - cy) * ySign * scale
  const lat = Math.max(-80, Math.min(80, ((2 * Math.atan(Math.exp(mercY)) - Math.PI / 2) * 180) / Math.PI))
  return [lng, lat]
}

export function mapToPlanarCoords(
  lng: number,
  lat: number,
  spatial: PlanarSurfaceSpatial,
): [number, number] {
  const { scale, cx, cy, ySign } = planarProjectionParams(spatial)
  const lngRad = (lng * Math.PI) / 180
  const latRad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180
  const mercY = Math.log(Math.tan(Math.PI / 4 + latRad / 2))
  const x = cx + lngRad / scale
  const y = cy + (mercY / scale) * ySign
  return [x, y]
}

export function planarBoundsToMapBounds(
  spatial: PlanarSurfaceSpatial,
  marginShare = 0,
): [number, number, number, number] {
  const [minX, minY, maxX, maxY] = spatial.bounds
  const dx = (maxX - minX) * marginShare
  const dy = (maxY - minY) * marginShare
  const c1 = planarToMapCoords(minX - dx, minY - dy, spatial)
  const c2 = planarToMapCoords(maxX + dx, maxY + dy, spatial)
  return [
    Math.min(c1[0], c2[0]),
    Math.min(c1[1], c2[1]),
    Math.max(c1[0], c2[0]),
    Math.max(c1[1], c2[1]),
  ]
}

export function planarDistanceKm(
  from: readonly [number, number],
  to: readonly [number, number],
  unitScaleKm: number,
): number {
  return Math.hypot(to[0] - from[0], to[1] - from[1]) * unitScaleKm
}

export function surfaceCoordsToMapCoords(
  point: readonly [number, number],
  spatial: WorldSurfaceSpatial,
): [number, number] {
  if (spatial.crs === 'planar-bounds') {
    return planarToMapCoords(point[0], point[1], spatial)
  }
  return [point[0], point[1]]
}

function projectCoordTree(node: unknown, spatial: PlanarSurfaceSpatial): unknown {
  if (!Array.isArray(node)) return node
  if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
    return planarToMapCoords(node[0], node[1], spatial)
  }
  return node.map((child) => projectCoordTree(child, spatial))
}

export function transformGeoJsonToMapCoords(
  collection: WorldFeatureCollection | null | undefined,
  spatial: WorldSurfaceSpatial,
): WorldFeatureCollection {
  if (!collection || !Array.isArray(collection.features)) {
    return { type: 'FeatureCollection', features: [] }
  }
  if (spatial.crs !== 'planar-bounds') return collection
  const features: WorldFeature[] = collection.features.map((feature) => ({
    ...feature,
    geometry: {
      ...feature.geometry,
      coordinates: projectCoordTree(feature.geometry.coordinates, spatial),
    },
  }))
  return { type: 'FeatureCollection', features }
}

// ---- Surface breadcrumb & SurfaceManifest projection -------------------------------------

export function buildSurfaceBreadcrumbPath(
  world: InstalledWorld,
  activeSurfaceId: string,
): readonly InstalledWorldSurface[] {
  const byId = new Map(world.surfaces.map((surface) => [surface.surfaceId, surface]))
  const current = byId.get(activeSurfaceId)
  if (!current) return []
  const path: InstalledWorldSurface[] = []
  const visited = new Set<string>()
  let cursor: InstalledWorldSurface | undefined = current
  while (cursor && !visited.has(cursor.surfaceId)) {
    visited.add(cursor.surfaceId)
    path.push(cursor)
    cursor = cursor.parentSurfaceId ? byId.get(cursor.parentSurfaceId) : undefined
  }
  return path.reverse()
}

export function worldSummaryFromInstalled(world: InstalledWorld): WorldSummary {
  return {
    worldId: world.worldId,
    title: world.title,
    surfaces: world.surfaces.map((surface): SurfaceSummary => ({
      worldId: world.worldId,
      surfaceId: surface.surfaceId,
      title: surface.title,
      subtitle: surface.subtitle,
      kind: surface.kind,
    })),
  }
}

const SLOT_ICON_MAP: Readonly<Record<SemanticLayerSlotId, CategoryIconName>> = {
  polities: 'castle',
  settlements: 'building-2',
  sites: 'landmark',
  'detail-network': 'route',
  environment: 'land-plot',
  traces: 'pickaxe',
  'reference-frame': 'square-dashed',
  relief: 'mountain',
  imagery: 'satellite',
  craft: 'pen-line',
}

const SLOT_WORLD_LAYER_MAP: Readonly<Partial<Record<SemanticLayerSlotId, WorldLayerId>>> = {
  polities: 'territories',
  settlements: 'settlements',
  sites: 'landmarks',
  environment: 'biomes',
  traces: 'activity',
}

function mapTimeBehavior(raw?: string): TimeBehaviorKey {
  if (raw === 'follows-tick' || raw === 'follows-year') return 'follows-year'
  if (raw === 'nearest-snapshot') return 'nearest-snapshot'
  if (raw === 'reference') return 'today-reference'
  return 'all-times'
}

/**
 * Projects an installed world surface into the declarative `SurfaceManifest` consumed by
 * Map Studio, omitting every semantic slot and craft flag the surface does not declare.
 */
export function surfaceManifestFromInstalledSurface(
  world: InstalledWorld,
  surface: InstalledWorldSurface,
): SurfaceManifest {
  if (world.worldId === 'earth' && surface.surfaceId === 'earth-globe') {
    return EARTH_SURFACE_MANIFEST
  }

  const slots: Partial<Record<SemanticLayerSlotId, SurfaceLayerSlotDescriptor>> = {}
  for (const slotId of SEMANTIC_LAYER_SLOT_ORDER) {
    const spec = surface.semanticLayerSlots?.[slotId]
    if (!spec) continue
    const worldLayerId = SLOT_WORLD_LAYER_MAP[slotId]
    const primaryTab = slotId === 'relief' || slotId === 'imagery' || slotId === 'craft'
      ? 'base-relief'
      : 'overview'
    const timeBehavior = mapTimeBehavior(spec.timeBehavior)
    slots[slotId] = {
      slotId,
      label: spec.label,
      description: spec.description ?? '',
      timeBehavior,
      icon: SLOT_ICON_MAP[slotId],
      primaryTab,
      showInOverview: primaryTab === 'overview',
      layerIds: [worldLayerId ?? slotId],
      ...(worldLayerId ? { worldLayerIds: [worldLayerId] } : {}),
      bindings: [
        {
          id: worldLayerId ?? slotId,
          label: spec.label,
          description: spec.description,
          ...(worldLayerId ? { worldLayerId } : {}),
          controlKind: slotId === 'relief'
            ? 'terrain'
            : slotId === 'imagery'
              ? 'imagery'
              : slotId === 'craft'
                ? 'craft'
                : slotId === 'reference-frame'
                  ? 'modern-borders'
                  : slotId === 'detail-network'
                    ? 'live-detail'
                    : 'world-layer',
          timeBehavior,
          supportsOpacity: Boolean(worldLayerId),
          supportsBlend: slotId === 'polities' || slotId === 'environment',
        },
      ],
    }
  }

  const craftCapabilities: SurfaceCraftCapabilities = {
    waterLines: surface.craft?.waterLines === true,
    coastalRipples: surface.craft?.coastalRipples === true,
    periodShips: surface.craft?.periodShips === true,
    graticule: surface.craft?.graticule === true,
    compassRose: surface.craft?.compassRose === true,
  }

  const stylePresets = (surface.stylePresets ?? []).map((preset) => ({
    id: preset.id,
    label: preset.label,
    description: `${preset.label} palette for ${surface.title}.`,
    swatches: preset.waterHex && preset.groundHex && preset.accentHex
      ? [preset.waterHex, preset.groundHex, preset.accentHex] as const
      : undefined,
  }))

  return {
    worldId: world.worldId,
    surfaceId: surface.surfaceId,
    title: surface.title,
    subtitle: surface.subtitle,
    kind: surface.kind,
    slots,
    craftCapabilities,
    stylePresets,
  }
}

// ---- Reactive active-world context store (Reading <-> Atlas automatic world switching) ---

export interface ActiveWorldContextState {
  worldId: string
  surfaceId: string | null
  levelId: string | null
}

const ACTIVE_WORLD_STORAGE_KEY = 'minnex-study-active-world'

function readStoredActiveWorldContext(): ActiveWorldContextState {
  if (typeof window === 'undefined') {
    return { worldId: 'earth', surfaceId: null, levelId: null }
  }
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_WORLD_STORAGE_KEY)
    if (!raw) return { worldId: 'earth', surfaceId: null, levelId: null }
    const parsed = JSON.parse(raw) as Partial<ActiveWorldContextState>
    return {
      worldId: typeof parsed.worldId === 'string' && parsed.worldId.trim() ? parsed.worldId : 'earth',
      surfaceId: typeof parsed.surfaceId === 'string' && parsed.surfaceId.trim() ? parsed.surfaceId : null,
      levelId: typeof parsed.levelId === 'string' && parsed.levelId.trim() ? parsed.levelId : null,
    }
  } catch {
    return { worldId: 'earth', surfaceId: null, levelId: null }
  }
}

let activeWorldContext: ActiveWorldContextState = readStoredActiveWorldContext()
const worldContextListeners = new Set<(state: ActiveWorldContextState) => void>()

export function getActiveWorldContext(): ActiveWorldContextState {
  return activeWorldContext
}

export function setActiveWorldContext(next: {
  worldId: string
  surfaceId?: string | null
  levelId?: string | null
}): void {
  const worldId = next.worldId.trim() || 'earth'
  const surfaceId = next.surfaceId === undefined
    ? (worldId === activeWorldContext.worldId ? activeWorldContext.surfaceId : null)
    : next.surfaceId
  const levelId = next.levelId === undefined
    ? (worldId === activeWorldContext.worldId && surfaceId === activeWorldContext.surfaceId ? activeWorldContext.levelId : null)
    : next.levelId

  if (
    activeWorldContext.worldId === worldId
    && activeWorldContext.surfaceId === surfaceId
    && activeWorldContext.levelId === levelId
  ) {
    return
  }

  activeWorldContext = { worldId, surfaceId, levelId }
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(ACTIVE_WORLD_STORAGE_KEY, JSON.stringify(activeWorldContext))
    } catch {
      // Storage unavailable; in-memory context still syncs across screens.
    }
  }
  for (const listener of worldContextListeners) {
    listener(activeWorldContext)
  }
}

export function subscribeActiveWorldContext(
  listener: (state: ActiveWorldContextState) => void,
): () => void {
  worldContextListeners.add(listener)
  return () => {
    worldContextListeners.delete(listener)
  }
}

const installedWorldsChangeListeners = new Set<() => void>()

export function notifyInstalledWorldsChanged(): void {
  for (const listener of installedWorldsChangeListeners) {
    listener()
  }
}

export function subscribeInstalledWorldsChanged(listener: () => void): () => void {
  installedWorldsChangeListeners.add(listener)
  return () => {
    installedWorldsChangeListeners.delete(listener)
  }
}

// ---- HTTP fetchers & React hooks ---------------------------------------------------------

export async function fetchInstalledWorlds(signal?: AbortSignal): Promise<readonly InstalledWorld[]> {
  const response = await fetch(apiUrl('/api/worlds'), { cache: 'no-store', signal })
  if (!response.ok) {
    throw new Error(`Failed to load installed worlds (HTTP ${response.status}).`)
  }
  const payload = await response.json() as { worlds?: readonly InstalledWorld[] }
  return Array.isArray(payload.worlds) ? payload.worlds : []
}

export async function fetchCustomWorldScene(options: {
  worldId: string
  surfaceId: string
  year?: number | null
  level?: string | null
  signal?: AbortSignal
}): Promise<CustomWorldScene> {
  const params = new URLSearchParams()
  if (typeof options.year === 'number' && Number.isSafeInteger(options.year)) {
    params.set('year', String(options.year))
  }
  if (options.level) {
    params.set('level', options.level)
  }
  const query = params.toString()
  const path = `/api/atlas/worlds/${encodeURIComponent(options.worldId)}/surfaces/${encodeURIComponent(options.surfaceId)}/scene${query ? `?${query}` : ''}`
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options.signal })
  if (!response.ok) {
    let message = `Failed to load surface scene (HTTP ${response.status}).`
    try {
      const payload = await response.json() as { error?: { message?: string } }
      if (payload.error?.message) message = payload.error.message
    } catch {
      // Keep status message.
    }
    throw new Error(message)
  }
  return await response.json() as CustomWorldScene
}

export function useInstalledWorlds(): {
  worlds: readonly InstalledWorld[]
  loading: boolean
  error: string | null
  refresh: () => void
} {
  const [worlds, setWorlds] = useState<readonly InstalledWorld[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  const refresh = useCallback(() => setNonce((n) => n + 1), [])

  useEffect(() => subscribeInstalledWorldsChanged(refresh), [refresh])

  useEffect(() => {
    void nonce
    const controller = new AbortController()
    setLoading(true)
    fetchInstalledWorlds(controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return
        // 0.9.0 is strictly single-surface Earth; ignore any non-Earth worlds or extra surfaces.
        const earthOnly = filterVisibleWorlds(loaded)
          .filter((world) => world.worldId === 'earth')
          .map((world) => ({
            ...world,
            defaultSurfaceId: 'earth-globe',
            surfaces: world.surfaces
              .filter((surface) => surface.surfaceId === 'earth-globe')
              .map((surface) => ({ ...surface, portals: [] })),
          }))
        setWorlds(earthOnly)
        const current = getActiveWorldContext()
        if (current.worldId !== 'earth' || (current.surfaceId && current.surfaceId !== 'earth-globe') || current.levelId !== null) {
          setActiveWorldContext({ worldId: 'earth', surfaceId: 'earth-globe', levelId: null })
        }
        setError(null)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })
    return () => controller.abort()
  }, [nonce])

  return { worlds, loading, error, refresh }
}

export function useCustomWorldScene(options: {
  enabled: boolean
  worldId: string
  surfaceId: string
  year: number | null
  level: string | null
  retryNonce?: number
}): {
  scene: CustomWorldScene | null
  loading: boolean
  error: string | null
} {
  const { enabled, worldId, surfaceId, year, level, retryNonce = 0 } = options
  const [state, setState] = useState<{
    key: string | null
    scene: CustomWorldScene | null
    loading: boolean
    error: string | null
  }>({ key: null, scene: null, loading: false, error: null })

  const key = enabled ? `${worldId}|${surfaceId}|${year ?? ''}|${level ?? ''}` : null

  useEffect(() => {
    void retryNonce
    if (!enabled || !key) {
      setState({ key: null, scene: null, loading: false, error: null })
      return
    }
    const controller = new AbortController()
    setState((current) => ({
      key,
      scene: current.scene && current.scene.worldId === worldId && current.scene.surfaceId === surfaceId ? current.scene : null,
      loading: true,
      error: null,
    }))
    fetchCustomWorldScene({ worldId, surfaceId, year, level, signal: controller.signal })
      .then((scene) => {
        if (controller.signal.aborted) return
        setState({ key, scene, loading: false, error: null })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setState((current) => ({
          key,
          scene: current.scene,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }))
      })
    return () => controller.abort()
  }, [enabled, key, worldId, surfaceId, year, level, retryNonce])

  return {
    scene: state.scene,
    loading: state.loading,
    error: state.error,
  }
}
