// Unit tests for Early Modern Bible orthographic span matching (bible-adapter.mjs),
// server-side Bible relations pack consumption, pronoun-resolved verse injection,
// within-unit `seq` directional multi-leg expansion, flashback promotion, multi-book
// anthology metadata, and fixed zero-pack fallback heuristic (entity-journey.mjs).

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  bookLabelForOsis,
  formatOsisDisplayAddress,
  matchEntitySpans,
} from '../server/corpus/bible-adapter.mjs'
import { personPlaceRelationsOf } from '../server/corpus/work-names.mjs'
import {
  assembleEntityJourney,
  createEntityJourneyService,
  indexBibleRelations,
  scoreEntityPlaceInUnit,
} from '../server/atlas/entity-journey.mjs'

// --- 1. Early Modern & Historical Orthographic Matching (bible-adapter.mjs) ------------------

test('matchEntitySpans matches 1599 Geneva Bible Early Modern orthography for attested entities via generic rules', () => {
  const mark19 = 'And it came to passe in those dayes, that Iesus came from Nazareth, a citie of Galile, and was baptized of Iohn in Iordan.'
  const markSpans = matchEntitySpans(mark19, [
    { key: 'bible:tipnr:Jesus@Isa.7.14-Rev', forms: ['Jesus'] },
    { key: 'bible:tipnr:Nazareth@Mat.2.23', forms: ['Nazareth'] },
    { key: 'bible:tipnr:Galilee@Jos.20.7', forms: ['Galilee'] },
    { key: 'bible:tipnr:John@Mat.3.1', forms: ['John'] },
    { key: 'bible:tipnr:Jordan@Gen.13.10', forms: ['Jordan'] },
  ])
  assert.deepEqual(
    markSpans.map((span) => [span.key, span.label]),
    [
      ['bible:tipnr:Jesus@Isa.7.14-Rev', 'Iesus'],
      ['bible:tipnr:Nazareth@Mat.2.23', 'Nazareth'],
      ['bible:tipnr:Galilee@Jos.20.7', 'Galile'],
      ['bible:tipnr:John@Mat.3.1', 'Iohn'],
      ['bible:tipnr:Jordan@Gen.13.10', 'Iordan'],
    ],
  )

  const assortedGeneva = 'IESVS and Ioseph and Dauid and Pavl went from Hierusalem, Beth-leem, Iudea, Bethania, Cesarea, Tyrus, Iericho, Corinthus, Italie, and Capernaum to the sea of Galile.'
  const assortedSpans = matchEntitySpans(assortedGeneva, [
    { key: 'k:jesus', forms: ['Jesus'] },
    { key: 'k:joseph', forms: ['Joseph'] },
    { key: 'k:david', forms: ['David'] },
    { key: 'k:paul', forms: ['Paul'] },
    { key: 'k:jerusalem', forms: ['Jerusalem'] },
    { key: 'k:bethlehem', forms: ['Bethlehem'] },
    { key: 'k:judea', forms: ['Judea'] },
    { key: 'k:bethany', forms: ['Bethany'] },
    { key: 'k:caesarea', forms: ['Caesarea'] },
    { key: 'k:tyre', forms: ['Tyre'] },
    { key: 'k:jericho', forms: ['Jericho'] },
    { key: 'k:corinth', forms: ['Corinth'] },
    { key: 'k:italy', forms: ['Italy'] },
    { key: 'k:capernaum', forms: ['Capernaum'] },
    { key: 'k:sea-of-galilee', forms: ['Sea of Galilee'] },
  ])
  assert.deepEqual(
    assortedSpans.map((span) => [span.key, span.label]),
    [
      ['k:jesus', 'IESVS'],
      ['k:joseph', 'Ioseph'],
      ['k:david', 'Dauid'],
      ['k:paul', 'Pavl'],
      ['k:jerusalem', 'Hierusalem'],
      ['k:bethlehem', 'Beth-leem'],
      ['k:judea', 'Iudea'],
      ['k:bethany', 'Bethania'],
      ['k:caesarea', 'Cesarea'],
      ['k:tyre', 'Tyrus'],
      ['k:jericho', 'Iericho'],
      ['k:corinth', 'Corinthus'],
      ['k:italy', 'Italie'],
      ['k:capernaum', 'Capernaum'],
      ['k:sea-of-galilee', 'sea of Galile'],
    ],
  )

  // Also matches non-hyphenated Bethleem and Jesvs.
  const matt21 = 'When Jesvs then was borne at Bethleem in Iudea.'
  const mattSpans = matchEntitySpans(matt21, [
    { key: 'k:jesus', forms: ['Jesus'] },
    { key: 'k:bethlehem', forms: ['Bethlehem'] },
    { key: 'k:judea', forms: ['Judea'] },
  ])
  assert.deepEqual(
    mattSpans.map((span) => [span.key, span.label]),
    [['k:jesus', 'Jesvs'], ['k:bethlehem', 'Bethleem'], ['k:judea', 'Iudea']],
  )
})

test('matchEntitySpans preserves strict attested-only, exact-priority, case discipline, and ambiguity dropping', () => {
  // Unattested entities in Geneva text never produce spans.
  assert.deepEqual(
    matchEntitySpans('Iesus went to Hierusalem and Beth-leem.', [{ key: 'k:david', forms: ['David'] }]),
    [],
  )

  // Ambiguity across distinct entities drops BOTH exact AND orthographic forms.
  assert.deepEqual(
    matchEntitySpans('Iudah went up, and IUDAH was also a tribe.', [
      { key: 'bible:tipnr:JudahPerson', forms: ['Judah'] },
      { key: 'bible:tipnr:JudahTribe', forms: ['Judah'] },
    ]),
    [],
  )

  // Exact match takes priority over orthographic fallback; lowercase common words never match.
  const spans = matchEntitySpans('He went on to On, and mark how Mark spoke of god and God.', [
    { key: 'k:on', forms: ['On'] },
    { key: 'k:mark', forms: ['Mark'] },
    { key: 'k:god', forms: ['God'] },
  ])
  assert.deepEqual(
    spans.map((span) => [span.key, span.label]),
    [['k:on', 'On'], ['k:mark', 'Mark'], ['k:god', 'God']],
  )

  // Longest-form-first holds in Early Modern text too.
  const longest = matchEntitySpans('Iohn the Baptist spoke, and Iohn listened.', [
    { key: 'k:baptist', forms: ['John the Baptist'] },
    { key: 'k:apostle', forms: ['John'] },
  ])
  assert.deepEqual(
    longest.map((span) => [span.key, span.label]),
    [['k:baptist', 'Iohn the Baptist'], ['k:apostle', 'Iohn']],
  )
})

