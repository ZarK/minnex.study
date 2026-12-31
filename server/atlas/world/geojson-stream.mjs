import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { createInflateRaw } from 'node:zlib'

import { listZipEntries } from '../../archive.mjs'

const HEADER_MAX_CHARACTERS = 1_000_000
const FEATURE_MAX_CHARACTERS = 80_000_000
const ZIP_LOCAL_SIGNATURE = 0x04034b50
const INFLATE_FEED_BYTES = 1_048_576

// Streams the features of one GeoJSON member out of a ZIP archive using only
// the standard library (the repository ZIP reader plus a streaming inflate),
// so ingestion stays portable across macOS and Windows. The compressed archive
// is held in memory; the inflated member is never fully materialized.
export async function* streamZipGeoJsonFeatures(archivePath, memberName) {
  const archiveBytes = await readFile(archivePath)
  const entries = listZipEntries(archiveBytes)
  const entry = entries.find((candidate) => candidate.name === memberName || candidate.name.endsWith(`/${memberName}`))
  if (!entry) throw new Error(`GEOJSON_ARCHIVE_MEMBER_MISSING:${memberName}`)
  if (archiveBytes.readUInt32LE(entry.localOffset) !== ZIP_LOCAL_SIGNATURE) throw new Error('ZIP_LOCAL_RECORD_INVALID')
  const nameLength = archiveBytes.readUInt16LE(entry.localOffset + 26)
  const extraLength = archiveBytes.readUInt16LE(entry.localOffset + 28)
  const start = entry.localOffset + 30 + nameLength + extraLength
  const compressed = archiveBytes.subarray(start, start + entry.compressedBytes)

  if (entry.compressionMethod === 0) {
    yield* streamGeoJsonFeatures(Readable.from([Buffer.from(compressed)]))
    return
  }
  if (entry.compressionMethod !== 8) throw new Error(`ZIP_COMPRESSION_UNSUPPORTED:${entry.compressionMethod}`)

  const compressedChunks = function* () {
    for (let offset = 0; offset < compressed.length; offset += INFLATE_FEED_BYTES) {
      yield compressed.subarray(offset, offset + INFLATE_FEED_BYTES)
    }
  }
  const inflate = createInflateRaw({ maxOutputLength: entry.uncompressedBytes })
  yield* streamGeoJsonFeatures(Readable.from(compressedChunks()).pipe(inflate))
}

export async function* streamGeoJsonFeatures(readable) {
  const decoder = new StringDecoder('utf8')
  let header = ''
  let started = false
  let ended = false
  let featureText = ''
  let depth = 0
  let inString = false
  let escaping = false

  const consume = function* (text) {
    let offset = 0
    if (!started) {
      header += text
      if (header.length > HEADER_MAX_CHARACTERS) throw new Error('GEOJSON_FEATURE_ARRAY_NOT_FOUND')
      const match = /"features"\s*:\s*\[/.exec(header)
      if (!match) return
      started = true
      offset = match.index + match[0].length
      text = header
      header = ''
    }

    for (let index = offset; index < text.length; index += 1) {
      const character = text[index]
      if (ended) {
        if (!/\s|\}/.test(character)) throw new Error('GEOJSON_TRAILING_CONTENT_INVALID')
        continue
      }

      if (depth === 0) {
        if (/\s|,/.test(character)) continue
        if (character === ']') {
          ended = true
          continue
        }
        if (character !== '{') throw new Error(`GEOJSON_FEATURE_START_INVALID:${character}`)
        featureText = '{'
        depth = 1
        inString = false
        escaping = false
        continue
      }

      featureText += character
      if (featureText.length > FEATURE_MAX_CHARACTERS) throw new Error('GEOJSON_FEATURE_TOO_LARGE')
      if (inString) {
        if (escaping) escaping = false
        else if (character === '\\') escaping = true
        else if (character === '"') inString = false
        continue
      }
      if (character === '"') {
        inString = true
      } else if (character === '{') {
        depth += 1
      } else if (character === '}') {
        depth -= 1
        if (depth === 0) {
          const feature = JSON.parse(featureText)
          if (feature?.type !== 'Feature' || !feature.properties || !feature.geometry) throw new Error('GEOJSON_FEATURE_INVALID')
          featureText = ''
          yield feature
        }
      }
    }
  }

  for await (const chunk of readable) {
    yield* consume(decoder.write(chunk))
  }
  const tail = decoder.end()
  if (tail) yield* consume(tail)
  if (!started) throw new Error('GEOJSON_FEATURE_ARRAY_NOT_FOUND')
  if (!ended || depth !== 0 || inString || featureText !== '') throw new Error('GEOJSON_STREAM_INCOMPLETE')
}
