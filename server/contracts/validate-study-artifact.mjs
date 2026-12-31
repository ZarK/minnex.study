// Deterministic validator oracle for Minnex Study open data contracts.
// Uses runtime-staged Zod schemas plus domain cross-reference, cycle,
// licensing-tier, OS-safe path, and zero-excerpt copyright invariants.

import { appendAll } from '../array-safe.mjs'
import { z } from 'zod'

export const SUPPORTED_STUDY_FORMATS = Object.freeze([
  'minnex.catalog/1',
  'minnex.study-world/1',
  'minnex.study-world-extension/1',
  'minnex.study-corpus/1',
  'minnex.work-names/4',
  'minnex.work-names/3',
  'minnex.study-lineage/1',
  'minnex.pack/1',
  'azgaar-import/1',
])

export const SEMANTIC_LAYER_SLOT_IDS = Object.freeze([
  'polities',
  'settlements',
  'sites',
  'detail-network',
  'environment',
  'traces',
  'reference-frame',
  'relief',
  'imagery',
  'craft',
])

export const SURFACE_KINDS = Object.freeze([
  'celestial-overview',
  'globe',
  'continent',
  'structure',
])

export const TRUST_TIERS = Object.freeze(['official', 'publisher', 'local'])

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/u
const SHA256_RE = /^[0-9a-f]{64}$/u
const ENTITY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/u
const CANONICAL_ENTITY_ID_RE = /^(?:wikidata:Q[0-9]+|pleiades:[0-9]+|geonames:[0-9]+|world:[a-z0-9][a-z0-9._-]{0,63}:(?:person|place|event|group|house|office):[a-z0-9][a-z0-9._-]{0,127}|work:[a-z0-9][a-z0-9._-]{0,63}:(?:person|place|event|group):[a-z0-9][a-z0-9._-]{0,127}|[a-z][a-z0-9-]{1,31}:[A-Za-z0-9._:-]{1,160})$/u
const QID_RE = /^Q[0-9]+$/u
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/u
const DATE_OR_DATETIME_RE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/u
const CAPABILITY_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/u
const WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(?:\.[^/]*)?$/iu
const FORBIDDEN_PATH_CHAR_RE = /[\\:*?"<>|]/u
const TITLE_ABBREV_RE = /\b(?:St|SS|Ste|Sta|Dr|Mr|Mrs|Ms|Mme|Mlle|Mgr|Fr|Mt|Sr|Jr|Rev|Hon|Gen|Col|Capt|Maj|Lt|Sgt|Adm|Gov|Pres|Sen|Prof|Univ|Soc|ed|vol|ch|pp?|cf|no|Herod|Xenoph)\.$/iu
const ROMAN_NUMERAL_ABBREV_RE = /^(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})\.$/

const EXCERPT_FIELD_NAMES = new Set([
  'excerpt', 'excerpts', 'quote', 'quotes', 'quotetext', 'context', 'contexts',
  'snippet', 'snippets', 'passage', 'passages', 'sentence', 'sentences',
  'text', 'prose', 'paragraph', 'paragraphs', 'body',
])

const NC_ND_SPDX_RE = /(?:^|[^A-Za-z])(?:NC|ND)(?:$|[^A-Za-z])|non-?commercial|no-?derivatives/iu
const PERSONAL_LICENSE_RE = /^LicenseRef-User-Personal$/iu
const UNPINNED_BRANCH_URL_RE = /^https:\/\/(?:raw\.githubusercontent\.com\/[^/]+\/[^/]+\/(?:main|master)\/|huggingface\.co\/[^/]+\/[^/]+\/resolve\/(?:main|master)\/)/iu

const WORK_NAMES_LISTS = Object.freeze([
  ['people', 'person'],
  ['places', 'place'],
  ['events', 'event'],
  ['groups', 'group'],
])

function issue(path, code, message, hint) {
  return { path, code, message, hint }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isHttpsUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && parsed.hostname.length > 0
  } catch {
    return false
  }
}

function hasControlChar(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

/**
 * Checks whether a relative pack file path satisfies the cross-OS path rules
 * from minnex.core contracts/packs.md.
 */
export function isSafePackRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 260) return false
  if (value.startsWith('/') || value.endsWith('/')) return false
  const segments = value.split('/')
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') return false
    if (FORBIDDEN_PATH_CHAR_RE.test(segment) || hasControlChar(segment)) return false
    if (segment.endsWith('.') || segment.endsWith(' ')) return false
    if (WINDOWS_RESERVED_RE.test(segment)) return false
  }
  return true
}

/**
 * Detects whether a license SPDX expression or limit list includes NC or ND terms.
 */
export function hasNcOrNdTerms(license) {
  if (!isPlainObject(license)) return false
  if (typeof license.spdx === 'string' && NC_ND_SPDX_RE.test(license.spdx)) return true
  if (Array.isArray(license.limits)) {
    return license.limits.some((entry) => typeof entry === 'string' && NC_ND_SPDX_RE.test(entry))
  }
  return false
}

/**
 * Validates a license object against a Study trust tier (official, publisher, or local).
 */
export function validateLicenseForTier(license, trustTier = 'official', pathPrefix = 'license') {
  const errors = []
  const warnings = []
  if (!isPlainObject(license)) {
    errors.push(issue(pathPrefix, 'license_missing', 'License object is required.', 'Provide an SPDX expression, commercial flag, limits, attribution, and acceptance mode.'))
    return { errors, warnings }
  }
  const spdx = typeof license.spdx === 'string' ? license.spdx.trim() : ''
  const commercial = license.commercial
  if (!spdx || spdx.toLowerCase() === 'unknown' || commercial === 'unknown') {
    errors.push(issue(`${pathPrefix}.spdx`, 'license_unknown', 'Packs with an unknown SPDX license or commercial status are refused.', 'Set a concrete SPDX identifier (or LicenseRef-<Slug>) and commercial status ("allowed" or "restricted").'))
  }
  if (license.acceptance === 'required') {
    if (typeof license.file !== 'string' || !isSafePackRelativePath(license.file)) {
      errors.push(issue(`${pathPrefix}.file`, 'license_file_required', 'acceptance: "required" requires an OS-safe relative license file path.', 'Include a relative path such as "LICENSE.txt" and ship that file in the pack.'))
    }
  }
  const isPersonal = PERSONAL_LICENSE_RE.test(spdx)
  if (trustTier === 'official') {
    if (isPersonal) {
      errors.push(issue(`${pathPrefix}.spdx`, 'license_personal_not_allowed', 'LicenseRef-User-Personal is only permitted in the local trust tier, never official.', 'Use a public-domain or open SPDX license (CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0) or switch trustTier to "local".'))
    }
    if (hasNcOrNdTerms(license)) {
      errors.push(issue(`${pathPrefix}.spdx`, 'license_nc_nd_forbidden', 'Official catalog packs cannot carry Non-Commercial (NC) or No-Derivatives (ND) restrictions.', 'Select a CC0, CC BY, CC BY-SA, or Public Domain source, or publish via a third-party publisher feed.'))
    }
    if (commercial === 'restricted' && !isPersonal && !hasNcOrNdTerms(license)) {
      warnings.push(issue(`${pathPrefix}.commercial`, 'license_restricted_review', 'Official pack declares commercial: "restricted".', 'Confirm this pack has a documented first-party allow entry in minnex-licenses.json.'))
    }
  } else if (trustTier === 'publisher') {
    if (isPersonal) {
      errors.push(issue(`${pathPrefix}.spdx`, 'license_personal_not_allowed', 'LicenseRef-User-Personal is reserved for private device-local packs, not shared publisher feeds.', 'Use a publisher license id (such as LicenseRef-PublisherName-Reader) with acceptance: "required".'))
    }
    if ((commercial === 'restricted' || spdx.startsWith('LicenseRef-')) && license.acceptance !== 'required') {
      warnings.push(issue(`${pathPrefix}.acceptance`, 'publisher_acceptance_recommended', 'Restricted or custom publisher licenses should require explicit reader acceptance.', 'Set acceptance: "required" and include a LICENSE.txt file path in license.file.'))
    }
  }
  return { errors, warnings }
}

// ---- Reusable Zod Schemas -------------------------------------------------------------

const slugSchema = z.string().regex(SLUG_RE, 'Use lowercase letters, digits, dots, hyphens, or underscores (1-64 chars).')
const versionSchema = z.string().regex(VERSION_RE, 'Version must start with an alphanumeric character and stay within 64 chars.')
const sha256Schema = z.string().regex(SHA256_RE, 'Expected a 64-character lowercase hexadecimal SHA-256 digest.')
const httpsUrlSchema = z.string().refine(isHttpsUrl, 'Must be a valid https:// URL.')
const entityIdSchema = z.string().regex(ENTITY_ID_RE, 'Use an identifier without whitespace or control characters.')
const langSchema = z.string().regex(LANG_RE, 'Expected an ISO 639 / BCP-47 language tag such as "eng" or "nob".')
const trustTierSchema = z.enum(TRUST_TIERS)
const positionSchema = z.tuple([z.number().finite(), z.number().finite()])

const licenseObjectSchema = z.object({
  spdx: z.string().min(1).max(200),
  url: httpsUrlSchema.optional(),
  file: z.string().min(1).max(260).optional(),
  commercial: z.enum(['allowed', 'restricted', 'unknown']),
  limits: z.array(z.string().min(1).max(300)),
  attribution: z.string().max(1000).nullable(),
  acceptance: z.enum(['required', 'none']),
}).strict()

// 1. minnex.catalog/1
const catalogAssetSchema = z.object({
  id: slugSchema,
  name: z.string().min(1).max(260),
  path: z.string().min(1).max(260).optional(),
  url: httpsUrlSchema.optional(),
  sha256: sha256Schema,
  bytes: z.number().int().min(1),
  mediaType: z.string().min(1).max(120).optional(),
  role: z.string().min(1).max(64).optional(),
  allowedRedirectHosts: z.array(z.string().min(1).max(253)).optional(),
}).strict()

const catalogPackSchema = z.object({
  id: slugSchema,
  version: versionSchema,
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000),
  worldId: slugSchema,
  surfaceId: slugSchema.optional(),
  trustTier: trustTierSchema.optional(),
  packKind: z.enum(['corpus', 'map', 'world', 'lineage', 'work-names', 'terrain', 'data', 'model', 'tool']),
  category: z.enum([
    'religions-and-scriptures', 'classical', 'myths-and-sagas', 'historical-novels',
    'histories-and-chronicles', 'travels-and-expeditions', 'other-books', 'maps', 'worlds', 'lineages',
  ]).optional(),
  starter: z.boolean().optional(),
  tierGroup: slugSchema.optional(),
  tier: z.enum(['compact', 'low', 'default', 'high', 'full']).optional(),
  tierLabel: z.string().min(1).max(120).optional(),
  language: langSchema.optional(),
  languageName: z.string().min(1).max(80).optional(),
  sourceName: z.string().min(1).max(200).optional(),
  sourceUrl: httpsUrlSchema.optional(),
  estimatedDownloadBytes: z.number().int().min(0).optional(),
  requiredDiskBytes: z.number().int().min(0).optional(),
  license: licenseObjectSchema,
  assets: z.array(catalogAssetSchema).min(1),
}).strict()

