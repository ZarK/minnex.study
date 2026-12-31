// Unit tests for the Cross-Book Person Reconciliation & Verification Pipeline
// (`scripts/data/reconcile-cross-book-people.mjs`) and the runtime index & cached loader
// (`server/graph/cross-book-people.mjs`). Fully self-contained: zero dependence on installed
// user packs or network access.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  BIBLE_WIKIDATA_BRIDGE,
  ODYSSEY_WIKIDATA_BRIDGE,
  isAmbiguousGivenNameOnly,
  isGenericSingleName,
  normalizePersonName,
  reconcileCrossBookPeople,
} from '../scripts/data/reconcile-cross-book-people.mjs'
import {
  CROSS_BOOK_PEOPLE_FORMAT,
  clearCrossBookPeopleCache,
  indexCrossBookPeople,
  loadCrossBookPeopleIndex,
  partitionSiblingsByInstalled,
  validateCrossBookPeoplePack,
} from '../server/graph/cross-book-people.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function makeRecord({
  workId,
  key,
  label,
  qid = null,
  forms = null,
  setting = null,
  corpusId = 'historical-literature',
  resourceId = workId,
  corpusCategory = null,
}) {
  return {
    entityId: corpusId === 'bible' ? key : `${workId}:person:${key}`,
    corpusId,
    workId,
    resourceId,
    label,
    forms: forms ?? [label],
    qid,
    setting,
    ...(corpusCategory ? { corpusCategory } : {}),
  }
}

// ---- Name normalization & anti-collision guards ------------------------------------------------

test('normalizePersonName transliterates Norse ligatures and keeps apostrophe prefixes as one token', () => {
  assert.equal(normalizePersonName('Snorri Goði'), 'snorri godi')
  assert.equal(normalizePersonName('Ægir'), 'aegir')
  assert.equal(normalizePersonName("O'Donnell"), 'odonnell')
  assert.equal(normalizePersonName('d’Artagnan'), 'dartagnan')
  assert.equal(normalizePersonName('Napoleón'), 'napoleon')
})

test('isGenericSingleName rejects bare given names, bare titles, honorific+given-name, and compound given names', () => {
  for (const blocked of [
    'John', 'Jean', 'Juan', 'Pedro', 'Carlos', 'Maria', 'Anne', 'Henry', 'Louis', 'Charles',
    'King', 'God', 'Lord', 'Archbishop', 'Don Carlos', 'Monsieur Louis', 'Doña María',
    'Maria Theresa', 'María Luisa', 'José María', 'Marie-Thérèse',
    'Gunnar', 'Thorstein', 'Egil', 'Helgi', 'Sigurd',
  ]) {
    assert.equal(isGenericSingleName(blocked), true, `expected "${blocked}" to be rejected`)
  }
  assert.equal(isAmbiguousGivenNameOnly('Maria Theresa'), true)
  assert.equal(isAmbiguousGivenNameOnly('Louis XIV'), false)

  for (const allowed of [
    'Louis XIV', 'Carlos IV', 'Harald Fairhair', 'Snorri the Priest',
    'Crisóstomo Ibarra', 'Zagloba', 'Athos', 'Porthos', 'Aramis',
    'Charlemagne', 'Napoleon', 'd’Artagnan',
  ]) {
    assert.equal(isGenericSingleName(allowed), false, `expected "${allowed}" to be allowed`)
  }
})

// ---- Tier 1A: Wikidata QID clustering + anachronism/homonym/stub rejection ---------------------

test('Tier 1A clusters verified QIDs across >= 2 works and never emits single-work clusters', () => {
  const lineagePeople = new Map([
    ['Q3044', { qid: 'Q3044', label: 'Charlemagne', born: 748, died: 814 }],
    ['Q7742', { qid: 'Q7742', label: 'Louis XIV of France', born: 1638, died: 1715 }],
  ])
  const pack = reconcileCrossBookPeople({
    lineagePeople,
    records: [
      makeRecord({ workId: 'early-lives-of-charlemagne', key: 'charlemagne', label: 'Charlemagne', qid: 'Q3044', setting: { startYear: 742, endYear: 814 } }),
      makeRecord({ workId: 'early-lives-of-charlemagne', key: 'charles-the-great', label: 'Charles the Great', qid: 'Q3044', setting: { startYear: 742, endYear: 814 } }),
      makeRecord({ workId: 'asser-life-of-alfred', key: 'charlemagne', label: 'Charlemagne', qid: 'Q3044', setting: { startYear: 849, endYear: 893 } }),
      // Single-work QID with two aliases inside the same book -> must NOT produce a cross-book cluster
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'louis-xiv', label: 'Louis XIV', qid: 'Q7742', setting: { startYear: 1660, endYear: 1673 } }),
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'louis-le-grand', label: 'Louis le Grand', qid: 'Q7742', setting: { startYear: 1660, endYear: 1673 } }),
    ],
  })

  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  assert.equal(pack.stats.clusters, 1)
  assert.equal(pack.stats.byBasis.wikidata, 1)
  assert.equal(pack.clusters[0].id, 'cross:wikidata:Q3044')
  assert.equal(pack.clusters[0].label, 'Charlemagne')
  assert.equal(pack.clusters[0].members.length, 3)
  assert.ok(pack.clusters[0].members.every((m) => m.resourceId === m.workId))
})

