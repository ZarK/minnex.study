// Wave 1B Lineage & Atlas/Corpus integration overhaul tests:
// precision-aware life validation, realm selection + reign midpoint, bridged office Descent,
// honest office spans, compact era-banded layout + undated shelf, branch isolation, editorial
// house palette, and ruler-to-corpus + capital promotion on Atlas realm cards.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  dateBounds,
  isImpossibleLife,
  officeHolders,
  officeSuccession,
  personRealms,
  treeRecord,
} = await import('../server/lineage/lineage-pack.mjs')
const { bookPeopleOfItem, indexBookPeople } = await import('../server/lineage/lineage-people.mjs')
const { LineageService } = await import('../server/lineage/lineage-service.mjs')
const { releaseResourceCatalog } = await import('../server/resource-catalog.mjs')
const {
  FAMILY_CARD_HEIGHT,
  FAMILY_CARD_WIDTH,
  formatOfficeSpan,
  layoutFamily,
  tenureYear,
} = await import('../src/domain/lineage.ts')
const {
  branchIds,
  lifeText,
  placeGraph,
  reignText,
} = await import('../src/domain/lineage-graph.ts')
const { formatHistoricalYear } = await import('../src/components/atlas/world/year-format.ts')
const { mapObjectKeyFacts } = await import('../src/components/atlas/world/cards/feature-card-model.ts')

const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
const pack = JSON.parse(gunzipSync(bytes).toString('utf8'))

const date = (year, precision = 9) => ({ year, precision })

test('precision-aware life validation fixes Bahram Chobin and pack-wide coarse-precision false positives', () => {
  // Century bounds (precision 7) for CE and astronomical BCE.
  assert.deepEqual(dateBounds(date(600, 7)), { min: 501, max: 600 })
  assert.deepEqual(dateBounds(date(1001, 7)), { min: 1001, max: 1100 })
  assert.deepEqual(dateBounds(date(0, 7)), { min: -99, max: 0 })
  assert.deepEqual(dateBounds(date(-300, 7)), { min: -399, max: -300 })
  // Decade bounds (precision 8).
  assert.deepEqual(dateBounds(date(1595, 8)), { min: 1590, max: 1599 })
  assert.deepEqual(dateBounds(date(1320, 8)), { min: 1320, max: 1329 })

  // Bahram Chobin: born 6th c. (year 600, prec 7), died 592 (prec 9).
  const bahram = treeRecord(pack, 'Q311283')
  assert.equal(bahram.dateIssue, undefined)
  assert.deepEqual(bahram.born, { year: 600, precision: 7 })
  assert.deepEqual(bahram.died, { year: 592, precision: 9 })
  assert.equal(lifeText(bahram.born, bahram.died, formatHistoricalYear), '6th c. CE to 592 CE')

  // BCE coarse century: Sisygambis (born 4th c. BCE, died 323 BCE) and Consort Fu (born 1st c. BCE, died 2 BCE).
  assert.equal(treeRecord(pack, 'Q242340').dateIssue, undefined)
  assert.equal(lifeText(date(-300, 7), date(-322, 9), formatHistoricalYear), '4th c. BCE to 323 BCE')
  assert.equal(treeRecord(pack, 'Q1079615').dateIssue, undefined)

  // Genuine contradictions are still rejected by treeRecord() / isImpossibleLife(), while
  // the reconciled lineage pack itself cleans all strictly impossible individual lifespans.
  assert.equal(isImpossibleLife(date(2014, 9), date(1082, 11)), true)
  assert.equal(lifeText(date(558, 9), date(-399, 7), formatHistoricalYear), null)
  const syntheticBrokenPack = {
    people: {
      Q_BROKEN_1: { label: 'Broken Life 1', born: date(2014, 9), died: date(1082, 11) },
      Q_BROKEN_2: { label: 'Broken Life 2', born: date(558, 9), died: date(-399, 7) },
    },
    houses: {},
    offices: {},
    tenures: [],
    edges: [],
  }
  assert.ok(treeRecord(syntheticBrokenPack, 'Q_BROKEN_1').dateIssue)
  assert.ok(treeRecord(syntheticBrokenPack, 'Q_BROKEN_2').dateIssue)

  // Pack-wide impossible-date issues are reconciled to 0 in the 2027-01-01 lineage pack.
  let totalIssues = 0
  for (const id of Object.keys(pack.people)) {
    const rec = treeRecord(pack, id)
    if (rec.dateIssue) totalIssues += 1
  }
  assert.equal(totalIssues, 0, `expected 0 genuine date issues pack-wide after reconciliation, got ${totalIssues}`)
})

