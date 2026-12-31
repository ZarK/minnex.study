import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import type { LinkSuggestion } from '../../domain/notes'
import type { SearchResponse, SearchResult } from '../../domain/search'
import { fetchLinkSuggestions } from '../../resources/notebook-api'
import { searchOnce } from '../../resources/search-api'
import { mergeClassNames } from '../merge-class-names'
import { SearchField } from '../primitives'
import { focusOpenedHeading, focusOpenedView } from './arrival-focus'
import { GROUP_LIMIT, buildGlobalSearchGroups, flattenGlobalSearchGroups, type GlobalSearchOption, type RankedSuggestions } from './global-search-options'
import { useShell } from './shell-context'

export interface GlobalSearchFieldHandle {
  focus: () => void
}

export interface GlobalSearchFieldProperties {
  autoFocus?: boolean
  className?: string
  // Where the suggestions open: floating below the field (the rail and its popover), or in
  // the flow beneath it (the phone's full-screen search).
  layout?: 'floating' | 'inline'
  // Escape with nothing left to close: a hosting popover or screen closes.
  onDismiss?: () => void
  // A result was opened or the results page was asked for: a hosting popover closes.
  onDone?: () => void
}

const SUGGESTION_DELAY_MS = 160
// The link suggestions also carry the fallback people and notes (global-search-options.ts),
// so they are asked for in the same generous number as before.
const SUGGESTION_LIMIT = 40
// While the world map's names are still being read (just after a start, or after a map pack
// changed), the map is asked again this often for as long as the text stays the same.
const MAP_RETRY_MS = 1_500

interface FieldSuggestions {
  query: string
  items: readonly LinkSuggestion[]
  ranked: RankedSuggestions
}

// The engine's answer for one kind, or undefined when it has none to give yet: the request
// failed, or the first build is still running and nothing of that kind is ready.
function answeredResults(outcome: PromiseSettledResult<SearchResponse>): readonly SearchResult[] | undefined {
  if (outcome.status !== 'fulfilled') return undefined
  const response = outcome.value
  if (response.indexStatus === 'building' && response.results.length === 0) return undefined
  return response.results
}

