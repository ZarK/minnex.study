import assert from 'node:assert/strict'
import test from 'node:test'

import { readTarGzipEntries } from '../server/archive.mjs'
import {
  parseCsvRecords,
  parseCsvRows,
  parsePleiadesGisCsvs,
  parsePleiadesPlaceJson,
  parseWkt,
  pleiadesShardPath,
} from '../server/atlas/pleiades.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const pleiadesRootPrefix = 'isawnyu-pleiades.datasets-b6a6790'

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): CSV/WKT parsing primitives and the two
// Pleiades-shape builders, on tiny hand-built fixtures.
// ---------------------------------------------------------------------------

test('parseCsvRows handles RFC-4180 quoting: embedded commas, doubled quotes, and a literal embedded newline', () => {
  const csv = [
    'id,title,description',
    '1,Plain,no quoting needed',
    '2,"Has, a comma","Has ""quoted"" text"',
    '3,Multi-line,"Paragraph one.\nParagraph two."',
  ].join('\n')

  const rows = parseCsvRows(csv)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows[0], ['id', 'title', 'description'])
  assert.deepEqual(rows[1], ['1', 'Plain', 'no quoting needed'])
  assert.deepEqual(rows[2], ['2', 'Has, a comma', 'Has "quoted" text'])
  // The embedded \n inside the quoted field is part of ONE logical row, not a row break.
  assert.deepEqual(rows[3], ['3', 'Multi-line', 'Paragraph one.\nParagraph two.'])
})

test('parseCsvRows strips a leading UTF-8 BOM and drops a phantom trailing row from a final newline', () => {
  const withBom = '﻿a,b\n1,2\n'
  const rows = parseCsvRows(withBom)
  assert.deepEqual(rows, [['a', 'b'], ['1', '2']])
})

test('parseCsvRecords maps rows onto header-keyed records', () => {
  const { header, records } = parseCsvRecords('id,title\n1,Alpha\n2,Beta\n')
  assert.deepEqual(header, ['id', 'title'])
  assert.deepEqual(records, [{ id: '1', title: 'Alpha' }, { id: '2', title: 'Beta' }])
})

test('parseWkt parses POINT, LINESTRING, and POLYGON in lon/lat order', () => {
  const point = parseWkt('POINT (14.4895058 40.7500099)')
  assert.equal(point.type, 'Point')
  assert.deepEqual(point.coordinates, [14.4895058, 40.7500099])

  const line = parseWkt('LINESTRING (1.1 2.2, 3.3 4.4, 5.5 6.6)')
  assert.equal(line.type, 'LineString')
  assert.deepEqual(line.coordinates, [[1.1, 2.2], [3.3, 4.4], [5.5, 6.6]])

  const polygon = parseWkt('POLYGON ((0 0, 4 0, 4 4, 0 4, 0 0))')
  assert.equal(polygon.type, 'Polygon')
  assert.deepEqual(polygon.coordinates, [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]])
})

test('parseWkt tolerates MULTI* geometries defensively without throwing', () => {
  const multiPoint = parseWkt('MULTIPOINT ((1 2), (3 4))')
  assert.equal(multiPoint.type, 'MultiPoint')
  assert.deepEqual(multiPoint.coordinates, [[1, 2], [3, 4]])

  const multiPolygon = parseWkt('MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)), ((5 5, 6 5, 6 6, 5 5)))')
  assert.equal(multiPolygon.type, 'MultiPolygon')
  assert.equal(multiPolygon.coordinates.length, 2)
  assert.deepEqual(multiPolygon.coordinates[1], [[[5, 5], [6, 5], [6, 6], [5, 5]]])
})

