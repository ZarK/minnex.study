// Local HTTP bridge and durable `minnex.updates/2` state manager for Minnex Study app updates.
// When Study runs inside the Electron desktop shell (`process.parentPort`), delegates signed
// hybrid-PQC feed verification, 5-category urgency resolution, downloads, installs, and `.prev`
// rollback to desktop/src/app-updates-manager.mjs via parentPort RPC.
// When running standalone (Node.js server / dev / tests), manages `<state>/updates.json`
// (`minnex.updates/2`), enforces Offline-only mode, and reads rollback/pending-migration state.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { readActiveRollbackJournal, readPendingMigrationUpdateFile } from './storage-migration.mjs'

const desktopBuildEntry = import.meta.resolve('@tjalve/minnex-desktop/build')
const {
  readUpdateStateFile: readCoreUpdateStateFile,
  writeUpdateStateFile: writeCoreUpdateStateFile,
} = await import(new URL('./updates.js', desktopBuildEntry).href)
const {
  UPDATE_SETTINGS_SCHEMA_V1,
  UPDATE_SETTINGS_SCHEMA_V2,
  defaultUpdateSettingsV2,
} = await import(new URL('./update-schemas.js', desktopBuildEntry).href)

export const STUDY_UPDATES_FEED_URL = 'https://minnex.app/updates/study'
export const STUDY_UPDATES_MANIFEST_URL = 'https://minnex.app/updates/study/minnex-update.json'
export const STUDY_REVOCATIONS_URL = 'https://minnex.app/updates/revocations.json'
export const STUDY_DOWNLOAD_URL = 'https://minnex.app/download'
export const UPDATE_SETTINGS_V2_SCHEMA = UPDATE_SETTINGS_SCHEMA_V2
export const UPDATE_SETTINGS_V1_SCHEMA = UPDATE_SETTINGS_SCHEMA_V1

export function defaultUpdateStateV2(version) {
  return defaultUpdateSettingsV2(String(version ?? '0.9.2'))
}

/**
 * Reads `<state>/updates.json` via `@tjalve/minnex-desktop` preserving all `minnex.updates/2`
 * security fields (`cachedRevokedKeyIds`, `cachedRevocationsVerifiedAt`, `lastFeedSha256`,
 * `lastRevocationSha256`, `lastTimestampSequence`, `lastTimestampSha256`, `pausedSurfaces`,
 * and `rolledBackVersions`).
 */
export function readStudyUpdateSettingsFile(filePath, version) {
  return readCoreUpdateStateFile(filePath, String(version ?? '0.9.2'))
}

export function writeStudyUpdateSettingsFile(filePath, nextState) {
  writeCoreUpdateStateFile(filePath, {
    ...nextState,
    schema: UPDATE_SETTINGS_V2_SCHEMA,
  })
}

export function recordRolledBackVersion(stateDir, version, { fromVersion, reason, now = new Date() }) {
  const filePath = path.join(stateDir, 'updates.json')
  const current = readStudyUpdateSettingsFile(filePath, version)
  const next = {
    ...current,
    rolledBackVersions: {
      ...current.rolledBackVersions,
      [version]: {
        fromVersion: String(fromVersion ?? ''),
        rolledBackAt: now.toISOString(),
        reason: String(reason ?? 'Migration rolled back'),
      },
    },
  }
  writeStudyUpdateSettingsFile(filePath, next)
  return next
}

function problem(status, code, message) {
  const error = new Error(message)
  error.requestProblem = { status, code, message }
  return error
}