test('Tier 1A flags born-after-book-setting (> endYear + 25), non-person items, and 0-sitelink stubs as anomalies without merging', () => {
  const lineagePeople = new Map([
    ['Q999001', { qid: 'Q999001', label: 'Modern Politician', born: 1812, died: 1880 }],
    ['Q999002', { qid: 'Q999002', label: 'Boundary Person', born: 1650, died: 1710 }],
    ['Q999003', { qid: 'Q999003', label: 'Just Over Boundary', born: 1651, died: 1710 }],
  ])
  const cachedWikidata = new Map([
    ['Q131969', { qid: 'Q131969', label: 'Battle of Thermopylae', born: null, died: null, p31: ['Q178561'], sitelinks: 90 }],
    ['Q115921725', { qid: 'Q115921725', label: 'Plutarch', born: null, died: null, p31: ['Q5'], sitelinks: 0 }],
  ])

  const pack = reconcileCrossBookPeople({
    lineagePeople,
    cachedWikidata,
    records: [
      // Anachronistic homonym: born 1812 vs book setting -528..-525
      makeRecord({ workId: 'an-egyptian-princess', key: 'bad-homonym', label: 'Cambyses', qid: 'Q999001', setting: { startYear: -528, endYear: -525 } }),
      makeRecord({ workId: 'galdos-canovas', key: 'real-politician', label: 'Politician', qid: 'Q999001', setting: { startYear: 1875, endYear: 1880 } }),
      // Boundary test: born === endYear + 25 (1625 + 25 = 1650) -> ALLOWED
      makeRecord({ workId: 'work-a', key: 'b1', label: 'Boundary Person', qid: 'Q999002', setting: { startYear: 1620, endYear: 1625 } }),
      makeRecord({ workId: 'work-b', key: 'b2', label: 'Boundary Person', qid: 'Q999002', setting: { startYear: 1680, endYear: 1690 } }),
      // Just over boundary: born === endYear + 26 (1625 + 26 = 1651) -> REJECTED as anomaly
      makeRecord({ workId: 'work-a', key: 'b3', label: 'Over Boundary', qid: 'Q999003', setting: { startYear: 1620, endYear: 1625 } }),
      makeRecord({ workId: 'work-b', key: 'b4', label: 'Over Boundary', qid: 'Q999003', setting: { startYear: 1680, endYear: 1690 } }),
      // Non-person Wikidata item (Battle of Thermopylae mistakenly attached to Xerxes)
      makeRecord({ workId: 'arrian-anabasis-of-alexander', key: 'xerxes-bad', label: 'Xerxes', qid: 'Q131969', setting: { startYear: -336, endYear: -323 } }),
      // 0-sitelink undated stub across two books -> must be quarantined, NOT merged!
      makeRecord({ workId: 'caesar-gallic-war', key: 'plutarch', label: 'Plutarch', qid: 'Q115921725', setting: { startYear: -58, endYear: -50 } }),
      makeRecord({ workId: 'death-of-the-gods', key: 'plutarch', label: 'Plutarch', qid: 'Q115921725', setting: { startYear: 351, endYear: 363 } }),
    ],
  })

  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  // Only Boundary Person (Q999002) should cluster
  assert.equal(pack.stats.clusters, 1)
  assert.equal(pack.clusters[0].qid, 'Q999002')

  const index = indexCrossBookPeople(pack)
  assert.equal(index.anomalousQidForEntity('an-egyptian-princess:person:bad-homonym')?.reason, 'born-after-book-setting')
  assert.match(index.anomalousQidForEntity('an-egyptian-princess:person:bad-homonym').detail, /1812.*-528\.\.-525/)
  assert.equal(index.anomalousQidForEntity('work-a:person:b3')?.reason, 'born-after-book-setting')
  assert.equal(index.anomalousQidForEntity('arrian-anabasis-of-alexander:person:xerxes-bad')?.reason, 'non-person-wikidata-item')
  assert.equal(index.anomalousQidForEntity('caesar-gallic-war:person:plutarch')?.reason, 'unverified-wikidata-stub')
  assert.equal(index.clusterForEntity('caesar-gallic-war:person:plutarch'), null)
  assert.equal(pack.stats.anomaliesFlagged, 5)
})

// ---- Tier 1B: Audited missing-QID backfill (`verified-name-era`) -------------------------------

