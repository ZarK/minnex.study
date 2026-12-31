// Unit tests for Bible reading in-text name highlighting:
//   - Norwegian / Nordic & Early Modern orthographic/localized matching (bible-adapter.mjs)
//   - Chapter-context unambiguous proper-name fallback in bibleReadingEntityEntries
//     (graph-service.mjs), keeping exact-verse priority, ambiguity dropping, non-existent
//     chapter emptiness, deuterocanon isolation, and strict entitiesAtAddress exactness.

import assert from 'node:assert/strict'
import test from 'node:test'

import { decorateBibleUnits, matchEntitySpans } from '../server/corpus/bible-adapter.mjs'
import { bibleExactAddressEntries, buildBibleNativeEntityIndex } from '../server/graph/bible-graph.mjs'
import { editionLanguageForBible, loadBibleMultilingualNamesSync } from '../server/graph/bible-multilingual-names.mjs'
import { bibleReadingEntityEntries } from '../server/graph/graph-service.mjs'
import { extractTipnrNativeForms, parseTipnr } from '../server/graph/tipnr.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const IDS = {
  jesus: 'bible:tipnr:Jesus@Isa.7.14-Rev',
  david: 'bible:tipnr:David@Rut.4.17-Rev',
  jerusalem: 'bible:tipnr:Jerusalem@Gen.14.18-Rev',
  bethany: 'bible:tipnr:Bethany@Mat.21.17-Jhn',
  bethphage: 'bible:tipnr:Bethphage@Mat.21.1-Luk',
  olives: 'bible:tipnr:Olives_Mount@2Sa.15.30-Act',
  hosanna: 'bible:tipnr:Hosanna@Mat.21.9-Jhn',
  lord: 'bible:tipnr:LORD@Gen.1.1-Rev',
  maryMother: 'bible:tipnr:Mary@Mat.1.16-Act',
  maryMagdalene: 'bible:tipnr:Mary_Magdalene@Mat.27.56-Jhn',
  judasIscariot: 'bible:tipnr:Judas@Mat.10.4-Act',
  judeBrother: 'bible:tipnr:Jude@Mat.13.55-Jud',
  johnBaptist: 'bible:tipnr:John@Mat.3.1-Act',
  johnApostle: 'bible:tipnr:John@Mat.4.21-Rev',
  barabbas: 'bible:tipnr:Barabbas@Mat.27.16-Jhn',
  judah: 'bible:tipnr:Judah@Gen.29.35-Rev',
  satan: 'bible:tipnr:Satan@Deu.13.13-Rev',
  peter: 'bible:tipnr:Peter@Mat.4.18-2Pe',
  nicodemus: 'bible:tipnr:Nicodemus@Jhn.3.1-19',
  antiochSyria: 'bible:tipnr:Antioch@Act.6.5-Gal',
  antiochPisidia: 'bible:tipnr:Antioch@Act.13.14-2Ti',
}

function makeMarkGraph() {
  const nodes = [
    { id: IDS.jesus, label: 'Jesus', kind: 'person' },
    { id: IDS.david, label: 'David', kind: 'person' },
    { id: IDS.jerusalem, label: 'Jerusalem', kind: 'place' },
    { id: IDS.bethany, label: 'Bethany', kind: 'place' },
    { id: IDS.bethphage, label: 'Bethphage', kind: 'place' },
    { id: IDS.olives, label: 'Mount of Olives', kind: 'place' },
    { id: IDS.hosanna, label: 'Hosanna', kind: 'concept' },
    { id: IDS.lord, label: 'LORD', kind: 'person' },
    { id: IDS.maryMother, label: 'Mary', kind: 'person' },
    { id: IDS.maryMagdalene, label: 'Mary Magdalene', kind: 'person' },
    { id: IDS.judasIscariot, label: 'Judas', kind: 'person' },
    { id: IDS.judeBrother, label: 'Jude', kind: 'person' },
    { id: IDS.johnBaptist, label: 'John', kind: 'person' },
    { id: IDS.johnApostle, label: 'John', kind: 'person' },
    { id: IDS.judah, label: 'Judah', kind: 'person' },
    { id: IDS.satan, label: 'Satan', kind: 'person' },
    { id: IDS.peter, label: 'Peter', kind: 'person' },
  ]

  // Mirror real STEPBible TIPNR attestations on Mark 11 (where NA28 uses pronouns on vv. 1, 9,
  // 11, 12, 14, 15, 17, 19 and attests Jesus explicitly on vv. 6, 7, 22, 29, 33), plus
  // surrounding Mark chapters for ambiguity and adjacent-chapter protagonist tests.
  const entityIndex = new Map([
    ['bible:osis:MRK.3.7', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.3.17', [{ key: IDS.johnApostle, forms: ['John'] }]],
    ['bible:osis:MRK.3.19', [{ key: IDS.judasIscariot, forms: ['Judas'] }]],
    ['bible:osis:MRK.4.15', [{ key: IDS.satan, forms: ['Satan'] }]],
    ['bible:osis:MRK.5.6', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.6.3', [
      { key: IDS.maryMother, forms: ['Mary'] },
      { key: IDS.judeBrother, forms: ['Judas'] },
    ]],
    ['bible:osis:MRK.6.14', [{ key: IDS.johnBaptist, forms: ['John'] }]],
    ['bible:osis:MRK.7.3', [{ key: IDS.judah, forms: ['Jew'] }]],
    ['bible:osis:MRK.11.1', [
      { key: IDS.jerusalem, forms: ['Jerusalem'] },
      { key: IDS.bethphage, forms: ['Bethphage'] },
      { key: IDS.bethany, forms: ['Bethany', 'Bethany 1'] },
      { key: IDS.olives, forms: ['Mount of Olives', 'Mount', 'Olivet', 'mount of Olives'] },
    ]],
    ['bible:osis:MRK.11.6', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.11.7', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.11.9', [{ key: IDS.hosanna, forms: ['Hosanna'] }]],
    ['bible:osis:MRK.11.10', [
      { key: IDS.david, forms: ['David'] },
      { key: IDS.hosanna, forms: ['Hosanna'] },
    ]],
    ['bible:osis:MRK.11.11', [
      { key: IDS.jerusalem, forms: ['Jerusalem'] },
      { key: IDS.bethany, forms: ['Bethany', 'Bethany 1'] },
    ]],
    ['bible:osis:MRK.11.12', [{ key: IDS.bethany, forms: ['Bethany', 'Bethany 1'] }]],
    ['bible:osis:MRK.11.15', [{ key: IDS.jerusalem, forms: ['Jerusalem'] }]],
    ['bible:osis:MRK.11.17', [{ key: IDS.lord, forms: ['God'] }]],
    ['bible:osis:MRK.11.21', [{ key: IDS.peter, forms: ['Peter'] }]],
    ['bible:osis:MRK.11.22', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.11.29', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.11.30', [{ key: IDS.johnBaptist, forms: ['John'] }]],
    ['bible:osis:MRK.11.33', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.15.40', [
      { key: IDS.maryMagdalene, forms: ['Mary'] },
      { key: IDS.maryMother, forms: ['Mary'] },
    ]],
    ['bible:osis:MRK.15.47', [{ key: IDS.maryMagdalene, forms: ['Mary'] }]],
  ])

  return { nodes, entityIndex, edges: [], groups: [], memberships: [], events: [] }
}

