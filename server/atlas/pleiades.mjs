// Dependency-free Pleiades v4.1 gazetteer parser (spec 8.4-8.9, issue #4). Pleiades ships two
// parallel representations of the same ~48.8k-place dataset: 17 relational CSVs under data/gis/
// (places.csv joined to location_points.csv / location_linestrings.csv / location_polygons.csv by
// place_id, geometry as WKT) and ~41.5k richer per-place JSON documents under data/json/<shard>/
// <id>.json (geometry already GeoJSON). This module turns bytes from either representation into
// the atlas domain shapes from src/domain/atlas.ts (Place, Geometry, TemporalClaim) using nothing
// but hand-written RFC-4180 CSV and WKT parsers -- no npm dependency, no XML/CSV library.
//
// The module is intentionally PURE: every export takes bytes/Buffers/strings already in hand (as
// produced by server/archive.mjs's readTarGzipEntries, which streams the 200MB pleiades-v4.1.tar.gz
// once and hands back only the requested members). Nothing here touches the filesystem, the
// resource store, or any installed-asset path -- the atlas-service wires installed reads later.
//
// Known count discrepancy (documented, not silently ignored): places.csv carries 48,775 place
// rows, but only 41,480 of those places have a data/json/<id>.json member in the tarball (the
// count server/validators.mjs's validateHistoricalMap pins as resource.validator.pleiadesPlaces).
// The ~7,295-place gap means every place is reachable via the CSV path, but roughly 15% of places
// have no rich per-place JSON (names/connections/references) -- callers must not assume every CSV
// place_id resolves through pleiadesShardPath.

import { maxNumber, minNumber } from '../array-safe.mjs'
import { formatInternalYear } from './world/calendar.mjs'

// ---------------------------------------------------------------------------------------------
// RFC-4180 CSV parsing
// ---------------------------------------------------------------------------------------------

/**
 * Parses RFC-4180 CSV text into an array of rows (each an array of raw string cells), honoring
 * double-quoted fields (with "" as an escaped literal quote) that may contain embedded commas,
 * embedded newlines (the Pleiades places.csv `description` column wraps multi-paragraph HTML in
 * quotes), and a leading UTF-8 BOM. A trailing newline at end-of-file does not produce a phantom
 * empty final row.
 *
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsvRows(text) {
  const source = text.length > 0 && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const length = source.length
  let index = 0

  while (index < length) {
    const char = source[index]

    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 2
          continue
        }
        inQuotes = false
        index += 1
        continue
      }
      if (char === '\r' && source[index + 1] === '\n') {
        // Normalize an embedded CRLF inside a quoted field to a bare LF; the LF itself is
        // appended on the next loop iteration by the generic "any other character" branch.
        index += 1
        continue
      }
      field += char
      index += 1
      continue
    }

    if (char === '"') {
      inQuotes = true
      index += 1
      continue
    }
    if (char === ',') {
      row.push(field)
      field = ''
      index += 1
      continue
    }
    if (char === '\r') {
      // Bare CR outside quotes: swallow it: either a CRLF row terminator (the LF ends the row on
      // the next iteration) or a lone CR, which we also treat as a row terminator below.
      if (source[index + 1] !== '\n') {
        row.push(field)
        rows.push(row)
        row = []
        field = ''
      }
      index += 1
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      index += 1
      continue
    }
    field += char
    index += 1
  }

  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows
}

/**
 * Parses RFC-4180 CSV text into a header row plus header-keyed records. Missing trailing cells on
 * a short row are treated as ''.
 *
 * @param {string} text
 * @returns {{ header: string[], records: Record<string, string>[] }}
 */
export function parseCsvRecords(text) {
  const rows = parseCsvRows(text)
  if (rows.length === 0) return { header: [], records: [] }
  const [header, ...dataRows] = rows
  const records = dataRows.map((row) => {
    const record = {}
    for (let column = 0; column < header.length; column += 1) record[header[column]] = row[column] ?? ''
    return record
  })
  return { header, records }
}

// ---------------------------------------------------------------------------------------------
// WKT parsing (lon/lat order, matching Pleiades' geometry_wkt columns)
// ---------------------------------------------------------------------------------------------

