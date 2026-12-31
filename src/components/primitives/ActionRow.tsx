import { EllipsisHorizontalIcon } from '@heroicons/react/16/solid'
import { useEffect, useRef, useState } from 'react'

import { mergeClassNames } from '../merge-class-names'
import { queryFocusable } from '../focus-trap'
import { splitActionRow, type ActionRowItem } from './action-row-split'
import { Button } from './Button'
import { IconButton } from './IconButton'

// One primary action per entity, at most two quiet actions beside it, and a labeled
// overflow menu for the rest. Replaces stacked button columns and rows of identical
// buttons; every overflow item carries its full label ("Show Gethsemane on the map")
// so screen readers hear the entity, not a bare repeated verb.

export interface ActionRowProperties {
  className?: string
  /** Names the overflow control for assistive tech ("More actions for Gethsemane"). */
  overflowLabel: string
  primary: ActionRowItem
  secondary?: readonly ActionRowItem[]
}

export function ActionRow({ className, overflowLabel, primary, secondary = [] }: ActionRowProperties) {
  const { primary: primaryAction, quiet, overflow } = splitActionRow(primary, secondary)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuWrapper = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const menuItems = () => [...(menuWrapper.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled') ?? [])]
    menuItems()[0]?.focus()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenuOpen(false)
        return
      }
      // The menu keyboard pattern: arrows cycle, Home/End jump; focus stays inside.
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const items = menuItems()
      if (items.length === 0) return
      event.preventDefault()
      const activeIndex = items.findIndex((item) => item === document.activeElement)
      if (event.key === 'Home') items[0].focus()
      else if (event.key === 'End') items[items.length - 1].focus()
      else if (event.key === 'ArrowDown') items[(activeIndex + 1 + items.length) % items.length].focus()
      else items[(activeIndex - 1 + items.length) % items.length].focus()
    }
    const handlePointer = (event: PointerEvent) => {
      if (menuWrapper.current && event.target instanceof Node && !menuWrapper.current.contains(event.target)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('pointerdown', handlePointer)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('pointerdown', handlePointer)
      queryFocusable(menuWrapper.current)[0]?.focus()
    }
  }, [menuOpen])

  return (
    <div className={mergeClassNames('flex flex-wrap items-center gap-2', className)}>
      <Button tone="primary" size="compact" disabled={primaryAction.disabled} onClick={primaryAction.onSelect}>
        {primaryAction.shortLabel ?? primaryAction.label}
      </Button>
      {quiet.map((action) => (
        <Button
          key={action.label}
          tone="secondary"
          size="compact"
          disabled={action.disabled}
          aria-label={action.label}
          onClick={action.onSelect}
        >
          {action.shortLabel ?? action.label}
        </Button>
      ))}
      {overflow.length > 0 ? (
        <div ref={menuWrapper} className="relative">
          <IconButton
            label={overflowLabel}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <EllipsisHorizontalIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
          {menuOpen ? (
            <div
              role="menu"
              aria-label={overflowLabel}
              className="absolute end-0 top-full z-30 mt-1 grid min-w-52 gap-0.5 rounded-lg bg-study-overlay p-1 shadow-lg ring-1 ring-study-ink/10"
            >
              {overflow.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={() => {
                    setMenuOpen(false)
                    action.onSelect()
                  }}
                  className="rounded-md px-3 py-2 text-start text-style-body text-study-text hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent disabled:text-study-dim"
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
