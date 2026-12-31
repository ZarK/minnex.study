import {
  MAP_ART_FAMILIES,
  MAP_ART_REGISTERS,
  MAP_ART_SNAPSHOT_YEARS,
  MAX_GROUND_GLYPHS_PER_TILE,
  MAX_MAP_ART_TILE_BYTES,
} from './world-map-art-placement.mjs'

// Immutable installed map-art pack schema. The build pipeline writes one
// world-map-art.sqlite file, validates it, and publishes the file by exact
// byte count and SHA-256. Runtime requests only read prebuilt PBF and PNG
// payloads from this database; they never derive or cache viewport tiles.

export const WORLD_MAP_ART_APPLICATION_ID = 0x4d415254 // "MART"
export const WORLD_MAP_ART_SCHEMA_VERSION = 2
export const WORLD_MAP_ART_TILE_MAX_ZOOM = 14
export const WORLD_MAP_ART_TILE_MAX_BYTES = MAX_MAP_ART_TILE_BYTES
export const WORLD_MAP_ART_GLYPH_MAX_PER_TILE = MAX_GROUND_GLYPHS_PER_TILE
export const WORLD_MAP_ART_TIMELESS_SNAPSHOT = -2_147_483_648
export const WORLD_MAP_ART_VEGETATION_SPRITES_MIN = 8
export const WORLD_MAP_ART_VEGETATION_SPRITES_MAX = 14
export const WORLD_MAP_ART_DECOR_CANDIDATE_LAYER = 'decor_art'
export const WORLD_MAP_ART_DECOR_CANDIDATE_ZOOM = 7
export const WORLD_MAP_ART_DECOR_ZONES = Object.freeze(['open-water', 'desert'])

export const WORLD_MAP_ART_VECTOR_LAYERS = Object.freeze([
  'ground_art',
  'relief_art',
  'shore_art',
  WORLD_MAP_ART_DECOR_CANDIDATE_LAYER,
])

export const WORLD_MAP_ART_RASTER_LAYERS = Object.freeze([
  'biome-wash',
  'water-depth',
  'coast-band',
  'dem',
])

export const WORLD_MAP_ART_REGISTERS = Object.freeze([
  ...MAP_ART_REGISTERS.map((register) => Object.freeze({
    id: register.id,
    spriteSuffix: register.id,
    minimumZoom: register.minZoom,
    maximumZoom: register.maxZoom,
  })),
])

export const WORLD_MAP_ART_SNAPSHOT_YEARS = MAP_ART_SNAPSHOT_YEARS
export const WORLD_MAP_ART_FAMILIES = MAP_ART_FAMILIES

export const WORLD_MAP_ART_REQUIRED_SOURCE_IDS = Object.freeze([
  'resolve-ecoregions',
  'hyde-landuse',
  'etopo-2022',
  'natural-earth-land',
  'natural-earth-lakes',
  'natural-earth-bathymetry',
  'natural-earth-rivers',
  'map-art-assets',
])

export const WORLD_MAP_ART_REQUIRED_PROBES = Object.freeze([
  'levant',
  'amazon',
  'congo',
  'andes',
  'eurasian-steppe',
  'gobi',
  'southeast-asian-tropics',
  'sahel',
  'australian-interior',
  'arctic',
  'sahara-nile',
  'oslofjord',
  'world',
])

export const WORLD_MAP_ART_REQUIRED_METADATA = Object.freeze([
  'art_manifest_sha256',
  'build_fingerprint',
  'format',
  'placement_model',
])

export const WORLD_MAP_ART_TABLE_COLUMNS = Object.freeze({
  art_metadata: ['key', 'value'],
  sources: ['id', 'label', 'version', 'source_url', 'license_id', 'license_url', 'attribution', 'retrieved_at', 'metadata_json'],
  source_assets: ['source_id', 'asset_id', 'url', 'bytes', 'sha256'],
  snapshots: ['year', 'source_label'],
  snapshot_inputs: ['snapshot_year', 'source_id', 'channel', 'asset_id'],
  registers: ['id', 'sprite_suffix', 'minimum_zoom', 'maximum_zoom'],
  vector_layers: ['name'],
  raster_layers: ['name', 'temporal'],
  biome_family_crosswalk: ['biome_number', 'family_id', 'sprite_id'],
  sprite_manifest: ['base_sprite', 'register_id', 'image_name', 'family_id', 'kind', 'width', 'height', 'sha256'],
  vector_tiles: ['snapshot_year', 'z', 'x', 'y', 'pbf', 'byte_count', 'ground_glyph_count', 'sha256'],
  raster_tiles: ['layer', 'snapshot_year', 'z', 'x', 'y', 'png', 'byte_count', 'width', 'height', 'sha256'],
  sprite_atlases: ['palette', 'json_text', 'png', 'byte_count', 'width', 'height', 'sha256'],
  coverage_probes: ['id', 'longitude', 'latitude', 'snapshot_year', 'expected_family', 'notes'],
})

