import assert from 'node:assert/strict'
import test from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseNaturalEarthLayer, parseShapefile } from '../server/atlas/natural-earth.mjs'
import {
  buildDbfFile,
  buildShpFile,
  multiPointContent,
  nullContent,
  pointContent,
  polyContent,
  storedZip,
} from './fixtures/natural-earth-zip.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): hand-built .shp/.dbf/.zip byte buffers, asserting
// exact parsed coordinates and attributes against the ESRI Shapefile + dBASE III formats.
// ---------------------------------------------------------------------------

test('parseShapefile parses polygon records: exact ring coordinates, a multi-part bbox/parts split, a deleted-record skip, and a Null shape', () => {
  const square = [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]]
  const donutOuter = [[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]]
  const donutInner = [[1, 1], [1, 2], [2, 2], [2, 1], [1, 1]]
  const triangle = [[[20, 20], [20, 25], [25, 20], [20, 20]]]

  const shpBytes = buildShpFile(5, [
    polyContent(5, square),
    polyContent(5, [donutOuter, donutInner]),
    polyContent(5, triangle),
    nullContent(),
  ])

  const fields = [
    { name: 'name', type: 'C', length: 16 },
    { name: 'scalerank', type: 'N', length: 4, decimal: 0 },
    { name: 'elevation', type: 'N', length: 8, decimal: 2 },
  ]
  const dbfBytes = buildDbfFile(fields, [
    { values: { name: 'Test Land', scalerank: 3, elevation: 12.5 } },
    { values: { name: 'Donut Land', scalerank: 1, elevation: -4.25 } },
    { values: { name: 'Ghost Land', scalerank: 9, elevation: 0 }, deleted: true },
    { values: { name: 'Unmapped', scalerank: 0, elevation: 0 } },
  ])

  const { shapeType, features } = parseShapefile(shpBytes, dbfBytes)

  assert.equal(shapeType, 5)
  // The deleted "Ghost Land" triangle (record 3) is dropped entirely, along with its shape.
  assert.equal(features.length, 3)

  assert.deepEqual(features[0].geometry, square)
  assert.deepEqual(features[0].properties, { name: 'Test Land', scalerank: 3, elevation: 12.5 })

  // Multi-part polygon: the parts array splits the flat point list into an outer ring and
  // an inner (hole) ring at exactly the declared part offsets (bbox/parts split).
  assert.deepEqual(features[1].geometry, [donutOuter, donutInner])
  assert.deepEqual(features[1].properties, { name: 'Donut Land', scalerank: 1, elevation: -4.25 })

  // A Null-shape record (shapeType 0, legal in any shapefile) parses to an empty ring set.
  assert.deepEqual(features[2].geometry, [])
  assert.deepEqual(features[2].properties, { name: 'Unmapped', scalerank: 0, elevation: 0 })
})

test('parseShapefile parses a multi-part polyline record into one line-part per part offset', () => {
  const partA = [[0, 0], [1, 1], [2, 2]]
  const partB = [[5, 5], [6, 6]]
  const shpBytes = buildShpFile(3, [polyContent(3, [partA, partB])])

  const fields = [
    { name: 'name', type: 'C', length: 16 },
    { name: 'length_km', type: 'N', length: 10, decimal: 1 },
  ]
  const dbfBytes = buildDbfFile(fields, [
    { values: { name: 'Test River', length_km: 123.4 } },
  ])

  const { shapeType, features } = parseShapefile(shpBytes, dbfBytes)

  assert.equal(shapeType, 3)
  assert.equal(features.length, 1)
  assert.deepEqual(features[0].geometry, [partA, partB])
  assert.deepEqual(features[0].properties, { name: 'Test River', length_km: 123.4 })
})

test('parseShapefile parses Point records as a single-point line and skips a deleted point record', () => {
  const shpBytes = buildShpFile(1, [
    pointContent(1, 34.5, -12.25),
    pointContent(1, 0, 0),
  ])
  const fields = [
    { name: 'name', type: 'C', length: 16 },
    { name: 'elevation', type: 'N', length: 6, decimal: 0 },
  ]
  const dbfBytes = buildDbfFile(fields, [
    { values: { name: 'Peak One', elevation: 1500 } },
    { values: { name: 'Ghost Peak', elevation: 0 }, deleted: true },
  ])

  const { shapeType, features } = parseShapefile(shpBytes, dbfBytes)

  assert.equal(shapeType, 1)
  assert.equal(features.length, 1)
  assert.deepEqual(features[0].geometry, [[[34.5, -12.25]]])
  assert.deepEqual(features[0].properties, { name: 'Peak One', elevation: 1500 })
})

test('parseShapefile handles MultiPoint records defensively by wrapping every point into one ring', () => {
  const shpBytes = buildShpFile(8, [multiPointContent(8, [[1, 1], [2, 2], [3, 3]])])
  const dbfBytes = buildDbfFile([{ name: 'name', type: 'C', length: 10 }], [
    { values: { name: 'Cluster' } },
  ])

  const { shapeType, features } = parseShapefile(shpBytes, dbfBytes)

  assert.equal(shapeType, 8)
  assert.equal(features.length, 1)
  assert.deepEqual(features[0].geometry, [[[1, 1], [2, 2], [3, 3]]])
})

test('parseShapefile rejects a .shp/.dbf pair whose record counts disagree', () => {
  const shpBytes = buildShpFile(1, [pointContent(1, 1, 1), pointContent(1, 2, 2)])
  const dbfBytes = buildDbfFile([{ name: 'name', type: 'C', length: 4 }], [
    { values: { name: 'A' } },
  ])
  assert.throws(() => parseShapefile(shpBytes, dbfBytes), /SHAPEFILE_RECORD_COUNT_MISMATCH/)
})

