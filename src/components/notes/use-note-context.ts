// A note's links as the server resolves them (what each one is, whether it is available, the
// kind of each person, place, or group) plus the notes that link to it. Resolving every link
// costs a request per linked thing on the server, so it runs when the note opens and again
// only when the set of linked things changes, never on a save that only changed words.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { NoteContext } from '../../domain/notes'
import { targetKey } from '../../domain/notes'
import { fetchNoteContext } from '../../resources/notebook-api'

export interface NoteContextState {
  // The resolved links of the note, or null until they have loaded once.
  context: NoteContext | null
  problem: string | null
  reload: () => void
  // The kind of each linked person, place, or group, keyed by targetKey (for chip glyphs).
  linkKinds: ReadonlyMap<string, string>
  // Links whose material is not installed right now.
  unavailableKeys: ReadonlySet<string>
}

// `signature` is linkSetSignature of the note's saved text (src/components/notes/
// note-markdown.ts); null for a draft that has no file yet, which has nothing to resolve.
export function useNoteContext(noteId: string | null, signature: string | null): NoteContextState {
  const [context, setContext] = useState<NoteContext | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const loadedNote = useRef<string | null>(null)

  useEffect(() => {
    if (!noteId || signature === null) {
      setContext(null)
      setProblem(null)
      loadedNote.current = null
      return
    }
    // Another note starts empty; the same note keeps what it showed until the new answer lands.
    if (loadedNote.current !== noteId) setContext(null)
    loadedNote.current = noteId
    const controller = new AbortController()
    fetchNoteContext(noteId, { signal: controller.signal })
      .then((loaded) => {
        setContext(loaded)
        setProblem(null)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setProblem(error instanceof Error ? error.message : 'What this note links could not be loaded.')
      })
    return () => controller.abort()
  }, [attempt, noteId, signature])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  const linkKinds = useMemo(() => {
    const kinds = new Map<string, string>()
    for (const link of context?.links ?? []) {
      if (link.target.kind === 'entity' && link.entityKind) kinds.set(targetKey(link.target), link.entityKind)
    }
    return kinds
  }, [context])

  const unavailableKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const link of context?.links ?? []) {
      if (link.availability === 'unavailable') keys.add(targetKey(link.target))
    }
    return keys
  }, [context])

  return { context: context && context.note.id === noteId ? context : null, problem, reload, linkKinds, unavailableKeys }
}
