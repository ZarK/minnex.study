// Structured Bible JSON parser, structural scanner, and pinned public-domain Norwegian
// Bible resource definitions (scrollmapper/bible_databases JSON format, extracted from
// CrossWire SWORD Project Public Domain modules).
//
// Produces the exact same parsed-book shape as server/corpus/usfm.mjs's parseUsfmBook()
// so bible-adapter.mjs can read JSON-packaged public-domain Bibles alongside eBible.org
// USFM archives without duplicating any TOC, passage, search, or alignment logic.

const CANONICAL_66_BOOKS = [
  'GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI',
  '2KI', '1CH', '2CH', 'EZR', 'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG',
  'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS', 'JOL', 'AMO', 'OBA', 'JON', 'MIC',
  'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL', 'MAT', 'MRK', 'LUK', 'JHN', 'ACT',
  'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL', '1TH', '2TH', '1TI', '2TI',
  'TIT', 'PHM', 'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV',
]

// Scrollmapper Bible JSON uses canonical English book titles (matching CrossWire SWORD
// KJV book names) in books[].name regardless of translation language.
export const SCROLLMAPPER_BOOK_TO_OSIS = new Map([
  ['Genesis', 'GEN'],
  ['Exodus', 'EXO'],
  ['Leviticus', 'LEV'],
  ['Numbers', 'NUM'],
  ['Deuteronomy', 'DEU'],
  ['Joshua', 'JOS'],
  ['Judges', 'JDG'],
  ['Ruth', 'RUT'],
  ['I Samuel', '1SA'],
  ['1 Samuel', '1SA'],
  ['II Samuel', '2SA'],
  ['2 Samuel', '2SA'],
  ['I Kings', '1KI'],
  ['1 Kings', '1KI'],
  ['II Kings', '2KI'],
  ['2 Kings', '2KI'],
  ['I Chronicles', '1CH'],
  ['1 Chronicles', '1CH'],
  ['II Chronicles', '2CH'],
  ['2 Chronicles', '2CH'],
  ['Ezra', 'EZR'],
  ['Nehemiah', 'NEH'],
  ['Esther', 'EST'],
  ['Job', 'JOB'],
  ['Psalms', 'PSA'],
  ['Proverbs', 'PRO'],
  ['Ecclesiastes', 'ECC'],
  ['Song of Solomon', 'SNG'],
  ['Isaiah', 'ISA'],
  ['Jeremiah', 'JER'],
  ['Lamentations', 'LAM'],
  ['Ezekiel', 'EZK'],
  ['Daniel', 'DAN'],
  ['Hosea', 'HOS'],
  ['Joel', 'JOL'],
  ['Amos', 'AMO'],
  ['Obadiah', 'OBA'],
  ['Jonah', 'JON'],
  ['Micah', 'MIC'],
  ['Nahum', 'NAM'],
  ['Habakkuk', 'HAB'],
  ['Zephaniah', 'ZEP'],
  ['Haggai', 'HAG'],
  ['Zechariah', 'ZEC'],
  ['Malachi', 'MAL'],
  ['Matthew', 'MAT'],
  ['Mark', 'MRK'],
  ['Luke', 'LUK'],
  ['John', 'JHN'],
  ['Acts', 'ACT'],
  ['Romans', 'ROM'],
  ['I Corinthians', '1CO'],
  ['1 Corinthians', '1CO'],
  ['II Corinthians', '2CO'],
  ['2 Corinthians', '2CO'],
  ['Galatians', 'GAL'],
  ['Ephesians', 'EPH'],
  ['Philippians', 'PHP'],
  ['Colossians', 'COL'],
  ['I Thessalonians', '1TH'],
  ['1 Thessalonians', '1TH'],
  ['II Thessalonians', '2TH'],
  ['2 Thessalonians', '2TH'],
  ['I Timothy', '1TI'],
  ['1 Timothy', '1TI'],
  ['II Timothy', '2TI'],
  ['2 Timothy', '2TI'],
  ['Titus', 'TIT'],
  ['Philemon', 'PHM'],
  ['Hebrews', 'HEB'],
  ['James', 'JAS'],
  ['I Peter', '1PE'],
  ['1 Peter', '1PE'],
  ['II Peter', '2PE'],
  ['2 Peter', '2PE'],
  ['I John', '1JN'],
  ['1 John', '1JN'],
  ['II John', '2JN'],
  ['2 John', '2JN'],
  ['III John', '3JN'],
  ['3 John', '3JN'],
  ['Jude', 'JUD'],
  ['Revelation of John', 'REV'],
  ['Revelation', 'REV'],
])

