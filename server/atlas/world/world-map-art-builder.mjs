import { createHash } from 'node:crypto'
import { mkdir, rename, stat, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { cellAreaKm2 } from './environment.mjs'
import { openEtopoGeoTiff } from './etopo-geotiff.mjs'
import { geometryBounds } from './geometry.mjs'
import {
  bathymetryDepthAt,
  createPolygonLookup,
  loadHydeSnapshotGrids,
  loadNaturalEarthBathymetry,
  loadNaturalEarthLand,
  loadNaturalEarthLakes,
  loadNaturalEarthRivers,
  loadResolveEcoregions,
  loadReviewedMapArtManifests,
  locatePolygon,
  nearestPolygonTransition,
  sampleHydeGrid,
  sampleShorePoints,
  sha256File,
  verifyWorldMapArtInputPlan,
} from './world-map-art-inputs.mjs'
import {
  createRiverSegmentLookup,
  majorRiverEndpoints,
  nearestRiverContext,
  sampleMajorRiverCorridorPoints,
} from './world-map-art-rivers.mjs'
import {
  buildVisibilityMask,
  canonicalTileForPoint,
  featherFamilyWeights,
  filterGroundGlyphsForTile,
  MAP_ART_FAMILIES,
  MAP_ART_PLACEMENT_VERSION,
  MAP_ART_REGISTERS,
  MAP_ART_SNAPSHOT_YEARS,
  placementWeight,
  revealRankLimit,
  requiresCoastalContext,
  sampleGlobalCandidates,
  selectGroundSpritePart,
  stableHash32,
  stableUnit,
} from './world-map-art-placement.mjs'
import {
  createWorldMapArtSchema,
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_DECOR_CANDIDATE_ZOOM,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_REQUIRED_PROBES,
  WORLD_MAP_ART_REQUIRED_SOURCE_IDS,
  WORLD_MAP_ART_TIMELESS_SNAPSHOT,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from './world-map-art-schema.mjs'
import { encodeMapArtVectorTile, encodeRgbaPng, tilePixelLongitudeLatitude } from './world-map-art-codec.mjs'
import { inspectWorldMapArtPack } from './world-map-art-validator.mjs'

export const WORLD_MAP_ART_BUILDER_VERSION = 14
const PLACEMENT_SEED = `memex-study-world-map-art-v${MAP_ART_PLACEMENT_VERSION}`

const VECTOR_FEATURE_BUDGETS = Object.freeze([
  Object.freeze({ ground: 64, relief: 16, shore: 24, decor: 48 }),
  Object.freeze({ ground: 88, relief: 24, shore: 36, decor: 56 }),
  Object.freeze({ ground: 120, relief: 40, shore: 56, decor: 72 }),
  Object.freeze({ ground: 168, relief: 64, shore: 88, decor: 96 }),
  Object.freeze({ ground: 224, relief: 104, shore: 136, decor: 128 }),
  Object.freeze({ ground: 272, relief: 168, shore: 208, decor: 168 }),
  Object.freeze({ ground: 300, relief: 240, shore: 272, decor: 224 }),
  Object.freeze({ ground: 300, relief: 288, shore: 300, decor: 272 }),
  Object.freeze({ ground: 300, relief: 300, shore: 300, decor: 300 }),
])

const DEFAULT_OPTIONS = Object.freeze({
  candidateSpacingKm: 24,
  minimumDistanceKm: 12,
  maximumCandidates: 2_000_000,
  maximumVectorZoom: 8,
  maximumRasterZoom: 4,
  rasterTileSize: 128,
  shoreSpacingKm: 70,
  ecotoneFeatherKm: 20,
})

const ALL_SNAPSHOTS_VISIBLE = buildVisibilityMask(MAP_ART_SNAPSHOT_YEARS.map(() => true))
const FAMILY_COLORS = Object.freeze({
  'tropical-moist-forest': [57, 105, 74],
  'tropical-dry-forest': [126, 132, 77],
  'tropical-conifer-forest': [55, 104, 78],
  'temperate-broadleaf-forest': [85, 119, 75],
  'temperate-conifer-forest': [65, 102, 78],
  'boreal-forest': [79, 108, 91],
  'tropical-grassland': [146, 139, 76],
  'temperate-grassland': [151, 145, 91],
  'flooded-grassland': [90, 130, 111],
  'montane-grassland': [127, 137, 101],
  tundra: [143, 151, 137],
  'mediterranean-woodland': [125, 129, 75],
  desert: [184, 159, 105],
  mangrove: [55, 111, 91],
})

const COVERAGE_PROBE_POINTS = Object.freeze({
  levant: [35.2, 32.2],
  amazon: [-63, -3],
  congo: [23, -2],
  andes: [-72, -15],
  'eurasian-steppe': [60, 50],
  gobi: [105, 42],
  'southeast-asian-tropics': [104.9, 12.5],
  sahel: [15, 14],
  'australian-interior': [134, -24],
  arctic: [-105, 70],
  'sahara-nile': [31, 25],
  oslofjord: [10.7, 59.5],
  world: [0, 0],
})

/**
 * Builds one immutable, precomputed SQLite pack from exact reviewed inputs.
 * No network access occurs here. The caller must provide 30 source artifacts:
 * RESOLVE, ETOPO, Natural Earth land, lakes, bathymetry and rivers, twelve
 * HYDE land-use archives, and twelve matching HYDE population archives, plus
 * the tracked art root.
 */
export async function buildWorldMapArtPack({
  outputPath,
  inputPaths,
  sourceManifestPath = resolve('reviewed-sources/map-art/sources.json'),
  artManifestPath = resolve('reviewed-sources/map-art/art-assets.json'),
  crosswalkPath = resolve('reviewed-sources/map-art/family-crosswalk.json'),
  placementModelPath = resolve('reviewed-sources/map-art/placement-model.json'),
  overwrite = false,
  options = {},
  onProgress = () => {},
} = {}) {
  if (typeof outputPath !== 'string' || outputPath.length === 0) throw new TypeError('MAP_ART_OUTPUT_PATH_MISSING')
  const settings = normalizeOptions(options)
  const destination = resolve(outputPath)
  await mkdir(dirname(destination), { recursive: true })
  if (!overwrite && await pathExists(destination)) throw new Error(`MAP_ART_OUTPUT_EXISTS:${destination}`)
  const temporary = `${destination}.building-${process.pid}`
  if (await pathExists(temporary)) await unlink(temporary)

  const manifests = await loadReviewedMapArtManifests({ sourceManifestPath, artManifestPath, crosswalkPath, placementModelPath })
  const verified = await verifyWorldMapArtInputPlan(manifests, inputPaths, { onProgress })
  const fingerprint = buildFingerprint(manifests, verified, settings)
  let database = null
  let etopo = null
  try {
    onProgress({ stage: 'load', message: 'Reading reviewed ecoregions.' })
    const regions = await loadResolveEcoregions(verified.resolve.path)
    const regionLookup = createPolygonLookup(regions, { boundaryBucketDegrees: 1 })
    onProgress({ stage: 'load', message: 'Reading reviewed physical land.' })
    const land = await loadNaturalEarthLand(verified.land.path, {
      expectedRecords: verified.land.pin.expectedRecords,
    })
    const landLookup = createPolygonLookup(land, { bucketDegrees: 3 })
    onProgress({ stage: 'load', message: 'Reading reviewed inland water.' })
    const lakes = await loadNaturalEarthLakes(verified.lakes.path, {
      expectedRecords: verified.lakes.pin.expectedRecords,
    })
    const lakeLookup = createPolygonLookup(lakes, { bucketDegrees: 3 })
    onProgress({ stage: 'load', message: 'Reading reviewed bathymetry.' })
    const bathymetry = await loadNaturalEarthBathymetry(verified.bathymetry.path)
    const bathymetryLookups = createBathymetryPartLookups(bathymetry)
    onProgress({ stage: 'load', message: 'Reading reviewed rivers and lake centerlines.' })
    const rivers = await loadNaturalEarthRivers(verified.rivers.path, {
      expectedRecords: verified.rivers.pin.expectedRecords,
      expectedGeometryRecords: verified.rivers.pin.expectedGeometryRecords,
    })
    const riverLookup = createRiverSegmentLookup(rivers)
    etopo = await openEtopoGeoTiff(verified.etopo.path, {
      expectedBytes: verified.etopo.pin.bytes,
      expectedSha256: verified.etopo.pin.sha256,
      cacheTiles: 96,
    })

    database = new DatabaseSync(temporary)
    database.exec('PRAGMA page_size = 4096; PRAGMA auto_vacuum = NONE;')
    createWorldMapArtSchema(database)
    insertPackContract(database, manifests, verified, fingerprint, regionLookup, landLookup, lakeLookup, settings)

    onProgress({ stage: 'placement', message: 'Sampling one stable global engraving grid.' })
    const candidates = await buildTerrainCandidates(
      regionLookup,
      landLookup,
      lakeLookup,
      etopo,
      settings,
      onProgress,
      rivers,
      riverLookup,
      bathymetryLookups,
      manifests.crosswalk.families,
    )
    const biomeWashes = database.prepare(`
      INSERT INTO raster_tiles (layer, snapshot_year, z, x, y, png, byte_count, width, height, sha256)
      VALUES ('biome-wash', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    onProgress({ stage: 'biome-wash-base', message: 'Caching timeless biome color and land geometry.' })
    let biomeWashBases = buildBiomeWashBasePyramid(
      regionLookup,
      landLookup,
      lakeLookup,
      settings,
      onProgress,
    )
    for (let snapshotIndex = 0; snapshotIndex < MAP_ART_SNAPSHOT_YEARS.length; snapshotIndex += 1) {
      const year = MAP_ART_SNAPSHOT_YEARS[snapshotIndex]
      onProgress({ stage: 'land-use', year, message: `Applying HYDE land use for ${year}.` })
      const grids = await loadHydeSnapshotGrids(verified.landUse.get(year), verified.population.get(year))
      applySnapshotVisibility(candidates.ground, grids, snapshotIndex)
      insertBiomeWashPyramid(database, biomeWashes, biomeWashBases, grids, year, settings, onProgress)
    }
    biomeWashBases = null

    const ground = finalizeGroundFeatures(candidates.ground, manifests.crosswalk, settings)
    const relief = finalizeReliefFeatures(candidates.relief, settings)
    const coastBand = bathymetry.find((band) => band.depth === 0)
    const shore = finalizeShoreFeatures(sampleShorePoints(coastBand, { minimumDistanceKm: settings.shoreSpacingKm }))
    const decor = buildDecorCandidates(regionLookup, landLookup, lakeLookup, bathymetryLookups)
    onProgress({ stage: 'vector', message: 'Writing deterministic point vector tiles.' })
    insertVectorPyramid(database, { ground, relief, shore, decor }, settings, onProgress)
    onProgress({ stage: 'raster', message: 'Writing relief, water-depth, and coast rasters.' })
    await insertStaticRasterPyramids(database, lakeLookup, bathymetryLookups, etopo, settings, onProgress)

    database.exec('PRAGMA foreign_keys = ON; VACUUM;')
    database.close()
    database = null
    await inspectWorldMapArtPack({
      validator: {
        databaseAssetId: 'map-art',
        expectedSourceIds: [...WORLD_MAP_ART_REQUIRED_SOURCE_IDS],
        expectedSnapshotYears: [...MAP_ART_SNAPSHOT_YEARS],
      },
    }, new Map([['map-art', temporary]]))
    const byteCount = (await stat(temporary)).size
    const sha256 = await sha256File(temporary)
    if (overwrite && await pathExists(destination)) await unlink(destination)
    await rename(temporary, destination)
    return Object.freeze({ path: destination, bytes: byteCount, sha256, buildFingerprint: fingerprint })
  } catch (error) {
    database?.close()
    await unlink(temporary).catch(() => undefined)
    throw error
  } finally {
    await etopo?.close().catch(() => undefined)
  }
}

export function buildFingerprint(manifests, verified, options) {
  const assets = [
    verified.resolve.pin,
    verified.land.pin,
    verified.lakes.pin,
    verified.etopo.pin,
    verified.bathymetry.pin,
    verified.rivers.pin,
  ]
  for (const year of MAP_ART_SNAPSHOT_YEARS) {
    assets.push(verified.landUse.get(year).pin, verified.population.get(year).pin)
  }
  return hashBytes(Buffer.from(canonicalJson({
    builderVersion: WORLD_MAP_ART_BUILDER_VERSION,
    placementVersion: MAP_ART_PLACEMENT_VERSION,
    manifestHashes: manifests.hashes,
    assets: assets.map(({ id, url, bytes, sha256 }) => ({ id, url, bytes, sha256 })),
    options,
  }), 'utf8'))
}

function normalizeOptions(options) {
  const value = { ...DEFAULT_OPTIONS, ...options }
  for (const key of ['candidateSpacingKm', 'minimumDistanceKm', 'shoreSpacingKm', 'ecotoneFeatherKm']) {
    if (!(Number.isFinite(value[key]) && value[key] > 0)) throw new TypeError(`MAP_ART_OPTION_INVALID:${key}`)
  }
  for (const [key, maximum] of [['maximumCandidates', 10_000_000], ['maximumVectorZoom', 14], ['maximumRasterZoom', 8], ['rasterTileSize', 512]]) {
    if (!Number.isInteger(value[key]) || value[key] < 0 || value[key] > maximum) throw new TypeError(`MAP_ART_OPTION_INVALID:${key}`)
  }
  if (value.maximumCandidates < 1 || value.rasterTileSize < 16) throw new TypeError('MAP_ART_OPTION_BOUNDS_INVALID')
  if (value.candidateSpacingKm < 8 || value.maximumCandidates < 3) throw new TypeError('MAP_ART_OPTION_BOUNDS_INVALID')
  return Object.freeze(value)
}

export function familyWeightsAt(regionLookup, region, longitude, latitude, featherWidthKm = 20) {
  const primaryFamily = MAP_ART_FAMILIES[region.biomeNumber - 1]
  if (!primaryFamily) throw new Error(`MAP_ART_ECOTONE_PRIMARY_FAMILY_MISSING:${region.biomeNumber}`)
  const transition = nearestPolygonTransition(regionLookup, region, longitude, latitude, {
    maximumDistanceKm: featherWidthKm,
  })
  if (!transition) return Object.freeze({ [primaryFamily]: 1 })
  const neighborFamily = MAP_ART_FAMILIES[transition.neighbor.biomeNumber - 1]
  if (!neighborFamily || neighborFamily === primaryFamily) return Object.freeze({ [primaryFamily]: 1 })
  return featherFamilyWeights({
    primaryFamily,
    neighborFamily,
    signedDistanceKm: transition.distanceKm,
    featherWidthKm,
  })
}

export function vectorFeatureBudgets(zoom) {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 14) throw new TypeError('MAP_ART_VECTOR_BUDGET_ZOOM_INVALID')
  return VECTOR_FEATURE_BUDGETS[Math.min(zoom, VECTOR_FEATURE_BUDGETS.length - 1)]
}

async function buildTerrainCandidates(
  regionLookup,
  landLookup,
  lakeLookup,
  etopo,
  settings,
  onProgress,
  rivers,
  riverLookup,
  bathymetryLookups,
  crosswalk,
) {
  const ground = []
  const relief = []
  const latitudeStep = settings.candidateSpacingKm / 111.32
  let row = 0
  for (let baseLatitude = -84.9; baseLatitude <= 84.9; baseLatitude += latitudeStep) {
    const latitude = Math.min(84.9, baseLatitude + (stableUnit(`map-art:lat:${row}`) - 0.5) * latitudeStep * 0.55)
    const longitudeStep = Math.min(3, latitudeStep / Math.max(0.12, Math.cos(latitude * Math.PI / 180)))
    let column = 0
    for (let baseLongitude = -180; baseLongitude < 180; baseLongitude += longitudeStep) {
      const longitude = wrapLongitude(baseLongitude + (stableUnit(`map-art:lon:${row}:${column}`) - 0.5) * longitudeStep * 0.55)
      const region = locatePolygon(regionLookup, longitude, latitude)
      column += 1
      if (!region || !isPhysicalLand(landLookup, lakeLookup, longitude, latitude)) continue
      const terrain = await etopo.terrain(longitude, latitude)
      if (!Number.isFinite(terrain.elevation) || !Number.isFinite(terrain.slope)) continue
      const id = `${row}:${column}:${region.ecoregionId}`
      const primaryFamily = MAP_ART_FAMILIES[region.biomeNumber - 1]
      const familyWeights = familyWeightsAt(
        regionLookup,
        region,
        longitude,
        latitude,
        settings.ecotoneFeatherKm,
      )
      let family = selectWeightedFamily(familyWeights, `map-art:ecotone:${id}`)
      // RESOLVE biome 14 is the only available reviewed intertidal mask. Do
      // not let feathering place mangrove symbols outside that source class.
      if (family === 'mangrove' && primaryFamily !== 'mangrove') family = primaryFamily
      const isIntertidal = primaryFamily === 'mangrove' && family === 'mangrove'
      const river = nearestRiverContext(riverLookup, longitude, latitude, { maximumDistanceKm: 25 })
      const isCoastal = requiresCoastalContext(crosswalk, {
        family,
        ecoregionId: region.ecoregionId,
        realm: region.realm,
        latitude,
      }) && isNearMappedOcean(bathymetryLookups, longitude, latitude)
      const baseDensity = 0.82
      const weight = placementWeight({
        family,
        latitude,
        elevationMeters: terrain.elevation,
        slopeDegrees: terrain.slope,
        isLand: true,
        isIntertidal,
        distanceToRiverKm: river?.distanceKm ?? Infinity,
        distanceToCoastKm: isIntertidal ? 0 : Infinity,
        baseDensity,
      })
      if (weight > 0) {
        ground.push({
          id,
          longitude,
          latitude,
          family,
          primaryFamily,
          ecoregionId: region.ecoregionId,
          ecoregionName: region.name,
          realm: region.realm,
          isCoastal,
          terrain,
          distanceToRiverKm: river?.distanceKm ?? Infinity,
          isDelta: false,
          baseDensity,
          visibilityMask: 0,
        })
      }
      const reliefCandidate = await classifyReliefCandidate(etopo, longitude, latitude, terrain, settings)
      if (reliefCandidate) {
        relief.push({
          id: `relief:${id}`,
          longitude,
          latitude,
          family,
          sprite: reliefCandidate.sprite,
          weight: reliefCandidate.weight,
          visibilityMask: ALL_SNAPSHOTS_VISIBLE,
          kind: 'relief',
          rotation: reliefCandidate.rotation,
        })
        if (relief.length > Math.max(1, Math.floor(settings.maximumCandidates / 3))) {
          throw new Error(`MAP_ART_RELIEF_CANDIDATE_LIMIT:${relief.length}`)
        }
      }
      if (ground.length > settings.maximumCandidates) throw new Error(`MAP_ART_CANDIDATE_LIMIT:${ground.length}`)
    }
    row += 1
    if (row % 80 === 0) onProgress({ stage: 'placement', rows: row, candidates: ground.length })
  }
  await appendRiverGroundCandidates({
    ground,
    regionLookup,
    landLookup,
    lakeLookup,
    etopo,
    settings,
    rivers,
    riverLookup,
    bathymetryLookups,
    crosswalk,
    onProgress,
  })
  if (ground.length === 0 || relief.length === 0) throw new Error('MAP_ART_GLOBAL_CANDIDATES_EMPTY')
  return { ground, relief }
}

export async function classifyReliefCandidate(etopo, longitude, latitude, terrain, settings) {
  if (terrain.slope < 9 || terrain.elevation <= 80) return null
  const stepKm = Math.min(12, Math.max(3, settings.candidateSpacingKm * 0.35))
  const aspect = Number.isFinite(terrain.aspect) ? terrain.aspect : 0
  const sampleAxis = async (axisDegrees) => {
    const radians = axisDegrees * Math.PI / 180
    const latitudeOffset = Math.cos(radians) * stepKm / 110.574
    const longitudeOffset = Math.sin(radians) * stepKm
      / (111.32 * Math.max(0.08, Math.cos(latitude * Math.PI / 180)))
    return Promise.all([
      etopo.elevation(wrapLongitude(longitude + longitudeOffset), latitude + latitudeOffset),
      etopo.elevation(wrapLongitude(longitude - longitudeOffset), latitude - latitudeOffset),
    ])
  }
  const [[forward, backward], [left, right]] = await Promise.all([
    sampleAxis(aspect),
    sampleAxis(aspect + 90),
  ])
  if (![forward, backward, left, right].every(Number.isFinite)) return null
  const axisRises = [
    terrain.elevation - Math.max(forward, backward),
    terrain.elevation - Math.max(left, right),
  ]
  const ridgeRise = Math.max(...axisRises)
  // A ridge must rise on at least one sampled axis. A normal hillside is
  // lower along aspect and approximately flat across it, so a zero threshold
  // would incorrectly retain the hillside.
  if (ridgeRise < 20) return null
  const sprite = axisRises.every((rise) => rise >= 65) && terrain.elevation >= 700
    ? 'relief-peak-mark'
    : terrain.elevation >= 2_800
      ? 'high-range'
      : terrain.slope >= 18
        ? 'relief-hachure-major'
        : 'relief-hachure-secondary'
  return {
    sprite,
    rotation: normalizeRotation((Number.isFinite(terrain.aspect) ? terrain.aspect : 0) + 90),
    weight: Math.min(1, Math.max(0.2, (terrain.slope - 7) / 22 + Math.max(0, ridgeRise) / 300)),
  }
}

async function appendRiverGroundCandidates({
  ground,
  regionLookup,
  landLookup,
  lakeLookup,
  etopo,
  settings,
  rivers,
  riverLookup,
  bathymetryLookups,
  crosswalk,
  onProgress,
}) {
  const corridor = sampleMajorRiverCorridorPoints(rivers, {
    maximumScalerank: 6,
    spacingKm: Math.min(18, settings.candidateSpacingKm),
    maximumPoints: Math.max(0, settings.maximumCandidates - ground.length),
  })
  let added = 0
  for (const point of corridor) {
    const located = locateLandNear(regionLookup, landLookup, lakeLookup, point.longitude, point.latitude)
    if (!located) continue
    const terrain = await etopo.terrain(located.longitude, located.latitude)
    if (!Number.isFinite(terrain.elevation) || !Number.isFinite(terrain.slope)) continue
    const primaryFamily = MAP_ART_FAMILIES[located.region.biomeNumber - 1]
    if (!primaryFamily) continue
    const weights = familyWeightsAt(
      regionLookup,
      located.region,
      located.longitude,
      located.latitude,
      settings.ecotoneFeatherKm,
    )
    let family = selectWeightedFamily(weights, `map-art:river-family:${point.id}`)
    if (family === 'mangrove' && primaryFamily !== 'mangrove') family = primaryFamily
    // Low-slope major river corridors interleave source-family vegetation with
    // the flooded-grassland reed kit. This is a placement modifier, not a new
    // semantic ecoregion boundary.
    if (family !== 'mangrove' && terrain.slope <= 12 && stableUnit(`map-art:river-wetland:${point.id}`) < 0.45) {
      family = 'flooded-grassland'
    }
    const isIntertidal = family === 'mangrove' && primaryFamily === 'mangrove'
    const river = nearestRiverContext(riverLookup, located.longitude, located.latitude, { maximumDistanceKm: 25 })
    if (!river) continue
    const isCoastal = requiresCoastalContext(crosswalk, {
      family,
      ecoregionId: located.region.ecoregionId,
      realm: located.region.realm,
      latitude: located.latitude,
    }) && isNearMappedOcean(bathymetryLookups, located.longitude, located.latitude)
    const baseDensity = 0.92
    const weight = placementWeight({
      family,
      latitude: located.latitude,
      elevationMeters: terrain.elevation,
      slopeDegrees: terrain.slope,
      isLand: true,
      isIntertidal,
      distanceToRiverKm: river.distanceKm,
      distanceToCoastKm: isIntertidal ? 0 : Infinity,
      baseDensity,
    })
    if (weight <= 0) continue
    ground.push({
      id: `river:${point.id}`,
      longitude: located.longitude,
      latitude: located.latitude,
      family,
      primaryFamily,
      ecoregionId: located.region.ecoregionId,
      ecoregionName: located.region.name,
      realm: located.region.realm,
      isCoastal,
      terrain,
      distanceToRiverKm: river.distanceKm,
      isDelta: false,
      baseDensity,
      visibilityMask: 0,
    })
    added += 1
    if (ground.length > settings.maximumCandidates) throw new Error(`MAP_ART_CANDIDATE_LIMIT:${ground.length}`)
  }

  for (const endpoint of majorRiverEndpoints(riverLookup, {
    maximumScalerank: 6,
    featureClass: 'River',
    degreeOneOnly: true,
  })) {
    if (!isNearMappedOcean(bathymetryLookups, endpoint.longitude, endpoint.latitude)) continue
    const located = locateLandNear(regionLookup, landLookup, lakeLookup, endpoint.longitude, endpoint.latitude)
    if (!located) continue
    const terrain = await etopo.terrain(located.longitude, located.latitude)
    if (!Number.isFinite(terrain.elevation) || !Number.isFinite(terrain.slope)) continue
    if (terrain.elevation > 120) continue
    const inner = locateLandNear(regionLookup, landLookup, lakeLookup, endpoint.innerLongitude, endpoint.innerLatitude)
    if (!inner) continue
    const innerElevation = await etopo.elevation(inner.longitude, inner.latitude)
    if (!Number.isFinite(innerElevation) || innerElevation < terrain.elevation - 15) continue
    const river = nearestRiverContext(riverLookup, located.longitude, located.latitude, { maximumDistanceKm: 25 })
    if (!river) continue
    const primaryFamily = MAP_ART_FAMILIES[located.region.biomeNumber - 1]
    const baseDensity = 1
    const weight = placementWeight({
      family: 'flooded-grassland',
      latitude: located.latitude,
      elevationMeters: terrain.elevation,
      slopeDegrees: terrain.slope,
      isLand: true,
      isDelta: true,
      distanceToRiverKm: river.distanceKm,
      baseDensity,
    })
    if (weight <= 0) continue
    ground.push({
      id: `river-mouth:${endpoint.riverId}:${endpoint.end}:${located.longitude.toFixed(5)}:${located.latitude.toFixed(5)}`,
      longitude: located.longitude,
      latitude: located.latitude,
      family: 'flooded-grassland',
      primaryFamily,
      ecoregionId: located.region.ecoregionId,
      ecoregionName: located.region.name,
      realm: located.region.realm,
      terrain,
      distanceToRiverKm: river.distanceKm,
      isDelta: true,
      baseDensity,
      visibilityMask: 0,
    })
    added += 1
    if (ground.length > settings.maximumCandidates) throw new Error(`MAP_ART_CANDIDATE_LIMIT:${ground.length}`)
  }
  onProgress({ stage: 'placement', riverCandidates: added })
}

function locateLandNear(regionLookup, landLookup, lakeLookup, longitude, latitude) {
  const latitudeOffsets = [0, 0.04, -0.04, 0, 0, 0.08, -0.08]
  const longitudeOffsets = [0, 0, 0, 0.04, -0.04, 0, 0]
  for (let index = 0; index < latitudeOffsets.length; index += 1) {
    const candidateLatitude = Math.max(-84.9, Math.min(84.9, latitude + latitudeOffsets[index]))
    const candidateLongitude = wrapLongitude(longitude + longitudeOffsets[index]
      / Math.max(0.15, Math.cos(candidateLatitude * Math.PI / 180)))
    if (!isPhysicalLand(landLookup, lakeLookup, candidateLongitude, candidateLatitude)) continue
    const region = locatePolygon(regionLookup, candidateLongitude, candidateLatitude)
    if (region) return { region, longitude: candidateLongitude, latitude: candidateLatitude }
  }
  return null
}

export function isPhysicalLand(landLookup, lakeLookup, longitude, latitude) {
  return Boolean(locatePolygon(landLookup, longitude, latitude))
    && !locatePolygon(lakeLookup, longitude, latitude)
}

export function createBathymetryPartLookups(bands, { bucketDegrees = 6 } = {}) {
  if (!Array.isArray(bands) || bands.length === 0 || !(Number.isFinite(bucketDegrees) && bucketDegrees > 0)) {
    throw new TypeError('MAP_ART_BATHYMETRY_LOOKUP_INVALID')
  }
  return bands.map((band) => {
    if (!Number.isFinite(band?.depth) || band.depth < 0
      || band.geometry?.type !== 'MultiPolygon'
      || !Array.isArray(band.geometry.coordinates)
      || band.geometry.coordinates.length === 0) {
      throw new TypeError('MAP_ART_BATHYMETRY_BAND_INVALID')
    }
    const sourceId = typeof band.sourceId === 'string' && band.sourceId.length > 0
      ? band.sourceId
      : 'natural-earth-bathymetry'
    const parts = band.geometry.coordinates.map((polygon, partIndex) => {
      const geometry = { type: 'MultiPolygon', coordinates: [polygon] }
      return Object.freeze({
        bathymetryPartId: `${sourceId}:${band.depth}:${partIndex}`,
        sourceId,
        sourceBand: band,
        depth: band.depth,
        partIndex,
        geometry,
        bounds: geometryBounds(geometry),
      })
    })
    return Object.freeze({
      band,
      parts: Object.freeze(parts),
      lookup: createPolygonLookup(parts, { bucketDegrees }),
    })
  })
}

export function isNearMappedOcean(bathymetryLookups, longitude, latitude) {
  const latitudeOffset = 0.15
  const longitudeOffset = 0.15 / Math.max(0.15, Math.cos(latitude * Math.PI / 180))
  return [
    [longitude, latitude],
    [longitude + longitudeOffset, latitude],
    [longitude - longitudeOffset, latitude],
    [longitude, latitude + latitudeOffset],
    [longitude, latitude - latitudeOffset],
  ].some(([candidateLongitude, candidateLatitude]) => (
    candidateLatitude > -85
    && candidateLatitude < 85
    && bathymetryDepthAt(bathymetryLookups, wrapLongitude(candidateLongitude), candidateLatitude) !== null
  ))
}

const DECOR_OPEN_WATER_DEPTH_METERS = 1_000
const DECOR_INTERIOR_RADIUS_KM = 70

/**
 * Builds presentation-only empty-zone anchors from the reviewed physical map.
 * One deterministic probe belongs to each canonical candidate tile. Its id,
 * position, and rank depend only on that tile; source geometry only decides
 * whether the fixed probe is an eligible open-water or desert interior point.
 */
export function buildDecorCandidates(
  regionLookup,
  landLookup,
  lakeLookup,
  bathymetryLookups,
  { candidateZoom = WORLD_MAP_ART_DECOR_CANDIDATE_ZOOM } = {},
) {
  if (!Number.isInteger(candidateZoom) || candidateZoom < 0 || candidateZoom > 14) {
    throw new TypeError('MAP_ART_DECOR_CANDIDATE_ZOOM_INVALID')
  }
  if (!regionLookup || !landLookup || !lakeLookup || !Array.isArray(bathymetryLookups) || bathymetryLookups.length === 0) {
    throw new TypeError('MAP_ART_DECOR_CANDIDATE_INPUTS_INVALID')
  }
  const dimension = 2 ** candidateZoom
  const features = []
  for (let y = 0; y < dimension; y += 1) {
    for (let x = 0; x < dimension; x += 1) {
      const tileKey = `${candidateZoom}/${x}/${y}`
      const longitudeFraction = 0.2 + stableUnit(`${PLACEMENT_SEED}:decor:${tileKey}:x`) * 0.6
      const latitudeFraction = 0.2 + stableUnit(`${PLACEMENT_SEED}:decor:${tileKey}:y`) * 0.6
      const { longitude, latitude } = tilePixelLongitudeLatitude(
        { z: candidateZoom, x, y },
        longitudeFraction,
        latitudeFraction,
        1,
      )
      const zone = classifyDecorCandidateZone(
        regionLookup,
        landLookup,
        lakeLookup,
        bathymetryLookups,
        longitude,
        latitude,
      )
      if (!zone) continue
      const numericId = y * dimension + x + 1
      const rank = stableHash32(`${PLACEMENT_SEED}:decor:${tileKey}:rank`) & 0xffff
      features.push(Object.freeze({
        id: `decor:${tileKey}`,
        numericId,
        longitude,
        latitude,
        revealRank: rank,
        properties: Object.freeze({ zone, rank }),
      }))
    }
  }
  return Object.freeze(features)
}

export function classifyDecorCandidateZone(
  regionLookup,
  landLookup,
  lakeLookup,
  bathymetryLookups,
  longitude,
  latitude,
) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || latitude <= -85 || latitude >= 85) return null
  const probes = decorInteriorProbes(longitude, latitude, DECOR_INTERIOR_RADIUS_KM)
  if (probes.every((point) => !locatePolygon(landLookup, point.longitude, point.latitude)
    && bathymetryDepthAt(bathymetryLookups, point.longitude, point.latitude) >= DECOR_OPEN_WATER_DEPTH_METERS)) {
    return 'open-water'
  }
  if (probes.every((point) => {
    if (!isPhysicalLand(landLookup, lakeLookup, point.longitude, point.latitude)) return false
    const region = locatePolygon(regionLookup, point.longitude, point.latitude)
    return region && MAP_ART_FAMILIES[region.biomeNumber - 1] === 'desert'
  })) {
    return 'desert'
  }
  return null
}

function decorInteriorProbes(longitude, latitude, radiusKm) {
  const latitudeOffset = radiusKm / 110.574
  const longitudeOffset = radiusKm / (111.32 * Math.max(0.12, Math.cos(latitude * Math.PI / 180)))
  return [
    { longitude: wrapLongitude(longitude), latitude },
    { longitude: wrapLongitude(longitude + longitudeOffset), latitude },
    { longitude: wrapLongitude(longitude - longitudeOffset), latitude },
    { longitude: wrapLongitude(longitude), latitude: Math.min(84.9, latitude + latitudeOffset) },
    { longitude: wrapLongitude(longitude), latitude: Math.max(-84.9, latitude - latitudeOffset) },
  ]
}

export function applySnapshotVisibility(candidates, grids, snapshotIndex) {
  for (const candidate of candidates) {
    const areaKm2 = cellAreaKm2(candidate.latitude - grids.cropland.cellsize / 2, grids.cropland.cellsize)
    const cropland = sampleHydeGrid(grids.cropland, candidate.longitude, candidate.latitude) / areaKm2 >= 0.1
    const builtup = sampleHydeGrid(grids.builtup, candidate.longitude, candidate.latitude) / areaKm2 >= 0.1
    const pasture = sampleHydeGrid(grids.pasture, candidate.longitude, candidate.latitude) / areaKm2 >= 0.1
    const rangeland = sampleHydeGrid(grids.rangeland, candidate.longitude, candidate.latitude) / areaKm2 >= 0.1
    const weight = placementWeight({
      family: candidate.family,
      latitude: candidate.latitude,
      elevationMeters: candidate.terrain.elevation,
      slopeDegrees: candidate.terrain.slope,
      isLand: true,
      isIntertidal: candidate.family === 'mangrove' && candidate.primaryFamily === 'mangrove',
      isDelta: candidate.isDelta === true,
      distanceToRiverKm: candidate.distanceToRiverKm ?? Infinity,
      distanceToCoastKm: candidate.family === 'mangrove' && candidate.primaryFamily === 'mangrove' ? 0 : Infinity,
      cropland,
      builtup,
      pasture,
      rangeland,
      baseDensity: candidate.baseDensity,
    })
    if (weight > 0 && stableUnit(`map-art:visibility:${candidate.id}`) < weight) {
      candidate.visibilityMask = (candidate.visibilityMask | (1 << snapshotIndex)) >>> 0
    }
  }
}

function finalizeGroundFeatures(candidates, crosswalk, settings) {
  const sampled = sampleGlobalCandidates(candidates
    .filter((candidate) => candidate.visibilityMask !== 0)
    .map((candidate) => ({
      ...candidate,
      weight: 1,
      sprite: selectGroundSpritePart(crosswalk.families, candidate),
      kind: 'vegetation',
    })), {
    seed: `${PLACEMENT_SEED}:ground`,
    minimumDistanceKm: settings.minimumDistanceKm,
    cap: settings.maximumCandidates,
  })
  return assignNumericIds(sampled, 1)
}

function finalizeReliefFeatures(candidates, settings) {
  const rotations = new Map(candidates.map((candidate) => [candidate.id, candidate.rotation]))
  const sampled = sampleGlobalCandidates(candidates, {
    seed: `${PLACEMENT_SEED}:relief`,
    minimumDistanceKm: Math.max(settings.minimumDistanceKm * 2.2, 28),
    cap: Math.floor(settings.maximumCandidates / 3),
  }).map((feature) => ({ ...feature, rotation: rotations.get(feature.id) ?? feature.rotation }))
  return assignNumericIds(sampled, 1)
}

function finalizeShoreFeatures(points) {
  const features = points.map((point, index) => ({
    id: `shore:${point.longitude}:${point.latitude}`,
    longitude: point.longitude,
    latitude: point.latitude,
    sprite: 'shore-delta',
    rotation: normalizeRotation(point.rotation + Math.round((stableUnit(`shore:${index}:rotation`) - 0.5) * 8)),
    scale: 0.84 + stableUnit(`shore:${index}:scale`) * 0.3,
    revealRank: stableHash32(`shore:${point.longitude}:${point.latitude}`) & 0xffff,
    visibilityMask: ALL_SNAPSHOTS_VISIBLE,
    kind: 'shore',
  }))
  return assignNumericIds(features, 1)
}

function assignNumericIds(features, start) {
  return [...features].sort((left, right) => compareCodeUnits(String(left.id), String(right.id))).map((feature, index) => ({
    ...feature,
    numericId: start + index,
    properties: {
      sprite: feature.sprite,
      rotation: Number(feature.rotation),
      scale: Number(feature.scale),
      revealRank: Number(feature.revealRank),
      kind: feature.kind,
    },
  }))
}

function insertVectorPyramid(database, features, settings, onProgress) {
  const insert = database.prepare(`
    INSERT INTO vector_tiles (snapshot_year, z, x, y, pbf, byte_count, ground_glyph_count, sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (let zoom = 0; zoom <= settings.maximumVectorZoom; zoom += 1) {
    const budgets = vectorFeatureBudgets(zoom)
    const groundTiles = groupByTile(features.ground, zoom)
    const reliefTiles = groupByTile(features.relief, zoom)
    const shoreTiles = groupByTile(features.shore, zoom)
    const decorTiles = groupByTile(features.decor, zoom)
    for (const year of MAP_ART_SNAPSHOT_YEARS) {
      const coordinates = new Set([...groundTiles.keys(), ...reliefTiles.keys(), ...shoreTiles.keys(), ...decorTiles.keys()])
      const rows = []
      for (const coordinate of [...coordinates].sort(tileKeyOrder)) {
        const [x, y] = coordinate.split('/').map(Number)
        const ground = filterGroundGlyphsForTile(groundTiles.get(coordinate) ?? [], { year, zoom, cap: budgets.ground })
        const rankLimit = revealRankLimit(zoom)
        const relief = visibleStaticFeatures(reliefTiles.get(coordinate), rankLimit, budgets.relief)
        const shore = visibleStaticFeatures(shoreTiles.get(coordinate), rankLimit, budgets.shore)
        const decor = visibleStaticFeatures(decorTiles.get(coordinate), rankLimit, budgets.decor)
        if (ground.length === 0 && relief.length === 0 && shore.length === 0 && decor.length === 0) continue
        const pbf = encodeMapArtVectorTile([
          { name: 'ground_art', features: ground },
          { name: 'relief_art', features: relief },
          { name: 'shore_art', features: shore },
          { name: WORLD_MAP_ART_DECOR_CANDIDATE_LAYER, features: decor },
        ], { z: zoom, x, y })
        rows.push({ year, x, y, pbf, groundGlyphs: ground.length })
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        for (const row of rows) insert.run(row.year, zoom, row.x, row.y, row.pbf, row.pbf.length, row.groundGlyphs, hashBytes(row.pbf))
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    }
    onProgress({ stage: 'vector', zoom })
  }
}

function groupByTile(features, zoom) {
  const result = new Map()
  for (const feature of features) {
    const tile = canonicalTileForPoint(feature.longitude, feature.latitude, zoom)
    const key = `${tile.x}/${tile.y}`
    const values = result.get(key) ?? []
    values.push(feature)
    result.set(key, values)
  }
  return result
}

function visibleStaticFeatures(features = [], rankLimit, cap) {
  return features
    .filter((feature) => feature.revealRank <= rankLimit)
    .sort((left, right) => left.revealRank - right.revealRank || left.numericId - right.numericId)
    .slice(0, cap)
    .sort((left, right) => left.numericId - right.numericId)
}

function insertBiomeWashPyramid(database, insert, basePyramid, grids, year, settings, onProgress) {
  for (let zoom = 0; zoom <= settings.maximumRasterZoom; zoom += 1) {
    const dimension = 2 ** zoom
    const bases = basePyramid[zoom]
    if (!Array.isArray(bases) || bases.length !== dimension * dimension) {
      throw new Error(`MAP_ART_BIOME_WASH_BASE_INCOMPLETE:${zoom}`)
    }
    database.exec('BEGIN IMMEDIATE')
    try {
      for (let y = 0; y < dimension; y += 1) {
        for (let x = 0; x < dimension; x += 1) {
          const tile = { z: zoom, x, y }
          const png = renderBiomeWashSnapshotTile(
            tile,
            settings.rasterTileSize,
            bases[y * dimension + x],
            grids,
          )
          insert.run(year, zoom, x, y, png, png.length, settings.rasterTileSize, settings.rasterTileSize, hashBytes(png))
        }
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    onProgress({ stage: 'biome-wash', year, zoom })
  }
}

export function buildBiomeWashBasePyramid(regionLookup, landLookup, lakeLookup, settings, onProgress = () => {}) {
  const maximumRasterZoom = settings?.maximumRasterZoom
  const rasterTileSize = settings?.rasterTileSize
  const ecotoneFeatherKm = settings?.ecotoneFeatherKm
  if (!Number.isInteger(maximumRasterZoom) || maximumRasterZoom < 0 || maximumRasterZoom > 8
    || !Number.isInteger(rasterTileSize) || rasterTileSize < 16 || rasterTileSize > 512
    || !(Number.isFinite(ecotoneFeatherKm) && ecotoneFeatherKm > 0)) {
    throw new TypeError('MAP_ART_BIOME_WASH_BASE_OPTIONS_INVALID')
  }
  const pyramid = []
  for (let zoom = 0; zoom <= maximumRasterZoom; zoom += 1) {
    const dimension = 2 ** zoom
    const bases = []
    for (let y = 0; y < dimension; y += 1) {
      for (let x = 0; x < dimension; x += 1) {
        bases.push(renderBiomeWashBaseTile(
          { z: zoom, x, y },
          rasterTileSize,
          regionLookup,
          landLookup,
          lakeLookup,
          ecotoneFeatherKm,
        ))
      }
    }
    pyramid.push(bases)
    onProgress({ stage: 'biome-wash-base', zoom })
  }
  return pyramid
}

export function renderBiomeWashBaseTile(tile, size, regionLookup, landLookup, lakeLookup, ecotoneFeatherKm) {
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const { longitude, latitude } = tilePixelLongitudeLatitude(tile, x + 0.5, y + 0.5, size)
      if (!isPhysicalLand(landLookup, lakeLookup, longitude, latitude)) continue
      const region = locatePolygon(regionLookup, longitude, latitude)
      if (!region) continue
      const weights = familyWeightsAt(regionLookup, region, longitude, latitude, ecotoneFeatherKm)
      const color = blendFamilyColors(weights)
      if (!color) continue
      const offset = (y * size + x) * 4
      pixels[offset] = color[0]
      pixels[offset + 1] = color[1]
      pixels[offset + 2] = color[2]
      pixels[offset + 3] = 255
    }
  }
  return pixels
}

export function renderBiomeWashSnapshotTile(tile, size, basePixels, grids) {
  if (!(basePixels instanceof Uint8Array) || basePixels.length !== size * size * 4) {
    throw new TypeError('MAP_ART_BIOME_WASH_BASE_INVALID')
  }
  const pixels = Buffer.from(basePixels)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4
      if (pixels[offset + 3] === 0) continue
      const { longitude, latitude } = tilePixelLongitudeLatitude(tile, x + 0.5, y + 0.5, size)
      const areaKm2 = cellAreaKm2(latitude - grids.cropland.cellsize / 2, grids.cropland.cellsize)
      const cropland = sampleHydeGrid(grids.cropland, longitude, latitude) / areaKm2 >= 0.1
      const builtup = sampleHydeGrid(grids.builtup, longitude, latitude) / areaKm2 >= 0.1
      const pasture = sampleHydeGrid(grids.pasture, longitude, latitude) / areaKm2 >= 0.1
      const rangeland = sampleHydeGrid(grids.rangeland, longitude, latitude) / areaKm2 >= 0.1
      pixels[offset + 3] = builtup || cropland ? 18 : pasture ? 34 : rangeland ? 46 : 66
    }
  }
  return encodeRgbaPng(size, size, pixels)
}

export function renderBiomeWashTile(tile, size, regionLookup, landLookup, lakeLookup, grids, ecotoneFeatherKm) {
  return renderBiomeWashSnapshotTile(
    tile,
    size,
    renderBiomeWashBaseTile(
      tile,
      size,
      regionLookup,
      landLookup,
      lakeLookup,
      ecotoneFeatherKm,
    ),
    grids,
  )
}

function blendFamilyColors(weights) {
  const result = [0, 0, 0]
  for (const [family, weight] of Object.entries(weights)) {
    const color = FAMILY_COLORS[family]
    if (!color) throw new Error(`MAP_ART_FAMILY_COLOR_MISSING:${family}`)
    for (let channel = 0; channel < result.length; channel += 1) result[channel] += color[channel] * weight
  }
  return result.map(Math.round)
}

async function insertStaticRasterPyramids(database, lakeLookup, bathymetryLookups, etopo, settings, onProgress) {
  const insert = database.prepare(`
    INSERT INTO raster_tiles (layer, snapshot_year, z, x, y, png, byte_count, width, height, sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (let zoom = 0; zoom <= settings.maximumRasterZoom; zoom += 1) {
    const dimension = 2 ** zoom
    database.exec('BEGIN IMMEDIATE')
    try {
      for (let y = 0; y < dimension; y += 1) {
        for (let x = 0; x < dimension; x += 1) {
          const tile = { z: zoom, x, y }
          const tiles = await renderStaticRasterTiles(
            tile,
            settings.rasterTileSize,
            etopo,
            bathymetryLookups,
            lakeLookup,
          )
          for (const [layer, png] of [
            ['water-depth', tiles.waterDepth],
            ['coast-band', tiles.coastBand],
            ['dem', tiles.dem],
          ]) {
            insert.run(layer, WORLD_MAP_ART_TIMELESS_SNAPSHOT, zoom, x, y, png, png.length, settings.rasterTileSize, settings.rasterTileSize, hashBytes(png))
          }
        }
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    for (const stage of ['water-depth', 'coast-band', 'dem']) onProgress({ stage, zoom })
  }
}

export function classifyBathymetryTile(tile, size, bathymetryLookups) {
  const depths = new Int16Array(size * size)
  depths.fill(-1)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const { longitude, latitude } = tilePixelLongitudeLatitude(tile, x + 0.5, y + 0.5, size)
      const depth = bathymetryDepthAt(bathymetryLookups, longitude, latitude)
      if (depth !== null) depths[y * size + x] = depth
    }
  }
  return depths
}

function renderWaterTileFromDepths(size, depths, layer) {
  if (!(depths instanceof Int16Array) || depths.length !== size * size
    || (layer !== 'water-depth' && layer !== 'coast-band')) {
    throw new TypeError('MAP_ART_WATER_TILE_INPUT_INVALID')
  }
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const depth = depths[y * size + x]
      if (depth < 0) continue
      const offset = (y * size + x) * 4
      if (layer === 'coast-band') {
        if (depth > 200) continue
        pixels[offset] = 109
        pixels[offset + 1] = 139
        pixels[offset + 2] = 137
        pixels[offset + 3] = depth === 0 ? 72 : 32
      } else {
        const amount = Math.min(1, depth / 10_000)
        pixels[offset] = Math.round(151 - amount * 38)
        pixels[offset + 1] = Math.round(177 - amount * 45)
        pixels[offset + 2] = Math.round(176 - amount * 37)
        pixels[offset + 3] = Math.round(30 + amount * 50)
      }
    }
  }
  return encodeRgbaPng(size, size, pixels)
}

export async function renderDemTile(tile, size, etopo, bathymetryLookups, lakeLookup) {
  return renderDemTileFromDepths(
    tile,
    size,
    etopo,
    classifyBathymetryTile(tile, size, bathymetryLookups),
    lakeLookup,
  )
}

export async function renderStaticRasterTiles(tile, size, etopo, bathymetryLookups, lakeLookup) {
  const depths = classifyBathymetryTile(tile, size, bathymetryLookups)
  const waterDepth = renderWaterTileFromDepths(size, depths, 'water-depth')
  const coastBand = renderWaterTileFromDepths(size, depths, 'coast-band')
  const dem = await renderDemTileFromDepths(tile, size, etopo, depths, lakeLookup)
  return Object.freeze({ waterDepth, coastBand, dem })
}

async function renderDemTileFromDepths(tile, size, etopo, depths, lakeLookup) {
  if (!(depths instanceof Int16Array) || depths.length !== size * size) {
    throw new TypeError('MAP_ART_DEM_DEPTH_TILE_INVALID')
  }
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    const row = await Promise.all(Array.from({ length: size }, async (_, x) => {
      const point = tilePixelLongitudeLatitude(tile, x + 0.5, y + 0.5, size)
      if (depths[y * size + x] >= 0 || locatePolygon(lakeLookup, point.longitude, point.latitude)) {
        return { elevation: null, ocean: true }
      }
      return { elevation: await etopo.elevation(point.longitude, point.latitude), ocean: false }
    }))
    for (let x = 0; x < size; x += 1) {
      if (row[x].ocean) continue
      const elevation = Number.isFinite(row[x].elevation) ? row[x].elevation : -10_000
      const encoded = Math.max(0, Math.min(16_777_215, Math.round((elevation + 10_000) * 10)))
      const offset = (y * size + x) * 4
      pixels[offset] = (encoded >> 16) & 0xff
      pixels[offset + 1] = (encoded >> 8) & 0xff
      pixels[offset + 2] = encoded & 0xff
      pixels[offset + 3] = 255
    }
  }
  return encodeRgbaPng(size, size, pixels)
}

function insertPackContract(database, manifests, verified, fingerprint, regionLookup, landLookup, lakeLookup, settings) {
  const metadata = database.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  metadata.run('format', 'memex-study-world-map-art')
  metadata.run('placement_model', `global-metric-grid-v${MAP_ART_PLACEMENT_VERSION}:${manifests.hashes.placementModelPath}`)
  metadata.run('art_manifest_sha256', manifests.hashes.artManifestPath)
  metadata.run('build_fingerprint', fingerprint)
  insertBuiltPyramidMetadata(database, settings)

  const sources = sourceRows(manifests, verified)
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertAsset = database.prepare('INSERT INTO source_assets (source_id, asset_id, url, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
  for (const source of sources) {
    insertSource.run(source.id, source.label, source.version, source.sourceUrl, source.licenseId, source.licenseUrl, source.attribution, source.retrievedAt, canonicalJson(source.metadata))
    for (const asset of source.assets) insertAsset.run(source.id, asset.id, asset.url, asset.bytes, asset.sha256)
  }

  const insertSnapshot = database.prepare('INSERT INTO snapshots (year, source_label) VALUES (?, ?)')
  const insertInput = database.prepare('INSERT INTO snapshot_inputs (snapshot_year, source_id, channel, asset_id) VALUES (?, ?, ?, ?)')
  for (const year of MAP_ART_SNAPSHOT_YEARS) {
    const landUse = verified.landUse.get(year).pin
    const population = verified.population.get(year).pin
    insertSnapshot.run(year, `HYDE 3.3 ${landUse.yearToken}`)
    for (const channel of ['cropland', 'pasture', 'rangeland']) insertInput.run(year, 'hyde-landuse', channel, landUse.id)
    insertInput.run(year, 'hyde-landuse', 'builtup', population.id)
  }

  const insertRegister = database.prepare('INSERT INTO registers (id, sprite_suffix, minimum_zoom, maximum_zoom) VALUES (?, ?, ?, ?)')
  for (const register of MAP_ART_REGISTERS) insertRegister.run(register.id, register.id, register.minZoom, register.maxZoom)
  const insertVectorLayer = database.prepare('INSERT INTO vector_layers (name) VALUES (?)')
  for (const name of WORLD_MAP_ART_VECTOR_LAYERS) insertVectorLayer.run(name)
  const insertRasterLayer = database.prepare('INSERT INTO raster_layers (name, temporal) VALUES (?, ?)')
  for (const name of WORLD_MAP_ART_RASTER_LAYERS) insertRasterLayer.run(name, name === 'biome-wash' ? 1 : 0)

  const families = manifests.crosswalk.families
  const insertFamily = database.prepare('INSERT INTO biome_family_crosswalk (biome_number, family_id, sprite_id) VALUES (?, ?, ?)')
  for (const family of MAP_ART_FAMILIES) insertFamily.run(families[family].biomeNumber, family, families[family].sprite)
  const insertSprite = database.prepare(`
    INSERT INTO sprite_manifest (base_sprite, register_id, image_name, family_id, kind, width, height, sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const asset of [...manifests.art.assets].sort((left, right) => compareCodeUnits(left.id, right.id))) {
    const suffix = `-${asset.register}`
    if (!asset.id.endsWith(suffix)) throw new Error(`MAP_ART_SPRITE_REGISTER_NAME:${asset.id}`)
    const base = asset.baseSprite ?? asset.id.slice(0, -suffix.length)
    if (asset.id !== `${base}${suffix}`) throw new Error(`MAP_ART_SPRITE_BASE_NAME:${asset.id}`)
    const family = asset.kind === 'vegetation'
      ? (asset.family ?? Object.entries(families).find(([, entry]) => [entry.sprite, `${entry.sprite}-alt`].includes(base))?.[0] ?? null)
      : null
    insertSprite.run(base, asset.register, asset.id, family, asset.kind, asset.width, asset.height, asset.sha256)
  }

  const insertProbe = database.prepare(`
    INSERT INTO coverage_probes (id, longitude, latitude, snapshot_year, expected_family, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  for (const id of WORLD_MAP_ART_REQUIRED_PROBES) {
    const [longitude, latitude] = COVERAGE_PROBE_POINTS[id]
    const isLand = id !== 'world' && isPhysicalLand(landLookup, lakeLookup, longitude, latitude)
    const region = isLand ? locatePolygon(regionLookup, longitude, latitude) : null
    if (id !== 'world' && !region) throw new Error(`MAP_ART_COVERAGE_PROBE_FAMILY_MISSING:${id}`)
    const family = region ? MAP_ART_FAMILIES[region.biomeNumber - 1] : null
    insertProbe.run(id, longitude, latitude, 1500, family, 'Expected family is derived from the pinned RESOLVE polygon at build time.')
  }
}

export function insertBuiltPyramidMetadata(database, settings) {
  const insert = database.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  for (const [key, value] of [
    ['vector_maximum_zoom', settings.maximumVectorZoom],
    ['raster_maximum_zoom', settings.maximumRasterZoom],
    ['raster_tile_size', settings.rasterTileSize],
  ]) {
    if (!Number.isInteger(value) || value < 0) throw new TypeError(`MAP_ART_BUILD_METADATA_INVALID:${key}`)
    insert.run(key, String(value))
  }
}

function sourceRows(manifests, verified) {
  const byId = new Map(manifests.sources.sources.map((source) => [source.id, source]))
  const row = (id, assets, metadata = {}) => {
    const source = byId.get(id)
    return {
      id,
      label: source.label,
      version: source.version,
      sourceUrl: source.publisherPage,
      licenseId: source.licenseId,
      licenseUrl: source.licenseUrl,
      attribution: source.attribution,
      retrievedAt: source.retrievedAt,
      metadata: { publisher: source.publisher, ...metadata },
      assets,
    }
  }
  const landUseAssets = []
  for (const year of MAP_ART_SNAPSHOT_YEARS) landUseAssets.push(verified.landUse.get(year).pin, verified.population.get(year).pin)
  const population = byId.get('hyde-population')
  return [
    row('resolve-ecoregions', [verified.resolve.pin]),
    row('natural-earth-land', [verified.land.pin]),
    row('natural-earth-lakes', [verified.lakes.pin]),
    row('hyde-landuse', landUseAssets, {
      populationSource: {
        label: population.label,
        version: population.version,
        sourceUrl: population.publisherPage,
        licenseId: population.licenseId,
        attribution: population.attribution,
      },
    }),
    row('etopo-2022', [verified.etopo.pin]),
    row('natural-earth-bathymetry', [verified.bathymetry.pin]),
    row('natural-earth-rivers', [verified.rivers.pin]),
    {
      id: 'map-art-assets',
      label: 'Minnex Study engraved map art',
      version: `manifest-v${manifests.art.version}`,
      sourceUrl: 'https://github.com/ZarK/minnex.study/tree/main/assets/map-art',
      licenseId: 'AGPL-3.0-or-later',
      licenseUrl: 'https://www.gnu.org/licenses/agpl-3.0.html',
      attribution: 'Minnex Study project art',
      retrievedAt: manifests.sources.reviewedAt,
      metadata: { assetCount: manifests.art.assetCount },
      assets: [{
        id: 'map-art-assets-manifest',
        url: 'https://github.com/ZarK/minnex.study/blob/main/reviewed-sources/map-art/art-assets.json',
        bytes: manifests.bytes.artManifestPath,
        sha256: manifests.hashes.artManifestPath,
      }],
    },
  ]
}

function selectWeightedFamily(weights, seed) {
  const value = stableUnit(seed)
  let cumulative = 0
  for (const [family, weight] of Object.entries(weights)) {
    cumulative += weight
    if (value < cumulative) return family
  }
  return Object.keys(weights).at(-1)
}

function normalizeRotation(value) {
  return Math.round(((Number(value) + 180) % 360 + 360) % 360 - 180)
}

function tileKeyOrder(left, right) {
  const [leftX, leftY] = left.split('/').map(Number)
  const [rightX, rightY] = right.split('/').map(Number)
  return leftX - rightX || leftY - rightY
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function wrapLongitude(value) {
  return ((value + 180) % 360 + 360) % 360 - 180
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}
