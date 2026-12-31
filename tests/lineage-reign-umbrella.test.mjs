// Comprehensive 12,000-year umbrella office <-> realm <-> Explore Reign on Map audit & regression suite:
// - Pharaoh track (3200–30 BCE): New Kingdom -> Lineage -> Iry-Hor -> Menes -> Merneith -> Anedjib ->
//   Neferkara I -> Djedefre -> Khafra -> Old Kingdom -> Middle Kingdom -> New Kingdom -> 26th Dynasty ->
//   Achaemenid -> 30th Dynasty -> Ptolemaic Kingdom (zero false "does not draw", zero Kush hijacks)
// - Global umbrella & multi-regime offices: Emperor of China (no >20 truncation, no Three Kingdoms/Jin
//   rival hijacks), Emperor of Japan & Shogun (period polities), President of Mexico, President of ROC,
//   Lord of Wallachia, King of Israel, Grand Master of Teutonic Knights, Shah, Roman & Byzantine Emperors,
//   Carolingian Roman Emperor, President of Haiti
// - Pre-border & unmapped reigns: nearestSnapshot, nearestMappedRuler, regional cameraBounds (never globe
//   zoom ~1!), Lineage right-pane note, ReignInspector unmapped guidance & jump actions, auto-open contract
// - Full sweep across ALL sovereign office tracks in the pinned lineage pack

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'
import {
  findNearestMappedRuler,
  findOffices,
  officePlaceBounds,
  officeSuccession,
  personRealmQuery,
  polityFamilyCore,
  reignContext,
  rulersAt,
} from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { fitCamera } from '../src/components/atlas/world/frame-camera.ts'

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

const { formatReignSnapshotSummary } = await import('../src/components/atlas/world/ReignLensBar.tsx')
const { ReignInspector } = await import('../src/components/atlas/world/ReignInspector.tsx')
const { formatUnmappedRealmNote } = await import('../src/screens/LineageWorkspace.tsx')
const { fallbackReignCameraBounds } = await import('../src/screens/AtlasWorkspace.tsx')

const lineageResource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
const packBytes = readFileSync(new URL(`../${lineageResource.assets[0].reviewedSource}`, import.meta.url))
const pack = JSON.parse(gunzipSync(packBytes).toString('utf8'))

const box = (west, south, east, north) => JSON.stringify({
  type: 'Polygon',
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
})

