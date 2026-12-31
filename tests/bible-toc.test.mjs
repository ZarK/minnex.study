// Multi-edition Bible table-of-contents merging and Apocrypha / Deuterocanon navigation
// (src/components/reading/bible-toc.ts, src/components/study/edition-defaults.ts,
// src/components/study/address-display.ts).

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  bibleCanonSection,
  bibleTocEditionOrder,
  fallbackEditionForBook,
  mergeBibleTablesOfContents,
  osisBookOfAddress,
} = await import('../src/components/reading/bible-toc.ts')
const { planBookTransition } = await import('../src/components/study/edition-defaults.ts')
const { compareReadingOrder, friendlyReferenceLabel, formatOriginLabel } = await import('../src/components/study/address-display.ts')

const OT_BOOKS = [
  ['GEN', 'Genesis'], ['EXO', 'Exodus'], ['LEV', 'Leviticus'], ['NUM', 'Numbers'], ['DEU', 'Deuteronomy'],
  ['JOS', 'Joshua'], ['JDG', 'Judges'], ['RUT', 'Ruth'], ['1SA', '1 Samuel'], ['2SA', '2 Samuel'],
  ['1KI', '1 Kings'], ['2KI', '2 Kings'], ['1CH', '1 Chronicles'], ['2CH', '2 Chronicles'], ['EZR', 'Ezra'],
  ['NEH', 'Nehemiah'], ['EST', 'Esther'], ['JOB', 'Job'], ['PSA', 'Psalms'], ['PRO', 'Proverbs'],
  ['ECC', 'Ecclesiastes'], ['SNG', 'Song of Solomon'], ['ISA', 'Isaiah'], ['JER', 'Jeremiah'], ['LAM', 'Lamentations'],
  ['EZK', 'Ezekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'], ['JOL', 'Joel'], ['AMO', 'Amos'],
  ['OBA', 'Obadiah'], ['JON', 'Jonah'], ['MIC', 'Micah'], ['NAM', 'Nahum'], ['HAB', 'Habakkuk'],
  ['ZEP', 'Zephaniah'], ['HAG', 'Haggai'], ['ZEC', 'Zechariah'], ['MAL', 'Malachi'],
]

const KJV_APOCRYPHA = [
  ['TOB', 'Tobit'],
  ['JDT', 'Judith'],
  ['ESG', 'Esther (Greek)'],
  ['WIS', 'Wisdom of Solomon'],
  ['SIR', 'Sirach'],
  ['BAR', 'Baruch'],
  ['S3Y', 'Song of the Three'],
  ['SUS', 'Susanna'],
  ['BEL', 'Bel and the Dragon'],
  ['1MA', '1 Maccabees'],
  ['2MA', '2 Maccabees'],
  ['1ES', '1 Esdras'],
  ['MAN', 'Prayer of Manasseh'],
  ['2ES', '2 Esdras'],
]

const NT_BOOKS_EN = [
  ['MAT', 'Matthew'], ['MRK', 'Mark'], ['LUK', 'Luke'], ['JHN', 'John'], ['ACT', 'Acts'],
  ['ROM', 'Romans'], ['1CO', '1 Corinthians'], ['2CO', '2 Corinthians'], ['GAL', 'Galatians'], ['EPH', 'Ephesians'],
  ['PHP', 'Philippians'], ['COL', 'Colossians'], ['1TH', '1 Thessalonians'], ['2TH', '2 Thessalonians'], ['1TI', '1 Timothy'],
  ['2TI', '2 Timothy'], ['TIT', 'Titus'], ['PHM', 'Philemon'], ['HEB', 'Hebrews'], ['JAS', 'James'],
  ['1PE', '1 Peter'], ['2PE', '2 Peter'], ['1JN', '1 John'], ['2JN', '2 John'], ['3JN', '3 John'],
  ['JUD', 'Jude'], ['REV', 'Revelation'],
]

const NT_BOOKS_NO = NT_BOOKS_EN.map(([code, title]) => {
  const overrides = {
    MAT: 'Matteus',
    MRK: 'Markus',
    LUK: 'Lukas',
    JHN: 'Johannes',
    ACT: 'Apostlenes gjerninger',
    REV: 'Johannes’ åpenbaring',
  }
  return [code, overrides[code] ?? title]
})