// Localized Norwegian book titles (Bokmål and Nynorsk) so the table of contents and
// passage headers read natively in Norwegian rather than raw English keys.
export const LOCALIZED_BIBLE_BOOK_TITLES = {
  nob: new Map([
    ['GEN', '1. Mosebok'], ['EXO', '2. Mosebok'], ['LEV', '3. Mosebok'], ['NUM', '4. Mosebok'], ['DEU', '5. Mosebok'],
    ['JOS', 'Josva'], ['JDG', 'Dommerne'], ['RUT', 'Rut'], ['1SA', '1. Samuel'], ['2SA', '2. Samuel'],
    ['1KI', '1. Kongebok'], ['2KI', '2. Kongebok'], ['1CH', '1. Krønikebok'], ['2CH', '2. Krønikebok'],
    ['EZR', 'Esra'], ['NEH', 'Nehemja'], ['EST', 'Ester'], ['JOB', 'Job'], ['PSA', 'Salmene'],
    ['PRO', 'Ordspråkene'], ['ECC', 'Predikeren'], ['SNG', 'Høysangen'], ['ISA', 'Jesaja'], ['JER', 'Jeremia'],
    ['LAM', 'Klagesangene'], ['EZK', 'Esekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'], ['JOL', 'Joel'],
    ['AMO', 'Amos'], ['OBA', 'Obadja'], ['JON', 'Jona'], ['MIC', 'Mika'], ['NAM', 'Nahum'],
    ['HAB', 'Habakkuk'], ['ZEP', 'Sefanja'], ['HAG', 'Haggai'], ['ZEC', 'Sakarja'], ['MAL', 'Malaki'],
    ['MAT', 'Matteus'], ['MRK', 'Markus'], ['LUK', 'Lukas'], ['JHN', 'Johannes'], ['ACT', 'Apostlenes gjerninger'],
    ['ROM', 'Romerne'], ['1CO', '1. Korinter'], ['2CO', '2. Korinter'], ['GAL', 'Galaterne'], ['EPH', 'Efeserne'],
    ['PHP', 'Filipperne'], ['COL', 'Kolosserne'], ['1TH', '1. Tessaloniker'], ['2TH', '2. Tessaloniker'],
    ['1TI', '1. Timoteus'], ['2TI', '2. Timoteus'], ['TIT', 'Titus'], ['PHM', 'Filemon'], ['HEB', 'Hebreerne'],
    ['JAS', 'Jakob'], ['1PE', '1. Peter'], ['2PE', '2. Peter'], ['1JN', '1. Johannes'], ['2JN', '2. Johannes'],
    ['3JN', '3. Johannes'], ['JUD', 'Judas'], ['REV', 'Johannes’ åpenbaring'],
  ]),
  nno: new Map([
    ['GEN', '1. Mosebok'], ['EXO', '2. Mosebok'], ['LEV', '3. Mosebok'], ['NUM', '4. Mosebok'], ['DEU', '5. Mosebok'],
    ['JOS', 'Josva'], ['JDG', 'Domarane'], ['RUT', 'Rut'], ['1SA', '1. Samuel'], ['2SA', '2. Samuel'],
    ['1KI', '1. Kongebok'], ['2KI', '2. Kongebok'], ['1CH', '1. Krønikebok'], ['2CH', '2. Krønikebok'],
    ['EZR', 'Esra'], ['NEH', 'Nehemja'], ['EST', 'Ester'], ['JOB', 'Job'], ['PSA', 'Salmane'],
    ['PRO', 'Ordtøka'], ['ECC', 'Forkynnaren'], ['SNG', 'Høgsongen'], ['ISA', 'Jesaja'], ['JER', 'Jeremia'],
    ['LAM', 'Klagesongane'], ['EZK', 'Esekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'], ['JOL', 'Joel'],
    ['AMO', 'Amos'], ['OBA', 'Obadja'], ['JON', 'Jona'], ['MIC', 'Mika'], ['NAM', 'Nahum'],
    ['HAB', 'Habakkuk'], ['ZEP', 'Sefanja'], ['HAG', 'Haggai'], ['ZEC', 'Sakarja'], ['MAL', 'Malaki'],
    ['MAT', 'Matteus'], ['MRK', 'Markus'], ['LUK', 'Lukas'], ['JHN', 'Johannes'], ['ACT', 'Apostelgjerningane'],
    ['ROM', 'Romarane'], ['1CO', '1. Korintarane'], ['2CO', '2. Korintarane'], ['GAL', 'Galatarane'], ['EPH', 'Efesarane'],
    ['PHP', 'Filipparane'], ['COL', 'Kolossarane'], ['1TH', '1. Tessalonikarane'], ['2TH', '2. Tessalonikarane'],
    ['1TI', '1. Timoteus'], ['2TI', '2. Timoteus'], ['TIT', 'Titus'], ['PHM', 'Filemon'], ['HEB', 'Hebrearane'],
    ['JAS', 'Jakob'], ['1PE', '1. Peter'], ['2PE', '2. Peter'], ['1JN', '1. Johannes'], ['2JN', '2. Johannes'],
    ['3JN', '3. Johannes'], ['JUD', 'Judas'], ['REV', 'Openberringa'],
  ]),
}

