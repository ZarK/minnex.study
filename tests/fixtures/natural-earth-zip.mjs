// Hand-built .shp/.dbf/.zip fixture builders (ESRI Shapefile Technical Description +
// dBASE III), shared by the Natural Earth parser tests and the world physical-layer
// service tests. Synthetic bytes, never a stand-in for the authentic-gated assertions
// that run against the real installed archives.

// Builds one record's little-endian PolyLine/Polygon content: shapeType, bbox, numParts,
// numPoints, parts (point offsets), and the flattened points.
export function polyContent(shapeType, rings) {
  const allPoints = rings.flat()
  const numParts = rings.length
  const numPoints = allPoints.length
  const xs = allPoints.map(([x]) => x)
  const ys = allPoints.map(([, y]) => y)
  const bbox = allPoints.length > 0
    ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    : [0, 0, 0, 0]

  const buf = Buffer.alloc(4 + 32 + 4 + 4 + numParts * 4 + numPoints * 16)
  let offset = 0
  buf.writeInt32LE(shapeType, offset); offset += 4
  for (const value of bbox) { buf.writeDoubleLE(value, offset); offset += 8 }
  buf.writeInt32LE(numParts, offset); offset += 4
  buf.writeInt32LE(numPoints, offset); offset += 4
  let partOffset = 0
  for (const ring of rings) {
    buf.writeInt32LE(partOffset, offset); offset += 4
    partOffset += ring.length
  }
  for (const [x, y] of allPoints) {
    buf.writeDoubleLE(x, offset); offset += 8
    buf.writeDoubleLE(y, offset); offset += 8
  }
  return buf
}

export function pointContent(shapeType, x, y) {
  const buf = Buffer.alloc(20)
  buf.writeInt32LE(shapeType, 0)
  buf.writeDoubleLE(x, 4)
  buf.writeDoubleLE(y, 12)
  return buf
}

export function multiPointContent(shapeType, points) {
  const buf = Buffer.alloc(4 + 32 + 4 + points.length * 16)
  let offset = 0
  buf.writeInt32LE(shapeType, offset); offset += 4
  offset += 32 // bbox left zeroed; the parser skips it positionally, not by value
  buf.writeInt32LE(points.length, offset); offset += 4
  for (const [x, y] of points) {
    buf.writeDoubleLE(x, offset); offset += 8
    buf.writeDoubleLE(y, offset); offset += 8
  }
  return buf
}

export function nullContent() {
  const buf = Buffer.alloc(4)
  buf.writeInt32LE(0, 0)
  return buf
}

function shpRecordHeader(recordNumber, contentLengthBytes) {
  const header = Buffer.alloc(8)
  header.writeInt32BE(recordNumber, 0)
  header.writeInt32BE(contentLengthBytes / 2, 4)
  return header
}

// Assembles a full .shp file: the 100-byte header (file code, file length in 16-bit words,
// version, shape type) followed by each record's 8-byte big-endian header + little-endian
// content.
export function buildShpFile(fileShapeType, contents) {
  const records = contents.map((content, index) => Buffer.concat([shpRecordHeader(index + 1, content.length), content]))
  const totalRecordBytes = records.reduce((sum, buf) => sum + buf.length, 0)
  const header = Buffer.alloc(100)
  header.writeInt32BE(9994, 0)
  header.writeInt32BE((100 + totalRecordBytes) / 2, 24)
  header.writeInt32LE(1000, 28)
  header.writeInt32LE(fileShapeType, 32)
  return Buffer.concat([header, ...records])
}

function dbfFieldDescriptor(field) {
  const buf = Buffer.alloc(32)
  buf.write(field.name, 0, 'latin1')
  buf[11] = field.type.charCodeAt(0)
  buf[16] = field.length
  buf[17] = field.decimal ?? 0
  return buf
}

function encodeDbfValue(field, value) {
  if (field.type === 'C') return Buffer.from(String(value ?? '').padEnd(field.length, ' '), 'latin1')
  if (field.type === 'N' || field.type === 'F') return Buffer.from(String(value ?? '').padStart(field.length, ' '), 'latin1')
  throw new Error(`Unsupported synthetic field type ${field.type}`)
}

// Assembles a full .dbf file: the 32-byte header (record count, header size, record size),
// field descriptors terminated by 0x0D, then one fixed-width record per row (each prefixed
// by a deletion flag byte: 0x20 active, 0x2A deleted).
export function buildDbfFile(fields, rows) {
  const headerSize = 32 + fields.length * 32 + 1
  const recordSize = 1 + fields.reduce((sum, field) => sum + field.length, 0)
  const header = Buffer.alloc(32)
  header[0] = 0x03
  header.writeUInt32LE(rows.length, 4)
  header.writeUInt16LE(headerSize, 8)
  header.writeUInt16LE(recordSize, 10)
  const descriptors = Buffer.concat(fields.map(dbfFieldDescriptor))
  const records = rows.map((row) => Buffer.concat([
    Buffer.from([row.deleted ? 0x2a : 0x20]),
    ...fields.map((field) => encodeDbfValue(field, row.values[field.name])),
  ]))
  return Buffer.concat([header, descriptors, Buffer.from([0x0d]), ...records])
}

// Minimal stored (uncompressed) .zip writer, mirroring tests/corpus-parsers.test.mjs's
// storedZip helper.
export function storedZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0

  for (const [name, value] of files) {
    const nameBytes = Buffer.from(name)
    const content = Buffer.isBuffer(value) ? value : Buffer.from(value)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(content.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    localRecords.push(local, nameBytes, content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(content.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    centralRecords.push(central, nameBytes)
    localOffset += local.length + nameBytes.length + content.length
  }

  const centralBytes = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, centralBytes, end])
}
