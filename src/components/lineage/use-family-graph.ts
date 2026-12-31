import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { appendAll } from '../../domain/array-safe.ts'
import { RELATIONS, loadUnseenRelatives, relativesOf, type Relation, type TreeRecord } from '../../domain/lineage-graph'
import { fetchTreePeople, type TreePage } from '../../resources/lineage-api'

const PARTS = 80
export const DEFAULT_EXPAND_CAP = 250
export const MAX_HARD_CAP = 1000
/** Backward-compatible default soft cap for toolbar expansions (raiseable via `raiseCap`). */
export const MAX_EXPAND_NODES = DEFAULT_EXPAND_CAP

/** Directional filter for graph expansion. All four default ON so European houses stay connected. */
export interface ExpansionDirections {
  ancestors: boolean
  descendants: boolean
  spouses: boolean
  extended: boolean
}

export const DEFAULT_EXPANSION_DIRECTIONS: ExpansionDirections = {
  ancestors: true,
  descendants: true,
  spouses: true,
  extended: true,
}

export const ALL_EXPANSION_DIRECTIONS: ExpansionDirections = {
  ancestors: true,
  descendants: true,
  spouses: true,
  extended: true,
}

/** Tracks the most recent expansion bloom so spring physics fans new cards outward from their origin. */
export interface BloomEvent {
  originId: string
  addedIds: readonly string[]
  seq: number
}

/** Where a graph's people come from, and how more of them are asked for. */
export interface GraphSource {
  // A new key is a new graph.
  key: string
  load(signal: AbortSignal): Promise<{ records: readonly TreeRecord[]; rest?: readonly string[]; pager?: { total: number } }>
  relatives?(person: string, relation: Relation, offset: number, signal: AbortSignal): Promise<TreePage>
  // A graph of a house or an office is a list of members shown in parts.
  more?(offset: number, signal: AbortSignal): Promise<TreePage>
  // Optional world-scoped batch person fetcher (defaults to Earth `fetchTreePeople`).
  people?(ids: readonly string[], signal: AbortSignal): Promise<readonly TreeRecord[]>
}

// Where the camera should go once the people asked for are drawn: some people, or everyone.
export type FitTarget = readonly string[] | 'all'

/** The people of one family as loaded so far, and the ways to load more: shared by the graph and the list. */
export interface FamilyGraph {
  key: string
  records: ReadonlyMap<string, TreeRecord>
  phase: 'loading' | 'failed' | 'ready'
  retry: () => void
  // The rest of the first set, loading in parts after the first view is drawn.
  progress: { done: number; total: number } | null
  restFailed: boolean
  retryRest: () => void
  // A list of members shown in parts: how many the pager has brought, of how many.
  pager: { total: number; loaded: number } | null
  showMore: () => void
  canExpand: boolean
  expand: (id: string, relation: Relation) => void
  // Distinct unloaded 1-step relatives currently reachable under active directions.
  unseenCount: number
  /** Active soft node ceiling (starts at DEFAULT_EXPAND_CAP=250; grows via `raiseCap`). */
  maxExpandNodes: number
  expandStep: () => void
  expandAll: () => void
  // Honest Steerable Expansion Engine controls.
  directions: ExpansionDirections
  setDirections: (next: ExpansionDirections) => void
  softCap: number
  maxHardCap: number
  raiseCap: (delta: number) => void
  capReached: boolean
  /** Distinct unseen 1-step relatives matching the active `directions`. */
  nearbyCount: number
  /** Distinct unseen 1-step relatives across ALL four directions. */
  totalNearbyCount: number
  /** Expand one generation frontier up to `softCap - records.size` matching active `directions`. */
  expandOneGen: () => void
  /** Expand ancestors + descendants + spouses around `focusId` within remaining budget. */
  expandBranch: (focusId: string) => void
  /** Origin & IDs of the most recent expansion so `useSpringGraph` blooms new cards smoothly. */
  lastBloom: BloomEvent | null
  canCollapseAll: boolean
  collapseAll: () => void
  collapsibleIds: ReadonlySet<string>
  collapseNode: (id: string) => void
  busy: string | null
  problem: string | null
  // Each request has a new number, so a view can take each one once.
  fit: { request: number; target: FitTarget }
}

