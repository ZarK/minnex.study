import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadReviewedMapArtManifests } from '../server/atlas/world/world-map-art-inputs.mjs'
import { assertCompleteFamilyCrosswalk, MAP_ART_FAMILIES } from '../server/atlas/world/world-map-art-placement.mjs'

const crosswalk = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/family-crosswalk.json', import.meta.url), 'utf8'))
const placementModel = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/placement-model.json', import.meta.url), 'utf8'))
const manifest = JSON.parse(await readFile(new URL('../reviewed-sources/map-art/art-assets.json', import.meta.url), 'utf8'))

test('the reviewed crosswalk maps exactly fourteen RESOLVE families to tracked art families', () => {
  assert.equal(crosswalk.version, 3)
  assert.equal(assertCompleteFamilyCrosswalk(crosswalk.families), true)
  assert.deepEqual(Object.keys(crosswalk.families).sort(), [...MAP_ART_FAMILIES].sort())
  assert.deepEqual(
    Object.values(crosswalk.families).map((entry) => entry.biomeNumber).sort((left, right) => left - right),
    Array.from({ length: 14 }, (_, index) => index + 1),
  )
  assert.equal(crosswalk.families['tropical-conifer-forest'].artFamily, 'tropical-conifer')
  assert.equal(crosswalk.families['temperate-grassland'].artFamily, 'temperate-steppe')
  assert.equal(crosswalk.minimumPartSpritesPerFamily, 8)
  assert.equal(crosswalk.maximumPartSpritesPerFamily, 14)
  for (const entry of Object.values(crosswalk.families)) {
    assert.ok(entry.parts.length >= crosswalk.minimumPartSpritesPerFamily)
    assert.ok(entry.parts.length <= crosswalk.maximumPartSpritesPerFamily)
    assert.equal(entry.parts[0][0], entry.sprite)
    assert.equal(new Set(entry.parts.map(([spriteId]) => spriteId)).size, entry.parts.length)
  }
  assert.deepEqual(crosswalk.families.desert.spriteScopes['desert-sonoran-a'], { ecoregionIds: ['435'] })
  assert.deepEqual(crosswalk.families['tropical-moist-forest'].spriteScopes['tropical-moist-amazon-a'], { ecoregionIds: ['505'] })
  assert.deepEqual(crosswalk.families['flooded-grassland'].spriteScopes['flooded-grassland-papyrus-a'], { ecoregionIds: ['74', '744'] })
  assert.deepEqual(crosswalk.families['tropical-dry-forest'].spriteScopes['tropical-dry-miombo-a'], { ecoregionIds: ['36', '39', '42'] })
  assert.deepEqual(crosswalk.families['tropical-grassland'].spriteScopes['tropical-grassland-namibia-a'], { ecoregionIds: ['104'] })
  assert.deepEqual(crosswalk.families['mediterranean-woodland'].sharedParts, [
    ['tropical-grassland-palm-a', 'tropical-grassland'],
    ['tropical-grassland-palm-b', 'tropical-grassland'],
  ])
  assert.deepEqual(crosswalk.families['mediterranean-woodland'].spriteScopes['tropical-grassland-palm-a'], {
    ecoregionIds: ['791'],
    requiresCoast: true,
  })
})

