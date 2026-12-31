// The words and rules behind the card of a thing drawn on the world map: a realm, a city, a
// notable place, a cluster of dated finds, a landscape. What kind of thing it is, its one
// meta line, which few facts lead, how its borders step through time, and where it comes
// from. Everything here reads the installed record as it is; nothing is estimated or filled
// in when the record has no value.
//
// Pure on purpose: tests/atlas-cards.test.mjs imports this module directly under Node's type
// stripping, so only erasable TypeScript syntax may appear here, and its imports are pure
// modules too.

import type { WorldFeatureDetail, WorldRelatedItem } from '../../../../domain/world-atlas'
import { gazetteerMapName } from '../gazetteer-names'
import {
  settlementCapitalText,
  settlementDisplayNames,
  settlementPopulationSummary,
  settlementValidityText,
} from '../settlement-detail'
import { formatHistoricalYear, formatHistoricalYearSpan } from '../year-format'

export interface YearSpan {
  startYear: number
  endYear: number
  label: string
}

// A map record as the server sends it, with the fields the shared type does not list yet: a
// realm's lifespan across every border map, and the years its shown borders cover.
export type MapObjectRecord = WorldFeatureDetail & {
  lifespan?: { startYear?: unknown; endYear?: unknown; label?: unknown } | null
  historicalLifespan?: { startYear?: unknown; endYear?: unknown; label?: unknown } | null
  bordersStart?: unknown
  bordersEnd?: unknown
  bordersLabel?: unknown
}

// Another set of a realm's borders, as the record lists it.
type BordersItem = WorldRelatedItem & { bordersStart?: unknown; bordersEnd?: unknown }

function safeYear(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

// --- what it is ----------------------------------------------------------------------------

// Today's countries share the realm record shape; their ids say what they are.
export function isPresentDayCountry(detail: Pick<WorldFeatureDetail, 'id'>): boolean {
  return detail.id.startsWith('country:')
}

// A historical realm or alliance from the border maps (not today's countries).
export function isHistoricalRealm(detail: Pick<WorldFeatureDetail, 'id' | 'kind'>): boolean {
  return detail.id.startsWith('territory:')
}

// An alliance or league of realms. The server calls these out by kind; older answers only
// said so in the description.
export function isAlliance(detail: Pick<WorldFeatureDetail, 'kind' | 'description'>): boolean {
  return String(detail.kind) === 'alliance' || detail.description === 'Historical alliance'
}

const WATER_KIND_LABELS: Readonly<Record<string, string>> = {
  ocean: 'Ocean',
  sea: 'Sea',
  gulf: 'Gulf',
  bay: 'Bay',
  strait: 'Strait',
  channel: 'Strait',
  fjord: 'Fjord',
  sound: 'Fjord',
  lake: 'Lake',
}

// The one word the meta line starts with.
export function mapObjectKindLabel(detail: Pick<WorldFeatureDetail, 'id' | 'kind' | 'description' | 'identifiers' | 'placeClass'>): string {
  if (isPresentDayCountry(detail)) return 'Country'
  if (isAlliance(detail)) return 'Alliance'
  switch (detail.kind) {
    case 'territory':
      return 'Realm'
    case 'settlement':
      return 'City'
    case 'place':
      // A notable place of a city class is a city, as search lists it (Byzantium).
      return detail.placeClass === 'city' ? 'City' : detail.placeClass === 'site' ? 'Ancient site' : 'Place'
    case 'activity':
      return 'Archaeological finds'
    case 'landuse':
      return 'Farming and land use'
    case 'periodlanduse':
      return 'Cropland and grazing'
    case 'biome':
      return 'Natural landscape'
    case 'river-name':
      return 'River'
    case 'water-name':
      return WATER_KIND_LABELS[String(detail.identifiers?.featureClass ?? '')] ?? 'Sea or lake'
    default:
      return 'On the map'
  }
}

// --- names -----------------------------------------------------------------------------------

// Two spellings of one name: the same letters once accents, case and punctuation are set
// aside, one inside the other ("Ho Chi Minh", "Ho Chi Minh City"), or only a few letters apart
// ("Cusco", "Cuzco"), as search tells names apart (server/search/map-names.mjs sameName).
const SAME_NAME_DISTANCE = 0.45

export function sameNameWritten(left: string, right: string): boolean {
  const plain = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}]+/gu, '')
  const a = plain(left)
  const b = plain(right)
  if (!a || !b) return false
  if (a === b || a.includes(b) || b.includes(a)) return true
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= b.length; column += 1) {
      current.push(Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1)))
    }
    previous = current
  }
  return previous[b.length] / Math.max(a.length, b.length) <= SAME_NAME_DISTANCE
}

