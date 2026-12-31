// Authoritative registry of Minnex Study open data contracts, Draft 2020-12 JSON Schemas,
// real-world examples, trust-tier licensing rules, and authoring recipes.
// Designed for direct exposure via study.contracts.list, study.contracts.get,
// study.packs.validate, and MCP minnex://study/contracts/<topic> resources.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { SEMANTIC_LAYER_SLOT_IDS, SUPPORTED_STUDY_FORMATS, TRUST_TIERS } from './validate-study-artifact.mjs'

const CONTRACTS_DIR = dirname(fileURLToPath(import.meta.url))
const SCHEMAS_DIR = join(CONTRACTS_DIR, 'schemas')
const EXAMPLES_DIR = join(CONTRACTS_DIR, 'examples')

function loadJson(directory, filename) {
  return JSON.parse(readFileSync(join(directory, filename), 'utf8'))
}

export const STUDY_CONTRACT_URI_PREFIX = 'minnex://study/contracts/'

export const SEMANTIC_LAYER_SLOTS = Object.freeze([
  {
    id: 'polities',
    defaultEarthLabel: 'Realms and borders',
    fantasyLabel: 'Kingdoms and holds',
    scifiLabel: 'Star leagues and compacts',
    defaultTimeBehavior: 'follows-tick',
    description: 'Dated political territories, empires, factions, or spheres of influence.',
  },
  {
    id: 'settlements',
    defaultEarthLabel: 'Cities',
    fantasyLabel: 'Strongholds and ports',
    scifiLabel: 'Inhabited star systems / spaceports',
    defaultTimeBehavior: 'follows-tick',
    description: 'Populated places, capitals, towns, stations, or colonies.',
  },
  {
    id: 'sites',
    defaultEarthLabel: 'Places',
    fantasyLabel: 'Ruins and shrines',
    scifiLabel: 'Relay arrays, bays, and chambers',
    defaultTimeBehavior: 'all-times',
    description: 'Landmarks, sanctuaries, battlefields, and points of interest.',
  },
  {
    id: 'detail-network',
    defaultEarthLabel: 'OpenHistoricalMap detail',
    fantasyLabel: 'Kingsroads and rivers',
    scifiLabel: 'Transit lanes / bulkheads',
    defaultTimeBehavior: 'follows-tick',
    description: 'Linear transport, hydrology, corridor, or street-level vector networks.',
  },
  {
    id: 'environment',
    defaultEarthLabel: 'Living landscapes',
    fantasyLabel: 'Biomes and timberlines',
    scifiLabel: 'Surface biomes and climate zones',
    defaultTimeBehavior: 'nearest-snapshot',
    description: 'Land cover, cropland, vegetation, biomes, or natural ecological zones.',
  },
  {
    id: 'traces',
    defaultEarthLabel: 'Archaeological finds',
    fantasyLabel: 'Expedition traces',
    scifiLabel: 'Sensor telemetry logs',
    defaultTimeBehavior: 'all-times',
    description: 'Fuzzed finds, radiocarbon activity clusters, or historical trace logs.',
  },
  {
    id: 'reference-frame',
    defaultEarthLabel: 'Today’s borders, for reference',
    fantasyLabel: 'Survey scale grid',
    scifiLabel: 'Sector coordinate grid',
    defaultTimeBehavior: 'reference',
    description: 'Optional reference borders or coordinate overlays clearly separated from period data.',
  },
  {
    id: 'relief',
    defaultEarthLabel: 'Terrain relief',
    fantasyLabel: 'Mountain hillshading',
    scifiLabel: 'Orbital altimetry relief',
    defaultTimeBehavior: 'all-times',
    description: 'Elevation DEM tiles (Terrarium/Mapbox) or grayscale heightmaps powering hillshading and 3D relief.',
  },
  {
    id: 'imagery',
    defaultEarthLabel: 'Satellite and historical maps',
    fantasyLabel: 'Painted atlas plate',
    scifiLabel: 'Orbital albedo mosaic',
    defaultTimeBehavior: 'all-times',
    description: 'Raster imagery, orbital mosaics, or georeferenced historical map plates.',
  },
  {
    id: 'craft',
    defaultEarthLabel: 'Engraved atlas details',
    fantasyLabel: 'Engraved parchment details',
    scifiLabel: 'Chart framing',
    defaultTimeBehavior: 'all-times',
    description: 'Procedural cartographic details (laid water lines, coastal ripples, ships, graticule, compass rose).',
  },
])

