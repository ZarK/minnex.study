import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'

const queryWorkerUrl = new URL('./world-atlas-worker.mjs', import.meta.url)

// Which waiting request a free worker takes first: what the reader asked about directly (a
// card, a search, the year's counts), then the year's scene, then tiles in the order the eye
// reads the map (realms and cities, then places, then finds and the wider layers).
const REQUEST_PRIORITY = { scene: 1, tile: 2 }
const TILE_LAYER_PRIORITY = { territories: 0, settlements: 0, landmarks: 1, activity: 2 }

function requestPriority(type, input) {
  if (type === 'tile') return REQUEST_PRIORITY.tile + (TILE_LAYER_PRIORITY[input?.layer] ?? 3) / 10
  return REQUEST_PRIORITY[type] ?? 0
}

// Main-thread proxy for the world atlas query workers. Each worker executes one request at a
// time; with several workers, tiles for one view are built side by side. This proxy keeps the
// queue honest under rapid timeline scrubbing:
// - a free worker takes the waiting request of the highest priority (REQUEST_PRIORITY), oldest
//   first among equals;
// - a newly queued scene request supersedes any still-queued scene request
//   (the superseded caller gets a 'superseded' failure immediately);
// - an aborted queued request leaves the queue without reaching a worker;
// - a response whose request was already abandoned is ignored.
export class WorldAtlasRuntime {
  // coastLand: the installed land the map draws, or null; see WorldAtlasQueryEngine.
  // workers: how many query workers share the queue (one unless the caller asks for more).
  constructor(databasePath, { coastLand = null, workers = 1 } = {}) {
    this.databasePath = databasePath
    this.pending = new Map()
    this.queue = []
    this.closed = false
    this.workers = Array.from({ length: Math.max(1, workers) }, () => {
      const worker = new Worker(queryWorkerUrl, { workerData: { databasePath, coastLand } })
      worker.unref()
      const slot = { worker, inFlightId: null }
      worker.on('message', (message) => this.handleResponse(slot, message))
      worker.on('error', (error) => this.failAll(error))
      worker.on('exit', (code) => {
        if (!this.closed) this.failAll(new Error(`WORLD_ATLAS_QUERY_WORKER_EXIT:${code}`))
      })
      return slot
    })
  }

  request(type, input = {}, { signal } = {}) {
    if (this.closed) return Promise.reject(runtimeError('atlas-closed', 'The world atlas is not open.'))
    if (signal?.aborted) return Promise.reject(runtimeError('cancelled', 'The request was cancelled.'))
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const entry = { id, type, input, resolve, reject, abandoned: false, priority: requestPriority(type, input) }
      if (signal) {
        entry.onAbort = () => {
          entry.abandoned = true
          const queued = this.queue.indexOf(entry)
          if (queued >= 0) this.queue.splice(queued, 1)
          this.pending.delete(id)
          reject(runtimeError('cancelled', 'The request was cancelled.'))
        }
        signal.addEventListener('abort', entry.onAbort, { once: true })
        entry.signal = signal
      }
      this.pending.set(id, entry)
      if (type === 'scene') {
        // Rapid scrubbing must never build an unbounded queue: only the most
        // recent scene request may wait its turn.
        for (const queued of [...this.queue]) {
          if (queued.type !== 'scene') continue
          this.queue.splice(this.queue.indexOf(queued), 1)
          this.settle(queued, () => queued.reject(runtimeError('superseded', 'A newer scene request replaced this one.')))
        }
      }
      // Stable insertion: after every waiting request of the same or higher priority.
      let at = this.queue.length
      while (at > 0 && this.queue[at - 1].priority > entry.priority) at -= 1
      this.queue.splice(at, 0, entry)
      this.pump()
    })
  }

  pump() {
    if (this.closed) return
    for (const slot of this.workers) {
      if (slot.inFlightId !== null) continue
      const next = this.queue.shift()
      if (!next) return
      slot.inFlightId = next.id
      slot.worker.postMessage({ id: next.id, type: next.type, input: next.input })
    }
  }

  handleResponse(slot, message) {
    const entry = this.pending.get(message?.id)
    if (slot.inFlightId === message?.id) slot.inFlightId = null
    if (entry) {
      this.settle(entry, () => {
        if (message.ok) entry.resolve(message.result)
        else entry.reject(runtimeError(message.error?.code ?? 'query-failed', message.error?.message ?? 'The world atlas query failed.'))
      })
    }
    this.pump()
  }

  settle(entry, action) {
    if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort)
    this.pending.delete(entry.id)
    if (!entry.abandoned) action()
  }

  failAll(error) {
    this.closed = true
    const failure = runtimeError('atlas-unavailable', error instanceof Error ? error.message : String(error))
    for (const entry of this.pending.values()) {
      this.settle(entry, () => entry.reject(failure))
    }
    this.pending.clear()
    this.queue.length = 0
  }

  async close() {
    if (this.closed) return
    this.closed = true
    const failure = runtimeError('atlas-closed', 'The world atlas is closing.')
    for (const entry of [...this.queue]) {
      this.settle(entry, () => entry.reject(failure))
    }
    this.queue.length = 0
    await Promise.all(this.workers.map(async ({ worker }) => {
      try {
        await new Promise((resolve) => {
          const id = randomUUID()
          const timeout = setTimeout(() => resolve(), 2_000)
          worker.once('exit', () => {
            clearTimeout(timeout)
            resolve()
          })
          worker.postMessage({ id, type: 'close' })
        })
      } finally {
        await worker.terminate().catch(() => undefined)
      }
    }))
  }
}

function runtimeError(code, message) {
  const error = new Error(message)
  error.worldAtlasFailure = { code, message }
  return error
}
