// MapLibre 5.24.1 year-sync race fix (WorldMap.tsx refreshYearVectorSources + StudyApplication.tsx
// resolveShowOnMapRoute): verifies that opening an era-bearing source never stamps a stale
// atlasYear onto the route, initial mount skips redundant setTiles(), year changes refresh all
// 6 year-aware vector sources AND clear their tile managers (aborting in-flight "loading" tiles
// so MapLibre's TileManager._reloadTile bug cannot replay cached PBFs), and grain/offset changes
// only touch exact-date layers.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

const tsModuleUrl = import.meta.resolve('typescript')

// Lightweight test loader that transpiles .tsx/.ts via the installed TypeScript compiler and
// stubs Vite-only asset/CSS/MapLibre CSP imports so we can execute the real exported helpers
// directly from WorldMap.tsx and StudyApplication.tsx under Node.
const tsxLoader = `
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from ${JSON.stringify(tsModuleUrl)}

const STUB_PREFIX = 'data:text/javascript,'
function stub(source) {
  return { url: STUB_PREFIX + encodeURIComponent(source), shortCircuit: true }
}

function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.css')) return stub('export default {}')
  if (specifier.endsWith('?url') || /\\.(?:png|svg|webp|jpg|jpeg|woff2?)(?:\\?.*)?$/i.test(specifier)) {
    return stub('export default "/stub-asset"')
  }
  if (specifier === 'maplibre-gl/dist/maplibre-gl-csp') {
    return stub('export default { setWorkerUrl() {}, addProtocol() {} }')
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: decodeURIComponent(url.slice(STUB_PREFIX.length)), shortCircuit: true }
  }
  if (url.endsWith('.tsx') || url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(raw, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(tsxLoader), import.meta.url)

const {
  attachJourneyGeoJsonTileFlush,
  flushStaleGeoJsonSourceTiles,
  refreshYearVectorSources,
} = await import('../src/components/atlas/world/WorldMap.tsx')
const { resolveShowOnMapRoute } = await import('../src/StudyApplication.tsx')

const SIX_YEAR_SOURCE_IDS = [
  'world-land-use',
  'world-territories',
  'world-settlements',
  'world-activity',
  'world-landmarks',
  'world-periodlanduse',
]

function makeFakeMap({ styleMode = 'tileManagers', inFlightTileStates = {} } = {}) {
  const sources = new Map()
  const tileManagers = {}
  const sourceCaches = {}
  const calls = {
    setTiles: [],
    clearTiles: [],
    clearSource: [],
    abortedTiles: [],
  }

  for (const id of SIX_YEAR_SOURCE_IDS) {
    const source = {
      id,
      tiles: [`http://127.0.0.1/api/atlas/world/tiles/${id}/{z}/{x}/{y}.pbf?year=1800`],
      setTiles(nextTiles) {
        calls.setTiles.push({ id, nextTiles: [...nextTiles] })
      },
    }
    sources.set(id, source)

    const states = inFlightTileStates[id] ?? []
    const tiles = states.map((state, index) => ({
      id: `${id}:tile-${index}`,
      state,
      aborted: false,
      abortController: state === 'loading' || state === 'reloading'
        ? {
            abort() {
              calls.abortedTiles.push(`${id}:tile-${index}`)
            },
          }
        : undefined,
    }))

    const manager = {
      _inViewTiles: {
        getAllTiles: () => tiles,
      },
      clearTiles() {
        calls.clearTiles.push(id)
      },
      _tiles: tiles,
    }
    if (styleMode === 'tileManagers') tileManagers[id] = manager
    if (styleMode === 'sourceCaches') sourceCaches[id] = manager
  }

  const map = {
    getSource: (id) => sources.get(id),
    style: styleMode === 'clearSourceOnly'
      ? {
          _clearSource(id) {
            calls.clearSource.push(id)
          },
        }
      : styleMode === 'none'
        ? undefined
        : { tileManagers, sourceCaches },
  }

  return { map, sources, tileManagers, sourceCaches, calls }
}

