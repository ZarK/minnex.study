// Worldwide atlas client resources for the namespaced /api/atlas/world routes
// (server/atlas/world/world-atlas-service.mjs). Scene loading follows the
// scrub-safe contract from docs/spec.md 7.2: viewport and year changes are
// debounced, in-flight requests are aborted, only the latest response wins,
// and the previous scene stays on screen while its replacement loads so the
// map never flashes empty mid-scrub.

import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  WorldAtlasMeta,
  WorldAtlasStatus,
  WorldCountsResponse,
  WorldFeatureDetail,
  WorldLayerId,
  WorldScene,
  WorldSearchResponse,
  WorldViewport,
} from '../domain/world-atlas'
import { apiUrl } from './api-url.ts'
import { cachedTimelessLayersForSceneRequest, omitCachedTimelessSceneLayers, restoreCachedTimelessSceneLayers } from './world-scene-cache'

export interface WorldAtlasApiProblem {
  code: string
  message: string
}

export type WorldPhysicalResolution = '10m' | '50m'
export type WorldPhysicalTileLayer = 'sea' | 'land' | 'coastline' | 'lakes' | 'lakes-line'

export interface WorldSeaResponse {
  installed: boolean
  tiles?: string
  layers?: readonly WorldPhysicalTileLayer[]
  resolution?: WorldPhysicalResolution
  lakesResolution?: WorldPhysicalResolution
}

export interface WorldPhysicalResponse<TFeatureCollection = unknown, TCredit = unknown> {
  installed: boolean
  land?: TFeatureCollection
  coastline?: TFeatureCollection
  lakes?: TFeatureCollection
  rivers?: TFeatureCollection
  marineLabels?: TFeatureCollection
  lakeLabels?: TFeatureCollection
  riverLabels?: TFeatureCollection
  seaTiles?: string
  physicalTiles?: string
  physicalTileLayers?: readonly WorldPhysicalTileLayer[]
  resolution?: WorldPhysicalResolution
  lakesResolution?: WorldPhysicalResolution
  credit?: TCredit | null
}

