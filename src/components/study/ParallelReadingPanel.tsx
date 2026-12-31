import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/16/solid'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import type { EntityReference, ReadingUnit } from '../../domain/corpus'
import { useTextScale } from '../layout/text-scale'
import { mergeClassNames } from '../merge-class-names'
import { IconButton } from '../primitives'
import { READING_COLUMN_MINIMUM_REM, firstColumnInView, fitReadingColumns, type ColumnFit } from './column-fit'
import { editionChipLabel } from './edition-chip-label'
import { ReadingColumn, type ReadingUnitState } from './ReadingColumn'

export interface ReadingColumnData {
  editionId: string
  // What the column says when the edition has no text in this passage.
  emptyNote?: string
  heading: string
  // The edition's language (ISO 639-3), which sets the column's language tag and direction.
  language?: string
  units: readonly ReadingUnit[]
}

export interface ParallelReadingPanelProperties {
  // Rendered after the first column's units, inside its scroll region (the continue-reading
  // affordance). Other columns never get a footer — the first column drives navigation —
  // unless the first has no words here; then the first column that has them takes it.
  baseFooter?: ReactNode
  className?: string
  // In column order; the first column is the base.
  columns: readonly ReadingColumnData[]
  entityMarks?: boolean
  onActivateEntity?: (editionId: string, address: string, entity: EntityReference, mark: HTMLElement) => void
  onActivateUnit: (editionId: string, address: string) => void
  // Fired whenever the topmost visible unit of the first column changes: the workspace keeps
  // the other columns in step with it and follows which chapter the reader is in.
  onBaseUnitVisible?: (address: string) => void
  onClearSelection?: () => void
  onSelectUnit: (editionId: string, address: string, extend: boolean, via: 'pointer' | 'keyboard') => void
  // A unit address to scroll into view, once per distinct `nonce` — used to land on the
  // focused unit after a verse- or line-targeted navigation expanded to its container. A
  // null address means "back to the top" (a plain chapter/book navigation).
  revealUnit?: { address: string | null; nonce: number } | null
  // When true, scrolling the first column brings the matching unit(s) in the other columns
  // into view; when false (or omitted), every column scrolls independently.
  scrollSync?: boolean
  // editionId -> candidate matching addresses to reveal in that column, in priority order.
  // The first address found in the DOM wins (a one-to-many alignment may list several).
  scrollTargets?: ReadonlyMap<string, readonly string[]> | null
  // Which column phones show when the reader has not chosen one: the selection's column.
  preferredEditionId?: string | null
  unitState: (editionId: string, address: string) => ReadingUnitState
  verseBar?: { editionId: string; afterAddress: string; content: ReactNode } | null
}

const PARALLEL_QUERY = '(min-width: 64rem)'

