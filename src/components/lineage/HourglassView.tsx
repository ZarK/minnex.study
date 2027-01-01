import '@xyflow/react/dist/style.css'

import {
  Background,
  BaseEdge,
  Controls,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useNodesInitialized,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUturnLeftIcon,
  ChartPieIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  MinusIcon,
  PlusIcon,
  ViewfinderCircleIcon,
} from '@heroicons/react/16/solid'
import { useReducedMotion } from 'motion/react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import { sexLabel } from '../../domain/lineage'
import { reignText, type TreeRecord } from '../../domain/lineage-graph'
import {
  buildHourglassLayout,
  HOURGLASS_CARD_HEIGHT,
  HOURGLASS_CARD_WIDTH,
  HOURGLASS_DEFAULT_DOWN,
  HOURGLASS_DEFAULT_UP,
  HOURGLASS_MAX_GENERATIONS,
  HOURGLASS_MIN_GENERATIONS,
  HOURGLASS_UNION_SIZE,
  missingHourglassIds,
  type HourglassEdge,
  type HourglassNode,
  type HourglassRegionBand,
  type HourglassUnion,
  type PedigreeLoopBadge,
} from '../../domain/lineage-hourglass'
import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import { HouseMark, houseColour, houseEdgeColour, houseTint } from './HouseMark'
import { RadialFanChart } from './RadialFanChart'
import { SexBadge } from './SexBadge'
import { useLineageWorld } from './calendar-context'
import { recordLife } from './record-life'

const DIMMED = 0.62
const HANDLE_CLASS = '!pointer-events-none !size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent'

export interface HourglassViewProperties {
  records: ReadonlyMap<string, TreeRecord>
  focalId: string
  selected: string | null
  onSelect: (id: string | null) => void
  onPivot: (personId: string) => void
  onEnsurePeople?: (ids: readonly string[]) => Promise<void> | void
  markOf: ReadonlyMap<string, number>
  litHouse: string | null
  busy?: boolean
  renderTopLeftToolbar?: ReactNode
  renderTopLeftBanner?: ReactNode
  renderRightCard?: ReactNode
  hasBottomPager?: boolean
}

interface BandNodeData extends Record<string, unknown> {
  band: HourglassRegionBand
}

interface HourglassPersonData extends Record<string, unknown> {
  node: HourglassNode
  mark: number | null
  dim: boolean
  isSelected: boolean
  isHighlighted: boolean
  canStepUp: boolean
  canStepDown: boolean
  onSelect: (id: string) => void
  onPivot: (id: string) => void
  onStepUp: () => void
  onStepDown: () => void
  onJumpLoop: (loop: PedigreeLoopBadge) => void
}

interface HourglassUnionData extends Record<string, unknown> {
  union: HourglassUnion
  accent: string
  dim: boolean
}

interface RailChipData extends Record<string, unknown> {
  kind: 'partners' | 'siblings'
  label: string
  expanded: boolean
  ariaLabel: string
  onToggle: () => void
}

type BandFlowNode = Node<BandNodeData, 'band'>
type PersonFlowNode = Node<HourglassPersonData, 'person'>
type UnionFlowNode = Node<HourglassUnionData, 'union'>
type ChipFlowNode = Node<RailChipData, 'railChip'>
type HourglassFlowNode = BandFlowNode | PersonFlowNode | UnionFlowNode | ChipFlowNode

function HourglassBandNode({ data }: NodeProps<BandFlowNode>) {
  const { band } = data
  const isFocal = band.kind === 'focal'
  return (
    <div
      style={{ width: band.width, height: band.height }}
      aria-hidden="true"
      className={mergeClassNames(
        'pointer-events-none relative rounded-2xl border select-none',
        isFocal
          ? 'border-study-accent/25 bg-study-accent-soft/22'
          : 'border-dashed border-study-ink/14 bg-study-elevated/35',
      )}
    >
      <span
        className={mergeClassNames(
          'absolute top-2.5 left-4 text-[10px] font-semibold tracking-wider uppercase',
          isFocal ? 'text-study-accent-text' : 'text-study-muted',
        )}
      >
        {band.label}
      </span>
    </div>
  )
}

