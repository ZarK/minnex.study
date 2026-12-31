// The realm checks (server/atlas/world/realm-reconciliation.mjs) on authentic records: Cliopatria's
// own names, ids and Wikipedia articles, the pinned Wikidata facts in
// reviewed-sources/realms/, and what the pinned OpenHistoricalMap snapshot draws at each place and
// year (its boundaries are stated here by name, id and years rather than drawn).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { ohmInternalYear } from '../server/atlas/world/ohm-boundaries.mjs'
import { alignRoundedSnapshotYears, idFitsRecord, normalizeRealmName, reconcileRealms, wikidataInternalYear } from '../server/atlas/world/realm-reconciliation.mjs'

const facts = JSON.parse(await readFile(new URL('../reviewed-sources/realms/wikidata-realms-2026-12-31.json', import.meta.url), 'utf8'))
const { entities, articles } = facts

// What OpenHistoricalMap draws at the records' places, by year (from the pinned snapshot).
const OHM = {
  denmark1814: { wikidataId: 'Q878461', name: 'Danmark', nameEn: 'Denmark', from: 1814, to: 1864 },
  unitedKingdom: { wikidataId: 'Q174193', name: 'United Kingdom of Great Britain and Ireland', nameEn: null, from: 1801, to: 1922 },
  holyRomanEmpire: { wikidataId: 'Q12548', name: 'Heiliges Römisches Reich', nameEn: 'Holy Roman Empire', from: 962, to: 1806 },
  ottomanEmpire: { wikidataId: 'Q12560', name: 'Osmanlı İmparatorluğu', nameEn: 'Ottoman Empire', from: 1299, to: 1922 },
  denmarkNorway: { wikidataId: 'Q62651', name: 'Danmark-Norge', nameEn: 'Denmark–Norway', from: 1537, to: 1814 },
}
const HERE = [[10, 56], [10.5, 56.2], [9.5, 55.5]]

// An OpenHistoricalMap lookup that shows `boundary` at every point in its years, with the given
// share of its own sample points inside the records (1 = it lies wholly within them).
function ohmShowing(boundary, insideShare = 1) {
  return (_longitude, _latitude, year) => (year >= boundary.from && year <= boundary.to
    ? [{ ...boundary, areaDegrees: 10, points: () => Array.from({ length: 10 }, (_, index) => (index < insideShare * 10 ? [10, 56] : [-40, 70])) }]
    : [])
}
const square = [[[[8, 54], [13, 54], [13, 58], [8, 58], [8, 54]]]]
const record = (fields) => ({ type: 'POLITY', points: HERE, polygons: square, areaDegrees: 20, ...fields })

test('years from OpenHistoricalMap and Wikidata are read as written: -509 is 509 BCE', () => {
  assert.equal(ohmInternalYear('-0509'), -508)
  assert.equal(ohmInternalYear('1814-01-14'), 1814)
  assert.equal(ohmInternalYear('1814-01'), 1814)
  assert.equal(ohmInternalYear('around 1814'), null)
  assert.equal(wikidataInternalYear('-0509-00-00T00:00:00Z'), -508)
  assert.equal(wikidataInternalYear('+1814-01-01T00:00:00Z'), 1814)
  assert.equal(normalizeRealmName('Denmark–Norway'), normalizeRealmName('Danmark_Norway'.replace('Danmark', 'Denmark')))
})