function makeToc(editionId, pairs) {
  const books = pairs.map(([book, title]) => ({
    book,
    title,
    units: 1,
    firstAddress: `bible:osis:${book}.1.1`,
    lastAddress: `bible:osis:${book}.1.10`,
    readingAddress: `bible:osis:${book}.1`,
    chapters: [{ chapter: 1, address: `bible:osis:${book}.1` }],
  }))
  return {
    editionId,
    workId: 'bible',
    scheme: 'osis',
    books,
    divisions: books.map((book) => ({ id: book.book, book: book.book, title: book.title, address: book.readingAddress })),
  }
}

const noblbToc = makeToc('ebible-noblb', NT_BOOKS_NO)
const genevaToc = makeToc('ebible-enggnv', [...OT_BOOKS, ...NT_BOOKS_EN])
const kjvApocToc = makeToc('ebible-eng-kjv', [...OT_BOOKS, ...KJV_APOCRYPHA, ...NT_BOOKS_EN])

test('merging NT-only Norwegian primary with KJV with Apocrypha yields all 80 books in canonical order with Norwegian NT titles', () => {
  const merged = mergeBibleTablesOfContents([noblbToc, kjvApocToc])
  assert.ok(merged)
  assert.equal(merged.toc.editionId, 'ebible-noblb')
  assert.equal(merged.toc.books.length, 80)

  const codes = merged.toc.books.map((book) => book.book)
  // Old Testament first (39), then all 14 KJV Apocrypha, then New Testament (27).
  assert.equal(codes[0], 'GEN')
  assert.equal(codes[38], 'MAL')
  assert.deepEqual(codes.slice(39, 53), KJV_APOCRYPHA.map(([code]) => code))
  assert.equal(codes[53], 'MAT')
  assert.equal(codes[79], 'REV')

  // Primary edition localized titles win where present.
  assert.equal(merged.toc.books.find((book) => book.book === 'MRK')?.title, 'Markus')
  assert.equal(merged.toc.books.find((book) => book.book === 'MAT')?.title, 'Matteus')
  // Apocrypha and OT books fall back to KJV.
  assert.equal(merged.toc.books.find((book) => book.book === 'TOB')?.title, 'Tobit')
  assert.equal(merged.toc.books.find((book) => book.book === 'TOB')?.readingAddress, 'bible:osis:TOB.1')
  assert.equal(merged.toc.books.find((book) => book.book === '1MA')?.title, '1 Maccabees')
  assert.equal(merged.toc.books.find((book) => book.book === 'GEN')?.title, 'Genesis')

  // Primary-book membership and per-book edition holders are tracked accurately.
  assert.equal(merged.primaryBooks.has('MRK'), true)
  assert.equal(merged.primaryBooks.has('TOB'), false)
  assert.equal(merged.primaryBooks.has('GEN'), false)
  assert.deepEqual(merged.editionsByBook.get('TOB'), ['ebible-eng-kjv'])
  assert.deepEqual(merged.editionsByBook.get('MRK'), ['ebible-noblb', 'ebible-eng-kjv'])

  // Grouped divisions present OT, Apocrypha / Deuterocanon, and NT cleanly.
  assert.deepEqual(merged.toc.divisions.map((division) => division.title), [
    'Old Testament',
    'Apocrypha / Deuterocanon',
    'New Testament',
  ])
  assert.equal(merged.toc.divisions[1].children?.length, 14)
})

test('merging Geneva 1599 (66 books) as Column 1 with KJV with Apocrypha (80 books) exposes all 14 KJV Apocrypha books', () => {
  const merged = mergeBibleTablesOfContents([genevaToc, kjvApocToc])
  assert.ok(merged)
  assert.equal(merged.toc.books.length, 80)
  for (const [code, title] of KJV_APOCRYPHA) {
    const entry = merged.toc.books.find((book) => book.book === code)
    assert.ok(entry, `missing Apocrypha book ${code}`)
    assert.equal(entry.title, title)
    assert.equal(merged.primaryBooks.has(code), false)
    assert.deepEqual(merged.editionsByBook.get(code), ['ebible-eng-kjv'])
    assert.equal(bibleCanonSection(code), 'apocrypha')
  }
  assert.equal(merged.primaryBooks.has('GEN'), true)
  assert.equal(merged.primaryBooks.has('MAT'), true)
})

