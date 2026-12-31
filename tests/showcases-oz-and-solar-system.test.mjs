// Strict Earth-only 0.9.0 public-surface regression suite:
// Verifies that ALL showcase / other-world / planet / multi-surface / Azgaar items are
// completely absent from Library, CatalogRegistry, /api/resources, /api/showcases,
// /api/worlds, /api/lineage/worlds, /api/corpora, /api/local-packs, third-party.json,
// and UI source files — even when legacy showcase-* or custom-world directories exist
// in Packs or local-packs on disk!

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { CatalogRegistry } from '../server/catalog/catalog-registry.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import {
  OZ_SHOWCASE_ID,
  SOLAR_SYSTEM_SHOWCASE_ID,
  findShowcaseBundle,
  isShowcaseResourceId,
  showcaseCatalogResources,
} from '../server/showcases/showcase-installer.mjs'
import { isInstalledWorldPackState, listInstalledWorlds } from '../server/surfaces/worlds-catalog.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const tsExtensionLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(tsExtensionLoader)}`)

const { shouldShowLineageWorldSwitcher, shouldShowWorldSurfaceSwitcher } = await import('../src/domain/surface-manifest.ts')
const { worldSummaryFromInstalled } = await import('../src/resources/worlds-api.ts')
const { isDeferredShowcaseOrWorld } = await import('../src/screens/library-shelf.ts')

const SERVER = resolve('server/study-server.mjs')

async function scratch(name) {
  const root = await mkdtemp(join(tmpdir(), `minnex-study-earth-only-${name}-`))
  const env = studyEnv(root)
  return { root, env, folders: studyFolders(env) }
}

function startServer(env) {
  const child = spawn(process.execPath, [SERVER, '--attached'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { errors += chunk })
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Study did not start: ${errors}`)), 60_000)
    child.stdout.on('data', () => {
      if (output.includes('MINNEX_STUDY_READY ')) {
        clearTimeout(timer)
        resolveReady()
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Study exited ${code}: ${errors}`))
    })
  })
  const exited = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
  return {
    ready,
    async stop() {
      if (child.exitCode !== null) return child.exitCode
      child.stdin.end()
      return exited
    },
  }
}

const readRecord = (env) => JSON.parse(readFileSync(join(env.MINNEX_APPS_DIR, 'study.json'), 'utf8'))