test('matchEntitySpans matches Norwegian and Nordic biblical orthography and canonical localizations under strict ambiguity rules', () => {
  const mark11Noblb = 'Da de nærmet seg Jerusalem og kom til byene Betfage og Betania, som ligger ved Oljeberget, sendte Jesus to av disiplene.'
  const markSpans = matchEntitySpans(mark11Noblb, [
    { key: 'k:jerusalem', forms: ['Jerusalem'] },
    { key: 'k:bethphage', forms: ['Bethphage'] },
    { key: 'k:bethany', forms: ['Bethany'] },
    { key: 'k:olives', forms: ['Mount of Olives'] },
    { key: 'k:jesus', forms: ['Jesus'], fallback: true },
  ])
  assert.deepEqual(
    markSpans.map((span) => [span.key, span.label]),
    [
      ['k:jerusalem', 'Jerusalem'],
      ['k:bethphage', 'Betfage'],
      ['k:bethany', 'Betania'],
      ['k:olives', 'Oljeberget'],
      ['k:jesus', 'Jesus'],
    ],
  )

  const nordicPlacesAndPeople = 'Paulus, Johannes, Matteus, Markus, Lukas, Filip, Stefanus, Timoteus, Kornelius, Herodes, Pilatus, Kaifas, Lasarus, Marta, Maria, Andreas, Tomas, Josef, Isak, Elia, Elisja, Jesaja, Jeremia, Esekiel, Josva, Jona, Sakarias, Salomo og Kefas reiste fra Nasaret, Kapernaum, Galilea, Betlehem, Jeriko, Damaskus, Antiokia, Efesos, Korint, Aten, Roma, Kypros, Kreta, Makedonia, Golgata, Getsemane, Kana, Kanaan, Sion, Kyréne, Berøa og Galileasjøen.'
  const nordicSpans = matchEntitySpans(nordicPlacesAndPeople, [
    { key: 'k:paul', forms: ['Paul'] },
    { key: 'k:john', forms: ['John'] },
    { key: 'k:matthew', forms: ['Matthew'] },
    { key: 'k:mark', forms: ['Mark'] },
    { key: 'k:luke', forms: ['Luke'] },
    { key: 'k:philip', forms: ['Philip'] },
    { key: 'k:stephen', forms: ['Stephen'] },
    { key: 'k:timothy', forms: ['Timothy'] },
    { key: 'k:cornelius', forms: ['Cornelius'] },
    { key: 'k:herod', forms: ['Herod'] },
    { key: 'k:pilate', forms: ['Pilate'] },
    { key: 'k:caiaphas', forms: ['Caiaphas'] },
    { key: 'k:lazarus', forms: ['Lazarus'] },
    { key: 'k:martha', forms: ['Martha'] },
    { key: 'k:mary', forms: ['Mary'] },
    { key: 'k:andrew', forms: ['Andrew'] },
    { key: 'k:thomas', forms: ['Thomas'] },
    { key: 'k:joseph', forms: ['Joseph'] },
    { key: 'k:isaac', forms: ['Isaac'] },
    { key: 'k:elijah', forms: ['Elijah'] },
    { key: 'k:elisha', forms: ['Elisha'] },
    { key: 'k:isaiah', forms: ['Isaiah'] },
    { key: 'k:jeremiah', forms: ['Jeremiah'] },
    { key: 'k:ezekiel', forms: ['Ezekiel'] },
    { key: 'k:joshua', forms: ['Joshua'] },
    { key: 'k:jonah', forms: ['Jonah'] },
    { key: 'k:zechariah', forms: ['Zechariah'] },
    { key: 'k:solomon', forms: ['Solomon'] },
    { key: 'k:cephas', forms: ['Cephas'] },
    { key: 'k:nazareth', forms: ['Nazareth'] },
    { key: 'k:capernaum', forms: ['Capernaum'] },
    { key: 'k:galilee', forms: ['Galilee'] },
    { key: 'k:bethlehem', forms: ['Bethlehem'] },
    { key: 'k:jericho', forms: ['Jericho'] },
    { key: 'k:damascus', forms: ['Damascus'] },
    { key: 'k:antioch', forms: ['Antioch'] },
    { key: 'k:ephesus', forms: ['Ephesus'] },
    { key: 'k:corinth', forms: ['Corinth'] },
    { key: 'k:athens', forms: ['Athens'] },
    { key: 'k:rome', forms: ['Rome'] },
    { key: 'k:cyprus', forms: ['Cyprus'] },
    { key: 'k:crete', forms: ['Crete'] },
    { key: 'k:macedonia', forms: ['Macedonia'] },
    { key: 'k:golgotha', forms: ['Golgotha'] },
    { key: 'k:gethsemane', forms: ['Gethsemane'] },
    { key: 'k:cana', forms: ['Cana'] },
    { key: 'k:canaan', forms: ['Canaan'] },
    { key: 'k:zion', forms: ['Zion'] },
    { key: 'k:cyrene', forms: ['Cyrene'] },
    { key: 'k:berea', forms: ['Berea'] },
    { key: 'k:sea-of-galilee', forms: ['Sea of Galilee'] },
  ], { cap: 64 })
  assert.equal(nordicSpans.length, 51)
  for (const span of nordicSpans) {
    assert.equal(nordicPlacesAndPeople.slice(span.start, span.end), span.label)
  }

  // Localized ambiguity: James and Jacob both localize to "Jakob", so if both are attested at
  // the same verse, "Jakob" is dropped cleanly rather than guessed.
  assert.deepEqual(
    matchEntitySpans('Jakob talte til menigheten.', [
      { key: 'k:james', forms: ['James'] },
      { key: 'k:jacob', forms: ['Jacob'] },
    ]),
    [],
  )

  // Primary (exact-verse) entries always claim spans before fallback entries and are never
  // made ambiguous by a fallback entry sharing the same form.
  const prioritized = matchEntitySpans('Mary spoke to Jesus in Betania.', [
    { key: 'k:mary-mother', forms: ['Mary'] },
    { key: 'k:mary-magdalene', forms: ['Mary'], fallback: true },
    { key: 'k:jesus', forms: ['Jesus'], fallback: true },
    { key: 'k:bethany', forms: ['Bethany'], fallback: true },
  ])
  assert.deepEqual(
    prioritized.map((span) => [span.key, span.label]),
    [
      ['k:mary-mother', 'Mary'],
      ['k:jesus', 'Jesus'],
      ['k:bethany', 'Betania'],
    ],
  )
})

test('bookLabelForOsis and formatOsisDisplayAddress format Bible books and verses cleanly', () => {
  assert.equal(bookLabelForOsis('MRK'), 'Mark')
  assert.equal(bookLabelForOsis('MAT'), 'Matthew')
  assert.equal(bookLabelForOsis('1CO'), '1 Corinthians')
  assert.equal(bookLabelForOsis('SNG'), 'Song of Solomon')
  assert.equal(formatOsisDisplayAddress('bible:osis:MAT.4.13'), 'Matthew 4:13')
  assert.equal(formatOsisDisplayAddress('bible:osis:MRK.7.31'), 'Mark 7:31')
  assert.equal(formatOsisDisplayAddress('bible:osis:1CO.1.2'), '1 Corinthians 1:2')
})

// --- 2. Fixed Zero-Pack Fallback Heuristic (Bible Geneva + Modern) ---------------------------

test('zero-pack fallback heuristic rejects non-subject, relative-clause, epistle, and clause-switch traps for Jesus', () => {
  const negativeCases = [
    // Acts 9:22: Saul dwelt at Damascus, confirming this was Christ
    {
      name: 'Acts 9:22 (Geneva, Christ span)',
      text: 'But Saul encreased the more in strength, and confounded the Iewes which dwelt at Damascus, confirming, that this was that Christ.',
      subjectLabel: 'Christ',
      placeLabel: 'Damascus',
    },
    // Acts 18:5: Silas and Timotheus came from Macedonia; Paul testified Jesus was the Christ
    {
      name: 'Acts 18:5 (Geneva, Jesus vs Macedonia)',
      text: 'Now when Silas and Timotheus were come from Macedonia, Paul, forced in spirit, testified to the Iewes that Iesus was the Christ.',
      subjectLabel: 'Jesus',
      placeLabel: 'Macedonia',
    },
    // Acts 18:5: Paul also did not come from Macedonia here
    {
      name: 'Acts 18:5 (Geneva, Paul vs Macedonia)',
      text: 'Now when Silas and Timotheus were come from Macedonia, Paul, forced in spirit, testified to the Iewes that Iesus was the Christ.',
      subjectLabel: 'Paul',
      placeLabel: 'Macedonia',
    },
    // Matt 2:1: Wisemen from the East to Hierusalem (not Jesus!)
    {
      name: 'Matt 2:1 (Geneva, Jesus vs East)',
      text: 'When Jesus then was borne at Bethleem in Iudea, in the dayes of Herod the King, beholde, there came Wisemen from the East to Hierusalem,',
      subjectLabel: 'Jesus',
      placeLabel: 'East',
    },
    {
      name: 'Matt 2:1 (Geneva, Jesus vs Jerusalem)',
      text: 'When Jesus then was borne at Bethleem in Iudea, in the dayes of Herod the King, beholde, there came Wisemen from the East to Hierusalem,',
      subjectLabel: 'Jesus',
      placeLabel: 'Jerusalem',
    },
    // Eph 1:1: Saints at Ephesus, faithful in Christ Iesus
    {
      name: 'Eph 1:1 (Geneva, Jesus vs Ephesus)',
      text: 'Pavl an Apostle of Jesvs Christ by the will of God, to the Saints, which are at Ephesus, and to ye faithfull in Christ Iesus:',
      subjectLabel: 'Jesus',
      placeLabel: 'Ephesus',
    },
    // Php 1:1: Saintes in Christ Iesus which are at Philippi
    {
      name: 'Php 1:1 (Geneva, Jesus vs Philippi)',
      text: 'Paul and Timotheus the seruants of IESVS CHRIST, to all the Saintes in Christ Iesus which are at Philippi, with the Bishops, and Deacons:',
      subjectLabel: 'Jesus',
      placeLabel: 'Philippi',
    },
    // Matt 1:17: carried away into Babylon vntill Christ
    {
      name: 'Matt 1:17 (Geneva, Christ vs Babylon)',
      text: 'So all the generations from Abraham to Dauid are fourteene generations, and from Dauid vntill they were caried away into Babylon, fourteene generations: and after they were caried away into Babylon vntill Christ, fourteene generations.',
      subjectLabel: 'Christ',
      placeLabel: 'Babylon',
    },
  ]

  for (const item of negativeCases) {
    const scored = scoreEntityPlaceInUnit({
      text: item.text,
      subjectLabel: item.subjectLabel,
      placeLabel: item.placeLabel,
    })
    assert.equal(scored.presenceTier, 'mentioned', `${item.name} must NOT score present`)
    assert.equal(scored.relationRole, 'mentioned-with', item.name)
  }

  // Positive control on Acts 18:5: Silas WAS the one coming from Macedonia!
  const silas = scoreEntityPlaceInUnit({
    text: 'Now when Silas and Timotheus were come from Macedonia, Paul, forced in spirit, testified to the Iewes that Iesus was the Christ.',
    subjectLabel: 'Silas',
    placeLabel: 'Macedonia',
  })
  assert.equal(silas.presenceTier, 'present')
  assert.equal(silas.relationRole, 'travels-to')
})

