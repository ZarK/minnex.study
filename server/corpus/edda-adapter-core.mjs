// Shared adapter machinery for the two Edda corpora (poetic-edda-adapter.mjs and
// prose-edda-adapter.mjs). Both corpora address reading units the same way --
//
//   book    <corpusId>:<scheme>:<book-slug>              (a whole poem / part)
//   unit    <corpusId>:<scheme>:voluspo.32               (one stanza / section)
//   prose   <corpusId>:<scheme>:voluspo.p5               (the prose after stanza 5;
//                                                          p0 = prose before stanza 1)
//   range   <corpusId>:<scheme>:voluspo.1-voluspo.10     (same book only)
//
// -- so this factory builds the full registry adapter contract from each corpus's own
// identity, book table, parser, and free-text aliases. Each corpus's adapter module
// re-exports the produced functions under the names corpus-registry.mjs requires.

/**
 * @param {object} options
 * @param {string} options.corpusId
 * @param {string} options.scheme
 * @param {string} options.label
 * @param {Array<{ slug: string, title: string }>} options.books canonical book order
 * @param {(text: string) => object} options.parse default parseEdition implementation
 * @param {{ id: string, label: string, language: string, assetId?: string, assetIds?: string[], resourceId?: string, parse?: (input: unknown, descriptor?: object) => object }} [options.edition] legacy single-edition descriptor
 * @param {Array<{ id: string, label: string, language: string, assetId?: string, assetIds?: string[], resourceId?: string, parse?: (input: unknown, descriptor?: object) => object }>} [options.editions] multi-edition descriptors
 * @param {Record<string, string[]>} options.aliases extra folded lookup names per slug
 * @param {(value: string) => string} options.fold shared name folding (edda.mjs)
 */
