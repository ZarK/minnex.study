import { EllipsisHorizontalIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useRef, useState } from 'react'

import { PLACE_TITLES } from '../../screens/shell-routing'
import { LIBRARY_NAVIGATION_ITEM, PRIMARY_NAVIGATION_ITEMS, SETTINGS_NAVIGATION_ITEM } from '../../screens/navigation'
import { trapTabKey } from '../focus-trap'
import { mergeClassNames } from '../merge-class-names'
import { BackChip, IconButton, PopoverCard } from '../primitives'
import { GlobalSearchField } from './GlobalSearchField'
import { MinnexAppSwitcher } from './MinnexAppSwitcher'
import { useRailActivity } from './rail-activity'
import { AppearanceSettings, TextScaleRow } from './SettingsPopover'
import { useShell } from './shell-context'
import { OfflineChip } from './WorkspaceNavigation'

// The phone frame (below the desktop breakpoint): a top bar with the way back (or the place's
// name), search, and ⋯ for Library and Settings; and a bottom tab bar with the four places.
// Both come from the frame (useShell), exactly like the desktop rail.

export interface PhoneTopBarProperties {
  onOpenSearch: () => void
}

function PhoneActivityChip() {
  const activity = useRailActivity()
  const shell = useShell()
  if (!activity || activity.state === 'idle') return null

  const failed = activity.state === 'failed'
  const clampedProgress = typeof activity.progress === 'number' && Number.isFinite(activity.progress)
    ? Math.max(0, Math.min(1, activity.progress))
    : null
  const percentText = clampedProgress !== null && !failed ? `${Math.round(clampedProgress * 100)}%` : null
  const handleOpen = activity.onOpen ?? (() => shell.navigate('library'))
  const tooltip = [activity.title, activity.summary, activity.detail].filter(Boolean).join(' — ')

  return (
    <button
      type="button"
      aria-label={tooltip}
      title={tooltip}
      onClick={handleOpen}
      className={mergeClassNames(
        'inline-flex min-h-8 max-w-36 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-style-meta font-medium inset-ring transition-colors focus-visible:outline-2 focus-visible:outline-study-accent sm:max-w-56',
        failed
          ? 'bg-study-danger/10 text-study-danger-text inset-ring-study-danger/30 hover:bg-study-danger/15'
          : 'bg-study-surface text-study-ink inset-ring-study-ink/12 hover:bg-study-overlay',
      )}
    >
      <span
        aria-hidden="true"
        className={mergeClassNames(
          'size-1.5 shrink-0 rounded-full',
          failed ? 'bg-study-danger' : 'animate-pulse bg-study-accent motion-reduce:animate-none',
        )}
      />
      {percentText ? (
        <>
          <span className="hidden truncate sm:inline">{activity.title}</span>
          <span className="shrink-0 tabular-nums">{percentText}</span>
        </>
      ) : (
        <span className="truncate">{failed ? 'Interrupted' : activity.title}</span>
      )}
    </button>
  )
}

