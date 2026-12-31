// The one frame every place shares. StudyApplication provides it; ApplicationShell renders
// from it (the rail, the back chip, the docked Note), and any component can use it to open
// things without threading callbacks through every screen.
//
// Rules the frame enforces (docs: the clean-app target):
//   - the rail only navigates: Reading, Atlas, People & places, Notes, plus the search field;
//     Library and Settings sit in its footer
//   - a rail item opens that place's own last state and never carries context
//   - every cross-place open records where it came from, so the back chip and browser Back
//     agree
//   - one side panel, only for a subject, on the reader's chosen side; the docked Note takes
//     it while open

import { createContext, useContext } from 'react'

import type { ObjectRef } from '../../domain/object-ref'
import type { AppRoute, AppRouteView, SourceRef } from '../../screens/app-routes'

export type ShellPlace = AppRouteView

// The back chip: where the current view was opened from, and the ordered source being
// stepped through when there is one ("← Rivers of Eden · 2 of 5 ‹ ›").
export interface ShellOrigin {
  label: string
  onBack: () => void
  // Removes the way back (and any stepping) from the current entry in place.
  onDismiss: () => void
  step?: {
    index: number
    total: number
    onPrevious?: () => void
    onNext?: () => void
  }
}

export interface OpenOptions {
  // The ordered source this open belongs to and the 1-based position in it, so Reading can
  // step through it with ‹ ›.
  source?: SourceRef
  item?: number
}

export interface ShellContextValue {
  activePlace: ShellPlace
  // Rail navigation: opens the place's own last state with no context.
  navigate: (place: ShellPlace) => void
  // The back chip for the current entry, or null when it was not opened from elsewhere.
  origin: ShellOrigin | null
  // Opens anything at its home: an entity's page, a map object's atlas card, a passage in
  // Reading, a Note, a highlight in Reading.
  openObject: (ref: ObjectRef, options?: OpenOptions) => void
  // Shows an ordered source on the map (a note, folder, search, an entity's passages, a
  // passage's places).
  showOnMap: (source: SourceRef, options?: { stop?: number }) => void
  // Opens Reading at item `item` (1-based, default 1) of an ordered source, with ‹ › stepping.
  readSource: (source: SourceRef, item?: number) => void
  // The global search: opens the results page for a query.
  search: (query: string) => void
  // The docked Note in the side panel (Note mode).
  noteMode: { open: boolean; noteId: string | null }
  openNoteMode: (noteId?: string | null) => void
  closeNoteMode: () => void
  online: boolean
  // Opens any route in its place and records the origin, exactly like the other opens. For a
  // place's own navigation (its selection, its sub-views) use the workspace's onNavigate.
  openRoute: (route: AppRoute) => void
  // Moves keyboard focus to the one search field (the rail's, or the phone's search screen).
  focusSearch: () => void
  // The query the search results page is showing, so the search field can hold it there;
  // empty everywhere else.
  searchQuery: string
  // Writes any pending edit of the docked Note now. A capture into the docked Note awaits it
  // first, so the appended lines and the reader's typing never race.
  flushDockedNote: () => Promise<void>
}

export const ShellContext = createContext<ShellContextValue | null>(null)

const DETACHED: ShellContextValue = {
  activePlace: 'reading',
  navigate: () => undefined,
  origin: null,
  openObject: () => undefined,
  showOnMap: () => undefined,
  readSource: () => undefined,
  search: () => undefined,
  noteMode: { open: false, noteId: null },
  openNoteMode: () => undefined,
  closeNoteMode: () => undefined,
  online: true,
  openRoute: () => undefined,
  focusSearch: () => undefined,
  searchQuery: '',
  flushDockedNote: () => Promise.resolve(),
}

// Outside the application (isolated component tests, the library build) the frame is
// detached: actions do nothing and nothing is open.
export function useShell(): ShellContextValue {
  return useContext(ShellContext) ?? DETACHED
}
