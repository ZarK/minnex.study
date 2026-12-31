import { MapPinIcon } from '@heroicons/react/16/solid'
import type { Ref } from 'react'

import type { SearchResult } from '../../domain/search'
import { Button } from '../primitives'
import { snippetSegments } from './search-page'

// The rows of the search results page. Each row has one way to open what it is: a passage's
// reference, a note's title, a person's or place's Open. Rows take part in their list's
// roving focus (the arrow keys move between rows): the row's opening control, its first
// button, carries the list's tabIndex and reports focus; the list reaches it through `rowRef`.

interface RovingControl {
  rowRef?: Ref<HTMLLIElement>
  onFocus?: () => void
  tabIndex: number
}

// The snippet with the matched words marked. The mark keeps at least 4.5:1 against its tint
// in both themes (ink on a light warning wash).
export function HighlightedSnippet({ className, query, result }: { className?: string; query: string; result: Pick<SearchResult, 'snippet' | 'occurrences'> }) {
  const segments = snippetSegments(result.snippet, result.occurrences, query)
  if (segments.length === 0) return null
  return (
    <p className={className}>
      {segments.map((segment, index) => (
        segment.match
          ? <mark key={index} className="rounded-sm bg-study-warning/20 px-0.5 text-study-ink">{segment.text}</mark>
          : <span key={index}>{segment.text}</span>
      ))}
    </p>
  )
}

const titleButtonClasses = 'min-w-0 rounded-sm text-left text-lg font-medium text-study-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-study-accent'

export interface SearchPassageRowProperties extends RovingControl {
  // "ASV, WEB · 4 places"
  meta: string
  onOpen: () => void
  query: string
  result: SearchResult
}

// A passage: its reference (opens Reading there), the snippet from the edition that matched
// best, and where else it matched.
export function SearchPassageRow({ meta, onFocus, onOpen, query, result, rowRef, tabIndex }: SearchPassageRowProperties) {
  return (
    <li ref={rowRef} className="border-b panel-divider py-3">
      <article className="grid min-w-0 gap-1">
        <h3 className="min-w-0">
          <button type="button" tabIndex={tabIndex} onFocus={onFocus} onClick={onOpen} className={titleButtonClasses}>
            {result.displayAddress ?? result.title}
          </button>
        </h3>
        <HighlightedSnippet query={query} result={result} className="max-w-[72ch] text-pretty text-style-body text-study-text" />
        {meta ? <p className="text-style-meta text-study-muted">{meta}</p> : null}
      </article>
    </li>
  )
}

export interface SearchNoteRowProperties extends RovingControl {
  // "Saved lists · Changed 9 Oct 2026"
  meta: string
  onOpen: () => void
  query: string
  result: SearchResult
}

// A note: its title (opens the note, or Reading for a Reading note saved before Notes), and
// the words around the match.
export function SearchNoteRow({ meta, onFocus, onOpen, query, result, rowRef, tabIndex }: SearchNoteRowProperties) {
  return (
    <li ref={rowRef} className="border-b panel-divider py-3">
      <article className="grid min-w-0 gap-1">
        <h3 className="min-w-0">
          <button type="button" tabIndex={tabIndex} onFocus={onFocus} onClick={onOpen} className={titleButtonClasses}>
            {result.title}
          </button>
        </h3>
        <HighlightedSnippet query={query} result={result} className="line-clamp-2 max-w-[72ch] text-pretty text-style-body text-study-text" />
        {meta ? <p className="text-style-meta text-study-muted">{meta}</p> : null}
      </article>
    </li>
  )
}

export interface SearchMapCardProperties extends RovingControl {
  onOpen: () => void
  result: SearchResult
}

// A realm, country, city, or landmark on the world map: the name it opens under, "City ·
// Turkey · name used 330 CE – 1922 CE", the other name it was found by ("Leningrad, another
// name for Saint Petersburg"), the present name of a city shown under an older one, the
// capital a realm was found through and its years, and Open on map, which opens the atlas in
// that time with it selected. The button names the kind and the country too, so three
// Londons are told apart.
export function SearchMapCard({ onFocus, onOpen, result, rowRef, tabIndex }: SearchMapCardProperties) {
  const meta = [result.kindLabel, result.place, result.timeLabel].filter(Boolean).join(' · ')
  const found = result.matchedName ? `${result.matchedName}, another name for ${result.title}` : null
  const now = result.presentName ? `Now ${result.presentName}` : null
  const capital = result.ruledFrom ? [`Capital at ${result.ruledFrom}`, result.capitalYears].filter(Boolean).join(' ') : null
  const name = [result.title, result.kindLabel, result.place].filter(Boolean).join(', ')
  return (
    <li ref={rowRef} className="min-w-0">
      <article className="grid h-full min-w-0 content-start gap-1 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/8">
        <h3 className="min-w-0 text-lg font-medium text-pretty break-words text-study-ink">{result.title}</h3>
        {meta ? <p className="text-style-meta text-pretty text-study-muted">{meta}</p> : null}
        {found ? <p className="text-pretty text-style-body text-study-text">{found}</p> : null}
        {now ? <p className="text-pretty text-style-body text-study-text">{now}</p> : null}
        {capital ? <p className="text-pretty text-style-body text-study-text">{capital}</p> : null}
        <div className="flex flex-wrap gap-2 pt-2">
          <Button size="compact" tabIndex={tabIndex} onFocus={onFocus} onClick={onOpen} aria-label={`Open ${name} on the map`}>
            <MapPinIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            Open on map
          </Button>
        </div>
      </article>
    </li>
  )
}

export interface SearchEntityCardProperties extends RovingControl {
  onOpen: () => void
  // Absent when the books never mention them (nothing to show on the map).
  onShowOnMap?: () => void
  result: SearchResult
}

// A person, group, or place: the name, "Place · 13 passages", where the books first name
// them, and Open (their page) and Show on map (the places of their passages, in order). The
// buttons name the book and where it first names them too, so two Edens are told apart.
export function SearchEntityCard({ onFocus, onOpen, onShowOnMap, result, rowRef, tabIndex }: SearchEntityCardProperties) {
  const firstLine = [result.firstPassage ? `First named in ${result.firstPassage}` : null, result.bookLabel].filter(Boolean).join(' · ')
  const name = [result.title, result.firstPassage ? `first named in ${result.firstPassage}` : null, result.bookLabel].filter(Boolean).join(', ')
  return (
    <li ref={rowRef} className="min-w-0">
      <article className="grid h-full min-w-0 content-start gap-1 rounded-lg bg-study-surface p-3 inset-ring inset-ring-study-ink/8">
        <h3 className="min-w-0 text-lg font-medium text-pretty break-words text-study-ink">{result.title}</h3>
        {result.detail ? <p className="text-style-meta text-study-muted">{result.detail}</p> : null}
        {firstLine ? <p className="text-pretty text-style-body text-study-text">{firstLine}</p> : null}
        <div className="flex flex-wrap gap-2 pt-2">
          <Button size="compact" tabIndex={tabIndex} onFocus={onFocus} onClick={onOpen} aria-label={`Open ${name}`}>
            Open
          </Button>
          {onShowOnMap ? (
            <Button tone="ghost" size="compact" onClick={onShowOnMap} aria-label={`Show ${name} on map`}>
              <MapPinIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
              Show on map
            </Button>
          ) : null}
        </div>
      </article>
    </li>
  )
}