test('zero-pack fallback heuristic scores real Geneva & Modern Bible presence verses as present', () => {
  const positiveCases = [
    {
      name: 'Matt 2:1 (Geneva, Bethleem)',
      text: 'When Jesus then was borne at Bethleem in Iudea, in the dayes of Herod the King, beholde, there came Wisemen from the East to Hierusalem,',
      subjectLabel: 'Jesus',
      placeLabel: 'Bethlehem 1',
      expectedRole: 'located-at',
    },
    {
      name: 'Matt 2:1 (Geneva, Iudea)',
      text: 'When Jesus then was borne at Bethleem in Iudea, in the dayes of Herod the King, beholde, there came Wisemen from the East to Hierusalem,',
      subjectLabel: 'Jesus',
      placeLabel: 'Judea',
      expectedRole: 'located-at',
    },
    {
      name: 'Mark 1:9 (Geneva, Nazareth)',
      text: 'And it came to passe in those dayes, that Iesus came from Nazareth, a citie of Galile, and was baptized of Iohn in Iordan.',
      subjectLabel: 'Jesus',
      placeLabel: 'Nazareth',
      expectedRole: 'travels-to',
    },
    {
      name: 'Mark 1:9 (Geneva, Iordan)',
      text: 'And it came to passe in those dayes, that Iesus came from Nazareth, a citie of Galile, and was baptized of Iohn in Iordan.',
      subjectLabel: 'Jesus',
      placeLabel: 'Jordan',
      expectedRole: 'located-at',
    },
    {
      name: 'Matt 20:17 (Geneva, Hierusalem)',
      text: 'And Iesus went vp to Hierusalem, and tooke the twelue disciples apart in the way, and sayd vnto them,',
      subjectLabel: 'Jesus',
      placeLabel: 'Jerusalem',
      expectedRole: 'travels-to',
    },
    {
      name: 'Matt 26:6 (Geneva, Bethania)',
      text: 'And when Iesus was in Bethania, in the house of Simon the leper,',
      subjectLabel: 'Jesus',
      placeLabel: 'Bethany 1',
      expectedRole: 'located-at',
    },
    {
      name: 'Matt 26:36 (Geneva, Gethsemane)',
      text: 'Then went Iesus with them into a place which is called Gethsemane, and sayd vnto his disciples, Sit ye here, while I goe and pray yonder.',
      subjectLabel: 'Jesus',
      placeLabel: 'Gethsemane',
      expectedRole: 'travels-to',
    },
    {
      name: 'Matt 26:36 (Modern, Gethsemane)',
      text: 'Then Jesus went with them to a place called Gethsemane, and he said to his disciples, “Sit here, while I go over there and pray.”',
      subjectLabel: 'Jesus',
      placeLabel: 'Gethsemane',
      expectedRole: 'travels-to',
    },
  ]

  for (const item of positiveCases) {
    const scored = scoreEntityPlaceInUnit({
      text: item.text,
      subjectLabel: item.subjectLabel,
      placeLabel: item.placeLabel,
    })
    assert.equal(scored.presenceTier, 'present', `${item.name} must score present`)
    assert.equal(scored.relationRole, item.expectedRole, item.name)
    assert.equal(scored.source, 'heuristic')
  }
})

test('assembleEntityJourney matches Bible placeSpans via place.entityIds and stripped OpenBible disambiguators', () => {
  const jesusId = 'bible:tipnr:Jesus@Isa.7.14-Rev'
  const galileeEntityId = 'bible:tipnr:Galilee@Jos.20.7'
  const galileePlace = {
    id: 'openbible:galilee01',
    kind: 'place',
    label: 'Galilee 1',
    entityIds: [galileeEntityId],
    geometry: { kind: 'approximate', coordinates: [35.5, 32.8] },
  }
  const text = 'Now after that Iohn was committed to prison, Iesus came into Galile, preaching the Gospel.'
  const payload = assembleEntityJourney({
    entity: { id: jesusId, label: 'Jesus', kind: 'person', corpusId: 'bible', workId: 'bible' },
    references: [{ address: 'bible:osis:MRK.1.14', displayAddress: 'Mark 1:14' }],
    placesByAddress: new Map([['bible:osis:MRK.1.14', [galileePlace]]]),
    unitsByAddress: new Map([[
      'bible:osis:MRK.1.14',
      {
        address: 'bible:osis:MRK.1.14',
        book: null,
        paratext: false,
        text,
        spans: [
          { key: jesusId, nodeId: jesusId, label: 'Iesus', start: text.indexOf('Iesus'), end: text.indexOf('Iesus') + 5 },
          { key: galileeEntityId, nodeId: galileeEntityId, label: 'Galile', start: text.indexOf('Galile'), end: text.indexOf('Galile') + 6 },
        ],
      },
    ]]),
    editionId: 'ebible-enggnv',
  })

  assert.equal(payload.stops.length, 1)
  assert.equal(payload.stops[0].presenceTier, 'present')
  assert.equal(payload.stops[0].relationRole, 'travels-to')
  assert.equal(payload.stops[0].bookId, 'MRK')
  assert.equal(payload.stops[0].bookLabel, 'Mark')
  assert.equal(payload.breakLinesAtBookBoundary, true)
  assert.deepEqual(payload.books, [{ id: 'MRK', label: 'Mark', presentCount: 1, totalCount: 1 }])
})

// --- 3. Bible Relations Pack, Pronoun Injection, `seq` Expansion, & Multi-Book Metadata ------

const JESUS_ID = 'bible:tipnr:Jesus@Isa.7.14-Rev'

const BETHLEHEM = { id: 'openbible:bethlehem', kind: 'place', label: 'Bethlehem 1', geometry: { kind: 'point', coordinates: [35.2024, 31.7054] } }
const JUDEA = { id: 'openbible:judea', kind: 'place', label: 'Judea', geometry: { kind: 'approximate', coordinates: [35.15, 31.65] } }
const CAPERNAUM = { id: 'openbible:capernaum', kind: 'place', label: 'Capernaum', geometry: { kind: 'point', coordinates: [35.575, 32.8803] } }
const NAZARETH = { id: 'openbible:nazareth', kind: 'place', label: 'Nazareth', geometry: { kind: 'point', coordinates: [35.3035, 32.6996] } }
const GALILEE = { id: 'openbible:galilee', kind: 'place', label: 'Galilee 1', geometry: { kind: 'approximate', coordinates: [35.5, 32.8] } }
const JORDAN = { id: 'openbible:jordan', kind: 'place', label: 'Jordan', geometry: { kind: 'approximate', coordinates: [35.55, 32.1] } }
const TYRE = { id: 'openbible:tyre', kind: 'place', label: 'Tyre', geometry: { kind: 'point', coordinates: [35.1939, 33.2705] } }
const DECAPOLIS = { id: 'openbible:decapolis', kind: 'place', label: 'Decapolis', geometry: { kind: 'approximate', coordinates: [35.85, 32.55] } }
const SEA_OF_GALILEE = { id: 'openbible:sea-of-galilee', kind: 'place', label: 'Sea of Galilee', geometry: { kind: 'approximate', coordinates: [35.583, 32.833] } }
const DAMASCUS = { id: 'openbible:damascus', kind: 'place', label: 'Damascus', geometry: { kind: 'point', coordinates: [36.2913, 33.5138] } }

