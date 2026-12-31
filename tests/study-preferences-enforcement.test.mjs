import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { BackgroundMapService } from '../server/atlas/background-map-service.mjs'
import { findBackgroundMapSource } from '../server/atlas/background-map-sources.mjs'
import { createWorldMapArtSchema } from '../server/atlas/world/world-map-art-schema.mjs'
import { WorldMapArtService } from '../server/atlas/world/world-map-art-service.mjs'
import { WORLD_SETTLEMENT_ART_TABLE_COLUMNS } from '../server/atlas/world/world-settlement-art-schema.mjs'
import { WorldSettlementArtService } from '../server/atlas/world/world-settlement-art-service.mjs'
import { PREFERENCES_FORMAT } from '../server/preferences-store.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import {
  AUTOMATIC_UPDATES_PREFERENCE,
  checkForUpdatesOnce,
  scheduleUpdateCheck,
} from '../server/resource-update-check.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const repositoryRoot = resolve('.')
// Minimal valid JPEG SOI + APP0 + EOI bytes accepted by BackgroundMapService.validImageBytes.
const MINIMAL_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9])

test('onlineMapTiles and offlineOnly gate uncached tile fetches and live-layer while still serving cached tiles', async (context) => {
  const applicationData = await mkdtemp(join(tmpdir(), 'minnex-prefs-enforcement-'))
  const port = await availablePort()
  const env = studyEnv(applicationData, { MINNEX_STUDY_HOME: applicationData, PORT: String(port) })
  const folders = studyFolders(env)

  // Pre-seed offlineOnly: true before boot so startup refreshLiveServices is also verified skipped.
  await mkdir(dirname(folders.preferences), { recursive: true })
  await writeFile(
    folders.preferences,
    `${JSON.stringify({ format: PREFERENCES_FORMAT, values: { offlineOnly: 'true' } }, null, 2)}\n`,
    'utf8',
  )

  // Seed one valid cached background map tile on disk.
  const source = findBackgroundMapSource('nasa-blue-marble')
  assert.ok(source)
  const helperBackgroundService = new BackgroundMapService({ tiles: folders.tiles, areas: folders.mapAreas })
  const cachedTilePath = helperBackgroundService.tilePath(source, { z: 0, x: 0, y: 0 })
  await mkdir(dirname(cachedTilePath), { recursive: true })
  await writeFile(cachedTilePath, MINIMAL_JPEG)

  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: repositoryRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    await stopChildCleanly(child)
    await rm(applicationData, { recursive: true, force: true })
  })
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  await waitForServer(child, port, errors)

  const baseUrl = `http://127.0.0.1:${port}`
  const cookie = await studyCookie(baseUrl, env)
  const putPreferences = async (values) => {
    const response = await fetch(`${baseUrl}/api/preferences`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        cookie,
        origin: baseUrl,
      },
      body: JSON.stringify({ values }),
    })
    assert.equal(response.status, 200)
    return response.json()
  }

  // Startup refreshLiveServices did not run under offlineOnly=true, so OHM stays unchecked.
  const ohmResource = await (await fetch(`${baseUrl}/api/resources/open-historical-map`, { headers: { cookie } })).json()
  assert.equal(ohmResource.state.status, 'unchecked')

  // Under offlineOnly=true: cached tile STILL serves 200 from disk, uncached tile returns 403 offline-mode.
  const cachedOffline = await fetch(`${baseUrl}/api/map-backgrounds/tiles/nasa-blue-marble/0/0/0`, { headers: { cookie } })
  assert.equal(cachedOffline.status, 200)
  assert.equal(cachedOffline.headers.get('x-minnex-map-cache'), 'hit')
  assert.deepEqual(Buffer.from(await cachedOffline.arrayBuffer()), MINIMAL_JPEG)

  const uncachedOffline = await fetch(`${baseUrl}/api/map-backgrounds/tiles/nasa-blue-marble/1/0/0`, { headers: { cookie } })
  assert.equal(uncachedOffline.status, 403)
  const uncachedOfflineBody = await uncachedOffline.json()
  assert.equal(uncachedOfflineBody.error.code, 'offline-mode')
  assert.match(uncachedOfflineBody.error.message, /Offline-only mode is enabled in Settings/u)

  // Unknown source and invalid tile coordinates still validate honestly.
  const unknownSource = await fetch(`${baseUrl}/api/map-backgrounds/tiles/not-a-source/0/0/0`, { headers: { cookie } })
  assert.equal(unknownSource.status, 404)
  assert.equal((await unknownSource.json()).error.code, 'unknown-map-source')

  // Live-layer and live-service checks are gated under offlineOnly=true.
  const liveOffline = await fetch(`${baseUrl}/api/atlas/live-layer`, { headers: { cookie } })
  assert.equal(liveOffline.status, 200)
  const liveOfflineBody = await liveOffline.json()
  assert.equal(liveOfflineBody.status, 'unavailable')
  assert.equal(liveOfflineBody.tileTemplate, undefined)
  assert.match(liveOfflineBody.unavailableReason, /Offline-only mode is enabled in Settings/u)

  const livePlanOffline = await fetch(`${baseUrl}/api/resources/open-historical-map/live-plan`, { headers: { cookie } })
  assert.equal(livePlanOffline.status, 403)
  assert.equal((await livePlanOffline.json()).error.code, 'offline-mode')

  const liveCheckOffline = await fetch(`${baseUrl}/api/resources/open-historical-map/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: baseUrl },
    body: '{}',
  })
  assert.equal(liveCheckOffline.status, 403)
  assert.equal((await liveCheckOffline.json()).error.code, 'offline-mode')

  // Background map pack creation is also gated under offlineOnly=true.
  const packOffline = await fetch(`${baseUrl}/api/map-backgrounds/packs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: baseUrl },
    body: JSON.stringify({
      sourceId: 'nasa-blue-marble',
      bounds: { west: 0, south: 0, east: 1, north: 1 },
      minZoom: 0,
      maxZoom: 1,
    }),
  })
  assert.equal(packOffline.status, 403)
  assert.equal((await packOffline.json()).error.code, 'offline-mode')

  // Now switch offlineOnly=false and onlineMapTiles=false.
  await putPreferences({ offlineOnly: false, onlineMapTiles: false })

  // Cached tile STILL serves 200 from disk.
  const cachedDisabled = await fetch(`${baseUrl}/api/map-backgrounds/tiles/nasa-blue-marble/0/0/0`, { headers: { cookie } })
  assert.equal(cachedDisabled.status, 200)
  assert.equal(cachedDisabled.headers.get('x-minnex-map-cache'), 'hit')

  // Uncached tile is blocked cleanly with 403 offline-mode.
  const uncachedDisabled = await fetch(`${baseUrl}/api/map-backgrounds/tiles/nasa-blue-marble/1/0/0`, { headers: { cookie } })
  assert.equal(uncachedDisabled.status, 403)
  const uncachedDisabledBody = await uncachedDisabled.json()
  assert.equal(uncachedDisabledBody.error.code, 'offline-mode')
  assert.match(uncachedDisabledBody.error.message, /Online map layers are disabled in Settings/u)

  // Live-layer and live-service checks are gated under onlineMapTiles=false.
  const liveDisabled = await fetch(`${baseUrl}/api/atlas/live-layer`, { headers: { cookie } })
  assert.equal(liveDisabled.status, 200)
  const liveDisabledBody = await liveDisabled.json()
  assert.equal(liveDisabledBody.status, 'unavailable')
  assert.equal(liveDisabledBody.tileTemplate, undefined)
  assert.match(liveDisabledBody.unavailableReason, /Online map layers are disabled in Settings/u)

  const livePlanDisabled = await fetch(`${baseUrl}/api/resources/open-historical-map/live-plan`, { headers: { cookie } })
  assert.equal(livePlanDisabled.status, 403)
  assert.equal((await livePlanDisabled.json()).error.code, 'offline-mode')

  // /api/about and THIRD-PARTY-NOTICES.md contain zero Memex brand leaks.
  const aboutResponse = await fetch(`${baseUrl}/api/about`, { headers: { cookie } })
  assert.equal(aboutResponse.status, 200)
  const about = await aboutResponse.json()
  assert.equal(about.name, 'Minnex Study')
  assert.doesNotMatch(about.name, /memex|zark/iu)
  assert.doesNotMatch(about.notices, /memex|ZarK\/memex\.study|minnexapp\/minnex\.study/iu)
  assert.match(about.notices, /Minnex Study renders its maps/u)
  for (const pkg of [
    '@tjalve/minnex-storage',
    '@tjalve/minnex-surfaces',
    '@tjalve/minnex-packs',
    '@tjalve/minnex-node-client',
    '@tjalve/minnex-desktop',
    'minnex.core',
  ]) {
    assert.ok(about.notices.includes(pkg), `THIRD-PARTY-NOTICES.md should mention ${pkg}`)
  }
})

