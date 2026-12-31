// Coverage for server/graph/tipnr.mjs (docs/spec.md 7.7, 8.4-8.9; issue #5 relationship graph): the
// pure parser that turns the installed STEPBible TIPNR flat file into graph nodes, kinship/descent/
// founder edges, and tribe/nation group memberships. Synthetic tests always run and exercise the
// marker/edge-direction/malformed-input rules against small hand-built fixtures shaped exactly like
// the real file's tab-separated grammar (see tipnr.mjs's header comment for the full format).
// The authentic-gated test parses the real installed file and asserts the EXACT totals measured
// against it (mirrors tests/atlas-bible-geography.test.mjs's exact-pinned-count convention),
// skipped unless MEMEX_STUDY_AUTHENTIC_DATA_ROOT is set.

import assert from 'node:assert/strict'
import test from 'node:test'

import { eraForDescription, parseTipnr } from '../server/graph/tipnr.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { readTarGzipEntries } from '../server/archive.mjs'
// The same kind -> family table tipnr.mjs itself uses, imported directly so the authentic test
// asserts real consistency rather than restating a hard-coded table that could drift.
import { familyOf as familyOfFixture } from '../server/graph/relationship-kinds.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }

const OSIS_ADDRESS_PATTERN = /^bible:osis:[A-Z0-9]{2,4}\.\d+\.\d+$/

// ---------------------------------------------------------------------------
// Synthetic fixture builder -- mirrors the real file's exact tab-separated grammar (see
// server/graph/tipnr.mjs's header comment): a marker line, a 9-column header row, "– " sub-record
// rows, then @Briefest/@Brief/@Short/@Article lines.
// ---------------------------------------------------------------------------

// Extracts the FirstRef verse token from a "Name@FirstRef[-LastBook]=Strong" key, e.g.
// "Amram@Gen.1.1=H1000" -> "Gen.1.1" (used as the default AllRefs value for a fixture's sole
// sub-record, so a fixture that doesn't care about refs still gets one resolvable ref token).
function firstRefOf(key) {
  const atIndex = key.indexOf('@')
  if (atIndex < 0) return ''
  return key.slice(atIndex + 1).split('=')[0].split('-')[0]
}

function personRecord({ key, description = 'Test person', parents = '', siblings = '', partners = '', offspring = '', tribe = '', type = 'Male', named, short, brief, article }) {
  const header = [key, description, parents, siblings, partners, offspring, tribe, `#${description}.`, type].join('\t')
  const lines = [header]
  for (const entry of named ?? [{ ref: key, refs: firstRefOf(key) }]) {
    lines.push(['– Named', entry.ref ?? key, 'H0001«H0001=x', entry.name ?? key.split('@')[0], 'https://www.stepbible.org/?q=x', entry.refs ?? ''].join('\t'))
  }
  if (short) lines.push(`@Short= ${short}`)
  if (brief) lines.push(`@Brief= ${brief}`)
  if (article) lines.push(`@Article= ${article}`)
  return { label: 'PERSON(s)', lines }
}

function placeRecord({ key, openBibleName = '', founder = '', geoArea = '', type = 'Place', refs }) {
  const header = [key, openBibleName, founder, '', '', '', geoArea, '#A place.', type].join('\t')
  const lines = [
    header,
    ['– Named', key, 'H2000«H2000=x', openBibleName || key.split('@')[0], 'https://www.stepbible.org/?q=x', refs ?? firstRefOf(key)].join('\t'),
  ]
  return { label: 'PLACE', lines }
}

function buildFixture(records) {
  return records.map((record) => `$========== ${record.label}\n${record.lines.join('\n')}`).join('\n')
}

function nodeById(nodes, id) {
  return nodes.find((node) => node.id === id)
}

function edgesOfKind(edges, kind) {
  return edges.filter((edge) => edge.kind === kind)
}

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run)
// ---------------------------------------------------------------------------

// A place whose rows name it by several forms, shaped like TIPNR's Rome (Jhn.11.48 "Roman",
// Act.2.10 "Rome", Act.16.12 "Roman colony").
function namedPlaceRecord(key, ownName, forms) {
  const header = [key, ownName, '', '', '', '', '>', '#A location.', 'Place'].join('	')
  const rows = forms.map(([form, ref], index) => [index === 0 ? '– Named' : '– (same form as previous)', key, 'G4514«G4514=x', form, 'https://www.stepbible.org/?q=x', ref].join('	'))
  return { label: 'PLACE', lines: [header, ...rows] }
}

test('a place is titled by the name it is filed under when its references use it, never by a made-up name', () => {
  const { nodes, nameFormsByNodeId } = parseTipnr(buildFixture([
    namedPlaceRecord('Rome@Jhn.11.48-Phm=G4514', 'Rome', [['Roman', 'Jhn.11.48'], ['Rome', 'Act.2.10'], ['Roman colony', 'Act.16.12']]),
    namedPlaceRecord('Zemaraim@Jos.18.22=H6787', 'Zemaraim', [['Mount Zemaraim', 'Jos.18.22'], ['Zemaraim', 'Jos.18.22']]),
    namedPlaceRecord('Libya@2Ch.12.3-Act=H3864', 'Libya', [['Libyan', '2Ch.12.3'], ['Kub', 'Ezk.30.5']]),
  ]))
  assert.equal(nodeById(nodes, 'bible:tipnr:Rome@Jhn.11.48-Phm').label, 'Rome')
  assert.deepEqual(nameFormsByNodeId.get('bible:tipnr:Rome@Jhn.11.48-Phm'), ['Roman', 'Rome', 'Roman colony'])
  // A first name with more words than the filed name keeps them.
  assert.equal(nodeById(nodes, 'bible:tipnr:Zemaraim@Jos.18.22').label, 'Mount Zemaraim')
  // A filed name the references never use is not put in their place.
  assert.equal(nodeById(nodes, 'bible:tipnr:Libya@2Ch.12.3-Act').label, 'Libyan')
})

