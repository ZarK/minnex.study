// Dependency-free ESRI Shapefile (.shp) + dBASE III (.dbf) reader for the Natural Earth
// physical-geography layers the historical atlas installs (server/resource-catalog.mjs's
// historical-map resource: land/coastline/ocean/lakes/rivers/relief, published at 1:50m
// physical scale). Every ne_50m_*.prj shipped in that resource is a plain WGS84 GEOGCS with
// no projection, so this module never reprojects -- .shp coordinates are read straight
// through as GeoFeature LonLat [lon, lat] pairs (docs/spec.md section 4: no projection may
// ever invent a location). The module is pure (no resource-store import) so it can parse
// standalone Buffer/Uint8Array pairs in tests; a later issue's atlas-service wires
// resource-store's readInstalledAsset bytes into parseNaturalEarthLayer.
//
// Format references: ESRI Shapefile Technical Description (July 1998) for .shp, and the
// dBASE III file format for .dbf (the format Shapefile attribute tables use).

import { listZipEntries, readZipEntry } from '../archive.mjs'

const shpFileCode = 9994
const shpHeaderBytes = 100
const dbfFieldTerminator = 0x0d
const dbfRecordActive = 0x20
const dbfRecordDeleted = 0x2a

// ESRI shape type codes: Null/Point/PolyLine/Polygon/MultiPoint, plus their Z (elevation)
// and M (measure) variants. ne_50m layers only ever use the plain 2D codes (0/1/3/5/8), but
// a record's declared content length (read from its 8-byte record header) tells the reader
// exactly how many bytes belong to the record regardless of shape type, so any trailing Z/M
// arrays a Z/M variant would carry are skipped rather than mis-parsed as the next record.
const shapeFamilyByType = new Map([
  [0, 'null'],
  [1, 'point'], [11, 'point'], [21, 'point'],
  [3, 'polyline'], [13, 'polyline'], [23, 'polyline'],
  [5, 'polygon'], [15, 'polygon'], [25, 'polygon'],
  [8, 'multipoint'], [18, 'multipoint'], [28, 'multipoint'],
])

// BaseLayer only distinguishes 'polygon' | 'line' (src/domain/atlas.ts); point and
// multipoint layers (e.g. the relief/elevation-points layer) are carried as degenerate
// lines -- a point becomes a single-point line, matching GeoFeature's documented shape of
// "rings (polygon) or a single line wrapped in one array".
const geometryKindByFamily = {
  polygon: 'polygon',
  polyline: 'line',
  point: 'line',
  multipoint: 'line',
  null: 'line',
}

/**
 * Parses one Natural Earth-style .shp + .dbf pair into GeoFeature-shaped features
 * (src/domain/atlas.ts: geometry is rings for a polygon, or a single line/point wrapped in
 * one array; properties is a flat string/number/null record). The .dbf drives which records
 * survive: a dBASE record marked deleted (leading 0x2A flag) is dropped from the output
 * along with its positionally-matched .shp record, so `features` may be shorter than the
 * raw .shp record count.
 *
 * @param {Buffer|Uint8Array} shpBytes
 * @param {Buffer|Uint8Array} dbfBytes
 * @returns {{ shapeType: number, features: Array<{ geometry: number[][][], properties: Record<string, string|number|null> }> }}
 */
export function parseShapefile(shpBytes, dbfBytes) {
  const shp = toBuffer(shpBytes)
  const dbf = toBuffer(dbfBytes)

  const { shapeType, geometries } = readShapefileGeometries(shp)
  const { records: dbfRecords } = readDbfRecords(dbf)

  if (geometries.length !== dbfRecords.length) {
    throw new Error(`SHAPEFILE_RECORD_COUNT_MISMATCH: .shp has ${geometries.length} records but .dbf has ${dbfRecords.length}`)
  }

  const features = []
  for (let index = 0; index < geometries.length; index += 1) {
    const record = dbfRecords[index]
    if (record.deleted) continue
    features.push({ geometry: geometries[index], properties: record.values })
  }

  return { shapeType, features }
}

/**
 * Locates and parses the .shp/.dbf pair inside a Natural Earth ne_50m_*.zip asset (as
 * installed by the historical-map resource's land/coastline/ocean/lakes/rivers/relief
 * assets) into a BaseLayer-shaped { id, geometryKind, features }. `id` is the shared
 * basename the .shp/.dbf/.shx/.prj/.cpg entries carry inside the zip (e.g. 'ne_50m_land'),
 * not the catalog asset id -- this module has no resource-catalog dependency, so mapping
 * that basename to a catalog layer id ('land', 'rivers', ...) is left to the caller.
 *
 * @param {Buffer|Uint8Array} zipBytes
 * @returns {{ id: string, geometryKind: 'polygon'|'line', features: Array<{ geometry: number[][][], properties: Record<string, string|number|null> }> }}
 */
