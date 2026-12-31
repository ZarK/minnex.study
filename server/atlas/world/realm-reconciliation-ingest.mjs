// Applies the realm reconciliation (realm-reconciliation.mjs) to the world atlas index while it is
// built, when the Wikidata realm facts are installed; the OpenHistoricalMap borders pack adds the
// independent check of who held a place when. The territories table then carries the reconciled
// name, Wikidata id and articles everywhere the atlas reads them, and keeps Cliopatria's own
// values beside them (source_name, source_wikidata_id, source_wikipedia_slug) with the reasons in
// reconciliation_json, so a card can say what changed and why.

import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'

import { alignRoundedSnapshotYears, areaInSquareDegrees, pointInPolygons, reconcileRealms, REALM_RECONCILIATION_VERSION, samplePointsInside, wikidataExactLifetime } from './realm-reconciliation.mjs'

export const WIKIDATA_REALMS_RESOURCE_ID = 'wikidata-realms'
export const WIKIDATA_REALMS_ASSET_ID = 'wikidata-realms'
export const OHM_BOUNDARIES_ASSET_ID = 'ohm-boundaries'
// The pinned builds the library installs (resource-catalog.mjs).
export const WIKIDATA_REALMS_VERSION = '2026-12-31'
export const WIKIDATA_REALMS_ENTITIES = 4530
export const OHM_BOUNDARIES_VERSION = '2026-12-28T23:58:05Z'
export const OHM_BOUNDARIES_COUNT = 4236
export const OHM_BOUNDARIES_SNAPSHOT_FINGERPRINT = '19b1933b595f02924b68ab5fcdf4bbe2ea92bdc4f0d1d1852d44904321d0af8e'

export const REALM_RECONCILIATION_SOURCES = {
  wikidata: {
    id: 'wikidata-realms',
    label: 'Wikidata realm identities and dates',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Wikidata contributors',
    sourceUrl: 'https://www.wikidata.org/',
    assetIds: [WIKIDATA_REALMS_ASSET_ID],
  },
  openHistoricalMap: {
    id: 'ohm-boundaries',
    label: 'OpenHistoricalMap dated country borders',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'OpenHistoricalMap contributors',
    sourceUrl: 'https://www.openhistoricalmap.org/',
    assetIds: [OHM_BOUNDARIES_ASSET_ID],
  },
}

export function hasRealmFacts(assetPaths) {
  return typeof assetPaths?.[WIKIDATA_REALMS_ASSET_ID] === 'string'
}

export function hasOhmBoundaries(assetPaths) {
  return typeof assetPaths?.[OHM_BOUNDARIES_ASSET_ID] === 'string'
}

const wikipediaUrl = (title) => (title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : null)