test('indexBibleRelations validates format, sorts by seq ascending, and indexes completed books', () => {
  assert.equal(indexBibleRelations(null), null)
  assert.equal(indexBibleRelations({ format: 'wrong/1', relations: [] }), null)

  const indexed = indexBibleRelations({
    format: 'minnex.bible-relations/1',
    booksCompleted: ['MRK', 'MAT'],
    relations: [
      { person: JESUS_ID, place: JORDAN.id, osis: 'bible:osis:MRK.1.9', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
      { person: JESUS_ID, place: NAZARETH.id, osis: 'bible:osis:MRK.1.9', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
      { person: JESUS_ID, place: DAMASCUS.id, osis: 'bible:osis:ACT.9.22', role: 'mentioned-with', frame: 'current', seq: 1, confidence: 'high' },
    ],
  })

  assert.ok(indexed)
  assert.equal(indexed.hasCompletedBook('MRK'), true)
  assert.equal(indexed.hasCompletedBook('ACT'), false)
  assert.deepEqual(
    indexed.forPersonUnit(JESUS_ID, 'bible:osis:MRK.1.9').map((rel) => [rel.place, rel.role, rel.seq]),
    [
      [NAZARETH.id, 'departed-from', 1],
      [JORDAN.id, 'arrived-at', 2],
    ],
  )
  assert.deepEqual(indexed.physicalUnitsForPerson(JESUS_ID), ['bible:osis:MRK.1.9'])
})

test('createEntityJourneyService consumes bible-relations.json, injects pronoun verses, expands seq legs, and populates multi-book metadata', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-bible-rel-'))
  const relationsFile = join(tempDir, 'bible-relations.json')

  try {
    const pack = {
      format: 'minnex.bible-relations/1',
      model: 'gemma-4-31b-it',
      strategy: 'P10v-anchored-nothink-verify',
      editionId: 'ebible-engbsb',
      builtAt: '2026-12-26',
      scope: 'nt',
      booksCompleted: ['MAT', 'MRK', 'ACT'],
      relations: [
        // Matt 2:1 — exact town Bethlehem + approximate parent region Judea (same seq)
        { person: JESUS_ID, place: BETHLEHEM.id, osis: 'bible:osis:MAT.2.1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: JUDEA.id, osis: 'bible:osis:MAT.2.1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
        // Matt 4:13 — pronoun-resolved verse NOT in graphService.entityPassages!
        { person: JESUS_ID, place: NAZARETH.id, osis: 'bible:osis:MAT.4.13', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: CAPERNAUM.id, osis: 'bible:osis:MAT.4.13', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
        // Mark 1:9 — seq 1 Nazareth (+ Galilee approx) -> seq 2 Jordan
        { person: JESUS_ID, place: NAZARETH.id, osis: 'bible:osis:MRK.1.9', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: GALILEE.id, osis: 'bible:osis:MRK.1.9', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: JORDAN.id, osis: 'bible:osis:MRK.1.9', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
        // Mark 7:31 — pronoun-resolved multi-leg: Tyre -> Decapolis -> Sea of Galilee!
        { person: JESUS_ID, place: TYRE.id, osis: 'bible:osis:MRK.7.31', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: DECAPOLIS.id, osis: 'bible:osis:MRK.7.31', role: 'passes-through', frame: 'current', seq: 2, confidence: 'high' },
        { person: JESUS_ID, place: SEA_OF_GALILEE.id, osis: 'bible:osis:MRK.7.31', role: 'arrived-at', frame: 'current', seq: 3, confidence: 'high' },
        // Acts 9:22 omitted from relations (ACT is in booksCompleted -> treated as mentioned-with!)
      ],
    }
    await writeFile(relationsFile, JSON.stringify(pack), 'utf8')

    const verseTexts = new Map([
      ['bible:osis:MAT.2.1', 'When Jesus then was borne at Bethleem in Iudea, in the dayes of Herod the King, beholde, there came Wisemen from the East to Hierusalem,'],
      ['bible:osis:MAT.4.13', 'And leauing Nazareth, he went and dwelt in Capernaum, which is neere the sea in the borders of Zabulon and Nephthalim,'],
      ['bible:osis:MRK.1.9', 'And it came to passe in those dayes, that Iesus came from Nazareth, a citie of Galile, and was baptized of Iohn in Iordan.'],
      ['bible:osis:MRK.7.31', 'And hee departed againe from the coastes of Tyrus and Sidon, and came vnto the sea of Galile, through the middes of the coastes of Decapolis.'],
      ['bible:osis:ACT.9.22', 'But Saul encreased the more in strength, and confounded the Iewes which dwelt at Damascus, confirming, that this was that Christ.'],
    ])
    const versePlaces = new Map([
      ['bible:osis:MAT.2.1', [BETHLEHEM, JUDEA]],
      ['bible:osis:MAT.4.13', [NAZARETH, CAPERNAUM]],
      ['bible:osis:MRK.1.9', [NAZARETH, GALILEE, JORDAN]],
      ['bible:osis:MRK.7.31', [TYRE, DECAPOLIS, SEA_OF_GALILEE]],
      ['bible:osis:ACT.9.22', [DAMASCUS]],
    ])

    const service = createEntityJourneyService({
      bibleRelationsPath: relationsFile,
      graphService: {
        async entityPassages(id) {
          if (id !== JESUS_ID) return null
          // Deliberately OMIT MAT.4.13 and MRK.7.31 (pronoun-only verses) and give unsorted order!
          return {
            entity: { id: JESUS_ID, label: 'Jesus', kind: 'person', corpusId: 'bible', workId: 'bible' },
            references: [
              { address: 'bible:osis:ACT.9.22', displayAddress: 'Acts 9:22' },
              { address: 'bible:osis:MRK.1.9', displayAddress: 'Mark 1:9' },
              { address: 'bible:osis:MAT.2.1', displayAddress: 'Matthew 2:1' },
            ],
            datedEvents: [],
          }
        },
      },
      atlasService: {
        async placesForReference(_corpus, address) { return versePlaces.get(address) ?? [] },
        async placesForEntity() { return [] },
      },
      corpusService: {
        async listCorpora() {
          return [{ id: 'bible', editions: [{ id: 'ebible-enggnv', workId: 'bible', language: 'eng', installed: true }] }]
        },
        async setting() { return { setting: null } },
        async passage(_corpus, _editions, address) {
          return {
            editions: [{
              editionId: 'ebible-enggnv',
              units: [{ address, text: verseTexts.get(address) ?? '', entities: [] }],
            }],
          }
        },
      },
      lineageService: { async bookPerson() { return null } },
      resourceStore: null,
    })

    const journey = await service.entityJourney(JESUS_ID)
    assert.ok(journey)
    assert.equal(journey.hasVerifiedTravel, true)
    assert.equal(journey.breakLinesAtBookBoundary, true)
    assert.equal(journey.totalPassages, 5, '3 TIPNR verses + 2 injected pronoun verses (MAT.4.13, MRK.7.31)')

    // Verify canonical Bible reading order + within-unit seq expansion!
    assert.deepEqual(
      journey.stops.map((stop) => [stop.address, stop.displayAddress, stop.bookId, stop.bookLabel, stop.places[0].label, stop.relationRole, stop.presenceTier, stop.seq ?? null]),
      [
        ['bible:osis:MAT.2.1', 'Matthew 2:1', 'MAT', 'Matthew', 'Bethlehem 1', 'located-at', 'present', 1],
        ['bible:osis:MAT.4.13', 'Matthew 4:13', 'MAT', 'Matthew', 'Nazareth', 'departed-from', 'present', 1],
        ['bible:osis:MAT.4.13', 'Matthew 4:13', 'MAT', 'Matthew', 'Capernaum', 'arrived-at', 'present', 2],
        ['bible:osis:MRK.1.9', 'Mark 1:9', 'MRK', 'Mark', 'Nazareth', 'departed-from', 'present', 1],
        ['bible:osis:MRK.1.9', 'Mark 1:9', 'MRK', 'Mark', 'Jordan', 'arrived-at', 'present', 2],
        ['bible:osis:MRK.7.31', 'Mark 7:31', 'MRK', 'Mark', 'Tyre', 'departed-from', 'present', 1],
        ['bible:osis:MRK.7.31', 'Mark 7:31', 'MRK', 'Mark', 'Decapolis', 'passes-through', 'present', 2],
        ['bible:osis:MRK.7.31', 'Mark 7:31', 'MRK', 'Mark', 'Sea of Galilee', 'arrived-at', 'present', 3],
        ['bible:osis:ACT.9.22', 'Acts 9:22', 'ACT', 'Acts', 'Damascus', 'mentioned-with', 'mentioned', null],
      ],
    )

    // Each expanded seq leg is a crisp single-place stop (never collapsed into a multi-place cluster).
    for (const stop of journey.stops.filter((s) => s.address === 'bible:osis:MRK.1.9' || s.address === 'bible:osis:MRK.7.31')) {
      assert.equal(stop.places.length, 1)
    }

    // Injected pronoun verses carry real KWIC excerpts read via corpusService.passage!
    const mat413Stop = journey.stops.find((stop) => stop.address === 'bible:osis:MAT.4.13')
    assert.match(mat413Stop.excerpt, /Capernaum|Nazareth/u)
    const mrk731Stop = journey.stops.find((stop) => stop.address === 'bible:osis:MRK.7.31')
    assert.match(mrk731Stop.excerpt, /Tyrus.*Decapolis/u)

    // Multi-book summary in canonical Bible book order!
    assert.deepEqual(journey.books, [
      { id: 'MAT', label: 'Matthew', presentCount: 3, totalCount: 3 },
      { id: 'MRK', label: 'Mark', presentCount: 5, totalCount: 5 },
      { id: 'ACT', label: 'Acts', presentCount: 0, totalCount: 1 },
    ])

    // Parent regions apposed at the same seq (Judea, Galilee 1) still appear in placeSummary.
    assert.ok(journey.placeSummary.some((p) => p.id === JUDEA.id && p.presentCount === 1))
    assert.ok(journey.placeSummary.some((p) => p.id === GALILEE.id && p.presentCount === 1))

    // Graceful null fallback when bible-relations.json does not exist yet.
    const missingService = createEntityJourneyService({
      bibleRelationsPath: join(tempDir, 'does-not-exist.json'),
      graphService: {
        async entityPassages() {
          return {
            entity: { id: JESUS_ID, label: 'Jesus', kind: 'person', corpusId: 'bible', workId: 'bible' },
            references: [{ address: 'bible:osis:MAT.2.1', displayAddress: 'Matthew 2:1' }],
            datedEvents: [],
          }
        },
      },
      atlasService: {
        async placesForReference() { return [BETHLEHEM] },
        async placesForEntity() { return [] },
      },
      corpusService: {
        async listCorpora() { return [{ id: 'bible', editions: [{ id: 'ebible-enggnv', workId: 'bible', language: 'eng', installed: true }] }] },
        async setting() { return { setting: null } },
        async passage() {
          return { editions: [{ editionId: 'ebible-enggnv', units: [{ address: 'bible:osis:MAT.2.1', text: verseTexts.get('bible:osis:MAT.2.1'), entities: [] }] }] }
        },
      },
      lineageService: { async bookPerson() { return null } },
      resourceStore: null,
    })
    const fallbackJourney = await missingService.entityJourney(JESUS_ID)
    assert.equal(fallbackJourney.hasVerifiedTravel, false)
    assert.equal(fallbackJourney.stops.length, 1)
    assert.equal(fallbackJourney.stops[0].presenceTier, 'present')
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('hasVerifiedTravel becomes true for >= 2 distinct relation-pack located-at places (not only travels-to)', () => {
  const payload = assembleEntityJourney({
    entity: { id: JESUS_ID, label: 'Jesus', kind: 'person', corpusId: 'bible', workId: 'bible' },
    references: [
      { address: 'bible:osis:MAT.2.1', displayAddress: 'Matthew 2:1' },
      { address: 'bible:osis:MAT.4.13', displayAddress: 'Matthew 4:13' },
    ],
    placesByAddress: new Map([
      ['bible:osis:MAT.2.1', [BETHLEHEM]],
      ['bible:osis:MAT.4.13', [CAPERNAUM]],
    ]),
    unitsByAddress: new Map([
      ['bible:osis:MAT.2.1', { text: 'Jesus was born in Bethlehem.', spans: [] }],
      ['bible:osis:MAT.4.13', { text: 'He dwelt in Capernaum.', spans: [] }],
    ]),
    bibleRelations: {
      format: 'minnex.bible-relations/1',
      relations: [
        { person: JESUS_ID, place: BETHLEHEM.id, osis: 'bible:osis:MAT.2.1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: CAPERNAUM.id, osis: 'bible:osis:MAT.4.13', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      ],
    },
  })
  assert.equal(payload.hasVerifiedTravel, true)
  assert.equal(payload.stops.length, 2)
  assert.equal(payload.stops[0].presenceTier, 'present')
  assert.equal(payload.stops[1].presenceTier, 'present')
})

// --- 4. Flashback Promotion (Odyssey Book 9 vs Current-Timeline Journeys) --------------------

test('flashback physical stops promote to present when current < 2 and flashback >= 2 (Odyssey case), while future/hypothetical stay mentioned', () => {
  const SCHERIA = { id: 'odyssey:place:scheria', kind: 'place', label: 'Scheria', geometry: { kind: 'approximate', coordinates: [19.9, 39.6] } }
  const TROY = { id: 'odyssey:place:troy', kind: 'place', label: 'Troy', geometry: { kind: 'point', coordinates: [26.2389, 39.9575] } }
  const ISMARUS = { id: 'odyssey:place:ismarus', kind: 'place', label: 'Ismarus', geometry: { kind: 'approximate', coordinates: [25.5, 40.88] } }
  const ITHACA = { id: 'odyssey:place:ithaca', kind: 'place', label: 'Ithaca', geometry: { kind: 'point', coordinates: [20.66, 38.43] } }

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      // Only 1 current present stop (telling his tale in Scheria)
      { person: 'odysseus', place: 'scheria', unit: 'b9/u1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      // >= 2 flashback physical stops (recounted voyage Troy -> Ismarus)
      { person: 'odysseus', place: 'troy', unit: 'b9/u39', role: 'departed-from', frame: 'flashback', seq: 1, confidence: 'high' },
      { person: 'odysseus', place: 'ismarus', unit: 'b9/u39', role: 'arrived-at', frame: 'flashback', seq: 2, confidence: 'high' },
      // Future goal (hoping to reach Ithaca) must NEVER promote!
      { person: 'odysseus', place: 'ithaca', unit: 'b9/u80', role: 'arrived-at', frame: 'future', seq: 1, confidence: 'high' },
    ],
  })

  const payload = assembleEntityJourney({
    entity: {
      id: 'odyssey:person:odysseus',
      label: 'Odysseus',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'odyssey',
    },
    references: [
      { address: 'b9/u1', displayAddress: 'Book 9, line 1' },
      { address: 'b9/u39', displayAddress: 'Book 9, line 39' },
      { address: 'b9/u80', displayAddress: 'Book 9, line 80' },
    ],
    placesByAddress: new Map([
      ['b9/u1', [SCHERIA]],
      ['b9/u39', [TROY, ISMARUS]],
      ['b9/u80', [ITHACA]],
    ]),
    unitsByAddress: new Map([
      ['b9/u1', { book: 'b9', paratext: false, text: 'In Scheria Odysseus began to tell his tale.', spans: [] }],
      ['b9/u39', { book: 'b9', paratext: false, text: 'The wind bearing me from Troy brought me to Ismarus.', spans: [] }],
      ['b9/u80', { book: 'b9', paratext: false, text: 'I longed to return to Ithaca.', spans: [] }],
    ]),
    relationsIndex,
  })

  assert.equal(payload.hasVerifiedTravel, true)
  assert.equal('breakLinesAtBookBoundary' in payload, false)
  assert.deepEqual(
    payload.stops.map((stop) => [stop.places[0].label, stop.relationRole, stop.frame, stop.presenceTier, stop.seq ?? null]),
    [
      ['Scheria', 'located-at', 'current', 'present', 1],
      ['Troy', 'departed-from', 'flashback', 'present', 1],
      ['Ismarus', 'arrived-at', 'flashback', 'present', 2],
      ['Ithaca', 'arrived-at', 'future', 'mentioned', 1],
    ],
  )
})

test('flashback stops stay mentioned when an entity already has >= 2 current present stops (Paul/Phanes case)', () => {
  const SAIS = { id: 'book:place:sais', kind: 'place', label: 'Sais', geometry: { kind: 'point', coordinates: [30.77, 30.96] } }
  const BABYLON = { id: 'book:place:babylon', kind: 'place', label: 'Babylon', geometry: { kind: 'point', coordinates: [44.42, 32.54] } }
  const SAMOS = { id: 'book:place:samos', kind: 'place', label: 'Samos', geometry: { kind: 'point', coordinates: [26.98, 37.75] } }
  const CRETE = { id: 'book:place:crete', kind: 'place', label: 'Crete', geometry: { kind: 'approximate', coordinates: [24.8, 35.2] } }

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b1/u1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'babylon', unit: 'b2/u1', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'samos', unit: 'b2/u2', role: 'departed-from', frame: 'flashback', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'crete', unit: 'b2/u2', role: 'arrived-at', frame: 'flashback', seq: 2, confidence: 'high' },
    ],
  })

  const payload = assembleEntityJourney({
    entity: { id: 'book:person:phanes', label: 'Phanes', kind: 'person', corpusId: 'historical-literature', workId: 'book' },
    references: [
      { address: 'b1/u1', displayAddress: 'Book 1, 1' },
      { address: 'b2/u1', displayAddress: 'Book 2, 1' },
      { address: 'b2/u2', displayAddress: 'Book 2, 2' },
    ],
    placesByAddress: new Map([
      ['b1/u1', [SAIS]],
      ['b2/u1', [BABYLON]],
      ['b2/u2', [SAMOS, CRETE]],
    ]),
    unitsByAddress: new Map([
      ['b1/u1', { book: 'b1', paratext: false, text: 'Phanes dwelt in Sais.', spans: [] }],
      ['b2/u1', { book: 'b2', paratext: false, text: 'Phanes arrived in Babylon.', spans: [] }],
      ['b2/u2', { book: 'b2', paratext: false, text: 'Years ago I sailed from Samos to Crete.', spans: [] }],
    ]),
    relationsIndex,
  })

  assert.equal(payload.hasVerifiedTravel, true)
  const flashbackStop = payload.stops.find((stop) => stop.address === 'b2/u2')
  assert.equal(flashbackStop.frame, 'flashback')
  assert.equal(flashbackStop.presenceTier, 'mentioned', 'flashback must NOT scramble main current timeline')
})

test('createEntityJourneyService honors MINNEX_STUDY_BIBLE_RELATIONS env override and reloads on file update', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'minnex-bible-env-'))
  const envFile = join(tempDir, 'env-bible-relations.json')
  const prevEnv = process.env.MINNEX_STUDY_BIBLE_RELATIONS

  try {
    process.env.MINNEX_STUDY_BIBLE_RELATIONS = envFile
    await writeFile(envFile, JSON.stringify({
      format: 'minnex.bible-relations/1',
      booksCompleted: ['MRK'],
      relations: [
        { person: JESUS_ID, place: NAZARETH.id, osis: 'bible:osis:MRK.1.9', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
      ],
    }), 'utf8')

    const service = createEntityJourneyService({
      graphService: {
        async entityPassages() {
          return {
            entity: { id: JESUS_ID, label: 'Jesus', kind: 'person', corpusId: 'bible', workId: 'bible' },
            references: [{ address: 'bible:osis:MRK.1.9', displayAddress: 'Mark 1:9' }],
            datedEvents: [],
          }
        },
      },
      atlasService: {
        async placesForReference() { return [NAZARETH, JORDAN] },
        async placesForEntity() { return [] },
      },
      corpusService: {
        async listCorpora() { return [{ id: 'bible', editions: [{ id: 'ebible-engbsb', workId: 'bible', language: 'eng', installed: true }] }] },
        async setting() { return { setting: null } },
        async passage() {
          return {
            editions: [{
              editionId: 'ebible-engbsb',
              units: [{ address: 'bible:osis:MRK.1.9', text: 'Jesus came from Nazareth in Galilee and was baptized by John in the Jordan.', entities: [] }],
            }],
          }
        },
      },
      lineageService: { async bookPerson() { return null } },
      resourceStore: null,
    })

    const first = await service.entityJourney(JESUS_ID)
    assert.equal(first.hasVerifiedTravel, false)
    assert.equal(first.stops.length, 1)
    assert.equal(first.stops[0].places[0].label, 'Nazareth')

    // Update the pack on disk (simulating incremental per-book checkpoint write!) with a different size.
    await writeFile(envFile, JSON.stringify({
      format: 'minnex.bible-relations/1',
      booksCompleted: ['MRK'],
      relations: [
        { person: JESUS_ID, place: NAZARETH.id, osis: 'bible:osis:MRK.1.9', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
        { person: JESUS_ID, place: JORDAN.id, osis: 'bible:osis:MRK.1.9', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
      ],
    }), 'utf8')

    const second = await service.entityJourney(JESUS_ID)
    assert.equal(second.hasVerifiedTravel, true)
    assert.deepEqual(
      second.stops.map((stop) => [stop.places[0].label, stop.relationRole, stop.seq]),
      [
        ['Nazareth', 'departed-from', 1],
        ['Jordan', 'arrived-at', 2],
      ],
    )
  } finally {
    if (prevEnv === undefined) delete process.env.MINNEX_STUDY_BIBLE_RELATIONS
    else process.env.MINNEX_STUDY_BIBLE_RELATIONS = prevEnv
    await rm(tempDir, { recursive: true, force: true })
  }
})

// --- 5. Bug 2: Prose P10 works block legacy regex fallback on P10-rejected co-mentions ------

test('prose works with a non-empty v3 P10 relation pack never promote P10-rejected co-mentions via regex fallback (Alexander Gadeira case)', () => {
  const PASARGADAE = { id: 'arrian-anabasis-of-alexander:place:pasargadae', kind: 'place', label: 'Pasargadae', spatialRole: 'site', geometry: { kind: 'point', coordinates: [53.179, 30.2] } }
  const PERSEPOLIS = { id: 'arrian-anabasis-of-alexander:place:persepolis', kind: 'place', label: 'Persepolis', spatialRole: 'site', geometry: { kind: 'point', coordinates: [52.891, 29.935] } }
  const GADEIRA = { id: 'arrian-anabasis-of-alexander:place:gadeira', kind: 'place', label: 'Gadeira', spatialRole: 'site', geometry: { kind: 'point', coordinates: [-6.29, 36.533] } }

  const addr1 = 'historical-literature:prose:arrian-anabasis-of-alexander/b7/c1/u2'
  const addr2 = 'historical-literature:prose:arrian-anabasis-of-alexander/b3/c30/u3'
  const text1 = 'When Alexander arrived at Pasargadae and Persepolis, some said he wished to sail round Libya to Gadeira.'
  const text2 = 'Alexander marched onward while some compared the river to the straits at Gadeira.'

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      { person: 'alexander', place: 'pasargadae', unit: 'b7/c1/2', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'medium' },
      { person: 'alexander', place: 'persepolis', unit: 'b7/c1/2', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'medium' },
    ],
  })

  const coveredPayload = assembleEntityJourney({
    entity: {
      id: 'arrian-anabasis-of-alexander:person:alexander',
      label: 'Alexander',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'arrian-anabasis-of-alexander',
    },
    references: [
      { address: addr2, displayAddress: 'Book 3, Chapter 30, paragraph 3' },
      { address: addr1, displayAddress: 'Book 7, Chapter 1, paragraph 2' },
    ],
    placesByAddress: new Map([
      [addr2, [GADEIRA]],
      [addr1, [PASARGADAE, PERSEPOLIS, GADEIRA]],
    ]),
    unitsByAddress: new Map([
      [addr2, { address: addr2, book: 'b3/c30', unit: '3', paratext: false, text: text2, spans: [] }],
      [addr1, { address: addr1, book: 'b7/c1', unit: '2', paratext: false, text: text1, spans: [] }],
    ]),
    relationsIndex,
  })

  // Unit with 0 P10 relations for Alexander stays honestly mentioned (never promoted by regex).
  const b3Stop = coveredPayload.stops.find((stop) => stop.address === addr2)
  assert.equal(b3Stop.presenceTier, 'mentioned')
  assert.equal(b3Stop.relationRole, 'mentioned-with')
  assert.equal(b3Stop.places[0].source, 'relation-pack')

  // Multi-present stop b7/c1/u2 holds ONLY the P10-verified present places (Pasargadae, Persepolis),
  // never leaking P10-rejected Gadeira into its stop.places cluster.
  const b7Stop = coveredPayload.stops.find((stop) => stop.address === addr1)
  assert.equal(b7Stop.presenceTier, 'present')
  assert.deepEqual(b7Stop.places.map((p) => p.key), ['pasargadae', 'persepolis'])
  assert.equal(b7Stop.places.some((p) => p.key === 'gadeira'), false)

  // Gadeira still appears in placeSummary with 0 presentCount and 2 mentionedCount.
  const gadeiraSummary = coveredPayload.placeSummary.find((p) => p.key === 'gadeira')
  assert.ok(gadeiraSummary)
  assert.equal(gadeiraSummary.presentCount, 0)
  assert.equal(gadeiraSummary.mentionedCount, 2)

  // Control: without a v3 P10 relation pack (e.g. v2 pack with empty relations), heuristic fallback still runs.
  const legacyPayload = assembleEntityJourney({
    entity: {
      id: 'arrian-anabasis-of-alexander:person:alexander',
      label: 'Alexander',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'arrian-anabasis-of-alexander',
    },
    references: [{ address: addr2, displayAddress: 'Book 3, Chapter 30, paragraph 3' }],
    placesByAddress: new Map([[addr2, [GADEIRA]]]),
    unitsByAddress: new Map([[addr2, { address: addr2, book: 'b3/c30', unit: '3', paratext: false, text: 'Alexander arrived at Gadeira.', spans: [] }]]),
    relationsIndex: personPlaceRelationsOf({ relations: [] }),
  })
  assert.equal(legacyPayload.stops[0].presenceTier, 'present')
  assert.equal(legacyPayload.stops[0].places[0].source, 'heuristic')
})

