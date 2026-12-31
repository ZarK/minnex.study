import '@xyflow/react/dist/style.css'

import {
  Background,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useNodesInitialized,
  useReactFlow,
  useStore,
  type NodeChange,
  type NodeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react'
import { SparklesIcon, ViewfinderCircleIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { TreeRecord } from '../../domain/lineage-graph'
import {
  ISLAND_WIDTH,
  buildDynastyArchipelago,
  type PlacedIsland,
} from '../../domain/lineage-islands'
import {
  createIslandSpringSimulation,
  type IslandSpringSimulation,
} from '../../domain/lineage-spring'
import type { OfficeSkeleton } from '../../resources/lineage-api'
import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import {
  DYNASTY_ISLAND_DRAG_HANDLE,
  DynastyBridgeEdge,
  DynastyIslandNode,
  type DynastyBridgeFlowEdge,
  type DynastyIslandFlowNode,
} from './DynastyIslandNode'
import { houseColour } from './HouseMark'

const NODE_TYPES = { 'dynasty-island': DynastyIslandNode }
const EDGE_TYPES = { 'dynasty-bridge': DynastyBridgeEdge }

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface IslandSpringSnapshot {
  positions: ReadonlyMap<string, { x: number; y: number }>
  placedCount: number
  isAnimating: boolean
}

function islandsSignature(islands: readonly PlacedIsland[]): string {
  return islands
    .map((island) => `${island.id}@${island.x},${island.y},${island.width},${island.height}`)
    .join('|')
}

function useIslandSpring(islands: readonly PlacedIsland[]) {
  const simRef = useRef<IslandSpringSimulation | null>(null)
  if (!simRef.current) {
    simRef.current = createIslandSpringSimulation({
      islands: islands.map((island) => ({
        id: island.id,
        x: island.x,
        y: island.y,
        width: island.width,
        height: island.height,
      })),
      padding: 28,
    })
  }

  const [snapshot, setSnapshot] = useState<IslandSpringSnapshot>(() => ({
    positions: simRef.current!.getPositions(),
    placedCount: simRef.current!.placedIds.size,
    isAnimating: !simRef.current!.settled,
  }))

  const rafRef = useRef<number>(0)
  const mountedRef = useRef(true)
  const lastSigRef = useRef<string>(islandsSignature(islands))

  const stopLoop = useCallback(() => {
    if (rafRef.current !== 0 && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current)
    }
    rafRef.current = 0
  }, [])

  const flush = useCallback(() => {
    if (!mountedRef.current || !simRef.current) return
    const sim = simRef.current
    setSnapshot({
      positions: sim.getPositions(),
      placedCount: sim.placedIds.size,
      isAnimating: !sim.settled,
    })
  }, [])

  const ensureRunning = useCallback(() => {
    const sim = simRef.current
    if (!sim) return
    if (prefersReducedMotion()) {
      stopLoop()
      sim.settleAtOnce()
      flush()
      return
    }
    if (sim.settled) {
      stopLoop()
      flush()
      return
    }
    if (rafRef.current !== 0) return
    if (typeof requestAnimationFrame !== 'function') {
      sim.settleAtOnce()
      flush()
      return
    }
    const step = () => {
      rafRef.current = 0
      if (!mountedRef.current || !simRef.current) return
      simRef.current.tick()
      flush()
      if (!simRef.current.settled) {
        rafRef.current = requestAnimationFrame(step)
      }
    }
    rafRef.current = requestAnimationFrame(step)
  }, [flush, stopLoop])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopLoop()
    }
  }, [stopLoop])

  const sig = islandsSignature(islands)
  useEffect(() => {
    if (sig === lastSigRef.current) return
    lastSigRef.current = sig
    const sim = simRef.current!
    sim.setTargets(
      islands.map((island) => ({
        id: island.id,
        x: island.x,
        y: island.y,
        width: island.width,
        height: island.height,
      })),
    )
    if (prefersReducedMotion()) {
      stopLoop()
      sim.settleAtOnce()
      flush()
    } else {
      flush()
      if (!sim.settled) ensureRunning()
      else stopLoop()
    }
  }, [sig, islands, ensureRunning, flush, stopLoop])

  const grab = useCallback((id: string, x: number, y: number) => {
    const sim = simRef.current
    if (!sim) return
    sim.grab(id, x, y)
    if (prefersReducedMotion()) {
      for (let i = 0; i < 6; i += 1) sim.tick()
      flush()
    } else {
      flush()
      ensureRunning()
    }
  }, [ensureRunning, flush])

  const move = useCallback((id: string, x: number, y: number) => {
    const sim = simRef.current
    if (!sim) return
    sim.move(id, x, y)
    if (prefersReducedMotion()) {
      for (let i = 0; i < 6; i += 1) sim.tick()
      flush()
    } else {
      flush()
      ensureRunning()
    }
  }, [ensureRunning, flush])

  const release = useCallback((id: string, x: number, y: number) => {
    const sim = simRef.current
    if (!sim) return
    sim.move(id, x, y)
    sim.release(id, { keepPlaced: true })
    ensureRunning()
  }, [ensureRunning])

  const tidy = useCallback(() => {
    const sim = simRef.current
    if (!sim) return
    sim.tidy()
    flush()
    ensureRunning()
  }, [ensureRunning, flush])

  return {
    positions: snapshot.positions,
    placedCount: snapshot.placedCount,
    isAnimating: snapshot.isAnimating,
    grab,
    move,
    release,
    tidy,
  }
}

