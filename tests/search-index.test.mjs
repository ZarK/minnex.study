import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { LibraryStore } from '../server/library-store.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { entityDetail, legacyReferenceKey, noteSearchText, titleKey } from '../server/search/library-documents.mjs'
import { parseQuery } from '../server/search/query-parser.mjs'
import { SCORE, SearchIndex } from '../server/search/search-index.mjs'
import { mergePassageMatches, SearchService, titleTiersFor } from '../server/search/search-service.mjs'
import { tokenize } from '../server/search/tokenize.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): feed hand-built documents/queries straight
// to tokenize/parseQuery/SearchIndex, independent of installed/authentic data.
// ---------------------------------------------------------------------------

function syntheticCorpusDocs() {
  return [
    { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', displayAddress: '1', book: 'A', text: 'The quick brown fox jumps over the lazy hill', sortKey: [0, 1, 0] },
    { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:2', displayAddress: '2', book: 'A', text: 'A lazy dog sleeps in the sun', sortKey: [0, 2, 0] },
    { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:3', displayAddress: '3', book: 'A', text: 'The fox and the hound became friends', sortKey: [0, 3, 0] },
  ]
}

function syntheticLibraryDocs() {
  return [
    { kind: 'note', noteId: 'n1', title: 'My Note', text: 'A note about the lazy dog and friendship', tags: ['friendship'], sortKey: [3, 'n1'] },
  ]
}

test('refreshInstalledCorpora eagerly replaces searchable reading content without changing the library epoch', async () => {
  let sourceVersion = 'v1'
  let text = 'oldfjord'
  const corpusService = {
    async installedEditionVersionKey() { return sourceVersion },
    async listCorpora() {
      return [{ id: 'demo', label: 'Jómsvíkinga Saga', editions: [{ id: 'demo-edition', label: 'Old Norse', installed: true }] }]
    },
    async readAllUnits() {
      return [{ address: 'demo:1', displayAddress: '1', book: 'Stories', text: `${text} near Jómsvíkinga harbour` }]
    },
    async listEntities() { return [] },
    addressSortKey() { return [1] },
    async resolve() { return { ok: false, reason: 'unparseable' } },
  }
  const service = new SearchService(corpusService, { listLists: async () => [] })

  await service.refreshInstalledCorpora()
  assert.equal((await service.search({ q: 'oldfjord' })).total, 1)
  assert.equal((await service.search({ q: 'Jomsvikinga' })).total, 1, 'words are searchable without exact accents')
  const firstStatus = await service.status()
  assert.equal(firstStatus.indexStatus, 'ready')
  assert.equal(firstStatus.libraryEpoch, 0)

  sourceVersion = 'v2'
  text = 'newharbour'
  await service.refreshInstalledCorpora()
  assert.equal((await service.search({ q: 'oldfjord' })).total, 0)
  assert.equal((await service.search({ q: 'newharbour' })).total, 1)
  const refreshedStatus = await service.status()
  assert.equal(refreshedStatus.indexStatus, 'ready')
  assert.equal(refreshedStatus.libraryEpoch, 0)
})

test('concurrent corpus refreshes coalesce when the completed build already contains the current installed versions', async () => {
  let releaseRead
  let announceRead
  const readStarted = new Promise((resolve) => { announceRead = resolve })
  const continueRead = new Promise((resolve) => { releaseRead = resolve })
  let readCount = 0
  const corpusService = {
    async installedEditionVersionKey() { return 'same-installed-version' },
    async listCorpora() {
      return [{ id: 'demo', label: 'Demo', editions: [{ id: 'demo-edition', label: 'Edition', installed: true }] }]
    },
    async readAllUnits() {
      readCount += 1
      if (readCount === 1) {
        announceRead()
        await continueRead
      }
      return [{ address: 'demo:1', displayAddress: '1', book: 'Stories', text: 'fjord' }]
    },
    async listEntities() { return [] },
    addressSortKey() { return [1] },
  }
  const service = new SearchService(corpusService, { listLists: async () => [] })

  const firstRefresh = service.refreshInstalledCorpora()
  await readStarted
  const secondRefresh = service.refreshInstalledCorpora()
  releaseRead()
  await Promise.all([firstRefresh, secondRefresh])

  assert.equal(readCount, 1, 'the same installed-version fingerprint is indexed only once')
  await service.refreshInstalledCorpora()
  assert.equal(readCount, 1, 'a later lifecycle callback for the same active files also reuses the index')
  assert.equal((await service.search({ q: 'fjord' })).total, 1)
})

test('an edition version that changes during document collection is recollected before tokenization', async () => {
  let sourceVersion = 'v1'
  let sourceText = 'obsoletefjord'
  let releaseRead
  let announceRead
  const readStarted = new Promise((resolve) => { announceRead = resolve })
  const continueRead = new Promise((resolve) => { releaseRead = resolve })
  let readCount = 0
  const corpusService = {
    async installedEditionVersionKey() { return sourceVersion },
    async listCorpora() {
      return [{ id: 'demo', label: 'Demo', editions: [{ id: 'demo-edition', label: 'Edition', installed: true }] }]
    },
    async readAllUnits() {
      readCount += 1
      const capturedText = sourceText
      if (readCount === 1) {
        announceRead()
        await continueRead
      }
      return [{ address: 'demo:1', displayAddress: '1', book: 'Stories', text: capturedText }]
    },
    async listEntities() { return [] },
    addressSortKey() { return [1] },
  }
  const service = new SearchService(corpusService, { listLists: async () => [] })

  const firstRefresh = service.refreshInstalledCorpora()
  await readStarted
  sourceVersion = 'v2'
  sourceText = 'currentharbour'
  const secondRefresh = service.refreshInstalledCorpora()
  releaseRead()
  await Promise.all([firstRefresh, secondRefresh])

  assert.equal(readCount, 2, 'the obsolete collected generation is discarded before it is indexed')
  assert.equal((await service.search({ q: 'obsoletefjord' })).total, 0)
  assert.equal((await service.search({ q: 'currentharbour' })).total, 1)
})

test('updating only a book names pack skips passage text rebuild while refreshing entity search', async () => {
  let namesVersion = '2026-12-15'
  let namesSha = '1'.repeat(64)
  let entityLabel = 'OldNameForm'
  let readAllUnitsCalls = 0
  const textSha = 'a'.repeat(64)
  const manifestFor = (resourceId) => {
    if (resourceId !== 'egils-saga') return null
    return {
      sourceVersion: `EPUB file as read on 2026-12-14, names ${namesVersion}`,
      validation: {
        integrity: [
          { assetId: 'epub', bytes: 1234, sha256: textSha },
          { assetId: 'names', bytes: 567, sha256: namesSha },
        ],
      },
    }
  }
  const fakeStore = {
    async getResource(resourceId) {
      return resourceId === 'egils-saga'
        ? { state: { activeVersion: `EPUB file as read on 2026-12-14, names ${namesVersion}` } }
        : { state: { activeVersion: null } }
    },
    async readActiveManifest(resourceId) {
      return manifestFor(resourceId)
    },
  }
  const corpusService = new CorpusService(fakeStore)
  // Override readAllUnits so this unit test runs without needing an installed EPUB on disk.
  corpusService.readAllUnits = async () => {
    readAllUnitsCalls += 1
    return [{
      address: 'historical-literature:prose:egils-saga/c1/u1',
      displayAddress: 'Chapter 1, paragraph 1',
      book: 'c1',
      text: 'There was a man named Ulf, son of Bjalf.',
    }]
  }
  const graphService = {
    async listEntities(corpusId, { offset = 0 } = {}) {
      if (corpusId !== 'historical-literature' || offset > 0) return { entities: [], total: 0, truncated: false }
      return {
        entities: [{ id: 'egils-saga:person:egil', workId: 'egils-saga', kind: 'person', label: entityLabel, anchor: 'Chapter 1' }],
        total: 1,
        truncated: false,
      }
    },
    async entityPassages() { return { counts: { references: 5 } } },
  }
  const searchService = new SearchService(corpusService, { listLists: async () => [] }, null, graphService)

  const keyBefore = await corpusService.installedTextVersionKey()
  const fullKeyBefore = await corpusService.installedEditionVersionKey()
  await searchService.refreshInstalledCorpora()
  const firstSearch = await searchService.search({ q: 'OldNameForm' })
  assert.equal(readAllUnitsCalls, 1)
  assert.equal(firstSearch.results.some((r) => r.kind === 'entity' && r.title === 'OldNameForm'), true)

  // Upgrade ONLY the names pack: names 2026-12-15 -> names 2026-12-27; text EPUB sha256 unchanged.
  namesVersion = '2026-12-27'
  namesSha = '2'.repeat(64)
  entityLabel = 'UpdatedNameForm'

  const keyAfter = await corpusService.installedTextVersionKey()
  const fullKeyAfter = await corpusService.installedEditionVersionKey()
  assert.equal(keyAfter, keyBefore, 'text version key ignores names-pack-only upgrades')
  assert.notEqual(fullKeyAfter, fullKeyBefore, 'full edition version key still reflects names version change')

  await searchService.refreshInstalledCorpora()
  assert.equal(readAllUnitsCalls, 1, 'names-pack-only update must NOT trigger a passage text rebuild')
  assert.equal(searchService.entityFingerprint, null, 'names-pack update invalidates entity fingerprint')

  const secondSearch = await searchService.search({ q: 'UpdatedNameForm' })
  assert.equal(readAllUnitsCalls, 1, 'subsequent search also keeps passage index warm')
  assert.equal(secondSearch.results.some((r) => r.kind === 'entity' && r.title === 'UpdatedNameForm'), true, 'entity search picks up updated names pack immediately')
})

test('GET /api/corpora/bible/passage remains responsive (<500ms) while a large search index build runs', async (context) => {
  const unitCount = 12_000
  const proseUnits = Array.from({ length: unitCount }, (_, index) => ({
    address: `demo:u${index + 1}`,
    displayAddress: `Unit ${index + 1}`,
    book: 'B1',
    text: `Paragraph ${index + 1} recounts journeys through ancient coastal towns, kings, rivers, harbours, and chronicles across many generations.`,
  }))
  const corpusService = {
    async installedTextVersionKey() { return 'demo:demo-ed:text:v1' },
    async installedEditionVersionKey() { return 'demo:demo-ed:v1' },
    async listCorpora() {
      return [{ id: 'demo', label: 'Demo Chronicle', editions: [{ id: 'demo-ed', label: 'Demo Edition', installed: true }] }]
    },
    async readAllUnits() { return proseUnits },
    async listEntities() { return [] },
    addressSortKey(_corpusId, address) { return [Number(address.split(':u')[1] ?? 0)] },
    async passage() {
      return {
        corpusId: 'bible',
        workId: 'bible',
        address: 'bible:osis:GEN.1',
        displayAddress: 'Genesis 1',
        editions: [{ editionId: 'web-updated', units: [{ address: 'bible:osis:GEN.1.1', displayAddress: '1', text: 'In the beginning, God created the heavens and the earth.' }] }],
      }
    },
  }
  const searchService = new SearchService(corpusService, { listLists: async () => [] })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/api/corpora/bible/passage') {
      const payload = await corpusService.passage('bible', ['web-updated'], 'bible:osis:GEN.1')
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  context.after(() => new Promise((resolve) => server.close(resolve)))
  const { port } = server.address()

  const buildPromise = searchService.refreshInstalledCorpora()
  const latenciesMs = []
  let finished = false
  buildPromise.finally(() => { finished = true })

  // Hammer GET /api/corpora/bible/passage repeatedly while the 12,000-unit index builds.
  while (!finished || latenciesMs.length < 3) {
    const started = performance.now()
    const response = await fetch(`http://127.0.0.1:${port}/api/corpora/bible/passage?editions=web-updated&address=bible:osis:GEN.1`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.address, 'bible:osis:GEN.1')
    latenciesMs.push(performance.now() - started)
    if (latenciesMs.length >= 25 && finished) break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await buildPromise

  const maxLatencyMs = Math.max(...latenciesMs)
  assert.ok(maxLatencyMs < 500, `Expected every Bible passage request <500ms during search indexing, got max ${maxLatencyMs.toFixed(1)}ms`)
})

test('tokenize lowercases, keeps NFC snippet offsets, accent-folds search keys, and is Greek-aware', () => {
  assert.deepEqual(tokenize('Hello, World! 123').map((entry) => entry.token), ['hello', 'world', '123'])
  assert.deepEqual(tokenize('ABC-def_ghi').map((entry) => entry.token), ['abc', 'def', 'ghi'])

  // NFC: a precomposed accented character and its NFD (base + combining accent) form
  // must tokenize identically. Built from explicit code points (rather than a literal
  // accented character in this source file) so the two forms are unambiguously distinct.
  const precomposed = `caf${String.fromCharCode(0xe9)}` // "café", precomposed U+00E9
  const decomposed = `cafe${String.fromCharCode(0x0301)}` // "cafe" + combining acute accent U+0301
  assert.notEqual(precomposed, decomposed, 'the two source strings must actually differ at the code-unit level')
  assert.deepEqual(tokenize(precomposed).map((entry) => entry.token), tokenize(decomposed).map((entry) => entry.token))
  assert.equal(tokenize(precomposed)[0].token, 'cafe')
  assert.equal(tokenize('Jómsvíkinga')[0].token, 'jomsvikinga')
  assert.deepEqual(
    tokenize('Øgmund Ægir Þingvellir Guðrún').map((entry) => entry.token),
    ['ogmund', 'aegir', 'thingvellir', 'gudrun'],
  )

  // Greek letters (Odyssey text/entity labels) pass through like any other letters -- built
  // from code points rather than literal Greek text for the same byte-exactness reason.
  const greekWord = String.fromCharCode(0x39f, 0x3b4, 0x3c5, 0x3c3, 0x3c3, 0x3b5, 0x3cd, 0x3c2) // "Ὀδυσσεύς" (letters only, no diacritic-only forms)
  assert.equal(tokenize(`${greekWord}, epithet`).length, 2)

  assert.deepEqual(tokenize(''), [])
  assert.deepEqual(tokenize(null), [])
})

test('tokenize positions are sequential and start/length are accurate character offsets', () => {
  const text = 'one two three'
  const tokens = tokenize(text)
  assert.deepEqual(tokens.map((entry) => entry.position), [0, 1, 2])
  for (const entry of tokens) assert.equal(text.slice(entry.start, entry.start + entry.length), entry.token)
})

test('SearchIndex keeps each token in one compact numeric posting bucket while returning occurrences inside the snippet', () => {
  const index = new SearchIndex()
  index.build({
    corpusDocs: [{ kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', text: 'fox fox', sortKey: [0] }],
  })

  assert.deepEqual(index.postings.get('fox'), {
    documentFrequency: 1,
    values: [0, 0, 0, 3, 0, 1, 4, 3],
  })
  const [result] = index.query({ tokens: ['fox'] }).results
  assert.equal(result.snippet, 'fox fox')
  assert.deepEqual(result.occurrences, [
    { start: 0, length: 3 },
    { start: 4, length: 3 },
  ])
})

test('SearchIndex.buildAsync produces the same deterministic results as the synchronous build', async () => {
  const syncIndex = new SearchIndex()
  const asyncIndex = new SearchIndex()
  const input = { corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() }

  syncIndex.build(input)
  await asyncIndex.buildAsync(input, { yieldEvery: 1 })

  assert.deepEqual(asyncIndex.documents, syncIndex.documents)
  assert.deepEqual(asyncIndex.postings, syncIndex.postings)
  assert.deepEqual(
    asyncIndex.query({ phrases: [['lazy', 'dog']], tokens: ['fox'], fields: {} }),
    syncIndex.query({ phrases: [['lazy', 'dog']], tokens: ['fox'], fields: {} }),
  )
})

test('parseQuery extracts quoted phrases, field:value restrictions, and leftover free-text tokens', async () => {
  const parsed = await parseQuery('"the lazy dog" book:JHN tag:grace hello world')
  assert.deepEqual(parsed.phrases, [['the', 'lazy', 'dog']])
  assert.deepEqual(parsed.fields, { book: 'JHN', tag: 'grace' })
  assert.deepEqual(parsed.tokens, ['hello', 'world'])
  // Every typed word in order, phrases included: what a name is compared against.
  assert.deepEqual(parsed.textTokens, ['the', 'lazy', 'dog', 'hello', 'world'])
  assert.equal(parsed.canonical, undefined)

  const notes = await parseQuery('folder:"Genesis class" edition:ASV Eden')
  assert.deepEqual(notes.fields, { folder: 'Genesis class', edition: 'ASV' })
  assert.deepEqual(notes.textTokens, ['eden'])

  // Study Lists are gone; `list:` is no longer a field and its words are searched as text.
  const list = await parseQuery('list:Saved')
  assert.deepEqual(list.fields, {})
  assert.deepEqual(list.tokens, ['list', 'saved'])
})

test('parseQuery resolves a canonical address via the injected resolveCanonical callback', async () => {
  const resolveCanonical = async (text) => (text === 'John 3:16' ? { corpusId: 'bible', address: 'bible:osis:JHN.3.16' } : null)
  const parsed = await parseQuery('John 3:16', { resolveCanonical })
  assert.deepEqual(parsed.canonical, { corpusId: 'bible', address: 'bible:osis:JHN.3.16' })
  assert.deepEqual(parsed.tokens, ['john', '3', '16'])

  const unresolved = await parseQuery('not a real address', { resolveCanonical })
  assert.equal(unresolved.canonical, undefined)
})

test('parseQuery merges a note: field value into the token stream so its search text still has to match', async () => {
  const parsed = await parseQuery('note:xenodochial')
  assert.equal(parsed.fields.note, 'xenodochial')
  assert.ok(parsed.tokens.includes('xenodochial'))
  assert.deepEqual(parsed.textTokens, ['xenodochial'])
})

test('SearchIndex.query: token search is a union across postings, ranked by how many query tokens each doc contains', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })

  const result = index.query({ phrases: [], tokens: ['lazy', 'dog'], fields: {} }, {}, { offset: 0, limit: 10 })

  const addresses = result.results.map((entry) => entry.address ?? entry.noteId)
  assert.deepEqual(new Set(addresses), new Set(['demo:1', 'demo:2', 'n1']))

  // demo:2 and the note contain BOTH "lazy" and "dog"; demo:1 contains only "lazy" -- the
  // both-token docs must outrank the single-token one (lower score = better).
  const both = result.results.find((entry) => entry.address === 'demo:2')
  const partial = result.results.find((entry) => entry.address === 'demo:1')
  assert.ok(both.score < partial.score)
})

test('SearchIndex.match reports how many query words each document holds, without building snippets', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs() })
  const matches = index.match({ tokens: ['lazy', 'dog', 'lazy'] })
  const byAddress = new Map(matches.map((match) => [index.documents[match.docId].address, match]))
  assert.deepEqual(byAddress.get('demo:2'), { docId: 1, bucket: SCORE.ALL_TOKENS, matchedTokens: 2, tokenCount: 2, occurrenceCount: 2 })
  assert.deepEqual(byAddress.get('demo:1'), { docId: 0, bucket: SCORE.PARTIAL, matchedTokens: 1, tokenCount: 2, occurrenceCount: 1 })
  assert.equal(byAddress.has('demo:3'), false)

  const restricted = index.match({ tokens: ['fox'] }, { accept: (doc) => doc.address !== 'demo:1' })
  assert.deepEqual(restricted.map((match) => index.documents[match.docId].address), ['demo:3'])
})

