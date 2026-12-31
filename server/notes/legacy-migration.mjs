import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'

import { isUlid, ulid } from '../ulid.mjs'
import { appendNoteMarkdown, isValidTarget, parseNoteFile, renderNoteAppend } from './note-format.mjs'
import { NotesStore } from './notes-store.mjs'
import { atomicWriteJson } from './safe-files.mjs'
import { addressBeforeMove } from './work-address-migration.mjs'
import { workIdOfAddress } from '../corpus/work-address.mjs'

export const LEGACY_MIGRATION_VERSION = 1

const MAX_SOURCE_BYTES = 8_000_000
const REFERENCE_KEY_MAX_LENGTH = 120

export async function planLegacyMigration({ libraryStore, notesStore, now = () => new Date() } = {}) {
  requireServices(libraryStore, notesStore)
  const migratedAt = now().toISOString()
  const inventory = await inventoryLegacySources(libraryStore.rootDirectory)
  const existingNotes = await notesStore.listNotes({ archived: true })
  const reservedIds = new Set(existingNotes.notes.map((note) => note.id))
  const referenceMatches = await referenceMatchesFor(inventory, libraryStore, notesStore)
  const items = []
  const unresolved = []

  for (const source of inventory.referenceNotes) {
    const matches = referenceMatches.get(source.legacyKey) ?? []
    const match = matches.length === 1 ? matches[0] : null
    const noteId = reserveId(reservedIds)
    const title = match?.label ?? `Reading note ${source.legacyKey}`
    const markdown = match
      ? `${renderNoteAppend({ items: [{ target: referenceTarget(match), label: match.label }] })}\n\n${normalizeLineEndings(source.content)}`
      : normalizeLineEndings(source.content)
    const item = {
      kind: 'reading-note', source: source.relativePath, hash: source.hash, noteId, title,
      markdown, collectionTitle: 'Reading notes', tags: [], archived: false, origin: null,
      metadata: match ? null : { legacy: { key: source.legacyKey } },
      reference: match,
    }
    items.push(item)
    if (!match) {
      item.unresolved = true
      item.reason = matches.length > 1 ? 'The legacy key matches more than one passage.' : 'The legacy key does not match a known passage.'
      unresolved.push({ source: source.relativePath, noteId, reason: item.reason })
    }
  }

  for (const source of inventory.standaloneNotes) {
    const parsed = parseNoteFile(source.content)
    const requestedId = isUlid(parsed.frontMatter.id) ? parsed.frontMatter.id : null
    const noteId = reserveId(reservedIds, requestedId)
    const collectedItems = legacyCollectedItems(parsed.frontMatter.links)
    const markdown = collectedItems.length > 0
      ? appendNoteMarkdown(parsed.body, { heading: 'Collected', items: collectedItems })
      : parsed.body
    items.push({
      kind: 'standalone-note', source: source.relativePath, hash: source.hash, noteId,
      title: legacyNoteTitle(parsed.frontMatter, noteId), markdown,
      collectionTitle: legacyCollectionTitle(parsed.frontMatter),
      tags: stringArray(parsed.frontMatter.tags), archived: parsed.frontMatter.archived === true,
      origin: null,
      metadata: {
        migration: {
          source: source.relativePath,
          ...(Array.isArray(parsed.frontMatter.links) ? { legacyLinks: parsed.frontMatter.links } : {}),
        },
      },
    })
  }

  for (const source of inventory.lists) {
    const list = source.value
    const noteId = reserveId(reservedIds, list.id)
    items.push({
      kind: 'list', source: source.relativePath, hash: source.hash, noteId, listId: list.id,
      title: list.title, markdown: listMarkdown(list),
      collectionTitle: listCollectionTitle(list), tags: stringArray(list.tags),
      archived: list.archived === true, origin: listOrigin(list, migratedAt), metadata: null,
    })
  }

  for (const source of inventory.claims) {
    const claim = source.value
    const noteId = reserveId(reservedIds, claim.id)
    const target = await claimTarget(claim, notesStore.corpusService)
    let markdown = normalizeLineEndings(claim.sourceNote)
    if (target) {
      markdown = appendNoteMarkdown(markdown, {
        items: [{ target, label: claimSubjectLabel(claim) }],
      })
    }
    items.push({
      kind: 'claim', source: source.relativePath, hash: source.hash, noteId,
      title: `Note on ${claimSubjectLabel(claim)}`, markdown,
      collectionTitle: 'Notes on places and people', tags: [], archived: false, origin: null,
      metadata: { migration: claimMigrationMetadata(claim) },
    })
  }

  for (const source of inventory.invalidSources) {
    const requestedId = isUlid(source.id) ? source.id : null
    const noteId = reserveId(reservedIds, requestedId)
    const title = source.kind === 'list' ? 'Saved list that needs review' : 'Note on a place or person that needs review'
    const item = {
      kind: `unresolved-${source.kind}`, source: source.relativePath, hash: source.hash, noteId,
      title, markdown: normalizeLineEndings(source.content),
      collectionTitle: source.kind === 'list' ? 'Saved lists' : 'Notes on places and people',
      tags: [], archived: false, origin: null,
      metadata: { legacy: { source: source.relativePath } },
      unresolved: true, reason: source.reason,
    }
    items.push(item)
    unresolved.push({ source: source.relativePath, noteId, reason: source.reason })
  }

  for (const source of inventory.collectedNotes) {
    items.push({
      kind: 'collected-links', source: source.relativePath, hash: source.hash,
      noteId: source.noteId, title: source.title, existing: true,
    })
  }

  const summaryNoteId = items.length > 0 ? reserveId(reservedIds) : null
  return {
    version: LEGACY_MIGRATION_VERSION,
    migratedAt,
    items,
    unresolved,
    summaryNoteId,
    firstVerseNoteIds: items
      .filter((item) => item.kind === 'reading-note' && item.reference && isFirstVerse(item.reference.address))
      .map((item) => item.noteId),
  }
}

