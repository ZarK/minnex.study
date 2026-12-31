#!/usr/bin/env node
// Builds the Offline OpenHistoricalMap vector-tile archive (ohm-offline.pmtiles) directly from
// a CC0 OpenHistoricalMap planet PBF using osmium tags-filter -> osmium export -> temporal &
// layer normalizer -> tippecanoe (PMTiles v3, gzip-compressed MVT).
//
// Features are mapped cleanly into the exact OHM source layers expected by Study's pinned
// openhistoricalmap-main-style.json and WorldMap.tsx (land_ohm_lines, land_ohm_centroids,
// transport_lines, water_lines, water_areas, place_points, populated_places, landuse_areas,
// amenity_points, buildings), with numeric start_decdate / end_decdate matching live OHM's
// decimal-year convention to 5 decimal places.
//
// Usage:
//   node scripts/data/build-ohm-offline-tiles.mjs <planet.osm.pbf> <output.pmtiles>
//     [--max-zoom=9] [--min-zoom=0] [--max-tile-bytes=800000] [--keep-temp]
//     [--reuse-geojson=<dir>]
//
// OpenHistoricalMap data is CC0-1.0 (feature-level license tags are preserved where present).

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

export const OHM_OFFLINE_SOURCE_LAYERS = [
  'land_ohm_lines',
  'land_ohm_centroids',
  'transport_lines',
  'water_lines',
  'water_areas',
  'place_points',
  'populated_places',
  'landuse_areas',
  'amenity_points',
  'buildings',
]

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year, month) {
  if (month === 2 && isLeapYear(year)) return 29
  return MONTH_DAYS[month - 1] ?? 30
}

function dayOfYear(year, month, day) {
  let total = 0
  for (let m = 1; m < month; m += 1) total += daysInMonth(year, m)
  return total + day
}

function formatDecdate(year, month, day) {
  const clampedMonth = Math.max(1, Math.min(12, month))
  const clampedDay = Math.max(1, Math.min(daysInMonth(year, clampedMonth), day))
  const totalDays = isLeapYear(year) ? 366 : 365
  const doy = dayOfYear(year, clampedMonth, clampedDay)
  // Matches OpenHistoricalMap's live tiler decdate formula (midpoint of day, 5 decimal places):
  // e.g. 1912 -> 1912.00137, 1912-03-30 -> 1912.24454, -0500 (start) -> -499.99863,
  // -0400 (end) -> -399.00137.
  const value = year + (doy - 0.5) / totalDays
  return Math.round(value * 1e5) / 1e5
}

/**
 * Parses an OpenHistoricalMap start_date / end_date / EDTF string into a numeric decimal year
 * matching live OHM vector tiles (`start_decdate` / `end_decdate`).
 * Returns `null` when the date cannot be read honestly (never invents a year).
 *
 * @param {unknown} raw
 * @param {'start' | 'end'} edge
 * @returns {number | null}
 */
export function ohmDateToDecdate(raw, edge = 'start') {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw * 1e5) / 1e5 : null
  let text = String(raw).trim()
  if (!text) return null

  // Handle explicit interval/range syntax like "1850..1860" or "1850/1860" (or semicolon-separated dates).
  if (text.includes('..')) {
    const parts = text.split('..').map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 2) text = edge === 'end' ? parts[parts.length - 1] : parts[0]
  } else if (text.includes('/') && !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(text)) {
    const parts = text.split('/').map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 2) text = edge === 'end' ? parts[parts.length - 1] : parts[0]
  } else if (text.includes(';')) {
    const parts = text.split(';').map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 1) text = edge === 'end' ? parts[parts.length - 1] : parts[0]
  }

  // Strip common uncertainty/approximation prefixes and suffixes (EDTF & OHM editorial forms).
  text = text
    .replace(/^(?:circa|ca\.?|c\.?|approx\.?|about|around|before|after|early|mid|late|by)\s+/iu, '')
    .replace(/[~?%]+$/g, '')
    .replace(/^[~?%]+/g, '')
    .trim()
  if (!text) return null

  // Century notation: "19th century", "5th century BCE", "C19", "C5 BC".
  const centuryMatch = /^(?:C(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+century)(?:\s*(BCE|BC|CE|AD))?$/iu.exec(text)
  if (centuryMatch) {
    const century = Number.parseInt(centuryMatch[1] ?? centuryMatch[2], 10)
    if (century >= 1 && century <= 99) {
      const era = (centuryMatch[3] ?? '').toUpperCase()
      if (era === 'BC' || era === 'BCE') {
        const year = edge === 'end' ? -(century - 1) * 100 - 1 : -century * 100
        return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
      }
      const year = edge === 'end' ? century * 100 : (century - 1) * 100 + 1
      return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
    }
  }

  // Decade or masked-digit notation: "1850s", "185X", "18XX", "-05XX".
  const decadeMatch = /^([+-]?\d{1,4})0s(?:\s*(BCE|BC|CE|AD))?$/iu.exec(text)
  if (decadeMatch) {
    let base = Number.parseInt(decadeMatch[1], 10) * 10
    const era = (decadeMatch[2] ?? '').toUpperCase()
    if ((era === 'BC' || era === 'BCE') && base > 0) base = -base
    const year = base < 0
      ? (edge === 'end' ? base + 9 : base)
      : (edge === 'end' ? base + 9 : base)
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }

  const maskedMatch = /^([+-]?)(\d{1,4})([Xx]{1,2})$/.exec(text)
  if (maskedMatch) {
    const negative = maskedMatch[1] === '-'
    const digits = maskedMatch[2]
    const span = 10 ** maskedMatch[3].length
    const base = Number.parseInt(digits, 10) * span
    const year = negative
      ? -(edge === 'end' ? Math.max(1, base - (span - 1)) : base)
      : (edge === 'end' ? base + (span - 1) : base)
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }

  // Explicit BCE/BC/CE/AD year: "44 BCE", "509 BC", "117 CE", "AD 476".
  const eraSuffixMatch = /^(\d{1,6})\s*(BCE|BC|CE|AD)$/iu.exec(text)
  if (eraSuffixMatch) {
    const rawYear = Number.parseInt(eraSuffixMatch[1], 10)
    const era = eraSuffixMatch[2].toUpperCase()
    const year = era === 'BC' || era === 'BCE' ? -rawYear : rawYear
    if (year < -50000 || year > 2500) return null
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }
  const eraPrefixMatch = /^(AD|CE|BC|BCE)\s*(\d{1,6})$/iu.exec(text)
  if (eraPrefixMatch) {
    const era = eraPrefixMatch[1].toUpperCase()
    const rawYear = Number.parseInt(eraPrefixMatch[2], 10)
    const year = era === 'BC' || era === 'BCE' ? -rawYear : rawYear
    if (year < -50000 || year > 2500) return null
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }

  // Standard ISO / OHM / EDTF date: "[-|+]YYYY[-MM[-DD]]" (supports 1..6 digit years, ignores trailing time).
  const isoMatch = /^([+-]?)(\d{1,6})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:T.*)?$/.exec(text)
  if (!isoMatch) return null
  const negative = isoMatch[1] === '-'
  const absYear = Number.parseInt(isoMatch[2], 10)
  const year = negative ? -absYear : absYear
  if (!Number.isSafeInteger(year) || year < -50000 || year > 2500) return null

  if (isoMatch[3] === undefined) {
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }
  const month = Number.parseInt(isoMatch[3], 10)
  if (!Number.isSafeInteger(month) || month < 1 || month > 12) {
    return edge === 'end' ? formatDecdate(year, 12, 31) : formatDecdate(year, 1, 1)
  }
  if (isoMatch[4] === undefined) {
    return edge === 'end' ? formatDecdate(year, month, daysInMonth(year, month)) : formatDecdate(year, month, 1)
  }
  const day = Number.parseInt(isoMatch[4], 10)
  if (!Number.isSafeInteger(day) || day < 1 || day > 31) {
    return edge === 'end' ? formatDecdate(year, month, daysInMonth(year, month)) : formatDecdate(year, month, 1)
  }
  return formatDecdate(year, month, day)
}