test('sibling records for one figure merge into one node while distinct same-named figures stay apart', () => {
  // The installed file really carries Abaddon@Job.26.6 AND Abaddon@Job.26.6-Pro — same
  // label, kind, category, and first reference; the directory showed both (issue #51).
  const text = buildFixture([
    personRecord({ key: 'Abaddon@Job.26.6=H0011', type: 'Supernatural', short: 'The destroyer.', named: [{ ref: 'Abaddon@Job.26.6', refs: 'Job.26.6' }] }),
    personRecord({ key: 'Abaddon@Job.26.6-Pro=H0011', type: 'Supernatural', named: [{ ref: 'Abaddon@Job.26.6-Pro', refs: 'Job.26.6; Pro.15.11' }] }),
    // Two DIFFERENT Marys: same label and kind, different first references — never merged.
    personRecord({ key: 'Mary@Mat.1.16=H0020', type: 'Female', short: 'Mother of Jesus.' }),
    personRecord({ key: 'Mary@Luk.10.39=H0021', type: 'Female', short: 'Sister of Martha.' }),
  ])
  const { nodes, warnings } = parseTipnr(text)
  const abaddons = nodes.filter((node) => node.label === 'Abaddon')
  assert.equal(abaddons.length, 1)
  // The survivor carries both records' references, deduplicated by address.
  assert.deepEqual(abaddons[0].corpusRefs.map((reference) => reference.start), ['bible:osis:JOB.26.6', 'bible:osis:PRO.15.11'])
  assert.equal(nodes.filter((node) => node.label === 'Mary').length, 2)
  assert.ok(warnings.some((warning) => warning.includes('Merged sibling records for Abaddon')))
})

test('parseTipnr resolves parents/siblings/partners/offspring cross-references into kinship edges with the from-performs-kind-on-to convention, and dedupes a fact stated from both sides', () => {
  const text = buildFixture([
    personRecord({ key: 'Amram@Gen.1.1=H1000', tribe: 'Tribe of Levi', short: 'Father of Aaron and Moses.' }),
    personRecord({ key: 'Jochebed@Gen.1.2=H1001', type: 'Female', short: 'Mother of Aaron and Moses.' }),
    personRecord({
      key: 'Aaron@Gen.1.3=H1002',
      parents: 'Amram@Gen.1.1 + Jochebed@Gen.1.2',
      siblings: 'Moses@Gen.1.4',
      partners: 'Elisheba@Gen.1.6',
      offspring: 'Nadab@Gen.1.7',
      tribe: 'Tribe of Levi',
      short: 'High priest, brother of Moses.',
    }),
    personRecord({
      key: 'Moses@Gen.1.4=H1003',
      parents: 'Amram@Gen.1.1 + Jochebed@Gen.1.2',
      siblings: 'Aaron@Gen.1.3', // states the SAME sibling fact from the other side -- must dedupe to one edge
      tribe: 'Tribe of Levi',
      short: 'Leader of Israel.',
    }),
    personRecord({ key: 'Elisheba@Gen.1.6=H1005', type: 'Female', short: "Aaron's wife." }),
    personRecord({ key: 'Nadab@Gen.1.7=H1006', short: "Aaron's son." }),
  ])

  const { nodes, edges, warnings } = parseTipnr(text)
  assert.equal(nodes.length, 6)
  assert.deepEqual(warnings, [])

  const aaronId = 'bible:tipnr:Aaron@Gen.1.3'
  const amramId = 'bible:tipnr:Amram@Gen.1.1'
  const mosesId = 'bible:tipnr:Moses@Gen.1.4'

  // Parents column: from=parent, to=child.
  const parentEdges = edgesOfKind(edges, 'parent-of').filter((edge) => edge.to === aaronId)
  assert.equal(parentEdges.length, 2) // Amram->Aaron, Jochebed->Aaron
  assert.ok(parentEdges.some((edge) => edge.from === amramId))
  assert.equal(parentEdges[0].family, 'kinship-household')
  assert.equal(parentEdges[0].confidence, 'high')
  assert.equal(parentEdges[0].status, 'asserted')
  assert.ok(parentEdges[0].evidence.length > 0)

  // Offspring column restates the SAME Amram->Aaron fact (via Amram's own record having no
  // offspring listed here, but Aaron's Parents does) -- and Aaron/Moses share Amram+Jochebed as
  // parents without duplicating the Amram->Aaron edge.
  assert.equal(edgesOfKind(edges, 'parent-of').filter((edge) => edge.from === amramId && edge.to === aaronId).length, 1)

  // Siblings: symmetric, stated from BOTH Aaron's and Moses's own records -- dedupes to exactly one edge.
  const siblingEdges = edgesOfKind(edges, 'sibling-of')
  assert.equal(siblingEdges.length, 1)
  assert.equal(siblingEdges[0].symmetric, true)
  assert.ok(
    (siblingEdges[0].from === aaronId && siblingEdges[0].to === mosesId)
    || (siblingEdges[0].from === mosesId && siblingEdges[0].to === aaronId),
  )

  // Partners: from=this entity, to=partner.
  const partnerEdges = edgesOfKind(edges, 'partner-of')
  assert.equal(partnerEdges.length, 1)
  assert.equal(partnerEdges[0].from, aaronId)
  assert.equal(partnerEdges[0].to, 'bible:tipnr:Elisheba@Gen.1.6')
  assert.equal(partnerEdges[0].symmetric, true)

  // Offspring: from=this entity (parent), to=child -- same kind/direction as the Parents case.
  assert.equal(edgesOfKind(edges, 'parent-of').filter((edge) => edge.from === aaronId && edge.to === 'bible:tipnr:Nadab@Gen.1.7').length, 1)

  // Group membership: "Tribe of Levi" synthesizes one shared Group across Amram/Aaron/Moses.
  const levi = nodeById(nodes, aaronId).groupIds[0]
  assert.ok(levi)
  const { groups, memberships } = parseTipnr(text)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].label, 'Tribe of Levi')
  assert.ok(groups[0].memberIds.includes(amramId))
  assert.ok(groups[0].memberIds.includes(aaronId))
  assert.ok(groups[0].memberIds.includes(mosesId))
  assert.equal(memberships.length, 3)
  for (const membership of memberships) {
    assert.equal(membership.confidence, 'medium')
    assert.equal(membership.status, 'asserted')
    assert.equal(membership.groupId, groups[0].id)
  }
})

