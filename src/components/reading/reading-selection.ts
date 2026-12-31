// The pure decisions behind Reading: which verse a route selects, which chapter the reader is
// in, which notes and names belong to a verse or a chapter, and the words that name them.
// Nothing here fetches or renders, so every rule is testable on its own
// (tests/reading-selection.test.mjs).
//
// Kept dependency-free on purpose: the tests import this module directly under Node's type
// stripping, so only erasable TypeScript syntax may appear and every import is type-only.

// --- the shapes this module reads ---------------------------------------------------------

export interface SpanLike {
  key: string
  label: string
  start: number
  // The person, group, or place record this name resolves to; absent when there is none.
  nodeId?: string
}

export interface UnitLike {
  address: string
  displayAddress: string
  text: string
  entities?: readonly SpanLike[]
  crossReferences?: readonly { display: string; address: string | null }[]
}

export interface EditionUnitsLike {
  editionId: string
  units: readonly UnitLike[]
}

export interface ChapterLike {
  chapter: number
  address: string
  label: string
  firstUnitAddress: string
}

export interface NavigationTargetLike {
  address: string
  label: string
}

export interface PassageContextLike {
  bookTitle: string
  chapters: readonly ChapterLike[]
  previous: NavigationTargetLike | null
  next: NavigationTargetLike | null
}

export interface PassageLike {
  corpusId: string
  address: string
  displayAddress: string
  editions: readonly EditionUnitsLike[]
  context?: PassageContextLike
  focus?: { start: string; end: string }
  editionFocus?: Readonly<Record<string, { start: string; end: string }>>
}

// --- the selection ------------------------------------------------------------------------

// The verses the reader selected: one edition's units from `anchor` (where the selection
// started) to `focus` (where Shift moved it), in either direction.
export interface ReadingSelection {
  editionId: string
  anchor: string
  focus: string
}

export function unitsOf(passage: PassageLike | null, editionId: string): readonly UnitLike[] {
  return passage?.editions.find((entry) => entry.editionId === editionId)?.units ?? []
}

export function findUnit(passage: PassageLike | null, address: string, editionOrder?: readonly string[]): UnitLike | null {
  if (!passage) return null
  const editions = editionOrder
    ? editionOrder.map((editionId) => passage.editions.find((entry) => entry.editionId === editionId)).filter((entry): entry is EditionUnitsLike => entry !== undefined)
    : passage.editions
  for (const edition of editions) {
    const unit = edition.units.find((candidate) => candidate.address === address)
    if (unit) return unit
  }
  return null
}

// What a route's address selects in a loaded passage. The address names a verse in one of
// the shown editions (the first column wins when several share it), or, when the passage was
// loaded for exactly this address (`loadedFor`), the verses each edition's own units cover: a
// typed range, or an Odyssey line inside a translation card. A chapter or book address
// selects nothing.
export function selectionFromLocation(
  passage: PassageLike | null,
  editionOrder: readonly string[],
  address: string,
  endAddress?: string,
  loadedFor?: string | null,
): ReadingSelection | null {
  if (!passage) return null
  for (const editionId of editionOrder) {
    const units = unitsOf(passage, editionId)
    if (!units.some((unit) => unit.address === address)) continue
    const focus = endAddress && units.some((unit) => unit.address === endAddress) ? endAddress : address
    return { editionId, anchor: address, focus }
  }
  // The server mapped the requested address onto each edition's units when it loaded the
  // passage for it; that mapping says nothing about any other address.
  if (loadedFor !== address || !passage.focus) return null
  for (const editionId of editionOrder) {
    const mapped = passage.editionFocus?.[editionId]
    if (!mapped) continue
    const units = unitsOf(passage, editionId)
    if (!units.some((unit) => unit.address === mapped.start)) continue
    return { editionId, anchor: mapped.start, focus: units.some((unit) => unit.address === mapped.end) ? mapped.end : mapped.start }
  }
  return null
}

