// Portable-library persistence store (docs/spec.md sections 8.1, 8.3, 12). Holds the reading
// state, manual Study Lists, and notes the user authors — kept separate from downloaded
// resources (server/resource-store.mjs) and search indexes. Mirrors resource-store.mjs's safe
// filesystem patterns (atomic temp+rename writes, lstat/realpath containment checks against
// junction/symlink swaps, bounded O_NOFOLLOW reads) without importing its private helpers.

import { createHash, randomUUID } from 'node:crypto'
import { constants as fileConstants } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isUlid, ulid } from './ulid.mjs'

const LIBRARY_FORMAT = 'memex-study-library'
const LIBRARY_VERSION = 1
const LOCK_DIRECTORY = '.lock'
const MANAGED_DIRECTORIES = ['lists', 'notes', 'attachments', 'maps', 'claims', '.trash', LOCK_DIRECTORY]

// Cross-process file lock (server/resource-store.mjs's withLock pattern, mirrored rather than
// imported — see the header comment above). Unlike a resource acquisition, which can
// legitimately run for minutes and so fails fast on contention, a library mutation is always a
// small bounded JSON read-modify-write: a briefly contended lock retries with a short backoff
// instead of surfacing a spurious error, and only gives up once ACQUIRE_TIMEOUT_MS has passed.
const LOCK_FILE_NAME = 'library.lock'
const LOCK_STALE_MS = 30_000
const LOCK_ACQUIRE_TIMEOUT_MS = 10_000
const LOCK_RETRY_DELAY_MS = 20

const LIBRARY_MAX_BYTES = 1_000_000
const LIST_MAX_BYTES = 4_000_000
const NOTE_MAX_BYTES = 8_000_000
const NOTE_EXCERPT_LENGTH = 140
const CLAIM_MAX_BYTES = 500_000

// Per-reference notes (issue #2's persistence contract; issue #3 will extend it) have no
// independent id of their own the way a Study List's upgraded note file does — the caller's
// canonical address (e.g. a ReadingState selection's internal address string, which already
// encodes corpus/scheme/edition and so cannot collide across corpora) *is* the identity.
// Routed through the existing GET/PUT /api/library/notes/:id endpoint (study-server.mjs is
// unchanged) via this id prefix, recognized by getNote/putNote below.
const REFERENCE_NOTE_ID_PREFIX = 'ref:'
// Bounds the sanitized filename derived from a canonical address. Real addresses are always
// far shorter than this; the bound is defense-in-depth against a pathological input, with a
// content-hash suffix (see referenceNoteKey) so truncation never silently collides two
// different long addresses onto the same file.
const REFERENCE_KEY_MAX_LENGTH = 120

const READING_MODES = new Set(['continuous', 'paged'])
const INSPECTOR_TABS = new Set(['note', 'references', 'entities', 'provenance'])
const LIST_MODES = new Set(['manual', 'generated', 'live'])
// Where a target-less "Add to list" lands: one standing manual collection, reused across
// clicks and screens (createOrAppend), so quick adds never manufacture per-click lists.
const DEFAULT_COLLECTION_TITLE = 'Saved passages'
const LIST_ORDERINGS = new Set(['input', 'canonical', 'event-time', 'composition-time', 'spatial'])

// Mirrors src/domain/atlas.ts's AtlasClaim['targetKind'] and src/domain/graph.ts's
// GraphClaim['targetKind'] / the shared ClaimStatus union (read, not imported — this file stays
// free of the TS domain layer exactly like it stays free of a corpus adapter; see the header
// comment). One claim store backs both the atlas (place/event/route-segment) and the relationship
// graph (node/edge/group-membership): the persistence discipline is identical, so widening this
// set — rather than duplicating createClaim/updateClaim/preferences for the graph — is all issue
// #5 needs (spec 7.7 reuses the atlas claim/preference pattern verbatim). A user-authored claim
// always carries authoredBy:'user' and a non-empty sourceNote, which is what keeps it
// distinguishable from installed scholarly data (Pleiades/OHM/corpus-derived atlas or
// TIPNR/Recogito graph data is never persisted through this store and so can never carry either
// field).
const CLAIM_TARGET_KINDS = new Set(['place', 'event', 'route-segment', 'node', 'edge', 'group-membership'])
// The atlas half of the target-kind set; the graph half is everything else in CLAIM_TARGET_KINDS.
// Optional claim fields are coupled to the family (see isValidAtlasClaimInput): an atlas claim
// carries geometry/temporalClaim, a graph claim carries value/confidence, and neither may smuggle
// the other family's fields -- a geometry on a person node would be an invented, uncited location
// (spec 4), exactly what the domain types (AtlasClaim vs GraphClaim) each declare half of.
const ATLAS_TARGET_KINDS = new Set(['place', 'event', 'route-segment'])
const CLAIM_STATUSES = new Set(['asserted', 'inferred', 'possible', 'disputed'])
// Mirrors src/domain/atlas.ts's ConfidenceLevel union -- validated as a closed set exactly like
// status two lines below it, so an out-of-vocabulary confidence can never persist.
const CLAIM_CONFIDENCE_LEVELS = new Set(['high', 'medium', 'low', 'disputed', 'literary'])

// Bounds for setEntryTags (issue #3): generous enough for any real tag, small enough that a
// pathological caller cannot bloat a Study List file toward LIST_MAX_BYTES with tag data alone.
const TAG_MAX_LENGTH = 200
const TAGS_MAX_COUNT = 100

// Bounds for isValidAtlasViewState (issue #18); see that validator's comment.
const ATLAS_VIEW_LAYER_KEY_MAX_LENGTH = 128
const ATLAS_VIEW_LAYER_VISIBILITY_MAX_ENTRIES = 64
const ATLAS_VIEW_ROUTE_ID_MAX_LENGTH = 256

export class LibraryStoreError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'LibraryStoreError'
    this.code = code
  }
}

export class LibraryStore {
  constructor(rootDirectory) {
    this.rootDirectory = rootDirectory
    this.libraryWriteQueue = Promise.resolve()
    this.listWrites = new Map()
    this.claimWrites = new Map()
    this.inProcessLibraryLock = Promise.resolve()
  }

  // Creates the library root and its managed subdirectories, then verifies each is a real,
  // non-symlink directory directly beneath the real root — this rejects a pre-planted
  // junction/reparse point even though a recursive mkdir over an existing reparse point is a
  // silent no-op. Writes library.json with defaults only when it is entirely absent; an
  // existing (even unreadable) library.json is never overwritten.
  async initialize() {
    await mkdir(this.rootDirectory, { recursive: true })
    // Verify the root is a real, non-symlink directory BEFORE creating any managed
    // subdirectory, so a pre-planted junction/reparse point at the root cannot have the
    // subdirectories created through it (outside the intended location) before the check.
    const rootStatus = await lstat(this.rootDirectory)
    if (!rootStatus.isDirectory() || rootStatus.isSymbolicLink()) {
      throw new LibraryStoreError('unsafe-path', 'The library root is not a managed regular directory.')
    }
    for (const name of MANAGED_DIRECTORIES) {
      await mkdir(join(this.rootDirectory, name), { recursive: true })
    }
    await Promise.all(MANAGED_DIRECTORIES.map((name) => this.managedDirectory(name)))

    const libraryPath = join(this.rootDirectory, 'library.json')
    try {
      await lstat(libraryPath)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await atomicWriteJson(libraryPath, defaultLibrary())
    }
  }

  // Bounded, schema-validated read of library.json. Unknown top-level (and preferences-level)
  // keys are preserved verbatim so callers that round-trip the object never drop user or
  // future-version data (spec 12: "Readers preserve unknown keys").
  async readLibrary() {
    const libraryPath = join(this.rootDirectory, 'library.json')
    const value = await readBoundedJsonFile(libraryPath, LIBRARY_MAX_BYTES)
    if (!isLibraryShape(value)) throw new LibraryStoreError('invalid-shape', 'The library manifest has an invalid shape.')
    return value
  }

  async getReadingState() {
    const library = await this.readLibrary()
    return library.preferences.readingState ?? null
  }

  // Validates the ReadingState shape before ever touching disk, then rewrites library.json
  // atomically, preserving every other field (including unknown keys) untouched.
  async saveReadingState(state) {
    if (!isValidReadingState(state)) {
      return { ok: false, code: 'invalid-shape', message: 'The reading state does not match the persisted contract.' }
    }
    await this.updateLibrary((library) => ({
      ...library,
      preferences: { ...library.preferences, readingState: state },
    }))
    return { ok: true }
  }

  // The persisted atlas view (issue #18: which layers are shown, the active time window, the
  // selected route) -- absent by default like atlasPreferences (never force-populated at
  // initialize()) rather than always-present-but-null like readingState, since a library that has
  // never opened the atlas should keep its original, smaller preferences shape.
  async getAtlasViewState() {
    const library = await this.readLibrary()
    return library.preferences.atlasViewState ?? null
  }

  // Validates the AtlasViewState shape before ever touching disk, then rewrites library.json
  // atomically, preserving every other field (including unknown keys) untouched -- same
  // updateLibrary approach as saveReadingState above.
  async saveAtlasViewState(state) {
    if (!isValidAtlasViewState(state)) {
      return { ok: false, code: 'invalid-shape', message: 'The atlas view state does not match the persisted contract.' }
    }
    await this.updateLibrary((library) => ({
      ...library,
      preferences: { ...library.preferences, atlasViewState: state },
    }))
    return { ok: true }
  }

  // Saved layer presets (whole-map states from the layer studio) — absent by default,
  // same posture as atlasViewState.
  async getAtlasLayerPresets() {
    const library = await this.readLibrary()
    return library.preferences.atlasLayerPresets ?? null
  }

  async saveAtlasLayerPresets(presets) {
    if (!isValidAtlasLayerPresets(presets)) {
      return { ok: false, code: 'invalid-shape', message: 'The layer presets do not match the persisted contract.' }
    }
    await this.updateLibrary((library) => ({
      ...library,
      preferences: { ...library.preferences, atlasLayerPresets: presets },
    }))
    return { ok: true }
  }