export function createWorldMapArtSchema(database) {
  database.exec(`
    PRAGMA application_id = ${WORLD_MAP_ART_APPLICATION_ID};
    PRAGMA user_version = ${WORLD_MAP_ART_SCHEMA_VERSION};
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous = FULL;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE art_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;

    CREATE TABLE sources (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL CHECK (length(label) > 0),
      version TEXT NOT NULL CHECK (length(version) > 0),
      source_url TEXT NOT NULL CHECK (length(source_url) > 0),
      license_id TEXT NOT NULL CHECK (length(license_id) > 0),
      license_url TEXT NOT NULL CHECK (length(license_url) > 0),
      attribution TEXT NOT NULL CHECK (length(attribution) > 0),
      retrieved_at TEXT NOT NULL CHECK (length(retrieved_at) > 0),
      metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json))
    ) STRICT;

    CREATE TABLE source_assets (
      source_id TEXT NOT NULL REFERENCES sources(id),
      asset_id TEXT NOT NULL,
      url TEXT NOT NULL CHECK (length(url) > 0),
      bytes INTEGER NOT NULL CHECK (bytes > 0),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 GLOB '[0-9a-f]*'),
      PRIMARY KEY (source_id, asset_id)
    ) STRICT;

    CREATE TABLE snapshots (
      year INTEGER PRIMARY KEY,
      source_label TEXT NOT NULL CHECK (length(source_label) > 0)
    ) STRICT;

    CREATE TABLE snapshot_inputs (
      snapshot_year INTEGER NOT NULL REFERENCES snapshots(year),
      source_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      PRIMARY KEY (snapshot_year, source_id, channel),
      FOREIGN KEY (source_id, asset_id) REFERENCES source_assets(source_id, asset_id)
    ) STRICT;

    CREATE TABLE registers (
      id TEXT PRIMARY KEY,
      sprite_suffix TEXT NOT NULL UNIQUE,
      minimum_zoom REAL NOT NULL CHECK (minimum_zoom >= 0),
      maximum_zoom REAL NOT NULL CHECK (maximum_zoom > minimum_zoom AND maximum_zoom <= 18)
    ) STRICT;

    CREATE TABLE vector_layers (
      name TEXT PRIMARY KEY
    ) STRICT;

    CREATE TABLE raster_layers (
      name TEXT PRIMARY KEY,
      temporal INTEGER NOT NULL CHECK (temporal IN (0, 1))
    ) STRICT;

    CREATE TABLE biome_family_crosswalk (
      biome_number INTEGER PRIMARY KEY CHECK (biome_number BETWEEN 1 AND 14),
      family_id TEXT NOT NULL UNIQUE CHECK (length(family_id) > 0),
      sprite_id TEXT NOT NULL UNIQUE CHECK (length(sprite_id) > 0)
    ) STRICT;

    -- The first release registers reviewed PNG files bundled by Vite. This
    -- manifest is still part of the data pack so the placement output and the
    -- application sprite ids cannot drift apart. Packed MapLibre atlases are
    -- optional and use sprite_atlases when a future release includes them.
    CREATE TABLE sprite_manifest (
      base_sprite TEXT NOT NULL,
      register_id TEXT NOT NULL REFERENCES registers(id),
      image_name TEXT NOT NULL UNIQUE,
      family_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('vegetation', 'relief', 'shore')),
      width INTEGER CHECK (width IS NULL OR width > 0),
      height INTEGER CHECK (height IS NULL OR height > 0),
      sha256 TEXT CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 GLOB '[0-9a-f]*')),
      PRIMARY KEY (base_sprite, register_id)
    ) STRICT;

    CREATE TABLE vector_tiles (
      snapshot_year INTEGER NOT NULL REFERENCES snapshots(year),
      z INTEGER NOT NULL CHECK (z BETWEEN 0 AND ${WORLD_MAP_ART_TILE_MAX_ZOOM}),
      x INTEGER NOT NULL CHECK (x >= 0 AND x < (1 << z)),
      y INTEGER NOT NULL CHECK (y >= 0 AND y < (1 << z)),
      pbf BLOB NOT NULL,
      byte_count INTEGER NOT NULL CHECK (byte_count BETWEEN 1 AND ${WORLD_MAP_ART_TILE_MAX_BYTES}),
      ground_glyph_count INTEGER NOT NULL CHECK (ground_glyph_count BETWEEN 0 AND ${WORLD_MAP_ART_GLYPH_MAX_PER_TILE}),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 GLOB '[0-9a-f]*'),
      PRIMARY KEY (snapshot_year, z, x, y)
    ) STRICT;

    CREATE TABLE raster_tiles (
      layer TEXT NOT NULL REFERENCES raster_layers(name),
      snapshot_year INTEGER NOT NULL,
      z INTEGER NOT NULL CHECK (z BETWEEN 0 AND ${WORLD_MAP_ART_TILE_MAX_ZOOM}),
      x INTEGER NOT NULL CHECK (x >= 0 AND x < (1 << z)),
      y INTEGER NOT NULL CHECK (y >= 0 AND y < (1 << z)),
      png BLOB NOT NULL,
      byte_count INTEGER NOT NULL CHECK (byte_count > 0 AND byte_count <= ${WORLD_MAP_ART_TILE_MAX_BYTES}),
      width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
      height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 GLOB '[0-9a-f]*'),
      PRIMARY KEY (layer, snapshot_year, z, x, y)
    ) STRICT;

    CREATE TABLE sprite_atlases (
      palette TEXT PRIMARY KEY,
      json_text TEXT NOT NULL CHECK (json_valid(json_text)),
      png BLOB NOT NULL,
      byte_count INTEGER NOT NULL CHECK (byte_count > 0 AND byte_count <= ${WORLD_MAP_ART_TILE_MAX_BYTES}),
      width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
      height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 GLOB '[0-9a-f]*')
    ) STRICT;

    CREATE TABLE coverage_probes (
      id TEXT PRIMARY KEY,
      longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
      latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
      snapshot_year INTEGER NOT NULL REFERENCES snapshots(year),
      expected_family TEXT,
      notes TEXT NOT NULL DEFAULT ''
    ) STRICT;

    CREATE INDEX vector_tiles_xyz ON vector_tiles(z, x, y, snapshot_year);
    CREATE INDEX raster_tiles_xyz ON raster_tiles(layer, z, x, y, snapshot_year);
    CREATE INDEX snapshot_inputs_channel ON snapshot_inputs(snapshot_year, channel);
    CREATE INDEX sprite_manifest_name ON sprite_manifest(image_name);
  `)
}
