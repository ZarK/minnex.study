import { DatabaseSync } from 'node:sqlite'

import { findResourceDefinition } from '../../resource-catalog.mjs'
import { isValidInternalYear, MINIMUM_INTERNAL_YEAR, maximumInternalYear } from './calendar.mjs'
import { createSettlementArtStyles } from './settlement-art-style.mjs'
import {
  WORLD_SETTLEMENT_ART_APPLICATION_ID,
  WORLD_SETTLEMENT_ART_DATABASE_ASSET_ID,
  WORLD_SETTLEMENT_ART_REGISTERS,
  WORLD_SETTLEMENT_ART_RESOURCE_ID,
  WORLD_SETTLEMENT_ART_SCHEMA_VERSION,
} from './world-settlement-art-schema.mjs'

const ASSET_KEY_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/
const SETTLEMENT_FEATURE_PATTERN = /^(?:settlement|landmark|pleiades):[^\s/]{1,200}$/u
const REGISTER_SET = new Set(WORLD_SETTLEMENT_ART_REGISTERS)
const DECORATION_SOURCE_ID = 'memex-map-decor-program'
// The project's own art, as a reader sees it credited; the pack names these records after the
// build manifests behind them.
const PROJECT_SOURCE_NAMES = Object.freeze({
  'memex-settlement-art-program': 'Minnex Study settlement drawings',
  [DECORATION_SOURCE_ID]: 'Minnex Study map decorations',
})

// Serves the installed city and settlement art pack: the illustration a place's card shows,
// chosen from the pack's reviewed tables for the place and year (settlement-art-style.mjs), the
// image bytes behind it, and the map decorations' rules. The pack stays open between requests
// and lets go before a removal deletes its file. Without the pack every answer says so and the
// card and the map simply go without its art.
export class WorldSettlementArtService {
  constructor(store, { worldAtlas = null, resource = undefined } = {}) {
    this.store = store
    this.worldAtlas = worldAtlas
    this.resourceOverride = resource
    this.open = null
    this.opening = null
    this.resourceRevision = 0
  }

  markResourcesDirty() {
    // Bump the revision before closing so an open already under way cannot publish the pack
    // that was active before an install, update, or removal finished.
    this.resourceRevision += 1
    return this.closeOpenPack().catch(() => undefined)
  }

  markResourceDirty(resourceId) {
    if (!resourceId || resourceId === WORLD_SETTLEMENT_ART_RESOURCE_ID) {
      return this.markResourcesDirty()
    }
    return Promise.resolve()
  }

  async meta() {
    try {
      const open = await this.ensureOpen()
      return {
        available: true,
        buildFingerprint: open.buildFingerprint,
        decorations: open.decorations,
        decorationCredit: open.sources.get(DECORATION_SOURCE_ID) ? sourceCredit(open.sources.get(DECORATION_SOURCE_ID)) : null,
      }
    } catch (error) {
      if (!isUnavailable(error)) throw error
      return { available: false, buildFingerprint: null, decorations: [], decorationCredit: null }
    }
  }

  async image(buildFingerprint, register, assetKey) {
    if (!FINGERPRINT_PATTERN.test(String(buildFingerprint))) throw requestProblem(400, 'invalid-shape', 'The art build fingerprint is invalid.')
    if (!REGISTER_SET.has(register)) throw requestProblem(400, 'invalid-shape', 'That art size is not available.')
    if (!ASSET_KEY_PATTERN.test(String(assetKey))) throw requestProblem(400, 'invalid-shape', 'That art name is invalid.')
    const open = await this.ensureOpen()
    // Image addresses carry the pack build, so an address saved from an earlier pack never
    // serves a different drawing under the same name.
    if (open.buildFingerprint !== buildFingerprint) throw requestProblem(404, 'not-found', 'That art is from a pack that is no longer installed.')
    const row = open.database.prepare(`
      SELECT image_payloads.sha256, image_payloads.media_type, image_payloads.byte_count, image_payloads.payload
      FROM images
      JOIN image_payloads ON image_payloads.sha256 = images.payload_sha256
      WHERE images.asset_key = ? AND images.register = ?
    `).get(assetKey, register)
    if (!row) throw requestProblem(404, 'not-found', 'That art is not in the installed pack.')
    return { sha256: row.sha256, contentType: row.media_type, byteCount: row.byte_count, bytes: Buffer.from(row.payload) }
  }

