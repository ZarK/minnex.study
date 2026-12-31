import { readFile } from 'node:fs/promises'

import { listZipEntries, readZipEntry } from '../../archive.mjs'
import { internalYearFromCalendarBp, internalYearFromCe } from './calendar.mjs'

// ArchaeoGLOBE worldwide human land use: 146 expert-assessed regions at ten
// published time slices. This adapter parses the published shapefile (Esri
// World_Eckert_IV), the consensus assessment table, and the public response
// table, and assembles dated region assessments. It never fabricates annual
// observations; runtime selects the nearest published slice.

export const ARCHAEOGLOBE_ADAPTER_VERSION = 1
export const EXPECTED_REGIONS = 146
export const EXPECTED_PUBLIC_RESPONSES = 711

// BP anchors to the conventional 1950 CE reference year; internal years are
// continuous signed integers, so 10,000 BP lands at internal -8050 and is
// always presented with its published label ("10,000 BP").
export const TIME_SLICES = [
  { code: '10KBP', publicCode: '10000', label: '10,000 BP', year: internalYearFromCalendarBp(10_000) },
  { code: '8KBP', publicCode: '08000', label: '8,000 BP', year: internalYearFromCalendarBp(8_000) },
  { code: '6KBP', publicCode: '06000', label: '6,000 BP', year: internalYearFromCalendarBp(6_000) },
  { code: '4KBP', publicCode: '04000', label: '4,000 BP', year: internalYearFromCalendarBp(4_000) },
  { code: '3KBP', publicCode: '03000', label: '3,000 BP', year: internalYearFromCalendarBp(3_000) },
  { code: '2KBP', publicCode: '02000', label: '2,000 BP', year: internalYearFromCalendarBp(2_000) },
  { code: '1KBP', publicCode: '01000', label: '1,000 BP', year: internalYearFromCalendarBp(1_000) },
  { code: '1500CE', publicCode: '00500', label: '1500 CE', year: internalYearFromCe(1500) },
  { code: '1750CE', publicCode: '00250', label: '1750 CE', year: internalYearFromCe(1750) },
  { code: '1850CE', publicCode: '00150', label: '1850 CE', year: internalYearFromCe(1850) },
]

export const LAND_USE_LEVELS = {
  none: { rank: 0, meaning: 'no evidence of this land-use type in the source assessment' },
  minimal: { rank: 1, range: '<1%' },
  common: { rank: 2, range: '1-20%' },
  widespread: { rank: 3, range: '>20%' },
}

// assetPaths: { regions, consensus, public } absolute file paths for the
// pinned ArchaeoGLOBE artifacts.
export async function loadArchaeoglobe(assetPaths) {
  const regionArchive = await readFile(assetPaths.regions)
  const zipEntries = listZipEntries(regionArchive)
  const dbfRows = parseDbf(readSingleEntry(regionArchive, zipEntries, '.dbf'))
  const geometries = parseShapeFile(readSingleEntry(regionArchive, zipEntries, '.shp'))
  const consensusRows = parseDelimited(await readFile(assetPaths.consensus, 'utf8'))
  const publicRows = parseDelimited(await readFile(assetPaths.public, 'utf8'))

  assert(dbfRows.length === EXPECTED_REGIONS, `ARCHAEOGLOBE_REGION_ATTRIBUTE_DRIFT:${dbfRows.length}`)
  assert(geometries.length === EXPECTED_REGIONS, `ARCHAEOGLOBE_REGION_GEOMETRY_DRIFT:${geometries.length}`)
  assert(consensusRows.length === EXPECTED_REGIONS, `ARCHAEOGLOBE_CONSENSUS_ROW_DRIFT:${consensusRows.length}`)
  assert(publicRows.length === EXPECTED_PUBLIC_RESPONSES, `ARCHAEOGLOBE_PUBLIC_ROW_DRIFT:${publicRows.length}`)

  const consensusByRegion = new Map(consensusRows.map((row) => [Number(row.Region), row]))
  const responsesByRegion = new Map()
  for (const row of publicRows) {
    const regionId = Number(row.REGION_ID)
    const rows = responsesByRegion.get(regionId) ?? []
    rows.push(row)
    responsesByRegion.set(regionId, rows)
  }

  const regions = dbfRows.map((attributes, index) => {
    const regionId = Number(attributes.Archaeo_ID)
    const consensus = consensusByRegion.get(regionId)
    const responses = responsesByRegion.get(regionId)
    assert(geometries[index], `ARCHAEOGLOBE_REGION_GEOMETRY_MISSING:${regionId}`)
    assert(consensus, `ARCHAEOGLOBE_CONSENSUS_MISSING:${regionId}`)
    assert(responses?.length, `ARCHAEOGLOBE_RESPONSES_MISSING:${regionId}`)
    // The source tables intentionally use punctuation variants ("and" versus
    // "+"), and their Côte d'Ivoire labels contain lossy replacement
    // characters. Region IDs are the source's stable join key; the geometry
    // DBF supplies the canonical, correctly encoded display label.
    assert(consensus.Label, `ARCHAEOGLOBE_CONSENSUS_LABEL_EMPTY:${regionId}`)
    assert(new Set(responses.map((row) => row.REGION_LAB)).size === 1, `ARCHAEOGLOBE_RESPONSE_LABELS_INCONSISTENT:${regionId}`)
    return {
      regionId,
      regionName: attributes.Archaeo_RG,
      worldRegionId: Number(attributes.World_ID),
      worldRegionName: attributes.World_RG,
      totalAreaKm2: Number(attributes.Total_Area),
      landAreaKm2: Number(attributes.Land_Area),
      geometry: geometries[index],
      consensus,
      responses,
    }
  })

  const regionIds = regions.map((region) => region.regionId)
  assert(new Set(regionIds).size === EXPECTED_REGIONS, 'ARCHAEOGLOBE_REGION_IDS_NOT_UNIQUE')
  assert(regionIds.every((id, index) => id === index + 1), 'ARCHAEOGLOBE_REGION_IDS_NOT_SEQUENTIAL')

  return { regions, timeSlices: TIME_SLICES }
}

