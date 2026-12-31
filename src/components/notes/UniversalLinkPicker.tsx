import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import type { LinkSuggestion } from '../../domain/notes'
import { targetKey } from '../../domain/notes'
import { fetchLinkSuggestions } from '../../resources/notebook-api'
import { mergeClassNames } from '../merge-class-names'
import { SUGGESTION_GROUP_LABELS, SUGGESTION_GROUP_ORDER, targetIcon } from './target-presentation'

export interface UniversalLinkPickerProperties {
  className?: string
  // Targets the host surface already knows about ("Current verse", "Current selection"),
  // offered before anything is typed. The picker never invents these.
  contextSuggestions?: readonly LinkSuggestion[]
  // Targets that must never be offered: a Note does not link itself.
  excludedKeys?: ReadonlySet<string>
  // Targets this Note already links, to mark a repeat as "Already linked" without refusing it.
  linkedKeys?: ReadonlySet<string>
  onChoose: (suggestion: LinkSuggestion) => void
  onClose: () => void
}

type PickerState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; indexing: boolean }
  | { phase: 'failed'; message: string }

const DEBOUNCE_MS = 140

// The one link searcher behind `[[` and the toolbar Link action: an accessible combobox over
// installed passages, highlights, notes, people, places, and more. It only ever returns a
// typed target the reader confirmed.
export function UniversalLinkPicker({ className, contextSuggestions = [], excludedKeys, linkedKeys, onChoose, onClose }: UniversalLinkPickerProperties) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<readonly LinkSuggestion[]>([])
  const [state, setState] = useState<PickerState>({ phase: 'idle' })
  const [activeIndex, setActiveIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()

  useEffect(() => { input.current?.focus() }, [])

  // One request per settled keystroke; a superseded request is aborted so a slow early
  // answer can never replace a later one.
  useEffect(() => {
    const controller = new AbortController()
    // Results for the previous text are dropped at once: Enter must never confirm a row
    // that belongs to a query the reader has already typed past.
    setSuggestions([])
    setState({ phase: 'loading' })
    const timer = window.setTimeout(() => {
      fetchLinkSuggestions(query.trim(), { signal: controller.signal })
        .then((response) => {
          setSuggestions(response.suggestions.filter((suggestion) => !excludedKeys?.has(targetKey(suggestion.target))))
          setState({ phase: 'ready', indexing: response.indexing })
          setActiveIndex(0)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setSuggestions([])
          setState({ phase: 'failed', message: error instanceof Error ? error.message : 'Links could not be searched.' })
        })
    }, query.trim().length === 0 ? 0 : DEBOUNCE_MS)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  // Rows in display order: host context first (only before typing), then the grouped results.
  const rows = useMemo(() => {
    const ordered: { suggestion: LinkSuggestion; heading?: string }[] = []
    if (query.trim().length === 0) {
      contextSuggestions
        .filter((suggestion) => !excludedKeys?.has(targetKey(suggestion.target)))
        .forEach((suggestion, position) => ordered.push({ suggestion, heading: position === 0 ? 'Here' : undefined }))
    }
    for (const group of SUGGESTION_GROUP_ORDER) {
      suggestions
        .filter((suggestion) => suggestion.group === group)
        .forEach((suggestion, position) => ordered.push({ suggestion, heading: position === 0 ? SUGGESTION_GROUP_LABELS[group] : undefined }))
    }
    return ordered
  }, [contextSuggestions, excludedKeys, query, suggestions])

  const active = Math.min(activeIndex, Math.max(rows.length - 1, 0))

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-row-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(rows.length === 0 ? 0 : (active + 1) % rows.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(rows.length === 0 ? 0 : (active - 1 + rows.length) % rows.length)
    } else if (event.key === 'Home' && rows.length > 0) {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End' && rows.length > 0) {
      event.preventDefault()
      setActiveIndex(rows.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[active]
      if (row) onChoose(row.suggestion)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
  }

  const optionId = (index: number) => `${listId}-option-${index}`
  const empty = state.phase === 'ready' && rows.length === 0

  return (
    <div
      role="dialog"
      aria-label="Link something"
      className={mergeClassNames('flex max-h-[min(30rem,70dvh)] w-[min(34rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl bg-study-elevated shadow-xl ring-1 ring-study-ink/10', className)}
    >
      <div className="flex items-center gap-2 border-b panel-divider px-3">
        <MagnifyingGlassIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length > 0 ? optionId(active) : undefined}
          aria-label="Search passages, highlights, notes, people, and places"
          placeholder="John 3:16, a name, a place, a note…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 bg-transparent py-3 text-style-body text-study-ink placeholder:text-study-faint focus:outline-none"
        />
        <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-study-muted hover:bg-study-ink/5 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent">
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </button>
      </div>

      <div ref={list} id={listId} role="listbox" aria-label="Link suggestions" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {rows.map(({ suggestion, heading }, index) => {
          const Icon = targetIcon(suggestion.target, suggestion.entityKind)
          const alreadyLinked = linkedKeys?.has(targetKey(suggestion.target)) ?? false
          return (
            <div key={`${targetKey(suggestion.target)}-${index}`}>
              {heading ? <div role="presentation" className="px-4 pt-3 pb-1 text-style-label">{heading}</div> : null}
              <div
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                data-row-index={index}
                onMouseMove={() => { if (index !== active) setActiveIndex(index) }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChoose(suggestion)}
                className={mergeClassNames(
                  'mx-1 flex cursor-pointer items-baseline gap-3 rounded-md border-l-2 border-transparent px-3 py-1.5',
                  index === active && 'border-study-accent bg-study-accent-soft',
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0 translate-y-0.5 fill-study-muted" />
                <span className="min-w-0 flex-1 truncate text-style-body text-study-ink">{suggestion.label}</span>
                <span className="max-w-[45%] shrink-0 truncate text-style-meta">
                  {alreadyLinked ? 'Already linked · ' : ''}{suggestion.detail}
                  {suggestion.editionCount && suggestion.editionCount > 1 ? ` · ${suggestion.editionCount} editions` : ''}
                </span>
              </div>
            </div>
          )
        })}

        {state.phase === 'loading' && rows.length === 0 ? (
          <div role="status" aria-label="Finding links" className="grid gap-2 px-4 py-3">
            {[0, 1, 2].map((row) => <div key={row} className="h-5 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
          </div>
        ) : null}
        {empty ? (
          <p role="status" className="px-4 py-5 text-pretty text-style-body text-study-muted">
            {query.trim().length === 0
              ? 'Type a passage, a name, a place, or the title of a note.'
              : `Nothing installed matches “${query.trim()}”. Try a passage like John 3:16, or a shorter name.`}
          </p>
        ) : null}
        {state.phase === 'ready' && state.indexing ? (
          <p role="status" className="px-4 py-2 text-style-meta">People and places are still being prepared, so some names may be missing for now.</p>
        ) : null}
        {state.phase === 'failed' ? (
          <p role="alert" className="px-4 py-5 text-pretty text-style-body text-study-danger-text">{state.message}</p>
        ) : null}
      </div>

      <div aria-hidden="true" className="hidden items-center gap-4 border-t panel-divider px-4 py-2 text-style-meta sm:flex">
        <KeyboardHint keys="↑ ↓" action="Move" />
        <KeyboardHint keys="Enter" action="Link" />
        <KeyboardHint keys="Esc" action="Close" />
      </div>
    </div>
  )
}

function KeyboardHint({ action, keys }: { action: string; keys: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <kbd className="rounded border panel-divider bg-study-surface px-1.5 py-0.5 font-sans text-[0.6875rem] text-study-text">{keys}</kbd>
      {action}
    </span>
  )
}