/**
 * Parses a WKT geometry literal into a GeoJSON-shaped { type, coordinates } object. Coordinates
 * are [lon, lat] pairs (WKT's X Y order is Pleiades' lon/lat order) nested exactly like GeoJSON:
 * Point -> [lon,lat], LineString -> [[lon,lat],...], Polygon -> [[[lon,lat],...] rings ...].
 * MULTIPOINT/MULTILINESTRING/MULTIPOLYGON are tolerated defensively (parsed structurally, one
 * extra array level of members) even though Pleiades v4.1 does not emit them.
 *
 * @param {string} wkt
 * @returns {{ type: string, coordinates: any }}
 */
export function parseWkt(wkt) {
  const trimmed = String(wkt).trim()
  const headMatch = trimmed.match(/^([A-Za-z]+)\s*(?:Z|M|ZM)?\s*\(([\s\S]*)\)\s*$/)
  if (!headMatch) throw new Error(`WKT_UNRECOGNIZED:${trimmed.slice(0, 60)}`)
  const type = headMatch[1].toUpperCase()
  const body = headMatch[2]

  switch (type) {
    case 'POINT':
      return { type: 'Point', coordinates: parseCoordPair(body) }
    case 'LINESTRING':
      return { type: 'LineString', coordinates: splitTopLevel(body).map(parseCoordPair) }
    case 'POLYGON':
      return { type: 'Polygon', coordinates: splitTopLevel(body).map(parseRing) }
    case 'MULTIPOINT':
      return { type: 'MultiPoint', coordinates: splitTopLevel(body).map((part) => parseCoordPair(unwrapParens(part))) }
    case 'MULTILINESTRING':
      return { type: 'MultiLineString', coordinates: splitTopLevel(body).map((part) => splitTopLevel(unwrapParens(part)).map(parseCoordPair)) }
    case 'MULTIPOLYGON':
      return { type: 'MultiPolygon', coordinates: splitTopLevel(body).map((part) => splitTopLevel(unwrapParens(part)).map(parseRing)) }
    default:
      throw new Error(`WKT_UNSUPPORTED_TYPE:${type}`)
  }
}

function parseRing(ringText) {
  return splitTopLevel(unwrapParens(ringText)).map(parseCoordPair)
}

function unwrapParens(text) {
  const trimmed = text.trim()
  return trimmed.startsWith('(') && trimmed.endsWith(')') ? trimmed.slice(1, -1) : trimmed
}

function parseCoordPair(text) {
  const numbers = text.trim().split(/\s+/).map(Number)
  const [lon, lat] = numbers
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`WKT_COORDINATE_INVALID:${text}`)
  return [lon, lat]
}

// Splits a WKT body on commas at paren-depth 0, so "(1 2, 3 4), (5 6, 7 8)" yields the two ring
// strings intact rather than four coordinate pairs.
function splitTopLevel(text) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') { depth += 1; current += char }
    else if (char === ')') { depth -= 1; current += char }
    else if (char === ',' && depth === 0) { parts.push(current); current = '' }
    else current += char
  }
  if (current.trim() !== '') parts.push(current)
  return parts.map((part) => part.trim())
}

function flattenCoordinatePairs(node, out = []) {
  if (Array.isArray(node) && typeof node[0] === 'number') {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) for (const child of node) flattenCoordinatePairs(child, out)
  return out
}

/** Bounding box [minLon, minLat, maxLon, maxLat] of any parsed WKT/GeoJSON-shaped geometry. */
function boundingBoxOf(geometry) {
  const pairs = flattenCoordinatePairs(geometry.coordinates)
  if (pairs.length === 0) return null
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  for (const [lon, lat] of pairs) {
    if (lon < minLon) minLon = lon
    if (lat < minLat) minLat = lat
    if (lon > maxLon) maxLon = lon
    if (lat > maxLat) maxLat = lat
  }
  return [minLon, minLat, maxLon, maxLat]
}

// ---------------------------------------------------------------------------------------------
// Shared mapping helpers
// ---------------------------------------------------------------------------------------------

