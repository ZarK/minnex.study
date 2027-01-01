// Comprehensive Waves A3/A4 + B1 backend tests against the live wikidata-lineage-2026-10-31
// pack and in-memory World Atlas SQLite fixtures:
// - Norway continuous Viking-Age-to-present crown across all 5 historical realms
// - Curated constitutional crown stitching (France, England/UK, Spain, Russia) & auto-stitching
// - Contiguous per-ruler tenure union with honest titles[], undated quarantine, house normalization
// - Centered Descent paging (officeHolders with focus)
// - P19/P20 birthplace/deathplace resolution
// - WorldAtlasQueryEngine.realmSnapshotsIn deduplication, priority ordering, and active capitals
// - LineageService.reign() and /api/lineage/reign + /api/lineage/office-holders?focus= contracts

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'

import { WorldAtlasQueryEngine, dominantGeometryBbox } from '../server/atlas/world/world-atlas-worker.mjs'
import {
  findOffices,
  lineagePerson,
  normalizeHouseLabel,
  officeHolders,
  officeSuccession,
  personRealms,
  primaryHouseOf,
  realmOffices,
  reignContext,
  rulersAt,
  treeRecord,
} from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
const pack = JSON.parse(gunzipSync(bytes).toString('utf8'))

const box = (west, south, east, north) => JSON.stringify({
  type: 'Polygon',
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
})

const multiBox = (...boxes) => JSON.stringify({
  type: 'MultiPolygon',
  coordinates: boxes.map(([west, south, east, north]) => [
    [[west, south], [east, south], [east, north], [west, north], [west, south]],
  ]),
})