  // Lists every persisted Study List as a lightweight summary. Files that are not a bare-ULID
  // ".json" basename, or that fail to parse/validate, are ignored rather than failing the
  // whole listing — a single corrupt or unrelated file must not hide every other list.
  // Archived lists are hidden by default (mirrors deleteList's spirit but is fully reversible
  // via restoreList, unlike a .trash move) unless includeArchived is passed.
  async listLists({ includeArchived = false } = {}) {
    const listsDirectory = await this.managedDirectory('lists')
    const entries = await readdir(listsDirectory, { withFileTypes: true })
    const summaries = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const id = entry.name.slice(0, -'.json'.length)
      if (!isUlid(id)) continue
      let list
      try {
        list = await readBoundedJsonFile(join(listsDirectory, entry.name), LIST_MAX_BYTES)
      } catch {
        continue
      }
      if (!isValidStudyList(list, id)) continue
      const archived = Boolean(list.archived)
      if (archived && !includeArchived) continue
      summaries.push({
        id: list.id,
        title: list.title,
        mode: list.mode,
        updatedAt: list.updatedAt,
        entryCount: list.entries.length,
        archived,
        corpusIds: [...new Set(list.entries.map((listEntry) => listEntry.reference.corpusId))],
        // Each entry's corpus + canonical start address, so overview surfaces can resolve
        // place/date anchors (GET /api/graph/reference-anchors) for every list without
        // fetching each full list one request at a time. Start alone is enough — the anchors
        // endpoint resolves by covering unit — and no user-authored content (notes, tags,
        // titles) rides along in the summary.
        entryReferences: list.entries.map((listEntry) => ({
          corpusId: listEntry.reference.corpusId,
          workId: listEntry.reference.workId ?? listEntry.reference.corpusId,
          address: listEntry.reference.start,
        })),
        availableViews: computeOrderingAvailability(),
      })
    }
    return summaries
  }

  // Raw, unaugmented read of a persisted Study List: validated against the on-disk contract,
  // but without the per-request ordering/projection metadata the public getList() adds below.
  // Used internally by methods that build a *new* persisted object from an existing list
  // (duplicateList, freezeList) so those computed-only fields (projection, orderingApplied,
  // orderingAvailable) can never accidentally leak into a write.
  async readListRecord(id) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    const listsDirectory = await this.managedDirectory('lists')
    let value
    try {
      value = await readBoundedJsonFile(join(listsDirectory, `${id}.json`), LIST_MAX_BYTES)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    if (!isValidStudyList(value, id)) throw new LibraryStoreError('invalid-shape', `Study List ${id} has an invalid shape.`)
    return value
  }

  // Extended for issue #3 with an optional `{ ordering }` view: the returned `projection` is
  // the entry-id order for that ordering. library-store has no corpus adapter (see this file's
  // header comment) and so can only ever compute the `input` ordering itself — the stored
  // entries array's own order, which reorderEntries is the only thing that ever changes.
  // `canonical`/`event-time`/`composition-time`/`spatial` are always reported unavailable here
  // (`orderingAvailable`) with `projection: null`; the API/service layer, which does have a
  // corpus adapter, decides their real availability and computes their sort itself rather than
  // this file importing corpus code. `orderingApplied` names whichever ordering the returned
  // `projection` actually reflects (`'input'` or `null`).
  async getList(id, { ordering } = {}) {
    const list = await this.readListRecord(id)
    if (!list) return null
    const requestedOrdering = LIST_ORDERINGS.has(ordering) ? ordering : list.ordering
    const isInput = requestedOrdering === 'input'
    return {
      ...list,
      orderingApplied: isInput ? 'input' : null,
      projection: isInput ? list.entries.map((entry) => entry.id) : null,
      orderingAvailable: computeOrderingAvailability(),
    }
  }

  async createList({ title, source } = {}) {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'A Study List requires a non-empty title.')
    }
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'A Study List requires a non-empty source.')
    }
    const now = new Date().toISOString()
    const list = {
      id: ulid(),
      title,
      createdAt: now,
      updatedAt: now,
      source,
      mode: 'manual',
      ordering: 'input',
      query: null,
      note: null,
      entries: [],
    }
    const listsDirectory = await this.managedDirectory('lists')
    await atomicWriteJson(join(listsDirectory, `${list.id}.json`), list)
    // The list file is durable before it is linked from library.json; if the process dies
    // between these two writes the file is still recoverable directly from lists/ via
    // listLists(), so no user data is lost — only the library.json index needs repair.
    await this.updateLibrary((library) => ({
      ...library,
      lists: [...library.lists, list.id],
    }))
    return list
  }

  // Appends an independently-identified entry. The same reference may be appended more than
  // once; entries are never deduplicated by reference (spec 7.3).
  async appendEntry(listId, { reference, note = null } = {}) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    if (!isValidReference(reference)) throw new LibraryStoreError('invalid-shape', 'A Study List entry requires a valid reference.')
    if (note !== null && typeof note !== 'string') throw new LibraryStoreError('invalid-shape', 'A Study List entry note must be a string or null.')
    const entry = {
      id: ulid(),
      reference: { ...reference },
      note,
      noteFileId: null,
      tags: [],
      addedAt: new Date().toISOString(),
    }
    await this.updateList(listId, (list) => ({
      ...list,
      entries: [...list.entries, entry],
      updatedAt: new Date().toISOString(),
    }))
    return entry
  }

  async createOrAppend({ listId = null, title = null, reference, note = null } = {}) {
    // Validate the entry BEFORE creating anything: a rejected reference must
    // never leave an empty just-created list behind (and a retry must never
    // duplicate one).
    if (!isValidReference(reference)) throw new LibraryStoreError('invalid-shape', 'A Study List entry requires a valid reference.')
    if (listId) {
      const entry = await this.appendEntry(listId, { reference, note })
      return { list: await this.getList(listId), entry }
    }
    if (title === null) {
      // A quick "Add to list" with no explicit target (reading/search/atlas/graph) reuses
      // the standing default collection instead of minting a fresh "Untitled list" on every
      // click — repeated adds accumulate in one place the user can find and reorganize.
      const summaries = await this.listLists()
      const existing = summaries
        .filter((candidate) => candidate.title === DEFAULT_COLLECTION_TITLE && candidate.mode === 'manual')
        .sort((left, right) => (left.updatedAt < right.updatedAt ? 1 : -1))[0]
      if (existing) {
        const entry = await this.appendEntry(existing.id, { reference, note })
        return { list: await this.getList(existing.id), entry }
      }
    }
    const list = await this.createList({ title: title ?? DEFAULT_COLLECTION_TITLE, source: 'user' })
    const entry = await this.appendEntry(list.id, { reference, note })
    return { list: await this.getList(list.id), entry }
  }

  async setEntryNote(listId, entryId, note) {
    if (!isUlid(listId) || !isUlid(entryId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List or entry id.')
    if (note !== null && typeof note !== 'string') throw new LibraryStoreError('invalid-shape', 'A note must be a string or null.')
    let updatedEntry = null
    await this.updateList(listId, (list) => {
      let found = false
      const entries = list.entries.map((entry) => {
        if (entry.id !== entryId) return entry
        found = true
        updatedEntry = { ...entry, note }
        return updatedEntry
      })
      if (!found) throw new LibraryStoreError('not-found', `Study List entry ${entryId} was not found.`)
      return { ...list, entries, updatedAt: new Date().toISOString() }
    })
    return updatedEntry
  }

  // Rewrites a Study List's entries into exactly orderedEntryIds. The input order is the only
  // authoritative stored order (spec: "input" ordering *is* this array), so orderedEntryIds
  // must be an EXACT permutation of the list's current entry ids — any add, drop, or duplicate
  // is rejected wholesale with 'invalid-shape' rather than partially applied. Runs through
  // updateList like every other mutation here, so it is atomic and correctly serialized against
  // a concurrent appendEntry/reorderEntries on the same list (in this process or another): the
  // permutation check is evaluated against whichever entries the lock hands this callback,
  // which is the freshest durable state, not a value captured before the caller started
  // waiting — a reorder that raced a concurrent append and lost is correctly rejected as no
  // longer an exact permutation, rather than silently dropping the appended entry.
  async reorderEntries(listId, orderedEntryIds) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    if (!Array.isArray(orderedEntryIds) || !orderedEntryIds.every((id) => typeof id === 'string')) {
      throw new LibraryStoreError('invalid-shape', 'orderedEntryIds must be an array of entry ids.')
    }
    return this.updateList(listId, (list) => {
      const currentIds = list.entries.map((entry) => entry.id)
      if (!isExactPermutation(currentIds, orderedEntryIds)) {
        throw new LibraryStoreError('invalid-shape', "orderedEntryIds must be an exact permutation of the Study List's current entry ids.")
      }
      const entriesById = new Map(list.entries.map((entry) => [entry.id, entry]))
      return { ...list, entries: orderedEntryIds.map((id) => entriesById.get(id)), updatedAt: new Date().toISOString() }
    })
  }

  async setEntryTags(listId, entryId, tags) {
    if (!isUlid(listId) || !isUlid(entryId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List or entry id.')
    if (!isValidTagsArray(tags)) throw new LibraryStoreError('invalid-shape', 'Tags must be an array of bounded, non-empty strings.')
    let updatedEntry = null
    await this.updateList(listId, (list) => {
      let found = false
      const entries = list.entries.map((entry) => {
        if (entry.id !== entryId) return entry
        found = true
        updatedEntry = { ...entry, tags: [...tags] }
        return updatedEntry
      })
      if (!found) throw new LibraryStoreError('not-found', `Study List entry ${entryId} was not found.`)
      return { ...list, entries, updatedAt: new Date().toISOString() }
    })
    return updatedEntry
  }

  async renameList(listId, title) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'A Study List requires a non-empty title.')
    }
    return this.updateList(listId, (list) => ({ ...list, title, updatedAt: new Date().toISOString() }))
  }

  async setListNote(listId, note) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    if (note !== null && typeof note !== 'string') throw new LibraryStoreError('invalid-shape', 'A Study List note must be a string or null.')
    return this.updateList(listId, (list) => ({ ...list, note, updatedAt: new Date().toISOString() }))
  }

  // A pure VIEW preference — which ordering tab the user last looked at — never a mutation of
  // entries[] itself. Only reorderEntries (and appendEntry, at the end) may ever change stored
  // entry order; this only records which lens the caller wants the API/service layer to render
  // the (unchanged) entries through.
  async setActiveOrdering(listId, ordering) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    if (!LIST_ORDERINGS.has(ordering)) throw new LibraryStoreError('invalid-shape', 'Invalid ordering.')
    return this.updateList(listId, (list) => ({ ...list, ordering, updatedAt: new Date().toISOString() }))
  }

  // Deep-copies a Study List to a brand-new ULID: new entry ULIDs, and — for any entry already
  // upgraded to a note file — a brand-new note file with the same starting content, so editing
  // the duplicate's note can never reach back and mutate the original's. archived/frozenFrom
  // are deliberately dropped rather than copied: a duplicate is a fresh, independent, visible
  // working copy, not a continuation of the source's archive state or freeze provenance.
  async duplicateList(listId) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    const source = await this.readListRecord(listId)
    if (!source) throw new LibraryStoreError('not-found', `Study List ${listId} was not found.`)
    const now = new Date().toISOString()
    const entries = []
    for (const entry of source.entries) {
      const duplicateEntry = { ...entry, id: ulid(), addedAt: now }
      if (entry.noteFileId) {
        const existingNote = await this.getNote(entry.noteFileId)
        const newNoteId = ulid()
        await this.putNote(newNoteId, existingNote ? existingNote.markdown : '')
        duplicateEntry.noteFileId = newNoteId
      }
      entries.push(duplicateEntry)
    }
    const duplicate = {
      ...source,
      id: ulid(),
      title: `Copy of ${source.title}`,
      createdAt: now,
      updatedAt: now,
      entries,
    }
    delete duplicate.archived
    delete duplicate.frozenFrom
    if (!isValidStudyList(duplicate, duplicate.id)) throw new LibraryStoreError('invalid-shape', 'The duplicated Study List has an invalid shape.')
    const listsDirectory = await this.managedDirectory('lists')
    await atomicWriteJson(join(listsDirectory, `${duplicate.id}.json`), duplicate)
    await this.updateLibrary((library) => ({ ...library, lists: [...library.lists, duplicate.id] }))
    return duplicate
  }

  // archived is a persisted flag, not a .trash move: an archived list stays exactly where it
  // is (still returned by getList/id, still counted, still fully intact) and is only hidden
  // from listLists' default view — restoreList's only job is to flip the flag back.
  async archiveList(listId) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    return this.updateList(listId, (list) => ({ ...list, archived: true, updatedAt: new Date().toISOString() }))
  }

  async restoreList(listId) {
    if (!isUlid(listId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    return this.updateList(listId, (list) => ({ ...list, archived: false, updatedAt: new Date().toISOString() }))
  }

  // Shared by createGeneratedList/createLiveList: both persist `entries` as a frozen snapshot
  // taken at creation time (fresh entry ULIDs + addedAt, deep-copied so the caller's own
  // objects can never reach back into the stored list) and store the originating `query` for
  // provenance; only `mode` differs. `query` must already satisfy isValidStudyListQuery — see
  // that validator for the exact shape. `entries` is an array of { reference, note?, tags?,
  // why? } snapshots; the store assigns id/noteFileId/addedAt, never the caller.
  //
  // Neither this file nor its caller re-runs the search here: `entries` is whatever the
  // search/corpus-aware service layer already evaluated and handed in — library-store stays
  // free of that coupling (see this file's header comment). A `live` list's snapshot is simply
  // its *initial* evaluation; re-evaluating it on a later read (so the workspace shows fresh
  // results) is the service/API layer's job — getList here only ever returns the last snapshot
  // actually written to disk, and never mutates the file itself. freezeList is how a live
  // list's current evaluation is turned into its own independent, permanently-snapshotted
  // 'generated' list.
  async createQueryList(mode, { title, query, entries } = {}) {
    if (typeof title !== 'string' || title.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'A Study List requires a non-empty title.')
    }
    if (!isValidStudyListQuery(query)) {
      throw new LibraryStoreError('invalid-shape', 'A generated/live Study List requires a valid query.')
    }
    if (!isValidSnapshotEntries(entries)) {
      throw new LibraryStoreError('invalid-shape', 'entries must be an array of { reference } snapshots.')
    }
    const now = new Date().toISOString()
    const list = {
      id: ulid(),
      title,
      createdAt: now,
      updatedAt: now,
      source: 'query',
      mode,
      ordering: 'input',
      query: structuredClone(query),
      note: null,
      entries: entries.map((entry) => buildSnapshotEntry(entry, now)),
    }
    if (!isValidStudyList(list, list.id)) throw new LibraryStoreError('invalid-shape', 'The Study List has an invalid shape.')
    const listsDirectory = await this.managedDirectory('lists')
    await atomicWriteJson(join(listsDirectory, `${list.id}.json`), list)
    await this.updateLibrary((library) => ({ ...library, lists: [...library.lists, list.id] }))
    return list
  }

  async createGeneratedList(options) {
    return this.createQueryList('generated', options)
  }

  async createLiveList(options) {
    return this.createQueryList('live', options)
  }

  // Materializes a live list's current (caller-evaluated) results into a brand-new, independent
  // 'generated' list — new list ULID, new entry ULIDs, `frozenFrom` recording provenance — and
  // never writes to the live list's own file or any other list: freezing is purely additive.
  async freezeList(liveListId, entries) {
    if (!isUlid(liveListId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    const live = await this.readListRecord(liveListId)
    if (!live) throw new LibraryStoreError('not-found', `Study List ${liveListId} was not found.`)
    if (live.mode !== 'live') throw new LibraryStoreError('invalid-shape', `Study List ${liveListId} is not a live list.`)
    if (!isValidSnapshotEntries(entries)) {
      throw new LibraryStoreError('invalid-shape', 'entries must be an array of { reference } snapshots.')
    }
    const now = new Date().toISOString()
    const frozen = {
      id: ulid(),
      title: `Frozen: ${live.title}`,
      createdAt: now,
      updatedAt: now,
      source: 'query',
      mode: 'generated',
      ordering: 'input',
      query: live.query ? structuredClone(live.query) : null,
      note: null,
      entries: entries.map((entry) => buildSnapshotEntry(entry, now)),
      frozenFrom: liveListId,
    }
    if (!isValidStudyList(frozen, frozen.id)) throw new LibraryStoreError('invalid-shape', 'The frozen Study List has an invalid shape.')
    const listsDirectory = await this.managedDirectory('lists')
    await atomicWriteJson(join(listsDirectory, `${frozen.id}.json`), frozen)
    await this.updateLibrary((library) => ({ ...library, lists: [...library.lists, frozen.id] }))
    return frozen
  }

  // One-way upgrade of an inline note to a CommonMark file with YAML front-matter (spec 7.4).
  // Idempotent: calling this again on an already-upgraded entry returns the existing file
  // rather than creating a second one, since the upgrade can never be reversed.
  async upgradeNoteToFile(listId, entryId) {
    if (!isUlid(listId) || !isUlid(entryId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List or entry id.')
    const list = await this.readListRecord(listId)
    if (!list) throw new LibraryStoreError('not-found', `Study List ${listId} was not found.`)
    const entry = list.entries.find((candidate) => candidate.id === entryId)
    if (!entry) throw new LibraryStoreError('not-found', `Study List entry ${entryId} was not found.`)
    if (entry.noteFileId) return { noteFileId: entry.noteFileId }

    const noteId = ulid()
    const createdAt = new Date().toISOString()
    const markdown = renderNoteFile({
      id: noteId,
      createdAt,
      displayAddress: entry.reference.displayAddress,
      body: entry.note ?? '',
    })
    await this.putNote(noteId, markdown)
    const excerpt = excerptOf(entry.note)
    await this.updateList(listId, (current) => ({
      ...current,
      entries: current.entries.map((candidate) => (candidate.id === entryId
        ? { ...candidate, noteFileId: noteId, note: excerpt }
        : candidate)),
      updatedAt: new Date().toISOString(),
    }))
    return { noteFileId: noteId }
  }

  // A "ref:<canonicalAddress>" id is routed to the per-reference note store below rather
  // than the ULID-keyed note-file store, without study-server.mjs's routes changing: both
  // ids arrive through the same GET/PUT /api/library/notes/:id handler, and only the shape
  // of the id itself decides which backing store answers. isUlid(id) still rejects every
  // other malformed or path-traversal-shaped id exactly as before.
  // Extended for issue #3 to also surface any confirmed links addNoteLink has attached to a
  // note-file's YAML front-matter — a caller reading the note back gets the stored links
  // directly, with no need to re-run link detection over the markdown body. Reference notes
  // (the "ref:" id path) have no front-matter of their own (see saveReferenceNoteLocked) and
  // so never carry a `links` key.
  async getNote(id) {
    if (isReferenceNoteId(id)) {
      const result = await this.getReferenceNote(id.slice(REFERENCE_NOTE_ID_PREFIX.length))
      return result ? { id, markdown: result.markdown, updatedAt: result.updatedAt } : null
    }
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid note id.')
    const notesDirectory = await this.managedDirectory('notes')
    const notePath = join(notesDirectory, `${id}.md`)
    let markdown
    try {
      markdown = await readBoundedTextFile(notePath, NOTE_MAX_BYTES)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    const updatedAt = (await stat(notePath)).mtime.toISOString()
    const { frontMatter } = parseNoteFile(markdown)
    const links = Array.isArray(frontMatter.links) ? frontMatter.links : []
    return { id, markdown, updatedAt, links }
  }

  // Extended for issue #3 with an optional `{ baseUpdatedAt }`: when given and the note
  // currently on disk is strictly newer than that timestamp, the write is refused — returning
  // `{ ok: false, code: 'version-conflict', current }` rather than silently discarding
  // whichever edit loses the race — and nothing is written. Otherwise (including every call
  // that omits the option, exactly as before this parameter existed) the note is written and
  // the bare NoteFile is returned, unchanged from the pre-issue-#3 contract.
  async putNote(id, markdown, { baseUpdatedAt } = {}) {
    if (typeof markdown !== 'string') throw new LibraryStoreError('invalid-shape', 'Note content must be a string.')
    if (baseUpdatedAt === undefined) {
      return this.writeNoteUnconditionally(id, markdown)
    }
    if (typeof baseUpdatedAt !== 'string' || !isIsoDate(baseUpdatedAt)) {
      throw new LibraryStoreError('invalid-shape', 'baseUpdatedAt must be an ISO date string.')
    }
    // The read-compare-write must happen as one atomic unit, under the very lock
    // saveReferenceNote itself uses to write — otherwise two conflict-checked writers could
    // both read the same stale "current" version, both pass their check against it, and the
    // second write would silently discard the first: exactly the data loss this contract
    // exists to prevent. withLibraryLock is not reentrant (see its header comment), so every
    // read/write inside this callback goes through a *Locked (or lock-free) helper rather than
    // a public, lock-acquiring method such as saveReferenceNote.
    return this.withLibraryLock(async () => {
      const current = await this.getNote(id) // getNote never itself acquires the lock
      // A missing current note is treated as a first write, not a conflict: the note editor only
      // ever supplies baseUpdatedAt for a note it actually loaded, and deleting a Study List closes
      // its entry editor, so the "resurrect a deleted note" path is not reachable from the client;
      // meanwhile first-write-with-a-base is an intentional optimistic-create (see the putNote
      // version-conflict test). putNote cannot distinguish "never existed" from "was deleted" here.
      if (current && Date.parse(current.updatedAt) > Date.parse(baseUpdatedAt)) {
        return { ok: false, code: 'version-conflict', current }
      }
      return this.writeNoteLocked(id, markdown)
    })
  }

  // Legacy (no baseUpdatedAt) write path: a "ref:" id acquires its own lock via the public
  // saveReferenceNote (unchanged behavior), a ULID id writes its file directly (never locked —
  // there is no read-modify-write to protect, every write simply replaces the file's content).
  async writeNoteUnconditionally(id, markdown) {
    if (isReferenceNoteId(id)) {
      const result = await this.saveReferenceNote(id.slice(REFERENCE_NOTE_ID_PREFIX.length), markdown)
      return result ? { id, markdown: result.markdown, updatedAt: result.updatedAt } : null
    }
    return this.writeNoteFile(id, markdown)
  }

  // Same as writeNoteUnconditionally, but for use from inside a callback that is already
  // holding withLibraryLock (putNote's conflict-checked path) — the reference-note branch must
  // not try to acquire the same non-reentrant lock again.
  async writeNoteLocked(id, markdown) {
    if (isReferenceNoteId(id)) {
      const result = await this.saveReferenceNoteLocked(id.slice(REFERENCE_NOTE_ID_PREFIX.length), markdown)
      return result ? { id, markdown: result.markdown, updatedAt: result.updatedAt } : null
    }
    return this.writeNoteFile(id, markdown)
  }

  async writeNoteFile(id, markdown) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid note id.')
    const notesDirectory = await this.managedDirectory('notes')
    const notePath = join(notesDirectory, `${id}.md`)
    await atomicWriteText(notePath, normalizeLineEndings(markdown))
    const updatedAt = (await stat(notePath)).mtime.toISOString()
    return { id, markdown: normalizeLineEndings(markdown), updatedAt }
  }

  // Appends a confirmed explicit link (e.g. an OSIS/CTS reference the user picked from a
  // suggestion, as opposed to one automatically detected from the note's prose) into a Study
  // List entry's note-file front-matter `links:` list, creating the note file first via the
  // existing one-way upgradeNoteToFile path when the entry only has an inline note so far (a
  // no-op if it was already upgraded). A link can only be attached to a note *file* — an
  // entry's note has no id of its own until upgradeNoteToFile mints one — which is why this is
  // addressed the same way upgradeNoteToFile/setEntryNote are, by (listId, entryId), rather
  // than by a bare note id the caller cannot yet have. Reading the note back afterward (getNote)
  // returns the stored links directly, so no caller ever needs to re-run link detection.
  async addNoteLink(listId, entryId, reference) {
    if (!isUlid(listId) || !isUlid(entryId)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List or entry id.')
    if (!isValidReference(reference)) throw new LibraryStoreError('invalid-shape', 'A note link requires a valid reference.')
    // upgradeNoteToFile takes the library lock itself (via updateList), so it must run BEFORE we
    // acquire the lock below — withLibraryLock is not reentrant. It is idempotent (a no-op once
    // the entry already has a note file), so running it first is safe.
    const { noteFileId } = await this.upgradeNoteToFile(listId, entryId)
    // The read-parse-append-write of the note file must be one locked unit: like putNote's
    // conflict-checked path, two concurrent addNoteLink calls on the same note would otherwise
    // both read the same links array and each write back links+1, the second silently clobbering
    // the first appended link. Every file op inside is lock-free, so it composes with the lock.
    return this.withLibraryLock(async () => {
      const notesDirectory = await this.managedDirectory('notes')
      const notePath = join(notesDirectory, `${noteFileId}.md`)
      const markdown = await readBoundedTextFile(notePath, NOTE_MAX_BYTES)
      const { frontMatter, body } = parseNoteFile(markdown)
      const existingLinks = Array.isArray(frontMatter.links) ? frontMatter.links : []
      const links = [...existingLinks, { ...reference }]
      const updatedMarkdown = renderNoteFileFromParts({ ...frontMatter, links }, body)
      // Bound the write to the same ceiling every read path enforces (readBoundedTextFile above,
      // getNote, the search indexer): appends accumulate across calls, so without this an append
      // that crosses NOTE_MAX_BYTES would persist an over-size file that then throws on every
      // future read. Reject the append instead, leaving the note readable and unchanged.
      if (Buffer.byteLength(updatedMarkdown, 'utf8') > NOTE_MAX_BYTES) {
        throw new LibraryStoreError('invalid-shape', 'Adding this link would exceed the maximum note size.')
      }
      await atomicWriteText(notePath, updatedMarkdown)
      const updatedAt = (await stat(notePath)).mtime.toISOString()
      return { id: noteFileId, markdown: updatedMarkdown, updatedAt, links }
    })
  }

  // Enumerates every persisted note (both upgraded Study List note-files and per-reference
  // notes) as a lightweight `{ id, kind, updatedAt }` — a bounded read of directory *names*
  // (plus an mtime stat), never file content, so it stays cheap even over a large notes/
  // directory. Used by the search index to discover what to (re)index. `id` is always a value
  // getNote/putNote already accept: a bare ULID for kind 'file', or a "ref:"-prefixed id for
  // kind 'ref' (the sanitized on-disk key round-trips through referenceNoteKey unchanged,
  // since it is already within its character set and length bound — see referenceNoteKey's own
  // comment — so re-deriving the *original* canonical address is never required just to read
  // the note back). Anything that is not one of these two exact shapes (wrong extension,
  // malformed basename, a file that vanishes between readdir and stat) is skipped rather than
  // failing the whole listing, exactly like listLists().
  async listNotes() {
    const notesDirectory = await this.managedDirectory('notes')
    const entries = await readdir(notesDirectory, { withFileTypes: true })
    const notes = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const base = entry.name.slice(0, -'.md'.length)
      let id
      let kind
      if (base.startsWith('ref-') && base.length > 'ref-'.length) {
        kind = 'ref'
        id = `ref:${base.slice('ref-'.length)}`
      } else if (isUlid(base)) {
        kind = 'file'
        id = base
      } else {
        continue
      }
      let updatedAt
      try {
        updatedAt = (await stat(join(notesDirectory, entry.name))).mtime.toISOString()
      } catch {
        continue
      }
      notes.push({ id, kind, updatedAt })
    }
    return notes
  }

  // Reads the note persisted for a single reference address, independent of any Study List
  // entry (spec: the Study-note textarea must survive a reload even when the reference was
  // never added to a Study List). Returns null when no note has ever been saved for this
  // address, or when it was previously cleared — the same "absent" contract as getNote.
  async getReferenceNote(canonicalAddress) {
    const key = referenceNoteKey(canonicalAddress)
    const notesDirectory = await this.managedDirectory('notes')
    const notePath = join(notesDirectory, `ref-${key}.md`)
    let markdown
    try {
      markdown = await readBoundedTextFile(notePath, NOTE_MAX_BYTES)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    const updatedAt = (await stat(notePath)).mtime.toISOString()
    return { markdown, updatedAt }
  }

  // Empty/whitespace-only markdown clears the note rather than persisting an empty file: the
  // note is moved into .trash/ (recoverable — never permanently destroyed here), mirroring
  // deleteList. Runs under the cross-process library lock (unlike the ULID note-file store
  // above, which never needs a read-modify-write) because clearing is itself a
  // check-then-rename: without the lock, a concurrent write to the very same reference could
  // interleave with the check and either resurrect a just-cleared note or trash a
  // just-written one.
  async saveReferenceNote(canonicalAddress, markdown) {
    return this.withLibraryLock(() => this.saveReferenceNoteLocked(canonicalAddress, markdown))
  }

  // saveReferenceNote's body, extracted so it can also run from inside a callback that is
  // already holding withLibraryLock (putNote's conflict-checked path) without trying to
  // re-acquire the same non-reentrant lock — see withLibraryLock's header comment on why that
  // would deadlock. The public saveReferenceNote above is unchanged: it still always acquires
  // its own lock, exactly as before this was split out.
  async saveReferenceNoteLocked(canonicalAddress, markdown) {
    if (typeof markdown !== 'string') throw new LibraryStoreError('invalid-shape', 'Note content must be a string.')
    const key = referenceNoteKey(canonicalAddress)
    const normalized = normalizeLineEndings(markdown)
    const notesDirectory = await this.managedDirectory('notes')
    const notePath = join(notesDirectory, `ref-${key}.md`)
    if (normalized.trim().length === 0) {
      const trashDirectory = await this.managedDirectory('.trash')
      const status = await lstat(notePath).catch((error) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (status) {
        if (!status.isFile() || status.isSymbolicLink()) {
          throw new LibraryStoreError('unsafe-path', `Reference note ${key} is not a managed regular file.`)
        }
        const trashPath = join(trashDirectory, `ref-${key}.${randomUUID()}.md`)
        await rename(notePath, trashPath)
      }
      return null
    }
    await atomicWriteText(notePath, normalized)
    const updatedAt = (await stat(notePath)).mtime.toISOString()
    return { markdown: normalized, updatedAt }
  }

  // Recoverable delete: moves the list file into .trash/ (never permanently destroyed here)
  // and drops its id from library.json's lists[] index.
  async deleteList(id) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid Study List id.')
    // Move the list file to .trash AND drop it from the library.json index under a single
    // lock acquisition so the two steps are atomic; a nested updateLibrary would re-enter the
    // non-reentrant file lock and deadlock, so the index write is done inline here.
    const previousWrite = this.libraryWriteQueue.catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const listsDirectory = await this.managedDirectory('lists')
      const trashDirectory = await this.managedDirectory('.trash')
      const listPath = join(listsDirectory, `${id}.json`)
      const status = await lstat(listPath).catch((error) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (!status) throw new LibraryStoreError('not-found', `Study List ${id} was not found.`)
      if (!status.isFile() || status.isSymbolicLink()) {
        throw new LibraryStoreError('unsafe-path', `Study List ${id} is not a managed regular file.`)
      }
      const trashPath = join(trashDirectory, `${id}.${randomUUID()}.json`)
      await rename(listPath, trashPath)
      const library = await this.readLibrary()
      const updated = { ...library, lists: library.lists.filter((candidate) => candidate !== id) }
      if (!isLibraryShape(updated)) throw new LibraryStoreError('invalid-shape', 'The updated library manifest has an invalid shape.')
      await atomicWriteJson(join(this.rootDirectory, 'library.json'), updated)
      return { ok: true }
    }))
    this.libraryWriteQueue = nextWrite.catch(() => undefined)
    return nextWrite
  }

  // --- Atlas claim persistence (spec 7.6; issue #4 acceptance criterion 10) ------------------
  //
  // A user-authored spatial/temporal claim (src/domain/atlas.ts's AtlasClaim) is minted its own
  // ULID identity and persisted atomically to claims/<id>.json, exactly like a Study List —
  // same atomicWriteJson + managedDirectory('claims') containment discipline, same bounded,
  // validated reads, same .trash-recoverable delete. createClaim/updateClaim always stamp
  // authoredBy: 'user' and require a non-empty sourceNote (rejected as 'invalid-shape'
  // otherwise): together these are what keep an authored claim distinguishable from installed
  // scholarly data, which is never written through this store and so can never carry either
  // field. Claims are not indexed into library.json (unlike lists[]) — listClaims discovers
  // them purely by enumerating claims/*.json, so a claim file is durable the instant its own
  // atomic write completes, with no second write to race or lose.

  async createClaim(input) {
    if (!isValidAtlasClaimInput(input)) {
      throw new LibraryStoreError('invalid-shape', 'An atlas claim requires a valid targetKind/targetId, a non-empty sourceNote, and a valid status.')
    }
    const now = new Date().toISOString()
    const claim = {
      id: ulid(),
      targetKind: input.targetKind,
      targetId: input.targetId,
      authoredBy: 'user',
      sourceNote: input.sourceNote,
      status: input.status,
      createdAt: now,
      updatedAt: now,
    }
    if (input.geometry !== undefined) claim.geometry = structuredClone(input.geometry)
    if (input.temporalClaim !== undefined) claim.temporalClaim = structuredClone(input.temporalClaim)
    if (input.value !== undefined) claim.value = input.value
    if (input.confidence !== undefined) claim.confidence = input.confidence
    if (!isValidAtlasClaim(claim, claim.id)) throw new LibraryStoreError('invalid-shape', 'The claim has an invalid shape.')
    // Enforce the same ceiling every read path applies (CLAIM_MAX_BYTES): without this, a claim
    // under the larger HTTP body cap could be durably written yet permanently unreadable -- every
    // later bounded read would throw, and listClaims would silently skip it forever.
    assertClaimWithinBounds(claim)
    const claimsDirectory = await this.managedDirectory('claims')
    await atomicWriteJson(join(claimsDirectory, `${claim.id}.json`), claim)
    return claim
  }

  // Enumerates every persisted claim, exactly like listLists: a file that is not a bare-ULID
  // ".json" basename, or that fails to parse/validate, is skipped rather than failing the whole
  // listing — a single corrupt or unrelated file must not hide every other claim.
  async listClaims() {
    const claimsDirectory = await this.managedDirectory('claims')
    const entries = await readdir(claimsDirectory, { withFileTypes: true })
    const claims = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const id = entry.name.slice(0, -'.json'.length)
      if (!isUlid(id)) continue
      let claim
      try {
        claim = await readBoundedJsonFile(join(claimsDirectory, entry.name), CLAIM_MAX_BYTES)
      } catch {
        continue
      }
      if (!isValidAtlasClaim(claim, id)) continue
      claims.push(claim)
    }
    return claims
  }

  async getClaim(id) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid atlas claim id.')
    const claimsDirectory = await this.managedDirectory('claims')
    let claim
    try {
      claim = await readBoundedJsonFile(join(claimsDirectory, `${id}.json`), CLAIM_MAX_BYTES)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    if (!isValidAtlasClaim(claim, id)) throw new LibraryStoreError('invalid-shape', `Atlas claim ${id} has an invalid shape.`)
    return claim
  }

  // Revises sourceNote/geometry/temporalClaim/status only — id, authoredBy, and createdAt can
  // never change here, so the updated claim is built by spreading the existing stored claim
  // first and only ever overwriting the whitelisted keys the patch actually carries; any other
  // key the caller sends (including an attempted id/authoredBy/createdAt override) is simply
  // never read. Serialized per-id through this.claimWrites (an in-process queue) plus
  // withLibraryLock (the cross-process file lock), mirroring updateList's read-modify-write
  // discipline exactly, so a concurrent update/delete of the same claim can never race and
  // silently clobber the other.
  async updateClaim(id, patch) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid atlas claim id.')
    if (!isRecord(patch)) throw new LibraryStoreError('invalid-shape', 'An atlas claim update requires an object patch.')
    const previousWrite = (this.claimWrites.get(id) ?? Promise.resolve()).catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const claimsDirectory = await this.managedDirectory('claims')
      const claimPath = join(claimsDirectory, `${id}.json`)
      let claim
      try {
        claim = await readBoundedJsonFile(claimPath, CLAIM_MAX_BYTES)
      } catch (error) {
        if (error.code === 'ENOENT') throw new LibraryStoreError('not-found', `Atlas claim ${id} was not found.`)
        throw error
      }
      if (!isValidAtlasClaim(claim, id)) throw new LibraryStoreError('invalid-shape', `Atlas claim ${id} has an invalid shape.`)
      const updated = { ...claim, updatedAt: new Date().toISOString() }
      if ('sourceNote' in patch) updated.sourceNote = patch.sourceNote
      if ('status' in patch) updated.status = patch.status
      if ('geometry' in patch) {
        if (patch.geometry === null || patch.geometry === undefined) delete updated.geometry
        else updated.geometry = structuredClone(patch.geometry)
      }
      if ('temporalClaim' in patch) {
        if (patch.temporalClaim === null || patch.temporalClaim === undefined) delete updated.temporalClaim
        else updated.temporalClaim = structuredClone(patch.temporalClaim)
      }
      if ('value' in patch) {
        if (patch.value === null || patch.value === undefined) delete updated.value
        else updated.value = patch.value
      }
      if ('confidence' in patch) {
        if (patch.confidence === null || patch.confidence === undefined) delete updated.confidence
        else updated.confidence = patch.confidence
      }
      if (!isValidAtlasClaim(updated, id)) throw new LibraryStoreError('invalid-shape', 'The updated claim has an invalid shape.')
      assertClaimWithinBounds(updated)
      await atomicWriteJson(claimPath, updated)
      return updated
    }))
    this.claimWrites.set(id, nextWrite)
    try {
      return await nextWrite
    } finally {
      if (this.claimWrites.get(id) === nextWrite) this.claimWrites.delete(id)
    }
  }

  // Recoverable delete: moves the claim file into .trash/ (never permanently destroyed here).
  // Unlike deleteList, a claim has no library.json index entry to also update (listClaims
  // discovers claims purely by enumerating claims/*.json), so this only needs the same per-id
  // in-process queue + cross-process lock discipline as updateClaim above, not the
  // library-wide write queue deleteList uses.
  async deleteClaim(id) {
    if (!isUlid(id)) throw new LibraryStoreError('invalid-shape', 'Invalid atlas claim id.')
    const previousWrite = (this.claimWrites.get(id) ?? Promise.resolve()).catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const claimsDirectory = await this.managedDirectory('claims')
      const trashDirectory = await this.managedDirectory('.trash')
      const claimPath = join(claimsDirectory, `${id}.json`)
      const status = await lstat(claimPath).catch((error) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (!status) throw new LibraryStoreError('not-found', `Atlas claim ${id} was not found.`)
      if (!status.isFile() || status.isSymbolicLink()) {
        throw new LibraryStoreError('unsafe-path', `Atlas claim ${id} is not a managed regular file.`)
      }
      const trashPath = join(trashDirectory, `${id}.${randomUUID()}.json`)
      await rename(claimPath, trashPath)
      // Clear any preference that pointed at the deleted claim, so a dangling preferredClaimId
      // never persists (the delete itself stays recoverable via .trash). Done inline under the
      // lock this callback already holds -- updateLibrary would re-enter the non-reentrant lock.
      const library = await this.readLibrary()
      const preferences = library.preferences.atlasPreferences ?? {}
      const remaining = Object.fromEntries(Object.entries(preferences).filter(([, preference]) => preference.preferredClaimId !== id))
      if (Object.keys(remaining).length !== Object.keys(preferences).length) {
        const updated = { ...library, preferences: { ...library.preferences, atlasPreferences: remaining } }
        if (isLibraryShape(updated)) await atomicWriteJson(join(this.rootDirectory, 'library.json'), updated)
      }
      return { ok: true }
    }))
    this.claimWrites.set(id, nextWrite)
    try {
      return await nextWrite
    } finally {
      if (this.claimWrites.get(id) === nextWrite) this.claimWrites.delete(id)
    }
  }

  // Records which of possibly several competing claims the user prefers for a given atlas
  // target (spec 7.6: "supports preference undo without deleting alternatives"). Stored under
  // preferences.atlasPreferences[targetId] in library.json — a pure, atomic selection via
  // updateLibrary, exactly like preferences.readingState, and never a mutation or deletion of
  // any claim file: every alternative claim for the same targetId is left completely untouched
  // and remains reachable through listClaims/getClaim. atlasPreferences is only ever added to
  // library.json's preferences object once a preference is first set (mirrors how
  // preferences.readingState starts out null rather than being force-populated at
  // initialize()), so a library that has never set a preference keeps its original, smaller
  // preferences shape.
  async setAtlasPreference(targetId, preferredClaimId) {
    if (typeof targetId !== 'string' || targetId.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'An atlas preference requires a non-empty targetId.')
    }
    if (!isUlid(preferredClaimId)) {
      throw new LibraryStoreError('invalid-shape', 'An atlas preference requires a valid preferredClaimId.')
    }
    // Referential integrity: a preference must select a claim that actually exists AND actually
    // targets this targetId -- otherwise a dangling or mis-targeted preference persists that no
    // claim list can ever match. The existence check runs INSIDE the same lock acquisition as the
    // preference write (mirroring deleteClaim's inline discipline; getClaim itself is lock-free),
    // so a concurrent deleteClaim can never slip between validation and write and let a
    // just-deleted claim be re-preferred (both surfaced by the data-database review lane).
    const previousWrite = this.libraryWriteQueue.catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const claim = await this.getClaim(preferredClaimId)
      if (!claim) throw new LibraryStoreError('not-found', `Claim ${preferredClaimId} was not found.`)
      if (claim.targetId !== targetId) {
        throw new LibraryStoreError('invalid-shape', 'The preferred claim does not target this targetId.')
      }
      const preference = { targetId, preferredClaimId, updatedAt: new Date().toISOString() }
      const library = await this.readLibrary()
      const updated = {
        ...library,
        preferences: {
          ...library.preferences,
          atlasPreferences: { ...(library.preferences.atlasPreferences ?? {}), [targetId]: preference },
        },
      }
      if (!isLibraryShape(updated)) throw new LibraryStoreError('invalid-shape', 'The updated library manifest has an invalid shape.')
      await atomicWriteJson(join(this.rootDirectory, 'library.json'), updated)
      return preference
    }))
    this.libraryWriteQueue = nextWrite.catch(() => undefined)
    return nextWrite
  }

  // The undo: removes just this targetId's preference, leaving every other stored preference —
  // and every claim, both the previously-preferred one and every alternative — completely
  // untouched. Selecting a preferred interpretation is fully reversible without ever deleting
  // any claim data.
  async clearAtlasPreference(targetId) {
    if (typeof targetId !== 'string' || targetId.trim().length === 0) {
      throw new LibraryStoreError('invalid-shape', 'An atlas preference requires a non-empty targetId.')
    }
    await this.updateLibrary((library) => {
      const existing = library.preferences.atlasPreferences ?? {}
      if (!(targetId in existing)) return library
      const { [targetId]: _removed, ...rest } = existing
      return { ...library, preferences: { ...library.preferences, atlasPreferences: rest } }
    })
    return { ok: true }
  }

  async getAtlasPreferences() {
    const library = await this.readLibrary()
    return library.preferences.atlasPreferences ?? {}
  }

  // Serializes every library.json read-modify-write through a single in-process queue so
  // concurrent calls on one LibraryStore instance cannot race and clobber each other, and
  // through the cross-process file lock (withLibraryLock) so a second server process sharing
  // this library root cannot interleave its own read-modify-write with this one. Each step
  // still re-reads the bounded, validated file so the update always applies to the latest
  // durable content — including content written by another process while this call waited for
  // the lock.
  async updateLibrary(update) {
    const previousWrite = this.libraryWriteQueue.catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const library = await this.readLibrary()
      const updated = update(library)
      if (!isLibraryShape(updated)) throw new LibraryStoreError('invalid-shape', 'The updated library manifest has an invalid shape.')
      const libraryPath = join(this.rootDirectory, 'library.json')
      await atomicWriteJson(libraryPath, updated)
      return updated
    }))
    this.libraryWriteQueue = nextWrite.catch(() => undefined)
    return nextWrite
  }

  // Serializes read-modify-write per Study List id in-process (a Map of queues rather than one
  // global in-memory queue, so unrelated lists are not needlessly serialized against each
  // other within this process), and additionally through the cross-process file lock so two
  // server processes editing the same or different lists cannot race their reads and renames
  // against each other (that race is exactly how a concurrent update loses an entry: both
  // processes read the same durable bytes, then each atomically renames its own version,
  // and whichever rename lands second silently discards the other's change).
  async updateList(listId, update) {
    const previousWrite = (this.listWrites.get(listId) ?? Promise.resolve()).catch(() => undefined)
    const nextWrite = previousWrite.then(() => this.withLibraryLock(async () => {
      const listsDirectory = await this.managedDirectory('lists')
      const listPath = join(listsDirectory, `${listId}.json`)
      let list
      try {
        list = await readBoundedJsonFile(listPath, LIST_MAX_BYTES)
      } catch (error) {
        if (error.code === 'ENOENT') throw new LibraryStoreError('not-found', `Study List ${listId} was not found.`)
        throw error
      }
      if (!isValidStudyList(list, listId)) throw new LibraryStoreError('invalid-shape', `Study List ${listId} has an invalid shape.`)
      const updated = update(list)
      if (!isValidStudyList(updated, listId)) throw new LibraryStoreError('invalid-shape', `The updated Study List ${listId} has an invalid shape.`)
      await atomicWriteJson(listPath, updated)
      return updated
    }))
    this.listWrites.set(listId, nextWrite)
    try {
      return await nextWrite
    } finally {
      if (this.listWrites.get(listId) === nextWrite) this.listWrites.delete(listId)
    }
  }

  // Cross-process mutual exclusion for the full read-modify-write of library.json or any
  // lists/<id>.json file (spec 8.1/8.3: two server processes sharing a library must never both
  // read the same durable JSON and then each atomically rename a conflicting update, which
  // would silently lose a Study List index, the reading state, or an entry). A single global
  // lock file is used rather than one lock per list: this is a single-user local application,
  // so the small extra serialization between unrelated Study Lists is an acceptable cost for a
  // much simpler and more obviously correct design.
  //
  // This is deliberately a retry-with-backoff lock rather than resource-store.mjs's fail-fast
  // withLock: a resource acquisition can legitimately run for minutes, so a second attempt on
  // the same resource should fail fast with a clear "already busy" error, but a library
  // mutation is always a small bounded JSON read-modify-write, so a briefly contended lock
  // should simply wait its turn. A bounded overall timeout still protects against a genuinely
  // stuck or crashed holder, and a stale lock (past LOCK_STALE_MS with no live owner pid) is
  // reclaimed exactly like resource-store.mjs's.
  //
  // Deadlock: the in-memory queues above guarantee that this LibraryStore instance never has
  // two in-flight callers on the *same* queue (libraryWriteQueue, or one listWrites entry), so
  // it never tries to acquire this lock reentrantly from within a call that is already holding
  // it. Two different queues (e.g. two different Study Lists, or a list update racing the
  // library index update) can each be mid-flight at once and so can each be retrying this same
  // lock concurrently, but that is not a deadlock: it is ordinary polling contention over an
  // OS-level exclusive file, and whichever call currently holds the lock is a plain
  // read-modify-write that always finishes (and releases, in a finally) in well under the
  // retry interval.
  async withLibraryLock(operation) {
    const previous = this.inProcessLibraryLock
    let releaseLock
    const current = new Promise((resolveLock) => { releaseLock = resolveLock })
    const tail = previous.then(() => current)
    this.inProcessLibraryLock = tail
    try {
      await previous
      return await this.withLibraryFileLock(operation)
    } finally {
      releaseLock()
    }
  }

  async withLibraryFileLock(operation) {
    const lockDirectory = await this.managedDirectory(LOCK_DIRECTORY)
    const lockPath = join(lockDirectory, LOCK_FILE_NAME)
    const deadline = Date.now() + LOCK_ACQUIRE_TIMEOUT_MS
    let lock
    for (;;) {
      try {
        lock = await open(lockPath, fileConstants.O_WRONLY | fileConstants.O_CREAT | fileConstants.O_EXCL | (fileConstants.O_NOFOLLOW ?? 0), 0o600)
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        const lockStatus = await lstat(lockPath).catch((statError) => {
          if (statError.code === 'ENOENT') return null
          throw statError
        })
        // The holder released (and removed) the lock between our failed open() and this
        // lstat(); nothing to wait on, so retry the open immediately.
        if (!lockStatus) continue
        const owner = await readLockOwner(lockPath)
        const ownerPid = Number.isSafeInteger(owner?.pid) && owner.pid > 0 ? owner.pid : null
        const deadOwner = ownerPid !== null && !processIsRunning(ownerPid)
        const recentlyCreated = Date.now() - lockStatus.mtimeMs < LOCK_STALE_MS
        const staleEmpty = ownerPid === null && !recentlyCreated
        if (deadOwner || staleEmpty) {
          // Orphaned by a dead process (reclaimed immediately regardless of age) or an empty
          // lock file that outlived the creation grace window. Re-confirm the exact lock file
          // identity immediately before removing it so a lock replaced in the reclaim window
          // is not deleted out from under a new holder.
          const confirmStatus = await lstat(lockPath).catch((statError) => {
            if (statError.code === 'ENOENT') return null
            throw statError
          })
          if (!confirmStatus || confirmStatus.mtimeMs !== lockStatus.mtimeMs || confirmStatus.ino !== lockStatus.ino || confirmStatus.size !== lockStatus.size) continue
          await rm(lockPath, { force: true })
          continue
        }
        if (Date.now() >= deadline) {
          throw new LibraryStoreError('concurrent-operation', 'Another Minnex Study process is already changing this library.')
        }
        await delay(LOCK_RETRY_DELAY_MS)
      }
    }

    try {
      await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
      await lock.sync()
      return await operation()
    } finally {
      await lock.close().catch(() => undefined)
      await rm(lockPath, { force: true }).catch(() => undefined)
    }
  }

  // Verifies a managed subdirectory is a real, non-symlink directory directly beneath the
  // real library root — the same lstat/realpath containment contract resource-store.mjs uses
  // for its managed directories, so a junction/reparse-point swap is rejected rather than
  // silently followed.
  async managedDirectory(name) {
    const rootStatus = await lstat(this.rootDirectory)
    if (!rootStatus.isDirectory() || rootStatus.isSymbolicLink()) {
      throw new LibraryStoreError('unsafe-path', 'The library root is not a managed regular directory.')
    }
    const actualRoot = await realpath(this.rootDirectory)
    const directoryPath = join(this.rootDirectory, name)
    const directoryStatus = await lstat(directoryPath)
    if (!directoryStatus.isDirectory() || directoryStatus.isSymbolicLink()) {
      throw new LibraryStoreError('unsafe-path', `The managed ${name} directory is not a regular directory.`)
    }
    const actualDirectory = await realpath(directoryPath)
    if (dirname(actualDirectory) !== actualRoot) {
      throw new LibraryStoreError('unsafe-path', `The managed ${name} directory escapes the library root.`)
    }
    return actualDirectory
  }
}

