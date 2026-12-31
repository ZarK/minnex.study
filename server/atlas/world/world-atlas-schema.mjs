import { DatabaseSync } from 'node:sqlite'

// Derived worldwide atlas index schema. The index is rebuildable from the
// installed world-history-atlas resource, fingerprinted by source and version
// constants, validated before activation, and replaced atomically.
//
// All year columns hold internal astronomical integers (0 = 1 BCE); raw source
// years live only in explicitly named source_* columns for traceability.
//
// Every map layer table has a matching RTree bounds table with exactly one
// bounds row per feature; the builder validates that parity after every build.

// 13: realm_other_names, the names the Pleiades gazetteer gives a realm besides its own.
// 15: current_countries pre-simplified world (0.12°) and detail (0.015°) registers for z0–z6 tiles.
export const WORLD_ATLAS_SCHEMA_VERSION = 15
export const GEOMETRY_SIMPLIFICATION_VERSION = 1
export const DETAIL_TOLERANCE_DEGREES = 0.015
export const WORLD_TOLERANCE_DEGREES = 0.12

export function createWorldAtlasSchema(database) {
  database.exec(`
    PRAGMA application_id = 1296385113;
    PRAGMA user_version = ${WORLD_ATLAS_SCHEMA_VERSION};
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous = FULL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -131072;
  `)
  database.exec(`
    CREATE TABLE atlas_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;

    CREATE TABLE sources (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      version TEXT NOT NULL,
      source_url TEXT NOT NULL,
      license_id TEXT NOT NULL,
      license_url TEXT NOT NULL,
      attribution TEXT NOT NULL,
      retrieved_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json))
    ) STRICT;

    CREATE TABLE territories (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      source_record INTEGER NOT NULL,
      name TEXT NOT NULL,
      valid_from INTEGER NOT NULL,
      valid_to INTEGER NOT NULL,
      source_from_year INTEGER NOT NULL,
      source_to_year INTEGER NOT NULL,
      territory_type TEXT NOT NULL,
      area_sq_km REAL,
      wikidata_id TEXT,
      wikipedia_slug TEXT,
      seshat_id TEXT,
      member_of TEXT,
      components TEXT,
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_detail_json TEXT NOT NULL CHECK (json_valid(geometry_detail_json)),
      geometry_world_json TEXT NOT NULL CHECK (json_valid(geometry_world_json)),
      original_point_count INTEGER NOT NULL,
      detail_point_count INTEGER NOT NULL,
      world_point_count INTEGER NOT NULL,
      wikidata_url TEXT,
      wikipedia_url TEXT,
      seshat_url TEXT,
      -- Cliopatria's own name, Wikidata id and article where the realm reconciliation changed
      -- them (realm-reconciliation-ingest.mjs), and why, as JSON; null without realm facts.
      source_name TEXT,
      source_wikidata_id TEXT,
      source_wikipedia_slug TEXT,
      reconciliation_json TEXT CHECK (reconciliation_json IS NULL OR json_valid(reconciliation_json)),
      UNIQUE (source_id, source_record),
      CHECK (valid_from <= valid_to),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE territory_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE land_use_slices (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      year INTEGER NOT NULL UNIQUE,
      label TEXT NOT NULL,
      time_code TEXT NOT NULL UNIQUE,
      year_basis TEXT NOT NULL
    ) STRICT;

    CREATE TABLE land_use_regions (
      region_id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      region_name TEXT NOT NULL,
      world_region_id INTEGER NOT NULL,
      world_region_name TEXT NOT NULL,
      total_area_km2 REAL NOT NULL,
      land_area_km2 REAL NOT NULL,
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_json TEXT NOT NULL CHECK (json_valid(geometry_json)),
      geometry_detail_json TEXT CHECK (geometry_detail_json IS NULL OR json_valid(geometry_detail_json)),
      geometry_world_json TEXT CHECK (geometry_world_json IS NULL OR json_valid(geometry_world_json)),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE land_use_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE land_use_assessments (
      id INTEGER PRIMARY KEY,
      slice_id INTEGER NOT NULL REFERENCES land_use_slices(id),
      region_id INTEGER NOT NULL REFERENCES land_use_regions(region_id),
      foraging TEXT NOT NULL,
      foraging_rank INTEGER NOT NULL,
      extensive_agriculture TEXT NOT NULL,
      extensive_agriculture_rank INTEGER NOT NULL,
      intensive_agriculture TEXT NOT NULL,
      intensive_agriculture_rank INTEGER NOT NULL,
      pastoralism TEXT NOT NULL,
      pastoralism_rank INTEGER NOT NULL,
      urban_centers TEXT NOT NULL,
      urban_centers_rank INTEGER NOT NULL,
      dominant_use TEXT NOT NULL,
      dominant_label TEXT NOT NULL,
      dominant_rank INTEGER NOT NULL,
      leading_uses TEXT NOT NULL,
      description TEXT NOT NULL,
      responses_json TEXT NOT NULL CHECK (json_valid(responses_json)),
      UNIQUE (slice_id, region_id)
    ) STRICT;

    CREATE TABLE radiocarbon_samples (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      source_row INTEGER NOT NULL,
      calendar_year INTEGER,
      calendar_from INTEGER,
      calendar_to INTEGER,
      calibration_curve TEXT,
      calibration_status TEXT NOT NULL,
      calibration_region_rule TEXT,
      calibration_reason TEXT,
      calibration_source_id TEXT NOT NULL REFERENCES sources(id),
      material TEXT,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      site_name TEXT,
      country TEXT,
      continent TEXT NOT NULL,
      UNIQUE (source_id, source_row),
      CHECK (longitude BETWEEN -180 AND 180),
      CHECK (latitude BETWEEN -90 AND 90),
      CHECK (calendar_year IS NULL OR (calendar_from <= calendar_year AND calendar_year <= calendar_to))
    ) STRICT;

    CREATE VIRTUAL TABLE radiocarbon_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE radiocarbon_details (
      sample_id INTEGER PRIMARY KEY REFERENCES radiocarbon_samples(id),
      lab_id TEXT,
      age_bp REAL NOT NULL,
      age_error REAL,
      taxa TEXT,
      d13c REAL,
      d13c_source TEXT,
      method TEXT,
      location_accuracy REAL,
      period TEXT,
      site_id TEXT,
      province TEXT,
      dataset_source TEXT,
      reference TEXT
    ) STRICT;

    CREATE TABLE landmarks (
      id INTEGER PRIMARY KEY,
      qid TEXT NOT NULL UNIQUE,
      source_id TEXT NOT NULL REFERENCES sources(id),
      label TEXT NOT NULL,
      description TEXT,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      coordinate_precision REAL,
      inception_year INTEGER,
      inception_precision TEXT CHECK (inception_precision IS NULL OR inception_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      inception_earliest INTEGER,
      inception_latest INTEGER,
      inception_offset_ms INTEGER,
      start_year INTEGER,
      start_precision TEXT CHECK (start_precision IS NULL OR start_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      start_earliest INTEGER,
      start_latest INTEGER,
      start_offset_ms INTEGER,
      dissolved_year INTEGER,
      dissolved_precision TEXT CHECK (dissolved_precision IS NULL OR dissolved_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      dissolved_earliest INTEGER,
      dissolved_latest INTEGER,
      dissolved_offset_ms INTEGER,
      end_year INTEGER,
      end_precision TEXT CHECK (end_precision IS NULL OR end_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      end_earliest INTEGER,
      end_latest INTEGER,
      end_offset_ms INTEGER,
      valid_from INTEGER,
      valid_from_precision TEXT CHECK (valid_from_precision IS NULL OR valid_from_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_from_earliest INTEGER,
      valid_from_latest INTEGER,
      valid_from_offset_ms INTEGER,
      valid_to INTEGER,
      valid_to_precision TEXT CHECK (valid_to_precision IS NULL OR valid_to_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_to_earliest INTEGER,
      valid_to_latest INTEGER,
      valid_to_offset_ms INTEGER,
      image_name TEXT,
      instance_of_json TEXT NOT NULL CHECK (json_valid(instance_of_json)),
      sitelink_count INTEGER,
      source_url TEXT NOT NULL,
      date_metadata_json TEXT NOT NULL CHECK (json_valid(date_metadata_json)),
      capital_of_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(capital_of_json)),
      capital_periods_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(capital_periods_json)),
      wikipedia_url TEXT,
      pleiades_id TEXT,
      CHECK (longitude BETWEEN -180 AND 180),
      CHECK (latitude BETWEEN -90 AND 90),
      CHECK (inception_earliest IS NULL OR inception_latest IS NULL OR inception_earliest <= inception_latest),
      CHECK (start_earliest IS NULL OR start_latest IS NULL OR start_earliest <= start_latest),
      CHECK (dissolved_earliest IS NULL OR dissolved_latest IS NULL OR dissolved_earliest <= dissolved_latest),
      CHECK (end_earliest IS NULL OR end_latest IS NULL OR end_earliest <= end_latest),
      CHECK (valid_from_earliest IS NULL OR valid_from_latest IS NULL OR valid_from_earliest <= valid_from_latest),
      CHECK (valid_to_earliest IS NULL OR valid_to_latest IS NULL OR valid_to_earliest <= valid_to_latest)
    ) STRICT;

    CREATE VIRTUAL TABLE landmark_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    -- Optional settlements-through-time pack. Identity, names, population
    -- estimates, and capital relations remain separate claims. The derived
    -- rank periods select one nearest published observation without changing
    -- or averaging any raw population claim.
    CREATE TABLE settlements (
      id INTEGER PRIMARY KEY,
      canonical_key TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL CHECK (length(label) > 0),
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      valid_from INTEGER,
      valid_to INTEGER,
      validity_precision TEXT,
      valid_from_precision TEXT CHECK (valid_from_precision IS NULL OR valid_from_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_from_earliest INTEGER,
      valid_from_latest INTEGER,
      valid_from_offset_ms INTEGER,
      valid_to_precision TEXT CHECK (valid_to_precision IS NULL OR valid_to_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_to_earliest INTEGER,
      valid_to_latest INTEGER,
      valid_to_offset_ms INTEGER,
      country TEXT,
      natural_earth_id TEXT,
      wikidata_id TEXT,
      pleiades_id TEXT,
      min_zoom REAL,
      coordinate_claim_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(coordinate_claim_json)),
      validity_claim_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(validity_claim_json)),
      CHECK (longitude BETWEEN -180 AND 180),
      CHECK (latitude BETWEEN -90 AND 90),
      CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
      CHECK (valid_from_earliest IS NULL OR valid_from_latest IS NULL OR valid_from_earliest <= valid_from_latest),
      CHECK (valid_to_earliest IS NULL OR valid_to_latest IS NULL OR valid_to_earliest <= valid_to_latest)
    ) STRICT;

    CREATE VIRTUAL TABLE settlement_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE settlement_identities (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
      system TEXT NOT NULL,
      value TEXT NOT NULL,
      claim_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(claim_json)),
      UNIQUE (system, value)
    ) STRICT;

    CREATE TABLE settlement_names (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id),
      source_record TEXT,
      name TEXT NOT NULL CHECK (length(name) > 0),
      attested_name TEXT,
      language TEXT,
      name_type TEXT,
      valid_from INTEGER,
      valid_to INTEGER,
      valid_from_precision TEXT CHECK (valid_from_precision IS NULL OR valid_from_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_from_earliest INTEGER,
      valid_from_latest INTEGER,
      valid_from_offset_ms INTEGER,
      valid_to_precision TEXT CHECK (valid_to_precision IS NULL OR valid_to_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_to_earliest INTEGER,
      valid_to_latest INTEGER,
      valid_to_offset_ms INTEGER,
      claim_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(claim_json)),
      CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
      CHECK (valid_from_earliest IS NULL OR valid_from_latest IS NULL OR valid_from_earliest <= valid_from_latest),
      CHECK (valid_to_earliest IS NULL OR valid_to_latest IS NULL OR valid_to_earliest <= valid_to_latest),
      UNIQUE (settlement_id, source_id, source_record, name, valid_from, valid_to)
    ) STRICT;

    CREATE TABLE settlement_population_claims (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id),
      source_record TEXT NOT NULL,
      source_city TEXT NOT NULL,
      source_country TEXT,
      observation_year INTEGER NOT NULL,
      source_year TEXT NOT NULL,
      population REAL NOT NULL CHECK (population >= 0),
      certainty INTEGER,
      longitude REAL,
      latitude REAL,
      UNIQUE (settlement_id, source_id, source_record, observation_year)
    ) STRICT;

    CREATE TABLE settlement_rank_periods (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
      population_claim_id INTEGER NOT NULL REFERENCES settlement_population_claims(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id),
      valid_from INTEGER NOT NULL,
      valid_to INTEGER NOT NULL,
      observation_year INTEGER NOT NULL,
      population REAL NOT NULL CHECK (population >= 0),
      CHECK (valid_from <= valid_to),
      UNIQUE (settlement_id, source_id, valid_from, valid_to)
    ) STRICT;

    CREATE TABLE settlement_capital_claims (
      id INTEGER PRIMARY KEY,
      settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES sources(id),
      territory_id TEXT NOT NULL,
      territory_label TEXT,
      scope TEXT,
      valid_from INTEGER,
      valid_to INTEGER,
      valid_from_precision TEXT CHECK (valid_from_precision IS NULL OR valid_from_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_from_earliest INTEGER,
      valid_from_latest INTEGER,
      valid_from_offset_ms INTEGER,
      valid_to_precision TEXT CHECK (valid_to_precision IS NULL OR valid_to_precision IN ('millennium','century','decade','year','month','day','hour','minute')),
      valid_to_earliest INTEGER,
      valid_to_latest INTEGER,
      valid_to_offset_ms INTEGER,
      claim_json TEXT NOT NULL CHECK (json_valid(claim_json)),
      CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to),
      CHECK (valid_from_earliest IS NULL OR valid_from_latest IS NULL OR valid_from_earliest <= valid_from_latest),
      CHECK (valid_to_earliest IS NULL OR valid_to_latest IS NULL OR valid_to_earliest <= valid_to_latest)
    ) STRICT;

    -- Other names of a realm, by the name the map shows it under: the names the Pleiades
    -- gazetteer gives the state it records under that name ("Persian Empire" for the
    -- Achaemenid Empire). Search finds the realm by them.
    CREATE TABLE realm_other_names (
      id INTEGER PRIMARY KEY,
      realm_name TEXT NOT NULL CHECK (length(realm_name) > 0),
      name TEXT NOT NULL CHECK (length(name) > 0),
      source_id TEXT NOT NULL REFERENCES sources(id),
      source_record TEXT NOT NULL,
      source_url TEXT,
      name_type TEXT,
      UNIQUE (realm_name, name, source_id)
    ) STRICT;

    CREATE TABLE current_countries (
      id INTEGER PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      natural_earth_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      continent TEXT,
      iso_a3 TEXT,
      wikidata_id TEXT,
      population_estimate REAL NOT NULL,
      map_color INTEGER,
      label_lon REAL,
      label_lat REAL,
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_json TEXT NOT NULL CHECK (json_valid(geometry_json)),
      geometry_detail_json TEXT CHECK (geometry_detail_json IS NULL OR json_valid(geometry_detail_json)),
      geometry_world_json TEXT CHECK (geometry_world_json IS NULL OR json_valid(geometry_world_json)),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE current_country_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    -- The optional environment pack (issue #44). These tables stay empty when
    -- the pack is not installed; the atlas then serves honestly empty layers.
    CREATE TABLE biome_regions (
      id INTEGER PRIMARY KEY,
      ecoregion_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL CHECK (length(name) > 0),
      biome_id TEXT NOT NULL,
      biome_number INTEGER NOT NULL,
      biome_label TEXT NOT NULL,
      realm TEXT NOT NULL CHECK (length(realm) > 0),
      glyph TEXT,
      source_id TEXT NOT NULL REFERENCES sources(id),
      license_id TEXT NOT NULL CHECK (length(license_id) > 0),
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_json TEXT NOT NULL CHECK (json_valid(geometry_json)),
      geometry_world_json TEXT NOT NULL CHECK (json_valid(geometry_world_json)),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE biome_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE biome_glyphs (
      id INTEGER PRIMARY KEY,
      bucket TEXT NOT NULL,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      rank INTEGER NOT NULL,
      CHECK (longitude BETWEEN -180 AND 180),
      CHECK (latitude BETWEEN -90 AND 90)
    ) STRICT;

    CREATE VIRTUAL TABLE biome_glyph_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE biome_class_washes (
      id INTEGER PRIMARY KEY,
      biome_id TEXT NOT NULL UNIQUE,
      biome_label TEXT NOT NULL,
      glyph TEXT,
      source_id TEXT NOT NULL REFERENCES sources(id),
      license_id TEXT NOT NULL CHECK (length(license_id) > 0),
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_json TEXT NOT NULL CHECK (json_valid(geometry_json)),
      geometry_detail_json TEXT CHECK (geometry_detail_json IS NULL OR json_valid(geometry_detail_json)),
      geometry_world_json TEXT CHECK (geometry_world_json IS NULL OR json_valid(geometry_world_json)),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE biome_class_wash_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

    CREATE TABLE environment_snapshots (
      year INTEGER PRIMARY KEY,
      source_label TEXT NOT NULL,
      splits_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(splits_json))
    ) STRICT;

    CREATE TABLE environment_landuse (
      id INTEGER PRIMARY KEY,
      snapshot_year INTEGER NOT NULL REFERENCES environment_snapshots(year),
      class TEXT NOT NULL,
      cell_count INTEGER NOT NULL,
      min_lon REAL NOT NULL,
      min_lat REAL NOT NULL,
      max_lon REAL NOT NULL,
      max_lat REAL NOT NULL,
      geometry_json TEXT NOT NULL CHECK (json_valid(geometry_json)),
      UNIQUE (snapshot_year, class),
      CHECK (min_lon <= max_lon AND min_lat <= max_lat)
    ) STRICT;

    CREATE VIRTUAL TABLE environment_landuse_bounds USING rtree(
      id, min_lon, max_lon, min_lat, max_lat
    );

  `)
}

