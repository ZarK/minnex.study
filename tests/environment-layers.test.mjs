// The environment pack's grammar (issue #44): grid parsing, classification,
// polygonization, deterministic scatter, the snapshot ladder, and the license
// tripwires. Structural fixtures follow the published format specifications;
// whole-archive behavior is proven against the real pinned downloads by the
// build itself.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseAsciiGrid, coarsenGridSum, sumPositiveGridValues } from '../server/atlas/world/ascii-grid.mjs'
import { iterateShapefilePolygons, parseShapefilePolygons, parseDbfTable } from '../server/atlas/world/shapefile.mjs'
import {
  BIOME_BUCKETS,
  EXPECTED_BIOME_COUNT,
  EXPECTED_ECOREGION_COUNT,
  EXPECTED_REALM_COUNT,
  FALLBACK_BIOME_BUCKET,
  HYDE_SNAPSHOTS,
  HYDE_REQUIRED_VARIABLES,
  HYDE_OPTIONAL_VARIABLES,
  HYDE_SPLIT_VARIABLES,
  LAND_USE_RENDER_CLASSES,
  LAND_USE_SHARE_THRESHOLD,
  RECENT_SNAPSHOT_MAX_GAP_YEARS,
  RESOLVE_REALMS,
  assertBiomeInventory,
  assertResolveShapefileName,
  biomeBucketFor,
  cellAreaKm2,
  chooseWorldEcoregionPolygons,
  classifyLandUseCell,
  nearestSnapshotYear,
  ecoregionPolygonsFromRecord,
  isResolvePlaceholderRegion,
  parseEcoregionAttributes,
  polygonizeCellMask,
  realmLabel,
  scatterGlyphPoints,
  pointInMultiPolygon,
  clipMultiPolygonToViewport,
} from '../server/atlas/world/environment.mjs'
import {
  ACCENT_COLORS_THAT_BIOMES_MUST_NOT_MATCH,
  FALLBACK_BIOME_FILL_COLOR,
  RESOLVE_BIOME_FILL_COLORS,
} from '../src/components/atlas/world/biome-palette.ts'
import { ENVIRONMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { DEFAULT_OFF_WORLD_LAYERS, LAYER_TIME_BEHAVIORS, environmentBrowseEmptyNote, isWorldLayerVisible, mapKeyRows } from '../src/components/atlas/world/map-key.ts'
import { BUILT_IN_PRESETS, CALM_ATLAS_STATE, presetMatchesState } from '../src/components/atlas/world/layer-studio.ts'
import { featureSourceChip } from '../src/components/atlas/world/feature-source-chip.ts'
import { cachedTimelessLayersForSceneRequest, omitCachedTimelessSceneLayers, restoreCachedTimelessSceneLayers } from '../src/resources/world-scene-cache.ts'

test('the ASCII grid parser reads the ESRI header and body and fails loudly on damage', () => {
  const text = [
    'ncols 4',
    'nrows 2',
    'xllcorner -180',
    'yllcorner -90',
    'cellsize 90',
    'NODATA_value -9999',
    '1 2 3 4',
    '-9999 0 5.5 6',
    '',
  ].join('\n')
  const grid = parseAsciiGrid(text)
  assert.equal(grid.ncols, 4)
  assert.equal(grid.nrows, 2)
  assert.equal(grid.nodata, -9999)
  assert.equal(grid.values[2], 3)
  assert.equal(grid.values[6], 5.5)

  assert.throws(() => parseAsciiGrid('ncols x\nnrows 2\n'), /ASCII_GRID_HEADER/)
  // A truncated body must never yield a partial grid.
  assert.throws(() => parseAsciiGrid('ncols 4\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 3\n'), /ASCII_GRID_BODY_TRUNCATED/)
  assert.throws(() => parseAsciiGrid(''), /ASCII_GRID_EMPTY/)

  const fromBuffer = parseAsciiGrid(Buffer.from(text, 'latin1'))
  assert.equal(fromBuffer.ncols, 4)
  assert.equal(fromBuffer.values[6], 5.5)
})

test('coarsening sums fine cells and rejects mismatched factors', () => {
  const grid = parseAsciiGrid('ncols 4\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 3 4\n5 6 7 8\n')
  const coarse = coarsenGridSum(grid, 2)
  assert.equal(coarse.ncols, 2)
  assert.equal(coarse.nrows, 1)
  assert.deepEqual([...coarse.values], [14, 22])
  assert.throws(() => coarsenGridSum(grid, 3), /ASCII_GRID_FACTOR_MISMATCH/)
})

test('split-variable totals sum positive cells without keeping a coarsened grid', () => {
  const grid = parseAsciiGrid('ncols 4\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 3 4\n5 6 7 8\n')
  assert.equal(sumPositiveGridValues(grid), 36)
  assert.equal(sumPositiveGridValues({ values: new Float32Array([-9999, 0, 1.5, 2]) }), 3.5)
})

test('land-use classification uses one honest share threshold with built-up and cropland priority', () => {
  const cellKm2 = 1000
  const atThreshold = cellKm2 * LAND_USE_SHARE_THRESHOLD
  assert.equal(classifyLandUseCell({ croplandKm2: atThreshold, grazingKm2: 0, cellKm2 }), 'cropland')
  assert.equal(classifyLandUseCell({ croplandKm2: 0, grazingKm2: atThreshold, cellKm2 }), 'pasture')
  assert.equal(classifyLandUseCell({ croplandKm2: atThreshold, grazingKm2: atThreshold * 0.9, cellKm2 }), 'cropland')
  assert.equal(classifyLandUseCell({ croplandKm2: atThreshold * 0.5, grazingKm2: atThreshold * 0.5, cellKm2 }), null)
  assert.equal(classifyLandUseCell({ croplandKm2: 10, grazingKm2: 10, cellKm2: 0 }), null)
  assert.equal(classifyLandUseCell({ builtupKm2: atThreshold, croplandKm2: atThreshold * 0.9, cellKm2 }), 'builtup')
  assert.equal(classifyLandUseCell({ pastureKm2: atThreshold, rangelandKm2: atThreshold * 0.5, cellKm2 }), 'pasture')
  assert.equal(classifyLandUseCell({ rangelandKm2: atThreshold, cellKm2 }), 'rangeland')
  assert.ok(cellAreaKm2(70, 0.5) < cellAreaKm2(0, 0.5))
})

test('nearest-snapshot selection clamps to the ladder and breaks ties toward the earlier year', () => {
  const years = HYDE_SNAPSHOTS.map((snapshot) => snapshot.internalYear)
  assert.equal(nearestSnapshotYear(-999, years), -999)
  assert.equal(nearestSnapshotYear(-800, years), -999)
  assert.equal(nearestSnapshotYear(250, years), 0)
  assert.equal(nearestSnapshotYear(-20000, years), -9999)
  assert.equal(nearestSnapshotYear(2400, years), 2023)
  assert.equal(nearestSnapshotYear(1775, years), 1700)
  assert.equal(Math.abs(1775 - 1700), RECENT_SNAPSHOT_MAX_GAP_YEARS)
  assert.equal(nearestSnapshotYear(5, years), 0)
})

test('the snapshot ladder pins twelve published steps on the astronomical axis', () => {
  assert.equal(HYDE_SNAPSHOTS.length, 12)
  assert.equal(HYDE_SNAPSHOTS[0].yearToken, '10000BC')
  assert.equal(HYDE_SNAPSHOTS[0].internalYear, -9999)
  assert.equal(HYDE_SNAPSHOTS.find((snapshot) => snapshot.yearToken === '0AD').internalYear, 0)
  assert.equal(HYDE_SNAPSHOTS.at(-1).internalYear, 2023)
})

test('cell masks polygonize into merged rectangles in grid coordinates', () => {
  // Two set cells side by side in the top row plus one below the left cell.
  const cells = new Set(['0:0', '1:0', '0:1'])
  const geometry = polygonizeCellMask({
    ncols: 3,
    nrows: 2,
    isSet: (column, row) => cells.has(`${column}:${row}`),
    originLon: 0,
    originLat: 90,
    cellsize: 1,
  })
  assert.equal(geometry.type, 'MultiPolygon')
  assert.equal(geometry.coordinates.length, 2)
  const areas = geometry.coordinates.map((polygon) => {
    const ring = polygon[0]
    const [west, south] = ring[0]
    const [east, , north] = [ring[1][0], 0, ring[2][1]]
    return (east - west) * (north - south)
  })
  assert.deepEqual(areas.sort((a, b) => a - b), [1, 2])
})

test('glyph scatter is deterministic, capped, inside the polygons, and off Antarctica', () => {
  const square = { type: 'MultiPolygon', coordinates: [[[[0, 0], [12, 0], [12, 12], [0, 12], [0, 0]]]] }
  const first = scatterGlyphPoints(square, { bucketId: 'steppe', spacingDegrees: 2, cap: 20 })
  const second = scatterGlyphPoints(square, { bucketId: 'steppe', spacingDegrees: 2, cap: 20 })
  assert.deepEqual(first, second)
  assert.ok(first.length > 0 && first.length <= 20)
  for (const point of first) {
    assert.ok(point.longitude >= 0 && point.longitude <= 12)
    assert.ok(point.latitude >= 0 && point.latitude <= 12)
  }
  const antarctic = { type: 'MultiPolygon', coordinates: [[[[0, -80], [10, -80], [10, -65], [0, -65], [0, -80]]]] }
  assert.equal(scatterGlyphPoints(antarctic, { bucketId: 'tundra', spacingDegrees: 2, cap: 50 }).length, 0)

  const separated = {
    type: 'MultiPolygon',
    coordinates: [
      [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]],
      [[[40, 0], [44, 0], [44, 4], [40, 4], [40, 0]]],
    ],
  }
  const separatedPoints = scatterGlyphPoints(separated, { bucketId: 'islands', spacingDegrees: 1, cap: 100 })
  assert.ok(separatedPoints.length > 0)
  for (const point of separatedPoints) {
    assert.equal(pointInMultiPolygon(point.longitude, point.latitude, separated.coordinates), true)
    assert.equal(point.longitude > 4 && point.longitude < 40, false, 'the gap between distant source parts stays empty')
  }
})