test('Mark 11:1 and 11:10-19 highlight Jesus/Iesus, Betania/Bethania, Jerusalem/Hierusalem, David/Dauid, Betfage, and Oljeberget in both Norwegian and Geneva 1599', async () => {
  const graph = makeMarkGraph()
  const lookup = (editionId) => async (address) => bibleReadingEntityEntries(graph, address, editionId)

  const noblbUnits = [
    { address: 'bible:osis:MRK.11.1', displayAddress: '1', text: 'Da de nærmet seg Jerusalem og kom til byene Betfage og Betania, som ligger ved Oljeberget, sendte Jesus to av disiplene i forveien og' },
    { address: 'bible:osis:MRK.11.10', displayAddress: '10', text: 'Vi ærer deg som skal regjere som vår stamfar David gjorde! Alle i himmelen hyller deg!' },
    { address: 'bible:osis:MRK.11.11', displayAddress: '11', text: 'Jesus red inn i Jerusalem og gikk opp til tempelplassen. Etter som det alt var seint på ettermiddagen, gikk han snart tilbake til Betania sammen med disiplene.' },
    { address: 'bible:osis:MRK.11.12', displayAddress: '12', text: 'Neste morgen, da de var på vei fra Betania, ble Jesus sulten.' },
    { address: 'bible:osis:MRK.11.14', displayAddress: '14', text: 'Da sa Jesus til treet: Aldri mer skal noen spise frukt fra deg!' },
    { address: 'bible:osis:MRK.11.15', displayAddress: '15', text: 'Da de kom fram til Jerusalem, gikk Jesus inn på tempelplassen og drev ut kjøpmennene.' },
    { address: 'bible:osis:MRK.11.17', displayAddress: '17', text: 'Jesus underviste og sa: Har ikke Gud sagt i Skriften: Mitt hus skal være et sted der alle folk kan be?' },
    { address: 'bible:osis:MRK.11.19', displayAddress: '19', text: 'På kvelden dro Jesus og disiplene fra byen.' },
  ]

  const gnvUnits = [
    { address: 'bible:osis:MRK.11.1', displayAddress: '1', text: 'And when they came neere to Hierusalem, to Bethphage and Bethania vnto the mount of Oliues, he sent forth two of his disciples,' },
    { address: 'bible:osis:MRK.11.10', displayAddress: '10', text: 'Blessed be the kingdome that commeth in the Name of the Lord of our father Dauid: Hosanna, O thou which art in the highest heauens.' },
    { address: 'bible:osis:MRK.11.11', displayAddress: '11', text: 'So Iesus entred into Hierusalem, and into the Temple: and when he had looked about on all things, he went forth vnto Bethania with the twelue.' },
    { address: 'bible:osis:MRK.11.12', displayAddress: '12', text: 'And on the morowe when they were come out from Bethania, he was hungry.' },
    { address: 'bible:osis:MRK.11.14', displayAddress: '14', text: 'Then Iesus answered, and sayd to it, Neuer man eate fruite of thee hereafter while the world standeth.' },
    { address: 'bible:osis:MRK.11.15', displayAddress: '15', text: 'And they came to Hierusalem, and Iesus went into the Temple, and began to cast out them that solde and bought.' },
    { address: 'bible:osis:MRK.11.17', displayAddress: '17', text: 'And he taught, saying vnto them, Is it not written, Mine house shalbe called the house of prayer vnto all nations?' },
    { address: 'bible:osis:MRK.11.19', displayAddress: '19', text: 'But when euen was come, Iesus went out of the citie.' },
  ]

  const decoratedNoblb = await decorateBibleUnits(noblbUnits, lookup('ebible-noblb'))
  assert.deepEqual(
    decoratedNoblb.map((u) => [u.displayAddress, u.entities.map((e) => [e.label, e.nodeId])]),
    [
      ['1', [['Jerusalem', IDS.jerusalem], ['Betfage', IDS.bethphage], ['Betania', IDS.bethany], ['Oljeberget', IDS.olives], ['Jesus', IDS.jesus]]],
      ['10', [['David', IDS.david]]],
      ['11', [['Jesus', IDS.jesus], ['Jerusalem', IDS.jerusalem], ['Betania', IDS.bethany]]],
      ['12', [['Betania', IDS.bethany], ['Jesus', IDS.jesus]]],
      ['14', [['Jesus', IDS.jesus]]],
      ['15', [['Jerusalem', IDS.jerusalem], ['Jesus', IDS.jesus]]],
      ['17', [['Jesus', IDS.jesus]]],
      ['19', [['Jesus', IDS.jesus]]],
    ],
  )
  for (const u of decoratedNoblb) {
    for (const e of u.entities) assert.equal(u.text.slice(e.start, e.end), e.label)
  }

  const decoratedGnv = await decorateBibleUnits(gnvUnits, lookup('ebible-enggnv'))
  assert.deepEqual(
    decoratedGnv.map((u) => [u.displayAddress, u.entities.map((e) => [e.label, e.nodeId])]),
    [
      ['1', [['Hierusalem', IDS.jerusalem], ['Bethphage', IDS.bethphage], ['Bethania', IDS.bethany], ['mount of Oliues', IDS.olives]]],
      ['10', [['Dauid', IDS.david], ['Hosanna', IDS.hosanna]]],
      ['11', [['Iesus', IDS.jesus], ['Hierusalem', IDS.jerusalem], ['Bethania', IDS.bethany]]],
      ['12', [['Bethania', IDS.bethany]]],
      ['14', [['Iesus', IDS.jesus]]],
      ['15', [['Hierusalem', IDS.jerusalem], ['Iesus', IDS.jesus]]],
      ['17', []],
      ['19', [['Iesus', IDS.jesus]]],
    ],
  )
  for (const u of decoratedGnv) {
    for (const e of u.entities) assert.equal(u.text.slice(e.start, e.end), e.label)
  }
})