// The selected units in document order, whichever way the selection was made.
export function selectedAddresses(units: readonly UnitLike[], selection: ReadingSelection | null): readonly string[] {
  if (!selection) return []
  const anchorIndex = units.findIndex((unit) => unit.address === selection.anchor)
  const focusIndex = units.findIndex((unit) => unit.address === selection.focus)
  if (anchorIndex === -1) return [selection.anchor]
  if (focusIndex === -1) return [selection.anchor]
  const [start, end] = anchorIndex <= focusIndex ? [anchorIndex, focusIndex] : [focusIndex, anchorIndex]
  return units.slice(start, end + 1).map((unit) => unit.address)
}

// The location a selection writes into the route: its first verse, and its last when it
// covers more than one.
export function selectionLocation(addresses: readonly string[]): { address: string; endAddress?: string } | null {
  if (addresses.length === 0) return null
  const address = addresses[0]
  const last = addresses[addresses.length - 1]
  return last === address ? { address } : { address, endAddress: last }
}

// --- where the reader is ------------------------------------------------------------------

// True when a loaded passage already shows this address: one of its units, one of its
// chapters, or the passage itself. Such an address is applied in place, without a new load.
export function passageShows(passage: PassageLike | null, address: string): boolean {
  if (!passage) return false
  if (passage.address === address) return true
  if (passage.context?.chapters.some((chapter) => chapter.address === address)) return true
  return passage.editions.some((edition) => edition.units.some((unit) => unit.address === address))
}

// The chapter an address belongs to, found by unit order alone (the passage's chapters list
// each chapter's first unit), never by reading the address. Null for a passage without
// chapters (an Odyssey book), where the passage itself is the place.
export function chapterOf(passage: PassageLike | null, baseUnits: readonly UnitLike[], address: string | null | undefined): ChapterLike | null {
  const chapters = passage?.context?.chapters ?? []
  if (chapters.length === 0) return null
  if (!address) return chapters[0]
  const direct = chapters.find((chapter) => chapter.address === address)
  if (direct) return direct
  const unitIndex = baseUnits.findIndex((unit) => unit.address === address)
  if (unitIndex === -1) return chapters[0]
  let containing: ChapterLike = chapters[0]
  for (const chapter of chapters) {
    const firstIndex = baseUnits.findIndex((unit) => unit.address === chapter.firstUnitAddress)
    if (firstIndex !== -1 && firstIndex <= unitIndex) containing = chapter
  }
  return containing
}

// The units of one chapter of the loaded passage, in order (all units when the passage has
// no chapters).
export function chapterUnits(passage: PassageLike | null, baseUnits: readonly UnitLike[], chapter: ChapterLike | null): readonly UnitLike[] {
  const chapters = passage?.context?.chapters ?? []
  if (!chapter || chapters.length === 0) return baseUnits
  const index = chapters.findIndex((candidate) => candidate.address === chapter.address)
  const start = baseUnits.findIndex((unit) => unit.address === chapter.firstUnitAddress)
  if (index === -1 || start === -1) return []
  const following = chapters[index + 1]
  const end = following ? baseUnits.findIndex((unit) => unit.address === following.firstUnitAddress) : -1
  return baseUnits.slice(start, end === -1 ? undefined : end)
}

// ‹ and › from the chapter the reader is in: the neighbouring chapter inside the loaded
// window when there is one, otherwise the passage's own neighbours.
export function adjacentPlaces(passage: PassageLike | null, chapter: ChapterLike | null): { previous: NavigationTargetLike | null; next: NavigationTargetLike | null } {
  const context = passage?.context
  if (!context) return { previous: null, next: null }
  const index = chapter ? context.chapters.findIndex((candidate) => candidate.address === chapter.address) : -1
  if (index === -1) return { previous: context.previous, next: context.next }
  const before = context.chapters[index - 1]
  const after = context.chapters[index + 1]
  return {
    previous: before ? { address: before.address, label: before.label } : context.previous,
    next: after ? { address: after.address, label: after.label } : context.next,
  }
}

// --- notes --------------------------------------------------------------------------------

export interface ReferenceLinkLike {
  start: string
  end: string
  noteId: string
  title: string
}

export interface LinkedNote {
  noteId: string
  title: string
}

