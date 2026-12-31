import {
  ArrowsPointingInIcon,
  ArrowsPointingOutIcon,
  ChevronDownIcon,
  PlusIcon,
} from '@heroicons/react/16/solid'

import { mergeClassNames } from '../merge-class-names'
import { Button, PopoverCard, usePopoverTrigger } from '../primitives'
import type { ExpansionDirections, FamilyGraph } from './use-family-graph'

export interface ExpansionCapsuleProperties {
  graph: FamilyGraph
  focusTargetId: string | null
  busy: boolean
}

const DIRECTION_ITEMS: readonly {
  key: keyof ExpansionDirections
  label: string
  hint: string
}[] = [
  { key: 'ancestors', label: 'Ancestors', hint: 'Parents & earlier generations' },
  { key: 'descendants', label: 'Descendants', hint: 'Children & later generations' },
  { key: 'spouses', label: 'Spouses', hint: 'Partners & royal marriages' },
  { key: 'extended', label: 'Extended kin & European houses', hint: 'Siblings, in-laws & connected dynasties' },
]

/** Formats the always-visible honest budget pill text ("48 / 250 · 192 nearby" or "250 / 250 cap · 342 nearby"). */
export function formatBudgetPillLabel(
  loadedCount: number,
  softCap: number,
  nearbyCount: number,
  capReached: boolean,
): string {
  const loaded = loadedCount.toLocaleString('en-US')
  const cap = softCap.toLocaleString('en-US')
  const nearby = nearbyCount.toLocaleString('en-US')
  return capReached
    ? `${loaded} / ${cap} cap · ${nearby} nearby`
    : `${loaded} / ${cap} · ${nearby} nearby`
}

/**
 * Always-honest, steerable Expansion Capsule for the Living Lineage Atlas.
 * Never silently disappears at the node cap: exposes `+1 gen`, `Expand branch`, and a
 * Budget & Direction popover where all 4 directions default ON and users can steer or raise the cap.
 */
