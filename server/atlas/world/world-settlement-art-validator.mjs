import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'

import {
  WORLD_SETTLEMENT_ART_APPLICATION_ID,
  WORLD_SETTLEMENT_ART_BUILD_VERSION,
  WORLD_SETTLEMENT_ART_DATABASE_ASSET_ID,
  WORLD_SETTLEMENT_ART_FAMILIES,
  WORLD_SETTLEMENT_ART_FORMAT,
  WORLD_SETTLEMENT_ART_KINDS,
  WORLD_SETTLEMENT_ART_MANIFEST_IDS,
  WORLD_SETTLEMENT_ART_MAX_IMAGE_BYTES,
  WORLD_SETTLEMENT_ART_MAX_PAYLOAD_BYTES,
  WORLD_SETTLEMENT_ART_REGISTERS,
  WORLD_SETTLEMENT_ART_REGISTER_ORDER_SQL,
  WORLD_SETTLEMENT_ART_REQUIRED_METADATA,
  WORLD_SETTLEMENT_ART_SCHEMA_VERSION,
  WORLD_SETTLEMENT_ART_SIZE_CLASSES,
  WORLD_SETTLEMENT_ART_TABLE_COLUMNS,
} from './world-settlement-art-schema.mjs'

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'binary')
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const HASH_PATTERN = /^[0-9a-f]{64}$/
const FAMILY_SET = new Set(WORLD_SETTLEMENT_ART_FAMILIES)
const REGISTER_SET = new Set(WORLD_SETTLEMENT_ART_REGISTERS)
const KIND_SET = new Set(WORLD_SETTLEMENT_ART_KINDS)

export class WorldSettlementArtPackError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'WorldSettlementArtPackError'
    this.code = code
    this.details = details
  }
}

// Checks the installed pack before it is activated (and on every deep startup audit), after
// the resource store has already matched the file's pinned size and SHA-256. It proves what the
// application relies on when it reads the pack: the exact reviewed schema and identity, the
// recorded totals and fingerprints, every image payload's hash and size, a portrait for every
// size of every reviewed style, and decorations that name images the pack holds.
export async function inspectWorldSettlementArtPack(resource, assetPaths) {
  const validator = resource?.validator ?? {}
  const databasePath = assetPaths?.get(validator.databaseAssetId ?? WORLD_SETTLEMENT_ART_DATABASE_ASSET_ID)
  if (!databasePath) fail('incomplete', 'The city and settlement art database is missing.')
  return inspectWorldSettlementArtPackPath(databasePath, validator)
}

export async function inspectWorldSettlementArtPackPath(databasePath, options = {}) {
  await validateSqliteHeader(databasePath)
  let database
  try {
    database = new DatabaseSync(databasePath, { readOnly: true })
    database.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;')
    validateIdentity(database)
    validateSchema(database)
    const metadata = validateMetadata(database)
    const manifests = validateManifests(database)
    const review = validateReview(database)
    const images = validateImages(database, review)
    const payloads = validatePayloads(database)
    validateFingerprints(metadata, manifests, images.rows, options)
    validateTotals(metadata, manifests.length, images, payloads)
    const check = database.prepare('PRAGMA quick_check').get()
    if (Object.values(check)[0] !== 'ok') fail('corrupt', 'The city and settlement art database failed its SQLite check.')
    if (database.prepare('PRAGMA foreign_key_check').get()) fail('corrupt', 'The city and settlement art database has a broken reference.')
    return Object.freeze({
      schemaVersion: WORLD_SETTLEMENT_ART_SCHEMA_VERSION,
      buildFingerprint: metadata.build_fingerprint,
      sourceFingerprint: metadata.source_fingerprint,
      manifests: manifests.length,
      images: images.rows.length,
      payloads: payloads.count,
      referencedBytes: images.referencedBytes,
      payloadBytes: payloads.bytes,
      kinds: images.kinds,
      review: review.counts,
    })
  } catch (error) {
    if (error instanceof WorldSettlementArtPackError) throw error
    fail('incompatible', 'The city and settlement art database could not be read.', { cause: error?.message })
  } finally {
    database?.close()
  }
}

