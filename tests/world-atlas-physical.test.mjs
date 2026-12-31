// The world map's physical ground (server/atlas/atlas-service.mjs worldPhysical):
// converter unit tests pin GeoJSON shape and the no-admin-identity rule with synthetic
// shapefile bytes; an authentic-gated test reads the pinned Natural Earth archives
// through ResourceStore. Uninstalled or broken resources yield an honest absence,
// and the parse is memoized per installed source version.

import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { buildDbfFile, buildShpFile, polyContent, storedZip } from './fixtures/natural-earth-zip.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

function lakesZip() {
  const outer = [[10, 10], [10, 14], [14, 14], [14, 10], [10, 10]]
  const island = [[11, 11], [11, 12], [12, 12], [12, 11], [11, 11]]
  const shp = buildShpFile(5, [polyContent(5, [outer, island])])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 16 },
    { name: 'scalerank', type: 'N', length: 4, decimal: 0 },
  ], [
    { values: { name: 'Test Lake', scalerank: 2 } },
  ])
  return storedZip([
    ['ne_50m_lakes.shp', shp],
    ['ne_50m_lakes.dbf', dbf],
  ])
}

function riversZip() {
  const upper = [[0, 0], [1, 1], [2, 2]]
  const lower = [[2, 2], [3, 2], [4, 1]]
  const minor = [[8, 8], [9, 9]]
  const shp = buildShpFile(3, [polyContent(3, [upper, lower]), polyContent(3, [minor])])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 16 },
    { name: 'scalerank', type: 'N', length: 4, decimal: 0 },
  ], [
    { values: { name: 'Great River', scalerank: 4 } },
    // No usable rank: the service must fall back to minor (9), never prominent.
    { values: { name: 'Rill', scalerank: '' } },
  ])
  return storedZip([
    ['ne_50m_rivers_lake_centerlines.shp', shp],
    ['ne_50m_rivers_lake_centerlines.dbf', dbf],
  ])
}

function landZip() {
  const ring = [[-20, -10], [-20, 10], [20, 10], [20, -10], [-20, -10]]
  const shp = buildShpFile(5, [polyContent(5, [ring])])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 16 },
    { name: 'iso_a2', type: 'C', length: 2 },
    { name: 'adm0_a3', type: 'C', length: 3 },
  ], [
    { values: { name: 'Landmass', iso_a2: 'DZ', adm0_a3: 'DZA' } },
  ])
  return storedZip([
    ['ne_50m_land.shp', shp],
    ['ne_50m_land.dbf', dbf],
  ])
}

function coastlineZip() {
  const shore = [[-20, 0], [0, 0], [20, 0]]
  const shp = buildShpFile(3, [polyContent(3, [shore])])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 16 },
  ], [
    { values: { name: '' } },
  ])
  return storedZip([
    ['ne_50m_coastline.shp', shp],
    ['ne_50m_coastline.dbf', dbf],
  ])
}

function marineZip() {
  const ring = [[0, 30], [20, 30], [20, 40], [0, 40], [0, 30]]
  const shp = buildShpFile(5, [polyContent(5, [ring])])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 24 },
    { name: 'namealt', type: 'C', length: 16 },
    { name: 'featurecla', type: 'C', length: 12 },
    { name: 'scalerank', type: 'N', length: 4, decimal: 0 },
    { name: 'min_label', type: 'N', length: 4, decimal: 0 },
    { name: 'max_label', type: 'N', length: 4, decimal: 0 },
    { name: 'ne_id', type: 'N', length: 8, decimal: 0 },
  ], [
    { values: { name: 'Mediterranean Sea', namealt: '', featurecla: 'sea', scalerank: 1, min_label: 2, max_label: 8, ne_id: 11 } },
  ])
  return storedZip([
    ['ne_10m_geography_marine_polys.shp', shp],
    ['ne_10m_geography_marine_polys.dbf', dbf],
  ])
}