test('Tier 1B backfills era-compatible historical figures and blocks anachronisms, conflicts, bare surnames, and identity exclusions', () => {
  const lineagePeople = new Map([
    ['Q517', { qid: 'Q517', label: 'Napoleon', born: 1769, died: 1821 }],
    ['Q1405', { qid: 'Q1405', label: 'Augustus', born: -62, died: 14 }],
    ['Q1626617', { qid: 'Q1626617', label: 'Dionisio Alcalá Galiano', born: 1760, died: 1805 }],
  ])
  const cachedWikidata = new Map([
    ['Q56582200', { qid: 'Q56582200', label: 'Tatannuaq', born: 1790, died: 1834, p31: ['Q5'], sitelinks: 8 }],
    ['Q535', { qid: 'Q535', label: 'Victor Hugo', born: null, died: null, p31: ['Q5'], sitelinks: 180 }], // unknown born -> tests offline setting guard!
  ])

  const pack = reconcileCrossBookPeople({
    lineagePeople,
    cachedWikidata,
    identityExclusions: new Set(['excluded-work\0napoleon']),
    records: [
      // Napoleon: valid QID in War and Peace, era-compatible in Galdós, ANACHRONISTIC in Vicomte de Bragelonne, excluded in excluded-work
      makeRecord({ workId: 'war-and-peace', key: 'napoleon', label: 'Napoleon', qid: 'Q517', setting: { startYear: 1805, endYear: 1820 } }),
      makeRecord({ workId: 'galdos-bailen', key: 'napoleon', label: 'Napoleón', qid: null, setting: { startYear: 1808, endYear: 1808 } }),
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'napoleon', label: 'Napoleon', qid: null, setting: { startYear: 1660, endYear: 1673 } }),
      makeRecord({ workId: 'excluded-work', key: 'napoleon', label: 'Napoleon', qid: null, setting: { startYear: 1850, endYear: 1860 } }),
      // Conflicting QIDs for "Augustus": must NEVER backfill bare "Augustus"
      makeRecord({ workId: 'work-rome', key: 'augustus', label: 'Augustus', qid: 'Q1405', setting: { startYear: 10, endYear: 20 } }),
      makeRecord({ workId: 'work-arctic', key: 'augustus', label: 'Augustus', qid: 'Q56582200', setting: { startYear: 1825, endYear: 1827 } }),
      makeRecord({ workId: 'work-other', key: 'augustus', label: 'Augustus', qid: null, setting: { startYear: 1800, endYear: 1810 } }),
      // Bare compound surname suffix ("Alcalá Galiano") must NOT backfill onto specific son/father ("Dionisio Alcalá Galiano")
      makeRecord({ workId: 'galdos-trafalgar', key: 'dionisio', label: 'Dionisio Alcalá Galiano', qid: 'Q1626617', setting: { startYear: 1805, endYear: 1805 } }),
      makeRecord({ workId: 'galdos-trafalgar', key: 'alcala', label: 'Alcalá Galiano', qid: 'Q1626617', setting: { startYear: 1805, endYear: 1805 } }),
      makeRecord({ workId: 'other-book', key: 'alcala', label: 'Alcalá Galiano', qid: null, setting: { startYear: 1850, endYear: 1860 } }),
      // Offline era guard when QID born is unknown: Victor Hugo in 1880s must NOT backfill backwards into 1640s Cinq-Mars
      makeRecord({ workId: 'el-filibusterismo', key: 'victor-hugo', label: 'Victor Hugo', qid: 'Q535', setting: { startYear: 1880, endYear: 1891 } }),
      makeRecord({ workId: 'cinq-mars', key: 'victor-hugo', label: 'Victor Hugo', qid: null, setting: { startYear: 1639, endYear: 1642 } }),
      makeRecord({ workId: 'galdos-canovas', key: 'victor-hugo', label: 'Víctor Hugo', qid: null, setting: { startYear: 1875, endYear: 1880 } }),
    ],
  })

  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  const index = indexCrossBookPeople(pack)

  const nap = index.clusterByQid('Q517')
  assert.ok(nap)
  assert.equal(nap.basis, 'verified-name')
  assert.deepEqual(nap.members.map((m) => m.entityId), [
    'galdos-bailen:person:napoleon',
    'war-and-peace:person:napoleon',
  ])
  assert.equal(index.clusterForEntity('vicomte-de-bragelonne:person:napoleon'), null)
  assert.equal(index.clusterForEntity('excluded-work:person:napoleon'), null)
  assert.equal(index.clusterForEntity('work-other:person:augustus'), null)
  assert.equal(index.clusterForEntity('other-book:person:alcala'), null)

  const hugo = index.clusterByQid('Q535')
  assert.ok(hugo)
  assert.deepEqual(hugo.members.map((m) => m.entityId), [
    'el-filibusterismo:person:victor-hugo',
    'galdos-canovas:person:victor-hugo',
  ])
  assert.equal(index.clusterForEntity('cinq-mars:person:victor-hugo'), null)
})

test('Tier 1B honors LLM borderline rejection verdicts via llmDecisions', () => {
  const lineagePeople = new Map([['Q517', { qid: 'Q517', label: 'Napoleon', born: 1769, died: 1821 }]])
  const pack = reconcileCrossBookPeople({
    lineagePeople,
    llmDecisions: new Map([['novel-x:person:napoleon', false]]),
    records: [
      makeRecord({ workId: 'war-and-peace', key: 'napoleon', label: 'Napoleon', qid: 'Q517', setting: { startYear: 1805, endYear: 1820 } }),
      makeRecord({ workId: 'novel-x', key: 'napoleon', label: 'Napoleon', qid: null, setting: { startYear: 1850, endYear: 1860 } }),
    ],
  })
  assert.equal(pack.stats.clusters, 0)
})

// ---- Tier 2: Bible TIPNR <-> Wikidata Bridge & Odyssey Bridge ----------------------------------