test('SearchIndex.match: with partialRequires, a document holding only the common words of a query is not a match', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs() })
  const addresses = (matches) => matches.map((match) => index.documents[match.docId].address).sort()

  // "the" is in every document; "hound" in one.
  assert.deepEqual(addresses(index.match({ tokens: ['the', 'hound'] })), ['demo:1', 'demo:2', 'demo:3'])
  const selective = index.match({ tokens: ['the', 'hound'] }, { partialRequires: new Set(['hound']) })
  assert.deepEqual(addresses(selective), ['demo:3'])
  assert.equal(selective[0].matchedTokens, 2)

  // When every word is common, only documents holding all of them match.
  const allCommon = index.match({ tokens: ['the', 'fox'] }, { partialRequires: new Set() })
  assert.deepEqual(addresses(allCommon), ['demo:1', 'demo:3'])
  assert.ok(allCommon.every((match) => match.bucket <= SCORE.ALL_TOKENS && match.matchedTokens === 2))
})

test('SearchIndex.match: unquoted words standing together in the typed order rank as the exact phrase', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs() })
  const bucketOf = (matches, address) => matches.find((match) => index.documents[match.docId].address === address)?.bucket

  // "The quick brown fox" holds "brown fox"; "The fox and the hound" holds both words apart.
  const adjacent = index.match({ tokens: ['brown', 'fox'] })
  assert.equal(bucketOf(adjacent, 'demo:1'), SCORE.EXACT_PHRASE)
  assert.equal(bucketOf(adjacent, 'demo:3'), SCORE.PARTIAL)

  const apart = index.match({ tokens: ['fox', 'hound'] })
  assert.equal(bucketOf(apart, 'demo:3'), SCORE.ALL_TOKENS, 'both words, but not side by side')
  const reversed = index.match({ tokens: ['fox', 'brown'] })
  assert.equal(bucketOf(reversed, 'demo:1'), SCORE.ALL_TOKENS, 'the typed order matters')
})