test('bibleTocEditionOrder puts open columns first in column order, then remaining installed editions', () => {
  const ordered = bibleTocEditionOrder(
    ['ebible-noblb', 'ebible-enggnv'],
    ['web-updated', 'ebible-enggnv', 'ebible-noblb', 'ebible-eng-kjv'],
  )
  assert.deepEqual(ordered, ['ebible-noblb', 'ebible-enggnv', 'web-updated', 'ebible-eng-kjv'])
})

test('opening TOB.1 cleanly resolves a carrying edition when open columns lack Tobit, and transitions to KJV without unknown-address', () => {
  const merged = mergeBibleTablesOfContents([noblbToc, genevaToc, kjvApocToc])
  assert.equal(osisBookOfAddress('bible:osis:TOB.1'), 'TOB')
  assert.equal(osisBookOfAddress('bible:osis:1MA.2.15'), '1MA')

  // Case 1: Column 1 = noblb, Column 2 = eng-kjv (KJV is already open -> no pre-switch needed,
  // and book transition cleanly promotes KJV for Tobit while saving noblb+kjv for Matthew).
  assert.equal(
    fallbackEditionForBook({
      bookId: 'TOB',
      openEditionIds: ['ebible-noblb', 'ebible-eng-kjv'],
      editionsByBook: merged.editionsByBook,
    }),
    undefined,
  )
  const corpus = {
    id: 'bible',
    editions: [
      { id: 'ebible-enggnv', installed: true },
      { id: 'ebible-noblb', installed: true },
      { id: 'ebible-eng-kjv', installed: true },
    ],
  }
  const transition = planBookTransition({
    corpus,
    currentBookKey: 'bible:TOB',
    previousBookKey: 'bible:MAT',
    currentEditions: ['ebible-noblb', 'ebible-eng-kjv'],
    editionsByBook: {},
    bookEditions: merged.editionsByBook.get('TOB'),
  })
  assert.deepEqual(transition.record, { bookKey: 'bible:MAT', editions: ['ebible-noblb', 'ebible-eng-kjv'] })
  assert.deepEqual(transition.apply, ['ebible-eng-kjv'])

  // Case 2: Column 1 = noblb, Column 2 = enggnv (neither open edition has TOB, KJV is installed)
  // -> fallbackEditionForBook selects ebible-eng-kjv BEFORE fetchPassage runs!
  assert.equal(
    fallbackEditionForBook({
      bookId: 'TOB',
      openEditionIds: ['ebible-noblb', 'ebible-enggnv'],
      editionsByBook: merged.editionsByBook,
    }),
    'ebible-eng-kjv',
  )
  const transitionFromNonApoc = planBookTransition({
    corpus,
    currentBookKey: 'bible:TOB',
    previousBookKey: 'bible:MAT',
    currentEditions: ['ebible-noblb', 'ebible-enggnv'],
    editionsByBook: {},
    bookEditions: merged.editionsByBook.get('TOB'),
  })
  assert.deepEqual(transitionFromNonApoc.record, { bookKey: 'bible:MAT', editions: ['ebible-noblb', 'ebible-enggnv'] })
  assert.deepEqual(transitionFromNonApoc.apply, ['ebible-eng-kjv'])
})

test('Apocrypha OSIS addresses format and sort cleanly between Malachi and Matthew', () => {
  assert.equal(friendlyReferenceLabel('bible:osis:TOB.1', 'TOB.1'), 'Tobit 1')
  assert.equal(friendlyReferenceLabel('bible:osis:TOB.1.3', 'TOB.1.3'), 'Tobit 1:3')
  assert.equal(friendlyReferenceLabel('bible:osis:1MA.2.1', '1MA.2.1'), '1 Maccabees 2:1')
  assert.equal(friendlyReferenceLabel('bible:osis:WIS.3.1', 'WIS.3.1'), 'Wisdom of Solomon 3:1')
  assert.equal(formatOriginLabel('bible:osis:SIR.1.1'), 'Sirach 1:1')
  assert.ok(compareReadingOrder('bible:osis:MAL.4.6', 'bible:osis:TOB.1.1') < 0)
  assert.ok(compareReadingOrder('bible:osis:TOB.1.1', 'bible:osis:MAT.1.1') < 0)
})
