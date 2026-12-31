// Corpus-neutral reading service: orchestrates installed-asset reads (via the injected
// ResourceStore), parsing (through each adapter's parseEdition), and memoization, then
// delegates every corpus-specific decision -- address grammar, table-of-contents shaping,
// passage extraction, free-text resolution, alignment, decoration -- to the corpus's own
// registry entry (server/corpus/corpus-registry.mjs) and its adapter module. The shapes
// this module returns match src/domain/corpus.ts exactly; corpus specifics never leak
// into this file.

import { createHash } from 'node:crypto'

import { releaseResourceCatalog } from '../resource-catalog.mjs'
import { corpusError } from './corpus-error.mjs'
import { installedOptionalAssets } from './installed-assets.mjs'
import { getCorpusEntry, listCorpusEntries, listWorks } from './corpus-registry.mjs'
import { NAME_PACK_ASSET_ID } from './work-names.mjs'

// Corpus-specific decoration helpers moved into their adapters with the registry refactor;
// re-exported here so every pre-existing import path keeps working.
export { decorateBibleUnits, matchEntitySpans } from './bible-adapter.mjs'
export { decorateOdysseyUnits } from './odyssey-adapter.mjs'

function isHeld(descriptor, catalog) {
  const resource = catalog.find((candidate) => candidate.id === descriptor.resourceId)
  return Boolean(resource?.held || resource?.withdrawn)
}

export class CorpusService {
  /**
   * @param {object} resourceStore
   * @param {object} [lookups] named reading-decoration lookups, injected by study-server.mjs's
   *   composition (issue #19: entity-linked reading). GraphService provides the current bag
   *   (its corpusReadingLookups()) -- e.g. `bibleEntityLookup` (verse address -> attested-entity
   *   name forms) and `resolveOdysseyEntityId` (TEI span label/key -> graph node id). This module
   *   never imports a graph module directly -- constructor injection is how the two stay wired
   *   without that dependency. Each registry entry's decorateUnits hook picks the lookups it
   *   needs by name; absent lookups (e.g. every pre-existing test that constructs a CorpusService
   *   directly) leave passage() units exactly as the adapters produced them.
   */
  constructor(resourceStore, lookups = {}) {
    this.resourceStore = resourceStore
    // Memoized parsed editions, keyed by resource, source version, and the complete
    // ordered asset-id set. A
    // resource re-acquired at a new version naturally invalidates: the cache key is
    // resolved from the active manifest's sourceVersion (see #cacheKeyFor), which changes
    // the moment a re-acquisition activates a new version.
    this.editionCache = new Map()
    // Memoized per-edition address sets (adapter.buildAddressSet's output -- Bible-style
    // corpora only), keyed the same way as editionCache, so alignment does not re-walk every
    // unit of every target edition on every request.
    this.addressSetCache = new Map()
    // Memoized per-corpus sort contexts (entry.buildSortContext's output, e.g. the Bible's
    // canonical book -> ordinal map). The catalog they derive from is a static import, so
    // this never needs to be invalidated the way editionCache/addressSetCache are.
    this.sortContextCache = new Map()
    // Only function-valued lookups are kept, matching the old per-field typeof guards.
    this.lookups = {}
    for (const [name, lookup] of Object.entries(lookups ?? {})) {
      if (typeof lookup === 'function') this.lookups[name] = lookup
    }
  }

