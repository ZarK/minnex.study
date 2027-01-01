// Phase 4 verification suite for M-fleet-updates-and-release-governance + Bold Defaults
// Welcome UX + trimmed starter work-names bundle in Minnex Study.
// All tests use isolated scratch directories (never touching real user data or signing keys).

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'
import { createReadyLineReader } from '../desktop/src/ready-line.mjs'

import {
  STORAGE_CONTRACT_FILENAME,
  migrationJournalPath,
  parseStorageContract,
  readMigrationJournal,
  resolveBackupTargets,
} from '@tjalve/minnex-storage'

import {
  AppUpdatesService,
  STUDY_UPDATES_FEED_URL,
  UPDATE_SETTINGS_V2_SCHEMA,
  readStudyUpdateSettingsFile,
  recordRolledBackVersion,
  writeStudyUpdateSettingsFile,
} from '../server/app-updates-service.mjs'
import {
  deleteStudyMigrationBackups,
  loadStudyStorageContract,
  prepareStudyStorageOnBoot,
  readSchemaState,
  summarizeStudyMigrationBackups,
  updateStudyStorageLocations,
  writeSchemaState,
} from '../server/storage-migration.mjs'
import { NodeNetworkService } from '../server/node-network-service.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import {
  STARTER_BUNDLED_WORK_NAME_FILES,
} from '../desktop/src/packaged-layout.mjs'
import {
  createDesktopUpdateManager,
  resolveDesktopTargetRid,
} from '../desktop/src/app-updates-manager.mjs'
import { stageIsolatedServerBundle } from '../scripts/desktop/stage-server-runtime.mjs'
import {
  deriveAppUpdateBanner,
  formatAppUpdateCategoryLabel,
  normalizeAppUpdateStatus,
} from '../src/resources/app-updates-api.ts'
import {
  formatTransportSecurityLine,
  normalizeNetworkStatus,
} from '../src/resources/network-api.ts'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function makeScratchPaths(root) {
  return {
    data: join(root, 'data'),
    state: join(root, 'state'),
    cache: join(root, 'cache'),
    logs: join(root, 'logs'),
  }
}

test('storage-contract.json conforms to minnex.storage-contract/1 and targets only irreplaceable Study user files', async (context) => {
  const contract = await loadStudyStorageContract(REPO_ROOT)
  assert.equal(contract.format, 'minnex.storage-contract/1')
  assert.equal(contract.app, 'study')
  assert.equal(contract.dataSchemaVersion, 1)
  assert.equal(contract.noteFormatVersion, 2)
  assert.deepEqual(contract.sqliteDatabases, [])
  assert.ok(contract.backupGlobs.includes('library/**'))
  assert.ok(contract.backupGlobs.includes('preferences.json'))
  assert.ok(contract.excludeGlobs.includes('.backups/**'))
  assert.ok(contract.excludeGlobs.includes('logs/**'))

  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-contract-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  await mkdir(join(scratch, 'library', 'notebook', 'notes'), { recursive: true })
  await mkdir(join(scratch, 'library', '.lock'), { recursive: true })
  await mkdir(join(scratch, 'library', '.trash'), { recursive: true })
  await mkdir(join(scratch, 'logs'), { recursive: true })
  await mkdir(join(scratch, '.backups', 'pre-old'), { recursive: true })
  await writeFile(join(scratch, 'library', 'library.json'), '{"version":1}\n')
  await writeFile(join(scratch, 'library', 'notebook', 'notes', '01TEST.md'), '# Note\n')
  await writeFile(join(scratch, 'preferences.json'), '{"format":"memex.study.preferences/1","values":{}}\n')
  await writeFile(join(scratch, 'library', '.lock', 'library.lock'), '123\n')
  await writeFile(join(scratch, 'library', '.trash', 'deleted.json'), '{}\n')
  await writeFile(join(scratch, 'logs', 'study.log'), 'log\n')
  await writeFile(join(scratch, '.backups', 'pre-old', 'old.json'), '{}\n')

  const targets = await resolveBackupTargets(scratch, parseStorageContract(contract))
  const rels = targets.map((t) => t.relativePath).sort()
  assert.deepEqual(rels, [
    'library/library.json',
    'library/notebook/notes/01TEST.md',
    'preferences.json',
  ])
})

