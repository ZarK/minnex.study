export type BackgroundMapSourceType = 'raster' | 'raster-dem'

export interface BackgroundMapOfflinePack {
  id: string
  tier: string
  maxZoom: number
  installed: boolean
}

export interface BackgroundMapSource {
  id: string
  label: string
  category: string
  type: BackgroundMapSourceType
  encoding?: 'terrarium'
  tileSize: number
  minZoom: number
  maxZoom: number
  attribution: string
  licenseId: string
  licenseUrl: string
  sourceUrl: string
  legendUrl?: string
  version: string
  temporal: {
    kind: string
    cadence: string
    description: string
    nominalDate?: string
    defaultDate?: string
    startDate?: string
    endDate?: string
  }
  coverage: { world?: string; detail?: string } | null
  online: { available: boolean; authentication: string }
  offline: { available: boolean; method: string }
  offlinePack?: BackgroundMapOfflinePack | null
  tileTemplate: string
  cachedTiles: number
}

export interface BackgroundMapPack {
  schemaVersion: 1
  id: string
  label: string
  sourceId: string
  sourceVersion: string
  date: string | null
  bounds: { west: number; south: number; east: number; north: number }
  minZoom: number
  maxZoom: number
  totalTiles: number
  completedTiles: number
  bytes: number
  status: 'queued' | 'downloading' | 'paused' | 'ready' | 'error'
  failure: { code: string; message: string } | null
  createdAt: string
  updatedAt: string
}

export interface BackgroundMapCatalog {
  schemaVersion: 1
  version: string
  sources: readonly BackgroundMapSource[]
  packs: readonly BackgroundMapPack[]
  limits: { maximumTilesPerPack: number; maximumZoomSpan: number }
}

export interface BackgroundMapSelection {
  foundationId: string
  terrainEnabled: boolean
  terrainExaggeration: number
  environmentVisibility: Readonly<Record<string, boolean>>
  sourceDates: Readonly<Record<string, string>>
  comparison: null | {
    sourceId: string
    mode: 'crossfade' | 'swipe'
    position: number
  }
}

export const DEFAULT_TERRAIN_SOURCE_ID = 'mapterhorn-terrain'
export const DEFAULT_TERRAIN_OPACITY = 0.62

// Caps MapLibre's raster-dem maxzoom to an installed offline pack's zoom ceiling whenever online
// map tiles are unavailable or disabled, enabling smooth overzooming with zero failed fetches.
// When online tiles are allowed, keeps the source's full maxZoom (z12) so closer zooms enhance
// the local pack seamlessly.
export function effectiveTerrainMaxZoom(
  source: Pick<BackgroundMapSource, 'maxZoom' | 'online' | 'offlinePack'>,
  options?: { onlineAllowed?: boolean },
): number {
  const onlineAllowed = options?.onlineAllowed ?? source.online.available
  if (!onlineAllowed && source.offlinePack?.installed) {
    return Math.min(source.maxZoom, Math.max(0, source.offlinePack.maxZoom))
  }
  return source.maxZoom
}

// The atlas opens on its own parchment ground: no raster photo underneath by default
// (satellite imagery stays one click away in the background controls), while terrain
// relief starts on — the hillshade wears the active preset's tint and degrades to a
// flat plate offline when no cached elevation tiles exist.
export const DEFAULT_BACKGROUND_MAP_SELECTION: BackgroundMapSelection = {
  foundationId: 'local-atlas',
  terrainEnabled: true,
  terrainExaggeration: 1.36,
  environmentVisibility: {},
  sourceDates: {},
  comparison: null,
}

// Analytical overlays and comparison mode are working-session tools, not startup
// preferences. Persisting them made an experiment (and browser QA) become the next
// visit's default, including repeated network failures from a layer the reader did not
// actively choose in that visit. Foundation, terrain, source dates and their opacity
// remain durable; optional overlays start quiet every time unless a saved map view is
// introduced explicitly in the future.
export function durableBackgroundMapSelection(selection: BackgroundMapSelection): BackgroundMapSelection {
  return {
    ...selection,
    environmentVisibility: {},
    comparison: null,
  }
}