export function parseNaturalEarthLayer(zipBytes) {
  const archiveBytes = toBuffer(zipBytes)
  const entries = listZipEntries(archiveBytes)
  const shpEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.shp'))
  const dbfEntry = entries.find((entry) => entry.name.toLowerCase().endsWith('.dbf'))
  if (!shpEntry) throw new Error('NATURAL_EARTH_SHP_ENTRY_MISSING')
  if (!dbfEntry) throw new Error('NATURAL_EARTH_DBF_ENTRY_MISSING')

  const shpBytes = readZipEntry(archiveBytes, shpEntry)
  const dbfBytes = readZipEntry(archiveBytes, dbfEntry)
  const { shapeType, features } = parseShapefile(shpBytes, dbfBytes)
  const family = shapeFamilyByType.get(shapeType) ?? 'polyline'
  const baseName = shpEntry.name.slice(shpEntry.name.lastIndexOf('/') + 1)
  const id = baseName.slice(0, baseName.length - '.shp'.length)

  return { id, geometryKind: geometryKindByFamily[family] ?? 'line', features }
}

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

// ---------------------------------------------------------------------------
// .shp: 100-byte header, then variable-length records (8-byte big-endian record header +
// little-endian shape content).
// ---------------------------------------------------------------------------

function readShapefileGeometries(shp) {
  if (shp.length < shpHeaderBytes) throw new Error('SHP_HEADER_TRUNCATED')
  const fileCode = shp.readInt32BE(0)
  if (fileCode !== shpFileCode) throw new Error(`SHP_FILE_CODE_INVALID:${fileCode}`)
  const fileLengthBytes = shp.readInt32BE(24) * 2
  if (fileLengthBytes !== shp.length) {
    throw new Error(`SHP_FILE_LENGTH_MISMATCH: header declares ${fileLengthBytes} bytes but the file is ${shp.length} bytes`)
  }
  const shapeType = shp.readInt32LE(32)
  if (!shapeFamilyByType.has(shapeType)) throw new Error(`SHP_SHAPE_TYPE_UNSUPPORTED:${shapeType}`)

  const geometries = []
  let offset = shpHeaderBytes
  while (offset < shp.length) {
    if (offset + 8 > shp.length) throw new Error('SHP_RECORD_HEADER_TRUNCATED')
    const contentLengthBytes = shp.readInt32BE(offset + 4) * 2
    const contentStart = offset + 8
    const contentEnd = contentStart + contentLengthBytes
    if (contentLengthBytes < 4 || contentEnd > shp.length) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
    // Pass contentEnd so the geometry read cannot run past this record's declared content into the
    // next record's bytes (a malformed .shp whose embedded numParts/numPoints overrun the declared
    // contentLength must fail loudly rather than fabricate geometry from the following record).
    geometries.push(readShapeGeometry(shp, contentStart, contentEnd))
    offset = contentEnd
  }
  return { shapeType, geometries }
}

// Reads one record's geometry into GeoFeature-shaped rings: [] for Null, a single
// one-point "ring" for Point, a single ring carrying every point for MultiPoint, and one
// ring per part (split at the parts' point offsets) for PolyLine/Polygon.
function readShapeGeometry(shp, start, limit) {
  const recordShapeType = shp.readInt32LE(start)
  const family = shapeFamilyByType.get(recordShapeType)
  if (!family) throw new Error(`SHP_SHAPE_TYPE_UNSUPPORTED:${recordShapeType}`)

  if (family === 'null') return []

  if (family === 'point') {
    if (start + 20 > limit) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
    const x = shp.readDoubleLE(start + 4)
    const y = shp.readDoubleLE(start + 12)
    return [[[x, y]]]
  }

  if (family === 'multipoint') {
    // shapeType(4) + bbox(32) + numPoints(4) + points(numPoints*16)
    if (start + 40 > limit) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
    const numPoints = shp.readInt32LE(start + 36)
    if (numPoints < 0) throw new Error('SHP_MULTIPOINT_COUNT_INVALID')
    if (start + 40 + numPoints * 16 > limit) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
    return [readPoints(shp, start + 40, numPoints)]
  }

  // PolyLine/Polygon: shapeType(4) + bbox(32) + numParts(4) + numPoints(4) +
  // parts(numParts*4) + points(numPoints*16)
  if (start + 44 > limit) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
  const numParts = shp.readInt32LE(start + 36)
  const numPoints = shp.readInt32LE(start + 40)
  if (numParts < 0 || numPoints < 0) throw new Error('SHP_PART_OR_POINT_COUNT_INVALID')
  const partsStart = start + 44
  const pointsStart = partsStart + numParts * 4
  // The declared parts + points must fit inside this record's own content region.
  if (pointsStart + numPoints * 16 > limit) throw new Error('SHP_RECORD_CONTENT_TRUNCATED')
  const parts = []
  for (let index = 0; index < numParts; index += 1) parts.push(shp.readInt32LE(partsStart + index * 4))
  const points = readPoints(shp, pointsStart, numPoints)

  const rings = []
  for (let index = 0; index < numParts; index += 1) {
    const ringStart = parts[index]
    const ringEnd = index + 1 < numParts ? parts[index + 1] : numPoints
    rings.push(points.slice(ringStart, ringEnd))
  }
  return rings
}

