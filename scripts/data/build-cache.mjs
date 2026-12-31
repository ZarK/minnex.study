// A cache a build script keeps between runs: one JSON line per answer, appended as soon as it is known, so a
// build stopped at any point resumes where it was and an answer is never asked for twice.

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

function parseCacheLine(line) {
  if (!line || !line.trim()) return null
  // A line cut short by a stop in the middle of a write or malformed JSON is not an answer.
  try {
    const parsed = JSON.parse(line)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.hasOwn(parsed, 'key')) return null
    return parsed
  } catch {
    return null
  }
}

export class LineCache {
  /**
   * @param {string} file the cache file; made with its folder on the first answer
   * @param {{ seedFiles?: string[] }} [options]
   */
  constructor(file, { seedFiles = [] } = {}) {
    this.file = file
    this.seedFiles = Array.isArray(seedFiles) ? seedFiles.filter(Boolean) : []
    this.values = new Map()
    this._offset = 0

    const primaryResolved = resolve(file)
    for (const seedFile of this.seedFiles) {
      if (resolve(seedFile) === primaryResolved || !existsSync(seedFile)) continue
      this._loadBuffer(readFileSync(seedFile))
    }
    if (!existsSync(file)) return
    const buf = readFileSync(file)
    this._loadBuffer(buf)
    const lastNewline = buf.lastIndexOf(0x0a)
    this._offset = lastNewline >= 0 ? lastNewline + 1 : 0
  }

  _loadBuffer(buf) {
    let loaded = 0
    for (const line of buf.toString('utf8').split('\n')) {
      const entry = parseCacheLine(line)
      if (!entry) continue
      this.values.set(entry.key, entry.value)
      loaded += 1
    }
    return loaded
  }

  /**
   * Incrementally loads any new complete JSONL lines appended to `this.file` by other processes
   * since the last read. Safely ignores corrupt lines and incomplete trailing writes.
   * @returns {number} count of valid entries loaded from newly read bytes
   */
  reloadNewLines() {
    if (!existsSync(this.file)) return 0
    let size
    try {
      size = statSync(this.file).size
    } catch {
      return 0
    }
    if (size < this._offset) this._offset = 0
    if (size === this._offset) return 0
    const length = size - this._offset
    const buf = Buffer.allocUnsafe(length)
    const fd = openSync(this.file, 'r')
    let bytesRead = 0
    try {
      while (bytesRead < length) {
        const read = readSync(fd, buf, bytesRead, length - bytesRead, this._offset + bytesRead)
        if (read <= 0) break
        bytesRead += read
      }
    } finally {
      closeSync(fd)
    }
    if (bytesRead <= 0) return 0
    const slice = bytesRead === length ? buf : buf.subarray(0, bytesRead)
    const lastNewline = slice.lastIndexOf(0x0a)
    if (lastNewline < 0) {
      const entry = parseCacheLine(slice.toString('utf8'))
      if (entry) {
        this.values.set(entry.key, entry.value)
        return 1
      }
      return 0
    }
    const complete = slice.subarray(0, lastNewline + 1)
    this._offset += lastNewline + 1
    return this._loadBuffer(complete)
  }

  has(key) { return this.values.has(key) }

  get(key) { return this.values.get(key) }

  set(key, value) {
    this.values.set(key, value)
    mkdirSync(dirname(this.file), { recursive: true })
    // Single Buffer O_APPEND write with trailing newline for multi-shard JSONL safety.
    appendFileSync(this.file, Buffer.from(`${JSON.stringify({ key, value })}\n`, 'utf8'))
    return value
  }

  /** The kept answer, or the one `make` gives, kept before it is returned. */
  async through(key, make) {
    if (this.values.has(key)) return this.values.get(key)
    return this.set(key, await make())
  }
}

// The room a question is asked again with when its reply is empty or cannot be read: a model at temperature 0 that
// ran out of room (thinking, or a long answer) answers the same question the same way, so each try has more room.
export const RETRY_ROOMS = [5000, 10000]

/**
 * The kept reply to a question that wants a reply `readable` accepts. A reply that is empty or cannot be read is
 * no answer: the question is asked again with more room, each try kept under a key of its own (the question's key
 * and the room), so the empty reply a cache already holds never answers the try, and a rebuild reads every try
 * from the cache. `ask(room)` asks the question; `room` is null on the first try. `counts.retried` counts the
 * questions that needed a try more, `counts.unreadable` those no try answered.
 * @param {LineCache} cache
 * @param {string} key
 * @param {(room: number | null) => Promise<string>} ask
 * @param {(reply: string) => unknown} readable
 * @param {{ rooms?: number[], counts?: { retried: number, unreadable: number } }} [options]
 */
export async function readableThrough(cache, key, ask, readable, { rooms = RETRY_ROOMS, counts } = {}) {
  let reply = await cache.through(key, () => ask(null))
  if (readable(reply)) return reply
  if (counts) counts.retried += 1
  for (const room of rooms) {
    reply = await cache.through(`${key}\nmore room: ${room}`, () => ask(room))
    if (readable(reply)) return reply
  }
  if (counts) counts.unreadable += 1
  return reply
}
