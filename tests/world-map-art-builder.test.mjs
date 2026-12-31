import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'
import { inflateSync } from 'node:zlib'

import {
  assertZipMembers,
  createPolygonLookup,
  loadHydeSnapshotGrids,
  loadNaturalEarthLand,
  loadNaturalEarthLakes,
  locatePolygon,
  nearestPolygonTransition,
  sampleHydeGrid,
  sampleShorePoints,
  verifyZipMemberPin,
} from '../server/atlas/world/world-map-art-inputs.mjs'
import {
  applySnapshotVisibility,
  buildBiomeWashBasePyramid,
  buildDecorCandidates,
  buildWorldMapArtPack,
  classifyDecorCandidateZone,
  createBathymetryPartLookups,
  classifyReliefCandidate,
  familyWeightsAt,
  insertBuiltPyramidMetadata,
  isPhysicalLand,
  renderBiomeWashTile,
  renderBiomeWashSnapshotTile,
  renderDemTile,
  renderStaticRasterTiles,
  vectorFeatureBudgets,
} from '../server/atlas/world/world-map-art-builder.mjs'
import {
  createRiverSegmentLookup,
  majorRiverEndpoints,
  nearestRiverContext,
  sampleMajorRiverCorridorPoints,
} from '../server/atlas/world/world-map-art-rivers.mjs'
import {
  createWorldMapArtSchema,
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
  WORLD_MAP_ART_RASTER_LAYERS,
  WORLD_MAP_ART_REQUIRED_PROBES,
  WORLD_MAP_ART_REQUIRED_SOURCE_IDS,
  WORLD_MAP_ART_TIMELESS_SNAPSHOT,
  WORLD_MAP_ART_VECTOR_LAYERS,
} from '../server/atlas/world/world-map-art-schema.mjs'
import { canonicalTileForPoint, MAP_ART_FAMILIES, MAP_ART_REGISTERS, MAP_ART_SNAPSHOT_YEARS, nearestMapArtSnapshotIndex, stableUnit } from '../server/atlas/world/world-map-art-placement.mjs'
import { encodeMapArtVectorTile, encodeRgbaPng } from '../server/atlas/world/world-map-art-codec.mjs'
import { inspectWorldMapArtPack } from '../server/atlas/world/world-map-art-validator.mjs'

const reviewedRoot = resolve('reviewed-sources/map-art')

test('the Levant at 1457 BCE and worldwide Amazon, Congo, Eurasian steppe, Gobi, Andes, Sahel, Australian interior, Arctic, and Southeast Asian pictures keep their required registers and probes', () => {
  assert.equal(MAP_ART_SNAPSHOT_YEARS[nearestMapArtSnapshotIndex(-1456)], -999)
  assert.equal(MAP_ART_FAMILIES.includes('mediterranean-woodland'), true)
  assert.deepEqual(MAP_ART_REGISTERS.map((register) => register.id), ['world', 'region', 'battle'])
  assert.deepEqual(WORLD_MAP_ART_REQUIRED_PROBES, [
    'levant',
    'amazon',
    'congo',
    'andes',
    'eurasian-steppe',
    'gobi',
    'southeast-asian-tropics',
    'sahel',
    'australian-interior',
    'arctic',
    'sahara-nile',
    'oslofjord',
    'world',
  ])
})

test('the point MVT and RGBA PNG codecs are canonical and bounded', () => {
  const feature = (numericId, longitude, latitude, sprite, kind) => ({
    numericId,
    longitude,
    latitude,
    properties: { sprite, rotation: -7, scale: 1.125, revealRank: numericId, kind },
  })
  const layers = [
    { name: 'shore_art', features: [feature(3, -20, -10, 'shore-delta', 'shore')] },
    { name: 'ground_art', features: [feature(1, 35.2, 32.2, 'mediterranean-woodland', 'vegetation')] },
    { name: 'relief_art', features: [feature(2, 20, 10, 'relief-hachure-major', 'relief')] },
    { name: WORLD_MAP_ART_DECOR_CANDIDATE_LAYER, features: [{
      numericId: 4,
      longitude: -70,
      latitude: 10,
      properties: { zone: 'open-water', rank: 4 },
    }] },
  ]
  const first = encodeMapArtVectorTile(layers, { z: 0, x: 0, y: 0 })
  const second = encodeMapArtVectorTile([...layers].reverse(), { z: 0, x: 0, y: 0 })
  assert.deepEqual(first, second, 'source layer input order cannot change canonical MVT bytes')
  assert.ok(first.length > 0 && first.length < 1_048_576)

  const pixels = Buffer.from([40, 80, 120, 64, 10, 20, 30, 0])
  const png = encodeRgbaPng(2, 1, pixels)
  assert.deepEqual(png, encodeRgbaPng(2, 1, pixels))
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.throws(() => encodeRgbaPng(2, 2, pixels), /PIXEL_COUNT/)
})

