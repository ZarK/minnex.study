import { DocumentPlusIcon } from '@heroicons/react/16/solid'
import { useCallback, useId, useRef, type MouseEvent } from 'react'

import type { NoteOrigin } from '../../domain/notes'
import { useShell } from '../layout/shell-context'
import { mergeClassNames } from '../merge-class-names'
import { Button, IconButton } from '../primitives'
import { closeAddToNoteChooser, openAddToNoteChooser, useOpenAddToNoteChooser } from './AddToNoteChooser'
import { EMPTY_CAPTURE_EXPLANATION, type CaptureItems } from './capture'

// "Add to note", the one way a reader collects anything: a verse, a highlight, a person, a
// place, a realm, a set of search results, a person's passages. It opens the note chooser and
// writes the items as visible lines at the end of the chosen note's text, so the note text is
// the list and its order. Build the items with the helpers in ./capture (passageItem,
// entityItem, featureItem, highlightItem, sourceListItems).

export interface AddToNoteButtonProperties {
  // The lines to add, or a function that produces them when the reader picks a note (a set
  // that still has to be loaded). Resolving to nothing says so instead of adding nothing.
  items: CaptureItems
  // For a set: the heading line it is written under ("Eden — search results", "Abraham's
  // passages"), and the title of a note started from it.
  heading?: string
  // The title of a note started from this capture, when the heading or the one item's label
  // is not the right one.
  newNoteTitle?: string
  // Recorded on a note started from this capture (a search keeps its query, time, and count).
  origin?: NoteOrigin
  // "Add to note" by default; a set names its size ("Add 47 passages to a note", see
  // addToNoteLabel in ./capture).
  label?: string
  tone?: 'primary' | 'secondary' | 'ghost'
  size?: 'compact' | 'default'
  // An icon button with the label as its accessible name.
  iconOnly?: boolean
  disabled?: boolean
  className?: string
}

// What useAddToNote opens the chooser with: the same capture, anchored to a control of the
// caller's own (a menu's button, the control that had focus).
export type AddToNoteRequest = Omit<AddToNoteButtonProperties, 'label' | 'tone' | 'size' | 'iconOnly' | 'className' | 'disabled'> & {
  anchor: HTMLElement
}

// A button that has nothing to add says why, by tooltip and as its description, and looks
// unavailable while staying focusable so the reason can be reached by keyboard.
const EMPTY_BUTTON_CLASSES: Record<NonNullable<AddToNoteButtonProperties['tone']>, string> = {
  primary: 'aria-disabled:cursor-not-allowed aria-disabled:bg-study-subtle aria-disabled:text-study-faint aria-disabled:ring-study-subtle',
  secondary: 'aria-disabled:cursor-not-allowed aria-disabled:text-study-dim aria-disabled:hover:bg-study-surface',
  ghost: 'aria-disabled:cursor-not-allowed aria-disabled:text-study-dim aria-disabled:hover:bg-transparent aria-disabled:hover:text-study-dim',
}
const EMPTY_ICON_BUTTON_CLASSES = 'aria-disabled:cursor-not-allowed aria-disabled:text-study-dim aria-disabled:hover:bg-transparent aria-disabled:hover:text-study-dim'

export function AddToNoteButton({
  className,
  disabled = false,
  heading,
  iconOnly = false,
  items,
  label = 'Add to note',
  newNoteTitle,
  origin,
  size = 'default',
  tone = 'secondary',
}: AddToNoteButtonProperties) {
  const openerId = useId()
  const shell = useShell()
  const latestShell = useRef(shell)
  latestShell.current = shell
  const expanded = useOpenAddToNoteChooser() === openerId
  const empty = typeof items !== 'function' && items.length === 0

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    if (empty) return
    if (expanded) {
      closeAddToNoteChooser()
      return
    }
    openAddToNoteChooser({ items, heading, newNoteTitle, origin, anchor: event.currentTarget, openerId, shell: () => latestShell.current })
  }

  const shared = {
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': expanded,
    'aria-disabled': empty || undefined,
    title: empty ? EMPTY_CAPTURE_EXPLANATION : undefined,
    disabled,
    onClick: toggle,
  }

  if (iconOnly) {
    return (
      <IconButton label={label} className={mergeClassNames(EMPTY_ICON_BUTTON_CLASSES, className)} {...shared}>
        <DocumentPlusIcon aria-hidden="true" className="size-4 fill-current" />
      </IconButton>
    )
  }
  return (
    <Button tone={tone} size={size === 'compact' ? 'compact' : 'regular'} className={mergeClassNames(EMPTY_BUTTON_CLASSES[tone], className)} {...shared}>
      <DocumentPlusIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
      {label}
    </Button>
  )
}

// For menus and keyboard paths that have no button of their own: opens the same chooser,
// anchored to the control the caller names.
export function useAddToNote(): (request: AddToNoteRequest) => void {
  const shell = useShell()
  const latestShell = useRef(shell)
  latestShell.current = shell
  return useCallback((request: AddToNoteRequest) => {
    openAddToNoteChooser({ ...request, shell: () => latestShell.current })
  }, [])
}