test('SearchIndex.query: phrase-query results are a subset of the equivalent plain-token query results', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })

  // A real parseQuery() output never duplicates a quoted phrase's words into `tokens` too
  // (see query-parser.mjs) -- a pure `"lazy dog"` query parses to phrases-only, tokens: [].
  const phraseResult = index.query({ phrases: [['lazy', 'dog']], tokens: [], fields: {} }, {}, { limit: 10 })
  const tokenResult = index.query({ phrases: [], tokens: ['lazy', 'dog'], fields: {} }, {}, { limit: 10 })

  assert.ok(phraseResult.total > 0)
  const tokenDocIds = new Set(tokenResult.results.map((entry) => entry.docId))
  for (const entry of phraseResult.results) assert.ok(tokenDocIds.has(entry.docId), `docId ${entry.docId} should also be a plain-token match`)
  assert.ok(phraseResult.results.every((entry) => entry.score === 1), 'every exact-phrase match should be the best score bucket')
})

test('SearchIndex.build is deterministic: two independent builds of the same input produce identical documents and query results', () => {
  const indexA = new SearchIndex()
  const indexB = new SearchIndex()
  indexA.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })
  indexB.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })

  assert.deepEqual(indexA.documents, indexB.documents)
  assert.deepEqual(Array.from(indexA.postings.keys()).sort(), Array.from(indexB.postings.keys()).sort())

  const parsed = { phrases: [], tokens: ['fox'], fields: {} }
  assert.deepEqual(indexA.query(parsed, {}, {}), indexB.query(parsed, {}, {}))
})

