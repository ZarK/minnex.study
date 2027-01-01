// Regression & contract tests for:
// 1. Above-the-fold FirstRunSetupWorkspace layout ("Bold Defaults, Collapsed Advanced": summary card,
//    primary Get started button, collapsed Customize setup disclosure with storage folders & terrain).
// 2. Compact right-pane realm inspector (3-line clamped Wikipedia lead, unified Through time section
//    combining inline key facts + Borders shown stepper + timeline bar + Follow toggle, single-row
//    RecordedRulers actions without duplicate footer when active rulers exist).
// 3. Navigable Preceded by / Succeeded by historical continuity across direct QID matches, normalized
//    name matches, spatial point coverage fallbacks, and year-only fallbacks (tested on real
//    wikidata-realms entries for Kingdom of Libya, Kingdom of Israel, and Roman Empire).

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import {
  buildRealmContinuityIndex,
  buildRealmContinuityRelated,
  collectContinuityCandidateHints,
  collectContinuityCandidateIds,
  continuityTargetYear,
} from '../server/atlas/world/realm-continuity.mjs'
import { WorldAtlasRuntime } from '../server/atlas/world/world-atlas-runtime.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { insertWorldAtlasFixture, rectanglePolygon } from './fixtures/world-atlas-rows.mjs'

const readRepo = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8')
const realmsFacts = JSON.parse(await readRepo('reviewed-sources/realms/wikidata-realms-2026-12-31.json'))
const continuityIndex = buildRealmContinuityIndex(realmsFacts)

function insertTerritory(database, row) {
  const geom = JSON.stringify(rectanglePolygon(row.min_lon, row.min_lat, row.max_lon, row.max_lat))
  database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to,
      source_from_year, source_to_year, territory_type, area_sq_km,
      wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat,
      original_point_count, detail_point_count, world_point_count,
      wikidata_url, wikipedia_url, seshat_url,
      geometry_detail_json, geometry_world_json
    ) VALUES (?, 'cliopatria', ?, ?, ?, ?, ?, ?, 'POLITY', ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, 5, 5, 5, ?, ?, NULL, ?, ?)
  `).run(
    row.id, row.id, row.name, row.valid_from, row.valid_to,
    row.valid_from, row.valid_to, row.area_sq_km,
    row.wikidata_id ?? null, row.wikipedia_slug ?? null,
    row.min_lon, row.min_lat, row.max_lon, row.max_lat,
    row.wikidata_id ? `https://www.wikidata.org/wiki/${row.wikidata_id}` : null,
    row.wikipedia_url ?? null,
    geom, geom,
  )
  database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
    .run(row.id, row.min_lon, row.max_lon, row.min_lat, row.max_lat)
}

test('FirstRunSetupWorkspace uses Bold Defaults above the fold with a collapsed Customize setup disclosure', async () => {
  const setup = await readRepo('src/screens/FirstRunSetupWorkspace.tsx')
  assert.match(setup, /Welcome to Minnex Study/)
  assert.match(setup, /Reader & World Atlas/)
  assert.match(setup, /'Get started'/)
  assert.match(setup, /const \[customizeOpen, setCustomizeOpen\] = useState\(false\)/)
  assert.match(setup, /aria-expanded=\{customizeOpen\}/)
  assert.match(setup, /Customize setup/)
  assert.match(setup, /Data folder/)
  assert.match(setup, /Pack store/)
  assert.match(setup, /Terrain detail/)
  assert.match(setup, /Books only/)
  assert.match(setup, /border-t border-study-ink\/8 bg-study-elevated\/70/)
  assert.match(setup, /role="radiogroup"/)
  assert.match(setup, /role="radio"/)
})