export function parseAdminLevel(value) {
  if (value === undefined || value === null || value === '') return null
  const num = Number.parseInt(String(value).trim(), 10)
  return Number.isSafeInteger(num) && num >= 1 && num <= 12 ? num : null
}

function ringAreaSigned(ring) {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return sum / 2
}

export function geometryAreaDegrees(geometry) {
  if (!geometry) return 0
  const polygons = geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : []
  let total = 0
  for (const polygon of polygons) {
    if (!polygon?.[0]?.length) continue
    total += Math.abs(ringAreaSigned(polygon[0]))
    for (let i = 1; i < polygon.length; i += 1) total -= Math.abs(ringAreaSigned(polygon[i]))
  }
  return Math.max(0, total)
}

function pointInRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Computes an interior label point for a Polygon or MultiPolygon (largest outer ring centroid,
// falling back to a midpoint scan inside its bounding box so crescent/archipelago polities get
// a point guaranteed inside their territory).
export function computePolygonLabelPoint(geometry) {
  const polygons = geometry?.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry?.type === 'MultiPolygon'
      ? geometry.coordinates
      : []
  if (polygons.length === 0) return null

  let bestRing = null
  let bestArea = -1
  let bestHoles = []
  for (const polygon of polygons) {
    if (!polygon?.[0] || polygon[0].length < 4) continue
    const area = Math.abs(ringAreaSigned(polygon[0]))
    if (area > bestArea) {
      bestArea = area
      bestRing = polygon[0]
      bestHoles = polygon.slice(1)
    }
  }
  if (!bestRing) return null

  let cx = 0
  let cy = 0
  let areaSum = 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0, j = bestRing.length - 1; i < bestRing.length; j = i++) {
    const [x0, y0] = bestRing[j]
    const [x1, y1] = bestRing[i]
    const cross = x0 * y1 - x1 * y0
    areaSum += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
    if (x1 < minX) minX = x1
    if (x1 > maxX) maxX = x1
    if (y1 < minY) minY = y1
    if (y1 > maxY) maxY = y1
  }
  const inside = (x, y) => pointInRing(x, y, bestRing) && !bestHoles.some((hole) => pointInRing(x, y, hole))
  if (Math.abs(areaSum) > 1e-12) {
    const x = cx / (3 * areaSum)
    const y = cy / (3 * areaSum)
    if (Number.isFinite(x) && Number.isFinite(y) && inside(x, y)) {
      return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]
    }
  }
  const midX = (minX + maxX) / 2
  const midY = (minY + maxY) / 2
  if (inside(midX, midY)) return [Math.round(midX * 1e5) / 1e5, Math.round(midY * 1e5) / 1e5]
  for (let r = 1; r <= 5; r += 1) {
    const y = minY + ((maxY - minY) * r) / 6
    for (let c = 1; c <= 5; c += 1) {
      const x = minX + ((maxX - minX) * c) / 6
      if (inside(x, y)) return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]
    }
  }
  return [Math.round(midX * 1e5) / 1e5, Math.round(midY * 1e5) / 1e5]
}

