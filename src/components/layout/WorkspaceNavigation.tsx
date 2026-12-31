import { ChevronDoubleLeftIcon, ChevronDoubleRightIcon, MagnifyingGlassIcon, SignalSlashIcon } from '@heroicons/react/16/solid'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from 'react'

import { LIBRARY_NAVIGATION_ITEM, PRIMARY_NAVIGATION_ITEMS, SETTINGS_NAVIGATION_ITEM } from '../../screens/navigation'
import { mergeClassNames } from '../merge-class-names'
import { Button, IconButton } from '../primitives'
import { GlobalSearchField, type GlobalSearchFieldHandle } from './GlobalSearchField'
import { MinnexAppSwitcher } from './MinnexAppSwitcher'
import { useRailActivity } from './rail-activity'
import { useShell } from './shell-context'

// The rail only navigates. Top to bottom: the Minnex Study wordmark, the one search field,
// the primary places (Reading, Atlas, People & places, Lineage, Notes), an optional compact
// activity card while downloads or indexing run, then a quiet footer with Library, Settings,
// an Offline chip while there is no connection, and the control that minimizes the rail.
// ApplicationShell renders it from the frame (useShell), so it is identical on every screen.
// At large text sizes the places scroll between the fixed top and footer, so nothing is cut off.

export interface NavigationRailHandle {
  // Ctrl/Cmd+K and "/": focus the field, or open it beside the minimized rail.
  openSearch: () => void
}

export interface NavigationRailProperties {
  collapsed: boolean
  compact?: boolean
  canToggle?: boolean
  onToggleCollapsed: () => void
}

const itemClassName = 'flex items-center rounded-lg text-study-muted transition-colors hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent'
const selectedClassName = 'bg-study-surface font-medium text-study-ink inset-ring inset-ring-study-ink/10'

interface RailItemProperties {
  collapsed: boolean
  compact?: boolean
  icon: ComponentType<SVGProps<SVGSVGElement>>
  label: string
  onSelect: () => void
  selected?: boolean
}

