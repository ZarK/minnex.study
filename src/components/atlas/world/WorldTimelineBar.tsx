import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { startTransition, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import type { FeaturedMoment } from '../../../domain/world-atlas'
import { mergeClassNames } from '../../merge-class-names'
import { Button, IconButton } from '../../primitives'
import {
  TIME_SLIDER_STEPS,
  addInstant,
  eraStepForYear,
  fineSliderMax,
  fineSliderToOffsetMs,
  formatHistoricalYear,
  formatInstantReadout,
  isSubYearGrain,
  navigableTimeGrain,
  offsetMsToFineSlider,
  parseHistoricalYearEntry,
  sliderPositionToYear,
  yearToSliderPosition,
  stepMsForGrain,
  type NavigableTimeGrain,
} from './year-format'

// How often a dragged slider tells the map its year, in milliseconds.
const DRAG_COMMIT_MS = 180

export interface WorldTimelineReignSnapshotStep {
  id: string
  year: number
  startYear: number
  endYear: number
  clampedStartYear: number
  clampedEndYear: number
  name?: string
  areaSqKm?: number | null
  index: number
  total: number
}

export interface WorldTimelineReignNeighbor {
  id: string
  label: string
  startYear?: number
  endYear?: number
  spanLabel?: string | null
}

export interface WorldTimelineReignRange {
  startYear: number
  endYear: number
  label?: string
  snapshotYears?: readonly number[]
  snapshotSteps?: readonly WorldTimelineReignSnapshotStep[]
  areaDeltaLabel?: string
  caption?: string
  scope: 'reign' | 'world'
  onScopeChange: (scope: 'reign' | 'world') => void
  beforeNeighbor?: WorldTimelineReignNeighbor | null
  afterNeighbor?: WorldTimelineReignNeighbor | null
  onStepNeighbor?: (direction: 'before' | 'after', edge: 'start' | 'end') => void
  onSelectSnapshotStep?: (step: WorldTimelineReignSnapshotStep) => void
}

// ---- Pure reign-clamped timeline math (unit-tested in tests/atlas-reign-mode.test.mjs) ----

export function reignSliderMax(startYear: number, endYear: number): number {
  const span = Math.abs(Math.round(endYear) - Math.round(startYear))
  if (span === 0) return 0
  return Math.min(TIME_SLIDER_STEPS, span)
}

export function reignYearToSliderPosition(year: number, startYear: number, endYear: number): number {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (hi === lo) return 0
  const clamped = Math.min(hi, Math.max(lo, year))
  const span = hi - lo
  const max = reignSliderMax(lo, hi)
  if (span === max) return Math.round(clamped - lo)
  return Math.round(((clamped - lo) / span) * max)
}

export function sliderPositionToReignYear(position: number, startYear: number, endYear: number): number {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (hi === lo) return lo
  const max = reignSliderMax(lo, hi)
  const share = Math.min(1, Math.max(0, position / max))
  return Math.round(lo + (hi - lo) * share)
}

export function reignYearToTrackPercent(year: number, startYear: number, endYear: number): number {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (hi === lo) return 50
  const clamped = Math.min(hi, Math.max(lo, year))
  return ((clamped - lo) / (hi - lo)) * 100
}

export function worldTrackReignBand(
  startYear: number,
  endYear: number,
  minimumYear: number,
  maximumYear: number,
): { leftPercent: number; widthPercent: number } {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  const startPosition = yearToSliderPosition(lo, minimumYear, maximumYear)
  const endPosition = yearToSliderPosition(hi, minimumYear, maximumYear)
  const leftPercent = (startPosition / TIME_SLIDER_STEPS) * 100
  const rawWidth = ((endPosition - startPosition) / TIME_SLIDER_STEPS) * 100
  return {
    leftPercent: Math.min(99.4, Math.max(0, leftPercent)),
    widthPercent: Math.max(0.6, Math.min(100 - leftPercent, rawWidth)),
  }
}

export function nextReignPlayYear(currentYear: number, startYear: number, endYear: number): { year: number; reachedEnd: boolean } {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (hi === lo) return { year: lo, reachedEnd: true }
  if (currentYear < lo) return { year: lo, reachedEnd: false }
  if (currentYear >= hi) return { year: hi, reachedEnd: true }
  const span = hi - lo
  const step = span <= 80 ? 1 : Math.max(1, Math.round(span / 40))
  const next = Math.min(hi, currentYear + step)
  return { year: next, reachedEnd: next >= hi }
}

function compactSpanText(startYear: number, endYear: number): string {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (lo === hi) return formatHistoricalYear(lo)
  const startText = formatHistoricalYear(lo)
  const endText = formatHistoricalYear(hi)
  const startSpace = startText.lastIndexOf(' ')
  const endSpace = endText.lastIndexOf(' ')
  if (startSpace > 0 && endSpace > 0 && startText.slice(startSpace) === endText.slice(endSpace)) {
    return `${startText.slice(0, startSpace)}–${endText}`
  }
  return `${startText}–${endText}`
}

export function formatReignTimelineCaption(
  range: Pick<WorldTimelineReignRange, 'startYear' | 'endYear' | 'snapshotYears' | 'snapshotSteps' | 'areaDeltaLabel' | 'caption'>,
): string {
  if (range.caption) return range.caption
  const count = range.snapshotSteps?.length ?? range.snapshotYears?.length ?? 0
  const spanText = compactSpanText(range.startYear, range.endYear)
  if (count >= 2) {
    return range.areaDeltaLabel
      ? `${count} border maps · ${range.areaDeltaLabel}`
      : `${count} border maps`
  }
  if (count === 1) return `1 border map covers ${spanText}`
  return spanText
}

export function formatReignSnapshotStepTooltip(step: WorldTimelineReignSnapshotStep): string {
  const yearText = formatHistoricalYear(step.year)
  const spanText = compactSpanText(step.clampedStartYear, step.clampedEndYear)
  const mapIndex = `Border map ${step.index} of ${step.total}`
  const spanPart = spanText && spanText !== yearText ? `${mapIndex} (${spanText})` : mapIndex
  const areaPart = typeof step.areaSqKm === 'number' && Number.isFinite(step.areaSqKm) && step.areaSqKm > 0
    ? `${Math.round(step.areaSqKm).toLocaleString('en-US')} km²`
    : null
  return [yearText, spanPart, areaPart].filter(Boolean).join(' · ')
}

export function resolveActiveReignStepIndex(
  steps: readonly WorldTimelineReignSnapshotStep[],
  currentYear: number,
): number {
  if (steps.length === 0) return -1
  let coveringIndex = -1
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    if (step.clampedStartYear <= currentYear && currentYear <= step.clampedEndYear) {
      if (coveringIndex < 0 || step.year <= currentYear) coveringIndex = index
    }
  }
  if (coveringIndex >= 0) return coveringIndex
  let lastAtOrBefore = -1
  for (let index = 0; index < steps.length; index += 1) {
    if (steps[index].year <= currentYear) lastAtOrBefore = index
  }
  return lastAtOrBefore >= 0 ? lastAtOrBefore : 0
}

