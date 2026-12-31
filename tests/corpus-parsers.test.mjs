import assert from 'node:assert/strict'
import test from 'node:test'

import { listZipEntries } from '../server/archive.mjs'
import { parseUsfmArchive, parseUsfmBook, scanUsfm } from '../server/corpus/usfm.mjs'
import {
  parseCtsCatalog,
  parsePerseusEdition,
  perseusBookCount,
  perseusCardCount,
  perseusLineCount,
  perseusLineMilestoneCount,
} from '../server/corpus/perseus.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): structured-output shape and text cleanup.
// ---------------------------------------------------------------------------

const syntheticUsfm = String.raw`\id GEN Test Bible
\ide UTF-8
\h Genesis
\toc1 The Book of Genesis
\mt1 Genesis
\c 1
\d ALEPH
\p
\v 1 \w In|strong="H8064"\w* the \w beginning|strong="H7225"\w*\f + \fr 1:1 \ft A footnote about the \+wh בְּרֵאשִׁית\+wh* word.\f* God \wj created|strong="H1254"\wj* \+w the|strong="H1254"\+w* \+w heavens|strong="H8064"\+w*.
\q1
\v 2 The earth was formless.
\q2 Darkness was over the deep.
\c 2
\p
\v 1 Second chapter, first verse.
`

test('scanUsfm mirrors the acquisition validator address-counting algorithm on a synthetic book', () => {
  const scan = scanUsfm(syntheticUsfm)
  assert.equal(scan.book, 'GEN')
  assert.equal(scan.chapters, 2)
  assert.equal(scan.verses, 3)
  assert.deepEqual([...scan.addresses].sort(), ['GEN.1.1', 'GEN.1.2', 'GEN.2.1'])
})

test('parseUsfmBook produces cleaned reading text, paragraph style hints, and footnotes', () => {
  const parsed = parseUsfmBook(syntheticUsfm)

  assert.equal(parsed.book, 'GEN')
  assert.equal(parsed.title, 'Genesis')
  assert.equal(parsed.chapters.length, 2)

  const [chapter1, chapter2] = parsed.chapters
  assert.equal(chapter1.chapter, 1)
  assert.equal(chapter1.verses.length, 2)

  const verse1 = chapter1.verses[0]
  assert.equal(verse1.verse, 1)
  // \w markup is unwrapped to the bare word, \+wh/\wj/\+w character styles are
  // unwrapped too, and the \f ... \f* footnote is dropped from the reading text.
  assert.equal(verse1.text, 'In the beginning God created the heavens.')
  assert.deepEqual(verse1.paragraphs, [{ style: 'p', text: 'In the beginning God created the heavens.' }])
  assert.deepEqual(verse1.footnotes, ['A footnote about the בְּרֵאשִׁית word.'])

  const verse2 = chapter1.verses[1]
  assert.equal(verse2.verse, 2)
  // Verse text accumulates across the \q1/\q2 physical lines, and each line keeps
  // its own paragraph style hint.
  assert.equal(verse2.text, 'The earth was formless. Darkness was over the deep.')
  assert.deepEqual(verse2.paragraphs, [
    { style: 'q1', text: 'The earth was formless.' },
    { style: 'q2', text: 'Darkness was over the deep.' },
  ])

  assert.equal(chapter2.chapter, 2)
  assert.equal(chapter2.verses[0].text, 'Second chapter, first verse.')
})

test('the space after an opening character marker is the marker\'s, so contractions stay whole', () => {
  // John 1:10 and 3:28 exactly as the World English Bible Updated USFM writes them (engwebu_usfm.zip).
  const usfm = String.raw`\id JHN World English Bible Updated
\c 1
\p
\v 10 \w He|strong="G2532"\w* \w was|strong="G1510"\w* \w in|strong="G1722"\w* \w the|strong="G1722"\w* \w world|strong="G2889"\w*, \w and|strong="G2532"\w* \w the|strong="G1722"\w* \w world|strong="G2889"\w* \w was|strong="G1510"\w* \w made|strong="G1096"\w* \w through|strong="G1223"\w* \w him|strong="G3588"\w*, \w and|strong="G2532"\w* \w the|strong="G1722"\w* \w world|strong="G2889"\w* didn’\w t|strong="G3588"\w* \w recognize|strong="G1097"\w* \w him|strong="G3588"\w*.
\c 3
\p
\v 28 \w You|strong="G5210"\w* \w yourselves|strong="G4771"\w* \w testify|strong="G3140"\w* \w that|strong="G3754"\w* \w I|strong="G1473"\w* \w said|strong="G3004"\w*, ‘\w I|strong="G1473"\w* \w am|strong="G1510"\w* \w not|strong="G3756"\w* \w the|strong="G3588"\w* \w Christ|strong="G5547"\w*,’ \w but|strong="G3588"\w*, ‘\w I|strong="G1473"\w* \w have|strong="G1473"\w* \w been|strong="G1510"\w* sent \w before|strong="G1715"\w* \w him|strong="G3588"\w*.’
`
  const [chapter1, chapter3] = parseUsfmBook(usfm).chapters
  assert.equal(chapter1.verses[0].text, 'He was in the world, and the world was made through him, and the world didn’t recognize him.')
  assert.equal(chapter3.verses[0].text, 'You yourselves testify that I said, ‘I am not the Christ,’ but, ‘I have been sent before him.’')
})