// --- 6. Bug 3: Prose P10 pronoun-resolved unit injection ------------------------------------

test('assembleEntityJourney injects pronoun-resolved prose P10 units in canonical reading order and skips paratext/future units', () => {
  const NAUKRATIS = { id: 'an-egyptian-princess:place:naukratis', kind: 'place', label: 'Naukratis', spatialRole: 'site', geometry: { kind: 'point', coordinates: [30.59, 30.9] } }
  const SAIS = { id: 'an-egyptian-princess:place:sais', kind: 'place', label: 'Sais', spatialRole: 'site', geometry: { kind: 'point', coordinates: [30.77, 30.96] } }
  const MEMPHIS = { id: 'an-egyptian-princess:place:memphis', kind: 'place', label: 'Memphis', spatialRole: 'site', geometry: { kind: 'point', coordinates: [31.25, 29.85] } }
  const BABYLON = { id: 'an-egyptian-princess:place:babylon', kind: 'place', label: 'Babylon', spatialRole: 'site', geometry: { kind: 'point', coordinates: [44.42, 32.54] } }

  const addrPreface = 'historical-literature:prose:an-egyptian-princess/preface/u1'
  const addr1 = 'historical-literature:prose:an-egyptian-princess/b1/c1/u5'
  const addr2 = 'historical-literature:prose:an-egyptian-princess/b1/c1/u8'
  const addr3 = 'historical-literature:prose:an-egyptian-princess/b1/c2/u1'
  const addr4 = 'historical-literature:prose:an-egyptian-princess/b1/c3/u1'

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      { person: 'phanes', place: 'naukratis', unit: 'preface/1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'naukratis', unit: 'b1/c1/5', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      // Pronoun-only paragraphs NOT present in references:
      { person: 'phanes', place: 'sais', unit: 'b1/c1/8', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'memphis', unit: 'b1/c2/1', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
      // Future goal — must NOT be injected!
      { person: 'phanes', place: 'babylon', unit: 'b1/c3/1', role: 'travels-to', frame: 'future', seq: 1, confidence: 'high' },
    ],
  })

  const journey = assembleEntityJourney({
    entity: {
      id: 'an-egyptian-princess:person:phanes',
      label: 'Phanes',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'an-egyptian-princess',
    },
    // Only the literal-name paragraph is in graphService references; b1/c1/u8 and b1/c2/u1 omit "Phanes"!
    references: [
      { address: addr1, displayAddress: 'Book 1, Chapter 1, paragraph 5' },
    ],
    placesByAddress: new Map([
      [addrPreface, [NAUKRATIS]],
      [addr1, [NAUKRATIS]],
      [addr2, [SAIS]],
      [addr3, [MEMPHIS]],
      [addr4, [BABYLON]],
    ]),
    unitsByAddress: new Map([
      [addrPreface, { address: addrPreface, book: 'preface', unit: '1', paratext: true, text: 'In the preface he lived in Naukratis.', spans: [] }],
      [addr1, { address: addr1, book: 'b1/c1', unit: '5', paratext: false, text: 'Phanes dwelt in Naukratis.', spans: [] }],
      [addr2, { address: addr2, book: 'b1/c1', unit: '8', paratext: false, text: 'He entered Sais at dusk.', spans: [] }],
      [addr3, { address: addr3, book: 'b1/c2', unit: '1', paratext: false, text: 'By morning he reached Memphis.', spans: [] }],
      [addr4, { address: addr4, book: 'b1/c3', unit: '1', paratext: false, text: 'He hoped one day to reach Babylon.', spans: [] }],
    ]),
    paratextBooks: new Set(['preface']),
    relationsIndex,
    includeParatext: false,
  })

  assert.equal(journey.hasVerifiedTravel, true)
  assert.equal(journey.totalPassages, 3, '1 literal passage + 2 injected pronoun paragraphs (paratext & future skipped)')
  assert.deepEqual(
    journey.stops.map((stop) => [stop.address, stop.displayAddress, stop.places[0].label, stop.presenceTier, stop.relationRole]),
    [
      [addr1, 'Book 1, Chapter 1, paragraph 5', 'Naukratis', 'present', 'located-at'],
      [addr2, 'Book 1, Chapter 1, paragraph 8', 'Sais', 'present', 'arrived-at'],
      [addr3, 'Book 1, Chapter 2, paragraph 1', 'Memphis', 'present', 'arrived-at'],
    ],
  )
})

