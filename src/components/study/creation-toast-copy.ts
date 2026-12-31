// The three creation toasts' verbatim copy (mockup 14; issue #48 criterion 2), in one
// place so the words carry an automated oracle instead of living inline in three
// workspaces. Titles are already human ("Jerusalem — search results") by the time they
// arrive here — no quoting of any kind is added around them.
//
// Tests import this module directly under Node's type stripping, so only erasable
// TypeScript syntax may appear.

export function savedSearchToastMessage(title: string, passageCount: number): string {
  return `Saved ${title}, ${passageCount} passage${passageCount === 1 ? '' : 's'}`
}

export function addedToListToastMessage(listTitle: string): string {
  return `Added to ${listTitle}`
}

export const PRESET_SAVED_TOAST_MESSAGE = 'Layer preset saved'