test('Tier 2 emits Bible TIPNR bridge ONLY when verified present in installed TIPNR, with graceful fallback when absent', () => {
  const baseRecords = [
    makeRecord({ workId: 'death-of-the-gods', key: 'jesus-christ', label: 'Jesus Christ', qid: 'Q302', setting: { startYear: 351, endYear: 363 } }),
    makeRecord({ workId: 'asser-life-of-alfred', key: 'paul', label: 'Paul', qid: 'Q9200', setting: { startYear: 849, endYear: 893 } }),
  ]

  // Case 1: No Bible TIPNR installed (CI environment) -> zero Bible members, zero errors!
  const withoutBible = reconcileCrossBookPeople({
    records: baseRecords,
    tipnrPeopleById: new Map(),
    sources: { workNamesCount: 2, hasBible: false, hasLineage: false, hasOdyssey: false },
  })
  assert.deepEqual(validateCrossBookPeoplePack(withoutBible), [])
  assert.equal(withoutBible.stats.byBasis['bible-wikidata'], 0)
  assert.equal(withoutBible.stats.clusters, 0)

  // Case 2: Only Jesus verified present in TIPNR (Paul absent) -> ONLY Jesus bridged!
  const partialTipnr = new Map([
    ['bible:tipnr:Jesus@Isa.7.14-Rev', { entityId: 'bible:tipnr:Jesus@Isa.7.14-Rev', corpusId: 'bible', workId: 'bible', resourceId: 'bible-evidence', label: 'Jesus' }],
  ])
  const withBible = reconcileCrossBookPeople({
    records: baseRecords,
    tipnrPeopleById: partialTipnr,
    bibleBridge: BIBLE_WIKIDATA_BRIDGE,
    sources: { workNamesCount: 2, hasBible: true, hasLineage: false, hasOdyssey: false },
  })
  assert.deepEqual(validateCrossBookPeoplePack(withBible), [])
  assert.equal(withBible.stats.byBasis['bible-wikidata'], 1)
  const jesus = withBible.clusters[0]
  assert.equal(jesus.id, 'cross:wikidata:Q302')
  assert.equal(jesus.basis, 'bible-wikidata')
  const bibleMember = jesus.members.find((m) => m.corpusId === 'bible')
  assert.ok(bibleMember)
  assert.equal(bibleMember.entityId, 'bible:tipnr:Jesus@Isa.7.14-Rev')
  assert.equal(bibleMember.resourceId, 'bible-evidence')
  assert.equal(bibleMember.matchMethod, 'bible-tipnr-bridge')
  assert.equal(withBible.clusters.find((c) => c.qid === 'Q9200'), undefined)
})

test('Tier 2B bridges Odyssey Homeric figures ONLY when verified in installed Odyssey', () => {
  const pack = reconcileCrossBookPeople({
    odysseyBridge: ODYSSEY_WIKIDATA_BRIDGE,
    records: [
      makeRecord({ workId: 'odyssey', corpusId: 'odyssey', resourceId: 'odyssey-annotations', key: 'odysseus', label: 'Odysseus' }),
      makeRecord({ workId: 'an-egyptian-princess', key: 'odysseus', label: 'Odysseus', setting: { startYear: -527, endYear: -524 } }),
      makeRecord({ workId: 'war-and-peace', key: 'ulysses', label: 'Ulysses', setting: { startYear: 1805, endYear: 1820 } }),
    ],
  })
  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  const ody = pack.clusters.find((c) => c.qid === 'Q47231')
  assert.ok(ody)
  assert.equal(ody.members.length, 3)
  assert.ok(ody.members.some((m) => m.entityId === 'odyssey:person:odysseus' && m.matchMethod === 'odyssey-bridge' && m.resourceId === 'odyssey-annotations'))
})

// ---- Tier 3: Literary cycles + strict anti-collision rules -------------------------------------

