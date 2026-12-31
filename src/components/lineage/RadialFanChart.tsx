import { ViewfinderCircleIcon } from '@heroicons/react/16/solid'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { reignText, type TreeRecord } from '../../domain/lineage-graph'
import {
  buildRadialFanLayout,
  missingRadialFanIds,
  type RadialFanSector,
} from '../../domain/lineage-hourglass'
import { mergeClassNames } from '../merge-class-names'
import { HouseMark, houseColour } from './HouseMark'
import { SexBadge } from './SexBadge'
import { useLineageWorld } from './calendar-context'
import { recordLife } from './record-life'

const GENERATION_CHOICES = [4, 5, 6, 7] as const
const DEFAULT_FAN_GENERATIONS = 5

export interface RadialFanChartProperties {
  records: ReadonlyMap<string, TreeRecord>
  focalId: string
  selected: string | null
  onSelect: (id: string | null) => void
  onPivot: (personId: string) => void
  onEnsurePeople?: (ids: readonly string[]) => Promise<void> | void
  markOf: ReadonlyMap<string, number>
  litHouse: string | null
  generations?: number
  onGenerationsChange?: (generations: number) => void
  initialGenerations?: number
  busy?: boolean
  className?: string
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function splitTwoLines(label: string, maxPerLine: number): string[] {
  if (label.length <= maxPerLine) return [label]
  const words = label.split(/\s+/u).filter(Boolean)
  if (words.length <= 1) return [truncate(label, maxPerLine)]
  let first = ''
  let index = 0
  while (index < words.length) {
    const next = first ? `${first} ${words[index]}` : words[index]
    if (next.length > maxPerLine && first) break
    first = next
    index += 1
  }
  const rest = words.slice(index).join(' ')
  if (!rest) return [truncate(first, maxPerLine)]
  return [truncate(first, maxPerLine), truncate(rest, maxPerLine)]
}

function sectorLines(label: string, generation: number, maxGenerations: number): { lines: string[]; fontSize: number } | null {
  if (generation === 0) return { lines: splitTwoLines(label, 16), fontSize: 12.5 }
  if (generation === 1) return { lines: splitTwoLines(label, 20), fontSize: 11.5 }
  if (generation === 2) return { lines: splitTwoLines(label, 15), fontSize: 10.5 }
  if (generation === 3) return { lines: splitTwoLines(label, 12), fontSize: 9 }
  if (generation === 4) return { lines: [truncate(label, 10)], fontSize: 8.2 }
  if (generation === 5) return { lines: [truncate(label, 8)], fontSize: 7 }
  if (generation === 6 && maxGenerations <= 6) return { lines: [truncate(label, 6)], fontSize: 5.8 }
  return null
}

function sectorFill(sector: RadialFanSector, mark: number | null, isFocal: boolean): string {
  if (!sector.person) {
    return 'color-mix(in srgb, var(--color-study-ink) 3%, var(--color-study-base))'
  }
  if (isFocal) {
    return mark !== null
      ? `color-mix(in srgb, ${houseColour(mark)} 22%, var(--color-study-accent-soft))`
      : 'var(--color-study-accent-soft)'
  }
  if (mark !== null) {
    const strength = sector.generation <= 1 ? 24 : sector.generation === 2 ? 20 : sector.generation === 3 ? 17 : 14
    return `color-mix(in srgb, ${houseColour(mark)} ${strength}%, var(--color-study-surface))`
  }
  return 'var(--color-study-elevated)'
}

function duplicateDotPos(sector: RadialFanSector): { x: number; y: number; r: number } {
  const midAngle = (sector.startAngle + sector.endAngle) / 2
  const rPos = sector.outerRadius - (sector.generation >= 5 ? 6 : 8)
  return {
    x: Math.round(rPos * Math.cos(midAngle) * 100) / 100,
    y: Math.round(rPos * Math.sin(midAngle) * 100) / 100,
    r: sector.generation >= 6 ? 2.1 : sector.generation >= 5 ? 2.6 : 3.4,
  }
}

export function RadialFanChart({
  records,
  focalId,
  selected,
  onSelect,
  onPivot,
  onEnsurePeople,
  markOf,
  litHouse,
  generations: controlledGenerations,
  onGenerationsChange,
  initialGenerations = DEFAULT_FAN_GENERATIONS,
  busy = false,
  className,
}: RadialFanChartProperties) {
  const prefersReducedMotion = useReducedMotion()
  const [internalGenerations, setInternalGenerations] = useState(() =>
    Math.max(4, Math.min(7, Math.trunc(initialGenerations))),
  )
  const generations = controlledGenerations ?? internalGenerations
  const setGenerations = useCallback((next: number) => {
    const clamped = Math.max(4, Math.min(7, Math.trunc(next)))
    if (onGenerationsChange) onGenerationsChange(clamped)
    else setInternalGenerations(clamped)
  }, [onGenerationsChange])

  const [activeAhn, setActiveAhn] = useState<number | null>(null)
  const [ensuring, setEnsuring] = useState(false)
  const requestedRef = useRef<Set<string>>(new Set())

  const layout = useMemo(
    () => buildRadialFanLayout(records, focalId, generations),
    [records, focalId, generations],
  )

  // Hydrate missing ancestors automatically when pivoting or stepping up fan generations.
  useEffect(() => {
    if (!onEnsurePeople) return
    const missing = missingRadialFanIds(records, focalId, generations)
      .filter((id) => !requestedRef.current.has(id))
    if (missing.length === 0) return
    for (const id of missing) requestedRef.current.add(id)
    let cancelled = false
    setEnsuring(true)
    Promise.resolve(onEnsurePeople(missing)).finally(() => {
      if (!cancelled) setEnsuring(false)
    })
    return () => { cancelled = true }
  }, [records, focalId, generations, onEnsurePeople])

  // Reset hover/focus tooltip when pivoting to a new focal person.
  useEffect(() => {
    setActiveAhn(null)
  }, [focalId])

  const activeSector = useMemo(
    () => (activeAhn !== null ? layout.sectors.find((sector) => sector.ahnentafel === activeAhn) ?? null : null),
    [activeAhn, layout.sectors],
  )

  const focalRecord = records.get(focalId) ?? null
  const ancestorSlots = Math.max(0, layout.totalSlots - 1)
  const recordedAncestors = Math.max(0, layout.recordedCount - (focalRecord ? 1 : 0))

  const handleSectorKeyDown = useCallback((event: KeyboardEvent<SVGGElement>, sector: RadialFanSector) => {
    const person = sector.person
    if (!person) return
    if (event.key === 'Enter' && event.shiftKey && person.id !== focalId) {
      event.preventDefault()
      event.stopPropagation()
      onPivot(person.id)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      onSelect(person.id)
    }
  }, [focalId, onPivot, onSelect])

  const { formatYear } = useLineageWorld()
  const activePerson = activeSector?.person ?? null
  const activeMark = activePerson?.houses[0] ? (markOf.get(activePerson.houses[0].id) ?? null) : null
  const activeLife = activePerson ? recordLife(activePerson, formatYear) : null
  const activeReign = activePerson ? reignText(activePerson.reign, formatYear) : null

  return (
    <div
      className={mergeClassNames(
        'relative flex h-full min-h-96 w-full flex-col items-center justify-between overflow-hidden bg-study-base px-4 pt-16 pb-4 select-none sm:px-6',
        className,
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) onSelect(null)
      }}
    >
      {/* Subtle archival radial backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage: 'radial-gradient(color-mix(in srgb, var(--color-study-ink) 12%, transparent) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* Main semicircular ancestor fan */}
      <motion.div
        key={`${focalId}:${generations}`}
        initial={prefersReducedMotion ? false : { opacity: 0.72, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 flex min-h-0 w-full flex-1 items-center justify-center"
      >
        <svg
          role="group"
          aria-label={`Radial ancestor fan for ${focalRecord?.label ?? focalId}, showing ${generations} generations (${recordedAncestors} of ${ancestorSlots} ancestor slots recorded)`}
          viewBox={`${layout.viewBox.minX} ${layout.viewBox.minY} ${layout.viewBox.width} ${layout.viewBox.height}`}
          className="max-h-full max-w-full overflow-visible"
          style={{ width: 'min(100%, 880px)', height: 'auto' }}
        >
          <title>
            {focalRecord ? `${focalRecord.label} — ${generations}-generation ancestor fan` : 'Ancestor fan chart'}
          </title>

          {/* Subtle horizon baseline under the semicircle */}
          <line
            x1={-layout.outerRadius - 10}
            y1={0}
            x2={layout.outerRadius + 10}
            y2={0}
            stroke="color-mix(in srgb, var(--color-study-ink) 16%, transparent)"
            strokeWidth={1}
          />

          {/* Generation ring guides */}
          {layout.sectors.map((sector) => {
            const person = sector.person
            const isFocal = sector.generation === 0
            const isSelected = Boolean(person && selected === person.id)
            const isActive = activeAhn === sector.ahnentafel
            const houseMark = person?.houses[0] ? (markOf.get(person.houses[0].id) ?? null) : null
            const houseDim = litHouse !== null && (
              !person || !person.houses.some((house) => house.id === litHouse)
            )
            const fill = sectorFill(sector, houseMark, isFocal)
            const textSpec = person ? sectorLines(person.label, sector.generation, layout.maxGenerations) : null
            const dot = sector.isDuplicate ? duplicateDotPos(sector) : null

            if (!person) {
              return (
                <path
                  key={sector.ahnentafel}
                  d={sector.pathD}
                  fill={fill}
                  stroke="color-mix(in srgb, var(--color-study-ink) 9%, transparent)"
                  strokeWidth={1}
                  opacity={houseDim ? 0.16 : 0.72}
                  aria-hidden="true"
                />
              )
            }

            const life = recordLife(person, formatYear)
            const houseNames = person.houses.map((house) => house.label).join(', ')
            const ariaLabel = [
              person.label,
              sector.relationLabel,
              life ?? '',
              houseNames ? `House: ${houseNames}` : '',
              sector.isDuplicate ? 'Pedigree collapse: also appears in another ancestor branch' : '',
              person.id !== focalId ? 'Press Enter to inspect, Shift+Enter or double-click to center fan here' : 'Center of fan',
            ].filter(Boolean).join('. ')

            const strokeColour = isSelected
              ? 'var(--color-study-accent)'
              : isActive
                ? 'var(--color-study-ink)'
                : isFocal
                  ? 'var(--color-study-accent)'
                  : 'var(--color-study-surface)'
            const strokeWidth = isSelected ? 2.6 : isFocal ? 2 : isActive ? 1.9 : 1.35

            return (
              <g
                key={sector.ahnentafel}
                role="button"
                tabIndex={0}
                aria-label={ariaLabel}
                aria-pressed={isSelected}
                data-person-id={person.id}
                data-ahnentafel={sector.ahnentafel}
                data-duplicate={sector.isDuplicate ? 'true' : undefined}
                className="cursor-pointer outline-none focus-visible:outline-none"
                style={{
                  opacity: houseDim ? 0.24 : 1,
                  transition: prefersReducedMotion ? 'none' : 'opacity 180ms ease',
                }}
                onMouseEnter={() => setActiveAhn(sector.ahnentafel)}
                onMouseLeave={() => setActiveAhn((current) => (current === sector.ahnentafel ? null : current))}
                onFocus={() => setActiveAhn(sector.ahnentafel)}
                onBlur={() => setActiveAhn((current) => (current === sector.ahnentafel ? null : current))}
                onClick={(event) => {
                  event.stopPropagation()
                  onSelect(person.id)
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  if (person.id !== focalId) onPivot(person.id)
                }}
                onKeyDown={(event) => handleSectorKeyDown(event, sector)}
              >
                <path
                  d={sector.pathD}
                  fill={fill}
                  stroke={strokeColour}
                  strokeWidth={strokeWidth}
                  className={prefersReducedMotion ? undefined : 'transition-[fill,stroke] duration-150'}
                />
                {textSpec ? (
                  <text
                    x={sector.labelPos.x}
                    y={sector.labelPos.y}
                    transform={sector.labelPos.angle !== 0
                      ? `rotate(${sector.labelPos.angle} ${sector.labelPos.x} ${sector.labelPos.y})`
                      : undefined}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={textSpec.fontSize}
                    fontWeight={isFocal || isSelected ? 600 : sector.generation <= 2 ? 500 : 450}
                    fill={isFocal ? 'var(--color-study-accent-text)' : 'var(--color-study-ink)'}
                    className="pointer-events-none select-none"
                  >
                    {textSpec.lines.length === 1 ? (
                      textSpec.lines[0]
                    ) : (
                      textSpec.lines.map((line, lineIndex) => (
                        <tspan
                          key={lineIndex}
                          x={sector.labelPos.x}
                          dy={lineIndex === 0 ? `${-0.45}em` : '1.1em'}
                        >
                          {line}
                        </tspan>
                      ))
                    )}
                  </text>
                ) : null}
                {dot ? (
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={dot.r}
                    fill="var(--color-study-violet)"
                    stroke="var(--color-study-surface)"
                    strokeWidth={1}
                    className="pointer-events-none"
                  />
                ) : null}
              </g>
            )
          })}
        </svg>

        {/* Calm editorial hover/focus tooltip floating cleanly near the bottom of the fan */}
        <AnimatePresence>
          {activeSector && activePerson ? (
            <motion.div
              key={activeSector.ahnentafel}
              role="status"
              aria-live="polite"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: 4 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.16 }}
              className="pointer-events-auto absolute bottom-2 left-1/2 z-20 flex max-w-[min(32rem,calc(100%-1rem))] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-study-elevated/96 px-3.5 py-2 text-left shadow-lg inset-ring inset-ring-study-ink/15 backdrop-blur-sm"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {activeMark !== null ? <HouseMark index={activeMark} className="size-3 shrink-0" /> : null}
                  <span className="truncate text-[13px] font-medium text-study-ink">{activePerson.label}</span>
                  {activePerson.sex ? <SexBadge sex={activePerson.sex} className="text-[11px]" /> : null}
                  {activePerson.houses[0] ? (
                    <span className="truncate text-style-meta text-study-muted">
                      · {activePerson.houses[0].label}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-study-muted">
                  <span className="font-medium text-study-text">{activeSector.relationLabel}</span>
                  {activeReign ? <span className="tabular-nums">· r. {activeReign}</span> : null}
                  {activeLife ? <span className="tabular-nums">· {activeLife}</span> : null}
                  {activeSector.isDuplicate ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-study-violet/15 px-1.5 py-0.5 text-[10px] font-medium text-study-violet-text">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-study-violet" />
                      Pedigree collapse (also #{activeSector.duplicateOfAhnentafel})
                    </span>
                  ) : null}
                </div>
              </div>
              {activePerson.id !== focalId ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onPivot(activePerson.id)
                  }}
                  aria-label={`Center fan on ${activePerson.label}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-study-accent-soft px-2.5 py-1 text-[11px] font-medium text-study-accent-text inset-ring inset-ring-study-accent/30 hover:bg-study-accent/15 focus-visible:outline-2 focus-visible:outline-study-accent"
                >
                  <ViewfinderCircleIcon aria-hidden="true" className="size-3.5 fill-current" />
                  Center
                </button>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>

      {/* Bottom editorial controls: generation depth selector (4–7) & honest completeness legend */}
      <div className="relative z-10 mt-2 flex flex-wrap items-center justify-center gap-2 rounded-full bg-study-elevated/95 px-3 py-1.5 text-style-meta shadow-md inset-ring inset-ring-study-ink/12 backdrop-blur-sm">
        <span className="text-study-muted">Ancestor rings:</span>
        <div role="radiogroup" aria-label="Radial fan generations" className="flex items-center gap-0.5 rounded-full bg-study-base/80 p-0.5 inset-ring inset-ring-study-ink/10">
          {GENERATION_CHOICES.map((count) => {
            const active = generations === count
            return (
              <button
                key={count}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setGenerations(count)}
                className={mergeClassNames(
                  'min-h-6 min-w-8 rounded-full px-2 text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-study-accent',
                  active
                    ? 'bg-study-accent text-study-accent-ink shadow-xs'
                    : 'text-study-text hover:bg-study-ink/8',
                )}
              >
                {count} gen
              </button>
            )
          })}
        </div>
        <span aria-hidden="true" className="h-3.5 w-px bg-study-ink/15" />
        <span className="tabular-nums text-study-muted">
          {recordedAncestors.toLocaleString('en-US')} / {ancestorSlots.toLocaleString('en-US')} ancestors recorded
        </span>
        {layout.duplicateCount > 0 ? (
          <>
            <span aria-hidden="true" className="h-3.5 w-px bg-study-ink/15" />
            <span className="inline-flex items-center gap-1.5 text-study-violet-text">
              <span aria-hidden="true" className="size-2 rounded-full bg-study-violet" />
              <span className="tabular-nums">{layout.duplicateCount} pedigree collapse</span>
            </span>
          </>
        ) : null}
        {busy || ensuring ? (
          <span role="status" className="text-study-accent-text">Loading ancestors…</span>
        ) : null}
      </div>
    </div>
  )
}
