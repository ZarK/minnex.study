// In-memory inverted index for the local search feature. Deliberately corpus-neutral: it
// knows nothing about Bible/Odyssey address grammar, USFM, or Perseus CTS -- every doc it
// indexes is a plain `{ kind, corpusId?, editionId?, address?, book?, title?, text, sortKey, ... }`
// record handed to it by search-service.mjs (which is where corpus-specific and
// library-specific shaping happens). This keeps the index reusable and testable with
// wholly synthetic documents, independent of any installed corpus.
//
// The service keeps one index per kind of thing (passages, people and places, notes), so a
// small, frequently changing collection such as the reader's notes can be rebuilt in
// milliseconds without retokenizing every installed book.
//
// DETERMINISM: match() reports an integer score bucket per document (lower is better:
// 0 canonical hit, 1 exact phrase, 2 all tokens present, 3 partial token match,
// 4 canonical-neighbor context), never a floating-point score, and query() orders by that
// bucket, then each doc's caller-supplied `sortKey` (compared element-wise), then docId as a
// final total-order tiebreak. Given the same input documents, two independent build() calls
// produce identical docIds (plain array-index order), postings, and therefore identical
// results.

import { tokenize } from './tokenize.mjs'

export const SCORE = Object.freeze({ CANONICAL: 0, EXACT_PHRASE: 1, ALL_TOKENS: 2, PARTIAL: 3, CONTEXT: 4 })
const NEIGHBOR_SPAN = 2
// About one sentence either side of the match a snippet shows: long enough to read it in
// context, short enough for one result row.
const SNIPPET_RADIUS = 72
const ASYNC_BUILD_YIELD_EVERY = 150
const ASYNC_BUILD_TIME_SLICE_MS = 10
const ASYNC_BUILD_TIME_CHECK_DOCS = 16

export class SearchIndex {
  constructor() {
    this.documents = []
    // Map<token, { documentFrequency, values: number[] }>, where values repeat
    // [docId, position, start, length] in ascending docId order. Large installed libraries
    // contain millions of token/document pairs; one flat numeric array per token avoids
    // retaining an object and nested array for every pair while preserving the exact offsets
    // a snippet needs.
    this.postings = new Map()
    // Map<canonicalAddress, docId[]> -- a canonical address is edition-neutral, so more
    // than one document (one per installed edition) can legitimately sit at the same address.
    this.addressIndex = new Map()
  }

  /** Releases the rebuildable index immediately before a full replacement is collected. */
  clear() {
    this.documents = []
    this.postings = new Map()
    this.addressIndex = new Map()
  }

  /**
   * Replaces the entire index from scratch. `corpusDocs` and `libraryDocs` are each plain
   * arrays of doc inputs (see the header comment); any incoming `docId` is ignored -- ids
   * are always (re)assigned as the 0-based insertion position, corpusDocs first.
   */
  build({ corpusDocs = [], libraryDocs = [] } = {}) {
    const state = createBuildState()
    for (const doc of corpusDocs) addDocumentToBuild(state, doc)
    for (const doc of libraryDocs) addDocumentToBuild(state, doc)
    return this.#commitBuild(state)
  }

  /**
   * Builds the same deterministic index as build(), yielding periodically so resource and
   * search requests remain responsive while a large installed collection is indexed.
   */
  async buildAsync(
    { corpusDocs = [], libraryDocs = [] } = {},
    { yieldEvery = ASYNC_BUILD_YIELD_EVERY } = {},
  ) {
    const state = createBuildState()
    const cadence = Number.isInteger(yieldEvery) && yieldEvery > 0 ? yieldEvery : ASYNC_BUILD_YIELD_EVERY
    let sinceYield = 0
    let lastYieldAt = Date.now()

    for (const docs of [corpusDocs, libraryDocs]) {
      for (const doc of docs) {
        addDocumentToBuild(state, doc)
        sinceYield += 1
        if (
          sinceYield >= cadence
          || (sinceYield >= ASYNC_BUILD_TIME_CHECK_DOCS && Date.now() - lastYieldAt >= ASYNC_BUILD_TIME_SLICE_MS)
        ) {
          sinceYield = 0
          await new Promise((resolve) => setImmediate(resolve))
          lastYieldAt = Date.now()
        }
      }
    }

    return this.#commitBuild(state)
  }