function HourglassPersonNode({ data }: NodeProps<PersonFlowNode>) {
  const {
    node,
    mark,
    dim,
    isSelected,
    isHighlighted,
    canStepUp,
    canStepDown,
    onSelect,
    onPivot,
    onStepUp,
    onStepDown,
    onJumpLoop,
  } = data
  const { formatYear } = useLineageWorld()
  const { record } = node
  const isFocal = node.role === 'focal'
  const life = recordLife(record, formatYear)
  const reign = reignText(record.reign, formatYear)
  const accentColour = mark !== null ? houseColour(mark) : null
  const isHolder = record.ruled && !record.bridging

  const clickTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current)
  }, [])

  const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && event.shiftKey && !isFocal) {
      event.preventDefault()
      event.stopPropagation()
      onPivot(node.personId)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      onSelect(node.personId)
    }
  }

  return (
    <div
      style={{
        width: node.width,
        minHeight: node.height,
        opacity: dim ? DIMMED : 1,
      }}
      className="group pointer-events-auto relative transition-opacity"
    >
      <div
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={[
          record.label,
          sexLabel(record.sex) ?? '',
          isFocal ? 'Focal person' : node.relationLabel,
          reign ? `reigned ${reign}` : '',
          life ?? '',
          record.houses.map((house) => house.label).join(', '),
          !isFocal ? 'Double-click or press Shift+Enter to center hourglass here' : '',
        ].filter(Boolean).join('. ')}
        style={{
          width: node.width,
          height: node.height,
          backgroundColor: mark !== null ? houseTint(mark) : undefined,
        }}
        onClick={(event) => {
          event.stopPropagation()
          if (isFocal) {
            onSelect(node.personId)
            return
          }
          // Brief delay lets a double-click pivot cleanly even for right-third cards before
          // mounting the top-right detail panel directly under the cursor.
          if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current)
          clickTimerRef.current = window.setTimeout(() => {
            clickTimerRef.current = null
            onSelect(node.personId)
          }, 180)
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          if (clickTimerRef.current !== null) {
            window.clearTimeout(clickTimerRef.current)
            clickTimerRef.current = null
          }
          if (!isFocal) onPivot(node.personId)
        }}
        onKeyDown={handleCardKeyDown}
        className={mergeClassNames(
          'group relative grid cursor-pointer nopan content-center gap-0.5 rounded-xl bg-study-surface py-1.5 pr-2.5 text-left shadow-xs inset-ring transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent',
          accentColour ? 'pl-3.5' : 'pl-2.5',
          isHighlighted
            ? 'ring-2 ring-study-violet ring-offset-2 ring-offset-study-base inset-ring-2 inset-ring-study-violet'
            : isFocal
              ? 'inset-ring-2 inset-ring-study-accent shadow-sm'
              : isSelected
                ? 'inset-ring-2 inset-ring-study-accent'
                : isHolder
                  ? 'inset-ring-study-ink/28'
                  : 'inset-ring-study-ink/14',
        )}
      >
        {accentColour ? (
          <span
            aria-hidden="true"
            style={{ backgroundColor: accentColour }}
            className="pointer-events-none absolute inset-y-0 left-0 w-[3.5px] rounded-l-xl"
          />
        ) : null}

        <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="r" type="source" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="ls" type="source" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="rt" type="target" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />

        <span className="flex min-w-0 items-start gap-1.5 overflow-hidden">
          {mark !== null ? <HouseMark index={mark} className="mt-0.5 size-3 shrink-0" /> : null}
          <span
            className={mergeClassNames(
              'min-w-0 flex-1 overflow-hidden line-clamp-2 break-words text-pretty text-[13px] leading-[1.2] text-study-ink',
              isFocal || isHolder ? 'font-semibold' : 'font-medium',
            )}
          >
            {record.label}
            {record.sex ? <SexBadge sex={record.sex} decorative className="ml-1 text-[11px]" /> : null}
          </span>
          {isFocal ? (
            <span className="shrink-0 rounded-full bg-study-accent-soft px-1.5 py-0.5 text-[10px] font-semibold leading-none text-study-accent-text inset-ring inset-ring-study-accent/30">
              Focus
            </span>
          ) : (
            <button
              type="button"
              aria-label={`Center hourglass on ${record.label}`}
              title={`Center hourglass on ${record.label}`}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                onPivot(node.personId)
              }}
              onKeyDown={(event) => event.stopPropagation()}
              className={mergeClassNames(
                'nodrag nopan nokey -mr-0.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-study-muted transition-opacity hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-study-accent pointer-coarse:opacity-100',
                isSelected ? 'opacity-100' : 'opacity-55 group-hover:opacity-100 group-focus-within:opacity-100',
              )}
            >
              <ViewfinderCircleIcon aria-hidden="true" className="size-3.5 fill-current" />
            </button>
          )}
        </span>

        <span className="truncate text-[11px] leading-tight tabular-nums text-study-muted">
          {reign ? (
            <>
              <span className="font-medium text-study-text">r. {reign}</span>
              {life ? ` · ${life}` : ''}
            </>
          ) : (
            life ?? (record.dateIssue ? 'Dates disagree in source' : 'Dates not recorded')
          )}
        </span>

        {/* Top ^ N ancestor continuation pill */}
        {node.hiddenParents > 0 ? (
          <button
            type="button"
            aria-label={canStepUp
              ? `Show ${node.hiddenParents} more ancestors above ${record.label}`
              : `Center on ${record.label} to explore ${node.hiddenParents} parents`}
            title={canStepUp ? 'Show 1 more ancestor generation' : `Center on ${record.label} to view parents`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              if (canStepUp) onStepUp()
              else onPivot(node.personId)
            }}
            onKeyDown={(event) => event.stopPropagation()}
            className="nodrag nopan nokey absolute -top-3 left-1/2 z-10 flex min-h-5 -translate-x-1/2 cursor-pointer items-center gap-0.5 rounded-full bg-study-elevated px-1.5 text-[10px] font-medium tabular-nums text-study-text shadow-xs inset-ring inset-ring-study-ink/20 before:absolute before:-inset-1 before:content-[''] hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <ChevronUpIcon aria-hidden="true" className="size-3 fill-current" />
            {node.hiddenParents}
          </button>
        ) : null}

        {/* Bottom v N descendant continuation pill (suppressed when pedigree loop pills occupy bottom) */}
        {node.hiddenChildren > 0 && node.pedigreeLoops.length === 0 ? (
          <button
            type="button"
            aria-label={canStepDown
              ? `Show ${node.hiddenChildren} more descendants below ${record.label}`
              : `Center on ${record.label} to explore ${node.hiddenChildren} children`}
            title={canStepDown ? 'Show 1 more descendant generation' : `Center on ${record.label} to view children`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              if (canStepDown) onStepDown()
              else onPivot(node.personId)
            }}
            onKeyDown={(event) => event.stopPropagation()}
            className="nodrag nopan nokey absolute -bottom-3 left-1/2 z-10 flex min-h-5 -translate-x-1/2 cursor-pointer items-center gap-0.5 rounded-full bg-study-elevated px-1.5 text-[10px] font-medium tabular-nums text-study-text shadow-xs inset-ring inset-ring-study-ink/20 before:absolute before:-inset-1 before:content-[''] hover:bg-study-accent-soft hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <ChevronDownIcon aria-hidden="true" className="size-3 fill-current" />
            {node.hiddenChildren}
          </button>
        ) : null}
      </div>

      {/* Subtle via-partner pill for children of secondary partners */}
      {node.viaPartner ? (
        <div className="pointer-events-none mt-1 flex justify-center">
          <span className="max-w-full truncate rounded-full bg-study-elevated/90 px-2 py-0.5 text-[10px] text-study-muted inset-ring inset-ring-study-ink/12">
            via {node.viaPartner.label}
          </span>
        </div>
      ) : null}

      {/* Pedigree-collapse & royal intermarriage clickable violet jump badges */}
      {node.pedigreeLoops.length > 0 ? (
        <div className="mt-1.5 flex flex-col items-center gap-1">
          {node.pedigreeLoops.slice(0, 2).map((loop) => (
            <button
              key={`${loop.targetNodeId}:${loop.targetPersonId}`}
              type="button"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                onJumpLoop(loop)
              }}
              onKeyDown={(event) => event.stopPropagation()}
              title={`Jump to ${loop.label}`}
              aria-label={`Pedigree loop: ${loop.label}. Activate to jump.`}
              className="nodrag nopan nokey inline-flex max-w-[232px] cursor-pointer items-center gap-1 rounded-full bg-study-violet/14 px-2.5 py-0.5 text-[11px] font-medium leading-tight text-study-violet-text shadow-xs inset-ring inset-ring-study-violet/35 transition-colors hover:bg-study-violet/22 focus-visible:outline-2 focus-visible:outline-study-violet"
            >
              <span aria-hidden="true" className="shrink-0">↗</span>
              <span className="truncate">{loop.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function HourglassUnionNode({ data }: NodeProps<UnionFlowNode>) {
  const { union, accent, dim } = data
  return (
    <div
      style={{
        width: union.size,
        height: union.size,
        borderColor: accent,
        opacity: dim ? DIMMED : 1,
      }}
      aria-hidden="true"
      className="relative flex items-center justify-center rounded-full border-2 bg-study-surface shadow-2xs"
    >
      <span
        style={{ backgroundColor: accent }}
        className="size-1 rounded-full"
      />
      <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="r" type="source" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
    </div>
  )
}

function HourglassChipNode({ data }: NodeProps<ChipFlowNode>) {
  const { kind, label, expanded, ariaLabel, onToggle } = data
  return (
    <div className="pointer-events-auto relative flex items-center">
      <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="r" type="source" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={ariaLabel}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onToggle()
        }}
        onKeyDown={(event) => event.stopPropagation()}
        className="nodrag nopan nokey pointer-events-auto inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full bg-study-elevated/95 px-3 py-1 text-xs font-medium whitespace-nowrap text-study-text shadow-xs inset-ring inset-ring-study-ink/18 transition-colors hover:bg-study-accent-soft hover:text-study-accent-text hover:inset-ring-study-accent/30 focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        {kind === 'siblings' ? (
          expanded ? (
            <>
              <span>{label}</span>
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            </>
          ) : (
            <>
              <ChevronLeftIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
              <span>{label}</span>
            </>
          )
        ) : (
          <>
            <span>{label}</span>
            {expanded
              ? <ChevronUpIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
              : <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />}
          </>
        )}
      </button>
    </div>
  )
}

function HourglassStepEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  label,
  labelStyle,
  labelBgStyle,
  data,
}: EdgeProps) {
  const rawChannel = typeof data?.channelY === 'number' ? data.channelY : (sourceY + targetY) / 2
  const minY = Math.min(sourceY, targetY) + 8
  const maxY = Math.max(sourceY, targetY) - 8
  const channel = minY <= maxY ? Math.min(Math.max(rawChannel, minY), maxY) : (sourceY + targetY) / 2
  const dx = targetX - sourceX
  const dy1 = channel - sourceY
  const dy2 = targetY - channel

  let path: string
  if (Math.abs(dx) < 1 || Math.abs(dy1) < 2 || Math.abs(dy2) < 2) {
    path = `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`
  } else {
    const dirX = dx >= 0 ? 1 : -1
    const dirY1 = dy1 >= 0 ? 1 : -1
    const dirY2 = dy2 >= 0 ? 1 : -1
    const radius = Math.min(8, Math.abs(dx) / 2, Math.abs(dy1) / 2, Math.abs(dy2) / 2)
    path = [
      `M ${sourceX} ${sourceY}`,
      `L ${sourceX} ${channel - dirY1 * radius}`,
      `Q ${sourceX} ${channel} ${sourceX + dirX * radius} ${channel}`,
      `L ${targetX - dirX * radius} ${channel}`,
      `Q ${targetX} ${channel} ${targetX} ${channel + dirY2 * radius}`,
      `L ${targetX} ${targetY}`,
    ].join(' ')
  }

  return (
    <BaseEdge
      id={id}
      path={path}
      style={style}
      label={label}
      labelX={(sourceX + targetX) / 2}
      labelY={channel}
      labelStyle={labelStyle}
      labelBgStyle={labelBgStyle}
    />
  )
}

