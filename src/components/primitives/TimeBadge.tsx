import { TIME_BEHAVIOR_ICONS } from '../../domain/category-icons'
import { mergeClassNames } from '../merge-class-names'
import { CategoryIcon } from '../icons/CategoryIcon'
import { Chip } from './Chip'
import { timeBadgeLabel, type TimeBehavior } from './time-badge-label'

// The layer/feature time-behavior badge: one of four claims, identical wording on
// every surface that states what the map is showing. Text is always present; the icon
// only accompanies it (the design/ICONS.md time table). Unknown behaviors render
// nothing rather than inventing a claim.

export interface TimeBadgeProperties {
  behavior: TimeBehavior
  className?: string
  /** Human snapshot label ("1850 CE") for the nearest-snapshot behavior. */
  snapshotLabel?: string
}

export function TimeBadge({ behavior, className, snapshotLabel }: TimeBadgeProperties) {
  const label = timeBadgeLabel(behavior, snapshotLabel)
  if (label === null) return null
  return (
    <Chip className={mergeClassNames('whitespace-nowrap', className)}>
      <CategoryIcon name={TIME_BEHAVIOR_ICONS[behavior]} className="size-3.5 shrink-0 text-study-muted" />
      {/* The label ellipsizes when a container constrains the badge (a narrow
          layer card beside an open context panel); unconstrained it is inert. */}
      <span className="min-w-0 truncate">{label}</span>
    </Chip>
  )
}
