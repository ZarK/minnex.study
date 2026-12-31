import { BookmarkSquareIcon, PlusIcon } from '@heroicons/react/16/solid'
import { useEffect, useId, useRef, useState } from 'react'

import { ATLAS_LAYER_ICONS } from '../../../domain/category-icons'
import type { BackgroundMapPack, BackgroundMapSelection, BackgroundMapSource } from '../../../domain/background-maps'
import {
  EARTH_SURFACE_MANIFEST,
  resolveMixerWorldLayers,
  resolveOverviewSlots,
  shouldShowWorldSurfaceSwitcher,
  surfaceHasAnyCraft,
  surfaceSupportsSlot,
  type SurfaceManifest,
  type SurfaceSummary,
  type WorldSummary,
} from '../../../domain/surface-manifest'
import type { AtlasCredit, SettlementPackAvailability, WorldLayerId } from '../../../domain/world-atlas'
import { apiUrl } from '../../../resources/api-url'
import type { ResourceEntry } from '../../../resources/resource-api'
import type { SettlementArtSource } from '../../../resources/world-settlement-art'
import { CategoryIcon } from '../../icons/CategoryIcon'
import { SourcePreviewLink } from '../../knowledge/SourcePreviewLink'
import { mergeClassNames } from '../../merge-class-names'
import { Button, Chip, Disclosure, SegmentedControl, Slider, TimeBadge, Toggle } from '../../primitives'
import type { AtlasCraftSettingKey, AtlasCraftSettings } from './atlas-craft-overlays'
import { DEFAULT_ATLAS_CRAFT_SETTINGS } from './atlas-craft-overlays'
import type { WorldBasemapStyle } from './basemap-styles'
import {
  LAYER_BLEND_MODES,
  MAP_STUDIO_TABS,
  filterPresetsForSurface,
  nextStudioTabId,
  presetMatchesState,
  type LayerBlendMode,
  type LayerPreset,
  type LayerStudioState,
  type MapStudioTabId,
} from './layer-studio'
import type { MapArtPartVisibility } from './map-art-layers'
import { WORLD_LAYER_LABELS, isWorldLayerVisible, type MapArtPart } from './map-key'
import { MapMarkSymbol } from './MapMarkSymbol'
import {
  FoundationAndReliefSection,
  MapCompareSection,
  SavedOfflineAreasSection,
  SourceLinks,
} from './WorldBackgroundControls'
import {
  AtlasCraftSection,
  LayerCheck,
  MapArtRows,
  MapStyleSelector,
  SemanticOverviewGrid,
  type WorldLayerControlsProperties,
  type WorldLayerSceneCounts,
} from './WorldLayerControls'
import { isLayerWashLabelHidden } from './world-layer-opacity'

export interface MapStudioCredits {
  physicalMapCredit: AtlasCredit | null
  sceneCredits: readonly AtlasCredit[]
  mapArtCredits: readonly AtlasCredit[]
  decorationCredits: readonly SettlementArtSource[]
  backgroundSources: readonly BackgroundMapSource[]
  liveAttribution: string | null
}

export interface MapStudioBackgroundProps {
  sources: readonly BackgroundMapSource[]
  selection: BackgroundMapSelection
  layerOpacity: Readonly<Record<string, number>>
  packs: readonly BackgroundMapPack[]
  loading: boolean
  problem: string | null
  packBusy: boolean
  packProblem: string | null
  sourceProblems: Readonly<Record<string, string>>
  onSelectionChange: (selection: BackgroundMapSelection) => void
  onDismissSourceProblem: (sourceId: string) => void
  onLayerOpacityChange: (sourceId: string, opacity: number) => void
  onSaveArea: (source: BackgroundMapSource) => void
  onPackAction: (pack: BackgroundMapPack, action: 'pause' | 'resume' | 'remove') => void
  onRetry: () => void
}

export interface MapStudioProperties {
  // Declarative surface contract (defaults to built-in Earth).
  surfaceManifest?: SurfaceManifest
  availableWorlds?: readonly WorldSummary[]
  availableSurfaces?: readonly SurfaceSummary[]
  onSelectWorld?: (worldId: string) => void
  onSelectSurface?: (surfaceId: string) => void
  customSlotVisibility?: Readonly<Record<string, boolean>>
  onToggleCustomSlot?: (slotId: string, visible: boolean) => void
  customSlotCounts?: Readonly<Record<string, number>>
  // Styles & layers.
  basemaps: readonly WorldBasemapStyle[]
  activeBasemapId: string
  onSelectBasemap: (basemapId: string) => void
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>
  onToggleLayer: (layerId: WorldLayerId, visible: boolean) => void
  settlementPackAvailability: SettlementPackAvailability | null
  environmentInstalled: boolean
  sceneCounts?: WorldLayerSceneCounts | null
  onOpenLibrary: (item: string) => void
  onOpenSettings?: () => void
  bookPlaces: WorldLayerControlsProperties['bookPlaces']
  includeUndatedPlaces: boolean
  onIncludeUndatedPlacesChange: (include: boolean) => void
  traceColor: WorldLayerControlsProperties['traceColor']
  todayBorders: WorldLayerControlsProperties['todayBorders']
  landscapeLens: WorldLayerControlsProperties['landscapeLens']
  mapArt: {
    availability: 'installed' | 'not-installed' | null
    decorationsAvailability: 'installed' | 'not-installed' | null
    onPhotoBackground: boolean
    on: boolean
    parts: MapArtPartVisibility
    onToggle: (on: boolean) => void
    onTogglePart: (part: MapArtPart, on: boolean) => void
  }
  atlasCraft?: {
    settings: AtlasCraftSettings
    onPhotoBackground?: boolean
    onToggle: (key: AtlasCraftSettingKey, on: boolean) => void
  }
  sourceLines: Readonly<Record<WorldLayerId, string>>
  snapshotLabels: Readonly<Partial<Record<WorldLayerId, string | null>>>
  // Presets & mixer.
  presets: readonly LayerPreset[]
  studioState: LayerStudioState
  canResetToDefaults?: boolean
  onApplyPreset: (preset: LayerPreset) => void
  onSavePreset: (name: string) => void
  onResetToDefaults?: () => void
  savingPreset: boolean
  opacity: Readonly<Partial<Record<WorldLayerId, number>>>
  onLayerOpacityChange: (layerId: WorldLayerId, opacity: number) => void
  blends: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>
  onLayerBlendChange: (layerId: WorldLayerId, blend: LayerBlendMode) => void
  // Background sources, terrain, compare, saved offline areas.
  background: MapStudioBackgroundProps
  // Online/offline detail & network policy.
  onlineMapTilesAllowed: boolean
  liveDetail: WorldLayerControlsProperties['liveDetail']
  // Provenance & scholarly credits.
  credits?: MapStudioCredits
  initialTab?: MapStudioTabId
}

