import { ChevronDownIcon } from '@heroicons/react/16/solid'
import { useId, useState } from 'react'

import { mergeClassNames } from '../../merge-class-names'
import { InfoIcon } from '../../primitives'
import { mapKeyTimeLabel, type MapKeyRow } from './map-key'
import { MapMarkLegend } from './MapMarkSymbol'
import { preferences } from '../../../preferences.ts'

// The map key (design/07-time-key.png): a quiet "Map key" chip that opens into one row per
// visible layer. It is the one place that states how a layer relates to the selected year:
// following the year is unmarked, a layer drawn from the nearest published map names that map
// ("Map from 1500"), present-day ground says "Today". Rows open the Layers popover; a row's
// sources sit behind an information control beside it. The open/closed choice persists like a
// Disclosure so the key stays the way the reader left it.

const KEY_STORAGE = 'minnex-study-disclosure:atlas-map-key'
const LEGACY_KEY_STORAGE = 'memex-study-disclosure:atlas-map-key'

function readStoredOpen(): boolean {
  try {
    return (preferences.getItem(KEY_STORAGE) ?? preferences.getItem(LEGACY_KEY_STORAGE)) === '1'
  } catch {
    return false
  }
}

export interface KeyCardProperties {
  className?: string
  // The finer grain the map is following (a day, an hour), when it follows one.
  grainLabel?: string | null
  onOpenLayers?: () => void
  rows: readonly MapKeyRow[]
}

export function KeyCard({ className, grainLabel, onOpenLayers, rows }: KeyCardProperties) {
  const [open, setOpen] = useState(() => (typeof window === 'undefined' ? false : readStoredOpen()))
  const rowsId = useId()
  const toggle = () => {
    const next = !open
    setOpen(next)
    try {
      preferences.setItem(KEY_STORAGE, next ? '1' : '0')
    } catch {
      // Storage unavailable: the toggle still works for this session.
    }
  }
  return (
    <div className={mergeClassNames('w-max max-w-72 rounded-lg bg-study-base/92 shadow-sm inset-ring inset-ring-study-ink/10 backdrop-blur', className)}>
      {open ? (
        <div id={rowsId} className="grid max-h-[min(22rem,45dvh)] gap-1 overflow-y-auto border-b panel-divider px-2.5 py-2">
          {rows.length === 0 ? (
            <p className="text-style-meta text-pretty">Every layer is turned off.</p>
          ) : rows.map((row) => {
            const timeLabel = mapKeyTimeLabel(row)
            const time = timeLabel ? <span className="shrink-0 text-study-muted">{timeLabel}</span> : null
            // A row with sources keeps them behind its quiet information control, beside the
            // row rather than inside it, so the row itself can still open Layers.
            const sources = row.infoLines?.length ? (
              <InfoIcon label={`Sources for ${row.label}`} className="text-left">
                <h3 className="text-style-body font-medium text-study-ink">Sources</h3>
                <ul className="mt-2 grid gap-2 text-style-meta text-study-muted">
                  {row.infoLines.map((line) => <li key={line}>{line}</li>)}
                </ul>
              </InfoIcon>
            ) : null
            if (row.opensLayers === false) {
              return (
                <div
                  key={row.id}
                  className={mergeClassNames(
                    'grid min-h-8 w-full items-center gap-x-2 rounded-md px-1 py-1 text-left text-style-meta text-study-text',
                    sources ? 'grid-cols-[minmax(0,1fr)_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto]',
                  )}
                >
                  <span className="min-w-0 truncate">{row.label}</span>
                  {time ?? <span />}
                  {sources}
                  {row.note ? (
                    <span className={mergeClassNames('text-pretty text-study-muted', sources ? 'col-span-3' : 'col-span-2')}>
                      {row.note}
                    </span>
                  ) : null}
                </div>
              )
            }
            return (
              <div key={row.id} className={sources ? 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-0.5' : 'grid'}>
                <button
                  type="button"
                  onClick={onOpenLayers}
                  disabled={!onOpenLayers}
                  title={onOpenLayers ? `Open Layers for ${row.label}` : undefined}
                  className="grid min-h-8 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-md px-1 py-1 text-left text-style-meta text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent disabled:hover:bg-transparent"
                >
                  <span className="min-w-0 truncate">{row.label}</span>
                  {time ?? <span />}
                  {row.note && !row.marks?.length ? <span className="col-span-2 text-pretty text-study-muted">{row.note}</span> : null}
                </button>
                {sources}
                {/* The layer's marks drawn in view, as a list beside the row's button. */}
                {row.marks?.length ? (
                  <MapMarkLegend marks={row.marks} places={row.id === 'landmarks'} label={`${row.label} on the map`} className="col-span-full mb-0.5 px-1" />
                ) : null}
                {row.note && row.marks?.length ? <p className="col-span-full px-1 pb-1 text-style-meta text-pretty text-study-muted">{row.note}</p> : null}
              </div>
            )
          })}
        </div>
      ) : null}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={rowsId}
        onClick={toggle}
        className="flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-style-meta text-study-text hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
      >
        <span className="font-medium">Map key</span>
        {grainLabel ? <span className="text-study-muted">· {grainLabel}</span> : null}
        <ChevronDownIcon
          aria-hidden="true"
          className={mergeClassNames('ml-auto size-3.5 shrink-0 fill-study-muted transition-transform duration-200 motion-reduce:transition-none', !open && 'rotate-180')}
        />
      </button>
    </div>
  )
}
