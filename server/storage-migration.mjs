// Pre-migration snapshot & crash-recovery wiring for Minnex Study (M-fleet-updates-and-release-governance).
// Runs MigrationSnapshot recovery + guarded schema migration hook before opening user stores
// (LibraryStore, NotesStore, PreferencesStore), exposes migration backup listing/pruning,
// and supports persisting chosen Data/Pack folder overrides into locations.json.

import { existsSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path, { isAbsolute, join, resolve } from 'node:path'
import {
  STORAGE_CONTRACT_FILENAME,
  contractSchemaVersions,
  deleteCommittedMigrationBackups,
  listMigrationBackups,
  locationsFilePath,
  migrationJournalPath,
  pruneCommittedMigrationBackups,
  readLocations,
  readMigrationJournal,
  readStorageContract,
  recoverPendingMigrationOnBoot,
  runGuardedMigration,
  writeJsonAtomic,
  writeLocations,
} from '@tjalve/minnex-storage'

import { effectiveStorageEnv, STUDY_APP_ID } from './study-paths.mjs'

export const SCHEMA_STATE_FILENAME = 'storage-schema-state.json'
export const SCHEMA_STATE_FORMAT = 'minnex.study.schema-state/1'
export const PENDING_MIGRATION_UPDATE_FILENAME = 'pending-migration-update.json'
export const PENDING_MIGRATION_UPDATE_FORMAT = 'minnex.pending-migration-update/1'

export function schemaStatePath(stateDir) {
  return join(stateDir, SCHEMA_STATE_FILENAME)
}

export async function readSchemaState(stateDir) {
  const file = schemaStatePath(stateDir)
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed?.format !== SCHEMA_STATE_FORMAT) return null
    if (!Number.isSafeInteger(parsed.dataSchemaVersion) || !Number.isSafeInteger(parsed.noteFormatVersion)) {
      return null
    }
    return parsed
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) return null
    throw error
  }
}

export async function writeSchemaState(stateDir, { appVersion, contract, now = new Date() }) {
  const record = {
    format: SCHEMA_STATE_FORMAT,
    appVersion: String(appVersion),
    dataSchemaVersion: contract.dataSchemaVersion,
    noteFormatVersion: contract.noteFormatVersion,
    updatedAt: now.toISOString(),
  }
  await writeJsonAtomic(schemaStatePath(stateDir), record)
  return record
}

export async function readPendingMigrationUpdateFile(stateDir) {
  const file = join(stateDir, PENDING_MIGRATION_UPDATE_FILENAME)
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed?.format !== PENDING_MIGRATION_UPDATE_FORMAT) return null
    if (typeof parsed.fromVersion !== 'string' || typeof parsed.toVersion !== 'string') return null
    return parsed
  } catch {
    return null
  }
}

export async function loadStudyStorageContract(repositoryRoot) {
  const file = join(repositoryRoot, STORAGE_CONTRACT_FILENAME)
  return readStorageContract(file)
}

function hasExistingStudyData(dataDir) {
  return (
    existsSync(join(dataDir, 'library', 'library.json'))
    || existsSync(join(dataDir, 'library', 'notebook'))
    || existsSync(join(dataDir, 'preferences.json'))
  )
}

/**
 * Runs crash recovery for any interrupted migration journal BEFORE Study opens its user stores,
 * and runs a guarded pre-migration snapshot whenever a schema version upgrade or pending
 * Category 4 migration update is detected.
 *
 * Call this only after `acquireAppLock` succeeds (uses `skipAppLock: true` because the caller
 * already holds the exclusive per-app lock).
 */
