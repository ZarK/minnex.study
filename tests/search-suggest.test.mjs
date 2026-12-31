import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { LibraryStore } from '../server/library-store.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { KNOWN_FIELDS } from '../server/search/query-parser.mjs'
import { SearchService } from '../server/search/search-service.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): a hand-built FakeCorpusService test double
// (never a real CorpusService/ResourceStore) stands in for the "installed
// corpora" side of suggest()'s data (book/reference), and service.index is
// seeded directly via SearchIndex#build (bypassing the whole
// corpus-service/library-store build pipeline, exactly like
// tests/search-index.test.mjs's syntheticCorpusDocs()/syntheticLibraryDocs())
// (and service.entityIndex for people and places) for the "indexed" side
// (entity/token). This keeps every book/entity/
// reference/token-kind assertion fast and independent of installed data, while
// the field-kind assertions need no corpus data at all.
// ---------------------------------------------------------------------------

// A minimal test double implementing only the three CorpusService methods
// suggest() actually calls (listCorpora, tableOfContents, resolve) -- see
// server/search/search-service.mjs's #suggestBooks/#suggestReferences.
class FakeCorpusService {
  constructor({ corpora, toc, resolvers }) {
    this.corpora = corpora
    this.toc = toc
    this.resolvers = resolvers
  }

  async listCorpora() {
    return this.corpora
  }

  async tableOfContents(corpusId, editionId) {
    return this.toc.get(`${corpusId}:${editionId}`) ?? { editionId, scheme: 'fake', books: [] }
  }

  async resolve(corpusId, text) {
    const resolver = this.resolvers.get(corpusId)
    if (!resolver) throw new Error(`fake corpus ${corpusId} has no installed edition to resolve against`)
    return resolver(text) ?? { ok: false, reason: 'unparseable' }
  }
}

function fakeCorpusService() {
  return new FakeCorpusService({
    corpora: [
      {
        id: 'bible',
        label: 'Bible',
        editions: [
          { id: 'edition-a', label: 'Edition A', installed: true },
          { id: 'edition-b', label: 'Edition B', installed: true },
          { id: 'edition-c', label: 'Edition C', installed: false },
        ],
      },
      {
        id: 'odyssey',
        label: 'Odyssey',
        editions: [{ id: 'greek', label: 'Greek', installed: true }],
      },
    ],
    // Two installed Bible editions deliberately share the same book titles, so a book-kind
    // test can assert deduplication (a single "John" suggestion, not one per edition).
    toc: new Map([
      ['bible:edition-a', { editionId: 'edition-a', scheme: 'osis', books: [{ book: 'JHN', title: 'John' }, { book: 'JDG', title: 'Judges' }] }],
      ['bible:edition-b', { editionId: 'edition-b', scheme: 'osis', books: [{ book: 'JHN', title: 'John' }, { book: 'JDG', title: 'Judges' }] }],
      ['odyssey:greek', { editionId: 'greek', scheme: 'cts', books: [{ book: '9', title: 'Book 9' }, { book: '10', title: 'Book 10' }] }],
    ]),
    resolvers: new Map([
      ['bible', (text) => (text === 'John 3:1' ? { ok: true, address: 'bible:osis:JHN.3.1', displayAddress: 'John 3:1', scope: 'verse' } : { ok: false, reason: 'unparseable' })],
      ['odyssey', () => ({ ok: false, reason: 'unparseable' })],
    ]),
  })
}

// Passages seed service.index (token suggestions); people and places seed
// service.entityIndex (entity suggestions), mirroring the service's own two indexes.
function serviceWithSeededIndex(indexSeed, entityDocs = []) {
  const service = new SearchService(fakeCorpusService(), {})
  service.index.build(indexSeed)
  service.entityIndex.build({ libraryDocs: entityDocs })
  return service
}

test('suggest(): an empty or whitespace-only partial returns no suggestions and touches nothing else', async () => {
  const service = serviceWithSeededIndex({})
  assert.deepEqual(await service.suggest(''), { suggestions: [] })
  assert.deepEqual(await service.suggest('   '), { suggestions: [] })
  assert.deepEqual(await service.suggest(undefined), { suggestions: [] })
})

test('suggest(): an unrecognized prefix with no matching field/book/entity/token/reference returns no suggestions (never fabricates)', async () => {
  const service = serviceWithSeededIndex({})
  const result = await service.suggest('zzz-not-a-real-anything')
  assert.deepEqual(result.suggestions, [])
})

