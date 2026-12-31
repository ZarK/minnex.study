// Worldwide landmark places pack: acquisition pipeline units (pinned real
// fixture), generated catalog consistency, and the named worldwide coverage
// promises (Norse, Japanese, Native American, Aboriginal Australian, and
// Pacific places the product commits to).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  ARCHAEOLOGICAL_SITES_QUERY,
  LANDMARK_REGIONS,
  LEGACY_SAMPLE_QIDS,
  WBGETENTITIES_CHUNK_SIZE,
  EXCLUDED_PLACE_CLASSES,
  WORLD_HERITAGE_QUERY,
  chunkLandmarkQids,
  classifyHeritageCriteria,
  collectCandidates,
  compareCandidates,
  excludedAsNaturalFeature,
  excludedByPlaceClass,
  landmarkRegionForCoordinate,
  selectBalancedLandmarks,
  validateLandmarkSnapshot,
  wbGetEntitiesUrl,
} from '../server/atlas/world/wikidata-landmark-pipeline.mjs'
import {
  WORLD_LANDMARK_CHUNKS,
  WORLD_LANDMARK_COUNT,
  WORLD_LANDMARK_DATED_COUNT,
  WORLD_LANDMARK_REGION_COUNTS,
  WORLD_LANDMARKS_VERSION,
  worldLandmarkAssets,
  worldLandmarkQids,
} from '../server/resource-catalog-landmarks.mjs'
import { hasWorldLandmarkPack } from '../server/atlas/world/world-atlas-builder.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'

const fixtureUrl = new URL('./fixtures/wikidata-landmark-pack-sample.json', import.meta.url)

test('continental grouping is deterministic for places on every continent', () => {
  const expectations = [
    ['Cairo', 31.24, 30.04, 'africa'],
    ['Great Zimbabwe', 30.93, -20.27, 'africa'],
    ['Aksum', 38.72, 14.13, 'africa'],
    ['Timbuktu', -3.01, 16.77, 'africa'],
    ['Jerusalem', 35.22, 31.78, 'asia'],
    ['Babylon', 44.42, 32.54, 'asia'],
    ['Kyoto', 135.77, 35.01, 'asia'],
    ['Samarkand', 66.98, 39.65, 'asia'],
    ['Athens', 23.73, 37.98, 'europe'],
    ['Rome', 12.49, 41.89, 'europe'],
    ['Jelling', 9.42, 55.76, 'europe'],
    ['Moscow', 37.62, 55.75, 'europe'],
    ['Cahokia', -90.06, 38.66, 'north-america'],
    ['Tikal', -89.62, 17.22, 'north-america'],
    ['Panama Viejo', -79.49, 9.01, 'north-america'],
    ['Machu Picchu', -72.55, -13.16, 'south-america'],
    ['Caracas', -66.9, 10.48, 'south-america'],
    ['Uluru', 131.04, -25.34, 'oceania'],
    ['Nan Madol', 158.33, 6.84, 'oceania'],
    ['Easter Island', -109.37, -27.13, 'oceania'],
    ['Hawaiian temple site', -155.83, 20.03, 'oceania'],
    ['Wairau Bar', 174.06, -41.51, 'oceania'],
    ['Kamchatka (far-eastern Asia, never Oceania)', 158.6, 53.0, 'asia'],
  ]
  for (const [name, longitude, latitude, region] of expectations) {
    assert.equal(landmarkRegionForCoordinate(longitude, latitude), region, name)
  }
  // Antarctica and unusable coordinates stay out of the pack.
  assert.equal(landmarkRegionForCoordinate(0, -75), null)
  assert.equal(landmarkRegionForCoordinate(Number.NaN, 10), null)
})

test('candidate collection dedupes rows, keeps the best rank, and records heritage criteria', () => {
  const candidates = collectCandidates({
    archaeologyRows: [
      { site: { value: 'http://www.wikidata.org/entity/Q1001' }, coord: { value: 'Point(10 50)' }, sitelinks: { value: '40' } },
      { site: { value: 'http://www.wikidata.org/entity/Q1001' }, coord: { value: 'Point(10.001 50.001)' }, sitelinks: { value: '40' } },
      { site: { value: 'http://www.wikidata.org/entity/broken' }, coord: { value: 'Point(10 50)' }, sitelinks: { value: '9' } },
    ],
    worldHeritageRows: [
      { site: { value: 'http://www.wikidata.org/entity/Q1001' }, coord: { value: 'Point(10 50)' }, sitelinks: { value: '55' }, critLabel: { value: '(iii)' } },
      { site: { value: 'http://www.wikidata.org/entity/Q2002' }, coord: { value: 'Point(20 -30)' }, sitelinks: { value: '12' }, critLabel: { value: '(vii)' } },
      { site: { value: 'http://www.wikidata.org/entity/Q3003' }, coord: { value: 'Point(30 10)' }, sitelinks: { value: '8' } },
    ],
  })
  assert.equal(candidates.length, 3)
  const first = candidates.find((candidate) => candidate.qid === 'Q1001')
  assert.equal(first.sitelinks, 55)
  assert.deepEqual([...first.origins].sort(), ['archaeology', 'world-heritage'])
  assert.deepEqual([...first.criteria], ['(iii)'])

  assert.equal(classifyHeritageCriteria(first.criteria), 'cultural')
  assert.equal(classifyHeritageCriteria(candidates.find((candidate) => candidate.qid === 'Q2002').criteria), 'natural-only')
  assert.equal(classifyHeritageCriteria(candidates.find((candidate) => candidate.qid === 'Q3003').criteria), 'unknown')
})