async function validateSqliteHeader(databasePath) {
  let handle
  try {
    handle = await open(databasePath, 'r')
    const header = Buffer.alloc(SQLITE_HEADER.length)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead !== header.length || !header.equals(SQLITE_HEADER)) {
      fail('incompatible', 'The city and settlement art pack is not a SQLite database.')
    }
  } catch (error) {
    if (error instanceof WorldSettlementArtPackError) throw error
    fail('incomplete', 'The city and settlement art database could not be opened.')
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

function validateIdentity(database) {
  const applicationId = database.prepare('PRAGMA application_id').get().application_id
  const schemaVersion = database.prepare('PRAGMA user_version').get().user_version
  if (applicationId !== WORLD_SETTLEMENT_ART_APPLICATION_ID) {
    fail('incompatible', 'The city and settlement art database has the wrong application id.', { observed: applicationId })
  }
  if (schemaVersion !== WORLD_SETTLEMENT_ART_SCHEMA_VERSION) {
    fail('incompatible', 'The city and settlement art database has an unsupported schema version.', { observed: schemaVersion })
  }
  const journalMode = String(database.prepare('PRAGMA journal_mode').get().journal_mode ?? '').toLowerCase()
  if (journalMode !== 'delete') fail('incompatible', 'The city and settlement art database must use DELETE journal mode.', { observed: journalMode })
}

function validateSchema(database) {
  const tables = database.prepare(`
    SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name
  `).all().map((row) => row.name)
  const expected = Object.keys(WORLD_SETTLEMENT_ART_TABLE_COLUMNS).sort()
  if (!sameList(tables, expected)) fail('incompatible', 'The city and settlement art tables do not match the reviewed schema.', { observed: tables })
  for (const [table, columns] of Object.entries(WORLD_SETTLEMENT_ART_TABLE_COLUMNS)) {
    const observed = database.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name)
    if (!sameList(observed, columns)) fail('incompatible', `The city and settlement art ${table} columns do not match the reviewed schema.`, { observed })
  }
  const executable = database.prepare("SELECT type, name FROM sqlite_schema WHERE type IN ('trigger', 'view')").all()
  if (executable.length > 0) fail('incompatible', 'The city and settlement art database contains unreviewed triggers or views.')
}

function validateMetadata(database) {
  const rows = database.prepare('SELECT key, value FROM pack_metadata ORDER BY key').all()
  if (!sameList(rows.map((row) => row.key), [...WORLD_SETTLEMENT_ART_REQUIRED_METADATA].sort())) {
    fail('incompatible', 'The city and settlement art metadata does not match the pack contract.')
  }
  const metadata = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  if (metadata.format !== WORLD_SETTLEMENT_ART_FORMAT) fail('incompatible', 'The city and settlement art pack has an unsupported format.')
  if (metadata.build_version !== String(WORLD_SETTLEMENT_ART_BUILD_VERSION)) fail('incompatible', 'The city and settlement art build version is unsupported.')
  if (!HASH_PATTERN.test(metadata.source_fingerprint) || !HASH_PATTERN.test(metadata.build_fingerprint)) {
    fail('incompatible', 'The city and settlement art pack has an invalid fingerprint.')
  }
  for (const key of ['asset_count', 'manifest_count', 'payload_bytes', 'payload_count', 'referenced_bytes']) canonicalInteger(metadata[key], key)
  return metadata
}

function validateManifests(database) {
  const rows = database.prepare('SELECT id, tier, schema_version, byte_count, sha256, json_text FROM input_manifests ORDER BY id').all()
  if (!sameList(rows.map((row) => row.id), [...WORLD_SETTLEMENT_ART_MANIFEST_IDS].sort())) {
    fail('incomplete', `The city and settlement art pack does not hold all ${WORLD_SETTLEMENT_ART_MANIFEST_IDS.length} reviewed manifests.`)
  }
  return rows.map((row) => {
    const bytes = Buffer.from(row.json_text, 'utf8')
    if (bytes.length !== row.byte_count || hashBytes(bytes) !== row.sha256) {
      fail('corrupt', `The city and settlement art ${row.id} manifest failed its size or hash check.`)
    }
    const manifest = parseJson(row.json_text, `${row.id} manifest`)
    if (row.schema_version !== 1 || manifest?.schemaVersion !== 1) {
      fail('incompatible', `The city and settlement art ${row.id} manifest has an unsupported version.`)
    }
    return { id: row.id, byteCount: row.byte_count, sha256: row.sha256 }
  })
}

