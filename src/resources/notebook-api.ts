import type {
  AppendNoteRequest,
  CollectedLinkOrigin,
  CorpusHighlight,
  Highlighter,
  HighlighterAppearance,
  HighlightSelection,
  LinkSuggestResponse,
  NoteBacklink,
  NoteCollection,
  NoteContext,
  NoteDocument,
  NoteOrigin,
  NotePatch,
  NoteSummary,
  NoteTarget,
} from '../domain/notes'
import { targetToUri } from '../domain/notes'
import { apiUrl } from './api-url.ts'

export interface NotebookProblem {
  code: string
  message: string
}

// A failed notebook request. `current` is present on a version conflict: the Note as it is
// saved now, so the editor can offer both sides instead of discarding one.
export class NotebookRequestError extends Error {
  problem: NotebookProblem
  status: number
  current?: NoteDocument

  constructor(status: number, problem: NotebookProblem, current?: NoteDocument) {
    super(problem.message)
    this.name = 'NotebookRequestError'
    this.status = status
    this.problem = problem
    this.current = current
  }
}

const BASE = '/api/library/notebook'

// Every non-GET/DELETE request must declare JSON even without a body
// (server/request-boundary.mjs), exactly as src/resources/library-api.ts does.
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const needsJsonHeader = method !== 'GET' && method !== 'DELETE'
  const send = () => fetch(apiUrl(`${BASE}${path}`), {
    cache: 'no-store',
    ...init,
    headers: needsJsonHeader ? { 'content-type': 'application/json', ...(init?.headers ?? {}) } : init?.headers,
  })
  let response: Response
  try {
    response = await send()
    // The local server hands out a fresh session each time it starts. A page left open across
    // a restart still holds the old one, so a refused change renews the session by loading
    // the application shell once and then tries again, rather than failing a save the
    // reader can do nothing about.
    if (response.status === 403) {
      await fetch(apiUrl('/'), { cache: 'no-store', signal: init?.signal })
      response = await send()
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new NotebookRequestError(0, { code: 'unreachable', message: "Couldn't reach your local library. Your edits are still here; try again in a moment." })
  }
  if (!response.ok) {
    let problem: NotebookProblem = { code: `http-${response.status}`, message: `The request failed (${response.status}).` }
    let current: NoteDocument | undefined
    try {
      const payload = await response.json() as { error?: NotebookProblem; current?: NoteDocument }
      if (payload.error) problem = payload.error
      current = payload.current
    } catch {
      // Keep the generic problem.
    }
    throw new NotebookRequestError(response.status, problem, current)
  }
  return await response.json() as T
}

const json = (value: unknown) => JSON.stringify(value)
const id = encodeURIComponent

export interface NewNoteLink {
  target: NoteTarget
  label: string
  annotation?: string
  origin?: CollectedLinkOrigin
}

export interface NewNote {
  id?: string
  title?: string
  markdown?: string
  collectionId?: string | null
  tags?: readonly string[]
  origin?: NoteOrigin | null
  links?: readonly NewNoteLink[]
}

export function fetchNotes(options?: { archived?: boolean; query?: string; signal?: AbortSignal }): Promise<{ notes: readonly NoteSummary[]; unreadable: number }> {
  const params = new URLSearchParams()
  if (options?.archived) params.set('archived', 'true')
  if (options?.query) params.set('q', options.query)
  const query = params.toString()
  return request(`/notes${query ? `?${query}` : ''}`, { signal: options?.signal })
}

export const createNote = (note: NewNote = {}): Promise<NoteDocument> => request('/notes', { method: 'POST', body: json(note) })
export const fetchNote = (noteId: string): Promise<NoteDocument> => request(`/notes/${id(noteId)}`)
export const saveNote = (noteId: string, patch: NotePatch, options?: { signal?: AbortSignal }): Promise<NoteDocument> =>
  request(`/notes/${id(noteId)}`, { method: 'PUT', body: json(patch), signal: options?.signal })
export const deleteNote = (noteId: string): Promise<{ ok: boolean }> => request(`/notes/${id(noteId)}`, { method: 'DELETE' })
export const restoreNote = (noteId: string): Promise<NoteDocument> => request(`/notes/${id(noteId)}/restore`, { method: 'POST' })
export const fetchNoteContext = (noteId: string, options?: { signal?: AbortSignal }): Promise<NoteContext> =>
  request(`/notes/${id(noteId)}/context`, { signal: options?.signal })
export const addNoteLink = (noteId: string, link: NewNoteLink): Promise<NoteDocument> =>
  request(`/notes/${id(noteId)}/links`, { method: 'POST', body: json(link) })
export const removeNoteLink = (noteId: string, linkId: string): Promise<NoteDocument> =>
  request(`/notes/${id(noteId)}/links/${id(linkId)}`, { method: 'DELETE' })
export const reorderNoteLinks = (noteId: string, order: readonly string[]): Promise<NoteDocument> =>
  request(`/notes/${id(noteId)}/links/order`, { method: 'PUT', body: json({ order }) })

// Writes captured lines at the end of a Note's text (domain/notes.ts AppendNoteRequest).
export const appendToNote = (noteId: string, append: AppendNoteRequest): Promise<{ note: NoteDocument }> =>
  request(`/notes/${id(noteId)}/append`, { method: 'POST', body: json(append) })

export const fetchBacklinks =(target: NoteTarget, options?: { signal?: AbortSignal }): Promise<{ backlinks: readonly NoteBacklink[] }> =>
  request(`/backlinks?target=${id(targetToUri(target))}`, { signal: options?.signal })