  #catalog() {
    return typeof this.resourceStore?.catalog === 'function'
      ? this.resourceStore.catalog()
      : releaseResourceCatalog
  }

  /** Drops memoized parsed editions and address sets for a removed or replaced resource. */
  clearResourceCache(resourceId) {
    if (!resourceId) return
    const prefix = `${resourceId}:`
    for (const key of [...this.editionCache.keys()]) {
      if (key.startsWith(prefix)) this.editionCache.delete(key)
    }
    for (const key of [...this.addressSetCache.keys()]) {
      if (key.startsWith(prefix)) this.addressSetCache.delete(key)
    }
  }

  async listCorpora() {
    const catalog = this.#catalog()
    const corpora = []
    for (const entry of listCorpusEntries()) {
      const descriptors = entry.adapter.editionsMetadata(catalog)
      const editions = []
      for (const descriptor of descriptors) {
        const installed = await this.#isInstalled(descriptor)
        // Not offered, and not here: no reader should see it counted among the editions.
        if (!installed && isHeld(descriptor, catalog)) continue
        editions.push({
          id: descriptor.id,
          corpusId: entry.id,
          workId: descriptor.workId ?? entry.id,
          label: descriptor.label,
          language: descriptor.language,
          scheme: entry.scheme,
          rights: descriptor.rights,
          attribution: descriptor.attribution,
          sourceName: descriptor.sourceName,
          installed,
        })
      }
      corpora.push({
        id: entry.id,
        label: entry.label,
        scheme: entry.scheme,
        ...(entry.workUrn ? { workUrn: entry.workUrn } : {}),
        ...(entry.worldId ? { worldId: entry.worldId } : {}),
        works: listWorks(entry, catalog),
        editions,
      })
    }
    return corpora
  }

  /**
   * The period a book is set in, as an installed edition's own metadata gives it (a corpus
   * adapter's optional settingPeriod hook: a chaptered-prose book reads its subject headings).
   * `setting` is null when no installed edition gives one, or the corpus has no such hook.
   */
  async setting(corpusId, workId) {
    const catalog = this.#catalog()
    const entry = this.#entryFor(corpusId)
    if (typeof entry.adapter.settingPeriod !== 'function') return { corpusId, setting: null }
    for (const descriptor of entry.adapter.editionsMetadata(catalog)) {
      if (workId && (descriptor.workId ?? entry.id) !== workId) continue
      if (!(await this.#isInstalled(descriptor))) continue
      const period = entry.adapter.settingPeriod(await this.#parsedEdition(entry.adapter, descriptor))
      if (period) return { corpusId, setting: { ...period, editionId: descriptor.id } }
    }
    return { corpusId, setting: null }
  }

  async tableOfContents(corpusId, editionId) {
    const entry = this.#entryFor(corpusId)
    const descriptor = this.#descriptorFor(entry, editionId)
    const parsed = await this.#parsedEdition(entry.adapter, descriptor)
    const books = entry.adapter.tableOfContents(parsed)
    return {
      editionId,
      workId: descriptor.workId ?? entry.id,
      scheme: entry.scheme,
      books,
      divisions: typeof entry.adapter.divisionTree === 'function'
        ? entry.adapter.divisionTree(parsed)
        : books.map((book) => ({ id: book.book, book: book.book, title: book.title, address: book.readingAddress })),
    }
  }

  async passage(corpusId, editionIds, address, range, expand) {
    const entry = this.#entryFor(corpusId)
    const adapter = entry.adapter
    if (!Array.isArray(editionIds) || editionIds.length === 0) {
      throw corpusError('unknown-edition', 'At least one edition id is required.')
    }
    if (typeof address !== 'string' || address.length === 0) {
      throw corpusError('unknown-address', 'An address is required.')
    }

    const requestedScope = adapter.parseAddress(address, range)
    if (!requestedScope) throw corpusError('unknown-address', `${address} is not a recognized ${corpusId} address.`)
    // An address and a passage belong to one Work: an edition of another Work never answers it.
    const addressedWork = adapter.workOfScope?.(requestedScope) ?? entry.id
    this.#assertEditionsOfWork(entry, editionIds, addressedWork)

    // `expand=container` widens a unit-level scope to its reading container (whole
    // chapter(s) for the Bible, whole book for the Odyssey) and reports the originally
    // requested units as a focus, so a verse- or line-targeted navigation still lands in
    // readable context instead of a stripped single-unit view.
    let scope = requestedScope
    let focus = null
    if (expand === 'container') {
      const expanded = adapter.expandScope(requestedScope)
      scope = expanded.scope
      focus = expanded.focus
    }

    const editions = []
    let bookTitle = null
    let contextEdition = null
    let anyUnits = false
    // Per-edition focus resolution: the requested unit range mapped onto each edition's
    // own unit boundaries (a line pivot lands on the covering card in a card-granular
    // edition). Editions with no overlapping unit are honestly absent from the map.
    const editionFocus = {}

    for (const editionId of editionIds) {
      const descriptor = this.#descriptorFor(entry, editionId)
      const parsed = await this.#parsedEdition(adapter, descriptor)

      // The corpus's own unit collection policy: a book-scoped corpus resolves the book
      // container first (`book` null when this edition lacks it), a whole-edition corpus
      // leaves `book` undefined.
      const collected = entry.collectUnits(parsed, scope)
      let units = collected.units
      if (collected.book && bookTitle === null) bookTitle = collected.book.title
      let requestedUnits = []
      if (focus && collected.book !== null) requestedUnits = entry.collectUnits(parsed, requestedScope).units

      // issue #19: entity-span decoration via the corpus's own hook and the injected lookups
      // (see the constructor's doc comment); no hook, or no wired lookup, leaves units as the
      // adapter produced them.
      if (entry.decorateUnits) units = await entry.decorateUnits(units, this.lookups, { editionId })
      // Corpus-specific repair pass (the Bible demotes cross-reference targets the installed
      // edition does not actually contain); the address set is provided lazily so a corpus/
      // passage without the need never pays for building it.
      if (entry.reviseUnits) {
        units = await entry.reviseUnits(units, {
          parsed,
          addressSet: () => this.#addressSetFor(adapter, descriptor),
        })
      }

      if (units.length > 0) {
        anyUnits = true
        // Navigation context (adjacent chapters/books, covered-chapter anchors) is
        // computed against the first edition that actually resolved units, so adjacency
        // reflects a canon that really contains the passage.
        if (contextEdition === null) contextEdition = parsed
      }
      if (focus && requestedUnits.length > 0) {
        editionFocus[editionId] = {
          start: requestedUnits[0].address,
          end: requestedUnits[requestedUnits.length - 1].address,
        }
      }
      editions.push({ editionId, units })
    }

    if (!anyUnits) throw corpusError('unknown-address', `${address} is not present in any requested edition.`)

    const context = contextEdition === null ? null : adapter.navigationContext(contextEdition, scope)

    return {
      corpusId,
      workId: addressedWork,
      address: adapter.toCanonicalAddress(scope),
      // Described as the first edition that holds the passage prints it.
      displayAddress: adapter.describeScope(scope, bookTitle ?? undefined, contextEdition ?? undefined),
      editions,
      ...(context ? { context } : {}),
      ...(focus ? { focus, editionFocus } : {}),
    }
  }

  async alignment(corpusId, baseEditionId, targetEditionIds, address) {
    const entry = this.#entryFor(corpusId)
    const adapter = entry.adapter
    if (!Array.isArray(targetEditionIds) || targetEditionIds.length === 0) {
      throw corpusError('unknown-edition', 'At least one target edition id is required.')
    }

    const scope = adapter.parseAddress(address)
    if (!scope) throw corpusError('unknown-address', `${address} is not a recognized ${corpusId} address.`)

    const baseDescriptor = this.#descriptorFor(entry, baseEditionId)
    this.#assertEditionsOfWork(entry, [baseEditionId, ...targetEditionIds], adapter.workOfScope?.(scope) ?? entry.id)
    const baseParsed = await this.#parsedEdition(adapter, baseDescriptor)

    // The whole alignment policy is the corpus's own (address-set mapping for the Bible,
    // edition-neutral pivot for the Odyssey); this service only provides the memoized
    // per-edition readers the hook draws targets through.
    return entry.align({
      scope,
      address,
      baseParsed,
      targetEditionIds,
      parsedEditionFor: (editionId) => this.#parsedEdition(adapter, this.#descriptorFor(entry, editionId)),
      addressSetFor: (editionId) => this.#addressSetFor(adapter, this.#descriptorFor(entry, editionId)),
    })
  }

  /**
   * Resolves free text inside one corpus. A corpus of several Works needs `workId`: "chapter 20"
   * means nothing without a book.
   */
  async resolve(corpusId, query, workId) {
    const entry = this.#entryFor(corpusId)
    const adapter = entry.adapter
    if (typeof adapter.buildTocIndex !== 'function') return adapter.resolveQuery(query)

    const catalog = this.#catalog()
    let installed = false
    let fallback = null
    for (const descriptor of adapter.editionsMetadata(catalog)) {
      if (workId && (descriptor.workId ?? entry.id) !== workId) continue
      if (await this.#isInstalled(descriptor)) {
        installed = true
        const parsed = await this.#parsedEdition(adapter, descriptor)
        const resolved = adapter.resolveQuery(query, adapter.buildTocIndex(parsed))
        if (resolved?.ok === true) return { ...resolved, editionId: descriptor.id }
        if (resolved?.reason === 'out-of-range' || fallback === null) fallback = resolved
      }
    }
    if (installed) return fallback ?? { ok: false, reason: 'unparseable' }
    throw corpusError('not-installed', `No ${corpusId} edition is installed to resolve addresses against.`)
  }

  // -- Search index enabling helpers -------------------------------------------------

  /**
   * Every reading unit of an installed edition, in canonical order -- the search index's
   * corpus-side documents are built directly from this (server/search/search-service.mjs).
   * Walks the same memoized parsed edition tableOfContents()/passage() use, so this never
   * re-reads or re-parses the installed asset beyond the first call for a given edition.
   *
   * @returns {Promise<Array<{ address: string, displayAddress: string, text: string, book: string }>>}
   */
  async readAllUnits(corpusId, editionId) {
    const entry = this.#entryFor(corpusId)
    const descriptor = this.#descriptorFor(entry, editionId)
    const parsed = await this.#parsedEdition(entry.adapter, descriptor)
    return entry.adapter.readAllUnits(parsed)
  }

  /**
   * A deterministic total-order sort key for a single canonical address of `corpusId`
   * (an array of comparable primitives; compare with compareAddresses or
   * server/search/search-index.mjs's compareSortKeys). Returns null for an unparseable
   * address rather than throwing, since a caller may probe an address of uncertain shape.
   */
  addressSortKey(corpusId, address) {
    const entry = this.#entryFor(corpusId)
    if (typeof entry.adapter.addressSortKey !== 'function') return null
    if (typeof entry.buildSortContext === 'function') {
      return entry.adapter.addressSortKey(address, this.#sortContextFor(entry))
    }
    return entry.adapter.addressSortKey(address)
  }

  /** Total-orders two addresses of the same corpus via addressSortKey. */
  compareAddresses(corpusId, a, b) {
    return compareTuples(this.addressSortKey(corpusId, a), this.addressSortKey(corpusId, b))
  }

  /**
   * Distinct inline entities of an installed edition, each with the addresses it occurs
   * at -- only corpora whose adapter derives a normalized entity layer from installed
   * markup (the Odyssey's Perseus TEI `<placeName>`/`<term>` spans with a normalized
   * `key`). A corpus without one honestly returns [] rather than fabricating entities
   * from raw text.
   *
   * @returns {Promise<Array<{ key: string, label: string, addresses: string[] }>>}
   */
  async listEntities(corpusId, editionId) {
    const entry = this.#entryFor(corpusId)
    if (typeof entry.adapter.listEntities !== 'function') return []
    const descriptor = this.#descriptorFor(entry, editionId)
    const parsed = await this.#parsedEdition(entry.adapter, descriptor)
    return entry.adapter.listEntities(parsed)
  }

  /** The Work an edition belongs to. */
  workIdOfEdition(corpusId, editionId) {
    const entry = this.#entryFor(corpusId)
    return this.#descriptorFor(entry, editionId).workId ?? entry.id
  }

  /**
   * A single string summarizing exactly which editions are installed and at which
   * acquired version, stable across calls as long as nothing has been (re)installed or
   * removed.
   */
  async installedEditionVersionKey() {
    const catalog = this.#catalog()
    const parts = []
    for (const entry of listCorpusEntries()) {
      for (const descriptor of entry.adapter.editionsMetadata(catalog)) {
        if (await this.#isInstalled(descriptor)) {
          const manifest = await this.resourceStore.readActiveManifest(descriptor.resourceId)
          parts.push(`${descriptor.workId ?? entry.id}:${descriptor.id}:${manifest?.sourceVersion ?? ''}`)
        }
      }
    }
    return parts.sort().join('|')
  }

  /**
   * A deterministic fingerprint of ONLY the installed reading-text assets (excluding optional
   * `names` annotation packs), used by SearchService so updating a book's names pack does not
   * trigger a full-library passage text rebuild when the book's prose/verse bytes are unchanged.
   */
  async installedTextVersionKey() {
    const catalog = this.#catalog()
    const parts = []
    for (const entry of listCorpusEntries()) {
      for (const descriptor of entry.adapter.editionsMetadata(catalog)) {
        if (!(await this.#isInstalled(descriptor))) continue
        const manifest = await this.resourceStore.readActiveManifest(descriptor.resourceId)
        const textVersion = textContentFingerprint(descriptor, manifest)
        parts.push(`${descriptor.workId ?? entry.id}:${descriptor.id}:${textVersion}`)
      }
    }
    return parts.sort().join('|')
  }

  #sortContextFor(entry) {
    if (!this.sortContextCache.has(entry.id)) {
      this.sortContextCache.set(entry.id, entry.buildSortContext(this.#catalog()))
    }
    return this.sortContextCache.get(entry.id)
  }

  // ---------------------------------------------------------------------------------

  #entryFor(corpusId) {
    const entry = getCorpusEntry(corpusId)
    if (!entry) throw corpusError('unknown-corpus', `Unknown corpus ${corpusId}.`)
    return entry
  }

  #assertEditionsOfWork(entry, editionIds, workId) {
    for (const editionId of editionIds) {
      if ((this.#descriptorFor(entry, editionId).workId ?? entry.id) !== workId) {
        throw corpusError('unknown-edition', `${editionId} is not an edition of ${workId}.`)
      }
    }
  }

  #descriptorFor(entry, editionId) {
    const descriptor = entry.adapter.editionsMetadata(this.#catalog()).find((candidate) => candidate.id === editionId)
    if (!descriptor) throw corpusError('unknown-edition', `Unknown edition ${editionId} for corpus ${entry.id}.`)
    return descriptor
  }

  async #isInstalled(descriptor) {
    const record = await this.resourceStore.getResource(descriptor.resourceId)
    // A resource is readable whenever it has an active installed version, including when its
    // status is 'update-available' (installed, with a newer publisher version pending review).
    // Keying on status === 'installed' alone would hide a perfectly readable installed edition.
    return Boolean(record?.state?.activeVersion)
  }

  // Resolves the installed sourceVersion for a descriptor via the active manifest -- a
  // cheap, bounded JSON read (server/resource-store.mjs readActiveManifest) -- without
  // touching the (potentially large) installed asset itself, so cache-key computation
  // never costs a full read+hash of the asset on a cache hit.
  async #cacheKeyFor(descriptor) {
    const manifest = await this.resourceStore.readActiveManifest(descriptor.resourceId)
    if (!manifest) throw corpusError('not-installed', `${descriptor.label} is not installed.`)
    const assetIds = descriptor.assetIds?.length > 0 ? descriptor.assetIds : [descriptor.assetId]
    return `${descriptor.resourceId}:${manifest.sourceVersion}:${assetIds.join(',')}`
  }

  async #parsedEdition(adapter, descriptor) {
    const cacheKey = await this.#cacheKeyFor(descriptor)
    const cached = this.editionCache.get(cacheKey)
    if (cached) return cached

    const assetIds = descriptor.assetIds?.length > 0 ? descriptor.assetIds : [descriptor.assetId]
    let assets
    try {
      assets = []
      const installed = await installedOptionalAssets(this.resourceStore, descriptor)
      for (const assetId of assetIds) {
        if (!installed(assetId)) continue
        const asset = await this.resourceStore.readInstalledAsset(descriptor.resourceId, assetId)
        assets.push({ assetId, ...asset })
      }
    } catch (error) {
      if (error?.resourceFailure?.code === 'not-installed') {
        throw corpusError('not-installed', `${descriptor.label} is not installed.`)
      }
      throw error
    }

    // Re-key from the asset's own reported sourceVersion (rather than trusting the
    // manifest read above) in the rare case a re-acquisition activated a new version in
    // between; re-check the cache under that key before parsing in case a concurrent call
    // already raced this one to a parsed result.
    const finalCacheKey = `${descriptor.resourceId}:${assets[0].sourceVersion}:${assetIds.join(',')}`
    const finalCached = this.editionCache.get(finalCacheKey)
    if (finalCached) return finalCached

    let parsed
    try {
      parsed = descriptor.assetIds?.length > 0
        ? adapter.parseEdition(assets.map(({ assetId, bytes }) => ({ assetId, bytes })), descriptor)
        : adapter.parseEdition(assets[0].bytes, descriptor)
    } catch (error) {
      throw corpusError('unparseable', `${descriptor.label} could not be parsed.`, { cause: String(error) })
    }

    const assetSuffix = `:${assetIds.join(',')}`
    for (const existing of [...this.editionCache.keys()]) {
      if (existing.startsWith(`${descriptor.resourceId}:`) && existing.endsWith(assetSuffix) && existing !== finalCacheKey) {
        this.editionCache.delete(existing)
      }
    }
    this.editionCache.set(finalCacheKey, parsed)
    return parsed
  }

  // The set of every address a target edition contains (adapter.buildAddressSet -- declared
  // by address-set-aligned corpora like the Bible), memoized per installed edition version so
  // alignment does not walk every unit of every target edition on every request. A cache hit
  // here never touches #parsedEdition (and so never touches the installed asset) at all.
  async #addressSetFor(adapter, descriptor) {
    const cacheKey = await this.#cacheKeyFor(descriptor)
    const cached = this.addressSetCache.get(cacheKey)
    if (cached) return cached

    const parsed = await this.#parsedEdition(adapter, descriptor)
    const addressSet = adapter.buildAddressSet(parsed)
    const assetIds = descriptor.assetIds?.length > 0 ? descriptor.assetIds : [descriptor.assetId]
    const assetSuffix = `:${assetIds.join(',')}`
    for (const existing of [...this.addressSetCache.keys()]) {
      if (existing.startsWith(`${descriptor.resourceId}:`) && existing.endsWith(assetSuffix) && existing !== cacheKey) {
        this.addressSetCache.delete(existing)
      }
    }
    this.addressSetCache.set(cacheKey, addressSet)
    return addressSet
  }
}

const NAMES_VERSION_SUFFIX_RE = /,\s*names\s+\d{4}-\d{2}-\d{2}$/u

function textContentFingerprint(descriptor, manifest) {
  const rawAssetIds = descriptor.assetIds?.length > 0 ? descriptor.assetIds : [descriptor.assetId]
  const optionalIds = new Set(descriptor.optionalAssetIds ?? [])
  const textAssetIds = rawAssetIds.filter((id) => typeof id === 'string' && id.length > 0 && id !== NAME_PACK_ASSET_ID)
  const integrityRows = manifest?.validation?.integrity
  if (Array.isArray(integrityRows) && textAssetIds.length > 0) {
    const integrityById = new Map(
      integrityRows
        .filter((row) => row && typeof row.assetId === 'string' && typeof row.sha256 === 'string' && row.sha256.length > 0)
        .map((row) => [row.assetId, row.sha256]),
    )
    const requiredPresent = textAssetIds.every((id) => optionalIds.has(id) || integrityById.has(id))
    const matchedEntries = textAssetIds
      .filter((id) => integrityById.has(id))
      .map((id) => `${id}=${integrityById.get(id)}`)
    if (requiredPresent && matchedEntries.length > 0) {
      return `text:${createHash('sha256').update(matchedEntries.join(',')).digest('hex')}`
    }
  }
  return String(manifest?.sourceVersion ?? '').replace(NAMES_VERSION_SUFFIX_RE, '')
}

// Element-wise comparison of two addressSortKey tuples (arrays of numbers). A null tuple
// (an unparseable address) sorts after every real tuple rather than throwing.
function compareTuples(a, b) {
  if (!a || !b) return a ? -1 : b ? 1 : 0
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (left === right) continue
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (left < right) return -1
    if (left > right) return 1
  }
  return 0
}
