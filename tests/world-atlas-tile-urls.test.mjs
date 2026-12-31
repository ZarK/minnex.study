import assert from 'node:assert/strict'
import { test } from 'node:test'

import { WORLD_ATLAS_YEAR_TILE_LAYERS, worldAtlasTileTemplate } from '../src/resources/world-atlas-tiles.ts'

test('year-aware layers put the year on the tile URL; biomes do not', () => {
  assert.equal(
    worldAtlasTileTemplate('territories', 117),
    '/api/atlas/world/tiles/territories/{z}/{x}/{y}.pbf?year=117',
  )
  assert.equal(
    worldAtlasTileTemplate('biomes', 117),
    '/api/atlas/world/tiles/biomes/{z}/{x}/{y}.pbf',
  )
  assert.equal(
    worldAtlasTileTemplate('landmarks', 1325, 'day', 86_400_000),
    '/api/atlas/world/tiles/landmarks/{z}/{x}/{y}.pbf?year=1325&grain=day&offset=86400000',
  )
  assert.equal(
    worldAtlasTileTemplate('settlements', 1325, 'day', 86_400_000),
    '/api/atlas/world/tiles/settlements/{z}/{x}/{y}.pbf?year=1325&grain=day&offset=86400000',
  )
  assert.equal(
    worldAtlasTileTemplate('territories', 1325, 'day', 86_400_000),
    '/api/atlas/world/tiles/territories/{z}/{x}/{y}.pbf?year=1325',
  )
  assert.ok(WORLD_ATLAS_YEAR_TILE_LAYERS.includes('territories'))
  assert.ok(WORLD_ATLAS_YEAR_TILE_LAYERS.includes('settlements'))
  assert.ok(!WORLD_ATLAS_YEAR_TILE_LAYERS.includes('biomes'))
})
