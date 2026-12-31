// Local atlas client resources (spec 6.4, 7.6, 8.4-8.9). The /api/atlas/* routes themselves
// are read-only: every place and layer they serve is installed, sourced data. The saved atlas
// view, layer presets, and the reader's chosen identifications live under /api/library/*, and
// are kept in this module because their payloads are atlas types. AtlasPlace narrows the
// shared Place type with the runtime `unavailableReason` the server's placesForReference
// attaches to a place with no installed geometry (see atlas-service.mjs's #withCoordinates);
// the shared Place type does not declare it, since a bare Place is also used where it is
// never set.

import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  AtlasClaim,
  AtlasPreference,
  AtlasViewState,
  BaseLayer,
  ClaimStatus,
  Geometry,
  LiveLayer,
  OhmStatus,
  Place,
  TemporalClaim,
} from '../domain/atlas'
import { apiUrl } from './api-url.ts'
import { checkLiveServiceInBrowser } from './live-check'

export interface AtlasApiProblem {
  code: string
  message: string
}

export interface AtlasInstalledStatus {
  bibleEvidence: boolean
  environmentLayers: boolean
  historicalMap: boolean
  odysseyAnnotations: boolean
}

// See header comment.
export interface AtlasPlace extends Place {
  unavailableReason?: string
}