const catalogSchema = z.object({
  format: z.literal('minnex.catalog/1'),
  id: slugSchema,
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000).optional(),
  version: versionSchema,
  revision: z.number().int().min(1).optional(),
  updatedAt: z.string().regex(DATE_OR_DATETIME_RE).optional(),
  trustTier: trustTierSchema,
  publisher: z.object({
    name: z.string().min(1).max(200),
    homepage: httpsUrlSchema,
    licensePolicyUrl: httpsUrlSchema.optional(),
    contactUrl: httpsUrlSchema.optional(),
  }).strict(),
  packs: z.array(catalogPackSchema),
  withdrawn: z.array(z.object({
    id: slugSchema,
    reason: z.string().min(1).max(500),
    since: z.string().min(4).max(40).optional(),
  }).strict()).optional(),
}).strict()

// 2. minnex.study-world/1
const semanticLayerSlotSchema = z.object({
  label: z.string().min(1).max(120),
  description: z.string().min(1).max(400).optional(),
  sourceAsset: z.string().min(1).max(260).optional(),
  sourceFormat: z.enum([
    'geojson', 'pmtiles-vector', 'pmtiles-raster', 'pmtiles-dem',
    'raster-image', 'heightmap-png', 'sqlite', 'procedural',
  ]).optional(),
  timeBehavior: z.enum(['follows-tick', 'follows-year', 'nearest-snapshot', 'all-times', 'reference']).optional(),
  defaultVisible: z.boolean().optional(),
  defaultOpacity: z.number().min(0).max(1).optional(),
  defaultBlend: z.enum(['tint', 'multiply', 'soft-light']).optional(),
  elevationEncoding: z.enum(['terrarium', 'mapbox', 'grayscale-heightmap']).optional(),
  elevationRangeMeters: z.tuple([z.number().finite(), z.number().finite()]).optional(),
  optionalPackId: slugSchema.optional(),
}).strict()

const semanticLayersSchema = z.object({
  polities: semanticLayerSlotSchema.optional(),
  settlements: semanticLayerSlotSchema.optional(),
  sites: semanticLayerSlotSchema.optional(),
  'detail-network': semanticLayerSlotSchema.optional(),
  environment: semanticLayerSlotSchema.optional(),
  traces: semanticLayerSlotSchema.optional(),
  'reference-frame': semanticLayerSlotSchema.optional(),
  relief: semanticLayerSlotSchema.optional(),
  imagery: semanticLayerSlotSchema.optional(),
  craft: semanticLayerSlotSchema.optional(),
}).strict()

const spatialSchema = z.discriminatedUnion('crs', [
  z.object({
    crs: z.literal('spherical-lonlat'),
    radiusKm: z.number().positive().optional(),
    bounds: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
    defaultCenter: positionSchema.optional(),
    defaultZoom: z.number().min(0).max(24).optional(),
    minZoom: z.number().min(0).max(24).optional(),
    maxZoom: z.number().min(0).max(24).optional(),
  }).strict(),
  z.object({
    crs: z.literal('planar-bounds'),
    bounds: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
    unitScaleKm: z.number().positive(),
    origin: z.enum(['bottom-left', 'top-left', 'center']).optional(),
    defaultCenter: positionSchema.optional(),
    defaultZoom: z.number().min(0).max(24).optional(),
    minZoom: z.number().min(0).max(24).optional(),
    maxZoom: z.number().min(0).max(24).optional(),
  }).strict(),
])

const scrubberMilestoneSchema = z.object({
  tick: z.number().int(),
  label: z.string().min(1).max(120),
  description: z.string().min(1).max(400).optional(),
  surfaceId: slugSchema.optional(),
}).strict()

const surfacePortalSchema = z.object({
  portalId: slugSchema,
  label: z.string().min(1).max(120),
  fromPosition: positionSchema,
  fromLevelId: slugSchema.optional(),
  targetSurfaceId: slugSchema,
  targetPosition: positionSchema.optional(),
  targetLevelId: slugSchema.optional(),
  targetZoom: z.number().min(0).max(24).optional(),
  kind: z.enum(['landing-site', 'orbital-transfer', 'region-zoom', 'interior-entry', 'warp-lane', 'stairwell']).optional(),
}).strict()

const worldSurfaceSchema = z.object({
  surfaceId: slugSchema,
  parentSurfaceId: slugSchema.nullable().optional(),
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(500).optional(),
  kind: z.enum(SURFACE_KINDS),
  defaultTick: z.number().int().optional(),
  timelineBounds: z.object({
    minTick: z.number().int(),
    maxTick: z.number().int(),
  }).strict().optional(),
  scrubberMilestones: z.array(scrubberMilestoneSchema).optional(),
  levels: z.array(z.object({
    levelId: slugSchema,
    label: z.string().min(1).max(120),
    elevationOrder: z.number().int(),
    default: z.boolean().optional(),
    floorplanAsset: z.string().min(1).max(260).optional(),
  }).strict()).min(1).optional(),
  spatial: spatialSchema,
  semanticLayers: semanticLayersSchema,
  craft: z.object({
    waterLines: z.boolean().optional(),
    coastalRipples: z.boolean().optional(),
    periodShips: z.boolean().optional(),
    decals: z.boolean().optional(),
    graticule: z.boolean().optional(),
    compassRose: z.boolean().optional(),
    engravedMapArt: z.boolean().optional(),
  }).strict().optional(),
  stylePresets: z.array(z.object({
    id: slugSchema,
    label: z.string().min(1).max(80),
    groundHex: z.string().regex(HEX_COLOR_RE).optional(),
    waterHex: z.string().regex(HEX_COLOR_RE).optional(),
    inkHex: z.string().regex(HEX_COLOR_RE).optional(),
    accentHex: z.string().regex(HEX_COLOR_RE).optional(),
    reliefOn: z.boolean().optional(),
  }).strict()).optional(),
  portals: z.array(surfacePortalSchema).optional(),
}).strict()

const studyWorldSchema = z.object({
  format: z.literal('minnex.study-world/1'),
  worldId: slugSchema,
  version: versionSchema,
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000),
  defaultSurfaceId: slugSchema,
  entityNamespace: z.string().regex(/^world:[a-z0-9][a-z0-9._-]{0,63}$/u, 'Use canonical world:<worldId> namespace.'),
  trustTier: trustTierSchema.optional(),
  license: licenseObjectSchema.optional(),
  calendar: z.object({
    id: slugSchema,
    label: z.string().min(1).max(120),
    unitLabel: z.string().min(1).max(40).optional(),
    epochTick: z.number().int(),
    minTick: z.number().int(),
    maxTick: z.number().int(),
    defaultTick: z.number().int(),
    eras: z.array(z.object({
      id: slugSchema,
      label: z.string().min(1).max(120),
      shortLabel: z.string().min(1).max(24),
      direction: z.enum(['down', 'up']),
      startTick: z.number().int().nullable(),
      endTick: z.number().int().nullable(),
      displayOrigin: z.number().int().min(0).max(1).optional(),
    }).strict()).min(1),
    scrubberMilestones: z.array(scrubberMilestoneSchema),
  }).strict(),
  surfaces: z.array(worldSurfaceSchema).min(1),
}).strict()

// 2b. minnex.study-world-extension/1 (contributes surfaces & portals onto an existing world such as "earth")
const studyWorldExtensionSchema = z.object({
  format: z.literal('minnex.study-world-extension/1'),
  extensionId: slugSchema,
  extendsWorldId: slugSchema,
  version: versionSchema,
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000),
  trustTier: trustTierSchema.optional(),
  license: licenseObjectSchema.optional(),
  surfaces: z.array(worldSurfaceSchema).min(1),
  attachPortals: z.array(z.object({
    fromSurfaceId: slugSchema,
    portal: surfacePortalSchema,
  }).strict()).optional(),
}).strict()

// 3. minnex.study-corpus/1
const studyCorpusSchema = z.object({
  format: z.literal('minnex.study-corpus/1'),
  worldId: slugSchema,
  workId: slugSchema,
  title: z.string().min(1).max(300),
  originalTitle: z.string().min(1).max(300).optional(),
  author: z.union([z.string().min(1).max(200), z.array(z.string().min(1).max(200)).min(1)]),
  language: langSchema.optional(),
  category: z.enum([
    'religions-and-scriptures', 'classical', 'myths-and-sagas', 'historical-novels',
    'histories-and-chronicles', 'travels-and-expeditions', 'other-books',
  ]).optional(),
  summary: z.string().min(1).max(1000).optional(),
  firstPublished: z.number().int().optional(),
  setting: z.object({
    startTick: z.number().int().optional(),
    endTick: z.number().int().optional(),
    startYear: z.number().int().optional(),
    endYear: z.number().int().optional(),
    surfaceId: slugSchema.optional(),
    region: z.string().min(1).max(120).optional(),
    label: z.string().min(1).max(200).optional(),
  }).strict().optional(),
  editions: z.array(z.object({
    editionId: slugSchema,
    label: z.string().min(1).max(200),
    language: langSchema,
    translator: z.string().min(1).max(200).optional(),
    format: z.enum([
      'chaptered-json', 'epub', 'gutenberg-text', 'gutenberg-html', 'standard-ebooks',
      'markdown', 'html', 'tei-xml', 'usfm', 'wikisource-pages', 'wikisource-mainspace',
      'runeberg', 'plain-text',
    ]),
    entryAsset: z.string().min(1).max(260),
    assets: z.array(z.object({
      id: slugSchema,
      path: z.string().min(1).max(260),
      bytes: z.number().int().min(1).optional(),
      sha256: sha256Schema.optional(),
    }).strict()).optional(),
    chapters: z.number().int().min(1).optional(),
    units: z.number().int().min(1).optional(),
    words: z.number().int().min(0).optional(),
  }).strict()).min(1),
  namesAsset: z.union([
    z.string().min(1).max(260),
    z.object({
      path: z.string().min(1).max(260),
      format: z.enum(['minnex.work-names/3', 'minnex.work-names/4']).optional(),
      sha256: sha256Schema.optional(),
      bytes: z.number().int().min(1).optional(),
    }).strict(),
  ]).optional(),
  trustTier: trustTierSchema.optional(),
  license: licenseObjectSchema.optional(),
}).strict()

// 4. minnex.work-names/4 (& backward-compatible v3)
const workNamesIdentitySchema = z.object({
  id: z.string().regex(CANONICAL_ENTITY_ID_RE, 'Use canonical <authority>:<id> syntax.').optional(),
  qid: z.string().regex(QID_RE, 'Legacy qid must match Q<digits>.').optional(),
  label: z.string().min(1).max(160).optional(),
  referenceUrl: httpsUrlSchema.optional(),
}).strict().refine((value) => Boolean(value.id || value.qid), {
  message: 'Identity must include canonical id or legacy qid.',
})

const workNamesPointSchema = z.union([
  z.object({
    lon: z.number().min(-180).max(180),
    lat: z.number().min(-90).max(90),
    worldId: slugSchema.optional(),
    surfaceId: slugSchema.optional(),
    levelId: slugSchema.optional(),
    featureId: z.string().min(1).max(200),
    source: slugSchema,
  }).strict(),
  z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    worldId: slugSchema.optional(),
    surfaceId: slugSchema.optional(),
    levelId: slugSchema.optional(),
    featureId: z.string().min(1).max(200),
    source: slugSchema,
  }).strict(),
])

const workNamesEntrySchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  kind: z.enum(['person', 'place', 'event', 'group']),
  matchNames: z.array(z.string().min(1).max(120)).min(1),
  notNames: z.array(z.string().min(1).max(120)).optional(),
  units: z.array(z.string().min(1).max(120)).min(1).optional(),
  count: z.number().int().min(1).optional(),
  identity: workNamesIdentitySchema.optional(),
  point: workNamesPointSchema.optional(),
  spatialRole: z.enum(['site', 'river', 'sea', 'region', 'country', 'island', 'sector', 'station', 'room']).optional(),
  approximate: z.boolean().optional(),
  confidence: z.string().min(1).max(40),
  rule: z.string().min(1).max(240),
}).strict()

const workNamesSchema = z.object({
  format: z.enum(['minnex.work-names/4', 'minnex.work-names/3']),
  worldId: slugSchema.optional(),
  workId: slugSchema,
  editionId: slugSchema,
  paratextExcluded: z.boolean().optional(),
  builder: z.object({
    id: z.string().min(1).max(120),
    version: z.number().int().min(2),
  }).strict(),
  model: z.object({
    id: z.string().min(1).max(160),
    via: z.string().min(1).max(160),
  }).strict().optional(),
  builtAt: z.string().regex(DATE_OR_DATETIME_RE),
  setting: z.object({
    startTick: z.number().int().optional(),
    endTick: z.number().int().optional(),
    startYear: z.number().int().optional(),
    endYear: z.number().int().optional(),
  }).strict(),
  data: z.array(z.object({
    id: slugSchema,
    version: z.string().min(1).max(200),
    rights: z.string().min(1).max(300),
    attribution: z.string().min(1).max(400),
    url: httpsUrlSchema,
  }).strict()),
  counts: z.object({
    people: z.number().int().min(0),
    places: z.number().int().min(0),
    events: z.number().int().min(0),
    groups: z.number().int().min(0),
    identified: z.number().int().min(0).optional(),
    located: z.number().int().min(0).optional(),
    relations: z.number().int().min(0).optional(),
  }).strict(),
  quality: z.object({
    method: z.string().min(1).max(1000),
    chapters: z.array(z.string().min(1).max(160)).optional(),
    narrativeChapters: z.number().int().min(1).optional(),
    reference: z.object({
      names: z.number().int().min(0),
      recurring: z.number().int().min(0),
    }).strict().optional(),
    coverage: z.number().min(0).max(1).nullable().optional(),
    correctness: z.number().min(0).max(1).nullable().optional(),
    checkedEntries: z.number().int().min(0).optional(),
  }).strict(),
  people: z.array(workNamesEntrySchema),
  places: z.array(workNamesEntrySchema),
  events: z.array(workNamesEntrySchema),
  groups: z.array(workNamesEntrySchema),
  relations: z.array(z.object({
    person: z.string().min(1).max(120),
    place: z.string().min(1).max(120),
    unit: z.string().min(1).max(120),
    role: z.enum(['located-at', 'travels-to', 'departed-from', 'arrived-at', 'passes-through', 'origin-of', 'mentioned-with']),
    frame: z.enum(['current', 'flashback', 'future', 'hypothetical']).optional(),
    seq: z.number().int().min(1).optional(),
    sentence: z.number().int().min(0).optional(),
    confidence: z.enum(['high', 'medium', 'low']).optional(),
    start: z.number().int().min(0).optional(),
    end: z.number().int().min(0).optional(),
  }).strict()).optional(),
  removed: z.array(z.object({
    label: z.string().min(1).max(120),
    kind: z.string().min(1).max(64),
    reason: z.string().min(1).max(240).optional(),
  }).strict()),
}).strict()

// 5. minnex.study-lineage/1
const studyLineageSchema = z.object({
  format: z.literal('minnex.study-lineage/1'),
  worldId: slugSchema,
  version: versionSchema,
  title: z.string().min(1).max(200),
  source: z.string().min(1).max(200).optional(),
  builtAt: z.string().regex(DATE_OR_DATETIME_RE).optional(),
  trustTier: trustTierSchema.optional(),
  license: z.union([z.string().min(1).max(200), licenseObjectSchema]).optional(),
  offices: z.array(z.object({
    officeId: entityIdSchema,
    label: z.string().min(1).max(200),
    realmId: entityIdSchema.optional(),
    realmIds: z.array(entityIdSchema).optional(),
    surfaceId: slugSchema.optional(),
    subordinate: z.boolean().optional(),
    precededBy: z.array(entityIdSchema).optional(),
    continuedBy: z.array(entityIdSchema).optional(),
    referenceUrl: httpsUrlSchema.optional(),
  }).strict()),
  houses: z.array(z.object({
    houseId: entityIdSchema,
    label: z.string().min(1).max(200),
    parentHouseId: entityIdSchema.nullable().optional(),
    foundedTick: z.number().int().optional(),
    dissolvedTick: z.number().int().optional(),
    colorHex: z.string().regex(HEX_COLOR_RE).optional(),
    referenceUrl: httpsUrlSchema.optional(),
  }).strict()),
  people: z.array(z.object({
    personId: entityIdSchema,
    label: z.string().min(1).max(200),
    aliases: z.array(z.string().min(1).max(200)).optional(),
    houseIds: z.array(entityIdSchema).optional(),
    parentIds: z.array(entityIdSchema).optional(),
    spouseIds: z.array(entityIdSchema).optional(),
    birthTick: z.number().int().optional(),
    deathTick: z.number().int().optional(),
    birthPlaceId: entityIdSchema.optional(),
    deathPlaceId: entityIdSchema.optional(),
    summary: z.string().min(1).max(600).optional(),
    referenceUrl: httpsUrlSchema.optional(),
  }).strict()),
  reigns: z.array(z.object({
    reignId: entityIdSchema.optional(),
    personId: entityIdSchema,
    officeId: entityIdSchema,
    realmId: entityIdSchema.optional(),
    startTick: z.number().int().nullable().optional(),
    endTick: z.number().int().nullable().optional(),
    heldAs: z.string().min(1).max(200).optional(),
    precededByPersonId: entityIdSchema.optional(),
    succeededByPersonId: entityIdSchema.optional(),
    referenceUrl: httpsUrlSchema.optional(),
  }).strict()),
}).strict()

// 6. minnex.pack/1
const packSchema = z.object({
  format: z.literal('minnex.pack/1'),
  id: slugSchema,
  version: versionSchema,
  title: z.string().min(1),
  kind: z.enum(['model', 'map', 'data', 'corpus', 'tool']),
  engine: z.enum(['onnx', 'generative', 'files']),
  capabilities: z.array(z.string().regex(CAPABILITY_RE)),
  origin: z.enum(['upstream', 'minnex', 'local']),
  derivedFrom: z.object({
    url: httpsUrlSchema,
    revision: z.string().min(1),
    license: z.string().min(1),
    notice: z.string().min(1),
    trainingData: z.array(z.object({
      name: z.string().min(1),
      url: httpsUrlSchema.optional(),
      license: z.string().min(1).nullable(),
    }).strict()).min(1).optional(),
  }).strict().optional(),
  recipe: z.object({
    from: z.string().min(1),
    bbox: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
    maxZoom: z.number().int().min(0).max(20).optional(),
  }).strict().optional(),
  source: z.object({
    publisher: z.string().min(1),
    homepage: z.string().min(1),
    revision: z.string().min(1),
  }).strict(),
  license: licenseObjectSchema,
  hardware: z.object({
    memoryBytes: z.number().int().min(0).optional(),
    gpuMemoryBytes: z.number().int().min(0).optional(),
    providers: z.array(z.enum(['webgpu', 'coreml', 'cpu'])).optional(),
  }).strict().optional(),
  files: z.array(z.object({
    path: z.string().min(1),
    bytes: z.number().int().min(0),
    sha256: sha256Schema.optional(),
    url: httpsUrlSchema.optional(),
    role: z.string().min(1).optional(),
    parts: z.array(z.object({
      url: httpsUrlSchema,
      bytes: z.number().int().min(1),
      sha256: sha256Schema,
    }).strict()).min(2).optional(),
  }).strict()).min(1),
}).strict()

// 7. azgaar-import/1
const azgaarImportSchema = z.object({
  format: z.literal('azgaar-import/1'),
  worldId: slugSchema,
  surfaceId: slugSchema.optional(),
  title: z.string().min(1).max(200).optional(),
  summary: z.string().min(1).max(1000).optional(),
  trustTier: trustTierSchema.optional(),
  source: z.object({
    mapFile: z.string().min(1).max(260).optional(),
    info: z.object({
      mapName: z.string().min(1).max(200),
      seed: z.union([z.string().min(1), z.number().int()]),
      width: z.number().positive(),
      height: z.number().positive(),
      version: z.string().min(1).max(64).optional(),
      era: z.string().min(1).max(120).optional(),
      eraShort: z.string().min(1).max(24).optional(),
      year: z.number().int().optional(),
    }).passthrough(),
    settings: z.object({
      era: z.string().min(1).max(120).optional(),
      eraShort: z.string().min(1).max(24).optional(),
      distanceUnit: z.string().min(1).max(24).optional(),
      distanceScale: z.union([z.number(), z.string()]).optional(),
      populationRate: z.number().min(0).optional(),
    }).passthrough().optional(),
    pack: z.object({
      states: z.array(z.object({
        i: z.number().int().min(0),
        name: z.string().min(1),
        fullName: z.string().optional(),
        form: z.string().optional(),
        formName: z.string().optional(),
        color: z.string().optional(),
        capital: z.number().int().min(0).optional(),
        center: z.number().int().min(0).optional(),
        pole: positionSchema.optional(),
        removed: z.boolean().optional(),
      }).passthrough()).min(1),
      burgs: z.array(z.object({
        i: z.number().int().min(0).optional(),
        name: z.string().optional(),
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
        state: z.number().int().min(0).optional(),
        population: z.number().min(0).optional(),
        capital: z.number().int().min(0).max(1).optional(),
        port: z.number().int().min(0).optional(),
        citadel: z.number().int().min(0).max(1).optional(),
        walls: z.number().int().min(0).max(1).optional(),
        removed: z.boolean().optional(),
      }).passthrough()).min(1),
      rivers: z.array(z.object({
        i: z.number().int().min(0),
        name: z.string().min(1),
        type: z.string().optional(),
        cells: z.array(z.number().int().min(0)).optional(),
        length: z.number().min(0).optional(),
        basin: z.number().int().min(0).optional(),
      }).passthrough()).optional(),
      routes: z.array(z.object({
        i: z.number().int().min(0),
        group: z.string().optional(),
        feature: z.number().int().min(0).optional(),
        points: z.array(z.array(z.number().finite()).min(2).max(3)).optional(),
      }).passthrough()).optional(),
      cells: z.object({
        h: z.array(z.number().int().min(0).max(100)).min(1).optional(),
      }).passthrough().optional(),
    }).passthrough(),
  }).strict(),
  mapping: z.object({
    spatial: z.object({
      crs: z.literal('planar-bounds'),
      unitScaleKm: z.number().positive(),
      heightmapSeaLevel: z.number().int().min(0).max(99).optional(),
      maxElevationMeters: z.number().positive().optional(),
    }).strict(),
    calendar: z.object({
      eraId: slugSchema,
      eraLabel: z.string().min(1).max(120),
      eraShortLabel: z.string().min(1).max(24),
      currentTick: z.number().int(),
      minTick: z.number().int().optional(),
      maxTick: z.number().int().optional(),
    }).strict(),
    semanticSlots: z.object({
      states: z.literal('polities'),
      burgs: z.literal('settlements'),
      rivers: z.enum(['detail-network', 'environment']).optional(),
      routes: z.literal('detail-network').optional(),
      heightmap: z.literal('relief').optional(),
      markers: z.literal('sites').optional(),
    }).strict(),
    lineage: z.object({
      extractStateOffices: z.boolean().optional(),
      stateFormToOfficeTitle: z.record(z.string(), z.string().min(1).max(120)).optional(),
    }).strict().optional(),
  }).strict(),
}).strict()