function resolveBookCode(book) {
  if (typeof book?.osis === 'string' && book.osis.trim().length > 0) return book.osis.trim().toUpperCase()
  if (typeof book?.name !== 'string') return null
  return SCROLLMAPPER_BOOK_TO_OSIS.get(book.name.trim()) ?? null
}

function cleanVerseText(raw) {
  return String(raw ?? '')
    .replace(/\u00b6/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Parses a scrollmapper/bible_databases JSON file into the exact parsed-book array shape
 * consumed by server/corpus/bible-adapter.mjs (matching parseUsfmBook()).
 *
 * @param {Buffer|string} input
 * @param {{ language?: string }} [options]
 * @returns {Array<{ book: string, title: string, chapters: Array<{ chapter: number, verses: Array<{ verse: number, text: string, paragraphs: Array<{ style: string, text: string }>, footnotes: string[], crossReferences: string[] }> }> }>}
 */
export function parseBibleJson(input, options = {}) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? '')
  const payload = JSON.parse(text)
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.books)) {
    throw new Error('Bible JSON payload must contain a books array.')
  }
  const localizedTitles = options.language ? LOCALIZED_BIBLE_BOOK_TITLES[options.language] ?? null : null
  const books = []

  for (const rawBook of payload.books) {
    const code = resolveBookCode(rawBook)
    if (!code) throw new Error(`Unrecognized Bible JSON book name: ${String(rawBook?.name ?? '')}`)
    const chapters = []
    for (const rawChapter of Array.isArray(rawBook.chapters) ? rawBook.chapters : []) {
      const chapterNumber = Number(rawChapter?.chapter)
      if (!Number.isInteger(chapterNumber) || chapterNumber <= 0) {
        throw new Error(`Invalid chapter number in ${code}: ${String(rawChapter?.chapter)}`)
      }
      const verses = []
      for (const rawVerse of Array.isArray(rawChapter.verses) ? rawChapter.verses : []) {
        const verseNumber = Number(rawVerse?.verse)
        if (!Number.isInteger(verseNumber) || verseNumber <= 0) {
          throw new Error(`Invalid verse number in ${code} ${chapterNumber}: ${String(rawVerse?.verse)}`)
        }
        const cleaned = cleanVerseText(rawVerse?.text)
        verses.push({
          verse: verseNumber,
          text: cleaned,
          paragraphs: cleaned.length > 0 ? [{ style: 'p', text: cleaned }] : [],
          footnotes: [],
          crossReferences: [],
        })
      }
      chapters.push({ chapter: chapterNumber, verses })
    }
    books.push({
      book: code,
      title: localizedTitles?.get(code) ?? rawBook.name ?? code,
      chapters,
    })
  }

  return books
}

/**
 * Scans a Bible JSON document into structural counts mirroring scanUsfmStructure()
 * in server/validators.mjs so release pins and acquisition validation share one scan.
 *
 * @param {Buffer|string} input
 * @returns {{ translation: string|null, books: string[], chapters: number, verses: number, nonEmptyVerses: number, distinctAddresses: number, unknownBooks: string[] }}
 */
export function scanBibleJsonStructure(input) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? '')
  const payload = JSON.parse(text)
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.books)) {
    throw new Error('Bible JSON payload must contain a books array.')
  }

  const books = []
  const unknownBooks = []
  let chapters = 0
  let verses = 0
  let nonEmptyVerses = 0
  const addresses = new Set()

  for (const rawBook of payload.books) {
    const code = resolveBookCode(rawBook)
    if (!code) {
      unknownBooks.push(String(rawBook?.name ?? ''))
      continue
    }
    books.push(code)
    for (const rawChapter of Array.isArray(rawBook.chapters) ? rawBook.chapters : []) {
      const chapterNumber = Number(rawChapter?.chapter)
      if (!Number.isInteger(chapterNumber) || chapterNumber <= 0) continue
      chapters += 1
      for (const rawVerse of Array.isArray(rawChapter.verses) ? rawChapter.verses : []) {
        const verseNumber = Number(rawVerse?.verse)
        if (!Number.isInteger(verseNumber) || verseNumber <= 0) continue
        verses += 1
        addresses.add(`${code}.${chapterNumber}.${verseNumber}`)
        if (cleanVerseText(rawVerse?.text).length > 0) nonEmptyVerses += 1
      }
    }
  }

  return {
    translation: typeof payload.translation === 'string' ? payload.translation : null,
    books,
    chapters,
    verses,
    nonEmptyVerses,
    distinctAddresses: addresses.size,
    unknownBooks,
  }
}

