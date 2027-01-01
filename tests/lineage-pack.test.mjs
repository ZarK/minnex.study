// The lineage pack, read from the pinned snapshot in reviewed-sources: the reviewed lines of
// popes, kings of Jerusalem and kings of Norway, the family around them, and the shared edge kinds.

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'

import {
  SAME_OFFICE,
  SUBORDINATE_RE,
  applyPackHygiene,
  dedupeTenures,
  digest,
  hasLatinLetters,
  isCleanLatinLabel,
  pickLabel,
} from '../scripts/data/build-lineage-pack.mjs'
import { lineageEdgesFromGraph } from '../server/lineage/lineage-edges.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { lineagePackProblems, lineagePerson, officeSuccession, personRealms, realmOffices } from '../server/lineage/lineage-pack.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { validateLineagePack } from '../server/validators.mjs'

const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
const pack = JSON.parse(gunzipSync(bytes).toString('utf8'))
const REBUILT_PACK_URL = new URL('../reviewed-sources/lineage/wikidata-lineage-2027-01-01.json.gz', import.meta.url)

const line = (office, from, to) => officeSuccession(pack, office, { from, to }).holders

test('the pinned pack holds together and its counts are the reviewed ones', async (context) => {
  assert.deepEqual(lineagePackProblems(pack), [])
  assert.equal(Object.keys(pack.people).length, resource.validator.people)
  assert.equal(pack.tenures.length, resource.validator.tenures)
  assert.equal(pack.edges.length, resource.validator.edges)
  assert.equal(pack.license, 'CC0-1.0')

  const folder = await mkdtemp(join(tmpdir(), 'study-lineage-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'pack.json.gz')
  await writeFile(path, bytes)
  assert.deepEqual(await validateLineagePack(resource, new Map([['wikidata-lineage', path]])), {
    people: resource.validator.people,
    tenures: resource.validator.tenures,
    edges: resource.validator.edges,
  })

  // A pack missing one reviewed ruler is refused by name.
  const missing = { ...pack, tenures: pack.tenures.filter((tenure) => tenure.person !== 'Q203647') }
  await writeFile(path, gzipSync(JSON.stringify(missing)))
  await assert.rejects(
    () => validateLineagePack({ ...resource, validator: { ...resource.validator, tenures: missing.tenures.length } }, new Map([['wikidata-lineage', path]])),
    /is missing from the kings of Norway/,
  )
  await writeFile(path, 'not gzip')
  await assert.rejects(() => validateLineagePack(resource, new Map([['wikidata-lineage', path]])), /do not read/)
})

test('a pack with a broken link is refused', () => {
  const [tenure] = pack.tenures
  assert.match(lineagePackProblems({ ...pack, tenures: [{ ...tenure, person: 'Q1' }] })[0], /does not resolve/)
  assert.match(lineagePackProblems({ ...pack, license: 'unknown' })[0], /expected shape/)
})

test('the popes of 1073 to 1198 run unbroken from Gregory VII to Innocent III', () => {
  const holders = line('Q19546', 1073, 1198)
  const names = holders.map((holder) => holder.label)
  assert.ok(names.indexOf('Gregory VII') < names.indexOf('Urban II'))
  assert.ok(names.indexOf('Alexander III') < names.indexOf('Celestine III'))
  assert.equal(names.at(-1), 'Innocent III')
  assert.equal(holders.find((holder) => holder.label === 'Urban II').start.year, 1088)
  assert.deepEqual(realmOffices(pack, 'Q170174')[0], { id: 'Q19546', label: 'Pope', holders: officeSuccession(pack, 'Q19546').total })
})

test('Jerusalem starts with Godfrey, under the title he held', () => {
  const holders = line('Q693614', 1099, 1291)
  assert.equal(holders[0].label, 'Godfrey of Bouillon')
  assert.equal(holders[0].heldAs, 'Q2874492')
  assert.ok(holders.findIndex((holder) => holder.label === 'Baldwin IV of Jerusalem') > holders.findIndex((holder) => holder.label === 'Amalric I of Jerusalem'))
})

test('Norway runs from Harald Fairhair through the unions, and reviewed terms say so', () => {
  const holders = line('Q1294765', 866, 1401)
  assert.equal(holders[0].label, 'Harald Fairhair')
  const names = holders.map((holder) => holder.label)
  for (const [earlier, later] of [['Magnus the Good', 'Harald III of Norway'], ['Sverre of Norway', 'Haakon IV of Norway'], ['Haakon VI of Norway', 'Margaret I of Denmark']]) {
    assert.ok(names.indexOf(earlier) !== -1 && names.indexOf(earlier) < names.indexOf(later), `${earlier} before ${later}`)
  }
  assert.equal(pack.tenures.filter((tenure) => tenure.reviewed && tenure.office === 'Q1294765').length, 2)
  assert.equal(pack.tenures.filter((tenure) => tenure.reviewed).length, 3)
  // The realm the atlas draws and the present-day country both reach the same line.
  assert.equal(realmOffices(pack, 'Q2196956')[0].id, 'Q1294765')
  assert.equal(realmOffices(pack, 'Q20')[0].id, 'Q1294765')
})

test('a realm reads from its head of state, not the most crowded office', () => {
  for (const [realm, office] of [['Q142', /President of the (French )?Republic|President of France/u], ['Q159', /Russia|Emperor|President/u]]) {
    assert.match(realmOffices(pack, realm)[0].label, office, realm)
  }
  assert.ok(!/governor|consort/iu.test(realmOffices(pack, 'Q29')[0].label))
})

test('an open term reaches today, and a reign stated twice reads once', () => {
  assert.ok(line('Q19546', 2026, 2026).length >= 1, 'the pope of 2026')
  const holders = officeSuccession(pack, 'Q19546').holders
  assert.equal(new Set(holders.map((holder) => `${holder.id}|${holder.start?.year}`)).size, holders.length)
  const seen = Map.groupBy(pack.tenures, (tenure) => `${tenure.person}|${tenure.office}|${tenure.start?.year}`)
  const repeats = [...seen].filter(([key, tenures]) => !key.endsWith('undefined') && tenures.length > 1)
  assert.deepEqual(repeats, [])
})

test('years before the common era are astronomical from either source', () => {
  // Deioces, recorded by noble title: Wikidata's query service gives -0699, 700 BCE.
  const tenures = pack.tenures.filter((tenure) => tenure.start?.year < -500).map((tenure) => tenure.start.year)
  assert.ok(tenures.length > 0)
  assert.ok(tenures.every((year) => Number.isInteger(year)))
})

test('prototype names are not ids', () => {
  assert.equal(officeSuccession(pack, 'constructor'), null)
  assert.deepEqual(realmOffices(pack, 'constructor'), [])
  assert.equal(lineagePerson(pack, 'constructor'), null)
  assert.equal(lineagePerson(pack, '__proto__'), null)
})

test('a person reads with their dates, offices and family', () => {
  const haakon = lineagePerson(pack, 'Q316039')
  assert.equal(haakon.label, 'Haakon IV of Norway')
  assert.equal(haakon.offices[0].id, 'Q1294765')
  assert.ok(haakon.parents.some((parent) => parent.id === 'Q343084'), 'his father Haakon III')
  assert.ok(haakon.children.some((child) => child.id === 'Q334673'), 'his son Magnus VI')
  assert.equal(lineagePerson(pack, 'Q1'), null)
})

test('a term with no date is never given one, and an unknown office is no line', () => {
  const undated = pack.tenures.find((tenure) => !tenure.start && !tenure.end)
  const succession = officeSuccession(pack, undated.office)
  const holder = [...succession.holders, ...(succession.undatedHolders ?? [])].find((candidate) => candidate.id === undated.person)
  assert.ok(holder, 'undated holder is surfaced in succession or undatedHolders')
  assert.equal(holder.start, undefined)
  assert.equal(holder.end, undefined)
  assert.equal(officeSuccession(pack, 'Q1'), null)
})

test('a book graph maps onto the same edge kinds, each fact once', () => {
  const edges = lineageEdgesFromGraph({
    edges: [
      { from: 'bible:tipnr:Abraham', to: 'bible:tipnr:Isaac', kind: 'parent-of', evidence: [{ address: 'bible:osis:GEN.21.3' }] },
      { from: 'bible:tipnr:Isaac', to: 'bible:tipnr:Abraham', kind: 'child-of' },
      { from: 'bible:tipnr:Sarah', to: 'bible:tipnr:Abraham', kind: 'partner-of' },
      { from: 'bible:tipnr:Abraham', to: 'bible:tipnr:Sarah', kind: 'partner-of' },
      { from: 'bible:tipnr:Levi', to: 'bible:tipnr:Moses', kind: 'ancestor-of', disputed: true },
      { from: 'bible:tipnr:Moses', to: 'bible:tipnr:Joshua', kind: 'succeeded-by' },
      { from: 'bible:tipnr:Isaac', to: 'bible:tipnr:Canaan', kind: 'travels-to' },
    ],
  })
  assert.deepEqual(edges.map((edge) => [edge.kind, edge.subject, edge.object]), [
    ['parent-of', 'bible:tipnr:Abraham', 'bible:tipnr:Isaac'],
    ['partner-of', 'bible:tipnr:Abraham', 'bible:tipnr:Sarah'],
    ['ancestor-of', 'bible:tipnr:Levi', 'bible:tipnr:Moses'],
    ['succeeds', 'bible:tipnr:Joshua', 'bible:tipnr:Moses'],
  ])
  assert.equal(edges[2].disputed, true)
  assert.deepEqual(edges[0].evidence, [{ address: 'bible:osis:GEN.21.3' }])
})

test('the service answers from the installed pack, and honestly when it is not installed', async () => {
  const installed = {
    readActiveManifest: async () => ({ sourceVersion: '2026-10-31' }),
    readInstalledAsset: async () => ({ bytes }),
  }
  const service = new LineageService(installed, {})
  assert.equal((await service.realm('Q55502')).offices[0].label, 'King of Jerusalem')
  assert.equal((await service.succession('Q19546', { from: 1198, to: 1198 })).holders.some((holder) => holder.label === 'Innocent III'), true)
  assert.equal((await service.person('Q316039')).label, 'Haakon IV of Norway')

  const absent = new LineageService({ readActiveManifest: async () => null }, {})
  assert.deepEqual(await absent.realm('Q55502'), { realmId: 'Q55502', installed: false, offices: [] })
  assert.equal(await absent.succession('Q19546', {}), null)
})

test('personRealms gives the realms and years of the office asked for, or of all offices', () => {
  const pack = {
    realms: { Q1: { label: 'Venice' }, Q2: { label: 'Genoa' } },
    offices: { doge: { label: 'Doge of Venice', realms: { Q1: 'applies-to-jurisdiction' } }, captain: { label: 'Captain of Genoa', realms: { Q2: 'applies-to-jurisdiction' } } },
    people: { P: { label: 'Person' } },
    tenures: [
      { person: 'P', office: 'doge', start: { year: 1200, precision: 9 }, end: { year: 1210, precision: 9 } },
      { person: 'P', office: 'captain', start: { year: 1250, precision: 9 } },
      { person: 'P', office: 'captain' },
    ],
  }
  assert.deepEqual(personRealms(pack, 'P', 'doge'), { realm: 'Venice', wikidataIds: ['Q1'], year: 1205, from: 1200, to: 1210 })
  assert.deepEqual(personRealms(pack, 'P'), { realm: 'Venice', wikidataIds: ['Q1', 'Q2'], year: 1205, from: 1200, to: 1250 })
  assert.equal(personRealms(pack, 'Nobody'), null)
})

test('builder hygiene helpers resolve fallback labels, filter subordinate noise, and preserve sovereign offices', () => {
  assert.equal(hasLatinLetters('Jacques Chirac'), true)
  assert.equal(hasLatinLetters('ዣክ ሺራክ'), false)
  assert.equal(isCleanLatinLabel('Jacques Chirac'), true)
  assert.equal(isCleanLatinLabel('ʻAnaseini Takipō'), true, 'preserves genuine Hawaiian okina')
  assert.equal(isCleanLatinLabel('Iqbāl al-Dawla ʿAlī'), true, 'preserves scholarly Latin transliteration')
  assert.equal(isCleanLatinLabel('ዣክ ሺራክ'), false, 'rejects Ethiopic')
  assert.equal(isCleanLatinLabel('محسنؑ ابنِ علیؑ Mohsinؑ ibn Aliؑ'), false, 'rejects Arabic+Latin mixed contamination')
  assert.equal(isCleanLatinLabel('Фридрих II фон Хаген-Бушфелд'), false, 'rejects Cyrillic+Roman numeral')
  assert.equal(isCleanLatinLabel('Staryja Hramykі'), false, 'rejects trailing Cyrillic i')
  assert.equal(isCleanLatinLabel('Q2105'), false, 'rejects raw QID')

  assert.equal(pickLabel({ en: { value: 'Monarch of Norway' }, fr: { value: 'Roi de Norvège' } }), 'Monarch of Norway')
  assert.equal(
    pickLabel({ en: { value: 'ዣክ ሺራክ' }, mul: { value: 'Jacques Chirac' } }, { enwiki: { title: 'Jacques Chirac' } }),
    'Jacques Chirac',
    'rejects vandalized non-Latin en label in favor of clean enwiki',
  )
  assert.equal(
    pickLabel({ en: { value: 'ዣክ ሺራክ' }, mul: { value: 'Jacques Chirac' } }),
    'Jacques Chirac',
    'falls back to clean mul when en is non-Latin and no enwiki is passed',
  )
  assert.equal(
    pickLabel({ zh: { value: '贡萨洛·科尔多瓦' } }, { enwiki: { title: 'Gonzalo Córdova (disambiguation)' } }),
    'Gonzalo Córdova',
    'strips trailing (disambiguation) from enwiki fallback',
  )
  assert.equal(pickLabel({ nb: { value: 'tlatoani av Tlatelolco' }, fr: { value: 'tlatoani de Tlatelolco' } }), 'tlatoani av Tlatelolco')
  assert.equal(pickLabel({ fr: { value: 'gouverneur du Mont Olympe' } }), 'gouverneur du Mont Olympe')
  assert.equal(pickLabel({ ru: { value: 'председатель' }, et: { value: 'Eesti NSV Ülemnõukogu esimees' } }), 'Eesti NSV Ülemnõukogu esimees')
  assert.equal(pickLabel({ ru: { value: 'князь Туровский' } }), 'князь Туровский')
  assert.equal(pickLabel({ en: { value: '686' }, lt: { value: '686 m.' } }, { enwiki: { title: '686' } }), '686')
  assert.equal(pickLabel({}), null)

  for (const noise of [
    'President of Spain\'s Olympic Comitee',
    'Olympic Committee Chair',
    'Governor of the Central Bank of Norway',
    'president of Sveriges Riksbank',
    'Queen Consort of Norway',
    'Prince Consort',
    'Empress Consort of Austria',
    'Consort of Aragon',
    'Roman Catholic Archbishop of Trier',
    'Roman Catholic Bishop of Lübeck',
    'Grand Master of the Legion of Honour',
    'Captain General of the 5th Military Region',
    'king emeritus of Spain',
    'Governor-general of Norway',
    'Viceroy of Peru',
    'gouverneur du Mont Olympe',
    'gouverneur militaire de Lille',
    'Presidente de la Federación Catalana de Atletismo',
    'President de la Federació Catalana de Rugbi',
    'President de l\'Associació d\'Editors del País Valencià',
  ]) {
    assert.equal(SUBORDINATE_RE.test(noise), true, `expected subordinate: ${noise}`)
  }

  for (const sovereign of [
    'Monarch of Norway',
    'King of France',
    'Roman emperor',
    'Pope',
    'Doge of Venice',
    'Shogun',
    'Prime Minister of Norway',
    'President of the United States',
    'Supreme Director of Chile',
  ]) {
    assert.equal(SUBORDINATE_RE.test(sovereign), false, `expected sovereign: ${sovereign}`)
  }

  // digest() picks earliest P580 start qualifier and rejects non-Earth P625 globes.
  const ruler = digest({
    lastrevid: 42,
    labels: { nb: { value: 'Harald Hårfagre' } },
    claims: {
      P39: [{
        rank: 'normal',
        mainsnak: { datavalue: { value: { id: 'Q1294765' } } },
        qualifiers: {
          P580: [
            { datavalue: { value: { time: '+0924-00-00T00:00:00Z', precision: 9 } } },
            { datavalue: { value: { time: '+0872-00-00T00:00:00Z', precision: 9 } } },
          ],
          P582: [{ datavalue: { value: { time: '+0930-00-00T00:00:00Z', precision: 9 } } }],
        },
      }],
    },
  })
  assert.equal(ruler.label, 'Harald Hårfagre')
  assert.equal(ruler.positions[0].start.time, '+0872-00-00T00:00:00Z')

  const mars = digest({
    lastrevid: 43,
    labels: { en: { value: 'Olympus Mons' } },
    claims: {
      P625: [{ rank: 'normal', mainsnak: { datavalue: { value: { longitude: -133.8, latitude: 18.65, globe: 'http://www.wikidata.org/entity/Q111' } } } }],
    },
  })
  assert.equal(mars.point, undefined)

  // dedupeTenures prefers bounded span over unbounded duplicate at the same start year.
  const merged = dedupeTenures([
    { person: 'Q34417', office: 'Q18810062', start: { year: 1554, precision: 11 } },
    { person: 'Q34417', office: 'Q18810062', start: { year: 1554, precision: 11 }, end: { year: 1558, precision: 11 }, heldAs: 'Q111513255' },
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].end.year, 1558)

  // applyPackHygiene wires Norway's 5 realms, SAME_OFFICE merges, fallback labels, and P19/P20 places.
  const cleaned = applyPackHygiene(
    {
      schemaVersion: 1,
      license: 'CC0-1.0',
      realms: { Q20: { label: 'Norway', start: 900 }, Q179876: { label: 'Kingdom of England' } },
      offices: {
        Q1294765: { label: 'Monarch of Norway', revision: 1, realms: { Q20: 'office-of-head-of-state' } },
        Q18810062: { label: 'Monarch of England', revision: 2, realms: { Q179876: 'applies-to-jurisdiction' } },
        Q111513255: { label: 'King of England (jure uxoris)', revision: 3, realms: { Q179876: 'applies-to-jurisdiction' } },
        Q65962602: { label: 'Q65962602', revision: 4, realms: { Q20: 'applies-to-jurisdiction' } },
      },
      houses: {},
      people: {
        Q206123: { revision: 10, label: 'Harald Fairhair' },
        Q129987: { revision: 11, label: 'William III of England' },
      },
      tenures: [
        { person: 'Q206123', office: 'Q1294765', start: { year: 924, precision: 9 }, end: { year: 930, precision: 9 } },
        { person: 'Q129987', office: 'Q111513255', start: { year: 1689, precision: 11 }, end: { year: 1694, precision: 11 } },
        { person: 'Q129987', office: 'Q18810062', start: { year: 1694, precision: 11 }, end: { year: 1702, precision: 11 } },
        { person: 'Q206123', office: 'Q65962602', start: { year: 925, precision: 9 } },
      ],
      edges: [],
    },
    {
      officeLabels: { Q65962602: { label: 'gouverneur du Mont Olympe', revision: 44 } },
      personPlaces: { Q206123: { birthplace: 'Q50619', deathplace: 'Q483902' } },
      placeEntities: {
        Q50619: { label: 'Vestfold', revision: 50, point: [10.22, 59.31] },
        Q483902: { label: 'Karmøy Municipality', revision: 51, point: [5.25, 59.25] },
        Q999999: { label: 'Unused Place', revision: 52, point: [0, 0] },
      },
    },
  )
  assert.deepEqual(lineagePackProblems(cleaned), [])
  assert.equal(cleaned.realms.Q20.start, 872)
  assert.deepEqual(Object.keys(cleaned.offices.Q1294765.realms).sort(), ['Q20', 'Q2196956', 'Q62589', 'Q62623', 'Q62651'])
  assert.equal(cleaned.offices.Q111513255, undefined)
  assert.equal(cleaned.offices.Q65962602.label, 'gouverneur du Mont Olympe')
  assert.equal(cleaned.offices.Q65962602.subordinate, true)
  assert.deepEqual(cleaned.people.Q206123.birthplace, { id: 'Q50619', label: 'Vestfold' })
  assert.deepEqual(cleaned.people.Q206123.deathplace, { id: 'Q483902', label: 'Karmøy Municipality' })
  assert.equal(cleaned.places.Q999999, undefined, 'unused places are pruned')
  assert.ok(SAME_OFFICE.get('Q111513255') === 'Q18810062')
})

test('the rebuilt 2026-12-28 pack carries Wave C1 places/coordinates and Wave C2 hygiene', async (context) => {
  const rebuiltBytes = readFileSync(REBUILT_PACK_URL)
  const rebuilt = JSON.parse(gunzipSync(rebuiltBytes).toString('utf8'))
  assert.deepEqual(lineagePackProblems(rebuilt), [])
  assert.equal(rebuilt.schemaVersion, 1)
  assert.equal(rebuilt.license, 'CC0-1.0')

  // Zero raw-QID office labels remain.
  const rawOffices = Object.entries(rebuilt.offices).filter(([, office]) => /^Q\d+$/u.test(office.label))
  assert.deepEqual(rawOffices, [])

  // Reviewed SAME_OFFICE duplicates are merged cleanly without duplicate tenures.
  for (const mergedId of ['Q111513255', 'Q124086099', 'Q115148541']) {
    assert.equal(rebuilt.offices[mergedId], undefined, `${mergedId} merged into canonical office`)
  }
  const william = rebuilt.tenures.filter((tenure) => tenure.person === 'Q129987' && tenure.office === 'Q18810062')
  assert.ok(william.some((tenure) => tenure.start?.year === 1689 && tenure.heldAs === 'Q111513255'))
  assert.ok(william.some((tenure) => tenure.start?.year === 1694))
  const seen = Map.groupBy(rebuilt.tenures, (tenure) => `${tenure.person}|${tenure.office}|${tenure.start?.year}`)
  const repeats = [...seen].filter(([key, tenures]) => !key.endsWith('undefined') && tenures.length > 1)
  assert.deepEqual(repeats, [])

  // Expanded SUBORDINATE_RE flags non-sovereign noise offices while preserving sovereign crowns.
  for (const noiseId of ['Q44438270', 'Q94634688', 'Q76506228', 'Q20856048', 'Q106102639', 'Q97578170', 'Q65962602']) {
    assert.equal(rebuilt.offices[noiseId]?.subordinate, true, `${noiseId} should be subordinate`)
  }
  for (const sovereignId of ['Q1294765', 'Q18384454', 'Q842606', 'Q19546']) {
    assert.equal(rebuilt.offices[sovereignId]?.subordinate, undefined, `${sovereignId} must remain sovereign`)
  }

  // Norway Viking Age continuity: Monarch of Norway linked to all 5 historical realms and Q20 starts at 872 CE.
  for (const realmId of ['Q20', 'Q2196956', 'Q62623', 'Q62651', 'Q62589']) {
    assert.ok(rebuilt.offices.Q1294765.realms[realmId], `Q1294765 linked to ${realmId}`)
  }
  assert.equal(rebuilt.realms.Q20.start, 872)
  assert.equal(rebuilt.realms.Q2196956.start, 872)

  // All 3 reviewed succession lines still validate end-to-end.
  const folder = await mkdtemp(join(tmpdir(), 'study-lineage-rebuilt-'))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'rebuilt.json.gz')
  await writeFile(path, rebuiltBytes)
  const rebuiltResource = {
    ...resource,
    validator: {
      ...resource.validator,
      people: Object.keys(rebuilt.people).length,
      tenures: rebuilt.tenures.length,
      edges: rebuilt.edges.length,
    },
  }
  await validateLineagePack(rebuiltResource, new Map([['wikidata-lineage', path]]))

  // Wave C1: P19/P20 biographical places + valid Earth coordinates.
  const placeEntries = Object.entries(rebuilt.places ?? {})
  assert.ok(placeEntries.length > 5000, `expected >5000 resolved places, got ${placeEntries.length}`)
  for (const [id, place] of placeEntries) {
    assert.ok(place.label && !/^Q\d+$/u.test(place.label), `place ${id} has human label`)
    if (place.point) {
      const [lon, lat] = place.point
      assert.ok(Number.isFinite(lon) && lon >= -180 && lon <= 180, `${id} lon in bounds`)
      assert.ok(Number.isFinite(lat) && lat >= -90 && lat <= 90, `${id} lat in bounds`)
    }
  }

  const checkPlace = (personId, field, expectedPattern) => {
    const ref = rebuilt.people[personId]?.[field]
    assert.ok(ref?.id && ref?.label, `${personId} has ${field}`)
    assert.match(ref.label, expectedPattern, `${personId}.${field} label`)
    const place = rebuilt.places[ref.id]
    assert.ok(Array.isArray(place?.point) && place.point.length === 2, `${personId}.${field} (${ref.label}) has coordinates`)
  }
  checkPlace('Q737533', 'birthplace', /Fontainebleau/u)
  checkPlace('Q737533', 'deathplace', /Saint-Germain-en-Laye/u)
  checkPlace('Q203647', 'deathplace', /Stamford Bridge/u)
  checkPlace('Q208331', 'deathplace', /Stiklestad/u)
  checkPlace('Q316039', 'deathplace', /Bishop's Palace|Kirkwall|Orkney/u)
  checkPlace('Q206123', 'birthplace', /Vestfold/u)
  checkPlace('Q206123', 'deathplace', /Karmøy|Rogaland/u)
  checkPlace('Q331755', 'deathplace', /Bergen/u)
  checkPlace('Q1405', 'birthplace', /Rome/u)
  checkPlace('Q1405', 'deathplace', /Nola/u)

  // Non-Latin / vandalized Wikidata labels cleaned up across people, offices, houses, and places.
  assert.equal(rebuilt.people.Q2105.label, 'Jacques Chirac')
  assert.equal(rebuilt.people.Q6294.label, 'Hillary Clinton')
  assert.equal(rebuilt.people.Q1015395.label, 'Gonzalo Córdova')
  assert.equal(rebuilt.people.Q243872.label, 'Zwentibold')
  assert.equal(rebuilt.people.Q182276.label, 'Benito Juárez')
  assert.equal(rebuilt.offices.Q878256.label, 'President of Yemen')
  assert.equal(rebuilt.houses.Q124032342.label, 'Ascania-Brandenburg')
  assert.equal(rebuilt.places.Q3918575.label, 'Staryja Hramyki')

  // Zero non-Latin / vandalized labels remain on French, European, Nordic, or US heads of state,
  // and zero people with an enwiki sitelink remain non-Latin.
  const majorOffices = [
    'Q191954', 'Q5373953', 'Q3439814', 'Q18384454', 'Q22923081',
    'Q1294765', 'Q1268572', 'Q18341329', 'Q18810062', 'Q9134365',
    'Q3847454', 'Q25223', 'Q157740', 'Q501503', 'Q332711', 'Q271148', 'Q11696', 'Q19546',
  ]
  for (const officeId of majorOffices) {
    for (const tenure of rebuilt.tenures.filter((item) => item.office === officeId)) {
      const person = rebuilt.people[tenure.person]
      assert.equal(
        isCleanLatinLabel(person.label),
        true,
        `${officeId} holder ${tenure.person} (${person.label}) must have a clean Latin label`,
      )
    }
  }
  const nonLatinWithEnwiki = Object.entries(rebuilt.people).filter(([, person]) => !isCleanLatinLabel(person.label) && person.enwiki)
  assert.deepEqual(nonLatinWithEnwiki, [], 'every person with an enwiki sitelink resolves to a clean Latin label')
})