test('createEntityJourneyService injects pronoun-resolved prose P10 units from an installed work edition', async () => {
  const NAUKRATIS = { id: 'an-egyptian-princess:place:naukratis', kind: 'place', label: 'Naukratis', spatialRole: 'site', geometry: { kind: 'point', coordinates: [30.59, 30.9] } }
  const SAIS = { id: 'an-egyptian-princess:place:sais', kind: 'place', label: 'Sais', spatialRole: 'site', geometry: { kind: 'point', coordinates: [30.77, 30.96] } }
  const MEMPHIS = { id: 'an-egyptian-princess:place:memphis', kind: 'place', label: 'Memphis', spatialRole: 'site', geometry: { kind: 'point', coordinates: [31.25, 29.85] } }

  // Minimal Gutenberg text matching an-egyptian-princess's section patterns (PREFACE TO THE SECOND GERMAN EDITION., BOOK 1., CHAPTER I., CHAPTER II.).
  const bookText = [
    '*** START OF THE PROJECT GUTENBERG EBOOK AN EGYPTIAN PRINCESS ***',
    '',
    'PREFACE TO THE SECOND GERMAN EDITION.',
    '',
    'In this preface he visited Naukratis.',
    '',
    'BOOK 1.',
    '',
    'CHAPTER I.',
    '',
    'Phanes dwelt in Naukratis.',
    '',
    'He journeyed quickly to Sais before nightfall.',
    '',
    'CHAPTER II.',
    '',
    'He arrived in Memphis at dawn.',
    '',
    '*** END OF THE PROJECT GUTENBERG EBOOK AN EGYPTIAN PRINCESS ***',
  ].join('\n')

  const pack = {
    format: 'minnex.work-names/3',
    workId: 'an-egyptian-princess',
    editionId: 'gutenberg-an-egyptian-princess',
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'gemma-4-31b-it', via: 'test' },
    builtAt: '2026-12-27',
    setting: { startYear: -527, endYear: -524 },
    data: [{ id: 'wikidata', version: '2026', rights: 'CC0', attribution: 'Wikidata', url: 'https://www.wikidata.org/' }],
    quality: {
      method: 'sampled-chapters',
      chapters: ['b1/c1', 'b1/c2', 'b1/c3'],
      reference: { names: 10, recurring: 5 },
      checkedEntries: 10,
      coverage: 0.95,
      correctness: 0.98,
    },
    counts: { people: 1, places: 3, events: 0, groups: 0, relations: 4 },
    people: [{ key: 'phanes', label: 'Phanes', kind: 'person', matchNames: ['Phanes'], count: 1, confidence: 'high', rule: 'test' }],
    places: [
      { key: 'naukratis', label: 'Naukratis', kind: 'place', matchNames: ['Naukratis'], count: 2, identity: { qid: 'Q137721' }, point: { lon: 30.59, lat: 30.9, featureId: 'wikidata:Q137721', source: 'wikidata' }, spatialRole: 'site', confidence: 'high', rule: 'test' },
      { key: 'sais', label: 'Sais', kind: 'place', matchNames: ['Sais'], count: 1, identity: { qid: 'Q381038' }, point: { lon: 30.77, lat: 30.96, featureId: 'wikidata:Q381038', source: 'wikidata' }, spatialRole: 'site', confidence: 'high', rule: 'test' },
      { key: 'memphis', label: 'Memphis', kind: 'place', matchNames: ['Memphis'], count: 1, identity: { qid: 'Q5715' }, point: { lon: 31.25, lat: 29.85, featureId: 'wikidata:Q5715', source: 'wikidata' }, spatialRole: 'site', confidence: 'high', rule: 'test' },
    ],
    events: [],
    groups: [],
    relations: [
      { person: 'phanes', place: 'naukratis', unit: 'preface-to-the-second-german-edition/1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'naukratis', unit: 'b1/c1/1', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'sais', unit: 'b1/c1/2', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'memphis', unit: 'b1/c2/1', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
    ],
    removed: [],
  }

  const addr1 = 'historical-literature:prose:an-egyptian-princess/b1/c1/u1'
  const addr2 = 'historical-literature:prose:an-egyptian-princess/b1/c1/u2'
  const addr3 = 'historical-literature:prose:an-egyptian-princess/b1/c2/u1'
  const addrPreface = 'historical-literature:prose:an-egyptian-princess/preface-to-the-second-german-edition/u1'

  const placesMap = new Map([
    [addrPreface, [NAUKRATIS]],
    [addr1, [NAUKRATIS]],
    [addr2, [SAIS]],
    [addr3, [MEMPHIS]],
  ])

  const mockResourceStore = {
    async readActiveManifest(resourceId) {
      if (resourceId !== 'an-egyptian-princess') return null
      return {
        resourceId,
        sourceVersion: 'test-v3',
        assets: [{ id: 'text', name: 'text' }, { id: 'names', name: 'an-egyptian-princess.names.json' }],
      }
    },
    async readInstalledAsset(resourceId, assetId) {
      if (resourceId !== 'an-egyptian-princess') throw new Error('not installed')
      if (assetId === 'text') return { bytes: Buffer.from(bookText, 'utf8') }
      if (assetId === 'names') return { bytes: Buffer.from(JSON.stringify(pack), 'utf8') }
      throw new Error(`unexpected asset ${assetId}`)
    },
  }

  const service = createEntityJourneyService({
    graphService: {
      async entityPassages(id) {
        if (id !== 'an-egyptian-princess:person:phanes') return null
        // Only the literal-name unit is attested by graphService; b1/c1/u2 and b1/c2/u1 are pronoun-only!
        return {
          entity: {
            id: 'an-egyptian-princess:person:phanes',
            label: 'Phanes',
            kind: 'person',
            corpusId: 'historical-literature',
            workId: 'an-egyptian-princess',
          },
          references: [{ address: addr1, displayAddress: 'Book 1, Chapter 1, paragraph 1' }],
          datedEvents: [],
        }
      },
    },
    atlasService: {
      async placesForReference(_corpusId, address) { return placesMap.get(address) ?? [] },
      async placesForEntity() { return [] },
    },
    corpusService: {
      async setting() { return { setting: { startYear: -527, endYear: -524, subject: '528–525 BCE' } } },
    },
    lineageService: { async bookPerson() { return null } },
    resourceStore: mockResourceStore,
    bibleRelationsPath: null,
  })

  const journey = await service.entityJourney('an-egyptian-princess:person:phanes')
  assert.ok(journey)
  assert.equal(journey.hasVerifiedTravel, true)
  assert.equal(journey.totalPassages, 3)
  assert.deepEqual(
    journey.stops.map((stop) => [stop.address, stop.displayAddress, stop.places[0].label, stop.presenceTier, stop.relationRole]),
    [
      [addr1, 'Book 1, Chapter 1, paragraph 1', 'Naukratis', 'present', 'located-at'],
      [addr2, 'Book 1, Chapter 1, paragraph 2', 'Sais', 'present', 'arrived-at'],
      [addr3, 'Book 1, Chapter 2, paragraph 1', 'Memphis', 'present', 'arrived-at'],
    ],
  )
  assert.match(journey.stops[1].excerpt, /Sais/u)
  assert.match(journey.stops[2].excerpt, /Memphis/u)
})