function useParallelLayout(): boolean {
  const [parallel, setParallel] = useState(() => typeof window !== 'undefined' && window.matchMedia(PARALLEL_QUERY).matches)
  useEffect(() => {
    const media = window.matchMedia(PARALLEL_QUERY)
    const update = () => setParallel(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return parallel
}

// N-column parallel reading panel, keyed by each column's own edition id (never by
// column index) — a corpus with mismatched unit granularity across editions (e.g.
// Odyssey's line-level Greek vs card-level translations) still renders correctly because
// every column iterates its own edition's units independently.
//
// From 64rem every column scrolls on its own inside a bounded panel; below it phones read one
// edition at a time with a short switch ("WEB | ASV") and the page scrolls.
export function ParallelReadingPanel({
  baseFooter = null,
  className,
  columns,
  entityMarks = false,
  onActivateEntity,
  onActivateUnit,
  onBaseUnitVisible,
  onClearSelection,
  onSelectUnit,
  preferredEditionId = null,
  revealUnit = null,
  scrollSync = false,
  scrollTargets = null,
  unitState,
  verseBar = null,
}: ParallelReadingPanelProperties) {
  const parallel = useParallelLayout()
  const [chosenEditionId, setChosenEditionId] = useState<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const columnScrollRefs = useRef(new Map<string, HTMLDivElement>())
  // Set while a scroll-sync-triggered scrollIntoView is in flight, so the resulting DOM
  // change can never be mistaken for user scrolling and re-trigger the coupling that
  // caused it (spec: guard against feedback loops).
  const programmaticScroll = useRef(false)
  const reducedMotion = useRef(typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => { reducedMotion.current = media.matches }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const multiColumn = columns.length > 1
  const baseEditionId = columns[0]?.editionId ?? null
  const stripRef = useRef<HTMLDivElement>(null)
  // How the columns share the row on wide screens: every column shown is whole, and the ones
  // that do not fit wait to the side, one step of the row's scroll away (column-fit.ts).
  const [fit, setFit] = useState<ColumnFit | null>(null)
  const [firstColumn, setFirstColumn] = useState(0)
  // Phones show the column the reader chose, else the selection's, else the first column with words.
  const firstPopulatedEditionId = columns.find((column) => column.units.length > 0)?.editionId ?? baseEditionId
  const shownEditionId = [chosenEditionId, preferredEditionId, firstPopulatedEditionId, baseEditionId]
    .find((candidate) => candidate !== null && columns.some((column) => column.editionId === candidate)) ?? null
  const ownScrolling = parallel && multiColumn
  // Four or more editions keep their separators narrow, so more of the row is words.
  const denseColumns = columns.length >= 4

  // `columns` is rebuilt on every render of the workspace above, so the effects below key on
  // these derived strings: which addresses are in the first column, and which editions have
  // a column at all.
  const baseColumnUnitsKey = (columns[0]?.units ?? []).map((unit) => unit.address).join('|')
  const columnEditionsKey = columns.map((column) => column.editionId).join(',')

  // --- fit the columns to the row whenever its width or the number of columns changes.
  const columnCount = columns.length
  // A new text size changes how many rem the row holds without always changing its pixels.
  const [textScale] = useTextScale()
  useEffect(() => {
    const strip = stripRef.current
    if (!ownScrolling || !strip) {
      setFit(null)
      return
    }
    const measure = () => {
      const rem = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
      const next = fitReadingColumns({
        available: strip.clientWidth,
        count: columnCount,
        gap: Number.parseFloat(window.getComputedStyle(strip).columnGap) || 0,
        minimum: READING_COLUMN_MINIMUM_REM * rem,
      })
      setFit((current) => (current && current.visible === next.visible && current.width === next.width ? current : next))
      setFirstColumn(firstColumnInView(strip.scrollLeft, next.step, columnCount, next.visible))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [ownScrolling, columnCount, denseColumns, textScale])

  const overflowing = ownScrolling && fit !== null && fit.visible < columnCount
  // While the row glides to the column an arrow asked for, the count already names where it is
  // going; the columns it passes on the way never flicker through the count or the arrows.
  const steppingTo = useRef<{ column: number; timer: number } | null>(null)
  useEffect(() => () => { if (steppingTo.current) window.clearTimeout(steppingTo.current.timer) }, [])
  const handleStripScroll = () => {
    const strip = stripRef.current
    if (!strip || !fit) return
    const inView = firstColumnInView(strip.scrollLeft, fit.step, columnCount, fit.visible)
    const stepping = steppingTo.current
    if (stepping) {
      if (inView !== stepping.column) return
      window.clearTimeout(stepping.timer)
      steppingTo.current = null
    }
    setFirstColumn(inView)
  }
  // The arrows beside "Editions 1-3 of 4" move the row by one whole column.
  const previousColumnButton = useRef<HTMLButtonElement>(null)
  const nextColumnButton = useRef<HTMLButtonElement>(null)
  const steppedWith = useRef<HTMLButtonElement | null>(null)
  const showColumn = (index: number, arrow: HTMLButtonElement | null) => {
    const strip = stripRef.current
    if (!strip || !fit) return
    const target = Math.min(Math.max(0, index), columnCount - fit.visible)
    if (steppingTo.current) window.clearTimeout(steppingTo.current.timer)
    // A glide the reader interrupts by scrolling the row themselves stops holding the count.
    steppingTo.current = { column: target, timer: window.setTimeout(() => { steppingTo.current = null }, 1000) }
    strip.scrollTo({ left: target * fit.step, behavior: reducedMotion.current ? 'auto' : 'smooth' })
    steppedWith.current = arrow
    setFirstColumn(target)
  }
  // An arrow that has just reached the end of the row turns off; the keyboard moves to the other
  // arrow instead of falling back to the page.
  useLayoutEffect(() => {
    const arrow = steppedWith.current
    steppedWith.current = null
    if (!arrow?.disabled) return
    const active = document.activeElement
    if (active !== arrow && active !== document.body && active !== null) return
    const other = arrow === nextColumnButton.current ? previousColumnButton.current : nextColumnButton.current
    if (other && !other.disabled) other.focus()
  }, [firstColumn])

  // --- watch which unit sits at the top of the first column's reading area (an
  // IntersectionObserver band pinned to the top of its scroll region, or of the window when
  // the page scrolls) and report it upward.
  useEffect(() => {
    if (!baseEditionId || !onBaseUnitVisible) return
    const container = columnScrollRefs.current.get(baseEditionId)
    if (!container) return
    const targets = [...container.querySelectorAll<HTMLElement>('[data-unit-address]')]
    if (targets.length === 0) return
    const observer = new IntersectionObserver((entries) => {
      if (programmaticScroll.current) return
      const visible = entries.filter((entry) => entry.isIntersecting)
      if (visible.length === 0) return
      const topmost = visible.reduce((closest, entry) =>
        entry.boundingClientRect.top < closest.boundingClientRect.top ? entry : closest)
      const address = topmost.target.getAttribute('data-unit-address')
      if (address) onBaseUnitVisible(address)
    }, { root: ownScrolling ? container : null, rootMargin: '0px 0px -70% 0px', threshold: 0 })
    for (const target of targets) observer.observe(target)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownScrolling, baseEditionId, onBaseUnitVisible, baseColumnUnitsKey])

  // --- reveal a focused unit after a verse/line-targeted navigation: scroll the column that
  // holds it (or, on phones, the page) to the unit once per navigation nonce. The
  // programmaticScroll guard keeps the observer from treating this as reader scrolling.
  const revealedNonce = useRef<number | null>(null)
  useEffect(() => {
    if (!revealUnit || revealedNonce.current === revealUnit.nonce) return
    // Arriving (a link, a reload, Back) lands on the verse at once; only a jump within the
    // page the reader is already looking at glides.
    const arriving = revealedNonce.current === null
    const behavior: ScrollBehavior = reducedMotion.current || arriving ? 'auto' : 'smooth'
    // A reveal can arrive before the columns hold the newly loaded units. It counts as done
    // only once it has reached the unit, so it runs again when the units render.
    let reached = false
    programmaticScroll.current = true
    if (revealUnit.address === null) {
      // Back to the top: every column's own scroll region, and the panel's start for the
      // page-scroll layouts.
      for (const node of columnScrollRefs.current.values()) node.scrollTo({ top: 0, behavior })
      sectionRef.current?.scrollIntoView({ behavior, block: 'start' })
      reached = true
    } else if (ownScrolling) {
      // Every column that has the unit centres it in its own scroll region (a Bible verse
      // shares its address across editions), without moving the page around them.
      const selector = `[data-unit-address="${CSS.escape(revealUnit.address)}"]`
      for (const container of columnScrollRefs.current.values()) {
        const node = container.querySelector<HTMLElement>(selector)
        if (!node) continue
        const offset = node.getBoundingClientRect().top - container.getBoundingClientRect().top
        container.scrollTo({ top: container.scrollTop + offset - (container.clientHeight - node.offsetHeight) / 2, behavior })
        reached = true
      }
    } else {
      const selector = `[data-unit-address="${CSS.escape(revealUnit.address)}"]`
      const shown = shownEditionId ? columnScrollRefs.current.get(shownEditionId) : null
      const node = shown?.querySelector<HTMLElement>(selector) ?? sectionRef.current?.querySelector<HTMLElement>(selector)
      node?.scrollIntoView({ behavior, block: 'center' })
      reached = Boolean(node)
    }
    if (reached) revealedNonce.current = revealUnit.nonce
    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => { programmaticScroll.current = false })
    })
    return () => window.cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealUnit, baseColumnUnitsKey])

  // --- once the workspace resolves the matching addresses for the first column's top unit,
  // bring the first matching row into view in every other column.
  useEffect(() => {
    if (!scrollSync || !ownScrolling || !scrollTargets || !baseEditionId) return
    const behavior: ScrollIntoViewOptions['behavior'] = reducedMotion.current ? 'auto' : 'smooth'
    let scrolled = false
    for (const column of columns) {
      if (column.editionId === baseEditionId) continue
      const addresses = scrollTargets.get(column.editionId)
      if (!addresses || addresses.length === 0) continue
      const container = columnScrollRefs.current.get(column.editionId)
      if (!container) continue
      const node = addresses
        .map((address) => container.querySelector<HTMLElement>(`[data-unit-address="${CSS.escape(address)}"]`))
        .find((candidate): candidate is HTMLElement => candidate !== null)
      if (!node) continue
      scrolled = true
      // Scroll the column itself, never the page around it, so the row lands just under the
      // edition's name pinned at the column's top.
      const pinnedHeading = container.querySelector<HTMLElement>(':scope > article > h3')
      const headingRoom = pinnedHeading && window.getComputedStyle(pinnedHeading).position === 'sticky' ? pinnedHeading.offsetHeight : 0
      container.scrollTo({ top: container.scrollTop + node.getBoundingClientRect().top - container.getBoundingClientRect().top - headingRoom, behavior })
    }
    if (!scrolled) return
    programmaticScroll.current = true
    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => { programmaticScroll.current = false })
    })
    return () => window.cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollSync, ownScrolling, scrollTargets, baseEditionId, columnEditionsKey])

  if (columns.length === 0) return null
  // The continue-reading footer sits under the first column that has words here.
  const footerIndex = Math.max(0, columns.findIndex((column) => column.units.length > 0))

  // Escape anywhere in the text clears the selection (a popover or menu that used the key
  // first has already prevented it).
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !onClearSelection) return
    event.preventDefault()
    onClearSelection()
  }

  return (
    <section
      ref={sectionRef}
      id="parallel-reading"
      aria-label="Parallel reading"
      onKeyDown={handleKeyDown}
      className={mergeClassNames(
        'reading-surface relative grid min-h-full min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6 bg-study-paper px-4 py-5 text-study-paper-ink sm:px-8 sm:py-6 lg:px-10 xl:px-8 2xl:px-12',
        multiColumn && 'lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:overflow-hidden',
        className,
      )}
    >
      {multiColumn ? (
        // Phones read one edition at a time: short names here, full names to assistive
        // technology, and no repeated edition heading in the column below.
        <div role="group" aria-label="Edition" className="flex max-w-full min-w-0 gap-1 justify-self-start overflow-x-auto rounded-lg bg-study-paper-ink/6 p-1 inset-ring inset-ring-study-paper-ink/15 lg:hidden">
          {columns.map((column) => {
            const selected = column.editionId === shownEditionId
            return (
              <button
                key={column.editionId}
                type="button"
                aria-pressed={selected}
                aria-label={column.heading}
                title={column.heading}
                onClick={() => setChosenEditionId(column.editionId)}
                className={mergeClassNames(
                  'min-h-9 shrink-0 rounded-md px-3 py-1.5 font-sans text-style-body text-study-paper-ink/70 hover:text-study-paper-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent',
                  selected && 'bg-study-paper text-study-paper-ink font-medium inset-ring inset-ring-study-paper-ink/20',
                )}
              >
                {editionChipLabel(column.heading)}
              </button>
            )
          })}
        </div>
      ) : null}
      {overflowing && fit ? (
        // The editions waiting to the side are counted and one step away, never cut off.
        <div role="group" aria-label="Editions side by side" className="-mt-2 -mb-3 hidden shrink-0 items-center justify-end gap-1 lg:flex">
          <p className="me-1 font-sans text-style-meta tabular-nums text-study-paper-ink/75">
            Editions {firstColumn + 1}–{firstColumn + fit.visible} of {columnCount}
          </p>
          <IconButton ref={previousColumnButton} label="Show the edition before" title="Show the edition before" disabled={firstColumn === 0} onClick={() => showColumn(firstColumn - 1, previousColumnButton.current)} className="size-9 text-study-paper-ink/75 hover:text-study-paper-ink">
            <ChevronLeftIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
          <IconButton ref={nextColumnButton} label="Show the next edition" title="Show the next edition" disabled={firstColumn + fit.visible >= columnCount} onClick={() => showColumn(firstColumn + 1, nextColumnButton.current)} className="size-9 text-study-paper-ink/75 hover:text-study-paper-ink">
            <ChevronRightIcon aria-hidden="true" className="size-4 fill-current" />
          </IconButton>
        </div>
      ) : null}
      <div
        ref={stripRef}
        onScroll={overflowing ? handleStripScroll : undefined}
        // Wide screens: each column exactly as wide as the fit says, so the shown ones fill the
        // row and none is cut at its edge.
        style={ownScrolling && fit ? { gridAutoColumns: `${fit.width}px` } : undefined}
        className={mergeClassNames(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8',
          denseColumns ? 'lg:gap-6' : '2xl:gap-12',
          // One edition reads at a book's measure instead of half a parallel spread. Several
          // share one row however many there are; past what fits at a readable width, the
          // row scrolls sideways a whole column at a time instead of wrapping a column under
          // the others.
          multiColumn
            ? 'lg:min-h-0 lg:flex-1 lg:grid-flow-col lg:grid-cols-none lg:auto-cols-[minmax(12rem,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-x-auto lg:overflow-y-hidden'
            : 'mx-auto w-full max-w-[70ch]',
          overflowing && 'lg:snap-x lg:snap-mandatory',
        )}
      >
        {columns.map((column, index) => (
          <div
            key={column.editionId}
            ref={(node) => {
              if (node) columnScrollRefs.current.set(column.editionId, node)
              else columnScrollRefs.current.delete(column.editionId)
            }}
            className={mergeClassNames(
              'min-w-0',
              overflowing && 'lg:snap-start',
              // The first column in view draws no divider at the row's edge; the line stays (only
              // unseen) so stepping never shifts a column's words by its width.
              index > 0 && 'lg:border-l',
              index > 0 && (overflowing && index === firstColumn ? 'lg:border-transparent' : 'lg:border-study-paper-ink/20'),
              index > 0 && (denseColumns ? 'lg:pl-6' : 'lg:pl-8 2xl:pl-12'),
              multiColumn && column.editionId !== shownEditionId && 'max-lg:hidden',
              multiColumn && 'lg:h-full lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain',
            )}
          >
            <ReadingColumn
              editionId={column.editionId}
              emptyNote={column.emptyNote}
              heading={column.heading}
              language={column.language}
              // Side by side, each edition's name stays pinned at the top of its column, so a
              // column scrolled to keep pace with the first never loses its name.
              headingClassName={multiColumn ? 'max-lg:sr-only lg:sticky lg:top-0 lg:z-10 lg:-mb-2 lg:bg-study-paper lg:pb-2' : undefined}
              units={column.units}
              unitState={(address) => unitState(column.editionId, address)}
              onSelect={onSelectUnit}
              onActivate={onActivateUnit}
              onClearSelection={onClearSelection}
              entityMarks={entityMarks}
              onActivateEntity={onActivateEntity}
              footer={index === footerIndex ? baseFooter : undefined}
              verseBar={verseBar && verseBar.editionId === column.editionId ? verseBar : null}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
