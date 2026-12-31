// The names on the installed world map as one small in-memory index for the global search:
// realms, today's countries, cities and notable places, each with the years its name applies
// and the year the map opens at when the reader picks it. Built from the world index's name
// catalog (server/atlas/world/world-atlas-worker.mjs nameCatalog), checked by
// buildMapNameIndex before the search service puts it in place, never written to disk, and
// always rebuildable from the installed map.
//
// A name matches when it equals what was typed, starts with it, holds every typed word, or
// (for a name still being typed) holds the earlier words and a word starting with the last
// one. "Tang" finds the Tang Dynasty first and the Later Tang after it; "Constantinople" finds
// the city under that name inside its years, with the realms it was the capital of. A realm
// is also found by the other names a gazetteer gives it (Pleiades: "Persian Empire" for the
// Achaemenid Empire), and is shown under its own name with the name typed beside it.
//
// Which year a city opens at follows what its records say about the name chosen:
//   a name with years of its own (a reviewed name phase, a dated Pleiades name) opens inside
//     them, where the city ranked highest in the world ("Constantinople" in 600 CE), and says
//     they are the name's years ("name used 330 CE – 1922 CE"), not the city's;
//   a name only today's map records (Natural Earth's present-day names) opens today;
//   the city's own name, which the history tables write across all its years, opens where
//     the city ranked highest in the world ("Rome" in 200 CE, "Baghdad" in 1000 CE, "Damascus"
//     in 700 CE, "Tokyo" today); a present name the records date as recent ("Istanbul", from
//     1923) opens today;
//   another name without years of its own ("Leningrad", "Edo", "Stalingrad") says nothing of
//     when it was used, so it neither places the city in time nor labels it: the city opens
//     where it ranked highest, under the name it bears in that year, found by the other name
//     ("Leningrad, another name for Saint Petersburg").
// The state or province several cities of the history tables share as an "other name"
// ("Pennsylvania" for Philadelphia and Pittsburgh) is no name of any of them.
//
// A notable place of a city class (Byzantium) is listed as a city, with today's country and,
// when it is the same place as a settlement of the map (the world index's cityLandmarkJoin),
// that city's name today.
//
// A city typed by its name also offers the realms it was the recorded capital of, saying the
// city's name and the years it was the capital: "Istanbul" offers the Ottoman Empire, capital
// at Constantinople 1453 CE – 1922 CE. A city's card reads the same capital statements.
//
// The same place found twice under one name close by (a notable place and the city it is)
// is offered once, as the record that knows that name's time best. The first three results
// are spread over realms, cities, countries and notable places before one kind repeats.

import { minBy } from '../array-safe.mjs'
import { formatInternalYear, MINIMUM_INTERNAL_YEAR } from '../atlas/world/calendar.mjs'
import { formatPrecisionPhrase } from '../atlas/world/temporal-precision.mjs'
import { isCityClassPlace } from '../atlas/world/wikidata.mjs'
import { titleKey } from './library-documents.mjs'

// Part of the search side's fingerprint: a change to how entries, years or matches are
// derived rebuilds the index even when the installed map is unchanged.
export const MAP_NAME_INDEX_VERSION = 5

// Within one closeness of name: realms, then cities, then today's countries, then notable
// places. A settlement comes before a notable place recorded as a city, and a dated place
// before one without a date. Within that, the more prominent first: a realm by its reach
// over time (how far it stretched, times how long it is on the map, so the New and Middle
// Kingdoms of Egypt come before a short-lived occupation), a city by its best world rank and
// then its largest recorded size, a country by its people, a notable place by how widely it
// is written about.
const GROUP_ORDER = { realm: 0, city: 1, country: 2, landmark: 3 }
const KIND_LABELS = { realm: 'Realm', city: 'City', country: 'Country', landmark: 'Landmark' }

// How sure a settlement's name is of its own years, best first: a reviewed name phase, a
// Pleiades name with its dates, a present-day name, the settlement's own label, and last a
// spelling from a population table, which carries no years of its own.
const NAME_PRIORITY = { reviewed: 0, pleiades: 1, present: 2, label: 3, spelling: 4 }

// The shortest typed text that is matched at all, and the shortest last word completed as a
// prefix ("Tenoch" → Tenochtitlan).
const MIN_QUERY_LENGTH = 2
const MIN_PREFIX_LENGTH = 3

// The closest matches: the name is what was typed, or begins with it. A realm whose recorded
// capital is the city typed counts as this close ("Rome" offers the Roman Empire).
const CLOSE_TIER = 1
const CAPITAL_TIER = 1
// How many leading results are spread over the kinds of thing before one kind repeats: the
// three the search field and the results page show first.
const DIVERSE_SLOTS = 3

// Pleiades writes its modern period as 1700-2100: a name dated so is the place's name today,
// not a phase that began in 1700; an end at 2000 or later is "still in use".
const PLEIADES_MODERN_START = 1700
const OPEN_END_YEAR = 2000

// How far apart two finds of one name may stand and be one place (as the settlement pack
// joins Natural Earth to the history tables: server/atlas/world/settlements.mjs).
const SAME_PLACE_KM = 30
// Two spellings closer than this (edits over length) are one name written two ways: "Bagdad"
// and "Baghdad", "Athinai" and "Athens", "Peking" and "Beijing"; "Edo" and "Tokyo" are not.
const SAME_NAME_DISTANCE = 0.45

// The atlas's own words for a place its source gives no date (WorldStructuredView.tsx).
const UNDATED_LABEL = 'No date recorded'

// The population tables whose City and OtherName fields give a city's names.
const HISTORY_TABLE_SOURCES = new Set(['chandler', 'modelski-ancient', 'modelski-modern'])