// Pleiades' association_certainty vocabulary (data/gis/association_certainty.csv) has exactly
// three terms: certain / less-certain / uncertain. They map onto the atlas ConfidenceLevel ladder
// as high / medium / low; anything missing or unrecognized falls back to 'medium' rather than
// silently asserting 'high' confidence for data with no certainty annotation at all.
function mapAssociationCertainty(value) {
  switch (String(value ?? '').trim()) {
    case 'certain': return 'high'
    case 'less-certain': return 'medium'
    case 'uncertain': return 'low'
    default: return 'medium'
  }
}

function geometryKindFromGeoJsonType(type) {
  switch (type) {
    case 'Point': case 'MultiPoint': return 'point'
    case 'LineString': case 'MultiLineString': return 'path'
    case 'Polygon': case 'MultiPolygon': return 'region'
    default: return null
  }
}

function formatYear(year) {
  if (year === undefined || year === null || !Number.isFinite(year)) return null
  return formatInternalYear(year)
}

// Pleiades uses signed historical years without a year zero. Convert its BCE
// values onto the atlas's astronomical axis before they leave this parser.
function internalYearFromPleiades(value) {
  if (!Number.isSafeInteger(value)) return undefined
  return value < 0 ? value + 1 : value
}

function formatYearRangeLabel(startYear, endYear, openStart, openEnd) {
  const startLabel = formatYear(startYear) ?? (openStart ? '…' : null)
  const endLabel = formatYear(endYear) ?? (openEnd ? '…' : null)
  if (startLabel && endLabel) return `${startLabel} – ${endLabel}`
  return startLabel || endLabel || 'undated'
}

// Merges a place's (possibly several) location year_after_which/year_before_which bounds into a
// single historical-axis TemporalClaim: startYear is the earliest lower bound seen, endYear the
// latest upper bound, and openStart/openEnd flag that at least one contributing location left
// that side of its range unbounded. Geometry itself carries no temporal fields in the atlas
// domain (src/domain/atlas.ts) -- only Place.temporalExtent does -- so per-location year bounds
// are necessarily aggregated to this one place-level claim rather than kept per-geometry.
function mergeTemporalClaim(placeId, rows) {
  if (rows.length === 0) return undefined
  const starts = rows.map((row) => row.startYear).filter((value) => Number.isFinite(value))
  const ends = rows.map((row) => row.endYear).filter((value) => Number.isFinite(value))
  if (starts.length === 0 && ends.length === 0) return undefined

  const startYear = starts.length > 0 ? minNumber(starts) : undefined
  const endYear = ends.length > 0 ? maxNumber(ends) : undefined
  const openStart = rows.some((row) => !Number.isFinite(row.startYear))
  const openEnd = rows.some((row) => !Number.isFinite(row.endYear))

  return {
    id: `${placeId}:temporal`,
    kind: 'range',
    axis: 'historical',
    startYear,
    endYear,
    openStart,
    openEnd,
    label: formatYearRangeLabel(startYear, endYear, openStart, openEnd),
    confidence: 'medium',
    evidence: [],
  }
}

// ---------------------------------------------------------------------------------------------
// data/gis/*.csv relational path
// ---------------------------------------------------------------------------------------------

// Accepts either a bare filename ('places.csv') or a full tar member path ending in that filename
// ('isawnyu-pleiades.datasets-b6a6790/data/gis/places.csv') as a key, so the Map returned directly
// by server/archive.mjs's readTarGzipEntries can be passed through unmodified.
function lookupCsvBytes(csvBytesMap, filename) {
  if (!csvBytesMap) return undefined
  const get = (key) => (csvBytesMap instanceof Map ? csvBytesMap.get(key) : csvBytesMap[key])
  const direct = get(filename)
  if (direct !== undefined) return direct
  const entries = csvBytesMap instanceof Map ? csvBytesMap.entries() : Object.entries(csvBytesMap)
  for (const [key, value] of entries) {
    if (key === filename || key.endsWith(`/${filename}`)) return value
  }
  return undefined
}

function decodeCsvText(bytes) {
  if (bytes === undefined) return null
  return Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes)
}

function pleiadesProvenance(row) {
  return {
    id: 'pleiades',
    label: (row.provenance && row.provenance.trim()) || 'Pleiades',
    kind: 'gazetteer',
    url: row.uri || undefined,
  }
}