// The one global search field ("Search…"). A WAI-ARIA combobox
// (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/): the input keeps focus, ArrowDown and
// ArrowUp move the highlighted option through aria-activedescendant, Enter opens it (or the
// results page when none is highlighted), Escape closes the suggestions, then clears the
// text, then hands back to the host. Pointer choices commit on pointerdown so the input never
// blurs on the way.
//
// Suggestions are grouped: a typed reference ("Go to Genesis 2:14"), up to three people and
// places, up to three realms, cities and landmarks on the world map, and up to three notes,
// each in the search engine's order (the garden of Eden before two people called Eden), and
// always "See all results". Every choice opens through the frame (openObject or search), so
// the place it lands in records where the reader came from.
export const GlobalSearchField = forwardRef<GlobalSearchFieldHandle, GlobalSearchFieldProperties>(function GlobalSearchField(
  { autoFocus = false, className, layout = 'floating', onDismiss, onDone },
  reference,
) {
  const shell = useShell()
  const [text, setText] = useState(shell.searchQuery)
  const [suggestions, setSuggestions] = useState<FieldSuggestions>({ query: '', items: [], ranked: {} })
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const wrapper = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  // The field's input, reached through the wrapper: SearchField owns the element itself.
  const input = () => wrapper.current?.querySelector('input') ?? null

  useImperativeHandle(reference, () => ({
    focus: () => {
      input()?.focus()
      input()?.select()
    },
  }), [])

  // The results page's query is what the field holds there; anywhere else it starts empty.
  useEffect(() => {
    setText(shell.searchQuery)
  }, [shell.searchQuery])

  // A popover or search screen that opens to be typed in focuses the field as it opens, and
  // never takes focus back afterwards.
  useEffect(() => {
    if (autoFocus) input()?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus])

  // Latest-wins suggestion fetch, debounced while typing and cancelled when the text moves
  // on: the link suggestions (for "Go to <reference>") and the search engine's people and
  // places, map, and notes, asked for together. Each part that fails only leaves its group
  // out; "See all results" always works.
  const typed = text.trim()
  useEffect(() => {
    if (!focused || typed.length === 0) return
    const controller = new AbortController()
    const signal = controller.signal
    let mapRetry: number | undefined
    // The map group fills in by itself once the map's names are in.
    const askMapAgain = () => {
      mapRetry = window.setTimeout(() => {
        void searchOnce({ text: typed, kind: 'map', limit: GROUP_LIMIT }, { signal })
          .then((response) => {
            if (signal.aborted) return
            setSuggestions((current) => (current.query === typed ? { ...current, ranked: { ...current.ranked, map: response.results } } : current))
            if (response.mapStatus === 'building') askMapAgain()
          })
          .catch(() => undefined)
      }, MAP_RETRY_MS)
    }
    const timer = window.setTimeout(() => {
      void Promise.allSettled([
        fetchLinkSuggestions(typed, { limit: SUGGESTION_LIMIT, signal }),
        searchOnce({ text: typed, kind: 'entities', limit: GROUP_LIMIT }, { signal }),
        searchOnce({ text: typed, kind: 'map', limit: GROUP_LIMIT }, { signal }),
        searchOnce({ text: typed, kind: 'notes', limit: GROUP_LIMIT }, { signal }),
      ]).then(([links, entities, map, notes]) => {
        if (signal.aborted) return
        setSuggestions({
          query: typed,
          items: links.status === 'fulfilled' ? links.value.suggestions : [],
          ranked: { entities: answeredResults(entities), map: map.status === 'fulfilled' ? map.value.results : undefined, notes: answeredResults(notes) },
        })
        if (map.status === 'fulfilled' && map.value.mapStatus === 'building') askMapAgain()
      })
    }, SUGGESTION_DELAY_MS)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      window.clearTimeout(mapRetry)
    }
  }, [focused, typed])

  // Until the suggestions for the current text arrive, only "See all results" is offered,
  // so a stale list can never open the wrong thing.
  const groups = useMemo(
    () => (suggestions.query === typed
      ? buildGlobalSearchGroups(typed, suggestions.items, suggestions.ranked)
      : buildGlobalSearchGroups(typed, [])),
    [suggestions, typed],
  )
  const options = useMemo(() => flattenGlobalSearchGroups(groups), [groups])
  const open = focused && !dismissed && typed.length > 0
  // The suggestions for this text are still on their way (the first search after a start can
  // take a few seconds): a quiet line says so instead of an empty list.
  const pending = suggestions.query !== typed
  const highlightIndex = activeIndex < options.length ? activeIndex : -1

  useEffect(() => {
    setActiveIndex(-1)
  }, [groups])

  const optionId = (option: GlobalSearchOption) => `${listboxId}-${option.id}`

  const choose = (option: GlobalSearchOption) => {
    // The keyboard follows to what opens: the card or page under the chosen name, the results
    // page under the query, Reading at its new place (watched from before it moves, so a
    // passage in the chapter already open counts as arriving too).
    if (option.kind === 'search') focusOpenedHeading(option.query)
    else if (option.ref.kind === 'passage') focusOpenedView()
    else focusOpenedHeading(option.heading ?? option.label)
    if (option.kind === 'search') {
      shell.search(option.query)
    } else {
      shell.openObject(option.ref)
      setText('')
    }
    setDismissed(true)
    setActiveIndex(-1)
    input()?.blur()
    onDone?.()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (typed.length === 0) return
      if (!open) {
        setDismissed(false)
        setActiveIndex(0)
        return
      }
      setActiveIndex((current) => Math.min(current + 1, options.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => Math.max(current - 1, -1))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (open && highlightIndex >= 0) {
        choose(options[highlightIndex])
        return
      }
      if (typed.length > 0) {
        shell.search(typed)
        setDismissed(true)
        input()?.blur()
        onDone?.()
        focusOpenedHeading(typed)
      }
      return
    }
    if (event.key === 'Escape') {
      // Handled here, one layer at a time, so a hosting popover does not also close.
      event.preventDefault()
      event.stopPropagation()
      if (open) {
        setDismissed(true)
        setActiveIndex(-1)
      } else if (text.length > 0) {
        setText('')
      } else {
        onDismiss?.()
      }
    }
  }

  const listbox = open ? (
    <div
      id={listboxId}
      role="listbox"
      aria-label="Search suggestions"
      aria-busy={pending || undefined}
      className={mergeClassNames(
        'grid gap-1 overflow-auto overscroll-contain p-1',
        layout === 'floating'
          ? 'absolute top-full left-0 z-40 mt-1 max-h-[min(28rem,70vh)] w-[max(100%,22rem)] max-w-[calc(100vw-2rem)] rounded-xl bg-study-surface shadow-xl inset-ring inset-ring-study-ink/12'
          : 'mt-3 max-h-[calc(100dvh-6rem)]',
      )}
    >
      {pending ? (
        <div role="presentation" className="flex min-h-11 items-center gap-2 px-2 py-1.5 text-style-meta">
          <span aria-hidden="true" className="size-1.5 shrink-0 animate-pulse rounded-full bg-study-muted motion-reduce:animate-none" />
          Looking for matches…
        </div>
      ) : null}
      {groups.map((group) => (
        <div key={group.id} role="group" aria-label={group.heading ?? undefined} className={group.heading ? 'grid' : 'grid border-t panel-divider pt-1'}>
          {group.heading ? (
            <div role="presentation" className="px-2 pt-1.5 pb-1 text-style-label">
              {group.heading}
            </div>
          ) : null}
          {group.options.map((option) => {
            const index = options.indexOf(option)
            const highlighted = index === highlightIndex
            return (
              <div
                key={option.id}
                id={optionId(option)}
                role="option"
                aria-selected={highlighted}
                onPointerDown={(event) => {
                  event.preventDefault()
                  choose(option)
                }}
                onMouseEnter={() => setActiveIndex(index)}
                className={mergeClassNames(
                  'grid min-h-11 cursor-pointer content-center gap-0.5 rounded-md px-2 py-1.5 text-left text-style-body text-study-ink',
                  highlighted ? 'bg-study-accent-soft text-study-accent-text' : 'hover:bg-study-overlay',
                )}
              >
                {/* Two lines at most: "Persian Empire, another name for Achaemenid Empire" is read whole. */}
                <span className="line-clamp-2 min-w-0 text-pretty break-words">{option.label}</span>
                {option.kind === 'open' && option.detail ? <span className="min-w-0 text-pretty break-words text-style-meta">{option.detail}</span> : null}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  ) : null

  return (
    <div ref={wrapper} className={mergeClassNames('relative min-w-0', className)}>
      <SearchField
        label="Search books, notes, people, places and realms"
        name="global-search"
        placeholder="Search…"
        value={text}
        onChange={(next) => {
          setText(next)
          setDismissed(false)
          setActiveIndex(-1)
        }}
        inputProps={{
          role: 'combobox',
          'aria-autocomplete': 'list',
          'aria-expanded': open,
          'aria-controls': listboxId,
          'aria-activedescendant': open && highlightIndex >= 0 ? optionId(options[highlightIndex]) : undefined,
          'aria-keyshortcuts': 'Control+K Meta+K /',
          autoComplete: 'off',
          enterKeyHint: 'search',
          spellCheck: false,
          onKeyDown: handleKeyDown,
          onFocus: () => {
            setFocused(true)
            setDismissed(false)
          },
          onBlur: () => {
            setFocused(false)
            setActiveIndex(-1)
          },
        }}
      />
      {listbox}
    </div>
  )
})