test('HYDE population input is mandatory and its decompressed uopp bytes are pinned', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-map-art-hyde-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const grid = asciiGrid([0, 2, 3, 4])
  const landUsePath = join(directory, '0AD_lu.zip')
  const populationPath = join(directory, '0AD_pop.zip')
  const missingPopulationPath = join(directory, '0AD_pop-missing.zip')
  await writeFile(landUsePath, storedZip([
    ['cropland0ad.asc', grid],
    ['grazing0ad.asc', grid],
    ['pasture0ad.asc', grid],
    ['rangeland0ad.asc', grid],
  ]))
  const populationArchive = storedZip([['uopp_0AD.asc', grid]])
  await writeFile(populationPath, populationArchive)
  await writeFile(missingPopulationPath, storedZip([['popc_0AD.asc', grid]]))
  const memberPin = {
    id: 'hyde-population-0ad',
    requiredMember: 'uopp_0AD.asc',
    memberBytes: grid.length,
    memberSha256: sha256(grid),
  }
  assert.deepEqual(await verifyZipMemberPin(populationPath, memberPin), { bytes: grid.length, sha256: sha256(grid) })
  await assert.rejects(assertZipMembers(missingPopulationPath, ['uopp_0AD.asc']), /REQUIRED_MEMBER_MISSING/)

  const inputs = {
    landUse: { path: landUsePath, pin: { yearToken: '0AD', internalYear: 0 } },
    population: { path: populationPath, pin: { yearToken: '0AD', internalYear: 0, requiredMember: 'uopp_0AD.asc' } },
  }
  const grids = await loadHydeSnapshotGrids(inputs.landUse, inputs.population, { expectedShape: [2, 2] })
  assert.equal(sampleHydeGrid(grids.builtup, -179.5, -89.5), 3)
  await assert.rejects(
    loadHydeSnapshotGrids(inputs.landUse, { ...inputs.population, path: missingPopulationPath }, { expectedShape: [2, 2] }),
    /HYDE_MEMBER_MISSING:uopp/,
  )
})

test('adjacent source polygons feather deterministically and coast marks follow the source tangent', () => {
  const polygon = (west, east) => ({
    type: 'MultiPolygon',
    coordinates: [[[[west, -1], [east, -1], [east, 1], [west, 1], [west, -1]]]],
  })
  const primary = { ecoregionId: 'geometry-a', biomeNumber: 4, bounds: [-2, -1, 0, 1], geometry: polygon(-2, 0) }
  const neighbor = { ecoregionId: 'geometry-b', biomeNumber: 5, bounds: [0, -1, 2, 1], geometry: polygon(0, 2) }
  const lookup = createPolygonLookup([primary, neighbor], { bucketDegrees: 1, boundaryBucketDegrees: 1 })
  assert.equal(locatePolygon(lookup, -0.05, 0), primary)
  const transition = nearestPolygonTransition(lookup, primary, -0.05, 0, { maximumDistanceKm: 20 })
  assert.equal(transition.neighbor, neighbor)
  assert.ok(transition.distanceKm > 5 && transition.distanceKm < 6)
  const first = familyWeightsAt(lookup, primary, -0.05, 0, 20)
  const second = familyWeightsAt(lookup, primary, -0.05, 0, 20)
  assert.deepEqual(first, second)
  assert.ok(first['temperate-broadleaf-forest'] > 0.6 && first['temperate-broadleaf-forest'] < 0.7)
  assert.ok(first['temperate-conifer-forest'] > 0.3 && first['temperate-conifer-forest'] < 0.4)
  assert.deepEqual(familyWeightsAt(lookup, primary, -1, 0, 20), { 'temperate-broadleaf-forest': 1 })

  const shore = sampleShorePoints({ geometry: polygon(-1, 1) }, { minimumDistanceKm: 50 })
  assert.deepEqual(shore[0], { longitude: -1, latitude: -1, rotation: 90 })
})

test('river proximity and corridor sampling stay deterministic across the antimeridian', () => {
  const rivers = [{
    id: 'geometry-river',
    name: '',
    featureClass: 'River',
    scalerank: 1,
    parts: [[[179, 0], [-179, 0]]],
  }]
  const lookup = createRiverSegmentLookup(rivers, { bucketDegrees: 3 })
  assert.equal(lookup.segmentCount, 1)
  const context = nearestRiverContext(lookup, -180, 0, { maximumDistanceKm: 5 })
  assert.equal(context.riverId, 'geometry-river')
  assert.ok(context.distanceKm < 1e-9)
  assert.equal(context.tangentDegrees, 90)
  assert.deepEqual(majorRiverEndpoints(lookup).map(({ longitude }) => longitude), [-179, 179])
  const first = sampleMajorRiverCorridorPoints(rivers, { spacingKm: 100 })
  const second = sampleMajorRiverCorridorPoints(rivers, { spacingKm: 100 })
  assert.deepEqual(first, second)
  assert.equal(first.length, 2)
  assert.ok(first.every(({ longitude }) => Math.abs(longitude) > 179))
  assert.throws(
    () => sampleMajorRiverCorridorPoints(rivers, { spacingKm: 100, maximumPoints: 1 }),
    /RIVER_CORRIDOR_LIMIT/,
  )
  assert.throws(() => nearestRiverContext(lookup, 0, 0, { maximumDistanceKm: Infinity }), /RIVER_QUERY_INVALID/)
})