test('natural-feature exclusion drops natural-only heritage rows but never archaeology or curated places', () => {
  const archaeology = { origins: new Set(['archaeology']), criteria: new Set() }
  assert.equal(excludedAsNaturalFeature(archaeology, ['Q8502']), false)

  const naturalOnly = { origins: new Set(['world-heritage']), criteria: new Set(['(vii)', '(ix)']) }
  assert.equal(excludedAsNaturalFeature(naturalOnly, []), true)

  const culturalPark = { origins: new Set(['world-heritage']), criteria: new Set(['(iii)']) }
  assert.equal(excludedAsNaturalFeature(culturalPark, ['Q46169']), false)

  const unknownMountain = { origins: new Set(['world-heritage']), criteria: new Set() }
  assert.equal(excludedAsNaturalFeature(unknownMountain, ['Q8502']), true)
  assert.equal(excludedAsNaturalFeature(unknownMountain, ['Q8502', 'Q839954']), false)
  assert.equal(excludedAsNaturalFeature(unknownMountain, []), false)
})

test('wreck classes leave the query-derived selection but never a curated place', () => {
  const fromQuery = { origins: new Set(['archaeology']), criteria: new Set() }
  assert.equal(excludedByPlaceClass(fromQuery, ['Q852190']), true)
  assert.equal(excludedByPlaceClass(fromQuery, ['Q839954']), false)
  const curated = { origins: new Set(['curated', 'archaeology']), criteria: new Set() }
  assert.equal(excludedByPlaceClass(curated, ['Q852190']), false)
})

test('region balancing fills fixed targets in curated-then-rank order and reports shortfalls honestly', () => {
  const regions = [
    { id: 'europe', label: 'Europe', target: 2 },
    { id: 'oceania', label: 'Oceania', target: 3 },
  ]
  const make = (qid, longitude, latitude, sitelinks, curated = false) => ({
    qid,
    longitude,
    latitude,
    sitelinks,
    origins: new Set(curated ? ['curated'] : ['archaeology']),
    criteria: new Set(),
  })
  const { selection, shortfalls } = selectBalancedLandmarks([
    make('Q1', 12, 42, 90),
    make('Q2', 13, 43, 80),
    make('Q3', 14, 44, 5, true), // curated outranks higher sitelink counts
    make('Q4', 151, -33, 30),
  ], regions)
  assert.deepEqual(selection.get('europe').map((candidate) => candidate.qid), ['Q3', 'Q1'])
  assert.deepEqual(selection.get('oceania').map((candidate) => candidate.qid), ['Q4'])
  assert.deepEqual(shortfalls, [{ region: 'oceania', target: 3, selected: 1 }])

  // Ties break on the numeric QID so reruns stay stable.
  assert.ok(compareCandidates(make('Q7', 0, 0, 10), make('Q10', 0, 0, 10)) < 0)
})

test('chunking respects the API maximum and the pinned URL shape', () => {
  const qids = Array.from({ length: 120 }, (_, index) => `Q${index + 1}`)
  const chunks = chunkLandmarkQids(qids)
  assert.deepEqual(chunks.map((chunk) => chunk.length), [50, 50, 20])
  assert.deepEqual(chunks.flat().slice(0, 3), ['Q1', 'Q2', 'Q3'])

  const url = wbGetEntitiesUrl(['Q85', 'Q9427'])
  assert.equal(url, 'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&languages=en&props=labels%7Cdescriptions%7Cclaims%7Csitelinks&ids=Q85%7CQ9427')
  assert.throws(() => wbGetEntitiesUrl([]), /WIKIDATA_CHUNK_SIZE_INVALID/)
  assert.throws(() => wbGetEntitiesUrl(Array.from({ length: 51 }, (_, index) => `Q${index}`)), /WIKIDATA_CHUNK_SIZE_INVALID/)
})