// Rewrites the territories with their reconciled identities; returns a summary for the index's
// metadata. A no-op (applied: false) without the Wikidata realm facts.
export async function reconcileTerritories(database, assetPaths) {
  if (!hasRealmFacts(assetPaths)) return { applied: false }
  const facts = JSON.parse(await readFile(assetPaths[WIKIDATA_REALMS_ASSET_ID], 'utf8'))
  const { entities, articles } = facts

  let ohm = null
  let ohmAt = null
  if (hasOhmBoundaries(assetPaths)) {
    ohm = new DatabaseSync(assetPaths[OHM_BOUNDARIES_ASSET_ID], { readOnly: true })
    const candidates = ohm.prepare(`
      SELECT b.id, b.name, b.name_en, b.wikidata_id, b.area_degrees
      FROM boundary_bounds r JOIN boundaries b ON b.id = r.id
      WHERE r.min_lon <= ? AND r.max_lon >= ? AND r.min_lat <= ? AND r.max_lat >= ?
        AND b.start_year <= ? AND (b.end_year IS NULL OR b.end_year >= ?)`)
    const geometryOf = ohm.prepare('SELECT geometry_world_json FROM boundaries WHERE id = ?')
    const polygons = new Map()
    const polygonsOf = (id) => {
      let value = polygons.get(id)
      if (!value) { value = JSON.parse(geometryOf.get(id).geometry_world_json).coordinates; polygons.set(id, value) }
      return value
    }
    ohmAt = (longitude, latitude, year) => candidates.all(longitude, longitude, latitude, latitude, year, year)
      .filter((boundary) => pointInPolygons(longitude, latitude, polygonsOf(boundary.id)))
      .map((boundary) => ({
        wikidataId: boundary.wikidata_id,
        name: boundary.name,
        nameEn: boundary.name_en,
        areaDegrees: boundary.area_degrees,
        points: () => samplePointsInside({ type: 'MultiPolygon', coordinates: polygonsOf(boundary.id) }, 9),
      }))
  }

  try {
    const rows = database.prepare('SELECT id, name, wikidata_id, wikipedia_slug, valid_from, valid_to, source_from_year, source_to_year, territory_type, member_of, geometry_world_json FROM territories').all()
    const records = rows.map((row) => {
      const geometry = JSON.parse(row.geometry_world_json)
      return {
        id: row.id,
        name: row.name,
        wikidataId: row.wikidata_id,
        wikipediaSlug: row.wikipedia_slug,
        from: row.valid_from,
        to: row.valid_to,
        sourceFrom: row.source_from_year,
        sourceTo: row.source_to_year,
        type: row.territory_type,
        memberOf: row.member_of,
        areaDegrees: areaInSquareDegrees(geometry),
        polygons: geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates],
        points: row.territory_type === 'RELATION' ? [] : samplePointsInside(geometry),
      }
    })
    const results = reconcileRealms({ records, entities, ohmAt, articles })
    const dateAdjustments = alignRoundedSnapshotYears({ records, results, entities })
    const historicalSpanByQid = new Map()
    const mappedByQid = new Map()
    for (const row of rows) {
      const res = results.get(row.id)
      if (!res?.wikidataId || res.suppressAsDuplicateOverlay || row.territory_type === 'RELATION') continue
      const adj = dateAdjustments.get(row.id)
      const f = adj ? adj.from : row.valid_from
      const t = adj ? adj.to : row.valid_to
      if (!mappedByQid.has(res.wikidataId)) mappedByQid.set(res.wikidataId, [])
      mappedByQid.get(res.wikidataId).push([f, t])
    }
    for (const [qid, intervals] of mappedByQid.entries()) {
      const ent = entities[qid]
      if (!ent) continue
      const exact = wikidataExactLifetime(ent)
      if (exact.start === null && exact.end === null) continue
      intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      let singleRun = true
      const minF = intervals[0][0]
      let maxT = intervals[0][1]
      for (let i = 1; i < intervals.length; i += 1) {
        if (intervals[i][0] > maxT + 30) { singleRun = false; break }
        maxT = Math.max(maxT, intervals[i][1])
      }
      if (!singleRun) continue
      const hStart = exact.start !== null && Math.abs(minF - exact.start) <= 150 ? Math.min(minF, exact.start) : minF
      const hEnd = exact.end !== null && Math.abs(maxT - exact.end) <= 150 ? Math.max(maxT, exact.end) : maxT
      if (hStart <= hEnd && (hStart !== minF || hEnd !== maxT)) {
        historicalSpanByQid.set(qid, [hStart, hEnd])
      }
    }
    const update = database.prepare(`
      UPDATE territories SET
        source_name = name, source_wikidata_id = wikidata_id, source_wikipedia_slug = wikipedia_slug,
        name = ?, wikidata_id = ?, wikidata_url = ?, wikipedia_slug = ?, wikipedia_url = ?,
        valid_from = ?, valid_to = ?, territory_type = ?, reconciliation_json = ?
      WHERE id = ?`)
    const summary = {
      applied: true,
      version: REALM_RECONCILIATION_VERSION,
      openHistoricalMap: ohm !== null,
      records: 0,
      trustedIds: 0,
      renamed: 0,
      idChanged: 0,
      idRemoved: 0,
      suppressedDuplicateOverlays: 0,
      roundedDatesAligned: 0,
    }
    for (const row of rows) {
      const result = results.get(row.id)
      if (!result) continue
      summary.records += 1
      const entity = result.wikidataId ? entities[result.wikidataId] : null
      const idChanged = result.wikidataId !== row.wikidata_id
      const renamed = result.displayName !== row.name
      const adjusted = dateAdjustments.get(row.id) ?? null
      const nextFrom = adjusted ? adjusted.from : row.valid_from
      const nextTo = adjusted ? adjusted.to : row.valid_to
      const nextType = result.suppressAsDuplicateOverlay ? 'RELATION' : row.territory_type
      if (result.suppressAsDuplicateOverlay) summary.suppressedDuplicateOverlays += 1
      if (adjusted) summary.roundedDatesAligned += 1
      // A changed identity takes the new item's own English article; an unchanged one keeps the
      // source's.
      const slug = idChanged ? entity?.enwiki ?? null : row.wikipedia_slug
      if (result.wikidataId) summary.trustedIds += 1
      if (renamed) summary.renamed += 1
      if (idChanged && result.wikidataId) summary.idChanged += 1
      if (!result.wikidataId && row.wikidata_id) summary.idRemoved += 1
      update.run(
        result.displayName,
        result.wikidataId,
        result.wikidataId ? `https://www.wikidata.org/wiki/${result.wikidataId}` : null,
        slug,
        idChanged ? wikipediaUrl(slug) : (row.wikipedia_slug ? wikipediaUrl(row.wikipedia_slug) : null),
        nextFrom,
        nextTo,
        nextType,
        JSON.stringify({
          nameBasis: result.nameBasis,
          idBasis: result.idBasis,
          identityKey: result.identityKey,
          openHistoricalMap: result.ohm,
          caveats: adjusted ? [...result.caveats, 'rounded-snapshot-aligned'] : result.caveats,
          ...(adjusted ? { alignedSpan: [nextFrom, nextTo] } : {}),
          ...(result.wikidataId && historicalSpanByQid.has(result.wikidataId) ? { historicalSpan: historicalSpanByQid.get(result.wikidataId) } : {}),
        }),
        row.id,
      )
    }
    return summary
  } finally {
    ohm?.close()
  }
}
