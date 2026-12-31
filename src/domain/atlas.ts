// Historical-atlas + timeline domain contracts (docs/spec.md sections 6.4, 7.6, 8.4-8.9). The
// atlas is corpus-neutral: Bible places key through OSIS references and Odyssey places through
// CTS references (the same Reference shape the reading layer uses), while installed gazetteer
// identity (Pleiades) and physical geography (Natural Earth) are shared sources both corpora
// link into. Every spatial or temporal assertion carries its evidence, confidence, source,
// rights, and status, and no projection may ever invent a location, route, or date (spec 4).

import type { Reference } from './corpus'
import type { BackgroundMapSelection } from './background-maps'
import type { WorldLayerId } from './world-atlas'

// Coordinates are always WGS84 lon/lat pairs [lon, lat]; the renderer projects to Web Mercator.
export type LonLat = readonly [number, number]

export type GeometryKind = 'point' | 'path' | 'region' | 'approximate' | 'alternative'

// A single spatial assertion. `approximate` carries a radius (metres) around a point; `region`
// and `path` carry coordinate rings/lines; `alternative` wraps competing geometries that must
// remain visible together rather than being collapsed to one.
export interface Geometry {
  kind: GeometryKind
  coordinates: LonLat | readonly LonLat[] | readonly (readonly LonLat[])[]
  radiusMetres?: number
  precision?: string
  crs: 'wgs84'
  confidence: ConfidenceLevel
  source: Provenance
  evidence: readonly EvidenceRef[]
  alternatives?: readonly Geometry[]
}

// Non-color-safe confidence ladder (spec 10 requires non-color distinctions too). 'literary'
// marks a named place that exists only in the narrative with no proposed real-world location —
// it must never be given invented coordinates.
export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'disputed' | 'literary'

// The status of a claimed identification or connection (spec 7.6): asserted by a source,
// inferred, merely possible, or actively disputed between sources.
export type ClaimStatus = 'asserted' | 'inferred' | 'possible' | 'disputed'

export interface Provenance {
  id: string
  label: string
  kind: string // e.g. 'Greek epic', 'Periegesis', 'Byzantine annotation', 'gazetteer', 'user'
  date?: string // human-readable, e.g. 'c. 8th century BCE'
  url?: string
  rights?: string
}

export interface EvidenceRef {
  reference?: Reference // an OSIS/CTS citation into a corpus
  citation: string // human-readable, e.g. 'Odyssey 1.1-1.68'
  count?: number
  source: Provenance
}

// A gazetteer/atlas place. `pleiadesUri` is retained when a corpus place resolves to Pleiades,
// without ever overwriting the original corpus annotation target.
export interface Place {
  id: string
  kind: 'place'
  label: string
  // Graph identities that resolve to this marker. These let reading and timeline links use the
  // exact installed name identity while the atlas keeps its own stable place id.
  entityIds?: readonly string[]
  corpusRefs: readonly Reference[]
  pleiadesUri?: string
  geometry: Geometry | null // null = a literary place with no real-world location
  temporalExtent?: TemporalClaim
  provenance: readonly Provenance[]
  alternatives: readonly Place[]
}

export type TemporalKind = 'exact' | 'range' | 'approximate' | 'narrative-order' | 'composition'

export type TemporalPrecision = 'millennium' | 'century' | 'decade' | 'year' | 'month' | 'day' | 'hour' | 'minute'
export type NavigablePrecision = 'year' | 'month' | 'day' | 'hour'

// A temporal assertion on a historical (BCE/CE) axis, a narrative-order axis (Odyssey story
// sequence), or a composition axis (when the text was written). `startYear`/`endYear` are signed
// astronomical years (0 = 1 BCE, n BCE = 1 - n); `representativeYear` identifies the specific
// moment to show for an event inside a wider range; `openStart`/`openEnd` flag unbounded edges.
// Sub-year instants are the year plus `startOffsetMs`/`endOffsetMs` from 1 January of that year.
export interface TemporalClaim {
  id: string
  kind: TemporalKind
  axis: 'historical' | 'narrative-order' | 'composition'
  startYear?: number
  endYear?: number
  representativeYear?: number
  precision?: TemporalPrecision
  earliestYear?: number
  latestYear?: number
  startOffsetMs?: number
  endOffsetMs?: number
  openStart?: boolean
  openEnd?: boolean
  narrativeIndex?: number
  label: string // e.g. 'c. 1180-1120 BCE'
  confidence: ConfidenceLevel
  evidence: readonly EvidenceRef[]
  alternatives?: readonly TemporalClaim[]
}

export interface Event {
  id: string
  kind: 'event'
  label: string
  placeIds: readonly string[]
  temporalClaim: TemporalClaim | null
  provenance: readonly Provenance[]
}

// A user-authored spatial/temporal claim (spec 7.6): requires an explicit source note, stays
// distinguishable from installed scholarly data, and supports a preference that selects a
// preferred interpretation without deleting the alternatives.
export interface AtlasClaim {
  id: string
  targetKind: 'place' | 'event' | 'route-segment'
  targetId: string
  authoredBy: 'user'
  sourceNote: string
  geometry?: Geometry
  temporalClaim?: TemporalClaim
  status: ClaimStatus
  createdAt: string
  updatedAt: string
}

