// Prefix & MapLibre base-URI contract tests (Wave E).
// Verifies Study resolves every API, tile, glyph, sprite, image, and worker URL cleanly at
// both root ("/") and behind the Minnex Node gateway ("/study/"), preserving MapLibre
// template placeholders ({z}/{x}/{y}, {fontstack}/{range}) without percent-encoding.

import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { absoluteApiUrl, apiUrl, detectBasePath, normalizeBasePath } from '../src/resources/api-url.ts'
import { worldAtlasTileTemplate } from '../src/resources/world-atlas-tiles.ts'
import {
  worldMapArtMetaUrl,
  worldMapArtRasterTileTemplate,
  worldMapArtSpriteUrls,
  worldMapArtVectorTileTemplate,
} from '../src/resources/world-map-art.ts'
import {
  readSettlementPortraitAnswer,
  settlementArtImageUrl,
  settlementPortraitUrl,
} from '../src/resources/world-settlement-art.ts'
import { seaTilesFromAnswer } from '../src/components/atlas/world/world-map-ground.ts'
import { openLibrary } from '../src/splash.ts'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))

async function withMockBrowserAsync(options, fn) {
  const prevDocument = globalThis.document
  const prevWindow = globalThis.window
  const elements = new Map()
  if (options.metaBasePath !== undefined) {
    elements.set('meta[name="minnex-base-path"]', { getAttribute: (name) => (name === 'content' ? options.metaBasePath : null) })
  }
  if (options.baseHref !== undefined) {
    elements.set('base', { getAttribute: (name) => (name === 'href' ? options.baseHref : null) })
  }
  globalThis.document = options.document ?? {
    getElementById: () => null,
    querySelector: (selector) => elements.get(selector) ?? null,
  }
  if (options.window !== undefined) {
    globalThis.window = options.window
  } else if (options.location !== undefined) {
    globalThis.window = { location: options.location }
  }
  try {
    return await fn()
  } finally {
    if (prevDocument === undefined) delete globalThis.document
    else globalThis.document = prevDocument
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
}

function withMockBrowser(options, fn) {
  const prevDocument = globalThis.document
  const prevWindow = globalThis.window
  const elements = new Map()
  if (options.metaBasePath !== undefined) {
    elements.set('meta[name="minnex-base-path"]', { getAttribute: (name) => (name === 'content' ? options.metaBasePath : null) })
  }
  if (options.baseHref !== undefined) {
    elements.set('base', { getAttribute: (name) => (name === 'href' ? options.baseHref : null) })
  }
  globalThis.document = options.document ?? {
    getElementById: () => null,
    querySelector: (selector) => elements.get(selector) ?? null,
  }
  if (options.window !== undefined) {
    globalThis.window = options.window
  } else if (options.location !== undefined) {
    globalThis.window = { location: options.location }
  }
  try {
    return fn()
  } finally {
    if (prevDocument === undefined) delete globalThis.document
    else globalThis.document = prevDocument
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
}

async function collectTsFiles(dir) {
  const out = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await collectTsFiles(full))
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full)
  }
  return out
}

test('normalizeBasePath normalizes empty, root, relative, and repeated-slash paths', () => {
  assert.equal(normalizeBasePath(undefined), '/')
  assert.equal(normalizeBasePath(null), '/')
  assert.equal(normalizeBasePath(''), '/')
  assert.equal(normalizeBasePath('/'), '/')
  assert.equal(normalizeBasePath('/study'), '/study/')
  assert.equal(normalizeBasePath('study'), '/study/')
  assert.equal(normalizeBasePath('/study/'), '/study/')
  assert.equal(normalizeBasePath('//study///'), '/study/')
})

test('detectBasePath prefers meta tag, then base href, then /study pathname, else /', () => {
  assert.equal(
    withMockBrowser({ metaBasePath: '/study/', baseHref: '/other/' }, () => detectBasePath()),
    '/study/',
  )
  assert.equal(
    withMockBrowser({ baseHref: '/study/', location: { origin: 'https://my-mac.ts.net', pathname: '/' } }, () => detectBasePath()),
    '/study/',
  )
  assert.equal(
    withMockBrowser({ baseHref: 'https://my-mac.ts.net/study/' }, () => detectBasePath()),
    '/study/',
  )
  assert.equal(
    withMockBrowser({ location: { origin: 'https://my-mac.ts.net', pathname: '/study' } }, () => detectBasePath()),
    '/study/',
  )
  assert.equal(
    withMockBrowser({ location: { origin: 'https://my-mac.ts.net', pathname: '/study/index.html' } }, () => detectBasePath()),
    '/study/',
  )
  assert.equal(
    withMockBrowser({ location: { origin: 'http://127.0.0.1:4321', pathname: '/' } }, () => detectBasePath()),
    '/',
  )
})

