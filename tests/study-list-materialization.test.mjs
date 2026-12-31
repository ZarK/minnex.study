// Authentic-gated regression tests for generated/live study-list materialization
// (server/library/list-projection.mjs). These guard the bug where the API filtered search
// results by a `reference` field the search index never populates, so every generated/live
// list silently materialized ZERO entries even when the query matched hundreds of passages.
// Unlike tests/study-list-api.test.mjs (standalone, no corpus -> legitimately empty results),
// these run only when MEMEX_STUDY_AUTHENTIC_DATA_ROOT points at installed corpora, so a query
// that matches real passages MUST produce real, addressable entries.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { LibraryStore } from '../server/library-store.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { tokenize } from '../server/search/tokenize.mjs'
import { materializeQueryEntries, withListProjection, DELIVERABLE_VIEWS } from '../server/library/list-projection.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const temporaryRoots = []

after(async () => {
  await Promise.all(temporaryRoots.map((root) => rm(root, { recursive: true, force: true })))
})

async function freshLibraryStore() {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-list-materialization-'))
  temporaryRoots.push(root)
  const store = new LibraryStore(join(root, 'library'))
  await store.initialize()
  return store
}

let cached = null
async function authenticServices() {
  if (!cached) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Materialization tests must not use the network.') },
    })
    await store.initialize()
    const corpusService = new CorpusService(store)
    const searchService = new SearchService(corpusService, await freshLibraryStore())
    await searchService.rebuild()
    cached = { corpusService, searchService }
  }
  return cached
}

// A token drawn from real installed text is guaranteed to match at least its own passage, so
// the test never depends on a hardcoded word happening to appear in whichever editions are
// installed. Picks the first installed edition's first reading unit and its longest token.
async function distinctiveQueryFromRealText(corpusService) {
  const corpora = await corpusService.listCorpora()
  for (const corpus of corpora) {
    for (const edition of corpus.editions.filter((candidate) => candidate.installed)) {
      const units = await corpusService.readAllUnits(corpus.id, edition.id)
      const first = units.find((unit) => tokenize(unit.text).some((entry) => entry.token.length >= 4))
      if (!first) continue
      const token = tokenize(first.text)
        .map((entry) => entry.token)
        .filter((candidate) => candidate.length >= 4)
        .reduce((longest, candidate) => (candidate.length > longest.length ? candidate : longest))
      return { token, unit: first, corpusId: corpus.id, editionId: edition.id }
    }
  }
  return null
}

test(
  'materializeQueryEntries turns a matching query into real, addressable list entries (never a silent 0-entry list)',
  { skip: !authenticRoot, timeout: 180_000 },
  async () => {
    const { corpusService, searchService } = await authenticServices()
    const seed = await distinctiveQueryFromRealText(corpusService)
    assert.ok(seed, 'expected at least one installed edition with searchable text')

    const entries = await materializeQueryEntries(searchService, { text: seed.token, filters: {} })
    assert.ok(entries.length > 0, `query "${seed.token}" matched real text but materialized 0 entries`)

    for (const entry of entries) {
      const { reference } = entry
      assert.equal(typeof reference.corpusId, 'string')
      assert.ok(reference.corpusId.length > 0)
      assert.ok(reference.editionId.length > 0)
      assert.ok(reference.start.length > 0)
      assert.ok(reference.end.length > 0)
      assert.ok(reference.displayAddress.length > 0)
      // Every materialized reference is a real, canonical-sortable address (not a placeholder).
      assert.ok(
        Array.isArray(corpusService.addressSortKey(reference.corpusId, reference.start)),
        `${reference.start} is not an addressable location`,
      )
    }

    // The seed unit itself (whose own text supplied the token) is among the matches.
    assert.ok(
      entries.some((entry) => entry.reference.start === seed.unit.address),
      `the passage that supplied token "${seed.token}" should appear in its own result set`,
    )
  },
)

test(
  'a materialized generated list projects canonically as a permutation of its stored input order, without mutating it',
  { skip: !authenticRoot, timeout: 180_000 },
  async () => {
    const { corpusService, searchService } = await authenticServices()
    const seed = await distinctiveQueryFromRealText(corpusService)
    const query = { predicates: [seed.token], ordering: 'input', sourceCoverage: [], text: seed.token, filters: {} }
    const entries = await materializeQueryEntries(searchService, query)

    const libraryStore = await freshLibraryStore()
    const list = await libraryStore.createGeneratedList({ title: 'Materialized', query, entries })
    assert.ok(list.entries.length > 0)

    const projected = await withListProjection(corpusService, searchService, list, 'canonical', false)
    assert.deepEqual(projected.availableViews, DELIVERABLE_VIEWS)
    assert.equal(projected.orderingApplied, 'canonical')

    const inputIds = list.entries.map((entry) => entry.id)
    // A projection reorders ids for display only; it is an exact permutation of the stored order,
    // and the stored entries[] array is itself untouched.
    assert.equal(projected.projection.length, inputIds.length)
    assert.deepEqual([...projected.projection].sort(), [...inputIds].sort())
    assert.deepEqual(projected.entries.map((entry) => entry.id), inputIds)
  },
)

test(
  'a query that matches nothing materializes an honest empty list (not an error)',
  { skip: !authenticRoot, timeout: 180_000 },
  async () => {
    const { searchService } = await authenticServices()
    const entries = await materializeQueryEntries(searchService, { text: 'zzzqqxxnonexistenttoken', filters: {} })
    assert.deepEqual(entries, [])
  },
)

test(
  'a corpus filter restricts materialized entries to that corpus',
  { skip: !authenticRoot, timeout: 180_000 },
  async () => {
    const { corpusService, searchService } = await authenticServices()
    const corpora = await corpusService.listCorpora()
    const installed = corpora.find((corpus) => corpus.editions.some((edition) => edition.installed))
    assert.ok(installed, 'expected at least one installed corpus')
    const seed = await distinctiveQueryFromRealText(corpusService)

    const entries = await materializeQueryEntries(searchService, { text: seed.token, filters: { corpus: [installed.id] } })
    for (const entry of entries) {
      assert.equal(entry.reference.corpusId, installed.id)
    }
  },
)