test('book-ambiguous names (two Marys, two Judases, two Johns, two Antiochs) are NEVER guessed via chapter fallback', () => {
  const graph = makeMarkGraph()

  // Mark 11:31 has no exact TIPNR entry; John the Baptist is attested in Mark 11:30,32,
  // while John the Apostle is attested in Mark 3:17. Because two Johns share "John" in Mark,
  // chapter fallback must NOT guess John on Mark 11:31.
  const mrk1131 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.31', 'ebible-noblb')
  assert.deepEqual(matchEntitySpans('De drøftet om dåpen fra Johannes var fra himmelen.', mrk1131), [])
  assert.deepEqual(matchEntitySpans('John baptized them.', mrk1131), [])

  // Exact verse Mark 11:30 STILL highlights John/Johannes unambiguously because TIPNR exact
  // attestation wins before fallback.
  const mrk1130 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.30', 'ebible-noblb')
  assert.deepEqual(
    matchEntitySpans('Var dåpen til Johannes fra himmelen?', mrk1130).map((s) => [s.label, s.key]),
    [['Johannes', IDS.johnBaptist]],
  )

  // Two Marys in Mark (Mary mother of Jesus + Mary Magdalene): unattested verse MRK.15.46 must
  // NOT guess Mary or Maria.
  const mrk1546 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.15.46', 'ebible-noblb')
  assert.deepEqual(matchEntitySpans('Maria og Mary så stedet.', mrk1546), [])

  // Two Judases in Mark (Judas Iscariot + Jude brother of Jesus): unattested verse MRK.3.20
  // must NOT guess Judas.
  const mrk320 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.3.20', 'ebible-enggnv')
  assert.deepEqual(matchEntitySpans('Judas stood outside.', mrk320), [])

  // Two Antiochs in Acts (Syrian Antioch + Pisidian Antioch): exact verses ACT.13.1 and
  // ACT.13.14 match their respective Antioch, while an unattested verse ACT.13.2 must NOT guess.
  const actsGraph = {
    nodes: [
      { id: IDS.antiochSyria, label: 'Antioch', kind: 'place' },
      { id: IDS.antiochPisidia, label: 'Antioch', kind: 'place' },
    ],
    entityIndex: new Map([
      ['bible:osis:ACT.13.1', [{ key: IDS.antiochSyria, forms: ['Antioch'] }]],
      ['bible:osis:ACT.13.14', [{ key: IDS.antiochPisidia, forms: ['Antioch'] }]],
    ]),
  }
  assert.deepEqual(
    matchEntitySpans('In the church at Antiochia.', bibleReadingEntityEntries(actsGraph, 'bible:osis:ACT.13.1', 'ebible-enggnv')).map((s) => [s.label, s.key]),
    [['Antiochia', IDS.antiochSyria]],
  )
  assert.deepEqual(
    matchEntitySpans('They came to Antiokia.', bibleReadingEntityEntries(actsGraph, 'bible:osis:ACT.13.14', 'ebible-noblb')).map((s) => [s.label, s.key]),
    [['Antiokia', IDS.antiochPisidia]],
  )
  assert.deepEqual(
    matchEntitySpans('They prayed in Antiokia and Antiochia.', bibleReadingEntityEntries(actsGraph, 'bible:osis:ACT.13.2', 'ebible-noblb')),
    [],
  )
})

test('Matthew dominant Jesus fallback works in chapters 1-26/28 while respecting Barabbas ambiguity in chapter 27', () => {
  const entityIndex = new Map()
  for (let v = 1; v <= 12; v += 1) {
    entityIndex.set(`bible:osis:MAT.4.${v}`, [{ key: IDS.jesus, forms: ['Jesus'] }])
  }
  entityIndex.set('bible:osis:MAT.5.1', [{ key: IDS.lord, forms: ['God'] }])
  entityIndex.set('bible:osis:MAT.27.16', [{ key: IDS.barabbas, forms: ['Barabbas', 'Jesus'] }])
  entityIndex.set('bible:osis:MAT.27.17', [
    { key: IDS.barabbas, forms: ['Barabbas'] },
    { key: IDS.jesus, forms: ['Jesus'] },
  ])

  const matGraph = {
    nodes: [
      { id: IDS.jesus, label: 'Jesus', kind: 'person' },
      { id: IDS.barabbas, label: 'Barabbas', kind: 'person' },
      { id: IDS.lord, label: 'LORD', kind: 'person' },
    ],
    entityIndex,
  }

  // Matthew 5 (adjacent to Matt 4; outside Barabbas's chapter 27): Jesus highlights cleanly!
  const mat52 = bibleReadingEntityEntries(matGraph, 'bible:osis:MAT.5.2', 'ebible-noblb')
  assert.deepEqual(
    matchEntitySpans('Da tok Jesus til orde og underviste dem.', mat52).map((s) => [s.label, s.key]),
    [['Jesus', IDS.jesus]],
  )

  // Matthew 27 (same chapter as Barabbas's "Jesus" variant): unattested verse MAT.27.18 does
  // NOT guess "Jesus", while exact verse MAT.27.17 still highlights both Barabbas and Jesus.
  const mat2718 = bibleReadingEntityEntries(matGraph, 'bible:osis:MAT.27.18', 'ebible-enggnv')
  assert.deepEqual(matchEntitySpans('For he knew that for enuie they had deliuered Iesus.', mat2718), [])

  const mat2717 = bibleReadingEntityEntries(matGraph, 'bible:osis:MAT.27.17', 'ebible-enggnv')
  assert.deepEqual(
    matchEntitySpans('Whether will ye that I let loose vnto you Barabbas, or Iesus?', mat2717).map((s) => [s.label, s.key]),
    [['Barabbas', IDS.barabbas], ['Iesus', IDS.jesus]],
  )
})

test('adjacent-chapter protagonist fallback highlights Jesus in Mark 4 without leaking non-protagonists or adjacent places', () => {
  const graph = makeMarkGraph()

  // Mark 4 has only Satan attested at 4:15; Jesus is attested >= 5 verses in Mark and appears
  // in adjacent chapters 3 & 5. Explicit "Jesus" in Mark 4:2 highlights cleanly, while places
  // from other chapters (Bethany) and non-protagonists (Peter) do NOT bleed into Mark 4.
  const mrk42 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.4.2', 'ebible-noblb')
  assert.deepEqual(
    matchEntitySpans('Jesus underviste dem lenge, ikke Peter i Betania.', mrk42).map((s) => [s.label, s.key]),
    [['Jesus', IDS.jesus]],
  )
})