test('a shared vegetation part must be owned by its declared reviewed source family', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-map-art-shared-part-'))
  try {
    const invalidCrosswalk = structuredClone(crosswalk)
    invalidCrosswalk.families['mediterranean-woodland'].sharedParts[0][0] = 'unknown-coastal-palm'
    invalidCrosswalk.families['mediterranean-woodland'].spriteScopes['unknown-coastal-palm'] =
      invalidCrosswalk.families['mediterranean-woodland'].spriteScopes['tropical-grassland-palm-a']
    delete invalidCrosswalk.families['mediterranean-woodland'].spriteScopes['tropical-grassland-palm-a']
    const files = {
      sourceManifestPath: join(directory, 'sources.json'),
      artManifestPath: join(directory, 'art-assets.json'),
      crosswalkPath: join(directory, 'family-crosswalk.json'),
      placementModelPath: join(directory, 'placement-model.json'),
    }
    await Promise.all([
      writeFile(files.sourceManifestPath, await readFile(new URL('../reviewed-sources/map-art/sources.json', import.meta.url))),
      writeFile(files.artManifestPath, `${JSON.stringify(manifest)}\n`),
      writeFile(files.crosswalkPath, `${JSON.stringify(invalidCrosswalk)}\n`),
      writeFile(files.placementModelPath, `${JSON.stringify(placementModel)}\n`),
    ])
    await assert.rejects(loadReviewedMapArtManifests(files), /MAP_ART_SHARED_PART_INVALID:mediterranean-woodland:unknown-coastal-palm/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('all reviewed production sprites have pinned bytes, hashes, dimensions, and alpha', async () => {
  assert.equal(manifest.assetCount, 480)
  assert.equal(manifest.assets.length, manifest.assetCount)
  assert.equal(new Set(manifest.assets.map((asset) => asset.id)).size, manifest.assetCount)
  const dimensions = { world: 512, region: 256, battle: 128 }
  for (const asset of manifest.assets) {
    assert.match(asset.path, /^assets\/map-art\/(?:vegetation\/[^/]+\/[^/]+|relief|shore)\/(?:world|region|battle)\/[^/]+\.png$/)
    const bytes = await readFile(new URL(`../${asset.path}`, import.meta.url))
    assert.equal(bytes.length, asset.bytes, asset.path)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, asset.path)
    assert.equal(bytes.readUInt32BE(16), dimensions[asset.register], asset.path)
    assert.equal(bytes.readUInt32BE(20), dimensions[asset.register], asset.path)
    assert.ok([4, 6].includes(bytes[25]), `alpha channel missing: ${asset.path}`)
  }
})

test('every family carries eight to fourteen reviewed parts at every display register', () => {
  for (const [family, entry] of Object.entries(crosswalk.families)) {
    for (const [spriteId] of entry.parts) {
      for (const register of manifest.registers) {
        const asset = manifest.assets.find((candidate) => candidate.id === `${spriteId}-${register}`)
        assert.ok(asset, `${spriteId}-${register}`)
        assert.equal(asset.family, family)
        assert.equal(asset.baseSprite, spriteId)
        assert.equal(asset.kind, 'vegetation')
      }
    }
  }
  for (const part of crosswalk.reliefParts) {
    for (const register of manifest.registers) {
      assert.ok(manifest.assets.some((asset) => asset.id === `${part}-${register}` && asset.kind === 'relief'))
    }
  }
  for (const part of crosswalk.shoreParts) {
    for (const register of manifest.registers) {
      assert.ok(manifest.assets.some((asset) => asset.id === `shore-${part}-${register}` && asset.kind === 'shore'))
    }
  }
})

test('the art manifest regenerates byte-identically from the reviewed crosswalk', () => {
  const generated = execFileSync(process.execPath, ['scripts/build-world-map-art-manifest.mjs'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  })
  assert.deepEqual(JSON.parse(generated), manifest)
})

test('the placement model declares the honest source resolutions and hard budgets', () => {
  assert.equal(placementModel.version, 3)
  assert.equal(placementModel.sampling.seed, 'memex-study-world-map-art-v3')
  assert.match(placementModel.sourceResolution.terrain, /30 arc-seconds/)
  assert.match(placementModel.sourceResolution.historicalLandUse, /5 arc-minutes/)
  assert.match(placementModel.sourceResolution.historicalLandUse, /never described as 1 km/)
  assert.match(placementModel.sourceResolution.rivers, /Natural Earth 1:50m/)
  assert.match(placementModel.riparian.disclosure, /do not reconstruct a historical river course/)
  assert.deepEqual(placementModel.reliefHandoff.hachureFadeOut, [6.6, 8.4])
  assert.deepEqual(placementModel.reliefHandoff.hillshadeFadeIn, [6.6, 8.4])
  assert.equal(placementModel.sampling.maximumGroundGlyphsPerTile, 300)
  assert.equal(placementModel.sampling.maximumVectorTileBytes, 1_048_576)
  assert.equal(placementModel.landUse.missingBuiltupBehavior, 'reject-build')
  assert.match(placementModel.spriteEligibility.rule, /every reviewed ecoregion, realm, latitude, and physical-coast restriction/)
  assert.match(placementModel.spriteEligibility.disclosure, /prevent region-specific plants and landforms/)
  assert.deepEqual(placementModel.coastalMotifs.resolveEcoregion, {
    id: '791',
    name: 'Eastern Mediterranean conifer-broadleaf forests',
    source: 'RESOLVE Ecoregions 2017',
  })
  assert.match(placementModel.coastalMotifs.coastProbe, /Natural Earth 1:10m bathymetry/)
  assert.match(placementModel.coastalMotifs.disclosure, /not a reconstruction of a historical shoreline/)
})
