import assert from 'node:assert/strict'
import test from 'node:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { listTarGzipEntries, readTarGzipEntries, stripArchiveRoot } from '../server/archive.mjs'
import {
  indexByEntityId,
  indexByOsis,
  parseGeometryFile,
  parseOpenBibleAncient,
  parseOpenBibleNameAuthority,
  parseSources,
  placesForTipnrEntity,
} from '../server/atlas/bible-geography.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

const OSIS_ADDRESS_PATTERN = /^bible:osis:[A-Z0-9]{2,4}\.\d+\.\d+$/

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): tiny hand-built ancient.jsonl records, asserting exact OSIS
// resolution, alternative preservation, geometry parsing, provenance resolution, and that the
// decoy `extra` field can never be double-counted.
// ---------------------------------------------------------------------------

test('parseOpenBibleAncient resolves both verse OSIS refs, keeps both competing identifications as alternatives with parsed geometry, and resolves provenance from source ids', () => {
  const record = {
    id: 'a1111aa',
    friendly_id: 'Twotown',
    linked_data: {
      s000001: {},
      s000002: { url: 'https://pleiades.stoa.org/places/424242' },
    },
    verses: [
      { osis: 'Gen.12.6', readable: 'Gen 12:6', translations: ['csb', 'niv'] },
      { osis: 'Josh.17.7', readable: 'Josh 17:7', translations: ['csb'] },
    ],
    identifications: [
      {
        id: 'm000010',
        score: { vote_total: 400 },
        resolutions: [{ lonlat: '35.283,32.207', lonlat_type: 'point', best_path_score: 20 }],
      },
      {
        id: 'm000020',
        score: { vote_total: 60 },
        resolutions: [{ lonlat: '35.29,32.21', lonlat_type: 'representative point', best_path_score: 5 }],
      },
    ],
  }
  const sources = parseSources([
    JSON.stringify({ id: 's000001', display_name: 'OpenBible.info (2007)', type: 'website', year: 2007, url: 'https://www.openbible.info/' }),
    JSON.stringify({ id: 's000002', display_name: 'Pleiades', type: 'website', year: 2021, url: 'https://pleiades.stoa.org/' }),
  ].join('\n'))

  const [place] = parseOpenBibleAncient(`${JSON.stringify(record)}\n`, { sources })

  assert.equal(place.id, 'openbible:a1111aa')
  assert.equal(place.kind, 'place')
  assert.equal(place.label, 'Twotown')
  assert.deepEqual(place.corpusRefs.map((ref) => ref.start), ['bible:osis:GEN.12.6', 'bible:osis:JOS.17.7'])
  assert.equal(place.corpusRefs[0].displayAddress, 'Gen 12:6')
  assert.equal(place.pleiadesUri, 'https://pleiades.stoa.org/places/424242')
  assert.deepEqual(place.provenance.map((entry) => entry.id), ['s000001', 's000002'])

  // Primary geometry comes from the higher-voted identification (400 > 60): parsed lon/lat, exact
  // 'point' kind (lonlat_type "point"), 'high' confidence (vote_total >= 300).
  assert.equal(place.geometry.kind, 'point')
  assert.deepEqual(place.geometry.coordinates, [35.283, 32.207])
  assert.equal(place.geometry.crs, 'wgs84')
  assert.equal(place.geometry.confidence, 'high')
  assert.equal(place.geometry.source.id, 's000001')
  assert.equal(place.geometry.alternatives, undefined)

  // The lower-voted identification is KEPT as a full alternative Place, never collapsed away.
  assert.equal(place.alternatives.length, 1)
  const alternative = place.alternatives[0]
  assert.equal(alternative.id, 'openbible:a1111aa:m000020')
  assert.equal(alternative.kind, 'place')
  assert.equal(alternative.label, 'Twotown')
  assert.deepEqual(alternative.corpusRefs, place.corpusRefs)
  assert.equal(alternative.geometry.kind, 'approximate') // lonlat_type "representative point" != "point"
  assert.deepEqual(alternative.geometry.coordinates, [35.29, 32.21])
  assert.equal(alternative.geometry.confidence, 'medium') // vote_total 60 -> [50, 300)
  assert.deepEqual(alternative.alternatives, [])

  // indexByOsis resolves both verse addresses straight to this place (and only this place).
  const index = indexByOsis([place])
  assert.deepEqual([...index.keys()].sort(), ['bible:osis:GEN.12.6', 'bible:osis:JOS.17.7'])
  assert.deepEqual(index.get('bible:osis:GEN.12.6'), [place])
  assert.deepEqual(index.get('bible:osis:JOS.17.7'), [place])
})