test('every RESOLVE biome is its own class and unknown numbers land in the neutral one', () => {
  const ids = new Set()
  for (let biome = 1; biome <= 14; biome += 1) {
    const definition = biomeBucketFor(biome)
    assert.notEqual(definition.id, FALLBACK_BIOME_BUCKET.id, `biome ${biome} must have its own class`)
    assert.equal(definition.number, biome)
    assert.equal(ids.has(definition.id), false, `biome ${biome} must not share an id`)
    ids.add(definition.id)
  }
  assert.equal(ids.size, 14)
  assert.equal(BIOME_BUCKETS.length, 14)
  assert.equal(biomeBucketFor(99).id, 'open-land')
  assert.equal(biomeBucketFor(null).id, 'open-land')
})

test('1940 CE is within the recent-century snapshot cap of a published HYDE year', () => {
  const years = HYDE_SNAPSHOTS.map((snapshot) => snapshot.internalYear)
  const nearest = nearestSnapshotYear(1940, years)
  assert.equal(nearest, 1950)
  assert.ok(Math.abs(1940 - nearest) <= RECENT_SNAPSHOT_MAX_GAP_YEARS)
  const now = new Date().getUTCFullYear()
  for (let year = now - 300; year <= now; year += 1) {
    const chosen = nearestSnapshotYear(year, years)
    assert.ok(
      Math.abs(year - chosen) <= RECENT_SNAPSHOT_MAX_GAP_YEARS,
      `${year} maps to ${chosen}, farther than ${RECENT_SNAPSHOT_MAX_GAP_YEARS} years`,
    )
  }
})

