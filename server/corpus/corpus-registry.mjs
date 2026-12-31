// The single declaration point for every corpus this application can read. Each corpus is
// ONE registry entry declaring its identity, its adapter module, and its per-corpus hooks;
// corpus-service.mjs (reading), search-service.mjs (query resolution order), graph-service.mjs
// (relationship graphs), and atlas-service.mjs (places) all consume the registry instead of
// hardwired corpus id lists. Adding a corpus is therefore additive:
//
//   1. Write an adapter module (server/corpus/<id>-adapter.mjs) exporting the REQUIRED
//      adapter contract (see REQUIRED_ADAPTER_FUNCTIONS below, plus the `corpusId`,
//      `scheme`, `label` constants and optionally `workUrn`):
//        - editionsMetadata(catalog) -> [{ id, corpusId, workId?, label, language, scheme, rights,
//          attribution, sourceName, resourceId, assetId }] -- one descriptor per edition,
//          each naming the CATALOG resource (server/resource-catalog.mjs) and asset it is
//          read from. The corpus's editions therefore need a catalog resource entry with a
//          pinned source, validator, rights, and attribution before they can install.
//        - parseEdition(bytes, descriptor) -> parsed edition model (any shape; only this corpus's
//          own hooks and adapter functions ever see it)
//        - tableOfContents(parsed) -> [{ book, title, units, firstAddress, lastAddress,
//          readingAddress, ... }]
//        - parseAddress(address, endAddress?) -> scope | null; toCanonicalAddress(scope);
//          describeScope(scope, bookTitle?, parsed?); expandScope(scope) -> { scope, focus|null }
//        - navigationContext(parsed, scope) -> context | null
//        - readAllUnits(parsed) -> [{ address, displayAddress, text, book }] (search
//          ingestion: every reading unit in canonical order)
//        - resolveQuery(query, tocIndex?) -> AddressResolution (free-text lookup; export
//          buildTocIndex(parsed) too if resolution needs an installed edition's real extents)
//        - optional: workIds and worksMetadata(catalog) -> [{ id, corpusId, title, editionIds, ... }]
//          for a corpus of several Works, whose addresses then name their Work and whose
//          workOfScope(scope) says which; a corpus without them is its own sole logical Work
//          (see listWorks), divisionTree(parsed) for a nested table of contents,
//          addressSortKey(address, sortContext?) for search-result ordering,
//          buildAddressSet(parsed) for address-set alignment/cross-reference checks,
//          listEntities(parsed) for inline-entity search documents, findBook(parsed, book)
//          for book-container reading.
//   2. Add ONE registerCorpus(...) call below (or from a test, for a test-only corpus).
//   3. Add the catalog resource the descriptors point at (a separate, reviewed change).
//
// Entry hooks (corpus-specific policy the neutral services call):
//   collectUnits(parsed, scope) -> { units, book }   REQUIRED. The units of one edition
//     covering `scope`. `book` is the resolved book container for book-scoped corpora
//     (object when found, null when the scoped book is absent from this edition) and
//     undefined for corpora whose passages resolve against the whole parsed edition.
//   align({ scope, address, baseParsed, targetEditionIds, parsedEditionFor, addressSetFor })
//     REQUIRED. Full alignment policy; throw corpusError('unknown-address', ...) for an
//     out-of-range base. `parsedEditionFor(editionId)` / `addressSetFor(editionId)` are
//     memoized readers provided by corpus-service.
//   decorateUnits(units, lookups)                    optional. Entity-span decoration;
//     `lookups` is whatever bag study-server.mjs injected into CorpusService (absent
//     lookups must leave units untouched).
//   reviseUnits(units, { parsed, addressSet })       optional. Post-decoration repair pass
//     (the Bible demotes cross-reference targets the installed edition does not contain);
//     `addressSet()` lazily yields the current edition's own address set.
//   buildSortContext(catalog)                        optional. Context corpus-service caches
//     and passes as the second argument of adapter.addressSortKey.
//   graph                                            optional. { resourceId, build(resourceStore),
//     exactAddressEntries?(graph, address) }. A corpus without `graph` honestly answers every
//     graph query empty (no entities, no scope) -- it is never an error. `build` returns the
//     full graph shape (see server/graph/bible-graph.mjs); `exactAddressEntries` returns the
//     attestation entries for a unit-exact address, or null when the address is coarser.
//   places(placeSources, address)                    optional. Resolves a reading address to
//     located places; `placeSources` is atlas-service.mjs's installedPlaceSources facade. A
//     corpus without `places` honestly resolves no places. (A new corpus's places typically
//     need their own installed source; extend the facade in atlas-service.mjs alongside it.)

