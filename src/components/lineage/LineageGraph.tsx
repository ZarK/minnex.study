import '@xyflow/react/dist/style.css'

import {
  Background,
  BaseEdge,
  ControlButton,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  applyNodeChanges,
  getBezierPath,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
  type OnNodeDrag,
} from '@xyflow/react'
import {
  AdjustmentsHorizontalIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FunnelIcon,
  LockClosedIcon,
  MinusIcon,
  PlusIcon,
  SparklesIcon,
  Squares2X2Icon,
  UsersIcon,
  ViewfinderCircleIcon,
  XMarkIcon,
} from '@heroicons/react/16/solid'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

import { FAMILY_CARD_HEIGHT, FAMILY_CARD_WIDTH, sexLabel } from '../../domain/lineage'
import type { LayoutPreset } from '../../domain/lineage-elk'
import {
  RAIL_CHIP_WIDTH,
  UNION_SIZE,
  branchIds,
  reignText,
  type GraphLink,
  type GraphPerson,
  type GraphUnion,
  type Relation,
  type RoutePoint,
  type SiblingRail,
  type TreeRecord,
} from '../../domain/lineage-graph'
import {
  MACRO_ZOOM_MAX,
  MESO_ZOOM_MAX,
  resolveZoomTier,
  type PlacedIsland,
} from '../../domain/lineage-islands'
import type { DragTether } from '../../domain/lineage-spring'
import type { OfficeSkeleton } from '../../resources/lineage-api'
import { usePanelSide } from '../layout/panel-side'
import { useShellLayoutMode } from '../layout/shell-layout'
import { mergeClassNames } from '../merge-class-names'
import { Button, PopoverCard, usePopoverTrigger } from '../primitives'
import { DynastyMapCanvas } from './DynastyMapCanvas'
import { EraSwimlaneNode, type EraSwimlaneFlowNode } from './EraSwimlaneNode'
import { ExpansionCapsule } from './ExpansionCapsule'
import { HourglassView } from './HourglassView'
import { HouseMark, houseColour, houseEdgeColour, houseTint } from './HouseMark'
import { SexBadge } from './SexBadge'
import { useLineageWorld } from './calendar-context'
import { recordLife } from './record-life'
import { SiblingRailNode, type SiblingRailFlowNode } from './SiblingRailNode'
import { useElkLayout } from './use-elk-layout'
import type { FamilyGraph, FitTarget } from './use-family-graph'
import { useSpringGraph } from './use-spring-graph'

export type { GraphSource } from './use-family-graph'

export type AtlasLens = 'timeline' | 'hourglass' | 'dynasty'

const PERSON_WIDTH = FAMILY_CARD_WIDTH
const PERSON_HEIGHT = FAMILY_CARD_HEIGHT
export const COMPACT_ZOOM = MESO_ZOOM_MAX
export const MIN_INITIAL_ZOOM = 0.65
export const MACRO_ENTER_ZOOM = 0.28
export const MACRO_EXIT_ZOOM = 0.34
export const DYNASTY_SUGGEST_ZOOM = 0.25
const DIMMED = 0.26
const INLINE_HOUSE_LIMIT = 6
const ERA_LEFT_GUTTER = 136

const LENS_OPTIONS: readonly { label: string; value: AtlasLens }[] = [
  { label: 'Timeline', value: 'timeline' },
  { label: 'Hourglass', value: 'hourglass' },
  { label: 'Dynasty Map', value: 'dynasty' },
]

const LAYOUT_PRESETS: readonly {
  value: LayoutPreset
  label: string
  description: string
}[] = [
  { value: 'chronological', label: 'Chronological', description: 'Generations aligned in historical time' },
  { value: 'compact', label: 'Compact', description: 'Tighter spacing for dense royal branches' },
  { value: 'dynasty', label: 'By Dynasty', description: 'Grouped into compound dynasty clusters' },
]

/**
 * Lens switching is strictly explicit (manual) so zooming out never hijacks the user's canvas
 * into Dynasty Map. Kept exported for backward compatibility and always returns `false`.
 */
export function resolveSemanticMacroTransition(_params: {
  currentAutoMacro: boolean
  zoom: number
  canAutoMacro: boolean
  stayInCards: boolean
}): boolean {
  return false
}

/**
 * Determines whether to display the quiet, optional 1-click "Open Dynasty Map" suggestion chip
 * when the user zooms far out (`zoom < 0.25`) on a multi-house Timeline canvas.
 */
export function shouldSuggestDynastyMap(params: {
  zoom: number
  canOpenDynastyMap: boolean
}): boolean {
  return params.canOpenDynastyMap && Number.isFinite(params.zoom) && params.zoom < DYNASTY_SUGGEST_ZOOM
}

export type LineageEscapeAction = 'none' | 'close-card' | 'clear-branch' | 'clear-house'

/**
 * Cascading `Escape` priority chain for the Living Lineage Atlas:
 * 1. Yield to any open dialog/popover (`ExpansionCapsule`, `Auto-organize`, modal) or editable input.
 * 2. Close the selected person detail card.
 * 3. Clear the active branch focus filter.
 * 4. Clear the active House / Dynasty highlight filter.
 */
export function resolveLineageEscapeAction(state: {
  hasOpenDialogOrPopover: boolean
  isEditableTarget: boolean
  hasSelectedCard: boolean
  hasFocusedBranch: boolean
  hasPinnedHouse: boolean
}): LineageEscapeAction {
  if (state.hasOpenDialogOrPopover || state.isEditableTarget) return 'none'
  if (state.hasSelectedCard) return 'close-card'
  if (state.hasFocusedBranch) return 'clear-branch'
  if (state.hasPinnedHouse) return 'clear-house'
  return 'none'
}

/**
 * Screen-clamped font size for meso compact ribbon cards (`30%–60%` zoom) keeping effective
 * on-screen label legibility >= 11px without overflowing card height.
 */
export function computeMesoFontSize(zoom: number): number {
  const safeZoom = Math.max(MACRO_ZOOM_MAX, Math.min(MESO_ZOOM_MAX, Number.isFinite(zoom) ? zoom : 0.45))
  return Math.min(26, Math.max(12.5, Math.ceil(11 / safeZoom)))
}

/**
 * Builds a clean rounded-corner SVG path with quadratic fillets (`Q`) through ELK orthogonal
 * waypoints, clamping each corner radius to half of its adjacent segments so zero loops occur.
 */