export async function migrateLegacyLibrary(options = {}) {
  const { libraryStore, notesStore, now = () => new Date(), activationHook } = options
  try {
    requireServices(libraryStore, notesStore)
    const currentLedger = await readLedger(libraryStore.rootDirectory)
    if (currentLedger?.version === LEGACY_MIGRATION_VERSION) return outcomeFromLedger('up-to-date', currentLedger)

    const plan = await planLegacyMigration({ libraryStore, notesStore, now })
    const token = randomUUID()
    const stagingRoot = join(libraryStore.rootDirectory, `.notebook-migration-${token}`)
    const stagingArchive = join(libraryStore.rootDirectory, `.legacy-migration-${token}`)
    try {
      await buildStagedNotebook(stagingRoot, plan, libraryStore, notesStore)
      if (plan.items.length > 0) await buildStagedArchive(stagingArchive, plan, libraryStore.rootDirectory)
      await activateStagedMigration({
        stagingRoot,
        stagingArchive: plan.items.length > 0 ? stagingArchive : null,
        archiveDate: plan.migratedAt.slice(0, 10),
        libraryStore,
        activationHook,
      })
      notesStore.index = null
    } finally {
      await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
      await rm(stagingArchive, { recursive: true, force: true }).catch(() => undefined)
    }

    return {
      status: plan.items.length > 0 ? 'migrated' : 'nothing-to-migrate',
      migrated: plan.items.length,
      unresolved: plan.unresolved.length,
      summaryNoteId: plan.summaryNoteId,
    }
  } catch (error) {
    return {
      status: 'failed', migrated: 0, unresolved: 0, summaryNoteId: null,
      message: failureMessage(error, libraryStore?.rootDirectory),
    }
  }
}

export async function resolveLegacyListNote(libraryStore, listId) {
  if (!libraryStore || typeof listId !== 'string') return null
  const ledger = await readLedger(libraryStore.rootDirectory)
  if (ledger?.version !== LEGACY_MIGRATION_VERSION) return null
  return ledger.items.find((item) => item.source === `lists/${listId}.json`)?.noteId ?? null
}

