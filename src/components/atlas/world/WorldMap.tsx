// MapLibre-backed worldwide history atlas renderer (spec 5.3, 7.2). The parent owns scene
// fetching, layer toggles, the selected year, and selection state; this component's outputs
// are viewport reports, selections, and the zoom and north controls it hands back. The CSP
// build of maplibre-gl is loaded with an explicit worker URL so the map never relies on blob:
// workers or eval, matching the study server's strict content-security policy. Every drawn
// location comes from installed scene data, the reader's books, a journey the parent derived
// from them, or the live OHM tiles -- never an invented position (spec 4).

import maplibregl from 'maplibre-gl/dist/maplibre-gl-csp'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-csp-worker?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type {
  AddLayerObject,
  FilterSpecification,
  GeoJSONSource,
  GeoJSONSourceSpecification,
  Map as MapLibreMap,
  MapGeoJSONFeature,
  MapStyleImageMissingEvent,
  StyleSpecification,
  VectorSourceSpecification,
} from 'maplibre-gl'

import type { Geometry, LonLat } from '../../../domain/atlas'
import { DEFAULT_TERRAIN_OPACITY, effectiveTerrainMaxZoom, terrainSemanticIdFromKey, terrainSourceKey, type BackgroundMapSource } from '../../../domain/background-maps'
import type { Reference } from '../../../domain/corpus'
import type { AtlasCredit, WorldFeature, WorldLayerId, WorldScene } from '../../../domain/world-atlas'
import { absoluteApiUrl, apiUrl } from '../../../resources/api-url'
import type { WorldPhysicalResponse, WorldSeaResponse } from '../../../resources/world-atlas-api'
import { WORLD_ATLAS_YEAR_TILE_LAYERS, worldAtlasTileTemplate } from '../../../resources/world-atlas-tiles'
import {
  readWorldMapArtMeta,
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_REGISTERS,
  WORLD_MAP_ART_REGISTER_ZOOMS,
  WORLD_MAP_ART_VECTOR_LAYERS,
  WORLD_MAP_ART_VECTOR_SOURCE_ID,
  worldMapArtMetaUrl,
  worldMapArtRasterTileTemplate,
  worldMapArtVectorTileTemplate,
  type WorldMapArtMeta,
  type WorldMapArtRegister,
  type WorldMapArtVectorLayer,
} from '../../../resources/world-map-art'
import { WORLD_MAP_ART_ASSETS } from '../../../resources/world-map-art-assets'
import { settlementArtImageUrl, type MapDecorationRule } from '../../../resources/world-settlement-art'
import type { AtlasContextPlace, AtlasPlace } from '../../../resources/atlas-api'
import type { OhmFeature } from '../mvt'
import { subscribeToTextScale, textScale } from '../../layout/text-scale'
import { mergeClassNames } from '../../merge-class-names'
import { displayPlaceName } from '../place-display'
import { DEFAULT_WORLD_BASEMAP_ID, riverCasingWidthExpression, riverWidthExpression, worldBasemapStyle, type WorldBasemapColors, type WorldBasemapStyle } from './basemap-styles'
import { placeLabelSortKey } from './label-priority'
import { FeatureCard } from './FeatureCard'
import { centreCamera, fitCamera, focusCamera, type FrameCamera, type FrameViewport } from './frame-camera'
import { journeyMapAtZoom, journeyQuarterZoom, journeyTierZoom, resolveJourneyPreviewHeading, type JourneyMapData, type JourneyMapFeature, type JourneyMapTier, type JourneyPointGeometry } from './journey-map'
import { blendLayerColor, type LayerBlendMode } from './layer-studio'
import { MAP_ART_PARTS, isWorldLayerVisible, mapArtNote } from './map-key'
import { installMapTextScale } from './map-text-scale'
import { MAP_ART_RASTER_LAYER_PARTS, MAP_ART_VECTOR_LAYER_PARTS, NO_MAP_ART_PARTS, type MapArtPartVisibility } from './map-art-layers'
import {
  MAP_DECORATION_CLEARANCE_PX,
  inkDecorationPixels,
  isBuiltinDecorationAsset,
  placeMapDecorations,
  readBuiltinDecorationCandidates,
  readDecorationCandidates,
  resolveDecorationRules,
  type CandidateFeature,
  type MapDecorationCandidate,
} from './map-decorations'
import {
  DEFAULT_ATLAS_CRAFT_SETTINGS,
  GRATICULE_LAYER_IDS,
  GRATICULE_SOURCE_ID,
  WATER_PATTERN_IMAGE_IDS,
  buildCartographicGraticuleGeoJson,
  clipGraticuleToWater,
  createEngravedWaterPattern,
  cssColorToRgb,
  graticuleLayers,
  normalizeAtlasCraftSettings,
  renderBuiltinDecorationImage,
  type AtlasCraftSettings,
  type WaterPatternRegister,
} from './atlas-craft-overlays'
import {
  directInteractionLayerIds,
  groundInteractionLayerIds,
  resolveMapInteraction,
  selectionCanUseListingGeometry,
  TILE_SELECTION_TARGETS,
  tileSelectionTarget,
  type MapLens,
  type ResolvedMapInteraction,
  type TileSelectionTarget,
} from './map-interactions'
import { FALLBACK_BIOME_FILL_COLOR, RESOLVE_BIOME_FILL_COLORS } from './biome-palette'
import { formatHistoricalYear } from './year-format'
import { materialArtUrl } from './cards/card-art'

import { PassagePreviewPopup, type PassagePreviewTarget } from './PassagePreviewPopup'
import { previewAfterStopChange, previewPlacement, type PreviewCover, type PreviewPoint, type PreviewSide, type PreviewSize } from './preview-placement'
import {
  TERRITORY_PALETTE,
  isDarkGroundHex,
  territoryFillColorExpression,
  territoryFillOpacityExpression,
  territoryOutlineCasingColorExpression,
  territoryOutlineCasingOpacity,
  territoryOutlineColorExpression,
  territoryOutlineOpacity,
} from './territory-colors'
import {
  planarBoundsToMapBounds,
  planarToMapCoords,
  surfaceCoordsToMapCoords,
  transformGeoJsonToMapCoords,
  type CustomWorldScene,
  type InstalledWorldSurface,
  type WorldSurfacePortal,
} from '../../../resources/worlds-api'
import { bindingOpacity, WORLD_LAYER_OPACITY_BINDINGS } from './world-layer-opacity'
import {
  GAZETTEER_MIN_ZOOM,
  gazetteerPlaceLayout,
  gazetteerPlacePaint,
  placeLabelLayout,
  placeLabelPaint,
  placeMarkPaint,
} from './world-map-places'
import { MAP_GLYPHS_URL, MAP_SERIF_REGULAR, MAP_SERIF_SEMIBOLD, registerMapGlyphs } from './map-glyphs'
import { IN_REALM_MIN_ZOOM, IN_REALM_TRACE_AREA_OPACITY, INSIDE_REALMS_FILTER, OUTSIDE_REALMS_FILTER, TRACE_AREA_IMAGE_ID, TRACE_AREA_OPACITY, traceAreaImage, traceAreaLayout, traceInkFor } from './trace-areas'
import {
  CAPITAL_FILTER,
  FOCUS_RING_IMAGE_ID,
  GLOBE_CAPITAL_MARK_IMAGE_ID,
  GLOBE_GREAT_MARK_IMAGE_ID,
  GLOBE_MAJOR_SETTLEMENT_FILTER,
  GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
  HATCH_IMAGE_ID,
  LOCATED_PLACE_FILTER,
  MAJOR_SETTLEMENT_FILTER,
  MARK_DIAMOND_IMAGE_ID,
  MARK_DISC_IMAGE_ID,
  MARK_ROOM_IMAGE_ID,
  MARK_ROOM_IMAGE_SIZE,
  MINOR_SETTLEMENT_FILTER,
  PLACE_MARKS_MIN_ZOOM,
  ROUGH_PLACE_FILTER,
  capitalDotPaint,
  capitalGlobeMarkImage,
  GLOBE_UNROLL_ZOOMS,
  focusRingImage,
  globeMajorSettlementLayout,
  greatCityGlobeMarkImage,
  hatchImage,
  majorSettlementLabelLayout,
  majorSettlementMarkPaint,
  majorSettlementRoomLayout,
  markDiamondImage,
  namesTakeFirstSpot,
  gazetteerLabelRadialOffset,
  placeLabelRadialOffset,
  selectionLabelRadialOffset,
  settlementLabelRadialOffset,
  markDiscImage,
  minorSettlementHoverPaint,
  minorSettlementLayout,
  minorSettlementPaint,
  roughPlaceAreaLinePaint,
  roughPlaceLabelLayout,
  selectionInkRingPaint,
  selectionLabelLayout,
  selectionOuterRingPaint,
  selectionPaperRingPaint,
  settlementHoverHaloPaint,
  settlementLabelPaint,
  roughPlaceAreaOutlines,
  roughPlaceAreas,
  selectedNameCondition,
  settlementSizePhrase,
  drawnMarks,
  drawnMarksKey,
  LABEL_SPOTS,
  NO_DRAWN_MARKS,
  PLACE_MARK_LAYER_IDS,
  SETTLEMENT_MARK_LAYER_IDS,
  type DrawnMarks,
} from './settlement-marks'
import { gazetteerMapName, labelledGazetteerPlaces } from './gazetteer-names'
import {
  closeReliefHillshadeStops,
  mapArtHillshadeCarriesCloseRelief,
  mapArtHillshadeStops,
  mapArtRasterMaximumZoom,
  mapArtRasterOpacityStops,
  zoomStopsExpression,
} from './map-art-zoom'
import { drawableMapLettering } from './map-lettering'
import {
  BORDERS_TODAY_LAYER_ID,
  COASTAL_RIPPLE_LAYER_IDS,
  COASTLINE_INNER_INK_LAYER_ID,
  COASTLINE_LAYER_ID,
  COASTLINE_RIPPLE_INNER_LAYER_ID,
  COASTLINE_RIPPLE_MID_LAYER_ID,
  COASTLINE_RIPPLE_OUTER_LAYER_ID,
  COASTLINE_SHALLOW_TINT_LAYER_ID,
  COASTLINE_WASH_LAYER_ID,
  LAND_FILL_LAYER_ID,
  LAND_STAND_IN_LAYER_ID,
  PHYSICAL_COASTLINE_SOURCE_ID,
  PHYSICAL_LAND_SOURCE_ID,
  SEA_FILL_LAYER_ID,
  WORLD_BASEMAP_SOURCE_ID,
  WORLD_SEA_MAX_ZOOM,
  WORLD_SEA_SOURCE_ID,
  WORLD_SEA_TILE_TEMPLATE,
  WORLD_SEA_URL,
  groundLayers,
  landStandInLayer,
  landStandInVisible,
  replacePatternImage,
  seaTilesFromAnswer,
  shoreLayers,
  shorePaintEntries,
} from './world-map-ground'

maplibregl.setWorkerUrl(absoluteApiUrl(maplibreWorkerUrl))
// City and place names are set in the app's own serif, drawn into map glyphs in the browser.
registerMapGlyphs((protocol, load) => maplibregl.addProtocol(protocol, load))
const MAP_LABEL_FONTS = { semibold: MAP_SERIF_SEMIBOLD, regular: MAP_SERIF_REGULAR } as const

export interface WorldMapCamera { longitude: number; latitude: number; zoom: number; bearing?: number; pitch?: number }
export interface WorldMapViewportReport {
  camera: WorldMapCamera
  bounds: { west: number; south: number; east: number; north: number }
}
export interface WorldMapPadding { top: number; right: number; bottom: number; left: number }

// One camera move the parent asks for. Each request carries a nonce; the map applies it once,
// as soon as it can (a request that arrives before the map has loaded waits for the load), and
// then reports the nonce through onCameraRequestApplied so the parent can drop it. A request
// is never replayed: a later remount or a switch back from the List shows the map where it is.
//
//   camera  go to this camera, the way Back restores an entry or a saved view arrives late;
//           `animate: false` jumps there
//   frame   bring these bounds into the open part of the map (inside `padding`). When they
//           already fit at the current zoom and are at least partly on screen, the map only
//           pans as far as needed; otherwise it fits them, never zooming deeper than
//           `maxZoom`. With `keepZoom` it only ever pans (a click on the map), and a point
//           the card or the controls would hide is brought to the middle of the open part.
//   focus   centre these bounds in the open part of the map: zoom in to `zoom` when the map
//           is further out, keep a closer zoom, never so close that they do not fit (a
//           selected journey stop). `exactZoom` flies to exactly `zoom`, out as well as in;
//           `arrival` jumps there at exactly `zoom`.
// Every placement is computed by frame-camera.ts, centred in the open part of the map.
export type WorldMapCameraRequest =
  | { kind: 'camera'; camera: WorldMapCamera; animate: boolean; nonce: number }
  | {
      kind: 'frame'
      // [west, south, east, north]; east may exceed 180 for a box across the antimeridian.
      bounds: readonly [number, number, number, number]
      maxZoom: number
      padding: WorldMapPadding
      keepZoom?: boolean
      // Arriving at something (a link, Back, Show on map) fits it to the screen at once, even
      // when it already fits; a click on the map only pans what the card would cover.
      arrival?: boolean
      nonce: number
    }
  | {
      kind: 'focus'
      // [west, south, east, north]; a point is a box of no size.
      bounds: readonly [number, number, number, number]
      zoom: number
      padding: WorldMapPadding
      arrival?: boolean
      exactZoom?: boolean
      nonce: number
    }

// The zoom and north buttons live with the parent's floating controls; the map hands these
// over once it exists and null when it goes away.
export interface WorldMapControls {
  zoomIn: () => void
  zoomOut: () => void
  resetNorth: () => void
}

// What a journey marker's hover preview shows: the stop's place and the first passage that
// placed it there. The parent derives it from its journey (journeyPreview below).
export interface WorldMapJourneyPreview {
  title: string
  subtitle?: string | null
  corpusId: string
  editionId: string | null
  address: string
  displayAddress: string
  subjectEntityKey?: string
  subjectLabel?: string
  placeEntityKey?: string
  placeLabel?: string
  excerpt?: string
}

export interface WorldMapSelectionCandidate {
  id: string
  properties: Record<string, unknown>
}
export interface WorldMapSelectionContext {
  longitude: number
  latitude: number
  family: 'direct' | 'realm' | 'landscape' | 'land-use'
  alsoHere: readonly WorldMapSelectionCandidate[]
}
export interface ReignBaselineFeature {
  type: 'Feature'
  id?: string | number
  geometry: { type: string; coordinates: unknown }
  properties?: Record<string, unknown> | null
}

export interface ReignMapPin {
  id: string
  kind: 'capital' | 'birth' | 'death'
  label: string
  subtitle?: string
  longitude: number
  latitude: number
}

export interface WorldMapProperties {
  scene: WorldScene | null
  // Read once, when the map is built. Every later camera goes through cameraRequest.
  initialCamera: WorldMapCamera
  cameraRequest?: WorldMapCameraRequest | null
  onCameraRequestApplied?: (nonce: number) => void
  onViewportChange: (viewport: WorldMapViewportReport) => void
  onControls?: (controls: WorldMapControls | null) => void
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>>  // absent key = visible
  layerOpacity: Readonly<Record<string, number>>  // absent key = source default strength
  foundation: BackgroundMapSource | null
  terrain: BackgroundMapSource | null
  // The elevation model that redraws land over the coarse painted sea at close zoom, whether or
  // not shaded relief is on (the installed coastline is drawn for world and regional views).
  coastDem?: BackgroundMapSource | null
  /** False when offline-only mode, disabled online map layers, or browser offline state forbids network tile fetches. */
  onlineMapTilesAllowed?: boolean
  terrainExaggeration: number
  environmentLayers: readonly BackgroundMapSource[]
  passive?: boolean
  syncCamera?: WorldMapCamera | null
  onCameraFrame?: (camera: WorldMapCamera) => void
  onMapSourceError?: (sourceId: string) => void
  ohm: {
    enabled: boolean
    tileTemplate: string | null
    attribution: string | null
    minZoom?: number
    maxZoom?: number
    mode?: 'online' | 'offline'
  }
  // The live features drawn in view after each settle (none while the live layer is off): the
  // List's "Live historical detail" table, so nothing the live layer shows is pixels only.
  onVisibleLiveFeatures?: (features: readonly OhmFeature[]) => void
  // The city and place marks drawn in view after each settle, as MapLibre placed them: the map
  // key's legend names only these.
  onDrawnMarks?: (marks: DrawnMarks) => void
  year: number
  grain?: 'year' | 'month' | 'day' | 'hour'
  offsetMs?: number
  // The chosen basemap style preset; the map recolors its ground and overlay-contrast paint in
  // place when this changes (the data sources and layer order never move).
  basemap: WorldBasemapStyle
  // A journey shown on the map (journey-map.ts's journeyMapData): numbered discs and the
  // lines with their direction arrows. null draws nothing.
  journey?: JourneyMapData | null
  // A click or Enter on a journey disc: the stop it shows.
  onSelectJourneyStop?: (stop: number) => void
  // The hover preview for a journey marker's stop, or null when the stop has no passage.
  journeyPreview?: (stop: number) => WorldMapJourneyPreview | null
  // When true, suppress the floating PassagePreviewPopup (e.g., because the side JourneyPanel
  // is open and already displaying the stop details).
  suppressPreviewPopup?: boolean
  // The selected place from the reader's books: a ring at its point, and its uncertain area.
  highlightPlace: AtlasPlace | null
  // Every located place from the reader's books, drawn as small dimmed markers while
  // "Places from my books" is on; empty = off.
  contextPlaces: readonly AtlasContextPlace[]
  onSelectContextPlace?: (placeId: string) => void
  // Reports the installed water features' source credit (or null while absent) so the
  // workspace can list it in the shared Map credits panel.
  onPhysicalCredit?: (credit: AtlasCredit | null) => void
  // Reports the engraved map pack's answer for the year (null while there is none): whether
  // it is installed, its snapshot and its credits. The workspace offers the Layers choice from
  // it and, with the foundation and the reader's parts, decides what the key, the credits and
  // the List may claim.
  onMapArtMeta?: (meta: WorldMapArtMeta | null) => void
  // The engraved map art's parts the reader has turned on (map-art-layers.ts). Each is drawn
  // only while the pack is installed and the atlas's own ground is the foundation. Absent = none.
  mapArtParts?: MapArtPartVisibility
  // Built-in offline handcrafted atlas engraving details (laid water lines, coastal ripples,
  // period sea decals & compass rose, water-only graticule). Defaults to all enabled when omitted.
  atlasCraft?: AtlasCraftSettings
  // The decorations' drawings and rules from the installed city and settlement art pack; null
  // without it, and then the built-in offline period decals and rules stand in automatically.
  mapDecorations?: { buildFingerprint: string; rules: readonly MapDecorationRule[] } | null
  // Reports whether a decoration is drawn in the view, once the decorations settle after the map
  // stops (and false when they are turned off), so the key, the credits and the List mention
  // ships and compass roses only while one is on the map.
  onMapDecorationsDrawn?: (drawn: boolean) => void
  // Opens Reading at a previewed passage ("Go to text").
  onOpenReading?: (reference: Reference) => void
  // Per-layer blend recipes (layer-studio.ts): tint | multiply | soft-light.
  layerBlends?: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>
  // The finds' colour (trace-areas.ts TRACE_COLORS); null keeps the style's trace ink.
  traceColor?: string | null
  // Honest deep time (mockup 11): undated landmarks render only when explicitly included.
  includeUndatedPlaces?: boolean
  // In historical years the modern boundary line renders only when the reader turns on
  // "Today's borders"; the present-day view turns it on.
  modernBordersVisible?: boolean
  mapLens: MapLens
  onMapLensChange?: (lens: MapLens) => void
  selectedFeatureId: string | null
  // Additional realm/territory feature ids highlighted alongside selectedFeatureId (e.g. concurrent
  // sovereign crowns ruled during Reign Mode).
  secondarySelectedFeatureIds?: readonly string[]
  selectedFeatureGeometry?: WorldFeature['geometry'] | null
  // Adjacent years (e.g. Reign Mode predecessor/successor and border snapshots) to warm in RAM
  // while the map is idle so stepping reigns paints immediately.
  prefetchYears?: readonly number[]
  // The selected place's name, written beside its ring: a city or notable place stays named
  // on the map even while its own layer is switched off.
  selectedFeatureLabel?: string | null
  onSelectFeature: (featureId: string | null, properties: Record<string, unknown> | null, context?: WorldMapSelectionContext | null) => void
  onResolveBiomeAt?: (longitude: number, latitude: number) => void
  // The selected world feature's detail loading state, for the at-cursor card: the card
  // names the feature instantly from map properties and shows "Opening details" while the
  // full record loads. Absent = no card.
  featureDetailState?: { id: string | null; loading: boolean; description: string | null; failed: boolean }
  // The card's ⓘ: brings the details card forward (opens the sheet on narrow screens).
  onOpenFeatureDetails?: () => void
  // A clicked live-layer (OpenHistoricalMap) feature: identified honestly as what it is,
  // never silently swallowed as a failed world-feature lookup.
  onInspectLiveFeature?: (feature: OhmFeature) => void
  // The point (in the map's own pixels) that zooming in and out keeps still: the middle of
  // the part of the map the floating controls and the details card leave open. Without it,
  // or when it answers null, zooming keeps the middle of the canvas still.
  zoomCentre?: () => { x: number; y: number } | null
  // What covers the map's edges, in its own pixels (preview-placement.ts): the details card,
  // and the card with the floating controls along the top and bottom. A passage preview keeps
  // clear of them and is out of sight while its disc is under the card or off the map. Without
  // it, the preview only keeps inside the map. The parent passes a new function whenever what
  // it reports may have changed without the map moving (the card minimized, the sheet opened).
  mapCover?: () => PreviewCover | null
  // Reign Mode optional overlays (zero impact when not in Reign Mode): a dashed start-of-reign
  // ghost contour rendered beneath the active realm selection, and quiet ruler geography pins
  // for capitals, birthplace, and deathplace.
  reignBaselineGeoJson?: ReignBaselineFeature | null
  reignPins?: readonly ReignMapPin[]
  onSelectReignPin?: (pin: ReignMapPin) => void
  // Non-Earth custom world surface & scene (planar-bounds or spherical-lonlat). When omitted,
  // WorldMap runs the built-in Earth atlas untouched.
  customSurface?: InstalledWorldSurface | null
  customScene?: CustomWorldScene | null
  customSlotVisibility?: Readonly<Record<string, boolean>>
  onSelectPortal?: (portal: WorldSurfacePortal) => void
  reducedMotion: boolean
  className?: string
}

// What a realm wears until its own colour is painted: nothing.
const UNPAINTED_REALM = 'rgba(0,0,0,0)'
// How long realms wait for the ground beneath them before they are painted regardless, so a
// sea or land that never arrives cannot keep them hidden.
const GROUND_WAIT_MS = 2000

// The passage-backed marker layers whose hover/click/keyboard selection offers a text preview:
// strictly the numbered disc and its small "+n" badge — never `journey-marker-names`, whose
// wide text box previously opened previews far off the disc and blocked adjacent stops.
export const PREVIEW_LAYER_IDS: readonly string[] = ['journey-markers', 'journey-marker-badges']
export const JOURNEY_NAME_LAYER_ID = 'journey-marker-names'
// Tight hit tolerances for the already 20–26px journey discs & badges (hover: 1px, click: 2px),
// while keeping MARK_HIT_RADIUS (10px) for tiny settlement and landmark dots.
export const JOURNEY_HOVER_HIT_RADIUS = 1
export const JOURNEY_CLICK_HIT_RADIUS = 2
// Snappy Apple-like enter/exit animation timing for passage previews (disabled with reducedMotion).
export const PREVIEW_ENTER_MS = 110
export const PREVIEW_EXIT_MS = 90
// A journey leg is drawn a little heavier for each repeat, up to three (journey-map.ts: its
// `count` is how often it is travelled, both ways together).
const JOURNEY_REPEAT_WEIGHT = ['min', ['-', ['get', 'count'], 1], 3]

// No tile feature has an empty id, so a tile-lit selection layer with this filter draws nothing.
const NO_TILE_SELECTION: FilterSpecification = ['==', ['get', 'id'], '']

// Builds the MapLibre filter for a tile-lit selection layer covering selectedFeatureId plus any
// secondarySelectedFeatureIds (e.g. multi-crown realms in Reign Mode) that belong to `target`.
export function tileSelectionFilterForTarget(
  target: TileSelectionTarget,
  selectedFeatureId: string | null,
  secondarySelectedFeatureIds: readonly string[] = [],
): FilterSpecification {
  const ids: string[] = []
  const seen = new Set<string>()
  const add = (featureId: string | null | undefined) => {
    if (!featureId || seen.has(featureId)) return
    if (tileSelectionTarget(featureId) !== target) return
    seen.add(featureId)
    ids.push(featureId)
  }
  add(selectedFeatureId)
  for (const featureId of secondarySelectedFeatureIds) add(featureId)
  if (ids.length === 0) return NO_TILE_SELECTION
  if (ids.length === 1) return ['==', ['get', 'id'], ids[0]]
  return ['in', ['get', 'id'], ['literal', ids]]
}

export interface TileCoord {
  z: number
  x: number
  y: number
}

const PREFETCH_MAX_TILES_PER_YEAR = 12
const PREFETCH_MAX_TOTAL_REQUESTS = 24
const PREFETCH_CONCURRENCY = 3
const PREFETCH_DEBOUNCE_MS = 150
const PREFETCH_CACHE_TTL_MS = 90_000
const PREFETCH_CACHE_MAX_ENTRIES = 256

export function visibleTileCoordsForBounds(
  bounds: { west: number; south: number; east: number; north: number },
  zoom: number,
  maxTiles = PREFETCH_MAX_TILES_PER_YEAR,
): TileCoord[] {
  const z = Math.max(0, Math.min(8, Math.floor(Number.isFinite(zoom) ? zoom : 0)))
  const n = 2 ** z
  const clampLat = (lat: number) => Math.max(-85.05112878, Math.min(85.05112878, lat))
  const latToY = (lat: number) => {
    const rad = (clampLat(lat) * Math.PI) / 180
    return Math.max(0, Math.min(n - 1, Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)))
  }
  const lonToX = (lon: number) => {
    const wrapped = (((lon + 180) % 360) + 360) % 360
    return Math.max(0, Math.min(n - 1, Math.floor((wrapped / 360) * n)))
  }
  const minY = latToY(bounds.north)
  const maxY = latToY(bounds.south)
  const spanLon = bounds.east - bounds.west
  const xs: number[] = []
  if (spanLon >= 360) {
    for (let x = 0; x < n; x += 1) xs.push(x)
  } else {
    const startX = lonToX(bounds.west)
    const endX = lonToX(bounds.east)
    if (startX <= endX && spanLon >= 0) {
      for (let x = startX; x <= endX; x += 1) xs.push(x)
    } else {
      for (let x = startX; x < n; x += 1) xs.push(x)
      for (let x = 0; x <= endX; x += 1) xs.push(x)
    }
  }
  const coords: TileCoord[] = []
  for (let y = minY; y <= maxY; y += 1) {
    for (const x of xs) {
      coords.push({ z, x, y })
      if (coords.length >= maxTiles) return coords
    }
  }
  return coords
}

export function buildPrefetchTileUrls(
  bounds: { west: number; south: number; east: number; north: number },
  zoom: number,
  prefetchYears: readonly number[],
  currentYear: number,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>>,
  options?: { maxTilesPerYear?: number; maxTotalRequests?: number; resolveUrl?: (layer: WorldLayerId, year: number, coord: TileCoord) => string },
): string[] {
  const maxTilesPerYear = options?.maxTilesPerYear ?? PREFETCH_MAX_TILES_PER_YEAR
  const maxTotalRequests = options?.maxTotalRequests ?? PREFETCH_MAX_TOTAL_REQUESTS
  const uniqueYears = [...new Set(prefetchYears.filter((candidate) => Number.isSafeInteger(candidate) && candidate !== currentYear))]
  if (uniqueYears.length === 0) return []
  const layers: WorldLayerId[] = []
  if (isWorldLayerVisible('territories', layerVisibility)) layers.push('territories')
  if (isWorldLayerVisible('settlements', layerVisibility)) layers.push('settlements')
  if (layers.length === 0) return []
  const coords = visibleTileCoordsForBounds(bounds, zoom, maxTilesPerYear)
  if (coords.length === 0) return []
  const resolveUrl = options?.resolveUrl ?? ((layer: WorldLayerId, targetYear: number, coord: TileCoord) => (
    absoluteApiUrl(worldAtlasTileTemplate(layer, targetYear))
      .replace('{z}', String(coord.z))
      .replace('{x}', String(coord.x))
      .replace('{y}', String(coord.y))
  ))
  const urls: string[] = []
  for (const layer of layers) {
    for (const targetYear of uniqueYears) {
      for (const coord of coords) {
        urls.push(resolveUrl(layer, targetYear, coord))
        if (urls.length >= maxTotalRequests) return urls
      }
    }
  }
  return urls
}

// The Copperplate marks for cities (settlement-marks.ts): capitals' and great cities' circles,
// the room their marks keep, their names, and the smaller cities, towns and places drawn in the
// collision pass, each with its hover mark.
const SETTLEMENT_LAYER_IDS: readonly string[] = [
  'settlements-hover', 'settlements-globe-marks', 'settlements-points', 'settlements-capital-dots', 'settlements-marks',
  'settlements-hover-mark', 'settlements-labels', 'settlements-mark-room',
]
// Notable places in the same mark language: small dots, dig sites, the gazetteer's places, and
// the hatched areas of places it locates only roughly.
const PLACE_LAYER_IDS: readonly string[] = [
  'gazetteer-areas-fill', 'gazetteer-areas-line', 'landmarks-points-minor', 'landmarks-points',
  'gazetteer-points', 'gazetteer-area-labels',
]
// The layers that write a place's own name, which give it up while the place is selected so the
// selection's name is the only one shown.
const OWN_NAME_LAYER_IDS: readonly string[] = [
  'settlements-globe-marks', 'settlements-labels', 'settlements-marks', 'landmarks-points', 'landmarks-points-minor', 'gazetteer-points', 'gazetteer-area-labels',
]
// The names set beside their marks in eight possible spots, each with its offset from the mark
// for a name choosing among spots and for a name at one fixed spot (namesTakeFirstSpot).
const BESIDE_MARK_NAME_OFFSETS: Readonly<Record<string, (fixedSpot: boolean) => unknown>> = {
  'settlements-globe-marks': () => globeMajorSettlementLayout(MAP_LABEL_FONTS)['text-radial-offset'],
  'settlements-labels': settlementLabelRadialOffset,
  'settlements-marks': settlementLabelRadialOffset,
  'landmarks-points': placeLabelRadialOffset,
  'landmarks-points-minor': placeLabelRadialOffset,
  'gazetteer-points': gazetteerLabelRadialOffset,
  'selection-point-label': selectionLabelRadialOffset,
}
// A name field that writes nothing where `condition` holds. A zoom step stays the outermost
// expression, as MapLibre requires, with each of its outputs wrapped.
function withoutName(textField: unknown, condition: unknown): unknown {
  if (Array.isArray(textField) && textField[0] === 'step' && Array.isArray(textField[1]) && textField[1][0] === 'zoom') {
    return textField.map((entry, index) => (index >= 2 && index % 2 === 0 ? ['case', condition, '', entry] : entry))
  }
  return ['case', condition, '', textField]
}

const OWN_NAME_TEXT_FIELDS: Readonly<Record<string, unknown>> = {
  'settlements-globe-marks': globeMajorSettlementLayout(MAP_LABEL_FONTS)['text-field'],
  'settlements-labels': majorSettlementLabelLayout(MAP_LABEL_FONTS)['text-field'],
  'settlements-marks': minorSettlementLayout(MAP_LABEL_FONTS)['text-field'],
  'landmarks-points': placeLabelLayout()?.['text-field'],
  'landmarks-points-minor': placeLabelLayout()?.['text-field'],
  'gazetteer-points': gazetteerPlaceLayout()?.['text-field'],
  'gazetteer-area-labels': roughPlaceLabelLayout(MAP_SERIF_REGULAR)['text-field'],
}

const WORLD_LAYER_GROUPS: readonly { id: WorldLayerId; layerIds: readonly string[] }[] = [
  { id: 'landuse', layerIds: ['landuse-fill', 'landuse-outline'] },
  { id: 'territories', layerIds: ['territories-fill', 'territories-outline-casing', 'territories-outline', 'territory-labels'] },
  { id: 'settlements', layerIds: SETTLEMENT_LAYER_IDS },
  { id: 'activity', layerIds: ['activity-points', 'activity-points-in-realms'] },
  { id: 'landmarks', layerIds: PLACE_LAYER_IDS },
  // The environment layers (issue #44) sit beneath the interactive stack.
  { id: 'biomes', layerIds: ['biomes-fill'] },
  { id: 'periodlanduse', layerIds: ['periodlanduse-fill'] },
]
// The area fills drawn on the land beneath the sea: they wait for the ground beneath them
// (groundReady), so none shows over bare sea before the physical land and sea tiles settle.
const GROUND_BOUND_LAYER_IDS: ReadonlySet<string> = new Set([
  'landuse-fill',
  'landuse-outline',
  'territories-fill',
  'territories-outline-casing',
  'territories-outline',
  'biomes-fill',
  'periodlanduse-fill',
])

const OHM_LAYER_IDS: readonly string[] = [
  'ohm-water',
  'ohm-water-lines',
  'ohm-borders',
  'ohm-routes',
  'ohm-places',
  'ohm-place-labels',
  'ohm-border-labels',
]
const MERCATOR_TERRAIN_MIN_ZOOM = 6

const MAP_ART_RASTER_SOURCE_IDS = Object.fromEntries(
  WORLD_MAP_ART_RASTER_LAYERS.map((layer) => [layer, `world-map-art-raster:${layer}`]),
) as Readonly<Record<(typeof WORLD_MAP_ART_RASTER_LAYERS)[number], string>>

const MAP_ART_RASTER_LAYER_IDS = Object.fromEntries(
  WORLD_MAP_ART_RASTER_LAYERS.map((layer) => [layer, `map-art-${layer}`]),
) as Readonly<Record<(typeof WORLD_MAP_ART_RASTER_LAYERS)[number], string>>

const MAP_ART_SYMBOL_LAYER_IDS = WORLD_MAP_ART_VECTOR_LAYERS.flatMap((sourceLayer) => (
  WORLD_MAP_ART_REGISTERS.map((register) => mapArtSymbolLayerId(sourceLayer, register))
))

// The engraved map's decorations (map-decorations.ts): the art pack's open-water points, loaded
// through a layer that draws nothing, and the ships and compass roses placed among them.
const MAP_DECORATION_CANDIDATE_LAYER_ID = 'map-art-decor-candidates'
const MAP_DECORATION_SOURCE_ID = 'map-decorations'
const MAP_DECORATION_LAYER_ID = 'map-decorations'
// What a decoration keeps clear of: every place, name, route, find and selection a reader uses.
const MAP_DECORATION_CLEAR_OF_LAYER_IDS = [
  'settlements-globe-marks', 'settlements-points', 'settlements-labels', 'settlements-marks', 'settlements-capital-rings',
  'landmarks-points', 'landmarks-points-minor', 'landmarks-label', 'landmarks-label-minor', 'gazetteer-points',
  'context-places-points', 'context-places-labels',
  'corpus-highlight-ring', 'corpus-highlight-core', 'corpus-uncertain-fill', 'corpus-uncertain-line',
  'journey-line', 'journey-line-return', 'journey-arrows', 'journey-arrows-return', 'journey-markers', 'journey-marker-labels', 'journey-marker-names', 'journey-marker-badges',
  'reign-pins-ring', 'reign-pins-dot', 'reign-pins-labels',
  'selection-fill-halo', 'selection-point-halo', 'selection-point-label',
  'activity-points', 'activity-points-in-realms', 'territory-labels', 'marine-labels', 'marine-labels-point', 'lake-labels', 'river-labels',
  'ohm-routes', 'ohm-places', 'ohm-place-labels', 'ohm-border-labels',
] as const

// Unselected realm outlines read inland-only frontiers (omitting maritime coastline overshoots
// so thick colored borders never double-stroke the 1:10m engraved shoreline), while selection
// halos continue reading full `territory-boundaries` via TILE_SELECTION_TARGETS.
const TERRITORY_INLAND_BOUNDARIES_SOURCE_LAYER = 'territory-inland-boundaries'

// Exact-parity 5-layer MVT physical stack served on WORLD_SEA_SOURCE_ID (server/atlas/world/world-sea-tiles.mjs).
const PHYSICAL_MVT_REQUIRED_LAYERS = ['sea', 'land', 'coastline', 'lakes', 'lakes-line'] as const
const PHYSICAL_MVT_LAYER_BINDINGS: readonly (readonly [string, string])[] = [
  [LAND_FILL_LAYER_ID, 'land'],
  [COASTLINE_SHALLOW_TINT_LAYER_ID, 'coastline'],
  [COASTLINE_RIPPLE_OUTER_LAYER_ID, 'coastline'],
  [COASTLINE_RIPPLE_MID_LAYER_ID, 'coastline'],
  [COASTLINE_RIPPLE_INNER_LAYER_ID, 'coastline'],
  [COASTLINE_WASH_LAYER_ID, 'coastline'],
  [COASTLINE_LAYER_ID, 'coastline'],
  [COASTLINE_INNER_INK_LAYER_ID, 'coastline'],
  ['physical-lakes-fill', 'lakes'],
  ['physical-lakes-line', 'lakes-line'],
]

function hasFullPhysicalMvtLayers(layers: unknown): boolean {
  return Array.isArray(layers) && PHYSICAL_MVT_REQUIRED_LAYERS.every((layer) => layers.includes(layer))
}

function swapLayerToVectorSource(
  map: MapLibreMap,
  layerId: string,
  sourceId: string,
  sourceLayer: string,
): boolean {
  const styleLayers = map.getStyle()?.layers
  if (!styleLayers) return false
  const index = styleLayers.findIndex((layer) => layer.id === layerId)
  if (index < 0) return false
  const current = styleLayers[index] as AddLayerObject & { source?: string; 'source-layer'?: string }
  if (current.source === sourceId && current['source-layer'] === sourceLayer) return false
  const beforeId = styleLayers[index + 1]?.id
  const replacement = {
    ...current,
    source: sourceId,
    'source-layer': sourceLayer,
  } as AddLayerObject
  map.removeLayer(layerId)
  map.addLayer(replacement, beforeId)
  return true
}

