// Pure glue between the search index and the portable library's generated/live study lists.
// Extracted from server/study-server.mjs (which auto-listens on import and so cannot be loaded
// in-process by a test) so this materialization/projection logic can be exercised directly
// against a real SearchService/CorpusService. Every function here is dependency-injected and
// side-effect-free: it reads through the services it is given and returns plain data.

// The list views (orderings) the API layer can actually deliver for the installed corpora:
// input is always available and canonical is computed from the adapters' address sort keys.
// The evidence-derived orderings (event-time / composition-time / spatial) need installed packs
// that are not yet parsed, so they are deliberately absent. This is the honest string[] the
// domain StudyListSummary.availableViews contract promises (the library store cannot compute it
// -- it has no corpus adapter -- so it is filled in at this layer, the single source of truth).
export const DELIVERABLE_VIEWS = ['input', 'canonical']

// Turn the raw search query the client ran ({ text, filters }) into the fuller StudyListQuery
// provenance shape the library store persists and validates. Empty predicates/sourceCoverage
// arrays are valid (isValidStudyListQuery); a live/generated list without a text query is a
// legitimate (if empty) result set rather than an error.
export function normalizeListQuery(input) {
  const text = typeof input?.text === 'string' ? input.text : ''
  const filters = input && typeof input.filters === 'object' && input.filters !== null ? input.filters : {}
  const predicates = Array.isArray(input?.predicates) && input.predicates.length > 0
    ? input.predicates.filter((predicate) => typeof predicate === 'string')
    : (text ? [text] : [])
  const sourceCoverage = Array.isArray(input?.sourceCoverage)
    ? input.sourceCoverage.filter((source) => typeof source === 'string')
    : []
  const ordering = typeof input?.ordering === 'string' ? input.ordering : 'input'
  return { predicates, ordering, sourceCoverage, text, filters }
}

// One saved entry per passage: entries repeating the same corpus + canonical start address
// (a search hit found in several editions of the same text) merge into the first entry,
// whose `editions` carries every distinct edition the passage matched in — the "Jerusalem
// saves ~100 passages, not 500" rule. Identity is corpus-scoped: identical address strings
// in different corpora never merge. First-seen order (search ranking) is preserved.
export function dedupeSnapshotEntries(entries) {
  const byPassage = new Map()
  for (const entry of Array.isArray(entries) ? entries : []) {
    const reference = entry?.reference
    if (!reference || typeof reference.corpusId !== 'string' || typeof reference.start !== 'string') continue
    const key = `${reference.corpusId}\u0000${reference.start}`
    const incoming = [reference.editionId, ...(Array.isArray(entry.editions) ? entry.editions : [])]
      .filter((editionId) => typeof editionId === 'string' && editionId.length > 0)
    const existing = byPassage.get(key)
    if (!existing) {
      byPassage.set(key, { ...entry, editions: [...new Set(incoming)] })
      continue
    }
    for (const editionId of incoming) {
      if (!existing.editions.includes(editionId)) existing.editions.push(editionId)
    }
  }
  return [...byPassage.values()]
}

// Build snapshot entries from explicit passage references (the visible result set a reader
// chose to save; a query cannot reproduce a client-side view filter). Fails closed: any
// incomplete reference rejects the whole set rather than silently saving less than asked.
export function snapshotEntriesFromReferences(references, query) {
  if (!Array.isArray(references)) return { ok: false, entries: [] }
  const text = typeof query?.text === 'string' ? query.text : ''
  const entries = []
  for (const item of references) {
    const reference = item?.reference
    const complete = Boolean(reference) && typeof reference === 'object' &&
      ['corpusId', 'editionId', 'start', 'end', 'displayAddress'].every((field) => typeof reference[field] === 'string' && reference[field].length > 0)
    if (!complete) return { ok: false, entries: [] }
    entries.push({
      reference: {
        corpusId: reference.corpusId,
        workId: reference.workId ?? reference.corpusId,
        editionId: reference.editionId,
        start: reference.start,
        end: reference.end,
        displayAddress: reference.displayAddress,
      },
      editions: Array.isArray(item?.editions) ? item.editions.filter((editionId) => typeof editionId === 'string' && editionId.length > 0) : [],
      note: null,
      tags: [],
      why: text ? `Matched "${text}"` : 'Saved from search',
    })
  }
  return { ok: true, entries: dedupeSnapshotEntries(entries) }
}

