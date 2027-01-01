// Verifies P0 lineage, Bible cross-linking, realm continuity, and Ferdinand II fixes:
// 1. Æthelstan + Harald Fairhair fosterage removal (Haakon the Good), safe P21 sex symbols,
//    and strict opposite-sex / explicit-partner co-parent marriage inference guards.
// 2. Saint Peter (Q33923) <-> Bible Apostle Peter and canonical biblical/historical figure bridge.
// 3. Generic Historical continuity (Preceded by / Succeeded by) for Kingdom of Israel, Judah, Rome,
//    plus Herod the Great's reviewed King of Judea start date.
// 4. Ferdinand II of Aragon (Q12860) title casing, jure uxoris Castile mapping, and Spain startYear.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import {
  compactSexFromP21,
  digest,
  isStrictImpossibleLife,
  parentChildChronologyViolations,
} from '../scripts/data/build-lineage-pack.mjs'
import {
  buildRealmContinuityIndex,
  buildRealmContinuityRelated,
  collectContinuityCandidateIds,
} from '../server/atlas/world/realm-continuity.mjs'
import { loadBibleNames } from '../server/graph/bible-names.mjs'
import {
  lineagePackProblems,
  lineagePerson,
  officeSuccession,
  reignContext,
  rulersAt,
  treeStart,
} from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import {
  areOppositeRecordedSex,
  formatOfficeLabel,
  sexLabel,
  sexSymbol,
} from '../src/domain/lineage.ts'
import { placeGraph } from '../src/domain/lineage-graph.ts'
import { buildHourglassLayout } from '../src/domain/lineage-hourglass.ts'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LINEAGE_PACK_PATH = join(REPO_ROOT, 'reviewed-sources', 'lineage', 'wikidata-lineage-2027-01-01.json.gz')
const REALMS_PACK_PATH = join(REPO_ROOT, 'reviewed-sources', 'realms', 'wikidata-realms-2026-12-31.json')
const BIBLE_NAMES_PATH = join(REPO_ROOT, 'reviewed-sources', 'bible-names.json')

const lineageBytes = readFileSync(LINEAGE_PACK_PATH)
const lineagePack = JSON.parse(gunzipSync(lineageBytes).toString('utf8'))
const realmsFacts = JSON.parse(readFileSync(REALMS_PACK_PATH, 'utf8'))

test('wikidata-lineage-2027-01-01 passes integrity checks, removes Æthelstan->Haakon fosterage, and attaches factual P21 sex', () => {
  assert.deepEqual(lineagePackProblems(lineagePack), [])

  // Æthelstan (Q170017) is NOT a biological parent of Haakon the Good (Q314477); he fostered him.
  const aethelstan = lineagePerson(lineagePack, 'Q170017')
  assert.equal(aethelstan.sex, 'male')
  assert.equal(aethelstan.children.some((c) => c.id === 'Q314477'), false)

  const haakon = lineagePerson(lineagePack, 'Q314477')
  assert.equal(haakon.sex, 'male')
  assert.deepEqual(haakon.parents.map((p) => p.id).sort(), ['Q1769527', 'Q206123'])

  // Focusing Æthelstan in Hourglass produces ZERO spouse ring with Harald Fairhair.
  const start = treeStart(lineagePack, 'Q170017')
  const records = new Map(start.people.map((person) => [person.id, person]))
  const layout = buildHourglassLayout(records, { focalId: 'Q170017', showAllPartners: true })
  assert.equal(layout.spouseRail.visiblePartners.length, 0)
  assert.equal(layout.nodes.some((n) => n.personId === 'Q206123'), false)
  assert.equal(layout.nodes.some((n) => n.personId === 'Q314477'), false)

  // Factual P21 sex coverage across the pack (strictly 'm' | 'f' | omitted).
  let males = 0
  let females = 0
  let omitted = 0
  for (const person of Object.values(lineagePack.people)) {
    if (person.sex === 'm') males += 1
    else if (person.sex === 'f') females += 1
    else {
      assert.equal(person.sex, undefined)
      omitted += 1
    }
  }
  assert.ok(males > 40_000)
  assert.ok(females > 20_000)
  assert.ok(omitted > 0 && omitted < 1_000)
})

