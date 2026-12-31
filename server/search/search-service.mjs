// Owns the in-memory search indexes for a running server process. Search indexes are
// application-data, not portable-library, state: they are always rebuildable from the
// installed books, the people-and-places data and the reader's Notes, and are never
// persisted to disk themselves. This is the only module that knows how to turn those
// sources into SearchIndex documents -- search-index.mjs itself stays corpus- and
// library-neutral.
//
// Four indexes, because the four sources change at very different rates:
//   passages   one document per reading unit of every installed edition; rebuilt only when
//              an edition is installed, updated or removed (an expensive full walk)
//   entities   the people, places and groups of the installed books; rebuilt when their
//              source data changes
//   notes      the reader's Notes, plus per-verse Reading notes saved before Notes existed
//              that have not moved into Notes yet; rebuilt in milliseconds whenever the
//              notebook changes, checked before every search
//   map        the realms, countries, cities and landmarks of the installed world map, with
//              the years each name applies (map-names.mjs); rebuilt when the world index's
//              fingerprint changes, which a newly installed settlement pack does
//
// A search answers with ONE result per passage (every edition that matched is listed on it),
// puts exact and prefix name matches for people, places, the map and notes above passages,
// orders passages in book order within each relevance band, and pages over that merged list.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { appendAll } from '../array-safe.mjs'
import { corpusIds, listCorpusEntries } from '../corpus/corpus-registry.mjs'
import { entityDetail, legacyReferenceKey, noteSearchText, titleKey } from './library-documents.mjs'
import { buildMapNameIndex, describeMapMatch, MAP_NAME_INDEX_VERSION } from './map-names.mjs'
import { hasFreeText, KNOWN_FIELDS, parseQuery } from './query-parser.mjs'
import { compareSortKeys, documentFilter, SCORE, SearchIndex } from './search-index.mjs'
import { tokenize } from './tokenize.mjs'

// suggest()'s ranking is a strict priority order across kinds (a field completion always
// outranks a reference, which always outranks a book, etc.), then lexicographic by value
// within a kind -- see #rankSuggestions.
const SUGGESTION_KIND_RANK = { field: 0, reference: 1, book: 2, entity: 3, token: 4 }
const SUGGESTION_CAP = 10
// Longest input suggest() will analyze -- beyond any real typed query, and a hard bound on
// per-keystroke resolver/matcher work for pathological input.
const MAX_SUGGEST_INPUT_LENGTH = 256
// A token suggestion only fires once the in-progress term is long enough to be a
// meaningful prefix -- a single character would match a large fraction of the corpus
// vocabulary and drown out the more targeted field/reference/book/entity suggestions.
const MIN_TOKEN_SUGGESTION_LENGTH = 2

// Explains what typing `field:` restricts a search to -- shown as a suggestion's `detail`.
// Kept in the same declaration order as query-parser.mjs's KNOWN_FIELDS purely for
// readability; suggest() iterates KNOWN_FIELDS itself (not the keys of this map).
const FIELD_SUGGESTION_DETAIL = {
  note: 'Search inside your notes',
  folder: 'Search the notes in one folder',
  tag: 'Search notes with a tag',
  book: 'Search one book by its short name, such as GEN or JHN',
  edition: 'Search one edition, such as ASV',
  entity: 'Search people and places by name',
  address: 'Search at one passage address',
}

// How long a search waits for an index build that is already under way before it answers
// with what is ready and says the build is still running. The reader then sees "Adding …
// to search…" instead of a silent wait, and the page asks again until the build is done.
const BUILD_WAIT_MS = 1_500
// listEntities' own page ceiling (server/graph/graph-service.mjs ENTITY_LIST_MAX_CAP).
const ENTITY_PAGE_SIZE = 200
// How long the installed people-and-places data fingerprint is trusted before its active
// manifests are read again; one search's burst of requests shares one read.
const GRAPH_FINGERPRINT_TTL_MS = 5_000
// The same for the world map's state, and how long a map index that failed to build waits
// before the same installed map is tried again.
const MAP_STATE_TTL_MS = 5_000
const MAP_RETRY_MS = 30_000
// Exact-name matches look up their passage counts so the most-mentioned one comes first
// (the garden of Eden before a Levite named Eden). A bound keeps a one-letter query cheap.
const RANKED_ENTITY_COUNT_LIMIT = 40
// In a query of several words, a word found in more than this share of all passages ("of",
// "the", "and") is too common to make a result by itself: a passage holding only some of
// the words must hold one of the rarer ones.
const COMMON_WORD_SHARE = 0.05
const MAX_PAGE_SIZE = 500
const DEFAULT_PAGE_SIZE = 20

// Within one relevance band people and places come first, then the map, notes, passages.
const KIND_ORDER = { entity: 0, feature: 1, note: 2, passage: 3 }
// The order of the relevance bands below the exact names: exact phrases, then every word
// present, then the verses around a typed reference, and last the matches that hold only
// some of the words. (The typed reference itself comes before everything.)
const BAND_ORDER = {
  [SCORE.CANONICAL]: 0,
  [SCORE.EXACT_PHRASE]: 1,
  [SCORE.ALL_TOKENS]: 2,
  [SCORE.CONTEXT]: 3,
  [SCORE.PARTIAL]: 4,
}
// The request's `kind` filter accepts the reader-facing plural, the singular, the older
// 'address' name for passages, and 'map' for what is on the world map.
const REQUEST_KINDS = {
  entities: 'entity',
  entity: 'entity',
  map: 'feature',
  features: 'feature',
  feature: 'feature',
  notes: 'note',
  note: 'note',
  passages: 'passage',
  passage: 'passage',
  address: 'passage',
}

export class SearchService {
  /**
   * @param {object} corpusService installed books (server/corpus/corpus-service.mjs)
   * @param {object} libraryStore the portable library (only its per-verse Reading notes are read)
   * @param {object|null} [notesStore] the reader's Notes (server/notes/notes-store.mjs)
   * @param {object|null} [graphService] people, places and groups (server/graph/graph-service.mjs)
   * @param {{ buildWaitMs?: number, mapNames?: { mapNamesState: () => Promise<{ status: string, fingerprint?: string }>, mapNames: () => Promise<object|null> } | null }} [options]
   *   `mapNames` is the installed world map's names (server/atlas/world/world-atlas-service.mjs).
   */
  constructor(corpusService, libraryStore, notesStore = null, graphService = null, { buildWaitMs = BUILD_WAIT_MS, mapNames = null } = {}) {
    this.corpusService = corpusService
    this.libraryStore = libraryStore
    // Each source is optional so a test (or a server without that data) indexes the rest.
    this.notesStore = notesStore
    this.graphService = graphService
    this.mapNames = mapNames
    this.buildWaitMs = buildWaitMs

    this.index = new SearchIndex()
    this.entityIndex = new SearchIndex()
    this.noteIndex = new SearchIndex()
    // Replaced whole by a newly built and checked MapNameIndex, never changed in place.
    this.mapIndex = null

    // Passage index lifecycle.
    this.indexStatus = 'empty' // 'empty' | 'building' | 'ready' | 'error'
    this.builtAt = null
    this.buildPromise = null
    // The book being added while a build of exactly one book runs; null for a wider build.
    this.buildingLabel = null
    // Corpus order, labels and edition order captured with the passage documents.
    this.layout = emptyLayout()

    // A fresh instance has never indexed anything, so the very first build must always be
    // a full one.
    this.corpusDirty = true
    this.corpusEpoch = 0
    this.indexedCorpusEpoch = -1
    this.indexedEditionVersionKey = null
    this.forceFullRebuild = true
    this.libraryEpoch = 0

    // People-and-places index lifecycle.
    this.entityFingerprint = null
    this.entityBuild = null
    this.entityBookLabels = new Map()
    this.graphFingerprintCache = null
    this.passageCounts = new Map()

    // Notes index lifecycle.
    this.notesSnapshot = null
    this.notesEpoch = -1
    this.notesEditionKey = null
    this.notesFingerprint = null
    this.noteRefresh = null
    this.legacyKeys = null

    // Map index lifecycle. mapStatus says what the map can answer: 'ready', 'preparing' (its
    // index is being built), 'unavailable' (not installed), or 'error' (its names could not
    // be read; tried again after MAP_RETRY_MS).
    this.mapFingerprint = null
    this.mapBuild = null
    this.mapStateCache = null
    this.mapFailure = null
    this.mapStatus = mapNames ? 'preparing' : 'unavailable'
  }