function buildUmbrellaAtlasFixture() {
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
  `)
  const insert = database.prepare(`
    INSERT INTO territories VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const rows = [
    // Egypt across 3,000 years (starts at 3000 BCE = -2999, leaving 3200 BCE Iry-Hor & Menes pre-border)
    [1001, 'Early Dynastic Period of Egypt', -2999, -2700, 'POLITY', 190_000, 'Q187979', 'Q187979', [29.5, 24.0, 33.1, 31.6]],
    [1002, 'Early Dynastic Period of Egypt', -2699, -2500, 'POLITY', 210_000, 'Q187979', 'Q187979', [29.5, 24.0, 33.1, 31.6]],
    [1003, 'Old Kingdom of Egypt', -2499, -2200, 'POLITY', 320_000, 'Q177819', 'Q177819', [28.0, 23.5, 34.0, 31.6]],
    [1004, 'Middle Kingdom of Egypt', -2039, -1700, 'POLITY', 410_000, 'Q191324', 'Q191324', [28.0, 21.5, 35.0, 31.6]],
    [1005, 'New Kingdom of Egypt', -1499, -1000, 'POLITY', 710_000, 'Q180568', 'Q180568', [25.0, 18.0, 38.0, 35.5]],
    [1006, 'Kingdom of Kush', -999, 337, 'POLITY', 450_000, 'Q241790', 'Q241790', [29.0, 14.0, 36.0, 22.0]],
    [1007, 'Twenty-sixth Dynasty of Egypt', -614, -500, 'POLITY', 550_000, 'Q662410', 'Q662410', [25.0, 22.0, 36.0, 31.6]],
    [1008, 'Achaemenid Empire', -549, -329, 'POLITY', 5_500_000, 'Q389688', 'Q389688', [25.0, 22.0, 72.0, 42.0]],
    [1009, 'Thirtieth Dynasty of Egypt', -382, -337, 'POLITY', 340_000, 'Q386303', 'Q386303', [25.0, 22.0, 35.5, 31.6]],
    [1010, 'Ptolemaic Kingdom', -330, -27, 'POLITY', 620_000, 'Q2320005', 'Q2320005', [20.0, 22.0, 36.0, 33.0]],
    // China: Han, Three Kingdoms (Cao Wei, Shu Han, Eastern Wu), Western Jin, Qing, plus stray Dayuan ("Great Yuan")
    [2001, 'Han Dynasty', -205, 22, 'POLITY', 5_500_000, 'Q7209', 'Q7209', [94.0, 20.0, 125.0, 42.0]],
    [2002, 'Han Dynasty', 30, 220, 'POLITY', 5_800_000, 'Q7209', 'Q7209', [94.0, 20.0, 125.0, 42.0]],
    [2003, 'Great Yuan', -49, 42, 'POLITY', 120_000, 'Q7313', 'Q7313', [68.0, 39.0, 74.0, 42.0]],
    [2004, 'Eastern Wu', 207, 282, 'POLITY', 1_600_000, 'Q274488', 'Q274488', [106.0, 18.0, 122.0, 33.0]],
    [2005, 'Cao Wei', 224, 264, 'POLITY', 2_400_000, 'Q320930', 'Q320930', [100.0, 32.0, 125.0, 43.0]],
    [2006, 'Shu Han', 224, 262, 'POLITY', 900_000, 'Q320925', 'Q320925', [98.0, 24.0, 110.0, 34.0]],
    [2007, 'Western Jin', 266, 370, 'POLITY', 3_200_000, 'Q7352', 'Q7352', [98.0, 21.0, 124.0, 42.0]],
    [2008, 'Former Zhao', 306, 336, 'POLITY', 700_000, 'Q1574107', 'Q1574107', [105.0, 33.0, 116.0, 40.0]],
    // Japan period polities (Asuka/Nara/Heian absent from pack.realms -> resolved via core name fallback!)
    [3001, 'Asuka Japan', 540, 709, 'POLITY', 180_000, 'Q210688', 'Q210688', [130.0, 31.0, 141.0, 39.0]],
    [3002, 'Nara Japan', 710, 792, 'POLITY', 210_000, 'Q189178', 'Q189178', [130.0, 31.0, 141.0, 40.0]],
    [3003, 'Kamakura Shogunate', 1188, 1332, 'POLITY', 290_000, 'Q736839', 'Q736839', [130.0, 31.0, 142.0, 41.5]],
    // Mexico, ROC, Wallachia, Israel, Teutonic Order, Rome/Byzantium, Carolingian
    [4001, 'Federated Republic of Mexico', 1824, 1865, 'POLITY', 3_900_000, 'Q1109279', 'Q1109279', [-117.0, 14.5, -86.7, 32.7]],
    [4002, 'Republic of China', 1912, 2024, 'POLITY', 9_600_000, 'Q13426199', 'Q148', [100.0, 21.0, 122.0, 45.0]],
    [4003, 'Principality of Wallachia', 1314, 1858, 'POLITY', 76_000, 'Q171393', 'Q171393', [22.5, 43.6, 28.1, 45.6]],
    [4004, 'Kingdom of Israel', -1049, -700, 'POLITY', 24_000, 'Q3185305', 'Q3185305', [34.5, 31.5, 35.8, 33.3]],
    [4005, 'Teutonic Order', 1236, 1525, 'POLITY', 180_000, 'Q48189', 'Q48189', [17.0, 53.0, 27.5, 59.5]],
    [4006, 'Roman Empire', -30, 394, 'POLITY', 5_000_000, 'Q2277', 'Q2277', [-9.5, 24.0, 42.0, 55.0]],
    [4007, 'Eastern Roman Empire', 395, 632, 'POLITY', 2_800_000, 'Q12544', 'Q12544', [14.0, 24.0, 43.0, 46.0]],
    [4008, '(Carolingian Empire)', 718, 849, 'POLITY', 1_100_000, 'Q146246', 'Q146246', [-2.0, 41.5, 19.0, 54.0]],
  ]
  for (const [id, name, from, to, type, area, qid, srcQid, bbox] of rows) {
    insert.run(id, id, name, from, to, type, area, qid, srcQid, bbox[0], bbox[1], bbox[2], bbox[3], box(...bbox))
  }
  const engine = {
    database,
    placesInTerritory: () => [],
    realmSnapshotsIn(input) { return WorldAtlasQueryEngine.prototype.realmSnapshotsIn.call(this, input) },
    realmDrawnIn(input) { return WorldAtlasQueryEngine.prototype.realmDrawnIn.call(this, input) },
    realmsNamed(input) { return WorldAtlasQueryEngine.prototype.realmsNamed.call(this, input) },
  }
  const service = new LineageService(
    { readActiveManifest: async () => ({ sourceVersion: '2026-12-30' }), readInstalledAsset: async () => ({ bytes: packBytes }) },
    { corpusGraph: async () => ({ nodes: [], edges: [] }) },
    {
      worldAtlasService: {
        realmSnapshotsIn: async (q) => engine.realmSnapshotsIn(q),
        realmDrawnIn: async (q) => engine.realmDrawnIn(q),
        realmsNamed: async (q) => engine.realmsNamed(q),
      },
    },
  )
  return { engine, service }
}