// Every unit a reference link covers, in the given unit order: a single verse, or each verse
// from its start to its end. A link to a whole chapter or book covers no single verse.
function coveredIndexes(link: ReferenceLinkLike, order: ReadonlyMap<string, number>): readonly number[] {
  const start = order.get(link.start)
  const end = order.get(link.end)
  if (start === undefined && end === undefined) return []
  if (start === undefined) return [end as number]
  if (end === undefined) return [start]
  const [from, to] = start <= end ? [start, end] : [end, start]
  const indexes: number[] = []
  for (let index = from; index <= to; index += 1) indexes.push(index)
  return indexes
}

// The notes linking each unit of a passage, keyed by unit address, each note once.
export function notesByUnit(links: readonly ReferenceLinkLike[], units: readonly UnitLike[]): ReadonlyMap<string, readonly LinkedNote[]> {
  const order = new Map(units.map((unit, index) => [unit.address, index]))
  const byUnit = new Map<string, LinkedNote[]>()
  for (const link of links) {
    for (const index of coveredIndexes(link, order)) {
      const address = units[index].address
      const notes = byUnit.get(address) ?? []
      if (!notes.some((note) => note.noteId === link.noteId)) notes.push({ noteId: link.noteId, title: link.title })
      byUnit.set(address, notes)
    }
  }
  return byUnit
}

// The notes linking any of these verses, each once, in the order they were found.
export function notesCovering(links: readonly ReferenceLinkLike[], units: readonly UnitLike[], addresses: readonly string[]): readonly LinkedNote[] {
  const byUnit = notesByUnit(links, units)
  const notes: LinkedNote[] = []
  for (const address of addresses) {
    for (const note of byUnit.get(address) ?? []) {
      if (!notes.some((candidate) => candidate.noteId === note.noteId)) notes.push(note)
    }
  }
  return notes
}

// The notes linking a chapter: the chapter itself, or any verse in it.
export function notesInChapter(links: readonly ReferenceLinkLike[], chapterAddress: string | null, units: readonly UnitLike[]): readonly LinkedNote[] {
  const inChapter = new Set(units.map((unit) => unit.address))
  const notes: LinkedNote[] = []
  for (const link of links) {
    const touches = (chapterAddress !== null && (link.start === chapterAddress || link.end === chapterAddress))
      || inChapter.has(link.start) || inChapter.has(link.end)
    if (touches && !notes.some((note) => note.noteId === link.noteId)) notes.push({ noteId: link.noteId, title: link.title })
  }
  return notes
}

// "1 note links Genesis 2:14", "2 notes link Genesis 2:14"
export function noteBadgeLabel(count: number, label: string): string {
  return `${count} note${count === 1 ? ' links' : 's link'} ${label}`
}

// --- highlights ---------------------------------------------------------------------------

export interface HighlightLike {
  id: string
  editionId: string
  highlighterId: string
  coveredAddresses: readonly string[]
  status?: string
}

// Units of one edition: the selected verses, or one edition's share of a chapter.
export interface UnitScope {
  editionId: string
  addresses: readonly string[]
}

// The highlights painted on any of these units, each once, in their saved order: what a
// pressed swatch, Remove highlight, and Remove highlights in this chapter act on. A highlight
// counts only in the edition it was made in, and only when it is resolved (one that needs
// review is not painted, so nothing on the page would show it going).
export function highlightsTouching<T extends HighlightLike>(highlights: readonly T[], scopes: readonly UnitScope[]): readonly T[] {
  const wanted = new Map<string, Set<string>>()
  for (const scope of scopes) {
    const addresses = wanted.get(scope.editionId) ?? new Set<string>()
    for (const address of scope.addresses) addresses.add(address)
    wanted.set(scope.editionId, addresses)
  }
  return highlights.filter((highlight) => {
    if (highlight.status !== undefined && highlight.status !== 'resolved') return false
    const addresses = wanted.get(highlight.editionId)
    return addresses !== undefined && highlight.coveredAddresses.some((address) => addresses.has(address))
  })
}

// The highlighters marking a set of highlights: the swatches that show pressed.
export function appliedHighlighterIds(highlights: readonly HighlightLike[]): ReadonlySet<string> {
  return new Set(highlights.map((highlight) => highlight.highlighterId))
}