test('viewport culling keeps a partial source polygon instead of its bounds', () => {
  const coastalTriangle = [[[-10, -10], [-10, 10], [10, -10], [-10, -10]]]
  const geometry = {
    type: 'MultiPolygon',
    coordinates: [
      coastalTriangle,
      [[[80, -10], [100, -10], [100, 10], [80, 10], [80, -10]]],
    ],
  }
  const clipped = clipMultiPolygonToViewport(geometry, {
    west: -20, south: -20, east: 20, north: 20, crossesAntimeridian: false,
  })
  assert.equal(clipped.coordinates.length, 1)
  assert.deepEqual(clipped.coordinates[0], coastalTriangle)
  const partial = clipMultiPolygonToViewport(geometry, {
    west: 0, south: -5, east: 20, north: 5, crossesAntimeridian: false,
  })
  assert.equal(partial.coordinates.length, 1)
  assert.deepEqual(partial.coordinates[0], coastalTriangle)
  assert.equal(pointInMultiPolygon(4, 4, partial.coordinates), false, 'the partial triangle must not become a rectangle')
  const empty = clipMultiPolygonToViewport(geometry, {
    west: -170, south: -20, east: -150, north: 20, crossesAntimeridian: false,
  })
  assert.equal(empty.coordinates.length, 0)
})

