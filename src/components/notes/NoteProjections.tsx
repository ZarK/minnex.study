import { BookOpenIcon, ChevronDownIcon, DocumentTextIcon, ExclamationTriangleIcon } from '@heroicons/react/16/solid'
import { useEffect, useId, useMemo, useRef, useState } from 'react'

import type { Corpus, Passage } from '../../domain/corpus'
import type { Highlighter, NoteBacklink, NoteTarget, ReferenceTarget, ResolvedNoteLink } from '../../domain/notes'
import { targetKey } from '../../domain/notes'
import { fetchPassage } from '../../resources/corpus-api'
import { fetchEntitiesAt } from '../../resources/graph-api'
import { mergeClassNames } from '../merge-class-names'
import { Button } from '../primitives'
import { highlightSpanLabel } from './highlight-label'
import { readEntries, type ReadEntry } from './notes-home'
import { entityKindLabel, targetIcon } from './target-presentation'

// The derived views of ONE Note's links. None of them stores anything: they read the note's
// text, in its own order, and open what it links.

// Passages load a batch at a time, a few requests at once, and each one shows as soon as it
// arrives.
const READ_BATCH = 40
const PARALLEL_REQUESTS = 6
// People and places are looked up in at most this many passages.
const NAMES_PASSAGE_LIMIT = 60

