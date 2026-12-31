import assert from 'node:assert/strict'
import test from 'node:test'

import { parseUsfmBook } from '../server/corpus/usfm.mjs'
import { parsePerseusEdition } from '../server/corpus/perseus.mjs'
import * as bibleAdapter from '../server/corpus/bible-adapter.mjs'
import * as odysseyAdapter from '../server/corpus/odyssey-adapter.mjs'
import { CorpusService, decorateBibleUnits, decorateOdysseyUnits, matchEntitySpans } from '../server/corpus/corpus-service.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): feed hand-built parsed models straight to
// the adapters, independent of installed/authentic data.
// ---------------------------------------------------------------------------

const syntheticGenesis = String.raw`\id GEN Test Bible
\h Genesis
\c 1
\p
\v 1 In the beginning.
\v 2 The earth was formless.
\c 2
\p
\v 1 Second chapter, first verse.
`

const syntheticJohn = String.raw`\id JHN Test Bible
\h John
\c 3
\p
\v 16 For God so loved the world.
\v 17 God did not send his Son to condemn the world.
`

const syntheticJohnOnly = [parseUsfmBook(syntheticJohn)]
const syntheticFullEdition = [parseUsfmBook(syntheticGenesis), parseUsfmBook(syntheticJohn)]

test('bible-adapter tableOfContents reports per-book chapter counts, first/last addresses, and actual chapter numbers', () => {
  const books = bibleAdapter.tableOfContents(syntheticFullEdition)

  assert.deepEqual(books, [
    {
      book: 'GEN',
      title: 'Genesis',
      units: 2,
      firstAddress: 'bible:osis:GEN.1.1',
      lastAddress: 'bible:osis:GEN.2.1',
      readingAddress: 'bible:osis:GEN.1',
      chapters: [
        { chapter: 1, address: 'bible:osis:GEN.1' },
        { chapter: 2, address: 'bible:osis:GEN.2' },
      ],
    },
    {
      book: 'JHN',
      title: 'John',
      units: 1,
      firstAddress: 'bible:osis:JHN.3.16',
      lastAddress: 'bible:osis:JHN.3.17',
      readingAddress: 'bible:osis:JHN.3',
      // The synthetic John starts at chapter 3: the quick-jump list must carry the real
      // chapter number, never an assumed 1..N sequence.
      chapters: [{ chapter: 3, address: 'bible:osis:JHN.3' }],
    },
  ])
})

test('bible-adapter expandScope widens verse scopes to whole chapters with the requested range as focus, and is identity for chapter scopes', () => {
  const verse = bibleAdapter.expandScope(bibleAdapter.parseAddress('bible:osis:JHN.3.16'))
  assert.deepEqual(verse.scope, { book: 'JHN', chapterStart: 3, verseStart: null, chapterEnd: 3, verseEnd: null })
  assert.deepEqual(verse.focus, { start: 'bible:osis:JHN.3.16', end: 'bible:osis:JHN.3.16' })

  const range = bibleAdapter.expandScope(bibleAdapter.parseAddress('bible:osis:GEN.1.2-GEN.2.1'))
  assert.deepEqual(range.scope, { book: 'GEN', chapterStart: 1, verseStart: null, chapterEnd: 2, verseEnd: null })
  assert.deepEqual(range.focus, { start: 'bible:osis:GEN.1.2', end: 'bible:osis:GEN.2.1' })

  const chapter = bibleAdapter.expandScope(bibleAdapter.parseAddress('bible:osis:GEN.1'))
  assert.deepEqual(chapter.scope, { book: 'GEN', chapterStart: 1, verseStart: null, chapterEnd: 1, verseEnd: null })
  assert.equal(chapter.focus, null)
})

test('bible-adapter toCanonicalAddress and describeScope support whole-chapter ranges round-trippably', () => {
  const scope = bibleAdapter.parseAddress('bible:osis:GEN.1', 'bible:osis:GEN.2')
  assert.equal(bibleAdapter.toCanonicalAddress(scope), 'bible:osis:GEN.1-GEN.2')
  assert.deepEqual(bibleAdapter.parseAddress('bible:osis:GEN.1-GEN.2'), scope)
  assert.equal(bibleAdapter.describeScope(scope, 'Genesis'), 'Genesis 1–2')
})

test('bible-adapter parseAddress rejects mixed-granularity ranges that have no canonical form', () => {
  // A verse start with a whole-chapter end (and the reverse) cannot round-trip through
  // toCanonicalAddress, so both are rejected rather than emitting an unparseable address.
  assert.equal(bibleAdapter.parseAddress('bible:osis:GEN.1.2', 'bible:osis:GEN.2'), null)
  assert.equal(bibleAdapter.parseAddress('bible:osis:GEN.1', 'bible:osis:GEN.2.1'), null)
  // Matching granularity keeps working on both levels.
  assert.ok(bibleAdapter.parseAddress('bible:osis:GEN.1', 'bible:osis:GEN.2'))
  assert.ok(bibleAdapter.parseAddress('bible:osis:GEN.1.2', 'bible:osis:GEN.2.1'))
})

test('bible-adapter navigationContext omits empty chapters instead of crashing on them', () => {
  const withEmptyChapter = [{
    book: 'GEN',
    title: 'Genesis',
    chapters: [
      { chapter: 1, verses: [{ verse: 1, text: 'One.', paragraphs: [], footnotes: [] }] },
      { chapter: 2, verses: [] },
      { chapter: 3, verses: [{ verse: 1, text: 'Three.', paragraphs: [], footnotes: [] }] },
    ],
  }]
  const context = bibleAdapter.navigationContext(withEmptyChapter, bibleAdapter.parseAddress('bible:osis:GEN.1-GEN.3'))
  assert.deepEqual(context.chapters.map((chapter) => chapter.chapter), [1, 3])
  // A scope covering only the empty chapter yields no context rather than a crash.
  assert.equal(bibleAdapter.navigationContext(withEmptyChapter, bibleAdapter.parseAddress('bible:osis:GEN.2')), null)
})