test('Hourglass and Family Graph never infer a marriage ring between two same-sex or unknown-sex unrecorded co-parents', () => {
  const rec = (id, label, extra = {}) => ({
    id,
    label,
    houses: [],
    ruled: false,
    parents: [],
    children: [],
    partners: [],
    ...extra,
  })

  // Adversarial foster/adoptive fixture: two male kings sharing one child with NO partner-of edge.
  const twoKings = new Map([
    rec('aethelstan', 'Æthelstan', { sex: 'male', children: ['haakon'] }),
    rec('harald', 'Harald Fairhair', { sex: 'male', children: ['haakon'] }),
    rec('haakon', 'Haakon the Good', { sex: 'male', parents: ['aethelstan', 'harald'] }),
  ].map((entry) => [entry.id, entry]))

  const hgFocalKing = buildHourglassLayout(twoKings, { focalId: 'aethelstan', showAllPartners: true })
  assert.equal(hgFocalKing.spouseRail.totalPartnerCount, 0)
  assert.equal(hgFocalKing.unions.length, 0)
  assert.equal(hgFocalKing.nodes.find((n) => n.personId === 'haakon')?.viaPartner ?? null, null)

  // Upward ancestor view on Haakon must NOT draw an inline marriage ring between two male parents.
  const hgFocalChild = buildHourglassLayout(twoKings, { focalId: 'haakon' })
  assert.equal(hgFocalChild.unions.length, 0)

  const placedTwoKings = placeGraph(twoKings)
  assert.equal(placedTwoKings.unions.length, 0)

  // Opposite recorded sex (male + female) co-parents with exactly 2 parents DO form an inferred couple union.
  const unmarriedCouple = new Map([
    rec('nap3', 'Napoleon III', { sex: 'male', children: ['eugene'] }),
    rec('vergeot', 'Eléonore Vergeot', { sex: 'female', children: ['eugene'] }),
    rec('eugene', 'Eugène Bure', { sex: 'male', parents: ['nap3', 'vergeot'] }),
  ].map((entry) => [entry.id, entry]))

  const hgUnmarried = buildHourglassLayout(unmarriedCouple, { focalId: 'nap3', showAllPartners: true })
  assert.deepEqual(hgUnmarried.spouseRail.visiblePartners.map((p) => p.id), ['vergeot'])
  assert.equal(hgUnmarried.unions.length, 1)
  assert.equal(placeGraph(unmarriedCouple).unions.length, 1)

  // Safe sex symbol & label helpers omit unknown sex cleanly.
  assert.equal(sexSymbol('male'), '♂')
  assert.equal(sexSymbol('female'), '♀')
  assert.equal(sexSymbol(undefined), null)
  assert.equal(sexLabel('male'), 'Male')
  assert.equal(sexLabel('female'), 'Female')
  assert.equal(sexLabel(null), null)
  assert.equal(areOppositeRecordedSex('male', 'female'), true)
  assert.equal(areOppositeRecordedSex('male', 'male'), false)
  assert.equal(areOppositeRecordedSex('male', undefined), false)
})

test('build-lineage-pack digest() extracts factual P21 sex and filters non-parental foster/step P1039 claims', () => {
  assert.equal(compactSexFromP21(['Q6581097']), 'm')
  assert.equal(compactSexFromP21(['Q6581072']), 'f')
  assert.equal(compactSexFromP21(['Q6581097', 'Q6581072']), null)
  assert.equal(compactSexFromP21(['Q48270']), null)

  const digested = digest({
    lastrevid: 123,
    labels: { en: { value: 'Æthelstan' } },
    claims: {
      P31: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
      P21: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q6581097' } } } }],
      P40: [
        {
          rank: 'normal',
          mainsnak: { datavalue: { value: { id: 'Q314477' } } },
          qualifiers: { P1039: [{ datavalue: { value: { id: 'Q2793701' } } }] },
        },
        {
          rank: 'normal',
          mainsnak: { datavalue: { value: { id: 'Q999999' } } },
        },
      ],
    },
  })
  assert.equal(digested.sex, 'm')
  assert.deepEqual(digested.children, ['Q999999'])
})