test('river topology excludes joins, non-rivers, and high-latitude lookup gaps', () => {
  const rivers = [
    { id: 'river-a', featureClass: 'River', scalerank: 1, parts: [[[0, 0], [1, 0]]] },
    { id: 'river-b', featureClass: 'River', scalerank: 1, parts: [[[1, 0], [2, 0]]] },
    { id: 'lake-a', featureClass: 'Lake Centerline', scalerank: 1, parts: [[[3, 0], [4, 0]]] },
    { id: 'canal-a', featureClass: 'Canal', scalerank: 1, parts: [[[5, 0], [6, 0]]] },
    { id: 'polar-river', featureClass: 'River', scalerank: 1, parts: [[[10, 88.9], [10, 89.1]]] },
  ]
  const lookup = createRiverSegmentLookup(rivers, { bucketDegrees: 3 })
  assert.deepEqual(
    majorRiverEndpoints(lookup, { featureClass: 'River', degreeOneOnly: true })
      .filter(({ riverId }) => riverId !== 'polar-river')
      .map(({ longitude }) => longitude),
    [0, 2],
  )
  assert.ok(nearestRiverContext(lookup, 0, 89, { maximumDistanceKm: 25 }).distanceKm < 20)
  const sampledClasses = new Set(sampleMajorRiverCorridorPoints(rivers, { spacingKm: 20 }).map((point) => point.featureClass))
  assert.equal(sampledClasses.has('Canal'), false)
  assert.equal(sampledClasses.has('River'), true)
})

test('bathymetry bands index exact polygon parts instead of world-spanning candidates', () => {
  const western = mapPolygon('western', -120, -20, -100, 20).geometry.coordinates[0]
  const eastern = mapPolygon('eastern', 100, -10, 120, 10).geometry.coordinates[0]
  const band = {
    sourceId: 'bathymetry-source',
    depth: 200,
    geometry: { type: 'MultiPolygon', coordinates: [western, eastern] },
    bounds: [-120, -20, 120, 20],
  }
  const [indexed] = createBathymetryPartLookups([band], { bucketDegrees: 5 })
  assert.equal(indexed.parts.length, 2)
  assert.deepEqual(indexed.parts.map((part) => part.bounds), [
    [-120, -20, -100, 20],
    [100, -10, 120, 10],
  ])
  assert.equal(indexed.parts.every((part) => part.sourceBand === band && part.sourceId === band.sourceId), true)
  assert.equal(Math.max(...[...indexed.lookup.buckets.values()].map((candidates) => candidates.length)), 1)
})

test('decor candidates are fixed tile-seeded points confined to deep ocean and broad desert interiors', () => {
  const deepOcean = mapPolygon('deep-ocean', -179, -80, -20, 80, { depth: 1_000 })
  const bathymetryLookups = createBathymetryPartLookups([deepOcean], { bucketDegrees: 5 })
  const land = mapPolygon('land', 0, -80, 179, 80, { landId: 'land' })
  const desert = mapPolygon('desert', 20, -50, 100, 50, { ecoregionId: 'desert', biomeNumber: 13 })
  const grassland = mapPolygon('grassland', 100, -50, 179, 50, { ecoregionId: 'grassland', biomeNumber: 8 })
  const regionLookup = createPolygonLookup([desert, grassland], { bucketDegrees: 5 })
  const landLookup = createPolygonLookup([land], { bucketDegrees: 5 })
  const lakeLookup = createPolygonLookup([mapPolygon('lake', 170, 70, 171, 71, { lakeId: 'lake' })], { bucketDegrees: 5 })

  assert.equal(classifyDecorCandidateZone(regionLookup, landLookup, lakeLookup, bathymetryLookups, -100, 0), 'open-water')
  assert.equal(classifyDecorCandidateZone(regionLookup, landLookup, lakeLookup, bathymetryLookups, 60, 0), 'desert')
  assert.equal(classifyDecorCandidateZone(regionLookup, landLookup, lakeLookup, bathymetryLookups, 140, 0), null)
  assert.equal(classifyDecorCandidateZone(regionLookup, landLookup, lakeLookup, bathymetryLookups, -19.8, 0), null)

  const first = buildDecorCandidates(regionLookup, landLookup, lakeLookup, bathymetryLookups, { candidateZoom: 4 })
  const second = buildDecorCandidates(regionLookup, landLookup, lakeLookup, bathymetryLookups, { candidateZoom: 4 })
  assert.deepEqual(first, second)
  assert.ok(first.some((feature) => feature.properties.zone === 'open-water'))
  assert.ok(first.some((feature) => feature.properties.zone === 'desert'))
  assert.equal(new Set(first.map((feature) => feature.numericId)).size, first.length)
  for (const feature of first) {
    const tile = canonicalTileForPoint(feature.longitude, feature.latitude, 4)
    assert.equal(feature.id, `decor:4/${tile.x}/${tile.y}`)
    assert.equal(feature.numericId, tile.y * 16 + tile.x + 1)
    assert.ok(feature.properties.rank >= 0 && feature.properties.rank <= 65_535)
  }
})