test('non-existent chapters return [], generic/demonym words never enter fallback, and entitiesAtAddress stays strictly exact-verse', () => {
  const graph = makeMarkGraph()

  // Non-existent chapter GEN.999.1 returns []!
  assert.deepEqual(bibleReadingEntityEntries(graph, 'bible:osis:GEN.999.1', 'ebible-enggnv'), [])
  assert.deepEqual(bibleReadingEntityEntries(graph, 'bible:osis:MRK.99.1', 'ebible-noblb'), [])

  // Generic words/titles ("God", "Mount", "Hosanna") never enter fallback on unattested verses.
  const mrk1114 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.14', 'ebible-enggnv')
  assert.deepEqual(matchEntitySpans('God stood on the Mount crying Hosanna.', mrk1114), [])

  // Demonym-only attestation of Judah ("Jew" in Mark 7:3) must NEVER inject "Judah"/"Iuda"
  // into Mark fallback (e.g. Mark 6:3's "Iuda" is Jude, not patriarch Judah).
  const mrk63 = bibleReadingEntityEntries(graph, 'bible:osis:MRK.6.3', 'ebible-enggnv')
  assert.deepEqual(matchEntitySpans('the brother of Iuda.', mrk63), [])

  // John 3:16 ("For God so loved the world...") carries zero entities even with Nicodemus and
  // Jesus attested elsewhere in John 3.
  const jhnGraph = {
    nodes: [
      { id: IDS.nicodemus, label: 'Nicodemus', kind: 'person' },
      { id: IDS.jesus, label: 'Jesus', kind: 'person' },
      { id: IDS.lord, label: 'LORD', kind: 'person' },
    ],
    entityIndex: new Map([
      ['bible:osis:JHN.3.1', [{ key: IDS.nicodemus, forms: ['Nicodemus'] }]],
      ['bible:osis:JHN.3.2', [{ key: IDS.jesus, forms: ['Jesus'] }, { key: IDS.lord, forms: ['God'] }]],
    ]),
  }
  const jhn316 = bibleReadingEntityEntries(jhnGraph, 'bible:osis:JHN.3.16', 'web-updated')
  assert.deepEqual(
    matchEntitySpans('For God so loved the world, that he gave his one and only Son.', jhn316),
    [],
  )

  // bibleExactAddressEntries (used by entitiesAtAddress) stays strictly exact-verse!
  assert.deepEqual(bibleExactAddressEntries(graph, 'bible:osis:MRK.11.14'), [])
  assert.deepEqual(
    bibleExactAddressEntries(graph, 'bible:osis:MRK.11.12').map((e) => e.key),
    [IDS.bethany],
  )

  // Deuterocanon addresses never receive TIPNR chapter fallback.
  const deutGraph = {
    nodes: [
      { id: IDS.jerusalem, label: 'Jerusalem', kind: 'place' },
      { id: IDS.jesus, label: 'Jesus', kind: 'person' },
    ],
    entityIndex: new Map([
      ['bible:osis:TOB.1.1', [{ key: IDS.jerusalem, forms: ['Jerusalem'] }]],
      ['bible:osis:TOB.1.2', [{ key: IDS.jesus, forms: ['Jesus'] }]],
    ]),
    deuterocanonEntityIndex: new Map([
      ['bible:osis:TOB.1.1', [{ key: IDS.jerusalem, formsByEdition: new Map([['web-updated', ['Jerusalem']]]) }]],
    ]),
  }
  const tob11 = bibleReadingEntityEntries(deutGraph, 'bible:osis:TOB.1.1', 'web-updated')
  assert.deepEqual(tob11.map((e) => e.key), [IDS.jerusalem])
})

// ---------------------------------------------------------------------------------
// Multilingual Bible name highlighting across all 49 catalog languages + Christ/Messias
// ---------------------------------------------------------------------------------

const MULTILINGUAL_IDS = {
  ...IDS,
  elijah: 'bible:tipnr:Elijah@1Ki.17.1-Jas',
  isaiah: 'bible:tipnr:Isaiah@2Ki.19.2-Rom',
  hezekiah: 'bible:tipnr:Hezekiah@2Ki.16.20-Mat',
  assyria: 'bible:tipnr:Assyria@Gen.2.14-Zec',
}

function makeMultilingualBibleGraph() {
  const nodes = [
    { id: MULTILINGUAL_IDS.jesus, label: 'Jesus', kind: 'person' },
    { id: MULTILINGUAL_IDS.jerusalem, label: 'Jerusalem', kind: 'place' },
    { id: MULTILINGUAL_IDS.david, label: 'David', kind: 'person' },
    { id: MULTILINGUAL_IDS.bethany, label: 'Bethany', kind: 'place' },
    { id: MULTILINGUAL_IDS.olives, label: 'Mount of Olives', kind: 'place' },
    { id: MULTILINGUAL_IDS.isaiah, label: 'Isaiah', kind: 'person' },
    { id: MULTILINGUAL_IDS.hezekiah, label: 'Hezekiah', kind: 'person' },
    { id: MULTILINGUAL_IDS.assyria, label: 'Assyria', kind: 'place' },
    { id: MULTILINGUAL_IDS.elijah, label: 'Elijah', kind: 'person' },
    { id: MULTILINGUAL_IDS.johnBaptist, label: 'John', kind: 'person' },
    { id: MULTILINGUAL_IDS.johnApostle, label: 'John', kind: 'person' },
    { id: MULTILINGUAL_IDS.judasIscariot, label: 'Judas', kind: 'person' },
    { id: MULTILINGUAL_IDS.judah, label: 'Judah', kind: 'person' },
  ]

  const entityIndex = new Map([
    // John 1:25 — TIPNR attests Jesus via `Christ` and Elijah via `Elijah`
    ['bible:osis:JHN.1.25', [
      { key: MULTILINGUAL_IDS.jesus, forms: ['Christ'] },
      { key: MULTILINGUAL_IDS.elijah, forms: ['Elijah'] },
    ]],
    ['bible:osis:JHN.1.26', [{ key: MULTILINGUAL_IDS.johnBaptist, forms: ['John'] }]],
    ['bible:osis:JHN.1.29', [{ key: MULTILINGUAL_IDS.jesus, forms: ['Jesus'] }]],
    // Mark 11 — Jesus (via chapter fallback on 11:11), Jerusalem, Bethany, David, John the Baptist
    ['bible:osis:MRK.3.17', [{ key: MULTILINGUAL_IDS.johnApostle, forms: ['John'] }]],
    ['bible:osis:MRK.11.6', [{ key: MULTILINGUAL_IDS.jesus, forms: ['Jesus'] }]],
    ['bible:osis:MRK.11.10', [{ key: MULTILINGUAL_IDS.david, forms: ['David'] }]],
    ['bible:osis:MRK.11.11', [
      { key: MULTILINGUAL_IDS.jerusalem, forms: ['Jerusalem'] },
      { key: MULTILINGUAL_IDS.bethany, forms: ['Bethany'] },
    ]],
    ['bible:osis:MRK.11.30', [{ key: MULTILINGUAL_IDS.johnBaptist, forms: ['John'] }]],
    // 2 Kings 19:2 / 18:13 — Isaiah, Hezekiah, Assyria, Jerusalem, David
    ['bible:osis:2KI.18.13', [
      { key: MULTILINGUAL_IDS.hezekiah, forms: ['Hezekiah'] },
      { key: MULTILINGUAL_IDS.assyria, forms: ['Assyria'] },
    ]],
    ['bible:osis:2KI.19.2', [
      { key: MULTILINGUAL_IDS.isaiah, forms: ['Isaiah'] },
      { key: MULTILINGUAL_IDS.hezekiah, forms: ['Hezekiah'] },
    ]],
    ['bible:osis:2KI.19.34', [
      { key: MULTILINGUAL_IDS.david, forms: ['David'] },
      { key: MULTILINGUAL_IDS.jerusalem, forms: ['Jerusalem'] },
    ]],
    // John 18:3 — Judas Iscariot attested as `Judas`, Judah attested only as `Jew` (must not collide!)
    ['bible:osis:JHN.18.3', [
      { key: MULTILINGUAL_IDS.judasIscariot, forms: ['Judas'] },
      { key: MULTILINGUAL_IDS.judah, forms: ['Jew'] },
    ]],
  ])

  const nativeFormsByNodeId = new Map([
    [MULTILINGUAL_IDS.jesus, { hbo: [], grc: ['Ἰησοῦς'] }],
    [MULTILINGUAL_IDS.jerusalem, { hbo: ['יְרוּשָׁלִַ֫ם', 'יְרוּשְׁלֵם'], grc: ['Ἱεροσόλυμα', 'Ἱερουσαλήμ'] }],
    [MULTILINGUAL_IDS.david, { hbo: ['דָּוִד'], grc: ['Δαυείδ', 'Δαυίδ', 'Δαβίδ'] }],
    [MULTILINGUAL_IDS.bethany, { hbo: [], grc: ['Βηθανία'] }],
    [MULTILINGUAL_IDS.isaiah, { hbo: ['יְשַׁעְיָ֫הוּ'], grc: ['Ἡσαΐας'] }],
    [MULTILINGUAL_IDS.hezekiah, { hbo: ['חִזְקִיָּהוּ'], grc: ['Ἐζεκίας'] }],
    [MULTILINGUAL_IDS.assyria, { hbo: ['אַשּׁוּר'], grc: [] }],
    [MULTILINGUAL_IDS.elijah, { hbo: ['אֵלִיָּה', 'אֵלִיָּהוּ'], grc: ['Ἡλίας'] }],
    [MULTILINGUAL_IDS.johnBaptist, { hbo: [], grc: ['Ἰωάννης'] }],
  ])

  const nativeEntityIndex = buildBibleNativeEntityIndex(new Map([
    [MULTILINGUAL_IDS.jesus, [
      { form: 'Christ', significance: 'Named', hbo: [], grc: ['Χριστός'], corpusRefs: [{ start: 'bible:osis:JHN.1.25' }] },
      { form: 'Jesus', significance: 'Named', hbo: [], grc: ['Ἰησοῦς'], corpusRefs: [{ start: 'bible:osis:MRK.11.6' }, { start: 'bible:osis:JHN.1.29' }] },
    ]],
    [MULTILINGUAL_IDS.elijah, [
      { form: 'Elijah', significance: 'Greek', hbo: [], grc: ['Ἡλίας'], corpusRefs: [{ start: 'bible:osis:JHN.1.25' }] },
    ]],
    [MULTILINGUAL_IDS.jerusalem, [
      { form: 'Jerusalem', significance: 'Named', hbo: ['יְרוּשָׁלִַ֫ם'], grc: [], corpusRefs: [{ start: 'bible:osis:2KI.19.34' }] },
      { form: 'Jerusalem', significance: 'Greek', hbo: [], grc: ['Ἱεροσόλυμα', 'Ἰερουσαλήμ'], corpusRefs: [{ start: 'bible:osis:MRK.11.11' }] },
    ]],
    [MULTILINGUAL_IDS.david, [
      { form: 'David', significance: 'Named', hbo: ['דָּוִד'], grc: [], corpusRefs: [{ start: 'bible:osis:2KI.19.34' }] },
      { form: 'David', significance: 'Greek', hbo: [], grc: ['Δαυίδ'], corpusRefs: [{ start: 'bible:osis:MRK.11.10' }] },
    ]],
    [MULTILINGUAL_IDS.isaiah, [
      { form: 'Isaiah', significance: 'Named', hbo: ['יְשַׁעְיָ֫הוּ'], grc: [], corpusRefs: [{ start: 'bible:osis:2KI.19.2' }] },
    ]],
    [MULTILINGUAL_IDS.hezekiah, [
      { form: 'Hezekiah', significance: 'Named', hbo: ['חִזְקִיָּהוּ'], grc: [], corpusRefs: [{ start: 'bible:osis:2KI.18.13' }, { start: 'bible:osis:2KI.19.2' }] },
    ]],
    [MULTILINGUAL_IDS.assyria, [
      { form: 'Assyria', significance: 'Named', hbo: ['אַשּׁוּר'], grc: [], corpusRefs: [{ start: 'bible:osis:2KI.18.13' }] },
    ]],
    [MULTILINGUAL_IDS.bethany, [
      { form: 'Bethany', significance: 'Named', hbo: [], grc: ['Βηθανία'], corpusRefs: [{ start: 'bible:osis:MRK.11.11' }] },
    ]],
    [MULTILINGUAL_IDS.johnBaptist, [
      { form: 'John', significance: 'Named', hbo: [], grc: ['Ἰωάννης'], corpusRefs: [{ start: 'bible:osis:JHN.1.26' }, { start: 'bible:osis:MRK.11.30' }] },
    ]],
  ]))

  return { nodes, entityIndex, nativeEntityIndex, nativeFormsByNodeId, edges: [], groups: [], memberships: [], events: [] }
}