async function buildStagedNotebook(stagingRoot, plan, libraryStore, notesStore) {
  const sourceNotebook = join(libraryStore.rootDirectory, 'notebook')
  const stagingNotebook = join(stagingRoot, 'notebook')
  await mkdir(stagingRoot, { recursive: true })
  if (await isDirectory(sourceNotebook)) await cp(sourceNotebook, stagingNotebook, { recursive: true, errorOnExist: true })

  const isolatedLibrary = { rootDirectory: stagingRoot, withLibraryLock: (operation) => operation() }
  const stagedStore = new NotesStore(isolatedLibrary, notesStore.corpusService)
  await stagedStore.initialize()
  const collectionIds = new Map()

  for (const item of plan.items) {
    if (item.existing) {
      await stagedStore.migrateCollectedLinks(item.noteId)
      continue
    }
    const collectionId = await collectionIdFor(stagedStore, collectionIds, item.collectionTitle)
    await stagedStore.createNote({
      id: item.noteId,
      title: item.title,
      markdown: item.markdown,
      collectionId,
      tags: item.tags,
      archived: item.archived,
      origin: item.origin,
    })
    if (item.metadata) await stagedStore.setMigrationMetadata(item.noteId, item.metadata)
  }

  if (plan.summaryNoteId) {
    await stagedStore.createNote({
      id: plan.summaryNoteId,
      title: `Moved into Notes · ${plan.migratedAt.slice(0, 10)}`,
      markdown: summaryMarkdown(plan),
    })
  }

  await validateStagedNotes(stagedStore, plan)
  const ledger = {
    version: LEGACY_MIGRATION_VERSION,
    migratedAt: plan.migratedAt,
    items: plan.items.map(({ source, hash, noteId }) => ({ source, hash, noteId })),
    summaryNoteId: plan.summaryNoteId,
    unresolved: plan.unresolved.length,
  }
  await atomicWriteJson(join(stagingNotebook, 'migrations.json'), ledger)
  const persisted = JSON.parse(await readFile(join(stagingNotebook, 'migrations.json'), 'utf8'))
  if (persisted.items.length !== plan.items.length) throw new Error('The migration ledger count does not match the migration plan.')
}

async function validateStagedNotes(stagedStore, plan) {
  for (const item of plan.items) {
    const note = await stagedStore.getNote(item.noteId)
    if (!note) throw new Error(`Migrated note ${item.noteId} could not be read.`)
    if (item.existing) {
      if (note.links.length !== 0 || !note.markdown.includes('**Collected**')) {
        throw new Error(`Collected links were not moved into note ${item.noteId}.`)
      }
      continue
    }
    if (note.title !== item.title || note.markdown !== item.markdown) {
      throw new Error(`Migrated note ${item.noteId} does not match its planned content.`)
    }
  }
  const listed = await stagedStore.listNotes({ archived: true })
  const expected = new Set(plan.items.map((item) => item.noteId))
  if (plan.summaryNoteId) expected.add(plan.summaryNoteId)
  for (const noteId of expected) {
    if (!listed.notes.some((note) => note.id === noteId)) throw new Error(`Migrated note ${noteId} is missing from the staged index.`)
  }
}

async function buildStagedArchive(stagingArchive, plan, libraryRoot) {
  const archiveTarget = join(libraryRoot, 'legacy', plan.migratedAt.slice(0, 10))
  if (await isDirectory(archiveTarget)) await cp(archiveTarget, stagingArchive, { recursive: true, errorOnExist: true })
  else await mkdir(stagingArchive, { recursive: true })
  for (const item of plan.items) {
    const sourcePath = containedPath(libraryRoot, item.source)
    const targetPath = containedPath(stagingArchive, item.source)
    await mkdir(dirname(targetPath), { recursive: true })
    await cp(sourcePath, targetPath, { force: true })
    const copied = await readSource(targetPath)
    if (copied.hash !== item.hash) throw new Error(`The archive copy of ${item.source} failed its content check.`)
  }
}

