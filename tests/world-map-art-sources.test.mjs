import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { listZipEntries, readZipEntry } from '../server/archive.mjs'
import {
  loadNaturalEarthLakes,
  loadNaturalEarthLand,
  loadNaturalEarthRivers,
  verifyPinnedFile,
  verifyReviewedArtFile,
} from '../server/atlas/world/world-map-art-inputs.mjs'
import { WORLD_MAP_ART_REQUIRED_SOURCE_IDS } from '../server/atlas/world/world-map-art-schema.mjs'

const manifest = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/sources.json', import.meta.url), 'utf8'))
const sourceNote = await readFile(new URL('../reviewed-sources/map-art/SOURCE.txt', import.meta.url), 'utf8')

test('the selected offline relief and bathymetry releases keep pinned URLs, hashes, source artifacts, and honest rights', () => {
  assert.equal(manifest.schemaVersion, 1)
  assert.deepEqual(
    manifest.sources.map((source) => source.id),
    ['resolve-ecoregions', 'hyde-landuse', 'hyde-population', 'etopo-2022', 'natural-earth-land', 'natural-earth-lakes', 'natural-earth-bathymetry', 'natural-earth-rivers'],
  )
  assert.deepEqual(
    [...manifest.sources.map((source) => source.id).filter((id) => id !== 'hyde-population'), 'map-art-assets'],
    [...WORLD_MAP_ART_REQUIRED_SOURCE_IDS],
  )
  const resolve = manifest.sources.find((source) => source.id === 'resolve-ecoregions')
  assert.equal(resolve.asset.bytes, 149_248_653)
  assert.equal(resolve.asset.sha256, 'be36d6209e443038d02e309f0447c6e7f2a62f5fe60c605ffe90d064952f2a60')
  assert.deepEqual(resolve.asset.requiredMembers, ['Ecoregions2017.shp', 'Ecoregions2017.shx', 'Ecoregions2017.dbf', 'Ecoregions2017.prj'])

  const hyde = manifest.sources.find((source) => source.id === 'hyde-landuse')
  assert.equal(hyde.assets.length, 12)
  assert.deepEqual(hyde.assets.map((asset) => asset.internalYear), [-9999, -4999, -2999, -999, 0, 500, 1000, 1500, 1700, 1850, 1950, 2023])
  assert.deepEqual(hyde.requiredMemberTemplates, [
    'cropland{yearToken}.asc', 'grazing{yearToken}.asc', 'pasture{yearToken}.asc', 'rangeland{yearToken}.asc',
    'ir_rice{yearToken}.asc', 'rf_rice{yearToken}.asc', 'ir_norice{yearToken}.asc', 'rf_norice{yearToken}.asc',
  ])
  for (const asset of hyde.assets) {
    assert.match(asset.sha256, /^[0-9a-f]{64}$/)
    assert.ok(asset.bytes > 1_000_000)
    assert.equal(asset.name, `${asset.yearToken}_lu.zip`)
  }
  const population = manifest.sources.find((source) => source.id === 'hyde-population')
  assert.equal(population.assets.length, 12)
  assert.deepEqual(population.assets.map((asset) => asset.internalYear), hyde.assets.map((asset) => asset.internalYear))
  for (const asset of population.assets) {
    assert.equal(asset.name, `${asset.yearToken}_pop.zip`)
    assert.equal(asset.requiredMember, `uopp_${asset.yearToken}.asc`)
    assert.match(asset.sha256, /^[0-9a-f]{64}$/)
    assert.match(asset.memberSha256, /^[0-9a-f]{64}$/)
    assert.ok(asset.memberBytes > 65_000_000)
  }
  const etopo = manifest.sources.find((source) => source.id === 'etopo-2022')
  assert.equal(etopo.version, 'v1 30 arc-second ice-surface elevation')
  assert.equal(etopo.licenseId, 'CC0-1.0')
  assert.equal(etopo.asset.bytes, 1_585_813_987)
  assert.equal(etopo.asset.sha256, '8630abc401cc6bdd30b507a68d3eb9eda5b65f5636f7199e4b1eefd476b5a9e2')
  assert.equal(etopo.asset.width, 43_200)
  assert.equal(etopo.asset.height, 21_600)
  assert.equal(etopo.asset.horizontalCrs, 'EPSG:4326')
  assert.equal(etopo.asset.verticalDatum, 'EPSG:3855')
  assert.match(etopo.doi, /10\.25921\/fd45-gt74$/)

  const land = manifest.sources.find((source) => source.id === 'natural-earth-land')
  assert.equal(land.version, '5.1.2')
  assert.equal(land.licenseId, 'Public-Domain')
  assert.equal(land.asset.bytes, 457_183)
  assert.equal(land.asset.sha256, '0b8e670cf80dce9cbebe2a193bc44ba5602758c22e1fa603980553646d7ff162')
  assert.match(land.asset.url, /naturalearth\/5[.]1[.]2\/50m\/physical\/ne_50m_land[.]zip$/)
  assert.equal(land.asset.expectedRecords, 1_420)

  const lakes = manifest.sources.find((source) => source.id === 'natural-earth-lakes')
  assert.equal(lakes.version, '5.1.2')
  assert.equal(lakes.licenseId, 'Public-Domain')
  assert.equal(lakes.asset.bytes, 252_615)
  assert.equal(lakes.asset.sha256, 'f28d42c286d96b57a17aac2cbeb432f8c65532c20063495711fbc64e24666df3')
  assert.match(lakes.asset.url, /naturalearth\/5[.]1[.]2\/50m\/physical\/ne_50m_lakes[.]zip$/)
  assert.equal(lakes.asset.expectedRecords, 412)

  const bathymetry = manifest.sources.find((source) => source.id === 'natural-earth-bathymetry')
  assert.equal(bathymetry.version, '4.1.0')
  assert.equal(bathymetry.licenseId, 'Public-Domain')
  assert.equal(bathymetry.asset.bytes, 15_577_186)
  assert.equal(bathymetry.asset.sha256, '9c5ea31402e5eb322a49f56136bfdc2732ab4e60c85720a4f83606f08088e5c2')
  assert.match(bathymetry.asset.url, /[?]versionId=WsZJun1WoaxAfCw93QlczNaQraJTtlnv$/)
  assert.deepEqual(bathymetry.asset.depthLayersMeters, [10_000, 9_000, 8_000, 7_000, 6_000, 5_000, 4_000, 3_000, 2_000, 1_000, 200, 0])

  const rivers = manifest.sources.find((source) => source.id === 'natural-earth-rivers')
  assert.equal(rivers.version, '5.1.2')
  assert.equal(rivers.licenseId, 'Public-Domain')
  assert.equal(rivers.asset.bytes, 504_454)
  assert.equal(rivers.asset.sha256, 'c607d9d7e7702827a7996fff6dc17b87a338c5ed3b52d12c402e0c9669cc7b56')
  assert.match(rivers.asset.url, /naturalearth\/5[.]1[.]2\/50m\/physical\/ne_50m_rivers_lake_centerlines[.]zip$/)
  assert.deepEqual(rivers.asset.requiredMembers, [
    'ne_50m_rivers_lake_centerlines.shp',
    'ne_50m_rivers_lake_centerlines.dbf',
    'ne_50m_rivers_lake_centerlines.prj',
    'ne_50m_rivers_lake_centerlines.shx',
  ])
  assert.equal(rivers.asset.expectedRecords, 478)
  assert.equal(rivers.asset.expectedGeometryRecords, 477)

  assert.match(sourceNote, /not navigation data/i)
  assert.match(sourceNote, /missing built-up\s+grid is an error/i)
  assert.match(sourceNote, /present-day physical geometry used as an artistic placement guide/i)
  assert.match(sourceNote, /RESOLVE polygons never define land by themselves/i)
  assert.match(sourceNote, /lakes archive is then subtracted/i)
})