test('OpenBible keeps translation forms and its exact TIPNR graph-to-place identity', () => {
  const record = {
    id: 'a88331e',
    friendly_id: 'Moseroth',
    translation_name_counts: { Mosera: 1, Moserah: 11, Moseroth: 18 },
    linked_data: {
      s3b25cf: { ids: ['Moserah@Deu.10.6', 'Moseroth@Num.33.30'] },
      external: { ids: ['decoy@example.org', 'Counterfeit@Gen.1.1'] },
    },
    verses: [{ osis: 'Deut.10.6', readable: 'Deut 10:6' }],
    identifications: [{ id: 'm1', score: { vote_total: 400 }, resolutions: [{ lonlat: '34.5,30.7', lonlat_type: 'point' }] }],
  }
  const bytes = `${JSON.stringify(record)}\n`
  const [place] = parseOpenBibleAncient(bytes)
  assert.deepEqual(place.nameForms, ['Moseroth', 'Mosera', 'Moserah'])
  assert.deepEqual(place.entityIds, [
    'bible:tipnr:Moserah@Deu.10.6',
    'bible:tipnr:Moseroth@Num.33.30',
  ])
  assert.equal(place.entityIds.includes('bible:tipnr:Counterfeit@Gen.1.1'), false)
  assert.deepEqual(indexByEntityId([place]).get('bible:tipnr:Moserah@Deu.10.6'), [place])
  assert.deepEqual(parseOpenBibleNameAuthority(bytes).get('bible:tipnr:Moserah@Deu.10.6'), ['Moseroth', 'Mosera', 'Moserah'])
})

test('parseOpenBibleAncient never reads the `extra` field, so a padded-out extra payload cannot double-count references or alternatives', () => {
  const record = {
    id: 'a2222aa',
    friendly_id: 'Realplace',
    verses: [{ osis: 'Ruth.1.1', readable: 'Ruth 1:1' }],
    identifications: [
      { id: 'm1', score: { vote_total: 100 }, resolutions: [{ lonlat: '36.0,31.5', lonlat_type: 'point', best_path_score: 1 }] },
    ],
    // A decoy `extra` payload claiming far more verses and identifications than the real
    // top-level fields declare. If this module ever merged `extra` in, both assertions below
    // would fail (corpusRefs.length would be 4+ and alternatives.length would be 3+).
    extra: JSON.stringify({
      osises: ['Ruth.1.1', 'Ruth.1.2', 'Ruth.1.3', 'Ruth.1.4'],
      identifications: ['decoy-1', 'decoy-2', 'decoy-3'],
    }),
  }

  const [place] = parseOpenBibleAncient(`${JSON.stringify(record)}\n`)

  assert.equal(place.corpusRefs.length, 1)
  assert.equal(place.corpusRefs[0].start, 'bible:osis:RUT.1.1')
  assert.equal(place.alternatives.length, 0)
})

test('parseOpenBibleAncient drops a record with no OSIS-mappable verse rather than fabricating a placeless Place', () => {
  const noVerses = { id: 'a3333aa', friendly_id: 'Noverse', verses: [], identifications: [] }
  const unmappableBook = { id: 'a4444aa', friendly_id: 'Unmappable', verses: [{ osis: 'Zzz.1.1', readable: 'Zzz 1:1' }], identifications: [] }

  const places = parseOpenBibleAncient([JSON.stringify(noVerses), JSON.stringify(unmappableBook)].join('\n'))

  assert.equal(places.length, 0)
})

test('parseOpenBibleAncient produces a literary place (geometry: null) when every identification is a not_a_place marker, and never invents a fallback location', () => {
  const record = {
    id: 'a5555aa',
    friendly_id: 'Notaplace',
    verses: [{ osis: 'Exod.1.1', readable: 'Exod 1:1' }],
    identifications: [
      { id: 'm9', score: { vote_total: 10 }, resolutions: [{ special: 'not_a_place', type: 'special' }] },
    ],
  }

  const [place] = parseOpenBibleAncient(`${JSON.stringify(record)}\n`)

  assert.equal(place.corpusRefs.length, 1)
  assert.equal(place.geometry, null)
  assert.equal(place.alternatives.length, 0)
})