/**
 * Builds the index from a name catalog, or throws when the catalog is not one: the search
 * service then keeps the index it has. Entries whose own data cannot be read (no name, no
 * map id, years out of order) are left out and counted.
 *
 * @param {{ currentYear: number, realms: object[], countries?: object[], settlements?: object[], landmarks?: object[] }} catalog
 * @param {{ fingerprint: string }} options
 */
export function buildMapNameIndex(catalog, { fingerprint }) {
  if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.realms)) throw new Error('MAP_NAMES_CATALOG_INVALID')
  if (!Number.isSafeInteger(catalog.currentYear)) throw new Error('MAP_NAMES_CURRENT_YEAR_INVALID')
  if (catalog.realms.length === 0) throw new Error('MAP_NAMES_NO_REALMS')
  if (typeof fingerprint !== 'string' || fingerprint.length === 0) throw new Error('MAP_NAMES_FINGERPRINT_MISSING')
  const currentYear = catalog.currentYear
  const regionKeys = sharedOtherNames(catalog.settlements ?? [])
  const realms = catalog.realms.map((row) => realmEntry(row, currentYear))
  const realmKeys = new Set(realms.filter(Boolean).map((entry) => entry.key))
  const candidates = [
    ...realms,
    // Today's country of the same name as a mapped realm is that realm in its latest years.
    ...(catalog.countries ?? []).map((row) => countryEntry(row, currentYear)).filter((entry) => entry && !realmKeys.has(entry.key)),
    ...(catalog.settlements ?? []).map((row) => settlementEntry(row, currentYear, regionKeys)),
    ...(catalog.landmarks ?? []).map((row) => landmarkEntry(row, currentYear)),
  ]
  const entries = candidates.filter(Boolean)
  joinCityPlaces(entries)
  return new MapNameIndex(entries, { fingerprint, currentYear, skipped: candidates.length - entries.length })
}

// A notable place of a city class that is the same place as a settlement of the map takes
// that city's country and its name today ("Byzantium": Turkey, now Istanbul).
function joinCityPlaces(entries) {
  const settlements = new Map(entries.filter((entry) => entry.featureKind === 'city').map((entry) => [entry.id, entry]))
  for (const entry of entries) {
    if (entry.featureKind !== 'find' || !entry.settlementId) continue
    const settlement = settlements.get(entry.settlementId)
    if (!settlement) continue
    entry.country = settlement.country ?? entry.country
    entry.presentName = settlement.presentName
  }
}

export class MapNameIndex {
  constructor(entries, { fingerprint, currentYear, skipped = 0 }) {
    this.entries = entries
    this.fingerprint = fingerprint
    this.currentYear = currentYear
    this.skipped = skipped
    this.realmsById = new Map(entries.filter((entry) => entry.group === 'realm').map((entry) => [entry.id, entry]))
  }

  get size() {
    return this.entries.length
  }

  /**
   * Every entry a name of which matches the typed words, in the order the reader sees them,
   * each with the name that matched, how closely, and its place in that order (`position`).
   *
   * @param {readonly string[]} textTokens the typed words, tokenized like titles (query-parser.mjs)
   * @param {{ typedText?: string }} [options] the text as typed, whose apostrophes inside a word
   *   ("Xi'an") keep that word whole
   */
  match(textTokens, { typedText = '' } = {}) {
    const query = queryForms(textTokens, typedText)
    if (!query) return []
    const direct = []
    for (const entry of this.entries) {
      let best = null
      for (const name of entry.names) {
        const tier = nameTier(name, query)
        if (tier === null) continue
        if (!best || tier < best.tier || (tier === best.tier && name.priority < best.name.priority)) best = { tier, name }
      }
      if (best) direct.push({ entry, name: best.name, tier: best.tier })
    }
    const places = samePlacesOnce(direct)
    // Each realm once: by its own name, or as the capital's realm when that is closer.
    const byId = new Map(places.map((match) => [match.entry.id, match]))
    for (const related of this.#capitalRealms(places)) {
      const own = byId.get(related.entry.id)
      if (!own || related.tier < own.tier) byId.set(related.entry.id, related)
    }
    const matches = [...byId.values()]
    matches.sort(compareMatches)
    const ordered = spreadOverKinds(matches)
    ordered.forEach((match, position) => { match.position = position })
    return ordered
  }

  // The realms a city found by its own name (or one of its names) was the recorded capital
  // of, as close as a name beginning with what was typed, longest capital first; a realm
  // also found by its own name keeps that closer match. Each says the city's name in the
  // years it was the capital, and those years: the name typed when they are the name's own,
  // else the city's dated name then ("Istanbul": the Ottoman Empire, capital at
  // Constantinople 1453 CE – 1922 CE), else the name the city bears then. A name without
  // years of its own ("Leningrad") is never the capital's name. A realm whose capital years
  // no name of the city covers is left out.
  #capitalRealms(places) {
    const related = new Map()
    for (const match of places) {
      if (match.tier !== 0) continue
      const city = match.entry.group === 'city' && match.entry.featureKind === 'city'
      const view = city ? settlementView(match.entry, match.name, this.currentYear) : null
      const typedYears = matchedNameYears(match, view, this.currentYear)
      const typedTitle = view?.matchedName ? null : match.title ?? properForm(match.name, match.entry.names)
      for (const capital of match.capitalOf ?? match.entry.capitalOf ?? []) {
        const realm = this.realmsById.get(capital.id)
        if (!realm) continue
        const via = typedTitle && (typedYears === null || overlapYears(typedYears, capital) > 0)
          ? typedTitle
          : nameInYears(capital.from ?? match.entry, capital) ?? (city ? cityNameIn(match.entry, capital.startYear) : null)
        if (!via) continue
        const known = related.get(realm.id)
        if (!known || capital.years > known.capitalYears) {
          related.set(realm.id, {
            entry: realm,
            name: realm.names[0],
            tier: CAPITAL_TIER,
            capitalYears: capital.years,
            capitalStart: capital.startYear,
            capitalEnd: capital.endYear,
            via,
          })
        }
      }
    }
    return [...related.values()]
  }
}