// The units "this chapter" covers in each shown edition. Editions share a chapter's addresses
// (a Bible verse); a passage without chapters (an Odyssey book, where a translation card has
// addresses of its own) counts every unit of every edition.
export function chapterScopes(passage: PassageLike | null, editionOrder: readonly string[], chapterAddresses: readonly string[]): readonly UnitScope[] {
  if (!passage) return []
  if (passage.context?.chapters.length) return editionOrder.map((editionId) => ({ editionId, addresses: chapterAddresses }))
  return editionOrder.map((editionId) => ({ editionId, addresses: unitsOf(passage, editionId).map((unit) => unit.address) }))
}

// "Removed the highlight on Genesis 2:14", "Removed 3 highlights in Genesis 2", and when notes
// link some of them, "…, which a note links to" or "…, 1 of them linked from a note".
export function highlightRemovalMessage(count: number, placeLabel: string, scope: 'selection' | 'chapter', linkedCount = 0): string {
  const where = `${scope === 'chapter' ? 'in' : 'on'} ${placeLabel}`
  if (count === 1) return `Removed the highlight ${where}${linkedCount > 0 ? ', which a note links to' : ''}`
  const linked = linkedCount <= 0 ? '' : linkedCount === 1 ? ', 1 of them linked from a note' : `, ${linkedCount} of them linked from notes`
  return `Removed ${count} highlights ${where}${linked}`
}

// How many of these highlights at least one note links to.
export function linkedHighlightCount(highlights: readonly { linkedNoteCount?: number }[]): number {
  return highlights.filter((highlight) => (highlight.linkedNoteCount ?? 0) > 0).length
}

// What the highlights menu says before Remove all: how many highlights mark the part of the
// text in view, how many of them notes link to and what happens to those notes, and that the
// removal can be undone. "4 highlights mark this part of the text. 2 are linked from notes;
// the notes keep the link and say the highlight is gone. Removing them can be undone right
// after."
export function highlightsMenuSummary(highlights: readonly { linkedNoteCount?: number }[]): string {
  if (highlights.length === 0) return 'Nothing is highlighted in this part of the text.'
  const linked = highlights.filter((highlight) => (highlight.linkedNoteCount ?? 0) > 0)
  if (highlights.length === 1) {
    const notes = linked[0]?.linkedNoteCount ?? 0
    const notesLine = notes === 0
      ? ''
      : notes === 1
        ? ' A note links to it; the note keeps the link and says the highlight is gone.'
        : ` ${notes} notes link to it; the notes keep the link and say the highlight is gone.`
    return `One highlight marks this part of the text.${notesLine} Removing it can be undone right after.`
  }
  const notesLine = linked.length === 0
    ? ''
    : linked.length === 1 && linked[0].linkedNoteCount === 1
      ? ' 1 is linked from a note; the note keeps the link and says the highlight is gone.'
      : ` ${linked.length} ${linked.length === 1 ? 'is' : 'are'} linked from notes; the notes keep the link and say the highlight is gone.`
  return `${highlights.length} highlights mark this part of the text.${notesLine} Removing them can be undone right after.`
}

// --- people and places --------------------------------------------------------------------

export interface EntityRow {
  id: string
  label: string
  // 'place' when that is known; anything else is a person, group, or other name.
  kind?: string
}

export interface AttestedEntity {
  id: string
  label: string
  kind: string
}

// Perseus TEI marks places with a geographic key ("perseus,Sicily", "tgn,1000074"); every
// other key carries no kind, so none is invented.
export function spanKind(key: string): string | undefined {
  return /^(perseus|tgn),/i.test(key) ? 'place' : undefined
}

function spansInOrder(unit: UnitLike): readonly SpanLike[] {
  return [...(unit.entities ?? [])].filter((span) => Boolean(span.nodeId)).sort((left, right) => left.start - right.start)
}

function addRow(rows: EntityRow[], row: EntityRow) {
  if (!rows.some((candidate) => candidate.id === row.id)) rows.push(row)
}