// The other names a gazetteer gives a realm ("Persian Empire" for the Achaemenid Empire),
// leaving out the name the card is shown under: its "Also called".
export function otherNames(detail: Pick<WorldFeatureDetail, 'otherNames'>, shownName: string): string[] {
  const names = Array.isArray(detail.otherNames) ? detail.otherNames : []
  return names.filter((name): name is string => typeof name === 'string' && name.trim() !== '' && !sameNameWritten(name, shownName))
}

// --- time ------------------------------------------------------------------------------------

// A realm's own lifespan: from its first border map to its last. Never the years of the one
// set of borders on screen, which is only a slice of it. Null when the record does not say.
export function realmLifespan(detail: MapObjectRecord): YearSpan | null {
  const lifespan = detail.lifespan
  if (!lifespan || typeof lifespan !== 'object') return null
  const startYear = safeYear(lifespan.startYear)
  const endYear = safeYear(lifespan.endYear)
  if (startYear === null || endYear === null) return null
  return { startYear, endYear, label: formatHistoricalYearSpan(startYear, endYear) }
}

// Verified historical founding/dissolution lifespan when attested beyond the surviving border maps.
export function historicalRealmLifespan(detail: MapObjectRecord): YearSpan | null {
  const historical = detail.historicalLifespan
  if (!historical || typeof historical !== 'object') return null
  const startYear = safeYear(historical.startYear)
  const endYear = safeYear(historical.endYear)
  if (startYear === null || endYear === null || startYear > endYear) return null
  return { startYear, endYear, label: formatHistoricalYearSpan(startYear, endYear) }
}

// The years the realm's shown borders cover ("43–50 CE").
export function bordersWindow(detail: MapObjectRecord): YearSpan | null {
  const startYear = safeYear(detail.bordersStart) ?? safeYear(detail.time?.startYear)
  const endYear = safeYear(detail.bordersEnd) ?? safeYear(detail.time?.endYear)
  if (startYear === null || endYear === null) return null
  return { startYear, endYear, label: compactYearSpan(startYear, endYear) }
}

// "48 CE", "43–50 CE", "31–28 BCE", "13 BCE – 1 CE": the era is said once when both ends
// share it.
export function compactYearSpan(startYear: number, endYear: number): string {
  if (startYear === endYear) return formatHistoricalYear(startYear)
  const start = formatHistoricalYear(startYear)
  const end = formatHistoricalYear(endYear)
  const startEra = start.slice(start.lastIndexOf(' ') + 1)
  const endEra = end.slice(end.lastIndexOf(' ') + 1)
  if (startEra !== endEra) return `${start} – ${end}`
  return `${start.slice(0, start.lastIndexOf(' '))}–${end}`
}

export function spanContains(span: Pick<YearSpan, 'startYear' | 'endYear'>, year: number): boolean {
  return year >= span.startYear && year <= span.endYear
}

