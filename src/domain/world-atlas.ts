// Worldwide atlas domain types (spec 5.3, 6, 7.2, 9). These mirror the
// namespaced /api/atlas/world contracts served by
// server/atlas/world/world-atlas-service.mjs.
//
// Years everywhere in these types are internal astronomical integers: 0 is
// 1 BCE, negative moves further into BCE, positive is CE. Components never
// convert or format raw years themselves; the server supplies display labels,
// and client-side entry goes through the year-input helpers in the atlas
// workspace.

export type WorldLayerId = 'landuse' | 'territories' | 'settlements' | 'activity' | 'landmarks' | 'biomes' | 'periodlanduse'
export type SettlementPackAvailability = 'installed' | 'not-installed' | 'unavailable'

// Default layer strengths stagger so the first view reads as a warm parchment atlas plate:
// realms sit at 50% (paired with multiply ink), land use stays a quiet 15% wash, traces sit
// at mid-strength, and cities & places keep full presence. A reader's own slider settings
// (persisted per layer) always win over these.
export const DEFAULT_WORLD_LAYER_STRENGTHS: Readonly<Partial<Record<WorldLayerId, number>>> = {
  territories: 0.5,
  landuse: 0.15,
  settlements: 1,
  activity: 0.45,
  biomes: 0.5,
  periodlanduse: 0.55,
  landmarks: 1,
}

export interface HistoricalYear {
  internal: number
  label: string
  grain?: 'year' | 'month' | 'day' | 'hour'
  offsetMs?: number
}

export interface WorldViewport {
  west: number
  south: number
  east: number
  north: number
  crossesAntimeridian: boolean
}

export interface WorldFeatureProperties {
  id: string
  kind: 'landuse' | 'territory' | 'settlement' | 'place' | 'activity' | 'biome' | 'biome-glyph' | 'periodlanduse' | 'water-name' | 'river-name'
  name?: string
  [key: string]: unknown
}

export interface WorldFeature {
  type: 'Feature'
  id: string
  geometry: {
    type: string
    coordinates: unknown
  }
  properties: WorldFeatureProperties
}

export interface WorldFeatureCollection {
  type: 'FeatureCollection'
  features: readonly WorldFeature[]
}

export interface AtlasCredit {
  id: string
  label: string
  attribution: string
  license: string
  licenseUrl: string
  url: string
  version: string
}

export interface WorldScene {
  schemaVersion: 2
  year: HistoricalYear
  viewport: WorldViewport
  zoom: number
  layers: {
    landUse: WorldFeatureCollection
    territories: WorldFeatureCollection
    settlements: WorldFeatureCollection
    activity: WorldFeatureCollection
    landmarks: WorldFeatureCollection
    biomes: WorldFeatureCollection
    periodLandUse: WorldFeatureCollection
  }
  counts: {
    landUseRegions: number
    territories: number
    settlements: number
    activityClusters: number
    activitySamples: number
    landmarks: number
    biomes: number
    periodLandUse: number
  }
  landUsePeriod: {
    sourceYear: number
    label: string
    relationship: 'exact' | 'nearest'
  } | null
  periodLandUsePeriod: {
    sourceYear: number
    label: string
    relationship: 'exact' | 'nearest'
  } | null
  activityWindow: {
    startYear: number
    endYear: number
  } | null
  highlights: readonly string[]
  credits: readonly AtlasCredit[]
}

// Worldwide totals at a year (/api/atlas/world/counts): the honest "of M" behind
// the Browse pane's "N in view of M". The zoom rides along because the activity
// window is zoom-dependent, exactly as in the scene contract.
export interface WorldCountsResponse {
  year: HistoricalYear
  zoom: number
  counts: {
    territories: number
    landUseRegions: number
    settlements: number
    activitySamples: number
    landmarks: number
    biomes: number
    periodLandUse: number
  }
  activityWindow: { startYear: number; endYear: number }
}