test('the fourteen biome washes are a family, not loud accents', () => {
  const ids = Object.keys(RESOLVE_BIOME_FILL_COLORS)
  assert.equal(ids.length, EXPECTED_BIOME_COUNT)
  const colors = Object.values(RESOLVE_BIOME_FILL_COLORS)
  assert.equal(new Set(colors).size, EXPECTED_BIOME_COUNT)
  for (const color of colors) {
    assert.equal(ACCENT_COLORS_THAT_BIOMES_MUST_NOT_MATCH.includes(color.toLowerCase()), false)
    assert.notEqual(color.toLowerCase(), FALLBACK_BIOME_FILL_COLOR)
    const rgb = hexRgb(color)
    const chroma = Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)
    assert.ok(chroma < 180, `${color} is louder than the parchment family`)
  }
  for (let i = 0; i < colors.length; i += 1) {
    for (let j = i + 1; j < colors.length; j += 1) {
      assert.ok(colorDistance(colors[i], colors[j]) > 12, `${colors[i]} too close to ${colors[j]}`)
    }
  }
})

function hexRgb(hex) {
  const value = hex.replace('#', '')
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  }
}

function colorDistance(left, right) {
  const a = hexRgb(left)
  const b = hexRgb(right)
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)
}

test('WWF 2001 archives, unattributed rows, and merged ecoregion ids fail closed', () => {
  assert.throws(() => assertResolveShapefileName('official_teow.shp'), /ECOREGIONS_WWF2001_REJECTED/)
  assert.throws(() => assertResolveShapefileName('wwf2001_ecoregions.shp'), /ECOREGIONS_WWF2001_REJECTED/)
  assert.doesNotThrow(() => assertResolveShapefileName('Ecoregions2017.shp'))
  assert.throws(() => parseEcoregionAttributes(null), /ECOREGIONS_UNATTRIBUTED/)
  assert.throws(() => parseEcoregionAttributes({ ECO_ID: '1', ECO_NAME: '', REALM: 'PA', BIOME_NUM: 12 }), /ECOREGIONS_UNATTRIBUTED/)
  assert.throws(() => parseEcoregionAttributes({ ECO_ID: '1', ECO_NAME: 'Levant woodland', REALM: 'PA', BIOME_NUM: 12.4 }), /ECOREGIONS_UNATTRIBUTED/)
  assert.throws(() => parseEcoregionAttributes({ ECO_ID: '1', ECO_NAME: 'Levant woodland', REALM: 'PA', BIOME_NUM: 99 }), /ECOREGIONS_UNKNOWN_BIOME/)
  assert.throws(() => parseEcoregionAttributes({ ECO_ID: '1', ECO_NAME: 'Levant woodland', REALM: 'ZZ', BIOME_NUM: 12 }), /ECOREGIONS_UNKNOWN_REALM/)
  const fourteen = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
  assert.throws(() => assertBiomeInventory({ biomeRegions: 845, biomeNumbers: fourteen, biomeRealms: 8 }), /ECOREGIONS_COUNT_DRIFT/)
  assert.throws(() => assertBiomeInventory({ biomeRegions: 846, biomeNumbers: new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 0]), biomeRealms: 8 }), /BIOME_MISSING/)
  assert.throws(() => assertBiomeInventory({ biomeRegions: 846, biomeNumbers: fourteen, biomeRealms: 7 }), /REALM_COUNT_DRIFT/)
  assert.doesNotThrow(() => assertBiomeInventory({ biomeRegions: 846, biomeNumbers: fourteen, biomeRealms: 8 }))
  const parsed = parseEcoregionAttributes({ ECO_ID: '80708', ECO_NAME: 'Eastern Mediterranean woodland', REALM: 'PA', BIOME_NUM: 12 })
  assert.equal(parsed.realm, 'Palearctic')
  assert.equal(realmLabel('NT'), 'Neotropic')
  assert.equal(realmLabel('Antarctica'), 'Antarctic')
  assert.equal(realmLabel('Indomalayan'), 'Indomalaya')
  assert.equal(
    parseEcoregionAttributes({ ECO_ID: '117', ECO_NAME: 'Adelie Land tundra', REALM: 'Antarctica', BIOME_NUM: 11 }).realm,
    'Antarctic',
  )
  assert.equal(Object.keys(RESOLVE_REALMS).length, EXPECTED_REALM_COUNT)
  assert.equal(EXPECTED_ECOREGION_COUNT, 846)
  assert.equal(isResolvePlaceholderRegion({ ECO_ID: 0, ECO_NAME: 'Rock and Ice', REALM: 'N/A', BIOME_NUM: 11 }), true)
  assert.equal(isResolvePlaceholderRegion({ ECO_ID: '117', ECO_NAME: 'Adelie Land tundra', REALM: 'Antarctica', BIOME_NUM: 11 }), false)
  const tinyClockwise = {
    recordNumber: 1,
    rings: [[[0, 0], [0, 0.01], [0.01, 0.01], [0.01, 0], [0, 0]]],
  }
  const tinyPolygons = ecoregionPolygonsFromRecord(tinyClockwise, 0.06)
  assert.deepEqual(tinyPolygons, [tinyClockwise.rings], 'a source island smaller than the sliver cutoff keeps its exact ring')
  assert.equal(pointInMultiPolygon(0.005, 0.005, tinyPolygons), true)
  assert.equal(pointInMultiPolygon(0.02, 0.005, tinyPolygons), false, 'nearby open water stays outside the island')
  const damaged = { recordNumber: 2, rings: [[[1, 1], [1.01, 1.01], [1.02, 1.02], [1, 1]]] }
  assert.deepEqual(ecoregionPolygonsFromRecord(damaged, 0.06), [], 'invalid geometry must not become a padded rectangle')
  const detail = [[[[0, 0], [0, 2], [2, 2], [2, 0], [0, 0]]]]
  const accidentalFullSourceFallback = [[[[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [2, 0], [0, 0]]]]
  const simplerWorld = [[[[0, 0], [0, 2], [2, 0], [0, 0]]]]
  assert.equal(chooseWorldEcoregionPolygons(detail, accidentalFullSourceFallback), detail)
  assert.equal(chooseWorldEcoregionPolygons(detail, simplerWorld), simplerWorld)
})