export function ExpansionCapsule({ graph, focusTargetId, busy }: ExpansionCapsuleProperties) {
  const { open, setOpen } = usePopoverTrigger()
  const {
    records,
    canExpand,
    directions,
    setDirections,
    softCap,
    maxHardCap,
    raiseCap,
    capReached,
    nearbyCount,
    totalNearbyCount,
    expandOneGen,
    expandBranch,
    canCollapseAll,
    collapseAll,
  } = graph

  const remainingBudget = Math.max(0, softCap - records.size)
  const stepPreview = Math.min(nearbyCount, remainingBudget)
  const canStep = canExpand && !busy && !capReached && stepPreview > 0
  const focusRecord = focusTargetId ? records.get(focusTargetId) ?? null : null
  const canBranch = canExpand && Boolean(focusRecord) && !busy && remainingBudget > 0
  const atHardCap = softCap >= maxHardCap && records.size >= maxHardCap
  const anyDirectionOn = directions.ancestors || directions.descendants || directions.spouses || directions.extended
  const fillPercent = Math.min(100, Math.round((records.size / Math.max(1, softCap)) * 100))

  const stepTitle = !canExpand
    ? 'Expansion is unavailable for this graph'
    : capReached
      ? `Soft cap (${softCap.toLocaleString('en-US')}) reached — open Budget & Direction to raise cap`
      : nearbyCount === 0
        ? anyDirectionOn
          ? 'No unloaded relatives remain in the selected directions'
          : 'Enable at least one direction in Budget & Direction to expand'
        : `Expand 1 generation (+${stepPreview.toLocaleString('en-US')} nearby)`

  const branchTitle = !focusRecord
    ? 'Select a person to expand their direct branch'
    : remainingBudget <= 0
      ? `Soft cap (${softCap.toLocaleString('en-US')}) reached — raise cap in Budget & Direction`
      : `Expand ancestors, descendants, and spouses around ${focusRecord.label}`

  const toggleDirection = (key: keyof ExpansionDirections, checked: boolean) => {
    setDirections({ ...directions, [key]: checked })
  }

  const handleRaiseAndExpand = (delta: number) => {
    raiseCap(delta)
    expandOneGen()
  }

  const pillLabel = formatBudgetPillLabel(records.size, softCap, nearbyCount, capReached)

  return (
    <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-study-base/60 p-0.5 inset-ring inset-ring-study-ink/10">
      {canExpand ? (
        <Button
          tone="ghost"
          size="compact"
          disabled={!canStep}
          title={stepTitle}
          onClick={expandOneGen}
        >
          <PlusIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          <span className="tabular-nums">
            {graph.busy === 'expand-step'
              ? 'Expanding…'
              : stepPreview > 0
                ? `+1 gen (+${stepPreview.toLocaleString('en-US')})`
                : '+1 gen'}
          </span>
        </Button>
      ) : null}

      {canExpand && focusRecord ? (
        <Button
          tone="ghost"
          size="compact"
          disabled={!canBranch}
          title={branchTitle}
          onClick={() => expandBranch(focusRecord.id)}
        >
          <ArrowsPointingOutIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          <span>{graph.busy === 'expand-branch' ? 'Expanding…' : 'Expand branch'}</span>
        </Button>
      ) : null}

      <PopoverCard
        align="start"
        label="Graph budget and expansion directions"
        open={open}
        onClose={() => setOpen(false)}
        className="w-80 max-w-[calc(100vw-2rem)]"
        trigger={
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Graph budget and directions: ${pillLabel}`}
            onClick={() => setOpen(!open)}
            className={mergeClassNames(
              'inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 text-style-meta font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
              capReached
                ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/35 hover:bg-study-accent/18'
                : 'text-study-text hover:bg-study-ink/8',
            )}
          >
            <span>{pillLabel}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={mergeClassNames(
                'size-3.5 shrink-0 fill-current transition-transform duration-150 motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
        }
      >
        <div className="grid gap-3 text-left text-style-meta text-study-text">
          {/* Header & live budget bar */}
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13px] font-medium text-study-ink">Graph Budget &amp; Direction</h3>
              <span
                className={mergeClassNames(
                  'tabular-nums font-medium',
                  capReached ? 'text-study-accent-text' : 'text-study-muted',
                )}
              >
                {records.size.toLocaleString('en-US')} / {softCap.toLocaleString('en-US')} shown
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Loaded people against current soft cap"
              aria-valuenow={records.size}
              aria-valuemin={0}
              aria-valuemax={softCap}
              className="h-1.5 w-full overflow-hidden rounded-full bg-study-ink/10"
            >
              <div
                style={{ width: `${fillPercent}%` }}
                className={mergeClassNames(
                  'h-full rounded-full transition-[width] duration-200',
                  capReached ? 'bg-study-warning' : 'bg-study-accent',
                )}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-study-muted">
              <span className="tabular-nums">
                {nearbyCount.toLocaleString('en-US')} nearby in selected directions
              </span>
              {totalNearbyCount > nearbyCount ? (
                <span className="tabular-nums">
                  {totalNearbyCount.toLocaleString('en-US')} total 1-hop
                </span>
              ) : null}
            </div>
          </div>

          {/* Plain-language explanation */}
          <p className="rounded-lg bg-study-surface/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-pretty text-study-muted inset-ring inset-ring-study-ink/8">
            European royal lines connect thousands of people across centuries. Steer growth or raise the cap below.
          </p>

          {/* 4 direction checkboxes — all checked by default */}
          <fieldset className="grid gap-1.5">
            <legend className="text-[11px] font-medium tracking-wide uppercase text-study-muted">
              Grow along
            </legend>
            <div className="grid gap-1">
              {DIRECTION_ITEMS.map(({ key, label, hint }) => {
                const checked = directions[key]
                return (
                  <label
                    key={key}
                    className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-study-ink/6"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => toggleDirection(key, event.target.checked)}
                      className="mt-0.5 size-3.5 shrink-0 accent-study-accent"
                    />
                    <span className="grid min-w-0 leading-tight">
                      <span className="text-[12.5px] font-medium text-study-ink">{label}</span>
                      <span className="text-[11px] text-study-muted">{hint}</span>
                    </span>
                  </label>
                )
              })}
            </div>
            {!anyDirectionOn ? (
              <p className="text-[11px] text-study-warning-text">
                Check at least one direction above to enable expansion.
              </p>
            ) : null}
          </fieldset>

          {/* Quick cap raising & collapse actions */}
          <div className="grid gap-2 border-t panel-divider pt-2.5">
            {canExpand ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  tone={capReached ? 'primary' : 'secondary'}
                  size="compact"
                  disabled={busy || atHardCap || nearbyCount === 0}
                  onClick={() => handleRaiseAndExpand(50)}
                >
                  +50 nearest
                </Button>
                <Button
                  tone="secondary"
                  size="compact"
                  disabled={busy || atHardCap || nearbyCount === 0}
                  onClick={() => handleRaiseAndExpand(150)}
                >
                  +150 more
                </Button>
              </div>
            ) : null}
            {atHardCap ? (
              <p className="text-[11px] text-study-muted">
                Maximum graph cap ({maxHardCap.toLocaleString('en-US')} people) reached. Switch to Hourglass mode to surf endlessly without clutter.
              </p>
            ) : null}
            {canCollapseAll ? (
              <div className="flex items-center justify-between pt-0.5">
                <Button
                  tone="ghost"
                  size="compact"
                  disabled={busy}
                  onClick={() => {
                    collapseAll()
                    setOpen(false)
                  }}
                >
                  <ArrowsPointingInIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                  Collapse to start
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </PopoverCard>
    </div>
  )
}