export function extractBoundaryLines(geometry) {
  if (!geometry) return null
  if (geometry.type === 'LineString' || geometry.type === 'MultiLineString') return geometry
  const rings = []
  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates ?? []) {
      if (Array.isArray(ring) && ring.length >= 2) rings.push(ring)
    }
  } else if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates ?? []) {
      for (const ring of polygon ?? []) {
        if (Array.isArray(ring) && ring.length >= 2) rings.push(ring)
      }
    }
  }
  if (rings.length === 0) return null
  return rings.length === 1
    ? { type: 'LineString', coordinates: rings[0] }
    : { type: 'MultiLineString', coordinates: rings }
}

function parseOsmId(feature) {
  const attrId = feature?.properties?.['@id']
  if (attrId !== undefined && attrId !== null) {
    const parsed = Number.parseInt(String(attrId), 10)
    if (Number.isSafeInteger(parsed)) return parsed
  }
  const match = /^[nwra]?(\d+)$/.exec(String(feature?.id ?? ''))
  if (!match) return null
  const num = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(num) ? num : null
}

function cleanString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function baseProperties(tags, osmId) {
  const props = {}
  const name = cleanString(tags.name) ?? cleanString(tags.official_name) ?? cleanString(tags.short_name)
  const nameEn = cleanString(tags['name:en'])
  if (name) props.name = name
  if (nameEn) {
    props['name:en'] = nameEn
    props.name_en = nameEn
  }
  const startRaw = cleanString(tags.start_date) ?? cleanString(tags['start_date:edtf'])
  const endRaw = cleanString(tags.end_date) ?? cleanString(tags['end_date:edtf'])
  if (startRaw) {
    props.start_date = startRaw
    const dec = ohmDateToDecdate(startRaw, 'start')
    if (dec !== null) props.start_decdate = dec
  }
  if (endRaw) {
    props.end_date = endRaw
    const dec = ohmDateToDecdate(endRaw, 'end')
    if (dec !== null) props.end_decdate = dec
  }
  const wikidata = cleanString(tags.wikidata)
  if (wikidata && /^Q\d+$/.test(wikidata)) props.wikidata = wikidata
  const license = cleanString(tags.license)
  if (license) props.license = license
  if (osmId !== null) props.osm_id = osmId
  return props
}

const HIGHWAY_MINZOOM = new Map([
  ['motorway', 4],
  ['trunk', 4],
  ['primary', 5],
  ['motorway_link', 6],
  ['trunk_link', 6],
  ['secondary', 6],
  ['primary_link', 7],
  ['tertiary', 7],
  ['secondary_link', 8],
  ['tertiary_link', 8],
  ['unclassified', 8],
  ['road', 8],
  ['track', 8],
  ['path', 8],
  ['bridleway', 8],
  ['residential', 9],
  ['living_street', 9],
  ['pedestrian', 9],
  ['construction', 7],
  ['proposed', 8],
])

const RAILWAY_MINZOOM = new Map([
  ['rail', 4],
  ['narrow_gauge', 5],
  ['light_rail', 6],
  ['subway', 6],
  ['preserved', 6],
  ['disused', 7],
  ['abandoned', 7],
  ['tram', 7],
  ['monorail', 7],
  ['funicular', 8],
  ['construction', 7],
  ['proposed', 8],
])

const PLACE_MINZOOM = new Map([
  ['ocean', 0],
  ['sea', 0],
  ['continent', 0],
  ['country', 0],
  ['state', 3],
  ['territory', 3],
  ['province', 3],
  ['region', 3],
  ['city', 3],
  ['town', 5],
  ['island', 5],
  ['county', 7],
  ['district', 7],
  ['suburb', 7],
  ['village', 8],
  ['hamlet', 8],
  ['locality', 8],
  ['islet', 8],
  ['neighbourhood', 9],
  ['neighborhood', 9],
])

const NOTABLE_BUILDING_TYPES = new Set([
  'cathedral', 'church', 'chapel', 'mosque', 'synagogue', 'temple', 'shrine', 'religious',
  'castle', 'palace', 'fort', 'citadel', 'monastery', 'abbey', 'public', 'civic', 'government',
  'university', 'college', 'school', 'museum', 'theatre', 'stadium', 'train_station', 'hospital',
  'bunker', 'tower', 'ruins', 'bridge', 'hotel', 'transportation', 'industrial', 'commercial',
])

const MAJOR_HISTORIC_TYPES = new Set([
  'castle', 'fort', 'citadel', 'palace', 'battlefield', 'archaeological_site', 'ruins',
  'monument', 'memorial', 'city_gate', 'citywalls', 'aqueduct', 'monastery', 'church',
  'temple', 'pyramid', 'tomb', 'ship', 'wreck', 'tower', 'manor', 'mine',
])

function isTruthyTag(value) {
  return value === 'yes' || value === 'true' || value === '1'
}

/**
 * Classifies one GeoJSON feature from `osmium export` into zero, one, or more normalized
 * GeoJSON features targeted at exact OHM source layers with Tippecanoe minzoom/maxzoom hints.
 *
 * @param {object} feature GeoJSON Feature from osmium export
 * @param {number} maxZoom Target archive maximum zoom
 * @returns {Array<object>}
 */