import * as bibleAdapter from './bible-adapter.mjs'
import * as odysseyAdapter from './odyssey-adapter.mjs'
import * as poeticEddaAdapter from './poetic-edda-adapter.mjs'
import * as proseEddaAdapter from './prose-edda-adapter.mjs'
import { historicalLiteratureAdapter } from './historical-literature-adapter.mjs'
import { corpusError } from './corpus-error.mjs'
import { BIBLE_COLLECTIVE_EDITION_IDS, BIBLE_VERSE_ADDRESS_RE, buildBibleGraph } from '../graph/bible-graph.mjs'
import { BIBLE_DEUTEROCANON_RESOURCE_IDS } from '../graph/bible-deuterocanon-semantics.mjs'
import { buildOdysseyGraph } from '../graph/odyssey-graph.mjs'
import { buildPoeticEddaGraph, buildProseEddaGraph } from '../graph/edda-graph.mjs'
import { buildHeimskringlaGraph } from '../graph/heimskringla-graph.mjs'
import { buildGeneratedWorkGraph } from '../graph/generated-work-graph.mjs'
import { namePackAssetOf } from './work-names.mjs'
import { findResourceDefinition } from '../resource-catalog.mjs'
import { HISTORICAL_LITERATURE_WORKS } from './historical-literature-works.mjs'
import { buildThreeMusketeersGraph } from '../graph/three-musketeers-graph.mjs'
import { mergeWorkGraphs } from '../graph/corpus-graph.mjs'
import { buildStudyCorpusEntry, validateStudyCorpusManifest } from './local-corpus-adapter.mjs'

const REQUIRED_ADAPTER_FUNCTIONS = [
  'editionsMetadata',
  'parseEdition',
  'tableOfContents',
  'parseAddress',
  'toCanonicalAddress',
  'describeScope',
  'expandScope',
  'navigationContext',
  'readAllUnits',
  'resolveQuery',
]

const REQUIRED_ENTRY_HOOKS = ['collectUnits', 'align']
const OPTIONAL_ENTRY_HOOKS = ['decorateUnits', 'reviseUnits', 'buildSortContext', 'places', 'placesForEntity']

// Registration order is meaningful and preserved: it is the order corpora list in
// /api/corpora and the precedence order free-text address resolution tries corpora in
// (search-service's reference suggestions and canonical resolution).
const corpusEntries = new Map()
const shippedCorpusIds = new Set()
const dynamicCorpusIds = new Set()
// listEditionsByResource's answers, per catalog; registering or removing a corpus clears them.
let resourceEditionsCache = new WeakMap()