const syntheticPlacesCsv = [
  'created,description,details,provenance,title,uri,id,representative_latitude,representative_longitude,bounding_box_wkt,location_precision',
  `2020-01-01T00:00:00Z,"A test settlement, ""founded"" long ago.\nSecond paragraph of the description.",,Test Atlas,Testopolis,https://pleiades.stoa.org/places/test1,test1,20.0,10.0,"POLYGON ((9 19, 11 19, 11 21, 9 21, 9 19))",rough`,
  '2020-01-01T00:00:00Z,A river-adjacent settlement.,,Test Atlas,Riverford,https://pleiades.stoa.org/places/test2,test2,30.5,40.5,"POLYGON ((40 30, 41 30, 41 31, 40 31, 40 30))",rough',
].join('\n')

const syntheticPointsCsv = [
  'created,description,details,provenance,title,uri,id,place_id,accuracy_assessment_uri,accuracy_radius,archaeological_remains,association_certainty,geometry_wkt,year_after_which,year_before_which,location_precision',
  '2020-01-01T00:00:00Z,,,Test Atlas,Testopolis point,https://pleiades.stoa.org/places/test1/point,point1,test1,,500,unknown,certain,POINT (10 20),-500,-100,precise',
].join('\n')

const syntheticPolygonsCsv = [
  'created,description,details,provenance,title,uri,id,place_id,accuracy_assessment_uri,accuracy_radius,archaeological_remains,association_certainty,geometry_wkt,year_after_which,year_before_which,location_precision',
  // No year_after_which (open lower bound); association_certainty is "less-certain" -> medium.
  '2020-01-01T00:00:00Z,,,Test Atlas,Testopolis region,https://pleiades.stoa.org/places/test1/region,region1,test1,,,unknown,less-certain,"POLYGON ((9 19, 11 19, 11 21, 9 21, 9 19))",,200,rough',
].join('\n')

const syntheticLinestringsCsv = [
  'created,description,details,provenance,title,uri,id,place_id,accuracy_assessment_uri,accuracy_radius,archaeological_remains,association_certainty,geometry_wkt,year_after_which,year_before_which,location_precision',
  '2020-01-01T00:00:00Z,,,Test Atlas,Riverford path,https://pleiades.stoa.org/places/test2/path,path1,test2,,,unknown,certain,"LINESTRING (40.1 30.1, 40.5 30.5, 40.9 30.9)",100,300,precise',
].join('\n')

const syntheticNamesCsv = [
  'created,description,details,provenance,title,uri,id,place_id,name_type,language_tag,attested_form,romanized_form_1,romanized_form_2,romanized_form_3,association_certainty,transcription_accuracy,transcription_completeness,year_after_which,year_before_which',
  '2020-01-01T00:00:00Z,,,Test Atlas,Testopolis,https://pleiades.stoa.org/places/test1/name,name1,test1,geographic,en,TestAttested,TestAttested,,,certain,accurate,complete,,',
].join('\n')

