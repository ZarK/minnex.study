// Everything one person, group, or place card needs: the record with its connections and
// every passage that names it, the book it comes from, where it is on the map (for a place),
// and the reader's notes that link it. All of it is local, so the card works offline once
// the book is on this device.

import { useCallback, useEffect, useState } from 'react'

import type { Corpus } from '../../domain/corpus'
import type { GraphNode, GraphScope } from '../../domain/graph'
import type { NoteBacklink } from '../../domain/notes'
import { fetchEntityPlaces, type AtlasPlace } from '../../resources/atlas-api'
import { listCorpora } from '../../resources/corpus-api'
import {
  fetchEntityCrossBook,
  useGraphNode,
  type CrossBookAnomalousQid,
  type CrossBookAvailableAppearance,
  type CrossBookClusterSummary,
  type CrossBookInstalledAppearance,
} from '../../resources/graph-api'
import { fetchBacklinks, onNotebookChange } from '../../resources/notebook-api'

export interface EntityObjectData {
  // The record itself. Its references are every passage that names it: the same list (and,
  // once ordered, the same order) Reading steps through for this person or place.
  node: GraphNode
  // The record's immediate connections: the people, places, and groups it is linked with.
  scope: GraphScope
}

export type EntityObjectState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: EntityObjectData }

// The record a link names, as the server resolves it (findGraphNode): the exact id, else the
// one record whose id extends it ("Janoah@Jos.16.6" for "Janoah@Jos.16.6-"), else the one
// record of that name, else the one of that name that mentions the linked passage.
function resolvedNode(nodes: readonly GraphNode[], entityId: string): GraphNode | undefined {
  const exact = nodes.find((candidate) => candidate.id === entityId)
  if (exact) return exact
  const extended = nodes.filter((candidate) => candidate.id.startsWith(entityId))
  if (extended.length === 1) return extended[0]
  const at = entityId.lastIndexOf('@')
  if (at <= 0) return undefined
  const named = nodes.filter((candidate) => candidate.id.startsWith(entityId.slice(0, at + 1)))
  if (named.length === 1) return named[0]
  const suffix = `:${entityId.slice(at + 1).toUpperCase()}`
  const mentioning = named.filter((candidate) => candidate.corpusRefs.some((reference) => reference.start.toUpperCase().endsWith(suffix)))
  return mentioning.length === 1 ? mentioning[0] : undefined
}

export function useEntityObject(entityId: string): EntityObjectState {
  const graph = useGraphNode(entityId, 1)
  if (graph.problem) return { status: 'error', message: graph.problem.message }
  // The hook starts idle and keeps the previous scope while a new one loads.
  if (graph.loading || !graph.scope) return { status: 'loading' }
  const node = resolvedNode(graph.scope.nodes, entityId)
  if (!node) return { status: 'missing' }
  return { status: 'ready', data: { node, scope: graph.scope } }
}

// --- the book's own name -----------------------------------------------------------------

let corporaRequest: Promise<readonly Corpus[]> | null = null

function loadCorpora(refresh = false): Promise<readonly Corpus[]> {
  if (!corporaRequest || refresh) {
    corporaRequest = listCorpora()
      .then((payload) => payload.corpora)
      .catch((error: unknown) => {
        corporaRequest = null
        throw error
      })
  }
  return corporaRequest
}

