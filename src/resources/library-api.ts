import type { Library, NoteFile, ReadingState, StudyList, StudyListOrdering, StudyListQuery, StudyListSummary } from '../domain/library'
import type { Reference } from '../domain/corpus'
import type { CorpusApiProblem } from './corpus-api'
import { apiUrl } from './api-url.ts'

// server/request-boundary.mjs requires every POST/PUT/PATCH — even a body-less one like
// freezeList/duplicateList/upgradeNoteToFile below — to declare `content-type:
// application/json`, or it is rejected with 415 before the route itself ever runs; only GET
// and DELETE are exempt. Keying this off `init?.body` alone (as an earlier version of this
// helper did) misses exactly the body-less POSTs, so it is keyed off the method instead.
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const needsJsonHeader = method !== 'GET' && method !== 'DELETE'
  const response = await fetch(apiUrl(path), {
    cache: 'no-store',
    ...init,
    headers: needsJsonHeader ? { 'content-type': 'application/json', ...(init?.headers ?? {}) } : init?.headers,
  })
  if (!response.ok) {
    let problem: CorpusApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: CorpusApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: CorpusApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

export function fetchLibrary(): Promise<Library> {
  return request('/api/library')
}

export function fetchReadingState(): Promise<{ readingState: ReadingState | null }> {
  return request('/api/library/reading-state')
}

// `options.signal` lets the caller abort a superseded save (latest-wins ordering lives on the
// client — see ReadingWorkspace's persistState — since the server has no notion of "newer".
export function saveReadingState(readingState: ReadingState, options?: { signal?: AbortSignal }): Promise<{ ok: boolean; code?: string; message?: string }> {
  return request('/api/library/reading-state', { method: 'PUT', body: JSON.stringify({ readingState }), signal: options?.signal })
}

// The GET response augments the persisted StudyList with view-only, computed-per-request
// metadata (server/study-server.mjs's withListProjection / server/library-store.mjs's
// getList): `projection` is the entry-id order for whichever ordering was requested (input and
// canonical are always computable client-side of the corpus adapter; event-time/composition-
// time/spatial fall back to `orderingApplied: null` and report themselves via
// `orderingUnavailable` instead of silently substituting a different order). None of these
// fields are ever written back — they only ever come out of a GET (or the plain-list responses
// below, which omit them entirely and so are read as StudyList).
export interface StudyListRecord extends StudyList {
  liveSnapshot?: boolean
  orderingApplied?: StudyListOrdering | null
  orderingAvailable?: readonly string[]
  orderingUnavailable?: StudyListOrdering
  projection?: readonly string[] | null
}

export function fetchLists(options?: { includeArchived?: boolean }): Promise<{ lists: readonly StudyListSummary[] }> {
  const query = options?.includeArchived ? '?archived=true' : ''
  return request(`/api/library/lists${query}`)
}

// `ordering` selects the computed projection (spec: switching ordering tabs never rewrites the
// stored input order — see reorderEntries below for the only thing that does). `live: true`
// asks a live list to be re-evaluated against the current corpus/library state before it is
// returned (server/study-server.mjs falls back to the last-written snapshot, flagged via
// `liveSnapshot`, when that re-evaluation is unavailable — e.g. offline).
export function getList(id: string, options?: { live?: boolean; ordering?: StudyListOrdering }): Promise<StudyListRecord> {
  const params = new URLSearchParams()
  if (options?.ordering) params.set('ordering', options.ordering)
  if (options?.live) params.set('live', 'fresh')
  const query = params.toString()
  return request(`/api/library/lists/${encodeURIComponent(id)}${query ? `?${query}` : ''}`)
}

// Saves an ordered set of references (an entity's passages, a selection) as
// one new Study List: the first reference creates the list, the rest append to
// it. Bounded so a very widely attested entity cannot create an unmanageable
// list in one tap.
export const SAVED_LIST_REFERENCE_CAP = 100

export async function saveReferencesAsStudyList(references: readonly Reference[], title: string): Promise<{ listId: string | null; saved: number }> {
  const capped = references.slice(0, SAVED_LIST_REFERENCE_CAP)
  if (capped.length === 0) return { listId: null, saved: 0 }
  // A stored reference must name a real edition; entity passages arrive
  // edition-agnostic, so resolve each corpus's first installed edition once.
  const { corpora } = await request<{ corpora: readonly { id: string; editions: readonly { id: string; workId: string; installed?: boolean }[] }[] }>('/api/corpora')
  const defaultEditions = new Map(corpora.flatMap((corpus) => corpus.editions.filter((edition) => edition.installed).reverse().map((edition) => [edition.workId, edition.id] as const)))
  const resolved = capped.map((reference) => {
    if (reference.editionId) return reference
    const editionId = defaultEditions.get(reference.workId)
    if (!editionId) throw new Error(`No installed edition can hold a ${reference.workId} reference.`)
    return { ...reference, editionId }
  })
  const first = await addToStudyList({ title, reference: resolved[0] })
  const listId = (first as { list?: { id?: string } }).list?.id ?? null
  if (!listId) throw new Error('The Study List could not be created.')
  for (const reference of resolved.slice(1)) {
    await addToStudyList({ listId, reference })
  }
  return { listId, saved: resolved.length }
}

export function addToStudyList(input: { listId?: string; title?: string; reference: Reference; note?: string | null }): Promise<{ list: StudyList; entry: unknown }> {
  return request('/api/library/lists', { method: 'POST', body: JSON.stringify(input) })
}

// A generated list snapshots a query's results once, permanently, at creation time; a live
// list stores the same kind of snapshot but is re-evaluated on read (see getList's `live`
// option) until it is frozen (see freezeList below). Explicit `references` snapshot the
// exact passages the caller was showing (a view filter the query cannot reproduce); the
// server dedupes them to one entry per passage with the matched editions attached.
export function createGeneratedList(input: {
  title: string
  query: StudyListQuery
  references?: readonly { reference: Reference; editions?: readonly string[] }[]
}): Promise<StudyListRecord> {
  return request('/api/library/lists', {
    method: 'POST',
    body: JSON.stringify({ kind: 'generated', title: input.title, query: input.query, ...(input.references ? { references: input.references } : {}) }),
  })
}

export function createLiveList(input: { title: string; query: StudyListQuery }): Promise<StudyListRecord> {
  return request('/api/library/lists', { method: 'POST', body: JSON.stringify({ kind: 'live', title: input.title, query: input.query }) })
}

// Materializes a live list's current evaluation into a brand-new, independent generated list
// (`frozenFrom` records provenance) — the live list itself, and every other list, is
// untouched.
export function freezeList(id: string): Promise<StudyListRecord> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/freeze`, { method: 'POST' })
}

export function duplicateList(id: string): Promise<StudyListRecord> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/duplicate`, { method: 'POST' })
}