export function classifyOsmFeature(feature, maxZoom = 9) {
  const geometry = feature?.geometry
  const tags = feature?.properties
  if (!geometry || !tags || typeof tags !== 'object') return []

  const geomType = geometry.type
  const isPoint = geomType === 'Point' || geomType === 'MultiPoint'
  const isLine = geomType === 'LineString' || geomType === 'MultiLineString'
  const isPoly = geomType === 'Polygon' || geomType === 'MultiPolygon'
  const osmId = parseOsmId(feature)
  const out = []

  const emit = (layer, minzoom, geom, extraProps) => {
    const clampedMin = Math.max(0, Math.min(maxZoom, minzoom))
    const props = { ...baseProperties(tags, osmId), ...extraProps }
    out.push({
      type: 'Feature',
      ...(osmId !== null ? { id: osmId } : {}),
      tippecanoe: { layer, minzoom: clampedMin, maxzoom: maxZoom },
      properties: props,
      geometry: geom,
    })
  }

  // 1. Historical & administrative boundaries -> land_ohm_lines + land_ohm_centroids
  if (tags.boundary === 'administrative' || tags.boundary === 'historical' || tags.boundary === 'historic') {
    const adminLevel = parseAdminLevel(tags.admin_level)
    const boundaryType = tags.boundary === 'administrative' ? 'administrative' : 'historical'
    const lineMinZoom = adminLevel === null
      ? 4
      : adminLevel <= 2 ? 0 : adminLevel <= 4 ? 4 : adminLevel <= 6 ? 6 : 8

    if (lineMinZoom <= maxZoom) {
      const lineGeom = extractBoundaryLines(geometry)
      if (lineGeom) {
        const lineProps = { type: boundaryType }
        if (adminLevel !== null) lineProps.admin_level = adminLevel
        if (cleanString(tags.maritime)) lineProps.maritime = cleanString(tags.maritime)
        if (cleanString(tags.disputed)) lineProps.disputed = cleanString(tags.disputed)
        emit('land_ohm_lines', lineMinZoom, lineGeom, lineProps)
      }
    }

    if (isPoly && (cleanString(tags.name) || cleanString(tags['name:en']))) {
      const centroidMinZoom = adminLevel === null
        ? 4
        : adminLevel <= 2 ? 1 : adminLevel <= 4 ? 4 : adminLevel <= 6 ? 6 : 8
      if (centroidMinZoom <= maxZoom) {
        const labelPoint = computePolygonLabelPoint(geometry)
        if (labelPoint) {
          const area = Math.round(geometryAreaDegrees(geometry) * 1e5) / 1e5
          const centroidProps = { type: boundaryType, area }
          if (adminLevel !== null) centroidProps.admin_level = adminLevel
          emit('land_ohm_centroids', centroidMinZoom, { type: 'Point', coordinates: labelPoint }, centroidProps)
        }
      }
    }
    return out
  }

  // 2. Populated places & place labels -> place_points + populated_places
  if (cleanString(tags.place)) {
    const placeType = cleanString(tags.place)
    const minzoom = PLACE_MINZOOM.get(placeType)
    if (minzoom !== undefined && minzoom <= maxZoom) {
      const pointGeom = isPoint
        ? geometry
        : isPoly
          ? (() => {
              const pt = computePolygonLabelPoint(geometry)
              return pt ? { type: 'Point', coordinates: pt } : null
            })()
          : null
      if (pointGeom && (cleanString(tags.name) || cleanString(tags['name:en']))) {
        const capitalTag = cleanString(tags.capital)
        const isCapital = capitalTag !== null && capitalTag !== 'no'
        const placeProps = { type: placeType }
        if (isCapital) placeProps.capital = 'yes'
        emit('place_points', minzoom, pointGeom, placeProps)

        const isPopulated = placeType === 'city'
          || placeType === 'town'
          || isCapital
          || (placeType === 'village' && Boolean(cleanString(tags.wikidata)))
        if (isPopulated) {
          const popMinZoom = isCapital || placeType === 'city' ? 3 : placeType === 'town' ? 5 : 7
          const featurecla = capitalTag === '4'
            ? 'Admin-1 capital'
            : isCapital
              ? 'Admin-0 capital'
              : 'Populated place'
          const popProps = { type: placeType, featurecla }
          if (isCapital) popProps.capital = 'yes'
          emit('populated_places', popMinZoom, pointGeom, popProps)
        }
      }
    }
    return out
  }

  // 3. Transport lines (highways, railways, ferries, historic trails, runways) -> transport_lines
  if (isLine) {
    const highway = cleanString(tags.highway)
    const railway = cleanString(tags.railway)
    const route = cleanString(tags.route)
    const aeroway = cleanString(tags.aeroway)
    const historic = cleanString(tags.historic)

    if (highway && HIGHWAY_MINZOOM.has(highway)) {
      const baseZoom = HIGHWAY_MINZOOM.get(highway)
      const hasNameOrDate = Boolean(cleanString(tags.name) || cleanString(tags.start_date) || cleanString(tags.end_date) || cleanString(tags.wikidata))
      // Skip unnamed, undated minor residential/pedestrian streets at regional zoom <= 9.
      if (baseZoom <= maxZoom && (baseZoom <= 7 || hasNameOrDate)) {
        const props = { class: 'highway', type: highway }
        if (cleanString(tags.construction)) props.construction = cleanString(tags.construction)
        if (cleanString(tags.service)) props.service = cleanString(tags.service)
        if (cleanString(tags.ford)) props.ford = cleanString(tags.ford)
        if (isTruthyTag(tags.bridge) || (cleanString(tags.bridge) && tags.bridge !== 'no')) props.bridge = 1
        if (isTruthyTag(tags.tunnel) || (cleanString(tags.tunnel) && tags.tunnel !== 'no')) props.tunnel = 1
        emit('transport_lines', baseZoom, geometry, props)
      }
      return out
    }

    if (railway && RAILWAY_MINZOOM.has(railway)) {
      const baseZoom = RAILWAY_MINZOOM.get(railway)
      if (baseZoom <= maxZoom) {
        const props = { class: 'railway', type: railway }
        if (cleanString(tags.usage)) props.usage = cleanString(tags.usage)
        if (cleanString(tags.service)) props.service = cleanString(tags.service)
        if (cleanString(tags.construction)) props.construction = cleanString(tags.construction)
        if (isTruthyTag(tags.bridge) || (cleanString(tags.bridge) && tags.bridge !== 'no')) props.bridge = 1
        if (isTruthyTag(tags.tunnel) || (cleanString(tags.tunnel) && tags.tunnel !== 'no')) props.tunnel = 1
        emit('transport_lines', baseZoom, geometry, props)
      }
      return out
    }

    if (route && ['ferry', 'road', 'railway', 'trade', 'caravan', 'pilgrimage', 'historic'].includes(route)) {
      emit('transport_lines', 4, geometry, { class: 'route', type: route })
      return out
    }

    if (historic === 'trail') {
      emit('transport_lines', 4, geometry, { class: 'historic', type: 'trail' })
      return out
    }

    if (aeroway === 'runway' || aeroway === 'taxiway') {
      if (7 <= maxZoom) emit('transport_lines', 7, geometry, { class: 'aeroway', type: aeroway })
      return out
    }
  }

  // 4. Water lines -> water_lines
  if (isLine) {
    const waterway = cleanString(tags.waterway)
    if (waterway && ['river', 'canal', 'stream', 'drain', 'ditch', 'dam', 'weir'].includes(waterway)) {
      const hasName = Boolean(cleanString(tags.name) || cleanString(tags['name:en']))
      const minzoom = waterway === 'river'
        ? (hasName ? 4 : 6)
        : waterway === 'canal'
          ? 6
          : waterway === 'stream'
            ? (hasName ? 7 : 8)
            : waterway === 'dam' || waterway === 'weir'
              ? 8
              : 9
      if (minzoom <= maxZoom) {
        const props = { class: 'waterway', type: waterway }
        if (cleanString(tags.bridge)) props.bridge = cleanString(tags.bridge)
        emit('water_lines', minzoom, geometry, props)
      }
      return out
    }
    if (tags.natural === 'cliff' && 8 <= maxZoom) {
      emit('water_lines', 8, geometry, { class: 'natural', type: 'cliff' })
      return out
    }
  }

  // 5. Water areas -> water_areas
  if (isPoly) {
    const isWater = tags.natural === 'water'
      || tags.waterway === 'riverbank'
      || tags.landuse === 'reservoir'
      || tags.landuse === 'basin'
      || Boolean(cleanString(tags.water))
    if (isWater) {
      const area = geometryAreaDegrees(geometry)
      const minzoom = area >= 0.5 ? 1 : area >= 0.05 ? 4 : area >= 0.005 ? 6 : 8
      if (minzoom <= maxZoom) {
        const cls = tags.waterway === 'riverbank' ? 'waterway' : tags.landuse ? 'landuse' : 'natural'
        const type = cleanString(tags.water) ?? (tags.waterway === 'riverbank' ? 'riverbank' : cleanString(tags.landuse) ?? 'water')
        emit('water_areas', minzoom, geometry, { class: cls, type, area: Math.round(area * 1e6) / 1e6 })
      }
      return out
    }
  }

  // 6. Notable buildings -> buildings (higher zoom: z8 for wikidata/major monuments, z9 otherwise)
  if (isPoly && cleanString(tags.building)) {
    const buildingType = cleanString(tags.building)
    const isWorship = tags.amenity === 'place_of_worship' || Boolean(cleanString(tags.religion))
    const hasIdentity = Boolean(cleanString(tags.wikidata) || cleanString(tags.historic) || isWorship || cleanString(tags.name))
    const isNotableType = NOTABLE_BUILDING_TYPES.has(buildingType)
    if (hasIdentity || isNotableType) {
      const minzoom = cleanString(tags.wikidata) || isWorship || cleanString(tags.historic) ? Math.min(8, maxZoom) : maxZoom
      const props = {
        class: 'building',
        type: isWorship ? 'place_of_worship' : buildingType,
      }
      if (cleanString(tags.religion)) props.religion = cleanString(tags.religion)
      if (cleanString(tags.shop)) props.shop = cleanString(tags.shop)
      emit('buildings', minzoom, geometry, props)
    }
    return out
  }

  // 7. Land use & natural cover polygons -> landuse_areas
  if (isPoly) {
    const landuse = cleanString(tags.landuse)
    const leisure = cleanString(tags.leisure)
    const natural = cleanString(tags.natural)
    const military = cleanString(tags.military)
    let cls = null
    let type = null
    if (military) { cls = 'military'; type = 'military' }
    else if (landuse) { cls = 'landuse'; type = landuse }
    else if (leisure && ['park', 'nature_reserve', 'garden'].includes(leisure)) { cls = 'leisure'; type = leisure }
    else if (natural && ['wood', 'wetland', 'glacier', 'bare_rock', 'scree', 'sand', 'heath', 'grassland', 'scrub'].includes(natural)) { cls = 'natural'; type = natural }

    if (cls && type) {
      const area = geometryAreaDegrees(geometry)
      const minzoom = area >= 0.2 ? 4 : area >= 0.01 ? 6 : 8
      if (minzoom <= maxZoom) {
        emit('landuse_areas', minzoom, geometry, { class: cls, type, area: Math.round(area * 1e6) / 1e6 })
      }
      return out
    }
  }

  // 8. Historical POIs, monuments, stations, peaks, places of worship -> amenity_points
  const historic = cleanString(tags.historic)
  const amenity = cleanString(tags.amenity)
  const railway = cleanString(tags.railway)
  const isPeak = tags.natural === 'peak'
  if (historic || amenity || railway === 'station' || railway === 'halt' || isPeak) {
    const pointGeom = isPoint
      ? geometry
      : isPoly
        ? (() => {
            const pt = computePolygonLabelPoint(geometry)
            return pt ? { type: 'Point', coordinates: pt } : null
          })()
        : null
    if (pointGeom) {
      const hasName = Boolean(cleanString(tags.name) || cleanString(tags['name:en']))
      const hasWikidata = Boolean(cleanString(tags.wikidata))
      const hasDate = Boolean(cleanString(tags.start_date) || cleanString(tags.end_date))
      const isMajor = hasWikidata
        || (historic !== null && MAJOR_HISTORIC_TYPES.has(historic))
        || amenity === 'place_of_worship'
        || amenity === 'university'
        || railway === 'station'
        || isPeak
      if (hasName || hasWikidata || isMajor || hasDate) {
        const minzoom = isMajor ? Math.min(7, maxZoom) : Math.min(8, maxZoom)
        const cls = historic ? 'historic' : amenity ? 'amenity' : isPeak ? 'natural' : 'railway'
        const type = historic ?? amenity ?? (isPeak ? 'peak' : railway)
        const props = { class: cls, type }
        if (cleanString(tags.religion)) props.religion = cleanString(tags.religion)
        emit('amenity_points', minzoom, pointGeom, props)
      }
    }
  }

  return out
}