// The people and places of the selected verses only, in the order they appear: each selected
// verse's marked names, then the names the connections attest for that verse, then the names
// marked in the matching verses of the other shown editions (an Odyssey translation carries
// the names its Greek line does not). Only names with a record are listed, each once.
export function passageEntityRows(input: {
  passage: PassageLike | null
  selection: ReadingSelection | null
  addresses: readonly string[]
  editionOrder: readonly string[]
  alignedByEdition: ReadonlyMap<string, ReadonlySet<string>>
  attested: ReadonlyMap<string, readonly AttestedEntity[]>
}): readonly EntityRow[] {
  const { passage, selection, addresses, editionOrder, alignedByEdition, attested } = input
  if (!passage || !selection) return []
  const kinds = new Map<string, string>()
  for (const entities of attested.values()) for (const entity of entities) kinds.set(entity.id, entity.kind)
  const rows: EntityRow[] = []
  const units = unitsOf(passage, selection.editionId)
  for (const address of addresses) {
    const unit = units.find((candidate) => candidate.address === address)
    if (unit) {
      for (const span of spansInOrder(unit)) addRow(rows, { id: span.nodeId!, label: span.label, kind: kinds.get(span.nodeId!) ?? spanKind(span.key) })
    }
    for (const entity of attested.get(address) ?? []) addRow(rows, { id: entity.id, label: entity.label, kind: entity.kind })
  }
  for (const editionId of editionOrder) {
    if (editionId === selection.editionId) continue
    const aligned = alignedByEdition.get(editionId)
    if (!aligned || aligned.size === 0) continue
    for (const unit of unitsOf(passage, editionId)) {
      if (!aligned.has(unit.address)) continue
      for (const span of spansInOrder(unit)) addRow(rows, { id: span.nodeId!, label: span.label, kind: kinds.get(span.nodeId!) ?? spanKind(span.key) })
    }
  }
  return rows
}

// The people and places marked in one chapter, in the order they first appear: the first
// column's names, then any only another edition marks. Only names with a record, each once.
export function chapterEntityRows(passage: PassageLike | null, editionOrder: readonly string[], chapterAddresses: readonly string[]): readonly EntityRow[] {
  if (!passage) return []
  const inChapter = new Set(chapterAddresses)
  const rows: EntityRow[] = []
  editionOrder.forEach((editionId, index) => {
    for (const unit of unitsOf(passage, editionId)) {
      // Other editions share the first column's addresses (a Bible verse); an edition whose
      // units are addressed on its own (an Odyssey translation card) counts whole when the
      // passage has no chapters to divide it.
      if (index > 0 && inChapter.size > 0 && !inChapter.has(unit.address) && passage.context?.chapters.length) continue
      if (index === 0 && !inChapter.has(unit.address)) continue
      for (const span of spansInOrder(unit)) addRow(rows, { id: span.nodeId!, label: span.label, kind: spanKind(span.key) })
    }
  })
  return rows
}

// --- words --------------------------------------------------------------------------------