// The shape createClaim accepts before the store mints id/authoredBy/createdAt/updatedAt --
// mirrors server/library-store.mjs's isValidAtlasClaimInput (sourceNote required, non-empty).
export interface NewAtlasClaimInput {
  geometry?: Geometry
  sourceNote: string
  status: ClaimStatus
  targetId: string
  targetKind: AtlasClaim['targetKind']
  temporalClaim?: TemporalClaim
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): AtlasApiProblem {
  const withProblem = error as Error & { problem?: AtlasApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

async function getJson<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) {
    let problem: AtlasApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: AtlasApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: AtlasApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

// Mirrors library-api.ts's `request`: server/request-boundary.mjs requires every POST/PUT with a
// body to declare content-type: application/json (DELETE is exempt), keyed off the method rather
// than `init?.body` so a body-less call never accidentally skips the header.
async function mutateJson<T>(path: string, init: RequestInit): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const needsJsonHeader = method !== 'GET' && method !== 'DELETE'
  const response = await fetch(apiUrl(path), {
    cache: 'no-store',
    ...init,
    headers: needsJsonHeader ? { 'content-type': 'application/json', ...(init.headers ?? {}) } : init.headers,
  })
  if (!response.ok) {
    let problem: AtlasApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: AtlasApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: AtlasApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

export function fetchAtlasStatus(options?: { signal?: AbortSignal }): Promise<AtlasInstalledStatus> {
  return getJson('/api/atlas/status', options)
}

export function fetchBaseLayers(options?: { signal?: AbortSignal }): Promise<{ layers: readonly BaseLayer[] }> {
  return getJson('/api/atlas/base-layers', options)
}

export function fetchLiveLayer(options?: { signal?: AbortSignal }): Promise<LiveLayer> {
  return getJson('/api/atlas/live-layer', options)
}

export function fetchOhmStatus(options?: { signal?: AbortSignal }): Promise<OhmStatus> {
  return getJson('/api/atlas/ohm/status', options)
}

// Runs the OpenHistoricalMap availability check (the same one the resource
// library's Check button runs) so an enabled live layer connects on its own at
// startup instead of waiting in 'unchecked' until someone finds the button.
export async function checkLiveLayer(): Promise<unknown> {
  return await checkLiveServiceInBrowser('open-historical-map')
    ?? mutateJson('/api/resources/open-historical-map/check', { method: 'POST', body: '{}' })
}

export function fetchPlaces(corpusId: string, address: string, options?: { signal?: AbortSignal }): Promise<{ places: readonly AtlasPlace[] }> {
  const params = new URLSearchParams({ corpus: corpusId, address })
  return getJson(`/api/atlas/places?${params.toString()}`, options)
}

export function fetchEntityPlaces(entityId: string, options?: { signal?: AbortSignal }): Promise<{ places: readonly AtlasPlace[] }> {
  const params = new URLSearchParams({ id: entityId })
  return getJson(`/api/atlas/entity-places?${params.toString()}`, options)
}

// One located installed corpus place in the compact context-layer list: enough to draw a small
// dimmed marker and, on selection, to resolve the full place record through fetchPlaces using
// its primary installed address (the same inspection path every other marker takes).
export interface AtlasContextPlace {
  id: string
  corpusId: string
  label: string
  address: string | null
  point: readonly [number, number]
}

export function fetchContextPlaces(options?: { signal?: AbortSignal }): Promise<{ places: readonly AtlasContextPlace[] }> {
  return getJson('/api/atlas/context-places', options)
}

// The compact list of located places, fetched once per session for resolving a place by its id.
// A failed or unhelpful answer is not kept, so a book added later is found on the next try.
let contextPlacesRequest: Promise<readonly AtlasContextPlace[]> | null = null

// One installed place by its atlas id: the place a link or a history entry selects
// (`sel=place:<id>`). The compact list gives the place's own address, and the full record comes
// through the same reference-places path every marker on the map uses. null when no book on
// this device places it.
export async function fetchAtlasPlace(placeId: string, options?: { signal?: AbortSignal }): Promise<AtlasPlace | null> {
  if (!contextPlacesRequest) {
    const request = fetchContextPlaces().then((result) => result.places)
    contextPlacesRequest = request
    request.catch(() => {
      if (contextPlacesRequest === request) contextPlacesRequest = null
    })
  }
  const entry = (await contextPlacesRequest).find((candidate) => candidate.id === placeId)
  if (!entry?.address) {
    contextPlacesRequest = null
    return null
  }
  const { places } = await fetchPlaces(entry.corpusId, entry.address, options)
  return places.find((candidate) => candidate.id === placeId)
    ?? places.flatMap((candidate) => candidate.alternatives).find((candidate) => candidate.id === placeId)
    ?? null
}

// The installed data's overall dated range (Pleiades temporal extents); both fields null when
// nothing dated is installed.
export function fetchTimeDomain(options?: { signal?: AbortSignal }): Promise<{ startYear: number | null; endYear: number | null }> {
  return getJson('/api/atlas/time-domain', options)
}

// Where and when the installed ancient places can be seen together: the frame that holds them at
// the year the most of them are known, and the span of years around it when at least a quarter as
// many are (astronomical years). Null when the gazetteer is not installed.
export interface AncientPlacesExtent {
  bounds: readonly [number, number, number, number]
  years: { from: number; to: number; busiest: number }
  placeCount: number
}

export function fetchAncientPlacesExtent(options?: { signal?: AbortSignal }): Promise<{ extent: AncientPlacesExtent | null }> {
  return getJson('/api/atlas/ancient-places', options)
}

export function fetchAtlasViewState(options?: { signal?: AbortSignal }): Promise<{ atlasViewState: AtlasViewState | null }> {
  return getJson('/api/library/atlas-view', options)
}

export function saveAtlasViewState(state: AtlasViewState, options?: { signal?: AbortSignal }): Promise<{ ok: boolean }> {
  return mutateJson('/api/library/atlas-view', { method: 'PUT', body: JSON.stringify(state), signal: options?.signal })
}

// Saved layer presets (the layer studio's whole-map states): same GET/PUT contract as
// the atlas view above. The stored shape is the studio's own (layer-studio.ts).
export interface StoredAtlasLayerPreset {
  id: string
  label: string
  state: {
    visibility: Readonly<Partial<Record<string, boolean>>>
    strengths: Readonly<Partial<Record<string, number>>>
    blends: Readonly<Partial<Record<string, string>>>
    contextEnabled: boolean
    terrainOn: boolean
    satelliteOn: boolean
    terrainStrength?: number
    terrainExaggeration?: number
  }
}

export function fetchAtlasLayerPresets(options?: { signal?: AbortSignal }): Promise<{ atlasLayerPresets: readonly StoredAtlasLayerPreset[] | null }> {
  return getJson('/api/library/atlas-presets', options)
}

export function saveAtlasLayerPresets(presets: readonly StoredAtlasLayerPreset[], options?: { signal?: AbortSignal }): Promise<{ ok: boolean }> {
  return mutateJson('/api/library/atlas-presets', { method: 'PUT', body: JSON.stringify({ atlasLayerPresets: presets }), signal: options?.signal })
}

// ---- The reader's chosen identifications (issue #4 acceptance criteria 9-10) ---------------
// A saved choice is a claim record with a non-empty sourceNote, stamped authoredBy: 'user' by
// the store, which keeps it distinguishable from installed data (spec 7.6). A preference
// selects one claim for a target without ever deleting the others; DELETE is the undo.

export function fetchClaims(options?: { signal?: AbortSignal }): Promise<{ claims: readonly AtlasClaim[] }> {
  return getJson('/api/library/claims', options)
}

export function createClaim(input: NewAtlasClaimInput): Promise<AtlasClaim> {
  return mutateJson('/api/library/claims', { method: 'POST', body: JSON.stringify(input) })
}

export function deleteClaim(id: string): Promise<{ ok: boolean }> {
  return mutateJson(`/api/library/claims/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// Keyed by targetId (a target can have several competing claims): { preferences: { [targetId]:
// AtlasPreference } }, per server/library-store.mjs's getAtlasPreferences.
export function fetchAtlasPreferences(options?: { signal?: AbortSignal }): Promise<{ preferences: Readonly<Record<string, AtlasPreference>> }> {
  return getJson('/api/library/atlas-preferences', options)
}

export function putAtlasPreference(targetId: string, preferredClaimId: string): Promise<AtlasPreference> {
  return mutateJson('/api/library/atlas-preferences', { method: 'PUT', body: JSON.stringify({ targetId, preferredClaimId }) })
}

export function clearAtlasPreference(targetId: string): Promise<{ ok: boolean }> {
  return mutateJson(`/api/library/atlas-preferences/${encodeURIComponent(targetId)}`, { method: 'DELETE' })
}

// ---- Hooks --------------------------------------------------------------------------------
// Single-shot fetches use AbortController + nonce latest-wins, mirroring
// src/resources/search-api.ts's useSearch: a superseded request can never overwrite a newer
// one's result, and an abort from that supersession is never mistaken for a failure.

export interface UseAtlasStatusResult {
  loading: boolean
  problem: AtlasApiProblem | null
  status: AtlasInstalledStatus | null
}

export function useAtlasStatus(): UseAtlasStatusResult {
  const [state, setState] = useState<UseAtlasStatusResult>({ status: null, loading: true, problem: null })
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    fetchAtlasStatus({ signal: controller.signal })
      .then((status) => { if (!cancelled) setState({ status, loading: false, problem: null }) })
      .catch((error) => { if (!cancelled && !isAbortError(error)) setState({ status: null, loading: false, problem: toProblem(error) }) })
    return () => { cancelled = true; controller.abort() }
  }, [])
  return state
}

export interface UseLiveLayerResult {
  liveLayer: LiveLayer | null
  loading: boolean
  problem: AtlasApiProblem | null
  refresh: () => void
}

// Polls at a slow background interval so an OHM outage is re-checked without the user having to
// reload the workspace; polls faster while a check is actually in flight, and pauses entirely
// while the tab is hidden (mirrors search-api.ts's useSearchStatus polling behavior).
export function useLiveLayer(): UseLiveLayerResult {
  const [state, setState] = useState<{ liveLayer: LiveLayer | null; loading: boolean; problem: AtlasApiProblem | null }>({
    liveLayer: null,
    loading: true,
    problem: null,
  })
  const nonce = useRef(0)

  const refresh = useCallback(() => {
    const currentNonce = ++nonce.current
    fetchLiveLayer()
      .then((liveLayer) => { if (nonce.current === currentNonce) setState({ liveLayer, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState((current) => ({ ...current, loading: false, problem: toProblem(error) }))
      })
  }, [])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    let timer: number | null = null
    let cancelled = false
    const schedule = () => {
      if (cancelled || document.visibilityState === 'hidden') return
      const interval = state.liveLayer?.status === 'checking' ? 3_000 : 30_000
      timer = window.setTimeout(() => { refresh(); schedule() }, interval)
    }
    const handleVisibility = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = null
      if (document.visibilityState === 'visible') { refresh(); schedule() }
    }
    schedule()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [state.liveLayer?.status, refresh])

  return { ...state, refresh }
}

export interface UseContextPlacesResult {
  loading: boolean
  places: readonly AtlasContextPlace[]
  problem: AtlasApiProblem | null
}

// Loads the full located-place context list once per enablement. The list only changes when a
// resource is (re)installed, so no polling: turning the layer off and on re-fetches, which is
// also the honest retry after a failure.
export function useContextPlaces(enabled: boolean): UseContextPlacesResult {
  const [state, setState] = useState<UseContextPlacesResult>({ places: [], loading: false, problem: null })
  const nonce = useRef(0)

  useEffect(() => {
    if (!enabled) {
      nonce.current += 1
      setState({ places: [], loading: false, problem: null })
      return
    }
    const controller = new AbortController()
    const currentNonce = ++nonce.current
    setState((current) => ({ ...current, loading: true, problem: null }))
    fetchContextPlaces({ signal: controller.signal })
      .then((result) => { if (nonce.current === currentNonce) setState({ places: result.places, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState({ places: [], loading: false, problem: toProblem(error) })
      })
    return () => { controller.abort() }
  }, [enabled])

  return state
}