  // The illustration for a city's card in a year, or why there is none.
  async portrait(searchParams, { signal } = {}) {
    const featureId = String(searchParams.get('feature') ?? '')
    if (!SETTLEMENT_FEATURE_PATTERN.test(featureId)) throw requestProblem(400, 'invalid-shape', 'feature must be a city or place on the world map.')
    const year = parseArtYear(searchParams)
    let open
    try {
      open = await this.ensureOpen()
    } catch (error) {
      if (!isUnavailable(error)) throw error
      return { available: false, buildFingerprint: null, portrait: null, reason: 'not-installed' }
    }
    if (!this.worldAtlas) return { available: true, buildFingerprint: open.buildFingerprint, portrait: null, reason: 'no-map' }
    const detail = await this.worldAtlas.feature(featureId, new URLSearchParams({ year: String(year) }), { signal })
    const result = await this.portraitForDetail(open, detail, year, { signal })
    return { available: true, buildFingerprint: open.buildFingerprint, ...result }
  }

  async portraitForDetail(open, detail, year, { signal } = {}) {
    // A notable place that is a city or an ancient site is drawn as a settlement of its region,
    // joined to the pack's review by its Wikidata identifier.
    const drawnPlace = detail?.kind === 'place' && (detail.placeClass === 'city' || detail.placeClass === 'site')
    if ((detail?.kind !== 'settlement' && !drawnPlace) || detail.time?.activeAtYear === false) return { portrait: null, reason: 'not-on-map' }
    const longitude = detail.location?.longitude
    const latitude = detail.location?.latitude
    const [system, value] = [String(detail.id).slice(0, String(detail.id).indexOf(':')), String(detail.id).slice(String(detail.id).indexOf(':') + 1)]
    const identities = drawnPlace
      ? [{ system: system === 'pleiades' ? 'pleiades' : 'wikidata', value }]
      : (detail.identityClaims ?? []).map((identity) => ({ system: identity.system, value: String(identity.value) }))
    const settlement = { key: String(detail.id).slice(String(detail.id).indexOf(':') + 1), identities, longitude, latitude }
    // Only a place the pack reviews in a realm's tradition ever needs its realms looked up.
    const realmIdentities = open.styles.realmIdentitiesFor(settlement, year)
    const realmsAsked = realmIdentities.wikidataIds.length + realmIdentities.seshatIds.length + realmIdentities.sourceRecords.length > 0
    const realms = realmsAsked && Number.isFinite(longitude) && Number.isFinite(latitude)
      ? await this.worldAtlas.territoriesAt({ longitude, latitude, year, ...realmIdentities }, { signal })
      : []
    const population = typeof detail.populationValue === 'number' ? detail.populationValue : null
    const choice = open.styles.portraitFor({ settlement, year, population, realms })
    if (choice.status !== 'styled') return { portrait: null, reason: choice.reason }
    const image = (register) => {
      const row = open.portraitSizes.get(`${choice.assetKey}@${register}`)
      return row ? { url: settlementArtImageUrl(open.buildFingerprint, register, choice.assetKey), width: row.width, height: row.height } : null
    }
    return {
      portrait: {
        assetKey: choice.assetKey,
        family: choice.family,
        era: choice.era,
        sizeClass: choice.sizeClass,
        sizeBasis: choice.sizeBasis,
        population: choice.sizeBasis === 'population' ? population : null,
        populationYear: choice.sizeBasis === 'population' ? detail.populationYear ?? null : null,
        basis: choice.basis,
        realm: choice.realm,
        note: choice.note,
        sources: choice.sourceIds.map((id) => open.sources.get(id)).filter(Boolean).map(sourceCredit),
        images: { inspector: image('inspector'), region: image('region') },
      },
      reason: null,
    }
  }

