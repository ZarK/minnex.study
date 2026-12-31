// The corpus adapter for chaptered prose. One adapter reads every Work in the corpus from a Work
// table (server/corpus/historical-literature-works.mjs): nothing here knows an author, a series
// or a source format, and a new book is a new row in that table.
//
// Addresses are `{corpus}:prose:{work}/{division path}[/u{unit}]`, with only the divisions the
// edition prints: "historical-literature:prose:war-and-peace/b1/p2/c3/u7". A range stays inside
// one reading division of one Work: ".../c3/u7-u12".

import { chapteredDivisionTree, divisionPathLabel, parseChapteredEdition, printedDivisionLabels } from './chaptered-prose.mjs'
import {
  NAME_PACK_ASSET_ID,
  annotateFromPack,
  isNorseProjectionLanguage,
  loadReviewedWorkNamePackSync,
  namePackAssetOf,
  namePackClaims,
  readNamePack,
} from './work-names.mjs'

const UNIT_TOKEN_RE = /^\d{1,5}$/u
const WORK_ID_RE = /^[a-z0-9][a-z0-9-]*$/u
// A division segment is a numbered one (b1, c15, p2, v1, c121a, and s4 for a section) or a name of
// three or more letters, digits and hyphens that is not a numbered segment with extra letters
// (epilogue, c1-argument, remains-of-books-30-35; not c121ab).
const DIVISION_SEGMENT_RE = /^(?:[vbpcs]\d{1,4}[a-z]?|(?![vbpcs]\d+[a-z]*$)[a-z][a-z0-9-]{2,})$/u