/** The order matches are listed in; exported for tests that compare two matches. */
export function mapMatchRank(match) {
  const { entry } = match
  return [
    match.tier,
    GROUP_ORDER[entry.group],
    entry.subOrder,
    entry.undated ? 1 : 0,
    -(match.capitalYears ?? 0),
    entry.bestRank ?? Number.MAX_SAFE_INTEGER,
    -entry.prominence,
    match.name.key,
    entry.id,
  ]
}

/**
 * One match as the reader sees it: the name it is shown under, "Realm", "City", "Country" or
 * "Landmark", today's country, the years that name applies, the present name of a city shown
 * under an older one, the name it was found by when that is another name ("Leningrad" for
 * Saint Petersburg), the city a realm was found through as its capital with the years it was
 * the capital, whether the name is exactly what was typed, and the year the map opens at (null
 * keeps the reader's year: an undated place).
 */
export function describeMapMatch(match, currentYear) {
  const { entry, name } = match
  const view = entry.group === 'city' && entry.featureKind === 'city'
    ? settlementView(entry, name, currentYear)
    : {
        // A realm found by another name is shown under its own, with the name typed beside it.
        title: name.kind === 'other' ? entry.name : name.name,
        matchedName: name.kind === 'other' ? name.name : null,
        year: entry.year,
        startYear: entry.startYear,
        endYear: entry.endYear,
        timeLabel: entry.timeLabel,
        presentName: entry.presentName ?? null,
      }
  // Another record of the same place may write the matched name more fully ("Chang'an" for
  // Xi'an's "Changan"): that form is the name it was found by, or the title it is shown under.
  let title = view.title
  let matchedName = view.matchedName
  if (match.title) {
    if (matchedName) matchedName = match.title
    else title = match.title
  }
  const presentName = view.presentName && !sameName(view.presentName, title) ? view.presentName : null
  const kindLabel = KIND_LABELS[entry.group]
  const place = entry.country ?? null
  const ruledFrom = match.via ?? null
  // The capital's years, unless they are all of the realm's own.
  const capitalYears = ruledFrom && Number.isSafeInteger(match.capitalStart) && Number.isSafeInteger(match.capitalEnd)
    && (match.capitalStart !== entry.startYear || match.capitalEnd !== entry.endYear)
    ? spanLabel(match.capitalStart, match.capitalEnd)
    : null
  // A realm found through its capital opens in the years the city was its capital.
  const year = ruledFrom && Number.isSafeInteger(match.capitalStart)
    ? clampYear(view.year, match.capitalStart, match.capitalEnd, currentYear)
    : view.year
  const capitalLine = ruledFrom ? [`capital at ${ruledFrom}`, capitalYears].filter(Boolean).join(' ') : null
  return {
    featureId: entry.id,
    featureKind: entry.featureKind,
    title,
    matchedName,
    kindLabel,
    timeLabel: view.timeLabel,
    place,
    presentName,
    ruledFrom,
    capitalYears,
    exactName: match.tier === 0,
    year,
    startYear: view.startYear,
    endYear: view.endYear,
    detail: [kindLabel, place, view.timeLabel, presentName ? `now ${presentName}` : null, capitalLine].filter(Boolean).join(' · '),
  }
}

// ---------------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------------

// A realm is found by its name and by the other names a gazetteer gives it ("Persian Empire"
// for the Achaemenid Empire), and is shown under its own name whichever was typed.
function realmEntry(row, currentYear) {
  if (!validId(row?.id, 'territory:') || !validSpan(row.startYear, row.endYear)) return null
  const otherNames = (Array.isArray(row.otherNames) ? row.otherNames : []).map((other) => ({ name: other?.name, priority: 1, kind: 'other' }))
  const names = nameRecords([{ name: row.name, priority: 0, kind: 'own' }, ...otherNames])
  if (names.length === 0 || names[0].kind !== 'own') return null
  return {
    id: row.id,
    featureKind: 'realm',
    group: 'realm',
    subOrder: 0,
    name: names[0].name,
    key: names[0].key,
    names,
    startYear: row.startYear,
    endYear: row.endYear,
    year: clampYear(row.year, row.startYear, row.endYear, currentYear),
    timeLabel: spanLabel(row.startYear, row.endYear),
    // The square root keeps a vast but brief realm from outranking a long-lived one.
    prominence: Math.sqrt(Math.max(0, finiteOr(row.area, 0))) * Math.max(1, finiteOr(row.mappedYears, 1)),
  }
}

function countryEntry(row, currentYear) {
  if (!validId(row?.id, 'country:')) return null
  const names = nameRecords([{ name: row.name, priority: 0 }])
  if (names.length === 0) return null
  return {
    id: row.id,
    featureKind: 'realm',
    group: 'country',
    subOrder: 0,
    name: names[0].name,
    key: names[0].key,
    names,
    startYear: Number.isSafeInteger(row.startYear) ? Math.min(row.startYear, currentYear) : currentYear,
    endYear: null,
    year: currentYear,
    timeLabel: 'Today',
    prominence: finiteOr(row.population, 0),
  }
}