const FORMAT_SCHEMAS = new Map([
  ['minnex.catalog/1', catalogSchema],
  ['minnex.study-world/1', studyWorldSchema],
  ['minnex.study-world-extension/1', studyWorldExtensionSchema],
  ['minnex.study-corpus/1', studyCorpusSchema],
  ['minnex.work-names/4', workNamesSchema],
  ['minnex.work-names/3', workNamesSchema],
  ['minnex.study-lineage/1', studyLineageSchema],
  ['minnex.pack/1', packSchema],
  ['azgaar-import/1', azgaarImportSchema],
])

// ---- Graph Cycle Detection ------------------------------------------------------------

/**
 * Finds cycles in a directed adjacency map using 3-color DFS.
 * Returns an array of cycles (each an array of node IDs forming the loop).
 */
function findDirectedCycles(adjacency) {
  const color = new Map() // 0/undefined=unvisited, 1=visiting, 2=done
  const stack = []
  const cycles = []
  const seenSignatures = new Set()

  function dfs(node) {
    color.set(node, 1)
    stack.push(node)
    const neighbors = adjacency.get(node) ?? []
    for (const next of neighbors) {
      if (!adjacency.has(next)) continue
      const state = color.get(next) ?? 0
      if (state === 1) {
        const startIndex = stack.indexOf(next)
        const cycle = [...stack.slice(startIndex), next]
        const signature = [...new Set(cycle)].sort().join('|')
        if (!seenSignatures.has(signature)) {
          seenSignatures.add(signature)
          cycles.push(cycle)
        }
      } else if (state === 0) {
        dfs(next)
      }
    }
    stack.pop()
    color.set(node, 2)
  }

  for (const node of adjacency.keys()) {
    if ((color.get(node) ?? 0) === 0) dfs(node)
  }
  return cycles
}

// ---- Prose Excerpt Detection (work-names/4 copyright rule) ----------------------------

function isAbbrevToken(token) {
  return TITLE_ABBREV_RE.test(token) || ROMAN_NUMERAL_ABBREV_RE.test(token)
}

function hasTwoProseSentences(text) {
  const tokens = text.split(/\s+/u).filter(Boolean)
  let clauseWords = 0
  let completedClauses = 0
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (/\p{L}{2,}/u.test(token)) clauseWords += 1
    const endsSentence = /[.!?]["”»]?$/u.test(token) && !isAbbrevToken(token)
    if (endsSentence && clauseWords >= 3) {
      completedClauses += 1
      clauseWords = 0
    }
  }
  if (completedClauses >= 2) return true
  return completedClauses >= 1 && clauseWords >= 3
}

function looksLikeProseSentence(value, { allowRuleLength = false } = {}) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  if (/[\r\n]/u.test(trimmed)) return true
  if (/[“"«][^”"»]{16,}[”"»]/u.test(trimmed)) return true
  if (/(?:^|[^\p{L}])'[^']{24,}'(?:$|[^\p{L}])/u.test(trimmed)) return true
  const words = trimmed.split(/\s+/u).filter(Boolean)
  const lastWord = words.at(-1) ?? ''
  const endsWithSentenceMark = /[.!?]["”»]?$/u.test(trimmed) && !isAbbrevToken(lastWord)
  if (!allowRuleLength) {
    if (trimmed.length > 120 || words.length > 20) return true
    if (hasTwoProseSentences(trimmed)) return true
    if (words.length >= 6 && endsWithSentenceMark) return true
    return false
  }
  if (trimmed.length > 240) return true
  if (hasTwoProseSentences(trimmed)) return true
  if (words.length >= 12 && endsWithSentenceMark) return true
  return false
}

function scanWorkNamesExcerptFields(value, path, errors) {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      scanWorkNamesExcerptFields(value[index], `${path}[${index}]`, errors)
    }
    return
  }
  if (!isPlainObject(value)) return
  for (const [key, item] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key
    const lower = key.toLowerCase()
    const isNumericRelationSentence = lower === 'sentence'
      && /^relations\[\d+\]$/u.test(path)
      && Number.isInteger(item)
      && item >= 0
    if (EXCERPT_FIELD_NAMES.has(lower) && !isNumericRelationSentence) {
      errors.push(issue(
        childPath,
        'work_names_excerpt_field',
        `Forbidden prose excerpt field "${key}" found in work-names pack.`,
        'Remove all book prose, quotes, snippets, or sentence text; relations may only carry a numeric 0-based sentence index.',
      ))
      continue
    }
    scanWorkNamesExcerptFields(item, childPath, errors)
  }
}

function scanWorkNamesProseStrings(data, errors) {
  for (const [listName] of WORK_NAMES_LISTS) {
    const entries = Array.isArray(data[listName]) ? data[listName] : []
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      if (!isPlainObject(entry)) continue
      const base = `${listName}[${index}]`
      if (looksLikeProseSentence(entry.label)) {
        errors.push(issue(`${base}.label`, 'work_names_prose_excerpt', 'Entry label looks like a prose sentence rather than an entity name.', 'Keep labels concise entity names with zero copied prose from the source text.'))
      }
      if (Array.isArray(entry.matchNames)) {
        for (let m = 0; m < entry.matchNames.length; m += 1) {
          if (looksLikeProseSentence(entry.matchNames[m])) {
            errors.push(issue(`${base}.matchNames[${m}]`, 'work_names_prose_excerpt', 'Printed form contains a prose sentence or excerpt.', 'Store only the short printed name form as it appears in the text.'))
          }
        }
      }
      if (Array.isArray(entry.notNames)) {
        for (let n = 0; n < entry.notNames.length; n += 1) {
          if (looksLikeProseSentence(entry.notNames[n])) {
            errors.push(issue(`${base}.notNames[${n}]`, 'work_names_prose_excerpt', 'notNames phrase contains a prose sentence or excerpt.', 'Keep notNames to short disambiguating name phrases built on a printed form.'))
          }
        }
      }
      if (looksLikeProseSentence(entry.rule, { allowRuleLength: true })) {
        errors.push(issue(`${base}.rule`, 'work_names_prose_excerpt', 'Entry rule appears to contain a quoted passage or prose sentence.', 'Describe only the matching method concisely without quoting the book.'))
      }
    }
  }
  const removed = Array.isArray(data.removed) ? data.removed : []
  for (let index = 0; index < removed.length; index += 1) {
    const item = removed[index]
    if (!isPlainObject(item)) continue
    if (looksLikeProseSentence(item.label)) {
      errors.push(issue(`removed[${index}].label`, 'work_names_prose_excerpt', 'Removed label looks like a prose sentence.', 'Store only the rejected name form.'))
    }
    if (looksLikeProseSentence(item.reason, { allowRuleLength: true })) {
      errors.push(issue(`removed[${index}].reason`, 'work_names_prose_excerpt', 'Removed reason appears to contain a quoted passage or prose sentence.', 'Give a concise reason without quoting prose from the work.'))
    }
  }
}

// ---- Per-Format Cross-Reference Invariant Checkers ------------------------------------

function checkCatalogInvariants(data, overrideTrustTier, errors, warnings) {
  const seenIds = new Set()
  const feedTier = overrideTrustTier ?? data.trustTier
  for (let index = 0; index < data.packs.length; index += 1) {
    const pack = data.packs[index]
    const base = `packs[${index}]`
    if (pack.id === 'location') {
      errors.push(issue(`${base}.id`, 'reserved_pack_id', 'Pack id "location" is reserved by Minnex.Node.', 'Choose a different pack id.'))
    }
    if (seenIds.has(pack.id)) {
      errors.push(issue(`${base}.id`, 'duplicate_pack_id', `Duplicate pack id "${pack.id}" in catalog feed.`, 'Ensure every entry in packs[] has a unique id.'))
    }
    seenIds.add(pack.id)

    const effectiveTier = overrideTrustTier ?? pack.trustTier ?? feedTier
    const licenseCheck = validateLicenseForTier(pack.license, effectiveTier, `${base}.license`)
    appendAll(errors, licenseCheck.errors)
    appendAll(warnings, licenseCheck.warnings)

    if (pack.tier && !pack.tierGroup) {
      errors.push(issue(`${base}.tierGroup`, 'missing_tier_group', `Pack "${pack.id}" sets tier "${pack.tier}" without tierGroup.`, 'Set a shared tierGroup slug so Study can offer Compact vs Default upgrades cleanly.'))
    }
    if (pack.tierGroup && !pack.tier) {
      warnings.push(issue(`${base}.tier`, 'missing_tier_name', `Pack "${pack.id}" sets tierGroup "${pack.tierGroup}" without tier.`, 'Specify tier (such as "compact", "low", or "default").'))
    }

    let assetByteTotal = 0
    const assetPaths = new Set()
    for (let a = 0; a < pack.assets.length; a += 1) {
      const asset = pack.assets[a]
      const assetPath = `${base}.assets[${a}]`
      assetByteTotal += asset.bytes
      if (asset.path) {
        assetPaths.add(asset.path)
        if (!isSafePackRelativePath(asset.path)) {
          errors.push(issue(`${assetPath}.path`, 'unsafe_file_path', `Asset path "${asset.path}" violates cross-OS pack path rules.`, 'Use relative "/" paths with no "..", leading "/", Windows device names, or reserved characters.'))
        }
      }
      if (effectiveTier !== 'local' && !asset.url) {
        errors.push(issue(`${assetPath}.url`, 'asset_url_required', `Asset "${asset.id}" in a ${effectiveTier} feed must provide an https:// URL.`, 'Add a pinned https:// download URL for every downloadable asset.'))
      }
      if (asset.url && UNPINNED_BRANCH_URL_RE.test(asset.url)) {
        warnings.push(issue(`${assetPath}.url`, 'unpinned_branch_url', `Asset "${asset.id}" URL appears to point at a mutable branch.`, 'Pin the URL to a commit SHA or immutable release tag.'))
      }
    }
    if (pack.license.acceptance === 'required' && pack.license.file && assetPaths.size > 0 && !assetPaths.has(pack.license.file)) {
      warnings.push(issue(`${base}.license.file`, 'license_file_not_in_assets', `License file "${pack.license.file}" is not listed among asset paths.`, 'Include the license text file in assets[] so Study can present and verify its SHA-256 hash.'))
    }
    if (pack.estimatedDownloadBytes !== undefined && pack.estimatedDownloadBytes < assetByteTotal) {
      warnings.push(issue(`${base}.estimatedDownloadBytes`, 'download_size_underestimated', `estimatedDownloadBytes (${pack.estimatedDownloadBytes}) is smaller than total asset bytes (${assetByteTotal}).`, 'Update estimatedDownloadBytes to match the sum of assets[].bytes.'))
    }
  }
}

