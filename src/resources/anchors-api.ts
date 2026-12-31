// Client resources for the reference-anchors batch endpoint (GET /api/graph/reference-anchors,
// server/graph/reference-anchors.mjs): the quiet per-row "appears on the map" / "has a date"
// badges on reference lists and Study Lists, plus their filters. Mirrors src/resources/
// graph-api.ts's fetch helper and problem shape. The hook is deliberately progressive: rows
// render immediately and badges appear as each batch resolves — anchor loading never blocks or
// reorders the list itself.

import { useEffect, useMemo, useRef, useState } from 'react'

import type { ReferenceAnchor } from '../domain/anchors'
import type { Address } from '../domain/corpus'
import { apiUrl } from './api-url.ts'

export interface AnchorsApiProblem {
  code: string
  message: string
}

// Batch size per request. The server caps a request at 200 distinct addresses
// (server/graph/reference-anchors.mjs ANCHOR_REFS_CAP); 80 stays comfortably inside that AND
// inside Node's default 16 KB request-header ceiling even for the longest canonical addresses
// (an Odyssey CTS address is ~50 characters, so 80 of them is ~4 KB of query string).
const ANCHOR_BATCH_SIZE = 80

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): AnchorsApiProblem {
  const withProblem = error as Error & { problem?: AnchorsApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

async function getJson<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) {
    let problem: AnchorsApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: AnchorsApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: AnchorsApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

// One batch request. `addresses` must hold at most the server's per-request cap (200); the hook
// below chunks for you. Every requested address comes back exactly once — an unanchored one as the
// honest { address, placeCount: 0 }.
export function fetchReferenceAnchors(
  corpusId: string,
  addresses: readonly Address[],
  options?: { signal?: AbortSignal },
): Promise<readonly ReferenceAnchor[]> {
  if (addresses.length === 0) return Promise.resolve([])
  const params = new URLSearchParams({ corpus: corpusId, refs: addresses.join(',') })
  return getJson<{ anchors: readonly ReferenceAnchor[] }>(`/api/graph/reference-anchors?${params.toString()}`, options)
    .then((payload) => payload.anchors)
}

export interface UseReferenceAnchorsResult {
  // Anchors for the current corpus keyed by address. An address absent from the map is still
  // loading (or failed) — an address KNOWN to be unanchored is present with placeCount 0.
  anchors: ReadonlyMap<Address, ReferenceAnchor>
  // True while any batch is in flight. Rows should render regardless; this only drives quiet
  // "still checking" affordances (e.g. not treating absent anchors as unanchored in a filter).
  loading: boolean
  problem: AnchorsApiProblem | null
}

// Progressive per-row anchors for a visible reference list. Batches the addresses into capped
// requests, caches per corpus+address for the lifetime of the hook instance (revisiting a page of
// rows never refetches), and never blocks rendering — the returned map simply gains entries as
// batches land. Results are keyed by address, so a late response can never mislabel a different
// row; there is no stale-response race to guard beyond instance unmount.
export function useReferenceAnchors(corpusId: string | null, addresses: readonly Address[]): UseReferenceAnchorsResult {
  const cache = useRef(new Map<string, ReferenceAnchor>())
  const pending = useRef(new Set<string>())
  const abort = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const [resolvedCount, setResolvedCount] = useState(0)
  const [inFlight, setInFlight] = useState(0)
  const [problem, setProblem] = useState<AnchorsApiProblem | null>(null)

  // Content-keyed dependency: a parent re-render with an identical (but newly allocated) address
  // array must not refire the effect.
  const addressesKey = addresses.join('\n')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abort.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!corpusId) return
    const wanted = addressesKey === '' ? [] : addressesKey.split('\n')
    const missing: Address[] = []
    const seen = new Set<string>()
    for (const address of wanted) {
      const key = `${corpusId}\n${address}`
      if (seen.has(address) || cache.current.has(key) || pending.current.has(key)) continue
      seen.add(address)
      missing.push(address)
    }
    if (missing.length === 0) return
    if (!abort.current || abort.current.signal.aborted) abort.current = new AbortController()
    const controller = abort.current
    for (const address of missing) pending.current.add(`${corpusId}\n${address}`)
    const batches: Address[][] = []
    for (let start = 0; start < missing.length; start += ANCHOR_BATCH_SIZE) {
      batches.push(missing.slice(start, start + ANCHOR_BATCH_SIZE))
    }
    setInFlight((count) => count + batches.length)
    for (const batch of batches) {
      fetchReferenceAnchors(corpusId, batch, { signal: controller.signal })
        .then((anchors) => {
          for (const anchor of anchors) cache.current.set(`${corpusId}\n${anchor.address}`, anchor)
          for (const address of batch) pending.current.delete(`${corpusId}\n${address}`)
          if (!mounted.current) return
          setInFlight((count) => count - 1)
          setResolvedCount((count) => count + anchors.length)
        })
        .catch((error) => {
          for (const address of batch) pending.current.delete(`${corpusId}\n${address}`)
          if (!mounted.current) return
          setInFlight((count) => count - 1)
          if (!isAbortError(error)) setProblem(toProblem(error))
        })
    }
  }, [corpusId, addressesKey])

  return useMemo(() => {
    const anchors = new Map<Address, ReferenceAnchor>()
    if (corpusId && addressesKey !== '') {
      for (const address of addressesKey.split('\n')) {
        const anchor = cache.current.get(`${corpusId}\n${address}`)
        if (anchor) anchors.set(address, anchor)
      }
    }
    return { anchors, loading: inFlight > 0, problem }
    // resolvedCount is the cache-content signal: the memo must rebuild when a batch lands even
    // though the cache ref itself is stable.
  }, [corpusId, addressesKey, resolvedCount, inFlight, problem])
}
