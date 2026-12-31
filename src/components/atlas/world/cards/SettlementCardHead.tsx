import { useRef, type RefObject } from 'react'

import type { SettlementPopulationClaim, WorldFeatureDetail } from '../../../../domain/world-atlas'
import type { SettlementPortrait } from '../../../../resources/world-settlement-art'
import { settlementPortraitCaption } from '../settlement-portrait'
import { formatHistoricalYear } from '../year-format'

// The head of a city's card, as the settlement design's card draws it (D_States): a small
// drawing of a typical settlement of its style and size beside the name, the year's capital
// line and size, and "How many people lived here" as a line through the recorded counts with
// the selected year marked.

const integer = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function aboutCount(value: number): string {
  const rounded = value >= 10_000 ? Math.round(value / 1000) * 1000 : Math.round(value / 100) * 100
  return integer.format(rounded)
}

// The year's size step, by the same rule as the map's marks: among the 20 largest is a great
// city, among the 150 largest a city, any other place with a recorded size a town.
export function settlementTierLine(detail: WorldFeatureDetail): string {
  const rank = detail.globalRank ?? null
  const hasCount = typeof detail.populationValue === 'number' || typeof detail.population === 'number'
  if (rank !== null && rank <= 20) return 'Great city, among the largest that year'
  if (rank !== null && rank <= 150) return 'City'
  if (hasCount) return 'Town'
  return 'Place, size not recorded'
}

export function settlementCapitalLine(detail: WorldFeatureDetail, year: number): string | null {
  const capitalOf = Array.isArray(detail.capitalOf) ? detail.capitalOf : detail.capitalOf ? [detail.capitalOf] : []
  if (capitalOf.length === 0) return null
  return `Capital of ${capitalOf.join(' and ')} in ${formatHistoricalYear(year)}`
}

// One count per year (the largest when sources differ), in time order.
function populationSeries(claims: readonly SettlementPopulationClaim[] | undefined): { year: number; population: number }[] {
  const byYear = new Map<number, number>()
  for (const claim of claims ?? []) {
    if (!Number.isFinite(claim.observationYear) || !Number.isFinite(claim.population) || claim.population <= 0) continue
    byYear.set(claim.observationYear, Math.max(byYear.get(claim.observationYear) ?? 0, claim.population))
  }
  return [...byYear].map(([year, population]) => ({ year, population })).sort((left, right) => left.year - right.year)
}

// The selected year's place among the counts: the count itself, or the two either side.
function populationSentence(series: readonly { year: number; population: number }[], year: number): string | null {
  if (series.length === 0) return null
  const exact = series.find((point) => point.year === year)
  if (exact) return `About ${aboutCount(exact.population)} people in ${formatHistoricalYear(year)}.`
  const before = [...series].reverse().find((point) => point.year < year)
  const after = series.find((point) => point.year > year)
  if (before && after) {
    return `Between counts of about ${aboutCount(before.population)} in ${formatHistoricalYear(before.year)} and ${aboutCount(after.population)} in ${formatHistoricalYear(after.year)}.`
  }
  const nearest = before ?? after
  return nearest ? `The nearest count: about ${aboutCount(nearest.population)} in ${formatHistoricalYear(nearest.year)}.` : null
}

