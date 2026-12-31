// The saved-list dedupe rule (server/library/list-projection.mjs; issue #48): one
// entry per passage with the matched editions merged — "Jerusalem saves ~100 passages,
// not 500" — and the fail-closed explicit-reference save path.

import assert from 'node:assert/strict'
import test from 'node:test'

import { dedupeSnapshotEntries, snapshotEntriesFromReferences } from '../server/library/list-projection.mjs'

const reference = (corpusId, editionId, start, displayAddress = start) => ({
  corpusId,
  editionId,
  start,
  end: start,
  displayAddress,
})

test('the same passage across editions collapses to one entry carrying every edition', () => {
  const entries = dedupeSnapshotEntries([
    { reference: reference('bible', 'kjv', 'JOS.10.1', 'Joshua 10:1'), note: null, tags: [], why: 'Matched "Jerusalem"' },
    { reference: reference('bible', 'asv', 'JOS.10.1', 'Joshua 10:1'), note: null, tags: [] },
    { reference: reference('bible', 'kjv', 'JOS.10.2', 'Joshua 10:2'), note: null, tags: [] },
    { reference: reference('bible', 'web', 'JOS.10.1', 'Joshua 10:1'), note: null, tags: [] },
  ])
  assert.equal(entries.length, 2)
  assert.deepEqual(entries[0].editions, ['kjv', 'asv', 'web'])
  assert.equal(entries[0].reference.editionId, 'kjv')
  assert.equal(entries[0].why, 'Matched "Jerusalem"')
  assert.deepEqual(entries[1].editions, ['kjv'])
})

test('identical address strings in different corpora never merge', () => {
  const entries = dedupeSnapshotEntries([
    { reference: reference('bible', 'kjv', 'shared:1'), note: null, tags: [] },
    { reference: reference('odyssey', 'grc', 'shared:1'), note: null, tags: [] },
  ])
  assert.equal(entries.length, 2)
})

test('already-unique entries pass through in order, gaining their edition list', () => {
  const entries = dedupeSnapshotEntries([
    { reference: reference('bible', 'kjv', 'GEN.1.1'), note: null, tags: [] },
    { reference: reference('bible', 'kjv', 'GEN.1.2'), note: null, tags: [] },
  ])
  assert.deepEqual(entries.map((entry) => entry.reference.start), ['GEN.1.1', 'GEN.1.2'])
  assert.deepEqual(entries.map((entry) => entry.editions), [['kjv'], ['kjv']])
})

test('explicit references dedupe and carry their edition lists', () => {
  const result = snapshotEntriesFromReferences([
    { reference: reference('bible', 'kjv', 'JOS.10.1', 'Joshua 10:1'), editions: ['kjv', 'asv'] },
    { reference: reference('bible', 'web', 'JOS.10.1', 'Joshua 10:1') },
  ], { text: 'Jerusalem' })
  assert.equal(result.ok, true)
  assert.equal(result.entries.length, 1)
  assert.deepEqual(result.entries[0].editions, ['kjv', 'asv', 'web'])
  assert.equal(result.entries[0].why, 'Matched "Jerusalem"')
})

test('one incomplete reference rejects the whole explicit set — never a partial save', () => {
  const result = snapshotEntriesFromReferences([
    { reference: reference('bible', 'kjv', 'JOS.10.1') },
    { reference: { corpusId: 'bible', editionId: 'kjv', start: 'JOS.10.2' } },
  ], { text: 'Jerusalem' })
  assert.equal(result.ok, false)
  assert.equal(result.entries.length, 0)
  assert.deepEqual(snapshotEntriesFromReferences('not-an-array', {}), { ok: false, entries: [] })
})
