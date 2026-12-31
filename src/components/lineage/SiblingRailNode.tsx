import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/16/solid'
import type { Node, NodeProps } from '@xyflow/react'

import { FAMILY_CARD_HEIGHT } from '../../domain/lineage'
import { RAIL_CHIP_WIDTH } from '../../domain/lineage-graph'

export interface SiblingRailNodeData extends Record<string, unknown> {
  railId: string
  hiddenCount: number
  expanded: boolean
  onToggle: (railId: string) => void
}

export type SiblingRailFlowNode = Node<SiblingRailNodeData, 'rail'>

/**
 * Interactive single-row sibling rail pill keeping wide sibling sets on ONE honest generation row.
 * Displays "+N more siblings ▸" when collapsed and "Show fewer" when expanded.
 */
export function SiblingRailNode({ data }: NodeProps<SiblingRailFlowNode>) {
  const { railId, hiddenCount, expanded, onToggle } = data
  const label = expanded
    ? 'Show fewer'
    : `+${hiddenCount.toLocaleString('en-US')} more ${hiddenCount === 1 ? 'sibling' : 'siblings'}`

  return (
    <div
      style={{ minWidth: Math.min(RAIL_CHIP_WIDTH, 148), height: FAMILY_CARD_HEIGHT }}
      className="pointer-events-auto flex items-center"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={expanded
          ? 'Show fewer siblings on this generation rail'
          : `Show ${hiddenCount} more ${hiddenCount === 1 ? 'sibling' : 'siblings'} on this generation rail`}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onToggle(railId)
        }}
        onKeyDown={(event) => event.stopPropagation()}
        className="nodrag nopan nokey pointer-events-auto inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full bg-study-elevated/95 px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-study-accent-text shadow-xs inset-ring inset-ring-study-accent/30 transition-colors hover:bg-study-accent-soft hover:inset-ring-study-accent/50 focus-visible:outline-2 focus-visible:outline-study-accent"
      >
        {expanded ? (
          <>
            <ChevronLeftIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            <span>{label}</span>
          </>
        ) : (
          <>
            <span>{label}</span>
            <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          </>
        )}
      </button>
    </div>
  )
}