function checkCalendarInvariants(calendar, surfaceIds, errors) {
  if (calendar.minTick > calendar.maxTick) {
    errors.push(issue('calendar.minTick', 'calendar_bounds_invalid', `calendar.minTick (${calendar.minTick}) exceeds maxTick (${calendar.maxTick}).`, 'Ensure minTick <= maxTick.'))
  }
  if (calendar.defaultTick < calendar.minTick || calendar.defaultTick > calendar.maxTick) {
    errors.push(issue('calendar.defaultTick', 'calendar_default_out_of_range', `calendar.defaultTick (${calendar.defaultTick}) lies outside [${calendar.minTick}, ${calendar.maxTick}].`, 'Set defaultTick inside [minTick, maxTick].'))
  }

  const seenEraIds = new Set()
  const indexedEras = calendar.eras.map((era, index) => ({ era, index }))
  for (const { era, index } of indexedEras) {
    if (seenEraIds.has(era.id)) {
      errors.push(issue(`calendar.eras[${index}].id`, 'duplicate_era_id', `Duplicate calendar era id "${era.id}".`, 'Give each era a unique id.'))
    }
    seenEraIds.add(era.id)
    if (era.startTick !== null && era.endTick !== null && era.startTick > era.endTick) {
      errors.push(issue(`calendar.eras[${index}]`, 'calendar_era_inverted', `Era "${era.id}" has startTick (${era.startTick}) > endTick (${era.endTick}).`, 'Ensure startTick <= endTick.'))
    }
  }

  const sorted = [...indexedEras].sort((left, right) => {
    const a = left.era.startTick ?? Number.NEGATIVE_INFINITY
    const b = right.era.startTick ?? Number.NEGATIVE_INFINITY
    if (a !== b) return a - b
    const aEnd = left.era.endTick ?? Number.POSITIVE_INFINITY
    const bEnd = right.era.endTick ?? Number.POSITIVE_INFINITY
    return aEnd - bEnd
  })

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const current = sorted[i]
    const next = sorted[i + 1]
    if (current.era.endTick === null) {
      errors.push(issue(`calendar.eras[${current.index}].endTick`, 'calendar_era_overlap', `Era "${current.era.id}" has open endTick: null but is followed by era "${next.era.id}".`, 'Only the final era may have endTick: null; bound earlier eras cleanly.'))
      continue
    }
    if (next.era.startTick === null) {
      errors.push(issue(`calendar.eras[${next.index}].startTick`, 'calendar_era_overlap', `Era "${next.era.id}" has open startTick: null alongside "${current.era.id}".`, 'Only the earliest era may have startTick: null.'))
      continue
    }
    if (current.era.endTick >= next.era.startTick) {
      errors.push(issue(`calendar.eras[${next.index}].startTick`, 'calendar_era_overlap', `Era "${current.era.id}" (ends ${current.era.endTick}) overlaps era "${next.era.id}" (starts ${next.era.startTick}).`, `Set "${next.era.id}".startTick to ${current.era.endTick + 1} so eras partition the tick axis cleanly.`))
    } else if (current.era.endTick + 1 < next.era.startTick) {
      errors.push(issue(`calendar.eras[${next.index}].startTick`, 'calendar_era_gap', `Gap on the tick axis between era "${current.era.id}" (ends ${current.era.endTick}) and "${next.era.id}" (starts ${next.era.startTick}).`, `Set adjacent eras so prev.endTick + 1 === next.startTick (${current.era.endTick + 1}).`))
    }
  }

  for (let index = 0; index < calendar.scrubberMilestones.length; index += 1) {
    const milestone = calendar.scrubberMilestones[index]
    if (milestone.tick < calendar.minTick || milestone.tick > calendar.maxTick) {
      errors.push(issue(`calendar.scrubberMilestones[${index}].tick`, 'milestone_out_of_range', `Milestone "${milestone.label}" tick ${milestone.tick} is outside [${calendar.minTick}, ${calendar.maxTick}].`, 'Keep scrubber milestones within calendar minTick..maxTick.'))
    }
    if (milestone.surfaceId && !surfaceIds.has(milestone.surfaceId)) {
      errors.push(issue(`calendar.scrubberMilestones[${index}].surfaceId`, 'unknown_surface_reference', `Milestone "${milestone.label}" references unknown surfaceId "${milestone.surfaceId}".`, 'Use a surfaceId defined in surfaces[].'))
    }
  }
}

function checkStudyWorldInvariants(data, overrideTrustTier, errors, warnings) {
  const surfaceMap = new Map()
  const levelsBySurface = new Map()

  for (let index = 0; index < data.surfaces.length; index += 1) {
    const surface = data.surfaces[index]
    const base = `surfaces[${index}]`
    if (surfaceMap.has(surface.surfaceId)) {
      errors.push(issue(`${base}.surfaceId`, 'duplicate_surface_id', `Duplicate surfaceId "${surface.surfaceId}".`, 'Give every surface in surfaces[] a unique surfaceId.'))
    } else {
      surfaceMap.set(surface.surfaceId, { surface, index })
    }

    if (surface.spatial.crs === 'planar-bounds') {
      const [minX, minY, maxX, maxY] = surface.spatial.bounds
      if (minX >= maxX || minY >= maxY) {
        errors.push(issue(`${base}.spatial.bounds`, 'planar_bounds_invalid', `Planar bounds [${surface.spatial.bounds.join(', ')}] must satisfy minX < maxX and minY < maxY.`, 'Provide [minX, minY, maxX, maxY] with positive width and height.'))
      }
    } else if (surface.spatial.bounds) {
      const [west, south, east, north] = surface.spatial.bounds
      if (west < -180 || east > 180 || south < -90 || north > 90 || south >= north || west >= east) {
        errors.push(issue(`${base}.spatial.bounds`, 'spherical_bounds_invalid', `Spherical bounds [${surface.spatial.bounds.join(', ')}] must lie in [-180, -90, 180, 90] with west < east and south < north.`, 'Adjust bounds to valid lon/lat extents.'))
      }
    }

    if (surface.spatial.minZoom !== undefined && surface.spatial.maxZoom !== undefined && surface.spatial.minZoom > surface.spatial.maxZoom) {
      errors.push(issue(`${base}.spatial.minZoom`, 'zoom_bounds_invalid', `minZoom (${surface.spatial.minZoom}) exceeds maxZoom (${surface.spatial.maxZoom}).`, 'Ensure minZoom <= maxZoom.'))
    }

    const levelIds = new Set()
    let defaultLevels = 0
    for (let l = 0; l < (surface.levels ?? []).length; l += 1) {
      const level = surface.levels[l]
      if (levelIds.has(level.levelId)) {
        errors.push(issue(`${base}.levels[${l}].levelId`, 'duplicate_level_id', `Duplicate levelId "${level.levelId}" on surface "${surface.surfaceId}".`, 'Use unique levelId values within each surface.'))
      }
      levelIds.add(level.levelId)
      if (level.default) defaultLevels += 1
      if (level.floorplanAsset && !isSafePackRelativePath(level.floorplanAsset)) {
        errors.push(issue(`${base}.levels[${l}].floorplanAsset`, 'unsafe_file_path', `floorplanAsset "${level.floorplanAsset}" violates pack relative path rules.`, 'Use an OS-safe relative path.'))
      }
    }
    levelsBySurface.set(surface.surfaceId, levelIds)
    if (defaultLevels > 1) {
      warnings.push(issue(`${base}.levels`, 'multiple_default_levels', `Surface "${surface.surfaceId}" marks ${defaultLevels} levels as default.`, 'Mark at most one level with default: true.'))
    }
    if (surface.kind === 'structure' && (!surface.levels || surface.levels.length === 0)) {
      warnings.push(issue(`${base}.levels`, 'structure_missing_levels', `Structure surface "${surface.surfaceId}" has no levels[] declared.`, 'Add at least one level entry so readers can inspect decks or floors cleanly.'))
    }

    for (const [slotId, slot] of Object.entries(surface.semanticLayers ?? {})) {
      if (slot?.sourceAsset && !isSafePackRelativePath(slot.sourceAsset)) {
        errors.push(issue(`${base}.semanticLayers.${slotId}.sourceAsset`, 'unsafe_file_path', `sourceAsset "${slot.sourceAsset}" violates pack relative path rules.`, 'Use an OS-safe relative path.'))
      }
      if (slot?.elevationRangeMeters && slot.elevationRangeMeters[0] >= slot.elevationRangeMeters[1]) {
        errors.push(issue(`${base}.semanticLayers.${slotId}.elevationRangeMeters`, 'elevation_range_invalid', 'elevationRangeMeters must satisfy min < max.', 'Provide [minMeters, maxMeters] with min < max.'))
      }
    }
  }

  if (!surfaceMap.has(data.defaultSurfaceId)) {
    errors.push(issue('defaultSurfaceId', 'unknown_default_surface', `defaultSurfaceId "${data.defaultSurfaceId}" does not exist in surfaces[].`, 'Set defaultSurfaceId to one of the surfaceId values declared in surfaces[].'))
  }

  const parentGraph = new Map()
  for (const [surfaceId, { surface, index }] of surfaceMap.entries()) {
    const base = `surfaces[${index}]`
    parentGraph.set(surfaceId, [])
    if (surface.parentSurfaceId) {
      if (surface.parentSurfaceId === surfaceId) {
        errors.push(issue(`${base}.parentSurfaceId`, 'surface_parent_cycle', `Surface "${surfaceId}" cannot list itself as parentSurfaceId.`, 'Set parentSurfaceId to null for top-level surfaces or to another ancestor surfaceId.'))
      } else if (!surfaceMap.has(surface.parentSurfaceId)) {
        errors.push(issue(`${base}.parentSurfaceId`, 'unknown_parent_surface', `parentSurfaceId "${surface.parentSurfaceId}" does not exist in surfaces[].`, 'Reference a declared surfaceId or set parentSurfaceId to null.'))
      } else {
        parentGraph.get(surfaceId).push(surface.parentSurfaceId)
      }
    }

    for (let p = 0; p < (surface.portals ?? []).length; p += 1) {
      const portal = surface.portals[p]
      const portalPath = `${base}.portals[${p}]`
      if (!surfaceMap.has(portal.targetSurfaceId)) {
        errors.push(issue(`${portalPath}.targetSurfaceId`, 'unknown_portal_target', `Portal "${portal.portalId}" targets unknown surfaceId "${portal.targetSurfaceId}".`, 'Set targetSurfaceId to an existing surface in surfaces[].'))
      } else if (portal.targetLevelId && !levelsBySurface.get(portal.targetSurfaceId)?.has(portal.targetLevelId)) {
        errors.push(issue(`${portalPath}.targetLevelId`, 'unknown_portal_level', `Portal "${portal.portalId}" targets unknown levelId "${portal.targetLevelId}" on "${portal.targetSurfaceId}".`, 'Use a levelId declared on the target surface.'))
      }
      if (portal.fromLevelId && !levelsBySurface.get(surfaceId)?.has(portal.fromLevelId)) {
        errors.push(issue(`${portalPath}.fromLevelId`, 'unknown_portal_level', `Portal "${portal.portalId}" references unknown fromLevelId "${portal.fromLevelId}" on "${surfaceId}".`, 'Use a levelId declared on the source surface.'))
      }
    }
  }

  for (const cycle of findDirectedCycles(parentGraph)) {
    errors.push(issue('surfaces', 'surface_parent_cycle', `Cyclic parentSurfaceId hierarchy detected: ${cycle.join(' -> ')}.`, 'Break the parentSurfaceId cycle so surfaces form a tree or forest rooted at null.'))
  }

  if (data.entityNamespace !== `world:${data.worldId}`) {
    warnings.push(issue('entityNamespace', 'entity_namespace_mismatch', `entityNamespace "${data.entityNamespace}" does not match "world:${data.worldId}".`, `Set entityNamespace to "world:${data.worldId}" for consistent cross-pack entity resolution.`))
  }

  checkCalendarInvariants(data.calendar, new Set(surfaceMap.keys()), errors)

  if (data.license) {
    const tier = overrideTrustTier ?? data.trustTier ?? 'publisher'
    const check = validateLicenseForTier(data.license, tier, 'license')
    appendAll(errors, check.errors)
    appendAll(warnings, check.warnings)
  }
}