export type ReignTimelineStepAction =
  | { kind: 'snapshot'; step: WorldTimelineReignSnapshotStep; label: string }
  | { kind: 'neighbor'; direction: 'before' | 'after'; edge: 'start' | 'end'; neighbor: WorldTimelineReignNeighbor; label: string }
  | null

export function resolveReignTimelineStepAction(
  direction: 'before' | 'after',
  currentYear: number,
  steps: readonly WorldTimelineReignSnapshotStep[],
  neighbor: WorldTimelineReignNeighbor | null | undefined,
): ReignTimelineStepAction {
  const activeIndex = resolveActiveReignStepIndex(steps, currentYear)
  if (direction === 'after') {
    if (steps.length > 0 && activeIndex >= 0 && activeIndex < steps.length - 1) {
      const nextStep = steps[activeIndex + 1]
      return {
        kind: 'snapshot',
        step: nextStep,
        label: `Later border map (${formatHistoricalYear(nextStep.year)})`,
      }
    }
    if (neighbor) {
      return {
        kind: 'neighbor',
        direction: 'after',
        edge: 'start',
        neighbor,
        label: neighbor.spanLabel ? `Next ruler: ${neighbor.label} (${neighbor.spanLabel})` : `Next ruler: ${neighbor.label}`,
      }
    }
    return null
  }
  if (steps.length > 0 && activeIndex > 0) {
    const previousStep = steps[activeIndex - 1]
    return {
      kind: 'snapshot',
      step: previousStep,
      label: `Earlier border map (${formatHistoricalYear(previousStep.year)})`,
    }
  }
  if (neighbor) {
    return {
      kind: 'neighbor',
      direction: 'before',
      edge: 'end',
      neighbor,
      label: neighbor.spanLabel ? `Previous ruler: ${neighbor.label} (${neighbor.spanLabel})` : `Previous ruler: ${neighbor.label}`,
    }
  }
  if (steps.length > 0 && currentYear > steps[0].year) {
    return {
      kind: 'snapshot',
      step: steps[0],
      label: `Earlier border map (${formatHistoricalYear(steps[0].year)})`,
    }
  }
  return null
}

export function reignTimelineShowsSteppers(
  range: Pick<WorldTimelineReignRange, 'scope' | 'snapshotYears' | 'snapshotSteps' | 'beforeNeighbor' | 'afterNeighbor'> | null | undefined,
): boolean {
  if (!range || range.scope !== 'reign') return false
  const stepCount = range.snapshotSteps?.length ?? range.snapshotYears?.length ?? 0
  return stepCount >= 2 || Boolean(range.beforeNeighbor) || Boolean(range.afterNeighbor)
}

export type ReignPlayTick =
  | { kind: 'year'; year: number; stopAfter: boolean }
  | { kind: 'advance-ruler' }
  | { kind: 'stop' }

