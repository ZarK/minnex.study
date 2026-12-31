import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Worker } from 'node:worker_threads'
import { createGunzip } from 'node:zlib'

import { prebuiltCompatibilityKeyForAssets, WORLD_ATLAS_BUILD_VERSIONS } from './world-atlas-builder.mjs'

export const WORLD_ATLAS_INDEX_RESOURCE_ID = 'world-atlas-index'
export const WORLD_ATLAS_INDEX_ASSET_ID = 'world-atlas-index'

const INDEX_STATES = new Set(['missing', 'building', 'ready', 'stale', 'failed'])
const INDEX_FILE_NAME = 'atlas.sqlite'
const PREBUILT_INDEX_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'utf8')
const buildWorkerUrl = new URL('./world-atlas-build-worker.mjs', import.meta.url)

// Owns the rebuildable derived world atlas index:
//   <root>/indexes/world-history-atlas/state.json
//   <root>/indexes/world-history-atlas/<fingerprint>/atlas.sqlite
//
// The fingerprint covers every input SHA-256 plus the schema, calendar,
// calibration, geometry, and adapter versions. Builds land in a temporary
// file, are validated by the builder, then atomically renamed; the previous
// working index is only removed after its replacement is active.
export class WorldAtlasIndexStore {
  // indexRoot is Study's index folder in the OS cache: the index is made again from the installed resource.
  constructor(indexRoot) {
    this.rootDirectory = join(indexRoot, 'world-history-atlas')
    this.statePath = join(this.rootDirectory, 'state.json')
    this.buildJob = null
    this.buildGeneration = 0
    this.progressListeners = new Set()
  }

  fingerprintForAssets(assetHashes) {
    const canonical = JSON.stringify({
      versions: WORLD_ATLAS_BUILD_VERSIONS,
      assets: Object.entries(assetHashes)
        .map(([id, sha256]) => ({ id, sha256 }))
        .sort((first, second) => first.id.localeCompare(second.id)),
    })
    return createHash('sha256').update(canonical).digest('hex')
  }

  indexDirectory(fingerprint) {
    return join(this.rootDirectory, fingerprint.slice(0, 16))
  }

  indexPath(fingerprint) {
    return join(this.indexDirectory(fingerprint), INDEX_FILE_NAME)
  }

  onProgress(listener) {
    this.progressListeners.add(listener)
    return () => this.progressListeners.delete(listener)
  }

  emitProgress(progress) {
    for (const listener of this.progressListeners) {
      try { listener(progress) } catch { /* a listener failure never breaks the build */ }
    }
  }

  async readState() {
    try {
      const state = JSON.parse(await readFile(this.statePath, 'utf8'))
      if (!state || typeof state !== 'object' || !INDEX_STATES.has(state.status)) return missingState()
      return state
    } catch (error) {
      if (error.code === 'ENOENT') return missingState()
      return missingState()
    }
  }