test('bible-adapter resolveQuery accepts whole-chapter ranges in canonical and natural forms', () => {
  const tocIndex = bibleAdapter.buildTocIndex(syntheticFullEdition)

  const expectation = {
    ok: true,
    address: 'bible:osis:GEN.1-GEN.2',
    displayAddress: 'Genesis 1–2',
    scope: 'range',
  }
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 1-2', tocIndex), expectation)
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 1–2', tocIndex), expectation)
  assert.deepEqual(bibleAdapter.resolveQuery('GEN.1-GEN.2', tocIndex), expectation)
  // Reversed or out-of-range chapter spans are rejected honestly.
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 2-1', tocIndex), { ok: false, reason: 'out-of-range' })
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 1-9', tocIndex), { ok: false, reason: 'out-of-range' })
})

test('bible-adapter navigationContext computes adjacency across book boundaries and within-book extension', () => {
  // Mid-canon boundary: Genesis's last chapter precedes John's first (synthetic canon).
  const genesisEnd = bibleAdapter.navigationContext(syntheticFullEdition, bibleAdapter.parseAddress('bible:osis:GEN.2'))
  assert.equal(genesisEnd.bookTitle, 'Genesis')
  assert.deepEqual(genesisEnd.previous, { address: 'bible:osis:GEN.1', label: 'Genesis 1' })
  assert.equal(genesisEnd.nextWithinBook, null)
  assert.deepEqual(genesisEnd.next, { address: 'bible:osis:JHN.3', label: 'John 3' })

  // Canon start: nothing precedes the first chapter of the first book.
  const canonStart = bibleAdapter.navigationContext(syntheticFullEdition, bibleAdapter.parseAddress('bible:osis:GEN.1'))
  assert.equal(canonStart.previous, null)
  assert.deepEqual(canonStart.nextWithinBook, { address: 'bible:osis:GEN.2', label: 'Genesis 2' })
  assert.deepEqual(canonStart.next, canonStart.nextWithinBook)

  // Canon end: nothing follows the last chapter of the last book, and the previous
  // chapter crosses back into the preceding book.
  const canonEnd = bibleAdapter.navigationContext(syntheticFullEdition, bibleAdapter.parseAddress('bible:osis:JHN.3'))
  assert.deepEqual(canonEnd.previous, { address: 'bible:osis:GEN.2', label: 'Genesis 2' })
  assert.equal(canonEnd.next, null)
  assert.equal(canonEnd.nextWithinBook, null)

  // A multi-chapter window reports every covered chapter with its first unit's address.
  const window = bibleAdapter.navigationContext(syntheticFullEdition, bibleAdapter.parseAddress('bible:osis:GEN.1-GEN.2'))
  assert.equal(window.chapterStart, 1)
  assert.equal(window.chapterEnd, 2)
  assert.deepEqual(window.chapters.map((chapter) => [chapter.address, chapter.firstUnitAddress]), [
    ['bible:osis:GEN.1', 'bible:osis:GEN.1.1'],
    ['bible:osis:GEN.2', 'bible:osis:GEN.2.1'],
  ])

  // An unknown book yields no context rather than a fabricated one.
  assert.equal(bibleAdapter.navigationContext(syntheticFullEdition, bibleAdapter.parseAddress('bible:osis:REV.1')), null)
})

test('bible-adapter passageUnits returns a whole chapter or a same-book range with the right display addresses', () => {
  const john = bibleAdapter.findBook(syntheticFullEdition, 'JHN')

  const wholeChapter = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.3'))
  assert.deepEqual(wholeChapter.map((unit) => [unit.address, unit.displayAddress]), [
    ['bible:osis:JHN.3.16', '16'],
    ['bible:osis:JHN.3.17', '17'],
  ])

  const singleVerse = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.3.16'))
  assert.equal(singleVerse.length, 1)
  assert.equal(singleVerse[0].text, 'For God so loved the world.')

  const genesis = bibleAdapter.findBook(syntheticFullEdition, 'GEN')
  const crossChapterRange = bibleAdapter.passageUnits(genesis, bibleAdapter.parseAddress('bible:osis:GEN.1.2', 'bible:osis:GEN.2.1'))
  assert.deepEqual(crossChapterRange.map((unit) => [unit.address, unit.displayAddress]), [
    ['bible:osis:GEN.1.2', '1:2'],
    ['bible:osis:GEN.2.1', '2:1'],
  ])
})

test('bible-adapter parseAddress round-trips through toCanonicalAddress for chapter, verse, and range forms', () => {
  const chapter = bibleAdapter.parseAddress('bible:osis:JHN.3')
  assert.equal(bibleAdapter.toCanonicalAddress(chapter), 'bible:osis:JHN.3')

  const verse = bibleAdapter.parseAddress('bible:osis:JHN.3.16')
  assert.equal(bibleAdapter.toCanonicalAddress(verse), 'bible:osis:JHN.3.16')

  const range = bibleAdapter.parseAddress('bible:osis:JHN.3.16-JHN.3.17')
  assert.equal(bibleAdapter.toCanonicalAddress(range), 'bible:osis:JHN.3.16-JHN.3.17')
  // The canonical form must itself be re-parseable (no double-prefixing).
  assert.deepEqual(bibleAdapter.parseAddress(bibleAdapter.toCanonicalAddress(range)), range)
})

