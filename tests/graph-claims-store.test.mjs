// Regression coverage for the issue #5 claim-store hardening (server/library-store.mjs): the
// widened claim store backs both atlas (place/event/route-segment) and graph
// (node/edge/group-membership) claims, and the multi-model review confirmed three write-side gaps
// that these tests pin down: (1) a claim's serialized size must be bounded at WRITE time by the
// same CLAIM_MAX_BYTES ceiling every read path enforces (else an oversized claim persists but is
// permanently unreadable and silently skipped by listClaims); (2) confidence must be validated
// against the closed ConfidenceLevel vocabulary exactly like status; (3) optional fields are
// coupled to the targetKind family -- an atlas claim never carries value/confidence, a graph claim
// never carries geometry/temporalClaim (a geometry on a person node would be an invented, uncited
// location, spec 4).

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { LibraryStore, LibraryStoreError } from '../server/library-store.mjs'

async function freshStore() {
  const root = await mkdtemp(join(tmpdir(), 'memex-claims-'))
  const store = new LibraryStore(root)
  await store.initialize()
  return { store, root }
}

test('a graph claim persists value and confidence and round-trips through list/get', async () => {
  const { store, root } = await freshStore()
  try {
    const claim = await store.createClaim({
      targetKind: 'node',
      targetId: 'bible:tipnr:David@1Sa.16.13',
      sourceNote: 'Identified via 1 Samuel 16:13.',
      status: 'asserted',
      value: 'This node represents David the king, not the David of a later genealogy.',
      confidence: 'medium',
    })
    assert.equal(claim.authoredBy, 'user')
    assert.equal(claim.value.startsWith('This node represents'), true)
    assert.equal(claim.confidence, 'medium')
    const listed = await store.listClaims()
    assert.equal(listed.length, 1)
    assert.deepEqual(await store.getClaim(claim.id), claim)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an out-of-vocabulary confidence is rejected exactly like an invalid status', async () => {
  const { store, root } = await freshStore()
  try {
    await assert.rejects(
      store.createClaim({ targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted', confidence: 'super-duper' }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('optional fields are coupled to the targetKind family in both directions', async () => {
  const { store, root } = await freshStore()
  try {
    // A graph-target claim must not smuggle an invented geometry onto a person/group node.
    await assert.rejects(
      store.createClaim({
        targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted',
        geometry: { kind: 'point', coordinates: [0, 0], crs: 'wgs84' },
      }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    // An atlas-target claim must not carry the graph family's value/confidence fields.
    await assert.rejects(
      store.createClaim({ targetKind: 'place', targetId: 'x', sourceNote: 'n', status: 'asserted', value: 'v' }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    // The legitimate halves still work.
    const atlas = await store.createClaim({
      targetKind: 'place', targetId: 'pleiades:1', sourceNote: 'n', status: 'possible',
      geometry: { kind: 'point', coordinates: [23.7, 37.9], crs: 'wgs84' },
    })
    assert.ok(atlas.geometry)
    // And updateClaim cannot smuggle the wrong family's field onto an existing claim either.
    await assert.rejects(
      store.updateClaim(atlas.id, { value: 'v' }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the write-side bound measures the exact on-disk (pretty-printed) form, not compact JSON', async () => {
  const { store, root } = await freshStore()
  try {
    // Measure the store's own serialization overheads with a probe claim, then craft a value
    // whose COMPACT total sits under the ceiling while the PRETTY on-disk total exceeds it --
    // the exact mismatch the data-database review lane flagged: such a claim must be rejected,
    // or it would be durably written yet permanently unreadable by every bounded read.
    const probe = await store.createClaim({ targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted', value: '' })
    const prettyEmpty = Buffer.byteLength(`${JSON.stringify(probe, null, 2)}\n`, 'utf8')
    const compactEmpty = Buffer.byteLength(JSON.stringify(probe), 'utf8')
    const prettyOverhead = prettyEmpty - compactEmpty
    assert.ok(prettyOverhead > 10, 'pretty printing adds measurable overhead')
    const valueLength = 500_000 - prettyEmpty + 10 // pretty total ~500,010 (over); compact total under
    await assert.rejects(
      store.createClaim({ targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted', value: 'v'.repeat(valueLength) }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    // Every accepted claim stays readable: the probe is intact and no orphan file exists.
    assert.equal((await store.listClaims()).length, 1)
    assert.deepEqual(await store.getClaim(probe.id), probe)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a preference must reference an existing claim that targets the same targetId, and deleting the claim clears it', async () => {
  const { store, root } = await freshStore()
  try {
    const claim = await store.createClaim({ targetKind: 'node', targetId: 'node-a', sourceNote: 'n', status: 'asserted' })
    // Unknown claim id -> not-found; mismatched target -> invalid-shape.
    await assert.rejects(
      store.setAtlasPreference('node-a', '01ARZ3NDEKTSV4RRFFQ69G5FAV'),
      (error) => error instanceof LibraryStoreError && error.code === 'not-found',
    )
    await assert.rejects(
      store.setAtlasPreference('node-b', claim.id),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    // A valid preference round-trips, and deleting its claim clears it (no dangling pointer).
    await store.setAtlasPreference('node-a', claim.id)
    assert.ok((await store.getAtlasPreferences())['node-a'])
    await store.deleteClaim(claim.id)
    assert.equal((await store.getAtlasPreferences())['node-a'], undefined, 'the dangling preference is cleared')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a claim that would exceed CLAIM_MAX_BYTES is rejected at write time, not orphaned on disk', async () => {
  const { store, root } = await freshStore()
  try {
    await assert.rejects(
      store.createClaim({
        targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted',
        value: 'v'.repeat(600_000),
      }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    assert.deepEqual(await store.listClaims(), [], 'nothing was persisted')
    // An in-place update cannot brick a healthy claim past the ceiling either.
    const claim = await store.createClaim({ targetKind: 'node', targetId: 'x', sourceNote: 'n', status: 'asserted' })
    await assert.rejects(
      store.updateClaim(claim.id, { value: 'v'.repeat(600_000) }),
      (error) => error instanceof LibraryStoreError && error.code === 'invalid-shape',
    )
    assert.deepEqual(await store.getClaim(claim.id), claim, 'the stored claim is untouched')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