// A settlement is found by its present label and by every name the map holds for it. A
// population table's spelling field can list several names at once ("Yedo, Edo"); each is
// its own name here.
function settlementEntry(row, currentYear, regionKeys = new Set()) {
  if (!validId(row?.id, 'settlement:') || !Number.isSafeInteger(row.startYear) || !validSpan(row.startYear, row.endYear)) return null
  // A place only today's map records (Natural Earth's present-day places) has no older names.
  const labelRecords = nameRecords([{ name: row.name, priority: NAME_PRIORITY.label, kind: 'label', historical: row.presentDayOnly !== true }])
  if (labelRecords.length === 0) return null
  const label = labelRecords[0]
  const sources = [...labelRecords]
  for (const name of Array.isArray(row.names) ? row.names : []) {
    const kind = settlementNameKind(name, row.presentDayOnly === true)
    // A population table's spelling field lists names apart with commas; other sources give
    // one name each ("Changsha, Hunan" is one Natural Earth name).
    const fromTables = HISTORY_TABLE_SOURCES.has(name.sourceId)
    const values = fromTables ? String(name.name ?? '').split(',') : [name.name]
    for (const value of values) {
      // Natural Earth's numbered sorting names ("London2") are not names anyone uses.
      if (kind === 'present' && /\d\s*$/u.test(String(value ?? ''))) continue
      // A state or province the tables give several cities is no name of this one.
      if (fromTables && regionKeys.has(titleKey(cleanName(value))) && titleKey(cleanName(value)) !== label.key) continue
      sources.push({
        name: value,
        priority: NAME_PRIORITY[kind],
        kind,
        historical: kind !== 'present',
        // Pleiades writes each name in its own language ("Romē"): not a way to write today's.
        ownLanguage: name.sourceId === 'pleiades',
        // Natural Earth's name for the place today ("Chennai" beside the history table's Madras).
        today: name.sourceId === 'natural-earth-populated-places' && name.nameType === 'present-day name',
        startYear: Number.isSafeInteger(name.startYear) ? name.startYear : null,
        endYear: Number.isSafeInteger(name.endYear) ? name.endYear : null,
      })
    }
  }
  const names = nameRecords(sources)
  // Today's spelling of a name the history tables also give ("Aksum" for Axum, "Cusco" for
  // Cuzco) is that name, not a new one.
  for (const name of names) {
    if (name.presentOnly && names.some((other) => other.historical && sameName(other.name, name.name))) name.presentOnly = false
  }
  // Today's name: Natural Earth's for the place it draws, else the settlement's own label.
  const present = names.find((name) => name.today) ?? label
  const ranks = (Array.isArray(row.ranks) ? row.ranks : [])
    .filter((entry) => Array.isArray(entry) && Number.isSafeInteger(entry[0]) && Number.isSafeInteger(entry[1]) && entry[1] > 0)
    .map(([year, rank, population]) => ({ year, rank, population: finiteOr(population, 0) }))
    .sort((left, right) => left.year - right.year)
  return {
    id: row.id,
    featureKind: 'city',
    group: 'city',
    subOrder: 0,
    name: label.name,
    key: label.key,
    names,
    // The present name as its records write it most fully ("Xi'an" for the label "Xian").
    presentName: properForm(present, names),
    startYear: row.startYear,
    endYear: Number.isSafeInteger(row.endYear) ? row.endYear : null,
    firstObservationYear: Number.isSafeInteger(row.firstObservationYear) ? row.firstObservationYear : null,
    ranks,
    bestRank: ranks.length > 0 ? minBy(ranks, (entry) => entry.rank) : null,
    country: cleanPlace(row.country),
    longitude: finiteOr(row.longitude, null),
    latitude: finiteOr(row.latitude, null),
    capitalOf: capitalList(row.capitalOf),
    currentYear,
    prominence: finiteOr(row.population, 0),
  }
}

// What a settlement name's record says about its years. A present-day name's stored years say
// when its source recorded it (Natural Earth's 2020 reference year, Pleiades' modern period
// 1700-2100), not when the name began, so it counts as the city's name today.
// Natural Earth's other names beside a place's own ("Bombay" beside Mumbai) carry no years
// of their own, like a population table's spellings; for a place only Natural Earth records,
// every name it gives is a name of today.
function settlementNameKind(name, presentDayOnly) {
  if (name?.sourceId === 'natural-earth-populated-places') {
    return name.nameType === 'present-day alternate name' && !presentDayOnly ? 'spelling' : 'present'
  }
  if (name?.nameType === 'associated_modern') return 'present'
  if (name?.sourceId === 'settlement-claims') return 'reviewed'
  if (name?.sourceId === 'pleiades') {
    const dated = Number.isSafeInteger(name.startYear) || Number.isSafeInteger(name.endYear)
    const modern = Number.isSafeInteger(name.startYear) && name.startYear >= PLEIADES_MODERN_START
      && (!Number.isSafeInteger(name.endYear) || name.endYear >= OPEN_END_YEAR)
    // An undated Pleiades name ("Romē") is a spelling with no years of its own.
    return modern ? 'present' : dated ? 'pleiades' : 'spelling'
  }
  return 'spelling'
}

