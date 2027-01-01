import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { appendAll } from '../../domain/array-safe.ts'
import type { LineageTitleSpan } from '../../domain/lineage'
import { RELATIONS, namedRelatives, type Relation, type TreeRecord } from '../../domain/lineage-graph'
import { fetchTreePeople, type OfficeSkeleton } from '../../resources/lineage-api'
import { useLineageWorld } from './calendar-context'
import { recordLife } from './record-life'
import { Button } from '../primitives'
import { GraphPersonCard } from './GraphPersonCard'
import { FamilyLoadingNotes, LineageGraph, RELATION_WORDS, type AtlasLens } from './LineageGraph'
import { SexBadge } from './SexBadge'
import {
  ALL_EXPANSION_DIRECTIONS,
  branchExpansionCandidates,
  computeCapReached,
  unseenRelativeIdsByDirections,
  useFamilyGraph,
  type FamilyGraph,
  type FitTarget,
  type GraphSource,
} from './use-family-graph'

const LIST_NAME_CLASS = 'rounded-sm text-left text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent'
const RELATION_HEADINGS: Record<Relation, string> = { parents: 'Parents', partners: 'Partners', children: 'Children', siblings: 'Siblings' }
const ENSURE_BATCH_SIZE = 80

export interface WindowPagerControl {
  total: number
  start: number
  end: number
  hasEarlier: boolean
  hasLater: boolean
  onBeforeLoadEarlier: () => void
  onBeforeLoadLater: () => void
}

function WindowPagerControls({ graph, pager }: { graph: FamilyGraph; pager: WindowPagerControl }) {
  const rangeStart = Math.min(pager.start + 1, pager.total)
  const rangeEnd = Math.min(Math.max(pager.end, rangeStart), pager.total)
  const paging = graph.busy === 'pager'
  return (
    <>
      {pager.hasEarlier ? (
        <Button
          tone="secondary"
          size="compact"
          disabled={paging}
          onClick={() => {
            pager.onBeforeLoadEarlier()
            graph.showMore()
          }}
        >
          Load earlier
        </Button>
      ) : null}
      <span role="status" className="tabular-nums text-study-muted">
        Showing {rangeStart.toLocaleString('en-US')}–{rangeEnd.toLocaleString('en-US')} of {pager.total.toLocaleString('en-US')}
      </span>
      {pager.hasLater ? (
        <Button
          tone="secondary"
          size="compact"
          disabled={paging}
          onClick={() => {
            pager.onBeforeLoadLater()
            graph.showMore()
          }}
        >
          Load later
        </Button>
      ) : null}
      {graph.problem ? <span role="alert">{graph.problem}</span> : null}
    </>
  )
}

/**
 * One family as a Unified Living Lineage Atlas graph (Timeline | Hourglass | Dynasty Map) or as
 * a table list of the same people. Clicking an unloaded relative, pivoting in Hourglass, or
 * blooming a Dynasty Island seamlessly hydrates missing records via `fetchTreePeople` into
 * `extraRecords` without losing loaded state or re-rooting the page.
 */
