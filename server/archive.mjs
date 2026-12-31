import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import { createGunzip } from 'node:zlib'

const zipCentralSignature = 0x02014b50
const zipEndSignature = 0x06054b50
const zipLocalSignature = 0x04034b50
const defaultLimits = Object.freeze({
  archiveBytes: 256_000_000,
  entryBytes: 512_000_000,
  entries: 100_000,
  expandedBytes: 3_000_000_000,
})

export function listZipEntries(archiveBytes, limits = defaultLimits) {
  const searchStart = Math.max(0, archiveBytes.length - 65_557)
  let endOffset = -1

  for (let offset = archiveBytes.length - 22; offset >= searchStart; offset -= 1) {
    if (archiveBytes.readUInt32LE(offset) === zipEndSignature) {
      endOffset = offset
      break
    }
  }

  if (endOffset < 0) throw new Error('ZIP_END_RECORD_MISSING')

  const entryCount = archiveBytes.readUInt16LE(endOffset + 10)
  if (entryCount > limits.entries) throw new Error('ARCHIVE_ENTRY_LIMIT_EXCEEDED')
  let offset = archiveBytes.readUInt32LE(endOffset + 16)
  const entries = []
  let expandedBytes = 0

  for (let index = 0; index < entryCount; index += 1) {
    if (offset < 0 || offset + 46 > archiveBytes.length) throw new Error('ZIP_CENTRAL_DIRECTORY_INVALID')
    if (archiveBytes.readUInt32LE(offset) !== zipCentralSignature) {
      throw new Error('ZIP_CENTRAL_DIRECTORY_INVALID')
    }

    const nameLength = archiveBytes.readUInt16LE(offset + 28)
    const extraLength = archiveBytes.readUInt16LE(offset + 30)
    const commentLength = archiveBytes.readUInt16LE(offset + 32)
    const name = archiveBytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')

    const compressedBytes = archiveBytes.readUInt32LE(offset + 20)
    const uncompressedBytes = archiveBytes.readUInt32LE(offset + 24)
    if (uncompressedBytes > limits.entryBytes) throw new Error('ARCHIVE_ENTRY_SIZE_LIMIT_EXCEEDED')
    expandedBytes += uncompressedBytes
    if (expandedBytes > limits.expandedBytes) throw new Error('ARCHIVE_EXPANDED_SIZE_LIMIT_EXCEEDED')

    entries.push({
      name,
      compressionMethod: archiveBytes.readUInt16LE(offset + 10),
      compressedBytes,
      uncompressedBytes,
      localOffset: archiveBytes.readUInt32LE(offset + 42),
    })

    offset += 46 + nameLength + extraLength + commentLength
  }

  return entries
}

export function readZipEntry(archiveBytes, entry) {
  if (archiveBytes.readUInt32LE(entry.localOffset) !== zipLocalSignature) {
    throw new Error('ZIP_LOCAL_RECORD_INVALID')
  }

  const nameLength = archiveBytes.readUInt16LE(entry.localOffset + 26)
  const extraLength = archiveBytes.readUInt16LE(entry.localOffset + 28)
  const start = entry.localOffset + 30 + nameLength + extraLength
  const compressed = archiveBytes.subarray(start, start + entry.compressedBytes)

  let value
  if (entry.compressionMethod === 0) value = Buffer.from(compressed)
  else if (entry.compressionMethod === 8) value = inflateRawSync(compressed, { maxOutputLength: entry.uncompressedBytes })
  else throw new Error(`ZIP_COMPRESSION_UNSUPPORTED:${entry.compressionMethod}`)
  if (value.length !== entry.uncompressedBytes) throw new Error('ZIP_ENTRY_SIZE_MISMATCH')
  return value
}

export async function readZipArchive(archivePath, limits = defaultLimits) {
  const archive = await stat(archivePath)
  if (archive.size > limits.archiveBytes) throw new Error('ARCHIVE_TRANSFER_SIZE_LIMIT_EXCEEDED')
  const archiveBytes = await readFile(archivePath)
  return {
    archiveBytes,
    entries: listZipEntries(archiveBytes, limits),
  }
}

