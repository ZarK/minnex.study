// What the one search field offers while the reader types. Pure, so the grouping and the
// limits are unit-tested (tests/shell-routing.test.mjs, tests/search-page.test.mjs).
//
//   Passages          a typed reference the books recognise ("Go to Genesis 2:14"), from the
//                     notebook's link suggestions (GET /api/library/notebook/link-suggestions)
//   People & places   at most three, in the search engine's own order: names that equal what
//                     was typed first, the most mentioned first among them; then names that
//                     only start with what was typed ("Athen" → Athens), from the notebook's
//                     link suggestions
//   On the map        at most three realms, countries, cities and landmarks of the world map,
//                     in the search engine's own order; each opens the atlas at its own year.
//                     A map name that is exactly what was typed comes before people and
//                     places that only hold some of the words ("Mexico City" before the City
//                     of Salt); a city or realm found by another name says so ("Leningrad,
//                     another name for Saint Petersburg")
//   Notes             at most three, in the search engine's own order
//   (always last)     "See all results for "…"", the results page
//
// People & places, On the map and Notes come from the search engine (GET /api/search, one
// kind each). The map has no fallback: until the engine answers, it is left out.
// A group the engine has not answered yet (a failed request, or a first build still running
// with nothing to show) falls back to the link suggestions for that group, closest names
// first, so the field never goes blank while the engine gets ready.
//
// Tests import this module directly under Node's type stripping, so only type imports may
// reach other modules.

import type { LinkSuggestion } from '../../domain/notes'
import type { ObjectRef } from '../../domain/object-ref'
import type { SearchResult } from '../../domain/search'

export type GlobalSearchGroupId = 'passages' | 'people' | 'map' | 'notes' | 'all'

// `heading` is the title the opened card or page carries, where the keyboard follows the
// choice (the label "Leningrad, another name for Saint Petersburg" opens "Saint Petersburg").
export type GlobalSearchOption =
  | { id: string; kind: 'open'; label: string; detail: string | null; ref: ObjectRef; heading?: string }
  | { id: string; kind: 'search'; label: string; query: string }

export interface GlobalSearchGroup {
  id: GlobalSearchGroupId
  // The visible group heading; the last group (see all results) has none.
  heading: string | null
  options: readonly GlobalSearchOption[]
}

// The search engine's answers for the typed text, one kind each. Absent means the engine has
// not answered that kind; an empty list means it answered and nothing matched.
export interface RankedSuggestions {
  entities?: readonly SearchResult[]
  map?: readonly SearchResult[]
  notes?: readonly SearchResult[]
}

export const GROUP_LIMIT = 3
// A note's detail line is its folder, or else a short piece of the text around the match.
const NOTE_DETAIL_LENGTH = 90

// Exact names first, then names that start with what was typed, then the rest, each in the
// order the notebook ranked them.
function closeness(label: string, query: string): number {
  const name = label.toLocaleLowerCase()
  const typed = query.toLocaleLowerCase()
  if (name === typed) return 0
  if (name.startsWith(typed)) return 1
  return 2
}

