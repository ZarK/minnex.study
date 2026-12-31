import { lstat, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { appendAll } from '../array-safe.mjs'
import { isUlid, ulid } from '../ulid.mjs'
import { buildAnchor, HIGHLIGHT_LIMIT_EXPLANATION, resolveAnchor } from './highlight-anchors.mjs'
import { appendNoteMarkdown, excerptOf, extractInlineLinks, extractNoteMarks, isValidTarget, NOTE_FORMAT, NOTE_VERSION, parseNoteFile, renderNoteFile, targetKey, uriToTarget } from './note-format.mjs'
import { atomicWriteJson, atomicWriteText, ensureContainedDirectory, NotesStoreError, readBoundedTextFile } from './safe-files.mjs'

const NOTE_MAX_BYTES = 8_000_000
const JSON_MAX_BYTES = 8_000_000
const TITLE_MAX = 300
const TAG_MAX = 200
const TAG_COUNT_MAX = 100
const LINK_COUNT_MAX = 5_000
const ANNOTATION_MAX = 4_000
const APPEARANCES = new Set(['amber', 'moss', 'sky', 'clay', 'rose', 'plum'])
// The most highlights one removal or restore may carry.
const HIGHLIGHT_BATCH_MAX = 1_000

export { HIGHLIGHT_LIMIT_EXPLANATION, NotesStoreError }

export class NotesStore {
  constructor(libraryStore, corpusService) {
    this.libraryStore = libraryStore
    this.corpusService = corpusService
    this.rootDirectory = libraryStore.rootDirectory
    this.writeQueue = Promise.resolve()
    this.index = null
  }

  async initialize() {
    this.notebookDirectory = await ensureContainedDirectory(this.rootDirectory, 'notebook')
    this.notesDirectory = await ensureContainedDirectory(this.notebookDirectory, 'notes')
    this.trashDirectory = await ensureContainedDirectory(this.notebookDirectory, '.trash')
    await this.#writeDefaultsIfMissing('collections.json', { version: 1, collections: [] })
    await this.#writeDefaultsIfMissing('highlights.json', { version: 1, highlights: [] })
    const now = new Date().toISOString()
    await this.#writeDefaultsIfMissing('highlighters.json', {
      version: 1,
      highlighters: [
        highlighter('Promises', 'amber', '0000', now),
        highlighter('Questions', 'moss', '0001', now),
        highlighter('People', 'sky', '0002', now),
        highlighter('Places', 'clay', '0003', now),
      ],
    })
  }

  async createNote(input = {}) {
    assertRecord(input, 'A note requires an object.')
    const id = input.id === undefined ? ulid() : assertUlid(input.id, 'note')
    const now = new Date().toISOString()
    const document = {
      id, format: NOTE_FORMAT, version: NOTE_VERSION,
      title: validateTitle(input.title ?? ''), markdown: validateMarkdown(input.markdown ?? ''),
      collectionId: await this.#validateCollection(input.collectionId ?? null), tags: validateTags(input.tags ?? []),
      pinned: input.pinned === undefined ? false : validateBoolean(input.pinned, 'pinned'),
      archived: input.archived === undefined ? false : validateBoolean(input.archived, 'archived'),
      origin: validateOrigin(input.origin ?? null),
      links: validateNewLinks(input.links ?? [], now), createdAt: now, updatedAt: now,
    }
    if (await exists(this.#notePath(id)) || await exists(join(this.trashDirectory, `${id}.md`))) throw problem('invalid-shape', `Note ${id} already exists.`)
    if (isMeaningful(document)) await this.#enqueue(async () => {
      if (await exists(this.#notePath(id))) throw problem('invalid-shape', `Note ${id} already exists.`)
      await this.#writeNote(document, {})
    })
    return document
  }

  async listNotes({ archived = false, q = '' } = {}) {
    const { documents, unreadable } = await this.#readAllNotes()
    const terms = String(q).trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean)
    // `archived` widens the listing to include archived Notes; without it they are left out.
    const notes = documents.filter((note) => archived || !note.archived).filter((note) => {
      const haystack = `${note.title}\n${note.markdown}`.toLocaleLowerCase()
      return terms.every((term) => haystack.includes(term))
    }).map(summaryOf).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
    return { notes, unreadable }
  }

  async getNote(id) {
    assertUlid(id, 'note')
    return this.#readNote(id)
  }

  async updateNote(id, patch = {}) {
    assertUlid(id, 'note'); assertRecord(patch, 'A note update requires an object.')
    return this.#enqueue(async () => {
      const stored = await this.#readNoteWithFrontMatter(id)
      const existing = stored?.document ?? null
      if (patch.baseUpdatedAt !== undefined && typeof patch.baseUpdatedAt !== 'string') throw problem('invalid-shape', 'baseUpdatedAt must be a string.')
      if (existing && patch.baseUpdatedAt !== undefined && patch.baseUpdatedAt !== existing.updatedAt) {
        const error = problem('version-conflict', 'This note changed after editing began. Reload it and try again.')
        error.current = existing
        throw error
      }
      // A note with no file yet is an untouched draft making its first save. One that sits in
      // the trash was deleted; saving over it must not quietly bring back a second copy.
      if (!existing && await exists(join(this.trashDirectory, `${id}.md`))) throw problem('not-found', `Note ${id} was deleted.`)
      const now = nextTimestamp(existing?.updatedAt)
      const base = existing ?? { id, format: NOTE_FORMAT, version: NOTE_VERSION, title: '', markdown: '', collectionId: null, tags: [], pinned: false, archived: false, origin: null, links: [], createdAt: now, updatedAt: now }
      const updated = { ...base, updatedAt: now }
      if ('title' in patch) updated.title = validateTitle(patch.title)
      if ('markdown' in patch) updated.markdown = validateMarkdown(patch.markdown)
      if ('collectionId' in patch) updated.collectionId = await this.#validateCollection(patch.collectionId)
      if ('tags' in patch) updated.tags = validateTags(patch.tags)
      if ('pinned' in patch) updated.pinned = validateBoolean(patch.pinned, 'pinned')
      if ('archived' in patch) updated.archived = validateBoolean(patch.archived, 'archived')
      if (!existing && !isMeaningful(updated)) return updated
      await this.#writeNote(updated, stored?.frontMatter ?? {})
      return updated
    })
  }

  async appendToNote(id, input = {}) {
    assertUlid(id, 'note')
    assertRecord(input, 'A note append requires an object.')
    const append = validateAppend(input)
    return this.#enqueue(async () => {
      const stored = await this.#readNoteWithFrontMatter(id)
      const existing = stored?.document ?? null
      if (existing && append.baseUpdatedAt !== undefined && append.baseUpdatedAt !== existing.updatedAt) {
        const error = problem('version-conflict', 'This note changed after editing began. Reload it and try again.')
        error.current = existing
        throw error
      }
      if (!existing && await exists(join(this.trashDirectory, `${id}.md`))) throw problem('not-found', `Note ${id} was deleted.`)
      const now = nextTimestamp(existing?.updatedAt)
      const base = existing ?? {
        id, format: NOTE_FORMAT, version: NOTE_VERSION, title: '', markdown: '', collectionId: null,
        tags: [], pinned: false, archived: false, origin: null, links: [], createdAt: now, updatedAt: now,
      }
      const updated = {
        ...base,
        markdown: appendNoteMarkdown(base.markdown, append),
        updatedAt: now,
      }
      await this.#writeNote(updated, stored?.frontMatter ?? {})
      return updated
    })
  }

  // Older collected links become visible lines in the same Note. The text and front matter
  // change in one file replacement, so a restart cannot append the block twice.
  async migrateCollectedLinks(id) {
    assertUlid(id, 'note')
    return this.#enqueue(async () => {
      const stored = await this.#readNoteWithFrontMatter(id)
      if (!stored) throw problem('not-found', `Note ${id} was not found.`)
      if (stored.document.links.length === 0) return stored.document
      const updated = {
        ...stored.document,
        markdown: appendNoteMarkdown(stored.document.markdown, {
          heading: 'Collected',
          items: stored.document.links.map((link) => ({ target: link.target, label: link.label })),
        }),
        links: [],
        updatedAt: nextTimestamp(stored.document.updatedAt),
      }
      await this.#writeNote(updated, stored.frontMatter)
      return updated
    })
  }

  async setMigrationMetadata(id, metadata) {
    assertUlid(id, 'note')
    assertRecord(metadata, 'Migration metadata requires an object.')
    return this.#enqueue(async () => {
      const stored = await this.#readNoteWithFrontMatter(id)
      if (!stored) throw problem('not-found', `Note ${id} was not found.`)
      const frontMatter = { ...stored.frontMatter }
      if ('legacy' in metadata) frontMatter.legacy = structuredClone(metadata.legacy)
      if ('migration' in metadata) frontMatter.migration = structuredClone(metadata.migration)
      await this.#writeNote(stored.document, frontMatter)
      return stored.document
    })
  }

  async deleteNote(id) {
    assertUlid(id, 'note')
    return this.#enqueue(async () => {
      const source = this.#notePath(id)
      if (!await exists(source)) throw problem('not-found', `Note ${id} was not found.`)
      const target = join(this.trashDirectory, `${id}.md`)
      if (await exists(target)) await rm(target, { force: true })
      await rename(source, target); this.index = null
      return { ok: true }
    })
  }

  async restoreNote(id) {
    assertUlid(id, 'note')
    return this.#enqueue(async () => {
      const source = join(this.trashDirectory, `${id}.md`)
      if (!await exists(source)) throw problem('not-found', `Deleted note ${id} was not found.`)
      if (await exists(this.#notePath(id))) throw problem('invalid-shape', `Note ${id} already exists.`)
      await rename(source, this.#notePath(id)); this.index = null
      const note = await this.#readNote(id)
      if (!note) throw problem('invalid-shape', `Note ${id} has an invalid shape.`)
      return note
    })
  }

  async addNoteLink(id, input) {
    assertRecord(input, 'A collected link requires an object.')
    return this.#mutateNote(id, async (note) => {
      if (note.links.length >= LINK_COUNT_MAX) throw problem('invalid-shape', `A note can contain at most ${LINK_COUNT_MAX} collected links.`)
      note.links = [...note.links, validateNewLink(input, new Date().toISOString())]
      return note
    })
  }

  async deleteNoteLink(id, linkId) {
    assertUlid(linkId, 'link')
    return this.#mutateNote(id, async (note) => {
      if (!note.links.some((link) => link.id === linkId)) throw problem('not-found', `Collected link ${linkId} was not found.`)
      note.links = note.links.filter((link) => link.id !== linkId)
      return note
    })
  }

  async orderNoteLinks(id, order) {
    if (!Array.isArray(order)) throw problem('invalid-shape', 'order must be an array of link ids.')
    return this.#mutateNote(id, async (note) => {
      const current = note.links.map((link) => link.id)
      if (order.length !== current.length || new Set(order).size !== order.length || order.some((value) => !current.includes(value))) {
        throw problem('invalid-shape', 'order must be an exact permutation of the collected link ids.')
      }
      const byId = new Map(note.links.map((link) => [link.id, link]))
      note.links = order.map((linkId) => byId.get(linkId))
      return note
    })
  }

  async listCollections() { return (await this.#readJson('collections.json', 'collections')).collections }

  async createCollection(input) {
    assertRecord(input, 'A collection requires an object.')
    return this.#mutateJson('collections.json', 'collections', async (collections) => {
      const now = new Date().toISOString()
      const item = { id: ulid(), title: validateCollectionTitle(input.title), parentId: validateNullableUlid(input.parentId ?? null, 'parent collection'), sortKey: String(input.sortKey ?? now), archived: false, createdAt: now, updatedAt: now }
      validateCollectionParent(item.id, item.parentId, collections)
      collections.push(item); return item
    })
  }

  async updateCollection(id, patch) {
    assertUlid(id, 'collection'); assertRecord(patch, 'A collection update requires an object.')
    return this.#mutateJson('collections.json', 'collections', async (collections) => {
      const index = collections.findIndex((item) => item.id === id)
      if (index < 0) throw problem('not-found', `Collection ${id} was not found.`)
      const item = { ...collections[index], updatedAt: nextTimestamp(collections[index].updatedAt) }
      if ('title' in patch) item.title = validateCollectionTitle(patch.title)
      if ('parentId' in patch) item.parentId = validateNullableUlid(patch.parentId, 'parent collection')
      if ('archived' in patch) item.archived = validateBoolean(patch.archived, 'archived')
      if ('sortKey' in patch) item.sortKey = validateShortText(patch.sortKey, 300, 'sortKey', true)
      validateCollectionParent(id, item.parentId, collections)
      collections[index] = item; return item
    })
  }

  async deleteCollection(id) {
    assertUlid(id, 'collection')
    return this.#enqueue(async () => {
      const wrapper = await this.#readJson('collections.json', 'collections')
      if (!wrapper.collections.some((item) => item.id === id)) throw problem('not-found', `Collection ${id} was not found.`)
      if (wrapper.collections.some((item) => item.parentId === id)) throw problem('collection-has-children', 'Move or delete this collection’s subcollections first.')
      let unfiledNotes = 0
      const { documents } = await this.#readAllNotes()
      for (const note of documents.filter((item) => item.collectionId === id)) {
        const stored = await this.#readNoteWithFrontMatter(note.id)
        const updated = { ...note, collectionId: null, updatedAt: nextTimestamp(note.updatedAt) }
        await this.#writeNote(updated, stored.frontMatter); unfiledNotes += 1
      }
      wrapper.collections = wrapper.collections.filter((item) => item.id !== id)
      await atomicWriteJson(join(this.notebookDirectory, 'collections.json'), wrapper)
      this.index = null
      return { ok: true, unfiledNotes }
    })
  }

  async listHighlighters() {
    const values = (await this.#readJson('highlighters.json', 'highlighters')).highlighters
    return values.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.id.localeCompare(b.id))
  }

  async createHighlighter(input) {
    assertRecord(input, 'A highlighter requires an object.')
    return this.#mutateJson('highlighters.json', 'highlighters', async (items) => {
      const now = new Date().toISOString()
      const item = { id: ulid(), label: validateShortText(input.label, 80, 'label'), appearanceId: validateAppearance(input.appearanceId), sortKey: String(input.sortKey ?? now), archived: false, createdAt: now, updatedAt: now }
      items.push(item); return item
    })
  }

  async updateHighlighter(id, patch) {
    assertUlid(id, 'highlighter'); assertRecord(patch, 'A highlighter update requires an object.')
    return this.#mutateJson('highlighters.json', 'highlighters', async (items) => {
      const index = items.findIndex((item) => item.id === id)
      if (index < 0) throw problem('not-found', `Highlighter ${id} was not found.`)
      const item = { ...items[index], updatedAt: nextTimestamp(items[index].updatedAt) }
      if ('label' in patch) item.label = validateShortText(patch.label, 80, 'label')
      if ('appearanceId' in patch) item.appearanceId = validateAppearance(patch.appearanceId)
      if ('archived' in patch) item.archived = validateBoolean(patch.archived, 'archived')
      if ('sortKey' in patch) item.sortKey = validateShortText(patch.sortKey, 300, 'sortKey', true)
      items[index] = item; return item
    })
  }

  async deleteHighlighter(id, { reassignTo = null, removeHighlights = false } = {}) {
    assertUlid(id, 'highlighter')
    return this.#enqueue(async () => {
      const highlighters = await this.#readJson('highlighters.json', 'highlighters')
      if (!highlighters.highlighters.some((item) => item.id === id)) throw problem('not-found', `Highlighter ${id} was not found.`)
      if (reassignTo !== null) {
        assertUlid(reassignTo, 'highlighter')
        if (reassignTo === id || !highlighters.highlighters.some((item) => item.id === reassignTo)) throw problem('unknown-highlighter', 'Choose an existing different Highlighter.')
      }
      const highlights = await this.#readJson('highlights.json', 'highlights')
      const used = highlights.highlights.filter((item) => item.highlighterId === id)
      if (used.length > 0 && !reassignTo && !removeHighlights) throw problem('highlighter-in-use', `This Highlighter is used by ${used.length} highlight${used.length === 1 ? '' : 's'}. Reassign or remove them first.`)
      let reassigned = 0; let removed = 0
      if (reassignTo) for (const item of used) { item.highlighterId = reassignTo; item.updatedAt = nextTimestamp(item.updatedAt); reassigned += 1 }
      if (removeHighlights) { highlights.highlights = highlights.highlights.filter((item) => item.highlighterId !== id); removed = used.length }
      highlighters.highlighters = highlighters.highlighters.filter((item) => item.id !== id)
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), highlights)
      await atomicWriteJson(join(this.notebookDirectory, 'highlighters.json'), highlighters)
      this.index = null
      return { ok: true, reassigned, removed }
    })
  }

  async createHighlight(selection) {
    assertRecord(selection, 'A highlight selection requires an object.')
    return this.#enqueue(async () => {
      await this.#assertHighlighter(selection.highlighterId)
      let units
      try { units = await this.corpusService.readAllUnits(selection.corpusId, selection.editionId) } catch (error) { throw error }
      const built = buildAnchor(units, selection)
      if (!built.ok) throw problem(built.code, built.message)
      const now = new Date().toISOString()
      const item = { id: ulid(), highlighterId: selection.highlighterId, corpusId: selection.corpusId, workId: this.#workOfEdition(selection.corpusId, selection.editionId), editionId: selection.editionId, editionVersion: await this.#editionVersion(selection.corpusId, selection.editionId), ...built.anchor, createdAt: now, updatedAt: now }
      const wrapper = await this.#readJson('highlights.json', 'highlights'); wrapper.highlights.push(item)
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper); this.index = null
      return this.#decorateHighlight(item, units)
    })
  }

  async listHighlights({ corpus, edition } = {}) {
    const wrapper = await this.#readJson('highlights.json', 'highlights')
    const items = wrapper.highlights.filter((item) => !corpus || item.corpusId === corpus).filter((item) => !edition || item.editionId === edition)
    return Promise.all(items.map((item) => this.#resolveHighlight(item, wrapper)))
  }

  async getHighlight(id) {
    assertUlid(id, 'highlight')
    const wrapper = await this.#readJson('highlights.json', 'highlights')
    const item = wrapper.highlights.find((candidate) => candidate.id === id)
    return item ? this.#resolveHighlight(item, wrapper) : null
  }

  async updateHighlight(id, patch) {
    assertUlid(id, 'highlight'); assertRecord(patch, 'A highlight update requires an object.')
    return this.#enqueue(async () => {
      if (Object.keys(patch).some((key) => key !== 'highlighterId')) throw problem('invalid-shape', 'Only highlighterId can be changed.')
      await this.#assertHighlighter(patch.highlighterId)
      const wrapper = await this.#readJson('highlights.json', 'highlights')
      const item = wrapper.highlights.find((candidate) => candidate.id === id)
      if (!item) throw problem('not-found', `Highlight ${id} was not found.`)
      item.highlighterId = patch.highlighterId; item.updatedAt = nextTimestamp(item.updatedAt)
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper); this.index = null
      return this.#resolveHighlight(item, wrapper)
    })
  }

  async deleteHighlight(id) {
    assertUlid(id, 'highlight')
    return this.#enqueue(async () => {
      const wrapper = await this.#readJson('highlights.json', 'highlights')
      if (!wrapper.highlights.some((item) => item.id === id)) throw problem('not-found', `Highlight ${id} was not found.`)
      wrapper.highlights = wrapper.highlights.filter((item) => item.id !== id)
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper); this.index = null
      return { ok: true }
    })
  }

  // Removes several highlights in one write ("Remove highlights in this chapter"). Ids that are
  // already gone are skipped, so a second tab's earlier removal is not an error. The removed
  // records come back whole, so the reader's Undo can put exactly these highlights back.
  async deleteHighlights(ids) {
    const wanted = new Set(validateHighlightIds(ids))
    return this.#enqueue(async () => {
      const wrapper = await this.#readJson('highlights.json', 'highlights')
      const removed = wrapper.highlights.filter((item) => wanted.has(item.id))
      if (removed.length === 0) return { ok: true, removed: [] }
      wrapper.highlights = wrapper.highlights.filter((item) => !wanted.has(item.id))
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper); this.index = null
      return { ok: true, removed: structuredClone(removed) }
    })
  }

  // Puts removed highlights back under their own ids, so every Note that links one finds it
  // again. Each is anchored afresh against the installed edition, exactly as a new highlight
  // is, and all of them are written together or none is. One already present is left as it is.
  async restoreHighlights(records) {
    if (!Array.isArray(records) || records.length === 0 || records.length > HIGHLIGHT_BATCH_MAX) throw problem('invalid-shape', `highlights must contain 1 to ${HIGHLIGHT_BATCH_MAX} items.`)
    for (const record of records) { assertRecord(record, 'Each highlight to restore requires an object.'); assertUlid(record.id, 'highlight') }
    return this.#enqueue(async () => {
      const wrapper = await this.#readJson('highlights.json', 'highlights')
      const present = new Set(wrapper.highlights.map((item) => item.id))
      const unitsByEdition = new Map()
      const restored = []
      for (const record of records) {
        if (present.has(record.id)) continue
        await this.#assertHighlighter(record.highlighterId)
        const editionKey = `${record.corpusId}\u0000${record.editionId}`
        if (!unitsByEdition.has(editionKey)) unitsByEdition.set(editionKey, await this.corpusService.readAllUnits(record.corpusId, record.editionId))
        const units = unitsByEdition.get(editionKey)
        const built = buildAnchor(units, record)
        if (!built.ok) throw problem(built.code, built.message)
        // The same words marked again with the same highlighter since the removal: putting
        // the old one back would only stack a copy on them.
        if (wrapper.highlights.some((item) => item.editionId === record.editionId && item.highlighterId === record.highlighterId && samePosition(item.start, built.anchor.start) && samePosition(item.end, built.anchor.end))) continue
        const createdAt = validDate(record.createdAt) ? record.createdAt : new Date().toISOString()
        restored.push({ item: { id: record.id, highlighterId: record.highlighterId, corpusId: record.corpusId, workId: this.#workOfEdition(record.corpusId, record.editionId), editionId: record.editionId, editionVersion: await this.#editionVersion(record.corpusId, record.editionId), ...built.anchor, createdAt, updatedAt: nextTimestamp(createdAt) }, units })
        present.add(record.id)
      }
      if (restored.length === 0) return { ok: true, restored: [] }
      appendAll(wrapper.highlights, restored.map(({ item }) => item))
      await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper); this.index = null
      return { ok: true, restored: await Promise.all(restored.map(({ item, units }) => this.#decorateHighlight(item, units))) }
    })
  }

  async getIndex({ rebuild = false } = {}) {
    if (this.index && !rebuild) return this.index
    const { documents, unreadable } = await this.#readAllNotes()
    const linksByNote = new Map(); const backlinksByTarget = new Map(); const linkedNoteIdsByTarget = new Map(); const marksByNote = new Map()
    for (const note of documents) {
      const inline = extractInlineLinks(note.markdown).map((link) => ({ ...link, form: 'inline' }))
      const collected = note.links.map((link) => ({ ...link, form: 'collected' }))
      const links = [...inline, ...collected]; linksByNote.set(note.id, links); marksByNote.set(note.id, extractNoteMarks(note.markdown).map(({ highlighterId, text }) => ({ highlighterId, text })))
      for (const link of links) {
        const key = targetKey(link.target); if (!key) continue
        if (!backlinksByTarget.has(key)) backlinksByTarget.set(key, [])
        backlinksByTarget.get(key).push({ noteId: note.id, title: note.title, form: link.form })
        if (!linkedNoteIdsByTarget.has(key)) linkedNoteIdsByTarget.set(key, new Set())
        linkedNoteIdsByTarget.get(key).add(note.id)
      }
    }
    this.index = { documents, unreadable, linksByNote, backlinksByTarget, linkedNoteIdsByTarget, marksByNote }
    return this.index
  }

  async backlinks(target) {
    const resolved = typeof target === 'string' ? uriToTarget(target) : target
    const key = targetKey(resolved)
    if (!key) throw problem('invalid-shape', 'target must be a valid memex: URI.')
    const index = await this.getIndex()
    // A map object asked about without a year ("which notes mention the Roman Empire?") matches
    // every link to it, whatever year each link was captured at.
    if (resolved.kind === 'feature' && typeof resolved.year !== 'number') {
      const prefix = `feature|${resolved.featureKind}|${resolved.featureId}|`
      const found = new Map()
      for (const [candidate, entries] of index.backlinksByTarget) {
        if (!candidate.startsWith(prefix)) continue
        for (const entry of entries) found.set(`${entry.noteId}|${entry.form}`, entry)
      }
      return [...found.values()].sort(compareBacklinks)
    }
    return [...(index.backlinksByTarget.get(key) ?? [])].sort(compareBacklinks)
  }

  // Every passage of one book that a Note links, directly or through one of its highlights (a
  // Note that quotes a highlight on John 3:18 is a note on John 3:18), so a reading surface can
  // mark which units have Notes in one request instead of one backlink lookup per unit. A Note
  // counts once per passage however many times it links it.
  async referenceLinks(corpusId) {
    const index = await this.getIndex()
    const highlights = new Map((await this.#readJson('highlights.json', 'highlights')).highlights
      .filter((item) => item.corpusId === corpusId)
      .map((item) => [item.id, item]))
    const links = []
    for (const note of index.documents) {
      const seen = new Set()
      for (const link of index.linksByNote.get(note.id) ?? []) {
        const highlight = link.target.kind === 'highlight' ? highlights.get(link.target.highlightId) : undefined
        if (!highlight && (link.target.kind !== 'reference' || link.target.corpusId !== corpusId)) continue
        const key = targetKey(link.target)
        if (seen.has(key)) continue
        seen.add(key)
        if (highlight) links.push({ start: highlight.canonicalStart, end: highlight.canonicalEnd, noteId: note.id, title: note.title })
        else links.push({ start: link.target.start, end: link.target.end, noteId: note.id, title: note.title })
      }
    }
    return links
  }

  linkedNoteCount(target) { return this.getIndex().then((index) => index.linkedNoteIdsByTarget.get(targetKey(target))?.size ?? 0) }

  async #resolveHighlight(item, wrapper) {
    let units
    try { units = await this.corpusService.readAllUnits(item.corpusId, item.editionId) } catch (error) {
      if (['not-installed', 'unknown-edition'].includes(error?.code ?? error?.resourceFailure?.code)) return this.#decorateHighlight(item, null, 'edition-unavailable')
      throw error
    }
    const resolution = resolveAnchor(units, item)
    // A Highlight that found its words in a new place (or lost an empty edge) keeps that place,
    // with the verses it now starts and ends in, so every label and note link follows it.
    // Its quote becomes the words it marks now (the same words, or the same words respaced), so
    // the shelf and its cards show what the page shows.
    if (resolution.status === 'resolved' && resolution.moved) {
      const reanchored = buildAnchor(units, { start: resolution.start, end: resolution.end })
      const { start, end, coveredAddresses, canonicalStart, canonicalEnd } = resolution
      const before = JSON.stringify(item)
      Object.assign(item, reanchored.ok ? reanchored.anchor : { start, end, coveredAddresses, canonicalStart, canonicalEnd })
      if (JSON.stringify(item) !== before) {
        item.updatedAt = nextTimestamp(item.updatedAt)
        await atomicWriteJson(join(this.notebookDirectory, 'highlights.json'), wrapper)
      }
    }
    return this.#decorateHighlight(item, units, resolution.status)
  }

  async #decorateHighlight(item, _units, status = 'resolved') {
    return { ...structuredClone(item), status, linkedNoteCount: await this.linkedNoteCount({ kind: 'highlight', highlightId: item.id }) }
  }

  #workOfEdition(corpusId, editionId) {
    return this.corpusService?.workIdOfEdition?.(corpusId, editionId) ?? corpusId
  }

  async #editionVersion(corpusId, editionId) {
    const key = await this.corpusService.installedEditionVersionKey().catch(() => '')
    const prefix = `${this.#workOfEdition(corpusId, editionId)}:${editionId}:`
    return key.split('|').find((part) => part.startsWith(prefix))?.slice(prefix.length) ?? ''
  }

  async #assertHighlighter(id) {
    assertUlid(id, 'highlighter')
    if (!(await this.listHighlighters()).some((item) => item.id === id)) throw problem('unknown-highlighter', 'Choose an existing Highlighter.')
  }

  async #mutateNote(id, operation) {
    assertUlid(id, 'note')
    return this.#enqueue(async () => {
      const stored = await this.#readNoteWithFrontMatter(id)
      if (!stored) throw problem('not-found', `Note ${id} was not found.`)
      const updated = await operation(structuredClone(stored.document)); updated.updatedAt = nextTimestamp(stored.document.updatedAt)
      await this.#writeNote(updated, stored.frontMatter); return updated
    })
  }

  async #validateCollection(id) {
    if (id === null) return null
    assertUlid(id, 'collection')
    if (!(await this.listCollections()).some((item) => item.id === id)) throw problem('invalid-shape', 'Choose an existing collection.')
    return id
  }

  async #mutateJson(file, key, operation) {
    return this.#enqueue(async () => {
      const wrapper = await this.#readJson(file, key)
      const result = await operation(wrapper[key])
      await atomicWriteJson(join(this.notebookDirectory, file), wrapper); this.index = null
      return result
    })
  }

  async #enqueue(operation) {
    const previous = this.writeQueue.catch(() => undefined)
    const next = previous.then(() => this.libraryStore.withLibraryLock(operation))
    this.writeQueue = next.catch(() => undefined)
    return next
  }

  async #writeDefaultsIfMissing(file, value) {
    const path = join(this.notebookDirectory, file)
    if (!await exists(path)) await this.#enqueue(async () => { if (!await exists(path)) await atomicWriteJson(path, value) })
  }

  async #readJson(file, key) {
    let value
    try { value = JSON.parse(await readBoundedTextFile(join(this.notebookDirectory, file), JSON_MAX_BYTES)) } catch (error) {
      if (error instanceof SyntaxError) throw problem('invalid-shape', `${file} does not contain valid JSON.`)
      throw error
    }
    if (!isRecord(value) || value.version !== 1 || !Array.isArray(value[key])) throw problem('invalid-shape', `${file} has an invalid shape.`)
    return value
  }

  async #readAllNotes() {
    const entries = await readdir(this.notesDirectory, { withFileTypes: true }); const documents = []; let unreadable = 0
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const id = entry.name.slice(0, -3)
      if (!isUlid(id)) continue
      try { const note = await this.#readNote(id); if (note) documents.push(note); else unreadable += 1 } catch { unreadable += 1 }
    }
    return { documents, unreadable }
  }

  async #readNote(id) { return (await this.#readNoteWithFrontMatter(id))?.document ?? null }

  async #readNoteWithFrontMatter(id) {
    let text
    try { text = await readBoundedTextFile(this.#notePath(id), NOTE_MAX_BYTES) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
    const parsed = parseNoteFile(text); const f = parsed.frontMatter
    if (!isValidStoredNote(f, parsed.body, id)) return null
    return { frontMatter: f, document: { id: f.id, format: f.format, version: f.version, title: f.title, markdown: parsed.body, collectionId: f.collectionId, tags: f.tags, pinned: f.pinned, archived: f.archived, origin: f.origin, links: f.links, createdAt: f.createdAt, updatedAt: f.updatedAt } }
  }

  async #writeNote(note, priorFrontMatter) {
    const frontMatter = { ...priorFrontMatter, id: note.id, format: NOTE_FORMAT, version: NOTE_VERSION, title: note.title, collectionId: note.collectionId, tags: note.tags, pinned: note.pinned, archived: note.archived, origin: note.origin, createdAt: note.createdAt, updatedAt: note.updatedAt, links: note.links }
    const text = renderNoteFile(frontMatter, note.markdown)
    if (Buffer.byteLength(text) > NOTE_MAX_BYTES) throw problem('invalid-shape', 'The note is too large.')
    await atomicWriteText(this.#notePath(note.id), text); this.index = null
  }

  #notePath(id) { return join(this.notesDirectory, `${id}.md`) }
}

