// The people, places, and links the installed books name, read from the local /api/graph/*
// routes. Those routes are read-only: every person, place, group, and link they serve is
// installed, sourced data or an explicitly cited curated relationship; none is invented. The
// reader's choice where sources differ ("Use this") is saved through the same
// /api/library/claims and /api/library/atlas-preferences routes the atlas uses. The hooks keep
// the newest answer only (AbortController plus a request counter), so a quick change of person
// never shows a slower, older answer.

import { useEffect, useRef, useState } from 'react'

import type {
  EntityPassages,
  GraphClaim,
  GraphPreference,
  GraphScope,
  NodeKind,
} from '../domain/graph'
import type { ClaimStatus, ConfidenceLevel } from '../domain/atlas'
import { apiUrl } from './api-url.ts'

export interface GraphApiProblem {
  code: string
  message: string
}

// The shape createClaim accepts before the store mints id/authoredBy/createdAt/updatedAt --
// mirrors server/library-store.mjs's widened isValidAtlasClaimInput. A graph claim carries a
// free-text `value` (the proposed assertion) and a `confidence` word in place of the atlas's
// geometry/temporalClaim; sourceNote is required and non-empty.
export interface NewGraphClaimInput {
  confidence?: ConfidenceLevel
  sourceNote: string
  status: ClaimStatus
  targetId: string
  targetKind: GraphClaim['targetKind']
  value?: string
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
}

function toProblem(error: unknown): GraphApiProblem {
  const withProblem = error as Error & { problem?: GraphApiProblem }
  return withProblem.problem ?? { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}

async function getJson<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) {
    let problem: GraphApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: GraphApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: GraphApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

// Mirrors atlas-api.ts's mutateJson: request-boundary.mjs requires content-type: application/json
// on every POST/PUT with a body (DELETE is exempt), keyed off the method not the body presence.
async function mutateJson<T>(path: string, init: RequestInit): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const needsJsonHeader = method !== 'GET' && method !== 'DELETE'
  const response = await fetch(apiUrl(path), {
    cache: 'no-store',
    ...init,
    headers: needsJsonHeader ? { 'content-type': 'application/json', ...(init.headers ?? {}) } : init.headers,
  })
  if (!response.ok) {
    let problem: GraphApiProblem = { code: `http-${response.status}`, message: `Request failed with HTTP ${response.status}.` }
    try {
      const payload = await response.json() as { error?: GraphApiProblem }
      if (payload.error) problem = payload.error
    } catch {
      // Non-JSON error body; keep the generic problem.
    }
    const error = new Error(problem.message) as Error & { problem: GraphApiProblem }
    error.problem = problem
    throw error
  }
  return await response.json() as T
}

// One "Often mentioned" card: a most-mentioned name computed from the installed books' own
// people and places — ranked by connection count × mention count and interleaved across books
// on the server. Never an authored list.
export interface GraphShelfEntry {
  id: string
  corpusId: string
  workId: string
  kind: string
  label: string
  connectionCount: number
  mentionCount: number
  corpusCategory?: string
  summary?: string
  generatedBy?: 'machine'
  anchor?: string
}

export function fetchGraphShelf(options?: { signal?: AbortSignal }): Promise<{ entries: readonly GraphShelfEntry[] }> {
  return getJson('/api/graph/shelf', options)
}

export interface UseGraphShelfResult {
  entries: readonly GraphShelfEntry[]
  loading: boolean
  problem: GraphApiProblem | null
}

export function useGraphShelf(): UseGraphShelfResult {
  const [state, setState] = useState<UseGraphShelfResult>({ entries: [], loading: true, problem: null })
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    fetchGraphShelf({ signal: controller.signal })
      .then((result) => { if (!cancelled) setState({ entries: result.entries, loading: false, problem: null }) })
      .catch((error) => { if (!cancelled && !isAbortError(error)) setState({ entries: [], loading: false, problem: toProblem(error) }) })
    return () => { cancelled = true; controller.abort() }
  }, [])
  return state
}