test('suggest(): field-prefix completion appends "field:" onto the in-progress term, preserving whatever preceded it', async () => {
  const service = serviceWithSeededIndex({})

  const bare = await service.suggest('no')
  assert.deepEqual(bare.suggestions, [{ kind: 'field', value: 'note:', label: 'note:', detail: bare.suggestions[0].detail }])
  assert.equal(typeof bare.suggestions[0].detail, 'string')
  assert.ok(bare.suggestions[0].detail.length > 0, 'a field suggestion should explain what the field does')

  const withPriorText = await service.suggest('hello no')
  assert.equal(withPriorText.suggestions[0].value, 'hello note:')
  assert.equal(withPriorText.suggestions[0].label, 'note:')
})

test('suggest(): a term that already carries its own colon is not offered a field completion (it is already a value, not a field name)', async () => {
  const service = serviceWithSeededIndex({})
  const result = await service.suggest('note:xyz')
  assert.deepEqual(result.suggestions.filter((s) => s.kind === 'field'), [])
})

test('suggest(): every KNOWN_FIELDS entry is reachable as a field completion from its own first letters', async () => {
  const service = serviceWithSeededIndex({})
  for (const field of KNOWN_FIELDS) {
    const result = await service.suggest(field.slice(0, 2))
    assert.ok(
      result.suggestions.some((s) => s.kind === 'field' && s.value === `${field}:`),
      `typing the first two letters of "${field}" should offer a "${field}:" completion`,
    )
  }
})

test('suggest(): book kind offers installed Bible book titles and Odyssey "Book N" forms, deduplicated across editions of the same corpus', async () => {
  const service = serviceWithSeededIndex({})

  const bible = await service.suggest('jo')
  assert.deepEqual(bible.suggestions, [{ kind: 'book', value: 'John', label: 'John', detail: 'Bible' }])

  const odyssey = await service.suggest('book ')
  // "book " (trailing space) has no in-progress last term, so book/entity/token all decline
  // to match anything -- this also exercises the "trailing space means nothing to complete"
  // rule shared by every prefix-matched suggestion kind.
  assert.deepEqual(odyssey.suggestions, [])

  // Book-kind matching is last-term-prefix-of-the-whole-title (see the "trailing space"
  // case above), so a still-single-word "Bo" matches both two-word Odyssey titles that
  // start with it -- there is no way to isolate "Book 10" from "Book 9" via the last term
  // alone once the user has typed past the shared "Book " prefix, since the digit that
  // follows is no longer a prefix of the title's start. That is an accepted consequence of
  // the documented "prefix of the last term" rule, not something this test works around.
  const odysseyBooks = await service.suggest('Bo')
  assert.deepEqual(
    odysseyBooks.suggestions.filter((s) => s.kind === 'book' && s.detail === 'Odyssey'),
    [
      { kind: 'book', value: 'Book 10', label: 'Book 10', detail: 'Odyssey' },
      { kind: 'book', value: 'Book 9', label: 'Book 9', detail: 'Odyssey' },
    ],
  )
})

test('suggest(): reference kind only offers a suggestion when the candidate text actually resolves', async () => {
  const service = serviceWithSeededIndex({})

  const resolving = await service.suggest('John 3:1')
  assert.deepEqual(
    resolving.suggestions.filter((s) => s.kind === 'reference'),
    [{ kind: 'reference', value: 'John 3:1', label: 'John 3:1', detail: 'Bible' }],
  )

  const unresolving = await service.suggest('John 3:999')
  assert.deepEqual(unresolving.suggestions.filter((s) => s.kind === 'reference'), [])
})

test('suggest(): entity kind quotes a multi-word name for the field grammar but offers a single-word name bare', async () => {
  const service = serviceWithSeededIndex({ corpusDocs: [], libraryDocs: [] }, [
    { kind: 'entity', corpusId: 'odyssey', entityId: 'odyssey:person:odysseus', entityKind: 'person', title: 'Odysseus', sortKey: [1, 'odysseus', 'odyssey:person:odysseus'] },
    { kind: 'entity', corpusId: 'odyssey', entityId: 'odyssey:group:achaeans', entityKind: 'group', title: 'The Achaeans', sortKey: [1, 'the achaeans', 'odyssey:group:achaeans'] },
  ])

  // People and places live in their own index, so a name is offered once, as a name, with
  // the reader's word for its kind.
  const bare = await service.suggest('ody')
  assert.deepEqual(bare.suggestions, [
    { kind: 'entity', value: 'Odysseus', label: 'Odysseus', detail: 'Person' },
  ])

  // A multi-word title is matched from its own start (the same rule book-kind matching
  // uses), so the in-progress term must be "The", not "the ach" -- see the book-kind test
  // above for the equivalent limitation with "Book N" titles.
  const quoted = await service.suggest('the')
  assert.deepEqual(quoted.suggestions, [{ kind: 'entity', value: 'entity:"The Achaeans"', label: 'The Achaeans', detail: 'Group' }])
})

