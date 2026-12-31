import { BookOpenIcon, InformationCircleIcon, ShareIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useMemo } from 'react'

import type { BookPersonRef, LineageDate, ReignContext, ReignNearestSnapshot, ReignNeighbor, ReignRealmSnapshot } from '../../../domain/lineage'
import { HouseMark } from '../../lineage/HouseMark'
import { mergeClassNames } from '../../merge-class-names'
import { Button, IconButton } from '../../primitives'
import type { ReignMapPin } from './WorldMap'
import { formatHistoricalYear, maximumWorldYear } from './year-format'

// Deterministic dynasty mark index so a house keeps the same warm editorial color and shape
// between ReignLensBar, ReignInspector, and Lineage.
export function houseColorIndex(houseName: string): number {
  let hash = 0x811c9dc5
  const normalized = houseName.trim().toLowerCase()
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

// Compact historical span: "1610–1643 CE", "27 BCE–14 CE", "924 CE", "from 1991 CE", "until 44 BCE".
export function formatCompactReignSpan(start?: LineageDate, end?: LineageDate): string | null {
  if (start && end) {
    if (start.year === end.year) return formatHistoricalYear(start.year)
    const startText = formatHistoricalYear(start.year)
    const endText = formatHistoricalYear(end.year)
    const startSpace = startText.lastIndexOf(' ')
    const endSpace = endText.lastIndexOf(' ')
    if (startSpace > 0 && endSpace > 0 && startText.slice(startSpace) === endText.slice(endSpace)) {
      return `${startText.slice(0, startSpace)}–${endText}`
    }
    return `${startText}–${endText}`
  }
  if (start) return `from ${formatHistoricalYear(start.year)}`
  if (end) return `until ${formatHistoricalYear(end.year)}`
  return null
}

// Micro-caption reign years for compact prev/next steppers: "840–855", "877–879", "924 CE",
// "27 BCE–14 CE", "49–44 BCE", "from 1991", "until 44 BCE". Drops redundant "CE" on CE spans
// while always preserving "BCE" so ancient dates never look ambiguous.
export function formatStepperYears(start?: LineageDate, end?: LineageDate): string | null {
  if (start && end) {
    if (start.year > 0 && end.year > 0) {
      return start.year === end.year ? formatHistoricalYear(start.year) : `${start.year}–${end.year}`
    }
    return formatCompactReignSpan(start, end)
  }
  if (start) return start.year > 0 ? `from ${start.year}` : `from ${formatHistoricalYear(start.year)}`
  if (end) return end.year > 0 ? `until ${end.year}` : `until ${formatHistoricalYear(end.year)}`
  return null
}

// Compact year label beside the dashed compare icon: "855", "1610", or "27 BCE" for BCE years.
export function formatCompareYearCompact(internalYear: number): string {
  if (!Number.isSafeInteger(internalYear)) return ''
  if (internalYear <= 0) return formatHistoricalYear(internalYear)
  return String(internalYear)
}

// Life span line for ReignInspector: "1601–1643 CE", "Born 1937 CE", "Died 933 CE".
export function formatLifeSpan(born?: LineageDate, died?: LineageDate): string | null {
  if (born && died) return formatCompactReignSpan(born, died)
  if (born) return `Born ${formatHistoricalYear(born.year)}`
  if (died) return `Died ${formatHistoricalYear(died.year)}`
  return null
}

// Chronological reign interval [startYear, endYear] for timeline clamping and snapshot tick placement.
export function resolveReignBounds(
  reign: Pick<ReignContext, 'reign' | 'realm'>,
  fallbackMaxYear: number = maximumWorldYear(),
): { startYear: number; endYear: number } | null {
  const start = reign.reign.start?.year
  const end = reign.reign.end?.year
  if (typeof start === 'number' && typeof end === 'number') {
    return { startYear: Math.min(start, end), endYear: Math.max(start, end) }
  }
  if (typeof start === 'number') {
    // Open-ended modern reigns (e.g. a reigning monarch with no end date) run to the present year.
    const inferredEnd = start >= 1920 ? Math.max(start, fallbackMaxYear) : (reign.reign.midpoint ?? start)
    return { startYear: Math.min(start, inferredEnd), endYear: Math.max(start, inferredEnd) }
  }
  if (typeof end === 'number') {
    const inferredStart = reign.reign.midpoint ?? end
    return { startYear: Math.min(inferredStart, end), endYear: Math.max(inferredStart, end) }
  }
  if (typeof reign.reign.midpoint === 'number') {
    return { startYear: reign.reign.midpoint, endYear: reign.reign.midpoint }
  }
  if (typeof reign.realm?.initialTarget?.year === 'number') {
    const targetYear = reign.realm.initialTarget.year
    return { startYear: targetYear, endYear: targetYear }
  }
  return null
}

// Initial year when arriving in Reign Mode or stepping to another monarch: always starts at
// Period 1 (the 1st border snapshot / start year of the ruler's reign), never mid-reign.
export function resolveReignInitialYear(
  reign: Pick<ReignContext, 'reign' | 'realm'>,
  fallbackYear?: number,
): number | null {
  const bounds = resolveReignBounds(reign)
  const snapshots = filterSnapshotsForBounds(reign.realm?.snapshots ?? [], bounds)
  if (snapshots.length > 0) {
    const firstStart = snapshots[0].startYear
    return bounds
      ? Math.min(bounds.endYear, Math.max(bounds.startYear, firstStart))
      : firstStart
  }
  if (typeof reign.reign.start?.year === 'number') return reign.reign.start.year
  if (typeof reign.realm?.initialTarget?.year === 'number') return reign.realm.initialTarget.year
  if (typeof reign.reign.midpoint === 'number') return reign.reign.midpoint
  if (typeof reign.reign.end?.year === 'number') return reign.reign.end.year
  return typeof fallbackYear === 'number' ? fallbackYear : null
}

export function sortReignSnapshots(snapshots: readonly ReignRealmSnapshot[]): ReignRealmSnapshot[] {
  return [...snapshots].sort(
    (left, right) => left.startYear - right.startYear || left.endYear - right.endYear || left.id.localeCompare(right.id),
  )
}

// Picks the realm polygon snapshot active at `year`. On abutting boundary years where one border
// version ends and the next begins, prefers the newer snapshot starting at `year`.
export function selectReignSnapshotForYear(
  snapshots: readonly ReignRealmSnapshot[],
  year: number,
  options?: { fallbackNearest?: boolean },
): ReignRealmSnapshot | null {
  if (snapshots.length === 0) return null
  const ordered = sortReignSnapshots(snapshots)
  const covering = ordered.filter((snapshot) => snapshot.startYear <= year && year <= snapshot.endYear)
  if (covering.length > 0) {
    return covering.reduce((best, candidate) => {
      if (candidate.startYear !== best.startYear) return candidate.startYear > best.startYear ? candidate : best
      const candidateSpan = candidate.endYear - candidate.startYear
      const bestSpan = best.endYear - best.startYear
      return candidateSpan < bestSpan ? candidate : best
    })
  }
  if (!options?.fallbackNearest) return null
  return ordered.reduce((best, candidate) => {
    const distance = (snapshot: ReignRealmSnapshot) => (
      year < snapshot.startYear ? snapshot.startYear - year : year > snapshot.endYear ? year - snapshot.endYear : 0
    )
    return distance(candidate) < distance(best) ? candidate : best
  })
}

export interface ReignTimelineSnapshotStep {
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

// Structured border-map steps overlapping [startYear, endYear] so every distinct snapshot gets
// a visible, clickable, tooltip-equipped marker on the reign timeline — even when abutting
// border versions share a boundary year or sit at the exact start/end of the reign.
export function buildReignSnapshotSteps(
  snapshots: readonly ReignRealmSnapshot[],
  startYear: number,
  endYear: number,
): ReignTimelineSnapshotStep[] {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  const overlapping = sortReignSnapshots(snapshots).filter(
    (snapshot) => snapshot.endYear >= lo && snapshot.startYear <= hi,
  )
  const total = overlapping.length
  if (total === 0) return []
  const usedYears = new Set<number>()
  return overlapping.map((snapshot, index) => {
    const clampedStartYear = Math.min(hi, Math.max(lo, snapshot.startYear))
    const clampedEndYear = Math.min(hi, Math.max(lo, snapshot.endYear))
    let stepYear = clampedStartYear
    if (usedYears.has(stepYear)) {
      for (let candidate = clampedStartYear + 1; candidate <= clampedEndYear; candidate += 1) {
        if (!usedYears.has(candidate)) {
          stepYear = candidate
          break
        }
      }
    }
    usedYears.add(stepYear)
    return {
      id: snapshot.id,
      year: stepYear,
      startYear: snapshot.startYear,
      endYear: snapshot.endYear,
      clampedStartYear,
      clampedEndYear,
      name: snapshot.name || undefined,
      areaSqKm: snapshot.areaSqKm,
      index: index + 1,
      total,
    }
  })
}

// Sorted unique tick years inside [startYear, endYear] marking each border snapshot active in the reign.
export function reignSnapshotTickYears(
  snapshots: readonly ReignRealmSnapshot[],
  startYear: number,
  endYear: number,
): number[] {
  const lo = Math.min(startYear, endYear)
  const hi = Math.max(startYear, endYear)
  const ticks = new Set<number>()
  for (const snapshot of sortReignSnapshots(snapshots)) {
    if (snapshot.endYear < lo || snapshot.startYear > hi) continue
    ticks.add(Math.min(hi, Math.max(lo, snapshot.startYear)))
  }
  return [...ticks].sort((left, right) => left - right)
}

export function formatReignAreaDelta(
  firstAreaSqKm: number | null,
  lastAreaSqKm: number | null,
): { deltaSqKm: number; label: string } | null {
  if (typeof firstAreaSqKm !== 'number' || !Number.isFinite(firstAreaSqKm)) return null
  if (typeof lastAreaSqKm !== 'number' || !Number.isFinite(lastAreaSqKm)) return null
  const delta = Math.round(lastAreaSqKm - firstAreaSqKm)
  if (delta === 0) return { deltaSqKm: 0, label: '0 km² change' }
  const sign = delta > 0 ? '+' : '−'
  return { deltaSqKm: delta, label: `${sign}${Math.abs(delta).toLocaleString('en-US')} km²` }
}

export interface ReignSnapshotSummary {
  count: number
  areaDeltaSqKm: number | null
  areaDeltaLabel: string | null
  inspectorSummary: string
  timelineCaption: string
}

export function filterSnapshotsForBounds(
  snapshots: readonly ReignRealmSnapshot[],
  bounds?: { startYear: number; endYear: number } | null,
): ReignRealmSnapshot[] {
  const ordered = sortReignSnapshots(snapshots)
  if (!bounds) return ordered
  const lo = Math.min(bounds.startYear, bounds.endYear)
  const hi = Math.max(bounds.startYear, bounds.endYear)
  const overlapping = ordered.filter((snapshot) => snapshot.endYear >= lo && snapshot.startYear <= hi)
  return overlapping.length > 0 ? overlapping : ordered
}

// Honest border-map summary for both ReignInspector and the reign-scoped timeline bar.
export function formatReignSnapshotSummary(
  snapshots: readonly ReignRealmSnapshot[],
  bounds?: { startYear: number; endYear: number } | null,
  nearestSnapshot?: ReignNearestSnapshot | null,
): ReignSnapshotSummary {
  const ordered = filterSnapshotsForBounds(snapshots, bounds)
  const count = ordered.length
  if (count === 0) {
    if (nearestSnapshot) {
      const yearText = formatHistoricalYear(nearestSnapshot.year)
      const edge = nearestSnapshot.direction === 'after' ? 'Earliest' : 'Latest'
      const verb = nearestSnapshot.direction === 'after' ? 'begin' : 'end'
      return {
        count: 0,
        areaDeltaSqKm: null,
        areaDeltaLabel: null,
        inspectorSummary: `Mapped borders ${verb} in ${yearText} (${nearestSnapshot.name})`,
        timelineCaption: `No border maps in this reign · ${edge}: ${yearText}`,
      }
    }
    return {
      count: 0,
      areaDeltaSqKm: null,
      areaDeltaLabel: null,
      inspectorSummary: 'No border maps recorded for this reign',
      timelineCaption: 'No border maps in this reign',
    }
  }
  if (count === 1) {
    const only = ordered[0]
    const spanText = bounds
      ? formatCompactReignSpan({ year: bounds.startYear }, { year: bounds.endYear })
      : formatCompactReignSpan({ year: only.startYear }, { year: only.endYear })
    const caption = spanText ? `1 border map covers ${spanText}` : '1 border map in this reign'
    return {
      count: 1,
      areaDeltaSqKm: null,
      areaDeltaLabel: null,
      inspectorSummary: caption,
      timelineCaption: caption,
    }
  }
  const delta = formatReignAreaDelta(ordered[0].areaSqKm, ordered[count - 1].areaSqKm)
  const inspectorSummary = delta
    ? `${count} border maps in this reign · ${delta.label}`
    : `${count} border maps in this reign`
  const timelineCaption = delta
    ? `${count} border maps · ${delta.label}`
    : `${count} border maps`
  return {
    count,
    areaDeltaSqKm: delta?.deltaSqKm ?? null,
    areaDeltaLabel: delta?.label ?? null,
    inspectorSummary,
    timelineCaption,
  }
}

// Selects the default book entity when toggling Books ON from ReignLensBar (highest passage count first).
export function primaryReignBook(books: readonly BookPersonRef[]): BookPersonRef | null {
  if (books.length === 0) return null
  return [...books].sort((left, right) => (right.passages ?? 0) - (left.passages ?? 0))[0] ?? books[0]
}

// Builds calm ruler geography markers (capitals, birthplace, deathplace) for WorldMap.
export function buildReignPins(reign: ReignContext): ReignMapPin[] {
  const pins: ReignMapPin[] = []
  for (const capital of reign.realm?.capitals ?? []) {
    if (!Number.isFinite(capital.longitude) || !Number.isFinite(capital.latitude)) continue
    pins.push({
      id: `capital:${capital.id}`,
      kind: 'capital',
      label: capital.name,
      subtitle: reign.realm?.name ? `Capital · ${reign.realm.name}` : 'Capital',
      longitude: capital.longitude,
      latitude: capital.latitude,
    })
  }
  const birthplace = reign.person.birthplace
  if (birthplace?.point && Number.isFinite(birthplace.point[0]) && Number.isFinite(birthplace.point[1])) {
    pins.push({
      id: `birth:${birthplace.id}`,
      kind: 'birth',
      label: birthplace.label,
      subtitle: reign.person.born ? `Born ${formatHistoricalYear(reign.person.born.year)}` : 'Birthplace',
      longitude: birthplace.point[0],
      latitude: birthplace.point[1],
    })
  }
  const deathplace = reign.person.deathplace
  if (deathplace?.point && Number.isFinite(deathplace.point[0]) && Number.isFinite(deathplace.point[1])) {
    pins.push({
      id: `death:${deathplace.id}`,
      kind: 'death',
      label: deathplace.label,
      subtitle: reign.person.died ? `Died ${formatHistoricalYear(reign.person.died.year)}` : 'Deathplace',
      longitude: deathplace.point[0],
      latitude: deathplace.point[1],
    })
  }
  return pins
}

export interface ReignConcurrentRealmBadgeItem {
  id: string
  name: string
  officeLabel?: string
}

export interface ReignLensBarProperties {
  reign: ReignContext | null
  loading: boolean
  error: string | null
  onRetry?: () => void
  detailsOpen: boolean
  onToggleDetails: () => void
  onStepReign: (neighbor: ReignNeighbor) => void
  concurrentRealms?: readonly ReignConcurrentRealmBadgeItem[]
  booksActive: boolean
  activeBookEntityId: string | null
  workTitles?: ReadonlyMap<string, string>
  onToggleBooks: () => void
  onSelectBook?: (entityId: string) => void
  compareStart: boolean
  compareStartYear: number | null
  onToggleCompareStart: () => void
  onOpenLineage?: () => void
  onClose: () => void
}

// Centered floating Reign Lens pill bar at the top of the Atlas canvas, matching CompactJourneyBar's
// calm parchment/light/dark aesthetic so the realm borders and timeline stay unobstructed on arrival.
export function ReignLensBar({
  activeBookEntityId,
  booksActive,
  compareStart,
  compareStartYear,
  concurrentRealms,
  detailsOpen,
  error,
  loading,
  onClose,
  onOpenLineage,
  onRetry,
  onSelectBook,
  onStepReign,
  onToggleBooks,
  onToggleCompareStart,
  onToggleDetails,
  reign,
  workTitles,
}: ReignLensBarProperties) {
  const houseLabel = reign?.person.primaryHouse ?? reign?.person.houses[0]?.label ?? null
  const houseIndex = useMemo(() => (houseLabel ? houseColorIndex(houseLabel) : null), [houseLabel])
  const displayedConcurrentRealms = useMemo<readonly ReignConcurrentRealmBadgeItem[]>(() => {
    if (concurrentRealms !== undefined) return concurrentRealms
    return (reign?.otherRealms ?? []).map((entry) => ({
      id: entry.officeId,
      name: entry.name,
      officeLabel: entry.officeLabel,
    }))
  }, [concurrentRealms, reign?.otherRealms])

  if (loading && !reign) {
    return (
      <div
        role="region"
        aria-label="Reign lens"
        data-reign-lens-bar="true"
        className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-study-base/94 py-1 pr-1.5 pl-3.5 shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur"
      >
        <span role="status" className="text-style-meta text-study-muted">Opening reign…</span>
        <IconButton label="Exit reign mode" title="Exit reign mode" onClick={onClose} className="size-7">
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
    )
  }

  if (error && !reign) {
    return (
      <div
        role="region"
        aria-label="Reign lens"
        data-reign-lens-bar="true"
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-2xl bg-study-base/94 py-1.5 pr-1.5 pl-3.5 shadow-md inset-ring inset-ring-study-danger/25 backdrop-blur sm:rounded-full sm:py-1"
      >
        <span role="alert" className="text-style-meta text-study-danger-text">{error}</span>
        {onRetry ? (
          <Button size="compact" tone="secondary" onClick={onRetry} className="rounded-full">Try again</Button>
        ) : null}
        <IconButton label="Exit reign mode" title="Exit reign mode" onClick={onClose} className="size-7">
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
    )
  }

  if (!reign) return null

  const spanText = formatCompactReignSpan(reign.reign.start, reign.reign.end)
  const subtitle = [reign.office.label, spanText].filter(Boolean).join(' · ')
  const snapshotsCount = reign.realm?.snapshots.length ?? 0
  const canCompare = snapshotsCount >= 2 && compareStartYear !== null
  const compareStartFullYear = canCompare ? formatHistoricalYear(compareStartYear) : null
  const compareStartCompactYear = canCompare ? formatCompareYearCompact(compareStartYear) : null
  const books = reign.books
  const hasBooks = books.length > 0
  const hasBookPicker = booksActive && books.length > 1 && Boolean(onSelectBook)
  const beforeSpan = reign.before ? formatCompactReignSpan(reign.before.start, reign.before.end) : null
  const afterSpan = reign.after ? formatCompactReignSpan(reign.after.start, reign.after.end) : null
  const beforeCaption = reign.before ? formatStepperYears(reign.before.start, reign.before.end) : null
  const afterCaption = reign.after ? formatStepperYears(reign.after.start, reign.after.end) : null
  const concurrentBadgeTooltip = displayedConcurrentRealms.length > 0
    ? `Also ruled: ${displayedConcurrentRealms.map((entry) => (entry.officeLabel ? `${entry.name} (${entry.officeLabel})` : entry.name)).join(', ')}`
    : null

  return (
    <div
      role="region"
      aria-label={`Reign of ${reign.person.label}`}
      data-reign-lens-bar="true"
      className="pointer-events-auto flex min-h-10 max-w-full flex-wrap items-center justify-center gap-x-0.5 gap-y-1 rounded-2xl bg-study-base/94 px-1.5 py-1 shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur @[84rem]:gap-x-1.5 @[84rem]:px-2"
    >
      {/* Active ruler identity: crisp single-row-height block matching [Map | List] and [Layers] */}
      <button
        type="button"
        data-reign-identity="true"
        aria-expanded={detailsOpen}
        onClick={onToggleDetails}
        title={detailsOpen ? `${reign.person.label} — hide reign details` : `${reign.person.label} — show reign details`}
        className={mergeClassNames(
          'flex min-h-8 min-w-0 max-w-full shrink flex-col items-start justify-center rounded-xl px-1.5 py-0 text-left transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
          detailsOpen ? 'bg-study-accent-soft/65 hover:bg-study-accent-soft' : 'hover:bg-study-ink/6',
        )}
      >
        <span className={mergeClassNames(
          'grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 gap-y-0 max-sm:max-w-[14rem]',
          hasBookPicker
            ? 'max-w-[6.5rem] @[72rem]:max-w-[7.5rem] @[84rem]:max-w-[15rem]'
            : 'max-w-[7.5rem] @[72rem]:max-w-[9.75rem] @[84rem]:max-w-[17rem]',
        )}>
          {houseIndex !== null ? (
            <HouseMark index={houseIndex} className="size-3 shrink-0" />
          ) : (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-study-accent" />
          )}
          <span
            data-reign-identity-name="true"
            className="min-w-0 truncate text-[12.5px] font-semibold leading-[1.15] text-study-ink"
          >
            {reign.person.label}
          </span>
          {subtitle ? (
            <span
              data-reign-identity-subtitle="true"
              className="col-start-2 min-w-0 truncate text-[10.5px] leading-[1.15] tabular-nums text-study-muted"
            >
              {subtitle}
            </span>
          ) : null}
        </span>
      </button>

      {/* Quiet multi-realm indicator when this monarch concurrently ruled additional territories */}
      {displayedConcurrentRealms.length > 0 && concurrentBadgeTooltip ? (
        <button
          type="button"
          data-reign-concurrent-badge="true"
          onClick={onToggleDetails}
          title={concurrentBadgeTooltip}
          aria-label={`${concurrentBadgeTooltip}. ${detailsOpen ? 'Hide reign details' : 'Show reign details'}`}
          className="inline-flex h-6 shrink-0 items-center rounded-full bg-study-accent-soft/85 px-2 text-[11px] font-medium leading-none tabular-nums text-study-accent-text inset-ring inset-ring-study-accent/25 transition-colors hover:bg-study-accent-soft focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          +{displayedConcurrentRealms.length} {displayedConcurrentRealms.length === 1 ? 'realm' : 'realms'}
        </button>
      ) : null}

      {/* Predecessor / Successor compact two-line micro-caption steppers */}
      {reign.before || reign.after ? (
        <>
          <span aria-hidden="true" className="hidden h-5 w-px bg-study-ink/12 sm:block" />
          <div role="group" aria-label="Step between reigns" className="flex min-w-0 shrink max-w-full items-stretch gap-0.5 @[72rem]:gap-1">
            {reign.before ? (
              <button
                type="button"
                data-reign-step="before"
                onClick={() => onStepReign(reign.before!)}
                title={beforeSpan ? `Previous ruler: ${reign.before.label} (${beforeSpan})` : `Previous ruler: ${reign.before.label}`}
                aria-label={beforeSpan ? `Previous ruler: ${reign.before.label} (${beforeSpan})` : `Previous ruler: ${reign.before.label}`}
                className={mergeClassNames(
                  'flex min-h-8 min-w-0 flex-col items-start justify-center gap-0 rounded-xl bg-study-surface px-1 py-0 text-left inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:px-1.5 max-sm:max-w-[10rem]',
                  hasBookPicker
                    ? 'max-w-[4rem] @[72rem]:max-w-[4.5rem] @[84rem]:max-w-[11rem]'
                    : 'max-w-[4.25rem] @[72rem]:max-w-[5.75rem] @[84rem]:max-w-[14rem]',
                )}
              >
                <span className="flex max-w-full items-center gap-0.5 truncate text-[10px] leading-[1.15] tabular-nums text-study-muted">
                  <span aria-hidden="true" className="shrink-0">←</span>
                  <span className="truncate">{beforeCaption ?? 'Previous'}</span>
                </span>
                <span className="w-full truncate text-[11px] font-medium leading-[1.15] text-study-ink @[72rem]:text-[11.5px]">
                  {reign.before.label}
                </span>
              </button>
            ) : null}
            {reign.after ? (
              <button
                type="button"
                data-reign-step="after"
                onClick={() => onStepReign(reign.after!)}
                title={afterSpan ? `Next ruler: ${reign.after.label} (${afterSpan})` : `Next ruler: ${reign.after.label}`}
                aria-label={afterSpan ? `Next ruler: ${reign.after.label} (${afterSpan})` : `Next ruler: ${reign.after.label}`}
                className={mergeClassNames(
                  'flex min-h-8 min-w-0 flex-col items-end justify-center gap-0 rounded-xl bg-study-surface px-1 py-0 text-right inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:px-1.5 max-sm:max-w-[10rem]',
                  hasBookPicker
                    ? 'max-w-[4rem] @[72rem]:max-w-[4.5rem] @[84rem]:max-w-[11rem]'
                    : 'max-w-[4.25rem] @[72rem]:max-w-[5.75rem] @[84rem]:max-w-[14rem]',
                )}
              >
                <span className="flex max-w-full items-center gap-0.5 truncate text-[10px] leading-[1.15] tabular-nums text-study-muted">
                  <span className="truncate">{afterCaption ?? 'Next'}</span>
                  <span aria-hidden="true" className="shrink-0">→</span>
                </span>
                <span className="w-full truncate text-[11px] font-medium leading-[1.15] text-study-ink @[72rem]:text-[11.5px]">
                  {reign.after.label}
                </span>
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {/* Compact icon-first map utility controls: Compare, Books, Details, and Exit */}
      <span aria-hidden="true" className="hidden h-5 w-px bg-study-ink/12 sm:block" />
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-0.5">
        {/* Dashed start-of-reign ghost contour toggle (whenever >= 2 snapshots exist) */}
        {canCompare && compareStartFullYear && compareStartCompactYear ? (
          <button
            type="button"
            data-reign-compare-toggle="true"
            aria-pressed={compareStart}
            aria-label={compareStart
              ? `Hide ${compareStartFullYear} border comparison`
              : `Compare with ${compareStartFullYear} borders`}
            title={compareStart
              ? `Hide ${compareStartFullYear} border comparison`
              : `Compare with ${compareStartFullYear} borders`}
            onClick={onToggleCompareStart}
            className={mergeClassNames(
              'inline-flex min-h-7 shrink-0 items-center gap-0.5 rounded-xl px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:gap-1 @[72rem]:text-xs',
              compareStart
                ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30 hover:bg-study-accent/20'
                : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/6 hover:text-study-ink',
            )}
          >
            <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none">
              <rect
                x="2.25"
                y="3.25"
                width="11.5"
                height="9.5"
                rx="2.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="2.5 2"
              />
            </svg>
            <span>{compareStartCompactYear}</span>
          </button>
        ) : null}

        {/* Toggleable Books Overlay (OFF by default; compact book icon + count badge) */}
        {hasBooks ? (
          <div className="flex min-w-0 max-w-full items-center gap-1">
            <button
              type="button"
              data-reign-books-toggle="true"
              aria-pressed={booksActive}
              aria-label={`Toggle book mentions (${books.length})`}
              title={booksActive
                ? `Hide book mentions on map (${books.length})`
                : `Show book mentions on map (${books.length})`}
              onClick={onToggleBooks}
              className={mergeClassNames(
                'inline-flex min-h-7 shrink-0 items-center gap-0.5 rounded-xl px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:gap-1 @[72rem]:text-xs',
                booksActive
                  ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30 hover:bg-study-accent/20'
                  : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/6 hover:text-study-ink',
              )}
            >
              <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
              <span>{books.length}</span>
            </button>
            {hasBookPicker ? (
              <select
                aria-label="Choose book overlay"
                data-reign-book-select="true"
                value={activeBookEntityId ?? books[0].id}
                onChange={(event) => onSelectBook!(event.target.value)}
                className="min-h-7 max-w-[6.75rem] truncate rounded-xl bg-study-surface px-1.5 py-0.5 text-[11px] font-medium text-study-ink inset-ring inset-ring-study-ink/12 focus-visible:outline-2 focus-visible:outline-study-accent @[84rem]:max-w-36 @[84rem]:px-2 @[84rem]:text-xs"
              >
                {books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {workTitles?.get(book.workId) ?? book.workId}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}

        {/* Direct 1-click Lineage link */}
        {onOpenLineage ? (
          <button
            type="button"
            data-reign-lineage-button="true"
            onClick={onOpenLineage}
            title={`Open ${reign.person.label} in Lineage`}
            aria-label={`Open ${reign.person.label} in Lineage`}
            className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-xl bg-study-surface px-1.5 py-0.5 text-[11px] font-medium text-study-text inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:px-2 @[72rem]:text-xs"
          >
            <ShareIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
            <span>Lineage</span>
          </button>
        ) : null}

        {/* Compact icon-only Details toggle & Close button */}
        <button
          type="button"
          aria-label="Reign details"
          aria-pressed={detailsOpen}
          title={detailsOpen ? 'Hide reign details' : 'Reign details'}
          data-reign-details-toggle="true"
          onClick={onToggleDetails}
          className={mergeClassNames(
            'inline-flex size-6.5 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-study-accent @[72rem]:size-7',
            detailsOpen
              ? 'bg-study-accent-soft text-study-accent-text inset-ring inset-ring-study-accent/30 hover:bg-study-accent/20'
              : 'bg-study-surface text-study-text inset-ring inset-ring-study-ink/12 hover:bg-study-ink/6 hover:text-study-ink',
          )}
        >
          <InformationCircleIcon aria-hidden="true" className="size-4 fill-current" />
        </button>
        <IconButton
          label="Exit reign mode"
          title="Exit reign mode"
          data-reign-close="true"
          onClick={onClose}
          className="!size-6.5 rounded-xl @[72rem]:!size-7"
        >
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </IconButton>
      </div>
    </div>
  )
}