// Every passage link in the library for one corpus: which passages have Notes, and which.
export interface NoteReferenceLink {
  start: string
  end: string
  noteId: string
  title: string
}
export const fetchReferenceLinks = (corpusId: string, options?: { signal?: AbortSignal }): Promise<{ links: readonly NoteReferenceLink[] }> =>
  request(`/reference-links?corpus=${id(corpusId)}`, { signal: options?.signal })

export const fetchCollections = (): Promise<{ collections: readonly NoteCollection[] }> => request('/collections')
export const createCollection = (collection: { title: string; parentId?: string | null }): Promise<NoteCollection> =>
  request('/collections', { method: 'POST', body: json(collection) })
export const updateCollection = (collectionId: string, patch: Partial<Pick<NoteCollection, 'archived' | 'parentId' | 'sortKey' | 'title'>>): Promise<NoteCollection> =>
  request(`/collections/${id(collectionId)}`, { method: 'PUT', body: json(patch) })
export const deleteCollection = (collectionId: string): Promise<{ ok: boolean; unfiledNotes: number }> =>
  request(`/collections/${id(collectionId)}`, { method: 'DELETE' })

export const fetchHighlighters = (): Promise<{ highlighters: readonly Highlighter[] }> => request('/highlighters')
export const createHighlighter = (highlighter: { label: string; appearanceId: HighlighterAppearance }): Promise<Highlighter> =>
  request('/highlighters', { method: 'POST', body: json(highlighter) })
export const updateHighlighter = (highlighterId: string, patch: Partial<Pick<Highlighter, 'appearanceId' | 'archived' | 'label' | 'sortKey'>>): Promise<Highlighter> =>
  request(`/highlighters/${id(highlighterId)}`, { method: 'PUT', body: json(patch) })
export function deleteHighlighter(highlighterId: string, disposition?: { reassignTo: string } | { removeHighlights: true }): Promise<{ ok: boolean; reassigned: number; removed: number }> {
  const params = new URLSearchParams()
  if (disposition && 'reassignTo' in disposition) params.set('reassignTo', disposition.reassignTo)
  if (disposition && 'removeHighlights' in disposition) params.set('removeHighlights', 'true')
  const query = params.toString()
  return request(`/highlighters/${id(highlighterId)}${query ? `?${query}` : ''}`, { method: 'DELETE' })
}

// `labels`: each highlight also names where it starts and ends (startLabel, endLabel).
export function fetchHighlights(filter?: { corpusId?: string; editionId?: string; labels?: boolean; signal?: AbortSignal }): Promise<{ highlights: readonly CorpusHighlight[] }> {
  const params = new URLSearchParams()
  if (filter?.corpusId) params.set('corpus', filter.corpusId)
  if (filter?.editionId) params.set('edition', filter.editionId)
  if (filter?.labels) params.set('labels', 'true')
  const query = params.toString()
  return request(`/highlights${query ? `?${query}` : ''}`, { signal: filter?.signal })
}
export const createHighlight = (selection: HighlightSelection): Promise<CorpusHighlight> => request('/highlights', { method: 'POST', body: json(selection) })
export const fetchHighlight = (highlightId: string): Promise<CorpusHighlight> => request(`/highlights/${id(highlightId)}`)
export const recolorHighlight = (highlightId: string, highlighterId: string): Promise<CorpusHighlight> =>
  request(`/highlights/${id(highlightId)}`, { method: 'PUT', body: json({ highlighterId }) })
export const deleteHighlight = (highlightId: string): Promise<{ ok: boolean }> => request(`/highlights/${id(highlightId)}`, { method: 'DELETE' })

// What putting a removed highlight back needs: its own id (so the Notes that link it find it
// again), its highlighter, and where its words are. The server anchors it afresh.
export type RestorableHighlight = Pick<CorpusHighlight, 'id' | 'highlighterId' | 'corpusId' | 'editionId' | 'start' | 'end' | 'createdAt'>

// Removes several highlights in one write; the answer lists the ones that were there.
export const removeHighlights = (highlightIds: readonly string[]): Promise<{ ok: boolean; removed: readonly RestorableHighlight[] }> =>
  request('/highlights/remove', { method: 'POST', body: json({ ids: highlightIds }) })
export const restoreHighlights = (highlights: readonly RestorableHighlight[]): Promise<{ ok: boolean; restored: readonly CorpusHighlight[] }> =>
  request('/highlights/restore', {
    method: 'POST',
    body: json({ highlights: highlights.map(({ id: highlightId, highlighterId, corpusId, editionId, start, end, createdAt }) => ({ id: highlightId, highlighterId, corpusId, editionId, start, end, createdAt })) }),
  })

export const fetchLinkSuggestions = (query: string, options?: { limit?: number; signal?: AbortSignal }): Promise<LinkSuggestResponse> =>
  request(`/link-suggestions?q=${id(query)}${options?.limit ? `&limit=${options.limit}` : ''}`, { signal: options?.signal })

// Any notebook change another surface may be showing. Surfaces that render notes or
// highlights listen for this instead of polling.
export const NOTEBOOK_CHANGED_EVENT = 'minnex-notebook-changed'
export type NotebookChange = 'notes' | 'highlights' | 'highlighters' | 'collections'

export function announceNotebookChange(change: NotebookChange) {
  window.dispatchEvent(new CustomEvent<NotebookChange>(NOTEBOOK_CHANGED_EVENT, { detail: change }))
}

export function onNotebookChange(listener: (change: NotebookChange) => void): () => void {
  const handle = (event: Event) => listener((event as CustomEvent<NotebookChange>).detail)
  window.addEventListener(NOTEBOOK_CHANGED_EVENT, handle)
  return () => window.removeEventListener(NOTEBOOK_CHANGED_EVENT, handle)
}