test('SearchIndex.query: field-aware restriction (book, tag) narrows candidates before token scoring', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })

  const byBook = index.query({ phrases: [], tokens: [], fields: { book: 'A' } }, {}, { limit: 10 })
  assert.equal(byBook.total, 3)
  assert.ok(byBook.results.every((entry) => entry.kind === 'address'))

  const byTag = index.query({ phrases: [], tokens: [], fields: { tag: 'friendship' } }, {}, { limit: 10 })
  assert.equal(byTag.total, 1)
  assert.equal(byTag.results[0].noteId, 'n1')

  const byMissingTag = index.query({ phrases: [], tokens: [], fields: { tag: 'nonexistent' } }, {}, { limit: 10 })
  assert.equal(byMissingTag.total, 0)
})

test('SearchIndex.query: a canonical address hit ranks first and pulls in neighboring context docs', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: syntheticLibraryDocs() })

  const result = index.query({ phrases: [], tokens: [], fields: {}, canonical: { corpusId: 'demo', address: 'demo:2' } }, {}, { limit: 10 })
  assert.equal(result.results[0].address, 'demo:2')
  assert.equal(result.results[0].score, 0)

  const addresses = result.results.map((entry) => entry.address)
  assert.ok(addresses.includes('demo:1'), 'the preceding address should appear as context')
  assert.ok(addresses.includes('demo:3'), 'the following address should appear as context')
})