// How closely the gazetteer places a place (places.csv location_precision).
const PLACE_LOCATION_PRECISIONS = new Set(['precise', 'rough', 'unlocated'])

/**
 * Parses the Pleiades v4.1 relational GIS CSV export into a place index, joining places.csv with
 * location_points.csv / location_linestrings.csv / location_polygons.csv (and, if present,
 * names.csv) by place_id.
 *
 * `csvBytesMap` is a Map or plain object keyed by CSV filename (bare or full archive-member path)
 * -> Buffer|string, e.g. the Map returned by readTarGzipEntries(archivePath, new Set([
 * '.../data/gis/places.csv', '.../data/gis/location_points.csv', ...])). Only 'places.csv' is
 * required; the location_*.csv and names.csv members are each optional (their absence just means
 * fewer/no geometries or names are attached).
 *
 * @param {Map<string, Buffer|string> | Record<string, Buffer|string>} csvBytesMap
 * @returns {Map<string, { id: string, title: string|null, uri: string|null, reprPoint: [number, number]|null, locationPrecision: 'precise'|'rough'|'unlocated'|null, bbox: [number, number, number, number]|null, geometries: object[], temporalExtent: object|undefined, names: { value: string|null, language: string|null, nameType: string|null }[] }>}
 */
export function parsePleiadesGisCsvs(csvBytesMap) {
  const placesText = decodeCsvText(lookupCsvBytes(csvBytesMap, 'places.csv'))
  if (placesText === null) throw new Error('PLEIADES_PLACES_CSV_MISSING')

  const index = new Map()
  const temporalRows = new Map()

  for (const row of parseCsvRecords(placesText).records) {
    const id = row.id
    if (!id) continue
    const lat = Number(row.representative_latitude)
    const lon = Number(row.representative_longitude)
    const reprPoint = Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat] : null
    const bbox = row.bounding_box_wkt ? boundingBoxOf(parseWkt(row.bounding_box_wkt)) : null

    index.set(id, {
      id,
      title: row.title || null,
      description: row.description || null,
      uri: row.uri || null,
      reprPoint,
      // How closely the gazetteer places it: 'precise', 'rough' (where it was is known only
      // roughly, as for Agade, whose site is still debated), or 'unlocated'.
      locationPrecision: PLACE_LOCATION_PRECISIONS.has(row.location_precision) ? row.location_precision : null,
      bbox,
      geometries: [],
      temporalExtent: undefined,
      names: [],
    })
    temporalRows.set(id, [])
  }

  const addLocationRows = (filename, kind) => {
    const text = decodeCsvText(lookupCsvBytes(csvBytesMap, filename))
    if (text === null) return
    for (const row of parseCsvRecords(text).records) {
      const place = index.get(row.place_id)
      if (!place || !row.geometry_wkt) continue

      const wkt = parseWkt(row.geometry_wkt)
      const geometry = {
        kind,
        coordinates: wkt.coordinates,
        crs: 'wgs84',
        confidence: mapAssociationCertainty(row.association_certainty),
        source: pleiadesProvenance(row),
        evidence: [{ citation: row.title || `Pleiades ${kind} location`, source: pleiadesProvenance(row) }],
      }
      const radius = Number(row.accuracy_radius)
      if (row.accuracy_radius && Number.isFinite(radius)) geometry.radiusMetres = radius
      if (row.location_precision) geometry.precision = row.location_precision
      place.geometries.push(geometry)

      const startYear = row.year_after_which !== '' ? internalYearFromPleiades(Number(row.year_after_which)) : undefined
      const endYear = row.year_before_which !== '' ? internalYearFromPleiades(Number(row.year_before_which)) : undefined
      if (startYear !== undefined || endYear !== undefined) {
        temporalRows.get(row.place_id)?.push({ startYear, endYear })
      }
    }
  }

  addLocationRows('location_points.csv', 'point')
  addLocationRows('location_linestrings.csv', 'path')
  addLocationRows('location_polygons.csv', 'region')

  const namesText = decodeCsvText(lookupCsvBytes(csvBytesMap, 'names.csv'))
  if (namesText !== null) {
    for (const row of parseCsvRecords(namesText).records) {
      const place = index.get(row.place_id)
      if (!place) continue
      place.names.push({
        id: row.id || null,
        value: row.romanized_form_1 || row.attested_form || null,
        attested: row.attested_form || null,
        romanized: row.romanized_form_1 || null,
        language: row.language_tag || null,
        nameType: row.name_type || null,
        startYear: row.year_after_which !== '' ? internalYearFromPleiades(Number(row.year_after_which)) : undefined,
        endYear: row.year_before_which !== '' ? internalYearFromPleiades(Number(row.year_before_which)) : undefined,
        uri: row.uri || null,
      })
    }
  }

  for (const [id, place] of index) {
    place.temporalExtent = mergeTemporalClaim(id, temporalRows.get(id) ?? [])
  }

  return index
}