// One region×slice assessment with consumer summary fields.
export function sliceAssessment(region, timeSlice) {
  const foraging = consensusValue(region.consensus, ['FHG'], timeSlice.code, normalizeLandUse)
  const extensiveAgriculture = consensusValue(region.consensus, ['EXAGR', 'EXAG'], timeSlice.code, normalizeLandUse)
  const intensiveAgriculture = consensusValue(region.consensus, ['INAG'], timeSlice.code, normalizeLandUse)
  const pastoralism = consensusValue(region.consensus, ['PAS'], timeSlice.code, normalizeLandUse)
  const urbanCenters = consensusValue(region.consensus, ['URBAN'], timeSlice.code, normalizeUrban)
  return {
    foraging,
    foragingRank: LAND_USE_LEVELS[foraging].rank,
    extensiveAgriculture,
    extensiveAgricultureRank: LAND_USE_LEVELS[extensiveAgriculture].rank,
    intensiveAgriculture,
    intensiveAgricultureRank: LAND_USE_LEVELS[intensiveAgriculture].rank,
    pastoralism,
    pastoralismRank: LAND_USE_LEVELS[pastoralism].rank,
    urbanCenters,
    urbanCentersRank: { absent: 0, split: 1, present: 2 }[urbanCenters],
    responses: responseSummary(region.responses, timeSlice),
  }
}

function readSingleEntry(archiveBytes, entries, extension) {
  const matches = entries.filter((entry) => entry.name.toLowerCase().endsWith(extension))
  assert(matches.length === 1, `ARCHAEOGLOBE_ARCHIVE_ENTRY_AMBIGUOUS:${extension}:${matches.length}`)
  return readZipEntry(archiveBytes, matches[0])
}

function parseDelimited(text, delimiter = '\t') {
  const rows = []
  let row = []
  let value = ''
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        value += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        value += character
      }
    } else if (character === '"') {
      quoted = true
    } else if (character === delimiter) {
      row.push(value)
      value = ''
    } else if (character === '\n') {
      row.push(value.endsWith('\r') ? value.slice(0, -1) : value)
      if (row.some((entry) => entry !== '')) rows.push(row)
      row = []
      value = ''
    } else {
      value += character
    }
  }

  if (value || row.length) {
    row.push(value.endsWith('\r') ? value.slice(0, -1) : value)
    if (row.some((entry) => entry !== '')) rows.push(row)
  }

  assert(!quoted, 'ARCHAEOGLOBE_DELIMITED_UNTERMINATED_QUOTE')
  assert(rows.length > 1, 'ARCHAEOGLOBE_DELIMITED_EMPTY')
  const headers = rows[0].map((header, index) => (index === 0 ? header.replace(/^\uFEFF/, '') : header))
  return rows.slice(1).map((values, rowIndex) => {
    assert(values.length === headers.length, `ARCHAEOGLOBE_DELIMITED_FIELD_COUNT:${rowIndex + 2}`)
    return Object.fromEntries(headers.map((header, index) => [header, values[index]]))
  })
}