// The time a thing exists in, when the reader is looking at another year: a realm's lifespan,
// or a dated record's own span. Null when the record is undated or always shown.
export function featureOwnTime(detail: MapObjectRecord): YearSpan | null {
  if (isHistoricalRealm(detail)) return realmLifespan(detail)
  if (detail.kind !== 'settlement' && detail.kind !== 'place') return null
  const startYear = safeYear(detail.time?.startYear)
  if (startYear === null) return null
  const endYear = safeYear(detail.time?.endYear)
  return { startYear, endYear: endYear ?? Number.MAX_SAFE_INTEGER, label: detail.time?.label ?? formatHistoricalYearSpan(startYear, endYear) }
}

// "Go to 31 BCE": offered only when the year on screen lies outside the thing's own time, so
// the reader can see it while it existed.
export function goToTimeYear(detail: MapObjectRecord, year: number): number | null {
  const own = featureOwnTime(detail)
  if (!own || spanContains(own, year)) return null
  return year < own.startYear ? own.startYear : own.endYear
}

export interface BordersStep {
  // The year the step moves to: the first year of the next borders, or the last of the
  // earlier ones.
  year: number
  // The border map that holds that year, when the record already names it.
  featureId: string | null
}

export interface BordersSteps {
  previous: BordersStep | null
  next: BordersStep | null
}

// The record lists a realm's other border maps earliest first, at most this many (the server's
// own cap), so a long-lived realm's later borders may be missing from the list.
export const OTHER_BORDERS_LISTED = 12

// "◀ Borders shown: 43–50 CE ▶". Each step moves to the borders right before or right after
// the ones shown, within the realm's lifespan. The record's own list of other border maps
// names the neighbour whenever the list is known to hold it; otherwise the step carries only
// the year next to the shown borders, and the atlas finds the borders drawn for it.
export function bordersSteps(detail: MapObjectRecord): BordersSteps {
  const window = bordersWindow(detail)
  const lifespan = realmLifespan(detail)
  if (!window || !isHistoricalRealm(detail)) return { previous: null, next: null }
  const listed = detail.related?.otherYears as readonly BordersItem[] | undefined
  const others = (listed ?? [])
    .map((item) => ({
      id: item.id,
      startYear: safeYear(item.bordersStart) ?? safeYear(item.startYear),
      endYear: safeYear(item.bordersEnd) ?? safeYear(item.endYear),
    }))
    .filter((item): item is { id: string; startYear: number; endYear: number } => (
      typeof item.id === 'string' && item.startYear !== null && item.endYear !== null
    ))
  const later = others.filter((item) => item.startYear > window.endYear).sort((first, second) => first.startYear - second.startYear)
  const earlier = others.filter((item) => item.endYear < window.startYear).sort((first, second) => second.endYear - first.endYear)
  // The list runs earliest first, so the first later borders it holds are always the next
  // ones. The borders right before are certain only when the list is whole (shorter than its
  // cap) or reaches past the shown ones.
  const whole = listed !== undefined && (listed.length < OTHER_BORDERS_LISTED || later.length > 0)
  const extendsLater = lifespan !== null && window.endYear < lifespan.endYear
  const extendsEarlier = lifespan !== null && window.startYear > lifespan.startYear

  let next: BordersStep | null = null
  if (later[0]) next = { year: later[0].startYear, featureId: later[0].id }
  else if (!whole && extendsLater) next = { year: window.endYear + 1, featureId: null }

  let previous: BordersStep | null = null
  if (earlier[0] && (whole || earlier[0].endYear === window.startYear - 1)) previous = { year: earlier[0].endYear, featureId: earlier[0].id }
  else if (!whole && extendsEarlier) previous = { year: window.startYear - 1, featureId: null }

  return { previous, next }
}

// --- size ------------------------------------------------------------------------------------

// "about 3.9 million km²", "about 640,000 km²", "about 4,300 km²": two significant figures,
// because a reconstructed border is never surveyed to the square kilometre.
export function approximateArea(squareKilometres: number): string {
  if (!Number.isFinite(squareKilometres) || squareKilometres <= 0) return ''
  if (squareKilometres >= 1_000_000) {
    const millions = Math.round(squareKilometres / 100_000) / 10
    return `about ${millions.toLocaleString('en-US')} million km²`
  }
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(squareKilometres)) - 1)
  return `about ${(Math.round(squareKilometres / magnitude) * magnitude).toLocaleString('en-US')} km²`
}