test('Tier 3 reconciles Dumas, Rizal, Norse sagas, and Eddas while blocking generic names, QID conflicts, peerage heirs, and category conflicts', () => {
  const lineagePeople = new Map([
    ['Q313817', { qid: 'Q313817', label: 'George Villiers, 1st Duke of Buckingham', born: 1592, died: 1628 }],
    ['Q206123', { qid: 'Q206123', label: 'Harald Fairhair', born: 850, died: 932 }],
  ])

  const pack = reconcileCrossBookPeople({
    lineagePeople,
    records: [
      // Dumas: d'Artagnan via attested form `d’Artagnan` on `gascon`!
      makeRecord({ workId: 'three-musketeers', key: 'd-artagnan', label: 'd’Artagnan', qid: 'Q12306805', forms: ['d’Artagnan'], setting: { startYear: 1625, endYear: 1628 } }),
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'gascon', label: 'Gascon', forms: ['d’Artagnan', 'Gascon'], setting: { startYear: 1660, endYear: 1673 } }),
      // Dumas: hereditary peerage guard — 1st Duke of Buckingham (died 1628) vs 2nd Duke (1660..1673) must NOT merge!
      makeRecord({ workId: 'three-musketeers', key: 'buckingham', label: 'Duke of Buckingham', qid: 'Q313817', setting: { startYear: 1625, endYear: 1628 } }),
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'duke-of-buckingham', label: 'Duke of Buckingham', setting: { startYear: 1660, endYear: 1673 } }),
      // Dumas: generic single name "Louis" must NEVER merge
      makeRecord({ workId: 'three-musketeers', key: 'louis', label: 'Louis', setting: { startYear: 1625, endYear: 1628 } }),
      makeRecord({ workId: 'vicomte-de-bragelonne', key: 'louis', label: 'Louis', setting: { startYear: 1660, endYear: 1673 } }),
      // Rizal: Crisóstomo Ibarra <-> Simoun explicit cycle alias
      makeRecord({ workId: 'noli-me-tangere', key: 'crisostomo-ibarra', label: 'Crisostomo Ibarra', setting: { startYear: 1880, endYear: 1887 } }),
      makeRecord({ workId: 'el-filibusterismo', key: 'simoun', label: 'Simoun', setting: { startYear: 1880, endYear: 1891 } }),
      // Rizal: conflicting QIDs inside the same cycle must NEVER merge
      makeRecord({ workId: 'noli-me-tangere', key: 'rival', label: 'Rival Name', qid: 'Q111', setting: { startYear: 1880, endYear: 1887 } }),
      makeRecord({ workId: 'el-filibusterismo', key: 'rival', label: 'Rival Name', qid: 'Q222', setting: { startYear: 1880, endYear: 1891 } }),
      // Norse sagas: Harald Fairhair (orthography) + Snorri the Priest -> MERGE; bare Gunnar -> DO NOT MERGE
      makeRecord({ workId: 'heimskringla', key: 'harald-fairhair', label: 'Harald Fairhair', qid: 'Q206123', setting: { startYear: 850, endYear: 1177 } }),
      makeRecord({ workId: 'egils-saga', key: 'harold-fairhair', label: 'Harold Fairhair', setting: { startYear: 850, endYear: 1000 } }),
      makeRecord({ workId: 'eyrbyggja-saga', key: 'snorri-the-priest', label: 'Snorri the Priest', setting: { startYear: 880, endYear: 1031 } }),
      makeRecord({ workId: 'bandamanna-saga', key: 'snorri-the-priest', label: 'Snorri the Priest', setting: { startYear: 1050, endYear: 1060 } }),
      makeRecord({ workId: 'egils-saga', key: 'gunnar', label: 'Gunnar', setting: { startYear: 850, endYear: 1000 } }),
      makeRecord({ workId: 'eyrbyggja-saga', key: 'gunnar', label: 'Gunnar', setting: { startYear: 880, endYear: 1031 } }),
      // Galdós: apostrophe-prefixed single surname "O'Donnell" must NOT pass strictMultiWord
      makeRecord({ workId: 'galdos-gerona', key: 'o-donnell', label: "O'Donnell", setting: { startYear: 1809, endYear: 1809 } }),
      makeRecord({ workId: 'galdos-canovas', key: 'o-donnell', label: "O'Donnell", setting: { startYear: 1875, endYear: 1880 } }),
      // Eddas: Loki/Loke merges, Var(dwarf) vs Var(deity) must NOT merge!
      makeRecord({ workId: 'poetic-edda', corpusId: 'poetic-edda', resourceId: 'edda-editions', key: 'loki', label: 'Loki', corpusCategory: 'deity' }),
      makeRecord({ workId: 'prose-edda', corpusId: 'prose-edda', resourceId: 'edda-editions', key: 'loke', label: 'Loke', corpusCategory: 'deity' }),
      makeRecord({ workId: 'poetic-edda', corpusId: 'poetic-edda', resourceId: 'edda-editions', key: 'var', label: 'Var', corpusCategory: 'dwarf' }),
      makeRecord({ workId: 'prose-edda', corpusId: 'prose-edda', resourceId: 'edda-editions', key: 'var', label: 'Var', corpusCategory: 'deity' }),
    ],
  })

  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  const idx = indexCrossBookPeople(pack)

  // Verified cycle links
  const dart = idx.clusterForEntity('three-musketeers:person:d-artagnan')
  assert.ok(dart)
  assert.equal(dart.basis, 'cycle')
  assert.ok(dart.members.some((m) => m.entityId === 'vicomte-de-bragelonne:person:gascon'))

  const ibarra = idx.clusterForEntity('noli-me-tangere:person:crisostomo-ibarra')
  assert.ok(ibarra)
  assert.ok(ibarra.members.some((m) => m.entityId === 'el-filibusterismo:person:simoun'))

  const fairhair = idx.clusterForEntity('heimskringla:person:harald-fairhair')
  assert.ok(fairhair)
  assert.ok(fairhair.members.some((m) => m.entityId === 'egils-saga:person:harold-fairhair'))

  const snorri = idx.clusterForEntity('eyrbyggja-saga:person:snorri-the-priest')
  assert.ok(snorri)
  assert.ok(snorri.members.some((m) => m.entityId === 'bandamanna-saga:person:snorri-the-priest'))

  const loki = idx.clusterForEntity('poetic-edda:person:loki')
  assert.ok(loki)
  assert.ok(loki.members.some((m) => m.entityId === 'prose-edda:person:loke'))

  // Verified anti-collision rejections
  assert.equal(idx.clusterForEntity('three-musketeers:person:buckingham'), null)
  assert.equal(idx.clusterForEntity('three-musketeers:person:louis'), null)
  assert.equal(idx.clusterForEntity('noli-me-tangere:person:rival'), null)
  assert.equal(idx.clusterForEntity('egils-saga:person:gunnar'), null)
  assert.equal(idx.clusterForEntity('galdos-gerona:person:o-donnell'), null)
  assert.equal(idx.clusterForEntity('poetic-edda:person:var'), null)
})