test('apiUrl resolves root and prefixed API, health, root, and Vite relative asset paths', () => {
  assert.equal(apiUrl('/api/resources', '/'), '/api/resources')
  assert.equal(apiUrl('/api/resources', '/study/'), '/study/api/resources')
  assert.equal(apiUrl('api/resources', '/study/'), '/study/api/resources')
  assert.equal(apiUrl('/study/api/resources', '/study/'), '/study/api/resources')
  assert.equal(apiUrl('/health', '/'), '/health')
  assert.equal(apiUrl('/health', '/study/'), '/study/health')
  assert.equal(apiUrl('/', '/'), '/')
  assert.equal(apiUrl('/', '/study/'), '/study/')
  assert.equal(apiUrl('./assets/maplibre-gl-csp-worker-abc.js', '/'), '/assets/maplibre-gl-csp-worker-abc.js')
  assert.equal(apiUrl('./assets/maplibre-gl-csp-worker-abc.js', '/study/'), '/study/assets/maplibre-gl-csp-worker-abc.js')

  // External, inline, and custom protocol URLs pass through untouched.
  assert.equal(apiUrl('https://vtiles.openhistoricalmap.org/maps/osm/{z}/{x}/{y}.pbf', '/study/'), 'https://vtiles.openhistoricalmap.org/maps/osm/{z}/{x}/{y}.pbf')
  assert.equal(apiUrl('data:image/png;base64,AAAA', '/study/'), 'data:image/png;base64,AAAA')
  assert.equal(apiUrl('blob:https://my-mac.ts.net/1234', '/study/'), 'blob:https://my-mac.ts.net/1234')
  assert.equal(apiUrl('minnex-glyphs://{fontstack}/{range}', '/study/'), 'minnex-glyphs://{fontstack}/{range}')
})

test('absoluteApiUrl resolves full http(s) URLs and preserves MapLibre placeholders unencoded', () => {
  const tile = absoluteApiUrl(
    '/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf',
    'https://my-mac.ts.net',
    '/study/',
  )
  assert.equal(tile, 'https://my-mac.ts.net/study/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf')
  assert.doesNotMatch(tile, /%7B|%7D/i)

  const rootTile = absoluteApiUrl(
    '/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf',
    'http://127.0.0.1:4321/',
    '/',
  )
  assert.equal(rootTile, 'http://127.0.0.1:4321/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf')

  const glyphs = absoluteApiUrl(
    '/api/atlas/world/glyphs/{fontstack}/{range}.pbf',
    'https://my-mac.ts.net',
    '/study/',
  )
  assert.equal(glyphs, 'https://my-mac.ts.net/study/api/atlas/world/glyphs/{fontstack}/{range}.pbf')
  assert.doesNotMatch(glyphs, /%7B|%7D/i)

  const worker = absoluteApiUrl(
    './assets/maplibre-gl-csp-worker-hash.js',
    'https://my-mac.ts.net',
    '/study/',
  )
  assert.equal(worker, 'https://my-mac.ts.net/study/assets/maplibre-gl-csp-worker-hash.js')

  // Idempotent when already prefixed.
  assert.equal(
    absoluteApiUrl('/study/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf', 'https://my-mac.ts.net', '/study/'),
    'https://my-mac.ts.net/study/api/atlas/world/tiles/realms/{z}/{x}/{y}.pbf',
  )
  assert.equal(
    absoluteApiUrl('minnex-glyphs://{fontstack}/{range}', 'https://my-mac.ts.net', '/study/'),
    'minnex-glyphs://{fontstack}/{range}',
  )
})