test('resolveShowOnMapRoute omits stale atlasYear for entity, passage, and note sources', () => {
  // Opening Phanes (528 BCE) after browsing 1800 CE must leave year undefined so AtlasWorkspace
  // resolves the entity era before booting the map on Ottoman Empire tiles.
  const entityRoute = resolveShowOnMapRoute({ kind: 'entity', entityId: 'an-egyptian-princess:person:phanes' }, 1800)
  assert.equal(entityRoute.view, 'atlas')
  assert.equal(entityRoute.year, undefined)

  const passageRoute = resolveShowOnMapRoute({ kind: 'passage', corpusId: 'historical-literature', address: 'historical-literature:prose:an-egyptian-princess/b1/c1/u1' }, 1750)
  assert.equal(passageRoute.year, undefined)

  const noteRoute = resolveShowOnMapRoute({ kind: 'note', noteId: 'note-1' }, 1800, { stop: 2 })
  assert.equal(noteRoute.year, undefined)
  assert.equal(noteRoute.stop, 2)

  // Explicit caller year overrides even for era-bearing sources.
  const explicitRoute = resolveShowOnMapRoute({ kind: 'entity', entityId: 'an-egyptian-princess:person:phanes' }, 1800, { year: -527 })
  assert.equal(explicitRoute.year, -527)

  // Sources without their own era (search results, folder) keep the current atlas year.
  assert.equal(resolveShowOnMapRoute({ kind: 'search', query: 'Memphis' }, 1750).year, 1750)
  assert.equal(resolveShowOnMapRoute({ kind: 'folder', folderId: 'folder-1' }, 1750).year, 1750)
})

test('refreshYearVectorSources skips redundant setTiles() on initial mount when time matches buildBaseStyle', () => {
  const { map, calls } = makeFakeMap()
  const initial = { year: -527, grain: 'year', offsetMs: 0 }

  const result = refreshYearVectorSources(map, initial, initial)
  assert.deepEqual(result, { updatedSourceIds: [], clearedSourceIds: [], abortedTileCount: 0 })
  assert.equal(calls.setTiles.length, 0)
  assert.equal(calls.clearTiles.length, 0)
})

test('refreshYearVectorSources updates all 6 year sources, syncs source.tiles, aborts in-flight loading tiles, and clears MapLibre tileManagers', () => {
  const { map, sources, tileManagers, calls } = makeFakeMap({
    styleMode: 'tileManagers',
    inFlightTileStates: {
      'world-territories': ['loading', 'loaded'],
      'world-settlements': ['reloading'],
    },
  })

  const result = refreshYearVectorSources(
    map,
    { year: -527, grain: 'year', offsetMs: 0 },
    { year: 1800, grain: 'year', offsetMs: 0 },
  )

  assert.deepEqual(result.updatedSourceIds, SIX_YEAR_SOURCE_IDS)
  assert.deepEqual(result.clearedSourceIds, SIX_YEAR_SOURCE_IDS)
  assert.equal(result.abortedTileCount, 2)

  // Every setTiles call receives the new 528 BCE (-527) tile URL, never 1800.
  assert.equal(calls.setTiles.length, 6)
  for (const call of calls.setTiles) {
    assert.equal(call.nextTiles.length, 1)
    assert.match(call.nextTiles[0], /[?&]year=-527(?:&|$)/)
    // source.tiles is updated immediately to defeat MapLibre's 1-frame frameAsync gap.
    assert.deepEqual(sources.get(call.id).tiles, call.nextTiles)
  }

  // In-flight "loading" and "reloading" tiles were explicitly aborted before clearTiles().
  assert.deepEqual(calls.abortedTiles, ['world-territories:tile-0', 'world-settlements:tile-0'])
  assert.equal(tileManagers['world-territories']._tiles[0].aborted, true)
  assert.equal(tileManagers['world-territories']._tiles[1].aborted, false)
  assert.deepEqual(calls.clearTiles, SIX_YEAR_SOURCE_IDS)
})