test('static raster layers share one depth classification and distinguish ocean, lake, and land', async () => {
  const oceanBand = mapPolygon('ocean', -179, -89, 0, 89, { depth: 0 })
  const [indexed] = createBathymetryPartLookups([oceanBand], { bucketDegrees: 5 })
  let bathymetryBucketReads = 0
  const sourceLookup = indexed.lookup
  const bathymetryLookups = [{
    ...indexed,
    lookup: {
      ...sourceLookup,
      buckets: {
        get(key) {
          bathymetryBucketReads += 1
          return sourceLookup.buckets.get(key)
        },
      },
    },
  }]
  const lake = mapPolygon('lake', 80, 50, 100, 80, { lakeId: 'lake' })
  const lakeLookup = createPolygonLookup([lake], { bucketDegrees: 5 })
  let elevationReads = 0
  const tiles = await renderStaticRasterTiles(
    { z: 0, x: 0, y: 0 },
    2,
    { elevation: async () => { elevationReads += 1; return 120 } },
    bathymetryLookups,
    lakeLookup,
  )
  assert.equal(bathymetryBucketReads, 4, 'one band lookup per pixel must serve all three static layers')
  assert.equal(elevationReads, 1, 'only the physical land pixel reads ETOPO')
  assert.deepEqual(alphaValues(tiles.waterDepth), [30, 0, 30, 0])
  assert.deepEqual(alphaValues(tiles.coastBand), [72, 0, 72, 0])
  assert.deepEqual(alphaValues(tiles.dem), [0, 0, 0, 255])
})

test('mapped ocean stays transparent in DEM and biome-wash rasters', async () => {
  const oceanBand = mapPolygon('ocean', -179, -89, 0, 89, { depth: 0 })
  const oceanLookups = [{ band: oceanBand, lookup: createPolygonLookup([oceanBand], { bucketDegrees: 5 }) }]
  const lake = mapPolygon('lake', 80, 50, 100, 80, { lakeId: 'lake' })
  const lakeLookup = createPolygonLookup([lake], { bucketDegrees: 5 })
  let elevationReads = 0
  const dem = decodeRgbaPng(await renderDemTile(
    { z: 0, x: 0, y: 0 },
    2,
    { elevation: async () => { elevationReads += 1; return 120 } },
    oceanLookups,
    lakeLookup,
  ))
  assert.equal(elevationReads, 1, 'mapped ocean and inland-water pixels must not read ETOPO')
  assert.deepEqual([dem[3], dem[7], dem[11], dem[15]], [0, 0, 0, 255])

  const region = mapPolygon('region', -179, -89, 179, 89, { ecoregionId: 'region', biomeNumber: 4 })
  const land = mapPolygon('land', 0, -89, 179, 89, { landId: 'land' })
  const wash = decodeRgbaPng(renderBiomeWashTile(
    { z: 0, x: 0, y: 0 },
    2,
    createPolygonLookup([region], { bucketDegrees: 5, boundaryBucketDegrees: 5 }),
    createPolygonLookup([land], { bucketDegrees: 5 }),
    lakeLookup,
    snapshotGrids(0, 0),
    20,
  ))
  assert.deepEqual([wash[3], wash[7], wash[11], wash[15]], [0, 0, 0, 66])
})

