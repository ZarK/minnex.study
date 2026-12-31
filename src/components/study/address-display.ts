import type { Corpus } from '../../domain/corpus'

// Strips the documented `{corpus}:{scheme}:` opaque-address prefix (src/domain/corpus.ts)
// so UI code can show or copy a bare, human-legible address without ever parsing a
// corpus-specific inner grammar (each adapter's own address body format stays private to
// server/corpus/*).
export function stripAddressPrefix(address: string, corpus: Corpus): string {
  const prefix = `${corpus.id}:${corpus.scheme}:`
  return address.startsWith(prefix) ? address.slice(prefix.length) : address
}

// Bible books in canonical reading order (Old Testament, Apocrypha / Deuterocanon, New
// Testament), OSIS code → consumer book name. This is fixed public knowledge (matching the
// installed editions' tables of contents), kept here so panels fed edition-agnostic graph
// data ("Gen.17.5", "Tob.1.1") can show the same friendly form the reading workspace shows.
const OSIS_BOOKS: readonly (readonly [string, string])[] = [
  ['GEN', 'Genesis'], ['EXO', 'Exodus'], ['LEV', 'Leviticus'], ['NUM', 'Numbers'], ['DEU', 'Deuteronomy'],
  ['JOS', 'Joshua'], ['JDG', 'Judges'], ['RUT', 'Ruth'], ['1SA', '1 Samuel'], ['2SA', '2 Samuel'],
  ['1KI', '1 Kings'], ['2KI', '2 Kings'], ['1CH', '1 Chronicles'], ['2CH', '2 Chronicles'], ['EZR', 'Ezra'],
  ['NEH', 'Nehemiah'], ['EST', 'Esther'], ['JOB', 'Job'], ['PSA', 'Psalms'], ['PRO', 'Proverbs'],
  ['ECC', 'Ecclesiastes'], ['SNG', 'Song of Solomon'], ['ISA', 'Isaiah'], ['JER', 'Jeremiah'], ['LAM', 'Lamentations'],
  ['EZK', 'Ezekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'], ['JOL', 'Joel'], ['AMO', 'Amos'],
  ['OBA', 'Obadiah'], ['JON', 'Jonah'], ['MIC', 'Micah'], ['NAM', 'Nahum'], ['HAB', 'Habakkuk'],
  ['ZEP', 'Zephaniah'], ['HAG', 'Haggai'], ['ZEC', 'Zechariah'], ['MAL', 'Malachi'],
  ['TOB', 'Tobit'], ['JDT', 'Judith'], ['ESG', 'Esther (Greek)'], ['WIS', 'Wisdom of Solomon'],
  ['SIR', 'Sirach'], ['BAR', 'Baruch'], ['LJE', 'Letter of Jeremiah'], ['S3Y', 'Song of the Three'],
  ['SUS', 'Susanna'], ['BEL', 'Bel and the Dragon'], ['1MA', '1 Maccabees'], ['2MA', '2 Maccabees'],
  ['1ES', '1 Esdras'], ['MAN', 'Prayer of Manasseh'], ['PS2', 'Psalm 151'], ['3MA', '3 Maccabees'],
  ['2ES', '2 Esdras'], ['4MA', '4 Maccabees'], ['DAG', 'Daniel (Greek)'],
  ['MAT', 'Matthew'], ['MRK', 'Mark'], ['LUK', 'Luke'], ['JHN', 'John'], ['ACT', 'Acts'],
  ['ROM', 'Romans'], ['1CO', '1 Corinthians'], ['2CO', '2 Corinthians'], ['GAL', 'Galatians'], ['EPH', 'Ephesians'],
  ['PHP', 'Philippians'], ['COL', 'Colossians'], ['1TH', '1 Thessalonians'], ['2TH', '2 Thessalonians'], ['1TI', '1 Timothy'],
  ['2TI', '2 Timothy'], ['TIT', 'Titus'], ['PHM', 'Philemon'], ['HEB', 'Hebrews'], ['JAS', 'James'],
  ['1PE', '1 Peter'], ['2PE', '2 Peter'], ['1JN', '1 John'], ['2JN', '2 John'], ['3JN', '3 John'],
  ['JUD', 'Jude'], ['REV', 'Revelation'],
]