export async function prepareStudyStorageOnBoot({
  paths,
  repositoryRoot,
  version,
  migrate = async () => {},
  verify = async () => {},
  logger = null,
  onRolledBack = null,
} = {}) {
  const contract = await loadStudyStorageContract(repositoryRoot)
  const recovery = await recoverPendingMigrationOnBoot({
    app: STUDY_APP_ID,
    paths,
    contract,
    currentAppVersion: version,
    skipAppLock: true,
    autoPruneOnCommit: true,
  })

  if (recovery.outcome === 'rolled_back' || recovery.outcome === 'auto_fallback_prev') {
    const rollbackInfo = {
      outcome: recovery.outcome,
      fromVersion: recovery.journal?.fromVersion ?? null,
      toVersion: recovery.journal?.toVersion ?? version,
      reason: recovery.journal?.failureReason ?? 'Migration interrupted before completion.',
      prevBinaryPath: recovery.journal?.prevBinaryPath ?? null,
      rollbackLogPath: recovery.rollbackLogPath ?? recovery.journal?.rollbackLogPath ?? null,
      autoFallbackPrev: recovery.outcome === 'auto_fallback_prev',
    }
    logger?.warn?.('storage', 'migration-recovered-rollback', rollbackInfo)
    if (onRolledBack) {
      await onRolledBack(rollbackInfo).catch(() => undefined)
    }
    return { contract, recovery, migration: null, rollback: rollbackInfo }
  }

  if (recovery.outcome === 'aborted_pre_migration') {
    logger?.info?.('storage', 'migration-aborted-pre-snapshot', { outcome: recovery.outcome })
  } else if (recovery.outcome === 'committed') {
    logger?.info?.('storage', 'migration-journal-committed', {
      toVersion: recovery.journal?.toVersion ?? version,
    })
  }

  const existingState = await readSchemaState(paths.state)
  const pendingUpdate = await readPendingMigrationUpdateFile(paths.state)
  const hasData = hasExistingStudyData(paths.data)

  const schemaIncreased = Boolean(
    existingState
    && (
      contract.dataSchemaVersion > existingState.dataSchemaVersion
      || contract.noteFormatVersion > existingState.noteFormatVersion
    ),
  )
  const shouldRunGuardedMigration = hasData && (Boolean(pendingUpdate) || schemaIncreased)

  if (!shouldRunGuardedMigration) {
    // Routine startup: keep schema state current in paths.state (never adding dotfiles to paths.data)
    // and prune expired committed snapshots best-effort.
    if (
      !existingState
      || existingState.dataSchemaVersion !== contract.dataSchemaVersion
      || existingState.noteFormatVersion !== contract.noteFormatVersion
      || existingState.appVersion !== version
    ) {
      await writeSchemaState(paths.state, { appVersion: version, contract }).catch(() => undefined)
    }
    void pruneCommittedMigrationBackups({ dataDir: paths.data, stateDir: paths.state }).catch(() => undefined)
    return { contract, recovery, migration: null, rollback: null }
  }

  const fromVersion = pendingUpdate?.fromVersion ?? existingState?.appVersion ?? '0.9.0'
  const fromSchemaVersions = existingState
    ? {
        dataSchemaVersion: existingState.dataSchemaVersion,
        noteFormatVersion: existingState.noteFormatVersion,
      }
    : {
        dataSchemaVersion: Math.max(0, contract.dataSchemaVersion - 1),
        noteFormatVersion: Math.max(0, contract.noteFormatVersion - 1),
      }
  const toSchemaVersions = {
    ...contractSchemaVersions(contract),
    dataSchemaVersion: contract.dataSchemaVersion,
    noteFormatVersion: contract.noteFormatVersion,
  }

  logger?.info?.('storage', 'migration-snapshot-start', {
    fromVersion,
    toVersion: version,
    fromSchemaVersions,
    toSchemaVersions,
  })

  const migration = await runGuardedMigration({
    app: STUDY_APP_ID,
    paths,
    contract,
    fromVersion,
    toVersion: version,
    fromSchemaVersions,
    toSchemaVersions,
    prevBinaryPath: pendingUpdate?.prevBinaryPath ?? null,
    activeBinaryPath: pendingUpdate?.activeBinaryPath ?? null,
    skipAppLock: true,
    autoPruneOnCommit: true,
    migrate,
    verify,
  })

  if (migration.outcome === 'committed') {
    await writeSchemaState(paths.state, { appVersion: version, contract }).catch(() => undefined)
    logger?.info?.('storage', 'migration-committed', {
      fromVersion,
      toVersion: version,
      snapshotDir: migration.snapshotDir,
    })
    return { contract, recovery, migration, rollback: null }
  }

  const rollbackInfo = {
    outcome: migration.outcome,
    fromVersion,
    toVersion: version,
    reason: migration.journal?.failureReason
      ?? (migration.error instanceof Error ? migration.error.message : 'Library migration failed.'),
    prevBinaryPath: migration.journal?.prevBinaryPath ?? pendingUpdate?.prevBinaryPath ?? null,
    rollbackLogPath: migration.rollbackLogPath ?? migration.journal?.rollbackLogPath ?? null,
    autoFallbackPrev: migration.outcome === 'auto_fallback_prev',
  }
  logger?.warn?.('storage', 'migration-rolled-back', rollbackInfo)
  if (onRolledBack) {
    await onRolledBack(rollbackInfo).catch(() => undefined)
  }
  return { contract, recovery, migration, rollback: rollbackInfo }
}

