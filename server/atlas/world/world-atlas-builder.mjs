import { hasOhmBoundaries, hasRealmFacts, OHM_BOUNDARIES_VERSION, reconcileTerritories, REALM_RECONCILIATION_SOURCES, WIKIDATA_REALMS_VERSION } from './realm-reconciliation-ingest.mjs'
import { REALM_RECONCILIATION_VERSION } from './realm-reconciliation.mjs'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { loadArchaeoglobe, sliceAssessment, ARCHAEOGLOBE_ADAPTER_VERSION } from './archaeoglobe.mjs'
import {
  ENVIRONMENT_ADAPTER_VERSION,
  EXPECTED_BIOME_COUNT,
  EXPECTED_ECOREGION_COUNT,
  EXPECTED_REALM_COUNT,
  hasEnvironmentPack,
  ingestEnvironment,
} from './environment.mjs'
import { CALENDAR_VERSION } from './calendar.mjs'
import { streamCliopatriaTerritories, CLIOPATRIA_ADAPTER_VERSION, EXPECTED_CLIOPATRIA_FEATURES } from './cliopatria.mjs'
import { streamCsvObjects } from './csv-stream.mjs'
import { decodeMaybeUtf8 } from './text-encoding.mjs'
import { countGeometryPoints, geometryBounds, simplifyGeometry } from './geometry.mjs'
import { loadCurrentCountries, EXPECTED_COUNTRIES, EXPECTED_COUNTRIES_10M, NATURAL_EARTH_ADAPTER_VERSION } from './natural-earth.mjs'
import { EXPECTED_PLEIADES_STATES, loadPleiadesStates, realmOtherNames } from './pleiades-states.mjs'
import { loadRadiocarbonCalibrator, CALIBRATION_ALGORITHM_VERSION } from './radiocarbon.mjs'
import {
  EXPECTED_SETTLEMENT_SOURCE_ROWS,
  hasSettlementPack,
  ingestSettlements,
  SETTLEMENT_ADAPTER_VERSION,
} from './settlements.mjs'
import { parseWikidataLandmark, wikipediaUrlFromTitle } from './wikidata.mjs'
import { EXCLUDED_PLACE_CLASSES } from './wikidata-landmark-pipeline.mjs'
import {
  createWorldAtlasIndexes,
  createWorldAtlasSchema,
  validateRtreeParity,
  DETAIL_TOLERANCE_DEGREES,
  GEOMETRY_SIMPLIFICATION_VERSION,
  WORLD_ATLAS_SCHEMA_VERSION,
  WORLD_TOLERANCE_DEGREES,
} from './world-atlas-schema.mjs'
import {
  ENVIRONMENT_SOURCES,
  SETTLEMENT_SOURCES,
  WORLD_ATLAS_SOURCES,
  findWorldAtlasSource,
  worldLandmarkPackSource,
} from './world-atlas-sources.mjs'
import {
  WORLD_LANDMARKS_VERSION,
  WORLD_LANDMARK_CHUNKS,
  WORLD_LANDMARK_COUNT,
  WORLD_LANDMARK_DATED_COUNT,
  WORLD_LANDMARK_REGION_COUNTS,
} from '../../resource-catalog-landmarks.mjs'

export const EXPECTED_P3K_LOGICAL_ROWS = 173_946
export const EXPECTED_P3K_USABLE_ROWS = 170_150
export const EXPECTED_P3K_CALENDAR_ROWS = 159_765
export const EXPECTED_P3K_WITHOUT_CALENDAR_ROWS = 10_385
export const EXPECTED_LANDMARKS = 28
export const EXPECTED_LAND_USE_SLICES = 10
export const EXPECTED_LAND_USE_REGIONS = 146

// The adapter-version vector that participates in the index fingerprint: any
// change to conversion or simplification semantics forces a rebuild.
// Which pinned landmarks the index actually draws. Bumped whenever that rule changes
// (not just when the pinned selection does), so an existing index is rebuilt instead of
// keeping places a newer rule would leave off the map.
export const LANDMARK_SELECTION_VERSION = '2026-08-02-exclude-wreck-classes'

export const WORLD_ATLAS_BUILD_VERSIONS = {
  landmarkSelection: LANDMARK_SELECTION_VERSION,
  schemaVersion: WORLD_ATLAS_SCHEMA_VERSION,
  calendarVersion: CALENDAR_VERSION,
  calibrationVersion: CALIBRATION_ALGORITHM_VERSION,
  geometryVersion: GEOMETRY_SIMPLIFICATION_VERSION,
  cliopatriaAdapter: CLIOPATRIA_ADAPTER_VERSION,
  archaeoglobeAdapter: ARCHAEOGLOBE_ADAPTER_VERSION,
  naturalEarthAdapter: NATURAL_EARTH_ADAPTER_VERSION,
  // Mixed-encoding repair for p3k14c text fields (text-encoding.mjs); existing indexes
  // rebuild so stored replacement-character damage is re-ingested correctly.
  radiocarbonTextDecoding: '2026-08-16-latin1-utf8-repair',
  environmentAdapter: ENVIRONMENT_ADAPTER_VERSION,
  settlementAdapter: SETTLEMENT_ADAPTER_VERSION,
  realmReconciliation: REALM_RECONCILIATION_VERSION,
}