test('bible-adapter resolveQuery parses natural, canonical, and range queries, and rejects unknown/out-of-range ones', () => {
  const tocIndex = bibleAdapter.buildTocIndex(syntheticFullEdition)

  assert.deepEqual(bibleAdapter.resolveQuery('John 3:16', tocIndex), {
    ok: true,
    address: 'bible:osis:JHN.3.16',
    displayAddress: 'John 3:16',
    scope: 'verse',
  })
  assert.deepEqual(bibleAdapter.resolveQuery('Jn 3:16-17', tocIndex), {
    ok: true,
    address: 'bible:osis:JHN.3.16-JHN.3.17',
    displayAddress: 'John 3:16-17',
    scope: 'range',
  })
  assert.deepEqual(bibleAdapter.resolveQuery('JHN.3.16', tocIndex), {
    ok: true,
    address: 'bible:osis:JHN.3.16',
    displayAddress: 'John 3:16',
    scope: 'verse',
  })
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 2', tocIndex), {
    ok: true,
    address: 'bible:osis:GEN.2',
    displayAddress: 'Genesis 2',
    scope: 'chapter',
  })

  // Chapter 5 does not exist in the synthetic two-chapter Genesis.
  assert.deepEqual(bibleAdapter.resolveQuery('Genesis 5', tocIndex), { ok: false, reason: 'out-of-range' })
  // Verse 99 does not exist in John 3 (only 16-17).
  assert.deepEqual(bibleAdapter.resolveQuery('John 3:99', tocIndex), { ok: false, reason: 'out-of-range' })
  // Unknown book name.
  assert.deepEqual(bibleAdapter.resolveQuery('Nonexistent 1:1', tocIndex), { ok: false, reason: 'unparseable' })
  assert.deepEqual(bibleAdapter.resolveQuery('   ', tocIndex), { ok: false, reason: 'unparseable' })
})

test('bible-adapter alignment aligns identical OSIS addresses one-to-one/high and flags a missing book unavailable', () => {
  const john = bibleAdapter.findBook(syntheticFullEdition, 'JHN')
  const baseUnits = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.3'))
  const targetAddressSets = new Map([['edition-b', bibleAdapter.buildAddressSet(syntheticJohnOnly)]])

  const aligned = bibleAdapter.alignment(baseUnits, targetAddressSets)
  assert.equal(aligned.length, 2)
  for (const entry of aligned) {
    assert.equal(entry.kind, 'one-to-one')
    assert.equal(entry.confidence, 'high')
    assert.deepEqual(entry.targetAddresses, [entry.baseAddress])
  }

  const genesis = bibleAdapter.findBook(syntheticFullEdition, 'GEN')
  const missingBookUnits = bibleAdapter.passageUnits(genesis, bibleAdapter.parseAddress('bible:osis:GEN.1.1'))
  const missing = bibleAdapter.alignment(missingBookUnits, targetAddressSets)
  assert.equal(missing.length, 1)
  assert.equal(missing[0].kind, 'unavailable')
  assert.deepEqual(missing[0].targetAddresses, [])
  assert.ok(missing[0].reason)
})

// -- Cross-references (issue #19) ---------------------------------------------

const syntheticCrossRefBook = String.raw`\id JHN Test Bible
\h John
\c 1
\p
\v 23 He said\x + \xo 1:23 \xt Isaiah 40:3\x* something.
\c 8
\p
\v 17 Testimony\x + \xo 8:17 \xt Deuteronomy 17:6; 19:15\x* is valid.
\v 18 Complex\x + \xo 8:18 \xt Exodus 20:13-15,17\x* refs.
\v 19 Range\x + \xo 8:19 \xt 2 Chronicles 36:4-5\x* verse.
\v 20 Prose\x + \xo 8:20 \xt See Isaiah 9:1; Matthew 4:13-16\x* note.
\v 21 None here.
`
const syntheticCrossRefEdition = [parseUsfmBook(syntheticCrossRefBook)]

test('bible-adapter passageUnits resolves a clean single-target cross-reference to its canonical address', () => {
  const john = bibleAdapter.findBook(syntheticCrossRefEdition, 'JHN')
  const [unit] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.1.23'))
  assert.deepEqual(unit.crossReferences, [{ display: 'Isaiah 40:3', address: 'bible:osis:ISA.40.3' }])
})

test('bible-adapter passageUnits resolves a bare "chapter:verse" continuation by inheriting the previous target\'s book', () => {
  const john = bibleAdapter.findBook(syntheticCrossRefEdition, 'JHN')
  const [unit] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.8.17'))
  assert.deepEqual(unit.crossReferences, [
    { display: 'Deuteronomy 17:6', address: 'bible:osis:DEU.17.6' },
    { display: '19:15', address: 'bible:osis:DEU.19.15' },
  ])
})

test('bible-adapter passageUnits resolves a "Book C:V-V" verse range to a canonical range address', () => {
  const john = bibleAdapter.findBook(syntheticCrossRefEdition, 'JHN')
  const [unit] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.8.19'))
  assert.deepEqual(unit.crossReferences, [{ display: '2 Chronicles 36:4-5', address: 'bible:osis:2CH.36.4-2CH.36.5' }])
})

test('bible-adapter passageUnits NEVER guesses: a comma-separated verse list and a prose-prefixed target both keep a null address, while a resolvable target in the same entry still resolves', () => {
  const john = bibleAdapter.findBook(syntheticCrossRefEdition, 'JHN')
  const [complex] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.8.18'))
  assert.deepEqual(complex.crossReferences, [{ display: 'Exodus 20:13-15,17', address: null }])

  const [prose] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.8.20'))
  assert.deepEqual(prose.crossReferences, [
    { display: 'See Isaiah 9:1', address: null },
    { display: 'Matthew 4:13-16', address: 'bible:osis:MAT.4.13-MAT.4.16' },
  ])
})

test('bible-adapter passageUnits omits crossReferences entirely for a verse that carries none', () => {
  const john = bibleAdapter.findBook(syntheticCrossRefEdition, 'JHN')
  const [unit] = bibleAdapter.passageUnits(john, bibleAdapter.parseAddress('bible:osis:JHN.8.21'))
  assert.equal('crossReferences' in unit, false)
})

// -- In-text entity spans (issue #19) ------------------------------------------

test('matchEntitySpans matches an exact, case-sensitive, word-boundary form and reports the TIPNR key as label text', () => {
  const spans = matchEntitySpans('In the beginning God created the heavens and the earth.', [
    { key: 'bible:tipnr:God@Gen.1.1', forms: ['God'] },
  ])
  assert.deepEqual(spans, [{ key: 'bible:tipnr:God@Gen.1.1', label: 'God', start: 17, end: 20 }])
})