async function activateStagedMigration({ stagingRoot, stagingArchive, archiveDate, libraryStore, activationHook }) {
  const libraryRoot = libraryStore.rootDirectory
  const currentNotebook = join(libraryRoot, 'notebook')
  const stagedNotebook = join(stagingRoot, 'notebook')
  const notebookBackup = join(libraryRoot, `.notebook-before-migration-${randomUUID()}`)
  const archiveTarget = join(libraryRoot, 'legacy', archiveDate)
  const archiveBackup = join(libraryRoot, `.legacy-before-migration-${randomUUID()}`)
  let notebookMoved = false
  let notebookActivated = false
  let archiveMoved = false
  let archiveActivated = false

  await libraryStore.withLibraryLock(async () => {
    try {
      await rename(currentNotebook, notebookBackup)
      notebookMoved = true
      if (activationHook) await activationHook({ phase: 'notebook-backed-up' })

      if (stagingArchive) {
        await mkdir(dirname(archiveTarget), { recursive: true })
        if (await isDirectory(archiveTarget)) {
          await rename(archiveTarget, archiveBackup)
          archiveMoved = true
        }
        await rename(stagingArchive, archiveTarget)
        archiveActivated = true
      }

      await rename(stagedNotebook, currentNotebook)
      notebookActivated = true
    } catch (error) {
      if (notebookActivated) await rm(currentNotebook, { recursive: true, force: true })
      if (notebookMoved) await rename(notebookBackup, currentNotebook).catch(() => undefined)
      if (archiveActivated) await rm(archiveTarget, { recursive: true, force: true })
      if (archiveMoved) await rename(archiveBackup, archiveTarget).catch(() => undefined)
      throw error
    }
  })

  await rm(notebookBackup, { recursive: true, force: true }).catch(() => undefined)
  await rm(archiveBackup, { recursive: true, force: true }).catch(() => undefined)
}

async function inventoryLegacySources(libraryRoot) {
  const inventory = { referenceNotes: [], standaloneNotes: [], lists: [], claims: [], collectedNotes: [], invalidSources: [] }
  const legacyNotesDirectory = join(libraryRoot, 'notes')
  for (const entry of await regularFiles(legacyNotesDirectory, '.md')) {
    const source = await sourceRecord(libraryRoot, join(legacyNotesDirectory, entry.name))
    if (entry.name.startsWith('ref-')) {
      inventory.referenceNotes.push({ ...source, legacyKey: entry.name.slice(4, -3) })
    } else {
      inventory.standaloneNotes.push(source)
    }
  }
  const listsDirectory = join(libraryRoot, 'lists')
  for (const entry of await regularFiles(listsDirectory, '.json')) {
    const source = await sourceRecord(libraryRoot, join(listsDirectory, entry.name))
    const value = parseJson(source.content)
    if (value && validLegacyList(value)) inventory.lists.push({ ...source, value })
    else inventory.invalidSources.push({ ...source, id: entry.name.slice(0, -5), kind: 'list', reason: 'The saved list file has an invalid shape.' })
  }
  const claimsDirectory = join(libraryRoot, 'claims')
  for (const entry of await regularFiles(claimsDirectory, '.json')) {
    const source = await sourceRecord(libraryRoot, join(claimsDirectory, entry.name))
    const value = parseJson(source.content)
    if (value && validLegacyClaim(value)) inventory.claims.push({ ...source, value })
    else inventory.invalidSources.push({ ...source, id: entry.name.slice(0, -5), kind: 'claim', reason: 'The saved place or person file has an invalid shape.' })
  }
  const notebookNotesDirectory = join(libraryRoot, 'notebook', 'notes')
  for (const entry of await regularFiles(notebookNotesDirectory, '.md')) {
    const path = join(notebookNotesDirectory, entry.name)
    const source = await sourceRecord(libraryRoot, path)
    const parsed = parseNoteFile(source.content)
    if (!isUlid(parsed.frontMatter.id) || !Array.isArray(parsed.frontMatter.links) || parsed.frontMatter.links.length === 0) continue
    inventory.collectedNotes.push({
      ...source,
      noteId: parsed.frontMatter.id,
      title: typeof parsed.frontMatter.title === 'string' ? parsed.frontMatter.title : '',
    })
  }
  return inventory
}