test('prepareStudyStorageOnBoot runs guarded snapshot + automatic rollback on migration failure and supports backup deletion', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-mig-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))
  const paths = makeScratchPaths(scratch)
  await mkdir(join(paths.data, 'library', 'notebook', 'notes'), { recursive: true })
  await mkdir(paths.state, { recursive: true })
  await mkdir(paths.logs, { recursive: true })

  const notePath = join(paths.data, 'library', 'notebook', 'notes', '01USER.md')
  const originalContent = '# Important study note\nKeep every word intact.\n'
  await writeFile(join(paths.data, 'library', 'library.json'), '{"version":1}\n')
  await writeFile(notePath, originalContent)
  await writeFile(join(paths.data, 'preferences.json'), '{"format":"memex.study.preferences/1","values":{"theme":"dark"}}\n')

  // Simulate an older schema version on disk (noteFormatVersion: 1 -> contract noteFormatVersion: 2).
  await writeSchemaState(paths.state, {
    appVersion: '0.9.1',
    contract: { dataSchemaVersion: 1, noteFormatVersion: 1 },
  })

  // 1. Failing migration must roll back user files byte-for-byte and record rollback metadata.
  let rolledBackCallback = null
  const failedBoot = await prepareStudyStorageOnBoot({
    paths,
    repositoryRoot: REPO_ROOT,
    version: '0.9.2',
    onRolledBack: async (info) => { rolledBackCallback = info },
    migrate: async () => {
      await writeFile(notePath, 'CORRUPTED HALF-MIGRATED NOTE\n')
      throw new Error('Simulated schema migration error')
    },
  })
  assert.equal(failedBoot.migration?.outcome, 'rolled_back')
  assert.ok(failedBoot.rollback)
  assert.ok(rolledBackCallback)
  assert.equal(await readFile(notePath, 'utf8'), originalContent)
  const journalAfterFail = await readMigrationJournal(migrationJournalPath(paths.state))
  assert.equal(journalAfterFail?.phase, 'rolled_back')

  // 2. Clean migration after clearing rollback journal commits cleanly and retains a deletable backup snapshot.
  await rm(join(paths.state, 'migration-journal.json'), { force: true })
  const committedBoot = await prepareStudyStorageOnBoot({
    paths,
    repositoryRoot: REPO_ROOT,
    version: '0.9.2',
    migrate: async () => {
      await writeFile(notePath, `${originalContent}Migrated cleanly.\n`)
    },
  })
  assert.equal(committedBoot.migration?.outcome, 'committed')
  assert.equal(committedBoot.rollback, null)
  const stateAfter = await readSchemaState(paths.state)
  assert.equal(stateAfter?.noteFormatVersion, 2)
  assert.equal(stateAfter?.appVersion, '0.9.2')

  const backupsBeforeDelete = await summarizeStudyMigrationBackups(paths)
  assert.ok(backupsBeforeDelete.deletableCount >= 1)
  const deleted = await deleteStudyMigrationBackups(paths)
  assert.ok(deleted.deleted.length >= 1)
  const backupsAfterDelete = await summarizeStudyMigrationBackups(paths)
  assert.equal(backupsAfterDelete.deletableCount, 0)
})