// Feature details lead with a clear name, time, and short description;
// source credit and precision notes ride along for the About section.
export interface WorldRelatedItem {
  id: string | null
  name: string
  kind: 'territory' | 'settlement' | 'place'
  detail?: string
  role?: string
  year?: number | null
  startYear?: number | null
  endYear?: number | null
  longitude?: number | null
  latitude?: number | null
  spatialFallback?: boolean
}

export interface SettlementPopulationDetail {
  value: number
  observationYear: number
  relationship?: 'exact' | 'nearest' | null
  globalRank?: number | null
  sourceId?: string | null
  sourceIds?: readonly string[]
  sourceRecord?: string | null
  sourceCity?: string | null
  sourceCountry?: string | null
  sourceYear?: string | null
  certainty?: number | null
  source?: AtlasCredit | null
}

export interface SettlementCapitalDetail {
  territoryId?: string | null
  territoryLabel?: string | null
  name?: string | null
  label?: string | null
  scope?: string | null
  startYear?: number | null
  endYear?: number | null
  sourceId?: string | null
  sourceIds?: readonly string[]
  startBasis?: string | null
  derivedFromSources?: boolean
  claim?: Readonly<Record<string, unknown>>
}

export interface SettlementNameDetail {
  name: string
  sourceId?: string | null
  sourceIds?: readonly string[]
  sourceRecord?: string | null
  attestedName?: string | null
  language?: string | null
  nameType?: string | null
  startYear?: number | null
  endYear?: number | null
  claim?: Readonly<Record<string, unknown>>
}

export interface SettlementIdentityClaim {
  system: string
  value: string
  sourceIds?: readonly string[]
  claim?: Readonly<Record<string, unknown>>
}

export interface SettlementPopulationClaim {
  sourceId?: string | null
  sourceIds?: readonly string[]
  sourceRecord?: string | null
  sourceCity?: string | null
  sourceCountry?: string | null
  observationYear: number
  sourceYear?: string | null
  population: number
  certainty?: number | null
}

export interface RealmReconciliation {
  sourceName: string | null
  sourceWikidataId: string | null
  nameBasis: 'source' | 'openhistoricalmap' | 'part-of'
  idBasis: 'source-confirmed' | 'wikidata-article' | 'wikidata-name' | 'openhistoricalmap' | 'same-realm' | 'part-of' | 'none'
  openHistoricalMap: 'agrees' | 'differs' | 'no-majority' | 'no-coverage' | 'checked' | 'not-checked'
  caveats: readonly string[]
}

// One border map of a realm: its map feature and the years it is drawn for.
export interface RealmBorderVersion {
  id: string
  startYear: number
  endYear: number
}