function landmarkEntry(row, currentYear) {
  if (!validId(row?.id, 'landmark:') || !validSpan(row.startYear, row.endYear)) return null
  const names = nameRecords([{ name: row.name, priority: 0 }])
  if (names.length === 0) return null
  const city = isCityClassPlace(row.types)
  const dated = Number.isSafeInteger(row.startYear) || Number.isSafeInteger(row.endYear)
  return {
    id: row.id,
    featureKind: 'find',
    group: city ? 'city' : 'landmark',
    subOrder: 1,
    name: names[0].name,
    key: names[0].key,
    names,
    // Where it is today, and (a city-class place) the settlement it is the same place as.
    country: cleanPlace(row.country),
    settlementId: city && validId(row.settlementId, 'settlement:') ? row.settlementId : null,
    presentName: null,
    startYear: Number.isSafeInteger(row.startYear) ? row.startYear : null,
    endYear: Number.isSafeInteger(row.endYear) ? row.endYear : null,
    // An undated place says so, as its card does, and opening it keeps the reader's year; it
    // is listed after the dated places that match as closely.
    undated: !dated,
    year: dated ? clampYear(row.startYear ?? row.endYear, row.startYear, row.endYear, currentYear) : null,
    timeLabel: dated ? landmarkSpanLabel(row) : UNDATED_LABEL,
    longitude: finiteOr(row.longitude, null),
    latitude: finiteOr(row.latitude, null),
    capitalOf: capitalList(row.capitalOf),
    prominence: finiteOr(row.sitelinks, 0),
  }
}

// The years a settlement's matched name applies, inside the years it is on the map, the year
// it opens at, the name it is shown under, and the present name to show beside an older one.
// `matchedName` is the name it was found by when it is shown under another one. See the head
// of this file.
function settlementView(entry, name, currentYear) {
  const ongoing = entry.endYear === null
  const lastYear = entry.endYear ?? currentYear
  const title = properForm(name, entry.names)
  const datedPhase = (name.kind === 'reviewed' || name.kind === 'pleiades')
    && (Number.isSafeInteger(name.startYear) || Number.isSafeInteger(name.endYear))
  if (datedPhase) {
    const start = Math.max(name.startYear ?? entry.startYear, entry.startYear)
    // A name still in use at Pleiades' modern boundary is still in use today.
    const nameEnd = name.endYear !== null && ongoing && name.endYear >= OPEN_END_YEAR ? null : name.endYear
    const end = nameEnd === null ? entry.endYear : entry.endYear === null ? nameEnd : Math.min(nameEnd, entry.endYear)
    const shownEnd = end !== null && end >= currentYear && ongoing ? null : end
    if (start <= Math.min(end ?? lastYear, currentYear)) {
      // The city's present name, taken long after it began ("Istanbul" from 1923), opens today;
      // a name it has carried from the start opens where the city ranked highest in the world.
      const recentPresentName = ongoing && shownEnd === null && start > entry.startYear && !oldName(name, entry)
      const year = recentPresentName ? currentYear : peakYear(entry, start, Math.min(end ?? currentYear, currentYear)) ?? start
      // The years are the name's, not the city's, whenever the city outlives them ("Roma"
      // in Pleiades' periods to 640 CE, while Rome goes on).
      const nameOnly = start > entry.startYear || (shownEnd !== null && (entry.endYear === null || shownEnd < entry.endYear))
      return {
        title,
        matchedName: null,
        year: clampYear(year, entry.startYear, lastYear, currentYear),
        startYear: start,
        endYear: shownEnd,
        timeLabel: nameOnly ? nameSpanLabel(start, shownEnd) : spanLabel(start, shownEnd),
        presentName: oldName(name, entry) ? entry.presentName : null,
      }
    }
  }
  if (name.presentOnly && ongoing) {
    return { title, matchedName: null, year: currentYear, startYear: currentYear, endYear: null, timeLabel: 'Today', presentName: null }
  }
  const spanView = { startYear: entry.startYear, endYear: entry.endYear, timeLabel: spanLabel(entry.startYear, entry.endYear) }
  // The city's own year: where it ranked highest in the world.
  const year = clampYear(
    peakYear(entry, entry.startYear, Math.min(lastYear, currentYear)) ?? entry.firstObservationYear ?? entry.startYear,
    entry.startYear, lastYear, currentYear,
  )
  // The city's own name, which the history tables write across all its years.
  if (!oldName(name, entry)) return { ...spanView, title, matchedName: null, year, presentName: null }
  // Another name without years of its own: the city in its own year, under the name it bears
  // then; the name it was found by is said beside it, never put on the map.
  const bearing = cityNameIn(entry, year)
  const other = !sameName(bearing, title)
  return { ...spanView, title: other ? bearing : title, matchedName: other ? title : null, year, presentName: entry.presentName }
}

// The name a city bears in a year, as the map writes it there: its reviewed name phase then
// (Constantinople, 330-1922), today's name from the year its source records it, else the
// city's own name, which the history tables write across all its years.
function cityNameIn(entry, year) {
  const phase = entry.names.find((name) => name.kind === 'reviewed'
    && (name.startYear ?? MINIMUM_INTERNAL_YEAR) <= year && (name.endYear ?? Number.MAX_SAFE_INTEGER) >= year)
  if (phase) return properForm(phase, entry.names)
  const today = entry.names.find((name) => name.today && Number.isSafeInteger(name.startYear))
  if (today && entry.endYear === null && year >= today.startYear) return entry.presentName
  const own = entry.names.find((name) => name.key === entry.key)
  return own ? properForm(own, entry.names) : entry.name
}

// A name that is not the city's present one: not a present-day name, and written clearly
// unlike today's name (the history table's label "Madras" beside Natural Earth's "Chennai").
function oldName(name, entry) {
  if (name.kind === 'present') return false
  return !sameName(name.name, entry.presentName)
}

// Where the city ranked highest in the world between two years: the best rank, then the
// larger population, then the earlier year. Null when it has no ranked observation then.
function peakYear(entry, fromYear, toYear) {
  let best = null
  for (const observation of entry.ranks) {
    if (observation.year < fromYear || observation.year > toYear) continue
    if (!best || observation.rank < best.rank || (observation.rank === best.rank && observation.population > best.population)) best = observation
  }
  return best ? best.year : null
}