const OSIS_BY_CODE = new Map(OSIS_BOOKS.map(([code, name], index) => [code, { name, index }]))

const OSIS_ALIASES = new Map<string, string>([
  ['EXOD', 'EXO'], ['DEUT', 'DEU'], ['JOSH', 'JOS'], ['JUDG', 'JDG'],
  ['1SAM', '1SA'], ['2SAM', '2SA'], ['1KGS', '1KI'], ['2KGS', '2KI'],
  ['1CHR', '1CH'], ['2CHR', '2CH'], ['PS', 'PSA'], ['PROV', 'PRO'],
  ['SONG', 'SNG'], ['EZEK', 'EZK'], ['JOEL', 'JOL'], ['OBAD', 'OBA'],
  ['NAH', 'NAM'], ['ZEPH', 'ZEP'], ['ZECH', 'ZEC'],
  ['ADDESTH', 'ESG'], ['EPJER', 'LJE'], ['PRMAN', 'MAN'], ['PRAZ', 'S3Y'],
  ['1MACC', '1MA'], ['2MACC', '2MA'], ['3MACC', '3MA'], ['4MACC', '4MA'],
  ['1ESD', '1ES'], ['2ESD', '2ES'], ['ADDDAN', 'DAG'], ['PS151', 'PS2'],
  ['MATT', 'MAT'], ['MARK', 'MRK'], ['LUKE', 'LUK'], ['JOHN', 'JHN'], ['ACTS', 'ACT'],
  ['1COR', '1CO'], ['2COR', '2CO'], ['PHIL', 'PHP'], ['1THESS', '1TH'], ['2THESS', '2TH'],
  ['1TIM', '1TI'], ['2TIM', '2TI'], ['PHLM', 'PHM'], ['1PET', '1PE'], ['2PET', '2PE'],
  ['1JOHN', '1JN'], ['2JOHN', '2JN'], ['3JOHN', '3JN'],
])

function resolveOsisBook(token: string | undefined): { name: string; index: number } | undefined {
  if (!token) return undefined
  const upper = token.toUpperCase()
  return OSIS_BY_CODE.get(OSIS_ALIASES.get(upper) ?? upper)
}

// Parses the body of a Bible OSIS address ("GEN.17.5", any case) or an Odyssey CTS address
// tail ("9.105") into a numeric reading-order key. Returns null for anything else — callers
// must then keep the order/label they already have rather than fabricate one.
function readingOrderKey(address: string): readonly number[] | null {
  const body = address.includes(':') ? address.slice(address.lastIndexOf(':') + 1) : address
  const parts = body.split('.')
  if (parts.length === 0) return null
  const book = resolveOsisBook(parts[0])
  if (book) {
    const numbers = parts.slice(1).map((part) => Number.parseInt(part, 10))
    if (numbers.some((value) => !Number.isFinite(value))) return null
    return [book.index, ...numbers]
  }
  const numbers = parts.map((part) => Number.parseInt(part, 10))
  if (numbers.length === 0 || numbers.some((value) => !Number.isFinite(value))) return null
  return numbers
}

// Comparator over canonical addresses in reading order. Only meaningful within one corpus
// (which is how the entity-passages panel uses it); addresses that cannot be keyed sort
// stably after those that can, in their incoming order.
export function compareReadingOrder(left: string, right: string): number {
  const a = readingOrderKey(left)
  const b = readingOrderKey(right)
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const l = a[index] ?? 0
    const r = b[index] ?? 0
    if (l !== r) return l - r
  }
  return 0
}

export function isReadingOrderSortable(address: string): boolean {
  return readingOrderKey(address) !== null
}

// Turns a raw OSIS-style label ("Gen.17.5", "1Pe.3.6" — the graph service's edition-agnostic
// form) into the consumer form the reading workspace shows ("Genesis 17:5"). Labels that are
// already friendly (contain a space) or aren't recognizable OSIS pass through unchanged —
// Odyssey rows ("Book 9, line 105") already arrive friendly.
export function friendlyReferenceLabel(address: string, displayAddress: string): string {
  if (displayAddress.includes(' ')) return displayAddress
  const source = address.includes(':') ? address.slice(address.lastIndexOf(':') + 1) : displayAddress
  const parts = source.split('.')
  const book = resolveOsisBook(parts[0])
  if (!book) return displayAddress
  if (parts.length === 1) return book.name
  if (parts.length === 2) return `${book.name} ${parts[1]}`
  return `${book.name} ${parts[1]}:${parts.slice(2).join(':')}`
}