function mergeRecord(existing: TreeRecord | undefined, incoming: TreeRecord): TreeRecord {
  if (!existing) return incoming
  // An office holder record upgrades an earlier bridging record and preserves reign dates.
  if (existing.bridging && !incoming.bridging) return incoming
  if (!existing.reign && incoming.reign) return { ...existing, reign: incoming.reign, bridging: incoming.bridging }
  return existing
}

/** Clamp a soft expansion cap cleanly within `[1, maxHardCap]`. */
export function clampSoftCap(current: number, delta: number, maxHardCap = MAX_HARD_CAP): number {
  if (!Number.isFinite(delta)) return Math.min(maxHardCap, Math.max(1, Math.round(current)))
  return Math.min(maxHardCap, Math.max(1, Math.round(current + delta)))
}

/** True when the current graph has hit its soft cap while more relatives remain expandable. */
export function computeCapReached(loadedSize: number, softCap: number, nearbyCount: number): boolean {
  return loadedSize >= softCap && nearbyCount > 0
}

// Compute loaded ancestor and descendant bloodline sets starting from `seeds` (cycle-safe, bidirectional).
function collectBloodlineSets(
  records: ReadonlyMap<string, TreeRecord>,
  seeds: readonly string[],
): { ancestors: Set<string>; descendants: Set<string>; bloodline: Set<string> } {
  const reverseParents = new Map<string, string[]>()
  const reverseChildren = new Map<string, string[]>()
  for (const record of records.values()) {
    for (const parentId of record.parents) {
      if (!records.has(parentId)) continue
      const list = reverseChildren.get(parentId)
      if (list) list.push(record.id)
      else reverseChildren.set(parentId, [record.id])
    }
    for (const childId of record.children) {
      if (!records.has(childId)) continue
      const list = reverseParents.get(childId)
      if (list) list.push(record.id)
      else reverseParents.set(childId, [record.id])
    }
  }

  const walk = (direction: 'up' | 'down'): Set<string> => {
    const visited = new Set<string>()
    const queue: string[] = []
    for (const seed of seeds) {
      if (records.has(seed) && !visited.has(seed)) {
        visited.add(seed)
        queue.push(seed)
      }
    }
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head]
      const record = records.get(id)
      if (!record) continue
      const forward = direction === 'up' ? record.parents : record.children
      const backward = direction === 'up' ? (reverseParents.get(id) ?? []) : (reverseChildren.get(id) ?? [])
      for (const nextId of forward) {
        if (records.has(nextId) && !visited.has(nextId)) {
          visited.add(nextId)
          queue.push(nextId)
        }
      }
      for (const nextId of backward) {
        if (records.has(nextId) && !visited.has(nextId)) {
          visited.add(nextId)
          queue.push(nextId)
        }
      }
    }
    return visited
  }

  const ancestors = walk('up')
  const descendants = walk('down')
  const bloodline = new Set<string>([...ancestors, ...descendants])
  return { ancestors, descendants, bloodline }
}

// Order loaded records by BFS hop distance from `focusId` so budget-limited expansions bring in
// the closest kin first instead of arbitrary map-insertion order.
function orderLoadedFromFocus(records: ReadonlyMap<string, TreeRecord>, focusId?: string): TreeRecord[] {
  if (!focusId || !records.has(focusId)) return [...records.values()]
  const visited = new Set<string>([focusId])
  const queue: string[] = [focusId]
  for (let head = 0; head < queue.length; head++) {
    const current = records.get(queue[head])
    if (!current) continue
    for (const relation of RELATIONS) {
      for (const relId of relativesOf(current, relation)) {
        if (records.has(relId) && !visited.has(relId)) {
          visited.add(relId)
          queue.push(relId)
        }
      }
    }
  }
  const ordered: TreeRecord[] = []
  for (const id of queue) {
    const record = records.get(id)
    if (record) ordered.push(record)
  }
  for (const record of records.values()) {
    if (!visited.has(record.id)) ordered.push(record)
  }
  return ordered
}