// A person's, group's, or place's links out to `depth` steps (default 1), bounded by the server's
// size cap (`truncated` says the cap was reached).
export function fetchGraphNode(nodeId: string, depth: number | undefined, options?: { signal?: AbortSignal }): Promise<GraphScope> {
  const params = new URLSearchParams({ id: nodeId })
  if (depth !== undefined) params.set('depth', String(depth))
  return getJson(`/api/graph/node?${params.toString()}`, options)
}

// Every passage that mentions one entity, in reading order, plus its dated
// events (server/graph/graph-service.mjs entityPassages).
export function fetchEntityPassages(nodeId: string, options?: { signal?: AbortSignal }): Promise<EntityPassages> {
  const params = new URLSearchParams({ id: nodeId })
  return getJson(`/api/graph/entity-passages?${params.toString()}`, options)
}

export type CrossBookClusterBasis = 'wikidata' | 'bible-wikidata' | 'cycle' | 'verified-name'

export type CrossBookMatchMethod =
  | 'qid'
  | 'verified-name-era'
  | 'bible-tipnr-bridge'
  | 'cycle-name'
  | 'cycle-alias'
  | 'odyssey-bridge'
  | 'edda-myth'

export interface CrossBookClusterSummary {
  id: string
  label: string
  basis: CrossBookClusterBasis
  qid?: string
  cycleId?: string
}

export interface CrossBookInstalledAppearance {
  entityId: string
  corpusId: string
  workId: string
  workTitle: string
  label: string
  passageCount: number
  matchMethod: CrossBookMatchMethod
}

export interface CrossBookAvailableAppearance {
  entityId: string
  corpusId: string
  workId: string
  workTitle: string
  resourceId: string
  label: string
  matchMethod: CrossBookMatchMethod
}

export interface CrossBookAnomalousQid {
  qid: string
  reason: string
  detail: string
}

export interface EntityCrossBookResponse {
  cluster: CrossBookClusterSummary | null
  installed: readonly CrossBookInstalledAppearance[]
  available: readonly CrossBookAvailableAppearance[]
  anomalousQid?: CrossBookAnomalousQid
}

// Verified cross-book appearances of one person, split into books installed on this device
// (with live passage counts) and downloadable books in the Library.
export function fetchEntityCrossBook(entityId: string, options?: { signal?: AbortSignal }): Promise<EntityCrossBookResponse> {
  const params = new URLSearchParams({ id: entityId })
  return getJson(`/api/graph/entity-cross-book?${params.toString()}`, options)
}

// Every entity the installed evidence attests at one reading unit (verse/line) — the
// inspector's verse-level entity truth, independent of in-text span matches.
export function fetchEntitiesAt(corpusId: string, address: string, options?: { signal?: AbortSignal }): Promise<{ entities: readonly { id: string; label: string; kind: string; corpusCategory?: string }[] }> {
  const params = new URLSearchParams({ corpus: corpusId, address })
  return getJson(`/api/graph/entities-at?${params.toString()}`, options)
}

// ---- Everyone in one book -----------------------------------------------------------------
// GET /api/graph/entities: a capped, ranked listing of the names one book holds. The People &
// places home walks it page by page for its A to Z list.

export interface GraphEntitySummary {
  // The entity's first reference's display address (the server's matchEntities anchor) -- the
  // disambiguator that keeps six same-named "Mary" rows tell-apart-able, and the directory's
  // "first at ..." line.
  anchor?: string
  // Other names the books give the same entity, when it has any.
  aliases?: readonly string[]
  corpusCategory?: string
  id: string
  kind: NodeKind
  label: string
}

export interface GraphEntityListResult {
  entities: readonly GraphEntitySummary[]
  total: number
  truncated: boolean
}

// `offset` pages the ranked match set (server matchEntities): the A to Z list walks a book's
// whole list in capped pages rather than ever asking for an uncapped response. `truncated` is per
// page -- true while matches remain beyond the returned page.
export function fetchGraphEntities(
  corpusId: string,
  options?: { cap?: number; kind?: NodeKind; offset?: number; query?: string; signal?: AbortSignal; work?: string },
): Promise<GraphEntityListResult> {
  const params = new URLSearchParams({ corpus: corpusId })
  if (options?.work) params.set('work', options.work)
  if (options?.query) params.set('q', options.query)
  if (options?.kind) params.set('kind', options.kind)
  if (options?.cap !== undefined) params.set('cap', String(options.cap))
  if (options?.offset !== undefined) params.set('offset', String(options.offset))
  return getJson(`/api/graph/entities?${params.toString()}`, { signal: options?.signal })
}

