import { XMarkIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

import { isSearchShortcut } from '../../screens/shell-routing'
import { trapTabKey } from '../focus-trap'
import { mergeClassNames } from '../merge-class-names'
import { BackChip, IconButton } from '../primitives'
import { useCollapsePreference } from './collapse-preference'
import { holdDockedNote } from './docked-note-slot'
import { usePanelSide } from './panel-side'
import { PanelSideButton } from './PanelSideButton'
import { PhoneSearchScreen, PhoneTabBar, PhoneTopBar } from './PhoneNavigation'
import { registerSearchOpener } from './search-opener'
import { useShell } from './shell-context'
import { DOCKED_PANEL_MIN_WIDTH_REM, resolveEffectiveRailCollapsed, shellLayoutFlags, useShellLayoutMode } from './shell-layout'
import { sidePanelDocks, useScaledMinWidth } from './text-scale'
import { NavigationRail, type NavigationRailHandle } from './WorkspaceNavigation'

// The one frame every place lives in.
//
//   rail          the search field, the four places, Library and Settings (desktop); a top
//                 bar and a bottom tab bar on phones. Rendered here from the frame
//                 (useShell), never by a screen.
//   header        the screen's one header row, led by the way back ("← Rivers of Eden") when
//                 the view was opened from somewhere else
//   side panel    only for a subject: the selected thing, or the docked Note. It is open
//                 whenever it is present; ✕ and Escape close it. It docks on the reader's
//                 chosen side (panel-side.ts: right unless moved). On desktop (>= 64rem /
//                 1024px) it always docks in-flow as a real split column; on tablet-portrait
//                 and phone-landscape it opens as a non-blocking side panel without inert or
//                 scrim; only phone-portrait (< 720px) uses a full-screen modal drawer/sheet.

export interface ApplicationShellProperties {
  children: ReactNode
  className?: string
  // The screen's header row. Without one (a full-bleed map) the screen places the way back
  // itself with ShellBackChip and `originPlacement="screen"`.
  header?: ReactNode
  // The selected thing's panel, or null when nothing is selected. An inspector that renders
  // nothing must be passed as null, never as an element, or an empty column would show.
  inspector?: ReactNode
  // The subject's name ("Genesis 2:14", "Abraham"): names the panel and its ✕ for assistive
  // technology. A screen that passes it (with onCloseInspector) gets the ✕ and Escape.
  inspectorLabel?: string
  // ✕, Escape, or the drawer's scrim: the screen clears its selection.
  onCloseInspector?: () => void
  // Where the way back appears on desktop: led into the header row (the default), or placed
  // by the screen itself. Phones always show it in the top bar.
  originPlacement?: 'header' | 'screen'
  // True when the active screen hosts the docked Note inside its own unified drawer (such as
  // the Atlas's Note | Stops drawer), preventing a duplicate 320px Note panel beside it.
  suppressDockedNote?: boolean
  // Retired with the collapsible inspector rails: a present panel is simply open. Still
  // accepted so screens that pass them keep compiling. The atlas's legacy explore pane manages
  // its own collapse, so its collapsed width is honoured until that pane is rebuilt.
  inspectorColumn?: { collapsed: boolean; label: string }
  inspectorPanel?: { label: string; storageKey: string }
  // Retired: the shell renders the rail itself; a screen's own navigation is ignored.
  navigation?: ReactNode
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'range', 'reset', 'submit', 'color', 'file', 'image'].includes(target.type)
  return false
}

// The way back for the current view, for a screen that places it itself (a full-bleed map).
export function ShellBackChip({ className }: { className?: string }) {
  const origin = useShell().origin
  if (!origin) return null
  return <BackChip className={className} label={origin.label} onBack={origin.onBack} onDismiss={origin.onDismiss} step={origin.step} />
}