async function referenceMatchesFor(inventory, libraryStore, notesStore) {
  const wanted = new Set(inventory.referenceNotes.map((source) => source.legacyKey))
  const matches = new Map([...wanted].map((key) => [key, new Map()]))
  if (wanted.size === 0) return new Map()
  const add = async (corpusId, address, fallbackLabel) => {
    if (!corpusId || !address) return
    // A note file keeps the name it was given when its passage had its older address.
    const key = [address, addressBeforeMove(address)].filter(Boolean).map(referenceNoteKey).find((candidate) => wanted.has(candidate))
    if (!key) return
    const label = await displayReference(notesStore.corpusService, corpusId, address, fallbackLabel)
    matches.get(key).set(`${corpusId}|${address}`, { corpusId, address, label })
  }

  for (const source of inventory.lists) {
    for (const entry of source.value.entries) {
      await add(entry.reference.corpusId, entry.reference.start, entry.reference.displayAddress)
    }
  }
  try {
    const readingState = await libraryStore.getReadingState()
    const addresses = [readingState?.address, readingState?.selection?.anchor, readingState?.selection?.focus]
    for (const address of addresses) await add(readingState?.corpusId, address)
  } catch {}
  try {
    const corpora = await notesStore.corpusService.listCorpora()
    for (const corpus of corpora) {
      const edition = corpus.editions?.find((item) => item.installed)
      if (!edition) continue
      let units = []
      try { units = await notesStore.corpusService.readAllUnits(corpus.id, edition.id) } catch { continue }
      for (const unit of units) await add(corpus.id, unit.address, unit.displayAddress)
    }
  } catch {}
  return new Map([...matches].map(([key, values]) => [key, [...values.values()]]))
}

function listMarkdown(list) {
  const blocks = []
  if (typeof list.note === 'string' && list.note.length > 0) blocks.push(normalizeLineEndings(list.note))
  for (const entry of list.entries) {
    const target = {
      kind: 'reference', corpusId: entry.reference.corpusId, workId: workIdOfAddress(entry.reference.corpusId, entry.reference.start),
      start: entry.reference.start, end: entry.reference.end,
    }
    const lines = [renderNoteAppend({ items: [{ target, label: entry.reference.displayAddress }] })]
    for (const text of [entry.note, entry.why]) {
      if (typeof text !== 'string' || text.length === 0) continue
      for (const line of text.replace(/\r\n?/gu, '\n').split('\n')) lines.push(`  ${line}`)
    }
    if (Array.isArray(entry.tags) && entry.tags.length > 0) lines.push(`  Tags: ${entry.tags.join(', ')}`)
    blocks.push(lines.join('\n'))
  }
  return blocks.join('\n\n')
}

function listOrigin(list, capturedAt) {
  if (!['generated', 'live'].includes(list.mode)) return null
  const query = typeof list.query?.text === 'string' ? list.query.text : JSON.stringify(list.query ?? {})
  return { kind: 'search', query, behavior: 'snapshot', capturedAt, resultCount: list.entries.length }
}

function summaryMarkdown(plan) {
  const lines = ['The following items are now in Notes.', '']
  for (const item of plan.items) {
    lines.push(renderNoteAppend({ items: [{ target: { kind: 'note', noteId: item.noteId }, label: item.title || item.source }] }))
  }
  if (plan.unresolved.length > 0) {
    lines.push('', '**Needs review**')
    for (const item of plan.unresolved) lines.push(`- ${item.source}: ${item.reason}`)
  }
  if (plan.firstVerseNoteIds.length > 0) {
    lines.push('', '**Check the verse**')
    for (const noteId of plan.firstVerseNoteIds) {
      const item = plan.items.find((candidate) => candidate.noteId === noteId)
      lines.push(renderNoteAppend({ items: [{ target: { kind: 'note', noteId }, label: item.title }] }))
    }
  }
  return lines.join('\n')
}