export function updateList(id: string, input: { archived?: boolean; note?: string | null; ordering?: StudyListOrdering; title?: string }): Promise<StudyListRecord> {
  return request(`/api/library/lists/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) })
}

export function deleteList(id: string): Promise<{ ok: boolean }> {
  return request(`/api/library/lists/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// `order` must be an exact permutation of the list's current entry ids — the server rejects
// anything else wholesale (server/library-store.mjs reorderEntries) rather than partially
// applying it, so a caller whose local optimistic state has drifted gets a clean failure to
// roll back from instead of a corrupted stored order.
export function reorderEntries(id: string, order: readonly string[]): Promise<StudyListRecord> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/entries/order`, { method: 'PUT', body: JSON.stringify({ order }) })
}

export function setEntryTags(id: string, entryId: string, tags: readonly string[]): Promise<{ ok: boolean }> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`, { method: 'PUT', body: JSON.stringify({ tags }) })
}

export function setEntryNote(id: string, entryId: string, note: string | null): Promise<{ ok: boolean }> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`, { method: 'PUT', body: JSON.stringify({ note }) })
}

// One-way: an entry's inline note becomes a CommonMark file with YAML front-matter. Idempotent
// — calling this again on an already-upgraded entry just returns its existing noteFileId.
export function upgradeNoteToFile(id: string, entryId: string): Promise<{ noteFileId: string }> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}/note-file`, { method: 'POST' })
}