function parseDbf(buffer) {
  const recordCount = buffer.readUInt32LE(4)
  const headerLength = buffer.readUInt16LE(8)
  const recordLength = buffer.readUInt16LE(10)
  const fields = []

  for (let offset = 32; offset < headerLength - 1; offset += 32) {
    if (buffer[offset] === 0x0d) break
    const name = buffer.subarray(offset, offset + 11).toString('latin1').replace(/\0.*$/, '').trim()
    fields.push({
      name,
      type: String.fromCharCode(buffer[offset + 11]),
      length: buffer[offset + 16],
      decimals: buffer[offset + 17],
    })
  }

  const records = []
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const recordOffset = headerLength + recordIndex * recordLength
    if (buffer[recordOffset] === 0x2a) continue
    const record = {}
    let fieldOffset = recordOffset + 1
    for (const field of fields) {
      // The DBF does not declare a code page, but its non-ASCII label is
      // stored as UTF-8 (Côte d'Ivoire). Decoding as Latin-1 would surface
      // mojibake.
      const rawValue = buffer.subarray(fieldOffset, fieldOffset + field.length).toString('utf8').trim()
      fieldOffset += field.length
      if (field.type === 'N' || field.type === 'F') record[field.name] = rawValue === '' ? null : Number(rawValue)
      else if (field.type === 'L') record[field.name] = /^[YyTt]$/.test(rawValue)
      else record[field.name] = rawValue || null
    }
    records.push(record)
  }

  assert(records.length === recordCount, `ARCHAEOGLOBE_DBF_DELETED_RECORDS:${records.length}:${recordCount}`)
  return records
}

function closeRing(points) {
  const first = points[0]
  const last = points.at(-1)
  if (first[0] === last[0] && first[1] === last[1]) return points
  return [...points, first]
}

function parseShapeFile(buffer) {
  assert(buffer.readUInt32BE(0) === 9994, 'ARCHAEOGLOBE_SHAPEFILE_CODE_INVALID')
  assert(buffer.readUInt32LE(28) === 1000, 'ARCHAEOGLOBE_SHAPEFILE_VERSION_UNSUPPORTED')
  assert(buffer.readUInt32LE(32) === 5, 'ARCHAEOGLOBE_SHAPEFILE_TYPE_UNSUPPORTED')
  const records = []
  let offset = 100

  while (offset < buffer.length) {
    assert(offset + 8 <= buffer.length, 'ARCHAEOGLOBE_SHAPEFILE_RECORD_TRUNCATED')
    const recordNumber = buffer.readUInt32BE(offset)
    const contentLength = buffer.readUInt32BE(offset + 4) * 2
    const contentOffset = offset + 8
    const contentEnd = contentOffset + contentLength
    assert(contentEnd <= buffer.length, `ARCHAEOGLOBE_SHAPEFILE_RECORD_TRUNCATED:${recordNumber}`)
    const shapeType = buffer.readUInt32LE(contentOffset)
    if (shapeType === 0) {
      records.push(null)
    } else {
      assert(shapeType === 5, `ARCHAEOGLOBE_SHAPE_TYPE_UNSUPPORTED:${recordNumber}:${shapeType}`)
      const partCount = buffer.readUInt32LE(contentOffset + 36)
      const pointCount = buffer.readUInt32LE(contentOffset + 40)
      const partsOffset = contentOffset + 44
      const pointsOffset = partsOffset + partCount * 4
      const partStarts = Array.from({ length: partCount }, (_, index) => buffer.readUInt32LE(partsOffset + index * 4))
      const points = Array.from({ length: pointCount }, (_, index) => [
        buffer.readDoubleLE(pointsOffset + index * 16),
        buffer.readDoubleLE(pointsOffset + index * 16 + 8),
      ])
      const rings = partStarts.map((start, index) => closeRing(points.slice(start, partStarts[index + 1] ?? pointCount)))
      records.push(buildGeometry(rings))
    }
    offset = contentEnd
  }

  return records
}

function signedArea(ring) {
  let area = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    area += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return area / 2
}

function ringBounds(ring) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of ring) {
    bounds[0] = Math.min(bounds[0], x)
    bounds[1] = Math.min(bounds[1], y)
    bounds[2] = Math.max(bounds[2], x)
    bounds[3] = Math.max(bounds[3], y)
  }
  return bounds
}

function boundsContain(bounds, point) {
  return point[0] >= bounds[0] && point[0] <= bounds[2] && point[1] >= bounds[1] && point[1] <= bounds[3]
}

function pointInRing(point, ring) {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [x, y] = ring[index]
    const [previousX, previousY] = ring[previous]
    const crosses = y > point[1] !== previousY > point[1]
    if (crosses && point[0] < ((previousX - x) * (point[1] - y)) / (previousY - y) + x) inside = !inside
  }
  return inside
}

function orientRing(ring, counterClockwise) {
  const isCounterClockwise = signedArea(ring) > 0
  return isCounterClockwise === counterClockwise ? ring : [...ring].reverse()
}

