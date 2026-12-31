import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { ArrowUpRightIcon } from '@heroicons/react/16/solid'
import type { MouseEvent } from 'react'

import type { PlacedIsland, PlacedIslandBridge } from '../../domain/lineage-islands'
import type { DynastyIslandRuler } from '../../resources/lineage-api'
import { formatHistoricalYear } from '../atlas/world/year-format'
import { mergeClassNames } from '../merge-class-names'
import { useLineageWorld } from './calendar-context'
import { HouseMark, houseColour, houseTint } from './HouseMark'

export const DYNASTY_ISLAND_DRAG_HANDLE = '.dynasty-island-drag-handle'

export interface DynastyIslandNodeData extends Record<string, unknown> {
  island: PlacedIsland
  dim?: boolean
  highlighted?: boolean
  onFocusIsland: (island: PlacedIsland) => void
  onSelectPerson?: (personId: string, island: PlacedIsland) => void
}

export type DynastyIslandFlowNode = Node<DynastyIslandNodeData, 'dynasty-island'>

export interface DynastyBridgeEdgeData extends Record<string, unknown> {
  bridge: PlacedIslandBridge
  dim?: boolean
  color?: string
}

export type DynastyBridgeFlowEdge = Edge<DynastyBridgeEdgeData, 'dynasty-bridge'>

const HANDLE_CLASS = '!pointer-events-none !size-1.5 !min-h-0 !min-w-0 !border-0 !bg-transparent'
const DIMMED_OPACITY = 0.28

function formatIslandSpan(
  island: Pick<PlacedIsland, 'startYear' | 'endYear' | 'ongoing'>,
  formatYear: (year: number) => string = formatHistoricalYear,
  isCustomWorld = false,
): string {
  const { startYear, endYear, ongoing } = island
  if (startYear === undefined && endYear === undefined) return 'Dates unrecorded'
  if (startYear !== undefined && ongoing) {
    return `${isCustomWorld || startYear <= 0 ? formatYear(startYear) : String(startYear)}–present`
  }
  if (startYear !== undefined && endYear !== undefined) {
    if (startYear === endYear) return formatYear(startYear)
    const startText = formatYear(startYear)
    const endText = formatYear(endYear)
    const startSpace = startText.lastIndexOf(' ')
    const endSpace = endText.lastIndexOf(' ')
    if (startSpace > 0 && endSpace > 0 && startText.slice(startSpace) === endText.slice(endSpace)) {
      return `${startText.slice(0, startSpace)}–${endText}`
    }
    return `${startText}–${endText}`
  }
  if (startYear !== undefined) return `from ${formatYear(startYear)}`
  return endYear !== undefined ? `until ${formatYear(endYear)}` : 'Dates unrecorded'
}

function formatRulerYears(
  ruler: DynastyIslandRuler,
  isMonarchIsland: boolean,
  islandOngoing?: boolean,
  formatYear: (year: number) => string = formatHistoricalYear,
  isCustomWorld = false,
): string | null {
  const prefix = isMonarchIsland ? 'r. ' : ''
  if (ruler.start !== undefined && ruler.end !== undefined) {
    if (ruler.start === ruler.end) return `${prefix}${formatYear(ruler.start)}`
    if (isCustomWorld) {
      const s = formatYear(ruler.start)
      const e = formatYear(ruler.end)
      const sSpace = s.lastIndexOf(' ')
      const eSpace = e.lastIndexOf(' ')
      if (sSpace > 0 && eSpace > 0 && s.slice(sSpace) === e.slice(eSpace)) {
        return `${prefix}${s.slice(0, sSpace)}–${e}`
      }
      return `${prefix}${s}–${e}`
    }
    const s = ruler.start <= 0 ? formatYear(ruler.start) : String(ruler.start)
    const e = ruler.end <= 0 ? formatYear(ruler.end) : String(ruler.end)
    return `${prefix}${s}–${e}`
  }
  if (ruler.start !== undefined) {
    if (islandOngoing && (isCustomWorld || ruler.start >= 1950)) return `${prefix}${isCustomWorld ? formatYear(ruler.start) : ruler.start}–present`
    return `${prefix}from ${formatYear(ruler.start)}`
  }
  if (ruler.end !== undefined) return `${prefix}until ${formatYear(ruler.end)}`
  return null
}

function formatCountBadge(island: Pick<PlacedIsland, 'monarchCount' | 'memberCount'>): string {
  if (island.monarchCount > 0 && island.memberCount > island.monarchCount) {
    const kin = island.memberCount - island.monarchCount
    return `${island.monarchCount.toLocaleString('en-US')} ${island.monarchCount === 1 ? 'monarch' : 'monarchs'} · ${kin.toLocaleString('en-US')} kin`
  }
  if (island.monarchCount > 0) {
    return `${island.monarchCount.toLocaleString('en-US')} ${island.monarchCount === 1 ? 'monarch' : 'monarchs'}`
  }
  return `${island.memberCount.toLocaleString('en-US')} ${island.memberCount === 1 ? 'member' : 'members'}`
}

