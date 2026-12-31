// The pure parts of "Add to note": the lines a capture writes, the words it uses, the
// title a new note gets, the order of the chooser's entries, and where the chooser sits.
// Everything a reader collects goes through this one verb, so the note text is the list.

import type { AppendNoteItem, AppendNoteRequest, FeatureKind, NoteOrigin, NoteSummary, NoteTarget } from '../../domain/notes'
import { targetToUri } from '../../domain/notes'
import type { ShellPlace } from '../layout/shell-context'
import type { SourceList } from '../../resources/source-references'
import { formatHistoricalYear, parseHistoricalYearEntry } from '../atlas/world/year-format'
import { workIdOfAddress } from '../../domain/corpus'

// What a capture adds: the lines themselves, or a function that produces them when the reader
// picks a note (a set that still has to be loaded).
export type CaptureItems =
  | readonly AppendNoteItem[]
  | (() => readonly AppendNoteItem[] | Promise<readonly AppendNoteItem[]>)

export const UNTITLED_NOTE = 'Untitled note'

// A set adds at most this many lines at once, the same cap the ordered sources use
// (SOURCE_ITEM_LIMIT), so a capture never writes more than the reader can step through.
export const CAPTURE_SET_LIMIT = 200

export function displayNoteTitle(title: string | null | undefined): string {
  const trimmed = title?.trim() ?? ''
  return trimmed.length > 0 ? trimmed : UNTITLED_NOTE
}

function formatCount(count: number): string {
  return count.toLocaleString('en-US')
}

// --- per-stop optional year on Note links ----------------------------------------------

export type DatedNoteTarget = NoteTarget & { year?: number }

export type NoteLinkYearParseResult =
  | { kind: 'ok'; year: number }
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'out-of-range' }

// Active Atlas year or book setting year published by the screen the reader is on, so links
// captured into a Note can inherit the current historical time without manual typing.
let activeCaptureYear: number | null = null

export function setCaptureYearContext(year: number | null): void {
  activeCaptureYear = typeof year === 'number' && Number.isSafeInteger(year) ? year : null
}

export function getCaptureYearContext(): number | null {
  return activeCaptureYear
}

export function resolveSeededCaptureYear(explicitYear?: number | null): number | undefined {
  if (typeof explicitYear === 'number' && Number.isSafeInteger(explicitYear)) return explicitYear
  if (typeof activeCaptureYear === 'number' && Number.isSafeInteger(activeCaptureYear)) return activeCaptureYear
  return undefined
}