test('an id the source gives a realm is used only when Wikidata says it is that realm', () => {
  // Cliopatria's Old Kingdom of Norway carries Q202266, which is Margaret I of Denmark.
  assert.equal(entities.Q202266.isHuman, true)
  assert.equal(idFitsRecord(entities.Q202266, { name: 'Old Kingdom of Norway', wikipediaSlug: 'Norway' }), false)
  // Its ancient Roman Republic carries the id of the Roman Republic of 1798–99: the articles differ.
  assert.equal(idFitsRecord(entities.Q175881, { name: 'Roman Republic', wikipediaSlug: 'Roman Republic' }), false)
  assert.equal(idFitsRecord(entities.Q175881, { name: 'Revolutionary Roman Republic', wikipediaSlug: 'Roman Republic (1798-1799)' }), true)
  // Its Kingdom of Great Britain carries Q23666, the island.
  assert.equal(idFitsRecord(entities.Q23666, { name: 'Kingdom of Great Britain', wikipediaSlug: 'Great Britain' }), false)
  assert.equal(idFitsRecord(entities.Q34, { name: 'Kingdom of Sweden', wikipediaSlug: 'Sweden' }), true)
})

test('a rejected id is replaced from the record’s own article, or the one Wikidata realm of its name', () => {
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: null,
    records: [
      record({ id: 1, name: 'Old Kingdom of Norway', wikidataId: 'Q202266', wikipediaSlug: 'Norway', from: 1272, to: 1313 }),
      record({ id: 2, name: 'Roman Republic', wikidataId: 'Q175881', wikipediaSlug: 'Roman Republic', from: -110, to: -92 }),
      record({ id: 3, name: 'Kingdom of Great Britain', wikidataId: 'Q23666', wikipediaSlug: 'Great Britain', from: 1750, to: 1760 }),
    ],
  })
  assert.deepEqual([results.get(1).wikidataId, results.get(1).idBasis, results.get(1).caveats], ['Q20', 'wikidata-article', ['source-id-is-a-person']])
  assert.deepEqual([results.get(2).wikidataId, results.get(2).idBasis], ['Q17167', 'wikidata-article'])
  assert.deepEqual([results.get(3).wikidataId, results.get(3).idBasis, results.get(3).displayName], ['Q161885', 'wikidata-name', 'Kingdom of Great Britain'])
})

test('a record drawn after its realm ended takes the name of the realm OpenHistoricalMap shows there', () => {
  // Cliopatria keeps "Denmark-Norway" on Denmark for 1815–1940; Wikidata ends it in 1814.
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: ohmShowing(OHM.denmark1814),
    records: [
      record({ id: 1, name: 'Denmark-Norway', wikidataId: 'Q62651', wikipediaSlug: 'Denmark-Norway', from: 1848, to: 1852 }),
    ],
  })
  assert.deepEqual([results.get(1).displayName, results.get(1).wikidataId, results.get(1).nameBasis], ['Denmark', 'Q878461', 'openhistoricalmap'])
  assert.ok(results.get(1).caveats.includes('outside-realm-lifetime-renamed'))
  assert.equal(results.get(1).identityKey, 'name:denmark')
  // Before its end the realm keeps its name, and OpenHistoricalMap agrees.
  const alive = reconcileRealms({ entities, articles, ohmAt: ohmShowing(OHM.denmarkNorway), records: [record({ id: 2, name: 'Denmark-Norway', wikidataId: 'Q62651', wikipediaSlug: 'Denmark-Norway', from: 1700, to: 1708 })] })
  assert.deepEqual([alive.get(2).displayName, alive.get(2).ohm], ['Denmark-Norway', 'agrees'])
  // The Kingdom of Great Britain of 1800–1819 is the United Kingdom from 1801.
  const britain = reconcileRealms({ entities, articles, ohmAt: ohmShowing(OHM.unitedKingdom), records: [record({ id: 3, name: 'Kingdom of Great Britain', wikidataId: 'Q23666', wikipediaSlug: 'Great Britain', from: 1800, to: 1819 })] })
  assert.equal(britain.get(3).displayName, 'United Kingdom of Great Britain and Ireland')
})

