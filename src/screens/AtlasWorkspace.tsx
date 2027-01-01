import { ArrowUpIcon, Bars3BottomLeftIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, GlobeAltIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { AtlasPlaceCard, LiveFeatureCard } from '../components/atlas'
import { BOOK_PLACES_LAYER_ID, OHM_LAYER_ID, type LayerVisibility } from '../components/atlas/layer-registry'
import type { OhmFeature } from '../components/atlas/mvt'
import { displayPlaceName } from '../components/atlas/place-display'
import { AtlasDetailsSlot } from '../components/atlas/world/AtlasDetailsSlot'
import { bordersWindow, historicalRealmLifespan, realmLifespan, type BordersStep, type MapObjectRecord } from '../components/atlas/world/cards/feature-card-model'
import { DEFAULT_WORLD_BASEMAP_ID, WORLD_BASEMAP_STYLES, worldBasemapStyle } from '../components/atlas/world/basemap-styles'
import { geometryBounds, yearWithinValidity, type GeometryBounds } from '../components/atlas/world/browse'
import { pairedWorldTotals } from '../components/atlas/world/browse-counts'
import { fitCamera } from '../components/atlas/world/frame-camera'
import { KeyCard } from '../components/atlas/world/KeyCard'
import { LayersPopover, type LayersPopoverHandle } from '../components/atlas/world/LayersPopover'
import {
  BUILT_IN_PRESETS,
  DEFAULT_STUDIO_PRESET,
  DEFAULT_WORLD_LAYER_BLENDS,
  DEFAULT_WORLD_LAYER_CHOICES,
  isDefaultStudioState,
  modernBordersAllowed,
  normalizedBlend,
  type LayerBlendMode,
  type LayerPreset,
  type LayerStudioState,
} from '../components/atlas/world/layer-studio'
import { canonicalSelectionGeometryIsCurrent, landscapeLensHasSelectableGround, selectionCanUseListingGeometry, type MapLens } from '../components/atlas/world/map-interactions'
import { MAP_ART_LABEL, MAP_ART_PART_LABELS, REALM_COVERAGE_NOTE, WORLD_LAYERS, isWorldLayerVisible, mapKeyRows, type MapArtPart } from '../components/atlas/world/map-key'
import { NO_DRAWN_MARKS, type DrawnMarks } from '../components/atlas/world/settlement-marks'
import {
  NO_MAP_ART_PARTS,
  migratedMapArtChoices,
  readMapArtChoices,
  shownMapArtParts,
  withMapArtOn,
  withMapArtPart,
  withMapArtShown,
  withMapDecorationsShown,
} from '../components/atlas/world/map-art-layers'
import {
  JOURNEY_DISC_REACH,
  applySourceItemYears,
  approximateInitialCamera,
  deriveJourneyBooks,
  derivePlaceGroups,
  extractBookIdFromAddress,
  filterJourneyByBook,
  filterJourneyByPresence,
  initialJourneyDrawerExpanded,
  journeyArrivalFrame,
  journeyCanSimplify,
  journeyMapData,
  journeyPresenceCounts,
  journeyStopFocus,
  resolveDefaultJourneyGraphMode,
  resolveDefaultJourneyViewMode,
  resolveShowJourneyLines,
  shouldDeferJourneyMapBoot,
  simplifyJourneyGraph,
  visibleJourneyBooks,
  type EnrichedJourneyStop,
  type EnrichedJourneyView,
  type JourneyBookOption,
  type JourneyGraphMode,
  type JourneyPresenceFilter,
  type JourneyViewMode,
} from '../components/atlas/world/journey-map'
import { JourneyPanel, JourneyStopsTable, useJourneyLinesPreference } from '../components/atlas/world/JourneyPanel'
import { isNamedWaterFeatureId, namedWaterFeatureDetail, namedWaterFeaturesFromPhysical, namedWatersInView } from '../components/atlas/world/named-water-detail'
import type { PreviewCover } from '../components/atlas/world/preview-placement'
import { ReignLaunchContext } from '../components/atlas/world/RecordedRulers'
import { ReignInspector } from '../components/atlas/world/ReignInspector'
import {
  ReignLensBar,
  buildReignPins,
  buildReignSnapshotSteps,
  filterSnapshotsForBounds,
  formatReignSnapshotSummary,
  formatStepperYears,
  primaryReignBook,
  reignSnapshotTickYears,
  resolveReignBounds,
  resolveReignInitialYear,
  selectReignSnapshotForYear,
  type ReignConcurrentRealmBadgeItem,
} from '../components/atlas/world/ReignLensBar'
import { MapStudio } from '../components/atlas/world/MapStudio'
import { FOUNDATION_IDS } from '../components/atlas/world/WorldBackgroundControls'
import { WorldFeatureInspector } from '../components/atlas/world/WorldFeatureInspector'
import {
  ATLAS_CRAFT_LABELS,
  ATLAS_CRAFT_SETTING_KEYS,
  DEFAULT_ATLAS_CRAFT_SETTINGS,
  normalizeAtlasCraftSettings,
  type AtlasCraftSettingKey,
  type AtlasCraftSettings,
} from '../components/atlas/world/atlas-craft-overlays'
import type {
  ReignBaselineFeature,
  ReignMapPin,
  WorldMapCamera,
  WorldMapCameraRequest,
  WorldMapControls,
  WorldMapJourneyPreview,
  WorldMapSelectionCandidate,
  WorldMapSelectionContext,
  WorldMapViewportReport,
} from '../components/atlas/world/WorldMap'
import { WorldMapCompare } from '../components/atlas/world/WorldMapCompare'
import { WorldStructuredView, type WorldListTotals } from '../components/atlas/world/WorldStructuredView'
import {
  WorldTimelineBar,
  resolveReignPlayTick,
  type WorldTimelineReignRange,
  type WorldTimelineReignSnapshotStep,
} from '../components/atlas/world/WorldTimelineBar'
import { LABEL_INK_FLOOR } from '../components/atlas/world/world-layer-opacity'
import {
  eraStepForYear,
  formatHistoricalYear,
  formatInstantReadout,
  grainLabel,
  isNavigableTimeGrain,
  isSubYearGrain,
  MINIMUM_WORLD_YEAR,
  maximumWorldYear,
  navigableTimeGrain,
  type NavigableTimeGrain,
} from '../components/atlas/world/year-format'
import { ApplicationShell, ShellBackChip } from '../components/layout/ApplicationShell'
import { SourcePreviewLink } from '../components/knowledge/SourcePreviewLink'
import { useCollapsePreference } from '../components/layout/collapse-preference'
import { holdDockedNote } from '../components/layout/docked-note-slot'
import { usePanelSide } from '../components/layout/panel-side'
import { useRailActivity } from '../components/layout/rail-activity'
import { useShell } from '../components/layout/shell-context'
import { NotePane } from '../components/notes/NotePane'
import { buildJourneyNoteMarkdown, captureOrigin, setCaptureYearContext } from '../components/notes/capture'
import {
  DOCKED_PANEL_MIN_WIDTH_REM,
  resolveAtlasDetailsPresentation,
  shellLayoutFlags,
  useShellLayoutMode,
} from '../components/layout/shell-layout'
import { useScaledMinWidth } from '../components/layout/text-scale'
import { showToast } from '../components/layout/toast-channel'
import { mergeClassNames } from '../components/merge-class-names'
import { EntityObjectPanel } from '../components/objects/EntityObjectPanel'
import { ObjectCardProblem, ObjectCardSkeleton } from '../components/objects/ObjectCard'
import { BackChip, Button, IconButton, SegmentedControl, WelcomeCard } from '../components/primitives'
import { PRESET_SAVED_TOAST_MESSAGE } from '../components/study/creation-toast-copy'
import { EARTH_SURFACE_MANIFEST } from '../domain/surface-manifest'
import type { AtlasViewState } from '../domain/atlas'
import { buildJourney, crossSurfaceTransitionForStop, journeyCountsLabel, journeyEra, journeyReadable, type CrossSurfaceStopTarget, type JourneyNotOnMapEntry, type JourneyPlace, type JourneyReadable } from '../domain/journey'
import {
  buildSurfaceBreadcrumbPath,
  effectiveSurfaceCalendar,
  filterVisibleWorlds,
  formatWorldTick,
  getActiveWorldContext,
  parseWorldTickInput,
  setActiveWorldContext,
  shouldShowWorldSurfaceSwitcher,
  subscribeActiveWorldContext,
  surfaceCoordsToMapCoords,
  surfaceManifestFromInstalledSurface,
  useCustomWorldScene,
  useInstalledWorlds,
  worldSummaryFromInstalled,
  type InstalledWorld,
  type InstalledWorldSurface,
  type WorldCalendar,
  type WorldSurfacePortal,
} from '../resources/worlds-api'
import type { ReignConcurrentRealm, ReignContext, ReignNearestSnapshot, ReignNeighbor, ReignRealmSnapshot } from '../domain/lineage'
import { objectRefFromNoteTarget } from '../domain/object-ref'
import {
  changedBackgroundSourceIds,
  DEFAULT_BACKGROUND_MAP_SELECTION,
  DEFAULT_TERRAIN_OPACITY,
  DEFAULT_TERRAIN_SOURCE_ID,
  durableBackgroundMapSelection,
  shouldAutoCheckLiveLayer,
  type BackgroundMapPack,
  type BackgroundMapSelection,
  type BackgroundMapSource,
} from '../domain/background-maps'
import {
  DEFAULT_WORLD_LAYER_STRENGTHS,
  FEATURED_MOMENTS,
  type AtlasCredit,
  type RealmBorderVersion,
  type SettlementPackAvailability,
  type WorldFeature,
  type WorldFeatureDetail,
  type WorldLayerId,
  type WorldRelatedItem,
} from '../domain/world-atlas'
import { apiUrl } from '../resources/api-url'
import {
  checkLiveLayer,
  fetchAncientPlacesExtent,
  fetchAtlasLayerPresets,
  fetchAtlasPlace,
  fetchAtlasViewState,
  saveAtlasLayerPresets,
  saveAtlasViewState,
  useAtlasStatus,
  useContextPlaces,
  useLiveLayer,
  type AtlasPlace,
} from '../resources/atlas-api'
import { changeBackgroundMapPack, createBackgroundMapPack, useBackgroundMaps } from '../resources/background-maps-api'
import { listCorpora } from '../resources/corpus-api'
import { loadJourneyInput, preferredEditions, type JourneyInput } from '../resources/journey-api'
import { fetchReignContext } from '../resources/lineage-api'
import { announceNotebookChange, createNote, onNotebookChange } from '../resources/notebook-api'
import { parseNoteSourceId } from '../resources/source-references'
import { useResourceLibrary } from '../resources/resource-api'
import {
  deriveAtlasHeroProgress,
  fetchPreferences,
  readCachedStudyPreferences,
  subscribeStudyPreferences,
  type StudyPreferences,
} from '../resources/settings-api'
import { fetchRealmAt, fetchWorldBiomeAt, fetchWorldFeature, fetchWorldSearch, useWorldAtlasMeta, useWorldAtlasStatus, useWorldCounts, useWorldFeature, useWorldScene } from '../resources/world-atlas-api'
import type { WorldMapArtMeta } from '../resources/world-map-art'
import { readSettlementArtMeta, SETTLEMENT_ART_META_URL, type SettlementArtMeta, type SettlementArtSource } from '../resources/world-settlement-art'
import { originOf, serializeAppRoute, serializeSource, withoutOrigin, type AppRoute, type AtlasLayerRequest, type JourneyOrder, type SourceRef } from './app-routes'
import { layerRequestView, requestedWorldLayer, type AncientPlacesView, type LayerRequestView } from './atlas-layer-request'
import {
  ATLAS_CAMERA_VIEW_KEY,
  REGION_FRAME_MAX_ZOOM,
  atlasCameraFrom,
  atlasEntryTitle,
  detailsCover,
  expectedDetailsCover,
  featureSelectionFor,
  frameMaxZoom,
  framePadding,
  openAreaCentre,
  parseAtlasSelection,
  placeSelectionFor,
  type AtlasRouteSelection,
  type MapPadding,
} from './atlas-map-context'
import { companionResourcesToAcquire, formatBytes, formatDownloadAndDiskSize, formatFailureMessage } from './library-shelf'
import { readViewState, writeViewState } from './view-state'
import type { WorkspaceProperties } from './workspace-contract'

// The Atlas: the world map, year-aware from 10,000 BCE to today, filling the screen beside the
// rail. A few controls float over it: Map | List and the way back at the top left; Layers,
// zoom and north at the top right; the one time bar along the bottom with the map key and the
// map credits just above it. Whatever is selected is described in one card floating on the
// right (a bottom sheet on narrow screens), and List shows everything the map draws as tables.
//
// The route is the source of truth for everything a link should restore: the year (`year`,
// `grain`, `offset`), the selection (`sel=`), the List (`view=list`), and an ordered source shown
// on the map as numbered stops (`show=`, with the reader's `order` and the selected `stop`).
// Selecting something pushes a history entry; scrubbing the year replaces the current one. Back
// and Forward hand over a new route, which applies in place, and the camera of each entry comes
// back from that entry's view state. The map's look, its layers and the last camera are also
// kept in the saved atlas view, so a restart opens the atlas the way it was left.
//
// A shown source is never stored: its stops are derived each time (domain/journey.ts) from the
// source's own items and the places the installed books and maps give them. The card then lists
// the stops in order; a stop's Read opens its own passage in Reading with ‹ › through the source,
// and Back returns to the same stop and camera.

const DEFAULT_CAMERA: WorldMapCamera = { longitude: 26, latitude: 22, zoom: 1.35 }
const DEFAULT_ATLAS_LAYER_OPACITY: Readonly<Record<string, number>> = {
  ...DEFAULT_WORLD_LAYER_STRENGTHS,
  [DEFAULT_TERRAIN_SOURCE_ID]: DEFAULT_TERRAIN_OPACITY,
}
// Version 3: the first view shows realms, cities and places (finds and land use start off).
// Version 4: the engraved map art is a layer, off until the reader turns it on.
// Version 5: living-landscapes / Land use overlays retired from Earth defaults.
const ATLAS_VIEW_UI_VERSION = 5
const PLAYBACK_INTERVAL_MS = 900
// Following a realm, how long each border map stays once its card and the map have loaded.
const FOLLOW_LINGER_MS = 1500
const VIEW_SAVE_DELAY_MS = 400
// A layer turned on from the Library's Show on atlas is drawn at least this strongly, so a
// slider the reader once pulled to nothing never makes it look absent.
const REQUESTED_LAYER_MINIMUM_STRENGTH = 0.15
// How long the map waits for the saved view before it opens with the defaults.
const SAVED_VIEW_WAIT_MS = 1500
// The view-state key that remembers, per history entry, which shown sources (and orders) have
// already moved the year once, so Back or a remount never moves it again.
const JOURNEY_YEAR_VIEW_KEY = 'atlas-journey-years'
// Keys persisted alongside other layer visibility toggles inside AtlasViewState.layerVisibility
// so user choices for offline engraved atlas details stick cleanly across reloads.
const ATLAS_CRAFT_STORAGE_KEYS: Readonly<Record<AtlasCraftSettingKey, string>> = {
  waterLines: 'world:atlas-craft:water-lines',
  coastalRipples: 'world:atlas-craft:coastal-ripples',
  decals: 'world:atlas-craft:decals',
  graticule: 'world:atlas-craft:graticule',
}
const ATLAS_CRAFT_STORAGE_KEY_SET: ReadonlySet<string> = new Set(Object.values(ATLAS_CRAFT_STORAGE_KEYS))

function readStoredAtlasCraft(
  visibility: Readonly<Record<string, boolean>> | undefined,
  savedCraft?: Partial<AtlasCraftSettings> | null,
): AtlasCraftSettings {
  const fromVisibility: Partial<AtlasCraftSettings> = {}
  if (visibility) {
    for (const key of ATLAS_CRAFT_SETTING_KEYS) {
      const value = visibility[ATLAS_CRAFT_STORAGE_KEYS[key]]
      if (typeof value === 'boolean') fromVisibility[key] = value
    }
  }
  return normalizeAtlasCraftSettings({ ...fromVisibility, ...(savedCraft ?? undefined) })
}

function serializeAtlasCraftVisibility(settings: AtlasCraftSettings): Record<string, boolean> {
  return Object.fromEntries(
    ATLAS_CRAFT_SETTING_KEYS.map((key) => [ATLAS_CRAFT_STORAGE_KEYS[key], settings[key]]),
  )
}

function selectedBackgroundSourceDate(source: BackgroundMapSource, dates: Readonly<Record<string, string>>): string | undefined {
  const fallback = source.temporal.defaultDate
  const candidate = dates[source.id] ?? fallback
  if (!candidate || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return fallback
  if (source.temporal.startDate && candidate < source.temporal.startDate) return fallback
  if (source.temporal.endDate && candidate > source.temporal.endDate) return fallback
  if (source.temporal.cadence === 'monthly' && !candidate.endsWith('-01')) return fallback
  if (source.temporal.cadence === 'annual' && !candidate.endsWith('-01-01')) return fallback
  return candidate
}

function backgroundSourceAtSelectedDate(source: BackgroundMapSource, dates: Readonly<Record<string, string>>): BackgroundMapSource {
  const date = selectedBackgroundSourceDate(source, dates)
  if (!date) return source
  const separator = source.tileTemplate.includes('?') ? '&' : '?'
  return {
    ...source,
    version: `${source.version}@${date}`,
    tileTemplate: `${source.tileTemplate}${separator}date=${encodeURIComponent(date)}`,
  }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

// Longitudes past ±180 (a camera panned around the globe) are written back inside the range
// the saved view accepts.
function wrappedCamera(camera: WorldMapCamera): WorldMapCamera {
  const longitude = ((((camera.longitude + 180) % 360) + 360) % 360) - 180
  return { ...camera, longitude }
}

function boundsBox(bounds: GeometryBounds): readonly [number, number, number, number] {
  return [bounds.west, bounds.south, bounds.east, bounds.north]
}

function pointBox(longitude: number, latitude: number): readonly [number, number, number, number] {
  return [longitude, latitude, longitude, latitude]
}

// The box a loaded map object covers: its canonical geometry, else its recorded location.
function detailBox(detail: WorldFeatureDetail): readonly [number, number, number, number] | null {
  const fromGeometry = detail.geometry ? geometryBounds(detail.geometry.coordinates) : null
  if (fromGeometry) return boundsBox(fromGeometry)
  const longitude = detail.location?.longitude
  const latitude = detail.location?.latitude
  return typeof longitude === 'number' && typeof latitude === 'number' ? pointBox(longitude, latitude) : null
}

// Where a selected city or notable place stands when its record carries no shape of its own:
// the map rings the selection there even while the place's own layer is switched off or
// leaves it out (Places hidden, an undated place), so a place opened from search or a note
// is always marked.
const LOCATED_SELECTION_PREFIXES = ['landmark:', 'pleiades:', 'settlement:'] as const
function detailPoint(detail: WorldFeatureDetail): WorldFeature['geometry'] | null {
  if (!LOCATED_SELECTION_PREFIXES.some((prefix) => detail.id.startsWith(prefix))) return null
  const longitude = detail.location?.longitude
  const latitude = detail.location?.latitude
  return typeof longitude === 'number' && typeof latitude === 'number' ? { type: 'Point', coordinates: [longitude, latitude] } : null
}

// The box a place from the reader's books covers, and whether its position is only approximate.
function placeBox(place: AtlasPlace): { box: readonly [number, number, number, number]; approximate: boolean } | null {
  const geometry = place.geometry
  if (!geometry) return null
  if (geometry.kind === 'point' || geometry.kind === 'approximate') {
    const coordinates = geometry.coordinates
    if (Array.isArray(coordinates) && typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
      return { box: pointBox(coordinates[0], coordinates[1]), approximate: geometry.kind === 'approximate' }
    }
    return null
  }
  const bounds = geometryBounds(geometry.coordinates)
  return bounds ? { box: boundsBox(bounds), approximate: true } : null
}

function featureValidity(feature: WorldFeature): { startYear: number | null; endYear: number | null } {
  const validity = feature.properties.validity
  const fromValidity = (key: 'startYear' | 'endYear') => (
    validity && typeof validity === 'object' && !Array.isArray(validity) && key in validity && typeof (validity as Record<string, unknown>)[key] === 'number'
      ? (validity as Record<string, number>)[key]
      : null
  )
  return {
    startYear: typeof feature.properties.startYear === 'number' ? feature.properties.startYear : fromValidity('startYear'),
    endYear: typeof feature.properties.endYear === 'number' ? feature.properties.endYear : fromValidity('endYear'),
  }
}

// The place behind a `place:` selection, loaded through the same reference-places path every
// marker uses. Latest wins: a quick change of selection never shows the previous place.
function useAtlasPlace(placeId: string | null): { place: AtlasPlace | null; loading: boolean; missing: boolean; failed: boolean; retry: () => void } {
  const [state, setState] = useState<{ id: string | null; place: AtlasPlace | null; loading: boolean; missing: boolean; failed: boolean }>({ id: null, place: null, loading: false, missing: false, failed: false })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!placeId) {
      setState({ id: null, place: null, loading: false, missing: false, failed: false })
      return
    }
    const controller = new AbortController()
    setState((current) => ({ id: placeId, place: current.id === placeId ? current.place : null, loading: true, missing: false, failed: false }))
    fetchAtlasPlace(placeId, { signal: controller.signal })
      .then((place) => {
        if (!controller.signal.aborted) setState({ id: placeId, place, loading: false, missing: place === null, failed: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ id: placeId, place: null, loading: false, missing: false, failed: true })
      })
    return () => controller.abort()
  }, [placeId, attempt])
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  return { place: state.id === placeId ? state.place : null, loading: state.loading, missing: state.missing, failed: state.failed, retry }
}

interface JourneyInputState {
  key: string | null
  input: JourneyInput | null
  loading: boolean
  error: string | null
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

// The shown source's items with the places and dates found for them. Kept while the reader
// switches its order, and reloaded when a note or folder it comes from changes (a note's links
// are its order). A failure keeps whatever was shown before and says so.
function useJourneyInput(source: SourceRef | undefined): JourneyInputState & { retry: () => void } {
  const key = source ? serializeSource(source) : null
  const sourceReference = useRef(source)
  sourceReference.current = source
  const [state, setState] = useState<JourneyInputState>({ key: null, input: null, loading: false, error: null })
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision((value) => value + 1), [])

  const followsNotes = source?.kind === 'note' || source?.kind === 'folder'
  useEffect(() => {
    if (!followsNotes) return
    return onNotebookChange((change) => {
      if (change === 'notes' || change === 'collections') setRevision((value) => value + 1)
    })
  }, [key, followsNotes])

  useEffect(() => {
    const current = sourceReference.current
    if (!key || !current) {
      setState({ key: null, input: null, loading: false, error: null })
      return
    }
    const controller = new AbortController()
    setState((previous) => ({ key, input: previous.key === key ? previous.input : null, loading: true, error: null }))
    loadJourneyInput(current, { signal: controller.signal })
      .then((input) => {
        if (!controller.signal.aborted) setState({ key, input, loading: false, error: null })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        const problem = error as { status?: unknown; problem?: { code?: unknown } } | null
        const gone = problem?.status === 404 || problem?.problem?.code === 'not-found'
        setState((previous) => ({
          key,
          input: previous.key === key ? previous.input : null,
          loading: false,
          error: gone ? 'This is no longer on this device.' : 'The places could not be found just now.',
        }))
      })
    return () => controller.abort()
  }, [key, revision])

  return state.key === key ? { ...state, retry } : { key, input: null, loading: key !== null, error: null, retry }
}

interface ReignContextState {
  key: string | null
  context: ReignContext | null
  loading: boolean
  error: string | null
}

function useReignContext(personId: string | null, officeId: string | undefined): ReignContextState & { retry: () => void } {
  const key = personId ? `${personId}|${officeId ?? ''}` : null
  const [state, setState] = useState<ReignContextState>({ key: null, context: null, loading: false, error: null })
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    if (!key || !personId) {
      setState({ key: null, context: null, loading: false, error: null })
      return
    }
    const controller = new AbortController()
    setState((previous) => ({ key, context: previous.key === key ? previous.context : null, loading: true, error: null }))
    fetchReignContext(personId, officeId, controller.signal)
      .then((context) => {
        if (!controller.signal.aborted) setState({ key, context, loading: false, error: null })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        const problem = error as { status?: unknown; message?: unknown } | null
        const missing = problem?.status === 404
        setState((previous) => ({
          key,
          context: previous.key === key ? previous.context : null,
          loading: false,
          error: missing ? 'This reign is not in the installed sources.' : 'Reign details could not be loaded just now.',
        }))
      })
    return () => controller.abort()
  }, [key, personId, officeId, revision])

  return state.key === key ? { ...state, retry } : { key, context: null, loading: key !== null, error: null, retry }
}

// Defensive frontend guard for Reign Mode camera framing: if a raw polygon bbox ever spans
// > 70° longitude or > 45° latitude (e.g. an overseas territory or stray MultiPolygon sliver)
// while the ruler's capitals/birth/death pins sit in a tighter region, frame a comfortable
// regional window around those pins instead of wildly flinging the camera across oceans.
const MAX_REIGN_FRAME_LON_SPAN = 70
const MAX_REIGN_FRAME_LAT_SPAN = 45
const TIGHT_PIN_CLUSTER_MAX_LON_SPAN = 45
const TIGHT_PIN_CLUSTER_MAX_LAT_SPAN = 30
const PIN_FALLBACK_MIN_LON_PAD = 7
const PIN_FALLBACK_MIN_LAT_PAD = 5
const PIN_FALLBACK_MAX_LON_PAD = 16
const PIN_FALLBACK_MAX_LAT_PAD = 10

function measurePinCluster(pins: readonly Pick<ReignMapPin, 'longitude' | 'latitude'>[]) {
  let west = Infinity
  let east = -Infinity
  let south = Infinity
  let north = -Infinity
  for (const pin of pins) {
    if (pin.longitude < west) west = pin.longitude
    if (pin.longitude > east) east = pin.longitude
    if (pin.latitude < south) south = pin.latitude
    if (pin.latitude > north) north = pin.latitude
  }
  return { west, south, east, north, lonSpan: east - west, latSpan: north - south }
}

export function sanitizeFrameBounds(
  bbox: readonly [number, number, number, number] | null | undefined,
  reignPins: readonly (Pick<ReignMapPin, 'longitude' | 'latitude'> & { kind?: ReignMapPin['kind'] })[] = [],
): readonly [number, number, number, number] | null {
  if (!bbox || bbox.length !== 4 || !bbox.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return null
  }
  const [rawWest, rawSouth, rawEast, rawNorth] = bbox
  if (rawWest > rawEast || rawSouth > rawNorth) return null
  const lonSpan = rawEast - rawWest
  const latSpan = rawNorth - rawSouth
  if (lonSpan <= MAX_REIGN_FRAME_LON_SPAN && latSpan <= MAX_REIGN_FRAME_LAT_SPAN) {
    return [rawWest, rawSouth, rawEast, rawNorth]
  }
  const validPins = reignPins.filter((pin) => Number.isFinite(pin.longitude) && Number.isFinite(pin.latitude))
  if (validPins.length === 0) return [rawWest, rawSouth, rawEast, rawNorth]
  const allPins = measurePinCluster(validPins)
  let anchor = allPins
  if (allPins.lonSpan > TIGHT_PIN_CLUSTER_MAX_LON_SPAN || allPins.latSpan > TIGHT_PIN_CLUSTER_MAX_LAT_SPAN) {
    const capitals = validPins.filter((pin) => pin.kind === 'capital')
    if (capitals.length === 0) return [rawWest, rawSouth, rawEast, rawNorth]
    const capitalCluster = measurePinCluster(capitals)
    if (capitalCluster.lonSpan > TIGHT_PIN_CLUSTER_MAX_LON_SPAN || capitalCluster.latSpan > TIGHT_PIN_CLUSTER_MAX_LAT_SPAN) {
      return [rawWest, rawSouth, rawEast, rawNorth]
    }
    anchor = capitalCluster
  }
  const lonPad = Math.min(PIN_FALLBACK_MAX_LON_PAD, Math.max(PIN_FALLBACK_MIN_LON_PAD, anchor.lonSpan * 0.5))
  const latPad = Math.min(PIN_FALLBACK_MAX_LAT_PAD, Math.max(PIN_FALLBACK_MIN_LAT_PAD, anchor.latSpan * 0.5))
  const paddedWest = Math.max(-180, anchor.west - lonPad)
  const paddedEast = Math.min(180, anchor.east + lonPad)
  const paddedSouth = Math.max(-85, anchor.south - latPad)
  const paddedNorth = Math.min(85, anchor.north + latPad)
  const clampedWest = Math.max(rawWest, paddedWest)
  const clampedEast = Math.min(rawEast, paddedEast)
  const clampedSouth = Math.max(rawSouth, paddedSouth)
  const clampedNorth = Math.min(rawNorth, paddedNorth)
  if (clampedWest <= clampedEast && clampedSouth <= clampedNorth) {
    return [clampedWest, clampedSouth, clampedEast, clampedNorth]
  }
  return [paddedWest, paddedSouth, paddedEast, paddedNorth]
}

export interface ReignOriginRealm {
  personId: string
  featureId: string
  name: string
  wikidataId: string | null
  startYear: number | null
  endYear: number | null
  bbox: readonly [number, number, number, number] | null
  borderVersions: readonly RealmBorderVersion[]
}

function resolveOriginRealmFeatureForYear(origin: ReignOriginRealm, year: number): string | null {
  if (origin.borderVersions.length > 0) {
    const covering = origin.borderVersions.filter((version) => version.startYear <= year && year <= version.endYear)
    if (covering.length === 0) return null
    const best = covering.reduce((chosen, candidate) => {
      if (candidate.startYear !== chosen.startYear) return candidate.startYear > chosen.startYear ? candidate : chosen
      return (candidate.endYear - candidate.startYear) < (chosen.endYear - chosen.startYear) ? candidate : chosen
    })
    return best.id
  }
  if (origin.startYear !== null && year < origin.startYear) return null
  if (origin.endYear !== null && year > origin.endYear) return null
  return origin.featureId
}

function isOriginRealmCovered(
  origin: ReignOriginRealm,
  primaryFeatureId: string | null,
  primaryRealmWikidataId: string | null,
  primarySnapshots: readonly ReignRealmSnapshot[],
  otherRealms: readonly ReignConcurrentRealm[],
): boolean {
  const originFeatureIds = new Set<string>([origin.featureId, ...origin.borderVersions.map((version) => version.id)])
  if (primaryFeatureId && originFeatureIds.has(primaryFeatureId)) return true
  for (const snapshot of primarySnapshots) {
    if (originFeatureIds.has(snapshot.id)) return true
    if (snapshot.extraIds?.some((extraId) => originFeatureIds.has(extraId))) return true
    if (origin.wikidataId && snapshot.wikidataId && snapshot.wikidataId === origin.wikidataId) return true
  }
  if (origin.wikidataId && primaryRealmWikidataId && origin.wikidataId === primaryRealmWikidataId) return true
  for (const other of otherRealms) {
    if (origin.wikidataId && other.wikidataId && other.wikidataId === origin.wikidataId) return true
    for (const snapshot of other.snapshots) {
      if (originFeatureIds.has(snapshot.id)) return true
      if (snapshot.extraIds?.some((extraId) => originFeatureIds.has(extraId))) return true
      if (origin.wikidataId && snapshot.wikidataId && snapshot.wikidataId === origin.wikidataId) return true
    }
  }
  return false
}

export interface ResolveReignSecondaryFeaturesInput {
  inReignMode: boolean
  primaryFeatureId: string | null
  primaryRealmWikidataId?: string | null
  primarySnapshots?: readonly ReignRealmSnapshot[]
  otherRealms?: readonly ReignConcurrentRealm[]
  originRealm?: ReignOriginRealm | null
  personId?: string | null
  year: number
}

// Resolves all additional territory polygon IDs actively ruled by the monarch at `year`
// (concurrent sovereign realms from `reignContext.otherRealms` plus a preserved origin realm
// when Reign Mode was launched from a realm whose Recorded rulers card listed this person).
export function resolveReignSecondaryFeatureIds(input: ResolveReignSecondaryFeaturesInput): string[] {
  if (!input.inReignMode) return []
  const seen = new Set<string>()
  if (input.primaryFeatureId) seen.add(input.primaryFeatureId)
  const result: string[] = []

  // If the user clicked another feature while staying in Reign Mode, keep the ruler's
  // primary realm highlighted alongside all concurrent realms (plus any split-row sibling polygons).
  const activePrimary = selectReignSnapshotForYear(input.primarySnapshots ?? [], input.year)
  if (activePrimary) {
    if (!seen.has(activePrimary.id)) {
      seen.add(activePrimary.id)
      result.push(activePrimary.id)
    }
    for (const extraId of activePrimary.extraIds ?? []) {
      if (!seen.has(extraId)) {
        seen.add(extraId)
        result.push(extraId)
      }
    }
  }

  for (const other of input.otherRealms ?? []) {
    const officeStart = other.start?.year
    const officeEnd = other.end?.year
    if (typeof officeStart === 'number' && input.year < officeStart) continue
    if (typeof officeEnd === 'number' && input.year > officeEnd) continue
    const active = selectReignSnapshotForYear(other.snapshots, input.year)
    if (!active) continue
    if (!seen.has(active.id)) {
      seen.add(active.id)
      result.push(active.id)
    }
    for (const extraId of active.extraIds ?? []) {
      if (!seen.has(extraId)) {
        seen.add(extraId)
        result.push(extraId)
      }
    }
  }

  const origin = input.originRealm ?? null
  if (
    origin
    && (!input.personId || origin.personId === input.personId)
    && !isOriginRealmCovered(
      origin,
      input.primaryFeatureId,
      input.primaryRealmWikidataId ?? null,
      input.primarySnapshots ?? [],
      input.otherRealms ?? [],
    )
  ) {
    const originFeatureId = resolveOriginRealmFeatureForYear(origin, input.year)
    if (originFeatureId && !seen.has(originFeatureId)) {
      seen.add(originFeatureId)
      result.push(originFeatureId)
    }
  }

  return result
}

export interface ResolveReignPrefetchYearsInput {
  inReignMode: boolean
  currentYear: number
  before?: ReignNeighbor | null
  after?: ReignNeighbor | null
  snapshotSteps?: readonly { year: number }[]
  snapshots?: readonly ReignRealmSnapshot[]
}

// Collects up to 4 unique adjacent reign years (predecessor/successor midpoints and prev/next
// border snapshots, excluding currentYear) for background vector tile prefetching.
export function resolveReignPrefetchYears(input: ResolveReignPrefetchYearsInput): number[] {
  if (!input.inReignMode) return []
  const minYear = MINIMUM_WORLD_YEAR
  const maxYear = maximumWorldYear()
  const clamp = (value: number) => Math.max(minYear, Math.min(maxYear, Math.round(value)))
  const midpoint = (neighbor: ReignNeighbor | null | undefined): number | null => {
    if (!neighbor) return null
    const start = neighbor.start?.year
    const end = neighbor.end?.year
    if (typeof start === 'number' && typeof end === 'number') return clamp((start + end) / 2)
    if (typeof start === 'number') return clamp(start)
    if (typeof end === 'number') return clamp(end)
    return null
  }
  const seen = new Set<number>([input.currentYear])
  const years: number[] = []
  const add = (candidate: number | null | undefined) => {
    if (typeof candidate !== 'number' || !Number.isFinite(candidate) || years.length >= 4) return
    const clamped = clamp(candidate)
    if (seen.has(clamped)) return
    seen.add(clamped)
    years.push(clamped)
  }
  add(midpoint(input.after))
  add(midpoint(input.before))
  const stepYears = input.snapshotSteps && input.snapshotSteps.length > 0
    ? input.snapshotSteps.map((step) => step.year)
    : (input.snapshots ?? []).map((snapshot) => snapshot.startYear)
  if (stepYears.length > 1) {
    const sorted = [...new Set(stepYears)].sort((left, right) => left - right)
    let activeIndex = 0
    for (let index = 0; index < sorted.length; index += 1) {
      if (sorted[index] <= input.currentYear) activeIndex = index
    }
    add(sorted[activeIndex + 1])
    add(sorted[activeIndex - 1])
  }
  add(input.after?.start?.year)
  add(input.before?.end?.year)
  return years
}

// Combines a reign's primary realm bounds with any active concurrent/origin realms into one
// comfortable regional camera frame, while strictly honoring sanitizeFrameBounds so an overseas
// colonial territory never zooms the camera out to the whole planet.
export function combineReignFrameBounds(
  primaryBounds: readonly [number, number, number, number] | null | undefined,
  secondaryBoundsList: readonly (readonly [number, number, number, number] | null | undefined)[] = [],
  reignPins: readonly (Pick<ReignMapPin, 'longitude' | 'latitude'> & { kind?: ReignMapPin['kind'] })[] = [],
): readonly [number, number, number, number] | null {
  const isValidBox = (
    box: readonly [number, number, number, number] | null | undefined,
  ): box is readonly [number, number, number, number] => (
    Boolean(
      box
      && box.length === 4
      && box.every((value) => typeof value === 'number' && Number.isFinite(value))
      && box[0] <= box[2]
      && box[1] <= box[3],
    )
  )
  let current = sanitizeFrameBounds(primaryBounds, reignPins)
  for (const candidate of secondaryBoundsList) {
    if (!isValidBox(candidate)) continue
    if (
      candidate[2] - candidate[0] > MAX_REIGN_FRAME_LON_SPAN
      || candidate[3] - candidate[1] > MAX_REIGN_FRAME_LAT_SPAN
    ) {
      continue
    }
    if (!current) {
      current = [candidate[0], candidate[1], candidate[2], candidate[3]]
      continue
    }
    const unioned: readonly [number, number, number, number] = [
      Math.min(current[0], candidate[0]),
      Math.min(current[1], candidate[1]),
      Math.max(current[2], candidate[2]),
      Math.max(current[3], candidate[3]),
    ]
    if (
      unioned[2] - unioned[0] <= MAX_REIGN_FRAME_LON_SPAN
      && unioned[3] - unioned[1] <= MAX_REIGN_FRAME_LAT_SPAN
    ) {
      current = unioned
    }
  }
  return sanitizeFrameBounds(current, reignPins)
}