// ---- Runtime validator, dynamic installed filtering & Library partitioning ---------------------

test('validateCrossBookPeoplePack enforces zero prose, unique IDs, >= 2 distinct works, and consistent stats', () => {
  const validPack = {
    format: CROSS_BOOK_PEOPLE_FORMAT,
    generatedAt: '2026-12-27T12:00:00Z',
    sources: { workNamesCount: 2, hasBible: false, hasLineage: true, hasOdyssey: false },
    stats: { clusters: 1, members: 2, byBasis: { wikidata: 1, 'bible-wikidata': 0, cycle: 0, 'verified-name': 0 }, anomaliesFlagged: 0 },
    clusters: [
      {
        id: 'cross:wikidata:Q3044',
        label: 'Charlemagne',
        qid: 'Q3044',
        basis: 'wikidata',
        members: [
          { entityId: 'early-lives-of-charlemagne:person:charlemagne', corpusId: 'historical-literature', workId: 'early-lives-of-charlemagne', resourceId: 'early-lives-of-charlemagne', label: 'Charlemagne', matchMethod: 'qid' },
          { entityId: 'asser-life-of-alfred:person:charlemagne', corpusId: 'historical-literature', workId: 'asser-life-of-alfred', resourceId: 'asser-life-of-alfred', label: 'Charlemagne', matchMethod: 'qid' },
        ],
      },
    ],
    anomalies: [],
  }
  assert.deepEqual(validateCrossBookPeoplePack(validPack), [])

  // Forbidden raw prose field anywhere in pack
  const withProse = structuredClone(validPack)
  withProse.clusters[0].members[0].excerpt = 'Charles the Great ruled the Franks.'
  assert.ok(validateCrossBookPeoplePack(withProse).some((p) => p.includes('forbidden raw prose')))

  // Fewer than 2 distinct works
  const singleWork = structuredClone(validPack)
  singleWork.clusters[0].members[1].workId = 'early-lives-of-charlemagne'
  singleWork.clusters[0].members[1].entityId = 'early-lives-of-charlemagne:person:charles'
  assert.ok(validateCrossBookPeoplePack(singleWork).some((p) => p.includes('at least 2 distinct works')))

  // Mismatched stats
  const badStats = structuredClone(validPack)
  badStats.stats.members = 99
  assert.ok(validateCrossBookPeoplePack(badStats).some((p) => p.includes('stats.members')))

  // Missing QID on wikidata cluster
  const missingQid = structuredClone(validPack)
  delete missingQid.clusters[0].qid
  assert.ok(validateCrossBookPeoplePack(missingQid).some((p) => p.includes('requires a qid')))
})