function installedStore(extra = {}) {
  const assets = { land: landZip(), coastline: coastlineZip(), lakes: lakesZip(), rivers: riversZip(), ...extra }
  const reads = []
  return {
    reads,
    manifest: { sourceVersion: 'v-test-1' },
    async readActiveManifest(resourceId) {
      return resourceId === 'historical-map' ? this.manifest : null
    },
    async readInstalledAsset(resourceId, assetId) {
      reads.push(`${resourceId}:${assetId}`)
      const bytes = assets[assetId]
      if (resourceId !== 'historical-map' || !bytes) throw new Error(`missing asset ${resourceId}:${assetId}`)
      return { bytes }
    },
  }
}

test('worldPhysical serves installed land, coastline, lakes, and rivers as GeoJSON with scalerank preserved', async () => {
  const service = new AtlasService(installedStore())
  const physical = await service.worldPhysical()

  assert.equal(physical.installed, true)

  assert.equal(physical.land.type, 'FeatureCollection')
  assert.equal(physical.land.features.length, 1)
  const land = physical.land.features[0]
  assert.equal(land.geometry.type, 'Polygon')
  assert.equal(land.geometry.coordinates.length, 1)
  // Admin identifiers from a country-shaped table never ride onto the landmass.
  assert.deepEqual(land.properties, { name: 'Landmass', scalerank: 9 })
  assert.equal('iso_a2' in land.properties, false)
  assert.equal('adm0_a3' in land.properties, false)
  assert.equal('colorKey' in land.properties, false)

  assert.equal(physical.coastline.type, 'FeatureCollection')
  assert.equal(physical.coastline.features.length, 1)
  assert.equal(physical.coastline.features[0].geometry.type, 'MultiLineString')

  assert.equal(physical.lakes.type, 'FeatureCollection')
  assert.equal(physical.lakes.features.length, 1)
  const lake = physical.lakes.features[0]
  assert.equal(lake.geometry.type, 'Polygon')
  // Outer ring plus the island hole survive as polygon rings.
  assert.equal(lake.geometry.coordinates.length, 2)
  assert.deepEqual(lake.properties, { name: 'Test Lake', scalerank: 2 })

  assert.equal(physical.rivers.type, 'FeatureCollection')
  assert.equal(physical.rivers.features.length, 2)
  const [great, rill] = physical.rivers.features
  assert.equal(great.geometry.type, 'MultiLineString')
  assert.equal(great.geometry.coordinates.length, 2)
  assert.deepEqual(great.properties, { name: 'Great River', scalerank: 4 })
  // A missing rank falls back to minor prominence, and never invents a name.
  assert.equal(rill.properties.scalerank, 9)

  assert.equal(physical.riverLabels.features.length, 2)
  assert.equal(physical.riverLabels.features[0].properties.name, 'Great River')
  const sourcedFjords = physical.marineLabels.features.map((feature) => feature.properties.name)
  assert.deepEqual(sourcedFjords, ['Oslofjord', 'Drøbak Sound'])
  assert.equal(physical.lakeLabels.features.length, 1)
  assert.equal(physical.lakeLabels.features[0].properties.name, 'Test Lake')

  // The credit names the real source, its public-domain terms, and the installed version,
  // in the same shape the world scene's credits carry.
  assert.equal(physical.credit.id, 'natural-earth')
  assert.match(physical.credit.attribution, /Natural Earth/)
  assert.equal(physical.credit.license, 'Public domain')
  assert.match(physical.credit.url, /^https:\/\//)
  assert.match(physical.credit.licenseUrl, /^https:\/\//)
  assert.equal(physical.credit.version, 'v-test-1')
})

test('worldPhysical serves marine names from the optional 10m asset and still labels lakes from 50m', async () => {
  const service = new AtlasService(installedStore({ marine: marineZip() }))
  const physical = await service.worldPhysical()
  assert.equal(physical.installed, true)
  assert.equal(physical.marineLabels.features.some((feature) => feature.properties.name === 'MEDITERRANEAN SEA'), true)
  assert.equal(physical.marineLabels.features.some((feature) => feature.properties.name === 'Oslofjord'), true)
  assert.equal(physical.marineLabels.features.some((feature) => feature.properties.name === 'Drøbak Sound'), true)
  assert.equal(physical.marineLabels.features[0].properties.minzoom, 2)
  assert.equal(physical.lakeLabels.features[0].properties.name, 'Test Lake')
  assert.equal(physical.riverLabels.features[0].properties.name, 'Great River')
})

test('worldPhysical memoizes per source version and re-reads after a re-install', async () => {
  const store = installedStore()
  const service = new AtlasService(store)

  await service.worldPhysical()
  await service.worldPhysical()
  assert.equal(store.reads.length, 6, 'ground assets plus optional marine and 10m-lake probes')

  store.manifest = { sourceVersion: 'v-test-2' }
  await service.worldPhysical()
  assert.equal(store.reads.length, 12, 'a new source version re-parses every physical asset')
})

test('worldPhysical reports an honest absence when the map resource is not installed', async () => {
  const service = new AtlasService({
    async readActiveManifest() { return null },
    async readInstalledAsset() { throw new Error('never called') },
  })
  const physical = await service.worldPhysical()
  assert.deepEqual(physical, {
    installed: false,
    land: { type: 'FeatureCollection', features: [] },
    coastline: { type: 'FeatureCollection', features: [] },
    lakes: { type: 'FeatureCollection', features: [] },
    rivers: { type: 'FeatureCollection', features: [] },
    marineLabels: { type: 'FeatureCollection', features: [] },
    lakeLabels: { type: 'FeatureCollection', features: [] },
    riverLabels: { type: 'FeatureCollection', features: [] },
    credit: null,
  })
})

test('worldPhysical reports an honest absence when an installed asset cannot be read', async () => {
  const service = new AtlasService({
    async readActiveManifest(resourceId) {
      return resourceId === 'historical-map' ? { sourceVersion: 'v-broken' } : null
    },
    async readInstalledAsset() { throw new Error('corrupt archive') },
  })
  const physical = await service.worldPhysical()
  assert.equal(physical.installed, false)
  assert.equal(physical.land.features.length, 0)
  assert.equal(physical.coastline.features.length, 0)
  assert.equal(physical.lakes.features.length, 0)
  assert.equal(physical.rivers.features.length, 0)
  assert.equal(physical.credit, null)
})

test('worldPhysical serves pinned installed Natural Earth land without admin identity', {
  skip: !authenticRoot,
  timeout: 180_000,
}, async () => {
  const store = new ResourceStore(authenticRoot, {
    fetchImplementation: async () => { throw new Error('Physical land tests must not use the network.') },
  })
  await store.initialize({ deferInstalledValidation: true })
  const physical = await new AtlasService(store).worldPhysical()

  assert.equal(physical.installed, true)
  assert.ok(physical.land.features.length > 100, 'installed land should be a worldwide landmass')
  assert.equal(physical.land.features[0].geometry.type, 'Polygon')
  for (const feature of physical.land.features) {
    assert.deepEqual(Object.keys(feature.properties).sort(), ['name', 'scalerank'])
    assert.equal('iso_a2' in feature.properties, false)
    assert.equal('adm0_a3' in feature.properties, false)
    assert.equal('colorKey' in feature.properties, false)
    assert.equal('continent' in feature.properties, false)
  }
  assert.ok(physical.coastline.features.length > 100, 'installed coastline should ring the land')
  assert.equal(physical.coastline.features[0].geometry.type, 'MultiLineString')
  assert.equal(physical.credit.id, 'natural-earth')
  assert.equal(physical.credit.license, 'Public domain')
  const riverNames = new Set(physical.riverLabels.features.map((feature) => feature.properties.name))
  for (const name of ['Amazonas', 'Congo', 'Yangtze', 'Mekong', 'Danube', 'Nile', 'Paraná']) {
    assert.equal(riverNames.has(name), true, name)
  }
  const marineNames = new Set(physical.marineLabels.features.map((feature) => feature.properties.name))
  if (existsSync(join(authenticRoot, 'versions')) && physical.marineLabels.features.length > 0) {
    for (const name of ['ARCTIC OCEAN', 'MEDITERRANEAN SEA', 'ADRIATIC SEA', 'SOUTH CHINA SEA']) {
      assert.equal(marineNames.has(name), true, name)
    }
    assert.equal(marineNames.has('Oslofjord'), false)
    assert.equal(marineNames.has('Mare Nostrum'), false)
  }
})