function inverseEckertFour([x, y]) {
  // Esri World_Eckert_IV (WKID 54012) uses the WGS84 semimajor axis as its
  // spherical radius. Using an authalic radius moves dateline vertices outside
  // +/-180 degrees; 6378137 reproduces the source's exact world seam.
  const radius = 6_378_137
  const thetaArgument = y / (2 * radius * Math.sqrt(Math.PI / (4 + Math.PI)))
  const theta = Math.asin(Math.max(-1, Math.min(1, thetaArgument)))
  const latitudeArgument = (theta + Math.sin(theta) * Math.cos(theta) + 2 * Math.sin(theta)) / (2 + Math.PI / 2)
  const latitude = Math.asin(Math.max(-1, Math.min(1, latitudeArgument)))
  const longitude = (x * Math.sqrt(Math.PI * (4 + Math.PI))) / (2 * radius * (1 + Math.cos(theta)))
  const longitudeDegrees = Math.max(-180, Math.min(180, longitude * 180 / Math.PI))
  const latitudeDegrees = latitude * 180 / Math.PI
  return [Number(longitudeDegrees.toFixed(6)), Number(latitudeDegrees.toFixed(6))]
}

function buildGeometry(sourceRings) {
  const rings = sourceRings
    .filter((ring) => ring.length >= 4 && Math.abs(signedArea(ring)) > 0)
    .map((ring) => ({ ring, bounds: ringBounds(ring), area: Math.abs(signedArea(ring)), parent: null, depth: 0 }))
    .sort((left, right) => right.area - left.area)

  for (let index = 0; index < rings.length; index += 1) {
    const ring = rings[index]
    const point = ring.ring[0]
    const containers = rings.slice(0, index).filter((candidate) => boundsContain(candidate.bounds, point) && pointInRing(point, candidate.ring))
    if (containers.length) {
      ring.parent = containers.reduce((smallest, candidate) => candidate.area < smallest.area ? candidate : smallest)
      ring.depth = ring.parent.depth + 1
    }
  }

  const polygons = []
  for (const exterior of rings.filter((ring) => ring.depth % 2 === 0)) {
    const holes = rings.filter((ring) => ring.parent === exterior && ring.depth % 2 === 1)
    polygons.push([
      orientRing(exterior.ring, true).map(inverseEckertFour),
      ...holes.map((hole) => orientRing(hole.ring, false).map(inverseEckertFour)),
    ])
  }

  assert(polygons.length > 0, 'ARCHAEOGLOBE_POLYGON_WITHOUT_EXTERIOR')
  return polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons }
}

function findField(row, candidates) {
  const fields = new Map(Object.keys(row).map((key) => [key.toLowerCase(), key]))
  for (const candidate of candidates) {
    const field = fields.get(candidate.toLowerCase())
    if (field) return row[field]
  }
  throw new Error(`ARCHAEOGLOBE_FIELD_MISSING:${candidates.join(',')}`)
}

function normalizeLandUse(value) {
  const normalized = String(value).trim().toLowerCase()
  for (const level of Object.keys(LAND_USE_LEVELS)) {
    if (normalized === level || normalized.startsWith(`${level} `)) return level
  }
  throw new Error(`ARCHAEOGLOBE_LAND_USE_LEVEL_UNKNOWN:${value}`)
}

function normalizeUrban(value) {
  const normalized = String(value).trim().toLowerCase()
  assert(['absent', 'split', 'present'].includes(normalized), `ARCHAEOGLOBE_URBAN_VALUE_UNKNOWN:${value}`)
  return normalized
}

function countValues(values, normalize = (value) => String(value).trim().toLowerCase()) {
  const counts = {}
  for (const value of values) {
    const key = normalize(value)
    counts[key] = (counts[key] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)))
}

function consensusValue(row, prefixes, timeCode, normalize) {
  const candidates = prefixes.map((prefix) => `${prefix}_${timeCode}`)
  return normalize(findField(row, candidates))
}

function responseSummary(rows, timeSlice) {
  const field = (prefix) => `${prefix}_${timeSlice.publicCode}`
  return {
    responseCount: rows.length,
    contributorCount: new Set(rows.map((row) => row.CONTRIBUTR)).size,
    expertise: countValues(rows.map((row) => row[field('EXP')])),
    dataQuality: countValues(rows.map((row) => row[field('DQ')])),
    publishedExcavations: countValues(rows.map((row) => row.RN_SITES)),
    landUse: {
      foraging: countValues(rows.map((row) => row[field('HUNT')]), normalizeLandUse),
      extensiveAgriculture: countValues(rows.map((row) => row[field('EXAG')]), normalizeLandUse),
      intensiveAgriculture: countValues(rows.map((row) => row[field('INAG')]), normalizeLandUse),
      pastoralism: countValues(rows.map((row) => row[field('PAST')]), normalizeLandUse),
    },
    urbanCenters: countValues(rows.map((row) => row[field('URBN')]), (value) => String(value).trim().toLowerCase()),
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}