test('a disputed (?) marker on a cross-reference downgrades that edge to confidence/status "disputed", without affecting an unmarked edge to the same field', () => {
  const text = buildFixture([
    personRecord({ key: 'Jesse@Rut.4.17=H2001', short: 'Father of David.' }),
    personRecord({ key: 'Nahash@2Sa.17.25=H2002', short: 'Possible father of Zeruiah.' }),
    personRecord({
      key: 'Zeruiah@1Sa.26.6=H2003',
      type: 'Female',
      parents: 'Jesse@Rut.4.17(?) + Nahash@2Sa.17.25(?)',
      short: "David's sister, of disputed parentage.",
    }),
  ])

  const { edges, warnings } = parseTipnr(text)
  assert.deepEqual(warnings, [])
  const parentEdges = edgesOfKind(edges, 'parent-of')
  assert.equal(parentEdges.length, 2)
  for (const edge of parentEdges) {
    assert.equal(edge.confidence, 'disputed')
    assert.equal(edge.status, 'disputed')
  }
})

test('(d) marks a descended-from claim-succession edge (entity descended from a named ancestor/group), and (a) marks the inverse ancestor-of edge', () => {
  const text = buildFixture([
    personRecord({ key: 'Canaan@Gen.9.18=H3001', short: 'Ancestor of the Amorites.' }),
    personRecord({
      key: 'Amorites@Gen.10.16=H3002',
      type: 'Group',
      parents: 'Canaan@Gen.9.18(d) + ',
      short: 'A nation descended from Canaan.',
    }),
    personRecord({ key: 'Mahol@1Ki.4.31=H4001', short: 'A distant ancestor.' }),
    personRecord({
      key: 'Zerah@Gen.38.30=H4002',
      parents: 'Mahol@1Ki.4.31(a) + ',
      short: 'A distant descendant of Mahol.',
    }),
  ])

  const { edges, warnings } = parseTipnr(text)
  assert.deepEqual(warnings, [])

  const descended = edgesOfKind(edges, 'descended-from')
  assert.equal(descended.length, 1)
  assert.equal(descended[0].family, 'claim-succession')
  assert.equal(descended[0].from, 'bible:tipnr:Amorites@Gen.10.16')
  assert.equal(descended[0].to, 'bible:tipnr:Canaan@Gen.9.18')
  assert.equal(descended[0].confidence, 'high')

  const ancestor = edgesOfKind(edges, 'ancestor-of')
  assert.equal(ancestor.length, 1)
  assert.equal(ancestor[0].family, 'claim-succession')
  assert.equal(ancestor[0].from, 'bible:tipnr:Mahol@1Ki.4.31')
  assert.equal(ancestor[0].to, 'bible:tipnr:Zerah@Gen.38.30')

  // No stray parent-of edges were also emitted for these (d)/(a)-marked tokens.
  assert.equal(edgesOfKind(edges, 'parent-of').length, 0)
})