test('atlas URL builders and splash health/library probes honor minnex-base-path /study/', async () => {
  const fp = '1d7e64b65e6ed70be7aad3a0af9e72b9fdf2deb4830898c2cc2feaba00e130d5'
  const results = await withMockBrowserAsync({ metaBasePath: '/study/' }, async () => {
    const requested = []
    const ok = await openLibrary(async (url) => {
      requested.push(String(url))
      return { ok: true, status: 200 }
    })
    return {
      ok,
      requested,
      territories: worldAtlasTileTemplate('territories', 117),
      biomes: worldAtlasTileTemplate('biomes', 117),
      artMeta: worldMapArtMetaUrl(1500),
      artVector: worldMapArtVectorTileTemplate(1500),
      artRaster: worldMapArtRasterTileTemplate('coast-band', 0),
      artSprites: worldMapArtSpriteUrls('warm paper'),
      portraitUrl: settlementPortraitUrl('settlement:rome', -26),
      artImage: settlementArtImageUrl(fp, 'map', 'decor.period-ship'),
      seaTiles: seaTilesFromAnswer({ installed: true, tiles: '/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=1' }),
      seaFallback: seaTilesFromAnswer({ installed: true }),
      portraitAnswer: readSettlementPortraitAnswer({
        available: true,
        portrait: {
          assetKey: 'settlement-portrait.greco-roman.imperial.metropolis',
          family: 'greco-roman',
          era: 'imperial',
          sizeClass: 'metropolis',
          sizeBasis: 'population',
          population: 1_000_000,
          populationYear: 100,
          basis: 'realm',
          realm: { name: 'Roman Empire', wikidataId: 'Q2277' },
          note: null,
          sources: [],
          images: {
            inspector: { url: `/api/atlas/world/settlement-art/images/${fp}/inspector/settlement-portrait.greco-roman.imperial.metropolis`, width: 1024, height: 1024 },
            region: null,
          },
        },
      }),
    }
  })

  assert.equal(results.ok, true)
  assert.deepEqual(results.requested, ['/study/health', '/study/api/resources'])
  assert.equal(results.territories, '/study/api/atlas/world/tiles/territories/{z}/{x}/{y}.pbf?year=117')
  assert.equal(results.biomes, '/study/api/atlas/world/tiles/biomes/{z}/{x}/{y}.pbf')
  assert.equal(results.artMeta, '/study/api/atlas/world/map-art/meta?year=1500')
  assert.equal(results.artVector, '/study/api/atlas/world/map-art/tiles/{z}/{x}/{y}.pbf?year=1500')
  assert.equal(results.artRaster, '/study/api/atlas/world/map-art/rasters/coast-band/{z}/{x}/{y}.png?year=0')
  assert.deepEqual(results.artSprites, {
    json: '/study/api/atlas/world/map-art/sprites/warm%20paper.json',
    png: '/study/api/atlas/world/map-art/sprites/warm%20paper.png',
  })
  assert.equal(results.portraitUrl, '/study/api/atlas/world/settlement-art/portrait?feature=settlement%3Arome&year=-26')
  assert.equal(results.artImage, `/study/api/atlas/world/settlement-art/images/${fp}/map/decor.period-ship`)
  assert.equal(results.seaTiles, '/study/api/atlas/world/sea/{z}/{x}/{y}.pbf?v=1')
  assert.equal(results.seaFallback, '/study/api/atlas/world/sea/{z}/{x}/{y}.pbf')
  assert.equal(
    results.portraitAnswer?.portrait?.images.inspector.url,
    `/study/api/atlas/world/settlement-art/images/${fp}/inspector/settlement-portrait.greco-roman.imperial.metropolis`,
  )
})

test('source contract: Vite uses relative base, index.html uses relative assets, and no bare /api/ fetches leak', async () => {
  const viteConfig = await readFile(join(REPO_ROOT, 'vite.config.ts'), 'utf8')
  assert.match(viteConfig, /base:\s*['"]\.\/['"]/)

  const indexHtml = await readFile(join(REPO_ROOT, 'index.html'), 'utf8')
  assert.match(indexHtml, /href="\.\/favicon\.svg"/)
  assert.match(indexHtml, /src="\.\/theme-boot\.js"/)
  assert.doesNotMatch(indexHtml, /href="\/favicon/)
  assert.doesNotMatch(indexHtml, /src="\/theme-boot\.js"/)

  const files = [
    ...await collectTsFiles(join(REPO_ROOT, 'src/resources')),
    ...await collectTsFiles(join(REPO_ROOT, 'src/components/atlas')),
    join(REPO_ROOT, 'src/preferences.ts'),
    join(REPO_ROOT, 'src/splash.ts'),
    join(REPO_ROOT, 'src/screens/AtlasWorkspace.tsx'),
    join(REPO_ROOT, 'src/screens/notes-migration.ts'),
  ]

  const bareFetchPattern = /\b(?:fetch|fetcher|fetchImplementation)\(\s*(?:['"`]\/api\/|['"`]\/health['"`]|['"`]\/['"`]|`\$\{BASE\})/g
  const leaks = []
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    const matches = source.match(bareFetchPattern)
    if (matches) leaks.push(`${file.slice(REPO_ROOT.length)}: ${matches.join(', ')}`)
  }
  assert.deepEqual(leaks, [], `Found bare unprefixed fetch calls:\n${leaks.join('\n')}`)

  const worldMap = await readFile(join(REPO_ROOT, 'src/components/atlas/world/WorldMap.tsx'), 'utf8')
  assert.match(worldMap, /maplibregl\.setWorkerUrl\(absoluteApiUrl\(maplibreWorkerUrl\)\)/)
  assert.match(worldMap, /\[WORLD_BASEMAP_SOURCE_ID\]:\s*\{\s*type:\s*'geojson',\s*data:\s*absoluteApiUrl\('\/api\/atlas\/world\/basemap'\)\s*\}/)
  assert.match(worldMap, /transformRequest:\s*\(url\)\s*=>\s*\(\{\s*url:\s*absoluteApiUrl\(url\)\s*\}\)/)
})