test('indexCrossBookPeople dynamically filters by installed works and cleanly partitions installed vs available Library entries', () => {
  const pack = {
    format: CROSS_BOOK_PEOPLE_FORMAT,
    generatedAt: '2026-12-27T12:00:00Z',
    sources: { workNamesCount: 3, hasBible: true, hasLineage: true, hasOdyssey: false },
    stats: { clusters: 1, members: 4, byBasis: { wikidata: 0, 'bible-wikidata': 1, cycle: 0, 'verified-name': 0 }, anomaliesFlagged: 1 },
    clusters: [
      {
        id: 'cross:wikidata:Q302',
        label: 'Jesus Christ',
        qid: 'Q302',
        basis: 'bible-wikidata',
        members: [
          { entityId: 'bible:tipnr:Jesus@Isa.7.14-Rev', corpusId: 'bible', workId: 'bible', resourceId: 'bible-evidence', label: 'Jesus', matchMethod: 'bible-tipnr-bridge' },
          // Two same-work alias keys in death-of-the-gods
          { entityId: 'death-of-the-gods:person:christ', corpusId: 'historical-literature', workId: 'death-of-the-gods', resourceId: 'death-of-the-gods', label: 'Christ', matchMethod: 'qid' },
          { entityId: 'death-of-the-gods:person:jesus-christ', corpusId: 'historical-literature', workId: 'death-of-the-gods', resourceId: 'death-of-the-gods', label: 'Jesus Christ', matchMethod: 'qid' },
          { entityId: 'commynes-memoirs:person:jesus-christ', corpusId: 'historical-literature', workId: 'commynes-memoirs', resourceId: 'commynes-memoirs', label: 'Jesus Christ', matchMethod: 'qid' },
        ],
      },
    ],
    anomalies: [
      { entityId: 'foo:person:bar', workId: 'foo', label: 'Bar', qid: 'Q123', reason: 'born-after-book-setting', detail: 'born 1900 vs book setting 100..200' },
    ],
  }

  const index = indexCrossBookPeople(pack)
  assert.ok(index)

  // Unfiltered lookups
  assert.equal(index.clusterForEntity('death-of-the-gods:person:jesus-christ')?.id, 'cross:wikidata:Q302')
  assert.equal(index.siblingsForEntity('death-of-the-gods:person:jesus-christ').length, 3)
  assert.equal(index.siblingsForEntity('death-of-the-gods:person:jesus-christ', { excludeSameWork: true }).length, 2)
  assert.equal(index.clusterById('cross:wikidata:Q302')?.qid, 'Q302')
  assert.equal(index.clusterByQid('Q302')?.id, 'cross:wikidata:Q302')
  assert.equal(index.anomalousQidForEntity('foo:person:bar')?.qid, 'Q123')

  // Scenario 1: ONLY `death-of-the-gods` is installed (even though it has 2 same-work keys!).
  // Cross-book cluster & installed siblings MUST be hidden; Library `available` still surfaces uninstalled books!
  const onlyOneWork = new Set(['death-of-the-gods'])
  assert.equal(index.clusterForEntity('death-of-the-gods:person:jesus-christ', { installed: onlyOneWork }), null)
  assert.deepEqual(index.siblingsForEntity('death-of-the-gods:person:jesus-christ', { installed: onlyOneWork }), [])

  const partOne = index.partitionSiblingsForEntity('death-of-the-gods:person:jesus-christ', onlyOneWork, { excludeSameWork: true })
  assert.equal(partOne.hasInstalledCrossBook, false)
  assert.deepEqual(partOne.installed, [])
  assert.deepEqual(partOne.available.map((m) => m.resourceId), ['bible-evidence', 'commynes-memoirs'])
  assert.ok(partOne.available.every((m) => m.installed === false))

  // Scenario 2: `death-of-the-gods` AND `bible-evidence` installed; `commynes-memoirs` still in Library.
  const twoInstalledPredicate = (member) => member.resourceId === 'death-of-the-gods' || member.resourceId === 'bible-evidence'
  const filteredCluster = index.clusterForEntity('death-of-the-gods:person:jesus-christ', { isInstalled: twoInstalledPredicate })
  assert.ok(filteredCluster)
  assert.deepEqual(filteredCluster.members.map((m) => m.workId), ['bible', 'death-of-the-gods', 'death-of-the-gods'])
  assert.ok(filteredCluster.members.every((m) => m.installed === true))

  const installedSibs = index.siblingsForEntity('death-of-the-gods:person:jesus-christ', { isInstalled: twoInstalledPredicate, excludeSameWork: true })
  assert.equal(installedSibs.length, 1)
  assert.equal(installedSibs[0].entityId, 'bible:tipnr:Jesus@Isa.7.14-Rev')
  assert.equal(installedSibs[0].installed, true)

  // Annotated full sibling view (includeAvailable: true)
  const annotatedSibs = index.siblingsForEntity('death-of-the-gods:person:jesus-christ', { isInstalled: twoInstalledPredicate, includeAvailable: true, excludeSameWork: true })
  assert.deepEqual(
    annotatedSibs.map((m) => ({ workId: m.workId, installed: m.installed })),
    [{ workId: 'bible', installed: true }, { workId: 'commynes-memoirs', installed: false }],
  )

  // Partitioned view separates installed vs Library available cleanly
  const partTwo = index.partitionSiblingsForEntity('death-of-the-gods:person:jesus-christ', twoInstalledPredicate, { excludeSameWork: true })
  assert.equal(partTwo.hasInstalledCrossBook, true)
  assert.deepEqual(partTwo.installed.map((m) => m.resourceId), ['bible-evidence'])
  assert.deepEqual(partTwo.available.map((m) => m.resourceId), ['commynes-memoirs'])

  // Standalone partitionSiblingsByInstalled helper
  const standalone = partitionSiblingsByInstalled(
    index.siblingsForEntity('death-of-the-gods:person:jesus-christ', { excludeSameWork: true }),
    ['bible-evidence'],
  )
  assert.deepEqual(standalone.installed.map((m) => m.workId), ['bible'])
  assert.deepEqual(standalone.available.map((m) => m.workId), ['commynes-memoirs'])

  // Scenario 3: Queried entity belongs to an UNINSTALLED work -> hidden in installed-only mode!
  assert.equal(index.clusterForEntity('commynes-memoirs:person:jesus-christ', { isInstalled: twoInstalledPredicate }), null)
  assert.deepEqual(index.siblingsForEntity('commynes-memoirs:person:jesus-christ', { isInstalled: twoInstalledPredicate }), [])
})

// ---- mtime + size cached loader ----------------------------------------------------------------