test('personRealms picks the era-overlapping / citizenOf realm and reign midpoint instead of alphabetical realmIds[0]', () => {
  const cambyses = personRealms(pack, 'Q182483', 'Q938153')
  assert.equal(cambyses.realm, 'Achaemenid Empire')
  assert.equal(cambyses.wikidataIds[0], 'Q389688')
  assert.equal(cambyses.from, -529)
  assert.equal(cambyses.to, -521)
  assert.equal(cambyses.year, -525, 'reign midpoint 526 BCE (-525 astronomical)')
  assert.equal(tenureYear({ start: date(-529), end: date(-521) }), -525)

  const kavad = personRealms(pack, 'Q244071', 'Q938153')
  assert.equal(kavad.realm, 'Sasanian Empire')
  assert.equal(kavad.wikidataIds[0], 'Q83891')

  const musa = personRealms(pack, 'Q467466', 'Q938153')
  assert.equal(musa.realm, 'Parthian Empire')
  assert.equal(musa.wikidataIds[0], 'Q1986139')
})

test('officeHolders bridges dynasties with tagged non-holders and attaches office reign spans', () => {
  const page = officeHolders(pack, 'Q938153', {}, 0, 40)
  assert.equal(page.total, 22)
  const byId = new Map(page.people.map((person) => [person.id, person]))

  // Surgical bridges connect Achaemenids (Atossa) and Sasanians (Hormizd IV, Gordiya -> Bahram Chobin).
  assert.equal(byId.get('Q233359')?.bridging, true, 'Atossa bridges Cyrus and Darius I')
  assert.equal(byId.get('Q315902')?.bridging, true, 'Hormizd IV bridges Khosrow I and Khosrow II')
  assert.equal(byId.get('Q5950714')?.bridging, true, 'Gordiya bridges Bahram Chobin and Khosrow II')

  // Holders carry combined reign spans and are not marked bridging.
  const cambyses = byId.get('Q182483')
  assert.equal(cambyses.bridging, undefined)
  assert.equal(cambyses.reign.start.year, -529)
  assert.equal(cambyses.reign.end.year, -521)
  assert.equal(reignText(cambyses.reign, formatHistoricalYear), '530–522 BCE')

  // Large paged offices keep exact holder paging without skipping holders across pages.
  const romePage0 = officeHolders(pack, 'Q842606', {}, 0, 40)
  const romePage1 = officeHolders(pack, 'Q842606', {}, 40, 40)
  const holders0 = romePage0.people.filter((person) => !person.bridging).map((person) => person.id)
  const holders1 = romePage1.people.filter((person) => !person.bridging).map((person) => person.id)
  assert.equal(holders0.length, 40)
  assert.equal(holders1.length, 40)
  assert.equal(holders0.filter((id) => holders1.includes(id)).length, 0, 'no overlap between holder pages')
})

test('formatOfficeSpan reports undated tenures honestly and officeSuccession quarantines them', () => {
  const kingOfKings = officeSuccession(pack, 'Q938153')
  assert.equal(kingOfKings.holders.length, 15, 'dated tenures stay in chronological holders[]')
  assert.equal(kingOfKings.undatedHolders.length, 8, 'undated tenures quarantine into undatedHolders[]')
  assert.equal(kingOfKings.total, 23, 'total accounts for dated + undated tenures')
  const combinedSpan = formatOfficeSpan(
    { holders: [...kingOfKings.holders, ...kingOfKings.undatedHolders] },
    {},
    formatHistoricalYear,
  )
  assert.match(combinedSpan, /23 holders/)
  assert.match(combinedSpan, /559 BCE–531 CE/)
  assert.match(combinedSpan, /\+8 undated/)

  const fullyDated = {
    holders: [
      { id: 'A', label: 'A', start: date(1000), end: date(1020), houses: [] },
      { id: 'B', label: 'B', start: date(1020), end: date(1040), houses: [] },
    ],
  }
  assert.equal(formatOfficeSpan(fullyDated, {}, formatHistoricalYear), '2 holders · 1000–1040 CE · Incomplete in places (Wikidata)')

  const allUndated = { holders: [{ id: 'U', label: 'U', houses: [] }] }
  assert.equal(formatOfficeSpan(allUndated, {}, formatHistoricalYear), '1 holder · Dates not recorded · Incomplete in places (Wikidata)')
})