function closestFirst(suggestions: readonly LinkSuggestion[], query: string): LinkSuggestion[] {
  return suggestions
    .map((suggestion, index) => ({ suggestion, index, rank: closeness(suggestion.label, query) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.suggestion)
}

function clip(text: string, length: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat
}

// "Place · 13 passages · first in Genesis 2:8 · Bible": what kind of name it is and how often
// the books mention it, where they first do, and which book. Two people with the same name
// are told apart by where each first appears.
export function entitySuggestionDetail(result: SearchResult): string | null {
  const parts = [result.detail, result.firstPassage ? `first in ${result.firstPassage}` : null, result.bookLabel]
  const detail = parts.filter((part): part is string => typeof part === 'string' && part.trim().length > 0).join(' · ')
  return detail.length > 0 ? detail : null
}

export function noteSuggestionDetail(result: SearchResult): string | null {
  if (result.readingNote) return 'Reading note'
  if (result.folder) return result.folder
  const excerpt = clip(result.snippet, NOTE_DETAIL_LENGTH)
  return excerpt.length > 0 ? excerpt : null
}

// "Realm · 31 BCE – 394 CE · capital at Rome 27 BCE – 394 CE", "City · Turkey · name used
// 330 CE – 1922 CE · now Istanbul": what is on the map, where today, and the years the name
// it was found by applies.
export function mapSuggestionDetail(result: SearchResult): string | null {
  return result.detail && result.detail.trim().length > 0 ? result.detail : null
}

// The name a map result is offered under: the name it is shown under, or the other name it
// was found by and what that names ("Leningrad, another name for Saint Petersburg").
export function mapResultLabel(result: Pick<SearchResult, 'title' | 'matchedName'>): string {
  const other = result.matchedName?.trim()
  return other ? `${other}, another name for ${result.title}` : result.title
}

// An exact map name goes before people and places that are not named exactly what was typed.
export function mapFirst(entities: readonly SearchResult[] | undefined, map: readonly SearchResult[] | undefined): boolean {
  if (!map?.some((result) => result.exactName)) return false
  return !(entities ?? []).some((result) => result.exactName)
}

// What a person, place, map, or note result opens: their page, the atlas at the feature's
// year with it selected, the note, or (a Reading note saved before Notes existed) Reading at
// its verse.
function resultRef(result: SearchResult): ObjectRef | null {
  if (result.kind === 'entity') return result.entityId ? { kind: 'entity', entityId: result.entityId } : null
  if (result.kind === 'feature') {
    if (!result.featureId || !result.featureKind) return null
    const ref: ObjectRef = { kind: 'feature', featureKind: result.featureKind, featureId: result.featureId, label: result.title }
    return typeof result.year === 'number' ? { ...ref, year: result.year } : ref
  }
  if (result.kind !== 'note') return null
  if (result.noteId) return { kind: 'note', noteId: result.noteId }
  const corpusId = result.reference?.corpusId ?? result.corpusId
  const start = result.reference?.start ?? result.address
  return corpusId && start ? { kind: 'passage', corpusId, start, end: result.reference?.end ?? start } : null
}

// The people and places among the notebook's suggestions whose name, or a word of it, starts
// with what was typed ("Athen" finds Athens and Athena, "Planche" finds Planchet), closest
// first.
function namesStartingWith(suggestions: readonly LinkSuggestion[], query: string): GlobalSearchOption[] {
  const typed = query.toLocaleLowerCase()
  const begins = (label: string) => {
    const name = label.toLocaleLowerCase()
    return name.startsWith(typed) || name.split(/[\s\-–’']+/).some((word) => word.startsWith(typed))
  }
  const named = suggestions.filter((suggestion) => (suggestion.group === 'people' || suggestion.group === 'places' || suggestion.group === 'more')
    && suggestion.target.kind === 'entity'
    && begins(suggestion.label))
  const options: GlobalSearchOption[] = []
  for (const suggestion of closestFirst(named, query)) {
    if (suggestion.target.kind !== 'entity') continue
    options.push({
      id: `entity:${suggestion.target.entityId}`,
      kind: 'open',
      label: suggestion.label,
      detail: suggestion.detail || null,
      ref: { kind: 'entity', entityId: suggestion.target.entityId },
    })
  }
  return options
}

function sameEntity(left: ObjectRef, right: ObjectRef): boolean {
  return left.kind === 'entity' && right.kind === 'entity' && left.entityId === right.entityId
}

function rankedOptions(
  results: readonly SearchResult[],
  detail: (result: SearchResult) => string | null,
  label: (result: SearchResult) => string = (result) => result.title,
): GlobalSearchOption[] {
  const options: GlobalSearchOption[] = []
  for (const result of results) {
    if (options.length >= GROUP_LIMIT) break
    const ref = resultRef(result)
    if (!ref) continue
    options.push({ id: result.key, kind: 'open', label: label(result), detail: detail(result), ref, heading: result.title })
  }
  return options
}

export function buildGlobalSearchGroups(query: string, suggestions: readonly LinkSuggestion[], ranked: RankedSuggestions = {}): readonly GlobalSearchGroup[] {
  const typed = query.trim()
  if (typed.length === 0) return []
  const groups: GlobalSearchGroup[] = []

  const passages: GlobalSearchOption[] = []
  for (const suggestion of suggestions) {
    const target = suggestion.target
    if (suggestion.group !== 'passages' || target.kind !== 'reference') continue
    passages.push({
      id: `passage:${target.corpusId}:${target.start}`,
      kind: 'open',
      label: `Go to ${suggestion.label}`,
      detail: suggestion.detail || null,
      ref: { kind: 'passage', corpusId: target.corpusId, start: target.start, end: target.end },
    })
  }
  if (passages.length > 0) groups.push({ id: 'passages', heading: 'Passages', options: passages })

  let people: GlobalSearchOption[] = []
  if (ranked.entities) {
    people = rankedOptions(ranked.entities, entitySuggestionDetail)
    // The engine finds whole words; a name only begun ("Athen", "Planche") comes from the
    // notebook's suggestions and fills the group after the engine's own answers.
    for (const option of namesStartingWith(suggestions, typed)) {
      if (people.length >= GROUP_LIMIT) break
      if (people.some((existing) => existing.kind === 'open' && option.kind === 'open' && sameEntity(existing.ref, option.ref))) continue
      people.push(option)
    }
  } else {
    const named = suggestions.filter((suggestion) => (suggestion.group === 'people' || suggestion.group === 'places' || suggestion.group === 'more') && suggestion.target.kind === 'entity')
    for (const suggestion of closestFirst(named, typed).slice(0, GROUP_LIMIT)) {
      if (suggestion.target.kind !== 'entity') continue
      people.push({
        id: `entity:${suggestion.target.entityId}`,
        kind: 'open',
        label: suggestion.label,
        detail: suggestion.detail || null,
        ref: { kind: 'entity', entityId: suggestion.target.entityId },
      })
    }
  }
  const map = ranked.map ? rankedOptions(ranked.map, mapSuggestionDetail, mapResultLabel) : []
  const peopleGroup: GlobalSearchGroup | null = people.length > 0 ? { id: 'people', heading: 'People & places', options: people } : null
  const mapGroup: GlobalSearchGroup | null = map.length > 0 ? { id: 'map', heading: 'On the map', options: map } : null
  // Until the engine answers for people and places, the notebook's own suggestions stand in:
  // one named exactly what was typed keeps them first.
  const exactPerson = !ranked.entities && people.some((option) => closeness(option.label, typed) === 0)
  const ordered = !exactPerson && mapFirst(ranked.entities, ranked.map) ? [mapGroup, peopleGroup] : [peopleGroup, mapGroup]
  for (const group of ordered) if (group) groups.push(group)

  let notes: GlobalSearchOption[] = []
  if (ranked.notes) {
    notes = rankedOptions(ranked.notes, noteSuggestionDetail)
  } else {
    for (const suggestion of suggestions) {
      if (notes.length >= GROUP_LIMIT) break
      if (suggestion.group !== 'notes' || suggestion.target.kind !== 'note') continue
      notes.push({
        id: `note:${suggestion.target.noteId}`,
        kind: 'open',
        label: suggestion.label,
        detail: suggestion.detail || null,
        ref: { kind: 'note', noteId: suggestion.target.noteId },
      })
    }
  }
  if (notes.length > 0) groups.push({ id: 'notes', heading: 'Notes', options: notes })

  groups.push({ id: 'all', heading: null, options: [{ id: 'all', kind: 'search', label: `See all results for “${typed}”`, query: typed }] })
  return groups
}

// The options in the order the arrow keys move through them.
export function flattenGlobalSearchGroups(groups: readonly GlobalSearchGroup[]): readonly GlobalSearchOption[] {
  return groups.flatMap((group) => group.options)
}
