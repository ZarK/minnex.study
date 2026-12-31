import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BACKGROUND_MAP_CATALOG_VERSION,
  BACKGROUND_MAP_SOURCES,
  TRUSTED_BACKGROUND_MAP_HOSTS,
  buildBackgroundMapTileUrl,
  findBackgroundMapSource,
  validateTileCoordinate,
  webMercatorTileBounds,
} from '../server/atlas/background-map-sources.mjs'

const EXPECTED_SOURCE_IDS = [
  'esa-worldcereal-crops-2021',
  'esa-worldcover-2021',
  'isric-soilgrids-ph',
  'mapterhorn-terrain',
  'nasa-blue-marble',
  'nasa-blue-marble-relief',
  'nasa-croplands-2000',
  'nasa-landsat-weld-true-color',
  'nasa-merra2-precipitation',
  'nasa-merra2-temperature',
  'nasa-modis-land-cover',
  'nasa-modis-ndvi',
  'nasa-smap-root-zone-soil-moisture',
]

function assertDeepFrozen(value) {
  if (!value || typeof value !== 'object') return
  assert.ok(Object.isFrozen(value))
  for (const child of Object.values(value)) assertDeepFrozen(child)
}

test('publishes a versioned, immutable catalog with explicit rights and online/offline behavior', () => {
  assert.match(BACKGROUND_MAP_CATALOG_VERSION, /^\d{4}-\d{2}-\d{2}\.\d+$/)
  assert.deepEqual(BACKGROUND_MAP_SOURCES.map((source) => source.id).sort(), EXPECTED_SOURCE_IDS)
  assert.equal(new Set(BACKGROUND_MAP_SOURCES.map((source) => source.id)).size, BACKGROUND_MAP_SOURCES.length)
  assertDeepFrozen(BACKGROUND_MAP_SOURCES)

  for (const source of BACKGROUND_MAP_SOURCES) {
    assert.ok(['raster', 'raster-dem'].includes(source.type))
    assert.ok(Number.isInteger(source.tileSize) && source.tileSize > 0)
    assert.ok(Number.isInteger(source.minZoom) && Number.isInteger(source.maxZoom))
    assert.ok(source.minZoom >= 0 && source.maxZoom >= source.minZoom)
    assert.ok(source.version.length > 0)
    assert.ok(source.attribution.length > 0)
    assert.match(source.licenseUrl, /^https:\/\//)
    assert.match(source.sourceUrl, /^https:\/\//)
    assert.equal(source.online.supported, true)
    assert.equal(source.offline.supported, true)
    assert.ok(source.temporal.cadence.length > 0)
    assert.ok(source.temporal.description.length > 0)
  }

  assert.deepEqual(TRUSTED_BACKGROUND_MAP_HOSTS, [
    'gibs.earthdata.nasa.gov',
    'tiles.mapterhorn.com',
    'maps.isric.org',
    'wmts.terrascope.be',
  ])
})

test('records source-native sizes, zoom ceilings, and honest temporal cadence', () => {
  const terrain = findBackgroundMapSource('mapterhorn-terrain')
  assert.equal(terrain.type, 'raster-dem')
  assert.equal(terrain.encoding, 'terrarium')
  assert.equal(terrain.tileSize, 512)
  assert.equal(terrain.maxZoom, 12)
  assert.match(terrain.coverage.world, /zoom 12/)
  assert.match(terrain.coverage.detail, /stops at zoom 12/)

  assert.equal(findBackgroundMapSource('nasa-blue-marble').maxZoom, 8)
  assert.equal(findBackgroundMapSource('nasa-croplands-2000').temporal.nominalDate, '2000')
  assert.equal(findBackgroundMapSource('nasa-modis-land-cover').temporal.cadence, 'annual')
  assert.equal(findBackgroundMapSource('nasa-modis-ndvi').temporal.cadence, 'monthly')
  assert.equal(findBackgroundMapSource('nasa-smap-root-zone-soil-moisture').temporal.cadence, 'daily')
  assert.equal(findBackgroundMapSource('isric-soilgrids-ph').licenseId, 'CC-BY-4.0')
  assert.equal(findBackgroundMapSource('not-a-source'), undefined)
})

test('strict tile validation accepts only source-bounded XYZ integers', () => {
  assert.deepEqual(validateTileCoordinate('mapterhorn-terrain', { z: 12, x: 4_095, y: 4_095 }), {
    z: 12,
    x: 4_095,
    y: 4_095,
  })
  assert.ok(Object.isFrozen(validateTileCoordinate('nasa-blue-marble', { z: 0, x: 0, y: 0 })))

  assert.throws(() => validateTileCoordinate('missing', { z: 0, x: 0, y: 0 }), /Unknown background map source/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 9, x: 0, y: 0 }), /between 0 and 8/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 2, x: 4, y: 0 }), /between 0 and 3/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 2, x: -1, y: 0 }), /between 0 and 3/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 2, x: 1.5, y: 0 }), /must be an integer/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: '2', x: 1, y: 0 }), /must be an integer/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 2, x: 1 }), /missing y/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', { z: 2, x: 1, y: 0, url: 'https://example.test' }), /unsupported field/)
  assert.throws(() => validateTileCoordinate('nasa-blue-marble', Object.create({ z: 0, x: 0, y: 0 })), /plain object/)
})