export function createWorldAtlasIndexes(database) {
  database.exec(`
    CREATE INDEX territories_time ON territories(valid_from, valid_to);
    CREATE INDEX territories_name ON territories(name COLLATE NOCASE);
    CREATE INDEX territories_wikidata ON territories(wikidata_id) WHERE wikidata_id IS NOT NULL;
    CREATE INDEX radiocarbon_year ON radiocarbon_samples(calendar_year) WHERE calendar_year IS NOT NULL;
    CREATE INDEX IF NOT EXISTS radiocarbon_interval ON radiocarbon_samples(calendar_from, calendar_to) WHERE calendar_year IS NOT NULL;
    CREATE INDEX radiocarbon_continent_year ON radiocarbon_samples(continent, calendar_year) WHERE calendar_year IS NOT NULL;
    CREATE INDEX landmarks_time ON landmarks(valid_from, valid_to);
    CREATE INDEX landmarks_time_interval ON landmarks(valid_from_earliest, valid_to_latest);
    CREATE INDEX landmarks_label ON landmarks(label COLLATE NOCASE);
    CREATE INDEX settlements_time ON settlements(valid_from, valid_to);
    CREATE INDEX settlements_label ON settlements(label COLLATE NOCASE);
    CREATE INDEX settlements_wikidata ON settlements(wikidata_id) WHERE wikidata_id IS NOT NULL;
    CREATE INDEX settlements_pleiades ON settlements(pleiades_id) WHERE pleiades_id IS NOT NULL;
    CREATE INDEX settlement_identities_settlement ON settlement_identities(settlement_id, system);
    CREATE INDEX settlement_names_lookup ON settlement_names(settlement_id, valid_from, valid_to);
    CREATE INDEX settlement_names_search ON settlement_names(name COLLATE NOCASE);
    CREATE INDEX settlement_population_year ON settlement_population_claims(settlement_id, observation_year);
    CREATE INDEX settlement_rank_time ON settlement_rank_periods(valid_from, valid_to, settlement_id);
    CREATE INDEX settlement_capitals_time ON settlement_capital_claims(settlement_id, valid_from, valid_to);
    CREATE INDEX settlement_capitals_territory ON settlement_capital_claims(territory_id, valid_from, valid_to);
    CREATE INDEX realm_other_names_realm ON realm_other_names(realm_name);
    CREATE INDEX land_use_assessments_slice ON land_use_assessments(slice_id, region_id);
    CREATE INDEX current_countries_name ON current_countries(name COLLATE NOCASE);
    CREATE INDEX environment_landuse_year ON environment_landuse(snapshot_year);
    CREATE INDEX biome_glyphs_bucket_rank ON biome_glyphs(bucket, rank);
    CREATE INDEX biome_regions_biome ON biome_regions(biome_id);
  `)
}