export function buildChapteredProseAdapter({ corpusId, label, works }) {
  const scheme = 'prose'
  const addressPrefix = `${corpusId}:${scheme}:`
  // The labels each edition prints for its divisions, by Work and edition, refreshed whenever the
  // edition is read again (after an update, for one). Editions without them are labelled from
  // their paths.
  const printedLabels = new Map()

  function rememberLabels(workId, editionId, labels) {
    if (!printedLabels.has(workId)) printedLabels.set(workId, new Map())
    if (labels) printedLabels.get(workId).set(editionId, labels)
    else printedLabels.get(workId).delete(editionId)
  }

  // The labels to use: the given edition's own; with no edition at hand, those of the Work's
  // first edition in its table that has been read, so an address is always described one way.
  function labelsFor(work, parsed) {
    if (parsed) return parsed.divisionLabels ?? null
    const byEdition = printedLabels.get(work)
    if (!byEdition || byEdition.size === 0) return null
    const editions = works.find((candidate) => candidate.id === work)?.editions ?? []
    for (const edition of editions) if (byEdition.has(edition.id)) return byEdition.get(edition.id)
    return null
  }

  function pathLabel(work, path, parsed) {
    return labelsFor(work, parsed)?.get(path) ?? divisionPathLabel(path)
  }

  function spineOrdinalsFor(work) {
    const ordinals = new Map()
    for (const edition of work.editions) {
      for (const path of edition.spinePaths ?? []) {
        if (!ordinals.has(path)) ordinals.set(path, ordinals.size)
      }
    }
    return ordinals
  }

  function parseBody(address) {
    if (typeof address !== 'string' || !address.startsWith(addressPrefix)) return null
    const [work, ...segments] = address.slice(addressPrefix.length).split('/')
    if (!WORK_ID_RE.test(work ?? '') || segments.length === 0) return null
    let unitStart
    let unitEnd
    const unitMatch = segments.at(-1).match(/^u(\d{1,5})(?:-u(\d{1,5}))?$/u)
    if (unitMatch) {
      segments.pop()
      unitStart = unitMatch[1]
      unitEnd = unitMatch[2] ?? unitMatch[1]
    }
    if (segments.length === 0 || !segments.every((segment) => DIVISION_SEGMENT_RE.test(segment))) return null
    const book = segments.join('/')
    return unitStart === undefined ? { work, book } : { work, book, unitStart, unitEnd }
  }

  function ordered(scope) {
    if (scope.unitStart === undefined) return true
    return UNIT_TOKEN_RE.test(scope.unitStart)
      && UNIT_TOKEN_RE.test(scope.unitEnd)
      && Number(scope.unitStart) <= Number(scope.unitEnd)
  }

  function parseAddress(address, endAddress) {
    const start = parseBody(address)
    if (!start || !ordered(start)) return null
    if (!endAddress) return start
    const end = parseBody(endAddress)
    if (!end || end.work !== start.work || end.book !== start.book) return null
    if ((start.unitStart === undefined) !== (end.unitStart === undefined)) return null
    if (start.unitStart === undefined) return { work: start.work, book: start.book }
    const merged = { ...start, unitEnd: end.unitEnd }
    return ordered(merged) ? merged : null
  }

  function workOfScope(scope) {
    return scope?.work ?? null
  }

  function bookAddress(work, book) {
    return `${addressPrefix}${work}/${book}`
  }

  function unitAddress(work, book, token) {
    return `${bookAddress(work, book)}/u${token}`
  }

  function toCanonicalAddress(scope) {
    if (scope.unitStart === undefined) return bookAddress(scope.work, scope.book)
    if (scope.unitStart === scope.unitEnd) return unitAddress(scope.work, scope.book, scope.unitStart)
    return `${unitAddress(scope.work, scope.book, scope.unitStart)}-u${scope.unitEnd}`
  }

  function unitDisplayAddress(book, token, work, parsed) {
    return `${work ? pathLabel(work, book, parsed) : divisionPathLabel(book)}, paragraph ${Number(token)}`
  }

  // `parsed` is the edition the scope is shown in, when the caller has one.
  function describeScope(scope, providedTitle, parsed) {
    const printed = labelsFor(scope.work, parsed)?.get(scope.book)
    // A nested chapter's own title ("Chapter 1") says nothing without the parts above it.
    if (scope.unitStart === undefined) return printed ?? (scope.book.includes('/') ? divisionPathLabel(scope.book) : providedTitle ?? divisionPathLabel(scope.book))
    const name = printed ?? divisionPathLabel(scope.book)
    if (scope.unitStart === scope.unitEnd) return `${name}, paragraph ${Number(scope.unitStart)}`
    return `${name}, paragraphs ${Number(scope.unitStart)}–${Number(scope.unitEnd)}`
  }

  function expandScope(scope) {
    if (!scope || scope.unitStart === undefined) return { scope, focus: null }
    return {
      scope: { work: scope.work, book: scope.book },
      focus: {
        start: unitAddress(scope.work, scope.book, scope.unitStart),
        end: unitAddress(scope.work, scope.book, scope.unitEnd ?? scope.unitStart),
      },
    }
  }

  function findBook(parsed, slug) {
    return parsed.books.find((book) => book.slug === slug) ?? null
  }

  function toReadingUnit(work, bookSlug, unit) {
    const reading = {
      address: unitAddress(work, bookSlug, unit.unit),
      displayAddress: unit.unit,
      text: unit.text,
    }
    if (unit.spans && unit.spans.length > 0) {
      reading.entities = unit.spans.map((span) => ({
        key: span.key,
        label: span.label,
        start: span.start,
        end: span.end,
      }))
    }
    if (unit.paragraphStyle) reading.paragraphStyle = unit.paragraphStyle
    if (unit.footnotes?.length > 0) reading.footnotes = [...unit.footnotes]
    return reading
  }

  function passageUnits(book, scope) {
    if (!book || !scope) return []
    let units = book.units
    if (scope.unitStart !== undefined) {
      const start = Number(scope.unitStart)
      const end = Number(scope.unitEnd)
      units = units.filter((unit) => Number(unit.unit) >= start && Number(unit.unit) <= end)
    }
    return units.map((unit) => toReadingUnit(scope.work, book.slug, unit))
  }

  function tableOfContents(parsed) {
    return parsed.books.map((book) => ({
      book: book.slug,
      title: book.title,
      units: book.units.length,
      firstAddress: unitAddress(parsed.workId, book.slug, book.units[0].unit),
      lastAddress: unitAddress(parsed.workId, book.slug, book.units.at(-1).unit),
      readingAddress: bookAddress(parsed.workId, book.slug),
    }))
  }

  function divisionTree(parsed) {
    const withAddresses = (division) => (division.children
      ? { ...division, children: division.children.map(withAddresses) }
      : { ...division, address: bookAddress(parsed.workId, division.book) })
    return chapteredDivisionTree(parsed).map(withAddresses)
  }

  function navigationContext(parsed, scope) {
    if (!scope) return null
    const index = parsed.books.findIndex((book) => book.slug === scope.book)
    if (index === -1) return null
    const target = (book) => ({ address: bookAddress(parsed.workId, book.slug), label: book.title })
    return {
      book: scope.book,
      bookTitle: parsed.books[index].title,
      chapters: [],
      previous: index > 0 ? target(parsed.books[index - 1]) : null,
      next: index < parsed.books.length - 1 ? target(parsed.books[index + 1]) : null,
      nextWithinBook: null,
    }
  }

  function readAllUnits(parsed) {
    const units = []
    for (const book of parsed.books) {
      for (const unit of book.units) {
        units.push({
          address: unitAddress(parsed.workId, book.slug, unit.unit),
          displayAddress: unitDisplayAddress(book.slug, unit.unit, parsed.workId, parsed),
          text: unit.text,
          book: book.slug,
        })
      }
    }
    return units
  }

  function listEntities(parsed) {
    const entities = []
    for (const entity of parsed.entities ?? []) {
      if (entity.ambiguous || (entity.attestations?.length ?? 0) === 0) continue
      entities.push({
        key: entity.key,
        label: entity.label,
        addresses: entity.attestations.map((attestation) => unitAddress(parsed.workId, attestation.book, attestation.unit)),
      })
    }
    return entities
  }

  function addressSortKey(address) {
    const scope = parseBody(address)
    if (!scope) return null
    const work = works.findIndex((candidate) => candidate.id === scope.work)
    // A division's place in reading order, across every edition of the Work.
    const ordinal = work === -1 ? undefined : spineOrdinalsFor(works[work]).get(scope.book)
    if (ordinal === undefined) return null
    return [work, ordinal, scope.unitStart === undefined ? -1 : Number(scope.unitStart)]
  }

  function buildTocIndex(parsed) {
    const books = new Map()
    const claims = new Map()
    const claim = (name, slug) => {
      if (!claims.has(name)) claims.set(name, new Set())
      claims.get(name).add(slug)
    }
    for (const book of parsed.books) {
      books.set(book.slug, { title: book.title, units: book.units.length })
      claim(book.title.replace(/^[^:]*:\s*/u, '').toLocaleLowerCase('en-US'), book.slug)
      claim(book.title.toLocaleLowerCase('en-US'), book.slug)
      claim(divisionPathLabel(book.slug).replaceAll(',', '').toLocaleLowerCase('en-US'), book.slug)
      const printed = parsed.divisionLabels?.get(book.slug)
      if (printed) claim(printed.replaceAll(',', '').toLocaleLowerCase('en-US'), book.slug)
    }
    // A name several divisions share (War and Peace has fifteen chapters 3) names none of them.
    const titles = new Map([...claims].filter(([, slugs]) => slugs.size === 1).map(([name, [slug]]) => [name, slug]))
    return { work: parsed.workId, books, titles, labels: parsed.divisionLabels ?? null }
  }

  function scopeWithinIndex(scope, tocIndex) {
    if (!tocIndex) return true
    const book = tocIndex.books.get(scope.book)
    if (!book) return false
    if (scope.unitStart === undefined) return true
    return Number(scope.unitStart) >= 1 && Number(scope.unitEnd) <= book.units
  }

  function resolvedScope(scope, tocIndex) {
    if (!scopeWithinIndex(scope, tocIndex)) return { ok: false, reason: 'out-of-range' }
    const title = tocIndex?.books.get(scope.book)?.title
    return {
      ok: true,
      address: toCanonicalAddress(scope),
      displayAddress: describeScope(scope, title, tocIndex ? { divisionLabels: tocIndex.labels } : undefined),
      scope: scope.unitStart === undefined ? 'book' : scope.unitStart === scope.unitEnd ? 'unit' : 'range',
    }
  }

  function resolveQuery(query, tocIndex) {
    const trimmed = (query ?? '').trim()
    if (!trimmed) return { ok: false, reason: 'unparseable' }
    if (!tocIndex) return { ok: false, reason: 'unparseable' }
    const work = tocIndex.work
    // The reader strips the corpus prefix before asking for a friendly label, so the bare
    // address body ("three-musketeers/c20/u1") resolves exactly as the full canonical one does.
    const canonical = parseAddress(trimmed) ?? parseAddress(`${addressPrefix}${trimmed}`)
    if (canonical) {
      return canonical.work === work ? resolvedScope(canonical, tocIndex) : { ok: false, reason: 'unparseable' }
    }

    const simple = trimmed.toLocaleLowerCase('en-US').replaceAll(',', '')
    const titleSlug = tocIndex.titles.get(simple)
    if (titleSlug) return resolvedScope({ work, book: titleSlug }, tocIndex)
    if (tocIndex.books.has(simple)) return resolvedScope({ work, book: simple }, tocIndex)

    let match = simple.match(/^(?:chapter|ch\.?)\s+(\d+)(?:\s+paragraph\s+(\d{1,5}))?$/u)
    if (match) {
      const scope = { work, book: `c${Number(match[1])}` }
      if (match[2]) Object.assign(scope, { unitStart: match[2], unitEnd: match[2] })
      return resolvedScope(scope, tocIndex)
    }
    match = simple.match(/^(\d+)(?:[.:](\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?)?$/u)
    if (match) {
      const scope = { work, book: `c${Number(match[1])}` }
      if (match[2]) Object.assign(scope, { unitStart: match[2], unitEnd: match[3] ?? match[2] })
      if (!ordered(scope)) return { ok: false, reason: 'out-of-range' }
      return resolvedScope(scope, tocIndex)
    }
    return { ok: false, reason: 'unparseable' }
  }

  function installedEditions(catalog) {
    const resourceIds = new Set(catalog.map((resource) => resource.id))
    return works.flatMap((work) => work.editions.filter((edition) => resourceIds.has(edition.resourceId)).map((edition) => ({ work, edition })))
  }

  function worksMetadata(catalog) {
    const known = installedEditions(catalog)
    return works
      .map((work) => ({
        id: work.id,
        corpusId,
        title: work.title,
        ...(work.originalTitle ? { originalTitle: work.originalTitle } : {}),
        authors: [...work.authors],
        originalLanguage: work.originalLanguage,
        ...(work.firstPublished ? { firstPublished: work.firstPublished } : {}),
        ...(work.series ? { series: { ...work.series } } : {}),
        editionIds: known.filter((entry) => entry.work === work).map((entry) => entry.edition.id),
      }))
      .filter((work) => work.editionIds.length > 0)
  }

  function editionsMetadata(catalog) {
    return installedEditions(catalog).map(({ work, edition }) => {
      const resource = catalog.find((candidate) => candidate.id === edition.resourceId)
      return {
        id: edition.id,
        corpusId,
        workId: work.id,
        label: edition.label,
        language: edition.language,
        scheme,
        rights: resource.rights,
        attribution: resource.attribution,
        sourceName: resource.sourceName,
        resourceId: edition.resourceId,
        assetId: edition.assetIds[0],
        // The names pack of the resource is read with the text it was built from, so reading, the graph and
        // the atlas see it exactly when the edition is installed.
        assetIds: [...edition.assetIds, ...(namePackAssetOf(resource) ? [NAME_PACK_ASSET_ID] : [])],
        // A copy installed before its resource carried a pack reads as plain text until it is updated.
        ...(namePackAssetOf(resource) ? { optionalAssetIds: [NAME_PACK_ASSET_ID] } : {}),
      }
    })
  }

  function editionRecord(workId, editionId) {
    const edition = works.find((work) => work.id === workId)?.editions.find((candidate) => candidate.id === editionId)
    if (!edition) throw new Error(`${editionId} is not an edition of ${workId}.`)
    return edition
  }

  // An edition is its whole spine. A missing file is refused by name rather than parsed as an
  // empty chapter, so an incomplete install can never read as a shorter book. A Work with a reviewed
  // list marks its names from it; any other Work marks the names its installed pack holds, and a
  // sibling Norse edition (`nob`/`nno`/`isl`/`non`) projects the Work's canonical pack onto its text.
  function parseEdition(assets, descriptor) {
    const edition = editionRecord(descriptor.workId, descriptor.id)
    const files = new Map(assets.map((asset) => [asset.assetId, asset.bytes]))
    const parsed = parseChapteredEdition(edition, files)
    parsed.workId = descriptor.workId
    const language = edition.language ?? descriptor.language ?? parsed.language ?? parsed.edition?.language ?? null
    if (language && !parsed.language) parsed.language = language
    if (edition.id && !parsed.editionId) parsed.editionId = edition.id
    const labels = printedDivisionLabels(parsed)
    rememberLabels(descriptor.workId, descriptor.id, labels)
    const names = files.get(NAME_PACK_ASSET_ID)
    const installedPack = names ? readNamePack(names) : null
    let canonicalPack = installedPack
    if (!canonicalPack && !edition.annotate && isNorseProjectionLanguage(language)) {
      const reviewed = loadReviewedWorkNamePackSync(descriptor.workId)
      if (reviewed && reviewed.editionId !== edition.id) canonicalPack = reviewed
    }
    const result = edition.annotate
      ? edition.annotate(parsed, { language, editionId: edition.id })
      : canonicalPack
        ? annotateFromPack(parsed, canonicalPack, edition.id, { language })
        : parsed
    if (installedPack && !result.namePack && edition.id === installedPack.editionId) {
      result.namePack = namePackClaims(installedPack)
    }
    if (labels) result.divisionLabels = labels
    return result
  }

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
        const nodeId = await resolveEntityId(entity.label, entity.key, parseAddress(unit.address)?.work)
        entities.push(nodeId ? { ...entity, nodeId } : { ...entity })
      }
      decorated.push({ ...unit, entities })
    }
    return decorated
  }

  // The period the book is set in, from its own subject headings (settingPeriodFromSubjects),
  // or null when they give none.
  function settingPeriod(parsed) {
    return parsed?.edition?.settingPeriod ?? null
  }

  // Paragraphs are never aligned by position: without reviewed structural evidence a pair of
  // editions honestly reports no alignment.
  function alignment(baseAddress, targetEditionIds) {
    return targetEditionIds.map((targetEditionId) => ({
      baseAddress,
      targetEditionId,
      targetAddresses: [],
      kind: 'unavailable',
      confidence: 'high',
      evidence: 'No reviewed alignment between these editions',
      reason: 'These editions have no reviewed paragraph alignment, so a match by position would be a guess.',
      alternatives: [],
    }))
  }

  return {
    corpusId,
    scheme,
    label,
    get workIds() {
      return works.map((work) => work.id)
    },
    worksMetadata,
    editionsMetadata,
    parseEdition,
    tableOfContents,
    divisionTree,
    parseAddress,
    workOfScope,
    toCanonicalAddress,
    describeScope,
    expandScope,
    navigationContext,
    readAllUnits,
    resolveQuery,
    buildTocIndex,
    addressSortKey,
    listEntities,
    findBook,
    passageUnits,
    decorateUnits,
    settingPeriod,
    alignment,
    unitAddress,
    unitDisplayAddress,
  }
}
