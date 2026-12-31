import { targetKey } from './note-format.mjs'
import { NotesStoreError } from './safe-files.mjs'

const GROUP_ORDER = ['passages', 'highlights', 'notes', 'people', 'places', 'more']

// The name a reader knows a book by: its Work's title, or the corpus when that is the book.
function bookTitle(corpus, workId) {
  return corpus.works?.find((work) => work.id === workId)?.title ?? corpus.label
}

export class LinkResolver {
  constructor(notesStore, corpusService, graphService) {
    this.notesStore = notesStore
    this.corpusService = corpusService
    this.graphService = graphService
  }

  async suggest(query, { limit = 24 } = {}) {
    if (typeof query !== 'string' || query.length > 200) throw new NotesStoreError('invalid-shape', 'q must contain at most 200 characters.')
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new NotesStoreError('invalid-shape', 'limit must be an integer from 1 to 100.')
    const trimmed = query.trim()
    const corpora = await this.corpusService.listCorpora()
    const groups = new Map(GROUP_ORDER.map((group) => [group, []]))

    if (trimmed) {
      for (const corpus of corpora) {
        for (const work of corpus.works ?? [{ id: corpus.id, title: corpus.label }]) {
          const installed = corpus.editions.filter((edition) => edition.installed && (edition.workId ?? corpus.id) === work.id)
          if (installed.length === 0) continue
          try {
            const resolved = await this.corpusService.resolve(corpus.id, trimmed, work.id)
            if (resolved?.ok) groups.get('passages').push(await this.#withCount({
              target: { kind: 'reference', corpusId: corpus.id, workId: work.id, start: resolved.address, end: resolved.address },
              group: 'passages', label: resolved.displayAddress, detail: work.title, editionCount: installed.length,
            }, 0))
          } catch {}
        }
      }
    }

    const index = await this.notesStore.getIndex()
    const highlights = await this.notesStore.listHighlights()
    const highlighters = new Map((await this.notesStore.listHighlighters()).map((item) => [item.id, item]))
    const collections = new Map((await this.notesStore.listCollections()).map((item) => [item.id, item]))

    for (const highlight of highlights) {
      const rank = matchRank(highlight.quote.exact, trimmed, !trimmed)
      if (rank === null) continue
      const marker = highlighters.get(highlight.highlighterId)
      const canonicalDisplay = await this.#displayReference(highlight.corpusId, highlight.canonicalStart)
      groups.get('highlights').push(await this.#withCount({
        target: { kind: 'highlight', highlightId: highlight.id }, group: 'highlights', label: clip(highlight.quote.exact, 80),
        detail: `${marker?.label ?? 'Highlighter'} · ${canonicalDisplay}`,
      }, rank, highlight.updatedAt))
    }

    for (const note of index.documents) {
      let rank = matchRank(note.title, trimmed, !trimmed)
      if (rank === null && trimmed && note.markdown.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase())) rank = 3
      if (rank === null) continue
      groups.get('notes').push(await this.#withCount({
        target: { kind: 'note', noteId: note.id }, group: 'notes', label: note.title || 'Untitled note',
        detail: collections.get(note.collectionId)?.title ?? 'Unfiled',
      }, rank, note.updatedAt))
    }

    if (trimmed) for (const corpus of corpora) {
      try {
        const page = await this.graphService.listEntities(corpus.id, { query: trimmed, cap: 6 })
        for (const entity of page.entities ?? []) {
          const group = entity.kind === 'person' ? 'people' : entity.kind === 'place' ? 'places' : 'more'
          const rank = matchRank(entity.label, trimmed) ?? 3
          groups.get(group).push(await this.#withCount({
            target: { kind: 'entity', entityId: entity.id }, group, label: entity.label,
            detail: `${bookTitle(corpus, entity.workId)}${entity.anchor ? ` · ${entity.anchor}` : ''}`, entityKind: entity.kind,
          }, rank))
        }
      } catch {}
    }

    const suggestions = []
    for (const group of GROUP_ORDER) {
      const entries = groups.get(group)
      entries.sort(compareCandidates)
      for (const entry of entries.slice(0, 6)) {
        if (suggestions.length >= limit) break
        const { rank: _rank, recent: _recent, ...suggestion } = entry
        suggestions.push(suggestion)
      }
      if (suggestions.length >= limit) break
    }
    return { query: trimmed, suggestions, indexing: false }
  }

  async context(noteId) {
    const note = await this.notesStore.getNote(noteId)
    if (!note) throw new NotesStoreError('not-found', `Note ${noteId} was not found.`)
    const index = await this.notesStore.getIndex()
    const links = []
    for (const link of index.linksByNote.get(noteId) ?? []) links.push(await this.#resolveLink(link))
    const backlinks = (index.backlinksByTarget.get(`note|${noteId}`) ?? []).filter((item) => item.noteId !== noteId)
    return { note, links, backlinks, noteMarks: index.marksByNote.get(noteId) ?? [] }
  }

  async #resolveLink(link) {
    const base = {
      id: link.form === 'inline' ? `inline:${link.position}` : link.id,
      form: link.form, target: link.target, label: link.label, detail: '', availability: 'unavailable',
    }
    if (link.annotation !== undefined) base.annotation = link.annotation
    if (link.target.kind === 'note') {
      const note = await this.notesStore.getNote(link.target.noteId)
      return note ? { ...base, detail: 'Note', availability: 'available' } : { ...base, detail: 'Note', unavailableReason: 'This note was deleted.' }
    }
    if (link.target.kind === 'highlight') {
      const highlight = await this.notesStore.getHighlight(link.target.highlightId)
      if (!highlight) return { ...base, detail: 'Highlight', unavailableReason: 'This highlight was removed.' }
      const markers = await this.notesStore.listHighlighters()
      const corpora = await this.corpusService.listCorpora()
      const corpus = corpora.find((item) => item.id === highlight.corpusId)
      const edition = corpus?.editions.find((item) => item.id === highlight.editionId)
      // Named where it was marked ("John 3:18"), so a note can show the place rather than the
      // words it stored when the highlight was added.
      const [named] = await this.labelHighlights([highlight])
      return { ...base, detail: `${markers.find((item) => item.id === highlight.highlighterId)?.label ?? 'Highlighter'} · ${edition?.label ?? highlight.editionId}`, availability: 'available', highlight: named }
    }
    if (link.target.kind === 'reference') {
      const corpora = await this.corpusService.listCorpora()
      const corpus = corpora.find((item) => item.id === link.target.corpusId)
      const editions = corpus?.editions.filter((item) => item.installed && (item.workId ?? corpus.id) === link.target.workId) ?? []
      const title = corpus ? bookTitle(corpus, link.target.workId) : 'Collection'
      if (!corpus || editions.length === 0) return { ...base, detail: title, unavailableReason: 'This collection is not installed.' }
      // A canonical passage is available when at least one installed edition can actually
      // show it. The count says how many can, so an edition that lacks the passage (a
      // different canon, a missing book) is never counted as a place to read it.
      const range = link.target.end !== link.target.start ? link.target.end : undefined
      let editionCount = 0
      for (const edition of editions) {
        try {
          const passage = await this.corpusService.passage(corpus.id, [edition.id], link.target.start, range)
          if (passage.editions.some((entry) => entry.units.length > 0)) editionCount += 1
        } catch {}
      }
      if (editionCount > 0) return { ...base, detail: title, availability: 'available', editionCount }
      return { ...base, detail: title, unavailableReason: 'None of your installed editions has this passage.' }
    }
    if (link.target.kind === 'feature') {
      const kind = {
        realm: 'Realm',
        city: 'City',
        find: 'Archaeological find',
        landscape: 'Landscape',
      }[link.target.featureKind]
      const year = link.target.year === undefined ? '' : ` · ${formatHistoricalYear(link.target.year)}`
      return { ...base, label: link.target.label, detail: `${kind}${year}`, availability: 'available' }
    }
    const found = await this.#findEntity(link.target.entityId)
    return found ? { ...base, detail: bookTitle(found.corpus, found.entity.workId), availability: 'available', entityKind: found.entity.kind } : { ...base, detail: 'Entity', unavailableReason: 'This item is not installed.' }
  }

  async #findEntity(id) {
    const corpora = await this.corpusService.listCorpora()
    for (const corpus of corpora) {
      try {
        const page = await this.graphService.listEntities(corpus.id, { query: '', cap: 100, offset: 0 })
        let entity = page.entities?.find((item) => item.id === id)
        let offset = 100
        while (!entity && page.truncated && offset < page.total) {
          const next = await this.graphService.listEntities(corpus.id, { query: '', cap: 100, offset })
          entity = next.entities?.find((item) => item.id === id); if (entity) break
          offset += 100
        }
        if (entity) return { corpus, entity }
      } catch {}
    }
    return null
  }

  // Each highlight with the reader-facing names of where it starts and ends ("John 3:18",
  // "Chapter 49, paragraph 3"), as the book's own adapter names them. A name that cannot be
  // resolved is left out, never guessed.
  async labelHighlights(highlights) {
    const names = new Map()
    const nameOf = async (corpusId, address) => {
      const key = `${corpusId}\u0000${address}`
      if (!names.has(key)) names.set(key, this.#resolvedDisplay(corpusId, address))
      return names.get(key)
    }
    return Promise.all(highlights.map(async (highlight) => {
      const [startLabel, endLabel] = await Promise.all([nameOf(highlight.corpusId, highlight.canonicalStart), nameOf(highlight.corpusId, highlight.canonicalEnd)])
      return startLabel && endLabel ? { ...highlight, startLabel, endLabel } : highlight
    }))
  }

  // The book's own address first ("historical-literature:prose:mhudi/c9/u3"), then the part after
  // its book and scheme ("JHN.3.18"), the form a book that reads typed references expects.
  async #resolvedDisplay(corpusId, address) {
    const queries = [address]
    if (address.startsWith(`${corpusId}:`)) {
      const rest = address.slice(corpusId.length + 1)
      if (rest.includes(':')) queries.push(rest.slice(rest.indexOf(':') + 1))
    }
    for (const query of queries) {
      try { const resolved = await this.corpusService.resolve(corpusId, query); if (resolved?.ok && resolved.displayAddress) return resolved.displayAddress } catch {}
    }
    return null
  }

  async #displayReference(corpusId, address) {
    try { const resolved = await this.corpusService.resolve(corpusId, address); if (resolved?.ok) return resolved.displayAddress } catch {}
    return displayAddress(address)
  }

  async #withCount(value, rank, recent = '') {
    return { ...value, linkedNoteCount: await this.notesStore.linkedNoteCount(value.target), rank, recent }
  }
}

function matchRank(value, query, recentWhenEmpty = false) {
  if (!query) return recentWhenEmpty ? 4 : null
  const candidate = String(value).trim().toLocaleLowerCase(); const wanted = query.toLocaleLowerCase()
  if (candidate === wanted) return 0
  if (candidate.startsWith(wanted)) return 1
  if (candidate.includes(wanted)) return 2
  return null
}

function compareCandidates(a, b) {
  return a.rank - b.rank || (a.rank === 4 ? b.recent.localeCompare(a.recent) : 0) || a.label.localeCompare(b.label, 'en') || targetKey(a.target).localeCompare(targetKey(b.target))
}

function clip(value, maximum) { const points = Array.from(value); return points.length <= maximum ? value : `${points.slice(0, maximum - 1).join('')}…` }
function displayAddress(address) { const tail = String(address).split(':').at(-1); return tail || address }
function formatHistoricalYear(year) { return year <= 0 ? `${1 - year} BCE` : `${year} CE` }