function validateCorpusEntry(entry, { allowReplace = false } = {}) {
  if (!entry || typeof entry !== 'object') throw new Error('registerCorpus requires a corpus entry object.')
  const { id, label, scheme, adapter } = entry
  if (typeof id !== 'string' || id.length === 0) throw new Error('A corpus entry requires a non-empty string id.')
  if (!allowReplace && corpusEntries.has(id)) throw new Error(`Corpus ${id} is already registered.`)
  if (typeof label !== 'string' || label.length === 0) throw new Error(`Corpus ${id} requires a non-empty label.`)
  if (typeof scheme !== 'string' || scheme.length === 0) throw new Error(`Corpus ${id} requires a non-empty scheme.`)
  if (!adapter || typeof adapter !== 'object') throw new Error(`Corpus ${id} requires an adapter module.`)
  for (const name of REQUIRED_ADAPTER_FUNCTIONS) {
    if (typeof adapter[name] !== 'function') throw new Error(`Corpus ${id}'s adapter is missing the required ${name}() function.`)
  }
  for (const name of REQUIRED_ENTRY_HOOKS) {
    if (typeof entry[name] !== 'function') throw new Error(`Corpus ${id} is missing the required ${name} hook.`)
  }
  for (const name of OPTIONAL_ENTRY_HOOKS) {
    if (entry[name] !== undefined && typeof entry[name] !== 'function') throw new Error(`Corpus ${id}'s ${name} hook must be a function when declared.`)
  }
  if (entry.graph !== undefined) {
    const graphResourceIds = entry.graph.resourceIds ?? (entry.graph.resourceId ? [entry.graph.resourceId] : [])
    if (!Array.isArray(graphResourceIds) || graphResourceIds.length === 0 || graphResourceIds.some((resourceId) => typeof resourceId !== 'string' || resourceId.length === 0)) {
      throw new Error(`Corpus ${id}'s graph declaration requires the resourceId or resourceIds it is built from.`)
    }
    if (typeof entry.graph.build !== 'function') throw new Error(`Corpus ${id}'s graph declaration requires a build(resourceStore) function.`)
    if (entry.graph.exactAddressEntries !== undefined && typeof entry.graph.exactAddressEntries !== 'function') {
      throw new Error(`Corpus ${id}'s graph.exactAddressEntries must be a function when declared.`)
    }
  }
}

/** Registers one corpus. Throws on a duplicate id or a malformed entry (fail at startup,
 *  not on first request). Ships bible + odyssey below; a test may register a toy corpus
 *  and MUST unregisterCorpus it afterwards. */
export function registerCorpus(entry) {
  validateCorpusEntry(entry, { allowReplace: false })
  corpusEntries.set(entry.id, Object.freeze(entry))
  resourceEditionsCache = new WeakMap()
}

/** Registers or updates a dynamic corpus (local import or 3rd-party study-corpus/1 pack).
 *  Shipped corpora can never be shadowed or replaced. */
export function registerDynamicCorpus(entry) {
  if (shippedCorpusIds.has(entry?.id)) {
    throw new Error(`Dynamic corpus ${entry.id} cannot overwrite a built-in corpus.`)
  }
  validateCorpusEntry(entry, { allowReplace: true })
  corpusEntries.set(entry.id, Object.freeze({ ...entry, dynamic: true }))
  dynamicCorpusIds.add(entry.id)
  resourceEditionsCache = new WeakMap()
}

/** Unregisters a dynamic corpus. Shipped corpora are never removed here. */
export function unregisterDynamicCorpus(corpusId) {
  if (!dynamicCorpusIds.has(corpusId)) return false
  corpusEntries.delete(corpusId)
  dynamicCorpusIds.delete(corpusId)
  resourceEditionsCache = new WeakMap()
  return true
}

/** Synchronizes dynamic `minnex.study-corpus/1` resources from a CatalogRegistry snapshot. */
export function syncStudyCorpusResources(resources) {
  const desired = new Map()
  for (const resource of resources ?? []) {
    const kind = resource?.validator?.kind
    if (kind !== 'study-corpus' || !resource.corpusManifest) continue
    if (validateStudyCorpusManifest(resource.corpusManifest).length > 0) continue
    const workId = resource.corpusManifest.workId
    if (shippedCorpusIds.has(workId)) continue
    desired.set(workId, buildStudyCorpusEntry(resource, resource.corpusManifest))
  }
  for (const existingId of [...dynamicCorpusIds]) {
    if (!desired.has(existingId)) unregisterDynamicCorpus(existingId)
  }
  for (const entry of desired.values()) {
    registerDynamicCorpus(entry)
  }
  return [...desired.keys()]
}