function switchPhysicalLayersToVectorTiles(map: MapLibreMap): boolean {
  let switched = false
  for (const [layerId, sourceLayer] of PHYSICAL_MVT_LAYER_BINDINGS) {
    if (swapLayerToVectorSource(map, layerId, WORLD_SEA_SOURCE_ID, sourceLayer)) switched = true
  }
  return switched
}

function shoreAndGraticuleLayers(
  colors: WorldBasemapColors,
  graticuleVisible = true,
  ripplesVisible = true,
): StyleSpecification['layers'] {
  const [seaLayer, ...coastLayers] = shoreLayers(colors)
  const rippleSet = new Set<string>(COASTAL_RIPPLE_LAYER_IDS)
  const configuredCoastLayers = ripplesVisible
    ? coastLayers
    : coastLayers.map((layer) => (
        rippleSet.has(layer.id)
          ? { ...layer, layout: { ...layer.layout, visibility: 'none' as const } }
          : layer
      ))
  return [
    seaLayer,
    ...graticuleLayers(colors, graticuleVisible),
    ...configuredCoastLayers,
  ] as unknown as StyleSpecification['layers']
}
// The points a decoration's footprint is checked at: its corners, its edges and its middle.
const MAP_DECORATION_FOOTPRINT_SAMPLES = [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]] as const

const MAP_ART_LAYER_IDS = [
  MAP_ART_RASTER_LAYER_IDS['water-depth'],
  MAP_ART_RASTER_LAYER_IDS['coast-band'],
  MAP_ART_RASTER_LAYER_IDS['biome-wash'],
  MAP_ART_RASTER_LAYER_IDS.dem,
  ...MAP_ART_SYMBOL_LAYER_IDS,
  MAP_DECORATION_CANDIDATE_LAYER_ID,
] as const

const MAP_ART_SOURCE_IDS = [
  WORLD_MAP_ART_VECTOR_SOURCE_ID,
  MAP_ART_RASTER_SOURCE_IDS['water-depth'],
  MAP_ART_RASTER_SOURCE_IDS['coast-band'],
  MAP_ART_RASTER_SOURCE_IDS['biome-wash'],
  MAP_ART_RASTER_SOURCE_IDS.dem,
] as const

interface MapGeometry { type: string; coordinates: unknown }
interface MapFeature {
  type: 'Feature'
  id?: string
  geometry: MapGeometry
  properties: Record<string, unknown>
}
interface MapFeatureCollection { type: 'FeatureCollection'; features: MapFeature[] }

function emptyCollection(): MapFeatureCollection {
  return { type: 'FeatureCollection', features: [] }
}

function emptyGeojsonSource(): GeoJSONSourceSpecification {
  return { type: 'geojson', data: emptyCollection() as GeoJSONSourceSpecification['data'] }
}

const WORLD_TILE_SOURCE_IDS: Readonly<Record<WorldLayerId, string>> = {
  landuse: 'world-land-use',
  territories: 'world-territories',
  settlements: 'world-settlements',
  activity: 'world-activity',
  landmarks: 'world-landmarks',
  biomes: 'world-biomes',
  periodlanduse: 'world-periodlanduse',
}

export interface YearVectorTimeSpec {
  year: number
  grain: 'year' | 'month' | 'day' | 'hour'
  offsetMs: number
}

export interface YearVectorTileLike {
  state?: string
  aborted?: boolean
  abortController?: { abort?: () => void }
}

export interface YearTileManagerLike {
  clearTiles?: () => void
  _inViewTiles?: {
    getAllTiles?: () => Iterable<YearVectorTileLike>
  }
}

export interface YearVectorSourceLike {
  tiles?: string[]
  setTiles?: (tiles: string[]) => unknown
}

export interface YearVectorMapLike {
  getSource: (sourceId: string) => unknown
  style?: {
    tileManagers?: Readonly<Record<string, YearTileManagerLike | undefined>>
    sourceCaches?: Readonly<Record<string, YearTileManagerLike | undefined>>
    _clearSource?: (sourceId: string) => void
  } | null
}

export interface YearVectorRefreshResult {
  updatedSourceIds: string[]
  clearedSourceIds: string[]
  abortedTileCount: number
}

function clearYearSourceTileManager(
  map: YearVectorMapLike,
  sourceId: string,
  options?: { abortAllInView?: boolean },
): { cleared: boolean; abortedTileCount: number } {
  const style = map.style
  const manager = style?.tileManagers?.[sourceId] ?? style?.sourceCaches?.[sourceId]
  let abortedTileCount = 0
  if (manager && typeof manager.clearTiles === 'function') {
    // Defeat MapLibre 5.24.1's TileManager._reloadTile() race where tiles still in "loading"
    // state skip transitioning to "expired" and later re-enter worker "RT" (ReloadTile) to
    // replay cached PBF bytes from the previous year. Aborting in-flight controllers and
    // clearing both _inViewTiles and _outOfViewCache guarantees every tile for the new year
    // starts fresh via "LT" (LoadTile) against the new URL.
    const inViewTiles = manager._inViewTiles?.getAllTiles?.()
    if (inViewTiles) {
      for (const tile of inViewTiles) {
        if (!tile) continue
        const hadInFlight = tile.state === 'loading' || tile.state === 'reloading' || Boolean(tile.abortController)
        if (hadInFlight || options?.abortAllInView) {
          tile.aborted = true
        }
        if (hadInFlight) {
          try {
            tile.abortController?.abort?.()
          } catch {
            // Ignore already-aborted controllers.
          }
          abortedTileCount += 1
        }
      }
    }
    try {
      manager.clearTiles()
      return { cleared: true, abortedTileCount }
    } catch {
      // Fall through to style._clearSource if available.
    }
  }
  if (style && typeof style._clearSource === 'function') {
    try {
      style._clearSource(sourceId)
      return { cleared: true, abortedTileCount }
    } catch {
      return { cleared: false, abortedTileCount }
    }
  }
  return { cleared: false, abortedTileCount }
}

const JOURNEY_GEOJSON_SOURCE_IDS = ['journey-lines', 'journey-arrows', 'journey-markers'] as const

export interface GeoJsonSourceLike {
  _isUpdatingWorker?: boolean
  _hasPendingWorkerUpdate?: () => boolean
  on?: (type: string, listener: (event: { sourceDataType?: string }) => void) => unknown
  off?: (type: string, listener: (event: { sourceDataType?: string }) => void) => unknown
}

/**
 * Defeats MapLibre 5.24.1's GeoJSONSource.loadTile / TileManager._reloadTile race:
 * when a GeoJSON source's worker index updates across a rapid zoom-tier transition while an
 * earlier tile parse is still in flight awaiting glyphs, GeoJSONSource.loadTile() overwrites
 * `tile.abortController` without aborting the prior request, letting the older tier's parse
 * resolve later and permanently paint stale features onto that tile. Running right before
 * TileManager._dataHandler on `sourceDataType === 'content'` (once no newer worker update is
 * queued), this clears racing/errored tiles so TileManager.update() creates fresh tile UIDs
 * loaded strictly from the committed worker index (while skipping already-settled tiles so
 * steady updates stay flicker-free).
 */
export function flushStaleGeoJsonSourceTiles(
  map: YearVectorMapLike,
  sourceId: string,
  options?: { force?: boolean },
): { cleared: boolean; abortedTileCount: number } {
  const source = map.getSource(sourceId) as GeoJsonSourceLike | undefined
  if (!source) return { cleared: false, abortedTileCount: 0 }
  if (source._isUpdatingWorker === true || source._hasPendingWorkerUpdate?.() === true) {
    return { cleared: false, abortedTileCount: 0 }
  }
  const style = map.style
  const manager = style?.tileManagers?.[sourceId] ?? style?.sourceCaches?.[sourceId]
  const inViewTiles = manager?._inViewTiles?.getAllTiles?.()
  let hasStaleRisk = Boolean(options?.force)
  if (!hasStaleRisk && inViewTiles) {
    for (const tile of inViewTiles) {
      if (!tile) continue
      if (tile.state === 'loading' || tile.state === 'reloading' || tile.state === 'errored' || tile.abortController) {
        hasStaleRisk = true
        break
      }
    }
  }
  if (!hasStaleRisk) return { cleared: false, abortedTileCount: 0 }
  return clearYearSourceTileManager(map, sourceId, { abortAllInView: true })
}

/**
 * Subscribes directly on the three journey GeoJSON sources so stale racing tiles are cleared
 * before MapLibre's TileManager._dataHandler triggers reload()/update().
 */
export function attachJourneyGeoJsonTileFlush(map: YearVectorMapLike): () => void {
  const cleanups: (() => void)[] = []
  for (const sourceId of JOURNEY_GEOJSON_SOURCE_IDS) {
    const source = map.getSource(sourceId) as GeoJsonSourceLike | undefined
    if (!source || typeof source.on !== 'function' || typeof source.off !== 'function') continue
    const onData = (event: { sourceDataType?: string }) => {
      if (event?.sourceDataType !== 'content') return
      flushStaleGeoJsonSourceTiles(map, sourceId)
    }
    source.on('data', onData)
    cleanups.push(() => { source.off?.('data', onData) })
  }
  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}

/**
 * Updates the 6 year-aware vector tile sources when `(year, grain, offsetMs)` changes,
 * skipping redundant `setTiles()` calls when a layer's resolved URL is unchanged (such as
 * on initial mount right after `buildBaseStyle`, or when only `grain`/`offsetMs` change on
 * year-only layers) and clearing each updated source's MapLibre tile manager so in-flight
 * tiles from the previous year can never replay stale PBFs.
 */
export function refreshYearVectorSources(
  map: YearVectorMapLike,
  next: YearVectorTimeSpec,
  previous: YearVectorTimeSpec | null = null,
  resolveUrl: (layer: WorldLayerId, spec: YearVectorTimeSpec) => string = (layer, spec) => (
    absoluteApiUrl(worldAtlasTileTemplate(layer, spec.year, spec.grain, spec.offsetMs))
  ),
): YearVectorRefreshResult {
  const updatedSourceIds: string[] = []
  const clearedSourceIds: string[] = []
  let abortedTileCount = 0

  for (const layer of WORLD_ATLAS_YEAR_TILE_LAYERS) {
    const nextUrl = resolveUrl(layer, next)
    if (previous !== null && resolveUrl(layer, previous) === nextUrl) continue
    const sourceId = WORLD_TILE_SOURCE_IDS[layer]
    const source = map.getSource(sourceId) as YearVectorSourceLike | undefined
    if (!source || typeof source.setTiles !== 'function') continue
    source.setTiles([nextUrl])
    // MapLibre 5.24.1's VectorTileSource.setTiles() defers updating `source.tiles` by one
    // animation frame (loadTileJSON -> frameAsync). Updating the active array immediately
    // prevents an intermediate render pass from re-requesting the previous year's URL right
    // after clearTiles() empties the tile manager.
    if (Array.isArray(source.tiles)) source.tiles = [nextUrl]
    updatedSourceIds.push(sourceId)
    const { cleared, abortedTileCount: aborted } = clearYearSourceTileManager(map, sourceId)
    abortedTileCount += aborted
    if (cleared) clearedSourceIds.push(sourceId)
  }

  return { updatedSourceIds, clearedSourceIds, abortedTileCount }
}

function worldVectorSource(
  layer: WorldLayerId,
  year = 0,
  grain: 'year' | 'month' | 'day' | 'hour' = 'year',
  offsetMs = 0,
): VectorSourceSpecification {
  return {
    type: 'vector',
    tiles: [absoluteApiUrl(worldAtlasTileTemplate(layer, year, grain, offsetMs))],
    minzoom: 0,
    maxzoom: 14,
    promoteId: 'id',
  }
}

function mapArtSymbolLayerId(sourceLayer: WorldMapArtVectorLayer, register: WorldMapArtRegister): string {
  return `map-art-${sourceLayer.replace('_', '-')}-${register}`
}

function mapArtRegisterOpacity(register: WorldMapArtRegister, reliefWithHillshade: boolean): unknown[] {
  const zoom = WORLD_MAP_ART_REGISTER_ZOOMS[register]
  // Top-level zoom expressions are required by the style specification. Adjacent registers
  // overlap only in a short, quiet cross-fade, so zooming never makes the engraved world jump.
  if (register === 'world') {
    return ['interpolate', ['linear'], ['zoom'], zoom.fullFrom, 0.54, zoom.fullUntil, 0.5, zoom.maxZoom, 0]
  }
  if (register === 'region') {
    return reliefWithHillshade
      ? ['interpolate', ['linear'], ['zoom'], zoom.minZoom, 0, zoom.fullFrom, 0.56, 6.6, 0.52, zoom.maxZoom, 0]
      : ['interpolate', ['linear'], ['zoom'], zoom.minZoom, 0, zoom.fullFrom, 0.56, zoom.fullUntil, 0.52, zoom.maxZoom, 0]
  }
  return reliefWithHillshade
    ? ['interpolate', ['linear'], ['zoom'], zoom.minZoom, 0, zoom.maxZoom, 0]
    : ['interpolate', ['linear'], ['zoom'], zoom.minZoom, 0, zoom.fullFrom, 0.58, zoom.fullUntil, 0.66]
}

function mapArtIconSize(register: WorldMapArtRegister): unknown[] {
  const featureScale = ['coalesce', ['get', 'scale'], 1]
  const zoom = WORLD_MAP_ART_REGISTER_ZOOMS[register]
  if (register === 'world') {
    return ['interpolate', ['linear'], ['zoom'], zoom.minZoom, ['*', featureScale, 0.2], zoom.maxZoom, ['*', featureScale, 0.34]]
  }
  if (register === 'region') {
    return ['interpolate', ['linear'], ['zoom'], zoom.minZoom, ['*', featureScale, 0.3], zoom.maxZoom, ['*', featureScale, 0.52]]
  }
  return ['interpolate', ['linear'], ['zoom'], zoom.minZoom, ['*', featureScale, 0.42], zoom.maxZoom, ['*', featureScale, 0.7]]
}

// A register's layer spans whole zoom levels, the levels whose tiles carry its glyphs. MapLibre
// lays a symbol layer out in every tile from the whole level below its minimum zoom up to its
// maximum zoom, but places it only inside its exact range. Glyphs left in the shown tiles outside
// that range start each placement as placed (they overlap freely), are faded out, and start
// placed again, so the map never stops redrawing while it stands still (over Europe at z3.5 and
// z4.6, between the world and region registers). Within the whole levels the register's opacity
// curve is zero wherever it was hidden before, so nothing new shows.
function mapArtSymbolZoomRange(register: WorldMapArtRegister): { minzoom: number; maxzoom: number } {
  const zoom = WORLD_MAP_ART_REGISTER_ZOOMS[register]
  return { minzoom: Math.floor(zoom.minZoom), maxzoom: Math.ceil(zoom.maxZoom) }
}

function mapArtSymbolLayer(
  sourceLayer: WorldMapArtVectorLayer,
  register: WorldMapArtRegister,
  paletteId: string,
  terrainHillshadeAvailable: boolean,
  visible: boolean,
): AddLayerObject {
  const reliefWithHillshade = sourceLayer === 'relief_art' && terrainHillshadeAvailable
  return {
    id: mapArtSymbolLayerId(sourceLayer, register),
    type: 'symbol',
    source: WORLD_MAP_ART_VECTOR_SOURCE_ID,
    'source-layer': sourceLayer,
    // Whole zoom levels (mapArtSymbolZoomRange); the register's opacity curve fades it in range.
    ...mapArtSymbolZoomRange(register),
    layout: {
      visibility: visible ? 'visible' : 'none',
      'icon-image': mapArtIconImage(paletteId, register),
      'icon-size': mapArtIconSize(register),
      'icon-rotate': ['coalesce', ['get', 'rotation'], 0],
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      // Passive art neither yields to nor reserves collision space for names and history marks.
      'icon-ignore-placement': true,
      'icon-padding': 0,
      'symbol-sort-key': ['coalesce', ['get', 'revealRank'], 301],
    },
    paint: {
      'icon-opacity': mapArtRegisterOpacity(register, reliefWithHillshade),
    },
  } as unknown as AddLayerObject
}

function mapArtIconImage(paletteId: string, register: WorldMapArtRegister): unknown[] {
  // Palette-prefixed ids let MapLibre retain a separately tinted glyph cache for every
  // basemap. Switching light/dark presets changes only the requested image id; the reviewed
  // bundled PNG remains an immutable alpha mask.
  return ['concat', `${paletteId}:`, ['get', 'sprite'], `-${register}`]
}

function terrainHillshadeStrength(strength: number, mapArtAvailable: boolean): number | unknown[] {
  // Under the engraved relief the measured hillshade keeps the mountains' shape at overview
  // zooms at three fifths of its strength, and takes over at close regional detail. Neither treatment
  // reaches full strength while the other is still prominent.
  return mapArtAvailable ? zoomStopsExpression(closeReliefHillshadeStops(strength)) : strength
}

const WORLD_MAP_ART_ASSETS_BY_ID = new Map(WORLD_MAP_ART_ASSETS.map((asset) => [asset.id, asset]))

function resolveMapArtImageRequest(imageId: string) {
  const separator = imageId.indexOf(':')
  if (separator <= 0) return null
  const paletteId = imageId.slice(0, separator)
  const asset = WORLD_MAP_ART_ASSETS_BY_ID.get(imageId.slice(separator + 1))
  const palette = worldBasemapStyle(paletteId)
  if (!asset || palette.id !== paletteId) return null
  return {
    asset,
    // Shore marks belong to the water drawing; vegetation and relief use the warmer journey
    // ink. Both choices come from the active reviewed basemap preset.
    tint: asset.kind === 'shore' ? palette.colors.riverLine : palette.colors.journeyLine,
  }
}

function tintMapArtImage(source: HTMLImageElement | ImageBitmap, tint: string): ImageData | null {
  const width = source.width
  const height = source.height
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(source, 0, 0, width, height)
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = tint
  context.fillRect(0, 0, width, height)
  context.globalCompositeOperation = 'source-over'
  return context.getImageData(0, 0, width, height)
}

function transparentMapArtImage(): ImageData {
  return new ImageData(new Uint8ClampedArray(4), 1, 1)
}

function installMapArtImageLoader(map: MapLibreMap): () => void {
  let active = true
  const failed = new Set<string>()
  const inFlight = new Map<string, Promise<void>>()
  const handleMissingImage = (event: MapStyleImageMissingEvent) => {
    const requestDetails = resolveMapArtImageRequest(event.id)
    if (!requestDetails || failed.has(event.id) || inFlight.has(event.id) || map.hasImage(event.id)) return
    const { asset, tint } = requestDetails
    // MapLibre expects styleimagemissing listeners to satisfy the request synchronously. A
    // transparent pixel prevents a warning and a retry storm while the reviewed image remains
    // genuinely lazy; the promise below swaps the real, palette-tinted asset in atomically.
    map.addImage(event.id, transparentMapArtImage(), { pixelRatio: asset.pixelRatio })
    const request = map.loadImage(absoluteApiUrl(asset.url))
      .then((response) => {
        if (active) {
          const tinted = tintMapArtImage(response.data, tint)
          if (!tinted) throw new Error('The reviewed map-art image could not be tinted.')
          if (map.hasImage(event.id)) map.removeImage(event.id)
          map.addImage(event.id, tinted, { pixelRatio: asset.pixelRatio })
        }
      })
      .catch(() => {
        // A missing reviewed asset must not break the historical map or trigger a retry loop.
        if (active) failed.add(event.id)
      })
      .finally(() => { inFlight.delete(event.id) })
    inFlight.set(event.id, request)
  }

  map.on('styleimagemissing', handleMissingImage)
  return () => {
    active = false
    map.off('styleimagemissing', handleMissingImage)
    inFlight.clear()
    failed.clear()
  }
}

const MAP_ART_TILE_SIGNATURES = new WeakMap<MapLibreMap, Map<string, string>>()

function rememberMapArtTiles(map: MapLibreMap, sourceId: string, tiles: readonly string[]) {
  let signatures = MAP_ART_TILE_SIGNATURES.get(map)
  if (!signatures) {
    signatures = new Map()
    MAP_ART_TILE_SIGNATURES.set(map, signatures)
  }
  signatures.set(sourceId, tiles.join('\u0000'))
}

function setMapArtTilesIfChanged(map: MapLibreMap, sourceId: string, tiles: readonly string[]) {
  const signature = tiles.join('\u0000')
  if (MAP_ART_TILE_SIGNATURES.get(map)?.get(sourceId) === signature) return
  const source = map.getSource(sourceId) as { setTiles?: (nextTiles: readonly string[]) => void } | undefined
  source?.setTiles?.(tiles)
  rememberMapArtTiles(map, sourceId, tiles)
}

function removeMapArt(map: MapLibreMap) {
  for (const layerId of [...MAP_ART_LAYER_IDS].reverse()) {
    if (map.getLayer(layerId)) map.removeLayer(layerId)
  }
  for (const sourceId of MAP_ART_SOURCE_IDS) {
    if (map.getSource(sourceId)) map.removeSource(sourceId)
  }
  MAP_ART_TILE_SIGNATURES.delete(map)
}

function ensureMapArt(
  map: MapLibreMap,
  meta: WorldMapArtMeta,
  options: {
    reducedMotion: boolean
    // The parts the reader has turned on; a part left out keeps its layers in place but hidden,
    // so a hidden part's sources load nothing and turning it back on is immediate.
    parts: MapArtPartVisibility
    terrainHillshadeAvailable: boolean
    hillshadeColors: WorldBasemapColors
    paletteId: string
  },
) {
  // Meta resolves the reader's exact year to one immutable pack snapshot. Using
  // that snapshot in every temporal URL keeps a long timeline scrub inside one
  // HYDE interval on the same MapLibre tile-cache identity.
  if (meta.snapshotYear === null) {
    removeMapArt(map)
    return
  }
  const snapshotYear = meta.snapshotYear
  const rasterLayers = ['water-depth', 'coast-band', 'biome-wash'] as const
  for (const layer of rasterLayers) {
    const sourceId = MAP_ART_RASTER_SOURCE_IDS[layer]
    // Only the wash follows HYDE snapshots. Keep the immutable water and coast URLs
    // stable while the reader scrubs time so MapLibre can retain their tile cache.
    const tile = absoluteApiUrl(worldMapArtRasterTileTemplate(layer, layer === 'biome-wash' ? snapshotYear : 0))
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [tile],
        tileSize: meta.limits.rasterTileSize,
        minzoom: 0,
        maxzoom: meta.limits.rasterMaximumZoom,
      })
      rememberMapArtTiles(map, sourceId, [tile])
    } else setMapArtTilesIfChanged(map, sourceId, [tile])
  }
  const demSourceId = MAP_ART_RASTER_SOURCE_IDS.dem
  // ETOPO is timeless in this pack; its cache must survive every year change.
  const demTile = absoluteApiUrl(worldMapArtRasterTileTemplate('dem', 0))
  if (!map.getSource(demSourceId)) {
    map.addSource(demSourceId, {
      type: 'raster-dem',
      tiles: [demTile],
      tileSize: meta.limits.rasterTileSize,
      minzoom: 0,
      maxzoom: meta.limits.rasterMaximumZoom,
      encoding: 'mapbox',
    })
    rememberMapArtTiles(map, demSourceId, [demTile])
  } else setMapArtTilesIfChanged(map, demSourceId, [demTile])

  // Water depth and the shallow coast band tint only the sea (the pack renders both clear
  // over land), so they ride above the painted sea, which would otherwise hide them, and
  // beneath the coastline wash; the realm fills they sit over are covered by the sea there.
  // Every raster fades out before it is enlarged far enough to show its tile edges
  // (map-art-zoom.ts), and past its fade its layer is left out, so it loads nothing there; the
  // coastline wash and the sea's own laid lines carry on beyond.
  const rasterOpacity = (opacity: number) => zoomStopsExpression(mapArtRasterOpacityStops(opacity, meta.limits))
  const rasterMaximumZoom = mapArtRasterMaximumZoom(meta.limits)
  const rasterVisibility = (layer: 'water-depth' | 'coast-band' | 'biome-wash') => (options.parts[MAP_ART_RASTER_LAYER_PARTS[layer]] ? 'visible' : 'none')
  if (!map.getLayer(MAP_ART_RASTER_LAYER_IDS['water-depth'])) {
    map.addLayer({
      id: MAP_ART_RASTER_LAYER_IDS['water-depth'],
      type: 'raster',
      source: MAP_ART_RASTER_SOURCE_IDS['water-depth'],
      maxzoom: rasterMaximumZoom,
      layout: { visibility: rasterVisibility('water-depth') },
      paint: { 'raster-opacity': rasterOpacity(0.3) as never, 'raster-fade-duration': options.reducedMotion ? 0 : 160 },
    }, map.getLayer(MAP_ART_RASTER_LAYER_IDS['coast-band']) ? MAP_ART_RASTER_LAYER_IDS['coast-band'] : COASTLINE_WASH_LAYER_ID)
  }
  if (!map.getLayer(MAP_ART_RASTER_LAYER_IDS['coast-band'])) {
    map.addLayer({
      id: MAP_ART_RASTER_LAYER_IDS['coast-band'],
      type: 'raster',
      source: MAP_ART_RASTER_SOURCE_IDS['coast-band'],
      maxzoom: rasterMaximumZoom,
      layout: { visibility: rasterVisibility('coast-band') },
      paint: { 'raster-opacity': rasterOpacity(0.34) as never, 'raster-fade-duration': options.reducedMotion ? 0 : 160 },
    }, COASTLINE_WASH_LAYER_ID)
  }
  if (!map.getLayer(MAP_ART_RASTER_LAYER_IDS['biome-wash'])) {
    map.addLayer({
      id: MAP_ART_RASTER_LAYER_IDS['biome-wash'],
      type: 'raster',
      source: MAP_ART_RASTER_SOURCE_IDS['biome-wash'],
      maxzoom: rasterMaximumZoom,
      layout: { visibility: rasterVisibility('biome-wash') },
      paint: { 'raster-opacity': rasterOpacity(0.24) as never, 'raster-fade-duration': options.reducedMotion ? 0 : 160 },
    }, 'biomes-fill')
  }
  for (const [layer, opacity] of [['water-depth', 0.3], ['coast-band', 0.34], ['biome-wash', 0.24]] as const) {
    map.setPaintProperty(MAP_ART_RASTER_LAYER_IDS[layer], 'raster-opacity', rasterOpacity(opacity) as never)
    map.setLayerZoomRange(MAP_ART_RASTER_LAYER_IDS[layer], 0, rasterMaximumZoom)
    map.setLayoutProperty(MAP_ART_RASTER_LAYER_IDS[layer], 'visibility', rasterVisibility(layer))
  }
  // The pack's relief model is shaded only as far as it has detail. Where it has none left, a
  // terrain source's hillshade carries close relief when one is on; otherwise the engraved
  // relief glyphs keep drawing the hills (mapArtRegisterOpacity) rather than an enlarged blur.
  // Both belong to the terrain part: with it left out, a terrain source's own relief is drawn
  // at every zoom as it is without the art (terrainHillshadeStrength).
  const packHillshadeStops = mapArtHillshadeStops(0.52, meta.limits)
  const closeReliefShaded = options.terrainHillshadeAvailable || mapArtHillshadeCarriesCloseRelief(meta.limits)
  const mapArtHillshadeVisible = options.parts[MAP_ART_RASTER_LAYER_PARTS.dem] && !options.terrainHillshadeAvailable && packHillshadeStops !== null
  const packHillshadeExaggeration = packHillshadeStops ? zoomStopsExpression(packHillshadeStops) : 0
  if (!map.getLayer(MAP_ART_RASTER_LAYER_IDS.dem)) {
    map.addLayer({
      id: MAP_ART_RASTER_LAYER_IDS.dem,
      type: 'hillshade',
      source: demSourceId,
      layout: { visibility: mapArtHillshadeVisible ? 'visible' : 'none' },
      paint: {
        'hillshade-exaggeration': packHillshadeExaggeration as never,
        'hillshade-shadow-color': options.hillshadeColors.hillshadeShadow,
        'hillshade-highlight-color': options.hillshadeColors.hillshadeHighlight,
        'hillshade-accent-color': options.hillshadeColors.hillshadeAccent,
      },
    }, 'landuse-fill')
  }
  map.setLayoutProperty(MAP_ART_RASTER_LAYER_IDS.dem, 'visibility', mapArtHillshadeVisible ? 'visible' : 'none')
  map.setPaintProperty(MAP_ART_RASTER_LAYER_IDS.dem, 'hillshade-exaggeration', packHillshadeExaggeration as never)

  const vectorTile = absoluteApiUrl(worldMapArtVectorTileTemplate(snapshotYear))
  if (!map.getSource(WORLD_MAP_ART_VECTOR_SOURCE_ID)) {
    map.addSource(WORLD_MAP_ART_VECTOR_SOURCE_ID, {
      type: 'vector',
      tiles: [vectorTile],
      minzoom: 0,
      maxzoom: meta.limits.vectorMaximumZoom,
      promoteId: 'id',
    })
    rememberMapArtTiles(map, WORLD_MAP_ART_VECTOR_SOURCE_ID, [vectorTile])
  } else setMapArtTilesIfChanged(map, WORLD_MAP_ART_VECTOR_SOURCE_ID, [vectorTile])

  for (const sourceLayer of WORLD_MAP_ART_VECTOR_LAYERS) {
    for (const register of WORLD_MAP_ART_REGISTERS) {
      const layerId = mapArtSymbolLayerId(sourceLayer, register)
      const registerAvailable = meta.registers.includes(register)
      const registerVisible = options.parts[MAP_ART_VECTOR_LAYER_PARTS[sourceLayer]] && registerAvailable
      if (!map.getLayer(layerId)) {
        // Shore glyphs sit on the coast, so they go above the painted sea; the land's own
        // engraving stays beneath the historical fills.
        map.addLayer(
          mapArtSymbolLayer(sourceLayer, register, options.paletteId, closeReliefShaded, registerVisible),
          sourceLayer === 'shore_art' ? COASTLINE_WASH_LAYER_ID : 'landuse-fill',
        )
      }
      map.setLayoutProperty(layerId, 'visibility', registerVisible ? 'visible' : 'none')
      map.setLayoutProperty(layerId, 'icon-image', mapArtIconImage(options.paletteId, register) as never)
      if (sourceLayer === 'relief_art') {
        map.setPaintProperty(layerId, 'icon-opacity', mapArtRegisterOpacity(register, closeReliefShaded) as never)
      }
    }
  }

  // The decorations' open-water points draw nothing themselves; the layer only has their tiles
  // loaded while the decorations are on, so the placement can read them.
  if (!map.getLayer(MAP_DECORATION_CANDIDATE_LAYER_ID)) {
    map.addLayer({
      id: MAP_DECORATION_CANDIDATE_LAYER_ID,
      type: 'circle',
      source: WORLD_MAP_ART_VECTOR_SOURCE_ID,
      'source-layer': WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
      layout: { visibility: options.parts.decor ? 'visible' : 'none' },
      paint: { 'circle-radius': 1, 'circle-opacity': 0, 'circle-stroke-width': 0 },
    }, COASTLINE_WASH_LAYER_ID)
  }
  map.setLayoutProperty(MAP_DECORATION_CANDIDATE_LAYER_ID, 'visibility', options.parts.decor ? 'visible' : 'none')
}

// The ships and compass roses for the view: either the installed art pack's reviewed rules or
// the built-in offline period rules choose the drawing for the sea and the year, at the best
// open-water point with no land and nothing a reader uses near it, in the open part of the map
// (no card, key, time bar or control over it).
function mapDecorationCollection(
  map: MapLibreMap,
  year: number,
  rules: readonly MapDecorationRule[],
  imageIdOf: (assetKey: string) => string,
  options: { usePackCandidates: boolean; scaleOf: (assetKey: string, baseScale: number) => number },
): MapFeatureCollection {
  if (rules.length === 0) return emptyCollection()
  const canvas = map.getCanvas()
  const area = { left: 0, top: 0, right: canvas.clientWidth, bottom: canvas.clientHeight }
  const project = (longitude: number, latitude: number) => visibleScreenPoint(map, longitude, latitude)
  const packCandidatesReady = options.usePackCandidates
    && Boolean(map.getSource(WORLD_MAP_ART_VECTOR_SOURCE_ID))
    && Boolean(map.getLayer(MAP_DECORATION_CANDIDATE_LAYER_ID))
    && map.getLayoutProperty(MAP_DECORATION_CANDIDATE_LAYER_ID, 'visibility') !== 'none'
  const candidates = packCandidatesReady
    ? readDecorationCandidates(
        map.querySourceFeatures(WORLD_MAP_ART_VECTOR_SOURCE_ID, { sourceLayer: WORLD_MAP_ART_DECOR_CANDIDATE_LAYER }) as unknown as CandidateFeature[],
        project,
        area,
      )
    : readBuiltinDecorationCandidates(project, area, map.getZoom())
  if (candidates.length === 0) return emptyCollection()
  const clearOf = MAP_DECORATION_CLEAR_OF_LAYER_IDS.filter((layerId) => map.getLayer(layerId))
  // The build-time points and deep-ocean seeds are far from any coast; on screen the whole
  // footprint must also be painted sea, so a decoration never overlaps a shore at the zoom shown.
  // Without the painted sea (no installed ground) the seed check stands alone.
  const seaShown = map.getLayer(SEA_FILL_LAYER_ID) !== undefined && map.getLayoutProperty(SEA_FILL_LAYER_ID, 'visibility') !== 'none'
  // Whatever the page draws over the map (the card, the key, the time bar, the controls, a
  // passage preview) covers it; the map's own canvas is what shows through.
  const canvasBox = canvas.getBoundingClientRect()
  const coveredAt = (x: number, y: number) => document.elementFromPoint(canvasBox.left + x, canvasBox.top + y) !== canvas
  const look = (candidate: MapDecorationCandidate) => {
    const pad = MAP_DECORATION_CLEARANCE_PX
    const box: [[number, number], [number, number]] = [[candidate.x - pad, candidate.y - pad], [candidate.x + pad, candidate.y + pad]]
    return {
      // On the globe the canvas and the painted sea both run on past its rim, so every point of
      // the footprint must be on the globe itself.
      offMap: MAP_DECORATION_FOOTPRINT_SAMPLES.some(([dx, dy]) => !showsMapAt(map, candidate.x + dx * pad, candidate.y + dy * pad)),
      occupied: MAP_DECORATION_FOOTPRINT_SAMPLES.some(([dx, dy]) => coveredAt(candidate.x + dx * pad, candidate.y + dy * pad))
        || (clearOf.length > 0 && map.queryRenderedFeatures(box, { layers: [...clearOf] }).length > 0),
      nearLand: seaShown && MAP_DECORATION_FOOTPRINT_SAMPLES.some(([dx, dy]) => (
        map.queryRenderedFeatures([candidate.x + dx * pad, candidate.y + dy * pad], { layers: [SEA_FILL_LAYER_ID] }).length === 0
      )),
    }
  }
  return {
    type: 'FeatureCollection',
    features: placeMapDecorations(rules, year, candidates, look).flatMap((placement) => {
      const imageId = imageIdOf(placement.assetKey)
      if (!map.hasImage(imageId)) return []
      return [{
        type: 'Feature' as const,
        id: placement.id,
        geometry: { type: 'Point', coordinates: [placement.longitude, placement.latitude] },
        properties: {
          imageId,
          rotation: placement.rotation,
          scale: options.scaleOf(placement.assetKey, placement.scale),
          kind: placement.kind,
        },
      }]
    }),
  }
}

// Where a point is on screen, or nowhere when the globe hides it: a point on the far side still
// projects to a position, so it counts only if that position leads back to the same point.
function visibleScreenPoint(map: MapLibreMap, longitude: number, latitude: number): { x: number; y: number } {
  const point = map.project([longitude, latitude])
  const back = map.unproject(point)
  const longitudeGap = Math.abs(((back.lng - longitude + 540) % 360) - 180)
  return longitudeGap < 0.5 && Math.abs(back.lat - latitude) < 0.5 ? point : { x: Number.NaN, y: Number.NaN }
}

// Whether a screen point shows the map itself. Past the globe's rim a screen point leads to the
// nearest point on the horizon, which projects back somewhere else; on a flat map every point
// leads back to itself.
function showsMapAt(map: MapLibreMap, x: number, y: number): boolean {
  const back = map.project(map.unproject([x, y]))
  return Math.abs(back.x - x) <= 1.5 && Math.abs(back.y - y) <= 1.5
}

// One decoration drawing, recoloured in the map style's ink.
async function loadMapDecorationImage(url: string, ink: readonly [number, number, number], signal: AbortSignal): Promise<ImageData> {
  const response = await fetch(apiUrl(url), { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob())
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No drawing surface for the decoration.')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  inkDecorationPixels(image.data, ink)
  return image
}

function hexInk(color: string): readonly [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim())
  return match ? [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)] : [74, 52, 32]
}