function buildWorldAtlasFixture() {
  const database = new DatabaseSync(':memory:')
  database.exec(`
    CREATE TABLE territories (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL,
      source_record INTEGER NOT NULL,
      name TEXT NOT NULL,
      valid_from INTEGER NOT NULL,
      valid_to INTEGER NOT NULL,
      territory_type TEXT NOT NULL,
      area_sq_km REAL,
      wikidata_id TEXT,
      source_wikidata_id TEXT,
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_detail_json TEXT NOT NULL
    );
    CREATE TABLE settlements (
      id INTEGER PRIMARY KEY,
      canonical_key TEXT NOT NULL,
      label TEXT NOT NULL,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      valid_from INTEGER,
      valid_to INTEGER
    );
    CREATE TABLE settlement_capital_claims (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL,
      source_id TEXT NOT NULL,
      territory_id TEXT NOT NULL,
      territory_label TEXT,
      scope TEXT,
      valid_from INTEGER,
      valid_to INTEGER,
      claim_json TEXT
    );
    CREATE TABLE settlement_identities (
      settlement_id INTEGER NOT NULL,
      system TEXT NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE landmarks (
      qid TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      valid_from INTEGER,
      valid_to INTEGER,
      valid_from_earliest INTEGER,
      valid_to_latest INTEGER,
      sitelink_count INTEGER,
      pleiades_id TEXT,
      capital_of_json TEXT
    );
  `)

  const insertTerritory = database.prepare(`
    INSERT INTO territories VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const rows = [
    // Kingdom of France (Louis XIII 1610–1643) with 2 border snapshots + a parenthesized shadow row
    [101, 'Kingdom of France', 1600, 1620, 'POLITY', 480_000, 'Q70972', null, [-5, 42, 8, 51]],
    [102, '(Kingdom of France)', 1600, 1620, 'POLITY', 510_000, 'Q70972', null, [-5, 42, 8, 51]],
    [103, 'Kingdom of France', 1621, 1648, 'POLITY', 494_000, 'Q70972', null, [-5, 42, 8.5, 51]],
    // Norway across medieval -> Kalmar Union -> modern, including parenthesized Kalmar shadow
    // and Cliopatria's stray 1936-1939 Denmark-Norway row (Q62651)
    [201, 'Old Kingdom of Norway', 1350, 1396, 'POLITY', 320_000, 'Q2196956', 'Q20', [4, 58, 31, 71]],
    [202, 'Kalmar Union', 1397, 1448, 'POLITY', 1_100_000, 'Q62623', null, [4, 54, 31, 71]],
    [203, '(Kalmar Union)', 1397, 1448, 'POLITY', 1_250_000, 'Q62623', null, [4, 54, 31, 71]],
    [204, 'Norway', 1905, 1935, 'POLITY', 324_000, 'Q20', null, [4, 58, 31, 71]],
    [205, 'Norway', 1936, 1940, 'POLITY', 324_000, 'Q20', null, [4, 58, 31, 71]],
    [206, 'Denmark-Norway', 1936, 1939, 'POLITY', 367_000, 'Q62651', null, [4, 54, 31, 71]],
    [207, 'Norway', 1945, 1960, 'POLITY', 324_000, 'Q20', null, [4, 58, 31, 71]],
    // French Republics & Second Empire (1848–2024), with an overseas French Guiana polygon on Q200686
    [301, 'French Second Republic', 1848, 1852, 'POLITY', 540_000, 'Q58326', null, [-5, 42, 9.5, 51]],
    [302, 'Second French Empire', 1853, 1870, 'POLITY', 545_000, 'Q71092', null, [-5, 42, 9.5, 51]],
    [303, 'French Third Republic', 1871, 1939, 'POLITY', 550_000, 'Q70802', null, [-5, 42, 9.5, 51]],
    [304, 'French Fourth Republic', 1945, 1957, 'POLITY', 550_000, 'Q69829', null, [-5, 42, 9.5, 51]],
    [305, 'French Fifth Republic', 1958, 2024, 'POLITY', 640_000, 'Q200686', null, [-54.5, 2.1, 9.5, 51], multiBox([-5, 42, 8.2, 51], [8.5, 41.3, 9.5, 43], [-54.5, 2.1, -51.6, 5.7])],
    // Carolingian Empire (Lothair II 860–865) with Continental Europe core + Corsica + tiny stray Iceland slivers
    [3196, '(Carolingian Empire)', 860, 865, 'POLITY', 1_100_000, 'Q46370', null, [-23.38, 41.26, 19.24, 66.25], multiBox([6.33, 42.37, 19.24, 54.34], [-2.21, 41.26, 5.82, 51.45], [8.53, 41.33, 9.58, 43.02], [-23.38, 66.18, -23.26, 66.25])],
    // West Germany (1950–1990)
    [401, 'Federal Republic of Germany', 1950, 1990, 'POLITY', 248_000, 'Q713750', null, [5.9, 47.3, 13.8, 55.0]],
    // Alexander the Great (336–323 BCE, internal -335..-322): split European + Asian/Egyptian Macedonian Empire
    // slices in 331–327 BCE and 326–324 BCE, followed by post-death 323–319 BCE Diadochi Partition of Babylon.
    [453, 'Macedonian Empire', -336, -333, 'POLITY', 218_219, 'Q83958', null, [19.8, 39.0, 29.0, 45.0]],
    [462, 'Macedonian Empire', -332, -331, 'POLITY', 584_874, 'Q83958', null, [19.8, 33.5, 36.8, 45.0]],
    [469, 'Macedonian Empire', -330, -326, 'POLITY', 218_048, 'Q83958', null, [19.8, 39.0, 29.0, 45.0]],
    [467, 'Macedonian Empire', -330, -326, 'POLITY', 1_223_056, 'Q83958', null, [25.4, 23.4, 43.0, 42.0]],
    [485, 'Macedonian Empire', -325, -323, 'POLITY', 218_195, 'Q83958', null, [19.8, 39.0, 29.0, 45.0]],
    [484, 'Macedonian Empire', -325, -323, 'POLITY', 4_829_629, 'Q83958', null, [25.4, 23.4, 75.5, 42.0]],
    [496, 'Macedonian Empire', -322, -318, 'POLITY', 4_700_982, 'Q83958', null, [19.3, 23.4, 75.5, 42.7]],
  ]
  for (const [id, name, from, to, type, area, qid, srcQid, bbox, customGeom] of rows) {
    insertTerritory.run(id, id, name, from, to, type, area, qid, srcQid, bbox[0], bbox[1], bbox[2], bbox[3], customGeom ?? box(...bbox))
  }

  database.prepare('INSERT INTO settlements VALUES (?, ?, ?, ?, ?, ?, ?)').run(1, 'paris', 'Paris', 2.3522, 48.8566, -250, null)
  database.prepare('INSERT INTO settlements VALUES (?, ?, ?, ?, ?, ?, ?)').run(2, 'oslo', 'Oslo', 10.7522, 59.9139, 1000, null)
  database.prepare('INSERT INTO settlement_capital_claims VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    1, 1, 'reviewed', 'Q70972', 'Kingdom of France', 'realm', 987, 1792, '{}',
  )
  database.prepare('INSERT INTO settlement_capital_claims VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    2, 2, 'reviewed', 'Q20', 'Norway', 'realm', 1905, null, '{}',
  )

  const engine = {
    database,
    settlementSelection: () => ({ populations: new Map() }),
    settlementNamesAt: () => new Map(),
    settlementCapitalsAt: () => new Map([
      [1, [{ territory_id: 'Q70972', territory_label: 'Kingdom of France' }]],
      [2, [{ territory_id: 'Q20', territory_label: 'Norway' }]],
    ]),
    placesInTerritory(row) {
      return WorldAtlasQueryEngine.prototype.placesInTerritory.call(this, row)
    },
    realmSnapshotsIn(input) {
      return WorldAtlasQueryEngine.prototype.realmSnapshotsIn.call(this, input)
    },
    realmDrawnIn(input) {
      return WorldAtlasQueryEngine.prototype.realmDrawnIn.call(this, input)
    },
  }
  return engine
}

test('Norway continuous crown (872 CE – present) spans all five historical realms and quarantines legendary undated kings', () => {
  const norway = officeSuccession(pack, 'Q1294765')
  assert.equal(norway.id, 'Q1294765')
  assert.equal(norway.label, 'Monarch of Norway')
  assert.equal(norway.holders[0].label, 'Harald Fairhair', 'Harald Fairhair is cleanly #1')
  assert.equal(norway.undatedHolders.length, 4, '4 legendary Vestfold kings quarantined in undatedHolders')
  assert.equal(norway.total, norway.holders.length + norway.undatedHolders.length)
  assert.ok(norway.holders.every((holder) => holder.start || holder.end), 'zero undated strays inside holders[]')
  for (const realmId of ['Q2196956', 'Q20', 'Q62623', 'Q62651', 'Q62589']) {
    assert.ok(norway.realms.includes(realmId), `Norway line includes realm ${realmId}`)
    assert.equal(realmOffices(pack, realmId)[0].id, 'Q1294765', `realmOffices(${realmId}) ranks Monarch of Norway #1`)
  }

  // Kalmar Union (1450)
  const kalmar = rulersAt(pack, 'Q62623', 1450)
  assert.equal(kalmar.office.id, 'Q1294765')
  const kalmarNames = kalmar.rulers.map((ruler) => ruler.label)
  assert.ok(kalmarNames.some((name) => /Christian I|Karl Knutsson/u.test(name)), `expected Kalmar monarch in 1450, got ${kalmarNames}`)
  assert.equal(kalmar.before?.label, 'Christopher of Bavaria')

  // Denmark-Norway (1620)
  const dkNo = rulersAt(pack, 'Q62651', 1620)
  assert.equal(dkNo.office.id, 'Q1294765')
  assert.deepEqual(dkNo.rulers.map((ruler) => ruler.label), ['Christian IV of Denmark'])
  assert.equal(dkNo.before?.label, 'Frederick II of Denmark')
  assert.equal(dkNo.after?.label, 'Frederick III of Denmark')

  // Sweden-Norway (1850)
  const seNo = rulersAt(pack, 'Q62589', 1850)
  assert.equal(seNo.office.id, 'Q1294765')
  assert.deepEqual(seNo.rulers.map((ruler) => ruler.label), ['Oscar I of Sweden'])
  assert.equal(seNo.before?.label, 'Charles XIV John of Sweden')
  assert.equal(seNo.after?.label, 'Carl XV of Sweden')

  // Viking Age early Cliopatria years (872 & 880) surface Harald Fairhair cleanly
  const early872 = rulersAt(pack, 'Q2196956', 872)
  assert.equal(early872.office.id, 'Q1294765')
  assert.ok(
    early872.rulers.some((r) => r.id === 'Q206123') || early872.after?.id === 'Q206123',
    '872 CE on Q2196956 surfaces Harald Fairhair directly or as after',
  )
  const early880 = rulersAt(pack, 'Q20', 880)
  assert.equal(early880.office.id, 'Q1294765')
  assert.ok(
    early880.rulers.some((r) => r.id === 'Q206123') || early880.after?.id === 'Q206123',
    '880 CE on Q20 surfaces Harald Fairhair directly or as after',
  )

  // If a pack records Harald Fairhair from 872 CE, he matches directly in 872-930.
  const vikingPack = {
    ...pack,
    tenures: pack.tenures.map((tenure) => (
      tenure.person === 'Q206123' && tenure.office === 'Q1294765'
        ? { ...tenure, start: { year: 872, precision: 9 } }
        : tenure
    )),
  }
  assert.deepEqual(rulersAt(vikingPack, 'Q2196956', 872).rulers.map((r) => r.label), ['Harald Fairhair'])
  assert.deepEqual(rulersAt(vikingPack, 'Q20', 880).rulers.map((r) => r.label), ['Harald Fairhair'])

  // Era-matched realm priority for Explore reign on map across 1,150 years of Norwegian monarchs
  assert.equal(personRealms(pack, 'Q206123', 'Q1294765').wikidataIds[0], 'Q2196956', 'Harald Fairhair -> medieval Norway')
  assert.equal(personRealms(pack, 'Q208331', 'Q1294765').wikidataIds[0], 'Q2196956', 'Olaf II -> medieval Norway')
  assert.equal(personRealms(pack, 'Q203647', 'Q1294765').wikidataIds[0], 'Q2196956', 'Harald III -> medieval Norway')
  assert.equal(personRealms(pack, 'Q316039', 'Q1294765').wikidataIds[0], 'Q2196956', 'Haakon IV -> medieval Norway')
  assert.equal(personRealms(pack, 'Q202266', 'Q1294765').wikidataIds[0], 'Q62623', 'Margaret I -> Kalmar Union')
  assert.equal(personRealms(pack, 'Q153586', 'Q1294765').wikidataIds[0], 'Q62651', 'Christian IV -> Denmark-Norway')
  assert.equal(personRealms(pack, 'Q52926', 'Q1294765').wikidataIds[0], 'Q62589', 'Oscar I -> Sweden-Norway')
  const haakonRealms = personRealms(pack, 'Q154927', 'Q1294765')
  assert.equal(haakonRealms.wikidataIds[0], 'Q20', 'Haakon VII -> modern Norway Q20 first')
  assert.ok(!haakonRealms.wikidataIds.includes('Q62651'), 'Haakon VII excludes Denmark-Norway Q62651')
  assert.equal(personRealms(pack, 'Q57287', 'Q1294765').wikidataIds[0], 'Q20', 'Harald V -> modern Norway Q20')
})