function assertExactOffsets(text, spans) {
  for (const span of spans) {
    assert.equal(text.slice(span.start, span.end), span.label, `expected exact UTF-16 slice for ${JSON.stringify(span)}`)
  }
}

test('John 1:25 highlights Messias/Kristus (Norwegian), Christ/Messiah (English), and all major localized Christ/Messiah forms -> bible:tipnr:Jesus@Isa.7.14-Rev', () => {
  const graph = makeMultilingualBibleGraph()

  const cases = [
    ['ebible-noblb', 'spurte ham: ”Hvorfor døper du folk dersom du verken er Messias eller Elia eller den profeten som Gud skulle sende?”', [['Messias', MULTILINGUAL_IDS.jesus], ['Elia', MULTILINGUAL_IDS.elijah]]],
    ['ebible-noblb', 'Dersom du verken er Kristus eller Elia.', [['Kristus', MULTILINGUAL_IDS.jesus], ['Elia', MULTILINGUAL_IDS.elijah]]],
    ['ebible-eng-kjv', 'Why baptizest thou then, if thou be not that Christ, nor Elias, neither that prophet?', [['Christ', MULTILINGUAL_IDS.jesus], ['Elias', MULTILINGUAL_IDS.elijah]]],
    ['ebible-enggnv', 'Why baptizest thou then, if thou be not that Christ, neither Elias, nor that Prophet?', [['Christ', MULTILINGUAL_IDS.jesus], ['Elias', MULTILINGUAL_IDS.elijah]]],
    ['web-updated', 'Why then do you baptize if you are not the Messiah, nor Elijah, nor the prophet?', [['Messiah', MULTILINGUAL_IDS.jesus], ['Elijah', MULTILINGUAL_IDS.elijah]]],
    ['ebible-deu1912', 'Was taufst du denn, so du nicht Christus bist noch Elia noch der Prophet?', [['Christus', MULTILINGUAL_IDS.jesus], ['Elia', MULTILINGUAL_IDS.elijah]]],
    ['ebible-fralsg', 'Pourquoi donc baptises-tu, si tu n’es pas le Christ, ni Élie, ni le prophète?', [['Christ', MULTILINGUAL_IDS.jesus], ['Élie', MULTILINGUAL_IDS.elijah]]],
    ['ebible-fralsg', 'Si tu n’es pas le Messie, ni Élie.', [['Messie', MULTILINGUAL_IDS.jesus], ['Élie', MULTILINGUAL_IDS.elijah]]],
    ['ebible-sparv1909', '¿Por qué pues bautizas, si tú no eres el Cristo, ni Elías, ni aquel profeta?', [['Cristo', MULTILINGUAL_IDS.jesus], ['Elías', MULTILINGUAL_IDS.elijah]]],
    ['ebible-russyn', 'что же ты крестишь, если ты не Христос, не Илия, не пророк?', [['Христос', MULTILINGUAL_IDS.jesus], ['Илия', MULTILINGUAL_IDS.elijah]]],
    ['ebible-grcmt', 'Τί οὖν βαπτίζεις, εἰ σὺ οὐκ εἶ ὁ Χριστὸς οὐδὲ Ἠλίας οὐδὲ ὁ προφήτης;', [['Χριστὸς', MULTILINGUAL_IDS.jesus], ['Ἠλίας', MULTILINGUAL_IDS.elijah]]],
    ['ebible-arb-vd', 'فَمَا بَالُكَ تُعَمِّدُ إِنْ كُنْتَ لَسْتَ الْمَسِيحَ، وَلاَ إِيلِيَّا، وَلاَ النَّبِيَّ؟', [['الْمَسِيحَ', MULTILINGUAL_IDS.jesus], ['إِيلِيَّا', MULTILINGUAL_IDS.elijah]]],
    ['ebible-cmn-cu89s', '你既不是基督，不是以利亚，也不是那先知，为什么施洗呢？', [['基督', MULTILINGUAL_IDS.jesus], ['以利亚', MULTILINGUAL_IDS.elijah]]],
    ['ebible-jpnm', 'あなたがキリストでもエリヤでもあの預言者でもないなら、なぜバプテスマを授けるのですか。', [['キリスト', MULTILINGUAL_IDS.jesus], ['エリヤ', MULTILINGUAL_IDS.elijah]]],
    ['ebible-kor', '네가 만일 그리스도도 아니요 엘리야도 아니요 그 선지자도 아닐진대 어찌하여 세례를 주느냐?', [['그리스도', MULTILINGUAL_IDS.jesus], ['엘리야', MULTILINGUAL_IDS.elijah]]],
    ['ebible-pesopv', 'اگر تو مسیح و الیاس و آن نبی نیستی، پس برای چه تعمید می‌دهی؟', [['مسیح', MULTILINGUAL_IDS.jesus], ['الیاس', MULTILINGUAL_IDS.elijah]]],
  ]

  for (const [editionId, text, expected] of cases) {
    const entries = bibleReadingEntityEntries(graph, 'bible:osis:JHN.1.25', editionId)
    const spans = matchEntitySpans(text, entries)
    assertExactOffsets(text, spans)
    assert.deepEqual(
      spans.map((s) => [s.label, s.key]),
      expected,
      `John 1:25 mismatch for ${editionId}`,
    )
  }

  // Christ/Messias must NEVER leak into chapter-context fallback on an unattested verse (e.g. JHN.1.27).
  const jhn127Nob = bibleReadingEntityEntries(graph, 'bible:osis:JHN.1.27', 'ebible-noblb')
  assert.deepEqual(matchEntitySpans('Han er ikke Messias eller Kristus eller Christ.', jhn127Nob), [])
})