function claimMigrationMetadata(claim) {
  const temporal = claim.temporalClaim && typeof claim.temporalClaim === 'object' ? structuredClone(claim.temporalClaim) : null
  const years = {}
  for (const [key, value] of Object.entries(temporal ?? {})) {
    if (!/year/iu.test(key) || !Number.isInteger(value)) continue
    years[key] = { legacy: value, internal: value < 0 ? value + 1 : value }
  }
  const metadata = {
    source: 'legacy-claim', claimId: claim.id, kind: claim.targetKind, subjectId: claim.targetId,
    status: claim.status, location: claim.geometry ?? null, years, temporalClaim: temporal,
  }
  if (claim.value !== undefined) metadata.value = claim.value
  if (claim.confidence !== undefined) metadata.confidence = claim.confidence
  return metadata
}

async function claimTarget(claim, corpusService) {
  if (claim.reference && typeof claim.reference === 'object') {
    const target = {
      kind: 'reference', corpusId: claim.reference.corpusId, workId: workIdOfAddress(claim.reference.corpusId, claim.reference.start),
      start: claim.reference.start, end: claim.reference.end ?? claim.reference.start,
    }
    if (isValidTarget(target)) return target
  }
  if (typeof claim.targetId !== 'string' || claim.targetId.length === 0) return null
  if (corpusService && claim.targetId.includes(':')) {
    try {
      const corpora = await corpusService.listCorpora()
      for (const corpus of corpora) {
        const resolved = await corpusService.resolve(corpus.id, claim.targetId)
        if (resolved?.ok && resolved.address === claim.targetId) return referenceTarget({ corpusId: corpus.id, address: resolved.address })
      }
    } catch {}
  }
  const target = { kind: 'entity', entityId: claim.targetId }
  return isValidTarget(target) ? target : null
}

async function collectionIdFor(store, cache, title) {
  if (!title) return null
  if (cache.has(title)) return cache.get(title)
  const existing = (await store.listCollections()).find((collection) => collection.title === title)
  const id = existing?.id ?? (await store.createCollection({ title })).id
  cache.set(title, id)
  return id
}

async function displayReference(corpusService, corpusId, address, fallback) {
  if (fallback) return fallback
  try {
    const resolved = await corpusService.resolve(corpusId, address)
    if (resolved?.ok && resolved.displayAddress) return resolved.displayAddress
  } catch {}
  return address
}

function referenceTarget(reference) {
  return {
    kind: 'reference', corpusId: reference.corpusId, workId: workIdOfAddress(reference.corpusId, reference.start),
    start: reference.address, end: reference.address,
  }
}

function listCollectionTitle(list) {
  if (typeof list.collection === 'string' && list.collection.trim()) return list.collection
  if (typeof list.collection?.title === 'string' && list.collection.title.trim()) return list.collection.title
  return 'Saved lists'
}

function legacyCollectionTitle(frontMatter) {
  if (typeof frontMatter.collection === 'string' && frontMatter.collection.trim()) return frontMatter.collection
  if (typeof frontMatter.collectionTitle === 'string' && frontMatter.collectionTitle.trim()) return frontMatter.collectionTitle
  return null
}

function legacyNoteTitle(frontMatter, id) {
  for (const value of [frontMatter.title, frontMatter.reference, frontMatter.displayAddress]) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return `Imported note ${id}`
}

function legacyCollectedItems(links) {
  if (!Array.isArray(links)) return []
  const items = []
  for (const link of links) {
    if (isValidTarget(link?.target) && typeof link.label === 'string') {
      items.push({ target: link.target, label: link.label })
      continue
    }
    const target = {
      kind: 'reference', corpusId: link?.corpusId, workId: workIdOfAddress(link?.corpusId, link?.start),
      start: link?.start, end: link?.end ?? link?.start,
    }
    if (isValidTarget(target)) items.push({ target, label: link.displayAddress ?? link.start })
  }
  return items
}

