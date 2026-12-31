import { BookOpenIcon, DocumentTextIcon, TrashIcon } from '@heroicons/react/16/solid'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'

import { workLabel } from '../../domain/corpus'
import type { Corpus } from '../../domain/corpus'
import { HIGHLIGHTER_APPEARANCES, type CorpusHighlight, type Highlighter, type HighlighterAppearance, type NoteBacklink, type NoteTarget } from '../../domain/notes'
import {
  announceNotebookChange,
  createHighlighter,
  deleteHighlight,
  deleteHighlighter,
  fetchBacklinks,
  fetchHighlights,
  onNotebookChange,
  recolorHighlight,
  updateHighlighter,
} from '../../resources/notebook-api'
import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import { AddToNoteButton } from './AddToNoteButton'
import { highlightItem } from './capture'
import { highlightSpanLabel } from './highlight-label'
import { ProjectionSkeleton } from './NoteProjections'

export interface HighlightLibraryProperties {
  corpora: readonly Corpus[]
  highlighters: readonly Highlighter[]
  onOpenNote: (noteId: string) => void
  onOpenTarget: (target: NoteTarget) => void
  onProblem: (message: string) => void
}

type LinkFilter = 'all' | 'linked' | 'unlinked'

const APPEARANCE_LABELS: Record<HighlighterAppearance, string> = { amber: 'Amber', moss: 'Moss', sky: 'Sky', clay: 'Clay', rose: 'Rose', plum: 'Plum' }

const STATUS_COPY: Record<CorpusHighlight['status'], string | null> = {
  resolved: null,
  'edition-unavailable': 'This edition is not installed. Reinstall it to view this highlight in place.',
  'needs-review': 'The edition text changed, so this highlight could not be matched automatically.',
}