const SCENE_DEBOUNCE_MS = 120
const SEARCH_DEBOUNCE_MS = 180
const COUNTS_DEBOUNCE_MS = 250

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): WorldAtlasApiProblem {
  const withProblem = error as Error & { problem?: WorldAtlasApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

async function getJson<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) {
    let problem: WorldAtlasApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: WorldAtlasApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: WorldAtlasApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

export function fetchWorldAtlasStatus(options?: { signal?: AbortSignal }): Promise<WorldAtlasStatus> {
  return getJson('/api/atlas/world/status', options)
}

export function fetchWorldAtlasMeta(options?: { signal?: AbortSignal }): Promise<WorldAtlasMeta> {
  return getJson('/api/atlas/world/meta', options)
}

export interface WorldSceneRequest {
  year: number
  grain?: 'year' | 'month' | 'day' | 'hour'
  offsetMs?: number
  viewport: Omit<WorldViewport, 'crossesAntimeridian'>
  zoom: number
  layers: readonly WorldLayerId[]
}

function appendTimeParams(params: URLSearchParams, grain?: 'year' | 'month' | 'day' | 'hour', offsetMs?: number) {
  if (grain && grain !== 'year') params.set('grain', grain)
  if (typeof offsetMs === 'number' && offsetMs > 0) params.set('offset', String(offsetMs))
}

export function fetchWorldScene(request: WorldSceneRequest, options?: { signal?: AbortSignal }): Promise<WorldScene> {
  const params = new URLSearchParams({
    year: String(request.year),
    west: String(request.viewport.west),
    south: String(request.viewport.south),
    east: String(request.viewport.east),
    north: String(request.viewport.north),
    zoom: String(request.zoom),
    layers: request.layers.join(','),
  })
  appendTimeParams(params, request.grain, request.offsetMs)
  return getJson(`/api/atlas/world/scene?${params.toString()}`, options)
}

export function fetchWorldCounts(year: number, zoom: number, options?: { signal?: AbortSignal; grain?: 'year' | 'month' | 'day' | 'hour'; offsetMs?: number }): Promise<WorldCountsResponse> {
  const params = new URLSearchParams({ year: String(year), zoom: String(zoom) })
  appendTimeParams(params, options?.grain, options?.offsetMs)
  return getJson(`/api/atlas/world/counts?${params.toString()}`, options)
}

export function fetchWorldSearch(query: string, year: number, options?: { signal?: AbortSignal; grain?: 'year' | 'month' | 'day' | 'hour'; offsetMs?: number }): Promise<WorldSearchResponse> {
  const params = new URLSearchParams({ q: query, year: String(year) })
  appendTimeParams(params, options?.grain, options?.offsetMs)
  return getJson(`/api/atlas/world/search?${params.toString()}`, options)
}

export function fetchWorldFeature(featureId: string, options?: {
  signal?: AbortSignal
  year?: number
  grain?: 'year' | 'month' | 'day' | 'hour'
  offsetMs?: number
}): Promise<WorldFeatureDetail> {
  const params = new URLSearchParams()
  if (typeof options?.year === 'number') params.set('year', String(options.year))
  appendTimeParams(params, options?.grain, options?.offsetMs)
  const query = params.size > 0 ? `?${params.toString()}` : ''
  return getJson(`/api/atlas/world/features/${encodeURIComponent(featureId)}${query}`, options)
}

// The realm that holds most of the given places in a year, or null.
export function fetchRealmAt(year: number, points: readonly (readonly [number, number])[], options?: { signal?: AbortSignal }): Promise<{ realm: { id: string; name: string } | null }> {
  const params = new URLSearchParams({ year: String(year), points: points.map(([longitude, latitude]) => `${longitude},${latitude}`).join(';') })
  return getJson(`/api/atlas/world/realm-at?${params.toString()}`, options)
}

export function fetchWorldBiomeAt(longitude: number, latitude: number, options?: { signal?: AbortSignal }): Promise<WorldFeatureDetail> {
  const params = new URLSearchParams({ longitude: String(longitude), latitude: String(latitude) })
  return getJson(`/api/atlas/world/features/at?${params.toString()}`, options)
}

// ---- Hooks --------------------------------------------------------------------------------

export interface UseWorldAtlasStatusResult {
  loading: boolean
  problem: WorldAtlasApiProblem | null
  refresh: () => void
  status: WorldAtlasStatus | null
}

// Polls while the map is being prepared (index build in progress) so the
// workspace opens on its own the moment preparation finishes.
export function useWorldAtlasStatus(): UseWorldAtlasStatusResult {
  const [state, setState] = useState<{ status: WorldAtlasStatus | null; loading: boolean; problem: WorldAtlasApiProblem | null }>({
    status: null,
    loading: true,
    problem: null,
  })
  const nonce = useRef(0)

  const refresh = useCallback(() => {
    const currentNonce = ++nonce.current
    fetchWorldAtlasStatus()
      .then((status) => { if (nonce.current === currentNonce) setState({ status, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState((current) => ({ ...current, loading: false, problem: toProblem(error) }))
      })
  }, [])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (state.status?.status !== 'preparing') return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const timer = window.setTimeout(() => refresh(), 1_000)
    return () => window.clearTimeout(timer)
  }, [state.status, refresh])

  return { ...state, refresh }
}

export interface UseWorldAtlasMetaResult {
  loading: boolean
  meta: WorldAtlasMeta | null
  problem: WorldAtlasApiProblem | null
}

// Meta only exists once the map is ready; pass ready=false to hold off.
export function useWorldAtlasMeta(ready: boolean): UseWorldAtlasMetaResult {
  const [state, setState] = useState<UseWorldAtlasMetaResult>({ meta: null, loading: false, problem: null })
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    const controller = new AbortController()
    setState((current) => ({ ...current, loading: true }))
    fetchWorldAtlasMeta({ signal: controller.signal })
      .then((meta) => { if (!cancelled) setState({ meta, loading: false, problem: null }) })
      .catch((error) => { if (!cancelled && !isAbortError(error)) setState({ meta: null, loading: false, problem: toProblem(error) }) })
    return () => { cancelled = true; controller.abort() }
  }, [ready])
  return state
}