// ---------------------------------------------------------------------------------------------
// data/json/<shard>/<id>.json rich per-place path
// ---------------------------------------------------------------------------------------------

/**
 * Computes the exact tar member name of a place's rich JSON document from its numeric Pleiades
 * id, empirically confirmed against the pleiades-v4.1.tar.gz listing: the directory shard is the
 * id's digits with its last two characters dropped, one directory level per remaining digit (e.g.
 * id "1001132" -> shard "1/0/0/1/1/"; id "993" -> shard "9/"), and the filename is the full id.
 *
 * @param {string} rootPrefix the tar's root directory, e.g. 'isawnyu-pleiades.datasets-b6a6790'
 * @param {string|number} id
 * @returns {string}
 */
export function pleiadesShardPath(rootPrefix, id) {
  const digits = String(id)
  if (!/^\d+$/.test(digits)) throw new Error(`PLEIADES_ID_INVALID:${id}`)
  const shardDigits = digits.length > 2 ? digits.slice(0, digits.length - 2).split('') : []
  const shard = shardDigits.length > 0 ? `${shardDigits.join('/')}/` : ''
  return `${rootPrefix}/data/json/${shard}${digits}.json`
}

function geometryFromJsonEntry(entry, provenance, fallbackKindLabel) {
  const geometry = entry.geometry
  const kind = geometry && geometryKindFromGeoJsonType(geometry.type)
  if (!kind) return null

  const built = {
    kind,
    coordinates: geometry.coordinates,
    crs: 'wgs84',
    confidence: mapAssociationCertainty(entry.associationCertainty),
    source: provenance,
    evidence: [{ citation: entry.title || fallbackKindLabel, source: provenance }],
  }
  const radius = Number(entry.accuracy_value)
  if (Number.isFinite(radius)) built.radiusMetres = radius
  return built
}

// Picks the location flagged locationType 'representative' first (Pleiades' own preferred
// location), otherwise keeps the given (JSON document) order; the rest become `.alternatives` on
// the primary Geometry so competing location assertions stay visible rather than being dropped.
function orderByRepresentativeFirst(entries, sourceLocations) {
  if (!Array.isArray(sourceLocations) || sourceLocations.length !== entries.length) return entries
  const representativeIndex = sourceLocations.findIndex((loc) => Array.isArray(loc.locationType) && loc.locationType.includes('representative'))
  if (representativeIndex <= 0) return entries
  const reordered = entries.slice()
  const [representative] = reordered.splice(representativeIndex, 1)
  reordered.unshift(representative)
  return reordered
}

function buildGeometryFromJson(json, provenance) {
  if (Array.isArray(json.locations) && json.locations.length > 0) {
    const built = json.locations.map((loc) => geometryFromJsonEntry(loc, provenance, 'Pleiades location')).filter(Boolean)
    if (built.length > 0) {
      const [primary, ...rest] = orderByRepresentativeFirst(built, json.locations)
      if (rest.length > 0) primary.alternatives = rest
      return primary
    }
  }

  if (Array.isArray(json.features) && json.features.length > 0) {
    const built = json.features
      .map((feature) => {
        const geometry = geometryFromJsonEntry({ geometry: feature.geometry, title: feature.properties?.title }, provenance, 'Pleiades feature')
        if (geometry && feature.properties?.location_precision) geometry.precision = feature.properties.location_precision
        return geometry
      })
      .filter(Boolean)
    if (built.length > 0) {
      const [primary, ...rest] = built
      if (rest.length > 0) primary.alternatives = rest
      return primary
    }
  }

  // Some published places carry an empty locations[]/features[] (this dump's nested location
  // detail can be stripped even though the place-level representative point survives), so fall
  // back to the top-level reprPoint as a low-confidence point geometry rather than losing the
  // place off the map entirely.
  if (Array.isArray(json.reprPoint) && json.reprPoint.length === 2) {
    const [lon, lat] = json.reprPoint
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      return {
        kind: 'point',
        coordinates: [lon, lat],
        crs: 'wgs84',
        confidence: 'low',
        source: provenance,
        evidence: [{ citation: `Pleiades representative point for ${json.title || json.id}`, source: provenance }],
      }
    }
  }

  return null
}