test('snapshot biome washes reuse one timeless geometry cache', () => {
  let geometryLookups = 0
  const counted = (lookup) => ({
    ...lookup,
    buckets: {
      get(key) {
        geometryLookups += 1
        return lookup.buckets.get(key)
      },
    },
  })
  const region = mapPolygon('region', -179, -89, 179, 89, { ecoregionId: 'region', biomeNumber: 4 })
  const land = mapPolygon('land', -179, -89, 179, 89, { landId: 'land' })
  const lake = mapPolygon('lake', -1, -1, 1, 1, { lakeId: 'lake' })
  const bases = buildBiomeWashBasePyramid(
    counted(createPolygonLookup([region], { bucketDegrees: 5, boundaryBucketDegrees: 5 })),
    counted(createPolygonLookup([land], { bucketDegrees: 5 })),
    counted(createPolygonLookup([lake], { bucketDegrees: 5 })),
    { maximumRasterZoom: 0, rasterTileSize: 16, ecotoneFeatherKm: 20 },
  )
  assert.equal(bases.length, 1)
  assert.equal(bases[0].length, 1)
  assert.equal(bases[0][0].length, 16 * 16 * 4)
  assert.ok(geometryLookups > 0)
  const geometryLookupsAfterBase = geometryLookups

  const globalGrids = (builtup) => {
    const grid = (value) => ({
      ncols: 4,
      nrows: 2,
      xllcorner: -180,
      yllcorner: -90,
      cellsize: 90,
      nodata: -9999,
      values: Array(8).fill(value),
    })
    return {
      cropland: grid(0),
      builtup: grid(builtup),
      pasture: grid(0),
      rangeland: grid(0),
    }
  }
  const timeless = bases[0][0]
  const first = decodeRgbaPng(renderBiomeWashSnapshotTile({ z: 0, x: 0, y: 0 }, 16, timeless, globalGrids(0)))
  const second = decodeRgbaPng(renderBiomeWashSnapshotTile({ z: 0, x: 0, y: 0 }, 16, timeless, globalGrids(1_000_000_000)))
  assert.equal(geometryLookups, geometryLookupsAfterBase, 'snapshot alpha passes must not repeat polygon or ecotone lookup')
  assert.deepEqual([...first.subarray(0, 3)], [...second.subarray(0, 3)], 'snapshot changes preserve timeless biome color')
  assert.equal(first[3], 66)
  assert.equal(second[3], 18)
})

test('builder options reject unbounded terrain scans and unusable feature caps', async () => {
  await assert.rejects(
    buildWorldMapArtPack({ outputPath: 'ignored.sqlite', options: { candidateSpacingKm: 7 } }),
    /MAP_ART_OPTION_BOUNDS_INVALID/,
  )
  await assert.rejects(
    buildWorldMapArtPack({ outputPath: 'ignored.sqlite', options: { maximumCandidates: 2 } }),
    /MAP_ART_OPTION_BOUNDS_INVALID/,
  )
})

test('relief candidates distinguish a two-axis peak, a ridge, and a hillside', async () => {
  const terrain = { elevation: 1_000, slope: 20, aspect: 0 }
  const settings = { candidateSpacingKm: 600 }
  const classify = (elevations) => {
    let index = 0
    return classifyReliefCandidate({ elevation: async () => elevations[index++] }, 10, 45, terrain, settings)
  }
  assert.equal((await classify([800, 800, 850, 850])).sprite, 'relief-peak-mark')
  assert.equal((await classify([800, 800, 1_000, 1_000])).sprite, 'relief-hachure-major')
  assert.equal(await classify([900, 1_100, 1_000, 1_000]), null)
})

const authenticLandPath = process.env.MEMEX_NATURAL_EARTH_LAND_PATH
const authenticLakesPath = process.env.MEMEX_NATURAL_EARTH_LAKES_PATH
test('the authentic inland-water mask rejects three worldwide lake probes', {
  skip: !authenticLandPath || !authenticLakesPath,
  timeout: 60_000,
}, async () => {
  const [land, lakes] = await Promise.all([
    loadNaturalEarthLand(authenticLandPath, { expectedRecords: 1_420 }),
    loadNaturalEarthLakes(authenticLakesPath, { expectedRecords: 412 }),
  ])
  const landLookup = createPolygonLookup(land, { bucketDegrees: 3 })
  const lakeLookup = createPolygonLookup(lakes, { bucketDegrees: 3 })
  for (const [id, longitude, latitude] of [
    ['Lake Superior', -87, 47.7],
    ['Lake Victoria', 33, -1],
    ['Lake Baikal', 108, 53],
  ]) {
    assert.equal(isPhysicalLand(landLookup, lakeLookup, longitude, latitude), false, id)
  }
})