test('(f) on an Offspring token and the PLACE Founder column both produce the same founder-of edge and dedupe together; a disputed compound marker (f)(?) is honoured', () => {
  const text = buildFixture([
    personRecord({
      key: 'Ashhur@1Ch.2.24=H0806',
      offspring: 'Tekoa@2Sa.14.2(f)',
      short: 'Founder of Tekoa.',
    }),
    placeRecord({ key: 'Tekoa@2Sa.14.2=H8620', openBibleName: 'Tekoa', founder: 'Ashhur@1Ch.2.24 + ' }),
    personRecord({
      key: 'Garmites@1Ch.4.19=H1637',
      type: 'Group',
      offspring: 'Keilah@Jos.15.44(f)(?)',
      short: 'Disputed founders of Keilah.',
    }),
    placeRecord({ key: 'Keilah@Jos.15.44=H7084', openBibleName: 'Keilah' }),
  ])

  const { edges, warnings } = parseTipnr(text)
  assert.deepEqual(warnings, [])

  const founderEdges = edgesOfKind(edges, 'founder-of')
  // Ashhur->Tekoa is stated from BOTH sides (Ashhur's Offspring (f) and Tekoa's Founder column) --
  // dedupes to exactly one edge, not two.
  assert.equal(founderEdges.filter((edge) => edge.from === 'bible:tipnr:Ashhur@1Ch.2.24' && edge.to === 'bible:tipnr:Tekoa@2Sa.14.2').length, 1)
  assert.equal(founderEdges.length, 2)
  assert.equal(founderEdges[0].family, 'claim-succession')

  const disputedFounder = founderEdges.find((edge) => edge.to === 'bible:tipnr:Keilah@Jos.15.44')
  assert.ok(disputedFounder)
  assert.equal(disputedFounder.from, 'bible:tipnr:Garmites@1Ch.4.19')
  assert.equal(disputedFounder.confidence, 'disputed')
  assert.equal(disputedFounder.status, 'disputed')
})

test('subverse letters are stripped and collapse to one deduped OSIS address, using the real BOOK_NAME_TO_OSIS mapping', () => {
  const text = buildFixture([
    personRecord({
      key: 'Subverse@Exo.7.10=H5000',
      named: [{ ref: 'Subverse@Exo.7.10', name: 'Subverse', refs: 'Exo.7.10a; Exo.7.10b; Exo.28.30a' }],
      short: 'Tests subverse stripping.',
    }),
  ])
  const { nodes } = parseTipnr(text)
  const node = nodeById(nodes, 'bible:tipnr:Subverse@Exo.7.10')
  assert.ok(node)
  // Exo.7.10a/Exo.7.10b collapse to one address; Exo.28.30a strips to a second, distinct address.
  assert.deepEqual(node.corpusRefs.map((ref) => ref.start).sort(), ['bible:osis:EXO.28.30', 'bible:osis:EXO.7.10'])
  for (const ref of node.corpusRefs) {
    assert.match(ref.start, OSIS_ADDRESS_PATTERN)
    assert.equal(ref.start, ref.end)
    assert.equal(ref.corpusId, 'bible')
  }
  // The display form is the reading layer's own "Exodus 7:10" (bibleDisplayAddress) -- never the
  // raw TIPNR token -- so every graph reference reads like the rest of the app.
  assert.equal(node.corpusRefs.find((ref) => ref.start === 'bible:osis:EXO.7.10').displayAddress, 'Exodus 7:10')
})

test('an unresolved cross-reference token is dropped (never a dangling edge) and recorded in warnings, without crashing the parse', () => {
  const text = buildFixture([
    personRecord({ key: 'Moses@Gen.1.4=H1003', short: 'Leader of Israel.' }),
    personRecord({
      key: 'Aaron@Gen.1.3=H1002',
      siblings: 'Moses@Gen.1.4, Ghost@Nowhere.9.9',
      short: 'Brother of Moses and an unresolvable ghost.',
    }),
  ])

  const { nodes, edges, warnings } = parseTipnr(text)
  assert.equal(nodes.length, 2)
  const siblingEdges = edgesOfKind(edges, 'sibling-of')
  assert.equal(siblingEdges.length, 1) // only the resolvable Moses sibling produced an edge
  const nodeIds = new Set(nodes.map((node) => node.id))
  for (const edge of edges) {
    assert.ok(nodeIds.has(edge.from), `${edge.from} should exist as a node`)
    assert.ok(nodeIds.has(edge.to), `${edge.to} should exist as a node`)
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /unresolved sibling cross-reference "Ghost@Nowhere\.9\.9"/)
})

test('malformed/prose Founder text and an unparseable AllRefs token are tolerated: skipped with a warning, never thrown', () => {
  const text = buildFixture([
    placeRecord({ key: 'Bajith@Isa.15.2=H1004', founder: 'Word sometimes translated as a place', geoArea: 'Moab' }),
    personRecord({
      key: 'Agrippa@Act.25.13=H9001',
      named: [{ ref: 'Agrippa@Act.25.13', name: 'Agrippa', refs: 'Act.25.13; [Act.26.7]; LXX.Est.3.1' }],
      short: 'Tests malformed/LXX ref tolerance.',
    }),
  ])

  assert.doesNotThrow(() => parseTipnr(text))
  const { nodes, edges, warnings } = parseTipnr(text)
  assert.equal(nodes.length, 2)
  assert.equal(edgesOfKind(edges, 'founder-of').length, 0) // prose founder text never resolves

  const agrippa = nodeById(nodes, 'bible:tipnr:Agrippa@Act.25.13')
  assert.equal(agrippa.corpusRefs.length, 1) // only Act.25.13 parses; the bracketed/LXX tokens are skipped
  assert.equal(agrippa.corpusRefs[0].start, 'bible:osis:ACT.25.13')

  assert.equal(warnings.length, 3)
  assert.ok(warnings.some((warning) => warning.includes('unresolved founder cross-reference "Word sometimes translated as a place"')))
  assert.ok(warnings.some((warning) => warning.includes('unparseable reference token "[Act.26.7]"')))
  assert.ok(warnings.some((warning) => warning.includes('skipped Septuagint-only reference "LXX.Est.3.1"')))
})