test('era-banded layout shrinks Descent canvas area by >50%, keeps zero overlaps, and places undated nodes on a bottom shelf', () => {
  assert.ok(FAMILY_CARD_WIDTH >= 208 && FAMILY_CARD_HEIGHT >= 68, 'widened readable cards')

  const baselines = [
    ['Q938153', 6_328_280],
    ['Q693614', 11_806_704],
    ['Q18810062', 12_384_344],
    ['Q842606', 7_200_816],
  ]
  for (const [officeId, oldArea] of baselines) {
    const page = officeHolders(pack, officeId, {}, 0, 40)
    const placed = placeGraph(new Map(page.people.map((person) => [person.id, person])))
    const area = placed.width * placed.height
    const reduction = 1 - area / oldArea
    assert.ok(reduction > 0.5, `${officeId}: expected >50% area reduction, got ${Math.round(reduction * 100)}% (${placed.width}x${placed.height})`)
    // Verify zero overlapping cards.
    for (let i = 0; i < placed.people.length; i += 1) {
      for (let j = i + 1; j < placed.people.length; j += 1) {
        const a = placed.people[i]
        const b = placed.people[j]
        const overlapsX = Math.abs(a.x - b.x) < FAMILY_CARD_WIDTH
        const overlapsY = Math.abs(a.y - b.y) < FAMILY_CARD_HEIGHT
        assert.ok(!(overlapsX && overlapsY), `${officeId}: overlap between ${a.record.label} and ${b.record.label}`)
      }
    }
  }

  // Bahram Chobin sits in the Sasanian era alongside Khosrow II, never floating at top-right y = 0.
  const kingPage = officeHolders(pack, 'Q938153', {}, 0, 40)
  const kingGraph = placeGraph(new Map(kingPage.people.map((person) => [person.id, person])))
  const bahram = kingGraph.people.find((person) => person.record.id === 'Q311283')
  const khosrow2 = kingGraph.people.find((person) => person.record.id === 'Q212732')
  const cyrus = kingGraph.people.find((person) => person.record.id === 'Q8423')
  assert.ok(bahram.y > cyrus.y + 1000, 'Bahram sits in late antiquity, not beside Cyrus at y = 0')
  assert.equal(bahram.y, khosrow2.y, 'Bahram aligns with contemporary Khosrow II via Gordiya')

  // Truly undated singletons go on a tidy horizontal shelf below all dated bands (never x = Infinity, y = 0).
  const mixed = layoutFamily({
    people: [
      { id: 'd1', label: 'Dated 1', born: 500, houses: [], ruled: true },
      { id: 'd2', label: 'Dated 2', born: 530, houses: [], ruled: true },
      { id: 'u1', label: 'Undated 1', houses: [], ruled: false },
      { id: 'u2', label: 'Undated 2', houses: [], ruled: false },
    ],
    edges: [{ kind: 'parent-of', subject: 'd1', object: 'd2' }],
  })
  const at = new Map(mixed.people.map((person) => [person.id, person]))
  assert.ok(Number.isFinite(at.get('u1').x) && at.get('u1').x >= 0)
  assert.ok(at.get('u1').y > at.get('d2').y, 'undated shelf sits strictly below dated bands')
  assert.equal(at.get('u1').y, at.get('u2').y, 'undated singletons align horizontally on the shelf')
  assert.ok(at.get('u2').x > at.get('u1').x)
  assert.equal(mixed.undatedY, at.get('u1').y)
})