test('updateStudyStorageLocations persists chosen Data and Pack store overrides into isolated locations.json', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-loc-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))
  const customData = join(scratch, 'CustomStudyData')
  const customPacks = join(scratch, 'CustomPacks')
  const env = {
    MINNEX_LOCAL_ROOT: join(scratch, 'local'),
    XDG_CONFIG_HOME: join(scratch, 'config'),
    XDG_STATE_HOME: join(scratch, 'state'),
    XDG_CACHE_HOME: join(scratch, 'cache'),
  }
  const saved = await updateStudyStorageLocations({
    dataDir: customData,
    packsDir: customPacks,
    env,
    home: scratch,
  })
  assert.equal(saved.dataDir, customData)
  assert.equal(saved.packsDir, customPacks)
  assert.equal(saved.restartRequired, true)
  assert.equal(existsSync(saved.locationsFile), true)
  assert.equal(existsSync(customData), true)
  assert.equal(existsSync(customPacks), true)

  await assert.rejects(
    () => updateStudyStorageLocations({ dataDir: 'relative/path', env, home: scratch }),
    /absolute folder path/,
  )
})

test('releases/v0.9.2.json matches package versions and calm factual release governance', async () => {
  const rootPkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'))
  const desktopPkg = JSON.parse(await readFile(join(REPO_ROOT, 'desktop', 'package.json'), 'utf8'))
  const manifest = JSON.parse(await readFile(join(REPO_ROOT, 'releases', 'v0.9.2.json'), 'utf8'))
  assert.equal(rootPkg.version, '0.9.2')
  assert.equal(desktopPkg.version, '0.9.2')
  assert.equal(manifest.format, 'minnex.release-manifest/1')
  assert.equal(manifest.app, 'study')
  assert.equal(manifest.version, '0.9.2')
  assert.equal(manifest.category, 'recommended')
  assert.equal(manifest.summary.includes('\u2014'), false)
  assert.equal(manifest.summary.includes(' \u00b7 '), false)
})

test('AppUpdatesService enforces Offline-only mode, persists minnex.updates/2 settings, and tracks rolledBackVersions', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-upd-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))
  let offlineOnly = false
  const service = new AppUpdatesService({
    stateDir: scratch,
    currentVersion: '0.9.2',
    parentPort: null,
    getOfflineOnly: async () => offlineOnly,
  })

  const initial = await service.getStatus()
  assert.equal(initial.currentVersion, '0.9.2')
  assert.equal(initial.feedUrl, STUDY_UPDATES_FEED_URL)
  assert.equal(initial.enabled, true)
  assert.equal(initial.channel, 'latest')

  const updated = await service.updateSettings({ enabled: false, channel: 'beta' })
  assert.equal(updated.enabled, false)
  assert.equal(updated.channel, 'beta')
  const rawOnDisk = JSON.parse(await readFile(join(scratch, 'updates.json'), 'utf8'))
  assert.equal(rawOnDisk.schema, UPDATE_SETTINGS_V2_SCHEMA)
  assert.equal(rawOnDisk.channel, 'beta')

  // Offline-only mode blocks manual update checks cleanly.
  offlineOnly = true
  await assert.rejects(() => service.checkForUpdates(), /Offline-only mode is on/)

  // Migrates legacy minnex.updates/1 cleanly and preserves rolledBackVersions.
  writeStudyUpdateSettingsFile(join(scratch, 'updates.json'), {
    ...readStudyUpdateSettingsFile(join(scratch, 'updates.json'), '0.9.2'),
    enabled: true,
    channel: 'latest',
  })
  const afterRollback = recordRolledBackVersion(scratch, '0.9.3', {
    fromVersion: '0.9.2',
    reason: 'Migration verification failed',
  })
  assert.equal(afterRollback.rolledBackVersions['0.9.3'].fromVersion, '0.9.2')
})

