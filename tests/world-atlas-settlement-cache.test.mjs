import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { SETTLEMENT_SOURCES } from '../server/atlas/world/world-atlas-sources.mjs'
import { WorldAtlasQueryEngine } from '../server/atlas/world/world-atlas-worker.mjs'

const WIDE_VIEWPORT = { west: 20, south: 35, east: 40, north: 45, crossesAntimeridian: false }
const TIGHT_VIEWPORT = { west: 27, south: 40, east: 30, north: 42, crossesAntimeridian: false }

test('same-instant settlement annotations load once across viewports and temporal keys reload', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-settlement-cache-'))
  const databasePath = join(directory, 'atlas.sqlite')
  createFixture(databasePath)

  const engine = new WorldAtlasQueryEngine(databasePath)
  context.after(async () => {
    engine.close()
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })

  let nameLoads = 0
  let capitalLoads = 0
  const loadNames = engine.loadSettlementNamesAt.bind(engine)
  const loadCapitals = engine.loadSettlementCapitalsAt.bind(engine)
  engine.loadSettlementNamesAt = (...args) => {
    nameLoads += 1
    return loadNames(...args)
  }
  engine.loadSettlementCapitalsAt = (...args) => {
    capitalLoads += 1
    return loadCapitals(...args)
  }

  const wide = engine.settlementScene(1200, WIDE_VIEWPORT, 8)
  const tight = engine.settlementScene(1200, TIGHT_VIEWPORT, 8)
  assert.equal(wide[0].properties.name, 'Constantinople')
  assert.equal(tight[0].properties.name, 'Constantinople')
  assert.deepEqual({ nameLoads, capitalLoads }, { nameLoads: 1, capitalLoads: 1 })

  engine.settlementScene(1201, WIDE_VIEWPORT, 8, 'year', 0)
  engine.settlementScene(1201, WIDE_VIEWPORT, 8, 'day', 0)
  engine.settlementScene(1201, WIDE_VIEWPORT, 8, 'day', 1)
  engine.settlementScene(1200, WIDE_VIEWPORT, 8, 'year', 0)
  assert.deepEqual({ nameLoads, capitalLoads }, { nameLoads: 5, capitalLoads: 5 })
  assert.equal(engine.settlementAnnotationCache.key, '1200|year|0')

  assert.equal(engine.settlementNamesAt(1200).get(1).name, 'Constantinople')
  assert.equal(engine.settlementCapitalsAt(1200).get(1)[0].territory_label, 'Byzantine Empire')
  assert.deepEqual({ nameLoads, capitalLoads }, { nameLoads: 5, capitalLoads: 5 })
})

function createFixture(databasePath) {
  const database = new DatabaseSync(databasePath)
  try {
    createWorldAtlasSchema(database)
    const insertSource = database.prepare(`
      INSERT INTO sources (
        id, label, version, source_url, license_id, license_url,
        attribution, retrieved_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const source of SETTLEMENT_SOURCES.filter((entry) => ['settlement-claims', 'pleiades'].includes(entry.id))) {
      insertSource.run(
        source.id,
        source.label,
        source.version,
        source.sourceUrl,
        source.licenseId,
        source.licenseUrl,
        source.attribution,
        source.retrievedAt,
        JSON.stringify(source.metadata ?? {}),
      )
    }

    database.prepare(`
      INSERT INTO settlements (
        id, canonical_key, label, longitude, latitude,
        valid_from, valid_to, validity_precision,
        coordinate_claim_json, validity_claim_json
      ) VALUES (1, 'constantinople', 'Istanbul', 28.976018, 41.01224, 330, NULL, 'year', '{}', '{}')
    `).run()
    database.prepare(`
      INSERT INTO settlement_bounds (id, min_lon, max_lon, min_lat, max_lat)
      VALUES (1, 28.976018, 28.976018, 41.01224, 41.01224)
    `).run()
    database.prepare(`
      INSERT INTO settlement_names (
        settlement_id, source_id, source_record, name, language, name_type,
        valid_from, valid_to, claim_json
      ) VALUES (1, 'pleiades', '520998-konstantinoupolis', 'Kōnstantinoupolis', 'grc', 'geographic', 330, 1453, '{}')
    `).run()
    database.prepare(`
      INSERT INTO settlement_names (
        settlement_id, source_id, source_record, name, language, name_type,
        valid_from, valid_to, claim_json
      ) VALUES (1, 'settlement-claims', 'constantinople-historical', 'Constantinople', 'en', 'reviewed settlement phase', 330, 1922, '{}')
    `).run()
    database.prepare(`
      INSERT INTO settlement_capital_claims (
        settlement_id, source_id, territory_id, territory_label,
        valid_from, valid_to, claim_json
      ) VALUES (1, 'settlement-claims', 'Q12544', 'Byzantine Empire', 330, 1453, '{}')
    `).run()
    createWorldAtlasIndexes(database)
  } finally {
    database.close()
  }
}