// Names in their searchable forms, each kept once (the best-sourced copy of a repeated name).
// A name counts as present-only when every source that gives it is a present-day one.
function nameRecords(sources) {
  const byKey = new Map()
  const historicalKeys = new Set()
  // Every way the sources write one name ("São Paulo", "Sao Paulo"), but a Pleiades name only
  // for itself: it is written in its own language ("Romē").
  const formsByKey = new Map()
  const todayKeys = new Set()
  const todayForms = new Map()
  for (const source of sources) {
    const name = cleanName(source.name)
    const key = titleKey(name)
    if (!name || !key) continue
    if (source.historical !== false) historicalKeys.add(key)
    if (source.today) {
      todayKeys.add(key)
      if (!todayForms.has(key)) todayForms.set(key, name)
    }
    if (source.kind !== 'pleiades' && !source.ownLanguage && !/\d/u.test(name)) {
      if (!formsByKey.has(key)) formsByKey.set(key, new Set())
      formsByKey.get(key).add(name)
    }
    const record = {
      name,
      key,
      compact: key.replaceAll(' ', ''),
      // The name without a trailing "City", which one source writes and another leaves off
      // ("Nara City", "Ho Chi Minh City").
      bare: key.replace(/ city$/u, '').replaceAll(' ', ''),
      words: key.split(' '),
      // The name as written with its apostrophes, for a typed word that has one ("Xi'an").
      written: writtenKey(name),
      priority: source.priority ?? 0,
      kind: source.kind ?? null,
      historical: false,
      presentOnly: false,
      startYear: source.startYear ?? null,
      endYear: source.endYear ?? null,
    }
    const known = byKey.get(key)
    if (!known || record.priority < known.priority || (record.priority === known.priority && earlierStart(record, known))) byKey.set(key, record)
  }
  for (const record of byKey.values()) {
    record.historical = historicalKeys.has(record.key)
    record.presentOnly = !record.historical
    record.today = todayKeys.has(record.key)
    record.todayForm = todayForms.get(record.key) ?? null
    record.forms = record.kind === 'pleiades' ? [record.name] : [...(formsByKey.get(record.key) ?? [record.name])]
  }
  return [...byKey.values()].sort((left, right) => left.priority - right.priority)
}

function earlierStart(left, right) {
  if (!Number.isSafeInteger(left.startYear)) return false
  return !Number.isSafeInteger(right.startYear) || left.startYear < right.startYear
}

// How a name is written: as Natural Earth writes the place's name today when the letters are
// the same ("Xi'an", "São Paulo", "Tainan" rather than the "T'ainan" it also gives), else
// the fullest written form among the entry's names with the same letters ("Chang'an" over
// "Changan"). A Pleiades name is written in its own language ("Romē"), so it stands only for
// itself.
function properForm(name, names) {
  if (name.kind === 'pleiades') return name.name
  const today = [name, ...names].find((other) => other.todayForm && other.compact === name.compact)
  if (today) return today.todayForm
  let best = name.name
  for (const other of [name, ...names]) {
    if (other.kind === 'pleiades' || other.compact !== name.compact) continue
    for (const form of other.forms ?? [other.name]) {
      if (writtenMarks(form) > writtenMarks(best)) best = form
    }
  }
  return best
}

// Apostrophes, accents and letters beyond plain Latin ("Chang'an", "São", "Wrocław"); never
// invisible characters (a source's stray left-to-right mark in "Granada"), nor punctuation
// at either end ("Samarra'" is not written more fully than "Samarra").
function writtenMarks(text) {
  return String(text).normalize('NFKD').replace(/^[\p{P}\p{C}\s]+|[\p{P}\p{C}\s]+$/gu, '').replace(/[A-Za-z0-9\s\p{C}]+/gu, '').length
}

// A name as shown: spacing collapsed, and without the invisible formatting characters some
// sources leave in (a left-to-right mark after "Granada").
function cleanName(value) {
  return String(value ?? '').replace(/\p{Cf}+/gu, '').replace(/\s+/gu, ' ').trim()
}

// The history tables' OtherName values that cities of different names share: the state or
// province they lie in ("Pennsylvania" for Philadelphia, Pittsburgh and Scranton), by title key.
function sharedOtherNames(settlements) {
  const labelsByKey = new Map()
  for (const row of settlements) {
    const label = titleKey(cleanName(row?.name))
    for (const name of Array.isArray(row?.names) ? row.names : []) {
      if (!HISTORY_TABLE_SOURCES.has(name?.sourceId)) continue
      for (const value of String(name.name ?? '').split(',')) {
        const key = titleKey(cleanName(value))
        if (!key || key === label) continue
        if (!labelsByKey.has(key)) labelsByKey.set(key, new Set())
        labelsByKey.get(key).add(label)
      }
    }
  }
  return new Set([...labelsByKey].filter(([, labels]) => labels.size > 1).map(([key]) => key))
}

// The years a matched name applies, as its result gives them (null end: still today), or
// null for a place whose source gives no years and a city found by another name.
function matchedNameYears(match, view, currentYear) {
  const { entry } = match
  if (view) return view.matchedName ? null : { startYear: view.startYear, endYear: view.endYear ?? currentYear }
  if (entry.startYear === null && entry.endYear === null) return null
  return { startYear: entry.startYear ?? MINIMUM_INTERNAL_YEAR, endYear: entry.endYear ?? currentYear }
}

// How many years two spans share beyond a single boundary year: Byzantium (to 330 CE) and
// the Roman Empire's capital years there (from 330 CE) share none.
function overlapYears(left, right) {
  return Math.min(left.endYear, right.endYear) - Math.max(left.startYear, right.startYear)
}