// Which interpretation the user prefers for a disputed target, recorded without discarding the
// alternatives; clearing the entry is the undo.
export interface AtlasPreference {
  targetId: string
  preferredClaimId: string
  updatedAt: string
}

export interface BaseLayer {
  id: string // 'land' | 'ocean' | 'coastline' | 'lakes' | 'rivers' | ...
  label: string
  geometryKind: 'polygon' | 'line'
  features: readonly GeoFeature[]
  source: Provenance
}

export interface GeoFeature {
  geometry: readonly (readonly LonLat[])[] // rings (polygon) or a single line wrapped in one array
  properties?: Readonly<Record<string, string | number | null>>
}

// OpenHistoricalMap overlay state: backed by an installed offline PMTiles pack when present
// (`mode: 'offline'`), otherwise by the optional live OHM vector service (`mode: 'online'`).
export type LiveLayerStatus = 'online' | 'checking' | 'unavailable' | 'unchecked'

export interface OhmOfflinePackStatus {
  id: string
  minZoom: number
  maxZoom: number
  installed: boolean
  tileTemplate: string
}

export interface OhmStatus {
  offlinePack: OhmOfflinePackStatus | null
  boundariesInstalled: boolean
}

export interface LiveLayer {
  status: LiveLayerStatus
  mode?: 'online' | 'offline'
  tileTemplate?: string
  minZoom?: number
  maxZoom?: number
  offlinePack?: OhmOfflinePackStatus | null
  boundariesInstalled?: boolean
  attribution: string
  unavailableReason?: string
}

// How an older screen asks the shell to open the atlas: a passage's places, a note's places,
// an entity's places, or a year. All fields optional; a bare open is an intentional clean
// atlas visit, never a replay of stale cross-navigation state.
export interface AtlasOpenContext {
  reference?: Reference
  studyListId?: string
  entityId?: string
  // The passage the visit came from when an entity/list overlay opens from reading:
  // origin only (the context bar's back chip), never a passage-places overlay of its own.
  originReference?: Reference
  // A URL-restored visit (browser back/forward, reload of a deep link) reopens the atlas
  // on this exact historical year (internal astronomical numbering, 0 = 1 BCE); it wins
  // over the saved view's remembered year for that visit.
  year?: number
  grain?: NavigablePrecision
  offsetMs?: number
}

// The persisted atlas view (spec 12: preferences needed to restore the atlas): per-layer
// visibility (absent keys mean visible), the active historical time window, the year, the
// camera and the map's look. Views saved by earlier versions may still carry a `routeId`;
// it is ignored on read and never written again.
//
// The worldwide-atlas fields are optional so every state saved before the world
// atlas existed remains valid unchanged: selectedYear is the internal
// astronomical year on the global timeline, viewport is the map camera,
// regionId the last chosen region shortcut, worldLayerVisibility the world
// layer toggles (absent keys mean visible). Transient loading, errors, and
// scene contents are never persisted.
export interface AtlasViewState {
  // Bumped when startup/default semantics change. An absent or older version is
  // migrated by the client before it is rendered, then replaced atomically by the
  // normal full-state save.
  uiVersion?: number
  layerVisibility: Readonly<Record<string, boolean>>
  timeWindow: { startYear: number; endYear: number } | null
  selectedYear?: number
  selectedGrain?: NavigablePrecision
  selectedOffsetMs?: number
  viewport?: {
    longitude: number
    latitude: number
    zoom: number
    bearing?: number
    pitch?: number
  }
  regionId?: string | null
  worldLayerVisibility?: Readonly<Partial<Record<WorldLayerId, boolean>>>
  // Per-layer strength, 0 through 1. Unknown keys are preserved for compatible future layers.
  layerOpacity?: Readonly<Record<string, number>>
  backgroundMaps?: BackgroundMapSelection
  // Per-world-layer blend recipes from the layer studio ('tint' | 'multiply' | 'soft-light');
  // unknown values normalize to tint on read. Tolerated as unknown keys by older servers.
  layerBlends?: Readonly<Partial<Record<string, string>>>
  // Honest deep time: whether undated landmark places render (off by default).
  includeUndatedPlaces?: boolean
  // The chosen basemap style preset (src/components/atlas/world/basemap-styles.ts); absent
  // means the default style. Persisted so the atlas reopens looking the way it was left.
  basemapId?: string
  // The finds' colour (trace-areas.ts TRACE_COLORS); absent means the style's own trace ink.
  traceColor?: string
  // Retired in UI version 2: tool disclosures are session-only. Kept in the type so
  // older saved records remain readable and can be rewritten without a data migration.
  exploreSections?: Readonly<Record<string, boolean>>
  // Retired with the atlas's side panes (the map now fills the screen). Kept in the type so
  // older saved records remain readable; never written again.
  contentPaneCollapsed?: boolean
  exploreCollapsed?: boolean
  // The first-run welcome over the globe (issue #47): true once the reader has
  // interacted with it in any way; the welcome never returns after that.
  welcomeSeen?: boolean
}