// Lightweight one-shot resource status snapshot while Map Studio is open: costs zero startup
// traffic when the popover is closed and surfaces exact installed/tier status for Earth packs.
function useSurfaceResourceSnapshot(enabled: boolean): ReadonlyMap<string, ResourceEntry> {
  const [entries, setEntries] = useState<ReadonlyMap<string, ResourceEntry>>(() => new Map())
  useEffect(() => {
    if (!enabled || typeof fetch !== 'function') return
    const controller = new AbortController()
    fetch(apiUrl('/api/resources'), { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return
        const payload = await response.json() as { resources?: readonly ResourceEntry[] }
        if (controller.signal.aborted || !Array.isArray(payload.resources)) return
        setEntries(new Map(payload.resources.map((entry) => [entry.resource.id, entry])))
      })
      .catch(() => { /* Graceful fallback to direct props when offline or unavailable. */ })
    return () => controller.abort()
  }, [enabled])
  return entries
}

function isResourceInstalled(entry: ResourceEntry | undefined): boolean {
  return Boolean(entry && (entry.state.status === 'installed' || entry.state.status === 'update-available'))
}

// The wider 4-tab Map Studio (Overview, Base & relief, Mix & compare, Sources & offline).
// Declaratively driven by SurfaceManifest so every Earth capability stays reachable while
// non-Earth surfaces automatically omit unsupported slots and craft details.
export function MapStudio(properties: MapStudioProperties) {
  const {
    activeBasemapId,
    atlasCraft,
    availableSurfaces = [],
    availableWorlds = [],
    background,
    basemaps,
    blends,
    bookPlaces,
    canResetToDefaults = true,
    credits,
    customSlotCounts,
    customSlotVisibility,
    environmentInstalled,
    includeUndatedPlaces,
    initialTab = 'overview',
    landscapeLens,
    liveDetail,
    mapArt,
    onApplyPreset,
    onIncludeUndatedPlacesChange,
    onLayerBlendChange,
    onLayerOpacityChange,
    onOpenLibrary,
    onOpenSettings,
    onResetToDefaults,
    onSavePreset,
    onSelectBasemap,
    onSelectSurface,
    onSelectWorld,
    onToggleCustomSlot,
    onToggleLayer,
    onlineMapTilesAllowed,
    opacity,
    presets,
    savingPreset,
    sceneCounts,
    settlementPackAvailability,
    snapshotLabels,
    sourceLines,
    studioState,
    surfaceManifest = EARTH_SURFACE_MANIFEST,
    todayBorders,
    traceColor,
    visibility,
  } = properties

  const [activeTab, setActiveTab] = useState<MapStudioTabId>(initialTab)
  const [savingName, setSavingName] = useState<string | null>(null)
  const [localCraftSettings, setLocalCraftSettings] = useState<AtlasCraftSettings>(() => ({ ...DEFAULT_ATLAS_CRAFT_SETTINGS }))
  const tabRefs = useRef<Partial<Record<MapStudioTabId, HTMLButtonElement | null>>>({})
  const presetNameInputRef = useRef<HTMLInputElement>(null)
  const tabBaseId = useId()
  const isNamingPreset = savingName !== null

  useEffect(() => {
    if (isNamingPreset) presetNameInputRef.current?.focus()
  }, [isNamingPreset])

  const isBuiltInEarthGlobe = surfaceManifest.worldId === 'earth' && surfaceManifest.surfaceId === 'earth-globe'
  const resourceMap = useSurfaceResourceSnapshot(isBuiltInEarthGlobe)
  const landmarksEntry = resourceMap.get('world-landmarks')
  const landmarksPackInstalled = landmarksEntry ? isResourceInstalled(landmarksEntry) : null

  const craftSettings = atlasCraft?.settings ?? localCraftSettings
  const handleCraftToggle = (key: AtlasCraftSettingKey, on: boolean) => {
    if (atlasCraft) atlasCraft.onToggle(key, on)
    else setLocalCraftSettings((current) => ({ ...current, [key]: on }))
  }
  const craftOnPhotoBackground = atlasCraft?.onPhotoBackground ?? mapArt.onPhotoBackground

  const surfacePresets = filterPresetsForSurface(presets, surfaceManifest)
  const activePresetId = surfacePresets.find((preset) => presetMatchesState(preset, studioState))?.id ?? null
  const showWorldSwitcher = shouldShowWorldSurfaceSwitcher(availableWorlds, availableSurfaces)

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentId: MapStudioTabId) => {
    const nextId = nextStudioTabId(currentId, event.key)
    if (!nextId) return
    event.preventDefault()
    setActiveTab(nextId)
    tabRefs.current[nextId]?.focus()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Persistent Top Bar: optional World/Surface switcher, quick Presets, Save/Reset, 4-tab bar */}
      <header className="shrink-0 border-b panel-divider bg-study-overlay px-4 pt-3.5 pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-style-section text-study-ink">Map studio</h2>
            {showWorldSwitcher ? (
              <WorldSurfaceSwitcher
                activeManifest={surfaceManifest}
                availableWorlds={availableWorlds}
                availableSurfaces={availableSurfaces}
                onSelectWorld={onSelectWorld}
                onSelectSurface={onSelectSurface}
              />
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-expanded={savingName !== null}
              onClick={() => setSavingName((current) => (current === null ? '' : null))}
              className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-style-meta font-medium text-study-text transition-colors duration-150 motion-reduce:transition-none hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <PlusIcon aria-hidden="true" className="size-3.5 fill-current" />
              Save
            </button>
            {onResetToDefaults ? (
              <button
                type="button"
                disabled={!canResetToDefaults}
                onClick={onResetToDefaults}
                className="inline-flex min-h-8 items-center rounded-md px-2 py-1 text-style-meta font-medium text-study-text transition-colors duration-150 motion-reduce:transition-none hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent disabled:cursor-default disabled:text-study-dim disabled:hover:bg-transparent"
              >
                Reset
              </button>
            ) : null}
          </div>
        </div>

        {/* Quick Preset pills */}
        <fieldset aria-label="Presets" className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {surfacePresets.map((preset) => {
            const active = preset.id === activePresetId
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => onApplyPreset(preset)}
                className={mergeClassNames(
                  'inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 py-1 text-style-meta font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-study-accent',
                  active
                    ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35'
                    : 'bg-study-elevated text-study-text inset-ring inset-ring-study-ink/8 hover:text-study-ink',
                )}
              >
                {!preset.builtIn ? <BookmarkSquareIcon aria-hidden="true" className="size-3.5 fill-current opacity-70" /> : null}
                {preset.label}
              </button>
            )
          })}
        </fieldset>

        {savingName !== null ? (
          <form
            className="mt-2.5 flex flex-wrap items-end gap-2 rounded-lg bg-study-surface p-2.5 inset-ring inset-ring-study-ink/10"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = savingName.trim()
              if (!trimmed) return
              onSavePreset(trimmed)
              setSavingName(null)
            }}
          >
            <label className="grid min-w-0 flex-1 gap-1">
              <span className="text-style-label">Preset name</span>
              <input
                ref={presetNameInputRef}
                type="text"
                value={savingName}
                maxLength={60}
                onChange={(event) => setSavingName(event.target.value)}
                placeholder="My bronze age view"
                className="min-h-9 w-full rounded-lg bg-study-base px-2.5 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 placeholder:text-study-faint focus-visible:outline-2 focus-visible:outline-study-accent"
              />
            </label>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="compact" tone="primary" type="submit" disabled={savingPreset || savingName.trim().length === 0}>
                {savingPreset ? 'Saving…' : 'Save preset'}
              </Button>
              <Button size="compact" tone="ghost" onClick={() => setSavingName(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}

        {/* Accessible 4-tab bar: 2x2 grid on narrow phones so every label stays visible and
            tappable with zero clipping or horizontal scroll; single underline strip on wide. */}
        <div
          role="tablist"
          aria-label="Map studio sections"
          className="mt-2.5 grid grid-cols-2 gap-1.5 pb-2.5 @[28rem]:-mb-px @[28rem]:flex @[28rem]:gap-1 @[28rem]:pb-0"
        >
          {MAP_STUDIO_TABS.map((tab) => {
            const selected = activeTab === tab.id
            const tabId = `${tabBaseId}-tab-${tab.id}`
            const panelId = `${tabBaseId}-panel-${tab.id}`
            return (
              <button
                key={tab.id}
                ref={(node) => { tabRefs.current[tab.id] = node }}
                id={tabId}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                className={mergeClassNames(
                  'min-h-9 rounded-lg px-2.5 py-1.5 text-center text-style-label whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent @[28rem]:min-h-10 @[28rem]:shrink-0 @[28rem]:rounded-none @[28rem]:border-b-2 @[28rem]:bg-transparent @[28rem]:py-2 @[28rem]:inset-ring-0',
                  selected
                    ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35 @[28rem]:border-study-accent @[28rem]:bg-transparent @[28rem]:text-study-ink'
                    : 'bg-study-elevated text-study-muted inset-ring inset-ring-study-ink/8 hover:text-study-ink @[28rem]:border-transparent @[28rem]:bg-transparent',
                )}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      </header>

      {/* Scrollable active tab body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {activeTab === 'overview' ? (
          <div
            id={`${tabBaseId}-panel-overview`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-overview`}
            className="grid gap-4"
          >
            <MapStyleSelector
              basemaps={basemaps}
              activeBasemapId={activeBasemapId}
              onSelectBasemap={onSelectBasemap}
            />
            {isBuiltInEarthGlobe ? (
              <SemanticOverviewGrid
                surfaceManifest={surfaceManifest}
                basemaps={basemaps}
                activeBasemapId={activeBasemapId}
                visibility={visibility}
                opacity={opacity}
                snapshotLabels={snapshotLabels}
                sceneCounts={sceneCounts}
                settlementPackAvailability={settlementPackAvailability}
                environmentInstalled={environmentInstalled}
                landmarksPackInstalled={landmarksPackInstalled}
                onToggleLayer={onToggleLayer}
                onOpenLibrary={onOpenLibrary}
                bookPlaces={bookPlaces}
                includeUndatedPlaces={includeUndatedPlaces}
                onIncludeUndatedPlacesChange={onIncludeUndatedPlacesChange}
                traceColor={traceColor}
                todayBorders={todayBorders}
                landscapeLens={landscapeLens}
                liveDetail={liveDetail}
              />
            ) : (
              <CustomSurfaceOverviewGrid
                surfaceManifest={surfaceManifest}
                slotVisibility={customSlotVisibility}
                slotCounts={customSlotCounts}
                onToggleSlot={(slotId, visible, worldLayerId) => {
                  onToggleCustomSlot?.(slotId, visible)
                  if (worldLayerId) onToggleLayer(worldLayerId, visible)
                }}
              />
            )}
          </div>
        ) : null}

        {activeTab === 'base-relief' ? (
          <div
            id={`${tabBaseId}-panel-base-relief`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-base-relief`}
            className="grid gap-5"
          >
            {surfaceSupportsSlot(surfaceManifest, 'imagery') || surfaceSupportsSlot(surfaceManifest, 'relief') ? (
              <FoundationAndReliefSection
                sources={background.sources}
                selection={background.selection}
                layerOpacity={background.layerOpacity}
                loading={background.loading}
                problem={background.problem}
                packBusy={background.packBusy}
                sourceProblems={background.sourceProblems}
                showImagery={surfaceSupportsSlot(surfaceManifest, 'imagery')}
                showRelief={surfaceSupportsSlot(surfaceManifest, 'relief')}
                onSelectionChange={background.onSelectionChange}
                onDismissSourceProblem={background.onDismissSourceProblem}
                onLayerOpacityChange={background.onLayerOpacityChange}
                onSaveArea={background.onSaveArea}
                onRetry={background.onRetry}
                onOpenLibrary={onOpenLibrary}
              />
            ) : null}

            {surfaceHasAnyCraft(surfaceManifest) ? (
              <div className={mergeClassNames('grid gap-3', (surfaceSupportsSlot(surfaceManifest, 'imagery') || surfaceSupportsSlot(surfaceManifest, 'relief')) && 'border-t panel-divider pt-4')}>
                <AtlasCraftSection
                  craftCapabilities={surfaceManifest.craftCapabilities}
                  settings={craftSettings}
                  onPhotoBackground={craftOnPhotoBackground}
                  onToggle={handleCraftToggle}
                />
                {surfaceSupportsSlot(surfaceManifest, 'craft') ? <MapArtRows mapArt={mapArt} /> : null}
              </div>
            ) : null}

            {!surfaceSupportsSlot(surfaceManifest, 'imagery')
              && !surfaceSupportsSlot(surfaceManifest, 'relief')
              && !surfaceHasAnyCraft(surfaceManifest) ? (
              <p className="rounded-lg bg-study-surface p-3 text-style-meta text-pretty inset-ring inset-ring-study-ink/8">
                This map surface uses a fixed base with no separate relief, satellite imagery, or engraving overlays.
              </p>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'mix-compare' ? (
          <div
            id={`${tabBaseId}-panel-mix-compare`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-mix-compare`}
            className="grid gap-5"
          >
            <LayerMixerSection
              surfaceManifest={surfaceManifest}
              visibility={visibility}
              opacity={opacity}
              blends={blends}
              environmentInstalled={environmentInstalled}
              settlementPackAvailability={settlementPackAvailability}
              onToggleLayer={onToggleLayer}
              onLayerOpacityChange={onLayerOpacityChange}
              onLayerBlendChange={onLayerBlendChange}
            />
            <div className="border-t panel-divider pt-4">
              {surfaceSupportsSlot(surfaceManifest, 'imagery') ? (
                <MapCompareSection
                  sources={background.sources}
                  selection={background.selection}
                  sourceProblems={background.sourceProblems}
                  onSelectionChange={background.onSelectionChange}
                  onDismissSourceProblem={background.onDismissSourceProblem}
                />
              ) : (
                <p className="rounded-lg bg-study-surface p-3 text-style-meta text-pretty inset-ring inset-ring-study-ink/8">
                  Split and crossfade compare is available on surfaces with secondary map layers.
                </p>
              )}
            </div>
          </div>
        ) : null}

        {activeTab === 'sources-offline' ? (
          <div
            id={`${tabBaseId}-panel-sources-offline`}
            role="tabpanel"
            aria-labelledby={`${tabBaseId}-tab-sources-offline`}
            className="grid gap-5"
          >
            <SourcesAndOfflineTab
              surfaceManifest={surfaceManifest}
              resourceMap={resourceMap}
              settlementPackAvailability={settlementPackAvailability}
              environmentInstalled={environmentInstalled}
              onlineMapTilesAllowed={onlineMapTilesAllowed}
              liveDetail={liveDetail}
              background={background}
              sourceLines={sourceLines}
              snapshotLabels={snapshotLabels}
              credits={credits}
              onOpenLibrary={onOpenLibrary}
              onOpenSettings={onOpenSettings}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

// Declarative Overview grid for non-Earth custom world surfaces: renders strictly the
// semantic layer slots declared by the active surface manifest, omitting Earth-only controls.
function CustomSurfaceOverviewGrid({
  onToggleSlot,
  slotCounts,
  slotVisibility,
  surfaceManifest,
}: {
  surfaceManifest: SurfaceManifest
  slotVisibility?: Readonly<Record<string, boolean>>
  slotCounts?: Readonly<Record<string, number>>
  onToggleSlot: (slotId: string, visible: boolean, worldLayerId?: WorldLayerId) => void
}) {
  const overviewSlots = resolveOverviewSlots(surfaceManifest)
  if (overviewSlots.length === 0) {
    return (
      <p className="rounded-lg bg-study-surface p-3 text-style-meta text-pretty inset-ring inset-ring-study-ink/8">
        This surface has no toggleable overlay layers.
      </p>
    )
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-style-label">On {surfaceManifest.title}</legend>
      <div className="grid grid-cols-1 gap-2.5 @[30rem]:grid-cols-2">
        {overviewSlots.map((slot) => {
          const checked = slotVisibility?.[slot.slotId] !== false
          const count = slotCounts?.[slot.slotId]
          const mappedWorldLayerId = slot.worldLayerIds?.[0]
          return (
            <div
              key={slot.slotId}
              data-semantic-slot={slot.slotId}
              className={mergeClassNames(
                'grid content-start gap-2 rounded-lg p-3 transition-colors duration-150 motion-reduce:transition-none',
                checked
                  ? 'bg-study-surface inset-ring inset-ring-study-ink/14 shadow-[0_1px_2px_rgb(42_33_24/.08)]'
                  : 'bg-study-elevated/45 inset-ring inset-ring-study-ink/8',
              )}
            >
              <Toggle
                className="items-center gap-2"
                icon={<CategoryIcon name={slot.icon} aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-study-muted" />}
                checked={checked}
                onChange={(next) => onToggleSlot(slot.slotId, next, mappedWorldLayerId)}
                label={slot.label}
                name={`custom-slot-${slot.slotId}`}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <TimeBadge behavior={slot.timeBehavior} />
                {typeof count === 'number' && Number.isFinite(count) ? (
                  <Chip>{count.toLocaleString('en-US')}</Chip>
                ) : null}
              </div>
              {slot.description ? (
                <p className="text-style-meta text-pretty">{slot.description}</p>
              ) : null}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}

// Optional World / Surface switcher pill — rendered ONLY when multiple worlds or surfaces exist.
function WorldSurfaceSwitcher({
  activeManifest,
  availableSurfaces,
  availableWorlds,
  onSelectSurface,
  onSelectWorld,
}: {
  activeManifest: SurfaceManifest
  availableWorlds: readonly WorldSummary[]
  availableSurfaces: readonly SurfaceSummary[]
  onSelectWorld?: (worldId: string) => void
  onSelectSurface?: (surfaceId: string) => void
}) {
  const flatSurfaces = availableSurfaces.length > 0
    ? availableSurfaces
    : availableWorlds.flatMap((world) => world.surfaces)

  if (availableWorlds.length > 1 && onSelectWorld) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="inline-flex items-center gap-1.5 rounded-full bg-study-elevated px-2.5 py-1 text-style-meta font-medium text-study-ink inset-ring inset-ring-study-ink/10">
          <CategoryIcon name="globe" className="size-3.5 shrink-0 text-study-muted" />
          <span className="sr-only">World</span>
          <select
            aria-label="World"
            value={activeManifest.worldId}
            onChange={(event) => onSelectWorld(event.target.value)}
            className="bg-transparent text-study-ink focus:outline-none"
          >
            {availableWorlds.map((world) => (
              <option key={world.worldId} value={world.worldId}>{world.title}</option>
            ))}
          </select>
        </label>
        {flatSurfaces.length > 1 && onSelectSurface ? (
          <label className="inline-flex items-center gap-1.5 rounded-full bg-study-elevated px-2.5 py-1 text-style-meta font-medium text-study-ink inset-ring inset-ring-study-ink/10">
            <CategoryIcon name="layers" className="size-3.5 shrink-0 text-study-muted" />
            <span className="sr-only">Surface</span>
            <select
              aria-label="Surface"
              value={activeManifest.surfaceId}
              onChange={(event) => onSelectSurface(event.target.value)}
              className="bg-transparent text-study-ink focus:outline-none"
            >
              {flatSurfaces.map((surface) => (
                <option key={surface.surfaceId} value={surface.surfaceId}>{surface.title}</option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    )
  }

  return (
    <label className="inline-flex items-center gap-1.5 rounded-full bg-study-elevated px-2.5 py-1 text-style-meta font-medium text-study-ink inset-ring inset-ring-study-ink/10">
      <CategoryIcon name="globe" className="size-3.5 shrink-0 text-study-muted" />
      <span className="sr-only">Map surface</span>
      <select
        aria-label="Map surface"
        value={activeManifest.surfaceId}
        onChange={(event) => onSelectSurface?.(event.target.value)}
        className="bg-transparent text-study-ink focus:outline-none"
      >
        {flatSurfaces.map((surface) => (
          <option key={surface.surfaceId} value={surface.surfaceId}>{surface.title}</option>
        ))}
      </select>
    </label>
  )
}

// Compact single-row mixer table for Tab 3 (Mix & compare).
function LayerMixerSection({
  blends,
  environmentInstalled,
  onLayerBlendChange,
  onLayerOpacityChange,
  onToggleLayer,
  opacity,
  settlementPackAvailability,
  surfaceManifest,
  visibility,
}: {
  surfaceManifest: SurfaceManifest
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>
  opacity: Readonly<Partial<Record<WorldLayerId, number>>>
  blends: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>
  environmentInstalled: boolean
  settlementPackAvailability: SettlementPackAvailability | null
  onToggleLayer: (layerId: WorldLayerId, visible: boolean) => void
  onLayerOpacityChange: (layerId: WorldLayerId, opacity: number) => void
  onLayerBlendChange: (layerId: WorldLayerId, blend: LayerBlendMode) => void
}) {
  const mixerLayerIds = resolveMixerWorldLayers(surfaceManifest).filter((layerId) => {
    if (layerId === 'landuse' || layerId === 'biomes' || layerId === 'periodlanduse') return false
    if (layerId === 'settlements' && settlementPackAvailability !== null && settlementPackAvailability !== 'installed') return false
    return true
  })

  const activeLayers = mixerLayerIds.filter((layerId) => isWorldLayerVisible(layerId, visibility))
  const inactiveLayers = mixerLayerIds.filter((layerId) => !isWorldLayerVisible(layerId, visibility))

  return (
    <section aria-label="Layer strength and blend" className="grid gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-style-label">Layer mixer</h3>
        <span className="text-style-meta tabular-nums">{activeLayers.length} active</span>
      </div>
      {activeLayers.length === 0 ? (
        <p className="rounded-lg bg-study-surface p-3 text-style-meta text-pretty inset-ring inset-ring-study-ink/8">
          No adjustable layers are switched on right now. Enable a layer in Overview or open Inactive layers below.
        </p>
      ) : (
        <ul aria-label="Active layer mixer rows" className="grid gap-2">
          {activeLayers.map((layerId) => (
            <MixerRow
              key={layerId}
              layerId={layerId}
              strength={opacity[layerId] ?? 1}
              blend={blends[layerId] ?? 'tint'}
              onStrengthChange={(value) => onLayerOpacityChange(layerId, value)}
              onBlendChange={(blend) => onLayerBlendChange(layerId, blend)}
            />
          ))}
        </ul>
      )}

      {inactiveLayers.length > 0 ? (
        <Disclosure heading="Inactive layers" count={inactiveLayers.length} className="-mx-4 border-t panel-divider">
          <div className="grid gap-2">
            {inactiveLayers.map((layerId) => (
              <div key={layerId} className="grid gap-2 rounded-lg bg-study-elevated/45 p-2.5 inset-ring inset-ring-study-ink/8">
                <LayerCheck
                  icon={ATLAS_LAYER_ICONS[layerId]}
                  label={WORLD_LAYER_LABELS[layerId]}
                  checked={false}
                  onChange={(on) => onToggleLayer(layerId, on)}
                  secondary="Turn on to draw on the map."
                />
                <div className="grid gap-2 pl-7 @[30rem]:grid-cols-[1fr_auto] @[30rem]:items-center">
                  <Slider
                    label={`${WORLD_LAYER_LABELS[layerId]} strength`}
                    value={opacity[layerId] ?? 1}
                    onChange={(value) => onLayerOpacityChange(layerId, value)}
                  />
                  <SegmentedControl
                    label={`${WORLD_LAYER_LABELS[layerId]} blend`}
                    value={blends[layerId] ?? 'tint'}
                    onChange={(blend) => onLayerBlendChange(layerId, blend)}
                    options={LAYER_BLEND_MODES.map((mode) => ({ value: mode.id, label: mode.label }))}
                  />
                </div>
              </div>
            ))}
          </div>
        </Disclosure>
      ) : null}
    </section>
  )
}

function MixerRow({ blend, layerId, onBlendChange, onStrengthChange, strength }: {
  blend: LayerBlendMode
  layerId: WorldLayerId
  onBlendChange: (blend: LayerBlendMode) => void
  onStrengthChange: (value: number) => void
  strength: number
}) {
  const label = WORLD_LAYER_LABELS[layerId]
  const labelsHidden = isLayerWashLabelHidden(strength)
  const mark = layerId === 'settlements'
    ? <MapMarkSymbol mark="capital" size={15} scale={1.2} />
    : layerId === 'landmarks'
      ? <MapMarkSymbol mark="dig" size={15} scale={1.7} />
      : <CategoryIcon name={ATLAS_LAYER_ICONS[layerId]} className="size-4 shrink-0 text-study-muted" />

  return (
    <li
      data-mixer-layer={layerId}
      className="grid gap-2 rounded-lg bg-study-surface px-3 py-2.5 inset-ring inset-ring-study-ink/10 @[30rem]:grid-cols-[minmax(10.5rem,1.2fr)_minmax(6.75rem,0.9fr)_auto] @[30rem]:items-center"
    >
      <div className="min-w-0">
        <span className="flex items-center gap-2 text-style-body font-medium text-study-ink">
          {mark}
          <span className="truncate">{label}</span>
        </span>
        {labelsHidden ? (
          <span className="block text-style-meta">Labels step off at 5% or below</span>
        ) : null}
      </div>
      <Slider
        label={`${label} strength`}
        value={strength}
        onChange={onStrengthChange}
      />
      <SegmentedControl
        label={`${label} blend`}
        value={blend}
        onChange={onBlendChange}
        className="[&_button]:px-2"
        options={LAYER_BLEND_MODES.map((mode) => ({ value: mode.id, label: mode.label }))}
      />
    </li>
  )
}

// Tab 4 (Sources & offline): installed packs, Compact vs Default offline tiers, online tile
// status, saved offline background areas, and scholarly citations disclosure.
function SourcesAndOfflineTab({
  background,
  credits,
  environmentInstalled,
  liveDetail,
  onOpenLibrary,
  onOpenSettings,
  onlineMapTilesAllowed,
  resourceMap,
  settlementPackAvailability,
  snapshotLabels,
  sourceLines,
  surfaceManifest,
}: {
  surfaceManifest: SurfaceManifest
  resourceMap: ReadonlyMap<string, ResourceEntry>
  settlementPackAvailability: SettlementPackAvailability | null
  environmentInstalled: boolean
  onlineMapTilesAllowed: boolean
  liveDetail: WorldLayerControlsProperties['liveDetail']
  background: MapStudioBackgroundProps
  sourceLines: Readonly<Record<WorldLayerId, string>>
  snapshotLabels: Readonly<Partial<Record<WorldLayerId, string | null>>>
  credits?: MapStudioCredits
  onOpenLibrary: (item: string) => void
  onOpenSettings?: () => void
}) {
  const terrainSource = background.sources.find((source) => source.category === 'terrain') ?? null
  const terrainDefaultEntry = resourceMap.get('world-terrain-relief')
  const terrainCompactEntry = resourceMap.get('world-terrain-relief-low')
  const ohmFullEntry = resourceMap.get('ohm-offline')
  const ohmBordersEntry = resourceMap.get('ohm-boundaries')
  const landmarksEntry = resourceMap.get('world-landmarks')

  const terrainTierStatus = terrainSource?.offlinePack?.installed
    ? terrainSource.offlinePack.tier === 'low'
      ? `Compact (z0–z${terrainSource.offlinePack.maxZoom})`
      : `Default (z0–z${terrainSource.offlinePack.maxZoom})`
    : isResourceInstalled(terrainDefaultEntry)
      ? 'Default (z0–z6)'
      : isResourceInstalled(terrainCompactEntry)
        ? 'Compact (z0–z5)'
        : 'Not installed'

  const ohmOfflineStatus = liveDetail.mode === 'offline' || isResourceInstalled(ohmFullEntry)
    ? `Full offline (z0–z${liveDetail.offlinePackMaxZoom ?? 9})`
    : liveDetail.boundariesInstalled || isResourceInstalled(ohmBordersEntry)
      ? 'Compact borders installed'
      : 'Online only'

  const packRows: {
    id: string
    title: string
    detail: string
    status: string
    installed: boolean
    libraryItem: string
    actionLabel: string
    secondaryAction?: { label: string; libraryItem: string }
  }[] = surfaceManifest.worldId === 'earth' && surfaceManifest.surfaceId === 'earth-globe' ? [
    {
      id: 'world-history-atlas',
      title: 'World history atlas',
      detail: 'Realms, coastlines, rivers, and archaeological finds.',
      status: 'Installed',
      installed: true,
      libraryItem: 'world-history-atlas',
      actionLabel: 'Details',
    },
    {
      id: 'world-settlements',
      title: 'Cities through time',
      detail: 'Year-aware cities, capitals, period names, and population series.',
      status: settlementPackAvailability === 'installed' ? 'Installed' : settlementPackAvailability === 'unavailable' ? 'Unavailable' : 'Not installed',
      installed: settlementPackAvailability === 'installed',
      libraryItem: 'world-settlements',
      actionLabel: settlementPackAvailability === 'installed' ? 'Manage' : 'Open in Library',
    },
    {
      id: 'world-landmarks',
      title: 'Worldwide landmark places',
      detail: '570 temples, monuments, ancient sites, and heritage landmarks.',
      status: landmarksEntry ? (isResourceInstalled(landmarksEntry) ? 'Installed' : 'Not installed') : 'Optional pack',
      installed: isResourceInstalled(landmarksEntry),
      libraryItem: 'world-landmarks',
      actionLabel: isResourceInstalled(landmarksEntry) ? 'Manage' : 'Open in Library',
    },
    {
      id: 'world-terrain-relief',
      title: 'Terrain relief (Mapterhorn)',
      detail: 'Compare Compact (~82 MB, z0–z5) or Default (~278 MB, z0–z6) offline shading.',
      status: terrainTierStatus,
      installed: terrainTierStatus !== 'Not installed',
      libraryItem: 'world-terrain-relief',
      actionLabel: 'Default tier',
      secondaryAction: { label: 'Compact tier', libraryItem: 'world-terrain-relief-low' },
    },
    {
      id: 'ohm-offline',
      title: 'OpenHistoricalMap offline',
      detail: 'Dated borders (Compact Tier 1) or full historical roads and towns (Default Tier 2, z0–z9).',
      status: ohmOfflineStatus,
      installed: ohmOfflineStatus !== 'Online only',
      libraryItem: 'ohm-offline',
      actionLabel: 'Full tier',
      secondaryAction: { label: 'Compact borders', libraryItem: 'ohm-boundaries' },
    },
  ] : [
    {
      id: surfaceManifest.surfaceId,
      title: surfaceManifest.title,
      detail: surfaceManifest.subtitle ?? 'Installed custom surface pack.',
      status: 'Active surface',
      installed: true,
      libraryItem: surfaceManifest.worldId,
      actionLabel: 'Open in Library',
    },
  ]

  const citationCount = (credits?.physicalMapCredit ? 1 : 0)
    + (credits?.sceneCredits.length ?? 0)
    + (credits?.mapArtCredits.length ?? 0)
    + (credits?.decorationCredits.length ?? 0)
    + (credits?.backgroundSources.length ?? 0)
    + Object.keys(sourceLines).length

  const linkClass = 'rounded-sm text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'

  return (
    <div className="grid gap-5">
      {/* Active packs & offline tiers */}
      <section aria-labelledby="studio-active-packs" className="grid gap-2">
        <h3 id="studio-active-packs" className="text-style-label">Packs powering {surfaceManifest.title}</h3>
        <ul className="grid gap-2">
          {packRows.map((pack) => {
            const secondaryAction = pack.secondaryAction
            return (
              <li key={pack.id} className="grid gap-1.5 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/8">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-style-body font-medium text-study-ink">{pack.title}</p>
                    <p className="text-style-meta text-pretty">{pack.detail}</p>
                  </div>
                  <Chip active={pack.installed}>{pack.status}</Chip>
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenLibrary(pack.libraryItem)}
                    className="rounded-sm text-style-meta font-medium text-study-accent-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                  >
                    {pack.actionLabel}
                  </button>
                  {secondaryAction ? (
                    <button
                      type="button"
                      onClick={() => onOpenLibrary(secondaryAction.libraryItem)}
                      className="rounded-sm text-style-meta text-study-text underline underline-offset-2 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
                    >
                      {secondaryAction.label}
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {/* Online map tiles policy */}
      <section aria-labelledby="studio-online-tiles" className="grid gap-2 border-t panel-divider pt-4">
        <h3 id="studio-online-tiles" className="text-style-label">Online map tiles</h3>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/8">
          <div className="grid min-w-0 gap-0.5">
            <span className="flex items-center gap-2 text-style-body font-medium text-study-ink">
              <CategoryIcon name="radio-tower" className="size-4 shrink-0 text-study-muted" />
              {onlineMapTilesAllowed ? 'Online map tiles allowed' : 'Offline only'}
            </span>
            <p className="text-style-meta text-pretty">
              {onlineMapTilesAllowed
                ? 'Installed local packs load first; closer elevation zooms and optional live overlays may fetch tiles online.'
                : 'Map stays strictly local using installed packs and cached tiles.'}
            </p>
          </div>
          {onOpenSettings ? (
            <Button size="compact" tone="secondary" onClick={onOpenSettings}>
              Network settings
            </Button>
          ) : null}
        </div>
      </section>

      {/* Saved offline areas */}
      <div className="border-t panel-divider pt-4">
        <SavedOfflineAreasSection
          packs={background.packs}
          packBusy={background.packBusy}
          packProblem={background.packProblem}
          onPackAction={background.onPackAction}
        />
      </div>

      {/* Scholarly citations & licenses disclosure */}
      <Disclosure
        heading="Sources & citations"
        count={citationCount}
        className="-mx-4 border-t panel-divider"
      >
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <h4 className="text-style-label">Layer sources</h4>
            {(Object.keys(sourceLines) as WorldLayerId[]).map((layerId) => (
              <p key={layerId} className="text-style-meta text-pretty">
                <span className="font-medium text-study-ink">{WORLD_LAYER_LABELS[layerId]}:</span>{' '}
                {sourceLines[layerId]}
                {snapshotLabels[layerId] ? ` Drawn from the map of ${snapshotLabels[layerId]}.` : ''}
              </p>
            ))}
          </div>

          {credits ? (
            <div className="grid gap-2 border-t panel-divider pt-3">
              <h4 className="text-style-label">Credits and licenses</h4>
              {credits.physicalMapCredit ? (
                <CreditItem credit={credits.physicalMapCredit} linkClass={linkClass} />
              ) : null}
              {credits.sceneCredits.map((credit) => (
                <CreditItem key={credit.id} credit={credit} linkClass={linkClass} />
              ))}
              {credits.mapArtCredits.map((credit) => (
                <CreditItem key={`map-art:${credit.id}`} credit={credit} linkClass={linkClass} />
              ))}
              {credits.decorationCredits.map((source) => (
                <p key={`decor:${source.id}`} className="text-style-meta text-pretty">
                  Ships and compass roses:{' '}
                  {source.url ? (
                    <SourcePreviewLink href={source.url} title={source.name} description={source.rights} className={linkClass}>
                      {source.name}
                    </SourcePreviewLink>
                  ) : source.name}{' '}
                  {source.licenseUrl ? (
                    <SourcePreviewLink href={source.licenseUrl} title={source.rights} description={source.name} className={linkClass}>
                      {source.rights}
                    </SourcePreviewLink>
                  ) : source.rights}
                </p>
              ))}
              {credits.backgroundSources.map((source) => (
                <div key={source.id} className="grid gap-0.5 text-style-meta text-pretty">
                  <span>{source.attribution}</span>
                  <SourceLinks source={source} />
                </div>
              ))}
              {credits.liveAttribution ? (
                <p className="text-style-meta text-pretty">{credits.liveAttribution}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </Disclosure>
    </div>
  )
}

function CreditItem({ credit, linkClass }: { credit: AtlasCredit; linkClass: string }) {
  return (
    <p className="text-style-meta text-pretty">
      {credit.attribution}{' '}
      {credit.url ? (
        <SourcePreviewLink href={credit.url} title={credit.label || credit.attribution} description={credit.attribution} className={linkClass}>
          Source
        </SourcePreviewLink>
      ) : 'Source'}{' '}
      {credit.licenseUrl ? (
        <SourcePreviewLink href={credit.licenseUrl} title={credit.license} description={credit.attribution} className={linkClass}>
          {credit.license}
        </SourcePreviewLink>
      ) : credit.license}
    </p>
  )
}