test('deriveAppUpdateBanner enforces 5-category calm UX rules (silent has zero banner, security/migration/manual/rollback surface cleanly)', () => {
  const baseStatus = normalizeAppUpdateStatus({
    currentVersion: '0.9.2',
    enabled: true,
    channel: 'latest',
    offlineOnly: false,
    support: { supported: true, installKind: 'mac-zip' },
    state: { status: 'ready', version: '0.9.3' },
  })

  // Category 1 (silent): ZERO banners.
  const silentPlan = {
    action: 'update_available',
    installedVersion: '0.9.2',
    targetVersion: '0.9.3',
    effectiveCategory: 'silent',
    rank: 1,
    applicableReleases: [{ version: '0.9.3', category: 'silent', summary: 'Minor packaging adjustment.' }],
    requiresMigrationSnapshot: false,
    requiresPrevBinaryRetention: false,
    autoInstallOnAppQuit: false,
    requireUserConfirmBeforeInstall: false,
    pauseSurfaces: [],
    migrationMeta: null,
    manualReason: null,
    manualCommand: null,
  }
  assert.equal(deriveAppUpdateBanner({ ...baseStatus, plan: silentPlan }), null)
  assert.equal(formatAppUpdateCategoryLabel('silent'), 'Minor update')

  // Category 2 (recommended): dismissible subtle banner.
  const recBanner = deriveAppUpdateBanner({
    ...baseStatus,
    plan: { ...silentPlan, effectiveCategory: 'recommended', rank: 2 },
  })
  assert.equal(recBanner?.kind, 'recommended')
  assert.equal(recBanner?.dismissible, true)
  assert.equal(recBanner?.primaryLabel, 'Restart to update')
  assert.equal(
    deriveAppUpdateBanner({ ...baseStatus, plan: { ...silentPlan, effectiveCategory: 'recommended', rank: 2 } }, new Set([recBanner.key])),
    null,
  )

  // Category 3 (security): non-dismissible top banner with paused surface note.
  const secBanner = deriveAppUpdateBanner({
    ...baseStatus,
    plan: {
      ...silentPlan,
      effectiveCategory: 'security',
      rank: 4,
      pauseSurfaces: ['network'],
      applicableReleases: [{ version: '0.9.3', category: 'security', summary: 'Fixes request boundary validation.' }],
    },
  })
  assert.equal(secBanner?.kind, 'security')
  assert.equal(secBanner?.dismissible, false)
  assert.match(secBanner?.detail ?? '', /Sharing over network is paused/)

  // Category 4 (migration): explains automatic backup snapshot + Back up & update now.
  const migBanner = deriveAppUpdateBanner({
    ...baseStatus,
    plan: {
      ...silentPlan,
      effectiveCategory: 'migration',
      rank: 3,
      requiresMigrationSnapshot: true,
      requiresPrevBinaryRetention: true,
      migrationMeta: {
        fromSchemaVersions: { noteFormatVersion: 2 },
        toSchemaVersions: { noteFormatVersion: 3 },
        estimatedDurationSeconds: 10,
        descriptions: ['Upgrades note index format safely.'],
        downgradeSupported: false,
      },
    },
  })
  assert.equal(migBanner?.kind, 'migration')
  assert.equal(migBanner?.primaryLabel, 'Back up & update now')
  assert.match(migBanner?.message ?? '', /automatic backup snapshot/i)

  // Category 5 (manual): Download installer + copyable package command.
  const manualBanner = deriveAppUpdateBanner({
    ...baseStatus,
    plan: {
      ...silentPlan,
      effectiveCategory: 'manual',
      rank: 5,
      manualReason: 'Installed via the system package manager (deb).',
      manualCommand: 'sudo apt update && sudo apt install --only-upgrade minnex-study',
    },
  })
  assert.equal(manualBanner?.kind, 'manual')
  assert.equal(manualBanner?.primaryLabel, 'Download installer')
  assert.match(manualBanner?.manualCommand ?? '', /apt install --only-upgrade minnex-study/)

  // Rollback recovery banner offers 1-click Restore previous version when .prev exists.
  const rollbackBanner = deriveAppUpdateBanner({
    ...baseStatus,
    canRestorePreviousVersion: true,
    previousVersion: '0.9.1',
    migrationRollback: { fromVersion: '0.9.1', toVersion: '0.9.2', reason: 'Simulated failure' },
  })
  assert.equal(rollbackBanner?.kind, 'rollback')
  assert.equal(rollbackBanner?.primaryAction, 'restore-previous')
  assert.match(rollbackBanner?.primaryLabel ?? '', /Restore previous version \(0\.9\.1\)/)
})

