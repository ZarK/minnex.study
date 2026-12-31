// Search client resources. GET /api/search answers with one merged, ordered list: people,
// places, things on the world map and notes whose names match first, then one result per passage (every edition it
// matched in listed on it) in book order within each relevance band. `total` counts that
// whole list after the kind and book filters, `counts` gives every kind before the kind
// filter, and `books` lists the installed books with matching passages. Results page over
// the list with offset/limit.
//
// While a book is still being added to search the server answers with what is ready and
// `indexStatus: 'building'`; useSearch asks again until the build is done, and search()
// waits for it, so a caller that needs complete results (a journey, a capture) gets them.
// The world map's names are read the same way: a search for what is on the map asks again
// while `mapStatus` is 'building'.

import { useCallback, useEffect, useRef, useState } from 'react'

import type { FeatureKind } from '../domain/notes'
import type { IndexStatus, SearchBookOption, SearchCounts, SearchKindFilter, SearchMapStatus, SearchOccurrence, SearchRequest, SearchResponse, SearchResult, SearchStatus, SearchSuggestion } from '../domain/search'
import { apiUrl } from './api-url.ts'

export interface SearchApiProblem {
  code: string
  message: string
}

interface RawSearchResult {
  kind: SearchResult['kind']
  key: string
  title?: string
  snippet?: string
  occurrences?: readonly SearchOccurrence[]
  score?: number
  corpusId?: string
  workId?: string
  bookLabel?: string
  address?: string
  displayAddress?: string
  editionId?: string
  editions?: readonly string[]
  entityId?: string
  entityKind?: string
  detail?: string
  passageCount?: number | null
  firstPassage?: string | null
  featureId?: string
  featureKind?: FeatureKind
  kindLabel?: string
  timeLabel?: string | null
  place?: string | null
  presentName?: string | null
  matchedName?: string | null
  ruledFrom?: string | null
  capitalYears?: string | null
  exactName?: boolean
  year?: number | null
  startYear?: number | null
  endYear?: number | null
  noteId?: string
  readingNote?: boolean
  folder?: string | null
  tags?: readonly string[]
  archived?: boolean
  updatedAt?: string
}

interface RawSearchResponse {
  query: string
  indexStatus: IndexStatus
  building?: { bookLabel: string | null } | null
  mapStatus?: SearchMapStatus
  total: number
  counts?: { byKind?: Partial<SearchCounts> }
  books?: readonly SearchBookOption[]
  results: readonly RawSearchResult[]
}

