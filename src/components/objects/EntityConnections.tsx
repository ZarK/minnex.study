import { MapPinIcon, SparklesIcon, UserGroupIcon, UserIcon } from '@heroicons/react/16/solid'
import type { ComponentType, SVGProps } from 'react'

import type { NodeKind } from '../../domain/graph'
import { ObjectRowButton, ObjectSection, ObjectSubheading } from './ObjectCard'
import { countLabel, type Relation } from './object-card-model'

type Icon = ComponentType<SVGProps<SVGSVGElement>>

function kindIcon(kind: NodeKind | undefined): Icon {
  if (kind === 'place') return MapPinIcon
  if (kind === 'group') return UserGroupIcon
  if (kind === 'person') return UserIcon
  return SparklesIcon
}

export interface EntityConnectionsProperties {
  closest: { family: readonly Relation[]; others: readonly Relation[] }
  // The focus is a place: its explicit links are rarely people, so the list is named for what
  // it holds.
  focusKind: NodeKind
  kindOf: (entityId: string) => NodeKind | undefined
  mentioned: readonly { otherId: string; sharedCount: number }[]
  nameOf: (entityId: string) => string
  onOpenEntity: (entityId: string) => void
  // "See all 51 connections": the connections view. Absent in the compact card.
  onOpenConnections?: () => void
  totalConnections: number
  // The loaded connections stopped at their size limit, so the total is not known exactly.
  totalIsPartial: boolean
}

// Connections: the closest people in words (explicit relationships, family first), the names
// most often mentioned in the same passages, and the way into the full connections view.
// Renders nothing when the sources state no connection at all.
export function EntityConnections({
  closest,
  focusKind,
  kindOf,
  mentioned,
  nameOf,
  onOpenConnections,
  onOpenEntity,
  totalConnections,
  totalIsPartial,
}: EntityConnectionsProperties) {
  const closestCount = closest.family.length + closest.others.length
  if (closestCount === 0 && mentioned.length === 0) return null
  const bothGroups = closest.family.length > 0 && closest.others.length > 0

  const relationRow = (relation: Relation) => (
    <li key={`${relation.otherId}|${relation.phrase}`}>
      <ObjectRowButton
        icon={kindIcon(kindOf(relation.otherId))}
        onSelect={() => onOpenEntity(relation.otherId)}
        trailing={relation.debated ? <span className="shrink-0 text-style-meta text-study-debated-text">Debated</span> : null}
      >
        <span className="text-study-muted">{relation.phrase} </span>
        <span className="text-study-ink">{nameOf(relation.otherId)}</span>
      </ObjectRowButton>
    </li>
  )

  const seeAll = onOpenConnections && totalConnections > 0 ? (
    <button
      type="button"
      onClick={onOpenConnections}
      className="min-h-6 rounded-sm text-style-body text-study-accent-text underline decoration-study-accent/40 underline-offset-2 hover:decoration-study-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
    >
      {totalIsPartial ? 'See all connections' : `See all ${countLabel(totalConnections, 'connection')}`}
    </button>
  ) : null

  return (
    <ObjectSection heading="Connections" headingAction={seeAll}>
      {closestCount > 0 ? (
        <div className="grid min-w-0 gap-2">
          <ObjectSubheading>{focusKind === 'place' ? 'Linked with' : 'Closest people'}</ObjectSubheading>
          {closest.family.length > 0 ? (
            <div className="grid min-w-0 gap-1">
              {bothGroups ? <p className="px-2 text-style-meta">Family</p> : null}
              <ul role="list" className="grid min-w-0 gap-0.5">{closest.family.map(relationRow)}</ul>
            </div>
          ) : null}
          {closest.others.length > 0 ? (
            <div className="grid min-w-0 gap-1">
              {bothGroups ? <p className="px-2 text-style-meta">Others</p> : null}
              <ul role="list" className="grid min-w-0 gap-0.5">{closest.others.map(relationRow)}</ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {mentioned.length > 0 ? (
        <div className="grid min-w-0 gap-2">
          <ObjectSubheading>Often mentioned with</ObjectSubheading>
          <ul role="list" className="grid min-w-0 gap-0.5">
            {mentioned.map((entry) => (
              <li key={entry.otherId}>
                <ObjectRowButton icon={kindIcon(kindOf(entry.otherId))} onSelect={() => onOpenEntity(entry.otherId)}>
                  <span className="text-study-ink">{nameOf(entry.otherId)}</span>
                </ObjectRowButton>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </ObjectSection>
  )
}