// The city's name over most of the given years, written as fully as its records write it:
// its dated name then ("Constantinople" for 1453-1922 at Istanbul), else the record's own
// name when the record's years hold them (Tenochtitlan, 1325-1521, the Aztec capital beside
// today's Mexico City); null when neither does.
function nameInYears(entry, span) {
  let best = null
  for (const name of entry?.names ?? []) {
    if (name.kind !== 'reviewed' && name.kind !== 'pleiades') continue
    if (name.startYear === null && name.endYear === null) continue
    const shared = overlapYears({ startYear: name.startYear ?? MINIMUM_INTERNAL_YEAR, endYear: name.endYear ?? span.endYear }, span)
    if (shared > 0 && (!best || shared > best.shared)) best = { name, shared }
  }
  if (best) return properForm(best.name, entry.names)
  const own = entry?.names?.find((name) => name.key === entry.key)
  const holds = Number.isSafeInteger(entry?.startYear) && entry.startYear <= span.startYear
    && (entry.endYear === null || entry.endYear >= span.endYear)
  return own && holds ? properForm(own, entry.names) : null
}

// Two spellings of one name: the same letters once accents, case, punctuation and numbering
// are set aside, one inside the other ("Rom", "Roma"), or only a few letters apart.
function sameName(left, right) {
  const a = plainLetters(left)
  const b = plainLetters(right)
  if (!a || !b) return false
  if (a === b || a.includes(b) || b.includes(a)) return true
  return editDistance(a, b) / Math.max(a.length, b.length) <= SAME_NAME_DISTANCE
}

function plainLetters(text) {
  return String(text ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}]+/gu, '')
}

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= right.length; column += 1) {
      const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1)
      current.push(Math.min(previous[column] + 1, current[column - 1] + 1, substitution))
    }
    previous = current
  }
  return previous[right.length]
}

// The realms a place was the recorded capital of, with the years: how many, the first and
// the last.
function capitalList(value) {
  return (Array.isArray(value) ? value : [])
    .filter((capital) => capital && validId(capital.id, 'territory:') && Number.isSafeInteger(capital.startYear) && Number.isSafeInteger(capital.endYear))
    .map((capital) => ({ id: capital.id, years: Math.max(0, finiteOr(capital.years, 0)), startYear: capital.startYear, endYear: capital.endYear }))
}

function cleanPlace(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > 0 ? text : null
}

// ---------------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------------

function queryForms(textTokens, typedText = '') {
  const tokens = (Array.isArray(textTokens) ? textTokens : []).filter((token) => typeof token === 'string' && token.length > 0)
  const compact = tokens.join('')
  if (compact.length < MIN_QUERY_LENGTH) return null
  // A last typed word with an apostrophe inside it ("Xi'an", "Chang'an") is a whole word: it
  // is completed only by names written with that apostrophe, never as letters a longer
  // name begins with (Xianyang).
  const typed = writtenKey(typedText)
  const lastWord = typed.split(' ').at(-1) ?? ''
  const written = /\p{L}'\p{L}/u.test(lastWord) ? typed : null
  return { tokens, key: tokens.join(' '), compact, last: tokens.at(-1), before: tokens.slice(0, -1), written }
}

// 0 the name is what was typed (spaces, punctuation and a trailing "City" aside: "Xian" is
// Xi'an, "Nara" is Nara City), 1 it begins with the typed words, 2 it holds every typed word,
// 3 it holds the earlier words and a word beginning with the last one, or begins with the
// typed letters (with an apostrophe inside the last word, begins with the text as written).
function nameTier(name, query) {
  if (name.key === query.key || name.compact === query.compact || name.bare === query.compact) return 0
  if (name.key.startsWith(`${query.key} `)) return 1
  if (query.tokens.every((token) => name.words.includes(token))) return 2
  if (query.written !== null) return name.written.startsWith(query.written) ? 3 : null
  if (query.last.length >= MIN_PREFIX_LENGTH
    && query.before.every((token) => name.words.includes(token))
    && name.words.some((word) => word.startsWith(query.last))) return 3
  if (query.compact.length >= MIN_PREFIX_LENGTH && name.compact.startsWith(query.compact)) return 3
  return null
}