// A dismissed loading problem belongs to one concrete source generation. Changing a
// different overlay must not resurrect it, while turning the failed source off and on (or
// choosing another date for it) is an intentional retry. This comparison describes only
// source-loading roles; presentation-only changes such as comparison position and terrain
// exaggeration do not reload a source.
export function changedBackgroundSourceIds(
  previous: BackgroundMapSelection,
  next: BackgroundMapSelection,
  sources: readonly BackgroundMapSource[],
): ReadonlySet<string> {
  const previousSignatures = backgroundSourceSelectionSignatures(previous, sources)
  const nextSignatures = backgroundSourceSelectionSignatures(next, sources)
  const sourceIds = new Set([...previousSignatures.keys(), ...nextSignatures.keys()])
  return new Set([...sourceIds].filter((sourceId) => previousSignatures.get(sourceId) !== nextSignatures.get(sourceId)))
}

function backgroundSourceSelectionSignatures(
  selection: BackgroundMapSelection,
  sources: readonly BackgroundMapSource[],
): ReadonlyMap<string, string> {
  const roles = new Map<string, string[]>()
  const addRole = (sourceId: string, role: string) => {
    const current = roles.get(sourceId) ?? []
    roles.set(sourceId, [...current, role])
  }

  if (selection.foundationId !== 'local-atlas') addRole(selection.foundationId, 'foundation')

  const terrain = sources.find((source) => source.type === 'raster-dem')
  if (selection.terrainEnabled && terrain) addRole(terrain.id, 'terrain')

  for (const [sourceId, visible] of Object.entries(selection.environmentVisibility)) {
    if (visible) addRole(sourceId, `environment:${selection.sourceDates[sourceId] ?? ''}`)
  }

  if (selection.comparison) {
    const sourceId = selection.comparison.sourceId
    addRole(sourceId, `comparison:${selection.sourceDates[sourceId] ?? ''}`)
  }

  return new Map([...roles].map(([sourceId, sourceRoles]) => [sourceId, sourceRoles.sort().join('|')]))
}

/**
 * Builds the composite generation key for a MapLibre terrain source so source replacement
 * detects pack/tier changes and online/offline maxzoom changes cleanly.
 */
export function terrainSourceKey(
  terrain: Pick<BackgroundMapSource, 'id' | 'version' | 'tileTemplate'>,
  effectiveMaxZoom: number,
): string {
  return `${terrain.id}:${terrain.version}:${terrain.tileTemplate}:${effectiveMaxZoom}`
}

/**
 * Extracts the semantic background-map source ID (e.g. `mapterhorn-terrain`) from a composite
 * `terrainSourceKey(...)` string, even when the embedded tile template contains colons.
 */
export function terrainSemanticIdFromKey(key: string): string {
  const separator = key.indexOf(':')
  return separator > 0 ? key.slice(0, separator) : key
}

/**
 * Decides whether AtlasWorkspace should automatically probe the OpenHistoricalMap live layer
 * on startup: only after both saved atlas view and network preferences have hydrated, and only
 * while online map layers are actually allowed (preventing offline-only 403 console noise).
 */
export function shouldAutoCheckLiveLayer(input: {
  viewHydrated: boolean
  prefsHydrated: boolean
  onlineMapTilesAllowed: boolean
  liveLayer: { status: string; mode?: 'online' | 'offline' } | null | undefined
}): boolean {
  if (!input.viewHydrated || !input.prefsHydrated || !input.onlineMapTilesAllowed || !input.liveLayer) return false
  if (input.liveLayer.mode === 'offline') return false
  return input.liveLayer.status !== 'online' && input.liveLayer.status !== 'checking'
}
