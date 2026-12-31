// The four time-behavior vocabularies a map layer can claim. The label text is the
// contract (design/FOUNDATIONS.md): identical wording in the Explore list, the layer
// panel, and the map key. An unknown behavior renders nothing rather than inventing
// a claim. The key union itself lives with the icon vocabulary so the labels and the
// glyphs can never drift apart.

import type { TimeBehaviorKey } from '../../domain/category-icons'

export type TimeBehavior = TimeBehaviorKey

export function timeBadgeLabel(behavior: TimeBehavior, snapshotLabel?: string): string | null {
  switch (behavior) {
    case 'follows-year': {
      return 'Follows the year'
    }
    case 'nearest-snapshot': {
      return snapshotLabel ? `Nearest snapshot: ${snapshotLabel}` : 'Nearest snapshot'
    }
    case 'all-times': {
      return 'All times'
    }
    case 'today-reference': {
      return 'Today, for reference'
    }
    default: {
      return null
    }
  }
}