const LANDMARK_CHUNK_COMPATIBILITY = new Map(
  WORLD_LANDMARK_CHUNKS.map((chunk) => [
    chunk.id,
    `landmark-chunk:${chunk.id}:${WORLD_LANDMARKS_VERSION}:${createHash('sha256').update(chunk.qids.join(',')).digest('hex')}`,
  ]),
)

// Compatibility digest used to adopt a pre-compiled offline index pack safely:
// matches exact WORLD_ATLAS_BUILD_VERSIONS and every deterministic pinned source SHA-256
// (cliopatria, archaeoglobe, Natural Earth 10m/110m, p3k14c, calibration curves,
// wikidata-realms, settlements, Pleiades, optional ohm-boundaries / environment-layers),
// while pinning live-wiki world-landmarks chunks by their reviewed version + QID selection
// digest so minor daily Wikidata edits never invalidate a matching prebuilt index.
export function prebuiltCompatibilityKeyForAssets(assetHashes, versions = WORLD_ATLAS_BUILD_VERSIONS) {
  const canonical = JSON.stringify({
    versions,
    assets: Object.entries(assetHashes ?? {})
      .map(([id, sha256]) => ({
        id,
        token: LANDMARK_CHUNK_COMPATIBILITY.get(id) ?? sha256,
      }))
      .sort((first, second) => first.id.localeCompare(second.id)),
  })
  return createHash('sha256').update(canonical).digest('hex')
}