/** Summarizes migration backup snapshots inside paths.data/.backups/ for Settings -> Storage. */
export async function summarizeStudyMigrationBackups(paths) {
  try {
    const backups = await listMigrationBackups({ dataDir: paths.data, stateDir: paths.state })
    let totalBytes = 0
    let deletableCount = 0
    let deletableBytes = 0
    for (const item of backups) {
      totalBytes += item.totalBytes
      if (!item.protected) {
        deletableCount += 1
        deletableBytes += item.totalBytes
      }
    }
    return {
      count: backups.length,
      totalBytes,
      deletableCount,
      deletableBytes,
    }
  } catch {
    return { count: 0, totalBytes: 0, deletableCount: 0, deletableBytes: 0 }
  }
}

/** Deletes committed migration backup snapshots without touching any active rollback snapshot. */
export async function deleteStudyMigrationBackups(paths) {
  return deleteCommittedMigrationBackups({ dataDir: paths.data, stateDir: paths.state })
}

/** Reads any active rollback metadata from migration-journal.json on disk. */
export async function readActiveRollbackJournal(stateDir) {
  try {
    const journal = await readMigrationJournal(migrationJournalPath(stateDir))
    if (!journal || journal.phase !== 'rolled_back') return null
    return {
      fromVersion: journal.fromVersion,
      toVersion: journal.toVersion,
      reason: journal.failureReason ?? 'Migration could not finish.',
      prevBinaryPath: journal.prevBinaryPath ?? null,
      rollbackLogPath: journal.rollbackLogPath ?? null,
      updatedAt: journal.updatedAt,
    }
  } catch {
    return null
  }
}

function assertValidChosenFolder(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    const error = new Error(`${label} must be a non-empty folder path.`)
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }
  const trimmed = rawPath.trim()
  if (/[\0\r\n]/u.test(trimmed)) {
    const error = new Error(`${label} contains invalid characters.`)
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }
  if (trimmed.split(/[\\/]/).includes('..')) {
    const error = new Error(`${label} must not contain '..' path segments.`)
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }
  if (!isAbsolute(trimmed)) {
    const error = new Error(`${label} must be an absolute folder path.`)
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }
  return resolve(trimmed)
}

/**
 * Updates Study's chosen Data folder and/or shared Pack store in locations.json via @tjalve/minnex-storage.
 * Takes effect on next app launch (returns `restartRequired: true`).
 */
export async function updateStudyStorageLocations({
  dataDir = undefined,
  packsDir = undefined,
  env = process.env,
  platform = process.platform,
  home = homedir(),
} = {}) {
  const effectiveEnv = effectiveStorageEnv(env)
  const patch = {}
  if (dataDir !== undefined) {
    if (dataDir === null || dataDir === '') {
      patch.data = null
    } else {
      const resolvedData = assertValidChosenFolder(dataDir, 'Data folder')
      await mkdir(resolvedData, { recursive: true })
      const info = await stat(resolvedData)
      if (!info.isDirectory()) {
        const error = new Error('Chosen data folder path is not a directory.')
        error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
        throw error
      }
      patch.data = resolvedData
    }
  }
  if (packsDir !== undefined) {
    if (packsDir === null || packsDir === '') {
      patch.packs = null
    } else {
      const resolvedPacks = assertValidChosenFolder(packsDir, 'Pack store folder')
      await mkdir(resolvedPacks, { recursive: true })
      const info = await stat(resolvedPacks)
      if (!info.isDirectory()) {
        const error = new Error('Chosen pack store path is not a directory.')
        error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
        throw error
      }
      patch.packs = resolvedPacks
    }
  }
  if (Object.keys(patch).length === 0) {
    const error = new Error('Provide dataDir or packsDir to update folder locations.')
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }

  const file = locationsFilePath({ platform, env: effectiveEnv, home })
  const current = await readLocations(file)
  const apps = { ...(current.apps ?? {}) }
  if ('data' in patch) {
    const studyEntry = { ...(apps[STUDY_APP_ID] ?? {}) }
    if (patch.data === null) delete studyEntry.data
    else studyEntry.data = patch.data
    if (Object.keys(studyEntry).length === 0) delete apps[STUDY_APP_ID]
    else apps[STUDY_APP_ID] = studyEntry
  }
  const next = { ...current, apps }
  if ('packs' in patch) {
    if (patch.packs === null) delete next.packs
    else next.packs = patch.packs
  }
  await writeLocations(file, next)
  return {
    locationsFile: file,
    dataDir: next.apps?.[STUDY_APP_ID]?.data ?? null,
    packsDir: next.packs ?? null,
    restartRequired: true,
  }
}