export function exactArea(squareKilometres: number): string {
  return `${Math.round(squareKilometres).toLocaleString('en-US')} km²`
}

// --- the meta line ---------------------------------------------------------------------------

// kind · time · size, as one line: "Realm · 31 BCE – 394 CE · about 3.9 million km² in 48 CE".
// `yearLabel` names the year on screen; a realm's area belongs to the borders shown, so it is
// dated by that year only while the year lies inside them.
export function mapObjectMetaParts(detail: MapObjectRecord, context: { year: number; yearLabel: string }): string[] {
  const kind = mapObjectKindLabel(detail)
  if (isPresentDayCountry(detail)) return [kind, 'Today']
  if (isHistoricalRealm(detail)) {
    const parts = [kind]
    const lifespan = historicalRealmLifespan(detail) ?? realmLifespan(detail)
    if (lifespan) parts.push(lifespan.label)
    if (typeof detail.areaSqKm === 'number' && detail.areaSqKm > 0) {
      const window = bordersWindow(detail)
      const when = window && !spanContains(window, context.year) ? window.label : context.yearLabel
      parts.push(`${approximateArea(detail.areaSqKm)} in ${when}`)
    }
    return parts
  }
  switch (detail.kind) {
    case 'settlement':
    case 'place': {
      const time = detail.kind === 'settlement' ? settlementValidityText(detail) : detail.time?.label
      return [kind, time && time !== 'No date is available' ? time : 'No date recorded']
    }
    case 'activity': {
      const parts = [kind]
      if (typeof detail.count === 'number') parts.push(`${detail.count.toLocaleString('en-US')} dated ${detail.count === 1 ? 'trace' : 'traces'}`)
      if (detail.timeWindow) parts.push(formatHistoricalYearSpan(detail.timeWindow.startYear, detail.timeWindow.endYear))
      return parts
    }
    case 'landuse': {
      const parts = [kind]
      if (detail.period?.label) parts.push(`Map from ${detail.period.label}`)
      if (detail.worldRegion) parts.push(detail.worldRegion)
      if (typeof detail.landAreaKm2 === 'number' && detail.landAreaKm2 > 0) parts.push(approximateArea(detail.landAreaKm2))
      return parts
    }
    case 'periodlanduse':
      return detail.time?.label ? [kind, `Map from ${detail.time.label}`] : [kind]
    case 'biome':
      return [kind, 'Today']
    case 'river-name':
    case 'water-name':
      return [kind, 'Modern name']
    default:
      return [kind]
  }
}

// --- key facts --------------------------------------------------------------------------------

export interface KeyFact {
  label: string
  value: string
  // Named things the value is made of, each opening on the map when it has an id ("Part of",
  // "Made up of").
  items?: readonly WorldRelatedItem[]
  numeric?: boolean
}

export const KEY_FACT_LIMIT = 5

// The consumer wording for each land-use assessment the source records.
const LAND_USE_ROWS = [
  ['foraging', 'Foraging'],
  ['extensiveAgriculture', 'Extensive farming'],
  ['intensiveAgriculture', 'Intensive farming'],
  ['pastoralism', 'Herding'],
  ['urbanCenters', 'Urban centers'],
] as const

function namedItems(items: readonly WorldRelatedItem[] | undefined, fallback: string | null | undefined): Pick<KeyFact, 'value' | 'items'> | null {
  // The resolved list is final even when empty: a realm listed as part of itself is left out.
  if (items) return items.length > 0 ? { value: items.map((item) => item.name).join(', '), items } : null
  // Without one, the border maps list member realms separated by semicolons.
  const names = (fallback ?? '').split(';').map((name) => name.trim()).filter(Boolean)
  return names.length > 0 ? { value: names.join(', ') } : null
}