// Runs `work` over `items` with at most `limit` running at once, until done or stopped.
async function eachInParallel<Item>(items: readonly Item[], limit: number, stopped: () => boolean, work: (item: Item) => Promise<void>) {
  let next = 0
  const lane = async () => {
    while (next < items.length && !stopped()) {
      const item = items[next]
      next += 1
      await work(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
}

function preferredEdition(corpora: readonly Corpus[], target: ReferenceTarget): { id: string; label: string } | null {
  const corpus = corpora.find((candidate) => candidate.id === target.corpusId)
  if (!corpus) return null
  const installed = corpus.editions.filter((edition) => edition.installed && edition.workId === target.workId)
  // The edition a link was captured from is only a preference: any installed edition may
  // show a canonical passage, and the first one does when the captured one is gone.
  const edition = installed.find((candidate) => candidate.id === target.capturedFrom?.editionId) ?? installed[0]
  return edition ? { id: edition.id, label: edition.label } : null
}

type LoadedPassage =
  | { state: 'loaded'; passage: Passage; editionLabel: string }
  | { state: 'failed'; message: string }

function countLine(passages: number, highlights: number): string {
  const parts = [
    passages > 0 ? `${passages.toLocaleString('en-US')} passage${passages === 1 ? '' : 's'}` : null,
    highlights > 0 ? `${highlights.toLocaleString('en-US')} highlight${highlights === 1 ? '' : 's'}` : null,
  ].filter(Boolean)
  return `${parts.join(' and ')}, in note order.`
}

// --- read ------------------------------------------------------------------------------------

export interface ReadViewProperties {
  links: readonly ResolvedNoteLink[]
  corpora: readonly Corpus[]
  // True until the installed books are known; nothing is fetched before that.
  corporaLoading: boolean
  highlighters: readonly Highlighter[]
  // Opens Reading at this entry, stepping through the note with ‹ ›.
  onRead: (entry: ReadEntry) => void
  // Opens Reading at the note's first passage, stepping through all of them.
  onReadAll: () => void
}

// The note as a reading sequence: its passages and highlight quotes stacked in the order the
// text has them, each with its edition and Read.
export function ReadView({ corpora, corporaLoading, highlighters, links, onRead, onReadAll }: ReadViewProperties) {
  const entries = useMemo(() => readEntries(links), [links])
  const [limit, setLimit] = useState(READ_BATCH)
  const [loaded, setLoaded] = useState<ReadonlyMap<string, LoadedPassage>>(() => new Map())
  // Passages already asked for, so a later run (the note's links reloaded, a larger batch)
  // never asks twice; an answer is kept whenever it arrives.
  const requested = useRef(new Set<string>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const passageEntries = useMemo(() => entries.filter((entry) => entry.link.target.kind === 'reference'), [entries])
  const highlightCount = entries.length - passageEntries.length
  const shown = entries.slice(0, limit)

  useEffect(() => {
    if (corporaLoading) return
    let stopped = false
    const wanted = shown.filter((entry) => entry.link.target.kind === 'reference' && entry.link.availability === 'available' && !requested.current.has(entry.key))
    const settle = (key: string, result: LoadedPassage) => {
      if (mounted.current) setLoaded((current) => new Map(current).set(key, result))
    }
    void eachInParallel(wanted, PARALLEL_REQUESTS, () => stopped, async (entry) => {
      if (requested.current.has(entry.key)) return
      requested.current.add(entry.key)
      const target = entry.link.target as ReferenceTarget
      const edition = preferredEdition(corpora, target)
      if (!edition) {
        settle(entry.key, { state: 'failed', message: 'No installed edition can show this passage right now.' })
        return
      }
      try {
        const passage = await fetchPassage(target.corpusId, [edition.id], target.start, target.end !== target.start ? { range: target.end } : undefined)
        settle(entry.key, { state: 'loaded', passage, editionLabel: edition.label })
      } catch (error) {
        settle(entry.key, { state: 'failed', message: error instanceof Error ? error.message : 'This passage could not be opened.' })
      }
    })
    // A newer run takes over the passages this one had not started yet.
    return () => { stopped = true }
    // `shown` is derived from entries and limit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corpora, corporaLoading, entries, limit])

  if (entries.length === 0) {
    return <ProjectionEmpty title="No passages in this note yet" body="Add a passage or a highlight to this note, and Read stacks them here in the order your text has them." />
  }
  const appearanceOf = (id: string) => highlighters.find((highlighter) => highlighter.id === id)
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-pretty text-style-body text-study-text">{countLine(passageEntries.length, highlightCount)}</p>
        <Button size="compact" tone="secondary" onClick={onReadAll}>
          <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
          Read these in order
        </Button>
      </div>
      {shown.map((entry) => {
        const link = entry.link
        if (link.target.kind === 'highlight') {
          return link.highlight ? (
            <HighlightQuote
              key={entry.key}
              corpora={corpora}
              highlighter={appearanceOf(link.highlight.highlighterId)}
              link={link}
              onRead={() => onRead(entry)}
            />
          ) : null
        }
        const result = loaded.get(entry.key)
        const unavailable = link.availability === 'unavailable'
        return (
          <article key={entry.key} className="grid gap-2">
            <header className="flex items-baseline justify-between gap-3">
              <h3 className="text-reading text-lg font-medium text-study-ink">{result?.state === 'loaded' ? result.passage.displayAddress || link.label : link.label}</h3>
              {result?.state === 'loaded' ? <span className="shrink-0 text-style-meta">{result.editionLabel}</span> : null}
            </header>
            {unavailable ? (
              <p role="status" className="text-style-body text-study-muted">{link.unavailableReason ?? 'This passage is not available right now. The link is kept.'}</p>
            ) : result === undefined ? (
              <div aria-hidden="true" className="grid gap-2">
                <div className="h-5 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
                <div className="h-5 w-2/3 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />
              </div>
            ) : result.state === 'loaded' ? (
              <div className="text-reading text-lg/8 text-study-text sm:text-base/7">
                {(result.passage.editions[0]?.units ?? []).map((unit) => (
                  <p key={unit.address} className="text-pretty">
                    <sup className="mr-1.5 font-sans text-study-faint">{unit.displayAddress}</sup>
                    {unit.text}
                  </p>
                ))}
              </div>
            ) : (
              <p role="status" className="text-style-body text-study-muted">{result.message}</p>
            )}
            {unavailable ? null : (
              <div>
                <Button size="compact" tone="ghost" aria-label={`Read ${link.label}`} onClick={() => onRead(entry)}>
                  <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
                  Read
                </Button>
              </div>
            )}
          </article>
        )
      })}
      {entries.length > shown.length ? (
        <div className="grid justify-items-start gap-2">
          <p className="text-style-meta">Showing {shown.length.toLocaleString('en-US')} of {entries.length.toLocaleString('en-US')}.</p>
          <Button size="compact" tone="secondary" onClick={() => setLimit((current) => current + READ_BATCH)}>
            Show the next {Math.min(READ_BATCH, entries.length - shown.length).toLocaleString('en-US')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function HighlightQuote({ corpora, highlighter, link, onRead }: { corpora: readonly Corpus[]; highlighter?: Highlighter; link: ResolvedNoteLink; onRead: () => void }) {
  const highlight = link.highlight
  if (!highlight) return null
  const edition = corpora.flatMap((corpus) => corpus.editions).find((candidate) => candidate.id === highlight.editionId)
  const statusCopy = highlight.status === 'edition-unavailable'
    ? 'The edition this was marked in is not installed. The words you marked are kept.'
    : highlight.status === 'needs-review'
      ? 'The text of this edition changed, and these words could not be found again with certainty.'
      : null
  // Named where it was marked ("John 3:18"), as the Highlights shelf names it, not by the
  // words the note stored when the highlight was added to it.
  const place = highlightSpanLabel(highlight)
  return (
    <div className="grid gap-1">
      <p className="text-reading text-lg/8 text-study-text sm:text-base/7">
        <mark data-appearance={highlighter?.appearanceId} className="highlighter-mark">{highlight.quote.exact.replace(/\n/g, ' ')}</mark>
      </p>
      <p className="text-style-meta">
        {[place, highlighter?.label ?? 'Highlight', edition?.label ?? highlight.editionId].join(' · ')}
      </p>
      {statusCopy ? (
        <p role="status" className="flex items-start gap-1.5 text-style-meta text-study-warning-text">
          <ExclamationTriangleIcon aria-hidden="true" className="size-3.5 h-lh shrink-0 fill-current" />
          {statusCopy}
        </p>
      ) : (
        <div>
          <Button size="compact" tone="ghost" aria-label={`Read the highlight on ${place}`} onClick={onRead}>
            <BookOpenIcon aria-hidden="true" className="size-4 fill-current" />
            Read
          </Button>
        </div>
      )}
    </div>
  )
}

// --- under the text ----------------------------------------------------------------------------

// "Linked from: …": the other notes whose text links this one. Shown only when there are some.
export function LinkedFrom({ backlinks, onOpenNote }: { backlinks: readonly NoteBacklink[]; onOpenNote: (noteId: string) => void }) {
  const notes = useMemo(() => {
    const seen = new Set<string>()
    return backlinks.filter((backlink) => {
      if (seen.has(backlink.noteId)) return false
      seen.add(backlink.noteId)
      return true
    })
  }, [backlinks])
  if (notes.length === 0) return null
  return (
    <section aria-label="Linked from" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t panel-divider pt-4">
      <h3 className="text-style-label">Linked from</h3>
      <ul role="list" className="contents">
        {notes.map((backlink) => (
          <li key={backlink.noteId} className="min-w-0">
            <button type="button" onClick={() => onOpenNote(backlink.noteId)} className="inline-flex max-w-full items-center gap-1.5 rounded-sm text-left text-style-body text-study-ink hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent">
              <DocumentTextIcon aria-hidden="true" className="size-4 shrink-0 fill-study-muted" />
              <span className="truncate">{backlink.title || 'Untitled note'}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

interface NamedInPassage { id: string; label: string; kind: string; from: string }

// "People and places in these passages": the names the books mention in the passages this
// note links. Folded until asked for, and loaded only then, since each passage is one request.
// The names are the books' own, not the reader's; nothing is added to the note unless they add it.
export function PeopleInPassages({ links, onOpen }: { links: readonly ResolvedNoteLink[]; onOpen: (target: NoteTarget) => void }) {
  const contentId = useId()
  const [open, setOpen] = useState(false)
  const [names, setNames] = useState<readonly NamedInPassage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const passages = useMemo(() => {
    const seen = new Set<string>()
    const unique: { target: ReferenceTarget; label: string }[] = []
    for (const link of links) {
      if (link.target.kind !== 'reference' || link.availability !== 'available') continue
      const key = targetKey(link.target)
      if (seen.has(key)) continue
      seen.add(key)
      unique.push({ target: link.target, label: link.label })
    }
    return unique
  }, [links])
  const passagesKey = passages.map((passage) => targetKey(passage.target)).join('\n')

  // A different set of passages makes the loaded names stale.
  useEffect(() => {
    setNames(null)
    setFailed(false)
  }, [passagesKey])

  useEffect(() => {
    if (!open || names !== null) return
    let stopped = false
    const found = new Map<string, NamedInPassage>()
    const perPassage: NamedInPassage[][] = passages.slice(0, NAMES_PASSAGE_LIMIT).map(() => [])
    let anyFailed = false
    void eachInParallel(passages.slice(0, NAMES_PASSAGE_LIMIT).map((passage, index) => ({ passage, index })), PARALLEL_REQUESTS, () => stopped, async ({ passage, index }) => {
      try {
        const response = await fetchEntitiesAt(passage.target.corpusId, passage.target.start)
        perPassage[index] = response.entities.map((entity) => ({ id: entity.id, label: entity.label, kind: entity.kind, from: passage.label }))
      } catch {
        anyFailed = true
      }
    }).then(() => {
      if (stopped) return
      // In the note's order: the first passage's names first, each name once.
      for (const named of perPassage.flat()) if (!found.has(named.id)) found.set(named.id, named)
      setNames([...found.values()])
      setFailed(anyFailed)
    })
    return () => { stopped = true }
  }, [names, open, passages])

  if (passages.length === 0) return null
  return (
    <section className="grid border-t panel-divider pt-2">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
          className="flex w-full items-center justify-between gap-2 rounded-lg py-2 text-start text-style-section text-study-ink hover:bg-study-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-study-accent"
        >
          People and places in these passages
          <ChevronDownIcon aria-hidden="true" className={mergeClassNames('size-4 shrink-0 fill-study-muted transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
      </h3>
      <div id={contentId} hidden={!open} className="grid gap-2 pb-2">
        {names === null ? (
          <div role="status" aria-label="Loading names" className="grid gap-2">
            {[0, 1, 2].map((row) => <div key={row} className="h-6 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
          </div>
        ) : names.length === 0 ? (
          <p role="status" className="text-pretty text-style-body text-study-muted">{failed ? 'The names in these passages could not be looked up right now.' : 'The books name no people or places in these passages.'}</p>
        ) : (
          <>
            <ul role="list">
              {names.map((named) => {
                const target: NoteTarget = { kind: 'entity', entityId: named.id }
                const Icon = targetIcon(target, named.kind)
                return (
                  <li key={named.id} className="flex items-baseline gap-3 border-b panel-divider py-2 last:border-b-0">
                    <Icon aria-hidden="true" className="size-4 shrink-0 translate-y-0.5 fill-study-muted" />
                    <button type="button" onClick={() => onOpen(target)} className="min-w-0 flex-1 truncate rounded-sm text-left text-style-body text-study-ink hover:text-study-accent-text focus-visible:outline-2 focus-visible:outline-study-accent">{named.label}</button>
                    <span className="max-w-[50%] shrink-0 truncate text-style-meta">{entityKindLabel(named.kind)} · in {named.from}</span>
                  </li>
                )
              })}
            </ul>
            {failed ? <p className="text-style-meta text-study-warning-text">Some passages could not be looked up. The names found are shown.</p> : null}
            {passages.length > NAMES_PASSAGE_LIMIT ? <p className="text-style-meta">Names from the first {NAMES_PASSAGE_LIMIT} of {passages.length.toLocaleString('en-US')} passages.</p> : null}
          </>
        )}
      </div>
    </section>
  )
}

// --- shared states -----------------------------------------------------------------------------

export function ProjectionEmpty({ body, title }: { body: string; title: string }) {
  return (
    <div className="grid max-w-prose gap-1 py-6">
      <h3 className="text-style-section text-study-ink">{title}</h3>
      <p className="text-pretty text-style-body text-study-muted">{body}</p>
    </div>
  )
}

export function ProjectionSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="Loading" className="grid gap-3">
      {Array.from({ length: Math.max(rows, 1) }, (_unused, row) => <div key={row} className="h-6 animate-pulse rounded bg-study-ink/8 motion-reduce:animate-none" />)}
    </div>
  )
}