test('a living realm never takes its overlord’s name, and a realm before its beginning keeps its own', () => {
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: (longitude, latitude, year) => [...ohmShowing(OHM.holyRomanEmpire, 0.05)(longitude, latitude, year), ...ohmShowing(OHM.ottomanEmpire, 0.05)(longitude, latitude, year)],
    records: [
      record({ id: 1, name: 'Duchy of Bavaria', wikidataId: 'Q47261', wikipediaSlug: 'Duchy of Bavaria', from: 1702, to: 1705 }),
      // Wikidata's Montenegro (Q236) is today's state, from 2006.
      record({ id: 2, name: 'Montenegro', wikidataId: 'Q236', wikipediaSlug: 'Montenegro', from: 1853, to: 1912 }),
    ],
  })
  assert.equal(results.get(1).displayName, 'Duchy of Bavaria')
  assert.equal(results.get(2).displayName, 'Montenegro')
  assert.ok(results.get(2).caveats.includes('before-realm-lifetime'))
})

test('a small piece of an ended realm takes the name its other records took', () => {
  // The one-year 1940 fragment of Cliopatria's "Denmark-Norway" holds too little of Denmark to
  // pass the share test alone; its 1922–1935 record already became Denmark (Q35 in the snapshot).
  const shown = { wikidataId: 'Q35', name: 'Danmark', nameEn: 'Denmark', from: 1921, to: 1944 }
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: (longitude, latitude, year) => (year === 1940 ? ohmShowing(shown, 0)(longitude, latitude, year) : ohmShowing(shown, 1)(longitude, latitude, year)),
    records: [
      record({ id: 1, name: 'Denmark-Norway', wikidataId: 'Q62651', wikipediaSlug: 'Denmark-Norway', from: 1922, to: 1935 }),
      record({ id: 2, name: 'Denmark-Norway', wikidataId: 'Q62651', wikipediaSlug: 'Denmark-Norway', from: 1940, to: 1940, areaDegrees: 0.2 }),
    ],
  })
  assert.equal(results.get(2).displayName, 'Denmark')
  assert.equal(results.get(2).identityKey, results.get(1).identityKey)
})

test('a ruling family is shown as the realm it ruled, never as its overlord', () => {
  const unionShape = [[[[4, 54], [32, 54], [32, 71], [4, 71], [4, 54]]]]
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: ohmShowing(OHM.holyRomanEmpire, 0.05),
    records: [
      // Cliopatria draws the House of Oldenburg over Norway and Sweden in 1450–52, part of the
      // Kalmar Union, whose own record covers about the same lands.
      record({ id: 1, name: 'House of Oldenburg', wikidataId: 'Q155594', wikipediaSlug: 'House of Oldenburg', from: 1450, to: 1452, memberOf: '(Kalmar Union)', areaDegrees: 300 }),
      record({ id: 2, name: '(Kalmar Union)', wikidataId: 'Q62623', wikipediaSlug: 'Kalmar Union', from: 1450, to: 1452, areaDegrees: 380, polygons: unionShape }),
      record({ id: 3, name: 'Kalmar Union', wikidataId: 'Q62623', wikipediaSlug: 'Kalmar Union', from: 1450, to: 1452, areaDegrees: 380, polygons: unionShape }),
      // The Jagiellonians are part of nothing the source names; the overlord around them is not their realm.
      record({ id: 4, name: 'House of Jagiellon', wikidataId: 'Q194355', wikipediaSlug: 'Jagiellonian dynasty', from: 1450, to: 1452 }),
      // In 1453–58 the family's part is the smaller one, but the union is drawn as only itself
      // and the family, so the family's part is still the union.
      record({ id: 5, name: 'House of Oldenburg', wikidataId: 'Q155594', wikipediaSlug: 'House of Oldenburg', from: 1453, to: 1458, memberOf: '(Kalmar Union)', areaDegrees: 130 }),
      record({ id: 6, name: '(Kalmar Union)', wikidataId: 'Q62623', wikipediaSlug: 'Kalmar Union', from: 1453, to: 1458, areaDegrees: 380, polygons: unionShape }),
      record({ id: 7, name: 'Kalmar Union', wikidataId: 'Q62623', wikipediaSlug: 'Kalmar Union', from: 1453, to: 1458, memberOf: '(Kalmar Union)', areaDegrees: 250, polygons: unionShape }),
    ],
  })
  assert.deepEqual([results.get(5).displayName, results.get(5).wikidataId], ['Kalmar Union', 'Q62623'])
  assert.deepEqual([results.get(1).displayName, results.get(1).wikidataId, results.get(1).nameBasis], ['Kalmar Union', 'Q62623', 'part-of'])
  assert.equal(results.get(4).displayName, 'House of Jagiellon')
  assert.ok(results.get(4).caveats.includes('a-ruling-family'))
})

