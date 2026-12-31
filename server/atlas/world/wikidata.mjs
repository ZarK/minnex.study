import { internalYearFromWikidata } from './calendar.mjs'
import { selectTemporalColumn } from './temporal-precision.mjs'

const EARTH_GLOBES = new Set([
  'http://www.wikidata.org/entity/Q2',
  'https://www.wikidata.org/entity/Q2',
])

// Wikidata classes ("instance of", P31) that make a notable place a city: city, big city,
// city with millions of inhabitants, metropolis, capital city, human settlement, town,
// village, urban area, ancient city, and polis. The map frames such a place, and search
// lists it, as the city it is (Byzantium), not as a single site.
const CITY_CLASS_IDS = new Set([
  'Q515', 'Q1549591', 'Q1637706', 'Q200250', 'Q5119', 'Q486972', 'Q3957', 'Q532', 'Q702492', 'Q15661340', 'Q148837',
])

/** True when a notable place's Wikidata classes make it a city. */
export function isCityClassPlace(types) {
  return Array.isArray(types) && types.some((type) => CITY_CLASS_IDS.has(type))
}

// Parses one wbgetentities entity into a landmark row. Derived visibility
// years are converted onto the internal astronomical axis (Wikidata's JSON
// time values have no year zero); dateMetadata retains every statement with
// its raw source year and precision for detailed inspection.
export function parseWikidataLandmark(entity) {
  if (!entity || entity.type !== 'item' || typeof entity.id !== 'string') throw new Error('WIKIDATA_ENTITY_INVALID')
  const coordinateStatement = preferredStatement(entity.claims?.P625, 'globecoordinate', (value) => EARTH_GLOBES.has(value.globe))
  if (!coordinateStatement) return null
  const coordinate = coordinateStatement.value
  const longitude = Number(coordinate.longitude)
  const latitude = Number(coordinate.latitude)
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new Error(`WIKIDATA_COORDINATE_INVALID:${entity.id}`)
  }

  const dates = Object.fromEntries(['P571', 'P580', 'P576', 'P582'].map((property) => [property, timeStatements(entity.claims?.[property])]))
  // Wikidata can carry multiple non-deprecated founding statements (Cusco, for
  // example, has both an Indigenous-era inception and a later colonial
  // founding). The broad landmark visibility interval starts at the earliest
  // beginning and ends at the latest ending while dateMetadata retains every
  // statement and its precision for detailed inspection.
  const inception = temporalColumn(dates.P571, 'earliest')
  const start = temporalColumn(dates.P580, 'earliest')
  const dissolved = temporalColumn(dates.P576, 'latest')
  const end = temporalColumn(dates.P582, 'latest')
  const validFrom = start.year != null ? start : inception
  const validTo = end.year != null ? end : dissolved
  return {
    qid: entity.id,
    label: entity.labels?.en?.value ?? entity.sitelinks?.enwiki?.title ?? entity.id,
    description: entity.descriptions?.en?.value ?? null,
    longitude,
    latitude,
    coordinatePrecision: finiteOrNull(coordinate.precision),
    inceptionYear: inception.year,
    inception,
    startYear: start.year,
    start,
    dissolvedYear: dissolved.year,
    dissolved,
    endYear: end.year,
    end,
    validFrom: validFrom.year,
    validFromTemporal: validFrom,
    validTo: validTo.year,
    validToTemporal: validTo,
    imageName: preferredStatement(entity.claims?.P18, 'string')?.value ?? null,
    instanceOf: valueStatements(entity.claims?.P31, 'wikibase-entityid').map((statement) => statement.value.id).filter(Boolean),
    // How many Wikipedia language editions describe the place: an openly
    // auditable prominence signal the scene worker uses to keep dense zoomed-out
    // views readable. Null when the snapshot carried no sitelinks.
    sitelinkCount: entity.sitelinks && typeof entity.sitelinks === 'object'
      ? Object.keys(entity.sitelinks).length
      : null,
    // P1376 ("capital of") joins a city to the Cliopatria realm that shares that QID.
    capitalOf: valueStatements(entity.claims?.P1376, 'wikibase-entityid').map((statement) => statement.value.id).filter(Boolean),
    // The same statements with the years each one gives (its "start time" and "end time"
    // qualifiers, P580 and P582): Memphis was the capital of Egypt from 2708 to 2217 BCE, not
    // of the modern republic. Null where the statement gives no year.
    capitalPeriods: capitalPeriods(entity.claims?.P1376),
    wikipediaTitle: typeof entity.sitelinks?.enwiki?.title === 'string' ? entity.sitelinks.enwiki.title : null,
    // P1584 is the Pleiades identifier; used when the historical-map pack is also installed.
    pleiadesId: stringClaim(entity.claims?.P1584),
    dateMetadata: dates,
  }
}