// Builds a complete worldwide atlas index into temporaryDatabasePath. The
// caller owns validation-then-rename activation; on any failure the temporary
// database is removed and the previous working index is never touched.
//
// assetPaths: plain object assetId -> verified absolute file path.
// assetHashes: plain object assetId -> reviewed SHA-256 (from the catalog).
// onProgress: ({ stage, message, detail? }) consumer-phrased progress.
export async function buildWorldAtlasIndex({ assetPaths, assetHashes, temporaryDatabasePath, fingerprint, onProgress = () => {} }) {
  let database = null
  let transactionOpen = false
  try {
    onProgress({ stage: 'prepare', message: 'Preparing world history map.' })
    const calibrator = await loadRadiocarbonCalibrator({
      intcal20: assetPaths.intcal20,
      shcal20: assetPaths.shcal20,
      marine20: assetPaths.marine20,
    })
    await mkdir(dirname(temporaryDatabasePath), { recursive: true })
    await rm(temporaryDatabasePath, { force: true })

    database = new DatabaseSync(temporaryDatabasePath)
    createWorldAtlasSchema(database)
    database.exec('BEGIN IMMEDIATE')
    transactionOpen = true

    insertSources(database, assetPaths)

    onProgress({ stage: 'realms', message: 'Adding realms and countries.' })
    const territorySummary = await ingestTerritories(database, assetPaths.cliopatria)
    const realmReconciliation = await reconcileTerritories(database, assetPaths)
    const uses10mCountries = typeof assetPaths['countries-10m'] === 'string'
    const countrySummary = await ingestCurrentCountries(
      database,
      uses10mCountries ? assetPaths['countries-10m'] : assetPaths['natural-earth-countries'],
    )
    const landUseSummaryCounts = await ingestLandUse(database, {
      regions: assetPaths['archaeoglobe-regions'],
      consensus: assetPaths['archaeoglobe-consensus'],
      public: assetPaths['archaeoglobe-public'],
    })

    onProgress({ stage: 'lives', message: 'Adding traces of past lives.' })
    const radiocarbonSummary = await ingestRadiocarbon(database, assetPaths.p3k14c, calibrator)
    const landmarkSummary = await ingestLandmarks(database, assetPaths)
    onProgress({ stage: 'settlements', message: 'Adding cities and capitals through time.' })
    const settlementSummary = await ingestSettlements(database, assetPaths)
    const realmNameSummary = await ingestRealmOtherNames(database, assetPaths)

    // Close the core-atlas transaction before environment ingest so the
    // shapefile and HYDE grids are not competing with an open rollback journal
    // of every territory and radiocarbon row.
    database.exec('COMMIT')
    transactionOpen = false
    database.exec('BEGIN IMMEDIATE')
    transactionOpen = true

    const environmentInstalled = hasEnvironmentPack(assetPaths)
    const environmentSummary = environmentInstalled
      ? await ingestEnvironment(database, assetPaths, onProgress)
      : { biomeRegions: 0, biomeClasses: 0, biomeRealms: 0, biomeSourceRegions: 0, biomeGlyphs: 0, landUseSnapshots: 0, landUsePolygonRows: 0 }

    onProgress({ stage: 'finish', message: 'Finishing the map.' })
    assertEqual(territorySummary.count, EXPECTED_CLIOPATRIA_FEATURES, 'CLIOPATRIA_FEATURE_COUNT_DRIFT')
    assertEqual(countrySummary.count, uses10mCountries ? EXPECTED_COUNTRIES_10M : EXPECTED_COUNTRIES, 'NATURAL_EARTH_COUNTRY_COUNT_DRIFT')
    assertEqual(landUseSummaryCounts.slices, EXPECTED_LAND_USE_SLICES, 'ARCHAEOGLOBE_SLICE_COUNT_DRIFT')
    assertEqual(landUseSummaryCounts.regions, EXPECTED_LAND_USE_REGIONS, 'ARCHAEOGLOBE_REGION_COUNT_DRIFT')
    assertEqual(landUseSummaryCounts.assessments, EXPECTED_LAND_USE_SLICES * EXPECTED_LAND_USE_REGIONS, 'ARCHAEOGLOBE_ASSESSMENT_COUNT_DRIFT')
    assertEqual(radiocarbonSummary.logicalRows, EXPECTED_P3K_LOGICAL_ROWS, 'P3K_LOGICAL_ROW_COUNT_DRIFT')
    assertEqual(radiocarbonSummary.count, EXPECTED_P3K_USABLE_ROWS, 'P3K_USABLE_ROW_COUNT_DRIFT')
    assertEqual(radiocarbonSummary.calibratedCount, EXPECTED_P3K_CALENDAR_ROWS, 'P3K_CALIBRATED_ROW_COUNT_DRIFT')
    assertEqual(radiocarbonSummary.count - radiocarbonSummary.calibratedCount, EXPECTED_P3K_WITHOUT_CALENDAR_ROWS, 'P3K_WITHOUT_CALENDAR_ROW_COUNT_DRIFT')
    assertEqual(landmarkSummary.count, landmarkSummary.expectedCount, 'WIKIDATA_LANDMARK_COUNT_DRIFT')
    if (settlementSummary.installed) {
      for (const [sourceId, expected] of Object.entries(EXPECTED_SETTLEMENT_SOURCE_ROWS)) {
        assertEqual(settlementSummary.sourceRows[sourceId], expected, `SETTLEMENT_SOURCE_ROW_COUNT_DRIFT:${sourceId}`)
      }
    }
    if (realmNameSummary.read) assertEqual(realmNameSummary.states, EXPECTED_PLEIADES_STATES, 'PLEIADES_STATE_COUNT_DRIFT')
    if (environmentInstalled) {
      assertEqual(environmentSummary.biomeRegions, EXPECTED_ECOREGION_COUNT, 'ECOREGIONS_COUNT_DRIFT')
      assertEqual(environmentSummary.biomeClasses, EXPECTED_BIOME_COUNT, 'BIOME_COUNT_DRIFT')
      assertEqual(environmentSummary.biomeRealms, EXPECTED_REALM_COUNT, 'REALM_COUNT_DRIFT')
    }

    createWorldAtlasIndexes(database)
    const sourceCount = database.prepare('SELECT COUNT(*) AS total FROM sources').get().total

    const builtAt = new Date().toISOString()
    const summary = {
      counts: {
        sources: sourceCount,
        territories: territorySummary.count,
        currentCountries: countrySummary.count,
        landUseSlices: landUseSummaryCounts.slices,
        landUseRegions: landUseSummaryCounts.regions,
        landUseAssessments: landUseSummaryCounts.assessments,
        radiocarbonSamples: radiocarbonSummary.count,
        radiocarbonCalibrated: radiocarbonSummary.calibratedCount,
        radiocarbonWithoutCalendarPlacement: radiocarbonSummary.count - radiocarbonSummary.calibratedCount,
        radiocarbonSkippedWithoutCoordinates: radiocarbonSummary.skippedWithoutCoordinates,
        landmarks: landmarkSummary.count,
        landmarksDated: landmarkSummary.datedCount,
        settlements: settlementSummary.settlements,
        settlementIdentities: settlementSummary.identities,
        settlementNames: settlementSummary.names,
        settlementPopulationClaims: settlementSummary.populationClaims,
        settlementCapitalClaims: settlementSummary.capitalClaims,
        settlementRankPeriods: settlementSummary.rankPeriods,
        realmOtherNames: realmNameSummary.names,
        biomeRegions: environmentSummary.biomeRegions,
        biomeClasses: environmentSummary.biomeClasses,
        biomeRealms: environmentSummary.biomeRealms,
        biomeSourceRegions: environmentSummary.biomeSourceRegions,
        biomeGlyphs: environmentSummary.biomeGlyphs,
        environmentSnapshots: environmentSummary.landUseSnapshots,
        environmentLandUsePolygonRows: environmentSummary.landUsePolygonRows,
      },
      environmentPackInstalled: environmentInstalled,
      realmReconciliation,
      settlementPackInstalled: settlementSummary.installed,
      settlementIdentitySummary: {
        reviewedSettlements: settlementSummary.reviewedSettlements,
        naturalEarthMatchedByReviewedIdentity: settlementSummary.naturalEarthMatchedByReviewedIdentity,
        naturalEarthMatchedByPublishedCityKey: settlementSummary.naturalEarthMatchedByPublishedCityKey,
        naturalEarthMatchedByNearbyName: settlementSummary.naturalEarthMatchedByNearbyName,
        naturalEarthAmbiguous: settlementSummary.naturalEarthAmbiguous,
        naturalEarthSeparate: settlementSummary.naturalEarthSeparate,
        naturalEarthPresentDaySuccessors: settlementSummary.naturalEarthPresentDaySuccessors,
      },
      landmarkSet: landmarkSummary.landmarkSet,
      yearRange: {
        territories: { min: territorySummary.minYear, max: territorySummary.maxYear },
        radiocarbonCalendar: { min: radiocarbonSummary.minCalendarYear, max: radiocarbonSummary.maxCalendarYear },
        landmarks: { min: landmarkSummary.minYear, max: landmarkSummary.maxYear },
        settlements: { min: settlementSummary.minYear, max: settlementSummary.maxYear },
        landUseSlices: landUseSummaryCounts.sliceYears,
      },
      continentCounts: radiocarbonSummary.continentCounts,
      radiocarbonCalibrationCounts: radiocarbonSummary.calibrationCounts,
      territoryGeometry: {
        detailToleranceDegrees: DETAIL_TOLERANCE_DEGREES,
        worldToleranceDegrees: WORLD_TOLERANCE_DEGREES,
        originalPoints: territorySummary.originalPoints,
        detailPoints: territorySummary.detailPoints,
        worldPoints: territorySummary.worldPoints,
      },
    }
    insertMetadata(database, {
      schemaVersion: String(WORLD_ATLAS_SCHEMA_VERSION),
      builtAt,
      sourceFingerprint: fingerprint,
      prebuiltCompatibilityKey: prebuiltCompatibilityKeyForAssets(assetHashes),
      buildVersions: JSON.stringify(WORLD_ATLAS_BUILD_VERSIONS),
      calendarContract: 'Internal astronomical integer years; 0 is 1 BCE; no year zero is shown to users.',
      radiocarbonCalendarMethod: 'IntCal20 north of the approximate seasonal ITCZ envelope, SHCal20 south of it, or a fixed 50:50 curve mixture in F14C space within the envelope; median calendar year and equal-tailed 95 percent interval; marine records without local reservoir corrections are not placed on the timeline',
      coordinateProtection: 'p3k14c public coordinates are deliberately obscured; the atlas serves zoom-aware groups and density only, never individual samples as exact positions.',
      summary: JSON.stringify(summary),
    })

    database.exec('COMMIT')
    transactionOpen = false
    database.exec('ANALYZE')
    database.exec('PRAGMA optimize')

    const integrity = database.prepare('PRAGMA integrity_check').get()
    if (integrity?.integrity_check !== 'ok') throw new Error(`WORLD_ATLAS_INTEGRITY_CHECK_FAILED:${integrity?.integrity_check}`)
    const parityProblems = validateRtreeParity(database)
    if (parityProblems.length > 0) throw new Error(`WORLD_ATLAS_RTREE_PARITY_FAILED:${parityProblems.join('; ')}`)

    database.close()
    database = null
    return { builtAt, summary }
  } catch (error) {
    if (database) {
      if (transactionOpen) {
        try { database.exec('ROLLBACK') } catch { /* already rolled back */ }
      }
      try { database.close() } catch { /* already closed */ }
    }
    await rm(temporaryDatabasePath, { force: true }).catch(() => undefined)
    throw error
  }
}