/**
 * Custom React Flow parchment Dynasty Island node matching Study's warm editorial + HouseMark
 * visual system: draggable header grip, tinted hull, left accent bar, chronological span, count
 * badge, up to 4 clickable ruler/member chips, Focus-to-Bloom action, and 4-way handles.
 */
export function DynastyIslandNode({ data, selected }: NodeProps<DynastyIslandFlowNode>) {
  const { worldId, formatYear } = useLineageWorld()
  const isCustomWorld = worldId !== 'earth'
  const { island, dim = false, highlighted = false, onFocusIsland, onSelectPerson } = data
  const colour = houseColour(island.mark)
  const spanLabel = formatIslandSpan(island, formatYear, isCustomWorld)
  const countLabel = formatCountBadge(island)
  const isMonarchIsland = island.monarchCount > 0
  const remainingCount = Math.max(0, island.memberCount - island.topRulers.length)

  const handleBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('button, .dynasty-island-drag-handle')) return
    event.stopPropagation()
    onFocusIsland(island)
  }

  return (
    <div
      role="group"
      aria-label={`${island.label}, ${spanLabel}, ${countLabel}`}
      onClick={handleBodyClick}
      style={{
        width: island.width,
        minHeight: island.height,
        opacity: dim ? DIMMED_OPACITY : 1,
        backgroundColor: houseTint(island.mark),
        borderColor: selected || highlighted
          ? colour
          : `color-mix(in srgb, ${colour} 42%, transparent)`,
      }}
      className={mergeClassNames(
        'relative flex flex-col justify-between overflow-hidden rounded-2xl border-[1.5px] bg-study-elevated text-left shadow-md transition-[opacity,box-shadow,border-color]',
        selected || highlighted ? 'shadow-lg ring-2 ring-study-accent/30' : 'hover:shadow-lg',
      )}
    >
      {/* Left house accent bar */}
      <span
        aria-hidden="true"
        style={{ backgroundColor: colour }}
        className="pointer-events-none absolute inset-y-0 left-0 w-1"
      />

      {/* Four-way React Flow handles (both source and target per side for S-curve L->R, R->L, T->B bridges) */}
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="t" type="source" position={Position.Top} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="b" type="target" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="l" type="target" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="l" type="source" position={Position.Left} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="r" type="target" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />
      <Handle id="r" type="source" position={Position.Right} isConnectable={false} className={HANDLE_CLASS} />

      {/* Draggable header grip (grab to slide the whole dynasty like Minnex Photos circles) */}
      <div
        title="Drag dynasty header to rearrange"
        className="dynasty-island-drag-handle flex cursor-grab items-start justify-between gap-2.5 border-b border-study-ink/8 py-2.5 pr-3.5 pl-4 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2 pt-0.5">
          <HouseMark index={island.mark} className="size-3.5 shrink-0" />
          <h3 className="min-w-0 truncate font-serif text-[15px] leading-snug font-semibold text-study-ink">
            {island.label}
          </h3>
          <svg
            aria-hidden="true"
            viewBox="0 0 10 14"
            className="size-3 shrink-0 text-study-muted/50"
            fill="currentColor"
          >
            <circle cx="2.5" cy="3" r="1.1" />
            <circle cx="7.5" cy="3" r="1.1" />
            <circle cx="2.5" cy="7" r="1.1" />
            <circle cx="7.5" cy="7" r="1.1" />
            <circle cx="2.5" cy="11" r="1.1" />
            <circle cx="7.5" cy="11" r="1.1" />
          </svg>
        </div>
        <div className="shrink-0 text-right leading-tight">
          <div style={{ color: colour }} className="text-[12px] font-semibold tabular-nums">
            {spanLabel}
          </div>
          <div className="mt-0.5 text-[11px] tabular-nums text-study-muted">
            {countLabel}
          </div>
        </div>
      </div>

      {/* Ruler / member preview chips (up to 4) */}
      {island.topRulers.length > 0 ? (
        <div className="grid flex-1 cursor-pointer grid-cols-2 gap-2 px-3.5 py-2.5 pl-4">
          {island.topRulers.slice(0, 4).map((ruler) => {
            const years = formatRulerYears(ruler, isMonarchIsland, island.ongoing, formatYear, isCustomWorld)
            return (
              <button
                key={ruler.id}
                type="button"
                aria-label={`${ruler.label}${years ? `, ${years}` : ''} — open in ${island.label}`}
                onClick={(event) => {
                  event.stopPropagation()
                  if (onSelectPerson) onSelectPerson(ruler.id, island)
                  else onFocusIsland(island)
                }}
                onKeyDown={(event) => event.stopPropagation()}
                className="nodrag nopan nokey group relative flex min-w-0 flex-col justify-center overflow-hidden rounded-lg bg-study-surface/90 py-1.5 pr-2 pl-2.5 text-left shadow-2xs inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-surface hover:inset-ring-study-ink/25 focus-visible:outline-2 focus-visible:outline-study-accent"
              >
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: colour }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-[3px] opacity-85"
                />
                <span className="truncate text-[12px] leading-tight font-medium text-study-ink">
                  {ruler.label}
                </span>
                <span className="mt-0.5 truncate text-[11px] leading-tight tabular-nums text-study-muted">
                  {years ?? 'Dates unrecorded'}
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="flex flex-1 cursor-pointer items-center px-4 py-3 text-[12px] text-study-muted">
          {countLabel}
        </div>
      )}

      {/* Footer with remaining count + Focus-to-Bloom action */}
      <div className="flex items-center justify-between gap-2 border-t border-study-ink/8 bg-study-elevated/60 px-3.5 py-2 pl-4 text-[11.5px]">
        <span className="min-w-0 truncate tabular-nums text-study-muted">
          {remainingCount > 0
            ? `+${remainingCount.toLocaleString('en-US')} more ${isMonarchIsland ? (remainingCount === 1 ? 'ruler' : 'rulers') : (remainingCount === 1 ? 'member' : 'members')} inside`
            : `${island.memberCount.toLocaleString('en-US')} ${isMonarchIsland ? (island.memberCount === 1 ? 'ruler' : 'rulers') : (island.memberCount === 1 ? 'member' : 'members')} shown`}
        </span>
        <button
          type="button"
          aria-label={`Zoom into dynasty ${island.label}`}
          onClick={(event) => {
            event.stopPropagation()
            onFocusIsland(island)
          }}
          onKeyDown={(event) => event.stopPropagation()}
          style={{ color: colour }}
          className="nodrag nopan nokey inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium transition-colors hover:bg-study-ink/8 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          <span>Zoom into dynasty</span>
          <ArrowUpRightIcon aria-hidden="true" className="size-3.5 fill-current" />
        </button>
      </div>
    </div>
  )
}

function splitBridgeLabel(label: string): { headline: string; detail: string | null } {
  const trimmed = label.trim()
  const match = /^(.*?)\s*\(([^()]+)\)\s*$/u.exec(trimmed)
  if (!match) return { headline: trimmed, detail: null }
  return { headline: match[1]!.trim(), detail: match[2]!.trim() }
}

/**
 * Curved React Flow transition edge between Dynasty Islands carrying a warm parchment historical
 * transition pill (e.g. "1319 · Maternal union", "1450 · Marriage", "1905 · Elected").
 */
export function DynastyBridgeEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
}: EdgeProps<DynastyBridgeFlowEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })
  const bridge = data?.bridge
  const dim = data?.dim ?? false
  const isKinship = bridge ? bridge.kind === 'descent' || bridge.kind === 'maternal' || bridge.kind === 'marriage' : false
  const strokeWidth = bridge ? Math.min(3.5, 1.75 + Math.log2(Math.max(1, bridge.weight)) * 0.75) : 2
  const stroke = data?.color
    ? `color-mix(in srgb, ${data.color} 72%, transparent)`
    : isKinship
      ? 'color-mix(in srgb, var(--color-study-accent) 68%, transparent)'
      : 'color-mix(in srgb, var(--color-study-ink) 38%, transparent)'
  const parts = bridge?.label ? splitBridgeLabel(bridge.label) : null

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke,
          strokeWidth,
          strokeDasharray: isKinship ? undefined : '5 4',
          opacity: dim ? 0.16 : 1,
        }}
      />
      {parts ? (
        <EdgeLabelRenderer>
          <div
            title={bridge?.label}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              zIndex: 1000,
              opacity: dim ? 0.2 : 1,
              pointerEvents: 'none',
            }}
            className="max-w-[136px] rounded-xl bg-study-elevated/95 px-2 py-0.5 text-center text-[10.5px] leading-tight font-medium text-study-ink shadow-sm inset-ring inset-ring-study-ink/15"
          >
            <div className="text-balance">{parts.headline}</div>
            {parts.detail ? (
              <div className="mt-0.5 truncate text-[9.5px] font-normal text-study-muted">
                {parts.detail}
              </div>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}