function checkStudyWorldExtensionInvariants(data, overrideTrustTier, errors, warnings) {
  const surfaceMap = new Map()
  const levelsBySurface = new Map()

  for (let index = 0; index < data.surfaces.length; index += 1) {
    const surface = data.surfaces[index]
    const base = `surfaces[${index}]`
    if (surfaceMap.has(surface.surfaceId)) {
      errors.push(issue(`${base}.surfaceId`, 'duplicate_surface_id', `Duplicate surfaceId "${surface.surfaceId}".`, 'Give every surface in surfaces[] a unique surfaceId.'))
    } else {
      surfaceMap.set(surface.surfaceId, { surface, index })
    }

    if (surface.spatial.crs === 'planar-bounds') {
      const [minX, minY, maxX, maxY] = surface.spatial.bounds
      if (minX >= maxX || minY >= maxY) {
        errors.push(issue(`${base}.spatial.bounds`, 'planar_bounds_invalid', `Planar bounds [${surface.spatial.bounds.join(', ')}] must satisfy minX < maxX and minY < maxY.`, 'Provide [minX, minY, maxX, maxY] with positive width and height.'))
      }
    } else if (surface.spatial.bounds) {
      const [west, south, east, north] = surface.spatial.bounds
      if (west < -180 || east > 180 || south < -90 || north > 90 || south >= north || west >= east) {
        errors.push(issue(`${base}.spatial.bounds`, 'spherical_bounds_invalid', `Spherical bounds [${surface.spatial.bounds.join(', ')}] must lie in [-180, -90, 180, 90] with west < east and south < north.`, 'Adjust bounds to valid lon/lat extents.'))
      }
    }

    if (surface.spatial.minZoom !== undefined && surface.spatial.maxZoom !== undefined && surface.spatial.minZoom > surface.spatial.maxZoom) {
      errors.push(issue(`${base}.spatial.minZoom`, 'zoom_bounds_invalid', `minZoom (${surface.spatial.minZoom}) exceeds maxZoom (${surface.spatial.maxZoom}).`, 'Ensure minZoom <= maxZoom.'))
    }

    if (surface.timelineBounds && surface.timelineBounds.minTick > surface.timelineBounds.maxTick) {
      errors.push(issue(`${base}.timelineBounds`, 'calendar_bounds_invalid', `timelineBounds.minTick (${surface.timelineBounds.minTick}) exceeds maxTick (${surface.timelineBounds.maxTick}).`, 'Ensure minTick <= maxTick.'))
    }

    const levelIds = new Set()
    for (let l = 0; l < (surface.levels ?? []).length; l += 1) {
      const level = surface.levels[l]
      if (levelIds.has(level.levelId)) {
        errors.push(issue(`${base}.levels[${l}].levelId`, 'duplicate_level_id', `Duplicate levelId "${level.levelId}" on surface "${surface.surfaceId}".`, 'Use unique levelId values within each surface.'))
      }
      levelIds.add(level.levelId)
      if (level.floorplanAsset && !isSafePackRelativePath(level.floorplanAsset)) {
        errors.push(issue(`${base}.levels[${l}].floorplanAsset`, 'unsafe_file_path', `floorplanAsset "${level.floorplanAsset}" violates pack relative path rules.`, 'Use an OS-safe relative path.'))
      }
    }
    levelsBySurface.set(surface.surfaceId, levelIds)

    for (const [slotId, slot] of Object.entries(surface.semanticLayers ?? {})) {
      if (slot?.sourceAsset && !isSafePackRelativePath(slot.sourceAsset)) {
        errors.push(issue(`${base}.semanticLayers.${slotId}.sourceAsset`, 'unsafe_file_path', `sourceAsset "${slot.sourceAsset}" violates pack relative path rules.`, 'Use an OS-safe relative path.'))
      }
      if (slot?.elevationRangeMeters && slot.elevationRangeMeters[0] >= slot.elevationRangeMeters[1]) {
        errors.push(issue(`${base}.semanticLayers.${slotId}.elevationRangeMeters`, 'elevation_range_invalid', 'elevationRangeMeters must satisfy min < max.', 'Provide [minMeters, maxMeters] with min < max.'))
      }
    }
  }

  const parentGraph = new Map()
  for (const [surfaceId, { surface, index }] of surfaceMap.entries()) {
    const base = `surfaces[${index}]`
    parentGraph.set(surfaceId, [])
    if (surface.parentSurfaceId) {
      if (surface.parentSurfaceId === surfaceId) {
        errors.push(issue(`${base}.parentSurfaceId`, 'surface_parent_cycle', `Surface "${surfaceId}" cannot list itself as parentSurfaceId.`, 'Set parentSurfaceId to null or a parent surfaceId on the extended world.'))
      } else if (surfaceMap.has(surface.parentSurfaceId)) {
        parentGraph.get(surfaceId).push(surface.parentSurfaceId)
      }
    }
    for (let p = 0; p < (surface.portals ?? []).length; p += 1) {
      const portal = surface.portals[p]
      const portalPath = `${base}.portals[${p}]`
      if (portal.fromLevelId && !levelsBySurface.get(surfaceId)?.has(portal.fromLevelId)) {
        errors.push(issue(`${portalPath}.fromLevelId`, 'unknown_portal_level', `Portal "${portal.portalId}" references unknown fromLevelId "${portal.fromLevelId}" on "${surfaceId}".`, 'Use a levelId declared on the source surface.'))
      }
      if (portal.targetLevelId && surfaceMap.has(portal.targetSurfaceId) && !levelsBySurface.get(portal.targetSurfaceId)?.has(portal.targetLevelId)) {
        errors.push(issue(`${portalPath}.targetLevelId`, 'unknown_portal_level', `Portal "${portal.portalId}" targets unknown levelId "${portal.targetLevelId}" on "${portal.targetSurfaceId}".`, 'Use a levelId declared on the target surface.'))
      }
    }
  }

  for (const cycle of findDirectedCycles(parentGraph)) {
    errors.push(issue('surfaces', 'surface_parent_cycle', `Cyclic parentSurfaceId hierarchy detected: ${cycle.join(' -> ')}.`, 'Break the parentSurfaceId cycle so surfaces form an acyclic hierarchy.'))
  }

  if (data.license) {
    const tier = overrideTrustTier ?? data.trustTier ?? 'official'
    const check = validateLicenseForTier(data.license, tier, 'license')
    appendAll(errors, check.errors)
    appendAll(warnings, check.warnings)
  }
}

function checkStudyCorpusInvariants(data, overrideTrustTier, errors, warnings) {
  const seenEditions = new Set()
  for (let index = 0; index < data.editions.length; index += 1) {
    const edition = data.editions[index]
    const base = `editions[${index}]`
    if (seenEditions.has(edition.editionId)) {
      errors.push(issue(`${base}.editionId`, 'duplicate_edition_id', `Duplicate editionId "${edition.editionId}".`, 'Give each edition in editions[] a unique editionId.'))
    }
    seenEditions.add(edition.editionId)
    if (!isSafePackRelativePath(edition.entryAsset)) {
      errors.push(issue(`${base}.entryAsset`, 'unsafe_file_path', `entryAsset "${edition.entryAsset}" violates OS-safe pack relative path rules.`, 'Use a relative "/" path inside the pack folder.'))
    }
    for (let a = 0; a < (edition.assets ?? []).length; a += 1) {
      if (!isSafePackRelativePath(edition.assets[a].path)) {
        errors.push(issue(`${base}.assets[${a}].path`, 'unsafe_file_path', `Asset path "${edition.assets[a].path}" violates OS-safe pack relative path rules.`, 'Use a relative "/" path inside the pack folder.'))
      }
    }
  }

  if (data.namesAsset) {
    const namesPath = typeof data.namesAsset === 'string' ? data.namesAsset : data.namesAsset.path
    if (!isSafePackRelativePath(namesPath)) {
      errors.push(issue('namesAsset', 'unsafe_file_path', `namesAsset path "${namesPath}" violates OS-safe pack relative path rules.`, 'Use a relative "/" path inside the pack folder.'))
    }
  }

  if (data.setting) {
    const { startTick, endTick, startYear, endYear } = data.setting
    if (startTick !== undefined && endTick !== undefined && startTick > endTick) {
      errors.push(issue('setting.startTick', 'setting_span_invalid', `setting.startTick (${startTick}) exceeds endTick (${endTick}).`, 'Ensure startTick <= endTick.'))
    }
    if (startYear !== undefined && endYear !== undefined && startYear > endYear) {
      errors.push(issue('setting.startYear', 'setting_span_invalid', `setting.startYear (${startYear}) exceeds endYear (${endYear}).`, 'Ensure startYear <= endYear.'))
    }
  }

  if (data.license) {
    const tier = overrideTrustTier ?? data.trustTier ?? 'local'
    const check = validateLicenseForTier(data.license, tier, 'license')
    appendAll(errors, check.errors)
    appendAll(warnings, check.warnings)
  }
}