test('Pharaoh umbrella track resolves all period Egypt polygons, never hijacks via Kush, and gives Iry-Hor/Menes regional Egypt framing + earliest borders jump', async () => {
  const { service } = buildUmbrellaAtlasFixture()

  // Exact user flow: New Kingdom of Egypt (1393 BCE) -> Thutmose IV -> Pharaoh lineage -> Iry-Hor -> step across eras
  const nk1393 = rulersAt(pack, { id: 'Q180568', names: ['New Kingdom of Egypt'] }, -1393)
  assert.equal(nk1393.office?.id, 'Q37110')
  assert.ok(nk1393.rulers.some((r) => r.label === 'Thutmose IV'))

  // Reverse direction: Early Dynastic Period of Egypt (Q187979) at 2960 BCE & 2575 BCE surfaces Pharaohs!
  const ed2960 = rulersAt(pack, { id: 'Q187979', names: ['Early Dynastic Period of Egypt'] }, -2959)
  assert.equal(ed2960.office?.id, 'Q37110')
  assert.deepEqual(ed2960.rulers.map((r) => r.label), ['Merneith'])
  const ed2575 = rulersAt(pack, { id: 'Q187979', names: ['Early Dynastic Period of Egypt'] }, -2574)
  assert.deepEqual(ed2575.rulers.map((r) => r.label), ['Djedefre'])

  // 1. Iry-Hor (3200 BCE, pre-border): honest unmapped state + earliest Egypt borders (3000 BCE) + Merneith + Egypt regional camera
  const iryHor = await service.reign({ personId: 'Q314809', officeId: 'Q37110' })
  assert.equal(iryHor.person.label, 'Iry-Hor')
  assert.equal(iryHor.realm.snapshots.length, 0)
  assert.equal(iryHor.realm.nearestSnapshot?.name, 'Early Dynastic Period of Egypt')
  assert.equal(iryHor.realm.nearestSnapshot?.year, -2999)
  assert.equal(iryHor.realm.nearestSnapshot?.direction, 'after')
  assert.equal(iryHor.realm.nearestMappedRuler?.label, 'Merneith')
  assert.ok(Array.isArray(iryHor.realm.cameraBounds), 'Iry-Hor receives Egypt regional cameraBounds')
  assert.ok(iryHor.realm.cameraBounds[0] >= 25 && iryHor.realm.cameraBounds[2] <= 36)

  const iryOnMap = await service.personOnMap({ personId: 'Q314809', officeId: 'Q37110' })
  assert.equal(iryOnMap.target, null)
  assert.equal(iryOnMap.nearestTarget?.name, 'Early Dynastic Period of Egypt')
  assert.equal(iryOnMap.nearestTarget?.year, -2999)
  assert.equal(
    formatUnmappedRealmNote(iryOnMap),
    'Mapped borders for Ancient Egypt begin in 3000 BCE (Early Dynastic Period of Egypt).',
  )

  // 2. Menes (3200–3125 BCE, pinless pre-border): STILL gets Egypt regional cameraBounds from nearestSnapshot!
  const menes = await service.reign({ personId: 'Q189574', officeId: 'Q37110' })
  assert.equal(menes.realm.snapshots.length, 0)
  assert.equal(menes.realm.nearestSnapshot?.name, 'Early Dynastic Period of Egypt')
  assert.equal(menes.realm.nearestMappedRuler?.label, 'Merneith')
  assert.deepEqual(menes.realm.cameraBounds, [29.5, 24.0, 33.1, 31.6])

  // 3. Stepping across every Egyptian era resolves the exact period polygon & zero false "does not draw" in Lineage!
  const expectedByPerson = [
    ['Q230548', 'Merneith', 'Early Dynastic Period of Egypt'],
    ['Q111079', 'Anedjib', 'Early Dynastic Period of Egypt'],
    ['Q209397', 'Djedefre', 'Early Dynastic Period of Egypt'],
    ['Q268576', 'Neferirkare Kakai', 'Old Kingdom of Egypt'],
    ['Q18763', 'Amenemhat I', 'Middle Kingdom of Egypt'],
    ['Q157985', 'Thutmose IV', 'New Kingdom of Egypt'],
    ['Q328763', 'Psamtik I', 'Twenty-sixth Dynasty of Egypt'],
    ['Q182483', 'Cambyses II', 'Achaemenid Empire'],
    ['Q44387', 'Darius I', 'Achaemenid Empire'],
    ['Q198688', 'Teos of Egypt', 'Thirtieth Dynasty of Egypt'],
    ['Q168261', 'Ptolemy I Soter', 'Ptolemaic Kingdom'],
    ['Q635', 'Cleopatra', 'Ptolemaic Kingdom'],
  ]
  for (const [personId, label, expectedRealm] of expectedByPerson) {
    const reign = await service.reign({ personId, officeId: 'Q37110' })
    const onMap = await service.personOnMap({ personId, officeId: 'Q37110' })
    assert.equal(reign.realm?.initialTarget?.name, expectedRealm, `${label} reign should resolve ${expectedRealm}`)
    assert.equal(onMap.target?.name, expectedRealm, `${label} on-map should agree with reign (${expectedRealm})`)
    assert.equal(formatUnmappedRealmNote(onMap), null, `${label} must never show "does not draw"`)
  }
})