test('subordinate office guard blocks non-sovereign noise from findOffices() and outranking sovereign offices', () => {
  for (const noise of ['central bank', 'consort', 'olympic', 'military region', 'archbishop', 'emeritus', 'governor-general']) {
    const found = findOffices(pack, noise)
    assert.deepEqual(found, [], `findOffices("${noise}") should exclude subordinate noise`)
  }
  const norwayOffices = findOffices(pack, 'norway')
  assert.equal(norwayOffices.length, 1)
  assert.equal(norwayOffices[0].id, 'Q1294765')
})

test('France stitches 987–1792 continuously, unifies Louis XIII & Louis XVI, drops Louis-Philippe I stray, and links successor regimes', () => {
  const france = officeSuccession(pack, 'Q18384454')
  const viaNavarre = officeSuccession(pack, 'Q3439798')
  assert.equal(france.id, 'Q18384454')
  assert.equal(viaNavarre.id, 'Q18384454', 'King of France and Navarre resolves to stitched France track')
  assert.equal(france.holders[0].label, 'Hugh Capet of France')
  assert.equal(france.holders[0].start.year, 987)
  assert.equal(france.holders.at(-1).label, 'Louis XVI of France')
  assert.equal(france.holders.at(-1).end.year, 1792)
  assert.equal(france.undatedHolders.length, 0, 'no Merovingian or Louis-Philippe I undated strays')
  assert.equal(france.holders.some((h) => h.id === 'Q7771'), false, 'Louis-Philippe I removed from Kingdom of France')
  assert.equal(france.holders.some((h) => h.id === 'Q3044'), false, 'Charlemagne stays Frankish on Q22923081')

  // Louis XIII unified 1610–1643 with both titles
  const louis13 = france.holders.find((h) => h.id === 'Q737533')
  assert.equal(louis13.start.year, 1610)
  assert.equal(louis13.end.year, 1643)
  assert.equal(louis13.titles.length, 2)
  assert.deepEqual(louis13.titles.map((t) => t.officeId), ['Q18384454', 'Q3439798'])
  assert.equal(louis13.primaryHouse, 'House of Bourbon')

  // Louis XVI unified 1774–1792 with both titles
  const louis16 = france.holders.find((h) => h.id === 'Q7732')
  assert.equal(louis16.start.year, 1774)
  assert.equal(louis16.end.year, 1792)
  assert.equal(louis16.titles.length, 2)
  assert.deepEqual(louis16.titles.map((t) => t.officeId), ['Q3439798', 'Q3439814'])

  // Henry IV paternal/dynastic tie-break -> House of Bourbon (not Valois)
  const henry4 = france.holders.find((h) => h.id === 'Q936976')
  assert.equal(henry4.primaryHouse, 'House of Bourbon')

  // Regime links
  assert.ok(france.precededBy.some((link) => link.officeId === 'Q22923081'))
  assert.ok(france.continuedBy.some((link) => link.officeId === 'Q5373953'), 'continuedBy First Empire')
  assert.ok(france.continuedBy.some((link) => link.officeId === 'Q191954'), 'continuedBy French Republic')

  // rulersAt across the whole 987–1792 Kingdom of France span
  assert.deepEqual(rulersAt(pack, 'Q70972', 1000).rulers.map((r) => r.label), ['Robert II of France'])
  const fr1625 = rulersAt(pack, 'Q70972', 1625)
  assert.equal(fr1625.office.id, 'Q18384454')
  assert.deepEqual(fr1625.rulers.map((r) => r.label), ['Louis XIII of France'])
  assert.equal(fr1625.rulers[0].start.year, 1610)
  assert.equal(fr1625.rulers[0].end.year, 1643)
  assert.equal(fr1625.before.label, 'Henry IV of France')
  assert.equal(fr1625.after.label, 'Louis XIV of France')
  assert.deepEqual(rulersAt(pack, 'Q70972', 1792).rulers.map((r) => r.label), ['Louis XVI of France'])

  // Charlemagne stays on Q22923081 (king of Franks) with continuedBy -> Monarchs of France
  const franks = officeSuccession(pack, 'Q22923081')
  assert.ok(franks.holders.some((h) => h.id === 'Q3044'))
  assert.ok(franks.continuedBy.some((link) => link.officeId === 'Q18384454'))
})