test('a note that splits a quoted span between two words leaves the words apart', () => {
  // Matthew 21:9 exactly as En Levende Bok's USFM writes it (noblb_usfm.zip): the footnote on
  // "Hosianna" sits between "deg" and "du" with no space of its own.
  const usfm = String.raw`\id MAT En Levende Bok
\c 21
\p
\v 9 Alt folket, både de som gikk foran Jesus, og de som fulgte etter, ropte:
\q1 \qt ”Vi hyller deg\qt*\f + \fr 21:9 \ft I grunnteksten: ”Hosianna”, et hebraisk ord for å hylle og som ordrett betyr ”frelse”.\f*\qt du som skal arve kong Davids trone!\qt*\f + \fr 21:9 \ft På gresk: Davids sønn. Det var en tittel som jødene ga Messias, den lovede kongen.\f*
`
  const [verse] = parseUsfmBook(usfm).chapters[0].verses
  assert.match(verse.text, /”Vi hyller deg du som skal arve kong Davids trone!$/)
  assert.equal(verse.footnotes.length, 2, 'both notes stay notes')
  assert.match(verse.footnotes[0], /^I grunnteksten: ”Hosianna”/)
})

test('parseUsfmBook strips literal pilcrow (¶) glyphs cleanly while preserving \\p paragraph structure', () => {
  // Isaiah 37:6 / KJV style: USFM prints literal pilcrow markers at paragraph-opening verses
  // alongside structural \p markers.
  const usfm = String.raw`\id ISA King James Version
\h Isaiah
\c 37
\p
\v 6 ¶ And Isaiah said unto them, Thus shall ye say unto your master, Thus saith the LORD, Be not afraid of the words that thou hast heard.
\p
\v 7 ¶Behold, I will send a blast upon him.
\p
\v 8 First sentence.¶Second sentence with ¶ inline marker.
`
  const [chapter] = parseUsfmBook(usfm).chapters
  assert.equal(chapter.verses[0].text, 'And Isaiah said unto them, Thus shall ye say unto your master, Thus saith the LORD, Be not afraid of the words that thou hast heard.')
  assert.deepEqual(chapter.verses[0].paragraphs, [{ style: 'p', text: chapter.verses[0].text }])
  assert.equal(chapter.verses[1].text, 'Behold, I will send a blast upon him.')
  assert.deepEqual(chapter.verses[1].paragraphs, [{ style: 'p', text: 'Behold, I will send a blast upon him.' }])
  assert.equal(chapter.verses[2].text, 'First sentence. Second sentence with inline marker.')
  assert.equal(chapter.verses.some((verse) => verse.text.includes('\u00b6')), false)
})

const crossRefUsfm = String.raw`\id JHN Test Bible
\h John
\c 1
\p
\v 1 In the beginning was the Word\x + \xo 1:1 \xt Genesis 1:1; John 8:58\x* and the Word was God.
\v 2 This verse has no cross-reference at all.
\v 3 Multiple\x + \xo 1:3 \xt See Isaiah 9:1\x* apparatus\x - \xo 1:3 \xt Psalms 33:6\x* spans in one verse.
`

test('parseUsfmBook extracts \\x cross-reference apparatus as raw display strings, stripping the caller marker and \\xo origin but keeping a multi-target \\xt payload intact', () => {
  const parsed = parseUsfmBook(crossRefUsfm)
  const [verse1, verse2, verse3] = parsed.chapters[0].verses

  // A multi-target payload ("Genesis 1:1; John 8:58") is kept as ONE raw display string --
  // splitting/resolving individual targets is bible-adapter.mjs's job, not this corpus-neutral
  // USFM layer's.
  assert.deepEqual(verse1.crossReferences, ['Genesis 1:1; John 8:58'])
  // The reading text itself never leaks any \x/\xo/\xt markup.
  assert.equal(verse1.text, 'In the beginning was the Word and the Word was God.')

  // A verse with no \x apparatus at all gets an empty array, not a missing field.
  assert.deepEqual(verse2.crossReferences, [])

  // Two separate \x ... \x* spans in the same verse (a "-" caller marker on the second) each
  // contribute their own entry, in document order.
  assert.deepEqual(verse3.crossReferences, ['See Isaiah 9:1', 'Psalms 33:6'])
  assert.equal(verse3.text, 'Multiple apparatus spans in one verse.')
})