// Inline style skeleton: every always-available source starts as an empty FeatureCollection and
// is filled via setData, so layer order is fixed once here and data updates never re-order
// anything. Only trusted background sources and live OHM tiles are added dynamically.
// Every paint starts from the preset the reader has chosen, so the first frame already wears
// its look (never another preset's sea or ink); applyBasemapPaint then keeps every preset
// switch paint-only.
function buildBaseStyle(
  year = 0,
  grain: 'year' | 'month' | 'day' | 'hour' = 'year',
  offsetMs = 0,
  colors: WorldBasemapColors = worldBasemapStyle(DEFAULT_WORLD_BASEMAP_ID).colors,
  initialCraft: { graticule: boolean; coastalRipples: boolean } = { graticule: true, coastalRipples: true },
): StyleSpecification {
  return {
    version: 8,
    // The installed OpenHistorical lettering from the server and the serif drawn in the browser
    // (map-glyphs.ts), through one URL.
    glyphs: MAP_GLYPHS_URL,
    // A globe is the honest world-scale shape. It eases into Web Mercator only when the
    // reader has zoomed far enough that a flat regional map is more useful.
    projection: {
      type: ['interpolate', ['linear'], ['zoom'], GLOBE_UNROLL_ZOOMS[0], 'vertical-perspective', GLOBE_UNROLL_ZOOMS[1], 'mercator'],
    },
    sky: {
      'sky-color': colors.skyColor,
      'horizon-color': colors.horizonColor,
      'fog-color': colors.fogColor,
      'sky-horizon-blend': 0.55,
      'horizon-fog-blend': 0.7,
      'fog-ground-blend': 0.45,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4.5, 0.75, 6, 0],
    },
    sources: {
      [WORLD_BASEMAP_SOURCE_ID]: { type: 'geojson', data: absoluteApiUrl('/api/atlas/world/basemap') },
      // Installed Natural Earth land, coastline, lakes, and rivers, filled from
      // /api/atlas/world/physical once loaded; they stay empty (an honest absence) when
      // the map resource is not installed. Land is physical geometry, never admin-0.
      [PHYSICAL_LAND_SOURCE_ID]: emptyGeojsonSource(),
      [PHYSICAL_COASTLINE_SOURCE_ID]: emptyGeojsonSource(),
      'world-physical-lakes': emptyGeojsonSource(),
      'world-physical-rivers': emptyGeojsonSource(),
      'world-marine-labels': emptyGeojsonSource(),
      'world-lake-labels': emptyGeojsonSource(),
      'world-river-labels': emptyGeojsonSource(),
      // The environment layers (issue #44); honestly empty until the Living
      // landscapes pack is installed and the cards are switched on.
      'world-biomes': worldVectorSource('biomes', year, grain, offsetMs),
      'world-periodlanduse': worldVectorSource('periodlanduse', year, grain, offsetMs),
      'world-land-use': worldVectorSource('landuse', year, grain, offsetMs),
      'world-territories': worldVectorSource('territories', year, grain, offsetMs),
      // The open sea cut from the installed land (world-map-ground.ts). Its layer stays hidden,
      // and so requests nothing, until the server's sea answer names its versioned tiles.
      [WORLD_SEA_SOURCE_ID]: { type: 'vector', tiles: [absoluteApiUrl(WORLD_SEA_TILE_TEMPLATE)], minzoom: 0, maxzoom: WORLD_SEA_MAX_ZOOM },
      // Water-only cartographic graticule clipped to open water once installed land loads.
      [GRATICULE_SOURCE_ID]: emptyGeojsonSource(),
      'world-settlements': worldVectorSource('settlements', year, grain, offsetMs),
      'corpus-context-places': emptyGeojsonSource(),
      'corpus-uncertain-areas': emptyGeojsonSource(),
      'corpus-highlight': emptyGeojsonSource(),
      'world-activity': worldVectorSource('activity', year, grain, offsetMs),
      'world-landmarks': worldVectorSource('landmarks', year, grain, offsetMs),
      'world-gazetteer': emptyGeojsonSource(),
      'world-gazetteer-areas': emptyGeojsonSource(),
      'world-gazetteer-area-outlines': emptyGeojsonSource(),
      'map-keyboard-focus': emptyGeojsonSource(),
      'journey-lines': emptyGeojsonSource(),
      'journey-arrows': emptyGeojsonSource(),
      'journey-markers': emptyGeojsonSource(),
      'reign-baseline': emptyGeojsonSource(),
      'reign-pins': emptyGeojsonSource(),
      'world-selection': emptyGeojsonSource(),
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': colors.water } },
      landStandInLayer(colors),
      ...groundLayers(colors),
      // The optional semantic environment layers sit under every interactive layer. The
      // separate engraved ground is added only when its installed pack is available; turning
      // Biome character on here reveals ecoregion areas for browsing, not another glyph field.
      {
        id: 'biomes-fill',
        type: 'fill',
        source: 'world-biomes',
        'source-layer': 'biomes',
        layout: { visibility: 'none' },
        filter: ['==', ['get', 'kind'], 'biome'],
        paint: {
          'fill-color': [
            'match', ['get', 'bucket'],
            ...Object.entries(RESOLVE_BIOME_FILL_COLORS).flatMap(([id, color]) => [id, color]),
            FALLBACK_BIOME_FILL_COLOR,
          ] as never,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.16, 6, 0.24],
        },
      },
      {
        id: 'periodlanduse-fill',
        type: 'fill',
        source: 'world-periodlanduse',
        'source-layer': 'periodlanduse',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match', ['get', 'class'],
            'cropland', '#c8993c',
            'pasture', '#8f9d55',
            'rangeland', '#b7a36a',
            'builtup', '#8a6a5a',
            '#a8a58b',
          ],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.3, 6, 0.38],
        },
      },
      {
        id: 'landuse-fill',
        type: 'fill',
        source: 'world-land-use',
        'source-layer': 'landuse',
        layout: { visibility: 'none' },
        paint: {
          'fill-color': [
            'match', ['get', 'dominantUse'],
            'foraging', '#2f9a68',
            'extensiveAgriculture', '#d4a02a',
            'intensiveAgriculture', '#e85a32',
            'pastoralism', '#a45ec4',
            'mixed', '#b08a3c',
            '#5c6b62',
          ],
          'fill-opacity': ['interpolate', ['linear'], ['coalesce', ['get', 'dominantRank'], 0], 0, 0.07, 1, 0.24, 2, 0.42, 3, 0.6],
        },
      },
      {
        id: 'landuse-outline',
        type: 'line',
        source: 'world-land-use',
        'source-layer': 'landuse-boundaries',
        layout: { visibility: 'none' },
        paint: {
          'line-color': 'rgba(218,201,157,.34)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.25, 6, 0.75],
          'line-opacity': 1,
        },
      },
      {
        id: 'territories-fill',
        type: 'fill',
        source: 'world-territories',
        'source-layer': 'territories',
        layout: { visibility: 'none' },
        // Pure GPU static style expression over worker-baked immutable `colorSlot`:
        // zero tile-seam tearing, zero zoom-level shifts, zero flicker, zero client CPU.
        paint: {
          'fill-color': territoryFillColorExpression({
            blend: 'tint',
            groundHex: colors.land,
            inkHex: colors.markInk,
            paperHex: colors.markPaper,
            unpaintedColor: UNPAINTED_REALM,
          }) as never,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.72, 6, 0.55],
        },
      },
      // Clean double-stroke casing beneath inland realm boundaries at regional/close zoom:
      // warm paper highlight on Parchment/Daylight (or umber on Midnight) for crisp neighbor
      // separation without distorting fills.
      {
        id: 'territories-outline-casing',
        type: 'line',
        source: 'world-territories',
        'source-layer': TERRITORY_INLAND_BOUNDARIES_SOURCE_LAYER,
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': territoryOutlineCasingColorExpression({
            blend: 'tint',
            groundHex: colors.land,
            inkHex: colors.markInk,
            paperHex: colors.markPaper,
            unpaintedColor: UNPAINTED_REALM,
          }) as never,
          'line-opacity': territoryOutlineCasingOpacity(1, 'tint', isDarkGroundHex(colors.land)) as never,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.4, 5, 2.7, 8, 3.4],
        },
      },
      {
        id: 'territories-outline',
        type: 'line',
        source: 'world-territories',
        'source-layer': TERRITORY_INLAND_BOUNDARIES_SOURCE_LAYER,
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': territoryOutlineColorExpression({
            blend: 'tint',
            groundHex: colors.land,
            inkHex: colors.markInk,
            paperHex: colors.markPaper,
            unpaintedColor: UNPAINTED_REALM,
          }) as never,
          'line-opacity': 0.88,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.85, 5, 1.65, 8, 2.1],
        },
      },
      // Reign Mode start-of-reign ghost border contour: renders underneath the active year's
      // highlighted realm polygon and beneath the painted sea so territory gains/losses read cleanly.
      {
        id: 'reign-baseline-casing',
        type: 'line',
        source: 'reign-baseline',
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': colors.markPaper,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 4.2],
          'line-dasharray': [4, 3],
          'line-opacity': 0.55,
        },
      },
      {
        id: 'reign-baseline-outline',
        type: 'line',
        source: 'reign-baseline',
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': colors.markInk,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.5, 6, 2.4],
          'line-dasharray': [4, 3],
          'line-opacity': 0.85,
        },
      },
      // A selected area's tint and halo lie beneath the sea like the fill they light up, so a
      // selected realm is traced along its land borders and lit up to the coast, never across
      // the water it overhangs; a realm with no land border in view still shows as selected
      // by its tint. Realms, countries and land-use regions are lit from the tiles that draw
      // their fills (map-interactions.ts), stroking the tiles' outline paths rather than
      // their clipped polygons; every other area is drawn once from canonical feature-detail
      // geometry.
      ...TILE_SELECTION_TARGETS.flatMap((target): StyleSpecification['layers'] => [
        {
          id: target.tintLayerId,
          type: 'fill',
          source: target.source,
          'source-layer': target.fillSourceLayer,
          filter: NO_TILE_SELECTION,
          paint: { 'fill-color': colors.selectionSoft },
        },
        {
          id: target.haloLayerId,
          type: 'line',
          source: target.source,
          'source-layer': target.outlineSourceLayer,
          filter: NO_TILE_SELECTION,
          paint: { 'line-color': colors.selectionHalo, 'line-width': 3, 'line-opacity': 0.9 },
        },
      ]),
      {
        id: 'selection-fill-tint',
        type: 'fill',
        source: 'world-selection',
        paint: { 'fill-color': colors.selectionSoft },
      },
      {
        id: 'selection-fill-halo',
        type: 'line',
        source: 'world-selection',
        paint: { 'line-color': colors.selectionHalo, 'line-width': 3, 'line-opacity': 0.9 },
      },
      // The sea, water-only graticule, concentric coastal ripples, coastline ink, then lakes
      // and rivers, draw over the realm tints, the way engraved plates keep water water-colored
      // across political color — and under every label and marker. The sea is what makes a
      // coarse realm outline end at the drawn coast.
      ...shoreAndGraticuleLayers(colors, initialCraft.graticule, initialCraft.coastalRipples),
      {
        id: 'physical-lakes-fill',
        type: 'fill',
        source: 'world-physical-lakes',
        paint: { 'fill-color': colors.lakeFill, 'fill-opacity': 0.9 },
      },
      {
        id: 'physical-lakes-line',
        type: 'line',
        source: 'world-physical-lakes',
        paint: {
          'line-color': colors.lakeEdge,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.2, 6, 0.8],
        },
      },
      {
        id: 'physical-rivers-casing',
        type: 'line',
        source: 'world-physical-rivers',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colors.riverLine,
          'line-opacity': colors.riverOpacity * 0.72,
          'line-width': riverCasingWidthExpression() as never,
        },
      },
      {
        id: 'physical-rivers',
        type: 'line',
        source: 'world-physical-rivers',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          // A pale inner stroke leaves the darker outer line visible as engraved banks.
          'line-color': colors.lakeFill,
          'line-opacity': 0.92,
          'line-width': riverWidthExpression() as never,
        },
      },
      // Realm names carry the whole historical reading, so they are sized generously and
      // always haloed: readable on the dark Midnight ground and the light Parchment/Daylight
      // grounds alike (the halo color follows the basemap preset).
      {
        id: 'territory-labels',
        type: 'symbol',
        source: 'world-territories',
        'source-layer': 'territory-labels',
        minzoom: 1.6,
        // No maxzoom: small realms — Italian city-states, the Holy Roman
        // patchwork, Viking-age kingdoms — only win label space once zoomed
        // well past the world view, so cutting labels off at regional zoom
        // made exactly those polities nameless. Collision handling keeps
        // dense eras readable; bigger realms still win contested space.
        layout: {
          'text-field': ['get', 'name'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 12, 6, 18, 10, 22],
          'text-font': ['OpenHistorical'],
          'text-letter-spacing': 0.12,
          'text-transform': 'uppercase',
          'text-max-width': 9,
        },
        paint: {
          'text-color': colors.territoryLabel,
          'text-halo-color': colors.territoryLabelHalo,
          'text-halo-width': 1.7,
          'text-opacity': 1,
        },
      },
      // Water names sit in the sea. They are declared after realm names so MapLibre
      // places them first and a Mediterranean label is not dropped for a realm
      // name that drifted into the water.
      {
        id: 'marine-labels',
        type: 'symbol',
        source: 'world-marine-labels',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['>=', ['zoom'], ['coalesce', ['get', 'minzoom'], 0]], ['<', ['zoom'], ['coalesce', ['get', 'maxzoom'], 24]]],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'name'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11, 5, 16],
          'text-letter-spacing': [
            'match', ['get', 'featureClass'],
            'ocean', 0.34,
            'sea', 0.24,
            'gulf', 0.2,
            'strait', 0.16,
            0.14,
          ],
          'text-max-angle': 40,
          'text-optional': true,
          'text-padding': 4,
          'symbol-spacing': 400,
          'symbol-sort-key': ['coalesce', ['get', 'scalerank'], 9],
        },
        paint: {
          'text-color': colors.territoryLabel,
          'text-halo-color': colors.territoryLabelHalo,
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'marine-labels-point',
        type: 'symbol',
        source: 'world-marine-labels',
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['>=', ['zoom'], ['coalesce', ['get', 'minzoom'], 0]], ['<', ['zoom'], ['coalesce', ['get', 'maxzoom'], 24]]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 6, 10, 10, 13],
          'text-letter-spacing': 0.12,
          'text-optional': true,
          'text-padding': 4,
          'symbol-sort-key': ['coalesce', ['get', 'scalerank'], 9],
        },
        paint: {
          'text-color': colors.territoryLabel,
          'text-halo-color': colors.territoryLabelHalo,
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'lake-labels',
        type: 'symbol',
        source: 'world-lake-labels',
        filter: ['all', ['>=', ['zoom'], ['coalesce', ['get', 'minzoom'], 0]], ['<', ['zoom'], ['coalesce', ['get', 'maxzoom'], 24]]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 8, 13],
          'text-optional': true,
          'text-padding': 3,
          'symbol-sort-key': ['coalesce', ['get', 'scalerank'], 9],
        },
        paint: {
          'text-color': colors.territoryLabel,
          'text-halo-color': colors.territoryLabelHalo,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'river-labels',
        type: 'symbol',
        source: 'world-river-labels',
        filter: ['all', ['>=', ['zoom'], ['coalesce', ['get', 'minzoom'], 0]], ['<', ['zoom'], ['coalesce', ['get', 'maxzoom'], 24]]],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'name'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 8, 13],
          'text-keep-upright': true,
          'text-max-angle': 35,
          'text-optional': true,
          'text-padding': 3,
          'symbol-spacing': 400,
          'symbol-sort-key': ['coalesce', ['get', 'scalerank'], 9],
        },
        paint: {
          'text-color': colors.riverLabel,
          'text-halo-color': colors.labelHalo,
          'text-halo-width': 1.4,
        },
      },
      // Places from the reader's books: every located installed corpus place as a small solid
      // warm mark with its name at full strength, beneath every highlighted overlay. Smaller
      // than a journey's numbered discs and warmer than a city's ink dot, so the three never
      // read as one another. Data only exists while the option is on. They wear the preset's
      // own colours from the first frame.
      {
        id: 'context-places-points',
        type: 'circle',
        source: 'corpus-context-places',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 2, 4, 2.8, 8, 4],
          'circle-color': colors.contextFill,
          'circle-stroke-color': colors.contextRing,
          'circle-stroke-width': 1,
        },
      },
      {
        id: 'context-places-labels',
        type: 'symbol',
        source: 'corpus-context-places',
        minzoom: 4.4,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4.4, 10.5, 9, 13],
          'text-offset': [0, 0.9],
          'text-anchor': 'top',
          'symbol-sort-key': ['coalesce', ['get', 'sortKey'], 0],
        },
        paint: {
          'text-color': colors.contextLabel,
          'text-halo-color': colors.labelHalo,
          'text-halo-width': 1.5,
        },
      },
      {
        id: 'corpus-uncertain-fill',
        type: 'fill',
        source: 'corpus-uncertain-areas',
        paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.12 },
      },
      {
        id: 'corpus-uncertain-line',
        type: 'line',
        source: 'corpus-uncertain-areas',
        paint: { 'line-color': '#f59e0b', 'line-width': 1.5, 'line-dasharray': [2, 2] },
      },
      // The selected place from the reader's books. Circle strokes cannot dash, so its
      // dashed-ring look is an outer stroked ring plus a small solid core.
      {
        id: 'corpus-highlight-ring',
        type: 'circle',
        source: 'corpus-highlight',
        paint: {
          'circle-radius': 11,
          'circle-color': colors.corpusAccentWash,
          'circle-stroke-color': colors.corpusAccent,
          'circle-stroke-width': 2,
        },
      },
      {
        id: 'corpus-highlight-core',
        type: 'circle',
        source: 'corpus-highlight',
        paint: { 'circle-radius': 3, 'circle-color': colors.corpusAccent },
      },
      // Traces from digs: their spots are moved to protect the sites, so each gathering is a soft
      // dotted area, never a pin (trace-areas.ts).
      {
        id: 'activity-points',
        type: 'symbol',
        source: 'world-activity',
        'source-layer': 'activity',
        layout: traceAreaLayout() as never,
        filter: OUTSIDE_REALMS_FILTER as never,
        paint: { 'icon-opacity': TRACE_AREA_OPACITY as never },
      },
      // The same finds inside a realm's borders, only from regional zooms (trace-areas.ts).
      {
        id: 'activity-points-in-realms',
        type: 'symbol',
        source: 'world-activity',
        'source-layer': 'activity',
        minzoom: IN_REALM_MIN_ZOOM,
        layout: traceAreaLayout() as never,
        filter: INSIDE_REALMS_FILTER as never,
        paint: { 'icon-opacity': IN_REALM_TRACE_AREA_OPACITY as never },
      },
      // The hatched, dashed area of a place the gazetteer locates only roughly, beneath every
      // mark; its name sits in the middle (gazetteer-area-labels).
      {
        id: 'gazetteer-areas-fill',
        type: 'fill',
        source: 'world-gazetteer-areas',
        minzoom: GAZETTEER_MIN_ZOOM,
        paint: { 'fill-pattern': HATCH_IMAGE_ID },
      },
      // One dashed outline around areas that overlap, so they read as one area.
      {
        id: 'gazetteer-areas-line',
        type: 'line',
        source: 'world-gazetteer-area-outlines',
        minzoom: GAZETTEER_MIN_ZOOM,
        layout: { 'line-join': 'round' },
        paint: roughPlaceAreaLinePaint(colors) as never,
      },
      // The Copperplate marks (settlement-marks.ts). Settlements are the map's year-aware city
      // tier, separate from notable places. The tile query applies the register budget in the
      // map's order of importance; every presentation layer promotes the same `id`, so mark,
      // name, hover and selection all open one settlement record through year, name and zoom
      // changes. Capitals and great cities are circles, always drawn; cities, towns and places
      // are drawn in the collision pass further up, so they give way to a larger city's name.
      {
        id: 'settlements-hover',
        type: 'circle',
        source: 'world-settlements',
        'source-layer': 'settlements',
        paint: settlementHoverHaloPaint(colors) as never,
      },
      {
        id: 'settlements-points',
        type: 'circle',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: MAJOR_SETTLEMENT_FILTER as FilterSpecification,
        paint: majorSettlementMarkPaint(colors) as never,
      },
      {
        id: 'settlements-capital-dots',
        type: 'circle',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: CAPITAL_FILTER as FilterSpecification,
        paint: capitalDotPaint(colors) as never,
      },
      // Notable places are the quietest point tier: a small ink dot, or a small open diamond for
      // an archaeological site, each placed together with its plain name after every city.
      // MapLibre places symbol layers from the end of the style toward the beginning: unranked
      // places come first here so recorded prominence wins the shared room.
      {
        id: 'landmarks-points-minor',
        type: 'symbol',
        source: 'world-landmarks',
        'source-layer': 'landmarks',
        minzoom: PLACE_MARKS_MIN_ZOOM,
        layout: { ...placeLabelLayout(), 'symbol-sort-key': ['coalesce', ['get', 'sortKey'], 0] },
        filter: ['>=', ['coalesce', ['get', 'sortKey'], 0], 0],
        paint: placeMarkPaint(colors),
      },
      {
        id: 'landmarks-points',
        type: 'symbol',
        source: 'world-landmarks',
        'source-layer': 'landmarks',
        minzoom: PLACE_MARKS_MIN_ZOOM,
        layout: { ...placeLabelLayout(), 'symbol-sort-key': ['coalesce', ['get', 'sortKey'], 0] },
        filter: ['<', ['coalesce', ['get', 'sortKey'], 0], 0],
        paint: placeMarkPaint(colors),
      },
      // Gazetteer places wait for a close view, and each shows only with its name, so a
      // dense ancient landscape never fills with bare marks (world-map-places.ts). A place the
      // gazetteer locates only roughly is a hatched, dashed area with its name in the middle,
      // never a pin.
      {
        id: 'gazetteer-points',
        type: 'symbol',
        source: 'world-gazetteer',
        minzoom: GAZETTEER_MIN_ZOOM,
        filter: LOCATED_PLACE_FILTER as FilterSpecification,
        layout: gazetteerPlaceLayout(),
        paint: gazetteerPlacePaint(colors),
      },
      {
        id: 'gazetteer-area-labels',
        type: 'symbol',
        source: 'world-gazetteer',
        minzoom: GAZETTEER_MIN_ZOOM,
        filter: ROUGH_PLACE_FILTER as FilterSpecification,
        layout: roughPlaceLabelLayout(MAP_SERIF_REGULAR) as never,
        paint: placeLabelPaint(colors),
      },
      // Cities, towns and places: one disc image wears each tier's mark, placed together with
      // its name, so a smaller mark under a larger city's name waits for a closer zoom. Placed
      // after the larger cities' names (MapLibre places later symbol layers first).
      {
        id: 'settlements-marks',
        type: 'symbol',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: MINOR_SETTLEMENT_FILTER as FilterSpecification,
        layout: minorSettlementLayout(MAP_LABEL_FONTS) as never,
        paint: minorSettlementPaint(colors) as never,
      },
      {
        id: 'settlements-hover-mark',
        type: 'circle',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: MINOR_SETTLEMENT_FILTER as FilterSpecification,
        paint: minorSettlementHoverPaint(colors) as never,
      },
      // Capitals and great cities name themselves next, after a journey's stops; each name
      // tries eight spots around its mark, right first, and keeps off every larger mark.
      {
        id: 'settlements-labels',
        type: 'symbol',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: MAJOR_SETTLEMENT_FILTER as FilterSpecification,
        layout: majorSettlementLabelLayout(MAP_LABEL_FONTS) as never,
        paint: settlementLabelPaint(colors),
      },
      // Globe-zoom (z < 2.8) decluttered capitals and great cities: collision-spaced icon +
      // serif label ordered by population/importance so the zoomed-out globe stays editorial.
      {
        id: 'settlements-globe-marks',
        type: 'symbol',
        source: 'world-settlements',
        'source-layer': 'settlements',
        maxzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: GLOBE_MAJOR_SETTLEMENT_FILTER as FilterSpecification,
        layout: globeMajorSettlementLayout(MAP_LABEL_FONTS) as never,
        paint: settlementLabelPaint(colors),
      },
      // The room each capital's and great city's mark keeps clear of every name: an invisible
      // square, always placed, before any city name is.
      {
        id: 'settlements-mark-room',
        type: 'symbol',
        source: 'world-settlements',
        'source-layer': 'settlements',
        minzoom: GLOBE_MAJOR_SETTLEMENT_MAX_ZOOM,
        filter: MAJOR_SETTLEMENT_FILTER as FilterSpecification,
        layout: majorSettlementRoomLayout() as never,
      },
      // Reign Mode geography pins (Capital, Birthplace, Deathplace): crisp, quiet markers with
      // subtle serif labels sitting above cities/territories and below active book journey stops.
      {
        id: 'reign-pins-ring',
        type: 'circle',
        source: 'reign-pins',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'kind'], 'capital'], 7, 6.5],
          'circle-color': colors.markPaper,
          'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'capital'], colors.selectionHalo, colors.journeyLine],
          'circle-stroke-width': 1.5,
          'circle-opacity': 0.94,
        },
      },
      {
        id: 'reign-pins-dot',
        type: 'circle',
        source: 'reign-pins',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'kind'], 'capital'], 3.25, 2.5],
          'circle-color': ['case', ['==', ['get', 'kind'], 'capital'], colors.selectionHalo, colors.markInk],
        },
      },
      {
        id: 'reign-pins-labels',
        type: 'symbol',
        source: 'reign-pins',
        layout: {
          'text-field': ['get', 'displayLabel'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11, 6, 12.5],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 0.9,
          'text-justify': 'auto',
          'text-max-width': 12,
          'text-padding': 2,
        },
        paint: {
          'text-color': colors.markLabel,
          'text-halo-color': colors.markLabelHalo,
          'text-halo-width': 2,
        },
      },
      // A journey shown on the map (journey-map.ts) rides above every world layer: it is the
      // answer the reader explicitly asked for, so nothing installed may cover it. Its sources
      // hold only the grouping of the whole zoom the camera is at (journeyMapAtZoom), so places
      // that would overlap share one disc. Each distinct leg is one hand-inked arc with one
      // arrow, double-headed when it is travelled both ways, and a little heavier for each
      // repeat; no count is printed on the map. An area rather than a spot gets a quiet ring
      // around its disc, and the selected disc a paper-and-ink double ring. One disc style
      // throughout: nothing is drawn faded. Each disc keeps its own room clear of every label
      // (its number carries an invisible footprint), and its place's name sits beside it
      // wherever that is free, so no city name is ever half hidden under a disc.
      {
        id: 'journey-line',
        type: 'line',
        source: 'journey-lines',
        filter: ['!=', ['get', 'kind'], 'return'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#7a5230',
          'line-width': [
            'interpolate', ['linear'], ['zoom'],
            1, ['+', 1.5, ['*', 0.35, JOURNEY_REPEAT_WEIGHT]],
            6, ['+', 2.25, ['*', 0.5, JOURNEY_REPEAT_WEIGHT]],
          ] as never,
          'line-opacity': 0.85,
        },
      },
      {
        id: 'journey-line-return',
        type: 'line',
        source: 'journey-lines',
        filter: ['==', ['get', 'kind'], 'return'],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': '#7a5230',
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.5, 6, 2.25] as never,
          'line-dasharray': [4, 3],
          'line-opacity': 0.78,
        },
      },
      {
        id: 'journey-arrows',
        type: 'symbol',
        source: 'journey-arrows',
        filter: ['!=', ['get', 'kind'], 'return'],
        layout: {
          'icon-image': ['case', ['boolean', ['get', 'both'], false], 'journey-arrow-both', 'journey-arrow'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 6, 0.85],
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-color': '#7a5230', 'icon-opacity': 0.95 },
      },
      {
        id: 'journey-arrows-return',
        type: 'symbol',
        source: 'journey-arrows',
        filter: ['==', ['get', 'kind'], 'return'],
        layout: {
          'icon-image': 'journey-arrow',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 6, 0.85],
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-color': '#7a5230', 'icon-opacity': 0.82 },
      },
      {
        id: 'journey-marker-outlines',
        type: 'circle',
        source: 'journey-markers',
        filter: ['boolean', ['get', 'approximate'], false],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 14, 6, 17.5],
          'circle-opacity': 0,
          'circle-stroke-color': '#a34324',
          'circle-stroke-width': 1.25,
          'circle-stroke-opacity': 0.7,
        },
      },
      // The selected disc sits on a paper ring inside an ink ring, so it reads as chosen at a
      // glance, never only by a thicker edge.
      {
        id: 'journey-marker-selection',
        type: 'circle',
        source: 'journey-markers',
        filter: ['boolean', ['get', 'selected'], false],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 14.5, 6, 18],
          'circle-color': '#f8eed6',
          'circle-stroke-color': '#7a5230',
          'circle-stroke-width': 2,
        },
      },
      {
        id: 'journey-markers',
        type: 'circle',
        source: 'journey-markers',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 10, 6, 13],
          'circle-color': '#a34324',
          'circle-stroke-color': '#f8eed6',
          'circle-stroke-width': 1.6,
        },
      },
      // The place's name beside its disc: below it where that is free, else above or to either
      // side, and left out only where every side is taken. Placed after the numbers and badges
      // (MapLibre places later layers first), so a name never lies on a disc or a badge, and
      // before every installed label, so a city's own name gives way to it.
      {
        id: 'journey-marker-names',
        type: 'symbol',
        source: 'journey-markers',
        layout: {
          'text-field': ['coalesce', ['get', 'caption'], ['get', 'placeName']],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11, 6, 12.5],
          // Below, above, left, right; each just clear of the disc's footprint
          // (journey-marker-labels), in ems of the name.
          'text-variable-anchor-offset': [
            'case', ['boolean', ['get', 'selected'], false],
            ['literal', ['top', [0, 2.3], 'bottom', [0, -2.3], 'right', [-2.1, 0], 'left', [2.1, 0]]],
            ['literal', ['top', [0, 1.85], 'bottom', [0, -1.85], 'right', [-1.65, 0], 'left', [1.65, 0]]],
          ] as never,
          'text-justify': 'auto',
          'text-max-width': 9,
          'text-padding': 1,
        },
        // The map's own label ink, warmed a little toward the journey's sepia, on a full halo:
        // a stop's name reads at least as strongly as the city names it takes precedence over,
        // on any realm's colour.
        paint: {
          'text-color': colors.journeyStopLabel,
          'text-halo-color': colors.labelHalo,
          'text-halo-width': 2,
        },
      },
      // Numbers always render (allow-overlap): the numbering IS the reading, and discs are
      // already kept apart, so nothing is ever silently dropped. Each carries an invisible
      // footprint the size of its disc (larger for the selected disc's double ring) that
      // claims the disc's room from every label placed after it.
      {
        id: 'journey-marker-labels',
        type: 'symbol',
        source: 'journey-markers',
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['OpenHistorical'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11.5, 6, 13],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          'icon-image': ['case', ['boolean', ['get', 'selected'], false], JOURNEY_SELECTED_DISC_FOOTPRINT_ID, JOURNEY_DISC_FOOTPRINT_ID],
          'icon-allow-overlap': true,
          'icon-ignore-placement': false,
        },
        paint: { 'text-color': '#fff3e6' },
      },
      // "+n": the other stops a disc holds, as a small pill at its upper right. The pill sits
      // left-anchored just inside the disc's edge; the text is centred on it (in ems of 10.5px).
      // It always shows; discs are grouped so that no badge touches another disc or badge.
      {
        id: 'journey-marker-badges',
        type: 'symbol',
        source: 'journey-markers',
        filter: ['!=', ['get', 'badge'], ''],
        layout: {
          'icon-image': ['case', ['<=', ['length', ['get', 'badge']], 2], 'journey-badge-narrow', 'journey-badge-wide'],
          'icon-anchor': 'left',
          'icon-offset': [6, -12],
          'icon-allow-overlap': true,
          'icon-ignore-placement': false,
          'text-field': ['get', 'badge'],
          'text-font': ['OpenHistorical'],
          'text-size': 10.5,
          'text-offset': ['case', ['<=', ['length', ['get', 'badge']], 2], ['literal', [1.81, -1.1]], ['literal', [2.29, -1.1]]],
          'text-allow-overlap': true,
          'text-ignore-placement': false,
        },
        paint: {
          'text-color': '#a34324',
          'icon-color': '#f8eed6',
          'icon-halo-color': '#a34324',
          'icon-halo-width': 1,
        },
      },
      // A selected point is ringed from canonical feature-detail geometry: a double ink ring on
      // a paper band, so it never reads as a journey stop. A selected area's tint and halo are
      // drawn earlier, beneath the sea.
      {
        id: 'selection-point-halo',
        type: 'circle',
        source: 'world-selection',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: selectionOuterRingPaint(colors) as never,
      },
      {
        id: 'selection-point-paper',
        type: 'circle',
        source: 'world-selection',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: selectionPaperRingPaint(colors) as never,
      },
      {
        id: 'selection-point-ring',
        type: 'circle',
        source: 'world-selection',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: selectionInkRingPaint(colors) as never,
      },
      // The keyboard's place: the one Enter opens at the middle of the map, ringed in dashed ink
      // on a paper edge while the map has keyboard focus.
      {
        id: 'keyboard-focus-ring',
        type: 'symbol',
        source: 'map-keyboard-focus',
        layout: {
          'icon-image': FOCUS_RING_IMAGE_ID,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      // Last in the style, so placed first: the selected place's name beside its ring. The
      // place's own name gives way while it is selected (OWN_NAME_LAYER_IDS), so the name shows
      // once, clear of the ring.
      {
        id: 'selection-point-label',
        type: 'symbol',
        source: 'world-selection',
        filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'name']],
        layout: selectionLabelLayout(MAP_SERIF_SEMIBOLD) as never,
        paint: settlementLabelPaint(colors),
      },
    ],
  }
}

type MutableLonLat = [number, number]

function coordinatePair(value: unknown): MutableLonLat | null {
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    return [value[0], value[1]]
  }
  return null
}

function worldFeatureCollection(features: readonly WorldFeature[]): MapFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features.map((feature) => ({
      type: 'Feature',
      id: feature.id,
      geometry: feature.geometry,
      properties: { ...feature.properties },
    })),
  }
}

// 'point' and 'approximate' both carry a single LonLat; other kinds never reduce to one point,
// and (spec 4) no point is ever invented for them.
function placePoint(geometry: Geometry | null | undefined): MutableLonLat | null {
  if (!geometry || (geometry.kind !== 'point' && geometry.kind !== 'approximate')) return null
  return coordinatePair(geometry.coordinates)
}

function circleRing(center: MutableLonLat, radiusMetres: number): MutableLonLat[] {
  const latDegrees = radiusMetres / 111_320
  const lonDegrees = latDegrees / Math.max(Math.cos((center[1] * Math.PI) / 180), 0.01)
  const ring: MutableLonLat[] = []
  for (let step = 0; step <= 48; step += 1) {
    const angle = (step / 48) * Math.PI * 2
    ring.push([center[0] + Math.cos(angle) * lonDegrees, center[1] + Math.sin(angle) * latDegrees])
  }
  return ring
}

// The selected place's uncertain area: 'region' rings and radius-bearing 'approximate' circles
// render as amber areas, and alternatives are collected as siblings (spec 7.6: competing
// geometries remain visible together, never collapsed to one).
function collectUncertainFeatures(geometry: Geometry | null | undefined, ownerId: string, sink: MapFeature[]) {
  if (!geometry) return
  if (geometry.kind === 'region') {
    const rings = (geometry.coordinates as readonly (readonly LonLat[])[])
      .map((ring) => ring.map((point) => coordinatePair(point)).filter((point): point is MutableLonLat => point !== null))
      .filter((ring) => ring.length >= 3)
    if (rings.length > 0) {
      sink.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: rings }, properties: { id: ownerId } })
    }
  } else if (geometry.kind === 'approximate' && geometry.radiusMetres) {
    const center = coordinatePair(geometry.coordinates)
    if (center) {
      sink.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [circleRing(center, geometry.radiusMetres)] },
        properties: { id: ownerId },
      })
    }
  }
  for (const alternative of geometry.alternatives ?? []) collectUncertainFeatures(alternative, ownerId, sink)
}

function uncertainAreaCollection(highlightPlace: AtlasPlace | null): MapFeatureCollection {
  const features: MapFeature[] = []
  if (highlightPlace) collectUncertainFeatures(highlightPlace.geometry, highlightPlace.id, features)
  return { type: 'FeatureCollection', features }
}

// "Places from my books": compact points already resolved server-side, labeled with the
// reader-facing name (no numeric disambiguators on the map).
function contextPlaceCollection(places: readonly AtlasContextPlace[]): MapFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: places.map((place) => {
      const name = displayPlaceName(place.label)
      return {
        type: 'Feature' as const,
        id: place.id,
        geometry: { type: 'Point', coordinates: [place.point[0], place.point[1]] },
        // Context places carry no attestation counts; the name-length fallback still
        // gives collisions a stable, sensible winner instead of insertion order.
        properties: { id: place.id, name, contextPlaceId: place.id, sortKey: placeLabelSortKey(null, name) },
      }
    }),
  }
}

// The drawn areas of the gazetteer places located only roughly, and their shared outlines
// (settlement-marks.ts).
function roughPlaceAreaCollection(places: readonly WorldFeature[]): MapFeatureCollection {
  return { type: 'FeatureCollection', features: roughPlaceAreas(places) as MapFeature[] }
}

function roughPlaceOutlineCollection(places: readonly WorldFeature[]): MapFeatureCollection {
  return { type: 'FeatureCollection', features: roughPlaceAreaOutlines(places) as MapFeature[] }
}

function highlightCollection(highlightPlace: AtlasPlace | null): MapFeatureCollection {
  const point = placePoint(highlightPlace?.geometry)
  if (!highlightPlace || !point) return emptyCollection()
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      id: highlightPlace.id,
      geometry: { type: 'Point', coordinates: point },
      properties: { id: highlightPlace.id, name: displayPlaceName(highlightPlace.label) },
    }],
  }
}

export function reignBaselineCollection(feature: ReignBaselineFeature | null | undefined): MapFeatureCollection {
  if (!feature || !feature.geometry) return emptyCollection()
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      ...(feature.id !== undefined ? { id: String(feature.id) } : {}),
      geometry: feature.geometry,
      properties: { ...(feature.properties ?? {}) },
    }],
  }
}

export function reignPinDisplayLabel(pin: Pick<ReignMapPin, 'kind' | 'label'>): string {
  if (pin.kind === 'birth') return `★ Born: ${pin.label}`
  if (pin.kind === 'death') return `† Died: ${pin.label}`
  return `● ${pin.label}`
}

export function reignPinsCollection(pins: readonly ReignMapPin[] | undefined): MapFeatureCollection {
  if (!pins || pins.length === 0) return emptyCollection()
  const features: MapFeature[] = []
  for (const pin of pins) {
    if (!Number.isFinite(pin.longitude) || !Number.isFinite(pin.latitude)) continue
    features.push({
      type: 'Feature',
      id: pin.id,
      geometry: { type: 'Point', coordinates: [pin.longitude, pin.latitude] },
      properties: {
        id: pin.id,
        kind: pin.kind,
        label: pin.label,
        subtitle: pin.subtitle ?? '',
        displayLabel: reignPinDisplayLabel(pin),
        longitude: pin.longitude,
        latitude: pin.latitude,
      },
    })
  }
  return { type: 'FeatureCollection', features }
}