export interface DynastyMapCanvasProperties {
  officeSkeleton?: OfficeSkeleton | null
  records: ReadonlyMap<string, TreeRecord>
  markOf: ReadonlyMap<string, number>
  selected: string | null
  onClearSelection: () => void
  onFocusIsland: (island: PlacedIsland) => void
  onSelectPerson: (personId: string, island: PlacedIsland) => void
  renderTopLeftToolbar: ReactNode
  renderRightCard: ReactNode
  hasBottomPager?: boolean
}

function DynastyZoomReadout() {
  const percent = useStore((state) => Math.round(state.transform[2] * 100))
  return (
    <span
      aria-label={`Canvas zoom ${percent}%`}
      className="hidden rounded-lg bg-study-elevated/92 px-2 py-1 text-[11px] font-medium tabular-nums text-study-muted shadow-sm inset-ring inset-ring-study-ink/12 backdrop-blur-sm md:inline-flex"
    >
      {percent}%
    </span>
  )
}

/**
 * Dynasty Map archipelago view powered by `buildDynastyArchipelago` and `createIslandSpringSimulation`.
 * Works from either an all-holders `OfficeSkeleton` or any loaded `TreeRecord` map (Family & House views).
 */
export function DynastyMapCanvas(properties: DynastyMapCanvasProperties) {
  return (
    <ReactFlowProvider>
      <DynastyMapInner {...properties} />
    </ReactFlowProvider>
  )
}