test('scheduleUpdateCheck and checkForUpdatesOnce skip all network checks when offlineOnly is true', async () => {
  const createMockStore = () => {
    const calls = []
    return {
      calls,
      async listResources() {
        calls.push('list')
        return [{ resource: { id: 'odyssey-editions', delivery: 'download' }, state: { status: 'installed' } }]
      },
      async getResource(id) {
        const last = calls.at(-1)
        return {
          state: {
            status: last === `compare:${id}` ? 'update-available' : 'installed',
            activeVersion: '1',
          },
        }
      },
      async compareUpdate(id) {
        calls.push(`compare:${id}`)
        return { updateComparison: { available: true } }
      },
      async stageUpdate(id) {
        calls.push(`stage:${id}`)
      },
      async acceptStagedUpdate(id) {
        calls.push(`accept:${id}`)
      },
    }
  }

  // Direct call with offlineOnly: true makes zero store calls.
  const directStore = createMockStore()
  assert.equal(await checkForUpdatesOnce(directStore, { automatic: true, offlineOnly: true }), 0)
  assert.deepEqual(directStore.calls, [])

  // Scheduled check with offlineOnly: 'true' makes zero store calls.
  const offlineStore = createMockStore()
  let readCount = 0
  const offlineTimer = scheduleUpdateCheck(
    offlineStore,
    {
      async read() {
        readCount += 1
        return { offlineOnly: 'true', autoUpdate: 'true', [AUTOMATIC_UPDATES_PREFERENCE]: 'on' }
      },
    },
    { delayMs: 5 },
  )
  await wait(40)
  clearTimeout(offlineTimer)
  assert.equal(readCount, 1)
  assert.deepEqual(offlineStore.calls, [])

  // Scheduled check with offlineOnly: 'false' and modern autoUpdate: 'true' runs automatic update.
  const autoStore = createMockStore()
  const autoTimer = scheduleUpdateCheck(
    autoStore,
    { async read() { return { offlineOnly: 'false', autoUpdate: 'true' } } },
    { delayMs: 5 },
  )
  await wait(40)
  clearTimeout(autoTimer)
  assert.deepEqual(autoStore.calls, ['list', 'compare:odyssey-editions', 'stage:odyssey-editions', 'accept:odyssey-editions'])

  // Explicit autoUpdate: 'false' takes precedence over legacy 'on'.
  const manualStore = createMockStore()
  const manualTimer = scheduleUpdateCheck(
    manualStore,
    { async read() { return { offlineOnly: 'false', autoUpdate: 'false', [AUTOMATIC_UPDATES_PREFERENCE]: 'on' } } },
    { delayMs: 5 },
  )
  await wait(40)
  clearTimeout(manualTimer)
  assert.deepEqual(manualStore.calls, ['list', 'compare:odyssey-editions'])
})