// True when every pinned chunk of the worldwide landmark places pack is
// installed and verified alongside the world history map; the landmark layer
// then comes from the pack instead of the built-in starter sample.
export function hasWorldLandmarkPack(assetPaths) {
  return WORLD_LANDMARK_CHUNKS.length > 0
    && WORLD_LANDMARK_CHUNKS.every((chunk) => typeof assetPaths[chunk.id] === 'string')
}

// A realm-reconciliation source in the shape of the index's source rows; its version is the pack's.
function realmSourceRow(source) {
  const version = source.id === 'ohm-boundaries' ? OHM_BOUNDARIES_VERSION : WIKIDATA_REALMS_VERSION
  return { ...source, version, retrievedAt: version, metadata: { role: 'Checks the identity, name and years of each realm record' } }
}

function insertSources(database, assetPaths) {
  const insert = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const packInstalled = hasWorldLandmarkPack(assetPaths)
  const sources = WORLD_ATLAS_SOURCES.map((source) => (
    source.id === 'wikidata-landmarks' && packInstalled
      ? worldLandmarkPackSource({
          version: WORLD_LANDMARKS_VERSION,
          retrievedAt: WORLD_LANDMARKS_VERSION,
          chunkAssetIds: WORLD_LANDMARK_CHUNKS.map((chunk) => chunk.id),
          regionCounts: WORLD_LANDMARK_REGION_COUNTS,
          totalLandmarks: WORLD_LANDMARK_COUNT,
          datedLandmarks: WORLD_LANDMARK_DATED_COUNT,
        })
      : source
  ))
  // The environment pack's sources join the index only when the pack is
  // installed, so credits never name data the map is not drawing.
  if (hasEnvironmentPack(assetPaths)) sources.push(...ENVIRONMENT_SOURCES)
  // The realm reconciliation's sources join only when their packs are installed.
  if (hasRealmFacts(assetPaths)) sources.push(realmSourceRow(REALM_RECONCILIATION_SOURCES.wikidata))
  if (hasRealmFacts(assetPaths) && hasOhmBoundaries(assetPaths)) sources.push(realmSourceRow(REALM_RECONCILIATION_SOURCES.openHistoricalMap))
  if (hasSettlementPack(assetPaths)) {
    // The reviewed claims snapshot itself cites exact Pleiades records. Keep
    // that credit even without the optional full Pleiades archive; the archive
    // only adds richer period names.
    sources.push(...SETTLEMENT_SOURCES)
  }
  for (const source of sources) {
    insert.run(
      source.id,
      source.label,
      source.version,
      source.sourceUrl,
      source.licenseId,
      source.licenseUrl,
      source.attribution,
      source.retrievedAt,
      JSON.stringify({ ...source.metadata, assetIds: source.assetIds }),
    )
  }
  return sources.length
}