function realmCapitals(detail: MapObjectRecord): { label: string; value: string; items?: readonly WorldRelatedItem[] } | null {
  const seen = new Set<string>()
  const names: string[] = []
  const items: WorldRelatedItem[] = []
  const add = (name: string | null | undefined, item?: WorldRelatedItem) => {
    const clean = typeof name === 'string' ? name.trim() : ''
    if (!clean) return
    const key = clean.toLocaleLowerCase('en-US')
    if (seen.has(key)) return
    seen.add(key)
    names.push(clean)
    if (item) items.push(item)
  }
  for (const place of detail.related?.places ?? []) {
    if (place.role === 'Capital') add(place.name, place)
  }
  for (const capital of detail.capitals ?? []) {
    add(capital.name ?? capital.label)
  }
  if (names.length === 0) return null
  return {
    label: names.length === 1 ? 'Capital' : 'Capitals',
    value: names.join(', '),
    ...(items.length > 0 && items.length === names.length ? { items } : {}),
  }
}

// At most five facts from the installed record, in a fixed order per kind. A value the record
// does not have is left out, except where saying so is itself the fact a reader looks for (a
// city with no published population for the year).
export function mapObjectKeyFacts(detail: MapObjectRecord): KeyFact[] {
  const facts: KeyFact[] = []
  if (isHistoricalRealm(detail) || isPresentDayCountry(detail)) {
    if (typeof detail.areaSqKm === 'number' && detail.areaSqKm > 0) facts.push({ label: 'Area', value: exactArea(detail.areaSqKm), numeric: true })
    const capitals = realmCapitals(detail)
    if (capitals) facts.push(capitals)
    const partOf = namedItems(detail.related?.memberOf, detail.widerWorld?.memberOf)
    if (partOf) facts.push({ label: 'Part of', ...partOf })
    const parts = namedItems(detail.related?.parts, detail.widerWorld?.components)
    if (parts) facts.push({ label: 'Made up of', ...parts })
    return facts.slice(0, KEY_FACT_LIMIT)
  }
  switch (detail.kind) {
    case 'settlement': {
      const names = settlementDisplayNames(detail)
      facts.push({ label: 'Period name', value: names.periodName ?? 'No period name is recorded for this year.' })
      facts.push({ label: 'Modern name', value: names.modernName })
      const population = settlementPopulationSummary(detail)
      facts.push({ label: 'Population observation', value: population?.label ?? 'No published observation for this year', numeric: Boolean(population) })
      facts.push({ label: 'Capital status', value: settlementCapitalText(detail) })
      const rank = detail.globalRank ?? population?.globalRank ?? detail.rank
      facts.push(typeof rank === 'number' && Number.isFinite(rank)
        ? { label: 'Importance rank', value: `#${rank.toLocaleString('en-US')}`, numeric: true }
        : { label: 'Importance rank', value: 'No published rank for this year' })
      break
    }
    case 'place': {
      // The card keeps the source's own title ("Alope?"); the map writes the plain name, so
      // the card is where an uncertain name is said in words.
      if (gazetteerMapName(detail.name).nameUncertain) facts.push({ label: 'Name', value: 'Uncertain in the source' })
      const { knownFrom } = parseBarringtonReference(detail.description ?? '')
      if (knownFrom) facts.push({ label: 'Known from', value: knownFrom })
      // Its dates lead the meta line already, at the precision the source gives them.
      if (typeof detail.location?.precision === 'number') facts.push({ label: 'Location', value: locationPrecisionText(detail.location.precision) })
      break
    }
    case 'activity': {
      if (detail.calendarRange) facts.push({ label: 'Dates', value: formatHistoricalYearSpan(detail.calendarRange.startYear, detail.calendarRange.endYear) })
      const sites = detail.sites ?? []
      if (sites.length > 0) {
        const countries = detail.countries ?? []
        facts.push({ label: sites.length === 1 ? 'Site' : 'Sites', value: `${sites.slice(0, 4).join(', ')}${sites.length > 4 ? ` and ${(sites.length - 4).toLocaleString('en-US')} more` : ''}${countries.length > 0 ? `, in ${countries.slice(0, 3).join(' and ')}` : ''}` })
      }
      if (detail.materials?.length) facts.push({ label: 'What was dated', value: detail.materials.slice(0, 8).join(', ') })
      if (detail.periods?.length) facts.push({ label: 'Periods', value: detail.periods.slice(0, 6).join(', ') })
      if (detail.provinces?.length) facts.push({ label: 'Regions', value: detail.provinces.slice(0, 6).join(', ') })
      break
    }
    case 'landuse':
      for (const [key, label] of LAND_USE_ROWS) {
        const entry = detail.landUse?.[key]
        if (entry) facts.push({ label, value: entry.level })
      }
      break
    case 'biome':
      if (detail.biome) facts.push({ label: 'Biome', value: detail.biome })
      if (detail.realm) facts.push({ label: 'Biogeographic realm', value: detail.realm })
      break
    default:
      break
  }
  return facts.slice(0, KEY_FACT_LIMIT)
}