test('kransen, world map art, settlement art, and desktop shell expose zero Memex or ZarK branding', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-brand-credits-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  // 1. Kransen catalog metadata
  const kransen = findResourceDefinition('kransen')
  assert.ok(kransen)
  for (const field of ['title', 'summary', 'attribution', 'scope', 'rights', 'sourceName', 'sourceUrl']) {
    assert.doesNotMatch(String(kransen[field] ?? ''), /memex|zark/iu, `kransen.${field}`)
  }
  assert.match(kransen.summary, /made by Minnex from the scan/u)
  assert.match(kransen.attribution, /made by Minnex from the scan/u)

  // 2. WorldMapArtService normalizes legacy map-art-assets rows from previously built packs
  const mapArtPath = join(scratch, 'legacy-map-art.sqlite')
  const mapArtDb = new DatabaseSync(mapArtPath)
  createWorldMapArtSchema(mapArtDb)
  const insertMeta = mapArtDb.prepare('INSERT INTO art_metadata (key, value) VALUES (?, ?)')
  insertMeta.run('vector_maximum_zoom', '8')
  insertMeta.run('raster_maximum_zoom', '4')
  insertMeta.run('raster_tile_size', '128')
  mapArtDb.prepare('INSERT INTO snapshots (year, source_label) VALUES (?, ?)').run(1500, 'HYDE 1500')
  mapArtDb.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}')
  `).run(
    'map-art-assets',
    'Memex.Study engraved map art',
    'manifest-v1',
    'https://github.com/ZarK/memex.study/tree/main/design/art',
    'GPL-3.0-only',
    'https://www.gnu.org/licenses/gpl-3.0.html',
    'Memex.Study project art',
    '2026-08-24',
  )
  mapArtDb.close()

  const mapArtService = new WorldMapArtService(
    {
      async requireServableState() {},
      async readActiveManifest() {
        return { sourceVersion: '1', installedAt: '2026-08-24T00:00:00Z', validation: { integrity: [{ assetId: 'map-art', sha256: 'a'.repeat(64) }] } }
      },
      async openVerifiedInstalledAsset() {
        const handle = await open(mapArtPath, 'r')
        return { handle, path: mapArtPath, size: (await handle.stat()).size, sourceVersion: '1' }
      },
    },
    { resource: { id: 'world-map-art', validator: { databaseAssetId: 'map-art' } } },
  )
  try {
    const meta = await mapArtService.meta(new URLSearchParams('year=1500'))
    assert.equal(meta.available, true)
    assert.equal(meta.credits.length, 1)
    assert.equal(meta.credits[0].id, 'map-art-assets')
    assert.equal(meta.credits[0].label, 'Minnex Study engraved map art')
    assert.equal(meta.credits[0].attribution, 'Minnex Study project art')
    assert.equal(meta.credits[0].url, 'https://github.com/ZarK/minnex.study/tree/main/assets/map-art')
    assert.doesNotMatch(JSON.stringify(meta.credits), /memex|minnexapp\/minnex\.study/iu)
  } finally {
    await mapArtService.close()
  }

  // Also verify builder source code writes Minnex Study / ZarK/minnex.study URLs (no Memex.Study / minnexapp/minnex.study)
  const builderSource = await readFile(join(repositoryRoot, 'server/atlas/world/world-map-art-builder.mjs'), 'utf8')
  assert.doesNotMatch(builderSource, /Memex\.Study|ZarK\/memex\.study|minnexapp\/minnex\.study|GPL-3\.0-only/u)
  assert.match(builderSource, /Minnex Study engraved map art/u)
  assert.match(builderSource, /https:\/\/github\.com\/ZarK\/minnex\.study\/tree\/main\/assets\/map-art/u)
  assert.match(builderSource, /https:\/\/github\.com\/ZarK\/minnex\.study\/blob\/main\/reviewed-sources\/map-art\/art-assets\.json/u)

  // 3. WorldSettlementArtService normalizes legacy project source names
  const settlementPath = join(scratch, 'legacy-settlement-art.sqlite')
  const settlementDb = new DatabaseSync(settlementPath)
  settlementDb.exec('PRAGMA application_id = 1396789844; PRAGMA user_version = 5; PRAGMA journal_mode = DELETE;')
  for (const [table, columns] of Object.entries(WORLD_SETTLEMENT_ART_TABLE_COLUMNS)) {
    settlementDb.exec(`CREATE TABLE ${table} (${columns.map((column) => `"${column}"`).join(', ')})`)
  }
  const fingerprint = createHash('sha256').update('settlement-brand-test').digest('hex')
  settlementDb.prepare('INSERT INTO pack_metadata VALUES (?, ?)').run('build_fingerprint', fingerprint)
  settlementDb.prepare('INSERT INTO review_sources VALUES (?, ?)').run(
    'memex-map-decor-program',
    JSON.stringify({ id: 'memex-map-decor-program', name: 'Memex.Study legacy decor name', rights: 'Project source' }),
  )
  settlementDb.close()

  const settlementService = new WorldSettlementArtService(
    {
      async requireServableState() {},
      async openVerifiedInstalledAsset() {
        return { path: settlementPath, handle: { close: async () => undefined } }
      },
    },
    { resource: findResourceDefinition('world-settlement-art') },
  )
  try {
    const meta = await settlementService.meta()
    assert.equal(meta.available, true)
    assert.equal(meta.decorationCredit.name, 'Minnex Study map decorations')
    assert.doesNotMatch(meta.decorationCredit.name, /memex|zark/iu)
  } finally {
    await settlementService.close()
  }

  // 4. Desktop shell dark-mode backgroundColor and notices fallback copy
  const desktopMain = await readFile(join(repositoryRoot, 'desktop/src/main.mjs'), 'utf8')
  assert.match(desktopMain, /import\s*\{[^}]*\bnativeTheme\b[^}]*\}\s*from\s*'electron'/u)
  assert.match(desktopMain, /nativeTheme\.shouldUseDarkColors\s*\?\s*'#1e1b18'\s*:\s*'#faf8f3'/u)
  assert.doesNotMatch(desktopMain, /backgroundColor:\s*'#faf8f3'/u)
  assert.match(desktopMain, /Open-source notices are available in Settings > About & licenses\./u)
  assert.doesNotMatch(desktopMain, /Settings > About\./u)
})

function wait(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms))
}

function availablePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // The server is still starting.
    }
    await wait(25)
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}

async function stopChildCleanly(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      resolveExit()
    }, 5_000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveExit()
    })
    try { child.kill('SIGTERM') } catch { resolveExit() }
  })
}
