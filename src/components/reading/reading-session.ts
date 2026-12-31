// Reading's remembered session: what the reader last read in each book (Bible, Odyssey, The
// Three Musketeers…), with which editions in which column order, and how they like to read.
// The route says where the reader is now; this says where to open a book the route does not
// place, and survives restarts on the server (library preferences).
//
// Kept dependency-free on purpose: tests/reading-selection.test.mjs imports this module
// directly under Node's type stripping, so only erasable TypeScript syntax may appear, and it
// imports nothing but types and the equally plain edition defaults.

import type { ReadingState } from '../../domain/library'
import { defaultEditionSelection } from '../study/edition-defaults'

export interface EditionLike {
  id: string
  installed: boolean
}

export interface CorpusLike {
  id: string
  workId?: string
  editions: readonly EditionLike[]
}

// Where the reader left one book: the verse or chapter, and the editions they read it in,
// first column first.
export interface ReadingPlaceMemory {
  address: string
  editions: readonly string[]
}

// The saved reading state plus the place in every book. Older saved states have no places;
// the top-level corpus and address then stand for the one book they name.
export interface ReadingSession extends ReadingState {
  placesByCorpus?: Readonly<Record<string, ReadingPlaceMemory>>
}

export const EMPTY_READING_SESSION: ReadingSession = {
  workId: null,
  corpusId: null,
  editions: [],
  address: null,
  baseEdition: null,
  selection: null,
  scrollSync: true,
  readingMode: 'continuous',
  inspector: { tab: 'note', noteId: null },
}

export function installedEditionIds(corpus: CorpusLike): readonly string[] {
  return corpus.editions.filter((edition) => edition.installed).map((edition) => edition.id)
}

export function hasInstalledEdition(corpus: CorpusLike): boolean {
  return corpus.editions.some((edition) => edition.installed)
}

// Keeps the editions still on this device, in the reader's order.
export function stillInstalled(corpus: CorpusLike, editions: readonly string[]): readonly string[] {
  const installed = new Set(installedEditionIds(corpus))
  return editions.filter((editionId) => installed.has(editionId))
}

// The two comfortable columns a book opens with the first time (design/18-reading-defaults).
export function defaultEditions(corpus: CorpusLike): readonly string[] {
  return defaultEditionSelection(corpus)
}

// The Work a session is reading: older saved states name only a corpus, which was then the book.
export function sessionWorkId(session: ReadingSession): string | null {
  return session.workId ?? session.corpusId
}

// The remembered place in a book, if any: its own entry, else the top-level place when the
// session last read that book.
export function rememberedPlace(session: ReadingSession, workId: string): ReadingPlaceMemory | null {
  const place = session.placesByCorpus?.[workId]
  if (place) return place
  if (sessionWorkId(session) === workId && session.address) return { address: session.address, editions: session.editions }
  return null
}

// The editions a book opens in: the remembered ones still on this device, else the default.
// `missing` counts remembered editions that are no longer here.
export function editionsForCorpus(session: ReadingSession, corpus: CorpusLike): { editions: readonly string[]; missing: number } {
  const remembered = rememberedPlace(session, corpus.workId ?? corpus.id)?.editions ?? []
  const kept = stillInstalled(corpus, remembered)
  if (kept.length > 0) return { editions: kept, missing: remembered.length - kept.length }
  return { editions: defaultEditions(corpus), missing: remembered.length }
}

// The session with the current book's place written into its entry, ready to save or to
// leave for another book.
export function withCurrentPlace(session: ReadingSession): ReadingSession {
  const workId = sessionWorkId(session)
  if (!workId || !session.address || session.editions.length === 0) return session
  return {
    ...session,
    baseEdition: session.editions[0] ?? null,
    placesByCorpus: {
      ...session.placesByCorpus,
      [workId]: { address: session.address, editions: session.editions },
    },
  }
}

// Opens another book: the place being left is remembered first, then the book's own
// editions apply. The address is set separately, once it is known.
export function openCorpus(session: ReadingSession, corpusId: string, editions: readonly string[], workId: string = corpusId): ReadingSession {
  const remembered = withCurrentPlace(session)
  if (sessionWorkId(remembered) === workId) return { ...remembered, corpusId, workId, editions, baseEdition: editions[0] ?? null }
  const place = rememberedPlace(remembered, workId)
  return {
    ...remembered,
    corpusId,
    workId,
    editions,
    baseEdition: editions[0] ?? null,
    address: place?.address ?? null,
    selection: null,
  }
}

// How many columns a chosen edition may grow the page to when it joins the reader's own: a
// reader comparing three editions keeps all three beside the one they chose.
export const LEAD_EDITION_COLUMNS = 4

// A book opened on one chosen edition (the Library's Read on that edition): it becomes the
// first column and the reader's other columns follow in their order. One already shown just
// moves to the front. One that joins adds a column up to LEAD_EDITION_COLUMNS; past that it
// takes the place of the reader's last column, so choosing edition after edition never
// crowds the page. An edition that is not on this device changes nothing.
export function withLeadEdition(corpus: CorpusLike, editions: readonly string[], editionId: string): readonly string[] {
  if (!installedEditionIds(corpus).includes(editionId)) return editions
  const kept = stillInstalled(corpus, editions)
  const others = kept.filter((candidate) => candidate !== editionId)
  if (others.length < kept.length) return [editionId, ...others]
  return [editionId, ...others].slice(0, Math.max(LEAD_EDITION_COLUMNS, kept.length))
}

// Moves one edition a step earlier or later; the first column is the one a selection and
// the matching verses are read against.
export function moveEdition(editions: readonly string[], editionId: string, direction: -1 | 1): readonly string[] {
  const index = editions.indexOf(editionId)
  const target = index + direction
  if (index === -1 || target < 0 || target >= editions.length) return editions
  const next = [...editions]
  next.splice(index, 1)
  next.splice(target, 0, editionId)
  return next
}

// Shows or hides an edition. A newly shown edition joins as the last column; the last shown
// edition cannot be hidden.
export function toggleEdition(editions: readonly string[], editionId: string, shown: boolean): readonly string[] {
  if (shown) return editions.includes(editionId) ? editions : [...editions, editionId]
  if (editions.length <= 1) return editions
  return editions.filter((candidate) => candidate !== editionId)
}