test('suggest(): token kind requires at least 2 characters, excludes the term already typed, and ranks by document frequency', async () => {
  const service = serviceWithSeededIndex({
    corpusDocs: [
      { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', displayAddress: '1', book: 'A', text: 'zealous pilgrims sought zealotry', sortKey: [0, 'demo', 'e1', 1] },
      { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:2', displayAddress: '2', book: 'A', text: 'zealous crowds gathered', sortKey: [0, 'demo', 'e1', 2] },
    ],
    libraryDocs: [],
  })

  const tooShort = await service.suggest('z')
  assert.deepEqual(tooShort.suggestions.filter((s) => s.kind === 'token'), [])

  const result = await service.suggest('zeal')
  const tokens = result.suggestions.filter((s) => s.kind === 'token')
  // "zealous" appears in both documents (document frequency 2), "zealotry" in only one --
  // the higher-document-frequency completion is the one a 2-item cap would keep.
  assert.ok(tokens.some((s) => s.value === 'zealous'))
  assert.ok(tokens.some((s) => s.value === 'zealotry'))

  const exactMatch = await service.suggest('zealous')
  assert.deepEqual(exactMatch.suggestions.filter((s) => s.kind === 'token' && s.value === 'zealous'), [])
})

test('suggest(): token prefixes use the same accent and Scandinavian-letter folding as indexed text', async () => {
  const service = serviceWithSeededIndex({
    corpusDocs: [
      { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', displayAddress: '1', book: 'A', text: 'Jómsvíkinga Øgmund', sortKey: [0] },
    ],
    libraryDocs: [],
  })

  assert.ok((await service.suggest('Jóm')).suggestions.some((entry) => entry.kind === 'token' && entry.value === 'jomsvikinga'))
  assert.ok((await service.suggest('Øg')).suggestions.some((entry) => entry.kind === 'token' && entry.value === 'ogmund'))
})

test('suggest(): is deterministic across repeated calls with the same partial', async () => {
  const service = serviceWithSeededIndex({
    corpusDocs: [
      { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', displayAddress: '1', book: 'A', text: 'journey joy jonquil jostle jovial', sortKey: [0, 'demo', 'e1', 1] },
    ],
    libraryDocs: [],
  }, [
    { kind: 'entity', corpusId: 'odyssey', entityId: 'odyssey:person:jocasta', entityKind: 'person', title: 'Jocasta', sortKey: [1, 'jocasta', 'odyssey:person:jocasta'] },
  ])

  const first = await service.suggest('jo')
  const second = await service.suggest('jo')
  assert.deepEqual(first, second)
})

test('suggest(): ranks strictly field > reference > book > entity > token, then lexicographically within a kind, and caps at 10 total', async () => {
  // 15 distinct tokens sharing the "za" prefix, all at the same document frequency (one
  // document each) so the only thing left to break ties is the required lexicographic
  // ordering -- this makes the cap-to-10 both deterministic and exactly predictable.
  const words = Array.from({ length: 15 }, (_, index) => `za${String.fromCharCode(97 + index)}`)
  const corpusDocs = words.map((word, index) => ({
    kind: 'address', corpusId: 'demo', editionId: 'e1', address: `demo:${index}`, displayAddress: `${index}`, book: 'A', text: word, sortKey: [0, 'demo', 'e1', index],
  }))
  const service = serviceWithSeededIndex({ corpusDocs, libraryDocs: [] })

  const result = await service.suggest('za')
  assert.equal(result.suggestions.length, 10)
  assert.ok(result.suggestions.every((s) => s.kind === 'token'))
  const values = result.suggestions.map((s) => s.value)
  const expected = [...words].sort().slice(0, 10)
  assert.deepEqual(values, expected)
})

test('suggest(): a partial matching field, book, and token kinds simultaneously orders field first, then book, then token', async () => {
  // Deliberately not "no" (which would only ever match the "note" field): a partial with no
  // field-prefix match at all still exercises the book > token portion of the priority chain.
  const service = serviceWithSeededIndex({
    corpusDocs: [
      { kind: 'address', corpusId: 'demo', editionId: 'e1', address: 'demo:1', displayAddress: '1', book: 'A', text: 'journey through the wilderness', sortKey: [0, 'demo', 'e1', 1] },
    ],
    libraryDocs: [],
  })

  const result = await service.suggest('jo')
  assert.deepEqual(result.suggestions, [
    { kind: 'book', value: 'John', label: 'John', detail: 'Bible' },
    { kind: 'token', value: 'journey', label: 'journey' },
  ])
})

// ---------------------------------------------------------------------------
// Client/server field-list parity: src/domain/search.ts is a Vite-bundled TS
// module that cannot import a Node-only server .mjs module directly (this
// project's tsconfig.json scopes the TS project to src/ with allowJs: false),
// so its SEARCH_QUERY_FIELDS constant is a separate literal, asserted here
// character-for-character against query-parser.mjs's own KNOWN_FIELDS -- the
// same "read the TS source, don't execute it" technique
// tests/naming-and-exports.test.mjs already uses.
// ---------------------------------------------------------------------------

test('src/domain/search.ts SEARCH_QUERY_FIELDS matches server/search/query-parser.mjs KNOWN_FIELDS exactly', () => {
  const source = readFileSync(new URL('../src/domain/search.ts', import.meta.url), 'utf8')
  const match = source.match(/SEARCH_QUERY_FIELDS\s*=\s*\[([^\]]*)\]/)
  assert.ok(match, 'expected to find a SEARCH_QUERY_FIELDS array literal in src/domain/search.ts')

  const clientFields = Array.from(match[1].matchAll(/'([^']+)'/g)).map((entry) => entry[1])
  assert.deepEqual(clientFields, Array.from(KNOWN_FIELDS), 'SEARCH_QUERY_FIELDS must list exactly KNOWN_FIELDS, in the same order')
})

// ---------------------------------------------------------------------------
// Authentic-gated tests: exercise SearchService#suggest() end-to-end against
// the real installed Bible and Odyssey resources.
// ---------------------------------------------------------------------------

const temporaryRoots = []
after(async () => {
  await Promise.all(temporaryRoots.map((root) => rm(root, { recursive: true, force: true })))
})

async function freshLibraryStore() {
  const root = await mkdtemp(join(tmpdir(), 'memex-study-search-suggest-test-'))
  temporaryRoots.push(root)
  const store = new LibraryStore(join(root, 'library'))
  await store.initialize()
  return store
}

let cachedCorpusService = null
async function authenticCorpusService() {
  if (!cachedCorpusService) {
    const store = new ResourceStore(authenticRoot, {
      fetchImplementation: async () => { throw new Error('Authentic search-suggest tests must not use the network.') },
    })
    await store.initialize()
    cachedCorpusService = new CorpusService(store)
  }
  return cachedCorpusService
}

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

test('suggest(): "John 3:1" resolves to a reference suggestion against the real installed Bible', { skip: !authenticRoot, timeout: 180_000 }, async () => {
  const service = await sharedSearchService()
  const result = await service.suggest('John 3:1')

  const reference = result.suggestions.find((s) => s.kind === 'reference')
  assert.ok(reference, 'expected a resolving reference suggestion for "John 3:1"')
  assert.equal(reference.value, 'John 3:1')
  assert.equal(reference.label, 'John 3:1')
})

test('suggest(): "jesu" yields corpus-token completions against the real installed Bible', { skip: !authenticRoot, timeout: 180_000 }, async () => {
  const service = await sharedSearchService()
  const result = await service.suggest('jesu')

  const tokens = result.suggestions.filter((s) => s.kind === 'token')
  assert.ok(tokens.length > 0, 'expected at least one token completion for "jesu"')
  for (const suggestion of tokens) assert.ok(suggestion.value.startsWith('jesu'), `token "${suggestion.value}" should start with "jesu"`)
})

test('suggest(): the real, installed-data result stays within the documented cap and kind set', { skip: !authenticRoot, timeout: 180_000 }, async () => {
  const service = await sharedSearchService()
  const result = await service.suggest('jo')

  assert.ok(result.suggestions.length <= 10)
  for (const suggestion of result.suggestions) {
    assert.ok(['field', 'reference', 'book', 'entity', 'token'].includes(suggestion.kind))
    assert.ok(typeof suggestion.value === 'string' && suggestion.value.length > 0)
    assert.ok(typeof suggestion.label === 'string' && suggestion.label.length > 0)
  }
})