test('a Tribe/Nation label name-matches an existing Type=Group node (medium confidence) instead of synthesizing a duplicate; kind is driven by the Type column, not the section label', () => {
  const text = buildFixture([
    personRecord({ key: 'Levites@Gen.3.1=H6000', type: 'Group', short: 'The Levitical clan.' }),
    personRecord({ key: 'Kohath@Gen.3.2=H6001', tribe: 'Levites', short: 'A Levite.' }),
    placeRecord({ key: 'Shechem@Gen.4.1=H7000', openBibleName: 'Shechem', type: 'Place' }),
  ])

  const { nodes, groups, memberships } = parseTipnr(text)
  const levitesNode = nodeById(nodes, 'bible:tipnr:Levites@Gen.3.1')
  assert.equal(levitesNode.kind, 'group') // Type=Group drives kind, even though it's a PERSON(s)-marker record

  const shechemNode = nodeById(nodes, 'bible:tipnr:Shechem@Gen.4.1')
  assert.equal(shechemNode.kind, 'place')

  assert.equal(groups.length, 1)
  assert.equal(groups[0].id, levitesNode.id) // matched the existing Group node, not synthesized
  assert.equal(memberships.length, 1)
  assert.equal(memberships[0].entityId, 'bible:tipnr:Kohath@Gen.3.2')
  assert.equal(memberships[0].confidence, 'medium')
})

test('@Short/@Brief/@Article text sets summary + generatedBy:"machine" (never presented as unqualified fact), preferring @Short over @Brief over @Article', () => {
  const text = buildFixture([
    personRecord({ key: 'ShortOnly@Gen.5.1=H8001', short: 'A short sentence.' }),
    personRecord({ key: 'BriefOnly@Gen.5.2=H8002', brief: 'A brief phrase' }),
    personRecord({ key: 'NoSummary@Gen.5.3=H8003' }),
  ])
  const { nodes } = parseTipnr(text)
  const shortOnly = nodeById(nodes, 'bible:tipnr:ShortOnly@Gen.5.1')
  assert.equal(shortOnly.summary, 'A short sentence.')
  assert.equal(shortOnly.generatedBy, 'machine')

  const briefOnly = nodeById(nodes, 'bible:tipnr:BriefOnly@Gen.5.2')
  assert.equal(briefOnly.summary, 'A brief phrase')
  assert.equal(briefOnly.generatedBy, 'machine')

  const noSummary = nodeById(nodes, 'bible:tipnr:NoSummary@Gen.5.3')
  assert.equal(noSummary.summary, undefined)
  assert.equal(noSummary.generatedBy, undefined)
})

test('parseTipnr never throws on a totally empty or garbage input', () => {
  assert.deepEqual(parseTipnr(''), {
    nodes: [],
    edges: [],
    memberships: [],
    groups: [],
    warnings: [],
    nameFormsByNodeId: new Map(),
    nameAttestationsByNodeId: new Map(),
    nativeFormsByNodeId: new Map(),
    nativeAttestationsByNodeId: new Map(),
  })
  assert.doesNotThrow(() => parseTipnr('garbage\nnot a tipnr file\n$==========\nnothing here'))
})

test('parseTipnr collects every distinct name form (label + sub-record TranslatedName variants) per node, translation annotations trimmed and deduped', () => {
  const text = buildFixture([
    {
      label: 'PERSON(s)',
      lines: [
        ['Abiah@1Ch.2.24=H29', 'Test person', '', '', '', '', '', '#Test person.', 'Male'].join('\t'),
        ['– Named', 'Abiah@1Ch.2.24', 'H0001«H0001=x', 'Abiah =KJV; his father =ESV', 'https://www.stepbible.org/?q=x', '1Ch.2.24'].join('\t'),
        ['– Spelled', 'Abiah@1Ch.2.24', 'H0001«H0001=x', 'Abijah =NIV', 'https://www.stepbible.org/?q=x', '1Ch.2.24'].join('\t'),
        ['– Total', 'Abiah@1Ch.2.24', 'H0001«H0001=x', 'Abiah', 'https://www.stepbible.org/?q=x', '1Ch.2.24ff'].join('\t'),
      ],
    },
  ])
  const { nodes, nameFormsByNodeId } = parseTipnr(text)
  const node = nodeById(nodes, 'bible:tipnr:Abiah@1Ch.2.24')
  assert.equal(node.label, 'Abiah') // buildLabel's own first-sub-record choice, unaffected
  // The label itself, plus the distinct "Abijah" spelling variant -- the "– Total" row is
  // skipped (it is never a name form, only an abbreviated ref list), and no form is duplicated.
  assert.deepEqual(nameFormsByNodeId.get(node.id), ['Abiah', 'Abijah'])
})

test('parseTipnr keeps each displayed name form tied to its own exact sub-record verses', () => {
  const text = buildFixture([
    personRecord({
      key: 'Israel@Gen.25.26-Rev=H3478',
      named: [
        { name: 'Jacob', refs: 'Gen.28.20' },
        { name: 'God =ESV; Israel =KJV', refs: 'Deu.32.8' },
      ],
    }),
  ])
  const parsed = parseTipnr(text)
  const attestations = parsed.nameAttestationsByNodeId.get('bible:tipnr:Israel@Gen.25.26-Rev')
  assert.deepEqual(attestations.map((entry) => [entry.form, entry.corpusRefs.map((reference) => reference.start)]), [
    ['Jacob', ['bible:osis:GEN.28.20']],
    ['God', ['bible:osis:DEU.32.8']],
  ])
})