export const TRUST_TIER_MATRIX = Object.freeze({
  official: Object.freeze({
    tier: 'official',
    title: 'Official Minnex Study catalog',
    storageLocation: 'Shared Minnex pack store (<packs>/<id>/<version>-<sha8>/)',
    allowedSpdx: ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-3.0', 'CC-BY-SA-4.0', 'LicenseRef-Public-Domain', 'MIT', 'Apache-2.0'],
    forbiddenLicenses: ['LicenseRef-User-Personal', 'CC-BY-NC-*', 'CC-BY-ND-*', 'unknown'],
    copyrightStandard: 'Norway/EU Life+70 for both original author AND translator/critical editor, plus open transcription license with zero NC/ND restrictions.',
    requiresHttpsPins: true,
    requiresAcceptance: false,
    publiclyRedistributable: true,
  }),
  publisher: Object.freeze({
    tier: 'publisher',
    title: 'Third-party publisher HTTPS feed',
    storageLocation: 'Shared Minnex pack store with publisher acceptance tracking',
    allowedSpdx: ['Any valid SPDX expression', 'LicenseRef-<PublisherSlug>'],
    forbiddenLicenses: ['LicenseRef-User-Personal', 'unknown'],
    copyrightStandard: 'Self-hosted by the rights holder (studio, university, historical press) over HTTPS with SHA-256 asset pins and explicit reader license acceptance when restricted.',
    requiresHttpsPins: true,
    requiresAcceptance: 'required when commercial === "restricted" or custom LicenseRef-* is used',
    publiclyRedistributable: 'Controlled by publisher license terms',
  }),
  local: Object.freeze({
    tier: 'local',
    title: 'Private device-local pack',
    storageLocation: '~/Minnex/Study/local-packs/<packId>/ (isolated from shared cache, never exported publicly)',
    allowedSpdx: ['LicenseRef-User-Personal', 'Any valid SPDX expression'],
    forbiddenLicenses: ['unknown'],
    copyrightStandard: 'Private personal-use books, coursework, or custom campaign worlds owned locally by the reader.',
    requiresHttpsPins: false,
    requiresAcceptance: false,
    publiclyRedistributable: false,
  }),
})

export const AZGAAR_FIELD_MAPPINGS = Object.freeze([
  { azgaarField: 'info.mapName / info.seed', targetFormat: 'minnex.study-world/1', targetField: 'title / metadata seed', notes: 'Map name becomes the default world and surface title; seed is preserved for reproducible rebuilds.' },
  { azgaarField: 'info.width, info.height, settings.distanceScale', targetFormat: 'minnex.study-world/1', targetField: 'surfaces[0].spatial', notes: 'Maps to planar-bounds [0, 0, width, height] with unitScaleKm from settings.distanceScale.' },
  { azgaarField: 'info.era / settings.era / info.eraShort', targetFormat: 'minnex.study-world/1', targetField: 'calendar.eras[0]', notes: 'Creates a declarative era with shortLabel and currentTick from info.year.' },
  { azgaarField: 'pack.states[] (i > 0)', targetFormat: 'minnex.study-world/1', targetField: 'semanticLayers.polities', notes: 'State polygons and colors become GeoJSON polity features; state.form also seeds sovereign offices in minnex.study-lineage/1.' },
  { azgaarField: 'pack.burgs[] (i > 0)', targetFormat: 'minnex.study-world/1', targetField: 'semanticLayers.settlements', notes: 'Burg x/y coordinates, population, capital, port, and walls map to dated settlement points.' },
  { azgaarField: 'pack.rivers[]', targetFormat: 'minnex.study-world/1', targetField: 'semanticLayers.environment (or detail-network)', notes: 'River cell chains convert to GeoJSON LineStrings with basin and length metadata.' },
  { azgaarField: 'pack.routes[]', targetFormat: 'minnex.study-world/1', targetField: 'semanticLayers.detail-network', notes: 'Roads, trails, and sea routes convert to typed network LineStrings.' },
  { azgaarField: 'pack.cells.h[]', targetFormat: 'minnex.study-world/1', targetField: 'semanticLayers.relief', notes: 'Azgaar height values (0-100, sea level 20) rasterize to a grayscale heightmap PNG or Terrarium PMTiles archive.' },
  { azgaarField: 'pack.states[].form & fullName', targetFormat: 'minnex.study-lineage/1', targetField: 'offices[]', notes: 'Extracts world-scoped sovereign offices linked to each realm polygon for dynastic timelines.' },
])