export const SCROLLMAPPER_PINNED_COMMIT = '59b18c5af5845728c275d5b7178ad0d024172b1f'

// Verified, immutable commit-pinned public-domain Norwegian Bible catalog definitions
// (Det Norske Bibelselskap 1930 Bokmål and Studentmållagsbibelen 1921 Nynorsk), ready
// to join releaseResourceCatalog once bible-adapter.mjs enables validator.kind === 'bible-json'.
export const NORWEGIAN_PUBLIC_DOMAIN_BIBLE_RESOURCES = [
  {
    id: 'bible-nob-1930',
    kind: 'corpus',
    work: 'bible',
    language: 'nob',
    languageName: 'Norwegian (Bokmål)',
    title: 'Bibelen 1930 (Bokmål)',
    summary: 'The complete Bible in Norwegian Bokmål — Det Norske Bibelselskap 1930.',
    sourceName: 'CrossWire SWORD / Scrollmapper',
    sourceUrl: 'https://www.crosswire.org/sword/modules/ModInfo.jsp?modName=Norsk',
    reviewedVersion: SCROLLMAPPER_PINNED_COMMIT,
    publishedVersion: SCROLLMAPPER_PINNED_COMMIT,
    rights: 'Public domain (Det Norske Bibelselskap 1930; CrossWire Norsk 2.0 / Scrollmapper MIT packaging).',
    attribution: 'Det Norske Bibelselskap 1930, CrossWire SWORD Norsk 2.0 via Scrollmapper.',
    scope: '66 books, 1,189 chapters, 31,102 verses',
    estimatedDownloadBytes: 8_024_090,
    requiredDiskBytes: 16_100_000,
    dependentCapabilities: ['Bible reading', 'Bible comparison', 'Bible search'],
    validator: {
      kind: 'bible-json',
      expectedBooks: CANONICAL_66_BOOKS,
      expectedChapters: 1_189,
      expectedVerses: 31_102,
      expectedDistinctAddresses: 31_102,
      expectedNonEmptyVerses: 31_101,
    },
    assets: [
      {
        id: 'bible-json',
        name: 'Norsk.json',
        kind: 'download',
        url: `https://raw.githubusercontent.com/scrollmapper/bible_databases/${SCROLLMAPPER_PINNED_COMMIT}/formats/json/Norsk.json`,
        bytes: 8_024_090,
        sha256: '9c3ed3d9ec651937895f0d2a903932b5807071683402dde1c45f27ccf4e1fccb',
        immutableRevision: SCROLLMAPPER_PINNED_COMMIT,
      },
    ],
  },
  {
    id: 'bible-nno-1921',
    kind: 'corpus',
    work: 'bible',
    language: 'nno',
    languageName: 'Norwegian (Nynorsk)',
    title: 'Studentmållagsbibelen 1921 (Nynorsk)',
    summary: 'The complete Bible in Norwegian Nynorsk — Studentmållagsbibelen frå 1921.',
    sourceName: 'CrossWire SWORD / Scrollmapper',
    sourceUrl: 'https://www.crosswire.org/sword/modules/ModInfo.jsp?modName=NorSMB',
    reviewedVersion: SCROLLMAPPER_PINNED_COMMIT,
    publishedVersion: SCROLLMAPPER_PINNED_COMMIT,
    rights: 'Public domain (Studentmållaget i Oslo 1921; CrossWire NorSMB 1.0 / Scrollmapper MIT packaging).',
    attribution: 'Studentmållagsbibelen frå 1921, CrossWire SWORD NorSMB 1.0 via Scrollmapper.',
    scope: '66 books, 1,189 chapters, 31,102 verses',
    estimatedDownloadBytes: 8_039_272,
    requiredDiskBytes: 16_100_000,
    dependentCapabilities: ['Bible reading', 'Bible comparison', 'Bible search'],
    validator: {
      kind: 'bible-json',
      expectedBooks: CANONICAL_66_BOOKS,
      expectedChapters: 1_189,
      expectedVerses: 31_102,
      expectedDistinctAddresses: 31_102,
      expectedNonEmptyVerses: 31_060,
    },
    assets: [
      {
        id: 'bible-json',
        name: 'NorSMB.json',
        kind: 'download',
        url: `https://raw.githubusercontent.com/scrollmapper/bible_databases/${SCROLLMAPPER_PINNED_COMMIT}/formats/json/NorSMB.json`,
        bytes: 8_039_272,
        sha256: 'a0678c7b88790e9dec03195ff34068ead44d4483e767d8d50e96bce2cd08a737',
        immutableRevision: SCROLLMAPPER_PINNED_COMMIT,
      },
    ],
  },
]