// The RTree parity invariant: every indexed feature has exactly one bounds
// entry. Returns a list of human-readable violations (empty when valid).
export function validateRtreeParity(database) {
  const pairs = [
    ['territories', 'territory_bounds', 'id'],
    ['land_use_regions', 'land_use_bounds', 'region_id'],
    ['radiocarbon_samples', 'radiocarbon_bounds', 'id'],
    ['landmarks', 'landmark_bounds', 'id'],
    ['settlements', 'settlement_bounds', 'id'],
    ['current_countries', 'current_country_bounds', 'id'],
    ['biome_regions', 'biome_bounds', 'id'],
    ['biome_glyphs', 'biome_glyph_bounds', 'id'],
    ['biome_class_washes', 'biome_class_wash_bounds', 'id'],
    ['environment_landuse', 'environment_landuse_bounds', 'id'],
  ]
  const problems = []
  for (const [table, bounds, key] of pairs) {
    const missing = database.prepare(`SELECT COUNT(*) AS count FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM ${bounds} b WHERE b.id = t.${key})`).get().count
    const orphaned = database.prepare(`SELECT COUNT(*) AS count FROM ${bounds} b WHERE NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.${key} = b.id)`).get().count
    if (missing > 0) problems.push(`${table}: ${missing} features have no ${bounds} entry`)
    if (orphaned > 0) problems.push(`${bounds}: ${orphaned} entries have no ${table} feature`)
    const total = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
    const boundsTotal = database.prepare(`SELECT COUNT(*) AS count FROM ${bounds}`).get().count
    if (total !== boundsTotal) problems.push(`${table}: ${total} features but ${boundsTotal} bounds entries`)
  }
  return problems
}

// Adds the calibrated-interval covering index to an already-built atlas.sqlite
// in-place (<100ms) so existing installs immediately accelerate zoom-invariant
// radiocarbon queries without forcing a full multi-minute rebuild.
export function ensureRadiocarbonIntervalIndex(databasePath) {
  if (typeof databasePath !== 'string' || databasePath.length === 0) return false
  let probe = null
  try {
    probe = new DatabaseSync(databasePath, { readOnly: true })
    const existing = probe.prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'index' AND name = 'radiocarbon_interval'",
    ).get()
    if (existing?.present === 1) return false
  } catch {
    return false
  } finally {
    try { probe?.close() } catch { /* ignore */ }
  }
  let writer = null
  try {
    writer = new DatabaseSync(databasePath)
    writer.exec('PRAGMA busy_timeout = 5000')
    writer.exec('CREATE INDEX IF NOT EXISTS radiocarbon_interval ON radiocarbon_samples(calendar_from, calendar_to) WHERE calendar_year IS NOT NULL')
    return true
  } catch {
    // Read-only filesystem or immutable test fixture: queries still work cleanly without the index.
    return false
  } finally {
    try { writer?.close() } catch { /* ignore */ }
  }
}