test('parseTipnr expands optional TranslatedName notation for readers without changing TIPNR identities', () => {
  const text = buildFixture([
    {
      label: 'PLACE',
      lines: [
        ['Nebo_Mount@Num.27.12-Jer=H5015H', 'Mount Nebo', '', '', '', '', '', '#A place.', 'Place'].join('\t'),
        ['– Named', 'Nebo_Mount@Num.27.12-Jer', 'H5015H«H5015a=x', '(Mount )Nebo', 'https://www.stepbible.org/?q=x', 'Deu.32.49'].join('\t'),
      ],
    },
    {
      label: 'PLACE',
      lines: [
        ['Olives_Mount@2Sa.15.30-Act=H2132G', 'Mount of Olives', '', '', '', '', '', '#A place.', 'Place'].join('\t'),
        ['– Named', 'Olives_Mount@2Sa.15.30-Act', 'H2132G«H2132=x', '  (Mount_of )  Olives  =KJV; Olivet =ESV', 'https://www.stepbible.org/?q=x', '2Sa.15.30'].join('\t'),
      ],
    },
    personRecord({
      key: 'Queen_of_Sheba@1Ki.10.1-Luk=H4436G',
      named: [{ name: 'Queen( of Sheba)', refs: '1Ki.10.1' }],
    }),
  ])

  const { nodes, nameFormsByNodeId } = parseTipnr(text)
  const mountNebo = nodeById(nodes, 'bible:tipnr:Nebo_Mount@Num.27.12-Jer')
  const mountOfOlives = nodeById(nodes, 'bible:tipnr:Olives_Mount@2Sa.15.30-Act')
  const queenOfSheba = nodeById(nodes, 'bible:tipnr:Queen_of_Sheba@1Ki.10.1-Luk')

  assert.equal(mountNebo.label, 'Mount Nebo')
  assert.equal(mountNebo.id, 'bible:tipnr:Nebo_Mount@Num.27.12-Jer')
  assert.deepEqual(nameFormsByNodeId.get(mountNebo.id), ['Mount Nebo'])
  assert.equal(mountOfOlives.label, 'Mount of Olives')
  assert.equal(queenOfSheba.label, 'Queen of Sheba')
})

// ---------------------------------------------------------------------------
// Authentic-gated test: the real installed STEPBible TIPNR file, read straight off disk via
// ResourceStore + readTarGzipEntries (mirrors tests/atlas-data-coverage.test.mjs's convention).
// ---------------------------------------------------------------------------