function validateReview(database) {
  const sources = new Set()
  for (const row of database.prepare('SELECT id, json_text FROM review_sources ORDER BY id').all()) {
    const source = parseJson(row.json_text, `source ${row.id}`)
    if (source?.id !== row.id || !nonEmpty(source.name) || !nonEmpty(source.rights) || !nonEmpty(source.sourceUrl)) {
      fail('incompatible', `The city and settlement art source ${row.id} is missing its name, rights, or address.`)
    }
    sources.add(row.id)
  }
  const knownSources = (json, label) => {
    const ids = parseJson(json, label)
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !sources.has(id))) {
      fail('incompatible', `The city and settlement art ${label} names a source the pack does not hold.`)
    }
    return ids
  }

  const eraBands = database.prepare('SELECT * FROM era_bands ORDER BY row_number').all()
  const eraKeys = new Set()
  for (const band of eraBands) {
    if (!FAMILY_SET.has(band.family)) fail('incompatible', `The city and settlement art era band ${band.row_number} names an unknown building tradition.`)
    knownSources(band.source_ids_json, `era band ${band.row_number}`)
    eraKeys.add(`${band.family}\u0000${band.era}`)
  }
  const settlementMappings = database.prepare('SELECT * FROM settlement_mappings ORDER BY row_number').all()
  for (const mapping of settlementMappings) {
    if (!eraKeys.has(`${mapping.family}\u0000${mapping.era}`)) {
      fail('incompatible', `The city and settlement art place row ${mapping.row_number} names a style without an era band.`)
    }
    knownSources(mapping.source_ids_json, `place row ${mapping.row_number}`)
    parseJson(mapping.metadata_json, `place row ${mapping.row_number}`)
  }
  const territoryMappings = database.prepare('SELECT * FROM territory_mappings ORDER BY row_number').all()
  for (const mapping of territoryMappings) {
    if (!FAMILY_SET.has(mapping.family) || (mapping.era !== null && !eraKeys.has(`${mapping.family}\u0000${mapping.era}`))) {
      fail('incompatible', `The city and settlement art realm row ${mapping.row_number} names an unknown style.`)
    }
    knownSources(mapping.source_ids_json, `realm row ${mapping.row_number}`)
    parseJson(mapping.metadata_json, `realm row ${mapping.row_number}`)
  }
  const decorRules = database.prepare('SELECT rule_key, source_ids_json, json_text FROM decor_rules ORDER BY rule_key').all()
    .map((row) => {
      knownSources(row.source_ids_json, `decoration rule ${row.rule_key}`)
      const rule = parseJson(row.json_text, `decoration rule ${row.rule_key}`)
      if (!rule || typeof rule !== 'object' || rule.id !== row.rule_key) fail('incompatible', `The city and settlement art decoration rule ${row.rule_key} is malformed.`)
      if (rule.kind === 'flourish') validateFlourishRule(rule)
      return rule
    })
  return {
    eraBands,
    decorRules,
    counts: Object.freeze({
      sources: sources.size,
      eraBands: eraBands.length,
      settlementMappings: settlementMappings.length,
      territoryMappings: territoryMappings.length,
      partEvidence: countRows(database, 'part_evidence'),
      media: countRows(database, 'media'),
      decorRules: decorRules.length,
    }),
  }
}