function defaultLibrary() {
  return {
    format: LIBRARY_FORMAT,
    version: LIBRARY_VERSION,
    id: ulid(),
    displayName: 'My Library',
    preferences: { readingState: null },
    installedResourceRequirements: [],
    lists: [],
    savedViews: [],
  }
}

function renderNoteFile({ id, createdAt, displayAddress, body }) {
  const frontMatter = [
    '---',
    `id: ${JSON.stringify(id)}`,
    `createdAt: ${JSON.stringify(createdAt)}`,
    `reference: ${JSON.stringify(displayAddress)}`,
    '---',
    '',
    '',
  ].join('\n')
  return `${frontMatter}${body}\n`
}

// Parses a note file written by renderNoteFile/renderNoteFileFromParts back into its
// front-matter fields and body. Each front-matter line's value is valid JSON (JSON is a legal
// subset of YAML flow style), so this is a real YAML-front-matter file that never needs a YAML
// parsing dependency: a line that fails to JSON.parse is kept as its raw trimmed string rather
// than dropped, so a hand-edited or future-format line is preserved rather than silently
// destroyed by a later addNoteLink rewrite. A file with no recognizable "---\n...\n---\n\n"
// header (e.g. a note written by a plain putNote call with no front-matter at all) is treated
// as having empty front-matter and its entire content as the body.
function parseNoteFile(markdown) {
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(markdown)
  if (!match) return { frontMatter: {}, body: markdown }
  const [, frontMatterBlock, body] = match
  const frontMatter = {}
  for (const line of frontMatterBlock.split('\n')) {
    const separatorIndex = line.indexOf(':')
    if (separatorIndex === -1) continue
    const key = line.slice(0, separatorIndex).trim()
    const rawValue = line.slice(separatorIndex + 1).trim()
    if (key.length === 0 || rawValue.length === 0) continue
    try {
      frontMatter[key] = JSON.parse(rawValue)
    } catch {
      frontMatter[key] = rawValue
    }
  }
  return { frontMatter, body }
}