test('the installed STEPBible TIPNR file parses to the exact measured entity/edge/group totals, with no dangling edges and near-total kinship cross-reference resolution', gate, async () => {
  const store = new ResourceStore(authenticRoot, {
    fetchImplementation: async () => { throw new Error('Graph TIPNR tests must not use the network.') },
  })
  await store.initialize({ deferInstalledValidation: true })
  const asset = await store.openVerifiedInstalledAsset('bible-evidence', 'step-bible')
  let tipnrText
  try {
    const members = await readTarGzipEntries(asset.handle, (name) => /Proper Nouns\/TIPNR.*\.txt$/.test(name))
    assert.equal(members.size, 1, 'expected exactly one TIPNR file in the installed STEPBible asset')
    tipnrText = [...members.values()][0].toString('utf8')
  } finally {
    await asset.handle.close()
  }

  const { nodes, edges, memberships, groups, warnings, nameFormsByNodeId } = parseTipnr(tipnrText)

  const byKind = {}
  for (const node of nodes) byKind[node.kind] = (byKind[node.kind] ?? 0) + 1
  const byEdgeKind = {}
  for (const edge of edges) byEdgeKind[edge.kind] = (byEdgeKind[edge.kind] ?? 0) + 1

  console.log('TIPNR measured totals (installed step-bible asset):', {
    nodes: nodes.length, byKind, edges: edges.length, byEdgeKind, groups: groups.length, memberships: memberships.length, warnings: warnings.length,
  })

  // Exact counts measured against the installed resource (a stable, versioned download): 3,132
  // PERSON(s) + 1,003 PLACE + 10 PERSON+PLACE + 102 OTHER = 4,247 (matches this project's plan
  // exactly), plus 12 EXCLUDED OTHER records this parser deliberately keeps (see tipnr.mjs's header
  // comment) = 4,259 raw records; the one strand-suffixed sibling pair (Abaddon@Job.26.6 +
  // Abaddon@Job.26.6-Pro) merges into its base record (issue #51's directory dedupe) =
  // 4,258 nodes. NodeKind is Type-driven: Male(2,856)+Female(200)=3,056 person;
  // Place(1,013)=1,013 place; Group(89)=89 group; everything else -> concept (100,
  // one fewer than raw because the merged Abaddon pair was concept-kinded).
  assert.equal(nodes.length, 4258)
  assert.deepEqual(byKind, { person: 3056, place: 1013, group: 89, concept: 100 })
  const mountNebo = nodeById(nodes, 'bible:tipnr:Nebo_Mount@Num.27.12-Jer')
  assert.equal(mountNebo.label, 'Mount Nebo')
  assert.deepEqual(nameFormsByNodeId.get(mountNebo.id), ['Mount Nebo', 'Abarim'])

  assert.equal(edges.length, 4802)
  assert.deepEqual(byEdgeKind, {
    'parent-of': 1937,
    'sibling-of': 2640,
    'partner-of': 144,
    'founder-of': 55,
    'descended-from': 24,
    'ancestor-of': 2,
  })
  for (const edge of edges) {
    assert.equal(familyOfFixture(edge.kind), edge.family)
    assert.ok(edge.evidence.length > 0, `${edge.kind} edge should carry evidence`)
  }

  assert.equal(groups.length, 38)
  assert.equal(memberships.length, 1547)
  for (const membership of memberships) {
    assert.equal(membership.confidence, 'medium')
    assert.ok(['asserted', 'disputed'].includes(membership.status))
  }

  // No dangling edges or memberships: every from/to/entityId/groupId resolves to a real node/group.
  const nodeIds = new Set(nodes.map((node) => node.id))
  const groupIds = new Set(groups.map((group) => group.id))
  for (const edge of edges) {
    assert.ok(nodeIds.has(edge.from), `dangling edge.from ${edge.from}`)
    assert.ok(nodeIds.has(edge.to), `dangling edge.to ${edge.to}`)
  }
  for (const membership of memberships) {
    assert.ok(nodeIds.has(membership.entityId), `dangling membership.entityId ${membership.entityId}`)
    assert.ok(groupIds.has(membership.groupId), `dangling membership.groupId ${membership.groupId}`)
  }
  for (const group of groups) {
    for (const memberId of group.memberIds) assert.ok(nodeIds.has(memberId), `dangling group member ${memberId}`)
  }

  // Every corpusRef is a syntactically valid, self-consistent bible:osis address.
  for (const node of nodes) {
    for (const ref of node.corpusRefs) {
      assert.match(ref.start, OSIS_ADDRESS_PATTERN, `${node.label}'s ref ${ref.start} should be a valid bible:osis address`)
      assert.equal(ref.start, ref.end)
      assert.equal(ref.corpusId, 'bible')
    }
  }

  // At least one node (in fact, every node in the installed file) carries the AI-generated
  // @Short/@Brief/@Article summary, correctly labelled generatedBy:'machine' (spec 6.3).
  const machineGenerated = nodes.filter((node) => node.generatedBy === 'machine')
  assert.ok(machineGenerated.length > 0, 'expected at least one machine-generated summary')
  assert.equal(machineGenerated.length, 4258)

  // Kinship cross-reference resolution is near-total (measured independently below), well above
  // the >85% bar: 40 warnings total across the whole file — the original 39 (Founder-column
  // prose notes (9), Septuagint-only refs (24), malformed AllRefs tokens (~6)) plus the one
  // sibling-record merge issue #51's dedupe records — never a Parents/Siblings/Partners/
  // Offspring resolution failure.
  assert.equal(warnings.length, 40)
  assert.equal(warnings.filter((warning) => warning.includes('Merged sibling records')).length, 1)
  assert.equal(warnings.filter((warning) => /unresolved (parent|sibling|partner|offspring)/.test(warning)).length, 0)
  const founderWarnings = warnings.filter((warning) => warning.includes('unresolved founder'))
  assert.equal(founderWarnings.length, 9)

  // Independent cross-check of resolution rates, scanning the raw text directly rather than
  // trusting the parser's own edge output (mirrors tests/graph-odyssey-entities.test.mjs's
  // independent-cross-check convention).
  const rates = measureCrossRefResolution(tipnrText)
  console.log('Independent cross-reference resolution rates:', rates)
  assert.ok(rates.parents.rate > 0.85, `parents resolution ${rates.parents.rate} should exceed 85%`)
  assert.ok(rates.siblings.rate > 0.85, `siblings resolution ${rates.siblings.rate} should exceed 85%`)
  assert.ok(rates.partners.rate > 0.85, `partners resolution ${rates.partners.rate} should exceed 85%`)
  assert.ok(rates.offspring.rate > 0.85, `offspring resolution ${rates.offspring.rate} should exceed 85%`)
  assert.equal(rates.parents.rate, 1)
  assert.equal(rates.siblings.rate, 1)
  assert.equal(rates.partners.rate, 1)
  assert.equal(rates.offspring.rate, 1)
})

