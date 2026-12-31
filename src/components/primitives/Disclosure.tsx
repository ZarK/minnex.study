import { ChevronDownIcon } from '@heroicons/react/16/solid'
import { useId, useState, type ReactNode } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { Button } from './Button'
import { preferences } from '../../preferences.ts'

// The one list rule (design/FOUNDATIONS.md): every long inspector section opens with
// its exact count in the heading and folds. Long row sets render through `CappedList`,
// which shows the first few rows with "Show all (N)" and folds back with "Show fewer".
// The open/closed choice can persist per section kind, mirroring CollapsiblePanel's
// preferences pattern (src/preferences.ts) so a reader's preference survives navigation.

const DISCLOSURE_STORAGE_PREFIX = 'minnex-study-disclosure:'

function readDisclosurePreference(storageKey: string): boolean | null {
  try {
    const stored = preferences.getItem(`${DISCLOSURE_STORAGE_PREFIX}${storageKey}`)
    if (stored === '1') return true
    if (stored === '0') return false
    return null
  } catch {
    return null
  }
}

function writeDisclosurePreference(storageKey: string, open: boolean): void {
  try {
    preferences.setItem(`${DISCLOSURE_STORAGE_PREFIX}${storageKey}`, open ? '1' : '0')
  } catch {
    // Storage unavailable: the toggle still works for this session.
  }
}

export interface DisclosureProperties {
  children: ReactNode
  className?: string
  /** Exact row count rendered in the heading: "Places here (56)". */
  count?: number
  defaultOpen?: boolean
  heading: string
  /** Persist the open/closed choice under this key (per section kind). */
  storageKey?: string
}

export function Disclosure({
  children,
  className,
  count,
  defaultOpen = false,
  heading,
  storageKey,
}: DisclosureProperties) {
  const contentId = useId()
  const [open, setOpen] = useState(() => {
    if (storageKey && typeof window !== 'undefined') {
      const stored = readDisclosurePreference(storageKey)
      if (stored !== null) return stored
    }
    return defaultOpen
  })
  const toggle = () => {
    const next = !open
    setOpen(next)
    if (storageKey) writeDisclosurePreference(storageKey, next)
  }
  return (
    <section className={mergeClassNames('grid', className)}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-4 py-3 text-start text-style-section text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
        >
          <span>
            {heading}
            {typeof count === 'number' ? <span className="text-study-muted tabular-nums"> ({count})</span> : null}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={mergeClassNames(
              'size-4 shrink-0 fill-study-muted transition-transform duration-200 motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
        </button>
      </h3>
      <div id={contentId} hidden={!open} className="grid gap-3 px-4 pb-4">
        {children}
      </div>
    </section>
  )
}

export const CAPPED_LIST_PREVIEW = 5

export interface CappedListProperties<Item> {
  className?: string
  items: readonly Item[]
  /** Names the rows for the fold controls: "Show all places (56)". */
  itemsLabel: string
  renderItem: (item: Item, index: number) => ReactNode
}

export function CappedList<Item>({ className, items, itemsLabel, renderItem }: CappedListProperties<Item>) {
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? items : items.slice(0, CAPPED_LIST_PREVIEW)
  return (
    <div className={mergeClassNames('grid gap-3', className)}>
      {visible.map((item, index) => renderItem(item, index))}
      {items.length > CAPPED_LIST_PREVIEW ? (
        <Button tone="ghost" size="compact" className="justify-self-start" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer' : `Show all ${itemsLabel} (${items.length})`}
        </Button>
      ) : null}
    </div>
  )
}