function validateFlourishRule(rule) {
  const ranges = rule.longitudeRanges
  const latitude = rule.latitudeRange
  if (!['period-ship', 'compass-rose'].includes(rule.flourishKind) || !nonEmpty(rule.assetKey)
    || !Number.isSafeInteger(rule.startYear) || !Number.isSafeInteger(rule.endYear) || rule.startYear > rule.endYear
    || !Array.isArray(ranges) || ranges.length === 0
    || ranges.some((range) => !Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] < -180 || range[1] > 180 || range[0] > range[1])
    || !Array.isArray(latitude) || latitude.length !== 2 || !latitude.every(Number.isFinite) || latitude[0] < -90 || latitude[1] > 90 || latitude[0] > latitude[1]
    || rule.waterOnly !== true || !Number.isSafeInteger(rule.priority) || !Number.isFinite(rule.scale) || rule.scale < 0.5 || rule.scale > 2) {
    fail('incompatible', `The city and settlement art decoration rule ${rule.id} is malformed.`)
  }
}

function validateImages(database, review) {
  const rows = database.prepare(`
    SELECT images.asset_key, images.register, images.kind, images.family, images.era, images.size_class,
           images.source_path, images.payload_sha256, image_payloads.byte_count
    FROM images
    LEFT JOIN image_payloads ON image_payloads.sha256 = images.payload_sha256
    ORDER BY images.asset_key, ${WORLD_SETTLEMENT_ART_REGISTER_ORDER_SQL.replaceAll('register', 'images.register')}
  `).all()
  if (rows.length === 0) fail('incomplete', 'The city and settlement art pack has no images.')
  const kinds = {}
  const present = new Set()
  let referencedBytes = 0
  for (const row of rows) {
    if (!REGISTER_SET.has(row.register) || !KIND_SET.has(row.kind) || !Number.isSafeInteger(row.byte_count) || row.byte_count <= 0) {
      fail('incomplete', `The city and settlement art image ${row.asset_key} (${row.register}) has no valid payload.`)
    }
    referencedBytes += row.byte_count
    kinds[row.kind] = (kinds[row.kind] ?? 0) + 1
    present.add(`${row.asset_key}@${row.register}`)
  }
  // The card shows a portrait for any reviewed style at any size, so every size of every style
  // must be there.
  for (const band of review.eraBands) {
    for (const sizeClass of WORLD_SETTLEMENT_ART_SIZE_CLASSES) {
      const key = `settlement-portrait.${band.family}.${band.era}.${sizeClass}`
      if (!present.has(`${key}@inspector`) || !present.has(`${key}@region`)) {
        fail('incomplete', `The city and settlement art pack is missing the ${sizeClass} portrait of ${band.family} ${band.era}.`)
      }
    }
  }
  for (const rule of review.decorRules.filter((candidate) => candidate.kind === 'flourish')) {
    if (!present.has(`${rule.assetKey}@map`)) fail('incomplete', `The city and settlement art decoration ${rule.assetKey} has no map image.`)
  }
  return { rows, referencedBytes, kinds: Object.freeze(kinds) }
}

function validatePayloads(database) {
  const orphan = database.prepare(`
    SELECT image_payloads.sha256 FROM image_payloads
    LEFT JOIN images ON images.payload_sha256 = image_payloads.sha256
    WHERE images.asset_key IS NULL LIMIT 1
  `).get()
  if (orphan) fail('incompatible', 'The city and settlement art pack holds an image no entry uses.')
  let count = 0
  let bytes = 0
  for (const row of database.prepare('SELECT sha256, payload, media_type, byte_count, width, height FROM image_payloads ORDER BY sha256').iterate()) {
    const payload = Buffer.from(row.payload)
    if (payload.length !== row.byte_count || payload.length > WORLD_SETTLEMENT_ART_MAX_IMAGE_BYTES || hashBytes(payload) !== row.sha256) {
      fail('corrupt', `The city and settlement art image ${row.sha256} failed its size or hash check.`)
    }
    const size = row.media_type === 'image/png' ? pngSize(payload) : row.media_type === 'image/webp' ? webpSize(payload) : null
    if (!size || size.width !== row.width || size.height !== row.height) {
      fail('corrupt', `The city and settlement art image ${row.sha256} is not the image its entry records.`)
    }
    count += 1
    bytes += row.byte_count
    if (bytes > WORLD_SETTLEMENT_ART_MAX_PAYLOAD_BYTES) fail('incompatible', 'The city and settlement art images exceed their size budget.')
  }
  if (count === 0) fail('incomplete', 'The city and settlement art pack has no image payloads.')
  return { count, bytes }
}