test('HYDE keeps rice and irrigation splits even when the wash groups them as cropland', () => {
  assert.deepEqual([...HYDE_REQUIRED_VARIABLES], ['cropland', 'grazing', 'pasture', 'rangeland'])
  assert.deepEqual([...HYDE_OPTIONAL_VARIABLES], ['uopp'])
  assert.deepEqual([...HYDE_SPLIT_VARIABLES], ['ir_rice', 'rf_rice', 'ir_norice', 'rf_norice'])
  assert.deepEqual([...LAND_USE_RENDER_CLASSES], ['cropland', 'pasture', 'rangeland', 'builtup'])
  assert.equal(
    classifyLandUseCell({ croplandKm2: 20, pastureKm2: 10, rangelandKm2: 5, grazingKm2: 10, builtupKm2: 0, cellKm2: 100 }),
    'cropland',
  )
})

test('the shapefile reader parses spec-shaped polygons and refuses damage', () => {
  // One record, one square ring, hand-assembled per the public specification.
  const ring = [[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]]
  // Content: shape type (4) + box (32) + numParts (4) + numPoints (4) + one
  // part offset (4) + the points — measured in 16-bit words per the spec.
  const contentBytes = 4 + 32 + 4 + 4 + 4 + ring.length * 16
  const contentWords = contentBytes / 2
  const buffer = Buffer.alloc(100 + 8 + contentBytes)
  buffer.writeInt32BE(9994, 0)
  buffer.writeInt32BE(buffer.length / 2, 24)
  buffer.writeInt32LE(1000, 28)
  buffer.writeInt32LE(5, 32)
  buffer.writeInt32BE(1, 100)
  buffer.writeInt32BE(contentWords, 104)
  const content = 108
  buffer.writeInt32LE(5, content)
  buffer.writeInt32LE(1, content + 36)
  buffer.writeInt32LE(ring.length, content + 40)
  buffer.writeInt32LE(0, content + 44)
  ring.forEach(([x, y], index) => {
    buffer.writeDoubleLE(x, content + 48 + index * 16)
    buffer.writeDoubleLE(y, content + 48 + index * 16 + 8)
  })
  const records = parseShapefilePolygons(buffer)
  assert.equal(records.length, 1)
  assert.equal(records[0].rings.length, 1)
  assert.deepEqual(records[0].rings[0][2], [4, 4])
  const iterated = [...iterateShapefilePolygons(buffer)]
  assert.deepEqual(iterated, records)

  const badMagic = Buffer.from(buffer)
  badMagic.writeInt32BE(1234, 0)
  assert.throws(() => parseShapefilePolygons(badMagic), /SHAPEFILE_BAD_MAGIC/)
  assert.throws(() => parseShapefilePolygons(buffer.subarray(0, 40)), /SHAPEFILE_TRUNCATED/)
})