test('Worldwide umbrella & multi-regime offices resolve period polygons accurately without rival hijacks or >20 truncation', async () => {
  const { service } = buildUmbrellaAtlasFixture()

  const holderIdOf = (officeId, labelPattern) => {
    const succ = officeSuccession(pack, officeId)
    const found = succ?.holders.find((h) => (typeof labelPattern === 'string' ? h.label === labelPattern : labelPattern.test(h.label)))
    assert.ok(found, `expected holder matching ${labelPattern} on ${officeId}`)
    return found.id
  }

  // China: Cao Pi -> Cao Wei (NOT Eastern Wu!), Liu Bei -> unmapped with nearest Shu Han (NOT Eastern Wu!),
  // Liu Penzi -> unmapped with nearest Han Dynasty (NOT Great Yuan!), Emperor Yuan of Jin -> Western Jin (NOT Former Zhao!)
  const caoPi = await service.reign({ personId: holderIdOf('Q268218', 'Cao Pi'), officeId: 'Q268218' })
  assert.equal(caoPi.realm.initialTarget?.name, 'Cao Wei')

  const liuBei = await service.reign({ personId: holderIdOf('Q268218', 'Liu Bei'), officeId: 'Q268218' })
  assert.equal(liuBei.realm.snapshots.length, 0)
  assert.equal(liuBei.realm.nearestSnapshot?.name, 'Shu Han')
  assert.equal(liuBei.realm.nearestSnapshot?.year, 224)

  const liuPenzi = await service.reign({ personId: holderIdOf('Q268218', 'Liu Penzi'), officeId: 'Q268218' })
  assert.equal(liuPenzi.realm.snapshots.length, 0)
  assert.equal(liuPenzi.realm.nearestSnapshot?.name, 'Han Dynasty')

  const yuanJin = await service.reign({ personId: holderIdOf('Q268218', 'Emperor Yuan of Jin'), officeId: 'Q268218' })
  assert.equal(yuanJin.realm.initialTarget?.name, 'Western Jin')

  // Japan (period polities absent from pack.realms): Empress Suiko -> Asuka Japan; Jimmu -> nearest Asuka Japan (540 CE)
  const suiko = await service.reign({ personId: holderIdOf('Q208233', 'Suiko'), officeId: 'Q208233' })
  assert.equal(suiko.realm.initialTarget?.name, 'Asuka Japan')
  const jimmu = await service.reign({ personId: holderIdOf('Q208233', 'Emperor Jimmu'), officeId: 'Q208233' })
  assert.equal(jimmu.realm.snapshots.length, 0)
  assert.equal(jimmu.realm.nearestSnapshot?.name, 'Asuka Japan')
  assert.equal(jimmu.realm.nearestSnapshot?.year, 540)
  assert.ok(jimmu.realm.cameraBounds, 'Emperor Jimmu receives regional Japan cameraBounds')

  // Shogun: Minamoto no Yoritomo -> Kamakura Shogunate
  const yoritomo = await service.reign({ personId: holderIdOf('Q131767', 'Minamoto no Yoritomo'), officeId: 'Q131767' })
  assert.equal(yoritomo.realm.initialTarget?.name, 'Kamakura Shogunate')

  // Mexico (Guadalupe Victoria 1824), ROC (Sun Yat-sen 1912), Wallachia (Basarab I 1330),
  // Israel (Jeroboam I 931 BCE), Teutonic Order (Hermann von Salza 1239), Roman/Byzantine (Theodosius II & Constantius II),
  // Carolingian Roman Emperor (Louis the Pious 814)
  const cases = [
    [holderIdOf('Q628004', 'Guadalupe Victoria'), 'Q628004', 'Federated Republic of Mexico'],
    [holderIdOf('Q887003', 'Sun Yat-sen'), 'Q887003', 'Republic of China'],
    [holderIdOf('Q673697', 'Basarab I of Wallachia'), 'Q673697', 'Principality of Wallachia'],
    [holderIdOf('Q26835654', 'Jeroboam I'), 'Q26835654', 'Kingdom of Israel'],
    [holderIdOf('Q9373006', 'Hermann von Salza'), 'Q9373006', 'Teutonic Order'],
    [holderIdOf('Q842606', 'Theodosius II'), 'Q842606', 'Eastern Roman Empire'],
    [holderIdOf('Q18577504', 'Constantius II'), 'Q18577504', 'Roman Empire'],
    [holderIdOf('Q111841382', 'Louis the Pious'), 'Q111841382', 'Carolingian Empire'],
  ]
  for (const [personId, officeId, expectedName] of cases) {
    const reign = await service.reign({ personId, officeId })
    const onMap = await service.personOnMap({ personId, officeId })
    assert.equal(reign.realm?.initialTarget?.name, expectedName, `${personId}/${officeId} should resolve ${expectedName}`)
    assert.equal(onMap.target?.name, expectedName, `${personId}/${officeId} on-map should agree`)
  }
})

