// Shared schema builders, pagination, error mapping, spelling suggestions, graph trimming,
// and pure-Node stored ZIP archive creation for Minnex Study surface capabilities.

import { crc32 } from 'node:zlib'
import { z } from 'zod'
import { SurfaceError, listInput } from '@tjalve/minnex-surfaces'

export function hasNoControlChars(value) {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f) return false
  }
  return true
}

export const text = (description) =>
  z.string().min(1).max(500).refine(hasNoControlChars, 'Control characters are not allowed.').describe(description)

export const id = text('An id that a Study capability returned. Do not invent an id.')

export const pageInput = (limit, max = 100) => listInput({ limit, max })

export const loose = (shape = {}) => z.looseObject(shape)

export const page = (item = loose()) =>
  loose({ items: z.array(item), next: z.string().nullable(), total: z.number().int().optional() })

const STATUS_CODES = {
  400: 'invalid_input',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'too_large',
  415: 'unsupported_media_type',
  422: 'rejected',
  503: 'unavailable',
}

// A Study problem answer as the one error body of the surfaces. The Study code stays in the message.
export function studyError(status, body) {
  const message = typeof body?.error?.message === 'string'
    ? body.error.message
    : `Study answered with HTTP ${status}.`
  return new SurfaceError(STATUS_CODES[status] ?? 'internal', message)
}

export function offsetOf(cursor) {
  if (cursor === undefined) return 0
  if (!/^\d{1,7}$/u.test(cursor)) {
    throw new SurfaceError('invalid_input', 'cursor: Use the next value of the previous page.', { field: 'cursor' })
  }
  return Number(cursor)
}

export const nextCursor = (offset, limit, total) => (offset + limit < total ? String(offset + limit) : null)

export function segment(value, field) {
  if (value === '.' || value === '..' || /[/\\]/u.test(value)) {
    throw new SurfaceError('invalid_input', `${field}: This is not a Study id.`, { field })
  }
  return encodeURIComponent(value)
}

export function paged(rows, input, extra = {}) {
  if (!Array.isArray(rows)) throw new SurfaceError('internal', 'Study did not return a list.')
  const offset = offsetOf(input.cursor)
  return {
    ...extra,
    items: rows.slice(offset, offset + input.limit),
    next: nextCursor(offset, input.limit, rows.length),
    total: rows.length,
  }
}

export function spellingSuggestions(entities, query) {
  const normalize = (value) => value.normalize('NFKC').toLowerCase()
  const wanted = normalize(query)
  if (wanted.length < 3 || wanted.length > 100) return []
  function distance(label) {
    const candidate = normalize(label)
    if (Math.abs(wanted.length - candidate.length) > 2) return 3
    let previous = Array.from({ length: candidate.length + 1 }, (_, index) => index)
    for (let i = 0; i < wanted.length; i += 1) {
      const next = [i + 1]
      for (let j = 0; j < candidate.length; j += 1) {
        next.push(Math.min(next[j] + 1, previous[j + 1] + 1, previous[j] + Number(wanted[i] !== candidate[j])))
      }
      previous = next
    }
    return previous.at(-1)
  }
  return entities
    .map((entity) => ({ ...entity, distance: distance(entity.label) }))
    .filter((entity) => entity.distance <= Math.min(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.distance - b.distance || a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    .slice(0, 8)
}

export function directConnections(graph, focusId, offset, limit) {
  const focus = graph.nodes?.find((node) => node.id === focusId)
  if (!focus) {
    throw new SurfaceError('not_found', 'The person or character is not in the installed connections.', {
      field: 'id',
      hint: 'Find the id with study.people.find.',
    })
  }
  const direct = graph.edges.filter((edge) => edge.from === focusId || edge.to === focusId)
  const scores = new Map()
  for (const edge of direct) {
    const other = edge.from === focusId ? edge.to : edge.from
    scores.set(other, (scores.get(other) ?? 0) + (edge.evidence?.length ?? 1))
  }
  const neighbors = graph.nodes
    .filter((node) => scores.has(node.id))
    .sort((a, b) => scores.get(b.id) - scores.get(a.id) || a.id.localeCompare(b.id))
  const selected = new Set([focusId, ...neighbors.slice(offset, offset + limit).map((node) => node.id)])
  const trim = (record) => ({
    ...record,
    evidence: record.evidence?.slice(0, 3),
    evidenceCount: record.evidence?.length ?? 0,
  })
  return {
    scope: 'Direct connections. Evidence examples are limited to three per record. Read study.mentions.list for more references.',
    focus: focusId,
    items: graph.nodes
      .filter((node) => selected.has(node.id))
      .map((node) => ({
        ...trim(node),
        corpusRefs: node.corpusRefs?.slice(0, 3),
        corpusRefCount: node.corpusRefs?.length ?? 0,
      })),
    edges: direct.filter((edge) => selected.has(edge.from) && selected.has(edge.to)).map(trim),
    next: nextCursor(offset, limit, neighbors.length),
    total: neighbors.length,
    totalIsLowerBound: graph.truncated === true,
    warnings: graph.warnings ?? [],
  }
}

/**
 * Creates a standards-compliant stored (method 0) ZIP archive buffer from `{ name, data }[]`
 * entries using Node's native `zlib.crc32`. Readable by `listZipEntries`/`readZipEntry`.
 */
export function buildZipArchive(entries) {
  const localParts = []
  const centralParts = []
  let localOffset = 0

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8')
    const dataBytes = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8')
    const checksum = crc32(dataBytes) >>> 0

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8) // compression method: store
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(dataBytes.length, 18)
    localHeader.writeUInt32LE(dataBytes.length, 22)
    localHeader.writeUInt16LE(nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBytes, dataBytes)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(dataBytes.length, 20)
    centralHeader.writeUInt32LE(dataBytes.length, 24)
    centralHeader.writeUInt16LE(nameBytes.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(localOffset, 42)

    centralParts.push(centralHeader, nameBytes)
    localOffset += localHeader.length + nameBytes.length + dataBytes.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const endRecord = Buffer.alloc(22)
  endRecord.writeUInt32LE(0x06054b50, 0)
  endRecord.writeUInt16LE(0, 4)
  endRecord.writeUInt16LE(0, 6)
  endRecord.writeUInt16LE(entries.length, 8)
  endRecord.writeUInt16LE(entries.length, 10)
  endRecord.writeUInt32LE(centralDirectory.length, 12)
  endRecord.writeUInt32LE(localOffset, 16)
  endRecord.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirectory, endRecord])
}