test('matchEntitySpans never matches a form inside a longer word ("Ur" must not match inside "Urim")', () => {
  const spans = matchEntitySpans('Ur of the Chaldeans, not Urim or the city of Ur itself.', [
    { key: 'bible:tipnr:Ur@Gen.11.28', forms: ['Ur'] },
  ])
  // "Ur" at the very start and the standalone "Ur" near the end both match; the "Ur" inside "Urim"
  // does not.
  assert.equal(spans.length, 2)
  assert.deepEqual(spans.map((span) => [span.start, span.end]), [[0, 2], [45, 47]])
  for (const span of spans) assert.equal(span.label, 'Ur')
})

test('matchEntitySpans claims the longest form first so a longer form is not shadowed by a shorter one it contains', () => {
  const spans = matchEntitySpans('John the Baptist spoke, and John listened.', [
    { key: 'bible:tipnr:JohnBaptist', forms: ['John the Baptist'] },
    { key: 'bible:tipnr:JohnApostle', forms: ['John'] },
  ])
  assert.equal(spans.length, 2)
  assert.deepEqual(spans[0], { key: 'bible:tipnr:JohnBaptist', label: 'John the Baptist', start: 0, end: 16 })
  assert.deepEqual(spans[1], { key: 'bible:tipnr:JohnApostle', label: 'John', start: 28, end: 32 })
})

test('matchEntitySpans marks NONE for a form that names more than one distinct entity at this verse (ambiguity is not guessable)', () => {
  const spans = matchEntitySpans('Judah went up, and Judah was also a tribe.', [
    { key: 'bible:tipnr:JudahPerson', forms: ['Judah'] },
    { key: 'bible:tipnr:JudahTribe', forms: ['Judah'] },
  ])
  assert.deepEqual(spans, [])
})

test('matchEntitySpans is attested-verse-only: entities not passed in never produce a span even when their name literally occurs in the text', () => {
  // "entries" simulates graph-service's bibleEntityLookup(unit.address) result for a DIFFERENT
  // verse than the one whose text is being scanned -- an empty/irrelevant entries list must never
  // fabricate a match from surface text alone.
  const spans = matchEntitySpans('Moses spoke to Aaron.', [])
  assert.deepEqual(spans, [])
})

test('matchEntitySpans caps at the given number of spans, keeping the leftmost (reading-order) matches', () => {
  const text = 'Ann Ann Ann Ann Ann'
  const spans = matchEntitySpans(text, [{ key: 'k', forms: ['Ann'] }], { cap: 2 })
  assert.equal(spans.length, 2)
  assert.deepEqual(spans.map((span) => span.start), [0, 4])
})

test('decorateBibleUnits attaches entities with nodeId equal to the TIPNR key, and leaves units untouched when no lookup is wired', async () => {
  const units = [
    { address: 'bible:osis:GEN.1.1', displayAddress: '1', text: 'In the beginning God created the heavens.' },
    { address: 'bible:osis:GEN.1.2', displayAddress: '2', text: 'The earth was formless.' },
  ]
  const lookup = async (address) => (address === 'bible:osis:GEN.1.1' ? [{ key: 'bible:tipnr:God@Gen.1.1', forms: ['God'] }] : [])

  const decorated = await decorateBibleUnits(units, lookup)
  assert.deepEqual(decorated[0].entities, [{ key: 'bible:tipnr:God@Gen.1.1', label: 'God', start: 17, end: 20, nodeId: 'bible:tipnr:God@Gen.1.1' }])
  assert.deepEqual(decorated[1].entities, [])
  // The original unit objects are untouched (fresh objects were built, not mutated).
  assert.equal('entities' in units[0], false)

  const undecorated = await decorateBibleUnits(units, null)
  assert.equal(undecorated, units) // no lookup wired -> passed through as-is
})

test('decorateOdysseyUnits joins a span to its graph node id via the injected resolver, and leaves nodeId honestly absent on no match', async () => {
  const units = [
    {
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.1',
      displayAddress: '1',
      text: 'Troy fell.',
      entities: [
        { key: 'tgn,1', label: 'Troy', start: 0, end: 4 },
        { key: 'unmatched-key', label: 'Nowhere', start: 5, end: 9 },
      ],
    },
  ]
  const resolver = async (label) => (label === 'Troy' ? 'odyssey:place:troy' : undefined)

  const [decorated] = await decorateOdysseyUnits(units, resolver)
  assert.equal(decorated.entities[0].nodeId, 'odyssey:place:troy')
  assert.equal('nodeId' in decorated.entities[1], false) // honest absence, never a guess
  // The original span objects are untouched (fresh objects were built, not mutated).
  assert.equal('nodeId' in units[0].entities[0], false)

  const undecorated = await decorateOdysseyUnits(units, null)
  assert.equal(undecorated, units)
})

// -- Odyssey ------------------------------------------------------------------

const syntheticGreekXml = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text><body>
    <div type="edition" n="urn:cts:test:wk1.wk2.ed1" xml:lang="grc">
      <div n="1" type="textpart" subtype="book">
        <l n="1">line one</l>
        <l n="2">line two</l>
        <l n="3">line three</l>
        <l n="4">line four</l>
        <l n="5">line five</l>
      </div>
    </div>
  </body></text>
</TEI>
`

// Card 1 covers lines 1-3 with interior milestones at 1 and 3; card 2 (the last card)
// has no interior milestone at all, so its true end line cannot be inferred beyond its
// own start -- exactly the "card with no interior milestone -> card granularity only"
// case the alignment evidence rule must never overclaim past.
const syntheticTranslationXml = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text><body>
    <div type="translation" n="urn:cts:test:wk1.wk2.tr1" xml:lang="eng">
      <div type="textpart" subtype="book" n="1">
        <div type="textpart" subtype="card" n="1">
          <p><milestone unit="line" n="1" ed="p"/>Card one opening.<milestone unit="line" n="3" ed="p"/>Card one closing.</p>
        </div>
        <div type="textpart" subtype="card" n="4">
          <p>Card two, no interior milestones.</p>
        </div>
      </div>
    </div>
  </body></text>
</TEI>
`

const syntheticGreekEdition = parsePerseusEdition(syntheticGreekXml)
const syntheticTranslationEdition = parsePerseusEdition(syntheticTranslationXml)