const frtSource = String.raw`\id FRT Test Bible
\h Front Matter
`

test('parseUsfmArchive excludes front matter from the canon while keeping chapter/verse totals in sync with scanUsfm', () => {
  const archiveBytes = storedZip([
    ['00-FRT.usfm', frtSource],
    ['02-GEN.usfm', syntheticUsfm],
  ])
  const entries = listZipEntries(archiveBytes)
  const result = parseUsfmArchive(archiveBytes, entries)

  assert.deepEqual(result.books, ['GEN'])
  assert.equal(result.chapters, 2)
  assert.equal(result.verses, 3)
  assert.equal(result.addresses.size, 3)
  assert.ok(result.addresses.has('GEN.1.1'))
  assert.ok(result.addresses.has('GEN.2.1'))
})

const syntheticCts = `<?xml version="1.0" encoding="UTF-8"?>
<ti:work xmlns:ti="http://chs.harvard.edu/xmlns/cts" groupUrn="urn:cts:test:wk1" urn="urn:cts:test:wk1.wk2" xml:lang="grc">
  <ti:title xml:lang="eng">Test Work</ti:title>
  <ti:edition urn="urn:cts:test:wk1.wk2.ed1" workUrn="urn:cts:test:wk1.wk2" xml:lang="grc">
    <ti:label xml:lang="grc">Πρωτότυπο</ti:label>
    <ti:description xml:lang="eng">A test edition,
       spanning two lines.</ti:description>
  </ti:edition>
  <ti:translation urn="urn:cts:test:wk1.wk2.tr1" workUrn="urn:cts:test:wk1.wk2" xml:lang="eng">
    <ti:label xml:lang="eng">Test Work</ti:label>
    <ti:description xml:lang="eng">A test translation.</ti:description>
  </ti:translation>
</ti:work>
`

test('parseCtsCatalog extracts the work URN and every edition/translation with cleaned descriptions', () => {
  const catalog = parseCtsCatalog(syntheticCts)

  assert.equal(catalog.workUrn, 'urn:cts:test:wk1.wk2')
  assert.equal(catalog.editions.length, 2)

  const [edition, translation] = catalog.editions
  assert.deepEqual(edition, {
    urn: 'urn:cts:test:wk1.wk2.ed1',
    kind: 'edition',
    label: 'Πρωτότυπο',
    description: 'A test edition, spanning two lines.',
    language: 'grc',
  })
  assert.equal(translation.kind, 'translation')
  assert.equal(translation.urn, 'urn:cts:test:wk1.wk2.tr1')
  assert.equal(translation.language, 'eng')
})

const syntheticGreekEdition = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader></teiHeader>
  <text>
    <body>
      <div type="edition" n="urn:cts:test:wk1.wk2.ed1" xml:lang="grc">
        <div n="1" type="textpart" subtype="book">
          <milestone n="1" unit="card" ed="p"/>
          <l n="1">first line text</l>
          <l n="2">
            <milestone unit="para" ed="P"/>second line text
          </l>
        </div>
        <div n="2" type="textpart" subtype="book">
          <l n="1">book two, line one</l>
        </div>
      </div>
    </body>
  </text>
</TEI>
`

test('parsePerseusEdition parses a Greek-style edition into one line unit per <l>', () => {
  const edition = parsePerseusEdition(syntheticGreekEdition)

  assert.equal(edition.kind, 'edition')
  assert.equal(edition.editionUrn, 'urn:cts:test:wk1.wk2.ed1')
  assert.equal(perseusBookCount(edition), 2)
  assert.equal(perseusLineCount(edition), 3)

  const [book1, book2] = edition.books
  assert.equal(book1.book, '1')
  assert.deepEqual(book1.units[0], { unit: 'line', n: 1, startLine: 1, endLine: 1, text: 'first line text', anchors: [], entities: [] })
  // The nested <milestone unit="para"/> inside <l n="2"> is stripped from the text.
  assert.equal(book1.units[1].text, 'second line text')
  assert.equal(book2.book, '2')
  assert.equal(book2.units[0].text, 'book two, line one')
})

const syntheticTranslationEdition = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader></teiHeader>
  <text>
    <body>
      <div type="translation" n="urn:cts:test:wk1.wk2.tr1" xml:lang="eng">
        <div type="textpart" subtype="book" n="1">
          <div type="textpart" subtype="card" n="1">
            <p>
              <milestone ed="p" n="1" unit="line"/>Tell me of the man who traveled to <placeName key="tgn,1">Troy</placeName> and back,
              seeking his <term xml:lang="grc">nostos</term>.<note anchored="true" resp="Loeb">1</note>
              <milestone ed="p" n="5" unit="line"/>He suffered greatly.
            </p>
          </div>
          <div type="textpart" subtype="card" n="8">
            <p>The second card begins here.</p>
          </div>
        </div>
      </div>
    </body>
  </text>
</TEI>
`