const CONTRACT_DEFINITIONS = Object.freeze([
  {
    topic: 'catalog',
    format: 'minnex.catalog/1',
    title: 'Dynamic Catalog Feed',
    summary: 'HTTPS or local catalog feed declaring packs with worldId, trustTier, packKind, tierGroup/tier, license terms, and SHA-256 asset pins.',
    schemaFile: 'catalog.schema.json',
    exampleFiles: ['catalog-publisher.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'Every pack id in packs[] must be unique and must not equal the reserved id "location".',
      'Every asset must specify a 64-hex lowercase sha256 and integer bytes >= 1; official/publisher assets must use pinned https:// URLs.',
      'license.spdx and license.commercial must never be "unknown"; acceptance: "required" requires an OS-safe license.file.',
      'official tier rejects NC/ND licenses and LicenseRef-User-Personal; local tier permits LicenseRef-User-Personal.',
      'tierGroup and tier pair up Compact/Low vs Default/Full variants cleanly.',
    ],
    authoringRecipe: [
      'Choose a stable catalog id and set trustTier ("official", "publisher", or "local").',
      'List every pack with worldId (default "earth"), packKind, semantic version, and license block.',
      'Compute SHA-256 and exact byte sizes for every file in assets[] and pin immutable HTTPS URLs (never branch URLs).',
      'For restricted publisher IP, include LICENSE.txt in assets[] and set license.acceptance: "required" + license.file: "LICENSE.txt".',
      'Validate the complete feed with validateStudyArtifact({ format: "minnex.catalog/1", data }) before hosting.',
    ],
  },
  {
    topic: 'study-world',
    format: 'minnex.study-world/1',
    title: 'Multi-Surface World Manifest',
    summary: 'Declarative universe manifest supporting custom multi-era calendars, spherical or planar surfaces, 10 semantic layer slots, multi-deck structures, craft toggles, and cross-surface portals.',
    schemaFile: 'study-world.schema.json',
    exampleFiles: ['study-world-fantasy-planar.example.json', 'study-world-scifi-multisurface.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'defaultSurfaceId must reference a surfaceId defined in surfaces[].',
      'Every parentSurfaceId must reference another surfaceId in surfaces[] with zero cycles.',
      'Every portal.targetSurfaceId (and optional targetLevelId / fromLevelId) must exist.',
      'calendar.eras[] must be non-overlapping and contiguous (prev.endTick + 1 === next.startTick); defaultTick and milestones must fall within [minTick, maxTick].',
      'planar-bounds requires minX < maxX, minY < maxY, and unitScaleKm > 0; semanticLayers accepts only the 10 canonical slot IDs.',
    ],
    authoringRecipe: [
      'Pick a lowercase worldId and set entityNamespace to "world:<worldId>".',
      'Define calendar.eras[] with direction "down" (like BCE) or "up" (like CE) so consecutive eras meet with no gaps or overlaps.',
      'Add one or more surfaces[] using kind "celestial-overview", "globe", "continent", or "structure" (with levels[] for multi-deck interiors).',
      'Bind only the semanticLayers slots your world actually provides; Map Studio automatically omits undeclared slots and craft flags.',
      'Connect surfaces with portals[] and validate with validateStudyArtifact({ format: "minnex.study-world/1", data }).',
    ],
  },
  {
    topic: 'study-corpus',
    format: 'minnex.study-corpus/1',
    title: 'Self-Describing Work Manifest (corpus.json)',
    summary: 'Declarative corpus manifest registering a book, saga, or chronicle into Reading, Table of Contents, Full-Text Search, Notes, and Atlas.',
    schemaFile: 'study-corpus.schema.json',
    exampleFiles: ['study-corpus.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'editions[] must be non-empty with unique editionId values and OS-safe relative entryAsset paths.',
      'setting.startTick <= setting.endTick (and startYear <= endYear if legacy year fields are provided).',
      'namesAsset (if present) must use an OS-safe relative path pointing to a minnex.work-names/3 or v4 JSON file.',
      'official tier rejects NC/ND and LicenseRef-User-Personal; local tier permits LicenseRef-User-Personal.',
    ],
    authoringRecipe: [
      'Set worldId ("earth" or a custom worldId), stable slug workId, title, author, and setting span.',
      'Package normalized chapters (JSON, EPUB, Markdown, TEI XML, or USFM) inside the pack folder using OS-safe relative paths.',
      'Declare each edition in editions[] and optionally attach a zero-excerpt minnex.work-names/4 file via namesAsset.',
      'Set trustTier and license ("LicenseRef-User-Personal" for private local books; verified SPDX for shared feeds).',
      'Validate corpus.json with validateStudyArtifact({ format: "minnex.study-corpus/1", data }).',
    ],
  },
  {
    topic: 'work-names',
    format: 'minnex.work-names/4',
    title: 'Work Names & Relations Pack',
    summary: 'Multi-world, multi-surface people, places, events, groups, and person-place relations with strict zero-excerpt copyright enforcement.',
    schemaFile: 'work-names.schema.json',
    exampleFiles: ['work-names-v4.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'Zero-excerpt copyright rule: forbids excerpt/quote/snippet/passage/text fields and rejects prose sentences anywhere in names packs (relations may only hold a numeric 0-based sentence index).',
      'Entity keys must be unique across people, places, events, and groups; counts must match array lengths.',
      'identity.id uses canonical <authority>:<id> (wikidata:Q1405, world:<worldId>:person:<slug>, work:<workId>:person:<key>) and must match legacy qid when both are present.',
      'point supports both spherical { lon, lat } and multi-surface planar { x, y, worldId?, surfaceId? } coordinates; point.source must be credited in data[].',
      'relations[] must reference existing person and place keys with end >= start.',
    ],
    authoringRecipe: [
      'Set format to "minnex.work-names/4", worldId, workId, editionId, setting ticks, and credited data[] sources.',
      'Populate people[], places[], events[], and groups[] with concise printed matchNames and unit addresses (never copy prose sentences).',
      'Assign canonical <authority>:<id> identities (keeping legacy qid on Wikidata links for v3 compatibility) and surface-aware points.',
      'Record person-place interactions in relations[] using typed roles (located-at, travels-to, arrived-at, departed-from, passes-through, origin-of, mentioned-with) and numeric sentence indexes only.',
      'Validate with validateStudyArtifact({ format: "minnex.work-names/4", data }) to confirm zero excerpt violations.',
    ],
  },
  {
    topic: 'study-lineage',
    format: 'minnex.study-lineage/1',
    title: 'World-Scoped Lineage Pack',
    summary: 'Sovereign offices, dynasties/houses, acyclic family genealogies, reigns, and custom encyclopedia reference URLs for any world.',
    schemaFile: 'study-lineage.schema.json',
    exampleFiles: ['study-lineage.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'officeId, houseId, and personId values must each be unique.',
      'Every parentId, spouseId, houseId, officeId, and reign reference must resolve inside the pack.',
      'Parent/child ancestry (people[].parentIds) and house inheritance (houses[].parentHouseId) must be strictly acyclic (DAG).',
      'birthTick <= deathTick, foundedTick <= dissolvedTick, and reign startTick <= endTick.',
    ],
    authoringRecipe: [
      'Set worldId and list sovereign offices[] linked to map realmIds (plus precededBy/continuedBy regime transitions).',
      'Define houses[] with optional parentHouseId for cadet branches and custom colorHex.',
      'Add people[] with acyclic parentIds[], spouseIds[], houseIds[], lifespan ticks, and optional referenceUrl links.',
      'Add reigns[] binding each ruler to an officeId with startTick/endTick and succession links.',
      'Validate with validateStudyArtifact({ format: "minnex.study-lineage/1", data }) to verify referential integrity and acyclicity.',
    ],
  },
  {
    topic: 'pack',
    format: 'minnex.pack/1',
    title: 'Minnex Core Pack Manifest',
    summary: 'Shared Minnex pack store manifest aligned with minnex.core contracts/packs.md, supporting upstream, minnex, and private local origins.',
    schemaFile: 'pack.schema.json',
    exampleFiles: ['pack.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'id must not be "location"; every files[].path must obey cross-OS safe path rules (no .., leading /, or Windows device names).',
      'Non-recipe files require 64-hex sha256 digests; non-local files require pinned https:// URLs (never mutable branch URLs).',
      'origin: "minnex" requires derivedFrom; Minnex-made models also require derivedFrom.trainingData and non-empty license.limits.',
      'license.spdx and license.commercial cannot be "unknown"; acceptance: "required" requires license.file to exist in files[].',
    ],
    authoringRecipe: [
      'Align id, version, kind, engine, capabilities, and source with minnex.core contracts/packs.md.',
      'Record exact byte size, SHA-256, and pinned HTTPS URL for every file (or split >2 GiB files into parts[]).',
      'Set origin: "local" and spdx: "LicenseRef-User-Personal" strictly for private Study local-packs.',
      'Validate with validateStudyArtifact({ format: "minnex.pack/1", data, trustTier }).',
    ],
  },
  {
    topic: 'azgaar-import',
    format: 'azgaar-import/1',
    title: 'Azgaar Fantasy Map Generator Import Mapping',
    summary: 'Declarative mapping descriptor converting Azgaar Full JSON exports (pack.states, pack.burgs, pack.rivers, pack.routes, pack.cells.h, info eras/seed) into minnex.study-world/1 and minnex.study-lineage/1.',
    schemaFile: 'azgaar-import.schema.json',
    exampleFiles: ['azgaar-import.example.json'],
    trustTiers: TRUST_TIERS,
    invariants: [
      'source.info must provide mapName, seed, positive width, and positive height; source.pack requires states[] and burgs[].',
      'mapping.spatial requires planar-bounds with positive unitScaleKm; mapping.semanticSlots maps states->polities and burgs->settlements.',
      'source.pack.cells.h values must stay in Azgaar 0..100 elevation scale (default sea level 20).',
    ],
    authoringRecipe: [
      'In Azgaar Fantasy Map Generator, export JSON (Full) so pack.states, pack.burgs, pack.rivers, pack.routes, and pack.cells.h are included.',
      'Create an azgaar-import/1 descriptor naming your target worldId, surfaceId, unitScaleKm, and era calendar fields.',
      'Enable mapping.lineage.extractStateOffices to seed minnex.study-lineage/1 offices from Azgaar state forms.',
      'Validate the descriptor with validateStudyArtifact({ format: "azgaar-import/1", data }) before running conversion.',
    ],
  },
])

