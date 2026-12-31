// Corpus-neutral domain contracts shared across every projection (reading, study lists,
// atlas, timeline, graph). Corpus-specific grammar and labels come from server adapters and
// installed data, never from these types (spec 5.2, 8.2).

export type AddressSchemeId = 'osis' | 'cts' | 'stanza' | 'section' | 'prose'

// Opaque canonical identifier prefixed by `{corpus}:{scheme}:` (spec 8.2). Treated as an
// opaque string by shared code; only adapters parse its grammar. The one exception is
// workIdOfAddress below: an address of a corpus of several Works names its Work.
export type Address = string

// The Work an address belongs to. A corpus of several Works writes `{corpus}:{scheme}:{work}/...`;
// in every other corpus the Work is the corpus itself.
export function workIdOfAddress(corpusId: string, address: Address): string {
  const body = address.split(':').slice(2).join(':')
  const slash = body.indexOf('/')
  return slash > 0 ? body.slice(0, slash) : corpusId
}

// An address or an inclusive closed range plus display context (spec 8.2 Reference).
export interface Reference {
  corpusId: string
  workId: string
  editionId: string
  start: Address
  end: Address
  displayAddress: string
}

export interface Provenance {
  sourceName: string
  rights: string
  attribution: string
  version: string
}

export interface EntityReference {
  key: string
  label: string
  start: number
  end: number
  // The relationship-graph node this span resolves to, when a confident join exists —
  // absent otherwise (an unlinked span is honest, never a guessed identity).
  nodeId?: string
}

// A single addressable reading unit (a verse, or a translation card / Greek line).
export interface ReadingUnit {
  address: Address
  displayAddress: string
  text: string
  paragraphStyle?: string
  entities?: readonly EntityReference[]
  footnotes?: readonly string[]
  // Publisher cross-reference apparatus for this unit; a target that could not be
  // resolved to a canonical address keeps its display text with a null address.
  crossReferences?: readonly { display: string; address: Address | null }[]
}

export interface Edition {
  id: string
  corpusId: string
  workId: string
  label: string
  language: string
  scheme: AddressSchemeId
  rights: string
  attribution: string
  sourceName: string
  installed: boolean
}

// An intellectual work with stable identity. A translation or a transcription is an Edition of
// its Work, never another Work. A corpus without several Works is one logical Work under its id.
export interface Work {
  id: string
  corpusId: string
  title: string
  originalTitle?: string
  authors: readonly string[]
  originalLanguage?: string
  firstPublished?: number
  series?: { id: string; title: string; position: number }
  externalIds?: { ctsUrn?: string }
  editionIds: readonly string[]
}

export interface Corpus {
  id: string
  label: string
  scheme: AddressSchemeId
  workUrn?: string
  works: readonly Work[]
  editions: readonly Edition[]
}

// A Work as the reader meets it: one book, with only its own editions, under its corpus's id.
export interface ReadingBook extends Corpus {
  workId: string
}

export function readingBooks(corpora: readonly Corpus[]): readonly ReadingBook[] {
  return corpora.flatMap((corpus) => corpus.works.map((work) => ({
    ...corpus,
    workId: work.id,
    label: work.title,
    works: [work],
    editions: corpus.editions.filter((edition) => work.editionIds.includes(edition.id)),
  })))
}

// A book's name by its Work, falling back to the id while the list of books is unknown.
export function workLabel(corpora: readonly Corpus[], workId: string): string {
  return corpora.flatMap((corpus) => corpus.works).find((work) => work.id === workId)?.title ?? workId
}

// The period a book is set in, as its installed edition's own subject headings give it
// ("France--History--Louis XIII, 1610-1643--Fiction"). Years are astronomical (0 = 1 BCE).
export interface BookSetting {
  startYear: number
  endYear: number
  // The heading's place ("France") and the period's name ("Louis XIII"), when it has them.
  place: string | null
  name: string | null
  // The heading as the edition writes it, and the vocabulary it comes from ("LCSH").
  subject: string
  authority: string | null
  editionId: string
}

export type AlignmentKind = 'one-to-one' | 'one-to-many' | 'many-to-one' | 'unavailable'
export type ConfidenceLevel = 'high' | 'medium' | 'low'

// Evidenced mapping between references (spec 8.2). Structural and publisher-provided; it
// always carries evidence and confidence, and never implies unsupported equivalence.
export interface Alignment {
  baseAddress: Address
  targetEditionId: string
  targetAddresses: readonly Address[]
  kind: AlignmentKind
  confidence: ConfidenceLevel
  evidence: string
  reason?: string
  alternatives: readonly Alignment[]
}

// One node of a book's division tree: a container of divisions (a Part) or a reading division.
export interface Division {
  id: string
  title: string
  book?: string
  address?: Address
  children?: readonly Division[]
}

export interface CorpusTableOfContents {
  editionId: string
  workId: string
  scheme: AddressSchemeId
  divisions: readonly Division[]
  books: readonly {
    book: string
    title: string
    units: number
    firstAddress: Address
    lastAddress: Address
    readingAddress: Address
    // Actual chapter numbers with their addresses, for corpora whose books subdivide into
    // chapter-level reading containers (the Bible); absent for line-addressed corpora.
    chapters?: readonly { chapter: number; address: Address }[]
  }[]
}

export interface EditionPassage {
  editionId: string
  units: readonly ReadingUnit[]
}

// A navigable position inside the corpus's canonical order (an adjacent chapter or book).
export interface PassageNavigationTarget {
  address: Address
  label: string
}

// Server-computed navigation context for a loaded passage, so the client can offer
// previous/next movement, quick-jump state, and continuous-reading extension without ever
// parsing opaque addresses (spec 8.2: only adapters parse address grammar).
export interface PassageContext {
  book: string
  bookTitle: string
  chapterStart?: number
  chapterEnd?: number
  // Every chapter the loaded scope covers, with the address of its first unit — lets the
  // client map a unit back to its containing chapter by unit order alone.
  chapters: readonly { chapter: number; address: Address; label: string; firstUnitAddress: Address }[]
  previous: PassageNavigationTarget | null
  next: PassageNavigationTarget | null
  // The next chapter inside the same book (null at a book end): the only valid extend
  // target for a continuous-reading range, since ranges cannot cross books.
  nextWithinBook: PassageNavigationTarget | null
}

export interface Passage {
  corpusId: string
  workId: string
  address: Address
  displayAddress: string
  editions: readonly EditionPassage[]
  context?: PassageContext
  // Present when the passage was expanded from a unit-level request (`expand=container`):
  // the originally requested unit range, for selection and scroll targeting.
  focus?: { start: Address; end: Address }
  // The focus mapped onto each edition's own unit boundaries (a line pivot resolves to
  // the covering card in a card-granular edition); editions with no overlapping unit are
  // absent.
  editionFocus?: Readonly<Record<string, { start: Address; end: Address }>>
}

export interface AddressResolution {
  ok: boolean
  address?: Address
  /** Installed edition whose table of contents resolved this address. */
  editionId?: string
  displayAddress?: string
  scope?: 'book' | 'chapter' | 'card' | 'verse' | 'line' | 'range'
  reason?: 'unparseable' | 'out-of-range' | 'unknown-edition'
  suggestions?: readonly string[]
}