test('parseNaturalEarthLayer finds the .shp/.dbf pair inside a zip and reports geometryKind plus a derived layer id', () => {
  const square = [[[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]]
  const shpBytes = buildShpFile(5, [polyContent(5, square)])
  const dbfBytes = buildDbfFile([{ name: 'name', type: 'C', length: 10 }], [
    { values: { name: 'Test' } },
  ])
  const zipBytes = storedZip([
    ['ne_50m_test_layer.README.html', '<html></html>'],
    ['ne_50m_test_layer.shp', shpBytes],
    ['ne_50m_test_layer.dbf', dbfBytes],
  ])

  const layer = parseNaturalEarthLayer(zipBytes)

  assert.equal(layer.id, 'ne_50m_test_layer')
  assert.equal(layer.geometryKind, 'polygon')
  assert.equal(layer.features.length, 1)
  assert.deepEqual(layer.features[0].geometry, square)
  assert.deepEqual(layer.features[0].properties, { name: 'Test' })
})

// ---------------------------------------------------------------------------
// Authentic-gated test: the six real installed ne_50m Natural Earth zips from the
// historical-map resource, read straight off disk (not through ResourceStore, since this
// module is pure and only needs the version directory's bytes).
// ---------------------------------------------------------------------------

test('the installed Natural Earth layers parse to finite WGS84 features with sane counts', { skip: !authenticRoot }, async () => {
  const versionDirectory = await findHistoricalMapVersionDirectory()
  const layerFiles = {
    land: 'ne_50m_land.zip',
    ocean: 'ne_50m_ocean.zip',
    coastline: 'ne_50m_coastline.zip',
    lakes: 'ne_50m_lakes.zip',
    rivers: 'ne_50m_rivers_lake_centerlines.zip',
    relief: 'ne_50m_geography_regions_elevation_points.zip',
  }

  const parsed = {}
  for (const [layerId, fileName] of Object.entries(layerFiles)) {
    const zipBytes = await readFile(join(versionDirectory, fileName))
    parsed[layerId] = parseNaturalEarthLayer(zipBytes)
  }

  console.log('Natural Earth per-layer feature counts:', Object.fromEntries(
    Object.entries(parsed).map(([layerId, layer]) => [layerId, layer.features.length]),
  ))

  for (const [layerId, layer] of Object.entries(parsed)) {
    assert.ok(layer.features.length > 0, `${layerId} should have at least one feature`)
    assert.ok(layer.features.length < 100_000, `${layerId} feature count should stay within sane bounds`)
    assert.ok(['polygon', 'line'].includes(layer.geometryKind), `${layerId} geometryKind should be polygon or line`)

    for (const feature of layer.features) {
      // Most features carry at least one ring, but a real Natural Earth quirk (confirmed in
      // ne_50m_rivers_lake_centerlines.shp, whose "Loire" record is a legal ESRI Null-shape
      // record embedded inside an otherwise PolyLine-typed file) means an empty geometry is
      // valid too -- the loop below is simply a no-op for it rather than a failure.
      for (const ring of feature.geometry) {
        assert.ok(ring.length > 0, `${layerId} ring should not be empty`)
        for (const [lon, lat] of ring) {
          assert.ok(Number.isFinite(lon) && lon >= -180 && lon <= 180, `${layerId} longitude ${lon} out of range`)
          assert.ok(Number.isFinite(lat) && lat >= -90 && lat <= 90, `${layerId} latitude ${lat} out of range`)
        }
        // Every polygon ring in a well-formed shapefile starts and ends on the same point.
        if (layer.geometryKind === 'polygon' && ring.length > 1) {
          const [firstLon, firstLat] = ring[0]
          const [lastLon, lastLat] = ring[ring.length - 1]
          assert.equal(firstLon, lastLon, `${layerId} polygon ring should close (lon)`)
          assert.equal(firstLat, lastLat, `${layerId} polygon ring should close (lat)`)
        }
      }
    }
  }

  assert.equal(parsed.land.geometryKind, 'polygon')
  assert.equal(parsed.ocean.geometryKind, 'polygon')
  assert.equal(parsed.lakes.geometryKind, 'polygon')
  assert.equal(parsed.coastline.geometryKind, 'line')
  assert.equal(parsed.rivers.geometryKind, 'line')
  // The relief/elevation-points layer is Point-shaped; points are carried as degenerate
  // one-point lines because BaseLayer only distinguishes 'polygon' | 'line'.
  assert.equal(parsed.relief.geometryKind, 'line')

  // Cross-layer sanity: Natural Earth 5.1.2's 50m ocean layer is exactly one global ocean
  // polygon, and the sparse relief/elevation-points layer (mountain peaks, depressions) has
  // far fewer features than the line layers that trace every named river and coastline.
  assert.equal(parsed.ocean.features.length, 1)
  assert.ok(parsed.relief.features.length < parsed.rivers.features.length)
  assert.ok(parsed.relief.features.length < parsed.coastline.features.length)
})

async function findHistoricalMapVersionDirectory() {
  const versionsDirectory = join(authenticRoot, 'versions')
  const entries = await readdir(versionsDirectory)
  const match = entries.find((entry) => entry.startsWith('historical-map-'))
  if (!match) throw new Error(`No historical-map version directory found under ${versionsDirectory}`)
  return join(versionsDirectory, match)
}

// The hand-built .shp/.dbf/.zip fixture builders live in
// tests/fixtures/natural-earth-zip.mjs, shared with the world physical-layer tests.