async function apiJson(origin, cookie, path, { method = 'GET', body = undefined } = {}) {
  const headers = { cookie }
  if (body !== undefined || method !== 'GET') {
    headers.origin = origin
    headers['content-type'] = 'application/json'
  }
  const response = await fetch(`${origin}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = { raw: text }
  }
  return { status: response.status, ok: response.ok, payload }
}

test('showcase catalog, bundle lookup, worlds-catalog, and LineageService enforce strict Earth-only 0.9.0 surface', async () => {
  assert.deepEqual(showcaseCatalogResources(), [])
  assert.equal(findShowcaseBundle(OZ_SHOWCASE_ID), null)
  assert.equal(findShowcaseBundle(SOLAR_SYSTEM_SHOWCASE_ID), null)
  assert.equal(isShowcaseResourceId(OZ_SHOWCASE_ID), true)
  assert.equal(isShowcaseResourceId(SOLAR_SYSTEM_SHOWCASE_ID), true)
  assert.equal(isShowcaseResourceId('showcase-anything'), true)
  assert.equal(isShowcaseResourceId('world-history-atlas'), false)

  assert.equal(isInstalledWorldPackState(null), false)
  assert.equal(isInstalledWorldPackState({ status: 'available', activeVersion: null }), false)
  assert.equal(isInstalledWorldPackState({ status: 'installed', activeVersion: '1.0.0' }), true)

  const registry = new CatalogRegistry()
  const ids = registry.allResources().map((r) => r.id)
  assert.equal(ids.some((id) => isShowcaseResourceId(id)), false)
  assert.equal(ids.includes(OZ_SHOWCASE_ID), false)
  assert.equal(ids.includes(SOLAR_SYSTEM_SHOWCASE_ID), false)

  // Even when a mock catalog/store claims showcase or non-Earth worlds are installed,
  // listInstalledWorlds and LineageService.listWorlds strictly return Earth only.
  const fakeCatalog = {
    allResources: () => [
      { id: OZ_SHOWCASE_ID, worldId: 'oz', kind: 'map' },
      { id: SOLAR_SYSTEM_SHOWCASE_ID, worldId: 'earth', kind: 'map' },
      { id: 'custom-mars', worldId: 'mars', kind: 'world' },
    ],
  }
  const fakeInstalledStore = {
    readState: async () => ({ status: 'installed', activeVersion: '1.0.0' }),
    readActiveManifest: async () => null,
  }
  const worlds = await listInstalledWorlds({ catalogRegistry: fakeCatalog, resourceStore: fakeInstalledStore })
  assert.deepEqual(worlds.map((w) => w.worldId), ['earth'])
  assert.deepEqual(worlds[0].surfaces.map((s) => s.surfaceId), ['earth-globe'])
  assert.equal(worlds[0].surfaces[0].portals.length, 0)
  const summary = worldSummaryFromInstalled(worlds[0])
  assert.equal(shouldShowWorldSurfaceSwitcher([summary], summary.surfaces), false)

  const lineage = new LineageService(fakeInstalledStore, {}, { catalogRegistry: fakeCatalog })
  const lineageWorlds = await lineage.listWorlds()
  assert.deepEqual(lineageWorlds.map((w) => w.worldId), ['earth'])
  assert.equal(shouldShowLineageWorldSwitcher(lineageWorlds), false)

  // Defensive client library-shelf filter also rejects any showcase-* or non-Earth item.
  assert.equal(isDeferredShowcaseOrWorld({ resource: { id: 'showcase-world-oz', worldId: 'oz' }, state: {} }), true)
  assert.equal(isDeferredShowcaseOrWorld({ resource: { id: 'showcase-solar-system', worldId: 'earth' }, state: {} }), true)
  assert.equal(isDeferredShowcaseOrWorld({ resource: { id: 'custom-world', worldId: 'aethelgard' }, state: {} }), true)
  assert.equal(isDeferredShowcaseOrWorld({ resource: { id: 'world-history-atlas', worldId: 'earth' }, state: {} }), false)
})

test('Live Study server strips all showcases, planets, other worlds, and Azgaar imports even when legacy showcase dirs exist on disk', async () => {
  const { root, env, folders } = await scratch('live-server')
  // Pre-seed stale legacy showcase directories in Packs and local-packs to simulate an upgraded user device.
  const staleOzPackDir = join(folders.packs, 'study-showcase-world-oz-1.0.0')
  const staleSolarPackDir = join(folders.packs, 'study-showcase-solar-system-1.0.0')
  const staleLocalWorldDir = join(folders.localPacks, 'legacy-oz')
  await mkdir(staleOzPackDir, { recursive: true })
  await mkdir(staleSolarPackDir, { recursive: true })
  await mkdir(staleLocalWorldDir, { recursive: true })
  const fantasyExample = JSON.parse(await readFile(resolve('server/contracts/examples/study-world-fantasy-planar.example.json'), 'utf8'))
  await writeFile(join(staleLocalWorldDir, 'world.json'), JSON.stringify({ ...fantasyExample, trustTier: 'local' }, null, 2))
  await writeFile(join(folders.packs, 'packs.json'), JSON.stringify({
    format: 'minnex.packs-index/1',
    packs: [
      { id: 'showcase-world-oz', version: '1.0.0', path: 'study-showcase-world-oz-1.0.0' },
      { id: 'showcase-solar-system', version: '1.0.0', path: 'study-showcase-solar-system-1.0.0' },
    ],
  }, null, 2))

  const server = startServer(env)
  try {
    await server.ready
    const { url: origin } = readRecord(env).running
    const cookie = await studyCookie(origin, env)

    // 1. /api/resources contains zero showcases, zero Oz/Moon/Mars/Solar System, zero non-Earth worlds.
    const resourcesRes = await apiJson(origin, cookie, '/api/resources')
    assert.equal(resourcesRes.status, 200)
    const resources = resourcesRes.payload.resources
    assert.ok(resources.length > 10)
    for (const entry of resources) {
      assert.equal(isShowcaseResourceId(entry.resource.id), false, `Unexpected showcase resource ${entry.resource.id}`)
      assert.equal(entry.resource.worldId ?? 'earth', 'earth', `Unexpected non-Earth resource ${entry.resource.id}`)
      assert.doesNotMatch(
        `${entry.resource.title} ${entry.resource.summary}`,
        /\b(land of oz|solar system|azgaar|the moon & mars|moon and mars)\b/iu,
        `Unexpected showcase text in ${entry.resource.id}`,
      )
    }

    // 2. Direct /api/resources/showcase-* and /api/showcases endpoints expose nothing.
    const ozResourceRes = await apiJson(origin, cookie, `/api/resources/${OZ_SHOWCASE_ID}`)
    assert.equal(ozResourceRes.status, 404)
    const solarResourceRes = await apiJson(origin, cookie, `/api/resources/${SOLAR_SYSTEM_SHOWCASE_ID}`)
    assert.equal(solarResourceRes.status, 404)

    const showcasesRes = await apiJson(origin, cookie, '/api/showcases')
    assert.equal(showcasesRes.status, 200)
    assert.deepEqual(showcasesRes.payload.showcases, [])

    const installShowcaseRes = await apiJson(origin, cookie, `/api/showcases/${OZ_SHOWCASE_ID}/install`, { method: 'POST', body: {} })
    assert.equal(installShowcaseRes.status, 404)

    // 3. /api/worlds and /api/lineage/worlds strictly return Earth (single earth-globe surface, 0 portals).
    const worldsRes = await apiJson(origin, cookie, '/api/worlds')
    assert.equal(worldsRes.status, 200)
    assert.equal(worldsRes.payload.worlds.length, 1)
    assert.equal(worldsRes.payload.worlds[0].worldId, 'earth')
    assert.deepEqual(worldsRes.payload.worlds[0].surfaces.map((s) => s.surfaceId), ['earth-globe'])
    assert.deepEqual(worldsRes.payload.worlds[0].surfaces[0].portals, [])

    const lineageWorldsRes = await apiJson(origin, cookie, '/api/lineage/worlds')
    assert.equal(lineageWorldsRes.status, 200)
    assert.deepEqual(lineageWorldsRes.payload.worlds.map((w) => w.worldId), ['earth'])

    // 4. Non-Earth custom world scene endpoints return 404.
    const ozScene = await apiJson(origin, cookie, '/api/atlas/worlds/oz/surfaces/oz-continent/scene?year=20')
    assert.equal(ozScene.status, 404)
    const moonScene = await apiJson(origin, cookie, '/api/atlas/worlds/earth/surfaces/moon-globe/scene?year=1969')
    assert.equal(moonScene.status, 404)

    // 5. /api/corpora never exposes oz-wonderful-wizard.
    const corporaRes = await apiJson(origin, cookie, '/api/corpora')
    assert.equal(corporaRes.status, 200)
    assert.equal(corporaRes.payload.corpora.some((c) => c.id === 'oz-wonderful-wizard'), false)

    // 6. Local import endpoint rejects .map and .json files cleanly without Azgaar support.
    const azgaarJsonRes = await apiJson(origin, cookie, '/api/local-packs/preview', {
      method: 'POST',
      body: {
        filename: 'fantasy.json',
        contentBase64: Buffer.from(JSON.stringify({ info: { mapName: 'Test' }, pack: { states: [] } })).toString('base64'),
      },
    })
    assert.equal(azgaarJsonRes.status, 400)
    assert.doesNotMatch(JSON.stringify(azgaarJsonRes.payload), /azgaar/iu)

    // 7. Public UI, notices, and third-party.json contain zero showcase/planet/Azgaar items.
    const librarySource = await readFile(resolve('src/screens/ResourceLibraryWorkspace.tsx'), 'utf8')
    assert.doesNotMatch(librarySource, /azgaar|fantasy world|fantasy map|land of oz/iu)
    const thirdParty = JSON.parse(await readFile(resolve('third-party.json'), 'utf8'))
    assert.equal(thirdParty.items.some((item) => /^showcase-/u.test(item.id)), false)
  } finally {
    await server.stop().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  }
})