test('England/UK, Spain/Hispanic Monarchy, Russia, co-titles, and automatic same-realm stitching work cleanly', () => {
  // England/UK: William III unified 1689–1702 via SAME_OFFICE jure uxoris, visible in 1690
  const uk = officeSuccession(pack, 'Q18810062')
  assert.equal(uk.holders[0].label, 'Alfred the Great')
  assert.equal(uk.holders.at(-1).label, 'Charles III')
  const william3 = uk.holders.find((h) => h.id === 'Q129987')
  assert.equal(william3.start.year, 1689)
  assert.equal(william3.end.year, 1702)
  assert.equal(william3.titles.length, 2)
  assert.equal(william3.titles[0].start.year, 1689)
  assert.equal(william3.titles[1].end.year, 1702)
  const eng1690 = rulersAt(pack, 'Q179876', 1690)
  assert.deepEqual(eng1690.rulers.map((r) => r.id).sort(), ['Q129987', 'Q130812'])
  assert.equal(eng1690.before.label, 'James II of England')
  assert.equal(eng1690.after.label, 'Anne of Great Britain')

  // Spain / Hispanic Monarchy Q766543: returns Philip II (1560) & Philip IV (1650), unified Philip V
  const spain1560 = rulersAt(pack, 'Q766543', 1560)
  assert.equal(spain1560.office.id, 'Q3847454')
  assert.deepEqual(spain1560.rulers.map((r) => r.label), ['Philip II of Spain'])
  assert.equal(spain1560.before.label, 'Charles V, Holy Roman Emperor')
  assert.equal(spain1560.after.label, 'Philip III of Spain')

  const spain1650 = rulersAt(pack, 'Q766543', 1650)
  assert.deepEqual(spain1650.rulers.map((r) => r.label), ['Philip IV of Spain'])
  assert.equal(spain1650.before.label, 'Philip III of Spain')
  assert.equal(spain1650.after.label, 'Charles II of Spain')

  const spain = officeSuccession(pack, 'Q3847454')
  const philip5 = spain.holders.find((h) => h.id === 'Q170467')
  assert.equal(philip5.start.year, 1700)
  assert.equal(philip5.end.year, 1746)
  assert.equal(philip5.primaryHouse, 'House of Bourbon')

  // Russia: Tsar + Emperor stitched with unified Peter the Great and continuedBy links
  const russia = officeSuccession(pack, 'Q2618625')
  assert.equal(officeSuccession(pack, 'Q12370489').id, 'Q2618625')
  const peter = russia.holders.find((h) => h.id === 'Q8479')
  assert.equal(peter.start.year, 1682)
  assert.equal(peter.end.year, 1725)
  assert.equal(peter.titles.length, 2)
  assert.ok(russia.continuedBy.some((link) => link.officeId === 'Q218295'))

  // Denmark & Sweden co-titles merged without duplicate offices or duplicate holders
  assert.equal(findOffices(pack, 'denmark').some((o) => o.id === 'Q124086099'), false)
  assert.equal(findOffices(pack, 'sweden').some((o) => o.id === 'Q115148541'), false)
  const sweden = officeSuccession(pack, 'Q1268572')
  assert.equal(sweden.holders.filter((h) => h.id === 'Q45068').length, 1, 'Carl XVI Gustaf appears once')

  // Automatic same-realm stitching: East Germany (President -> Chairman of State Council)
  const ddr = officeSuccession(pack, 'Q889294')
  assert.equal(ddr.stitchedOffices.length, 2)
  assert.equal(ddr.holders[0].label, 'Wilhelm Pieck')
  assert.equal(ddr.holders.at(-1).label, 'Manfred Gerlach')
})

test('centered Descent paging (officeHolders with focus) keeps late rulers inside the loaded window', () => {
  // Haakon VII in Norway (index 60 of 68)
  const haakonPage = officeHolders(pack, 'Q1294765', {}, 0, 40, { focus: 'Q154927' })
  assert.equal(haakonPage.office.id, 'Q1294765')
  assert.ok(haakonPage.offset > 0, 'window shifted past 0')
  assert.equal(haakonPage.hasEarlier, true)
  assert.equal(haakonPage.hasLater, false)
  const haakon = haakonPage.people.find((p) => p.id === 'Q154927')
  assert.ok(haakon, 'Haakon VII is present in centered page')
  assert.equal(haakon.reign.start.year, 1905)
  assert.equal(haakon.reign.end.year, 1957)

  // Constantine the Great in Roman Emperor (middle-late of 100+ holders)
  const romePage = officeHolders(pack, 'Q842606', {}, 0, 40, { focus: 'Q8413' })
  assert.ok(romePage.offset > 0)
  assert.equal(romePage.hasEarlier, true)
  assert.ok(romePage.people.some((p) => p.id === 'Q8413'), 'Constantine is in centered page')

  // Focusing an early ruler keeps offset at 0 with hasLater = true
  const haraldPage = officeHolders(pack, 'Q1294765', {}, 0, 40, { focus: 'Q206123' })
  assert.equal(haraldPage.offset, 0)
  assert.equal(haraldPage.hasEarlier, false)
  assert.equal(haraldPage.hasLater, true)
})