// The fingerprint the pack's build recorded over its manifests and images, recomputed.
export function settlementArtSourceFingerprint(manifests, images) {
  const registerOrder = (register) => WORLD_SETTLEMENT_ART_REGISTERS.indexOf(register)
  return hashBytes(Buffer.from(canonicalJson({
    manifests: [...manifests]
      .map((manifest) => ({ id: manifest.id, bytes: manifest.byteCount, sha256: manifest.sha256 }))
      .sort((first, second) => compareCodeUnits(first.id, second.id)),
    images: [...images]
      .map((image) => ({ assetKey: image.asset_key, register: image.register, sourcePath: image.source_path, bytes: image.byte_count, sha256: image.payload_sha256 }))
      .sort((first, second) => compareCodeUnits(first.assetKey, second.assetKey) || registerOrder(first.register) - registerOrder(second.register)),
  })))
}

function validateFingerprints(metadata, manifests, images, options) {
  const sourceFingerprint = settlementArtSourceFingerprint(manifests, images)
  if (metadata.source_fingerprint !== sourceFingerprint) fail('corrupt', 'The city and settlement art source fingerprint does not match its manifests and images.')
  if (options.expectedSourceFingerprint !== undefined && options.expectedSourceFingerprint !== sourceFingerprint) {
    fail('incompatible', 'The city and settlement art pack is not the reviewed build.', { observed: sourceFingerprint })
  }
  const buildFingerprint = hashBytes(Buffer.from(canonicalJson({
    buildVersion: WORLD_SETTLEMENT_ART_BUILD_VERSION,
    format: WORLD_SETTLEMENT_ART_FORMAT,
    schemaVersion: WORLD_SETTLEMENT_ART_SCHEMA_VERSION,
    sourceFingerprint,
  })))
  if (metadata.build_fingerprint !== buildFingerprint) fail('corrupt', 'The city and settlement art build fingerprint does not match the pack contract.')
}

function validateTotals(metadata, manifestCount, images, payloads) {
  const expected = {
    asset_count: images.rows.length,
    manifest_count: manifestCount,
    payload_bytes: payloads.bytes,
    payload_count: payloads.count,
    referenced_bytes: images.referencedBytes,
  }
  for (const [key, value] of Object.entries(expected)) {
    if (canonicalInteger(metadata[key], key) !== value) fail('corrupt', `The city and settlement art ${key} total is incorrect.`, { expected: value })
  }
}

function pngSize(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.readUInt32BE(8) !== 13
    || bytes.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function webpSize(bytes) {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP'
    || bytes.readUInt32LE(4) !== bytes.length - 8) return null
  const type = bytes.toString('ascii', 12, 16)
  const data = 20
  if (type === 'VP8X') return { width: readUInt24LE(bytes, data + 4) + 1, height: readUInt24LE(bytes, data + 7) + 1 }
  if (type === 'VP8 ' && bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a) {
    return { width: bytes.readUInt16LE(data + 6) & 0x3fff, height: bytes.readUInt16LE(data + 8) & 0x3fff }
  }
  if (type === 'VP8L' && bytes[data] === 0x2f) {
    const bits = bytes.readUInt32LE(data + 1)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  return null
}

function readUInt24LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort(compareCodeUnits).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function canonicalInteger(raw, key) {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    fail('incompatible', `The city and settlement art metadata ${key} is not a whole number.`)
  }
  return Number(raw)
}

function parseJson(text, label) {
  try {
    return JSON.parse(text)
  } catch {
    fail('incompatible', `The city and settlement art ${label} is not valid JSON.`)
  }
}

function countRows(database, table) {
  return database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function sameList(first, second) {
  return first.length === second.length && first.every((value, index) => value === second[index])
}

function compareCodeUnits(first, second) {
  return first < second ? -1 : first > second ? 1 : 0
}

function fail(code, message, details = {}) {
  throw new WorldSettlementArtPackError(code, message, details)
}