// The other names the Pleiades gazetteer gives the realms it records as states, when its
// archive is installed with the settlements pack (pleiades-states.mjs).
async function ingestRealmOtherNames(database, assetPaths) {
  if (typeof assetPaths.pleiades !== 'string') return { read: false, states: 0, names: 0 }
  const states = await loadPleiadesStates(assetPaths.pleiades)
  const realmNames = database.prepare(`SELECT DISTINCT name FROM territories WHERE territory_type = 'POLITY' ORDER BY name`).all()
    .map((row) => realmDisplayName(row.name))
    .filter(Boolean)
  const insert = database.prepare(`
    INSERT OR IGNORE INTO realm_other_names (realm_name, name, source_id, source_record, source_url, name_type)
    VALUES (?, ?, 'pleiades', ?, ?, ?)
  `)
  let names = 0
  for (const row of realmOtherNames(states, realmNames)) {
    names += Number(insert.run(row.realmName, row.name, row.sourceRecord, row.sourceUrl || null, row.nameType).changes)
  }
  return { read: true, states: states.length, names }
}

// A realm as the map shows its name: Cliopatria writes a realm drawn with the lands it ruled
// in parentheses ("(British Empire)"), which reads the same as the realm itself, as the query
// worker names it (world-atlas-worker.mjs realmDisplayName).
function realmDisplayName(name) {
  const trimmed = String(name ?? '').trim()
  const surrounded = trimmed.match(/^\((.*)\)$/u)
  return surrounded ? surrounded[1].trim() : trimmed
}