const CONTRACT_CACHE = new Map()
const LOOKUP_INDEX = new Map()

for (const def of CONTRACT_DEFINITIONS) {
  const schema = loadJson(SCHEMAS_DIR, def.schemaFile)
  const examples = def.exampleFiles.map((filename) => ({
    filename,
    data: loadJson(EXAMPLES_DIR, filename),
  }))
  const record = Object.freeze({
    topic: def.topic,
    format: def.format,
    title: def.title,
    summary: def.summary,
    resourceUri: `${STUDY_CONTRACT_URI_PREFIX}${def.topic}`,
    schemaFile: def.schemaFile,
    exampleFiles: Object.freeze([...def.exampleFiles]),
    trustTiers: def.trustTiers,
    schema,
    examples,
    licensingMatrix: TRUST_TIER_MATRIX,
    invariants: Object.freeze([...def.invariants]),
    authoringRecipe: Object.freeze([...def.authoringRecipe]),
    ...(def.topic === 'azgaar-import' ? { fieldMappings: AZGAAR_FIELD_MAPPINGS } : {}),
    ...(def.topic === 'study-world' ? { semanticLayerSlots: SEMANTIC_LAYER_SLOTS } : {}),
  })
  CONTRACT_CACHE.set(def.topic, record)
  LOOKUP_INDEX.set(def.topic, record)
  LOOKUP_INDEX.set(def.format, record)
  LOOKUP_INDEX.set(record.resourceUri, record)
}

