// The docked Note lives in one element for the whole session. StudyApplication renders the
// Note panel into it once (a portal), and whichever ApplicationShell is on screen moves the
// element into its side column, or into the phone sheet. Moving the element never remounts
// the panel, so a Note being written survives every change of place: the caret's text, an
// unsaved edit, a save in flight.

let slot: HTMLDivElement | null = null

export function dockedNoteSlot(): HTMLDivElement {
  if (!slot) {
    slot = document.createElement('div')
    slot.className = 'flex h-full min-h-0 flex-1 flex-col'
  }
  return slot
}

// A ref callback for the element that should hold the docked Note right now.
export function holdDockedNote(holder: HTMLElement | null) {
  if (holder) holder.appendChild(dockedNoteSlot())
}