test('SearchIndex.excerpt cuts whole words from the text around the first match, never from the title', () => {
  const index = new SearchIndex()
  const text = 'D’Artagnan relates that on his first visit to M. de Tréville, captain of the king’s Musketeers, he met in the antechamber three young men serving in the illustrious corps into which he was soliciting the honor of being received, bearing the names of Athos, Porthos, and Aramis.'
  index.build({ libraryDocs: [{ kind: 'note', noteId: 'n', title: 'Tréville and the musketeers', text, sortKey: [0] }] })

  const { snippet, occurrences } = index.excerpt(0, { tokens: ['treville'] })
  assert.ok(snippet.startsWith('D’Artagnan relates'), 'a match near the start shows the opening without an ellipsis')
  assert.ok(snippet.endsWith('…'))
  assert.equal(occurrences.length, 1, 'the title’s own "Tréville" is not part of the snippet')
  assert.equal(snippet.slice(occurrences[0].start, occurrences[0].start + occurrences[0].length), 'Tréville')

  const late = index.excerpt(0, { tokens: ['aramis'] })
  assert.ok(late.snippet.startsWith('…'))
  const firstWord = late.snippet.slice(1).split(/\s/u)[0]
  assert.ok(text.split(/\s/u).includes(firstWord), `the window starts on a whole word, not "${firstWord}"`)
  assert.equal(late.snippet.slice(late.occurrences[0].start, late.occurrences[0].start + late.occurrences[0].length), 'Aramis')

  const opening = index.excerpt(0, { tokens: [] })
  assert.deepEqual(opening.occurrences, [])
  assert.ok(opening.snippet.startsWith('D’Artagnan relates'))
})

