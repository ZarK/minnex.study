// React hook pairing instant frame-0 synchronous placeGraph() with off-thread ELK Sugiyama layout
// in a Web Worker (with stale-request cancellation and graceful in-thread / sync fallback).

import { useEffect, useMemo, useRef, useState } from 'react'

import { layoutGraphWithElk, type LayoutPreset } from '../../domain/lineage-elk'
import { placeGraph, type PlacedGraph, type TreeRecord } from '../../domain/lineage-graph'
import type { ElkWorkerRequest, ElkWorkerResponse } from './lineage-elk.worker'

export interface UseElkLayoutOptions {
  preset?: LayoutPreset
  expandedRails?: ReadonlySet<string>
  enabled?: boolean
}

export interface UseElkLayoutResult {
  placed: PlacedGraph
  computing: boolean
  isElk: boolean
}

interface ElkResultSnapshot {
  records: ReadonlyMap<string, TreeRecord>
  expandedKey: string
  preset: LayoutPreset
  placed: PlacedGraph
}

function serializeExpandedRails(expandedRails?: ReadonlySet<string>): string {
  if (!expandedRails || expandedRails.size === 0) return ''
  return [...expandedRails].sort().join('\u0000')
}

function spawnElkWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  try {
    return new Worker(new URL('./lineage-elk.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }
}

export function useElkLayout(
  records: ReadonlyMap<string, TreeRecord>,
  options: UseElkLayoutOptions = {},
): UseElkLayoutResult {
  const preset: LayoutPreset = options.preset ?? 'chronological'
  const enabled = options.enabled ?? true
  const expandedKey = serializeExpandedRails(options.expandedRails)

  // Stabilize expandedRails identity by its sorted contents so fresh Set instances do not re-trigger layout.
  const stableExpanded = useMemo<ReadonlySet<string> | undefined>(
    () => (expandedKey ? new Set(expandedKey.split('\u0000')) : undefined),
    [expandedKey],
  )

  // Frame-0 synchronous layout guarantees zero blank flash on initial mount or record changes.
  const syncPlaced = useMemo(
    () => placeGraph(records, stableExpanded ? { expandedRails: stableExpanded } : undefined),
    [records, stableExpanded],
  )

  const [elkSnapshot, setElkSnapshot] = useState<ElkResultSnapshot | null>(null)
  const [computing, setComputing] = useState(false)

  const workerRef = useRef<Worker | null>(null)
  const workerFailedRef = useRef(false)
  const requestIdRef = useRef(0)

  // Terminate worker cleanly on unmount.
  useEffect(() => () => {
    workerRef.current?.terminate()
    workerRef.current = null
  }, [])

  useEffect(() => {
    const reqId = requestIdRef.current + 1
    requestIdRef.current = reqId

    if (!enabled || records.size === 0) {
      setComputing(false)
      return
    }

    let cancelled = false
    setComputing(true)

    const runInThread = () => {
      void layoutGraphWithElk(records, { preset, expandedRails: stableExpanded })
        .then((placed) => {
          if (cancelled || requestIdRef.current !== reqId) return
          setElkSnapshot({ records, expandedKey, preset, placed })
          setComputing(false)
        })
        .catch(() => {
          if (cancelled || requestIdRef.current !== reqId) return
          setComputing(false)
        })
    }

    if (!workerFailedRef.current && !workerRef.current) {
      const spawned = spawnElkWorker()
      if (spawned) workerRef.current = spawned
      else workerFailedRef.current = true
    }

    const worker = workerRef.current
    if (!worker || workerFailedRef.current) {
      runInThread()
      return () => {
        cancelled = true
      }
    }

    const handleMessage = (event: MessageEvent<ElkWorkerResponse>) => {
      const response = event.data
      if (!response || response.requestId !== reqId || cancelled || requestIdRef.current !== reqId) return
      if (response.placed) {
        setElkSnapshot({ records, expandedKey, preset, placed: response.placed })
        setComputing(false)
      } else {
        // Worker returned a layout error; fall back gracefully without crashing the canvas.
        setComputing(false)
      }
    }

    const handleError = () => {
      workerFailedRef.current = true
      worker.terminate()
      if (workerRef.current === worker) workerRef.current = null
      if (!cancelled && requestIdRef.current === reqId) runInThread()
    }

    worker.addEventListener('message', handleMessage)
    worker.addEventListener('error', handleError)

    const payload: ElkWorkerRequest = {
      requestId: reqId,
      records: [...records.values()],
      preset,
      expandedRails: stableExpanded ? [...stableExpanded] : [],
    }
    try {
      worker.postMessage(payload)
    } catch {
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleError)
      handleError()
    }

    return () => {
      cancelled = true
      worker.removeEventListener('message', handleMessage)
      worker.removeEventListener('error', handleError)
    }
  }, [records, preset, expandedKey, stableExpanded, enabled])

  if (!enabled || records.size === 0) {
    return { placed: syncPlaced, computing: false, isElk: false }
  }

  const exactMatch =
    elkSnapshot !== null &&
    elkSnapshot.records === records &&
    elkSnapshot.expandedKey === expandedKey &&
    elkSnapshot.preset === preset

  if (exactMatch) {
    return { placed: elkSnapshot.placed, computing, isElk: true }
  }

  // When only switching presets on the exact same loaded graph, keep the previous ELK placement
  // on screen while computing to avoid flashing back to the non-ELK layout.
  const sameDataDifferentPreset =
    elkSnapshot !== null &&
    elkSnapshot.records === records &&
    elkSnapshot.expandedKey === expandedKey

  if (sameDataDifferentPreset) {
    return { placed: elkSnapshot.placed, computing: true, isElk: true }
  }

  return { placed: syncPlaced, computing, isElk: false }
}