test('house normalization and P19/P20 birthplace/deathplace resolve cleanly when places exist or are absent', () => {
  assert.equal(normalizeHouseLabel('House of Bourbon in France'), 'House of Bourbon')
  assert.equal(normalizeHouseLabel('House of Glücksburg (Norway)'), 'House of Glücksburg')
  assert.equal(normalizeHouseLabel('House of Glücksburg (Denmark)'), 'House of Glücksburg')
  assert.equal(normalizeHouseLabel('Capet family'), 'Capetian dynasty')
  assert.equal(normalizeHouseLabel('Spanish House of Habsburg'), 'House of Habsburg')
  assert.equal(primaryHouseOf(pack, 'Q154927'), 'House of Glücksburg')
  assert.equal(primaryHouseOf(pack, 'Q936976'), 'House of Bourbon')
  assert.equal(primaryHouseOf(pack, 'Q206123'), 'Fairhair dynasty')

  // Live 2026-12-28 pack carries P19/P20 biographical places with coordinates
  const louisNow = lineagePerson(pack, 'Q737533')
  assert.equal(louisNow.birthplace?.label, 'Fontainebleau')
  assert.ok(Array.isArray(louisNow.birthplace?.point) && louisNow.birthplace.point.length === 2)
  assert.equal(louisNow.deathplace?.label, 'Saint-Germain-en-Laye')
  assert.ok(Array.isArray(louisNow.deathplace?.point) && louisNow.deathplace.point.length === 2)
  assert.equal(treeRecord(pack, 'Q737533').birthplace?.label, 'Fontainebleau')

  // Legacy pack without places or person birthplace/deathplace -> null cleanly
  const { places: _omittedPlaces, ...legacyRest } = pack
  const { birthplace: _bp, deathplace: _dp, ...legacyLouis } = pack.people.Q737533
  const legacyPack = { ...legacyRest, people: { ...pack.people, Q737533: legacyLouis } }
  const louisLegacy = lineagePerson(legacyPack, 'Q737533')
  assert.equal(louisLegacy.birthplace, null)
  assert.equal(louisLegacy.deathplace, null)
  assert.equal(treeRecord(legacyPack, 'Q737533').birthplace, null)

  // Wave C pack with explicit places & P19/P20 -> resolved { id, label, point }
  const enrichedPack = {
    ...pack,
    places: {
      Q182872: { label: 'Fontainebleau', revision: 1, point: [2.702, 48.4047] },
      Q192934: { label: 'Saint-Germain-en-Laye', revision: 1, point: [2.0938, 48.8989] },
    },
    people: {
      ...pack.people,
      Q737533: {
        ...pack.people.Q737533,
        birthplace: { id: 'Q182872', label: 'Fontainebleau' },
        deathplace: 'Q192934',
      },
    },
  }
  const louisEnriched = lineagePerson(enrichedPack, 'Q737533')
  assert.deepEqual(louisEnriched.birthplace, { id: 'Q182872', label: 'Fontainebleau', point: [2.702, 48.4047] })
  assert.deepEqual(louisEnriched.deathplace, { id: 'Q192934', label: 'Saint-Germain-en-Laye', point: [2.0938, 48.8989] })
  assert.deepEqual(treeRecord(enrichedPack, 'Q737533').birthplace, { id: 'Q182872', label: 'Fontainebleau', point: [2.702, 48.4047] })
  assert.deepEqual(reignContext(enrichedPack, 'Q737533', 'Q18384454').person.birthplace, { id: 'Q182872', label: 'Fontainebleau', point: [2.702, 48.4047] })
})

test('WorldAtlasQueryEngine.realmSnapshotsIn deduplicates shadow rows, respects wikidataIds priority, and returns capitals', () => {
  const engine = buildWorldAtlasFixture()

  // Louis XIII (1610–1643): 2 Kingdom of France snapshots (parenthesized shadow dropped) + Paris capital
  const fr = engine.realmSnapshotsIn({ wikidataIds: ['Q70972'], from: 1610, to: 1643, year: 1627 })
  assert.equal(fr.snapshots.length, 2)
  assert.deepEqual(fr.snapshots.map((s) => s.id), ['territory:101', 'territory:103'])
  assert.equal(fr.snapshots[0].areaSqKm, 480_000)
  assert.equal(fr.snapshots[1].areaSqKm, 494_000)
  assert.deepEqual(fr.snapshots[0].bbox, [-5, 42, 8, 51])
  assert.deepEqual(fr.initialTarget, { id: 'territory:103', name: 'Kingdom of France', year: 1627 })
  assert.deepEqual(fr.capitals, [{ id: 'settlement:paris', name: 'Paris', longitude: 2.3522, latitude: 48.8566 }])

  // Haakon VII (1905–1957): Q20 beats Cliopatria's stray 1936–1939 Q62651 row even if Q62651 is passed
  const no = engine.realmSnapshotsIn({ wikidataIds: ['Q20', 'Q62651'], from: 1905, to: 1957, year: 1931 })
  assert.deepEqual(no.snapshots.map((s) => s.id), ['territory:204', 'territory:205', 'territory:207'])
  assert.ok(no.snapshots.every((s) => s.wikidataId === 'Q20'), 'stray Q62651 1936–1939 row filtered out')
  assert.deepEqual(no.capitals, [{ id: 'settlement:oslo', name: 'Oslo', longitude: 10.7522, latitude: 59.9139 }])

  // Margaret I (1388–1412): crosses Old Kingdom of Norway -> Kalmar Union cleanly, dropping (Kalmar Union) shadow
  const margaret = engine.realmSnapshotsIn({ wikidataIds: ['Q62623', 'Q2196956', 'Q20'], from: 1388, to: 1412, year: 1400 })
  assert.deepEqual(margaret.snapshots.map((s) => s.id), ['territory:201', 'territory:202'])
  assert.deepEqual(margaret.initialTarget, { id: 'territory:202', name: 'Kalmar Union', year: 1400 })

  // Carolingian Empire territory:3196 drops stray Iceland slivers from snapshot bbox while keeping Corsica & West Francia
  const carolingian = engine.realmSnapshotsIn({ wikidataIds: ['Q46370'], from: 855, to: 869, year: 862 })
  assert.equal(carolingian.snapshots.length, 1)
  assert.equal(carolingian.snapshots[0].id, 'territory:3196')
  assert.ok(carolingian.snapshots[0].bbox[0] >= -5, `minLon excludes Iceland: ${carolingian.snapshots[0].bbox}`)
  assert.ok(carolingian.snapshots[0].bbox[3] <= 56, `maxLat excludes Iceland: ${carolingian.snapshots[0].bbox}`)
  assert.deepEqual(carolingian.snapshots[0].bbox, [-2.21, 41.26, 19.24, 54.34])
})