export function listDynamicCorpusEntries() {
  return [...dynamicCorpusIds].map((id) => corpusEntries.get(id)).filter(Boolean)
}

/** Removes a registered corpus -- test teardown only; the shipped corpora are never removed. */
export function unregisterCorpus(corpusId) {
  corpusEntries.delete(corpusId)
  dynamicCorpusIds.delete(corpusId)
  resourceEditionsCache = new WeakMap()
}

export function getCorpusEntry(corpusId) {
  return corpusEntries.get(corpusId) ?? null
}

/** The corpus entry holding a Work. Work ids are unique across corpora: a single-Work corpus
 *  shares its id with its Work. */
export function getWorkCorpusEntry(workId) {
  const direct = corpusEntries.get(workId)
  if (direct) return direct
  for (const entry of corpusEntries.values()) {
    if (entry.adapter.workIds?.includes(workId)) return entry
  }
  return null
}

/** The Works of a corpus. A corpus whose adapter declares none is one logical Work under its own
 *  id, holding every edition and carrying the corpus's external identifiers. */
export function listWorks(entry, catalog) {
  if (typeof entry.adapter.worksMetadata === 'function') return entry.adapter.worksMetadata(catalog)
  return [{
    id: entry.id,
    corpusId: entry.id,
    title: entry.label,
    authors: [],
    ...(entry.workUrn ? { externalIds: { ctsUrn: entry.workUrn } } : {}),
    editionIds: entry.adapter.editionsMetadata(catalog).map((descriptor) => descriptor.id),
  }]
}

export function hasCorpus(corpusId) {
  return corpusEntries.has(corpusId)
}

export function corpusIds() {
  return [...corpusEntries.keys()]
}

export function listCorpusEntries() {
  return [...corpusEntries.values()]
}

const languageDisplayNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' })

/** The editions each catalog resource holds, by resource id, as the Library counts and names
 *  them: every edition a registered corpus reads from the resource (one Bible translation per
 *  resource; the Greek text and two English translations in one Odyssey resource; the Poetic
 *  and the Prose Edda in one Eddas resource), with the book it reads as and its language by
 *  name. A resource no corpus reads from is absent. A language takes the resource's own name
 *  for it, else the name another catalog entry gives that code, else its standard English
 *  name. */
export function listEditionsByResource(catalog) {
  const cached = resourceEditionsCache.get(catalog)
  if (cached) return cached
  const resourcesById = new Map(catalog.map((resource) => [resource.id, resource]))
  const catalogLanguageNames = new Map()
  for (const resource of catalog) {
    if (resource.language && resource.languageName && !catalogLanguageNames.has(resource.language)) catalogLanguageNames.set(resource.language, resource.languageName)
  }
  const nameLanguage = (code, resource) => {
    if (resource?.language === code && resource.languageName) return resource.languageName
    if (catalogLanguageNames.has(code)) return catalogLanguageNames.get(code)
    try {
      return languageDisplayNames.of(code) ?? code
    } catch {
      return code
    }
  }
  const editionsByResource = new Map()
  for (const entry of corpusEntries.values()) {
    const workTitles = new Map(listWorks(entry, catalog).map((work) => [work.id, work.title]))
    for (const descriptor of entry.adapter.editionsMetadata(catalog)) {
      const editions = editionsByResource.get(descriptor.resourceId) ?? []
      editions.push(Object.freeze({
        id: descriptor.id,
        label: descriptor.label,
        language: descriptor.language,
        languageName: nameLanguage(descriptor.language, resourcesById.get(descriptor.resourceId)),
        corpusId: entry.id,
        corpusLabel: descriptor.workId ? workTitles.get(descriptor.workId) ?? entry.label : entry.label,
        workId: descriptor.workId ?? entry.id,
      }))
      editionsByResource.set(descriptor.resourceId, editions)
    }
  }
  resourceEditionsCache.set(catalog, editionsByResource)
  return editionsByResource
}

