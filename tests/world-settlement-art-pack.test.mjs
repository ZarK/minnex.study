// The city and settlement art pack in the resource system: its pinned catalog entry, the check
// it must pass before it is activated (server/atlas/world/world-settlement-art-validator.mjs),
// and the service that serves a city card's illustration and the map's decorations from it
// (server/atlas/world/world-settlement-art-service.mjs).
//
// The pack itself is 300 MB and lives outside Git, so these tests build a tiny pack with the
// same tables and identity: one reviewed style (the pack's Greco-Roman imperial band), its six
// portraits, Rome's reviewed row, the Roman Empire realm row and one decoration rule, with
// stand-in image bytes that carry only an image header. Set MEMEX_STUDY_SETTLEMENT_ART_PACK to
// the reviewed pack's path to check the real file as well.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { WORLD_SETTLEMENT_ART_TABLE_COLUMNS } from '../server/atlas/world/world-settlement-art-schema.mjs'
import { WorldSettlementArtService } from '../server/atlas/world/world-settlement-art-service.mjs'
import {
  canonicalJson,
  inspectWorldSettlementArtPackPath,
  settlementArtSourceFingerprint,
  WorldSettlementArtPackError,
} from '../server/atlas/world/world-settlement-art-validator.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const SIZES = ['farmstead', 'hamlet', 'village', 'town', 'city', 'metropolis']

function webpHeader(width, height) {
  const bytes = Buffer.alloc(30)
  bytes.write('RIFF', 0, 'ascii')
  bytes.writeUInt32LE(22, 4)
  bytes.write('WEBP', 8, 'ascii')
  bytes.write('VP8X', 12, 'ascii')
  bytes.writeUInt32LE(10, 16)
  bytes.writeUIntLE(width - 1, 24, 3)
  bytes.writeUIntLE(height - 1, 27, 3)
  return bytes
}

function pngHeader(width, height) {
  const bytes = Buffer.alloc(33)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'ascii')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  bytes[24] = 8
  bytes[25] = 6
  return bytes
}