function checkWorkNamesInvariants(data, overrideTrustTier, errors, warnings) {
  const { startTick, endTick, startYear, endYear } = data.setting
  const hasTicks = startTick !== undefined && endTick !== undefined
  const hasYears = startYear !== undefined && endYear !== undefined
  if (!hasTicks && !hasYears) {
    errors.push(issue('setting', 'setting_missing_span', 'setting must provide startTick/endTick (or legacy startYear/endYear).', 'Set startTick and endTick on setting.'))
  }
  if (hasTicks && startTick > endTick) {
    errors.push(issue('setting.startTick', 'setting_span_invalid', `setting.startTick (${startTick}) exceeds endTick (${endTick}).`, 'Ensure startTick <= endTick.'))
  }
  if (hasYears && startYear > endYear) {
    errors.push(issue('setting.startYear', 'setting_span_invalid', `setting.startYear (${startYear}) exceeds endYear (${endYear}).`, 'Ensure startYear <= endYear.'))
  }

  const dataIds = new Set()
  for (let index = 0; index < data.data.length; index += 1) {
    const source = data.data[index]
    if (dataIds.has(source.id)) {
      errors.push(issue(`data[${index}].id`, 'duplicate_data_source', `Duplicate data source id "${source.id}".`, 'Keep each credited source id unique in data[].'))
    }
    dataIds.add(source.id)
  }

  const globalKeys = new Set()
  const listKeySets = { people: new Set(), places: new Set(), events: new Set(), groups: new Set() }

  for (const [listName, expectedKind] of WORK_NAMES_LISTS) {
    const entries = data[listName]
    if (data.counts[listName] !== entries.length) {
      errors.push(issue(`counts.${listName}`, 'count_mismatch', `counts.${listName} (${data.counts[listName]}) does not match ${listName}.length (${entries.length}).`, `Set counts.${listName} to ${entries.length}.`))
    }
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      const base = `${listName}[${index}]`
      if (globalKeys.has(entry.key)) {
        errors.push(issue(`${base}.key`, 'duplicate_entity_key', `Duplicate entity key "${entry.key}" across entity lists.`, 'Use a unique key for every entry across people, places, events, and groups.'))
      } else {
        globalKeys.add(entry.key)
        listKeySets[listName].add(entry.key)
      }
      if (entry.kind !== expectedKind) {
        errors.push(issue(`${base}.kind`, 'entity_kind_mismatch', `${base} has kind "${entry.kind}" inside "${listName}" (expected "${expectedKind}").`, `Move the entry to its matching list or set kind: "${expectedKind}".`))
      }
      if (!entry.units && !entry.count) {
        errors.push(issue(base, 'missing_occurrences', `${base} must include units[] or count >= 1.`, 'Provide at least one unit address in units[] or a positive integer count.'))
      }
      if (entry.identity?.id && entry.identity?.qid && entry.identity.id.startsWith('wikidata:')) {
        if (entry.identity.id !== `wikidata:${entry.identity.qid}`) {
          errors.push(issue(`${base}.identity`, 'identity_qid_mismatch', `identity.id "${entry.identity.id}" disagrees with legacy identity.qid "${entry.identity.qid}".`, `Align both to "wikidata:${entry.identity.qid}" and "${entry.identity.qid}".`))
        }
      }
      if (entry.point && !dataIds.has(entry.point.source)) {
        errors.push(issue(`${base}.point.source`, 'uncredited_point_source', `point.source "${entry.point.source}" is not listed in data[].`, 'Credit every coordinate source in the top-level data[] array.'))
      }
      if (entry.spatialRole !== undefined && expectedKind !== 'place') {
        errors.push(issue(`${base}.spatialRole`, 'spatial_role_on_non_place', `spatialRole is only valid on places, not ${expectedKind}.`, 'Remove spatialRole from non-place entries.'))
      }
      if (entry.approximate !== undefined && expectedKind !== 'place') {
        errors.push(issue(`${base}.approximate`, 'approximate_on_non_place', `approximate is only valid on places, not ${expectedKind}.`, 'Remove approximate from non-place entries.'))
      }
    }
  }

  if (data.relations !== undefined) {
    if (data.counts.relations !== undefined && data.counts.relations !== data.relations.length) {
      errors.push(issue('counts.relations', 'count_mismatch', `counts.relations (${data.counts.relations}) does not match relations.length (${data.relations.length}).`, `Set counts.relations to ${data.relations.length}.`))
    }
    for (let index = 0; index < data.relations.length; index += 1) {
      const rel = data.relations[index]
      const base = `relations[${index}]`
      if (!listKeySets.people.has(rel.person)) {
        errors.push(issue(`${base}.person`, 'unknown_relation_person', `Relation references unknown person key "${rel.person}".`, 'Reference a key defined in people[].'))
      }
      if (!listKeySets.places.has(rel.place)) {
        errors.push(issue(`${base}.place`, 'unknown_relation_place', `Relation references unknown place key "${rel.place}".`, 'Reference a key defined in places[].'))
      }
      if (rel.start !== undefined && rel.end !== undefined && rel.end < rel.start) {
        errors.push(issue(`${base}.end`, 'relation_offset_inverted', `Relation end (${rel.end}) is less than start (${rel.start}).`, 'Ensure end >= start.'))
      }
    }
  }

  if (overrideTrustTier === 'official' && data.quality.method !== 'not measured') {
    if (typeof data.quality.coverage === 'number' && data.quality.coverage < 0.9) {
      warnings.push(issue('quality.coverage', 'quality_below_official_threshold', `coverage (${data.quality.coverage}) is below the 0.90 official release target.`, 'Verify missing recurring names before shipping to the official catalog.'))
    }
    if (typeof data.quality.correctness === 'number' && data.quality.correctness < 0.95) {
      warnings.push(issue('quality.correctness', 'quality_below_official_threshold', `correctness (${data.quality.correctness}) is below the 0.95 official release target.`, 'Audit misclassified entries before shipping to the official catalog.'))
    }
  }
}

function checkStudyLineageInvariants(data, overrideTrustTier, errors, warnings) {
  const officeIds = new Set()
  const houseIds = new Set()
  const peopleById = new Map()

  for (let i = 0; i < data.offices.length; i += 1) {
    const office = data.offices[i]
    if (officeIds.has(office.officeId)) {
      errors.push(issue(`offices[${i}].officeId`, 'duplicate_office_id', `Duplicate officeId "${office.officeId}".`, 'Use unique officeId values.'))
    }
    officeIds.add(office.officeId)
  }
  for (let i = 0; i < data.offices.length; i += 1) {
    const office = data.offices[i]
    for (const prev of office.precededBy ?? []) {
      if (!officeIds.has(prev)) errors.push(issue(`offices[${i}].precededBy`, 'unknown_office_reference', `Office "${office.officeId}" references unknown precededBy "${prev}".`, 'Reference a declared officeId.'))
    }
    for (const next of office.continuedBy ?? []) {
      if (!officeIds.has(next)) errors.push(issue(`offices[${i}].continuedBy`, 'unknown_office_reference', `Office "${office.officeId}" references unknown continuedBy "${next}".`, 'Reference a declared officeId.'))
    }
  }

  for (let i = 0; i < data.houses.length; i += 1) {
    const house = data.houses[i]
    if (houseIds.has(house.houseId)) {
      errors.push(issue(`houses[${i}].houseId`, 'duplicate_house_id', `Duplicate houseId "${house.houseId}".`, 'Use unique houseId values.'))
    }
    houseIds.add(house.houseId)
    if (house.foundedTick !== undefined && house.dissolvedTick !== undefined && house.foundedTick > house.dissolvedTick) {
      errors.push(issue(`houses[${i}].foundedTick`, 'house_span_invalid', `House "${house.houseId}" foundedTick (${house.foundedTick}) > dissolvedTick (${house.dissolvedTick}).`, 'Ensure foundedTick <= dissolvedTick.'))
    }
  }

  const houseParentGraph = new Map()
  for (let i = 0; i < data.houses.length; i += 1) {
    const house = data.houses[i]
    houseParentGraph.set(house.houseId, [])
    if (house.parentHouseId) {
      if (house.parentHouseId === house.houseId) {
        errors.push(issue(`houses[${i}].parentHouseId`, 'lineage_house_cycle', `House "${house.houseId}" cannot be its own parentHouseId.`, 'Set parentHouseId to null or a distinct parent dynasty.'))
      } else if (!houseIds.has(house.parentHouseId)) {
        errors.push(issue(`houses[${i}].parentHouseId`, 'unknown_house_reference', `House "${house.houseId}" references unknown parentHouseId "${house.parentHouseId}".`, 'Reference a declared houseId or null.'))
      } else {
        houseParentGraph.get(house.houseId).push(house.parentHouseId)
      }
    }
  }
  for (const cycle of findDirectedCycles(houseParentGraph)) {
    errors.push(issue('houses', 'lineage_house_cycle', `Cyclic parentHouseId chain detected: ${cycle.join(' -> ')}.`, 'Remove the cycle so cadet branches form an acyclic tree.'))
  }

  for (let i = 0; i < data.people.length; i += 1) {
    const person = data.people[i]
    if (peopleById.has(person.personId)) {
      errors.push(issue(`people[${i}].personId`, 'duplicate_person_id', `Duplicate personId "${person.personId}".`, 'Use unique personId values.'))
    } else {
      peopleById.set(person.personId, person)
    }
    if (person.birthTick !== undefined && person.deathTick !== undefined && person.birthTick > person.deathTick) {
      errors.push(issue(`people[${i}].birthTick`, 'lifespan_invalid', `Person "${person.personId}" birthTick (${person.birthTick}) > deathTick (${person.deathTick}).`, 'Ensure birthTick <= deathTick.'))
    }
  }

  const parentGraph = new Map()
  for (let i = 0; i < data.people.length; i += 1) {
    const person = data.people[i]
    parentGraph.set(person.personId, [])
    for (const houseId of person.houseIds ?? []) {
      if (!houseIds.has(houseId)) {
        errors.push(issue(`people[${i}].houseIds`, 'unknown_house_reference', `Person "${person.personId}" references unknown houseId "${houseId}".`, 'Declare the house in houses[].'))
      }
    }
    for (const parentId of person.parentIds ?? []) {
      if (parentId === person.personId) {
        errors.push(issue(`people[${i}].parentIds`, 'lineage_parent_cycle', `Person "${person.personId}" cannot list themselves in parentIds.`, 'Remove self-reference from parentIds.'))
      } else if (!peopleById.has(parentId)) {
        errors.push(issue(`people[${i}].parentIds`, 'unknown_person_reference', `Person "${person.personId}" references unknown parentId "${parentId}".`, 'Add the parent record to people[].'))
      } else {
        parentGraph.get(person.personId).push(parentId)
      }
    }
    for (const spouseId of person.spouseIds ?? []) {
      if (spouseId === person.personId) {
        errors.push(issue(`people[${i}].spouseIds`, 'self_spouse_invalid', `Person "${person.personId}" cannot list themselves as a spouse.`, 'Remove self-reference from spouseIds.'))
      } else if (!peopleById.has(spouseId)) {
        errors.push(issue(`people[${i}].spouseIds`, 'unknown_person_reference', `Person "${person.personId}" references unknown spouseId "${spouseId}".`, 'Add the spouse record to people[].'))
      }
    }
  }

  for (const cycle of findDirectedCycles(parentGraph)) {
    errors.push(issue('people', 'lineage_parent_cycle', `Cyclic parent/child genealogy detected: ${cycle.join(' -> ')}.`, 'Fix parentIds so ancestry forms a strict directed acyclic graph (DAG).'))
  }

  for (let i = 0; i < data.reigns.length; i += 1) {
    const reign = data.reigns[i]
    const base = `reigns[${i}]`
    const ruler = peopleById.get(reign.personId)
    if (!ruler) {
      errors.push(issue(`${base}.personId`, 'unknown_person_reference', `Reign references unknown personId "${reign.personId}".`, 'Declare the person in people[].'))
    }
    if (!officeIds.has(reign.officeId)) {
      errors.push(issue(`${base}.officeId`, 'unknown_office_reference', `Reign references unknown officeId "${reign.officeId}".`, 'Declare the office in offices[].'))
    }
    if (reign.precededByPersonId && !peopleById.has(reign.precededByPersonId)) {
      errors.push(issue(`${base}.precededByPersonId`, 'unknown_person_reference', `Reign references unknown precededByPersonId "${reign.precededByPersonId}".`, 'Declare the predecessor in people[].'))
    }
    if (reign.succeededByPersonId && !peopleById.has(reign.succeededByPersonId)) {
      errors.push(issue(`${base}.succeededByPersonId`, 'unknown_person_reference', `Reign references unknown succeededByPersonId "${reign.succeededByPersonId}".`, 'Declare the successor in people[].'))
    }
    if (typeof reign.startTick === 'number' && typeof reign.endTick === 'number' && reign.startTick > reign.endTick) {
      errors.push(issue(`${base}.startTick`, 'reign_span_invalid', `Reign startTick (${reign.startTick}) exceeds endTick (${reign.endTick}).`, 'Ensure startTick <= endTick.'))
    }
    if (ruler && typeof reign.startTick === 'number' && typeof ruler.birthTick === 'number' && reign.startTick < ruler.birthTick) {
      warnings.push(issue(`${base}.startTick`, 'reign_before_birth', `Reign startTick (${reign.startTick}) precedes ${ruler.label}'s birthTick (${ruler.birthTick}).`, 'Check birthTick and reign startTick for consistency.'))
    }
    if (ruler && typeof reign.endTick === 'number' && typeof ruler.deathTick === 'number' && reign.endTick > ruler.deathTick) {
      warnings.push(issue(`${base}.endTick`, 'reign_after_death', `Reign endTick (${reign.endTick}) exceeds ${ruler.label}'s deathTick (${ruler.deathTick}).`, 'Check deathTick and reign endTick for consistency.'))
    }
  }

  if (isPlainObject(data.license)) {
    const tier = overrideTrustTier ?? data.trustTier ?? 'publisher'
    const check = validateLicenseForTier(data.license, tier, 'license')
    appendAll(errors, check.errors)
    appendAll(warnings, check.warnings)
  }
}