export class AppUpdatesService {
  constructor({
    stateDir,
    currentVersion,
    getOfflineOnly = async () => false,
    parentPort = process.parentPort ?? null,
    desktopRpcTimeoutMs = 15_000,
    standaloneChecker = null,
    initialRollback = null,
  }) {
    this.stateDir = stateDir
    this.settingsFile = path.join(stateDir, 'updates.json')
    this.currentVersion = currentVersion
    this.getOfflineOnly = getOfflineOnly
    this.parentPort = parentPort
    this.desktopRpcTimeoutMs = desktopRpcTimeoutMs
    this.standaloneChecker = standaloneChecker
    this.initialRollback = initialRollback
    this.pendingRpc = new Map()
    this.lastDesktopSnapshot = null
    this.lastStandaloneResult = null

    if (this.parentPort && typeof this.parentPort.on === 'function') {
      this.parentPort.on('message', (event) => {
        const data = event?.data
        if (!data || typeof data !== 'object') return
        if (data.type === 'app-updates:state' && data.snapshot) {
          this.lastDesktopSnapshot = data.snapshot
          return
        }
        if (data.type === 'app-updates:response' && typeof data.requestId === 'string') {
          const entry = this.pendingRpc.get(data.requestId)
          if (!entry) return
          this.pendingRpc.delete(data.requestId)
          clearTimeout(entry.timer)
          if (data.ok) entry.resolve(data.result)
          else entry.reject(problem(data.status ?? 500, data.code ?? 'update-error', data.error ?? 'Update action failed.'))
        }
      })
    }
  }

  hasDesktopBridge() {
    return Boolean(this.parentPort && typeof this.parentPort.postMessage === 'function')
  }

  notifyOfflineOnly(offlineOnly) {
    if (!this.hasDesktopBridge()) return
    try {
      this.parentPort.postMessage({ type: 'app-updates:set-offline-only', offlineOnly: Boolean(offlineOnly) })
    } catch {
      // Desktop shell may be exiting.
    }
  }