  /** Marks the library side (legacy Reading notes) as changed since notes were last indexed. */
  markLibraryDirty() {
    this.libraryEpoch += 1
  }

  /** Marks the corpus side (an edition was installed, updated, or removed) as changed. */
  markCorpusDirty() {
    this.corpusEpoch += 1
    this.corpusDirty = true
  }

  /** People/places data (e.g. a names pack or graph resource) changed: refresh entities on next search. */
  markEntitiesDirty() {
    this.entityFingerprint = null
    this.graphFingerprintCache = null
  }

  /** A map resource was installed or removed: the next search asks the map again at once. */
  markMapDirty() {
    this.mapStateCache = null
    this.mapFailure = null
  }

  /**
   * @param {{ q?: string, kind?: string, book?: string, corpus?: string, edition?: string, archived?: boolean, offset?: number, limit?: number }} request
   *   `kind` keeps one kind of result (entities | map | notes | passages); `book` keeps the
   *   passages and people of one installed book (its id or its title, "The Three
   *   Musketeers"); `archived` includes archived notes; `corpus`/`edition` are exact ids.
   */
  async search(request = {}) {
    const options = searchOptions(request)
    const parsed = await parseQuery(options.q, { resolveCanonical: (text) => this.#resolveCanonical(text) })
    const fields = parsed.fields
    const freeText = hasFreeText(parsed)
    if (!freeText && Object.keys(fields).length === 0 && !parsed.canonical) {
      return this.#emptyResponse(options.q)
    }

    // Every index refreshes in parallel; a long book build is waited for only briefly.
    const passageBuild = this.#ensureIndexed()
    const entityBuild = this.#ensureEntitiesIndexed()
    const mapBuild = this.#ensureMapIndexed()
    await Promise.all([
      this.#refreshNotes(),
      settlesWithin(passageBuild, this.buildWaitMs),
      settlesWithin(entityBuild, this.buildWaitMs),
      settlesWithin(mapBuild, this.buildWaitMs),
    ])
    const building = this.buildPromise !== null || this.entityBuild !== null
    const indexStatus = building ? 'building' : this.indexStatus === 'error' ? 'error' : 'ready'

    const kinds = kindsAllowedByFields(fields)
    const book = options.book ? this.#workForBook(options.book) : null
    const partialRequires = this.#selectiveTokens(parsed)

    const passageCandidates = kinds.has('passage') ? this.#passageCandidates(parsed, options, partialRequires) : { passages: [], books: [] }
    const passages = book === null ? passageCandidates.passages : passageCandidates.passages.filter((passage) => passage.workId === book)
    const entities = kinds.has('entity') ? await this.#entityCandidates(parsed, book, partialRequires) : []
    // The map belongs to no book: a search narrowed to one book leaves it out.
    const features = kinds.has('feature') && book === null ? this.#featureCandidates(parsed, options.q) : []
    const notes = kinds.has('note') ? this.#noteCandidates(parsed, options, partialRequires) : []

    const counts = { entities: entities.length, map: features.length, notes: notes.length, passages: passages.length }
    const wantedKind = options.kind === null ? null : REQUEST_KINDS[options.kind] ?? 'none'
    const ranked = [...entities, ...features, ...notes, ...passages]
      .filter((candidate) => wantedKind === null || candidate.kind === wantedKind)
      .sort((left, right) => compareSortKeys(left.rank, right.rank))

    const page = ranked.slice(options.offset, options.offset + options.limit)
    const results = []
    for (const candidate of page) results.push(await this.#describe(candidate, parsed))

    return {
      query: options.q,
      indexStatus,
      building: indexStatus === 'building' ? { bookLabel: this.buildingLabel } : null,
      mapStatus: this.#reportedMapStatus(),
      total: ranked.length,
      counts: { byKind: counts },
      books: passageCandidates.books,
      results,
    }
  }

  /**
   * Query-autocomplete suggestions for an in-progress query string, typed live into a
   * search box. Deliberately a PASSIVE read like status(), never a build: a keystroke must
   * never trigger an index build, so entity/token suggestions reflect whatever the in-memory
   * indexes currently hold (empty before the first search) rather than forcing one.
   * Reference and book suggestions instead read directly from the installed corpora via
   * corpusService, so they work even before the search index has ever been built.
   *
   * Never fabricates: every suggestion is drawn from installed corpora (book, reference)
   * or the current indexes (entity, token) -- there is no generated/heuristic content.
   *
   * @param {string} partial the raw, in-progress query text typed so far
   * @returns {Promise<{ suggestions: Array<{ kind: 'field'|'book'|'entity'|'reference'|'token', value: string, label: string, detail?: string }> }>}
   */
  async suggest(partial) {
    const input = typeof partial === 'string' ? partial : ''
    if (input.trim().length === 0) return { suggestions: [] }
    // Suggestions are a per-keystroke affordance for queries a person is typing; a
    // pathological-length input gets an honest empty list instead of feeding the resolver
    // and matchers unbounded text on every debounce tick.
    if (input.length > MAX_SUGGEST_INPUT_LENGTH) return { suggestions: [] }

    // The last whitespace-delimited term is the thing actively being completed (field/book/
    // entity/token prefix matching); a trailing space means the previous term is already
    // "finished" and there is nothing to complete. `prefixBeforeLastTerm` is the raw text
    // that precedes it, byte-for-byte, so a field completion can be re-appended onto it
    // without disturbing whatever the user already typed before that term.
    const lastTermMatch = /(\S+)$/.exec(input)
    const lastTerm = lastTermMatch ? lastTermMatch[1] : ''
    const prefixBeforeLastTerm = lastTerm.length > 0 ? input.slice(0, input.length - lastTerm.length) : input

    // Fetched once per call (not per candidate) and threaded through: listCorpora() reads
    // every adapter's installed state, which #suggestBooks would otherwise re-derive once
    // per matching book.
    const corpusLabelById = await this.#corpusLabelMap()

    const suggestions = [
      ...this.#suggestFields(prefixBeforeLastTerm, lastTerm),
      ...(await this.#suggestReferences(input, corpusLabelById)),
      // Books also match against the whole typed text (not only the last term), so a
      // multi-word title like "Book 10" still surfaces once the user has typed "Book 1".
      ...(await this.#suggestBooks(lastTerm, input.trim(), corpusLabelById)),
      ...this.#suggestEntities(prefixBeforeLastTerm, lastTerm),
      ...this.#suggestTokens(prefixBeforeLastTerm, lastTerm),
    ]

    return { suggestions: this.#rankSuggestions(suggestions) }
  }

  /** Reports current index state without forcing a build (a passive, cheap read). */
  async status() {
    return {
      indexStatus: this.#reportedStatus(),
      documentCount: this.index.documents.length + this.entityIndex.documents.length + this.noteIndex.documents.length + (this.mapIndex?.size ?? 0),
      corpusCoverage: this.#corpusCoverage(),
      libraryEpoch: this.libraryEpoch,
      builtAt: this.builtAt,
      building: this.buildPromise ? { bookLabel: this.buildingLabel } : null,
      mapStatus: this.#reportedMapStatus(),
    }
  }

  // A built ('ready') index silently goes stale when an edition changes under it, because
  // the actual rebuild is deferred to the next search(). status() is a passive read, so it
  // reports that staleness from the in-memory dirty flags rather than the previous build's
  // 'ready', without any disk IO. Notes never make the index stale: they are checked
  // before every search.
  #reportedStatus() {
    if (this.buildPromise) return 'building'
    if (this.indexStatus === 'ready' && (this.corpusDirty || this.indexedCorpusEpoch !== this.corpusEpoch)) return 'stale'
    return this.indexStatus
  }

  /** Forces a full rebuild of every index regardless of dirty flags. */
  async rebuild() {
    this.markCorpusDirty()
    this.forceFullRebuild = true
    this.markLibraryDirty()
    this.entityFingerprint = null
    this.graphFingerprintCache = null
    this.notesFingerprint = null
    this.mapFingerprint = null
    this.mapStateCache = null
    this.mapFailure = null
    await this.#ensureIndexed()
    await this.#ensureEntitiesIndexed()
    await this.#refreshNotes()
    await this.#ensureMapIndexed()
    return this.status()
  }

  // Resource installation/removal calls this before its shelf state becomes ready. Unlike
  // the user-requested full rebuild above, it does not pretend the portable library changed;
  // it refreshes the installed reading collection and coalesces with any build already running.
  // Invalidating entities here ensures a names-pack-only update refreshes entity search while
  // skipping an unnecessary full-library passage text rebuild when text assets are unchanged.
  async refreshInstalledCorpora() {
    this.markCorpusDirty()
    this.markEntitiesDirty()
    do {
      await this.#ensureIndexed()
    } while (this.corpusDirty || this.indexedCorpusEpoch !== this.corpusEpoch)
    return this.status()
  }

  // ---------------------------------------------------------------------------------
  // search() helpers
  // ---------------------------------------------------------------------------------

  #emptyResponse(query) {
    return {
      query,
      indexStatus: this.buildPromise ? 'building' : this.indexStatus === 'error' ? 'error' : 'ready',
      building: this.buildPromise ? { bookLabel: this.buildingLabel } : null,
      mapStatus: this.#reportedMapStatus(),
      total: 0,
      counts: { byKind: { entities: 0, map: 0, notes: 0, passages: 0 } },
      books: [],
      results: [],
    }
  }

  // Every matching passage, merged across editions, plus the books they come from (before
  // any book filter, so the reader can see every book there is to choose).
  #passageCandidates(parsed, options, partialRequires) {
    const fields = parsed.fields
    const passageField = Boolean(fields.book || fields.address || fields.edition)
    if (!hasFreeText(parsed) && !parsed.canonical && !passageField) return { passages: [], books: [] }

    const accept = documentFilter(
      { book: fields.book, address: fields.address },
      { corpus: options.corpus, edition: options.edition, editions: fields.edition ? this.#editionsMatching(fields.edition) : null },
    )
    const matches = this.index.match(parsed, { accept, matchAllAccepted: !hasFreeText(parsed) && passageField, partialRequires })
    const passages = mergePassageMatches(matches, this.index.documents)

    const countsByWork = new Map()
    for (const passage of passages) countsByWork.set(passage.workId, (countsByWork.get(passage.workId) ?? 0) + 1)
    const books = Array.from(countsByWork, ([id, count]) => ({ id, label: this.layout.workLabels.get(id) ?? id, count }))
      .sort((left, right) => (this.layout.workRank.get(left.id) ?? 0) - (this.layout.workRank.get(right.id) ?? 0))
    return { passages, books }
  }

  // People, places and groups: a name or other name that equals, starts with, or contains
  // every typed word ranks in the first group; any other word match ranks by band.
  async #entityCandidates(parsed, book, partialRequires) {
    const fields = parsed.fields
    const freeText = hasFreeText(parsed)
    if (!freeText && !fields.entity) return []

    const documents = this.entityIndex.documents
    const fieldAccept = documentFilter({ entity: fields.entity }, {})
    const accept = (doc) => (book === null || doc.workId === book) && (fieldAccept === null || fieldAccept(doc))
    const titleTiers = titleTiersFor(documents, parsed.textTokens, accept)
    const matches = this.entityIndex.match(parsed, { accept, matchAllAccepted: !freeText, partialRequires })

    // The exact names are few; their passage counts decide which of them comes first.
    const exact = Array.from(titleTiers).filter(([, tier]) => tier === 0).map(([docId]) => documents[docId])
    exact.sort((left, right) => compareSortKeys(left.sortKey, right.sortKey))
    for (const doc of exact.slice(0, RANKED_ENTITY_COUNT_LIMIT)) await this.#entityPassageCount(doc)

    const candidates = new Map()
    for (const [docId, tier] of titleTiers) {
      const doc = documents[docId]
      candidates.set(docId, { kind: 'entity', docId, bucket: SCORE.ALL_TOKENS, exactName: tier === 0, rank: [1, tier, KIND_ORDER.entity, -this.#knownPassageCount(doc), ...doc.sortKey] })
    }
    for (const match of matches) {
      if (candidates.has(match.docId)) continue
      const doc = documents[match.docId]
      candidates.set(match.docId, { kind: 'entity', docId: match.docId, bucket: match.bucket, rank: [2, BAND_ORDER[match.bucket], missingTokens(match), KIND_ORDER.entity, ...doc.sortKey] })
    }
    return Array.from(candidates.values())
  }

  // Realms, countries, cities and landmarks of the world map whose names match the typed
  // words (map-names.mjs), ranked among the people and places by how closely the name matches.
  #featureCandidates(parsed, typedText) {
    const index = this.mapIndex
    if (!index || !hasFreeText(parsed)) return []
    // The map's own order (its leading results spread over realms, cities, countries and
    // places) is kept: each result ranks in the band of the loosest match before it.
    let band = 0
    return index.match(parsed.textTokens, { typedText }).map((match) => {
      band = Math.max(band, match.tier)
      return {
        kind: 'feature',
        match,
        currentYear: index.currentYear,
        bucket: SCORE.ALL_TOKENS,
        rank: [1, band, KIND_ORDER.feature, match.position],
      }
    })
  }

  // The reader's Notes (archived ones only when asked for) and not-yet-moved Reading notes.
  #noteCandidates(parsed, options, partialRequires) {
    const fields = parsed.fields
    const freeText = hasFreeText(parsed)
    const noteField = Boolean(fields.note || fields.tag || fields.folder)
    if (!freeText && !noteField) return []

    const documents = this.noteIndex.documents
    const fieldAccept = documentFilter({ note: fields.note, tag: fields.tag, folder: fields.folder }, {})
    const accept = (doc) => (options.archived || !doc.archived) && (fieldAccept === null || fieldAccept(doc))
    const titleTiers = titleTiersFor(documents, parsed.textTokens, accept)
    const matches = this.noteIndex.match(parsed, { accept, matchAllAccepted: !freeText && noteField, partialRequires })

    const candidates = new Map()
    for (const [docId, tier] of titleTiers) {
      // A note: query with words of its own still requires those words, and a title holding
      // them is that requirement met.
      candidates.set(docId, { kind: 'note', docId, bucket: SCORE.ALL_TOKENS, rank: [1, tier, KIND_ORDER.note, ...documents[docId].sortKey] })
    }
    for (const match of matches) {
      if (candidates.has(match.docId)) continue
      candidates.set(match.docId, { kind: 'note', docId: match.docId, bucket: match.bucket, rank: [2, BAND_ORDER[match.bucket], missingTokens(match), KIND_ORDER.note, ...documents[match.docId].sortKey] })
    }
    return Array.from(candidates.values())
  }

  // One page entry as the reader sees it.
  async #describe(candidate, parsed) {
    if (candidate.kind === 'passage') {
      const doc = this.index.documents[candidate.preferredDocId]
      const { snippet, occurrences } = this.index.excerpt(doc.docId, parsed)
      return {
        kind: 'passage',
        key: `passage:${doc.corpusId}:${doc.address}`,
        corpusId: doc.corpusId,
        workId: doc.workId,
        bookLabel: this.layout.workLabels.get(doc.workId) ?? doc.workId,
        address: doc.address,
        displayAddress: doc.displayAddress,
        title: doc.displayAddress,
        book: doc.book,
        editionId: doc.editionId,
        editions: candidate.editionIds,
        snippet,
        occurrences,
        score: candidate.bucket,
      }
    }

    if (candidate.kind === 'feature') {
      // Opens the atlas at `year` with `featureKind:featureId` selected (src/screens/app-routes.ts).
      const view = describeMapMatch(candidate.match, candidate.currentYear)
      return {
        kind: 'feature',
        key: `feature:${view.featureId}`,
        ...view,
        snippet: '',
        occurrences: [],
        score: candidate.bucket,
      }
    }

    if (candidate.kind === 'entity') {
      const doc = this.entityIndex.documents[candidate.docId]
      const passageCount = await this.#entityPassageCount(doc)
      return {
        kind: 'entity',
        key: `entity:${doc.entityId}`,
        entityId: doc.entityId,
        entityKind: doc.entityKind,
        corpusId: doc.corpusId,
        workId: doc.workId,
        bookLabel: this.entityBookLabels.get(doc.workId) ?? doc.workId,
        title: doc.title,
        detail: entityDetail(doc.entityKind, passageCount),
        // The name (or another name) is exactly what was typed.
        exactName: candidate.exactName === true,
        passageCount,
        firstPassage: doc.firstPassage,
        snippet: '',
        occurrences: [],
        score: candidate.bucket,
      }
    }

    const doc = this.noteIndex.documents[candidate.docId]
    const { snippet, occurrences } = this.noteIndex.excerpt(doc.docId, parsed)
    if (doc.readingNote) {
      // A per-verse Reading note from before Notes existed: it opens Reading at its verse.
      return {
        kind: 'note',
        key: `reading-note:${doc.corpusId}:${doc.address}`,
        readingNote: true,
        title: doc.title,
        corpusId: doc.corpusId,
        workId: doc.workId,
        address: doc.address,
        displayAddress: doc.displayAddress,
        updatedAt: doc.updatedAt,
        snippet,
        occurrences,
        score: candidate.bucket,
      }
    }
    return {
      kind: 'note',
      key: `note:${doc.noteId}`,
      noteId: doc.noteId,
      title: doc.title || 'Untitled note',
      folder: doc.folderTitle ?? null,
      tags: doc.tags,
      archived: doc.archived,
      updatedAt: doc.updatedAt,
      snippet,
      occurrences,
      score: candidate.bucket,
    }
  }

  // The words of a several-word query rare enough to make a partial match by themselves,
  // judged by how many installed passages hold them (the same measure for notes and names,
  // whose own collections are too small to say what is common). Null when there is no rule
  // to apply: a one-word query, or no passages indexed yet.
  #selectiveTokens(parsed) {
    const tokens = Array.from(new Set(parsed.tokens ?? []))
    const documentCount = this.index.documents.length
    if (tokens.length < 2 || documentCount === 0) return null
    return new Set(tokens.filter((token) => this.index.documentFrequency(token) <= documentCount * COMMON_WORD_SHARE))
  }

  // `edition:ASV` names editions the way readers do: by the initials of the edition's
  // title ("American Standard Version" → ASV, "King James Version …" → KJV), by a word of
  // the title ("Murray"), or by its id. Every installed edition that answers is kept.
  #editionsMatching(value) {
    const wanted = titleKey(value).replaceAll(' ', '')
    const matching = new Set()
    if (!wanted) return matching
    for (const edition of this.layout.editions) {
      const words = titleKey(edition.label).split(' ').filter(Boolean)
      const initials = initialsOf(edition.label)
      if (edition.editionId.toLowerCase() === value.toLowerCase()
        || (wanted.length >= 2 && initials.startsWith(wanted))
        || words.includes(wanted)) {
        matching.add(edition.editionId)
      }
    }
    return matching
  }

  // A book filter names an installed book by id ("three-musketeers") or title ("The Three
  // Musketeers"). A name that matches no installed book keeps nothing rather than everything.
  #workForBook(value) {
    const wanted = titleKey(value)
    for (const [workId, label] of this.layout.workLabels) {
      if (workId.toLowerCase() === value.toLowerCase() || titleKey(label) === wanted) return workId
    }
    for (const [workId, label] of this.entityBookLabels) {
      if (workId.toLowerCase() === value.toLowerCase() || titleKey(label) === wanted) return workId
    }
    return ''
  }