export function ApplicationShell({
  children,
  className,
  header,
  inspector,
  inspectorColumn,
  inspectorLabel,
  inspectorPanel,
  onCloseInspector,
  originPlacement = 'header',
  suppressDockedNote = false,
}: ApplicationShellProperties) {
  const shell = useShell()
  const layoutMode = useShellLayoutMode()
  const layout = shellLayoutFlags(layoutMode)
  const windowWide = useMediaQuery(`(min-width: ${DOCKED_PANEL_MIN_WIDTH_REM}rem)`)
  const panelFits = useScaledMinWidth(DOCKED_PANEL_MIN_WIDTH_REM)
  // Desktop remembers the reader's rail collapse preference; tablet portrait defaults to 56px
  // without overwriting it, and phone landscape stays compact at 56px.
  const [desktopRailCollapsed, setDesktopRailCollapsed] = useCollapsePreference('navigation-rail')
  const [tabletRailExpanded, setTabletRailExpanded] = useState(false)
  const railCollapsed = resolveEffectiveRailCollapsed(layoutMode, desktopRailCollapsed, tabletRailExpanded)
  const handleToggleRailCollapsed = useCallback(() => {
    if (layoutMode === 'tablet-portrait') setTabletRailExpanded((current) => !current)
    else if (layoutMode === 'desktop') setDesktopRailCollapsed(!desktopRailCollapsed)
  }, [desktopRailCollapsed, layoutMode, setDesktopRailCollapsed])
  const [panelSide] = usePanelSide()
  const panelOnLeft = panelSide === 'left'
  // The divider faces the content, on whichever side the panel docks.
  const panelEdge = panelOnLeft ? 'border-r' : 'border-l'
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false)
  const rail = useRef<NavigationRailHandle>(null)
  const main = useRef<HTMLElement>(null)
  const inspectorDialog = useRef<HTMLElement>(null)
  const inspectorClose = useRef<HTMLButtonElement>(null)
  const inspectorTrigger = useRef<HTMLElement | null>(null)
  const noteSheet = useRef<HTMLDivElement>(null)

  // The docked Note takes the side panel everywhere except Notes (which is itself the editor)
  // or a screen hosting the Note inside its own unified side drawer (suppressDockedNote).
  const dockedNote = !suppressDockedNote && shell.noteMode.open && shell.activePlace !== 'notes'
  const inspectorPresent = Boolean(inspector)
  // The docked side panel needs 64rem (1024px) of the current text size, and on desktop
  // (>= 1024px) it always docks in-flow as a real split column so laptop/trackpad flows never
  // fall into an inert focus-stealing modal dialog.
  const panelDocked = useRef(panelFits && windowWide)
  panelDocked.current = sidePanelDocks(panelDocked.current, {
    fits: panelFits,
    panelOpen: inspectorPresent || dockedNote || Boolean(inspectorPanel) || Boolean(inspectorColumn),
    windowWide,
  })
  const wide = layoutMode === 'desktop' || panelDocked.current
  const closable = Boolean(inspectorLabel && onCloseInspector)
  const panelLabel = inspectorLabel ?? inspectorPanel?.label ?? inspectorColumn?.label ?? 'Details'
  const inspectorOverlayOpen = inspectorPresent && !wide && Boolean(onCloseInspector) && !dockedNote
  const noteOverlayOpen = dockedNote && !wide
  // Only phone-portrait (< 720px) turns the side panel into an inert modal dialog with scrim;
  // tablet-portrait and phone-landscape keep the main workspace interactive and non-inert.
  const overlayIsModal = layout.usesPhoneChrome
  const inspectorDrawerOpen = inspectorOverlayOpen && overlayIsModal
  const noteSheetOpen = noteOverlayOpen && overlayIsModal
  const inspectorFloatingPanelOpen = inspectorOverlayOpen && !overlayIsModal
  const noteFloatingPanelOpen = noteOverlayOpen && !overlayIsModal
  const modalOpen = inspectorDrawerOpen || noteSheetOpen || phoneSearchOpen

  // The control that selected the subject gets focus back when its panel closes. Captured as
  // the panel appears, before anything inside it can take focus.
  useLayoutEffect(() => {
    if (inspectorPresent) inspectorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }, [inspectorPresent])

  const closeInspector = useCallback(() => {
    onCloseInspector?.()
    window.requestAnimationFrame(() => {
      // A trigger that was drawn again meanwhile (its list regrouped under a new heading) is
      // found again by its id; one that is gone or out of view hands focus to the page.
      const captured = inspectorTrigger.current
      const trigger = captured && !document.contains(captured) && captured.id ? document.getElementById(captured.id) : captured
      if (trigger && document.contains(trigger) && !trigger.closest('[inert]') && trigger.getClientRects().length > 0) trigger.focus()
      else main.current?.focus()
    })
  }, [onCloseInspector])

  // Latest-ref indirection: the focus-trap effects below run once per open/close transition,
  // whatever the screen passes as a (possibly non-memoized) close handler.
  const closeInspectorReference = useRef(closeInspector)
  closeInspectorReference.current = closeInspector

  useEffect(() => {
    if (!inspectorDrawerOpen) return
    inspectorClose.current?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        closeInspectorReference.current()
        return
      }
      trapTabKey(event, inspectorDialog.current)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [inspectorDrawerOpen])

  // The Note's sheet below 80rem: a modal dialog over an inert page. The Note itself handles
  // Escape and focus return; the sheet keeps Tab inside and catches focus left behind when
  // the viewport narrows with the Note open.
  useEffect(() => {
    if (!noteSheetOpen) return
    const sheet = noteSheet.current
    if (sheet && !sheet.contains(document.activeElement)) sheet.focus()
    const handleKey = (event: KeyboardEvent) => trapTabKey(event, noteSheet.current)
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [noteSheetOpen])

  useEffect(() => {
    if (layout.usesRail) setPhoneSearchOpen(false)
  }, [layout.usesRail])

  // Ctrl/Cmd+K and "/" open the one search field from anywhere outside a dialog.
  const openSearch = useCallback(() => {
    if (layout.usesRail) rail.current?.openSearch()
    else setPhoneSearchOpen(true)
  }, [layout.usesRail])
  const modalOpenReference = useRef(modalOpen)
  modalOpenReference.current = modalOpen
  useEffect(() => registerSearchOpener(() => {
    if (!modalOpenReference.current) openSearch()
  }), [openSearch])
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || modalOpenReference.current) return
      if (!isSearchShortcut(event.key, { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey }, isTyping(event.target))) return
      event.preventDefault()
      openSearch()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [openSearch])

  // Escape inside the panel closes it, unless something inside it (a menu, a popover that
  // listens on the document) used the key first. That is only known once the whole dispatch
  // has run, so the decision waits a task.
  const handleInspectorKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    const native = event.nativeEvent
    window.setTimeout(() => {
      if (!native.defaultPrevented) closeInspectorReference.current()
    }, 0)
  }

  // --- the side column (docked in-flow on desktop >= 64rem / 1024px) ------------------
  const dockedColumnWidth = 'w-72 max-w-[42vw] xl:w-80 2xl:w-[22rem]'
  let sideColumn: ReactNode = null
  if (wide && dockedNote) {
    sideColumn = (
      <aside aria-label="Note" className={mergeClassNames('flex min-h-0 shrink-0 flex-col panel-divider bg-study-elevated', dockedColumnWidth, panelEdge)}>
        <div ref={holdDockedNote} className="flex min-h-0 flex-1 flex-col" />
      </aside>
    )
  } else if (wide && inspectorPresent) {
    if (closable) {
      sideColumn = (
        <aside aria-label={panelLabel} onKeyDown={handleInspectorKey} className={mergeClassNames('flex min-h-0 shrink-0 flex-col panel-divider bg-study-elevated', dockedColumnWidth, panelEdge)}>
          {/* As tall as the rail's name row, so the dividers line up when the panel docks beside it. */}
          <div className="flex min-h-14 shrink-0 items-center justify-end gap-1 border-b panel-divider px-2">
            <PanelSideButton />
            <IconButton label={`Close ${panelLabel}`} title="Close" onClick={closeInspector}>
              <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{inspector}</div>
        </aside>
      )
    } else if (inspectorColumn) {
      sideColumn = (
        <aside
          aria-label={panelLabel}
          className={mergeClassNames(
            'min-h-0 shrink-0 overscroll-contain panel-divider bg-study-elevated',
            panelEdge,
            inspectorColumn.collapsed ? 'w-11 overflow-hidden' : mergeClassNames('overflow-auto', dockedColumnWidth),
          )}
        >
          {inspector}
        </aside>
      )
    } else {
      sideColumn = (
        <aside aria-label={panelLabel} className={mergeClassNames('flex min-h-0 shrink-0 flex-col panel-divider bg-study-elevated', dockedColumnWidth, panelEdge)}>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{inspector}</div>
        </aside>
      )
    }
  }

  // --- the header row ------------------------------------------------------------------
  // The way back leads the row whenever the rail is shown (giving way first when space is
  // short: it is capped, the screen's title is not); phone portrait shows it in PhoneTopBar.
  const origin = originPlacement === 'header' ? shell.origin : null
  let headerArea: ReactNode = null
  if (origin) {
    if (layout.usesPhoneChrome) {
      headerArea = header ? <header className="shrink-0 border-b panel-divider bg-study-base">{header}</header> : null
    } else {
      headerArea = (
        <header className="flex min-w-0 shrink-0 items-start border-b panel-divider bg-study-base">
          <div className="flex max-w-[40%] min-w-0 shrink-0 pt-2 ps-3 sm:ps-4">
            <BackChip label={origin.label} onBack={origin.onBack} onDismiss={origin.onDismiss} step={origin.step} />
          </div>
          {header ? <div className="min-w-0 flex-1">{header}</div> : <div className="min-h-14 flex-1" />}
        </header>
      )
    }
  } else if (header) {
    headerArea = <header className="shrink-0 border-b panel-divider bg-study-base">{header}</header>
  }

  return (
    <div
      data-shell-mode={layoutMode}
      className={mergeClassNames(
        // The whole application is locked to the viewport at every width: the shell never
        // scrolls as a page (no content can ever disappear above a blank overscroll), and
        // each pane — navigation, main content, details — scrolls independently instead.
        // `fixed inset-0` (not just h-dvh) so the shell is out of document flow entirely:
        // fixed boxes are excluded from the page's scrollable overflow, which keeps deep
        // pane content from inflating the document and reopening page-level scrolling.
        'isolate fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-study-base text-study-ink',
        className,
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col" inert={modalOpen ? true : undefined} aria-hidden={modalOpen || undefined}>
        {layout.usesPhoneChrome ? <PhoneTopBar onOpenSearch={() => setPhoneSearchOpen(true)} /> : null}

        <div className="flex min-h-0 flex-1">
          {layout.usesRail ? (
            <aside
              data-shell-rail={layoutMode}
              style={
                layoutMode === 'phone-landscape'
                  ? {
                      paddingLeft: 'env(safe-area-inset-left, 0px)',
                      width: 'calc(56px + env(safe-area-inset-left, 0px))',
                    }
                  : undefined
              }
              className={mergeClassNames(
                'min-h-0 shrink-0 border-r panel-divider bg-study-elevated',
                railCollapsed ? 'w-[56px]' : 'w-60 2xl:w-64',
              )}
            >
              <NavigationRail
                ref={rail}
                collapsed={railCollapsed}
                compact={layout.compactRail}
                canToggle={layout.railCanToggle}
                onToggleCollapsed={handleToggleRailCollapsed}
              />
            </aside>
          ) : null}

          {/* Document order follows the screen, so Tab meets the panel where it is seen. */}
          {panelOnLeft ? sideColumn : null}

          <div
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            style={
              layoutMode === 'phone-landscape'
                ? { paddingRight: 'env(safe-area-inset-right, 0px)' }
                : undefined
            }
          >
            {headerArea}
            <main ref={main} tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain outline-none">{children}</main>

            {inspectorFloatingPanelOpen ? (
              <div className="pointer-events-none absolute inset-0 z-40 flex">
                <aside
                  aria-label={panelLabel}
                  onKeyDown={handleInspectorKey}
                  className={mergeClassNames(
                    'pointer-events-auto flex h-full w-[min(86%,20rem)] flex-col panel-divider bg-study-elevated shadow-2xl',
                    panelOnLeft ? 'mr-auto' : 'ml-auto',
                    panelEdge,
                  )}
                >
                  <div className="flex min-h-14 shrink-0 items-center justify-end gap-1 border-b panel-divider bg-study-elevated px-2">
                    <PanelSideButton />
                    <IconButton label={`Close ${panelLabel}`} title="Close" onClick={closeInspector}>
                      <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
                    </IconButton>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{inspector}</div>
                </aside>
              </div>
            ) : null}

            {noteFloatingPanelOpen ? (
              <div className="pointer-events-none absolute inset-0 z-40 flex">
                <aside
                  aria-label="Note"
                  className={mergeClassNames(
                    'pointer-events-auto flex h-full w-[min(86%,20rem)] flex-col panel-divider bg-study-base shadow-2xl',
                    panelOnLeft ? 'mr-auto' : 'ml-auto',
                    panelEdge,
                  )}
                >
                  <div ref={holdDockedNote} className="flex min-h-0 flex-1 flex-col" />
                </aside>
              </div>
            ) : null}
          </div>

          {panelOnLeft ? null : sideColumn}
        </div>

        {layout.usesPhoneChrome ? <PhoneTabBar /> : null}
      </div>

      {inspectorDrawerOpen ? (
        <div className="fixed inset-0 z-50">
          <button type="button" aria-label={`Close ${panelLabel}`} className="absolute inset-0 bg-study-scrim/70" onClick={closeInspector} />
          <aside
            ref={inspectorDialog}
            role="dialog"
            aria-modal="true"
            aria-label={panelLabel}
            tabIndex={-1}
            className={mergeClassNames('relative flex h-full w-[min(92vw,24rem)] flex-col panel-divider bg-study-elevated shadow-2xl', panelOnLeft ? 'mr-auto' : 'ml-auto', panelEdge)}
          >
            <div className="sticky top-0 z-10 flex min-h-14 justify-end border-b panel-divider bg-study-elevated px-3 py-2">
              <IconButton ref={inspectorClose} label={`Close ${panelLabel}`} onClick={closeInspector}>
                <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
              </IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain">{inspector}</div>
          </aside>
        </div>
      ) : null}

      {noteSheetOpen ? (
        <div className="fixed inset-0 z-50">
          <button type="button" tabIndex={-1} aria-label="Close the note" className="absolute inset-0 bg-study-scrim/70 max-sm:hidden" onClick={shell.closeNoteMode} />
          <div
            ref={noteSheet}
            role="dialog"
            aria-modal="true"
            aria-label="Note"
            tabIndex={-1}
            className={mergeClassNames(
              'relative flex h-full w-full flex-col bg-study-base shadow-2xl outline-none sm:w-[min(92vw,24rem)] sm:panel-divider',
              panelOnLeft ? 'mr-auto sm:border-r' : 'ml-auto sm:border-l',
            )}
          >
            <div ref={holdDockedNote} className="flex min-h-0 flex-1 flex-col" />
          </div>
        </div>
      ) : null}

      {phoneSearchOpen && layout.usesPhoneChrome ? <PhoneSearchScreen onClose={() => setPhoneSearchOpen(false)} /> : null}
    </div>
  )
}