  /**
   * Every document that matches `parsed`, unordered, as light records. Nothing here builds
   * snippets or position lists: a search over a very common word touches most of the
   * library, and only the page actually shown needs its excerpt (see excerpt()).
   *
   * @param {{ phrases?: string[][], tokens?: string[], canonical?: { corpusId: string, address: string } }} parsed
   * @param {{ accept?: ((doc: object) => boolean) | null, matchAllAccepted?: boolean, partialRequires?: Set<string> | null }} [options]
   *   `accept` restricts which documents may match at all. `matchAllAccepted` makes every
   *   accepted document a match even without words to look for (a field-only query such as
   *   `book:JHN`). `partialRequires`, when given, names the query words a document holding
   *   only some of the words must include to match at all: a passage that shares nothing
   *   with "Rivers of Eden" but "of" is not a result.
   * @returns {Array<{ docId: number, bucket: number, matchedTokens: number, tokenCount: number, occurrenceCount: number }>}
   */
  match(parsed = {}, { accept = null, matchAllAccepted = false, partialRequires = null } = {}) {
    const phrases = parsed.phrases ?? []
    const tokens = Array.from(new Set(parsed.tokens ?? []))
    const canonical = parsed.canonical
    const accepted = (docId) => accept === null || accept(this.documents[docId])
    const matches = new Map()
    const record = (docId, bucket, matchedTokens, occurrenceCount) => {
      matches.set(docId, { docId, bucket, matchedTokens, tokenCount: tokens.length, occurrenceCount })
    }

    // -- Free-text tokens: plain OR-union of postings, scored by how many of `tokens` a doc
    // contains (all vs. some). Deliberately independent of `phrases` below: a bare token never
    // requires phrase adjacency, and a phrase-only query (tokens = []) must not fall back to
    // including every doc that merely contains one of the phrase's words.
    if (tokens.length > 0) {
      // Documents are found through the words that may start a match: every word without a
      // partialRequires rule, the required ones with it, or (when every word is common) the
      // rarest word alone, since then only a document holding all of them matches. The other
      // words only add to documents already found, so a very common word never walks its
      // whole posting list into memory.
      let seeds = partialRequires === null ? tokens : tokens.filter((token) => partialRequires.has(token))
      const partialAllowed = seeds.length > 0
      if (!partialAllowed) {
        seeds = [tokens.reduce((rarest, token) => (this.#documentFrequency(token) < this.#documentFrequency(rarest) ? token : rarest))]
      }
      const seedSet = new Set(seeds)
      const perDocument = new Map()
      for (const token of [...seeds, ...tokens.filter((candidate) => !seedSet.has(candidate))]) {
        const seeding = seedSet.has(token)
        const values = this.postings.get(token)?.values ?? []
        let previousDocId = -1
        let entry = null
        for (let index = 0; index < values.length; index += 4) {
          const docId = values[index]
          if (docId !== previousDocId) {
            previousDocId = docId
            entry = perDocument.get(docId) ?? null
            if (!entry && seeding) {
              entry = { matchedTokens: 0, occurrenceCount: 0 }
              perDocument.set(docId, entry)
            }
            if (entry) entry.matchedTokens += 1
          }
          if (entry) entry.occurrenceCount += 1
        }
      }
      // Words typed without quotes that stand together, in the typed order, in a document
      // ("God of Abraham" in Exodus 3:6) count as the exact phrase they are.
      const sequence = parsed.tokens ?? []
      for (const [docId, entry] of perDocument) {
        let bucket = entry.matchedTokens === tokens.length ? SCORE.ALL_TOKENS : SCORE.PARTIAL
        if (bucket === SCORE.PARTIAL && !partialAllowed) continue
        if (!accepted(docId)) continue
        if (bucket === SCORE.ALL_TOKENS && sequence.length > 1 && this.#holdsSequence(docId, sequence)) bucket = SCORE.EXACT_PHRASE
        record(docId, bucket, entry.matchedTokens, entry.occurrenceCount)
      }
    }

    // -- Phrases: a doc qualifies only by satisfying EVERY given phrase (each phrase's own
    // words at consecutive positions). Every word of every phrase must then be present, so
    // the candidates are exactly the documents of the rarest phrase word.
    if (phrases.length > 0) {
      const phraseTokens = Array.from(new Set(phrases.flat()))
      const positionMaps = new Map(phraseTokens.map((token) => [token, postingBucketToDocMap(this.postings.get(token))]))
      let rarest = null
      for (const map of positionMaps.values()) if (rarest === null || map.size < rarest.size) rarest = map
      for (const docId of rarest?.keys() ?? []) {
        if (!accepted(docId)) continue
        if (!phrases.every((phrase) => phraseMatchesDoc(phrase, docId, positionMaps))) continue
        let phraseOccurrences = 0
        for (const map of positionMaps.values()) phraseOccurrences += (map.get(docId)?.length ?? 0) / 3
        const existing = matches.get(docId)
        record(docId, SCORE.EXACT_PHRASE, existing?.matchedTokens ?? 0, Math.max(existing?.occurrenceCount ?? 0, phraseOccurrences))
      }
    }

    if (matchAllAccepted && accept !== null && tokens.length === 0 && phrases.length === 0) {
      // Field-only query (e.g. `book:JHN` with no free text): every accepted document matches
      // uniformly -- there is no token evidence to rank by, only the field restriction.
      for (const doc of this.documents) if (accept(doc)) record(doc.docId, SCORE.ALL_TOKENS, 0, 0)
    }

    if (canonical) {
      const hitDocIds = this.addressIndex.get(canonical.address) ?? []
      // Canonical hits and their context neighbors respect the restriction too: a filtered
      // canonical search must not surface documents outside the filter.
      for (const docId of hitDocIds) {
        if (!accepted(docId)) continue
        const existing = matches.get(docId)
        record(docId, SCORE.CANONICAL, existing?.matchedTokens ?? 0, existing?.occurrenceCount ?? 0)
      }
      for (const docId of hitDocIds) {
        if (!accepted(docId)) continue
        for (const neighborId of this.#neighborsOf(docId)) {
          if (!accepted(neighborId) || matches.has(neighborId)) continue
          record(neighborId, SCORE.CONTEXT, 0, 0)
        }
      }
    }

    return Array.from(matches.values())
  }

  /**
   * The snippet one result row shows for a document, with the query's occurrences inside it.
   * `occurrences` are offsets into the returned `snippet` string itself, so a reader's
   * highlight always lands on the matched words, including accent-folded ones ("Treville"
   * highlights "Tréville"). The snippet is cut from the document's `text`, never from its
   * `title` (a passage's book heading or a note's title is shown separately).
   *
   * @returns {{ snippet: string, occurrences: Array<{ start: number, length: number }> }}
   */
  excerpt(docId, parsed = {}, { radius = SNIPPET_RADIUS } = {}) {
    const doc = this.documents[docId]
    const text = typeof doc?.text === 'string' ? doc.text.normalize('NFC') : ''
    if (text.length === 0) return { snippet: '', occurrences: [] }
    // Posting offsets are into documentContent(doc): the title (and its newline) comes first.
    const textStart = typeof doc.title === 'string' && doc.title.length > 0 ? doc.title.normalize('NFC').length + 1 : 0
    const textEnd = textStart + text.length
    const wanted = new Set([...(parsed.tokens ?? []), ...(parsed.phrases ?? []).flat()])
    const positions = []
    // The window centres on the rarest query word the text holds: for "the lord" that is
    // where "LORD" stands, not the first "the".
    let anchor = null
    let anchorFrequency = Infinity
    for (const token of wanted) {
      const values = this.postings.get(token)?.values
      if (!values) continue
      const frequency = this.#documentFrequency(token)
      for (let index = firstPostingIndex(values, docId); index < values.length && values[index] === docId; index += 4) {
        const start = values[index + 2]
        const length = values[index + 3]
        if (start < textStart || start + length > textEnd) continue
        const position = { start: start - textStart, length }
        positions.push(position)
        if (frequency < anchorFrequency || (frequency === anchorFrequency && position.start < anchor.start)) {
          anchor = position
          anchorFrequency = frequency
        }
      }
    }
    positions.sort((left, right) => left.start - right.start)
    return buildSnippet(text, positions, anchor, radius)
  }

  /**
   * One ordered page of raw document matches. search-service.mjs merges and orders results
   * itself; this direct form stays for synthetic index tests and for callers that want plain
   * per-document hits.
   *
   * @param {{ phrases?: string[][], tokens?: string[], fields?: Record<string,string>, canonical?: { corpusId: string, address: string } }} parsed
   * @param {{ corpus?: string, edition?: string, editions?: Iterable<string>, kind?: string }} [filters]
   * @param {{ offset?: number, limit?: number }} [page]
   */
  query(parsed = {}, filters = {}, { offset = 0, limit = 20 } = {}) {
    const fields = parsed.fields ?? {}
    const hasFields = Object.keys(fields).length > 0
    const freeText = (parsed.tokens?.length ?? 0) > 0 || (parsed.phrases?.length ?? 0) > 0
    if (!freeText && !hasFields && !parsed.canonical) {
      return { total: 0, counts: { byCorpus: {}, byKind: {} }, results: [] }
    }

    const accept = documentFilter(fields, filters)
    const matched = this.match(parsed, { accept, matchAllAccepted: hasFields && !freeText })
    matched.sort((left, right) => {
      if (left.bucket !== right.bucket) return left.bucket - right.bucket
      const cmp = compareSortKeys(this.documents[left.docId].sortKey, this.documents[right.docId].sortKey)
      if (cmp !== 0) return cmp
      return left.docId - right.docId
    })

    const counts = { byCorpus: {}, byKind: {} }
    for (const { docId } of matched) {
      const doc = this.documents[docId]
      if (doc.corpusId) counts.byCorpus[doc.corpusId] = (counts.byCorpus[doc.corpusId] ?? 0) + 1
      counts.byKind[doc.kind] = (counts.byKind[doc.kind] ?? 0) + 1
    }

    const results = matched.slice(offset, offset + limit).map(({ docId, bucket }) => {
      const doc = this.documents[docId]
      const { snippet, occurrences } = this.excerpt(docId, parsed)
      return {
        docId,
        kind: doc.kind,
        corpusId: doc.corpusId,
        editionId: doc.editionId,
        address: doc.address,
        displayAddress: doc.displayAddress,
        book: doc.book,
        noteId: doc.noteId,
        entityId: doc.entityId,
        title: doc.title,
        score: bucket,
        snippet,
        occurrences,
      }
    })

    return { total: matched.length, counts, results }
  }

  // ---------------------------------------------------------------------------------

  /** How many documents hold `token`. */
  documentFrequency(token) {
    return this.#documentFrequency(token)
  }

  #documentFrequency(token) {
    return this.postings.get(token)?.documentFrequency ?? 0
  }

  // The word positions of `token` in one document, read straight from its posting list.
  #positionsIn(token, docId) {
    const values = this.postings.get(token)?.values
    if (!values) return []
    const positions = []
    for (let index = firstPostingIndex(values, docId); index < values.length && values[index] === docId; index += 4) {
      positions.push(values[index + 1])
    }
    return positions
  }

  // True when the document holds `sequence`'s words one after another, in that order.
  #holdsSequence(docId, sequence) {
    const starts = this.#positionsIn(sequence[0], docId)
    const following = sequence.slice(1).map((token) => new Set(this.#positionsIn(token, docId)))
    return starts.some((start) => following.every((positions, offset) => positions.has(start + offset + 1)))
  }

  #neighborsOf(docId, span = NEIGHBOR_SPAN) {
    const doc = this.documents[docId]
    if (!doc || doc.kind !== 'address') return []
    const neighbors = []
    for (let delta = -span; delta <= span; delta += 1) {
      if (delta === 0) continue
      const candidate = this.documents[docId + delta]
      if (!candidate || candidate.kind !== 'address') continue
      if (candidate.corpusId !== doc.corpusId || candidate.editionId !== doc.editionId) continue
      neighbors.push(candidate.docId)
    }
    return neighbors
  }

  #commitBuild({ documents, postings, addressIndex }) {
    this.documents = documents
    this.postings = postings
    this.addressIndex = addressIndex
    return { documentCount: documents.length, tokenCount: postings.size }
  }
}

/**
 * The generic `field:value` restrictions and request filters as one document predicate, or
 * null when nothing restricts the search. Field semantics:
 *   book     a passage whose book code equals the value (case-insensitive: "jhn" finds JHN)
 *   entity   a person or place whose name or id contains the value
 *   tag      a document carrying exactly that tag
 *   note     Notes only
 *   folder   a Note whose folder title contains the value
 *   address  a document whose address starts with the value
 * Filters: `corpus`, `edition` (one id), `editions` (any of several ids), `kind`.
 */
export function documentFilter(fields = {}, filters = {}) {
  const predicates = []
  if (fields.book) {
    const value = fields.book.toLowerCase()
    predicates.push((doc) => doc.kind === 'address' && typeof doc.book === 'string' && doc.book.toLowerCase() === value)
  }
  if (fields.entity) {
    const value = fields.entity.toLowerCase()
    predicates.push((doc) => doc.kind === 'entity' && [doc.entityId, doc.title]
      .some((candidate) => typeof candidate === 'string' && candidate.toLowerCase().includes(value)))
  }
  if (fields.tag) {
    const value = fields.tag.toLowerCase()
    predicates.push((doc) => Array.isArray(doc.tags) && doc.tags.some((tag) => typeof tag === 'string' && tag.toLowerCase() === value))
  }
  if (fields.note) predicates.push((doc) => doc.kind === 'note')
  if (fields.folder) {
    const value = fields.folder.toLowerCase()
    predicates.push((doc) => doc.kind === 'note' && typeof doc.folderTitle === 'string' && doc.folderTitle.toLowerCase().includes(value))
  }
  if (fields.address) {
    const value = fields.address
    predicates.push((doc) => typeof doc.address === 'string' && doc.address.startsWith(value))
  }
  if (filters.corpus) predicates.push((doc) => doc.corpusId === filters.corpus)
  if (filters.edition) predicates.push((doc) => doc.editionId === filters.edition)
  if (filters.editions) {
    const editions = new Set(filters.editions)
    predicates.push((doc) => editions.has(doc.editionId))
  }
  if (filters.kind) predicates.push((doc) => doc.kind === filters.kind)

  if (predicates.length === 0) return null
  return (doc) => predicates.every((predicate) => predicate(doc))
}

function createBuildState() {
  return { documents: [], postings: new Map(), addressIndex: new Map() }
}

function addDocumentToBuild({ documents, postings, addressIndex }, input) {
  const docId = documents.length
  const { docId: _incomingDocId, ...rest } = input
  const doc = { ...rest, docId }
  documents.push(doc)

  if (doc.kind === 'address' && typeof doc.address === 'string' && doc.address.length > 0) {
    const bucket = addressIndex.get(doc.address)
    if (bucket) bucket.push(docId)
    else addressIndex.set(doc.address, [docId])
  }

  for (const { token, start, length, position } of tokenize(documentContent(doc))) {
    let bucket = postings.get(token)
    if (!bucket) {
      bucket = { documentFrequency: 0, values: [] }
      postings.set(token, bucket)
    }
    const values = bucket.values
    if (values.length === 0 || values[values.length - 4] !== docId) bucket.documentFrequency += 1
    values.push(docId, position, start, length)
  }
}

function postingBucketToDocMap(bucket) {
  const byDocument = new Map()
  const values = bucket?.values ?? []
  for (let index = 0; index < values.length; index += 4) {
    const docId = values[index]
    let positions = byDocument.get(docId)
    if (!positions) {
      positions = []
      byDocument.set(docId, positions)
    }
    positions.push(values[index + 1], values[index + 2], values[index + 3])
  }
  return byDocument
}

// Postings are appended in docId order, so one document's entries are contiguous and the
// first of them can be found by binary search over the 4-value records.
function firstPostingIndex(values, docId) {
  let low = 0
  let high = values.length / 4
  while (low < high) {
    const middle = (low + high) >>> 1
    if (values[middle * 4] < docId) low = middle + 1
    else high = middle
  }
  return low * 4
}

function phraseMatchesDoc(phraseTokens, docId, positionMaps) {
  if (phraseTokens.length === 0) return false
  const firstPositions = positionMaps.get(phraseTokens[0])?.get(docId)
  if (!firstPositions) return false

  for (let index = 0; index < firstPositions.length; index += 3) {
    const startPosition = firstPositions[index]
    let ok = true
    for (let offset = 1; offset < phraseTokens.length; offset += 1) {
      const positions = positionMaps.get(phraseTokens[offset])?.get(docId)
      if (!packedPositionsContain(positions, startPosition + offset)) {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}

function packedPositionsContain(packed, wantedPosition) {
  if (!packed) return false
  for (let index = 0; index < packed.length; index += 3) {
    if (packed[index] === wantedPosition) return true
  }
  return false
}

// The single string a document is indexed against: its title, text and extra searchable
// words (a note's tags and folder, a person's other names) joined by newlines, any of which
// may be absent. tokenize() NFC-normalizes this internally, so posting offsets are into
// `documentContent(doc).normalize('NFC')`; a newline is a normalization boundary, so the NFC
// title and text lengths locate the text inside it exactly (see excerpt()).
function documentContent(doc) {
  return [doc.title, doc.text, doc.extra].filter((part) => typeof part === 'string' && part.length > 0).join('\n')
}

// A window of `text` around the anchoring match, trimmed to whole words, with an ellipsis
// wherever the window cuts the text. Without a match (a passage found by its reference, a
// note found by its title) the snippet is the opening of the text. `positions` are offsets
// into `text`; the returned occurrences are offsets into the snippet.
function buildSnippet(text, positions, anchor, radius) {
  const first = anchor
  const matchStart = first ? first.start : 0
  const matchEnd = first ? first.start + first.length : 0
  let start = first ? Math.max(0, matchStart - radius) : 0
  let end = Math.min(text.length, first ? matchEnd + radius : radius * 2)

  // Whole words only: a window that starts or ends inside a word drops that partial word.
  if (start > 0) {
    const space = text.slice(start, matchStart).search(/\s/u)
    if (space !== -1) start += space + 1
  }
  if (end < text.length) {
    const lastSpace = text.slice(matchEnd, end).search(/\s\S*$/u)
    if (lastSpace !== -1) end = matchEnd + lastSpace
  }
  while (start < end && /\s/u.test(text[start])) start += 1
  while (end > start && /\s/u.test(text[end - 1])) end -= 1

  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  const snippet = `${prefix}${text.slice(start, end)}${suffix}`
  const occurrences = positions
    .filter((position) => position.start >= start && position.start + position.length <= end)
    .map((position) => ({ start: position.start - start + prefix.length, length: position.length }))
  return { snippet, occurrences }
}

/**
 * Compares two caller-supplied sortKey arrays element-wise: numbers compare numerically,
 * anything else compares as a string. A shorter array that is a prefix of a longer one
 * sorts first. Exported so search-service.mjs orders merged results with exactly the same
 * rule.
 */
export function compareSortKeys(a = [], b = []) {
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (left === right) continue
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (typeof left === 'number' && typeof right === 'number') return left - right
    const leftText = String(left)
    const rightText = String(right)
    if (leftText === rightText) continue
    return leftText < rightText ? -1 : 1
  }
  return 0
}