function buildTemporalClaimFromJson(json, placeId) {
  const rows = Array.isArray(json.locations)
    ? json.locations
      .filter((loc) => Number.isFinite(loc.start) || Number.isFinite(loc.end))
      .map((loc) => ({
        startYear: Number.isFinite(loc.start) ? internalYearFromPleiades(loc.start) : undefined,
        endYear: Number.isFinite(loc.end) ? internalYearFromPleiades(loc.end) : undefined,
      }))
    : []
  return mergeTemporalClaim(placeId, rows)
}

/**
 * Parses one Pleiades v4.1 rich per-place JSON document (a data/json/<shard>/<id>.json tar
 * member) into an atlas Place. Beyond the strict src/domain/atlas.ts Place fields, a handful of
 * Pleiades-specific fields the atlas-service will want (pleiadesId, placeTypes, reprPoint, bbox,
 * names, connectsWith, references, rights) are carried through unmodified.
 *
 * @param {Buffer|string} jsonBytes
 * @returns {object} an atlas Place (plus Pleiades-specific extensions)
 */
export function parsePleiadesPlaceJson(jsonBytes) {
  const text = Buffer.isBuffer(jsonBytes) ? jsonBytes.toString('utf8') : String(jsonBytes)
  const json = JSON.parse(text)

  const id = `pleiades:${json.id}`
  const uri = json.uri || (json.id ? `https://pleiades.stoa.org/places/${json.id}` : null)
  const provenance = {
    id: 'pleiades',
    label: 'Pleiades',
    kind: 'gazetteer',
    url: uri || undefined,
    rights: typeof json.rights === 'string' ? json.rights : undefined,
  }

  const reprPoint = Array.isArray(json.reprPoint) && json.reprPoint.length === 2
    && Number.isFinite(json.reprPoint[0]) && Number.isFinite(json.reprPoint[1])
    ? [json.reprPoint[0], json.reprPoint[1]]
    : null
  const bbox = Array.isArray(json.bbox) && json.bbox.length === 4 && json.bbox.every(Number.isFinite)
    ? [json.bbox[0], json.bbox[1], json.bbox[2], json.bbox[3]]
    : null

  return {
    id,
    kind: 'place',
    label: json.title || null,
    corpusRefs: [],
    pleiadesUri: uri || undefined,
    geometry: buildGeometryFromJson(json, provenance),
    temporalExtent: buildTemporalClaimFromJson(json, id),
    provenance: [provenance],
    alternatives: [],

    // Pleiades-specific extensions (not part of the strict atlas.ts Place contract).
    pleiadesId: json.id,
    placeTypes: Array.isArray(json.placeTypes) ? json.placeTypes : [],
    reprPoint,
    bbox,
    names: Array.isArray(json.names)
      ? json.names.map((name) => ({
          id: name.id || null,
          value: name.romanized || name.attested || null,
          attested: name.attested || null,
          romanized: name.romanized || null,
          language: name.language || null,
          nameType: name.nameType || null,
          startYear: Number.isFinite(name.start) ? internalYearFromPleiades(name.start) : undefined,
          endYear: Number.isFinite(name.end) ? internalYearFromPleiades(name.end) : undefined,
          uri: name.uri || null,
        }))
      : [],
    connectsWith: Array.isArray(json.connectsWith) ? json.connectsWith : [],
    references: Array.isArray(json.references) ? json.references : [],
    rights: typeof json.rights === 'string' ? json.rights : null,
  }
}