function highlighter(label, appearanceId, sortKey, now) { return { id: ulid(), label, appearanceId, sortKey, archived: false, createdAt: now, updatedAt: now } }
function summaryOf(note) { return { id: note.id, title: note.title, excerpt: excerptOf(note.markdown), collectionId: note.collectionId, tags: note.tags, pinned: note.pinned, archived: note.archived, linkCount: extractInlineLinks(note.markdown).length + note.links.length, createdAt: note.createdAt, updatedAt: note.updatedAt } }
function isMeaningful(note) { return Boolean(note.title || note.markdown || note.collectionId || note.tags.length || note.links.length || (note.origin && note.origin.kind !== 'blank')) }
function validateTitle(value) { return validateShortText(value, TITLE_MAX, 'title', true) }
function validateMarkdown(value) { if (typeof value !== 'string') throw problem('invalid-shape', 'markdown must be a string.'); return value }
function validateCollectionTitle(value) { return validateShortText(value, TITLE_MAX, 'title') }
function validateShortText(value, maximum, name, allowEmpty = false) { if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0) || value.length > maximum) throw problem('invalid-shape', `${name} must contain ${allowEmpty ? `at most ${maximum}` : `1 to ${maximum}`} characters.`); return value }
function validateTags(value) { if (!Array.isArray(value) || value.length > TAG_COUNT_MAX || value.some((tag) => typeof tag !== 'string' || tag.length > TAG_MAX)) throw problem('invalid-shape', `tags must contain at most ${TAG_COUNT_MAX} strings of at most ${TAG_MAX} characters.`); return [...value] }
function validateBoolean(value, name) { if (typeof value !== 'boolean') throw problem('invalid-shape', `${name} must be a boolean.`); return value }
function validateAppearance(value) { if (!APPEARANCES.has(value)) throw problem('invalid-shape', 'appearanceId must be amber, moss, sky, clay, rose, or plum.'); return value }
function validateHighlightIds(value) { if (!Array.isArray(value) || value.length === 0 || value.length > HIGHLIGHT_BATCH_MAX) throw problem('invalid-shape', `ids must contain 1 to ${HIGHLIGHT_BATCH_MAX} highlight ids.`); return value.map((id) => assertUlid(id, 'highlight')) }
function validateNullableUlid(value, name) { if (value === null) return null; return assertUlid(value, name) }
function validateOrigin(value) { if (value === null) return null; if (!isRecord(value) || !['blank', 'search', 'context'].includes(value.kind)) throw problem('invalid-shape', 'origin has an invalid shape.'); if (value.kind === 'blank') return { kind: 'blank' }; if (value.kind === 'search' && typeof value.query === 'string' && value.behavior === 'snapshot' && validDate(value.capturedAt) && Number.isInteger(value.resultCount) && value.resultCount >= 0) return structuredClone(value); if (value.kind === 'context' && ['reading', 'atlas', 'connections', 'search', 'library', 'notes'].includes(value.surface) && validDate(value.capturedAt)) return structuredClone(value); throw problem('invalid-shape', 'origin has an invalid shape.') }
function validateNewLinks(value, now) { if (!Array.isArray(value) || value.length > LINK_COUNT_MAX) throw problem('invalid-shape', `links must contain at most ${LINK_COUNT_MAX} items.`); return value.map((item) => validateNewLink(item, now)) }
function validateNewLink(value, now) { assertRecord(value, 'A collected link requires an object.'); if (!isValidTarget(value.target)) throw problem('invalid-shape', 'The collected link target is invalid.'); const link = { id: ulid(), target: structuredClone(value.target), label: validateShortText(value.label, 1_000, 'label', true), origin: validateLinkOrigin(value.origin ?? { kind: 'authored' }), createdAt: now }; if (value.annotation !== undefined) link.annotation = validateShortText(value.annotation, ANNOTATION_MAX, 'annotation', true); return link }
function validateAppend(value) {
  if (!Array.isArray(value.items) || value.items.length === 0 || value.items.length > LINK_COUNT_MAX) {
    throw problem('invalid-shape', `items must contain 1 to ${LINK_COUNT_MAX} items.`)
  }
  const append = {
    items: value.items.map((item) => {
      assertRecord(item, 'Each appended item requires an object.')
      if (!isValidTarget(item.target)) throw problem('invalid-shape', 'The appended item target is invalid.')
      const validated = {
        target: structuredClone(item.target),
        label: validateShortText(item.label, 1_000, 'label', true),
      }
      if (item.quote !== undefined) validated.quote = validateShortText(item.quote, NOTE_MAX_BYTES, 'quote', true)
      return validated
    }),
  }
  if (value.heading !== undefined) append.heading = validateShortText(value.heading, 1_000, 'heading', true)
  if (value.baseUpdatedAt !== undefined) {
    if (typeof value.baseUpdatedAt !== 'string') throw problem('invalid-shape', 'baseUpdatedAt must be a string.')
    append.baseUpdatedAt = value.baseUpdatedAt
  }
  return append
}
function validateLinkOrigin(value) { if (!isRecord(value) || !['authored', 'selection', 'search', 'highlight'].includes(value.kind)) throw problem('invalid-shape', 'The collected link origin is invalid.'); if (value.kind === 'authored' || value.kind === 'selection') return { kind: value.kind }; if (value.kind === 'search' && typeof value.query === 'string' && validDate(value.capturedAt)) return structuredClone(value); if (value.kind === 'highlight' && typeof value.highlightId === 'string') return structuredClone(value); throw problem('invalid-shape', 'The collected link origin is invalid.') }
function isValidStoredNote(f, body, id) { try { return f.id === id && f.format === NOTE_FORMAT && f.version === NOTE_VERSION && validateTitle(f.title) === f.title && typeof body === 'string' && (f.collectionId === null || isUlid(f.collectionId)) && validateTags(f.tags) && typeof f.pinned === 'boolean' && typeof f.archived === 'boolean' && validateOrigin(f.origin) !== undefined && Array.isArray(f.links) && f.links.length <= LINK_COUNT_MAX && f.links.every(isValidStoredLink) && validDate(f.createdAt) && validDate(f.updatedAt) } catch { return false } }
function isValidStoredLink(link) { return isRecord(link) && isUlid(link.id) && isValidTarget(link.target) && typeof link.label === 'string' && (link.annotation === undefined || typeof link.annotation === 'string' && link.annotation.length <= ANNOTATION_MAX) && validDate(link.createdAt) && (() => { try { validateLinkOrigin(link.origin); return true } catch { return false } })() }
function validateCollectionParent(id, parentId, collections) { if (parentId === null) return; const parent = collections.find((item) => item.id === parentId); if (!parent) throw problem('invalid-shape', 'The parent collection does not exist.'); if (parent.id === id || parent.parentId === id) throw problem('invalid-shape', 'A collection cannot contain itself.'); if (parent.parentId !== null) throw problem('collection-too-deep', 'Collections can contain one level of subcollections only.') }
function compareBacklinks(a, b) { return a.noteId.localeCompare(b.noteId) || a.form.localeCompare(b.form) }
function assertRecord(value, message) { if (!isRecord(value)) throw problem('invalid-shape', message) }
function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function assertUlid(value, name) { if (!isUlid(value)) throw problem('invalid-shape', `Invalid ${name} id.`); return value }
function validDate(value) { return typeof value === 'string' && !Number.isNaN(Date.parse(value)) }
function nextTimestamp(previous) { const now = Date.now(); const prior = Date.parse(previous ?? ''); return new Date(Number.isFinite(prior) && now <= prior ? prior + 1 : now).toISOString() }
function problem(code, message) { return new NotesStoreError(code, message) }
async function exists(path) { try { const status = await lstat(path); return status.isFile() && !status.isSymbolicLink() } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
function samePosition(left, right) { return left?.address === right?.address && left?.codePointOffset === right?.codePointOffset }
