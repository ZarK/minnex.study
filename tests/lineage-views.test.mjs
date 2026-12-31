// The Lineage views over small pinned records from the Wikidata pack: who ruled in a year, the
// family around an office, the route, and the layout that draws it.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

import { houseMarks, layoutFamily, tenureLabel, tenureYear, FAMILY_CARD_HEIGHT, FAMILY_CARD_WIDTH } from '../src/domain/lineage.ts'
import { findOffices, officeFamily, personFamily, rulersAt } from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { parseAppRoute, serializeAppRoute } from '../src/screens/app-routes.ts'

const tsModuleUrl = import.meta.resolve('typescript')
const tsxLoader = `
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from ${JSON.stringify(tsModuleUrl)}

const STUB_PREFIX = 'data:text/javascript,'
function stub(source) {
  return { url: STUB_PREFIX + encodeURIComponent(source), shortCircuit: true }
}

function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.css')) return stub('export default {}')
  if (specifier.endsWith('?url') || /\\.(?:png|svg|webp|jpg|jpeg|woff2?)(?:\\?.*)?$/i.test(specifier)) {
    return stub('export default "/stub-asset"')
  }
  if (specifier === 'maplibre-gl/dist/maplibre-gl-csp') {
    return stub('export default { setWorkerUrl() {}, addProtocol() {} }')
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: decodeURIComponent(url.slice(STUB_PREFIX.length)), shortCircuit: true }
  }
  if (url.endsWith('.tsx') || url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(raw, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(tsxLoader), import.meta.url)

const {
  applyEarlierPage,
  applyLaterPage,
  buildExploreReignRoute,
  buildSuccessionHouseMarks,
  formatBiographicalPlaces,
  formatCompactOfficeSummary,
  formatTitleSpans,
  groupSuccessionByDynasty,
  holderPrimaryHouse,
  initialWindowState,
  nextEarlierOffset,
  resolveOffscreenDirection,
} = await import('../src/screens/LineageWorkspace.tsx')
const { formatLineageRouteTitle } = await import('../src/StudyApplication.tsx')
const {
  buildEntityLineageActions,
  formatEntityLife,
  formatEntityPlaces,
  mergeEntityRelatives,
  resolveRelativeTarget,
} = await import('../src/components/objects/EntityFamily.tsx')
const {
  CARD_RELATIVES_LIMIT,
  buildCardFamilyGroups,
  compactRecordYears,
} = await import('../src/components/lineage/GraphPersonCard.tsx')

const date = (year) => ({ year, precision: 9 })

// The Kingdom of Jerusalem around 1187, as Wikidata records it.
const pack = {
  people: {
    Q1: { label: 'Amalric I', born: date(1136), died: date(1174), houses: ['H1'] },
    Q2: { label: 'Agnes of Courtenay', born: date(1136), died: date(1184) },
    Q3: { label: 'Maria Comnena', died: date(1217) },
    Q4: { label: 'Baldwin IV', born: date(1161), died: date(1185), houses: ['H1'] },
    Q5: { label: 'Sibylla', born: date(1160), died: date(1190), houses: ['H1'] },
    Q6: { label: 'Isabella I', born: date(1172), died: date(1205), houses: ['H1'] },
    Q7: { label: 'Guy of Lusignan', born: date(1150), died: date(1194), houses: ['H2'] },
    Q8: { label: 'A cousin of no account', born: date(1160) },
  },
  houses: { H1: { label: 'House of Anjou' }, H2: { label: 'House of Lusignan' } },
  offices: {
    O1: { label: 'King of Jerusalem', realms: { R1: 'head of state' } },
    O2: { label: 'Seneschal of Jerusalem', subordinate: true, realms: { R1: 'office' } },
  },
  tenures: [
    { person: 'Q1', office: 'O1', start: date(1163), end: date(1174) },
    { person: 'Q4', office: 'O1', start: date(1174), end: date(1185) },
    { person: 'Q5', office: 'O1', start: date(1186), end: date(1190), heldAs: 'Queen' },
    { person: 'Q7', office: 'O1', start: date(1186), end: date(1192) },
    { person: 'Q6', office: 'O1', start: date(1190), end: date(1205) },
    { person: 'Q8', office: 'O1' },
    { person: 'Q8', office: 'O2', start: date(1180), end: date(1200) },
  ],
  edges: [
    { kind: 'parent-of', subject: 'Q1', object: 'Q4' },
    { kind: 'parent-of', subject: 'Q2', object: 'Q4' },
    { kind: 'parent-of', subject: 'Q1', object: 'Q5' },
    { kind: 'parent-of', subject: 'Q2', object: 'Q5' },
    { kind: 'parent-of', subject: 'Q1', object: 'Q6' },
    { kind: 'parent-of', subject: 'Q3', object: 'Q6' },
    { kind: 'partner-of', subject: 'Q1', object: 'Q2' },
    { kind: 'partner-of', subject: 'Q5', object: 'Q7' },
    { kind: 'succeeds', subject: 'Q4', object: 'Q1' },
  ],
}

test('a realm in a year names who held its highest office, and who came around them', () => {
  const found = rulersAt(pack, 'R1', 1187)
  assert.equal(found.office.id, 'O1')
  assert.deepEqual(found.rulers.map((ruler) => ruler.label), ['Sibylla', 'Guy of Lusignan'])
  assert.equal(found.rulers[0].heldAs, 'Queen')
  assert.equal(found.before.label, 'Baldwin IV')
  assert.equal(found.after.label, 'Isabella I')
})

test('between two reigns there is no ruler, but both neighbours are named', () => {
  const found = rulersAt(pack, 'R1', 1185.5)
  assert.deepEqual(found.rulers, [])
  assert.equal(found.before.label, 'Baldwin IV')
  assert.equal(found.after.label, 'Sibylla')
})

test('years before and after the line, and a realm with no office, name no one wrongly', () => {
  const early = rulersAt(pack, 'R1', 1150)
  assert.deepEqual(early.rulers, [])
  assert.equal(early.before, null)
  assert.equal(early.after.label, 'Amalric I')
  const late = rulersAt(pack, 'R1', 1220)
  assert.deepEqual(late.rulers, [])
  assert.equal(late.before.label, 'Isabella I')
  assert.equal(late.after, null)
  const distant = rulersAt(pack, 'R1', 1900)
  assert.equal(distant.before, null, 'a line that broke off centuries ago has no neighbour')
  assert.deepEqual(rulersAt(pack, 'R9', 1187), { office: null, rulers: [], before: null, after: null })
})

test('an open term ends at the next holder or the holder\'s death, never by guess', () => {
  const open = {
    ...pack,
    people: { P1: { label: 'First', died: date(1010) }, P2: { label: 'Second' }, P3: { label: 'Living' } },
    offices: { O1: { label: 'King', realms: { R1: 'head of state' } } },
    tenures: [
      { person: 'P1', office: 'O1', start: date(1000) },
      { person: 'P2', office: 'O1', start: date(1020) },
      { person: 'P3', office: 'O1', start: date(1030) },
    ],
    edges: [],
  }
  assert.deepEqual(rulersAt(open, 'R1', 1005).rulers.map((ruler) => ruler.label), ['First'])
  assert.deepEqual(rulersAt(open, 'R1', 1015).rulers, [], 'dead, and no one recorded yet')
  assert.deepEqual(rulersAt(open, 'R1', 1025).rulers.map((ruler) => ruler.label), ['Second'])
  assert.deepEqual(rulersAt(open, 'R1', 1040).rulers.map((ruler) => ruler.label), ['Living'])
  assert.equal(rulersAt(open, 'R1', 1040).before.label, 'Second')
})

test('a realm that renamed its crown finds the title in use that year', () => {
  const renamed = {
    ...pack,
    people: { P1: { label: 'Early' }, P2: { label: 'Late' } },
    offices: { O1: { label: 'King of France', realms: { R1: 'head of state' } }, O2: { label: 'King of France and Navarre', realms: { R1: 'applies-to-jurisdiction' } } },
    tenures: [
      { person: 'P1', office: 'O1', start: date(1400), end: date(1500) },
      { person: 'P2', office: 'O2', start: date(1700), end: date(1750) },
    ],
    edges: [],
  }
  assert.equal(rulersAt(renamed, 'R1', 1726).office.id, 'O2')
  assert.deepEqual(rulersAt(renamed, 'R1', 1726).rulers.map((ruler) => ruler.label), ['Late'])
  assert.equal(rulersAt(renamed, 'R1', 1600).office.id, 'O1')
})

test('two terms in one year read as one line, and no one comes after themself', () => {
  const twice = {
    ...pack,
    people: { P1: { label: 'Twice' }, P2: { label: 'Next' } },
    offices: { O1: { label: 'President', realms: { R1: 'head of state' } } },
    tenures: [
      { person: 'P1', office: 'O1', start: date(1995), end: date(1999), replacedBy: 'P1' },
      { person: 'P1', office: 'O1', start: date(1999), end: date(2003), replacedBy: 'P2' },
      { person: 'P2', office: 'O1', start: date(2003), end: date(2011) },
    ],
    edges: [],
  }
  const found = rulersAt(twice, 'R1', 1999)
  assert.equal(found.rulers.length, 1)
  assert.equal(found.rulers[0].start.year, 1995)
  assert.equal(found.rulers[0].end.year, 2003)
  assert.equal(found.after.label, 'Next')
})

test('a realm the atlas knows under another item is found by what it is called', () => {
  const named = {
    ...pack,
    people: { P1: { label: 'Sigurd', died: date(1130) }, P2: { label: 'Keita' }, P3: { label: 'Li Yuan', houses: ['H3'] } },
    houses: { H3: { label: 'Tang dynasty' } },
    offices: {
      O1: { label: 'Monarch of Norway', realms: { Q20: 'head of state' } },
      O2: { label: 'Queen Consort of Norway', realms: { Q20: 'office' } },
      O3: { label: 'President of Mali', realms: { Q912: 'head of state' } },
      O4: { label: 'Emperor of China', realms: { Q148: 'head of state' } },
      O5: { label: 'Norway co-prince of Andorra', realms: { Q228: 'head of state' } },
    },
    tenures: [
      { person: 'P1', office: 'O1', start: date(1103), end: date(1130) },
      { person: 'P2', office: 'O3', start: date(1960), end: date(1968) },
      { person: 'P3', office: 'O4', start: date(618), end: date(626) },
      { person: 'P2', office: 'O5', start: date(1500), end: date(1510) },
    ],
    edges: [],
  }
  const norway = rulersAt(named, { id: 'Q202266', names: ['Old Kingdom of Norway', 'Norway'] }, 1120)
  assert.equal(norway.office.label, 'Monarch of Norway')
  assert.deepEqual(norway.rulers.map((ruler) => ruler.label), ['Sigurd'])
  assert.deepEqual(rulersAt(named, { id: null, names: ['Kingdom of Norway'] }, 1505).rulers, [], 'a title that only opens with the name')
  assert.deepEqual(rulersAt(named, { id: null, names: ['Mali Empire'] }, 1320).rulers, [], 'a later republic is not read back')
  assert.deepEqual(rulersAt(named, { id: null, names: ['Tang Dynasty'] }, 620).rulers.map((ruler) => ruler.label), ['Li Yuan'])
  assert.deepEqual(rulersAt(named, { id: null, names: ['Tang Dynasty'] }, 700).rulers, [])
  assert.deepEqual(rulersAt(named, { id: null, names: ['Of the'] }, 1120), { office: null, rulers: [], before: null, after: null })
})

test('a line is shown only when it fits the realm: identity, years and the office itself', () => {
  const person = (label, citizenOf, died) => ({ label, ...(citizenOf ? { citizenOf } : {}), ...(died ? { died: date(died) } : {}) })
  const realms = {
    R1: { label: 'Qing dynasty', start: 1644, end: 1912 },
    R2: { label: 'Tang dynasty', start: 618, end: 907 },
    R3: { label: 'Liao', start: 916, end: 1125 },
    R4: { label: 'Wei', start: 220, end: 266 },
    R5: { label: 'Shu', start: 221, end: 263 },
    R6: { label: 'Jin', start: 266, end: 420 },
    R7: { label: 'Song', start: 960, end: 1279 },
    R8: { label: 'China', start: -221, end: 1912 },
    V1: { label: 'South Vietnam', names: ['Republic of Vietnam'], start: 1955, end: 1975 },
    V2: { label: 'North Vietnam', names: ['Democratic Republic of Vietnam'], start: 1945, end: 1976 },
    V3: { label: 'Vietnam', start: 1945 },
    D1: { label: 'Dutch East Indies', start: 1800, end: 1949 },
    Y1: { label: 'Yogyakarta Sultanate', start: 1755 },
  }
  const fits = {
    realms,
    people: {
      P1: person('Kangxi Emperor', ['R1']),
      P2: person('Emperor Xuanzong of Tang', ['R2']),
      P3: person('Liu Shan', ['R5', 'R4']),
      P4: person('Emperor Xiaowen', ['R6']),
      P5: person('Emperor Lizong', ['R7']),
      P6: person('Shengzong', ['R3']),
      P7: person('Ho Chi Minh', ['V2'], 1969),
      P8: person('Hamengkubuwono VI', ['D1']),
      P9: person('Diem', ['V1']),
    },
    houses: {},
    offices: {
      O1: { label: 'Emperor of China', realms: { R8: 'applies-to-jurisdiction' } },
      O2: { label: 'President of Vietnam', realms: { V3: 'head of state' } },
      O4: { label: 'President of South Vietnam', realms: { V1: 'head of state' } },
      O3: { label: 'Sultan of Yogyakarta', realms: { Y1: 'head of state' } },
    },
    tenures: [
      { person: 'P1', office: 'O1', start: date(1661), end: date(1722) },
      { person: 'P2', office: 'O1', start: date(712), end: date(756) },
      { person: 'P3', office: 'O1', start: date(223), end: date(263) },
      { person: 'P4', office: 'O1', start: date(300), end: date(310) },
      { person: 'P5', office: 'O1', start: date(1224), end: date(1264) },
      { person: 'P6', office: 'O1', start: date(982), end: date(1031) },
      { person: 'P7', office: 'O2', start: date(1945), end: date(1969) },
      { person: 'P8', office: 'O3', start: date(1855), end: date(1877) },
      { person: 'P9', office: 'O4', start: date(1955), end: date(1963) },
    ],
    edges: [],
  }
  assert.deepEqual(rulersAt(fits, { id: 'R1', names: ['Qing Dynasty'] }, 1700).rulers.map((ruler) => ruler.label), ['Kangxi Emperor'])
  assert.deepEqual(rulersAt(fits, { id: 'V2', names: ['Republic of Vietnam'] }, 1960).rulers.map((ruler) => ruler.label), ['Diem'], 'an item that is the other state gives way to the name')
  assert.deepEqual(rulersAt(fits, { id: 'V2', names: ['Republic of Vietnam'] }, 1964).rulers, [], 'a gap in its own line is a gap')
  assert.deepEqual(rulersAt(fits, { id: 'R4', names: ['Wei'] }, 250).rulers, [], 'a holder under two living states is neither one\'s')
  assert.deepEqual(rulersAt(fits, { id: 'D1', names: ['Dutch East Indies'] }, 1860).rulers, [], 'a sultan under an empire is not its ruler')
  assert.deepEqual(rulersAt(fits, { id: 'R1', names: ['Qing Dynasty'] }, 1600).rulers, [], 'not before the realm began')
  const namesakes = {
    ...fits,
    realms: { ...realms, N1: { label: 'Northern Liang', start: 397, end: 460 }, N2: { label: 'Southern Liang', start: 397, end: 414 } },
    people: { ...fits.people, P10: person('Tufa Rutan', ['N2']) },
    tenures: [...fits.tenures, { person: 'P10', office: 'O1', start: date(402), end: date(414) }],
  }
  assert.deepEqual(rulersAt(namesakes, { id: 'N1', names: ['Northern Liang'] }, 408).rulers, [], 'a namesake state is not a phase')
})

test('offices are found by name, the long lines first, and subordinate ones left out', () => {
  assert.deepEqual(findOffices(pack, 'jerusalem').map((office) => office.id), ['O1'])
  assert.equal(findOffices(pack, 'JERUS')[0].holders, 6)
  assert.deepEqual(findOffices(pack, 'nothing like it'), [])
})

test('the family around an office holds its holders and those who connect them, no one else', () => {
  const family = officeFamily(pack, 'O1', { from: 1175, to: 1205 })
  const names = family.people.map((person) => person.label)
  assert.ok(names.includes('Amalric I'), 'the father several holders share')
  assert.ok(names.includes('Sibylla'))
  assert.ok(names.includes('Agnes of Courtenay'), 'the partner who is a holder\'s parent')
  assert.equal(family.people.find((person) => person.id === 'Q1').ruled, false)
  assert.equal(family.people.find((person) => person.id === 'Q4').ruled, true)
  assert.ok(family.edges.every((edge) => edge.kind !== 'succeeds'))
  assert.equal(officeFamily(pack, 'O9', {}), null)
})

test('one person\'s family reaches their parents, children and partners', () => {
  const family = personFamily(pack, 'Q1', 1)
  assert.deepEqual(new Set(family.people.map((person) => person.id)), new Set(['Q1', 'Q2', 'Q4', 'Q5', 'Q6', 'Q7']))
  assert.equal(personFamily(pack, 'constructor'), null)
})

test('the layout stands partners level and children below both parents', () => {
  const family = personFamily(pack, 'Q1', 1)
  const layout = layoutFamily(family)
  const at = new Map(layout.people.map((person) => [person.id, person]))
  assert.equal(at.get('Q1').y, at.get('Q2').y)
  assert.equal(at.get('Q5').y, at.get('Q7').y)
  assert.ok(at.get('Q4').y >= at.get('Q1').y + FAMILY_CARD_HEIGHT)
  const seats = layout.people.map((person) => `${person.x}|${person.y}`)
  assert.equal(new Set(seats).size, seats.length, 'no two cards share a seat')
  assert.ok(layout.people.every((person) => person.x >= 0 && person.x < layout.width))
  assert.ok(layout.lines.some((line) => line.kind === 'partner-of'))
})

test('unrelated families pack into era-banded lanes: contemporaries side by side, later eras lower reusing width', () => {
  const person = (id, born) => ({ id, label: id, born, houses: [], ruled: false })
  const layout = layoutFamily({
    people: [person('old', 1000), person('child', 1030), person('peer', 1010), person('late', 1500)],
    edges: [{ kind: 'parent-of', subject: 'old', object: 'child' }],
  })
  const at = new Map(layout.people.map((placed) => [placed.id, placed]))
  assert.ok(at.get('peer').x > at.get('old').x, 'contemporaries stand side by side')
  assert.equal(at.get('peer').y, at.get('old').y, 'contemporaries align in the same era band')
  assert.ok(at.get('late').y > at.get('child').y, 'later in time is lower')
  assert.equal(at.get('late').x, 0, 'non-overlapping later era reuses horizontal space')
  assert.equal(layout.lines.length, 1)
})

test('an uncle who marries his niece keeps every child below its parents', () => {
  const person = (id, born) => ({ id, label: id, born, houses: [], ruled: false })
  const graph = {
    people: [person('grandfather', 1000), person('uncle', 1030), person('mother', 1032), person('niece', 1060), person('child', 1085)],
    edges: [
      { kind: 'parent-of', subject: 'grandfather', object: 'uncle' },
      { kind: 'parent-of', subject: 'grandfather', object: 'mother' },
      { kind: 'parent-of', subject: 'mother', object: 'niece' },
      { kind: 'parent-of', subject: 'uncle', object: 'child' },
      { kind: 'parent-of', subject: 'niece', object: 'child' },
      { kind: 'partner-of', subject: 'uncle', object: 'niece' },
      { kind: 'partner-of', subject: 'child', object: 'grandfather' },
    ],
  }
  const at = new Map(layoutFamily(graph).people.map((placed) => [placed.id, placed]))
  for (const { kind, subject, object } of graph.edges) {
    if (kind === 'parent-of') assert.ok(at.get(subject).y < at.get(object).y, `${subject} above ${object}`)
  }
})

test('a very wide family closes its empty bands without two cards sharing a seat', () => {
  const person = (id, born) => ({ id, label: id, born, houses: [], ruled: false })
  const people = [person('parent', 1000), ...Array.from({ length: 30 }, (_, index) => person(`child${index}`, 1020 + index))]
  const children = people.slice(1).flatMap((child, index) => [child, person(`grandchild${index}`, 1050 + index)])
  const graph = {
    people: [people[0], ...children],
    edges: [
      ...people.slice(1).map((child) => ({ kind: 'parent-of', subject: 'parent', object: child.id })),
      ...people.slice(1).map((child, index) => ({ kind: 'parent-of', subject: child.id, object: `grandchild${index}` })),
    ],
  }
  const layout = layoutFamily(graph)
  const seats = layout.people.map((placed) => `${placed.x}|${placed.y}`)
  assert.equal(new Set(seats).size, seats.length)
  const rows = new Map()
  for (const placed of layout.people) rows.set(placed.y, [...(rows.get(placed.y) ?? []), placed.x])
  for (const row of rows.values()) {
    row.sort((left, right) => left - right)
    row.slice(1).forEach((x, index) => assert.ok(x - row[index] >= FAMILY_CARD_WIDTH))
  }
})

test('a loop in the records does not hang the layout', () => {
  const people = ['a', 'b'].map((id) => ({ id, label: id, houses: [], ruled: false }))
  const edges = [{ kind: 'parent-of', subject: 'a', object: 'b' }, { kind: 'parent-of', subject: 'b', object: 'a' }]
  assert.equal(layoutFamily({ people, edges }).people.length, 2)
  assert.equal(layoutFamily({ people: [], edges: [] }).people.length, 0)
})

test('dates read in words, and a holder is shown on the map within their time', () => {
  const year = String
  assert.equal(tenureLabel(date(1073), date(1085), year), '1073 to 1085')
  assert.equal(tenureLabel(date(1073), date(1073), year), '1073')
  assert.equal(tenureLabel(date(1073), undefined, year), 'from 1073')
  assert.equal(tenureLabel(undefined, date(1085), year), 'until 1085')
  assert.equal(tenureLabel(undefined, undefined, year), null)
  assert.equal(tenureYear({ start: date(1186), end: date(1190) }), 1188)
  assert.equal(tenureYear({}), null)
  assert.deepEqual([...houseMarks([{ houses: ['A', 'B'] }, { houses: ['B', 'C'] }])], [['A', 0], ['B', 1], ['C', 2]])
})

test('the route carries the office, view, list, years and person', () => {
  const route = { view: 'lineage', lineageOffice: 'Q19546', lineageView: 'descent', lineageList: true, lineageFrom: -100, lineageTo: 1198, lineagePerson: 'Q133063' }
  assert.deepEqual(parseAppRoute(serializeAppRoute(route)), route)
  assert.deepEqual(parseAppRoute(serializeAppRoute({ view: 'lineage', lineageOffice: 'Q18384454', lineageView: 'family', lineagePerson: 'Q737533' })), { view: 'lineage', lineageOffice: 'Q18384454', lineageView: 'family', lineagePerson: 'Q737533' })
  assert.deepEqual(parseAppRoute(serializeAppRoute({ view: 'lineage' })), { view: 'lineage' })
  assert.deepEqual(parseAppRoute(serializeAppRoute({ view: 'lineage', lineagePerson: 'Q133063' })), { view: 'lineage', lineagePerson: 'Q133063' })
  const opened = { view: 'lineage', lineageOffice: 'Q693614', lineageFrom: 1099, from: '#/atlas?year=1187', fromLabel: 'Kingdom of Jerusalem' }
  assert.deepEqual(parseAppRoute(serializeAppRoute(opened)), opened, 'the way back and the years share a link')
})

test('compact office summary stays single-line without inline Wikidata clutter', () => {
  const norway = {
    holders: [
      { id: 'Q1', label: 'Harald Fairhair', start: date(872), end: date(930), houses: ['Fairhair dynasty'] },
      { id: 'Q2', label: 'Harald V', start: date(1991), end: date(2026), houses: ['House of Glücksburg'] },
    ],
    undatedHolders: [{ id: 'Q3', label: 'Halfdan the Black', houses: ['Yngling'] }],
  }
  assert.equal(formatCompactOfficeSummary(norway, {}), '2 rulers · 872–2026 CE')
  assert.equal(formatCompactOfficeSummary(norway, { from: 1500, to: 1800 }), '2 rulers · 1500–1800 CE')
  assert.equal(formatCompactOfficeSummary({ holders: [], undatedHolders: [{ id: 'Q3', label: 'Legendary', houses: [] }] }, {}), '0 rulers · Dates not recorded')
  assert.doesNotMatch(formatCompactOfficeSummary(norway, {}), /Incomplete in places/)
})

test('dynasty dividers and house marks unify sub-branches via primaryHouse ?? houses[0]', () => {
  const holders = [
    { id: 'Q1', label: 'Hugh Capet', start: date(987), end: date(996), houses: ['Capet family'], primaryHouse: 'Capetian dynasty' },
    { id: 'Q2', label: 'Philip II', start: date(1180), end: date(1223), houses: ['Capetian dynasty'] },
    { id: 'Q3', label: 'Philip VI', start: date(1328), end: date(1350), houses: ['House of Valois'] },
    { id: 'Q4', label: 'Henry IV', start: date(1589), end: date(1610), houses: ['House of Valois', 'House of Bourbon'], primaryHouse: 'House of Bourbon' },
    { id: 'Q5', label: 'Louis XIII', start: date(1610), end: date(1643), houses: ['House of Bourbon in France'], primaryHouse: 'House of Bourbon' },
  ]
  assert.equal(holderPrimaryHouse(holders[4]), 'House of Bourbon')
  assert.equal(holderPrimaryHouse({ houses: [] }), null)

  const marks = buildSuccessionHouseMarks(holders)
  assert.deepEqual([...marks.entries()], [
    ['Capetian dynasty', 0],
    ['House of Valois', 1],
    ['House of Bourbon', 2],
  ])

  const groups = groupSuccessionByDynasty(holders)
  assert.deepEqual(
    groups.map((group) => ({ house: group.house, startIndex: group.startIndex, count: group.holders.length, fromYear: group.fromYear, toYear: group.toYear })),
    [
      { house: 'Capetian dynasty', startIndex: 0, count: 2, fromYear: 987, toYear: 1223 },
      { house: 'House of Valois', startIndex: 2, count: 1, fromYear: 1328, toYear: 1350 },
      { house: 'House of Bourbon', startIndex: 3, count: 2, fromYear: 1589, toYear: 1643 },
    ],
  )
})

test('offscreen direction helper distinguishes above, below, and visible rows for Jump to selected pill', () => {
  const root = { top: 100, bottom: 700 }
  assert.equal(resolveOffscreenDirection({ top: 20, bottom: 90 }, root), 'above')
  assert.equal(resolveOffscreenDirection({ top: 720, bottom: 780 }, root), 'below')
  assert.equal(resolveOffscreenDirection({ top: 300, bottom: 360 }, root), null)
})

test('focused Descent window paging tracks earlier and later pages accurately', () => {
  // Norway (65 holders), focused on Haakon VII (#63) -> centered tail window 43..65.
  const makePeople = (holdersCount, bridgesCount = 2) => [
    ...Array.from({ length: holdersCount }, () => ({ bridging: false })),
    ...Array.from({ length: bridgesCount }, () => ({ bridging: true })),
  ]
  const norwayInitial = initialWindowState({ total: 65, offset: 43, hasEarlier: true, hasLater: false, people: makePeople(22) })
  assert.deepEqual(norwayInitial, { total: 65, start: 43, end: 65, hasEarlier: true, hasLater: false })
  const req1 = nextEarlierOffset(norwayInitial, 40)
  assert.equal(req1, 3)
  const norwayAfter1 = applyEarlierPage(norwayInitial, { total: 65, offset: 3, people: makePeople(40) }, req1)
  assert.deepEqual(norwayAfter1, { total: 65, start: 3, end: 65, hasEarlier: true, hasLater: false })
  const req2 = nextEarlierOffset(norwayAfter1, 40)
  assert.equal(req2, 0)
  const norwayAfter2 = applyEarlierPage(norwayAfter1, { total: 65, offset: 0, people: makePeople(40) }, req2)
  assert.deepEqual(norwayAfter2, { total: 65, start: 0, end: 65, hasEarlier: false, hasLater: false })

  // Rome (109 holders), focused on Constantine (#60) -> middle window 40..80 with both Load earlier & Load later.
  const romeInitial = initialWindowState({ total: 109, offset: 40, hasEarlier: true, hasLater: true, people: makePeople(40) })
  assert.deepEqual(romeInitial, { total: 109, start: 40, end: 80, hasEarlier: true, hasLater: true })
  const romeLater = applyLaterPage(romeInitial, { total: 109, hasLater: false, people: makePeople(29) })
  assert.deepEqual(romeLater, { total: 109, start: 40, end: 109, hasEarlier: true, hasLater: false })

  // France (35 holders), focused on Louis XIII -> single complete window, no paging controls needed.
  const franceInitial = initialWindowState({ total: 35, offset: 0, hasEarlier: false, hasLater: false, people: makePeople(35) })
  assert.deepEqual(franceInitial, { total: 35, start: 0, end: 35, hasEarlier: false, hasLater: false })
})

test('Reign Mode launch route, multi-title disclosure, biographical places, and named route titles format cleanly', () => {
  assert.deepEqual(
    buildExploreReignRoute({ personId: 'Q737533', officeId: 'Q18384454', mapTarget: { id: 'territory:42', year: 1627 }, reignMidpoint: 1626 }),
    { view: 'atlas', reign: 'Q737533', reignOffice: 'Q18384454', year: 1627, selection: 'realm:territory:42' },
  )
  // When reignStart is provided (standard Explore reign entry), starts at Period 1 (start year)
  // instead of a mid-reign mapTarget year or stale mid-reign selection.
  assert.deepEqual(
    buildExploreReignRoute({ personId: 'Q8409', officeId: 'Q622602', mapTarget: { id: 'territory:469', year: -328 }, reignStart: -335, reignMidpoint: -328 }),
    { view: 'atlas', reign: 'Q8409', reignOffice: 'Q622602', year: -335 },
  )
  assert.deepEqual(
    buildExploreReignRoute({ personId: 'Q206123', officeId: 'Q1294765', mapTarget: null, reignMidpoint: 901 }),
    { view: 'atlas', reign: 'Q206123', reignOffice: 'Q1294765', year: 901 },
  )
  assert.equal(buildExploreReignRoute({ personId: 'Q9', officeId: 'O1', mapTarget: null, reignMidpoint: null }), null)

  assert.equal(
    formatTitleSpans([
      { officeId: 'Q18384454', label: 'King of France', start: date(1610), end: date(1617) },
      { officeId: 'Q3439798', label: 'King of France and Navarre', start: date(1617), end: date(1643) },
    ]),
    'King of France (1610–1617 CE) · King of France and Navarre (1617–1643 CE)',
  )

  assert.equal(
    formatBiographicalPlaces({ id: 'Q1', label: 'Fontainebleau' }, { id: 'Q2', label: 'Saint-Germain-en-Laye' }),
    'Born in Fontainebleau · Died in Saint-Germain-en-Laye',
  )
  assert.equal(formatBiographicalPlaces(null, { id: 'Q3', label: 'Stiklestad' }), 'Died in Stiklestad')
  assert.equal(formatBiographicalPlaces(null, null), null)

  assert.equal(formatLineageRouteTitle({ personLabel: 'Louis XIII', officeLabel: 'Monarchs of France' }), 'Louis XIII · Monarchs of France')
  assert.equal(formatLineageRouteTitle({ officeLabel: 'Monarchs of Norway' }), 'Monarchs of Norway')
  assert.equal(formatLineageRouteTitle({ personLabel: 'Haakon VII' }), 'Haakon VII')
  assert.equal(formatLineageRouteTitle({ houseLabel: 'House of Bourbon' }), 'House of Bourbon')
  assert.equal(formatLineageRouteTitle({}), null)
})

test('Lineage Workspace, FamilyView, GraphPersonCard, and StudyApplication satisfy Wave A1/A2/A3 UI contracts', async () => {
  const [workspace, familyView, personCard, studyApp] = await Promise.all([
    readFile(new URL('../src/screens/LineageWorkspace.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/FamilyView.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/GraphPersonCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/StudyApplication.tsx', import.meta.url), 'utf8'),
  ])

  // Wave A1: @container 2-row headers, ⓘ Wikidata popover, compact Years popover, no duplicate OfficeOnMap header button.
  assert.match(workspace, /@container/)
  assert.match(workspace, /SourceInfoPopover/)
  assert.match(workspace, /YearFilterPopover/)
  assert.doesNotMatch(workspace, /function OfficeOnMap\b/)
  assert.doesNotMatch(workspace, /Show \{target\.name\} on the map/)

  // Wave A2: auto-scroll + IntersectionObserver sticky Jump to pill + 3.5px accent bar + dynasty dividers + undated disclosure + regime links.
  assert.match(workspace, /IntersectionObserver/)
  assert.match(workspace, /Jump to \{holder\.label\}/)
  assert.match(workspace, /w-\[3\.5px\]/)
  assert.match(workspace, /border-l-\[3\.5px\]/)
  assert.match(workspace, /Undated claims \(\+/)
  assert.match(workspace, /Preceded by/)
  assert.match(workspace, /Continued by/)
  assert.match(workspace, /formatBiographicalPlaces/)
  assert.match(workspace, /formatTitleSpans/)

  // Wave A3: unified 3-mode Succession | Descent | Family switcher, auto-selected PersonFamily root, focused Descent paging, Reign Mode launch, named titles.
  assert.match(workspace, /\{ label: 'Family', value: 'family' \}/)
  assert.match(workspace, /useGraphSelection\(personId, personId\)/)
  assert.match(workspace, /fetchOfficeHolders\([\s\S]*?focus: activeDescentFocus/)
  assert.match(familyView, /Load earlier/)
  assert.match(familyView, /Load later/)
  assert.match(workspace, /reign: params\.personId/)
  assert.match(personCard, /reign: record\.id/)
  assert.match(personCard, /reignOffice: activeOfficeId/)
  assert.match(personCard, /Born in /)
  assert.match(personCard, /Died in /)
  assert.match(studyApp, /lineageRouteTitle\(target\)/)
})

test('LineageService.bookPerson enriches places, primaryHouse, primaryOffice, siblings, and in-book relative links', async () => {
  const resource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
  const bytes = readFileSync(new URL(`../${resource.assets[0].reviewedSource}`, import.meta.url))
  const asserGraph = {
    nodes: [
      {
        id: 'assers-life-of-king-alfred:person:aethelwulf',
        kind: 'person',
        label: 'Æthelwulf',
        workId: 'assers-life-of-king-alfred',
        authorityIds: ['wikidata:Q272326'],
        corpusRefs: [{ address: 'asser:p2' }],
      },
      {
        id: 'assers-life-of-king-alfred:person:alfred-the-great',
        kind: 'person',
        label: 'Alfred',
        workId: 'assers-life-of-king-alfred',
        authorityIds: ['wikidata:Q83476'],
        corpusRefs: [{ address: 'asser:p1' }, { address: 'asser:p2' }],
      },
    ],
    edges: [],
  }
  const service = new LineageService(
    {
      readActiveManifest: async () => ({ sourceVersion: '2026-10-31' }),
      readInstalledAsset: async () => ({ bytes }),
    },
    {
      corpusGraph: async (corpusId) => (corpusId === 'historical-literature' ? asserGraph : { nodes: [], edges: [] }),
    },
  )

  const aethelwulf = await service.bookPerson('assers-life-of-king-alfred:person:aethelwulf')
  assert.ok(aethelwulf)
  assert.equal(aethelwulf.primaryHouse, 'House of Wessex')
  assert.equal(aethelwulf.birthplace?.label, 'Aachen')
  assert.equal(aethelwulf.deathplace?.label, 'Kingdom of Wessex')
  assert.equal(aethelwulf.primaryOffice?.id, 'Q21715287')
  assert.equal(aethelwulf.primaryOffice?.label, 'King of Wessex')
  assert.equal(aethelwulf.primaryOffice?.start?.year, 839)
  assert.equal(aethelwulf.primaryOffice?.end?.year, 858)
  const alfredChild = aethelwulf.wikidataKin.children.find((child) => child.id === 'Q83476')
  assert.ok(alfredChild, 'Æthelwulf lists Alfred the Great among children')
  assert.equal(alfredChild.bookEntityId, 'assers-life-of-king-alfred:person:alfred-the-great')
  assert.equal(alfredChild.workId, 'assers-life-of-king-alfred')

  const alfred = await service.bookPerson('assers-life-of-king-alfred:person:alfred-the-great')
  assert.ok(alfred)
  assert.equal(alfred.primaryHouse, 'House of Wessex')
  assert.equal(alfred.birthplace?.label, 'Wantage')
  assert.equal(alfred.deathplace?.label, 'Winchester')
  assert.equal(alfred.primaryOffice?.id, 'Q18810062')
  assert.equal(alfred.primaryOffice?.start?.year, 871)
  assert.equal(alfred.primaryOffice?.end?.year, 899)
  const aethelwulfParent = alfred.wikidataKin.parents.find((parent) => parent.id === 'Q272326')
  assert.equal(aethelwulfParent?.bookEntityId, 'assers-life-of-king-alfred:person:aethelwulf')
  assert.ok((alfred.wikidataKin.siblings?.length ?? 0) > 0, 'derives siblings from shared parents')

  const alfredLineage = await service.person('Q83476')
  assert.ok((alfredLineage?.siblings?.length ?? 0) > 0, 'LineageService.person includes derived siblings')
  assert.ok(!alfredLineage.siblings.some((sibling) => sibling.id === 'Q83476'), 'never lists self as sibling')
})

test('EntityFamily formats clean biography text, merges relatives without "in Wikidata", exposes Study routes, and prefers in-Study entities', async () => {
  assert.equal(formatEntityLife(undefined, date(858)), 'Died 858 CE')
  assert.equal(formatEntityLife(date(806), date(858)), '806–858 CE')
  assert.equal(formatEntityLife(date(849), undefined), 'Born 849 CE')
  assert.equal(formatEntityLife(date(2014), date(1082)), null)
  assert.equal(
    formatEntityPlaces({ id: 'Q1017', label: 'Aachen' }, { id: 'Q105313', label: 'Kingdom of Wessex' }),
    'Born in Aachen · Died in Kingdom of Wessex',
  )

  const alfredBookPerson = {
    id: 'assers-life-of-king-alfred:person:alfred-the-great',
    label: 'Alfred',
    workId: 'assers-life-of-king-alfred',
    item: 'Q83476',
    parents: [{ id: 'assers-life-of-king-alfred:person:aethelwulf', label: 'Æthelwulf' }],
    children: [],
    partners: [],
    siblings: [],
    wikidataKin: {
      parents: [
        { id: 'Q272326', label: 'Æthelwulf', bookEntityId: 'assers-life-of-king-alfred:person:aethelwulf', workId: 'assers-life-of-king-alfred' },
        { id: 'Q2296250', label: 'Osburh' },
      ],
      partners: [{ id: 'Q237163', label: 'Ealhswith' }],
      children: [
        { id: 'Q154935', label: 'Edward the Elder', bookEntityId: 'chronicle:person:edward', workId: 'anglo-saxon-chronicle' },
      ],
      siblings: [{ id: 'Q315022', label: 'Æthelred I' }],
    },
    inPack: true,
    lineageInstalled: true,
    offices: [{ id: 'Q18810062', label: 'Monarch of England', start: date(871), end: date(899) }],
    primaryOffice: { id: 'Q18810062', label: 'Monarchs of England and the United Kingdom', start: date(871), end: date(899) },
    born: date(849),
    died: date(899),
    houses: ['House of Wessex'],
    primaryHouse: 'House of Wessex',
    treePerson: 'Q83476',
    hasTree: true,
  }

  const merged = mergeEntityRelatives(alfredBookPerson)
  assert.equal(merged.hasWikidataKin, true)
  assert.deepEqual(merged.groups.map((group) => group.heading), ['Parents', 'Partners', 'Children', 'Siblings'])
  assert.deepEqual(merged.groups[0].people.map((p) => p.label), ['Æthelwulf', 'Osburh'], 'deduplicates book and pack names')
  assert.deepEqual(resolveRelativeTarget(merged.groups[0].people[0]), { kind: 'entity', entityId: 'assers-life-of-king-alfred:person:aethelwulf' })
  assert.deepEqual(resolveRelativeTarget(merged.groups[0].people[1]), { kind: 'lineage', personId: 'Q2296250' })
  assert.deepEqual(resolveRelativeTarget(merged.groups[2].people[0]), { kind: 'entity', entityId: 'chronicle:person:edward' })

  const rulerActions = buildEntityLineageActions(alfredBookPerson)
  assert.deepEqual(rulerActions.reignRoute, { view: 'atlas', reign: 'Q83476', reignOffice: 'Q18810062', year: 871 })
  assert.deepEqual(rulerActions.successionRoute, { view: 'lineage', lineageOffice: 'Q18810062', lineagePerson: 'Q83476' })
  assert.deepEqual(rulerActions.descentRoute, { view: 'lineage', lineageOffice: 'Q18810062', lineageView: 'descent', lineagePerson: 'Q83476' })
  assert.deepEqual(rulerActions.familyRoute, { view: 'lineage', lineageOffice: 'Q18810062', lineageView: 'family', lineagePerson: 'Q83476' })

  const nonRulerActions = buildEntityLineageActions({ ...alfredBookPerson, offices: [], primaryOffice: undefined })
  assert.equal(nonRulerActions.reignRoute, null)
  assert.equal(nonRulerActions.successionRoute, null)
  assert.equal(nonRulerActions.descentRoute, null)
  assert.deepEqual(nonRulerActions.familyRoute, { view: 'lineage', lineagePerson: 'Q83476' })

  const [entityFamilySource, entityPanelSource] = await Promise.all([
    readFile(new URL('../src/components/objects/EntityFamily.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/objects/EntityObjectPanel.tsx', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(entityFamilySource, /Lived \$\{/, 'must never format "Lived died ..."')
  assert.doesNotMatch(entityFamilySource, /Parents in Wikidata|Partners in Wikidata|Children in Wikidata/, 'must not repeat "in Wikidata" on every family heading')
  assert.match(entityFamilySource, /Explore reign on map/)
  assert.match(entityFamilySource, />\s*Succession\s*</)
  assert.match(entityFamilySource, />\s*Descent\s*</)
  assert.match(entityFamilySource, />\s*Family tree\s*</)
  assert.match(entityFamilySource, /<HouseMark\b/)
  assert.match(entityFamilySource, /Source: Wikidata \(CC0\)/)
  assert.match(entityFamilySource, /const openStudyEntity = onOpenEntity \?\? onOpenRelative/)
  assert.match(entityPanelSource, /<EntityFamily[^>]*onOpenEntity=\{openEntity\}/)
})

test('GraphPersonCard builds browseable Parents, Partners, Children, and Siblings and FamilyView auto-fetches unloaded relatives', async () => {
  assert.equal(CARD_RELATIVES_LIMIT, 6)
  const harald = {
    id: 'Q206123',
    label: 'Harald Fairhair',
    born: date(851),
    died: date(933),
    houses: [{ id: 'H1', label: 'Fairhair dynasty' }],
    ruled: true,
    parents: ['Q504932'],
    partners: ['Q237161'],
    children: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'],
    siblings: [],
  }
  const halfdan = {
    id: 'Q504932',
    label: 'Halfdan the Black',
    born: date(820),
    died: date(860),
    houses: [],
    ruled: false,
    parents: [],
    partners: [],
    children: ['Q206123', 'Q999'],
    siblings: [],
  }
  const haakon = {
    id: 'Q1',
    label: 'Haakon the Good',
    born: date(918),
    died: date(961),
    houses: [],
    ruled: true,
    parents: ['Q206123'],
    partners: [],
    children: [],
    siblings: [],
  }
  const records = new Map([
    [harald.id, harald],
    [halfdan.id, halfdan],
    [haakon.id, haakon],
  ])
  const facts = {
    parents: [{ id: 'Q504932', label: 'Halfdan the Black' }],
    partners: [{ id: 'Q237161', label: 'Gyda Eiriksdatter' }],
    children: [
      { id: 'Q1', label: 'Haakon the Good' },
      { id: 'Q2', label: 'Eirik Bloodaxe' },
      { id: 'Q3', label: 'Sigurd Rise' },
      { id: 'Q4', label: 'Dag Haraldsson' },
      { id: 'Q5', label: 'Ragnvald' },
      { id: 'Q6', label: 'Olav' },
      { id: 'Q7', label: 'Bjørn Farmann' },
    ],
    siblings: [{ id: 'Q999', label: 'Halfdan Halfdansson' }],
  }

  const groups = buildCardFamilyGroups(harald, records, facts)
  assert.deepEqual(groups.map((group) => group.heading), ['Parents', 'Partners', 'Children', 'Siblings'])
  assert.equal(groups[0].items[0].years, '820–860 CE')
  assert.equal(groups[0].items[0].loaded, true)
  assert.equal(groups[1].items[0].label, 'Gyda Eiriksdatter')
  assert.equal(groups[1].items[0].loaded, false)
  assert.equal(groups[2].items.length, 7)
  assert.equal(groups[2].items[0].years, '918–961 CE')
  assert.equal(groups[2].items[0].loaded, true)
  assert.equal(groups[2].items[1].loaded, false)
  assert.deepEqual(groups[3].items.map((item) => ({ id: item.id, label: item.label, viaParentId: item.viaParentId })), [
    { id: 'Q999', label: 'Halfdan Halfdansson', viaParentId: 'Q504932' },
  ])
  assert.equal(compactRecordYears({ born: date(852) }), 'b. 852 CE')
  assert.equal(compactRecordYears({ died: date(930) }), 'd. 930 CE')

  const [cardSource, familyViewSource] = await Promise.all([
    readFile(new URL('../src/components/lineage/GraphPersonCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/lineage/FamilyView.tsx', import.meta.url), 'utf8'),
  ])
  assert.match(cardSource, /onSelectPerson\?\s*:\s*\(id:\s*string/)
  assert.match(cardSource, /CARD_RELATIVES_LIMIT/)
  assert.match(cardSource, /\+\{hiddenCount\} more/)
  assert.match(cardSource, /buildCardFamilyGroups/)
  assert.match(familyViewSource, /fetchTreePeople\(/)
  assert.match(familyViewSource, /onSelectPerson=\{handleSelectPerson\}/)
  assert.match(familyViewSource, /records=\{mergedRecords\}/)
  assert.match(familyViewSource, /onEnsurePeople=\{ensurePeople\}/)
  assert.match(familyViewSource, /officeSkeleton=\{officeSkeleton\}/)
})