// Punctuation that closes what comes before it, which a line must never begin with.
const CLOSING_PUNCTUATION = /^[.,;:!?…’”'")\]}»›]+/u
// Punctuation that opens what comes after it, which a line must never end with: an opening
// quote or bracket right before a word (after a space, or at the start of the text).
const OPENING_PUNCTUATION = /(?<=^|\s)[“‘"'(\[{«‹¿¡„‚]+$/u

// A marked name's run of text takes the punctuation right around it ("Gihon" + ". It is…"
// becomes "Gihon" with "." kept beside it; 'sade: "' + "Rabbi" keeps the quote with "Rabbi"),
// so the line can never break between a name and its full stop or its opening quote. Only
// when the neighbouring run is plain text under the same highlights, so the punctuation keeps
// its own marks.
export function attachNamePunctuation<Segment extends { text: string; entity?: unknown; highlights: readonly { id: string }[] }>(segments: readonly Segment[]): (Segment & { leading?: string; trailing?: string })[] {
  const result: (Segment & { leading?: string; trailing?: string })[] = segments.map((segment) => ({ ...segment }))
  const sameMarks = (left: Segment, right: Segment) => left.highlights.map((highlight) => highlight.id).join(' ') === right.highlights.map((highlight) => highlight.id).join(' ')
  for (let index = 0; index < result.length; index += 1) {
    const segment = result[index]
    if (!segment.entity) continue
    const previous = result[index - 1]
    if (previous && !previous.entity && sameMarks(previous, segment)) {
      const punctuation = OPENING_PUNCTUATION.exec(previous.text)?.[0]
      if (punctuation) {
        segment.leading = punctuation
        previous.text = previous.text.slice(0, -punctuation.length)
      }
    }
    const next = result[index + 1]
    if (next && !next.entity && sameMarks(segment, next)) {
      const punctuation = CLOSING_PUNCTUATION.exec(next.text)?.[0]
      if (punctuation) {
        segment.trailing = punctuation
        next.text = next.text.slice(punctuation.length)
      }
    }
  }
  return result.filter((segment) => segment.text.length > 0 || segment.leading || segment.trailing)
}

// "John 3:16" + "John 3:18" → "John 3:16–18"; "John 3:36" + "John 4:2" → "John 3:36–4:2";
// labels with nothing in common stay fully spelled out.
export function compressRangeLabel(start: string, end: string): string {
  if (start === end) return start
  let common = 0
  while (common < start.length && common < end.length && start[common] === end[common]) common += 1
  const boundary = Math.max(end.lastIndexOf(':', common), end.lastIndexOf(' ', common), end.lastIndexOf(',', common))
  const suffix = boundary >= 0 && boundary < common ? end.slice(boundary + 1) : end
  return `${start}–${suffix}`
}

// What Copy puts on the clipboard: the reference with its edition, then the words.
export function selectionCopyText(label: string, editionLabel: string, texts: readonly string[]): string {
  const words = texts.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ')
  return `${label} (${editionLabel})\n${words}`
}

// Levenshtein distance capped at `bound` (null past it): small and early-exiting, only ever
// run over a book's few dozen titles for did-you-mean suggestions.
export function boundedEditDistance(left: string, right: string, bound: number): number | null {
  if (Math.abs(left.length - right.length) > bound) return null
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i]
    let rowMinimum = i
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      rowMinimum = Math.min(rowMinimum, current[j])
    }
    if (rowMinimum > bound) return null
    previous = current
  }
  return previous[right.length] <= bound ? previous[right.length] : null
}

// Did-you-mean for a mistyped book ("Genesus 1:1" → "Genesis 1:1", "Bok 9" → "Book 9"), from
// the book's own table of contents: a close whole title, or a close book name with the typed
// chapter and verse kept. At most three.
export function bookNameSuggestions(query: string, titles: readonly string[]): readonly string[] {
  if (titles.length === 0) return []
  const trimmed = query.trim()
  const suggestions: string[] = []
  const wholeMatches = titles
    .map((title) => ({ title, distance: boundedEditDistance(trimmed.toLowerCase(), title.toLowerCase(), 2) }))
    .filter((candidate): candidate is { title: string; distance: number } => candidate.distance !== null && candidate.distance > 0)
    .sort((left, right) => left.distance - right.distance)
  for (const candidate of wholeMatches) suggestions.push(candidate.title)
  const match = /^(\D+?)(\s+[\d:.,\s]*)?$/.exec(trimmed)
  const typedBook = match?.[1]?.trim()
  if (typedBook && typedBook.length >= 3) {
    const rest = match?.[2]?.trim() ?? ''
    const needle = typedBook.toLowerCase()
    const scored = titles
      .map((title) => ({ title, distance: boundedEditDistance(needle, title.toLowerCase(), 2) }))
      .filter((candidate) => candidate.distance !== null || candidate.title.toLowerCase().startsWith(needle))
      .sort((left, right) => (left.distance ?? 0) - (right.distance ?? 0))
    for (const candidate of scored) suggestions.push(rest ? `${candidate.title} ${rest}` : candidate.title)
  }
  return [...new Set(suggestions)].filter((suggestion) => suggestion.toLowerCase() !== trimmed.toLowerCase()).slice(0, 3)
}
