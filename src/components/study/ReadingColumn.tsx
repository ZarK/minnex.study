import { DocumentTextIcon, PencilIcon } from '@heroicons/react/16/solid'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'

import type { EntityReference, ReadingUnit } from '../../domain/corpus'
import type { CorpusHighlight } from '../../domain/notes'
import { editionTextLanguage } from '../../domain/text-direction'
import { mergeClassNames } from '../merge-class-names'
import { useReadingAnnotations } from '../notes/ReadingAnnotations'
import { splitGreekLeadingDiacritics } from '../reading/greek-typography'
import { attachNamePunctuation, noteBadgeLabel } from '../reading/reading-selection'
import { splitEditionProvenance } from './edition-chip-label'

interface TextSegment {
  text: string
  entity?: EntityReference
  // Every exact Highlight covering this run of characters, in creation order.
  highlights: readonly CorpusHighlight[]
}

// Highlight offsets are Unicode code points into unit.text; string slicing is UTF-16.
function codePointToIndex(text: string, codePointOffset: number): number {
  let index = 0
  for (let seen = 0; seen < codePointOffset && index < text.length; seen += 1) {
    index += text.codePointAt(index)! > 0xffff ? 2 : 1
  }
  return index
}

// unit.text cut at every entity and Highlight boundary, in order. Entity spans are applied
// sorted by start offset; a span overlapping an already-consumed region is skipped
// defensively (the server contract promises non-overlap) rather than producing broken
// slices. Highlights may overlap each other and entities freely: a run simply carries every
// Highlight that covers it, and an entity cut by a Highlight edge renders as adjacent marks
// of the same name.
function segmentUnitText(unit: ReadingUnit, entities: readonly EntityReference[], highlights: readonly CorpusHighlight[]): readonly TextSegment[] {
  const text = unit.text
  const spans: EntityReference[] = []
  let consumed = 0
  for (const entity of [...entities].sort((a, b) => a.start - b.start)) {
    if (entity.start < consumed || entity.end > text.length || entity.end <= entity.start) continue
    spans.push(entity)
    consumed = entity.end
  }
  const ranges = highlights.map((highlight) => ({
    highlight,
    start: highlight.start.address === unit.address ? codePointToIndex(text, highlight.start.codePointOffset) : 0,
    end: highlight.end.address === unit.address ? codePointToIndex(text, highlight.end.codePointOffset) : text.length,
  })).filter((range) => range.end > range.start)

  const cuts = new Set<number>([0, text.length])
  for (const span of spans) { cuts.add(span.start); cuts.add(span.end) }
  for (const range of ranges) { cuts.add(range.start); cuts.add(range.end) }
  const ordered = [...cuts].sort((a, b) => a - b)

  const segments: TextSegment[] = []
  for (let position = 0; position < ordered.length - 1; position += 1) {
    const start = ordered[position]
    const end = ordered[position + 1]
    if (end <= start) continue
    segments.push({
      text: text.slice(start, end),
      entity: spans.find((span) => span.start <= start && span.end >= end),
      highlights: ranges.filter((range) => range.start <= start && range.end >= end).map((range) => range.highlight),
    })
  }
  return segments
}

// A single edition's reading units, keyed by their canonical address (never by array
// index — spec 8.2: addresses are the only stable identity across re-fetches and across
// editions whose unit boundaries differ, e.g. Odyssey line vs card granularity).
export interface ReadingUnitState {
  // The verse lines up with the selection in another column: a lighter tint.
  aligned: boolean
  selected: boolean
}

