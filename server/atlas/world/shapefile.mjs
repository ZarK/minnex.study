// A purpose-built ESRI shapefile reader for the RESOLVE Ecoregions 2017
// polygons and Natural Earth river lines: the .shp geometry file and its .dbf
// attribute table, both stable public binary specifications. Every structural
// surprise fails loudly instead of yielding partial geography.

import { decodeMaybeUtf8 } from './text-encoding.mjs'

const SHAPE_MAGIC = 9994
const SHAPE_NULL = 0
const SHAPE_POLYLINE = 3
const SHAPE_POLYGON = 5
const SHAPE_POLYLINE_Z = 13
const SHAPE_POLYGON_Z = 15
const SHAPE_POLYLINE_M = 23
const SHAPE_POLYGON_M = 25
const MAX_RECORD_POINTS = 4_000_000

// Parses the .shp polygon geometry stream. Yields one entry per record:
// { recordNumber, rings } where rings are [ [lon, lat], ... ] arrays in file
// order (outer rings clockwise per the specification, holes counter-clockwise).
// Callers that only need one record at a time should iterate this instead of
// collecting every ring, so worldwide shapefiles do not have to sit in memory
// as JavaScript arrays all at once.
export function* iterateShapefilePolygons(shpBytes) {
  const buffer = Buffer.isBuffer(shpBytes) ? shpBytes : Buffer.from(shpBytes)
  if (buffer.length < 100) throw new Error('SHAPEFILE_TRUNCATED')
  if (buffer.readInt32BE(0) !== SHAPE_MAGIC) throw new Error('SHAPEFILE_BAD_MAGIC')
  const declaredType = buffer.readInt32LE(32)
  if (![SHAPE_POLYGON, SHAPE_POLYGON_Z, SHAPE_POLYGON_M].includes(declaredType)) {
    throw new Error(`SHAPEFILE_UNSUPPORTED_TYPE_${declaredType}`)
  }

  let offset = 100
  while (offset + 8 <= buffer.length) {
    const recordNumber = buffer.readInt32BE(offset)
    const contentWords = buffer.readInt32BE(offset + 4)
    const contentStart = offset + 8
    const contentEnd = contentStart + contentWords * 2
    if (contentEnd > buffer.length) throw new Error('SHAPEFILE_RECORD_TRUNCATED')
    const shapeType = buffer.readInt32LE(contentStart)
    if (shapeType === SHAPE_NULL) {
      offset = contentEnd
      continue
    }
    if (![SHAPE_POLYGON, SHAPE_POLYGON_Z, SHAPE_POLYGON_M].includes(shapeType)) {
      throw new Error(`SHAPEFILE_UNSUPPORTED_TYPE_${shapeType}`)
    }
    // Polygon content: box (4 doubles), numParts, numPoints, parts, points.
    const numParts = buffer.readInt32LE(contentStart + 36)
    const numPoints = buffer.readInt32LE(contentStart + 40)
    if (numParts <= 0 || numPoints <= 0 || numPoints > MAX_RECORD_POINTS) throw new Error('SHAPEFILE_RECORD_INVALID')
    const partsStart = contentStart + 44
    const pointsStart = partsStart + numParts * 4
    if (pointsStart + numPoints * 16 > contentEnd) throw new Error('SHAPEFILE_RECORD_TRUNCATED')
    const partOffsets = []
    for (let part = 0; part < numParts; part += 1) {
      partOffsets.push(buffer.readInt32LE(partsStart + part * 4))
    }
    const rings = []
    for (let part = 0; part < numParts; part += 1) {
      const start = partOffsets[part]
      const end = part + 1 < numParts ? partOffsets[part + 1] : numPoints
      if (start < 0 || end <= start || end > numPoints) throw new Error('SHAPEFILE_RECORD_INVALID')
      const ring = []
      for (let point = start; point < end; point += 1) {
        const base = pointsStart + point * 16
        ring.push([buffer.readDoubleLE(base), buffer.readDoubleLE(base + 8)])
      }
      if (ring.length >= 4) rings.push(ring)
    }
    if (rings.length > 0) yield { recordNumber, rings }
    offset = contentEnd
  }
}

export function parseShapefilePolygons(shpBytes) {
  return [...iterateShapefilePolygons(shpBytes)]
}