test('dominantGeometryBbox drops faraway Iceland/overseas slivers while keeping nearby islands (<=6°) and major sibling landmasses (>=10% within 25°)', () => {
  // Single Polygon returns its exact outer ring bbox.
  const poly = { type: 'Polygon', coordinates: [[[2, 42], [8, 42], [8, 51], [2, 51], [2, 42]]] }
  assert.deepEqual(dominantGeometryBbox(poly), [2, 42, 8, 51])

  // Carolingian Empire: East/Middle Francia + West Francia + Corsica (<=6°) kept; tiny Iceland slivers dropped.
  const carolingian = JSON.parse(multiBox(
    [6.33, 42.37, 19.24, 54.34],
    [-2.21, 41.26, 5.82, 51.45],
    [8.53, 41.33, 9.58, 43.02],
    [-15.58, 64.28, -15.46, 64.35],
    [-23.38, 66.18, -23.26, 66.25],
  ))
  const carolingianBox = dominantGeometryBbox(carolingian, [-23.38, 41.26, 19.24, 66.25])
  assert.deepEqual(carolingianBox, [-2.21, 41.26, 19.24, 54.34])

  // Multi-island nation (e.g. major sibling landmass >=10% area within 25°, nearby coastal island <=6°,
  // and distant overseas colony 60° away even when >=10% of core area): keeps sibling + coastal island, drops colony.
  const multiIsland = JSON.parse(multiBox(
    [0, 40, 10, 50], // core landmass (10x10 at 45°N -> cos-weighted area ~70.7)
    [18, 42, 23, 47], // major sibling landmass (5x5 -> ~25% area, 8° gap <= 25°) -> KEPT
    [-3, 44, -2, 45], // tiny coastal island (1x1 -> ~1% area, 2° gap <= 6°) -> KEPT
    [-65, 5, -60, 10], // substantial overseas colony (5x5 at 7.5°N -> ~35% area, 60° away > 25°) -> DROPPED
    [15, 65, 15.5, 65.5], // tiny distant speck (15° away > 6%, <10% area) -> DROPPED
  ))
  assert.deepEqual(dominantGeometryBbox(multiIsland), [-3, 40, 23, 50])

  // Falls back cleanly when geometry is absent.
  assert.deepEqual(dominantGeometryBbox(null, [1, 2, 3, 4]), [1, 2, 3, 4])
})

test('French Republic Presidents, Second Empire, and West German Presidents map cleanly onto Cliopatria with tight mainland bboxes', async () => {
  const engine = buildWorldAtlasFixture()
  const resourceStore = {
    readActiveManifest: async () => ({ sourceVersion: '2026-12-28' }),
    readInstalledAsset: async () => ({ bytes }),
  }
  const graphService = { corpusGraph: async () => ({ nodes: [], edges: [] }) }
  const worldAtlasService = {
    realmSnapshotsIn: async (query) => engine.realmSnapshotsIn(query),
    realmsNamed: async () => [],
  }
  const service = new LineageService(resourceStore, graphService, { worldAtlasService })

  // Jacques Chirac (1995–2007): clean Latin name + French Fifth Republic snapshot + Metropolitan France bbox (Guiana trimmed)
  const chirac = await service.reign({ personId: 'Q2105', officeId: 'Q191954' })
  assert.equal(chirac.person.label, 'Jacques Chirac')
  assert.equal(chirac.reign.start.year, 1995)
  assert.equal(chirac.reign.end.year, 2007)
  assert.equal(chirac.realm.snapshots.length, 1)
  assert.equal(chirac.realm.snapshots[0].wikidataId, 'Q200686')
  assert.equal(chirac.realm.snapshots[0].name, 'French Fifth Republic')
  assert.deepEqual(chirac.realm.snapshots[0].bbox, [-5, 41.3, 9.5, 51])

  // Charles de Gaulle (1959–1969) & Emmanuel Macron (2017–present)
  const deGaulle = await service.reign({ personId: 'Q2042', officeId: 'Q191954' })
  assert.equal(deGaulle.realm.snapshots[0].wikidataId, 'Q200686')
  assert.equal(deGaulle.realm.initialTarget.name, 'French Fifth Republic')

  const macron = await service.reign({ personId: 'Q3052772', officeId: 'Q191954' })
  assert.equal(macron.realm.snapshots[0].wikidataId, 'Q200686')
  assert.equal(macron.realm.initialTarget.name, 'French Fifth Republic')

  // Louis-Napoléon Bonaparte as President (Second Republic Q58326) & Emperor (Second Empire Q71092)
  const nap3Pres = await service.reign({ personId: 'Q7721', officeId: 'Q191954' })
  assert.equal(nap3Pres.realm.snapshots[0].wikidataId, 'Q58326')
  const nap3Emp = await service.reign({ personId: 'Q7721', officeId: 'Q5373953' })
  assert.equal(nap3Emp.realm.snapshots[0].wikidataId, 'Q71092')

  // Reverse lookup from Cliopatria republic QIDs back to active French presidents
  assert.deepEqual(rulersAt(pack, 'Q200686', 2000).rulers.map((r) => r.label), ['Jacques Chirac'])
  assert.deepEqual(rulersAt(pack, 'Q200686', 1965).rulers.map((r) => r.label), ['Charles de Gaulle'])
  assert.deepEqual(rulersAt(pack, 'Q71092', 1860).rulers.map((r) => r.label), ['Napoleon III'])

  // West German President (Theodor Heuss 1949–1959) maps onto Q713750
  const heuss = await service.reign({ personId: 'Q2594', officeId: 'Q25223' })
  assert.equal(heuss.realm.snapshots[0].wikidataId, 'Q713750')
})