test('tracked art uses a distinct local integrity pin without an invented download URL', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'memex-reviewed-art-pin-'))
  const file = path.join(directory, 'glyph.png')
  const bytes = Buffer.from('reviewed local art bytes')
  const pin = {
    id: 'reviewed-glyph',
    path: 'assets/map-art/vegetation/reviewed-glyph.png',
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
  try {
    await writeFile(file, bytes)
    assert.deepEqual(await verifyReviewedArtFile(file, pin), { bytes: bytes.length, sha256: pin.sha256 })
    await assert.rejects(verifyPinnedFile(file, pin), /MAP_ART_ASSET_PIN_INVALID:reviewed-glyph/)
    await assert.rejects(
      verifyReviewedArtFile(file, { ...pin, sha256: '0'.repeat(64) }),
      /MAP_ART_INPUT_SHA256:reviewed-glyph/,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const lakesPath = process.env.MEMEX_NATURAL_EARTH_LAKES_PATH
test('the authentic Natural Earth lakes archive matches its pin and polygon inventory', {
  skip: !lakesPath,
  timeout: 60_000,
}, async () => {
  const source = manifest.sources.find((row) => row.id === 'natural-earth-lakes')
  assert.equal((await stat(lakesPath)).size, source.asset.bytes)
  assert.equal(await sha256File(lakesPath), source.asset.sha256)
  const archive = await readFile(lakesPath)
  const memberNames = new Set(listZipEntries(archive).map((entry) => entry.name))
  for (const requiredMember of source.asset.requiredMembers) {
    assert.ok(memberNames.has(requiredMember), requiredMember)
  }
  const lakes = await loadNaturalEarthLakes(lakesPath, { expectedRecords: source.asset.expectedRecords })
  assert.equal(lakes.length, source.asset.expectedRecords)
  assert.equal(lakes.every((feature) => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon'), true)
})

const hydePopulationRoot = process.env.MEMEX_HYDE_POPULATION_ROOT
test('the authentic HYDE population archives contain exact global built-up grids', {
  skip: !hydePopulationRoot,
  timeout: 120_000,
}, async () => {
  const source = manifest.sources.find((row) => row.id === 'hyde-population')
  for (const asset of source.assets) {
    const archivePath = path.join(hydePopulationRoot, asset.name)
    assert.equal((await stat(archivePath)).size, asset.bytes)
    assert.equal(await sha256File(archivePath), asset.sha256)
    const archive = await readFile(archivePath)
    const entries = listZipEntries(archive)
    assert.equal(entries.length, 5)
    assert.deepEqual(
      entries.map((entry) => entry.name).sort(),
      ['popc', 'popd', 'rurc', 'uopp', 'urbc'].map((prefix) => `${prefix}_${asset.yearToken}.asc`).sort(),
    )
    const member = readZipEntry(archive, entries.find((entry) => entry.name === asset.requiredMember))
    assert.equal(member.length, asset.memberBytes)
    assert.equal(createHash('sha256').update(member).digest('hex'), asset.memberSha256)
    assert.match(member.subarray(0, 256).toString('ascii'), /ncols\s+4320[\s\S]*nrows\s+2160[\s\S]*cellsize\s+0\.0833333[\s\S]*NODATA_value\s+-9999\.0/i)
  }
})

const bathymetryPath = process.env.MEMEX_NATURAL_EARTH_BATHYMETRY_PATH
test('the authentic Natural Earth archive matches its exact pin and all twelve depth bands', {
  skip: !bathymetryPath,
  timeout: 60_000,
}, async () => {
  const source = manifest.sources.find((row) => row.id === 'natural-earth-bathymetry')
  assert.equal((await stat(bathymetryPath)).size, source.asset.bytes)
  assert.equal(await sha256File(bathymetryPath), source.asset.sha256)
  const archive = await readFile(bathymetryPath)
  const entries = listZipEntries(archive)
  assert.equal(entries.length, 84)
  for (const depth of source.asset.depthLayersMeters) {
    const code = depth === 10_000 ? 'A_10000'
      : depth === 9_000 ? 'B_9000'
        : depth === 8_000 ? 'C_8000'
          : depth === 7_000 ? 'D_7000'
            : depth === 6_000 ? 'E_6000'
              : depth === 5_000 ? 'F_5000'
                : depth === 4_000 ? 'G_4000'
                  : depth === 3_000 ? 'H_3000'
                    : depth === 2_000 ? 'I_2000'
                      : depth === 1_000 ? 'J_1000'
                        : depth === 200 ? 'K_200' : 'L_0'
    const prefix = `ne_10m_bathymetry_${code}`
    const names = new Set(entries.filter((entry) => entry.name.startsWith(prefix)).map((entry) => entry.name))
    for (const extension of ['shp', 'shx', 'dbf', 'prj', 'cpg', 'README.html', 'VERSION.txt']) {
      assert.ok(names.has(`${prefix}.${extension}`), `${prefix}.${extension}`)
    }
    const versionEntry = entries.find((entry) => entry.name === `${prefix}.VERSION.txt`)
    assert.equal(readZipEntry(archive, versionEntry).toString('utf8').trim(), source.version)
  }
})

const landPath = process.env.MEMEX_NATURAL_EARTH_LAND_PATH
test('the authentic Natural Earth land archive matches its pin and polygon inventory', {
  skip: !landPath,
  timeout: 60_000,
}, async () => {
  const source = manifest.sources.find((row) => row.id === 'natural-earth-land')
  assert.equal((await stat(landPath)).size, source.asset.bytes)
  assert.equal(await sha256File(landPath), source.asset.sha256)
  const archive = await readFile(landPath)
  const memberNames = new Set(listZipEntries(archive).map((entry) => entry.name))
  for (const requiredMember of source.asset.requiredMembers) {
    assert.ok(memberNames.has(requiredMember), requiredMember)
  }
  const land = await loadNaturalEarthLand(landPath, { expectedRecords: source.asset.expectedRecords })
  assert.equal(land.length, source.asset.expectedRecords)
  assert.equal(land.every((feature) => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon'), true)
})

const riversPath = process.env.MEMEX_NATURAL_EARTH_RIVERS_PATH
test('the authentic Natural Earth river archive matches its pin and reviewed record inventory', {
  skip: !riversPath,
  timeout: 60_000,
}, async () => {
  const source = manifest.sources.find((row) => row.id === 'natural-earth-rivers')
  assert.equal((await stat(riversPath)).size, source.asset.bytes)
  assert.equal(await sha256File(riversPath), source.asset.sha256)
  const archive = await readFile(riversPath)
  const memberNames = new Set(listZipEntries(archive).map((entry) => entry.name))
  for (const requiredMember of source.asset.requiredMembers) {
    assert.ok(memberNames.has(requiredMember), requiredMember)
  }
  const rivers = await loadNaturalEarthRivers(riversPath, {
    expectedRecords: source.asset.expectedRecords,
    expectedGeometryRecords: source.asset.expectedGeometryRecords,
  })
  assert.equal(rivers.length, source.asset.expectedGeometryRecords)
  assert.equal(new Set(rivers.map((river) => river.id)).size, rivers.length)
  assert.equal(rivers.every((river) => river.parts.length > 0 && river.parts.every((part) => part.length >= 2)), true)
})

async function sha256File(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}
