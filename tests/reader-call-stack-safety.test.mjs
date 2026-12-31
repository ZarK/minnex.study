// Regression suite for reader call-stack safety (large work graphs such as Marco Polo's 162k+
// co-mention edges, deep footnote citation chains, large lineage/numeric arrays, and starter book
// catalog alignment).

import assert from 'node:assert/strict'
import test from 'node:test'

import { appendAll, maxBy, maxNumber, minBy, minNumber, prependAll, spliceInsertAll } from '../server/array-safe.mjs'
import { resolveBlocks } from '../server/corpus/html-blocks.mjs'
import { validatePack } from '../server/corpus/work-names.mjs'
import { mergeWorkGraphs, normalizeEntityLabel } from '../server/graph/corpus-graph.mjs'
import {
  appendAll as clientAppendAll,
  maxBy as clientMaxBy,
  maxNumber as clientMaxNumber,
  minBy as clientMinBy,
  minNumber as clientMinNumber,
  stringFromCodePoints,
} from '../src/domain/array-safe.ts'

const HUGE_COUNT = 220_000

test('server array-safe helpers handle 220k+ items without overflowing the call stack', () => {
  const big = Array.from({ length: HUGE_COUNT }, (_, index) => index)

  const appended = [-1]
  appendAll(appended, big)
  assert.equal(appended.length, HUGE_COUNT + 1)
  assert.equal(appended[0], -1)
  assert.equal(appended.at(-1), HUGE_COUNT - 1)

  const prepended = [HUGE_COUNT]
  prependAll(prepended, big)
  assert.equal(prepended.length, HUGE_COUNT + 1)
  assert.equal(prepended[0], 0)
  assert.equal(prepended.at(-1), HUGE_COUNT)

  const spliced = ['head', 'dropped', 'tail']
  spliceInsertAll(spliced, 1, 1, big)
  assert.equal(spliced.length, HUGE_COUNT + 2)
  assert.equal(spliced[0], 'head')
  assert.equal(spliced[1], 0)
  assert.equal(spliced.at(-2), HUGE_COUNT - 1)
  assert.equal(spliced.at(-1), 'tail')

  assert.equal(minNumber(big), 0)
  assert.equal(maxNumber(big), HUGE_COUNT - 1)
  assert.equal(minBy(big, (value) => value - 500), -500)
  assert.equal(maxBy(big, (value) => value + 10), HUGE_COUNT + 9)
  assert.equal(Number.isNaN(minNumber([1, NaN, 2])), true)
  assert.equal(Number.isNaN(maxNumber([1, NaN, 2])), true)
  assert.equal(minNumber([]), Infinity)
  assert.equal(maxNumber([]), -Infinity)
})

test('client array-safe helpers handle 220k+ items and large code-point arrays without stack overflow', () => {
  const big = Array.from({ length: HUGE_COUNT }, (_, index) => index)

  const appended = []
  clientAppendAll(appended, big)
  assert.equal(appended.length, HUGE_COUNT)
  assert.equal(clientMinNumber(big), 0)
  assert.equal(clientMaxNumber(big), HUGE_COUNT - 1)
  assert.equal(clientMinBy(big, (value) => value * 2), 0)
  assert.equal(clientMaxBy(big, (value) => value * 2), (HUGE_COUNT - 1) * 2)

  const codePoints = Array.from({ length: 100_000 }, (_, index) => 0x41 + (index % 26))
  const text = stringFromCodePoints(codePoints)
  assert.equal(text.length, 100_000)
  assert.equal(text.slice(0, 4), 'ABCD')
})