export interface WorldFeatureDetail {
  id: string
  kind: 'landuse' | 'territory' | 'settlement' | 'place' | 'activity' | 'biome' | 'periodlanduse' | 'water-name' | 'river-name'
  name: string
  description: string
  /** The present-day or canonical identity name, even when the map uses a period name. */
  modernName?: string | null
  /** A notable place of a city class ("city"): its card calls it a city and frames it as one. */
  placeClass?: 'city' | 'site' | null
  /** Other names a gazetteer gives a realm ("Persian Empire"): the card's "Also called". */
  otherNames?: readonly string[]
  /** The selected period name, or the modern fallback when no period name is recorded. */
  displayName?: string | null
  periodNameAvailable?: boolean
  /** A source-recorded name valid for the selected year. */
  periodName?: string | null
  /** Plain source status for the displayed name, including honest modern-name fallbacks. */
  nameStatus?: string | null
  /** Lower values have greater placement priority within the selected year. */
  rank?: number | null
  /** The source observation or rule behind the selected year's rank. */
  rankBasis?: string | null
  /** A published population observation; never an interpolated estimate. */
  population?: number | SettlementPopulationDetail | null
  populationValue?: number | null
  populationYear?: number | null
  populationRelationship?: 'exact' | 'nearest' | null
  populationSourceId?: string | null
  capital?: boolean
  isCapital?: boolean
  capitalOf?: string | readonly string[] | null
  capitalTerritoryIds?: readonly string[]
  capitals?: readonly SettlementCapitalDetail[]
  globalRank?: number | null
  validity?: string | { startYear: number | null; endYear: number | null; label?: string | null } | null
  sourceIds?: readonly string[]
  identities?: Readonly<Record<string, unknown>> | readonly Readonly<Record<string, unknown>>[]
  identityClaims?: readonly SettlementIdentityClaim[]
  names?: readonly SettlementNameDetail[]
  populationClaims?: readonly SettlementPopulationClaim[]
  capitalClaims?: readonly SettlementCapitalDetail[]
  biome?: string
  realm?: string
  time?: {
    startYear: number | null
    endYear: number | null
    label: string
    precision?: string | null
    offsetMs?: number | null
    activeAtYear?: boolean
    selected?: HistoricalYear
    sourceIds?: readonly string[]
    claim?: Readonly<Record<string, unknown>>
  }
  location?: {
    longitude: number | null
    latitude: number | null
    country?: string | null
    precision?: number | null
    sourceIds?: readonly string[]
    claim?: Readonly<Record<string, unknown>>
  }
  areaSqKm?: number | null
  landAreaKm2?: number | null
  count?: number
  selectedYear?: HistoricalYear
  timeWindow?: { startYear: number; endYear: number }
  calendarRange?: { startYear: number; endYear: number }
  period?: { label: string; year: number; yearLabel: string }
  worldRegion?: string
  landUse?: Record<string, { level: string; rank: number }>
  sites?: readonly string[]
  countries?: readonly string[]
  continents?: readonly string[]
  provinces?: readonly string[]
  materials?: readonly string[]
  // A landscape's RESOLVE biome id (environment.mjs), which picks its card's drawing.
  biomeId?: string
  // A realm's border maps, earliest first, the shown one included.
  borderVersions?: readonly RealmBorderVersion[]
  // How the realm checks treated this record: what the border source called it, and why the
  // atlas names and identifies it as it does (server/atlas/world/realm-reconciliation.mjs).
  reconciliation?: RealmReconciliation | null
  periods?: readonly string[]
  labIds?: readonly string[]
  datasetSources?: readonly string[]
  ageBp?: { min: number; max: number } | null
  traces?: readonly WorldActivityTrace[]
  references?: readonly string[]
  widerWorld?: { memberOf: string | null; components: string | null }
  related?: {
    places?: readonly WorldRelatedItem[]
    nearbyRealms?: readonly WorldRelatedItem[]
    otherYears?: readonly WorldRelatedItem[]
    parts?: readonly WorldRelatedItem[]
    memberOf?: readonly WorldRelatedItem[]
    precededBy?: readonly WorldRelatedItem[]
    succeededBy?: readonly WorldRelatedItem[]
  }
  identifiers?: Record<string, string | null>
  links?: Record<string, string | null>
  about?: {
    exactness?: string
    locations?: string
    note: string
  }
  dates?: unknown
  imageName?: string | null
  responses?: unknown
  credit?: WorldSourceCredit | null
  credits?: readonly WorldSourceCredit[]
  geometry?: WorldFeature['geometry'] | null
}

export interface WorldActivityTrace {
  site?: string | null
  material?: string | null
  period?: string | null
  labId?: string | null
  ageBp?: number | null
  ageError?: number | null
  calendarYear?: number | null
  calendarLabel?: string | null
  province?: string | null
  country?: string | null
  reference?: string | null
  method?: string | null
  taxa?: string | null
}

export interface WorldSourceCredit extends AtlasCredit {
  retrievedAt: string
  metadata: Record<string, unknown>
}

