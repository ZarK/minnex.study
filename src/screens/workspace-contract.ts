// What every place receives from the application, and the one way it reports back.
//
// A place is driven by its route: whatever a link should restore (the verse, the selection,
// the shown source, the open note) lives in `route`, and the place reacts to a new route in
// place, because Back and Forward deliver one without remounting anything. When the reader
// changes the place's own state, the place reports the new route through `onNavigate`.
//
// Opening something in another place never goes through these properties: use the frame's
// actions from useShell() (openObject, showOnMap, readSource, search, navigate, openRoute,
// openNoteMode), which record where the reader came from so the back chip and browser Back
// agree. Continuous view state that must survive Back but not live in the URL (a map camera,
// open sections, a scroll anchor) goes through readViewState / writeViewState
// (src/screens/view-state.ts).

import type { AppRoute } from './app-routes'

export interface WorkspaceProperties {
  // This place's current route (route.view is always this place). Every piece of state a
  // link should restore lives here: the verse, the selection, the shown source, the open note.
  route: AppRoute
  // Report a change of this place's own state. 'push' for discrete jumps (selecting
  // something, opening a verse, opening a note); 'replace' for settles, scrubs and
  // keystrokes. `title` is the human label of the new state ("Genesis 2:14", "Rivers of
  // Eden", "Abraham", "Map · 48 CE"); another place shows it on its back chip when it
  // records this one as its origin.
  onNavigate: (route: AppRoute, options: { mode: 'push' | 'replace'; title?: string }) => void
}