// A small upward triangle, supersampled for a soft edge, registered as an SDF image so the
// journey's arrows can be recolored per basemap style via icon-color. Its twin points both
// ways, one head up and one down, for a leg travelled there and back. Generated locally — no
// network fetch, matching the strict offline contract.
type Triangle = readonly [readonly [number, number], readonly [number, number], readonly [number, number]]

function trianglesImage(width: number, height: number, triangles: readonly Triangle[]): { width: number; height: number; data: Uint8Array } {
  const sign = (px: number, py: number, a: readonly [number, number], b: readonly [number, number]) =>
    (px - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (py - b[1])
  const insideTriangle = (px: number, py: number, [first, second, third]: Triangle) => {
    const d1 = sign(px, py, first, second)
    const d2 = sign(px, py, second, third)
    const d3 = sign(px, py, third, first)
    const hasNegative = d1 < 0 || d2 < 0 || d3 < 0
    const hasPositive = d1 > 0 || d2 > 0 || d3 > 0
    return !(hasNegative && hasPositive)
  }
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hits = 0
      for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
        if (triangles.some((triangle) => insideTriangle(x + dx, y + dy, triangle))) hits += 1
      }
      const offset = (y * width + x) * 4
      data[offset] = 255
      data[offset + 1] = 255
      data[offset + 2] = 255
      data[offset + 3] = Math.round((hits / 4) * 255)
    }
  }
  return { width, height, data }
}

// The room a journey disc claims from labels: a clear square as wide as the disc with its
// paper edge, and as wide as the selected disc's double ring (journey-marker-labels).
const JOURNEY_DISC_FOOTPRINT_ID = 'journey-disc-footprint'
const JOURNEY_SELECTED_DISC_FOOTPRINT_ID = 'journey-disc-footprint-selected'
const JOURNEY_DISC_FOOTPRINT_SIZES = { [JOURNEY_DISC_FOOTPRINT_ID]: 30, [JOURNEY_SELECTED_DISC_FOOTPRINT_ID]: 42 } as const

function clearImage(size: number): { width: number; height: number; data: Uint8Array } {
  return { width: size, height: size, data: new Uint8Array(size * size * 4) }
}

function arrowImage(): { width: number; height: number; data: Uint8Array } {
  return trianglesImage(24, 24, [[[12, 3], [4.5, 20], [19.5, 20]]])
}

function bothWaysArrowImage(): { width: number; height: number; data: Uint8Array } {
  return trianglesImage(24, 36, [[[12, 2], [5, 15.5], [19, 15.5]], [[12, 34], [5, 20.5], [19, 20.5]]])
}

// The pills behind a journey disc's "+n" badge, one for up to two characters and one for
// more, each a capsule drawn as a true signed distance field (MapLibre reads 0.75 as the edge
// and loses 1/8 of the range per pixel outside it) so icon-color can recolor it and icon-halo
// can ring it. Generated locally like the arrow.
const BADGE_PILL_HEIGHT = 16
const BADGE_PILL_MARGIN = 2
const BADGE_PILL_WIDTHS = { 'journey-badge-narrow': 22, 'journey-badge-wide': 32 } as const

function badgeImage(pillWidth: number): { width: number; height: number; data: Uint8Array } {
  const width = pillWidth + BADGE_PILL_MARGIN * 2
  const height = BADGE_PILL_HEIGHT + BADGE_PILL_MARGIN * 2
  const radius = BADGE_PILL_HEIGHT / 2
  const centreY = height / 2
  const startX = BADGE_PILL_MARGIN + radius
  const endX = width - BADGE_PILL_MARGIN - radius
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nearestX = Math.min(endX, Math.max(startX, x + 0.5))
      const outside = Math.hypot(x + 0.5 - nearestX, y + 0.5 - centreY) - radius
      const offset = (y * width + x) * 4
      data[offset] = 255
      data[offset + 1] = 255
      data[offset + 2] = 255
      data[offset + 3] = Math.max(0, Math.min(255, Math.round(192 - outside * 32)))
    }
  }
  return { width, height, data }
}

// Recolors the ground and every overlay-contrast paint entry for the chosen basemap style, in
// place — sources, layer order, and data never move, so switching styles is instant and safe
// mid-scrub. Layers that only exist conditionally (live OHM tiles) are skipped when absent.
// Procedural paper grain: a small tileable speck-and-fibre texture baked in the preset's
// own ground color, drawn on a canvas at runtime — no shipped image asset, nothing to
// license. Deterministic (seeded) so every load and screenshot renders the same paper.
function paperGrainImage(baseColor: string, seed: number): ImageData | null {
  if (typeof document === 'undefined') return null
  const size = 192
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = baseColor
  context.fillRect(0, 0, size, size)
  let state = seed >>> 0
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let index = 0; index < 1400; index += 1) {
    const dark = random() < 0.62
    context.fillStyle = dark
      ? `rgba(58,44,24,${(0.02 + random() * 0.05).toFixed(3)})`
      : `rgba(255,250,235,${(0.02 + random() * 0.05).toFixed(3)})`
    context.fillRect(Math.floor(random() * size), Math.floor(random() * size), 1, 1)
  }
  for (let index = 0; index < 26; index += 1) {
    context.strokeStyle = `rgba(58,44,24,${(0.015 + random() * 0.03).toFixed(3)})`
    context.lineWidth = 0.6
    const x = random() * size
    const y = random() * size
    context.beginPath()
    context.moveTo(x, y)
    context.quadraticCurveTo(x + (random() - 0.5) * 26, y + (random() - 0.5) * 26, x + (random() - 0.5) * 40, y + (random() - 0.5) * 40)
    context.stroke()
  }
  return context.getImageData(0, 0, size, size)
}

const proceduralImageKeys = new WeakMap<MapLibreMap, Map<string, string>>()

function upsertPaperGrainImage(
  map: MapLibreMap,
  imageId: string,
  baseColor: string,
  seed: number,
) {
  const key = `${baseColor}:${seed}:plain`
  const keys = proceduralImageKeys.get(map) ?? new Map<string, string>()
  proceduralImageKeys.set(map, keys)
  if (keys.get(imageId) === key && map.hasImage(imageId)) return
  const image = paperGrainImage(baseColor, seed)
  if (!image) return
  // Replaced, never updated in place: an updated pattern leaves the previous preset's edge
  // pixels around every copy in the loaded tiles, a hairline grid over the sea.
  replacePatternImage(map, imageId, image)
  keys.set(imageId, key)
}

function upsertEngravedWaterImage(
  map: MapLibreMap,
  imageId: string,
  colors: WorldBasemapColors,
  register: WaterPatternRegister = 'region',
) {
  const key = `${colors.water}:${colors.waterLaidInk}:${colors.paperGrain ? 'grain' : 'flat'}:${register}`
  const keys = proceduralImageKeys.get(map) ?? new Map<string, string>()
  proceduralImageKeys.set(map, keys)
  if (keys.get(imageId) === key && map.hasImage(imageId)) return
  const image = createEngravedWaterPattern({
    waterColor: colors.water,
    inkColor: colors.waterLaidInk,
    register,
    paperGrain: colors.paperGrain,
  })
  // Replaced, never updated in place so preset switches never show tile-border seams.
  replacePatternImage(map, imageId, image)
  keys.set(imageId, key)
}

// A paint's colour entries only, so a preset switch never resets the opacity a layer's
// strength sets.
function colorEntries(layerId: string, paint: Readonly<Record<string, unknown>>): (readonly [string, string, unknown])[] {
  return Object.entries(paint).filter(([property]) => property.endsWith('color')).map(([property, value]) => [layerId, property, value] as const)
}

// The inks of the city and place marks, with each layer's blend over the ground already worked
// into the ink (layer-studio.ts); the paper edges stay the preset's own.
function applyMarkColors(map: MapLibreMap, colors: WorldBasemapColors, settlementInk: string, placeInk: string) {
  const settlementColors = { ...colors, markInk: settlementInk }
  const placeColors = { ...colors, markInk: placeInk }
  const entries = [
    ...colorEntries('settlements-hover', settlementHoverHaloPaint(settlementColors)),
    ...colorEntries('settlements-globe-marks', settlementLabelPaint(colors)),
    ...colorEntries('settlements-points', majorSettlementMarkPaint(settlementColors)),
    ...colorEntries('settlements-capital-dots', capitalDotPaint(settlementColors)),
    ...colorEntries('settlements-marks', minorSettlementPaint(settlementColors)),
    ...colorEntries('settlements-hover-mark', minorSettlementHoverPaint(settlementColors)),
    ...colorEntries('settlements-labels', settlementLabelPaint(colors)),
    ...colorEntries('landmarks-points', placeMarkPaint(placeColors) ?? {}),
    ...colorEntries('landmarks-points-minor', placeMarkPaint(placeColors) ?? {}),
    ...colorEntries('gazetteer-points', gazetteerPlacePaint(placeColors) ?? {}),
    ...colorEntries('gazetteer-area-labels', placeLabelPaint(colors) ?? {}),
    ...colorEntries('gazetteer-areas-line', roughPlaceAreaLinePaint(placeColors)),
  ]
  for (const [layerId, property, value] of entries) {
    if (map.getLayer(layerId)) map.setPaintProperty(layerId, property, value as never)
  }
  // The hatching of a roughly located place, in the place ink on the preset's paper.
  const hatch = hatchImage(placeInk, colors.markPaper)
  if (map.hasImage(HATCH_IMAGE_ID)) map.removeImage(HATCH_IMAGE_ID)
  map.addImage(HATCH_IMAGE_ID, hatch.image, { pixelRatio: hatch.pixelRatio })
  const focus = focusRingImage(colors.markInk, colors.markPaper)
  if (map.hasImage(FOCUS_RING_IMAGE_ID)) map.removeImage(FOCUS_RING_IMAGE_ID)
  map.addImage(FOCUS_RING_IMAGE_ID, focus.image, { pixelRatio: focus.pixelRatio })
  const globeCapital = capitalGlobeMarkImage(settlementInk, colors.markPaper)
  if (map.hasImage(GLOBE_CAPITAL_MARK_IMAGE_ID)) map.removeImage(GLOBE_CAPITAL_MARK_IMAGE_ID)
  map.addImage(GLOBE_CAPITAL_MARK_IMAGE_ID, globeCapital.image, { pixelRatio: globeCapital.pixelRatio })
  const globeGreat = greatCityGlobeMarkImage(settlementInk, colors.markPaper)
  if (map.hasImage(GLOBE_GREAT_MARK_IMAGE_ID)) map.removeImage(GLOBE_GREAT_MARK_IMAGE_ID)
  map.addImage(GLOBE_GREAT_MARK_IMAGE_ID, globeGreat.image, { pixelRatio: globeGreat.pixelRatio })
}

function applyBasemapPaint(map: MapLibreMap, colors: WorldBasemapColors, engravedWaterAvailable = false) {
  const entries: readonly (readonly [string, string, unknown])[] = [
    ['background', 'background-color', colors.water],
    ...shorePaintEntries(colors),
    ...GRATICULE_LAYER_IDS.map((layerId) => [layerId, 'line-color', colors.graticule] as const),
    [LAND_FILL_LAYER_ID, 'fill-color', colors.land],
    [LAND_FILL_LAYER_ID, 'fill-opacity', colors.landOpacity],
    [LAND_STAND_IN_LAYER_ID, 'background-color', colors.land],
    [LAND_STAND_IN_LAYER_ID, 'background-opacity', colors.landOpacity],
    [BORDERS_TODAY_LAYER_ID, 'line-color', colors.boundary],
    [BORDERS_TODAY_LAYER_ID, 'line-opacity', colors.boundaryOpacity],
    ['physical-lakes-fill', 'fill-color', colors.lakeFill],
    ['physical-lakes-line', 'line-color', colors.lakeEdge],
    ['physical-rivers-casing', 'line-color', colors.riverLine],
    ['physical-rivers-casing', 'line-opacity', colors.riverOpacity * 0.72],
    ['physical-rivers', 'line-color', colors.lakeFill],
    ['physical-rivers', 'line-opacity', 0.92],
    ['marine-labels', 'text-color', colors.territoryLabel],
    ['marine-labels', 'text-halo-color', colors.territoryLabelHalo],
    ['marine-labels-point', 'text-color', colors.territoryLabel],
    ['marine-labels-point', 'text-halo-color', colors.territoryLabelHalo],
    ['lake-labels', 'text-color', colors.territoryLabel],
    ['lake-labels', 'text-halo-color', colors.territoryLabelHalo],
    ['river-labels', 'text-color', colors.riverLabel],
    ['river-labels', 'text-halo-color', colors.labelHalo],
    ['world-terrain-hillshade', 'hillshade-shadow-color', colors.hillshadeShadow],
    ['world-terrain-hillshade', 'hillshade-highlight-color', colors.hillshadeHighlight],
    ['world-terrain-hillshade', 'hillshade-accent-color', colors.hillshadeAccent],
    [MAP_ART_RASTER_LAYER_IDS.dem, 'hillshade-shadow-color', colors.hillshadeShadow],
    [MAP_ART_RASTER_LAYER_IDS.dem, 'hillshade-highlight-color', colors.hillshadeHighlight],
    [MAP_ART_RASTER_LAYER_IDS.dem, 'hillshade-accent-color', colors.hillshadeAccent],
    ['territory-labels', 'text-color', colors.territoryLabel],
    ['territory-labels', 'text-halo-color', colors.territoryLabelHalo],
    ['context-places-points', 'circle-color', colors.contextFill],
    ['context-places-points', 'circle-stroke-color', colors.contextRing],
    ['context-places-labels', 'text-color', colors.contextLabel],
    ['context-places-labels', 'text-halo-color', colors.labelHalo],
    ['corpus-highlight-ring', 'circle-stroke-color', colors.corpusAccent],
    ['corpus-highlight-ring', 'circle-color', colors.corpusAccentWash],
    ['corpus-highlight-core', 'circle-color', colors.corpusAccent],
    // The city and place marks take their inks with the layer blend (applyMarkColors).
    ['journey-line', 'line-color', colors.journeyLine],
    ['journey-line-return', 'line-color', colors.journeyLine],
    ['journey-arrows', 'icon-color', colors.journeyLine],
    ['journey-arrows-return', 'icon-color', colors.journeyLine],
    ['journey-marker-outlines', 'circle-stroke-color', colors.stopDiscFill],
    ['journey-marker-selection', 'circle-color', colors.stopDiscRing],
    ['journey-marker-selection', 'circle-stroke-color', colors.journeyLine],
    ['journey-markers', 'circle-color', colors.stopDiscFill],
    ['journey-markers', 'circle-stroke-color', colors.stopDiscRing],
    ['journey-marker-names', 'text-color', colors.journeyStopLabel],
    ['journey-marker-names', 'text-halo-color', colors.labelHalo],
    ['journey-marker-labels', 'text-color', colors.stopDiscNumber],
    ['journey-marker-badges', 'text-color', colors.stopDiscFill],
    ['journey-marker-badges', 'icon-color', colors.stopDiscRing],
    ['journey-marker-badges', 'icon-halo-color', colors.stopDiscFill],
    ['reign-baseline-casing', 'line-color', colors.markPaper],
    ['reign-baseline-outline', 'line-color', colors.markInk],
    ['reign-pins-ring', 'circle-color', colors.markPaper],
    ['reign-pins-ring', 'circle-stroke-color', ['case', ['==', ['get', 'kind'], 'capital'], colors.selectionHalo, colors.journeyLine]],
    ['reign-pins-dot', 'circle-color', ['case', ['==', ['get', 'kind'], 'capital'], colors.selectionHalo, colors.markInk]],
    ['reign-pins-labels', 'text-color', colors.markLabel],
    ['reign-pins-labels', 'text-halo-color', colors.markLabelHalo],
    ['selection-fill-tint', 'fill-color', colors.selectionSoft],
    ['selection-fill-halo', 'line-color', colors.selectionHalo],
    ...TILE_SELECTION_TARGETS.flatMap((target) => [
      [target.tintLayerId, 'fill-color', colors.selectionSoft] as const,
      [target.haloLayerId, 'line-color', colors.selectionHalo] as const,
    ]),
    ...colorEntries('selection-point-halo', selectionOuterRingPaint(colors)),
    ...colorEntries('selection-point-paper', selectionPaperRingPaint(colors)),
    ...colorEntries('selection-point-ring', selectionInkRingPaint(colors)),
    ...colorEntries('selection-point-label', settlementLabelPaint(colors)),
  ]
  for (const [layerId, property, value] of entries) {
    if (map.getLayer(layerId)) map.setPaintProperty(layerId, property, value as never)
  }
  // Engraved laid water lines work offline on every preset when enabled (independent of held
  // map-art packs), falling back cleanly to paper grain on Parchment or solid water otherwise.
  if (engravedWaterAvailable) {
    upsertEngravedWaterImage(map, WATER_PATTERN_IMAGE_IDS.region, colors, 'region')
    const waterPattern = WATER_PATTERN_IMAGE_IDS.region
    if (map.hasImage(waterPattern)) {
      map.setPaintProperty('background', 'background-pattern', waterPattern)
      // The painted sea wears the same water as the ground beneath it.
      map.setPaintProperty(SEA_FILL_LAYER_ID, 'fill-pattern', waterPattern)
    }
  } else if (colors.paperGrain) {
    upsertPaperGrainImage(map, 'paper-grain-water', colors.water, 13)
    const waterPattern = 'paper-grain-water'
    if (map.hasImage(waterPattern)) {
      map.setPaintProperty('background', 'background-pattern', waterPattern)
      map.setPaintProperty(SEA_FILL_LAYER_ID, 'fill-pattern', waterPattern)
    }
  } else {
    map.setPaintProperty('background', 'background-pattern', undefined as never)
    map.setPaintProperty(SEA_FILL_LAYER_ID, 'fill-pattern', undefined as never)
  }
  // Paper grain rides land layers only on presets that ask for it (Parchment); the stand-in
  // wears the land's own grain, so the hand-over shows no seam.
  if (colors.paperGrain) {
    upsertPaperGrainImage(map, 'paper-grain-land', colors.land, 7)
    const landPattern = map.hasImage('paper-grain-land') ? 'paper-grain-land' : undefined
    map.setPaintProperty(LAND_FILL_LAYER_ID, 'fill-pattern', landPattern as never)
    map.setPaintProperty(LAND_STAND_IN_LAYER_ID, 'background-pattern', landPattern as never)
  } else {
    map.setPaintProperty(LAND_FILL_LAYER_ID, 'fill-pattern', undefined as never)
    map.setPaintProperty(LAND_STAND_IN_LAYER_ID, 'background-pattern', undefined as never)
  }
  // The globe's surrounding atmosphere follows the ground: paper backdrop around the
  // parchment plate, hazy blue around daylight, deep space around midnight.
  map.setSky({
    'sky-color': colors.skyColor,
    'horizon-color': colors.horizonColor,
    'fog-color': colors.fogColor,
    'sky-horizon-blend': 0.55,
    'horizon-fog-blend': 0.7,
    'fog-ground-blend': 0.45,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4.5, 0.75, 6, 0],
  } as never)
}

function corpusSelectionFeatures(geometry: Geometry | null | undefined, id: string, sink: MapFeature[]) {
  if (!geometry) return
  if (geometry.kind === 'point' || geometry.kind === 'approximate') {
    const point = coordinatePair(geometry.coordinates)
    if (point) sink.push({ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: { id } })
  } else if (geometry.kind === 'path') {
    const path = (geometry.coordinates as readonly LonLat[])
      .map((point) => coordinatePair(point))
      .filter((point): point is MutableLonLat => point !== null)
    if (path.length >= 2) sink.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: path }, properties: { id } })
  } else if (geometry.kind === 'region') {
    const rings = (geometry.coordinates as readonly (readonly LonLat[])[])
      .map((ring) => ring.map((point) => coordinatePair(point)).filter((point): point is MutableLonLat => point !== null))
      .filter((ring) => ring.length >= 3)
    if (rings.length > 0) sink.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: rings }, properties: { id } })
  }
  for (const alternative of geometry.alternatives ?? []) corpusSelectionFeatures(alternative, id, sink)
}

function selectionCollection(
  selectedFeatureId: string | null,
  selectedFeatureGeometry: WorldFeature['geometry'] | null | undefined,
  scene: WorldScene | null,
  highlightPlace: AtlasPlace | null,
  selectedFeatureLabel: string | null = null,
): MapFeatureCollection {
  if (!selectedFeatureId) return emptyCollection()
  if (selectedFeatureGeometry) {
    // A point is named beside its ring (selection-point-label); a shape keeps its own labels.
    // A gazetteer place wears the same plain name it has on the map, and none when the source
    // names it nothing; any name is written in the letters the map can draw.
    const pointLabel = selectedFeatureGeometry.type === 'Point' && selectedFeatureLabel ? selectedFeatureLabel : null
    const name = pointLabel && selectedFeatureId.startsWith('pleiades:') ? gazetteerMapName(pointLabel).label : pointLabel && drawableMapLettering(pointLabel)
    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        id: selectedFeatureId,
        geometry: selectedFeatureGeometry as MapGeometry,
        properties: name ? { id: selectedFeatureId, name } : { id: selectedFeatureId },
      }],
    }
  }
  if (scene && selectionCanUseListingGeometry(selectedFeatureId)) {
    const layers = [scene.layers.landUse, scene.layers.territories, scene.layers.settlements, scene.layers.activity, scene.layers.landmarks, scene.layers.biomes, scene.layers.periodLandUse]
    for (const layer of layers) {
      for (const feature of layer.features) {
        if (feature.id !== selectedFeatureId && feature.properties.id !== selectedFeatureId) continue
        return {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', id: feature.id, geometry: feature.geometry, properties: { id: feature.properties.id } }],
        }
      }
    }
  }
  const features: MapFeature[] = []
  if (highlightPlace?.id === selectedFeatureId) corpusSelectionFeatures(highlightPlace.geometry, highlightPlace.id, features)
  return { type: 'FeatureCollection', features }
}

function setSourceData(map: MapLibreMap, sourceId: string, collection: MapFeatureCollection) {
  const source = map.getSource<GeoJSONSource>(sourceId)
  source?.setData(collection as unknown as Parameters<GeoJSONSource['setData']>[0])
}

// A feature passes the OHM year filter when its dated lifespan overlaps the selected year;
// undated edges are open, so a feature missing both dates is always shown rather than hidden.
function ohmYearFilter(year: number): FilterSpecification {
  return [
    'all',
    ['any', ['!', ['has', 'start_decdate']], ['<=', ['to-number', ['get', 'start_decdate']], year + 1]],
    ['any', ['!', ['has', 'end_decdate']], ['>=', ['to-number', ['get', 'end_decdate']], year]],
  ] as FilterSpecification
}

function ohmLayerFilter(layerId: string, year: number): FilterSpecification {
  const temporal = ohmYearFilter(year)
  if (layerId === 'ohm-border-labels') {
    return [
      'all',
      temporal,
      ['!', ['has', 'maritime']],
      ['!=', ['get', 'name'], 'Historical 3NM maritime boundary'],
      ['any', ['!', ['has', 'admin_level']], ['<=', ['to-number', ['get', 'admin_level']], 4]],
    ] as FilterSpecification
  }
  return temporal
}

type PickedMapInteraction = ResolvedMapInteraction<MapGeoJSONFeature>

export interface DirectPickOptions {
  /** Tight hit radius for journey discs/badges (defaults to `directHitRadius`). */
  journeyHitRadius?: number
  /** Whether `journey-marker-names` labels participate in picking (false for pointer hover/click). */
  includeJourneyNames?: boolean
}

export function partitionDirectInteractionLayers(
  directLayers: readonly string[],
  includeJourneyNames: boolean,
): { journeyLayers: string[]; otherDirectLayers: string[] } {
  const journeyLayers: string[] = []
  const otherDirectLayers: string[] = []
  for (const layerId of directLayers) {
    if (PREVIEW_LAYER_IDS.includes(layerId)) {
      journeyLayers.push(layerId)
    } else if (layerId === JOURNEY_NAME_LAYER_ID) {
      if (includeJourneyNames) journeyLayers.push(layerId)
    } else {
      otherDirectLayers.push(layerId)
    }
  }
  return { journeyLayers, otherDirectLayers }
}

function pickRenderedInteraction(
  map: MapLibreMap,
  point: { x: number; y: number },
  directHitRadius: number,
  lens: MapLens,
  layerVisibility: Readonly<Partial<Record<WorldLayerId, boolean>>> = {},
  layerOpacity: Readonly<Record<string, number>> = {},
  options?: DirectPickOptions,
): PickedMapInteraction | null {
  const directLayers = directInteractionLayerIds(lens, layerVisibility, layerOpacity)
    .filter((layerId) => map.getLayer(layerId) !== undefined)
  const groundLayers = groundInteractionLayerIds(lens, layerVisibility, layerOpacity)
    .filter((layerId) => map.getLayer(layerId) !== undefined)
  const { journeyLayers, otherDirectLayers } = partitionDirectInteractionLayers(
    directLayers,
    options?.includeJourneyNames ?? false,
  )
  const journeyRadius = options?.journeyHitRadius ?? directHitRadius
  const rawJourneyFeatures = journeyLayers.length === 0 ? [] : map.queryRenderedFeatures(
    journeyRadius <= 0
      ? [point.x, point.y]
      : [
          [point.x - journeyRadius, point.y - journeyRadius],
          [point.x + journeyRadius, point.y + journeyRadius],
        ],
    { layers: journeyLayers },
  )
  // When two journey discs sit close enough that both touch the tight pick box, prefer
  // whichever disc's projected centre is closest to the pointer.
  const journeyFeatures = rawJourneyFeatures.length <= 1 ? rawJourneyFeatures : [...rawJourneyFeatures].sort((a, b) => {
    const dist = (feature: MapGeoJSONFeature) => {
      if (feature.geometry.type !== 'Point') return Infinity
      const coords = feature.geometry.coordinates
      const projected = map.project([coords[0], coords[1]])
      return Math.hypot(projected.x - point.x, projected.y - point.y)
    }
    return dist(a) - dist(b)
  })
  const otherDirectFeatures = otherDirectLayers.length === 0 ? [] : map.queryRenderedFeatures([
    [point.x - directHitRadius, point.y - directHitRadius],
    [point.x + directHitRadius, point.y + directHitRadius],
  ], { layers: otherDirectLayers })
  const directFeatures = [...journeyFeatures, ...otherDirectFeatures]
  // Broad fills are exact-point targets. Widening their hit area can select a
  // smaller neighbouring realm that does not contain the activated coordinate. Where the
  // painted sea covers the point, the fills beneath it are not on screen, so the sea a realm
  // outline overhangs never selects that realm.
  const seaAtPoint = map.getLayer(SEA_FILL_LAYER_ID) !== undefined
    && map.getLayoutProperty(SEA_FILL_LAYER_ID, 'visibility') === 'visible'
    && map.queryRenderedFeatures([point.x, point.y], { layers: [SEA_FILL_LAYER_ID] }).length > 0
  const groundFeatures = groundLayers.length === 0 || seaAtPoint
    ? []
    : map.queryRenderedFeatures([point.x, point.y], { layers: [...groundLayers] })
  const features = [...directFeatures, ...groundFeatures]
  return resolveMapInteraction(features.map((feature) => ({
    layerId: feature.layer.id,
    featureId: feature.id,
    properties: (feature.properties ?? {}) as Record<string, unknown>,
    value: feature,
  })), lens, layerVisibility, layerOpacity)
}

// The places shown only with "Include undated places": no date at all, or no beginning.
const UNDATED_PLACE_STATUSES: readonly string[] = ['No date is available', 'No start date']

// How far from a mark the pointer may be and still hover or choose it, in pixels: small marks
// are chosen without pixel hunting, and open ground beyond stays the realm's or landscape's.
const MARK_HIT_RADIUS = 10

// The second line of a mark's hover card, or null for marks that name nothing more.
function directMarkHoverKind(layerId: string, properties: Record<string, unknown>): string | null {
  if (layerId === 'context-places-points') return 'Named in your books'
  if (properties.kind === 'activity') {
    const count = typeof properties.count === 'number' ? properties.count : Number(properties.count)
    const from = typeof properties.startYear === 'number' ? properties.startYear : null
    const to = typeof properties.endYear === 'number' ? properties.endYear : null
    const finds = Number.isFinite(count) ? `${count.toLocaleString('en-US')} dated ${count === 1 ? 'find' : 'finds'}` : 'Dated finds'
    return from !== null && to !== null ? `${finds} · ${formatHistoricalYear(from)} – ${formatHistoricalYear(to)}` : finds
  }
  if (properties.kind === 'place') {
    const description = typeof properties.description === 'string' ? properties.description : typeof properties.detail === 'string' ? properties.detail : ''
    return description.trim() || 'Place'
  }
  return null
}

// The journey leg under the pointer, for its hover card: the places it joins and how often
// it is travelled (journey-map.ts). Discs and other marks under the pointer answer first.
function journeyLegHover(map: MapLibreMap, point: { x: number; y: number }): { key: string; name: string; kind: string } | null {
  const layers = ['journey-line', 'journey-line-return'].filter((id) => map.getLayer(id) !== undefined)
  if (layers.length === 0) return null
  const [feature] = map.queryRenderedFeatures([[point.x - 4, point.y - 4], [point.x + 4, point.y + 4]], { layers })
  const properties = (feature?.properties ?? {}) as Record<string, unknown>
  if (typeof properties.name !== 'string' || typeof properties.tripsLabel !== 'string') return null
  return { key: `leg:${String(properties.leg)}`, name: properties.name, kind: properties.tripsLabel }
}

interface SelectionCallbacks {
  onSelectFeature: WorldMapProperties['onSelectFeature']
  onSelectJourneyStop: WorldMapProperties['onSelectJourneyStop']
  onSelectContextPlace: WorldMapProperties['onSelectContextPlace']
  onInspectLiveFeature: WorldMapProperties['onInspectLiveFeature']
  onResolveBiomeAt: WorldMapProperties['onResolveBiomeAt']
}

// Narrows MapLibre's loosely typed tile properties to the primitives OhmFeature carries.
function ohmProperties(raw: Record<string, unknown>): Record<string, string | number | boolean> {
  const properties: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') properties[key] = value
  }
  return properties
}

function deliverSelection(feature: MapGeoJSONFeature | null, callbacks: SelectionCallbacks, context: WorldMapSelectionContext | null = null) {
  if (!feature) {
    callbacks.onSelectFeature(null, null)
    return
  }
  const properties = (feature.properties ?? {}) as Record<string, unknown>
  // A journey disc (or its "+n" badge) selects the stop it shows: the selected one when it
  // holds it, else its first.
  if (PREVIEW_LAYER_IDS.includes(feature.layer.id) && typeof properties.firstStop === 'number') {
    callbacks.onSelectJourneyStop?.(properties.firstStop)
    return
  }
  // A dimmed context marker inspects the full installed place record through the parent's
  // existing place-inspection path (resolved by its own installed address, never a copy).
  if (feature.layer.id === 'context-places-points' && typeof properties.contextPlaceId === 'string') {
    callbacks.onSelectContextPlace?.(properties.contextPlaceId)
    return
  }
  // A live-tile feature has no world-feature id; identify it as what it is instead of
  // clearing whatever the reader had selected. With no identify handler wired it is simply
  // left alone.
  if (feature.layer.id === 'ohm-places' || feature.layer.id === 'ohm-place-labels' || feature.layer.id === 'ohm-border-labels') {
    callbacks.onInspectLiveFeature?.({
      layer: feature.sourceLayer ?? (feature.layer.id === 'ohm-border-labels' ? 'land_ohm_centroids' : 'populated_places'),
      geometryType: 1,
      properties: ohmProperties(properties),
      rings: [],
    })
    return
  }
  callbacks.onSelectFeature(typeof properties.id === 'string' ? properties.id : null, properties, context)
}

function mapSelectionContext(
  picked: PickedMapInteraction,
  longitude: number,
  latitude: number,
): WorldMapSelectionContext {
  return {
    longitude,
    latitude,
    family: picked.family,
    alsoHere: picked.alsoHere.flatMap((entry) => {
      const properties = { ...entry.properties }
      const id = properties.id
      return typeof id === 'string' && id !== '' ? [{ id, properties }] : []
    }),
  }
}

// The world scene layers whose click selection shows the at-cursor feature card. Passage-backed
// corpus markers keep their own passage preview instead; live OHM features keep the inspector.
const FEATURE_CARD_LAYER_IDS: readonly string[] = [
  'settlements-globe-marks', 'settlements-points', 'settlements-capital-dots', 'settlements-labels', 'settlements-marks',
  'landmarks-points', 'landmarks-points-minor', 'gazetteer-points', 'gazetteer-area-labels', 'gazetteer-areas-fill',
  'activity-points', 'activity-points-in-realms', 'territories-fill', 'landuse-fill',
  'biomes-fill', 'periodlanduse-fill',
  'marine-labels', 'marine-labels-point', 'lake-labels', 'river-labels',
]

// The instant one-liner beneath the card's name, drawn from the clicked feature's own scene
// properties — real installed data that is already on the client, never a placeholder.
function featureCardHint(properties: Record<string, unknown>): string | null {
  const kind = typeof properties.kind === 'string' ? properties.kind : null
  if (kind === 'settlement') {
    const capital = properties.isCapital === true || properties.isCapital === 1 || properties.isCapital === 'true'
      || properties.capital === true || properties.capital === 1 || properties.capital === 'true'
    const capitalOf = typeof properties.capitalOf === 'string' && properties.capitalOf !== '' ? properties.capitalOf : null
    const population = typeof properties.population === 'number' && Number.isFinite(properties.population)
      ? Math.round(properties.population).toLocaleString('en-US')
      : null
    const populationYear = typeof properties.populationYear === 'number' && Number.isFinite(properties.populationYear)
      ? properties.populationYear
      : null
    const parts = [
      capital ? (capitalOf ? `Capital of ${capitalOf}` : 'Capital in this year') : null,
      population ? `Published observation: ${population}${populationYear === null ? '' : ` in ${formatHistoricalYear(populationYear)}`}` : null,
    ].filter(Boolean)
    return parts.join(' · ') || 'Settlement in this year'
  }
  if (kind === 'territory') {
    const type = typeof properties.territoryType === 'string' ? properties.territoryType : null
    const span = typeof properties.spanLabel === 'string' ? properties.spanLabel : null
    const parts = [type, span].filter(Boolean)
    return parts.length > 0 ? parts.join(' · ') : null
  }
  if (kind === 'activity') {
    const count = typeof properties.count === 'number' && Number.isFinite(properties.count) ? properties.count : null
    const material = typeof properties.material === 'string' && properties.material ? properties.material : null
    if (count === null) return material
    const traces = `${count.toLocaleString('en-US')} dated ${count === 1 ? 'trace' : 'traces'} of past lives near here`
    return material ? `${traces} · ${material}` : traces
  }
  if (kind === 'water-name' || kind === 'river-name') return 'Modern name · All times'
  if (kind === 'biome') {
    const biome = typeof properties.biome === 'string' ? properties.biome : null
    const realm = typeof properties.realm === 'string' ? properties.realm : null
    const parts = [biome, realm, 'All times'].filter(Boolean)
    return parts.join(' · ')
  }
  if (kind === 'periodlanduse' || properties.class === 'cropland' || properties.class === 'pasture' || properties.class === 'rangeland' || properties.class === 'builtup') {
    const period = typeof properties.periodLabel === 'string' ? properties.periodLabel : 'Nearest snapshot'
    return period
  }
  const description = typeof properties.description === 'string' ? properties.description.trim() : ''
  return description || null
}

interface PreviewData {
  journey: JourneyMapData | null
  journeyPreview: WorldMapProperties['journeyPreview']
}

// Resolves a picked journey disc to its passage preview, or null when its stop has no
// passage to preview (honest: nothing is shown rather than an invented line). A disc holding
// several stops is titled by its place and lists every stop it holds; a disc of a selected
// passage that names several places is titled by its place and lists the passage's places.
function previewTargetForFeature(feature: MapGeoJSONFeature, data: PreviewData): PassagePreviewTarget | null {
  const properties = (feature.properties ?? {}) as Record<string, unknown>
  if (!PREVIEW_LAYER_IDS.includes(feature.layer.id) || typeof properties.firstStop !== 'number') return null
  const coordinates = feature.geometry.type === 'Point' ? feature.geometry.coordinates : null
  if (!coordinates) return null
  return journeyPreviewTarget(properties, [coordinates[0], coordinates[1]], properties.firstStop, data)
}

// The preview of `stop` on the disc with these properties.
function journeyPreviewTarget(
  properties: Record<string, unknown>,
  coordinates: readonly [number, number],
  stop: number,
  data: PreviewData,
): PassagePreviewTarget | null {
  const preview = data.journeyPreview?.(stop) ?? null
  if (!preview) return null
  const shared = typeof properties.count === 'number' && properties.count > 1
  const name = typeof properties.name === 'string' ? properties.name : null
  const placeName = typeof properties.placeName === 'string' ? properties.placeName : null
  const stopsLabel = typeof properties.stopsLabel === 'string' ? properties.stopsLabel : null
  const placeLabel = preview.placeLabel ?? placeName ?? (shared ? null : preview.title)
  const { title, subtitle } = resolveJourneyPreviewHeading({
    previewTitle: preview.title,
    previewSubtitle: preview.subtitle ?? null,
    stopPlaceLabel: preview.placeLabel ?? null,
    discName: name,
    discPlaceName: placeName,
    shared,
    stopsLabel,
  })
  return {
    key: `journey:${stop}`,
    title,
    subtitle,
    corpusId: preview.corpusId,
    editionId: preview.editionId,
    address: preview.address,
    displayAddress: preview.displayAddress,
    point: [coordinates[0], coordinates[1]],
    ...(preview.subjectEntityKey ? { subjectEntityKey: preview.subjectEntityKey } : {}),
    ...(preview.subjectLabel ? { subjectLabel: preview.subjectLabel } : {}),
    ...(preview.placeEntityKey ? { placeEntityKey: preview.placeEntityKey } : {}),
    ...(placeLabel ? { placeLabel } : {}),
    ...(preview.excerpt ? { excerpt: preview.excerpt } : {}),
  }
}