// ---------------------------------------------------------------------------------
// Bible
// ---------------------------------------------------------------------------------

registerCorpus({
  id: bibleAdapter.corpusId,
  label: bibleAdapter.label,
  scheme: bibleAdapter.scheme,
  adapter: bibleAdapter,

  // Bible passages resolve inside one book container; a book the edition does not carry
  // yields no units (and, via `book: null`, no focus resolution) for that edition.
  collectUnits(parsed, scope) {
    const book = bibleAdapter.findBook(parsed, scope.book)
    return { units: book ? bibleAdapter.passageUnits(book, scope) : [], book: book ?? null }
  },

  decorateUnits: (units, lookups, context) => bibleAdapter.decorateBibleUnits(
    units,
    lookups.bibleEntityLookup
      ? (address) => lookups.bibleEntityLookup(address, context.editionId)
      : null,
  ),

  // A syntactically resolved cross-reference target the installed edition does not
  // actually contain must not become a clickable dead end -- demote its address to
  // null (the display text stays visible, exactly like an unresolvable target).
  async reviseUnits(units, { parsed, addressSet }) {
    if (!units.some((unit) => unit.crossReferences?.some((entry) => entry.address))) return units
    const presentAddresses = await addressSet()
    const tocIndex = bibleAdapter.buildTocIndex(parsed)
    return units.map((unit) => {
      if (!unit.crossReferences?.some((entry) => entry.address)) return unit
      return {
        ...unit,
        crossReferences: unit.crossReferences.map((entry) => {
          if (!entry.address) return entry
          const targetScope = bibleAdapter.parseAddress(entry.address)
          const exists = targetScope !== null && (targetScope.verseStart !== null
            ? presentAddresses.has(entry.address)
            : tocIndex.get(targetScope.book)?.chapterMaxVerse.has(targetScope.chapterStart) === true)
          return exists ? entry : { display: entry.display, address: null }
        }),
      }
    })
  },

  // Bible alignment maps base verses onto each target edition's own address SET (which
  // editions the same canonical verse exists in), never a parsed-pivot walk.
  async align({ scope, address, baseParsed, targetEditionIds, addressSetFor }) {
    const baseBook = bibleAdapter.findBook(baseParsed, scope.book)
    if (!baseBook) throw corpusError('unknown-address', `${scope.book} is not present in the base edition.`)
    const baseUnits = bibleAdapter.passageUnits(baseBook, scope)
    // A syntactically valid address (e.g. a chapter or verse number past the book's real
    // extent) still parses and still finds the book, but resolves to no real unit -- the
    // same out-of-range case passage() rejects.
    if (baseUnits.length === 0) throw corpusError('unknown-address', `${address} is not present in the base edition.`)
    const targetAddressSets = new Map()
    for (const targetEditionId of targetEditionIds) {
      targetAddressSets.set(targetEditionId, await addressSetFor(targetEditionId))
    }
    return bibleAdapter.alignment(baseUnits, targetAddressSets)
  },

  // Canonical book order comes from the catalog-declared canon, cached by corpus-service
  // and passed as addressSortKey's second argument.
  buildSortContext: (catalog) => bibleAdapter.buildBookOrderIndex(catalog),

  graph: {
    resourceIds: [...new Set(['bible-evidence', ...BIBLE_DEUTEROCANON_RESOURCE_IDS, ...BIBLE_COLLECTIVE_EDITION_IDS])],
    build: buildBibleGraph,
    // A Bible VERSE-level address answers from the verse-exact attestation index -- the same
    // truth entities-at answers with -- so a looked-up "John 3:16" shows the people of that
    // verse, not the whole chapter's cap-hitting tangle. Chapter/book addresses return null
    // (keep the wider scope behavior).
    exactAddressEntries: (graph, address) => (BIBLE_VERSE_ADDRESS_RE.test(address) ? (graph.entityIndex?.get(address) ?? []) : null),
  },

  places: async (placeSources, address) => {
    const { index } = await placeSources.openBiblePlaces()
    return index.get(address) ?? []
  },

  placesForEntity: async (placeSources, entityId) => {
    const { entityIndex } = await placeSources.openBiblePlaces()
    return entityIndex.get(entityId) ?? []
  },
})