test('loadCrossBookPeopleIndex caches by (mtime, size), reloads on file update, and returns null gracefully when absent', async () => {
  clearCrossBookPeopleCache()
  const dir = mkdtempSync(join(tmpdir(), 'minnex-cross-book-test-'))
  try {
    const missing = join(dir, 'does-not-exist.json')
    assert.equal(await loadCrossBookPeopleIndex(missing), null)

    const filePath = join(dir, 'cross-book-people.json')
    const makePack = (label) => ({
      format: CROSS_BOOK_PEOPLE_FORMAT,
      generatedAt: '2026-12-27T12:00:00Z',
      sources: { workNamesCount: 2, hasBible: false, hasLineage: false, hasOdyssey: false },
      stats: { clusters: 1, members: 2, byBasis: { wikidata: 1, 'bible-wikidata': 0, cycle: 0, 'verified-name': 0 }, anomaliesFlagged: 0 },
      clusters: [
        {
          id: 'cross:wikidata:Q3044',
          label,
          qid: 'Q3044',
          basis: 'wikidata',
          members: [
            { entityId: 'work-a:person:charlemagne', corpusId: 'historical-literature', workId: 'work-a', resourceId: 'work-a', label, matchMethod: 'qid' },
            { entityId: 'work-b:person:charlemagne', corpusId: 'historical-literature', workId: 'work-b', resourceId: 'work-b', label, matchMethod: 'qid' },
          ],
        },
      ],
      anomalies: [],
    })

    writeFileSync(filePath, JSON.stringify(makePack('Charlemagne')), 'utf8')
    const first = await loadCrossBookPeopleIndex(filePath)
    const second = await loadCrossBookPeopleIndex(filePath)
    assert.ok(first)
    assert.strictEqual(first, second, 'expected identical cached index instance when mtime and size are unchanged')
    assert.equal(first.clusterByQid('Q3044')?.label, 'Charlemagne')

    // Write modified content with different size -> cache invalidates automatically
    writeFileSync(filePath, JSON.stringify(makePack('Charlemagne (Charles the Great)')), 'utf8')
    const third = await loadCrossBookPeopleIndex(filePath)
    assert.ok(third)
    assert.notStrictEqual(third, first)
    assert.equal(third.clusterByQid('Q3044')?.label, 'Charlemagne (Charles the Great)')
  } finally {
    clearCrossBookPeopleCache()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---- Generated pack verification (`reviewed-sources/cross-book-people.json`) -------------------

test('generated reviewed-sources/cross-book-people.json is valid, prose-free, catalog-aligned, and free of known false merges', () => {
  const packPath = join(REPO_ROOT, 'reviewed-sources', 'cross-book-people.json')
  const pack = JSON.parse(readFileSync(packPath, 'utf8'))

  assert.deepEqual(validateCrossBookPeoplePack(pack), [])
  assert.ok(pack.stats.clusters > 100)
  assert.ok(pack.stats.members > 300)

  const catalogIds = new Set(releaseResourceCatalog.map((r) => r.id))
  for (const cluster of pack.clusters) {
    for (const member of cluster.members) {
      assert.ok(member.resourceId && catalogIds.has(member.resourceId), `unknown resourceId ${member.resourceId} on ${member.entityId}`)
    }
  }

  const index = indexCrossBookPeople(pack)
  assert.ok(index)

  // Real famous cross-book clusters
  assert.ok(index.clusterByQid('Q3044')?.members.length >= 6, 'Charlemagne cluster')
  assert.ok(index.clusterByQid('Q517')?.members.length >= 20, 'Napoleon cluster')
  assert.ok(index.clusterByQid('Q9068')?.members.length >= 9, 'Voltaire cluster')
  assert.ok(index.clusterByQid('Q7742')?.members.length >= 5, 'Louis XIV cluster')
  assert.ok(index.clusterForEntity('three-musketeers:person:d-artagnan')?.members.some((m) => m.entityId === 'vicomte-de-bragelonne:person:gascon'), 'd’Artagnan across Dumas')
  assert.ok(index.clusterForEntity('noli-me-tangere:person:crisostomo-ibarra')?.members.some((m) => m.entityId === 'el-filibusterismo:person:simoun'), 'Ibarra / Simoun across Rizal')
  assert.ok(index.clusterForEntity('heimskringla:person:harald-fairhair')?.members.some((m) => m.entityId === 'egils-saga:person:harold-fairhair'), 'Harald Fairhair across Norse sagas')
  assert.ok(index.clusterForEntity('eyrbyggja-saga:person:snorri-the-priest')?.members.some((m) => m.entityId === 'bandamanna-saga:person:snorri-the-priest'), 'Snorri the Priest across Norse sagas')

  // Known false-merge traps must stay unmerged
  assert.equal(index.clusterForEntity('vicomte-de-bragelonne:person:napoleon'), null)
  assert.equal(index.clusterForEntity('an-egyptian-princess:person:aristotle'), null)
  assert.equal(index.clusterForEntity('an-egyptian-princess:person:cicero'), null)
  assert.equal(index.clusterForEntity('cinq-mars:person:victor-hugo'), null)
  assert.equal(index.clusterForEntity('vicomte-de-bragelonne:person:duke-of-buckingham'), null)
  assert.equal(index.clusterForEntity('war-and-peace:person:maria-theresa'), null)
  assert.equal(index.clusterForEntity('galdos-gerona:person:o-donnell'), null)
  assert.equal(index.clusterForEntity('galdos-trafalgar:person:alcalá-galiano'), null)
  assert.equal(index.clusterForEntity('egils-saga:person:gunnar'), null)
})