test('Saint Peter (Q33923) and major biblical figures bridge bidirectionally between the Bible and Lineage', async () => {
  const bibleJson = JSON.parse(readFileSync(BIBLE_NAMES_PATH, 'utf8'))
  const loaded = loadBibleNames()
  assert.ok(loaded.byTipnrId.size >= 150)

  // Key biblical figures must exist in bible-names.json and resolve into wikidata-lineage.
  const requiredInLineage = [
    ['bible:tipnr:Peter@Mat.4.18-2Pe', 'Q33923'],
    ['bible:tipnr:John@Mat.16.17-Jhn', 'Q137699169'],
    ['bible:tipnr:Linus@2Ti.4.21', 'Q47144'],
    ['bible:tipnr:David@Rut.4.17-Rev', 'Q41370'],
    ['bible:tipnr:Solomon@2Sa.5.14-Act', 'Q37085'],
    ['bible:tipnr:Saul@1Sa.9.2-Act', 'Q28730'],
    ['bible:tipnr:Rehoboam@1Ki.11.43-Mat', 'Q211663'],
    ['bible:tipnr:Jeroboam@1Ki.11.26-2Ch', 'Q313219'],
    ['bible:tipnr:Ahab@1Ki.16.28-Mic', 'Q235901'],
    ['bible:tipnr:Hezekiah@2Ki.16.20-Mat', 'Q244912'],
    ['bible:tipnr:Josiah@1Ki.13.2-Mat', 'Q313228'],
    ['bible:tipnr:Zedekiah@2Ki.24.17-Jer', 'Q184273'],
    ['bible:tipnr:Cyrus@2Ch.36.22-Dan', 'Q8423'],
    ['bible:tipnr:Darius@Ezr.4.5-Zec', 'Q44387'],
    ['bible:tipnr:Ahasuerus@Ezr.4.6-Dan', 'Q129165'],
    ['bible:tipnr:Nebuchadnezzar@2Ki.24.1-Dan', 'Q12591'],
    ['bible:tipnr:Sennacherib@2Ki.18.13-Isa', 'Q207140'],
    ['bible:tipnr:Augustus@Luk.2.1-Act', 'Q1405'],
    ['bible:tipnr:Tiberius@Mat.22.17-Jhn', 'Q1407'],
    ['bible:tipnr:Claudius@Act.11.28-', 'Q1411'],
    ['bible:tipnr:Herod@Mat.2.1-Act', 'Q51672'],
    ['bible:tipnr:Herod@Act.12.1-', 'Q298636'],
  ]
  for (const [tipnrId, expectedQid] of requiredInLineage) {
    assert.equal(bibleJson.people[tipnrId]?.wikidataId, expectedQid, `${tipnrId} -> ${expectedQid}`)
    assert.ok(Object.hasOwn(lineagePack.people, expectedQid), `${expectedQid} must exist in wikidata-lineage`)
  }

  // Zero duplicate QIDs across bible-names.json.
  const qids = Object.values(bibleJson.people).map((entry) => entry.wikidataId)
  assert.equal(new Set(qids).size, qids.length)

  // End-to-end LineageService bidirectional lookup for Saint Peter <-> Bible Peter.
  const refs = (count) => Array.from({ length: count }, (_, idx) => ({ start: `bible:osis:MAT.1.${idx + 1}` }))
  const bibleGraph = {
    nodes: [
      { id: 'bible:tipnr:Peter@Mat.4.18-2Pe', kind: 'person', label: 'Peter', corpusId: 'bible', corpusCategory: 'Male', corpusRefs: refs(179) },
      { id: 'bible:tipnr:David@Rut.4.17-Rev', kind: 'person', label: 'David', corpusId: 'bible', corpusCategory: 'Male', corpusRefs: refs(900) },
      { id: 'bible:tipnr:Augustus@Luk.2.1-Act', kind: 'person', label: 'Augustus', corpusId: 'bible', corpusCategory: 'Male', corpusRefs: refs(3) },
    ],
    edges: [],
  }
  const service = new LineageService(
    {
      readActiveManifest: async () => ({ sourceVersion: '2026-12-31' }),
      readInstalledAsset: async () => ({ bytes: lineageBytes }),
    },
    {
      corpusGraph: async (corpusId) => (corpusId === 'bible' ? bibleGraph : { nodes: [], edges: [] }),
    },
  )

  const stPeter = await service.person('Q33923')
  assert.ok(stPeter)
  assert.equal(stPeter.label, 'Saint Peter')
  assert.equal(stPeter.sex, 'male')
  assert.deepEqual(stPeter.books, [
    {
      id: 'bible:tipnr:Peter@Mat.4.18-2Pe',
      label: 'Peter',
      workId: 'bible',
      passages: 179,
      role: 'Apostle of Jesus; first Bishop of Rome (Pope)',
    },
  ])

  const biblePeter = await service.bookPerson('bible:tipnr:Peter@Mat.4.18-2Pe')
  assert.ok(biblePeter)
  assert.equal(biblePeter.item, 'Q33923')
  assert.equal(biblePeter.inPack, true)
  assert.equal(biblePeter.packLabel, 'Saint Peter')
  assert.equal(biblePeter.sex, 'male')
  assert.equal(biblePeter.primaryOffice?.id, 'Q19546')
  assert.equal(biblePeter.role, 'Apostle of Jesus; first Bishop of Rome (Pope)')
})