// Independent re-derivation of Parents/Siblings/Partners/Offspring resolution rates straight from
// the raw file text (record-marker splitting + key stripping, deliberately NOT reusing tipnr.mjs's
// own internals), so this is a genuine check against the source bytes, not a tautology.
function measureCrossRefResolution(text) {
  const lines = text.split(/\r?\n/)
  const markerRe = /^\$==========\s*([A-Za-z+() ]+?)\s*(?:\t|$)/
  const records = []
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(markerRe)
    if (!match) continue
    const headerLine = lines[index + 1] ?? ''
    if (!headerLine.includes('@')) continue
    records.push({ label: match[1].trim(), cols: headerLine.split('\t') })
  }
  const keyStrongRe = /^(.*)=([A-Za-z][A-Za-z0-9]*)$/
  const keyMap = new Set()
  const fullKeyMap = new Set()
  for (const record of records) {
    const raw = record.cols[0] ?? ''
    const match = raw.match(keyStrongRe)
    keyMap.add(match ? match[1] : raw)
    fullKeyMap.add(raw)
  }
  const markerStripRe = /((?:\((?:\?|d\??|a|f)\))+)$/
  function resolves(token) {
    const trimmed = token.trim()
    if (!trimmed) return null
    const strippedMatch = trimmed.match(markerStripRe)
    const base = (strippedMatch ? trimmed.slice(0, trimmed.length - strippedMatch[1].length) : trimmed).trim()
    if (!base) return null
    return keyMap.has(base) || fullKeyMap.has(base)
  }
  function measure(colIndex, splitRe, label) {
    let total = 0
    let resolved = 0
    for (const record of records) {
      if (record.label !== 'PERSON(s)') continue
      const raw = record.cols[colIndex] ?? ''
      if (!raw.trim()) continue
      for (const part of raw.split(splitRe)) {
        const result = resolves(part)
        if (result === null) continue
        total += 1
        if (result) resolved += 1
      }
    }
    return { total, resolved, rate: total > 0 ? resolved / total : 1, label }
  }
  return {
    parents: measure(2, /\s*\+\s*/, 'parents'),
    siblings: measure(3, /,/, 'siblings'),
    partners: measure(4, /,/, 'partners'),
    offspring: measure(5, /,/, 'offspring'),
  }
}

test('eraForDescription maps every TIPNR era phrase to its approximate span, first era winning for compound phrases, and yields null without an era phrase', () => {
  const nt = eraForDescription('Prophet living at the time of the New Testament')
  assert.deepEqual(nt, { label: 'the New Testament era', startYear: -4, endYear: 100, timeLabel: 'c. 5 BCE-100 CE' })
  assert.equal(eraForDescription('Man living at the time of Divided Monarchy')?.label, 'the Divided Monarchy')
  // Compound TIPNR phrases resolve to their first era.
  assert.equal(eraForDescription('Man living at the time of United Monarchyand Divided Monarchy')?.label, 'the United Monarchy')
  assert.equal(eraForDescription('Man living at the time of Egypt and Wilderness and Conquest')?.label, 'the Egypt and Wilderness era')
  // Internal astronomical years: 1 BCE is 0, so 930 BCE is -929.
  assert.equal(eraForDescription('King living at the time of Divided Monarchy')?.startYear, -929)
  assert.equal(eraForDescription('A place.'), null)
  assert.equal(eraForDescription(''), null)
})

test('parseTipnr attaches the narrative era to a person node whose description carries one, and leaves others era-free', () => {
  const fixture = buildFixture([
    personRecord({ key: 'John@Mat.3.1-Act=G2491G', description: 'Prophet living at the time of the New Testament' }),
    personRecord({ key: 'Adam@Gen.2.19=H0121', description: 'First man' }),
  ])
  const { nodes } = parseTipnr(fixture)
  const john = nodeById(nodes, 'bible:tipnr:John@Mat.3.1-Act')
  assert.ok(john, 'John node parses')
  assert.deepEqual(john.era, { label: 'the New Testament era', startYear: -4, endYear: 100, timeLabel: 'c. 5 BCE-100 CE' })
  const adam = nodeById(nodes, 'bible:tipnr:Adam@Gen.2.19')
  assert.ok(adam, 'Adam node parses')
  assert.equal(adam.era, undefined)
})

test('parseTipnr strips stray leading STEPBible ">" markers from group labels and avoids duplicate group records', () => {
  const fixture = buildFixture([
    personRecord({ key: 'Jesus@Isa.7.14-Rev=G2424G', tribe: 'Tribe of Judah', short: 'Jesus of Nazareth.' }),
    personRecord({ key: 'Hattush@Ezr.8.2=H2407H', tribe: '>Tribe of Judah', short: 'A descendant of David.' }),
    personRecord({ key: 'Saul@1Sa.9.2-Act=H7586G', tribe: '> > Tribe of Benjamin(?)', short: 'First king of Israel.' }),
    personRecord({ key: 'Unknown@Gen.1.1=H9999', tribe: '>', short: 'No tribe placeholder.' }),
  ])
  const { nodes, groups, memberships, warnings } = parseTipnr(fixture)
  assert.deepEqual(warnings, [])

  const judahGroups = groups.filter((group) => group.id === 'bible:tipnr:group:tribe-of-judah')
  assert.equal(judahGroups.length, 1, 'Jesus and Hattush share one single Tribe of Judah group without duplicate id')
  assert.equal(judahGroups[0].label, 'Tribe of Judah')
  assert.deepEqual(judahGroups[0].memberIds, [
    'bible:tipnr:Jesus@Isa.7.14-Rev',
    'bible:tipnr:Hattush@Ezr.8.2',
  ])

  const benjamin = groups.find((group) => group.id === 'bible:tipnr:group:tribe-of-benjamin')
  assert.ok(benjamin)
  assert.equal(benjamin.label, 'Tribe of Benjamin')
  const saulMembership = memberships.find((m) => m.entityId === 'bible:tipnr:Saul@1Sa.9.2-Act')
  assert.equal(saulMembership?.status, 'disputed')

  assert.equal(nodeById(nodes, 'bible:tipnr:Unknown@Gen.1.1').groupIds.length, 0)
  for (const group of groups) {
    assert.ok(!group.label.startsWith('>'), `group label should never start with ">": ${group.label}`)
  }
})