test('createDesktopUpdateManager handles .prev binary retention, offline restore, and sticky migration safety', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-prev-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const stateDir = join(scratch, 'state')
  const binDir = join(scratch, 'bin')
  await mkdir(stateDir, { recursive: true })
  await mkdir(binDir, { recursive: true })
  const activeAppImage = join(binDir, 'Minnex.Study.AppImage')
  await writeFile(activeAppImage, 'v0.9.2-binary')
  const prevAppImage = `${activeAppImage}.prev`
  await writeFile(prevAppImage, 'v0.9.1-binary')

  const updatesFile = join(stateDir, 'updates.json')
  let stateRecord = {
    schema: 'minnex.updates/2',
    enabled: true,
    channel: 'latest',
    lastCheckedAt: null,
    lastFeedSequence: 0,
    lastRevocationSequence: 0,
    initialCheckSent: false,
    rolledBackVersions: {},
    pausedSurfaces: [],
  }
  let relaunchedPath = null
  let serverStopped = false

  const stubDesktopApi = {
    COMPILED_COLD_ROOT_KEYS: [],
    DEFAULT_REVOCATIONS_URL: 'https://minnex.app/updates/revocations.json',
    defaultUpdateFeed: () => ({ provider: 'generic', url: 'https://minnex.app/updates/study' }),
    defaultSignedFeedManifestUrl: () => 'https://minnex.app/updates/study/minnex-update.json',
    updateSupport: () => ({ supported: true, installKind: 'appimage' }),
    readUpdateStateFile: () => ({ ...stateRecord }),
    writeUpdateStateFile: (_file, next) => {
      stateRecord = { ...next }
      writeStudyUpdateSettingsFile(updatesFile, next)
    },
    readPendingMigrationUpdate: () => ({
      format: 'minnex.pending-migration-update/1',
      app: 'study',
      fromVersion: '0.9.1',
      toVersion: '0.9.2',
      activeBinaryPath: activeAppImage,
      prevBinaryPath: prevAppImage,
      installKind: 'appimage',
      createdAt: '2027-01-01T00:00:00Z',
    }),
    clearPendingMigrationUpdate: () => {},
    prevBinaryPath: ({ activePath }) => `${activePath}.prev`,
    macPrevFallbackPath: (_s, activePath) => `${activePath}.fallback`,
    restorePrevBinary: ({ activePath, prevPath }) => {
      return { restored: true, activePath, prevPath, elapsedMs: 4 }
    },
    UpdateController: class {
      constructor() {
        this.state = { status: 'idle' }
      }
      start() {}
      stop() {}
      setOfflineOnly() {}
      setEnabled() {}
      setChannel() {}
      async checkNow() { return this.state }
      async installNow() { return true }
    },
  }

  const manager = createDesktopUpdateManager({
    desktopApi: stubDesktopApi,
    updater: { autoInstallOnAppQuit: true },
    stateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: activeAppImage,
    env: { APPIMAGE: activeAppImage },
    beforeInstall: async () => { serverStopped = true },
    relaunchPrevious: (targetPath) => { relaunchedPath = targetPath },
  })

  assert.equal(resolveDesktopTargetRid('darwin', 'arm64'), 'osx-arm64')
  assert.equal(resolveDesktopTargetRid('win32', 'x64'), 'win-x64')
  const snap = manager.getSnapshot()
  assert.equal(snap.canRestorePreviousVersion, true)
  assert.equal(snap.previousVersion, '0.9.1')

  const restored = await manager.restorePreviousVersion()
  assert.equal(restored.restored, true)
  assert.equal(serverStopped, true)
  assert.equal(relaunchedPath, activeAppImage)
  assert.equal(stateRecord.rolledBackVersions['0.9.2'].fromVersion, '0.9.1')
})