// ---------------------------------------------------------------------------------
// Odyssey
// ---------------------------------------------------------------------------------

// odyssey:cts:...:<book>.<line> -> <book> (the annotation books map's key).
function odysseyBookNumberOf(address) {
  const match = typeof address === 'string' ? address.match(/:(\d+)\.\d+$/) : null
  return match ? Number(match[1]) : null
}

function odysseyAnnotationMatches(reference, address) {
  return reference.start === address || reference.displayAddress === address ||
    (reference.start && address && reference.start.split(':').pop() === address.split(':').pop())
}

registerCorpus({
  id: odysseyAdapter.corpusId,
  label: odysseyAdapter.label,
  scheme: odysseyAdapter.scheme,
  workUrn: odysseyAdapter.workUrn,
  adapter: odysseyAdapter,

  // Odyssey passages resolve against the whole parsed edition (its scope already carries
  // the book); `book` stays undefined -- there is no separate container to miss.
  collectUnits: (parsed, scope) => ({ units: odysseyAdapter.passageUnits(parsed, scope) }),

  decorateUnits: (units, lookups, context) => odysseyAdapter.decorateOdysseyUnits(
    units,
    lookups.resolveOdysseyEntityId ?? null,
    lookups.odysseyEntityLookup ?? null,
    context?.editionId,
  ),

  // Odyssey alignment works directly off the edition-neutral (book, line) pivot address,
  // but the base scope must still resolve to at least one real unit in the base edition
  // (same out-of-range guard as the Bible's align hook and as passage()) before it is
  // trusted as a pivot for every target edition.
  async align({ scope, address, baseParsed, targetEditionIds, parsedEditionFor }) {
    const baseUnits = odysseyAdapter.passageUnits(baseParsed, scope)
    if (baseUnits.length === 0) throw corpusError('unknown-address', `${address} is not present in the base edition.`)
    const targetEditions = new Map()
    for (const targetEditionId of targetEditionIds) {
      targetEditions.set(targetEditionId, await parsedEditionFor(targetEditionId))
    }
    return odysseyAdapter.alignment(odysseyAdapter.toCanonicalAddress(scope), targetEditions)
  },

  graph: {
    resourceId: 'odyssey-annotations',
    build: buildOdysseyGraph,
    // No exact-address fast path: the Odyssey's scope key is already the exact book.line.
  },

  places: async (placeSources, address) => {
    const books = await placeSources.odysseyAnnotationBooks()
    const bookNumber = odysseyBookNumberOf(address)
    const annotations = (bookNumber && books.get(bookNumber)) || []
    const matching = annotations.filter((annotation) => annotation.reference && odysseyAnnotationMatches(annotation.reference, address))
    return placeSources.locateAnnotations(matching)
  },
})

// ---------------------------------------------------------------------------------
// The Norse Eddas: two corpora (the anonymous poems and Snorri's prose handbook are
// different works, each with its own translator and its own name apparatus), sharing
// one installed catalog resource ('edda-editions'). Both are single-translation
// corpora: alignment honestly answers 'unavailable' per target, and their graphs and
// places are derived from each edition's own apparatus (see edda-graph.mjs and
// atlas/edda-places.mjs).
// ---------------------------------------------------------------------------------