  async ensureOpen() {
    if (this.open?.resourceRevision === this.resourceRevision) return this.open
    const resource = this.resourceOverride ?? findResourceDefinition(WORLD_SETTLEMENT_ART_RESOURCE_ID)
    if (!resource) throw resourceProblem('not-installed', 'The city and settlement art pack is not installed.')
    const resourceRevision = this.resourceRevision
    if (this.opening) {
      if (this.opening.resourceRevision === resourceRevision) return this.opening.promise
      return this.opening.promise.catch(() => undefined).then(() => this.ensureOpen())
    }
    const attempt = { resourceRevision, promise: null }
    attempt.promise = this.openPack(resource, resourceRevision).finally(() => {
      if (this.opening === attempt) this.opening = null
    })
    this.opening = attempt
    return attempt.promise
  }

  async openPack(resource, resourceRevision) {
    await this.store.requireServableState(resource)
    await this.closeOpenPack()
    const changed = () => resourceProblem('unavailable', 'The city and settlement art pack changed while it was opening.')
    if (resourceRevision !== this.resourceRevision) throw changed()
    const asset = await this.store.openVerifiedInstalledAsset(resource.id, resource.validator?.databaseAssetId ?? WORLD_SETTLEMENT_ART_DATABASE_ASSET_ID)
    let database
    try {
      database = new DatabaseSync(asset.path, { readOnly: true })
      database.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;')
      const applicationId = database.prepare('PRAGMA application_id').get().application_id
      const schemaVersion = database.prepare('PRAGMA user_version').get().user_version
      if (applicationId !== WORLD_SETTLEMENT_ART_APPLICATION_ID || schemaVersion !== WORLD_SETTLEMENT_ART_SCHEMA_VERSION) {
        throw resourceProblem('incompatible', 'The installed city and settlement art pack does not match the supported schema.')
      }
      const buildFingerprint = database.prepare("SELECT value FROM pack_metadata WHERE key = 'build_fingerprint'").get()?.value
      if (!FINGERPRINT_PATTERN.test(buildFingerprint ?? '')) throw resourceProblem('incomplete', 'The installed city and settlement art pack has no build fingerprint.')
      const review = readSettlementArtReview(database)
      const portraitSizes = new Map(database.prepare(`
        SELECT images.asset_key, images.register, image_payloads.width, image_payloads.height
        FROM images
        JOIN image_payloads ON image_payloads.sha256 = images.payload_sha256
        WHERE images.kind = 'portrait' AND images.register IN ('inspector', 'region')
      `).all().map((row) => [`${row.asset_key}@${row.register}`, { width: row.width, height: row.height }]))
      const portraitKeys = new Set([...portraitSizes.keys()].filter((key) => key.endsWith('@inspector')).map((key) => key.slice(0, -'@inspector'.length)))
      if (resourceRevision !== this.resourceRevision) throw changed()
      this.open = {
        database,
        guardHandle: asset.handle,
        resourceRevision,
        buildFingerprint,
        sources: review.sources,
        decorations: Object.freeze(review.decorRules.filter((rule) => rule.kind === 'flourish').map((rule) => Object.freeze(decorationRule(rule)))),
        styles: createSettlementArtStyles(review, portraitKeys),
        portraitSizes,
      }
      return this.open
    } catch (error) {
      database?.close()
      await asset.handle.close().catch(() => undefined)
      if (error?.resourceFailure) throw error
      throw resourceProblem('incompatible', 'The installed city and settlement art pack could not be opened.')
    }
  }

  async closeOpenPack() {
    const previous = this.open
    this.open = null
    if (!previous) return
    try { previous.database.close() } finally { await previous.guardHandle.close().catch(() => undefined) }
  }

  async close() {
    this.resourceRevision += 1
    await this.closeOpenPack()
  }
}