export function resolveReignPlayTick(
  currentYear: number,
  startYear: number,
  endYear: number,
  hasAfterNeighbor: boolean,
): ReignPlayTick {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  if (currentYear >= hi) {
    return hasAfterNeighbor ? { kind: 'advance-ruler' } : { kind: 'stop' }
  }
  const step = nextReignPlayYear(currentYear, lo, hi)
  return {
    kind: 'year',
    year: step.year,
    stopAfter: step.reachedEnd && !hasAfterNeighbor,
  }
}

export interface WorldTimelineBarProperties {
  className?: string
  disabled?: boolean
  grain?: NavigableTimeGrain
  maximumYear: number
  minimumYear: number
  // The worldwide eras under the track (an "Eras" menu where the bar is narrow). Choosing one
  // changes only the year: never the camera, never the selection.
  moments: readonly FeaturedMoment[]
  offsetMs?: number
  onLeaveFineTime?: () => void
  onSelectMoment: (moment: FeaturedMoment) => void
  onTogglePlay: () => void
  onYearChange: (year: number, offsetMs?: number) => void
  // While a realm is followed: the years its border maps begin, which the slider, the arrow keys
  // and the steps beside Play move between, the realm's name, and the way to stop.
  snapYears?: readonly number[] | null
  followLabel?: string | null
  onStopFollow?: () => void
  // While Reign Mode is active: clamps the slider linearly across [startYear, endYear] in
  // 'reign' scope with snapshot ticks and a one-click [ Reign | World ] scope toggle.
  reignRange?: WorldTimelineReignRange | null
  playing: boolean
  year: number
  yearLabel: string
}