test('mergeWorkGraphs safely merges a 200k-edge work graph alongside sibling works', () => {
  const hugeEdges = Array.from({ length: 200_000 }, (_, index) => ({
    id: `co-mention:travels-of-marco-polo-yule:person:a|travels-of-marco-polo-yule:place:b${index}`,
    from: 'travels-of-marco-polo-yule:person:a',
    to: `travels-of-marco-polo-yule:place:b${index}`,
    family: 'reference-derivation',
    kind: 'mentions',
    symmetric: true,
    label: 'Mentioned with',
    evidence: [],
    confidence: 'high',
    status: 'asserted',
  }))
  const marcoGraph = {
    workId: 'travels-of-marco-polo-yule',
    nodes: [{ id: 'travels-of-marco-polo-yule:person:kublai-khan', label: 'Kublai Khan', kind: 'person' }],
    edges: hugeEdges,
    groups: [],
    memberships: [],
    events: [],
    warnings: [],
    normalizedLabelIndex: new Map([[normalizeEntityLabel('Kublai Khan'), 'travels-of-marco-polo-yule:person:kublai-khan']]),
  }
  const beowulfGraph = {
    workId: 'beowulf',
    nodes: [{ id: 'beowulf:person:beowulf', label: 'Beowulf', kind: 'person' }],
    edges: [{ id: 'co-mention:beowulf:person:beowulf|beowulf:person:hrothgar', from: 'beowulf:person:beowulf', to: 'beowulf:person:hrothgar' }],
    groups: [],
    memberships: [],
    events: [],
    warnings: [],
    normalizedLabelIndex: new Map([[normalizeEntityLabel('Beowulf'), 'beowulf:person:beowulf']]),
  }

  const merged = mergeWorkGraphs([marcoGraph, beowulfGraph])
  assert.equal(merged.nodes.length, 2)
  assert.equal(merged.edges.length, 200_001)
  assert.equal(
    merged.normalizedLabelIndex.get(normalizeEntityLabel('travels-of-marco-polo-yule kublai khan')),
    'travels-of-marco-polo-yule:person:kublai-khan',
  )
  assert.equal(
    merged.normalizedLabelIndex.get(normalizeEntityLabel('beowulf beowulf')),
    'beowulf:person:beowulf',
  )
})

test('resolveBlocks iteratively expands deep footnote chains without overflowing the call stack', () => {
  const depth = 15_000
  const notes = new Map()
  for (let index = 0; index < depth; index += 1) {
    const next = index + 1 < depth ? ` \u0001#n${index + 1}\u0002[1]\u0003` : ''
    notes.set(`#n${index}`, `Note ${index}.${next}`)
  }
  const blocks = [{
    kind: 'paragraph',
    text: 'Opening paragraph.\u0001#n0\u0002[0]\u0003',
    ids: [],
  }]
  const resolved = resolveBlocks(blocks, notes)
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].footnotes?.length, depth)
  assert.equal(resolved[0].footnotes[0], 'Note 0.')
  assert.equal(resolved[0].footnotes.at(-1), `Note ${depth - 1}.`)
})

test('validatePack handles large invalid problem sets and deeply nested values without stack overflow', () => {
  const hugeInvalidPeople = Array.from({ length: 150_000 }, () => ({}))
  const problems = validatePack({
    format: 'minnex.work-names/3',
    workId: 'synthetic-big',
    editionId: 'synthetic-ed',
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'test', via: 'test' },
    builtAt: '2026-12-31',
    setting: { startYear: 1200, endYear: 1300 },
    data: [],
    quality: { method: 'test', chapters: ['c1', 'c2', 'c3'], reference: { names: 10, recurring: 5 }, checkedEntries: 5, coverage: 1, correctness: 1 },
    people: hugeInvalidPeople,
    places: [],
    events: [],
    groups: [],
    counts: { people: hugeInvalidPeople.length, places: 0, events: 0, groups: 0 },
    removed: [],
  })
  assert.ok(problems.length >= 150_000)

  // Deeply nested object with an excerpt field at depth 20,000.
  let nested = { excerpt: 'forbidden passage text' }
  for (let index = 0; index < 20_000; index += 1) nested = { child: nested }
  const deepProblems = validatePack({
    format: 'minnex.work-names/3',
    workId: 'synthetic-deep',
    editionId: 'synthetic-ed',
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'test', via: 'test' },
    builtAt: '2026-12-31',
    setting: { startYear: 1200, endYear: 1300 },
    data: [],
    quality: { method: 'test', chapters: ['c1', 'c2', 'c3'], reference: { names: 10, recurring: 5 }, checkedEntries: 5, coverage: 1, correctness: 1 },
    people: [],
    places: [],
    events: [],
    groups: [],
    counts: { people: 0, places: 0, events: 0, groups: 0 },
    removed: [],
    extra: nested,
  })
  assert.ok(deepProblems.some((problem) => problem.includes('holds text from the book')))
})
