import { lstat, readdir, rm, utimes } from 'node:fs/promises'
import { join } from 'node:path'

// The map tiles that Study keeps in the OS cache folder: at most limitBytes (2 GB), least recently used first.
// A tile that an offline map area holds is never removed by the budget; the area's own Remove frees it.
export const TILE_CACHE_LIMIT_BYTES = 2_000_000_000
// Removing stops below this share of the limit, so that one new tile does not start a removal again.
const LOW_WATER = 0.9
// A tile that was used less than this long ago is not marked again: a read of the map does not write the disk.
const TOUCH_INTERVAL_MS = 60_000

export class TileCacheBudget {
  constructor(root, { limitBytes = TILE_CACHE_LIMIT_BYTES, retainedPaths = async () => new Set(), now = Date.now } = {}) {
    this.root = root
    this.limitBytes = limitBytes
    this.retainedPaths = retainedPaths
    this.now = now
    this.entries = new Map()
    this.totalBytes = 0
    this.scanned = null
    this.evicting = null
  }

  // Reads the size and last use of every tile once. Later changes are counted as they happen.
  scan() {
    this.scanned ??= (async () => {
      const found = new Map()
      const stack = [this.root]
      while (stack.length > 0) {
        const directory = stack.pop()
        let entries
        try { entries = await readdir(directory, { withFileTypes: true }) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
        for (const entry of entries) {
          const path = join(directory, entry.name)
          if (entry.isDirectory()) stack.push(path)
          else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
            try {
              const file = await lstat(path)
              found.set(path, { size: file.size, usedAt: file.mtimeMs })
            } catch { /* removed meanwhile */ }
          }
        }
      }
      // Tiles added or used while the scan ran are newer than what it read.
      for (const [path, entry] of this.entries) found.set(path, entry)
      this.entries = found
      this.totalBytes = [...found.values()].reduce((sum, entry) => sum + entry.size, 0)
      await this.evictIfNeeded()
    })()
    return this.scanned
  }

  added(path, size) {
    const before = this.entries.get(path)
    this.totalBytes += size - (before?.size ?? 0)
    this.entries.set(path, { size, usedAt: this.now() })
    void this.evictIfNeeded().catch(() => undefined)
  }

  used(path, size) {
    const entry = this.entries.get(path)
    const at = this.now()
    if (!entry) {
      this.totalBytes += size
      this.entries.set(path, { size, usedAt: at })
      return
    }
    if (at - entry.usedAt < TOUCH_INTERVAL_MS) return
    entry.usedAt = at
    // The modification time carries the last use across restarts.
    void utimes(path, new Date(at), new Date(at)).catch(() => undefined)
  }

  removed(path) {
    const entry = this.entries.get(path)
    if (!entry) return
    this.totalBytes -= entry.size
    this.entries.delete(path)
  }

  async evictIfNeeded() {
    if (this.totalBytes <= this.limitBytes) return { removed: 0 }
    this.evicting ??= this.evict().finally(() => { this.evicting = null })
    return this.evicting
  }

  async evict() {
    const retained = await this.retainedPaths()
    const target = this.limitBytes * LOW_WATER
    const oldestFirst = [...this.entries].sort((a, b) => a[1].usedAt - b[1].usedAt)
    let removed = 0
    for (const [path] of oldestFirst) {
      if (this.totalBytes <= target) break
      if (retained.has(path)) continue
      await rm(path, { force: true })
      this.removed(path)
      removed += 1
    }
    return { removed }
  }
}