function RailItem({ collapsed, compact = false, icon: Icon, label, onSelect, selected = false }: RailItemProperties) {
  return (
    <button
      type="button"
      aria-current={selected ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      title={collapsed ? label : undefined}
      onClick={onSelect}
      className={mergeClassNames(
        itemClassName,
        'nav-rail-item',
        collapsed
          ? (compact ? 'size-9 justify-center' : 'nav-rail-item-collapsed size-10 justify-center')
          : 'min-h-9 w-full gap-3 px-3 py-2 text-style-body max-sm:min-h-11 pointer-coarse:min-h-11',
        selected && selectedClassName,
      )}
    >
      <Icon aria-hidden="true" className={mergeClassNames('size-4 shrink-0 fill-current', selected && 'text-study-accent-text')} />
      {collapsed ? null : <span className="min-w-0 truncate">{label}</span>}
    </button>
  )
}

// Compact background activity/download status slot (matching Minnex Photos' rail download
// card). Completely hidden when idle; Wave C plugs live download/indexing status into
// setRailActivity().
export function RailActivitySlot({ collapsed = false }: { collapsed?: boolean }) {
  const activity = useRailActivity()
  const shell = useShell()
  if (!activity || activity.state === 'idle') return null

  const failed = activity.state === 'failed'
  const clampedProgress = typeof activity.progress === 'number' && Number.isFinite(activity.progress)
    ? Math.max(0, Math.min(1, activity.progress))
    : null
  const handleOpen = activity.onOpen ?? (() => shell.navigate('library'))
  const tooltip = [activity.title, activity.summary, activity.detail].filter(Boolean).join(' — ')

  if (collapsed) {
    return (
      <div className="flex shrink-0 justify-center border-t panel-divider py-2">
        <button
          type="button"
          aria-label={tooltip}
          title={tooltip}
          onClick={handleOpen}
          className={mergeClassNames(
            'relative inline-flex size-9 items-center justify-center rounded-lg bg-study-surface inset-ring focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
            failed ? 'inset-ring-study-danger/35' : 'inset-ring-study-ink/12 hover:bg-study-overlay',
          )}
        >
          <span
            aria-hidden="true"
            className={mergeClassNames(
              'size-2 rounded-full',
              failed ? 'bg-study-danger' : 'animate-pulse bg-study-accent motion-reduce:animate-none',
            )}
          />
        </button>
      </div>
    )
  }

  return (
    <div role="status" aria-live="polite" className="shrink-0 border-t panel-divider px-3 py-2.5">
      <div
        className={mergeClassNames(
          'grid gap-1.5 rounded-lg bg-study-surface p-2.5 inset-ring',
          failed ? 'border-l-2 border-l-study-danger inset-ring-study-danger/30' : 'inset-ring-study-ink/10',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleOpen}
            className="flex min-w-0 items-center gap-1.5 rounded-sm text-left text-style-meta font-medium text-study-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
          >
            <span
              aria-hidden="true"
              className={mergeClassNames(
                'size-1.5 shrink-0 rounded-full',
                failed ? 'bg-study-danger' : 'animate-pulse bg-study-accent motion-reduce:animate-none',
              )}
            />
            <span className="truncate">{activity.title}</span>
          </button>
          {clampedProgress !== null && !failed ? (
            <span className="shrink-0 text-style-meta tabular-nums text-study-faint">{Math.round(clampedProgress * 100)}%</span>
          ) : null}
        </div>
        {!failed ? (
          <div
            role="progressbar"
            aria-label={activity.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clampedProgress !== null ? Math.round(clampedProgress * 100) : undefined}
            className="h-1 w-full overflow-hidden rounded-full bg-study-ink/10"
          >
            <div
              className={mergeClassNames(
                'h-full rounded-full bg-study-accent transition-[width] duration-200 motion-reduce:transition-none',
                clampedProgress === null && 'w-1/3 animate-pulse motion-reduce:animate-none',
              )}
              style={clampedProgress !== null ? { width: `${Math.round(clampedProgress * 100)}%` } : undefined}
            />
          </div>
        ) : null}
        {activity.summary ? (
          <p className={mergeClassNames('text-style-meta tabular-nums', failed ? 'text-study-danger-text' : 'text-study-muted')}>
            {activity.summary}
          </p>
        ) : null}
        {activity.detail ? <p className="truncate text-style-meta text-study-faint">{activity.detail}</p> : null}
        {activity.action ? (
          <div className="pt-0.5">
            <Button tone="secondary" size="compact" onClick={activity.action.onAct}>
              {activity.action.label}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

// Shown only while the browser reports no connection. Everything installed keeps working;
// the chip just says why live extras are quiet.
export function OfflineChip({ compact = false }: { compact?: boolean }) {
  return (
    <span
      role="status"
      title="Offline. Your books, maps and notes still work; live map layers and downloads wait for a connection."
      className={mergeClassNames(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-study-warning/12 text-study-warning-text inset-ring inset-ring-study-warning/25',
        compact ? 'size-8 justify-center' : 'min-h-7 px-2.5 text-style-meta font-medium',
      )}
    >
      <SignalSlashIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
      {compact ? <span className="sr-only">Offline</span> : 'Offline'}
    </span>
  )
}

export const NavigationRail = forwardRef<NavigationRailHandle, NavigationRailProperties>(function NavigationRail(
  { collapsed, compact = false, canToggle = true, onToggleCollapsed },
  reference,
) {
  const shell = useShell()
  const field = useRef<GlobalSearchFieldHandle>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchWrapper = useRef<HTMLDivElement>(null)
  const searchTrigger = useRef<HTMLButtonElement>(null)

  const closeSearch = useCallback((returnFocus: boolean) => {
    setSearchOpen(false)
    if (returnFocus) window.requestAnimationFrame(() => searchTrigger.current?.focus())
  }, [])

  useImperativeHandle(reference, () => ({
    openSearch: () => {
      if (collapsed) setSearchOpen(true)
      else field.current?.focus()
    },
  }), [collapsed])

  // The minimized rail's search card closes on a click or focus elsewhere.
  useEffect(() => {
    if (!searchOpen) return
    const handleOutside = (event: Event) => {
      if (searchWrapper.current && event.target instanceof Node && !searchWrapper.current.contains(event.target)) closeSearch(false)
    }
    document.addEventListener('pointerdown', handleOutside)
    document.addEventListener('focusin', handleOutside)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      document.removeEventListener('focusin', handleOutside)
    }
  }, [closeSearch, searchOpen])

  useEffect(() => {
    if (!collapsed) setSearchOpen(false)
  }, [collapsed])

  const places = (
    <ul role="list" className={mergeClassNames('flex flex-col gap-0.5', collapsed ? (compact ? 'items-center py-1.5' : 'items-center py-3') : 'p-3')}>
      {PRIMARY_NAVIGATION_ITEMS.map((item) => (
        <li key={item.identifier} className={collapsed ? undefined : 'min-w-0'}>
          <RailItem
            collapsed={collapsed}
            compact={compact}
            icon={item.icon}
            label={item.label}
            selected={shell.activePlace === item.identifier}
            onSelect={() => shell.navigate(item.identifier)}
          />
        </li>
      ))}
    </ul>
  )

  const footer = (
    <div className={mergeClassNames('grid gap-0.5 border-t panel-divider', collapsed ? (compact ? 'justify-items-center py-1.5' : 'justify-items-center py-3') : 'p-3')}>
      <RailItem
        collapsed={collapsed}
        compact={compact}
        icon={LIBRARY_NAVIGATION_ITEM.icon}
        label={LIBRARY_NAVIGATION_ITEM.label}
        selected={shell.activePlace === 'library'}
        onSelect={() => shell.navigate('library')}
      />
      <RailItem
        collapsed={collapsed}
        compact={compact}
        icon={SETTINGS_NAVIGATION_ITEM.icon}
        label={SETTINGS_NAVIGATION_ITEM.label}
        selected={shell.activePlace === 'settings'}
        onSelect={() => shell.navigate('settings')}
      />
      {collapsed ? (
        <>
          {shell.online ? null : <div className="py-1"><OfflineChip compact /></div>}
          {canToggle ? (
            <IconButton label="Expand the navigation" title="Expand the navigation" onClick={onToggleCollapsed}>
              <ChevronDoubleRightIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          ) : null}
        </>
      ) : (
        <div className="flex min-h-9 items-center gap-2 ps-1">
          {shell.online ? null : <OfflineChip />}
          {canToggle ? (
            <IconButton label="Minimize the navigation" title="Minimize the navigation" className="ml-auto" onClick={onToggleCollapsed}>
              <ChevronDoubleLeftIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          ) : null}
        </div>
      )}
    </div>
  )

  if (collapsed) {
    return (
      <nav aria-label="Primary navigation" data-rail-compact={compact ? 'true' : undefined} className="flex h-full min-h-0 flex-col">
        <div className="flex h-[56px] shrink-0 items-center justify-center border-b panel-divider">
          <MinnexAppSwitcher placement="rail-collapsed" />
        </div>
        <div
          ref={searchWrapper}
          className={mergeClassNames(
            'relative flex shrink-0 items-center justify-center border-b panel-divider',
            compact ? 'h-10' : 'min-h-12',
          )}
        >
          <IconButton
            ref={searchTrigger}
            label="Search books, notes, people, places and realms"
            title="Search"
            aria-expanded={searchOpen}
            className={compact ? 'size-9' : undefined}
            onClick={() => (searchOpen ? closeSearch(true) : setSearchOpen(true))}
          >
            <MagnifyingGlassIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
          {searchOpen ? (
            <div role="dialog" aria-label="Search" className="absolute top-2 left-full z-40 ml-2 max-h-[calc(100dvh-1rem)] w-80 max-w-[calc(100vw-4.5rem)] overflow-y-auto rounded-xl bg-study-surface p-2 shadow-lg ring-1 ring-study-ink/12 motion-safe:animate-[popover-rise_0.15s_ease-out]">
              <GlobalSearchField autoFocus onDone={() => closeSearch(false)} onDismiss={() => closeSearch(true)} />
            </div>
          ) : null}
        </div>
        <div
          className={mergeClassNames(
            'min-h-0 flex-1 overflow-y-auto overscroll-contain',
            compact && '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          )}
        >
          {places}
        </div>
        <RailActivitySlot collapsed />
        {footer}
      </nav>
    )
  }

  return (
    <nav aria-label="Primary navigation" className="flex h-full min-h-0 flex-col">
      <div className="flex h-[56px] shrink-0 items-center gap-[6px] border-b panel-divider px-[12px]">
        <MinnexAppSwitcher placement="rail-expanded" />
        {/* The name of the application, as plain text: it is not a link that reloads. */}
        <p className="text-reading flex items-baseline text-[1.25rem] leading-none font-medium tracking-[-0.01em] text-study-ink select-none">
          <span>minnex</span>
          <span aria-hidden="true" className="mx-[0.2rem] mb-[0.12rem] inline-block size-[0.375rem] shrink-0 rounded-full bg-study-accent" />
          <span className="sr-only"> </span>
          <span>study</span>
        </p>
      </div>
      <div className="shrink-0 px-3 pt-3">
        <GlobalSearchField ref={field} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{places}</div>
      <RailActivitySlot />
      {footer}
    </nav>
  )
})

// Retired. The shell renders the rail itself, so a screen's own navigation element is never
// shown; this stays only so screens that still build one keep compiling until they stop.
export interface WorkspaceNavigationItem {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  identifier: string
  label: string
}

export interface WorkspaceNavigationProperties {
  activeItem?: string
  className?: string
  footer?: ReactNode
  items?: readonly WorkspaceNavigationItem[]
  onSelect?: (identifier: string) => void
  secondaryContent?: ReactNode
}

export function WorkspaceNavigation(_properties: WorkspaceNavigationProperties) {
  return null
}