test('constructs only allowlisted XYZ and NASA GIBS URLs with WMTS row-column order', () => {
  assert.equal(
    buildBackgroundMapTileUrl('mapterhorn-terrain', { z: 3, x: 4, y: 2 }),
    'https://tiles.mapterhorn.com/3/4/2.webp',
  )
  assert.equal(
    buildBackgroundMapTileUrl('nasa-blue-marble', { z: 3, x: 4, y: 2 }),
    'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/default/GoogleMapsCompatible_Level8/3/2/4.jpeg',
  )
  assert.equal(
    buildBackgroundMapTileUrl('nasa-modis-land-cover', { z: 4, x: 3, y: 6, date: '2020-01-01' }),
    'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual/default/2020-01-01/GoogleMapsCompatible_Level8/4/6/3.png',
  )
  assert.match(
    buildBackgroundMapTileUrl('nasa-modis-land-cover', { z: 0, x: 0, y: 0 }),
    /\/2024-01-01\//,
  )

  for (const source of BACKGROUND_MAP_SOURCES) {
    const url = new URL(buildBackgroundMapTileUrl(source.id, { z: 0, x: 0, y: 0 }))
    assert.equal(url.protocol, 'https:')
    assert.ok(TRUSTED_BACKGROUND_MAP_HOSTS.includes(url.hostname))
    assert.equal(url.username, '')
    assert.equal(url.password, '')
    assert.equal(url.port, '')
  }
})

test('date-aware sources enforce real calendar dates, cadence, and pinned ranges', () => {
  assert.match(
    buildBackgroundMapTileUrl('nasa-modis-ndvi', { z: 0, x: 0, y: 0, date: '2000-03-01' }),
    /\/2000-03-01\//,
  )
  assert.match(
    buildBackgroundMapTileUrl('nasa-smap-root-zone-soil-moisture', { z: 0, x: 0, y: 0, date: '2020-02-29' }),
    /\/2020-02-29\//,
  )

  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-blue-marble', { z: 0, x: 0, y: 0, date: '2020-01-01' }),
    /does not accept a tile date/,
  )
  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-modis-land-cover', { z: 0, x: 0, y: 0, date: '2020-02-01' }),
    /must be January 1/,
  )
  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-modis-ndvi', { z: 0, x: 0, y: 0, date: '2020-02-02' }),
    /first day of a month/,
  )
  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-modis-ndvi', { z: 0, x: 0, y: 0, date: '2020-02-30' }),
    /not a calendar date/,
  )
  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-modis-ndvi', { z: 0, x: 0, y: 0, date: '1999-01-01' }),
    /must be between/,
  )
  assert.throws(
    () => buildBackgroundMapTileUrl('nasa-modis-ndvi', { z: 0, x: 0, y: 0, date: '2020-01-01/../../evil' }),
    /YYYY-MM-DD/,
  )
})