test('LineageService.reign() returns complete ReignContext with before/after, titles, books, snapshots, and capitals', async () => {
  const engine = buildWorldAtlasFixture()
  const mockGraph = {
    nodes: [
      {
        id: 'three-musketeers:person:louis-xiii',
        kind: 'person',
        label: 'Louis XIII',
        workId: 'three-musketeers',
        authorityIds: ['wikidata:Q737533'],
        corpusRefs: Array.from({ length: 26 }, (_, i) => ({ address: `tm:${i}` })),
      },
      {
        id: 'cinq-mars:person:louis-xiii',
        kind: 'person',
        label: 'Louis XIII',
        workId: 'cinq-mars',
        authorityIds: ['wikidata:Q737533'],
        corpusRefs: Array.from({ length: 26 }, (_, i) => ({ address: `cm:${i}` })),
      },
    ],
    edges: [],
  }
  const resourceStore = {
    readActiveManifest: async () => ({ sourceVersion: '2026-10-31' }),
    readInstalledAsset: async () => ({ bytes }),
  }
  const graphService = {
    corpusGraph: async (corpusId) => (corpusId === 'historical-literature' ? mockGraph : { nodes: [], edges: [] }),
  }
  const worldAtlasService = {
    realmSnapshotsIn: async (query) => engine.realmSnapshotsIn(query),
    realmsNamed: async () => [],
  }
  const service = new LineageService(resourceStore, graphService, { worldAtlasService })

  // Louis XIII with explicit office AND with omitted office (auto-selects Monarchs of France, not Andorra!)
  const louis = await service.reign({ personId: 'Q737533', officeId: 'Q18384454' })
  const louisDefault = await service.reign({ personId: 'Q737533' })
  assert.equal(louisDefault.office.id, 'Q18384454', 'default office selects Monarchs of France over co-prince of Andorra')

  assert.equal(louis.person.id, 'Q737533')
  assert.equal(louis.person.primaryHouse, 'House of Bourbon')
  assert.equal(louis.person.houses[0].label, 'House of Bourbon in France')
  assert.equal(louis.person.birthplace?.label, 'Fontainebleau')
  assert.ok(Array.isArray(louis.person.birthplace?.point))
  assert.equal(louis.person.deathplace?.label, 'Saint-Germain-en-Laye')
  assert.ok(Array.isArray(louis.person.deathplace?.point))
  assert.equal(louis.office.id, 'Q18384454')
  assert.equal(louis.office.stitched, true)
  assert.ok(louis.office.continuedBy.length >= 2)
  assert.equal(louis.reign.start.year, 1610)
  assert.equal(louis.reign.end.year, 1643)
  assert.equal(louis.reign.midpoint, 1627)
  assert.equal(louis.reign.titles.length, 2)
  assert.equal(louis.before.id, 'Q936976')
  assert.equal(louis.before.start.year, 1589)
  assert.equal(louis.after.id, 'Q7742')
  assert.equal(louis.after.start.year, 1643)
  assert.equal(louis.realm.wikidataId, 'Q70972')
  assert.equal(louis.realm.snapshots.length, 2)
  assert.equal(louis.realm.initialTarget.id, 'territory:103')
  assert.equal(louis.realm.capitals[0].name, 'Paris')
  assert.equal(louis.books.length, 2)
  assert.equal(louis.books[0].passages, 26)
  assert.equal(louis.mapReady, true)

  // Haakon VII (Norway)
  const haakon = await service.reign({ personId: 'Q154927', officeId: 'Q1294765' })
  assert.equal(haakon.office.id, 'Q1294765')
  assert.equal(haakon.person.primaryHouse, 'House of Glücksburg')
  assert.equal(haakon.reign.start.year, 1905)
  assert.equal(haakon.reign.end.year, 1957)
  assert.equal(haakon.before.label, 'Oscar II of Sweden')
  assert.equal(haakon.after.label, 'Olav V of Norway')
  assert.equal(haakon.realm.wikidataId, 'Q20')
  assert.equal(haakon.realm.snapshots.length, 3)
  assert.equal(haakon.realm.capitals[0].name, 'Oslo')
  assert.equal(haakon.mapReady, true)

  // Honest mapReady: false when world history atlas is not installed
  const notInstalledAtlas = {
    realmSnapshotsIn: async () => {
      const err = new Error('Not installed')
      err.resourceFailure = { code: 'not-installed', message: 'Not installed' }
      throw err
    },
  }
  const offlineReign = await service.reign({ personId: 'Q737533', officeId: 'Q18384454', worldAtlasService: notInstalledAtlas })
  assert.equal(offlineReign.mapReady, false)
  assert.equal(offlineReign.realm.snapshots.length, 0)
  assert.equal(offlineReign.before.id, 'Q936976')

  // Unknown person returns null
  assert.equal(await service.reign({ personId: 'Q999999999' }), null)

  // Alexander the Great (Q8409, 336–323 BCE, died -322): combines split European + Asian/Egyptian
  // Macedonian Empire slices in 331–327 BCE and 326–324 BCE, and excludes the post-death 323–319 BCE
  // Diadochi Partition of Babylon slice (496) so the final snapshot is his undivided 326–324 BCE peak!
  const alexander = await service.reign({ personId: 'Q8409' })
  assert.equal(alexander.person.label, 'Alexander the Great')
  assert.equal(alexander.reign.start.year, -335)
  assert.equal(alexander.reign.end.year, -322)
  assert.deepEqual(
    alexander.realm.snapshots.map((s) => [s.id, s.startYear, s.endYear, Math.round(s.areaSqKm)]),
    [
      ['territory:453', -336, -333, 218_219],
      ['territory:462', -332, -331, 584_874],
      ['territory:467', -330, -326, 1_441_104],
      ['territory:484', -325, -323, 5_047_824],
    ],
  )
  assert.deepEqual(alexander.realm.snapshots[2].extraIds, ['territory:469'])
  assert.deepEqual(alexander.realm.snapshots[3].extraIds, ['territory:485'])
  assert.deepEqual(alexander.realm.snapshots[2].bbox, [19.8, 23.4, 43.0, 45.0])
  assert.deepEqual(alexander.realm.snapshots[3].bbox, [19.8, 23.4, 75.5, 45.0])
  assert.equal(alexander.realm.snapshots.some((s) => s.id === 'territory:496'), false, 'post-death 323 BCE partition excluded')

  // Alexander IV of Macedon (322–309 BCE) still receives territory:496 cleanly.
  const alex4 = await service.reign({ personId: 'Q207847' })
  assert.equal(alex4.realm.snapshots[0].id, 'territory:496')
})