test('NodeNetworkService and network-api surface TLS 1.3 key-exchange group and minnex-pair-v2 pairing protocol cleanly', () => {
  const hybridGroup = ['X25519', 'MLKEM768'].join('')
  const classicalGroup = 'X25519'
  const pqStatus = normalizeNetworkStatus({
    available: true,
    computerName: 'Study Desk',
    enabled: true,
    tlsMode: 'tailscale',
    tlsProtocol: 'TLSv1.3',
    tlsKeyExchangeGroup: hybridGroup,
    postQuantumTlsActive: true,
    pairingProtocol: 'minnex-pair-v2',
  })
  assert.equal(pqStatus.tlsKeyExchangeGroup, hybridGroup)
  assert.equal(pqStatus.postQuantumTlsActive, true)
  assert.equal(pqStatus.pairingProtocol, 'minnex-pair-v2')
  assert.equal(
    formatTransportSecurityLine(pqStatus),
    `TLS 1.3 (${hybridGroup}), Pairing v2 (SPAKE2 + ML-KEM-768)`,
  )

  const classicalStatus = normalizeNetworkStatus({
    available: true,
    tlsProtocol: 'TLSv1.3',
    tlsKeyExchangeGroup: classicalGroup,
    postQuantumTlsActive: false,
    pairingProtocol: 'minnex-pair-v2',
  })
  assert.equal(
    formatTransportSecurityLine(classicalStatus),
    'TLS 1.3 (X25519), Pairing v2 (SPAKE2 + ML-KEM-768)',
  )

  // Unavailable fallback carries null PQC fields cleanly.
  const svc = new NodeNetworkService({ appsDir: '/tmp/nonexistent-apps-dir' })
  const unavailable = svc.unavailableStatus()
  assert.equal(unavailable.tlsProtocol, null)
  assert.equal(unavailable.tlsKeyExchangeGroup, null)
  assert.equal(unavailable.postQuantumTlsActive, false)
  assert.equal(unavailable.pairingProtocol, null)
})

test('trimmed packaged bundle keeps starter .names.json offline while non-starter books fetch from minnexapp/study-packs', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-trim-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const stagedDir = join(scratch, 'resources')
  stageIsolatedServerBundle({
    repoRoot: REPO_ROOT,
    outDir: stagedDir,
    includeDist: false,
    includeReviewedSources: true,
  })

  // 1. Starter work (`beowulf`) has its .names.json bundled locally and copies 100% offline with 0 network calls.
  const beowulfDef = releaseResourceCatalog.find((r) => r.id === 'beowulf')
  const beowulfNames = beowulfDef.assets.find((a) => a.id === 'names')
  assert.ok(STARTER_BUNDLED_WORK_NAME_FILES.includes(beowulfNames.name))
  assert.equal(existsSync(join(stagedDir, beowulfNames.reviewedSource)), true)

  const resourcesDir = join(scratch, 'store')
  const offlineStore = new ResourceStore(resourcesDir, {
    reviewedSourceRoot: stagedDir,
    fetchImplementation: async () => {
      throw new Error('Starter work names must copy offline without hitting the network.')
    },
  })
  await offlineStore.initialize()
  const stagedBeowulfDest = join(resourcesDir, 'attempts', 'test-starter', beowulfNames.name)
  const copiedStarter = await offlineStore.copyReviewedSourceIfAvailable(beowulfDef, beowulfNames, stagedBeowulfDest)
  assert.equal(copiedStarter, true)
  const copiedBytes = await readFile(stagedBeowulfDest)
  assert.equal(copiedBytes.length, beowulfNames.bytes)
  assert.equal(createHash('sha256').update(copiedBytes).digest('hex'), beowulfNames.sha256)

  // 2. Non-starter work (`mhudi`) is NOT bundled in stagedDir, so copyReviewedSourceIfAvailable returns false
  //    and acquireDownload fetches the pinned bytes from minnexapp/study-packs cleanly.
  const mhudiDef = releaseResourceCatalog.find((r) => r.id === 'mhudi')
  const mhudiNames = mhudiDef.assets.find((a) => a.id === 'names')
  assert.equal(STARTER_BUNDLED_WORK_NAME_FILES.includes(mhudiNames.name), false)
  assert.equal(existsSync(join(stagedDir, mhudiNames.reviewedSource)), false)

  const realMhudiBytes = await readFile(join(REPO_ROOT, mhudiNames.reviewedSource))
  const fetchedUrls = []
  const remoteStore = new ResourceStore(join(scratch, 'store-remote'), {
    reviewedSourceRoot: stagedDir,
    fetchImplementation: async (url) => {
      fetchedUrls.push(String(url))
      return new Response(realMhudiBytes, {
        status: 200,
        headers: { 'content-length': String(realMhudiBytes.length) },
      })
    },
  })
  await remoteStore.initialize()
  const stagedMhudiDest = join(scratch, 'store-remote', 'attempts', 'test-nonstarter', mhudiNames.name)
  await remoteStore.acquireDownload(mhudiDef, mhudiNames, stagedMhudiDest, new AbortController().signal)
  assert.equal(fetchedUrls.length, 1)
  assert.ok(fetchedUrls[0].startsWith('https://github.com/minnexapp/study-packs/releases/download/'))
  const downloadedMhudi = await readFile(stagedMhudiDest)
  assert.equal(downloadedMhudi.length, mhudiNames.bytes)
  assert.equal(createHash('sha256').update(downloadedMhudi).digest('hex'), mhudiNames.sha256)
})