/**
 * Distinct unloaded 1-step relative IDs reachable under `directions`.
 * - `ancestors` -> `parents`
 * - `descendants` -> `children`
 * - `spouses` -> `partners`
 * - `extended` -> `siblings` AND full multi-hop growth across all loaded records (including in-laws).
 * When `extended` is `false`, multi-hop growth is restricted to the direct bloodline (ancestors +
 * descendants) and direct spouses of `focusId` (or of non-bridging office holders when no `focusId`
 * is provided) rather than spreading across in-laws' parents and siblings.
 */
export function unseenRelativeIdsByDirections(
  records: ReadonlyMap<string, TreeRecord>,
  directions: ExpansionDirections,
  focusId?: string,
): string[] {
  if (!directions.ancestors && !directions.descendants && !directions.spouses && !directions.extended) {
    return []
  }

  const ordered = orderLoadedFromFocus(records, focusId)
  const unseen = new Set<string>()
  const collect = (ids: readonly string[]) => {
    for (const relId of ids) {
      if (!records.has(relId)) unseen.add(relId)
    }
  }

  if (directions.extended) {
    for (const record of ordered) {
      if (directions.ancestors) collect(record.parents)
      if (directions.descendants) collect(record.children)
      if (directions.spouses) collect(record.partners)
      collect(relativesOf(record, 'siblings'))
    }
    return [...unseen]
  }

  // `extended === false`: keep expansion strictly on direct bloodline + direct spouses.
  const hasFocus = Boolean(focusId && records.has(focusId))
  const holderSeeds = hasFocus
    ? [focusId!]
    : ordered.filter((record) => record.ruled && !record.bridging).map((record) => record.id)

  if (holderSeeds.length > 0) {
    const { ancestors, descendants, bloodline } = collectBloodlineSets(records, holderSeeds)
    for (const record of ordered) {
      if (!bloodline.has(record.id)) continue
      if (directions.ancestors && ancestors.has(record.id)) collect(record.parents)
      if (directions.descendants && descendants.has(record.id)) collect(record.children)
      if (directions.spouses) collect(record.partners)
    }
    return [...unseen]
  }

  // Generic fallback when no focus or office holder is specified: traverse enabled core links only.
  for (const record of ordered) {
    if (directions.ancestors) collect(record.parents)
    if (directions.descendants) collect(record.children)
    if (directions.spouses) collect(record.partners)
  }
  return [...unseen]
}

const BRANCH_DIRECTIONS: ExpansionDirections = {
  ancestors: true,
  descendants: true,
  spouses: true,
  extended: false,
}

/** Next unseen branch candidate IDs (ancestors + descendants + spouses) around `focusId`, capped to `budget`. */
export function branchExpansionCandidates(
  records: ReadonlyMap<string, TreeRecord>,
  focusId: string,
  budget: number,
): string[] {
  if (budget <= 0 || !records.has(focusId)) return []
  return unseenRelativeIdsByDirections(records, BRANCH_DIRECTIONS, focusId).slice(0, budget)
}

function findOriginForAdded(
  records: ReadonlyMap<string, TreeRecord>,
  addedIds: readonly string[],
  preferredOrigin?: string,
): string | null {
  if (preferredOrigin && records.has(preferredOrigin)) return preferredOrigin
  const addedSet = new Set(addedIds)
  for (const record of records.values()) {
    if (addedSet.has(record.id)) continue
    for (const relation of RELATIONS) {
      if (relativesOf(record, relation).some((relId) => addedSet.has(relId))) {
        return record.id
      }
    }
  }
  return null
}