  // ---------------------------------------------------------------------------------
  // suggest() helpers
  // ---------------------------------------------------------------------------------

  // Deterministic final ordering: field > reference > book > entity > token, then
  // lexicographic by value within a kind -- plain lowercased string comparison, never
  // localeCompare, so ordering cannot vary by host locale/ICU version. Capped to
  // SUGGESTION_CAP only after the full ranking, so the cap always drops the "worst"
  // candidates rather than an arbitrary generation-order tail.
  #rankSuggestions(suggestions) {
    const ranked = [...suggestions].sort((left, right) => {
      const rankDelta = SUGGESTION_KIND_RANK[left.kind] - SUGGESTION_KIND_RANK[right.kind]
      if (rankDelta !== 0) return rankDelta
      const leftValue = left.value.toLowerCase()
      const rightValue = right.value.toLowerCase()
      if (leftValue !== rightValue) return leftValue < rightValue ? -1 : 1
      // Case variants ("Alpha" vs "alpha") still need a total order -- raw-value
      // comparison breaks the tie so capped output never depends on insertion order.
      if (left.value === right.value) return 0
      return left.value < right.value ? -1 : 1
    })
    return ranked.slice(0, SUGGESTION_CAP)
  }

  // `field:` completions: offered when the in-progress term (no colon of its own yet) is a
  // prefix of a real KNOWN_FIELDS name -- imported from query-parser.mjs so this can never
  // drift from what the parser actually recognizes.
  #suggestFields(prefixBeforeLastTerm, lastTerm) {
    if (lastTerm.length === 0 || lastTerm.includes(':')) return []
    const needle = lastTerm.toLowerCase()
    const matches = []
    for (const field of KNOWN_FIELDS) {
      if (!field.startsWith(needle)) continue
      matches.push({
        kind: 'field',
        value: `${prefixBeforeLastTerm}${field}:`,
        label: `${field}:`,
        detail: FIELD_SUGGESTION_DETAIL[field],
      })
    }
    return matches
  }

  // A single resolving reference suggestion (never more than one -- the corpus registry's
  // registration order picks the first corpus whose installed edition(s) can parse `input`,
  // mirroring #resolveCanonical's own precedence). Uses corpusService.resolve() directly
  // rather than the #resolveCanonical callback below because the latter discards
  // displayAddress, which is exactly what this suggestion needs to show ("John 3:1", not
  // the internal `bible:osis:JHN.3.1` address form).
  async #suggestReferences(input, bookLabelById) {
    const candidate = input.trim()
    if (candidate.length === 0) return []
    const answer = await this.#firstResolution(candidate)
    if (!answer) return []
    return [{
      kind: 'reference',
      value: answer.resolved.displayAddress,
      label: answer.resolved.displayAddress,
      detail: bookLabelById.get(answer.workId) ?? answer.workId,
    }]
  }

  // The first Work, in registration order, that reads `text` as one of its addresses.
  async #firstResolution(text) {
    for (const corpus of await this.corpusService.listCorpora()) {
      for (const work of corpus.works ?? [{ id: corpus.id }]) {
        try {
          const resolved = await this.corpusService.resolve(corpus.id, text, work.id)
          if (resolved?.ok) return { corpusId: corpus.id, workId: work.id, resolved }
        } catch {
          // Not installed, or not a recognizable address for this Work -- try the next one.
        }
      }
    }
    return null
  }

  // Installed Bible book display names ("John") and Odyssey "Book N" forms, read straight
  // from corpusService.tableOfContents() -- not from the search index -- so this works even
  // before the index has ever been built. Deduplicated per corpus (two installed Bible
  // editions share the same book titles) so the same title is never offered twice.
  async #suggestBooks(lastTerm, wholePartial, corpusLabelById) {
    if (lastTerm.length === 0) return []
    const needles = [lastTerm.toLowerCase()]
    const whole = wholePartial.toLowerCase()
    if (whole !== needles[0]) needles.push(whole)
    const seen = new Set()
    const matches = []
    for (const { corpusId, workId, editionId } of await this.#installedEditions()) {
      const toc = await this.corpusService.tableOfContents(corpusId, editionId)
      for (const book of toc.books ?? []) {
        const title = book.title
        if (typeof title !== 'string' || title.length === 0) continue
        const lowered = title.toLowerCase()
        if (!needles.some((needle) => lowered.startsWith(needle))) continue
        const dedupeKey = `${workId}:${lowered}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        matches.push({ kind: 'book', value: title, label: title, detail: corpusLabelById.get(workId) ?? workId })
      }
    }
    return matches
  }

  // People, places and groups currently in the entity index. A name containing whitespace
  // needs its own quotes to survive query-parser.mjs's `field:"value"` grammar as a single
  // value; a single-word name does not need the `entity:` field restriction at all to be
  // findable, so it is offered bare.
  #suggestEntities(prefixBeforeLastTerm, lastTerm) {
    if (lastTerm.length === 0) return []
    const needle = lastTerm.toLowerCase()
    const seen = new Set()
    const matches = []
    for (const doc of this.entityIndex.documents) {
      const title = doc.title
      if (typeof title !== 'string' || title.length === 0) continue
      if (!title.toLowerCase().startsWith(needle)) continue
      if (seen.has(title)) continue
      seen.add(title)
      const needsQuoting = /\s/.test(title)
      // Completes the term being typed in place -- earlier terms the user already wrote
      // stay part of the query rather than being discarded by the acceptance.
      const clause = needsQuoting ? `entity:"${title}"` : title
      matches.push({
        kind: 'entity',
        value: `${prefixBeforeLastTerm}${clause}`,
        label: title,
        detail: entityDetail(doc.entityKind),
      })
    }
    return matches
  }

  // Top passage-token completions by document frequency (the number of distinct documents a
  // token appears in -- stored directly on each compact posting bucket), read straight
  // from the current postings Map. Excludes the token the user already typed verbatim
  // (completing a word to itself is not a suggestion). Document-frequency ranking only
  // decides which tokens make the cut; #rankSuggestions still re-sorts the survivors
  // lexicographically for the final deterministic order.
  #suggestTokens(prefixBeforeLastTerm, lastTerm) {
    if (lastTerm.length < MIN_TOKEN_SUGGESTION_LENGTH) return []
    const needle = tokenize(lastTerm)[0]?.token ?? ''
    if (needle.length < MIN_TOKEN_SUGGESTION_LENGTH) return []
    const candidates = []
    for (const [token, postingBucket] of this.index.postings) {
      if (token === needle) continue
      if (!token.startsWith(needle)) continue
      candidates.push({ token, documentFrequency: postingBucket.documentFrequency })
    }
    candidates.sort((left, right) => {
      if (left.documentFrequency !== right.documentFrequency) return right.documentFrequency - left.documentFrequency
      return left.token < right.token ? -1 : left.token > right.token ? 1 : 0
    })
    // Completes the word being typed in place, keeping the query's earlier terms.
    return candidates.slice(0, SUGGESTION_CAP).map(({ token }) => ({ kind: 'token', value: `${prefixBeforeLastTerm}${token}`, label: token }))
  }

  // workId -> human label ("bible" -> "Bible", "mhudi" -> "Mhudi"), straight from
  // corpusService.listCorpora() rather than a hand-duplicated constant.
  async #corpusLabelMap() {
    const corpora = await this.corpusService.listCorpora()
    return new Map(corpora.flatMap((corpus) => (corpus.works ?? [{ id: corpus.id, title: corpus.label }]).map((work) => [work.id, work.title])))
  }

  async #resolveCanonical(text) {
    const answer = await this.#firstResolution(text)
    return answer ? { corpusId: answer.corpusId, address: answer.resolved.address } : null
  }

  #corpusCoverage() {
    const seen = new Map()
    for (const doc of this.index.documents) {
      const key = `${doc.corpusId}:${doc.editionId}`
      if (!seen.has(key)) seen.set(key, { corpusId: doc.corpusId, editionId: doc.editionId })
    }
    return Array.from(seen.values())
  }

  // ---------------------------------------------------------------------------------
  // Passage index
  // ---------------------------------------------------------------------------------

  // Ensures the passage index reflects the installed editions before it is queried,
  // building lazily on first use and coalescing concurrent callers onto a single in-flight
  // build. The check-then-set of `this.buildPromise` below is synchronous (no `await`
  // between the `if` and the assignment), which is what makes concurrent callers safe.
  async #ensureIndexed() {
    if (this.buildPromise) return this.buildPromise
    this.buildPromise = this.#computeAndBuild()
    try {
      return await this.buildPromise
    } finally {
      this.buildPromise = null
      this.buildingLabel = null
    }
  }

  async #passageVersionKey() {
    if (typeof this.corpusService?.installedTextVersionKey === 'function') {
      return this.corpusService.installedTextVersionKey()
    }
    return this.corpusService.installedEditionVersionKey()
  }

  async #computeAndBuild() {
    const targetCorpusEpoch = this.corpusEpoch
    const currentEditionVersionKey = await this.#passageVersionKey()
    // The installed text-content fingerprint is the authoritative passage-index identity.
    // Updating only a book's names pack keeps the text fingerprint identical, avoiding a
    // full-library passage rebuild while markEntitiesDirty() refreshes entity search.
    // Several resources may also finish around the same time, and their lifecycle callbacks
    // can arrive after a build that already included those active versions. Epoch dirtiness
    // alone must not rebuild identical text a second time.
    const needsCorpusRebuild = this.forceFullRebuild || this.indexedEditionVersionKey !== currentEditionVersionKey
    if (!needsCorpusRebuild) {
      if (this.corpusDirty || this.indexedCorpusEpoch !== targetCorpusEpoch) {
        this.indexedCorpusEpoch = targetCorpusEpoch
        this.corpusDirty = false
      }
      return
    }

    this.indexStatus = 'building'
    this.buildingLabel = await this.#bookBeingAdded(this.indexedEditionVersionKey, currentEditionVersionKey)
    try {
      await this.#fullRebuild(currentEditionVersionKey, targetCorpusEpoch)
      this.indexStatus = 'ready'
      this.builtAt = new Date().toISOString()
    } catch (error) {
      this.indexStatus = 'error'
      throw error
    }
  }

  // The title of the one book a build adds or updates ("Adding The Three Musketeers to
  // search…"). The first build after a start, a removal, or several books at once have no
  // single name, and the reader is told search is updating instead.
  async #bookBeingAdded(previousKey, currentKey) {
    if (previousKey === null) return null
    const previous = editionPartsByCorpus(previousKey)
    const current = editionPartsByCorpus(currentKey)
    const changed = new Set()
    for (const corpusId of new Set([...previous.keys(), ...current.keys()])) {
      if ((previous.get(corpusId) ?? '') !== (current.get(corpusId) ?? '')) changed.add(corpusId)
    }
    if (changed.size !== 1) return null
    const [corpusId] = changed
    if (!current.has(corpusId)) return null
    try {
      return (await this.#corpusLabelMap()).get(corpusId) ?? null
    } catch {
      return null
    }
  }

  async #fullRebuild(editionVersionKey, targetCorpusEpoch) {
    // The index is entirely rebuildable. Release its previous postings before collecting
    // a replacement so a large offline library never needs enough memory for two complete
    // inverted indexes at once during an install or removal.
    this.index.clear()
    const { docs, layout } = await this.#buildAddressDocs()

    // Document collection is asynchronous. If another edition activated while it was in
    // progress, do not spend memory and CPU tokenizing an already-obsolete generation.
    const versionBeforeBuild = await this.#passageVersionKey()
    if (versionBeforeBuild !== editionVersionKey) {
      this.indexedCorpusEpoch = targetCorpusEpoch
      this.corpusDirty = true
      return
    }

    await this.index.buildAsync({ corpusDocs: docs })
    this.layout = layout
    this.indexedEditionVersionKey = editionVersionKey

    // A second resource can finish activation while this build is collecting documents.
    // Its refresh call increments the epoch and coalesces onto the same build. If the
    // inexpensive installed-version fingerprint now still matches the one this build
    // captured, that resource was already part of these documents and no second full
    // rebuild is needed. A genuinely newer fingerprint stays dirty and rebuilds once.
    const latestEditionVersionKey = await this.#passageVersionKey()
    if (latestEditionVersionKey === editionVersionKey) {
      this.indexedCorpusEpoch = this.corpusEpoch
      this.corpusDirty = false
      this.forceFullRebuild = false
    } else {
      this.indexedCorpusEpoch = targetCorpusEpoch
      this.corpusDirty = true
    }
  }

  async #installedEditions() {
    const corpora = await this.corpusService.listCorpora()
    const editions = []
    for (const corpus of corpora) {
      for (const edition of corpus.editions) {
        if (edition.installed) editions.push({
          corpusId: corpus.id,
          workId: edition.workId ?? corpus.id,
          workLabel: corpus.works?.find((work) => work.id === edition.workId)?.title ?? corpus.label,
          editionId: edition.id,
          editionLabel: edition.label,
        })
      }
    }
    return editions
  }

  // One document per reading unit of every installed edition. Each sorts in book order:
  // the corpus's registration order, the unit's canonical address order, then the edition's
  // catalog order (the first installed edition is the book's default edition).
  async #buildAddressDocs() {
    const docs = []
    const layout = emptyLayout()
    const registrationOrder = corpusIds()

    for (const { corpusId, workId, workLabel, editionId, editionLabel } of await this.#installedEditions()) {
      await yieldToEventLoop()
      const corpusRank = registrationOrder.indexOf(corpusId)
      if (!layout.workRank.has(workId)) layout.workRank.set(workId, layout.workRank.size)
      layout.workLabels.set(workId, workLabel)
      const editionRank = layout.editions.filter((edition) => edition.workId === workId).length
      layout.editions.push({ corpusId, workId, editionId, label: editionLabel, rank: editionRank })

      const units = await this.corpusService.readAllUnits(corpusId, editionId)
      await yieldToEventLoop()
      let sinceYield = 0
      let lastYieldAt = Date.now()
      for (const [unitIndex, unit] of units.entries()) {
        const addressKey = this.corpusService.addressSortKey(corpusId, unit.address) ?? [unitIndex]
        docs.push({
          kind: 'address',
          corpusId,
          workId,
          editionId,
          address: unit.address,
          displayAddress: unit.displayAddress,
          book: unit.book,
          text: unit.text,
          sortKey: [corpusRank, ...addressKey, editionRank],
        })
        sinceYield += 1
        if (sinceYield >= 1000 || (sinceYield >= 100 && Date.now() - lastYieldAt >= 10)) {
          sinceYield = 0
          await yieldToEventLoop()
          lastYieldAt = Date.now()
        }
      }
    }
    return { docs, layout }
  }

  // ---------------------------------------------------------------------------------
  // People-and-places index
  // ---------------------------------------------------------------------------------

  async #ensureEntitiesIndexed() {
    if (!this.graphService || typeof this.graphService.listEntities !== 'function') return
    if (this.entityBuild) return this.entityBuild
    const fingerprint = await this.#graphFingerprint()
    if (fingerprint === this.entityFingerprint || this.entityBuild) return this.entityBuild ?? undefined
    this.entityBuild = this.#buildEntities(fingerprint)
    try {
      return await this.entityBuild
    } finally {
      this.entityBuild = null
    }
  }

  async #buildEntities(fingerprint) {
    let labels = new Map()
    try {
      labels = await this.#corpusLabelMap()
    } catch {
      // Labels only name the book on a result; the people and places are still indexed.
    }
    const docs = []
    for (const [corpusRank, corpusId] of corpusIds().entries()) {
      let offset = 0
      for (;;) {
        let page
        try {
          page = await this.graphService.listEntities(corpusId, { query: '', cap: ENTITY_PAGE_SIZE, offset })
        } catch {
          // A book whose people-and-places data cannot be read right now contributes nothing;
          // the other books are still searchable.
          break
        }
        const entities = page?.entities ?? []
        for (const entity of entities) {
          const doc = entityDocument(entity, corpusId, corpusRank)
          if (doc) docs.push(doc)
        }
        offset += entities.length
        await yieldToEventLoop()
        if (!page?.truncated || entities.length === 0) break
      }
    }
    await this.entityIndex.buildAsync({ libraryDocs: docs })
    this.entityBookLabels = labels
    this.passageCounts = new Map()
    this.entityFingerprint = fingerprint
  }

  // The active versions of every resource the people-and-places data is built from. A new
  // or removed version means the people and places changed.
  async #graphFingerprint() {
    const now = Date.now()
    if (this.graphFingerprintCache && now - this.graphFingerprintCache.at < GRAPH_FINGERPRINT_TTL_MS) {
      return this.graphFingerprintCache.value
    }
    const store = this.corpusService?.resourceStore
    const parts = []
    if (store && typeof store.readActiveManifest === 'function') {
      const resourceIds = new Set()
      for (const entry of listCorpusEntries()) {
        if (!entry.graph) continue
        for (const resourceId of entry.graph.resourceIds ?? [entry.graph.resourceId]) resourceIds.add(resourceId)
      }
      for (const resourceId of resourceIds) {
        const manifest = await store.readActiveManifest(resourceId).catch(() => null)
        if (manifest) parts.push(`${resourceId}@${manifest.sourceVersion}`)
      }
    }
    const value = parts.sort().join('|')
    this.graphFingerprintCache = { value, at: now }
    return value
  }

  #knownPassageCount(doc) {
    if (Number.isInteger(doc.passageCount)) return doc.passageCount
    const count = this.passageCounts.get(doc.entityId)
    return Number.isInteger(count) ? count : 0
  }

  // How many passages name this person or place, looked up once per entity and kept until
  // the people-and-places data changes.
  async #entityPassageCount(doc) {
    if (Number.isInteger(doc.passageCount)) return doc.passageCount
    if (this.passageCounts.has(doc.entityId)) return this.passageCounts.get(doc.entityId)
    let count = null
    try {
      const passages = await this.graphService.entityPassages(doc.entityId)
      if (Number.isInteger(passages?.counts?.references)) count = passages.counts.references
    } catch {
      // Unknown here: the result shows its kind without a count.
    }
    this.passageCounts.set(doc.entityId, count)
    return count
  }

  // ---------------------------------------------------------------------------------
  // Map index
  // ---------------------------------------------------------------------------------

  // Keeps the map index in step with the installed world map. The index is built from the
  // map's name catalog, checked by buildMapNameIndex, and only then put in place whole; one
  // that fails to build is tried again after MAP_RETRY_MS. While the map is not installed or
  // its own index is being prepared nothing on it can be opened, so nothing on it is offered.
  async #ensureMapIndexed() {
    if (!this.mapNames) return
    if (this.mapBuild) return this.mapBuild
    let state
    try {
      state = await this.#mapState()
    } catch {
      state = { status: 'error' }
    }
    if (this.mapBuild) return this.mapBuild
    if (state.status !== 'ready') {
      this.mapIndex = null
      this.mapFingerprint = null
      this.mapStatus = state.status
      return
    }
    const fingerprint = `${MAP_NAME_INDEX_VERSION}:${state.fingerprint}`
    if (fingerprint === this.mapFingerprint && this.mapIndex) {
      this.mapStatus = 'ready'
      return
    }
    if (this.mapFailure?.fingerprint === fingerprint && Date.now() - this.mapFailure.at < MAP_RETRY_MS) {
      this.mapStatus = 'error'
      return
    }
    this.mapBuild = this.#buildMapIndex(fingerprint)
    try {
      return await this.mapBuild
    } finally {
      this.mapBuild = null
    }
  }

  async #buildMapIndex(fingerprint) {
    // The previous index names an earlier map; it is not offered while the new one builds.
    this.mapIndex = null
    this.mapFingerprint = null
    this.mapStatus = 'preparing'
    try {
      const catalog = await this.mapNames.mapNames()
      if (!catalog) {
        this.mapStateCache = null
        return
      }
      if (`${MAP_NAME_INDEX_VERSION}:${catalog.fingerprint}` !== fingerprint) {
        // The map changed while its names were read; the next search reads them again.
        this.mapStateCache = null
        return
      }
      const index = buildMapNameIndex(catalog, { fingerprint })
      this.mapIndex = index
      this.mapFingerprint = fingerprint
      this.mapFailure = null
      this.mapStatus = 'ready'
    } catch {
      this.mapFailure = { fingerprint, at: Date.now() }
      this.mapStatus = 'error'
    }
  }

  async #mapState() {
    const now = Date.now()
    if (this.mapStateCache && now - this.mapStateCache.at < MAP_STATE_TTL_MS) return this.mapStateCache.value
    const value = await this.mapNames.mapNamesState()
    this.mapStateCache = { value, at: now }
    return value
  }

  // What a search says about the map: 'building' while its names are being read (or the map
  // itself is being prepared), otherwise 'ready', 'unavailable' or 'error'.
  #reportedMapStatus() {
    if (this.mapBuild || this.mapStatus === 'preparing') return 'building'
    return this.mapStatus
  }

  // ---------------------------------------------------------------------------------
  // Notes index
  // ---------------------------------------------------------------------------------

  // Coalesces concurrent searches onto one refresh. A refresh never fails a search: an
  // unreadable notebook leaves the previous notes index in place.
  async #refreshNotes() {
    if (!this.noteRefresh) {
      this.noteRefresh = this.#collectNotes()
        .catch(() => undefined)
        .finally(() => {
          this.noteRefresh = null
        })
    }
    return this.noteRefresh
  }

  // NotesStore keeps one parsed snapshot of the notebook and replaces it on every write
  // through the store, so an unchanged snapshot means unchanged notes and costs nothing to
  // check. A new snapshot is compared by a fingerprint of note ids, change times, archive
  // state and folders before anything is rebuilt; a highlight change alone rebuilds nothing.
  // A legacy Reading-note change (markLibraryDirty) or a new set of installed editions (which
  // decides which legacy notes can open their verse) is checked the same way.
  async #collectNotes() {
    const epoch = this.libraryEpoch
    const editionKey = this.indexedEditionVersionKey
    const snapshot = typeof this.notesStore?.getIndex === 'function' ? await this.notesStore.getIndex() : null
    if (this.notesFingerprint !== null && snapshot === this.notesSnapshot && epoch === this.notesEpoch && editionKey === this.notesEditionKey) return

    const notes = snapshot?.documents ?? []
    const folders = new Map()
    if (typeof this.notesStore?.listCollections === 'function') {
      for (const collection of await this.notesStore.listCollections()) folders.set(collection.id, collection.title)
    }
    const fingerprint = [
      `epoch ${epoch}`,
      `editions ${editionKey ?? ''}`,
      ...Array.from(folders, ([id, title]) => `folder ${id} ${title}`),
      ...notes.map((note) => `note ${note.id} ${note.updatedAt} ${note.archived ? 'archived' : ''} ${note.collectionId ?? ''}`),
    ].sort().join('\n')
    this.notesSnapshot = snapshot
    this.notesEpoch = epoch
    this.notesEditionKey = editionKey
    if (fingerprint === this.notesFingerprint) return

    const docs = notes.map((note) => noteDocument(note, folders))
    appendAll(docs, await this.#legacyReadingNoteDocs())
    this.noteIndex.build({ libraryDocs: docs })
    this.notesFingerprint = fingerprint
  }

  // Per-verse Reading notes saved before Notes existed (library/notes/ref-<key>.md) that
  // have not moved into Notes yet. Once the move has run, each moved file is listed in the
  // notebook's migration ledger and is left out here, so nothing shows twice. A note whose
  // key does not lead back to exactly one installed passage is left out too: its key is a
  // lossy file name, and a result that cannot open its verse would be a dead end.
  async #legacyReadingNoteDocs() {
    if (typeof this.libraryStore?.listNotes !== 'function' || typeof this.libraryStore?.getNote !== 'function') return []
    let listed
    try {
      listed = await this.libraryStore.listNotes()
    } catch {
      return []
    }
    const referenceNotes = (listed ?? []).filter((note) => note?.kind === 'ref' && typeof note.id === 'string' && note.id.startsWith('ref:'))
    if (referenceNotes.length === 0) return []

    const moved = await this.#movedLegacySources()
    const pending = referenceNotes.filter((note) => !moved.has(`notes/ref-${note.id.slice('ref:'.length)}.md`))
    if (pending.length === 0) return []

    const passagesByKey = await this.#legacyPassages(new Set(pending.map((note) => note.id.slice('ref:'.length))))
    const docs = []
    for (const note of pending) {
      const passages = passagesByKey.get(note.id.slice('ref:'.length)) ?? []
      if (passages.length !== 1) continue
      let markdown
      try {
        markdown = (await this.libraryStore.getNote(note.id))?.markdown
      } catch {
        continue
      }
      const text = noteSearchText(markdown ?? '')
      if (!text) continue
      const [passage] = passages
      docs.push({
        kind: 'note',
        readingNote: true,
        corpusId: passage.corpusId,
        workId: passage.workId ?? passage.corpusId,
        address: passage.address,
        displayAddress: passage.displayAddress,
        title: passage.displayAddress,
        titleKeys: [titleKey(passage.displayAddress)],
        text,
        tags: [],
        archived: false,
        updatedAt: note.updatedAt,
        sortKey: [-(Date.parse(note.updatedAt) || 0), note.id],
      })
    }
    return docs
  }

  async #movedLegacySources() {
    const root = this.libraryStore?.rootDirectory
    if (typeof root !== 'string') return new Set()
    try {
      const ledger = JSON.parse(await readFile(join(root, 'notebook', 'migrations.json'), 'utf8'))
      const sources = Array.isArray(ledger?.items) ? ledger.items.map((item) => item?.source) : []
      return new Set(sources.filter((source) => typeof source === 'string').map((source) => source.replaceAll('\\', '/')))
    } catch {
      // No ledger yet (nothing has moved), or an unreadable one: every legacy note still counts.
      return new Set()
    }
  }

  // Every installed passage whose address produces one of the wanted legacy keys. Computed
  // forward from real addresses (never by reversing a key), and remembered until an edition
  // or the wanted keys change.
  async #legacyPassages(wantedKeys) {
    const versionKey = await this.#passageVersionKey()
    const wantedSignature = Array.from(wantedKeys).sort().join('\n')
    if (this.legacyKeys?.versionKey === versionKey && this.legacyKeys.wanted === wantedSignature) return this.legacyKeys.passages

    const passages = new Map()
    for (const { corpusId, editionId } of await this.#installedEditions()) {
      let units
      try {
        units = await this.corpusService.readAllUnits(corpusId, editionId)
      } catch {
        continue
      }
      for (const unit of units) {
        const key = legacyReferenceKey(unit.address)
        if (!key || !wantedKeys.has(key)) continue
        const known = passages.get(key) ?? []
        if (!known.some((entry) => entry.corpusId === corpusId && entry.address === unit.address)) {
          known.push({ corpusId, address: unit.address, displayAddress: unit.displayAddress })
        }
        passages.set(key, known)
      }
    }
    this.legacyKeys = { versionKey, wanted: wantedSignature, passages }
    return passages
  }
}

// ---------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

function emptyLayout() {
  return { workRank: new Map(), workLabels: new Map(), editions: [] }
}

function searchOptions(request) {
  const offset = Number(request.offset)
  const limit = Number(request.limit)
  const kind = typeof request.kind === 'string' && request.kind.trim().length > 0 ? request.kind.trim().toLowerCase() : null
  return {
    q: typeof request.q === 'string' ? request.q : '',
    kind,
    book: typeof request.book === 'string' && request.book.trim().length > 0 ? request.book.trim() : null,
    corpus: typeof request.corpus === 'string' && request.corpus.length > 0 ? request.corpus : undefined,
    edition: typeof request.edition === 'string' && request.edition.length > 0 ? request.edition : undefined,
    archived: request.archived === true || request.archived === 'true',
    offset: Number.isFinite(offset) && offset > 0 ? Math.trunc(offset) : 0,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(Math.trunc(limit), MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
  }
}

// A field that only makes sense for one kind of result keeps only that kind: note:, tag:
// and folder: search Notes, entity: searches people and places, address: searches passages.
// book: and edition: narrow the passages without hiding the people, places, map and notes
// the same words find.
function kindsAllowedByFields(fields) {
  let kinds = new Set(['entity', 'feature', 'note', 'passage'])
  const keep = (kind) => {
    kinds = new Set(kinds.has(kind) ? [kind] : [])
  }
  if (fields.note || fields.tag || fields.folder) keep('note')
  if (fields.entity) keep('entity')
  if (fields.address) keep('passage')
  return kinds
}

// Resolves true when `promise` settles within `milliseconds`, false otherwise; the promise
// keeps running either way, and its failure is reported through the index status rather
// than thrown here.
function settlesWithin(promise, milliseconds) {
  // An unbounded wait (a measuring script, a caller that needs the complete answer) simply
  // waits; Node would otherwise clamp an infinite timeout to one millisecond.
  if (!Number.isFinite(milliseconds)) return Promise.resolve(promise).then(() => true, () => true)
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), milliseconds)
  })
  return Promise.race([Promise.resolve(promise).then(() => true, () => true), timeout]).finally(() => clearTimeout(timer))
}

function missingTokens(match) {
  return match.bucket === SCORE.PARTIAL ? match.tokenCount - match.matchedTokens : 0
}

// One result per passage. A passage's band is the best band any of its editions reached;
// its snippet comes from the edition with the most occurrences in that band (ties go to the
// book's default edition, the first installed one), and every edition that matched is
// listed on it in catalog order.
export function mergePassageMatches(matches, documents) {
  const byPassage = new Map()
  for (const match of matches) {
    const doc = documents[match.docId]
    const key = `${doc.corpusId}\u0000${doc.address}`
    let passage = byPassage.get(key)
    if (!passage) {
      passage = { kind: 'passage', corpusId: doc.corpusId, workId: doc.workId, bucket: match.bucket, matchedTokens: match.matchedTokens, tokenCount: match.tokenCount, matches: [] }
      byPassage.set(key, passage)
    }
    passage.bucket = Math.min(passage.bucket, match.bucket)
    passage.matchedTokens = Math.max(passage.matchedTokens, match.matchedTokens)
    passage.matches.push(match)
  }

  const passages = []
  for (const passage of byPassage.values()) {
    const editionRank = (match) => documents[match.docId].sortKey.at(-1)
    const best = passage.matches
      .filter((match) => match.bucket === passage.bucket)
      .sort((left, right) => right.occurrenceCount - left.occurrenceCount || editionRank(left) - editionRank(right) || left.docId - right.docId)[0]
    const editionIds = [...passage.matches]
      .sort((left, right) => editionRank(left) - editionRank(right))
      .map((match) => documents[match.docId].editionId)
    const order = documents[best.docId].sortKey.slice(0, -1)
    // The typed reference itself comes before everything, exact names included.
    const group = passage.bucket === SCORE.CANONICAL ? 0 : 2
    passages.push({
      kind: 'passage',
      corpusId: passage.corpusId,
      workId: passage.workId,
      bucket: passage.bucket,
      preferredDocId: best.docId,
      editionIds,
      rank: [group, BAND_ORDER[passage.bucket], missingTokens(passage), KIND_ORDER.passage, ...order],
    })
  }
  return passages
}

// Which documents' names match the typed words, and how closely: 0 the name is exactly the
// words, 1 the name begins with them as whole words ("Garden" → "Garden of Eden", while "the"
// never makes "Thebes" a name match), 2 every typed word is a word of the name ("Eden" →
// "Rivers of Eden"). Other names (aliases) count like the main one.
export function titleTiersFor(documents, textTokens, accept) {
  const tiers = new Map()
  if (!Array.isArray(textTokens) || textTokens.length === 0) return tiers
  const queryKey = textTokens.join(' ')
  for (const doc of documents) {
    if (!accept(doc)) continue
    const tier = titleTier(doc.titleKeys ?? [], queryKey, textTokens)
    if (tier !== null) tiers.set(doc.docId, tier)
  }
  return tiers
}

function titleTier(titleKeys, queryKey, queryTokens) {
  let best = null
  for (const key of titleKeys) {
    if (!key) continue
    let tier = null
    if (key === queryKey) tier = 0
    else if (key.startsWith(`${queryKey} `)) tier = 1
    else {
      const words = key.split(' ')
      if (queryTokens.every((token) => words.includes(token))) tier = 2
    }
    if (tier !== null && (best === null || tier < best)) best = tier
    if (best === 0) break
  }
  return best
}

// "American Standard Version (1901)" → "asv": the initials of the capitalized words.
function initialsOf(label) {
  return (label.match(/\p{Lu}[\p{L}\p{N}]*/gu) ?? []).map((word) => word[0]).join('').toLowerCase()
}

// installedEditionVersionKey() parts ("bible:web-updated:2026-…") grouped by Work id.
function editionPartsByCorpus(versionKey) {
  const byCorpus = new Map()
  for (const part of (versionKey ?? '').split('|')) {
    if (!part) continue
    const corpusId = part.split(':')[0]
    byCorpus.set(corpusId, [byCorpus.get(corpusId), part].filter(Boolean).join('|'))
  }
  return byCorpus
}

function entityDocument(entity, corpusId, corpusRank) {
  if (!entity || typeof entity.id !== 'string' || typeof entity.label !== 'string' || entity.label.length === 0) return null
  const aliases = Array.isArray(entity.aliases) ? entity.aliases.filter((alias) => typeof alias === 'string' && alias.length > 0) : []
  const doc = {
    kind: 'entity',
    entityId: entity.id,
    corpusId,
    workId: entity.workId ?? corpusId,
    entityKind: entity.kind,
    title: entity.label,
    extra: aliases.join('\n'),
    titleKeys: [titleKey(entity.label), ...aliases.map(titleKey)],
    firstPassage: typeof entity.anchor === 'string' ? entity.anchor : null,
    sortKey: [corpusRank, titleKey(entity.label), entity.id],
  }
  if (Number.isInteger(entity.mentionCount)) doc.passageCount = entity.mentionCount
  return doc
}

function noteDocument(note, folders) {
  const folderTitle = note.collectionId ? folders.get(note.collectionId) ?? null : null
  const tags = Array.isArray(note.tags) ? note.tags : []
  // Links collected before captures were written into the text still name what they point
  // at, so their labels stay findable.
  const collected = Array.isArray(note.links) ? note.links.map((link) => link?.label).filter((label) => typeof label === 'string') : []
  return {
    kind: 'note',
    noteId: note.id,
    title: note.title ?? '',
    titleKeys: [titleKey(note.title)],
    text: noteSearchText(note.markdown),
    extra: [...tags, folderTitle, ...collected].filter(Boolean).join('\n'),
    tags,
    folderTitle,
    archived: Boolean(note.archived),
    updatedAt: note.updatedAt,
    // Most recently changed first among equally good matches.
    sortKey: [-(Date.parse(note.updatedAt) || 0), note.id],
  }
}