export interface ReadingColumnProperties {
  className?: string
  editionId: string
  // Said in place of the text when this edition has none here ("Genesis 2 isn’t in this
  // edition."), so a column is never silently blank.
  emptyNote?: string
  // Marks the names that have a record (a person, group, or place) as quiet dotted links.
  // Off, or for a name without a record, the text is plain.
  entityMarks?: boolean
  // Rendered after the unit list, inside the column's own scroll region — the reading
  // workspace uses it for the continue-reading affordance on the base column.
  footer?: ReactNode
  heading: string
  // The edition's language (ISO 639-3): the text takes its language tag and writing direction,
  // so Arabic or Hebrew reads right to left while the app around it stays as it is.
  language?: string
  // Classes for the column's edition name: phones hide it visually where the edition switch
  // above already names the column.
  headingClassName?: string
  // Enter on a verse: the reader wants its actions (the verse bar).
  onActivate: (editionId: string, address: string) => void
  onActivateEntity?: (editionId: string, address: string, entity: EntityReference, mark: HTMLElement) => void
  // Escape on a verse clears the selection.
  onClearSelection?: () => void
  onSelect: (editionId: string, address: string, extend: boolean, via: 'pointer' | 'keyboard') => void
  units: readonly ReadingUnit[]
  unitState: (address: string) => ReadingUnitState
  // The verse bar, shown right under the last selected verse of this column.
  verseBar?: { afterAddress: string; content: ReactNode } | null
}

// Wraps Greek uppercase letters whose Literata Variable glyphs carry a negative left sidebearing
// in zero-text-change margin spans so breathing/accent marks never crush the preceding space.
function greekSafeText(text: string): ReactNode {
  const runs = splitGreekLeadingDiacritics(text)
  if (runs.length <= 1 && !runs[0]?.overhang) return text
  return runs.map((run, index) => (
    run.overhang
      ? <span key={index} className={run.overhang === 'wide' ? 'grc-leading-mark-wide' : 'grc-leading-mark'}>{run.text}</span>
      : <Fragment key={index}>{run.text}</Fragment>
  ))
}

// Bellows prints a gap in the middle of each line of verse as " | ". It stays in the text, so
// offsets hold, and reads as a pause rather than a character.
function printedText(text: string): ReactNode {
  if (!text.includes(' | ')) return greekSafeText(text)
  return text.split(' | ').map((part, index) => (
    <Fragment key={index}>{index > 0 ? <> <span aria-hidden="true" className="px-1 text-study-paper-ink/25">|</span> </> : null}{greekSafeText(part)}</Fragment>
  ))
}

// What the edition's editor says about a unit, kept out of the text until the reader asks.
function UnitNotes({ label, notes }: { label: string; notes: readonly string[] }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <>
      {/* The app's own words, in a column that may be in another language. */}
      <button
        type="button"
        lang="en"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`${open ? 'Hide' : 'Show'} ${notes.length === 1 ? 'the note' : `${notes.length} notes`} on ${label}`}
        onClick={(event) => { event.stopPropagation(); setOpen((value) => !value) }}
        className="mt-1 block rounded-sm font-sans text-xs text-study-paper-ink/60 underline decoration-study-paper-ink/25 underline-offset-3 hover:text-study-paper-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
      >
        {open ? 'Hide notes' : notes.length === 1 ? 'Note' : `${notes.length} notes`}
      </button>
      {open ? (
        <div id={panelId} onClick={(event) => event.stopPropagation()} className="mt-2 grid cursor-auto gap-3 border-s-2 border-study-paper-ink/15 ps-3 text-style-body text-study-paper-ink/80">
          {notes.map((note, index) => <p key={index} className="whitespace-pre-line">{note}</p>)}
        </div>
      ) : null}
    </>
  )
}