export function buildEddaAdapter({ corpusId, scheme, label, books, parse, edition, editions, aliases, fold }) {
  const editionSpecs = Array.isArray(editions) && editions.length > 0
    ? editions
    : (edition ? [edition] : [])
  const editionSpecById = new Map(editionSpecs.map((spec) => [spec.id, spec]))
  const defaultEditionSpec = editionSpecs[0] ?? null
  const ADDRESS_PREFIX = `${corpusId}:${scheme}:`
  const bookOrdinal = new Map(books.map((book, index) => [book.slug, index]))
  const bookTitle = new Map(books.map((book) => [book.slug, book.title]))

  // Folded, hyphen-keyed lookup name -> slug, for free-text resolution. Built from
  // each book's slug, folded title, and any curated aliases (modern spellings a reader
  // will type). The same keying is applied to queries in resolveQuery.
  const lookupKeyOf = (value) => fold(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const lookupNames = new Map()
  for (const book of books) {
    const names = new Set([book.slug, lookupKeyOf(book.title), ...(aliases[book.slug] ?? []).map(lookupKeyOf)])
    for (const name of names) {
      if (name && !lookupNames.has(name)) lookupNames.set(name, book.slug)
    }
  }

  const UNIT_TOKEN_RE = /^(p?)(\d{1,3})$/

  // Total order of unit tokens in document position: stanza N sits at 2N, the prose
  // passage AFTER stanza N at 2N+1 (so p0, the prose before stanza 1, precedes it).
  function unitSortValue(token) {
    const match = UNIT_TOKEN_RE.exec(token)
    if (!match) return null
    const n = Number(match[2])
    return match[1] === 'p' ? 2 * n + 1 : 2 * n
  }

  function unitLabel(token) {
    const match = UNIT_TOKEN_RE.exec(token)
    if (!match) return token
    if (match[1] !== 'p') return match[2]
    return match[2] === '0' ? 'opening prose' : `prose after ${match[2]}`
  }

  function toAddress(book, token) {
    return token === undefined ? `${ADDRESS_PREFIX}${book}` : `${ADDRESS_PREFIX}${book}.${token}`
  }

  function parseBody(address) {
    if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX)) return null
    const rest = address.slice(ADDRESS_PREFIX.length)

    let match = rest.match(/^([a-z0-9-]+)\.(p?\d{1,3})-(?:([a-z0-9-]+)\.)?(p?\d{1,3})$/)
    if (match) {
      const [, book, start, book2, end] = match
      if (book2 !== undefined && book2 !== book) return null
      return { book, unitStart: start, unitEnd: end }
    }

    match = rest.match(/^([a-z0-9-]+)\.(p?\d{1,3})$/)
    if (match) return { book: match[1], unitStart: match[2], unitEnd: match[2] }

    match = rest.match(/^([a-z0-9-]+)$/)
    if (match) return { book: match[1] }

    return null
  }

  function scopeIsOrdered(scope) {
    if (scope.unitStart === undefined) return true
    const start = unitSortValue(scope.unitStart)
    const end = unitSortValue(scope.unitEnd)
    return start !== null && end !== null && start <= end
  }

  /** Canonical-address (and optional endAddress override) -> scope, mirroring the
   *  Odyssey adapter's contract: null for anything unparseable or out of order. */
  function parseAddress(address, endAddress) {
    const start = parseBody(address)
    if (!start || !bookOrdinal.has(start.book) || !scopeIsOrdered(start)) return null
    if (!endAddress) return start
    const end = parseBody(endAddress)
    if (!end || end.book !== start.book) return null
    if ((start.unitStart === undefined) !== (end.unitStart === undefined)) return null
    if (start.unitStart === undefined) return { book: start.book }
    const merged = { book: start.book, unitStart: start.unitStart, unitEnd: end.unitEnd ?? end.unitStart }
    return scopeIsOrdered(merged) ? merged : null
  }

  function toCanonicalAddress(scope) {
    if (scope.unitStart === undefined) return toAddress(scope.book)
    if (scope.unitStart === scope.unitEnd) return toAddress(scope.book, scope.unitStart)
    return `${toAddress(scope.book, scope.unitStart)}-${scope.book}.${scope.unitEnd}`
  }

  function describeScope(scope, providedTitle) {
    const title = providedTitle ?? bookTitle.get(scope.book) ?? scope.book
    if (scope.unitStart === undefined) return title
    const prose = scope.unitStart.startsWith('p') || scope.unitEnd.startsWith('p')
    if (scope.unitStart === scope.unitEnd) {
      return prose ? `${title}, ${unitLabel(scope.unitStart)}` : `${title} ${scope.unitStart}`
    }
    if (prose) return `${title}, ${unitLabel(scope.unitStart)}–${unitLabel(scope.unitEnd)}`
    return `${title} ${scope.unitStart}–${scope.unitEnd}`
  }

  /** Widens a unit scope to its whole book for reading context, keeping the requested
   *  units as focus (same contract as the Odyssey adapter's expandScope). */
  function expandScope(scope) {
    if (!scope || scope.unitStart === undefined) return { scope, focus: null }
    return {
      scope: { book: scope.book },
      focus: {
        start: toAddress(scope.book, scope.unitStart),
        end: toAddress(scope.book, scope.unitEnd ?? scope.unitStart),
      },
    }
  }

  function findBook(parsed, slug) {
    return parsed.books.find((candidate) => candidate.slug === slug) ?? null
  }

  function toReadingUnit(bookSlug, unit) {
    const reading = {
      address: toAddress(bookSlug, unit.unit),
      displayAddress: unit.unit.startsWith('p') ? 'prose' : unit.unit,
      text: unit.text,
    }
    if (unit.footnotes?.length > 0) reading.footnotes = [...unit.footnotes]
    if (unit.spans && unit.spans.length > 0) {
      reading.entities = unit.spans.map((span) => ({ key: span.key, label: span.label, start: span.start, end: span.end }))
    }
    return reading
  }

  /** The units of one parsed book covering a scope, in document order. */
  function passageUnits(book, scope) {
    if (!book || !scope) return []
    let units = book.units
    if (scope.unitStart !== undefined) {
      const start = unitSortValue(scope.unitStart)
      const end = unitSortValue(scope.unitEnd)
      units = units.filter((unit) => {
        const at = unitSortValue(unit.unit)
        return at !== null && at >= start && at <= end
      })
    }
    // A speech line once stood as its own prose passage. It now opens the next stanza, and an
    // address saved to it goes there.
    if (units.length === 0 && scope.unitStart === scope.unitEnd && scope.unitStart?.startsWith('p')) {
      const start = unitSortValue(scope.unitStart)
      const next = book.units.find((unit) => unitSortValue(unit.unit) > start)
      units = next ? [next] : []
    }
    return units.map((unit) => toReadingUnit(book.slug, unit))
  }

  function tableOfContents(parsed) {
    return parsed.books.map((book) => {
      const first = book.units[0]
      const last = book.units[book.units.length - 1]
      return {
        book: book.slug,
        title: book.title,
        units: book.units.length,
        firstAddress: toAddress(book.slug, first.unit),
        lastAddress: toAddress(book.slug, last.unit),
        readingAddress: toAddress(book.slug),
      }
    })
  }

  function navigationContext(parsed, scope) {
    if (!scope) return null
    const index = parsed.books.findIndex((candidate) => candidate.slug === scope.book)
    if (index === -1) return null
    const target = (book) => ({ address: toAddress(book.slug), label: book.title })
    return {
      book: scope.book,
      bookTitle: parsed.books[index].title,
      chapters: [],
      previous: index > 0 ? target(parsed.books[index - 1]) : null,
      next: index < parsed.books.length - 1 ? target(parsed.books[index + 1]) : null,
      nextWithinBook: null,
    }
  }

  /** "Voluspo 32" / "Reginsmol, prose after 9" -- the human display form of one unit. */
  function unitDisplayAddress(bookSlug, token) {
    const title = bookTitle.get(bookSlug) ?? bookSlug
    return token.startsWith('p') ? `${title}, ${unitLabel(token)}` : `${title} ${token}`
  }

  /** The canonical address of one unit token within a book. */
  function unitAddress(bookSlug, token) {
    return toAddress(bookSlug, token)
  }

  function readAllUnits(parsed) {
    const units = []
    for (const book of parsed.books) {
      for (const unit of book.units) {
        const reading = toReadingUnit(book.slug, unit)
        units.push({
          address: reading.address,
          displayAddress: unitDisplayAddress(book.slug, unit.unit),
          text: reading.text,
          book: book.slug,
        })
      }
    }
    return units
  }

  /** Distinct apparatus entities with every address they are attested at (search's
   *  entity documents). Ambiguous or text-unattested apparatus names are excluded --
   *  see edda.mjs finishEntities/attachAttestations. */
  function listEntities(parsed) {
    const entities = []
    for (const entity of parsed.entities) {
      if (entity.ambiguous || (entity.attestations?.length ?? 0) === 0) continue
      entities.push({
        key: entity.key,
        label: entity.label,
        addresses: entity.attestations.map((attestation) => toAddress(attestation.book, attestation.unit)),
      })
    }
    return entities
  }

  function addressSortKey(address) {
    const scope = parseBody(address)
    if (!scope) return null
    const ordinal = bookOrdinal.get(scope.book)
    if (ordinal === undefined) return null
    return [ordinal, scope.unitStart === undefined ? -1 : unitSortValue(scope.unitStart)]
  }

  /** Free-text resolution: a book name (slug, printed title, or curated alias --
   *  folded, unique-prefix tolerated) optionally followed by a stanza/section number
   *  or range ("voluspo 32", "Gylfe 5", "hovamol 76-79", "reginsmol p9"). A raw
   *  canonical address resolves too. */
  function resolveQuery(query) {
    const trimmed = (query ?? '').trim()
    if (!trimmed) return { ok: false, reason: 'unparseable' }

    const canonical = parseAddress(trimmed)
    if (canonical) return resolvedScope(canonical)

    const match = trimmed.match(/^(.+?)(?:[\s.,]+(p?\d{1,3})(?:\s*[-–]\s*(p?\d{1,3}))?)?$/u)
    if (!match) return { ok: false, reason: 'unparseable' }
    const name = lookupKeyOf(match[1])
    if (name.length < 3) return { ok: false, reason: 'unparseable' }
    let slug = lookupNames.get(name)
    if (!slug) {
      const prefixed = [...new Set([...lookupNames.entries()].filter(([candidate]) => candidate.startsWith(name)).map(([, target]) => target))]
      if (prefixed.length !== 1) return { ok: false, reason: 'unparseable' }
      slug = prefixed[0]
    }

    if (match[2] === undefined) return resolvedScope({ book: slug })
    const scope = { book: slug, unitStart: match[2], unitEnd: match[3] ?? match[2] }
    if (!scopeIsOrdered(scope)) return { ok: false, reason: 'out-of-range' }
    return resolvedScope(scope)
  }

  function resolvedScope(scope) {
    return {
      ok: true,
      address: toCanonicalAddress(scope),
      displayAddress: describeScope(scope),
      scope: scope.unitStart === undefined ? 'book' : scope.unitStart === scope.unitEnd ? 'unit' : 'range',
    }
  }

  /**
   * One or more editions per corpus, read from each edition's declared catalog resource
   * (defaulting to the shared `edda-editions` resource for legacy single-edition specs).
   * @param {Array<object>} catalog releaseResourceCatalog (or an equivalent list)
   */
  function editionsMetadata(catalog) {
    const descriptors = []
    for (const spec of editionSpecs) {
      const resource = spec.resourceId
        ? catalog.find((candidate) => candidate.id === spec.resourceId)
        : catalog.find((candidate) => candidate.validator?.kind === 'edda')
      if (!resource) continue
      const descriptor = {
        id: spec.id,
        corpusId,
        label: spec.label,
        language: spec.language,
        scheme,
        rights: resource.rights,
        attribution: resource.attribution,
        sourceName: resource.sourceName,
        resourceId: resource.id,
      }
      if (Array.isArray(spec.assetIds) && spec.assetIds.length > 0) {
        descriptor.assetIds = [...spec.assetIds]
      } else {
        descriptor.assetId = spec.assetId
      }
      descriptors.push(descriptor)
    }
    return descriptors
  }

  function parseEdition(input, descriptor) {
    const spec = descriptor?.id ? editionSpecById.get(descriptor.id) : defaultEditionSpec
    const parsed = typeof spec?.parse === 'function'
      ? spec.parse(input, descriptor)
      : parse(Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? ''))
    if (parsed && typeof parsed === 'object' && !parsed.editionId) {
      return { ...parsed, editionId: descriptor?.id ?? spec?.id ?? parsed.edition }
    }
    return parsed
  }

  /**
   * Decorates units' apparatus-derived entity spans with a graph node id via the
   * injected normalized-name resolver (graph-service's corpusReadingLookups bag). A
   * span that does not resolve to exactly one node keeps no nodeId; a missing
   * resolver leaves units untouched (mirrors decorateOdysseyUnits).
   */
  async function decorateUnits(units, resolveEntityId) {
    if (!resolveEntityId) return units
    const decorated = []
    for (const unit of units) {
      if (!unit.entities || unit.entities.length === 0) {
        decorated.push(unit)
        continue
      }
      const entities = []
      for (const entity of unit.entities) {
        const nodeId = await resolveEntityId(entity.label, entity.key)
        entities.push(nodeId ? { ...entity, nodeId } : { ...entity })
      }
      decorated.push({ ...unit, entities })
    }
    return decorated
  }

  function unavailableLink(baseAddress, targetEditionId, evidence, reason) {
    return {
      baseAddress,
      targetEditionId,
      targetAddresses: [],
      kind: 'unavailable',
      confidence: 'high',
      evidence,
      reason,
      alternatives: [],
    }
  }

  /**
   * Aligns a base canonical Edda address onto one or more target editions.
   * - Legacy single-translation mode (`targetOrIds` is an array of edition IDs): every
   *   target honestly answers `'unavailable'`.
   * - Multi-edition mode (`targetOrIds` is a `Map<editionId, parsedEdition | null>`):
   *   aligns on the shared canonical poem slug and stanza/prose token (mirroring
   *   `odyssey-adapter.mjs`), honestly answering `'unavailable'` when the target edition
   *   is the base edition itself or omits that poem/stanza (e.g. *Atlemål* in Nynorsk).
   */
  function alignment(baseAddress, targetOrIds, options = {}) {
    if (Array.isArray(targetOrIds)) {
      return targetOrIds.map((targetEditionId) => unavailableLink(
        baseAddress,
        targetEditionId,
        `${label} single-translation edition`,
        `Only one ${label} translation is installed, so there is no second edition to align with.`,
      ))
    }

    const scope = parseAddress(baseAddress)
    const baseEditionId = options?.baseEditionId ?? null
    const results = []
    for (const [targetEditionId, targetParsed] of targetOrIds) {
      if (baseEditionId && targetEditionId === baseEditionId) {
        results.push(unavailableLink(
          baseAddress,
          targetEditionId,
          `${label} canonical poem and stanza numbering`,
          'Select a second edition to align with rather than the base edition itself.',
        ))
        continue
      }
      if (!scope || !targetParsed) {
        results.push(unavailableLink(
          baseAddress,
          targetEditionId,
          `${label} canonical poem and stanza numbering`,
          `${baseAddress} cannot be aligned with ${targetEditionId}.`,
        ))
        continue
      }
      const targetBook = findBook(targetParsed, scope.book)
      if (!targetBook) {
        results.push(unavailableLink(
          baseAddress,
          targetEditionId,
          `${label} canonical poem and stanza numbering`,
          `${bookTitle.get(scope.book) ?? scope.book} is not present in this edition.`,
        ))
        continue
      }
      if (scope.unitStart === undefined) {
        results.push({
          baseAddress,
          targetEditionId,
          targetAddresses: [toAddress(scope.book)],
          kind: 'one-to-one',
          confidence: 'high',
          evidence: `${label} canonical poem slug`,
          alternatives: [],
        })
        continue
      }
      const matchedUnits = passageUnits(targetBook, scope)
      if (matchedUnits.length === 0) {
        results.push(unavailableLink(
          baseAddress,
          targetEditionId,
          `${label} canonical poem and stanza numbering`,
          `${describeScope(scope)} is not present in this edition.`,
        ))
        continue
      }
      const targetAddresses = matchedUnits.map((unit) => unit.address)
      const kind = targetAddresses.length === 1 && scope.unitStart === scope.unitEnd ? 'one-to-one' : 'one-to-many'
      results.push({
        baseAddress,
        targetEditionId,
        targetAddresses,
        kind,
        confidence: 'high',
        evidence: `${label} canonical poem and stanza numbering`,
        alternatives: [],
      })
    }
    return results
  }

  return {
    corpusId,
    scheme,
    label,
    editionsMetadata,
    parseEdition,
    tableOfContents,
    parseAddress,
    toCanonicalAddress,
    describeScope,
    expandScope,
    navigationContext,
    readAllUnits,
    resolveQuery,
    addressSortKey,
    listEntities,
    findBook,
    passageUnits,
    decorateUnits,
    alignment,
    unitAddress,
    unitDisplayAddress,
  }
}