function DynastyMapInner({
  officeSkeleton,
  records,
  markOf,
  selected,
  onClearSelection,
  onFocusIsland,
  onSelectPerson,
  renderTopLeftToolbar,
  renderRightCard,
  hasBottomPager = false,
}: DynastyMapCanvasProperties) {
  const flow = useReactFlow()
  const nodesInitialized = useNodesInitialized()

  const archipelago = useMemo(
    () => buildDynastyArchipelago({ skeleton: officeSkeleton, records, markOf }),
    [officeSkeleton, records, markOf],
  )

  const islandSpring = useIslandSpring(archipelago.islands)
  const lastArchKeyRef = useRef<string>('')

  const [nodes, setNodes] = useState<DynastyIslandFlowNode[]>(() => (
    archipelago.islands.map((island) => ({
      id: island.id,
      type: 'dynasty-island',
      dragHandle: DYNASTY_ISLAND_DRAG_HANDLE,
      position: islandSpring.positions.get(island.id) ?? { x: island.x, y: island.y },
      initialWidth: island.width || ISLAND_WIDTH,
      initialHeight: island.height,
      selectable: false,
      style: { pointerEvents: 'all' },
      data: {
        island,
        highlighted: Boolean(selected && island.memberIds.includes(selected)),
        onFocusIsland,
        onSelectPerson,
      },
    }))
  ))

  useEffect(() => {
    setNodes((current) => {
      const known = new Map(current.map((node) => [node.id, node]))
      return archipelago.islands.map((island) => {
        const existing = known.get(island.id)
        return {
          ...(existing ?? {}),
          id: island.id,
          type: 'dynasty-island',
          dragHandle: DYNASTY_ISLAND_DRAG_HANDLE,
          position: islandSpring.positions.get(island.id) ?? { x: island.x, y: island.y },
          initialWidth: island.width || ISLAND_WIDTH,
          initialHeight: island.height,
          selectable: false,
          style: { pointerEvents: 'all' },
          data: {
            island,
            highlighted: Boolean(selected && island.memberIds.includes(selected)),
            onFocusIsland,
            onSelectPerson,
          },
        }
      })
    })
  }, [archipelago.islands, islandSpring.positions, selected, onFocusIsland, onSelectPerson])

  const onNodesChange = useCallback((changes: NodeChange<DynastyIslandFlowNode>[]) => {
    const nonPosOrSelect = changes.filter((change) => change.type !== 'position' && change.type !== 'select')
    if (nonPosOrSelect.length > 0) {
      setNodes((current) => applyNodeChanges(nonPosOrSelect, current))
    }
  }, [])

  const hasRightCard = renderRightCard !== null && renderRightCard !== undefined
  const hasRightCardRef = useRef(hasRightCard)
  hasRightCardRef.current = hasRightCard

  const fitAll = useCallback((duration?: number) => {
    if (archipelago.islands.length === 0) return
    const ms = duration ?? (prefersReducedMotion() ? 0 : 320)
    const rightPad = hasRightCardRef.current && (typeof window === 'undefined' || window.innerWidth >= 768)
      ? '412px'
      : '48px'
    void flow.fitView({
      padding: { top: '84px', right: rightPad, bottom: '64px', left: '48px' },
      minZoom: 0.22,
      maxZoom: 0.94,
      duration: ms,
    })
  }, [archipelago.islands.length, flow])

  const allIslandsMeasured = useMemo(() => {
    if (archipelago.islands.length === 0) return false
    const byId = new Map(nodes.map((node) => [node.id, node]))
    return archipelago.islands.every((island) => {
      const stateNode = byId.get(island.id)
      return Boolean(stateNode?.measured?.width && stateNode?.measured?.height)
    })
  }, [archipelago.islands, nodes])

  const archKey = `${officeSkeleton?.office.id ?? 'records'}|${archipelago.islands.length}`
  useEffect(() => {
    if (!nodesInitialized || !flow.viewportInitialized || !allIslandsMeasured) return
    if (archipelago.islands.length === 0 || lastArchKeyRef.current === archKey) return
    const first = lastArchKeyRef.current === ''
    const frame = window.requestAnimationFrame(() => {
      lastArchKeyRef.current = archKey
      fitAll(first ? 0 : 300)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [allIslandsMeasured, archKey, archipelago.islands.length, fitAll, flow.viewportInitialized, nodesInitialized])

  // Keyboard shortcut Cmd+Shift+L / Ctrl+Shift+L springs islands cleanly back to the S-curve.
  useEffect(() => {
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        islandSpring.tidy()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [islandSpring])

  const islandById = useMemo(
    () => new Map(archipelago.islands.map((island) => [island.id, island])),
    [archipelago.islands],
  )

  const edges = useMemo<DynastyBridgeFlowEdge[]>(() => (
    archipelago.bridges.map((bridge) => {
      const sourceIsland = islandById.get(bridge.fromIslandId)
      return {
        id: bridge.id,
        type: 'dynasty-bridge',
        source: bridge.fromIslandId,
        target: bridge.toIslandId,
        sourceHandle: bridge.sourceHandle,
        targetHandle: bridge.targetHandle,
        selectable: false,
        focusable: false,
        data: {
          bridge,
          ...(sourceIsland ? { color: houseColour(sourceIsland.mark) } : {}),
        },
      }
    })
  ), [archipelago.bridges, islandById])

  const handleNodeDragStart: OnNodeDrag<DynastyIslandFlowNode> = useCallback((_event, node) => {
    islandSpring.grab(node.id, node.position.x, node.position.y)
  }, [islandSpring])

  const handleNodeDrag: OnNodeDrag<DynastyIslandFlowNode> = useCallback((_event, node) => {
    islandSpring.move(node.id, node.position.x, node.position.y)
  }, [islandSpring])

  const handleNodeDragStop: OnNodeDrag<DynastyIslandFlowNode> = useCallback((_event, node) => {
    islandSpring.release(node.id, node.position.x, node.position.y)
  }, [islandSpring])

  const handleNodeClick: NodeMouseHandler<DynastyIslandFlowNode> = useCallback(() => {
    // Island card body and ruler chips handle click directly.
  }, [])

  const dynastyWord = archipelago.islands.length === 1 ? 'dynasty' : 'dynasties'
  const houseWord = archipelago.islands.length === 1 ? 'house' : 'houses'
  const summaryLabel = archipelago.totalMonarchs > 0
    ? `${archipelago.totalMonarchs.toLocaleString('en-US')} ${archipelago.totalMonarchs === 1 ? 'ruler' : 'rulers'} in ${archipelago.islands.length.toLocaleString('en-US')} ${dynastyWord}`
    : `${archipelago.totalMembers.toLocaleString('en-US')} ${archipelago.totalMembers === 1 ? 'person' : 'people'} in ${archipelago.islands.length.toLocaleString('en-US')} ${houseWord}`

  return (
    <div
      className="dynasty-map-canvas relative h-full min-h-96 w-full"
      data-view="dynasty-map"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={handleNodeClick}
        onPaneClick={onClearSelection}
        minZoom={0.18}
        maxZoom={1.6}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        aria-label={`Dynasty Map showing ${summaryLabel}. Drag a dynasty header to rearrange islands, or click an island to bloom into Timeline cards.`}
      >
        <Background gap={24} />
        <Controls showInteractive={false} position="bottom-left" />

        <Panel
          position="top-left"
          className={mergeClassNames(
            '!m-2 grid max-w-[calc(100%-1rem)] gap-1.5',
            hasRightCard && 'sm:max-w-[calc(100%-25.5rem)]',
          )}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {renderTopLeftToolbar}
            <div
              role="toolbar"
              aria-label="Dynasty map controls"
              className="flex flex-wrap items-center gap-1 rounded-xl bg-study-elevated/95 p-1 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm"
            >
              <span className="px-2 tabular-nums text-study-muted">{summaryLabel}</span>
              <span aria-hidden="true" className="h-3.5 w-px bg-study-ink/12" />
              <Button
                tone={islandSpring.placedCount > 0 ? 'secondary' : 'ghost'}
                size="compact"
                title="Spring all dynasties back into chronological S-curve order (⌘⇧L)"
                onClick={() => {
                  islandSpring.tidy()
                  window.setTimeout(() => fitAll(), 80)
                }}
                className={mergeClassNames(
                  islandSpring.placedCount > 0 && 'bg-study-accent-soft text-study-accent-text inset-ring-study-accent/30',
                )}
              >
                <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                <span>
                  {islandSpring.placedCount > 0
                    ? `Tidy (${islandSpring.placedCount} moved)`
                    : 'Tidy'}
                </span>
              </Button>
              <Button tone="ghost" size="compact" onClick={() => fitAll()}>
                <ViewfinderCircleIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                Fit all
              </Button>
            </div>
          </div>
        </Panel>

        {hasRightCard ? (
          <Panel
            position="top-right"
            className="!m-2 max-h-[calc(100%-1rem)] w-[min(24rem,calc(100%-1rem))] overflow-y-auto rounded-xl bg-study-elevated shadow-lg inset-ring inset-ring-study-ink/12"
          >
            {renderRightCard}
          </Panel>
        ) : null}

        <Panel position="bottom-left" className="!mb-3.5 !ml-14">
          <DynastyZoomReadout />
        </Panel>

        <Panel
          position={hasBottomPager ? 'bottom-right' : 'bottom-center'}
          className={mergeClassNames(
            '!mb-3 rounded-full bg-study-elevated/92 px-3 py-1 text-[11px] text-study-muted shadow-xs inset-ring inset-ring-study-ink/12 backdrop-blur-sm',
            hasBottomPager ? '!mr-2 hidden lg:block' : 'hidden sm:block',
          )}
        >
          Drag dynasty headers to rearrange · Click an island to zoom into Timeline
        </Panel>
      </ReactFlow>
    </div>
  )
}