// The server already waits briefly for a running build before it answers, so asking again
// this long after a 'building' answer keeps the progress line honest without busy polling.
const BUILDING_RETRY_MS = 1_500
// search() stops waiting for a build after this long and returns what is ready.
const BUILDING_WAIT_LIMIT_MS = 120_000
const DEFAULT_PAGE_SIZE = 20
const DEFAULT_DEBOUNCE_MS = 250

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): SearchApiProblem {
  const withProblem = error as Error & { problem?: SearchApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

async function getJson<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) {
    let problem: SearchApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: SearchApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: SearchApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

function waitFor(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The search was cancelled.', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel)
      resolve()
    }, milliseconds)
    const cancel = () => {
      clearTimeout(timer)
      reject(new DOMException('The search was cancelled.', 'AbortError'))
    }
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

// A passage, or a Reading note saved before Notes, gets the reference Reading opens; the
// passage's reference names the edition its snippet comes from.
function normalizeResult(raw: RawSearchResult): SearchResult {
  const title = raw.title ?? raw.displayAddress ?? ''
  const result: SearchResult = {
    kind: raw.kind,
    key: raw.key,
    title,
    snippet: raw.snippet ?? '',
    occurrences: (raw.occurrences ?? []).map((entry) => ({ start: entry.start, length: entry.length })),
    score: raw.score ?? 0,
  }
  if (raw.corpusId) result.corpusId = raw.corpusId
  if (raw.bookLabel) result.bookLabel = raw.bookLabel
  if (raw.address) result.address = raw.address
  if (raw.displayAddress) result.displayAddress = raw.displayAddress
  if (raw.editionId) result.editionId = raw.editionId
  if (raw.editions) result.editions = raw.editions
  if (raw.corpusId && raw.address && (raw.kind === 'passage' || raw.readingNote)) {
    result.reference = {
      corpusId: raw.corpusId,
      workId: raw.workId ?? raw.corpusId,
      editionId: raw.editionId ?? '',
      start: raw.address,
      end: raw.address,
      displayAddress: raw.displayAddress ?? title,
    }
  }
  if (raw.entityId) result.entityId = raw.entityId
  if (raw.entityKind) result.entityKind = raw.entityKind
  if (raw.detail) result.detail = raw.detail
  if (raw.passageCount !== undefined) result.passageCount = raw.passageCount
  if (raw.firstPassage !== undefined) result.firstPassage = raw.firstPassage
  if (raw.featureId) result.featureId = raw.featureId
  if (raw.featureKind) result.featureKind = raw.featureKind
  if (raw.kindLabel) result.kindLabel = raw.kindLabel
  if (raw.timeLabel !== undefined) result.timeLabel = raw.timeLabel
  if (raw.place !== undefined) result.place = raw.place
  if (raw.presentName !== undefined) result.presentName = raw.presentName
  if (raw.matchedName !== undefined) result.matchedName = raw.matchedName
  if (raw.ruledFrom !== undefined) result.ruledFrom = raw.ruledFrom
  if (raw.capitalYears !== undefined) result.capitalYears = raw.capitalYears
  if (raw.exactName !== undefined) result.exactName = raw.exactName
  if (raw.year !== undefined) result.year = raw.year
  if (raw.startYear !== undefined) result.startYear = raw.startYear
  if (raw.endYear !== undefined) result.endYear = raw.endYear
  if (raw.noteId) result.noteId = raw.noteId
  if (raw.readingNote) result.readingNote = true
  if (raw.folder !== undefined) result.folder = raw.folder
  if (raw.tags) result.tags = raw.tags
  if (raw.archived !== undefined) result.archived = raw.archived
  if (raw.updatedAt) result.updatedAt = raw.updatedAt
  return result
}

function normalizeResponse(raw: RawSearchResponse): SearchResponse {
  const byKind = raw.counts?.byKind ?? {}
  return {
    query: raw.query,
    indexStatus: raw.indexStatus,
    building: raw.building ?? null,
    mapStatus: raw.mapStatus ?? 'unavailable',
    total: raw.total,
    counts: { entities: byKind.entities ?? 0, map: byKind.map ?? 0, notes: byKind.notes ?? 0, passages: byKind.passages ?? 0 },
    books: raw.books ?? [],
    results: raw.results.map(normalizeResult),
  }
}

/** One search request, answered with whatever the indexes hold right now. */
export async function searchOnce(request: SearchRequest, options?: { signal?: AbortSignal }): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: request.text })
  if (request.kind) params.set('kind', request.kind)
  if (request.book) params.set('book', request.book)
  if (request.archived) params.set('archived', 'true')
  if (request.offset) params.set('offset', String(request.offset))
  params.set('limit', String(request.limit ?? DEFAULT_PAGE_SIZE))
  return normalizeResponse(await getJson<RawSearchResponse>(`/api/search?${params.toString()}`, options))
}

/**
 * A complete search: while a book is still being added, it asks again until the build is
 * done (or two minutes pass, when it returns what is ready). For anything that acts on the
 * results as a set -- a journey on the map, Reading's ‹ › through results, Add to note.
 */
export async function search(request: SearchRequest, options?: { signal?: AbortSignal }): Promise<SearchResponse> {
  const startedAt = Date.now()
  for (;;) {
    const response = await searchOnce(request, options)
    if (response.indexStatus !== 'building' || Date.now() - startedAt > BUILDING_WAIT_LIMIT_MS) return response
    await waitFor(BUILDING_RETRY_MS, options?.signal)
  }
}

/** The passage index's state, read without starting a build. */
export function searchStatus(): Promise<SearchStatus> {
  return getJson('/api/search/status')
}