  #callDesktop(action, payload = {}) {
    if (!this.hasDesktopBridge()) return Promise.resolve(null)
    const requestId = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(requestId)
        reject(problem(504, 'desktop-bridge-timeout', 'The desktop updater did not answer in time.'))
      }, this.desktopRpcTimeoutMs)
      timer.unref?.()
      this.pendingRpc.set(requestId, { resolve, reject, timer })
      try {
        this.parentPort.postMessage({ type: 'app-updates:request', requestId, action, payload })
      } catch (error) {
        this.pendingRpc.delete(requestId)
        clearTimeout(timer)
        reject(problem(503, 'desktop-bridge-unavailable', error instanceof Error ? error.message : String(error)))
      }
    })
  }

  async #detectRollbackAndPrev() {
    const [journalRollback, pendingUpdate] = await Promise.all([
      readActiveRollbackJournal(this.stateDir),
      readPendingMigrationUpdateFile(this.stateDir),
    ])
    const rollback = this.initialRollback ?? journalRollback
    const candidatePrevPath = rollback?.prevBinaryPath ?? pendingUpdate?.prevBinaryPath ?? null
    const prevExists = Boolean(candidatePrevPath && existsSync(candidatePrevPath))
    const previousVersion = rollback?.fromVersion ?? pendingUpdate?.fromVersion ?? null
    return { rollback, prevExists, previousVersion }
  }

  async getStatus() {
    const offlineOnly = Boolean(await this.getOfflineOnly().catch(() => false))
    const { rollback, prevExists, previousVersion } = await this.#detectRollbackAndPrev()

    if (this.hasDesktopBridge()) {
      try {
        const snapshot = await this.#callDesktop('status', { offlineOnly })
        if (snapshot) {
          this.lastDesktopSnapshot = snapshot
          return {
            ...snapshot,
            offlineOnly,
            migrationRollback: snapshot.migrationRollback ?? rollback,
            canRestorePreviousVersion: Boolean(snapshot.canRestorePreviousVersion || prevExists),
            previousVersion: snapshot.previousVersion ?? previousVersion,
          }
        }
      } catch {
        // Fall through to cached snapshot or local disk state if bridge is busy.
      }
      if (this.lastDesktopSnapshot) {
        return {
          ...this.lastDesktopSnapshot,
          offlineOnly,
          migrationRollback: this.lastDesktopSnapshot.migrationRollback ?? rollback,
          canRestorePreviousVersion: Boolean(this.lastDesktopSnapshot.canRestorePreviousVersion || prevExists),
          previousVersion: this.lastDesktopSnapshot.previousVersion ?? previousVersion,
        }
      }
    }

    const fileState = readStudyUpdateSettingsFile(this.settingsFile, this.currentVersion)
    const effectiveEnabled = fileState.enabled && !offlineOnly
    const state = this.lastStandaloneResult?.state
      ?? (effectiveEnabled ? { status: 'idle', ...(fileState.lastCheckedAt ? { checkedAt: fileState.lastCheckedAt } : {}) } : { status: 'off' })
    return {
      currentVersion: this.currentVersion,
      feedUrl: STUDY_UPDATES_FEED_URL,
      downloadUrl: STUDY_DOWNLOAD_URL,
      enabled: fileState.enabled,
      channel: fileState.channel,
      offlineOnly,
      support: {
        supported: false,
        installKind: 'unknown',
        reason: 'Desktop self-updates run inside the installed Minnex Study app.',
      },
      state,
      plan: this.lastStandaloneResult?.plan ?? null,
      checkedAt: this.lastStandaloneResult?.checkedAt ?? fileState.lastCheckedAt,
      lastError: this.lastStandaloneResult?.lastError ?? null,
      canRestorePreviousVersion: prevExists,
      previousVersion,
      migrationRollback: rollback,
      rolledBackVersions: fileState.rolledBackVersions,
    }
  }

  async updateSettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw problem(400, 'invalid-shape', 'Update settings require an object.')
    }
    const nextPatch = {}
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') {
        throw problem(400, 'invalid-shape', 'enabled must be true or false.')
      }
      nextPatch.enabled = patch.enabled
    }
    if (patch.channel !== undefined) {
      if (patch.channel !== 'latest' && patch.channel !== 'beta') {
        throw problem(400, 'invalid-shape', 'channel must be "latest" or "beta".')
      }
      nextPatch.channel = patch.channel
    }
    if (Object.keys(nextPatch).length === 0) {
      return this.getStatus()
    }

    if (this.hasDesktopBridge()) {
      // Delegate directly to desktop UpdateController so server-side writes never race or clobber updates.json.
      const snapshot = await this.#callDesktop('set-settings', nextPatch)
      if (snapshot) {
        this.lastDesktopSnapshot = snapshot
        return snapshot
      }
    }

    const current = readStudyUpdateSettingsFile(this.settingsFile, this.currentVersion)
    writeStudyUpdateSettingsFile(this.settingsFile, {
      ...current,
      ...nextPatch,
    })
    return this.getStatus()
  }

  async checkForUpdates() {
    const offlineOnly = Boolean(await this.getOfflineOnly().catch(() => false))
    if (offlineOnly) {
      throw problem(403, 'offline-mode', 'Offline-only mode is on. Turn it off in Online & privacy to check for updates.')
    }

    if (this.hasDesktopBridge()) {
      const snapshot = await this.#callDesktop('check', { offlineOnly: false })
      if (snapshot) {
        this.lastDesktopSnapshot = snapshot
        return snapshot
      }
    }

    if (typeof this.standaloneChecker === 'function') {
      const current = readStudyUpdateSettingsFile(this.settingsFile, this.currentVersion)
      const result = await this.standaloneChecker({
        currentVersion: this.currentVersion,
        channel: current.channel,
        settingsFile: this.settingsFile,
        state: current,
      })
      const checkedAt = result?.checkedAt ?? new Date().toISOString()
      const updated = readStudyUpdateSettingsFile(this.settingsFile, this.currentVersion)
      writeStudyUpdateSettingsFile(this.settingsFile, {
        ...updated,
        lastCheckedAt: checkedAt,
        initialCheckSent: true,
      })
      this.lastStandaloneResult = { ...result, checkedAt }
      return this.getStatus()
    }

    const checkedAt = new Date().toISOString()
    const current = readStudyUpdateSettingsFile(this.settingsFile, this.currentVersion)
    writeStudyUpdateSettingsFile(this.settingsFile, { ...current, lastCheckedAt: checkedAt })
    this.lastStandaloneResult = {
      checkedAt,
      lastError: null,
      state: { status: 'idle', checkedAt },
      plan: { action: 'up_to_date', installedVersion: this.currentVersion, targetVersion: this.currentVersion },
    }
    return this.getStatus()
  }

  async installUpdate() {
    if (this.hasDesktopBridge()) {
      return this.#callDesktop('install', {})
    }
    throw problem(409, 'desktop-required', 'Restarting to install updates is available inside the installed Minnex Study desktop app.')
  }

  async restorePreviousVersion() {
    if (this.hasDesktopBridge()) {
      return this.#callDesktop('restore-prev', {})
    }
    throw problem(409, 'prev-unavailable', 'Restoring a previous version is available inside the installed Minnex Study desktop app when a previous version is retained.')
  }
}