export function buildRoundedPolylinePath(
  points: readonly RoutePoint[],
  cornerRadius = 7,
): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`

  // Drop near-duplicate consecutive waypoints so segment lengths remain strictly positive.
  const cleaned: RoutePoint[] = [points[0]]
  for (let i = 1; i < points.length; i += 1) {
    const prev = cleaned[cleaned.length - 1]!
    const pt = points[i]!
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.5) cleaned.push(pt)
  }
  if (cleaned.length < 2) return `M ${points[0].x} ${points[0].y} L ${points[points.length - 1].x} ${points[points.length - 1].y}`
  if (cleaned.length === 2) return `M ${cleaned[0].x} ${cleaned[0].y} L ${cleaned[1].x} ${cleaned[1].y}`

  const segments: string[] = [`M ${cleaned[0].x} ${cleaned[0].y}`]
  for (let i = 1; i < cleaned.length - 1; i += 1) {
    const prev = cleaned[i - 1]!
    const curr = cleaned[i]!
    const next = cleaned[i + 1]!
    const v1x = curr.x - prev.x
    const v1y = curr.y - prev.y
    const v2x = next.x - curr.x
    const v2y = next.y - curr.y
    const len1 = Math.hypot(v1x, v1y)
    const len2 = Math.hypot(v2x, v2y)
    if (len1 < 0.5 || len2 < 0.5) continue
    // Check collinearity; skip fillet on straight segments.
    const cross = Math.abs((v1x / len1) * (v2y / len2) - (v1y / len1) * (v2x / len2))
    if (cross < 0.01) {
      segments.push(`L ${curr.x} ${curr.y}`)
      continue
    }
    const r = Math.min(cornerRadius, len1 / 2, len2 / 2)
    const inX = Math.round((curr.x - (v1x / len1) * r) * 10) / 10
    const inY = Math.round((curr.y - (v1y / len1) * r) * 10) / 10
    const outX = Math.round((curr.x + (v2x / len2) * r) * 10) / 10
    const outY = Math.round((curr.y + (v2y / len2) * r) * 10) / 10
    segments.push(`L ${inX} ${inY} Q ${curr.x} ${curr.y} ${outX} ${outY}`)
  }
  const last = cleaned[cleaned.length - 1]!
  segments.push(`L ${last.x} ${last.y}`)
  return segments.join(' ')
}

interface PersonData extends Record<string, unknown> {
  person: GraphPerson
  mark: number | null
  dim: boolean
  busy: boolean
  canCollapse: boolean
  isPinned: boolean
  isDragging: boolean
  onExpand: (id: string, relation: Relation) => void
  onCollapseNode: (id: string) => void
  onUnpin: (id: string) => void
}

type PersonFlowNode = Node<PersonData, 'person'>
type UnionFlowNode = Node<{ dim: boolean; inline: boolean; accent: string | null }, 'union'>
type ShelfFlowNode = Node<{ label: string; width: number }, 'shelf'>
type TimelineFlowNode = PersonFlowNode | UnionFlowNode | ShelfFlowNode | EraSwimlaneFlowNode | SiblingRailFlowNode

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const RELATION_WORDS: Record<Relation, readonly [string, string]> = {
  parents: ['parent', 'parents'],
  children: ['child', 'children'],
  partners: ['partner', 'partners'],
  siblings: ['sibling', 'siblings'],
}

const PILL_ICONS = { parents: ChevronUpIcon, children: ChevronDownIcon, partners: PlusIcon, siblings: UsersIcon } as const

function ExpandPill({
  person,
  relation,
  busy,
  onExpand,
  className,
}: {
  person: GraphPerson
  relation: Relation
  busy: boolean
  onExpand: (id: string, relation: Relation) => void
  className: string
}) {
  const count = person.remaining[relation]
  if (count <= 0) return null
  const words = RELATION_WORDS[relation][count === 1 ? 0 : 1]
  const Icon = PILL_ICONS[relation]
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={`Show ${count} more ${words} of ${person.record.label}`}
      title={`Show ${count} more ${words}`}
      onClick={(event) => { event.stopPropagation(); onExpand(person.record.id, relation) }}
      // The keys that press the button are its own, not the card's (React Flow skips `nokey`).
      onKeyDown={(event) => event.stopPropagation()}
      // The pill stays small, and its hit area reaches 32px around it.
      className={mergeClassNames(
        "nodrag nopan nokey absolute z-10 flex min-h-6 items-center gap-0.5 rounded-full bg-study-elevated px-1.5 text-style-meta tabular-nums text-study-text shadow-sm inset-ring inset-ring-study-ink/25 before:absolute before:-inset-1 before:content-[''] hover:bg-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-50",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3 fill-current" />
      {count}
    </button>
  )
}

const HANDLE_CLASS = '!pointer-events-none !size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent'

function PersonNode({ data, selected }: NodeProps<PersonFlowNode>) {
  const { person, mark, dim, busy, canCollapse, isPinned, isDragging, onExpand, onCollapseNode, onUnpin } = data
  const zoom = useStore((state) => Math.round(state.transform[2] * 25) / 25)
  const tier = resolveZoomTier(zoom)
  const compact = tier !== 'micro'
  const { worldId, formatYear } = useLineageWorld()
  const { record } = person
  const life = recordLife(record, formatYear)
  const reign = reignText(record.reign, formatYear)
  const accentColour = mark !== null ? houseColour(mark) : null
  const compactFontSize = computeMesoFontSize(zoom)
  const isHolder = record.ruled && !record.bridging
  const hasBook = Boolean(record.workId && worldId === 'earth')

  return (
    <div
      style={{
        width: PERSON_WIDTH,
        height: PERSON_HEIGHT,
        opacity: dim ? DIMMED : 1,
        backgroundColor: mark !== null ? houseTint(mark) : undefined,
      }}
      className={mergeClassNames(
        'relative grid content-center gap-0.5 rounded-lg bg-study-elevated py-1.5 pr-2.5 text-left inset-ring transition-[opacity,box-shadow]',
        accentColour ? 'pl-3.5' : 'pl-2.5',
        isDragging
          ? 'shadow-xl ring-2 ring-study-accent/45 inset-ring-2 inset-ring-study-accent'
          : selected
            ? 'inset-ring-2 inset-ring-study-accent'
            : isPinned
              ? 'shadow-sm inset-ring-2 inset-ring-study-accent/65'
              : record.bridging
                ? 'inset-ring-study-ink/14'
                : isHolder
                  ? 'inset-ring-study-ink/30'
                  : 'inset-ring-study-ink/12',
      )}
    >
      {accentColour ? (
        <span
          aria-hidden="true"
          style={{ backgroundColor: accentColour }}
          className="pointer-events-none absolute inset-y-0 left-0 w-[3.5px] rounded-l-lg"
        />
      ) : null}
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="ls" type="source" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <span className="flex min-w-0 items-start gap-1.5 overflow-hidden">
        {mark !== null ? <HouseMark index={mark} className="mt-0.5 size-3 shrink-0" /> : null}
        <span
          style={compact ? { fontSize: compactFontSize } : undefined}
          className={mergeClassNames(
            'min-w-0 flex-1 overflow-hidden line-clamp-2 break-words text-pretty text-study-text',
            compact ? 'leading-[1.12] font-medium' : 'text-[13px] leading-[1.2]',
            !compact && (isHolder ? 'font-medium' : record.bridging ? 'text-study-muted' : ''),
          )}
        >
          {record.label}
          {!compact && record.sex ? <SexBadge sex={record.sex} decorative className="ml-1 text-[11px]" /> : null}
        </span>
        {!compact && hasBook ? (
          <span
            title="Recorded in your books"
            aria-label="In your books"
            className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-study-accent-soft text-study-accent-text"
          >
            <BookOpenIcon aria-hidden="true" className="size-2.5 fill-current" />
          </span>
        ) : null}
      </span>
      {compact ? null : (
        <span className="truncate text-[11px] leading-tight tabular-nums text-study-muted">
          {reign ? (
            <>
              <span className="font-medium text-study-text/80">r. {reign}</span>
              {life ? ` · ${life}` : ''}
            </>
          ) : (
            life ?? (record.dateIssue ? 'Dates disagree in the source' : 'Dates not recorded')
          )}
          <span className="sr-only">
            {[
              sexLabel(record.sex) ? `, ${sexLabel(record.sex)}` : '',
              record.bridging ? ', connecting relative' : record.ruled ? ', held office' : '',
              isPinned ? ', pinned in place' : '',
              ...record.houses.map((house) => `, ${house.label}`),
            ].join('')}
          </span>
        </span>
      )}
      <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="r" type="source" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />

      {!compact ? (
        <>
          <ExpandPill person={person} relation="parents" busy={busy} onExpand={onExpand} className="-top-3 left-1/2 -translate-x-1/2" />
          <ExpandPill person={person} relation="children" busy={busy} onExpand={onExpand} className="-bottom-3 left-1/2 -translate-x-1/2" />
          <ExpandPill person={person} relation="partners" busy={busy} onExpand={onExpand} className="top-1/2 -right-3 -translate-y-1/2" />
          <ExpandPill person={person} relation="siblings" busy={busy} onExpand={onExpand} className="top-1/2 -left-3 -translate-y-1/2" />
        </>
      ) : null}

      {isPinned ? (
        <button
          type="button"
          aria-label={`Unpin ${record.label} and spring back to layout`}
          title="Pinned in place (⌥ Option+drag) — click to spring back home"
          onClick={(event) => {
            event.stopPropagation()
            onUnpin(record.id)
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="nodrag nopan nokey absolute -top-2.5 -left-2.5 z-10 flex size-5 items-center justify-center rounded-full bg-study-accent text-study-accent-ink shadow-sm before:absolute before:-inset-1.5 before:content-[''] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          <LockClosedIcon aria-hidden="true" className="size-2.5 fill-current" />
        </button>
      ) : null}

      {!compact && canCollapse ? (
        <button
          type="button"
          disabled={busy}
          aria-label={`Collapse expanded relatives of ${record.label}`}
          title="Collapse expanded relatives"
          onClick={(event) => { event.stopPropagation(); onCollapseNode(record.id) }}
          onKeyDown={(event) => event.stopPropagation()}
          className="nodrag nopan nokey absolute -top-2.5 -right-2.5 z-10 flex size-5 items-center justify-center rounded-full bg-study-elevated text-study-muted shadow-sm inset-ring inset-ring-study-ink/25 before:absolute before:-inset-1.5 before:content-[''] hover:bg-study-ink/10 hover:text-study-text focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-50"
        >
          <MinusIcon aria-hidden="true" className="size-3 fill-current" />
        </button>
      ) : null}
    </div>
  )
}

// Couple union node: inline marriage ring between adjacent same-row spouses (connecting l/r -> b),
// or a safe non-overlapping dot below non-adjacent spouses (connecting t -> b).
function UnionNode({ data }: NodeProps<UnionFlowNode>) {
  const { dim, inline, accent } = data
  if (inline) {
    const ringColour = accent ?? 'var(--color-study-accent)'
    return (
      <div
        style={{
          width: UNION_SIZE + 2,
          height: UNION_SIZE + 2,
          borderColor: ringColour,
          opacity: dim ? DIMMED : 1,
        }}
        aria-hidden="true"
        className="relative flex items-center justify-center rounded-full border-2 bg-study-surface shadow-2xs"
      >
        <span style={{ backgroundColor: ringColour }} className="size-1 rounded-full" />
        <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="r" type="target" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
        <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      </div>
    )
  }
  return (
    <div style={{ opacity: dim ? DIMMED : 1 }} className="size-2.5 rounded-full bg-study-ink/60">
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
    </div>
  )
}

// Quiet editorial divider above the horizontal shelf of undated singletons/components.
function ShelfNode({ data }: NodeProps<ShelfFlowNode>) {
  return (
    <div style={{ width: data.width }} className="pointer-events-none flex items-center gap-3 select-none">
      <span className="text-[11px] font-medium tracking-wider uppercase text-study-muted">{data.label}</span>
      <span className="h-px flex-1 bg-study-ink/15" />
    </div>
  )
}

// Descent edge: uses ELK orthogonal routePoints with crisp rounded corners at rest, stretches into
// a soft elastic curve while a card is dragged away from its ELK anchor, and falls back smoothly
// to the orthogonal channel DropEdge during frame-0 synchronous layout.
function RoutedEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  label,
  labelStyle,
  labelBgStyle,
  data,
}: EdgeProps) {
  const routePoints = Array.isArray(data?.routePoints) ? (data.routePoints as readonly RoutePoint[]) : null

  if (routePoints && routePoints.length >= 2) {
    const first = routePoints[0]!
    const last = routePoints[routePoints.length - 1]!
    const sourceShift = Math.hypot(sourceX - first.x, sourceY - first.y)
    const targetShift = Math.hypot(targetX - last.x, targetY - last.y)

    // When either endpoint is pulled away during Elastic Peek drag or pinning, bend elastically!
    if (sourceShift > 18 || targetShift > 18) {
      const [elasticPath, lx, ly] = getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
      })
      return (
        <BaseEdge
          id={id}
          path={elasticPath}
          style={style}
          label={label}
          labelX={lx}
          labelY={ly}
          labelStyle={labelStyle}
          labelBgStyle={labelBgStyle}
        />
      )
    }

    // At rest (within handle tolerance): snap endpoints cleanly onto React Flow's live handles
    // while keeping interior ELK bends intact.
    const snapped: RoutePoint[] = routePoints.map((pt) => ({ x: pt.x, y: pt.y }))
    snapped[0] = { x: sourceX, y: sourceY }
    snapped[snapped.length - 1] = { x: targetX, y: targetY }
    if (snapped.length >= 3 && Math.abs(first.x - routePoints[1]!.x) < 1) {
      snapped[1] = { x: sourceX, y: snapped[1]!.y }
    }
    if (snapped.length >= 3 && Math.abs(last.x - routePoints[routePoints.length - 2]!.x) < 1) {
      snapped[snapped.length - 2] = { x: targetX, y: snapped[snapped.length - 2]!.y }
    }
    const path = buildRoundedPolylinePath(snapped, 7)
    const mid = snapped[Math.floor(snapped.length / 2)]!
    return (
      <BaseEdge
        id={id}
        path={path}
        style={style}
        label={label}
        labelX={mid.x}
        labelY={mid.y}
        labelStyle={labelStyle}
        labelBgStyle={labelBgStyle}
      />
    )
  }

  // Fallback orthogonal channel DropEdge (frame-0 synchronous placeGraph).
  const channel = Math.min(Math.max(typeof data?.channelY === 'number' ? data.channelY : (sourceY + targetY) / 2, sourceY + 6), targetY - 6)
  const radius = Math.min(6, Math.abs(targetX - sourceX) / 2, (channel - sourceY) / 2, (targetY - channel) / 2)
  const direction = targetX >= sourceX ? 1 : -1
  const path = Math.abs(targetX - sourceX) < 1
    ? `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`
    : `M ${sourceX} ${sourceY} L ${sourceX} ${channel - radius} Q ${sourceX} ${channel} ${sourceX + direction * radius} ${channel} L ${targetX - direction * radius} ${channel} Q ${targetX} ${channel} ${targetX} ${channel + radius} L ${targetX} ${targetY}`
  return <BaseEdge id={id} path={path} style={style} label={label} labelX={(sourceX + targetX) / 2} labelY={channel} labelStyle={labelStyle} labelBgStyle={labelBgStyle} />
}

const NODE_TYPES = {
  person: PersonNode,
  union: UnionNode,
  shelf: ShelfNode,
  era: EraSwimlaneNode,
  rail: SiblingRailNode,
}
const EDGE_TYPES = { drop: RoutedEdge, routed: RoutedEdge }

/** Subtle dashed terracotta tether & ghost home anchor rendered in graph coordinates during Elastic Peek drag. */
function DragTetherOverlay({ tether }: { tether: DragTether | null }) {
  if (!tether) return null
  const ax = tether.anchorX + PERSON_WIDTH / 2
  const ay = tether.anchorY + PERSON_HEIGHT / 2
  const cx = tether.x + PERSON_WIDTH / 2
  const cy = tether.y + PERSON_HEIGHT / 2
  const dist = Math.hypot(cx - ax, cy - ay)
  if (dist < 2) return null

  return (
    <ViewportPortal>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 overflow-visible"
        width={1}
        height={1}
        style={{ zIndex: 5 }}
      >
        <rect
          x={tether.anchorX}
          y={tether.anchorY}
          width={PERSON_WIDTH}
          height={PERSON_HEIGHT}
          rx={8}
          fill="var(--color-study-accent-soft)"
          fillOpacity={0.34}
          stroke="var(--color-study-accent)"
          strokeOpacity={0.5}
          strokeWidth={1.25}
          strokeDasharray="5 4"
        />
        <text
          x={tether.anchorX + 8}
          y={tether.anchorY + PERSON_HEIGHT - 8}
          fontSize={10}
          fill="var(--color-study-accent-text)"
          fillOpacity={0.85}
        >
          home anchor
        </text>
        <line
          x1={ax}
          y1={ay}
          x2={cx}
          y2={cy}
          stroke="var(--color-study-accent)"
          strokeOpacity={0.78}
          strokeWidth={1.75}
          strokeDasharray="5 4"
          strokeLinecap="round"
        />
        <circle
          cx={ax}
          cy={ay}
          r={4}
          fill="var(--color-study-accent)"
          fillOpacity={0.85}
        />
      </svg>
    </ViewportPortal>
  )
}

/** Calm pill lens switcher shared seamlessly across Timeline, Hourglass, and Dynasty Map modes. */
function LensSwitcher({
  value,
  onChange,
}: {
  value: AtlasLens
  onChange: (next: AtlasLens) => void
}) {
  return (
    <div
      role="group"
      aria-label="Atlas lens"
      className="inline-flex items-center gap-0.5 rounded-xl bg-study-elevated/95 p-1 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm"
    >
      {LENS_OPTIONS.map((option) => {
        const active = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={mergeClassNames(
              'min-h-7 shrink-0 rounded-lg px-2.5 py-1 text-[12.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
              active
                ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30'
                : 'text-study-muted hover:bg-study-ink/6 hover:text-study-ink',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function AutoOrganizeMenu({
  preset,
  computing,
  onSelectPreset,
}: {
  preset: LayoutPreset
  computing: boolean
  onSelectPreset: (next: LayoutPreset) => void
}) {
  const { open, setOpen } = usePopoverTrigger()
  return (
    <PopoverCard
      align="start"
      label="Auto-organize layout presets"
      open={open}
      onClose={() => setOpen(false)}
      className="w-64 max-w-[calc(100vw-2rem)]"
      trigger={
        <Button
          tone="ghost"
          size="compact"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <AdjustmentsHorizontalIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          <span>Auto-organize</span>
          {computing ? (
            <span aria-hidden="true" className="size-1.5 rounded-full bg-study-accent" />
          ) : null}
          <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 fill-current opacity-70" />
        </Button>
      }
    >
      <div className="grid gap-1 text-left">
        <p className="px-2 pb-1 text-[11px] font-medium tracking-wide uppercase text-study-muted">
          Layout preset
        </p>
        {LAYOUT_PRESETS.map((item) => {
          const active = preset === item.value
          return (
            <button
              key={item.value}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              onClick={() => {
                onSelectPreset(item.value)
                setOpen(false)
              }}
              className={mergeClassNames(
                'flex items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                active
                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                  : 'text-study-text hover:bg-study-ink/6',
              )}
            >
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                {active ? <CheckIcon aria-hidden="true" className="size-3.5 fill-current" /> : null}
              </span>
              <span className="grid min-w-0 leading-tight">
                <span className="text-[12.5px] font-medium text-study-ink">{item.label}</span>
                <span className="mt-0.5 text-[11px] text-study-muted">{item.description}</span>
              </span>
            </button>
          )
        })}
      </div>
    </PopoverCard>
  )
}

/** Quiet theme-aware zoom percentage readout beside React Flow Controls. */
function ZoomReadout() {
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

/** Optional 1-click suggestion chip shown only when zoomed far out on a multi-house Timeline. */
function ZoomOutDynastySuggestion({
  canOpen,
  onOpen,
}: {
  canOpen: boolean
  onOpen: () => void
}) {
  const showSuggestion = useStore((state) =>
    shouldSuggestDynastyMap({ zoom: state.transform[2], canOpenDynastyMap: canOpen }),
  )
  if (!showSuggestion) return null
  return (
    <div className="inline-flex items-center gap-1.5 rounded-full bg-study-elevated/95 px-3 py-1 text-[11.5px] text-study-text shadow-md inset-ring inset-ring-study-accent/30 backdrop-blur-sm">
      <span className="text-study-muted">Zoomed far out</span>
      <span aria-hidden="true" className="text-study-ink/30">·</span>
      <button
        type="button"
        onClick={onOpen}
        className="cursor-pointer font-medium text-study-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        Open Dynasty Map
      </button>
    </div>
  )
}

export interface LineageGraphProperties {
  graph: FamilyGraph
  // Who the graph is about, drawn with the accent and kept in view.
  root?: string
  selected: string | null
  onSelect: (id: string | null) => void
  // The card for the selected person, over the graph; null when there is none to show.
  renderCard: (id: string, close: () => void) => ReactNode
  // Opens a house's own page, from the key.
  onOpenHouse?: (houseId: string) => void
  // A house already in focus (its own page): its members stay lit.
  focusHouse?: string
  // Optional all-holders macro skeleton for Office Descent Dynasty Map.
  officeSkeleton?: OfficeSkeleton | null
  // Hydrate missing people seamlessly into the graph without re-rooting (Hourglass & Island bloom).
  onEnsurePeople?: (ids: readonly string[]) => Promise<void> | void
  // Optional initial lens mode (defaults to 'timeline').
  initialLens?: AtlasLens
  // Notifies the parent whenever the active lens changes (including semantic macro zoom transitions).
  onLensChange?: (lens: AtlasLens) => void
  // Indicates a bottom-center pager occupies the lower center edge so view hints dock cleanly aside.
  hasBottomPager?: boolean
}

interface PendingTimelineFocus {
  ids: readonly string[]
  houseId?: string
  houseLabel?: string
  hydrated: boolean
  seq: number
}

interface ExpandedRailMeta {
  memberIds: readonly string[]
  hiddenCount: number
}

export function LineageGraph(properties: LineageGraphProperties) {
  // A new graph is a new canvas: its lens, camera, expanded rails, and lit house start over cleanly.
  return <LineageAtlasController key={properties.graph.key} {...properties} />
}

function LineageAtlasController({
  graph,
  root,
  selected,
  onSelect,
  renderCard,
  onOpenHouse,
  focusHouse,
  officeSkeleton = null,
  onEnsurePeople,
  initialLens = 'timeline',
  onLensChange,
  hasBottomPager = false,
}: LineageGraphProperties) {
  const { records } = graph
  const [lens, setLens] = useState<AtlasLens>(initialLens)
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>('chronological')
  const [pinned, setPinned] = useState<string | null>(focusHouse ?? null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [focusedBranch, setFocusedBranch] = useState<string | null>(null)
  const [expandedRails, setExpandedRails] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedRailMeta, setExpandedRailMeta] = useState<ReadonlyMap<string, ExpandedRailMeta>>(() => new Map())
  const [hourglassFocalId, setHourglassFocalId] = useState<string | null>(() => selected ?? root ?? null)
  const [pendingFocus, setPendingFocus] = useState<PendingTimelineFocus | null>(null)
  const cardBoxRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const layoutMode = useShellLayoutMode()
  const [panelSide] = usePanelSide()

  // Clear focused branch if the person is no longer in the graph (e.g. collapsed).
  useEffect(() => {
    if (focusedBranch && !records.has(focusedBranch)) setFocusedBranch(null)
  }, [focusedBranch, records])

  // Houses in view, the most members first, each with its consistent colorblind-safe mark across all 3 lenses.
  const houses = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>()
    for (const record of records.values()) {
      for (const house of record.houses) {
        counts.set(house.id, { label: house.label, count: (counts.get(house.id)?.count ?? 0) + 1 })
      }
    }
    return [...counts]
      .sort((left, right) => right[1].count - left[1].count || left[1].label.localeCompare(right[1].label))
      .map(([id, house], index) => ({ id, ...house, mark: index }))
  }, [records])

  const markOf = useMemo(() => {
    const map = new Map<string, number>()
    for (const house of houses) {
      map.set(house.id, house.mark)
    }
    // Also map house labels for skeleton islands whose houseId matches by label.
    for (const house of houses) {
      if (!map.has(house.label)) map.set(house.label, house.mark)
    }
    return map
  }, [houses])

  const lit = hovered ?? pinned
  const canSuggestDynasty = houses.length >= 2 || Boolean(officeSkeleton && officeSkeleton.islands.length >= 2)
  const activePinnedHouse = useMemo(
    () => (pinned !== null ? houses.find((house) => house.id === pinned) ?? null : null),
    [houses, pinned],
  )

  // Keep hourglass focal synced cleanly when records first load.
  const firstRecordId = useMemo(() => {
    for (const record of records.values()) {
      if (record.ruled && !record.bridging) return record.id
    }
    return records.keys().next().value ?? null
  }, [records])

  const resolvedHourglassFocal = useMemo(() => {
    if (hourglassFocalId && records.has(hourglassFocalId)) return hourglassFocalId
    if (selected && records.has(selected)) return selected
    if (root && records.has(root)) return root
    return firstRecordId
  }, [hourglassFocalId, selected, root, firstRecordId, records])

  const handleLensChange = useCallback((nextLens: AtlasLens) => {
    if (nextLens === 'hourglass') {
      const nextFocal = (selected && records.has(selected) ? selected : null)
        ?? (root && records.has(root) ? root : null)
        ?? firstRecordId
      if (nextFocal) setHourglassFocalId(nextFocal)
    }
    setLens(nextLens)
  }, [selected, root, firstRecordId, records])

  const handleFocusIsland = useCallback((island: PlacedIsland) => {
    // Switch cleanly into Timeline mode, highlight that dynasty's house once present, hydrate any
    // missing OfficeSkeleton holders via onEnsurePeople, and fit the camera onto those cards.
    setLens('timeline')

    const pinnableHouse = island.houseId && island.houseId !== 'independent' && island.houseId !== 'undated'
    const matchedHouse = pinnableHouse
      ? houses.find((house) => house.id === island.houseId || house.label === island.label)
      : undefined
    setPinned(matchedHouse ? matchedHouse.id : null)

    const focusIds = island.memberIds.length > 0
      ? island.memberIds
      : island.focusPersonId
        ? [island.focusPersonId]
        : []
    const missingIds = focusIds.filter((id) => !records.has(id))
    const needsEnsure = missingIds.length > 0 && Boolean(onEnsurePeople)
    const nextSeq = (pendingFocus?.seq ?? 0) + 1
    setPendingFocus({
      ids: focusIds,
      ...(pinnableHouse ? { houseId: island.houseId, houseLabel: island.label } : {}),
      hydrated: !needsEnsure,
      seq: nextSeq,
    })
    if (needsEnsure && onEnsurePeople) {
      void Promise.resolve(onEnsurePeople(missingIds)).finally(() => {
        setPendingFocus((current) => (current && current.seq === nextSeq ? { ...current, hydrated: true } : current))
      })
    }
  }, [houses, records, onEnsurePeople, pendingFocus?.seq])

  const handleSelectIslandPerson = useCallback((personId: string, _island: PlacedIsland) => {
    if (records.has(personId)) {
      onSelect(personId)
      return
    }
    if (onEnsurePeople) {
      void Promise.resolve(onEnsurePeople([personId])).then(() => {
        onSelect(personId)
      })
      return
    }
    onSelect(personId)
  }, [records, onEnsurePeople, onSelect])

  const handleHourglassPivot = useCallback((personId: string) => {
    if (!records.has(personId) && onEnsurePeople) {
      void Promise.resolve(onEnsurePeople([personId])).then(() => {
        setHourglassFocalId(personId)
        onSelect(personId)
      })
      return
    }
    setHourglassFocalId(personId)
    onSelect(personId)
  }, [records, onEnsurePeople, onSelect])

  const handleToggleRail = useCallback((railId: string, railMeta?: SiblingRail) => {
    if (railMeta) {
      setExpandedRailMeta((meta) => {
        const updated = new Map(meta)
        updated.set(railId, {
          memberIds: [...railMeta.visibleIds, ...railMeta.hiddenIds],
          hiddenCount: railMeta.hiddenIds.length,
        })
        return updated
      })
    }
    setExpandedRails((current) => {
      const next = new Set(current)
      if (next.has(railId)) next.delete(railId)
      else next.add(railId)
      return next
    })
  }, [])

  // Keep pointer/trackpad flows undisturbed on card open (never ripping focus off the canvas),
  // and return focus cleanly to the canvas container when a card closes.
  const rawCard = graph.phase === 'ready' && selected ? renderCard(selected, () => onSelect(null)) : null
  const hasCard = rawCard !== null && rawCard !== undefined
  const lastSelected = useRef<string | null>(null)
  useEffect(() => {
    const previous = lastSelected.current
    lastSelected.current = hasCard ? selected : null
    if (!hasCard && previous) {
      const active = document.activeElement
      if (
        active === document.body
        || active === null
        || (active instanceof Element && active.closest('.react-flow__node'))
      ) {
        containerRef.current?.focus({ preventScroll: true })
      }
    }
  }, [selected, hasCard])

  // Cascading Escape priority chain across Timeline, Hourglass, Radial Fan, and Dynasty Map:
  // open popover/dialog -> close selected person card -> clear branch filter -> clear house filter.
  // Runs in capture phase so React Flow's NodeWrapper never intercepts Escape to toggle a node back on.
  useEffect(() => {
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const hasOpenDialogOrPopover = Boolean(
        document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]'),
      )
      const target = event.target as HTMLElement | null
      const isEditableTarget = Boolean(
        target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName)),
      )
      const action = resolveLineageEscapeAction({
        hasOpenDialogOrPopover,
        isEditableTarget,
        hasSelectedCard: selected !== null,
        hasFocusedBranch: focusedBranch !== null,
        hasPinnedHouse: pinned !== null,
      })

      if (action === 'none') {
        if (
          !hasOpenDialogOrPopover
          && !isEditableTarget
          && target instanceof Element
          && containerRef.current?.contains(target)
          && target.closest('.react-flow__node')
        ) {
          event.stopPropagation()
          if (target instanceof HTMLElement) target.blur()
          containerRef.current.focus({ preventScroll: true })
        }
        return
      }

      event.preventDefault()
      event.stopPropagation()

      if (action === 'close-card') {
        if (target instanceof HTMLElement && target.closest('.react-flow__node')) target.blur()
        onSelect(null)
        containerRef.current?.focus({ preventScroll: true })
        return
      }
      if (action === 'clear-branch') {
        setFocusedBranch(null)
        return
      }
      if (action === 'clear-house') {
        setPinned(null)
        setHovered(null)
      }
    }

    window.addEventListener('keydown', handleEscape, true)
    return () => window.removeEventListener('keydown', handleEscape, true)
  }, [selected, focusedBranch, pinned, onSelect])

  const rightCardElement = hasCard ? (
    <div
      ref={cardBoxRef}
      tabIndex={-1}
      className="focus:outline-none"
    >
      {rawCard}
    </div>
  ) : null

  const clearPinnedHouse = useCallback(() => {
    setPinned(null)
    setHovered(null)
  }, [])

  const houseFilterPill = pinned !== null ? (
    <div
      role="status"
      data-house-filter={pinned}
      className="flex w-fit flex-wrap items-center gap-1.5 rounded-full bg-study-accent-soft px-3 py-1 text-style-meta text-study-accent-text shadow-sm inset-ring inset-ring-study-accent/35 backdrop-blur-sm"
    >
      {activePinnedHouse ? <HouseMark index={activePinnedHouse.mark} className="size-3 shrink-0" /> : null}
      <span>
        Highlighting <strong className="font-medium">{activePinnedHouse?.label ?? 'selected house'}</strong>
      </span>
      <span aria-hidden="true" className="text-study-accent-text/45">·</span>
      <button
        type="button"
        onClick={clearPinnedHouse}
        className="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 font-medium underline underline-offset-2 hover:bg-study-accent/15 focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        <span>Show all</span>
        <span className="text-[11px] font-normal no-underline opacity-80">(Esc)</span>
      </button>
    </div>
  ) : null

  const effectiveLens: AtlasLens = lens
  useEffect(() => {
    onLensChange?.(effectiveLens)
  }, [effectiveLens, onLensChange])

  if (graph.phase === 'failed') {
    return (
      <div role="alert" className="grid justify-items-start gap-2 px-4 py-6 sm:px-5">
        <p className="text-style-body text-study-muted">This family could not be loaded just now.</p>
        <Button tone="ghost" size="compact" onClick={graph.retry}>Try again</Button>
      </div>
    )
  }
  if (graph.phase === 'loading') {
    return <p role="status" className="px-4 py-6 text-style-body text-study-muted sm:px-5">Tracing the family…</p>
  }

  const lensSwitcher = <LensSwitcher value={lens} onChange={handleLensChange} />
  const dockCardInFlow = layoutMode === 'desktop' && hasCard
  const dockedCardColumn = dockCardInFlow ? (
    <aside
      aria-label="Person details"
      data-lineage-docked-panel="true"
      className={mergeClassNames(
        'flex h-full min-h-0 w-72 max-w-[42vw] shrink-0 flex-col overflow-y-auto overscroll-contain panel-divider bg-study-elevated xl:w-80 2xl:w-[22rem]',
        panelSide === 'left' ? 'border-r' : 'border-l',
      )}
    >
      {rightCardElement}
    </aside>
  ) : null
  const wrapWithDockedCard = (canvas: ReactNode, dataLens: AtlasLens) => (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="lineage-graph relative flex h-full min-h-96 w-full min-w-0 overflow-hidden focus:outline-none"
      data-root={root}
      data-lens={dataLens}
    >
      {panelSide === 'left' ? dockedCardColumn : null}
      <div className="relative h-full min-h-0 min-w-0 flex-1">
        {canvas}
      </div>
      {panelSide === 'right' ? dockedCardColumn : null}
    </div>
  )

  // Explicit Hourglass lens (with built-in Radial Fan toggle + click-to-pivot surfing).
  if (effectiveLens === 'hourglass') {
    if (!resolvedHourglassFocal) {
      return (
        <div ref={containerRef} tabIndex={-1} className="lineage-graph relative flex h-full min-h-96 w-full items-center justify-center focus:outline-none" data-root={root} data-lens="hourglass">
          <div className="absolute top-2 left-2 z-20">{lensSwitcher}</div>
          <p role="status" className="text-style-body text-study-muted">No people are loaded yet.</p>
        </div>
      )
    }
    return wrapWithDockedCard(
      <HourglassView
        records={records}
        focalId={resolvedHourglassFocal}
        selected={selected}
        onSelect={onSelect}
        onPivot={handleHourglassPivot}
        onEnsurePeople={onEnsurePeople}
        markOf={markOf}
        litHouse={lit}
        busy={graph.busy !== null}
        renderTopLeftToolbar={lensSwitcher}
        renderTopLeftBanner={houseFilterPill}
        renderRightCard={dockCardInFlow ? null : rightCardElement}
        hasBottomPager={hasBottomPager}
      />,
      'hourglass',
    )
  }

  // Explicit Dynasty Map lens (manual-only — never forced on zoom out).
  if (effectiveLens === 'dynasty') {
    return wrapWithDockedCard(
      <DynastyMapCanvas
        officeSkeleton={officeSkeleton}
        records={records}
        markOf={markOf}
        selected={selected}
        onClearSelection={() => onSelect(null)}
        onFocusIsland={handleFocusIsland}
        onSelectPerson={handleSelectIslandPerson}
        renderTopLeftToolbar={lensSwitcher}
        renderRightCard={dockCardInFlow ? null : rightCardElement}
        hasBottomPager={hasBottomPager}
      />,
      'dynasty',
    )
  }

  return wrapWithDockedCard(
    <ReactFlowProvider>
      <TimelineGraphCanvas
        graph={graph}
        root={root}
        selected={selected}
        onSelect={onSelect}
        onOpenHouse={onOpenHouse}
        houses={houses}
        markOf={markOf}
        pinned={pinned}
        setPinned={setPinned}
        hovered={hovered}
        setHovered={setHovered}
        focusedBranch={focusedBranch}
        setFocusedBranch={setFocusedBranch}
        layoutPreset={layoutPreset}
        setLayoutPreset={setLayoutPreset}
        expandedRails={expandedRails}
        expandedRailMeta={expandedRailMeta}
        onToggleRail={handleToggleRail}
        canSuggestDynasty={canSuggestDynasty}
        onSwitchLens={handleLensChange}
        lensSwitcher={lensSwitcher}
        houseFilterPill={houseFilterPill}
        rightCardElement={dockCardInFlow ? null : rightCardElement}
        pendingFocus={pendingFocus}
        onConsumePendingFocus={() => setPendingFocus(null)}
      />
    </ReactFlowProvider>,
    'timeline',
  )
}

interface TimelineGraphCanvasProperties {
  graph: FamilyGraph
  root?: string
  selected: string | null
  onSelect: (id: string | null) => void
  onOpenHouse?: (houseId: string) => void
  houses: readonly { id: string; label: string; count: number; mark: number }[]
  markOf: ReadonlyMap<string, number>
  pinned: string | null
  setPinned: (next: string | null | ((current: string | null) => string | null)) => void
  hovered: string | null
  setHovered: (next: string | null) => void
  focusedBranch: string | null
  setFocusedBranch: (next: string | null) => void
  layoutPreset: LayoutPreset
  setLayoutPreset: (next: LayoutPreset) => void
  expandedRails: ReadonlySet<string>
  expandedRailMeta: ReadonlyMap<string, ExpandedRailMeta>
  onToggleRail: (railId: string, railMeta?: SiblingRail) => void
  canSuggestDynasty: boolean
  onSwitchLens: (lens: AtlasLens) => void
  lensSwitcher: ReactNode
  houseFilterPill: ReactNode
  rightCardElement: ReactNode
  pendingFocus: PendingTimelineFocus | null
  onConsumePendingFocus: () => void
}

function TimelineGraphCanvas({
  graph,
  root,
  selected,
  onSelect,
  onOpenHouse,
  houses,
  markOf,
  pinned,
  setPinned,
  hovered,
  setHovered,
  focusedBranch,
  setFocusedBranch,
  layoutPreset,
  setLayoutPreset,
  expandedRails,
  expandedRailMeta,
  onToggleRail,
  canSuggestDynasty,
  onSwitchLens,
  lensSwitcher,
  houseFilterPill,
  rightCardElement,
  pendingFocus,
  onConsumePendingFocus,
}: TimelineGraphCanvasProperties) {
  const flow = useReactFlow()
  const { worldId, formatYear } = useLineageWorld()
  const { records, expand, collapseNode, collapsibleIds } = graph
  const [nodes, setNodes] = useState<TimelineFlowNode[]>([])
  const [overview, setOverview] = useState(true)
  const canvasBox = useRef<HTMLDivElement>(null)

  const lit = hovered ?? pinned
  const busy = graph.busy !== null

  const branchSet = useMemo(
    () => (focusedBranch ? branchIds(records, focusedBranch) : null),
    [focusedBranch, records],
  )

  // Phase 1/2: Off-thread ELK Sugiyama layered layout with instant frame-0 placeGraph() fallback.
  const { placed, computing: elkComputing } = useElkLayout(records, {
    preset: layoutPreset,
    expandedRails,
    enabled: true,
  })

  // Phase 1: Minnex Photos-style Elastic Peek spring & AABB collision engine tethered to ELK anchors.
  const springPlacedPeople = useMemo(
    () => placed.people.map((person) => ({
      id: person.record.id,
      x: person.x,
      y: person.y,
      width: PERSON_WIDTH,
      height: PERSON_HEIGHT,
    })),
    [placed.people],
  )
  const springLinks = useMemo(
    () => placed.links.map((link) => ({ from: link.from, to: link.to, kind: link.kind })),
    [placed.links],
  )
  const springUnions = useMemo(
    () => placed.unions.map((union) => ({
      id: union.id,
      x: union.x,
      y: union.y,
      partners: union.partners,
      inline: union.inline,
    })),
    [placed.unions],
  )

  const spring = useSpringGraph({
    placedPeople: springPlacedPeople,
    links: springLinks,
    unions: springUnions,
    bloomOrigin: graph.lastBloom,
  })

  const unionById = useMemo(
    () => new Map<string, GraphUnion>(placed.unions.map((union) => [union.id, union])),
    [placed.unions],
  )
  const unionPartners = useMemo(
    () => new Map(placed.unions.map((union) => [union.id, union.partners])),
    [placed.unions],
  )

  // Keyboard shortcut Cmd+Shift+L / Ctrl+Shift+L springs all pinned cards cleanly back home.
  useEffect(() => {
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        spring.tidy()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [spring])

  const handleSelectPreset = useCallback((nextPreset: LayoutPreset) => {
    setLayoutPreset(nextPreset)
    spring.tidy()
  }, [setLayoutPreset, spring])

  // Build React Flow nodes from ELK layout + live spring positions (era bands, shelf, people, unions, rails).
  useEffect(() => {
    const dim = (id: string) => {
      if (branchSet && !branchSet.has(id)) return true
      if (lit !== null && !(records.get(id)?.houses.some((house) => house.id === lit) ?? false)) return true
      return false
    }

    const eraWidth = Math.max(PERSON_WIDTH, placed.width) + ERA_LEFT_GUTTER + 48
    const shelfWidth = Math.max(PERSON_WIDTH, placed.width)

    setNodes((current) => {
      const known = new Map(current.map((node) => [node.id, node]))

      const eraNodes: EraSwimlaneFlowNode[] = (placed.eraBands ?? []).map((band, index) => {
        const existing = known.get(band.id) as EraSwimlaneFlowNode | undefined
        const displayBand = worldId !== 'earth'
          ? {
              ...band,
              label: reignText({ start: { year: band.startYear }, end: { year: band.endYear } }, formatYear) ?? band.label,
            }
          : band
        return {
          ...(existing ?? {}),
          id: band.id,
          type: 'era',
          position: { x: -ERA_LEFT_GUTTER, y: band.y },
          initialWidth: eraWidth,
          initialHeight: band.height,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'none' },
          zIndex: -10,
          data: { band: displayBand, width: eraWidth, index },
        }
      })

      const shelfNodes: ShelfFlowNode[] = placed.undatedY !== undefined
        ? [{
            ...((known.get('__undated-shelf__') as ShelfFlowNode | undefined) ?? {}),
            id: '__undated-shelf__',
            type: 'shelf',
            position: { x: 0, y: placed.undatedY - 36 },
            initialWidth: shelfWidth,
            initialHeight: 28,
            draggable: false,
            selectable: false,
            focusable: false,
            style: { pointerEvents: 'none' },
            zIndex: -5,
            data: { label: 'Undated', width: shelfWidth },
          }]
        : []

      const collapsedRailIds = new Set<string>()
      const railNodes: SiblingRailFlowNode[] = (placed.siblingRails ?? []).map((rail) => {
        collapsedRailIds.add(rail.id)
        const existing = known.get(rail.id) as SiblingRailFlowNode | undefined
        return {
          ...(existing ?? {}),
          id: rail.id,
          type: 'rail',
          position: { x: rail.x, y: rail.y },
          initialWidth: RAIL_CHIP_WIDTH,
          initialHeight: PERSON_HEIGHT,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'all' },
          zIndex: 12,
          data: {
            railId: rail.id,
            hiddenCount: rail.hiddenIds.length,
            expanded: false,
            onToggle: () => onToggleRail(rail.id, rail),
          },
        }
      })

      // Render "Show fewer" collapse pills beside expanded sibling rails so users can fold them back cleanly.
      if (expandedRails.size > 0) {
        const placedById = new Map(placed.people.map((person) => [person.record.id, person]))
        for (const railId of expandedRails) {
          if (collapsedRailIds.has(railId)) continue
          const meta = expandedRailMeta.get(railId)
          if (!meta) continue
          const visibleMembers = meta.memberIds
            .map((id) => placedById.get(id))
            .filter((person): person is GraphPerson => person !== undefined)
          if (visibleMembers.length === 0) continue
          const rightmost = visibleMembers.reduce((best, curr) => (curr.x > best.x ? curr : best))
          const livePos = spring.positions.get(rightmost.record.id) ?? { x: rightmost.x, y: rightmost.y }
          let collapseX = livePos.x + PERSON_WIDTH + 24
          for (const card of placed.people) {
            const cardPos = spring.positions.get(card.record.id) ?? { x: card.x, y: card.y }
            if (Math.abs(cardPos.y - livePos.y) < PERSON_HEIGHT && cardPos.x + PERSON_WIDTH + 8 > collapseX && cardPos.x < collapseX + RAIL_CHIP_WIDTH + 8) {
              collapseX = cardPos.x + PERSON_WIDTH + 24
            }
          }
          const collapseId = `${railId}|collapse`
          const existing = known.get(collapseId) as SiblingRailFlowNode | undefined
          railNodes.push({
            ...(existing ?? {}),
            id: collapseId,
            type: 'rail',
            position: { x: collapseX, y: livePos.y },
            initialWidth: RAIL_CHIP_WIDTH,
            initialHeight: PERSON_HEIGHT,
            draggable: false,
            selectable: false,
            focusable: false,
            style: { pointerEvents: 'all' },
            zIndex: 12,
            data: {
              railId,
              hiddenCount: meta.hiddenCount,
              expanded: true,
              onToggle: () => onToggleRail(railId),
            },
          })
        }
      }

      const peopleNodes: PersonFlowNode[] = placed.people.map((person) => {
        const existing = known.get(person.record.id) as PersonFlowNode | undefined
        const livePos = spring.positions.get(person.record.id) ?? { x: person.x, y: person.y }
        return {
          ...(existing ?? {}),
          id: person.record.id,
          type: 'person',
          position: livePos,
          initialWidth: PERSON_WIDTH,
          initialHeight: PERSON_HEIGHT,
          selected: selected === person.record.id,
          zIndex: spring.dragTether?.id === person.record.id ? 30 : 10,
          data: {
            person,
            mark: person.record.houses[0] ? markOf.get(person.record.houses[0].id) ?? null : null,
            dim: dim(person.record.id),
            busy,
            canCollapse: collapsibleIds.has(person.record.id),
            isPinned: spring.pinnedIds.has(person.record.id),
            isDragging: spring.dragTether?.id === person.record.id,
            onExpand: expand,
            onCollapseNode: collapseNode,
            onUnpin: spring.unpinNode,
          },
          ariaLabel: `${person.record.label}${person.record.bridging ? ', connecting relative' : person.record.ruled ? ', held office' : ''}`,
        }
      })

      const unionNodes: UnionFlowNode[] = placed.unions.map((union) => {
        const existing = known.get(union.id) as UnionFlowNode | undefined
        const livePos = spring.unionPositions.get(union.id) ?? { x: union.x, y: union.y }
        const firstPartner = records.get(union.partners[0])
        const partnerMark = firstPartner?.houses[0] ? (markOf.get(firstPartner.houses[0].id) ?? null) : null
        const unionDim = union.inline ? UNION_SIZE + 2 : 10
        return {
          ...(existing ?? {}),
          id: union.id,
          type: 'union',
          position: livePos,
          initialWidth: unionDim,
          initialHeight: unionDim,
          draggable: false,
          selectable: false,
          focusable: false,
          style: { pointerEvents: 'none' },
          zIndex: 15,
          data: {
            dim: union.partners.every((id) => dim(id)),
            inline: Boolean(union.inline),
            accent: partnerMark !== null ? houseColour(partnerMark) : null,
          },
        }
      })

      return [...eraNodes, ...shelfNodes, ...peopleNodes, ...unionNodes, ...railNodes]
    })
  }, [
    placed,
    spring.positions,
    spring.unionPositions,
    spring.pinnedIds,
    spring.dragTether,
    spring.unpinNode,
    selected,
    lit,
    branchSet,
    markOf,
    busy,
    collapsibleIds,
    expand,
    collapseNode,
    records,
    expandedRails,
    expandedRailMeta,
    onToggleRail,
  ])

  const personHomeById = useMemo(
    () => new Map(placed.people.map((person) => [person.record.id, person])),
    [placed.people],
  )

  const edges = useMemo<Edge[]>(() => placed.links.map((link) => {
    const sibling = link.kind === 'sibling'
    const couple = link.kind === 'couple'
    const sharedMark = link.kind === 'descent' ? sharedHouseMark(link, unionPartners, records, markOf) : null
    const branchDim = branchSet !== null && !linkInSet(link, unionPartners, branchSet)
    const houseDim = lit !== null && !linkLit(link, unionPartners, records, lit)
    const stroke = sharedMark !== null
      ? houseEdgeColour(sharedMark)
      : 'color-mix(in srgb, var(--color-study-ink) 42%, transparent)'

    let sourceHandle = sibling ? 'r' : 'b'
    let targetHandle = sibling ? 'l' : 't'
    let edgeType: string = sibling ? 'straight' : couple ? 'default' : 'routed'

    if (couple) {
      const targetUnion = unionById.get(link.to)
      if (targetUnion?.inline) {
        const homePerson = personHomeById.get(link.from)
        const personPos = spring.positions.get(link.from) ?? (homePerson ? { x: homePerson.x, y: homePerson.y } : null)
        const unionPos = spring.unionPositions.get(targetUnion.id) ?? { x: targetUnion.x, y: targetUnion.y }
        if (personPos) {
          const isLeft = personPos.x + PERSON_WIDTH / 2 <= unionPos.x + UNION_SIZE / 2
          sourceHandle = isLeft ? 'r' : 'ls'
          targetHandle = isLeft ? 'l' : 'r'
        }
      }
    }

    return {
      id: link.id,
      source: link.from,
      target: link.to,
      sourceHandle,
      targetHandle,
      type: edgeType,
      data: { channelY: link.channelY, routePoints: link.routePoints },
      selectable: false,
      focusable: false,
      // Debated and adoptive ties are dashed with an understated micro-label.
      ...(link.debated || link.adopted
        ? {
            label: link.debated && link.adopted ? 'adopted · debated' : link.adopted ? 'adopted' : 'debated',
            labelStyle: { fontSize: 10, fill: 'var(--color-study-muted)' },
            labelBgStyle: { fill: 'var(--color-study-elevated)', fillOpacity: 0.92 },
            labelBgPadding: [4, 2] as [number, number],
            labelBgBorderRadius: 4,
          }
        : {}),
      style: {
        stroke,
        strokeWidth: sharedMark !== null ? 1.75 : link.kind === 'descent' ? 1.5 : 1.25,
        ...(link.debated || link.adopted || sibling
          ? { strokeDasharray: link.adopted ? '6 4' : link.debated ? '5 4' : '2 3' }
          : {}),
        opacity: branchDim || houseDim ? 0.14 : 1,
      },
    }
  }), [placed.links, unionById, unionPartners, personHomeById, spring.positions, spring.unionPositions, records, markOf, lit, branchSet])

  const fitNodes = useCallback((ids: readonly string[], options?: { minZoom?: number; maxZoom?: number; duration?: number }) => {
    const duration = options?.duration ?? (reducedMotion() ? 0 : 320)
    const personIds = ids.length > 0
      ? ids
      : placed.people.map((person) => person.record.id)
    if (personIds.length === 0) {
      void flow.fitView({ padding: 0.16, maxZoom: options?.maxZoom ?? 0.9, duration })
      return
    }
    void flow.fitView({
      nodes: personIds.map((id) => ({ id })),
      padding: 0.18,
      minZoom: options?.minZoom,
      maxZoom: options?.maxZoom ?? 0.9,
      duration,
    })
  }, [flow, placed.people])

  // Pin/unpin a house and immediately focus the camera on its members.
  const togglePinHouse = useCallback((houseId: string | null) => {
    setPinned((current) => {
      const next = current === houseId ? null : houseId
      if (next) {
        const members = [...records.values()]
          .filter((record) => record.houses.some((house) => house.id === next))
          .map((record) => record.id)
        if (members.length > 0) fitNodes(members, { minZoom: MIN_INITIAL_ZOOM, maxZoom: 0.92 })
      }
      return next
    })
  }, [records, fitNodes, setPinned])

  const focusSelectedBranch = useCallback(() => {
    if (!selected || !records.has(selected)) return
    setFocusedBranch(selected)
    const ids = [...branchIds(records, selected)]
    if (ids.length > 0) fitNodes(ids, { minZoom: MIN_INITIAL_ZOOM, maxZoom: 0.92 })
  }, [selected, records, fitNodes, setFocusedBranch])

  const clearFocusedBranch = useCallback(() => {
    setFocusedBranch(null)
  }, [setFocusedBranch])

  // Consume Focus-to-Bloom camera request from Dynasty Map once target people are drawn.
  const bloomTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(bloomTimerRef.current), [])
  useEffect(() => {
    if (!pendingFocus) return
    const drawnIds = new Set(nodes.filter((node) => node.type === 'person').map((node) => node.id))
    if (drawnIds.size === 0) return

    const matchingDrawn = pendingFocus.ids.filter((id) => drawnIds.has(id))
    const allLoaded = pendingFocus.ids.length > 0 && pendingFocus.ids.every((id) => records.has(id))
    const done = pendingFocus.hydrated || allLoaded

    // Resolve house pin by ID, label, or dominant house among loaded dynasty members (never an unmatched ID).
    if (pendingFocus.houseId || pendingFocus.houseLabel) {
      const match = houses.find(
        (house) => house.id === pendingFocus.houseId || house.label === pendingFocus.houseLabel,
      )
      if (match) {
        setPinned(match.id)
      } else if (done && matchingDrawn.length > 0) {
        const counts = new Map<string, number>()
        for (const id of matchingDrawn) {
          for (const h of records.get(id)?.houses ?? []) {
            counts.set(h.id, (counts.get(h.id) ?? 0) + 1)
          }
        }
        const topHouseId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
        if (topHouseId && houses.some((house) => house.id === topHouseId)) setPinned(topHouseId)
      }
    }

    if (matchingDrawn.length === 0) {
      if (done) onConsumePendingFocus()
      return
    }
    if (done || matchingDrawn.length >= Math.min(4, pendingFocus.ids.length)) {
      window.clearTimeout(bloomTimerRef.current)
      bloomTimerRef.current = window.setTimeout(() => {
        userMoved.current = true
        handled.current = graph.fit.request
        fitNodes(matchingDrawn, { minZoom: MIN_INITIAL_ZOOM, maxZoom: 0.92 })
        if (done) onConsumePendingFocus()
      }, 60)
    }
  }, [pendingFocus, nodes, records, houses, graph.fit.request, setPinned, fitNodes, onConsumePendingFocus])

  // Pick a readable initial focus when fitting the whole canvas would collapse zoom below MIN_INITIAL_ZOOM.
  const initialReadableIds = useCallback((personNodes: readonly Node[]): string[] | null => {
    if (personNodes.length === 0) return null
    if (selected && personNodes.some((node) => node.id === selected)) return [selected]
    const rect = canvasBox.current?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0 && placed.width > 0 && placed.height > 0) {
      const fitAllZoom = Math.min(rect.width / (placed.width * 1.24), rect.height / (placed.height * 1.24))
      if (fitAllZoom >= MIN_INITIAL_ZOOM) return null
    }
    const sorted = [...personNodes].sort((left, right) => left.position.y - right.position.y || left.position.x - right.position.x)
    const topY = sorted[0].position.y
    const topBand = sorted.filter((node) => node.position.y <= topY + (PERSON_HEIGHT + 78) * 3)
    return (topBand.length > 0 ? topBand : sorted).slice(0, 10).map((node) => node.id)
  }, [selected, placed.width, placed.height])

  // Camera management: readable default zoom floor (>= 0.65), centered on root or selected person
  // or earliest dynasty, with Fit all available anytime.
  const userMoved = useRef(false)
  useEffect(() => {
    userMoved.current = false
  }, [root])
  useEffect(() => {
    if (userMoved.current || pendingFocus || !root) return
    const person = nodes.find((node) => node.id === root && node.type === 'person')
    if (!person) return
    void flow.setCenter(person.position.x + PERSON_WIDTH / 2, person.position.y + PERSON_HEIGHT / 2 + 90, { zoom: 0.8, duration: 0 })
  }, [nodes, root, flow, pendingFocus])

  const handled = useRef<number | null>(null)
  const fitTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(fitTimer.current), [])
  useEffect(() => {
    if (pendingFocus) return
    const personNodes = nodes.filter((node) => node.type === 'person')
    if (personNodes.length === 0 || handled.current === graph.fit.request) return
    const isInitial = handled.current === null
    if (isInitial && root && records.has(root)) {
      handled.current = graph.fit.request
      return
    }
    const asked: FitTarget = isInitial ? 'all' : graph.fit.target
    if (root && asked !== 'all' && asked.length === 1 && asked[0] === root) {
      handled.current = graph.fit.request
      return
    }
    const wanted = asked === 'all' ? [] : asked.filter((id) => records.has(id))
    const drawn = new Set(personNodes.map((node) => node.id))
    if (!wanted.every((id) => drawn.has(id))) return
    handled.current = graph.fit.request
    window.clearTimeout(fitTimer.current)
    fitTimer.current = window.setTimeout(() => {
      if (isInitial) {
        const readableIds = initialReadableIds(personNodes)
        if (readableIds && readableIds.length === 1) {
          const target = personNodes.find((node) => node.id === readableIds[0])
          if (target) {
            void flow.setCenter(target.position.x + PERSON_WIDTH / 2, target.position.y + PERSON_HEIGHT / 2 + 40, { zoom: 0.82, duration: 0 })
            return
          }
        }
        if (readableIds && readableIds.length > 0) {
          void flow.fitView({ nodes: readableIds.map((id) => ({ id })), padding: 0.18, minZoom: MIN_INITIAL_ZOOM, maxZoom: 0.88, duration: 0 })
          return
        }
        void flow.fitView({ nodes: personNodes.map((node) => ({ id: node.id })), padding: 0.16, minZoom: MIN_INITIAL_ZOOM, maxZoom: 0.9, duration: 0 })
        return
      }
      userMoved.current = true
      const targetNodes = wanted.length > 0 ? wanted : personNodes.map((node) => node.id)
      void flow.fitView({
        nodes: targetNodes.map((id) => ({ id })),
        padding: 0.18,
        maxZoom: 0.9,
        duration: reducedMotion() ? 0 : 350,
      })
    }, 60)
  }, [nodes, graph.fit, flow, root, records, initialReadableIds, pendingFocus])

  const onNodesChange = useCallback((changes: NodeChange<TimelineFlowNode>[]) => {
    const isPersonId = (id: string) =>
      !unionPartners.has(id)
      && id !== '__undated-shelf__'
      && !id.startsWith('era|')
      && !id.startsWith('rail|')

    const chosen = changes.find((change) => change.type === 'select' && change.selected && isPersonId(change.id))
    if (chosen?.type === 'select') onSelect(chosen.id)
    // Escape on a selected card unselects it, which closes its card.
    else if (selected && changes.some((change) => change.type === 'select' && !change.selected && change.id === selected)) {
      onSelect(null)
    }

    // Apply dimension/internal changes only; positions are governed cleanly by useSpringGraph.
    const nonSelectOrPos = changes.filter((change) => change.type !== 'select' && change.type !== 'position')
    if (nonSelectOrPos.length > 0) {
      setNodes((current) => applyNodeChanges(nonSelectOrPos, current))
    }
  }, [onSelect, selected, unionPartners])

  // Elastic Peek drag handlers feeding live pointer coordinates into useSpringGraph.
  const handleNodeDragStart: OnNodeDrag<TimelineFlowNode> = useCallback((_event, node) => {
    if (node.type !== 'person') return
    spring.onDragStart(node.id, node.position)
  }, [spring])

  const handleNodeDrag: OnNodeDrag<TimelineFlowNode> = useCallback((_event, node) => {
    if (node.type !== 'person') return
    spring.onDrag(node.id, node.position)
  }, [spring])

  const handleNodeDragStop: OnNodeDrag<TimelineFlowNode> = useCallback((event, node) => {
    if (node.type !== 'person') return
    const altKey = Boolean((event as unknown as ReactMouseEvent).altKey)
    spring.onDragStop(node.id, node.position, { pin: altKey })
  }, [spring])

  const handleMoveEnd = useCallback((event: MouseEvent | TouchEvent | null) => {
    if (!event) return
    userMoved.current = true
  }, [])

  const { pager, progress, problem, restFailed } = graph
  const pagerOpen = pager !== null && pager.loaded < pager.total
  const focusedRecord = focusedBranch ? records.get(focusedBranch) : null
  const hasCard = rightCardElement !== null && rightCardElement !== undefined
  const focusTargetId = selected ?? root ?? null

  return (
    <div ref={canvasBox} className="relative h-full min-h-96 w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onPaneClick={() => onSelect(null)}
        onMoveStart={(event) => { if (event) userMoved.current = true }}
        onMoveEnd={handleMoveEnd}
        minZoom={0.08}
        maxZoom={2}
        nodesConnectable={false}
        elementsSelectable
        selectNodesOnDrag={false}
        onlyRenderVisibleElements={records.size > 150}
        proOptions={{ hideAttribution: true }}
        aria-label="Family graph. Drag a card to peek elastically or hold Option to pin it, scroll or pinch to zoom, and select a person for their card."
      >
        <Background gap={24} />
        <DragTetherOverlay tether={spring.dragTether} />

        <Controls showInteractive={false} position="bottom-left">
          <ControlButton
            onClick={() => setOverview((value) => !value)}
            aria-pressed={overview}
            title={overview ? 'Hide the overview' : 'Show the overview'}
            aria-label={overview ? 'Hide the overview' : 'Show the overview'}
          >
            <Squares2X2Icon aria-hidden="true" className="size-4 fill-current" />
          </ControlButton>
        </Controls>

        <Panel position="bottom-left" className="!mb-3.5 !ml-14 flex items-center gap-2">
          <ZoomReadout />
          <ZoomOutDynastySuggestion
            canOpen={canSuggestDynasty}
            onOpen={() => onSwitchLens('dynasty')}
          />
        </Panel>

        {overview ? (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            ariaLabel="Overview of the whole family graph"
            nodeColor={(node) => (node.type === 'person' ? nodeColour(node as PersonFlowNode) : 'transparent')}
            nodeStrokeWidth={2}
            style={{ width: 150, height: 96, opacity: 0.92 }}
            className="!hidden sm:!block"
          />
        ) : null}

        {spring.dragTether ? (
          <Panel position="top-center" className="!mt-2 pointer-events-none">
            <div className="rounded-full bg-study-accent-soft px-3 py-1 text-[11.5px] font-medium text-study-accent-text shadow-md inset-ring inset-ring-study-accent/35 backdrop-blur-sm">
              Release to spring back · Hold ⌥ Option to pin
            </div>
          </Panel>
        ) : null}

        <Panel
          position="top-left"
          className={mergeClassNames('!m-2 grid max-w-[calc(100%-1rem)] gap-1.5', hasCard && 'sm:max-w-[calc(100%-25.5rem)]')}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {lensSwitcher}

            <div
              role="toolbar"
              aria-label="Graph controls"
              className="flex flex-wrap items-center gap-1 rounded-xl bg-study-elevated/95 p-1 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm"
            >
              <ExpansionCapsule graph={graph} focusTargetId={focusTargetId} busy={busy} />

              <span aria-hidden="true" className="hidden h-4 w-px bg-study-ink/12 sm:block" />

              <Button
                tone={spring.pinnedCount > 0 ? 'secondary' : 'ghost'}
                size="compact"
                title="Spring all pinned cards cleanly back home (⌘⇧L)"
                onClick={spring.tidy}
                className={mergeClassNames(
                  spring.pinnedCount > 0 && 'bg-study-accent-soft text-study-accent-text inset-ring-study-accent/35',
                )}
              >
                <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                <span>
                  {spring.pinnedCount > 0
                    ? `Tidy (${spring.pinnedCount} pinned)`
                    : 'Tidy'}
                </span>
              </Button>

              <AutoOrganizeMenu
                preset={layoutPreset}
                computing={elkComputing}
                onSelectPreset={handleSelectPreset}
              />

              {selected && records.has(selected) && focusedBranch !== selected ? (
                <Button tone="ghost" size="compact" onClick={focusSelectedBranch}>
                  <FunnelIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                  Focus branch
                </Button>
              ) : null}

              <Button tone="ghost" size="compact" onClick={() => fitNodes([], { maxZoom: 0.9 })}>
                <ViewfinderCircleIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                Fit all
              </Button>
            </div>
          </div>

          {focusedRecord ? (
            <div role="status" className="flex w-fit flex-wrap items-center gap-2 rounded-full bg-study-accent-soft px-3 py-1 text-style-meta text-study-accent-text shadow-sm inset-ring inset-ring-study-accent/35 backdrop-blur-sm">
              <span>Showing branch of <strong className="font-medium">{focusedRecord.label}</strong></span>
              <button
                type="button"
                onClick={clearFocusedBranch}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 font-medium underline underline-offset-2 hover:bg-study-accent/15 focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                <span>Show all</span>
                <span className="text-[11px] font-normal no-underline opacity-80">(Esc)</span>
              </button>
            </div>
          ) : null}

          {houseFilterPill}

          <HouseKey houses={houses} pinned={pinned} onPin={togglePinHouse} onHover={setHovered} onOpen={onOpenHouse} />
        </Panel>

        {hasCard ? (
          <Panel position="top-right" className="!m-2 max-h-[calc(100%-1rem)] w-[min(24rem,calc(100%-1rem))] overflow-y-auto overscroll-contain rounded-xl bg-study-elevated shadow-lg inset-ring inset-ring-study-ink/12">
            {rightCardElement}
          </Panel>
        ) : null}

        {progress || restFailed || pagerOpen || problem ? (
          <Panel position="bottom-center" className="!mb-3 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-2 rounded-full bg-study-elevated px-3 py-1.5 text-style-meta text-study-text shadow-md inset-ring inset-ring-study-ink/12">
            <FamilyLoadingNotes graph={graph} />
          </Panel>
        ) : null}
      </ReactFlow>
    </div>
  )
}

/** What is still loading or could not load, and the pager: the same words over the graph and the list. */
export function FamilyLoadingNotes({ graph }: { graph: FamilyGraph }) {
  const { pager, progress, problem, restFailed } = graph
  return (
    <>
      {progress ? <span role="status">Loading more of the family: {progress.done.toLocaleString('en-US')} of {progress.total.toLocaleString('en-US')}</span> : null}
      {restFailed ? (
        <span role="alert" className="flex flex-wrap items-center gap-2">
          Some of this family could not be loaded just now.
          <Button tone="ghost" size="compact" onClick={graph.retryRest}>Try again</Button>
        </span>
      ) : null}
      {pager && pager.loaded < pager.total ? (
        <>
          <span role="status">Showing {pager.loaded.toLocaleString('en-US')} of {pager.total.toLocaleString('en-US')}</span>
          <Button size="compact" disabled={graph.busy === 'pager'} onClick={graph.showMore}>Show {Math.min(40, pager.total - pager.loaded)} more</Button>
        </>
      ) : null}
      {problem ? <span role="alert">{problem}</span> : null}
    </>
  )
}

function linkLit(link: GraphLink, unions: ReadonlyMap<string, readonly [string, string]>, records: ReadonlyMap<string, TreeRecord>, house: string) {
  const member = (id: string): boolean => {
    const partners = unions.get(id)
    return partners ? partners.some((partner) => member(partner)) : records.get(id)?.houses.some((candidate) => candidate.id === house) ?? false
  }
  return member(link.from) && member(link.to)
}

function linkInSet(link: GraphLink, unions: ReadonlyMap<string, readonly [string, string]>, set: ReadonlySet<string>) {
  const member = (id: string): boolean => {
    const partners = unions.get(id)
    return partners ? partners.some((partner) => set.has(partner)) : set.has(id)
  }
  return member(link.from) && member(link.to)
}

function sharedHouseMark(
  link: GraphLink,
  unions: ReadonlyMap<string, readonly [string, string]>,
  records: ReadonlyMap<string, TreeRecord>,
  markOf: ReadonlyMap<string, number>,
): number | null {
  const target = records.get(link.to)
  if (!target || target.houses.length === 0) return null
  const sources = unions.get(link.from) ?? [link.from]
  const sourceHouses = new Set(sources.flatMap((id) => records.get(id)?.houses.map((house) => house.id) ?? []))
  for (const house of target.houses) {
    if (sourceHouses.has(house.id)) return markOf.get(house.id) ?? null
  }
  return null
}

const nodeColour = (node: PersonFlowNode) => (node.data.mark !== null ? houseColour(node.data.mark) : 'var(--color-study-muted)')

// Compact inline horizontal House legend strip: expanded by default when <= 6 houses, collapsible
// toggle when > 6. Clicking a house focuses/isolates its members and frames them in view.
function HouseKey({
  houses,
  pinned,
  onPin,
  onHover,
  onOpen,
}: {
  houses: readonly { id: string; label: string; count: number; mark: number }[]
  pinned: string | null
  onPin: (id: string | null) => void
  onHover: (id: string | null) => void
  onOpen?: (id: string) => void
}) {
  const collapsible = houses.length > INLINE_HOUSE_LIMIT
  const [open, setOpen] = useState(!collapsible)
  useEffect(() => {
    setOpen(houses.length <= INLINE_HOUSE_LIMIT)
  }, [houses.length])

  if (houses.length === 0) return null
  const active = houses.find((house) => house.id === pinned)
  const hoverWith = (id: string) => (event: PointerEvent) => onHover(event.pointerType === 'mouse' ? id : null)

  return (
    <div className="grid gap-1 rounded-xl bg-study-elevated/95 p-1.5 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm">
      {collapsible ? (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex min-h-7 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-style-meta font-medium text-study-text hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            {active ? <HouseMark index={active.mark} /> : null}
            <span className="min-w-0 truncate">{active ? `${active.label} (${active.count})` : `Houses (${houses.length})`}</span>
            {open ? <ChevronUpIcon aria-hidden="true" className="ml-auto size-4 shrink-0 fill-current" /> : <ChevronDownIcon aria-hidden="true" className="ml-auto size-4 shrink-0 fill-current" />}
          </button>
          {active ? (
            <button
              type="button"
              aria-label={`Clear ${active.label} filter`}
              onClick={() => onPin(null)}
              className="flex size-7 items-center justify-center rounded-md text-study-muted hover:bg-study-ink/5 hover:text-study-text focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <XMarkIcon aria-hidden="true" className="size-3.5 fill-current" />
            </button>
          ) : null}
        </div>
      ) : null}
      {open ? (
        <ul
          role="list"
          aria-label="Houses in view"
          className={mergeClassNames('flex flex-wrap items-center gap-1', collapsible && 'max-h-48 overflow-y-auto pt-0.5')}
          onPointerLeave={() => onHover(null)}
        >
          {houses.map((house) => {
            const isPinned = pinned === house.id
            const colour = houseColour(house.mark)
            return (
              <li
                key={house.id}
                className="flex items-center"
                onPointerEnter={hoverWith(house.id)}
                onPointerLeave={() => onHover(null)}
                onPointerCancel={() => onHover(null)}
                onFocus={(event) => onHover(event.target.matches(':focus-visible') ? house.id : null)}
                onBlur={() => onHover(null)}
              >
                <button
                  type="button"
                  aria-pressed={isPinned}
                  onClick={() => {
                    onPin(house.id)
                    if (collapsible) setOpen(false)
                  }}
                  style={isPinned ? { backgroundColor: houseTint(house.mark), boxShadow: `inset 0 0 0 1.5px ${colour}` } : undefined}
                  className={mergeClassNames(
                    'flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-left text-style-meta text-study-text transition-colors hover:bg-study-ink/6 focus-visible:outline-2 focus-visible:outline-study-accent',
                    !isPinned && 'inset-ring inset-ring-study-ink/12',
                  )}
                >
                  <HouseMark index={house.mark} />
                  <span className="max-w-36 truncate">{house.label}</span>
                  <span className="tabular-nums text-study-muted">{house.count}</span>
                </button>
                {isPinned && onOpen ? (
                  <Button tone="ghost" size="compact" aria-label={`Open the house of ${house.label}`} onClick={() => onOpen(house.id)}>
                    Open
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