export function useFamilyGraph(source: GraphSource, root?: string): FamilyGraph {
  const [records, setRecords] = useState<ReadonlyMap<string, TreeRecord>>(() => new Map())
  const [phase, setPhase] = useState<FamilyGraph['phase']>('loading')
  const [attempt, setAttempt] = useState(0)
  const [progress, setProgress] = useState<FamilyGraph['progress']>(null)
  const [restFailed, setRestFailed] = useState(false)
  const [pager, setPager] = useState<FamilyGraph['pager']>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [fit, setFit] = useState<FamilyGraph['fit']>({ request: 0, target: 'all' })
  const [collapsibleIds, setCollapsibleIds] = useState<ReadonlySet<string>>(() => new Set())
  const [baselineSize, setBaselineSize] = useState(0)
  const [directions, setDirectionsState] = useState<ExpansionDirections>(DEFAULT_EXPANSION_DIRECTIONS)
  const [softCap, setSoftCap] = useState<number>(DEFAULT_EXPAND_CAP)
  const [lastBloom, setLastBloom] = useState<BloomEvent | null>(null)

  const loaded = useRef<ReadonlyMap<string, TreeRecord>>(records)
  const baseline = useRef<Map<string, TreeRecord>>(new Map())
  const directionsRef = useRef<ExpansionDirections>(directions)
  const softCapRef = useRef<number>(softCap)
  const bloomSeqRef = useRef(0)
  // Maps each node id to the non-baseline node ids expanded from it, for per-node collapse.
  const expandedFrom = useRef<Map<string, Set<string>>>(new Map())
  // Every request of one graph runs under its controller, aborted when the graph changes.
  const graph = useRef(new AbortController())
  const paged = useRef(new Map<string, number>())
  const waiting = useRef<{ ids: readonly string[]; total: number }>({ ids: [], total: 0 })

  const setDirections = useCallback((next: ExpansionDirections) => {
    const normalized: ExpansionDirections = {
      ancestors: Boolean(next.ancestors),
      descendants: Boolean(next.descendants),
      spouses: Boolean(next.spouses),
      extended: Boolean(next.extended),
    }
    directionsRef.current = normalized
    setDirectionsState(normalized)
  }, [])

  const raiseCap = useCallback((delta: number) => {
    if (!Number.isFinite(delta) || delta === 0) return
    const next = clampSoftCap(softCapRef.current, delta, MAX_HARD_CAP)
    softCapRef.current = next
    setSoftCap(next)
  }, [])

  const recordBloom = useCallback((originId: string | undefined, addedIds: readonly string[]) => {
    if (addedIds.length === 0) return
    const resolvedOrigin = findOriginForAdded(loaded.current, addedIds, originId ?? root)
    if (!resolvedOrigin) return
    bloomSeqRef.current += 1
    setLastBloom({ originId: resolvedOrigin, addedIds, seq: bloomSeqRef.current })
  }, [root])

  const syncCollapsible = useCallback(() => {
    const active = new Set<string>()
    for (const [parentId, children] of expandedFrom.current) {
      for (const childId of children) {
        if (loaded.current.has(childId) && !baseline.current.has(childId)) {
          active.add(parentId)
          break
        }
      }
    }
    setCollapsibleIds(active)
  }, [])

  const commit = useCallback((next: ReadonlyMap<string, TreeRecord>) => {
    loaded.current = next
    setRecords(next)
  }, [])

  const addRecords = useCallback((added: readonly TreeRecord[], options?: { asBaseline?: boolean; expandedBy?: string }) => {
    const current = loaded.current
    let changed = false
    const next = new Map(current)
    const newlyAdded: string[] = []
    for (const record of added) {
      const existing = next.get(record.id)
      const merged = mergeRecord(existing, record)
      if (!existing) newlyAdded.push(record.id)
      if (merged !== existing) {
        next.set(record.id, merged)
        changed = true
      }
      if (options?.asBaseline) {
        const baseExisting = baseline.current.get(record.id)
        baseline.current.set(record.id, mergeRecord(baseExisting, record))
      }
    }
    if (options?.asBaseline) setBaselineSize(baseline.current.size)
    if (!changed) return newlyAdded
    if (!options?.asBaseline && newlyAdded.length > 0) {
      if (options?.expandedBy) {
        const bucket = expandedFrom.current.get(options.expandedBy) ?? new Set<string>()
        for (const id of newlyAdded) if (!baseline.current.has(id)) bucket.add(id)
        if (bucket.size > 0) expandedFrom.current.set(options.expandedBy, bucket)
      } else {
        // Attribute batch-expanded nodes to any currently loaded neighbor referencing them.
        const addedSet = new Set(newlyAdded)
        for (const existing of current.values()) {
          for (const relation of RELATIONS) {
            for (const relId of relativesOf(existing, relation)) {
              if (addedSet.has(relId) && !baseline.current.has(relId)) {
                const bucket = expandedFrom.current.get(existing.id) ?? new Set<string>()
                bucket.add(relId)
                expandedFrom.current.set(existing.id, bucket)
              }
            }
          }
        }
      }
    }
    commit(next)
    syncCollapsible()
    return newlyAdded
  }, [commit, syncCollapsible])

  const requestFit = useCallback((target: FitTarget) => setFit((current) => ({ request: current.request + 1, target })), [])

  // The rest of the first set, in parts. A failure keeps what is drawn and can be tried again.
  const loadRest = useCallback(async (signal: AbortSignal) => {
    const ids = waiting.current.ids.filter((id) => !loaded.current.has(id))
    if (ids.length === 0) return
    const { total } = waiting.current
    setRestFailed(false)
    try {
      const loadPeople = source.people ?? fetchTreePeople
      for (let at = 0; at < ids.length; at += PARTS) {
        setProgress({ done: total - (ids.length - at), total })
        const more = await loadPeople(ids.slice(at, at + PARTS), signal)
        if (signal.aborted) return
        addRecords(more, { asBaseline: true })
      }
      waiting.current = { ids: [], total: 0 }
      setProgress(null)
      // The rest has moved people about: the view comes back to the person.
      if (root && loaded.current.has(root)) requestFit([root])
    } catch {
      if (signal.aborted) return
      setProgress(null)
      setRestFailed(true)
    }
  }, [addRecords, requestFit, root])

  // A new graph starts over; the first part opens it, and the rest follow in parts.
  useEffect(() => {
    const controller = new AbortController()
    graph.current = controller
    baseline.current = new Map()
    expandedFrom.current = new Map()
    softCapRef.current = DEFAULT_EXPAND_CAP
    setSoftCap(DEFAULT_EXPAND_CAP)
    setLastBloom(null)
    setBaselineSize(0)
    setCollapsibleIds(new Set())
    commit(new Map())
    setPhase('loading')
    setProgress(null)
    setRestFailed(false)
    setPager(null)
    setBusy(null)
    setProblem(null)
    paged.current = new Map()
    waiting.current = { ids: [], total: 0 }
    source.load(controller.signal).then(({ records: first, rest, pager: more }) => {
      if (controller.signal.aborted) return
      const initial = new Map(first.map((record) => [record.id, record]))
      baseline.current = new Map(initial)
      setBaselineSize(initial.size)
      commit(initial)
      const holderCount = first.filter((record) => !record.bridging).length
      setPager(more ? { total: more.total, loaded: holderCount } : null)
      setPhase('ready')
      // The view opens on the person, close enough to read; the overview shows the rest.
      requestFit(root && first.some((record) => record.id === root) ? [root] : 'all')
      const ids = (rest ?? []).filter((id) => !first.some((record) => record.id === id))
      waiting.current = { ids, total: first.length + ids.length }
      void loadRest(controller.signal)
    }).catch(() => { if (!controller.signal.aborted) setPhase('failed') })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.key, attempt])

  const expand = useCallback((id: string, relation: Relation) => {
    const relatives = source.relatives
    if (!relatives) return
    const { signal } = graph.current
    const key = `${id}\u0000${relation}`
    setBusy(id)
    setProblem(null)
    loadUnseenRelatives((offset) => relatives(id, relation, offset, signal), paged.current.get(key) ?? 0, (other) => loaded.current.has(other))
      .then(({ people, offset }) => {
        if (signal.aborted) return
        if (people.length === 0) {
          // The pages ran out with no one new: the next try starts from the top.
          paged.current.delete(key)
          setProblem('No one more is recorded there.')
          return
        }
        paged.current.set(key, offset)
        const added = addRecords(people, { expandedBy: id })
        recordBloom(id, added)
        requestFit([id, ...people.map((person) => person.id)])
      })
      .catch(() => {
        if (signal.aborted) return
        paged.current.delete(key)
        setProblem('More of this family could not be loaded just now.')
      })
      .finally(() => { if (!signal.aborted) setBusy(null) })
  }, [source, addRecords, recordBloom, requestFit])

  const fetchBatchIds = useCallback(async (ids: readonly string[], signal: AbortSignal): Promise<TreeRecord[]> => {
    const loadPeople = source.people ?? fetchTreePeople
    const fetched: TreeRecord[] = []
    for (let at = 0; at < ids.length; at += PARTS) {
      const chunk = await loadPeople(ids.slice(at, at + PARTS), signal)
      if (signal.aborted) return fetched
      appendAll(fetched, chunk)
    }
    return fetched
  }, [source])

  const expandOneGen = useCallback(() => {
    if (!source.relatives) return
    const budget = softCapRef.current - loaded.current.size
    if (budget <= 0) return
    const ids = unseenRelativeIdsByDirections(loaded.current, directionsRef.current, root).slice(0, budget)
    if (ids.length === 0) return
    const { signal } = graph.current
    setBusy('expand-step')
    setProblem(null)
    fetchBatchIds(ids, signal)
      .then((fetched) => {
        if (signal.aborted) return
        const added = addRecords(fetched)
        if (added.length > 0) {
          recordBloom(root, added)
          requestFit('all')
        }
      })
      .catch(() => {
        if (!signal.aborted) setProblem('More of this family could not be loaded just now.')
      })
      .finally(() => { if (!signal.aborted) setBusy(null) })
  }, [source.relatives, root, fetchBatchIds, addRecords, recordBloom, requestFit])

  const expandStep = expandOneGen

  const expandBranch = useCallback((focusId: string) => {
    if (!source.relatives) return
    if (!focusId || !loaded.current.has(focusId)) return
    if (loaded.current.size >= softCapRef.current) return
    const { signal } = graph.current
    setBusy('expand-branch')
    setProblem(null)
    ;(async () => {
      const allAdded: string[] = []
      // Expand up to 2 branch waves (ancestors + descendants + spouses around `focusId`) within budget.
      for (let wave = 0; wave < 2; wave++) {
        if (signal.aborted) return
        const budget = softCapRef.current - loaded.current.size
        if (budget <= 0) break
        const ids = branchExpansionCandidates(loaded.current, focusId, budget)
        if (ids.length === 0) break
        const fetched = await fetchBatchIds(ids, signal)
        if (signal.aborted) return
        const added = addRecords(fetched, { expandedBy: focusId })
        appendAll(allAdded, added)
        if (added.length === 0) break
      }
      if (!signal.aborted && allAdded.length > 0) {
        recordBloom(focusId, allAdded)
        requestFit([focusId, ...allAdded])
      }
    })().catch(() => {
      if (!signal.aborted) setProblem('More of this family could not be loaded just now.')
    }).finally(() => {
      if (!signal.aborted) setBusy(null)
    })
  }, [source.relatives, fetchBatchIds, addRecords, recordBloom, requestFit])

  const expandAll = useCallback(() => {
    if (!source.relatives) return
    if (loaded.current.size >= softCapRef.current) return
    const { signal } = graph.current
    setBusy('expand-all')
    setProblem(null)
    ;(async () => {
      const allAdded: string[] = []
      while (!signal.aborted && loaded.current.size < softCapRef.current) {
        const budget = softCapRef.current - loaded.current.size
        const ids = unseenRelativeIdsByDirections(loaded.current, directionsRef.current, root).slice(0, budget)
        if (ids.length === 0) break
        const fetched = await fetchBatchIds(ids, signal)
        if (signal.aborted) return
        const added = addRecords(fetched)
        appendAll(allAdded, added)
        if (added.length === 0) break
      }
      if (!signal.aborted && allAdded.length > 0) {
        recordBloom(root, allAdded)
        requestFit('all')
      }
    })().catch(() => {
      if (!signal.aborted) setProblem('More of this family could not be loaded just now.')
    }).finally(() => {
      if (!signal.aborted) setBusy(null)
    })
  }, [source.relatives, root, fetchBatchIds, addRecords, recordBloom, requestFit])

  const collapseAll = useCallback(() => {
    if (baseline.current.size === 0) return
    expandedFrom.current = new Map()
    paged.current = new Map()
    setProblem(null)
    setLastBloom(null)
    const next = new Map(baseline.current)
    commit(next)
    setCollapsibleIds(new Set())
    requestFit(root && next.has(root) ? [root] : 'all')
  }, [commit, requestFit, root])

  const collapseNode = useCallback((id: string) => {
    const direct = expandedFrom.current.get(id)
    if (!direct || direct.size === 0) return
    const toRemove = new Set<string>()
    const queue = [...direct]
    while (queue.length > 0) {
      const candidate = queue.pop()!
      if (toRemove.has(candidate) || baseline.current.has(candidate) || candidate === root) continue
      toRemove.add(candidate)
      const nested = expandedFrom.current.get(candidate)
      if (nested) for (const nextId of nested) queue.push(nextId)
    }
    if (toRemove.size === 0) return
    const next = new Map(loaded.current)
    for (const removedId of toRemove) {
      next.delete(removedId)
      expandedFrom.current.delete(removedId)
    }
    expandedFrom.current.delete(id)
    for (const relation of RELATIONS) paged.current.delete(`${id}\u0000${relation}`)
    for (const removedId of toRemove) {
      for (const relation of RELATIONS) paged.current.delete(`${removedId}\u0000${relation}`)
    }
    setProblem(null)
    commit(next)
    syncCollapsible()
  }, [commit, root, syncCollapsible])

  const showMore = useCallback(() => {
    if (!source.more || !pager) return
    const { signal } = graph.current
    setBusy('pager')
    setProblem(null)
    source.more(pager.loaded, signal).then((page) => {
      if (signal.aborted) return
      const newHolders = page.people.filter((person) => !person.bridging).length
      // An empty page ends the list, whatever its total says.
      setPager({ total: page.total, loaded: newHolders === 0 ? page.total : pager.loaded + newHolders })
      addRecords(page.people, { asBaseline: true })
      if (page.people.length > 0) requestFit(page.people.map((person) => person.id))
    }).catch(() => {
      if (!signal.aborted) setProblem('More could not be loaded just now.')
    }).finally(() => { if (!signal.aborted) setBusy(null) })
  }, [source, pager, addRecords, requestFit])

  const nearbyCount = useMemo(
    () => unseenRelativeIdsByDirections(records, directions, root).length,
    [records, directions, root],
  )
  const totalNearbyCount = useMemo(
    () => unseenRelativeIdsByDirections(records, ALL_EXPANSION_DIRECTIONS).length,
    [records],
  )
  const capReached = computeCapReached(records.size, softCap, nearbyCount)
  const canCollapseAll = records.size > baselineSize && baselineSize > 0

  return {
    key: source.key,
    records,
    phase,
    retry: () => setAttempt((value) => value + 1),
    progress,
    restFailed,
    retryRest: () => { void loadRest(graph.current.signal) },
    pager,
    showMore,
    canExpand: Boolean(source.relatives),
    expand,
    unseenCount: nearbyCount,
    maxExpandNodes: softCap,
    expandStep,
    expandAll,
    directions,
    setDirections,
    softCap,
    maxHardCap: MAX_HARD_CAP,
    raiseCap,
    capReached,
    nearbyCount,
    totalNearbyCount,
    expandOneGen,
    expandBranch,
    lastBloom,
    canCollapseAll,
    collapseAll,
    collapsibleIds,
    collapseNode,
    busy,
    problem,
    fit,
  }
}