// Attaches a confirmed reference/entity link (the user picked a ReferenceSuggestion, rather
// than merely typing a variant in prose) to an entry's note file, upgrading an inline note to a
// file first if needed. Returns the note file with its updated `links`.
export function addNoteLink(id: string, entryId: string, reference: Reference): Promise<NoteFile> {
  return request(`/api/library/lists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}/links`, { method: 'POST', body: JSON.stringify({ reference }) })
}

export function getNote(id: string): Promise<NoteFile | null> {
  return request(`/api/library/notes/${encodeURIComponent(id)}`)
}

export interface NoteConflict {
  code: 'version-conflict'
  current: NoteFile
  ok: false
}

// Extended for issue #3 with an optional `baseUpdatedAt`: when the note currently on disk is
// strictly newer than that timestamp, the server refuses the write with HTTP 409 and the note
// as it now stands (`current`) rather than silently discarding either editor's change — the
// caller (NoteConflictDialog) is responsible for letting the user choose how to reconcile
// instead of one edit quietly winning. This resolves the 409 to a typed value rather than
// throwing, since a version conflict is an expected, handled outcome, not a request failure.
export async function putNote(
  id: string,
  markdown: string,
  options?: { baseUpdatedAt?: string; signal?: AbortSignal },
): Promise<NoteConflict | NoteFile> {
  const response = await fetch(apiUrl(`/api/library/notes/${encodeURIComponent(id)}`), {
    method: 'PUT',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ markdown, ...(options?.baseUpdatedAt ? { baseUpdatedAt: options.baseUpdatedAt } : {}) }),
    signal: options?.signal,
  })
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    // Fall through to the generic HTTP-status problem below.
  }
  if (response.status === 409 && payload && typeof payload === 'object' && (payload as { ok?: unknown }).ok === false) {
    return payload as NoteConflict
  }
  if (!response.ok) {
    const errorPayload = payload as { error?: CorpusApiProblem } | null
    const problem = errorPayload?.error ?? { code: `http-${response.status}`, message: 'Saving the note failed.' }
    const error = new Error(problem.message) as Error & { problem: CorpusApiProblem }
    error.problem = problem
    throw error
  }
  return payload as NoteFile
}

// Per-reference notes: the Study-note textarea's draft, keyed by the canonical (internal)
// address of the current selection — persists independently of whether the reference was
// ever added to a Study List. Routed through the existing GET/PUT /api/library/notes/:id
// endpoint via a "ref:" id prefix that server/library-store.mjs recognizes (study-server.mjs's
// routing is unchanged). A null result means no note has been saved for this address, or that
// it was previously cleared by saving empty/whitespace-only markdown.
export function fetchReferenceNote(canonicalAddress: string): Promise<NoteFile | null> {
  return request(`/api/library/notes/${encodeURIComponent(`${REFERENCE_NOTE_ID_PREFIX}${canonicalAddress}`)}`)
}

// Routed through putNote so a reference note gets the same optimistic-concurrency
// protection Study List entry notes have: pass `baseUpdatedAt` (the updatedAt the editor
// loaded) and a concurrent save from another window resolves to a typed NoteConflict for
// the caller's conflict dialog instead of silently last-write-winning. A cleared note
// (empty markdown) resolves to null, mirroring fetchReferenceNote's absent contract.
export function saveReferenceNote(
  canonicalAddress: string,
  markdown: string,
  options?: { baseUpdatedAt?: string; signal?: AbortSignal },
): Promise<NoteConflict | NoteFile | null> {
  return putNote(`${REFERENCE_NOTE_ID_PREFIX}${canonicalAddress}`, markdown, options) as Promise<NoteConflict | NoteFile | null>
}

const REFERENCE_NOTE_ID_PREFIX = 'ref:'