// Reads the optional `?year=<int>` query param from any `minnex://`, `minnex:`, or `memex:` link URI.
export function parseLinkYear(uri: string): number | undefined {
  if (typeof uri !== 'string') return undefined
  if (!uri.startsWith('minnex:') && !uri.startsWith('memex:')) return undefined
  const queryIndex = uri.indexOf('?')
  if (queryIndex === -1) return undefined
  const raw = new URLSearchParams(uri.slice(queryIndex + 1)).get('year')
  if (raw === null || raw.trim() === '' || !/^-?\d+$/.test(raw.trim())) return undefined
  const parsed = Number(raw.trim())
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

// Adds, replaces, or removes `?year=<int>` on any `minnex://`, `minnex:`, or `memex:` URI,
// preserving its scheme, path, and every other query parameter (`label`, `work`, `from`, ...).
export function withLinkYear(uri: string, year: number | null | undefined): string {
  const queryIndex = uri.indexOf('?')
  const base = queryIndex === -1 ? uri : uri.slice(0, queryIndex)
  const params = new URLSearchParams(queryIndex === -1 ? '' : uri.slice(queryIndex + 1))
  if (typeof year === 'number' && Number.isSafeInteger(year)) params.set('year', String(year))
  else params.delete('year')
  const query = params.toString()
  return query.length > 0 ? `${base}?${query}` : base
}

// Parses inline year entry for Note link chips ("528 BCE", "117 CE", "-527", or empty to clear).
export function parseNoteLinkYearInput(text: string): NoteLinkYearParseResult {
  const trimmed = String(text ?? '').trim()
  if (trimmed.length === 0) return { kind: 'empty' }
  return parseHistoricalYearEntry(trimmed)
}

// Formats a typed NoteTarget into its link URI, preserving optional `?year=` on entity,
// reference, and feature links.
export function captureTargetUri(target: DatedNoteTarget, fallbackYear?: number | null): string {
  const baseUri = targetToUri(target)
  const explicit = typeof target.year === 'number' && Number.isSafeInteger(target.year) ? target.year : undefined
  const year = explicit ?? (typeof fallbackYear === 'number' && Number.isSafeInteger(fallbackYear) ? fallbackYear : undefined)
  if (year === undefined) return baseUri
  if (target.kind === 'entity' || target.kind === 'reference' || target.kind === 'feature') {
    return withLinkYear(baseUri, year)
  }
  return baseUri
}

export function isMappableNoteLink(link: { target: NoteTarget; entityKind?: string }): boolean {
  return link.target.kind === 'reference'
    || link.target.kind === 'highlight'
    || link.target.kind === 'feature'
    || (link.target.kind === 'entity' && link.entityKind === 'place')
}

export function countMappableNoteLinks(links: readonly { target: NoteTarget; entityKind?: string }[]): number {
  return links.filter(isMappableNoteLink).length
}

// --- the lines a capture writes --------------------------------------------------------

// A verse or range. The edition it was read in is kept as where it was captured from; it
// never forces later reading into that edition.
export function passageItem(passage: { corpusId: string; start: string; end?: string; label: string; editionId?: string; year?: number }): AppendNoteItem {
  const dated = typeof passage.year === 'number' && Number.isSafeInteger(passage.year)
  const target: DatedNoteTarget = {
    kind: 'reference',
    corpusId: passage.corpusId,
    workId: workIdOfAddress(passage.corpusId, passage.start),
    start: passage.start,
    end: passage.end ?? passage.start,
    ...(passage.editionId ? { capturedFrom: { editionId: passage.editionId } } : {}),
    ...(dated ? { year: passage.year } : {}),
  }
  return {
    target,
    label: passage.label,
  }
}

// A person, group, or place from the books.
export function entityItem(entity: { entityId: string; name: string; year?: number }): AppendNoteItem {
  const dated = typeof entity.year === 'number' && Number.isSafeInteger(entity.year)
  const target: DatedNoteTarget = {
    kind: 'entity',
    entityId: entity.entityId,
    ...(dated ? { year: entity.year } : {}),
  }
  return { target, label: entity.name }
}

// A realm, city, find, or landscape on the world map. The chip reads "Roman Empire · 117 CE";
// the link itself keeps the plain name and the year apart, so it stays readable when the map
// data is not installed and the year is a known time for Time order.
export function featureItem(feature: { featureKind: FeatureKind; featureId: string; name: string; year?: number }): AppendNoteItem {
  const dated = typeof feature.year === 'number' && Number.isSafeInteger(feature.year)
  return {
    target: {
      kind: 'feature',
      featureKind: feature.featureKind,
      featureId: feature.featureId,
      label: feature.name,
      ...(dated ? { year: feature.year } : {}),
    },
    label: dated ? `${feature.name} · ${formatHistoricalYear(feature.year as number)}` : feature.name,
  }
}

// An exact highlight: its words become a quote line above its chip.
export function highlightItem(highlight: { highlightId: string; label: string; quote: string }): AppendNoteItem {
  return { target: { kind: 'highlight', highlightId: highlight.highlightId }, label: highlight.label, quote: highlight.quote }
}

// An ordered source (a search, a person's passages, a note, a folder) as lines, in the
// source's own order. Items a note links keep their own link; passages become passage lines.
export function sourceListItems(list: Pick<SourceList, 'items'>): AppendNoteItem[] {
  const items: AppendNoteItem[] = []
  for (const item of list.items) {
    if (item.target) {
      const dated = typeof item.year === 'number' && Number.isSafeInteger(item.year)
      const target: DatedNoteTarget = dated ? { ...item.target, year: item.year } : item.target
      items.push({ target, label: item.label })
    } else if (item.reference) {
      items.push(passageItem({
        corpusId: item.reference.corpusId,
        start: item.reference.start,
        end: item.reference.end,
        label: item.label,
        editionId: item.reference.editionId || undefined,
        ...(typeof item.year === 'number' && Number.isSafeInteger(item.year) ? { year: item.year } : {}),
      }))
    }
  }
  return items
}

// Turns any journey on the map (such as a person's filtered "Likely here" places) into a
// clean, editable Markdown Note of ordered place/passage links that the reader can prune,
// reorder, date, and annotate.
export interface JourneyNoteStopLike {
  number: number
  label: string
  reference: { corpusId: string; workId: string; editionId?: string; start: string; end: string } | null
  place: { id: string; name: string; kind: string; entityIds?: readonly string[] } | null
  year?: number
  presenceTier?: 'present' | 'mentioned'
}

export interface JourneyNoteSourceLike {
  title: string
  subjectLabel?: string
  stops: readonly JourneyNoteStopLike[]
}

function escapeNoteLabel(value: string): string {
  return value.replace(/\r\n?|\n/gu, ' ').replace(/[\\[\]]/gu, '\\$&')
}

export function buildJourneyNoteMarkdown(
  journey: JourneyNoteSourceLike,
  options?: { defaultYear?: number | null; mode?: 'places' | 'stops'; presenceFilter?: 'present' | 'all' },
): { title: string; markdown: string; stopCount: number } {
  const cleanedSubject = journey.subjectLabel?.trim()
    || journey.title
      .replace(/^Places in\s+/i, '')
      .replace(/(?:’s|'|’)\s*passages$/i, '')
      .replace(/\s+on the map$/i, '')
      .trim()
  const title = cleanedSubject ? `${cleanedSubject} — journey` : 'Saved journey'
  const defaultYear = typeof options?.defaultYear === 'number' && Number.isSafeInteger(options.defaultYear) ? options.defaultYear : undefined
  const mode = options?.mode ?? 'stops'

  const lines: string[] = []
  const seenKeys = new Set<string>()
  let stopCount = 0

  for (const stop of journey.stops) {
    if (stopCount >= CAPTURE_SET_LIMIT) break
    const year = typeof stop.year === 'number' && Number.isSafeInteger(stop.year) ? stop.year : defaultYear
    if (mode === 'places' && stop.place) {
      if (seenKeys.has(stop.place.id)) continue
      seenKeys.add(stop.place.id)
    }
    let uri: string | null = null
    let label = stop.place?.name ?? stop.label

    if (mode === 'places' && stop.place?.kind === 'place' && stop.place.entityIds?.[0]) {
      uri = captureTargetUri({ kind: 'entity', entityId: stop.place.entityIds[0] }, year)
      label = stop.place.name
    } else if (stop.reference) {
      const target: DatedNoteTarget = {
        kind: 'reference',
        corpusId: stop.reference.corpusId,
        workId: stop.reference.workId || workIdOfAddress(stop.reference.corpusId, stop.reference.start),
        start: stop.reference.start,
        end: stop.reference.end || stop.reference.start,
        ...(stop.reference.editionId ? { capturedFrom: { editionId: stop.reference.editionId } } : {}),
      }
      uri = captureTargetUri(target, year)
      label = stop.label
    } else if (stop.place && stop.place.kind === 'place' && stop.place.entityIds?.[0]) {
      uri = captureTargetUri({ kind: 'entity', entityId: stop.place.entityIds[0] }, year)
      label = stop.place.name
    } else if (stop.place && (stop.place.kind === 'realm' || stop.place.kind === 'city' || stop.place.kind === 'find' || stop.place.kind === 'landscape')) {
      uri = captureTargetUri({
        kind: 'feature',
        featureKind: stop.place.kind,
        featureId: stop.place.id,
        label: stop.place.name,
        ...(year !== undefined ? { year } : {}),
      })
      label = year !== undefined ? `${stop.place.name} · ${formatHistoricalYear(year)}` : stop.place.name
    }

    if (!uri) continue
    lines.push(`- [${escapeNoteLabel(label)}](${uri})`)
    stopCount += 1
  }

  const heading = options?.presenceFilter === 'present' ? '## Likely here' : mode === 'places' ? '## Places' : '## Stops'
  const markdown = lines.length > 0 ? `${heading}\n\n${lines.join('\n')}\n` : ''
  return { title, markdown, stopCount }
}

// --- the words -------------------------------------------------------------------------

// One verb everywhere. A set names its size: "Add 47 passages to a note".
export function addToNoteLabel(count = 1, plural = 'passages'): string {
  return count > 1 ? `Add ${formatCount(count)} ${plural} to a note` : 'Add to note'
}

// The short heading line a set is written under.
export function searchResultsHeading(query: string): string {
  return `${query.trim()} — search results`
}

export function passagesHeading(name: string): string {
  return `${name.trim()}'s passages`
}

// A set that was cut at the cap says so in its heading: "Eden — search results · first 200 of
// 2,622".
export function cappedSetHeading(heading: string, shown: number, total: number): string {
  return total > shown ? `${heading} · first ${formatCount(shown)} of ${formatCount(total)}` : heading
}

// Every capture is cut at the cap before it is written, whoever built it, and its heading
// says so. A set the caller already cut (with its own "first 200 of …" heading) is unchanged.
export function capCapture(items: readonly AppendNoteItem[], heading?: string): { items: readonly AppendNoteItem[]; heading?: string } {
  if (items.length <= CAPTURE_SET_LIMIT) return { items, heading }
  const shown = items.slice(0, CAPTURE_SET_LIMIT)
  const named = heading?.trim()
  return {
    items: shown,
    heading: named
      ? cappedSetHeading(named, shown.length, items.length)
      : `First ${formatCount(shown.length)} of ${formatCount(items.length)}`,
  }
}

export function addedToNoteMessage(title: string): string {
  return `Added to ${displayNoteTitle(title)}`
}

// Said in the chooser, where the row stays pickable.
export function addingFailedMessage(title: string): string {
  return `${addingFailedNotice(title)} Try again.`
}

// Said in a toast whose own action is "Try again".
export function addingFailedNotice(title: string): string {
  return `Adding to ${displayNoteTitle(title)} failed.`
}

export const EMPTY_CAPTURE_EXPLANATION = 'There is nothing here to add to a note yet.'

// What the chooser says it is adding, under its title: the set's heading, the one thing's
// name, or nothing while a set is still to be loaded.
export function captureSubject(items: CaptureItems, heading?: string): string | null {
  if (heading?.trim()) return heading.trim()
  if (typeof items === 'function') return null
  if (items.length === 1) return items[0].label
  if (items.length > 1) return `${formatCount(items.length)} items`
  return null
}

// --- a new note ------------------------------------------------------------------------

// The title a note started by a capture gets: a set's heading, else the one thing's own label
// ("Genesis 2:14", "Abraham"), else the first thing and how many more.
export function defaultNoteTitle(items: readonly AppendNoteItem[], heading?: string): string {
  const named = heading?.trim()
  if (named) return named
  const first = items[0]?.label.trim()
  if (!first) return 'New note'
  return items.length === 1 ? first : `${first} and ${formatCount(items.length - 1)} more`
}

// The append for a capture. A note just started under the set's own heading does not repeat
// that heading as its first line.
export function captureAppendRequest(capture: { items: readonly AppendNoteItem[]; heading?: string; noteTitle?: string; baseUpdatedAt?: string }): AppendNoteRequest {
  const heading = capture.heading?.trim()
  const repeatsTitle = heading !== undefined && capture.noteTitle !== undefined && heading === capture.noteTitle.trim()
  return {
    items: capture.items,
    ...(heading && !repeatsTitle ? { heading } : {}),
    ...(capture.baseUpdatedAt ? { baseUpdatedAt: capture.baseUpdatedAt } : {}),
  }
}

// Where a note started by a capture came from, when the caller has nothing more specific
// (a search keeps its query, time, and count instead).
export function captureOrigin(place: ShellPlace, now: Date): NoteOrigin {
  const surface =
    place === 'people' || place === 'lineage'
      ? 'connections'
      : place === 'settings' || place === 'setup'
        ? 'library'
        : place
  return { kind: 'context', surface, capturedAt: now.toISOString() }
}

// --- the chooser's entries -------------------------------------------------------------

export const RECENT_NOTE_COUNT = 3
export const MATCHING_NOTE_LIMIT = 50

export interface CaptureCurrentNote {
  noteId: string
  title: string
}

export type CaptureChooserEntry =
  | { kind: 'note'; key: string; noteId: string; title: string; excerpt: string; group: 'current' | 'recent' | 'match' }
  | { kind: 'new'; key: 'new' }

export interface CaptureChooserEntries {
  entries: CaptureChooserEntry[]
  // How many notes match the filter in all, when more match than are listed.
  matchCount: number
}

function folded(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
}

function byLastChanged(left: NoteSummary, right: NoteSummary): number {
  return right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id)
}

// In order: the note docked in Note mode, up to three most recently changed notes, then
// "New note…". With a filter, every note whose title matches (the docked note first), then
// "New note…". Enter picks the first entry.
export function captureChooserEntries(input: { notes: readonly NoteSummary[]; current: CaptureCurrentNote | null; filter: string }): CaptureChooserEntries {
  const { current, notes } = input
  const filter = folded(input.filter.trim())
  const others = notes.filter((note) => note.id !== current?.noteId).sort(byLastChanged)
  const currentSummary = current ? notes.find((note) => note.id === current.noteId) : undefined
  const entries: CaptureChooserEntry[] = []
  const noteEntry = (note: NoteSummary, group: 'recent' | 'match'): CaptureChooserEntry => ({
    kind: 'note', key: `note:${note.id}`, noteId: note.id, title: displayNoteTitle(note.title), excerpt: note.excerpt, group,
  })
  const currentEntry = current
    ? { kind: 'note' as const, key: `note:${current.noteId}`, noteId: current.noteId, title: displayNoteTitle(current.title), excerpt: currentSummary?.excerpt ?? '', group: 'current' as const }
    : null

  if (filter.length === 0) {
    if (currentEntry) entries.push(currentEntry)
    others.slice(0, RECENT_NOTE_COUNT).forEach((note) => entries.push(noteEntry(note, 'recent')))
    entries.push({ kind: 'new', key: 'new' })
    return { entries, matchCount: 0 }
  }

  const matches = (title: string) => folded(displayNoteTitle(title)).includes(filter)
  const matching = others.filter((note) => matches(note.title))
  const currentMatches = currentEntry !== null && matches(currentEntry.title)
  if (currentMatches && currentEntry) entries.push(currentEntry)
  matching.slice(0, MATCHING_NOTE_LIMIT - (currentMatches ? 1 : 0)).forEach((note) => entries.push(noteEntry(note, 'match')))
  entries.push({ kind: 'new', key: 'new' })
  return { entries, matchCount: matching.length + (currentMatches ? 1 : 0) }
}

// --- where the chooser sits ------------------------------------------------------------

export interface ChooserPlacement {
  top: number
  left: number
  side: 'below' | 'above'
}

// Below the control when it fits (or when there is more room below than above), else above;
// start-aligned with the control unless that runs off the right edge; always inside the
// viewport with a small margin.
export function placeChooser(
  anchor: { top: number; bottom: number; left: number; right: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
): ChooserPlacement {
  const roomBelow = viewport.height - anchor.bottom - gap - margin
  const roomAbove = anchor.top - gap - margin
  const side = size.height <= roomBelow || roomBelow >= roomAbove ? 'below' : 'above'
  const preferredTop = side === 'below' ? anchor.bottom + gap : anchor.top - gap - size.height
  const top = Math.min(Math.max(preferredTop, margin), Math.max(margin, viewport.height - size.height - margin))
  const preferredLeft = anchor.left + size.width > viewport.width - margin ? anchor.right - size.width : anchor.left
  const left = Math.min(Math.max(preferredLeft, margin), Math.max(margin, viewport.width - size.width - margin))
  return { top, left, side }
}