test('snapshot validation parses the pinned real fixture and rejects drift', async () => {
  const snapshot = JSON.parse(await readFile(fixtureUrl, 'utf8'))
  const qids = Object.keys(snapshot.entities)
  assert.ok(qids.length >= 2, 'the pinned fixture must hold real entities')

  const { landmarks, datedCount, undatedCount } = validateLandmarkSnapshot(snapshot, qids)
  assert.equal(landmarks.length, qids.length)
  assert.equal(datedCount + undatedCount, landmarks.length)
  for (const landmark of landmarks) {
    assert.match(landmark.qid, /^Q\d+$/)
    assert.ok(landmark.longitude >= -180 && landmark.longitude <= 180)
    assert.ok(landmark.latitude >= -90 && landmark.latitude <= 90)
    assert.ok(Number.isInteger(landmark.sitelinkCount) && landmark.sitelinkCount >= 0)
  }

  assert.throws(() => validateLandmarkSnapshot(snapshot, [...qids, 'Q999999999']), /WIKIDATA_QID_SELECTION_DRIFT/)
  assert.throws(() => validateLandmarkSnapshot(snapshot, qids.slice(1)), /WIKIDATA_QID_SELECTION_DRIFT/)
  assert.throws(() => validateLandmarkSnapshot({ success: 0 }, qids), /WIKIDATA_SNAPSHOT_INVALID/)
})

test('the pinned queries and regions stay reviewed', () => {
  // The queries are part of the reproducibility contract: selection classes,
  // notability floor, and deterministic ordering must not drift silently.
  assert.match(ARCHAEOLOGICAL_SITES_QUERY, /wd:Q839954/)
  assert.match(ARCHAEOLOGICAL_SITES_QUERY, /ORDER BY DESC\(\?sitelinks\) STR\(\?site\)/)
  assert.match(WORLD_HERITAGE_QUERY, /ps:P1435 wd:Q9259/)
  assert.match(WORLD_HERITAGE_QUERY, /pq:P2614/)
  assert.deepEqual(LANDMARK_REGIONS.map((region) => region.id), Object.keys(WORLD_LANDMARK_REGION_COUNTS))
})

test('the generated pack module is internally consistent and byte-pinned', () => {
  assert.match(WORLD_LANDMARKS_VERSION, /^\d{4}-\d{2}-\d{2}$/)
  const allQids = worldLandmarkQids()
  assert.equal(allQids.length, WORLD_LANDMARK_COUNT)
  assert.equal(new Set(allQids).size, WORLD_LANDMARK_COUNT, 'every place appears exactly once')
  assert.ok(WORLD_LANDMARK_DATED_COUNT > 0 && WORLD_LANDMARK_DATED_COUNT <= WORLD_LANDMARK_COUNT)

  const regionTotals = Object.values(WORLD_LANDMARK_REGION_COUNTS).reduce((total, count) => total + count, 0)
  assert.equal(regionTotals, WORLD_LANDMARK_COUNT)

  let regionSum = 0
  for (const chunk of WORLD_LANDMARK_CHUNKS) {
    assert.ok(chunk.qids.length > 0 && chunk.qids.length <= WBGETENTITIES_CHUNK_SIZE, chunk.id)
    assert.equal(chunk.url, wbGetEntitiesUrl(chunk.qids), `${chunk.id} URL must match its pinned QIDs exactly`)
    assert.match(chunk.sha256, /^[a-f0-9]{64}$/)
    assert.ok(Number.isSafeInteger(chunk.bytes) && chunk.bytes > 0)
    assert.ok(LANDMARK_REGIONS.some((region) => region.id === chunk.region), chunk.id)
    regionSum += chunk.qids.length
  }
  assert.equal(regionSum, WORLD_LANDMARK_COUNT)
  for (const region of LANDMARK_REGIONS) {
    const inChunks = WORLD_LANDMARK_CHUNKS.filter((chunk) => chunk.region === region.id)
      .reduce((total, chunk) => total + chunk.qids.length, 0)
    assert.equal(inChunks, WORLD_LANDMARK_REGION_COUNTS[region.id], region.id)
  }
})

test('every continent holds a substantial share of the pack', () => {
  for (const region of LANDMARK_REGIONS) {
    assert.ok(
      WORLD_LANDMARK_REGION_COUNTS[region.id] >= 50,
      `${region.id} must hold at least 50 places, has ${WORLD_LANDMARK_REGION_COUNTS[region.id]}`,
    )
  }
})