// Regional camera fallback when a ruler's reign has no drawn border polygon covering those years
// (e.g. Iry-Hor at 3200 BCE before Egypt's 3000 BCE earliest mapped borders): frames the nearest
// mapped border polygon of that polity family, else the office's regional place bounds, else the
// ruler's own birthplace/deathplace/capital pins padded to a regional view (~zoom 5–6). Never
// leaves the camera stranded at whole-Earth globe zoom 1.
const UNMAPPED_PIN_LON_PAD = 5.5
const UNMAPPED_PIN_LAT_PAD = 3.8

export function fallbackReignCameraBounds(
  realm: Pick<NonNullable<ReignContext['realm']>, 'cameraBounds' | 'nearestSnapshot'> | null | undefined,
  reignPins: readonly (Pick<ReignMapPin, 'longitude' | 'latitude'> & { kind?: ReignMapPin['kind'] })[] = [],
): readonly [number, number, number, number] | null {
  const fromServer = sanitizeFrameBounds(realm?.cameraBounds, reignPins)
  if (fromServer) return fromServer
  const fromNearest = sanitizeFrameBounds(realm?.nearestSnapshot?.bbox, reignPins)
  if (fromNearest) return fromNearest
  const validPins = reignPins.filter((pin) => Number.isFinite(pin.longitude) && Number.isFinite(pin.latitude))
  if (validPins.length === 0) return null
  const allPins = measurePinCluster(validPins)
  let anchor = allPins
  if (allPins.lonSpan > TIGHT_PIN_CLUSTER_MAX_LON_SPAN || allPins.latSpan > TIGHT_PIN_CLUSTER_MAX_LAT_SPAN) {
    const capitals = validPins.filter((pin) => pin.kind === 'capital')
    anchor = capitals.length > 0 ? measurePinCluster(capitals) : measurePinCluster([validPins[0]])
  }
  const lonPad = Math.min(PIN_FALLBACK_MAX_LON_PAD, Math.max(UNMAPPED_PIN_LON_PAD, anchor.lonSpan * 0.45))
  const latPad = Math.min(PIN_FALLBACK_MAX_LAT_PAD, Math.max(UNMAPPED_PIN_LAT_PAD, anchor.latSpan * 0.45))
  return [
    Math.max(-180, anchor.west - lonPad),
    Math.max(-85, anchor.south - latPad),
    Math.min(180, anchor.east + lonPad),
    Math.min(85, anchor.north + latPad),
  ]
}

// Dynamic Row-1 fit decision for the Atlas top bar center group (ReignLensBar, CompactJourneyBar,
// or top status banners): keeps the center pill inline on Row 1 whenever Left + Center + Right +
// gaps fit inside the measured container width, using a small hysteresis band to prevent flicker.
const TOP_BAR_GAP_PX = 16
const TOP_BAR_INLINE_HYSTERESIS_PX = 12

export function topBarCenterFitsInline(
  containerWidth: number,
  leftWidth: number,
  centerWidth: number,
  rightWidth: number,
  currentlyInline: boolean,
): boolean {
  if (
    !Number.isFinite(containerWidth) || containerWidth <= 0
    || !Number.isFinite(leftWidth) || leftWidth < 0
    || !Number.isFinite(centerWidth) || centerWidth < 0
    || !Number.isFinite(rightWidth) || rightWidth < 0
  ) {
    return false
  }
  const required = leftWidth + centerWidth + rightWidth + TOP_BAR_GAP_PX
  const threshold = currentlyInline
    ? containerWidth
    : containerWidth - TOP_BAR_INLINE_HYSTERESIS_PX
  return required <= threshold
}

function measureElementSingleLineWidth(element: HTMLElement): number {
  const style = window.getComputedStyle(element)
  const rectWidth = element.getBoundingClientRect().width
  const scrollWidth = element.scrollWidth
  if (style.flexWrap !== 'wrap' && style.flexWrap !== 'wrap-reverse') {
    return Math.max(rectWidth, scrollWidth)
  }
  const padLeft = Number.parseFloat(style.paddingLeft) || 0
  const padRight = Number.parseFloat(style.paddingRight) || 0
  const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0
  const borderRight = Number.parseFloat(style.borderRightWidth) || 0
  const colGap = Number.parseFloat(style.columnGap) || Number.parseFloat(style.gap) || 0
  let childrenWidth = 0
  let visibleCount = 0
  for (const child of Array.from(element.children)) {
    if (!(child instanceof HTMLElement)) continue
    const childStyle = window.getComputedStyle(child)
    if (childStyle.display === 'none') continue
    const width = Math.max(child.getBoundingClientRect().width, child.scrollWidth)
    if (width <= 0) continue
    childrenWidth += width
    visibleCount += 1
  }
  if (visibleCount === 0) return Math.max(rectWidth, scrollWidth)
  const singleLine = padLeft + padRight + borderLeft + borderRight + childrenWidth + colGap * Math.max(0, visibleCount - 1)
  return Math.max(scrollWidth, singleLine)
}

function measureTopBarCenterWidth(centerElement: HTMLElement): number {
  let maxChildWidth = 0
  for (const child of Array.from(centerElement.children)) {
    if (!(child instanceof HTMLElement)) continue
    maxChildWidth = Math.max(maxChildWidth, measureElementSingleLineWidth(child))
  }
  return maxChildWidth
}

// Pure helper deciding whether scrubbing to `year` in Reign Mode should switch the active
// selected realm polygon to the snapshot covering that year (including multi-polity continuous
// lines such as Norway's Old Kingdom -> Kalmar Union -> Denmark-Norway -> Sweden-Norway -> Kingdom).
// Never overrides a user-clicked realm or place outside the active reign's snapshots.
export function resolveReignScrubSelection(input: {
  inReignMode: boolean
  snapshots: readonly ReignRealmSnapshot[]
  realmName: string | null
  year: number
  currentSelection: AtlasRouteSelection | null
  steppingBorders: boolean
  inspectingFeature?: boolean
}): { selection: string; name: string; snapshot: ReignRealmSnapshot } | null {
  if (!input.inReignMode || input.steppingBorders || input.inspectingFeature || input.snapshots.length === 0) return null
  if (input.currentSelection) {
    if (input.currentSelection.kind !== 'feature' || input.currentSelection.featureKind !== 'realm') {
      return null
    }
    const currentId = input.currentSelection.featureId
    const isOwnSnapshot = input.snapshots.some(
      (snapshot) => snapshot.id === currentId || Boolean(snapshot.extraIds?.includes(currentId)),
    )
    if (!isOwnSnapshot) return null
  }
  const covering = selectReignSnapshotForYear(input.snapshots, input.year)
  if (!covering) return null
  const nextSelection = featureSelectionFor(covering.id)
  if (!nextSelection) return null
  if (input.currentSelection?.kind === 'feature' && input.currentSelection.featureId === covering.id) return null
  return { selection: nextSelection, name: covering.name || input.realmName || '', snapshot: covering }
}

type PlacedCameraRequestInput =
  | Omit<Extract<WorldMapCameraRequest, { kind: 'frame' }>, 'nonce' | 'padding'>
  | Omit<Extract<WorldMapCameraRequest, { kind: 'focus' }>, 'nonce' | 'padding'>
type CameraRequestInput = Omit<Extract<WorldMapCameraRequest, { kind: 'camera' }>, 'nonce'> | PlacedCameraRequestInput