test('Kingdom of Israel historical continuity surfaces Kingdom of Judah & Neo-Assyrian Empire, and Herod rules Judea in 20 BCE', () => {
  const index = buildRealmContinuityIndex(realmsFacts)

  const mapped = new Map([
    ['Q3185305', { id: 'territory:101', name: 'Kingdom of Israel', startYear: -1049, endYear: -700, lifespanStart: -1049, lifespanEnd: -700 }],
    ['Q48685', { id: 'territory:102', name: 'Kingdom of Judah', startYear: -928, endYear: -700, lifespanStart: -928, lifespanEnd: -700 }],
    ['Q10914393', { id: 'territory:103', name: 'Neo-Assyrian Empire', startYear: -910, endYear: -608, lifespanStart: -910, lifespanEnd: -608 }],
    ['Q624887', { id: 'territory:104', name: 'Neo-Babylonian Empire', startYear: -625, endYear: -538, lifespanStart: -625, lifespanEnd: -538 }],
    ['Q201038', { id: 'territory:201', name: 'Roman Kingdom', startYear: -752, endYear: -508, lifespanStart: -752, lifespanEnd: -508 }],
    ['Q17167', { id: 'territory:202', name: 'Roman Republic', startYear: -508, endYear: -26, lifespanStart: -508, lifespanEnd: -26 }],
    ['Q2277', { id: 'territory:203', name: 'Roman Empire', startYear: -26, endYear: 395, lifespanStart: -26, lifespanEnd: 395 }],
  ])

  // Kingdom of Israel (1050–701 BCE) explains its split & conquest via clickable successors.
  const israelCandidates = collectContinuityCandidateIds(index, 'Q3185305')
  assert.ok(israelCandidates.includes('Q48685'))
  assert.ok(israelCandidates.includes('Q10914393'))
  const israelCont = buildRealmContinuityRelated(index, 'Q3185305', mapped, { startYear: -1049, endYear: -700 })
  assert.ok(israelCont.succeededBy.some((item) => item.id === 'territory:102' && item.name === 'Kingdom of Judah'))
  assert.ok(israelCont.succeededBy.some((item) => item.id === 'territory:103' && item.name === 'Neo-Assyrian Empire'))

  // Kingdom of Judah links back to Kingdom of Israel and forward to Neo-Babylonian Empire via Yehud (and omits bogus +1420 CE on Canaan).
  const judahCont = buildRealmContinuityRelated(index, 'Q48685', mapped, { startYear: -928, endYear: -700 })
  assert.ok(judahCont.precededBy.some((item) => item.id === 'territory:101' && item.name === 'Kingdom of Israel'))
  const canaan = judahCont.precededBy.find((item) => item.name === 'Canaan')
  if (canaan) assert.equal(Boolean(canaan.detail?.includes('1420')), false)
  assert.ok(judahCont.succeededBy.some((item) => item.id === 'territory:104' && item.name === 'Neo-Babylonian Empire'))

  // Neo-Assyrian Empire links back to clickable Kingdom of Israel (via Northern Israel Q230407 -> Q3185305).
  const assyriaCont = buildRealmContinuityRelated(index, 'Q10914393', mapped, { startYear: -910, endYear: -608 })
  assert.ok(assyriaCont.precededBy.some((item) => item.id === 'territory:101' && item.name === 'Kingdom of Israel'))

  // Generic continuity also works for Roman Republic -> Roman Empire.
  const romeCont = buildRealmContinuityRelated(index, 'Q17167', mapped, { startYear: -508, endYear: -26 })
  assert.ok(romeCont.precededBy.some((item) => item.id === 'territory:201' && item.name === 'Roman Kingdom'))
  assert.ok(romeCont.succeededBy.some((item) => item.id === 'territory:203' && item.name === 'Roman Empire'))

  // Herod the Great (Q51672) now resolves on Judea in 20 BCE (-19).
  const judea = rulersAt(lineagePack, { id: 'Q104028', names: ['Judea'] }, -19)
  assert.equal(judea.office?.id, 'Q17988315')
  assert.ok(judea.rulers.some((r) => r.id === 'Q51672' && r.label === 'Herod the Great' && r.sex === 'male'))
})