test('Compact realm inspector clamps Wikipedia lead, unifies Through time + Borders + Key facts, and deduplicates RecordedRulers actions', async () => {
  const [inspector, rulers, objectCard, button, iconButton, workspace] = await Promise.all([
    readRepo('src/components/atlas/world/WorldFeatureInspector.tsx'),
    readRepo('src/components/atlas/world/RecordedRulers.tsx'),
    readRepo('src/components/objects/ObjectCard.tsx'),
    readRepo('src/components/primitives/Button.tsx'),
    readRepo('src/components/primitives/IconButton.tsx'),
    readRepo('src/screens/AtlasWorkspace.tsx'),
  ])

  // Tight button & icon primitives exist so compact inspector rows never wrap or inflate vertically.
  assert.match(button, /type ButtonSize = 'tight' \| 'compact' \| 'regular'/)
  assert.match(iconButton, /size\?: 'compact' \| 'regular'/)

  // Compact ObjectCard spacing & inline meta badges.
  assert.match(objectCard, /variant === 'page' \? 'gap-4' : 'gap-1\.5 px-3 py-2'/)
  assert.match(objectCard, /variant === 'page' \? 'gap-3 p-4' : 'gap-1\.5 px-3 py-2'/)

  // Wikipedia intro clamped to 3 lines with Read more SourcePreviewLink preserved.
  assert.match(inspector, /className="line-clamp-3 text-pretty"/)
  assert.match(inspector, /<SourcePreviewLink href=\{href\} className=\{linkClasses\}>Read more<\/SourcePreviewLink>/)

  // Unified RealmThroughTimeSection puts inline Follow toggle on the section heading and omits the multi-line caption.
  assert.match(inspector, /function RealmThroughTimeSection/)
  assert.match(inspector, /<ObjectSection heading="Through time" headingAction=\{followButton\}>/)
  assert.doesNotMatch(inspector, /Step the timeline through \{name\}'s border maps\.<\/p>/)

  // RecordedRulers uses tight single-row buttons and suppresses duplicate footer when rulers are active.
  assert.match(rulers, /size="tight"[\s\S]*?data-recorded-ruler-explore-reign=/)
  assert.match(rulers, /size="tight"[\s\S]*?data-recorded-ruler-lineage=/)
  assert.match(rulers, /size="tight"[\s\S]*?data-recorded-ruler-descent=/)
  assert.match(rulers, /\{rulers\.rulers\.length === 0 \? \(/)

  // HistoricalContinuitySection renders clickable buttons for both id-backed and year-only continuity items.
  assert.match(inspector, /const navigable = Boolean\(onOpenRelated && \(item\.id \|\| fallbackYear !== null\)\)/)
  assert.match(inspector, /data-continuity-direction=\{direction\}/)

  // AtlasWorkspace.handleOpenRelated navigates both id-backed (incl. spatialFallback) and year-only items via fetchRealmAt.
  assert.match(workspace, /if \(item\.spatialFallback\)/)
  assert.match(workspace, /fetchRealmAt\(fallbackYear, points/)
})

test('continuityTargetYear picks transition-adjacent active years and falls back cleanly for undated entries', () => {
  assert.equal(continuityTargetYear('preceded', 1947, 1951, 1951, 1969), 1950)
  assert.equal(continuityTargetYear('preceded', 1943, 1951, 1951, 1969), 1950)
  assert.equal(continuityTargetYear('preceded', 1934, 1943, 1951, 1969), 1943)
  assert.equal(continuityTargetYear('preceded', -508, -26, -26, 395), -27)
  assert.equal(continuityTargetYear('preceded', null, null, -928, -700), -929)
  assert.equal(continuityTargetYear('succeeded', 1969, 2013, 1951, 1969), 1970)
  assert.equal(continuityTargetYear('succeeded', 2014, 2024, 1951, 1969), 2014)
  assert.equal(continuityTargetYear('succeeded', null, null, 1951, 1969), 1970)
})

test('Kingdom of Libya, Kingdom of Israel, and Roman Empire continuity resolves QID, name, spatial, and year-only targets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'study-continuity-ux-'))
  let runtime = null
  try {
    const dbPath = join(dir, 'atlas.sqlite')
    const database = new DatabaseSync(dbPath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)

    const libyaBox = { min_lon: 9.4, min_lat: 19.5, max_lon: 25.1, max_lat: 33.1 }
    insertTerritory(database, {
      id: 5000, name: 'United Kingdom', valid_from: 1943, valid_to: 1951, area_sq_km: 1_759_540,
      wikidata_id: 'Q145', ...libyaBox,
    })
    insertTerritory(database, {
      id: 5004, name: 'Kingdom of Libya', valid_from: 1953, valid_to: 1968, area_sq_km: 1_614_019,
      wikidata_id: 'Q31454', ...libyaBox,
    })
    insertTerritory(database, {
      id: 5005, name: 'Libyan Arab Republic', valid_from: 1969, valid_to: 2013, area_sq_km: 1_759_540,
      wikidata_id: 'Q2347668', ...libyaBox,
    })
    insertTerritory(database, {
      id: 5006, name: 'State of Libya', valid_from: 2014, valid_to: 2024, area_sq_km: 1_759_540,
      wikidata_id: 'Q1016', ...libyaBox,
    })

    // Name-match fallback case: territory with matching name but no wikidata_id.
    insertTerritory(database, {
      id: 5010, name: 'Italian Libya', valid_from: 1934, valid_to: 1943, area_sq_km: 1_759_540,
      wikidata_id: null, ...libyaBox,
    })

    const levantBox = { min_lon: 34.2, min_lat: 30.8, max_lon: 36.2, max_lat: 33.4 }
    insertTerritory(database, {
      id: 6001, name: 'Kingdom of Israel', valid_from: -1049, valid_to: -700, area_sq_km: 27_000,
      wikidata_id: 'Q3185305', ...levantBox,
    })
    insertTerritory(database, {
      id: 6002, name: 'Kingdom of Judah', valid_from: -928, valid_to: -585, area_sq_km: 12_000,
      wikidata_id: 'Q48685', ...levantBox,
    })
    insertTerritory(database, {
      id: 6003, name: 'Neo-Assyrian Empire', valid_from: -910, valid_to: -608, area_sq_km: 1_400_000,
      wikidata_id: 'Q10914393', min_lon: 34, min_lat: 30, max_lon: 46, max_lat: 39,
    })

    insertTerritory(database, {
      id: 7001, name: 'Roman Republic', valid_from: -508, valid_to: -26, area_sq_km: 1_950_000,
      wikidata_id: 'Q17167', min_lon: -9, min_lat: 31, max_lon: 36, max_lat: 48,
    })

    createWorldAtlasIndexes(database)
    database.close()

    runtime = new WorldAtlasRuntime(dbPath)

    // 1. Kingdom of Libya (1951–1969): Preceded by uses spatial coverage at 1950 (or year-only when no polygon exists).
    const libyaCandidates = collectContinuityCandidateIds(continuityIndex, 'Q31454')
    const libyaHints = collectContinuityCandidateHints(continuityIndex, 'Q31454', { startYear: 1951, endYear: 1969 })
    const libyaMapped = await runtime.request('realms-by-wikidata-ids', {
      wikidataIds: libyaCandidates,
      referenceYear: 1969,
      candidates: libyaHints,
      fallbackPoints: [[17.25, 26.3]],
      excludeWikidataId: 'Q31454',
    })
    // Name fallback matched Italian Libya (no wikidata_id on row 5010).
    assert.equal(libyaMapped.Q284568?.id, 'territory:5010')
    assert.equal(libyaMapped.Q284568?.matchBasis, 'name')

    const libyaCont = buildRealmContinuityRelated(continuityIndex, 'Q31454', libyaMapped, {
      startYear: 1951, endYear: 1969, longitude: 17.25, latitude: 26.3,
    })
    assert.ok(libyaCont.precededBy.length >= 2)
    for (const item of libyaCont.precededBy) {
      assert.ok(item.id || typeof item.year === 'number', `Libya Preceded by ${item.name} must be navigable`)
    }
    const libyaSuccessor = libyaCont.succeededBy.find((item) => item.name === 'Libyan Arab Republic')
    assert.equal(libyaSuccessor?.id, 'territory:5005')
    assert.equal(libyaSuccessor?.year, 1970)
    const stateOfLibya = libyaCont.succeededBy.find((item) => item.name === 'State of Libya')
    assert.equal(stateOfLibya?.id, 'territory:5006')
    assert.ok(!stateOfLibya?.detail?.includes('via State of Libya'), 'never repeat identical via label')

    // 1b. Year-only fallback when NO territory covers the centroid in 1950: still populates `year: 1950`!
    const libyaUnmappedCont = buildRealmContinuityRelated(continuityIndex, 'Q31454', {}, {
      startYear: 1951, endYear: 1969, longitude: 17.25, latitude: 26.3,
    })
    assert.equal(libyaUnmappedCont.precededBy.length, 2)
    for (const item of libyaUnmappedCont.precededBy) {
      assert.equal(item.id, null)
      assert.equal(item.year, 1950)
      assert.equal(item.longitude, 17.25)
      assert.equal(item.latitude, 26.3)
    }

    // 2. Kingdom of Israel (1050 BCE -> -1049): clickable Succeeded by Kingdom of Judah & Neo-Assyrian Empire.
    const israelCandidates = collectContinuityCandidateIds(continuityIndex, 'Q3185305')
    const israelHints = collectContinuityCandidateHints(continuityIndex, 'Q3185305', { startYear: -1049, endYear: -700 })
    const israelMapped = await runtime.request('realms-by-wikidata-ids', {
      wikidataIds: israelCandidates,
      referenceYear: -700,
      candidates: israelHints,
      fallbackPoints: [[35.2, 32.1]],
      excludeWikidataId: 'Q3185305',
    })
    const israelCont = buildRealmContinuityRelated(continuityIndex, 'Q3185305', israelMapped, {
      startYear: -1049, endYear: -700, longitude: 35.2, latitude: 32.1,
    })
    assert.ok(israelCont.succeededBy.some((i) => i.id === 'territory:6002' && i.name === 'Kingdom of Judah' && Number.isSafeInteger(i.year)))
    assert.ok(israelCont.succeededBy.some((i) => i.id === 'territory:6003' && i.name === 'Neo-Assyrian Empire' && Number.isSafeInteger(i.year)))

    // 3. Roman Empire (-30..395): direct clickable Roman Republic, plus undated Hellenistic period stays cleanly year-only (never mislabeled via Roman Republic).
    const romeCandidates = collectContinuityCandidateIds(continuityIndex, 'Q2277')
    const romeHints = collectContinuityCandidateHints(continuityIndex, 'Q2277', { startYear: -30, endYear: 395 })
    const romeMapped = await runtime.request('realms-by-wikidata-ids', {
      wikidataIds: romeCandidates,
      referenceYear: 395,
      candidates: romeHints,
      fallbackPoints: [[13.5, 39.5]],
      excludeWikidataId: 'Q2277',
    })
    const romeCont = buildRealmContinuityRelated(continuityIndex, 'Q2277', romeMapped, {
      startYear: -30, endYear: 395, longitude: 13.5, latitude: 39.5,
    })
    const romanRepublic = romeCont.precededBy.find((i) => i.name === 'Roman Republic')
    assert.equal(romanRepublic?.id, 'territory:7001')
    assert.equal(romanRepublic?.year, -31)
    const hellenistic = romeCont.precededBy.find((i) => i.name === 'Hellenistic period')
    if (hellenistic) {
      assert.equal(hellenistic.id, null)
      assert.equal(hellenistic.year, -31)
      assert.ok(!hellenistic.detail?.includes('Roman Republic'))
    }
  } finally {
    if (runtime) await runtime.close().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})