test('parsePleiadesGisCsvs joins places.csv with the location_*.csv tables by place_id into an atlas-shaped index', () => {
  const index = parsePleiadesGisCsvs({
    'places.csv': syntheticPlacesCsv,
    'location_points.csv': syntheticPointsCsv,
    'location_polygons.csv': syntheticPolygonsCsv,
    'location_linestrings.csv': syntheticLinestringsCsv,
    'names.csv': syntheticNamesCsv,
  })

  assert.equal(index.size, 2)

  const testopolis = index.get('test1')
  assert.equal(testopolis.title, 'Testopolis')
  assert.equal(testopolis.description, 'A test settlement, "founded" long ago.\nSecond paragraph of the description.')
  assert.equal(testopolis.uri, 'https://pleiades.stoa.org/places/test1')
  assert.deepEqual(testopolis.reprPoint, [10.0, 20.0]) // [lon, lat], not [lat, lon]
  assert.deepEqual(testopolis.bbox, [9, 19, 11, 21])

  assert.equal(testopolis.geometries.length, 2)
  const [pointGeometry, regionGeometry] = testopolis.geometries
  assert.equal(pointGeometry.kind, 'point')
  assert.deepEqual(pointGeometry.coordinates, [10, 20])
  assert.equal(pointGeometry.crs, 'wgs84')
  assert.equal(pointGeometry.confidence, 'high') // association_certainty "certain"
  assert.equal(pointGeometry.radiusMetres, 500)
  assert.equal(pointGeometry.precision, 'precise')
  assert.equal(pointGeometry.source.kind, 'gazetteer')

  assert.equal(regionGeometry.kind, 'region')
  assert.deepEqual(regionGeometry.coordinates, [[[9, 19], [11, 19], [11, 21], [9, 21], [9, 19]]])
  assert.equal(regionGeometry.confidence, 'medium') // association_certainty "less-certain"
  assert.equal('radiusMetres' in regionGeometry, false) // accuracy_radius was blank

  // Temporal merge converts Pleiades' signed historical BCE years to the
  // atlas's astronomical axis: source -500..-100 becomes -499..-99.
  // startYear is the earliest lower bound; endYear the latest upper bound; openStart is set
  // because the region row left year_after_which blank.
  const temporal = testopolis.temporalExtent
  assert.equal(temporal.axis, 'historical')
  assert.equal(temporal.startYear, -499)
  assert.equal(temporal.endYear, 200)
  assert.equal(temporal.openStart, true)
  assert.equal(temporal.openEnd, false)
  assert.equal(temporal.label, '500 BCE – 200 CE')

  assert.deepEqual(testopolis.names, [{
    id: 'name1',
    value: 'TestAttested',
    attested: 'TestAttested',
    romanized: 'TestAttested',
    language: 'en',
    nameType: 'geographic',
    startYear: undefined,
    endYear: undefined,
    uri: 'https://pleiades.stoa.org/places/test1/name',
  }])

  const riverford = index.get('test2')
  assert.equal(riverford.geometries.length, 1)
  assert.equal(riverford.geometries[0].kind, 'path')
  assert.deepEqual(riverford.geometries[0].coordinates, [[40.1, 30.1], [40.5, 30.5], [40.9, 30.9]])
  assert.equal(riverford.temporalExtent.startYear, 100)
  assert.equal(riverford.temporalExtent.endYear, 300)
  assert.equal(riverford.temporalExtent.openStart, false)
  assert.equal(riverford.names.length, 0)
})

test('parsePleiadesGisCsvs accepts full tar-member-path keys (as returned by readTarGzipEntries) as well as bare filenames', () => {
  const prefixed = new Map([
    [`${pleiadesRootPrefix}/data/gis/places.csv`, Buffer.from(syntheticPlacesCsv, 'utf8')],
    [`${pleiadesRootPrefix}/data/gis/location_points.csv`, Buffer.from(syntheticPointsCsv, 'utf8')],
  ])
  const index = parsePleiadesGisCsvs(prefixed)
  assert.equal(index.size, 2)
  assert.equal(index.get('test1').geometries.length, 1)
  assert.equal(index.get('test1').geometries[0].kind, 'point')
})

test('parsePleiadesGisCsvs throws a clear error when places.csv is missing', () => {
  assert.throws(() => parsePleiadesGisCsvs({}), /PLEIADES_PLACES_CSV_MISSING/)
})

const syntheticPlaceJson = {
  id: '999999',
  uri: 'https://pleiades.stoa.org/places/999999',
  title: 'Synthetic Place',
  placeTypes: ['settlement'],
  reprPoint: [15.5, 25.5],
  bbox: [15.0, 25.0, 16.0, 26.0],
  rights: 'Copyright (c) The Contributors. cc-by.',
  connectsWith: ['https://pleiades.stoa.org/places/1', 'https://pleiades.stoa.org/places/2'],
  references: [{ shortTitle: 'BAtlas', citationDetail: '1 A1 Synthetic' }],
  names: [{ attested: 'Ῥώμη', romanized: 'Romē', language: 'la', nameType: 'geographic' }],
  locations: [
    {
      geometry: { type: 'Point', coordinates: [15.5, 25.5] },
      associationCertainty: 'certain',
      accuracy_value: 100,
      locationType: ['representative'],
      title: 'Representative point',
      start: -450,
      end: -50,
    },
    {
      geometry: { type: 'LineString', coordinates: [[15.4, 25.4], [15.6, 25.6]] },
      associationCertainty: 'less-certain',
      accuracy_value: null,
      locationType: ['alternate'],
      title: 'Alternate line',
      start: null,
      end: null,
    },
  ],
  features: [],
}

