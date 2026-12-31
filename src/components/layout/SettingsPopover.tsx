import { Cog6ToothIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { PINNED_GAP, SegmentedControl, usePinnedPlace } from '../primitives'
import { useThemePreference, type ThemePreference } from '../theme'
import { TextScaleControl } from './TextScaleControl'
import { usePanelSide, type PanelSide } from './panel-side'
import { textScalePercent, useTextScale } from './text-scale'

const THEME_OPTIONS: readonly { label: string; value: ThemePreference }[] = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
]

const PANEL_SIDE_OPTIONS: readonly { label: string; value: PanelSide }[] = [
  { label: 'Right', value: 'right' },
  { label: 'Left', value: 'left' },
]

// Everything there is to set but the text size: the appearance, the side the side panel opens
// on, and where the reader's things live. The choices persist across restarts; the appearance
// applies before first paint, and "System" follows the operating system's appearance live.
// Phones open panels as sheets, so the side is offered only where it shows.
export function AppearanceSettings({ className }: { className?: string }) {
  const { preference, setPreference } = useThemePreference()
  const [panelSide, setPanelSide] = usePanelSide()
  return (
    <div className={mergeClassNames('grid gap-3', className)}>
      <div className="grid gap-1.5">
        <p aria-hidden="true" className="text-style-label">Appearance</p>
        <SegmentedControl label="Appearance" options={THEME_OPTIONS} value={preference} onChange={setPreference} className="flex-wrap" />
      </div>
      <div className="grid gap-1.5 max-sm:hidden">
        <p aria-hidden="true" className="text-style-label">Side panel</p>
        <SegmentedControl label="Side panel" options={PANEL_SIDE_OPTIONS} value={panelSide} onChange={setPanelSide} className="flex-wrap" />
        <p className="text-pretty text-style-meta">Details, map cards and your docked note open on this side.</p>
      </div>
      <p className="text-pretty text-style-meta">Your books, maps, and notes are stored on this device.</p>
    </div>
  )
}

// The text size in a card. Its card never moves while it is open, and this row is set in pixels
// at the edge the card is pinned to, outside whatever scrolls, so the buttons stay under the
// pointer at every size: the foot of the Settings card, the head of the phone's menu.
export function TextScaleRow({ className }: { className?: string }) {
  const [scale] = useTextScale()
  return (
    <div className={mergeClassNames('flex h-[44px] shrink-0 items-center gap-[12px]', className)}>
      <TextScaleControl size="comfortable" />
      {/* The number stays whole; where the row is short of room the words give way. */}
      <p aria-hidden="true" className="flex min-w-0 gap-[0.35em] text-style-label">
        <span className="min-w-0 truncate">Text size</span>
        <span className="shrink-0">{textScalePercent(scale)}</span>
      </p>
    </div>
  )
}

export interface SettingsPopoverProperties {
  // The minimized rail shows the gear alone and opens the card to its side.
  collapsed?: boolean
}

// The rail footer's Settings: a quiet button that opens a small card above it. Escape and a
// click elsewhere close it; focus moves into the card as it opens and back to the button
// when it closes. The card's foot is pinned where it opened (the button moves with the text
// size, the card does not), and it grows upward, scrolling within the room above.
export function SettingsPopover({ collapsed = false }: SettingsPopoverProperties) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const cardId = useId()

  const measurePlace = useCallback((): CSSProperties | null => {
    const box = wrapper.current?.getBoundingClientRect()
    if (!box) return null
    const bottom = window.innerHeight - (collapsed ? box.bottom : box.top - PINNED_GAP)
    return {
      bottom,
      left: collapsed ? box.right + PINNED_GAP : box.left,
      maxHeight: window.innerHeight - bottom - PINNED_GAP,
    }
  }, [collapsed])
  const place = usePinnedPlace(open, measurePlace)

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) window.requestAnimationFrame(() => trigger.current?.focus())
  }, [])

  useEffect(() => {
    if (!open) return
    card.current?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close(true)
    }
    const handlePointer = (event: PointerEvent) => {
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) close(false)
    }
    const handleFocus = (event: FocusEvent) => {
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) close(false)
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('focusin', handleFocus)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('focusin', handleFocus)
    }
  }, [close, open])

  return (
    <div ref={wrapper} className={mergeClassNames('relative', collapsed && 'flex justify-center')}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        aria-label={collapsed ? 'Settings' : undefined}
        title={collapsed ? 'Settings' : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
        className={mergeClassNames(
          'flex items-center rounded-lg text-study-muted transition-colors hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
          collapsed ? 'size-10 justify-center' : 'min-h-9 w-full gap-3 px-3 py-2 text-style-body max-sm:min-h-11 pointer-coarse:min-h-11',
          open && 'bg-study-surface font-medium text-study-ink inset-ring inset-ring-study-ink/10',
        )}
      >
        <Cog6ToothIcon aria-hidden="true" className={mergeClassNames('size-4 shrink-0 fill-current', open && 'text-study-accent-text')} />
        {collapsed ? null : <span className="min-w-0 truncate">Settings</span>}
      </button>
      {open ? (
        <div
          ref={card}
          id={cardId}
          role="dialog"
          aria-label="Settings"
          // A press on the card's text moves focus to the card itself, never to a focusable
          // container around it, so it never reads as a press outside.
          tabIndex={-1}
          style={place}
          className="fixed z-40 flex w-72 flex-col rounded-xl bg-study-surface shadow-lg ring-1 ring-study-ink/12 outline-none motion-safe:animate-[popover-rise_0.15s_ease-out]"
        >
          <AppearanceSettings className="min-h-0 overflow-y-auto overscroll-contain p-4 pb-3" />
          <TextScaleRow className="mx-[16px] mb-[12px]" />
        </div>
      ) : null}
    </div>
  )
}