test('SearchIndex.query: token matches carry occurrences inside a snippet drawn from the stored text', () => {
  const index = new SearchIndex()
  index.build({ corpusDocs: syntheticCorpusDocs(), libraryDocs: [] })

  const result = index.query({ phrases: [], tokens: ['fox'], fields: {} }, {}, { limit: 10 })
  assert.ok(result.results.length > 0)
  for (const entry of result.results) {
    assert.ok(entry.occurrences.length > 0)
    for (const occurrence of entry.occurrences) {
      assert.equal(entry.snippet.slice(occurrence.start, occurrence.start + occurrence.length).toLowerCase(), 'fox')
    }
  }
})

test('mergePassageMatches makes one passage of every edition that matched, keeping the best band and the fullest edition', () => {
  const documents = [
    { docId: 0, corpusId: 'bible', editionId: 'web', address: 'bible:osis:GEN.2.10', sortKey: [0, 0, 2, 10, 0] },
    { docId: 1, corpusId: 'bible', editionId: 'asv', address: 'bible:osis:GEN.2.10', sortKey: [0, 0, 2, 10, 1] },
    { docId: 2, corpusId: 'bible', editionId: 'web', address: 'bible:osis:GEN.2.8', sortKey: [0, 0, 2, 8, 0] },
  ]
  const passages = mergePassageMatches([
    { docId: 1, bucket: SCORE.ALL_TOKENS, matchedTokens: 1, tokenCount: 1, occurrenceCount: 3 },
    { docId: 0, bucket: SCORE.ALL_TOKENS, matchedTokens: 1, tokenCount: 1, occurrenceCount: 2 },
    { docId: 2, bucket: SCORE.PARTIAL, matchedTokens: 1, tokenCount: 2, occurrenceCount: 1 },
  ], documents)

  assert.equal(passages.length, 2)
  const river = passages.find((passage) => passage.preferredDocId === 1)
  assert.deepEqual(river.editionIds, ['web', 'asv'], 'editions in the book’s edition order')
  assert.equal(river.bucket, SCORE.ALL_TOKENS)
  const garden = passages.find((passage) => passage.preferredDocId === 2)
  assert.equal(garden.bucket, SCORE.PARTIAL)
  assert.ok(river.rank[1] < garden.rank[1], 'a passage with every word ranks above one with some')
})

test('titleTiersFor: exact names, names that begin with the words, then names that hold them', () => {
  const documents = [
    { docId: 0, titleKeys: [titleKey('Eden')] },
    { docId: 1, titleKeys: [titleKey('Rivers of Eden')] },
    { docId: 2, titleKeys: [titleKey('Garden of Eden')] },
    { docId: 3, titleKeys: [titleKey('Thebes')] },
    { docId: 4, titleKeys: [titleKey('Abraham'), titleKey('Abram')] },
  ]
  const accept = () => true
  assert.deepEqual(Array.from(titleTiersFor(documents, ['eden'], accept)), [[0, 0], [1, 2], [2, 2]])
  assert.deepEqual(Array.from(titleTiersFor(documents, ['garden'], accept)), [[2, 1]])
  assert.deepEqual(Array.from(titleTiersFor(documents, ['the'], accept)), [], '"the" is not the start of "Thebes"')
  assert.deepEqual(Array.from(titleTiersFor(documents, ['abram'], accept)), [[4, 0]], 'another name counts like the main one')
})