test('parseSources resolves display_name/type/year/url into Provenance records', () => {
  const sources = parseSources([
    JSON.stringify({ id: 's1', display_name: 'Example Atlas', type: 'book', year: 1955, contributors: ['A. Author'] }),
    JSON.stringify({ id: 's2', display_name: 'Example Site', type: 'website', url: 'https://example.invalid/' }),
  ].join('\n'))

  assert.equal(sources.size, 2)
  assert.deepEqual(sources.get('s1'), { id: 's1', label: 'Example Atlas', kind: 'book', date: '1955', url: undefined })
  assert.deepEqual(sources.get('s2'), { id: 's2', label: 'Example Site', kind: 'website', date: undefined, url: 'https://example.invalid/' })
})

test('parseGeometryFile maps a Feature LineString to a path Geometry, a Feature Polygon to a region Geometry, and a multi-Point FeatureCollection to an alternative Geometry wrapping every candidate point', () => {
  const lineFeature = {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[35.1, 31.1], [35.2, 31.2], [35.3, 31.3]] },
    properties: { land_or_water: 'water' },
  }
  const pathGeometry = parseGeometryFile(JSON.stringify(lineFeature))
  assert.equal(pathGeometry.kind, 'path')
  assert.deepEqual(pathGeometry.coordinates, [[35.1, 31.1], [35.2, 31.2], [35.3, 31.3]])
  assert.equal(pathGeometry.crs, 'wgs84')

  const polygonFeature = {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[35, 31], [35.1, 31], [35.1, 31.1], [35, 31]]] },
  }
  const regionGeometry = parseGeometryFile(JSON.stringify(polygonFeature))
  assert.equal(regionGeometry.kind, 'region')
  assert.equal(regionGeometry.coordinates.length, 1)
  assert.equal(regionGeometry.coordinates[0].length, 4)

  const collection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [35.0, 31.0] }, properties: { id: 'm1.point' } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [35.5, 31.5] }, properties: { id: 'm2.point' } },
    ],
  }
  const alternativeGeometry = parseGeometryFile(JSON.stringify(collection))
  assert.equal(alternativeGeometry.kind, 'alternative')
  assert.equal(alternativeGeometry.alternatives.length, 2)
  assert.deepEqual(alternativeGeometry.alternatives.map((geometry) => geometry.coordinates), [[35.0, 31.0], [35.5, 31.5]])
})

// ---------------------------------------------------------------------------
// Authentic-gated test: the real installed open-bible-<rev>.tar.gz, read straight off disk (not
// through ResourceStore, since this module is pure and only needs the version directory's bytes --
// mirrors tests/atlas-odyssey-annotations.test.mjs's and tests/atlas-natural-earth.test.mjs's
// convention).
// ---------------------------------------------------------------------------