// The inverse of parseNoteFile, generalized from renderNoteFile to an arbitrary front-matter
// object (so addNoteLink can rewrite just the `links` key while preserving every other
// front-matter field byte-for-byte-equivalent). `body` is expected to already carry whatever
// trailing newline parseNoteFile captured it with, so the two round-trip exactly.
function renderNoteFileFromParts(frontMatter, body) {
  const lines = ['---']
  for (const [key, value] of Object.entries(frontMatter)) {
    lines.push(`${key}: ${JSON.stringify(value)}`)
  }
  lines.push('---', '', '')
  return `${lines.join('\n')}${body}`
}

// library-store holds no corpus adapter (bible/odyssey address comparison, canonical sort keys,
// etc. — see this file's header comment on why that coupling is deliberately kept out), so only
// the `input` ordering — the entries array's own stored order — can ever be computed here. Every
// other ordering is reported unavailable at this layer; the API/service layer, which does have a
// corpus adapter, decides their real availability (and computes their sort) itself. Shared by
// listLists' per-list `availableViews` summary and getList's `orderingAvailable`.
function computeOrderingAvailability() {
  const availability = { input: true }
  for (const ordering of LIST_ORDERINGS) {
    if (ordering !== 'input') availability[ordering] = false
  }
  return availability
}