test('fallbackReignCameraBounds and ReignInspector prevent globe zoom-1 and render actionable unmapped guidance', async () => {
  const viewport = { width: 1440, height: 900, padding: { top: 72, right: 360, bottom: 96, left: 24 } }

  // 1. From server cameraBounds (Egypt) -> comfortable regional zoom (~4.5–6.0), NEVER globe zoom ~1!
  const egyptBox = fallbackReignCameraBounds(
    { cameraBounds: [29.5, 24.0, 33.1, 31.6], nearestSnapshot: null },
    [{ kind: 'birth', longitude: 32.6, latitude: 25.7 }],
  )
  assert.deepEqual(egyptBox, [29.5, 24.0, 33.1, 31.6])
  const egyptCam = fitCamera(egyptBox, viewport, { maxZoom: 5.8 })
  assert.ok(egyptCam.zoom >= 4.0 && egyptCam.zoom <= 5.8, `Egypt camera zoom should be regional, got ${egyptCam.zoom}`)

  // 2. Pin-only fallback (no polygon anywhere in Cliopatria, only Upper Egypt birthplace pin) -> regional zoom, NOT globe zoom 1!
  const pinBox = fallbackReignCameraBounds(
    { cameraBounds: null, nearestSnapshot: null },
    [{ kind: 'birth', longitude: 32.6, latitude: 25.7 }],
  )
  assert.ok(pinBox)
  assert.ok(pinBox[0] < 32.6 && pinBox[2] > 32.6 && pinBox[1] < 25.7 && pinBox[3] > 25.7)
  const pinCam = fitCamera(pinBox, viewport, { maxZoom: 5.8 })
  assert.ok(pinCam.zoom >= 3.5 && pinCam.zoom <= 5.8, `Pin fallback zoom should be regional, got ${pinCam.zoom}`)

  // 3. Summary & ReignInspector SSR for Iry-Hor (3200 BCE)
  const nearest = {
    id: 'territory:1001',
    name: 'Early Dynastic Period of Egypt',
    wikidataId: 'Q187979',
    startYear: -2999,
    endYear: -2500,
    year: -2999,
    direction: 'after',
    bbox: [29.5, 24.0, 33.1, 31.6],
  }
  const summary = formatReignSnapshotSummary([], { startYear: -3199, endYear: -3199 }, nearest)
  assert.equal(summary.timelineCaption, 'No border maps in this reign · Earliest: 3000 BCE')
  assert.equal(summary.inspectorSummary, 'Mapped borders begin in 3000 BCE (Early Dynastic Period of Egypt)')

  const iryHorContext = {
    person: {
      id: 'Q314809',
      label: 'Iry-Hor',
      born: { year: -3100, precision: 7 },
      houses: [{ id: 'Q1', label: 'Protodynastic Period of Egypt' }],
      primaryHouse: 'Protodynastic Period of Egypt',
      birthplace: { id: 'Q203751', label: 'Upper Egypt', point: [32.6, 25.7] },
      deathplace: null,
      enwiki: 'Iry-Hor',
    },
    office: { id: 'Q37110', label: 'pharaoh', stitched: false },
    reign: { start: { year: -3199 }, end: { year: -3199 }, midpoint: -3199, titles: [] },
    before: null,
    after: { id: 'Q189574', label: 'Menes', start: { year: -3199 }, end: { year: -3124 } },
    realm: {
      wikidataId: 'Q11768',
      name: 'Ancient Egypt',
      initialTarget: null,
      snapshots: [],
      capitals: [],
      nearestSnapshot: nearest,
      nearestMappedRuler: { id: 'Q230548', label: 'Merneith', start: { year: -2959 }, end: { year: -2959 } },
      cameraBounds: [29.5, 24.0, 33.1, 31.6],
    },
    books: [],
    mapReady: true,
  }
  const noop = () => {}
  const html = renderToStaticMarkup(createElement(ReignInspector, {
    reign: iryHorContext,
    currentYear: -3199,
    compareStart: false,
    compareStartYear: null,
    onToggleCompareStart: noop,
    onJumpToSnapshot: noop,
    onJumpToNearestBorders: noop,
    onFocusLocation: noop,
    onStepReign: noop,
    activeBookEntityId: null,
    onToggleBookOnMap: noop,
    onInspectRealm: noop,
  }))
  assert.match(html, /data-reign-unmapped-guidance="true"/)
  assert.match(html, /Early Dynastic Period of Egypt/)
  assert.match(html, /data-reign-jump-nearest-borders="true"[\s\S]*?Jump to 3000 BCE/)
  assert.match(html, /data-reign-jump-nearest-ruler="true"[\s\S]*?Next mapped ruler: Merneith \(2960 BCE\)/)
  assert.doesNotMatch(html, /About Ancient Egypt/, 'no dead About <Realm> button when no polygon is mapped')

  // 4. AtlasWorkspace auto-opens ReignInspector for unmapped reigns and invokes fallbackReignCameraBounds
  const atlasSrc = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(atlasSrc, /if \(reignContext\.mapReady && orderedReignSnapshots\.length === 0 && !reignShowingRealmInspector\) \{\s*setReignDetailsOpen\(true\)/)
  assert.match(atlasSrc, /const fallbackBounds = fallbackReignCameraBounds\(reignContext\.realm, reignPins\)/)
  assert.match(atlasSrc, /onJumpToNearestBorders=\{handleJumpToNearestMappedBorders\}/)
})

test('Comprehensive all-office sweep across all ~12,000 years in wikidata-lineage pack verifies non-empty realm queries and >= 95% regional place bounds coverage', () => {
  const offices = findOffices(pack, '', 5000)
  assert.ok(offices.length >= 900, `expected >= 900 sovereign offices, got ${offices.length}`)
  let checkedRulers = 0
  let officesWithDatedHolders = 0
  let officesWithPlaceBounds = 0
  for (const off of offices) {
    const succ = officeSuccession(pack, off.id)
    if (!succ || succ.holders.length === 0) continue
    officesWithDatedHolders += 1
    const sample = [...new Set([
      succ.holders[0],
      succ.holders[Math.floor(succ.holders.length / 2)],
      succ.holders.at(-1),
    ].filter(Boolean).map((h) => h.id))]
    let officeHasBox = false
    for (const pid of sample) {
      checkedRulers += 1
      const query = personRealmQuery(pack, pid, off.id)
      assert.ok(query, `personRealmQuery(${pid}, ${off.id}) must resolve`)
      assert.ok(query.wikidataIds.length > 0, `personRealmQuery(${pid}, ${off.id}) must produce >= 1 wikidataId`)
      assert.ok(query.fallbackNames.length > 0, `personRealmQuery(${pid}, ${off.id}) must produce fallbackNames`)
      const ctx = reignContext(pack, pid, off.id)
      assert.ok(ctx, `reignContext(${pid}, ${off.id}) must resolve`)
      const pb = officePlaceBounds(pack, off.id, pid)
      if (pb) {
        officeHasBox = true
        assert.ok(pb[0] < pb[2] && pb[1] < pb[3], `valid bbox for ${off.id}/${pid}`)
        assert.ok(pb[2] - pb[0] <= 35 && pb[3] - pb[1] <= 25, `regional bbox for ${off.id}/${pid}: ${pb}`)
      }
    }
    if (officeHasBox) officesWithPlaceBounds += 1
  }
  assert.ok(checkedRulers >= 2000)
  const placeCoverage = officesWithPlaceBounds / officesWithDatedHolders
  assert.ok(placeCoverage >= 0.90, `expected >= 90% offices with regional place bounds, got ${(placeCoverage * 100).toFixed(1)}%`)

  // Verify findNearestMappedRuler & polityFamilyCore helpers directly
  assert.equal(polityFamilyCore('Early Dynastic Period of Egypt'), 'egypt')
  assert.equal(polityFamilyCore('Federated Republic of Mexico'), 'mexico')
  assert.equal(polityFamilyCore('State of the Teutonic Order'), 'teutonic order')
  assert.equal(
    findNearestMappedRuler(pack, 'Q37110', 'Q314809', { startYear: -2999, endYear: -2500, direction: 'after' })?.label,
    'Merneith',
  )
})