test('words on either side of a line milestone stay apart even where the translation leaves out the space', () => {
  // The opening of Murray's Odyssey 1 exactly as tlg0012.tlg002.perseus-eng3.xml writes it.
  const murray = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>
<div type="translation" n="urn:cts:greekLit:tlg0012.tlg002.perseus-eng3" xml:lang="eng">
<div type="textpart" subtype="book" n="1">
<div type="textpart" subtype="card" n="1">
<p>
<milestone ed="p" n="1" unit="line"/>Tell me, O Muse, of the man of many devices, who wandered full many ways after he had sacked the sacred citadel of <placeName key="tgn,7002329">Troy</placeName>. Many were the men whose cities he saw and whose mind he learned, aye, and many the woes he suffered in his heart upon the sea,<milestone ed="p" n="5" unit="line"/>seeking to win his own life and the return of his comrades. Yet even so he saved not his comrades, though he desired it sore, for through their own blind folly they perished—fools, who devoured the kine of Helios Hyperion; but he took from them the day of their returning.<milestone ed="p" n="10" unit="line"/>Of these things, goddess, daughter of Zeus, beginning where thou wilt, tell thou even unto us.
</p>
</div>
</div>
</div>
</body></text></TEI>`
  const [card] = parsePerseusEdition(murray).books[0].units
  assert.match(card.text, /upon the sea, seeking to win/)
  assert.match(card.text, /day of their returning\. Of these things/)
  assert.match(card.text, /they perished—fools/, 'an em dash still joins its words')
  assert.doesNotMatch(card.text, /\S{2}<|sea,seeking|returning\.Of/)
  const [troy] = card.entities
  assert.equal(card.text.slice(troy.start, troy.end), 'Troy')
})

test('parsePerseusEdition parses a translation-style edition into card units with attribute-order-agnostic line milestones and entities', () => {
  const edition = parsePerseusEdition(syntheticTranslationEdition)

  assert.equal(edition.kind, 'translation')
  assert.equal(perseusBookCount(edition), 1)
  assert.equal(perseusCardCount(edition), 2)
  assert.equal(perseusLineMilestoneCount(edition), 2)

  const [card1, card2] = edition.books[0].units
  assert.equal(card1.unit, 'card')
  assert.equal(card1.startLine, 1)
  assert.equal(card1.endLine, 7)
  assert.deepEqual(card1.anchors, [{ line: 1 }, { line: 5 }])
  // <note>...</note> apparatus (including its "1" footnote-marker content) is
  // stripped entirely from the reading text.
  assert.equal(card1.text, 'Tell me of the man who traveled to Troy and back, seeking his nostos. He suffered greatly.')

  assert.equal(card1.entities.length, 2)
  const [place, term] = card1.entities
  assert.equal(place.key, 'tgn,1')
  assert.equal(place.label, 'Troy')
  assert.equal(card1.text.slice(place.start, place.end), 'Troy')
  assert.equal(term.key, 'grc')
  assert.equal(term.label, 'nostos')
  assert.equal(card1.text.slice(term.start, term.end), 'nostos')

  assert.equal(card2.startLine, 8)
  assert.equal(card2.text, 'The second card begins here.')
})

// ---------------------------------------------------------------------------
// Authentic-gated tests: exact counts and boundaries against the installed
// eBible USFM archives and Perseus CTS Odyssey editions.
// ---------------------------------------------------------------------------

test('the installed WEB USFM corpus parses to the exact validated address set', { skip: !authenticRoot }, async () => {
  const { archiveBytes, entries } = await readInstalledZip('web-updated', 'usfm')
  const result = parseUsfmArchive(archiveBytes, entries)

  assert.equal(result.books.length, 81)
  assert.equal(result.chapters, 1402)
  assert.equal(result.verses, 38058)
  assert.equal(result.addresses.size, 38058)
  assert.equal(result.books[0], 'GEN')
  assert.equal(result.books[result.books.length - 1], 'REV')
  assert.ok(result.addresses.has('GEN.1.1'))
  assert.ok(result.addresses.has('PSA.119.176'))
  assert.ok(result.addresses.has('REV.22.21'))
})

test('the installed ASV USFM corpus parses to the exact validated address set', { skip: !authenticRoot }, async () => {
  const { archiveBytes, entries } = await readInstalledZip('american-standard', 'usfm')
  const result = parseUsfmArchive(archiveBytes, entries)

  assert.equal(result.books.length, 66)
  assert.equal(result.chapters, 1189)
  assert.equal(result.verses, 31102)
  assert.equal(result.addresses.size, 31102)
  assert.ok(result.addresses.has('GEN.1.1'))
  assert.ok(result.addresses.has('PSA.119.176'))
  assert.ok(result.addresses.has('REV.22.21'))
})

test('the installed Perseus CTS catalog declares the reviewed work, edition, and translations', { skip: !authenticRoot }, async () => {
  const cts = await readInstalledText('odyssey-editions', 'cts')
  const catalog = parseCtsCatalog(cts)

  assert.equal(catalog.workUrn, 'urn:cts:greekLit:tlg0012.tlg002')
  const byUrn = Object.fromEntries(catalog.editions.map((edition) => [edition.urn, edition]))
  assert.equal(byUrn['urn:cts:greekLit:tlg0012.tlg002.perseus-grc2'].kind, 'edition')
  assert.equal(byUrn['urn:cts:greekLit:tlg0012.tlg002.perseus-eng3'].kind, 'translation')
  assert.equal(byUrn['urn:cts:greekLit:tlg0012.tlg002.perseus-eng4'].kind, 'translation')
})

test('the installed Greek Odyssey edition parses to 24 books and 12,107 CTS lines', { skip: !authenticRoot }, async () => {
  const xml = await readInstalledText('odyssey-editions', 'greek')
  const edition = parsePerseusEdition(xml)

  assert.equal(edition.kind, 'edition')
  assert.equal(perseusBookCount(edition), 24)
  assert.equal(perseusLineCount(edition), 12107)

  const firstBook = edition.books[0]
  assert.equal(firstBook.book, '1')
  assert.equal(firstBook.units[0].n, 1)
  assert.ok(firstBook.units[0].text.length > 0)

  const lastBook = edition.books[edition.books.length - 1]
  assert.equal(lastBook.book, '24')
  assert.equal(lastBook.units[lastBook.units.length - 1].n, 548)
})

test('the installed Murray Odyssey translation parses to 24 books, 288 cards, and 2,434 line milestones', { skip: !authenticRoot }, async () => {
  const xml = await readInstalledText('odyssey-editions', 'murray')
  const edition = parsePerseusEdition(xml)

  assert.equal(edition.kind, 'translation')
  assert.equal(perseusBookCount(edition), 24)
  assert.equal(perseusCardCount(edition), 288)
  assert.equal(perseusLineMilestoneCount(edition), 2434)
})

test('the installed Butler Odyssey translation parses to 24 books, 267 cards, and 1,048 line milestones', { skip: !authenticRoot }, async () => {
  const xml = await readInstalledText('odyssey-editions', 'butler')
  const edition = parsePerseusEdition(xml)

  assert.equal(edition.kind, 'translation')
  assert.equal(perseusBookCount(edition), 24)
  assert.equal(perseusCardCount(edition), 267)
  assert.equal(perseusLineMilestoneCount(edition), 1048)
})

let cachedStore = null
async function authenticStore() {
  if (!cachedStore) {
    cachedStore = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Authentic corpus-parser tests must not use the network.') },
    })
    await cachedStore.initialize()
  }
  return cachedStore
}

async function readInstalledZip(resourceId, assetId) {
  const store = await authenticStore()
  const { bytes } = await store.readInstalledAsset(resourceId, assetId)
  return { archiveBytes: bytes, entries: listZipEntries(bytes) }
}

async function readInstalledText(resourceId, assetId) {
  const store = await authenticStore()
  const { bytes } = await store.readInstalledAsset(resourceId, assetId)
  return bytes.toString('utf8')
}

function storedZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0

  for (const [name, value] of files) {
    const nameBytes = Buffer.from(name)
    const content = Buffer.from(value)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(content.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    localRecords.push(local, nameBytes, content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(content.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    centralRecords.push(central, nameBytes)
    localOffset += local.length + nameBytes.length + content.length
  }

  const centralBytes = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, centralBytes, end])
}
