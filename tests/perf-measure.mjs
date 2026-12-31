// Issue #6 performance measurement over the COMPLETE installed resources (spec: validation cannot
// use reduced product data). Times the heaviest product paths through the real service classes --
// the same code the HTTP routes call -- against the authentic installed root: cold parse + query
// for search, graph, and atlas, then warm (memoized) repeats, which is what interactive use sees.
import { performance } from 'node:perf_hooks'

const root = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
if (!root) {
  console.error('Set MEMEX_STUDY_AUTHENTIC_DATA_ROOT to the installed resources to measure.')
  process.exit(2)
}

const { ResourceStore } = await import('../server/resource-store.mjs')
const { CorpusService } = await import('../server/corpus/corpus-service.mjs')
const { SearchService } = await import('../server/search/search-service.mjs')
const { LibraryStore } = await import('../server/library-store.mjs')
const { AtlasService } = await import('../server/atlas/atlas-service.mjs')
const { GraphService } = await import('../server/graph/graph-service.mjs')
const { mkdtemp } = await import('node:fs/promises')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')

const store = new ResourceStore(root, { fetchImplementation: async () => { throw new Error('no network') } })
await store.initialize({ deferInstalledValidation: true })
const corpus = new CorpusService(store)
const libraryRoot = await mkdtemp(join(tmpdir(), 'memex-perf-'))
const library = new LibraryStore(libraryRoot)
await library.initialize()
const search = new SearchService(corpus, library)
const atlas = new AtlasService(store)
const graph = new GraphService(store)

async function time(label, fn) {
  const start = performance.now()
  const result = await fn()
  const ms = Math.round(performance.now() - start)
  console.log(`${label}: ${ms} ms${result !== undefined ? ` (${result})` : ''}`)
  return ms
}

console.log('== Search (complete corpora) ==')
await time('search index build + first query (cold, all corpora)', async () => {
  const r = await search.search({ q: 'water' })
  return `${r.total} total matches`
})
await time('corpus-wide token search "lord" (warm)', async () => {
  const r = await search.search({ q: 'lord' })
  return `${r.total} total matches`
})
await time('phrase search "wine-dark sea" (warm)', async () => {
  const r = await search.search({ q: '"wine-dark sea"' })
  return `${r.total} total matches`
})

console.log('== Graph (complete TIPNR + Recogito) ==')
await time('graph scope 1SA.18 (cold: full TIPNR parse + curated resolution)', async () => {
  const s = await graph.nodesAndEdgesForReference('bible', 'bible:osis:1SA.18.1')
  return `${s.nodes.length} nodes/${s.edges.length} edges`
})
await time('graph scope GEN.5 (warm, memoized)', async () => {
  const s = await graph.nodesAndEdgesForReference('bible', 'bible:osis:GEN.5.1')
  return `${s.nodes.length} nodes/${s.edges.length} edges`
})
await time('odyssey node neighbourhood (cold odyssey parse)', async () => {
  const s = await graph.nodesAndEdgesForNode('odyssey:person:odysseus', { depth: 2, cap: 200 })
  return `${s.nodes.length} nodes`
})

console.log('== Atlas (complete Pleiades + Natural Earth + OpenBible) ==')
await time('base layers (cold: 6 Natural Earth shapefile parses)', async () => {
  const layers = await atlas.baseLayers()
  return `${layers.length} layers/${layers.reduce((n, l) => n + l.features.length, 0)} features`
})
await time('bible places for MAT.2.1 (cold: OpenBible tarball stream)', async () => {
  const places = await atlas.placesForReference('bible', 'bible:osis:MAT.2.1')
  return `${places.length} places`
})
await time('route with Pleiades resolution (cold: 200MB gazetteer stream)', async () => {
  const route = await atlas.route('odysseus-wanderings')
  return `${route.stops.length} stops`
})
await time('route (warm, memoized)', async () => {
  const route = await atlas.route('paul-first-journey')
  return `${route.stops.length} stops`
})

console.log('== Reading (complete corpora) ==')
await time('bible passage GEN.1 first chapter (cold corpus parse)', async () => {
  const result = await corpus.passage('bible', ['web-updated'], 'bible:osis:GEN.1.1', 'bible:osis:GEN.1.31')
  return `${result?.editions?.[0]?.units?.length ?? result?.units?.length ?? 'n/a'} units`
})
await time('odyssey final book 24, all three editions (cold edition parses)', async () => {
  const result = await corpus.passage('odyssey', ['urn:cts:greekLit:tlg0012.tlg002.perseus-grc2', 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng3', 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng4'], 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:24')
  return `${result?.editions?.length ?? 'n/a'} editions`
})
console.log('done')
process.exit(0)