// True while a disc holding the popup's stop still exists in the journey that produced it, so
// a cleared journey never leaves a stale preview floating over the map.
function previewTargetStillExists(target: PassagePreviewTarget, data: PreviewData): boolean {
  if (!target.key.startsWith('journey:')) return false
  const stop = `,${target.key.slice('journey:'.length)},`
  return (data.journey?.markers.features ?? []).some((holder) => String(holder.properties.stops).includes(stop))
}

// The popup's preview as the current zoom's grouping draws it: once the camera has moved to a
// zoom that groups places differently, the disc holding the popup's stop (the nearest one, for
// a passage naming several places) may name other places, list other stops, or sit elsewhere.
// The same target comes back when nothing it shows has changed.
function regroupedPreviewTarget(target: PassagePreviewTarget, tier: JourneyMapTier | null, data: PreviewData): PassagePreviewTarget {
  if (!tier || !target.key.startsWith('journey:')) return target
  const stop = Number(target.key.slice('journey:'.length))
  const holds = (feature: JourneyMapFeature<JourneyPointGeometry>) => String(feature.properties.stops).includes(`,${stop},`)
  const distance = (feature: JourneyMapFeature<JourneyPointGeometry>) => Math.hypot(
    feature.geometry.coordinates[0] - target.point[0],
    feature.geometry.coordinates[1] - target.point[1],
  )
  const holder = tier.markers.features.filter(holds).reduce<JourneyMapFeature<JourneyPointGeometry> | null>(
    (best, feature) => (best === null || distance(feature) < distance(best) ? feature : best),
    null,
  )
  if (!holder) return target
  const next = journeyPreviewTarget(holder.properties, holder.geometry.coordinates, stop, data)
  if (!next) return target
  const unchanged = next.title === target.title
    && next.subtitle === target.subtitle
    && next.point[0] === target.point[0]
    && next.point[1] === target.point[1]
    && next.subjectEntityKey === target.subjectEntityKey
    && next.subjectLabel === target.subjectLabel
    && next.placeEntityKey === target.placeEntityKey
    && next.placeLabel === target.placeLabel
    && next.excerpt === target.excerpt
  return unchanged ? target : next
}

export interface PopupAnchorState {
  x: number
  y: number
  mapWidth: number
  mapHeight: number
  cover: PreviewCover | null
  avoidPoints: readonly PreviewPoint[]
}

export interface PopupPlacedStyle {
  style: CSSProperties
  maxHeight: number | null
  side: PreviewSide
  ready: boolean
}

// Where the passage preview is drawn for its disc at `anchor`: on the clearest side with room
// for all of it (avoiding sibling markers when room allows), or cut to the room there, inside
// the open part of the map (preview-placement.ts). Until it has been measured (the first layout,
// before paint), and while its disc is off the map or under the details card or there is no
// room beside it, it is laid out hidden at the anchor.
function popupPlacement(anchor: PopupAnchorState, size: PreviewSize | null): PopupPlacedStyle {
  const placed = size
    ? previewPlacement(
        anchor,
        size,
        { width: anchor.mapWidth, height: anchor.mapHeight },
        anchor.cover,
        anchor.avoidPoints.length > 0 ? { avoidPoints: anchor.avoidPoints } : null,
      )
    : null
  if (!placed || !size) {
    return {
      style: { transform: `translate(${Math.round(anchor.x)}px, ${Math.round(anchor.y)}px)`, visibility: 'hidden' },
      maxHeight: null,
      side: 'above',
      ready: false,
    }
  }
  // Held by its edge nearest the disc, so text arriving after it was measured grows it away
  // from the disc rather than over it.
  const height = placed.maxHeight ?? size.height
  const style: CSSProperties = placed.side === 'above'
    ? { transform: `translate(${Math.round(placed.left)}px, ${Math.round(placed.top + height)}px) translateY(-100%)` }
    : placed.side === 'left'
      ? { transform: `translate(${Math.round(placed.left + size.width)}px, ${Math.round(placed.top)}px) translateX(-100%)` }
      : { transform: `translate(${Math.round(placed.left)}px, ${Math.round(placed.top)}px)` }
  return { style, maxHeight: placed.maxHeight === null ? null : Math.floor(placed.maxHeight), side: placed.side, ready: true }
}

// Snappy Apple-like enter/exit motion style anchored toward the disc edge so popups bloom
// smoothly from their marker on hover/pin and recede crisply on leave/dismiss.
export function previewMotionStyle(
  side: PreviewSide,
  phase: 'entering' | 'open' | 'exiting',
  reducedMotion: boolean,
): CSSProperties {
  const transformOrigin = side === 'above'
    ? '50% 100%'
    : side === 'below'
      ? '50% 0%'
      : side === 'right'
        ? '0% 50%'
        : '100% 50%'

  if (reducedMotion) {
    return {
      transformOrigin,
      opacity: phase === 'exiting' ? 0 : 1,
      transform: 'none',
      transition: 'none',
    }
  }

  const shift = phase === 'exiting' ? 3 : 4
  const hiddenTransform = side === 'above'
    ? `translate3d(0, ${shift}px, 0) scale(0.96)`
    : side === 'below'
      ? `translate3d(0, -${shift}px, 0) scale(0.96)`
      : side === 'right'
        ? `translate3d(-${shift}px, 0, 0) scale(0.96)`
        : `translate3d(${shift}px, 0, 0) scale(0.96)`

  if (phase === 'open') {
    return {
      transformOrigin,
      opacity: 1,
      transform: 'translate3d(0, 0, 0) scale(1)',
      transition: `opacity ${PREVIEW_ENTER_MS}ms cubic-bezier(0.2, 0.9, 0.3, 1), transform ${PREVIEW_ENTER_MS}ms cubic-bezier(0.2, 0.9, 0.3, 1)`,
      willChange: 'opacity, transform',
    }
  }

  if (phase === 'exiting') {
    return {
      transformOrigin,
      opacity: 0,
      transform: hiddenTransform,
      transition: `opacity ${PREVIEW_EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1), transform ${PREVIEW_EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1)`,
      willChange: 'opacity, transform',
    }
  }

  return {
    transformOrigin,
    opacity: 0,
    transform: hiddenTransform,
    transition: 'none',
    willChange: 'opacity, transform',
  }
}

// The stop a preview belongs to ("journey:12"), or null for any other preview.
function previewStop(target: PassagePreviewTarget): number | null {
  return target.key.startsWith('journey:') ? Number(target.key.slice('journey:'.length)) : null
}

// The selected stop's preview, on the disc that shows it at this zoom; for a passage naming
// several places, on the disc nearest the middle of them, where the camera frames the stop.
// Null when the stop has no passage to preview.
function selectedStopPreviewTarget(stop: number, tier: JourneyMapTier | null, data: PreviewData): PassagePreviewTarget | null {
  const holders = (tier?.markers.features ?? []).filter((feature) => feature.properties.selected === true && String(feature.properties.stops).includes(`,${stop},`))
  if (holders.length === 0) return null
  const middle = [0, 1].map((axis) => holders.reduce((sum, feature) => sum + feature.geometry.coordinates[axis], 0) / holders.length)
  const offset = (feature: JourneyMapFeature<JourneyPointGeometry>) => Math.hypot(feature.geometry.coordinates[0] - middle[0], feature.geometry.coordinates[1] - middle[1])
  const holder = holders.reduce((best, feature) => (offset(feature) < offset(best) ? feature : best))
  return journeyPreviewTarget(holder.properties, holder.geometry.coordinates, stop, data)
}

// Where the small hover card goes: below and right of the pointer, or turned to the other side
// near the map's right or bottom edge so all of it stays on screen (its widest is 16rem).
function hoverCardTransform(point: { x: number; y: number }, container: HTMLElement | null): string {
  const flipX = container !== null && point.x > container.clientWidth - 280
  const flipY = container !== null && point.y > container.clientHeight - 96
  const x = flipX ? `calc(${Math.round(point.x - 12)}px - 100%)` : `${Math.round(point.x + 12)}px`
  const y = flipY ? `calc(${Math.round(point.y - 12)}px - 100%)` : `${Math.round(point.y + 12)}px`
  return `translate(${x}, ${y})`
}

// Zooms one step in or out keeping `centre` (map pixels) still, so whatever sits in the middle
// of the open part of the map stays there; the canvas middle without one.
function zoomMapBy(map: MapLibreMap, delta: number, centre: { x: number; y: number } | null, duration: number) {
  const zoom = clampValue(map.getZoom() + delta, map.getMinZoom(), map.getMaxZoom())
  map.zoomTo(zoom, centre ? { duration, around: map.unproject([centre.x, centre.y]) } : { duration })
}

// Moves the camera to a placement from frame-camera.ts: at once when arriving or when motion
// is reduced, otherwise as one flight.
function moveCamera(map: MapLibreMap, camera: FrameCamera, duration: number) {
  if (duration > 0) map.flyTo({ center: camera.center, zoom: camera.zoom, bearing: 0, duration, essential: true })
  else map.jumpTo({ center: camera.center, zoom: camera.zoom, bearing: 0 })
}

function frameViewport(map: MapLibreMap, padding: WorldMapPadding): FrameViewport | null {
  const canvas = map.getCanvas()
  if (canvas.clientWidth <= 0 || canvas.clientHeight <= 0) return null
  return { width: canvas.clientWidth, height: canvas.clientHeight, padding }
}

// Centres `bounds` in the open part of the map at a useful zoom (focusCamera).
function focusBounds(
  map: MapLibreMap,
  request: Extract<WorldMapCameraRequest, { kind: 'focus' }>,
  duration: number,
) {
  const viewport = frameViewport(map, request.padding)
  if (!viewport) return
  moveCamera(map, focusCamera(request.bounds, viewport, { zoom: request.zoom, currentZoom: map.getZoom(), exact: request.arrival || request.exactZoom }), duration)
}

// Puts `bounds` into the open part of the map (the canvas minus `padding`). When the box
// already fits there at the current zoom and is at least partly on screen, the map pans only
// as far as needed to clear the controls; otherwise it fits the box, never deeper than
// `maxZoom`. With `keepZoom` it only ever pans.
function frameBounds(
  map: MapLibreMap,
  request: Extract<WorldMapCameraRequest, { kind: 'frame' }>,
  duration: number,
) {
  const canvas = map.getCanvas()
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width <= 0 || height <= 0) return
  const padding = request.padding
  const [west, south, east, north] = request.bounds
  const corners = [map.project([west, south]), map.project([east, north]), map.project([west, north]), map.project([east, south])]
  const left = Math.min(...corners.map((corner) => corner.x))
  const right = Math.max(...corners.map((corner) => corner.x))
  const top = Math.min(...corners.map((corner) => corner.y))
  const bottom = Math.max(...corners.map((corner) => corner.y))
  const openLeft = padding.left
  const openRight = width - padding.right
  const openTop = padding.top
  const openBottom = height - padding.bottom
  const fits = right - left <= openRight - openLeft && bottom - top <= openBottom - openTop
  const onScreen = right > 0 && left < width && bottom > 0 && top < height
  if (request.keepZoom || (!request.arrival && fits && onScreen)) {
    // A place a click picked out from under the card (or the controls) comes to the middle of
    // the open map, so neither it nor the card at the click is left at the card's edge.
    const hidden = left < openLeft || right > openRight || top < openTop || bottom > openBottom
    if (request.keepZoom && hidden && right - left < 1 && bottom - top < 1) {
      // Placed by the same sums as every frame (a pan by pixels drifts on the globe).
      const camera = centreCamera(request.bounds, { width, height, padding }, map.getZoom())
      if (duration > 0) map.easeTo({ center: camera.center, zoom: camera.zoom, duration, essential: true })
      else map.jumpTo({ center: camera.center, zoom: camera.zoom })
      return
    }
    const dx = left < openLeft ? left - openLeft : right > openRight ? Math.min(right - openRight, left - openLeft) : 0
    const dy = top < openTop ? top - openTop : bottom > openBottom ? Math.min(bottom - openBottom, top - openTop) : 0
    if (dx !== 0 || dy !== 0) map.panBy([dx, dy], { duration })
    return
  }
  moveCamera(map, fitCamera(request.bounds, { width, height, padding }, { maxZoom: request.maxZoom }), duration)
}

