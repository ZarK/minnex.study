// The separately built, reviewed city and settlement art pack: one immutable SQLite file of
// normalized PNG and WebP illustrations, the manifests they were selected by, and the reviewed
// tables that say which style belongs to which place and time. The application only reads it.

export const WORLD_SETTLEMENT_ART_RESOURCE_ID = 'world-settlement-art'
export const WORLD_SETTLEMENT_ART_DATABASE_ASSET_ID = 'settlement-art'

export const WORLD_SETTLEMENT_ART_APPLICATION_ID = 0x53415254 // "SART"
export const WORLD_SETTLEMENT_ART_SCHEMA_VERSION = 5
export const WORLD_SETTLEMENT_ART_BUILD_VERSION = 6
export const WORLD_SETTLEMENT_ART_FORMAT = 'memex-study-world-settlement-art'

export const WORLD_SETTLEMENT_ART_MANIFEST_IDS = Object.freeze([
  'decor',
  'historical-media',
  'review',
  's2',
  's3',
  'settlement-portrait',
])

// The sizes a register serves, smallest use first. The card reads the inspector register (and
// the smaller region copy of the same drawing on narrow screens); the map's decorations read
// the map register.
export const WORLD_SETTLEMENT_ART_REGISTERS = Object.freeze(['world', 'region', 'battle', 'inspector', 'map'])

export const WORLD_SETTLEMENT_ART_KINDS = Object.freeze([
  'neutral',
  'part',
  'footprint',
  'skin',
  'portrait',
  'decor',
  'real-plan',
  'real-image',
])

export const WORLD_SETTLEMENT_ART_FAMILIES = Object.freeze([
  'mesopotamian',
  'egyptian',
  'levantine',
  'greco-roman',
  'persian-central-asian',
  'south-asian',
  'east-asian',
  'southeast-asian',
  'steppe',
  'norse',
  'high-medieval-european',
  'islamic-medina',
  'sahel',
  'east-southern-african',
  'mesoamerican',
  'andean',
  'oceanian',
  'early-modern-european',
  'industrial',
  'modern',
])

export const WORLD_SETTLEMENT_ART_SIZE_CLASSES = Object.freeze([
  'farmstead',
  'hamlet',
  'village',
  'town',
  'city',
  'metropolis',
])

export const WORLD_SETTLEMENT_ART_MAX_IMAGE_BYTES = 4 * 1024 * 1024
export const WORLD_SETTLEMENT_ART_MAX_PAYLOAD_BYTES = 512 * 1024 * 1024

export const WORLD_SETTLEMENT_ART_REQUIRED_METADATA = Object.freeze([
  'asset_count',
  'build_fingerprint',
  'build_version',
  'format',
  'manifest_count',
  'payload_bytes',
  'payload_count',
  'referenced_bytes',
  'source_fingerprint',
])

export const WORLD_SETTLEMENT_ART_TABLE_COLUMNS = Object.freeze({
  pack_metadata: ['key', 'value'],
  input_manifests: ['id', 'tier', 'schema_version', 'byte_count', 'sha256', 'json_text'],
  image_payloads: ['sha256', 'payload', 'media_type', 'byte_count', 'width', 'height', 'color_type', 'has_transparency'],
  images: ['asset_key', 'register', 'kind', 'family', 'era', 'size_class', 'role', 'source_manifest', 'source_path', 'payload_sha256'],
  review_sources: ['id', 'json_text'],
  era_bands: ['row_number', 'family', 'era', 'start_year', 'end_year', 'source_ids_json', 'metadata_json'],
  settlement_mappings: ['row_number', 'settlement_key', 'family', 'era', 'start_year', 'end_year', 'size_override', 'source_ids_json', 'metadata_json'],
  territory_mappings: ['row_number', 'source_id', 'source_record', 'seshat_id', 'wikidata_id', 'family', 'era', 'start_year', 'end_year', 'source_ids_json', 'metadata_json'],
  part_evidence: ['row_number', 'settlement_key', 'evidence_kind', 'identity_system', 'identity_value', 'claim_id', 'part_role', 'start_year', 'end_year', 'priority', 'label', 'source_ids_json', 'metadata_json'],
  media: ['row_number', 'settlement_key', 'kind', 'image_key', 'caption', 'start_year', 'end_year', 'priority', 'source_ids_json', 'metadata_json'],
  decor_rules: ['rule_key', 'source_ids_json', 'json_text'],
})

// The order images are listed in, which the pack's source fingerprint is computed over.
export const WORLD_SETTLEMENT_ART_REGISTER_ORDER_SQL = `CASE register
  WHEN 'world' THEN 0 WHEN 'region' THEN 1 WHEN 'battle' THEN 2
  WHEN 'inspector' THEN 3 WHEN 'map' THEN 4 ELSE 5 END`