function readPoints(shp, start, numPoints) {
  const points = []
  for (let index = 0; index < numPoints; index += 1) {
    const offset = start + index * 16
    points.push([shp.readDoubleLE(offset), shp.readDoubleLE(offset + 8)])
  }
  return points
}

// ---------------------------------------------------------------------------
// .dbf (dBASE III attribute table): 32-byte header, field descriptors terminated by 0x0D,
// then fixed-width records each prefixed by a 1-byte deletion flag.
// ---------------------------------------------------------------------------

function readDbfRecords(dbf) {
  if (dbf.length < 32) throw new Error('DBF_HEADER_TRUNCATED')
  const recordCount = dbf.readUInt32LE(4)
  const headerSize = dbf.readUInt16LE(8)
  const recordSize = dbf.readUInt16LE(10)
  if (headerSize < 32 || headerSize > dbf.length) throw new Error('DBF_HEADER_SIZE_INVALID')

  const fields = []
  let offset = 32
  while (offset < headerSize - 1 && dbf[offset] !== dbfFieldTerminator) {
    const name = dbf.toString('latin1', offset, offset + 11).replace(/\0.*$/, '')
    const type = String.fromCharCode(dbf[offset + 11])
    // Field length is a single byte (dBASE III: 0-255); every ne_50m field observed stays
    // within that range (max 254), so the wider dBASE-IV-style two-byte C-field length
    // extension is intentionally out of scope here.
    const length = dbf[offset + 16]
    const decimalCount = dbf[offset + 17]
    fields.push({ name, type, length, decimalCount })
    offset += 32
  }

  const expectedRecordSize = 1 + fields.reduce((sum, field) => sum + field.length, 0)
  if (recordSize !== expectedRecordSize) {
    throw new Error(`DBF_RECORD_SIZE_MISMATCH: header declares ${recordSize} bytes but fields sum to ${expectedRecordSize} bytes`)
  }

  const records = []
  let recordOffset = headerSize
  for (let index = 0; index < recordCount; index += 1) {
    if (recordOffset + recordSize > dbf.length) throw new Error('DBF_RECORD_TRUNCATED')
    const deletionFlag = dbf[recordOffset]
    if (deletionFlag !== dbfRecordActive && deletionFlag !== dbfRecordDeleted) {
      throw new Error(`DBF_DELETION_FLAG_INVALID:${deletionFlag}`)
    }
    const deleted = deletionFlag === dbfRecordDeleted
    let fieldOffset = recordOffset + 1
    const values = {}
    for (const field of fields) {
      values[field.name] = parseDbfFieldValue(field, dbf.toString('utf8', fieldOffset, fieldOffset + field.length))
      fieldOffset += field.length
    }
    records.push({ deleted, values })
    recordOffset += recordSize
  }

  return { fields, records }
}

function parseDbfFieldValue(field, raw) {
  switch (field.type) {
    case 'C':
      return raw.replace(/ +$/, '')
    case 'N':
    case 'F': {
      const trimmed = raw.trim()
      if (trimmed === '') return null
      const value = Number(trimmed)
      return Number.isFinite(value) ? value : null
    }
    case 'L': {
      const flag = raw.trim()
      if (flag === '' || flag === '?') return null
      return /^[TtYy]$/.test(flag) ? 'true' : 'false'
    }
    case 'D': {
      const trimmed = raw.trim()
      if (trimmed.length !== 8) return trimmed === '' ? null : trimmed
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`
    }
    default:
      return raw.replace(/ +$/, '')
  }
}