// isExactPermutation determines whether `proposed` reorders `current` — same multiset of ids,
// nothing added, dropped, or duplicated. Used by reorderEntries to reject anything else as
// 'invalid-shape' rather than silently accepting a partial or corrupted reorder.
function isExactPermutation(current, proposed) {
  if (current.length !== proposed.length) return false
  const sortedCurrent = [...current].sort()
  const sortedProposed = [...proposed].sort()
  return sortedCurrent.every((id, index) => id === sortedProposed[index])
}

function isValidTagsArray(value) {
  return Array.isArray(value)
    && value.length <= TAGS_MAX_COUNT
    && value.every((tag) => typeof tag === 'string' && tag.length > 0 && tag.length <= TAG_MAX_LENGTH)
}

// The caller-supplied snapshot shape createGeneratedList/createLiveList/freezeList accept:
// only a `reference` is required per entry (the store assigns id/noteFileId/addedAt itself);
// `note`/`tags`/`why` are optional and carried through by buildSnapshotEntry.
function isValidSnapshotEntries(entries) {
  return Array.isArray(entries) && entries.every((entry) =>
    isRecord(entry) &&
    isValidReference(entry.reference) &&
    (entry.editions === undefined ||
      (Array.isArray(entry.editions) && entry.editions.every((editionId) => typeof editionId === 'string' && editionId.length > 0))))
}