test('agricultural snapshots thin ground marks monotonically while zoom budgets remain calm', () => {
  assert.deepEqual(vectorFeatureBudgets(0), { ground: 64, relief: 16, shore: 24, decor: 48 })
  assert.deepEqual(vectorFeatureBudgets(8), { ground: 300, relief: 300, shore: 300, decor: 300 })
  for (const kind of ['ground', 'relief', 'shore', 'decor']) {
    const values = Array.from({ length: 15 }, (_, zoom) => vectorFeatureBudgets(zoom)[kind])
    assert.ok(values.every((value) => value > 0 && value <= 300))
    assert.ok(values.every((value, index) => index === 0 || value >= values[index - 1]))
  }
  assert.throws(() => vectorFeatureBudgets(1.5), /VECTOR_BUDGET_ZOOM/)

  let id = ''
  for (let index = 0; index < 10_000; index += 1) {
    const candidate = `visibility-${index}`
    const quantile = stableUnit(`map-art:visibility:${candidate}`)
    if (quantile > 0.2 && quantile < 0.8) {
      id = candidate
      break
    }
  }
  assert.ok(id)
  const candidate = () => ({
    id,
    longitude: 0,
    latitude: 0,
    family: 'temperate-broadleaf-forest',
    primaryFamily: 'temperate-broadleaf-forest',
    terrain: { elevation: 100, slope: 2 },
    distanceToRiverKm: Infinity,
    isDelta: false,
    baseDensity: 1,
    visibilityMask: 0,
  })
  const open = snapshotGrids(0, 0)
  const unchanged = candidate()
  applySnapshotVisibility([unchanged], { ...open, year: 0 }, 0)
  applySnapshotVisibility([unchanged], { ...open, year: 500 }, 1)
  assert.equal(unchanged.visibilityMask & 0b11, 0b11)

  const suppressed = candidate()
  applySnapshotVisibility([suppressed], { ...open, year: 0 }, 0)
  applySnapshotVisibility([suppressed], { ...snapshotGrids(2_000, 0), year: 500 }, 1)
  assert.equal(suppressed.visibilityMask & 0b01, 0b01)
  assert.equal(suppressed.visibilityMask & 0b10, 0)

  let riverId = ''
  for (let index = 0; index < 10_000; index += 1) {
    const possible = `river-visibility-${index}`
    const quantile = stableUnit(`map-art:visibility:${possible}`)
    if (quantile > 0.45 && quantile < 0.55) {
      riverId = possible
      break
    }
  }
  assert.ok(riverId)
  const riverCandidate = {
    ...candidate(),
    id: riverId,
    family: 'desert',
    primaryFamily: 'desert',
    distanceToRiverKm: 0,
    baseDensity: 0.82,
  }
  applySnapshotVisibility([riverCandidate], open, 0)
  assert.equal(riverCandidate.visibilityMask, 1, 'the river modifier is applied once to raw density')
})

describe('a codec-built pack satisfies the production immutable validator', () => {
  let directory
  let databasePath

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-map-art-builder-'))
    databasePath = join(directory, 'world-map-art.sqlite')
    await buildCodecPack(databasePath)
  })

  after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  test('all source, time, layer, sprite, tile, and coverage contracts validate together', async () => {
    const scope = await inspectWorldMapArtPack({
      validator: {
        databaseAssetId: 'map-art',
        expectedSourceIds: [...WORLD_MAP_ART_REQUIRED_SOURCE_IDS],
        expectedSnapshotYears: [...MAP_ART_SNAPSHOT_YEARS],
      },
    }, new Map([['map-art', databasePath]]))
    assert.equal(scope.snapshots, 12)
    assert.equal(scope.vectorTiles, 12)
    assert.equal(scope.rasterTiles, 15)
    assert.equal(scope.maximumGroundGlyphs, 1)
    assert.equal(scope.coverageProbes, 13)
    const database = new DatabaseSync(databasePath, { readOnly: true })
    const metadata = Object.fromEntries(database.prepare(`
      SELECT key, value
      FROM art_metadata
      WHERE key IN ('vector_maximum_zoom', 'raster_maximum_zoom', 'raster_tile_size')
      ORDER BY key
    `).all().map((row) => [row.key, row.value]))
    const probes = database.prepare('SELECT id, expected_family FROM coverage_probes ORDER BY id').all()
    database.close()
    assert.deepEqual(metadata, {
      raster_maximum_zoom: '4',
      raster_tile_size: '128',
      vector_maximum_zoom: '8',
    })
    assert.equal(
      probes.every((probe) => probe.id === 'world' ? probe.expected_family === null : probe.expected_family !== null),
      true,
    )
  })
})