function eddaEntry(adapter, buildGraph) {
  return {
    id: adapter.corpusId,
    label: adapter.label,
    scheme: adapter.scheme,
    adapter,

    // Edda passages resolve inside one book container (a poem, or a part of Snorri's
    // Edda); a book absent from the edition yields no units, exactly like the Bible.
    collectUnits(parsed, scope) {
      const book = adapter.findBook(parsed, scope.book)
      return { units: book ? adapter.passageUnits(book, scope) : [], book: book ?? null }
    },

    decorateUnits: (units, lookups) => adapter.decorateEddaUnits(
      units,
      lookups.resolveEddaEntityId ? (label, key) => lookups.resolveEddaEntityId(adapter.corpusId, label, key) : null,
    ),

    // Align across editions on canonical poem slugs and stanza/prose tokens when targeting
    // another installed edition (e.g. Poetic Edda English/Bokmål/Nynorsk); single-edition
    // corpora or self-alignment honestly report 'unavailable'.
    async align({ scope, address, baseParsed, targetEditionIds, parsedEditionFor }) {
      const book = adapter.findBook(baseParsed, scope.book)
      const baseUnits = book ? adapter.passageUnits(book, scope) : []
      if (baseUnits.length === 0) throw corpusError('unknown-address', `${address} is not present in the base edition.`)
      const baseEditionId = baseParsed?.editionId ?? null
      const hasOtherTarget = Boolean(parsedEditionFor) && targetEditionIds.some((id) => id !== baseEditionId)
      if (!hasOtherTarget) return adapter.alignment(address, targetEditionIds)
      const targetEditions = new Map()
      for (const targetEditionId of targetEditionIds) {
        targetEditions.set(
          targetEditionId,
          targetEditionId === baseEditionId ? null : await parsedEditionFor(targetEditionId),
        )
      }
      return adapter.alignment(address, targetEditions, { baseEditionId })
    },

    graph: {
      resourceId: 'edda-editions',
      build: buildGraph,
      // No exact-address fast path: Edda addresses are already unit-exact.
    },

    places: async (placeSources, address) => {
      const { index } = await placeSources.eddaPlaces(adapter.corpusId)
      return index.get(address) ?? []
    },
  }
}

registerCorpus(eddaEntry(poeticEddaAdapter, buildPoeticEddaGraph))
registerCorpus(eddaEntry(proseEddaAdapter, buildProseEddaGraph))

// ---------------------------------------------------------------------------------
// Historical literature: one corpus of chaptered prose, many Works. A Work's people and places
// are its own context, declared in historicalLiteratureContexts; a Work without one reads and
// searches like any other and honestly has no graph or places.
// ---------------------------------------------------------------------------------

const historicalLiteratureContexts = [
  {
    workId: 'three-musketeers',
    resourceId: 'three-musketeers',
    // People and places come from the reviewed name list applied to the installed text
    // (server/graph/three-musketeers-graph.mjs); connections are derived co-mentions only.
    buildGraph: buildThreeMusketeersGraph,
    // The real places a paragraph names, located by their Wikidata items.
    places: async (placeSources, address) => (await placeSources.threeMusketeersPlaces()).index.get(address) ?? [],
    // A place node opens as its own place record; a person has no location of their own.
    placesForEntity: async (placeSources, entityId) => {
      const [, kind, key] = entityId.split(':')
      if (kind !== 'place') return []
      const place = (await placeSources.threeMusketeersPlaces()).byKey.get(key)
      return place ? [place] : []
    },
  },
  {
    workId: 'heimskringla',
    resourceId: 'heimskringla',
    // People and places come from the reviewed name list; a person's family comes from the
    // lineage records their Wikidata id reaches.
    buildGraph: buildHeimskringlaGraph,
    places: async (placeSources, address) => (await placeSources.heimskringlaPlaces()).index.get(address) ?? [],
    placesForEntity: async (placeSources, entityId) => {
      const [, kind, key] = entityId.split(':')
      if (kind !== 'place') return []
      const place = (await placeSources.heimskringlaPlaces()).byKey.get(key)
      return place ? [place] : []
    },
  },
]