test('extractTipnrNativeForms and parseTipnr extract Hebrew and Greek lemmas cleanly without mutating English forms', () => {
  assert.deepEqual(extractTipnrNativeForms('H1732«H1732=דָּוִד'), { hbo: ['דָּוִד'], grc: [] })
  assert.deepEqual(extractTipnrNativeForms('G1138«G1138=Δαυείδ, Δαυίδ, Δαβίδ'), { hbo: [], grc: ['Δαυείδ', 'Δαυίδ', 'Δαβίδ'] })
  assert.deepEqual(extractTipnrNativeForms('G4588«G4588=Σέργιος+G3972H«G3972=Παῦλος'), {
    hbo: [],
    grc: ['Σέργιος Παῦλος', 'Παῦλος Σέργιος'],
  })
  assert.deepEqual(extractTipnrNativeForms('H0802J=.'), { hbo: [], grc: [] })

  const tipnrSnippet = [
    '$========== PERSON(s)',
    ['Jesus@Isa.7.14-Rev=G2424G', 'Man living at the time of the New Testament', '', '', '', '', '', '#Jesus.', 'Male'].join('\t'),
    ['– Named', 'Jesus@Isa.7.14-Rev', 'G2424G«G2424=Ἰησοῦς', 'Jesus', 'https://www.stepbible.org/?q=x', 'Mat.1.21'].join('\t'),
    ['– Named', 'Christ|Jesus@Isa.7.14-Rev', 'G5547G«G5547=Χριστός', 'Christ', 'https://www.stepbible.org/?q=x', 'Jhn.1.25'].join('\t'),
    ['– Named', 'Immanuel|Jesus@Isa.7.14-Rev', 'H6005«H6005=עִמָּנוּאֵל', 'Immanuel', 'https://www.stepbible.org/?q=x', 'Isa.7.14'].join('\t'),
    ['– Total', 'Jesus', 'G2424G, G5547G', 'Mat.1.21ff', '', '3'].join('\t'),
  ].join('\n')

  const parsed = parseTipnr(tipnrSnippet)
  assert.deepEqual(parsed.nativeFormsByNodeId.get(MULTILINGUAL_IDS.jesus), { hbo: [], grc: ['Ἰησοῦς'] })
  const nativeIndex = buildBibleNativeEntityIndex(parsed.nativeAttestationsByNodeId)
  assert.deepEqual(nativeIndex.get('bible:osis:JHN.1.25')?.get(MULTILINGUAL_IDS.jesus), { hbo: [], grc: ['Χριστός'] })
  assert.deepEqual(nativeIndex.get('bible:osis:ISA.7.14')?.get(MULTILINGUAL_IDS.jesus), { hbo: ['עִמָּנוּאֵל'], grc: [] })
})