// Every exact Highlight the reader has made, with the named Highlighters that made them. A
// highlight goes into a note the one way anything does: Add to note writes its words as a
// quote line with its chip.
export function HighlightLibrary({ corpora, highlighters, onOpenNote, onOpenTarget, onProblem }: HighlightLibraryProperties) {
  const [highlights, setHighlights] = useState<readonly CorpusHighlight[] | null>(null)
  const [highlighterFilter, setHighlighterFilter] = useState<string>('all')
  const [corpusFilter, setCorpusFilter] = useState<string>('all')
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [backlinks, setBacklinks] = useState<readonly NoteBacklink[] | null>(null)
  const [managing, setManaging] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setHighlights((await fetchHighlights({ labels: true })).highlights)
    } catch (error) {
      setHighlights((current) => current ?? [])
      onProblem(error instanceof Error ? error.message : 'Your highlights could not be loaded.')
    }
  }, [onProblem])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => onNotebookChange((change) => { if (change !== 'collections') void refresh() }), [refresh])

  const selected = highlights?.find((highlight) => highlight.id === selectedId) ?? null

  useEffect(() => {
    if (!selected) { setBacklinks(null); return }
    const controller = new AbortController()
    setBacklinks(null)
    fetchBacklinks({ kind: 'highlight', highlightId: selected.id }, { signal: controller.signal })
      .then((response) => setBacklinks(response.backlinks))
      .catch(() => { if (!controller.signal.aborted) setBacklinks([]) })
    return () => controller.abort()
  }, [selected])

  const highlighterOf = (id: string) => highlighters.find((highlighter) => highlighter.id === id)
  const editionLabel = (highlight: CorpusHighlight) => corpora.flatMap((corpus) => corpus.editions).find((edition) => edition.id === highlight.editionId)?.label ?? highlight.editionId
  const corpusLabel = (workId: string) => workLabel(corpora, workId)
  // "Chapter 49, paragraph 3", "John 3:16–18", as Reading names them.
  const spanLabel = highlightSpanLabel

  const visible = useMemo(() => (highlights ?? []).filter((highlight) =>
    (highlighterFilter === 'all' || highlight.highlighterId === highlighterFilter)
    && (corpusFilter === 'all' || highlight.workId === corpusFilter)
    && (linkFilter === 'all' || (linkFilter === 'linked') === (highlight.linkedNoteCount > 0)),
  ), [corpusFilter, highlighterFilter, highlights, linkFilter])

  const workIds = useMemo(() => [...new Set((highlights ?? []).map((highlight) => highlight.workId))], [highlights])
  const selectClass = 'rounded-md bg-study-surface px-2 py-1.5 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent'

  return (
    <div className="flex min-h-0 w-full flex-col lg:flex-row">
      <section aria-label="Highlights" className={mergeClassNames('min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:flex lg:border-r lg:panel-divider', selected ? 'hidden' : 'flex')}>
        <div className="grid gap-3 px-4 pt-4 pb-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-style-section text-study-ink">Highlights</h2>
            <Button size="compact" tone={managing ? 'secondary' : 'ghost'} aria-expanded={managing} onClick={() => setManaging((open) => !open)}>Manage highlighters</Button>
          </div>
          {managing ? <HighlighterManager highlighters={highlighters} highlights={highlights ?? []} onProblem={onProblem} /> : null}
          <div className="flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="highlight-filter-highlighter">Highlighter</label>
            <select id="highlight-filter-highlighter" className={selectClass} value={highlighterFilter} onChange={(event) => setHighlighterFilter(event.target.value)}>
              <option value="all">Every highlighter</option>
              {highlighters.map((highlighter) => <option key={highlighter.id} value={highlighter.id}>{highlighter.label}{highlighter.archived ? ' (archived)' : ''}</option>)}
            </select>
            <label className="sr-only" htmlFor="highlight-filter-corpus">Book</label>
            <select id="highlight-filter-corpus" className={selectClass} value={corpusFilter} onChange={(event) => setCorpusFilter(event.target.value)}>
              <option value="all">Every book</option>
              {workIds.map((workId) => <option key={workId} value={workId}>{corpusLabel(workId)}</option>)}
            </select>
            <label className="sr-only" htmlFor="highlight-filter-linked">Linked to a note</label>
            <select id="highlight-filter-linked" className={selectClass} value={linkFilter} onChange={(event) => setLinkFilter(event.target.value as LinkFilter)}>
              <option value="all">Linked or not</option>
              <option value="linked">Linked to a note</option>
              <option value="unlinked">Not linked yet</option>
            </select>
          </div>
        </div>
        {highlights === null ? <div className="px-4 sm:px-6"><ProjectionSkeleton rows={4} /></div> : visible.length === 0 ? (
          <p className="max-w-prose px-4 py-4 text-pretty text-style-body text-study-muted sm:px-6">
            {highlights.length === 0
              ? 'No highlights yet. Select text while reading to highlight it.'
              : 'No highlights match these filters.'}
          </p>
        ) : (
          <ul role="list">
            {visible.map((highlight) => {
              const highlighter = highlighterOf(highlight.highlighterId)
              return (
                <li key={highlight.id}>
                  <button
                    type="button"
                    aria-current={selectedId === highlight.id ? 'true' : undefined}
                    onClick={() => setSelectedId(highlight.id)}
                    className={mergeClassNames(
                      'grid w-full gap-1 border-b border-l-2 panel-divider px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent sm:px-6',
                      selectedId === highlight.id ? 'border-l-study-accent bg-study-elevated' : 'border-l-transparent hover:bg-study-ink/3',
                    )}
                  >
                    <span className="line-clamp-2 text-reading text-base/7 text-study-text">
                      <mark data-appearance={highlighter?.appearanceId} data-status={highlight.status} className="highlighter-mark">{highlight.quote.exact.replace(/\s+/g, ' ').trim()}</mark>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 text-style-meta">
                      <span>{highlighter?.label ?? 'Removed highlighter'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{spanLabel(highlight)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{editionLabel(highlight)}</span>
                      {highlight.linkedNoteCount > 0 ? (
                        <span className="inline-flex items-center gap-1"><DocumentTextIcon aria-hidden="true" className="size-3 fill-current" />{highlight.linkedNoteCount} note{highlight.linkedNoteCount === 1 ? '' : 's'}</span>
                      ) : null}
                      {highlight.status !== 'resolved' ? <span className="text-study-warning-text">{highlight.status === 'needs-review' ? 'Needs a look' : 'Edition not installed'}</span> : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {selected ? (
        <aside aria-label="Highlight details" className="min-h-0 w-full shrink-0 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:w-[26rem]">
          <Button size="compact" tone="ghost" className="mb-3 lg:hidden" onClick={() => setSelectedId(null)}>Back to highlights</Button>
          <p className="text-reading text-lg/8 text-study-text">
            <mark data-appearance={highlighterOf(selected.highlighterId)?.appearanceId} data-status={selected.status} className="highlighter-mark">{selected.quote.exact.replace(/\s+/g, ' ').trim()}</mark>
          </p>
          <dl className="mt-4 grid gap-3 text-style-body">
            <div>
              <dt className="text-style-meta">Marked in</dt>
              <dd className="text-study-ink">{editionLabel(selected)} · {spanLabel(selected)}</dd>
            </div>
            <div>
              <dt className="text-style-meta"><label htmlFor="highlight-highlighter">Highlighter</label></dt>
              <dd>
                <select
                  id="highlight-highlighter"
                  className={selectClass}
                  value={selected.highlighterId}
                  onChange={(event) => recolorHighlight(selected.id, event.target.value).then(() => announceNotebookChange('highlights')).catch((error: unknown) => onProblem(error instanceof Error ? error.message : 'The highlighter could not be changed.'))}
                >
                  {highlighters.filter((highlighter) => !highlighter.archived || highlighter.id === selected.highlighterId).map((highlighter) => <option key={highlighter.id} value={highlighter.id}>{highlighter.label}</option>)}
                </select>
              </dd>
            </div>
          </dl>
          {STATUS_COPY[selected.status] ? <p role="status" className="mt-3 text-pretty text-style-meta text-study-warning-text">{STATUS_COPY[selected.status]}</p> : null}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button tone="primary" aria-label="Read the highlighted words" disabled={selected.status !== 'resolved'} onClick={() => onOpenTarget({ kind: 'highlight', highlightId: selected.id })}>
              <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
              Read
            </Button>
            <AddToNoteButton items={[highlightItem({ highlightId: selected.id, label: spanLabel(selected), quote: selected.quote.exact })]} />
          </div>

          <section aria-label="Notes that link this highlight" className="mt-6 border-t panel-divider pt-4">
            <h3 className="text-style-label">Linked notes</h3>
            {backlinks === null ? <div className="mt-2"><ProjectionSkeleton rows={2} /></div> : backlinks.length === 0 ? (
              <p className="mt-2 text-style-body text-study-muted">No note links this highlight yet.</p>
            ) : (
              <ul role="list" className="mt-2 grid gap-1">
                {backlinks.map((backlink) => (
                  <li key={`${backlink.noteId}-${backlink.form}`}>
                    <button type="button" onClick={() => onOpenNote(backlink.noteId)} className="inline-flex max-w-full items-center gap-2 rounded-sm text-left text-style-body text-study-ink hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent">
                      <DocumentTextIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
                      <span className="truncate">{backlink.title || 'Untitled note'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="mt-6 border-t panel-divider pt-4">
            <Button
              size="compact"
              tone="ghost"
              onClick={() => deleteHighlight(selected.id).then(() => { setSelectedId(null); announceNotebookChange('highlights') }).catch((error: unknown) => onProblem(error instanceof Error ? error.message : 'The highlight could not be removed.'))}
            >
              <TrashIcon aria-hidden="true" className="size-4 fill-current" />
              Remove highlight
            </Button>
            <p className="mt-1 text-pretty text-style-meta">Removing a highlight keeps any linked notes intact.</p>
          </div>
        </aside>
      ) : (
        <div className="hidden w-[26rem] shrink-0 place-items-center p-8 lg:grid">
          <p className="max-w-xs text-center text-pretty text-style-body text-study-muted">Select a highlight to view details and linked notes.</p>
        </div>
      )}
    </div>
  )
}

// Named Highlighters are the reader's own: a label and an appearance, independent of each
// other, so two may share a color and still mean different things.
function HighlighterManager({ highlighters, highlights, onProblem }: { highlighters: readonly Highlighter[]; highlights: readonly CorpusHighlight[]; onProblem: (message: string) => void }) {
  const [label, setLabel] = useState('')
  const [appearanceId, setAppearanceId] = useState<HighlighterAppearance>('rose')
  const [removing, setRemoving] = useState<string | null>(null)
  const [reassignTo, setReassignTo] = useState<string>('')
  const fail = (fallback: string) => (error: unknown) => onProblem(error instanceof Error ? error.message : fallback)
  const changed = () => announceNotebookChange('highlighters')
  const usage = (id: string) => highlights.filter((highlight) => highlight.highlighterId === id).length
  const fieldClass = 'rounded-md bg-study-base px-2 py-1 text-style-body text-study-ink inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent'

  return (
    <div className="grid gap-2 rounded-xl bg-study-surface p-3 inset-ring inset-ring-study-ink/10">
      <ul role="list" className="grid gap-1.5">
        {highlighters.map((highlighter, position) => (
          <li key={highlighter.id} className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span aria-hidden="true" data-appearance={highlighter.appearanceId} className="highlighter-swatch size-[1.125rem] shrink-0" />
              <input
                aria-label={`Name of the ${highlighter.label} highlighter`}
                defaultValue={highlighter.label}
                maxLength={80}
                onBlur={(event) => {
                  const next = event.target.value.trim()
                  if (next.length === 0) { event.target.value = highlighter.label; return }
                  if (next !== highlighter.label) updateHighlighter(highlighter.id, { label: next }).then(changed).catch(fail('The highlighter could not be renamed.'))
                }}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
                className={mergeClassNames(fieldClass, 'min-w-0 flex-1', highlighter.archived && 'text-study-muted')}
              />
              <select aria-label={`Color of the ${highlighter.label} highlighter`} value={highlighter.appearanceId} onChange={(event) => updateHighlighter(highlighter.id, { appearanceId: event.target.value as HighlighterAppearance }).then(changed).catch(fail('The color could not be changed.'))} className={fieldClass}>
                {HIGHLIGHTER_APPEARANCES.map((appearance) => <option key={appearance} value={appearance}>{APPEARANCE_LABELS[appearance]}</option>)}
              </select>
              <Button
                size="compact"
                tone="ghost"
                disabled={position === 0}
                aria-label={`Move ${highlighter.label} up`}
                onClick={() => {
                  const above = highlighters[position - 1]
                  if (!above) return
                  Promise.all([updateHighlighter(highlighter.id, { sortKey: above.sortKey }), updateHighlighter(above.id, { sortKey: highlighter.sortKey })]).then(changed).catch(fail('The order could not be changed.'))
                }}
              >
                Up
              </Button>
              <Button size="compact" tone="ghost" onClick={() => updateHighlighter(highlighter.id, { archived: !highlighter.archived }).then(changed).catch(fail('The highlighter could not be changed.'))}>
                {highlighter.archived ? 'Restore' : 'Archive'}
              </Button>
              <Button size="compact" tone="ghost" aria-label={`Delete the ${highlighter.label} highlighter`} onClick={() => { setRemoving(highlighter.id); setReassignTo('') }}>Delete</Button>
            </div>
            {removing === highlighter.id ? (
              <div role="alertdialog" aria-label={`Delete the ${highlighter.label} highlighter`} className="grid gap-2 rounded-lg bg-study-base p-2.5 inset-ring inset-ring-study-ink/10">
                {usage(highlighter.id) === 0 ? (
                  <p className="text-style-meta text-study-text">No highlight uses “{highlighter.label}”.</p>
                ) : (
                  <>
                    <p className="text-pretty text-style-meta text-study-text">{usage(highlighter.id)} highlight{usage(highlighter.id) === 1 ? ' uses' : 's use'} “{highlighter.label}”. Move them to another highlighter, or remove those highlights. Notes are never deleted.</p>
                    <select aria-label="Move its highlights to" value={reassignTo} onChange={(event) => setReassignTo(event.target.value)} className={fieldClass}>
                      <option value="">Remove those highlights</option>
                      {highlighters.filter((candidate) => candidate.id !== highlighter.id).map((candidate) => <option key={candidate.id} value={candidate.id}>Move them to {candidate.label}</option>)}
                    </select>
                  </>
                )}
                <div className="flex justify-end gap-2">
                  <Button size="compact" tone="ghost" onClick={() => setRemoving(null)}>Keep it</Button>
                  <Button
                    size="compact"
                    tone="secondary"
                    onClick={() => deleteHighlighter(highlighter.id, usage(highlighter.id) === 0 ? undefined : reassignTo ? { reassignTo } : { removeHighlights: true })
                      .then(() => { setRemoving(null); changed(); announceNotebookChange('highlights') })
                      .catch(fail('The highlighter could not be deleted.'))}
                  >
                    Delete highlighter
                  </Button>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-center gap-2 border-t panel-divider pt-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          if (label.trim().length === 0) return
          createHighlighter({ label: label.trim(), appearanceId }).then(() => { setLabel(''); changed() }).catch(fail('The highlighter could not be created.'))
        }}
      >
        <span aria-hidden="true" data-appearance={appearanceId} className="highlighter-swatch size-[1.125rem] shrink-0" />
        <input aria-label="New highlighter name" placeholder="New highlighter, e.g. Prayers" value={label} maxLength={80} onChange={(event) => setLabel(event.target.value)} className={mergeClassNames(fieldClass, 'min-w-0 flex-1 placeholder:text-study-faint')} />
        <select aria-label="New highlighter color" value={appearanceId} onChange={(event) => setAppearanceId(event.target.value as HighlighterAppearance)} className={fieldClass}>
          {HIGHLIGHTER_APPEARANCES.map((appearance) => <option key={appearance} value={appearance}>{APPEARANCE_LABELS[appearance]}</option>)}
        </select>
        <Button size="compact" tone="secondary" type="submit" disabled={label.trim().length === 0}>Add</Button>
      </form>
    </div>
  )
}
