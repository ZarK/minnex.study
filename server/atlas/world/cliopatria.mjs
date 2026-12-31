import { internalYearFromCliopatria } from './calendar.mjs'
import { geometryBounds } from './geometry.mjs'
import { streamZipGeoJsonFeatures } from './geojson-stream.mjs'

// Cliopatria worldwide historical polities: 13,765 timed polygons from
// 3400 BCE through 2024 CE. The publisher describes each territory as one
// reconstruction and notes uncertainty and differing historical opinions about
// boundaries, names, changes, and durations.

// Version 2: the Wikidata crosswalk correction below joined the adapter, so existing
// indexes rebuild with the corrected realm links.
// Version 3: re-attribute Cliopatria's pre-323 BCE "Ptolemaic Kingdom" polygons (331–324 BCE,
// 20+ years before Ptolemy I founded the Ptolemaic Kingdom) to Macedonian Empire (Q83958).
export const CLIOPATRIA_ADAPTER_VERSION = 3
export const EXPECTED_CLIOPATRIA_FEATURES = 13_765
export const CLIOPATRIA_INNER_FILE = 'cliopatria_polities_only.geojson'

// Upstream corrections to the source's own Wikidata property, keyed by the exact
// (name, sourced id) pair so a record the publisher later fixes is never touched.
// Live-verified (design/knowledge-details-log.md, bugs 1): the classical Roman Empire
// polygons carry Q12544 — the Byzantine Empire's item — instead of Q2277.
const WIKIDATA_ID_CORRECTIONS = new Map([
  ['Roman Empire|Q12544', 'Q2277'],
])

export function correctedWikidataId(name, wikidataId) {
  if (!wikidataId) return wikidataId
  return WIKIDATA_ID_CORRECTIONS.get(`${name}|${wikidataId}`) ?? wikidataId
}

// Verified upstream Cliopatria misattributions keyed by exact name, Wikidata id, and source year
// bounds so records the publisher later corrects are never touched.
// Cliopatria labels Alexander the Great's conquered Anatolia/Levant/Egypt/Persia territories in
// 331–327 BCE (-331..-327) and 326–324 BCE (-326..-324) as "Ptolemaic Kingdom" (Q2320005), 20+
// years before Ptolemy I Soter founded the Ptolemaic Kingdom in 305 BCE (and merges them back
// into "Macedonian Empire" Q83958 in 323–319 BCE).
export function correctedCliopatriaTerritory({ name, wikidataId, wikipediaSlug, memberOf, sourceFromYear, sourceToYear }) {
  const normalizedWikidataId = correctedWikidataId(name, wikidataId)
  if (
    name === 'Ptolemaic Kingdom'
    && normalizedWikidataId === 'Q2320005'
    && sourceFromYear >= -331
    && sourceToYear <= -324
  ) {
    return {
      name: 'Macedonian Empire',
      wikidataId: 'Q83958',
      wikipediaSlug: 'Macedonia_(ancient_kingdom)',
      memberOf: memberOf || '(Macedonian Empire)',
    }
  }
  return {
    name,
    wikidataId: normalizedWikidataId,
    wikipediaSlug,
    memberOf,
  }
}

// Streams normalized territory records from the pinned Cliopatria archive.
// Years arrive on the internal astronomical axis. The publisher encodes 1 BCE
// as 0 and never uses -1; internalYearFromCliopatria throws if -1 ever appears
// so a drifted future revision cannot silently misdate the map.
export async function* streamCliopatriaTerritories(archivePath) {
  let record = 0
  for await (const feature of streamZipGeoJsonFeatures(archivePath, CLIOPATRIA_INNER_FILE)) {
    record += 1
    const properties = feature.properties
    const rawName = requiredString(properties.Name, `CLIOPATRIA_NAME_MISSING:${record}`)
    const sourceFrom = requiredInteger(properties.FromYear, `CLIOPATRIA_FROM_YEAR_INVALID:${record}`)
    const sourceTo = requiredInteger(properties.ToYear, `CLIOPATRIA_TO_YEAR_INVALID:${record}`)
    const validFrom = internalYearFromCliopatria(sourceFrom)
    const validTo = internalYearFromCliopatria(sourceTo)
    if (validFrom > validTo) throw new Error(`CLIOPATRIA_YEAR_RANGE_INVALID:${record}`)
    const bounds = geometryBounds(feature.geometry)
    const corrected = correctedCliopatriaTerritory({
      name: rawName,
      wikidataId: optionalString(properties.Wikidata),
      wikipediaSlug: optionalString(properties.Wikipedia),
      memberOf: optionalString(properties.MemberOf),
      sourceFromYear: sourceFrom,
      sourceToYear: sourceTo,
    })
    const { name, wikidataId, wikipediaSlug, memberOf } = corrected
    const seshatId = optionalString(properties.SeshatID)
    yield {
      sourceRecord: record,
      name,
      validFrom,
      validTo,
      sourceFromYear: sourceFrom,
      sourceToYear: sourceTo,
      territoryType: optionalString(properties.Type) ?? 'POLITY',
      areaSqKm: finiteOrNull(properties.Area),
      wikidataId,
      wikipediaSlug,
      seshatId,
      memberOf,
      components: optionalString(properties.Components),
      bounds,
      geometry: feature.geometry,
      wikidataUrl: wikidataId && /^Q\d+$/.test(wikidataId) ? `https://www.wikidata.org/wiki/${wikidataId}` : null,
      wikipediaUrl: wikipediaSlug ? `https://en.wikipedia.org/wiki/${encodeURIComponent(wikipediaSlug.replaceAll(' ', '_'))}` : null,
      seshatUrl: seshatId ? `https://seshat-db.com/core/polity/${encodeURIComponent(seshatId)}` : null,
    }
  }
}

function requiredString(value, errorCode) {
  const result = optionalString(value)
  if (result === null) throw new Error(errorCode)
  return result
}

function optionalString(value) {
  if (value === null || value === undefined) return null
  const result = typeof value === 'string' ? value.trim() : String(value).trim()
  return result === '' ? null : result
}

function requiredInteger(value, errorCode) {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new Error(errorCode)
  return number
}

function finiteOrNull(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
