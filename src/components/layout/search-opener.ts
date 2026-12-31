// How the rest of the application reaches the one search field. The field belongs to the
// shell on screen (the rail's field, its collapsed popover, or the phone's search screen),
// and only that shell knows which one is showing, so it registers how to open it here.

let opener: (() => void) | null = null

export function registerSearchOpener(open: () => void): () => void {
  opener = open
  return () => {
    if (opener === open) opener = null
  }
}

export function openGlobalSearch() {
  opener?.()
}