test('odyssey-adapter tableOfContents and passageUnits use the edition-neutral workUrn pivot for both line and card units', () => {
  const books = odysseyAdapter.tableOfContents(syntheticGreekEdition)
  assert.deepEqual(books, [{
    book: '1',
    title: 'Book 1',
    units: 5,
    firstAddress: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1',
    lastAddress: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.5',
    readingAddress: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1',
  }])

  const lineUnits = odysseyAdapter.passageUnits(syntheticGreekEdition, odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2-1.4'))
  assert.deepEqual(lineUnits.map((unit) => [unit.address, unit.displayAddress]), [
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2', '2'],
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.3', '3'],
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4', '4'],
  ])

  const cardUnits = odysseyAdapter.passageUnits(syntheticTranslationEdition, odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1'))
  assert.deepEqual(cardUnits.map((unit) => [unit.address, unit.displayAddress]), [
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1', '1–3'],
    ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4', '4'],
  ])
})

const syntheticTwoBookGreekXml = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text><body>
    <div type="edition" n="urn:cts:test:wk1.wk2.ed1" xml:lang="grc">
      <div n="1" type="textpart" subtype="book">
        <l n="1">book one line one</l>
        <l n="2">book one line two</l>
      </div>
      <div n="2" type="textpart" subtype="book">
        <l n="1">book two line one</l>
      </div>
    </div>
  </body></text>
</TEI>
`
const syntheticTwoBookEdition = parsePerseusEdition(syntheticTwoBookGreekXml)

test('odyssey-adapter parseAddress rejects mixed-granularity ranges', () => {
  assert.equal(odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:2'), null)
  assert.equal(odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.5'), null)
  assert.ok(odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2', 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4'))
})

test('odyssey-adapter expandScope widens line scopes to the whole book with the requested lines as focus', () => {
  const line = odysseyAdapter.expandScope(odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2'))
  assert.deepEqual(line.scope, { book: '1' })
  assert.deepEqual(line.focus, {
    start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2',
    end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2',
  })

  const book = odysseyAdapter.expandScope(odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1'))
  assert.deepEqual(book.scope, { book: '1' })
  assert.equal(book.focus, null)
})

test('odyssey-adapter navigationContext reports adjacent books with honest edges and no within-book extension', () => {
  const first = odysseyAdapter.navigationContext(syntheticTwoBookEdition, odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1'))
  assert.equal(first.bookTitle, 'Book 1')
  assert.equal(first.previous, null)
  assert.deepEqual(first.next, { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:2', label: 'Book 2' })
  assert.equal(first.nextWithinBook, null)
  assert.deepEqual(first.chapters, [])

  const last = odysseyAdapter.navigationContext(syntheticTwoBookEdition, odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:2'))
  assert.deepEqual(last.previous, { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1', label: 'Book 1' })
  assert.equal(last.next, null)
})

test('odyssey-adapter parseAddress/toCanonicalAddress round-trip book, line, and range forms', () => {
  const book = odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9')
  assert.equal(odysseyAdapter.toCanonicalAddress(book), 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9')

  const range = odysseyAdapter.parseAddress('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141')
  assert.equal(odysseyAdapter.toCanonicalAddress(range), 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141')
  assert.deepEqual(odysseyAdapter.parseAddress(odysseyAdapter.toCanonicalAddress(range)), range)
})

test('odyssey-adapter resolveQuery parses bare book/line/range queries and raw CTS URNs, and rejects out-of-range books', () => {
  assert.deepEqual(odysseyAdapter.resolveQuery('9'), { ok: true, address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9', displayAddress: 'Book 9', scope: 'book' })
  assert.deepEqual(odysseyAdapter.resolveQuery('9.105'), { ok: true, address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105', displayAddress: 'Book 9, line 105', scope: 'line' })
  assert.deepEqual(odysseyAdapter.resolveQuery('9.105-141'), {
    ok: true,
    address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141',
    displayAddress: 'Book 9, lines 105–141',
    scope: 'range',
  })
  assert.deepEqual(
    odysseyAdapter.resolveQuery('urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:9.105'),
    odysseyAdapter.resolveQuery('9.105'),
  )
  assert.deepEqual(odysseyAdapter.resolveQuery('25'), { ok: false, reason: 'out-of-range' })
  assert.deepEqual(odysseyAdapter.resolveQuery('0'), { ok: false, reason: 'out-of-range' })
  assert.deepEqual(odysseyAdapter.resolveQuery('not a valid query'), { ok: false, reason: 'unparseable' })
})

test('odyssey-adapter alignment maps lines to cards with milestone-grounded confidence, never overclaiming past a milestone', () => {
  const targets = new Map([['translation', syntheticTranslationEdition]])

  // Line 1 sits exactly on an interior milestone in card 1: high confidence, card-level
  // granularity (many Homeric lines fold into one card), so 'many-to-one'.
  const atMilestone = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1', targets)
  assert.equal(atMilestone.length, 1)
  assert.equal(atMilestone[0].kind, 'many-to-one')
  assert.equal(atMilestone[0].confidence, 'high')
  assert.deepEqual(atMilestone[0].targetAddresses, ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1'])

  // Line 2 falls inside card 1's range but does not itself coincide with either of card
  // 1's milestones (1 and 3): the mapping must not overclaim beyond medium confidence.
  const betweenMilestones = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2', targets)
  assert.equal(betweenMilestones[0].confidence, 'medium')

  // Line 4 falls in card 2, which has no interior milestone at all: card granularity
  // only, medium confidence.
  const noMilestoneCard = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4', targets)
  assert.equal(noMilestoneCard[0].confidence, 'medium')
  assert.deepEqual(noMilestoneCard[0].targetAddresses, ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4'])

  // A range spanning both cards is one-to-many.
  const spanningRange = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1-1.5', targets)
  assert.equal(spanningRange[0].kind, 'one-to-many')
  assert.deepEqual(spanningRange[0].targetAddresses, [
    'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1',
    'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.4',
  ])

  // Greek-to-Greek identical lines are one-to-one, high confidence.
  const greekToGreek = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2', new Map([['greek', syntheticGreekEdition]]))
  assert.deepEqual(greekToGreek[0], {
    baseAddress: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2',
    targetEditionId: 'greek',
    targetAddresses: ['odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.2'],
    kind: 'one-to-one',
    confidence: 'high',
    evidence: 'Perseus CTS line milestones',
    alternatives: [],
  })

  // A book absent from the target edition is unavailable.
  const missingBook = odysseyAdapter.alignment('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:2.1', targets)
  assert.equal(missingBook[0].kind, 'unavailable')
  assert.ok(missingBook[0].reason)
})

// ---------------------------------------------------------------------------
// Authentic-gated tests: exercise CorpusService end-to-end against the real
// installed Bible and Odyssey resources.
// ---------------------------------------------------------------------------

const GREEK_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-grc2'
const MURRAY_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng3'
const BUTLER_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng4'

let cachedStore = null
let cachedService = null
async function authenticService() {
  if (!cachedService) {
    cachedStore = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Authentic corpus-service tests must not use the network.') },
    })
    await cachedStore.initialize()
    // Mirrors study-server.mjs's composition (issue #19): CorpusService never imports a graph
    // module directly, so a real GraphService's already-parsed TIPNR/Odyssey data is wired in as
    // constructor-injected lookups, exactly as production does.
    const graph = new GraphService(cachedStore)
    cachedService = new CorpusService(cachedStore, {
      bibleEntityLookup: (address) => graph.bibleEntityLookup(address),
      resolveOdysseyEntityId: (label, key) => graph.resolveOdysseyEntityId(label, key),
    })
  }
  return cachedService
}

test('listCorpora reports the installed Bible and Odyssey editions', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const corpora = await service.listCorpora()

  const bible = corpora.find((corpus) => corpus.id === 'bible')
  // The catalog carries the worldwide eBible editions alongside the two original English
  // resources; which are installed depends on the local library, so assert the editions
  // registry breadth and that the pinned baseline edition is present and installed.
  assert.ok(bible.editions.length >= 40, `bible editions ${bible.editions.length}`)
  const americanStandard = bible.editions.find((edition) => edition.id === 'american-standard')
  assert.equal(americanStandard?.installed, true)
  assert.equal(americanStandard?.language, 'eng')
  assert.ok(bible.editions.some((edition) => edition.language === 'spa'))

  const odyssey = corpora.find((corpus) => corpus.id === 'odyssey')
  assert.equal(odyssey.workUrn, 'urn:cts:greekLit:tlg0012.tlg002')
  assert.equal(odyssey.editions.length, 3)
  assert.equal(odyssey.editions.every((edition) => edition.installed), true)
  assert.deepEqual(odyssey.editions.map((edition) => edition.id).sort(), [BUTLER_EDITION, GREEK_EDITION, MURRAY_EDITION].sort())
})

test('tableOfContents for web-updated has the complete 81-book canon with correct chapter counts', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const toc = await service.tableOfContents('bible', 'web-updated')

  assert.equal(toc.editionId, 'web-updated')
  assert.equal(toc.scheme, 'osis')
  assert.equal(toc.books.length, 81)
  assert.equal(toc.books[0].book, 'GEN')
  assert.equal(toc.books[toc.books.length - 1].book, 'REV')

  const genesis = toc.books.find((book) => book.book === 'GEN')
  assert.equal(genesis.units, 50)
  assert.equal(genesis.firstAddress, 'bible:osis:GEN.1.1')
  assert.equal(genesis.lastAddress, 'bible:osis:GEN.50.26')

  const revelation = toc.books.find((book) => book.book === 'REV')
  assert.equal(revelation.lastAddress, 'bible:osis:REV.22.21')
})

test('passage for bible:osis:JHN.3 returns John 3 verses in both editions with stable addresses', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const passage = await service.passage('bible', ['web-updated', 'american-standard'], 'bible:osis:JHN.3')

  assert.equal(passage.corpusId, 'bible')
  assert.equal(passage.address, 'bible:osis:JHN.3')
  assert.equal(passage.editions.length, 2)

  for (const edition of passage.editions) {
    assert.equal(edition.units.length, 36)
    assert.equal(edition.units[0].address, 'bible:osis:JHN.3.1')
    assert.equal(edition.units[0].displayAddress, '1')
    assert.equal(edition.units[15].address, 'bible:osis:JHN.3.16')
    assert.ok(edition.units[15].text.length > 0)

    // issue #19: in-text entity spans, matched against real TIPNR attestations. John 3:16 itself
    // carries no TIPNR attestation in the installed data (verified against the real corpus), so the
    // pinned assertion is against John 3:1 ("Nicodemus... a ruler of the Jews"), which does.
    const johnThreeOne = edition.units.find((unit) => unit.address === 'bible:osis:JHN.3.1')
    assert.ok(johnThreeOne.entities.length > 0, 'John 3:1 carries at least one in-text entity span')
    const nicodemus = johnThreeOne.entities.find((entity) => entity.label === 'Nicodemus')
    assert.ok(nicodemus, 'Nicodemus is matched in John 3:1\'s text')
    assert.ok(nicodemus.key.startsWith('bible:tipnr:'))
    assert.equal(nicodemus.nodeId, nicodemus.key, 'a Bible span\'s nodeId is the TIPNR key itself')
    assert.equal(johnThreeOne.text.slice(nicodemus.start, nicodemus.end), 'Nicodemus')

    // John 3:16 itself carries no entities (attested-verse-only, never guessed from surface text).
    assert.deepEqual(edition.units[15].entities, [])
  }
})

test('passage cross-references resolve real USFM \\x targets against BOOK_NAME_TO_OSIS, including a bare "chapter:verse" continuation, and never guess at a comma-heavy target', { skip: !authenticRoot }, async () => {
  const service = await authenticService()

  // John 1:23 carries a single, cleanly resolvable target ("Isaiah 40:3") -- the same verse also
  // has an in-text entity match ("Isaiah" in "as Isaiah the prophet said"), so this one verse
  // exercises both issue #19 features against real installed data at once.
  const chapter1 = await service.passage('bible', ['web-updated'], 'bible:osis:JHN.1')
  const johnOneTwentyThree = chapter1.editions[0].units.find((unit) => unit.address === 'bible:osis:JHN.1.23')
  assert.deepEqual(johnOneTwentyThree.crossReferences, [{ display: 'Isaiah 40:3', address: 'bible:osis:ISA.40.3' }])
  assert.ok(johnOneTwentyThree.entities.some((entity) => entity.label === 'Isaiah'))

  // John 8:17 carries "Deuteronomy 17:6; 19:15" -- the real USFM continuation convention this
  // module was built to honour: the bare "19:15" segment inherits Deuteronomy from the first target.
  const chapter8 = await service.passage('bible', ['web-updated'], 'bible:osis:JHN.8')
  const johnEightSeventeen = chapter8.editions[0].units.find((unit) => unit.address === 'bible:osis:JHN.8.17')
  assert.deepEqual(johnEightSeventeen.crossReferences, [
    { display: 'Deuteronomy 17:6', address: 'bible:osis:DEU.17.6' },
    { display: '19:15', address: 'bible:osis:DEU.19.15' },
  ])

  // John 10:11 carries "Isaiah 40:11; Ezekiel 34:11-12,15,22" -- the first target resolves cleanly,
  // the second (comma-separated verse list) conservatively stays null rather than guessed at.
  const chapter10 = await service.passage('bible', ['web-updated'], 'bible:osis:JHN.10')
  const johnTenEleven = chapter10.editions[0].units.find((unit) => unit.address === 'bible:osis:JHN.10.11')
  assert.deepEqual(johnTenEleven.crossReferences, [
    { display: 'Isaiah 40:11', address: 'bible:osis:ISA.40.11' },
    { display: 'Ezekiel 34:11-12,15,22', address: null },
  ])
})

test('passage for Odyssey book 9 returns units across all three editions', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const passage = await service.passage('odyssey', [GREEK_EDITION, MURRAY_EDITION, BUTLER_EDITION], 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9')

  assert.equal(passage.editions.length, 3)
  const greek = passage.editions.find((edition) => edition.editionId === GREEK_EDITION)
  const murray = passage.editions.find((edition) => edition.editionId === MURRAY_EDITION)
  const butler = passage.editions.find((edition) => edition.editionId === BUTLER_EDITION)

  assert.equal(greek.units.length, 566)
  assert.equal(greek.units[0].address, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.1')
  assert.ok(murray.units.length > 0)
  assert.ok(butler.units.length > 0)
  assert.ok(murray.units.every((unit) => unit.address.startsWith('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.')))
})

test('passage expand=container widens a verse address to its whole chapter with focus and navigation context', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const passage = await service.passage('bible', ['web-updated'], 'bible:osis:JHN.3.16', undefined, 'container')

  assert.equal(passage.address, 'bible:osis:JHN.3')
  assert.equal(passage.displayAddress, 'John 3')
  assert.deepEqual(passage.focus, { start: 'bible:osis:JHN.3.16', end: 'bible:osis:JHN.3.16' })
  // Whole chapter, not the single requested verse.
  assert.equal(passage.editions[0].units.length, 36)

  assert.equal(passage.context.book, 'JHN')
  assert.equal(passage.context.bookTitle, 'John')
  assert.deepEqual(passage.context.previous, { address: 'bible:osis:JHN.2', label: 'John 2' })
  assert.deepEqual(passage.context.next, { address: 'bible:osis:JHN.4', label: 'John 4' })
  assert.deepEqual(passage.context.nextWithinBook, passage.context.next)
})

test('passage range requests span whole chapters with covered-chapter anchors and cross-book adjacency', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const windowed = await service.passage('bible', ['web-updated'], 'bible:osis:JHN.3', 'bible:osis:JHN.4', 'container')

  assert.equal(windowed.address, 'bible:osis:JHN.3-JHN.4')
  assert.equal(windowed.displayAddress, 'John 3–4')
  assert.equal(windowed.focus, undefined)
  assert.equal(windowed.context.chapterStart, 3)
  assert.equal(windowed.context.chapterEnd, 4)
  assert.deepEqual(windowed.context.chapters.map((chapter) => chapter.address), ['bible:osis:JHN.3', 'bible:osis:JHN.4'])
  assert.deepEqual(windowed.context.chapters.map((chapter) => chapter.firstUnitAddress), ['bible:osis:JHN.3.1', 'bible:osis:JHN.4.1'])
  // 36 verses of John 3 followed by 54 of John 4, with chapter:verse display addresses.
  assert.equal(windowed.editions[0].units.length, 90)
  assert.equal(windowed.editions[0].units[0].displayAddress, '3:1')

  // Genesis ends at chapter 50: the next chapter crosses into Exodus, while the
  // within-book extension honestly ends.
  const bookEnd = await service.passage('bible', ['web-updated'], 'bible:osis:GEN.50', undefined, 'container')
  assert.equal(bookEnd.context.nextWithinBook, null)
  assert.deepEqual(bookEnd.context.next, { address: 'bible:osis:EXO.1', label: 'Exodus 1' })
  assert.deepEqual(bookEnd.context.previous, { address: 'bible:osis:GEN.49', label: 'Genesis 49' })
})

test('passage expand=container widens an Odyssey line address to its whole book with adjacent-book context', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const passage = await service.passage('odyssey', [GREEK_EDITION, MURRAY_EDITION], 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105', undefined, 'container')

  assert.equal(passage.address, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9')
  assert.equal(passage.displayAddress, 'Book 9')
  assert.deepEqual(passage.focus, {
    start: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105',
    end: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105',
  })
  // The whole of Book 9, not one line.
  assert.ok(passage.editions[0].units.length > 500)
  assert.deepEqual(passage.context.previous, { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:8', label: 'Book 8' })
  assert.deepEqual(passage.context.next, { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:10', label: 'Book 10' })
  assert.equal(passage.context.nextWithinBook, null)

  // Per-edition focus: the Greek line edition resolves the pivot line exactly, and the
  // card-granular Murray translation resolves the card COVERING line 105 (its own unit
  // address, present in its rendered units), never the raw line pivot it does not have.
  const greekFocus = passage.editionFocus[GREEK_EDITION]
  assert.equal(greekFocus.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105')
  const murrayFocus = passage.editionFocus[MURRAY_EDITION]
  assert.ok(murrayFocus)
  const murrayUnits = passage.editions.find((entry) => entry.editionId === MURRAY_EDITION).units
  assert.ok(murrayUnits.some((unit) => unit.address === murrayFocus.start))
})

test('alignment maps JHN.3.16 one-to-one/high confidence between web-updated and american-standard', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const aligned = await service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:JHN.3.16')

  assert.equal(aligned.length, 1)
  assert.equal(aligned[0].kind, 'one-to-one')
  assert.equal(aligned[0].confidence, 'high')
  assert.deepEqual(aligned[0].targetAddresses, ['bible:osis:JHN.3.16'])
})

test('alignment marks a WEB-only deuterocanon address unavailable against american-standard', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const aligned = await service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:TOB.1.1')

  assert.equal(aligned.length, 1)
  assert.equal(aligned[0].kind, 'unavailable')
  assert.deepEqual(aligned[0].targetAddresses, [])
  assert.ok(aligned[0].reason)
})

test('alignment maps Odyssey Greek 9.105-9.141 to Murray/Butler cards with high confidence', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const aligned = await service.alignment(
    'odyssey',
    GREEK_EDITION,
    [MURRAY_EDITION, BUTLER_EDITION],
    'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141',
  )

  assert.equal(aligned.length, 2)
  for (const entry of aligned) {
    assert.notEqual(entry.kind, 'unavailable')
    assert.equal(entry.confidence, 'high')
    assert.ok(entry.targetAddresses.length >= 1)
    assert.equal(entry.evidence, 'Perseus CTS line milestones')
  }
  // Murray's cards are dense enough to yield more than one covering card for this
  // range; each individual case's exact card-vs-line granularity is covered by the
  // synthetic odyssey-adapter alignment test above.
  const murray = aligned.find((entry) => entry.targetEditionId === MURRAY_EDITION)
  assert.ok(['one-to-many', 'many-to-one'].includes(murray.kind))
})

test('alignment rejects a syntactically valid but out-of-range Bible base address (bad chapter or verse)', { skip: !authenticRoot }, async () => {
  const service = await authenticService()

  // John only has 21 chapters in either installed edition: JHN.99 parses grammatically
  // (a valid OSIS chapter address shape) but resolves to no real chapter.
  await assert.rejects(
    service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:JHN.99'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )

  // John 3 has 36 verses: JHN.3.999 parses grammatically but resolves to no real verse.
  await assert.rejects(
    service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:JHN.3.999'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )
})

test('alignment rejects a syntactically valid but out-of-range Odyssey base address (bad book or line)', { skip: !authenticRoot }, async () => {
  const service = await authenticService()

  // Book 99 parses grammatically (1-2 digits) but the Odyssey only has 24 books.
  await assert.rejects(
    service.alignment('odyssey', GREEK_EDITION, [MURRAY_EDITION], 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:99'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )

  // Book 9 has 566 lines: line 9999 parses grammatically (up to 4 digits) but resolves to
  // no real line.
  await assert.rejects(
    service.alignment('odyssey', GREEK_EDITION, [MURRAY_EDITION], 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.9999'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )
})

test('a second request for the same installed edition does not re-read the installed asset from disk', { skip: !authenticRoot }, async () => {
  const store = new ResourceStore(authenticRoot, {
    fetchImplementation: async () => { throw new Error('Authentic corpus-service tests must not use the network.') },
  })
  await store.initialize()
  let readCount = 0
  const originalReadInstalledAsset = store.readInstalledAsset.bind(store)
  store.readInstalledAsset = async (...args) => {
    readCount += 1
    return originalReadInstalledAsset(...args)
  }
  const service = new CorpusService(store)

  const first = await service.tableOfContents('bible', 'web-updated')
  assert.equal(readCount, 1, 'the first request should read the installed asset once')
  assert.equal(first.books.length, 81)

  const second = await service.tableOfContents('bible', 'web-updated')
  assert.equal(readCount, 1, 'a cache hit must not re-read the installed asset from disk')
  assert.deepEqual(second, first)

  // A different edition (different resourceId) is a genuine cache miss and must still read.
  await service.tableOfContents('bible', 'american-standard')
  assert.equal(readCount, 2)
})

test('bible alignment caches each target edition address set instead of rebuilding it every request', { skip: !authenticRoot }, async () => {
  const service = await authenticService()

  await service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:JHN.3.16')
  assert.ok(service.addressSetCache.size > 0, 'the first alignment call should populate the address-set cache')
  const cachedEntries = new Map(service.addressSetCache)

  await service.alignment('bible', 'web-updated', ['american-standard'], 'bible:osis:JHN.3.17')

  assert.equal(service.addressSetCache.size, cachedEntries.size, 'a second alignment call must not grow the address-set cache')
  for (const [key, addressSet] of cachedEntries) {
    assert.equal(service.addressSetCache.get(key), addressSet, `${key}'s address set should be the same cached object, not rebuilt`)
  }
})

test('resolve("John 3:16") resolves to the canonical bible address', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const resolved = await service.resolve('bible', 'John 3:16')
  assert.deepEqual(resolved, { ok: true, address: 'bible:osis:JHN.3.16', displayAddress: 'John 3:16', scope: 'verse' })
})

test('resolve("9.105") resolves to the canonical odyssey address', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  const resolved = await service.resolve('odyssey', '9.105')
  assert.deepEqual(resolved, {
    ok: true,
    address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105',
    displayAddress: 'Book 9, line 105',
    scope: 'line',
  })
})

test('resolve rejects unrecognized queries for both corpora', { skip: !authenticRoot }, async () => {
  const service = await authenticService()
  assert.equal((await service.resolve('bible', 'not a real reference at all')).ok, false)
  assert.equal((await service.resolve('odyssey', 'not a real reference at all')).ok, false)
})