test('rejects caller attempts to substitute an endpoint, layer, or URL', () => {
  for (const extra of [
    { url: 'https://example.test/{z}/{x}/{y}' },
    { endpoint: 'https://example.test' },
    { layer: 'Anything' },
  ]) {
    assert.throws(
      () => buildBackgroundMapTileUrl('nasa-blue-marble', { z: 0, x: 0, y: 0, ...extra }),
      /unsupported field/,
    )
  }

  const requestWithSymbol = { z: 0, x: 0, y: 0 }
  requestWithSymbol[Symbol('url')] = 'https://example.test'
  assert.throws(() => buildBackgroundMapTileUrl('nasa-blue-marble', requestWithSymbol), /unsupported field/)
  assert.throws(
    () => buildBackgroundMapTileUrl('https://example.test/tiles', { z: 0, x: 0, y: 0 }),
    /Unknown background map source/,
  )
})

test('computes Web Mercator WMS bounds and fixes every SoilGrids parameter', () => {
  const world = webMercatorTileBounds('isric-soilgrids-ph', { z: 0, x: 0, y: 0 })
  assert.ok(Math.abs(world.minX + 20_037_508.342789244) < 1e-6)
  assert.ok(Math.abs(world.minY + 20_037_508.342789244) < 1e-6)
  assert.ok(Math.abs(world.maxX - 20_037_508.342789244) < 1e-6)
  assert.ok(Math.abs(world.maxY - 20_037_508.342789244) < 1e-6)

  const northEast = webMercatorTileBounds('isric-soilgrids-ph', { z: 1, x: 1, y: 0 })
  assert.ok(Math.abs(northEast.minX) < 1e-6)
  assert.ok(Math.abs(northEast.minY) < 1e-6)
  assert.ok(Math.abs(northEast.maxX - 20_037_508.342789244) < 1e-6)
  assert.ok(Math.abs(northEast.maxY - 20_037_508.342789244) < 1e-6)

  const url = new URL(buildBackgroundMapTileUrl('isric-soilgrids-ph', { z: 1, x: 1, y: 0 }))
  assert.equal(url.origin, 'https://maps.isric.org')
  assert.equal(url.pathname, '/mapserv')
  assert.equal(url.searchParams.get('map'), '/map/phh2o.map')
  assert.equal(url.searchParams.get('SERVICE'), 'WMS')
  assert.equal(url.searchParams.get('VERSION'), '1.3.0')
  assert.equal(url.searchParams.get('REQUEST'), 'GetMap')
  assert.equal(url.searchParams.get('LAYERS'), 'phh2o_0-5cm_mean')
  assert.equal(url.searchParams.get('STYLES'), '')
  assert.equal(url.searchParams.get('CRS'), 'EPSG:3857')
  assert.equal(url.searchParams.get('WIDTH'), '256')
  assert.equal(url.searchParams.get('HEIGHT'), '256')
  assert.equal(url.searchParams.get('FORMAT'), 'image/png')
  assert.equal(url.searchParams.get('TRANSPARENT'), 'TRUE')

  const bbox = url.searchParams.get('BBOX').split(',').map(Number)
  assert.equal(bbox.length, 4)
  assert.ok(Math.abs(bbox[0]) < 1e-6)
  assert.ok(Math.abs(bbox[1]) < 1e-6)
  assert.ok(Math.abs(bbox[2] - 20_037_508.342789244) < 1e-5)
  assert.ok(Math.abs(bbox[3] - 20_037_508.342789244) < 1e-5)
})

test('constructs fixed Terrascope WMTS requests for WorldCover and WorldCereal', () => {
  for (const sourceId of ['esa-worldcover-2021', 'esa-worldcereal-crops-2021']) {
    const url = new URL(buildBackgroundMapTileUrl(sourceId, { z: 4, x: 9, y: 6 }))
    assert.equal(url.origin, 'https://wmts.terrascope.be')
    assert.equal(url.searchParams.get('SERVICE'), 'WMTS')
    assert.equal(url.searchParams.get('REQUEST'), 'GetTile')
    assert.equal(url.searchParams.get('TILEMATRIXSET'), 'EPSG:3857')
    assert.equal(url.searchParams.get('TILEMATRIX'), '4')
    assert.equal(url.searchParams.get('TILEROW'), '6')
    assert.equal(url.searchParams.get('TILECOL'), '9')
    assert.equal(url.searchParams.get('TIME'), '2021-01-01')
  }
})