test('noteSearchText reads a note the way the reader sees it', () => {
  const markdown = [
    '# Rivers of Eden',
    '',
    'The third river is the Hiddekel. See [Genesis 2:14](memex:reference/bible/bible%3Aosis%3AGEN.2.14/bible%3Aosis%3AGEN.2.14)  and compare [Euphrates](memex:entity/bible%3Atipnr%3AEuphrates%40Gen.2.14-Rev) .',
    '',
    '- [Daniel 10:4](memex:reference/bible/bible%3Aosis%3ADAN.10.4/bible%3Aosis%3ADAN.10.4)',
    '> <mark data-highlighter="01K8Z6Q4M1X2Y3Z4A5B6C7D8E9">by the great river</mark>',
    '2 Kings 19:12 names Eden \\[\\[ among the nations, **with emphasis**.',
  ].join('\n')
  assert.equal(
    noteSearchText(markdown),
    'Rivers of Eden The third river is the Hiddekel. See Genesis 2:14 and compare Euphrates . Daniel 10:4 by the great river 2 Kings 19:12 names Eden [[ among the nations, with emphasis.',
  )
  assert.equal(noteSearchText(''), '')
})

test('legacyReferenceKey mirrors the per-verse Reading note file name', () => {
  assert.equal(legacyReferenceKey('bible:osis:GEN.2.14'), 'bible-osis-gen.2.14')
  assert.equal(legacyReferenceKey('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1'), 'odyssey-cts-urn-cts-greeklit-tlg0012.tlg002-1.1')
  assert.equal(legacyReferenceKey(''), null)
  const long = `bible:osis:${'A'.repeat(200)}`
  assert.equal(legacyReferenceKey(long).length, 120)
})

test('entityDetail names the kind and how many passages mention it', () => {
  assert.equal(entityDetail('place', 13), 'Place · 13 passages')
  assert.equal(entityDetail('person', 1), 'Person · 1 passage')
  assert.equal(entityDetail('person', 1629), 'Person · 1,629 passages')
  assert.equal(entityDetail('group', null), 'Group')
  assert.equal(entityDetail('unknown-kind'), 'Name')
})

// ---------------------------------------------------------------------------
// Authentic-gated tests: exercise SearchService end-to-end against the real
// installed Bible and Odyssey resources plus a real (temporary) LibraryStore.
// ---------------------------------------------------------------------------

const temporaryRoots = []
after(async () => {
  await Promise.all(temporaryRoots.map((root) => rm(root, { recursive: true, force: true })))
})

async function freshLibraryStore() {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-search-index-test-'))
  temporaryRoots.push(root)
  const store = new LibraryStore(join(root, 'library'))
  await store.initialize()
  return store
}

let cachedCorpusService = null
async function authenticCorpusService() {
  if (!cachedCorpusService) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Authentic search-index tests must not use the network.') },
    })
    await store.initialize()
    cachedCorpusService = new CorpusService(store)
  }
  return cachedCorpusService
}

// Built once and reused by the read-only assertions below (findability, phrase-subset,
// book-field): a full rebuild walks every verse/line of every installed edition, so sharing
// one already-built service keeps the suite's total runtime reasonable without weakening any
// single assertion (nothing here mutates the index).
let cachedSharedService = null
async function sharedSearchService() {
  if (!cachedSharedService) {
    const corpusService = await authenticCorpusService()
    const libraryStore = await freshLibraryStore()
    cachedSharedService = new SearchService(corpusService, libraryStore)
    await cachedSharedService.rebuild()
  }
  return cachedSharedService
}

/** The longest token in `text` (a length-based heuristic for "distinctive enough to search by"). */
function pickDistinctiveToken(text) {
  const candidates = tokenize(text).map((entry) => entry.token).filter((token) => token.length >= 4)
  if (candidates.length === 0) return null
  return candidates.reduce((longest, token) => (token.length > longest.length ? token : longest))
}

// Pages through a search until `found` holds for a result (or the list ends).
async function searchUntil(service, request, found) {
  for (let offset = 0; ; offset += 500) {
    const page = await service.search({ ...request, offset, limit: 500 })
    if (page.results.some(found)) return true
    if (offset + 500 >= page.total) return false
  }
}

test(
  'every installed edition: the first, an interior, and the final address are each findable by canonical address and by a distinctive token from their own text',
  { skip: !authenticRoot, timeout: 180_000 },
  async () => {
    const service = await sharedSearchService()
    const corpusService = await authenticCorpusService()
    const corpora = await corpusService.listCorpora()

    for (const corpus of corpora) {
      for (const edition of corpus.editions.filter((candidate) => candidate.installed)) {
        const units = await corpusService.readAllUnits(corpus.id, edition.id)
        assert.ok(units.length > 0, `${edition.id} has no reading units`)

        const checkpoints = [units[0], units[Math.floor(units.length / 2)], units[units.length - 1]]
        for (const unit of checkpoints) {
          const isUnit = (result) => result.address === unit.address && result.editionId === edition.id
          assert.ok(
            await searchUntil(service, { q: `address:${unit.address}`, edition: edition.id }, isUnit),
            `${edition.id} ${unit.address} should be findable by its canonical address`,
          )

          const token = pickDistinctiveToken(unit.text)
          if (!token) continue // a legitimately empty/short reading unit has no distinctive token to search by
          assert.ok(
            await searchUntil(service, { q: token, edition: edition.id, kind: 'passages' }, isUnit),
            `${edition.id} ${unit.address} should be findable by the token "${token}" from its own text`,
          )
        }
      }
    }
  },
)