// Reference topics for MCP / study.contracts.get convenience lookups.
const REFERENCE_TOPICS = new Map([
  ['licensing', Object.freeze({
    topic: 'licensing',
    format: null,
    title: 'Trust Tiers & Licensing Matrix',
    summary: 'Comparison of official, third-party publisher, and private local pack licensing and storage rules.',
    resourceUri: `${STUDY_CONTRACT_URI_PREFIX}licensing`,
    licensingMatrix: TRUST_TIER_MATRIX,
  })],
  ['semantic-layers', Object.freeze({
    topic: 'semantic-layers',
    format: null,
    title: 'Semantic Map Layer Slots',
    summary: 'The 10 world-agnostic Map Studio semantic layer slots supported by minnex.study-world/1.',
    resourceUri: `${STUDY_CONTRACT_URI_PREFIX}semantic-layers`,
    slotIds: SEMANTIC_LAYER_SLOT_IDS,
    slots: SEMANTIC_LAYER_SLOTS,
  })],
])

export const STUDY_CONTRACT_FORMATS = SUPPORTED_STUDY_FORMATS

/** Lists every Study open data contract with its format id, summary, and MCP resource URI. */
export function listStudyContracts() {
  return CONTRACT_DEFINITIONS.map((def) => ({
    topic: def.topic,
    format: def.format,
    title: def.title,
    summary: def.summary,
    resourceUri: `${STUDY_CONTRACT_URI_PREFIX}${def.topic}`,
    schemaFile: def.schemaFile,
    exampleFiles: [...def.exampleFiles],
    trustTiers: [...def.trustTiers],
  }))
}