test('Ferdinand II of Aragon (Q12860) titles, jure uxoris Castile realm, and Spain regime link are verified and normalized', () => {
  assert.equal(formatOfficeLabel('monarch of the Crown of Aragon'), 'Monarch of the Crown of Aragon')
  assert.equal(formatOfficeLabel('king of Majorca'), 'King of Majorca')
  assert.equal(formatOfficeLabel('King of Castile and León (Iure uxoris)'), 'King of Castile and León (jure uxoris)')

  const ferdinand = lineagePerson(lineagePack, 'Q12860')
  assert.equal(ferdinand.label, 'Ferdinand II of Aragon')
  assert.equal(ferdinand.sex, 'male')
  assert.equal(ferdinand.primaryHouse, 'House of Trastámara')
  assert.equal(ferdinand.born?.year, 1452)
  assert.equal(ferdinand.died?.year, 1516)
  assert.ok(ferdinand.partners.some((p) => p.label.includes('Isabella I of Castile')))

  const reign = reignContext(lineagePack, 'Q12860', 'Q58631963')
  assert.ok(reign)
  assert.equal(reign.person.sex, 'male')
  assert.equal(reign.before?.label, 'John II of Aragon')
  assert.equal(reign.after?.label, 'Charles V, Holy Roman Emperor')
  // Q58806386 (King of Castile and León jure uxoris) merges into Monarch of Spain / Castile, never standalone Habsburg.
  assert.equal(reign.concurrentRealmQueries.some((q) => q.officeId === 'Q58806386'), false)
  assert.ok(reign.concurrentRealmQueries.some((q) => q.officeId === 'Q3847454' && q.wikidataIds.includes('Q217196')))

  const aragon = officeSuccession(lineagePack, 'Q58631963')
  assert.equal(aragon.continuedBy?.[0]?.officeId, 'Q3847454')
  assert.equal(aragon.continuedBy?.[0]?.startYear, 1474)
})

