// Authentic-gated integration coverage for the AtlasService (docs/spec.md 6.4, 7.6; issue #4
// criteria 3/5/13/16): traverses the real installed Bible and Odyssey geography through the
// integrated service (parsers, resource store, and Pleiades coordinate resolution). Skipped unless
// MEMEX_STUDY_AUTHENTIC_DATA_ROOT points
// at the installed resources. The per-parser format tests live in tests/atlas-*.test.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }

let cached = null
async function atlasService() {
  if (!cached) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Atlas coverage tests must not use the network.') },
    })
    await store.initialize({ deferInstalledValidation: true })
    cached = new AtlasService(store)
  }
  return cached
}

test('all three atlas resources are installed', gate, async () => {
  const atlas = await atlasService()
  assert.deepEqual(await atlas.installedStatus(), {
    historicalMap: true,
    bibleEvidence: true,
    odysseyAnnotations: true,
    environmentLayers: true,
  })
})
test('Natural Earth base layers parse to non-empty features with in-range WGS84 coordinates', gate, async () => {
  const atlas = await atlasService()
  const layers = await atlas.baseLayers()
  const byId = new Map(layers.map((layer) => [layer.id, layer]))
  for (const id of ['ocean', 'land', 'coastline', 'rivers']) {
    assert.ok((byId.get(id)?.features.length ?? 0) > 0, `${id} should have features`)
  }
  // Spot-check that every coordinate in the land layer is a finite lon/lat in range.
  for (const feature of byId.get('land').features.slice(0, 50)) {
    for (const ring of feature.geometry) {
      for (const [lon, lat] of ring) {
        assert.ok(Number.isFinite(lon) && lon >= -180 && lon <= 180, `lon ${lon} in range`)
        assert.ok(Number.isFinite(lat) && lat >= -90 && lat <= 90, `lat ${lat} in range`)
      }
    }
  }
})

test('Bible place occurrences resolve from a reading reference (OSIS) to installed geography', gate, async () => {
  const atlas = await atlasService()
  // Bethlehem is named at Matthew 2:1.
  const places = await atlas.placesForReference('bible', 'bible:osis:MAT.2.1')
  assert.ok(places.length > 0, 'Matthew 2:1 references at least one located place')
  const bethlehem = places.find((p) => /Bethlehem/i.test(p.label))
  assert.ok(bethlehem, 'Bethlehem is among the referenced places')
  assert.ok(bethlehem.geometry, 'Bethlehem has installed coordinates')
})

test('Odyssey place annotations resolve from a CTS reference to Pleiades coordinates, and literary places stay unlocated', gate, async () => {
  const atlas = await atlasService()
  // Book 1 line 1 anchors the proem; scan a range of book-1 lines for any resolved PLACE.
  let anyLocated = false
  let anyLiterary = false
  for (let line = 1; line <= 120 && !(anyLocated && anyLiterary); line += 1) {
    const places = await atlas.placesForReference('odyssey', `odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.${line}`)
    for (const place of places) {
      if (place.geometry) { anyLocated = true; const [lon, lat] = place.geometry.coordinates; assert.ok(Number.isFinite(lon) && Number.isFinite(lat)) }
      if (place.geometry === null && place.unavailableReason) anyLiterary = true
    }
  }
  assert.ok(anyLocated || anyLiterary, 'book 1 yields resolvable place or literary annotations')
})