function capitalPeriods(statements) {
  if (!Array.isArray(statements)) return []
  return statements
    .filter((statement) => statement?.rank !== 'deprecated' && statement?.mainsnak?.snaktype === 'value' && statement.mainsnak.datavalue?.type === 'wikibase-entityid')
    .map((statement) => ({
      id: statement.mainsnak.datavalue.value?.id ?? null,
      startYear: qualifierYear(statement.qualifiers?.P580, Math.min),
      endYear: qualifierYear(statement.qualifiers?.P582, Math.max),
    }))
    .filter((period) => typeof period.id === 'string' && period.id.length > 0)
}

// The year a time qualifier gives, on the internal axis; the earliest start or the latest end
// when a statement gives several. Null when it gives none.
function qualifierYear(snaks, pick) {
  const years = (Array.isArray(snaks) ? snaks : [])
    .filter((snak) => snak?.snaktype === 'value' && snak.datavalue?.type === 'time')
    .map((snak) => /^([+-])(\d+)-/.exec(snak.datavalue.value?.time ?? ''))
    .filter((match) => match && Number(match[2]) !== 0)
    .map((match) => internalYearFromWikidata(match[1] === '-' ? -Number(match[2]) : Number(match[2])))
  return years.length > 0 ? pick(...years) : null
}

function stringClaim(statements) {
  const value = preferredStatement(statements, 'string')?.value
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

export function wikipediaUrlFromTitle(title) {
  if (typeof title !== 'string' || title.trim() === '') return null
  return `https://en.wikipedia.org/wiki/${title.trim().replaceAll(' ', '_')}`
}

function timeStatements(statements) {
  return valueStatements(statements, 'time').map((statement) => {
    const value = statement.value
    const match = /^([+-])(\d+)-/.exec(value.time)
    if (!match) throw new Error(`WIKIDATA_TIME_INVALID:${value.time}`)
    const unsignedYear = Number(match[2])
    if (!Number.isSafeInteger(unsignedYear) || unsignedYear === 0) throw new Error(`WIKIDATA_TIME_YEAR_INVALID:${value.time}`)
    const sourceYear = match[1] === '-' ? -unsignedYear : unsignedYear
    return {
      year: internalYearFromWikidata(sourceYear),
      sourceYear,
      precision: Number.isInteger(value.precision) ? value.precision : null,
      before: Number.isInteger(value.before) ? value.before : null,
      after: Number.isInteger(value.after) ? value.after : null,
      calendarModel: value.calendarmodel ?? null,
      rank: statement.rank,
      rawTime: value.time,
    }
  })
}

function preferredStatement(statements, expectedType, predicate = () => true) {
  return valueStatements(statements, expectedType).find((statement) => predicate(statement.value)) ?? null
}

function valueStatements(statements, expectedType) {
  if (!Array.isArray(statements)) return []
  return statements
    .filter((statement) => statement?.rank !== 'deprecated' && statement?.mainsnak?.snaktype === 'value' && statement.mainsnak.datavalue?.type === expectedType)
    .map((statement) => ({ value: statement.mainsnak.datavalue.value, rank: statement.rank ?? 'normal' }))
    .sort((first, second) => rankOrder(first.rank) - rankOrder(second.rank))
}

function rankOrder(rank) {
  if (rank === 'preferred') return 0
  if (rank === 'normal') return 1
  return 2
}

function finiteOrNull(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function temporalColumn(dates, pick) {
  return selectTemporalColumn(dates, pick)
}