test('adoptive parentage is explicitly tagged for Augustus and Roman/world dynasties and stays separated from biological couples in layouts', () => {
  // Augustus (Q1405): biological parents Gaius Octavius & Atia; adoptive father Julius Caesar.
  // Biological child Julia the Elder; adoptive sons Tiberius, Gaius Caesar, Lucius Caesar, Agrippa Postumus.
  const augustus = lineagePerson(lineagePack, 'Q1405')
  assert.ok(augustus)
  const parentById = new Map(augustus.parents.map((p) => [p.id, p]))
  assert.equal(parentById.get('Q1048')?.adopted, true, 'Julius Caesar is marked adopted')
  assert.equal(parentById.get('Q363084')?.adopted, undefined, 'Gaius Octavius is biological')
  assert.equal(parentById.get('Q231696')?.adopted, undefined, 'Atia is biological')

  const childById = new Map(augustus.children.map((c) => [c.id, c]))
  assert.equal(childById.get('Q2259')?.adopted, undefined, 'Julia the Elder is biological')
  assert.equal(childById.get('Q1407')?.adopted, true, 'Tiberius is marked adopted')
  assert.equal(childById.get('Q298162')?.adopted, true, 'Gaius Caesar is marked adopted')
  assert.equal(childById.get('Q313735')?.adopted, true, 'Lucius Caesar is marked adopted')
  assert.equal(childById.get('Q325906')?.adopted, true, 'Agrippa Postumus is marked adopted')

  // Additional canonical Roman dynastic adoptions.
  for (const [parentId, childId, desc] of [
    ['Q1407', 'Q191039', 'Tiberius -> Germanicus'],
    ['Q1411', 'Q1413', 'Claudius -> Nero'],
    ['Q1425', 'Q1427', 'Trajan -> Hadrian'],
    ['Q1427', 'Q1429', 'Hadrian -> Antoninus Pius'],
    ['Q1429', 'Q1430', 'Antoninus Pius -> Marcus Aurelius'],
  ]) {
    const child = lineagePerson(lineagePack, childId)
    assert.equal(child.parents.find((p) => p.id === parentId)?.adopted, true, desc)
    assert.ok(lineagePack.people[childId].adoptedParentIds?.includes(parentId), `${desc} in adoptedParentIds`)
  }

  // Family graph & Hourglass separate adoptive father Augustus from biological mother Livia for Tiberius,
  // and render adoptive descent edges with adopted: true.
  const start = treeStart(lineagePack, 'Q1405')
  const records = new Map(start.people.map((person) => [person.id, person]))
  assert.deepEqual(records.get('Q1405')?.adoptedParents, ['Q1048'])
  assert.ok(records.get('Q1407')?.adoptedParents?.includes('Q1405'))

  const placed = placeGraph(records)
  const augToTib = placed.links.find((l) => l.kind === 'descent' && l.from === 'Q1405' && l.to === 'Q1407')
  assert.ok(augToTib, 'direct descent link from Augustus to Tiberius')
  assert.equal(augToTib.adopted, true, 'Augustus -> Tiberius descent link is marked adopted')
  const caesarToAug = placed.links.find((l) => l.kind === 'descent' && l.from === 'Q1048' && l.to === 'Q1405')
  assert.ok(caesarToAug, 'direct descent link from Julius Caesar to Augustus')
  assert.equal(caesarToAug.adopted, true, 'Julius Caesar -> Augustus descent link is marked adopted')
  const augToJulia = placed.links.find((l) => l.kind === 'descent' && l.to === 'Q2259')
  assert.ok(augToJulia)
  assert.equal(augToJulia.adopted, undefined, 'Julia the Elder descent link is biological (not adopted)')

  const hg = buildHourglassLayout(records, { focalId: 'Q1405', showAllPartners: true })
  const hgNodeById = new Map(hg.nodes.map((n) => [n.id, n]))
  const hgTibEdge = hg.edges.find((e) => e.kind === 'descendant-descent' && hgNodeById.get(e.to)?.personId === 'Q1407')
  assert.ok(hgTibEdge, 'Hourglass has descendant edge to Tiberius')
  assert.equal(hgTibEdge.adopted, true, 'Hourglass marks Augustus -> Tiberius adopted')
  assert.equal(hgNodeById.get(hgTibEdge.from)?.personId, 'Q1405', 'Hourglass connects adopted Tiberius directly from Augustus, not focal marriage union')
  const hgCaesarEdge = hg.edges.find((e) => e.kind === 'ancestor-descent' && hgNodeById.get(e.from)?.personId === 'Q1048' && hgNodeById.get(e.to)?.personId === 'Q1405')
  assert.ok(hgCaesarEdge, 'Hourglass has ancestor edge from Julius Caesar to Augustus')
  assert.equal(hgCaesarEdge.adopted, true, 'Hourglass marks Julius Caesar -> Augustus adopted')
  const hgJuliaEdge = hg.edges.find((e) => e.kind === 'descendant-descent' && hgNodeById.get(e.to)?.personId === 'Q2259')
  assert.ok(hgJuliaEdge)
  assert.equal(hgJuliaEdge.adopted, undefined, 'Hourglass keeps Julia the Elder biological (not adopted)')

  // digest() extracts adoptive qualifiers & prefers preferred-rank birth dates.
  const digested = digest({
    lastrevid: 456,
    labels: { en: { value: 'Augustus' } },
    claims: {
      P31: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
      P21: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q6581097' } } } }],
      P569: [
        { rank: 'normal', mainsnak: { datavalue: { value: { time: '-0063-00-00T00:00:00Z', precision: 9 } } } },
        { rank: 'preferred', mainsnak: { datavalue: { value: { time: '-0063-09-23T00:00:00Z', precision: 11 } } } },
      ],
      P22: [
        { rank: 'preferred', mainsnak: { datavalue: { value: { id: 'Q363084' } } } },
        {
          rank: 'normal',
          mainsnak: { datavalue: { value: { id: 'Q1048' } } },
          qualifiers: { P1039: [{ datavalue: { value: { id: 'Q61740757' } } }] },
        },
      ],
    },
  })
  assert.equal(digested.born?.precision, 11)
  assert.deepEqual(digested.fathers, ['Q363084', 'Q1048'])
  assert.deepEqual(digested.adoptedFathers, ['Q1048'])
})