test('search results are deterministic: two independently built indexes report identical counts for a shared token', { skip: !authenticRoot, timeout: 180_000 }, async () => {
  const corpusService = await authenticCorpusService()

  const serviceA = new SearchService(corpusService, await freshLibraryStore())
  const serviceB = new SearchService(corpusService, await freshLibraryStore())
  await serviceA.rebuild()
  await serviceB.rebuild()

  const resultA = await serviceA.search({ q: 'god', limit: 1 })
  const resultB = await serviceB.search({ q: 'god', limit: 1 })
  assert.ok(resultA.total > 0)
  assert.equal(resultA.total, resultB.total)
  assert.deepEqual(resultA.counts, resultB.counts)
  assert.deepEqual(resultA.results, resultB.results)

  const statusA = await serviceA.status()
  const statusB = await serviceB.status()
  assert.equal(statusA.documentCount, statusB.documentCount)
  assert.deepEqual(statusA.corpusCoverage.sort(byCorpusEdition), statusB.corpusCoverage.sort(byCorpusEdition))
})

test('phrase query results are a subset of the equivalent plain-token query results across the full installed corpus', { skip: !authenticRoot, timeout: 60_000 }, async () => {
  const service = await sharedSearchService()

  const phraseResult = await service.search({ q: '"beginning god created"', limit: 500 })
  const tokenResult = await service.search({ q: 'beginning god created', limit: 500 })

  assert.ok(phraseResult.total > 0, 'the phrase should match at least Genesis 1:1')
  assert.ok(tokenResult.total >= phraseResult.total)

  const tokenMatchKeys = new Set(tokenResult.results.map((result) => result.key))
  for (const result of phraseResult.results) {
    assert.ok(tokenMatchKeys.has(result.key), 'every phrase match must also be a plain-token match')
  }
})

test('one result per passage: Genesis 1:1 is one result listing every installed Bible edition it was found in', { skip: !authenticRoot, timeout: 60_000 }, async () => {
  const service = await sharedSearchService()
  const corpusService = await authenticCorpusService()
  const bible = (await corpusService.listCorpora()).find((corpus) => corpus.id === 'bible')
  const installed = bible?.editions.filter((edition) => edition.installed).map((edition) => edition.id) ?? []
  if (installed.length < 2) return

  const result = await service.search({ q: '"in the beginning"', kind: 'passages', limit: 50 })
  const genesis = result.results.filter((entry) => entry.address === 'bible:osis:GEN.1.1')
  assert.equal(genesis.length, 1)
  assert.ok(genesis[0].editions.length >= 2)
  assert.ok(genesis[0].editions.every((edition) => installed.includes(edition)))
})

test('field-aware search: book:JHN restricts Bible results to the Gospel of John', { skip: !authenticRoot, timeout: 60_000 }, async () => {
  const service = await sharedSearchService()

  const result = await service.search({ q: 'book:JHN', limit: 500 })
  assert.ok(result.total > 500, 'John has hundreds of verses')
  for (const item of result.results) {
    assert.equal(item.book, 'JHN')
    assert.equal(item.corpusId, 'bible')
    assert.equal(item.kind, 'passage')
  }

  const unrelated = await service.search({ q: 'book:JHN', edition: 'web-updated', limit: 500 })
  assert.ok(unrelated.results.every((item) => item.editionId === 'web-updated'))
})

test('a per-verse Reading note saved before Notes is found by its words, titled by its verse, and opens it', { skip: !authenticRoot, timeout: 180_000 }, async () => {
  const corpusService = await authenticCorpusService()
  const libraryStore = await freshLibraryStore()
  const service = new SearchService(corpusService, libraryStore)
  await libraryStore.saveReferenceNote('bible:osis:GEN.1.1', 'A standalone reference note about primordial waters and creation.')
  await service.rebuild()

  const response = await service.search({ q: 'primordial' })
  const note = response.results.find((result) => result.kind === 'note')
  assert.ok(note, 'the Reading note is found by its words')
  assert.equal(note.title, 'Genesis 1:1')
  assert.equal(note.address, 'bible:osis:GEN.1.1')
  assert.equal(note.corpusId, 'bible')
  assert.equal(note.readingNote, true)
})

function byCorpusEdition(left, right) {
  const leftKey = `${left.corpusId}:${left.editionId}`
  const rightKey = `${right.corpusId}:${right.editionId}`
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
}
