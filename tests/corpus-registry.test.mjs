// Proves the corpus registry's additive-registration contract (server/corpus/corpus-registry.mjs):
// registering ONE entry with its adapter makes a brand-new corpus appear through every consuming
// service -- corpus listing/reading (CorpusService), free-text resolution + indexing/suggestions
// (SearchService), honest empty graph answers (GraphService -- the toy corpus declares no graph),
// and honest empty places (AtlasService -- no places hook) -- while an UNREGISTERED corpus id
// still rejects as unknown everywhere it always did.
//
// The toy corpus is TEST-ONLY, explicitly user-authored fixture text, and is never present in the
// resource catalog; its "installed edition" comes from an in-memory resource-store stub
// implementing exactly the three reads CorpusService performs (getResource, readActiveManifest,
// readInstalledAsset). Registration is torn down in after() so nothing leaks past this file.

import assert from 'node:assert/strict'
import test, { after } from 'node:test'

import {
  corpusIds,
  getCorpusEntry,
  hasCorpus,
  listCorpusEntries,
  registerCorpus,
  unregisterCorpus,
} from '../server/corpus/corpus-registry.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import { SearchService } from '../server/search/search-service.mjs'
import { AtlasService } from '../server/atlas/atlas-service.mjs'

// ---------------------------------------------------------------------------
// The toy corpus: one flat sequence of numbered units, addresses `toy:toy:<n>`.
// ---------------------------------------------------------------------------

const TOY_TEXT = [
  '1|The brave gnome crossed the garden.',
  '2|The gnome rested beside the pond.',
  '3|A heron watched the gnome depart.',
].join('\n')

const TOY_ADDRESS_RE = /^toy:toy:(\d+)(?:-(\d+))?$/

const toyAdapter = {
  corpusId: 'toy',
  scheme: 'toy',
  label: 'Toy Tales',

  editionsMetadata() {
    // Deliberately independent of the release catalog: the resource is test-only and must
    // never ship there. The descriptor still names resourceId/assetId the way a real one
    // would, because that is the contract CorpusService reads installed assets through.
    return [{
      id: 'toy-plain',
      corpusId: 'toy',
      label: 'Toy Plain Edition',
      language: 'eng',
      scheme: 'toy',
      rights: 'User-authored test fixture',
      attribution: 'This test file',
      sourceName: 'toy fixture',
      resourceId: 'toy-corpus',
      assetId: 'text',
    }]
  },

  parseEdition(bytes) {
    const units = []
    for (const line of bytes.toString('utf8').split('\n')) {
      const [n, text] = line.split('|')
      if (n && text) units.push({ n: Number(n), text })
    }
    return { units }
  },

  tableOfContents(parsed) {
    const first = parsed.units[0]
    const last = parsed.units[parsed.units.length - 1]
    return [{
      book: '1',
      title: 'Toy Tales',
      units: parsed.units.length,
      firstAddress: `toy:toy:${first.n}`,
      lastAddress: `toy:toy:${last.n}`,
      readingAddress: `toy:toy:${first.n}`,
    }]
  },

  parseAddress(address, endAddress) {
    const match = typeof address === 'string' ? address.match(TOY_ADDRESS_RE) : null
    if (!match) return null
    const start = Number(match[1])
    let end = match[2] !== undefined ? Number(match[2]) : start
    if (endAddress) {
      const endMatch = typeof endAddress === 'string' ? endAddress.match(TOY_ADDRESS_RE) : null
      if (!endMatch) return null
      end = Number(endMatch[2] ?? endMatch[1])
    }
    if (end < start) return null
    return { unitStart: start, unitEnd: end }
  },

  toCanonicalAddress(scope) {
    return scope.unitStart === scope.unitEnd
      ? `toy:toy:${scope.unitStart}`
      : `toy:toy:${scope.unitStart}-${scope.unitEnd}`
  },

  describeScope(scope) {
    return scope.unitStart === scope.unitEnd
      ? `Tale ${scope.unitStart}`
      : `Tales ${scope.unitStart}–${scope.unitEnd}`
  },

  expandScope(scope) {
    return { scope, focus: null }
  },

  navigationContext() {
    return null
  },

  readAllUnits(parsed) {
    return parsed.units.map((unit) => ({
      address: `toy:toy:${unit.n}`,
      displayAddress: `Tale ${unit.n}`,
      text: unit.text,
      book: '1',
    }))
  },

  resolveQuery(query) {
    const match = (query ?? '').trim().match(/^toy (\d+)$/i)
    if (!match) return { ok: false, reason: 'unparseable' }
    const n = Number(match[1])
    return { ok: true, address: `toy:toy:${n}`, displayAddress: `Tale ${n}`, scope: 'unit' }
  },

  addressSortKey(address) {
    const match = typeof address === 'string' ? address.match(TOY_ADDRESS_RE) : null
    return match ? [Number(match[1])] : null
  },
}