export async function listTarGzipEntries(archivePath, limits = defaultLimits) {
  const archive = await stat(archivePath)
  if (archive.size > limits.archiveBytes) throw new Error('ARCHIVE_TRANSFER_SIZE_LIMIT_EXCEEDED')
  const entries = []
  let pending = Buffer.alloc(0)
  let bytesToSkip = 0
  let extendedRecord = null
  let extendedPath = null
  let ended = false
  let expandedBytes = 0
  const stream = createReadStream(archivePath).pipe(createGunzip())

  for await (const chunk of stream) {
    expandedBytes += chunk.length
    if (expandedBytes > limits.expandedBytes) {
      stream.destroy(new Error('ARCHIVE_EXPANDED_SIZE_LIMIT_EXCEEDED'))
      throw new Error('ARCHIVE_EXPANDED_SIZE_LIMIT_EXCEEDED')
    }
    pending = Buffer.concat([pending, chunk])

    while (!ended) {
      if (extendedRecord) {
        if (extendedRecord.remaining > 0) {
          if (pending.length === 0) break
          const consumed = Math.min(extendedRecord.remaining, pending.length)
          extendedRecord.chunks.push(pending.subarray(0, consumed))
          pending = pending.subarray(consumed)
          extendedRecord.remaining -= consumed
          if (extendedRecord.remaining > 0) break
        }

        const payload = Buffer.concat(extendedRecord.chunks)
        if (extendedRecord.type === 'x') extendedPath = parsePaxRecords(payload).path ?? null
        if (extendedRecord.type === 'L') extendedPath = payload.toString('utf8').replace(/\0.*$/s, '').trim()
        bytesToSkip = extendedRecord.padding
        extendedRecord = null
        continue
      }

      if (bytesToSkip > 0) {
        const consumed = Math.min(bytesToSkip, pending.length)
        pending = pending.subarray(consumed)
        bytesToSkip -= consumed
        if (bytesToSkip > 0) break
      }

      if (pending.length < 512) break
      const header = pending.subarray(0, 512)
      pending = pending.subarray(512)

      if (header.every((byte) => byte === 0)) {
        ended = true
        break
      }

      const name = readTarText(header, 0, 100)
      const prefix = readTarText(header, 345, 155)
      const type = String.fromCharCode(header[156] || 48)
      const sizeText = readTarText(header, 124, 12).trim()
      const size = Number.parseInt(sizeText || '0', 8)
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('TAR_ENTRY_SIZE_INVALID')
      if (size > limits.entryBytes) throw new Error('ARCHIVE_ENTRY_SIZE_LIMIT_EXCEEDED')
      const fullName = prefix ? `${prefix}/${name}` : name
      const entryName = extendedPath ?? fullName
      entries.push({ name: entryName, size, type })
      if (entries.length > limits.entries) throw new Error('ARCHIVE_ENTRY_LIMIT_EXCEEDED')
      if (!['g', 'L', 'x'].includes(type)) extendedPath = null

      const paddedSize = Math.ceil(size / 512) * 512
      if (type === 'x' || type === 'L') {
        extendedRecord = { type, remaining: size, chunks: [], padding: paddedSize - size }
      } else {
        bytesToSkip = paddedSize
      }
    }

    if (ended) break
  }

  if (!ended && (extendedRecord || bytesToSkip !== 0 || pending.length >= 512)) {
    throw new Error('TAR_ARCHIVE_INCOMPLETE')
  }

  return entries
}