test('the dbf reader parses fields and rows and keeps deleted rows positional', () => {
  const header = Buffer.alloc(32)
  header[0] = 3
  header.writeUInt32LE(2, 4)
  header.writeUInt16LE(32 + 32 + 1, 8)
  header.writeUInt16LE(1 + 8, 10)
  const field = Buffer.alloc(32)
  field.write('BIOME_NUM', 0, 'latin1')
  field[11] = 'N'.charCodeAt(0)
  field[16] = 8
  const rows = Buffer.from([
    0x20, ...Buffer.from('       7', 'latin1'),
    0x2a, ...Buffer.from('       9', 'latin1'),
  ])
  const table = parseDbfTable(Buffer.concat([header, field, Buffer.from([0x0d]), rows]))
  assert.equal(table.fields[0].name, 'BIOME_NUM')
  assert.equal(table.rows.length, 2)
  assert.equal(table.rows[0].BIOME_NUM, 7)
  assert.equal(table.rows[1], null)
  assert.throws(() => parseDbfTable(Buffer.alloc(8)), /DBF_TRUNCATED/)
})

test('the recorded licenses stay verbatim — a friendlier relabel fails here', () => {
  const resolve = ENVIRONMENT_SOURCES.find((source) => source.id === 'resolve-ecoregions')
  const hyde = ENVIRONMENT_SOURCES.find((source) => source.id === 'hyde-landuse')
  assert.equal(resolve.licenseId, 'CC-BY-4.0')
  assert.equal(hyde.licenseId, 'CC-BY-NC-SA-4.0')
  assert.match(hyde.metadata.licenseNote, /CC BY-NC-SA 4\.0/)
})

test('living-landscapes (environment-layers) is removed from the user-facing release catalog for 0.9.0', () => {
  assert.equal(findResourceDefinition('environment-layers'), undefined)
})

test('the environment layers default off everywhere the one visibility rule is asked', () => {
  assert.equal(isWorldLayerVisible('biomes', {}), false)
  assert.equal(isWorldLayerVisible('periodlanduse', {}), false)
  assert.equal(isWorldLayerVisible('territories', {}), true)
  assert.equal(isWorldLayerVisible('biomes', { biomes: true }), true)
  assert.equal(isWorldLayerVisible('territories', { territories: false }), false)
})

test('the studio default-off rule stays in sync with the map key and gates preset matching', () => {
  // layer-studio keeps its own copy of the default-off list (both modules must
  // stay free of value imports for Node type stripping); this pin holds them
  // together. An untouched state matches the calm preset; turning an
  // environment layer on honestly deactivates the chip.
  const calm = BUILT_IN_PRESETS.find((preset) => preset.id === 'calm-atlas')
  assert.ok(presetMatchesState(calm, CALM_ATLAS_STATE))
  for (const layerId of DEFAULT_OFF_WORLD_LAYERS) {
    assert.ok(!presetMatchesState(calm, { ...CALM_ATLAS_STATE, visibility: { ...CALM_ATLAS_STATE.visibility, [layerId]: true } }))
  }
})

test('biome inspection names the source as a From-chip and stays silent without credit', () => {
  assert.equal(
    featureSourceChip({
      kind: 'biome',
      credit: { label: 'RESOLVE Ecoregions 2017 biome character' },
    }),
    'From RESOLVE Ecoregions 2017',
  )
  assert.equal(featureSourceChip({ kind: 'biome', credit: null }), null)
  assert.equal(featureSourceChip({ kind: 'territory', credit: { label: 'Cliopatria' } }), null)
})