test('parsePleiadesPlaceJson builds an atlas Place, picking the representative location as primary geometry and demoting the rest to alternatives', () => {
  const place = parsePleiadesPlaceJson(Buffer.from(JSON.stringify(syntheticPlaceJson), 'utf8'))

  assert.equal(place.id, 'pleiades:999999')
  assert.equal(place.kind, 'place')
  assert.equal(place.label, 'Synthetic Place')
  assert.deepEqual(place.corpusRefs, [])
  assert.equal(place.pleiadesUri, 'https://pleiades.stoa.org/places/999999')

  assert.equal(place.geometry.kind, 'point')
  assert.deepEqual(place.geometry.coordinates, [15.5, 25.5])
  assert.equal(place.geometry.confidence, 'high')
  assert.equal(place.geometry.radiusMetres, 100)
  assert.equal(place.geometry.alternatives.length, 1)
  assert.equal(place.geometry.alternatives[0].kind, 'path')
  assert.equal(place.geometry.alternatives[0].confidence, 'medium')

  // Only the representative location carried temporal bounds; the null/null alternate
  // contributes no information and must not force an open flag.
  assert.equal(place.temporalExtent.startYear, -449)
  assert.equal(place.temporalExtent.endYear, -49)
  assert.equal(place.temporalExtent.openStart, false)
  assert.equal(place.temporalExtent.openEnd, false)
  assert.equal(place.temporalExtent.label, '450 BCE – 50 BCE')

  assert.equal(place.provenance[0].rights, 'Copyright (c) The Contributors. cc-by.')
  assert.deepEqual(place.placeTypes, ['settlement'])
  assert.deepEqual(place.reprPoint, [15.5, 25.5])
  assert.deepEqual(place.bbox, [15.0, 25.0, 16.0, 26.0])
  assert.deepEqual(place.names, [{
    id: null,
    value: 'Romē',
    attested: 'Ῥώμη',
    romanized: 'Romē',
    language: 'la',
    nameType: 'geographic',
    startYear: undefined,
    endYear: undefined,
    uri: null,
  }])
  assert.deepEqual(place.connectsWith, ['https://pleiades.stoa.org/places/1', 'https://pleiades.stoa.org/places/2'])
})

test('parsePleiadesPlaceJson falls back to the top-level reprPoint at low confidence when locations and features are both empty', () => {
  const sparse = { ...syntheticPlaceJson, id: '888888', locations: [], features: [] }
  const place = parsePleiadesPlaceJson(JSON.stringify(sparse))

  assert.equal(place.geometry.kind, 'point')
  assert.deepEqual(place.geometry.coordinates, [15.5, 25.5])
  assert.equal(place.geometry.confidence, 'low')
  assert.equal(place.temporalExtent, undefined)
})

test('parsePleiadesPlaceJson returns a null geometry when there is no location, feature, or reprPoint at all', () => {
  const noGeometry = { ...syntheticPlaceJson, id: '777777', locations: [], features: [], reprPoint: null }
  const place = parsePleiadesPlaceJson(JSON.stringify(noGeometry))
  assert.equal(place.geometry, null)
})