test('a ruling family’s record drawn over other lands than its neighbours is never renamed from them', () => {
  const stray = [[110, -5], [111, -6], [112, -4]]
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: ohmShowing(OHM.denmarkNorway),
    records: [
      record({ id: 1, name: 'House of Oldenburg', wikidataId: 'Q155594', wikipediaSlug: 'House of Oldenburg', from: 1590, to: 1599 }),
      // The middle record's shape strays far from the family's lands (as the source's Qajar
      // record of 1895–97 does), so what OpenHistoricalMap shows there says nothing about it.
      record({ id: 2, name: 'House of Oldenburg', wikidataId: 'Q155594', wikipediaSlug: 'House of Oldenburg', from: 1600, to: 1602, points: stray, polygons: [...square, [[[109, -7], [113, -7], [113, -3], [109, -3], [109, -7]]]] }),
      record({ id: 3, name: 'House of Oldenburg', wikidataId: 'Q155594', wikipediaSlug: 'House of Oldenburg', from: 1603, to: 1610 }),
    ],
  })
  assert.equal(results.get(1).displayName, 'Denmark–Norway')
  assert.equal(results.get(3).displayName, 'Denmark–Norway')
  assert.equal(results.get(2).displayName, 'House of Oldenburg')
  assert.ok(results.get(2).caveats.includes('a-ruling-family'))
})

test('all of one source realm’s unbroken years share one identity', () => {
  // Wikidata starts Norway about 900, so the Old Kingdom's first years would otherwise stand alone.
  const results = reconcileRealms({
    entities,
    articles,
    ohmAt: null,
    records: [
      record({ id: 1, name: 'Old Kingdom of Norway', wikidataId: 'Q202266', wikipediaSlug: 'Norway', from: 866, to: 869 }),
      record({ id: 2, name: 'Old Kingdom of Norway', wikidataId: 'Q202266', wikipediaSlug: 'Norway', from: 870, to: 874 }),
      record({ id: 3, name: 'Old Kingdom of Norway', wikidataId: 'Q202266', wikipediaSlug: 'Norway', from: 875, to: 1401 }),
    ],
  })
  assert.deepEqual([1, 2, 3].map((id) => results.get(id).identityKey), ['wikidata:Q20', 'wikidata:Q20', 'wikidata:Q20'])
  assert.equal(results.get(1).idBasis, 'same-realm')
})