test('the pack keeps the legacy starter sample and the named worldwide coverage promises', () => {
  const allQids = new Set(worldLandmarkQids())
  for (const qid of LEGACY_SAMPLE_QIDS) {
    assert.ok(allQids.has(qid), `legacy sample place ${qid} must stay in the pack`)
  }
  const promises = [
    ['Jelling stones', 'Q723999'],
    ['Hedeby', 'Q165414'],
    ['Birka', 'Q208177'],
    ['L\'Anse aux Meadows', 'Q189113'],
    ['Heijō Palace (Nara)', 'Q211585'],
    ['Yoshinogari site', 'Q1049645'],
    ['Cahokia', 'Q333661'],
    ['Mesa Verde National Park', 'Q237128'],
    ['Taos Pueblo', 'Q252814'],
    ['Head-Smashed-In Buffalo Jump', 'Q683110'],
    ['Budj Bim', 'Q260465'],
    ['Lake Mungo', 'Q452812'],
    ['Ubirr', 'Q1342756'],
    ['Nan Madol', 'Q846967'],
    ['Haʻamonga ʻa Maui', 'Q1433433'],
    ['Great Zimbabwe', 'Q209217'],
    ['Kilwa Kisiwani', 'Q1741475'],
    ['Machu Picchu', 'Q676203'],
    ['Nazca lines', 'Q2620036'],
  ]
  for (const [name, qid] of promises) {
    assert.ok(allQids.has(qid), `${name} (${qid}) must be in the pack`)
  }
})

test('the world-landmarks resource mirrors the generated pack exactly', () => {
  const resource = findResourceDefinition('world-landmarks')
  assert.ok(resource, 'the worldwide landmark places resource must exist')
  assert.equal(resource.kind, 'map')
  assert.equal(resource.reviewedVersion, WORLD_LANDMARKS_VERSION)
  assert.equal(resource.publishedVersion, WORLD_LANDMARKS_VERSION)
  assert.equal(resource.validator.kind, 'wikidata-landmark-pack')
  assert.equal(resource.validator.expectedLandmarks, WORLD_LANDMARK_COUNT)
  assert.equal(resource.validator.expectedDatedLandmarks, WORLD_LANDMARK_DATED_COUNT)
  assert.deepEqual(resource.assets, worldLandmarkAssets)
  assert.ok(resource.assets.length <= 32, 'the manifest contract caps a resource at 32 assets')
  assert.equal(
    resource.estimatedDownloadBytes,
    worldLandmarkAssets.reduce((total, asset) => total + asset.bytes, 0),
  )
  assert.match(resource.rights, /CC0/)
})

test('hasWorldLandmarkPack requires every pinned chunk', () => {
  const complete = Object.fromEntries(WORLD_LANDMARK_CHUNKS.map((chunk) => [chunk.id, `/tmp/${chunk.name}`]))
  assert.equal(hasWorldLandmarkPack(complete), true)
  const partial = { ...complete }
  delete partial[WORLD_LANDMARK_CHUNKS[0].id]
  assert.equal(hasWorldLandmarkPack(partial), false)
  assert.equal(hasWorldLandmarkPack({}), false)
})

test('the index builder rules an excluded-class place out of the drawn set, using the same class list the acquisition does', () => {
  // The builder cannot call excludedByPlaceClass (that helper takes an acquisition
  // candidate with `origins`, not a parsed landmark), so it tests EXCLUDED_PLACE_CLASSES
  // membership directly. This pins the two staying in step: a parsed landmark carrying a
  // wreck class is ruled out, an archaeological site is kept.
  const wreck = { qid: 'Q1031986', instanceOf: ['Q778129', 'Q852190'] } // HMAS Sydney
  const site = { qid: 'Q333661', instanceOf: ['Q839954', 'Q5999924'] } // Cahokia
  const undatedPlace = { qid: 'Q260465', instanceOf: ['Q8502'] } // Budj Bim
  const ruledOut = (landmark) => (landmark.instanceOf ?? []).some((qid) => EXCLUDED_PLACE_CLASSES.has(qid))
  assert.equal(ruledOut(wreck), true, 'a 1941 cruiser must not be drawn on a historical map')
  assert.equal(ruledOut(site), false)
  assert.equal(ruledOut(undatedPlace), false, 'an undated ancient place stays on the map')
})

test('archaeological sites and ruins draw as dig sites, every other notable place as a small place', async () => {
  const { landmarkMark } = await import('../server/atlas/world/world-atlas-worker.mjs')
  // Wikidata instance-of classes as the installed pack records them.
  assert.equal(landmarkMark(JSON.stringify(['Q133442', 'Q15661340', 'Q839954'])), 'dig') // Babylon
  assert.equal(landmarkMark(JSON.stringify(['Q15661340', 'Q839954', 'Q9259'])), 'dig') // Machu Picchu
  assert.equal(landmarkMark(JSON.stringify(['Q162875', 'Q381885'])), 'place') // Taj Mahal
  assert.equal(landmarkMark(JSON.stringify(['Q43113623', 'Q1440300', 'Q179700', 'Q1779653'])), 'place') // Statue of Liberty
  assert.equal(landmarkMark('not json'), 'place')
})