// Builds one persisted Study List entry from a createGeneratedList/createLiveList/freezeList
// snapshot input. structuredClone (rather than a shallow `{ ...reference }`) guarantees the
// stored reference can never be mutated by the caller continuing to hold and modify the object
// it passed in — the snapshot is independent from the moment this returns, not only once the
// list file has been written to disk.
function buildSnapshotEntry(entry, addedAt) {
  const snapshot = {
    id: ulid(),
    reference: structuredClone(entry.reference),
    note: typeof entry.note === 'string' ? entry.note : null,
    noteFileId: null,
    tags: isStringArray(entry.tags) ? [...entry.tags] : [],
    addedAt,
  }
  if (typeof entry.why === 'string') snapshot.why = entry.why
  // A deduped passage entry remembers every edition it matched in (one row, edition chips);
  // absent or empty stays absent so manual single-edition entries keep their lean shape.
  if (Array.isArray(entry.editions) && entry.editions.length > 0) snapshot.editions = [...new Set(entry.editions)]
  return snapshot
}

function excerptOf(note) {
  if (typeof note !== 'string') return null
  const trimmed = note.trim()
  if (trimmed.length === 0) return null
  return trimmed.length > NOTE_EXCERPT_LENGTH ? `${trimmed.slice(0, NOTE_EXCERPT_LENGTH)}…` : trimmed
}

