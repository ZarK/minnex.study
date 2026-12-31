// The map tile cache stays within its budget (2 GB in Study), least recently used first, and never removes a tile
// that a saved offline area holds. The reader's UI preferences are checked before they are saved.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { BackgroundMapService } from '../server/atlas/background-map-service.mjs'
import { TILE_CACHE_LIMIT_BYTES, TileCacheBudget } from '../server/atlas/tile-cache-budget.mjs'
import { PreferencesStore } from '../server/preferences-store.mjs'

const JPEG_TILE = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

async function tile(root, name, bytes, usedAt) {
  const path = join(root, name)
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, Buffer.alloc(bytes))
  await utimes(path, usedAt / 1000, usedAt / 1000)
  return path
}

test('Study\'s tile budget is 2 GB', () => {
  assert.equal(TILE_CACHE_LIMIT_BYTES, 2_000_000_000)
})

test('the budget reads the cache once and removes the least recently used tiles, keeping saved areas', async () => {
  const root = await mkdtemp(join(tmpdir(), 'memex-tile-budget-'))
  const day = 86_400_000
  const now = Date.UTC(2026, 9, 26)
  const oldest = await tile(root, 'a/0/0/0.png', 400, now - 5 * day)
  const kept = await tile(root, 'a/1/0/0.png', 400, now - 4 * day)
  const middle = await tile(root, 'b/1/1/0.png', 400, now - 3 * day)
  const newest = await tile(root, 'b/1/1/1.png', 400, now - 1 * day)
  const budget = new TileCacheBudget(root, { limitBytes: 1_000, retainedPaths: async () => new Set([kept]), now: () => now })
  await budget.scan()
  // 1,600 bytes over a 1,000 byte budget: removed until below 900, oldest first, the saved area's tile kept.
  assert.equal(existsSync(oldest), false)
  assert.equal(existsSync(kept), true)
  assert.equal(existsSync(middle), false)
  assert.equal(existsSync(newest), true)
  assert.equal(budget.totalBytes, 800)

  // A tile that is used becomes the newest; a new tile over the budget removes the least recently used one.
  budget.used(kept, 400)
  const fresh = await tile(root, 'c/2/0/0.png', 400, now)
  budget.added(fresh, 400)
  await budget.evictIfNeeded()
  assert.equal(existsSync(newest), false)
  assert.equal(existsSync(kept), true)
  assert.equal(existsSync(fresh), true)
})

test('the map service counts the tiles it fetches against its budget', async () => {
  const root = await mkdtemp(join(tmpdir(), 'memex-tile-service-'))
  const service = new BackgroundMapService(
    { tiles: join(root, 'tiles'), areas: join(root, 'areas') },
    { fetchImplementation: async () => new Response(JPEG_TILE, { headers: { 'content-type': 'image/jpeg' } }), tileCacheLimitBytes: JPEG_TILE.length * 2 },
  )
  await service.initialize()
  await service.tileBudget.scan()
  const first = await service.openTile('nasa-blue-marble', { z: 1, x: 0, y: 0 })
  const second = await service.openTile('nasa-blue-marble', { z: 1, x: 1, y: 0 })
  const third = await service.openTile('nasa-blue-marble', { z: 1, x: 0, y: 1 })
  await service.tileBudget.evicting
  // Three tiles over a two-tile budget: the least recently used one is gone, the newest stays.
  assert.equal(existsSync(first.path), false)
  assert.equal(existsSync(third.path), true)
  assert.ok(service.tileBudget.totalBytes <= JPEG_TILE.length * 2)
  assert.ok(existsSync(second.path) || service.tileBudget.totalBytes === JPEG_TILE.length)
})

test('preferences keep text values under safe names and refuse anything else', async () => {
  const root = await mkdtemp(join(tmpdir(), 'memex-preferences-'))
  const store = new PreferencesStore(join(root, 'preferences.json'))
  assert.deepEqual(await store.read(), {})
  assert.deepEqual(await store.update({ 'memex-study-theme': 'dark', 'memex-study-collapsed:rail': '1' }), { 'memex-study-theme': 'dark', 'memex-study-collapsed:rail': '1' })
  assert.deepEqual(await store.update({ 'memex-study-collapsed:rail': null }), { 'memex-study-theme': 'dark' })
  for (const bad of [{ '../x': 'a' }, { '': 'a' }, { key: 1 }, { key: 'x'.repeat(4097) }]) await assert.rejects(store.update(bad), /not allowed|must be text/)
  await assert.rejects(store.update(['a']), /object/)
  assert.deepEqual(JSON.parse(await readFile(join(root, 'preferences.json'), 'utf8')), { format: 'memex.study.preferences/1', values: { 'memex-study-theme': 'dark' } })
  // A damaged file is read as no preferences, not as an error that stops Study.
  await writeFile(join(root, 'preferences.json'), '{not json')
  assert.deepEqual(await new PreferencesStore(join(root, 'preferences.json')).read(), {})
})
