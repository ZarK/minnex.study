import type { Node, NodeProps } from '@xyflow/react'

import type { EraBand } from '../../domain/lineage-graph'
import { mergeClassNames } from '../merge-class-names'

export interface EraSwimlaneData extends Record<string, unknown> {
  band: EraBand
  width: number
  index: number
}

export type EraSwimlaneFlowNode = Node<EraSwimlaneData, 'era'>

/**
 * Quiet alternating warm parchment era swimlane rendered behind Timeline cards with left-margin
 * historical century/era markers (e.g. "850–950 CE").
 */
export function EraSwimlaneNode({ data }: NodeProps<EraSwimlaneFlowNode>) {
  const { band, width, index } = data
  return (
    <div
      aria-hidden="true"
      style={{ width, height: band.height }}
      className={mergeClassNames(
        'pointer-events-none relative rounded-xl border-t border-study-ink/10 select-none',
        index % 2 === 0 ? 'bg-study-ink/[0.028]' : 'bg-transparent',
      )}
    >
      <div className="sticky left-0 flex w-32 flex-col px-3 pt-2.5">
        <span className="font-serif text-[12px] leading-snug font-medium tabular-nums text-study-muted/90">
          {band.label}
        </span>
      </div>
    </div>
  )
}