export function findBinary(envVar, name) {
  for (const candidate of [process.env[envVar], `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, name]) {
    if (!candidate) continue
    if (candidate === name || fs.existsSync(candidate)) return candidate
  }
  throw new Error(`${name} binary not found; install ${name} or set ${envVar}`)
}

async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

const OSMIUM_FILTER_EXPRESSIONS = [
  'r/boundary=administrative',
  'r/boundary=historical',
  'r/boundary=historic',
  'w/boundary=administrative',
  'w/boundary=historical',
  'w/boundary=historic',
  'w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,road,track,path,bridleway,pedestrian,living_street,residential,construction,proposed',
  'w/railway=rail,narrow_gauge,light_rail,subway,tram,monorail,funicular,preserved,disused,abandoned,construction,proposed',
  'w/route=ferry,road,railway,trade,caravan,pilgrimage,historic',
  'r/route=ferry,road,railway,trade,caravan,pilgrimage,historic',
  'w/aeroway=runway,taxiway',
  'w/waterway=river,canal,stream,drain,ditch,dam,weir,riverbank',
  'r/waterway=river,canal,riverbank',
  'w/natural=water,wood,wetland,glacier,bare_rock,scree,sand,heath,grassland,scrub,cliff',
  'r/natural=water,wood,wetland,glacier,bare_rock,scree,sand,heath,grassland,scrub',
  'n/natural=peak',
  'w/water',
  'r/water',
  'n/place',
  'w/place',
  'r/place',
  'w/landuse',
  'r/landuse',
  'w/leisure=park,nature_reserve,garden',
  'r/leisure=park,nature_reserve,garden',
  'w/military',
  'r/military',
  'n/historic',
  'w/historic',
  'r/historic',
  'n/amenity',
  'w/amenity',
  'r/amenity=place_of_worship,university,college,hospital,theatre,library,townhall',
  'n/railway=station,halt',
  'w/building=cathedral,church,chapel,mosque,synagogue,temple,shrine,religious,castle,palace,fort,citadel,monastery,abbey,public,civic,government,university,college,school,museum,theatre,stadium,train_station,hospital,bunker,tower,ruins,bridge,hotel,transportation,industrial,commercial',
  'w/religion',
  'w/wikidata',
  'r/building',
]

const OSMIUM_INCLUDE_TAGS = [
  'name', 'name:en', 'short_name', 'official_name',
  'start_date', 'end_date', 'start_date:edtf', 'end_date:edtf',
  'boundary', 'admin_level', 'maritime', 'disputed',
  'highway', 'railway', 'route', 'aeroway',
  'bridge', 'tunnel', 'construction', 'service', 'usage', 'ford',
  'waterway', 'natural', 'water',
  'place', 'capital',
  'landuse', 'leisure', 'military',
  'historic', 'amenity', 'building', 'religion', 'shop',
  'area', 'type',
  'wikidata', 'license',
]

export const OHM_OFFLINE_POINT_LAYERS = new Set([
  'land_ohm_centroids',
  'place_points',
  'populated_places',
  'amenity_points',
])

export async function buildOhmOfflineTiles({
  pbfPath,
  outputPath,
  minZoom = 0,
  maxZoom = 9,
  maxTileBytes = 750_000,
  maxPointTileBytes = 300_000,
  simplification = 6,
  keepTemp = false,
  reuseGeojsonDir = null,
  osmiumBin = findBinary('OSMIUM_BIN', 'osmium'),
  tippecanoeBin = findBinary('TIPPECANOE_BIN', 'tippecanoe'),
  tileJoinBin = findBinary('TILE_JOIN_BIN', 'tile-join'),
}) {
  if (!reuseGeojsonDir && !fs.existsSync(pbfPath)) {
    throw new Error(`Input planet PBF does not exist: ${pbfPath}`)
  }
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true })

  const tempDir = reuseGeojsonDir
    ? path.resolve(reuseGeojsonDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-offline-tiles-'))
  fs.mkdirSync(tempDir, { recursive: true })
  const filteredPbf = path.join(tempDir, 'ohm-filtered.osm.pbf')
  const exportConfigPath = path.join(tempDir, 'osmium-export.json')
  const legacyCombinedPath = path.join(tempDir, 'ohm-normalized.geojsonseq')
  const geomGeojsonPath = path.join(tempDir, 'ohm-geometry.geojsonseq')
  const pointsGeojsonPath = path.join(tempDir, 'ohm-points.geojsonseq')
  const geomPmtilesPath = path.join(tempDir, 'ohm-geometry.pmtiles')
  const pointsPmtilesPath = path.join(tempDir, 'ohm-points.pmtiles')

  try {
    const layerCounts = Object.fromEntries(OHM_OFFLINE_SOURCE_LAYERS.map((layer) => [layer, 0]))
    let inputFeatures = 0
    let emittedFeatures = 0
    let datedFeatures = 0

    const hasSplitFiles = fs.existsSync(geomGeojsonPath) && fs.existsSync(pointsGeojsonPath)
    if (reuseGeojsonDir && !hasSplitFiles && fs.existsSync(legacyCombinedPath)) {
      console.log(`[ohm-offline] splitting cached ${legacyCombinedPath} into geometry + points streams...`)
      const geomStream = fs.createWriteStream(geomGeojsonPath, { encoding: 'utf8', highWaterMark: 4 * 1024 * 1024 })
      const pointsStream = fs.createWriteStream(pointsGeojsonPath, { encoding: 'utf8', highWaterMark: 4 * 1024 * 1024 })
      const lines = readline.createInterface({ input: fs.createReadStream(legacyCombinedPath, { encoding: 'utf8' }), crlfDelay: Infinity })
      for await (const rawLine of lines) {
        if (!rawLine) continue
        // Fast layer detection without full JSON re-serialization.
        const isPointLayer = rawLine.includes('"layer":"populated_places"')
          || rawLine.includes('"layer":"place_points"')
          || rawLine.includes('"layer":"land_ohm_centroids"')
          || rawLine.includes('"layer":"amenity_points"')
        const target = isPointLayer ? pointsStream : geomStream
        if (!target.write(`${rawLine}\n`)) {
          await new Promise((resolve) => target.once('drain', resolve))
        }
        emittedFeatures += 1
      }
      await Promise.all([
        new Promise((resolve, reject) => { geomStream.on('error', reject); geomStream.end(resolve) }),
        new Promise((resolve, reject) => { pointsStream.on('error', reject); pointsStream.end(resolve) }),
      ])
      console.log(`[ohm-offline] split ${emittedFeatures.toLocaleString('en-US')} cached features`)
    } else if (!reuseGeojsonDir || !hasSplitFiles) {
      console.log(`[ohm-offline] filtering ${path.basename(pbfPath)} with osmium tags-filter...`)
      execFileSync(
        osmiumBin,
        ['tags-filter', '--no-progress', '-O', pbfPath, ...OSMIUM_FILTER_EXPRESSIONS, '-o', filteredPbf],
        { stdio: 'inherit' },
      )
      const filteredSize = fs.statSync(filteredPbf).size
      console.log(`[ohm-offline] filtered PBF: ${(filteredSize / 1e6).toFixed(1)} MB`)

      fs.writeFileSync(exportConfigPath, JSON.stringify({
        attributes: { type: true, id: true, version: false, changeset: false, timestamp: false, uid: false, user: false, way_nodes: false },
        format_options: {},
        linear_tags: true,
        area_tags: true,
        exclude_tags: [],
        include_tags: OSMIUM_INCLUDE_TAGS,
      }, null, 2))

      console.log('[ohm-offline] streaming osmium export -> temporal & layer normalizer...')
      const geomStream = fs.createWriteStream(geomGeojsonPath, { encoding: 'utf8', highWaterMark: 4 * 1024 * 1024 })
      const pointsStream = fs.createWriteStream(pointsGeojsonPath, { encoding: 'utf8', highWaterMark: 4 * 1024 * 1024 })
      const exporter = spawn(
        osmiumBin,
        ['export', '--no-progress', '-c', exportConfigPath, '-f', 'geojsonseq', filteredPbf],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      )
      let stderr = ''
      exporter.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })

      const lines = readline.createInterface({ input: exporter.stdout, crlfDelay: Infinity })
      for await (const rawLine of lines) {
        const trimmed = rawLine.replace(/^\u001e/, '').trim()
        if (!trimmed) continue
        inputFeatures += 1
        let feature
        try {
          feature = JSON.parse(trimmed)
        } catch {
          continue
        }
        const normalized = classifyOsmFeature(feature, maxZoom)
        for (const item of normalized) {
          emittedFeatures += 1
          const layerName = item.tippecanoe.layer
          layerCounts[layerName] = (layerCounts[layerName] ?? 0) + 1
          if (item.properties.start_decdate !== undefined || item.properties.end_decdate !== undefined) {
            datedFeatures += 1
          }
          const line = `${JSON.stringify(item)}\n`
          const target = OHM_OFFLINE_POINT_LAYERS.has(layerName) ? pointsStream : geomStream
          if (!target.write(line)) {
            await new Promise((resolve) => target.once('drain', resolve))
          }
        }
        if (inputFeatures % 500_000 === 0) {
          console.log(`[ohm-offline] processed ${inputFeatures.toLocaleString('en-US')} OSM features -> ${emittedFeatures.toLocaleString('en-US')} tiled features (${datedFeatures.toLocaleString('en-US')} dated)`)
        }
      }

      const exitCode = await new Promise((resolve, reject) => {
        exporter.on('error', reject)
        exporter.on('close', resolve)
      })
      await Promise.all([
        new Promise((resolve, reject) => { geomStream.on('error', reject); geomStream.end(resolve) }),
        new Promise((resolve, reject) => { pointsStream.on('error', reject); pointsStream.end(resolve) }),
      ])
      if (exitCode !== 0) {
        throw new Error(`osmium export exited with code ${exitCode}: ${stderr.trim()}`)
      }
      console.log(`[ohm-offline] normalized ${inputFeatures.toLocaleString('en-US')} OSM features -> ${emittedFeatures.toLocaleString('en-US')} tiled features (${datedFeatures.toLocaleString('en-US')} dated)`)
      console.log('[ohm-offline] features per layer:', layerCounts)
      // Remove intermediate PBF immediately to save disk space before Tippecanoe runs.
      if (!keepTemp) fs.rmSync(filteredPbf, { force: true })
    } else {
      console.log(`[ohm-offline] reusing split GeoJSONSeq streams in ${tempDir}`)
    }

    // Pass 1: Point & label layers tiled independently with --drop-rate=1 so dense border/road
    // geometries can never starve historical cities, places, centroids, or landmarks.
    console.log(`[ohm-offline] pass 1/3: tippecanoe point/label layers (z${minZoom}..z${maxZoom}, max-tile-bytes=${maxPointTileBytes})...`)
    fs.rmSync(pointsPmtilesPath, { force: true })
    execFileSync(tippecanoeBin, [
      `--output=${pointsPmtilesPath}`,
      '--force',
      '--read-parallel',
      `--minimum-zoom=${minZoom}`,
      `--maximum-zoom=${maxZoom}`,
      '--drop-rate=1',
      `--maximum-tile-bytes=${maxPointTileBytes}`,
      '--maximum-tile-features=200000',
      '--drop-densest-as-needed',
      '--hilbert',
      pointsGeojsonPath,
    ], { stdio: 'inherit' })

    // Pass 2: Line & polygon layers tiled cleanly with zoom-adaptive simplification & density thinning.
    console.log(`[ohm-offline] pass 2/3: tippecanoe geometry layers (z${minZoom}..z${maxZoom}, max-tile-bytes=${maxTileBytes}, simplification=${simplification})...`)
    fs.rmSync(geomPmtilesPath, { force: true })
    execFileSync(tippecanoeBin, [
      `--output=${geomPmtilesPath}`,
      '--force',
      '--read-parallel',
      `--minimum-zoom=${minZoom}`,
      `--maximum-zoom=${maxZoom}`,
      `--maximum-tile-bytes=${maxTileBytes}`,
      '--maximum-tile-features=200000',
      `--simplification=${simplification}`,
      '--simplification-at-maximum-zoom=2',
      '--no-tiny-polygon-reduction-at-maximum-zoom',
      '--drop-densest-as-needed',
      '--coalesce-densest-as-needed',
      '--hilbert',
      geomGeojsonPath,
    ], { stdio: 'inherit' })

    // Pass 3: Merge both archives cleanly into one clustered Hilbert-ordered PMTiles v3 file.
    console.log(`[ohm-offline] pass 3/3: tile-join -> ${outputPath}...`)
    fs.rmSync(outputPath, { force: true })
    execFileSync(tileJoinBin, [
      '--force',
      '-pk',
      '--name=OpenHistoricalMap (offline)',
      '--attribution=OpenHistoricalMap contributors (CC0-1.0; feature-level licenses apply)',
      '--description=Offline OpenHistoricalMap historical vector tiles with start_decdate and end_decdate temporal attributes',
      `--output=${outputPath}`,
      geomPmtilesPath,
      pointsPmtilesPath,
    ], { stdio: 'inherit' })

    const outputBytes = fs.statSync(outputPath).size
    const outputSha256 = await sha256File(outputPath)
    console.log(`[ohm-offline] wrote ${outputPath} (${(outputBytes / 1e6).toFixed(2)} MB, sha256=${outputSha256})`)
    return { inputFeatures, emittedFeatures, datedFeatures, layerCounts, outputBytes, outputSha256, minZoom, maxZoom }
  } finally {
    if (!keepTemp && !reuseGeojsonDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = process.argv.slice(2)
  const keepTemp = args.includes('--keep-temp')
  const flagValue = (prefix) => {
    const entry = args.find((arg) => arg.startsWith(`${prefix}=`))
    return entry ? entry.slice(prefix.length + 1) : null
  }
  const positional = args.filter((arg) => !arg.startsWith('--'))
  const [pbfPath, outputPath] = positional
  const reuseGeojsonDir = flagValue('--reuse-geojson')
  if ((!pbfPath && !reuseGeojsonDir) || !outputPath) {
    console.error('Usage: node scripts/data/build-ohm-offline-tiles.mjs <planet.osm.pbf> <output.pmtiles> [--max-zoom=9] [--min-zoom=0] [--max-tile-bytes=800000] [--keep-temp] [--reuse-geojson=<dir>]')
    process.exit(1)
  }
  const minZoom = Number.parseInt(flagValue('--min-zoom') ?? '0', 10)
  const maxZoom = Number.parseInt(flagValue('--max-zoom') ?? '9', 10)
  const maxTileBytes = Number.parseInt(flagValue('--max-tile-bytes') ?? '750000', 10)
  const simplification = Number.parseFloat(flagValue('--simplification') ?? '6')
  await buildOhmOfflineTiles({ pbfPath, outputPath, minZoom, maxZoom, maxTileBytes, simplification, keepTemp, reuseGeojsonDir })
}