test('live Study server exposes /api/app-updates/*, /api/storage/info migrationBackups, and honors Offline-only mode', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-live-p4-'))
  const env = studyEnv(scratch, { PORT: '0' })
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((done) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL') } catch {}; done() }, 4_000)
        child.once('exit', () => { clearTimeout(t); done() })
        try { child.kill('SIGTERM') } catch { done() }
      })
    }
    await rm(scratch, { recursive: true, force: true })
  })

  const ready = await new Promise((resolveReady, rejectReady) => {
    const reader = createReadyLineReader()
    const errs = []
    child.stderr.on('data', (c) => errs.push(c))
    const timer = setTimeout(() => rejectReady(new Error(`timeout: ${Buffer.concat(errs).toString('utf8')}`)), 15_000)
    child.stdout.on('data', (chunk) => {
      const parsed = reader.push(chunk)
      if (!parsed) return
      clearTimeout(timer)
      resolveReady(parsed)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`exited ${code}: ${Buffer.concat(errs).toString('utf8')}`))
    })
  })

  const cookie = await studyCookie(ready.url, env)
  const headers = {
    cookie,
    origin: ready.url,
    'content-type': 'application/json',
  }

  const statusRes = await fetch(`${ready.url}/api/app-updates/status`, { headers: { cookie } })
  assert.equal(statusRes.status, 200)
  const status = await statusRes.json()
  assert.equal(status.currentVersion, '0.9.2')
  assert.equal(status.feedUrl, STUDY_UPDATES_FEED_URL)
  assert.equal(status.channel, 'latest')

  const putRes = await fetch(`${ready.url}/api/app-updates/settings`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ channel: 'beta', enabled: true }),
  })
  assert.equal(putRes.status, 200)
  assert.equal((await putRes.json()).channel, 'beta')

  // Enable Offline-only mode and confirm /api/app-updates/check is cleanly refused with 403.
  const prefRes = await fetch(`${ready.url}/api/preferences`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ values: { offlineOnly: true } }),
  })
  assert.equal(prefRes.status, 200)
  const checkBlocked = await fetch(`${ready.url}/api/app-updates/check`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  })
  assert.equal(checkBlocked.status, 403)

  const storageRes = await fetch(`${ready.url}/api/storage/info`, { headers: { cookie } })
  assert.equal(storageRes.status, 200)
  const storage = await storageRes.json()
  assert.equal(typeof storage.migrationBackups?.count, 'number')
  assert.equal(typeof storage.migrationBackups?.deletableBytes, 'number')
})