function claimSubjectLabel(claim) {
  return typeof claim.label === 'string' && claim.label.trim() ? claim.label : claim.targetId
}

function validLegacyList(value) {
  return value && isUlid(value.id) && typeof value.title === 'string' && Array.isArray(value.entries)
    && value.entries.every((entry) => entry?.reference && typeof entry.reference.corpusId === 'string'
      && typeof entry.reference.start === 'string' && typeof entry.reference.end === 'string'
      && typeof entry.reference.displayAddress === 'string')
}

function validLegacyClaim(value) {
  return value && isUlid(value.id) && value.authoredBy === 'user'
    && typeof value.targetKind === 'string' && typeof value.targetId === 'string'
    && typeof value.sourceNote === 'string'
}

function isFirstVerse(address) {
  return /^[^:]+:osis:[^.]+\.\d+\.1$/iu.test(address)
}

function normalizeLineEndings(value) {
  return value.replace(/\r\n?/gu, '\n')
}

function reserveId(reserved, requested = null) {
  let id = requested && !reserved.has(requested) ? requested : ulid()
  while (reserved.has(id)) id = ulid()
  reserved.add(id)
  return id
}

function stringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}

function referenceNoteKey(address) {
  const sanitized = address.toLowerCase().replaceAll(/[^a-z0-9.-]+/gu, '-').replaceAll(/^-+|-+$/gu, '')
  if (sanitized.length <= REFERENCE_KEY_MAX_LENGTH) return sanitized
  const digest = sha256(address).slice(0, 16)
  return `${sanitized.slice(0, REFERENCE_KEY_MAX_LENGTH - digest.length - 1)}-${digest}`
}

async function readLedger(libraryRoot) {
  try {
    const source = await readSource(join(libraryRoot, 'notebook', 'migrations.json'))
    const ledger = JSON.parse(source.content)
    return validLedger(ledger) ? ledger : null
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function validLedger(value) {
  return value && Number.isInteger(value.version) && typeof value.migratedAt === 'string'
    && Array.isArray(value.items) && value.items.every((item) => typeof item.source === 'string'
      && /^[a-f0-9]{64}$/u.test(item.hash) && isUlid(item.noteId))
}

function outcomeFromLedger(status, ledger) {
  return {
    status,
    migrated: ledger.items.length,
    unresolved: Number.isInteger(ledger.unresolved) ? ledger.unresolved : 0,
    summaryNoteId: isUlid(ledger.summaryNoteId) ? ledger.summaryNoteId : null,
  }
}

async function sourceRecord(libraryRoot, path) {
  const source = await readSource(path)
  return { ...source, relativePath: relative(libraryRoot, path).split(sep).join('/') }
}

async function readSource(path) {
  const status = await lstat(path)
  if (!status.isFile() || status.isSymbolicLink() || status.nlink !== 1 || status.size > MAX_SOURCE_BYTES) {
    throw new Error(`Legacy source ${basename(path)} is not a safe bounded file.`)
  }
  const content = await readFile(path, 'utf8')
  return { content, hash: sha256(content) }
}

async function regularFiles(directory, extension) {
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() && entry.name.endsWith(extension)).sort((a, b) => a.name.localeCompare(b.name))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

function containedPath(root, relativePath) {
  const normalizedRoot = join(root)
  const candidate = join(root, ...relativePath.split('/'))
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`
  if (candidate !== normalizedRoot && !candidate.startsWith(prefix)) throw new Error('A migration path escapes the library root.')
  return candidate
}

async function isDirectory(path) {
  try {
    const status = await lstat(path)
    return status.isDirectory() && !status.isSymbolicLink()
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function parseJson(value) {
  try { return JSON.parse(value) } catch { return null }
}

function failureMessage(error, libraryRoot) {
  const message = error instanceof Error ? error.message : String(error)
  return libraryRoot ? message.replaceAll(libraryRoot, 'library') : message
}

function requireServices(libraryStore, notesStore) {
  if (!libraryStore?.rootDirectory || !notesStore) throw new Error('Legacy migration requires the library and Notes stores.')
}