test('branchIds isolates ancestors, descendants, and partners of the focused person while excluding unrelated lines', () => {
  const rec = (id, extra = {}) => ({ id, label: id, houses: [], ruled: false, parents: [], children: [], partners: [], ...extra })
  const records = new Map([
    rec('gp', { children: ['p1', 'uncle'] }),
    rec('p1', { parents: ['gp'], partners: ['sp'], children: ['focus'] }),
    rec('sp', { partners: ['p1'], children: ['focus'] }),
    rec('uncle', { parents: ['gp'] }),
    rec('focus', { parents: ['p1', 'sp'], partners: ['mate'], children: ['kid'] }),
    rec('mate', { partners: ['focus'], children: ['kid'] }),
    rec('kid', { parents: ['focus', 'mate'] }),
    rec('stranger', {}),
  ].map((entry) => [entry.id, entry]))

  const branch = branchIds(records, 'focus')
  assert.deepEqual([...branch].sort(), ['focus', 'gp', 'kid', 'mate', 'p1', 'sp'])
  assert.equal(branch.has('uncle'), false)
  assert.equal(branch.has('stranger'), false)
  assert.equal(branchIds(records, 'missing').size, 0)
})

test('corpus book hits carry passage counts and attach to active rulers in LineageService.rulers()', async () => {
  const cambysesRefs = Array.from({ length: 296 }, (_, index) => ({ address: `p:${index}` }))
  const mockGraph = {
    nodes: [
      {
        id: 'an-egyptian-princess:person:cambyses',
        kind: 'person',
        label: 'Cambyses',
        workId: 'an-egyptian-princess',
        authorityIds: ['wikidata:Q182483'],
        corpusRefs: cambysesRefs,
      },
      {
        id: 'herodotus:person:cambyses',
        kind: 'person',
        label: 'Cambyses II',
        workId: 'herodotus',
        authorityIds: ['wikidata:Q182483'],
        corpusRefs: [{ address: 'h:1' }, { address: 'h:2' }],
      },
    ],
    edges: [],
  }
  const index = indexBookPeople([{ corpusId: 'historical-literature', graph: mockGraph }])
  const hits = bookPeopleOfItem(index, 'Q182483')
  assert.equal(hits.length, 2, 'preserves all linked books, not just the first')
  assert.deepEqual(hits[0], {
    id: 'an-egyptian-princess:person:cambyses',
    label: 'Cambyses',
    workId: 'an-egyptian-princess',
    passages: 296,
  })
  assert.equal(hits[1].passages, 2)

  // LineageService.rulers attaches book hits to Cambyses II in 526 BCE (-525).
  const resourceStore = {
    readActiveManifest: async () => ({ sourceVersion: '2026-10-31' }),
    readInstalledAsset: async () => ({ bytes }),
  }
  const graphService = {
    corpusGraph: async (corpusId) => (corpusId === 'historical-literature' ? mockGraph : { nodes: [], edges: [] }),
  }
  const service = new LineageService(resourceStore, graphService)
  const result = await service.rulers({ id: 'Q389688', names: ['Achaemenid Empire'] }, -525)
  const ruler = result.rulers.find((candidate) => candidate.id === 'Q182483')
  assert.ok(ruler, 'Cambyses II ruled Achaemenid Empire in 526 BCE')
  assert.equal(ruler.books.length, 2)
  assert.equal(ruler.books[0].passages, 296)
  assert.equal(ruler.books[0].workId, 'an-egyptian-princess')
})