test('pleiadesShardPath computes the digits-minus-last-two, one-directory-per-digit shard scheme confirmed against the real tarball listing', () => {
  const root = pleiadesRootPrefix
  // Empirically confirmed against the real pleiades-v4.1.tar.gz member listing (see the
  // authentic-gated test below, which fetches 999917206's JSON at exactly this path).
  assert.equal(pleiadesShardPath(root, '993'), `${root}/data/json/9/993.json`)
  assert.equal(pleiadesShardPath(root, '1001132'), `${root}/data/json/1/0/0/1/1/1001132.json`)
  assert.equal(pleiadesShardPath(root, '999917206'), `${root}/data/json/9/9/9/9/1/7/2/999917206.json`)
  assert.equal(pleiadesShardPath(root, '99995226'), `${root}/data/json/9/9/9/9/5/2/99995226.json`)
  // A <=2-digit id has no shard directories at all (extrapolated from the confirmed rule; no
  // such short id actually exists in the v4.1 dataset to check against).
  assert.equal(pleiadesShardPath(root, '42'), `${root}/data/json/42.json`)
  assert.throws(() => pleiadesShardPath(root, 'not-a-number'), /PLEIADES_ID_INVALID/)
})

// ---------------------------------------------------------------------------
// Authentic-gated tests: parse the real installed pleiades-v4.1.tar.gz, reading
// only the handful of members needed (never decompressing the full ~200MB).
// ---------------------------------------------------------------------------

let cachedStore = null
async function authenticStore() {
  if (!cachedStore) {
    cachedStore = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Authentic Pleiades tests must not use the network.') },
    })
    await cachedStore.initialize()
  }
  return cachedStore
}

// Streams the installed pleiades-v4.1.tar.gz exactly once per call via the containment- and
// identity-verified read handle (server/resource-store.mjs's openVerifiedInstalledAsset), closing
// it afterward, and hands back only the requested tar member names -> bytes.
async function readInstalledPleiadesEntries(names) {
  const store = await authenticStore()
  const { handle } = await store.openVerifiedInstalledAsset('historical-map', 'pleiades')
  try {
    return await readTarGzipEntries(handle, names)
  } finally {
    await handle.close()
  }
}