test('real Bible verses across 13 diverse languages highlight Jesus, Jerusalem, David, Bethany, Isaiah, Hezekiah, Assyria, Elijah, John, and Christ with exact UTF-16 offsets', () => {
  const graph = makeMultilingualBibleGraph()

  const checks = [
    // 1. German (deu)
    ['ebible-deu1912', 'bible:osis:MRK.11.11', 'Und Jesus zog ein zu Jerusalem und ging in den Tempel und ging hinaus gen Bethanien.', [['Jesus', MULTILINGUAL_IDS.jesus], ['Jerusalem', MULTILINGUAL_IDS.jerusalem], ['Bethanien', MULTILINGUAL_IDS.bethany]]],
    ['ebible-deu1912', 'bible:osis:2KI.18.13', 'Im vierzehnten Jahr des Königs Hiskia zog herauf der König von Assyrien.', [['Hiskia', MULTILINGUAL_IDS.hezekiah], ['Assyrien', MULTILINGUAL_IDS.assyria]]],
    ['ebible-deu1912', 'bible:osis:2KI.19.2', 'Und der König Hiskia sandte zum Propheten Jesaja.', [['Hiskia', MULTILINGUAL_IDS.hezekiah], ['Jesaja', MULTILINGUAL_IDS.isaiah]]],
    // 2. French (fra)
    ['ebible-fralsg', 'bible:osis:MRK.11.11', 'Jésus entra à Jérusalem, dans le temple, et il alla à Béthanie avec les douze.', [['Jésus', MULTILINGUAL_IDS.jesus], ['Jérusalem', MULTILINGUAL_IDS.jerusalem], ['Béthanie', MULTILINGUAL_IDS.bethany]]],
    ['ebible-fralsg', 'bible:osis:2KI.19.2', 'Ézéchias envoya vers Ésaïe, le prophète.', [['Ézéchias', MULTILINGUAL_IDS.hezekiah], ['Ésaïe', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-fralsg', 'bible:osis:JHN.1.26', 'Jean leur répondit: Moi, je baptise d’eau.', [['Jean', MULTILINGUAL_IDS.johnBaptist]]],
    // 3. Spanish (spa)
    ['ebible-sparv1909', 'bible:osis:MRK.11.11', 'Y entró Jesús en Jerusalén, y en el templo, y salióse á Betania con los doce.', [['Jesús', MULTILINGUAL_IDS.jesus], ['Jerusalén', MULTILINGUAL_IDS.jerusalem], ['Betania', MULTILINGUAL_IDS.bethany]]],
    ['ebible-sparv1909', 'bible:osis:2KI.18.13', 'A los catorce años del rey Ezequías, subió el rey de Asiria.', [['Ezequías', MULTILINGUAL_IDS.hezekiah], ['Asiria', MULTILINGUAL_IDS.assyria]]],
    ['ebible-sparv1909', 'bible:osis:2KI.19.2', 'Ezequías envió á Isaías profeta.', [['Ezequías', MULTILINGUAL_IDS.hezekiah], ['Isaías', MULTILINGUAL_IDS.isaiah]]],
    // 4. Russian (rus — Cyrillic + case declensions!)
    ['ebible-russyn', 'bible:osis:MRK.11.11', 'И вошел Иисус в Иерусалим и в храм; и вышел в Вифанию с двенадцатью.', [['Иисус', MULTILINGUAL_IDS.jesus], ['Иерусалим', MULTILINGUAL_IDS.jerusalem], ['Вифанию', MULTILINGUAL_IDS.bethany]]],
    ['ebible-russyn', 'bible:osis:MRK.11.10', 'благословенно грядущее во имя Господа царство отца нашего Давида!', [['Давида', MULTILINGUAL_IDS.david]]],
    ['ebible-russyn', 'bible:osis:2KI.19.2', 'И послал Езекия к Исаии пророку.', [['Езекия', MULTILINGUAL_IDS.hezekiah], ['Исаии', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-russyn', 'bible:osis:JHN.1.26', 'Иоанн сказал им в ответ: я крещу в воде.', [['Иоанн', MULTILINGUAL_IDS.johnBaptist]]],
    // 5. Polytonic Greek (grc — breathing/accent-insensitive + Greek declensions!)
    ['ebible-grcmt', 'bible:osis:MRK.11.11', 'Καὶ εἰσῆλθεν εἰς Ἱεροσόλυμα ὁ Ἰησοῦς, καὶ ἐξῆλθεν εἰς Βηθανίαν μετὰ τῶν δώδεκα.', [['Ἱεροσόλυμα', MULTILINGUAL_IDS.jerusalem], ['Ἰησοῦς', MULTILINGUAL_IDS.jesus], ['Βηθανίαν', MULTILINGUAL_IDS.bethany]]],
    ['ebible-grcbrent', 'bible:osis:2KI.19.2', 'Καὶ ἀπέστειλεν Ἐζεκίας πρὸς Ἡσαΐαν τὸν προφήτην.', [['Ἐζεκίας', MULTILINGUAL_IDS.hezekiah], ['Ἡσαΐαν', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-grcbrent', 'bible:osis:2KI.18.13', 'τοῦ βασιλέως Ἑζεκίου ἀνέβη βασιλεὺς Ἀσσυρίων.', [['Ἑζεκίου', MULTILINGUAL_IDS.hezekiah], ['Ἀσσυρίων', MULTILINGUAL_IDS.assyria]]],
    // 6. Biblical Hebrew (hbo — niqqud/cantillation-insensitive + proclitic prefixes ב/ל/ו, preserving sof pasuq ׃ outside span!)
    ['ebible-hbowlc', 'bible:osis:2KI.19.34', 'וְגַנּוֹתִ֛י אֶל־הָעִ֥יר הַזֹּ֖את בִּירוּשָׁלִַ֫ם לְמַעֲנִ֔י וּלְמַ֖עַן דָּוִ֥ד עַבְדִּֽי׃', [['ירוּשָׁלִַ֫ם', MULTILINGUAL_IDS.jerusalem], ['דָּוִ֥ד', MULTILINGUAL_IDS.david]]],
    ['ebible-hbowlc', 'bible:osis:2KI.19.2', 'וַיִּשְׁלַ֣ח חִזְקִיָּהוּ אֶל־יְשַׁעְיָ֥הוּ הַנָּבִ֖יא׃', [['חִזְקִיָּהוּ', MULTILINGUAL_IDS.hezekiah], ['יְשַׁעְיָ֥הוּ הַנָּבִ֖יא', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-hbowlc', 'bible:osis:2KI.18.13', 'וּבְאַרְבַּע֩ עֶשְׂרֵ֨ה שָׁנָ֜ה לַמֶּ֣לֶךְ חִזְקִיָּ֗ה עָלָ֞ה מֶֽלֶךְ־אַשּׁ֛וּר׃', [['חִזְקִיָּ֗ה', MULTILINGUAL_IDS.hezekiah], ['אַשּׁ֛וּר', MULTILINGUAL_IDS.assyria]]],
    // 7. Arabic (arb — tashkeel-insensitive + alef normalization + proclitics لِ/بِ/وَ!)
    ['ebible-arb-vd', 'bible:osis:MRK.11.11', 'فَدَخَلَ يَسُوعُ أُورُشَلِيمَ وَالْهَيْكَلَ، وَخَرَجَ إِلَى بَيْتَ عَنْيَا مَعَ الاثْنَيْ عَشَرَ.', [['يَسُوعُ', MULTILINGUAL_IDS.jesus], ['أُورُشَلِيمَ', MULTILINGUAL_IDS.jerusalem], ['بَيْتَ عَنْيَا', MULTILINGUAL_IDS.bethany]]],
    ['ebible-arb-vd', 'bible:osis:MRK.11.11', 'وَقَالُوا لِيَسُوعَ بِأُورُشَلِيمَ وَبَيْتَ عَنْيَا.', [['يَسُوعَ', MULTILINGUAL_IDS.jesus], ['أُورُشَلِيمَ', MULTILINGUAL_IDS.jerusalem], ['بَيْتَ عَنْيَا', MULTILINGUAL_IDS.bethany]]],
    ['ebible-arb-vd', 'bible:osis:2KI.19.2', 'فَأَرْسَلَ حَزَقِيَّا إِلَى إِشَعْيَاءَ النَّبِيِّ.', [['حَزَقِيَّا', MULTILINGUAL_IDS.hezekiah], ['إِشَعْيَاءَ', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-arb-vd', 'bible:osis:MRK.11.10', 'مُبَارَكَةٌ مَمْلَكَةُ أَبِينَا دَاوُدَ!', [['دَاوُدَ', MULTILINGUAL_IDS.david]]],
    // 8. Chinese Simplified & Traditional (cmn — spaceless!)
    ['ebible-cmn-cu89s', 'bible:osis:MRK.11.11', '耶稣进了耶路撒冷，入了圣殿，周围看了各样物件。天色已晚，就和十二个门徒出城，往伯大尼去了。', [['耶稣', MULTILINGUAL_IDS.jesus], ['耶路撒冷', MULTILINGUAL_IDS.jerusalem], ['伯大尼', MULTILINGUAL_IDS.bethany]]],
    ['ebible-cmn-cu89t', 'bible:osis:2KI.18.13', '希西家王十四年，亞述王上來攻擊。', [['希西家王', MULTILINGUAL_IDS.hezekiah], ['亞述', MULTILINGUAL_IDS.assyria]]],
    ['ebible-cmn-cu89s', 'bible:osis:2KI.19.2', '希西家差遣使者去见先知以赛亚。', [['希西家', MULTILINGUAL_IDS.hezekiah], ['以赛亚', MULTILINGUAL_IDS.isaiah]]],
    ['ebible-cmn-cu89s', 'bible:osis:MRK.11.10', '那将要来的我祖大卫之国是应当称颂的！', [['大卫', MULTILINGUAL_IDS.david]]],
    // 9. Japanese (jpn — spaceless + prolonged sound mark ー!)
    ['ebible-jpnm', 'bible:osis:MRK.11.11', 'イエスはエルサレムに入り、十二人と共にベタニアへ出て行かれた。', [['イエス', MULTILINGUAL_IDS.jesus], ['エルサレム', MULTILINGUAL_IDS.jerusalem], ['ベタニア', MULTILINGUAL_IDS.bethany]]],
    ['ebible-jpnm', 'bible:osis:2KI.18.13', 'ヒゼキヤ王の第十四年に、アッシリアの王が攻め上った。', [['ヒゼキヤ', MULTILINGUAL_IDS.hezekiah], ['アッシリア', MULTILINGUAL_IDS.assyria]]],
    // 10. Korean (kor — Hangul + postpositional particles + royal title 왕!)
    ['ebible-kor', 'bible:osis:MRK.11.11', '예수께서 예루살렘에 이르러 열 두 제자를 데리시고 베다니에 나가시다', [['예수', MULTILINGUAL_IDS.jesus], ['예루살렘', MULTILINGUAL_IDS.jerusalem], ['베다니', MULTILINGUAL_IDS.bethany]]],
    ['ebible-kor', 'bible:osis:2KI.19.2', '히스기야왕이 선지자 이사야에게로 보내매', [['히스기야', MULTILINGUAL_IDS.hezekiah], ['이사야', MULTILINGUAL_IDS.isaiah]]],
    // 11. Persian (pes — Arabic script + Persian ezafe ی!)
    ['ebible-pesopv', 'bible:osis:MRK.11.11', 'و عیسی وارد اورشلیم شده، به بیت عنیا رفت.', [['عیسی', MULTILINGUAL_IDS.jesus], ['اورشلیم', MULTILINGUAL_IDS.jerusalem], ['بیت عنیا', MULTILINGUAL_IDS.bethany]]],
    ['ebible-pesopv', 'bible:osis:2KI.19.2', 'حزقیای پادشاه نزد اشعیا نبی فرستاد.', [['حزقیا', MULTILINGUAL_IDS.hezekiah], ['اشعیا', MULTILINGUAL_IDS.isaiah]]],
    // 12. Kannada (kan — Indic agglutinative suffixes preserving full grapheme clusters!)
    ['ebible-kanirv', 'bible:osis:MRK.11.11', 'ತರುವಾಯ ಯೇಸು ಯೆರೂಸಲೇಮನ್ನು ಸೇರಿ ಬೇಥಾನ್ಯಕ್ಕೆ ಹೊರಟನು.', [['ಯೇಸು', MULTILINGUAL_IDS.jesus], ['ಯೆರೂಸಲೇಮನ್ನು', MULTILINGUAL_IDS.jerusalem], ['ಬೇಥಾನ್ಯಕ್ಕೆ', MULTILINGUAL_IDS.bethany]]],
  ]

  for (const [editionId, address, text, expected] of checks) {
    const entries = bibleReadingEntityEntries(graph, address, editionId)
    const spans = matchEntitySpans(text, entries)
    assertExactOffsets(text, spans)
    assert.deepEqual(
      spans.map((s) => [s.label, s.key]),
      expected,
      `Multilingual mismatch for ${editionId} @ ${address}`,
    )
  }
})

test('multilingual matching preserves strict ambiguity dropping, demonym isolation, and full 49-language pack coverage', () => {
  const graph = makeMultilingualBibleGraph()

  // Book-ambiguous John (two Johns in Mark) must NOT guess in Russian, Arabic, Chinese, or Korean!
  assert.deepEqual(matchEntitySpans('Иоанн крестил их.', bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.31', 'ebible-russyn')), [])
  assert.deepEqual(matchEntitySpans('يوحنا عمدهم.', bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.31', 'ebible-arb-vd')), [])
  assert.deepEqual(matchEntitySpans('约翰施洗。', bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.31', 'ebible-cmn-cu89s')), [])
  assert.deepEqual(matchEntitySpans('요한이 세례를 주었다.', bibleReadingEntityEntries(graph, 'bible:osis:MRK.11.31', 'ebible-kor')), [])

  // Demonym-only Judah ("Jew") alongside Judas Iscariot on John 18:3 must NOT cause Russian
  // `Иуда` to collide ambiguously between Judas and Judah!
  const jhn183Rus = bibleReadingEntityEntries(graph, 'bible:osis:JHN.18.3', 'ebible-russyn')
  const rusSpans = matchEntitySpans('Итак Иуда, взяв отряд воинов и служителей от первосвященников и фарисеев, приходит туда.', jhn183Rus)
  assertExactOffsets('Итак Иуда, взяв отряд воинов и служителей от первосвященников и фарисеев, приходит туда.', rusSpans)
  assert.deepEqual(rusSpans.map((s) => [s.label, s.key]), [['Иуда', MULTILINGUAL_IDS.judasIscariot]])

  // Multilingual pack covers all 49 languages in Minnex Study's 65-edition Bible catalog!
  const pack = loadBibleMultilingualNamesSync()
  assert.ok(pack, 'reviewed-sources/bible-multilingual-names.json must load cleanly')
  assert.equal(pack.format, 'minnex.bible-multilingual-names/1')
  const catalogLangs = [...new Set(
    releaseResourceCatalog
      .filter((r) => r.validator?.kind === 'usfm' || r.validator?.kind === 'usfm-structural')
      .map((r) => r.language ?? 'eng'),
  )].sort()
  assert.equal(catalogLangs.length, 49)
  assert.deepEqual([...pack.languages].sort(), catalogLangs)
  for (const lang of catalogLangs) {
    assert.ok((pack.byForm?.Christ?.[lang]?.length ?? 0) > 0, `expected Christ/Messiah localization for ${lang}`)
  }
  assert.equal(editionLanguageForBible('ebible-noblb'), 'nob')
  assert.equal(editionLanguageForBible('ebible-hbowlc'), 'hbo')
  assert.equal(editionLanguageForBible('ebible-grcbrent'), 'grc')
})