async function buildCodecPack(path) {
  const sourcesManifest = JSON.parse(await readFile(join(reviewedRoot, 'sources.json'), 'utf8'))
  const artManifestBytes = await readFile(join(reviewedRoot, 'art-assets.json'))
  const artManifest = JSON.parse(artManifestBytes)
  const crosswalk = JSON.parse(await readFile(join(reviewedRoot, 'family-crosswalk.json'), 'utf8'))
  const sourcesById = new Map(sourcesManifest.sources.map((source) => [source.id, source]))
  const database = new DatabaseSync(path)
  createWorldMapArtSchema(database)
  const metadata = database.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  metadata.run('format', 'memex-study-world-map-art')
  metadata.run('placement_model', 'global-metric-grid-v1')
  metadata.run('art_manifest_sha256', sha256(artManifestBytes))
  metadata.run('build_fingerprint', sha256(Buffer.from('codec-builder-fixture-v1')))
  insertBuiltPyramidMetadata(database, { maximumVectorZoom: 8, maximumRasterZoom: 4, rasterTileSize: 128 })

  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}')
  `)
  const insertAsset = database.prepare('INSERT INTO source_assets (source_id, asset_id, url, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
  for (const id of ['resolve-ecoregions', 'hyde-landuse', 'etopo-2022', 'natural-earth-land', 'natural-earth-lakes', 'natural-earth-bathymetry', 'natural-earth-rivers']) {
    const source = sourcesById.get(id)
    insertSource.run(id, source.label, source.version, source.publisherPage, source.licenseId, source.licenseUrl, source.attribution, source.retrievedAt)
    const assets = source.asset ? [source.asset] : source.assets
    for (const asset of assets) insertAsset.run(id, asset.id, asset.url, asset.bytes, asset.sha256)
    if (id === 'hyde-landuse') {
      for (const asset of sourcesById.get('hyde-population').assets) insertAsset.run(id, asset.id, asset.url, asset.bytes, asset.sha256)
    }
  }
  insertSource.run(
    'map-art-assets',
    'Memex.Study engraved map art',
    'manifest-v1',
    'https://github.com/ZarK/memex.study/tree/main/design/art',
    'GPL-3.0-only',
    'https://www.gnu.org/licenses/gpl-3.0.html',
    'Memex.Study project art',
    sourcesManifest.reviewedAt,
  )
  insertAsset.run(
    'map-art-assets',
    'map-art-assets-manifest',
    'https://github.com/ZarK/memex.study/blob/main/reviewed-sources/map-art/art-assets.json',
    artManifestBytes.length,
    sha256(artManifestBytes),
  )

  const landUseByYear = new Map(sourcesById.get('hyde-landuse').assets.map((asset) => [asset.internalYear, asset]))
  const populationByYear = new Map(sourcesById.get('hyde-population').assets.map((asset) => [asset.internalYear, asset]))
  const insertSnapshot = database.prepare('INSERT INTO snapshots (year, source_label) VALUES (?, ?)')
  const insertInput = database.prepare('INSERT INTO snapshot_inputs (snapshot_year, source_id, channel, asset_id) VALUES (?, ?, ?, ?)')
  for (const year of MAP_ART_SNAPSHOT_YEARS) {
    insertSnapshot.run(year, `HYDE ${landUseByYear.get(year).yearToken}`)
    insertInput.run(year, 'hyde-landuse', 'cropland', landUseByYear.get(year).id)
    insertInput.run(year, 'hyde-landuse', 'pasture', landUseByYear.get(year).id)
    insertInput.run(year, 'hyde-landuse', 'rangeland', landUseByYear.get(year).id)
    insertInput.run(year, 'hyde-landuse', 'builtup', populationByYear.get(year).id)
  }
  const insertRegister = database.prepare('INSERT INTO registers (id, sprite_suffix, minimum_zoom, maximum_zoom) VALUES (?, ?, ?, ?)')
  for (const register of MAP_ART_REGISTERS) insertRegister.run(register.id, register.id, register.minZoom, register.maxZoom)
  for (const layer of WORLD_MAP_ART_VECTOR_LAYERS) database.prepare('INSERT INTO vector_layers (name) VALUES (?)').run(layer)
  for (const layer of WORLD_MAP_ART_RASTER_LAYERS) database.prepare('INSERT INTO raster_layers (name, temporal) VALUES (?, ?)').run(layer, layer === 'biome-wash' ? 1 : 0)

  const insertFamily = database.prepare('INSERT INTO biome_family_crosswalk (biome_number, family_id, sprite_id) VALUES (?, ?, ?)')
  for (const family of MAP_ART_FAMILIES) {
    const entry = crosswalk.families[family]
    insertFamily.run(entry.biomeNumber, family, entry.sprite)
  }
  const insertSprite = database.prepare(`
    INSERT INTO sprite_manifest (base_sprite, register_id, image_name, family_id, kind, width, height, sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const asset of [...artManifest.assets].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)) {
    insertSprite.run(asset.baseSprite, asset.register, asset.id, asset.family ?? null, asset.kind, asset.width, asset.height, asset.sha256)
  }

  const point = (numericId, longitude, latitude, sprite, kind) => ({
    numericId,
    longitude,
    latitude,
    properties: { sprite, rotation: 0, scale: 1, revealRank: numericId, kind },
  })
  const pbf = encodeMapArtVectorTile([
    { name: 'ground_art', features: [point(1, 35.2, 32.2, 'mediterranean-woodland', 'vegetation')] },
    { name: 'relief_art', features: [point(2, 20, 10, 'relief-hachure-major', 'relief')] },
    { name: 'shore_art', features: [point(3, -20, -10, 'shore-delta', 'shore')] },
    { name: WORLD_MAP_ART_DECOR_CANDIDATE_LAYER, features: [{
      numericId: 4,
      longitude: -70,
      latitude: 10,
      properties: { zone: 'open-water', rank: 4 },
    }] },
  ], { z: 0, x: 0, y: 0 })
  const insertVector = database.prepare(`
    INSERT INTO vector_tiles (snapshot_year, z, x, y, pbf, byte_count, ground_glyph_count, sha256)
    VALUES (?, 0, 0, 0, ?, ?, 1, ?)
  `)
  for (const year of MAP_ART_SNAPSHOT_YEARS) insertVector.run(year, pbf, pbf.length, sha256(pbf))

  const png = encodeRgbaPng(1, 1, Buffer.from([90, 120, 130, 80]))
  const insertRaster = database.prepare(`
    INSERT INTO raster_tiles (layer, snapshot_year, z, x, y, png, byte_count, width, height, sha256)
    VALUES (?, ?, 0, 0, 0, ?, ?, 1, 1, ?)
  `)
  for (const year of MAP_ART_SNAPSHOT_YEARS) insertRaster.run('biome-wash', year, png, png.length, sha256(png))
  for (const layer of ['water-depth', 'coast-band', 'dem']) insertRaster.run(layer, WORLD_MAP_ART_TIMELESS_SNAPSHOT, png, png.length, sha256(png))

  const insertProbe = database.prepare(`
    INSERT INTO coverage_probes (id, longitude, latitude, snapshot_year, expected_family, notes)
    VALUES (?, ?, ?, 1500, ?, 'Expected family comes from the pinned RESOLVE polygon.')
  `)
  const probeFacts = new Map([
    ['levant', [35.2, 32.2, 'mediterranean-woodland']],
    ['amazon', [-63, -3, 'tropical-moist-forest']],
    ['congo', [23, -2, 'tropical-moist-forest']],
    ['andes', [-72, -15, 'montane-grassland']],
    ['eurasian-steppe', [60, 50, 'temperate-grassland']],
    ['gobi', [105, 42, 'desert']],
    ['southeast-asian-tropics', [104.9, 12.5, 'tropical-moist-forest']],
    ['sahel', [15, 14, 'tropical-grassland']],
    ['australian-interior', [134, -24, 'desert']],
    ['arctic', [-105, 70, 'tundra']],
    ['sahara-nile', [31, 25, 'desert']],
    ['oslofjord', [10.7, 59.5, 'temperate-broadleaf-forest']],
    ['world', [0, 0, null]],
  ])
  for (const id of WORLD_MAP_ART_REQUIRED_PROBES) {
    const fact = probeFacts.get(id)
    assert.ok(fact, id)
    insertProbe.run(id, ...fact)
  }
  database.close()
}