test('non-high-confidence pack located-at claims demote office-title epithets (governor of Cappadocia) while preserving genuine arrivals and excluding author-preface/life-and-writings paratext', () => {
  const CAPPADOCIA = { id: 'arrian-anabasis-of-alexander:place:cappadocia', kind: 'place', label: 'Cappadocia', spatialRole: 'region', geometry: { kind: 'approximate', coordinates: [34.84, 38.67] } }
  const EPHESUS = { id: 'arrian-anabasis-of-alexander:place:ephesus', kind: 'place', label: 'Ephesus', spatialRole: 'site', geometry: { kind: 'point', coordinates: [27.34, 37.94] } }

  const addrBio = 'historical-literature:prose:arrian-anabasis-of-alexander/life-and-writings-of-arrian/u2'
  const addrAuthorPreface = 'historical-literature:prose:arrian-anabasis-of-alexander/arrian-s-preface/u1'
  const addrGranicus = 'historical-literature:prose:arrian-anabasis-of-alexander/b1/c16/u2'
  const addrEphesus = 'historical-literature:prose:arrian-anabasis-of-alexander/b1/c17/u3'
  const addrCappadocia = 'historical-literature:prose:arrian-anabasis-of-alexander/b2/c4/u2'

  const relationsIndex = personPlaceRelationsOf({
    relations: [
      { person: 'alexander', place: 'cappadocia', unit: 'b1/c16/2', role: 'located-at', frame: 'current', seq: 1, confidence: 'medium' },
      { person: 'alexander', place: 'ephesus', unit: 'b1/c17/3', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'medium' },
      { person: 'alexander', place: 'cappadocia', unit: 'b2/c4/2', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'medium' },
    ],
  })

  const journey = assembleEntityJourney({
    entity: {
      id: 'arrian-anabasis-of-alexander:person:alexander',
      label: 'Alexander',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'arrian-anabasis-of-alexander',
    },
    references: [
      { address: addrBio, displayAddress: 'Life and Writings of Arrian, paragraph 2' },
      { address: addrAuthorPreface, displayAddress: 'Arrian’s Preface, paragraph 1' },
      { address: addrGranicus, displayAddress: 'Book 1, Chapter 16, paragraph 2' },
      { address: addrEphesus, displayAddress: 'Book 1, Chapter 17, paragraph 3' },
      { address: addrCappadocia, displayAddress: 'Book 2, Chapter 4, paragraph 2' },
    ],
    placesByAddress: new Map([
      [addrBio, [CAPPADOCIA]],
      [addrAuthorPreface, [EPHESUS]],
      [addrGranicus, [CAPPADOCIA]],
      [addrEphesus, [EPHESUS]],
      [addrCappadocia, [CAPPADOCIA]],
    ]),
    unitsByAddress: new Map([
      [addrBio, { address: addrBio, book: 'life-and-writings-of-arrian', unit: '2', paratext: false, text: 'Arrian was appointed Governor of Cappadocia by Hadrian.', spans: [] }],
      [addrAuthorPreface, { address: addrAuthorPreface, book: 'arrian-s-preface', unit: '1', paratext: false, text: 'I have admitted into my narrative statements relating to Alexander.', spans: [] }],
      [addrGranicus, { address: addrGranicus, book: 'b1/c16', unit: '2', paratext: false, text: 'The following leaders of the Persians fell in the battle: Mithrobuzanes, governor of Cappadocia.', spans: [] }],
      [addrEphesus, { address: addrEphesus, book: 'b1/c17', unit: '3', paratext: false, text: 'Alexander marched to Ephesus and restored the democracy.', spans: [] }],
      [addrCappadocia, { address: addrCappadocia, book: 'b2/c4', unit: '2', paratext: false, text: 'Then he marched into Cappadocia and subdued all the country on this side the river Halys.', spans: [] }],
    ]),
    relationsIndex,
    includeParatext: false,
  })

  assert.equal(journey.paratextSkipped, 2, 'life-and-writings-of-arrian and arrian-s-preface must be excluded as paratext')
  const granicus = journey.stops.find((s) => s.address === addrGranicus)
  const ephesus = journey.stops.find((s) => s.address === addrEphesus)
  const cappadocia = journey.stops.find((s) => s.address === addrCappadocia)
  assert.equal(granicus.presenceTier, 'mentioned', 'governor of Cappadocia epithet at Granicus must not mark Alexander present in Cappadocia')
  assert.equal(ephesus.presenceTier, 'present')
  assert.equal(cappadocia.presenceTier, 'present')
})