// --- the summary -----------------------------------------------------------------------------

// The Wikipedia article whose opening lines lead the card, when the record links one. An
// alliance links the article of one of its members, whose opening lines would describe that
// member rather than the alliance, so an alliance has no summary.
export function summaryArticleUrl(detail: Pick<WorldFeatureDetail, 'links' | 'kind' | 'description'>): string | null {
  if (isAlliance(detail)) return null
  const url = detail.links?.wikipedia
  return typeof url === 'string' && url !== '' ? url : null
}

// The card's own words when no article lead is shown: the dig lead for dated finds, the
// installed description of a landscape or a place. A realm's or city's description is only a
// kind word ("Historical realm"), never a summary, so it is left out.
export function installedSummary(detail: WorldFeatureDetail): string | null {
  if (detail.kind === 'activity') return detail.calendarRange ? traceLeadSentence(detail.calendarRange) : null
  if (detail.kind === 'place') return placeStory(detail).lead
  if (detail.kind === 'landuse' || detail.kind === 'biome' || detail.kind === 'periodlanduse' || detail.kind === 'river-name' || detail.kind === 'water-name') {
    return detail.description?.trim() || null
  }
  return null
}

// The place story rules (mockup 32), both data-driven:
// - A Barrington Atlas token in the description ("BAtlas 20 F7") becomes a "Known from — the
//   Barrington Atlas, map 20 F7" fact in words, leaving the prose clean.
// - A place that lasts to the present ("… – today") leads with its historical identity; the
//   modern administrative line waits under "In this area today".
export function parseBarringtonReference(text: string): { knownFrom: string | null; rest: string } {
  const match = /\bBAtlas\s+(\d+)\s*([A-Z]\d+)?\b\.?/.exec(text)
  if (!match) return { knownFrom: null, rest: text }
  const grid = match[2] ? ` ${match[2]}` : ''
  const rest = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`.replace(/\s{2,}/g, ' ').replace(/^\s*[—–-]\s*/, '').trim()
  return { knownFrom: `the Barrington Atlas, map ${match[1]}${grid}`, rest }
}

export function placeStory(detail: Pick<WorldFeatureDetail, 'kind' | 'description' | 'time'>): { knownFrom: string | null; lead: string | null; modernLine: string | null } {
  const description = detail.description ?? ''
  if (detail.kind !== 'place') return { knownFrom: null, lead: description || null, modernLine: null }
  const { knownFrom, rest } = parseBarringtonReference(description)
  const persistsToday = Boolean(detail.time?.label?.includes('today'))
  if (persistsToday && typeof detail.time?.startYear === 'number' && rest) {
    return { knownFrom, lead: null, modernLine: rest }
  }
  return { knownFrom, lead: rest || null, modernLine: null }
}

// Spelled-out small counts for the dig lead ("fourteen centuries"); larger counts stay numeric.
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']

function numberWord(count: number): string {
  return count >= 0 && count <= 20 ? NUMBER_WORDS[count] : count.toLocaleString('en-US')
}

// The dig lead (mockup 30): the whole sampled span in one sentence.
export function traceLeadSentence(range: { startYear: number; endYear: number }): string {
  const startText = formatHistoricalYear(range.startYear)
  const endText = formatHistoricalYear(range.endYear)
  if (range.startYear === range.endYear) return `People left traces here around ${startText}.`
  const centuries = Math.max(1, Math.round((range.endYear - range.startYear) / 100))
  const span = centuries === 1 ? 'about a century' : `${numberWord(centuries)} centuries`
  return `People left traces here across ${span} — from about ${startText} to ${endText}.`
}

// Source precision arrives in degrees, often tiny values (2.7e-06°). Speak distance instead:
// one degree of latitude is about 111 km, and anything within a kilometre is a precise spot.
export function locationPrecisionText(precisionDegrees: number): string {
  const kilometres = Math.abs(precisionDegrees) * 111
  if (kilometres <= 1) return 'Precise location'
  if (kilometres < 100) return `Within about ${Math.round(kilometres)} km`
  return `Within about ${Math.round(kilometres / 100) * 100} km`
}

// The uncertainty a card states on its meta line, in a few honest words. The full note sits
// behind the badge and in Sources & details.
export function mapObjectBadge(detail: WorldFeatureDetail): { label: string; note: string } | null {
  if (detail.kind === 'activity') {
    return { label: 'Area approximate', note: 'These dated finds are grouped by a square of the map, so the area is approximate. Their exact sites are not shown.' }
  }
  const exactness = detail.about?.exactness ?? detail.about?.locations
  if ((exactness === 'Approximate' || exactness === 'Debated') && detail.about?.note) {
    return { label: exactness, note: detail.about.note }
  }
  if (detail.kind === 'place' && typeof detail.location?.precision === 'number' && Math.abs(detail.location.precision) * 111 > 1) {
    return { label: 'Location approximate', note: `${locationPrecisionText(detail.location.precision)} of the point shown.` }
  }
  return null
}

// --- sources ---------------------------------------------------------------------------------

export interface SourceLink {
  key: string
  href: string
  label: string
}

const SOURCE_LINK_LABELS: Readonly<Record<string, string>> = {
  wikipedia: 'Wikipedia',
  wikidata: 'Wikidata',
  pleiades: 'Pleiades',
  seshat: 'Seshat',
}

// Every outside page the record links, the well-known ones first, each once.
export function featureSourceLinks(detail: Pick<WorldFeatureDetail, 'links'>): SourceLink[] {
  if (!detail.links) return []
  const seen = new Set<string>()
  const links: SourceLink[] = []
  const add = (key: string, href: string | null | undefined) => {
    if (typeof href !== 'string' || href === '' || seen.has(href)) return
    seen.add(href)
    links.push({ key, href, label: SOURCE_LINK_LABELS[key] ?? hostLabel(href) })
  }
  for (const key of ['wikipedia', 'wikidata', 'pleiades', 'seshat']) add(key, detail.links[key])
  for (const [key, href] of Object.entries(detail.links)) add(key, href)
  return links
}

function hostLabel(href: string): string {
  try {
    return new URL(href).hostname
  } catch {
    return href
  }
}

export function formatAgeBpRange(range: { min: number; max: number }): string {
  const min = Math.round(range.min).toLocaleString('en-US')
  const max = Math.round(range.max).toLocaleString('en-US')
  return range.min === range.max ? `${min} BP` : `${min}–${max} BP`
}
