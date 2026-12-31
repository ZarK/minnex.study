// The channels between the places a reader works in and the Note editors.
//
//   publishNoteTargets   a workspace says what the reader is looking at right now (the
//                        current passage, a selected place, a focused person), as typed
//                        targets with the labels the workspace already shows. The editor's
//                        link picker offers them as "Here".
//   registerOpenNoteEditor
//                        an editor that shows a Note says so while it does, so "Add to note"
//                        (AddToNoteButton) can save the reader's pending typing before it
//                        writes into that Note and then hand the editor the new text.
//
// Nothing here invents a target or a label: with nothing published the picker offers none.

import { useSyncExternalStore } from 'react'

import type { LinkSuggestion, NoteDocument } from '../../domain/notes'

export type NoteSurface = 'reading' | 'atlas' | 'connections' | 'search' | 'library' | 'notes'

export interface PublishedNoteTargets {
  surface: NoteSurface
  targets: readonly LinkSuggestion[]
}

const EMPTY: PublishedNoteTargets = { surface: 'notes', targets: [] }
let published: PublishedNoteTargets = EMPTY
const targetListeners = new Set<() => void>()

function sameTargets(left: PublishedNoteTargets, right: PublishedNoteTargets): boolean {
  return left.surface === right.surface
    && left.targets.length === right.targets.length
    && left.targets.every((target, index) => JSON.stringify(target) === JSON.stringify(right.targets[index]))
}

export function publishNoteTargets(next: PublishedNoteTargets) {
  if (sameTargets(published, next)) return
  published = next
  targetListeners.forEach((listener) => listener())
}

export function usePublishedNoteTargets(): PublishedNoteTargets {
  return useSyncExternalStore(
    (listener) => { targetListeners.add(listener); return () => targetListeners.delete(listener) },
    () => published,
    () => EMPTY,
  )
}

// --- editors that show a Note ----------------------------------------------------------

// "Add to note" writes through the server, at the end of the Note's saved text. An editor
// that shows the same Note would otherwise keep its older text and base version, and its next
// autosave would be refused as a conflict.
export interface OpenNoteEditor {
  noteId: string
  // Saves pending typing now; resolves once the save has finished or failed.
  flush: () => Promise<void>
  // The Note as saved after a capture appended lines to it. An editor with no typing since
  // the flush shows this text and takes its updatedAt as the new base version.
  receive: (note: NoteDocument) => void
}

const openEditors = new Set<OpenNoteEditor>()

// Returns the unregister function, for an effect's cleanup.
export function registerOpenNoteEditor(editor: OpenNoteEditor): () => void {
  openEditors.add(editor)
  return () => openEditors.delete(editor)
}

export async function flushOpenNoteEditors(noteId: string): Promise<void> {
  const editors = [...openEditors].filter((editor) => editor.noteId === noteId)
  await Promise.all(editors.map((editor) => editor.flush().catch(() => undefined)))
}

export function deliverAppendedNote(note: NoteDocument) {
  for (const editor of [...openEditors]) {
    if (editor.noteId === note.id) editor.receive(note)
  }
}