async function buildPack(directory, { breakPack } = {}) {
  const path = join(directory, 'world-settlement-art.sqlite')
  const database = new DatabaseSync(path)
  database.exec('PRAGMA application_id = 1396789844; PRAGMA user_version = 5; PRAGMA journal_mode = DELETE;')
  for (const [table, columns] of Object.entries(WORLD_SETTLEMENT_ART_TABLE_COLUMNS)) {
    database.exec(`CREATE TABLE ${table} (${columns.map((column) => `"${column}"`).join(', ')})`)
  }
  const manifests = ['decor', 'historical-media', 'review', 's2', 's3', 'settlement-portrait'].map((id) => {
    const json = JSON.stringify({ schemaVersion: 1, id })
    return { id, json, byteCount: Buffer.byteLength(json), sha256: sha256(Buffer.from(json)) }
  })
  const insertManifest = database.prepare('INSERT INTO input_manifests VALUES (?, ?, 1, ?, ?, ?)')
  for (const manifest of manifests) insertManifest.run(manifest.id, manifest.id, manifest.byteCount, manifest.sha256, manifest.json)

  const payloads = {
    inspector: { bytes: webpHeader(1024, 1024), mediaType: 'image/webp', width: 1024, height: 1024 },
    region: { bytes: webpHeader(384, 384), mediaType: 'image/webp', width: 384, height: 384 },
    map: { bytes: pngHeader(256, 256), mediaType: 'image/png', width: 256, height: 256 },
  }
  const insertPayload = database.prepare('INSERT INTO image_payloads VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const payload of Object.values(payloads)) {
    payload.sha256 = sha256(payload.bytes)
    insertPayload.run(payload.sha256, payload.bytes, payload.mediaType, payload.bytes.length, payload.width, payload.height, payload.mediaType === 'image/png' ? 6 : null, 1)
  }
  const images = []
  for (const size of SIZES) {
    for (const register of ['region', 'inspector']) {
      images.push({ asset_key: `settlement-portrait.greco-roman.imperial.${size}`, register, kind: 'portrait', family: 'greco-roman', era: 'imperial', size_class: size, role: 'type-portrait', source_manifest: 'settlement-portrait', source_path: `design/art/generated/portraits/${register}/${size}.webp`, payload: payloads[register] })
    }
  }
  images.push({ asset_key: 'decor.period-ship.classical-oared', register: 'map', kind: 'decor', family: null, era: null, size_class: null, role: 'period-ship', source_manifest: 'decor', source_path: 'design/art/generated/decor/period-ships/map/classical-oared.png', payload: payloads.map })
  if (breakPack === 'missing-portrait') images.splice(images.findIndex((image) => image.size_class === 'town' && image.register === 'inspector'), 1)
  const insertImage = database.prepare('INSERT INTO images VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const image of images) {
    insertImage.run(image.asset_key, image.register, image.kind, image.family, image.era, image.size_class, image.role, image.source_manifest, image.source_path, image.payload.sha256)
  }

  const insertSource = database.prepare('INSERT INTO review_sources VALUES (?, ?)')
  insertSource.run('memex-settlement-art-program', JSON.stringify({ id: 'memex-settlement-art-program', name: 'Memex.Study settlement art program and S3 asset manifest', rights: 'GPL-3.0-only project source', sourceUrl: '../../design/settlement-art-plan.md', retrievedAt: '2026-08-25' }))
  insertSource.run('memex-map-decor-program', JSON.stringify({ id: 'memex-map-decor-program', name: 'Memex.Study bounded map-decor program and asset manifest', rights: 'GPL-3.0-only project source', sourceUrl: '../../design/map-art-plan.md', retrievedAt: '2026-08-25' }))
  insertSource.run('wikidata-q220-r2532854751', JSON.stringify({ id: 'wikidata-q220-r2532854751', name: 'Wikidata: Rome (Q220), revision 2532854751', rights: 'CC0 1.0', attribution: 'Wikidata contributors', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', sourceUrl: 'https://www.wikidata.org/wiki/Special:EntityPage/Q220', retrievedAt: '2026-08-24' }))
  insertSource.run('wikidata-q2277-r2534497255', JSON.stringify({ id: 'wikidata-q2277-r2534497255', name: 'Wikidata: Roman Empire (Q2277), revision 2534497255', rights: 'CC0 1.0', attribution: 'Wikidata contributors', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', sourceUrl: 'https://www.wikidata.org/wiki/Special:EntityPage/Q2277', retrievedAt: '2026-08-24' }))
  database.prepare('INSERT INTO era_bands VALUES (0, ?, ?, ?, ?, ?, ?)').run('greco-roman', 'imperial', -26, 476, '["memex-settlement-art-program"]', '{}')
  database.prepare('INSERT INTO settlement_mappings VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?)').run('rome', 'greco-roman', 'imperial', 100, 100, 'metropolis', '["wikidata-q220-r2532854751","wikidata-q2277-r2534497255"]', JSON.stringify({ identityIds: ['pleiades:423025', 'wikidata:Q220'] }))
  database.prepare('INSERT INTO territory_mappings VALUES (0, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)').run('Q2277', 'greco-roman', 'imperial', -26, 395, '["memex-settlement-art-program","wikidata-q2277-r2534497255"]', JSON.stringify({ uncertainty: 'A territory fallback is a broad product display interpretation.' }))
  const rule = { assetKey: 'decor.period-ship.classical-oared', endYear: 499, flourishKind: 'period-ship', id: 'flourish-ship-classical-mediterranean', kind: 'flourish', latitudeRange: [15, 60], longitudeRanges: [[-20, 50]], priority: 10, scale: 1.3, sourceIds: ['memex-map-decor-program'], startYear: -1199, waterOnly: true }
  database.prepare('INSERT INTO decor_rules VALUES (?, ?, ?)').run(rule.id, '["memex-map-decor-program"]', canonicalJson(rule))

  const imageRows = images.map((image) => ({ ...image, byte_count: image.payload.bytes.length, payload_sha256: image.payload.sha256 }))
  const sourceFingerprint = settlementArtSourceFingerprint(manifests, imageRows)
  const buildFingerprint = sha256(Buffer.from(canonicalJson({ buildVersion: 6, format: 'memex-study-world-settlement-art', schemaVersion: 5, sourceFingerprint })))
  const usedPayloads = Object.values(payloads)
  const metadata = {
    asset_count: String(images.length),
    build_fingerprint: buildFingerprint,
    build_version: '6',
    format: 'memex-study-world-settlement-art',
    manifest_count: '6',
    payload_bytes: String(usedPayloads.reduce((sum, payload) => sum + payload.bytes.length, 0)),
    payload_count: String(usedPayloads.length),
    referenced_bytes: String(imageRows.reduce((sum, image) => sum + image.byte_count, 0)),
    source_fingerprint: sourceFingerprint,
  }
  const insertMetadata = database.prepare('INSERT INTO pack_metadata VALUES (?, ?)')
  for (const [key, value] of Object.entries(metadata)) insertMetadata.run(key, value)
  if (breakPack === 'tampered-payload') {
    database.prepare('UPDATE image_payloads SET payload = ? WHERE sha256 = ?').run(webpHeader(1024, 1023), payloads.inspector.sha256)
  }
  database.close()
  return { path, sourceFingerprint, buildFingerprint }
}

async function withPack(options, run) {
  const directory = await mkdtemp(join(tmpdir(), 'settlement-art-pack-'))
  try {
    return await run(await buildPack(directory, options), directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('the catalog pins the reviewed pack as a hosted starter map pack on Minnexapp/study-packs', () => {
  const resource = findResourceDefinition('world-settlement-art')
  assert.equal(resource.held, undefined)
  assert.equal(resource.starter, true)
  assert.equal(resource.kind, 'map')
  assert.equal(resource.category, 'maps')
  assert.equal(resource.title, 'City and settlement art')
  assert.equal(resource.publishedVersion, '2026-08-25 reviewed settlement art pack')
  assert.equal(resource.validator.kind, 'world-settlement-art')
  assert.equal(resource.validator.expectedSourceFingerprint, 'dd218a4e48eef8fa00e1c94d472237c007bef3b1cfb0e069c9e7f10ca1a49e9d')
  assert.deepEqual(resource.assets.map((asset) => ({ id: asset.id, name: asset.name, url: asset.url, allowedRedirectHosts: asset.allowedRedirectHosts, acquisition: asset.acquisition, bytes: asset.bytes, sha256: asset.sha256, immutableRevision: asset.immutableRevision })), [{
    id: 'settlement-art',
    name: 'world-settlement-art.sqlite',
    url: 'https://github.com/minnexapp/study-packs/releases/download/map-packs-2026-12-29/world-settlement-art.sqlite',
    allowedRedirectHosts: ['objects.githubusercontent.com', 'release-assets.githubusercontent.com', '*.githubusercontent.com'],
    acquisition: undefined,
    bytes: 300_269_568,
    sha256: '54769c8204590ab70776e87d5045d6b05577f59bc4900153af6c823f6b5dcc8d',
    immutableRevision: '1d7e64b65e6ed70be7aad3a0af9e72b9fdf2deb4830898c2cc2feaba00e130d5',
  }])
  // The pack's own terms are named: the project art and each kind of reviewed source.
  assert.match(resource.rights, /AGPL-3\.0-or-later/)
  assert.match(resource.rights, /CC0 1\.0/)
  assert.match(resource.rights, /CC BY 3\.0/)
  assert.match(resource.rights, /CC BY-SA 3\.0 IGO/)
})

test('a well-formed pack passes its check and reports what it holds', async () => {
  await withPack({}, async ({ path, sourceFingerprint, buildFingerprint }) => {
    const scope = await inspectWorldSettlementArtPackPath(path, { expectedSourceFingerprint: sourceFingerprint })
    assert.equal(scope.schemaVersion, 5)
    assert.equal(scope.buildFingerprint, buildFingerprint)
    assert.equal(scope.images, 13)
    assert.equal(scope.payloads, 3)
    assert.deepEqual(scope.kinds, { decor: 1, portrait: 12 })
    assert.deepEqual(scope.review, { sources: 4, eraBands: 1, settlementMappings: 1, territoryMappings: 1, partEvidence: 0, media: 0, decorRules: 1 })
  })
})

test('a pack that is not the reviewed build, or is damaged, is refused before activation', async () => {
  const refused = async (promise, code) => {
    await assert.rejects(promise, (error) => error instanceof WorldSettlementArtPackError && error.code === code)
  }
  await withPack({}, async ({ path }) => {
    await refused(inspectWorldSettlementArtPackPath(path, { expectedSourceFingerprint: '0'.repeat(64) }), 'incompatible')
  })
  await withPack({ breakPack: 'missing-portrait' }, async ({ path }) => {
    await refused(inspectWorldSettlementArtPackPath(path), 'incomplete')
  })
  await withPack({ breakPack: 'tampered-payload' }, async ({ path }) => {
    await refused(inspectWorldSettlementArtPackPath(path), 'corrupt')
  })
  const directory = await mkdtemp(join(tmpdir(), 'settlement-art-pack-'))
  try {
    const notSqlite = join(directory, 'world-settlement-art.sqlite')
    await writeFile(notSqlite, 'not a database at all, just text')
    await refused(inspectWorldSettlementArtPackPath(notSqlite), 'incompatible')
    const wrongIdentity = join(directory, 'other.sqlite')
    const database = new DatabaseSync(wrongIdentity)
    database.exec('PRAGMA application_id = 7; CREATE TABLE pack_metadata (key, value)')
    database.close()
    await refused(inspectWorldSettlementArtPackPath(wrongIdentity), 'incompatible')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

function serviceFor(path, { installed = true, territories = [], detail } = {}) {
  const store = {
    async requireServableState() {
      if (!installed) {
        const error = new Error('not installed')
        error.resourceFailure = { code: 'not-installed', message: 'not installed' }
        throw error
      }
    },
    async openVerifiedInstalledAsset() {
      return { path, handle: { close: async () => undefined } }
    },
  }
  const worldAtlas = {
    requests: [],
    async feature(featureId, searchParams) {
      this.requests.push({ featureId, year: searchParams.get('year') })
      return detail
    },
    async territoriesAt(input) {
      this.requests.push({ territoriesAt: input })
      return territories
    },
  }
  return { service: new WorldSettlementArtService(store, { worldAtlas, resource: findResourceDefinition('world-settlement-art') }), worldAtlas }
}

const ROME_IN_101 = {
  id: 'settlement:rome',
  kind: 'settlement',
  location: { longitude: 12.4828, latitude: 41.8931 },
  identityClaims: [{ system: 'wikidata', value: 'Q220' }, { system: 'pleiades', value: '423025' }],
  populationValue: 1_000_000,
  populationYear: 100,
  time: { activeAtYear: true },
}

test('a city card gets the illustration for its style and size, with the image behind it and its credits', async () => {
  await withPack({}, async ({ path, buildFingerprint }) => {
    const realm = { name: 'Roman Empire', sourceId: 'cliopatria', sourceRecord: 1214, wikidataId: 'Q2277', seshatId: null }
    const { service, worldAtlas } = serviceFor(path, { territories: [realm], detail: ROME_IN_101 })
    const answer = await service.portrait(new URLSearchParams({ feature: 'settlement:rome', year: '101' }))
    assert.equal(answer.available, true)
    assert.equal(answer.buildFingerprint, buildFingerprint)
    assert.equal(answer.portrait.assetKey, 'settlement-portrait.greco-roman.imperial.metropolis')
    assert.equal(answer.portrait.basis, 'realm')
    assert.equal(answer.portrait.population, 1_000_000)
    assert.equal(answer.portrait.images.inspector.url, `/api/atlas/world/settlement-art/images/${buildFingerprint}/inspector/settlement-portrait.greco-roman.imperial.metropolis`)
    assert.deepEqual([answer.portrait.images.inspector.width, answer.portrait.images.region.width], [1024, 384])
    // Credits come from the pack's own source records, the project's own art under a plain name;
    // only web addresses become links.
    assert.deepEqual(answer.portrait.sources.map((source) => [source.name, source.rights, source.url !== null]), [
      ['Minnex Study settlement drawings', 'GPL-3.0-only project source', false],
      ['Wikidata: Roman Empire (Q2277), revision 2534497255', 'CC0 1.0', true],
    ])
    // Rome is reviewed in the realm's tradition, so the realms the pack styles that year are asked for.
    assert.deepEqual(worldAtlas.requests.find((request) => request.territoriesAt).territoriesAt.wikidataIds, ['Q2277'])

    const image = await service.image(buildFingerprint, 'inspector', 'settlement-portrait.greco-roman.imperial.metropolis')
    assert.equal(image.contentType, 'image/webp')
    assert.equal(image.bytes.length, 30)
    await assert.rejects(service.image('0'.repeat(64), 'inspector', 'settlement-portrait.greco-roman.imperial.metropolis'), (error) => error.requestProblem?.status === 404)
    await assert.rejects(service.image(buildFingerprint, 'inspector', '../escape'), (error) => error.requestProblem?.status === 400)
    await assert.rejects(service.portrait(new URLSearchParams({ feature: 'territory:12', year: '101' })), (error) => error.requestProblem?.status === 400)

    const meta = await service.meta()
    assert.equal(meta.available, true)
    assert.deepEqual(meta.decorations.map((rule) => [rule.flourishKind, rule.assetKey, rule.startYear, rule.endYear]), [['period-ship', 'decor.period-ship.classical-oared', -1199, 499]])
    assert.equal(meta.decorationCredit.rights, 'GPL-3.0-only project source')
    assert.equal(meta.decorationCredit.name, 'Minnex Study map decorations')
    await service.close()
  })
})

test('a city the pack does not review gets the tradition of its region; outside its time or without the pack, none', async () => {
  await withPack({}, async ({ path }) => {
    // A city the pack has no reviewed row for is drawn in the building tradition of its region
    // in that year (here Italy in 101: Greco-Roman), never a guessed tradition of its own, and
    // its realms are never looked up.
    const realm = { name: 'Roman Empire', sourceId: 'cliopatria', sourceRecord: 1214, wikidataId: 'Q2277', seshatId: null }
    const lyon = serviceFor(path, { territories: [realm], detail: { ...ROME_IN_101, id: 'settlement:lyon', identityClaims: [{ system: 'wikidata', value: 'Q456' }], populationValue: 40_000 } })
    const regional = await lyon.service.portrait(new URLSearchParams({ feature: 'settlement:lyon', year: '101' }))
    if (regional.portrait) assert.deepEqual([regional.portrait.basis, regional.portrait.family], ['region', 'greco-roman'])
    else assert.notEqual(regional.reason, 'no-style')
    assert.equal(lyon.worldAtlas.requests.some((request) => request.territoriesAt), false)
    const outside = serviceFor(path, { detail: { ...ROME_IN_101, time: { activeAtYear: false } } })
    assert.equal((await outside.service.portrait(new URLSearchParams({ feature: 'settlement:rome', year: '-900' }))).reason, 'not-on-map')
    const missing = serviceFor(path, { installed: false, detail: ROME_IN_101 })
    assert.deepEqual(await missing.service.portrait(new URLSearchParams({ feature: 'settlement:rome', year: '101' })), { available: false, buildFingerprint: null, portrait: null, reason: 'not-installed' })
    assert.deepEqual(await missing.service.meta(), { available: false, buildFingerprint: null, decorations: [], decorationCredit: null })
    await Promise.all([lyon.service.close(), outside.service.close(), missing.service.close()])
  })
})

test('the reviewed pack itself passes its check', { skip: !process.env.MEMEX_STUDY_SETTLEMENT_ART_PACK && 'MEMEX_STUDY_SETTLEMENT_ART_PACK is not set' }, async () => {
  const resource = findResourceDefinition('world-settlement-art')
  const scope = await inspectWorldSettlementArtPackPath(process.env.MEMEX_STUDY_SETTLEMENT_ART_PACK, resource.validator)
  assert.equal(scope.buildFingerprint, resource.assets[0].immutableRevision)
  assert.equal(scope.images, 2280)
  assert.equal(scope.kinds.portrait, 1440)
  assert.equal(scope.review.eraBands, 60)
  assert.equal(scope.review.decorRules, 17)
})