test('refreshYearVectorSources falls back cleanly to sourceCaches, style._clearSource, or missing style without throwing', () => {
  const viaCaches = makeFakeMap({ styleMode: 'sourceCaches' })
  const res1 = refreshYearVectorSources(viaCaches.map, { year: -527, grain: 'year', offsetMs: 0 }, { year: 1800, grain: 'year', offsetMs: 0 })
  assert.deepEqual(res1.clearedSourceIds, SIX_YEAR_SOURCE_IDS)

  const viaClearSource = makeFakeMap({ styleMode: 'clearSourceOnly' })
  const res2 = refreshYearVectorSources(viaClearSource.map, { year: -527, grain: 'year', offsetMs: 0 }, { year: 1800, grain: 'year', offsetMs: 0 })
  assert.deepEqual(res2.clearedSourceIds, SIX_YEAR_SOURCE_IDS)
  assert.deepEqual(viaClearSource.calls.clearSource, SIX_YEAR_SOURCE_IDS)

  const noStyle = makeFakeMap({ styleMode: 'none' })
  const res3 = refreshYearVectorSources(noStyle.map, { year: -527, grain: 'year', offsetMs: 0 }, { year: 1800, grain: 'year', offsetMs: 0 })
  assert.deepEqual(res3.updatedSourceIds, SIX_YEAR_SOURCE_IDS)
  assert.deepEqual(res3.clearedSourceIds, [])
})

test('refreshYearVectorSources only refreshes exact-date sources when only grain or offsetMs changes', () => {
  const { map, calls } = makeFakeMap()
  const result = refreshYearVectorSources(
    map,
    { year: 1325, grain: 'day', offsetMs: 86_400_000 },
    { year: 1325, grain: 'year', offsetMs: 0 },
  )

  assert.deepEqual(result.updatedSourceIds, ['world-settlements', 'world-landmarks'])
  assert.deepEqual(result.clearedSourceIds, ['world-settlements', 'world-landmarks'])
  for (const call of calls.setTiles) {
    assert.match(call.nextTiles[0], /year=1325&grain=day&offset=86400000/)
  }
})