function normalizeLineEndings(text) {
  return text.replace(/\r\n/g, '\n')
}

function isReferenceNoteId(id) {
  return typeof id === 'string' && id.startsWith(REFERENCE_NOTE_ID_PREFIX) && id.length > REFERENCE_NOTE_ID_PREFIX.length
}

// Mirrors resource-store.mjs's private safeSegment helper (lowercase; collapse every run of
// characters outside [a-z0-9.-] to a single "-"; trim leading/trailing "-") rather than
// importing it — see this file's header comment. A path separator ("/" or "\") can never
// survive into the sanitized key, so the result is always a single filesystem-safe basename
// with no directory-traversal meaning, however adversarial the input. Long inputs are bounded
// to REFERENCE_KEY_MAX_LENGTH with a content-hash suffix rather than a bare truncation, so two
// different long addresses that happen to share a long common prefix can never collide onto
// the same file.
function referenceNoteKey(canonicalAddress) {
  if (typeof canonicalAddress !== 'string' || canonicalAddress.trim().length === 0) {
    throw new LibraryStoreError('invalid-shape', 'A reference note requires a non-empty canonical address.')
  }
  const sanitized = canonicalAddress.toLowerCase().replaceAll(/[^a-z0-9.-]+/g, '-').replaceAll(/^-+|-+$/g, '')
  if (sanitized.length === 0) {
    throw new LibraryStoreError('invalid-shape', 'The canonical address does not contain any path-safe characters.')
  }
  if (sanitized.length <= REFERENCE_KEY_MAX_LENGTH) return sanitized
  const digest = createHash('sha256').update(canonicalAddress).digest('hex').slice(0, 16)
  return `${sanitized.slice(0, REFERENCE_KEY_MAX_LENGTH - digest.length - 1)}-${digest}`
}

// --- atomic, bounded filesystem primitives (mirrors resource-store.mjs's pattern) ---------

async function atomicWriteJson(filePath, value) {
  await atomicWriteText(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

async function atomicWriteText(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, filePath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

// Reads the lock file's owner record ({ pid, startedAt }) for withLibraryLock's staleness
// check. Any failure (missing, mid-write, corrupt) is treated as "no owner info" rather than
// thrown — the caller falls back to the lock file's mtime alone.
async function readLockOwner(lockPath) {
  try {
    return JSON.parse(await readFile(lockPath, 'utf8'))
  } catch {
    return null
  }
}

function processIsRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function readBoundedJsonFile(filePath, maximumBytes) {
  const text = await readBoundedTextFile(filePath, maximumBytes)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new LibraryStoreError('invalid-shape', `The persisted JSON file is not valid JSON: ${error.message}`)
  }
}

// Bounded read with the same defense-in-depth as resource-store.mjs's readBoundedJsonFile:
// reject anything that is not a real regular file (no symlinks), open with O_NOFOLLOW, and
// re-check the open handle's identity (single hard link, size within the ceiling) before
// trusting its bytes. ENOENT propagates untouched so callers can treat "missing" specially.
async function readBoundedTextFile(filePath, maximumBytes) {
  const pathStatus = await lstat(filePath)
  if (!pathStatus.isFile() || pathStatus.isSymbolicLink()) {
    throw new LibraryStoreError('unsafe-path', 'The persisted file path is not a regular file.')
  }
  const handle = await open(filePath, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0))
  try {
    const handleStatus = await handle.stat()
    if (!handleStatus.isFile() || handleStatus.nlink !== 1 || handleStatus.size > maximumBytes) {
      throw new LibraryStoreError('unsafe-path', 'The persisted file exceeds its bounded regular-file contract.')
    }
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

// --- schema validation (unknown keys are preserved by callers, never stripped here) -------

function isLibraryShape(value) {
  if (!isRecord(value)) return false
  if (value.format !== LIBRARY_FORMAT) return false
  if (!Number.isSafeInteger(value.version) || value.version < 1) return false
  if (typeof value.id !== 'string' || value.id.length === 0) return false
  if (typeof value.displayName !== 'string') return false
  if (!isRecord(value.preferences)) return false
  if (value.preferences.readingState !== null && !isValidReadingState(value.preferences.readingState)) return false
  // atlasPreferences is optional and absent by default (see setAtlasPreference's header
  // comment) — only type-checked when present, tolerated like every other issue-#3/#4 addition
  // to a shape that predates it.
  if (value.preferences.atlasPreferences !== undefined && !isValidAtlasPreferencesMap(value.preferences.atlasPreferences)) return false
  // atlasViewState is likewise optional and absent by default (see getAtlasViewState's header
  // comment); a literal null is also tolerated (mirrors readingState's own null-by-default), so
  // only a present-and-non-null value is ever validated against the AtlasViewState shape.
  if (value.preferences.atlasViewState !== undefined && value.preferences.atlasViewState !== null && !isValidAtlasViewState(value.preferences.atlasViewState)) return false
  if (!isStringArray(value.installedResourceRequirements)) return false
  if (!isStringArray(value.lists)) return false
  if (!Array.isArray(value.savedViews)) return false
  return true
}

function isValidReadingState(value) {
  if (!isRecord(value)) return false
  if (value.corpusId !== null && typeof value.corpusId !== 'string') return false
  if (!isStringArray(value.editions)) return false
  if (value.address !== null && typeof value.address !== 'string') return false
  if (value.baseEdition !== null && typeof value.baseEdition !== 'string') return false
  if (value.selection !== null) {
    if (!isRecord(value.selection)) return false
    if (typeof value.selection.anchor !== 'string' || typeof value.selection.focus !== 'string') return false
  }
  if (typeof value.scrollSync !== 'boolean') return false
  if (!READING_MODES.has(value.readingMode)) return false
  // Optional (issue #19): absent in older saved states, meaning marks on.
  if (value.entityMarks !== undefined && typeof value.entityMarks !== 'boolean') return false
  if (!isRecord(value.inspector)) return false
  if (!INSPECTOR_TABS.has(value.inspector.tab)) return false
  if (value.inspector.noteId !== null && typeof value.inspector.noteId !== 'string') return false
  return true
}

// The AtlasViewState shape persisted by saveAtlasViewState (issue #18). Like isValidReadingState,
// this never rejects an unrecognized top-level key -- only the keys below are checked. The
// worldwide-atlas fields (selectedYear, viewport, regionId, worldLayerVisibility) are optional
// so every pre-worldwide saved state stays valid unchanged. Removed optional fields remain
// tolerated as unknown keys so old saved states can still be read and migrated by the client.
function isValidAtlasViewState(value) {
  if (!isRecord(value)) return false
  if (!isValidAtlasLayerVisibilityMap(value.layerVisibility)) return false
  if (value.timeWindow !== null && !isValidAtlasTimeWindow(value.timeWindow)) return false
  // routeId was removed from new atlas views. Keep accepting the old optional string so saved
  // views from earlier versions load, while views that omit it now validate normally.
  if (value.routeId !== undefined && value.routeId !== null
    && (typeof value.routeId !== 'string' || value.routeId.length > ATLAS_VIEW_ROUTE_ID_MAX_LENGTH)) return false
  if (value.selectedYear !== undefined && !Number.isSafeInteger(value.selectedYear)) return false
  if (value.selectedGrain !== undefined && value.selectedGrain !== 'year' && value.selectedGrain !== 'month' && value.selectedGrain !== 'day' && value.selectedGrain !== 'hour') return false
  if (value.selectedOffsetMs !== undefined && (!Number.isSafeInteger(value.selectedOffsetMs) || value.selectedOffsetMs < 0)) return false
  if (value.viewport !== undefined && !isValidAtlasViewport(value.viewport)) return false
  if (value.regionId !== undefined && value.regionId !== null && (typeof value.regionId !== 'string' || value.regionId.length === 0 || value.regionId.length > 64)) return false
  if (value.worldLayerVisibility !== undefined && !isValidAtlasLayerVisibilityMap(value.worldLayerVisibility)) return false
  if (value.layerOpacity !== undefined && !isValidAtlasOpacityMap(value.layerOpacity)) return false
  if (value.backgroundMaps !== undefined && !isValidBackgroundMapSelection(value.backgroundMaps)) return false
  return true
}

// Saved layer presets: a small bounded list of named whole-map states. Blends are the
// three studio recipes; strengths reuse the opacity-map bound; anything else is refused
// before disk is touched.
const ATLAS_PRESET_MAX_COUNT = 24
const ATLAS_PRESET_NAME_MAX_LENGTH = 60

function isValidLayerStudioState(value) {
  if (!isRecord(value)) return false
  if (!isValidAtlasLayerVisibilityMap(value.visibility)) return false
  if (!isValidAtlasOpacityMap(value.strengths)) return false
  if (!isRecord(value.blends)) return false
  for (const blend of Object.values(value.blends)) {
    if (blend !== 'tint' && blend !== 'multiply' && blend !== 'soft-light') return false
  }
  if (typeof value.contextEnabled !== 'boolean') return false
  if (typeof value.terrainOn !== 'boolean') return false
  if (typeof value.satelliteOn !== 'boolean') return false
  if (value.terrainStrength !== undefined && (typeof value.terrainStrength !== 'number' || !Number.isFinite(value.terrainStrength) || value.terrainStrength < 0 || value.terrainStrength > 1)) return false
  if (value.terrainExaggeration !== undefined && (typeof value.terrainExaggeration !== 'number' || !Number.isFinite(value.terrainExaggeration) || value.terrainExaggeration < 0 || value.terrainExaggeration > 3)) return false
  return true
}

function isValidAtlasLayerPresets(value) {
  if (!Array.isArray(value) || value.length > ATLAS_PRESET_MAX_COUNT) return false
  return value.every((preset) => isRecord(preset)
    && typeof preset.id === 'string' && preset.id.length > 0 && preset.id.length <= 80
    && typeof preset.label === 'string' && preset.label.length > 0 && preset.label.length <= ATLAS_PRESET_NAME_MAX_LENGTH
    && preset.builtIn !== true
    && isValidLayerStudioState(preset.state))
}

function isValidAtlasViewport(value) {
  if (!isRecord(value)) return false
  if (typeof value.longitude !== 'number' || !Number.isFinite(value.longitude) || value.longitude < -180 || value.longitude > 180) return false
  if (typeof value.latitude !== 'number' || !Number.isFinite(value.latitude) || value.latitude < -90 || value.latitude > 90) return false
  if (typeof value.zoom !== 'number' || !Number.isFinite(value.zoom) || value.zoom < 0 || value.zoom > 18) return false
  if (value.bearing !== undefined && (typeof value.bearing !== 'number' || !Number.isFinite(value.bearing) || value.bearing < -360 || value.bearing > 360)) return false
  if (value.pitch !== undefined && (typeof value.pitch !== 'number' || !Number.isFinite(value.pitch) || value.pitch < 0 || value.pitch > 85)) return false
  return true
}

// Bounded generously enough for every real atlas layer (Natural Earth's layers, the live OHM
// layer, Bible/Odyssey routes and place overlays, ...) while still bounding a pathological
// caller's map -- mirrors TAG_MAX_LENGTH/TAGS_MAX_COUNT's spirit for setEntryTags above.
function isValidAtlasLayerVisibilityMap(value) {
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length > ATLAS_VIEW_LAYER_VISIBILITY_MAX_ENTRIES) return false
  return entries.every(([key, visible]) => typeof key === 'string' && key.length > 0 && key.length <= ATLAS_VIEW_LAYER_KEY_MAX_LENGTH && typeof visible === 'boolean')
}

function isValidAtlasOpacityMap(value) {
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length > ATLAS_VIEW_LAYER_VISIBILITY_MAX_ENTRIES) return false
  return entries.every(([key, opacity]) => (
    typeof key === 'string'
    && key.length > 0
    && key.length <= ATLAS_VIEW_LAYER_KEY_MAX_LENGTH
    && typeof opacity === 'number'
    && Number.isFinite(opacity)
    && opacity >= 0
    && opacity <= 1
  ))
}

function isValidBackgroundMapSelection(value) {
  if (!isRecord(value)) return false
  if (typeof value.foundationId !== 'string' || value.foundationId.length === 0 || value.foundationId.length > ATLAS_VIEW_LAYER_KEY_MAX_LENGTH) return false
  if (typeof value.terrainEnabled !== 'boolean') return false
  if (typeof value.terrainExaggeration !== 'number' || !Number.isFinite(value.terrainExaggeration) || value.terrainExaggeration < 0 || value.terrainExaggeration > 3) return false
  if (!isValidAtlasLayerVisibilityMap(value.environmentVisibility)) return false
  if (value.sourceDates !== undefined && !isValidBackgroundMapDates(value.sourceDates)) return false
  if (value.comparison !== null) {
    if (!isRecord(value.comparison)) return false
    if (typeof value.comparison.sourceId !== 'string' || value.comparison.sourceId.length === 0 || value.comparison.sourceId.length > ATLAS_VIEW_LAYER_KEY_MAX_LENGTH) return false
    if (!['crossfade', 'swipe'].includes(value.comparison.mode)) return false
    if (typeof value.comparison.position !== 'number' || !Number.isFinite(value.comparison.position) || value.comparison.position < 0 || value.comparison.position > 1) return false
  }
  return true
}

function isValidBackgroundMapDates(value) {
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length > 128) return false
  return entries.every(([key, date]) => (
    key.length > 0
    && key.length <= ATLAS_VIEW_LAYER_KEY_MAX_LENGTH
    && typeof date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(`${date}T00:00:00Z`))
  ))
}

