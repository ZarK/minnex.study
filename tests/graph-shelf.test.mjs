// The computed "Start with someone" shelf (issue #51; server/graph/graph-service.mjs):
// ranking by connection count × mention count and the cross-corpus interleave. No
// authored list exists anywhere — these tests prove the shelf is a pure function of the
// installed graphs, so it changes exactly when the corpora change.

import assert from 'node:assert/strict'
import test from 'node:test'

import { assembleShelf, scoreShelfCandidates } from '../server/graph/graph-service.mjs'

const node = (id, label, mentionCount, kind = 'person') => ({
  id,
  kind,
  label,
  corpusRefs: Array.from({ length: mentionCount }, (_, index) => ({ start: `${id}:${index}`, end: `${id}:${index}`, displayAddress: `${label} ${index}` })),
})

const edge = (from, to) => ({ id: `${from}->${to}`, from, to })

test('candidates rank by connections times mentions, deterministically', () => {
  const nodes = [node('a', 'Alpha', 10), node('b', 'Beta', 5), node('c', 'Gamma', 10)]
  const edges = [edge('a', 'b'), edge('a', 'c'), edge('b', 'c')]
  const ranked = scoreShelfCandidates(nodes, edges)
  // a: 2 neighbours × 10 mentions = 20; c: 2 × 10 = 20 (label breaks the tie); b: 2 × 5 = 10.
  assert.deepEqual(ranked.map((candidate) => candidate.node.id), ['a', 'c', 'b'])
  assert.equal(ranked[0].connectionCount, 2)
  assert.equal(ranked[0].mentionCount, 10)
})

test('an unconnected or unmentioned entity never greets a reader', () => {
  const nodes = [node('a', 'Alpha', 10), node('lonely', 'Lonely', 50), node('silent', 'Silent', 0)]
  const edges = [edge('a', 'silent')]
  const ranked = scoreShelfCandidates(nodes, edges)
  // 'lonely' has mentions but no connections; 'silent' has a connection but no mentions.
  assert.deepEqual(ranked.map((candidate) => candidate.node.id), ['a'])
})

test('an empty graph yields an empty shelf — nothing fabricated', () => {
  assert.deepEqual(scoreShelfCandidates([], []), [])
  assert.deepEqual(assembleShelf([], 6), [])
})

test('the interleave gives every installed corpus its strongest figures before any contributes seconds', () => {
  const bible = [{ id: 'israel' }, { id: 'jerusalem' }, { id: 'moses' }, { id: 'david' }]
  const odyssey = [{ id: 'odysseus' }, { id: 'zeus' }, { id: 'telemachus' }]
  const entries = assembleShelf([bible, odyssey], 6)
  assert.deepEqual(entries.map((entry) => entry.id), ['israel', 'odysseus', 'jerusalem', 'zeus', 'moses', 'telemachus'])
})

test('the shelf changes when the installed corpora change — Thor appears when the Eddas do', () => {
  const bible = [{ id: 'israel' }, { id: 'jerusalem' }, { id: 'moses' }, { id: 'david' }, { id: 'jesus' }, { id: 'paul' }]
  const eddas = [{ id: 'thor' }, { id: 'odin' }]
  const bibleOnly = assembleShelf([bible], 6)
  const withEddas = assembleShelf([bible, eddas], 6)
  assert.deepEqual(bibleOnly.map((entry) => entry.id), ['israel', 'jerusalem', 'moses', 'david', 'jesus', 'paul'])
  assert.ok(withEddas.some((entry) => entry.id === 'thor'))
  assert.notDeepEqual(withEddas.map((entry) => entry.id), bibleOnly.map((entry) => entry.id))
})

test('a short corpus exhausts and the rest fill from the others', () => {
  const one = [{ id: 'only' }]
  const many = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }, { id: 'f' }]
  const entries = assembleShelf([one, many], 6)
  assert.deepEqual(entries.map((entry) => entry.id), ['only', 'a', 'b', 'c', 'd', 'e'])
})