test('the installed Pleiades v4.1 GIS CSVs parse to a place index with valid geometries, and the true row count is documented against the naive line count', { skip: !authenticRoot }, async () => {
  const gisNames = ['places.csv', 'location_points.csv', 'location_linestrings.csv', 'location_polygons.csv']
    .map((name) => `${pleiadesRootPrefix}/data/gis/${name}`)
  const csvMap = await readInstalledPleiadesEntries(gisNames)

  const index = parsePleiadesGisCsvs(csvMap)

  // *** Documented count finding ***
  // A naive newline count of places.csv's raw bytes (e.g. `wc -l`) reports 48,777 lines
  // (header + trailing blank), which is where a "48,775 places" estimate comes from. That naive
  // count is WRONG: places.csv's `description`/`details` columns legitimately contain embedded
  // literal newlines inside quoted RFC-4180 fields (multi-paragraph text), so a plain line count
  // overcounts logical rows. Parsing places.csv correctly (this module's quote-aware parseCsvRows,
  // cross-checked below by an independent regex-based uri/id-adjacency count that does not use
  // this module's parser at all) yields exactly 41,480 place rows -- the SAME number as the
  // pinned data/json/<id>.json member count (server/resource-catalog.mjs's
  // `pleiadesPlaces: 41480`, enforced by server/validators.mjs's validateHistoricalMap). There is
  // therefore NO real discrepancy between the CSV and JSON place counts in Pleiades v4.1: both
  // are 41,480. The apparent "41,480 JSON vs 48,775 CSV" gap is an artifact of counting raw
  // newlines instead of logical CSV rows.
  console.log(`places.csv: ${index.size} logical place rows (RFC-4180 parsed)`)
  assert.equal(index.size, 41480)

  const placesText = csvMap.get(`${pleiadesRootPrefix}/data/gis/places.csv`).toString('utf8')
  const rawLineCount = placesText.split(/\r\n|\n/).length
  const rowsWithEmbeddedNewline = parseCsvRows(placesText).slice(1).filter((row) => row.some((cell) => cell.includes('\n'))).length
  console.log(`places.csv: ${rawLineCount} raw newline-delimited lines vs ${index.size} logical rows (${rowsWithEmbeddedNewline} rows contain an embedded newline in a quoted field)`)
  assert.ok(rowsWithEmbeddedNewline > 0, 'expected at least one places.csv row with a multi-line quoted description')
  assert.ok(rawLineCount - 1 > index.size, 'the naive newline count should overcount the true logical row count')

  // Independent cross-check that does not depend on this module's own CSV parser: the uri and id
  // columns are adjacent, and uri always ends with "/<id>", so counting that adjacency directly
  // in the raw text gives an independent row count.
  const independentRowCount = [...placesText.matchAll(/https:\/\/pleiades\.stoa\.org\/places\/(\d+),\1,/g)].length
  assert.equal(independentRowCount, index.size)

  // Every parsed coordinate across every place's geometries is finite and within lon/lat range.
  let pointCount = 0
  let pathCount = 0
  let regionCount = 0
  const checkCoordinates = (node) => {
    if (Array.isArray(node) && typeof node[0] === 'number') {
      const [lon, lat] = node
      assert.ok(Number.isFinite(lon) && lon >= -180 && lon <= 180, `longitude out of range: ${lon}`)
      assert.ok(Number.isFinite(lat) && lat >= -90 && lat <= 90, `latitude out of range: ${lat}`)
      return
    }
    if (Array.isArray(node)) for (const child of node) checkCoordinates(child)
  }
  for (const place of index.values()) {
    for (const geometry of place.geometries) {
      if (geometry.kind === 'point') pointCount += 1
      if (geometry.kind === 'path') pathCount += 1
      if (geometry.kind === 'region') regionCount += 1
      checkCoordinates(geometry.coordinates)
    }
  }
  console.log(`geometries: ${pointCount} point, ${pathCount} path, ${regionCount} region`)
  assert.ok(pointCount > 0, 'expected at least one point geometry')
  assert.ok(regionCount > 0, 'expected at least one region (polygon) geometry')

  // A known place resolves to its real-world location.
  const ithaca = index.get('530905')
  assert.equal(ithaca.title, 'Ithaca')
  assert.ok(Math.abs(ithaca.reprPoint[0] - 20.64) < 0.5, `Ithaca longitude implausible: ${ithaca.reprPoint[0]}`)
  assert.ok(Math.abs(ithaca.reprPoint[1] - 38.44) < 0.5, `Ithaca latitude implausible: ${ithaca.reprPoint[1]}`)

  const roma = index.get('423025')
  assert.equal(roma.title, 'Roma')
  assert.ok(Math.abs(roma.reprPoint[0] - 12.49) < 0.5, `Roma longitude implausible: ${roma.reprPoint[0]}`)
  assert.ok(Math.abs(roma.reprPoint[1] - 41.89) < 0.5, `Roma latitude implausible: ${roma.reprPoint[1]}`)
})

test('a computed shard path resolves to the installed data/json/<id>.json member and parses to a matching Place', { skip: !authenticRoot }, async () => {
  // Monte Tamburino necropolis: known CSV-confirmed point geometry (11.3758803, 44.2723222),
  // -550..-30 BCE temporal bound, association_certainty "certain", accuracy_radius 20.
  const id = '999917206'
  const shardPath = pleiadesShardPath(pleiadesRootPrefix, id)
  assert.equal(shardPath, `${pleiadesRootPrefix}/data/json/9/9/9/9/1/7/2/999917206.json`)

  const jsonMap = await readInstalledPleiadesEntries([shardPath])
  const bytes = jsonMap.get(shardPath)
  assert.ok(bytes, `expected ${shardPath} to exist in the installed archive`)

  const place = parsePleiadesPlaceJson(bytes)
  assert.equal(place.id, `pleiades:${id}`)
  assert.equal(place.label, 'Monte Tamburino necropolis')
  assert.equal(place.geometry.kind, 'point')
  assert.deepEqual(place.geometry.coordinates, [11.3758803, 44.2723222])
  assert.equal(place.geometry.confidence, 'high')
  assert.equal(place.geometry.radiusMetres, 20)
  assert.equal(place.temporalExtent.startYear, -550)
  assert.equal(place.temporalExtent.endYear, -30)
})