export function PhoneTopBar({ onOpenSearch }: PhoneTopBarProperties) {
  const shell = useShell()
  const [moreOpen, setMoreOpen] = useState(false)
  // Stable, so the open menu keeps its focus while the frame re-renders around it.
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const origin = shell.origin
  // A way back that steps through a source (‹ 2 of 5 ›) needs the whole width for its name, so
  // it takes a row of its own under the bar instead of shrinking to its first letters.
  const chipOnOwnRow = Boolean(origin?.step)
  return (
    <div className="shrink-0 border-b panel-divider bg-study-base min-[720px]:hidden">
      <div className="flex min-h-[56px] items-center gap-[6px] px-[12px]">
        <MinnexAppSwitcher placement="mobile" />
        <div className="flex min-w-0 flex-1 items-center">
          {origin && !chipOnOwnRow ? (
            <BackChip label={origin.label} onBack={origin.onBack} onDismiss={origin.onDismiss} step={origin.step} />
          ) : (
            <p className="line-clamp-2 min-w-0 text-reading text-style-section break-words text-study-ink">{PLACE_TITLES[shell.activePlace]}</p>
          )}
        </div>
        <PhoneActivityChip />
        {shell.online ? null : <OfflineChip compact />}
        <IconButton label="Search books, notes, people, places and realms" onClick={onOpenSearch}>
          <MagnifyingGlassIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
        <PopoverCard
          label="More"
          open={moreOpen}
          onClose={closeMore}
          // Never wider or taller than the screen, at any text size.
          pinned
          className="flex max-w-[calc(100vw-1.5rem)] flex-col"
          trigger={(
            <IconButton label="More" aria-expanded={moreOpen} onClick={() => setMoreOpen((current) => !current)}>
              <EllipsisHorizontalIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          )}
        >
          {/* The text size first and outside what scrolls, where it holds still as the card grows. */}
          <TextScaleRow className="mx-[16px] mt-[12px] flex-row-reverse justify-between" />
          <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-4 pt-3">
            <div className="grid gap-0.5">
              <button
                type="button"
                aria-current={shell.activePlace === 'library' ? 'page' : undefined}
                onClick={() => {
                  setMoreOpen(false)
                  shell.navigate('library')
                }}
                className={mergeClassNames(
                  'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-style-body text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                  shell.activePlace === 'library' && 'bg-study-elevated font-medium',
                )}
              >
                <LIBRARY_NAVIGATION_ITEM.icon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                {LIBRARY_NAVIGATION_ITEM.label}
              </button>
              <button
                type="button"
                aria-current={shell.activePlace === 'settings' ? 'page' : undefined}
                onClick={() => {
                  setMoreOpen(false)
                  shell.navigate('settings')
                }}
                className={mergeClassNames(
                  'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-style-body text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                  shell.activePlace === 'settings' && 'bg-study-elevated font-medium',
                )}
              >
                <SETTINGS_NAVIGATION_ITEM.icon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                {SETTINGS_NAVIGATION_ITEM.label}
              </button>
            </div>
            <section aria-label="Quick appearance" className="border-t panel-divider pt-4">
              <AppearanceSettings />
            </section>
          </div>
        </PopoverCard>
      </div>
      {origin && chipOnOwnRow ? (
        <div className="px-3 pb-2">
          <BackChip className="w-full" wrapLabel label={origin.label} onBack={origin.onBack} onDismiss={origin.onDismiss} step={origin.step} />
        </div>
      ) : null}
    </div>
  )
}

// 56px tabs above the home indicator. Each tab opens its place's own last state, exactly like
// the desktop rail; the People tab says "People" and is named "People & places".
export function PhoneTabBar() {
  const shell = useShell()
  return (
    // At the largest text sizes on a phone the tab names step down a size so each fits whole.
    <nav aria-label="Primary navigation" className="@container shrink-0 border-t panel-divider bg-study-elevated pb-[env(safe-area-inset-bottom)] min-[720px]:hidden">
      <ul role="list" className="grid h-14 grid-cols-5">
        {PRIMARY_NAVIGATION_ITEMS.map((item) => {
          const selected = shell.activePlace === item.identifier
          const Icon = item.icon
          return (
            <li key={item.identifier} className="min-w-0">
              <button
                type="button"
                aria-current={selected ? 'page' : undefined}
                aria-label={item.label === item.shortLabel ? undefined : item.label}
                onClick={() => shell.navigate(item.identifier)}
                className={mergeClassNames(
                  'relative flex size-full flex-col items-center justify-center gap-1 text-study-muted hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent',
                  selected && 'text-study-ink',
                )}
              >
                {selected ? <span aria-hidden="true" className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-study-accent" /> : null}
                <Icon aria-hidden="true" className={mergeClassNames('size-4 shrink-0 fill-current', selected && 'fill-study-accent-text')} />
                <span className={mergeClassNames('max-w-full truncate text-style-meta @max-[14.5rem]:text-xs', selected && 'font-medium')}>{item.shortLabel}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export interface PhoneSearchScreenProperties {
  onClose: () => void
}

// The phone's search: the same field, full screen, with its suggestions in the flow beneath
// it. A modal dialog: the page behind is inert, Tab stays inside, Escape closes, and focus
// returns to the control that opened it.
export function PhoneSearchScreen({ onClose }: PhoneSearchScreenProperties) {
  const dialog = useRef<HTMLDivElement>(null)
  const closeReference = useRef(onClose)
  closeReference.current = onClose

  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        closeReference.current()
        return
      }
      trapTabKey(event, dialog.current)
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      window.requestAnimationFrame(() => {
        if (trigger && document.contains(trigger)) trigger.focus()
      })
    }
  }, [])

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} className="fixed inset-0 z-50 flex flex-col bg-study-base min-[720px]:hidden">
      <div className="flex min-h-0 flex-1 items-start gap-2 px-3 py-2">
        <GlobalSearchField autoFocus layout="inline" className="flex-1" onDone={onClose} onDismiss={onClose} />
        <IconButton label="Close search" onClick={onClose}>
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
    </div>
  )
}