test('MapLibre 5.24.1 runtime exposes tileManagers.clearTiles and WorldMap gates year sync on styleReady', () => {
  const maplibreCsp = readFileSync(new URL('../node_modules/maplibre-gl/dist/maplibre-gl-csp.js', import.meta.url), 'utf8')
  assert.ok(maplibreCsp.includes('this.tileManagers={}'), 'MapLibre 5.24.1 Style defines tileManagers')
  assert.ok(maplibreCsp.includes('clearTiles(){'), 'MapLibre 5.24.1 TileManager defines clearTiles()')
  assert.ok(maplibreCsp.includes('this._inViewTiles.getAllTiles()'), 'MapLibre 5.24.1 TileManager exposes _inViewTiles.getAllTiles()')

  const worldMapSource = readFileSync(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')
  assert.match(worldMapSource, /if \(!styleReady \|\| !map\) return[\s\S]{0,200}refreshYearVectorSources\(/)
  assert.ok(worldMapSource.includes('suppressPreviewPopup?: boolean'))
  assert.ok(worldMapSource.includes('!suppressPreviewPopup && popup && popupXY && popupPlaced'))

  // Cold-arrival camera jump runs before journey tier sync, listens to zoom/zoomend/moveend,
  // skips stale-tier setSourceData, and attaches GeoJSON stale-tile flush on the 3 journey sources.
  const cameraIdx = worldMapSource.indexOf('appliedCameraNonce.current = cameraRequest.nonce')
  const journeySyncIdx = worldMapSource.indexOf("setSourceData(map, 'journey-markers'")
  assert.ok(cameraIdx > 0 && journeySyncIdx > cameraIdx, 'cameraRequest effect runs before journey source sync')
  assert.match(worldMapSource, /map\.on\('zoomend', followZoom\)/)
  assert.match(worldMapSource, /map\.on\('moveend', followZoom\)/)
  assert.match(worldMapSource, /const actualTier = journeyTierZoom\(map\.getZoom\(\)\)/)
  assert.match(worldMapSource, /attachJourneyGeoJsonTileFlush\(/)
})

test('flushStaleGeoJsonSourceTiles and attachJourneyGeoJsonTileFlush clear racing in-flight journey tiles without flickering settled tiles', () => {
  const listeners = new Map()
  const aborted = []
  const cleared = []

  const makeGeoJsonSource = (id, { updating = false, pending = false } = {}) => {
    const source = {
      id,
      _isUpdatingWorker: updating,
      _hasPendingWorkerUpdate: () => pending,
      on(type, fn) {
        listeners.set(`${id}:${type}`, fn)
      },
      off(type, fn) {
        if (listeners.get(`${id}:${type}`) === fn) listeners.delete(`${id}:${type}`)
      },
    }
    return source
  }

  const makeTile = (label, state, withAbort = false) => ({
    label,
    state,
    aborted: false,
    abortController: withAbort ? { abort() { aborted.push(label) } } : undefined,
  })

  const markersTiles = [makeTile('north-7/76/51', 'loading', true), makeTile('south-7/76/52', 'loaded', false)]
  const linesTiles = [makeTile('lines-7/76/51', 'loaded', false)]
  const arrowsTiles = [makeTile('arrows-7/76/51', 'reloading', true)]

  const sources = new Map([
    ['journey-markers', makeGeoJsonSource('journey-markers')],
    ['journey-lines', makeGeoJsonSource('journey-lines')],
    ['journey-arrows', makeGeoJsonSource('journey-arrows')],
  ])

  const tileManagers = {
    'journey-markers': { _inViewTiles: { getAllTiles: () => markersTiles }, clearTiles() { cleared.push('journey-markers') } },
    'journey-lines': { _inViewTiles: { getAllTiles: () => linesTiles }, clearTiles() { cleared.push('journey-lines') } },
    'journey-arrows': { _inViewTiles: { getAllTiles: () => arrowsTiles }, clearTiles() { cleared.push('journey-arrows') } },
  }

  const map = { getSource: (id) => sources.get(id), style: { tileManagers } }
  const detach = attachJourneyGeoJsonTileFlush(map)

  // Non-content metadata events never clear tiles.
  listeners.get('journey-markers:data')({ sourceDataType: 'metadata' })
  assert.deepEqual(cleared, [])

  // While a newer worker update is still pending, skip premature flush.
  sources.get('journey-markers')._hasPendingWorkerUpdate = () => true
  listeners.get('journey-markers:data')({ sourceDataType: 'content' })
  assert.deepEqual(cleared, [])
  sources.get('journey-markers')._hasPendingWorkerUpdate = () => false

  // When the final worker update lands while a tile is still loading (cold-arrival tier race),
  // abort in-flight controllers, mark all discarded tiles aborted, and clear tileManager!
  listeners.get('journey-markers:data')({ sourceDataType: 'content' })
  assert.deepEqual(cleared, ['journey-markers'])
  assert.deepEqual(aborted, ['north-7/76/51'])
  assert.equal(markersTiles[0].aborted, true)
  assert.equal(markersTiles[1].aborted, true)

  // Settled 'loaded' tiles with no in-flight controller skip clearing so steady updates stay flicker-free.
  listeners.get('journey-lines:data')({ sourceDataType: 'content' })
  assert.deepEqual(cleared, ['journey-markers'])

  // Reloading tiles on journey-arrows also clear cleanly.
  listeners.get('journey-arrows:data')({ sourceDataType: 'content' })
  assert.deepEqual(cleared, ['journey-markers', 'journey-arrows'])
  assert.deepEqual(aborted, ['north-7/76/51', 'arrows-7/76/51'])

  // Explicit force option works even on settled tiles when needed.
  const forced = flushStaleGeoJsonSourceTiles(map, 'journey-lines', { force: true })
  assert.equal(forced.cleared, true)
  assert.deepEqual(cleared, ['journey-markers', 'journey-arrows', 'journey-lines'])

  detach()
  assert.equal(listeners.size, 0, 'detach removes all data listeners')
})
