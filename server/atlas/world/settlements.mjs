import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { appendAll, maxNumber, minBy, minNumber } from '../../array-safe.mjs'
import { readTarGzipEntries } from '../../archive.mjs'
import { parseNaturalEarthLayer } from '../natural-earth.mjs'
import { parsePleiadesPlaceJson, pleiadesShardPath } from '../pleiades.mjs'
import { internalYearFromBce, internalYearFromCe } from './calendar.mjs'
import { streamCsvObjects } from './csv-stream.mjs'
import { isTemporalPrecision, offsetMsFromWikidataRawTime, precisionYearInterval } from './temporal-precision.mjs'
import { decodeMaybeUtf8 } from './text-encoding.mjs'

// Raised whenever the derived settlement rows change, so installed indexes rebuild. Since 1:
// placeholder identifiers (Natural Earth's GEONAMESID -1) no longer join unrelated places; a
// Natural Earth place joins the history-table city of the same name close by; a present-day
// place no longer folds into a reviewed city that ended centuries ago; a research station's
// country in parentheses is not one of its names; Natural Earth's name for a place today is
// told apart from the other names it gives. Since 4: the history tables' observations after a
// reviewed city's end belong to the present-day place that succeeds it; names meet across
// punctuation and a trailing "City"; a state or province several cities share is not a name
// any of them joins by; Natural Earth's cut-short alternate names and country qualifiers in
// its sorting and label names are left out. Since 6: a city's count is not carried across a
// long silence in its source (rankPeriodBounds). Since 7: nor before its first count or after
// its last one in that source.
export const SETTLEMENT_ADAPTER_VERSION = 7
export const EXPECTED_SETTLEMENT_SOURCE_ROWS = Object.freeze({
  chandler: 1_597,
  'modelski-ancient': 154,
  'modelski-modern': 293,
  'natural-earth-populated-places': 7_342,
})
export const SETTLEMENT_PACK_ASSET_IDS = Object.freeze([
  'chandler',
  'modelski-ancient',
  'modelski-modern',
  'natural-earth-populated-places',
  'reba-combine-script',
  'settlement-claims',
])

const PLEIADES_ROOT = 'isawnyu-pleiades.datasets-b6a6790'
const SETTLEMENT_PLEIADES_TYPES = new Set([
  'city', 'fort', 'polis', 'port', 'settlement', 'town', 'urban', 'village',
])
const SOURCE_PLANS = Object.freeze([
  { id: 'chandler', assetId: 'chandler', encoding: 'latin1' },
  { id: 'modelski-ancient', assetId: 'modelski-ancient', encoding: 'latin1' },
  { id: 'modelski-modern', assetId: 'modelski-modern', encoding: 'latin1' },
])
const NATURAL_EARTH_REFERENCE_YEAR = 2020
const NATURAL_EARTH_POPULATION_UNIT = 1_000
// How far apart a Natural Earth place and a history-table city of the same name may stand and
// still be one place. The two sources place the same city a few kilometres apart (Kyoto 1.3
// km, Qingdao 5.6 km, Muscat 22 km, Raipur 28 km); different places of one name lie much
// farther apart (Toledo, Ohio is 35 km from the Toledo the history table records).
export const NEARBY_NAME_JOIN_KM = 30
// Identity systems whose values are positive numbers, and Wikidata's item ids. Anything else
// in those systems is a source's placeholder for "no id" (Natural Earth writes GEONAMESID -1
// and 0 for places GeoNames does not list), never an identity two places can share.
const NUMERIC_IDENTITY_SYSTEMS = new Set(['geonames', 'natural-earth-populated-places', 'pleiades'])

/**
 * The identity a source states, or null when the value is missing or a placeholder: empty,
 * "-99", zero or negative numbers in any system, and anything but a positive number (or a
 * Wikidata Q-id) in the numeric systems.
 */
export function usableIdentityValue(system, value) {
  const text = cleanText(value)
  if (!text) return null
  if (/^[-+]?\d+$/.test(text) && Number(text) <= 0) return null
  if (NUMERIC_IDENTITY_SYSTEMS.has(system) && !/^[1-9]\d*$/.test(text)) return null
  if (system === 'wikidata' && !/^Q[1-9]\d*$/.test(text)) return null
  return text
}