test('year-only scene requests omit cached biome polygons and restore them locally', () => {
  const biomes = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'biome:1', geometry: { type: 'Polygon', coordinates: [] }, properties: { id: 'biome:1', kind: 'biome' } }] }
  const empty = { type: 'FeatureCollection', features: [] }
  const previous = {
    schemaVersion: 2,
    year: { internal: 1940, label: '1940 CE' },
    viewport: { west: -10, south: 30, east: 50, north: 60, crossesAntimeridian: false },
    zoom: 4,
    layers: { landUse: empty, territories: empty, activity: empty, landmarks: empty, biomes, periodLandUse: empty },
    counts: { landUseRegions: 0, territories: 0, activityClusters: 0, activitySamples: 0, landmarks: 0, biomes: 1, periodLandUse: 0 },
    landUsePeriod: null,
    periodLandUsePeriod: null,
    activityWindow: null,
    highlights: [],
    credits: [{ id: 'resolve-ecoregions', label: 'RESOLVE Ecoregions 2017 biome character', attribution: 'RESOLVE', license: 'CC-BY-4.0', licenseUrl: '', url: '', version: '' }],
  }
  assert.deepEqual(omitCachedTimelessSceneLayers(['biomes', 'periodlanduse'], new Set(['biomes'])), ['periodlanduse'])
  const next = {
    ...previous,
    year: { internal: 1941, label: '1941 CE' },
    layers: { ...previous.layers, biomes: empty },
    counts: { ...previous.counts, biomes: 0 },
    credits: [],
  }
  const restored = restoreCachedTimelessSceneLayers(next, previous, ['biomes'])
  assert.equal(restored.layers.biomes, biomes)
  assert.equal(restored.counts.biomes, 1)
  assert.equal(restored.credits[0].id, 'resolve-ecoregions')
  assert.equal(restoreCachedTimelessSceneLayers(next, null, ['biomes']).counts.biomes, 0)
  assert.equal(cachedTimelessLayersForSceneRequest({
    enabled: false,
    hasPreviousScene: true,
    previousViewKey: 'same',
    viewKey: 'same',
    requestedLayers: ['biomes'],
  }).size, 0)
  assert.deepEqual([...cachedTimelessLayersForSceneRequest({
    enabled: true,
    hasPreviousScene: true,
    previousViewKey: 'same',
    viewKey: 'same',
    requestedLayers: ['biomes', 'periodlanduse'],
  })], ['biomes'])
})

test('browse empty copy names the off layer, the missing pack, or an empty view', () => {
  assert.match(environmentBrowseEmptyNote('biomes', {}, 0), /off/)
  assert.match(environmentBrowseEmptyNote('biomes', {}, 0), /Living landscapes/)
  assert.equal(
    environmentBrowseEmptyNote('biomes', { biomes: true }, 0),
    'Download Living landscapes in Library to draw biome character.',
  )
  assert.match(environmentBrowseEmptyNote('biomes', { biomes: true }, 846), /this view/)
  assert.match(environmentBrowseEmptyNote('periodlanduse', { periodlanduse: true }, 0), /Living landscapes/)
  assert.match(environmentBrowseEmptyNote('periodlanduse', { periodlanduse: true }, 4), /this view/)
  assert.doesNotMatch(environmentBrowseEmptyNote('periodlanduse', { periodlanduse: true }, 4), /off/)
})

test('the map key lists both environment layers with their own time claims when enabled', () => {
  const layers = [
    { id: 'landuse', label: 'Human landscapes' },
    { id: 'biomes', label: 'Biome character' },
    { id: 'periodlanduse', label: 'Period land use' },
  ]
  const rows = mapKeyRows(layers, { landuse: true, biomes: true, periodlanduse: true }, { landuse: '1000 BCE', periodlanduse: '1500 CE' })
  assert.deepEqual(rows.map((row) => row.id), ['landuse', 'biomes', 'periodlanduse'])
  assert.equal(rows[0].snapshotLabel, '1000 BCE')
  assert.equal(rows[1].behavior, 'all-times')
  assert.equal(rows[1].snapshotLabel, undefined)
  assert.equal(rows[2].behavior, 'nearest-snapshot')
  assert.equal(rows[2].snapshotLabel, '1500 CE')
  // Off by default: without explicit toggles the key claims nothing for landuse or environment layers.
  const defaultRows = mapKeyRows(layers, {}, {})
  assert.deepEqual(defaultRows, [])
  assert.equal(LAYER_TIME_BEHAVIORS.periodlanduse, 'nearest-snapshot')
})