export async function rebuildIndex(): Promise<SearchStatus> {
  // server/request-boundary.mjs requires every mutating request — including this body-less
  // POST — to declare `content-type: application/json`, or it is rejected with 415 before the
  // route runs.
  const response = await fetch(apiUrl('/api/search/index/rebuild'), { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' } })
  if (!response.ok) {
    const error = new Error(`Rebuilding search failed with HTTP ${response.status}.`) as Error & { problem: SearchApiProblem }
    error.problem = { code: `http-${response.status}`, message: error.message }
    throw error
  }
  return await response.json() as SearchStatus
}

// Try again for the world map after its names could not be read: the next search reads them
// again at once. Like rebuildIndex, a body-less POST that still declares JSON.
export async function retryMapSearch(): Promise<void> {
  const response = await fetch(apiUrl('/api/search/map/retry'), { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' } })
  if (!response.ok) {
    const error = new Error(`Trying the map again failed with HTTP ${response.status}.`) as Error & { problem: SearchApiProblem }
    error.problem = { code: `http-${response.status}`, message: error.message }
    throw error
  }
}

interface RawSearchSuggestResponse {
  suggestions: readonly SearchSuggestion[]
}

// GET /api/search/suggest?q=<partial> — server/search/search-service.mjs's suggest() already
// returns exactly the domain SearchSuggestion[] shape, so there is no raw-to-domain
// reconciliation step to do here.
export function fetchSearchSuggestions(q: string, options?: { signal?: AbortSignal }): Promise<readonly SearchSuggestion[]> {
  const params = new URLSearchParams({ q })
  return getJson<RawSearchSuggestResponse>(`/api/search/suggest?${params.toString()}`, options).then((raw) => raw.suggestions)
}

export interface UseSearchSuggestionsResult {
  loading: boolean
  suggestions: readonly SearchSuggestion[]
}

// Debounced 200ms + AbortController + latest-wins nonce, mirroring useRoute/useLiveLayer
// (src/resources/atlas-api.ts) — a suggestion list is a light, disposable fetch, so it can
// re-fire sooner than a full search. Suggestions are only ever fetched for a query with at
// least one non-space character — an empty/whitespace-only draft always reports no
// suggestions and never reaches the network (mirrors the server's own suggest() early-return).
export function useSearchSuggestions(text: string): UseSearchSuggestionsResult {
  const [state, setState] = useState<UseSearchSuggestionsResult>({ loading: false, suggestions: [] })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    abortController.current?.abort()
    if (timer.current !== null) window.clearTimeout(timer.current)

    if (text.trim().length === 0) {
      setState({ loading: false, suggestions: [] })
      return
    }

    setState((current) => ({ ...current, loading: true }))
    timer.current = window.setTimeout(() => {
      const controller = new AbortController()
      abortController.current = controller
      const currentNonce = ++nonce.current
      fetchSearchSuggestions(text, { signal: controller.signal })
        .then((suggestions) => { if (nonce.current === currentNonce) setState({ loading: false, suggestions }) })
        .catch((error) => {
          if (nonce.current !== currentNonce || isAbortError(error)) return
          // Suggestions are a soft-fail affordance, not a primary result: a failed fetch
          // silently reports "no suggestions" rather than surfacing a problem.
          setState({ loading: false, suggestions: [] })
        })
    }, 200)

    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      abortController.current?.abort()
    }
  }, [text])

  return state
}

export interface UseSearchOptions {
  kind?: SearchKindFilter
  book?: string
  archived?: boolean
  // Where the first page starts (a restored scroll position may start later).
  offset?: number
  // Results per page; loadMore() fetches the next page of the same size.
  limit?: number
  // Waits this long after the last change before searching (typing in a field). A query
  // that arrives whole, from the URL or Enter, can pass 0.
  debounceMs?: number
  // Bump to search again with unchanged inputs (after the reader changed a note, say).
  refreshToken?: number
}

export interface UseSearchResult {
  // Every result loaded so far, in order: the first page, then each page loadMore added.
  results: readonly SearchResult[]
  total: number
  counts: SearchCounts
  books: readonly SearchBookOption[]
  indexStatus: IndexStatus | null
  building: SearchResponse['building']
  loading: boolean
  loadingMore: boolean
  error: SearchApiProblem | null
  hasMore: boolean
  loadMore: () => void
  refetch: () => void
  // The latest raw answer, for its query text.
  response: SearchResponse | null
}

interface SearchState {
  response: SearchResponse | null
  results: readonly SearchResult[]
  loading: boolean
  loadingMore: boolean
  error: SearchApiProblem | null
}

const EMPTY_STATE: SearchState = { response: null, results: [], loading: false, loadingMore: false, error: null }
const NO_COUNTS: SearchCounts = { entities: 0, map: 0, notes: 0, passages: 0 }

// Debounced + AbortController + generation latest-wins: a fast-typing reader or a stale
// in-flight answer can never overwrite a newer search's results with an older one. While
// the answer says a book is still being added, the first page is asked for again until the
// build is done, so the progress line clears by itself and the results fill in.
export function useSearch(text: string, options: UseSearchOptions = {}): UseSearchResult {
  const { kind, book, archived, offset = 0, limit = DEFAULT_PAGE_SIZE, debounceMs = DEFAULT_DEBOUNCE_MS, refreshToken } = options
  const [state, setState] = useState<SearchState>(EMPTY_STATE)
  const stateRef = useRef(state)
  stateRef.current = state

  const generation = useRef(0)
  const controllers = useRef(new Set<AbortController>())
  const debounceTimer = useRef<number | null>(null)
  const retryTimer = useRef<number | null>(null)

  const cancelRequests = useCallback(() => {
    for (const controller of controllers.current) controller.abort()
    controllers.current.clear()
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current)
      retryTimer.current = null
    }
  }, [])

  const requestPage = useCallback((pageOffset: number) => {
    const controller = new AbortController()
    controllers.current.add(controller)
    return searchOnce({ text, kind, book, archived, offset: pageOffset, limit }, { signal: controller.signal })
      .finally(() => controllers.current.delete(controller))
  }, [text, kind, book, archived, limit])

  const fetchFirstPage = useCallback(function fetchFirstPage(requestGeneration: number) {
    setState((current) => ({ ...current, loading: true, error: null }))
    requestPage(offset)
      .then((response) => {
        if (generation.current !== requestGeneration) return
        setState({ response, results: response.results, loading: false, loadingMore: false, error: null })
        if (response.indexStatus === 'building' || (kind === 'map' && response.mapStatus === 'building')) {
          retryTimer.current = window.setTimeout(() => {
            retryTimer.current = null
            if (generation.current !== requestGeneration) return
            // A fresh generation: a page loadMore requested from the incomplete list is dropped.
            generation.current += 1
            fetchFirstPage(generation.current)
          }, BUILDING_RETRY_MS)
        }
      })
      .catch((error) => {
        if (generation.current !== requestGeneration || isAbortError(error)) return
        setState((current) => ({ ...current, loading: false, loadingMore: false, error: toProblem(error) }))
      })
  }, [kind, offset, requestPage])

  useEffect(() => {
    generation.current += 1
    const requestGeneration = generation.current
    cancelRequests()
    if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current)
    if (text.trim().length === 0) {
      setState(EMPTY_STATE)
      return
    }
    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = null
      fetchFirstPage(requestGeneration)
    }, Math.max(0, debounceMs))
    return () => {
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current)
    }
  }, [text, debounceMs, refreshToken, fetchFirstPage, cancelRequests])

  useEffect(() => () => {
    generation.current += 1
    cancelRequests()
  }, [cancelRequests])

  const loadMore = useCallback(() => {
    const current = stateRef.current
    if (!current.response || current.loading || current.loadingMore) return
    if (offset + current.results.length >= current.response.total) return
    const requestGeneration = generation.current
    setState((latest) => ({ ...latest, loadingMore: true, error: null }))
    requestPage(offset + current.results.length)
      .then((response) => {
        if (generation.current !== requestGeneration) return
        setState((latest) => {
          const seen = new Set(latest.results.map((result) => result.key))
          return {
            response,
            results: [...latest.results, ...response.results.filter((result) => !seen.has(result.key))],
            loading: false,
            loadingMore: false,
            error: null,
          }
        })
      })
      .catch((error) => {
        if (generation.current !== requestGeneration || isAbortError(error)) return
        setState((latest) => ({ ...latest, loadingMore: false, error: toProblem(error) }))
      })
  }, [offset, requestPage])

  const refetch = useCallback(() => {
    if (text.trim().length === 0) return
    generation.current += 1
    cancelRequests()
    fetchFirstPage(generation.current)
  }, [text, cancelRequests, fetchFirstPage])

  const response = state.response
  return {
    results: state.results,
    total: response?.total ?? 0,
    counts: response?.counts ?? NO_COUNTS,
    books: response?.books ?? [],
    indexStatus: response?.indexStatus ?? null,
    building: response?.building ?? null,
    loading: state.loading,
    loadingMore: state.loadingMore,
    error: state.error,
    hasMore: response !== null && offset + state.results.length < response.total,
    loadMore,
    refetch,
    response,
  }
}

export interface UseSearchStatusResult {
  loading: boolean
  problem: SearchApiProblem | null
  rebuild: () => Promise<void>
  rebuilding: boolean
  refresh: () => Promise<void>
  status: SearchStatus | null
}

// The passage index's state for a page that shows build progress before anything is
// searched (a book being added from the Library). It asks again every second only while a
// build runs, and once more when the tab becomes visible; a search answer carries its own
// status, so a results page needs none of this.
export function useSearchStatus(): UseSearchStatusResult {
  const [status, setStatus] = useState<SearchStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<SearchApiProblem | null>(null)
  const [rebuilding, setRebuilding] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await searchStatus())
      setProblem(null)
    } catch (error) {
      setProblem(toProblem(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    if (status?.indexStatus !== 'building') return () => document.removeEventListener('visibilitychange', handleVisibility)
    const timer = window.setTimeout(() => { void refresh() }, 1_000)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [status, refresh])

  const rebuild = useCallback(async () => {
    setRebuilding(true)
    try {
      setStatus(await rebuildIndex())
      setProblem(null)
    } catch (error) {
      setProblem(toProblem(error))
    } finally {
      setRebuilding(false)
    }
  }, [])

  return { loading, problem, rebuild, rebuilding, refresh, status }
}