function PopulationChart({ series, year }: { series: readonly { year: number; population: number }[]; year: number }) {
  const width = 300
  const height = 96
  const left = 36
  const bottom = 18
  const first = series[0].year
  const last = series[series.length - 1].year
  const span = Math.max(1, last - first)
  const peak = Math.max(...series.map((point) => point.population))
  const x = (value: number) => left + ((value - first) / span) * (width - left - 4)
  const y = (value: number) => 6 + (1 - value / peak) * (height - bottom - 6)
  const points = series.map((point) => `${x(point.year).toFixed(1)},${y(point.population).toFixed(1)}`).join(' ')
  const marked = year >= first && year <= last
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" className="w-full text-study-muted"
      aria-label={`Recorded counts from ${formatHistoricalYear(first)} to ${formatHistoricalYear(last)}, up to about ${aboutCount(peak)} people`}>
      <line x1={left} x2={width - 4} y1={height - bottom} y2={height - bottom} stroke="currentColor" strokeOpacity="0.3" />
      <text x={left - 4} y={y(peak) + 4} textAnchor="end" fontSize="10" fill="currentColor">{compact.format(peak)}</text>
      <text x={left} y={height - 4} fontSize="10" fill="currentColor">{formatHistoricalYear(first)}</text>
      <text x={width - 4} y={height - 4} textAnchor="end" fontSize="10" fill="currentColor">{formatHistoricalYear(last)}</text>
      {series.length > 1 ? (
        <polyline points={points} fill="none" className="stroke-study-ink" strokeWidth="1.6" strokeLinejoin="round" />
      ) : (
        <circle cx={x(series[0].year)} cy={y(series[0].population)} r="3" className="fill-study-ink" />
      )}
      {marked ? (
        <line x1={x(year)} x2={x(year)} y1={4} y2={height - bottom} className="stroke-study-accent" strokeDasharray="3 3" />
      ) : null}
      {series.map((point) => (
        // Each recorded count names itself on hover (QuickHover): a small dot, a wider target.
        <g key={point.year} data-quick-hover={`About ${aboutCount(point.population)} people`} data-quick-hover-detail={`Recorded for ${formatHistoricalYear(point.year)}`}>
          <circle cx={x(point.year)} cy={y(point.population)} r="2" className="fill-study-ink" />
          <circle cx={x(point.year)} cy={y(point.population)} r="7" fill="transparent" />
        </g>
      ))}
    </svg>
  )
}

// The names the place has gone by, earliest first, with the years a source gives them: each
// name once, at its earliest dated record.
function namesThroughTime(detail: WorldFeatureDetail): string | null {
  const seen = new Set<string>()
  const datedNames = (detail.names ?? [])
    .filter((name) => name.name && (name.startYear !== null && name.startYear !== undefined || name.endYear !== null && name.endYear !== undefined))
  // The reviewed and present-day records lead; the gazetteer's many spellings only when there are none.
  const recorded = datedNames.filter((name) => name.sourceId !== 'pleiades' && name.nameType !== 'present-day name')
  const dated = [...(recorded.length > 0 ? recorded : datedNames)]
    .sort((left, right) => (left.startYear ?? -Infinity) - (right.startYear ?? -Infinity))
    .filter((name) => !seen.has(name.name) && seen.add(name.name))
  if (dated.length === 0 || (dated.length === 1 && dated[0].name === detail.name)) return null
  return dated.slice(0, 4).map((name) => {
    const from = name.startYear !== null && name.startYear !== undefined ? formatHistoricalYear(name.startYear) : null
    const to = name.endYear !== null && name.endYear !== undefined ? formatHistoricalYear(name.endYear) : null
    return from && to ? `${name.name} (${from} – ${to})` : from ? `${name.name} (from ${from})` : `${name.name} (to ${to})`
  }).join(', ')
}