export function FamilyView({
  source,
  root,
  officeId,
  stitchedOfficeIds,
  holderTitlesByPerson,
  officeSkeleton,
  windowPager,
  onRecordsChange,
  list,
  selected,
  onSelect,
  onOpenTree,
  onOpenHouse,
  onOpenSuccession,
  focusHouse,
  listEmptyNote,
}: {
  source: GraphSource
  root?: string
  officeId?: string
  stitchedOfficeIds?: readonly string[]
  holderTitlesByPerson?: ReadonlyMap<string, readonly LineageTitleSpan[]>
  officeSkeleton?: OfficeSkeleton | null
  windowPager?: WindowPagerControl | null
  onRecordsChange?: (ids: ReadonlySet<string>, ready: boolean) => void
  list: boolean
  selected: string | null
  onSelect: (id: string | null) => void
  onOpenTree: (id: string) => void
  onOpenHouse: (houseId: string) => void
  onOpenSuccession?: (officeId: string, personId: string) => void
  focusHouse?: string
  listEmptyNote?: string
}) {
  const { worldId, formatYear } = useLineageWorld()
  const graph = useFamilyGraph(source, root)
  const [extraRecords, setExtraRecords] = useState<ReadonlyMap<string, TreeRecord>>(() => new Map())
  const [loadingRelativeId, setLoadingRelativeId] = useState<string | null>(null)
  const [ensuringExtra, setEnsuringExtra] = useState(false)
  const [relativeProblem, setRelativeProblem] = useState<string | null>(null)
  const [localFit, setLocalFit] = useState<{ seq: number; target: FitTarget; afterGraphRequest: number } | null>(null)
  const [activeLens, setActiveLens] = useState<AtlasLens>('timeline')
  const selectAbortRef = useRef<AbortController | null>(null)
  const ensureControllersRef = useRef<Set<AbortController>>(new Set())
  const extraRecordsRef = useRef(extraRecords)
  extraRecordsRef.current = extraRecords
  const graphRecordsRef = useRef(graph.records)
  graphRecordsRef.current = graph.records
  const graphFitRequestRef = useRef(graph.fit.request)
  graphFitRequestRef.current = graph.fit.request

  useEffect(() => {
    selectAbortRef.current?.abort()
    selectAbortRef.current = null
    for (const controller of ensureControllersRef.current) controller.abort()
    ensureControllersRef.current.clear()
    extraRecordsRef.current = new Map()
    setExtraRecords(new Map())
    setLoadingRelativeId(null)
    setEnsuringExtra(false)
    setRelativeProblem(null)
    setLocalFit(null)
    setActiveLens('timeline')
    return () => {
      selectAbortRef.current?.abort()
      for (const controller of ensureControllersRef.current) controller.abort()
      ensureControllersRef.current.clear()
    }
  }, [source.key])

  const mergedRecords = useMemo<ReadonlyMap<string, TreeRecord>>(() => {
    if (extraRecords.size === 0) return graph.records
    const merged = new Map<string, TreeRecord>(extraRecords)
    for (const [id, record] of graph.records) merged.set(id, record)
    return merged
  }, [graph.records, extraRecords])
  const mergedRecordsRef = useRef(mergedRecords)
  mergedRecordsRef.current = mergedRecords

  useEffect(() => {
    onRecordsChange?.(new Set(mergedRecords.keys()), graph.phase === 'ready')
  }, [mergedRecords, graph.phase, onRecordsChange])

  const requestLocalFit = useCallback((target: FitTarget) => {
    setLocalFit((previous) => ({
      seq: (previous?.seq ?? 0) + 1,
      target,
      afterGraphRequest: graphFitRequestRef.current,
    }))
  }, [])

  const mergeIntoExtra = useCallback((fetched: readonly TreeRecord[]): Map<string, TreeRecord> => {
    const nextExtra = new Map(extraRecordsRef.current)
    for (const person of fetched) {
      if (!nextExtra.has(person.id)) nextExtra.set(person.id, person)
    }
    extraRecordsRef.current = nextExtra
    const nextMerged = new Map<string, TreeRecord>(nextExtra)
    for (const [id, record] of graphRecordsRef.current) nextMerged.set(id, record)
    mergedRecordsRef.current = nextMerged
    setExtraRecords(nextExtra)
    // Report loaded IDs immediately so parent workspaces keep the current graph instead of re-rooting.
    onRecordsChange?.(new Set(nextMerged.keys()), true)
    return nextMerged
  }, [onRecordsChange])

  /**
   * Seamless batch hydration for Dynasty Island Focus-to-Bloom, Hourglass infinite click-to-pivot
   * surfing, and Radial Fan ancestor stepping — merges missing records into `extraRecords` without
   * dropping existing graph state or re-rooting the page.
   */
  const ensurePeople = useCallback(async (ids: readonly string[]): Promise<void> => {
    const missing: string[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (!id || seen.has(id) || mergedRecordsRef.current.has(id)) continue
      seen.add(id)
      missing.push(id)
    }
    if (missing.length === 0) return

    const controller = new AbortController()
    ensureControllersRef.current.add(controller)
    setEnsuringExtra(true)
    try {
      const fetchedAll: TreeRecord[] = []
      for (let at = 0; at < missing.length; at += ENSURE_BATCH_SIZE) {
        if (controller.signal.aborted) return
        const chunk = await fetchTreePeople(missing.slice(at, at + ENSURE_BATCH_SIZE), controller.signal, worldId)
        if (controller.signal.aborted) return
        appendAll(fetchedAll, chunk)
      }
      if (!controller.signal.aborted && fetchedAll.length > 0) {
        mergeIntoExtra(fetchedAll)
      }
    } catch {
      // Quietly tolerate transient hydration failure; the visible graph remains intact.
    } finally {
      ensureControllersRef.current.delete(controller)
      if (ensureControllersRef.current.size === 0) setEnsuringExtra(false)
    }
  }, [mergeIntoExtra, worldId])

  const handleSelectPerson = useCallback((relativeId: string, options?: { viaParentId?: string }) => {
    setRelativeProblem(null)
    const current = mergedRecordsRef.current
    const fitTargetFor = (id: string): FitTarget => {
      // LineageGraph skips single-node fits on `root`; pairing with the previous person frames both cleanly.
      if (root && id === root && selected && selected !== id && current.has(selected)) return [selected, id]
      return [id]
    }
    if (current.has(relativeId)) {
      onSelect(relativeId)
      requestLocalFit(fitTargetFor(relativeId))
      return
    }
    selectAbortRef.current?.abort()
    const controller = new AbortController()
    selectAbortRef.current = controller
    setLoadingRelativeId(relativeId)
    const idsToFetch = [relativeId]
    if (options?.viaParentId && !current.has(options.viaParentId)) {
      idsToFetch.push(options.viaParentId)
    }
    fetchTreePeople(idsToFetch, controller.signal, worldId)
      .then((fetched) => {
        if (controller.signal.aborted) return
        if (!fetched.some((person) => person.id === relativeId)) {
          setRelativeProblem('That relative could not be loaded into the graph.')
          return
        }
        mergeIntoExtra(fetched)
        onSelect(relativeId)
        requestLocalFit(fitTargetFor(relativeId))
      })
      .catch(() => {
        if (!controller.signal.aborted) setRelativeProblem('That relative could not be loaded just now.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingRelativeId(null)
      })
  }, [mergeIntoExtra, onSelect, requestLocalFit, root, selected, worldId])

  const card = (id: string, close: () => void) => {
    const record = mergedRecords.get(id)
    return record ? (
      <GraphPersonCard
        record={record}
        records={mergedRecords}
        root={root}
        officeId={officeId}
        stitchedOfficeIds={stitchedOfficeIds}
        holderTitles={holderTitlesByPerson?.get(id)}
        loadingRelativeId={loadingRelativeId}
        relativeProblem={relativeProblem}
        onClose={close}
        onSelectPerson={handleSelectPerson}
        onOpenTree={onOpenTree}
        onOpenHouse={onOpenHouse}
        onOpenSuccession={onOpenSuccession}
      />
    ) : null
  }

  const hasWindowPaging = Boolean(windowPager && (windowPager.hasEarlier || windowPager.hasLater))
  const effectiveFit = useMemo(() => (
    localFit && localFit.afterGraphRequest === graph.fit.request
      ? { request: graph.fit.request * 10_000 + localFit.seq, target: localFit.target }
      : { request: graph.fit.request * 10_000, target: graph.fit.target }
  ), [graph.fit.request, graph.fit.target, localFit])

  const nearbyCount = useMemo(
    () => (extraRecords.size > 0
      ? unseenRelativeIdsByDirections(mergedRecords, graph.directions, root).length
      : graph.nearbyCount),
    [extraRecords.size, graph.directions, graph.nearbyCount, mergedRecords, root],
  )
  const totalNearbyCount = useMemo(
    () => (extraRecords.size > 0
      ? unseenRelativeIdsByDirections(mergedRecords, ALL_EXPANSION_DIRECTIONS).length
      : graph.totalNearbyCount),
    [extraRecords.size, graph.totalNearbyCount, mergedRecords],
  )
  const capReached = computeCapReached(mergedRecords.size, graph.softCap, nearbyCount)

  const expandBranch = useCallback((focusId: string) => {
    if (graphRecordsRef.current.has(focusId)) {
      graph.expandBranch(focusId)
      return
    }
    const budget = Math.max(0, graph.softCap - mergedRecordsRef.current.size)
    const candidates = branchExpansionCandidates(mergedRecordsRef.current, focusId, budget)
    if (candidates.length === 0) return
    void ensurePeople(candidates).then(() => {
      requestLocalFit([focusId, ...candidates])
    })
  }, [ensurePeople, graph, requestLocalFit])

  const collapseAll = useCallback(() => {
    selectAbortRef.current?.abort()
    for (const controller of ensureControllersRef.current) controller.abort()
    ensureControllersRef.current.clear()
    extraRecordsRef.current = new Map()
    setExtraRecords(new Map())
    setEnsuringExtra(false)
    setRelativeProblem(null)
    graph.collapseAll()
  }, [graph])

  const canvasGraph: FamilyGraph = useMemo(() => ({
    ...graph,
    records: mergedRecords,
    unseenCount: nearbyCount,
    nearbyCount,
    totalNearbyCount,
    capReached,
    expandBranch,
    busy: graph.busy ?? (ensuringExtra ? 'ensure' : null),
    canCollapseAll: graph.canCollapseAll || extraRecords.size > 0,
    collapseAll,
    fit: effectiveFit,
    ...(windowPager ? { pager: null, problem: hasWindowPaging ? null : graph.problem } : {}),
  }), [
    capReached,
    collapseAll,
    effectiveFit,
    ensuringExtra,
    expandBranch,
    extraRecords.size,
    graph,
    hasWindowPaging,
    mergedRecords,
    nearbyCount,
    totalNearbyCount,
    windowPager,
  ])

  if (!list) {
    const hidePagerForDynasty = activeLens === 'dynasty' && Boolean(officeSkeleton && officeSkeleton.islands.length > 0)
    const hidePagerForHourglass = activeLens === 'hourglass'
    const showWindowPager = graph.phase === 'ready' && Boolean(windowPager) && hasWindowPaging && !hidePagerForDynasty && !hidePagerForHourglass
    return (
      <div className="relative flex h-full min-h-96 flex-col">
        <div className="min-h-0 flex-1">
          <LineageGraph
            graph={canvasGraph}
            root={root}
            selected={selected}
            onSelect={onSelect}
            renderCard={card}
            onOpenHouse={onOpenHouse}
            focusHouse={focusHouse}
            officeSkeleton={officeSkeleton}
            onEnsurePeople={ensurePeople}
            onLensChange={setActiveLens}
            hasBottomPager={showWindowPager}
          />
        </div>
        {showWindowPager && windowPager ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-2">
            <div className="pointer-events-auto flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-2 rounded-full bg-study-elevated/95 px-3 py-1.5 text-style-meta text-study-text shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm">
              <WindowPagerControls graph={graph} pager={windowPager} />
            </div>
          </div>
        ) : null}
      </div>
    )
  }
  const shownCard = selected ? card(selected, () => onSelect(null)) : null
  return (
    <div className="grid h-full content-start gap-3 overflow-auto px-4 py-4 sm:px-5">
      {shownCard ? <div className="max-w-md rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/12">{shownCard}</div> : null}
      <RecordList graph={canvasGraph} rawGraph={graph} windowPager={windowPager} selected={selected} onSelect={onSelect} formatYear={formatYear} emptyNote={listEmptyNote} />
    </div>
  )
}