// Parses a PolyLine, PolyLineZ, or PolyLineM shapefile. Each record yields
// { recordNumber, parts }, where each part is one ordered coordinate line.
// Z and M arrays follow the shared XY payload and are intentionally ignored.
export function* iterateShapefilePolylines(shpBytes) {
  const buffer = Buffer.isBuffer(shpBytes) ? shpBytes : Buffer.from(shpBytes)
  if (buffer.length < 100) throw new Error('SHAPEFILE_TRUNCATED')
  if (buffer.readInt32BE(0) !== SHAPE_MAGIC) throw new Error('SHAPEFILE_BAD_MAGIC')
  const declaredType = buffer.readInt32LE(32)
  if (![SHAPE_POLYLINE, SHAPE_POLYLINE_Z, SHAPE_POLYLINE_M].includes(declaredType)) {
    throw new Error(`SHAPEFILE_UNSUPPORTED_TYPE_${declaredType}`)
  }

  let offset = 100
  while (offset + 8 <= buffer.length) {
    const recordNumber = buffer.readInt32BE(offset)
    const contentWords = buffer.readInt32BE(offset + 4)
    const contentStart = offset + 8
    const contentEnd = contentStart + contentWords * 2
    if (contentEnd > buffer.length) throw new Error('SHAPEFILE_RECORD_TRUNCATED')
    const shapeType = buffer.readInt32LE(contentStart)
    if (shapeType === SHAPE_NULL) {
      offset = contentEnd
      continue
    }
    if (![SHAPE_POLYLINE, SHAPE_POLYLINE_Z, SHAPE_POLYLINE_M].includes(shapeType)) {
      throw new Error(`SHAPEFILE_UNSUPPORTED_TYPE_${shapeType}`)
    }
    const numParts = buffer.readInt32LE(contentStart + 36)
    const numPoints = buffer.readInt32LE(contentStart + 40)
    if (numParts <= 0 || numPoints <= 0 || numPoints > MAX_RECORD_POINTS) throw new Error('SHAPEFILE_RECORD_INVALID')
    const partsStart = contentStart + 44
    const pointsStart = partsStart + numParts * 4
    if (pointsStart + numPoints * 16 > contentEnd) throw new Error('SHAPEFILE_RECORD_TRUNCATED')
    const partOffsets = []
    for (let part = 0; part < numParts; part += 1) {
      partOffsets.push(buffer.readInt32LE(partsStart + part * 4))
    }
    const parts = []
    for (let part = 0; part < numParts; part += 1) {
      const start = partOffsets[part]
      const end = part + 1 < numParts ? partOffsets[part + 1] : numPoints
      if (start < 0 || end <= start || end > numPoints) throw new Error('SHAPEFILE_RECORD_INVALID')
      const line = []
      for (let point = start; point < end; point += 1) {
        const base = pointsStart + point * 16
        line.push([buffer.readDoubleLE(base), buffer.readDoubleLE(base + 8)])
      }
      if (line.length >= 2) parts.push(line)
    }
    if (parts.length > 0) yield { recordNumber, parts }
    offset = contentEnd
  }
}

export function parseShapefilePolylines(shpBytes) {
  return [...iterateShapefilePolylines(shpBytes)]
}

// Parses the .dbf attribute table into one plain object per record, keyed by
// field name, with numeric fields as numbers and text fields as repaired
// strings. Deleted rows are skipped but keep their positional index so .shp
// records stay aligned by array position.
export function parseDbfTable(dbfBytes) {
  const buffer = Buffer.isBuffer(dbfBytes) ? dbfBytes : Buffer.from(dbfBytes)
  if (buffer.length < 32) throw new Error('DBF_TRUNCATED')
  const recordCount = buffer.readUInt32LE(4)
  const headerSize = buffer.readUInt16LE(8)
  const recordSize = buffer.readUInt16LE(10)
  if (headerSize < 33 || recordSize < 1) throw new Error('DBF_HEADER_INVALID')

  const fields = []
  let cursor = 32
  while (cursor + 32 <= headerSize && buffer[cursor] !== 0x0d) {
    const rawName = buffer.subarray(cursor, cursor + 11)
    const terminator = rawName.indexOf(0)
    fields.push({
      name: rawName.subarray(0, terminator === -1 ? 11 : terminator).toString('latin1'),
      type: String.fromCharCode(buffer[cursor + 11]),
      length: buffer[cursor + 16],
    })
    cursor += 32
  }
  if (fields.length === 0) throw new Error('DBF_NO_FIELDS')

  const rows = []
  for (let record = 0; record < recordCount; record += 1) {
    const base = headerSize + record * recordSize
    if (base + recordSize > buffer.length) throw new Error('DBF_TRUNCATED')
    if (buffer[base] === 0x2a) {
      rows.push(null)
      continue
    }
    const row = {}
    let fieldOffset = base + 1
    for (const field of fields) {
      const raw = buffer.subarray(fieldOffset, fieldOffset + field.length).toString('latin1').trim()
      fieldOffset += field.length
      if (field.type === 'N' || field.type === 'F') {
        row[field.name] = raw === '' ? null : Number(raw)
      } else {
        row[field.name] = decodeMaybeUtf8(raw)
      }
    }
    rows.push(row)
  }
  return { fields, rows }
}