test('global biological parent-child chronological plausibility holds with 0 anomalies across all 65,759 people (incl. Julia Minor)', () => {
  // Julia Minor (Q241143) no longer carries the implausible ~125 BCE century placeholder against father ~130 BCE / mother 119 BCE.
  const juliaMinor = lineagePerson(lineagePack, 'Q241143')
  assert.ok(juliaMinor)
  assert.equal(juliaMinor.born, undefined)
  assert.equal(lineagePack.people.Q314710?.born?.year, -129)
  assert.equal(lineagePack.people.Q232725?.born?.year, -118)

  // Every non-adopted parent-child edge across the entire 65k pack must be biologically plausible.
  const bioAnomalies = []
  for (const edge of lineagePack.edges) {
    if (edge.kind !== 'parent-of' || edge.adopted) continue
    const violations = parentChildChronologyViolations(lineagePack.people[edge.subject], lineagePack.people[edge.object])
    if (violations.length > 0) bioAnomalies.push(`${edge.subject}->${edge.object}:${violations.join(',')}`)
  }
  assert.deepEqual(bioAnomalies, [], `found ${bioAnomalies.length} biological parent-child anomalies`)

  // Zero strictly impossible individual lifespans (born > died beyond precision bounds or >200y BCE/CE sign flips).
  const impossibleLives = []
  for (const [id, person] of Object.entries(lineagePack.people)) {
    if (isStrictImpossibleLife(person.born, person.died)) impossibleLives.push(id)
  }
  assert.deepEqual(impossibleLives, [], `found ${impossibleLives.length} strictly impossible lifespans`)
})