// ---- The reader's choice where sources differ (shared claim store) ------------------------
// "Use this" saves the chosen reading as a claim with a non-empty sourceNote (enforced
// server-side), stamped authoredBy:'user' by the store, and prefers it. A preference selects one
// competing reading per target without deleting the others; DELETE is the undo. These hit
// /api/library/* -- the same routes atlas-api.ts uses.

export function fetchGraphClaims(options?: { signal?: AbortSignal }): Promise<{ claims: readonly GraphClaim[] }> {
  return getJson('/api/library/claims', options)
}

export function createGraphClaim(input: NewGraphClaimInput): Promise<GraphClaim> {
  return mutateJson('/api/library/claims', { method: 'POST', body: JSON.stringify(input) })
}

export function fetchGraphPreferences(options?: { signal?: AbortSignal }): Promise<{ preferences: Readonly<Record<string, GraphPreference>> }> {
  return getJson('/api/library/atlas-preferences', options)
}

export function putGraphPreference(targetId: string, preferredClaimId: string): Promise<GraphPreference> {
  return mutateJson('/api/library/atlas-preferences', { method: 'PUT', body: JSON.stringify({ targetId, preferredClaimId }) })
}

export function clearGraphPreference(targetId: string): Promise<{ ok: boolean }> {
  return mutateJson(`/api/library/atlas-preferences/${encodeURIComponent(targetId)}`, { method: 'DELETE' })
}

// ---- Hooks --------------------------------------------------------------------------------

export interface UseGraphNodeResult {
  loading: boolean
  problem: GraphApiProblem | null
  scope: GraphScope | null
}

export function useGraphNode(nodeId: string | null, depth = 1): UseGraphNodeResult {
  const [state, setState] = useState<UseGraphNodeResult>({ scope: null, loading: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)

  useEffect(() => {
    abortController.current?.abort()
    if (!nodeId) { setState({ scope: null, loading: false, problem: null }); return }
    const controller = new AbortController()
    abortController.current = controller
    const currentNonce = ++nonce.current
    setState((current) => ({ ...current, loading: true, problem: null }))
    fetchGraphNode(nodeId, depth, { signal: controller.signal })
      .then((scope) => { if (nonce.current === currentNonce) setState({ scope, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState({ scope: null, loading: false, problem: toProblem(error) })
      })
    return () => { controller.abort() }
  }, [nodeId, depth])

  return state
}

export interface UseEntityPassagesResult {
  loading: boolean
  passages: EntityPassages | null
  problem: GraphApiProblem | null
}

// AbortController + nonce latest-wins, like useGraphNode: switching entities
// quickly never lets a slower response overwrite the one now on screen.
export function useEntityPassages(nodeId: string | null): UseEntityPassagesResult {
  const [state, setState] = useState<UseEntityPassagesResult>({ passages: null, loading: false, problem: null })
  const nonce = useRef(0)
  const abortController = useRef<AbortController | null>(null)

  useEffect(() => {
    abortController.current?.abort()
    if (!nodeId) { setState({ passages: null, loading: false, problem: null }); return }
    const controller = new AbortController()
    abortController.current = controller
    const currentNonce = ++nonce.current
    setState((current) => ({ ...current, loading: true, problem: null }))
    fetchEntityPassages(nodeId, { signal: controller.signal })
      .then((passages) => { if (nonce.current === currentNonce) setState({ passages, loading: false, problem: null }) })
      .catch((error) => {
        if (nonce.current !== currentNonce || isAbortError(error)) return
        setState({ passages: null, loading: false, problem: toProblem(error) })
      })
    return () => { controller.abort() }
  }, [nodeId])

  return state
}