// The great-circle distance between two points, in kilometres.
export function distanceKm(longitude1, latitude1, longitude2, latitude2) {
  const radians = Math.PI / 180
  const deltaLatitude = (latitude2 - latitude1) * radians
  const deltaLongitude = (longitude2 - longitude1) * radians
  const haversine = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(latitude1 * radians) * Math.cos(latitude2 * radians) * Math.sin(deltaLongitude / 2) ** 2
  return 2 * 6_371 * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

// A name as the nearby-name join compares it: accents, case, punctuation and spacing aside
// ("Córdoba" is "Cordoba", "Nizhny-Tagil" is "Nizhny Tagil"), so the two sources' spellings of
// one name meet.
export function foldedPlaceName(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFKC')
    .toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

// The key two names of one place share in the nearby-name join: the folded name without its
// spaces and without a trailing "City", which one source writes and the other leaves off
// ("Ho Chi Minh City" and "Ho Chi Minh", "T'ainan" and "Tainan City", "'s-Hertogenbosch" and
// "s'Hertogenbosch"). Empty when nothing is left.
export function nearbyJoinKey(value) {
  return foldedPlaceName(value).replace(/(?:^| )city$/u, '').replaceAll(' ', '')
}

// Natural Earth's POP2020 field carries the UN urban-agglomeration value in
// thousands. Store population claims as people, like the Reba sources.
export function naturalEarthPopulation2020(value) {
  const thousands = optionalNumber(value)
  return thousands === null ? null : Math.round(thousands * NATURAL_EARTH_POPULATION_UNIT)
}

export function hasSettlementPack(assetPaths) {
  return SETTLEMENT_PACK_ASSET_IDS.every((assetId) => typeof assetPaths?.[assetId] === 'string')
}

export function canonicalSettlementKey(value) {
  const text = String(value ?? '').trim().replace(/^settlement:/, '')
  if (!text || text.length > 120 || !/^[\p{L}\p{N}][\p{L}\p{N}._:-]*$/u.test(text)) {
    throw new Error(`SETTLEMENT_CANONICAL_KEY_INVALID:${String(value ?? '')}`)
  }
  return text
}

// Reba et al.'s published combining script defines cityid as City plus latitude
// and longitude rounded to one decimal place. This exact key joins the three
// population datasets. No name-distance or coordinate-distance join is used.
export function rebaCityId(city, latitude, longitude) {
  const label = cleanText(city)
  if (!label) throw new Error('SETTLEMENT_REBA_CITY_MISSING')
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error(`SETTLEMENT_REBA_COORDINATE_INVALID:${label}`)
  return `${label}_${formatRoundedOne(latitude)}_${formatRoundedOne(longitude)}`
}

export function populationYearFromColumn(column) {
  const match = /^(BC|AD)_(\d+)$/.exec(String(column ?? ''))
  if (!match) return null
  const magnitude = Number(match[2])
  if (!Number.isSafeInteger(magnitude) || magnitude < 1) throw new Error(`SETTLEMENT_POPULATION_YEAR_INVALID:${column}`)
  return match[1] === 'BC' ? internalYearFromBce(magnitude) : internalYearFromCe(magnitude)
}

export function periodNameFromPleiades(name) {
  const romanized = cleanText(name?.romanized)
  if (romanized) return romanized.split(',')[0].trim()
  return cleanText(name?.attested ?? name?.value)
}

export async function ingestSettlements(database, assetPaths) {
  if (!hasSettlementPack(assetPaths)) return emptySettlementSummary()

  const reviewed = parseReviewedClaims(JSON.parse(await readFile(assetPaths['settlement-claims'], 'utf8')))
  const reviewedSourceCount = insertReviewedSources(database, reviewed)
  const pleiadesPlaces = assetPaths.pleiades
    ? await loadReviewedPleiades(assetPaths.pleiades, reviewed)
    : new Map()
  const registry = new SettlementRegistry(reviewed, pleiadesPlaces)
  const populationClaims = []
  const sourceDomains = new Map()
  const sourceRows = {}

  for (const plan of SOURCE_PLANS) {
    let sourceRecord = 0
    for await (const rawRow of streamCsvObjects(createReadStream(assetPaths[plan.assetId]), { encoding: plan.encoding })) {
      sourceRecord += 1
      const city = cleanRebaText(rawRow.City)
      const country = cleanRebaText(rawRow.Country)
      const latitude = optionalNumber(rawRow.Latitude)
      const longitude = optionalNumber(rawRow.Longitude)
      if (!city || latitude === null || longitude === null || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        throw new Error(`SETTLEMENT_REBA_ROW_INVALID:${plan.id}:${sourceRecord}`)
      }
      const cityId = rebaCityId(city, latitude, longitude)
      const settlement = registry.forRebaCity({ cityId, city, country, latitude, longitude })
      settlement.identities.set(identityKey('reba-cityid', cityId), identityClaim('reba-cityid', cityId))
      addMapSet(settlement.rebaNames, city, plan.id)
      const otherName = cleanRebaText(rawRow.OtherName)
      if (otherName) addMapSet(settlement.rebaNames, otherName, plan.id)
      const certainty = optionalInteger(rawRow.Certainty)
      for (const [column, rawPopulation] of Object.entries(rawRow)) {
        const observationYear = populationYearFromColumn(column)
        if (observationYear === null || String(rawPopulation ?? '').trim() === '') continue
        const population = Number(rawPopulation)
        if (!Number.isFinite(population) || population < 0) {
          throw new Error(`SETTLEMENT_POPULATION_INVALID:${plan.id}:${sourceRecord}:${column}`)
        }
        populationClaims.push({
          settlement,
          sourceId: plan.id,
          sourceRecord: String(sourceRecord),
          sourceCity: city,
          sourceCountry: country,
          observationYear,
          sourceYear: column,
          population,
          certainty,
          longitude,
          latitude,
        })
        includeDomainYear(sourceDomains, plan.id, observationYear)
        settlement.observationYears.push(observationYear)
      }
    }
    sourceRows[plan.id] = sourceRecord
  }

  const naturalEarth = parseNaturalEarthLayer(await readFile(assetPaths['natural-earth-populated-places']))
  const naturalEarthSummary = registry.addNaturalEarth(naturalEarth.features, populationClaims, sourceDomains)
  // Natural Earth is explicitly a modern-only source, but its published 2020
  // observation remains the nearest observation in later selectable years.
  // The settlement validity row still prevents it appearing before 2020.
  if (sourceDomains.has('natural-earth-populated-places')) {
    sourceDomains.get('natural-earth-populated-places').max = 9_999
  }
  registry.finishDerivedValidity()

  const inserted = insertSettlementRows(database, registry, populationClaims, sourceDomains)
  return {
    installed: true,
    reviewedSettlements: reviewed.settlements.length,
    reviewedSources: reviewedSourceCount,
    settlements: inserted.settlements,
    identities: inserted.identities,
    names: inserted.names,
    populationClaims: inserted.populationClaims,
    capitalClaims: inserted.capitalClaims,
    rankPeriods: inserted.rankPeriods,
    pleiadesNames: inserted.pleiadesNames,
    naturalEarthRows: naturalEarth.features.length,
    sourceRows: { ...sourceRows, 'natural-earth-populated-places': naturalEarth.features.length },
    naturalEarthMatchedByReviewedIdentity: naturalEarthSummary.reviewed,
    naturalEarthMatchedByPublishedCityKey: naturalEarthSummary.publishedKey,
    naturalEarthMatchedByNearbyName: naturalEarthSummary.nearbyName,
    naturalEarthAmbiguous: naturalEarthSummary.ambiguous,
    naturalEarthSeparate: naturalEarthSummary.separate,
    naturalEarthPresentDaySuccessors: naturalEarthSummary.successors,
    minYear: inserted.minYear,
    maxYear: inserted.maxYear,
  }
}

// The reviewed crosswalk retains the exact record behind every coordinate,
// identity, name, validity period, and capital relation. Register those
// records as first-class sources so feature details can resolve a claim's
// sourceIds to a reader-facing label, rights statement, and pinned URL.
// Dataset-level rows inserted by the builder win on an id collision.
function insertReviewedSources(database, reviewed) {
  const insert = database.prepare(`
    INSERT OR IGNORE INTO sources (
      id, label, version, source_url, license_id, license_url,
      attribution, retrieved_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const source of [...reviewed.sources].sort((first, second) => first.id.localeCompare(second.id))) {
    const rights = reviewedSourceRights(source)
    insert.run(
      requiredText(source.id, 'SETTLEMENT_REVIEWED_SOURCE_ID_MISSING'),
      requiredText(source.name, `SETTLEMENT_REVIEWED_SOURCE_LABEL_MISSING:${source.id}`),
      source.revisionId === null || source.revisionId === undefined
        ? reviewed.reviewedAt
        : `revision-${source.revisionId}`,
      requiredText(source.revisionUrl ?? source.sourceUrl, `SETTLEMENT_REVIEWED_SOURCE_URL_MISSING:${source.id}`),
      rights.id,
      rights.url,
      source.name,
      requiredText(source.retrievedAt ?? reviewed.reviewedAt, `SETTLEMENT_REVIEWED_SOURCE_DATE_MISSING:${source.id}`),
      JSON.stringify({
        rights: source.rights,
        sourceUrl: source.sourceUrl,
        revisionUrl: source.revisionUrl,
        revisionId: source.revisionId,
        reviewedSnapshot: 'settlement-claims',
      }),
    )
  }
  return reviewed.sources.length
}

function reviewedSourceRights(source) {
  if (source.rights === 'CC BY 4.0') {
    return { id: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/' }
  }
  if (source.rights === 'CC BY 3.0') {
    return { id: 'CC-BY-3.0', url: 'https://creativecommons.org/licenses/by/3.0/' }
  }
  if (source.rights === 'CC0 1.0') {
    return { id: 'CC0-1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' }
  }
  if (source.rights === 'Public domain') {
    return { id: 'Public-Domain', url: source.sourceUrl }
  }
  return { id: 'Citation-only', url: source.sourceUrl }
}

class SettlementRegistry {
  constructor(reviewed, pleiadesPlaces) {
    this.settlements = new Map()
    this.identityToKey = new Map()
    this.rebaCoordinateNames = new Map()
    this.pleiadesPlaces = pleiadesPlaces

    for (const claim of reviewed.settlements) {
      const key = canonicalSettlementKey(claim.id)
      if (this.settlements.has(key)) throw new Error(`SETTLEMENT_CANONICAL_KEY_DUPLICATE:${key}`)
      const successor = claim.successorValidity ?? null
      const semanticValidity = successor
        ? combinedSuccessorValidity(claim.validity, successor)
        : claim.validity ?? {}
      const seed = createSettlementSeed({
        key,
        label: requiredText(successor?.label ?? claim.label, `SETTLEMENT_LABEL_MISSING:${key}`),
        longitude: requiredCoordinate(claim.coordinates?.longitude, -180, 180, `SETTLEMENT_LONGITUDE_INVALID:${key}`),
        latitude: requiredCoordinate(claim.coordinates?.latitude, -90, 90, `SETTLEMENT_LATITUDE_INVALID:${key}`),
        validFrom: optionalInteger(semanticValidity.startYear),
        validTo: optionalInteger(semanticValidity.endYear),
        validityPrecision: cleanText(semanticValidity.precision),
        coordinateClaim: claim.coordinates ?? {},
        validityClaim: semanticValidity,
        reviewedClaim: claim,
      })
      this.settlements.set(key, seed)
      for (const identity of claim.identities ?? []) {
        const system = cleanText(identity.system)
        const value = cleanText(identity.value)
        if (!system || !value) throw new Error(`SETTLEMENT_IDENTITY_INVALID:${key}`)
        // A placeholder id names nothing, so it can never join this city to another.
        if (!usableIdentityValue(system, value)) continue
        this.addIdentity(seed, identity)
      }
      if (successor) {
        seed.reviewedNames.push(
          phaseNameClaim(`historical-label:${key}`, claim.label, claim.validity, claim.labelSourceIds, 'reviewed settlement phase'),
          phaseNameClaim(`successor-label:${key}`, successor.label, successor, successor.sourceIds, 'reviewed successor phase'),
        )
      }
      for (const name of claim.names ?? []) seed.reviewedNames.push(name)
      appendAll(seed.capitalClaims, claim.capitalClaims)
      const pleiadesId = identityValue(seed, 'pleiades')
      const pleiades = pleiadesId ? pleiadesPlaces.get(pleiadesId) : null
      seed.pleiadesId = pleiadesId
      if (pleiades) {
        for (const name of pleiades.names ?? []) seed.pleiadesNames.push(name)
      }
      seed.wikidataId = identityValue(seed, 'wikidata')
    }
  }

  addIdentity(settlement, claim) {
    const system = requiredText(claim.system, 'SETTLEMENT_IDENTITY_SYSTEM_MISSING')
    const value = requiredText(claim.value, 'SETTLEMENT_IDENTITY_VALUE_MISSING')
    const key = identityKey(system, value)
    const existing = this.identityToKey.get(key)
    if (existing && existing !== settlement.key) throw new Error(`SETTLEMENT_IDENTITY_CONFLICT:${system}:${value}`)
    this.identityToKey.set(key, settlement.key)
    settlement.identities.set(key, identityClaim(system, value, claim))
  }

  forRebaCity({ cityId, city, country, latitude, longitude }) {
    const reviewedKey = this.identityToKey.get(identityKey('reba-cityid', cityId))
    if (reviewedKey) {
      const reviewed = this.settlements.get(reviewedKey)
      reviewed.country ??= country
      return reviewed
    }
    const key = `reba:${shortHash(cityId)}`
    let settlement = this.settlements.get(key)
    if (!settlement) {
      settlement = createSettlementSeed({ key, label: city, longitude, latitude, country })
      this.settlements.set(key, settlement)
    }
    const coordinateName = `${normalizedExactName(city)}|${coordinateKey(latitude, longitude)}`
    addMapSet(this.rebaCoordinateNames, coordinateName, key)
    return settlement
  }

  // The history-table cities a Natural Earth place may be the same place as, by every name
  // the tables give them (City and OtherName, each spelling of a list). Reviewed cities are
  // left out: their review names the Natural Earth place they are, if any. An OtherName that
  // differently named cities share is the state or province they lie in ("Texas" for Dallas,
  // Houston and Galveston), not a name of any of them.
  nearbyNameCandidates() {
    if (this.namedHistoricalCities) return this.namedHistoricalCities
    const regions = sharedOtherNames(this.settlements.values())
    const byName = new Map()
    for (const settlement of this.settlements.values()) {
      if (settlement.reviewedClaim) continue
      for (const name of settlement.rebaNames.keys()) {
        for (const part of name.split(',')) {
          const key = nearbyJoinKey(part)
          if (key && !regions.has(key)) addMapSet(byName, key, settlement)
        }
      }
    }
    this.namedHistoricalCities = byName
    return byName
  }

  // The history-table city of the same name within NEARBY_NAME_JOIN_KM that no Natural Earth
  // place has joined yet, the nearest first; null when there is none.
  nearbyNamedCity(names, longitude, latitude) {
    const byName = this.nearbyNameCandidates()
    let best = null
    for (const name of names) {
      for (const settlement of byName.get(nearbyJoinKey(name)) ?? []) {
        if (settlement.hasModernReference) continue
        const distance = distanceKm(longitude, latitude, settlement.longitude, settlement.latitude)
        if (distance > NEARBY_NAME_JOIN_KM) continue
        if (!best || distance < best.distance || (distance === best.distance && settlement.key < best.settlement.key)) best = { settlement, distance }
      }
    }
    return best?.settlement ?? null
  }

  addNaturalEarth(features, populationClaims, sourceDomains) {
    const summary = { reviewed: 0, publishedKey: 0, nearbyName: 0, ambiguous: 0, separate: 0, successors: 0 }
    const qualifiers = naturalEarthQualifiers(features)
    let record = 0
    for (const feature of features) {
      record += 1
      const properties = withoutQualifier(feature.properties ?? {}, qualifiers)
      const coordinates = feature.geometry?.[0]?.[0]
      const longitude = Number(coordinates?.[0])
      const latitude = Number(coordinates?.[1])
      const naturalEarthId = usableIdentityValue('natural-earth-populated-places', properties.NE_ID) ?? String(record)
      const wikidataId = usableIdentityValue('wikidata', properties.WIKIDATAID)
      const geonamesId = usableIdentityValue('geonames', properties.GEONAMESID)
      let key = this.identityToKey.get(identityKey('natural-earth-populated-places', naturalEarthId))
        ?? (wikidataId ? this.identityToKey.get(identityKey('wikidata', wikidataId)) : null)
        ?? (geonamesId ? this.identityToKey.get(identityKey('geonames', geonamesId)) : null)
      // A reviewed city that ended (Tenochtitlan, 1325-1521) and has no reviewed successor is
      // not the place Natural Earth draws today: that place (Mexico City) stands on its own,
      // and the reviewed city keeps every identity its review gives it.
      const endedReviewed = key ? this.settlements.get(key) : null
      const presentDaySuccessor = Boolean(endedReviewed?.reviewedClaim && endedReviewed.validTo !== null)
      if (presentDaySuccessor) {
        key = `ne:${naturalEarthId}`
        summary.successors += 1
      } else if (key) {
        summary.reviewed += 1
      }
      if (!key) {
        const candidates = new Set()
        for (const name of naturalEarthNames(properties)) {
          for (const candidate of this.rebaCoordinateNames.get(`${normalizedExactName(name)}|${coordinateKey(latitude, longitude)}`) ?? []) {
            candidates.add(candidate)
          }
        }
        if (candidates.size === 1) {
          key = [...candidates][0]
          summary.publishedKey += 1
        } else if (candidates.size > 1) {
          summary.ambiguous += 1
        }
      }
      if (!key) {
        const nearby = this.nearbyNamedCity(naturalEarthNames(properties), longitude, latitude)
        if (nearby) {
          key = nearby.key
          summary.nearbyName += 1
        }
      }
      if (!key) {
        key = `ne:${naturalEarthId}`
        summary.separate += 1
      }
      let settlement = this.settlements.get(key)
      if (!settlement) {
        settlement = createSettlementSeed({
          key,
          label: naturalEarthLabel(properties),
          longitude,
          latitude,
          country: cleanText(properties.ADM0NAME),
          validFrom: NATURAL_EARTH_REFERENCE_YEAR,
          validTo: null,
          validityPrecision: 'year',
          validityClaim: { interpretation: 'Present-day reference only', sourceYear: NATURAL_EARTH_REFERENCE_YEAR },
        })
        this.settlements.set(key, settlement)
      }
      settlement.naturalEarthId ??= naturalEarthId
      settlement.hasModernReference = true
      settlement.minZoom ??= optionalNumber(properties.MIN_ZOOM)
      // Today's country, as Natural Earth names it, for every place it draws.
      settlement.country = cleanText(properties.ADM0NAME) ?? settlement.country
      // Natural Earth's own statement of which Wikidata item it draws, for the card's links,
      // even when a reviewed city already holds that identity.
      if (presentDaySuccessor) settlement.wikidataId ??= wikidataId
      const statement = (sourceProperty) => ({ sourceIds: ['natural-earth-populated-places'], sourceProperty, statementId: naturalEarthId })
      this.addNaturalEarthIdentity(settlement, 'natural-earth-populated-places', naturalEarthId, statement('NE_ID'))
      if (wikidataId && this.addNaturalEarthIdentity(settlement, 'wikidata', wikidataId, statement('WIKIDATAID'))) settlement.wikidataId ??= wikidataId
      if (geonamesId) this.addNaturalEarthIdentity(settlement, 'geonames', geonamesId, statement('GEONAMESID'))
      for (const name of naturalEarthNames(properties)) settlement.naturalEarthNames.add(name)
      for (const name of naturalEarthOwnNames(properties)) settlement.naturalEarthOwnNames.add(name)
      const population = naturalEarthPopulation2020(properties.POP2020)
      if (population !== null && population > 0) {
        populationClaims.push({
          settlement,
          sourceId: 'natural-earth-populated-places',
          sourceRecord: naturalEarthId,
          sourceCity: naturalEarthLabel(properties),
          sourceCountry: cleanText(properties.ADM0NAME),
          observationYear: NATURAL_EARTH_REFERENCE_YEAR,
          sourceYear: 'POP2020',
          population,
          certainty: null,
          longitude,
          latitude,
        })
        includeDomainYear(sourceDomains, 'natural-earth-populated-places', NATURAL_EARTH_REFERENCE_YEAR)
        settlement.observationYears.push(NATURAL_EARTH_REFERENCE_YEAR)
      }
      if (presentDaySuccessor) this.continueAfterReviewedEnd(endedReviewed, settlement, populationClaims)
      if (Number(properties.ADM0CAP) === 1) {
        settlement.capitalClaims.push({
          territoryId: cleanText(properties.ADM0_A3) ?? cleanText(properties.SOV_A3) ?? 'present-day-country',
          territoryLabel: cleanText(properties.ADM0NAME) ?? cleanText(properties.SOV0NAME),
          scope: 'present-day country',
          startYear: NATURAL_EARTH_REFERENCE_YEAR,
          endYear: null,
          sourceIds: ['natural-earth-populated-places'],
          sourceProperty: 'ADM0CAP',
          statementId: naturalEarthId,
        })
      }
    }
    return summary
  }

  // The history tables file their observations of a place under the reviewed city its
  // coordinates and name match, even after that city's reviewed end (Mexico City's from 1524
  // on, under Tenochtitlan, 1325-1521). Those later observations belong to the present-day
  // place that succeeds it, which is then on the map from the first of them.
  continueAfterReviewedEnd(ended, successor, populationClaims) {
    const later = populationClaims.filter((claim) => claim.settlement === ended && claim.observationYear > ended.validTo)
    if (later.length === 0) return
    for (const claim of later) {
      claim.settlement = successor
      addMapSet(successor.rebaNames, claim.sourceCity, claim.sourceId)
    }
    ended.observationYears = ended.observationYears.filter((year) => year <= ended.validTo)
    appendAll(successor.observationYears, later.map((claim) => claim.observationYear))
    successor.validFrom = minBy(later, (claim) => claim.observationYear, successor.validFrom ?? Number.POSITIVE_INFINITY)
    successor.validityPrecision = 'published observations'
    successor.validityClaim = {
      interpretation: 'Presence begins at the first published population observation after the reviewed city it succeeds ends.',
      succeeds: ended.key,
      succeededEndYear: ended.validTo,
    }
  }

  // An identity Natural Earth states for a place, held by that place unless another city
  // already holds it (a reviewed city, or an earlier place with the same id). True when held.
  addNaturalEarthIdentity(settlement, system, value, claim) {
    const key = identityKey(system, value)
    const holder = this.identityToKey.get(key)
    if (holder && holder !== settlement.key) return false
    if (!settlement.identities.has(key)) settlement.identities.set(key, identityClaim(system, value, claim))
    this.identityToKey.set(key, settlement.key)
    return true
  }

  finishDerivedValidity() {
    for (const settlement of this.settlements.values()) {
      if (settlement.reviewedClaim || settlement.validFrom !== null || settlement.validTo !== null) continue
      if (settlement.observationYears.length === 0) continue
      settlement.validFrom = minNumber(settlement.observationYears)
      settlement.validTo = settlement.hasModernReference ? null : maxNumber(settlement.observationYears)
      settlement.validityPrecision = 'published observations'
      settlement.validityClaim = {
        interpretation: 'Presence is bounded by the first and last published population observations for this unreviewed source identity.',
      }
    }
  }
}

function insertSettlementRows(database, registry, populationClaims, sourceDomains) {
  const insertSettlement = database.prepare(`
    INSERT INTO settlements (
      canonical_key, label, longitude, latitude, valid_from, valid_to, validity_precision,
      valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
      valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
      country, natural_earth_id, wikidata_id, pleiades_id, min_zoom,
      coordinate_claim_json, validity_claim_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const insertIdentity = database.prepare('INSERT OR IGNORE INTO settlement_identities (settlement_id, system, value, claim_json) VALUES (?, ?, ?, ?)')
  const insertName = database.prepare(`
    INSERT OR IGNORE INTO settlement_names (
      settlement_id, source_id, source_record, name, attested_name, language, name_type,
      valid_from, valid_to,
      valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
      valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
      claim_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertCapital = database.prepare(`
    INSERT INTO settlement_capital_claims (
      settlement_id, source_id, territory_id, territory_label, scope, valid_from, valid_to,
      valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
      valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
      claim_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const ordered = [...registry.settlements.values()].sort((first, second) => first.key.localeCompare(second.key))
  let identityCount = 0
  let nameCount = 0
  let capitalCount = 0
  let pleiadesNameCount = 0
  let minYear = Number.POSITIVE_INFINITY
  let maxYear = Number.NEGATIVE_INFINITY
  for (const settlement of ordered) {
    const settlementStart = temporalMetadata(
      settlement.validFrom, settlement.validityPrecision, settlement.validityClaim?.sourceStartTime,
    )
    const settlementEnd = temporalMetadata(
      settlement.validTo, settlement.validityPrecision, settlement.validityClaim?.sourceEndTime,
    )
    const result = insertSettlement.run(
      settlement.key,
      settlement.label,
      settlement.longitude,
      settlement.latitude,
      settlement.validFrom,
      settlement.validTo,
      settlement.validityPrecision,
      ...temporalMetadataValues(settlementStart),
      ...temporalMetadataValues(settlementEnd),
      settlement.country,
      settlement.naturalEarthId,
      settlement.wikidataId,
      settlement.pleiadesId,
      settlement.minZoom,
      JSON.stringify(settlement.coordinateClaim ?? {}),
      JSON.stringify(settlement.validityClaim ?? {}),
    )
    settlement.databaseId = Number(result.lastInsertRowid)
    insertBounds.run(settlement.databaseId, settlement.longitude, settlement.longitude, settlement.latitude, settlement.latitude)
    for (const identity of [...settlement.identities.values()].sort(compareIdentity)) {
      insertIdentity.run(settlement.databaseId, identity.system, identity.value, JSON.stringify(identity.claim ?? {}))
      identityCount += 1
    }
    for (const name of settlement.reviewedNames) {
      const value = cleanText(name.value ?? name.name)
      if (!value) continue
      const start = temporalMetadata(name.startYear, name.precision, name.sourceStartTime)
      const end = temporalMetadata(name.endYear, name.precision, name.sourceEndTime)
      insertName.run(
        settlement.databaseId, 'settlement-claims', cleanText(name.id), value, cleanText(name.attested),
        cleanText(name.language), cleanText(name.nameType), optionalInteger(name.startYear), optionalInteger(name.endYear),
        ...temporalMetadataValues(start), ...temporalMetadataValues(end), JSON.stringify(name),
      )
      nameCount += 1
    }
    for (const name of settlement.pleiadesNames) {
      const value = periodNameFromPleiades(name)
      if (!value) continue
      const start = temporalMetadata(name.startYear, 'year', null)
      const end = temporalMetadata(name.endYear, 'year', null)
      insertName.run(
        settlement.databaseId, 'pleiades', cleanText(name.id ?? name.uri), value, cleanText(name.attested),
        cleanText(name.language), cleanText(name.nameType), optionalInteger(name.startYear), optionalInteger(name.endYear),
        ...temporalMetadataValues(start), ...temporalMetadataValues(end), JSON.stringify(name),
      )
      nameCount += 1
      pleiadesNameCount += 1
    }
    for (const [value, sourceIds] of [...settlement.rebaNames].sort(([first], [second]) => first.localeCompare(second))) {
      for (const sourceId of [...sourceIds].sort()) {
        insertName.run(
          settlement.databaseId, sourceId, `reba-name-${shortHash(`${sourceId}:${value}`)}`, value, null, null,
          'source spelling', null, null, ...temporalMetadataValues(null), ...temporalMetadataValues(null), '{}',
        )
        nameCount += 1
      }
    }
    for (const [index, value] of [...settlement.naturalEarthNames].sort().entries()) {
      const start = temporalMetadata(NATURAL_EARTH_REFERENCE_YEAR, 'year', null)
      // The place's own name today, or another name Natural Earth gives beside it (often an
      // older one: "Bombay" beside Mumbai, "Breslau" beside Wrocław).
      const nameType = settlement.naturalEarthOwnNames.has(value) ? 'present-day name' : 'present-day alternate name'
      insertName.run(
        settlement.databaseId, 'natural-earth-populated-places', `natural-earth-name-${index}`, value, null, null,
        nameType, NATURAL_EARTH_REFERENCE_YEAR, null, ...temporalMetadataValues(start), ...temporalMetadataValues(null), '{}',
      )
      nameCount += 1
    }
    for (const capital of settlement.capitalClaims) {
      const territoryId = cleanText(capital.territoryId)
      if (!territoryId) throw new Error(`SETTLEMENT_CAPITAL_TERRITORY_MISSING:${settlement.key}`)
      const start = temporalMetadata(capital.startYear, precisionFromSourceTime(capital.qualifierStartTime), capital.qualifierStartTime)
      const end = temporalMetadata(capital.endYear, precisionFromSourceTime(capital.qualifierEndTime), capital.qualifierEndTime)
      insertCapital.run(
        settlement.databaseId,
        primaryCapitalSourceId(capital),
        territoryId,
        cleanText(capital.territoryLabel),
        cleanText(capital.scope),
        optionalInteger(capital.startYear),
        optionalInteger(capital.endYear),
        ...temporalMetadataValues(start),
        ...temporalMetadataValues(end),
        JSON.stringify(capital),
      )
      capitalCount += 1
    }
    for (const year of [settlement.validFrom, settlement.validTo]) {
      if (Number.isInteger(year)) {
        minYear = Math.min(minYear, year)
        maxYear = Math.max(maxYear, year)
      }
    }
  }

  const insertPopulation = database.prepare(`
    INSERT INTO settlement_population_claims (
      settlement_id, source_id, source_record, source_city, source_country,
      observation_year, source_year, population, certainty, longitude, latitude
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertedClaims = []
  for (const claim of populationClaims.sort(comparePopulationClaim)) {
    const result = insertPopulation.run(
      claim.settlement.databaseId,
      claim.sourceId,
      claim.sourceRecord,
      claim.sourceCity,
      claim.sourceCountry,
      claim.observationYear,
      claim.sourceYear,
      claim.population,
      claim.certainty,
      claim.longitude,
      claim.latitude,
    )
    insertedClaims.push({ ...claim, id: Number(result.lastInsertRowid) })
  }
  const rankPeriods = insertRankPeriods(database, insertedClaims, sourceDomains)
  return {
    settlements: ordered.length,
    identities: identityCount,
    names: nameCount,
    pleiadesNames: pleiadesNameCount,
    populationClaims: insertedClaims.length,
    capitalClaims: capitalCount,
    rankPeriods,
    minYear: Number.isFinite(minYear) ? minYear : null,
    maxYear: Number.isFinite(maxYear) ? maxYear : null,
  }
}

function insertRankPeriods(database, claims, sourceDomains) {
  const groups = new Map()
  for (const claim of claims) addMapArray(groups, `${claim.settlement.databaseId}|${claim.sourceId}`, claim)
  const insert = database.prepare(`
    INSERT INTO settlement_rank_periods (
      settlement_id, population_claim_id, source_id, valid_from, valid_to, observation_year, population
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  let count = 0
  for (const group of [...groups.values()]) {
    const byYear = new Map()
    for (const claim of group.sort(comparePopulationClaim)) {
      const existing = byYear.get(claim.observationYear)
      if (!existing || comparePreferredSameYear(claim, existing) < 0) byYear.set(claim.observationYear, claim)
    }
    const selected = [...byYear.values()].sort((first, second) => first.observationYear - second.observationYear)
    const domain = sourceDomains.get(selected[0].sourceId)
    domain.reach ??= sourceObservationReach(domain.years)
    const bounds = rankPeriodBounds(selected.map((claim) => claim.observationYear), domain)
    for (const [index, claim] of selected.entries()) {
      const [validFrom, validTo] = bounds[index]
      insert.run(claim.settlement.databaseId, claim.id, claim.sourceId, validFrom, validTo, claim.observationYear, claim.population)
      count += 1
    }
  }
  return count
}

/**
 * How far one of a source's counts may stand for the years beside it: half the source's widest
 * step between the dates it lists. A city a source leaves out of its lists for longer than
 * that went uncounted there. Infinity for a source with one date.
 */
export function sourceObservationReach(observationYears) {
  const years = [...new Set(observationYears)].sort((first, second) => first - second)
  let widest = 0
  for (let index = 1; index < years.length; index += 1) widest = Math.max(widest, years[index] - years[index - 1])
  return widest > 0 ? Math.floor(widest / 2) : Number.POSITIVE_INFINITY
}

/**
 * The years each of one city's counts in one source stands for, given the city's observation
 * years in ascending order and the source's domain ({ min, max, reach }). Between two counts
 * each stands for the years halfway to the other, and the first and last reach toward the
 * source's own first and last dates, but never further than the source's reach, so a count is
 * not carried across a long silence: Chandler counts Memphis in Egypt in 430 BCE and then only
 * in 1975, and neither count says how many lived there in 1627; Modelski's last count for it,
 * 300 BCE, says nothing of 900 CE. The settlement's own years bound them further.
 */
export function rankPeriodBounds(observationYears, domain) {
  const reach = domain.reach ?? Number.POSITIVE_INFINITY
  return observationYears.map((year, index) => {
    const previous = observationYears[index - 1]
    const next = observationYears[index + 1]
    const validFrom = Math.max(previous === undefined ? domain.min : Math.floor((previous + year) / 2) + 1, year - reach)
    const validTo = Math.min(next === undefined ? domain.max : Math.floor((year + next) / 2), year + reach)
    return [validFrom, validTo]
  })
}

async function loadReviewedPleiades(archivePath, reviewed) {
  const ids = [...new Set(reviewed.settlements.flatMap((settlement) =>
    (settlement.identities ?? []).filter((identity) => identity.system === 'pleiades').map((identity) => String(identity.value))))].sort()
  if (ids.length === 0) return new Map()
  const paths = new Map(ids.map((id) => [pleiadesShardPath(PLEIADES_ROOT, id), id]))
  const entries = await readTarGzipEntries(archivePath, new Set(paths.keys()))
  const places = new Map()
  for (const [path, id] of paths) {
    const bytes = entries.get(path)
    if (!bytes) throw new Error(`SETTLEMENT_PLEIADES_ENTRY_MISSING:${id}`)
    const place = parsePleiadesPlaceJson(bytes)
    if (!(place.placeTypes ?? []).some((type) => SETTLEMENT_PLEIADES_TYPES.has(String(type).toLowerCase()))) continue
    places.set(id, place)
  }
  return places
}

function parseReviewedClaims(value) {
  if (value?.schemaVersion !== 2 || !Array.isArray(value.sources) || !Array.isArray(value.settlements)) {
    throw new Error('SETTLEMENT_CLAIMS_INVALID')
  }
  if (value.calendar !== 'Signed astronomical integer years; 0 is 1 BCE.') {
    throw new Error('SETTLEMENT_CLAIMS_CALENDAR_INVALID')
  }
  const sourceIds = new Set(value.sources.map((source) => source.id))
  if (sourceIds.size !== value.sources.length || sourceIds.has(undefined)) throw new Error('SETTLEMENT_CLAIMS_SOURCES_INVALID')
  for (const settlement of value.settlements) {
    canonicalSettlementKey(settlement.id)
    for (const sourceId of claimSourceIds(settlement)) {
      if (!sourceIds.has(sourceId) && sourceId !== 'natural-earth-populated-places') {
        throw new Error(`SETTLEMENT_CLAIM_SOURCE_UNKNOWN:${sourceId}`)
      }
    }
  }
  return value
}

function claimSourceIds(settlement) {
  return [
    ...(settlement.labelSourceIds ?? []),
    ...(settlement.coordinates?.sourceIds ?? []),
    ...(settlement.validity?.sourceIds ?? []),
    ...(settlement.successorValidity?.sourceIds ?? []),
    ...(settlement.identities ?? []).flatMap((identity) => identity.sourceIds ?? []),
    ...(settlement.names ?? []).flatMap((name) => name.sourceIds ?? []),
    ...(settlement.capitalClaims ?? []).flatMap((claim) => claim.sourceIds ?? []),
  ]
}

function combinedSuccessorValidity(historical, successor) {
  return {
    startYear: historical?.startYear ?? null,
    endYear: successor.endYear ?? null,
    precision: historical?.precision ?? successor.precision ?? 'year',
    sourceIds: [...new Set([
      ...(historical?.sourceIds ?? []),
      ...(successor.sourceIds ?? []),
    ])],
    sourceProperty: 'reviewed historical and successor settlement phases',
    statementId: null,
    sourceStartTime: historical?.sourceStartTime ?? null,
    sourceEndTime: successor.sourceEndTime ?? null,
    historicalPhase: historical,
    successorPhase: successor,
    interpretation: 'The historical named entity and its explicitly reviewed modern successor share one stable settlement identity; their name periods remain separate.',
  }
}

function phaseNameClaim(id, value, phase, labelSourceIds, nameType) {
  return {
    id,
    value,
    language: 'en',
    nameType,
    startYear: phase?.startYear ?? null,
    endYear: phase?.endYear ?? null,
    precision: phase?.precision ?? 'year',
    sourceIds: [...new Set([...(labelSourceIds ?? []), ...(phase?.sourceIds ?? [])])],
    sourceProperty: phase?.sourceProperty ?? null,
    statementId: phase?.statementId ?? null,
    sourceStartTime: phase?.sourceStartTime ?? null,
    sourceEndTime: phase?.sourceEndTime ?? null,
  }
}

function createSettlementSeed({
  key, label, longitude, latitude, validFrom = null, validTo = null,
  validityPrecision = null, country = null, coordinateClaim = {}, validityClaim = {}, reviewedClaim = null,
}) {
  return {
    key,
    label,
    longitude,
    latitude,
    validFrom,
    validTo,
    validityPrecision,
    country,
    coordinateClaim,
    validityClaim,
    reviewedClaim,
    naturalEarthId: null,
    wikidataId: null,
    pleiadesId: null,
    minZoom: null,
    hasModernReference: false,
    identities: new Map(),
    reviewedNames: [],
    pleiadesNames: [],
    rebaNames: new Map(),
    naturalEarthNames: new Set(),
    naturalEarthOwnNames: new Set(),
    capitalClaims: [],
    observationYears: [],
    databaseId: null,
  }
}

function identityClaim(system, value, claim = {}) {
  return { system, value, claim }
}

function identityValue(settlement, system) {
  return [...settlement.identities.values()].find((identity) => identity.system === system)?.value ?? null
}

function identityKey(system, value) {
  return `${String(system).trim()}\u0000${String(value).trim()}`
}

function compareIdentity(first, second) {
  return first.system.localeCompare(second.system) || first.value.localeCompare(second.value)
}

function comparePopulationClaim(first, second) {
  return first.settlement.key.localeCompare(second.settlement.key)
    || first.sourceId.localeCompare(second.sourceId)
    || first.observationYear - second.observationYear
    || first.sourceRecord.localeCompare(second.sourceRecord, 'en', { numeric: true })
}

function comparePreferredSameYear(first, second) {
  const firstCertainty = Number.isInteger(first.certainty) ? first.certainty : 999
  const secondCertainty = Number.isInteger(second.certainty) ? second.certainty : 999
  return firstCertainty - secondCertainty
    || first.sourceRecord.localeCompare(second.sourceRecord, 'en', { numeric: true })
}

function includeDomainYear(domains, sourceId, year) {
  const domain = domains.get(sourceId)
  if (!domain) domains.set(sourceId, { min: year, max: year, years: new Set([year]) })
  else {
    domain.min = Math.min(domain.min, year)
    domain.max = Math.max(domain.max, year)
    domain.years.add(year)
  }
}

function naturalEarthLabel(properties) {
  return naturalEarthNames(properties)[0] ?? 'Present-day settlement'
}

// Natural Earth's NAMEPAR is a place's other name in parentheses ("Wrocław (Breslau)"), but
// for research stations it is the country that runs them ("Marambio Base (Argentina)"): a
// value that names a country, or that several places share, qualifies the place rather than
// naming it, and is not one of its names.
export function naturalEarthQualifiers(features) {
  const countries = new Set()
  const counts = new Map()
  for (const feature of features) {
    const properties = feature.properties ?? {}
    for (const field of ['ADM0NAME', 'SOV0NAME']) {
      const country = cleanText(properties[field])
      if (country) countries.add(foldedPlaceName(country))
    }
    const parenthesized = foldedPlaceName(cleanText(properties.NAMEPAR))
    if (parenthesized) counts.set(parenthesized, (counts.get(parenthesized) ?? 0) + 1)
  }
  return new Set([...counts].filter(([name, count]) => count > 1 || countries.has(name)).map(([name]) => name))
}

// A place's names without the qualifiers naturalEarthQualifiers finds: NAMEPAR itself, and the
// same qualifier in parentheses after its sorting or label name ("Vicecomodoro Marambio
// Station (Argentina)"). Natural Earth also cuts some alternate names short where an accented
// letter stood ("Ciudad de M" for Ciudad de México); such a name, ending in a lone letter, is
// left out.
function withoutQualifier(properties, qualifiers) {
  const cleaned = { ...properties }
  const parenthesized = foldedPlaceName(cleanText(properties.NAMEPAR))
  if (parenthesized && qualifiers.has(parenthesized)) cleaned.NAMEPAR = null
  for (const field of ['NAME', 'NAMEALT', 'NAMEASCII', 'NAME_EN', 'LABEL', 'LS_NAME']) {
    const value = cleanText(properties[field])
    const qualified = value ? /^(.*\S)\s*\(([^()]+)\)$/u.exec(value) : null
    if (qualified && qualifiers.has(foldedPlaceName(qualified[2]))) cleaned[field] = qualified[1]
  }
  if (/\s\p{L}$/u.test(cleanText(cleaned.NAMEALT) ?? '')) cleaned.NAMEALT = null
  return cleaned
}

// The OtherName values of the history tables that cities with different names share: the
// state or province they lie in ("Pennsylvania" for Philadelphia and Pittsburgh), keyed as
// the nearby-name join keys names.
function sharedOtherNames(settlements) {
  const labelsByName = new Map()
  for (const settlement of settlements) {
    const label = nearbyJoinKey(settlement.label)
    for (const name of settlement.rebaNames.keys()) {
      for (const part of name.split(',')) {
        const key = nearbyJoinKey(part)
        if (key && key !== label) addMapSet(labelsByName, key, label)
      }
    }
  }
  return new Set([...labelsByName].filter(([, labels]) => labels.size > 1).map(([key]) => key))
}

// A Natural Earth place's name today, in English (NAME_EN, else NAME). Its other fields give
// other names beside it: the local name, an ASCII spelling that can be an older name
// ("Rangoon" for Yangon), NAMEALT, NAMEPAR, and the sorting name LS_NAME.
function naturalEarthOwnNames(properties) {
  const own = cleanText(properties.NAME_EN) ?? cleanText(properties.NAME)
  return own ? [own] : []
}

function naturalEarthNames(properties) {
  const fields = ['NAME', 'NAMEPAR', 'NAMEALT', 'NAMEASCII', 'NAME_EN', 'LABEL', 'LS_NAME']
  return [...new Set(fields.map((field) => cleanText(properties[field])).filter(Boolean))]
}

function normalizedExactName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
}

function coordinateKey(latitude, longitude) {
  return `${formatRoundedOne(latitude)}|${formatRoundedOne(longitude)}`
}

function formatRoundedOne(value) {
  const scaled = value * 10
  const floor = Math.floor(scaled)
  const fraction = scaled - floor
  let rounded
  if (Math.abs(fraction - 0.5) < Number.EPSILON * Math.max(1, Math.abs(scaled)) * 4) {
    rounded = floor % 2 === 0 ? floor : floor + 1
  } else {
    rounded = Math.round(scaled)
  }
  const result = rounded / 10
  return Object.is(result, -0) ? '0' : String(result)
}

function primaryCapitalSourceId(capital) {
  const sourceIds = Array.isArray(capital?.sourceIds) ? capital.sourceIds : []
  return sourceIds.length === 1 && sourceIds[0] === 'natural-earth-populated-places'
    ? 'natural-earth-populated-places'
    : 'settlement-claims'
}

function temporalMetadata(yearValue, precisionValue, rawTime) {
  const year = optionalInteger(yearValue)
  if (year === null) return null
  const precision = isTemporalPrecision(precisionValue) ? precisionValue : 'year'
  const interval = precisionYearInterval(year, precision)
  return {
    precision,
    earliest: interval.earliest,
    latest: interval.latest,
    offsetMs: offsetMsFromWikidataRawTime(year, rawTime, precision),
  }
}

function temporalMetadataValues(metadata) {
  return metadata
    ? [metadata.precision, metadata.earliest, metadata.latest, metadata.offsetMs]
    : [null, null, null, null]
}

function precisionFromSourceTime(rawTime) {
  const match = typeof rawTime === 'string' ? /^[+-]\d+-(\d{2})-(\d{2})T/.exec(rawTime) : null
  if (!match) return 'year'
  if (Number(match[2]) > 0) return 'day'
  if (Number(match[1]) > 0) return 'month'
  return 'year'
}

function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 20)
}

function addMapSet(map, key, value) {
  let values = map.get(key)
  if (!values) {
    values = new Set()
    map.set(key, values)
  }
  values.add(value)
}

function addMapArray(map, key, value) {
  let values = map.get(key)
  if (!values) {
    values = []
    map.set(key, values)
  }
  values.push(value)
}

function cleanText(value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text === '' || text === '-99' ? null : text
}

// Reba's CSV files are deliberately streamed as Latin-1 so every byte is
// preserved. Repair a field only on that path. Reviewed JSON, Pleiades JSON,
// and Natural Earth strings are already decoded Unicode and must never pass
// through the byte-level repair (which can corrupt characters such as ē/ō).
function cleanRebaText(value) {
  if (value === null || value === undefined) return null
  return cleanText(decodeMaybeUtf8(String(value)))
}

function requiredText(value, code) {
  const text = cleanText(value)
  if (!text) throw new Error(code)
  return text
}

function optionalNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function optionalInteger(value) {
  const number = optionalNumber(value)
  return number !== null && Number.isSafeInteger(number) ? number : null
}

function requiredCoordinate(value, min, max, code) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(code)
  return number
}

function emptySettlementSummary() {
  return {
    installed: false,
    reviewedSettlements: 0,
    reviewedSources: 0,
    settlements: 0,
    identities: 0,
    names: 0,
    populationClaims: 0,
    capitalClaims: 0,
    rankPeriods: 0,
    pleiadesNames: 0,
    naturalEarthRows: 0,
    sourceRows: {},
    naturalEarthMatchedByReviewedIdentity: 0,
    naturalEarthMatchedByPublishedCityKey: 0,
    naturalEarthMatchedByNearbyName: 0,
    naturalEarthAmbiguous: 0,
    naturalEarthSeparate: 0,
    naturalEarthPresentDaySuccessors: 0,
    minYear: null,
    maxYear: null,
  }
}