  async writeState(state) {
    await mkdir(this.rootDirectory, { recursive: true })
    const temporaryPath = `${this.statePath}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, this.statePath)
    return state
  }

  // Returns the path of a ready index for this fingerprint, or null. Marks the
  // persisted state stale when it references a different fingerprint.
  async readyIndexPath(fingerprint) {
    const state = await this.readState()
    if (state.status !== 'ready' || state.sourceFingerprint !== fingerprint) {
      if (state.status === 'ready') {
        await this.writeState({ ...state, status: 'stale', updatedAt: new Date().toISOString() })
      }
      return null
    }
    const path = this.indexPath(fingerprint)
    try {
      const status = await stat(path)
      if (!status.isFile()) return null
      return path
    } catch {
      await this.writeState({ ...missingState(), updatedAt: new Date().toISOString() })
      return null
    }
  }

  // Ensures a ready index exists for the given verified assets, adopting a matching
  // pre-compiled index archive in ~1s when available and falling back to building
  // in a worker thread when inputs or build versions differ. Concurrent callers
  // share one build. buildJob is assigned before any await so overlapping status
  // polls cannot start a second worker that deletes the first worker's temporary database.
  ensureIndex({ assetPaths, assetHashes, prebuiltArchivePath = null }) {
    const fingerprint = this.fingerprintForAssets(assetHashes)
    if (this.buildJob) {
      return this.buildJob.then((shared) => {
        if (shared?.fingerprint === fingerprint) return shared
        return this.ensureIndex({ assetPaths, assetHashes, prebuiltArchivePath })
      })
    }
    this.buildJob = this.runBuild({ assetPaths, assetHashes, fingerprint, prebuiltArchivePath }).finally(() => {
      this.buildJob = null
    })
    return this.buildJob
  }

  async runBuild({ assetPaths, assetHashes, fingerprint, prebuiltArchivePath = null }) {
    const existing = await this.readyIndexPath(fingerprint)
    if (existing) return { path: existing, fingerprint, rebuilt: false }
    const generation = ++this.buildGeneration
    const previous = await this.readState()
    const directory = this.indexDirectory(fingerprint)
    await mkdir(directory, { recursive: true })
    // An interrupted earlier build may have left stale temporary databases in
    // this fingerprint directory; they are safe to reclaim before starting.
    for (const entry of await readdir(directory).catch(() => [])) {
      if (entry.startsWith(`${INDEX_FILE_NAME}.build-`)) {
        await rm(join(directory, entry), { force: true }).catch(() => undefined)
      }
    }
    const temporaryDatabasePath = join(directory, `${INDEX_FILE_NAME}.build-${process.pid}-${randomUUID()}`)
    const startedAt = new Date().toISOString()
    await this.writeState({
      schemaVersion: WORLD_ATLAS_BUILD_VERSIONS.schemaVersion,
      sourceFingerprint: fingerprint,
      status: 'building',
      activeIndex: previous.status === 'ready' ? previous.activeIndex : null,
      previousIndex: previous.status === 'ready' ? previous.activeIndex : previous.previousIndex ?? null,
      builtAt: previous.builtAt ?? null,
      counts: previous.counts ?? {},
      progress: {
        stage: 'prepare',
        message: prebuiltArchivePath ? 'Unpacking pre-built world map index.' : 'Preparing world history map.',
      },
      failure: null,
      startedAt,
      updatedAt: startedAt,
    })

    try {
      let result = null
      let adoptedPrebuilt = false
      if (typeof prebuiltArchivePath === 'string' && prebuiltArchivePath.length > 0) {
        result = await this.tryAdoptPrebuiltIndex({
          prebuiltArchivePath,
          assetHashes,
          fingerprint,
          temporaryDatabasePath,
        })
        adoptedPrebuilt = result !== null
      }
      if (!result) {
        result = await this.runBuildWorker({
          assetPaths,
          assetHashes,
          fingerprint,
          temporaryDatabasePath,
          generation,
        })
      }
      const finalPath = this.indexPath(fingerprint)
      await rename(temporaryDatabasePath, finalPath)
      const activatedAt = new Date().toISOString()
      await this.writeState({
        schemaVersion: WORLD_ATLAS_BUILD_VERSIONS.schemaVersion,
        sourceFingerprint: fingerprint,
        status: 'ready',
        activeIndex: `${fingerprint.slice(0, 16)}/${INDEX_FILE_NAME}`,
        previousIndex: null,
        builtAt: result.builtAt,
        counts: result.summary?.counts ?? {},
        summary: result.summary ?? null,
        adoptedPrebuilt,
        progress: null,
        failure: null,
        startedAt,
        updatedAt: activatedAt,
      })
      await this.removeSupersededIndexes(fingerprint)
      return { path: finalPath, fingerprint, rebuilt: !adoptedPrebuilt, adoptedPrebuilt, summary: result.summary }
    } catch (error) {
      this.buildGeneration += 1
      await rm(temporaryDatabasePath, { force: true }).catch(() => undefined)
      const failedAt = new Date().toISOString()
      // A failed build never destroys the previous working index; the state
      // keeps pointing at it so the atlas stays usable while stale.
      await this.writeState({
        schemaVersion: WORLD_ATLAS_BUILD_VERSIONS.schemaVersion,
        sourceFingerprint: fingerprint,
        status: previous.status === 'ready' ? 'stale' : 'failed',
        activeIndex: previous.status === 'ready' ? previous.activeIndex : null,
        previousIndex: previous.status === 'ready' ? previous.activeIndex : previous.previousIndex ?? null,
        builtAt: previous.builtAt ?? null,
        counts: previous.counts ?? {},
        progress: null,
        failure: {
          code: 'build-failed',
          message: error instanceof Error ? error.message : String(error),
        },
        startedAt,
        updatedAt: failedAt,
      })
      throw error
    }
  }

  // Streams a verified pre-built .sqlite.gz archive to temporaryDatabasePath and checks
  // schemaVersion, buildVersions, sourceFingerprint / prebuiltCompatibilityKey, and SQLite
  // quick_check. Returns { builtAt, summary } when compatible, or null so runBuild cleanly
  // falls back to local dynamic building (for custom user packs, OHM reconciliation, or dev edits).
  async tryAdoptPrebuiltIndex({ prebuiltArchivePath, assetHashes, fingerprint, temporaryDatabasePath }) {
    let database = null
    let adopted = false
    try {
      this.emitProgress({ stage: 'prepare', message: 'Unpacking pre-built world map index.' })
      let writtenBytes = 0
      const headerChunks = []
      let headerBytes = 0
      const guard = new Transform({
        transform(chunk, _encoding, callback) {
          writtenBytes += chunk.length
          if (writtenBytes > PREBUILT_INDEX_MAX_UNCOMPRESSED_BYTES) {
            callback(new Error('PREBUILT_INDEX_TOO_LARGE'))
            return
          }
          if (headerBytes < SQLITE_MAGIC.length) {
            const needed = SQLITE_MAGIC.length - headerBytes
            headerChunks.push(chunk.subarray(0, needed))
            headerBytes += Math.min(chunk.length, needed)
          }
          callback(null, chunk)
        },
      })
      await pipeline(
        createReadStream(prebuiltArchivePath),
        createGunzip(),
        guard,
        createWriteStream(temporaryDatabasePath, { mode: 0o600 }),
      )
      const header = Buffer.concat(headerChunks)
      if (header.length < SQLITE_MAGIC.length || !header.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
        return null
      }

      database = new DatabaseSync(temporaryDatabasePath, { readOnly: true })
      const userVersion = database.prepare('PRAGMA user_version').get()?.user_version
      if (userVersion !== WORLD_ATLAS_BUILD_VERSIONS.schemaVersion) {
        return null
      }
      const metaRows = database.prepare('SELECT key, value FROM atlas_metadata').all()
      const meta = Object.fromEntries(metaRows.map((row) => [row.key, row.value]))
      if (Number(meta.schemaVersion) !== WORLD_ATLAS_BUILD_VERSIONS.schemaVersion) return null
      if (meta.buildVersions !== JSON.stringify(WORLD_ATLAS_BUILD_VERSIONS)) return null

      const expectedCompatKey = prebuiltCompatibilityKeyForAssets(assetHashes)
      const fingerprintMatches = meta.sourceFingerprint === fingerprint
      const compatMatches = typeof meta.prebuiltCompatibilityKey === 'string'
        && meta.prebuiltCompatibilityKey === expectedCompatKey
      if (!fingerprintMatches && !compatMatches) return null

      const quickCheck = database.prepare('PRAGMA quick_check').get()
      if (quickCheck?.quick_check !== 'ok') return null

      const summary = meta.summary ? JSON.parse(meta.summary) : null
      const builtAt = typeof meta.builtAt === 'string' ? meta.builtAt : new Date().toISOString()
      database.close()
      database = null
      adopted = true
      return { builtAt, summary }
    } catch {
      return null
    } finally {
      if (database) {
        try { database.close() } catch { /* ignore */ }
      }
      if (!adopted) {
        await rm(temporaryDatabasePath, { force: true }).catch(() => undefined)
      }
    }
  }

  runBuildWorker({ assetPaths, assetHashes, fingerprint, temporaryDatabasePath, generation }) {
    return new Promise((resolveBuild, rejectBuild) => {
      const worker = new Worker(buildWorkerUrl, {
        workerData: { assetPaths, assetHashes, fingerprint, temporaryDatabasePath },
      })
      let settled = false
      const settle = (action) => {
        if (settled) return
        settled = true
        action()
      }
      worker.on('message', (message) => {
        if (message?.type === 'progress') {
          this.emitProgress(message.progress)
          this.readState().then((state) => {
            if (generation !== this.buildGeneration) return undefined
            if (state.status === 'building' && state.sourceFingerprint === fingerprint) {
              return this.writeState({ ...state, progress: message.progress, updatedAt: new Date().toISOString() })
            }
            return undefined
          }).catch(() => undefined)
          return
        }
        if (message?.type === 'result') settle(() => resolveBuild(message.result))
        if (message?.type === 'error') settle(() => rejectBuild(new Error(message.message)))
      })
      worker.on('error', (error) => settle(() => rejectBuild(error)))
      worker.on('exit', (code) => {
        if (code !== 0) settle(() => rejectBuild(new Error(`WORLD_ATLAS_BUILD_WORKER_EXIT:${code}`)))
        else settle(() => rejectBuild(new Error('WORLD_ATLAS_BUILD_WORKER_ENDED_WITHOUT_RESULT')))
      })
    })
  }

  async removeSupersededIndexes(activeFingerprint) {
    const keep = resolve(this.indexDirectory(activeFingerprint))
    let entries
    try {
      entries = await readdir(this.rootDirectory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const candidate = resolve(this.rootDirectory, entry.name)
      if (candidate === keep) continue
      await rm(candidate, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  // Removes every derived index (used when the resource itself is removed).
  // Derived data is rebuildable, so this is always safe.
  async removeAllIndexes() {
    await rm(this.rootDirectory, { recursive: true, force: true }).catch(() => undefined)
  }
}

function missingState() {
  return {
    schemaVersion: WORLD_ATLAS_BUILD_VERSIONS.schemaVersion,
    sourceFingerprint: null,
    status: 'missing',
    activeIndex: null,
    previousIndex: null,
    builtAt: null,
    counts: {},
    progress: null,
    failure: null,
  }
}