function checkPackInvariants(data, overrideTrustTier, errors, warnings) {
  const effectiveTier = overrideTrustTier ?? (data.origin === 'local' ? 'local' : 'official')
  if (data.id === 'location') {
    errors.push(issue('id', 'reserved_pack_id', 'Pack id "location" is reserved for Minnex.Node endpoints.', 'Choose another pack id.'))
  }
  if (data.origin === 'minnex' && !data.derivedFrom) {
    errors.push(issue('derivedFrom', 'derived_from_required', 'origin: "minnex" requires a derivedFrom provenance object.', 'Provide derivedFrom with url, revision, license, and notice.'))
  }
  if (data.origin === 'minnex' && data.kind === 'model') {
    if (!data.derivedFrom?.trainingData?.length) {
      errors.push(issue('derivedFrom.trainingData', 'training_data_required', 'A Minnex-made model pack must declare derivedFrom.trainingData[].', 'List each dataset used to train the model along with its license.'))
    }
    if (!data.license.limits || data.license.limits.length === 0) {
      errors.push(issue('license.limits', 'model_limits_required', 'A Minnex-made model pack must record its limits in license.limits[].', 'Add at least one clear sentence describing training data or usage limits.'))
    }
  }
  if (data.origin !== 'local') {
    if (!isHttpsUrl(data.source.homepage)) {
      errors.push(issue('source.homepage', 'https_url_required', 'Non-local packs must use an https:// source.homepage URL.', 'Provide an https:// publisher homepage URL.'))
    }
    if (!data.license.url) {
      errors.push(issue('license.url', 'license_url_required', 'Non-local packs must declare license.url.', 'Provide the https:// URL where the publisher states the license.'))
    }
  }

  const licenseCheck = validateLicenseForTier(data.license, effectiveTier, 'license')
  appendAll(errors, licenseCheck.errors)
  appendAll(warnings, licenseCheck.warnings)

  const filePaths = new Set()
  for (let i = 0; i < data.files.length; i += 1) {
    const file = data.files[i]
    const base = `files[${i}]`
    if (!isSafePackRelativePath(file.path)) {
      errors.push(issue(`${base}.path`, 'unsafe_file_path', `File path "${file.path}" violates minnex.core contracts/packs.md path rules.`, 'Use relative "/" paths with no "..", leading "/", Windows device names, or illegal characters.'))
    }
    if (filePaths.has(file.path)) {
      errors.push(issue(`${base}.path`, 'duplicate_file_path', `Duplicate file path "${file.path}" in files[].`, 'Ensure every entry in files[] has a unique relative path.'))
    }
    filePaths.add(file.path)
    if (!data.recipe && !file.sha256) {
      errors.push(issue(`${base}.sha256`, 'sha256_required', `File "${file.path}" requires a 64-hex sha256 digest unless generated via recipe.`, 'Compute SHA-256 over the exact file bytes.'))
    }
    if (data.origin !== 'local' && !file.url) {
      errors.push(issue(`${base}.url`, 'file_url_required', `File "${file.path}" requires an https:// download URL.`, 'Pin an immutable https:// URL (commit SHA or release tag).'))
    }
    if (file.url && UNPINNED_BRANCH_URL_RE.test(file.url)) {
      errors.push(issue(`${base}.url`, 'unpinned_branch_url', `File "${file.path}" URL references a mutable branch (main/master).`, 'Pin the URL to a 40-hex commit SHA or release tag per contracts/packs.md.'))
    }
  }

  if (data.license.acceptance === 'required' && data.license.file && !filePaths.has(data.license.file)) {
    errors.push(issue('license.file', 'license_file_missing', `license.file "${data.license.file}" is not present in files[].`, 'Add the license text file to files[] with its byte size and sha256.'))
  }
}

function checkAzgaarImportInvariants(data, errors, warnings) {
  const { info, pack } = data.source
  const stateIds = new Set(pack.states.map((state) => state.i))
  const burgIds = new Set(pack.burgs.filter((burg) => Number.isInteger(burg.i)).map((burg) => burg.i))

  for (let i = 0; i < pack.states.length; i += 1) {
    const state = pack.states[i]
    if (state.i > 0 && state.capital && !burgIds.has(state.capital)) {
      warnings.push(issue(`source.pack.states[${i}].capital`, 'azgaar_unknown_capital_burg', `State "${state.name}" references capital burg #${state.capital}, which is not in pack.burgs[].`, 'Ensure Full JSON export includes all burgs referenced by pack.states[].'))
    }
  }

  for (let i = 0; i < pack.burgs.length; i += 1) {
    const burg = pack.burgs[i]
    if (!burg || !burg.name || burg.removed) continue
    if (typeof burg.x === 'number' && (burg.x < 0 || burg.x > info.width)) {
      warnings.push(issue(`source.pack.burgs[${i}].x`, 'azgaar_burg_out_of_bounds', `Burg "${burg.name}" x=${burg.x} falls outside map width 0..${info.width}.`, 'Verify source.info.width matches the exported Azgaar canvas.'))
    }
    if (typeof burg.y === 'number' && (burg.y < 0 || burg.y > info.height)) {
      warnings.push(issue(`source.pack.burgs[${i}].y`, 'azgaar_burg_out_of_bounds', `Burg "${burg.name}" y=${burg.y} falls outside map height 0..${info.height}.`, 'Verify source.info.height matches the exported Azgaar canvas.'))
    }
    if (burg.state !== undefined && !stateIds.has(burg.state)) {
      warnings.push(issue(`source.pack.burgs[${i}].state`, 'azgaar_unknown_state', `Burg "${burg.name}" references state #${burg.state}, which is absent from pack.states[].`, 'Check that pack.states[] was exported completely.'))
    }
  }

  const cal = data.mapping.calendar
  if (cal.minTick !== undefined && cal.maxTick !== undefined && cal.minTick > cal.maxTick) {
    errors.push(issue('mapping.calendar.minTick', 'calendar_bounds_invalid', `mapping.calendar.minTick (${cal.minTick}) exceeds maxTick (${cal.maxTick}).`, 'Ensure minTick <= maxTick.'))
  }
  if (data.mapping.semanticSlots.heightmap && !pack.cells?.h?.length) {
    warnings.push(issue('source.pack.cells.h', 'azgaar_missing_heightmap', 'mapping.semanticSlots.heightmap is enabled, but source.pack.cells.h is absent.', 'Export Azgaar Full JSON with cell heights to enable hillshading relief.'))
  }
}

function zodIssuesToErrors(zodError) {
  return zodError.issues.map((item) => {
    const path = item.path.length > 0 ? item.path.join('.') : '$'
    return issue(
      path,
      `schema_${item.code}`,
      item.message,
      `Inspect field "${path}" against the canonical contract schema.`,
    )
  })
}

/** Auto-detects the Study contract format identifier from an artifact payload. */
export function detectStudyArtifactFormat(data) {
  if (!isPlainObject(data) || typeof data.format !== 'string') return null
  return FORMAT_SCHEMAS.has(data.format) ? data.format : null
}

/**
 * Deterministically validates a Study artifact against its schema and cross-reference invariants.
 *
 * @param {{ format?: string, data: unknown, trustTier?: 'official' | 'publisher' | 'local' }} input
 * @returns {{ valid: boolean, format: string | null, errors: Array<{ path: string, code: string, message: string, hint: string }>, warnings: Array<{ path: string, code: string, message: string, hint: string }> }}
 */
export function validateStudyArtifact({ format, data, trustTier } = {}) {
  const errors = []
  const warnings = []

  if (!isPlainObject(data)) {
    return {
      valid: false,
      format: format ?? null,
      errors: [issue('$', 'invalid_root', 'Artifact payload must be a JSON object.', 'Pass a parsed JSON object matching one of the Minnex Study contracts.')],
      warnings: [],
    }
  }

  const detected = detectStudyArtifactFormat(data)
  const resolvedFormat = format ?? detected
  if (!resolvedFormat || !FORMAT_SCHEMAS.has(resolvedFormat)) {
    return {
      valid: false,
      format: resolvedFormat ?? null,
      errors: [issue(
        'format',
        'unknown_format',
        `Unsupported or missing contract format "${String(format ?? data.format ?? '')}".`,
        `Use one of: ${SUPPORTED_STUDY_FORMATS.join(', ')}.`,
      )],
      warnings: [],
    }
  }

  if (format && typeof data.format === 'string' && data.format !== format) {
    const v3Compat = format === 'minnex.work-names/4' && data.format === 'minnex.work-names/3'
    if (v3Compat) {
      warnings.push(issue('format', 'legacy_work_names_v3', 'Validating backward-compatible minnex.work-names/3 pack against v4 contract.', 'Upgrade to minnex.work-names/4 when adding world-scoped identities or multi-surface points.'))
    } else {
      errors.push(issue('format', 'format_mismatch', `Requested format "${format}" does not match artifact format "${data.format}".`, `Set format to "${format}" or omit format to auto-detect.`))
    }
  }

  // Run zero-excerpt enforcement before schema checks for work-names so explicit copyright codes always fire.
  const isWorkNames = resolvedFormat === 'minnex.work-names/4' || resolvedFormat === 'minnex.work-names/3'
  if (isWorkNames) {
    scanWorkNamesExcerptFields(data, '', errors)
    scanWorkNamesProseStrings(data, errors)
  }

  const schema = FORMAT_SCHEMAS.get(resolvedFormat)
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    appendAll(errors, zodIssuesToErrors(parsed.error))
    return { valid: false, format: resolvedFormat, errors, warnings }
  }

  const value = parsed.data
  if (resolvedFormat === 'minnex.catalog/1') checkCatalogInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'minnex.study-world/1') checkStudyWorldInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'minnex.study-world-extension/1') checkStudyWorldExtensionInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'minnex.study-corpus/1') checkStudyCorpusInvariants(value, trustTier, errors, warnings)
  else if (isWorkNames) checkWorkNamesInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'minnex.study-lineage/1') checkStudyLineageInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'minnex.pack/1') checkPackInvariants(value, trustTier, errors, warnings)
  else if (resolvedFormat === 'azgaar-import/1') checkAzgaarImportInvariants(value, errors, warnings)

  return {
    valid: errors.length === 0,
    format: resolvedFormat,
    errors,
    warnings,
  }
}