export interface WorldSearchResult {
  id: string
  name: string
  kind: 'territory' | 'settlement' | 'place'
  detail: string
  longitude: number
  latitude: number
  bbox?: readonly [number, number, number, number]
  startYear: number | null
  endYear: number | null
}

export interface WorldSearchResponse {
  query: string
  year: HistoricalYear
  results: readonly WorldSearchResult[]
}

export interface WorldAtlasStatus {
  installed: boolean
  ready: boolean
  status: 'not-installed' | 'preparing' | 'ready' | 'failed'
  waitingForBatch?: boolean
  message: string
  progress?: { stage: string; message: string } | null
  counts?: Record<string, number> | null
  builtAt?: string | null
  failure?: { code: string } | null
  yearDomain: { minimum: number; maximum: number }
}

export interface WorldAtlasMeta {
  schemaVersion: 2
  yearDomain: { minimum: number; maximum: number }
  sourceYearDomains: {
    territories: { min: number; max: number }
    currentCountries: { min: number; max: number }
    activity: { min: number | null; max: number | null }
    settlements: { min: number | null; max: number | null }
    landUseSlices: readonly { year: number; label: string }[]
  }
  layers: readonly { id: WorldLayerId; label: string; geometry: string }[]
  credits: readonly AtlasCredit[]
  metadata: Record<string, unknown>
}

// A named part of the world the atlas can jump to. Regions are ordinary view
// shortcuts, not data boundaries; every layer works identically inside them.
export interface WorldRegion {
  id: string
  label: string
  center: readonly [number, number]
  zoom: number
}

export const WORLD_REGIONS: readonly WorldRegion[] = [
  { id: 'world', label: 'World', center: [26, 22], zoom: 1.35 },
  { id: 'east-asia', label: 'East Asia', center: [110, 34], zoom: 3.2 },
  { id: 'south-asia', label: 'South Asia', center: [79, 22], zoom: 3.4 },
  { id: 'southeast-asia', label: 'Southeast Asia', center: [110, 5], zoom: 3.4 },
  { id: 'africa', label: 'Africa', center: [21, 4], zoom: 2.6 },
  { id: 'mediterranean', label: 'Mediterranean', center: [18, 38], zoom: 3.4 },
  { id: 'europe', label: 'Europe', center: [14, 50], zoom: 3.2 },
  { id: 'andes', label: 'Andes', center: [-72, -12], zoom: 3.4 },
  { id: 'mesoamerica', label: 'Mesoamerica', center: [-93, 18], zoom: 3.8 },
  { id: 'north-america', label: 'North America', center: [-98, 42], zoom: 2.8 },
  { id: 'oceania', label: 'Oceania', center: [145, -22], zoom: 2.8 },
]

// Featured moments: ordinary year-and-view shortcuts into well-known periods.
// Years are internal astronomical integers (10,000 BCE is -9999).
export interface FeaturedMoment {
  id: string
  label: string
  year: number
  regionId: string
}

export const FEATURED_MOMENTS: readonly FeaturedMoment[] = [
  { id: 'early-worlds', label: 'Early worlds', year: -9999, regionId: 'world' },
  { id: 'bronze-age', label: 'Bronze Age', year: -1399, regionId: 'mediterranean' },
  { id: 'maurya-and-han', label: 'Maurya & Han', year: -249, regionId: 'south-asia' },
  { id: 'rome-and-han', label: 'Rome & Han', year: 117, regionId: 'world' },
  { id: 'tang-world', label: 'Tang world', year: 750, regionId: 'east-asia' },
  { id: 'mongol-century', label: 'Mongol century', year: 1279, regionId: 'east-asia' },
  { id: 'inca-and-aztec', label: 'Inca & Aztec', year: 1500, regionId: 'andes' },
  { id: 'age-of-empires', label: 'Age of empires', year: 1800, regionId: 'world' },
  { id: 'today', label: 'Today', year: new Date().getUTCFullYear(), regionId: 'world' },
]