export interface UseWorldSceneResult {
  // True only before the first scene ever arrives; scrubbing and panning keep
  // the previous scene while `refreshing` is true instead.
  loading: boolean
  problem: WorldAtlasApiProblem | null
  refreshing: boolean
  scene: WorldScene | null
}

export interface UseWorldSceneInput {
  enabled: boolean
  grain?: 'year' | 'month' | 'day' | 'hour'
  layers: readonly WorldLayerId[]
  offsetMs?: number
  // Bump to re-issue the request unchanged (an honest retry after a failure).
  refreshNonce?: number
  viewport: Omit<WorldViewport, 'crossesAntimeridian'> | null
  year: number
  zoom: number
}

export function useWorldScene(input: UseWorldSceneInput): UseWorldSceneResult {
  const [state, setState] = useState<UseWorldSceneResult>({ scene: null, loading: false, refreshing: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)
  const sceneRef = useRef<WorldScene | null>(null)
  const viewKeyRef = useRef('')
  const { enabled, year, grain = 'year', offsetMs = 0, zoom, viewport, layers, refreshNonce = 0 } = input
  const layersKey = layers.join(',')
  const viewportKey = viewport ? `${viewport.west}:${viewport.south}:${viewport.east}:${viewport.north}` : ''

  useEffect(() => {
    if (!enabled || !viewport) {
      abortController.current?.abort()
      if (!enabled) {
        nonce.current += 1
        sceneRef.current = null
        viewKeyRef.current = ''
      }
      return
    }
    const currentNonce = ++nonce.current
    setState((current) => ({
      ...current,
      loading: current.scene === null,
      refreshing: current.scene !== null,
    }))
    const timer = window.setTimeout(() => {
      abortController.current?.abort()
      const controller = new AbortController()
      abortController.current = controller
      const requestedLayers = layersKey.split(',').filter(Boolean) as WorldLayerId[]
      const viewKey = `${zoom}|${viewportKey}|${layersKey}|${refreshNonce}`
      const cachedTimeless = cachedTimelessLayersForSceneRequest({
        enabled: true,
        hasPreviousScene: sceneRef.current !== null,
        previousViewKey: viewKeyRef.current,
        viewKey,
        requestedLayers,
      })
      const requestLayers = omitCachedTimelessSceneLayers(requestedLayers, cachedTimeless)
      fetchWorldScene({ year, grain, offsetMs, viewport, zoom, layers: requestLayers }, { signal: controller.signal })
        .then((scene) => {
          if (nonce.current !== currentNonce) return
          const merged = restoreCachedTimelessSceneLayers(scene, sceneRef.current, [...cachedTimeless])
          sceneRef.current = merged
          viewKeyRef.current = viewKey
          setState({ scene: merged, loading: false, refreshing: false, problem: null })
        })
        .catch((error) => {
          if (nonce.current !== currentNonce || isAbortError(error)) return
          const problem = toProblem(error)
          // A superseded response simply lost to a newer one; keep the scene.
          if (problem.code === 'request-superseded') return
          setState((current) => ({ scene: current.scene, loading: false, refreshing: false, problem }))
        })
    }, SCENE_DEBOUNCE_MS)
    return () => { window.clearTimeout(timer) }
    // viewportKey/layersKey stand in for their objects so a re-render with an
    // identical view never refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, year, grain, offsetMs, zoom, viewportKey, layersKey, refreshNonce])

  return state
}

export interface UseWorldCountsResult {
  counts: WorldCountsResponse | null
  loading: boolean
  problem: WorldAtlasApiProblem | null
}

// Worldwide totals for "N in view of M". Unlike the scene, a stale value is
// never kept while a new one loads: a total for another year or time window
// beside a fresh in-view count would be a false claim, so counts clear
// immediately and the pills honestly fall back to "N in view" until the
// matching total arrives.
export function useWorldCounts(input: { enabled: boolean; year: number; zoom: number; grain?: 'year' | 'month' | 'day' | 'hour'; offsetMs?: number }): UseWorldCountsResult {
  const [state, setState] = useState<UseWorldCountsResult>({ counts: null, loading: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)
  const { enabled, year, zoom, grain = 'year', offsetMs = 0 } = input

  useEffect(() => {
    nonce.current += 1
    if (!enabled) {
      abortController.current?.abort()
      setState({ counts: null, loading: false, problem: null })
      return
    }
    const currentNonce = nonce.current
    setState({ counts: null, loading: true, problem: null })
    const timer = window.setTimeout(() => {
      abortController.current?.abort()
      const controller = new AbortController()
      abortController.current = controller
      fetchWorldCounts(year, zoom, { signal: controller.signal, grain, offsetMs })
        .then((counts) => { if (nonce.current === currentNonce) setState({ counts, loading: false, problem: null }) })
        .catch((error) => {
          if (nonce.current !== currentNonce || isAbortError(error)) return
          const problem = toProblem(error)
          if (problem.code === 'request-superseded') return
          setState({ counts: null, loading: false, problem })
        })
    }, COUNTS_DEBOUNCE_MS)
    // The cleanup also aborts any in-flight request: a superseded request is stale by
    // definition (the nonce would discard its result), and an unmounted hook must not
    // leave a fetch running against the server.
    return () => {
      window.clearTimeout(timer)
      abortController.current?.abort()
    }
  }, [enabled, year, zoom, grain, offsetMs])

  return state
}

export interface UseWorldSearchResult {
  loading: boolean
  problem: WorldAtlasApiProblem | null
  response: WorldSearchResponse | null
}

// Debounced, year-aware search; an empty or too-short query clears results.
export function useWorldSearch(
  query: string,
  year: number,
  enabled: boolean,
  grain: 'year' | 'month' | 'day' | 'hour' = 'year',
  offsetMs = 0,
): UseWorldSearchResult {
  const [state, setState] = useState<UseWorldSearchResult>({ response: null, loading: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)

  useEffect(() => {
    const trimmed = query.trim()
    if (!enabled || trimmed.length < 2) {
      abortController.current?.abort()
      nonce.current += 1
      setState({ response: null, loading: false, problem: null })
      return
    }
    const currentNonce = ++nonce.current
    setState((current) => ({ ...current, loading: true }))
    const timer = window.setTimeout(() => {
      abortController.current?.abort()
      const controller = new AbortController()
      abortController.current = controller
      fetchWorldSearch(trimmed, year, { signal: controller.signal, grain, offsetMs })
        .then((response) => { if (nonce.current === currentNonce) setState({ response, loading: false, problem: null }) })
        .catch((error) => {
          if (nonce.current !== currentNonce || isAbortError(error)) return
          setState({ response: null, loading: false, problem: toProblem(error) })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => { window.clearTimeout(timer) }
  }, [query, year, enabled, grain, offsetMs])

  return state
}

export interface UseWorldFeatureResult {
  detail: WorldFeatureDetail | null
  loading: boolean
  problem: WorldAtlasApiProblem | null
}

export function useWorldFeature(featureId: string | null, time?: {
  year: number
  grain?: 'year' | 'month' | 'day' | 'hour'
  offsetMs?: number
}): UseWorldFeatureResult {
  const [state, setState] = useState<UseWorldFeatureResult>({ detail: null, loading: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)

  useEffect(() => {
    abortController.current?.abort()
    if (!featureId) {
      setState({ detail: null, loading: false, problem: null })
      return
    }
    const controller = new AbortController()
    abortController.current = controller
    const currentNonce = ++nonce.current
    setState((current) => ({ ...current, loading: true, problem: null }))
    fetchWorldFeature(featureId, {
      signal: controller.signal,
      year: time?.year,
      grain: time?.grain,
      offsetMs: time?.offsetMs,
    })
      .then((detail) => { if (nonce.current === currentNonce) setState({ detail, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState({ detail: null, loading: false, problem: toProblem(error) })
      })
    return () => { controller.abort() }
  }, [featureId, time?.year, time?.grain, time?.offsetMs])

  return state
}