// A name folded as search folds it (server/search/tokenize.mjs) but with the apostrophes
// inside its words kept: "Chang’an" → "chang'an", "Xi'an, Shaanxi" → "xi'an shaanxi".
function writtenKey(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('ø', 'o').replaceAll('æ', 'ae').replaceAll('ð', 'd').replaceAll('þ', 'th').replaceAll('ł', 'l')
    .replace(/[‘’ʼ`´]/gu, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/gu, ''))
    .filter(Boolean)
    .join(' ')
}

// How well a find knows the time of the name it was found by, best first: a city's dated
// name, a city's own or present-day name, a dated notable place, a city's older name without
// years, an undated notable place.
function placeRecordOrder(match) {
  const { entry, name } = match
  if (entry.featureKind === 'city') {
    if ((name.kind === 'reviewed' || name.kind === 'pleiades') && (name.startYear !== null || name.endYear !== null)) return 0
    return oldName(name, entry) ? 3 : 1
  }
  return entry.undated ? 4 : 2
}

// One place found twice under the same name close by (Byzantium the ancient city and the
// city it became, Chang'an the notable place and the city of Xi'an) is offered once: the
// record that knows that name's time best, under the fullest written form of the name, with
// the capitals of both.
function samePlacesOnce(matches) {
  const located = matches.filter((match) => match.entry.group === 'city' || match.entry.group === 'landmark')
  const others = matches.filter((match) => match.entry.group !== 'city' && match.entry.group !== 'landmark')
  const kept = []
  const keptByName = new Map()
  for (const match of [...located].sort((left, right) => placeRecordOrder(left) - placeRecordOrder(right) || compareMatches(left, right))) {
    const named = keptByName.get(match.name.compact) ?? []
    const twin = named.find((candidate) => samePlace(candidate.entry, match.entry))
    if (!twin) {
      const copy = { ...match }
      kept.push(copy)
      keptByName.set(match.name.compact, [...named, copy])
      continue
    }
    twin.tier = Math.min(twin.tier, match.tier)
    const title = twin.title ?? properForm(twin.name, twin.entry.names)
    const borrowed = properForm(match.name, match.entry.names)
    if (writtenMarks(borrowed) > writtenMarks(title)) twin.title = borrowed
    // Each capital keeps the record it came from, whose dated names say what the city was
    // called in its capital years. A realm both records name keeps the city's own years, the
    // ones its card gives (Angkor, the Khmer capital 889-1404, not all the realm's years).
    const capitals = new Map((twin.capitalOf ?? twin.entry.capitalOf ?? []).map((capital) => [capital.id, { from: twin.entry, ...capital }]))
    for (const capital of match.entry.capitalOf ?? []) {
      const known = capitals.get(capital.id)
      if (!known || (known.from.featureKind !== 'city' && match.entry.featureKind === 'city')) capitals.set(capital.id, { ...capital, from: match.entry })
    }
    twin.capitalOf = [...capitals.values()]
  }
  return [...others, ...kept]
}

function samePlace(left, right) {
  if (![left.longitude, left.latitude, right.longitude, right.latitude].every((value) => typeof value === 'number')) return false
  return distanceKm(left.longitude, left.latitude, right.longitude, right.latitude) <= SAME_PLACE_KM
}

function distanceKm(longitude1, latitude1, longitude2, latitude2) {
  const radians = Math.PI / 180
  const haversine = Math.sin(((latitude2 - latitude1) * radians) / 2) ** 2
    + Math.cos(latitude1 * radians) * Math.cos(latitude2 * radians) * Math.sin(((longitude2 - longitude1) * radians) / 2) ** 2
  return 2 * 6_371 * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

// The leading results take the best close match of each kind not yet shown before a kind
// repeats ("Mali": the medieval city, today's country, the Mali Empire); the rest follow in
// order.
function spreadOverKinds(matches) {
  const leading = []
  const rest = [...matches]
  while (leading.length < DIVERSE_SLOTS && rest.length > 0) {
    const shown = new Set(leading.map((match) => match.entry.group))
    const index = rest.findIndex((match) => match.tier <= CLOSE_TIER && !shown.has(match.entry.group))
    leading.push(rest.splice(index < 0 ? 0 : index, 1)[0])
  }
  return [...leading, ...rest]
}

function compareMatches(left, right) {
  const a = mapMatchRank(left)
  const b = mapMatchRank(right)
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] === b[index]) continue
    if (typeof a[index] === 'number' && typeof b[index] === 'number') return a[index] - b[index]
    return String(a[index]) < String(b[index]) ? -1 : 1
  }
  return 0
}

// ---------------------------------------------------------------------------------
// Years
// ---------------------------------------------------------------------------------

function validId(id, prefix) {
  return typeof id === 'string' && id.startsWith(prefix) && id.length > prefix.length
}

function validSpan(startYear, endYear) {
  const start = startYear ?? null
  const end = endYear ?? null
  if (start !== null && !Number.isSafeInteger(start)) return false
  if (end !== null && !Number.isSafeInteger(end)) return false
  return start === null || end === null || start <= end
}

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

// A year the map can show, inside the thing's own years.
function clampYear(year, startYear, endYear, currentYear) {
  let value = Number.isSafeInteger(year) ? year : startYear
  if (!Number.isSafeInteger(value)) return null
  if (Number.isSafeInteger(startYear)) value = Math.max(value, startYear)
  if (Number.isSafeInteger(endYear)) value = Math.min(value, endYear)
  return Math.min(currentYear, Math.max(MINIMUM_INTERNAL_YEAR, value))
}

// "27 BCE – 395 CE", "330 CE", "1923 CE – today".
function spanLabel(startYear, endYear) {
  const start = Number.isSafeInteger(startYear) ? formatInternalYear(startYear) : null
  const end = Number.isSafeInteger(endYear) ? formatInternalYear(endYear) : null
  if (start && end) return start === end ? start : `${start} – ${end}`
  if (start) return `${start} – today`
  if (end) return `Until ${end}`
  return null
}

// The years a name was used, told apart from the city's own: "name used 330 CE – 1922 CE",
// "name used since 1923 CE".
function nameSpanLabel(startYear, endYear) {
  const start = formatInternalYear(startYear)
  if (!Number.isSafeInteger(endYear)) return `name used since ${start}`
  const end = formatInternalYear(endYear)
  return start === end ? `name used in ${start}` : `name used ${start} – ${end}`
}

// A notable place's years as precise as its source states them: "around the 14th century
// CE – today", "2560 BCE – today", "1325 CE – 1521 CE".
function landmarkSpanLabel(row) {
  const start = Number.isSafeInteger(row.startYear) ? yearPhrase(row.startYear, row.startPrecision) : null
  const end = Number.isSafeInteger(row.endYear) ? yearPhrase(row.endYear, row.endPrecision) : null
  if (start && end) return start === end ? start : `${start} – ${end}`
  if (start) return `${start} – today`
  return end ? `Until ${end}` : null
}

function yearPhrase(year, precision) {
  return precision === 'decade' || precision === 'century' || precision === 'millennium'
    ? formatPrecisionPhrase(year, precision, 0)
    : formatInternalYear(year)
}