test('the installed OpenBible ancient-place archive parses to atlas Places keyed to valid bible:osis addresses, with real in-range geometry and a plausible Jerusalem location', {
  skip: !authenticRoot,
}, async () => {
  const versionDirectory = await findBibleEvidenceVersionDirectory()
  const files = await readdir(versionDirectory)
  const archiveName = files.find((name) => name.startsWith('open-bible-') && name.endsWith('.tar.gz'))
  assert.ok(archiveName, 'expected an open-bible-*.tar.gz asset in the installed bible-evidence version directory')
  const archivePath = join(versionDirectory, archiveName)

  const entries = await listTarGzipEntries(archivePath)
  const ancientEntry = entries.find((entry) => stripArchiveRoot(entry.name) === 'data/ancient.jsonl')
  const sourceEntry = entries.find((entry) => stripArchiveRoot(entry.name) === 'data/source.jsonl')
  assert.ok(ancientEntry, 'expected data/ancient.jsonl in the installed archive')
  assert.ok(sourceEntry, 'expected data/source.jsonl in the installed archive')

  const collected = await readTarGzipEntries(archivePath, [ancientEntry.name, sourceEntry.name])
  const ancientBytes = collected.get(ancientEntry.name)
  const sources = parseSources(collected.get(sourceEntry.name))
  const rawRecordCount = ancientBytes.toString('utf8').split(/\r?\n/).filter((line) => line.trim().length > 0).length

  const places = parseOpenBibleAncient(ancientBytes, { sources })
  const index = indexByOsis(places)
  const entityIndex = indexByEntityId(places)

  let geometryAssertions = 0
  let literaryPlaces = 0
  let placesWithAlternatives = 0
  for (const place of places) {
    assert.ok(place.corpusRefs.length >= 1, `place ${place.id} should have at least one OSIS ref`)
    for (const reference of place.corpusRefs) {
      assert.match(reference.start, OSIS_ADDRESS_PATTERN, `${reference.start} should be a syntactically valid bible:osis address`)
      assert.equal(reference.start, reference.end)
      assert.equal(reference.corpusId, 'bible')
    }
    if (place.alternatives.length > 0) placesWithAlternatives += 1

    if (!place.geometry) {
      literaryPlaces += 1
    } else {
      assertGeometryIsFiniteAndInRange(place.geometry)
      geometryAssertions += 1
    }
    for (const alternative of place.alternatives) {
      if (alternative.geometry) {
        assertGeometryIsFiniteAndInRange(alternative.geometry)
        geometryAssertions += 1
      }
    }
  }

  // Exact pinned-revision counts (open-bible-7eb18a5.tar.gz, immutableRevision
  // 7eb18a5ee62f27b9b93bd6689ea272d76dd23b8f in server/resource-catalog.mjs): 1,342 raw
  // ancient.jsonl records, of which 57 carry zero Bible verse attestation (verses: []) and are
  // excluded, leaving 1,285 atlas Places -- every one with >=1 valid OSIS ref, by construction.
  console.log('OpenBible ancient.jsonl raw records:', rawRecordCount)
  console.log('OpenBible atlas Places (>=1 Bible verse attestation):', places.length)
  console.log('OpenBible geometry assertions checked (primary + alternative candidates):', geometryAssertions)
  console.log('OpenBible literary Places (geometry: null):', literaryPlaces)
  console.log('OpenBible Places carrying alternative identifications:', placesWithAlternatives)
  console.log('OpenBible distinct bible:osis addresses indexed:', index.size)

  assert.equal(rawRecordCount, 1342)
  assert.equal(places.length, 1285)
  assert.equal(literaryPlaces, 7)
  assert.equal(placesWithAlternatives, 703)
  assert.ok(geometryAssertions > 0, 'expected at least one place with real geometry')
  assert.equal(index.size, 5616)

  const jerusalem = places.find((place) => place.label === 'Jerusalem')
  assert.ok(jerusalem, 'expected a place named Jerusalem in the installed data')
  assert.ok(jerusalem.corpusRefs.length > 0)
  assert.ok(jerusalem.geometry, 'expected Jerusalem to resolve to a real geometry')
  const [lon, lat] = jerusalem.geometry.coordinates
  console.log('Jerusalem resolved lon/lat:', [lon, lat])
  assert.ok(lon > 34.5 && lon < 36, `Jerusalem longitude ${lon} should be roughly in the Levant`)
  assert.ok(lat > 31 && lat < 32.5, `Jerusalem latitude ${lat} should be roughly in the Levant`)
  assert.ok(index.get(jerusalem.corpusRefs[0].start).includes(jerusalem))

  assert.deepEqual(
    placesForTipnrEntity(entityIndex, 'bible:tipnr:Jerusalem@Gen.14.18-Rev').map((place) => place.id),
    ['openbible:a15257a'],
    'the current TIPNR Jerusalem identity should resolve only OpenBible\'s primary Jerusalem record',
  )
  assert.deepEqual(
    placesForTipnrEntity(entityIndex, 'bible:tipnr:Nebo_Mount@Num.27.12-Jer').map((place) => place.id),
    ['openbible:aefaa2d'],
    'the current Mount Nebo identity should not return OpenBible\'s linked Abarim synonym',
  )
})

function assertGeometryIsFiniteAndInRange(geometry) {
  assert.equal(geometry.crs, 'wgs84')
  const points = flattenCoordinatePairs(geometry.coordinates)
  assert.ok(points.length > 0, 'expected at least one coordinate pair')
  for (const [lon, lat] of points) {
    assert.ok(Number.isFinite(lon) && lon >= -180 && lon <= 180, `longitude ${lon} out of range`)
    assert.ok(Number.isFinite(lat) && lat >= -90 && lat <= 90, `latitude ${lat} out of range`)
  }
  if (geometry.alternatives) for (const alternative of geometry.alternatives) assertGeometryIsFiniteAndInRange(alternative)
}

function flattenCoordinatePairs(node) {
  if (Array.isArray(node) && typeof node[0] === 'number') return [node]
  if (Array.isArray(node)) return node.flatMap(flattenCoordinatePairs)
  return []
}

async function findBibleEvidenceVersionDirectory() {
  const versionsDirectory = join(authenticRoot, 'versions')
  const entries = await readdir(versionsDirectory)
  const match = entries.find((entry) => entry.startsWith('bible-evidence-'))
  if (!match) throw new Error(`No bible-evidence version directory found under ${versionsDirectory}`)
  return join(versionsDirectory, match)
}