const EXPLICIT_OSIS_ADDRESS_RE = /^bible:osis:([1-3]?[A-Za-z]{2,6})(?:\.(\d+)(?:\.(\d+))?)?$/i
const BARE_OSIS_REF_RE = /^([1-3]?[A-Za-z]{2,6})\.(\d+)(?:\.(\d+))?$/

// Formats a bare canonical OSIS address ("bible:osis:MRK.1.9", "MRK.1.9", "bible:osis:John.3.16")
// into a reader-facing label ("Mark 1:9", "John 3:16") for back chips and early route titles,
// while leaving ordinary human titles ("Rivers of Eden", "Dan", "Map · 30 CE", "Mark 1:9")
// completely untouched.
export function formatOriginLabel(label: string): string {
  const trimmed = label.trim()
  if (!trimmed || trimmed.includes(' ')) return label
  if (EXPLICIT_OSIS_ADDRESS_RE.test(trimmed) || BARE_OSIS_REF_RE.test(trimmed)) {
    return friendlyReferenceLabel(trimmed, trimmed)
  }
  const rangeParts = trimmed.split(/\s*[–—-]\s*/)
  if (rangeParts.length === 2
    && (EXPLICIT_OSIS_ADDRESS_RE.test(rangeParts[0]) || BARE_OSIS_REF_RE.test(rangeParts[0]))
    && (EXPLICIT_OSIS_ADDRESS_RE.test(rangeParts[1]) || BARE_OSIS_REF_RE.test(rangeParts[1]))) {
    const start = friendlyReferenceLabel(rangeParts[0], rangeParts[0])
    const end = friendlyReferenceLabel(rangeParts[1], rangeParts[1])
    if (start === end) return start
    const split = (value: string) => /^(.+?)\s+(\d+):(\d+)$/.exec(value)
    const a = split(start)
    const b = split(end)
    if (a && b && a[1] === b[1]) {
      return a[2] === b[2] ? `${a[1]} ${a[2]}:${a[3]}–${b[3]}` : `${a[1]} ${a[2]}:${a[3]}–${b[2]}:${b[3]}`
    }
    return `${start}–${end}`
  }
  return label
}

// A trailing clause that names a unit inside the part before it, in lower case where every
// part's own name is capitalized: ", line 105", ", paragraphs 5–7", ", prose after 9",
// ", opening prose".
const UNIT_CLAUSE = /,\s*\p{Ll}[^,]*$/u

// The book heading a friendly reference label groups under, corpus-agnostic: the trailing
// chapter/verse numerals fall away ("1 Kings 4:6" → "1 Kings", "Odyssey 9.19–9.28" →
// "Odyssey"), a label that names its unit in a clause keeps the part before it ("Book 9,
// line 105" → "Book 9", "Chapter 1, paragraph 5" → "Chapter 1", "Gripisspo, opening prose"
// → "Gripisspo"), and a purely numeric book.line address states its book structurally
// ("9.105" → "Book 9"). Labels that fit none of these group under themselves rather than an
// invented heading.
export function referenceBookLabel(displayAddress: string): string {
  const withoutClause = displayAddress.replace(UNIT_CLAUSE, '').trim()
  if (withoutClause.length > 0 && withoutClause !== displayAddress) return withoutClause
  const withoutLine = displayAddress.replace(/\s+line\s+\d+.*$/i, '').trim()
  if (withoutLine.length > 0 && withoutLine !== displayAddress) return withoutLine
  const withoutNumerals = displayAddress.replace(/\s+[\d.:,–—-]+$/, '').trim()
  if (withoutNumerals.length > 0 && withoutNumerals !== displayAddress) return withoutNumerals
  const numericBook = /^(\d+)(?:[.:]|$)/.exec(displayAddress)
  if (numericBook) return `Book ${numericBook[1]}`
  return displayAddress
}