// Streams a .tar.gz once and returns a Map of the requested member names -> their raw bytes,
// buffering payload only for entries whose name is in `names` and skipping everything else. This
// is how the atlas reads a handful of CSVs out of the 200MB Pleiades tarball (and specific files
// out of the STEPBible/OpenBible tarballs) without decompressing gigabytes into the heap. It
// mirrors listTarGzipEntries' PAX/GNU-longname and bounded-size handling; the only difference is
// that a wanted entry's bytes are captured rather than discarded, and the walk short-circuits
// once every requested name has been collected.
export async function readTarGzipEntries(source, names, limits = defaultLimits) {
  // `names` is either a Set/array of exact member names (fast: the walk short-circuits once all
  // are found) or a predicate (name) => boolean for suffix/prefix-agnostic matching (streams the
  // whole archive, since the total match count is unknown). The Map is keyed by full member name.
  const predicate = typeof names === 'function' ? names : null
  const wanted = predicate ? null : (names instanceof Set ? names : new Set(names))
  const collected = new Map()
  // `source` is either a path string or an already-verified FileHandle (resource-store's
  // openVerifiedInstalledAsset) so the installed-asset containment/identity guarantee is not lost
  // to a fresh path re-open. A path is size-checked here; a handle was already size-checked.
  const rawStream = typeof source === 'string'
    ? (await (async () => { const s = await stat(source); if (s.size > limits.archiveBytes) throw new Error('ARCHIVE_TRANSFER_SIZE_LIMIT_EXCEEDED'); return createReadStream(source) })())
    : source.createReadStream()

  let pending = Buffer.alloc(0)
  let bytesToSkip = 0
  let extendedRecord = null
  let extendedPath = null
  let ended = false
  let expandedBytes = 0
  // When capturing a wanted entry, `capture` holds its name + remaining byte count + chunks.
  let capture = null
  const stream = rawStream.pipe(createGunzip())

  for await (const chunk of stream) {
    expandedBytes += chunk.length
    if (expandedBytes > limits.expandedBytes) {
      stream.destroy(new Error('ARCHIVE_EXPANDED_SIZE_LIMIT_EXCEEDED'))
      throw new Error('ARCHIVE_EXPANDED_SIZE_LIMIT_EXCEEDED')
    }
    pending = Buffer.concat([pending, chunk])

    while (!ended) {
      if (capture) {
        if (capture.remaining > 0) {
          if (pending.length === 0) break
          const consumed = Math.min(capture.remaining, pending.length)
          capture.chunks.push(pending.subarray(0, consumed))
          pending = pending.subarray(consumed)
          capture.remaining -= consumed
          if (capture.remaining > 0) break
        }
        collected.set(capture.name, Buffer.concat(capture.chunks))
        bytesToSkip = capture.padding
        capture = null
        if (wanted && collected.size === wanted.size) { ended = true; break }
        continue
      }

      if (extendedRecord) {
        if (extendedRecord.remaining > 0) {
          if (pending.length === 0) break
          const consumed = Math.min(extendedRecord.remaining, pending.length)
          extendedRecord.chunks.push(pending.subarray(0, consumed))
          pending = pending.subarray(consumed)
          extendedRecord.remaining -= consumed
          if (extendedRecord.remaining > 0) break
        }
        const payload = Buffer.concat(extendedRecord.chunks)
        if (extendedRecord.type === 'x') extendedPath = parsePaxRecords(payload).path ?? null
        if (extendedRecord.type === 'L') extendedPath = payload.toString('utf8').replace(/\0.*$/s, '').trim()
        bytesToSkip = extendedRecord.padding
        extendedRecord = null
        continue
      }

      if (bytesToSkip > 0) {
        const consumed = Math.min(bytesToSkip, pending.length)
        pending = pending.subarray(consumed)
        bytesToSkip -= consumed
        if (bytesToSkip > 0) break
      }

      if (pending.length < 512) break
      const header = pending.subarray(0, 512)
      pending = pending.subarray(512)
      if (header.every((byte) => byte === 0)) { ended = true; break }

      const name = readTarText(header, 0, 100)
      const prefix = readTarText(header, 345, 155)
      const type = String.fromCharCode(header[156] || 48)
      const sizeText = readTarText(header, 124, 12).trim()
      const size = Number.parseInt(sizeText || '0', 8)
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('TAR_ENTRY_SIZE_INVALID')
      if (size > limits.entryBytes) throw new Error('ARCHIVE_ENTRY_SIZE_LIMIT_EXCEEDED')
      const fullName = prefix ? `${prefix}/${name}` : name
      const entryName = extendedPath ?? fullName
      if (!['g', 'L', 'x'].includes(type)) extendedPath = null

      const paddedSize = Math.ceil(size / 512) * 512
      const isWanted = ['x', 'L', 'g'].includes(type) ? false : (predicate ? predicate(entryName) : wanted.has(entryName))
      if (type === 'x' || type === 'L') {
        extendedRecord = { type, remaining: size, chunks: [], padding: paddedSize - size }
      } else if (isWanted && !collected.has(entryName)) {
        capture = { name: entryName, remaining: size, chunks: [], padding: paddedSize - size }
      } else {
        bytesToSkip = paddedSize
      }
    }

    if (ended) break
  }

  return collected
}

function parsePaxRecords(payload) {
  const records = {}
  let offset = 0

  while (offset < payload.length) {
    const separator = payload.indexOf(0x20, offset)
    if (separator < 0) break
    const length = Number(payload.subarray(offset, separator).toString('ascii'))
    if (!Number.isInteger(length) || length <= 0 || offset + length > payload.length) break
    const record = payload.subarray(separator + 1, offset + length - 1).toString('utf8')
    const equals = record.indexOf('=')
    if (equals > 0) records[record.slice(0, equals)] = record.slice(equals + 1)
    offset += length
  }

  return records
}

export function stripArchiveRoot(entryName) {
  const separator = entryName.indexOf('/')
  return separator < 0 ? entryName : entryName.slice(separator + 1)
}

function readTarText(header, offset, length) {
  return header.subarray(offset, offset + length).toString('utf8').replaceAll('\0', '')
}