function asciiGrid(values) {
  return Buffer.from(`ncols 2\nnrows 2\nxllcorner -180\nyllcorner -90\ncellsize 1\nNODATA_value -9999\n${values.slice(0, 2).join(' ')}\n${values.slice(2).join(' ')}\n`, 'ascii')
}

function snapshotGrids(pasture, rangeland) {
  const grid = (value) => ({
    ncols: 1,
    nrows: 1,
    xllcorner: -0.5,
    yllcorner: -0.5,
    cellsize: 1,
    nodata: -9999,
    values: [value],
  })
  return {
    cropland: grid(0),
    builtup: grid(0),
    pasture: grid(pasture),
    rangeland: grid(rangeland),
  }
}

function mapPolygon(id, west, south, east, north, values = {}) {
  return {
    id,
    ...values,
    bounds: [west, south, east, north],
    geometry: {
      type: 'MultiPolygon',
      coordinates: [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]],
    },
  }
}

function decodeRgbaPng(bytes) {
  const idat = []
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii')
    if (type === 'IDAT') idat.push(bytes.subarray(offset + 8, offset + 8 + length))
    offset += 12 + length
  }
  const scanlines = inflateSync(Buffer.concat(idat))
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const pixels = Buffer.alloc(width * height * 4)
  for (let row = 0; row < height; row += 1) {
    assert.equal(scanlines[row * (1 + width * 4)], 0)
    scanlines.copy(pixels, row * width * 4, row * (1 + width * 4) + 1, (row + 1) * (1 + width * 4))
  }
  return pixels
}

function alphaValues(png) {
  const pixels = decodeRgbaPng(png)
  return Array.from({ length: pixels.length / 4 }, (_, index) => pixels[index * 4 + 3])
}

function storedZip(entries) {
  const locals = []
  const centrals = []
  let localOffset = 0
  for (const [nameText, body] of entries) {
    const name = Buffer.from(nameText, 'utf8')
    const payload = Buffer.from(body)
    const crc = crc32(payload)
    const local = Buffer.alloc(30 + name.length + payload.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(payload.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    payload.copy(local, 30 + name.length)
    locals.push(local)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(payload.length, 20)
    central.writeUInt32LE(payload.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(localOffset, 42)
    name.copy(central, 46)
    centrals.push(central)
    localOffset += local.length
  }
  const centralBytes = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...locals, centralBytes, end])
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
