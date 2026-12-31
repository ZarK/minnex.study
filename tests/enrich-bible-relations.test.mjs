// Unit tests for scripts/data/enrich-bible-relations.mjs:
// - NT / OT / all narrative priority book order & --books selection
// - protected Minnex/Memex storage write guards
// - TIPNR individual person index (excluding Group/Form sub-records), frequency-driven
//   protagonists (zero hardcoding), 30-person cap, and same-label collision disambiguation
// - OpenBible inline place anchoring, slug allocation & collision handling, zero-place window skipping
// - Mock-HTTP Pass 1 (P10) + Pass 2 (P10v) with chat_template_kwargs.enable_thinking = false,
//   deterministic OpenBible post-filter, LineCache resume without cache poisoning, and atomic checkpoints
// - Output schema validation (minnex.bible-relations/1) guaranteeing ZERO raw prose text
// - CLI argument parsing & --dry-run behavior

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  ALL_PRIORITY_BOOKS,
  BIBLE_RELATIONS_FORMAT,
  NT_PRIORITY_BOOKS,
  OT_PRIORITY_BOOKS,
  STRATEGY_P10,
  STRATEGY_P10V,
  allocatePersonSlugs,
  allocatePlaceSlugs,
  assertSafeWritableDir,
  buildChapterWindows,
  buildOpenBibleIndex,
  buildOutputDocument,
  buildP10BiblePrompt,
  buildP10vBibleVerifyPrompt,
  buildTipnrPeopleIndex,
  extractBibleRelations,
  loadBibleEdition,
  parseCliArgs,
  pruneBibleRelationsDocument,
  selectBibleBooks,
  selectWindowPeople,
  stripPlaceDisambiguator,
  validateBibleRelationsPack,
} from '../scripts/data/enrich-bible-relations.mjs'
import {
  auditBibleRelationsGrounding,
  filterGroundedBibleRelations,
} from '../server/atlas/bible-relations-grounding.mjs'

// ---- Synthetic fixtures (purely self-contained, zero filesystem coupling) -----------------------------------

function makeRef(osis) {
  return { corpusId: 'bible', editionId: 'osis', start: osis, end: osis, displayAddress: osis }
}

function makePlace(id, label, verses, nameForms = [label]) {
  return {
    id,
    kind: 'place',
    label,
    nameForms,
    corpusRefs: verses.map(makeRef),
    geometry: null,
    provenance: [],
    alternatives: [],
  }
}

function makeSyntheticTipnr({ nodes, attestations = new Map() }) {
  return {
    nodes,
    nameAttestationsByNodeId: attestations,
    nameFormsByNodeId: new Map(nodes.map((n) => [n.id, [n.label]])),
  }
}