const toyEntry = {
  id: 'toy',
  label: 'Toy Tales',
  scheme: 'toy',
  adapter: toyAdapter,
  collectUnits: (parsed, scope) => ({
    units: parsed.units
      .filter((unit) => unit.n >= scope.unitStart && unit.n <= scope.unitEnd)
      .map((unit) => ({ address: `toy:toy:${unit.n}`, displayAddress: String(unit.n), text: unit.text })),
  }),
  align: ({ address, targetEditionIds }) => targetEditionIds.map((targetEditionId) => ({
    baseAddress: address,
    targetEditionId,
    targetAddresses: [],
    kind: 'unavailable',
    confidence: 'high',
    evidence: 'toy fixture',
    reason: 'The toy corpus has a single edition.',
    alternatives: [],
  })),
  // No decorateUnits/reviseUnits, no graph, no places: the honest minimum a corpus can declare.
}

// The three reads CorpusService performs against a resource store, answered in memory for the
// toy resource only -- every OTHER resource id honestly reports not installed, so bible/odyssey
// editions list installed:false and contribute nothing to the search index in this test.
const toyResourceStore = {
  async getResource(resourceId) {
    return resourceId === 'toy-corpus' ? { resource: { id: 'toy-corpus' }, state: { activeVersion: 'toy-1' } } : null
  },
  async readActiveManifest(resourceId) {
    return resourceId === 'toy-corpus' ? { resourceId, sourceVersion: 'toy-1', directory: '/toy-in-memory' } : null
  },
  async readInstalledAsset(resourceId, assetId) {
    if (resourceId === 'toy-corpus' && assetId === 'text') {
      return { bytes: Buffer.from(TOY_TEXT, 'utf8'), assetName: 'toy.txt', sourceVersion: 'toy-1' }
    }
    const error = new Error(`${resourceId} is not installed.`)
    error.resourceFailure = { code: 'not-installed', message: error.message, details: {} }
    throw error
  },
}

const emptyLibraryStore = { listLists: async () => [] }

const shippedCorpusIds = corpusIds()
registerCorpus(toyEntry)
after(() => unregisterCorpus('toy'))

// ---------------------------------------------------------------------------
// Registry contract
// ---------------------------------------------------------------------------

test('the shipped registry lists each corpus in order and registration appends the toy corpus after them', () => {
  assert.deepEqual(shippedCorpusIds, ['bible', 'odyssey', 'poetic-edda', 'prose-edda', 'historical-literature'])
  assert.deepEqual(corpusIds(), ['bible', 'odyssey', 'poetic-edda', 'prose-edda', 'historical-literature', 'toy'])
  assert.equal(hasCorpus('toy'), true)
  assert.equal(getCorpusEntry('toy')?.label, 'Toy Tales')
  assert.equal(listCorpusEntries().at(-1)?.id, 'toy')
})

test('registerCorpus rejects a duplicate id and a malformed entry with actionable messages', () => {
  assert.throws(() => registerCorpus(toyEntry), /already registered/)
  assert.throws(
    () => registerCorpus({ id: 'broken', label: 'Broken', scheme: 'x', adapter: toyAdapter }),
    /missing the required collectUnits hook/,
  )
  const { parseAddress, ...incompleteAdapter } = toyAdapter
  assert.throws(
    () => registerCorpus({ ...toyEntry, id: 'broken', adapter: incompleteAdapter }),
    /missing the required parseAddress\(\) function/,
  )
  assert.throws(
    () => registerCorpus({ ...toyEntry, id: 'broken', graph: { resourceId: 'x' } }),
    /requires a build\(resourceStore\) function/,
  )
  assert.equal(hasCorpus('broken'), false, 'a rejected registration leaves nothing behind')
})

// ---------------------------------------------------------------------------
// CorpusService: the toy corpus reads end to end through the neutral service
// ---------------------------------------------------------------------------

test('listCorpora includes the registered toy corpus with its installed edition, after the shipped corpora', async () => {
  const corpusService = new CorpusService(toyResourceStore)
  const corpora = await corpusService.listCorpora()
  assert.deepEqual(corpora.map((corpus) => corpus.id), ['bible', 'odyssey', 'poetic-edda', 'prose-edda', 'historical-literature', 'toy'])
  const toy = corpora.at(-1)
  assert.equal(toy.label, 'Toy Tales')
  assert.equal(toy.scheme, 'toy')
  assert.deepEqual(toy.editions.map((edition) => ({ id: edition.id, installed: edition.installed })), [
    { id: 'toy-plain', installed: true },
  ])
  // The shipped corpora honestly report not installed against the toy-only store.
  assert.ok(corpora[0].editions.every((edition) => edition.installed === false))
})