test('mapObjectKeyFacts promotes active Capital(s) cleanly on realm cards', () => {
  const realmWithOneCapital = {
    id: 'territory:283',
    kind: 'territory',
    name: 'Achaemenid Empire',
    description: 'Historical realm',
    areaSqKm: 5_500_000,
    related: {
      places: [
        { id: 'settlement:pasargadae', name: 'Pasargadae', kind: 'settlement', role: 'Capital' },
        { id: 'settlement:memphis', name: 'Memphis', kind: 'settlement', role: null },
      ],
    },
  }
  const oneFacts = mapObjectKeyFacts(realmWithOneCapital)
  assert.equal(oneFacts[0].label, 'Area')
  assert.deepEqual(oneFacts[1], {
    label: 'Capital',
    value: 'Pasargadae',
    items: [{ id: 'settlement:pasargadae', name: 'Pasargadae', kind: 'settlement', role: 'Capital' }],
  })

  const realmWithMultipleCapitals = {
    id: 'territory:283',
    kind: 'territory',
    name: 'Achaemenid Empire',
    description: 'Historical realm',
    areaSqKm: 5_500_000,
    related: {
      places: [
        { id: 'settlement:pasargadae', name: 'Pasargadae', kind: 'settlement', role: 'Capital' },
        { id: 'settlement:susa', name: 'Susa', kind: 'settlement', role: 'Capital' },
        { id: 'settlement:babylon', name: 'Babylon', kind: 'settlement', role: 'Capital' },
      ],
    },
  }
  const multiFacts = mapObjectKeyFacts(realmWithMultipleCapitals)
  assert.equal(multiFacts[1].label, 'Capitals')
  assert.equal(multiFacts[1].value, 'Pasargadae, Susa, Babylon')
  assert.equal(multiFacts[1].items.length, 3)

  // Also works when capital data arrives via detail.capitals.
  const realmWithDirectCapitals = {
    id: 'territory:10',
    kind: 'territory',
    name: 'Test Realm',
    description: 'Historical realm',
    capitals: [{ name: 'Ecbatana' }],
  }
  assert.deepEqual(mapObjectKeyFacts(realmWithDirectCapitals), [{ label: 'Capital', value: 'Ecbatana' }])
})

test('UI modules satisfy palette, zoom floor, toolbar, selection sync, and Atlas/Corpus integration contracts', async () => {
  const [houseMark, graphView, expansionCapsule, personCard, workspace, recordedRulers] = await Promise.all([
    readFile(new URL('../src/components/lineage/HouseMark.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/LineageGraph.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/ExpansionCapsule.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/GraphPersonCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/screens/LineageWorkspace.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/atlas/world/RecordedRulers.tsx', import.meta.url), 'utf8'),
  ])

  // Expanded >= 10 distinct house colors.
  const colours = [...houseMark.matchAll(/#[0-9a-fA-F]{6}/gu)].map((match) => match[0].toLowerCase())
  assert.ok(new Set(colours).size >= 10, `expected >= 10 distinct house colors, got ${new Set(colours).size}`)

  // Descent zoom floor, unified atlas toolbar controls, honest expansion capsule, house accent bar, inline legend, and per-node collapse.
  assert.match(graphView, /MIN_INITIAL_ZOOM\s*=\s*0\.65/)
  assert.match(graphView, /<ExpansionCapsule\b/)
  assert.match(expansionCapsule, /\+1 gen/)
  assert.match(expansionCapsule, /Expand branch/)
  assert.match(expansionCapsule, /Collapse to start/)
  assert.match(graphView, /Focus branch/)
  assert.match(graphView, /Showing branch of/)
  assert.match(graphView, /Fit all/)
  assert.match(graphView, /w-\[3\.5px\]/)
  assert.match(graphView, /Collapse expanded relatives/)

  // Selection sync + full-height Descent container + Succession house badges + unified reign/books panel.
  assert.match(workspace, /min-h-0 flex-1 min-h-\[34rem\]/)
  assert.match(workspace, /officeId=\{office\}/)
  assert.match(workspace, /Explore reign on map/)
  assert.match(workspace, /Show book mentions on map/)
  assert.match(workspace, /Houses in succession/)
  assert.ok(!workspace.includes('useGraphSelection(`office|'), 'office Descent syncs route.lineagePerson instead of separate local state')

  // GraphPersonCard passes officeId, uses unified Explore reign on map, and lists all books.
  assert.match(personCard, /fetchPersonOnMap\(record\.id,\s*activeOfficeId/)
  assert.match(personCard, /Explore reign on map/)
  assert.match(personCard, /books\.map\(/)
  assert.match(personCard, /Show book mentions on map/)

  // RecordedRulers surfaces In your books, Read passages, and Open in Descent.
  assert.match(recordedRulers, /In your books/)
  assert.match(recordedRulers, /Read passages/)
  assert.match(recordedRulers, /Open in Descent/)
})
