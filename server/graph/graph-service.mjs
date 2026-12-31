// Integration layer for the relationship graph (docs/spec.md 7.7, 8.4-8.9). Mirrors
// server/atlas/atlas-service.mjs: it wires each corpus's registry-declared graph builder
// (server/corpus/corpus-registry.mjs `graph` capability -- bible-graph.mjs, odyssey-graph.mjs)
// to the installed resources via ResourceStore, memoizes the built corpus graph by the
// active manifest's sourceVersion, and exposes corpus-neutral, SCOPED graph queries. It never
// returns a whole corpus at once -- a reference or a focused node yields a bounded neighbourhood,
// and when that neighbourhood would exceed the size cap the scope is marked `truncated` so the
// client shows a narrow-your-filter state (spec 11 large-result) instead of an unreadable hairball.
// A REGISTERED corpus that declares no graph capability honestly answers every query empty (the
// same empty graph an uninstalled resource yields); only an UNREGISTERED corpus id is rejected as
// unknown -- a 404-shaped problem, never an empty result standing in for "does not exist".
//
// Every edge is one of three provenances, always distinguishable: PARSED from installed data
// (TIPNR kinship/descent/tribe membership) carries no authoredBy; CURATED seed relationships
// (server/graph/{bible,odyssey}-relationship-claims.mjs) carry authoredBy:'curated' and a cited
// sourceNote; a USER's own claims never live here at all -- they are persisted separately through
// library-store and merged on the client. Authored-claim endpoints are resolved by NAME against the
// parsed nodes at read time (never a hard-wired id); a claim whose endpoints do not both resolve is
// dropped with a warning rather than drawn as a dangling edge, exactly like an unlocatable route
// stop in atlas-service. Machine-generated node descriptions (TIPNR's AI @Brief field) keep their
// generatedBy:'machine' flag straight from the parser so the client never presents them as
// unqualified fact (spec 6.3).

import { getCorpusEntry, listCorpusEntries, listWorks } from '../corpus/corpus-registry.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../resource-catalog.mjs'
import { emptyGraph, expandReferenceAddresses, normalizeEntityLabel } from './corpus-graph.mjs'
import { clearCrossBookPeopleCache, DEFAULT_CROSS_BOOK_PEOPLE_PATH, loadCrossBookPeopleIndex } from './cross-book-people.mjs'
import { clearBibleMultilingualNamesCache, editionLanguageForBible, loadBibleMultilingualNamesSync, multilingualFormsForBibleEntry } from './bible-multilingual-names.mjs'
import { odysseyReadingEntityEntries } from './odyssey-graph.mjs'

// Graph-building helpers moved into corpus-graph.mjs/bible-graph.mjs with the registry
// refactor; re-exported here so every pre-existing import path keeps working.
export { buildNormalizedLabelIndex, deriveCoMentionEdges, expandReferenceAddresses, normalizeEntityLabel } from './corpus-graph.mjs'
export { buildBibleEntityIndex } from './bible-graph.mjs'

const DEFAULT_SCOPE_CAP = 200

// listEntities' own cap convention (issue #21 graph discovery): a plain directory listing/
// autocomplete feed needs a much smaller default page than a neighbourhood scope (which already
// shows a bounded but substantial subgraph) -- 50 is a comfortable single screenful, 200 mirrors
// DEFAULT_SCOPE_CAP as the same hard ceiling a caller can ask for.
const ENTITY_LIST_DEFAULT_CAP = 50
const ENTITY_LIST_MAX_CAP = 200

// The front door's "Start with someone" shelf holds 4-6 cards (mockup 19); six is the
// ceiling and the per-corpus candidate pool the interleave draws from.
const SHELF_CAP = 6

// How long #resolveActiveKey trusts its last manifest read before re-verifying from disk (see that
// method's own comment). Chosen to comfortably cover one request's worth of calls -- a real
// re-acquisition landing mid-window is picked up on the very next request either way -- while
// still being far below any timescale a human would call "stale".
const ACTIVE_KEY_TTL_MS = 2000
const BIBLE_NODE_METADATA_CACHE = new WeakMap()
const BIBLE_CHAPTER_FALLBACK_CACHE = new WeakMap()
const GRAPH_NODES_BY_ID_CACHE = new WeakMap()