// The reviewed tables the style choice reads, in the shape settlement-art-style.mjs takes.
export function readSettlementArtReview(database) {
  const json = (text, fallback) => {
    try { return JSON.parse(text) } catch { return fallback }
  }
  const sources = new Map(database.prepare('SELECT id, json_text FROM review_sources ORDER BY id').all()
    .map((row) => [row.id, json(row.json_text, null)])
    .filter(([, source]) => source && typeof source === 'object'))
  const noteOf = (metadata) => (typeof metadata.uncertainty === 'string' ? metadata.uncertainty : typeof metadata.note === 'string' ? metadata.note : null)
  return {
    sources,
    eraBands: database.prepare('SELECT family, era, start_year, end_year, source_ids_json FROM era_bands ORDER BY row_number').all().map((row) => ({
      family: row.family,
      era: row.era,
      startYear: row.start_year,
      endYear: row.end_year,
      sourceIds: json(row.source_ids_json, []),
    })),
    settlementMappings: database.prepare('SELECT * FROM settlement_mappings ORDER BY row_number').all().map((row) => {
      const metadata = json(row.metadata_json, {})
      return {
        settlementKey: row.settlement_key,
        family: row.family,
        era: row.era,
        startYear: row.start_year,
        endYear: row.end_year,
        sizeOverride: row.size_override,
        sourceIds: json(row.source_ids_json, []),
        identityIds: Array.isArray(metadata.identityIds) ? metadata.identityIds.map(String) : [],
        note: noteOf(metadata),
      }
    }),
    territoryMappings: database.prepare('SELECT * FROM territory_mappings ORDER BY row_number').all().map((row) => ({
      sourceId: row.source_id,
      sourceRecord: row.source_record,
      seshatId: row.seshat_id,
      wikidataId: row.wikidata_id,
      family: row.family,
      era: row.era,
      startYear: row.start_year,
      endYear: row.end_year,
      sourceIds: json(row.source_ids_json, []),
      note: noteOf(json(row.metadata_json, {})),
    })),
    decorRules: database.prepare('SELECT rule_key, source_ids_json, json_text FROM decor_rules ORDER BY rule_key').all()
      .map((row) => ({ ...json(row.json_text, {}), sourceIds: json(row.source_ids_json, []) })),
  }
}

export function settlementArtImageUrl(buildFingerprint, register, assetKey) {
  return `/api/atlas/world/settlement-art/images/${buildFingerprint}/${register}/${assetKey}`
}

function decorationRule(rule) {
  return {
    id: rule.id,
    kind: 'flourish',
    flourishKind: rule.flourishKind,
    assetKey: rule.assetKey,
    startYear: rule.startYear,
    endYear: rule.endYear,
    longitudeRanges: rule.longitudeRanges,
    latitudeRange: rule.latitudeRange,
    waterOnly: rule.waterOnly,
    priority: rule.priority,
    scale: rule.scale,
  }
}

// A source as the card credits it. Only web addresses become links; the pack's own program
// records point into its build tree.
function sourceCredit(source) {
  const web = (value) => (typeof value === 'string' && /^https:\/\//u.test(value) ? value : null)
  return {
    id: source.id,
    name: PROJECT_SOURCE_NAMES[source.id] ?? source.name,
    rights: source.rights,
    attribution: typeof source.attribution === 'string' ? source.attribution : null,
    url: web(source.sourceUrl),
    licenseUrl: web(source.licenseUrl),
    retrievedAt: typeof source.retrievedAt === 'string' ? source.retrievedAt : null,
  }
}

function parseArtYear(searchParams) {
  const raw = searchParams.get('year')
  if (raw === null || !/^-?\d+$/.test(raw)) throw requestProblem(400, 'invalid-shape', 'year must be an integer.')
  const year = Number(raw)
  if (!isValidInternalYear(year)) {
    throw requestProblem(400, 'invalid-shape', `year must be between ${MINIMUM_INTERNAL_YEAR} and ${maximumInternalYear()}.`)
  }
  return year
}

function isUnavailable(error) {
  return ['not-installed', 'incomplete', 'corrupt', 'incompatible', 'unavailable'].includes(error?.resourceFailure?.code)
}

function requestProblem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

function resourceProblem(code, message) {
  const error = new Error(message)
  error.resourceFailure = { code, message }
  return error
}