export function ReadingColumn({
  className,
  editionId,
  emptyNote,
  entityMarks = false,
  footer,
  heading,
  headingClassName,
  language,
  onActivate,
  onActivateEntity,
  onClearSelection,
  onSelect,
  units,
  unitState,
  verseBar = null,
}: ReadingColumnProperties) {
  const headingId = `reading-column-heading-${editionId}`
  const { title: displayHeading } = splitEditionProvenance(heading)
  const textLanguage = editionTextLanguage(language)
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>())

  const annotations = useReadingAnnotations()
  const articleRef = useRef<HTMLElement>(null)

  const focusUnit = (address: string) => buttonRefs.current.get(address)?.focus()

  // A visit that came from a Highlight link brings that exact mark into view.
  const focusHighlightId = annotations?.focusHighlightId ?? null
  useEffect(() => {
    if (!focusHighlightId) return
    const mark = articleRef.current?.querySelector<HTMLElement>(`[data-highlight-ids~="${focusHighlightId}"]`)
    mark?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [focusHighlightId, units])

  // ↑/↓ move a one-verse selection and Shift extends it (spec 10: full keyboard operation);
  // Enter selects the verse and opens its actions; Escape clears the selection.
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number, address: string) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!unitState(address).selected) onSelect(editionId, address, false, 'keyboard')
      onActivate(editionId, address)
      return
    }
    if (event.key === 'Escape' && onClearSelection && unitState(address).selected) {
      event.preventDefault()
      onClearSelection()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const nextIndex = event.key === 'ArrowDown' ? Math.min(index + 1, units.length - 1) : Math.max(index - 1, 0)
    const nextUnit = units[nextIndex]
    if (!nextUnit || nextUnit.address === address) return
    onSelect(editionId, nextUnit.address, event.shiftKey, 'keyboard')
    focusUnit(nextUnit.address)
  }

  return (
    <article ref={articleRef} data-reading-edition={editionId} className={mergeClassNames('min-w-0', className)} aria-labelledby={headingId}>
      <h3
        id={headingId}
        title={displayHeading !== heading ? heading : undefined}
        className={mergeClassNames('text-reading text-pretty text-lg font-medium text-study-paper-ink sm:text-base', headingClassName)}
      >
        {displayHeading}
      </h3>
      {units.length === 0 && emptyNote ? <p className="mt-4 px-2 text-pretty text-style-body text-study-paper-ink/80">{emptyNote}</p> : null}
      <ul role="list" lang={textLanguage.lang || undefined} dir={textLanguage.dir} className="mt-4 grid gap-4 text-reading text-lg/8 text-study-paper-ink sm:text-base/7 2xl:text-lg/8">
        {units.map((unit, index) => {
          const state = unitState(unit.address)
          // Only names with their own record are marked: a mark always opens something.
          const spans = entityMarks ? (unit.entities ?? []).filter((entity) => Boolean(entity.nodeId)) : []
          const here = annotations?.highlightsFor(editionId, unit.address) ?? []
          const elsewhere = annotations?.highlightsElsewhere(editionId, unit.address) ?? []
          const notes = annotations?.notesFor(unit.address) ?? []
          const painted = annotations?.showHighlights ? here : []
          // Highlights painted in the text are reached by clicking them; the gutter counts
          // only what the words do not show (another edition's, or hidden ones).
          const unpainted = elsewhere.length + (annotations?.showHighlights ? 0 : here.length)
          const label = annotations?.labelOf(unit.address) ?? unit.displayAddress
          const badgeLabel = [
            notes.length > 0 ? noteBadgeLabel(notes.length, label) : null,
            unpainted > 0 ? `${unpainted} highlight${unpainted === 1 ? '' : 's'}${notes.length > 0 ? '' : ` on ${label}`}` : null,
          ].filter(Boolean).join(' and ')
          return (
            // The row is a plain container (pointer-clicking anywhere still selects); the
            // focusable control is the verse/line-number button, so entity marks can be
            // real buttons without nesting interactive content inside another button.
            <li key={unit.address} className="min-w-0">
              <div
                data-unit-address={unit.address}
                onClick={(event) => {
                  // A drag that selected words is for the highlight palette, not a verse click.
                  if (!window.getSelection()?.isCollapsed) return
                  onSelect(editionId, unit.address, event.shiftKey, 'pointer')
                }}
                className={mergeClassNames(
                  'w-full min-w-0 cursor-pointer rounded-sm px-2 py-1 text-start text-pretty break-words',
                  state.selected && 'bg-study-accent-soft outline-1 -outline-offset-1 outline-study-accent/40',
                  state.aligned && !state.selected && 'bg-study-accent-soft/50',
                )}
              >
                <button
                  ref={(node) => {
                    if (node) buttonRefs.current.set(unit.address, node)
                    else buttonRefs.current.delete(unit.address)
                  }}
                  type="button"
                  data-verse-button={unit.address}
                  aria-pressed={state.selected}
                  aria-label={`${displayHeading}, ${unit.displayAddress}${state.selected ? ', selected' : ''}`}
                  onClick={(event) => { event.stopPropagation(); onSelect(editionId, unit.address, event.shiftKey, 'pointer') }}
                  onKeyDown={(event) => handleKeyDown(event, index, unit.address)}
                  className="me-1.5 inline-flex items-baseline rounded-sm font-sans text-study-paper-ink/70 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                >
                  <sup>{unit.displayAddress}</sup>
                </button>
                {badgeLabel && annotations ? (
                  // Relationships live in the gutter, outside the words: neutral ink and a
                  // count, never a color, and reachable without a pointer.
                  <button
                    type="button"
                    aria-label={badgeLabel}
                    title={badgeLabel}
                    onClick={(event) => { event.stopPropagation(); annotations.onOpenUnitAnnotations(editionId, unit.address, event.currentTarget) }}
                    className="me-1.5 inline-flex items-center gap-0.5 rounded-sm align-baseline font-sans text-xs text-study-paper-ink/60 hover:text-study-paper-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                  >
                    {notes.length > 0
                      ? <DocumentTextIcon aria-hidden="true" className="size-3.5 translate-y-0.5 fill-current" />
                      : <PencilIcon aria-hidden="true" className="size-3.5 translate-y-0.5 fill-current" />}
                    <span aria-hidden="true">{notes.length > 0 ? notes.length : unpainted}</span>
                  </button>
                ) : null}
                <span data-unit-text={unit.address} className="whitespace-pre-line">
                  {attachNamePunctuation(segmentUnitText(unit, spans, painted)).map((segment, segmentIndex) => {
                    const mark = segment.entity ? (
                      <button
                        key={`entity-${segmentIndex}`}
                        type="button"
                        aria-haspopup="dialog"
                        onClick={(event) => {
                          event.stopPropagation()
                          onActivateEntity?.(editionId, unit.address, segment.entity!, event.currentTarget)
                        }}
                        className="rounded-sm underline decoration-study-muted decoration-dotted underline-offset-3 hover:bg-study-accent-soft/60 hover:decoration-study-accent focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent"
                      >
                        {greekSafeText(segment.text)}
                      </button>
                    ) : printedText(segment.text)
                    // A name keeps its opening quote and the punctuation after it on its line.
                    const content = segment.leading || segment.trailing ? <span className="whitespace-nowrap">{segment.leading}{mark}{segment.trailing}</span> : mark
                    if (segment.highlights.length === 0 || !annotations) return <span key={segmentIndex}>{content}</span>
                    const [top, ...under] = segment.highlights
                    const overlap = under[0] ? annotations.highlighterOf(under[0].highlighterId) : undefined
                    return (
                      // One fill (the first Highlight) plus an edge rail for any overlap:
                      // fills are never blended into an unreadable color.
                      <mark
                        key={segmentIndex}
                        data-appearance={annotations.highlighterOf(top.highlighterId)?.appearanceId}
                        data-highlight-ids={segment.highlights.map((highlight) => highlight.id).join(' ')}
                        title={segment.highlights.map((highlight) => annotations.highlighterOf(highlight.highlighterId)?.label ?? 'Highlight').join(' + ')}
                        onClick={(event) => {
                          if (!window.getSelection()?.isCollapsed) return
                          event.stopPropagation()
                          annotations.onActivateHighlight(top, event.currentTarget)
                        }}
                        className={mergeClassNames('highlighter-mark cursor-pointer', segment.highlights.some((highlight) => highlight.id === annotations.focusHighlightId) && 'outline-2 outline-offset-2 outline-study-accent')}
                      >
                        {overlap ? <span data-appearance={overlap.appearanceId} className="highlighter-overlap">{content}</span> : content}
                      </mark>
                    )
                  })}
                </span>
                {unit.footnotes && unit.footnotes.length > 0 ? <UnitNotes label={label} notes={unit.footnotes} /> : null}
              </div>
              {verseBar && verseBar.afterAddress === unit.address ? verseBar.content : null}
            </li>
          )
        })}
      </ul>
      {footer}
    </article>
  )
}