test('tableOfContents, passage, alignment, resolve, and sort keys all work for the toy corpus through CorpusService', async () => {
  const corpusService = new CorpusService(toyResourceStore)

  const toc = await corpusService.tableOfContents('toy', 'toy-plain')
  assert.equal(toc.scheme, 'toy')
  assert.deepEqual(toc.books, [{
    book: '1', title: 'Toy Tales', units: 3,
    firstAddress: 'toy:toy:1', lastAddress: 'toy:toy:3', readingAddress: 'toy:toy:1',
  }])

  const passage = await corpusService.passage('toy', ['toy-plain'], 'toy:toy:1-2')
  assert.equal(passage.corpusId, 'toy')
  assert.equal(passage.address, 'toy:toy:1-2')
  assert.equal(passage.displayAddress, 'Tales 1–2')
  assert.deepEqual(passage.editions[0].units.map((unit) => unit.address), ['toy:toy:1', 'toy:toy:2'])

  await assert.rejects(
    corpusService.passage('toy', ['toy-plain'], 'toy:toy:9'),
    (error) => error.resourceFailure?.code === 'unknown-address',
  )

  const alignment = await corpusService.alignment('toy', 'toy-plain', ['toy-plain'], 'toy:toy:2')
  assert.deepEqual(alignment.map((link) => link.kind), ['unavailable'])

  const resolved = await corpusService.resolve('toy', 'toy 3')
  assert.deepEqual(resolved, { ok: true, address: 'toy:toy:3', displayAddress: 'Tale 3', scope: 'unit' })

  assert.equal(corpusService.compareAddresses('toy', 'toy:toy:1', 'toy:toy:3') < 0, true)
  assert.ok((await corpusService.installedEditionVersionKey()).includes('toy:toy-plain:toy-1'))

  // Unregistered corpora still reject exactly as before.
  await assert.rejects(
    corpusService.passage('saga', ['x'], 'saga:1'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})

// ---------------------------------------------------------------------------
// SearchService: indexing and suggestions pick the toy corpus up from the registry
// ---------------------------------------------------------------------------

test('search indexes the toy edition and suggest() offers a toy reference, with no hardwired corpus list in the way', async () => {
  const corpusService = new CorpusService(toyResourceStore)
  const searchService = new SearchService(corpusService, emptyLibraryStore)

  const results = await searchService.search({ q: 'gnome' })
  assert.equal(results.total, 3, 'every toy unit mentioning the term is indexed and found')
  assert.ok(results.results.every((result) => result.corpusId === 'toy'))

  const { suggestions } = await searchService.suggest('toy 2')
  const reference = suggestions.find((suggestion) => suggestion.kind === 'reference')
  assert.deepEqual(reference, { kind: 'reference', value: 'Tale 2', label: 'Tale 2', detail: 'Toy Tales' })
})

// ---------------------------------------------------------------------------
// GraphService: a corpus with no graph capability answers honestly empty, never an error
// ---------------------------------------------------------------------------

test('graph queries for the graph-less toy corpus are honest empties while an unregistered corpus still rejects', async () => {
  const graphService = new GraphService(toyResourceStore)

  assert.deepEqual(await graphService.listEntities('toy'), { entities: [], total: 0, truncated: false })
  assert.deepEqual(await graphService.entityCounts('toy'), { total: 0, byKind: {} })
  assert.deepEqual(await graphService.entitiesAtAddress('toy', 'toy:toy:1'), [])
  assert.deepEqual(await graphService.nodesAndEdgesForReference('toy', 'toy:toy:1'), {
    nodes: [], edges: [], groups: [], memberships: [], events: [],
  })
  assert.deepEqual(await graphService.groupsForCorpus('toy'), [])
  assert.deepEqual(await graphService.eventsForCorpus('toy'), [])
  assert.deepEqual(await graphService.datedEventsCovering('toy', ['toy:toy:1']), new Map())

  await assert.rejects(
    graphService.listEntities('saga'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
  await assert.rejects(
    graphService.entitiesAtAddress('saga', 'saga:1'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})

// ---------------------------------------------------------------------------
// AtlasService: a corpus with no places hook honestly resolves no places
// ---------------------------------------------------------------------------

test('placesForReference resolves no places for a corpus without a places hook, same as an unknown corpus', async () => {
  const atlasService = new AtlasService(toyResourceStore)
  assert.deepEqual(await atlasService.placesForReference('toy', 'toy:toy:1'), [])
  assert.deepEqual(await atlasService.placesForReference('saga', 'saga:1'), [])
})

// ---------------------------------------------------------------------------
// Teardown behavior: unregistering restores the shipped world exactly
// ---------------------------------------------------------------------------

test('unregisterCorpus removes the toy corpus from every consumer again', async () => {
  registerCorpus({ ...toyEntry, id: 'toy-temporary' })
  assert.equal(hasCorpus('toy-temporary'), true)
  unregisterCorpus('toy-temporary')
  assert.equal(hasCorpus('toy-temporary'), false)

  const corpusService = new CorpusService(toyResourceStore)
  await assert.rejects(
    corpusService.tableOfContents('toy-temporary', 'toy-plain'),
    (error) => error.resourceFailure?.code === 'unknown-corpus',
  )
})
