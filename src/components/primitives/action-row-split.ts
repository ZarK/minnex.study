// Pure layout rule for ActionRow: one primary action, at most two quiet actions
// beside it, everything else in the labeled overflow menu. Splitting lives here so
// the rule is testable without rendering.

export interface ActionRowItem {
  /** Full accessible label; overflow items show it verbatim ("Show Gethsemane on the map"). */
  label: string
  onSelect: () => void
  /** Compact label for the visible button; falls back to the full label. */
  shortLabel?: string
  disabled?: boolean
}

export interface ActionRowSplit {
  primary: ActionRowItem
  quiet: ActionRowItem[]
  overflow: ActionRowItem[]
}

export const VISIBLE_QUIET_LIMIT = 2

export function splitActionRow(primary: ActionRowItem, secondary: readonly ActionRowItem[]): ActionRowSplit {
  return {
    primary,
    quiet: secondary.slice(0, VISIBLE_QUIET_LIMIT),
    overflow: secondary.slice(VISIBLE_QUIET_LIMIT),
  }
}