function createSyntheticBibleFixture() {
  const tipnr = makeSyntheticTipnr({
    nodes: [
      {
        id: 'bible:tipnr:Jesus@Isa.7.14-Rev',
        kind: 'person',
        label: 'Jesus',
        summary: 'Jesus Christ, central figure of the Gospels.',
        corpusRefs: ['MRK.1.9', 'MRK.1.14', 'MRK.1.24', 'MRK.7.1', 'ACT.9.5'].map((v) => makeRef(`bible:osis:${v}`)),
      },
      {
        id: 'bible:tipnr:John@Mat.3.1-Act',
        kind: 'person',
        label: 'John',
        summary: 'John the Baptist preached repentance and baptized in the Jordan.',
        corpusRefs: ['MRK.1.4', 'MRK.1.5', 'MRK.1.9'].map((v) => makeRef(`bible:osis:${v}`)),
      },
      {
        id: 'bible:tipnr:John@Mat.4.21-Rev',
        kind: 'person',
        label: 'John',
        summary: 'John, son of Zebedee and brother of James, one of the twelve apostles.',
        corpusRefs: ['MRK.1.19'].map((v) => makeRef(`bible:osis:${v}`)),
      },
      {
        id: 'bible:tipnr:Peter@Mat.4.18-2Pe',
        kind: 'person',
        label: 'Peter',
        summary: 'Simon Peter, apostle of Jesus.',
        corpusRefs: ['MRK.1.16', 'MRK.1.17'].map((v) => makeRef(`bible:osis:${v}`)),
      },
      {
        id: 'bible:tipnr:Paul@Act.7.58-2Pe',
        kind: 'person',
        label: 'Paul',
        summary: 'Paul, also known as Saul, apostle to the Gentiles.',
        corpusRefs: ['ACT.9.1', 'ACT.9.3', 'ACT.9.22'].map((v) => makeRef(`bible:osis:${v}`)),
      },
      {
        id: 'bible:tipnr:Judah@Gen.29.35-Rev',
        kind: 'person',
        label: 'Judah',
        summary: 'Patriarch Judah, fourth son of Jacob.',
        corpusRefs: ['ACT.9.22', 'ACT.9.23'].map((v) => makeRef(`bible:osis:${v}`)),
      },
    ],
    attestations: new Map([
      ['bible:tipnr:Jesus@Isa.7.14-Rev', [
        { form: 'Jesus', significance: 'Named', corpusRefs: ['MRK.1.9', 'MRK.1.14', 'MRK.1.24', 'MRK.7.1'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Christ', significance: 'Named', corpusRefs: ['ACT.9.22'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Christian', significance: 'Group', corpusRefs: ['ACT.11.26'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
      ['bible:tipnr:John@Mat.3.1-Act', [
        { form: 'John', significance: 'Named', corpusRefs: ['MRK.1.4', 'MRK.1.5', 'MRK.1.9'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
      ['bible:tipnr:John@Mat.4.21-Rev', [
        { form: 'John', significance: 'Named', corpusRefs: ['MRK.1.19'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
      ['bible:tipnr:Peter@Mat.4.18-2Pe', [
        { form: 'Peter', significance: 'Named', corpusRefs: ['MRK.1.16'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Simon', significance: 'Named', corpusRefs: ['MRK.1.16', 'MRK.1.17'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
      ['bible:tipnr:Paul@Act.7.58-2Pe', [
        { form: 'Paul', significance: 'Named', corpusRefs: ['ACT.9.1', 'ACT.9.3'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Saul', significance: 'Named', corpusRefs: ['ACT.9.1', 'ACT.9.22'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
      // Judah's Acts refs are ALL collective Group ("Jew" / "Jewish") — must be excluded from individual frequency!
      ['bible:tipnr:Judah@Gen.29.35-Rev', [
        { form: 'Judah', significance: 'Named', corpusRefs: ['GEN.29.35'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Jew', significance: 'Group', corpusRefs: ['ACT.9.22', 'ACT.9.23'].map((v) => makeRef(`bible:osis:${v}`)) },
        { form: 'Jewish', significance: '(same form as previous)', corpusRefs: ['ACT.9.24', 'ACT.9.25'].map((v) => makeRef(`bible:osis:${v}`)) },
      ]],
    ]),
  })

  const openBiblePlaces = [
    makePlace('openbible:af5884f', 'Nazareth', ['bible:osis:MRK.1.9', 'bible:osis:MRK.1.24'], ['Nazareth', 'Nazarene']),
    makePlace('openbible:a9cf1e8', 'Galilee 1', ['bible:osis:MRK.1.9', 'bible:osis:MRK.1.14'], ['Galilee 1', 'Galilee', 'Galileans']),
    makePlace('openbible:ae686c9', 'Jordan', ['bible:osis:MRK.1.5', 'bible:osis:MRK.1.9'], ['Jordan', 'Jordan River']),
    makePlace('openbible:a149f13', 'Judea 1', ['bible:osis:MRK.1.5'], ['Judea 1', 'Galilee', 'Jewish leaders']),
    makePlace('openbible:a111111', 'Tyre', ['bible:osis:MRK.7.24'], ['Tyre']),
    makePlace('openbible:a222222', 'Damascus', ['bible:osis:ACT.9.3', 'bible:osis:ACT.9.22'], ['Damascus']),
  ]

  const parsedBooks = [
    {
      book: 'MRK',
      title: 'Mark',
      chapters: [
        {
          chapter: 1,
          verses: [
            { verse: 5, text: 'The whole Judean countryside went out to John and was baptized in the Jordan River.' },
            { verse: 6, text: 'John wore clothing made of camel hair and ate locusts.' },
            { verse: 9, text: 'In those days Jesus came from Nazareth in Galilee and was baptized by John in the Jordan.' },
            { verse: 10, text: 'Just as Jesus was coming up out of the water, he saw heaven torn open.' },
            { verse: 24, text: 'What do you want with us, Jesus of Nazareth?' },
          ],
        },
        {
          // Chapter with zero OpenBible places — MUST be skipped completely!
          chapter: 2,
          verses: [
            { verse: 1, text: 'A few days later, when he entered the house again, the people heard he had come home.' },
            { verse: 2, text: 'They gathered in such large numbers that there was no room left.' },
          ],
        },
        {
          // Pronoun-only target window (Jesus named only back in verse 1, NOT in verses 20-24)
          chapter: 7,
          verses: [
            { verse: 1, text: 'The Pharisees gathered around Jesus.' },
            { verse: 20, text: 'He went on: what comes out of a person defiles them.' },
            { verse: 21, text: 'For it is from within that evil thoughts come.' },
            { verse: 22, text: 'Greed, malice, deceit, lewdness, envy, slander, arrogance and folly.' },
            { verse: 23, text: 'All these evils come from inside.' },
            { verse: 24, text: 'He left that place and went to the vicinity of Tyre.' },
          ],
        },
      ],
    },
    {
      book: 'ACT',
      title: 'Acts',
      chapters: [
        {
          chapter: 9,
          verses: [
            { verse: 1, text: 'Meanwhile, Saul was still breathing out murderous threats against the disciples.' },
            { verse: 3, text: 'As he neared Damascus on his journey, suddenly a light from heaven flashed around him.' },
            { verse: 22, text: 'Yet Saul grew more and more powerful and baffled the Jews living in Damascus by proving that Jesus is the Christ.' },
          ],
        },
      ],
    },
  ]

  return {
    tipnrIndex: buildTipnrPeopleIndex(tipnr),
    openBibleIndex: buildOpenBibleIndex(openBiblePlaces),
    parsedBooks,
  }
}

// ---- Tests --------------------------------------------------------------------------------------------------

test('selectBibleBooks enforces exact NT, OT, all narrative priority order and custom --books lists', () => {
  assert.equal(NT_PRIORITY_BOOKS.length, 27)
  assert.equal(new Set(NT_PRIORITY_BOOKS).size, 27)
  assert.deepEqual(NT_PRIORITY_BOOKS.slice(0, 6), ['MRK', 'MAT', 'LUK', 'JHN', 'ACT', 'ROM'])
  assert.equal(NT_PRIORITY_BOOKS[NT_PRIORITY_BOOKS.length - 1], 'REV')

  assert.equal(OT_PRIORITY_BOOKS.length, 39)
  assert.equal(new Set(OT_PRIORITY_BOOKS).size, 39)
  assert.deepEqual(
    OT_PRIORITY_BOOKS.slice(0, 18),
    ['GEN', 'EXO', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH', 'EZR', 'NEH', 'EST', 'JON', 'DAN'],
  )
  assert.equal(OT_PRIORITY_BOOKS.includes('LEV'), true)
  assert.equal(OT_PRIORITY_BOOKS[OT_PRIORITY_BOOKS.length - 1], 'MAL')

  assert.equal(ALL_PRIORITY_BOOKS.length, 66)
  assert.equal(new Set(ALL_PRIORITY_BOOKS).size, 66)
  assert.deepEqual(selectBibleBooks({ scope: 'all' }).books.slice(0, 5), ['MRK', 'MAT', 'LUK', 'JHN', 'ACT'])
  assert.equal(selectBibleBooks({ scope: 'all' }).books[27], 'GEN', 'OT begins immediately after all 27 NT books')

  const nt = selectBibleBooks({ scope: 'nt' })
  assert.equal(nt.scope, 'nt')
  assert.deepEqual(nt.books, [...NT_PRIORITY_BOOKS])

  const ot = selectBibleBooks({ scope: 'ot' })
  assert.equal(ot.scope, 'ot')
  assert.deepEqual(ot.books, [...OT_PRIORITY_BOOKS])

  const custom = selectBibleBooks({ books: 'mrk, MAT, Luke, mrk, Acts' })
  assert.equal(custom.scope, 'custom')
  assert.deepEqual(custom.books, ['MRK', 'MAT', 'LUK', 'ACT'])

  assert.throws(() => selectBibleBooks({ scope: 'invalid' }), /Invalid --scope/u)
  assert.throws(() => selectBibleBooks({ books: 'MRK,BOGUS' }), /Unknown Bible book/u)
})

test('assertSafeWritableDir blocks writes inside protected Minnex/Memex storage', () => {
  assert.throws(() => assertSafeWritableDir(join(homedir(), 'Minnex', 'foo'), 'test'), /Refusing to write/u)
  assert.throws(() => assertSafeWritableDir(join(homedir(), 'Memex', 'bar'), 'test'), /Refusing to write/u)
  assert.throws(
    () => assertSafeWritableDir(join(homedir(), 'Library', 'Application Support', 'Minnex', 'Packs'), 'test'),
    /Refusing to write/u,
  )
  assert.doesNotThrow(() => assertSafeWritableDir(join(tmpdir(), 'bible-relations-safe-test'), 'test'))
})

test('frequency-driven TIPNR people index excludes Group sub-records, picks protagonists without hardcoding, caps rosters, and disambiguates colliding names', () => {
  const { tipnrIndex } = createSyntheticBibleFixture()

  // Judah had 4 collective Group/Jewish refs in Acts and 0 individual refs in Acts -> must NOT rank in ACT!
  const actTop = tipnrIndex.topBookProtagonists('ACT', 3)
  assert.equal(actTop[0].id, 'bible:tipnr:Paul@Act.7.58-2Pe')
  assert.equal(actTop.some((p) => p.id.includes('Judah')), false, 'collective Group refs must not inflate individual frequency')
  assert.equal(
    tipnrIndex.peopleById.get('bible:tipnr:Jesus@Isa.7.14-Rev').aliases.includes('Christian'),
    false,
    'Group form "Christian" must not leak into Jesus aliases',
  )

  // Purely data-driven test with completely fictional names to prove ZERO hardcoding:
  const fictionalTipnr = buildTipnrPeopleIndex(makeSyntheticTipnr({
    nodes: [
      { id: 'bible:tipnr:Zorba@Gen.1.1', kind: 'person', label: 'Zorba', summary: 'Zorba the traveler', corpusRefs: [] },
      { id: 'bible:tipnr:Nadia@Gen.1.1', kind: 'person', label: 'Nadia', summary: 'Nadia the navigator', corpusRefs: [] },
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `bible:tipnr:Extra${i}@Gen.2.${i + 1}`,
        kind: 'person',
        label: `Extra${i}`,
        summary: `Secondary person ${i}`,
        corpusRefs: [makeRef(`bible:osis:GEN.2.${i + 1}`)],
      })),
    ],
    attestations: new Map([
      ['bible:tipnr:Zorba@Gen.1.1', [
        { form: 'Zorba', significance: 'Named', corpusRefs: Array.from({ length: 12 }, (_, i) => makeRef(`bible:osis:GEN.1.${i + 1}`)) },
      ]],
      ['bible:tipnr:Nadia@Gen.1.1', [
        { form: 'Nadia', significance: 'Named', corpusRefs: Array.from({ length: 8 }, (_, i) => makeRef(`bible:osis:GEN.1.${i + 1}`)) },
      ]],
    ]),
  }))

  const genTop = fictionalTipnr.topBookProtagonists('GEN', 2)
  assert.deepEqual(genTop.map((p) => p.id), ['bible:tipnr:Zorba@Gen.1.1', 'bible:tipnr:Nadia@Gen.1.1'])

  // Window in GEN.2 where ONLY Extra35 is in targetUnits, Extra34 in contextUnits, and 40 extras exist in chapter:
  const selected = selectWindowPeople({
    bookCode: 'GEN',
    chapterKey: 'GEN.2',
    window: {
      contextUnits: [{ osis: 'bible:osis:GEN.2.35', verse: 35 }],
      targetUnits: [{ osis: 'bible:osis:GEN.2.36', verse: 36 }],
    },
    tipnrIndex: fictionalTipnr,
    maxPeoplePerWindow: 10,
    topProtagonists: 2,
  })
  assert.equal(selected.length, 10, 'roster capped cleanly to maxPeoplePerWindow')
  assert.equal(selected[0].id, 'bible:tipnr:Extra35@Gen.2.36', 'target-unit person comes first')
  assert.equal(selected[1].id, 'bible:tipnr:Extra34@Gen.2.35', 'context-unit person comes second')
  assert.equal(selected[2].id, 'bible:tipnr:Zorba@Gen.1.1', 'top book protagonist included automatically')
  assert.equal(selected[3].id, 'bible:tipnr:Nadia@Gen.1.1', 'second book protagonist included automatically')

  // Same-label collision disambiguation (two Johns in Mark 1):
  const twoJohns = [
    tipnrIndex.peopleById.get('bible:tipnr:John@Mat.3.1-Act'),
    tipnrIndex.peopleById.get('bible:tipnr:John@Mat.4.21-Rev'),
  ]
  const roster = allocatePersonSlugs(twoJohns)
  assert.deepEqual(roster.entries.map((e) => e.id), ['john-1', 'john-2'])
  assert.equal(roster.slugToId.get('john-1'), 'bible:tipnr:John@Mat.3.1-Act')
  assert.equal(roster.slugToId.get('john-2'), 'bible:tipnr:John@Mat.4.21-Rev')
  assert.match(roster.entries[0].label, /John the Baptist/u)
  assert.match(roster.entries[1].label, /son of Zebedee/u)
})

test('OpenBible inline place anchoring, slug collisions, window skipping & P10 prompt formatting', () => {
  const { tipnrIndex, openBibleIndex, parsedBooks } = createSyntheticBibleFixture()
  const mark = parsedBooks[0]

  // Chapter 1: has places -> 1 active window, 0 skipped.
  const ch1 = buildChapterWindows(mark, mark.chapters[0], { tipnrIndex, openBibleIndex })
  assert.equal(ch1.activeWindows.length, 1)
  assert.equal(ch1.skippedWindows, 0)

  const win1 = ch1.activeWindows[0]
  // MRK.1.9 has Nazareth, Galilee 1, Jordan -> ordered by earliest text appearance: nazareth, galilee, jordan.
  assert.deepEqual(win1.anchoredPlaceSlugsByUnit.get('MRK.1.9'), ['nazareth', 'galilee', 'jordan'])
  assert.deepEqual(win1.anchoredPlaceSlugsByUnit.get('MRK.1.10'), [])
  assert.equal(win1.placesRoster.slugToId.get('nazareth'), 'openbible:af5884f')
  assert.equal(win1.placesRoster.slugToId.get('galilee'), 'openbible:a9cf1e8')
  assert.equal(win1.placesRoster.slugToId.get('jordan'), 'openbible:ae686c9')

  // Judea 1's noisy alias "Galilee" must NOT leak onto Judea when Galilee is in the same window.
  const judeaEntry = win1.placesRoster.entries.find((e) => e.canonicalId === 'openbible:a149f13')
  assert.equal(judeaEntry.label, 'Judea')
  assert.equal(judeaEntry.aliases.includes('Galilee'), false)

  const prompt1 = buildP10BiblePrompt({
    bookTitle: 'Mark',
    chapterNumber: 1,
    editionId: 'ebible-engbsb',
    language: 'eng',
    window: win1,
  })
  assert.match(prompt1, /\[MRK\.1\.9 \| places: nazareth, galilee, jordan\]/u)
  assert.match(prompt1, /\[MRK\.1\.10 \| no places\]/u)
  assert.match(prompt1, /1\. Strict place anchoring:/u)
  assert.match(prompt1, /7\. Strict IDs:/u)
  assert.match(prompt1, /Marcus of Ostia met Lucia in Capua/u, 'includes zero-leakage fictional few-shot examples')

  // Chapter 2: ZERO OpenBible places -> ALL windows skipped!
  const ch2 = buildChapterWindows(mark, mark.chapters[1], { tipnrIndex, openBibleIndex })
  assert.equal(ch2.totalWindows, 1)
  assert.equal(ch2.activeWindows.length, 0)
  assert.equal(ch2.skippedWindows, 1)

  // Chapter 7 with maxTargetUnits=2 -> windows [1,20], [21,22], [23,24]:
  // [1,20] and [21,22] have ZERO OpenBible places -> skipped; [23,24] has Tyre -> active with CONTEXT [1,20,21,22]
  // AND Jesus is included via top book protagonists + chapter roster even though MRK.7.24 only says "He"!
  const ch7 = buildChapterWindows(mark, mark.chapters[2], {
    tipnrIndex,
    openBibleIndex,
    maxTargetUnits: 2,
    contextUnits: 4,
  })
  assert.equal(ch7.totalWindows, 3)
  assert.equal(ch7.skippedWindows, 2)
  assert.equal(ch7.activeWindows.length, 1)
  assert.deepEqual(ch7.activeWindows[0].contextUnits.map((u) => u.id), ['MRK.7.1', 'MRK.7.20', 'MRK.7.21', 'MRK.7.22'])
  assert.equal(ch7.activeWindows[0].peopleRoster.slugToId.has('jesus'), true)

  // Two places with colliding stripped labels ("Bethlehem 1", "Bethlehem 2") stay 1:1 distinct!
  assert.equal(stripPlaceDisambiguator('Bethlehem 1'), 'Bethlehem')
  const collidingPlaces = allocatePlaceSlugs([
    makePlace('openbible:b1', 'Bethlehem 1', ['bible:osis:MAT.2.1']),
    makePlace('openbible:b2', 'Bethlehem 2', ['bible:osis:MAT.2.1']),
  ], 'Bethlehem in Judea')
  assert.deepEqual(collidingPlaces.entries.map((e) => e.id), ['bethlehem-1', 'bethlehem-2'])
  assert.equal(collidingPlaces.slugToId.get('bethlehem-1'), 'openbible:b1')
  assert.equal(collidingPlaces.slugToId.get('bethlehem-2'), 'openbible:b2')

  // Unrelated cross-translation noise ("Jews" on Jerusalem) is filtered, while valid geographical variants ("Syrophoenician" on Phoenicia) stay!
  const filteredAliases = allocatePlaceSlugs([
    makePlace('openbible:j', 'Jerusalem', ['bible:osis:ACT.9.21'], ['Jerusalem', 'Jews']),
    makePlace('openbible:p', 'Phoenicia', ['bible:osis:MRK.7.26'], ['Phoenicia', 'Syrophoenician']),
  ], 'The Jews in Jerusalem met a Syrophoenician woman.')
  assert.deepEqual(filteredAliases.entries[0].aliases, [])
  assert.deepEqual(filteredAliases.entries[1].aliases, ['Syrophoenician'])
})

test('mock-HTTP Pass 1 (P10) + Pass 2 (P10v) verifies enable_thinking=false, deterministic OpenBible post-filter, cache resume, atomic checkpoints & zero-prose output', async () => {
  const { tipnrIndex, openBibleIndex, parsedBooks } = createSyntheticBibleFixture()
  const workDir = mkdtempSync(join(tmpdir(), 'bible-relations-http-'))
  const cacheDir = join(workDir, 'cache')
  const outPath = join(workDir, 'bible-relations.json')

  const receivedPayloads = []
  let failOnceOnAct = true

  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const parsed = JSON.parse(body)
      receivedPayloads.push(parsed)
      const prompt = parsed.messages?.[0]?.content ?? ''

      // Pass 2 verifier prompt
      if (prompt.startsWith('Audit each candidate physical person')) {
        const verdicts = []
        const items = prompt.split('--- Item ').slice(1)
        for (const chunk of items) {
          const id = Number(chunk.split(' ---')[0])
          if (chunk.includes('unit=ACT.9.22') && chunk.includes('person=jesus')) {
            // Wrong-subject trap: Paul proved Jesus is the Christ in Damascus -> Jesus is NOT physically there!
            verdicts.push({ id, keep: false, role: 'mentioned-with', frame: 'current', seq: 1, reason: 'Saul is the subject in Damascus, not Jesus' })
          } else if (chunk.includes('unit=MRK.1.9') && chunk.includes('place=nazareth')) {
            verdicts.push({ id, keep: true, role: 'departed-from', frame: 'current', seq: 1, reason: 'Jesus came from Nazareth' })
          } else if (chunk.includes('unit=MRK.1.9') && chunk.includes('place=galilee')) {
            verdicts.push({ id, keep: true, role: 'departed-from', frame: 'current', seq: 1, reason: 'Nazareth in Galilee' })
          } else if (chunk.includes('unit=MRK.1.9') && chunk.includes('place=jordan')) {
            verdicts.push({ id, keep: true, role: 'arrived-at', frame: 'current', seq: 2, reason: 'baptized in the Jordan' })
          } else if (chunk.includes('unit=MRK.7.24')) {
            verdicts.push({ id, keep: true, role: 'arrived-at', frame: 'current', seq: 1, reason: 'Jesus went to Tyre' })
          } else {
            verdicts.push({ id, keep: true, role: 'located-at', frame: 'current', seq: 1, reason: 'verified physical presence' })
          }
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          model: parsed.model,
          choices: [{ message: { content: JSON.stringify({ verdicts }) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
        }))
        return
      }

      // Pass 1 P10 prompt
      let r = []
      if (prompt.includes('MRK.1.9')) {
        r = [
          // Valid multi-leg travel for Jesus in MRK.1.9:
          { u: 'MRK.1.9', p: 'jesus', l: 'nazareth', role: 'departed-from', f: 'current', s: 1 },
          { u: 'MRK.1.9', p: 'jesus', l: 'galilee', role: 'departed-from', f: 'current', s: 1 },
          { u: 'MRK.1.9', p: 'jesus', l: 'jordan', role: 'arrived-at', f: 'current', s: 2 },
          // Valid origin-of epithet in MRK.1.24 (kept, bypasses Pass 2 verifier):
          { u: 'MRK.1.24', p: 'jesus', l: 'nazareth', role: 'origin-of', f: 'current', s: 1 },
          // Hallucinated place NOT attested by OpenBible at MRK.1.10 -> MUST be dropped deterministically!
          { u: 'MRK.1.10', p: 'jesus', l: 'jordan', role: 'located-at', f: 'current', s: 1 },
          // Hallucinated place NOT attested by OpenBible at MRK.1.24 -> MUST be dropped deterministically!
          { u: 'MRK.1.24', p: 'jesus', l: 'galilee', role: 'located-at', f: 'current', s: 2 },
          // Reject-bin entries -> MUST be dropped from compact output!
          { u: 'MRK.1.5', p: 'john-1', l: 'judea', role: 'mentioned-with', f: 'current', s: 1 },
          { u: 'MRK.1.5', p: 'john-1', l: 'jordan', role: 'located-at', f: 'current', s: 1 },
          { u: 'MRK.1.9', p: 'jesus', l: 'judea', role: 'arrived-at', f: 'future', s: 3 },
        ]
      } else if (prompt.includes('MRK.7.24')) {
        r = [
          { u: 'MRK.7.24', p: 'jesus', l: 'tyre', role: 'arrived-at', f: 'current', s: 1 },
        ]
      } else if (prompt.includes('ACT.9.22')) {
        if (failOnceOnAct) {
          failOnceOnAct = false
          // Return malformed non-JSON once to prove failed replies do NOT poison the cache!
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            model: parsed.model,
            choices: [{ message: { content: 'NOT_VALID_JSON' }, finish_reason: 'length' }],
            usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
          }))
          return
        }
        r = [
          { u: 'ACT.9.3', p: 'paul', l: 'damascus', role: 'arrived-at', f: 'current', s: 1 },
          { u: 'ACT.9.22', p: 'paul', l: 'damascus', role: 'located-at', f: 'current', s: 1 },
          // False-positive wrong-subject claim for Jesus at ACT.9.22 -> Pass 2 verifier demotes!
          { u: 'ACT.9.22', p: 'jesus', l: 'damascus', role: 'located-at', f: 'current', s: 1 },
        ]
      }

      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        model: parsed.model,
        choices: [{ message: { content: JSON.stringify({ r }) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 200, completion_tokens: 60, total_tokens: 260 },
      }))
    })
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}/v1`

  try {
    // --- Run 1: ACT fails schema parse once; MRK succeeds and checkpoints atomically ---
    const checkpointSnapshots = []
    const run1 = await extractBibleRelations({
      parsedBooks,
      selectedBooks: ['MRK', 'ACT'],
      scope: 'custom',
      editionId: 'ebible-engbsb',
      tipnrIndex,
      openBibleIndex,
      model: 'gemma-4-31b-it',
      url,
      verify: true,
      concurrency: 2,
      cacheDir,
      outPath,
      builtAt: '2026-12-26',
      onBookComplete: ({ book }) => {
        // Verify atomic checkpoint was already written to disk right after each book completed!
        assert.equal(existsSync(outPath), true)
        const disk = JSON.parse(readFileSync(outPath, 'utf8'))
        checkpointSnapshots.push({ book, booksCompleted: [...disk.booksCompleted], count: disk.relations.length })
      },
    })

    assert.equal(checkpointSnapshots.length, 2)
    assert.deepEqual(checkpointSnapshots[0].booksCompleted, ['MRK'])
    assert.ok(checkpointSnapshots[0].count >= 5, 'MRK checkpoint written before ACT finishes')
    assert.deepEqual(checkpointSnapshots[1].booksCompleted, ['MRK', 'ACT'])
    assert.equal(run1.totals.pass1Errors, 1, 'ACT malformed reply counted as Pass 1 error and NOT cached')

    // Every single HTTP request MUST set chat_template_kwargs.enable_thinking = false & temperature = 0 & max_tokens = 4096!
    assert.ok(receivedPayloads.length >= 4)
    for (const payload of receivedPayloads) {
      assert.equal(payload.model, 'gemma-4-31b-it')
      assert.equal(payload.temperature, 0)
      assert.equal(payload.max_tokens, 4096)
      assert.deepEqual(payload.chat_template_kwargs, { enable_thinking: false })
    }

    // --- Run 2: Resume on the same cacheDir -> MRK is 100% cache hit, ACT retries and succeeds! ---
    const callsBeforeRun2 = receivedPayloads.length
    const run2 = await extractBibleRelations({
      parsedBooks,
      selectedBooks: ['MRK', 'ACT'],
      scope: 'custom',
      editionId: 'ebible-engbsb',
      tipnrIndex,
      openBibleIndex,
      model: 'gemma-4-31b-it',
      url,
      verify: true,
      concurrency: 2,
      cacheDir,
      outPath,
      builtAt: '2026-12-26',
    })
    assert.equal(run2.totals.pass1Errors, 0)
    assert.equal(run2.totals.pass1CacheHits, 2, 'both MRK Pass 1 windows resumed from cache')
    assert.equal(run2.totals.pass1Calls, 1, 'only uncached ACT window hit the LLM')
    assert.equal(run2.totals.pass2CacheHits, 1, 'MRK Pass 2 verifier batch resumed from cache')
    assert.equal(run2.totals.pass2Calls, 1, 'only new ACT Pass 2 batch hit the LLM')
    assert.equal(run2.totals.pass2DemotedClaims, 1, 'Pass 2 verifier demoted wrong-subject Jesus@ACT.9.22')
    assert.equal(receivedPayloads.length - callsBeforeRun2, 2)

    // --- Run 3: Full cache resume -> ZERO HTTP calls! ---
    const callsBeforeRun3 = receivedPayloads.length
    const run3 = await extractBibleRelations({
      parsedBooks,
      selectedBooks: ['MRK', 'ACT'],
      scope: 'custom',
      editionId: 'ebible-engbsb',
      tipnrIndex,
      openBibleIndex,
      model: 'gemma-4-31b-it',
      url,
      verify: true,
      concurrency: 2,
      cacheDir,
      outPath,
      builtAt: '2026-12-26',
    })
    assert.equal(receivedPayloads.length, callsBeforeRun3, 'full cache hit makes ZERO HTTP requests')
    assert.deepEqual(run3.document, run2.document)

    // --- Validate canonical output schema & exact relations ---
    const doc = JSON.parse(readFileSync(outPath, 'utf8'))
    const validation = validateBibleRelationsPack(doc)
    assert.equal(validation.ok, true, `Validation errors: ${validation.errors.join('; ')}`)
    assert.equal(doc.format, BIBLE_RELATIONS_FORMAT)
    assert.equal(doc.strategy, STRATEGY_P10V)
    assert.equal(doc.editionId, 'ebible-engbsb')
    assert.deepEqual(doc.booksCompleted, ['MRK', 'ACT'])

    // Verify deterministic OpenBible post-filter dropped MRK.1.10 (jordan) and MRK.1.24 (galilee):
    assert.equal(doc.relations.some((rel) => rel.osis === 'bible:osis:MRK.1.10'), false)
    assert.equal(doc.relations.some((rel) => rel.osis === 'bible:osis:MRK.1.24' && rel.place === 'openbible:a9cf1e8'), false)

    // Verify Pass 2 demoted wrong-subject Jesus at ACT.9.22, while keeping Paul at ACT.9.3 & ACT.9.22:
    assert.equal(
      doc.relations.some((rel) => rel.osis === 'bible:osis:ACT.9.22' && rel.person === 'bible:tipnr:Jesus@Isa.7.14-Rev'),
      false,
      'Pass 2 verifier must demote wrong-subject Jesus at Acts 9:22',
    )
    assert.equal(
      doc.relations.some((rel) => rel.osis === 'bible:osis:ACT.9.22' && rel.person === 'bible:tipnr:Paul@Act.7.58-2Pe' && rel.place === 'openbible:a222222'),
      true,
    )

    // Verify multi-leg MRK.1.9 travel preserved with exact seq & confidence='high' after Pass 2 verification:
    const mrk19 = doc.relations.filter((rel) => rel.osis === 'bible:osis:MRK.1.9' && rel.person === 'bible:tipnr:Jesus@Isa.7.14-Rev')
    assert.equal(mrk19.length, 3)
    assert.equal(mrk19.find((r) => r.place === 'openbible:af5884f')?.role, 'departed-from')
    assert.equal(mrk19.find((r) => r.place === 'openbible:af5884f')?.seq, 1)
    assert.equal(mrk19.find((r) => r.place === 'openbible:ae686c9')?.role, 'arrived-at')
    assert.equal(mrk19.find((r) => r.place === 'openbible:ae686c9')?.seq, 2)
    assert.equal(mrk19.every((r) => r.confidence === 'high'), true)

    // Verify MRK.1.24 origin-of kept, and reject bins (mentioned-with / future) omitted:
    const mrk124 = doc.relations.find((rel) => rel.osis === 'bible:osis:MRK.1.24')
    assert.equal(mrk124?.role, 'origin-of')
    assert.equal(doc.relations.some((rel) => rel.role === 'mentioned-with' || rel.frame === 'future'), false)

    // Verify ZERO raw Bible prose text anywhere in serialized JSON:
    const serialized = JSON.stringify(doc)
    assert.equal(serialized.includes('baptized'), false)
    assert.equal(serialized.includes('camel hair'), false)
    assert.equal(serialized.includes('murderous threats'), false)
    for (const rel of doc.relations) {
      assert.deepEqual(Object.keys(rel).sort(), ['confidence', 'frame', 'osis', 'person', 'place', 'role', 'seq'])
    }

    // --- Run 4: --no-verify mode uses STRATEGY_P10 and makes 0 Pass 2 calls ---
    const outNoVerify = join(workDir, 'bible-relations-p10.json')
    const runNoVerify = await extractBibleRelations({
      parsedBooks,
      selectedBooks: ['ACT'],
      scope: 'custom',
      editionId: 'ebible-engbsb',
      tipnrIndex,
      openBibleIndex,
      model: 'gemma-4-31b-it',
      url,
      verify: false,
      cacheDir,
      outPath: outNoVerify,
      builtAt: '2026-12-26',
    })
    assert.equal(runNoVerify.document.strategy, STRATEGY_P10)
    assert.equal(runNoVerify.totals.pass2Calls, 0)
    assert.equal(validateBibleRelationsPack(runNoVerify.document).ok, true)
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
    rmSync(workDir, { recursive: true, force: true })
  }
})

test('buildP10vBibleVerifyPrompt provides 4-unit same-chapter surrounding context with >>> marker', () => {
  const { tipnrIndex, openBibleIndex, parsedBooks } = createSyntheticBibleFixture()
  const ch7 = buildChapterWindows(parsedBooks[0], parsedBooks[0].chapters[2], { tipnrIndex, openBibleIndex })
  const chapterUnitsByKey = new Map([[ch7.chapterKey, ch7.chapterUnits]])

  const prompt = buildP10vBibleVerifyPrompt({
    bookTitle: 'Mark',
    editionId: 'ebible-engbsb',
    language: 'eng',
    claimsBatch: [{
      osis: 'bible:osis:MRK.7.24',
      person: 'bible:tipnr:Jesus@Isa.7.14-Rev',
      place: 'openbible:a111111',
      role: 'arrived-at',
      frame: 'current',
      seq: 1,
      personSlug: 'jesus',
      placeSlug: 'tyre',
    }],
    chapterUnitsByKey,
    tipnrIndex,
    openBibleIndex,
  })
  assert.match(prompt, /Audit EVERY item against these 3 strict criteria:/u)
  assert.match(prompt, />>> \[MRK\.7\.24\]/u)
  assert.match(prompt, /\[MRK\.7\.21\]/u)
  assert.match(prompt, /\[MRK\.7\.22\]/u)
  assert.match(prompt, /\[MRK\.7\.23\]/u)
})

test('validateBibleRelationsPack rejects raw prose keys, reject-bin roles/frames, bad IDs, and count mismatches', () => {
  const valid = buildOutputDocument({
    model: 'gemma-4-31b-it',
    verify: true,
    editionId: 'ebible-engbsb',
    builtAt: '2026-12-26',
    scope: 'nt',
    booksCompleted: ['MRK'],
    relations: [
      {
        person: 'bible:tipnr:Jesus@Isa.7.14-Rev',
        place: 'openbible:af5884f',
        osis: 'bible:osis:MRK.1.9',
        role: 'departed-from',
        frame: 'current',
        seq: 1,
        confidence: 'high',
      },
      {
        person: 'bible:tipnr:Jesus@Isa.7.14-Rev',
        place: 'openbible:ae686c9',
        osis: 'bible:osis:MRK.1.9',
        role: 'arrived-at',
        frame: 'flashback',
        seq: 2,
        confidence: 'medium',
      },
    ],
  })
  assert.equal(validateBibleRelationsPack(valid).ok, true)
  assert.deepEqual(valid.counts, {
    relations: 2,
    physicalCurrent: 1,
    physicalFlashback: 1,
    people: 1,
    places: 2,
    verses: 1,
    books: 1,
  })

  const withProse = structuredClone(valid)
  withProse.relations[0].text = 'Jesus came from Nazareth'
  assert.equal(validateBibleRelationsPack(withProse).ok, false)

  const withMentioned = structuredClone(valid)
  withMentioned.relations[0].role = 'mentioned-with'
  assert.equal(validateBibleRelationsPack(withMentioned).ok, false)

  const withFuture = structuredClone(valid)
  withFuture.relations[0].frame = 'future'
  assert.equal(validateBibleRelationsPack(withFuture).ok, false)

  const withBadCount = structuredClone(valid)
  withBadCount.counts.relations = 99
  assert.equal(validateBibleRelationsPack(withBadCount).ok, false)
})

test('parseCliArgs handles all required flags and --dry-run executes zero LLM calls without writing --out', async () => {
  const parsed = parseCliArgs([
    '--scope', 'nt',
    '--books', 'MRK,MAT',
    '--edition', 'ebible-enggnv',
    '--url', 'http://127.0.0.1:9999/v1',
    '--model', 'gemma-4-31b-it',
    '--concurrency', '4',
    '--cache', '/tmp/c',
    '--out', '/tmp/out.json',
    '--packs', '/tmp/p',
    '--no-verify',
    '--dry-run',
  ])
  assert.equal(parsed.option('scope'), 'nt')
  assert.equal(parsed.option('books'), 'MRK,MAT')
  assert.equal(parsed.option('edition'), 'ebible-enggnv')
  assert.equal(parsed.option('url'), 'http://127.0.0.1:9999/v1')
  assert.equal(parsed.option('model'), 'gemma-4-31b-it')
  assert.equal(parsed.option('concurrency'), '4')
  assert.equal(parsed.option('cache'), '/tmp/c')
  assert.equal(parsed.option('out'), '/tmp/out.json')
  assert.equal(parsed.option('packs'), '/tmp/p')
  assert.equal(parsed.flag('no-verify'), true)
  assert.equal(parsed.flag('dry-run'), true)

  const { tipnrIndex, openBibleIndex, parsedBooks } = createSyntheticBibleFixture()
  const workDir = mkdtempSync(join(tmpdir(), 'bible-relations-dry-'))
  const outPath = join(workDir, 'should-not-exist.json')
  try {
    let llmCalls = 0
    const res = await extractBibleRelations({
      parsedBooks,
      selectedBooks: ['MRK', 'ACT'],
      scope: 'nt',
      editionId: 'ebible-engbsb',
      tipnrIndex,
      openBibleIndex,
      outPath,
      cacheDir: join(workDir, 'cache'),
      dryRun: true,
      callLlm: async () => {
        llmCalls += 1
        throw new Error('dry-run must never call LLM')
      },
    })
    assert.equal(llmCalls, 0)
    assert.equal(existsSync(outPath), false)
    assert.equal(res.totals.activeWindows, 3)
    assert.equal(res.totals.skippedWindows, 1)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
})

test('loadBibleEdition falls back cleanly to an installed English edition when default auto-fetch is unavailable', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'bible-edition-fallback-'))
  const emptyPacks = join(workDir, 'packs')
  const seedPacks = join(workDir, 'seed-packs')
  mkdirSync(emptyPacks, { recursive: true })
  mkdirSync(seedPacks, { recursive: true })

  try {
    // Verify explicit missing edition with autoFetch=false throws cleanly.
    await assert.rejects(
      () => loadBibleEdition('ebible-engbsb', {
        packsDir: emptyPacks,
        seedPacksDir: seedPacks,
        autoFetch: false,
        explicitEdition: true,
      }),
      /is not installed/u,
    )

    // Verify default edition falls back when a real installed English edition exists in seedPacksDir.
    const realSeed = join(homedir(), 'Library', 'Application Support', 'Minnex', 'Packs')
    if (existsSync(join(realSeed, 'ebible-enggnv'))) {
      const loaded = await loadBibleEdition('ebible-engbsb', {
        packsDir: emptyPacks,
        seedPacksDir: realSeed,
        autoFetch: false,
        explicitEdition: false,
      })
      assert.equal(loaded.editionId, 'ebible-enggnv')
      assert.ok(loaded.parsedBooks.length >= 66)
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
})

// ---- TIPNR Grounding & Reviewed Pack Regression Tests -------------------------------------------------------

function makeOsisRange(book, chapter, count, startVerse = 1) {
  return Array.from({ length: count }, (_, idx) => makeRef(`bible:osis:${book}.${chapter}.${startVerse + idx}`))
}

function makeRel(person, place, osis, role = 'arrived-at', frame = 'current', seq = 1, confidence = 'high') {
  return { person, place, osis: `bible:osis:${osis}`, role, frame, seq, confidence }
}

test('filterGroundedBibleRelations eliminates phantom collective fan-out and wrong homonyms while preserving genuine protagonist, local-window, and epistle journeys', () => {
  const JOHN_BAPTIST = 'bible:tipnr:John@Mat.3.1-Act'
  const JESUS = 'bible:tipnr:Jesus@Isa.7.14-Rev'
  const PAUL = 'bible:tipnr:Paul@Act.7.58-2Pe'
  const JOSEPH = 'bible:tipnr:Joseph@Mat.1.16-Jhn'
  const MARY = 'bible:tipnr:Mary@Mat.1.16-Act'
  const HEROD_PHILIP = 'bible:tipnr:Philip@Mat.14.3-Luk'
  const JAMES_BROTHER = 'bible:tipnr:James@Mat.13.55-Jud'
  const SIMON_BROTHER = 'bible:tipnr:Simon@Mat.13.55-Mrk'
  const PETER = 'bible:tipnr:Peter@Mat.4.18-2Pe'
  const ISAAC = 'bible:tipnr:Isaac@Gen.17.19-Jas'
  const JACOB = 'bible:tipnr:Israel@Gen.25.26-Rev'
  const BENJAMIN = 'bible:tipnr:Benjamin@Gen.35.18-Rev'
  const ASHER = 'bible:tipnr:Asher@Gen.30.13-Rev'
  const DAVID = 'bible:tipnr:David@Rut.4.17-Rev'

  // Plain parsed TIPNR nodes array (`{ id, kind, corpusRefs }`) matching real book proportions:
  const tipnrNodes = [
    {
      id: JESUS,
      kind: 'person',
      corpusRefs: [
        // Dominant protagonist in Mark (25+ refs across chapters 1, 5, 6, 11)
        makeRef('bible:osis:MRK.1.9'),
        makeRef('bible:osis:MRK.1.14'),
        makeRef('bible:osis:MRK.5.6'),
        makeRef('bible:osis:MRK.6.4'),
        makeRef('bible:osis:MRK.6.30'),
        makeRef('bible:osis:MRK.6.34'),
        makeRef('bible:osis:MRK.11.6'),
        ...makeOsisRange('MRK', 3, 20),
        // Dominant protagonist in Matthew (60+ refs including MAT.2.1, MAT.14.13)
        makeRef('bible:osis:MAT.2.1'),
        makeRef('bible:osis:MAT.2.4'),
        makeRef('bible:osis:MAT.14.13'),
        makeRef('bible:osis:MAT.14.31'),
        ...makeOsisRange('MAT', 8, 60),
      ],
    },
    {
      id: JOHN_BAPTIST,
      kind: 'person',
      corpusRefs: [
        // Genuine Mark 1 / Matt 3 / John 1 & 3 attestations
        makeRef('bible:osis:MRK.1.4'),
        makeRef('bible:osis:MRK.1.9'),
        makeRef('bible:osis:MAT.3.1'),
        makeRef('bible:osis:MAT.3.4'),
        makeRef('bible:osis:MAT.3.13'),
        makeRef('bible:osis:JHN.1.28'),
        makeRef('bible:osis:JHN.3.23'),
        // Distant Mark 6 / Mark 11 / Acts 13 / Matt 14 mentions (John beheaded in MRK.6.27 / MAT.14.10)
        makeRef('bible:osis:MRK.6.14'),
        makeRef('bible:osis:MRK.6.25'),
        makeRef('bible:osis:MRK.11.30'),
        makeRef('bible:osis:ACT.13.24'),
        makeRef('bible:osis:MAT.14.10'),
        // Give John the Baptist 23 refs in MAT (just like real TIPNR: 23 vs Jesus's 64 -> < 45%, NOT dominant protagonist!)
        ...makeOsisRange('MAT', 11, 20),
      ],
    },
    {
      id: HEROD_PHILIP,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:MRK.6.17')],
    },
    {
      id: JAMES_BROTHER,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:MRK.6.3')],
    },
    {
      id: SIMON_BROTHER,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:MRK.6.3')],
    },
    {
      id: PETER,
      kind: 'person',
      corpusRefs: [
        makeRef('bible:osis:MRK.1.16'),
        makeRef('bible:osis:MRK.5.37'),
        makeRef('bible:osis:MRK.11.21'),
        makeRef('bible:osis:MAT.14.29'),
      ],
    },
    {
      id: JOSEPH,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:MAT.2.13')],
    },
    {
      id: MARY,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:MAT.2.11')],
    },
    {
      id: PAUL,
      kind: 'person',
      corpusRefs: [
        // Dominant protagonist in Acts (30+ refs including ACT.13, ACT.14, ACT.20.13)
        makeRef('bible:osis:ACT.13.2'),
        makeRef('bible:osis:ACT.13.13'),
        makeRef('bible:osis:ACT.14.9'),
        makeRef('bible:osis:ACT.20.13'),
        ...makeOsisRange('ACT', 16, 30),
        // Epistle author attested at GAL.1.1
        makeRef('bible:osis:GAL.1.1'),
      ],
    },
    {
      id: JACOB,
      kind: 'person',
      corpusRefs: [
        makeRef('bible:osis:GEN.35.6'),
        ...makeOsisRange('GEN', 28, 80),
      ],
    },
    {
      id: ISAAC,
      kind: 'person',
      corpusRefs: [
        // 30 refs in GEN (~37% of Jacob's 81 -> < 45%), attested at GEN.21.12 (9 verses before GEN.21.21 Ishmael in Paran)
        makeRef('bible:osis:GEN.21.12'),
        makeRef('bible:osis:GEN.24.62'),
        makeRef('bible:osis:GEN.26.20'),
        ...makeOsisRange('GEN', 26, 27, 1),
      ],
    },
    {
      id: BENJAMIN,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:GEN.35.18')],
    },
    {
      id: ASHER,
      kind: 'person',
      corpusRefs: [makeRef('bible:osis:GEN.35.26')],
    },
    {
      id: DAVID,
      kind: 'person',
      corpusRefs: [
        // Dominant in PSA (25 refs), attested at end of PSA.41 but NOT in PSA.42 (independent psalm!)
        makeRef('bible:osis:PSA.41.13'),
        makeRef('bible:osis:PSA.122.1'),
        ...makeOsisRange('PSA', 18, 25),
      ],
    },
  ]

  const candidates = [
    // --- John the Baptist: genuine stops MUST STAY ---
    makeRel(JOHN_BAPTIST, 'openbible:jordan', 'MRK.1.5', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:jordan', 'MRK.1.9', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:judea', 'MAT.3.1', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:jordan', 'MAT.3.6', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:jordan', 'MAT.3.13', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:bethany2', 'JHN.1.28', 'located-at'),
    makeRel(JOHN_BAPTIST, 'openbible:aenon', 'JHN.3.23', 'located-at'),

    // --- Mark 6:45 (Bethsaida) collective fan-out: Jesus KEPT, John/Philip/James/Simon/Peter DROPPED ---
    makeRel(JESUS, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),
    makeRel(HEROD_PHILIP, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),
    makeRel(JAMES_BROTHER, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),
    makeRel(SIMON_BROTHER, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),
    makeRel(PETER, 'openbible:bethsaida', 'MRK.6.45', 'arrived-at'),

    // --- Mark 6:53 (Gennesaret) collective fan-out: Jesus KEPT, John/Philip/James DROPPED ---
    makeRel(JESUS, 'openbible:gennesaret', 'MRK.6.53', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:gennesaret', 'MRK.6.53', 'arrived-at'),
    makeRel(HEROD_PHILIP, 'openbible:gennesaret', 'MRK.6.53', 'arrived-at'),
    makeRel(JAMES_BROTHER, 'openbible:gennesaret', 'MRK.6.53', 'arrived-at'),

    // --- Matt 14:34 (Gennesaret): Jesus KEPT, John the Baptist (23 refs in MAT, <45% of Jesus) DROPPED ---
    makeRel(JESUS, 'openbible:gennesaret', 'MAT.14.34', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:gennesaret', 'MAT.14.34', 'arrived-at'),
    makeRel(PETER, 'openbible:gennesaret', 'MAT.14.34', 'arrived-at'),

    // --- Mark 1:21, 5:1, 11:11: Jesus KEPT; John the Baptist DROPPED on MRK.11.11 ---
    makeRel(JESUS, 'openbible:capernaum', 'MRK.1.21', 'arrived-at'),
    makeRel(PETER, 'openbible:capernaum', 'MRK.1.21', 'arrived-at'),
    makeRel(JAMES_BROTHER, 'openbible:capernaum', 'MRK.1.21', 'arrived-at'),
    makeRel(JESUS, 'openbible:gerasa', 'MRK.5.1', 'arrived-at'),
    makeRel(PETER, 'openbible:gerasa', 'MRK.5.1', 'arrived-at'),
    makeRel(JAMES_BROTHER, 'openbible:gerasa', 'MRK.5.1', 'arrived-at'),
    makeRel(JESUS, 'openbible:bethany1', 'MRK.11.11', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:bethany1', 'MRK.11.11', 'arrived-at'),
    makeRel(PETER, 'openbible:bethany1', 'MRK.11.11', 'arrived-at'),

    // --- Matt 2:14 (Egypt): Jesus (protagonist) & Joseph (v-1 MAT.2.13) KEPT; Mary (MAT.2.11, fanout=3) DROPPED ---
    makeRel(JESUS, 'openbible:egypt', 'MAT.2.14', 'arrived-at'),
    makeRel(JOSEPH, 'openbible:egypt', 'MAT.2.14', 'arrived-at'),
    makeRel(MARY, 'openbible:egypt', 'MAT.2.14', 'arrived-at'),

    // --- Acts 13:5, 13:13, 14:1, 20:14 & Gal 1:17: Paul KEPT; John the Baptist DROPPED on ACT.13.13 ---
    makeRel(PAUL, 'openbible:salamis', 'ACT.13.5', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:salamis', 'ACT.13.5', 'located-at'),
    makeRel(PETER, 'openbible:salamis', 'ACT.13.5', 'located-at'),
    makeRel(PAUL, 'openbible:perga', 'ACT.13.13', 'arrived-at'),
    makeRel(JOHN_BAPTIST, 'openbible:perga', 'ACT.13.13', 'arrived-at'),
    makeRel(PAUL, 'openbible:iconium', 'ACT.14.1', 'located-at'),
    makeRel(PAUL, 'openbible:assos', 'ACT.20.14', 'located-at'),
    makeRel(HEROD_PHILIP, 'openbible:assos', 'ACT.20.14', 'located-at'),
    makeRel(JAMES_BROTHER, 'openbible:assos', 'ACT.20.14', 'located-at'),
    makeRel(PAUL, 'openbible:arabia', 'GAL.1.17', 'arrived-at'),

    // --- Genesis 21:21 (Ishmael in Paran, NOT Isaac) vs Genesis 24:62 & 26:21 (Isaac) ---
    makeRel(ISAAC, 'openbible:paran', 'GEN.21.21', 'located-at'),
    makeRel(ISAAC, 'openbible:lahairoi', 'GEN.24.62', 'departed-from'),
    makeRel(ISAAC, 'openbible:sitnah', 'GEN.26.21', 'located-at'),

    // --- Genesis 35:6 (Luz/Bethel): Jacob exact KEPT; unborn Benjamin & Asher DROPPED ---
    makeRel(JACOB, 'openbible:bethel', 'GEN.35.6', 'arrived-at'),
    makeRel(BENJAMIN, 'openbible:bethel', 'GEN.35.6', 'arrived-at'),
    makeRel(ASHER, 'openbible:bethel', 'GEN.35.6', 'arrived-at'),
    makeRel(ISAAC, 'openbible:bethel', 'GEN.35.6', 'arrived-at'),

    // --- Psalm boundary isolation: PSA.41.13 MUST NOT carry David into PSA.42.6, while PSA.122.1 -> 122.2 stays ---
    makeRel(DAVID, 'openbible:jordan', 'PSA.42.6', 'located-at', 'flashback'),
    makeRel(DAVID, 'openbible:jerusalem', 'PSA.122.2', 'located-at'),
  ]

  const kept = filterGroundedBibleRelations(candidates, tipnrNodes)
  const has = (person, osis, place = null) => kept.some(
    (r) => r.person === person && r.osis === `bible:osis:${osis}` && (place === null || r.place === place),
  )

  // John the Baptist keeps every true stop and drops every false attribution:
  for (const osis of ['MRK.1.5', 'MRK.1.9', 'MAT.3.1', 'MAT.3.6', 'MAT.3.13', 'JHN.1.28', 'JHN.3.23']) {
    assert.equal(has(JOHN_BAPTIST, osis), true, `John the Baptist must keep ${osis}`)
  }
  for (const osis of ['MRK.6.45', 'MRK.6.53', 'MRK.11.11', 'MAT.14.34', 'ACT.13.5', 'ACT.13.13']) {
    assert.equal(has(JOHN_BAPTIST, osis), false, `John the Baptist must drop ${osis}`)
  }

  // Herod Philip and Jesus's brothers dropped on MRK.6.45 & MRK.6.53:
  assert.equal(has(HEROD_PHILIP, 'MRK.6.45'), false)
  assert.equal(has(JAMES_BROTHER, 'MRK.6.45'), false)
  assert.equal(has(SIMON_BROTHER, 'MRK.6.45'), false)
  assert.equal(has(HEROD_PHILIP, 'MRK.6.53'), false)
  assert.equal(has(JAMES_BROTHER, 'MRK.6.53'), false)

  // Jesus kept on all true Gospel stops (including MAT.2.14 with Joseph at v-1):
  for (const osis of ['MRK.1.21', 'MRK.5.1', 'MRK.6.45', 'MRK.6.53', 'MRK.11.11', 'MAT.2.14', 'MAT.14.34']) {
    assert.equal(has(JESUS, osis), true, `Jesus must keep ${osis}`)
  }
  assert.equal(has(JOSEPH, 'MAT.2.14'), true, 'Joseph at MAT.2.13 (v-1) must stay on MAT.2.14')

  // Paul kept on Acts narrative + Galatians 1:17 epistle author:
  for (const osis of ['ACT.13.5', 'ACT.13.13', 'ACT.14.1', 'ACT.20.14', 'GAL.1.17']) {
    assert.equal(has(PAUL, osis), true, `Paul must keep ${osis}`)
  }

  // Isaac dropped on GEN.21.21 (Ishmael in Paran), kept on GEN.24.62 & GEN.26.21:
  assert.equal(has(ISAAC, 'GEN.21.21'), false, 'Isaac must drop GEN.21.21 (Paran)')
  assert.equal(has(ISAAC, 'GEN.24.62'), true)
  assert.equal(has(ISAAC, 'GEN.26.21'), true)

  // Jacob kept on GEN.35.6; unborn Benjamin & Asher dropped:
  assert.equal(has(JACOB, 'GEN.35.6'), true)
  assert.equal(has(BENJAMIN, 'GEN.35.6'), false)
  assert.equal(has(ASHER, 'GEN.35.6'), false)

  // Psalm boundary isolation:
  assert.equal(has(DAVID, 'PSA.42.6'), false, 'Psalm 41 tail must not leak into independent Psalm 42')
  assert.equal(has(DAVID, 'PSA.122.2'), true, 'Same-psalm v-1 attestation must stay')

  // Group sub-record filtering when full parseTipnr() graph is supplied:
  const judahGraph = makeSyntheticTipnr({
    nodes: [{
      id: 'bible:tipnr:Judah@Gen.29.35-Rev',
      kind: 'person',
      label: 'Judah',
      corpusRefs: [makeRef('bible:osis:GEN.38.1'), makeRef('bible:osis:JER.41.3')],
    }],
    attestations: new Map([
      ['bible:tipnr:Judah@Gen.29.35-Rev', [
        { form: 'Judah', significance: 'Named', corpusRefs: [makeRef('bible:osis:GEN.38.1')] },
        { form: 'Jews', significance: 'Group', corpusRefs: [makeRef('bible:osis:JER.41.3')] },
      ]],
    ]),
  })
  const judahAudit = auditBibleRelationsGrounding(
    [
      makeRel('bible:tipnr:Judah@Gen.29.35-Rev', 'openbible:adullam', 'GEN.38.1', 'located-at'),
      makeRel('bible:tipnr:Judah@Gen.29.35-Rev', 'openbible:mizpah', 'JER.41.3', 'located-at'),
    ],
    judahGraph,
  )
  assert.equal(judahAudit.kept.length, 1)
  assert.equal(judahAudit.kept[0].osis, 'bible:osis:GEN.38.1')
  assert.equal(judahAudit.dropped.length, 1)
  assert.equal(judahAudit.dropped[0].relation.osis, 'bible:osis:JER.41.3')

  // CLI flag & pruneBibleRelationsDocument recompute counts and pass validation:
  assert.equal(parseCliArgs(['--prune-ungrounded', '--dry-run']).flag('prune-ungrounded'), true)
  const rawDoc = buildOutputDocument({
    model: 'gemma-4-31b-it',
    verify: true,
    editionId: 'ebible-engbsb',
    builtAt: '2026-12-26',
    scope: 'custom',
    booksCompleted: ['MRK', 'MAT', 'ACT', 'GAL', 'GEN'],
    relations: candidates,
  })
  const pruned = pruneBibleRelationsDocument(rawDoc, tipnrNodes)
  assert.equal(validateBibleRelationsPack(pruned.document).ok, true)
  assert.equal(pruned.beforeCounts.relations, candidates.length)
  assert.equal(pruned.afterCounts.relations, kept.length)
  assert.equal(pruned.document.counts.relations, kept.length)
})

test('reviewed-sources/bible-relations.json passes full format/counts validation and excludes known false attributions', () => {
  const packPath = join(fileURLToPath(new URL('..', import.meta.url)), 'reviewed-sources', 'bible-relations.json')
  const doc = JSON.parse(readFileSync(packPath, 'utf8'))

  const validation = validateBibleRelationsPack(doc)
  assert.equal(validation.ok, true, `Validation errors: ${validation.errors.slice(0, 5).join('; ')}`)
  assert.equal(doc.format, BIBLE_RELATIONS_FORMAT)
  assert.ok(doc.relations.length > 4000)

  const has = (person, osis) => doc.relations.some((r) => r.person === person && r.osis === `bible:osis:${osis}`)

  // John the Baptist: keeps true stops, ZERO bogus Bethsaida / Gennesaret / Bethany / Acts 13 stops!
  const JOHN_BAPTIST = 'bible:tipnr:John@Mat.3.1-Act'
  for (const osis of ['MRK.1.5', 'MRK.1.9', 'MAT.3.1', 'MAT.3.6', 'MAT.3.13', 'JHN.1.28', 'JHN.3.23']) {
    assert.equal(has(JOHN_BAPTIST, osis), true, `reviewed pack must keep John the Baptist at ${osis}`)
  }
  for (const osis of [
    'MRK.6.45', 'MRK.6.53', 'MRK.8.10', 'MRK.11.11', 'MRK.11.12', 'MRK.11.15',
    'MAT.14.34', 'MAT.20.29', 'MAT.24.3', 'MAT.26.30', 'MAT.26.36', 'MAT.28.16',
    'LUK.24.33', 'LUK.24.49', 'LUK.24.50', 'LUK.24.52', 'JHN.6.17', 'ACT.13.5', 'ACT.13.13',
  ]) {
    assert.equal(has(JOHN_BAPTIST, osis), false, `reviewed pack must drop bogus John the Baptist at ${osis}`)
  }

  // Herod Philip and Jesus's brothers dropped on MRK.6.45 (Bethsaida):
  for (const pid of [
    'bible:tipnr:Philip@Mat.14.3-Luk',
    'bible:tipnr:James@Mat.13.55-Jud',
    'bible:tipnr:Jude@Mat.13.55-Jud',
    'bible:tipnr:Simon@Mat.13.55-Mrk',
  ]) {
    assert.equal(has(pid, 'MRK.6.45'), false, `reviewed pack must drop ${pid} on MRK.6.45`)
  }

  // Isaac dropped on GEN.21.21 (Ishmael in Paran); unborn Benjamin & Asher dropped on GEN.35.6:
  assert.equal(has('bible:tipnr:Isaac@Gen.17.19-Jas', 'GEN.21.21'), false)
  assert.equal(has('bible:tipnr:Benjamin@Gen.35.18-Rev', 'GEN.35.6'), false)
  assert.equal(has('bible:tipnr:Asher@Gen.30.13-Rev', 'GEN.35.6'), false)
  assert.equal(has('bible:tipnr:Israel@Gen.25.26-Rev', 'GEN.35.6'), true)

  // Jesus & Paul key pronoun-resolved stops preserved:
  for (const osis of ['MRK.1.21', 'MRK.5.1', 'MRK.11.11', 'MAT.2.14', 'LUK.8.26', 'LUK.9.10', 'LUK.22.39']) {
    assert.equal(has('bible:tipnr:Jesus@Isa.7.14-Rev', osis), true, `reviewed pack must keep Jesus at ${osis}`)
  }
  for (const osis of ['ACT.13.5', 'ACT.14.1', 'ACT.20.14', 'GAL.1.17', 'GAL.1.18', 'GAL.1.21', '1CO.15.32', '2CO.1.8']) {
    assert.equal(has('bible:tipnr:Paul@Act.7.58-2Pe', osis), true, `reviewed pack must keep Paul at ${osis}`)
  }
})