// Materialize entries for a generated/live list from its query by running the search index.
// Search results carry the flat address fields the index stores (corpusId/editionId/address/
// displayAddress), not a nested Reference object, so reconstruct the single-unit Reference each
// list entry requires here. Only address-kind results with a complete, addressable location can
// become entries; note/list/entity hits are not passages and are skipped.
export async function materializeQueryEntries(searchService, query) {
  const text = query?.text ?? (Array.isArray(query?.predicates) ? query.predicates.join(' ') : '')
  const filters = query?.filters ?? {}
  const response = await searchService.search({
    q: text,
    corpus: filters.corpus?.[0],
    edition: filters.edition?.[0],
    kind: 'passages',
    limit: 500,
  })
  return dedupeSnapshotEntries(response.results
    .filter((result) => result.kind === 'passage' && result.corpusId && result.editionId && result.address && result.displayAddress)
    .map((result) => ({
      reference: {
        corpusId: result.corpusId,
        workId: result.workId ?? result.corpusId,
        editionId: result.editionId,
        start: result.address,
        end: result.address,
        displayAddress: result.displayAddress,
      },
      note: null,
      tags: [],
      why: result.why ?? `Matched "${text}"`,
    })))
}

// Compute a computed-ordering projection (canonical, etc.) for a list without mutating its
// stored input order, using the corpus adapters' address sort keys. Always annotates the
// response with the per-list availableViews so the workspace can enable/disable ordering tabs
// upfront rather than discovering unavailability only after a click. For a live list with
// refreshLive set, re-evaluates the query against the current index (falling back to the stored
// snapshot, flagged liveSnapshot, when the index is unavailable) before projecting.
export async function withListProjection(corpusService, searchService, list, ordering, refreshLive) {
  let effective = list
  let liveSnapshot = false
  if (refreshLive && list.mode === 'live' && list.query) {
    try {
      const entries = await materializeQueryEntries(searchService, list.query)
      effective = { ...list, entries: entries.map((entry, index) => ({ id: `live-${index}`, addedAt: list.updatedAt, noteFileId: null, ...entry })) }
    } catch {
      // Offline / index unavailable: fall back to the stored snapshot, flagged below.
      liveSnapshot = true
    }
  }
  // Canonical is deliverable only when every entry has an addressable location (always true for
  // the installed bible/odyssey corpora; trivially true for an empty list).
  const withKeys = effective.entries.map((entry) => ({ id: entry.id, key: corpusService.addressSortKey(entry.reference.corpusId, entry.reference.start) }))
  const sortable = withKeys.every((entry) => Array.isArray(entry.key))
  const availableViews = sortable ? DELIVERABLE_VIEWS : ['input']
  const base = { ...effective, availableViews, ...(liveSnapshot ? { liveSnapshot: true } : {}) }
  if (ordering === 'input' || ordering === undefined) return base
  if (ordering === 'canonical' && sortable) {
    const projection = [...withKeys].sort((left, right) => compareSortKeys(left.key, right.key)).map((entry) => entry.id)
    return { ...base, projection, orderingApplied: 'canonical' }
  }
  // event-time / composition-time / spatial need installed evidence packs not yet parsed.
  return { ...base, projection: null, orderingApplied: 'input', orderingUnavailable: ordering }
}

// Element-wise comparison of two address sort keys (arrays of numbers/strings), shorter key
// sorts first when one is a prefix of the other.
export function compareSortKeys(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    if (a < b) return -1
    if (a > b) return 1
  }
  return 0
}
