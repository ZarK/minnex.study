import { InformationCircleIcon } from '@heroicons/react/16/solid'

// The at-cursor acknowledgment for a selected world feature (design/13-map-click-feedback.png):
// the name appears the moment the pin is clicked (from the feature's own map properties, no
// round trip), a one-liner rides along when one is known, and "Opening details" with a quiet
// shimmer states honestly that the full record is still loading. The ⓘ opens the details pane.
// The card never blocks the gesture — the parent anchors it beside the click point and it
// follows the map like the passage preview does.

const CARD_LINE_LIMIT = 140

function trimCardLine(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= CARD_LINE_LIMIT) return collapsed
  const cut = collapsed.slice(0, CARD_LINE_LIMIT)
  const lastSpace = cut.lastIndexOf(' ')
  return `${cut.slice(0, lastSpace > 60 ? lastSpace : CARD_LINE_LIMIT).trimEnd()}…`
}

export interface FeatureCardProperties {
  name: string
  // The instant one-liner from the clicked feature's own properties; may be null.
  hint: string | null
  // The loaded detail's description — wins over the hint once it arrives.
  description: string | null
  loading: boolean
  failed: boolean
  alsoHereCount?: number
  onOpenDetails?: () => void
}

export function FeatureCard({ alsoHereCount = 0, description, failed, hint, loading, name, onOpenDetails }: FeatureCardProperties) {
  const line = description?.trim() || hint?.trim() || null
  return (
    <div
      role="group"
      aria-label={`Selected on the map: ${name}`}
      className="w-64 max-w-[78vw] rounded-xl bg-study-elevated/97 p-3 shadow-xl inset-ring inset-ring-study-ink/15 backdrop-blur"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-style-body font-medium text-pretty text-study-ink">{name}</p>
        {onOpenDetails ? (
          <button
            type="button"
            aria-label={`Open the details for ${name}`}
            title="Open details"
            onClick={onOpenDetails}
            className="-m-1 grid size-7 shrink-0 place-items-center rounded-md text-study-faint hover:bg-study-ink/8 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <InformationCircleIcon aria-hidden="true" className="size-4 fill-current" />
          </button>
        ) : null}
      </div>
      {line ? <p className="mt-1 text-style-meta text-pretty">{trimCardLine(line)}</p> : null}
      {alsoHereCount > 0 ? (
        <p className="mt-1 text-style-meta text-study-muted">
          {alsoHereCount} other {alsoHereCount === 1 ? 'realm' : 'realms'} here
        </p>
      ) : null}
      {loading ? (
        <div role="status" className="mt-2 border-t panel-divider pt-2">
          <p className="text-style-meta">Opening details</p>
          <div aria-hidden="true" className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-study-ink/8">
            <div className="h-full w-full origin-left animate-pulse rounded-full bg-study-ink/20 motion-reduce:animate-none" />
          </div>
        </div>
      ) : failed ? (
        <p role="status" className="mt-2 border-t panel-divider pt-2 text-style-meta text-pretty text-study-warning-text">
          The details could not be opened. Choose the place again to retry.
        </p>
      ) : null}
    </div>
  )
}
