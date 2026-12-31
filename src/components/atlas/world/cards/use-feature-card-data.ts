// What a map object's card loads beside its own record: the opening lines of the Wikipedia
// article it links, and the reader's notes that link it. Both are optional extras: the card
// is whole without them, and neither is ever invented when it cannot be read.

import { useCallback, useEffect, useState } from 'react'

import type { FeatureKind, NoteBacklink } from '../../../../domain/notes'
import { fetchKnowledgePreview } from '../../../../resources/knowledge-preview-api'
import { fetchBacklinks, onNotebookChange } from '../../../../resources/notebook-api'

// Article leads already read this session, by article address. A failed read is not kept, so
// the lead appears once the connection is back.
const articleLeads = new Map<string, string>()

export interface ArticleSummaryState {
  text: string | null
  loading: boolean
}

// The article's opening lines through the local preview service (which asks Wikipedia). Only
// asked for while the device is online; offline the card simply has no summary.
export function useArticleSummary(url: string | null, online: boolean): ArticleSummaryState {
  const cached = url ? articleLeads.get(url) ?? null : null
  const [state, setState] = useState<{ url: string | null; text: string | null; loading: boolean }>({ url, text: cached, loading: false })
  useEffect(() => {
    if (!url) {
      setState({ url, text: null, loading: false })
      return
    }
    const known = articleLeads.get(url)
    if (known) {
      setState({ url, text: known, loading: false })
      return
    }
    if (!online) {
      setState({ url, text: null, loading: false })
      return
    }
    const controller = new AbortController()
    setState({ url, text: null, loading: true })
    fetchKnowledgePreview(url, { signal: controller.signal })
      .then((preview) => {
        const text = preview.extract.trim()
        if (text) articleLeads.set(url, text)
        setState({ url, text: text || null, loading: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ url, text: null, loading: false })
      })
    return () => controller.abort()
  }, [url, online])
  // A new record never shows the previous record's lead while its own loads.
  return state.url === url ? { text: state.text, loading: state.loading } : { text: cached, loading: Boolean(url && !cached && online) }
}

export interface FeatureNotesState {
  notes: readonly NoteBacklink[]
  failed: boolean
  retry: () => void
}

// Notes that link this map object: links made at the year on screen, and links that carry no
// year. Refreshes whenever a note changes, so "Add to note" shows up here at once.
export function useFeatureNotes(feature: { featureKind: FeatureKind; featureId: string; label: string; year: number } | null): FeatureNotesState {
  const [state, setState] = useState<{ notes: readonly NoteBacklink[]; failed: boolean }>({ notes: [], failed: false })
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision((value) => value + 1), [])
  useEffect(() => onNotebookChange((change) => { if (change === 'notes') setRevision((value) => value + 1) }), [])

  const featureKind = feature?.featureKind ?? null
  const featureId = feature?.featureId ?? null
  const label = feature?.label ?? ''
  const year = feature?.year ?? null
  useEffect(() => {
    if (!featureKind || !featureId) {
      setState({ notes: [], failed: false })
      return
    }
    const controller = new AbortController()
    const base = { kind: 'feature' as const, featureKind, featureId, label }
    Promise.all([
      fetchBacklinks(year === null ? base : { ...base, year }, { signal: controller.signal }),
      fetchBacklinks(base, { signal: controller.signal }),
    ])
      .then((answers) => {
        const seen = new Set<string>()
        const notes = answers.flatMap((answer) => answer.backlinks).filter((backlink) => {
          if (seen.has(backlink.noteId)) return false
          seen.add(backlink.noteId)
          return true
        })
        setState({ notes, failed: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState((current) => ({ ...current, failed: true }))
      })
    return () => controller.abort()
  }, [featureKind, featureId, label, year, revision])

  return { ...state, retry }
}