// The people of the graph as a table, for a keyboard, a screen reader or a small screen: each with
// the relatives that are loaded by name, how many are not, and a way to load them.
function RecordList({
  graph,
  rawGraph,
  windowPager,
  selected,
  onSelect,
  formatYear,
  emptyNote,
}: {
  graph: FamilyGraph
  rawGraph: FamilyGraph
  windowPager?: WindowPagerControl | null
  selected: string | null
  onSelect: (id: string) => void
  formatYear: (year: number) => string
  emptyNote?: string
}) {
  const { records } = graph
  if (graph.phase === 'loading') return <p role="status" className="text-style-body text-study-muted">Tracing the family…</p>
  if (graph.phase === 'failed') {
    return (
      <div role="alert" className="grid justify-items-start gap-2">
        <p className="text-style-body text-study-muted">This family could not be loaded just now.</p>
        <Button tone="ghost" size="compact" onClick={graph.retry}>Try again</Button>
      </div>
    )
  }
  const hasWindowPaging = Boolean(windowPager && (windowPager.hasEarlier || windowPager.hasLater))
  const notes = graph.progress || graph.restFailed || graph.problem || (graph.pager && graph.pager.loaded < graph.pager.total) || hasWindowPaging
    ? (
      <div className="flex flex-wrap items-center gap-2 text-style-meta text-study-text">
        <FamilyLoadingNotes graph={graph} />
        {windowPager && hasWindowPaging ? <WindowPagerControls graph={rawGraph} pager={windowPager} /> : null}
      </div>
    )
    : null
  if (records.size === 0) {
    return (
      <>
        <p role="status" className="text-style-body text-study-muted">{emptyNote ?? 'No one is recorded here.'}</p>
        {notes}
      </>
    )
  }
  const busy = graph.busy !== null
  return (
    <>
      <table className="w-full max-w-4xl text-left text-style-body">
        <caption className="sr-only">People in this family</caption>
        <thead>
          <tr className="text-style-meta text-study-muted">
            <th scope="col" className="py-1 pr-3 font-normal">Name</th>
            <th scope="col" className="py-1 pr-3 font-normal">Life</th>
            <th scope="col" className="py-1 pr-3 font-normal">House</th>
            <th scope="col" className="py-1 font-normal">Family</th>
          </tr>
        </thead>
        <tbody>
          {[...records.values()].map((record) => (
            <tr key={record.id} className="border-t panel-divider align-top">
              <td className="py-1.5 pr-3">
                <button type="button" aria-current={selected === record.id ? 'true' : undefined} onClick={() => onSelect(record.id)} className={LIST_NAME_CLASS}>{record.label}</button>
                {record.sex ? <SexBadge sex={record.sex} className="ml-1 text-style-meta" /> : null}
                {record.ruled ? <span className="sr-only">, held office</span> : null}
              </td>
              <td className="py-1.5 pr-3 tabular-nums text-study-muted">{record.dateIssue ? 'Dates disagree in the source' : recordLife(record, formatYear) ?? 'Dates not recorded'}</td>
              <td className="py-1.5 pr-3 text-study-muted">{record.houses.map((house) => house.label).join(', ')}</td>
              <td className="py-1.5">
                <div className="grid gap-0.5">
                  <Kin record={record} records={records} canExpand={graph.canExpand} busy={busy} onSelect={onSelect} onExpand={graph.expand} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {notes}
    </>
  )
}

function Kin({ record, records, canExpand, busy, onSelect, onExpand }: { record: TreeRecord; records: ReadonlyMap<string, TreeRecord>; canExpand: boolean; busy: boolean; onSelect: (id: string) => void; onExpand: (id: string, relation: Relation) => void }) {
  const rows = RELATIONS.map((relation) => ({ relation, ...namedRelatives(record, relation, records) })).filter(({ named, unnamed }) => named.length + unnamed > 0)
  if (rows.length === 0) return <span className="text-study-muted">None recorded</span>
  return <>{rows.map(({ relation, named, unnamed }) => (
    <span key={relation} className="flex flex-wrap items-center gap-x-1">
      <span className="text-study-muted">{RELATION_HEADINGS[relation]}:</span>
      {named.map((relative, index) => (
        <Fragment key={relative.id}>
          <button type="button" onClick={() => onSelect(relative.id)} className={LIST_NAME_CLASS}>{relative.label}</button>
          {relative.adopted ? (
            <span className="inline-flex items-center rounded-full border border-study-ink/14 bg-study-surface/80 px-1.5 py-0 text-[10px] font-medium leading-4 text-study-muted">
              adopted
            </span>
          ) : null}
          {relative.debated ? <span className="text-study-muted">(debated)</span> : null}
          {index < named.length - 1 || unnamed > 0 ? <span aria-hidden="true" className="-ml-1 text-study-muted">,</span> : null}
        </Fragment>
      ))}
      {unnamed > 0 ? <span className="text-study-muted">{unnamed.toLocaleString('en-US')} not shown</span> : null}
      {unnamed > 0 && canExpand ? (
        <Button tone="ghost" size="compact" disabled={busy} aria-label={`Show ${unnamed} more ${RELATION_WORDS[relation][unnamed === 1 ? 0 : 1]} of ${record.label}`} onClick={() => onExpand(record.id, relation)}>
          Show
        </Button>
      ) : null}
    </span>
  ))}</>
}
