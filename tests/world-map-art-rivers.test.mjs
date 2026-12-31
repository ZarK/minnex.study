import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createRiverSegmentLookup,
  majorRiverEndpoints,
  nearestRiverContext,
  sampleMajorRiverCorridorPoints,
} from '../server/atlas/world/world-map-art-rivers.mjs'

test('river distance, tangent, endpoints, and antimeridian lookup are deterministic', () => {
  const lookup = createRiverSegmentLookup([
    { id: 'jordan', name: 'Jordan', scalerank: 6, parts: [[[35, 31], [35, 32], [35.5, 33]]] },
    { id: 'date-line', name: 'Date line river', scalerank: 2, parts: [[[179, 10], [-179, 10]]] },
    { id: 'minor', name: 'Minor river', scalerank: 9, parts: [[[10, 10], [10.1, 10.1]]] },
  ], { bucketDegrees: 3 })

  assert.equal(lookup.segmentCount, 4)
  const jordan = nearestRiverContext(lookup, 35.08, 31.5, { maximumDistanceKm: 20 })
  assert.equal(jordan.riverId, 'jordan')
  assert.ok(jordan.distanceKm > 7 && jordan.distanceKm < 10)
  assert.ok(jordan.tangentDegrees < 1 || jordan.tangentDegrees > 359)

  const dateLine = nearestRiverContext(lookup, -180, 10.1, { maximumDistanceKm: 20 })
  assert.equal(dateLine.riverId, 'date-line')
  assert.ok(dateLine.distanceKm > 10 && dateLine.distanceKm < 12)
  assert.ok(dateLine.tangentDegrees > 89 && dateLine.tangentDegrees < 91)

  assert.equal(nearestRiverContext(lookup, 80, 40, { maximumDistanceKm: 5 }), null)
  const endpoints = majorRiverEndpoints(lookup)
  assert.equal(endpoints.length, 4)
  assert.deepEqual(new Set(endpoints.map((entry) => entry.riverId)), new Set(['jordan', 'date-line']))
  assert.deepEqual(majorRiverEndpoints(lookup), endpoints)

  const corridor = sampleMajorRiverCorridorPoints([
    { id: 'jordan', name: 'Jordan', scalerank: 6, parts: [[[35, 31], [35, 32]]] },
    { id: 'minor', name: 'Minor river', scalerank: 9, parts: [[[10, 10], [12, 10]]] },
  ], { spacingKm: 40 })
  assert.ok(corridor.length >= 2)
  assert.ok(corridor.every((entry) => entry.riverId === 'jordan'))
  assert.deepEqual(sampleMajorRiverCorridorPoints([
    { id: 'jordan', name: 'Jordan', scalerank: 6, parts: [[[35, 31], [35, 32]]] },
  ], { spacingKm: 40 }), corridor)
})