export function SettlementCardHead({ detail, name, portrait, year }: {
  detail: WorldFeatureDetail
  name: string
  portrait: SettlementPortrait | null
  year: number
}) {
  const capitalLine = settlementCapitalLine(detail, year)
  // The counts around the selected year: modern growth would otherwise flatten every older count.
  const allCounts = populationSeries(detail.populationClaims)
  const nearYear = allCounts.filter((point) => point.year <= year + 200)
  const series = nearYear.length >= 2 ? nearYear : allCounts
  const sentence = populationSentence(series, year)
  const names = namesThroughTime(detail)
  const today = detail.modernName && detail.modernName !== name ? detail.modernName : null
  const precision = detail.location?.precision
  const facts = [
    names ? { label: 'Names through time', value: names } : null,
    today ? { label: 'In this area today', value: today } : null,
    { label: 'Location', value: typeof precision === 'number' && precision > 5000 ? 'Approximate' : 'Precise' },
  ].filter((fact): fact is { label: string; value: string } => fact !== null)
  return (
    <div className="grid gap-3">
      {portrait ? <SettlementDrawing portrait={portrait} /> : null}
      <div className="grid min-w-0 gap-0.5">
        <h2 data-object-title="" tabIndex={-1} className="font-reading text-2xl/tight font-semibold text-pretty text-study-ink outline-none">{name}</h2>
        {capitalLine ? <p className="font-reading text-style-body text-pretty text-study-text">{capitalLine}</p> : null}
        <p className="text-style-meta text-study-muted">{settlementTierLine(detail)}</p>
      </div>
      {sentence ? (
        <section aria-label="How many people lived here" className="grid gap-1 border-t panel-divider pt-3">
          <h3 className="text-style-body font-medium text-study-ink">How many people lived here</h3>
          <PopulationChart series={series} year={year} />
          <p className="text-style-body text-pretty text-study-text">{sentence}</p>
        </section>
      ) : null}
      <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t panel-divider pt-3 text-style-body">
        {facts.map((fact) => (
          <div key={fact.label} className="contents">
            <dt className="text-study-muted">{fact.label}</dt>
            <dd className="min-w-0 text-pretty text-study-ink">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

// The settlement drawing across the top of a city's card.
export function SettlementDrawing({ portrait }: { portrait: SettlementPortrait }) {
  const image = portrait.images.inspector
  return <CardDrawing image={image} caption={settlementPortraitCaption(portrait)} />
}

// A drawing across the top of a card; choosing it opens the drawing large, to look around in
// (Escape or the close button returns to the card).
export function CardDrawing({ caption, image }: { caption: string; image: { url: string; width: number; height: number } }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <figure className="grid gap-1.5">
      <button type="button" onClick={() => dialog.current?.showModal()}
        aria-label={`Open the drawing large: ${caption}`}
        className="group relative overflow-hidden rounded-lg inset-ring inset-ring-study-ink/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent">
        <img src={image.url} alt="" width={image.width} height={image.height}
          className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none" />
        <span aria-hidden="true" className="absolute right-2 bottom-2 rounded-md bg-study-elevated/90 px-2 py-0.5 text-style-meta text-study-ink shadow">View large</span>
      </button>
      <figcaption className="text-style-meta text-pretty text-study-muted">{caption}</figcaption>
      <DrawingDialog dialog={dialog} caption={caption} image={image} />
    </figure>
  )
}

// A drawing as a small picture beside a line of text; choosing it opens the drawing large.
export function DrawingThumbnail({ caption, image }: { caption: string; image: { url: string; width: number; height: number } }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()}
        aria-label={`Open the drawing large: ${caption}`}
        data-quick-hover={caption} data-quick-hover-image={image.url}
        className="size-14 shrink-0 overflow-hidden rounded-md bg-study-base/60 inset-ring inset-ring-study-ink/10 hover:inset-ring-study-ink/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent">
        <img src={image.url} alt="" width={56} height={56} loading="lazy" className="size-full object-contain p-0.5" />
      </button>
      <DrawingDialog dialog={dialog} caption={caption} image={image} />
    </>
  )
}

// The drawing shown large, over the page (Escape, the close button or a click outside closes it).
function DrawingDialog({ caption, dialog, image }: { caption: string; dialog: RefObject<HTMLDialogElement | null>; image: { url: string; width: number; height: number } }) {
  return (
    <dialog ref={dialog} aria-label={`Drawing: ${caption}`}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }}
      className="m-auto max-h-[92vh] max-w-[min(92vw,72rem)] rounded-xl bg-study-elevated p-3 text-study-ink shadow-2xl backdrop:bg-study-scrim/70">
      <div className="grid gap-2">
        <img src={image.url} alt={caption} width={image.width} height={image.height} className="max-h-[80vh] w-auto rounded-lg object-contain" />
        <div className="flex items-start justify-between gap-3">
          <p className="text-style-body text-pretty text-study-text">{caption}</p>
          <button type="button" onClick={() => dialog.current?.close()}
            className="shrink-0 rounded-md px-3 py-1 text-style-body text-study-ink inset-ring inset-ring-study-ink/15 hover:bg-study-overlay focus-visible:outline-2 focus-visible:outline-study-accent">Close</button>
        </div>
      </div>
    </dialog>
  )
}