const BIBLE_VERSE_PARTS_RE = /^bible:osis:([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/

// Generic titles, theological epithets, cardinal directions, geographic nouns, demonyms,
// and short common English/Norwegian words that must never enter chapter-context fallback
// (they still match on exact-verse TIPNR attestations when explicitly attested there).
const UNSAFE_FALLBACK_FORMS = new Set([
  'god', 'lord', 'spirit', 'christ', 'messiah', 'son', 'father', 'mother', 'king', 'queen',
  'prince', 'priest', 'prophet', 'rabbi', 'master', 'teacher', 'apostle', 'angel', 'devil',
  'satan', 'almighty', 'most high', 'holy one', 'word', 'lamb', 'shepherd', 'servant',
  'caesar', 'pharaoh', 'emperor', 'governor', 'tetrarch', 'centurion', 'israel',
  'jew', 'jews', 'jewish', 'gentile', 'gentiles', 'greek', 'greeks', 'roman', 'romans',
  'hebrew', 'hebrews', 'samaritan', 'samaritans', 'egyptian', 'egyptians', 'canaanite',
  'canaanites', 'philistine', 'philistines', 'syrian', 'syrians', 'assyrian', 'assyrians',
  'babylonian', 'babylonians', 'chaldean', 'chaldeans', 'edomite', 'edomites', 'moabite',
  'moabites', 'ammonite', 'ammonites', 'amorite', 'amorites', 'hittite', 'hittites',
  'midianite', 'midianites', 'levite', 'levites', 'christian', 'christians', 'galilean',
  'galileans', 'nazarene', 'nazarenes', 'judean', 'judeans', 'cyrenian', 'cyrenians',
  'athenian', 'athenians', 'corinthian', 'corinthians', 'ephesian', 'ephesians',
  'thessalonian', 'thessalonians', 'berean', 'bereans', 'cyprian', 'cretan', 'cretans',
  'man', 'men', 'woman', 'earth', 'world', 'heaven', 'heavens', 'sky', 'east', 'west',
  'north', 'south', 'sea', 'river', 'mount', 'mountain', 'hill', 'valley', 'plain',
  'plains', 'desert', 'wilderness', 'land', 'city', 'town', 'village', 'house', 'temple',
  'sanctuary', 'holy place', 'altar', 'gate', 'wall', 'well', 'spring', 'brook', 'lake',
  'island', 'coast', 'border', 'borders', 'way', 'road', 'path', 'field', 'garden',
  'forest', 'wood', 'rock', 'stone', 'water', 'waters', 'fire', 'light', 'darkness',
  'day', 'night', 'morning', 'evening', 'year', 'time', 'law', 'covenant', 'truth',
  'life', 'death', 'peace', 'grace', 'faith', 'hope', 'love', 'joy', 'sin', 'evil',
  'good', 'great', 'new', 'old', 'first', 'last', 'high', 'low', 'lower', 'upper',
  'proud', 'proud one', 'beautiful', 'oak', 'on', 'mark', 'lot', 'job', 'ham', 'ram',
  'put', 'nod', 'ben', 'sur', 'hur', 'cos', 'dor', 'dan', 'gad', 'end', 'one', 'all',
  'red', 'big', 'way', 'top', 'sun', 'war', 'art', 'act', 'age', 'air', 'arm', 'bar',
  'bed', 'bit', 'box', 'boy', 'car', 'cat', 'cut', 'did', 'die', 'dog', 'dry', 'ear',
  'eat', 'egg', 'eye', 'far', 'fit', 'fly', 'for', 'fun', 'gas', 'get', 'got', 'had',
  'has', 'hat', 'her', 'hid', 'his', 'hit', 'hot', 'how', 'ice', 'ill', 'its', 'key',
  'kid', 'lay', 'led', 'leg', 'let', 'lie', 'lip', 'mad', 'map', 'may', 'met', 'mix',
  'nor', 'not', 'now', 'off', 'oil', 'our', 'out', 'own', 'pay', 'per', 'pet', 'pie',
  'pig', 'pin', 'pit', 'pop', 'pot', 'pro', 'ran', 'raw', 'rid', 'row', 'rub', 'run',
  'sad', 'sat', 'saw', 'say', 'see', 'set', 'she', 'six', 'sum', 'tax', 'ten', 'the',
  'tie', 'tip', 'toe', 'too', 'try', 'two', 'use', 'van', 'was', 'wet', 'who', 'why',
  'win', 'won', 'yes', 'yet', 'you',
])

function cleanTipnrFallbackForm(form) {
  return String(form ?? '')
    .trim()
    .replace(/\s*\/-\s*/gu, '-')
    .replace(/\s*\/\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function isSafeFallbackForm(form) {
  if (typeof form !== 'string' || form.length < 3) return false
  if (!/^\p{Lu}/u.test(form)) return false
  if (/[\d[\]\/,;()]/u.test(form)) return false
  return !UNSAFE_FALLBACK_FORMS.has(form.toLowerCase())
}

function graphNodesById(graph) {
  if (!graph || typeof graph !== 'object') return new Map()
  let cached = GRAPH_NODES_BY_ID_CACHE.get(graph)
  if (!cached) {
    cached = new Map((graph.nodes ?? []).map((node) => [node.id, node]))
    GRAPH_NODES_BY_ID_CACHE.set(graph, cached)
  }
  return cached
}

function bibleNodeMetadata(graph) {
  if (!graph || typeof graph !== 'object') return new Map()
  let cached = BIBLE_NODE_METADATA_CACHE.get(graph)
  if (!cached) {
    cached = new Map((graph.nodes ?? []).map((node) => [node.id, { label: node.label, kind: node.kind }]))
    BIBLE_NODE_METADATA_CACHE.set(graph, cached)
  }
  return cached
}

// Builds a memoized per-graph chapter-context index over canonical TIPNR entityIndex entries
// (person & place nodes only). Used exclusively by bibleReadingEntityEntries for Reading so
// translations printing explicit proper names where NA28/BHS used pronouns (e.g. "Jesus"/
// "Iesus" in Mark 11:11,12,14,15,17,19) highlight them honestly without ever guessing between
// same-named people/places in a book (two Marys, two Judases, two Johns, etc.) or matching
// non-existent chapters (e.g. GEN.999.1).
function bibleChapterFallbackIndex(graph) {
  if (!graph || typeof graph !== 'object' || !(graph.entityIndex instanceof Map)) return null
  let cached = BIBLE_CHAPTER_FALLBACK_CACHE.get(graph)
  if (cached) return cached

  const nodesById = bibleNodeMetadata(graph)
  const deuterocanonAddresses = graph.deuterocanonEntityIndex
  const existingChapters = new Set()
  const bookNodeVerseCount = new Map() // book -> Map(nodeId -> distinct verse count)
  const bookLabelOwners = new Map() // book -> Map(cleanLabel -> Set(nodeId))
  const bookFormNodeCounts = new Map() // book -> Map(form -> Map(nodeId -> verseCount))
  const chapterFormOwners = new Map() // chapterKey -> Map(form -> Set(nodeId))
  const chapterNodeForms = new Map() // chapterKey -> Map(nodeId -> Set(form))

  const addSet = (outer, outerKey, innerKey, value) => {
    let mid = outer.get(outerKey)
    if (!mid) { mid = new Map(); outer.set(outerKey, mid) }
    let set = mid.get(innerKey)
    if (!set) { set = new Set(); mid.set(innerKey, set) }
    set.add(value)
  }
  const incNestedCount = (outer, outerKey, innerKey, leafKey) => {
    let mid = outer.get(outerKey)
    if (!mid) { mid = new Map(); outer.set(outerKey, mid) }
    let leaf = mid.get(innerKey)
    if (!leaf) { leaf = new Map(); mid.set(innerKey, leaf) }
    leaf.set(leafKey, (leaf.get(leafKey) ?? 0) + 1)
  }
  const incCount = (outer, outerKey, innerKey) => {
    let mid = outer.get(outerKey)
    if (!mid) { mid = new Map(); outer.set(outerKey, mid) }
    mid.set(innerKey, (mid.get(innerKey) ?? 0) + 1)
  }

  for (const [address, entries] of graph.entityIndex) {
    if (deuterocanonAddresses?.has(address)) continue
    const match = address.match(BIBLE_VERSE_PARTS_RE)
    if (!match) continue
    const book = match[1]
    const chapter = Number(match[2])
    const chapterKey = `${book}.${chapter}`
    existingChapters.add(chapterKey)

    for (const entry of entries ?? []) {
      if (!entry?.key || entry.key.startsWith('bible:deuterocanon:')) continue
      const meta = nodesById.get(entry.key)
      if (!meta || (meta.kind !== 'person' && meta.kind !== 'place')) continue

      incCount(bookNodeVerseCount, book, entry.key)

      const cleanLabel = cleanTipnrFallbackForm(meta.label)
      if (isSafeFallbackForm(cleanLabel)) {
        addSet(bookLabelOwners, book, cleanLabel, entry.key)
      }

      // Places take only their clean canonical TIPNR label when actually attested as that
      // place name at this verse (avoiding OpenBible's noisy alias strings like "Mount",
      // "Lower", "Proud", or demonym-only attestations like "Egyptian"/"Greek"). People
      // take only safe TIPNR-attested proper name forms actually present in entry.forms
      // (so a verse attesting Judah only as "Jew" never injects "Judah" into the book).
      const candidateForms = new Set()
      if (meta.kind === 'place') {
        if (isSafeFallbackForm(cleanLabel)) {
          const cleanLower = cleanLabel.toLowerCase()
          const attestedAsPlace = (entry.forms ?? []).some((rawForm) => cleanTipnrFallbackForm(rawForm).toLowerCase() === cleanLower)
          if (attestedAsPlace) candidateForms.add(cleanLabel)
        }
      } else {
        for (const rawForm of entry.forms ?? []) {
          const clean = cleanTipnrFallbackForm(rawForm)
          if (isSafeFallbackForm(clean)) candidateForms.add(clean)
        }
      }

      for (const form of candidateForms) {
        incNestedCount(bookFormNodeCounts, book, form, entry.key)
        addSet(chapterFormOwners, chapterKey, form, entry.key)
        addSet(chapterNodeForms, chapterKey, entry.key, form)
      }
    }
  }

  cached = {
    existingChapters,
    bookNodeVerseCount,
    bookLabelOwners,
    bookFormNodeCounts,
    chapterFormOwners,
    chapterNodeForms,
    resolvedChapters: new Map(),
  }
  BIBLE_CHAPTER_FALLBACK_CACHE.set(graph, cached)
  return cached
}

function isUnambiguousFallbackForm(index, nodesById, book, chapterKey, nodeId, form) {
  const chapterOwners = index.chapterFormOwners.get(chapterKey)?.get(form)
  if (chapterOwners && (chapterOwners.size > 1 || (chapterOwners.size === 1 && !chapterOwners.has(nodeId)))) {
    return false
  }
  const bookOwners = index.bookFormNodeCounts.get(book)?.get(form)
  if (!bookOwners || !bookOwners.has(nodeId)) return false

  const meta = nodesById.get(nodeId)
  const cleanLabel = cleanTipnrFallbackForm(meta?.label)
  // A non-canonical secondary alias (e.g. "Abram", "Sarai", "Jacob", "Belteshazzar") must be
  // attested at least twice in the book to enter chapter fallback, preventing 1-off genealogy
  // textual variants (like "Juda" on Joda or "Sala" on Salmon in Luke 3) from bleeding across
  // verses onto different ancestors.
  if (form !== cleanLabel && (bookOwners.get(nodeId) ?? 0) < 2) return false
  if (bookOwners.size === 1) return true

  // Dominant canonical-label rule: when a book's major figure (e.g. Jesus in Matthew, 150+
  // verses) shares their exact canonical label only with a 1-verse secondary textual variant
  // on a differently-labelled node in another chapter (e.g. "Jesus Barabbas" at Mat 27:16),
  // keep the name unambiguous outside that secondary node's chapter. Same-label figures
  // (multiple Marys, Johns, Judases, Jameses, Simons, Herods, Antiochs) always drop.
  if (form !== cleanLabel) return false
  if ((index.bookLabelOwners.get(book)?.get(form)?.size ?? 0) !== 1) return false
  if ((bookOwners.get(nodeId) ?? 0) < 10) return false
  for (const [otherId, count] of bookOwners) {
    if (otherId === nodeId) continue
    if (count > 1) return false
    if (index.chapterNodeForms.get(chapterKey)?.get(otherId)?.has(form)) return false
  }
  return true
}

function bibleChapterFallbackEntries(graph, address) {
  const match = typeof address === 'string' ? address.match(BIBLE_VERSE_PARTS_RE) : null
  if (!match) return []
  const index = bibleChapterFallbackIndex(graph)
  if (!index) return []
  const book = match[1]
  const chapter = Number(match[2])
  const chapterKey = `${book}.${chapter}`
  if (!index.existingChapters.has(chapterKey)) return []

  const cached = index.resolvedChapters.get(chapterKey)
  if (cached) return cached

  const nodesById = bibleNodeMetadata(graph)
  const formsByNode = new Map()
  const addForm = (nodeId, form) => {
    let forms = formsByNode.get(nodeId)
    if (!forms) { forms = new Set(); formsByNode.set(nodeId, forms) }
    forms.add(form)
  }

  // 1. Same-chapter unambiguous person & place names.
  for (const [nodeId, forms] of index.chapterNodeForms.get(chapterKey) ?? []) {
    for (const form of forms) {
      if (isUnambiguousFallbackForm(index, nodesById, book, chapterKey, nodeId, form)) {
        addForm(nodeId, form)
      }
    }
  }

  // 2. Adjacent-chapter main book protagonists (person attested >= 5 verses in this book,
  // unambiguous in this book) so a Gospel chapter where critical Greek uses only pronouns
  // (e.g. Mark 4, Luke 11) still highlights explicit "Jesus"/"Iesus" printed by translations.
  const bookCounts = index.bookNodeVerseCount.get(book)
  const bookForms = index.bookFormNodeCounts.get(book)
  for (const adjChapter of [chapter - 1, chapter + 1]) {
    if (adjChapter < 1) continue
    const adjKey = `${book}.${adjChapter}`
    for (const [nodeId, forms] of index.chapterNodeForms.get(adjKey) ?? []) {
      const meta = nodesById.get(nodeId)
      if (meta?.kind !== 'person') continue
      if ((bookCounts?.get(nodeId) ?? 0) < 5) continue
      for (const form of forms) {
        if ((bookForms?.get(form)?.get(nodeId) ?? 0) < 5) continue
        if (isUnambiguousFallbackForm(index, nodesById, book, chapterKey, nodeId, form)) {
          addForm(nodeId, form)
        }
      }
    }
  }

  const entries = []
  for (const [nodeId, forms] of formsByNode) {
    if (forms.size === 0) continue
    const meta = nodesById.get(nodeId)
    entries.push({
      key: nodeId,
      ...(meta?.label ? { label: meta.label } : {}),
      ...(meta?.kind ? { kind: meta.kind } : {}),
      forms: [...forms],
      fallback: true,
    })
  }
  index.resolvedChapters.set(chapterKey, entries)
  return entries
}

/** Pure edition-aware merge used by the Bible reader after the corpus graph is built. */
export function bibleReadingEntityEntries(graph, address, editionId) {
  const nodesById = bibleNodeMetadata(graph)
  const deuterocanonEntries = graph?.deuterocanonEntityIndex?.get(address)
  const editionEntries = (entries, { includeForms = true } = {}) => (entries ?? []).flatMap((entry) => {
    const forms = entry.formsByEdition?.get?.(editionId) ?? entry.formsByEdition?.[editionId] ?? []
    const spans = entry.spansByEdition?.get?.(editionId) ?? entry.spansByEdition?.[editionId] ?? []
    if ((!includeForms || forms.length === 0) && spans.length === 0) return []
    return [{
      key: entry.key,
      ...(includeForms && forms.length > 0 ? { forms } : {}),
      ...(spans.length > 0 ? { spans } : {}),
    }]
  })
  const sources = []
  if (deuterocanonEntries && editionId) sources.push(editionEntries(deuterocanonEntries))
  else sources.push(graph?.entityIndex?.get(address) ?? [])
  if (editionId) sources.push(editionEntries(graph?.collectiveEntityIndex?.get(address)))
  if (editionId) sources.push(editionEntries(graph?.editionNameEntityIndex?.get(address), { includeForms: false }))

  const language = !deuterocanonEntries && editionId ? editionLanguageForBible(editionId) : null
  const multilingualPack = language ? loadBibleMultilingualNamesSync() : null
  const nativeAtAddress = (language === 'hbo' || language === 'grc')
    ? graph?.nativeEntityIndex?.get?.(address) ?? null
    : null
  const nativeByNode = (language === 'hbo' || language === 'grc')
    ? graph?.nativeFormsByNodeId ?? null
    : null

  const nativeFormsFor = (nodeId, canonicalForms, meta, isFallback = false) => {
    if (language !== 'hbo' && language !== 'grc') return []
    const out = []
    if (!isFallback) {
      for (const form of nativeAtAddress?.get?.(nodeId)?.[language] ?? []) {
        if (form && !out.includes(form)) out.push(form)
      }
    }
    // For Septuagint Greek on OT verses (where the verse sub-record only carries Hebrew)
    // and for unambiguous chapter-context fallback entries, also surface the node's own
    // canonical TIPNR Hebrew/Greek headword when its canonical name is attested here.
    const cleanLabel = cleanTipnrFallbackForm(meta?.label).toLowerCase()
    const attestsCanonical = isFallback || !cleanLabel || (canonicalForms ?? []).some(
      (form) => cleanTipnrFallbackForm(form).toLowerCase() === cleanLabel,
    )
    if (attestsCanonical) {
      for (const form of nativeByNode?.get?.(nodeId)?.[language] ?? []) {
        if (form && !out.includes(form)) out.push(form)
      }
    }
    return out
  }

  const entriesByKey = new Map()
  for (const entries of sources) {
    for (const entry of entries) {
      const existing = entriesByKey.get(entry.key)
      const meta = nodesById.get(entry.key)
      const forms = [...new Set([...(existing?.forms ?? []), ...(entry.forms ?? [])])]
      const spans = [...new Map([...(existing?.spans ?? []), ...(entry.spans ?? [])].map((span) => [
        `${span.start}:${span.end}:${span.label ?? ''}`,
        span,
      ])).values()]
      entriesByKey.set(entry.key, {
        key: entry.key,
        ...(meta?.label ? { label: meta.label } : {}),
        ...(meta?.kind ? { kind: meta.kind } : {}),
        ...(forms.length > 0 ? { forms } : {}),
        ...(spans.length > 0 ? { spans } : {}),
      })
    }
  }

  if (language) {
    for (const [key, entry] of entriesByKey) {
      const meta = nodesById.get(key)
      const baseForms = entry.forms ?? []
      const localizedForms = [
        ...nativeFormsFor(key, baseForms, meta, false),
        ...multilingualFormsForBibleEntry(multilingualPack, key, baseForms, language, meta),
      ]
      if (localizedForms.length > 0) {
        entry.forms = [...new Set([...baseForms, ...localizedForms])]
      }
    }
  }

  const results = [...entriesByKey.values()]
  if (!deuterocanonEntries) {
    for (const fallbackEntry of bibleChapterFallbackEntries(graph, address)) {
      const primary = entriesByKey.get(fallbackEntry.key)
      const existingForms = new Set(primary?.forms ?? [])
      const meta = nodesById.get(fallbackEntry.key)
      const localizedFallback = language
        ? [
            ...nativeFormsFor(fallbackEntry.key, fallbackEntry.forms, meta, true),
            ...multilingualFormsForBibleEntry(multilingualPack, fallbackEntry.key, fallbackEntry.forms, language, meta),
          ]
        : []
      const candidateForms = localizedFallback.length > 0
        ? [...new Set([...fallbackEntry.forms, ...localizedFallback])]
        : fallbackEntry.forms
      const additionalForms = candidateForms.filter((form) => !existingForms.has(form))
      if (additionalForms.length === 0) continue
      results.push({
        ...fallbackEntry,
        forms: additionalForms,
        fallback: true,
      })
    }
  }
  return results
}

// A node by id, or, for a name keyed by its first reference ("Sinai@Exo.19.11"), the one node
// of that name keyed by another reference ("Sinai@Exo.3.1-Gal"): the place records and the
// names list sometimes key the same name at different verses. Two or more nodes of the name
// stay ambiguous, so nothing is guessed.
export function findGraphNode(graph, nodeId) {
  const exact = graph.nodes.find((node) => node.id === nodeId)
  if (exact) return exact
  // A link may name a record by its first passage only ("Janoah@Jos.16.6") where the record
  // spans more ("Janoah@Jos.16.6-").
  const extended = graph.nodes.filter((node) => node.id.startsWith(nodeId))
  if (extended.length === 1) return extended[0]
  const at = nodeId.lastIndexOf('@')
  if (at <= 0) return null
  const prefix = nodeId.slice(0, at + 1)
  const named = graph.nodes.filter((node) => node.id.startsWith(prefix))
  if (named.length === 1) return named[0]
  // Several records share the name: the one that mentions the passage the link names
  // ("Abdon@Jos.21.30" is the Abdon of "Abdon@Jos.19.28-1Ch", which Joshua 21:30 mentions).
  const mentioning = named.filter((node) => mentionsPassage(node, nodeId.slice(at + 1)))
  return mentioning.length === 1 ? mentioning[0] : null
}

// Whether a record's passages include "Jos.21.30" (addresses end in ":JOS.21.30").
export function mentionsPassage(node, passage) {
  const suffix = `:${passage.toUpperCase()}`
  return (node.corpusRefs ?? []).some((reference) => typeof reference.start === 'string' && reference.start.toUpperCase().endsWith(suffix))
}

export class GraphService {
  constructor(resourceStore, options = {}) {
    this.resourceStore = resourceStore
    this.crossBookPeoplePath = options.crossBookPeoplePath !== undefined
      ? options.crossBookPeoplePath
      : (process.env.MINNEX_STUDY_CROSS_BOOK_PEOPLE || DEFAULT_CROSS_BOOK_PEOPLE_PATH)
    // Keyed by `${corpusId}:${sourceVersion}`; a re-install changes the version and transparently
    // invalidates the memoized graph (mirrors AtlasService).
    this.cache = new Map()
    // corpusId -> { keyPromise, at } -- see #resolveActiveKey.
    this.activeKeyCache = new Map()
  }

  #isInstalled(resourceId) {
    if (!resourceId || typeof this.resourceStore?.readActiveManifest !== 'function') return Promise.resolve(false)
    return this.resourceStore.readActiveManifest(resourceId).then((m) => Boolean(m)).catch(() => false)
  }

  async #crossBookPeopleIndex() {
    if (!this.crossBookPeoplePath) return null
    return loadCrossBookPeopleIndex(this.crossBookPeoplePath)
  }

  async installedStatus() {
    return {
      historicalMap: await this.#isInstalled('historical-map'),
      bibleEvidence: await this.#isInstalled('bible-evidence'),
      odysseyAnnotations: await this.#isInstalled('odyssey-annotations'),
    }
  }

  // The named reading-decoration lookups study-server.mjs injects into CorpusService (issue #19:
  // entity-linked reading). Kept here, next to the graph data they read, so the composition in
  // study-server stays corpus-neutral: it wires "the graph's reading lookups" without naming any
  // corpus. corpus-registry entries' decorateUnits hooks pick these out of the bag by name.
  async prepareResource(resourceId, { batchActive = false } = {}) {
    const affected = listCorpusEntries().filter((entry) => {
      const graph = entry.graph
      if (!graph) return false
      const resourceIds = graph.resourceIds ?? [graph.resourceId]
      return resourceIds.includes(resourceId)
    })
    for (const entry of affected) {
      if (batchActive && typeof entry.graph?.prepareResource === 'function') {
        await entry.graph.prepareResource(this.resourceStore, resourceId)
      } else {
        await this.#corpusGraph(entry.id)
      }
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  corpusReadingLookups() {
    return {
      bibleEntityLookup: (address, editionId) => this.bibleEntityLookup(address, editionId),
      resolveOdysseyEntityId: (label, key) => this.resolveOdysseyEntityId(label, key),
      odysseyEntityLookup: (book, startLine, endLine, language) => this.odysseyEntityLookup(book, startLine, endLine, language),
      resolveCorpusEntityId: (corpusId, label, key) => this.resolveCorpusEntityId(corpusId, label, key),
      resolveEddaEntityId: (corpusId, label, key) => this.resolveEddaEntityId(corpusId, label, key),
    }
  }

  // ---- Corpus graph construction (memoized by sourceVersion) --------------------------------

  // Resolves `${corpusId}:${sourceVersion}` (or null when not installed), briefly memoized. Every
  // #corpusGraph call used to re-read+re-verify the active manifest from disk even on a cache HIT
  // -- fine for every pre-existing call site (one graph-service call per incoming HTTP request),
  // but issue #19's per-unit Bible entity lookup and per-span Odyssey node-id join can each fire
  // this hundreds of times within a SINGLE passage() call (one per verse/span), which turned a
  // multi-hundred-verse chapter load into that many redundant manifest reads (measured: a
  // 1,533-verse Genesis 1-50 load went from ~3ms to over 1,000ms before this fix). Caching the
  // resolved key for ACTIVE_KEY_TTL_MS collapses a request's whole burst of calls into one real
  // read; markResourcesDirty() still clears it immediately for an explicit invalidation signal.
  async #resolveActiveKey(corpusId, resourceIds) {
    const cached = this.activeKeyCache.get(corpusId)
    if (cached && Date.now() - cached.at < ACTIVE_KEY_TTL_MS) return cached.keyPromise
    const ids = Array.isArray(resourceIds) ? resourceIds : [resourceIds]
    const keyPromise = Promise.all(ids.map(async (resourceId) => {
      const manifest = await this.resourceStore.readActiveManifest(resourceId).catch(() => null)
      return manifest ? `${resourceId}@${manifest.sourceVersion}` : null
    })).then((parts) => {
      const installed = parts.filter(Boolean)
      return installed.length > 0 ? `${corpusId}:${installed.join('+')}` : null
    })
    this.activeKeyCache.set(corpusId, { keyPromise, at: Date.now() })
    return keyPromise
  }

  /** A corpus's whole graph, for a reader of its edges (server/lineage). */
  corpusGraph(corpusId) {
    return this.#corpusGraph(corpusId)
  }

  async #corpusGraph(corpusId) {
    // A corpus with no registry graph declaration (or no registry entry at all -- public
    // queries reject that case before reaching here) has no graph to build.
    const graphSpec = getCorpusEntry(corpusId)?.graph
    if (!graphSpec) return emptyGraph()
    const key = await this.#resolveActiveKey(corpusId, graphSpec.resourceIds ?? graphSpec.resourceId)
    // Not installed is the only state that is honestly an EMPTY graph. A build failure over an
    // installed resource must surface as an error (the client renders an actionable
    // could-not-load state, spec 11) -- never be silently flattened into "no evidence".
    if (!key) return emptyGraph()
    if (!this.cache.has(key)) {
      // A re-install produced a new sourceVersion: evict the superseded parse so memory does not
      // accumulate one full corpus graph per historical version.
      for (const existing of [...this.cache.keys()]) {
        if (existing.startsWith(`${corpusId}:`) && existing !== key) this.cache.delete(existing)
      }
      // Single-flight: cache the in-flight PROMISE so the concurrent scope/groups/events requests
      // a workspace fires together share one parse instead of each triggering a full TIPNR/
      // Odyssey parse. A failed build is uncached so the next request retries rather than pinning
      // the failure, and its rejection propagates to every waiting caller.
      const build = graphSpec.build(this.resourceStore)
      this.cache.set(key, build)
      build.catch(() => {
        if (this.cache.get(key) === build) this.cache.delete(key)
      })
    }
    return this.cache.get(key)
  }

  // ---- Public scoped queries ----------------------------------------------------------------

  // The entities referenced at a reading reference (an OSIS/CTS address), plus their immediate
  // relationships and 1-hop neighbours, bounded to the scope cap. Unknown corpus rejects exactly
  // like listEntities/entitiesAtAddress -- a 404-shaped problem, never an empty scope silently
  // standing in for "this corpus does not exist".
  async nodesAndEdgesForReference(corpusId, address, { cap = DEFAULT_SCOPE_CAP } = {}) {
    const entry = this.#registeredCorpus(corpusId)
    const graph = await this.#corpusGraph(corpusId)
    // A unit-exact address seeds from the corpus's exact attestation index when the registry
    // declares one (the Bible's verse-level index -- the same truth entitiesAtAddress answers
    // with, so the two routes agree about "who is at this verse"), and a looked-up "John 3:16"
    // shows the people of that verse plus their neighbours instead of the whole chapter's
    // cap-hitting tangle. Coarser addresses keep the wider scope behavior. (The Odyssey needs
    // no hook: its scope key is already the exact book.line.)
    const attested = entry.graph?.exactAddressEntries?.(graph, address) ?? null
    const scope = attested
      ? scopeAround(
          graph,
          attested.map((indexEntry) => graphNodesById(graph).get(indexEntry.key)).filter((node) => node !== undefined),
          { cap, expandThroughCoMentions: false },
        )
      : scopeAround(
          graph,
          graph.nodes.filter((node) => nodeMatchesReference(node, address)),
          { cap, expandThroughCoMentions: false },
        )
    const index = await this.#crossBookPeopleIndex()
    return stripAnomalousAuthorityIds(scope, index)
  }

  // The neighbourhood of a focused node out to `depth` hops, bounded to the scope cap.
  async nodesAndEdgesForNode(nodeId, { depth = 1, cap = DEFAULT_SCOPE_CAP } = {}) {
    for (const entry of listCorpusEntries()) {
      if (!entry.graph) continue
      const graph = await this.#corpusGraph(entry.id)
      const start = findGraphNode(graph, nodeId)
      if (start) {
        const scope = scopeByHops(graph, start, { depth, cap })
        const index = await this.#crossBookPeopleIndex()
        return stripAnomalousAuthorityIds(scope, index)
      }
    }
    return emptyScope()
  }

  // Verified cross-book appearances of a person, partitioned strictly against what is currently
  // installed on this device (`installed`) versus downloadable works in the catalog (`available`).
  // Never fabricates passage counts or emits ghost links for uninstalled or missing graph nodes.
  async entityCrossBook(entityId) {
    if (typeof entityId !== 'string' || entityId.trim().length === 0) {
      return { cluster: null, installed: [], available: [] }
    }
    const index = await this.#crossBookPeopleIndex()
    if (!index) return { cluster: null, installed: [], available: [] }

    const anomaly = index.anomalousQidForEntity(entityId)
    const anomalousQid = anomaly
      ? { qid: anomaly.qid, reason: anomaly.reason, detail: anomaly.detail }
      : undefined

    const cluster = index.clusterForEntity(entityId)
    if (!cluster) {
      return anomalousQid
        ? { cluster: null, installed: [], available: [], anomalousQid }
        : { cluster: null, installed: [], available: [] }
    }

    const self = cluster.members.find((member) => member.entityId === entityId)
    const selfWorkKey = self ? `${self.corpusId}\0${self.workId}` : null
    const siblings = cluster.members.filter((member) => (
      member.entityId !== entityId
      && `${member.corpusId}\0${member.workId}` !== selfWorkKey
    ))

    const clusterSummary = summarizeCrossBookCluster(cluster)
    if (siblings.length === 0) {
      return anomalousQid
        ? { cluster: clusterSummary, installed: [], available: [], anomalousQid }
        : { cluster: clusterSummary, installed: [], available: [] }
    }

    // Check the live installed state of each sibling's catalog resource against resourceStore.
    const uniqueResourceIds = [...new Set(siblings.map((member) => member.resourceId ?? member.workId).filter(Boolean))]
    const installedFlags = await Promise.all(
      uniqueResourceIds.map(async (resourceId) => [resourceId, await this.#isInstalled(resourceId)]),
    )
    const installedResources = new Set(installedFlags.filter(([, present]) => present).map(([id]) => id))

    // Load only the corpora that actually have an installed sibling resource.
    const corporaToInspect = [...new Set(
      siblings
        .filter((member) => installedResources.has(member.resourceId ?? member.workId))
        .map((member) => member.corpusId),
    )]
    const corpusNodeMaps = new Map()
    await Promise.all(corporaToInspect.map(async (corpusId) => {
      try {
        const graph = await this.#corpusGraph(corpusId)
        corpusNodeMaps.set(corpusId, graphNodesById(graph))
      } catch {
        corpusNodeMaps.set(corpusId, new Map())
      }
    }))

    const liveCatalog = typeof this.resourceStore?.catalog === 'function' ? this.resourceStore.catalog() : releaseResourceCatalog
    const workTitles = new Map()
    for (const entry of listCorpusEntries()) {
      for (const work of listWorks(entry, liveCatalog)) {
        if (work.id && work.title && !workTitles.has(work.id)) workTitles.set(work.id, work.title)
      }
    }

    const seenWorkEntity = new Set()
    const installedByWork = new Map()
    const installedWorkKeys = new Set()
    const availableByWork = new Map()

    for (const member of siblings) {
      const workEntityKey = `${member.workId}\0${member.entityId}`
      if (seenWorkEntity.has(workEntityKey)) continue
      seenWorkEntity.add(workEntityKey)

      const resourceId = member.resourceId ?? member.workId
      const workKey = `${member.corpusId}\0${member.workId}`
      const workTitle = resolveCrossBookWorkTitle(member.workId, member.corpusId, resourceId, workTitles)

      if (installedResources.has(resourceId)) {
        installedWorkKeys.add(workKey)
        const node = corpusNodeMaps.get(member.corpusId)?.get(member.entityId) ?? null
        if (!node) continue
        const passageCount = Array.isArray(node.corpusRefs) ? node.corpusRefs.length : 0
        const candidate = {
          entityId: member.entityId,
          corpusId: member.corpusId,
          workId: member.workId,
          workTitle,
          label: node.label || member.label,
          passageCount,
          matchMethod: member.matchMethod,
        }
        const existing = installedByWork.get(workKey)
        if (!existing || compareInstalledAppearance(candidate, existing, cluster.label) < 0) {
          installedByWork.set(workKey, candidate)
        }
      } else {
        const resourceDef = typeof this.resourceStore?.findResource === 'function'
          ? this.resourceStore.findResource(resourceId)
          : findResourceDefinition(resourceId)
        if (!resourceDef || resourceDef.held) continue
        const candidate = {
          entityId: member.entityId,
          corpusId: member.corpusId,
          workId: member.workId,
          workTitle,
          resourceId,
          label: member.label,
          matchMethod: member.matchMethod,
        }
        const existing = availableByWork.get(workKey)
        if (!existing || compareAvailableAppearance(candidate, existing, cluster.label) < 0) {
          availableByWork.set(workKey, candidate)
        }
      }
    }

    for (const workKey of installedWorkKeys) availableByWork.delete(workKey)

    const installed = [...installedByWork.values()].sort((a, b) => (
      b.passageCount - a.passageCount
      || compareOrdinal(a.workTitle.toLowerCase(), b.workTitle.toLowerCase())
      || compareOrdinal(a.workTitle, b.workTitle)
      || compareOrdinal(a.entityId, b.entityId)
    ))

    const available = [...availableByWork.values()].sort((a, b) => (
      compareOrdinal(a.workTitle.toLowerCase(), b.workTitle.toLowerCase())
      || compareOrdinal(a.workTitle, b.workTitle)
      || compareOrdinal(a.entityId, b.entityId)
    ))

    return anomalousQid
      ? { cluster: clusterSummary, installed, available, anomalousQid }
      : { cluster: clusterSummary, installed, available }
  }

  // The single-entity passages view (tap a person/place in the reading text -> every passage that
  // mentions them -> open them on the atlas). Searches every graph-capable corpus for the node
  // exactly like nodesAndEdgesForNode -- a not-installed corpus is the same honest empty graph
  // there too -- and returns null for an unknown id so the route answers 404 rather than an empty
  // payload masquerading as a real entity. Payload assembly is buildEntityPassages (pure, tested
  // directly).
  async entityPassages(nodeId) {
    for (const entry of listCorpusEntries()) {
      if (!entry.graph) continue
      const graph = await this.#corpusGraph(entry.id)
      const node = findGraphNode(graph, nodeId)
      if (node) return buildEntityPassages(node, entry.id, graph.events ?? [])
    }
    return null
  }

  // The front door's "Start with someone" shelf (issue #51): the installed corpora's
  // most-attested entities, ranked by connection count × mention count and interleaved
  // across corpora in registration order — computed from the graphs themselves and
  // recomputed whenever the install state changes (#corpusGraph memoizes per
  // sourceVersion), never an authored list. A corpus whose graph is empty contributes
  // nothing; no installed graphs yield an honestly empty shelf.
  async shelf() {
    const perCorpus = []
    for (const entry of listCorpusEntries()) {
      if (!entry.graph) continue
      const graph = await this.#corpusGraph(entry.id)
      const ranked = scoreShelfCandidates(graph.nodes, graph.edges ?? []).slice(0, SHELF_CAP)
      perCorpus.push(ranked.map(({ node, connectionCount, mentionCount }) => {
        const shelfEntry = { id: node.id, corpusId: entry.id, workId: node.workId ?? entry.id, kind: node.kind, label: node.label, connectionCount, mentionCount }
        if (node.corpusCategory) shelfEntry.corpusCategory = node.corpusCategory
        if (node.summary) shelfEntry.summary = node.summary
        if (node.generatedBy) shelfEntry.generatedBy = node.generatedBy
        const anchor = node.corpusRefs?.[0]
        if (anchor) shelfEntry.anchor = anchor.displayAddress ?? anchor.start
        return shelfEntry
      }))
    }
    return { entries: assembleShelf(perCorpus, SHELF_CAP) }
  }

  async groupsForCorpus(corpusId) {
    const graph = await this.#corpusGraph(corpusId)
    return graph.groups.map((group) => ({
      id: group.id,
      label: group.label,
      corpusId: group.corpusId ?? corpusId,
      corpusCategory: group.corpusCategory ?? 'group',
      memberCount: (group.memberIds ?? []).length,
    }))
  }

  async eventsForCorpus(corpusId) {
    const graph = await this.#corpusGraph(corpusId)
    return graph.events ?? []
  }

  // The browsable entity directory + lookup autocomplete (issue #21): matchEntities over the
  // installed corpus graph's own nodes (see that function for the ranking/cap contract). Unknown
  // corpus rejects exactly like entitiesAtAddress (a 404-shaped problem, never an empty/zero
  // result silently standing in for "this corpus does not exist").
  async listEntities(corpusId, options = {}) {
    this.#registeredCorpus(corpusId)
    const graph = await this.#corpusGraph(corpusId)
    const nodes = options.work ? graph.nodes.filter((node) => (node.workId ?? corpusId) === options.work) : graph.nodes
    return matchEntities(nodes, options)
  }

  // Node counts by general kind, for the entity-directory panel (issue #21): countEntities over
  // the installed corpus graph's own nodes, so every displayed count matches what the same kind
  // filter lists. Unknown corpus rejects like listEntities/entitiesAtAddress.
  async entityCounts(corpusId) {
    this.#registeredCorpus(corpusId)
    const graph = await this.#corpusGraph(corpusId)
    return countEntities(graph.nodes)
  }

  // Every entity attested at a reading reference (VERSE/LINE truth when the registry's
  // exact-address hook applies, chapter/line-scope truth otherwise -- the same predicate `scope`
  // uses, deliberately reused rather than re-implemented, so the two routes never disagree about
  // "what is referenced here"), with no edge/neighbourhood expansion. Mirrors corpus-service's
  // unknown-corpus rejection: an unrecognized corpusId is a 404-shaped problem, not an empty list.
  async entitiesAtAddress(corpusId, address) {
    const entry = this.#registeredCorpus(corpusId)
    const graph = await this.#corpusGraph(corpusId)
    // A unit-exact address answers from the corpus's exact attestation index when declared (the
    // Bible's verse-level TIPNR corpusRefs truth), never the chapter-collapsing
    // nodeMatchesReference fallback -- "entities at this verse" must not report the whole
    // chapter. Coarser addresses keep the scope behavior.
    const attested = entry.graph?.exactAddressEntries?.(graph, address) ?? null
    if (attested) {
      const byId = new Map(graph.nodes.map((node) => [node.id, node]))
      return attested
        .map((indexEntry) => byId.get(indexEntry.key))
        .filter((node) => node !== undefined)
        .map((node) => {
          const item = { id: node.id, label: node.label, kind: node.kind }
          if (node.corpusCategory) item.corpusCategory = node.corpusCategory
          return item
        })
    }
    return graph.nodes
      .filter((node) => nodeMatchesReference(node, address))
      .map((node) => {
        const item = { id: node.id, label: node.label, kind: node.kind }
        if (node.corpusCategory) item.corpusCategory = node.corpusCategory
        return item
      })
  }

  // Per-address dated-event coverage for the reference-anchors batch route (the quiet "has a
  // date" badge on reference lists / Study List rows): coveringDatedEvents over the installed
  // corpus graph's own nodes and events -- see that function for the coverage contract. Unknown
  // corpus rejects exactly like listEntities/entitiesAtAddress (a 404-shaped problem, never an
  // empty map silently standing in for "this corpus does not exist").
  async datedEventsCovering(corpusId, addresses) {
    this.#registeredCorpus(corpusId)
    const graph = await this.#corpusGraph(corpusId)
    return coveringDatedEvents(addresses, graph.nodes, graph.events ?? [])
  }

  // issue #19: verse address -> [{ key: node id, forms: [name strings] }] for corpus-service's
  // Bible in-text entity matching. Injected into CorpusService via corpusReadingLookups() (never
  // imported there directly) so corpus-service stays corpus-neutral and never depends on a graph
  // module.
  async bibleEntityLookup(address, editionId) {
    const graph = await this.#corpusGraph('bible')
    return bibleReadingEntityEntries(graph, address, editionId)
  }

  // issue #19: joins an Odyssey Perseus TEI entity span (its own `label`, falling back to its raw
  // `key`) to a graph node id by normalized-name equality ONLY -- never a substring/fuzzy match.
  // Returns undefined (never a guess) when neither normalizes to exactly one graph node's label.
  async resolveOdysseyEntityId(label, key) {
    const graph = await this.#corpusGraph('odyssey')
    const index = graph.normalizedLabelIndex
    if (!index) return undefined
    return index.get(normalizeEntityLabel(label)) ?? index.get(normalizeEntityLabel(key)) ?? undefined
  }

  // Line-range Odyssey entity lookup -> [{ key, label, kind, forms }] for in-text Greek and
  // English (Murray/Butler) people & places decoration via odyssey-adapter.mjs.
  async odysseyEntityLookup(book, startLine, endLine, language) {
    const graph = await this.#corpusGraph('odyssey')
    return odysseyReadingEntityEntries(graph, book, startLine, endLine, language)
  }

  // Joins an Edda apparatus-derived reading span to its own corpus's graph node id by
  // normalized-name equality only -- the same contract as resolveOdysseyEntityId, keyed
  // by whichever Edda corpus is being read.
  async resolveEddaEntityId(corpusId, label, key) {
    return this.resolveCorpusEntityId(corpusId, label, key)
  }

  // Joins a corpus reading span to a graph node by normalized-name equality only.
  // Corpus adapters use this neutral lookup when their parser supplies entity spans.
  async resolveCorpusEntityId(corpusId, label, key) {
    const graph = await this.#corpusGraph(corpusId)
    const index = graph.normalizedLabelIndex
    if (!index) return undefined
    return index.get(normalizeEntityLabel(label)) ?? index.get(normalizeEntityLabel(key)) ?? undefined
  }

  markResourcesDirty() {
    this.cache.clear()
    this.activeKeyCache.clear()
    clearCrossBookPeopleCache()
    clearBibleMultilingualNamesCache()
  }

  // Targeted invalidation for a single resource: only evict cached graphs and active-key
  // entries for corpora whose graph depends on `resourceId`, so updating an unrelated book
  // (e.g. a chaptered-prose novel) never wipes cached Bible/Odyssey graphs.
  markResourceDirty(resourceId) {
    if (!resourceId) {
      this.markResourcesDirty()
      return
    }
    let affectedGraph = false
    for (const entry of listCorpusEntries()) {
      const graph = entry.graph
      if (!graph) continue
      const resourceIds = graph.resourceIds ?? [graph.resourceId]
      if (!resourceIds.includes(resourceId)) continue
      affectedGraph = true
      this.activeKeyCache.delete(entry.id)
      for (const key of [...this.cache.keys()]) {
        if (key.startsWith(`${entry.id}:`)) this.cache.delete(key)
      }
    }
    const resource = typeof this.resourceStore?.findResource === 'function'
      ? this.resourceStore.findResource(resourceId)
      : findResourceDefinition(resourceId)
    if (affectedGraph || resource?.kind === 'corpus' || resource?.kind === 'evidence') {
      clearCrossBookPeopleCache()
    }
  }

  // A corpus id must be a registered corpus before any graph query answers for it; whether it
  // then has any graph CONTENT is #corpusGraph's business (no graph capability, or resource not
  // installed, is the honest empty graph -- see the module comment).
  #registeredCorpus(corpusId) {
    const entry = getCorpusEntry(corpusId)
    if (!entry) throw graphError('unknown-corpus', `Unknown corpus ${corpusId}.`)
    return entry
  }
}

// ---- Pure helpers ---------------------------------------------------------------------------

function emptyScope() {
  return { nodes: [], edges: [], groups: [], memberships: [], events: [] }
}

function summarizeCrossBookCluster(cluster) {
  return {
    id: cluster.id,
    label: cluster.label,
    basis: cluster.basis,
    ...(cluster.qid ? { qid: cluster.qid } : {}),
    ...(cluster.cycleId ? { cycleId: cluster.cycleId } : {}),
  }
}

function resolveCrossBookWorkTitle(workId, corpusId, resourceId, workTitles) {
  const fromWork = workTitles.get(workId)
  if (fromWork) return fromWork
  const resource = resourceId ? findResourceDefinition(resourceId) : null
  if (resource?.title) return resource.title
  const corpus = corpusId ? getCorpusEntry(corpusId) : null
  if (corpus && workId === corpus.id && corpus.label) return corpus.label
  return workId
}

function compareInstalledAppearance(a, b, clusterLabel) {
  if (a.passageCount !== b.passageCount) return b.passageCount - a.passageCount
  const target = clusterLabel.trim().toLowerCase()
  const aExact = a.label.trim().toLowerCase() === target ? 0 : 1
  const bExact = b.label.trim().toLowerCase() === target ? 0 : 1
  if (aExact !== bExact) return aExact - bExact
  return compareOrdinal(a.entityId, b.entityId)
}

function compareAvailableAppearance(a, b, clusterLabel) {
  const target = clusterLabel.trim().toLowerCase()
  const aExact = a.label.trim().toLowerCase() === target ? 0 : 1
  const bExact = b.label.trim().toLowerCase() === target ? 0 : 1
  if (aExact !== bExact) return aExact - bExact
  const primary = (method) => (
    method === 'qid' || method === 'bible-tipnr-bridge' || method === 'odyssey-bridge'
  ) ? 0 : 1
  const aPrimary = primary(a.matchMethod)
  const bPrimary = primary(b.matchMethod)
  if (aPrimary !== bPrimary) return aPrimary - bPrimary
  if (a.label.length !== b.label.length) return a.label.length - b.label.length
  return compareOrdinal(a.entityId, b.entityId)
}

function stripAnomalousAuthorityIds(scope, index) {
  if (!index || !scope || !Array.isArray(scope.nodes) || scope.nodes.length === 0) return scope
  let changed = false
  const nodes = scope.nodes.map((node) => {
    if (!Array.isArray(node.authorityIds) || node.authorityIds.length === 0) return node
    const anomaly = index.anomalousQidForEntity(node.id)
    if (!anomaly) return node
    const badTag = `wikidata:${anomaly.qid}`.toLowerCase()
    const filtered = node.authorityIds.filter((id) => String(id).toLowerCase() !== badTag)
    if (filtered.length === node.authorityIds.length) return node
    changed = true
    const copy = { ...node }
    if (filtered.length > 0) copy.authorityIds = filtered
    else delete copy.authorityIds
    return copy
  })
  return changed ? { ...scope, nodes } : scope
}

function graphError(code, message, details = {}) {
  const error = new Error(message)
  error.resourceFailure = { code, message, details }
  return error
}

// book.chapter (or book.line for Odyssey) prefix used to gather every entity referenced within the
// same chapter/line as the requested address, so a chapter-level reading reference lights up the
// people named in that chapter, not only those matching the exact verse.
function refScopeKey(address) {
  if (typeof address !== 'string') return null
  const tail = address.split(':').pop() ?? ''
  const parts = tail.split('.')
  if (parts.length < 2) return tail.toLowerCase()
  return `${parts[0]}.${parts[1]}`.toLowerCase()
}

function nodeMatchesReference(node, address) {
  const wanted = refScopeKey(address)
  if (!wanted) return false
  // A book-level address (no chapter/line segment -- e.g. the work-URN reference Reading hands
  // over when a whole Odyssey book is open, `...tlg0012.tlg002:1`) matches every entity
  // referenced anywhere in that book; the scope cap + truncated flag keep the result bounded.
  const bookOnly = !wanted.includes('.')
  return (node.corpusRefs ?? []).some((reference) => {
    if (reference.start === address || reference.displayAddress === address) return true
    const key = refScopeKey(reference.start)
    if (key === wanted) return true
    return bookOnly && typeof key === 'string' && key.split('.')[0] === wanted
  })
}

// Plain code-unit string comparison (never localeCompare): the ranking below must be byte-for-byte
// the same on every machine/Node build regardless of installed ICU data, which localeCompare does
// not guarantee (its case/base-letter collation rules can differ across ICU configurations) --
// "fully deterministic" here means independent of locale, not merely stable within one.
function compareOrdinal(a, b) {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

// The pure ranking/capping logic behind GraphService#listEntities (issue #21 graph discovery),
// exported and unit-tested directly with synthetic nodes the same way scopeAround/scopeByHops
// are, since none of it needs installed data to exercise deterministically. Every node whose label
// case-insensitively matches `query` (a substring match; an empty/absent query matches everything)
// and whose kind matches `kind` when given, ranked deterministically -- a prefix match on the
// query before any other substring match, then plain lexicographic order by label then id -- and
// capped at ENTITY_LIST_DEFAULT_CAP by default, never above ENTITY_LIST_MAX_CAP regardless of what
// a caller asks for. `total` is the matching count BEFORE the cap, so a caller can render "N of M"
// without a second, uncapped request. Each entry carries `anchor` -- the node's own first
// reference's display address -- so six figures all named "Mary" stay tell-apart-able at pick
// time (the anchor is the disambiguator TIPNR itself keys same-named figures by).
//
// `offset` skips that many ranked matches before the capped page starts, so a caller can walk the
// FULL ranked match set in capped pages (the browse-everything directory does exactly this)
// without the per-request cap ever being raised; `truncated` stays honest per page (true whenever
// matches remain beyond the returned page).
export function matchEntities(nodes, { query = '', kind, cap, offset } = {}) {
  const trimmedQuery = query.trim()
  const queryLower = trimmedQuery.toLowerCase()
  const matches = nodes.filter((node) => {
    if (kind && node.kind !== kind) return false
    if (!trimmedQuery) return true
    return [node.label, ...(node.aliases ?? [])].some((form) => form.toLowerCase().includes(queryLower))
  })
  matches.sort((a, b) => {
    if (trimmedQuery) {
      const aPrefix = [a.label, ...(a.aliases ?? [])].some((form) => form.toLowerCase().startsWith(queryLower)) ? 0 : 1
      const bPrefix = [b.label, ...(b.aliases ?? [])].some((form) => form.toLowerCase().startsWith(queryLower)) ? 0 : 1
      if (aPrefix !== bPrefix) return aPrefix - bPrefix
    }
    return compareOrdinal(a.label, b.label) || compareOrdinal(a.id, b.id)
  })
  // An explicit cap of 0 is honored as "no page, totals only"; anything non-numeric falls
  // back to the default rather than being silently reinterpreted.
  const resolvedCap = Number.isFinite(cap)
    ? Math.min(Math.max(Math.trunc(cap), 0), ENTITY_LIST_MAX_CAP)
    : ENTITY_LIST_DEFAULT_CAP
  const resolvedOffset = Number.isFinite(offset) ? Math.max(Math.trunc(offset), 0) : 0
  const truncated = matches.length > resolvedOffset + resolvedCap
  const entities = matches.slice(resolvedOffset, resolvedOffset + resolvedCap).map((node) => {
    const entry = { id: node.id, label: node.label, kind: node.kind }
    if (node.workId) entry.workId = node.workId
    if (node.corpusCategory) entry.corpusCategory = node.corpusCategory
    const anchor = node.corpusRefs?.[0]
    if (anchor) entry.anchor = anchor.displayAddress ?? anchor.start
    // The other names the same entity goes by ("Rome" for Roman), so a list filtered on the
    // client finds it by any of them, exactly as this query does.
    const aliases = [...new Set(node.aliases ?? [])].filter((alias) => alias && alias !== node.label)
    if (aliases.length > 0) entry.aliases = aliases
    return entry
  })
  return { entities, total: matches.length, truncated }
}

// The pure ranking behind GraphService#shelf (issue #51), exported and unit-tested with
// synthetic nodes/edges like matchEntities. A candidate's score is its distinct-neighbour
// count times its own mention count — an entity nobody connects to, or one never
// mentioned, scores zero and never greets a reader. Deterministic ordering: score, then
// mention count, then label, then id.
export function scoreShelfCandidates(nodes, edges) {
  const neighbours = new Map()
  for (const edge of edges) {
    if (!neighbours.has(edge.from)) neighbours.set(edge.from, new Set())
    if (!neighbours.has(edge.to)) neighbours.set(edge.to, new Set())
    neighbours.get(edge.from).add(edge.to)
    neighbours.get(edge.to).add(edge.from)
  }
  const candidates = []
  for (const node of nodes) {
    const mentionCount = node.corpusRefs?.length ?? 0
    const connectionCount = neighbours.get(node.id)?.size ?? 0
    const score = connectionCount * mentionCount
    if (score <= 0) continue
    candidates.push({ node, connectionCount, mentionCount, score })
  }
  candidates.sort((a, b) =>
    b.score - a.score ||
    b.mentionCount - a.mentionCount ||
    compareOrdinal(a.node.label, b.node.label) ||
    compareOrdinal(a.node.id, b.node.id))
  return candidates
}

// Round-robin the per-corpus ranked candidates in registration order: every installed
// collection contributes its strongest figures before any contributes seconds — Thor
// appears the moment the Eddas install, no matter how much bigger another corpus is.
// Pure and exported for direct testing.
export function assembleShelf(perCorpus, cap = SHELF_CAP) {
  const cursors = perCorpus.map(() => 0)
  const entries = []
  let progressed = true
  while (entries.length < cap && progressed) {
    progressed = false
    for (let index = 0; index < perCorpus.length && entries.length < cap; index += 1) {
      const list = perCorpus[index]
      if (cursors[index] >= list.length) continue
      entries.push(list[cursors[index]])
      cursors[index] += 1
      progressed = true
    }
  }
  return entries
}

// The pure counting logic behind GraphService#entityCounts (issue #21), exported + unit-tested the
// same way matchEntities is. A plain tally of every node by its own kind, so each displayed count
// describes exactly the list the same kind filter browses to (listEntities(kind) over the same
// nodes) -- the formal membership-bearing group list remains separately available through
// groupsForCorpus for the lane/membership surfaces that need it. Only kinds actually present
// appear as keys -- never a zero-padded invented category.
export function countEntities(nodes) {
  const byKind = {}
  for (const node of nodes) {
    byKind[node.kind] = (byKind[node.kind] ?? 0) + 1
  }
  const total = Object.values(byKind).reduce((sum, count) => sum + count, 0)
  return { total, byKind }
}

// The pure payload assembly behind GraphService#entityPassages, exported + unit-tested with
// synthetic nodes/events the same way matchEntities is. `references` keeps the node's own
// corpusRefs in their stored canonical order, de-duplicated by address, so a passage attested
// more than once is still one row. A dated event belongs here only when its own cited references
// overlap the entity's passages. Participation never assigns a date to every passage about a
// person, and an undated event yields no entry.
export function buildEntityPassages(node, corpusId, events) {
  const references = []
  const seenAddresses = new Set()
  for (const reference of node.corpusRefs ?? []) {
    const address = reference.start
    if (!address || seenAddresses.has(address)) continue
    seenAddresses.add(address)
    references.push({ address, displayAddress: reference.displayAddress ?? address })
  }
  const datedEvents = []
  for (const event of events) {
    const eventAddresses = []
    for (const reference of event.corpusRefs ?? []) {
      for (const address of expandReferenceAddresses(reference)) {
        if (!eventAddresses.includes(address)) eventAddresses.push(address)
      }
    }
    const overlaps = eventAddresses.some((address) => seenAddresses.has(address))
    if (!overlaps) continue
    const claim = event.temporalClaim
    if (!claim || claim.axis !== 'historical') continue
    if (!Number.isFinite(claim.startYear) && !Number.isFinite(claim.endYear)) continue
    const entry = { id: event.id, label: event.label, timeLabel: claim.label }
    if (Number.isFinite(claim.startYear)) entry.startYear = claim.startYear
    if (Number.isFinite(claim.endYear)) entry.endYear = claim.endYear
    entry.addresses = eventAddresses
    entry.placeIds = [...(event.placeIds ?? [])]
    datedEvents.push(entry)
  }
  const entity = { id: node.id, label: node.label, kind: node.kind, corpusId: node.corpusId ?? corpusId, workId: node.workId ?? node.corpusId ?? corpusId }
  // The TIPNR narrative era travels with the entity so an atlas open can land on an approximate
  // year even when no dated event mentions this person.
  if (node.era) entity.era = node.era
  if (node.summary) {
    entity.description = node.summary
    // A machine-generated description (TIPNR's AI @Brief) keeps its flag (spec 6.3) so the client
    // never presents it as an unqualified sourced fact.
    if (node.generatedBy) entity.generatedBy = node.generatedBy
  }
  return { entity, references, datedEvents, counts: { references: references.length, datedEvents: datedEvents.length } }
}

// The pure per-address coverage logic behind GraphService#datedEventsCovering (the
// reference-anchors batch endpoint), exported + unit-tested with synthetic fixtures the same way
// buildEntityPassages is. An event covers an address through the graph's own two attachment
// mechanism: the address is one of the event's own expanded cited units
// (expandReferenceAddresses). Participation never extends an event date to unrelated passages.
// Only events carrying a dated historical claim qualify, and each address resolves to at most one
// event: the first directly cited event in stored order wins. Returns
// Map(address -> { id, label, year, timeLabel }) with `year` the claim's internal astronomical
// start year (falling back to its end year); addresses no dated event covers are simply absent.
export function coveringDatedEvents(addresses, _nodes, events) {
  const covered = new Map()
  if (addresses.length === 0) return covered
  const wanted = new Set(addresses)
  const cited = new Map()
  for (const event of events) {
    const claim = event.temporalClaim
    if (!claim || claim.axis !== 'historical') continue
    if (!Number.isFinite(claim.startYear) && !Number.isFinite(claim.endYear)) continue
    const anchorEvent = {
      id: event.id,
      label: event.label,
      year: Number.isFinite(claim.startYear) ? claim.startYear : claim.endYear,
      timeLabel: claim.label,
    }
    for (const reference of event.corpusRefs ?? []) {
      for (const address of expandReferenceAddresses(reference)) {
        if (wanted.has(address) && !cited.has(address)) cited.set(address, anchorEvent)
      }
    }
  }
  for (const address of addresses) {
    const event = cited.get(address)
    if (event) covered.set(address, event)
  }
  return covered
}

// True for an edge deriveCoMentionEdges minted (its ids are that module's own stable grammar);
// parsed and curated edges -- including a curated 'mentions' claim -- are never co-mention edges.
function isCoMentionEdge(edge) {
  return typeof edge.id === 'string' && edge.id.startsWith('co-mention:')
}

// Gathers a bounded scope around a set of seed nodes: the seed, every edge incident to a seed, and
// the immediate (1-hop) neighbour on the far end of each such edge. The cap bounds the SEED set
// too, not only neighbour expansion -- a genealogy-dense chapter can match hundreds of seeds on
// its own -- and truncation is honestly reported in either case (spec 11 large-result state). An
// edge is only emitted once both endpoints are actually in the scope: a far endpoint missing from
// graph.nodes entirely (a data inconsistency no current parser produces, but defense-in-depth per
// this module's dangling-edge invariant) drops the edge rather than emitting a dangling reference.
//
// `expandThroughCoMentions: false` keeps derived co-mention edges from RECRUITING new neighbours
// while still emitting every one whose endpoints are both in the scope anyway -- reference scopes
// use it (see nodesAndEdgesForReference). Non-co-mention edges expand first in either mode, so
// under a tight cap the specifically-typed neighbours (kinship, alliance, membership) are never
// crowded out by derived associations.
export function scopeAround(graph, seed, { cap, expandThroughCoMentions = true }) {
  const included = new Map()
  let truncated = false
  for (const node of seed) {
    if (included.size >= cap) { truncated = true; break }
    included.set(node.id, node)
  }
  const edges = []
  const passes = expandThroughCoMentions
    ? [{ edges: graph.edges.filter((edge) => !isCoMentionEdge(edge)), expand: true }, { edges: graph.edges.filter(isCoMentionEdge), expand: true }]
    : [{ edges: graph.edges.filter((edge) => !isCoMentionEdge(edge)), expand: true }, { edges: graph.edges.filter(isCoMentionEdge), expand: false }]
  for (const pass of passes) {
    for (const edge of pass.edges) {
      if (!included.has(edge.from) && !included.has(edge.to)) continue
      const otherId = included.has(edge.from) ? edge.to : edge.from
      if (!included.has(otherId)) {
        if (!pass.expand) continue
        if (included.size >= cap) { truncated = true; continue }
        const other = graph.nodes.find((node) => node.id === otherId)
        if (!other) continue
        included.set(other.id, other)
      }
      edges.push(edge)
    }
  }
  return finishScope(graph, included, edges, truncated)
}

// BFS from a single node out to `depth` hops, bounded by the scope cap. A focused-node scope
// always contains at least the start node itself, so the cap is floored at 1 (mirrors the depth
// clamp in study-server.mjs's handleGraphApi) rather than silently exceeding a smaller cap.
export function scopeByHops(graph, start, { depth, cap: requestedCap }) {
  const cap = Math.max(1, requestedCap)
  const included = new Map([[start.id, start]])
  const adjacency = buildAdjacency(graph)
  let frontier = [start.id]
  let truncated = false
  for (let hop = 0; hop < depth && !truncated; hop += 1) {
    const next = []
    for (const id of frontier) {
      for (const neighbourId of adjacency.get(id) ?? []) {
        if (included.has(neighbourId)) continue
        if (included.size >= cap) { truncated = true; break }
        const node = graph.nodes.find((candidate) => candidate.id === neighbourId)
        if (node) { included.set(node.id, node); next.push(node.id) }
      }
      if (truncated) break
    }
    frontier = next
  }
  const edges = graph.edges.filter((edge) => included.has(edge.from) && included.has(edge.to))
  return finishScope(graph, included, edges, truncated)
}

function buildAdjacency(graph) {
  const adjacency = new Map()
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, [])
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, [])
    adjacency.get(edge.from).push(edge.to)
    adjacency.get(edge.to).push(edge.from)
  }
  return adjacency
}

function finishScope(graph, includedMap, edges, truncated) {
  const nodes = [...includedMap.values()]
  const nodeIds = new Set(includedMap.keys())
  const groupIds = new Set(nodes.flatMap((node) => node.groupIds ?? []))
  for (const node of nodes) if (node.kind === 'group') groupIds.add(node.id)
  const groups = graph.groups.filter((group) => groupIds.has(group.id))
  const memberships = (graph.memberships ?? []).filter((membership) => nodeIds.has(membership.entityId) && groupIds.has(membership.groupId))
  const scope = { nodes, edges, groups, memberships, events: [] }
  if (truncated) scope.truncated = true
  return scope
}