test('study-server wires GET /api/lineage/reign and ?focus= on /api/lineage/office-holders', async () => {
  const serverSource = await readFile(new URL('../server/study-server.mjs', import.meta.url), 'utf8')
  assert.match(serverSource, /route === 'reign'/)
  assert.match(serverSource, /lineageService\.reign\(/)
  assert.match(serverSource, /lineageService\.setWorldAtlasService\(worldAtlasService\)/)
  assert.match(serverSource, /url\.searchParams\.get\('focus'\)/)
})

test('installed predecessor lineage and wikidata-realms packs verify cleanly against 2026-12-31 catalog so they offer update-available instead of error', async () => {
  const { classifyInstalledAssetContract, installedVerificationResource } = await import('../server/resource-store.mjs')
  const { findResourceDefinition } = await import('../server/resource-catalog.mjs')
  // Different filename predecessor (2026-10-31.2)
  const oldAssets = [{ id: 'wikidata-lineage', kind: 'download', name: 'wikidata-lineage-2026-10-31.json.gz' }]
  const contract = classifyInstalledAssetContract(resource, oldAssets, '2026-10-31.2')
  assert.ok(contract, '2026-10-31.2 lineage asset contract must be accepted as predecessor')
  assert.equal(contract.lineagePredecessorMatch, true)
  const manifest = {
    sourceVersion: '2026-10-31.2',
    validation: { scope: { people: 54193, tenures: 22206, edges: 77549 } },
  }
  const integrityByAsset = new Map([
    ['wikidata-lineage', { bytes: 2_840_471, sha256: 'b1591bf0edc25ff143cc3222649a0a2020f41002e80a8ab3fcfbcf9161db5410' }],
  ])
  const verifiedResource = installedVerificationResource(resource, contract, manifest, integrityByAsset)
  assert.equal(verifiedResource.assets[0].name, 'wikidata-lineage-2026-10-31.json.gz')
  assert.equal(verifiedResource.assets[0].bytes, 2_840_471)
  assert.equal(verifiedResource.validator.tenures, 22206)

  // 0.8.10 predecessor (2026-12-28 / 2026-12-28.2 -> 2026-12-30)
  const prev28Assets = [{ id: 'wikidata-lineage', kind: 'download', name: 'wikidata-lineage-2026-12-28.json.gz' }]
  const prevContract = classifyInstalledAssetContract(resource, prev28Assets, '2026-12-28.2')
  assert.ok(prevContract, '2026-12-28.2 lineage asset contract must be accepted as predecessor')
  assert.equal(prevContract.lineagePredecessorMatch, true)
  const prevVerified = installedVerificationResource(
    resource,
    prevContract,
    { sourceVersion: '2026-12-28.2', validation: { scope: { people: 54193, tenures: 22199, edges: 77549 } } },
    new Map([['wikidata-lineage', { bytes: 3_738_790, sha256: '988f8d0700000000000000000000000000000000000000000000000000000000' }]]),
  )
  assert.equal(prevVerified.assets[0].name, 'wikidata-lineage-2026-12-28.json.gz')
  assert.equal(prevVerified.assets[0].bytes, 3_738_790)

  // 0.8.12 predecessor (2026-12-30 -> 2026-12-31)
  const prev30Assets = [{ id: 'wikidata-lineage', kind: 'download', name: 'wikidata-lineage-2026-12-30.json.gz' }]
  const prev30Contract = classifyInstalledAssetContract(resource, prev30Assets, '2026-12-30')
  assert.ok(prev30Contract, '2026-12-30 lineage asset contract must be accepted as predecessor')
  assert.equal(prev30Contract.lineagePredecessorMatch, true)

  // 0.9.0 predecessor (2026-12-31 -> 2027-01-01)
  const prev31Assets = [{ id: 'wikidata-lineage', kind: 'download', name: 'wikidata-lineage-2026-12-31.json.gz' }]
  const prev31Contract = classifyInstalledAssetContract(resource, prev31Assets, '2026-12-31')
  assert.ok(prev31Contract, '2026-12-31 lineage asset contract must be accepted as predecessor')
  assert.equal(prev31Contract.lineagePredecessorMatch, true)

  // Current published version must NOT match predecessor path (enforces exact catalog hash)
  const currentAssets = [{ id: 'wikidata-lineage', kind: 'download', name: 'wikidata-lineage-2027-01-01.json.gz' }]
  const currentContract = classifyInstalledAssetContract(resource, currentAssets, resource.publishedVersion)
  assert.ok(currentContract)
  assert.equal(currentContract.lineagePredecessorMatch, undefined)

  // wikidata-realms predecessors (2026-10-19 and 2026-12-30 -> 2026-12-31)
  const realmsResource = findResourceDefinition('wikidata-realms')
  const prev30Realms = classifyInstalledAssetContract(
    realmsResource,
    [{ id: 'wikidata-realms', kind: 'download', name: 'wikidata-realms-2026-12-30.json' }],
    '2026-12-30',
  )
  assert.ok(prev30Realms, '2026-12-30 wikidata-realms contract must be accepted as predecessor')
  assert.equal(prev30Realms.realmsPredecessorMatch, true)
  const oldRealmsAssets = [{ id: 'wikidata-realms', kind: 'download', name: 'wikidata-realms-2026-10-19.json' }]
  const realmsPredContract = classifyInstalledAssetContract(realmsResource, oldRealmsAssets, '2026-10-19')
  assert.ok(realmsPredContract, '2026-10-19 wikidata-realms contract must be accepted as predecessor')
  assert.equal(realmsPredContract.realmsPredecessorMatch, true)
  const verifiedRealms = installedVerificationResource(
    realmsResource,
    realmsPredContract,
    { sourceVersion: '2026-10-19', validation: { scope: { entities: 3545, polities: 2639, articles: 2949 } } },
    new Map([['wikidata-realms', { bytes: 1_512_345, sha256: 'aaaa000000000000000000000000000000000000000000000000000000000000' }]]),
  )
  assert.equal(verifiedRealms.assets[0].name, 'wikidata-realms-2026-10-19.json')
  assert.equal(verifiedRealms.assets[0].bytes, 1_512_345)
  assert.equal(verifiedRealms.validator.expectedEntities, 3545)
})