const NODE_TYPES = {
  band: HourglassBandNode,
  person: HourglassPersonNode,
  union: HourglassUnionNode,
  railChip: HourglassChipNode,
}

const EDGE_TYPES = {
  hourglassStep: HourglassStepEdge,
}

function HourglassZoomReadout() {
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

export function HourglassView(properties: HourglassViewProperties) {
  return (
    <ReactFlowProvider>
      <HourglassCanvas {...properties} />
    </ReactFlowProvider>
  )
}

function HourglassCanvas({
  records,
  focalId,
  selected,
  onSelect,
  onPivot,
  onEnsurePeople,
  markOf,
  litHouse,
  busy = false,
  renderTopLeftToolbar,
  renderTopLeftBanner,
  renderRightCard,
  hasBottomPager = false,
}: HourglassViewProperties) {
  const flow = useReactFlow()
  const nodesInitialized = useNodesInitialized()
  const prefersReducedMotion = useReducedMotion()
  const [upGenerations, setUpGenerations] = useState(HOURGLASS_DEFAULT_UP)
  const [downGenerations, setDownGenerations] = useState(HOURGLASS_DEFAULT_DOWN)
  const [showAllPartners, setShowAllPartners] = useState(false)
  const [showSiblings, setShowSiblings] = useState(false)
  const [showRadialFan, setShowRadialFan] = useState(false)
  const [fanGenerations, setFanGenerations] = useState(5)
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null)
  const [ensuring, setEnsuring] = useState(false)

  const initialFocalRef = useRef<string>(focalId)
  const requestedRef = useRef<Set<string>>(new Set())
  const highlightTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(highlightTimerRef.current), [])

  // Collapse partner & sibling rails cleanly on pivot so new focal persons open uncluttered.
  const previousFocalRef = useRef<string>(focalId)
  useEffect(() => {
    if (previousFocalRef.current !== focalId) {
      previousFocalRef.current = focalId
      setShowAllPartners(false)
      setShowSiblings(false)
      setHighlightedNodeId(null)
    }
  }, [focalId])

  const layout = useMemo(
    () => buildHourglassLayout(records, {
      focalId,
      upGenerations,
      downGenerations,
      showAllPartners,
      showSiblings,
    }),
    [records, focalId, upGenerations, downGenerations, showAllPartners, showSiblings],
  )

  // Automatically hydrate unloaded ancestors/descendants/partners when stepping ↑/↓ or pivoting.
  useEffect(() => {
    if (!onEnsurePeople || showRadialFan) return
    const missing = missingHourglassIds(records, focalId, upGenerations, downGenerations)
      .filter((id) => !requestedRef.current.has(id))
    if (missing.length === 0) return
    for (const id of missing) requestedRef.current.add(id)
    let cancelled = false
    setEnsuring(true)
    Promise.resolve(onEnsurePeople(missing)).finally(() => {
      if (!cancelled) setEnsuring(false)
    })
    return () => { cancelled = true }
  }, [records, focalId, upGenerations, downGenerations, showRadialFan, onEnsurePeople])

  const stepUp = useCallback((delta: number) => {
    setUpGenerations((current) => Math.max(HOURGLASS_MIN_GENERATIONS, Math.min(HOURGLASS_MAX_GENERATIONS, current + delta)))
  }, [])

  const stepDown = useCallback((delta: number) => {
    setDownGenerations((current) => Math.max(HOURGLASS_MIN_GENERATIONS, Math.min(HOURGLASS_MAX_GENERATIONS, current + delta)))
  }, [])

  const nodeMap = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout.nodes])
  const unionMap = useMemo(() => new Map(layout.unions.map((union) => [union.id, union])), [layout.unions])

  const handleJumpLoop = useCallback((loop: PedigreeLoopBadge) => {
    const targetNode = nodeMap.get(loop.targetNodeId)
    // When the target person is already placed at `targetNodeId`, highlight & glide smoothly to it.
    if (targetNode && targetNode.personId === loop.targetPersonId) {
      onSelect(loop.targetPersonId)
      setHighlightedNodeId(targetNode.id)
      window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = window.setTimeout(() => setHighlightedNodeId(null), 2400)
      void flow.setCenter(
        targetNode.x + targetNode.width / 2,
        targetNode.y + targetNode.height / 2,
        { zoom: Math.max(0.82, Math.min(1.05, flow.getZoom())), duration: prefersReducedMotion ? 0 : 420 },
      )
      return
    }
    // Otherwise pivot onto the referenced off-spine person (e.g. Uncle Napoleon I) if loaded,
    // or glide to the connected anchor branch if not yet loaded.
    if (records.has(loop.targetPersonId)) {
      onSelect(loop.targetPersonId)
      onPivot(loop.targetPersonId)
      return
    }
    if (targetNode) {
      setHighlightedNodeId(targetNode.id)
      window.clearTimeout(highlightTimerRef.current)
      highlightTimerRef.current = window.setTimeout(() => setHighlightedNodeId(null), 2400)
      void flow.setCenter(
        targetNode.x + targetNode.width / 2,
        targetNode.y + targetNode.height / 2,
        { zoom: 0.9, duration: prefersReducedMotion ? 0 : 420 },
      )
    }
  }, [flow, nodeMap, onPivot, onSelect, prefersReducedMotion, records])

  const personDim = useCallback((personId: string) => {
    if (litHouse === null) return false
    const record = records.get(personId)
    return !(record?.houses.some((house) => house.id === litHouse) ?? false)
  }, [litHouse, records])

  const showPartnerChip = layout.spouseRail.hiddenPartners.length > 0
    || (showAllPartners && layout.spouseRail.visiblePartners.length > 1)
    || layout.spouseRail.unloadedPartnerIds.length > 0
  const showSiblingChip = layout.siblingRail.totalSiblingCount > 0

  const partnerChipId = 'chip:partners'
  const siblingChipId = 'chip:siblings'

  const [nodes, setNodes] = useState<HourglassFlowNode[]>([])

  useEffect(() => {
    setNodes((current) => {
      const known = new Map(current.map((node) => [node.id, node]))

      const bandNodes: BandFlowNode[] = layout.bands.map((band) => {
        const id = `band:${band.kind}`
        const existing = known.get(id) as BandFlowNode | undefined
        return {
          ...(existing ?? {}),
          id,
          type: 'band',
          position: { x: band.x, y: band.y },
          initialWidth: band.width,
          initialHeight: band.height,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'none' },
          zIndex: -10,
          data: { band },
        }
      })

      const personNodes: PersonFlowNode[] = layout.nodes.map((node) => {
        const existing = known.get(node.id) as PersonFlowNode | undefined
        const mark = node.record.houses[0] ? (markOf.get(node.record.houses[0].id) ?? null) : null
        return {
          ...(existing ?? {}),
          id: node.id,
          type: 'person',
          position: { x: node.x, y: node.y },
          initialWidth: node.width || HOURGLASS_CARD_WIDTH,
          initialHeight: node.height || HOURGLASS_CARD_HEIGHT,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'all' },
          zIndex: 10,
          data: {
            node,
            mark,
            dim: personDim(node.personId),
            isSelected: selected === node.personId,
            isHighlighted: highlightedNodeId === node.id,
            canStepUp: node.generation === -upGenerations && upGenerations < HOURGLASS_MAX_GENERATIONS,
            canStepDown: node.generation === downGenerations && downGenerations < HOURGLASS_MAX_GENERATIONS,
            onSelect,
            onPivot,
            onStepUp: () => stepUp(1),
            onStepDown: () => stepDown(1),
            onJumpLoop: handleJumpLoop,
          },
        }
      })

      const unionNodes: UnionFlowNode[] = layout.unions.map((union) => {
        const existing = known.get(union.id) as UnionFlowNode | undefined
        const firstRec = records.get(union.partnerPersonIds[0])
        const mark = firstRec?.houses[0] ? (markOf.get(firstRec.houses[0].id) ?? null) : null
        const accent = union.isFocalUnion
          ? 'var(--color-study-accent)'
          : mark !== null
            ? houseColour(mark)
            : 'color-mix(in srgb, var(--color-study-ink) 55%, transparent)'
        const size = union.size || HOURGLASS_UNION_SIZE
        return {
          ...(existing ?? {}),
          id: union.id,
          type: 'union',
          position: { x: union.x, y: union.y },
          initialWidth: size,
          initialHeight: size,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'none' },
          zIndex: 15,
          data: {
            union,
            accent,
            dim: union.partnerPersonIds.every((pid) => personDim(pid)),
          },
        }
      })

      const chipNodes: ChipFlowNode[] = []
      if (showPartnerChip) {
        const existing = known.get(partnerChipId) as ChipFlowNode | undefined
        const hiddenCount = layout.spouseRail.hiddenPartners.length + layout.spouseRail.unloadedPartnerIds.length
        const label = showAllPartners
          ? 'Primary only'
          : `+${hiddenCount} ${hiddenCount === 1 ? 'partner' : 'partners'}`
        chipNodes.push({
          ...(existing ?? {}),
          id: partnerChipId,
          type: 'railChip',
          position: { x: layout.spouseRail.chipX, y: layout.spouseRail.chipY },
          initialWidth: 136,
          initialHeight: 32,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'all' },
          zIndex: 12,
          data: {
            kind: 'partners',
            label,
            expanded: showAllPartners,
            ariaLabel: showAllPartners
              ? 'Collapse extra partners on the spouse rail'
              : `Show ${hiddenCount} more ${hiddenCount === 1 ? 'partner' : 'partners'} on the spouse rail`,
            onToggle: () => setShowAllPartners((value) => !value),
          },
        })
      }

      if (showSiblingChip) {
        const existing = known.get(siblingChipId) as ChipFlowNode | undefined
        const count = layout.siblingRail.totalSiblingCount
        const label = showSiblings
          ? 'Hide siblings'
          : `${count} ${count === 1 ? 'sibling' : 'siblings'}`
        chipNodes.push({
          ...(existing ?? {}),
          id: siblingChipId,
          type: 'railChip',
          position: { x: layout.siblingRail.chipX, y: layout.siblingRail.chipY },
          initialWidth: 136,
          initialHeight: 32,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'all' },
          zIndex: 12,
          data: {
            kind: 'siblings',
            label,
            expanded: showSiblings,
            ariaLabel: showSiblings
              ? 'Hide siblings on the focal row'
              : `Show ${count} ${count === 1 ? 'sibling' : 'siblings'} beside focal person`,
            onToggle: () => setShowSiblings((value) => !value),
          },
        })
      }

      return [...bandNodes, ...personNodes, ...unionNodes, ...chipNodes]
    })
  }, [
    downGenerations,
    handleJumpLoop,
    highlightedNodeId,
    layout.bands,
    layout.nodes,
    layout.siblingRail,
    layout.spouseRail,
    layout.unions,
    markOf,
    onPivot,
    onSelect,
    personDim,
    records,
    selected,
    showAllPartners,
    showPartnerChip,
    showSiblingChip,
    showSiblings,
    stepDown,
    stepUp,
    upGenerations,
  ])

  const onNodesChange = useCallback((changes: NodeChange<HourglassFlowNode>[]) => {
    const nonPosOrSelect = changes.filter((change) => change.type !== 'position' && change.type !== 'select')
    if (nonPosOrSelect.length > 0) {
      setNodes((current) => applyNodeChanges(nonPosOrSelect, current))
    }
  }, [])

  const edges = useMemo<Edge[]>(() => {
    const edgeHouseMark = (link: HourglassEdge): number | null => {
      const fromUnion = unionMap.get(link.from)
      const toUnion = unionMap.get(link.to)
      const fromNode = nodeMap.get(link.from)
      const toNode = nodeMap.get(link.to)

      if (link.kind === 'couple') {
        const union = fromUnion ?? toUnion
        if (union?.isFocalUnion) return null
        const pid = fromNode?.personId ?? toNode?.personId
        const rec = pid ? records.get(pid) : undefined
        return rec?.houses[0] ? (markOf.get(rec.houses[0].id) ?? null) : null
      }

      const targetRec = toNode ? records.get(toNode.personId) : undefined
      if (!targetRec || targetRec.houses.length === 0) return null
      const sourcePersonIds = fromUnion
        ? fromUnion.partnerPersonIds
        : fromNode
          ? [fromNode.personId]
          : []
      const sourceHouses = new Set(
        sourcePersonIds.flatMap((pid) => records.get(pid)?.houses.map((house) => house.id) ?? []),
      )
      for (const house of targetRec.houses) {
        if (sourceHouses.has(house.id)) return markOf.get(house.id) ?? null
      }
      return null
    }

    const edgeDimmed = (link: HourglassEdge): boolean => {
      if (litHouse === null) return false
      const endpointLit = (id: string) => {
        const u = unionMap.get(id)
        if (u) return u.partnerPersonIds.some((pid) => !personDim(pid))
        const n = nodeMap.get(id)
        return n ? !personDim(n.personId) : false
      }
      return !(endpointLit(link.from) && endpointLit(link.to))
    }

    const result: Edge[] = layout.edges.map((link) => {
      const isHorizontal = link.kind === 'couple' || link.kind === 'partner-rail' || link.kind === 'sibling-rail'
      const isFocalCouple = link.kind === 'couple' && (
        unionMap.get(link.from)?.isFocalUnion || unionMap.get(link.to)?.isFocalUnion
      )
      const mark = edgeHouseMark(link)
      const stroke = isFocalCouple
        ? 'var(--color-study-accent)'
        : mark !== null
          ? houseEdgeColour(mark)
          : 'color-mix(in srgb, var(--color-study-ink) 40%, transparent)'
      const dashed = link.debated || link.adopted || link.secondaryPartner || link.kind === 'partner-rail' || link.kind === 'sibling-rail'
      const label = link.debated && link.adopted ? 'adopted · debated' : link.adopted ? 'adopted' : link.debated ? 'debated' : undefined

      return {
        id: link.id,
        source: link.from,
        target: link.to,
        sourceHandle: isHorizontal ? 'r' : 'b',
        targetHandle: isHorizontal ? 'l' : 't',
        type: isHorizontal ? 'straight' : 'hourglassStep',
        data: { channelY: link.channelY },
        selectable: false,
        focusable: false,
        ...(label
          ? {
              label,
              labelStyle: { fontSize: 10, fill: 'var(--color-study-muted)' },
              labelBgStyle: { fill: 'var(--color-study-elevated)', fillOpacity: 0.92 },
              labelBgPadding: [4, 2] as [number, number],
              labelBgBorderRadius: 4,
            }
          : {}),
        style: {
          stroke,
          strokeWidth: isFocalCouple ? 2 : mark !== null ? 1.85 : 1.5,
          ...(dashed ? { strokeDasharray: link.adopted ? '6 4' : link.debated ? '5 4' : '3 3' } : {}),
          opacity: edgeDimmed(link) ? 0.38 : 1,
        },
      }
    })

    // Subtle horizontal connectors to the sibling & spouse toggle chips on the focal row.
    if (showSiblingChip) {
      const leftmost = layout.nodes
        .filter((node) => node.generation === 0 && (node.role === 'sibling' || node.role === 'focal'))
        .sort((a, b) => a.x - b.x)[0]
      if (leftmost) {
        result.push({
          id: 'e:chip:siblings',
          source: siblingChipId,
          target: leftmost.id,
          sourceHandle: 'r',
          targetHandle: 'l',
          type: 'straight',
          selectable: false,
          focusable: false,
          style: {
            stroke: 'color-mix(in srgb, var(--color-study-ink) 28%, transparent)',
            strokeWidth: 1.25,
            strokeDasharray: '3 3',
          },
        })
      }
    }

    if (showPartnerChip) {
      const rightmost = layout.nodes
        .filter((node) => node.generation === 0 && (node.role === 'partner' || node.role === 'focal'))
        .sort((a, b) => b.x - a.x)[0]
      if (rightmost) {
        result.push({
          id: 'e:chip:partners',
          source: rightmost.id,
          target: partnerChipId,
          sourceHandle: 'r',
          targetHandle: 'l',
          type: 'straight',
          selectable: false,
          focusable: false,
          style: {
            stroke: 'color-mix(in srgb, var(--color-study-ink) 28%, transparent)',
            strokeWidth: 1.25,
            strokeDasharray: '3 3',
          },
        })
      }
    }

    return result
  }, [layout.edges, layout.nodes, litHouse, markOf, nodeMap, personDim, records, showPartnerChip, showSiblingChip, unionMap])

  const hasRightCard = renderRightCard !== null && renderRightCard !== undefined
  const hasRightCardRef = useRef(hasRightCard)
  hasRightCardRef.current = hasRightCard

  // Smoothly fit the hourglass viewport whenever structure changes (pivot, ↑/↓ step, rail toggle).
  const fitAll = useCallback((duration?: number) => {
    if (layout.nodes.length === 0) return
    const ms = duration ?? (prefersReducedMotion ? 0 : 340)
    const rightPad = hasRightCardRef.current && (typeof window === 'undefined' || window.innerWidth >= 768)
      ? '412px'
      : '48px'
    const fitTargets = [
      ...layout.bands.map((band) => ({ id: `band:${band.kind}` })),
      ...layout.nodes.map((node) => ({ id: node.id })),
    ]
    void flow.fitView({
      nodes: fitTargets,
      padding: { top: '84px', right: rightPad, bottom: '64px', left: '48px' },
      minZoom: 0.25,
      maxZoom: 0.96,
      duration: ms,
    })
  }, [flow, layout.bands, layout.nodes, prefersReducedMotion])

  const allLayoutNodesMeasured = useMemo(() => {
    if (layout.nodes.length === 0) return false
    const byId = new Map(nodes.map((node) => [node.id, node]))
    return layout.nodes.every((node) => {
      const stateNode = byId.get(node.id)
      return Boolean(stateNode?.measured?.width && stateNode?.measured?.height)
    })
  }, [layout.nodes, nodes])

  const structureKey = `${focalId}|${upGenerations}|${downGenerations}|${showAllPartners}|${showSiblings}|${layout.nodes.length}`
  const lastStructureRef = useRef<string>('')
  useEffect(() => {
    if (showRadialFan) {
      lastStructureRef.current = ''
      return
    }
    if (!nodesInitialized || !flow.viewportInitialized || !allLayoutNodesMeasured) return
    if (layout.nodes.length === 0 || lastStructureRef.current === structureKey) return
    const isFirst = lastStructureRef.current === ''
    const frame = window.requestAnimationFrame(() => {
      lastStructureRef.current = structureKey
      fitAll(isFirst || prefersReducedMotion ? 0 : 360)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [allLayoutNodesMeasured, fitAll, flow.viewportInitialized, layout.nodes.length, nodesInitialized, prefersReducedMotion, showRadialFan, structureKey])

  const initialFocalRecord = records.get(initialFocalRef.current)
  const canReturnToInitial = initialFocalRef.current !== focalId && Boolean(initialFocalRecord)

  const toolbarContent = (
    <div className="flex flex-wrap items-center gap-1.5">
      {renderTopLeftToolbar}
      <div
        role="toolbar"
        aria-label="Hourglass controls"
        className="flex flex-wrap items-center gap-1 rounded-xl bg-study-elevated/95 p-1 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm"
      >
        {!showRadialFan ? (
          <>
            {/* Upward ancestor generation stepper (1..5) */}
            <div className="inline-flex items-center rounded-lg bg-study-base/75 px-1 inset-ring inset-ring-study-ink/10">
              <button
                type="button"
                disabled={upGenerations <= HOURGLASS_MIN_GENERATIONS}
                aria-label="Decrease ancestor generations"
                title="Fewer ancestor generations"
                onClick={() => stepUp(-1)}
                className="flex size-6 items-center justify-center rounded-md text-study-text hover:bg-study-ink/8 focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-35"
              >
                <MinusIcon aria-hidden="true" className="size-3 fill-current" />
              </button>
              <span className="inline-flex items-center gap-0.5 px-1.5 text-xs font-medium tabular-nums text-study-ink">
                <ArrowUpIcon aria-hidden="true" className="size-3 text-study-accent-text" />
                {upGenerations} gen
              </span>
              <button
                type="button"
                disabled={upGenerations >= HOURGLASS_MAX_GENERATIONS}
                aria-label="Increase ancestor generations"
                title="More ancestor generations"
                onClick={() => stepUp(1)}
                className="flex size-6 items-center justify-center rounded-md text-study-text hover:bg-study-ink/8 focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-35"
              >
                <PlusIcon aria-hidden="true" className="size-3 fill-current" />
              </button>
            </div>

            {/* Downward descendant generation stepper (1..5) */}
            <div className="inline-flex items-center rounded-lg bg-study-base/75 px-1 inset-ring inset-ring-study-ink/10">
              <button
                type="button"
                disabled={downGenerations <= HOURGLASS_MIN_GENERATIONS}
                aria-label="Decrease descendant generations"
                title="Fewer descendant generations"
                onClick={() => stepDown(-1)}
                className="flex size-6 items-center justify-center rounded-md text-study-text hover:bg-study-ink/8 focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-35"
              >
                <MinusIcon aria-hidden="true" className="size-3 fill-current" />
              </button>
              <span className="inline-flex items-center gap-0.5 px-1.5 text-xs font-medium tabular-nums text-study-ink">
                <ArrowDownIcon aria-hidden="true" className="size-3 text-study-accent-text" />
                {downGenerations} gen
              </span>
              <button
                type="button"
                disabled={downGenerations >= HOURGLASS_MAX_GENERATIONS}
                aria-label="Increase descendant generations"
                title="More descendant generations"
                onClick={() => stepDown(1)}
                className="flex size-6 items-center justify-center rounded-md text-study-text hover:bg-study-ink/8 focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-35"
              >
                <PlusIcon aria-hidden="true" className="size-3 fill-current" />
              </button>
            </div>
          </>
        ) : null}

        <Button
          tone={showRadialFan ? 'primary' : 'ghost'}
          size="compact"
          aria-pressed={showRadialFan}
          onClick={() => setShowRadialFan((value) => !value)}
        >
          <ChartPieIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          Radial Fan
        </Button>

        {canReturnToInitial ? (
          <Button
            tone="ghost"
            size="compact"
            onClick={() => onPivot(initialFocalRef.current)}
            title={`Return focus to ${initialFocalRecord!.label}`}
          >
            <ArrowUturnLeftIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            Re-center root
          </Button>
        ) : null}

        {!showRadialFan ? (
          <Button tone="ghost" size="compact" onClick={() => fitAll()}>
            <ViewfinderCircleIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            Fit all
          </Button>
        ) : null}

        {busy || ensuring ? (
          <span role="status" className="px-2 text-xs text-study-accent-text">
            Tracing kin…
          </span>
        ) : null}
      </div>
    </div>
  )

  if (showRadialFan) {
    return (
      <div className="relative h-full min-h-96 w-full overflow-hidden" data-view="radial-fan" data-focal={focalId}>
        <div
          className={mergeClassNames(
            'pointer-events-none absolute top-2 left-2 z-30 grid max-w-[calc(100%-1rem)] gap-1.5',
            hasRightCard && 'sm:max-w-[calc(100%-25.5rem)]',
          )}
        >
          <div className="pointer-events-auto">{toolbarContent}</div>
          {renderTopLeftBanner ? <div className="pointer-events-auto">{renderTopLeftBanner}</div> : null}
        </div>
        <RadialFanChart
          records={records}
          focalId={focalId}
          selected={selected}
          onSelect={onSelect}
          onPivot={onPivot}
          onEnsurePeople={onEnsurePeople}
          markOf={markOf}
          litHouse={litHouse}
          generations={fanGenerations}
          onGenerationsChange={setFanGenerations}
          busy={busy}
        />
        {hasRightCard ? (
          <div className="absolute top-2 right-2 z-30 max-h-[calc(100%-1rem)] w-[min(24rem,calc(100%-1rem))] overflow-y-auto rounded-xl bg-study-elevated shadow-lg inset-ring inset-ring-study-ink/12">
            {renderRightCard}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div
      className={mergeClassNames(
        'hourglass-canvas relative h-full min-h-96 w-full',
        !prefersReducedMotion && 'hourglass-animated',
      )}
      data-view="hourglass"
      data-focal={focalId}
    >
      {!prefersReducedMotion ? (
        <style>{`
          .hourglass-animated .react-flow__node {
            transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
          }
        `}</style>
      ) : null}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onPaneClick={() => onSelect(null)}
        minZoom={0.18}
        maxZoom={1.8}
        zoomOnDoubleClick={false}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        aria-label={`Hourglass family view centered on ${records.get(focalId)?.label ?? focalId}. Double-click any card or use its crosshair button to center the hourglass on that person.`}
      >
        <Background gap={24} />
        <Controls showInteractive={false} position="bottom-left" />
        <Panel position="bottom-left" className="!mb-3.5 !ml-14">
          <HourglassZoomReadout />
        </Panel>
        <Panel
          position="top-left"
          className={mergeClassNames(
            '!m-2 grid max-w-[calc(100%-1rem)] gap-1.5',
            hasRightCard && 'sm:max-w-[calc(100%-25.5rem)]',
          )}
        >
          {toolbarContent}
          {renderTopLeftBanner}
        </Panel>
        {hasRightCard ? (
          <Panel
            position="top-right"
            className="!m-2 max-h-[calc(100%-1rem)] w-[min(24rem,calc(100%-1rem))] overflow-y-auto rounded-xl bg-study-elevated shadow-lg inset-ring inset-ring-study-ink/12"
          >
            {renderRightCard}
          </Panel>
        ) : null}
        <Panel
          position={hasBottomPager ? 'bottom-right' : 'bottom-center'}
          className={mergeClassNames(
            '!mb-3 rounded-full bg-study-elevated/92 px-3 py-1 text-[11px] text-study-muted shadow-xs inset-ring inset-ring-study-ink/12 backdrop-blur-sm',
            hasBottomPager ? '!mr-2 hidden lg:block' : 'hidden sm:block',
          )}
        >
          Double-click any card or click <span aria-hidden="true" className="font-semibold text-study-text">⌖</span> to pivot focus
        </Panel>
      </ReactFlow>
    </div>
  )
}