/**
 * Fetches one contract bundle by topic slug ("study-world"), format id ("minnex.study-world/1"),
 * MCP URI ("minnex://study/contracts/study-world"), or reference topic ("licensing", "semantic-layers").
 */
export function getStudyContract(topicOrFormat) {
  if (typeof topicOrFormat !== 'string') return null
  const normalized = topicOrFormat.trim()
  if (LOOKUP_INDEX.has(normalized)) return LOOKUP_INDEX.get(normalized)
  const stripped = normalized.startsWith(STUDY_CONTRACT_URI_PREFIX)
    ? normalized.slice(STUDY_CONTRACT_URI_PREFIX.length)
    : normalized
  if (LOOKUP_INDEX.has(stripped)) return LOOKUP_INDEX.get(stripped)
  if (REFERENCE_TOPICS.has(stripped)) return REFERENCE_TOPICS.get(stripped)
  return null
}

/** Returns MCP resource descriptors for minnex://study/contracts/<topic>. */
export function listContractResources() {
  const formatResources = CONTRACT_DEFINITIONS.map((def) => ({
    uri: `${STUDY_CONTRACT_URI_PREFIX}${def.topic}`,
    name: def.topic,
    title: `${def.title} (${def.format})`,
    description: def.summary,
    mimeType: 'application/json',
  }))
  const refResources = [...REFERENCE_TOPICS.values()].map((ref) => ({
    uri: ref.resourceUri,
    name: ref.topic,
    title: ref.title,
    description: ref.summary,
    mimeType: 'application/json',
  }))
  return [...formatResources, ...refResources]
}