export function AtlasWorkspace({ route, onNavigate }: WorkspaceProperties) {
  const shell = useShell()
  const worldStatusState = useWorldAtlasStatus()
  const statusState = useAtlasStatus()
  const liveLayerState = useLiveLayer()
  const backgroundMapState = useBackgroundMaps()
  const [studyPrefs, setStudyPrefs] = useState<StudyPreferences>(() => readCachedStudyPreferences())
  const [prefsHydrated, setPrefsHydrated] = useState(false)
  useEffect(() => {
    const unsubscribe = subscribeStudyPreferences(setStudyPrefs)
    const controller = new AbortController()
    fetchPreferences({ signal: controller.signal })
      .then(({ preferences: loaded }) => setStudyPrefs(loaded))
      .catch(() => undefined)
      .finally(() => { if (!controller.signal.aborted) setPrefsHydrated(true) })
    return () => {
      unsubscribe()
      controller.abort()
    }
  }, [])
  const onlineMapTilesAllowed = shell.online && !studyPrefs.offlineOnly && studyPrefs.onlineMapTiles
  const previousOnlineAllowed = useRef(onlineMapTilesAllowed)
  useEffect(() => {
    if (previousOnlineAllowed.current === onlineMapTilesAllowed) return
    previousOnlineAllowed.current = onlineMapTilesAllowed
    backgroundMapState.refresh()
  }, [onlineMapTilesAllowed, backgroundMapState.refresh])
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const layoutMode = useShellLayoutMode()
  const shellLayout = shellLayoutFlags(layoutMode)
  // The card docks in-flow beside the map stage on desktop (>= 64rem / 1024px); on tablet
  // portrait and phone landscape it opens as a non-blocking side panel without a scrim; in
  // phone portrait it stays a bottom sheet.
  const wide = useScaledMinWidth(DOCKED_PANEL_MIN_WIDTH_REM)
  const detailsPresentation = resolveAtlasDetailsPresentation(layoutMode, wide)
  // The docked card's side and whether it is minimized: the reader's own choices, kept on
  // this device (the side is the one the whole application shares).
  const [panelSide] = usePanelSide()
  const [panelCollapsed, setPanelCollapsed] = useCollapsePreference('atlas-details-panel')

  const worldInstalled = worldStatusState.status?.installed === true
  const worldReady = worldStatusState.status?.ready === true
  const worldPreparing = worldStatusState.status?.status === 'preparing'
  const environmentInstalled = statusState.status?.environmentLayers === true
  // The status request itself failed and never succeeded this session: the atlas says
  // "could not check", never "not here".
  const worldStatusUnknown = Boolean(worldStatusState.problem) && worldStatusState.status === null

  const [announcement, setAnnouncementState] = useState({ id: 0, text: '' })
  const announce = useCallback((text: string) => setAnnouncementState((current) => ({ id: current.id + 1, text })), [])

  // --- the route ------------------------------------------------------------------------
  const routeReference = useRef(route)
  routeReference.current = route
  const selection = useMemo(() => parseAtlasSelection(route.selection), [route.selection])
  const selectedWorldFeatureId = selection?.kind === 'feature' ? selection.featureId : null
  const selectedPlaceId = selection?.kind === 'place' ? selection.placeId : null
  const listMode = route.atlasMode === 'list'

  // The year comes from the route; before the route names one, from the saved view.
  const [savedTime, setSavedTime] = useState<{ year: number; grain: NavigableTimeGrain; offsetMs: number } | null>(null)
  const clampYear = (candidate: number) => Math.min(maximumWorldYear(), Math.max(MINIMUM_WORLD_YEAR, candidate))
  const routeNamesYear = typeof route.year === 'number'
  const year = clampYear(routeNamesYear ? route.year as number : savedTime?.year ?? maximumWorldYear())
  const timeGrain: NavigableTimeGrain = routeNamesYear ? route.grain ?? 'year' : savedTime?.grain ?? 'year'
  const yearOffsetMs = routeNamesYear ? route.offsetMs ?? 0 : savedTime?.offsetMs ?? 0
  const yearLabelFor = (nextYear: number, grain: NavigableTimeGrain, offsetMs: number) => (
    isSubYearGrain(grain) ? formatInstantReadout(nextYear, grain, offsetMs) : formatHistoricalYear(nextYear)
  )
  const timeState = useRef({ year, grain: timeGrain, offsetMs: yearOffsetMs })
  timeState.current = { year, grain: timeGrain, offsetMs: yearOffsetMs }

  // The name of what is selected, for the history entry's title ("Roman Empire · 48 CE").
  const selectedName = useRef<string | null>(null)
  // The title of the source shown on the map, for the entry's title while nothing is selected
  // ("Rivers of Eden on the map"): Reading's back chip names the map by it.
  const journeyTitle = useRef<string | null>(null)
  // The active reign's human title ("Louis XIII · King of France") for history entries & BackChip.
  const reignTitle = useRef<string | null>(null)
  // Cleared on unmount, so an Undo offered by a toast never reopens the atlas from elsewhere.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // The route this place last reported: when it comes back as the route prop it is our own
  // change, not one from outside (Back/Forward, another place, the rail).
  const reportedRouteKey = useRef<string | null>(null)
  // The camera the map is at now (the last settled one), so a pushed entry can start with it.
  const cameraReference = useRef<WorldMapCamera>(atlasCameraFrom(readViewState(ATLAS_CAMERA_VIEW_KEY)) ?? DEFAULT_CAMERA)

  const navigateAtlas = useCallback((patch: Partial<AppRoute>, mode: 'push' | 'replace') => {
    const current = routeReference.current
    const next: AppRoute = { ...current, ...patch, view: 'atlas' }
    // The name a selection was chosen by (search's "Edo") belongs to that selection in that
    // year; another selection or another year shows what the map itself calls it.
    if (!('selectionName' in patch) && (next.selection !== current.selection || next.year !== current.year)) next.selectionName = undefined
    const grain = next.grain && next.grain !== 'year' ? next.grain : 'year'
    const nextYear = typeof next.year === 'number' ? next.year : timeState.current.year
    const title = next.reign && reignTitle.current
      ? reignTitle.current
      : next.source && !next.selection
        ? journeyTitle.current ?? 'Places on the map'
        : atlasEntryTitle(next.selection ? selectedName.current : null, yearLabelFor(nextYear, grain, next.offsetMs ?? 0))
    reportedRouteKey.current = serializeAppRoute(withoutOrigin(next))
    routeReference.current = next
    // The year a shown source has already moved stays moved in every entry pushed from here.
    const yearsMoved = mode === 'push' ? readViewState<unknown>(JOURNEY_YEAR_VIEW_KEY) : undefined
    onNavigate(next, { mode, title })
    // A pushed entry starts with no view state; it begins where the map is now.
    if (mode === 'push') {
      writeViewState(ATLAS_CAMERA_VIEW_KEY, wrappedCamera(cameraReference.current))
      if (yearsMoved !== undefined) writeViewState(JOURNEY_YEAR_VIEW_KEY, yearsMoved)
    }
    // yearLabelFor is a pure formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNavigate])

  const changeTime = useCallback((nextYear: number, options: { grain?: NavigableTimeGrain; offsetMs?: number; mode: 'push' | 'replace' }) => {
    const grain = options.grain ?? 'year'
    navigateAtlas({
      year: clampYear(nextYear),
      grain: grain === 'year' ? undefined : grain,
      offsetMs: grain === 'year' ? undefined : options.offsetMs,
    }, options.mode)
    // clampYear only reads the fixed year domain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigateAtlas])

  // --- camera ---------------------------------------------------------------------------
  const stageReference = useRef<HTMLDivElement>(null)
  const topControlsReference = useRef<HTMLDivElement>(null)
  const topLeftControlsReference = useRef<HTMLDivElement>(null)
  const topRightControlsReference = useRef<HTMLDivElement>(null)
  const topCenterControlsReference = useRef<HTMLDivElement>(null)
  const [topBarCenterInline, setTopBarCenterInline] = useState(true)
  const topBarCenterInlineReference = useRef(topBarCenterInline)
  topBarCenterInlineReference.current = topBarCenterInline
  const bottomControlsReference = useRef<HTMLDivElement>(null)
  const detailsReference = useRef<HTMLDivElement>(null)
  const layersReference = useRef<LayersPopoverHandle>(null)
  const [initialCamera] = useState<WorldMapCamera>(() => atlasCameraFrom(readViewState(ATLAS_CAMERA_VIEW_KEY)) ?? DEFAULT_CAMERA)
  const cameraFromHistory = useRef(atlasCameraFrom(readViewState(ATLAS_CAMERA_VIEW_KEY)) !== null)
  // The camera the saved view opens the map at, until the map has reported it.
  const openingCamera = useRef<WorldMapCamera | null>(null)
  const [cameraRequest, setCameraRequest] = useState<WorldMapCameraRequest | null>(null)
  const cameraNonce = useRef(0)
  const [viewportReport, setViewportReport] = useState<WorldMapViewportReport | null>(null)
  const [mapControls, setMapControls] = useState<WorldMapControls | null>(null)

  // --- installed worlds & multi-surface state (Earth + installed minnex.study-world/1 packs) ---
  const installedWorldsState = useInstalledWorlds()
  const [worldContext, setWorldContext] = useState(() => getActiveWorldContext())
  useEffect(() => subscribeActiveWorldContext(setWorldContext), [])
  const activeWorld = useMemo<InstalledWorld | null>(() => {
    const list = installedWorldsState.worlds
    if (list.length === 0) return null
    return list.find((world) => world.worldId === worldContext.worldId)
      ?? list.find((world) => world.worldId === 'earth')
      ?? list[0]
  }, [installedWorldsState.worlds, worldContext.worldId])
  const activeSurface = useMemo<InstalledWorldSurface | null>(() => {
    if (!activeWorld) return null
    return activeWorld.surfaces.find((surface) => surface.surfaceId === worldContext.surfaceId)
      ?? activeWorld.surfaces.find((surface) => surface.surfaceId === activeWorld.defaultSurfaceId)
      ?? activeWorld.surfaces[0]
      ?? null
  }, [activeWorld, worldContext.surfaceId])
  const isCustomWorld = Boolean(
    activeWorld
    && activeSurface
    && !(activeWorld.worldId === 'earth' && activeSurface.surfaceId === 'earth-globe'),
  )
  const activeSurfaceKey = activeWorld && activeSurface ? `${activeWorld.worldId}:${activeSurface.surfaceId}` : 'earth:earth-globe'
  const activeSurfaceCalendar = useMemo(
    () => (activeWorld ? effectiveSurfaceCalendar(activeWorld, activeSurface) : null),
    [activeSurface, activeWorld],
  )
  const activeLevelId = useMemo<string | null>(() => {
    if (!activeSurface || activeSurface.levels.length === 0) return null
    if (worldContext.levelId && activeSurface.levels.some((entry) => entry.levelId === worldContext.levelId)) {
      return worldContext.levelId
    }
    return activeSurface.levels.find((entry) => entry.default)?.levelId ?? activeSurface.levels[0].levelId
  }, [activeSurface, worldContext.levelId])

  const [customTicksByWorld, setCustomTicksByWorld] = useState<Readonly<Record<string, number>>>({})
  const [customPlaying, setCustomPlaying] = useState(false)
  const [customSlotOverrides, setCustomSlotOverrides] = useState<Readonly<Record<string, Readonly<Record<string, boolean>>>>>({})
  const [selectedCustomFeature, setSelectedCustomFeature] = useState<{ id: string; properties: Record<string, unknown> } | null>(null)
  const [customSceneRetryNonce, setCustomSceneRetryNonce] = useState(0)

  const activeCustomTick = useMemo(() => {
    if (!activeWorld || !activeSurfaceCalendar || !isCustomWorld) return 0
    const saved = customTicksByWorld[activeSurfaceKey]
    const raw = typeof saved === 'number' && Number.isSafeInteger(saved) ? saved : activeSurfaceCalendar.defaultTick
    return Math.min(activeSurfaceCalendar.maxTick, Math.max(activeSurfaceCalendar.minTick, raw))
  }, [activeSurfaceCalendar, activeSurfaceKey, activeWorld, customTicksByWorld, isCustomWorld])

  const setActiveCustomTick = useCallback((nextTick: number) => {
    if (!activeSurfaceCalendar) return
    const clamped = Math.min(activeSurfaceCalendar.maxTick, Math.max(activeSurfaceCalendar.minTick, Math.round(nextTick)))
    setCustomTicksByWorld((current) => ({ ...current, [activeSurfaceKey]: clamped }))
  }, [activeSurfaceCalendar, activeSurfaceKey])

  useEffect(() => {
    if (!customPlaying || !isCustomWorld || !activeSurfaceCalendar) return
    const cal = activeSurfaceCalendar
    const span = Math.max(1, cal.maxTick - cal.minTick)
    const step = span <= 120 ? 1 : Math.max(1, Math.round(span / 40))
    const timer = window.setInterval(() => {
      setCustomTicksByWorld((current) => {
        const cur = current[activeSurfaceKey] ?? cal.defaultTick
        const next = cur + step
        if (next >= cal.maxTick) {
          setCustomPlaying(false)
          return { ...current, [activeSurfaceKey]: cal.maxTick }
        }
        return { ...current, [activeSurfaceKey]: next }
      })
    }, PLAYBACK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [activeSurfaceCalendar, activeSurfaceKey, customPlaying, isCustomWorld])

  const customSceneState = useCustomWorldScene({
    enabled: isCustomWorld && Boolean(activeSurface),
    worldId: activeWorld?.worldId ?? '',
    surfaceId: activeSurface?.surfaceId ?? '',
    year: activeCustomTick,
    level: activeLevelId,
    retryNonce: customSceneRetryNonce,
  })
  const customScene = isCustomWorld ? customSceneState.scene : null

  const activeCustomSlotVisibility = useMemo<Readonly<Record<string, boolean>>>(() => {
    if (!isCustomWorld || !activeSurface) return {}
    const defaults: Record<string, boolean> = {}
    for (const [slotId, spec] of Object.entries(activeSurface.semanticLayerSlots ?? {})) {
      defaults[slotId] = spec?.defaultVisible !== false
    }
    return { ...defaults, ...(customSlotOverrides[activeSurfaceKey] ?? {}) }
  }, [activeSurface, activeSurfaceKey, customSlotOverrides, isCustomWorld])

  const handleToggleCustomSlot = useCallback((slotId: string, visible: boolean) => {
    setCustomSlotOverrides((current) => ({
      ...current,
      [activeSurfaceKey]: {
        ...(current[activeSurfaceKey] ?? {}),
        [slotId]: visible,
      },
    }))
  }, [activeSurfaceKey])

  const visibleInstalledWorlds = useMemo(
    () => filterVisibleWorlds(installedWorldsState.worlds),
    [installedWorldsState.worlds],
  )
  const availableWorldSummaries = useMemo(
    () => visibleInstalledWorlds.map(worldSummaryFromInstalled),
    [visibleInstalledWorlds],
  )
  const activeWorldSurfaceSummaries = useMemo(
    () => (activeWorld ? worldSummaryFromInstalled(activeWorld).surfaces : []),
    [activeWorld],
  )
  const showWorldSwitcher = shouldShowWorldSurfaceSwitcher(availableWorldSummaries, activeWorldSurfaceSummaries)
  const activeSurfaceManifest = useMemo(
    () => (activeWorld && activeSurface ? surfaceManifestFromInstalledSurface(activeWorld, activeSurface) : EARTH_SURFACE_MANIFEST),
    [activeSurface, activeWorld],
  )
  const surfaceBreadcrumbs = useMemo(
    () => (activeWorld && activeSurface ? buildSurfaceBreadcrumbPath(activeWorld, activeSurface.surfaceId) : []),
    [activeSurface, activeWorld],
  )
  const customSlotCounts = useMemo<Readonly<Record<string, number>> | undefined>(() => {
    if (!customScene) return undefined
    return {
      polities: customScene.counts.polities,
      settlements: customScene.counts.settlements,
      sites: customScene.counts.sites,
      'detail-network': customScene.counts.detailNetwork,
      environment: customScene.counts.environment,
      traces: customScene.counts.traces,
    }
  }, [customScene])
  const surfaceTitleMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const world of installedWorldsState.worlds) {
      for (const surface of world.surfaces) {
        map.set(surface.surfaceId, surface.title)
      }
    }
    return map
  }, [installedWorldsState.worlds])

  const handleSelectWorld = useCallback((nextWorldId: string) => {
    const target = installedWorldsState.worlds.find((candidate) => candidate.worldId === nextWorldId)
    if (!target) return
    setCustomPlaying(false)
    setSelectedCustomFeature(null)
    setActiveWorldContext({ worldId: target.worldId, surfaceId: target.defaultSurfaceId, levelId: null })
  }, [installedWorldsState.worlds])

  const handleSelectSurface = useCallback((nextSurfaceId: string, nextLevelId?: string | null) => {
    if (!activeWorld) return
    const target = activeWorld.surfaces.find((candidate) => candidate.surfaceId === nextSurfaceId)
    if (!target) return
    setSelectedCustomFeature(null)
    const defaultLevel = target.levels.find((entry) => entry.default)?.levelId ?? target.levels[0]?.levelId ?? null
    setActiveWorldContext({
      worldId: activeWorld.worldId,
      surfaceId: target.surfaceId,
      levelId: nextLevelId !== undefined ? nextLevelId : defaultLevel,
    })
  }, [activeWorld])

  const handleSelectLevel = useCallback((nextLevelId: string) => {
    if (!activeWorld || !activeSurface) return
    setSelectedCustomFeature(null)
    setActiveWorldContext({
      worldId: activeWorld.worldId,
      surfaceId: activeSurface.surfaceId,
      levelId: nextLevelId,
    })
  }, [activeSurface, activeWorld])

  const handleSelectPortal = useCallback((portal: WorldSurfacePortal) => {
    if (!activeWorld) return
    const targetSurface = activeWorld.surfaces.find((candidate) => candidate.surfaceId === portal.targetSurfaceId)
    if (!targetSurface) return
    setSelectedCustomFeature(null)
    const targetLevelId = portal.targetLevelId
      ?? targetSurface.levels.find((entry) => entry.default)?.levelId
      ?? targetSurface.levels[0]?.levelId
      ?? null
    setActiveWorldContext({
      worldId: activeWorld.worldId,
      surfaceId: targetSurface.surfaceId,
      levelId: targetLevelId,
    })
    if (portal.targetPosition) {
      const [lng, lat] = surfaceCoordsToMapCoords(portal.targetPosition, targetSurface.spatial)
      const zoom = typeof portal.targetZoom === 'number'
        ? portal.targetZoom
        : (targetSurface.spatial.defaultZoom ?? 2.2)
      cameraNonce.current += 1
      setCameraRequest({
        kind: 'camera',
        camera: { longitude: lng, latitude: lat, zoom },
        animate: false,
        nonce: cameraNonce.current,
      })
    }
  }, [activeWorld])

  // Whether this render shows the details card, for framing before it can be measured.
  const detailsOpenReference = useRef(false)
  const sheetRoomReference = useRef<HTMLDivElement>(null)

  // What the floating controls and any overlaid details card cover, measured when the camera
  // moves: on desktop the docked card sits in-flow beside the stage (so stage width already
  // excludes it and detailsCover reports 0 overlap); in drawer/sheet layouts the card sits
  // inside the stage and padding keeps framed features clear of it.
  const currentPadding = (expectCard: boolean) => {
    const stage = stageReference.current?.getBoundingClientRect()
    const stageSize = { width: stage?.width ?? 1024, height: stage?.height ?? 720 }
    const card = detailsReference.current?.querySelector('aside') ?? detailsReference.current?.firstElementChild ?? null
    const bottomControlsHeight = bottomControlsReference.current?.getBoundingClientRect().height ?? 96
    const measured = stage ? detailsCover(stage, card?.getBoundingClientRect() ?? null) : null
    const expected = !measured && expectCard && detailsOpenReference.current && detailsPresentation !== 'docked'
      ? expectedDetailsCover(detailsPresentation === 'drawer'
        ? { layout: 'beside', side: panelSide, collapsed: false }
        : { layout: 'sheet', sheetRoom: sheetRoomReference.current?.getBoundingClientRect().height ?? stageSize.height / 2, bottomControlsHeight })
      : null
    return framePadding(stageSize, {
      details: measured ?? expected,
      bottomControlsHeight,
      topControlsHeight: topControlsReference.current?.getBoundingClientRect().height ?? 48,
    })
  }

  // Zooming keeps the middle of the open part of the map still, so a stop or place centred
  // there stays in view instead of sliding under the card.
  const zoomCentre = useCallback(() => {
    const stage = stageReference.current?.getBoundingClientRect()
    return stage ? openAreaCentre(stage, currentPadding(false)) : null
    // currentPadding reads refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // What covers the map's edges, for the passage preview: the details card where it is drawn,
  // and the floating controls: the row along the top, and the key and time bar along the bottom.
  // A new function is handed over whenever the card changes size (minimized, opened, the
  // sheet unfolded), since that moves nothing on the map itself.
  const [coverRevision, setCoverRevision] = useState(0)
  const mapCover = useCallback((): PreviewCover | null => {
    const stage = stageReference.current?.getBoundingClientRect()
    if (!stage) return null
    const cardElement = detailsReference.current?.querySelector('aside') ?? detailsReference.current?.firstElementChild ?? null
    const covered = detailsCover(stage, cardElement?.getBoundingClientRect() ?? null)
    const card = {
      top: 0,
      right: covered?.side === 'right' ? covered.size : 0,
      bottom: covered?.side === 'bottom' ? covered.size : 0,
      left: covered?.side === 'left' ? covered.size : 0,
    }
    const topControls = topControlsReference.current?.getBoundingClientRect()
    const bottomControls = bottomControlsReference.current?.getBoundingClientRect()
    return {
      card,
      controls: {
        top: topControls ? Math.max(0, topControls.bottom - stage.top) : 0,
        right: 0,
        bottom: bottomControls ? Math.max(0, stage.bottom - bottomControls.top) : 0,
        left: 0,
      },
    }
    // Reads refs only; coverRevision hands the map a new function when the card resizes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverRevision])

  // `room` keeps that much more of the map clear on each side, for what is drawn around the
  // framed points (a journey's discs and their badges). A frame or focus is placed once the
  // step that asked for it has been drawn, so a card opening in the same step, or a sheet
  // folding to its peek, is on screen and measured; a newer request replaces a waiting one.
  const [unplacedRequest, setUnplacedRequest] = useState<{
    request: PlacedCameraRequestInput
    room: Readonly<MapPadding> | null
    smoothFit?: boolean
    nonce: number
  } | null>(null)
  const requestCamera = (request: CameraRequestInput, room?: Readonly<MapPadding>, options?: { smoothFit?: boolean }) => {
    cameraNonce.current += 1
    const nonce = cameraNonce.current
    if (request.kind === 'camera') {
      setCameraRequest({ ...request, nonce })
      return
    }
    setUnplacedRequest({ request, room: room ?? null, smoothFit: options?.smoothFit, nonce })
  }
  useLayoutEffect(() => {
    if (!unplacedRequest) return
    setUnplacedRequest(null)
    if (unplacedRequest.nonce !== cameraNonce.current) return
    const basePadding = currentPadding(true)
    const room = unplacedRequest.room
    const padding = room
      ? { top: basePadding.top + room.top, right: basePadding.right + room.right, bottom: basePadding.bottom + room.bottom, left: basePadding.left + room.left }
      : basePadding
    if (unplacedRequest.smoothFit && unplacedRequest.request.kind === 'frame') {
      const stage = stageReference.current?.getBoundingClientRect()
      if (stage && stage.width > 0 && stage.height > 0) {
        const target = fitCamera(
          unplacedRequest.request.bounds,
          { width: stage.width, height: stage.height, padding },
          { maxZoom: unplacedRequest.request.maxZoom },
        )
        setCameraRequest({
          kind: 'camera',
          camera: { longitude: target.center[0], latitude: target.center[1], zoom: target.zoom },
          animate: true,
          nonce: unplacedRequest.nonce,
        })
        return
      }
    }
    setCameraRequest({
      ...unplacedRequest.request,
      padding,
      nonce: unplacedRequest.nonce,
    } as WorldMapCameraRequest)
    // currentPadding reads refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unplacedRequest])
  // A request is dropped once the map has applied it, so it can never fly the map again.
  // The shown source whose first framing is on its way, and the camera request that does it: the map is
  // covered (see journeyArriving) until that request has been applied, so the reader never first sees the
  // unframed globe.
  const [arrivedKey, setArrivedKey] = useState<string | null>(null)
  const arrivalFor = useRef<{ nonce: number; key: string } | null>(null)
  const handleCameraApplied = useCallback((nonce: number) => {
    setCameraRequest((current) => (current?.nonce === nonce ? null : current))
    if (arrivalFor.current?.nonce === nonce) {
      setArrivedKey(arrivalFor.current.key)
      arrivalFor.current = null
    }
  }, [])

  // Whenever the map stage resizes (e.g. the in-flow docked details panel opens, collapses, or
  // moves sides), bump coverRevision so PassagePreviewPopup and engraved map decorations
  // recalculate against the updated stage bounds cleanly.
  useEffect(() => {
    const stage = stageReference.current
    if (!stage || typeof ResizeObserver === 'undefined') return
    let frame: number | null = null
    let lastSize = ''
    const report = () => {
      frame = null
      const rect = stage.getBoundingClientRect()
      const key = `${Math.round(rect.width)}x${Math.round(rect.height)}`
      if (key === lastSize) return
      lastSize = key
      setCoverRevision((value) => value + 1)
    }
    const observer = new ResizeObserver(() => {
      if (frame === null) frame = window.requestAnimationFrame(report)
    })
    observer.observe(stage)
    return () => {
      observer.disconnect()
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [])

  // The details card is watched for size, so the passage preview learns when it opens, closes,
  // is minimized, or unfolds as a sheet (mapCover): only when what it covers has changed, once
  // a frame at most, not on every resize its content makes. Read after every render, since the
  // card comes and goes with the selection.
  const watchedCard = useRef<{ element: Element | null; observer: ResizeObserver | null; covered: string; frame: number | null }>({ element: null, observer: null, covered: '', frame: null })
  useEffect(() => {
    const watched = watchedCard.current
    const element = detailsReference.current?.querySelector('aside') ?? null
    if (watched.element === element) return
    watched.observer?.disconnect()
    const report = () => {
      watched.frame = null
      const stage = stageReference.current?.getBoundingClientRect()
      const covered = stage ? detailsCover(stage, watched.element?.getBoundingClientRect() ?? null) : null
      const key = covered ? `${covered.side}:${Math.round(covered.size)}` : ''
      if (key === watched.covered) return
      watched.covered = key
      setCoverRevision((value) => value + 1)
    }
    const observer = element && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => { if (watched.frame === null) watched.frame = window.requestAnimationFrame(report) })
      : null
    if (element) observer?.observe(element)
    watched.element = element
    watched.observer = observer
    report()
  })
  useEffect(() => () => {
    watchedCard.current.observer?.disconnect()
    if (watchedCard.current.frame !== null) window.cancelAnimationFrame(watchedCard.current.frame)
  }, [])

  // A selection that arrived from outside without a camera of its own, waiting for its
  // geometry so the map can frame it.
  const pendingFrame = useRef<string | null>(!cameraFromHistory.current && route.selection ? route.selection : null)
  const pendingFrameSmooth = useRef(false)
  // A shown source opened without a camera of its own (a link, Show on map), waiting for its
  // stops so the map can frame them all.
  const pendingJourneyFrame = useRef<string | null>(!cameraFromHistory.current && route.source ? serializeSource(route.source) : null)
  // Whether this visit opened on something to frame. The saved view answers asynchronously and
  // often after the frame has already happened, so its camera must never apply to such a visit.
  const arrivedToFrame = useRef(pendingFrame.current !== null || pendingJourneyFrame.current !== null || Boolean(route.reign))

  // --- the saved atlas view ---------------------------------------------------------------
  const [viewHydrated, setViewHydrated] = useState(false)
  // The map waits for the saved view so it opens in the reader's own style, but never for long:
  // a saved view that has not answered by then leaves the map to open with the defaults and take
  // the view when it comes. Saving still waits for the answer, so a slow one is never overwritten.
  const [savedViewOverdue, setSavedViewOverdue] = useState(false)
  useEffect(() => {
    if (viewHydrated) return
    const timer = window.setTimeout(() => setSavedViewOverdue(true), SAVED_VIEW_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [viewHydrated])
  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>({})
  const [worldLayerVisibility, setWorldLayerVisibility] = useState<Readonly<Partial<Record<WorldLayerId, boolean>>>>(DEFAULT_WORLD_LAYER_CHOICES)
  const [layerOpacity, setLayerOpacity] = useState<Readonly<Record<string, number>>>(DEFAULT_ATLAS_LAYER_OPACITY)
  const [layerBlends, setLayerBlends] = useState<Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>>(DEFAULT_WORLD_LAYER_BLENDS)
  const [includeUndatedPlaces, setIncludeUndatedPlaces] = useState(false)
  const [backgroundMaps, setBackgroundMaps] = useState<BackgroundMapSelection>(DEFAULT_BACKGROUND_MAP_SELECTION)
  // null = no explicit choice yet: the parchment style in both app themes.
  const [basemapId, setBasemapId] = useState<string | null>(null)
  const [traceColor, setTraceColor] = useState<string | null>(null)
  // Offline handcrafted atlas engraving details (laid water lines, coastal ripples, period
  // decals, water-only graticule): always available without held packs, persisted with the view.
  const [atlasCraft, setAtlasCraft] = useState<AtlasCraftSettings>(() => normalizeAtlasCraftSettings(DEFAULT_ATLAS_CRAFT_SETTINGS))
  // The first-run welcome (issue #47): null until the saved view answers; false shows it; any
  // interaction sets it true for good.
  const [welcomeSeen, setWelcomeSeen] = useState<boolean | null>(null)
  // Kept as loaded and written back unchanged: an earlier atlas's time window for live detail.
  const savedTimeWindow = useRef<AtlasViewState['timeWindow']>(null)
  // "Today's borders" in a historical year is a choice for this visit, never saved.
  const [todayReferenceBorders, setTodayReferenceBorders] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchAtlasViewState()
      .then(({ atlasViewState }) => {
        if (cancelled) return
        if (!atlasViewState) {
          // No saved view at all: the true first run. The welcome shows.
          setWelcomeSeen(false)
          return
        }
        const version = atlasViewState.uiVersion ?? 1
        const {
          ['world:source-map-sheet']: _retiredImageSheet,
          [OHM_LAYER_ID]: _liveDetailNeverRestored,
          ...activeLayerVisibility
        } = atlasViewState.layerVisibility
        setAtlasCraft(readStoredAtlasCraft(activeLayerVisibility, (atlasViewState as { atlasCraft?: Partial<AtlasCraftSettings> }).atlasCraft))
        setLayerVisibility(migratedMapArtChoices(activeLayerVisibility, version))
        savedTimeWindow.current = atlasViewState.timeWindow
        if (typeof atlasViewState.selectedYear === 'number' && atlasViewState.selectedYear >= MINIMUM_WORLD_YEAR && atlasViewState.selectedYear <= maximumWorldYear()) {
          setSavedTime({
            year: atlasViewState.selectedYear,
            grain: isNavigableTimeGrain(atlasViewState.selectedGrain) ? atlasViewState.selectedGrain : 'year',
            offsetMs: typeof atlasViewState.selectedOffsetMs === 'number' ? atlasViewState.selectedOffsetMs : 0,
          })
        }
        if (atlasViewState.worldLayerVisibility) {
          // Views from before version 3 often carry finds switched on only because an earlier
          // default did; version 5 retires Earth land-use and living-landscapes overlays.
          const saved = { ...atlasViewState.worldLayerVisibility }
          if (version < 3 && saved.activity === true) delete saved.activity
          delete saved.landuse
          delete saved.periodlanduse
          delete saved.biomes
          setWorldLayerVisibility({ ...DEFAULT_WORLD_LAYER_CHOICES, ...saved })
        }
        // Saved slider positions and blends win per layer; layers the reader never touched
        // keep the Parchment defaults rather than snapping back to full strength or plain tint.
        if (atlasViewState.layerOpacity) setLayerOpacity({ ...DEFAULT_ATLAS_LAYER_OPACITY, ...atlasViewState.layerOpacity })
        if (atlasViewState.layerBlends) {
          setLayerBlends({
            ...DEFAULT_WORLD_LAYER_BLENDS,
            ...Object.fromEntries(
              Object.entries(atlasViewState.layerBlends).map(([layerId, blend]) => [layerId, normalizedBlend(blend)]),
            ),
          })
        }
        if (typeof atlasViewState.includeUndatedPlaces === 'boolean') setIncludeUndatedPlaces(atlasViewState.includeUndatedPlaces)
        if (version >= 2 && atlasViewState.backgroundMaps) setBackgroundMaps(durableBackgroundMapSelection({
          ...DEFAULT_BACKGROUND_MAP_SELECTION,
          ...atlasViewState.backgroundMaps,
          environmentVisibility: atlasViewState.backgroundMaps.environmentVisibility ?? {},
          sourceDates: atlasViewState.backgroundMaps.sourceDates ?? {},
        }))
        // A stale or unknown saved style id resolves back to the default at render time.
        if (typeof atlasViewState.basemapId === 'string') setBasemapId(atlasViewState.basemapId)
        if (typeof atlasViewState.traceColor === 'string') setTraceColor(atlasViewState.traceColor)
        // A saved view without the flag belongs to a reader from before the welcome existed.
        setWelcomeSeen(atlasViewState.welcomeSeen ?? true)
        // The saved camera applies only when this entry has none of its own and the visit did
        // not open on a selection or a shown source, which frame themselves.
        const savedCamera = atlasCameraFrom(atlasViewState.viewport)
        if (savedCamera && !cameraFromHistory.current && !arrivedToFrame.current) {
          requestCamera({ kind: 'camera', camera: savedCamera, animate: false })
          openingCamera.current = savedCamera
        }
      })
      // An unreachable saved view keeps welcomeSeen null: the welcome stays hidden rather than
      // reappearing on every visit, since its dismissal could not be recorded.
      .catch(() => { /* the layer and camera defaults stand */ })
      .finally(() => { if (!cancelled) setViewHydrated(true) })
    return () => { cancelled = true }
    // Mount only: the saved view is read once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Once the saved view has answered, a route without a year takes the year shown, so links
  // and the back chip name it. When arriving with a journey source that carries its own era,
  // wait until the journey's era/year resolves so the saved fallback year never stamps a stale
  // year onto the route before the journey boots.
  const deferSavedFallbackYear = useRef(false)
  useEffect(() => {
    if (!viewHydrated || typeof routeReference.current.year === 'number' || deferSavedFallbackYear.current) return
    navigateAtlas({ year: timeState.current.year }, 'replace')
  }, [viewHydrated, navigateAtlas])

  // Show on atlas from the Library (`layer=`): once the saved view has answered, the layer that
  // map draws turns on among the reader's own layers, strong enough to see, and the request
  // leaves the address so Back and a reload keep whatever the reader changes next. Where and when
  // the map then shows it waits for what that takes to know (see layerToShow below).
  const layerRequest = route.layer
  const [layerToShow, setLayerToShow] = useState<{ request: AtlasLayerRequest; camera: WorldMapCamera; year: number } | null>(null)
  const [liveOverlayRequested, setLiveOverlayRequested] = useState(() => route.layer === 'live')
  // While the ancient places' lands and years are being worked out (the gazetteer's first read
  // after a restart takes a few seconds), the map says so instead of sitting still.
  const [findingAncientPlaces, setFindingAncientPlaces] = useState(false)
  useEffect(() => {
    if (route.layer === 'live') setLiveOverlayRequested(true)
  }, [route.layer])
  useEffect(() => {
    if (!viewHydrated || !layerRequest) return
    const worldLayer = requestedWorldLayer(layerRequest)
    if (layerRequest === 'map-art' || layerRequest === 'decorations') {
      // The engraved map's art turns on (for the city and settlement art, with its decorations)
      // and is drawn on the atlas's own ground, under no photo background.
      setLayerVisibility(layerRequest === 'decorations' ? withMapDecorationsShown : withMapArtShown)
      setBackgroundMaps((current) => (current.foundationId === 'local-atlas' ? current : { ...current, foundationId: 'local-atlas' }))
    } else if (layerRequest === 'terrain') {
      setBackgroundMaps((current) => ({ ...current, terrainEnabled: true }))
      setLayerOpacity((current) => ((current[DEFAULT_TERRAIN_SOURCE_ID] ?? DEFAULT_TERRAIN_OPACITY) >= REQUESTED_LAYER_MINIMUM_STRENGTH
        ? current
        : { ...current, [DEFAULT_TERRAIN_SOURCE_ID]: DEFAULT_TERRAIN_OPACITY }))
    } else if (layerRequest === 'live') {
      setLiveOverlayRequested(true)
      setLayerVisibility((current) => ({ ...current, [OHM_LAYER_ID]: true }))
    } else if (worldLayer) {
      setWorldLayerVisibility((current) => ({ ...current, [worldLayer]: true }))
      const shown = DEFAULT_WORLD_LAYER_STRENGTHS[worldLayer] ?? 1
      setLayerOpacity((current) => ((current[worldLayer] ?? shown) >= REQUESTED_LAYER_MINIMUM_STRENGTH ? current : { ...current, [worldLayer]: shown }))
    }
    setLayerToShow({ request: layerRequest, camera: openingCamera.current ?? cameraReference.current, year: timeState.current.year })
    openingCamera.current = null
    navigateAtlas({ layer: undefined }, 'replace')
  }, [viewHydrated, layerRequest, navigateAtlas])

  // The saved view follows every change, debounced; leaving the atlas (or the page) writes the
  // last change at once instead of dropping it.
  const pendingViewSave = useRef<AtlasViewState | null>(null)
  const viewSaveTimer = useRef<number | null>(null)
  const flushViewSave = useCallback(() => {
    if (viewSaveTimer.current !== null) window.clearTimeout(viewSaveTimer.current)
    viewSaveTimer.current = null
    const state = pendingViewSave.current
    pendingViewSave.current = null
    if (state) void saveAtlasViewState(state).catch(() => { /* the map keeps working; the next change saves again */ })
  }, [])
  useEffect(() => {
    if (!viewHydrated) return
    pendingViewSave.current = {
      uiVersion: ATLAS_VIEW_UI_VERSION,
      // Live historical detail is an online choice for this visit; it never reconnects on its own.
      layerVisibility: {
        ...Object.fromEntries(Object.entries(layerVisibility).filter(([key]) => key !== OHM_LAYER_ID && !ATLAS_CRAFT_STORAGE_KEY_SET.has(key))),
        ...serializeAtlasCraftVisibility(atlasCraft),
      },
      timeWindow: savedTimeWindow.current,
      selectedYear: year,
      selectedGrain: timeGrain,
      selectedOffsetMs: yearOffsetMs,
      viewport: wrappedCamera(viewportReport?.camera ?? cameraReference.current),
      worldLayerVisibility,
      layerOpacity,
      layerBlends,
      includeUndatedPlaces,
      backgroundMaps: durableBackgroundMapSelection(backgroundMaps),
      ...(basemapId !== null ? { basemapId } : {}),
      ...(traceColor !== null ? { traceColor } : {}),
      ...(welcomeSeen !== null ? { welcomeSeen } : {}),
    }
    if (viewSaveTimer.current !== null) window.clearTimeout(viewSaveTimer.current)
    viewSaveTimer.current = window.setTimeout(flushViewSave, VIEW_SAVE_DELAY_MS)
  }, [viewHydrated, layerVisibility, atlasCraft, year, timeGrain, yearOffsetMs, viewportReport, worldLayerVisibility, layerOpacity, layerBlends, includeUndatedPlaces, backgroundMaps, basemapId, traceColor, welcomeSeen, flushViewSave])
  useEffect(() => {
    window.addEventListener('pagehide', flushViewSave)
    return () => {
      window.removeEventListener('pagehide', flushViewSave)
      flushViewSave()
    }
  }, [flushViewSave])

  // --- a route from outside applies in place ----------------------------------------------
  const routeKey = serializeAppRoute(withoutOrigin(route))
  const appliedRouteKey = useRef(routeKey)
  const [inspectedLiveFeature, setInspectedLiveFeature] = useState<OhmFeature | null>(null)
  const [mapSelectionContext, setMapSelectionContext] = useState<(WorldMapSelectionContext & { featureId: string }) | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (routeKey === appliedRouteKey.current) return
    appliedRouteKey.current = routeKey
    if (routeKey === reportedRouteKey.current) return
    setPlaying(false)
    setInspectedLiveFeature(null)
    const camera = atlasCameraFrom(readViewState(ATLAS_CAMERA_VIEW_KEY))
    if (camera) {
      pendingFrame.current = null
      pendingFrameSmooth.current = false
      pendingJourneyFrame.current = null
      if (routeReference.current.reign) reignHistoryCamera.current = true
      requestCamera({ kind: 'camera', camera, animate: false })
    } else {
      pendingFrame.current = routeReference.current.selection ?? null
      pendingFrameSmooth.current = false
      pendingJourneyFrame.current = routeReference.current.source ? serializeSource(routeReference.current.source) : null
    }
    // requestCamera reads refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey])

  // The selected realm's or city's click point and the realms overlapping there belong to
  // that one selection; anything else selected clears them.
  useEffect(() => {
    setMapSelectionContext((current) => (current && current.featureId === selectedWorldFeatureId ? current : null))
    if (route.selection) setInspectedLiveFeature(null)
  }, [selectedWorldFeatureId, route.selection])

  // --- the live layer, landscapes, named waters -------------------------------------------
  const liveLayer = liveLayerState.liveLayer
  const ohmEnabled = layerVisibility[OHM_LAYER_ID] === true
  const bookPlacesEnabled = layerVisibility[BOOK_PLACES_LAYER_ID] === true
  const [liveFeatures, setLiveFeatures] = useState<readonly OhmFeature[]>([])
  // The city and place marks the map has drawn in view, for the key's legend.
  const [drawnMarks, setDrawnMarks] = useState<DrawnMarks>(NO_DRAWN_MARKS)

  const recheckLiveLayer = useCallback(() => {
    void checkLiveLayer()
      .catch(() => { /* still unreachable: the Layers popover shows the state */ })
      .finally(() => liveLayerState.refresh())
    // liveLayerState.refresh is memoized.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [mapLens, setMapLens] = useState<MapLens>('history')
  const [landscapeAtPoint, setLandscapeAtPoint] = useState<{ detail: WorldFeatureDetail | null; loading: boolean; problem: string | null }>({ detail: null, loading: false, problem: null })
  const biomeAtController = useRef<AbortController | null>(null)
  const biomeAtGeneration = useRef(0)
  const cancelBiomeAtLookup = () => {
    biomeAtController.current?.abort()
    biomeAtController.current = null
    biomeAtGeneration.current += 1
  }
  useEffect(() => () => biomeAtController.current?.abort(), [])

  const [namedWaterFeatures, setNamedWaterFeatures] = useState<readonly WorldFeature[]>([])
  useEffect(() => {
    if (!worldReady) {
      setNamedWaterFeatures([])
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(apiUrl('/api/atlas/world/physical'))
        if (!response.ok) {
          if (!cancelled) setNamedWaterFeatures([])
          return
        }
        const physical = await response.json() as Parameters<typeof namedWaterFeaturesFromPhysical>[0]
        if (!cancelled) setNamedWaterFeatures(namedWaterFeaturesFromPhysical(physical))
      } catch {
        if (!cancelled) setNamedWaterFeatures([])
      }
    })()
    return () => { cancelled = true }
  }, [worldReady])

  const [physicalMapCredit, setPhysicalMapCredit] = useState<AtlasCredit | null>(null)
  const [mapArtMeta, setMapArtMeta] = useState<WorldMapArtMeta | null>(null)
  // The city and settlement art pack, whose drawings and period rules the engraved map's
  // decorations use (null until it answers, or when it cannot be read).
  const [settlementArt, setSettlementArt] = useState<SettlementArtMeta | null>(null)
  // Whether a ship or compass rose is on the map now: many views have no open sea for one.
  const [decorationsDrawn, setDecorationsDrawn] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(apiUrl(SETTLEMENT_ART_META_URL), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        setSettlementArt(readSettlementArtMeta(await response.json()))
      })
      .catch(() => {
        if (!controller.signal.aborted) setSettlementArt(null)
      })
    return () => controller.abort()
  }, [])

  // --- reign mode -------------------------------------------------------------------------
  const activeReignId = route.reign ?? null
  const activeReignOffice = route.reignOffice
  const inReignMode = activeReignId !== null
  const reignKey = activeReignId ? `${activeReignId}|${activeReignOffice ?? ''}` : null
  const reignState = useReignContext(activeReignId, activeReignOffice)
  const reignContext = reignState.context
  reignTitle.current = inReignMode && reignContext ? `${reignContext.person.label} · ${reignContext.office.label}` : null
  // Floating Reign Lens Pill Bar only on arrival (details drawer starts collapsed; Books overlay OFF).
  const [reignDetailsOpen, setReignDetailsOpen] = useState(false)
  const [reignShowingRealmInspector, setReignShowingRealmInspector] = useState(false)
  const [reignCompareStart, setReignCompareStart] = useState(false)
  const [reignTimelineScope, setReignTimelineScope] = useState<'reign' | 'world'>('reign')
  const [reignBaselineGeoJson, setReignBaselineGeoJson] = useState<ReignBaselineFeature | null>(null)
  const [reignWorkTitles, setReignWorkTitles] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [reignOriginRealm, setReignOriginRealm] = useState<ReignOriginRealm | null>(null)

  const reignBounds = useMemo(() => (reignContext ? resolveReignBounds(reignContext) : null), [reignContext])
  const orderedReignSnapshots = useMemo(
    () => filterSnapshotsForBounds(reignContext?.realm?.snapshots ?? [], reignBounds),
    [reignContext?.realm?.snapshots, reignBounds],
  )
  const reignSecondaryFeatureIds = useMemo<readonly string[]>(() => resolveReignSecondaryFeatureIds({
    inReignMode,
    primaryFeatureId: selectedWorldFeatureId,
    primaryRealmWikidataId: reignContext?.realm?.wikidataId ?? null,
    primarySnapshots: orderedReignSnapshots,
    otherRealms: reignContext?.otherRealms ?? [],
    originRealm: reignOriginRealm,
    personId: reignContext?.person.id ?? activeReignId,
    year,
  }), [inReignMode, selectedWorldFeatureId, reignContext, orderedReignSnapshots, reignOriginRealm, activeReignId, year])
  const uncoveredOriginRealm = useMemo(() => {
    if (!inReignMode || !reignOriginRealm || !reignContext) return null
    if (reignOriginRealm.personId !== reignContext.person.id) return null
    if (isOriginRealmCovered(
      reignOriginRealm,
      selectedWorldFeatureId,
      reignContext.realm?.wikidataId ?? null,
      orderedReignSnapshots,
      reignContext.otherRealms ?? [],
    )) {
      return null
    }
    const activeFeatureId = resolveOriginRealmFeatureForYear(reignOriginRealm, year)
    if (!activeFeatureId) return null
    return {
      featureId: activeFeatureId,
      name: reignOriginRealm.name,
      startYear: reignOriginRealm.startYear,
      endYear: reignOriginRealm.endYear,
    }
  }, [inReignMode, reignOriginRealm, reignContext, selectedWorldFeatureId, orderedReignSnapshots, year])
  const reignConcurrentBadgeItems = useMemo<readonly ReignConcurrentRealmBadgeItem[]>(() => {
    if (!inReignMode || !reignContext) return []
    const items: ReignConcurrentRealmBadgeItem[] = []
    const seen = new Set<string>()
    for (const other of reignContext.otherRealms ?? []) {
      const officeStart = other.start?.year
      const officeEnd = other.end?.year
      if (typeof officeStart === 'number' && year < officeStart) continue
      if (typeof officeEnd === 'number' && year > officeEnd) continue
      const active = selectReignSnapshotForYear(other.snapshots, year)
      if (!active || active.id === selectedWorldFeatureId || seen.has(active.id)) continue
      seen.add(active.id)
      items.push({ id: active.id, name: active.name || other.name, officeLabel: other.officeLabel })
    }
    if (uncoveredOriginRealm && !seen.has(uncoveredOriginRealm.featureId)) {
      seen.add(uncoveredOriginRealm.featureId)
      items.push({ id: uncoveredOriginRealm.featureId, name: uncoveredOriginRealm.name })
    }
    return items
  }, [inReignMode, reignContext, year, selectedWorldFeatureId, uncoveredOriginRealm])
  const reignSnapshotSummary = useMemo(
    () => formatReignSnapshotSummary(
      orderedReignSnapshots,
      reignBounds,
      orderedReignSnapshots.length === 0 ? (reignContext?.realm?.nearestSnapshot ?? null) : null,
    ),
    [orderedReignSnapshots, reignBounds, reignContext?.realm?.nearestSnapshot],
  )
  const reignSnapshotTicks = useMemo(
    () => (reignBounds ? reignSnapshotTickYears(orderedReignSnapshots, reignBounds.startYear, reignBounds.endYear) : []),
    [orderedReignSnapshots, reignBounds],
  )
  const reignSnapshotSteps = useMemo(
    () => (reignBounds ? buildReignSnapshotSteps(orderedReignSnapshots, reignBounds.startYear, reignBounds.endYear) : []),
    [orderedReignSnapshots, reignBounds],
  )
  const reignPrefetchYears = useMemo<readonly number[]>(
    () => resolveReignPrefetchYears({
      inReignMode,
      currentYear: year,
      before: reignContext?.before,
      after: reignContext?.after,
      snapshotSteps: reignSnapshotSteps,
      snapshots: orderedReignSnapshots,
    }),
    [inReignMode, year, reignContext?.before, reignContext?.after, reignSnapshotSteps, orderedReignSnapshots],
  )
  const reignCompareStartYear = useMemo(() => {
    if (orderedReignSnapshots.length < 2) return null
    const firstStart = orderedReignSnapshots[0].startYear
    return reignBounds ? Math.max(reignBounds.startYear, firstStart) : firstStart
  }, [orderedReignSnapshots, reignBounds])
  const reignPins = useMemo<readonly ReignMapPin[]>(
    () => (inReignMode && reignContext ? buildReignPins(reignContext) : []),
    [inReignMode, reignContext],
  )
  const activeReignBookEntityId = useMemo(() => {
    if (!inReignMode || !reignContext || route.source?.kind !== 'entity') return null
    const id = route.source.entityId
    return reignContext.books.some((book) => book.id === id) ? id : null
  }, [inReignMode, reignContext, route.source])
  const reignBooksActive = activeReignBookEntityId !== null

  const hasReignBooks = (reignContext?.books.length ?? 0) > 0
  useEffect(() => {
    if (!hasReignBooks || reignWorkTitles.size > 0) return
    let active = true
    void listCorpora()
      .then(({ corpora }) => {
        if (!active) return
        setReignWorkTitles(new Map(corpora.flatMap((corpus) => corpus.works.map((work) => [work.id, work.title] as const))))
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [hasReignBooks, reignWorkTitles.size])

  const previousReignKey = useRef<string | null>(reignKey)
  const appliedReignArrivalKey = useRef<string | null>(null)
  const reignTransitionIsStep = useRef(false)
  const pendingReignStepEdge = useRef<'start' | 'end' | 'mid'>('start')
  const pendingReignKeepPlaying = useRef(false)
  const pendingReignBookFrame = useRef<string | null>(null)
  const reignHistoryCamera = useRef(cameraFromHistory.current)
  useEffect(() => {
    if (previousReignKey.current === reignKey) return
    const enteredFresh = previousReignKey.current === null && reignKey !== null
    const steppedBetweenReigns = previousReignKey.current !== null && reignKey !== null
    previousReignKey.current = reignKey
    appliedReignArrivalKey.current = null
    reignTransitionIsStep.current = steppedBetweenReigns
    const keepPlaying = steppedBetweenReigns && pendingReignKeepPlaying.current
    pendingReignKeepPlaying.current = false
    if (!keepPlaying) setPlaying(false)
    setReignCompareStart(false)
    setReignBaselineGeoJson(null)
    setReignTimelineScope('reign')
    setReignShowingRealmInspector(false)
    if (activeReignId === null) {
      setReignOriginRealm(null)
    } else {
      setReignOriginRealm((current) => (current && current.personId === activeReignId ? current : null))
    }
    if (enteredFresh || reignKey === null) setReignDetailsOpen(false)
  }, [reignKey, activeReignId])

  // Top clearance beneath the floating ReignLensBar when it sits outside topControlsReference.
  const reignBarRoom = (): Readonly<MapPadding> | undefined => {
    const bar = stageReference.current?.querySelector<HTMLElement>('[data-reign-lens-bar="true"]')
    if (!bar || topControlsReference.current?.contains(bar)) return undefined
    const height = bar.getBoundingClientRect().height
    return height > 0 ? { top: Math.ceil(height) + 8, right: 0, bottom: 0, left: 0 } : undefined
  }

  // Smoothly frames the newly active border snapshot (combining any active concurrent/origin
  // realms) so stepping through expanding or shrinking reign periods always adjusts camera zoom.
  const frameReignSnapshot = (
    snapshot: ReignRealmSnapshot | null | undefined,
    targetYear: number,
    options?: { arrival?: boolean; smooth?: boolean },
  ) => {
    if (!snapshot) return
    const secondaryBounds: (readonly [number, number, number, number] | null | undefined)[] = []
    for (const other of reignContext?.otherRealms ?? []) {
      if (typeof other.start?.year === 'number' && targetYear < other.start.year) continue
      if (typeof other.end?.year === 'number' && targetYear > other.end.year) continue
      const activeOther = selectReignSnapshotForYear(other.snapshots, targetYear)
      if (activeOther?.bbox) secondaryBounds.push(activeOther.bbox)
    }
    if (
      reignContext
      && reignOriginRealm
      && reignOriginRealm.personId === reignContext.person.id
      && reignOriginRealm.bbox
      && !isOriginRealmCovered(
        reignOriginRealm,
        snapshot.id,
        reignContext.realm?.wikidataId ?? null,
        orderedReignSnapshots,
        reignContext.otherRealms ?? [],
      )
      && resolveOriginRealmFeatureForYear(reignOriginRealm, targetYear) !== null
    ) {
      secondaryBounds.push(reignOriginRealm.bbox)
    }
    const safeBounds = combineReignFrameBounds(snapshot.bbox, secondaryBounds, reignPins)
    const smooth = options?.smooth !== false
    if (safeBounds) {
      pendingFrame.current = null
      pendingFrameSmooth.current = false
      requestCamera(
        {
          kind: 'frame',
          bounds: safeBounds,
          maxZoom: frameMaxZoom({ featureId: snapshot.id }),
          arrival: options?.arrival === true,
        },
        reignBarRoom(),
        smooth ? { smoothFit: true } : undefined,
      )
    } else {
      const nextSelection = featureSelectionFor(snapshot.id)
      if (nextSelection) {
        pendingFrame.current = nextSelection
        pendingFrameSmooth.current = smooth
      }
    }
  }

  // On entering Reign Mode or stepping to another ruler, jump to the reign's initial year,
  // select its matching realm polygon, title the entry, and frame the realm cleanly on the map
  // (snapping on fresh arrival; gliding smoothly when stepping Prev/Next between reigns).
  useEffect(() => {
    if (!inReignMode || !reignKey || !reignContext || appliedReignArrivalKey.current === reignKey) return
    appliedReignArrivalKey.current = reignKey
    const keepHistoryCamera = reignHistoryCamera.current || cameraFromHistory.current
    reignHistoryCamera.current = false
    cameraFromHistory.current = false
    const steppedBetweenReigns = reignTransitionIsStep.current
    reignTransitionIsStep.current = false
    const stepEdge = pendingReignStepEdge.current
    pendingReignStepEdge.current = 'start'
    const currentYear = routeReference.current.year
    const yearAlreadyInReign = keepHistoryCamera
      && typeof currentYear === 'number'
      && reignBounds !== null
      && currentYear >= reignBounds.startYear
      && currentYear <= reignBounds.endYear
    const resolvedInitial = stepEdge === 'end'
      ? (reignSnapshotSteps[reignSnapshotSteps.length - 1]?.year ?? reignBounds?.endYear ?? resolveReignInitialYear(reignContext, timeState.current.year))
      : resolveReignInitialYear(reignContext, timeState.current.year)
    const targetYear = yearAlreadyInReign
      ? currentYear
      : resolvedInitial !== null
        ? clampYear(resolvedInitial)
        : timeState.current.year
    const targetSnapshot = selectReignSnapshotForYear(orderedReignSnapshots, targetYear, { fallbackNearest: true })
    const targetFeatureId = targetSnapshot?.id ?? reignContext.realm?.initialTarget?.id ?? null
    const targetSelection = targetFeatureId ? (featureSelectionFor(targetFeatureId) ?? undefined) : undefined
    const targetName = targetSnapshot?.name ?? reignContext.realm?.initialTarget?.name ?? reignContext.realm?.name ?? null
    selectedName.current = targetName
    navigateAtlas({
      year: targetYear,
      grain: undefined,
      offsetMs: undefined,
      selection: targetSelection,
    }, 'replace')
    onNavigate(routeReference.current, {
      mode: 'replace',
      title: `${reignContext.person.label} · ${reignContext.office.label}`,
    })
    // When no border polygon covers this reign, open the right-hand Reign Inspector automatically
    // so the reader lands with full ruler/polity context and earliest-mapped-borders controls
    // instead of an empty map canvas.
    if (reignContext.mapReady && orderedReignSnapshots.length === 0 && !reignShowingRealmInspector) {
      setReignDetailsOpen(true)
    }
    if (!keepHistoryCamera) {
      const secondaryBounds: (readonly [number, number, number, number] | null | undefined)[] = []
      for (const other of reignContext.otherRealms ?? []) {
        if (typeof other.start?.year === 'number' && targetYear < other.start.year) continue
        if (typeof other.end?.year === 'number' && targetYear > other.end.year) continue
        const activeOther = selectReignSnapshotForYear(other.snapshots, targetYear)
        if (activeOther?.bbox) secondaryBounds.push(activeOther.bbox)
      }
      if (
        reignOriginRealm
        && reignOriginRealm.personId === reignContext.person.id
        && reignOriginRealm.bbox
        && !isOriginRealmCovered(
          reignOriginRealm,
          targetFeatureId,
          reignContext.realm?.wikidataId ?? null,
          orderedReignSnapshots,
          reignContext.otherRealms ?? [],
        )
        && resolveOriginRealmFeatureForYear(reignOriginRealm, targetYear) !== null
      ) {
        secondaryBounds.push(reignOriginRealm.bbox)
      }
      const safeBounds = combineReignFrameBounds(targetSnapshot?.bbox, secondaryBounds, reignPins)
      if (safeBounds) {
        pendingFrame.current = null
        pendingFrameSmooth.current = false
        requestCamera(
          {
            kind: 'frame',
            bounds: safeBounds,
            maxZoom: frameMaxZoom({ featureId: targetFeatureId }),
            arrival: !steppedBetweenReigns,
          },
          reignBarRoom(),
          steppedBetweenReigns ? { smoothFit: true } : undefined,
        )
      } else if (targetSelection) {
        pendingFrame.current = targetSelection
        pendingFrameSmooth.current = steppedBetweenReigns
      } else {
        const fallbackBounds = fallbackReignCameraBounds(reignContext.realm, reignPins)
        if (fallbackBounds) {
          pendingFrame.current = null
          pendingFrameSmooth.current = false
          requestCamera(
            {
              kind: 'frame',
              bounds: fallbackBounds,
              maxZoom: 5.8,
              arrival: !steppedBetweenReigns,
            },
            reignBarRoom(),
            steppedBetweenReigns ? { smoothFit: true } : undefined,
          )
        }
      }
    }
    // clampYear, reignBarRoom, and requestCamera read stable refs/constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inReignMode, reignKey, reignContext, reignBounds, orderedReignSnapshots, reignPins, reignOriginRealm])

  // Fetch the start-of-reign polygon when "Compare <startYear>" is active and >= 2 snapshots exist.
  const reignBaselineSnapshotId = orderedReignSnapshots.length >= 2 ? orderedReignSnapshots[0].id : null
  useEffect(() => {
    if (!inReignMode || !reignCompareStart || !reignBaselineSnapshotId) {
      setReignBaselineGeoJson(null)
      return
    }
    const controller = new AbortController()
    fetchWorldFeature(reignBaselineSnapshotId, {
      signal: controller.signal,
      year: reignCompareStartYear ?? undefined,
    })
      .then((detail) => {
        if (controller.signal.aborted) return
        if (detail.geometry) {
          setReignBaselineGeoJson({
            type: 'Feature',
            id: detail.id,
            geometry: detail.geometry,
            properties: { id: detail.id, name: detail.name },
          })
        } else {
          setReignBaselineGeoJson(null)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setReignBaselineGeoJson(null)
      })
    return () => controller.abort()
  }, [inReignMode, reignCompareStart, reignBaselineSnapshotId, reignCompareStartYear])

  // --- journey input & deferred stale-year boot gate --------------------------------------
  const shownSourceKey = route.source ? serializeSource(route.source) : null
  const activeNoteSource = useMemo(
    () => (route.source?.kind === 'note' ? parseNoteSourceId(route.source.noteId) : null),
    [route.source],
  )
  const journeyState = useJourneyInput(route.source)
  const journeyInput = journeyState.input
  const [journeyYearSettledKey, setJourneyYearSettledKey] = useState<string | null>(null)
  const [journeyBootOverdue, setJourneyBootOverdue] = useState(false)
  const arrivalLockedYear = useRef(typeof route.year === 'number')

  // Defer mounting <WorldMap> and fetching /scene while an arriving journey resolves both its
  // target era/year and initial framing bounds, eliminating the stale-year tile race.
  const deferJourneyMapBoot = shouldDeferJourneyMapBoot({
    hasSource: shownSourceKey !== null && !inReignMode,
    sourceKind: route.source?.kind,
    routeLockedYear: arrivalLockedYear.current,
    cameraFromHistory: cameraFromHistory.current,
    journeySettled: journeyInput !== null,
    journeyError: Boolean(journeyState.error),
    yearSettled: journeyYearSettledKey === shownSourceKey,
    timedOut: journeyBootOverdue,
  })
  deferSavedFallbackYear.current = deferJourneyMapBoot || (inReignMode && !reignContext && !reignState.error)

  // --- the scene for the year and the view ------------------------------------------------
  const sceneViewport = viewportReport?.bounds ?? { west: -180, south: -85, east: 180, north: 85 }
  const sceneZoom = Math.max(0, Math.min(18, Math.floor(viewportReport?.camera.zoom ?? initialCamera.zoom)))
  const visibleWorldLayers = WORLD_LAYERS.filter((layer) => isWorldLayerVisible(layer.id, worldLayerVisibility)).map((layer) => layer.id)
  const [sceneRetryNonce, setSceneRetryNonce] = useState(0)
  const sceneState = useWorldScene({
    enabled: worldReady && !deferJourneyMapBoot,
    year,
    grain: timeGrain,
    offsetMs: yearOffsetMs,
    viewport: sceneViewport,
    zoom: sceneZoom,
    layers: visibleWorldLayers,
    refreshNonce: sceneRetryNonce,
  })
  const scene = sceneState.scene
  const yearLabel = scene && scene.year.internal === year && !isSubYearGrain(timeGrain)
    ? scene.year.label
    : yearLabelFor(year, timeGrain, yearOffsetMs)
  // The worker adds this note only while the realms layer is on and draws nothing in view for
  // the year (see world-atlas-worker.mjs).
  const realmsMissingHere = Boolean(scene?.highlights.some((highlight) => highlight.startsWith('No realms are drawn here')))
  const worldCountsState = useWorldCounts({ enabled: worldReady && listMode, year, zoom: sceneZoom, grain: timeGrain, offsetMs: yearOffsetMs })

  const fetchedWorldFeatureState = useWorldFeature(
    isNamedWaterFeatureId(selectedWorldFeatureId) ? null : selectedWorldFeatureId,
    { year, grain: timeGrain, offsetMs: yearOffsetMs },
  )
  const namedWaterSelection = namedWaterFeatures.find((feature) => feature.id === selectedWorldFeatureId) ?? null
  const worldFeatureState = namedWaterSelection
    ? { detail: namedWaterFeatureDetail(namedWaterSelection), loading: false, problem: null }
    : fetchedWorldFeatureState
  const selectedDetail = worldFeatureState.detail && worldFeatureState.detail.id === selectedWorldFeatureId ? worldFeatureState.detail : null
  const selectedPeriodLandUseIsRendered = Boolean(
    selectedWorldFeatureId
    && scene?.layers.periodLandUse.features.some((feature) => feature.id === selectedWorldFeatureId || feature.properties.id === selectedWorldFeatureId),
  )
  const selectedWorldFeatureGeometry = selectedDetail
    && canonicalSelectionGeometryIsCurrent(selectedDetail.id, selectedDetail.time, year, selectedPeriodLandUseIsRendered)
    ? selectedDetail.geometry ?? detailPoint(selectedDetail)
    : null

  const placeState = useAtlasPlace(selectedPlaceId)
  const contextPlacesState = useContextPlaces(worldReady && bookPlacesEnabled)

  // The name the reader chose a map object by, when it came with one (search's "Edo" for the
  // city the map calls Tokyo): the map's label and the card's title use it.
  const chosenName = selection?.kind === 'feature' && route.selectionName ? route.selectionName : null
  // The name the history entry and the card carry, once the record knows it.
  const selectionName = chosenName
    ?? selectedDetail?.name
    ?? (placeState.place ? displayPlaceName(placeState.place.label) : null)
    ?? (mapSelectionContext?.featureId === selectedWorldFeatureId ? selectedName.current : null)
  useEffect(() => {
    if (!selectionName || !route.selection || selectionName === selectedName.current) return
    selectedName.current = selectionName
    if (routeReference.current.reign) return
    // The route's own year: the scene on screen may still be the year just left.
    const time = timeState.current
    onNavigate(routeReference.current, { mode: 'replace', title: atlasEntryTitle(selectionName, yearLabelFor(time.year, time.grain, time.offsetMs)) })
    // Only a newly known name re-titles the entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionName])

  // A selection from outside frames itself once its geometry is known.
  useEffect(() => {
    const waiting = pendingFrame.current
    if (!waiting || waiting !== route.selection) {
      if (waiting && waiting !== route.selection) {
        pendingFrame.current = null
        pendingFrameSmooth.current = false
      }
      return
    }
    if (selection?.kind === 'feature') {
      if (selectedDetail) {
        const rawBox = detailBox(selectedDetail)
        const box = inReignMode ? (sanitizeFrameBounds(rawBox, reignPins) ?? rawBox) : rawBox
        const smooth = inReignMode && pendingFrameSmooth.current
        pendingFrame.current = null
        pendingFrameSmooth.current = false
        if (box) {
          requestCamera(
            {
              kind: 'frame',
              bounds: box,
              maxZoom: frameMaxZoom({ featureId: selectedDetail.id, placeClass: selectedDetail.placeClass }),
              arrival: !smooth,
            },
            inReignMode ? reignBarRoom() : undefined,
            smooth ? { smoothFit: true } : undefined,
          )
        }
      } else if (!worldFeatureState.loading && worldFeatureState.problem) {
        pendingFrame.current = null
        pendingFrameSmooth.current = false
      }
    } else if (selection?.kind === 'place') {
      if (placeState.place) {
        const box = placeBox(placeState.place)
        pendingFrame.current = null
        pendingFrameSmooth.current = false
        if (box) requestCamera({ kind: 'frame', bounds: box.box, maxZoom: frameMaxZoom({ approximate: box.approximate }), arrival: true })
      } else if (!placeState.loading && (placeState.missing || placeState.failed)) {
        pendingFrame.current = null
        pendingFrameSmooth.current = false
      }
    } else {
      pendingFrame.current = null
      pendingFrameSmooth.current = false
    }
    // requestCamera and reignBarRoom read refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.selection, selection, selectedDetail, worldFeatureState.loading, worldFeatureState.problem, placeState.place, placeState.loading, placeState.missing, placeState.failed, inReignMode, reignPins])

  // Landscape context for a selected realm: the ecoregion under the click point.
  useEffect(() => {
    if (!selectedWorldFeatureId || mapSelectionContext?.family !== 'realm' || mapSelectionContext.featureId !== selectedWorldFeatureId) {
      setLandscapeAtPoint({ detail: null, loading: false, problem: null })
      return
    }
    const controller = new AbortController()
    setLandscapeAtPoint({ detail: null, loading: true, problem: null })
    void fetchWorldBiomeAt(mapSelectionContext.longitude, mapSelectionContext.latitude, { signal: controller.signal })
      .then((detail) => {
        if (!controller.signal.aborted) setLandscapeAtPoint({ detail, loading: false, problem: null })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const code = error && typeof error === 'object' && 'problem' in error
          ? (error as { problem?: { code?: unknown } }).problem?.code
          : null
        setLandscapeAtPoint({ detail: null, loading: false, problem: code === 'not-found' ? null : 'The landscape here could not be loaded right now.' })
      })
    return () => controller.abort()
  }, [selectedWorldFeatureId, mapSelectionContext])

  // An enabled live layer connects by itself on startup once preferences have hydrated and
  // network map layers are allowed; offline-only mode and installed offline OHM packs never
  // probe live endpoints.
  const liveCheckStarted = useRef(false)
  useEffect(() => {
    if (liveCheckStarted.current) return
    if (!shouldAutoCheckLiveLayer({ viewHydrated, prefsHydrated, onlineMapTilesAllowed, liveLayer })) return
    liveCheckStarted.current = true
    recheckLiveLayer()
  }, [viewHydrated, prefsHydrated, onlineMapTilesAllowed, liveLayer, recheckLiveLayer])

  // --- selecting ----------------------------------------------------------------------------
  const focusMap = () => {
    window.requestAnimationFrame(() => {
      stageReference.current?.querySelector<HTMLElement>('[role="application"]')?.focus()
    })
  }

  const clearSelection = (options?: { returnFocus?: boolean }) => {
    cancelBiomeAtLookup()
    setInspectedLiveFeature(null)
    setMapSelectionContext(null)
    selectedName.current = null
    if (routeReference.current.selection) {
      navigateAtlas({ selection: undefined }, 'push')
      announce('Cleared the selection.')
    }
    if (isSubYearGrain(timeState.current.grain)) changeTime(timeState.current.year, { mode: 'replace' })
    if (options?.returnFocus) focusMap()
  }

  // Selects a map object. A click on the map only pans when the card or the time bar would
  // hide it; a choice from the List or a related item frames it.
  const selectWorldFeature = (featureId: string, name: string | null, options: { frame?: readonly [number, number, number, number] | null; reveal?: readonly [number, number] | null; year?: number | null }) => {
    const nextSelection = featureSelectionFor(featureId)
    if (!nextSelection) return
    selectedName.current = name
    setPlaying(false)
    navigateAtlas({
      selection: nextSelection,
      atlasMode: undefined,
      ...(typeof options.year === 'number' && options.year !== timeState.current.year ? { year: options.year, grain: undefined, offsetMs: undefined } : {}),
    }, 'push')
    if (options.frame) requestCamera({ kind: 'frame', bounds: options.frame, maxZoom: frameMaxZoom({ featureId }) })
    else if (options.reveal) requestCamera({ kind: 'frame', bounds: pointBox(options.reveal[0], options.reveal[1]), maxZoom: frameMaxZoom({ featureId }), keepZoom: true })
    announce(`Selected ${name ?? 'a map feature'}.`)
  }

  const restoreReignSnapshotSelection = () => {
    if (!inReignMode) return
    const covering = selectReignSnapshotForYear(orderedReignSnapshots, timeState.current.year, { fallbackNearest: true })
    const fallbackId = covering?.id ?? reignContext?.realm?.initialTarget?.id ?? null
    const nextSel = fallbackId ? featureSelectionFor(fallbackId) : null
    if (nextSel && nextSel !== routeReference.current.selection) {
      selectedName.current = covering?.name ?? reignContext?.realm?.name ?? null
      navigateAtlas({ selection: nextSel }, 'replace')
    }
  }

  const handleWorldFeatureSelect = (featureId: string | null, properties: Record<string, unknown> | null, context: WorldMapSelectionContext | null = null) => {
    if (!featureId || !featureId.startsWith('biome:')) cancelBiomeAtLookup()
    if (!featureId) {
      if (inReignMode) {
        setReignShowingRealmInspector(false)
        setReignDetailsOpen(false)
        restoreReignSnapshotSelection()
        return
      }
      if (routeReference.current.selection || inspectedLiveFeature) clearSelection()
      return
    }
    const name = typeof properties?.name === 'string' ? properties.name : null
    setMapSelectionContext(context ? { ...context, featureId } : null)
    if (inReignMode) {
      setReignShowingRealmInspector(true)
      setReignDetailsOpen(false)
      if (panelCollapsed) setPanelCollapsed(false)
    }
    selectWorldFeature(featureId, name, { reveal: context ? [context.longitude, context.latitude] : null })
  }

  const handleResolveBiomeAt = (longitude: number, latitude: number) => {
    cancelBiomeAtLookup()
    const controller = new AbortController()
    biomeAtController.current = controller
    const generation = biomeAtGeneration.current
    void fetchWorldBiomeAt(longitude, latitude, { signal: controller.signal })
      .then((detail) => {
        if (generation !== biomeAtGeneration.current) return
        handleWorldFeatureSelect(detail.id, { name: detail.name }, { longitude, latitude, family: 'landscape', alsoHere: [] })
      })
      .catch((error: unknown) => {
        if (generation !== biomeAtGeneration.current) return
        if (error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError') return
        announce('No landscape is recorded at that point.')
      })
  }

  const handleOpenOverlappingRealm = (candidate: WorldMapSelectionCandidate) => {
    const name = typeof candidate.properties.name === 'string' ? candidate.properties.name : null
    if (!mapSelectionContext || mapSelectionContext.family !== 'realm' || !selectedWorldFeatureId) {
      selectWorldFeature(candidate.id, name, {})
      return
    }
    const current = selectedDetail
      ? [{ id: selectedWorldFeatureId, properties: { id: selectedWorldFeatureId, name: selectedDetail.name, areaSqKm: selectedDetail.areaSqKm } }]
      : []
    const alsoHere = [...current, ...mapSelectionContext.alsoHere]
      .filter((entry, index, entries) => entry.id !== candidate.id && entries.findIndex((other) => other.id === entry.id) === index)
    setMapSelectionContext({ ...mapSelectionContext, alsoHere, featureId: candidate.id })
    selectWorldFeature(candidate.id, name, {})
  }

  // A broad thing (a realm, a region of land use) is framed by its real outline once that has
  // loaded, never by the single point a listing reduces it to.
  const frameWhenLoaded = (featureId: string) => {
    pendingFrame.current = featureSelectionFor(featureId)
  }

  const relatedLookupController = useRef<AbortController | null>(null)
  useEffect(() => () => { relatedLookupController.current?.abort() }, [])

  const handleOpenRelated = (item: WorldRelatedItem) => {
    relatedLookupController.current?.abort()
    relatedLookupController.current = null
    const minYear = MINIMUM_WORLD_YEAR
    const maxYear = maximumWorldYear()
    const clampYear = (value: number) => Math.min(maxYear, Math.max(minYear, value))
    const explicitYear = typeof item.year === 'number' && Number.isSafeInteger(item.year) ? clampYear(item.year) : null

    if (item.id) {
      const targetYear = item.spatialFallback && explicitYear !== null
        ? explicitYear
        : explicitYear !== null
          ? yearWithinValidity(explicitYear, item.startYear ?? null, item.endYear ?? null, minYear, maxYear) ?? explicitYear
          : yearWithinValidity(year, item.startYear ?? null, item.endYear ?? null, minYear, maxYear)
      const point = typeof item.longitude === 'number' && typeof item.latitude === 'number' ? pointBox(item.longitude, item.latitude) : null
      const broad = !selectionCanUseListingGeometry(item.id)
      setMapSelectionContext(null)
      if (item.spatialFallback) {
        selectWorldFeature(item.id, item.name, { frame: null, year: targetYear })
      } else {
        selectWorldFeature(item.id, item.name, { frame: broad ? null : point, year: targetYear })
        if (broad || !point) frameWhenLoaded(item.id)
      }
      return
    }

    const fallbackYear = explicitYear ?? yearWithinValidity(year, item.startYear ?? null, item.endYear ?? null, minYear, maxYear)
    if (fallbackYear === null) return

    const currentPlaces = (selectedDetail?.related?.places ?? [])
      .filter((place) => typeof place.longitude === 'number' && typeof place.latitude === 'number')
      .slice(0, 20)
      .map((place) => [place.longitude as number, place.latitude as number] as const)
    const currentBounds = selectedDetail?.geometry ? geometryBounds(selectedDetail.geometry.coordinates) : null
    const points: [number, number][] = currentPlaces.map(([lon, lat]) => [lon, lat])
    if (typeof item.longitude === 'number' && typeof item.latitude === 'number') {
      points.push([item.longitude, item.latitude])
    }
    if (currentBounds) {
      points.push([(currentBounds.west + currentBounds.east) / 2, (currentBounds.south + currentBounds.north) / 2])
    }

    setMapSelectionContext(null)
    setPlaying(false)
    changeTime(fallbackYear, { mode: 'push' })
    if (currentBounds) {
      requestCamera({ kind: 'frame', bounds: boundsBox(currentBounds), maxZoom: frameMaxZoom({}) })
    } else if (typeof item.longitude === 'number' && typeof item.latitude === 'number') {
      requestCamera({ kind: 'frame', bounds: pointBox(item.longitude, item.latitude), maxZoom: frameMaxZoom({}), keepZoom: true })
    }
    announce(`Showing ${item.name} in ${formatHistoricalYear(fallbackYear)}.`)

    if (points.length === 0) return
    const controller = new AbortController()
    relatedLookupController.current = controller
    const expectedYear = fallbackYear
    void fetchRealmAt(fallbackYear, points, { signal: controller.signal })
      .then(({ realm }) => {
        if (controller.signal.aborted || timeState.current.year !== expectedYear) return
        if (!realm?.id) return
        const nextSelection = featureSelectionFor(realm.id)
        if (!nextSelection) return
        selectedName.current = realm.name
        navigateAtlas({ selection: nextSelection }, 'replace')
        announce(`${realm.name} in ${formatHistoricalYear(expectedYear)}.`)
      })
      .catch(() => undefined)
  }

  // A List row: the thing is selected in its own time and framed on the map.
  const handleChooseListFeature = (feature: WorldFeature) => {
    const name = typeof feature.properties.name === 'string' ? feature.properties.name : null
    const validity = featureValidity(feature)
    const targetYear = yearWithinValidity(year, validity.startYear, validity.endYear, MINIMUM_WORLD_YEAR, maximumWorldYear())
    const bounds = selectionCanUseListingGeometry(feature.id) ? geometryBounds(feature.geometry.coordinates) : null
    setMapSelectionContext(null)
    selectWorldFeature(feature.id, name, { frame: bounds ? boundsBox(bounds) : null, year: targetYear })
    if (!bounds) frameWhenLoaded(feature.id)
    if (targetYear === null) announce(`Showing ${name ?? 'this'} on the map. It has no date, so the year stays at ${formatHistoricalYear(year)}.`)
    else if (targetYear !== year) announce(`Showing ${name ?? 'this'} on the map in ${formatHistoricalYear(targetYear)}, inside its own time.`)
  }

  const handleSelectBookPlace = (placeId: string) => {
    const entry = contextPlacesState.places.find((candidate) => candidate.id === placeId)
    selectedName.current = entry ? displayPlaceName(entry.label) : null
    setPlaying(false)
    setMapSelectionContext(null)
    if (inReignMode) {
      setReignShowingRealmInspector(true)
      setReignDetailsOpen(false)
      if (panelCollapsed) setPanelCollapsed(false)
    }
    navigateAtlas({ selection: placeSelectionFor(placeId), atlasMode: undefined }, 'push')
    if (entry) requestCamera({ kind: 'frame', bounds: pointBox(entry.point[0], entry.point[1]), maxZoom: frameMaxZoom({}), keepZoom: true })
    announce(`Selected ${selectedName.current ?? 'a place from your books'}.`)
  }

  const handleInspectLiveFeature = (feature: OhmFeature) => {
    setInspectedLiveFeature(feature)
    if (inReignMode) {
      setReignShowingRealmInspector(true)
      setReignDetailsOpen(false)
      if (panelCollapsed) setPanelCollapsed(false)
    }
    if (routeReference.current.selection) navigateAtlas({ selection: undefined }, 'push')
    announce('Selected live historical detail.')
  }

  // Moves the year without touching the camera or the selection.
  const handleShowPeriod = (startYear: number) => {
    if (startYear < MINIMUM_WORLD_YEAR || startYear > maximumWorldYear()) return
    setPlaying(false)
    changeTime(startYear, { mode: 'push' })
    announce(`Showing ${formatHistoricalYear(startYear)}.`)
  }

  // "◀ Borders shown: 43–50 CE ▶": moves a realm to its borders right before or after the ones
  // shown, and the year with it, as one step Back can undo. When the record does not name the
  // neighbouring borders, the realm is looked up by its name in the year stepped to; a realm
  // with no borders mapped for that year keeps its selection and only the year moves.
  const [steppingBorders, setSteppingBorders] = useState(false)
  // A realm followed through time: the timeline steps between its border maps, and the card
  // moves to the border map that holds the year on screen.
  const [followedRealm, setFollowedRealm] = useState<{ name: string; versions: readonly RealmBorderVersion[] } | null>(null)
  useEffect(() => {
    if (!followedRealm) return
    if (!selectedWorldFeatureId || !followedRealm.versions.some((version) => version.id === selectedWorldFeatureId)) {
      setFollowedRealm(null)
      return
    }
    const holding = followedRealm.versions.find((version) => version.startYear <= year && year <= version.endYear)
    // Outside every border map of the realm, following ends; the card then carries on by itself.
    if (!holding) {
      setFollowedRealm(null)
      return
    }
    if (holding.id === selectedWorldFeatureId) return
    const nextSelection = featureSelectionFor(holding.id)
    if (!nextSelection) return
    selectedName.current = followedRealm.name
    navigateAtlas({ selection: nextSelection }, 'replace')
    // navigateAtlas and the refs are stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followedRealm, year, selectedWorldFeatureId])
  // While scrubbing or playing across a reign timeline, keep the active realm polygon synced
  // to whichever snapshot covers `year` AND smoothly re-frame the camera whenever the active
  // border snapshot changes (without hijacking a user-clicked outside realm or place).
  useEffect(() => {
    const next = resolveReignScrubSelection({
      inReignMode,
      snapshots: orderedReignSnapshots,
      realmName: reignContext?.realm?.name ?? null,
      year,
      currentSelection: selection,
      steppingBorders,
      inspectingFeature: reignShowingRealmInspector,
    })
    if (!next) return
    selectedName.current = next.name
    navigateAtlas({ selection: next.selection }, 'replace')
    frameReignSnapshot(next.snapshot, year, { smooth: true })
    // navigateAtlas, frameReignSnapshot, and selectedName are stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inReignMode, orderedReignSnapshots, reignContext?.realm?.name, year, selection, steppingBorders, reignShowingRealmInspector])

  // The shown realm keeps up with the year, followed or not: when the year leaves the borders on
  // its card, the card moves to the realm's border map for that year, or, once the realm is gone,
  // to the realm that holds most of its places then (the Roman Republic's in 26 CE: the Roman
  // Empire). Only where no realm holds them does the card stay, offering to go back.
  useEffect(() => {
    const detail = selectedDetail as MapObjectRecord | null
    const reignOwnsSnapshots = inReignMode && orderedReignSnapshots.length > 0 && reignTimelineScope === 'reign'
    if (!detail || followedRealm || steppingBorders || reignOwnsSnapshots || !String(detail.id).startsWith('territory:')) return
    const window = bordersWindow(detail)
    if (!window || (window.startYear <= year && year <= window.endYear)) return
    const name = detail.name
    const carryOn = (featureId: string, label: string) => {
      const nextSelection = featureSelectionFor(featureId)
      if (!nextSelection || routeReference.current.selection !== featureSelectionFor(String(detail.id))) return
      selectedName.current = label
      navigateAtlas({ selection: nextSelection }, 'replace')
    }
    const holding = detail.borderVersions?.find((version) => version.startYear <= year && year <= version.endYear)
    if (holding) {
      carryOn(holding.id, name)
      return
    }
    const attestedSpan = historicalRealmLifespan(detail)
    if (attestedSpan && attestedSpan.startYear <= year && year <= attestedSpan.endYear) {
      return
    }
    const points = (detail.related?.places ?? [])
      .filter((place) => typeof place.longitude === 'number' && typeof place.latitude === 'number')
      .slice(0, 24)
      .map((place) => [place.longitude as number, place.latitude as number] as const)
    if (points.length === 0) return
    const controller = new AbortController()
    fetchRealmAt(year, points, { signal: controller.signal })
      .then(({ realm }) => {
        if (!realm || controller.signal.aborted) return
        carryOn(realm.id, realm.name)
        if (realm.name !== name) announce(`${realm.name} in ${formatHistoricalYear(year)}.`)
      })
      .catch(() => undefined)
    return () => controller.abort()
    // navigateAtlas, announce and the refs are stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDetail, year, followedRealm, steppingBorders])

  const followYears = useMemo(
    () => followedRealm ? [...new Set(followedRealm.versions.map((version) => version.startYear))].sort((first, second) => first - second) : null,
    [followedRealm],
  )

  // --- playback ---------------------------------------------------------------------------
  // Playback steps era-aware and wraps from today back to the deepest past. Reduced motion calms
  // the map's movement, not the year's advance.
  const handleStepReignRef = useRef<((neighbor: ReignNeighbor, options?: { edge?: 'start' | 'end' | 'mid'; keepPlaying?: boolean }) => void) | null>(null)
  const followingPlay = playing && followYears !== null && followYears.length > 0
  const inReignScopedPlay = playing && !followingPlay && inReignMode && reignTimelineScope === 'reign'
  const reignPlayActive = inReignScopedPlay && reignBounds !== null && reignContext !== null
  useEffect(() => {
    if (!playing || !worldReady || followingPlay || inReignScopedPlay) return
    const timer = window.setInterval(() => {
      const current = timeState.current.year
      const next = current + eraStepForYear(current)
      changeTime(next > maximumWorldYear() ? MINIMUM_WORLD_YEAR : Math.min(next, maximumWorldYear()), { mode: 'replace' })
    }, PLAYBACK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [playing, worldReady, followingPlay, inReignScopedPlay, changeTime])

  // Stop continuous reign playback cleanly if the next ruler fails to load.
  useEffect(() => {
    if (inReignMode && reignState.error && playing) setPlaying(false)
  }, [inReignMode, reignState.error, playing])

  // Smooth year-by-year playback scoped to [reignBounds.startYear, reignBounds.endYear],
  // continuing seamlessly into the next ruler on the reign bar whenever one exists.
  const reignPlayRestart = useRef<string | null>(null)
  useEffect(() => {
    if (!reignPlayActive || !worldReady || !reignBounds || !reignContext) {
      if (!inReignScopedPlay) reignPlayRestart.current = null
      return
    }
    const activeKey = reignKey ?? ''
    if (reignPlayRestart.current !== activeKey) {
      reignPlayRestart.current = activeKey
      if (!reignContext.after && reignBounds.startYear < reignBounds.endYear && timeState.current.year >= reignBounds.endYear) {
        changeTime(reignBounds.startYear, { mode: 'replace' })
      }
    }
    const timer = window.setInterval(() => {
      const tick = resolveReignPlayTick(
        timeState.current.year,
        reignBounds.startYear,
        reignBounds.endYear,
        Boolean(reignContext.after),
      )
      if (tick.kind === 'advance-ruler') {
        if (reignContext.after) {
          handleStepReignRef.current?.(reignContext.after, { edge: 'start', keepPlaying: true })
        } else {
          setPlaying(false)
        }
        return
      }
      if (tick.kind === 'stop') {
        setPlaying(false)
        announce(`Reached the end of ${reignContext.person.label}’s reign.`)
        return
      }
      changeTime(tick.year, { mode: 'replace' })
      if (tick.stopAfter) {
        setPlaying(false)
        announce(`Reached the end of ${reignContext.person.label}’s reign.`)
      }
    }, PLAYBACK_INTERVAL_MS)
    return () => window.clearInterval(timer)
    // announce is stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reignPlayActive, inReignScopedPlay, worldReady, reignBounds, reignContext, reignKey, changeTime])

  // While a realm is followed, playback steps from one of its border maps to the next. Each
  // stays until its card and the map have caught up, and then a little longer, so the reader
  // sees every border map whole; it stops on the last, and playing again starts at the first.
  const followStepReady = followingPlay && selectedDetail !== null && !worldFeatureState.loading && !sceneState.refreshing
  useEffect(() => {
    if (!followingPlay || !worldReady || !followYears) return
    if (!followStepReady) return
    const timer = window.setTimeout(() => {
      const next = followYears.find((value) => value > timeState.current.year)
      if (next === undefined) {
        setPlaying(false)
        announce('The last border map of this realm.')
        return
      }
      changeTime(next, { mode: 'replace' })
    }, FOLLOW_LINGER_MS)
    return () => window.clearTimeout(timer)
    // announce is stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followingPlay, worldReady, followYears, followStepReady, year, changeTime])
  // Playing from the last border map starts again at the first.
  const followRestart = useRef(false)
  useEffect(() => {
    if (!followingPlay || !followYears) {
      followRestart.current = false
      return
    }
    if (followRestart.current) return
    followRestart.current = true
    if (!followYears.some((value) => value > timeState.current.year)) changeTime(followYears[0], { mode: 'replace' })
  }, [followingPlay, followYears, changeTime])
  const handleStepBorders = async (step: BordersStep) => {
    const detail = selectedDetail as MapObjectRecord | null
    if (!detail || steppingBorders) return
    const name = detail.name
    const label = formatHistoricalYear(step.year)
    setPlaying(false)
    const select = (featureId: string) => {
      // The point the realm was chosen at still lies inside it; what else is drawn there
      // belongs to the old borders.
      setMapSelectionContext((current) => (current && current.featureId === detail.id ? { ...current, featureId, alsoHere: [] } : null))
      selectWorldFeature(featureId, name, { year: step.year })
      announce(`${name} in ${label}.`)
    }
    if (step.featureId) {
      select(step.featureId)
      return
    }
    setSteppingBorders(true)
    try {
      const { results } = await fetchWorldSearch(name, step.year)
      if (routeReference.current.selection !== featureSelectionFor(detail.id)) return
      const lifespan = realmLifespan(detail)
      const sameRealm = results.filter((result) => result.id.startsWith('territory:') && result.name === name)
      const match = sameRealm.find((result) => {
        const other = realmLifespan(result as unknown as MapObjectRecord)
        return Boolean(other && lifespan && other.startYear === lifespan.startYear && other.endYear === lifespan.endYear)
      }) ?? sameRealm[0]
      if (match && match.id !== detail.id) select(match.id)
      else handleShowPeriod(step.year)
    } catch {
      if (routeReference.current.selection === featureSelectionFor(detail.id)) handleShowPeriod(step.year)
    } finally {
      setSteppingBorders(false)
    }
  }

  // --- a source shown on the map ------------------------------------------------------------
  const rawJourney: EnrichedJourneyView | null = useMemo(() => {
    if (!journeyInput) return null
    // Forward per-link years from Note/Folder SourceItems into locatedByItem so passages
    // carry their Note year directly into buildJourney, then apply any remaining entity-link years.
    const locatedWithYears = journeyInput.locatedByItem.map((located, index) => {
      const itemYear = journeyInput.list.items[index]?.year
      if (located?.year !== undefined || typeof itemYear !== 'number' || !Number.isSafeInteger(itemYear)) return located
      return {
        ...(located ?? { places: [] }),
        year: itemYear,
        yearLabel: formatHistoricalYear(itemYear),
      }
    })
    const built = buildJourney(journeyInput.list, locatedWithYears, route.order, journeyInput.context) as EnrichedJourneyView
    return applySourceItemYears(built, journeyInput.list, route.order)
  }, [journeyInput, route.order])

  // Calm place-first entity mode (or Stops + arrows for verified travel), multi-book anthology
  // switcher (auto-selecting the origin book when arriving from Reading like "← Mark 1:4"), and
  // presence filter ('Likely here' vs 'All mentions').
  const originBookId = useMemo(() => {
    const origin = originOf(route)
    if (origin) {
      if (origin.view !== 'reading') return null
      return extractBookIdFromAddress(origin.address)
        ?? extractBookIdFromAddress(origin.workId)
        ?? extractBookIdFromAddress(route.fromLabel)
        ?? extractBookIdFromAddress(shell.origin?.label)
    }
    return extractBookIdFromAddress(route.fromLabel) ?? extractBookIdFromAddress(shell.origin?.label)
  }, [route, shell.origin?.label])

  const [presenceFilter, setPresenceFilter] = useState<JourneyPresenceFilter>(() => (route.source?.kind === 'entity' ? 'present' : 'all'))
  const allJourneyBooks = useMemo(() => deriveJourneyBooks(rawJourney), [rawJourney])
  const defaultBookId = useMemo(() => {
    if (!rawJourney?.breakLinesAtBookBoundary || allJourneyBooks.length < 2 || !originBookId) return null
    return allJourneyBooks.some((book) => book.id === originBookId) ? originBookId : null
  }, [rawJourney?.breakLinesAtBookBoundary, allJourneyBooks, originBookId])

  const [bookChoice, setBookChoice] = useState<{ key: string | null; bookId: string | null } | null>(null)
  const [lastSpecificBookId, setLastSpecificBookId] = useState<string | null>(null)
  const selectedBookId: string | null = bookChoice && bookChoice.key === shownSourceKey
    ? (bookChoice.bookId && allJourneyBooks.some((book) => book.id === bookChoice.bookId) ? bookChoice.bookId : null)
    : defaultBookId
  const journeyBooks = useMemo(
    () => visibleJourneyBooks(allJourneyBooks, presenceFilter, selectedBookId),
    [allJourneyBooks, presenceFilter, selectedBookId],
  )

  const [viewModeChoice, setViewModeChoice] = useState<{ key: string | null; mode: JourneyViewMode } | null>(null)
  const defaultJourneyViewMode: JourneyViewMode = rawJourney
    ? resolveDefaultJourneyViewMode(rawJourney)
    : (route.source?.kind === 'entity' ? 'places' : 'stops')
  const journeyViewMode: JourneyViewMode = viewModeChoice && viewModeChoice.key === shownSourceKey
    ? viewModeChoice.mode
    : defaultJourneyViewMode

  const [sessionLinesOverride, setSessionLinesOverride] = useState<boolean | null>(null)
  const [graphModeOverride, setGraphModeOverride] = useState<JourneyGraphMode | null>(null)
  const [journeyDrawerExpanded, setJourneyDrawerExpanded] = useState<boolean>(() => initialJourneyDrawerExpanded(route.source))
  const [atlasNoteTab, setAtlasNoteTab] = useState<'note' | 'stops'>('stops')
  const pendingNoteTab = useRef<'note' | 'stops' | null>(null)
  const [inspectedJourneyPlace, setInspectedJourneyPlace] = useState<JourneyPlace | null>(null)
  const [savingJourneyNote, setSavingJourneyNote] = useState(false)

  const previousShownSourceKey = useRef(shownSourceKey)
  useEffect(() => {
    if (previousShownSourceKey.current === shownSourceKey) return
    previousShownSourceKey.current = shownSourceKey
    const source = routeReference.current.source
    arrivalLockedYear.current = typeof routeReference.current.year === 'number'
    setBookChoice(null)
    setLastSpecificBookId(null)
    setViewModeChoice(null)
    setPresenceFilter(source?.kind === 'entity' ? 'present' : 'all')
    setSessionLinesOverride(null)
    setGraphModeOverride(null)
    setJourneyDrawerExpanded(initialJourneyDrawerExpanded(source))
    setInspectedJourneyPlace(null)
    setJourneyYearSettledKey(null)
    setJourneyBootOverdue(false)
    if (source?.kind === 'note') {
      setAtlasNoteTab(pendingNoteTab.current ?? 'stops')
      pendingNoteTab.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownSourceKey])

  const bookFilteredJourney: EnrichedJourneyView | null = useMemo(
    () => (rawJourney ? filterJourneyByBook(rawJourney, selectedBookId) : null),
    [rawJourney, selectedBookId],
  )
  const presenceCounts = useMemo(() => journeyPresenceCounts(bookFilteredJourney), [bookFilteredJourney])
  const journey: EnrichedJourneyView | null = useMemo(
    () => (bookFilteredJourney ? filterJourneyByPresence(bookFilteredJourney, presenceFilter) : null),
    [bookFilteredJourney, presenceFilter],
  )
  const journeyReference = useRef<EnrichedJourneyView | null>(journey)
  journeyReference.current = journey
  journeyTitle.current = journey?.title ?? null
  const selectedStop = journey && typeof route.stop === 'number' && route.stop >= 1 && route.stop <= journey.stops.length ? route.stop : null
  const [storedShowJourneyLines, setStoredShowJourneyLines] = useJourneyLinesPreference()
  const showJourneyLines = resolveShowJourneyLines(journey, sessionLinesOverride, storedShowJourneyLines)
  const effectiveGraphMode: JourneyGraphMode = graphModeOverride ?? resolveDefaultJourneyGraphMode(journey)
  const canSimplify = useMemo(() => journeyCanSimplify(journey), [journey])
  const handleGraphModeChange = (nextMode: JourneyGraphMode) => {
    setGraphModeOverride(nextMode)
    announce(nextMode === 'simplified' ? 'Showing simplified forward route.' : 'Showing full route with every passage and return leg.')
  }
  const handleSelectJourneyBook = (nextBookId: string | null) => {
    if (nextBookId) setLastSpecificBookId(nextBookId)
    else if (selectedBookId) setLastSpecificBookId(selectedBookId)
    setBookChoice({ key: shownSourceKey, bookId: nextBookId })
    if (routeReference.current.stop !== undefined) navigateAtlas({ stop: undefined }, 'replace')
    if (rawJourney && worldReady) {
      const nextBookFiltered = filterJourneyByBook(rawJourney, nextBookId)
      const nextView = filterJourneyByPresence(nextBookFiltered, presenceFilter)
      const frame = journeyArrivalFrame(nextView)
      if (frame) {
        stopFocusZoom.current = null
        requestCamera({ kind: 'frame', bounds: frame.bounds, maxZoom: frame.maxZoom }, JOURNEY_DISC_REACH, { smoothFit: true })
      }
    }
    const label = nextBookId ? allJourneyBooks.find((book) => book.id === nextBookId)?.label ?? nextBookId : 'all books'
    announce(`Showing ${label}.`)
  }
  const handleShowJourneyLinesChange = (next: boolean) => {
    setSessionLinesOverride(next)
    setStoredShowJourneyLines(next)
    if (next && journeyViewMode === 'places') setViewModeChoice({ key: shownSourceKey, mode: 'stops' })
  }
  // When the reader expands the compact journey bar into the docked side panel, re-frame the
  // overview bounds once the panel mounts so eastern stops never stay buried behind the drawer.
  const previousDrawerExpanded = useRef(journeyDrawerExpanded)
  useEffect(() => {
    const wasExpanded = previousDrawerExpanded.current
    previousDrawerExpanded.current = journeyDrawerExpanded
    if (wasExpanded || !journeyDrawerExpanded || detailsPresentation !== 'docked' || !worldReady || selectedStop !== null) return
    const activeJourney = journeyReference.current
    if (!activeJourney) return
    const frame = journeyArrivalFrame(activeJourney)
    if (!frame) return
    const raf = window.requestAnimationFrame(() => {
      stopFocusZoom.current = null
      requestCamera({ kind: 'frame', bounds: frame.bounds, maxZoom: frame.maxZoom, arrival: true }, JOURNEY_DISC_REACH)
    })
    return () => window.cancelAnimationFrame(raf)
    // requestCamera reads refs; journeyReference tracks the latest active journey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journeyDrawerExpanded, detailsPresentation, worldReady])

  // "Hide" on the "Your stops" line takes the stops off the map for this visit; the card keeps
  // listing them.
  const [stopsHidden, setStopsHidden] = useState(false)
  useEffect(() => { setStopsHidden(false) }, [shownSourceKey])
  const journeyMap = useMemo(() => {
    if (!journey || stopsHidden) return null
    const surfaceOptions = {
      activeSurfaceId: activeSurface?.surfaceId ?? null,
      defaultSurfaceId: activeWorld?.defaultSurfaceId ?? 'earth-globe',
      surfaceSpatial: isCustomWorld ? (activeSurface?.spatial ?? null) : null,
    }
    if (journeyViewMode === 'places') {
      return journeyMapData(journey, { ...surfaceOptions, showLines: showJourneyLines, selectedStop, mode: 'places', presenceFilter })
    }
    if (effectiveGraphMode === 'simplified') {
      return journeyMapData(journey, {
        ...surfaceOptions,
        showLines: showJourneyLines,
        selectedStop,
        mode: 'stops',
        presenceFilter,
        graphMode: effectiveGraphMode,
      })
    }
    return journeyMapData(journey, { ...surfaceOptions, showLines: showJourneyLines, selectedStop })
  }, [journey, stopsHidden, showJourneyLines, selectedStop, journeyViewMode, presenceFilter, effectiveGraphMode, activeSurface, activeWorld?.defaultSurfaceId, isCustomWorld])
  const crossSurfaceJump = useMemo(() => {
    if (!journey || !activeSurface) return null
    return crossSurfaceTransitionForStop(
      journey.stops,
      selectedStop,
      activeSurface.surfaceId,
      activeWorld?.defaultSurfaceId ?? 'earth-globe',
    )
  }, [journey, activeSurface, activeWorld?.defaultSurfaceId, selectedStop])
  const inspectedJourneyPlaceState = useAtlasPlace(inspectedJourneyPlace?.kind === 'place' ? inspectedJourneyPlace.id : null)

  // Publish the live Atlas year so links captured into Notes automatically inherit it.
  useEffect(() => {
    setCaptureYearContext(worldReady ? year : null)
    return () => setCaptureYearContext(null)
  }, [worldReady, year])

  // The edition each book's preview lines are read from when a marker is hovered.
  const [previewEditions, setPreviewEditions] = useState<ReadonlyMap<string, string>>(() => new Map())
  useEffect(() => {
    if (!shownSourceKey) return
    let cancelled = false
    preferredEditions()
      .then((editions) => { if (!cancelled) setPreviewEditions(editions) })
      .catch(() => { /* previews show the reference without its text */ })
    return () => { cancelled = true }
  }, [shownSourceKey])
  const journeyPreview = useCallback((stopNumber: number): WorldMapJourneyPreview | null => {
    const view = journeyReference.current
    const stop = view?.stops[stopNumber - 1] as EnrichedJourneyStop | undefined
    const reference = stop?.reference
    if (!stop || !reference) return null
    const placeEntityKey = stop.placeEntityKey ?? stop.place?.entityIds?.[0]
    const subjectEntityKey = stop.subjectEntityKey ?? view?.subjectEntityKey
    const subjectLabel = view?.subjectLabel
    const placeLabel = stop.place?.name
    return {
      title: stop.place?.name ?? stop.label,
      subtitle: stop.place ? null : stop.detail ?? null,
      corpusId: reference.corpusId,
      editionId: reference.editionId || previewEditions.get(reference.workId) || null,
      address: reference.start,
      displayAddress: reference.displayAddress || stop.label,
      ...(subjectEntityKey ? { subjectEntityKey } : {}),
      ...(subjectLabel ? { subjectLabel } : {}),
      ...(placeEntityKey ? { placeEntityKey } : {}),
      ...(placeLabel ? { placeLabel } : {}),
      ...(stop.excerpt ? { excerpt: stop.excerpt } : {}),
    }
  }, [previewEditions])

  // The zoom the last stop focus brought the map to, so the next one can tell whether the
  // reader has zoomed closer since (null after arriving at the whole journey).
  const stopFocusZoom = useRef<number | null>(null)
  // A stop's own place lands exactly in the middle of the open map, where zooming keeps it; a
  // passage naming several places keeps room for the discs at the edges of its frame.
  const focusRoom = (bounds: readonly [number, number, number, number]) => (
    bounds[0] === bounds[2] && bounds[1] === bounds[3] ? undefined : JOURNEY_DISC_REACH
  )
  const [sheetCollapseSignal, setSheetCollapseSignal] = useState(0)

  // The entry is named after the shown source once its title is known.
  useEffect(() => {
    if (!journey || routeReference.current.selection || !routeReference.current.source) return
    onNavigate(routeReference.current, { mode: 'replace', title: journey.title })
    // Only a newly known title re-titles the entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journey?.title])

  // Opened without a camera of its own, the map frames every stop (or the selected one), in
  // the middle of the open map; a journey at one place shows that place in its region. A link
  // from outside to another stop of the source already shown (routeKey) frames that stop. It
  // waits for the world map, which the stops card opens with, so the card (or the phone's
  // sheet) is on screen and measured and no stop is framed under it.
  useEffect(() => {
    if (!journey || !shownSourceKey || !worldReady || pendingJourneyFrame.current !== shownSourceKey) return
    pendingJourneyFrame.current = null
    // A selected map object frames itself instead; custom/planar surfaces frame via their own bounds.
    const firstStopWorld = journey.stops[0]?.worldId ?? null
    if (routeReference.current.selection || isCustomWorld || (firstStopWorld && firstStopWorld !== 'earth')) {
      setArrivedKey(shownSourceKey)
      return
    }
    const focus = selectedStop !== null ? journeyStopFocus(journey, selectedStop) : null
    if (focus) {
      stopFocusZoom.current = focus.zoom
      requestCamera({ kind: 'focus', bounds: focus.bounds, zoom: focus.zoom, arrival: true }, focusRoom(focus.bounds))
      arrivalFor.current = { nonce: cameraNonce.current, key: shownSourceKey }
      return
    }
    stopFocusZoom.current = null
    const frame = journeyArrivalFrame(journey)
    if (frame) {
      requestCamera({ kind: 'frame', bounds: frame.bounds, maxZoom: frame.maxZoom, arrival: true }, JOURNEY_DISC_REACH)
      arrivalFor.current = { nonce: cameraNonce.current, key: shownSourceKey }
    } else setArrivedKey(shownSourceKey)
    // requestCamera reads refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journey, shownSourceKey, routeKey, worldReady])

  // Whenever the reader toggles Books ON or switches to a different book in Reign Mode,
  // smoothly frame the camera to show that book's mapped journey stops in clear view.
  useEffect(() => {
    if (!inReignMode || !journey || !shownSourceKey || !worldReady) return
    if (pendingReignBookFrame.current !== shownSourceKey) return
    pendingReignBookFrame.current = null
    const firstStopWorld = journey.stops[0]?.worldId ?? null
    if (isCustomWorld || (firstStopWorld && firstStopWorld !== 'earth')) return
    const frame = journeyArrivalFrame(journey)
    if (!frame) return
    stopFocusZoom.current = null
    const barRoom = reignBarRoom()
    const room: Readonly<MapPadding> = {
      top: Math.max(JOURNEY_DISC_REACH.top, barRoom?.top ?? 0),
      right: JOURNEY_DISC_REACH.right,
      bottom: JOURNEY_DISC_REACH.bottom,
      left: JOURNEY_DISC_REACH.left,
    }
    requestCamera({ kind: 'frame', bounds: frame.bounds, maxZoom: frame.maxZoom }, room, { smoothFit: true })
    // requestCamera and reignBarRoom read refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inReignMode, journey, shownSourceKey, worldReady, isCustomWorld])

  useEffect(() => {
    if (!deferJourneyMapBoot || shownSourceKey === null) return
    const timer = window.setTimeout(() => setJourneyBootOverdue(true), 6000)
    return () => window.clearTimeout(timer)
  }, [deferJourneyMapBoot, shownSourceKey])

  // Once the deferred journey finishes resolving without locking a route year, stamp the resolved
  // year onto the route if still absent (e.g. undated entity keeping savedTime.year).
  useEffect(() => {
    if (!viewHydrated || deferJourneyMapBoot || typeof routeReference.current.year === 'number') return
    navigateAtlas({ year: timeState.current.year }, 'replace')
  }, [viewHydrated, deferJourneyMapBoot, navigateAtlas])

  // Aim the initial map camera directly at the journey's resolved region when mounting after
  // deferred journey boot so the very first tile fetch already covers the journey's bounds.
  const effectiveInitialCamera = useMemo(() => {
    if (cameraFromHistory.current || !journey) return initialCamera
    const firstStopWorld = journey.stops[0]?.worldId ?? null
    if (isCustomWorld || (firstStopWorld && firstStopWorld !== 'earth')) return initialCamera
    const focus = selectedStop !== null ? journeyStopFocus(journey, selectedStop) : null
    if (focus) return approximateInitialCamera(focus.bounds)
    const frame = journeyArrivalFrame(journey)
    return frame ? approximateInitialCamera(frame.bounds) : initialCamera
  }, [initialCamera, isCustomWorld, journey, selectedStop])

  // From the moment a source is shown until the map has jumped to frame its stops, the map is covered by a
  // line that says what is happening: the finding of the places takes a few seconds, and the unframed globe
  // (clipped by the card) tells the reader nothing. A source reopened on a camera of its own never waits.
  const journeyArriving = !isCustomWorld && !inReignMode && (worldReady || worldStatusState.loading) && shownSourceKey !== null && !journeyState.error && arrivedKey !== shownSourceKey
    && (deferJourneyMapBoot || pendingJourneyFrame.current === shownSourceKey || arrivalFor.current?.key === shownSourceKey)

  // When a journey's stops belong to an installed custom world or specific surface/level,
  // switch the active world context to match once when that source loads.
  const journeyWorldSyncedKey = useRef<string | null>(null)
  useEffect(() => {
    if (!journey || !shownSourceKey || installedWorldsState.worlds.length === 0) return
    if (journeyWorldSyncedKey.current === shownSourceKey) return
    const targetStop = (selectedStop !== null ? journey.stops[selectedStop - 1] : null) ?? journey.stops[0] ?? null
    if (!targetStop) return
    const desiredWorldId = targetStop.worldId ?? null
    const desiredSurfaceId = targetStop.surfaceId ?? null
    if (!desiredWorldId && !desiredSurfaceId) {
      journeyWorldSyncedKey.current = shownSourceKey
      return
    }
    const matchedWorld = (desiredWorldId
      ? installedWorldsState.worlds.find((candidate) => candidate.worldId === desiredWorldId)
      : installedWorldsState.worlds.find((candidate) => candidate.surfaces.some((s) => s.surfaceId === desiredSurfaceId)))
      ?? null
    if (!matchedWorld) return
    journeyWorldSyncedKey.current = shownSourceKey
    const matchedSurface = (desiredSurfaceId
      ? matchedWorld.surfaces.find((candidate) => candidate.surfaceId === desiredSurfaceId)
      : matchedWorld.surfaces.find((candidate) => candidate.surfaceId === matchedWorld.defaultSurfaceId))
      ?? matchedWorld.surfaces[0]
      ?? null
    const matchedLevelId = targetStop.levelId
      ?? matchedSurface?.levels.find((entry) => entry.default)?.levelId
      ?? matchedSurface?.levels[0]?.levelId
      ?? null
    setActiveWorldContext({
      worldId: matchedWorld.worldId,
      surfaceId: matchedSurface?.surfaceId ?? matchedWorld.defaultSurfaceId,
      levelId: matchedLevelId,
    })
  }, [journey, shownSourceKey, selectedStop, installedWorldsState.worlds])
  useEffect(() => {
    if (!journeyArriving || shownSourceKey === null) return
    // A request that is never applied must not keep the map covered.
    const timer = window.setTimeout(() => setArrivedKey(shownSourceKey), 20000)
    return () => window.clearTimeout(timer)
  }, [journeyArriving, shownSourceKey])

  // The time the shown source belongs to when its stops carry no date of their own: a person's
  // or group's era, or the period its book is set in. The panel says so and where it comes from.
  const shownEra = useMemo(
    () => (journey && journeyInput ? journeyEra(journey, { era: journeyInput.era, setting: journeyInput.setting }) : null),
    [journey, journeyInput],
  )

  // A person or group no record dates: the panel says so, and the map keeps the year the reader is at.
  const unknownYears = journey && journeyInput && !shownEra && route.source?.kind === 'entity' && journey.stops.every((stop) => stop.year === undefined)
    ? `Their years are not recorded, so the map stays at ${yearLabel}.`
    : null

  // The year follows a shown source once per history entry: in Time order (or a dated Note /
  // Folder) to its selected or first dated stop; otherwise to the start of its era (shownEra),
  // unless an explicit URL year was already inside that era. Anything else keeps the reader's
  // year. A toast says what moved and offers Undo.
  useEffect(() => {
    if (!journey || !journeyInput || !shownSourceKey) return
    if (inReignMode) {
      setJourneyYearSettledKey(shownSourceKey)
      return
    }
    const appliedKey = `${shownSourceKey}|${journey.order}`
    const applied = readViewState<unknown>(JOURNEY_YEAR_VIEW_KEY)
    const appliedKeys = Array.isArray(applied) ? applied.filter((entry): entry is string => typeof entry === 'string') : []
    if (appliedKeys.includes(appliedKey)) {
      setJourneyYearSettledKey(shownSourceKey)
      return
    }
    writeViewState(JOURNEY_YEAR_VIEW_KEY, [...appliedKeys, appliedKey].slice(-8))
    const firstStopWorld = journey.stops[0]?.worldId ?? null
    if (isCustomWorld || (firstStopWorld && firstStopWorld !== 'earth')) {
      setJourneyYearSettledKey(shownSourceKey)
      return
    }
    let target: number | null = null
    let label = ''
    const preferStopDate = journey.order === 'time' || journey.source.kind === 'note' || journey.source.kind === 'folder'
    if (preferStopDate) {
      const chosen = selectedStop !== null ? journey.stops[selectedStop - 1] : undefined
      const dated = chosen?.year !== undefined ? chosen : journey.stops.find((stop) => stop.year !== undefined)
      if (dated?.year !== undefined) {
        target = dated.year
        label = formatHistoricalYear(dated.year)
      }
    }
    if (target === null && shownEra && !appliedKeys.some((key) => key.startsWith(`${shownSourceKey}|`))) {
      const currentYear = timeState.current.year
      const inside = arrivalLockedYear.current && shownEra.endYear !== null && currentYear >= shownEra.startYear && currentYear <= shownEra.endYear
      if (!inside) {
        target = shownEra.startYear
        label = shownEra.moveLabel
      }
    }
    if (target === null) {
      setJourneyYearSettledKey(shownSourceKey)
      return
    }
    const previous = { ...timeState.current }
    const nextYear = clampYear(target)
    if (nextYear === previous.year && previous.grain === 'year' && typeof routeReference.current.year === 'number') {
      setJourneyYearSettledKey(shownSourceKey)
      return
    }
    setPlaying(false)
    changeTime(nextYear, { mode: 'replace' })
    setJourneyYearSettledKey(shownSourceKey)
    if (nextYear !== previous.year || previous.grain !== 'year') {
      showToast({
        message: `Moved to ${label}`,
        action: {
          label: 'Undo',
          onAct: () => {
            if (!mounted.current) return
            changeTime(previous.year, { grain: previous.grain, offsetMs: previous.offsetMs, mode: 'replace' })
          },
        },
      })
    }
    // clampYear only reads the fixed year domain; timeState is a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journey, journeyInput, shownEra, shownSourceKey, changeTime])

  // Selecting a stop opens its row in the card and brings that stop (never the whole journey)
  // to the middle of the open map at its own zoom; whenever a stop carries a year (in both
  // Note order and Time order), the historical map borders move to that stop's year too. On a
  // phone the sheet folds to its peek so the stop shows above it.
  const selectJourneyStop = (stopNumber: number | null) => {
    const view = journeyReference.current
    if (!view) return
    if (stopNumber === null) {
      if (routeReference.current.stop !== undefined) navigateAtlas({ stop: undefined }, 'push')
      return
    }
    const stop = view.stops[stopNumber - 1]
    if (!stop) return
    setPlaying(false)
    setCustomPlaying(false)
    setSelectedCustomFeature(null)
    cancelBiomeAtLookup()
    setInspectedLiveFeature(null)
    setInspectedJourneyPlace(null)
    setMapSelectionContext(null)
    selectedName.current = null
    let targetSurface = activeSurface
    const targetWorldId = stop.worldId ?? activeWorld?.worldId ?? 'earth'
    const targetWorld = installedWorldsState.worlds.find((candidate) => candidate.worldId === targetWorldId) ?? activeWorld
    const desiredSurfaceId = stop.surfaceId ?? (targetWorld ? targetWorld.defaultSurfaceId : activeSurface?.surfaceId ?? 'earth-globe')
    const desiredLevelId = stop.levelId ?? null
    if (
      targetWorld
      && (targetWorld.worldId !== activeWorld?.worldId
        || desiredSurfaceId !== activeSurface?.surfaceId
        || (desiredLevelId !== null && desiredLevelId !== activeLevelId))
    ) {
      targetSurface = targetWorld.surfaces.find((candidate) => candidate.surfaceId === desiredSurfaceId) ?? targetWorld.surfaces[0] ?? null
      setActiveWorldContext({
        worldId: targetWorld.worldId,
        surfaceId: targetSurface?.surfaceId ?? targetWorld.defaultSurfaceId,
        levelId: desiredLevelId,
      })
    }
    const stopYear = stop.year
    const moveYear = stopYear !== undefined && clampYear(stopYear) !== timeState.current.year
    navigateAtlas({
      stop: stopNumber,
      ...(inReignMode ? {} : { selection: undefined }),
      atlasMode: undefined,
      ...(!inReignMode && moveYear && stopYear !== undefined ? { year: clampYear(stopYear), grain: undefined, offsetMs: undefined } : {}),
    }, 'push')
    if (!wide) setSheetCollapseSignal((value) => value + 1)
    // The map comes to the stop's own zoom, out as well as in, unless the reader has zoomed
    // closer since the last stop: a closer zoom they chose is kept.
    const focus = journeyStopFocus(view, stopNumber, targetSurface && targetWorld && !(targetWorld.worldId === 'earth' && targetSurface.surfaceId === 'earth-globe')
      ? {
          activeSurfaceId: targetSurface.surfaceId,
          defaultSurfaceId: targetWorld.defaultSurfaceId,
          surfaceSpatial: targetSurface.spatial,
        }
      : undefined)
    if (focus) {
      const zoom = cameraReference.current.zoom
      const readerZoomedCloser = stopFocusZoom.current === null ? zoom > focus.zoom : zoom > stopFocusZoom.current + 0.05
      stopFocusZoom.current = readerZoomedCloser ? Math.max(zoom, focus.zoom) : focus.zoom
      requestCamera({ kind: 'focus', bounds: focus.bounds, zoom: focus.zoom, exactZoom: !readerZoomedCloser }, focusRoom(focus.bounds))
    }
    const stopLabel = journeyViewMode === 'stops' && effectiveGraphMode === 'simplified'
      ? simplifyJourneyGraph(view).annotationByStop.get(stopNumber)?.displayLabel ?? String(stopNumber)
      : String(stopNumber)
    announce(`Stop ${stopLabel}: ${stop.label}.`)
  }

  // Read opens the stop's own passage in Reading, stepping through the source with ‹ ›; the
  // entry keeps the stop, so Back returns to it.
  const readJourneyPassage = (passage: JourneyReadable) => {
    const source = routeReference.current.source
    if (!source) return
    if (passage.stop !== null && passage.stop !== routeReference.current.stop) navigateAtlas({ stop: passage.stop }, 'replace')
    shell.openObject(
      { kind: 'passage', corpusId: passage.reference.corpusId, start: passage.reference.start, end: passage.reference.end },
      { source, item: passage.readItem },
    )
  }

  // "About <place>": keeps the journey list mounted underneath as a clean sub-view with an
  // obvious "← Back to <journey>" header inside JourneyPanel rather than replacing the list.
  const openJourneyPlace = (place: JourneyPlace) => {
    setPlaying(false)
    setMapSelectionContext(null)
    setJourneyDrawerExpanded(true)
    if (panelCollapsed) setPanelCollapsed(false)
    if (activeNoteSource) setAtlasNoteTab('stops')
    if (place.kind === 'place') {
      setInspectedJourneyPlace(place)
      requestCamera({
        kind: 'frame',
        bounds: pointBox(place.point[0], place.point[1]),
        maxZoom: frameMaxZoom({ approximate: place.precision === 'approximate' }),
        keepZoom: true,
      })
      announce(`Opened details for ${place.name}.`)
      return
    }
    // A map object a note links opens at the year the link carries.
    setInspectedJourneyPlace(null)
    const stop = journeyReference.current?.stops.find((candidate) => candidate.place?.id === place.id || candidate.cluster.some((member) => member.id === place.id))
    selectWorldFeature(place.id, place.name, { year: stop?.year ?? null })
    frameWhenLoaded(place.id)
  }

  // One-click "Save as journey note": turns the current (optionally filtered) journey into a
  // curated editable Note and opens it in Atlas's unified Note | Stops drawer.
  const saveJourneyAsNote = async () => {
    const current = journeyReference.current
    if (!current || current.stops.length === 0 || savingJourneyNote) return
    setSavingJourneyNote(true)
    try {
      const built = buildJourneyNoteMarkdown(current, {
        defaultYear: shownEra?.startYear ?? year,
        mode: journeyViewMode,
        presenceFilter,
      })
      if (!built.markdown) {
        showToast({ message: 'No stops here could be saved to a note.', tone: 'warning' })
        return
      }
      const created = await createNote({
        title: built.title,
        markdown: built.markdown,
        origin: captureOrigin('atlas', new Date()),
      })
      announceNotebookChange('notes')
      pendingNoteTab.current = 'note'
      setJourneyDrawerExpanded(true)
      setAtlasNoteTab('note')
      if (panelCollapsed) setPanelCollapsed(false)
      navigateAtlas({ source: { kind: 'note', noteId: created.id }, stop: undefined, selection: undefined }, 'push')
      showToast({
        message: `Saved “${built.title}”`,
        action: { label: 'Open in Notes', onAct: () => shell.openObject({ kind: 'note', noteId: created.id }) },
      })
    } catch {
      showToast({ message: 'Could not save this journey to a note. Try again.', tone: 'warning' })
    } finally {
      if (mounted.current) setSavingJourneyNote(false)
    }
  }

  const openJourneyItem = (entry: JourneyNotOnMapEntry) => {
    if (entry.target) shell.openObject(objectRefFromNoteTarget(entry.target))
  }

  const changeJourneyOrder = (order: JourneyOrder) => {
    navigateAtlas({ order, stop: undefined }, 'replace')
    announce(order === 'time' ? 'Showing the stops in time order.' : `Showing the stops in ${journeyReference.current?.orderLabel.toLowerCase() ?? 'their own order'}.`)
  }

  // ✕ on the card: the map shows nothing in order any more. The toast can bring it back.
  const clearJourney = () => {
    const current = routeReference.current
    if (!current.source) return
    const restore: Partial<AppRoute> = { source: current.source, order: current.order, stop: current.stop }
    navigateAtlas({ source: undefined, order: undefined, stop: undefined }, 'replace')
    announce('Cleared the map.')
    // The card and the control that cleared it go away: focus moves to the map itself.
    focusMap()
    showToast({
      message: 'Cleared the map',
      action: {
        label: 'Undo',
        onAct: () => {
          if (mounted.current && !routeReference.current.source) navigateAtlas(restore, 'replace')
        },
      },
    })
  }

  // --- finer time ---------------------------------------------------------------------------
  const selectedFeaturePrecision = typeof selectedDetail?.time?.precision === 'string'
    ? selectedDetail.time.precision
    : typeof scene?.layers.landmarks.features.find((feature) => feature.id === selectedWorldFeatureId)?.properties.precision === 'string'
      ? String(scene.layers.landmarks.features.find((feature) => feature.id === selectedWorldFeatureId)?.properties.precision)
      : null
  const followableGrain = selectedFeaturePrecision && isSubYearGrain(navigableTimeGrain(selectedFeaturePrecision))
    ? navigableTimeGrain(selectedFeaturePrecision)
    : null
  const selectedLandmarkInView = Boolean(selectedWorldFeatureId && scene?.layers.landmarks.features.some((feature) => feature.id === selectedWorldFeatureId))
  const [fineTimeDeclined, setFineTimeDeclined] = useState<string | null>(null)
  const fineTimeOffered = worldReady && !listMode && followableGrain !== null && timeGrain === 'year' && selectedLandmarkInView && fineTimeDeclined !== selectedWorldFeatureId
  const handleFollowFineTime = () => {
    if (!followableGrain) return
    setPlaying(false)
    // The finely dated moment is the place's beginning, or its end when only the end is known
    // (the record's offset belongs to that same date).
    const time = selectedDetail?.time
    const momentYear = typeof time?.startYear === 'number' ? time.startYear : typeof time?.endYear === 'number' ? time.endYear : year
    changeTime(momentYear, { grain: followableGrain, offsetMs: typeof selectedDetail?.time?.offsetMs === 'number' ? selectedDetail.time.offsetMs : 0, mode: 'push' })
    announce(`Following this moment ${grainLabel(followableGrain).toLowerCase()}.`)
  }
  const handleLeaveFineTime = () => {
    changeTime(year, { mode: 'push' })
    announce(`Back to ${formatHistoricalYear(year)}.`)
  }
  // A finer moment is followed only while something dated that finely is on the map.
  useEffect(() => {
    if (!worldReady || !isSubYearGrain(timeGrain) || !scene) return
    const landmarks = scene.layers.landmarks.features ?? []
    const selectedInView = selectedWorldFeatureId != null && landmarks.some((feature) => feature.id === selectedWorldFeatureId)
    const anyFine = landmarks.some((feature) => {
      const precision = typeof feature.properties?.precision === 'string' ? feature.properties.precision : ''
      return isSubYearGrain(navigableTimeGrain(precision))
    })
    if (selectedInView || anyFine) return
    changeTime(year, { mode: 'replace' })
  }, [worldReady, timeGrain, scene, selectedWorldFeatureId, year, changeTime])

  // --- layers ---------------------------------------------------------------------------
  const metaState = useWorldAtlasMeta(worldReady)

  // The layer the Library asked for, shown where (and when) it can be seen: a world-wide layer
  // asked for from close in eases out to a continent around the reader's place, a layer that
  // follows the year opens no earlier than its first records, and the ancient places open on the
  // lands and in the years they are known (atlas-layer-request.ts). It waits for the map's source
  // years, or for the ancient places' extent; a reader who has moved the year meanwhile is left
  // where they are.
  useEffect(() => {
    if (!layerToShow) return
    const asked = layerToShow
    if (asked.request !== 'ancient-places' && !metaState.meta && !metaState.problem) return
    setLayerToShow(null)
    const domains = metaState.meta?.sourceYearDomains
    const context = {
      zoom: asked.camera.zoom,
      year: asked.year,
      firstYears: domains ? { territories: domains.territories.min, settlements: domains.settlements.min, activity: domains.activity.min } : undefined,
    }
    const show = (view: LayerRequestView) => {
      if (!mounted.current || timeState.current.year !== asked.year) return
      if (view.frame) requestCamera({ kind: 'frame', bounds: view.frame, maxZoom: REGION_FRAME_MAX_ZOOM, arrival: true })
      else if (view.zoomOut !== null) requestCamera({ kind: 'camera', camera: { ...asked.camera, zoom: view.zoomOut }, animate: true })
      if (view.year !== null) changeTime(view.year, { mode: 'replace' })
      // The landscapes are a quiet wash under the realms; asked for by name, open ground picks a
      // landscape until the reader turns that off, so a click names what the colour is.
      if (asked.request === 'biomes' && environmentInstalled) {
        setMapLens('landscapes')
        announce('Clicking open ground now picks a landscape. Places and cities still come first.')
      }
    }
    if (asked.request !== 'ancient-places') {
      show(layerRequestView(asked.request, context))
      return
    }
    setFindingAncientPlaces(true)
    fetchAncientPlacesExtent()
      .then(({ extent }) => {
        const ancientPlaces: AncientPlacesView | null = extent ? { bounds: extent.bounds, years: extent.years } : null
        show(layerRequestView('ancient-places', { ...context, ancientPlaces }))
      })
      .catch(() => show(layerRequestView('ancient-places', { ...context, ancientPlaces: null })))
      .finally(() => { if (mounted.current) setFindingAncientPlaces(false) })
    // requestCamera reads refs and the current layout only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerToShow, metaState.meta, metaState.problem, changeTime, environmentInstalled, announce])

  const lastMappedYear = metaState.meta?.sourceYearDomains.territories.max ?? null
  const landUseSliceCount = metaState.meta?.sourceYearDomains.landUseSlices.length ?? 0
  const settlementAvailabilityValue = metaState.meta?.metadata.settlementPackAvailability
  const settlementPackAvailability: SettlementPackAvailability | null = (
    settlementAvailabilityValue === 'installed'
    || settlementAvailabilityValue === 'not-installed'
    || settlementAvailabilityValue === 'unavailable'
  )
    ? settlementAvailabilityValue
    : metaState.meta?.metadata.settlementPackInstalled === true
      ? 'installed'
      : metaState.meta?.metadata.settlementPackInstalled === false
        ? 'not-installed'
        : null

  const layerOfFeature = (featureId: string | null): WorldLayerId | null => {
    if (!featureId) return null
    if (featureId.startsWith('territory:') || featureId.startsWith('country:')) return 'territories'
    if (featureId.startsWith('settlement:')) return 'settlements'
    if (featureId.startsWith('biome:')) return 'biomes'
    if (featureId.startsWith('landuse:')) return 'landuse'
    if (featureId.startsWith('periodlanduse:')) return 'periodlanduse'
    if (featureId.startsWith('landmark:') || featureId.startsWith('pleiades:')) return 'landmarks'
    if (featureId.startsWith('activity:')) return 'activity'
    return null
  }

  const handleMapLensChange = (nextLens: MapLens) => {
    if (nextLens === mapLens) return
    if (nextLens === 'landscapes') {
      if (!environmentInstalled) return
      setWorldLayerVisibility((current) => ({ ...current, biomes: true }))
      if ((layerOpacity.biomes ?? 1) <= LABEL_INK_FLOOR) {
        setLayerOpacity((current) => ({ ...current, biomes: DEFAULT_WORLD_LAYER_STRENGTHS.biomes ?? 0.84 }))
      }
      setMapLens('landscapes')
      announce('Clicking open ground now picks a landscape. Places and cities still come first.')
      return
    }
    setMapLens('history')
    if (selectedWorldFeatureId?.startsWith('biome:')) clearSelection()
    announce('Clicking open ground picks a realm again.')
  }

  // Without Living landscapes the landscape choice cannot apply.
  useEffect(() => {
    if (environmentInstalled || mapLens !== 'landscapes') return
    cancelBiomeAtLookup()
    setMapLens('history')
    // cancelBiomeAtLookup only touches refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentInstalled, mapLens])

  const handleToggleWorldLayer = (layerId: WorldLayerId, visible: boolean) => {
    setWorldLayerVisibility((current) => ({ ...current, [layerId]: visible }))
    if (!visible && layerOfFeature(selectedWorldFeatureId) === layerId) clearSelection()
    if (layerId === 'biomes' && !visible && mapLens === 'landscapes') setMapLens('history')
    announce(`${visible ? 'Showing' : 'Hiding'} ${WORLD_LAYERS.find((layer) => layer.id === layerId)?.label ?? layerId}.`)
  }

  const handleWorldLayerOpacityChange = (layerId: WorldLayerId, opacity: number) => {
    setLayerOpacity((current) => ({ ...current, [layerId]: opacity }))
    if (opacity <= LABEL_INK_FLOOR && layerOfFeature(selectedWorldFeatureId) === layerId) clearSelection()
    if (layerId === 'biomes' && opacity <= LABEL_INK_FLOOR && mapLens === 'landscapes') handleMapLensChange('history')
  }

  const handleToggleBookPlaces = (enabled: boolean) => {
    setLayerVisibility((current) => ({ ...current, [BOOK_PLACES_LAYER_ID]: enabled }))
    if (!enabled && selectedPlaceId) clearSelection()
    announce(enabled ? 'Showing the places from your books.' : 'Hiding the places from your books.')
  }

  const handleToggleLiveDetail = (enabled: boolean) => {
    setLayerVisibility((current) => ({ ...current, [OHM_LAYER_ID]: enabled }))
    const offlineOhm = liveLayer?.mode === 'offline'
    if (enabled && !offlineOhm && onlineMapTilesAllowed && liveLayer?.status !== 'online') recheckLiveLayer()
    if (!enabled) setInspectedLiveFeature(null)
    if (offlineOhm) {
      announce(enabled ? 'Offline OpenHistoricalMap detail is on.' : 'Offline OpenHistoricalMap detail is off.')
    } else {
      announce(enabled ? 'Live historical detail is on. It uses the internet.' : 'Live historical detail is off. Your own maps keep working.')
    }
  }

  const handleToggleMapArt = (on: boolean) => {
    setLayerVisibility((current) => withMapArtOn(current, on))
    announce(`${on ? 'Showing' : 'Hiding'} the ${MAP_ART_LABEL.toLowerCase()}.`)
  }

  const handleToggleMapArtPart = (part: MapArtPart, on: boolean) => {
    setLayerVisibility((current) => withMapArtPart(current, part, on))
    announce(`${on ? 'Showing' : 'Hiding'} ${MAP_ART_PART_LABELS[part].toLowerCase()} art.`)
  }

  const handleToggleAtlasCraft = (key: AtlasCraftSettingKey, on: boolean) => {
    setAtlasCraft((current) => normalizeAtlasCraftSettings({ ...current, [key]: on }))
    announce(`${on ? 'Showing' : 'Hiding'} ${ATLAS_CRAFT_LABELS[key].toLowerCase()}.`)
  }

  // --- backgrounds ---------------------------------------------------------------------------
  const activeBasemap = worldBasemapStyle(basemapId)
  const backgroundSources = useMemo(() => backgroundMapState.catalog?.sources ?? [], [backgroundMapState.catalog])
  const [mapPackBusy, setMapPackBusy] = useState(false)
  const [mapPackProblem, setMapPackProblem] = useState<string | null>(null)
  const [mapLayerProblems, setMapLayerProblems] = useState<Readonly<Record<string, string>>>({})
  const dismissedMapLayerProblems = useRef(new Set<string>())
  const activeFoundation = useMemo(
    () => backgroundSources.find((source) => source.id === backgroundMaps.foundationId && source.type === 'raster') ?? null,
    [backgroundSources, backgroundMaps.foundationId],
  )
  // The engraved map art: the reader's choices, and the parts the map actually draws (none
  // while it is off, without the installed pack, or under a photo foundation; the decorations
  // only while one is drawn in the view). The key, the credits and the List claim only these.
  const mapArtChoices = readMapArtChoices(layerVisibility)
  const mapArtInstalled = mapArtMeta?.available === true
  const decorationsAvailable = settlementArt?.available === true && settlementArt.decorations.length > 0
  const mapArtParts = shownMapArtParts(mapArtChoices, mapArtInstalled && activeFoundation === null, { decorationsAvailable: decorationsAvailable && decorationsDrawn })
  const decorationBuild = settlementArt?.buildFingerprint ?? null
  const decorationRules = settlementArt?.decorations
  const mapDecorations = useMemo(
    () => (decorationsAvailable && decorationBuild && decorationRules ? { buildFingerprint: decorationBuild, rules: decorationRules } : null),
    [decorationsAvailable, decorationBuild, decorationRules],
  )
  const decorationCredits: readonly SettlementArtSource[] = mapArtParts.includes('decor') && settlementArt?.decorationCredit ? [settlementArt.decorationCredit] : []
  const activeTerrain = useMemo(
    () => backgroundMaps.terrainEnabled ? backgroundSources.find((source) => source.type === 'raster-dem') ?? null : null,
    [backgroundSources, backgroundMaps.terrainEnabled],
  )
  const activeEnvironmentLayers = useMemo(
    () => backgroundSources
      .filter((source) => source.type === 'raster' && backgroundMaps.environmentVisibility[source.id] === true)
      .map((source) => backgroundSourceAtSelectedDate(source, backgroundMaps.sourceDates)),
    [backgroundSources, backgroundMaps.environmentVisibility, backgroundMaps.sourceDates],
  )
  const comparisonSource = useMemo(
    () => backgroundMaps.comparison
      ? backgroundSources.find((source) => source.id === backgroundMaps.comparison?.sourceId && source.type === 'raster') ?? null
      : null,
    [backgroundSources, backgroundMaps.comparison],
  )
  const activeComparison = useMemo(
    () => backgroundMaps.comparison && comparisonSource
      ? { source: backgroundSourceAtSelectedDate(comparisonSource, backgroundMaps.sourceDates), mode: backgroundMaps.comparison.mode, position: backgroundMaps.comparison.position }
      : null,
    [backgroundMaps.comparison, backgroundMaps.sourceDates, comparisonSource],
  )
  // A saved source that is no longer offered falls back instead of breaking the map.
  useEffect(() => {
    if (backgroundSources.length === 0) return
    const sourceById = new Map(backgroundSources.map((source) => [source.id, source]))
    setBackgroundMaps((current) => {
      const foundation = current.foundationId === 'local-atlas' || sourceById.get(current.foundationId)?.type === 'raster'
        ? current.foundationId
        : sourceById.get(DEFAULT_BACKGROUND_MAP_SELECTION.foundationId)?.type === 'raster'
          ? DEFAULT_BACKGROUND_MAP_SELECTION.foundationId
          : 'local-atlas'
      const environmentVisibility = Object.fromEntries(Object.entries(current.environmentVisibility).filter(([sourceId]) => sourceById.get(sourceId)?.type === 'raster'))
      const sourceDates = Object.fromEntries(Object.entries(current.sourceDates).filter(([sourceId, date]) => {
        const source = sourceById.get(sourceId)
        return Boolean(source && selectedBackgroundSourceDate(source, current.sourceDates) === date)
      }))
      const comparison = current.comparison && sourceById.get(current.comparison.sourceId)?.type === 'raster' ? current.comparison : null
      const next = { ...current, foundationId: foundation, environmentVisibility, sourceDates, comparison }
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
  }, [backgroundSources])

  const handleBackgroundSelectionChange = (next: BackgroundMapSelection) => {
    // Only a changed source gets a retry boundary: toggling one layer must not bring back a
    // dismissed failure of another that did not change.
    const changedSourceIds = changedBackgroundSourceIds(backgroundMaps, next, backgroundSources)
    for (const sourceId of changedSourceIds) dismissedMapLayerProblems.current.delete(sourceId)
    if (changedSourceIds.size > 0) {
      setMapLayerProblems((current) => Object.fromEntries(Object.entries(current).filter(([sourceId]) => !changedSourceIds.has(sourceId))))
    }
    setBackgroundMaps(next)
  }
  const handleMapSourceError = (sourceId: string) => {
    if (dismissedMapLayerProblems.current.has(sourceId)) return
    const source = backgroundSources.find((candidate) => candidate.id === sourceId)
    setMapLayerProblems((current) => current[sourceId]
      ? current
      : { ...current, [sourceId]: `${source?.label ?? 'This map source'} could not load in this area. Saved areas and your own map remain available.` })
  }
  const handleDismissMapSourceProblem = (sourceId: string) => {
    dismissedMapLayerProblems.current.add(sourceId)
    setMapLayerProblems((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== sourceId)))
  }
  const handleSaveBackgroundArea = async (source: BackgroundMapSource) => {
    const bounds = viewportReport?.bounds ?? sceneViewport
    const visibleZoom = viewportReport?.camera.zoom ?? initialCamera.zoom
    const maxZoom = Math.min(source.maxZoom, Math.max(source.minZoom, Math.floor(visibleZoom) + 2))
    const minZoom = Math.max(source.minZoom, maxZoom - 8)
    const sourceDate = selectedBackgroundSourceDate(source, backgroundMaps.sourceDates)
    setMapPackBusy(true)
    setMapPackProblem(null)
    try {
      await createBackgroundMapPack({ sourceId: source.id, label: `${source.label}${sourceDate ? ` (${sourceDate})` : ''} · Visible area`, date: sourceDate, bounds, minZoom, maxZoom })
      backgroundMapState.refresh()
      announce(`Saving ${source.label} for offline use in the visible area.`)
    } catch (error) {
      const message = (error as Error & { problem?: { message?: string } }).problem?.message ?? (error instanceof Error ? error.message : String(error))
      setMapPackProblem(message)
    } finally {
      setMapPackBusy(false)
    }
  }
  const handleBackgroundPackAction = async (pack: BackgroundMapPack, action: 'pause' | 'resume' | 'remove') => {
    setMapPackBusy(true)
    setMapPackProblem(null)
    try {
      await changeBackgroundMapPack(pack.id, action)
      backgroundMapState.refresh()
      announce(action === 'remove' ? `Removed ${pack.label}.` : `${action === 'pause' ? 'Paused' : 'Resumed'} ${pack.label}.`)
    } catch (error) {
      const message = (error as Error & { problem?: { message?: string } }).problem?.message ?? (error instanceof Error ? error.message : String(error))
      setMapPackProblem(message)
    } finally {
      setMapPackBusy(false)
    }
  }

  // --- presets ------------------------------------------------------------------------------
  const [userPresets, setUserPresets] = useState<readonly LayerPreset[]>([])
  const [savingPreset, setSavingPreset] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetchAtlasLayerPresets()
      .then(({ atlasLayerPresets }) => {
        if (cancelled || !atlasLayerPresets) return
        setUserPresets(atlasLayerPresets.map((preset) => ({
          id: preset.id,
          label: preset.label,
          builtIn: false,
          state: {
            visibility: preset.state.visibility as Readonly<Partial<Record<WorldLayerId, boolean>>>,
            strengths: preset.state.strengths as Readonly<Partial<Record<WorldLayerId, number>>>,
            blends: Object.fromEntries(Object.entries(preset.state.blends).map(([layerId, blend]) => [layerId, normalizedBlend(blend)])),
            contextEnabled: preset.state.contextEnabled,
            terrainOn: preset.state.terrainOn,
            satelliteOn: preset.state.satelliteOn,
            ...(typeof preset.state.terrainStrength === 'number' ? { terrainStrength: preset.state.terrainStrength } : {}),
            ...(typeof preset.state.terrainExaggeration === 'number' ? { terrainExaggeration: preset.state.terrainExaggeration } : {}),
          },
        })))
      })
      .catch(() => { /* presets unavailable: the built-in ones stand alone */ })
    return () => { cancelled = true }
  }, [])
  const satelliteSource = backgroundSources.find((source) => FOUNDATION_IDS.has(source.id)) ?? null
  const terrainSource = backgroundSources.find((source) => source.category === 'terrain') ?? null
  const terrainOpacityKey = terrainSource?.id ?? DEFAULT_TERRAIN_SOURCE_ID
  const studioState: LayerStudioState = {
    visibility: worldLayerVisibility,
    strengths: {
      landuse: layerOpacity.landuse ?? DEFAULT_WORLD_LAYER_STRENGTHS.landuse ?? 1,
      territories: layerOpacity.territories ?? DEFAULT_WORLD_LAYER_STRENGTHS.territories ?? 1,
      settlements: layerOpacity.settlements ?? DEFAULT_WORLD_LAYER_STRENGTHS.settlements ?? 1,
      activity: layerOpacity.activity ?? DEFAULT_WORLD_LAYER_STRENGTHS.activity ?? 1,
      landmarks: layerOpacity.landmarks ?? DEFAULT_WORLD_LAYER_STRENGTHS.landmarks ?? 1,
      biomes: layerOpacity.biomes ?? DEFAULT_WORLD_LAYER_STRENGTHS.biomes ?? 0.5,
      periodlanduse: layerOpacity.periodlanduse ?? DEFAULT_WORLD_LAYER_STRENGTHS.periodlanduse ?? 0.55,
    },
    blends: layerBlends,
    contextEnabled: bookPlacesEnabled,
    terrainOn: backgroundMaps.terrainEnabled,
    satelliteOn: backgroundMaps.foundationId !== 'local-atlas',
    terrainStrength: layerOpacity[terrainOpacityKey] ?? DEFAULT_TERRAIN_OPACITY,
    terrainExaggeration: backgroundMaps.terrainExaggeration,
  }
  const allPresets: readonly LayerPreset[] = [...BUILT_IN_PRESETS, ...userPresets]
  const canResetStudioDefaults = Boolean(
    !isDefaultStudioState(studioState)
    || activeBasemap.id !== DEFAULT_WORLD_BASEMAP_ID
    || todayReferenceBorders
    || includeUndatedPlaces
    || traceColor !== null
    || mapLens !== 'history'
    || ohmEnabled
    || backgroundMaps.comparison !== null
    || Object.values(backgroundMaps.environmentVisibility).some(Boolean)
    || ATLAS_CRAFT_SETTING_KEYS.some((key) => atlasCraft[key] !== DEFAULT_ATLAS_CRAFT_SETTINGS[key]),
  )
  const handleApplyPreset = (preset: LayerPreset) => {
    const presetBiomeStrength = preset.state.strengths.biomes ?? layerOpacity.biomes
    if (mapLens === 'landscapes' && !landscapeLensHasSelectableGround(environmentInstalled, isWorldLayerVisible('biomes', preset.state.visibility), presetBiomeStrength)) {
      setMapLens('history')
      if (selectedWorldFeatureId?.startsWith('biome:')) clearSelection()
    }
    setWorldLayerVisibility(preset.state.visibility)
    setLayerOpacity((current) => ({
      ...current,
      ...preset.state.strengths,
      ...(typeof preset.state.terrainStrength === 'number'
        ? { [terrainOpacityKey]: preset.state.terrainStrength }
        : {}),
    }))
    setLayerBlends(preset.state.blends)
    if (preset.state.contextEnabled !== bookPlacesEnabled) handleToggleBookPlaces(preset.state.contextEnabled)
    setBackgroundMaps((current) => ({
      ...current,
      terrainEnabled: preset.state.terrainOn,
      ...(typeof preset.state.terrainExaggeration === 'number'
        ? { terrainExaggeration: preset.state.terrainExaggeration }
        : {}),
      foundationId: preset.state.satelliteOn ? (satelliteSource?.id ?? current.foundationId) : 'local-atlas',
    }))
    if (preset.id === 'calm-atlas') {
      setBasemapId(DEFAULT_WORLD_BASEMAP_ID)
      setAtlasCraft(normalizeAtlasCraftSettings(DEFAULT_ATLAS_CRAFT_SETTINGS))
    }
    announce(`Applied the ${preset.label} preset.`)
  }
  const handleResetStudioDefaults = () => {
    handleApplyPreset(DEFAULT_STUDIO_PRESET)
    setTodayReferenceBorders(false)
    setIncludeUndatedPlaces(false)
    setTraceColor(null)
    if (mapLens !== 'history') handleMapLensChange('history')
    if (ohmEnabled) handleToggleLiveDetail(false)
    setBackgroundMaps({ ...DEFAULT_BACKGROUND_MAP_SELECTION })
    setLayerOpacity({ ...DEFAULT_ATLAS_LAYER_OPACITY })
    announce('Reset map studio to defaults.')
  }
  // A lock, not only state: two submits can land in one tick, and saving the same name twice
  // must update that preset rather than make a twin.
  const savePresetLock = useRef(false)
  const handleSavePreset = async (name: string) => {
    if (savePresetLock.current) return
    savePresetLock.current = true
    setSavingPreset(true)
    const existing = userPresets.find((entry) => entry.label === name)
    const saved: LayerPreset = existing
      ? { ...existing, state: studioState }
      : { id: `user-${globalThis.crypto?.randomUUID?.() ?? String(Date.now())}`, label: name, builtIn: false, state: studioState }
    const nextUserPresets = existing ? userPresets.map((entry) => (entry.label === name ? saved : entry)) : [...userPresets, saved]
    try {
      await saveAtlasLayerPresets(nextUserPresets.map((entry) => ({ id: entry.id, label: entry.label, state: entry.state })))
      setUserPresets(nextUserPresets)
      showToast({ message: PRESET_SAVED_TOAST_MESSAGE, action: { label: 'Apply', onAct: () => handleApplyPreset(saved) } })
    } catch {
      showToast({ message: 'Saving the preset failed. Try again.', tone: 'warning' })
    } finally {
      savePresetLock.current = false
      setSavingPreset(false)
    }
  }

  // Historical years show today's national lines only when the reader asks; today, and the
  // years after the last mapped one, always show them (mockup 11).
  const presentYear = maximumWorldYear()
  const modernBordersVisible = modernBordersAllowed(year, lastMappedYear, todayReferenceBorders, presentYear)
  const modernBordersAlwaysShown = modernBordersAllowed(year, lastMappedYear, false, presentYear)
  const layerSourceLines: Record<WorldLayerId, string> = {
    territories: 'Historical states from the Cliopatria reconstruction. After the last mapped year this becomes today’s countries.',
    settlements: settlementPackAvailability === 'installed'
      ? 'Year-aware cities and capitals from historical place, population, and capital records.'
      : 'Download Cities through time in Library to show year-aware cities and capitals.',
    landuse: landUseSliceCount > 0
      ? `Drawn from the nearest of ${landUseSliceCount} published maps.`
      : 'Drawn from the nearest published map.',
    activity: 'Dated finds from published radiocarbon records, grouped by year and place.',
    landmarks: statusState.status?.historicalMap === true
      ? 'Notable places from a worldwide selection, plus ancient sites from Pleiades.'
      : 'Notable places from a worldwide selection.',
    biomes: 'Today’s ecoregions from RESOLVE, never a reconstruction of past vegetation.',
    periodlanduse: 'Cropland, grazing, and towns from the nearest published HYDE estimate.',
  }

  // --- reign mode actions -----------------------------------------------------------------
  const handleExploreReign = useCallback((personId: string, officeId: string) => {
    setPlaying(false)
    setFollowedRealm(null)
    setReignDetailsOpen(false)
    setReignShowingRealmInspector(false)
    setReignCompareStart(false)
    setReignBaselineGeoJson(null)
    setReignTimelineScope('reign')
    appliedReignArrivalKey.current = null
    if (
      selectedWorldFeatureId
      && (selectedWorldFeatureId.startsWith('territory:') || selectedWorldFeatureId.startsWith('country:'))
    ) {
      const detailMatches = selectedDetail && selectedDetail.id === selectedWorldFeatureId
      const wikidataMatch = detailMatches ? selectedDetail.links?.wikidata?.match(/\/(Q\d+)$/u)?.[1] ?? null : null
      const win = detailMatches ? bordersWindow(selectedDetail as MapObjectRecord) : null
      setReignOriginRealm({
        personId,
        featureId: selectedWorldFeatureId,
        name: (detailMatches ? selectedDetail.name : null) ?? selectedName.current ?? 'Selected realm',
        wikidataId: wikidataMatch,
        startYear: win?.startYear ?? (detailMatches ? selectedDetail.time?.startYear ?? null : null),
        endYear: win?.endYear ?? (detailMatches ? selectedDetail.time?.endYear ?? null : null),
        bbox: detailMatches ? detailBox(selectedDetail) : null,
        borderVersions: detailMatches ? (selectedDetail.borderVersions ?? []) : [],
      })
    } else {
      setReignOriginRealm(null)
    }
    navigateAtlas({
      reign: personId,
      reignOffice: officeId,
      source: undefined,
      order: undefined,
      stop: undefined,
      atlasMode: undefined,
    }, 'push')
  }, [selectedWorldFeatureId, selectedDetail, navigateAtlas])

  const handleSwitchReignOffice = useCallback((officeId: string) => {
    if (!activeReignId || !officeId || officeId === reignContext?.office.id) return
    setPlaying(false)
    setFollowedRealm(null)
    setReignShowingRealmInspector(false)
    setReignCompareStart(false)
    setReignBaselineGeoJson(null)
    setReignTimelineScope('reign')
    appliedReignArrivalKey.current = null
    navigateAtlas({
      reign: activeReignId,
      reignOffice: officeId,
      source: undefined,
      order: undefined,
      stop: undefined,
    }, 'push')
    const targetRealm = reignContext?.otherRealms?.find((entry) => entry.officeId === officeId)
    if (targetRealm) announce(`Following ${reignContext?.person.label ?? 'ruler'} as ${targetRealm.officeLabel}.`)
  }, [activeReignId, reignContext, navigateAtlas, announce])

  const handleStepReign = useCallback((
    neighbor: ReignNeighbor,
    options?: { edge?: 'start' | 'end' | 'mid'; keepPlaying?: boolean },
  ) => {
    const officeId = reignContext?.office.id ?? activeReignOffice
    const edge = options?.edge ?? 'start'
    const keepPlaying = options?.keepPlaying === true
    pendingReignStepEdge.current = edge
    pendingReignKeepPlaying.current = keepPlaying
    if (!keepPlaying) setPlaying(false)
    setFollowedRealm(null)
    setReignShowingRealmInspector(false)
    setReignCompareStart(false)
    setReignBaselineGeoJson(null)
    setReignTimelineScope('reign')
    appliedReignArrivalKey.current = null
    const nextYear = edge === 'end'
      ? (neighbor.end?.year ?? neighbor.start?.year)
      : (neighbor.start?.year ?? neighbor.end?.year)
    navigateAtlas({
      reign: neighbor.id,
      ...(officeId ? { reignOffice: officeId } : {}),
      ...(typeof nextYear === 'number' ? { year: clampYear(nextYear), grain: undefined, offsetMs: undefined } : {}),
      source: undefined,
      order: undefined,
      stop: undefined,
    }, keepPlaying ? 'replace' : 'push')
    announce(`Showing the reign of ${neighbor.label}.`)
    // clampYear reads fixed domain constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeReignOffice, reignContext?.office.id, navigateAtlas, announce])
  handleStepReignRef.current = handleStepReign

  const handleToggleReignBooks = useCallback(() => {
    if (!reignContext || reignContext.books.length === 0) return
    if (reignBooksActive) {
      pendingReignBookFrame.current = null
      navigateAtlas({ source: undefined, order: undefined, stop: undefined }, 'replace')
      announce('Hiding book places on the map.')
      return
    }
    const primary = primaryReignBook(reignContext.books)
    if (!primary) return
    const nextSource: SourceRef = { kind: 'entity', entityId: primary.id }
    pendingReignBookFrame.current = serializeSource(nextSource)
    navigateAtlas({ source: nextSource, order: undefined, stop: undefined }, 'replace')
    announce(`Showing book mentions for ${reignContext.person.label} on the map.`)
  }, [reignContext, reignBooksActive, navigateAtlas, announce])

  const handleSelectReignBook = useCallback((entityId: string) => {
    if (!reignContext) return
    const nextSource: SourceRef = { kind: 'entity', entityId }
    pendingReignBookFrame.current = serializeSource(nextSource)
    navigateAtlas({ source: nextSource, order: undefined, stop: undefined }, 'replace')
    const chosen = reignContext.books.find((book) => book.id === entityId)
    const label = chosen ? (reignWorkTitles.get(chosen.workId) ?? chosen.label) : 'selected book'
    announce(`Showing ${label} on the map.`)
  }, [reignContext, reignWorkTitles, navigateAtlas, announce])

  const handleToggleReignBookOnMap = useCallback((entityId: string) => {
    if (activeReignBookEntityId === entityId) {
      pendingReignBookFrame.current = null
      navigateAtlas({ source: undefined, order: undefined, stop: undefined }, 'replace')
      announce('Hiding book places on the map.')
      return
    }
    handleSelectReignBook(entityId)
  }, [activeReignBookEntityId, navigateAtlas, handleSelectReignBook, announce])

  // Clicking a border snapshot pill updates the year, realm polygon, and smoothly frames the
  // newly active territory so both expansions and contractions stay cleanly centered in view.
  const handleJumpToReignSnapshot = useCallback((snapshot: ReignRealmSnapshot) => {
    setPlaying(false)
    setReignShowingRealmInspector(false)
    const targetYear = reignBounds
      ? Math.min(reignBounds.endYear, Math.max(reignBounds.startYear, snapshot.startYear))
      : snapshot.startYear
    const nextSelection = featureSelectionFor(snapshot.id)
    selectedName.current = snapshot.name || reignContext?.realm?.name || null
    navigateAtlas({
      year: clampYear(targetYear),
      grain: undefined,
      offsetMs: undefined,
      ...(nextSelection ? { selection: nextSelection } : {}),
    }, 'replace')
    frameReignSnapshot(snapshot, targetYear, { smooth: true })
    announce(`Showing borders in ${formatHistoricalYear(targetYear)}.`)
    // clampYear and frameReignSnapshot read stable refs/constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reignBounds, reignContext, orderedReignSnapshots, reignOriginRealm, reignPins, navigateAtlas, announce])

  const handleJumpToNearestMappedBorders = useCallback((nearest: ReignNearestSnapshot) => {
    setPlaying(false)
    setReignTimelineScope('world')
    const nextSelection = featureSelectionFor(nearest.id)
    selectedName.current = nearest.name
    navigateAtlas({
      year: clampYear(nearest.year),
      grain: undefined,
      offsetMs: undefined,
      ...(nextSelection ? { selection: nextSelection } : {}),
    }, 'replace')
    const targetBox = sanitizeFrameBounds(nearest.bbox, reignPins) ?? nearest.bbox
    if (targetBox) {
      requestCamera(
        {
          kind: 'frame',
          bounds: targetBox,
          maxZoom: frameMaxZoom({ featureId: nearest.id }),
        },
        reignBarRoom(),
        { smoothFit: true },
      )
    }
    announce(`Showing ${nearest.name} in ${formatHistoricalYear(nearest.year)}.`)
    // clampYear, reignBarRoom, and requestCamera read stable refs/constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigateAtlas, announce, reignPins])

  const handleFocusReignLocation = useCallback((location: { label: string; subtitle?: string; longitude: number; latitude: number }) => {
    requestCamera({
      kind: 'focus',
      bounds: pointBox(location.longitude, location.latitude),
      zoom: 6.5,
    })
    announce(location.subtitle ? `${location.label}: ${location.subtitle}.` : `${location.label}.`)
    // requestCamera reads stable refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announce])

  const handleExitReignMode = useCallback(() => {
    setPlaying(false)
    setReignDetailsOpen(false)
    setReignShowingRealmInspector(false)
    setReignCompareStart(false)
    setReignBaselineGeoJson(null)
    setReignTimelineScope('reign')
    appliedReignArrivalKey.current = null
    const clearReignBook = activeReignBookEntityId !== null
    navigateAtlas({
      reign: undefined,
      reignOffice: undefined,
      ...(clearReignBook ? { source: undefined, order: undefined, stop: undefined } : {}),
    }, 'push')
    announce('Exited reign mode.')
  }, [activeReignBookEntityId, navigateAtlas, announce])

  const handleSelectTimelineSnapshotStep = useCallback((step: WorldTimelineReignSnapshotStep) => {
    setPlaying(false)
    setReignShowingRealmInspector(false)
    const matching = orderedReignSnapshots.find((snapshot) => snapshot.id === step.id)
    const nextSelection = matching ? featureSelectionFor(matching.id) : featureSelectionFor(step.id)
    selectedName.current = matching?.name || step.name || reignContext?.realm?.name || null
    navigateAtlas({
      year: clampYear(step.year),
      grain: undefined,
      offsetMs: undefined,
      ...(nextSelection ? { selection: nextSelection } : {}),
    }, 'replace')
    if (matching) frameReignSnapshot(matching, step.year, { smooth: true })
    else if (nextSelection) {
      pendingFrame.current = nextSelection
      pendingFrameSmooth.current = true
    }
    announce(`Showing borders in ${formatHistoricalYear(step.year)}.`)
    // clampYear and frameReignSnapshot read stable refs/constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderedReignSnapshots, reignContext, reignOriginRealm, reignPins, navigateAtlas, announce])

  const timelineReignRange: WorldTimelineReignRange | null = inReignMode && reignContext && reignBounds ? {
    startYear: reignBounds.startYear,
    endYear: reignBounds.endYear,
    label: reignContext.person.label,
    snapshotYears: reignSnapshotTicks,
    snapshotSteps: reignSnapshotSteps,
    areaDeltaLabel: reignSnapshotSummary.areaDeltaLabel ?? undefined,
    caption: reignSnapshotSummary.timelineCaption,
    scope: reignTimelineScope,
    beforeNeighbor: reignContext.before ? {
      id: reignContext.before.id,
      label: reignContext.before.label,
      startYear: reignContext.before.start?.year,
      endYear: reignContext.before.end?.year,
      spanLabel: formatStepperYears(reignContext.before.start, reignContext.before.end),
    } : null,
    afterNeighbor: reignContext.after ? {
      id: reignContext.after.id,
      label: reignContext.after.label,
      startYear: reignContext.after.start?.year,
      endYear: reignContext.after.end?.year,
      spanLabel: formatStepperYears(reignContext.after.start, reignContext.after.end),
    } : null,
    onStepNeighbor: (direction, edge) => {
      const target = direction === 'before' ? reignContext.before : reignContext.after
      if (target) handleStepReign(target, { edge })
    },
    onSelectSnapshotStep: handleSelectTimelineSnapshotStep,
    onScopeChange: (nextScope) => {
      setPlaying(false)
      setReignTimelineScope(nextScope)
      if (nextScope === 'reign' && (year < reignBounds.startYear || year > reignBounds.endYear)) {
        const clamped = Math.min(reignBounds.endYear, Math.max(reignBounds.startYear, year))
        changeTime(clamped, { mode: 'replace' })
      }
      announce(nextScope === 'reign' ? `Timeline scoped to ${reignContext.person.label}’s reign.` : 'Timeline zoomed out to all of world history.')
    },
  } : null

  // --- the welcome --------------------------------------------------------------------------
  const welcomeVisible = worldReady && welcomeSeen === false
  const dismissWelcome = () => setWelcomeSeen((current) => (current === false ? true : current))

  // --- what the card shows ----------------------------------------------------------------
  const detailsLayout: 'beside' | 'sheet' = detailsPresentation === 'sheet' ? 'sheet' : 'beside'
  const [sheetExpandSignal, setSheetExpandSignal] = useState(0)
  let details: { label: string; content: ReactNode; onClose: () => void } | null = null
  // While a source is shown, a selected thing's card leads with the way back to its stops.
  const backToJourney = () => {
    clearSelection()
    window.requestAnimationFrame(() => {
      detailsReference.current?.querySelector<HTMLElement>('[data-journey-stop-row="true"][tabindex="0"]')?.focus()
    })
  }
  const backToStops = route.source && !inReignMode ? (
    <div className="px-3 pt-3">
      <BackChip label={journey?.title ?? 'Places on the map'} onBack={backToJourney} />
    </div>
  ) : null
  const backToReign = inReignMode && reignContext ? (
    <div className="px-3 pt-3">
      <BackChip
        label={reignContext.person.label}
        onBack={() => {
          setReignShowingRealmInspector(false)
          setReignDetailsOpen(true)
        }}
      />
    </div>
  ) : null
  const selectionIsReignRealm = Boolean(
    inReignMode
    && selection?.kind === 'feature'
    && selection.featureKind === 'realm',
  )
  const renderWorldFeatureInspector = () => (
    selection?.kind === 'feature' ? (
      <ReignLaunchContext.Provider value={handleExploreReign}>
        <WorldFeatureInspector
          detail={selectedDetail}
          loading={worldFeatureState.loading}
          problem={worldFeatureState.problem}
          featureKind={selection.featureKind}
          featureId={selection.featureId}
          pendingName={selectedName.current}
          chosenName={chosenName}
          year={year}
          yearLabel={yearLabel}
          landscapeAtPoint={mapSelectionContext?.family === 'realm' ? landscapeAtPoint : undefined}
          onExploreLandscapes={environmentInstalled ? () => handleMapLensChange('landscapes') : undefined}
          alsoHere={mapSelectionContext?.family === 'realm' ? mapSelectionContext.alsoHere : []}
          onOpenAlsoHere={handleOpenOverlappingRealm}
          onOpenRelated={handleOpenRelated}
          onGoToYear={handleShowPeriod}
          onStepBorders={(step) => { void handleStepBorders(step) }}
          steppingBorders={steppingBorders}
          followingRealm={followedRealm !== null}
          onFollowRealm={(versions) => {
            setFollowedRealm(versions ? { name: selectedDetail?.name ?? chosenName ?? '', versions } : null)
            announce(versions ? 'The timeline now steps from one border map to the next.' : 'Stopped following through time.')
          }}
        />
      </ReignLaunchContext.Provider>
    ) : null
  )
  if (worldReady && !listMode) {
    if (inReignMode && reignDetailsOpen && !reignShowingRealmInspector && reignContext) {
      details = {
        label: `Reign of ${reignContext.person.label}`,
        onClose: () => setReignDetailsOpen(false),
        content: (
          <ReignInspector
            reign={reignContext}
            currentYear={year}
            compareStart={reignCompareStart}
            compareStartYear={reignCompareStartYear}
            onToggleCompareStart={() => setReignCompareStart((current) => !current)}
            onJumpToSnapshot={handleJumpToReignSnapshot}
            onJumpToNearestBorders={handleJumpToNearestMappedBorders}
            onFocusLocation={handleFocusReignLocation}
            onStepReign={handleStepReign}
            originRealm={uncoveredOriginRealm}
            onSwitchReignOffice={handleSwitchReignOffice}
            onInspectFeature={(featureId, name) => {
              setReignShowingRealmInspector(true)
              selectWorldFeature(featureId, name, {})
            }}
            activeBookEntityId={activeReignBookEntityId}
            workTitles={reignWorkTitles}
            onToggleBookOnMap={handleToggleReignBookOnMap}
            onInspectRealm={reignContext.realm || selection?.kind === 'feature' ? () => {
              if (!selection || selection.kind !== 'feature') {
                const fallbackId = selectReignSnapshotForYear(orderedReignSnapshots, year, { fallbackNearest: true })?.id
                  ?? reignContext.realm?.initialTarget?.id
                const nextSel = fallbackId ? featureSelectionFor(fallbackId) : null
                if (nextSel) navigateAtlas({ selection: nextSel }, 'replace')
              }
              setReignShowingRealmInspector(true)
            } : undefined}
          />
        ),
      }
    } else if (inReignMode && reignShowingRealmInspector && selection?.kind === 'feature') {
      const name = chosenName ?? selectedDetail?.name ?? selectedName.current ?? 'Selected on the map'
      details = {
        label: name,
        onClose: () => {
          setReignShowingRealmInspector(false)
          setReignDetailsOpen(false)
          restoreReignSnapshotSelection()
        },
        content: (
          <>
            {backToReign}
            {renderWorldFeatureInspector()}
          </>
        ),
      }
    } else if (selection?.kind === 'feature' && !(inReignMode && selectionIsReignRealm)) {
      const name = chosenName ?? selectedDetail?.name ?? selectedName.current ?? 'Selected on the map'
      details = {
        label: name,
        onClose: () => {
          if (inReignMode) {
            setReignShowingRealmInspector(false)
            setReignDetailsOpen(false)
            restoreReignSnapshotSelection()
            return
          }
          clearSelection({ returnFocus: true })
        },
        content: (
          <>
            {backToReign ?? backToStops}
            {renderWorldFeatureInspector()}
          </>
        ),
      }
    } else if (selection?.kind === 'place') {
      const place = placeState.place
      const entityId = place?.entityIds?.[0] ?? null
      details = {
        label: place ? displayPlaceName(place.label) : selectedName.current ?? 'Place from your books',
        onClose: () => clearSelection({ returnFocus: true }),
        content: (
          <>
            {backToStops}
            {place
              ? entityId
                ? <EntityObjectPanel entityId={entityId} variant="compact" missingFallback={<AtlasPlaceCard place={place} />} onOpenConnections={() => shell.openRoute({ view: 'people', entityId, peopleView: 'connections' })} />
                : <AtlasPlaceCard place={place} />
              : placeState.loading
                ? <ObjectCardSkeleton variant="compact" label={`Opening ${selectedName.current ?? 'this place'}`} />
                : placeState.failed
                  ? <ObjectCardProblem variant="compact" message="This place could not be opened just now." onRetry={placeState.retry} />
                  : <ObjectCardProblem variant="compact" message="No book on this device places this here any more." />}
          </>
        ),
      }
    } else if (inspectedLiveFeature) {
      details = {
        label: 'Live historical detail',
        onClose: () => clearSelection({ returnFocus: true }),
        content: <LiveFeatureCard feature={inspectedLiveFeature} attribution={liveLayer?.attribution ?? null} />,
      }
    }
  }
  // The stops of a shown source, when nothing on the map is selected. Entity journeys start
  // collapsed into the compact floating bar until the reader clicks "List" (or "About <place>");
  // Note journeys merge the Note editor and Stops into one unified two-tab drawer (`Note | Stops`),
  // suppressing ApplicationShell's duplicate docked NotePane.
  const unifiedNoteDrawerActive = Boolean(activeNoteSource && !listMode && (worldReady || !worldStatusState.loading))
  const journeyPlaceSubView = inspectedJourneyPlace ? {
    place: inspectedJourneyPlace,
    onBack: () => setInspectedJourneyPlace(null),
    content: (() => {
      const place = inspectedJourneyPlaceState.place
      const entityId = place?.entityIds?.[0] ?? inspectedJourneyPlace.entityIds?.[0] ?? null
      if (entityId) {
        return (
          <EntityObjectPanel
            entityId={entityId}
            variant="compact"
            missingFallback={place ? <AtlasPlaceCard place={place} /> : undefined}
            onOpenConnections={() => shell.openRoute({ view: 'people', entityId, peopleView: 'connections' })}
          />
        )
      }
      if (place) return <AtlasPlaceCard place={place} />
      if (inspectedJourneyPlaceState.loading) return <ObjectCardSkeleton variant="compact" label={`Opening ${inspectedJourneyPlace.name}`} />
      if (inspectedJourneyPlaceState.failed) return <ObjectCardProblem variant="compact" message="This place could not be opened just now." onRetry={inspectedJourneyPlaceState.retry} />
      return <ObjectCardProblem variant="compact" message="No book on this device places this here any more." />
    })(),
  } : null

  const showJourneyDrawer = Boolean(!details && !inReignMode && route.source && !listMode && (worldReady || !worldStatusState.loading) && (journeyDrawerExpanded || Boolean(inspectedJourneyPlace)))
  if (showJourneyDrawer && route.source) {
    const journeyPanelElement = (
      <JourneyPanel
        className={detailsLayout === 'sheet' ? undefined : 'max-h-full'}
        layout={detailsLayout}
        journey={journey}
        loading={journeyState.loading && !journey}
        error={journeyState.error}
        onRetry={journeyState.retry}
        selectedStop={selectedStop}
        onSelectStop={selectJourneyStop}
        onRead={readJourneyPassage}
        onReadAll={() => { if (route.source) shell.readSource(route.source, 1) }}
        onOpenPlace={openJourneyPlace}
        onOpenItem={openJourneyItem}
        showLines={showJourneyLines}
        onShowLinesChange={handleShowJourneyLinesChange}
        graphMode={effectiveGraphMode}
        canSimplify={canSimplify}
        onGraphModeChange={handleGraphModeChange}
        viewMode={journeyViewMode}
        onViewModeChange={(nextMode) => {
          setViewModeChoice({ key: shownSourceKey, mode: nextMode })
          if (nextMode === 'places' && sessionLinesOverride === true) setSessionLinesOverride(false)
        }}
        books={journeyBooks}
        selectedBookId={selectedBookId}
        onSelectBook={handleSelectJourneyBook}
        presenceFilter={presenceFilter}
        onPresenceFilterChange={(nextFilter) => {
          setPresenceFilter(nextFilter)
          if (routeReference.current.stop !== undefined) navigateAtlas({ stop: undefined }, 'replace')
        }}
        presenceCounts={presenceCounts}
        onSaveAsNote={route.source.kind === 'entity' ? () => { void saveJourneyAsNote() } : undefined}
        savingNote={savingJourneyNote}
        placeSubView={journeyPlaceSubView}
        era={shownEra}
        unknownYears={unknownYears}
        order={route.order ?? journey?.order ?? 'source'}
        onOrderChange={changeJourneyOrder}
      />
    )
    const noteTabContent = activeNoteSource ? (
      shell.noteMode.open && shell.noteMode.noteId === activeNoteSource.noteId ? (
        <div ref={holdDockedNote} className="flex min-h-0 flex-1 flex-col" />
      ) : (
        <NotePane
          embedded
          hideMapButton
          defaultCaptureYear={year}
          focusRequested={false}
          onFocusHandled={() => undefined}
          noteId={activeNoteSource.noteId}
          onChooseNote={() => undefined}
          onClose={() => setAtlasNoteTab('stops')}
          onOpenInNotes={(id) => shell.openObject({ kind: 'note', noteId: id })}
          onOpenTarget={(target) => shell.openObject(objectRefFromNoteTarget(target), { source: { kind: 'note', noteId: activeNoteSource.noteId } })}
        />
      )
    ) : null

    details = {
      label: journey?.title ?? 'Places on the map',
      onClose: () => {
        if (route.source?.kind === 'entity') {
          setInspectedJourneyPlace(null)
          setJourneyDrawerExpanded(false)
          return
        }
        clearJourney()
      },
      content: activeNoteSource ? (
        <div className={mergeClassNames(detailsLayout === 'sheet' ? 'flex w-full flex-col' : 'flex h-full min-h-0 w-full flex-col overflow-hidden')}>
          <div className="shrink-0 border-b panel-divider px-3 py-2">
            <SegmentedControl
              label="Note or stops"
              value={atlasNoteTab}
              onChange={setAtlasNoteTab}
              options={[
                { value: 'note', label: 'Note' },
                { value: 'stops', label: `Stops${journey ? ` (${journey.stops.length})` : ''}` },
              ]}
            />
          </div>
          <div hidden={atlasNoteTab !== 'note'} className={mergeClassNames(atlasNoteTab === 'note' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden')}>
            {noteTabContent}
          </div>
          <div hidden={atlasNoteTab !== 'stops'} className={mergeClassNames(atlasNoteTab === 'stops' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden')}>
            {journeyPanelElement}
          </div>
        </div>
      ) : journeyPanelElement,
    }
  }

  if (isCustomWorld && selectedCustomFeature && activeWorld && activeSurface && !listMode) {
    const featureTitle = String(selectedCustomFeature.properties.name ?? selectedCustomFeature.id)
    details = {
      label: featureTitle,
      onClose: () => setSelectedCustomFeature(null),
      content: (
        <CustomFeatureInspector
          feature={selectedCustomFeature}
          world={activeWorld}
          surface={activeSurface}
          portals={customScene?.portals ?? activeSurface.portals}
          onEnterPortal={handleSelectPortal}
        />
      ),
    }
  }

  // Suppress floating map passage popups while the JourneyPanel drawer is open & expanded so
  // the screen never shows two identical passage popups at once.
  const journeyDrawerVisible = Boolean(
    showJourneyDrawer
    && (!activeNoteSource || atlasNoteTab === 'stops')
    && (detailsPresentation !== 'docked' || !panelCollapsed),
  )
  const surfaceReady = isCustomWorld ? Boolean(activeSurface) : worldReady
  const compactJourneyBarVisible = Boolean(
    surfaceReady
    && !listMode
    && !inReignMode
    && route.source
    && !details
    && !journeyDrawerExpanded
    && !journeyArriving,
  )

  const handleOpenFeatureDetails = () => {
    if (detailsLayout === 'sheet') {
      setSheetExpandSignal((value) => value + 1)
      return
    }
    // A minimized card opens again first; focus then goes to its content, past the card's
    // own control row.
    if (panelCollapsed) setPanelCollapsed(false)
    window.requestAnimationFrame(() => {
      const content = detailsReference.current?.querySelector<HTMLElement>('[data-atlas-panel] > div:last-child')
      content?.querySelector<HTMLElement>('button, a[href], [tabindex]')?.focus()
    })
  }

  // --- the List's counts --------------------------------------------------------------------
  const pairedTotals = pairedWorldTotals(worldCountsState.counts, scene ? { year: scene.year, zoom: scene.zoom } : null)
  const totalCounts = pairedTotals?.counts as (Record<string, number | undefined> | undefined)
  const listTotals: WorldListTotals | null = totalCounts ? {
    // Worldwide realm totals that leave alliances out, once the counts carry them.
    realms: typeof totalCounts.realms === 'number' ? totalCounts.realms : null,
    settlements: totalCounts.settlements ?? null,
    landmarks: totalCounts.landmarks ?? null,
    landUseRegions: totalCounts.landUseRegions ?? null,
    biomes: totalCounts.biomes ?? null,
    periodLandUse: totalCounts.periodLandUse ?? null,
  } : null

  const sceneProblem = sceneState.problem ? (
    <div role="alert" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-study-base/92 px-3 py-2 shadow-sm inset-ring inset-ring-study-danger/30 backdrop-blur">
      <p className="text-pretty text-center text-style-meta text-study-danger-text">
        {scene ? 'The map could not update; it shows the last loaded view.' : 'The map could not load this year.'}
      </p>
      <Button size="compact" tone="secondary" onClick={() => setSceneRetryNonce((nonce) => nonce + 1)}>Try again</Button>
    </div>
  ) : null

  const keyRows = scene ? mapKeyRows(WORLD_LAYERS, worldLayerVisibility, {
    landuse: scene.landUsePeriod?.label ?? null,
    periodlanduse: scene.periodLandUsePeriod?.label ?? null,
  }, {
    bordersTodayVisible: modernBordersVisible,
    namedWatersVisible: physicalMapCredit !== null,
    settlementPackAvailability,
    realmsMissingHere,
    settlementMarks: drawnMarks.settlements,
    placeMarks: drawnMarks.places,
    mapArt: mapArtMeta ? {
      parts: mapArtParts,
      snapshotLabel: mapArtMeta.snapshotYear === null ? null : formatHistoricalYear(mapArtMeta.snapshotYear),
      credits: [...(mapArtParts.some((part) => part !== 'decor') ? mapArtMeta.credits : []), ...decorationCredits.map(decorationKeyCredit)],
    } : undefined,
  }) : []

  const creditSources = [activeFoundation, activeTerrain, ...activeEnvironmentLayers, comparisonSource]
    .filter((source): source is BackgroundMapSource => source !== null)
    .filter((source, index, sources) => sources.findIndex((candidate) => candidate.id === source.id) === index)
  const hasCredits = Boolean(scene || physicalMapCredit || mapArtParts.length > 0 || creditSources.length > 0)

  // --- the map's own controls ---------------------------------------------------------------
  const sharedMapStudioProps = {
    availableWorlds: availableWorldSummaries,
    availableSurfaces: activeWorldSurfaceSummaries,
    onSelectWorld: handleSelectWorld,
    onSelectSurface: (nextSurfaceId: string) => handleSelectSurface(nextSurfaceId),
    customSlotVisibility: isCustomWorld ? activeCustomSlotVisibility : undefined,
    onToggleCustomSlot: isCustomWorld ? handleToggleCustomSlot : undefined,
    customSlotCounts: isCustomWorld ? customSlotCounts : undefined,
    basemaps: WORLD_BASEMAP_STYLES,
    activeBasemapId: activeBasemap.id,
    onSelectBasemap: (nextBasemapId: string) => {
      setBasemapId(nextBasemapId)
      announce(`Map style: ${worldBasemapStyle(nextBasemapId).label}.`)
    },
    visibility: worldLayerVisibility,
    onToggleLayer: handleToggleWorldLayer,
    settlementPackAvailability: isCustomWorld ? ('installed' as const) : settlementPackAvailability,
    environmentInstalled: isCustomWorld ? true : environmentInstalled,
    sceneCounts: scene?.counts ?? null,
    onOpenLibrary: (item: string) => shell.openRoute({ view: 'library', libraryItem: item }),
    onOpenSettings: () => shell.navigate('settings'),
    bookPlaces: {
      enabled: bookPlacesEnabled,
      count: bookPlacesEnabled && !contextPlacesState.loading ? contextPlacesState.places.length : null,
      loading: bookPlacesEnabled && contextPlacesState.loading,
      problem: bookPlacesEnabled && contextPlacesState.problem ? 'The places from your books could not be loaded. Turn this off and on to try again.' : null,
      onToggle: handleToggleBookPlaces,
    },
    includeUndatedPlaces,
    onIncludeUndatedPlacesChange: setIncludeUndatedPlaces,
    traceColor: { value: traceColor, onChange: setTraceColor },
    todayBorders: { checked: modernBordersVisible, alwaysShown: modernBordersAlwaysShown, onChange: setTodayReferenceBorders },
    landscapeLens: { active: mapLens === 'landscapes', onChange: (active: boolean) => handleMapLensChange(active ? 'landscapes' : 'history') },
    sourceLines: layerSourceLines,
    snapshotLabels: { landuse: scene?.landUsePeriod?.label ?? null, periodlanduse: scene?.periodLandUsePeriod?.label ?? null },
    presets: allPresets,
    studioState,
    canResetToDefaults: canResetStudioDefaults,
    onApplyPreset: handleApplyPreset,
    onSavePreset: (name: string) => { void handleSavePreset(name) },
    savingPreset,
    opacity: layerOpacity,
    onLayerOpacityChange: handleWorldLayerOpacityChange,
    blends: layerBlends,
    onLayerBlendChange: (layerId: WorldLayerId, blend: LayerBlendMode) => setLayerBlends((current) => ({ ...current, [layerId]: blend })),
    background: {
      sources: backgroundSources,
      selection: backgroundMaps,
      layerOpacity,
      packs: backgroundMapState.catalog?.packs ?? [],
      loading: backgroundMapState.loading,
      problem: backgroundMapState.problem?.message ?? null,
      sourceProblems: mapLayerProblems,
      packBusy: mapPackBusy,
      packProblem: mapPackProblem,
      onSelectionChange: handleBackgroundSelectionChange,
      onDismissSourceProblem: handleDismissMapSourceProblem,
      onLayerOpacityChange: (sourceId: string, opacityValue: number) => setLayerOpacity((current) => ({ ...current, [sourceId]: opacityValue })),
      onSaveArea: (source: BackgroundMapSource) => { void handleSaveBackgroundArea(source) },
      onPackAction: (pack: BackgroundMapPack, action: 'pause' | 'resume' | 'remove') => { void handleBackgroundPackAction(pack, action) },
      onRetry: backgroundMapState.refresh,
    },
    onlineMapTilesAllowed,
    mapArt: {
      availability: mapArtMeta === null ? null : mapArtInstalled ? ('installed' as const) : ('not-installed' as const),
      decorationsAvailability: settlementArt === null ? null : decorationsAvailable ? ('installed' as const) : ('not-installed' as const),
      onPhotoBackground: activeFoundation !== null,
      on: mapArtChoices.on,
      parts: mapArtChoices.parts,
      onToggle: handleToggleMapArt,
      onTogglePart: handleToggleMapArtPart,
    },
    atlasCraft: {
      settings: atlasCraft,
      onPhotoBackground: activeFoundation !== null,
      onToggle: handleToggleAtlasCraft,
    },
    liveDetail: {
      available: !isCustomWorld && Boolean(liveLayer),
      enabled: ohmEnabled,
      mode: liveLayer?.mode ?? ('online' as const),
      status: liveLayer?.status ?? null,
      attribution: liveLayer?.attribution ?? null,
      boundariesInstalled: liveLayer?.boundariesInstalled ?? false,
      offlinePackMaxZoom: liveLayer?.offlinePack?.maxZoom ?? null,
      onToggle: handleToggleLiveDetail,
      onRecheck: () => {
        announce('Checking the live historical detail connection.')
        recheckLiveLayer()
      },
    },
    credits: {
      physicalMapCredit: isCustomWorld ? null : physicalMapCredit,
      sceneCredits: isCustomWorld ? (customScene?.credits ?? []) : (scene?.credits ?? []),
      mapArtCredits: !isCustomWorld && mapArtParts.some((part) => part !== 'decor') && mapArtMeta ? mapArtMeta.credits : [],
      decorationCredits: isCustomWorld ? [] : decorationCredits,
      backgroundSources: isCustomWorld ? [] : creditSources,
      liveAttribution: !isCustomWorld && ohmEnabled && liveLayer?.status === 'online' ? liveLayer.attribution ?? null : null,
    },
  }
  const layerControls = isCustomWorld ? (
    <MapStudio
      {...sharedMapStudioProps}
      surfaceManifest={activeSurfaceManifest}
      onResetToDefaults={handleResetStudioDefaults}
    />
  ) : (
    <MapStudio
      {...sharedMapStudioProps}
      surfaceManifest={EARTH_SURFACE_MANIFEST}
      onResetToDefaults={handleResetStudioDefaults}
    />
  )

  // --- not ready yet ------------------------------------------------------------------------
  let notReady: ReactNode = null
  if (worldStatusState.loading && !worldReady) {
    notReady = <p role="status" className="text-style-body text-study-muted">Opening the map…</p>
  } else if (!worldReady && worldInstalled && worldPreparing) {
    notReady = (
      <AtlasPreparingState
        worldStatus={worldStatusState.status}
        onOpenLibrary={(item) => shell.openRoute(item ? { view: 'library', libraryItem: item } : { view: 'library' })}
      />
    )
  } else if (!worldReady && worldInstalled && worldStatusState.status?.status === 'failed') {
    notReady = (
      <div role="alert" className="grid max-w-md gap-3 rounded-2xl bg-study-surface p-6 shadow-sm inset-ring inset-ring-study-ink/10 sm:p-8">
        <h2 className="text-reading text-balance text-xl font-medium text-study-ink">World history map could not be prepared</h2>
        <p className="text-pretty text-style-body text-study-muted">Restart to try again, or download World history map again from Library.</p>
        <Button tone="primary" className="mx-auto" onClick={() => shell.openRoute({ view: 'library', libraryItem: 'world-history-atlas' })}>Open in Library</Button>
      </div>
    )
  } else if (!worldReady && worldStatusUnknown) {
    notReady = (
      <div role="alert" className="grid max-w-md gap-3 rounded-2xl bg-study-surface p-6 shadow-sm inset-ring inset-ring-study-ink/10 sm:p-8">
        <h2 className="text-reading text-balance text-xl font-medium text-study-ink">World map status unavailable</h2>
        <p className="text-pretty text-style-body text-study-muted">Try checking again in a moment.</p>
        <Button tone="primary" className="mx-auto" onClick={() => worldStatusState.refresh()}>Try again</Button>
      </div>
    )
  } else if (!worldReady) {
    notReady = (
      <AtlasEmptyState
        requestedLiveOverlay={liveOverlayRequested}
        onInstalled={() => {
          setLiveOverlayRequested(false)
          worldStatusState.refresh()
        }}
        onOpenLibrary={(item) => shell.openRoute(item ? { view: 'library', libraryItem: item } : { view: 'library', libraryTab: 'get' })}
      />
    )
  }

  detailsOpenReference.current = details !== null
  const sheetOpen = details !== null && detailsPresentation === 'sheet'
  const detailsDocked = details !== null && detailsPresentation === 'docked'
  const detailsDrawerOpen = details !== null && detailsPresentation === 'drawer'
  const showMapChrome = surfaceReady && !listMode
  // Docked details live in-flow as a real flex sibling beside the map stage, so floating
  // controls, overlays, and the timeline bar always span inset-x-0 inside the map stage
  // without ever colliding with or getting clipped by the side panel.
  const dockedDetails = detailsDocked && details ? (
    <div ref={detailsReference} className="flex h-full min-h-0 shrink-0">
      <AtlasDetailsSlot
        label={details.label}
        layout="beside"
        side={panelSide}
        collapsed={panelCollapsed}
        onCollapsedChange={setPanelCollapsed}
        onClose={details.onClose}
      >
        {details.content}
      </AtlasDetailsSlot>
    </div>
  ) : null
  // Non-blocking side overlay panel on tablet-portrait and phone-landscape (no click-blocking
  // scrim, so the map stays fully interactive beside it).
  const drawerDetails = detailsDrawerOpen && details ? (
    <div className="pointer-events-none absolute inset-0 z-30 flex">
      <div
        ref={detailsReference}
        className={mergeClassNames('pointer-events-auto relative z-10 flex h-full', panelSide === 'left' ? 'mr-auto' : 'ml-auto')}
      >
        <AtlasDetailsSlot
          label={details.label}
          layout="beside"
          overlay
          side={panelSide}
          onClose={details.onClose}
        >
          {details.content}
        </AtlasDetailsSlot>
      </div>
    </div>
  ) : null

  const hasBackChip = !shellLayout.usesPhoneChrome && Boolean(shell.origin)
  const primaryLensBar = showMapChrome ? (
    inReignMode ? (
      <ReignLensBar
        reign={reignContext}
        loading={reignState.loading}
        error={reignState.error}
        onRetry={reignState.retry}
        detailsOpen={reignDetailsOpen && !reignShowingRealmInspector}
        onToggleDetails={() => {
          setReignShowingRealmInspector(false)
          setReignDetailsOpen((current) => {
            const next = !current
            if (next && panelCollapsed) setPanelCollapsed(false)
            return next
          })
        }}
        onStepReign={handleStepReign}
        concurrentRealms={reignConcurrentBadgeItems}
        booksActive={reignBooksActive}
        activeBookEntityId={activeReignBookEntityId}
        workTitles={reignWorkTitles}
        onToggleBooks={handleToggleReignBooks}
        onSelectBook={handleSelectReignBook}
        compareStart={reignCompareStart}
        compareStartYear={reignCompareStartYear}
        onToggleCompareStart={() => setReignCompareStart((current) => !current)}
        onOpenLineage={reignContext ? () => shell.openRoute({
          view: 'lineage',
          lineageOffice: reignContext.office.id,
          lineagePerson: reignContext.person.id,
        }) : undefined}
        onClose={handleExitReignMode}
      />
    ) : compactJourneyBarVisible && journey ? (
      <CompactJourneyBar
        journey={journey}
        viewMode={journeyViewMode}
        showLines={showJourneyLines}
        graphMode={effectiveGraphMode}
        canSimplify={canSimplify}
        onGraphModeChange={handleGraphModeChange}
        yearLabel={isCustomWorld && activeSurfaceCalendar ? formatWorldTick(activeCustomTick, activeSurfaceCalendar) : yearLabel}
        selectedStop={selectedStop}
        books={journeyBooks}
        selectedBookId={selectedBookId}
        returnBookId={lastSpecificBookId ?? defaultBookId}
        onSelectBook={handleSelectJourneyBook}
        presenceFilter={presenceFilter}
        presenceCounts={presenceCounts}
        onSelectStop={selectJourneyStop}
        crossSurfaceJump={crossSurfaceJump}
        surfaceTitleMap={surfaceTitleMap}
        onTogglePresenceFilter={presenceCounts.hasSplit ? () => {
          setPresenceFilter((current) => (current === 'present' ? 'all' : 'present'))
          if (routeReference.current.stop !== undefined) navigateAtlas({ stop: undefined }, 'replace')
        } : undefined}
        onExpand={() => {
          setJourneyDrawerExpanded(true)
          if (panelCollapsed) setPanelCollapsed(false)
        }}
        onClear={clearJourney}
      />
    ) : null
  ) : null
  const customSceneProblem = isCustomWorld && customSceneState.error ? (
    <div role="alert" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-study-base/92 px-3 py-2 shadow-sm inset-ring inset-ring-study-danger/30 backdrop-blur">
      <p className="text-pretty text-center text-style-meta text-study-danger-text">{customSceneState.error}</p>
      <Button size="compact" tone="secondary" onClick={() => setCustomSceneRetryNonce((n) => n + 1)}>Try again</Button>
    </div>
  ) : null
  const hasSecondaryTopBanners = Boolean(
    showMapChrome
    && (customSceneProblem || (!isCustomWorld && (findingAncientPlaces || sceneState.refreshing || sceneProblem || mapLens === 'landscapes' || (fineTimeOffered && followableGrain)))),
  )
  const secondaryTopBanners = hasSecondaryTopBanners ? (
    <>
      {customSceneProblem}
      {!isCustomWorld && findingAncientPlaces ? (
        <p role="status" className="pointer-events-auto rounded-full bg-study-base/88 px-3 py-1 text-style-meta text-study-text shadow-sm backdrop-blur">Finding where the ancient places are…</p>
      ) : !isCustomWorld && sceneState.refreshing ? (
        <p role="status" className="pointer-events-auto rounded-full bg-study-base/88 px-3 py-1 text-style-meta text-study-text shadow-sm backdrop-blur">Updating…</p>
      ) : !isCustomWorld ? sceneProblem : null}
      {mapLens === 'landscapes' ? (
        <Button
          size="compact"
          tone="secondary"
          aria-pressed="true"
          aria-label="Stop choosing landscapes and pick realms on open ground again"
          onClick={() => handleMapLensChange('history')}
          className="pointer-events-auto rounded-full bg-study-base/92 shadow-sm backdrop-blur"
        >
          Choosing landscapes <span aria-hidden="true">×</span>
        </Button>
      ) : null}
      {fineTimeOffered && followableGrain ? (
        <div role="region" aria-label="Finer time" className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-study-base/94 px-3 py-2 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur">
          <ClockIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
          <p className="min-w-0 flex-1 text-style-body text-pretty">This place is dated more finely than a year. Follow it {grainLabel(followableGrain).toLowerCase()}.</p>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <Button size="compact" tone="primary" onClick={handleFollowFineTime}>Follow this moment</Button>
            <Button size="compact" tone="secondary" onClick={() => setFineTimeDeclined(selectedWorldFeatureId)}>Stay on the year</Button>
          </div>
        </div>
      ) : null}
    </>
  ) : null
  const hasTopCenterBar = Boolean(primaryLensBar || hasSecondaryTopBanners)
  // Measure actual Left + Center + Right widths so ReignLensBar and CompactJourneyBar stay
  // aligned on Row 1 whenever they fit, dropping cleanly to Row 2 only when genuinely needed.
  useLayoutEffect(() => {
    if (!hasTopCenterBar) {
      if (!topBarCenterInlineReference.current) {
        topBarCenterInlineReference.current = true
        setTopBarCenterInline(true)
      }
      return
    }
    const measure = () => {
      const bar = topControlsReference.current
      const center = topCenterControlsReference.current
      if (!bar || !center) return
      const containerWidth = bar.getBoundingClientRect().width
      if (containerWidth <= 0) return
      const leftWidth = topLeftControlsReference.current ? measureElementSingleLineWidth(topLeftControlsReference.current) : 0
      const rightWidth = topRightControlsReference.current?.getBoundingClientRect().width ?? 0
      const centerWidth = measureTopBarCenterWidth(center)
      const nextInline = topBarCenterFitsInline(
        containerWidth,
        leftWidth,
        centerWidth,
        rightWidth,
        topBarCenterInlineReference.current,
      )
      if (nextInline !== topBarCenterInlineReference.current) {
        topBarCenterInlineReference.current = nextInline
        setTopBarCenterInline(nextInline)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    let frame: number | null = null
    const scheduleMeasure = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        measure()
      })
    }
    const observer = new ResizeObserver(scheduleMeasure)
    if (topControlsReference.current) observer.observe(topControlsReference.current)
    if (topLeftControlsReference.current) {
      observer.observe(topLeftControlsReference.current)
      for (const child of Array.from(topLeftControlsReference.current.children)) {
        observer.observe(child)
      }
    }
    if (topRightControlsReference.current) observer.observe(topRightControlsReference.current)
    if (topCenterControlsReference.current) {
      observer.observe(topCenterControlsReference.current)
      for (const child of Array.from(topCenterControlsReference.current.children)) {
        observer.observe(child)
      }
    }
    return () => {
      observer.disconnect()
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [
    hasTopCenterBar,
    hasBackChip,
    worldReady,
    showMapChrome,
    showWorldSwitcher,
    activeWorld?.worldId,
    activeSurface?.surfaceId,
    listMode,
    inReignMode,
    reignContext,
    reignState.loading,
    reignState.error,
    reignBooksActive,
    reignCompareStart,
    reignDetailsOpen,
    reignConcurrentBadgeItems.length,
    compactJourneyBarVisible,
    journey,
    hasSecondaryTopBanners,
    Boolean(mapControls),
  ])
  const renderTopCenterInline = hasTopCenterBar && topBarCenterInline

  return (
    <ApplicationShell originPlacement="screen" suppressDockedNote={unifiedNoteDrawerActive}>
      {typeof document !== 'undefined'
        ? createPortal(
            <div className="sr-only" aria-live="polite" aria-atomic="true"><span key={announcement.id}>{announcement.text}</span></div>,
            document.body,
          )
        : null}
      <div
        // Any interaction anywhere dismisses the first-run welcome for good, without
        // swallowing the interaction itself.
        onPointerDownCapture={welcomeVisible ? dismissWelcome : undefined}
        onKeyDownCapture={welcomeVisible
          ? (event) => { if (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape') dismissWelcome() }
          : undefined}
        className="flex h-full min-h-[min(416px,100%)] w-full min-w-0 overflow-hidden bg-study-base"
      >
        {panelSide === 'left' ? dockedDetails : null}

        <div
          ref={stageReference}
          data-reign-secondary-features={reignSecondaryFeatureIds.length > 0 ? reignSecondaryFeatureIds.join(',') : undefined}
          // A floor for short windows, in pixels, capped to container height so short landscape
          // phones (e.g. 844×390) never overflow vertically or push the timeline off-screen.
          className="atlas-stage relative h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-study-base"
        >
        {/* The map is built once the saved view has answered AND any arriving journey has settled
            its era/year and bounds (deferJourneyMapBoot), so its first frame already wears the
            reader's map style, layer choices, and exact historical year. */}
        {surfaceReady && (isCustomWorld || ((viewHydrated || savedViewOverdue) && !deferJourneyMapBoot)) ? (
          <div className={mergeClassNames('absolute inset-0', listMode && 'invisible')} aria-hidden={listMode || undefined} inert={listMode || undefined}>
            <WorldMapCompare
              key={activeSurfaceKey}
              className="h-full"
              scene={isCustomWorld ? null : scene}
              customSurface={isCustomWorld ? activeSurface : null}
              customScene={customScene}
              customSlotVisibility={isCustomWorld ? activeCustomSlotVisibility : undefined}
              onSelectPortal={isCustomWorld ? handleSelectPortal : undefined}
              initialCamera={effectiveInitialCamera}
              cameraRequest={cameraRequest}
              onCameraRequestApplied={handleCameraApplied}
              onControls={setMapControls}
              onViewportChange={(report) => {
                setViewportReport(report)
                cameraReference.current = report.camera
                if (!isCustomWorld) writeViewState(ATLAS_CAMERA_VIEW_KEY, wrappedCamera(report.camera))
              }}
              layerVisibility={worldLayerVisibility}
              layerOpacity={layerOpacity}
              mapLens={mapLens}
              onMapLensChange={handleMapLensChange}
              primaryFoundation={isCustomWorld ? null : activeFoundation}
              comparison={isCustomWorld ? null : activeComparison}
              terrain={isCustomWorld ? null : activeTerrain}
              coastDem={isCustomWorld ? null : terrainSource}
              onlineMapTilesAllowed={onlineMapTilesAllowed}
              terrainExaggeration={backgroundMaps.terrainExaggeration}
              environmentLayers={isCustomWorld ? [] : activeEnvironmentLayers}
              ohm={isCustomWorld
                ? { enabled: false, tileTemplate: null, attribution: null }
                : {
                    enabled: ohmEnabled && liveLayer?.status === 'online',
                    tileTemplate: liveLayer?.tileTemplate ?? null,
                    attribution: liveLayer?.attribution ?? null,
                    minZoom: liveLayer?.minZoom ?? 0,
                    maxZoom: liveLayer?.maxZoom ?? 14,
                    mode: liveLayer?.mode ?? 'online',
                  }}
              onVisibleLiveFeatures={setLiveFeatures}
              onDrawnMarks={setDrawnMarks}
              year={isCustomWorld ? activeCustomTick : year}
              grain={timeGrain}
              offsetMs={yearOffsetMs}
              basemap={activeBasemap}
              onPhysicalCredit={setPhysicalMapCredit}
              onMapArtMeta={setMapArtMeta}
              mapArtParts={mapArtChoices.on ? mapArtChoices.parts : NO_MAP_ART_PARTS}
              atlasCraft={atlasCraft}
              mapDecorations={mapDecorations}
              onMapDecorationsDrawn={setDecorationsDrawn}
              highlightPlace={isCustomWorld ? null : (inspectedJourneyPlaceState.place ?? placeState.place)}
              contextPlaces={isCustomWorld ? [] : (bookPlacesEnabled ? contextPlacesState.places : [])}
              onSelectContextPlace={handleSelectBookPlace}
              journey={journeyMap}
              onSelectJourneyStop={selectJourneyStop}
              journeyPreview={journeyPreview}
              suppressPreviewPopup={journeyDrawerVisible}
              onOpenReading={(reference) => {
                // A stop's preview opens that stop's own passage within the shown source.
                const stop = journeyReference.current?.stops.find((candidate) => (
                  candidate.reference?.corpusId === reference.corpusId && candidate.reference.start === reference.start
                ))
                const readable = stop ? journeyReadable(stop) : null
                if (readable && routeReference.current.source) readJourneyPassage(readable)
                else shell.openObject({ kind: 'passage', corpusId: reference.corpusId, start: reference.start, end: reference.end })
              }}
              selectedFeatureId={isCustomWorld ? (selectedCustomFeature?.id ?? null) : selectedWorldFeatureId}
              secondarySelectedFeatureIds={isCustomWorld ? [] : reignSecondaryFeatureIds}
              prefetchYears={isCustomWorld ? [] : reignPrefetchYears}
              selectedFeatureGeometry={isCustomWorld ? null : selectedWorldFeatureGeometry}
              selectedFeatureLabel={isCustomWorld ? (typeof selectedCustomFeature?.properties.name === 'string' ? selectedCustomFeature.properties.name : null) : (chosenName ?? selectedDetail?.name ?? null)}
              onSelectFeature={(featureId, properties, context) => {
                if (isCustomWorld) {
                  setSelectedCustomFeature(featureId ? { id: featureId, properties: properties ?? {} } : null)
                  return
                }
                handleWorldFeatureSelect(featureId, properties, context)
              }}
              onResolveBiomeAt={handleResolveBiomeAt}
              onInspectLiveFeature={handleInspectLiveFeature}
              onMapSourceError={handleMapSourceError}
              layerBlends={layerBlends}
              traceColor={traceColor}
              includeUndatedPlaces={includeUndatedPlaces}
              modernBordersVisible={modernBordersVisible}
              reignBaselineGeoJson={inReignMode && reignCompareStart ? reignBaselineGeoJson : null}
              reignPins={reignPins}
              onSelectReignPin={handleFocusReignLocation}
              featureDetailState={inReignMode && selectionIsReignRealm && !reignShowingRealmInspector ? undefined : {
                id: selectedWorldFeatureId,
                loading: worldFeatureState.loading,
                // Only the selected feature's own record may speak on its card: while a second
                // pin's detail loads, the previous record must not show under the new name.
                description: selectedDetail?.description ?? null,
                failed: Boolean(worldFeatureState.problem),
              }}
              onOpenFeatureDetails={handleOpenFeatureDetails}
              zoomCentre={zoomCentre}
              mapCover={mapCover}
              reducedMotion={reducedMotion}
            />
          </div>
        ) : (
          <div className="absolute inset-0 grid place-items-center overflow-y-auto px-4 py-8 text-center sm:px-6">{notReady}</div>
        )}

        {journeyArriving && !listMode ? (
          <div className="absolute inset-0 bg-study-base">
            <div role="status" className="absolute inset-0 grid place-items-center px-6 text-center">
            <div className="grid max-w-xs gap-2">
              <GlobeAltIcon aria-hidden="true" className="mx-auto size-8 animate-pulse fill-study-dim motion-reduce:animate-none" />
              <p className="text-style-section text-study-ink">Opening the map</p>
              <p className="text-pretty text-style-body text-study-muted">Finding the places on your list and framing them.</p>
            </div>
            </div>
          </div>
        ) : null}

        {worldReady && listMode ? (
          <div className="absolute inset-0 overflow-y-auto overscroll-contain bg-study-base">
            <div className="mx-auto max-w-5xl px-4 pt-16 pb-32 sm:px-6">
              <h1 className="sr-only">List of the map in {yearLabel}</h1>
              {route.source ? (
                // The shown source's stops lead the List: the structured equal of the numbered
                // markers and their lines.
                <section aria-labelledby="atlas-list-stops" className="mb-8 grid min-w-0 gap-1">
                  <h2 id="atlas-list-stops" className="text-style-section text-study-ink">{journey?.title ?? 'Places on the map'}</h2>
                  {journey ? (
                    <>
                      <p className="text-style-meta tabular-nums">{journeyCountsLabel(journey)}</p>
                      <JourneyStopsTable journey={journey} selectedStop={selectedStop} onSelectStop={selectJourneyStop} graphMode={effectiveGraphMode} />
                    </>
                  ) : journeyState.error ? (
                    <div role="alert" className="flex flex-wrap items-center gap-2">
                      <p className="text-style-body text-pretty text-study-danger-text">{journeyState.error}</p>
                      <Button size="compact" tone="secondary" onClick={journeyState.retry}>Try again</Button>
                    </div>
                  ) : (
                    <p role="status" className="text-style-body text-study-muted">Finding the places…</p>
                  )}
                </section>
              ) : null}
              <WorldStructuredView
                scene={scene}
                selectedFeatureId={selectedWorldFeatureId}
                onShowOnMap={handleChooseListFeature}
                namedWaters={namedWatersInView(namedWaterFeatures, viewportReport?.bounds ?? null, viewportReport?.camera.zoom ?? initialCamera.zoom)}
                layerVisibility={worldLayerVisibility}
                environmentInstalled={environmentInstalled}
                worldTotals={listTotals}
                settlementPackAvailability={settlementPackAvailability}
                mapArtParts={mapArtParts}
                liveFeatures={ohmEnabled && liveLayer?.status === 'online' ? liveFeatures : null}
                liveAttribution={liveLayer?.attribution ?? null}
                problem={sceneProblem}
              />
            </div>
          </div>
        ) : null}

        {/* The floating controls. When they need more height than the map has (a phone at a large
            text size) they scroll as one column, from any control, so none is ever cut off. */}
        <div className="atlas-stage-chrome @container pointer-events-none absolute inset-0 flex flex-col gap-2 overflow-y-auto overscroll-contain p-3">
          <div
            ref={topControlsReference}
            data-atlas-top-bar="true"
            className={mergeClassNames('flex items-start gap-2', renderTopCenterInline ? 'flex-nowrap' : 'flex-wrap')}
          >
            <div
              ref={topLeftControlsReference}
              className={mergeClassNames(
                'pointer-events-auto order-1 flex min-w-0 items-center gap-1.5',
                renderTopCenterInline ? 'shrink-0 flex-nowrap' : 'max-w-full flex-wrap',
              )}
            >
              {hasBackChip ? (
                <div className={mergeClassNames('flex min-w-0 [&_button]:!min-h-9 [&_button]:!h-9', hasTopCenterBar && 'max-w-28 @[72rem]:max-w-32 @[84rem]:max-w-52')}>
                  <ShellBackChip className={shellLayout.usesPhoneChrome ? 'hidden' : undefined} />
                </div>
              ) : null}
              {surfaceReady && !isCustomWorld ? (
                <SegmentedControl
                  label="Show the map as"
                  value={listMode ? 'list' : 'map'}
                  onChange={(next) => navigateAtlas({ atlasMode: next === 'list' ? 'list' : undefined }, 'push')}
                  options={[{ label: 'Map', value: 'map' }, { label: 'List', value: 'list' }]}
                  className="bg-study-base/92 p-1 shadow-sm backdrop-blur [&_button]:min-h-8 max-sm:p-0.5 max-sm:[&_button]:min-h-9"
                />
              ) : null}
              {showWorldSwitcher && activeWorld && activeSurface ? (
                <WorldSurfaceNavBar
                  worlds={visibleInstalledWorlds}
                  activeWorld={activeWorld}
                  activeSurface={activeSurface}
                  breadcrumbs={surfaceBreadcrumbs}
                  activeLevelId={activeLevelId}
                  portals={isCustomWorld ? (customScene?.portals ?? activeSurface.portals) : activeSurface.portals}
                  onSelectWorld={handleSelectWorld}
                  onSelectSurface={(surfaceId) => handleSelectSurface(surfaceId)}
                  onSelectLevel={handleSelectLevel}
                  onSelectPortal={handleSelectPortal}
                />
              ) : null}
            </div>
            {surfaceReady ? (
              <div
                ref={topRightControlsReference}
                className={mergeClassNames(
                  'pointer-events-auto flex shrink-0 items-center gap-1.5',
                  renderTopCenterInline ? 'order-3 ml-0' : 'order-2 ml-auto',
                )}
              >
                <LayersPopover ref={layersReference}>{layerControls}</LayersPopover>
                {showMapChrome && mapControls ? (
                  <MapNavigationButtons controls={mapControls} bearing={viewportReport?.camera.bearing ?? 0} className="atlas-map-nav max-sm:hidden" />
                ) : null}
              </div>
            ) : null}
            {hasTopCenterBar ? (
              <div
                ref={topCenterControlsReference}
                data-atlas-top-center="true"
                data-atlas-top-center-inline={renderTopCenterInline ? 'true' : 'false'}
                className={mergeClassNames(
                  'pointer-events-none flex min-w-0 flex-col items-center gap-1.5',
                  renderTopCenterInline ? 'order-2 flex-1 justify-center' : 'order-last basis-full justify-center',
                )}
              >
                {primaryLensBar}
                {secondaryTopBanners}
              </div>
            ) : null}
          </div>

          {/* The details slot on narrow screens: the card for the selection as a bottom sheet. */}
          <div ref={sheetRoomReference} className="relative min-h-0 flex-1">
            {sheetOpen && details ? (
              <div ref={detailsReference} className="absolute -inset-x-3 top-0 -bottom-2 flex flex-col justify-end">
                <AtlasDetailsSlot
                  label={details.label}
                  layout="sheet"
                  expandSignal={sheetExpandSignal}
                  collapseSignal={sheetCollapseSignal}
                  onClose={details.onClose}
                >
                  {details.content}
                </AtlasDetailsSlot>
              </div>
            ) : null}
            {welcomeVisible && !listMode ? (
              // The three welcome beats (mockup 17, verbatim copy), over whatever ground the
              // first run has: the live globe or the invitation to add the world map. The
              // library action also opens the Library.
              <div role="region" aria-label="Welcome to the atlas" className="absolute inset-x-0 bottom-0 grid gap-3 lg:grid-cols-3 lg:items-stretch">
                <WelcomeCard className="pointer-events-auto" icon="calendar-days" title="Pick any year">
                  Slide through every year from 10,000 BCE to today
                </WelcomeCard>
                <WelcomeCard className="pointer-events-auto" icon="map-pinned" title="Tap anything">
                  Every place and realm has a story to tell
                </WelcomeCard>
                <WelcomeCard
                  className="pointer-events-auto"
                  icon="book-open"
                  title="Download books when you want"
                  action={(
                    <Button size="compact" tone="secondary" onClick={() => { dismissWelcome(); shell.navigate('library') }}>
                      Open Library
                    </Button>
                  )}
                >
                  Bring in what your library offers
                </WelcomeCard>
              </div>
            ) : null}
          </div>

          {surfaceReady ? (
            // A toast rises above these, so a "Moved to 1610 CE" never covers the year it reports.
            <div ref={bottomControlsReference} data-toast-floor="" className="atlas-bottom-controls grid gap-2">
              {!isCustomWorld && showMapChrome && realmsMissingHere && !sheetOpen ? (
                <p className="mx-auto max-w-md rounded-full bg-study-base/88 px-3 py-1 text-center text-style-meta text-pretty text-study-text shadow-sm backdrop-blur">
                  {REALM_COVERAGE_NOTE}
                </p>
              ) : null}
              {showMapChrome && !sheetOpen ? (
                <div className="atlas-aux-row flex min-w-0 flex-wrap items-end gap-2">
                  <div className="flex min-w-0 flex-wrap items-end gap-2">
                    {!isCustomWorld && scene ? (
                      <KeyCard
                        className="pointer-events-auto shrink-0"
                        grainLabel={isSubYearGrain(timeGrain) ? grainLabel(timeGrain) : null}
                        rows={keyRows}
                        onOpenLayers={() => layersReference.current?.open()}
                      />
                    ) : null}
                    {journey && journey.stops.length > 0 ? (
                      // The stops do not follow the year: they are where the source puts them,
                      // whatever year the map shows.
                      <div className="pointer-events-auto flex min-h-9 max-w-full min-w-0 items-center gap-1 rounded-lg bg-study-base/92 py-0.5 pr-0.5 pl-2.5 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur">
                        <p className="min-w-0 truncate text-style-meta text-study-text">
                          {stopsHidden ? 'Your stops are hidden' : 'Your stops · shown at every year'}
                        </p>
                        <Button
                          size="compact"
                          tone="ghost"
                          aria-label={stopsHidden ? 'Show your stops on the map' : 'Hide your stops on the map'}
                          onClick={() => {
                            setStopsHidden(!stopsHidden)
                            announce(stopsHidden ? 'Showing your stops on the map.' : 'Your stops are hidden on the map. The card still lists them.')
                          }}
                        >
                          {stopsHidden ? 'Show' : 'Hide'}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1" />
                  {!isCustomWorld && hasCredits ? (
                    <MapCredits
                      className="pointer-events-auto ml-auto shrink-0"
                      physicalMapCredit={physicalMapCredit}
                      mapArtCredits={mapArtParts.some((part) => part !== 'decor') && mapArtMeta ? mapArtMeta.credits : []}
                      decorationCredits={decorationCredits}
                      sceneCredits={scene?.credits ?? []}
                      backgroundSources={creditSources}
                      liveAttribution={ohmEnabled && liveLayer?.status === 'online' ? liveLayer.attribution ?? null : null}
                    />
                  ) : null}
                </div>
              ) : null}
              {isCustomWorld && activeWorld && activeSurfaceCalendar ? (
                <CustomWorldTimelineBar
                  className="pointer-events-auto"
                  calendar={activeSurfaceCalendar}
                  tick={activeCustomTick}
                  playing={customPlaying}
                  onTogglePlay={() => setCustomPlaying((current) => !current)}
                  onTickChange={(nextTick) => {
                    setCustomPlaying(false)
                    setActiveCustomTick(nextTick)
                  }}
                  onSelectMilestone={(milestone) => {
                    setCustomPlaying(false)
                    setActiveCustomTick(milestone.tick)
                    if (milestone.surfaceId && milestone.surfaceId !== activeSurface?.surfaceId) {
                      handleSelectSurface(milestone.surfaceId)
                    }
                    announce(`${milestone.label}: ${formatWorldTick(milestone.tick, activeSurfaceCalendar)}.`)
                  }}
                />
              ) : (
                <WorldTimelineBar
                  className="pointer-events-auto"
                  year={year}
                  yearLabel={yearLabel}
                  grain={timeGrain}
                  offsetMs={yearOffsetMs}
                  minimumYear={MINIMUM_WORLD_YEAR}
                  maximumYear={maximumWorldYear()}
                  onYearChange={(nextYear, nextOffset) => {
                    setPlaying(false)
                    changeTime(nextYear, isSubYearGrain(timeGrain)
                      ? { grain: timeGrain, offsetMs: typeof nextOffset === 'number' ? nextOffset : 0, mode: 'replace' }
                      : { mode: 'replace' })
                  }}
                  onLeaveFineTime={isSubYearGrain(timeGrain) ? handleLeaveFineTime : undefined}
                  snapYears={followYears}
                  followLabel={followedRealm ? followedRealm.name : null}
                  onStopFollow={() => setFollowedRealm(null)}
                  reignRange={timelineReignRange}
                  playing={playing}
                  onTogglePlay={() => setPlaying((current) => !current)}
                  moments={FEATURED_MOMENTS}
                  // An era moves the year and nothing else: the camera and the selection stay.
                  onSelectMoment={(moment) => {
                    setPlaying(false)
                    changeTime(moment.year, { mode: 'push' })
                    announce(`${moment.label}: ${formatHistoricalYear(moment.year)}.`)
                  }}
                />
              )}
            </div>
          ) : null}
        </div>

        {drawerDetails}
        </div>

        {panelSide === 'right' ? dockedDetails : null}
      </div>
    </ApplicationShell>
  )
}

const ATLAS_INSTALLING_STATUSES: ReadonlySet<string> = new Set(['queued', 'downloading', 'verifying', 'activating', 'indexing'])

function AtlasProgressBar({ percent, label }: { percent: number | null; label: string }) {
  const clamped = percent !== null ? Math.max(0, Math.min(100, percent)) : null
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped ?? undefined}
      className="h-1.5 w-full overflow-hidden rounded-full bg-study-ink/10"
    >
      <div
        className={mergeClassNames(
          'h-full rounded-full bg-study-accent transition-[width] duration-200 motion-reduce:transition-none',
          clamped === null && 'w-1/3 animate-pulse motion-reduce:animate-none',
        )}
        style={clamped !== null ? { width: `${clamped}%` } : undefined}
      />
    </div>
  )
}

function AtlasPreparingState({ worldStatus, onOpenLibrary }: {
  worldStatus: { status?: string; waitingForBatch?: boolean; message?: string; progress?: { stage?: string; message?: string } | null } | null
  onOpenLibrary: (item?: string) => void
}) {
  const library = useResourceLibrary()
  const railActivity = useRailActivity()
  const hero = deriveAtlasHeroProgress(library.entries, railActivity, worldStatus)
  const heading = hero?.heading ?? (worldStatus?.message || 'Preparing World History Atlas')
  const description = hero?.description ?? 'Building the offline map index. The map opens automatically when ready.'
  const summary = hero?.summary ?? (worldStatus?.progress?.message ?? 'Preparing offline map index')
  const stepSubtitle = hero?.stepSubtitle ?? null
  const percent = hero?.percent ?? null
  const showLibraryAction = hero?.batchMode || worldStatus?.waitingForBatch === true

  return (
    <section aria-labelledby="atlas-preparing-heading" role="status" className="grid w-full max-w-md gap-4 rounded-2xl bg-study-surface p-6 text-center shadow-sm inset-ring inset-ring-study-ink/10 sm:p-8">
      <GlobeAltIcon
        aria-hidden="true"
        className={mergeClassNames(
          'mx-auto size-9 fill-study-dim',
          percent === null && 'animate-pulse motion-reduce:animate-none',
        )}
      />
      <div className="grid gap-1.5">
        <h2 id="atlas-preparing-heading" className="text-reading text-balance text-2xl/8 font-medium text-study-ink">{heading}</h2>
        <p className="text-pretty text-style-body text-study-muted">{description}</p>
      </div>
      <div className="grid gap-2 pt-1">
        <p className="text-style-meta font-medium text-study-ink tabular-nums">{summary}</p>
        <AtlasProgressBar percent={percent} label={heading} />
        {stepSubtitle ? (
          <p className="truncate text-style-meta text-study-muted">{stepSubtitle}</p>
        ) : null}
        {showLibraryAction ? (
          <div className="pt-1">
            <Button size="compact" tone="ghost" onClick={() => onOpenLibrary(hero?.primaryResourceId ?? 'world-history-atlas')}>
              View in Library
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}

// One calm centered card when the World history map is not installed yet: displays unified
// starter-bundle progress when a download batch is running (synchronized with the rail), or
// offers direct download / jumping to Library without overlapping cards. When opened from
// Library's online OpenHistoricalMap ("Show on atlas"), clearly explains that OpenHistoricalMap
// overlays roads and towns on top of the World history map and offers 1-click download & open.
function AtlasEmptyState({ onInstalled, onOpenLibrary, requestedLiveOverlay = false }: {
  onInstalled: () => void
  onOpenLibrary: (item?: string) => void
  requestedLiveOverlay?: boolean
}) {
  const library = useResourceLibrary()
  const railActivity = useRailActivity()
  const [starting, setStarting] = useState(false)
  const [downloadProblem, setDownloadProblem] = useState<string | null>(null)
  const entry = library.entries.find((item) => item.resource.id === 'world-history-atlas') ?? null
  const status = entry?.state.status
  const downloadSize = formatBytes(entry?.resource.estimatedDownloadBytes ?? null)
  const fullSize = formatDownloadAndDiskSize(entry?.resource.estimatedDownloadBytes ?? null, entry?.resource.requiredDiskBytes)
  const hero = deriveAtlasHeroProgress(library.entries, railActivity, null)
  const inFlight = starting || hero !== null || (status !== undefined && ATLAS_INSTALLING_STATUSES.has(status))
  const installed = status === 'installed' || status === 'update-available'
  const progress = entry?.state.progress ?? null
  const fallbackPercent = progress && typeof progress.completedBytes === 'number' && typeof progress.totalBytes === 'number' && progress.totalBytes > 0
    ? Math.min(100, Math.round((progress.completedBytes / progress.totalBytes) * 100))
    : null
  const percent = hero ? hero.percent : fallbackPercent
  const visibleProblem = downloadProblem ?? (entry?.state.status === 'error' ? formatFailureMessage(entry, false) : null)

  const notifiedInstalled = useRef(false)
  useEffect(() => {
    if (installed && !notifiedInstalled.current) {
      notifiedInstalled.current = true
      onInstalled()
    }
  }, [installed, onInstalled])

  const handleDownload = async () => {
    setDownloadProblem(null)
    if (!entry) {
      onOpenLibrary('world-history-atlas')
      return
    }
    setStarting(true)
    try {
      const action = status === 'paused' || status === 'error' ? 'retry' : 'acquire'
      const result = await library.runAction('world-history-atlas', action)
      if (result.response.ok) {
        for (const companion of companionResourcesToAcquire(entry, library.entries)) {
          void library.runAction(companion.resource.id, 'acquire').catch(() => undefined)
        }
      }
      if (result.payload.failure) {
        setDownloadProblem(formatFailureMessage({ ...entry, state: { ...entry.state, failure: result.payload.failure } }, false))
      }
    } catch {
      onOpenLibrary('world-history-atlas')
    } finally {
      setStarting(false)
    }
  }

  const idleHeading = requestedLiveOverlay ? 'OpenHistoricalMap needs the base map' : 'World history atlas'
  const idleDescription = requestedLiveOverlay
    ? `OpenHistoricalMap adds online historical roads, rivers, and towns on top of the World history map${fullSize ? ` (${fullSize})` : ''}. Download the base map to open it.`
    : `Download the World history map to explore borders, cities, and places across time.${fullSize ? ` (${fullSize})` : ''}`
  const primaryButtonLabel = requestedLiveOverlay
    ? (downloadSize ? `Download World history map & open · ${downloadSize}` : 'Download World history map & open')
    : (downloadSize ? `Download World history map · ${downloadSize}` : 'Download World history map')

  return (
    <section aria-labelledby="atlas-empty-heading" className="grid w-full max-w-md gap-4 rounded-2xl bg-study-surface p-6 text-center shadow-sm inset-ring inset-ring-study-ink/10 sm:p-8">
      <GlobeAltIcon aria-hidden="true" className="mx-auto size-9 fill-study-dim" />
      <div className="grid gap-1.5">
        <h2 id="atlas-empty-heading" className="text-reading text-balance text-2xl/8 font-medium text-study-ink">
          {inFlight ? (hero?.heading ?? 'Setting up World History Atlas') : idleHeading}
        </h2>
        <p className="text-pretty text-style-body text-study-muted">
          {inFlight
            ? (hero?.description ?? (requestedLiveOverlay
              ? 'Downloading the World history map so OpenHistoricalMap roads and towns can open on top of it.'
              : 'Downloading borders, coastlines, places, and rulers for offline use.'))
            : idleDescription}
        </p>
      </div>
      {inFlight ? (
        <div role="status" className="grid gap-2 pt-1">
          <p className="text-style-meta font-medium text-study-ink tabular-nums">
            {hero?.summary ?? (
              status === 'verifying' ? 'Verifying World history map…'
                : status === 'activating' || status === 'indexing' ? 'Preparing World history map…'
                  : percent !== null ? `Downloading World history map… ${percent}%`
                    : 'Downloading World history map…'
            )}
          </p>
          <AtlasProgressBar percent={percent} label={hero?.heading ?? 'World history atlas setup progress'} />
          {hero?.stepSubtitle ? (
            <p className="truncate text-style-meta text-study-muted">{hero.stepSubtitle}</p>
          ) : null}
          <div className="pt-1">
            <Button size="compact" tone="ghost" onClick={() => onOpenLibrary(hero?.primaryResourceId ?? 'world-history-atlas')}>
              View in Library
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 pt-1">
          {visibleProblem ? (
            <p role="alert" className="text-pretty text-style-meta text-study-danger-text">{visibleProblem}</p>
          ) : null}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button tone="primary" onClick={() => void handleDownload()}>
              {primaryButtonLabel}
            </Button>
            <Button tone="secondary" onClick={() => onOpenLibrary()}>
              Browse Library
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}

// Compact floating journey bar on Atlas: keeps >85% of the historical map calm and
// unobstructed for entity views while offering instant ‹ › stepping, era readout, and 1-click List.
function CompactJourneyBar({
  books,
  canSimplify = false,
  crossSurfaceJump = null,
  graphMode = 'full',
  journey,
  onClear,
  onExpand,
  onGraphModeChange,
  onSelectBook,
  onSelectStop,
  onTogglePresenceFilter,
  presenceCounts,
  presenceFilter,
  returnBookId,
  selectedBookId,
  selectedStop,
  showLines = false,
  surfaceTitleMap,
  viewMode,
  yearLabel,
}: {
  journey: EnrichedJourneyView
  viewMode: JourneyViewMode
  showLines?: boolean
  graphMode?: JourneyGraphMode
  canSimplify?: boolean
  onGraphModeChange?: (mode: JourneyGraphMode) => void
  yearLabel: string
  selectedStop: number | null
  books?: readonly JourneyBookOption[]
  selectedBookId?: string | null
  returnBookId?: string | null
  onSelectBook?: (bookId: string | null) => void
  presenceFilter: JourneyPresenceFilter
  presenceCounts: { present: number; mentioned: number; total: number; hasSplit: boolean }
  onSelectStop: (stop: number | null) => void
  crossSurfaceJump?: { previous: CrossSurfaceStopTarget | null; next: CrossSurfaceStopTarget | null } | null
  surfaceTitleMap?: ReadonlyMap<string, string>
  onTogglePresenceFilter?: () => void
  onExpand: () => void
  onClear: () => void
}) {
  const placesCount = useMemo(() => derivePlaceGroups(journey).length, [journey])
  const simplified = useMemo(
    () => (viewMode === 'stops' && graphMode === 'simplified' ? simplifyJourneyGraph(journey) : null),
    [journey, viewMode, graphMode],
  )
  const useSimplifiedBar = viewMode === 'stops' && graphMode === 'simplified' && Boolean(simplified?.hasSimplification) && (simplified?.nodes.length ?? 0) > 0
  const stopCount = journey.stops.length
  const displayedStopCount = useSimplifiedBar && simplified ? simplified.primaryCount : stopCount
  const activeBook = books && selectedBookId ? books.find((book) => book.id === selectedBookId) ?? null : null
  const returnBook = books && returnBookId ? books.find((book) => book.id === returnBookId) ?? null : null
  const subjectName = journey.subjectLabel?.trim()
    || journey.title.replace(/^Places in\s+/i, '').replace(/(?:’s|'|’)\s*passages$/i, '').replace(/\s+on the map$/i, '')
  const countText = viewMode === 'places'
    ? `${placesCount.toLocaleString('en-US')} ${placesCount === 1 ? 'place' : 'places'}`
    : `${displayedStopCount.toLocaleString('en-US')} ${displayedStopCount === 1 ? 'stop' : 'stops'}`
  const selectedAnnotation = useSimplifiedBar && simplified && selectedStop !== null
    ? simplified.annotationByStop.get(selectedStop) ?? null
    : null
  const stepPrevious = () => {
    if (stopCount === 0) return
    if (useSimplifiedBar && simplified) {
      const primaryStops = simplified.nodes
      if (selectedStop === null) {
        onSelectStop(primaryStops[primaryStops.length - 1].anchorStopNumber)
        return
      }
      const currentPrimary = selectedAnnotation?.primaryNumber ?? 1
      const previousIndex = currentPrimary <= 1 ? primaryStops.length - 1 : currentPrimary - 2
      onSelectStop(primaryStops[previousIndex].anchorStopNumber)
      return
    }
    onSelectStop(selectedStop === null || selectedStop <= 1 ? stopCount : selectedStop - 1)
  }
  const stepNext = () => {
    if (stopCount === 0) return
    if (useSimplifiedBar && simplified) {
      const primaryStops = simplified.nodes
      if (selectedStop === null) {
        onSelectStop(primaryStops[0].anchorStopNumber)
        return
      }
      const currentPrimary = selectedAnnotation?.primaryNumber ?? 1
      const nextIndex = currentPrimary >= primaryStops.length ? 0 : currentPrimary
      onSelectStop(primaryStops[nextIndex].anchorStopNumber)
      return
    }
    onSelectStop(selectedStop === null || selectedStop >= stopCount ? 1 : selectedStop + 1)
  }
  const stepCounterText = useSimplifiedBar && simplified
    ? selectedStop !== null
      ? `${selectedAnnotation?.displayLabel ?? selectedStop}/${simplified.primaryCount}`
      : `1/${simplified.primaryCount}`
    : selectedStop !== null
      ? `${selectedStop}/${stopCount}`
      : `1/${stopCount}`

  return (
    <div
      role="region"
      aria-label="Journey bar"
      data-compact-journey-bar="true"
      className="pointer-events-auto flex min-h-10 max-w-full flex-wrap items-center gap-1.5 rounded-full bg-study-base/94 py-1 pr-1.5 pl-3.5 shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur"
    >
      <span className="max-w-40 truncate text-style-body font-medium text-study-ink">{subjectName}</span>
      <span aria-hidden="true" className="text-study-faint">·</span>
      <span className="text-style-meta tabular-nums text-study-text">{countText}</span>
      {viewMode === 'stops' && showLines && canSimplify && onGraphModeChange ? (
        <button
          type="button"
          data-compact-graph-mode-pill="true"
          onClick={() => onGraphModeChange(graphMode === 'simplified' ? 'full' : 'simplified')}
          title={graphMode === 'simplified' ? 'Showing simplified forward route — click for full route' : 'Showing full route — click for simplified forward route'}
          aria-label={graphMode === 'simplified' ? 'Simplified route. Switch to full route' : 'Full route. Switch to simplified route'}
          className={mergeClassNames(
            'rounded-full px-2 py-0.5 text-style-meta font-medium focus-visible:outline-2 focus-visible:outline-study-accent',
            graphMode === 'simplified'
              ? 'bg-study-accent-soft text-study-accent-text hover:bg-study-accent/20'
              : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/5',
          )}
        >
          {graphMode === 'simplified' ? 'Simplified' : 'Full'}
        </button>
      ) : null}
      {books && books.length >= 2 && onSelectBook ? (
        (activeBook || returnBook) ? (
          <div
            role="group"
            aria-label="Book filter"
            data-compact-book-pill="true"
            className="inline-flex items-center rounded-full bg-study-surface p-0.5 inset-ring inset-ring-study-ink/12"
          >
            <button
              type="button"
              aria-pressed={Boolean(activeBook)}
              onClick={() => {
                const targetId = (activeBook ?? returnBook)?.id
                if (targetId && !activeBook) onSelectBook(targetId)
              }}
              className={mergeClassNames(
                'rounded-full px-2 py-0.5 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                activeBook
                  ? 'bg-study-accent-soft text-study-accent-text'
                  : 'text-study-muted hover:text-study-text',
              )}
            >
              {(activeBook ?? returnBook)!.label}
            </button>
            <button
              type="button"
              aria-pressed={!activeBook}
              onClick={() => {
                if (activeBook) onSelectBook(null)
              }}
              className={mergeClassNames(
                'rounded-full px-2 py-0.5 text-style-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                !activeBook
                  ? 'bg-study-accent-soft text-study-accent-text'
                  : 'text-study-muted hover:text-study-text',
              )}
            >
              All books
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-compact-book-pill="true"
            onClick={onExpand}
            title="Showing all books — open list to filter by book"
            aria-label="Showing all books. Choose a book"
            className="inline-flex items-center gap-1 rounded-full bg-study-surface px-2 py-0.5 text-style-meta font-medium text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <span>All books</span>
            <span aria-hidden="true" className="text-study-muted">▾</span>
          </button>
        )
      ) : null}
      {presenceCounts.hasSplit && onTogglePresenceFilter ? (
        <button
          type="button"
          onClick={onTogglePresenceFilter}
          title={presenceFilter === 'present' ? 'Showing likely here — click for all mentions' : 'Showing all mentions — click for likely here'}
          className="rounded-full bg-study-accent-soft px-2 py-0.5 text-style-meta font-medium text-study-accent-text hover:bg-study-accent/20 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          {presenceFilter === 'present' ? 'Likely here' : 'All mentions'}
        </button>
      ) : null}
      <span aria-hidden="true" className="text-study-faint">·</span>
      <span className="text-style-meta tabular-nums text-study-muted">{yearLabel}</span>
      {crossSurfaceJump?.next ? (
        <button
          type="button"
          data-cross-surface-jump="next"
          onClick={() => onSelectStop(crossSurfaceJump.next!.stop)}
          className="inline-flex min-h-7 items-center gap-1 rounded-full bg-study-accent-soft px-2.5 py-0.5 text-style-meta font-medium text-study-accent-text inset-ring inset-ring-study-accent/30 hover:bg-study-accent/20 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          Jump to {surfaceTitleMap?.get(crossSurfaceJump.next.surfaceId) ?? crossSurfaceJump.next.surfaceId} · Stop {crossSurfaceJump.next.stop} ↗
        </button>
      ) : crossSurfaceJump?.previous ? (
        <button
          type="button"
          data-cross-surface-jump="previous"
          onClick={() => onSelectStop(crossSurfaceJump.previous!.stop)}
          className="inline-flex min-h-7 items-center gap-1 rounded-full bg-study-surface px-2.5 py-0.5 text-style-meta font-medium text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          Back to {surfaceTitleMap?.get(crossSurfaceJump.previous.surfaceId) ?? crossSurfaceJump.previous.surfaceId} · Stop {crossSurfaceJump.previous.stop} ↗
        </button>
      ) : null}
      {stopCount > 0 ? (
        <>
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-study-ink/12" />
          <div role="group" aria-label="Step through stops" className="flex items-center gap-0.5">
            <IconButton label="Previous stop" title="Previous stop" onClick={stepPrevious} className="size-7">
              <ChevronLeftIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
            <span className="min-w-10 text-center text-style-meta tabular-nums text-study-text">
              {stepCounterText}
            </span>
            <IconButton label="Next stop" title="Next stop" onClick={stepNext} className="size-7">
              <ChevronRightIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          </div>
        </>
      ) : null}
      <Button size="compact" tone="secondary" onClick={onExpand} className="rounded-full">
        <Bars3BottomLeftIcon aria-hidden="true" className="size-3.5 fill-current" />
        List
      </Button>
      <IconButton label="Clear map" title="Clear map" onClick={onClear} className="size-7">
        <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
    </div>
  )
}

// Zoom in, zoom out, and back to north, floating beside Layers. The compass needle turns with
// the map so it always points north.
function MapNavigationButtons({ bearing, className, controls }: { bearing: number; className?: string; controls: WorldMapControls }) {
  return (
    <div role="group" aria-label="Map view" className={mergeClassNames('flex rounded-lg bg-study-base/92 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur [&_button]:!size-10', className)}>
      <IconButton label="Zoom in" onClick={controls.zoomIn}>
        <PlusIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
      <IconButton label="Zoom out" onClick={controls.zoomOut}>
        <MinusIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
      <IconButton label="Turn the map to face north" onClick={controls.resetNorth}>
        <ArrowUpIcon aria-hidden="true" className="size-4 fill-current" style={{ transform: `rotate(${-bearing}deg)` }} />
      </IconButton>
    </div>
  )
}

// Every source on the map, with its licence, behind a quiet "Map credits" disclosure. The
// live layer's credit line stays visible while it draws, as its licence asks.
// The decorations' source as the map key's sources list shows it.
function decorationKeyCredit(source: SettlementArtSource): AtlasCredit {
  return {
    id: `decorations:${source.id}`,
    label: 'Ships and compass roses',
    attribution: source.name,
    license: source.rights,
    licenseUrl: source.licenseUrl ?? '',
    url: source.url ?? '',
    version: '',
  }
}

function MapCredits({ backgroundSources, className, decorationCredits = [], liveAttribution, mapArtCredits, physicalMapCredit, sceneCredits }: {
  backgroundSources: readonly BackgroundMapSource[]
  className?: string
  // The ships' and compass roses' source, from the city and settlement art pack.
  decorationCredits?: readonly SettlementArtSource[]
  liveAttribution: string | null
  mapArtCredits: readonly AtlasCredit[]
  physicalMapCredit: AtlasCredit | null
  sceneCredits: readonly AtlasCredit[]
}) {
  const linkClass = 'rounded-sm text-study-accent-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent'
  const creditLine = (credit: AtlasCredit, key: string) => (
    <p key={key}>
      {credit.attribution}{' '}
      {credit.url ? (
        <SourcePreviewLink href={credit.url} title={credit.label || credit.attribution} description={credit.attribution} className={linkClass}>
          Source
        </SourcePreviewLink>
      ) : 'Source'}
      {' · '}
      {credit.licenseUrl ? (
        <SourcePreviewLink href={credit.licenseUrl} title={credit.license} description={credit.attribution} className={linkClass}>
          {credit.license}
        </SourcePreviewLink>
      ) : credit.license}
    </p>
  )
  return (
    <div className={mergeClassNames('grid max-w-[min(34rem,60vw)] justify-items-end gap-1', className)}>
      {liveAttribution ? (
        <p className="max-w-72 truncate rounded-md bg-study-base/88 px-2 py-1 text-style-meta shadow-sm backdrop-blur">{liveAttribution}</p>
      ) : null}
      <details className="group w-max max-w-full rounded-lg bg-study-base/92 text-style-meta shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 px-2.5 py-1.5 text-study-muted marker:hidden hover:text-study-ink">
          Map credits <span aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none">▴</span>
        </summary>
        <div className="grid max-h-48 gap-2 overflow-y-auto border-t panel-divider px-3 py-2 text-left">
          {physicalMapCredit ? creditLine(physicalMapCredit, 'physical') : null}
          {mapArtCredits.map((credit) => creditLine(credit, `map-art:${credit.id}`))}
          {decorationCredits.map((credit) => (
            <p key={`decorations:${credit.id}`}>
              Ships and compass roses:{' '}
              {credit.url ? (
                <SourcePreviewLink href={credit.url} title={credit.name} description={credit.rights} className={linkClass}>
                  {credit.name}
                </SourcePreviewLink>
              ) : credit.name}
              {' · '}
              {credit.licenseUrl ? (
                <SourcePreviewLink href={credit.licenseUrl} title={credit.rights} description={credit.name} className={linkClass}>
                  {credit.rights}
                </SourcePreviewLink>
              ) : credit.rights}
            </p>
          ))}
          {sceneCredits.map((credit) => creditLine(credit, credit.id))}
          {backgroundSources.map((source) => (
            <p key={source.id}>
              {source.attribution}{' '}
              <SourcePreviewLink href={source.sourceUrl} title={source.label} description={source.attribution} className={linkClass}>
                Source
              </SourcePreviewLink>
              {' · '}
              <SourcePreviewLink href={source.licenseUrl} title={source.licenseId} description={source.attribution} className={linkClass}>
                {source.licenseId}
              </SourcePreviewLink>
            </p>
          ))}
          {liveAttribution ? <p>{liveAttribution}</p> : null}
        </div>
      </details>
    </div>
  )
}

// Calm Atlas World & Surface breadcrumb switcher, Deck/Level selector pill (for multi-deck
// structures), and portal quick-entry chips. Never rendered when only Earth with 1 surface exists.
function WorldSurfaceNavBar({
  activeLevelId,
  activeSurface,
  activeWorld,
  breadcrumbs,
  onSelectLevel,
  onSelectPortal,
  onSelectSurface,
  onSelectWorld,
  portals,
  worlds,
}: {
  worlds: readonly InstalledWorld[]
  activeWorld: InstalledWorld
  activeSurface: InstalledWorldSurface
  breadcrumbs: readonly InstalledWorldSurface[]
  activeLevelId: string | null
  portals: readonly WorldSurfacePortal[]
  onSelectWorld: (worldId: string) => void
  onSelectSurface: (surfaceId: string) => void
  onSelectLevel: (levelId: string) => void
  onSelectPortal: (portal: WorldSurfacePortal) => void
}) {
  const orderedLevels = useMemo(
    () => [...activeSurface.levels].sort((left, right) => left.elevationOrder - right.elevationOrder),
    [activeSurface.levels],
  )

  return (
    <div
      data-world-surface-nav="true"
      className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
    >
      <nav
        aria-label="World and surface navigation"
        className="flex min-h-9 min-w-0 max-w-full flex-wrap items-center gap-1 rounded-lg bg-study-base/92 px-2 py-1 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur"
      >
        {worlds.length > 1 ? (
          <label className="inline-flex items-center gap-1 text-style-meta font-medium text-study-ink">
            <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
            <span className="sr-only">World</span>
            <select
              aria-label="Active world"
              data-world-switcher-select="true"
              value={activeWorld.worldId}
              onChange={(event) => onSelectWorld(event.target.value)}
              className="max-w-44 truncate bg-transparent pr-1 text-style-meta font-medium text-study-ink focus:outline-none"
            >
              {worlds.map((world) => (
                <option key={world.worldId} value={world.worldId}>{world.title}</option>
              ))}
            </select>
          </label>
        ) : (
          <span className="inline-flex items-center gap-1 text-style-meta font-medium text-study-ink">
            <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
            {activeWorld.title}
          </span>
        )}

        {activeWorld.surfaces.length > 1 && !(breadcrumbs.length <= 1 && activeSurface.title === activeWorld.title && portals.length > 0) ? (
          <ol aria-label="Surface breadcrumb" className="flex flex-wrap items-center gap-1">
            {breadcrumbs
              .slice(0, -1)
              .filter((crumb, index) => !(index === 0 && crumb.title === activeWorld.title))
              .map((crumb) => (
                <li key={crumb.surfaceId} className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="text-study-faint">▸</span>
                  <button
                    type="button"
                    data-surface-crumb={crumb.surfaceId}
                    onClick={() => onSelectSurface(crumb.surfaceId)}
                    className="max-w-40 truncate rounded-md px-1.5 py-0.5 text-style-meta font-medium text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    {crumb.title}
                  </button>
                </li>
              ))}
            <li className="inline-flex items-center gap-1">
              <span aria-hidden="true" className="text-study-faint">▸</span>
              <label className="inline-flex items-center">
                <span className="sr-only">Surface</span>
                <select
                  aria-label="Active surface"
                  aria-current="location"
                  data-surface-switcher-select="true"
                  data-active-surface-crumb={activeSurface.surfaceId}
                  value={activeSurface.surfaceId}
                  onChange={(event) => onSelectSurface(event.target.value)}
                  className="max-w-48 truncate rounded-md bg-study-elevated px-2 py-0.5 text-style-meta font-medium text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                >
                  {activeWorld.surfaces.map((surface) => (
                    <option key={surface.surfaceId} value={surface.surfaceId}>{surface.title}</option>
                  ))}
                </select>
              </label>
            </li>
          </ol>
        ) : null}
      </nav>

      {activeSurface.kind === 'structure' && orderedLevels.length > 0 ? (
        <div
          role="group"
          aria-label="Deck or level selector"
          data-deck-level-selector="true"
          className="inline-flex min-h-9 flex-wrap items-center gap-1 rounded-lg bg-study-base/92 p-1 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur"
        >
          {orderedLevels.map((level) => {
            const selected = level.levelId === activeLevelId
            return (
              <button
                key={level.levelId}
                type="button"
                aria-pressed={selected}
                data-level-pill={level.levelId}
                onClick={() => onSelectLevel(level.levelId)}
                className={mergeClassNames(
                  'min-h-7 rounded-md px-2.5 py-0.5 text-style-meta font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-study-accent',
                  selected
                    ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30'
                    : 'text-study-text hover:bg-study-ink/5 hover:text-study-ink',
                )}
              >
                {level.label}
              </button>
            )
          })}
        </div>
      ) : null}

      {portals.length > 0 ? (
        <div role="group" aria-label="Surface portals" data-surface-portals="true" className="flex flex-wrap items-center gap-1">
          {portals.slice(0, 3).map((portal) => (
            <button
              key={portal.portalId}
              type="button"
              data-portal-action={portal.portalId}
              onClick={() => onSelectPortal(portal)}
              className="inline-flex min-h-8 items-center gap-1 rounded-full bg-study-overlay/94 px-2.5 py-1 text-style-meta font-medium text-study-accent-text shadow-xs inset-ring inset-ring-study-accent/30 backdrop-blur hover:bg-study-accent-soft focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <span>{portal.label}</span>
              <span aria-hidden="true">↗</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function CustomFeatureInspector({
  feature,
  onEnterPortal,
  portals,
  surface,
  world,
}: {
  feature: { id: string; properties: Record<string, unknown> }
  world: InstalledWorld
  surface: InstalledWorldSurface
  portals: readonly WorldSurfacePortal[]
  onEnterPortal: (portal: WorldSurfacePortal) => void
}) {
  const props = feature.properties
  const name = String(props.name ?? feature.id)
  const kind = String(props.kind ?? 'Feature')
  const description = typeof props.description === 'string' && props.description.trim() ? props.description.trim() : null
  const startTick = typeof props.startTick === 'number' ? props.startTick : null
  const endTick = typeof props.endTick === 'number' ? props.endTick : null
  const spanLabel = startTick !== null || endTick !== null
    ? [
        startTick !== null ? formatWorldTick(startTick, world.calendar) : null,
        endTick !== null ? formatWorldTick(endTick, world.calendar) : null,
      ].filter(Boolean).join(' – ')
    : null
  const capitalOf = typeof props.capitalOf === 'string' && props.capitalOf.trim() ? props.capitalOf.trim() : null

  return (
    <div className="grid gap-3 p-4">
      <div className="grid gap-1">
        <p className="text-style-meta text-study-muted">{surface.title} · {kind}</p>
        <h3 className="text-style-title text-study-ink">{name}</h3>
        {capitalOf ? <p className="text-style-meta text-study-text">Capital of {capitalOf}</p> : null}
        {spanLabel ? <p className="text-style-meta tabular-nums text-study-muted">{spanLabel}</p> : null}
      </div>
      {description ? <p className="text-style-body text-pretty text-study-text">{description}</p> : null}
      {portals.length > 0 ? (
        <div className="grid gap-1.5 border-t panel-divider pt-3">
          <p className="text-style-label">Connected surfaces</p>
          <div className="flex flex-wrap gap-1.5">
            {portals.map((portal) => (
              <Button key={portal.portalId} size="compact" tone="primary" onClick={() => onEnterPortal(portal)}>
                {portal.label} ↗
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function CustomWorldTimelineBar({
  calendar,
  className,
  onSelectMilestone,
  onTickChange,
  onTogglePlay,
  playing,
  tick,
}: {
  calendar: WorldCalendar
  className?: string
  tick: number
  playing: boolean
  onTogglePlay: () => void
  onTickChange: (tick: number) => void
  onSelectMilestone: (milestone: NonNullable<WorldCalendar['scrubberMilestones']>[number]) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [problem, setProblem] = useState<'invalid' | 'out-of-range' | null>(null)
  const [hoverTick, setHoverTick] = useState<{ x: number; label: string } | null>(null)
  const label = formatWorldTick(tick, calendar)
  const minTick = calendar.minTick
  const maxTick = Math.max(minTick + 1, calendar.maxTick)
  const milestones = calendar.scrubberMilestones ?? []
  const displayValue = draft ?? label

  const applyDraft = () => {
    if (draft === null || draft.trim() === '' || draft.trim() === label) {
      setDraft(null)
      setProblem(null)
      return
    }
    const parsed = parseWorldTickInput(draft, calendar)
    if (parsed.kind !== 'ok') {
      setProblem(parsed.kind)
      return
    }
    setDraft(null)
    setProblem(null)
    onTickChange(parsed.year)
  }

  return (
    <section
      aria-label={`${calendar.label} timeline`}
      data-custom-world-timeline="true"
      className={mergeClassNames(
        'atlas-timeline-bar @container rounded-xl bg-study-base/94 px-2 py-1.5 shadow-lg inset-ring inset-ring-study-ink/10 backdrop-blur',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <IconButton
          label={playing ? 'Pause' : `Play through ${calendar.label}`}
          selected={playing}
          onClick={onTogglePlay}
          className="atlas-timeline-btn shrink-0"
        >
          {playing ? <PauseIcon aria-hidden="true" className="size-4" /> : <PlayIcon aria-hidden="true" className="size-4" />}
        </IconButton>

        <div className="relative shrink-0">
          <input
            type="text"
            aria-label={`${calendar.label} year`}
            data-custom-timeline-input="true"
            value={displayValue}
            autoComplete="off"
            spellCheck={false}
            onFocus={(event) => {
              setDraft(label)
              const target = event.currentTarget
              window.requestAnimationFrame(() => target.select())
            }}
            onChange={(event) => {
              setDraft(event.target.value)
              if (problem) setProblem(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                applyDraft()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(null)
                setProblem(null)
                event.currentTarget.blur()
              }
            }}
            onBlur={() => {
              setDraft(null)
              setProblem(null)
            }}
            style={{ width: `calc(${Math.min(20, Math.max(7, displayValue.length))}ch + 1rem)` }}
            className="atlas-timeline-year min-h-9 rounded-lg bg-transparent px-2 text-style-body font-medium text-study-ink tabular-nums hover:bg-study-ink/5 focus:bg-study-surface focus:outline-2 focus:-outline-offset-1 focus:outline-study-accent"
          />
          {problem ? (
            <p
              role="status"
              className="absolute bottom-full left-0 mb-2 w-max max-w-64 rounded-md bg-study-overlay px-2.5 py-1.5 text-style-meta text-study-warning-text shadow-md inset-ring inset-ring-study-ink/10"
            >
              {problem === 'out-of-range'
                ? `Covers ${formatWorldTick(minTick, calendar)} to ${formatWorldTick(maxTick, calendar)}.`
                : `Enter a year such as ${formatWorldTick(calendar.defaultTick, calendar)}.`}
            </p>
          ) : null}
        </div>

        <div className="relative grid min-w-0 flex-1 gap-0.5 py-1">
          {hoverTick ? (
            <span
              role="tooltip"
              style={{ left: `${Math.min(90, Math.max(10, hoverTick.x))}%` }}
              className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 rounded-md bg-study-elevated px-2 py-0.5 text-style-meta whitespace-nowrap text-study-ink shadow-md inset-ring inset-ring-study-ink/15"
            >
              {hoverTick.label}
            </span>
          ) : null}
          <input
            type="range"
            min={minTick}
            max={maxTick}
            step={1}
            value={tick}
            aria-label={`Selected ${calendar.unitLabel ?? 'year'} in ${calendar.label}`}
            aria-valuetext={label}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              if (rect.width <= 0) return
              const share = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
              const hovered = Math.round(minTick + (maxTick - minTick) * share)
              setHoverTick({ x: share * 100, label: formatWorldTick(hovered, calendar) })
            }}
            onPointerLeave={() => setHoverTick(null)}
            onChange={(event) => onTickChange(Number(event.target.value))}
            className="atlas-timeline-slider relative z-10 h-7 w-full min-w-20 cursor-pointer accent-study-accent"
          />
          {milestones.length > 0 ? (
            <div role="group" aria-label="Era milestones" className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              {milestones.map((milestone) => {
                const active = milestone.tick === tick
                return (
                  <button
                    key={`${milestone.tick}:${milestone.label}`}
                    type="button"
                    data-custom-milestone={milestone.tick}
                    aria-pressed={active}
                    onClick={() => onSelectMilestone(milestone)}
                    className={mergeClassNames(
                      'min-h-6 rounded-md px-1.5 py-0.5 text-[0.75rem] leading-tight whitespace-nowrap focus-visible:outline-2 focus-visible:outline-study-accent',
                      active
                        ? 'bg-study-accent-soft font-medium text-study-accent-text'
                        : 'text-study-muted hover:bg-study-ink/5 hover:text-study-ink',
                    )}
                  >
                    {milestone.label} · {formatWorldTick(milestone.tick, calendar)}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