test('generic ontology & cadence alignment upgrade ethnic/history links, suppress duplicate conquest overlays, and snap rounded grid boundaries', () => {
  const mesopotamia = [[[[42, 30], [48, 30], [48, 37], [42, 37], [42, 30]]]]
  const pts = [[44.4, 32.5], [43.2, 36.3], [45.6, 31.3]]
  const recs = [
    record({ id: 10, name: 'Sumerian City-States', wikidataId: 'Q2345840', wikipediaSlug: 'History_of_Sumer', from: -3399, to: -3200, sourceFrom: -3400, sourceTo: -3201, points: pts, polygons: mesopotamia }),
    record({ id: 11, name: 'Akkadian Empire', wikidataId: 'Q4461035', wikipediaSlug: 'Akkadian_Empire', from: -2299, to: -2200, sourceFrom: -2300, sourceTo: -2201, points: pts, polygons: mesopotamia }),
    record({ id: 12, name: 'Hittites', wikidataId: 'Q5406', wikipediaSlug: 'Hittites', from: -1599, to: -1500, sourceFrom: -1600, sourceTo: -1501, points: pts, polygons: mesopotamia }),
    record({ id: 13, name: 'Assyria', wikidataId: 'Q41137', wikipediaSlug: 'Assyria', from: -999, to: -900, sourceFrom: -1000, sourceTo: -901, points: pts, polygons: mesopotamia, areaDegrees: 18 }),
    record({ id: 14, name: 'Neo-Assyrian Empire', wikidataId: 'Q10914393', wikipediaSlug: 'Neo-Assyrian_Empire', from: -899, to: -615, sourceFrom: -900, sourceTo: -616, points: pts, polygons: mesopotamia, areaDegrees: 36 }),
    record({ id: 15, name: 'Assyrian Egypt', wikidataId: 'Q97357417', wikipediaSlug: 'Assyrian_conquest_of_Egypt', from: -629, to: -615, sourceFrom: -630, sourceTo: -616, points: pts, polygons: mesopotamia, areaDegrees: 37 }),
    record({ id: 16, name: 'Neo-Assyrian Empire', wikidataId: 'Q10914393', wikipediaSlug: 'Neo-Assyrian_Empire', from: -614, to: -600, sourceFrom: -615, sourceTo: -601, points: pts, polygons: mesopotamia, areaDegrees: 12 }),
    record({ id: 17, name: 'Babylonia', wikidataId: 'Q47690', wikipediaSlug: 'Babylonia', from: -614, to: -600, sourceFrom: -615, sourceTo: -601, points: pts, polygons: mesopotamia, areaDegrees: 15 }),
    record({ id: 18, name: 'Neo-Babylonian Empire', wikidataId: 'Q624887', wikipediaSlug: 'Neo-Babylonian_Empire', from: -599, to: -530, sourceFrom: -600, sourceTo: -531, points: pts, polygons: mesopotamia, areaDegrees: 22 }),
    record({ id: 19, name: 'Achaemenid Empire', wikidataId: 'Q389688', wikipediaSlug: 'Achaemenid_Empire', from: -529, to: -500, sourceFrom: -530, sourceTo: -501, points: pts, polygons: mesopotamia, areaDegrees: 60 }),
  ]
  const results = reconcileRealms({ entities, articles, ohmAt: null, records: recs })
  const aligned = alignRoundedSnapshotYears({ records: recs, results, entities })

  // Sumerian City-States (history of Sumer Q2345840) -> Sumer (Q35355)
  assert.equal(results.get(10).wikidataId, 'Q35355')
  // Hittites (ethnic group Q5406) -> Hatti / Hittite Empire (Q4496560)
  assert.equal(results.get(12).wikidataId, 'Q4496560')
  // Assyrian Egypt (military conquest Q97357417) suppressed as duplicate overlay
  assert.equal(results.get(15).suppressAsDuplicateOverlay, true)
  // Babylonia 615–601 BCE merged into Neo-Babylonian Empire (Q624887) and snapped to 626 BCE (-625)
  assert.equal(results.get(17).wikidataId, 'Q624887')
  assert.equal(results.get(17).displayName, 'Neo-Babylonian Empire')
  assert.equal(aligned.get(17)?.from, -625) // 626 BCE
  assert.equal(aligned.get(18)?.to, -538) // 539 BCE
  assert.equal(aligned.get(19)?.from, -537) // 538 BCE
  // Akkadian Empire snapped from 2300 BCE (-2299) -> 2334 BCE (-2333)
  assert.equal(aligned.get(11)?.from, -2333)
  // Neo-Assyrian Empire snapped from 900 BCE (-899) -> 911 BCE (-910), Assyria predecessor trimmed to 912 BCE (-911)
  assert.equal(aligned.get(14)?.from, -910)
  assert.equal(aligned.get(13)?.to, -911)
  assert.equal(aligned.get(16)?.to, -608) // 609 BCE
})