async function ingestTerritories(database, archivePath) {
  const insert = database.prepare(`
    INSERT INTO territories (
      source_id, source_record, name, valid_from, valid_to, source_from_year,
      source_to_year, territory_type, area_sq_km, wikidata_id, wikipedia_slug,
      seshat_id, member_of, components, min_lon, min_lat, max_lon, max_lat,
      geometry_detail_json, geometry_world_json, original_point_count,
      detail_point_count, world_point_count, wikidata_url, wikipedia_url, seshat_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  let count = 0
  let minYear = Infinity
  let maxYear = -Infinity
  let originalPoints = 0
  let detailPoints = 0
  let worldPoints = 0

  for await (const territory of streamCliopatriaTerritories(archivePath)) {
    count += 1
    const detailGeometry = simplifyGeometry(territory.geometry, DETAIL_TOLERANCE_DEGREES)
    const worldGeometry = simplifyGeometry(territory.geometry, WORLD_TOLERANCE_DEGREES)
    const originalPointCount = countGeometryPoints(territory.geometry)
    const detailPointCount = countGeometryPoints(detailGeometry)
    const worldPointCount = countGeometryPoints(worldGeometry)
    const result = insert.run(
      'cliopatria',
      territory.sourceRecord,
      territory.name,
      territory.validFrom,
      territory.validTo,
      territory.sourceFromYear,
      territory.sourceToYear,
      territory.territoryType,
      territory.areaSqKm,
      territory.wikidataId,
      territory.wikipediaSlug,
      territory.seshatId,
      territory.memberOf,
      territory.components,
      territory.bounds[0], territory.bounds[1], territory.bounds[2], territory.bounds[3],
      JSON.stringify(detailGeometry),
      JSON.stringify(worldGeometry),
      originalPointCount,
      detailPointCount,
      worldPointCount,
      territory.wikidataUrl,
      territory.wikipediaUrl,
      territory.seshatUrl,
    )
    insertBounds.run(Number(result.lastInsertRowid), territory.bounds[0], territory.bounds[2], territory.bounds[1], territory.bounds[3])
    minYear = Math.min(minYear, territory.validFrom)
    maxYear = Math.max(maxYear, territory.validTo)
    originalPoints += originalPointCount
    detailPoints += detailPointCount
    worldPoints += worldPointCount
  }
  return { count, minYear, maxYear, originalPoints, detailPoints, worldPoints }
}

async function ingestCurrentCountries(database, assetPath) {
  const countries = await loadCurrentCountries(assetPath)
  const insert = database.prepare(`
    INSERT INTO current_countries (
      source_id, natural_earth_id, name, continent, iso_a3, wikidata_id,
      population_estimate, map_color, label_lon, label_lat,
      min_lon, min_lat, max_lon, max_lat,
      geometry_json, geometry_detail_json, geometry_world_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO current_country_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const country of countries) {
    const detailGeometry = simplifyGeometry(country.geometry, DETAIL_TOLERANCE_DEGREES)
    const worldGeometry = simplifyGeometry(country.geometry, WORLD_TOLERANCE_DEGREES)
    const result = insert.run(
      'natural-earth-countries',
      country.naturalEarthId,
      country.name,
      country.continent,
      country.isoA3,
      country.wikidataId,
      country.populationEstimate,
      country.mapColor,
      country.labelLongitude,
      country.labelLatitude,
      country.bounds[0], country.bounds[1], country.bounds[2], country.bounds[3],
      JSON.stringify(country.geometry),
      JSON.stringify(detailGeometry),
      JSON.stringify(worldGeometry),
    )
    insertBounds.run(Number(result.lastInsertRowid), country.bounds[0], country.bounds[2], country.bounds[1], country.bounds[3])
  }
  return { count: countries.length }
}

async function ingestLandUse(database, assetPaths) {
  const { regions, timeSlices } = await loadArchaeoglobe(assetPaths)
  const insertSlice = database.prepare(`
    INSERT INTO land_use_slices (source_id, year, label, time_code, year_basis)
    VALUES (?, ?, ?, ?, ?)
  `)
  const insertRegion = database.prepare(`
    INSERT INTO land_use_regions (
      region_id, source_id, region_name, world_region_id, world_region_name,
      total_area_km2, land_area_km2, min_lon, min_lat, max_lon, max_lat, geometry_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO land_use_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const insertAssessment = database.prepare(`
    INSERT INTO land_use_assessments (
      slice_id, region_id, foraging, foraging_rank, extensive_agriculture,
      extensive_agriculture_rank, intensive_agriculture, intensive_agriculture_rank,
      pastoralism, pastoralism_rank, urban_centers, urban_centers_rank,
      dominant_use, dominant_label, dominant_rank, leading_uses, description, responses_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  for (const region of regions) {
    const bounds = geometryBounds(region.geometry)
    insertRegion.run(
      region.regionId,
      'archaeoglobe',
      region.regionName,
      region.worldRegionId,
      region.worldRegionName,
      region.totalAreaKm2,
      region.landAreaKm2,
      bounds[0], bounds[1], bounds[2], bounds[3],
      JSON.stringify(region.geometry),
    )
    insertBounds.run(region.regionId, bounds[0], bounds[2], bounds[1], bounds[3])
  }

  let assessments = 0
  for (const timeSlice of timeSlices) {
    const sliceResult = insertSlice.run(
      'archaeoglobe',
      timeSlice.year,
      timeSlice.label,
      timeSlice.code,
      timeSlice.code.endsWith('BP') ? 'BP converted from the conventional 1950 CE reference year' : 'Explicit CE year',
    )
    const sliceId = Number(sliceResult.lastInsertRowid)
    for (const region of regions) {
      const assessment = sliceAssessment(region, timeSlice)
      const summary = dominantLandUse(assessment)
      insertAssessment.run(
        sliceId,
        region.regionId,
        assessment.foraging,
        assessment.foragingRank,
        assessment.extensiveAgriculture,
        assessment.extensiveAgricultureRank,
        assessment.intensiveAgriculture,
        assessment.intensiveAgricultureRank,
        assessment.pastoralism,
        assessment.pastoralismRank,
        assessment.urbanCenters,
        assessment.urbanCentersRank,
        summary.dominantUse,
        summary.dominantLabel,
        summary.dominantRank,
        summary.leadingUses,
        summary.description,
        JSON.stringify(assessment.responses),
      )
      assessments += 1
    }
  }
  return {
    slices: timeSlices.length,
    regions: regions.length,
    assessments,
    sliceYears: timeSlices.map(({ year, label }) => ({ year, label })),
  }
}

// The strongest mapped land-use pattern in one region assessment, phrased for
// ordinary readers.
export function dominantLandUse(assessment) {
  const candidates = [
    { id: 'intensiveAgriculture', label: 'intensive farming', rank: assessment.intensiveAgricultureRank },
    { id: 'extensiveAgriculture', label: 'extensive farming', rank: assessment.extensiveAgricultureRank },
    { id: 'pastoralism', label: 'herding', rank: assessment.pastoralismRank },
    { id: 'foraging', label: 'hunting and gathering', rank: assessment.foragingRank },
  ].sort((first, second) => second.rank - first.rank)
  const dominant = candidates[0]
  const leaders = dominant.rank > 0 ? candidates.filter((candidate) => candidate.rank === dominant.rank) : []
  if (leaders.length > 1) {
    return {
      dominantUse: 'mixed',
      dominantLabel: 'mixed ways of living',
      dominantRank: dominant.rank,
      leadingUses: leaders.map((candidate) => candidate.label).join(', '),
      description: 'Several ways of living shared this landscape in the mapped period.',
    }
  }
  return {
    dominantUse: dominant.rank > 0 ? dominant.id : 'none',
    dominantLabel: dominant.rank > 0 ? dominant.label : 'no dominant pattern recorded',
    dominantRank: dominant.rank,
    leadingUses: dominant.rank > 0 ? dominant.label : '',
    description: dominant.rank > 0
      ? `${dominant.label[0].toUpperCase()}${dominant.label.slice(1)} shaped this landscape in the mapped period.`
      : 'No dominant way of living is recorded for this landscape.',
  }
}

async function ingestRadiocarbon(database, csvPath, calibrator) {
  const insert = database.prepare(`
    INSERT INTO radiocarbon_samples (
      source_id, source_row, calendar_year, calendar_from, calendar_to,
      calibration_curve, calibration_status, calibration_region_rule,
      calibration_reason, calibration_source_id, material, longitude, latitude,
      site_name, country, continent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBounds = database.prepare('INSERT INTO radiocarbon_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const insertDetail = database.prepare(`
    INSERT INTO radiocarbon_details (
      sample_id, lab_id, age_bp, age_error, taxa, d13c, d13c_source, method,
      location_accuracy, period, site_id, province, dataset_source, reference
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const continentCounts = new Map()
  const calibrationCounts = new Map()
  let logicalRows = 0
  let count = 0
  let calibratedCount = 0
  let skippedWithoutCoordinates = 0
  let minCalendarYear = Infinity
  let maxCalendarYear = -Infinity

  // The dataset mixes encodings per field (see text-encoding.mjs): the stream reads as
  // byte-preserving Latin-1 and every text field re-decodes as UTF-8 exactly when its
  // bytes form valid UTF-8 — "Quartär" survives from either source encoding.
  const text = (value) => {
    const cleaned = optionalString(value)
    return cleaned === null ? null : decodeMaybeUtf8(cleaned)
  }
  for await (const row of streamCsvObjects(createReadStream(csvPath), { encoding: 'latin1' })) {
    logicalRows += 1
    const age = requiredNumber(row.Age, `P3K_AGE_INVALID:${logicalRows}`)
    const longitude = optionalNumber(row.Long)
    const latitude = optionalNumber(row.Lat)
    if (longitude === null || latitude === null || longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
      skippedWithoutCoordinates += 1
      continue
    }
    const ageError = optionalNumber(row.Error)
    const continent = text(row.Continent) ?? 'Unspecified'
    const material = text(row.Material)
    const taxa = text(row.Taxa)
    const d13c = parseMeasurement(row.d13C)
    const calibration = calibrator.calibrate({ ageBp: age, error: ageError, latitude, material, taxa })
    const calibrated = calibration.status === 'calibrated'
    const calibrationKey = calibrated ? calibration.curve : calibration.reason
    calibrationCounts.set(calibrationKey, (calibrationCounts.get(calibrationKey) ?? 0) + 1)
    const result = insert.run(
      'p3k14c',
      logicalRows,
      calibrated ? calibration.calendarYear : null,
      calibrated ? calibration.calendarFrom : null,
      calibrated ? calibration.calendarTo : null,
      calibration.curve ?? null,
      calibration.status,
      calibration.regionRule ?? null,
      calibrated ? null : calibration.reason ?? null,
      'intcal20-curves',
      material,
      longitude,
      latitude,
      text(row.SiteName),
      text(row.Country),
      continent,
    )
    const sampleId = Number(result.lastInsertRowid)
    insertBounds.run(sampleId, longitude, longitude, latitude, latitude)
    insertDetail.run(
      sampleId,
      text(row.LabID),
      age,
      ageError,
      taxa,
      d13c.value,
      d13c.raw,
      text(row.Method),
      optionalNumber(row.LocAccuracy),
      text(row.Period),
      text(row.SiteID),
      text(row.Province),
      text(row.Source),
      text(row.Reference),
    )
    count += 1
    continentCounts.set(continent, (continentCounts.get(continent) ?? 0) + 1)
    if (calibrated) {
      calibratedCount += 1
      minCalendarYear = Math.min(minCalendarYear, calibration.calendarYear)
      maxCalendarYear = Math.max(maxCalendarYear, calibration.calendarYear)
    }
  }

  return {
    count,
    calibratedCount,
    logicalRows,
    skippedWithoutCoordinates,
    minCalendarYear,
    maxCalendarYear,
    calibrationCounts: Object.fromEntries([...calibrationCounts].sort(([first], [second]) => first.localeCompare(second))),
    continentCounts: Object.fromEntries([...continentCounts].sort(([first], [second]) => first.localeCompare(second))),
  }
}

async function ingestLandmarks(database, assetPaths) {
  const packInstalled = hasWorldLandmarkPack(assetPaths)
  // Snapshot plan: the installed worldwide landmark places pack when all of
  // its pinned chunks are present, otherwise the built-in starter sample that
  // ships inside the world history map resource.
  const snapshots = packInstalled
    ? WORLD_LANDMARK_CHUNKS.map((chunk) => ({ path: assetPaths[chunk.id], qids: chunk.qids, label: chunk.id }))
    : [{
        path: assetPaths['wikidata-landmarks'],
        qids: findWorldAtlasSource('wikidata-landmarks').metadata.selectedQids,
        label: 'wikidata-landmarks',
      }]

  const insert = database.prepare(`
    INSERT INTO landmarks (
      qid, source_id, label, description, longitude, latitude,
      coordinate_precision,
      inception_year, inception_precision, inception_earliest, inception_latest, inception_offset_ms,
      start_year, start_precision, start_earliest, start_latest, start_offset_ms,
      dissolved_year, dissolved_precision, dissolved_earliest, dissolved_latest, dissolved_offset_ms,
      end_year, end_precision, end_earliest, end_latest, end_offset_ms,
      valid_from, valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
      valid_to, valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
      image_name, instance_of_json,
      sitelink_count, source_url, date_metadata_json, capital_of_json, capital_periods_json,
      wikipedia_url, pleiades_id
    ) VALUES (${Array(46).fill('?').join(', ')})
  `)
  const insertBounds = database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  let count = 0
  let datedCount = 0
  let excludedCount = 0
  let minYear = Infinity
  let maxYear = -Infinity
  for (const snapshotPlan of snapshots) {
    const snapshot = JSON.parse(await readFile(snapshotPlan.path, 'utf8'))
    if (snapshot?.success !== 1 || !snapshot.entities || typeof snapshot.entities !== 'object') {
      throw new Error(`WIKIDATA_SNAPSHOT_INVALID:${snapshotPlan.label}`)
    }
    const expectedQids = new Set(snapshotPlan.qids)
    const actualQids = new Set(Object.keys(snapshot.entities))
    if (expectedQids.size !== actualQids.size || [...expectedQids].some((qid) => !actualQids.has(qid))) {
      throw new Error(`WIKIDATA_QID_SELECTION_DRIFT:${snapshotPlan.label}`)
    }
    for (const qid of snapshotPlan.qids) {
      const landmark = parseWikidataLandmark(snapshot.entities[qid])
      if (!landmark) throw new Error(`WIKIDATA_P625_MISSING:${qid}`)
      // A place whose own classes rule it out of a history map never reaches the
      // index. Shipwrecks and rigs (Q852190 -- the Batavia, HMAS Sydney, Deepwater
      // Horizon) carry no usable date in the source, and an undated place is drawn
      // at every year, so keeping them would put a 1941 cruiser on a Bronze Age
      // map. The pinned selection still has to match the source exactly (the QID
      // drift check above); this only decides what is worth drawing.
      if ((landmark.instanceOf ?? []).some((qid) => EXCLUDED_PLACE_CLASSES.has(qid))) {
        excludedCount += 1
        continue
      }
      const result = insert.run(
        landmark.qid,
        'wikidata-landmarks',
        landmark.label,
        landmark.description,
        landmark.longitude,
        landmark.latitude,
        landmark.coordinatePrecision,
        ...temporalInsertValues(landmark.inception),
        ...temporalInsertValues(landmark.start),
        ...temporalInsertValues(landmark.dissolved),
        ...temporalInsertValues(landmark.end),
        ...temporalInsertValues(landmark.validFromTemporal),
        ...temporalInsertValues(landmark.validToTemporal),
        landmark.imageName,
        JSON.stringify(landmark.instanceOf),
        landmark.sitelinkCount,
        `https://www.wikidata.org/wiki/${landmark.qid}`,
        JSON.stringify(landmark.dateMetadata),
        JSON.stringify(landmark.capitalOf ?? []),
        JSON.stringify(landmark.capitalPeriods ?? []),
        wikipediaUrlFromTitle(landmark.wikipediaTitle),
        landmark.pleiadesId,
      )
      insertBounds.run(Number(result.lastInsertRowid), landmark.longitude, landmark.longitude, landmark.latitude, landmark.latitude)
      count += 1
      if (landmark.validFrom !== null || landmark.validTo !== null) datedCount += 1
      for (const year of [landmark.validFrom, landmark.validTo]) {
        if (Number.isInteger(year)) {
          minYear = Math.min(minYear, year)
          maxYear = Math.max(maxYear, year)
        }
      }
    }
  }
  return {
    count,
    datedCount,
    excludedCount,
    // The drift guard still watches the pinned selection as a whole: every QID has to
    // arrive from the source, and drawn + ruled-out must account for all of them.
    expectedCount: (packInstalled ? WORLD_LANDMARK_COUNT : EXPECTED_LANDMARKS) - excludedCount,
    landmarkSet: packInstalled ? 'worldwide-pack' : 'starter-sample',
    minYear: Number.isFinite(minYear) ? minYear : null,
    maxYear: Number.isFinite(maxYear) ? maxYear : null,
  }
}

function insertMetadata(database, values) {
  const insert = database.prepare('INSERT INTO atlas_metadata (key, value) VALUES (?, ?)')
  for (const [key, value] of Object.entries(values)) insert.run(key, value)
}

function temporalInsertValues(column) {
  if (!column || column.year == null) return [null, null, null, null, null]
  return [column.year, column.precision, column.earliest, column.latest, column.offsetMs]
}

function assertEqual(observed, expected, code) {
  if (observed !== expected) throw new Error(`${code}:expected=${expected}:actual=${observed}`)
}

function requiredNumber(value, errorCode) {
  const number = Number(value)
  if (!Number.isFinite(number)) throw new Error(errorCode)
  return number
}

function optionalNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) throw new Error(`NUMBER_INVALID:${value}`)
  return number
}

function optionalString(value) {
  if (value === null || value === undefined) return null
  const result = typeof value === 'string' ? value.trim() : String(value).trim()
  return result === '' ? null : result
}

function parseMeasurement(value) {
  const raw = optionalString(value)
  if (raw === null) return { value: null, raw: null }
  const exact = Number(raw)
  if (Number.isFinite(exact)) return { value: exact, raw: null }
  const leadingNumber = raw.match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/)?.[0]
  if (!leadingNumber) return { value: null, raw }
  return { value: Number(leadingNumber), raw }
}