function isValidAtlasTimeWindow(value) {
  if (!isRecord(value)) return false
  if (!Number.isSafeInteger(value.startYear) || !Number.isSafeInteger(value.endYear)) return false
  if (value.startYear > value.endYear) return false
  return true
}

// Extended for issue #3 with three optional keys — archived/frozenFrom/availableViews — none of
// which older (pre-#3) list files carry, so all three are only type-checked *when present*;
// their absence is exactly the pre-#3 shape and remains valid. `availableViews` is never
// persisted by anything in this file (getList/listLists compute it fresh via
// computeOrderingAvailability on every read instead), but a hand-authored or future-version
// file that does carry one must not be rejected — tolerated the same way genuinely unknown keys
// already are (this validator never rejects a key it does not recognize at all).
function isValidStudyList(value, expectedId) {
  if (!isRecord(value)) return false
  if (!isUlid(value.id) || (expectedId && value.id !== expectedId)) return false
  if (typeof value.title !== 'string') return false
  if (!isIsoDate(value.createdAt) || !isIsoDate(value.updatedAt)) return false
  if (typeof value.source !== 'string') return false
  if (!LIST_MODES.has(value.mode)) return false
  if (!LIST_ORDERINGS.has(value.ordering)) return false
  if (value.query !== null && value.query !== undefined && !isValidStudyListQuery(value.query)) return false
  if (value.note !== null && value.note !== undefined && typeof value.note !== 'string') return false
  if (!Array.isArray(value.entries) || !value.entries.every((entry) => isValidStudyListEntry(entry))) return false
  if (value.archived !== undefined && typeof value.archived !== 'boolean') return false
  if (value.frozenFrom !== undefined && value.frozenFrom !== null && !isUlid(value.frozenFrom)) return false
  if (value.availableViews !== undefined && !isRecord(value.availableViews) && !Array.isArray(value.availableViews)) return false
  return true
}

// predicates/ordering/sourceCoverage remain required exactly as before issue #3 (a non-null
// query has always had to carry them); text/filters are the new optional keys — a free-text
// search string and a capability-driven filter set — type-checked when present, absent by
// default.
function isValidStudyListQuery(value) {
  if (!isRecord(value)) return false
  if (!isStringArray(value.predicates)) return false
  if (!LIST_ORDERINGS.has(value.ordering)) return false
  if (!isStringArray(value.sourceCoverage)) return false
  if (value.text !== undefined && value.text !== null && typeof value.text !== 'string') return false
  if (value.filters !== undefined && value.filters !== null && !isRecord(value.filters)) return false
  return true
}

// `why` (issue #3: a short provenance string for why a search/generated-list entry matched) is
// optional and type-checked only when present, like the other issue #3 additions above.
function isValidStudyListEntry(value) {
  if (!isRecord(value)) return false
  if (!isUlid(value.id)) return false
  if (!isValidReference(value.reference)) return false
  if (value.note !== null && typeof value.note !== 'string') return false
  if (value.noteFileId !== null && !isUlid(value.noteFileId)) return false
  if (!isStringArray(value.tags)) return false
  if (!isIsoDate(value.addedAt)) return false
  if (value.why !== undefined && value.why !== null && typeof value.why !== 'string') return false
  return true
}

function isValidReference(value) {
  return isRecord(value)
    && typeof value.corpusId === 'string' && value.corpusId.length > 0
    // Absent on references of a single-Work corpus saved before Works existed.
    && (value.workId === undefined || (typeof value.workId === 'string' && value.workId.length > 0))
    && typeof value.editionId === 'string' && value.editionId.length > 0
    && typeof value.start === 'string' && value.start.length > 0
    && typeof value.end === 'string' && value.end.length > 0
    && typeof value.displayAddress === 'string' && value.displayAddress.length > 0
}

// The caller-supplied shape createClaim accepts, before id/authoredBy/createdAt/updatedAt are
// minted: sourceNote is REQUIRED and non-empty (spec 7.6/issue #4 acceptance criterion 10 —
// "require an explicit source note"), rejected as 'invalid-shape' when missing, empty, or
// whitespace-only. geometry/temporalClaim are src/domain/atlas.ts's full Geometry/TemporalClaim
// shapes, which this file deliberately does not import or deep-validate (no corpus/atlas-domain
// coupling — see this file's header comment); only tolerated as records when present, exactly
// how a future or unrecognized key is tolerated elsewhere in this file.
function isValidAtlasClaimInput(value) {
  if (!isRecord(value)) return false
  if (!CLAIM_TARGET_KINDS.has(value.targetKind)) return false
  if (typeof value.targetId !== 'string' || value.targetId.length === 0) return false
  if (typeof value.sourceNote !== 'string' || value.sourceNote.trim().length === 0) return false
  if (!CLAIM_STATUSES.has(value.status)) return false
  if (!hasValidClaimFamilyFields(value)) return false
  return true
}

// Couples a claim's optional fields to its targetKind family (see the CLAIM_TARGET_KINDS comment):
// an atlas claim (place/event/route-segment) may carry geometry/temporalClaim but never
// value/confidence; a graph claim (node/edge/group-membership) may carry value/confidence but
// never geometry/temporalClaim. confidence is validated against the closed ConfidenceLevel set
// exactly like status is against CLAIM_STATUSES -- an out-of-vocabulary word never persists.
function hasValidClaimFamilyFields(value) {
  const atlasTarget = ATLAS_TARGET_KINDS.has(value.targetKind)
  if (value.geometry !== undefined && (!atlasTarget || !isRecord(value.geometry))) return false
  if (value.temporalClaim !== undefined && (!atlasTarget || !isRecord(value.temporalClaim))) return false
  if (value.value !== undefined && (atlasTarget || typeof value.value !== 'string')) return false
  if (value.confidence !== undefined && (atlasTarget || !CLAIM_CONFIDENCE_LEVELS.has(value.confidence))) return false
  return true
}

// The persisted (and round-tripped) AtlasClaim shape: everything isValidAtlasClaimInput checks,
// plus the store-assigned id/authoredBy/createdAt/updatedAt. authoredBy is always exactly
// 'user' — this store never persists any other author — which is the second half (with
// sourceNote) of what keeps a claim distinguishable from installed scholarly data.
function isValidAtlasClaim(value, expectedId) {
  if (!isRecord(value)) return false
  if (!isUlid(value.id) || (expectedId && value.id !== expectedId)) return false
  if (!CLAIM_TARGET_KINDS.has(value.targetKind)) return false
  if (typeof value.targetId !== 'string' || value.targetId.length === 0) return false
  if (value.authoredBy !== 'user') return false
  if (typeof value.sourceNote !== 'string' || value.sourceNote.trim().length === 0) return false
  if (!CLAIM_STATUSES.has(value.status)) return false
  if (!isIsoDate(value.createdAt) || !isIsoDate(value.updatedAt)) return false
  if (!hasValidClaimFamilyFields(value)) return false
  return true
}

// The preferences.atlasPreferences map's shape: keyed by targetId, each value an AtlasPreference
// whose own targetId must match its key (mirrors isValidStudyList's expectedId parameter).
function isValidAtlasPreferencesMap(value) {
  return isRecord(value) && Object.entries(value).every(([targetId, preference]) => isValidAtlasPreference(preference, targetId))
}

function isValidAtlasPreference(value, expectedTargetId) {
  if (!isRecord(value)) return false
  if (typeof value.targetId !== 'string' || value.targetId.length === 0) return false
  if (expectedTargetId !== undefined && value.targetId !== expectedTargetId) return false
  if (!isUlid(value.preferredClaimId)) return false
  if (!isIsoDate(value.updatedAt)) return false
  return true
}

// Write-side twin of the CLAIM_MAX_BYTES read ceiling (readBoundedJsonFile): rejects a claim
// whose serialized form could never be read back, instead of persisting an orphan. Measures the
// EXACT bytes atomicWriteJson will put on disk (pretty-printed + trailing newline) -- a compact
// JSON.stringify measurement would under-count and let a near-ceiling claim be written
// successfully yet permanently fail every bounded read.
function assertClaimWithinBounds(claim) {
  if (Buffer.byteLength(`${JSON.stringify(claim, null, 2)}\n`, 'utf8') > CLAIM_MAX_BYTES) {
    throw new LibraryStoreError('invalid-shape', 'The claim exceeds the maximum stored claim size.')
  }
}

function isIsoDate(value) {
  return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value))
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