// A Work whose resource carries a name pack, and no reviewed list, carries its pack's people and places the
// same way, with no code of its own: the pack is the claim list, read with the installed edition by the graph
// and the atlas.
for (const work of HISTORICAL_LITERATURE_WORKS) {
  const resourceId = work.editions[0].resourceId
  if (historicalLiteratureContexts.some((context) => context.workId === work.id) || !namePackAssetOf(findResourceDefinition(resourceId))) continue
  historicalLiteratureContexts.push({
    workId: work.id,
    resourceId,
    buildGraph: buildGeneratedWorkGraph(work.id),
    places: async (placeSources, address) => (await placeSources.generatedPlaces(work.id)).index.get(address) ?? [],
    placesForEntity: async (placeSources, entityId) => {
      const [, kind, key] = entityId.split(':')
      if (kind !== 'place') return []
      const place = (await placeSources.generatedPlaces(work.id)).byKey.get(key)
      return place ? [place] : []
    },
  })
}

function historicalLiteratureContext(workId) {
  return historicalLiteratureContexts.find((context) => context.workId === workId) ?? null
}

registerCorpus({
  id: historicalLiteratureAdapter.corpusId,
  label: historicalLiteratureAdapter.label,
  scheme: historicalLiteratureAdapter.scheme,
  adapter: historicalLiteratureAdapter,

  collectUnits(parsed, scope) {
    const book = historicalLiteratureAdapter.findBook(parsed, scope.book)
    return {
      units: book ? historicalLiteratureAdapter.passageUnits(book, scope) : [],
      book: book ?? null,
    }
  },

  decorateUnits: (units, lookups) => historicalLiteratureAdapter.decorateUnits(
    units,
    lookups.resolveCorpusEntityId
      ? (label, key, workId) => lookups.resolveCorpusEntityId(historicalLiteratureAdapter.corpusId, `${workId} ${label}`, `${workId} ${key}`)
      : null,
  ),

  async align({ scope, address, baseParsed, targetEditionIds }) {
    const book = historicalLiteratureAdapter.findBook(baseParsed, scope.book)
    const baseUnits = book ? historicalLiteratureAdapter.passageUnits(book, scope) : []
    if (baseUnits.length === 0) {
      throw corpusError('unknown-address', `${address} is not present in the base edition.`)
    }
    return historicalLiteratureAdapter.alignment(address, targetEditionIds)
  },

  graph: {
    // The lineage records add family to a Work's people, so a new pack rebuilds this graph.
    resourceIds: [...historicalLiteratureContexts.map((context) => context.resourceId), 'lineage'],
    // During a multi-book update batch, warm only the newly updated book's own graph cache
    // rather than re-merging every installed prose work on every single book in the batch.
    prepareResource: async (resourceStore, resourceId) => {
      const context = historicalLiteratureContexts.find((candidate) => candidate.resourceId === resourceId)
      if (!context) return
      if (!(await resourceStore.readActiveManifest(context.resourceId))) return
      await context.buildGraph(resourceStore).catch(() => undefined)
    },
    build: async (resourceStore) => {
      const graphs = []
      for (const context of historicalLiteratureContexts) {
        if (!(await resourceStore.readActiveManifest(context.resourceId))) continue
        // One Work that cannot be read leaves the others' people in place.
        graphs.push(await context.buildGraph(resourceStore).catch((error) => ({ warnings: [`${context.workId}: ${error.message}`] })))
        await new Promise((resolve) => setImmediate(resolve))
      }
      return mergeWorkGraphs(graphs)
    },
  },

  places: async (placeSources, address) => {
    const scope = historicalLiteratureAdapter.parseAddress(address)
    const context = scope && historicalLiteratureContext(scope.work)
    return context ? context.places(placeSources, address) : []
  },

  placesForEntity: async (placeSources, entityId) => {
    const context = historicalLiteratureContext(entityId.split(':', 1)[0])
    return context ? context.placesForEntity(placeSources, entityId) : []
  },
})

for (const id of corpusEntries.keys()) shippedCorpusIds.add(id)