// "Bible", "The Three Musketeers": the name the reader knows the book by, from its Work id. Null
// until known, or when the book is not on this device any more.
export function useBookLabel(corpusId: string | null): string | null {
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(() => new Map())
  useEffect(() => {
    if (!corpusId) return
    let cancelled = false
    const apply = (corpora: readonly Corpus[]) => {
      if (!cancelled) setLabels(new Map(corpora.flatMap((corpus) => corpus.works.map((work) => [work.id, work.title]))))
    }
    loadCorpora()
      .then((corpora) => {
        // A book added since the list was first read: ask once more.
        if (corpora.some((corpus) => corpus.works.some((work) => work.id === corpusId))) apply(corpora)
        else return loadCorpora(true).then(apply)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [corpusId])
  return corpusId ? labels.get(corpusId) ?? null : null
}

// --- where a place is ----------------------------------------------------------------------

export interface EntityPlacesState {
  places: readonly AtlasPlace[]
  loading: boolean
  failed: boolean
}

// A place's own map record(s): coordinates, how sure they are, and other identifications.
// Only asked for places; a person has no location of their own.
export function useEntityPlaces(entityId: string, enabled: boolean): EntityPlacesState {
  const [state, setState] = useState<EntityPlacesState>({ places: [], loading: enabled, failed: false })
  useEffect(() => {
    if (!enabled) { setState({ places: [], loading: false, failed: false }); return }
    const controller = new AbortController()
    setState({ places: [], loading: true, failed: false })
    fetchEntityPlaces(entityId, { signal: controller.signal })
      .then((payload) => setState({ places: payload.places, loading: false, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ places: [], loading: false, failed: true })
      })
    return () => controller.abort()
  }, [entityId, enabled])
  return state
}

// --- other books naming the same person ----------------------------------------------------

export interface EntityCrossBookState {
  cluster: CrossBookClusterSummary | null
  installed: readonly CrossBookInstalledAppearance[]
  available: readonly CrossBookAvailableAppearance[]
  anomalousQid: CrossBookAnomalousQid | null
  loading: boolean
}

const EMPTY_ENTITY_CROSS_BOOK: EntityCrossBookState = {
  cluster: null,
  installed: [],
  available: [],
  anomalousQid: null,
  loading: false,
}

// Verified appearances of a person in other installed books (and downloadable Library books).
// Only asked for people; fails silently to empty so offline or older servers never disrupt the card.
export function useEntityCrossBook(entityId: string, enabled: boolean): EntityCrossBookState {
  const [state, setState] = useState<EntityCrossBookState>(() => (
    enabled ? { ...EMPTY_ENTITY_CROSS_BOOK, loading: true } : EMPTY_ENTITY_CROSS_BOOK
  ))

  useEffect(() => {
    if (!enabled || !entityId) {
      setState(EMPTY_ENTITY_CROSS_BOOK)
      return
    }
    const controller = new AbortController()
    setState({ ...EMPTY_ENTITY_CROSS_BOOK, loading: true })
    fetchEntityCrossBook(entityId, { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return
        setState({
          cluster: payload.cluster ?? null,
          installed: Array.isArray(payload.installed) ? payload.installed : [],
          available: Array.isArray(payload.available) ? payload.available : [],
          anomalousQid: payload.anomalousQid ?? null,
          loading: false,
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState(EMPTY_ENTITY_CROSS_BOOK)
      })
    return () => controller.abort()
  }, [entityId, enabled])

  return state
}

// --- the reader's notes that link it -------------------------------------------------------

export interface EntityNotesState {
  notes: readonly NoteBacklink[]
  loading: boolean
  failed: boolean
  retry: () => void
}

// Notes whose text or links point here, one row per note. Refreshes whenever any note
// changes, so "Add to note" shows up here without a reload.
export function useEntityNotes(entityId: string): EntityNotesState {
  const [state, setState] = useState<{ notes: readonly NoteBacklink[]; loading: boolean; failed: boolean }>({ notes: [], loading: true, failed: false })
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => onNotebookChange((change) => { if (change === 'notes') setRevision((value) => value + 1) }), [])

  useEffect(() => {
    const controller = new AbortController()
    fetchBacklinks({ kind: 'entity', entityId }, { signal: controller.signal })
      .then((payload) => {
        const seen = new Set<string>()
        const notes = payload.backlinks.filter((backlink) => {
          if (seen.has(backlink.noteId)) return false
          seen.add(backlink.noteId)
          return true
        })
        setState({ notes, loading: false, failed: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState((current) => ({ ...current, loading: false, failed: true }))
      })
    return () => controller.abort()
  }, [entityId, revision])

  return { ...state, retry }
}