// The atlas's one time control, floating along the bottom of the map: play through history,
// type a year into the year itself ("450 BCE", Enter goes there, Escape keeps the year), or
// drag the nonlinear slider. Keyboard stepping uses era-aware strides in year mode (Page Up
// and Page Down take four) and the local grain while a finer moment is followed.
export function WorldTimelineBar({
  className,
  disabled = false,
  grain = 'year',
  maximumYear,
  minimumYear,
  moments,
  offsetMs = 0,
  onLeaveFineTime,
  onSelectMoment,
  onTogglePlay,
  onYearChange,
  snapYears = null,
  followLabel = null,
  onStopFollow,
  reignRange = null,
  playing,
  year,
  yearLabel,
}: WorldTimelineBarProperties) {
  const navigable = navigableTimeGrain(grain)
  const fine = isSubYearGrain(navigable)
  const hasReignRange = !fine && reignRange !== null
  const inReignScope = hasReignRange && reignRange.scope === 'reign'
  const inWorldReignScope = hasReignRange && reignRange.scope === 'world'
  const reignLo = reignRange ? Math.min(reignRange.startYear, reignRange.endYear) : minimumYear
  const reignHi = reignRange ? Math.max(reignRange.startYear, reignRange.endYear) : maximumYear
  const singleYearReign = inReignScope && reignLo === reignHi
  const reignSnapshotSteps: readonly WorldTimelineReignSnapshotStep[] = inReignScope
    ? reignRange.snapshotSteps && reignRange.snapshotSteps.length > 0
      ? reignRange.snapshotSteps
      : (reignRange.snapshotYears ?? []).length > 0
        ? [...new Set((reignRange.snapshotYears ?? []).map((value) => Math.min(reignHi, Math.max(reignLo, value))))]
            .sort((left, right) => left - right)
            .map((tickYear, index, all) => ({
              id: `tick:${tickYear}`,
              year: tickYear,
              startYear: tickYear,
              endYear: all[index + 1] ?? reignHi,
              clampedStartYear: tickYear,
              clampedEndYear: all[index + 1] ?? reignHi,
              index: index + 1,
              total: all.length,
            }))
        : []
    : []
  const reignShowSteppers = inReignScope && reignTimelineShowsSteppers(reignRange)
  const canPlayReign = !singleYearReign || Boolean(reignRange?.afterNeighbor)

  const sliderMax = fine
    ? fineSliderMax(year, navigable)
    : inReignScope
      ? (singleYearReign ? 1 : reignSliderMax(reignLo, reignHi))
      : TIME_SLIDER_STEPS

  // While the slider is dragged, its thumb and the year readout follow the pointer at once; the
  // map hears the new year at most every DRAG_COMMIT_MS and once more when the drag ends, so
  // redrawing the world never holds the slider back.
  const [draft, setDraft] = useState<{ value: number; year: number; offsetMs: number } | null>(null)
  const pending = useRef<{ year: number; offsetMs: number } | null>(null)
  const commitTimer = useRef<number | null>(null)
  const commit = () => {
    if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
    commitTimer.current = null
    const next = pending.current
    pending.current = null
    if (next) startTransition(() => onYearChange(next.year, next.offsetMs))
  }
  const scheduleCommit = (next: { year: number; offsetMs: number }) => {
    pending.current = next
    if (commitTimer.current === null) commitTimer.current = window.setTimeout(commit, DRAG_COMMIT_MS)
  }
  const endDrag = () => commit()
  // The draft gives way once the map's year has caught up with it (or moved on by itself).
  useEffect(() => {
    if (pending.current === null) setDraft(null)
  }, [year, offsetMs, reignLo, reignHi, reignRange?.scope])
  useEffect(() => () => {
    if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
  }, [])

  const sliderValue = draft?.value ?? (fine
    ? offsetMsToFineSlider(year, offsetMs, navigable)
    : inReignScope
      ? (singleYearReign ? 0 : reignYearToSliderPosition(year, reignLo, reignHi))
      : yearToSliderPosition(year, minimumYear, maximumYear))
  const shownYearLabel = draft && !fine ? formatHistoricalYear(draft.year) : yearLabel
  const stepDescription = fine
    ? `Arrow keys move by one ${navigable}; Page Up and Page Down move by four.`
    : inReignScope
      ? 'Arrow keys move by one year within this reign; Page Up and Page Down move by five years.'
      : 'Arrow keys move by the era stride; Page Up and Page Down move four strides. Deep time uses larger steps.'
  const activeMoment = !inReignScope ? moments.find((moment) => moment.year === year && !fine) ?? null : null
  const erasId = useId()
  const stepId = useId()

  const shownYear = draft && !fine ? draft.year : year
  const activeReignStepIndex = inReignScope ? resolveActiveReignStepIndex(reignSnapshotSteps, shownYear) : -1
  const reignPrevAction = inReignScope
    ? resolveReignTimelineStepAction('before', year, reignSnapshotSteps, reignRange.beforeNeighbor)
    : null
  const reignNextAction = inReignScope
    ? resolveReignTimelineStepAction('after', year, reignSnapshotSteps, reignRange.afterNeighbor)
    : null

  // The year under the pointer, shown above the track while hovering it, plus direct step-dot tooltips.
  const [hover, setHover] = useState<{ x: number; label: string } | null>(null)
  const [stepHover, setStepHover] = useState<{ x: number; label: string } | null>(null)
  useEffect(() => {
    setHover(null)
    setStepHover(null)
  }, [reignLo, reignHi, reignRange?.scope, reignRange?.label])
  const handlePointerMove = (event: PointerEvent<HTMLInputElement>) => {
    if (fine || disabled || singleYearReign) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const inset = Math.min(8, rect.width / 4)
    const usable = Math.max(1, rect.width - inset * 2)
    const share = Math.min(1, Math.max(0, (event.clientX - rect.left - inset) / usable))
    const hovered = inReignScope
      ? sliderPositionToReignYear(Math.round(share * sliderMax), reignLo, reignHi)
      : sliderPositionToYear(Math.round(share * TIME_SLIDER_STEPS), minimumYear, maximumYear)
    let label = formatHistoricalYear(hovered)
    if (inReignScope && reignSnapshotSteps.length > 0) {
      const hoveredStepIndex = resolveActiveReignStepIndex(reignSnapshotSteps, hovered)
      const hoveredStep = hoveredStepIndex >= 0 ? reignSnapshotSteps[hoveredStepIndex] : null
      if (hoveredStep) {
        if (hovered === hoveredStep.year) {
          label = formatReignSnapshotStepTooltip(hoveredStep)
        } else {
          const areaPart = typeof hoveredStep.areaSqKm === 'number' && Number.isFinite(hoveredStep.areaSqKm) && hoveredStep.areaSqKm > 0
            ? `${Math.round(hoveredStep.areaSqKm).toLocaleString('en-US')} km²`
            : null
          label = [label, `Border map ${hoveredStep.index} of ${hoveredStep.total}`, areaPart].filter(Boolean).join(' · ')
        }
      }
    }
    setHover({ x: share * 100, label })
  }

  const clampYear = (candidate: number) => Math.min(maximumYear, Math.max(minimumYear, candidate))
  const clampReignYear = (candidate: number) => Math.min(reignHi, Math.max(reignLo, candidate))
  const snapping = !fine && !inReignScope && snapYears !== null && snapYears.length > 0
  const nearestSnap = (candidate: number) => snapYears!.reduce((best, value) => Math.abs(value - candidate) < Math.abs(best - candidate) ? value : best, snapYears![0])
  const showSnapshotSteppers = snapping || reignShowSteppers
  const runReignStepAction = (action: ReignTimelineStepAction) => {
    if (!action) return
    if (action.kind === 'snapshot') {
      if (reignRange?.onSelectSnapshotStep) reignRange.onSelectSnapshotStep(action.step)
      else onYearChange(action.step.year, 0)
      return
    }
    reignRange?.onStepNeighbor?.(action.direction, action.edge)
  }

  const handleSliderKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (fine) {
      let steps = 0
      if (event.key === 'ArrowLeft') steps = -1
      else if (event.key === 'ArrowRight') steps = 1
      else if (event.key === 'PageDown') steps = -4
      else if (event.key === 'PageUp') steps = 4
      if (steps === 0) return
      event.preventDefault()
      const next = addInstant(year, offsetMs, steps * stepMsForGrain(navigable, year, offsetMs), minimumYear, maximumYear)
      onYearChange(next.year, next.offsetMs)
      return
    }
    if (inReignScope) {
      let delta = 0
      if (event.key === 'ArrowLeft') delta = -1
      else if (event.key === 'ArrowRight') delta = 1
      else if (event.key === 'PageDown') delta = -5
      else if (event.key === 'PageUp') delta = 5
      if (delta === 0) return
      event.preventDefault()
      if (delta > 0 && year >= reignHi && reignRange.afterNeighbor) {
        reignRange.onStepNeighbor?.('after', 'start')
        return
      }
      if (delta < 0 && year <= reignLo && reignRange.beforeNeighbor) {
        reignRange.onStepNeighbor?.('before', 'end')
        return
      }
      if (singleYearReign) return
      onYearChange(clampReignYear(year + delta), 0)
      return
    }
    if (snapping) {
      const later = event.key === 'ArrowRight' || event.key === 'PageUp'
      const earlier = event.key === 'ArrowLeft' || event.key === 'PageDown'
      if (!later && !earlier) return
      event.preventDefault()
      const target = later ? snapYears!.find((value) => value > year) : [...snapYears!].reverse().find((value) => value < year)
      if (target !== undefined) onYearChange(target, 0)
      return
    }
    const stride = eraStepForYear(year)
    let delta = 0
    if (event.key === 'ArrowLeft') delta = -stride
    else if (event.key === 'ArrowRight') delta = stride
    else if (event.key === 'PageDown') delta = -stride * 4
    else if (event.key === 'PageUp') delta = stride * 4
    if (delta === 0) return
    event.preventDefault()
    onYearChange(clampYear(year + delta), 0)
  }

  const worldReignBand = inWorldReignScope
    ? worldTrackReignBand(reignLo, reignHi, minimumYear, maximumYear)
    : null
  const reignCaption = inReignScope && reignRange ? formatReignTimelineCaption(reignRange) : null
  const activeTooltip = stepHover ?? hover
  const prevButtonLabel = inReignScope ? (reignPrevAction?.label ?? 'Earlier border map') : 'Earlier border map'
  const nextButtonLabel = inReignScope ? (reignNextAction?.label ?? 'Later border map') : 'Later border map'
  const prevButtonDisabled = disabled || (inReignScope ? reignPrevAction === null : !snapYears?.some((value) => value < year))
  const nextButtonDisabled = disabled || (inReignScope ? reignNextAction === null : !snapYears?.some((value) => value > year))

  return (
    <section
      aria-label="Time"
      data-timeline-scope={hasReignRange ? reignRange.scope : 'world'}
      className={mergeClassNames(
        'atlas-timeline-bar @container rounded-xl bg-study-base/94 px-1.5 py-1 shadow-lg inset-ring inset-ring-study-ink/10 backdrop-blur',
        className,
      )}
    >
      {/* On a narrow bar, following a realm or clamping to a reign puts the track on its own line under the controls. */}
      <div className={mergeClassNames('flex min-w-0 items-center gap-1.5 @max-[19.5rem]:flex-wrap @lg:gap-2.5', (snapping || hasReignRange) && 'flex-wrap @xl:flex-nowrap')}>
        {/* The time controls: Play and the year, with optional earlier/later border map steps. */}
        <div className="grid shrink-0 gap-0.5">
          <div className="flex items-center gap-1.5 @lg:gap-2.5">
            <div className="flex shrink-0 items-center gap-0.5">
              {showSnapshotSteppers ? (
                <IconButton
                  label={prevButtonLabel}
                  title={prevButtonLabel}
                  data-timeline-step="prev"
                  disabled={prevButtonDisabled}
                  onClick={() => {
                    if (inReignScope) {
                      runReignStepAction(reignPrevAction)
                      return
                    }
                    const target = [...(snapYears ?? [])].reverse().find((value) => value < year)
                    if (target !== undefined) onYearChange(target, 0)
                  }}
                  className="atlas-timeline-btn shrink-0"
                >
                  <ChevronLeftIcon aria-hidden="true" className="size-4" />
                </IconButton>
              ) : null}
              <IconButton
                label={playing
                  ? 'Pause'
                  : inReignScope
                    ? (reignRange.afterNeighbor ? 'Play through reigns' : 'Play through this reign')
                    : snapping
                      ? 'Play through its border maps'
                      : 'Play through history'}
                title={playing
                  ? 'Pause'
                  : inReignScope
                    ? (reignRange.afterNeighbor ? 'Play through reigns' : 'Play through this reign')
                    : undefined}
                selected={playing}
                disabled={disabled || (inReignScope ? !canPlayReign : false)}
                onClick={onTogglePlay}
                className="atlas-timeline-btn shrink-0"
              >
                {playing ? <PauseIcon aria-hidden="true" className="size-4" /> : <PlayIcon aria-hidden="true" className="size-4" />}
              </IconButton>
              {showSnapshotSteppers ? (
                <IconButton
                  label={nextButtonLabel}
                  title={nextButtonLabel}
                  data-timeline-step="next"
                  disabled={nextButtonDisabled}
                  onClick={() => {
                    if (inReignScope) {
                      runReignStepAction(reignNextAction)
                      return
                    }
                    const target = (snapYears ?? []).find((value) => value > year)
                    if (target !== undefined) onYearChange(target, 0)
                  }}
                  className="atlas-timeline-btn shrink-0"
                >
                  <ChevronRightIcon aria-hidden="true" className="size-4" />
                </IconButton>
              ) : null}
            </div>
            <YearField
              disabled={disabled}
              maximumYear={maximumYear}
              minimumYear={minimumYear}
              onYearChange={(next) => {
                const clamped = clampYear(next)
                if (inReignScope && (clamped < reignLo || clamped > reignHi)) {
                  reignRange.onScopeChange('world')
                }
                onYearChange(clamped, 0)
              }}
              yearLabel={shownYearLabel}
            />
          </div>
          {!inReignScope && followLabel ? (
            // What is followed, which border map is shown, and the way to stop; as wide as the
            // controls above it and never wider, so the track keeps its room.
            <div className="flex w-0 min-w-full items-center gap-1 pl-1.5 text-style-meta text-study-text">
              <span className="min-w-0 truncate" data-quick-hover={`Following ${followLabel}`}><span className="sr-only">Following </span>{followLabel}</span>
              {snapping ? (
                <span className="shrink-0 tabular-nums text-study-muted">· {snapYears!.filter((value) => value <= year).length} of {snapYears!.length}</span>
              ) : null}
              {onStopFollow ? (
                <button
                  type="button"
                  onClick={onStopFollow}
                  aria-label="Stop following"
                  data-quick-hover="Stop following"
                  className="grid size-5 shrink-0 place-items-center rounded text-study-muted hover:bg-study-overlay hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
                >
                  <XMarkIcon aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* The slider track, tick marks / reign band, and reign endpoints or era labels */}
        <div className={mergeClassNames('relative grid min-w-0 flex-1 gap-0.5 py-1', (snapping || hasReignRange) && 'basis-full @xl:basis-0')}>
          {activeTooltip ? (
            <span
              role="tooltip"
              data-reign-step-tooltip="true"
              style={
                activeTooltip.x <= 15
                  ? { left: '0px' }
                  : activeTooltip.x >= 85
                    ? { right: '0px' }
                    : { left: `${activeTooltip.x}%` }
              }
              className={mergeClassNames(
                'pointer-events-none absolute -top-7 z-20 max-w-full truncate rounded-md bg-study-elevated px-2 py-0.5 text-style-meta whitespace-nowrap text-study-ink shadow-md inset-ring inset-ring-study-ink/15',
                activeTooltip.x > 15 && activeTooltip.x < 85 && '-translate-x-1/2',
              )}
            >
              {activeTooltip.label}
            </span>
          ) : null}
          {inReignScope && reignSnapshotSteps.length > 0 ? (
            // Clearly visible, clickable border-map step markers aligned to the slider thumb travel (mx-2)
            // so even the first (0%) and last (100%) border maps never hide under the thumb or clip at edges.
            <div
              role="group"
              aria-label="Border map steps in this reign"
              data-reign-snapshot-ticks="true"
              className="relative mx-2 h-3.5"
            >
              {reignSnapshotSteps.map((step, index) => {
                const percent = reignYearToTrackPercent(step.year, reignLo, reignHi)
                const isActive = index === activeReignStepIndex
                const tooltip = formatReignSnapshotStepTooltip(step)
                return (
                  <button
                    key={`${step.id}:${step.year}:${index}`}
                    type="button"
                    data-reign-snapshot-step={step.index}
                    data-reign-snapshot-year={step.year}
                    aria-label={tooltip}
                    aria-pressed={isActive}
                    title={tooltip}
                    style={{ left: `${percent}%` }}
                    onClick={() => {
                      if (reignRange?.onSelectSnapshotStep) reignRange.onSelectSnapshotStep(step)
                      else onYearChange(step.year, 0)
                    }}
                    onPointerEnter={() => setStepHover({ x: percent, label: tooltip })}
                    onPointerLeave={() => setStepHover(null)}
                    onFocus={() => setStepHover({ x: percent, label: tooltip })}
                    onBlur={() => setStepHover(null)}
                    className="group pointer-events-auto absolute top-1/2 z-10 flex size-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-study-accent"
                  >
                    <span
                      className={mergeClassNames(
                        'block rounded-full transition-transform duration-150 group-hover:scale-125',
                        isActive
                          ? 'size-2.5 bg-study-accent ring-2 ring-study-base shadow-xs'
                          : 'size-2 bg-study-base ring-2 ring-study-accent group-hover:bg-study-accent-soft',
                      )}
                    />
                  </button>
                )
              })}
            </div>
          ) : null}
          <div className="relative">
            {snapping ? (
              // The followed realm's border maps, marked along the track.
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 h-8">
                {snapYears!.map((value) => (
                  <span key={value} style={{ left: `${(yearToSliderPosition(value, minimumYear, maximumYear) / TIME_SLIDER_STEPS) * 100}%` }} className="absolute top-1.5 h-5 w-0.5 -translate-x-1/2 rounded-full bg-study-accent/60" />
                ))}
              </div>
            ) : null}
            {inReignScope && reignSnapshotSteps.length > 0 ? (
              // Vertical tick stems aligned with thumb travel (inset-x-2) connecting each step dot to the track.
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 h-6">
                {reignSnapshotSteps.map((step, index) => (
                  <span
                    key={`${step.id}:stem:${index}`}
                    style={{ left: `${reignYearToTrackPercent(step.year, reignLo, reignHi)}%` }}
                    className={mergeClassNames(
                      'absolute top-0.5 h-5 w-0.5 -translate-x-1/2 rounded-full',
                      index === activeReignStepIndex ? 'bg-study-accent' : 'bg-study-accent/65',
                    )}
                  />
                ))}
              </div>
            ) : null}
            {worldReignBand ? (
              // Highlighted reign window on the 12,000-year world track when zoomed out to World scope.
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 h-8">
                <span
                  data-reign-world-band="true"
                  style={{ left: `${worldReignBand.leftPercent}%`, width: `${worldReignBand.widthPercent}%` }}
                  className="absolute top-2.5 h-3 min-w-1.5 rounded-full bg-study-accent/40 inset-ring inset-ring-study-accent/60"
                />
              </div>
            ) : null}
            <input
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setHover(null)}
              type="range"
              min={0}
              max={sliderMax}
              step={1}
              value={sliderValue}
              disabled={disabled || singleYearReign}
              aria-label={fine ? `Selected ${navigable}` : inReignScope ? 'Year in reign' : 'Selected year'}
              aria-valuetext={shownYearLabel}
              aria-describedby={stepId}
              onChange={(event) => {
                const value = Number(event.target.value)
                const next = fine
                  ? { year, offsetMs: fineSliderToOffsetMs(year, value, navigable) }
                  : inReignScope
                    ? { year: sliderPositionToReignYear(value, reignLo, reignHi), offsetMs: 0 }
                    : {
                        year: snapping
                          ? nearestSnap(clampYear(sliderPositionToYear(value, minimumYear, maximumYear)))
                          : clampYear(sliderPositionToYear(value, minimumYear, maximumYear)),
                        offsetMs: 0,
                      }
                setDraft({ value, ...next })
                scheduleCommit(next)
              }}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyUp={endDrag}
              onBlur={endDrag}
              onKeyDown={handleSliderKeyDown}
              className={mergeClassNames(
                'atlas-timeline-slider relative z-10 w-full min-w-20 cursor-pointer accent-study-accent disabled:cursor-not-allowed disabled:opacity-50',
                inReignScope && reignSnapshotSteps.length > 0 ? 'h-6' : 'h-8',
              )}
            />
          </div>
          {inReignScope ? (
            <div data-reign-timeline-footer="true" className="flex min-w-0 items-center justify-between gap-2 px-0.5 text-[0.6875rem] leading-tight text-study-muted">
              <span className="shrink-0 font-medium tabular-nums text-study-text">{formatHistoricalYear(reignLo)}</span>
              <span className="min-w-0 truncate text-center tabular-nums">
                {[reignRange.label, reignCaption].filter(Boolean).join(' · ')}
              </span>
              <span className="shrink-0 font-medium tabular-nums text-study-text">{formatHistoricalYear(reignHi)}</span>
            </div>
          ) : (
            <div role="group" aria-label="Eras" className="atlas-timeline-eras-strip relative hidden h-7 @[60rem]:block">
              {moments.map((moment, index) => {
                const active = moment.id === activeMoment?.id
                // Each label sits where its year is on the track.
                const share = yearToSliderPosition(moment.year, minimumYear, maximumYear) / TIME_SLIDER_STEPS
                return (
                  <button
                    key={moment.id}
                    style={{ left: `${share * 100}%` }}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    aria-label={`${moment.label}, ${formatHistoricalYear(moment.year)}`}
                    onClick={() => onSelectMoment(moment)}
                    className={mergeClassNames(
                      'absolute top-0 min-h-7 rounded-md px-0.5 py-0.5 text-[0.6875rem] leading-tight whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-study-accent disabled:cursor-not-allowed disabled:text-study-dim',
                      // Each label centres on its year; the first starts there and the last ends there.
                      index === 0 ? '' : index === moments.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
                      active ? 'font-medium text-study-accent-text' : 'text-study-muted hover:bg-study-ink/5 hover:text-study-ink',
                    )}
                  >
                    {moment.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Compact [ Reign | World ] scope toggle when Reign Mode is active */}
        {hasReignRange ? (
          <div
            role="group"
            aria-label="Timeline scope"
            data-reign-scope-toggle="true"
            className="inline-flex shrink-0 items-center rounded-full bg-study-surface p-0.5 inset-ring inset-ring-study-ink/12 @max-[19.5rem]:ml-auto"
          >
            <button
              type="button"
              aria-pressed={reignRange.scope === 'reign'}
              disabled={disabled}
              onClick={() => { if (reignRange.scope !== 'reign') reignRange.onScopeChange('reign') }}
              className={mergeClassNames(
                'min-h-7 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                reignRange.scope === 'reign'
                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                  : 'text-study-muted hover:text-study-ink',
              )}
            >
              Reign
            </button>
            <button
              type="button"
              aria-pressed={reignRange.scope === 'world'}
              disabled={disabled}
              onClick={() => { if (reignRange.scope !== 'world') reignRange.onScopeChange('world') }}
              className={mergeClassNames(
                'min-h-7 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                reignRange.scope === 'world'
                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/25'
                  : 'text-study-muted hover:text-study-ink',
              )}
            >
              World
            </button>
          </div>
        ) : null}

        <label htmlFor={erasId} className="sr-only">Eras</label>
        <select
          id={erasId}
          value={activeMoment?.id ?? ''}
          disabled={disabled}
          onChange={(event) => {
            const moment = moments.find((candidate) => candidate.id === event.target.value)
            if (moment) onSelectMoment(moment)
          }}
          // Following a realm or clamped to a reign, its border maps take the place of the eras.
          className={mergeClassNames('atlas-timeline-eras-select min-h-9 w-[7.25rem] shrink-0 truncate rounded-lg bg-study-surface/95 px-2 text-xs font-medium text-study-ink inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-study-accent @max-[19.5rem]:ml-auto @lg:w-44 @[60rem]:hidden', (snapping || inReignScope) && 'hidden')}
        >
          <option value="" disabled>Eras</option>
          {moments.map((moment) => (
            <option key={moment.id} value={moment.id}>{moment.label} · {formatHistoricalYear(moment.year)}</option>
          ))}
        </select>
        {fine && onLeaveFineTime ? (
          <Button size="compact" tone="secondary" disabled={disabled} onClick={onLeaveFineTime} className="shrink-0">
            Back to the year
          </Button>
        ) : null}
      </div>
      <p id={stepId} className="sr-only">{stepDescription}</p>
    </section>
  )
}

// The year itself, editable: focus it and type "450 BCE" or "1200", Enter goes there and
// Escape keeps the year shown. A year the atlas does not cover, or text that is not a year,
// gets a short message under the field instead of a jump.
function YearField({ disabled, maximumYear, minimumYear, onYearChange, yearLabel }: {
  disabled: boolean
  maximumYear: number
  minimumYear: number
  onYearChange: (year: number) => void
  yearLabel: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [problem, setProblem] = useState<'invalid' | 'out-of-range' | null>(null)
  const hintId = useId()
  const problemId = useId()
  const value = draft ?? yearLabel
  const width = Math.min(22, Math.max(6, value.length))

  const apply = () => {
    if (draft === null || draft.trim() === '' || draft.trim() === yearLabel) {
      setDraft(null)
      setProblem(null)
      return
    }
    const parsed = parseHistoricalYearEntry(draft)
    if (parsed.kind !== 'ok') {
      setProblem(parsed.kind)
      return
    }
    setProblem(null)
    setDraft(null)
    onYearChange(parsed.year)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      apply()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      setProblem(null)
      event.currentTarget.blur()
    }
  }

  return (
    <div className="relative shrink-0">
      <input
        type="text"
        value={value}
        disabled={disabled}
        aria-label="Year"
        aria-describedby={problem ? `${problemId} ${hintId}` : hintId}
        aria-invalid={problem !== null || undefined}
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => {
          setDraft(yearLabel)
          const field = event.currentTarget
          window.requestAnimationFrame(() => field.select())
        }}
        onChange={(event) => {
          setDraft(event.target.value)
          if (problem) setProblem(null)
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          setDraft(null)
          setProblem(null)
        }}
        // The field is border-box, so its horizontal padding (px-2) comes on top of the text.
        style={{ width: `calc(${width}ch + 1rem)` }}
        className="atlas-timeline-year min-h-9 rounded-lg bg-transparent px-2 text-style-body font-medium text-study-ink tabular-nums hover:bg-study-ink/5 focus:bg-study-surface focus:outline-2 focus:-outline-offset-1 focus:outline-study-accent disabled:text-study-dim"
      />
      <span id={hintId} className="sr-only">Type a year such as 450 BCE and press Enter to go there.</span>
      {problem ? (
        <p
          id={problemId}
          role="status"
          className="absolute bottom-full left-0 mb-2 w-max max-w-64 rounded-md bg-study-overlay px-2.5 py-1.5 text-style-meta text-pretty text-study-warning-text shadow-md inset-ring inset-ring-study-ink/10"
        >
          {problem === 'out-of-range'
            ? `The atlas covers ${formatHistoricalYear(minimumYear)} to ${formatHistoricalYear(maximumYear)}.`
            : 'Years look like 450 BCE or 1200.'}
        </p>
      ) : null}
    </div>
  )
}

export { formatInstantReadout }