// The live layer's drawn features in view, deduplicated (one place can sit in several tiles):
// the structured equivalent the List shows as "Live historical detail".
function visibleLiveFeatures(map: MapLibreMap): OhmFeature[] {
  const layers = OHM_LAYER_IDS.filter((layerId) => map.getLayer(layerId) !== undefined)
  if (layers.length === 0) return []
  const seen = new Set<string>()
  const features: OhmFeature[] = []
  for (const feature of map.queryRenderedFeatures({ layers })) {
    const properties = ohmProperties((feature.properties ?? {}) as Record<string, unknown>)
    const layer = feature.sourceLayer ?? feature.layer.id
    const key = `${layer}|${properties.osm_id ?? feature.id ?? ''}|${properties.name ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    const geometryType = feature.geometry.type === 'Point' || feature.geometry.type === 'MultiPoint'
      ? 1
      : feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString' ? 2 : 3
    features.push({ layer, geometryType, properties, rings: [] })
  }
  return features
}

function roundCamera(value: number): number {
  return Math.round(value * 1e5) / 1e5
}

function clampValue(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function WorldMap(properties: WorldMapProperties) {
  if (properties.customSurface) {
    return <CustomSurfaceMap {...properties} customSurface={properties.customSurface} />
  }
  return <EarthWorldMap {...properties} />
}

function EarthWorldMap({
  atlasCraft: atlasCraftInput = DEFAULT_ATLAS_CRAFT_SETTINGS,
  basemap,
  cameraRequest = null,
  onMapArtMeta,
  mapArtParts = NO_MAP_ART_PARTS,
  mapDecorations = null,
  onMapDecorationsDrawn,
  onPhysicalCredit,
  className,
  contextPlaces,
  environmentLayers,
  foundation,
  highlightPlace,
  initialCamera,
  journey = null,
  journeyPreview,
  suppressPreviewPopup = false,
  layerOpacity,
  layerVisibility,
  mapCover,
  mapLens,
  featureDetailState,
  includeUndatedPlaces = false,
  layerBlends,
  traceColor = null,
  modernBordersVisible = true,
  ohm,
  onCameraRequestApplied,
  onControls,
  onInspectLiveFeature,
  onCameraFrame,
  onMapSourceError,
  onMapLensChange,
  onOpenFeatureDetails,
  onOpenReading,
  onSelectContextPlace,
  onSelectReignPin,
  onResolveBiomeAt,
  onSelectFeature,
  onSelectJourneyStop,
  onViewportChange,
  onVisibleLiveFeatures,
  onDrawnMarks,
  passive = false,
  prefetchYears,
  reignBaselineGeoJson = null,
  reignPins,
  reducedMotion,
  zoomCentre,
  scene,
  selectedFeatureId,
  secondarySelectedFeatureIds,
  selectedFeatureGeometry,
  selectedFeatureLabel = null,
  syncCamera,
  terrain,
  onlineMapTilesAllowed = true,
  terrainExaggeration,
  year,
  grain = 'year',
  offsetMs = 0,
}: WorldMapProperties) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const styleReadyRef = useRef(false)
  const loadedRef = useRef(false)
  const [loaded, setLoaded] = useState(false)
  // The style is in place (layers can change) — well before `loaded`, which waits until every
  // first tile has arrived. The painted sea turns on from here, with the realm fills.
  const [styleReady, setStyleReady] = useState(false)
  const [mapArtMeta, setMapArtMeta] = useState<WorldMapArtMeta | null>(null)
  const atlasCraft = useMemo(() => normalizeAtlasCraftSettings(atlasCraftInput), [atlasCraftInput])
  const engravedWaterOn = atlasCraft.waterLines && foundation === null
  const coastalRipplesOn = atlasCraft.coastalRipples && foundation === null
  const graticuleOn = atlasCraft.graticule && foundation === null
  const decalsOn = atlasCraft.decals && foundation === null
  const engravedWaterOnRef = useRef(engravedWaterOn)
  engravedWaterOnRef.current = engravedWaterOn
  const initialCraftRef = useRef({ graticule: graticuleOn, coastalRipples: coastalRipplesOn })

  // The installed ground's versioned sea tiles; null until the sea answer arrives (and when
  // the ground is not installed), which keeps the painted sea hidden.
  const [seaTileTemplate, setSeaTileTemplate] = useState<string | null>(null)
  // Whether /api/atlas/world/sea (or /physical) serves the 5-layer exact-parity MVT pipeline
  // (sea, land, coastline, lakes, lakes-line).
  const [physicalMvtLayers, setPhysicalMvtLayers] = useState(false)
  const physicalMvtLayersRef = useRef(physicalMvtLayers)
  physicalMvtLayersRef.current = physicalMvtLayers
  const physicalMvtActive = seaTileTemplate !== null && physicalMvtLayers
  // Whether this map's painted sea has its first tiles in, and whether its installed land has
  // arrived and drawn: until then the land's stand-in carries the ground (landStandInVisible).
  const [seaTilesLoaded, setSeaTilesLoaded] = useState(false)
  const [physicalLandLoaded, setPhysicalLandLoaded] = useState(false)
  // Whether the sea answer has come back at all (seaTileTemplate stays null when the ground is
  // not installed), and whether this map has waited long enough for its ground (GROUND_WAIT_MS).
  const [seaAnswered, setSeaAnswered] = useState(false)
  const [groundWaitOver, setGroundWaitOver] = useState(false)
  const keysNoteId = useId()
  const hoveredSettlementId = useRef<string | number | null>(null)
  // The selected point whose name the selection writes, while its own name steps aside.
  const namedSelectionKeyRef = useRef<string | null>(null)
  // While the map has keyboard focus, the place Enter would open (at the map's middle) wears a
  // dashed focus ring.
  const keyboardFocusedRef = useRef(false)
  // Where the focus ring was last drawn ('' for nowhere), so a settle that finds the same place
  // leaves the map alone: redrawing the ring would make the map settle again, without end.
  const keyboardFocusKeyRef = useRef('')
  const updateKeyboardFocusRef = useRef<() => void>(() => {})
  updateKeyboardFocusRef.current = () => {
    const map = mapRef.current
    if (!map || !map.getSource('map-keyboard-focus')) return
    let point: [number, number] | null = null
    if (keyboardFocusedRef.current) {
      const canvas = map.getCanvas()
      const picked = pickRenderedInteraction(
        map,
        { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 },
        6,
        pickLayersRef.current.mapLens,
        pickLayersRef.current.layerVisibility,
        pickLayersRef.current.layerOpacity,
        { journeyHitRadius: 6, includeJourneyNames: false },
      )
      const feature = picked && !picked.resolveAtPoint ? picked.primary.value : null
      point = feature && FEATURE_CARD_LAYER_IDS.includes(feature.layer.id) && feature.geometry.type === 'Point'
        ? coordinatePair(feature.geometry.coordinates)
        : null
    }
    const key = point ? point.join(',') : ''
    if (key === keyboardFocusKeyRef.current) return
    keyboardFocusKeyRef.current = key
    setSourceData(map, 'map-keyboard-focus', point
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }] }
      : emptyCollection())
  }

  // Latest-callback refs so the map's once-registered handlers never call a stale closure.
  const callbacksRef = useRef({ onControls, onDrawnMarks, onInspectLiveFeature, onMapLensChange, onMapSourceError, onResolveBiomeAt, onSelectContextPlace, onSelectFeature, onSelectJourneyStop, onSelectReignPin, onViewportChange, onVisibleLiveFeatures })
  callbacksRef.current = { onControls, onDrawnMarks, onInspectLiveFeature, onMapLensChange, onMapSourceError, onResolveBiomeAt, onSelectContextPlace, onSelectFeature, onSelectJourneyStop, onSelectReignPin, onViewportChange, onVisibleLiveFeatures }
  const reignPinsRef = useRef<readonly ReignMapPin[]>(reignPins ?? [])
  reignPinsRef.current = reignPins ?? []
  const pickLayersRef = useRef({ layerVisibility, layerOpacity, mapLens })
  pickLayersRef.current = { layerVisibility, layerOpacity, mapLens }
  const initialCameraRef = useRef(initialCamera)
  const yearRef = useRef(year)
  yearRef.current = year
  // Tracks the exact (year, grain, offsetMs) currently applied to the 6 year-aware vector
  // sources, seeded from buildBaseStyle on mount so initial mount skips redundant setTiles().
  const appliedYearTimeRef = useRef<YearVectorTimeSpec | null>(null)
  const suppressPreviewPopupRef = useRef(suppressPreviewPopup)
  suppressPreviewPopupRef.current = suppressPreviewPopup
  const appliedOhmTemplate = useRef<string | null>(null)
  const appliedFoundationId = useRef<string | null>(null)
  const appliedTerrainId = useRef<string | null>(null)
  const terrain3dActive = useRef(false)
  const appliedTerrainExaggeration = useRef<number | null>(null)
  const terrainSyncFrame = useRef<number | null>(null)
  const terrainWaitsForTiles = useRef(false)
  // Vector `sea-fill`, `coastline`, and engraved coastal ripples stay crisp and opaque above
  // `territories-fill`, `territories-outline`, and `selection-fill-tint` / `selection-halo` at
  // ALL zooms (z0..z18), whether on 10m or 50m installs, online or offline. Terrain hillshade
  // continues rendering shaded relief on land beneath `sea-fill`, without any DEM water mask
  // ever unmasking coarse historical overlays across fjords or bays.

  const desiredTerrainRef = useRef(terrain)
  desiredTerrainRef.current = terrain
  const onlineMapTilesAllowedRef = useRef(onlineMapTilesAllowed)
  onlineMapTilesAllowedRef.current = onlineMapTilesAllowed
  const layerOpacityRef = useRef(layerOpacity)
  layerOpacityRef.current = layerOpacity
  const terrainExaggerationRef = useRef(terrainExaggeration)
  terrainExaggerationRef.current = terrainExaggeration
  // The hillshade layer is added and removed with the terrain selection, so its add-time
  // paint reads the current preset's tint from a ref rather than a stale closure.
  const basemapColorsRef = useRef(basemap.colors)
  basemapColorsRef.current = basemap.colors
  const physicalCreditRef = useRef(onPhysicalCredit)
  physicalCreditRef.current = onPhysicalCredit
  const mapArtMetaCallbackRef = useRef(onMapArtMeta)
  mapArtMetaCallbackRef.current = onMapArtMeta
  const decorationsDrawnRef = useRef(onMapDecorationsDrawn)
  decorationsDrawnRef.current = onMapDecorationsDrawn
  // Whether the engraved sea and terrain are drawn: the sea then wears engraved laid lines, and a
  // terrain source's relief hands over to the engraved terrain.
  const mapArtDrawn = mapArtMeta?.available === true && foundation === null
  // What the keyboard description says about the engraved art: only the parts drawn from map data.
  const mapArtDescription = mapArtDrawn ? mapArtNote(MAP_ART_PARTS.filter((part) => part !== 'decor' && mapArtParts[part])) : null
  const mapArtTerrainShownRef = useRef(false)
  mapArtTerrainShownRef.current = mapArtDrawn && mapArtParts.terrain
  const appliedEnvironmentIds = useRef<readonly string[]>([])
  const appliedEnvironmentKey = useRef('')
  const appliedEnvironmentGenerations = useRef(new Map<string, string>())
  const reportedMapSourceErrors = useRef(new Set<string>())
  const appliedCameraNonce = useRef<number | null>(null)
  const reducedMotionRef = useRef(reducedMotion)
  reducedMotionRef.current = reducedMotion
  const zoomCentreRef = useRef(zoomCentre)
  zoomCentreRef.current = zoomCentre
  const mapCoverRef = useRef(mapCover)
  mapCoverRef.current = mapCover
  const cameraFrameRef = useRef(onCameraFrame)
  cameraFrameRef.current = onCameraFrame

  // MapLibre prepares elevation state when a camera ease starts. Enabling or replacing terrain
  // from inside a camera event/render frame leaves that preparation half-initialized and can
  // crash `_updateElevation`. Every source and 3D-terrain mutation therefore converges here:
  // one animation-frame task outside MapLibre's event stack, never enabling/replacing while the
  // camera is moving, and with re-entry guards committed before `setTerrain` can render.
  const scheduleTerrainSync = () => {
    if (terrainSyncFrame.current !== null) return
    terrainSyncFrame.current = window.requestAnimationFrame(() => {
      terrainSyncFrame.current = null
      const map = mapRef.current
      if (!map || !styleReadyRef.current) return

      const desiredTerrain = desiredTerrainRef.current
      const desiredTerrainMaxZoom = desiredTerrain
        ? effectiveTerrainMaxZoom(desiredTerrain, {
            onlineAllowed: onlineMapTilesAllowedRef.current && desiredTerrain.online.available,
          })
        : null
      const wantedKey = desiredTerrain && desiredTerrainMaxZoom !== null
        ? terrainSourceKey(desiredTerrain, desiredTerrainMaxZoom)
        : null

      // During a zoom, only a previously active 3D surface may be detached. Source replacement
      // and enabling wait for moveend, which schedules another pass at the settled camera.
      if (map.isMoving()) {
        if (terrain3dActive.current) {
          terrain3dActive.current = false
          appliedTerrainExaggeration.current = null
          map.setTerrain(null)
        }
        return
      }

      if (appliedTerrainId.current !== wantedKey) {
        if (terrain3dActive.current) {
          terrain3dActive.current = false
          appliedTerrainExaggeration.current = null
          map.setTerrain(null)
        }
        if (map.getLayer('world-terrain-hillshade')) map.removeLayer('world-terrain-hillshade')
        if (map.getSource('world-terrain-hillshade-dem')) map.removeSource('world-terrain-hillshade-dem')
        if (map.getSource('world-terrain-dem')) map.removeSource('world-terrain-dem')
        appliedTerrainId.current = null

        if (desiredTerrain) {
          for (const key of [...reportedMapSourceErrors.current]) {
            if (key.startsWith(`${desiredTerrain.id}:`)) reportedMapSourceErrors.current.delete(key)
          }
          const effectiveMaxZoom = desiredTerrainMaxZoom ?? desiredTerrain.maxZoom
          map.addSource('world-terrain-dem', {
            type: 'raster-dem',
            tiles: [absoluteApiUrl(desiredTerrain.tileTemplate)],
            tileSize: desiredTerrain.tileSize,
            minzoom: desiredTerrain.minZoom,
            maxzoom: effectiveMaxZoom,
            encoding: desiredTerrain.encoding ?? 'terrarium',
            attribution: desiredTerrain.attribution,
          })
          // Hillshade and 3D terrain have separate MapLibre tile lifecycles. Both point at the
          // same trusted cached endpoint, so the browser can share responses without sharing a
          // source cache that MapLibre mutates differently for the two render paths.
          map.addSource('world-terrain-hillshade-dem', {
            type: 'raster-dem',
            tiles: [absoluteApiUrl(desiredTerrain.tileTemplate)],
            tileSize: desiredTerrain.tileSize,
            minzoom: desiredTerrain.minZoom,
            maxzoom: effectiveMaxZoom,
            encoding: desiredTerrain.encoding ?? 'terrarium',
          })
          map.addLayer({
            id: 'world-terrain-hillshade',
            type: 'hillshade',
            source: 'world-terrain-hillshade-dem',
            paint: {
              'hillshade-exaggeration': terrainHillshadeStrength(layerOpacityRef.current[desiredTerrain.id] ?? DEFAULT_TERRAIN_OPACITY, mapArtTerrainShownRef.current) as never,
              'hillshade-shadow-color': basemapColorsRef.current.hillshadeShadow,
              'hillshade-highlight-color': basemapColorsRef.current.hillshadeHighlight,
              'hillshade-accent-color': basemapColorsRef.current.hillshadeAccent,
            },
          }, BORDERS_TODAY_LAYER_ID)
          appliedTerrainId.current = wantedKey
        }
      }

      if (desiredTerrain && map.getLayer('world-terrain-hillshade')) {
        map.setPaintProperty(
          'world-terrain-hillshade',
          'hillshade-exaggeration',
          terrainHillshadeStrength(layerOpacityRef.current[desiredTerrain.id] ?? DEFAULT_TERRAIN_OPACITY, mapArtTerrainShownRef.current) as never,
        )
      }

      const shouldUse3dTerrain = wantedKey !== null
        && appliedTerrainId.current === wantedKey
        && loadedRef.current
        && map.getZoom() >= MERCATOR_TERRAIN_MIN_ZOOM
      if (shouldUse3dTerrain) {
        const exaggeration = terrainExaggerationRef.current
        if (!terrain3dActive.current || appliedTerrainExaggeration.current !== exaggeration) {
          // The 3D surface goes on only once the view's tiles are in. Straight after a jump many
          // zooms in (a link to a street in Paris), a raster tile's only loaded ancestor sits in
          // MapLibre's tile cache, and its terrain path retains that tile without loading it and
          // throws on the next frame.
          if (!terrain3dActive.current && !map.areTilesLoaded()) {
            if (!terrainWaitsForTiles.current) {
              terrainWaitsForTiles.current = true
              map.once('idle', () => {
                terrainWaitsForTiles.current = false
                scheduleTerrainSync()
              })
            }
            return
          }
          terrain3dActive.current = true
          appliedTerrainExaggeration.current = exaggeration
          map.setTerrain({ source: 'world-terrain-dem', exaggeration })
        }
      } else if (terrain3dActive.current) {
        terrain3dActive.current = false
        appliedTerrainExaggeration.current = null
        map.setTerrain(null)
      }
    })
  }

  // --- passage preview popup (hover shows it with pointer-events-none and zero linger so it
  // never blocks nodes behind it; click/Enter pins it as interactive; Escape/empty-map clears
  // it). The popup anchors to its marker's lon/lat and is re-projected on every map move, so
  // it rides along with panning instead of fighting it, while animating crisply in and out.
  const [popup, setPopup] = useState<{ target: PassagePreviewTarget; pinned: boolean; focusSignal: number } | null>(null)
  const [popupXY, setPopupXY] = useState<PopupAnchorState | null>(null)
  // The popup's drawn size, measured before paint, so it opens on whichever side of its disc
  // has room for all of it (preview-placement.ts) however long its list of stops runs.
  const popupBoxRef = useRef<HTMLDivElement>(null)
  const [popupSize, setPopupSize] = useState<PreviewSize | null>(null)
  const [popupEnteredKey, setPopupEnteredKey] = useState<string | null>(null)
  const [, setExitCompleteTick] = useState(0)
  const lastReadyPopupRef = useRef<{ target: PassagePreviewTarget; placed: PopupPlacedStyle } | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const popupRef = useRef(popup)
  popupRef.current = popup
  const previewDataRef = useRef<PreviewData>({ journey, journeyPreview })
  previewDataRef.current = { journey, journeyPreview }

  const cancelExitTimer = () => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
  }

  // --- at-cursor feature card (mockup 13): a click on a world scene feature drops an anchor
  // at the click point; the card names the feature instantly from its map properties and the
  // parent's detail state fills in the rest. It only shows while that feature stays selected.
  const [featureCardAnchor, setFeatureCardAnchor] = useState<{ featureId: string; name: string; hint: string | null; point: readonly [number, number]; alsoHereCount: number } | null>(null)
  const [featureCardXY, setFeatureCardXY] = useState<{ x: number; y: number } | null>(null)
  const featureCardHandlerRef = useRef<(feature: MapGeoJSONFeature | null, point: readonly [number, number], alsoHereCount?: number) => void>(() => {})
  featureCardHandlerRef.current = (feature, point, alsoHereCount = 0) => {
    if (!feature || !FEATURE_CARD_LAYER_IDS.includes(feature.layer.id)) {
      setFeatureCardAnchor(null)
      return
    }
    const properties = (feature.properties ?? {}) as Record<string, unknown>
    if (typeof properties.id !== 'string' || typeof properties.name !== 'string') {
      setFeatureCardAnchor(null)
      return
    }
    setFeatureCardAnchor({ featureId: properties.id, name: properties.name, hint: featureCardHint(properties), point, alsoHereCount })
  }

  const [groundHover, setGroundHover] = useState<{ key: string; name: string; kind: string; image?: string | null; x: number; y: number } | null>(null)

  const hoverHandlerRef = useRef<(feature: MapGeoJSONFeature | null) => void>(() => {})
  hoverHandlerRef.current = (feature) => {
    if (suppressPreviewPopupRef.current) return
    const isPreviewLayer = feature ? PREVIEW_LAYER_IDS.includes(feature.layer.id) : false
    if (!feature || !isPreviewLayer) {
      // Dismiss immediately upon leaving the tight marker disc — no 260ms linger delay;
      // the quick ~90ms exit animation supplies visual continuity while pointer-events-none
      // lets every hover/click reach nodes behind the popup immediately.
      if (popupRef.current && !popupRef.current.pinned) setPopup(null)
      return
    }
    const target = previewTargetForFeature(feature, previewDataRef.current)
    if (!target) {
      if (popupRef.current && !popupRef.current.pinned) setPopup(null)
      return
    }
    setPopup((current) => {
      if (current?.pinned) return current
      if (current && current.target.key === target.key) return current
      return { target, pinned: false, focusSignal: 0 }
    })
  }

  // A click either pins the clicked marker's preview or (on anything else) closes it, in the
  // same gesture that delivers the selection itself.
  const clickPopupHandlerRef = useRef<(feature: MapGeoJSONFeature | null) => void>(() => {})
  clickPopupHandlerRef.current = (feature) => {
    if (suppressPreviewPopupRef.current) {
      setPopup(null)
      return
    }
    const target = feature && PREVIEW_LAYER_IDS.includes(feature.layer.id)
      ? previewTargetForFeature(feature, previewDataRef.current)
      : null
    setPopup(target ? { target, pinned: true, focusSignal: 0 } : null)
  }

  const closePopup = (returnFocus: boolean) => {
    setPopup(null)
    if (returnFocus) containerRef.current?.focus()
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const camera = initialCameraRef.current
    const initialYearTime: YearVectorTimeSpec = { year, grain, offsetMs }
    const map = new maplibregl.Map({
      container,
      style: buildBaseStyle(initialYearTime.year, initialYearTime.grain, initialYearTime.offsetMs, basemapColorsRef.current, initialCraftRef.current),
      transformRequest: (url) => ({ url: absoluteApiUrl(url) }),
      center: [camera.longitude, camera.latitude],
      zoom: camera.zoom,
      bearing: camera.bearing ?? 0,
      pitch: camera.pitch ?? 0,
      minZoom: 0.7,
      maxZoom: 18,
      renderWorldCopies: false,
      attributionControl: false,
      cooperativeGestures: false,
      interactive: !passive,
    })
    mapRef.current = map
    appliedYearTimeRef.current = initialYearTime
    // The labels follow the reader's text size, from the style's first layers on.
    const uninstallMapTextScale = installMapTextScale(map, textScale, subscribeToTextScale)
    map.once('style.load', () => {
      // Before any tile asks for them, so every city's mark claims its room from the first tile
      // and every small mark is drawn from the first frame.
      if (!map.hasImage(MARK_ROOM_IMAGE_ID)) map.addImage(MARK_ROOM_IMAGE_ID, clearImage(MARK_ROOM_IMAGE_SIZE))
      if (!map.hasImage(MARK_DISC_IMAGE_ID)) map.addImage(MARK_DISC_IMAGE_ID, markDiscImage(), { sdf: true })
      if (!map.hasImage(MARK_DIAMOND_IMAGE_ID)) map.addImage(MARK_DIAMOND_IMAGE_ID, markDiamondImage(), { sdf: true })
      const colors = basemapColorsRef.current
      applyMarkColors(map, colors, colors.markInk, colors.markInk)
      const traces = traceAreaImage(colors.traceInk)
      if (!map.hasImage(TRACE_AREA_IMAGE_ID)) map.addImage(TRACE_AREA_IMAGE_ID, traces.image, { pixelRatio: traces.pixelRatio })
      styleReadyRef.current = true
      setStyleReady(true)
    })
    const uninstallMapArtImageLoader = installMapArtImageLoader(map)
    // Introspection handle for browser-side verification tooling: lets an audit read
    // rendered features and layer state through the DOM without affecting the product.
    const mapHost = container as HTMLDivElement & { minnexWorldMap?: MapLibreMap; memexWorldMap?: MapLibreMap }
    mapHost.minnexWorldMap = map
    mapHost.memexWorldMap = map
    // Zoom and north live with the parent's floating controls, so they sit beside Layers and
    // never under the details card.
    if (!passive) {
      callbacksRef.current.onControls?.({
        zoomIn: () => zoomMapBy(map, 1, zoomCentreRef.current?.() ?? null, reducedMotionRef.current ? 0 : 260),
        zoomOut: () => zoomMapBy(map, -1, zoomCentreRef.current?.() ?? null, reducedMotionRef.current ? 0 : 260),
        resetNorth: () => map.resetNorthPitch({ duration: reducedMotionRef.current ? 0 : 260 }),
      })
    }

    // The WebGL canvas is inert pixels; the container carries the application role and keyboard
    // handling, and the atlas's List carries the accessible equivalent.
    const canvas = map.getCanvas()
    canvas.setAttribute('aria-hidden', 'true')
    canvas.tabIndex = -1

    const reportViewport = () => {
      const center = map.getCenter()
      const bounds = map.getBounds()
      let west = bounds.getWest()
      let east = bounds.getEast()
      // A viewport showing the whole world reports the full honest longitude span instead of
      // whatever off-globe pseudo-longitudes the unclamped camera math produces.
      if (east - west >= 360) {
        west = -180
        east = 180
      }
      callbacksRef.current.onViewportChange({
        camera: {
          longitude: roundCamera(center.lng),
          latitude: roundCamera(center.lat),
          zoom: roundCamera(map.getZoom()),
          bearing: roundCamera(map.getBearing()),
          pitch: roundCamera(map.getPitch()),
        },
        bounds: {
          west: roundCamera(clampValue(west, -180, 180)),
          south: roundCamera(clampValue(bounds.getSouth(), -85, 85)),
          east: roundCamera(clampValue(east, -180, 180)),
          north: roundCamera(clampValue(bounds.getNorth(), -85, 85)),
        },
      })
    }
    map.on('moveend', () => {
      scheduleTerrainSync()
      reportViewport()
    })
    // The live layer's features in view, once the map has settled and drawn them. An empty
    // answer is reported once, not after every settle while the layer is off.
    let lastLiveReportEmpty = true
    const reportLiveFeatures = () => {
      const report = callbacksRef.current.onVisibleLiveFeatures
      if (!report) return
      const features = visibleLiveFeatures(map)
      if (features.length === 0 && lastLiveReportEmpty) return
      lastLiveReportEmpty = features.length === 0
      report(features)
    }
    map.on('idle', reportLiveFeatures)
    // The city and place marks MapLibre has drawn, for the key's legend: reported only when they
    // change, so a settle with the same marks costs the page nothing.
    let lastDrawnMarksKey = drawnMarksKey(NO_DRAWN_MARKS)
    const reportDrawnMarks = () => {
      const report = callbacksRef.current.onDrawnMarks
      if (!report) return
      const layers = [...SETTLEMENT_MARK_LAYER_IDS, ...PLACE_MARK_LAYER_IDS].filter((layerId) => map.getLayer(layerId))
      const features = layers.length ? map.queryRenderedFeatures({ layers }) : []
      const marks = drawnMarks(features.map((feature) => ({ layerId: feature.layer.id, properties: feature.properties })))
      const key = drawnMarksKey(marks)
      if (key === lastDrawnMarksKey) return
      lastDrawnMarksKey = key
      report(marks)
    }
    map.on('idle', reportDrawnMarks)
    map.on('idle', () => { if (keyboardFocusedRef.current) updateKeyboardFocusRef.current() })
    map.on('zoomstart', scheduleTerrainSync)
    // While the globe unrolls into the flat map, each name takes the first of its spots, right
    // of its mark, where MapLibre keeps it beside the mark (settlement-marks.ts): a name choosing
    // among spots drifts away from its mark there. It stays upright and at its own size.
    let firstSpotOnly: boolean | null = null
    const placeNames = () => {
      const firstOnly = namesTakeFirstSpot(map.getZoom())
      if (firstOnly === firstSpotOnly) return
      firstSpotOnly = firstOnly
      for (const [layerId, radialOffset] of Object.entries(BESIDE_MARK_NAME_OFFSETS)) {
        if (!map.getLayer(layerId)) continue
        map.setLayoutProperty(layerId, 'text-variable-anchor', (firstOnly ? undefined : [...LABEL_SPOTS]) as never)
        map.setLayoutProperty(layerId, 'text-anchor', (firstOnly ? LABEL_SPOTS[0] : undefined) as never)
        map.setLayoutProperty(layerId, 'text-radial-offset', radialOffset(firstOnly) as never)
      }
    }
    map.on('zoom', placeNames)
    map.once('style.load', placeNames)
    map.on('zoomend', reportViewport)
    map.on('move', () => {
      const center = map.getCenter()
      cameraFrameRef.current?.({ longitude: center.lng, latitude: center.lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() })
    })
    map.on('error', (event) => {
      const sourceId = (event as { sourceId?: string }).sourceId
      // A style error (a broken layer, a missing image) names no source: say so in the console
      // rather than leaving a blank map with no trace.
      if (!sourceId) {
        console.error('World map:', (event as { error?: unknown }).error)
        return
      }
      const message = String((event as { error?: { message?: string } }).error?.message ?? '')
      if (/abort|cancel/i.test(message)) return
      let semanticId: string | null = null
      let generation: string | null = null
      if (sourceId === 'world-foundation' && appliedFoundationId.current) {
        generation = appliedFoundationId.current
        semanticId = generation.slice(0, generation.lastIndexOf(':'))
      } else if ((sourceId === 'world-terrain-dem' || sourceId === 'world-terrain-hillshade-dem') && appliedTerrainId.current) {
        generation = appliedTerrainId.current
        semanticId = terrainSemanticIdFromKey(generation)
      } else if (sourceId.startsWith('world-environment-source:')) {
        semanticId = sourceId.slice('world-environment-source:'.length)
        generation = appliedEnvironmentGenerations.current.get(semanticId) ?? null
      }
      if (!semanticId || !generation) return
      const reportKey = `${semanticId}:${generation}`
      if (reportedMapSourceErrors.current.has(reportKey)) return
      reportedMapSourceErrors.current.add(reportKey)
      callbacksRef.current.onMapSourceError?.(semanticId)
    })

    const pickReignPin = (point: { x: number; y: number }): ReignMapPin | null => {
      if (reignPinsRef.current.length === 0) return null
      const pinLayers = ['reign-pins-dot', 'reign-pins-ring', 'reign-pins-labels'].filter((layerId) => map.getLayer(layerId) !== undefined)
      if (pinLayers.length === 0) return null
      const hits = map.queryRenderedFeatures([
        [point.x - MARK_HIT_RADIUS, point.y - MARK_HIT_RADIUS],
        [point.x + MARK_HIT_RADIUS, point.y + MARK_HIT_RADIUS],
      ], { layers: pinLayers })
      const hitId = hits[0]?.properties?.id
      if (typeof hitId !== 'string') return null
      return reignPinsRef.current.find((pin) => pin.id === hitId) ?? null
    }

    if (!passive) map.on('click', (event) => {
      const picked = pickRenderedInteraction(
        map,
        event.point,
        MARK_HIT_RADIUS,
        pickLayersRef.current.mapLens,
        pickLayersRef.current.layerVisibility,
        pickLayersRef.current.layerOpacity,
        { journeyHitRadius: JOURNEY_CLICK_HIT_RADIUS, includeJourneyNames: false },
      )
      const pickedJourney = picked && PREVIEW_LAYER_IDS.includes(picked.primary.value.layer.id)
      const reignPin = pickedJourney ? null : pickReignPin(event.point)
      if (reignPin) {
        setGroundHover(null)
        callbacksRef.current.onSelectReignPin?.(reignPin)
        return
      }
      if (picked?.resolveAtPoint) {
        callbacksRef.current.onResolveBiomeAt?.(event.lngLat.lng, event.lngLat.lat)
        return
      }
      const feature = picked?.primary.value ?? null
      deliverSelection(feature, callbacksRef.current, picked ? mapSelectionContext(picked, event.lngLat.lng, event.lngLat.lat) : null)
      // The chosen mark's own card replaces its hover card.
      setGroundHover(null)
      clickPopupHandlerRef.current(feature)
      featureCardHandlerRef.current(feature, [event.lngLat.lng, event.lngLat.lat], picked?.alsoHere.length ?? 0)
    })
    const clearPointerHover = () => {
      if (hoveredSettlementId.current !== null) {
        map.setFeatureState(
          { source: 'world-settlements', sourceLayer: 'settlements', id: hoveredSettlementId.current },
          { hover: false },
        )
        hoveredSettlementId.current = null
      }
      map.getCanvas().style.cursor = ''
      hoverHandlerRef.current(null)
      setGroundHover(null)
    }
    if (!passive) map.on('movestart', clearPointerHover)
    if (!passive) map.on('mousemove', (event) => {
      // Camera motion invalidates screen-space hover coordinates. Suppress hover while the
      // map moves so a label cannot appear detached from the realm or landscape it names.
      if (map.isMoving()) {
        clearPointerHover()
        return
      }
      // Tight hit radius on journey discs/badges (1px, excluding wide text labels) so adjacent
      // nodes stay effortlessly reachable; widened MARK_HIT_RADIUS stays on tiny settlement/place dots.
      const picked = pickRenderedInteraction(
        map,
        event.point,
        MARK_HIT_RADIUS,
        pickLayersRef.current.mapLens,
        pickLayersRef.current.layerVisibility,
        pickLayersRef.current.layerOpacity,
        { journeyHitRadius: JOURNEY_HOVER_HIT_RADIUS, includeJourneyNames: false },
      )
      const feature = picked?.primary.value ?? null
      const properties = (feature?.properties ?? {}) as Record<string, unknown>
      const nextSettlementId = properties.kind === 'settlement'
        && (typeof properties.id === 'string' || typeof properties.id === 'number')
        ? properties.id
        : null
      if (hoveredSettlementId.current !== nextSettlementId) {
        if (hoveredSettlementId.current !== null) {
          map.setFeatureState(
            { source: 'world-settlements', sourceLayer: 'settlements', id: hoveredSettlementId.current },
            { hover: false },
          )
        }
        hoveredSettlementId.current = nextSettlementId
        if (nextSettlementId !== null) {
          map.setFeatureState(
            { source: 'world-settlements', sourceLayer: 'settlements', id: nextSettlementId },
            { hover: true },
          )
        }
      }
      const pickedJourney = picked && PREVIEW_LAYER_IDS.includes(picked.primary.value.layer.id)
      const reignPin = pickedJourney ? null : pickReignPin(event.point)
      map.getCanvas().style.cursor = feature || reignPin ? 'pointer' : ''
      hoverHandlerRef.current(reignPin ? null : feature)
      const leg = picked?.family === 'direct' || reignPin ? null : journeyLegHover(map, event.point)
      if (reignPin) {
        const fallbackKind = reignPin.kind === 'capital' ? 'Capital' : reignPin.kind === 'birth' ? 'Birthplace' : 'Deathplace'
        setGroundHover((current) => current?.key === `reign-pin:${reignPin.id}`
          ? current
          : { key: `reign-pin:${reignPin.id}`, name: reignPin.label, kind: reignPin.subtitle || fallbackKind, x: event.point.x, y: event.point.y })
      } else if (leg) {
        setGroundHover((current) => current?.key === leg.key ? current : { ...leg, x: event.point.x, y: event.point.y })
      } else if (picked?.family === 'direct' && properties.kind === 'settlement') {
        const id = typeof properties.id === 'string' ? properties.id : String(feature?.id ?? '')
        const name = typeof properties.name === 'string' ? properties.name : null
        const capital = properties.isCapital === true || properties.isCapital === 1 || properties.isCapital === 'true'
          || properties.capital === true || properties.capital === 1 || properties.capital === 'true'
        const capitalOf = typeof properties.capitalOf === 'string' && properties.capitalOf !== '' ? properties.capitalOf : null
        if (name && id) {
          setGroundHover((current) => current?.key === `settlement:${id}`
            ? current
            : {
                key: `settlement:${id}`,
                name,
                // Its size in plain words ("City, about 71,000 people"), after its capital status.
                kind: [capital ? (capitalOf ? `Capital of ${capitalOf}` : 'Capital in this year') : null, settlementSizePhrase(properties)]
                  .filter(Boolean).join(' · '),
                x: event.point.x,
                y: event.point.y,
              })
        } else setGroundHover(null)
      } else if (picked?.family === 'direct') {
        // Every other mark names itself on hover: a place with its one-line description, a
        // group of finds with how many and when, a place from the reader's books.
        const name = typeof properties.name === 'string' ? properties.name : null
        const id = typeof properties.id === 'string' ? properties.id : String(feature?.id ?? properties.contextPlaceId ?? '')
        const kind = directMarkHoverKind(feature?.layer.id ?? '', properties)
        if (name && id && kind) {
          // A group of finds shows the drawing of the first material it was dated from.
          const image = properties.kind === 'activity' && typeof properties.material === 'string' ? materialArtUrl(properties.material.split(',')[0]) : null
          setGroundHover((current) => current?.key === `mark:${id}` ? current : { key: `mark:${id}`, name, kind, image, x: event.point.x, y: event.point.y })
        } else setGroundHover(null)
      } else if (picked) {
        const name = typeof properties.name === 'string' ? properties.name : null
        const id = typeof properties.id === 'string' ? properties.id : String(feature?.id ?? '')
        if (name && id) {
          const kind = picked.family === 'realm' ? 'Historical realm' : picked.family === 'landscape' ? 'Ecoregion' : 'Land use'
          setGroundHover((current) => current?.key === `${picked.family}:${id}`
            ? current
            : { key: `${picked.family}:${id}`, name, kind, x: event.point.x, y: event.point.y })
        } else setGroundHover(null)
      } else setGroundHover(null)
    })
    if (!passive) map.on('mouseout', clearPointerHover)

    map.on('load', () => {
      // Registered once per map instance; the SDF flag lets the basemap effect recolor the
      // journey's arrows with a plain icon-color paint change.
      if (!map.hasImage('journey-arrow')) map.addImage('journey-arrow', arrowImage(), { sdf: true })
      if (!map.hasImage('journey-arrow-both')) map.addImage('journey-arrow-both', bothWaysArrowImage(), { sdf: true })
      for (const [imageId, pillWidth] of Object.entries(BADGE_PILL_WIDTHS)) {
        if (!map.hasImage(imageId)) map.addImage(imageId, badgeImage(pillWidth), { sdf: true })
      }
      for (const [imageId, size] of Object.entries(JOURNEY_DISC_FOOTPRINT_SIZES)) {
        if (!map.hasImage(imageId)) map.addImage(imageId, clearImage(size))
      }
      reportViewport()
      styleReadyRef.current = true
      loadedRef.current = true
      setLoaded(true)
    })

    const observer = new ResizeObserver(() => map.resize())
    observer.observe(container)
    return () => {
      observer.disconnect()
      if (!passive) callbacksRef.current.onControls?.(null)
      if (terrainSyncFrame.current !== null) window.cancelAnimationFrame(terrainSyncFrame.current)
      terrainSyncFrame.current = null
      styleReadyRef.current = false
      loadedRef.current = false
      mapRef.current = null
      appliedYearTimeRef.current = null
      appliedOhmTemplate.current = null
      appliedFoundationId.current = null
      appliedTerrainId.current = null
      terrain3dActive.current = false
      appliedTerrainExaggeration.current = null
      appliedCameraNonce.current = null
      namedSelectionKeyRef.current = null
      keyboardFocusKeyRef.current = ''
      appliedEnvironmentIds.current = []
      appliedEnvironmentKey.current = ''
      appliedEnvironmentGenerations.current.clear()
      reportedMapSourceErrors.current.clear()
      setLoaded(false)
      setStyleReady(false)
      setSeaTilesLoaded(false)
      setPhysicalLandLoaded(false)
      setGroundWaitOver(false)
      setMapArtMeta(null)
      mapArtMetaCallbackRef.current?.(null)
      uninstallMapArtImageLoader()
      uninstallMapTextScale()
      map.remove()
    }
  }, [passive])

  // Availability and the resolved land-use snapshot are year-aware. A missing route, a 404,
  // malformed metadata, or an unavailable pack all remove the previous year's art instead of
  // leaving stale ornament on screen.
  useEffect(() => {
    if (!styleReady) return
    const controller = new AbortController()
    ;(async () => {
      try {
        const response = await fetch(worldMapArtMetaUrl(year), { signal: controller.signal })
        if (!response.ok) {
          if (!controller.signal.aborted) {
            setMapArtMeta(null)
          }
          return
        }
        const meta = readWorldMapArtMeta(await response.json())
        if (!meta || controller.signal.aborted) {
          if (!controller.signal.aborted) {
            setMapArtMeta(null)
          }
          return
        }
        setMapArtMeta(meta)
      } catch {
        // Honest no-pack/failure fallback: the normal local atlas remains unchanged.
        if (!controller.signal.aborted) {
          setMapArtMeta(null)
        }
      }
    })()
    return () => controller.abort()
  }, [styleReady, year])

  // The parent decides what the key, the credits and the structured view claim: it knows the
  // reader's parts and the foundation (a photo foundation hides the art). The metadata is kept
  // here under any foundation, so returning to the local atlas is immediate. Individual sprites
  // load only when requested.
  useEffect(() => {
    mapArtMetaCallbackRef.current?.(mapArtMeta)
  }, [mapArtMeta])

  // Engraving is passive ground, drawn only for the parts the reader has turned on. It is
  // independent of Biome character visibility and the landscape-browsing lens, sits below every
  // historical layer, and disappears under a Satellite Today foundation so that analytical
  // imagery remains visually unchanged.
  const { sea: mapArtSeaOn, land: mapArtLandOn, terrain: mapArtTerrainOn } = mapArtParts
  const mapArtDecorOn = mapArtParts.decor && mapDecorations !== null
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const parts = { sea: mapArtSeaOn, land: mapArtLandOn, terrain: mapArtTerrainOn, decor: mapArtDecorOn }
    const visible = mapArtMeta?.available === true && foundation === null && (parts.sea || parts.land || parts.terrain || parts.decor)
    if (!visible || !mapArtMeta) {
      removeMapArt(map)
    } else {
      ensureMapArt(map, mapArtMeta, {
        reducedMotion,
        parts,
        terrainHillshadeAvailable: terrain !== null,
        hillshadeColors: basemapColorsRef.current,
        paletteId: basemap.id,
      })
    }
    if (terrain && map.getLayer('world-terrain-hillshade')) {
      map.setPaintProperty(
        'world-terrain-hillshade',
        'hillshade-exaggeration',
        terrainHillshadeStrength(layerOpacityRef.current[terrain.id] ?? DEFAULT_TERRAIN_OPACITY, visible && parts.terrain) as never,
      )
    }
    // Laid water lines belong to the offline engraved atlas details toggle (independent of held packs).
    applyBasemapPaint(map, basemapColorsRef.current, engravedWaterOnRef.current)
  }, [styleReady, mapArtMeta, reducedMotion, foundation, terrain, basemap.id, mapArtSeaOn, mapArtLandOn, mapArtTerrainOn, mapArtDecorOn])

  // Decorations are guests on the map: places, names and routes always win. They work fully
  // offline via the built-in monochrome copperplate plates and reviewed era/region rules, and
  // transparently prefer installed pack drawings and rules whenever present.
  const decorationsShown = decalsOn
  const usePackDecorationCandidates = mapArtMeta?.available === true && mapArtDecorOn
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const removeDecorations = () => {
      if (map.getLayer(MAP_DECORATION_LAYER_ID)) map.removeLayer(MAP_DECORATION_LAYER_ID)
      if (map.getSource(MAP_DECORATION_SOURCE_ID)) map.removeSource(MAP_DECORATION_SOURCE_ID)
    }
    if (!decorationsShown) {
      removeDecorations()
      decorationsDrawnRef.current?.(false)
      return
    }
    if (!map.getSource(MAP_DECORATION_SOURCE_ID)) map.addSource(MAP_DECORATION_SOURCE_ID, emptyGeojsonSource())
    if (!map.getLayer(MAP_DECORATION_LAYER_ID)) {
      const beforeLayerId = map.getLayer(COASTLINE_SHALLOW_TINT_LAYER_ID) ? COASTLINE_SHALLOW_TINT_LAYER_ID : COASTLINE_WASH_LAYER_ID
      map.addLayer({
        id: MAP_DECORATION_LAYER_ID,
        type: 'symbol',
        source: MAP_DECORATION_SOURCE_ID,
        layout: {
          'icon-image': ['get', 'imageId'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 1, ['*', 0.24, ['get', 'scale']], 6, ['*', 0.32, ['get', 'scale']]] as never,
          'icon-rotate': ['get', 'rotation'],
          'icon-rotation-alignment': 'viewport',
          'icon-pitch-alignment': 'viewport',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': 0.88 },
      }, beforeLayerId)
    }
    const controller = new AbortController()
    const paletteId = basemap.id
    const builtinInk = cssColorToRgb(basemapColorsRef.current.markInk)
    const packInk = hexInk(basemapColorsRef.current.journeyLine)
    const activeRules = resolveDecorationRules(mapDecorations?.rules)
    const buildFingerprint = mapDecorations?.buildFingerprint ?? null
    const usesBuiltinAsset = (assetKey: string) => isBuiltinDecorationAsset(assetKey) && !buildFingerprint
    const imageIdOf = (assetKey: string) => (
      usesBuiltinAsset(assetKey)
        ? `map-decoration:${paletteId}:builtin:${assetKey}`
        : `map-decoration:${paletteId}:${buildFingerprint ?? 'pack'}:${assetKey}`
    )
    const scaleOf = (assetKey: string, baseScale: number) => (usesBuiltinAsset(assetKey) ? baseScale * 1.3 : baseScale)
    const drawings = Promise.all([...new Set(activeRules.map((rule) => rule.assetKey))].map(async (assetKey) => {
      const imageId = imageIdOf(assetKey)
      if (map.hasImage(imageId)) return
      if (usesBuiltinAsset(assetKey)) {
        const image = await renderBuiltinDecorationImage(assetKey, builtinInk)
        if (!controller.signal.aborted && image && !map.hasImage(imageId)) {
          map.addImage(imageId, image, { pixelRatio: image.pixelRatio })
        }
        return
      }
      if (!buildFingerprint) return
      const image = await loadMapDecorationImage(settlementArtImageUrl(buildFingerprint, 'map', assetKey), packInk, controller.signal)
      if (!controller.signal.aborted && !map.hasImage(imageId)) map.addImage(imageId, image)
    }))
    let ready = false
    const place = () => {
      if (!ready || controller.signal.aborted || !map.getSource(MAP_DECORATION_SOURCE_ID)) return
      const collection = mapDecorationCollection(map, year, activeRules, imageIdOf, {
        usePackCandidates: usePackDecorationCandidates,
        scaleOf,
      })
      setSourceData(map, MAP_DECORATION_SOURCE_ID, collection)
      decorationsDrawnRef.current?.(collection.features.length > 0)
    }
    const clear = () => { if (map.getSource(MAP_DECORATION_SOURCE_ID)) setSourceData(map, MAP_DECORATION_SOURCE_ID, emptyCollection()) }
    // A placement waits until the map is idle, with every tile loaded and every name placed, so
    // a name that arrives after the open-water points still keeps a ship off it. Loading tiles
    // (but not the decorations' own data) asks for one more placement.
    let placementDue = false
    const askForPlacement = () => { placementDue = true }
    const askWhenTilesLoad = (event: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (event.sourceId !== MAP_DECORATION_SOURCE_ID && event.isSourceLoaded) placementDue = true
    }
    const placeWhenIdle = () => {
      if (!placementDue || map.isMoving()) return
      placementDue = false
      place()
    }
    clear()
    drawings
      .then(() => {
        ready = true
        place()
        placementDue = true
      })
      .catch(() => {
        // Drawings that cannot be read leave the sea undecorated; nothing else depends on them.
      })
    map.on('movestart', clear)
    map.on('moveend', askForPlacement)
    map.on('resize', askForPlacement)
    map.on('sourcedata', askWhenTilesLoad)
    map.on('idle', placeWhenIdle)
    return () => {
      controller.abort()
      map.off('movestart', clear)
      map.off('moveend', askForPlacement)
      map.off('resize', askForPlacement)
      map.off('sourcedata', askWhenTilesLoad)
      map.off('idle', placeWhenIdle)
    }
    // A new mapCover means the card opened, closed or changed size, so the open sea did too.
  }, [styleReady, decorationsShown, mapDecorations, usePackDecorationCandidates, year, basemap.id, mapCover])

  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const next: YearVectorTimeSpec = { year, grain, offsetMs }
    const result = refreshYearVectorSources(map as unknown as YearVectorMapLike, next, appliedYearTimeRef.current)
    if (result.updatedSourceIds.length > 0 || appliedYearTimeRef.current === null) {
      appliedYearTimeRef.current = next
    }
  }, [styleReady, year, grain, offsetMs])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const dated = ['match', ['get', 'dateStatus'], [...UNDATED_PLACE_STATUSES], false, true] as FilterSpecification
    const pointFilter = includeUndatedPlaces ? null : dated
    const minorFilter = includeUndatedPlaces
      ? (['>=', ['coalesce', ['get', 'sortKey'], 0], 0] as FilterSpecification)
      : (['all', dated, ['>=', ['coalesce', ['get', 'sortKey'], 0], 0]] as FilterSpecification)
    const rankedFilter = includeUndatedPlaces
      ? (['<', ['coalesce', ['get', 'sortKey'], 0], 0] as FilterSpecification)
      : (['all', dated, ['<', ['coalesce', ['get', 'sortKey'], 0], 0]] as FilterSpecification)
    if (map.getLayer('landmarks-points-minor')) map.setFilter('landmarks-points-minor', minorFilter)
    if (map.getLayer('landmarks-points')) map.setFilter('landmarks-points', rankedFilter)
  }, [loaded, includeUndatedPlaces])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const extras = (scene?.layers.landmarks.features ?? []).filter((feature) => String(feature.id).startsWith('pleiades:'))
    const shown = includeUndatedPlaces
      ? extras
      : extras.filter((feature) => !UNDATED_PLACE_STATUSES.includes(String(feature.properties.dateStatus)))
    const labelled = labelledGazetteerPlaces(shown)
    setSourceData(map, 'world-gazetteer', worldFeatureCollection(labelled))
    setSourceData(map, 'world-gazetteer-areas', roughPlaceAreaCollection([]))
    setSourceData(map, 'world-gazetteer-area-outlines', roughPlaceOutlineCollection([]))
  }, [loaded, scene, includeUndatedPlaces])

  // Imagery shows the real sea and land, so a visible imagery foundation turns the painted sea
  // off rather than covering it, and needs no painted ground beneath the realms.
  const imageryVisible = foundation !== null && (layerOpacity[foundation.id] ?? 1) > 0
  // The ground the realms sit on is in: the painted sea's first tiles (with the land's stand-in
  // beside them) or the land itself, or there is none to wait for (no installed ground, or
  // imagery), or the map has waited long enough. Realms wait for it, so they never show over
  // bare sea, in a cool cast with unclaimed land drawn as water.
  const groundReady = seaTilesLoaded || physicalLandLoaded || (seaAnswered && seaTileTemplate === null) || imageryVisible || groundWaitOver
  useEffect(() => {
    if (!styleReady || groundWaitOver) return
    const timer = window.setTimeout(() => setGroundWaitOver(true), GROUND_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [styleReady, groundWaitOver])

  // Realm colors and adaptive dark/light border highlights are computed once globally per
  // year inside world-atlas-worker.mjs (baked into tile properties `colorSlot`, `borderMode`,
  // `isEnclave`) and styled purely via static GPU expressions updated only when the basemap,
  // layer blend, or layer strength changes — zero sourcedata redraws or zoom color shifts.

  // Real visual foundation. Physical land remains underneath as an immediate offline
  // fallback and today's reference border line remains above the raster for orientation.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const wantedKey = foundation ? `${foundation.id}:${foundation.version}` : null
    if (appliedFoundationId.current === wantedKey) return
    appliedFoundationId.current = null
    if (map.getLayer('world-foundation-raster')) map.removeLayer('world-foundation-raster')
    if (map.getSource('world-foundation')) map.removeSource('world-foundation')
    if (!foundation) return
    for (const key of [...reportedMapSourceErrors.current]) {
      if (key.startsWith(`${foundation.id}:`)) reportedMapSourceErrors.current.delete(key)
    }
    map.addSource('world-foundation', {
      type: 'raster',
      tiles: [absoluteApiUrl(foundation.tileTemplate)],
      tileSize: foundation.tileSize,
      minzoom: foundation.minZoom,
      maxzoom: foundation.maxZoom,
      attribution: foundation.attribution,
    })
    map.addLayer({
      id: 'world-foundation-raster',
      type: 'raster',
      source: 'world-foundation',
      paint: {
        'raster-opacity': layerOpacity[foundation.id] ?? 1,
        'raster-fade-duration': reducedMotion ? 0 : 180,
      },
    }, BORDERS_TODAY_LAYER_ID)
    appliedFoundationId.current = wantedKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, foundation, reducedMotion])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !foundation || !map.getLayer('world-foundation-raster')) return
    map.setPaintProperty('world-foundation-raster', 'raster-opacity', layerOpacity[foundation.id] ?? 1)
  }, [loaded, foundation, layerOpacity])

  // Terrain is a separate elevation source: imagery can be changed without flattening the
  // world, and the hillshade remains useful even at zero camera pitch. Hillshade mounts as soon
  // as the base style is ready so local relief tiles load in parallel with initial vector tiles
  // (rather than waiting for `map.on('load')` and popping in late), while 3D terrain elevation
  // still waits for `loaded && map.areTilesLoaded()`.
  useEffect(() => {
    if (!styleReady) return
    scheduleTerrainSync()
    // The scheduler reads the latest refs and is intentionally not a dependency: its identity
    // changes each render, while the desired inputs below are the actual sync boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleReady, loaded, terrain, terrainExaggeration, layerOpacity, onlineMapTilesAllowed])

  // Modern environment and regional-detail rasters sit below the historical layers. Their
  // own time descriptions stay in the controls; none silently follows the ancient year slider.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const wantedKey = environmentLayers.map((source) => `${source.id}:${source.version}:${source.tileTemplate}`).join('|')
    if (appliedEnvironmentKey.current === wantedKey) return
    const previousEnvironmentIds = [...appliedEnvironmentIds.current]
    const wantedGenerations = new Map(environmentLayers.map((source) => [
      source.id,
      `${source.id}:${source.version}:${source.tileTemplate}`,
    ]))

    // Mark a removed or changed source inactive before MapLibre aborts its outstanding
    // requests. Late abort events then cannot be reported as fresh loading failures.
    for (const id of previousEnvironmentIds.reverse()) {
      if (appliedEnvironmentGenerations.current.get(id) === wantedGenerations.get(id)) continue
      appliedEnvironmentGenerations.current.delete(id)
      const layerId = `world-environment-layer:${id}`
      const sourceId = `world-environment-source:${id}`
      if (map.getLayer(layerId)) map.removeLayer(layerId)
      if (map.getSource(sourceId)) map.removeSource(sourceId)
    }

    for (const source of environmentLayers) {
      const sourceId = `world-environment-source:${source.id}`
      const layerId = `world-environment-layer:${source.id}`
      const generation = wantedGenerations.get(source.id)!
      if (
        appliedEnvironmentGenerations.current.get(source.id) === generation
        && map.getSource(sourceId)
        && map.getLayer(layerId)
      ) continue
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [absoluteApiUrl(source.tileTemplate)],
        tileSize: source.tileSize,
        minzoom: source.minZoom,
        maxzoom: source.maxZoom,
        attribution: source.attribution,
      })
      map.addLayer({
        id: layerId,
        type: 'raster',
        source: sourceId,
        paint: {
          'raster-opacity': layerOpacity[source.id] ?? 0.66,
          'raster-fade-duration': reducedMotion ? 0 : 120,
        },
      }, 'landuse-fill')
      appliedEnvironmentGenerations.current.set(source.id, generation)
      // Re-adding this source is an explicit retry/generation change. Unchanged sources
      // retain their dedup keys and are never torn down because a neighbour changed.
      for (const key of [...reportedMapSourceErrors.current]) {
        if (key.startsWith(`${source.id}:`)) reportedMapSourceErrors.current.delete(key)
      }
    }
    appliedEnvironmentIds.current = environmentLayers.map((source) => source.id)
    appliedEnvironmentKey.current = wantedKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, environmentLayers, reducedMotion])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    for (const source of environmentLayers) {
      const layerId = `world-environment-layer:${source.id}`
      if (map.getLayer(layerId)) map.setPaintProperty(layerId, 'raster-opacity', layerOpacity[source.id] ?? 0.66)
    }
  }, [loaded, environmentLayers, layerOpacity])

  // OpenHistoricalMap tiles (local offline PMTiles pack when installed, or live OHM vector
  // service): source and layers exist only while enabled with a tile template, and sit just
  // below the corpus overlays.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const template = ohm.enabled ? ohm.tileTemplate : null
    const minZoom = ohm.minZoom ?? 0
    const maxZoom = ohm.maxZoom ?? 14
    const sourceKey = template ? `${template}|${minZoom}|${maxZoom}` : null
    const removeAll = () => {
      for (const layerId of OHM_LAYER_IDS) {
        if (map.getLayer(layerId)) map.removeLayer(layerId)
      }
      if (map.getSource('open-historical-map')) map.removeSource('open-historical-map')
    }
    if (!template || !sourceKey) {
      removeAll()
      appliedOhmTemplate.current = null
      callbacksRef.current.onVisibleLiveFeatures?.([])
      return
    }
    if (appliedOhmTemplate.current !== sourceKey) removeAll()
    if (!map.getSource('open-historical-map')) {
      map.addSource('open-historical-map', {
        type: 'vector',
        tiles: [absoluteApiUrl(template)],
        minzoom: minZoom,
        maxzoom: maxZoom,
      })
    }
    appliedOhmTemplate.current = sourceKey
    const currentYear = yearRef.current
    const layers: AddLayerObject[] = [
      {
        id: 'ohm-water',
        type: 'fill',
        source: 'open-historical-map',
        'source-layer': 'water_areas',
        minzoom: 2,
        filter: ohmLayerFilter('ohm-water', currentYear),
        paint: { 'fill-color': '#3b738c', 'fill-opacity': 0.38 },
      },
      {
        id: 'ohm-water-lines',
        type: 'line',
        source: 'open-historical-map',
        'source-layer': 'water_lines',
        minzoom: 4,
        filter: ohmLayerFilter('ohm-water-lines', currentYear),
        paint: {
          'line-color': '#3f7f9c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 10, 1.5],
          'line-opacity': 0.65,
        },
      },
      {
        id: 'ohm-borders',
        type: 'line',
        source: 'open-historical-map',
        'source-layer': 'land_ohm_lines',
        minzoom: 0,
        filter: ohmLayerFilter('ohm-borders', currentYear),
        paint: {
          'line-color': '#734d94',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            1, ['case', ['<=', ['to-number', ['get', 'admin_level'], 4], 2], 1.1, 0.5],
            6, ['case', ['<=', ['to-number', ['get', 'admin_level'], 4], 2], 1.8, 0.9],
            10, ['case', ['<=', ['to-number', ['get', 'admin_level'], 4], 2], 2.4, 1.2],
          ],
          'line-dasharray': [4, 2],
          'line-opacity': 0.78,
        },
      },
      {
        id: 'ohm-routes',
        type: 'line',
        source: 'open-historical-map',
        'source-layer': 'transport_lines',
        minzoom: 4,
        filter: ohmLayerFilter('ohm-routes', currentYear),
        paint: {
          'line-color': '#9f5732',
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.55, 10, 1.8],
          'line-opacity': 0.72,
        },
      },
      {
        id: 'ohm-places',
        type: 'circle',
        source: 'open-historical-map',
        'source-layer': 'populated_places',
        minzoom: 3,
        filter: ohmLayerFilter('ohm-places', currentYear),
        paint: {
          'circle-color': '#2b6c88',
          'circle-stroke-color': '#f7f2e7',
          'circle-stroke-width': ['step', ['zoom'], ['case', ['any', ['==', ['get', 'type'], 'city'], ['==', ['get', 'capital'], 'yes']], 1, 0], 7, 1],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 6, 2.6, 10, 4.2],
          'circle-opacity': ['step', ['zoom'], ['case', ['any', ['==', ['get', 'type'], 'city'], ['==', ['get', 'capital'], 'yes']], 0.85, 0], 7, 0.82],
        },
      },
      {
        id: 'ohm-place-labels',
        type: 'symbol',
        source: 'open-historical-map',
        'source-layer': 'populated_places',
        minzoom: 5,
        filter: ohmLayerFilter('ohm-place-labels', currentYear),
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name'], ''],
          'text-font': [MAP_SERIF_REGULAR],
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 9, 12.5],
          'text-offset': [0, 0.9],
          'text-anchor': 'top',
          'text-padding': 4,
          'text-max-width': 9,
        },
        paint: {
          'text-color': '#244b5e',
          'text-halo-color': 'rgba(247, 242, 231, 0.88)',
          'text-halo-width': 1.2,
          'text-opacity': ['step', ['zoom'], ['case', ['any', ['==', ['get', 'type'], 'city'], ['==', ['get', 'capital'], 'yes']], 0.92, 0], 7, 0.9],
        },
      },
      {
        id: 'ohm-border-labels',
        type: 'symbol',
        source: 'open-historical-map',
        'source-layer': 'land_ohm_centroids',
        minzoom: 3,
        filter: ohmLayerFilter('ohm-border-labels', currentYear),
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name'], ''],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10.5, 8, 13.5],
          'text-letter-spacing': 0.06,
          'text-max-width': 10,
        },
        paint: {
          'text-color': '#553773',
          'text-halo-color': 'rgba(247, 242, 231, 0.85)',
          'text-halo-width': 1.4,
          'text-opacity': 0.85,
        },
      },
    ]
    for (const layer of layers) {
      if (!map.getLayer(layer.id)) map.addLayer(layer, 'corpus-uncertain-fill')
    }
  }, [styleReady, ohm.enabled, ohm.tileTemplate, ohm.minZoom, ohm.maxZoom])

  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    for (const layerId of OHM_LAYER_IDS) {
      if (map.getLayer(layerId)) map.setFilter(layerId, ohmLayerFilter(layerId, year))
    }
  }, [styleReady, ohm.enabled, ohm.tileTemplate, ohm.minZoom, ohm.maxZoom, year])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    setSourceData(map, 'corpus-uncertain-areas', uncertainAreaCollection(highlightPlace))
    setSourceData(map, 'corpus-highlight', highlightCollection(highlightPlace))
  }, [loaded, highlightPlace])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    setSourceData(map, 'reign-baseline', passive ? emptyCollection() : reignBaselineCollection(reignBaselineGeoJson))
  }, [loaded, passive, reignBaselineGeoJson])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    setSourceData(map, 'reign-pins', passive ? emptyCollection() : reignPinsCollection(reignPins))
  }, [loaded, passive, reignPins])

  // A requested camera move applies once, when the map is ready (and BEFORE journey GeoJSON
  // sources sync, so arrival jumps reach their target zoom before any tier data is pushed),
  // then reports its nonce so the parent can drop it: a stale request can never re-fly later.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !cameraRequest || passive) return
    if (appliedCameraNonce.current === cameraRequest.nonce) return
    appliedCameraNonce.current = cameraRequest.nonce
    const duration = reducedMotion ? 0 : 900
    if (cameraRequest.kind === 'camera') {
      const target = {
        center: [cameraRequest.camera.longitude, cameraRequest.camera.latitude] as [number, number],
        zoom: cameraRequest.camera.zoom,
        bearing: cameraRequest.camera.bearing ?? 0,
        pitch: cameraRequest.camera.pitch ?? 0,
      }
      if (cameraRequest.animate && duration > 0) map.easeTo({ ...target, duration })
      else map.jumpTo(target)
    } else if (cameraRequest.kind === 'focus') {
      focusBounds(map, cameraRequest, cameraRequest.arrival ? 0 : duration)
    } else {
      frameBounds(map, cameraRequest, cameraRequest.arrival ? 0 : duration)
    }
    onCameraRequestApplied?.(cameraRequest.nonce)
  }, [loaded, cameraRequest, reducedMotion, passive, onCameraRequestApplied])

  // The whole zoom the camera is at decides which of the journey's groupings is drawn
  // (journey-map.ts). It is read from the camera here, not left to each tile, so the coarser
  // grouping of the lower-zoom tiles at the canvas's edges never shows beside the finer one.
  const [journeyTier, setJourneyTier] = useState(() => journeyTierZoom(initialCameraRef.current.zoom))
  const [journeyZoomStep, setJourneyZoomStep] = useState(() => journeyQuarterZoom(initialCameraRef.current.zoom))
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const followZoom = () => {
      const z = map.getZoom()
      setJourneyTier(journeyTierZoom(z))
      setJourneyZoomStep(journeyQuarterZoom(z))
    }
    followZoom()
    map.on('zoom', followZoom)
    map.on('zoomend', followZoom)
    map.on('moveend', followZoom)
    const detachTileFlush = attachJourneyGeoJsonTileFlush(map as unknown as YearVectorMapLike)
    return () => {
      map.off('zoom', followZoom)
      map.off('zoomend', followZoom)
      map.off('moveend', followZoom)
      detachTileFlush()
    }
  }, [loaded])
  const journeyAtTier = useMemo(() => (journey ? journeyMapAtZoom(journey, journeyZoomStep) : null), [journey, journeyZoomStep])
  const journeyAtTierRef = useRef<JourneyMapTier | null>(journeyAtTier)
  journeyAtTierRef.current = journeyAtTier

  // The journey's collections come ready-made (journey-map.ts); null clears all three.
  // Skip pushing stale-tier data if the camera just jumped to another zoom tier on this commit.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const actualTier = journeyTierZoom(map.getZoom())
    const actualStep = journeyQuarterZoom(map.getZoom())
    if (actualTier !== journeyTier || actualStep !== journeyZoomStep) {
      setJourneyTier(actualTier)
      setJourneyZoomStep(actualStep)
      return
    }
    setSourceData(map, 'journey-lines', (journeyAtTier?.lines ?? emptyCollection()) as MapFeatureCollection)
    setSourceData(map, 'journey-arrows', (journeyAtTier?.arrows ?? emptyCollection()) as MapFeatureCollection)
    setSourceData(map, 'journey-markers', (journeyAtTier?.markers ?? emptyCollection()) as MapFeatureCollection)
  }, [loaded, journeyTier, journeyZoomStep, journeyAtTier])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    setSourceData(map, 'corpus-context-places', contextPlaceCollection(contextPlaces))
  }, [loaded, contextPlaces])

  // The journey's selected stop, read from the disc drawn for it.
  const selectedJourneyStop = useMemo(() => {
    const holder = journey?.markers.features.find((feature) => feature.properties.selected === true)
    return holder ? Number(holder.properties.firstStop) : null
  }, [journey])
  const shownSelectedStop = useRef(selectedJourneyStop)

  // A cleared journey takes its preview with it — no stale popup over the map. Walking on to
  // another stop (‹ ›, the list) moves a preview the reader pinned on the map to the new stop
  // and closes any other (preview-placement.ts). One still shown follows the grouping of the
  // zoom the camera reaches (a click flies there).
  useEffect(() => {
    const stopChanged = shownSelectedStop.current !== selectedJourneyStop
    shownSelectedStop.current = selectedJourneyStop
    setPopup((current) => {
      if (!current) return current
      const data = { journey, journeyPreview }
      if (stopChanged) {
        const follow = previewAfterStopChange({ stop: previewStop(current.target), pinned: current.pinned }, selectedJourneyStop)
        if (follow === 'close' || selectedJourneyStop === null) return null
        if (follow === 'move') {
          const target = selectedStopPreviewTarget(selectedJourneyStop, journeyAtTier, data)
          return target ? { ...current, target } : null
        }
      }
      if (!previewTargetStillExists(current.target, data)) return null
      const target = regroupedPreviewTarget(current.target, journeyAtTier, data)
      return target === current.target ? current : { ...current, target }
    })
  }, [journey, journeyPreview, journeyAtTier, selectedJourneyStop])

  useEffect(() => {
    if (!suppressPreviewPopup) return
    cancelExitTimer()
    lastReadyPopupRef.current = null
    setPopup(null)
  }, [suppressPreviewPopup])

  // Escape closes the preview wherever focus is, one dismissal per press. A preview pinned on
  // the map lies over the map and the details card, so from either of them (or from inside it)
  // Escape closes it before anything else: the stops card keeps its open stop for the next
  // press. From anywhere else it closes only when nothing used the key first. Focus inside the
  // preview goes back to the map.
  const popupOpen = !suppressPreviewPopup && popup !== null
  useEffect(() => {
    if (!popupOpen || passive) return
    const close = (event: KeyboardEvent) => {
      const inside = event.target instanceof Node && Boolean(popupBoxRef.current?.contains(event.target))
      event.preventDefault()
      closePopup(inside)
    }
    const handleFirst = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !popupRef.current?.pinned || !(event.target instanceof Element)) return
      const over = popupBoxRef.current?.contains(event.target)
        || containerRef.current?.contains(event.target)
        || event.target.closest('[data-atlas-panel]') !== null
      if (over) close(event)
    }
    const handleLast = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close(event)
    }
    window.addEventListener('keydown', handleFirst, true)
    window.addEventListener('keydown', handleLast)
    return () => {
      window.removeEventListener('keydown', handleFirst, true)
      window.removeEventListener('keydown', handleLast)
    }
    // closePopup only sets state and reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popupOpen, passive])

  // Measures the popup as drawn (and again whenever its content grows, as when the passage
  // text arrives or the hovered stop changes), before the browser paints it: its whole height,
  // also while it is cut to the room beside its disc and scrolls.
  const popupShown = Boolean(!suppressPreviewPopup && popup && popupXY)
  const popupTargetKey = popup?.target.key ?? null
  useLayoutEffect(() => {
    const box = popupBoxRef.current
    if (!popupShown || !box) {
      setPopupSize(null)
      return
    }
    const measure = () => {
      const card = box.firstElementChild?.firstElementChild ?? box.firstElementChild ?? box
      const width = box.offsetWidth
      const height = Math.max(box.offsetHeight, card.scrollHeight)
      setPopupSize((current) => (current && current.width === width && current.height === height ? current : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [popupShown, popupTargetKey])

  // The popup tracks its marker through every pan and zoom (projected each map move), along
  // with visible sibling marker positions so placement opens on a clear side when room allows.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !popup) {
      setPopupXY(null)
      return
    }
    const project = () => {
      const projected = map.project([popup.target.point[0], popup.target.point[1]])
      const canvas = map.getCanvas()
      const avoidPoints: PreviewPoint[] = []
      for (const feature of journeyAtTierRef.current?.markers.features ?? []) {
        const [lng, lat] = feature.geometry.coordinates
        if (lng === popup.target.point[0] && lat === popup.target.point[1]) continue
        const pt = map.project([lng, lat])
        if (pt.x >= -24 && pt.x <= canvas.clientWidth + 24 && pt.y >= -24 && pt.y <= canvas.clientHeight + 24) {
          avoidPoints.push({ x: pt.x, y: pt.y })
        }
      }
      setPopupXY({
        x: projected.x,
        y: projected.y,
        mapWidth: canvas.clientWidth,
        mapHeight: canvas.clientHeight,
        cover: mapCoverRef.current?.() ?? null,
        avoidPoints,
      })
    }
    project()
    map.on('move', project)
    map.on('resize', project)
    return () => {
      map.off('move', project)
      map.off('resize', project)
    }
    // A new mapCover means what covers the map may have changed (the card opened or folded).
  }, [loaded, popup, mapCover, journeyAtTier])

  // The feature card rides its click point through every pan and zoom, exactly as the
  // passage preview does, and only while its feature is still the selected one.
  const featureCardVisible = Boolean(
    !passive
    && featureCardAnchor
    && featureDetailState
    && featureDetailState.id !== null
    && featureDetailState.id === featureCardAnchor.featureId,
  )
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !featureCardVisible || !featureCardAnchor) {
      setFeatureCardXY(null)
      return
    }
    const project = () => {
      const projected = map.project([featureCardAnchor.point[0], featureCardAnchor.point[1]])
      setFeatureCardXY({ x: projected.x, y: projected.y })
    }
    project()
    map.on('move', project)
    map.on('resize', project)
    return () => {
      map.off('move', project)
      map.off('resize', project)
    }
  }, [loaded, featureCardVisible, featureCardAnchor])

  // Basemap recoloring is paint-only: applied as soon as the style is in place and again
  // whenever the chosen preset, laid-water toggle, photo foundation, or physical MVT binding changes.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    applyBasemapPaint(map, basemap.colors, engravedWaterOn)
  }, [styleReady, basemap, engravedWaterOn, physicalMvtActive])

  // Offline engraved coastal ripples and water-only cartographic graticule toggle cleanly
  // (and hide automatically whenever Satellite imagery is active).
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const rippleVisibility = coastalRipplesOn ? 'visible' : 'none'
    for (const layerId of COASTAL_RIPPLE_LAYER_IDS) {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', rippleVisibility)
    }
    const graticuleVisibility = graticuleOn ? 'visible' : 'none'
    for (const layerId of GRATICULE_LAYER_IDS) {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', graticuleVisibility)
    }
  }, [styleReady, coastalRipplesOn, graticuleOn, physicalMvtActive])

  // The installed land, coastline, lakes, and rivers arrive once per map life, asked for as soon
  // as the style is in place so the land follows the realm fills as closely as it can. A missing
  // historical-map resource (or a failed request) leaves the sources empty — no invented
  // landmass or waterways — and the credit line only appears when real data is on screen.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    let cancelled = false
    // The land counts as arrived once its new data has been cut into tiles and they are all in,
    // so the stand-in gives way in the same frame the land first draws.
    let landContentArrived = false
    const onLandData = (event: { sourceId?: string; sourceDataType?: string; isSourceLoaded?: boolean; tile?: unknown }) => {
      if (event.sourceId !== PHYSICAL_LAND_SOURCE_ID) return
      if (event.sourceDataType === 'content') landContentArrived = true
      else if (landContentArrived && event.tile !== undefined && event.isSourceLoaded) {
        map.off('sourcedata', onLandData)
        if (cancelled) return
        // Hidden right here, in the frame the land first draws, so the two never draw at once.
        if (map.getLayer(LAND_STAND_IN_LAYER_ID)) map.setLayoutProperty(LAND_STAND_IN_LAYER_ID, 'visibility', 'none')
        setPhysicalLandLoaded(true)
      }
    }
    ;(async () => {
      try {
        const response = await fetch(apiUrl('/api/atlas/world/physical'))
        if (!response.ok) {
          if (!cancelled) physicalCreditRef.current?.(null)
          return
        }
        const physical = await response.json() as WorldPhysicalResponse<MapFeatureCollection, AtlasCredit>
        if (cancelled || mapRef.current !== map) return
        const reportsFullMvt = physical.installed === true && hasFullPhysicalMvtLayers(physical.physicalTileLayers)
        if (reportsFullMvt) setPhysicalMvtLayers(true)
        // Clip the cartographic graticule strictly to open water using the installed land polygons
        // so zero parallels or meridians ever cross over land or historical realms.
        if ((physical.land?.features.length ?? 0) > 0) {
          setSourceData(
            map,
            GRATICULE_SOURCE_ID,
            clipGraticuleToWater(buildCartographicGraticuleGeoJson(15), physical.land) as unknown as MapFeatureCollection,
          )
        } else {
          setSourceData(map, GRATICULE_SOURCE_ID, emptyCollection())
        }
        // When the 5-layer MVT physical stack is active, land/coastline/lakes draw directly from
        // WORLD_SEA_SOURCE_ID; keep the GeoJSON population as fallback for older backends/fixtures.
        if (!reportsFullMvt && !physicalMvtLayersRef.current) {
          if ((physical.land?.features.length ?? 0) > 0) map.on('sourcedata', onLandData)
          setSourceData(map, PHYSICAL_LAND_SOURCE_ID, physical.land ?? emptyCollection())
          setSourceData(map, PHYSICAL_COASTLINE_SOURCE_ID, physical.coastline ?? emptyCollection())
          setSourceData(map, 'world-physical-lakes', physical.lakes ?? emptyCollection())
        }
        setSourceData(map, 'world-physical-rivers', physical.rivers ?? emptyCollection())
        setSourceData(map, 'world-marine-labels', physical.marineLabels ?? emptyCollection())
        setSourceData(map, 'world-lake-labels', physical.lakeLabels ?? emptyCollection())
        setSourceData(map, 'world-river-labels', physical.riverLabels ?? emptyCollection())
        physicalCreditRef.current?.(physical.installed && physical.credit ? physical.credit : null)
      } catch {
        // Honest absence: the physical sources stay empty, and a remount whose fetch fails
        // clears any credit an earlier successful load reported.
        if (!cancelled) physicalCreditRef.current?.(null)
      }
    })()
    return () => {
      cancelled = true
      map.off('sourcedata', onLandData)
    }
  }, [styleReady])

  // Where the painted sea's tiles are, asked as the map mounts: the answer is tiny, so the sea
  // shows in the same first frames as the realm fills it trims, never after the 7 MB physical
  // ground. No answer, or a ground that is not installed, keeps the painted sea hidden.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(apiUrl(WORLD_SEA_URL))
        const answer = response.ok ? await response.json() as WorldSeaResponse : null
        const tiles = seaTilesFromAnswer(answer)
        if (!cancelled) {
          setSeaTileTemplate(tiles)
          if (tiles && hasFullPhysicalMvtLayers(answer?.layers)) {
            setPhysicalMvtLayers(true)
          }
        }
      } catch {
        if (!cancelled) setSeaTileTemplate(null)
      } finally {
        if (!cancelled) setSeaAnswered(true)
      }
    })()
    return () => { cancelled = true }
  }, [])

  // The painted sea (and, when available, the exact-parity 5-layer MVT land, coastline, and
  // lakes stack) follows the installed ground's own tiles from the moment the style is in
  // place, trimming realm fills cleanly from their first frames; imagery hides the painted sea.
  const appliedSeaTiles = useRef<{ map: MapLibreMap; template: string } | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map || !map.getLayer(SEA_FILL_LAYER_ID)) return
    if (seaTileTemplate && (appliedSeaTiles.current?.map !== map || appliedSeaTiles.current.template !== seaTileTemplate)) {
      const source = map.getSource(WORLD_SEA_SOURCE_ID) as { setTiles?: (tiles: string[]) => void } | undefined
      source?.setTiles?.([absoluteApiUrl(seaTileTemplate)])
      appliedSeaTiles.current = { map, template: seaTileTemplate }
    }
    if (physicalMvtActive) {
      switchPhysicalLayersToVectorTiles(map)
    }
    map.setLayoutProperty(SEA_FILL_LAYER_ID, 'visibility', seaTileTemplate && !imageryVisible ? 'visible' : 'none')
  }, [styleReady, seaTileTemplate, imageryVisible, physicalMvtActive])

  // The painted sea's first tiles in: when the 5-layer MVT stack is active, land-fill draws
  // from those exact same tiles so physicalLandLoaded flips immediately; otherwise the land's
  // stand-in bridges the wait until the GeoJSON land arrives.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map || !seaTileTemplate || seaTilesLoaded) return
    const onSeaData = (event: { sourceId?: string; isSourceLoaded?: boolean; tile?: unknown }) => {
      if (event.sourceId !== WORLD_SEA_SOURCE_ID || event.tile === undefined || !event.isSourceLoaded) return
      if (physicalMvtActive) {
        if (map.getLayer(LAND_STAND_IN_LAYER_ID)) map.setLayoutProperty(LAND_STAND_IN_LAYER_ID, 'visibility', 'none')
        setPhysicalLandLoaded(true)
      } else {
        const standInVisible = landStandInVisible({ seaShown: !imageryVisible, seaTilesLoaded: true, landLoaded: physicalLandLoaded })
        if (standInVisible && map.getLayer(LAND_STAND_IN_LAYER_ID)) map.setLayoutProperty(LAND_STAND_IN_LAYER_ID, 'visibility', 'visible')
      }
      setSeaTilesLoaded(true)
    }
    map.on('sourcedata', onSeaData)
    return () => { map.off('sourcedata', onSeaData) }
  }, [styleReady, seaTileTemplate, seaTilesLoaded, imageryVisible, physicalLandLoaded, physicalMvtActive])

  // The land's stand-in shows between the painted sea's first tiles and the installed land.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map || !map.getLayer(LAND_STAND_IN_LAYER_ID)) return
    if (physicalMvtActive && seaTilesLoaded && !physicalLandLoaded) {
      setPhysicalLandLoaded(true)
    }
    const visible = landStandInVisible({
      seaShown: seaTileTemplate !== null && !imageryVisible,
      seaTilesLoaded,
      landLoaded: physicalLandLoaded,
    })
    map.setLayoutProperty(LAND_STAND_IN_LAYER_ID, 'visibility', visible ? 'visible' : 'none')
  }, [styleReady, seaTileTemplate, imageryVisible, seaTilesLoaded, physicalLandLoaded, physicalMvtActive])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const collection = selectionCollection(selectedFeatureId, selectedFeatureGeometry, scene, highlightPlace, selectedFeatureLabel)
    setSourceData(map, 'world-selection', collection)
    // While the selection names a point beside its ring, the place's own name steps aside, so
    // the name shows once and clear of the ring.
    const named = collection.features.find((feature) => feature.geometry.type === 'Point' && typeof feature.properties.name === 'string')
    const namedId = named && typeof named.properties.id === 'string' ? named.properties.id : null
    const namedName = named && typeof named.properties.name === 'string' ? named.properties.name : null
    const namedPoint = named ? coordinatePair(named.geometry.coordinates) : null
    const namedKey = namedId || namedName ? JSON.stringify([namedId, namedName, namedPoint]) : null
    if (namedSelectionKeyRef.current === namedKey) return
    namedSelectionKeyRef.current = namedKey
    // The same place drawn by another layer under the same name close by (a notable place, a
    // gazetteer place) gives way too; same-named places elsewhere keep their names.
    const hidden = namedKey ? selectedNameCondition(namedId, namedName, namedPoint) : null
    for (const layerId of OWN_NAME_LAYER_IDS) {
      const textField = OWN_NAME_TEXT_FIELDS[layerId]
      if (!map.getLayer(layerId) || textField === undefined) continue
      map.setLayoutProperty(layerId, 'text-field', (hidden ? withoutName(textField, hidden) : textField) as never)
    }
    // And so does the same place from the reader's books.
    if (map.getLayer('context-places-labels')) {
      const bookPlace = namedName && namedPoint ? selectedNameCondition(null, namedName, namedPoint) : null
      map.setLayoutProperty('context-places-labels', 'text-field', (bookPlace ? ['case', bookPlace, '', ['get', 'name']] : ['get', 'name']) as never)
    }
  }, [loaded, selectedFeatureId, selectedFeatureGeometry, scene, highlightPlace, selectedFeatureLabel])

  // A selected realm, country or land-use region (plus any secondary multi-crown realms in
  // Reign Mode) is lit from its own fill's tiles, and its canonical geometry then stays undrawn
  // so the two never disagree at the coast.
  const secondarySelectionKey = secondarySelectedFeatureIds?.join('\u0000') ?? ''
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const selected = tileSelectionTarget(selectedFeatureId)
    for (const target of TILE_SELECTION_TARGETS) {
      const filter = tileSelectionFilterForTarget(target, selectedFeatureId, secondarySelectedFeatureIds)
      for (const layerId of [target.tintLayerId, target.haloLayerId]) {
        if (map.getLayer(layerId)) map.setFilter(layerId, filter)
      }
    }
    for (const layerId of ['selection-fill-tint', 'selection-fill-halo']) {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', selected ? 'none' : 'visible')
    }
    // secondarySelectionKey tracks secondarySelectedFeatureIds by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleReady, selectedFeatureId, secondarySelectionKey])

  // Warm adjacent reign years' visible vector tiles into the browser HTTP cache and server RAM
  // cache while the map is idle so stepping between reigns or border snapshots paints instantly.
  const prefetchedTileUrlsRef = useRef<Map<string, number>>(new Map())
  const prefetchYearsKey = prefetchYears?.join(',') ?? ''
  const prefetchTerritoriesOn = isWorldLayerVisible('territories', layerVisibility)
  const prefetchSettlementsOn = isWorldLayerVisible('settlements', layerVisibility)
  useEffect(() => {
    const map = mapRef.current
    if (passive || !styleReady || !map || !prefetchYears || prefetchYears.length === 0) return
    if (!prefetchTerritoriesOn && !prefetchSettlementsOn) return
    let active = true
    let timer: number | null = null
    let controller: AbortController | null = null
    let waitingIdle = false

    const cancelPending = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
      if (controller) {
        controller.abort()
        controller = null
      }
    }

    const runPrefetch = () => {
      timer = null
      if (!active) return
      const mapBounds = map.getBounds()
      if (!mapBounds) return
      const bounds = {
        west: mapBounds.getWest(),
        south: mapBounds.getSouth(),
        east: mapBounds.getEast(),
        north: mapBounds.getNorth(),
      }
      const urls = buildPrefetchTileUrls(
        bounds,
        map.getZoom(),
        prefetchYears,
        year,
        { territories: prefetchTerritoriesOn, settlements: prefetchSettlementsOn },
      )
      const now = Date.now()
      const warmed = prefetchedTileUrlsRef.current
      const pending = urls.filter((url) => {
        const lastWarmed = warmed.get(url)
        return lastWarmed === undefined || now - lastWarmed > PREFETCH_CACHE_TTL_MS
      })
      if (pending.length === 0) return
      controller?.abort()
      const nextController = new AbortController()
      controller = nextController
      let cursor = 0
      const worker = async () => {
        while (active && !nextController.signal.aborted) {
          const index = cursor
          cursor += 1
          if (index >= pending.length) return
          const url = pending[index]
          try {
            const response = await fetch(url, { signal: nextController.signal, priority: 'low' } as RequestInit)
            if (response.ok) {
              if (warmed.size >= PREFETCH_CACHE_MAX_ENTRIES) {
                const oldest = warmed.keys().next().value
                if (oldest !== undefined) warmed.delete(oldest)
              }
              warmed.set(url, Date.now())
            }
          } catch {
            // Silently ignore aborts or offline errors during speculative prefetching.
          }
        }
      }
      const workers = Math.min(PREFETCH_CONCURRENCY, pending.length)
      for (let slot = 0; slot < workers; slot += 1) void worker()
    }

    const scheduleAfterDebounce = () => {
      waitingIdle = false
      if (!active) return
      cancelPending()
      timer = window.setTimeout(runPrefetch, PREFETCH_DEBOUNCE_MS)
    }

    const scheduleWhenIdle = () => {
      if (!active) return
      cancelPending()
      if (map.loaded() && !map.isMoving()) {
        timer = window.setTimeout(runPrefetch, PREFETCH_DEBOUNCE_MS)
        return
      }
      if (!waitingIdle) {
        waitingIdle = true
        map.once('idle', scheduleAfterDebounce)
      }
    }

    scheduleWhenIdle()
    map.on('moveend', scheduleWhenIdle)
    return () => {
      active = false
      cancelPending()
      map.off('moveend', scheduleWhenIdle)
      if (waitingIdle) map.off('idle', scheduleAfterDebounce)
    }
    // prefetchYearsKey tracks prefetchYears by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passive, styleReady, year, prefetchYearsKey, prefetchTerritoriesOn, prefetchSettlementsOn])

  // Layer choices, strengths and blends apply as soon as the style is in place, before the
  // first tiles draw, so the map never opens at another strength or with a hidden layer showing.
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    for (const group of WORLD_LAYER_GROUPS) {
      const disabledForEarth = group.id === 'landuse' || group.id === 'biomes' || group.id === 'periodlanduse'
      const chosen = !disabledForEarth && isWorldLayerVisible(group.id, layerVisibility)
      for (const layerId of group.layerIds) {
        const visible = chosen && (groundReady || !GROUND_BOUND_LAYER_IDS.has(layerId))
        map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none')
      }
    }
  }, [styleReady, layerVisibility, groundReady])

  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    for (const [layerId, bindings] of Object.entries(WORLD_LAYER_OPACITY_BINDINGS) as [WorldLayerId, (typeof WORLD_LAYER_OPACITY_BINDINGS)[WorldLayerId]][]) {
      const strength = layerOpacity[layerId] ?? 1
      const blend = layerBlends?.[layerId] ?? 'tint'
      for (const binding of bindings) {
        if (!map.getLayer(binding.layerId)) continue
        if (binding.layerId === 'territories-fill') {
          map.setPaintProperty(binding.layerId, binding.property, territoryFillOpacityExpression(binding.base, strength, blend) as never)
        } else if (binding.layerId === 'territories-outline') {
          map.setPaintProperty(binding.layerId, binding.property, territoryOutlineOpacity(strength, blend) as never)
        } else {
          map.setPaintProperty(binding.layerId, binding.property, bindingOpacity(binding, strength, blend) as never)
        }
      }
    }
    if (map.getLayer('territories-outline-casing')) {
      const strength = layerOpacity.territories ?? 1
      const blend = layerBlends?.territories ?? 'tint'
      map.setPaintProperty(
        'territories-outline-casing',
        'line-opacity',
        territoryOutlineCasingOpacity(strength, blend, isDarkGroundHex(basemap.colors.land)) as never,
      )
    }
  }, [styleReady, layerOpacity, layerBlends, basemap])

  // The per-layer blend recipes over the fixed paint bases: realms, land-use palette, and
  // point layers' accents re-derive purely as static GPU paint properties whenever the
  // basemap preset or layer blend changes (never on pan, zoom, or tile arrival).
  useEffect(() => {
    const map = mapRef.current
    if (!styleReady || !map) return
    const ground = basemap.colors.land
    const territoryOptions = {
      blend: layerBlends?.territories ?? 'tint',
      groundHex: ground,
      inkHex: basemap.colors.markInk,
      paperHex: basemap.colors.markPaper,
      unpaintedColor: UNPAINTED_REALM,
    }
    if (map.getLayer('territories-fill')) {
      map.setPaintProperty('territories-fill', 'fill-color', territoryFillColorExpression(territoryOptions) as never)
    }
    if (map.getLayer('territories-outline-casing')) {
      map.setPaintProperty('territories-outline-casing', 'line-color', territoryOutlineCasingColorExpression(territoryOptions) as never)
    }
    if (map.getLayer('territories-outline')) {
      map.setPaintProperty('territories-outline', 'line-color', territoryOutlineColorExpression(territoryOptions) as never)
    }
    const landUseBlend = layerBlends?.landuse ?? 'tint'
    if (map.getLayer('landuse-fill')) {
      map.setPaintProperty('landuse-fill', 'fill-color', [
        'match', ['get', 'dominantUse'],
        'foraging', blendLayerColor('#2f9a68', landUseBlend, ground),
        'extensiveAgriculture', blendLayerColor('#d4a02a', landUseBlend, ground),
        'intensiveAgriculture', blendLayerColor('#e85a32', landUseBlend, ground),
        'pastoralism', blendLayerColor('#a45ec4', landUseBlend, ground),
        'mixed', blendLayerColor('#b08a3c', landUseBlend, ground),
        blendLayerColor('#5c6b62', landUseBlend, ground),
      ] as never)
    }
    const activityBlend = layerBlends?.activity ?? 'tint'
    // The traces' dotted areas in the preset's trace ink, with the layer's blend worked in.
    const traces = traceAreaImage(blendLayerColor(traceInkFor(traceColor, basemap.colors.traceInk), activityBlend, ground))
    if (map.hasImage(TRACE_AREA_IMAGE_ID)) map.removeImage(TRACE_AREA_IMAGE_ID)
    map.addImage(TRACE_AREA_IMAGE_ID, traces.image, { pixelRatio: traces.pixelRatio })
    const settlementInk = blendLayerColor(basemap.colors.markInk, layerBlends?.settlements ?? 'tint', ground)
    const placeInk = blendLayerColor(basemap.colors.markInk, layerBlends?.landmarks ?? 'tint', ground)
    applyMarkColors(map, basemap.colors, settlementInk, placeInk)
  }, [styleReady, layerBlends, basemap, traceColor])

  // Today's borders: a quiet admin-0 reference line, off in historical years unless
  // the reader asks, on in the present-day view.
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !map.getLayer(BORDERS_TODAY_LAYER_ID)) return
    map.setLayoutProperty(BORDERS_TODAY_LAYER_ID, 'visibility', modernBordersVisible ? 'visible' : 'none')
  }, [loaded, modernBordersVisible])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !passive || !syncCamera) return
    map.jumpTo({ center: [syncCamera.longitude, syncCamera.latitude], zoom: syncCamera.zoom, bearing: syncCamera.bearing ?? 0, pitch: syncCamera.pitch ?? 0 })
  }, [loaded, passive, syncCamera])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const map = mapRef.current
    if (!map) return
    // Working the map from the keyboard shows which place Enter opens.
    if (!keyboardFocusedRef.current) {
      keyboardFocusedRef.current = true
      updateKeyboardFocusRef.current()
    }
    const duration = reducedMotion ? 0 : 260
    switch (event.key) {
      case 'ArrowLeft':
        map.panBy([-80, 0], { duration })
        break
      case 'ArrowRight':
        map.panBy([80, 0], { duration })
        break
      case 'ArrowUp':
        map.panBy([0, -80], { duration })
        break
      case 'ArrowDown':
        map.panBy([0, 80], { duration })
        break
      case '+':
      case '=':
        zoomMapBy(map, 1, zoomCentreRef.current?.() ?? null, duration)
        break
      case '-':
      case '_':
        zoomMapBy(map, -1, zoomCentreRef.current?.() ?? null, duration)
        break
      case 'Enter': {
        const canvas = map.getCanvas()
        const centerX = canvas.clientWidth / 2
        const centerY = canvas.clientHeight / 2
        const picked = pickRenderedInteraction(
          map,
          { x: centerX, y: centerY },
          6,
          pickLayersRef.current.mapLens,
          pickLayersRef.current.layerVisibility,
          pickLayersRef.current.layerOpacity,
          { journeyHitRadius: 6, includeJourneyNames: false },
        )
        // Enter with nothing under the center is a no-op; only an explicit Escape (or clicking
        // empty map) clears the selection.
        if (picked) {
          if (picked.resolveAtPoint) {
            const at = map.unproject([centerX, centerY])
            callbacksRef.current.onResolveBiomeAt?.(at.lng, at.lat)
            break
          }
          const feature = picked.primary.value
          const at = map.unproject([centerX, centerY])
          deliverSelection(feature, callbacksRef.current, mapSelectionContext(picked, at.lng, at.lat))
          // A journey marker also opens its pinned preview, with keyboard focus moved onto
          // "Go to text" so the popup is reachable without a pointer.
          const target = !suppressPreviewPopupRef.current && PREVIEW_LAYER_IDS.includes(feature.layer.id)
            ? previewTargetForFeature(feature, previewDataRef.current)
            : null
          setPopup((current) => (target ? { target, pinned: true, focusSignal: (current?.focusSignal ?? 0) + 1 } : null))
          // A world feature selected from the keyboard anchors its card at the map center —
          // the same spot the Enter pick just examined.
          const center = map.getCenter()
          featureCardHandlerRef.current(feature, [center.lng, center.lat], picked.alsoHere.length)
        }
        break
      }
      case 'Escape':
        // Escape closes the preview first (returning focus to the map), then a second Escape
        // clears the selection — one dismissal per press, never both at once.
        if (!suppressPreviewPopupRef.current && popupRef.current) {
          closePopup(true)
          break
        }
        if (pickLayersRef.current.mapLens === 'landscapes') {
          callbacksRef.current.onMapLensChange?.('history')
          break
        }
        callbacksRef.current.onSelectFeature(null, null)
        break
      default:
        return
    }
    event.preventDefault()
  }

  const popupPlaced = popupXY ? popupPlacement(popupXY, popupSize) : null
  const activePopup = !suppressPreviewPopup && popup && popupXY && popupPlaced
    ? { target: popup.target, pinned: popup.pinned, focusSignal: popup.focusSignal, placed: popupPlaced }
    : null

  // Keep the latest measured popup snapshot so closing transitions the exact same DOM node
  // smoothly out over PREVIEW_EXIT_MS (strictly pointer-events-none) without any unmount flash.
  if (activePopup?.placed.ready) {
    lastReadyPopupRef.current = { target: activePopup.target, placed: activePopup.placed }
  } else if (suppressPreviewPopup || reducedMotion || (activePopup && !activePopup.placed.ready && popupSize !== null)) {
    lastReadyPopupRef.current = null
  }

  const activePopupKey = activePopup?.placed.ready ? activePopup.target.key : null
  const isPopupExiting = !activePopup && !suppressPreviewPopup && !reducedMotion && lastReadyPopupRef.current !== null

  useEffect(() => {
    if (!activePopupKey) {
      setPopupEnteredKey(null)
      return
    }
    cancelExitTimer()
    if (reducedMotion) {
      setPopupEnteredKey(activePopupKey)
      return
    }
    setPopupEnteredKey(null)
    let raf2: number | null = null
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setPopupEnteredKey(activePopupKey)
      })
    })
    return () => {
      window.cancelAnimationFrame(raf1)
      if (raf2 !== null) window.cancelAnimationFrame(raf2)
    }
  }, [activePopupKey, reducedMotion])

  useEffect(() => {
    if (!isPopupExiting) {
      cancelExitTimer()
      return
    }
    cancelExitTimer()
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      lastReadyPopupRef.current = null
      setExitCompleteTick((tick) => tick + 1)
    }, PREVIEW_EXIT_MS + 10)
    return cancelExitTimer
  }, [isPopupExiting])

  const displayedPopup = activePopup
    ? {
        target: activePopup.target,
        pinned: activePopup.pinned,
        focusSignal: activePopup.focusSignal,
        placed: activePopup.placed,
        isExiting: false,
        phase: (!activePopup.placed.ready
          ? 'entering'
          : (reducedMotion || popupEnteredKey === activePopup.target.key ? 'open' : 'entering')) as 'entering' | 'open' | 'exiting',
      }
    : isPopupExiting && lastReadyPopupRef.current
      ? {
          target: lastReadyPopupRef.current.target,
          pinned: false,
          focusSignal: 0,
          placed: lastReadyPopupRef.current.placed,
          isExiting: true,
          phase: 'exiting' as const,
        }
      : null

  return (
    <div
      className={mergeClassNames('atlas-map-frame relative min-h-[max(22rem,55dvh)] overflow-hidden lg:min-h-[22rem]', className)}
      style={{ backgroundColor: basemap.colors.skyColor }}
    >
      {!passive ? <p id={keysNoteId} className="sr-only">
        Interactive world history map. Use the arrow keys to pan, the plus and minus keys to zoom, Enter
        to select the feature at the center of the map; a city or place there is ringed with a dashed line. Open ground currently selects {mapLens === 'landscapes' ? 'ecoregions' : 'historical realms'}.
        Escape {mapLens === 'landscapes' ? 'returns to historical realm selection' : 'clears the selection'}. Selecting a
        numbered journey marker with Enter also opens its text preview and moves focus to its Go to text
        button; Escape closes the preview first. Everything shown on the map is also in the List
        view. {mapArtDescription ? `${mapArtDescription} The art is not a click target.` : ''}
      </p> : null}
      {/* Explicit h/w rather than absolute+inset: maplibre stamps its own
          .maplibregl-map class on this container, whose stylesheet forces
          position: relative and would zero an inset-sized box. Its keyboard focus ring is drawn
          on a layer above the map's canvas, which would otherwise paint over it. */}
      <div
        ref={containerRef}
        role={passive ? undefined : 'application'}
        aria-hidden={passive || undefined}
        aria-label={passive ? undefined : 'World history map'}
        aria-describedby={passive ? undefined : keysNoteId}
        tabIndex={passive ? -1 : 0}
        onKeyDown={passive ? undefined : handleKeyDown}
        onFocus={passive ? undefined : (event) => {
          if (event.target !== event.currentTarget) return
          keyboardFocusedRef.current = event.currentTarget.matches(':focus-visible')
          updateKeyboardFocusRef.current()
        }}
        onBlur={passive ? undefined : (event) => {
          // Focus moving between the map and its own canvas keeps the ring.
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
          keyboardFocusedRef.current = false
          updateKeyboardFocusRef.current()
        }}
        onPointerDown={passive ? undefined : () => {
          if (!keyboardFocusedRef.current) return
          keyboardFocusedRef.current = false
          updateKeyboardFocusRef.current()
        }}
        className="h-full min-h-[inherit] w-full outline-none after:pointer-events-none after:absolute after:inset-0 after:z-10 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-study-accent"
      />
      {displayedPopup ? (
        <div
          ref={popupBoxRef}
          data-preview-phase={displayedPopup.phase}
          className={mergeClassNames(
            'absolute left-0 top-0 z-20',
            displayedPopup.pinned && !displayedPopup.isExiting
              ? 'pointer-events-auto'
              : 'pointer-events-none',
          )}
          style={displayedPopup.placed.style}
        >
          <div style={previewMotionStyle(displayedPopup.placed.side, displayedPopup.phase, reducedMotion)}>
            <PassagePreviewPopup
              target={displayedPopup.target}
              pinned={displayedPopup.pinned}
              focusSignal={displayedPopup.focusSignal}
              maxHeight={displayedPopup.placed.maxHeight}
              onClose={() => closePopup(true)}
              onOpenReading={onOpenReading}
            />
          </div>
        </div>
      ) : null}
      {featureCardVisible && featureCardAnchor && featureCardXY && featureDetailState ? (
        <div
          className="absolute top-0 left-0 z-20"
          style={{
            transform: featureCardXY.y > 240
              ? `translate(${Math.round(featureCardXY.x)}px, ${Math.round(featureCardXY.y - 16)}px) translate(-50%, -100%)`
              : `translate(${Math.round(featureCardXY.x)}px, ${Math.round(featureCardXY.y + 18)}px) translateX(-50%)`,
          }}
        >
          <FeatureCard
            name={featureCardAnchor.name}
            hint={featureCardAnchor.hint}
            description={featureDetailState.description}
            loading={featureDetailState.loading}
            failed={featureDetailState.failed}
            alsoHereCount={featureCardAnchor.alsoHereCount}
            onOpenDetails={onOpenFeatureDetails}
          />
        </div>
      ) : null}
      {!passive && groundHover ? (
        <div
          role="status"
          className="pointer-events-none absolute top-0 left-0 z-10 max-w-64 rounded-md bg-study-elevated/94 px-2.5 py-1.5 shadow-md inset-ring inset-ring-study-ink/10 backdrop-blur transition-opacity duration-150 motion-reduce:transition-none"
          style={{ transform: hoverCardTransform(groundHover, containerRef.current) }}
        >
          <div className="flex items-center gap-2">
            {groundHover.image ? <img src={groundHover.image} alt="" width={40} height={40} className="size-10 shrink-0 object-contain" /> : null}
            <div className="min-w-0">
              <p className="truncate text-style-meta font-medium text-study-ink">{groundHover.name}</p>
              <p className="text-style-meta text-study-muted">{groundHover.kind}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// ---- Multi-surface custom world renderer (planar-bounds & non-Earth spherical-lonlat) ----

interface CustomSurfacePalette {
  water: string
  land: string
  coast: string
  grid: string
  ink: string
  halo: string
  accent: string
  route: string
  dark: boolean
}

function resolveCustomSurfacePalette(
  surface: InstalledWorldSurface,
  basemap: WorldBasemapStyle,
  uiThemeIsDark = false,
): CustomSurfacePalette {
  const presets = surface.stylePresets ?? []
  const basemapIsDark = isDarkGroundHex(basemap.colors.land) || (uiThemeIsDark && basemap.id !== 'daylight')
  const darkPreset = presets.find((entry) => entry.groundHex && isDarkGroundHex(entry.groundHex))
  const lightPreset = presets.find((entry) => !entry.groundHex || !isDarkGroundHex(entry.groundHex))
  const preset = basemapIsDark ? (darkPreset ?? presets[0]) : (lightPreset ?? presets[0])
  if (surface.kind === 'celestial-overview') {
    const water = basemapIsDark ? '#0b1018' : (preset?.waterHex ?? '#111824')
    const land = preset?.groundHex ?? '#1b2636'
    return {
      water,
      land,
      coast: '#4d6785',
      grid: 'rgba(182, 206, 232, 0.16)',
      ink: preset?.inkHex ?? '#f1ece0',
      halo: 'rgba(11, 16, 24, 0.92)',
      accent: preset?.accentHex ?? '#d47a52',
      route: '#8db4d8',
      dark: true,
    }
  }
  if (surface.kind === 'structure') {
    if (basemapIsDark) {
      return {
        water: darkPreset?.waterHex ?? '#121519',
        land: darkPreset?.groundHex ?? '#22272e',
        coast: darkPreset?.inkHex ?? '#8c99a8',
        grid: 'rgba(218, 224, 230, 0.12)',
        ink: darkPreset?.inkHex ?? '#f0ebe0',
        halo: 'rgba(18, 21, 25, 0.92)',
        accent: darkPreset?.accentHex ?? '#d47a52',
        route: '#c2a878',
        dark: true,
      }
    }
    return {
      water: lightPreset?.waterHex ?? '#e7dfd0',
      land: lightPreset?.groundHex ?? '#f6f0e2',
      coast: lightPreset?.inkHex ?? '#4e4133',
      grid: 'rgba(42, 33, 24, 0.11)',
      ink: lightPreset?.inkHex ?? '#2a2118',
      halo: 'rgba(246, 240, 226, 0.92)',
      accent: lightPreset?.accentHex ?? '#95421d',
      route: '#6a533c',
      dark: false,
    }
  }
  if (basemapIsDark) {
    if (darkPreset) {
      return {
        water: darkPreset.waterHex ?? basemap.colors.water,
        land: darkPreset.groundHex ?? basemap.colors.land,
        coast: darkPreset.inkHex ?? basemap.colors.coastInk,
        grid: 'rgba(243, 239, 230, 0.16)',
        ink: darkPreset.inkHex ?? basemap.colors.territoryLabel,
        halo: 'rgba(14, 10, 10, 0.92)',
        accent: darkPreset.accentHex ?? basemap.colors.corpusAccent,
        route: '#e5c07b',
        dark: true,
      }
    }
    return {
      water: basemap.colors.water,
      land: basemap.colors.land,
      coast: basemap.colors.coastInk,
      grid: 'rgba(243, 239, 230, 0.14)',
      ink: basemap.colors.territoryLabel,
      halo: basemap.colors.territoryLabelHalo,
      accent: basemap.colors.corpusAccent,
      route: '#c8b698',
      dark: true,
    }
  }
  const water = preset?.waterHex ?? basemap.colors.water
  const land = preset?.groundHex ?? basemap.colors.land
  const dark = isDarkGroundHex(land)
  return {
    water,
    land,
    coast: preset?.inkHex ?? basemap.colors.coastInk,
    grid: dark ? 'rgba(243, 239, 230, 0.14)' : 'rgba(42, 33, 24, 0.13)',
    ink: preset?.inkHex ?? basemap.colors.territoryLabel,
    halo: dark ? 'rgba(16, 20, 24, 0.9)' : 'rgba(247, 242, 228, 0.92)',
    accent: preset?.accentHex ?? basemap.colors.corpusAccent,
    route: dark ? '#b8c8d8' : '#6f5841',
    dark,
  }
}

function buildPlanarFrameAndGridGeoJson(surface: InstalledWorldSurface): {
  frame: MapFeatureCollection
  grid: MapFeatureCollection
} {
  if (surface.spatial.crs !== 'planar-bounds') {
    const gridFeatures: MapFeature[] = []
    for (let lon = -150; lon <= 180; lon += 30) {
      gridFeatures.push({
        type: 'Feature',
        id: `graticule-lon-${lon}`,
        geometry: { type: 'LineString', coordinates: [[lon, -80], [lon, 0], [lon, 80]] },
        properties: { kind: 'grid' },
      })
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const coords: [number, number][] = []
      for (let lon = -180; lon <= 180; lon += 15) coords.push([lon, lat])
      gridFeatures.push({
        type: 'Feature',
        id: `graticule-lat-${lat}`,
        geometry: { type: 'LineString', coordinates: coords },
        properties: { kind: 'grid' },
      })
    }
    return { frame: emptyCollection(), grid: { type: 'FeatureCollection', features: gridFeatures } }
  }

  const spatial = surface.spatial
  const [minX, minY, maxX, maxY] = spatial.bounds
  const p00 = planarToMapCoords(minX, minY, spatial)
  const p10 = planarToMapCoords(maxX, minY, spatial)
  const p11 = planarToMapCoords(maxX, maxY, spatial)
  const p01 = planarToMapCoords(minX, maxY, spatial)

  const frame: MapFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'planar-bounds-frame',
        geometry: { type: 'LineString', coordinates: [p00, p10, p11, p01, p00] },
        properties: { kind: 'frame' },
      },
    ],
  }

  const divisions = 6
  const gridFeatures: MapFeature[] = []
  for (let i = 1; i < divisions; i += 1) {
    const x = minX + ((maxX - minX) * i) / divisions
    gridFeatures.push({
      type: 'Feature',
      id: `planar-grid-x-${i}`,
      geometry: {
        type: 'LineString',
        coordinates: [planarToMapCoords(x, minY, spatial), planarToMapCoords(x, maxY, spatial)],
      },
      properties: { kind: 'grid' },
    })
    const y = minY + ((maxY - minY) * i) / divisions
    gridFeatures.push({
      type: 'Feature',
      id: `planar-grid-y-${i}`,
      geometry: {
        type: 'LineString',
        coordinates: [planarToMapCoords(minX, y, spatial), planarToMapCoords(maxX, y, spatial)],
      },
      properties: { kind: 'grid' },
    })
  }
  return { frame, grid: { type: 'FeatureCollection', features: gridFeatures } }
}

function buildCustomPortalsGeoJson(
  portals: readonly WorldSurfacePortal[],
  surface: InstalledWorldSurface,
): MapFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: portals.map((portal) => ({
      type: 'Feature',
      id: `portal:${portal.portalId}`,
      geometry: {
        type: 'Point',
        coordinates: surfaceCoordsToMapCoords(portal.fromPosition, surface.spatial),
      },
      properties: {
        id: `portal:${portal.portalId}`,
        portalId: portal.portalId,
        name: portal.label,
        label: `${portal.label} ↗`,
        kind: 'portal',
        targetSurfaceId: portal.targetSurfaceId,
        targetSurfaceTitle: portal.targetSurfaceTitle ?? portal.targetSurfaceId,
        targetLevelId: portal.targetLevelId ?? '',
      },
    })),
  }
}

function customPolityColorExpression(): unknown {
  const paletteMatch: unknown[] = ['match', ['coalesce', ['get', 'colorIndex'], 0]]
  TERRITORY_PALETTE.forEach((entry, index) => {
    paletteMatch.push(index, entry.hex)
  })
  paletteMatch.push(TERRITORY_PALETTE[0].hex)
  return ['coalesce', ['get', 'colorHex'], ['get', 'color'], paletteMatch]
}

function buildCustomSurfaceStyle(
  surface: InstalledWorldSurface,
  palette: CustomSurfacePalette,
  colors: WorldBasemapColors,
): StyleSpecification {
  const isPlanar = surface.spatial.crs === 'planar-bounds'
  const showRipples = surface.craft?.coastalRipples === true && surface.kind !== 'celestial-overview' && surface.kind !== 'structure'

  const style: StyleSpecification = {
    version: 8,
    glyphs: MAP_GLYPHS_URL,
    projection: isPlanar
      ? { type: 'mercator' }
      : { type: ['interpolate', ['linear'], ['zoom'], GLOBE_UNROLL_ZOOMS[0], 'vertical-perspective', GLOBE_UNROLL_ZOOMS[1], 'mercator'] },
    ...(isPlanar
      ? {}
      : {
          sky: {
            'sky-color': palette.dark ? '#070b12' : colors.skyColor,
            'horizon-color': palette.dark ? '#172336' : colors.horizonColor,
            'fog-color': palette.dark ? '#0c131d' : colors.fogColor,
            'sky-horizon-blend': 0.55,
            'horizon-fog-blend': 0.7,
            'fog-ground-blend': 0.45,
            'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4.5, 0.75, 6, 0],
          },
        }),
    sources: {
      'custom-frame': emptyGeojsonSource(),
      'custom-grid': emptyGeojsonSource(),
      'custom-land': emptyGeojsonSource(),
      'custom-floorplan': emptyGeojsonSource(),
      'custom-environment': emptyGeojsonSource(),
      'custom-polities': emptyGeojsonSource(),
      'custom-detail-network': emptyGeojsonSource(),
      'custom-traces': emptyGeojsonSource(),
      'custom-settlements': emptyGeojsonSource(),
      'custom-sites': emptyGeojsonSource(),
      'custom-portals': emptyGeojsonSource(),
      'journey-lines': emptyGeojsonSource(),
      'journey-arrows': emptyGeojsonSource(),
      'journey-markers': emptyGeojsonSource(),
    },
    layers: [
      { id: 'custom-background', type: 'background', paint: { 'background-color': palette.water } },
      {
        id: 'custom-water-lines',
        type: 'background',
        layout: { visibility: 'none' },
        paint: { 'background-color': palette.water, 'background-opacity': 0.42 },
      },
      {
        id: 'custom-grid-lines',
        type: 'line',
        source: 'custom-grid',
        layout: { visibility: surface.craft?.graticule || Boolean(surface.semanticLayerSlots?.['reference-frame']) ? 'visible' : 'none' },
        paint: { 'line-color': palette.grid, 'line-width': 1, 'line-dasharray': [3, 3] },
      },
      {
        id: 'custom-frame-border',
        type: 'line',
        source: 'custom-frame',
        paint: { 'line-color': palette.coast, 'line-width': 1.5, 'line-opacity': 0.45 },
      },
      {
        id: 'custom-land-ripple-outer',
        type: 'line',
        source: 'custom-land',
        layout: { visibility: showRipples ? 'visible' : 'none' },
        paint: { 'line-color': palette.coast, 'line-width': 9, 'line-opacity': 0.08, 'line-blur': 2 },
      },
      {
        id: 'custom-land-ripple-inner',
        type: 'line',
        source: 'custom-land',
        layout: { visibility: showRipples ? 'visible' : 'none' },
        paint: { 'line-color': palette.coast, 'line-width': 4, 'line-opacity': 0.14 },
      },
      {
        id: 'custom-land-fill',
        type: 'fill',
        source: 'custom-land',
        paint: { 'fill-color': palette.land, 'fill-opacity': 1 },
      },
      {
        id: 'custom-land-outline',
        type: 'line',
        source: 'custom-land',
        paint: { 'line-color': palette.coast, 'line-width': 1.5, 'line-opacity': 0.72 },
      },
      {
        id: 'custom-floorplan-fill',
        type: 'fill',
        source: 'custom-floorplan',
        paint: { 'fill-color': palette.land, 'fill-opacity': 0.94 },
      },
      {
        id: 'custom-floorplan-outline',
        type: 'line',
        source: 'custom-floorplan',
        paint: { 'line-color': palette.coast, 'line-width': 2.2, 'line-opacity': 0.85 },
      },
      {
        id: 'custom-environment-fill',
        type: 'fill',
        source: 'custom-environment',
        paint: { 'fill-color': customPolityColorExpression() as never, 'fill-opacity': 0.28 },
      },
      {
        id: 'custom-polities-fill',
        type: 'fill',
        source: 'custom-polities',
        paint: {
          'fill-color': customPolityColorExpression() as never,
          'fill-opacity': palette.dark ? 0.34 : 0.44,
        },
      },
      {
        id: 'custom-polities-outline-casing',
        type: 'line',
        source: 'custom-polities',
        paint: {
          'line-color': palette.dark ? 'rgba(245, 240, 228, 0.45)' : 'rgba(250, 244, 228, 0.72)',
          'line-width': 3.4,
        },
      },
      {
        id: 'custom-polities-outline',
        type: 'line',
        source: 'custom-polities',
        paint: {
          'line-color': palette.dark ? '#e6ddc8' : '#3a2d21',
          'line-width': 1.4,
          'line-opacity': 0.82,
        },
      },
      {
        id: 'custom-detail-network-casing',
        type: 'line',
        source: 'custom-detail-network',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.halo,
          'line-width': ['+', ['coalesce', ['get', 'strokeWidth'], surface.kind === 'structure' ? 2.2 : 1.7], 2.2] as never,
          'line-opacity': 0.7,
        },
      },
      {
        id: 'custom-detail-network-line',
        type: 'line',
        source: 'custom-detail-network',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['coalesce', ['get', 'colorHex'], palette.route] as never,
          'line-width': ['coalesce', ['get', 'strokeWidth'], surface.kind === 'structure' ? 2.2 : 1.7] as never,
          ...(surface.kind === 'celestial-overview' ? { 'line-dasharray': [4, 3] } : {}),
          'line-opacity': 0.94,
        },
      },
      {
        id: 'custom-polities-labels',
        type: 'symbol',
        source: 'custom-polities',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, 13, 5, 16],
          'text-letter-spacing': 0.08,
          'text-max-width': 10,
        },
        paint: {
          'text-color': palette.ink,
          'text-halo-color': palette.halo,
          'text-halo-width': 1.8,
          'text-opacity': 0.88,
        },
      },
      {
        id: 'custom-traces-points',
        type: 'circle',
        source: 'custom-traces',
        paint: {
          'circle-radius': 8,
          'circle-color': palette.accent,
          'circle-opacity': 0.35,
          'circle-stroke-color': palette.accent,
          'circle-stroke-width': 1.2,
        },
      },
      {
        id: 'custom-sites-points',
        type: 'circle',
        source: 'custom-sites',
        paint: {
          'circle-radius': 4.5,
          'circle-color': palette.land,
          'circle-stroke-color': palette.ink,
          'circle-stroke-width': 1.6,
        },
      },
      {
        id: 'custom-sites-labels',
        type: 'symbol',
        source: 'custom-sites',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': [MAP_SERIF_REGULAR],
          'text-size': 12,
          'text-offset': [0, 1.15],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': palette.ink,
          'text-halo-color': palette.halo,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'custom-settlements-points',
        type: 'circle',
        source: 'custom-settlements',
        paint: {
          'circle-radius': ['case', ['boolean', ['get', 'isCapital'], false], 6.5, 4.8],
          'circle-color': ['case', ['boolean', ['get', 'isCapital'], false], palette.accent, palette.land],
          'circle-stroke-color': palette.ink,
          'circle-stroke-width': ['case', ['boolean', ['get', 'isCapital'], false], 2, 1.5],
        },
      },
      {
        id: 'custom-settlements-labels',
        type: 'symbol',
        source: 'custom-settlements',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': ['case', ['boolean', ['get', 'isCapital'], false], 13.5, 12],
          'text-offset': [0, -1.1],
          'text-anchor': 'bottom',
        },
        paint: {
          'text-color': palette.ink,
          'text-halo-color': palette.halo,
          'text-halo-width': 1.6,
        },
      },
      // Clickable cross-surface portals (terracotta ring + distinct diamond badge + ↗ label).
      {
        id: 'custom-portals-halo',
        type: 'circle',
        source: 'custom-portals',
        paint: {
          'circle-radius': 13,
          'circle-color': palette.accent,
          'circle-opacity': 0.22,
          'circle-stroke-color': palette.accent,
          'circle-stroke-width': 1.5,
          'circle-stroke-opacity': 0.75,
        },
      },
      {
        id: 'custom-portals-pin',
        type: 'circle',
        source: 'custom-portals',
        paint: {
          'circle-radius': 6.5,
          'circle-color': palette.accent,
          'circle-stroke-color': '#fbf7ec',
          'circle-stroke-width': 2,
        },
      },
      {
        id: 'custom-portals-labels',
        type: 'symbol',
        source: 'custom-portals',
        layout: {
          'text-field': ['get', 'label'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': 12.5,
          'text-offset': [0, 1.45],
          'text-anchor': 'top',
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': palette.dark ? '#f7e6d4' : '#7b3112',
          'text-halo-color': palette.halo,
          'text-halo-width': 1.8,
        },
      },
      // Cross-surface & planar journey layers (exact Calm Atlas numbered discs + forward arcs).
      {
        id: 'journey-line',
        type: 'line',
        source: 'journey-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.accent,
          'line-width': 2.6,
          'line-opacity': 0.9,
        },
      },
      {
        id: 'journey-arrows',
        type: 'symbol',
        source: 'journey-arrows',
        layout: {
          'icon-image': ['case', ['boolean', ['get', 'both'], false], 'journey-arrow-both', 'journey-arrow'],
          'icon-size': 0.85,
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-color': palette.accent },
      },
      {
        id: 'journey-markers',
        type: 'circle',
        source: 'journey-markers',
        paint: {
          'circle-radius': ['case', ['boolean', ['get', 'selected'], false], 14, 11],
          'circle-color': colors.stopDiscFill,
          'circle-stroke-color': palette.accent,
          'circle-stroke-width': ['case', ['boolean', ['get', 'selected'], false], 3, 2],
        },
      },
      {
        id: 'journey-marker-labels',
        type: 'symbol',
        source: 'journey-markers',
        layout: {
          'text-field': ['get', 'label'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': 12,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': colors.stopDiscNumber,
        },
      },
      {
        id: 'journey-marker-names',
        type: 'symbol',
        source: 'journey-markers',
        layout: {
          'text-field': ['get', 'caption'],
          'text-font': [MAP_SERIF_SEMIBOLD],
          'text-size': 12,
          'text-offset': [0, 1.4],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': palette.ink,
          'text-halo-color': palette.halo,
          'text-halo-width': 1.6,
        },
      },
    ],
  }
  return style
}

const CUSTOM_INTERACTIVE_LAYERS = [
  'journey-markers',
  'custom-portals-pin',
  'custom-portals-halo',
  'custom-portals-labels',
  'custom-settlements-points',
  'custom-sites-points',
  'custom-traces-points',
  'custom-detail-network-line',
  'custom-polities-fill',
] as const

function CustomSurfaceMap({
  atlasCraft: atlasCraftInput = DEFAULT_ATLAS_CRAFT_SETTINGS,
  basemap,
  cameraRequest = null,
  className,
  customScene = null,
  customSlotVisibility,
  customSurface,
  journey = null,
  layerOpacity,
  layerVisibility,
  onCameraRequestApplied,
  onControls,
  onSelectFeature,
  onSelectJourneyStop,
  onSelectPortal,
  onViewportChange,
  passive = false,
  reducedMotion,
  zoomCentre,
}: WorldMapProperties & { customSurface: InstalledWorldSurface }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [styleReady, setStyleReady] = useState(false)
  const [hoverCard, setHoverCard] = useState<{ name: string; kind: string; x: number; y: number } | null>(null)
  const [uiThemeDark, setUiThemeDark] = useState(() => (
    typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
  ))
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const root = document.documentElement
    const sync = () => setUiThemeDark(root.dataset.theme === 'dark')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  const palette = useMemo(
    () => resolveCustomSurfacePalette(customSurface, basemap, uiThemeDark),
    [customSurface, basemap, uiThemeDark],
  )
  const paletteRef = useRef(palette)
  paletteRef.current = palette
  const surfaceRef = useRef(customSurface)
  surfaceRef.current = customSurface
  const sceneRef = useRef(customScene)
  sceneRef.current = customScene
  const journeyRef = useRef(journey)
  journeyRef.current = journey
  const callbacksRef = useRef({
    onControls,
    onSelectFeature,
    onSelectJourneyStop,
    onSelectPortal,
    onViewportChange,
    onCameraRequestApplied,
  })
  callbacksRef.current = {
    onControls,
    onSelectFeature,
    onSelectJourneyStop,
    onSelectPortal,
    onViewportChange,
    onCameraRequestApplied,
  }
  const reducedMotionRef = useRef(reducedMotion)
  reducedMotionRef.current = reducedMotion
  const zoomCentreRef = useRef(zoomCentre)
  zoomCentreRef.current = zoomCentre

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const surface = surfaceRef.current
    const initialPalette = paletteRef.current
    const spatial = surface.spatial
    const isPlanar = spatial.crs === 'planar-bounds'
    const center = spatial.defaultCenter
      ? surfaceCoordsToMapCoords(spatial.defaultCenter, spatial)
      : isPlanar
        ? planarToMapCoords((spatial.bounds[0] + spatial.bounds[2]) / 2, (spatial.bounds[1] + spatial.bounds[3]) / 2, spatial)
        : [0, 15]
    const defaultZoom = typeof spatial.defaultZoom === 'number' ? spatial.defaultZoom : (isPlanar ? 1.6 : 1.5)
    const maxBounds = isPlanar ? planarBoundsToMapBounds(spatial, 0.35) : undefined

    const map = new maplibregl.Map({
      container,
      style: buildCustomSurfaceStyle(surface, initialPalette, basemap.colors),
      transformRequest: (url) => ({ url: absoluteApiUrl(url) }),
      center: [center[0], center[1]],
      zoom: defaultZoom,
      minZoom: spatial.minZoom ?? 0.4,
      maxZoom: spatial.maxZoom ?? 12,
      ...(maxBounds ? { maxBounds: [[maxBounds[0], maxBounds[1]], [maxBounds[2], maxBounds[3]]] } : {}),
      renderWorldCopies: false,
      attributionControl: false,
      cooperativeGestures: false,
      interactive: !passive,
    })
    mapRef.current = map
    const mapHost = container as HTMLDivElement & { minnexWorldMap?: MapLibreMap; memexWorldMap?: MapLibreMap }
    mapHost.minnexWorldMap = map
    mapHost.memexWorldMap = map
    const uninstallMapTextScale = installMapTextScale(map, textScale, subscribeToTextScale)

    map.once('style.load', () => {
      if (!map.hasImage('journey-arrow')) map.addImage('journey-arrow', arrowImage(), { sdf: true })
      if (!map.hasImage('journey-arrow-both')) map.addImage('journey-arrow-both', bothWaysArrowImage(), { sdf: true })
      const pattern = createEngravedWaterPattern({
        waterColor: initialPalette.water,
        inkColor: initialPalette.coast,
        register: 'region',
      })
      if (!map.hasImage('custom-water-pattern')) {
        map.addImage('custom-water-pattern', pattern, { pixelRatio: 2 })
      }
      if (map.getLayer('custom-water-lines')) {
        map.setPaintProperty('custom-water-lines', 'background-pattern', 'custom-water-pattern')
      }
      const { frame, grid } = buildPlanarFrameAndGridGeoJson(surface)
      setSourceData(map, 'custom-frame', frame)
      setSourceData(map, 'custom-grid', grid)
      setStyleReady(true)
    })

    if (!passive) {
      callbacksRef.current.onControls?.({
        zoomIn: () => zoomMapBy(map, 1, zoomCentreRef.current?.() ?? null, reducedMotionRef.current ? 0 : 240),
        zoomOut: () => zoomMapBy(map, -1, zoomCentreRef.current?.() ?? null, reducedMotionRef.current ? 0 : 240),
        resetNorth: () => map.resetNorthPitch({ duration: reducedMotionRef.current ? 0 : 240 }),
      })
    }

    const reportViewport = () => {
      const c = map.getCenter()
      const b = map.getBounds()
      callbacksRef.current.onViewportChange({
        camera: {
          longitude: roundCamera(c.lng),
          latitude: roundCamera(c.lat),
          zoom: roundCamera(map.getZoom()),
          bearing: roundCamera(map.getBearing()),
          pitch: roundCamera(map.getPitch()),
        },
        bounds: {
          west: roundCamera(clampValue(b.getWest(), -180, 180)),
          south: roundCamera(clampValue(b.getSouth(), -85, 85)),
          east: roundCamera(clampValue(b.getEast(), -180, 180)),
          north: roundCamera(clampValue(b.getNorth(), -85, 85)),
        },
      })
    }

    map.on('moveend', reportViewport)

    const queryInteractive = (pointXY: { x: number; y: number }): MapGeoJSONFeature | null => {
      const presentLayers = CUSTOM_INTERACTIVE_LAYERS.filter((layerId) => Boolean(map.getLayer(layerId)))
      if (presentLayers.length === 0) return null
      const hits = map.queryRenderedFeatures(
        [[pointXY.x - 8, pointXY.y - 8], [pointXY.x + 8, pointXY.y + 8]],
        { layers: presentLayers },
      )
      return hits[0] ?? null
    }

    if (!passive) {
      map.on('click', (event) => {
        const hit = queryInteractive(event.point)
        if (!hit) {
          callbacksRef.current.onSelectFeature(null, null, null)
          return
        }
        const layerId = hit.layer.id
        const props = (hit.properties ?? {}) as Record<string, unknown>
        if (layerId === 'journey-markers') {
          const stopNumber = Number(props.firstStop)
          if (Number.isInteger(stopNumber) && stopNumber >= 1) {
            callbacksRef.current.onSelectJourneyStop?.(stopNumber)
          }
          return
        }
        if (layerId.startsWith('custom-portals-')) {
          const portalId = String(props.portalId ?? '')
          const portal = sceneRef.current?.portals.find((entry) => entry.portalId === portalId)
            ?? surfaceRef.current.portals.find((entry) => entry.portalId === portalId)
          if (portal) {
            callbacksRef.current.onSelectPortal?.(portal)
            return
          }
        }
        const featureId = String(props.id ?? hit.id ?? '')
        if (featureId) {
          callbacksRef.current.onSelectFeature(featureId, props, {
            longitude: event.lngLat.lng,
            latitude: event.lngLat.lat,
            family: layerId === 'custom-polities-fill' ? 'realm' : 'direct',
            alsoHere: [],
          })
        }
      })

      map.on('mousemove', (event) => {
        if (map.isMoving()) {
          setHoverCard(null)
          return
        }
        const hit = queryInteractive(event.point)
        if (!hit) {
          map.getCanvas().style.cursor = ''
          setHoverCard(null)
          return
        }
        map.getCanvas().style.cursor = 'pointer'
        const props = (hit.properties ?? {}) as Record<string, unknown>
        const layerId = hit.layer.id
        if (layerId.startsWith('custom-portals-')) {
          setHoverCard({
            name: String(props.name ?? 'Portal'),
            kind: `Enter ${String(props.targetSurfaceTitle ?? props.targetSurfaceId ?? 'surface')} ↗`,
            x: event.point.x,
            y: event.point.y,
          })
          return
        }
        if (layerId === 'journey-markers') {
          setHoverCard({
            name: String(props.name ?? props.placeName ?? 'Stop'),
            kind: String(props.stopsLabel ?? 'Journey stop'),
            x: event.point.x,
            y: event.point.y,
          })
          return
        }
        setHoverCard({
          name: String(props.name ?? props.id ?? 'Feature'),
          kind: String(props.kind ?? 'Feature'),
          x: event.point.x,
          y: event.point.y,
        })
      })

      map.on('mouseleave', () => setHoverCard(null))
    }

    return () => {
      uninstallMapTextScale()
      callbacksRef.current.onControls?.(null)
      mapRef.current = null
      delete mapHost.minnexWorldMap
      delete mapHost.memexWorldMap
      setStyleReady(false)
      map.remove()
    }
    // Remounts cleanly when surface identity changes (AtlasWorkspace keys by worldId:surfaceId).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customSurface.worldId, customSurface.surfaceId, passive])

  // Sync basemap theme / palette recolors in place.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady) return
    if (map.getLayer('custom-background')) map.setPaintProperty('custom-background', 'background-color', palette.water)
    if (map.getLayer('custom-frame-border')) map.setPaintProperty('custom-frame-border', 'line-color', palette.coast)
    if (map.getLayer('custom-grid-lines')) map.setPaintProperty('custom-grid-lines', 'line-color', palette.grid)
    if (map.getLayer('custom-land-fill')) map.setPaintProperty('custom-land-fill', 'fill-color', palette.land)
    if (map.getLayer('custom-land-outline')) map.setPaintProperty('custom-land-outline', 'line-color', palette.coast)
    if (map.getLayer('custom-floorplan-fill')) map.setPaintProperty('custom-floorplan-fill', 'fill-color', palette.land)
    if (map.getLayer('custom-floorplan-outline')) map.setPaintProperty('custom-floorplan-outline', 'line-color', palette.coast)
    if (map.getLayer('custom-detail-network-casing')) map.setPaintProperty('custom-detail-network-casing', 'line-color', palette.halo)
    if (map.getLayer('custom-detail-network-line')) map.setPaintProperty('custom-detail-network-line', 'line-color', ['coalesce', ['get', 'colorHex'], palette.route])
    if (map.getLayer('custom-polities-labels')) {
      map.setPaintProperty('custom-polities-labels', 'text-color', palette.ink)
      map.setPaintProperty('custom-polities-labels', 'text-halo-color', palette.halo)
    }
    if (map.getLayer('custom-settlements-points')) {
      map.setPaintProperty('custom-settlements-points', 'circle-stroke-color', palette.ink)
    }
    if (map.getLayer('custom-settlements-labels')) {
      map.setPaintProperty('custom-settlements-labels', 'text-color', palette.ink)
      map.setPaintProperty('custom-settlements-labels', 'text-halo-color', palette.halo)
    }
    if (map.getLayer('custom-sites-points')) {
      map.setPaintProperty('custom-sites-points', 'circle-color', palette.land)
      map.setPaintProperty('custom-sites-points', 'circle-stroke-color', palette.ink)
    }
    if (map.getLayer('custom-sites-labels')) {
      map.setPaintProperty('custom-sites-labels', 'text-color', palette.ink)
      map.setPaintProperty('custom-sites-labels', 'text-halo-color', palette.halo)
    }
    if (map.getLayer('custom-portals-labels')) {
      map.setPaintProperty('custom-portals-labels', 'text-color', palette.dark ? '#f7e6d4' : '#7b3112')
      map.setPaintProperty('custom-portals-labels', 'text-halo-color', palette.halo)
    }
    if (map.getLayer('journey-marker-names')) {
      map.setPaintProperty('journey-marker-names', 'text-color', palette.ink)
      map.setPaintProperty('journey-marker-names', 'text-halo-color', palette.halo)
    }
  }, [palette, styleReady])

  // Sync custom scene GeoJSON layers & portals whenever year/level scene updates.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady || !customScene) return
    const spatial = customSurface.spatial
    setSourceData(map, 'custom-land', transformGeoJsonToMapCoords(customScene.layers.land, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-floorplan', transformGeoJsonToMapCoords(customScene.layers.floorplan, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-environment', transformGeoJsonToMapCoords(customScene.layers.environment, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-polities', transformGeoJsonToMapCoords(customScene.layers.polities, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-detail-network', transformGeoJsonToMapCoords(customScene.layers.detailNetwork, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-traces', transformGeoJsonToMapCoords(customScene.layers.traces, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-settlements', transformGeoJsonToMapCoords(customScene.layers.settlements, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-sites', transformGeoJsonToMapCoords(customScene.layers.sites, spatial) as unknown as MapFeatureCollection)
    setSourceData(map, 'custom-portals', buildCustomPortalsGeoJson(customScene.portals, customSurface))

    // Mount optional PMTiles raster tile layers if declared in the scene.
    for (const [slotId, tileLayer] of Object.entries(customScene.tileLayers ?? {})) {
      const sourceId = `custom-pmtiles-${slotId}`
      if (tileLayer.format === 'pmtiles-raster' && !map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: 'raster',
          tiles: [absoluteApiUrl(tileLayer.urlTemplate)],
          minzoom: tileLayer.minZoom,
          maxzoom: tileLayer.maxZoom,
          tileSize: 256,
        })
        map.addLayer(
          { id: sourceId, type: 'raster', source: sourceId, paint: { 'raster-opacity': 0.85 } },
          'custom-polities-fill',
        )
      }
    }
  }, [customScene, customSurface, styleReady])

  // Sync layer visibility & opacity from Map Studio.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady) return
    const setVis = (layerIds: readonly string[], visible: boolean) => {
      for (const id of layerIds) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none')
      }
    }
    const slotVisible = (slotId: string, fallbackLayer?: WorldLayerId) => {
      if (customSlotVisibility && slotId in customSlotVisibility) return customSlotVisibility[slotId] !== false
      if (fallbackLayer) return isWorldLayerVisible(fallbackLayer, layerVisibility)
      return true
    }

    setVis(['custom-polities-fill', 'custom-polities-outline-casing', 'custom-polities-outline', 'custom-polities-labels'], slotVisible('polities', 'territories'))
    setVis(['custom-settlements-points', 'custom-settlements-labels'], slotVisible('settlements', 'settlements'))
    setVis(['custom-sites-points', 'custom-sites-labels'], slotVisible('sites', 'landmarks'))
    setVis(['custom-detail-network-casing', 'custom-detail-network-line'], slotVisible('detail-network'))
    setVis(['custom-environment-fill'], slotVisible('environment', 'biomes'))
    setVis(['custom-traces-points'], slotVisible('traces', 'activity'))
    const gridWanted = (customSurface.craft?.graticule && atlasCraftInput.graticule !== false)
      || (Boolean(customSurface.semanticLayerSlots?.['reference-frame']) && slotVisible('reference-frame'))
    setVis(['custom-grid-lines'], Boolean(gridWanted))
    const showWater = !palette.dark && customSurface.craft?.waterLines !== false && atlasCraftInput.waterLines !== false && customSurface.kind !== 'celestial-overview' && customSurface.kind !== 'structure'
    setVis(['custom-water-lines'], showWater)
    const showRipples = customSurface.craft?.coastalRipples === true && atlasCraftInput.coastalRipples !== false && customSurface.kind !== 'celestial-overview' && customSurface.kind !== 'structure'
    setVis(['custom-land-ripple-outer', 'custom-land-ripple-inner'], showRipples)

    const polityOpacity = typeof layerOpacity.territories === 'number' ? layerOpacity.territories : (palette.dark ? 0.36 : 0.48)
    if (map.getLayer('custom-polities-fill')) {
      map.setPaintProperty('custom-polities-fill', 'fill-opacity', Math.max(0.05, Math.min(0.92, polityOpacity)))
    }
  }, [atlasCraftInput, customSlotVisibility, customSurface, layerOpacity, layerVisibility, palette.dark, styleReady])

  // Sync cross-surface / planar journey overlays.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady) return
    const tier = journey ? journeyMapAtZoom(journey, map.getZoom()) : null
    setSourceData(map, 'journey-lines', (tier?.lines ?? emptyCollection()) as MapFeatureCollection)
    setSourceData(map, 'journey-arrows', (tier?.arrows ?? emptyCollection()) as MapFeatureCollection)
    setSourceData(map, 'journey-markers', (tier?.markers ?? emptyCollection()) as MapFeatureCollection)
  }, [journey, styleReady])

  // Apply parent camera requests (portal arrival or journey stop focus).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady || !cameraRequest) return
    const duration = reducedMotion ? 0 : 420
    if (cameraRequest.kind === 'camera') {
      map.easeTo({
        center: [cameraRequest.camera.longitude, cameraRequest.camera.latitude],
        zoom: cameraRequest.camera.zoom,
        bearing: cameraRequest.camera.bearing ?? 0,
        pitch: cameraRequest.camera.pitch ?? 0,
        duration: cameraRequest.animate ? duration : 0,
      })
    } else {
      const [west, south, east, north] = cameraRequest.bounds
      const maxZoom = cameraRequest.kind === 'focus' ? cameraRequest.zoom : cameraRequest.maxZoom
      if (Math.abs(east - west) < 1e-5 && Math.abs(north - south) < 1e-5) {
        map.easeTo({ center: [west, south], zoom: maxZoom, duration })
      } else {
        map.fitBounds([[west, south], [east, north]], {
          maxZoom,
          padding: cameraRequest.padding,
          duration,
        })
      }
    }
    callbacksRef.current.onCameraRequestApplied?.(cameraRequest.nonce)
  }, [cameraRequest, reducedMotion, styleReady])

  return (
    <div
      ref={containerRef}
      role="application"
      aria-label={`${customSurface.title} map`}
      data-custom-world-id={customSurface.worldId}
      data-custom-surface-id={customSurface.surfaceId}
      data-custom-crs={customSurface.spatial.crs}
      tabIndex={passive ? -1 : 0}
      className={mergeClassNames('relative h-full w-full overflow-hidden outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent', className)}
    >
      {!passive && hoverCard ? (
        <div
          role="status"
          className="pointer-events-none absolute top-0 left-0 z-10 max-w-64 rounded-md bg-study-elevated/94 px-2.5 py-1.5 shadow-md inset-ring inset-ring-study-ink/10 backdrop-blur"
          style={{ transform: hoverCardTransform(hoverCard, containerRef.current) }}
        >
          <p className="truncate text-style-meta font-medium text-study-ink">{hoverCard.name}</p>
          <p className="text-style-meta text-study-muted">{hoverCard.kind}</p>
        </div>
      ) : null}
    </div>
  )
}
