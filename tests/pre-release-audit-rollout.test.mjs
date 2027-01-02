// Comprehensive verification suite for Track A (Pre-release Update Review Sections 1, 2, 3, 5, 7)
// and Track B (Zero-Trust Capabilities & Lifecycle Findings 1, 2, 3, 9) in Minnex Study.
// Uses isolated scratch directories and real @tjalve/minnex-desktop + @tjalve/minnex-storage modules
// (zero mocked UpdateController doubles, zero real user directories touched).

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import path, { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

import { APP_RECORD_FORMAT, writeAppRecord } from '@tjalve/minnex-surfaces'
import {
  createDesktopReleaseConfig,
  resolveDesktopUpdatesConfig,
} from '../desktop/minnex-desktop.config.mjs'
import {
  createDesktopUpdateManager,
  loadBakedUpdatePolicy,
} from '../desktop/src/app-updates-manager.mjs'
import {
  SERVER_STOP_UNCONFIRMED_CODE,
  createServerProcessLifecycle,
} from '../desktop/src/server-lifecycle.mjs'
import {
  buildDesktopUpdatePolicy,
  stageDesktopUpdatePolicy,
} from '../scripts/desktop/stage-server-runtime.mjs'
import {
  AppUpdatesService,
  recordRolledBackVersion,
} from '../server/app-updates-service.mjs'
import { NodeNetworkService, appendStudyAppParam } from '../server/node-network-service.mjs'
import {
  authorizeStudyBoundaryRequest,
  extractRawSubPath,
  isHostAdminMutation,
  resolveGatewayContext,
} from '../server/request-boundary.mjs'
import {
  prepareStudyStorageOnBoot,
  readSchemaState,
  writeSchemaState,
} from '../server/storage-migration.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Load the real non-Electron @tjalve/minnex-desktop update modules directly from vendored dist/.
const desktopBuildEntry = import.meta.resolve('@tjalve/minnex-desktop/build')
const [updatesMod, schemasMod, cryptoMod, keysMod, prevMod] = await Promise.all([
  import(new URL('./updates.js', desktopBuildEntry).href),
  import(new URL('./update-schemas.js', desktopBuildEntry).href),
  import(new URL('./update-crypto.js', desktopBuildEntry).href),
  import(new URL('./update-keys.js', desktopBuildEntry).href),
  import(new URL('./prev-binary.js', desktopBuildEntry).href),
])
const realDesktopApi = {
  ...updatesMod,
  ...schemasMod,
  ...cryptoMod,
  ...keysMod,
  ...prevMod,
}

function makeFakeTimerHarness() {
  let nextId = 1
  const timers = new Map()
  return {
    setTimer(fn, ms) {
      const id = nextId++
      timers.set(id, { fn, ms })
      return { id, unref() {} }
    },
    clearTimer(handle) {
      if (handle && typeof handle === 'object') timers.delete(handle.id)
    },
    pending() {
      return [...timers.entries()].map(([id, entry]) => ({ id, ms: entry.ms, fn: entry.fn }))
    },
    async fireNext() {
      const first = timers.entries().next()
      if (first.done) return false
      const [id, entry] = first.value
      timers.delete(id)
      entry.fn()
      await new Promise((r) => setImmediate(r))
      return true
    },
  }
}

function makeSignedUpdateFixture({
  now = new Date('2027-01-02T12:00:00Z'),
  targetVersion = '0.9.3',
  category = 'recommended',
  platforms = ['all'],
  migration = null,
  security = null,
  manualInstallBelowVersion = null,
  manualReason = null,
  artifactBytes = Buffer.from('signed-study-update-payload-v0.9.3'),
  artifactFilename = 'Minnex.Study-0.9.3-linux-x64.AppImage',
  artifactKey = 'linux-x64:appimage',
  feedSequence = 1,
  revocationSequence = 1,
  timestampSequence = 1,
  revokedKeys = [],
  existingRoot = null,
  existingRelease = null,
  existingTimestamp = null,
  timestampExpiresAt = null,
} = {}) {
  const root = existingRoot ?? realDesktopApi.generateHybridKeyPair()
  const release = existingRelease ?? realDesktopApi.generateHybridKeyPair()
  const tsKeys = existingTimestamp ?? realDesktopApi.generateHybridKeyPair()

  const rootPublic = realDesktopApi.exportHybridPublicKeys(root)
  const trustAnchors = [
    {
      keyId: 'root-2027-v1',
      ed25519SpkiBase64: rootPublic.ed25519SpkiBase64,
      mldsa65SpkiBase64: rootPublic.mldsa65SpkiBase64,
      notBefore: '2026-01-01T00:00:00Z',
      notAfter: '2035-01-01T00:00:00Z',
      provisioned: true,
    },
  ]

  const releaseCert = realDesktopApi.signReleaseCertificate(
    {
      format: 'minnex.signing-cert/1',
      keyId: 'release-2027-v1',
      issuerRootKeyId: 'root-2027-v1',
      purpose: 'update-feed-signing',
      notBefore: '2026-12-01T00:00:00Z',
      notAfter: '2027-12-01T00:00:00Z',
      publicKeys: realDesktopApi.exportHybridPublicKeys(release),
    },
    root,
  )

  const tsCert = realDesktopApi.signReleaseCertificate(
    {
      format: 'minnex.signing-cert/1',
      keyId: 'timestamp-2027-v1',
      issuerRootKeyId: 'root-2027-v1',
      purpose: 'update-timestamp-signing',
      notBefore: '2026-12-01T00:00:00Z',
      notAfter: '2027-12-01T00:00:00Z',
      publicKeys: realDesktopApi.exportHybridPublicKeys(tsKeys),
    },
    root,
  )

  const revocations = realDesktopApi.signRevocationList(
    {
      format: 'minnex.key-revocation/1',
      issuerRootKeyId: 'root-2027-v1',
      sequence: revocationSequence,
      publishedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      revokedKeys,
    },
    root,
  )

  const sha256 = createHash('sha256').update(artifactBytes).digest('hex')
  const sha512 = createHash('sha512').update(artifactBytes).digest('base64')
  const feed = realDesktopApi.signUpdateFeed(
    {
      format: 'minnex.update-feed/1',
      app: 'study',
      feedSequence,
      publishedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      revocationsUrl: 'https://minnex.app/updates/revocations.json',
      channels: {
        latest: {
          version: targetVersion,
          artifacts: {
            [artifactKey]: {
              filename: artifactFilename,
              url: `https://minnex.app/updates/study/${artifactFilename}`,
              sizeBytes: artifactBytes.length,
              sha256,
              sha512,
            },
          },
        },
      },
      releases: [
        {
          format: 'minnex.release-manifest/1',
          app: 'study',
          version: targetVersion,
          channel: 'latest',
          releasedAt: now.toISOString(),
          category,
          platforms,
          summary: `Minnex Study ${targetVersion} release.`,
          ...(migration ? { migration } : {}),
          ...(security ? { security } : {}),
          ...(manualInstallBelowVersion ? { manualInstallBelowVersion } : {}),
          ...(manualReason ? { manualReason } : {}),
          wireProtocolVersion: 1,
        },
      ],
      signingCert: releaseCert,
    },
    release,
  )

  const revBytes = Buffer.from(JSON.stringify(revocations), 'utf8')
  const feedBytes = Buffer.from(JSON.stringify(feed), 'utf8')
  const timestamp = realDesktopApi.signUpdateTimestamp(
    {
      format: 'minnex.update-timestamp/1',
      app: 'study',
      timestampSequence,
      publishedAt: now.toISOString(),
      expiresAt: timestampExpiresAt ?? new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      feed: {
        sequence: feedSequence,
        sha256: createHash('sha256').update(feedBytes).digest('hex'),
        sizeBytes: feedBytes.length,
      },
      revocations: {
        sequence: revocationSequence,
        sha256: createHash('sha256').update(revBytes).digest('hex'),
        sizeBytes: revBytes.length,
      },
      signingCert: tsCert,
    },
    tsKeys,
  )
  const tsBytes = Buffer.from(JSON.stringify(timestamp), 'utf8')

  const stage1Policy = realDesktopApi.parseUpdatePolicy({
    format: 'minnex.update-policy/1',
    app: 'study',
    stage: 1,
    feedUrl: 'https://minnex.app/updates/study/minnex-update.json',
    revocationsUrl: 'https://minnex.app/updates/revocations.json',
    timestampUrl: 'https://minnex.app/updates/study/timestamp.json',
  })

  return {
    root,
    release,
    tsKeys,
    trustAnchors,
    revocations,
    timestamp,
    feed,
    revBytes,
    tsBytes,
    feedBytes,
    artifactBytes,
    stage1Policy,
    makeFetch(log = []) {
      return async (url) => {
        const href = String(url)
        log.push(href)
        if (href === stage1Policy.revocationsUrl) {
          return new Response(revBytes, { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (href === stage1Policy.timestampUrl) {
          return new Response(tsBytes, { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (href === stage1Policy.feedUrl) {
          return new Response(feedBytes, { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response('Not Found', { status: 404 })
      }
    },
  }
}

function makeFakeUpdater({
  providerVersion = '0.9.3',
  isUpdateAvailable = true,
  stagedFilePath = null,
  onDownload = null,
} = {}) {
  const listeners = new Map()
  const calls = { checkForUpdates: 0, downloadUpdate: 0, quitAndInstall: 0 }
  const autoInstallHistory = []
  let _autoInstall = true // deliberately start true to prove UpdateController forces it false immediately
  const updater = {
    autoDownload: true,
    get autoInstallOnAppQuit() { return _autoInstall },
    set autoInstallOnAppQuit(val) {
      _autoInstall = Boolean(val)
      autoInstallHistory.push(_autoInstall)
    },
    allowPrerelease: false,
    allowDowngrade: false,
    feedUrl: null,
    setFeedURL(feed) { this.feedUrl = feed },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    async checkForUpdates() {
      calls.checkForUpdates += 1
      return isUpdateAvailable
        ? { isUpdateAvailable: true, updateInfo: { version: providerVersion } }
        : { isUpdateAvailable: false, updateInfo: { version: '0.9.2' } }
    },
    async downloadUpdate() {
      calls.downloadUpdate += 1
      if (onDownload) await onDownload(updater)
      if (stagedFilePath) {
        for (const fn of listeners.get('update-downloaded') ?? []) {
          fn({ version: providerVersion, downloadedFile: stagedFilePath })
        }
        return [stagedFilePath]
      }
      return []
    },
    quitAndInstall() {
      calls.quitAndInstall += 1
    },
    calls,
    autoInstallHistory,
  }
  return updater
}

// =========================================================================================
// Track A: Build-baked update-policy/1, Unified Signed UpdateController & Whole-State Rollback
// =========================================================================================

test('Track A: baked Stage 0 policy makes zero network calls regardless of runtime MINNEX_RELEASE_STAGE', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-stage0-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const baked = loadBakedUpdatePolicy({ desktopApi: realDesktopApi })
  assert.equal(baked.format, 'minnex.update-policy/1')
  assert.equal(baked.app, 'study')
  assert.equal(baked.stage, 0)

  const timers = makeFakeTimerHarness()
  const fetched = []
  const updater = makeFakeUpdater()

  // Even if MINNEX_RELEASE_STAGE=1 is injected into process env at runtime, baked Stage 0 MUST win.
  const manager = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    updater,
    stateDir: scratch,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'Minnex.Study.AppImage'),
    env: { APPIMAGE: join(scratch, 'Minnex.Study.AppImage'), MINNEX_RELEASE_STAGE: '1' },
    fetchImpl: async (url) => {
      fetched.push(String(url))
      throw new Error('Stage 0 must never call fetch()')
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })

  assert.equal(updater.autoInstallOnAppQuit, false)
  assert.equal(manager.getSnapshot().state.status, 'off')
  manager.start()
  assert.equal(timers.pending().length, 0, 'Stage 0 must schedule zero timers')
  await manager.checkNow({ userInitiated: true })
  assert.equal(fetched.length, 0)
  assert.equal(updater.calls.checkForUpdates, 0)
  assert.equal(updater.calls.downloadUpdate, 0)
  assert.equal(updater.autoInstallOnAppQuit, false)

  // Read-only mode (updater === null) in Stage 0 also makes 0 network calls.
  const readOnly = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    updater: null,
    stateDir: scratch,
    currentVersion: '0.9.2',
    packaged: false,
    platform: 'linux',
    arch: 'x64',
    env: { MINNEX_RELEASE_STAGE: '1' },
    fetchImpl: async (url) => {
      fetched.push(String(url))
      throw new Error('Stage 0 read-only must never call fetch()')
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  readOnly.start()
  await readOnly.checkNow({ userInitiated: true })
  assert.equal(fetched.length, 0)
  assert.equal(readOnly.getSnapshot().state.status, 'off')

  // Runtime desktop source files must never read MINNEX_RELEASE_STAGE or import minnex-desktop.config.mjs.
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const mainCode = stripComments(await readFile(join(REPO_ROOT, 'desktop', 'src', 'main.mjs'), 'utf8'))
  const managerCode = stripComments(await readFile(join(REPO_ROOT, 'desktop', 'src', 'app-updates-manager.mjs'), 'utf8'))
  assert.doesNotMatch(mainCode, /MINNEX_RELEASE_STAGE|minnex-desktop\.config\.mjs/)
  assert.doesNotMatch(managerCode, /MINNEX_RELEASE_STAGE|minnex-desktop\.config\.mjs/)
})

test('Track A: Stage 1 unified signed UpdateController enforces revocations -> timestamp -> feed -> artifact digest -> handleBeforeQuit', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-stage1-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const now = new Date('2027-01-02T12:00:00Z')
  const stagedPath = join(scratch, 'Minnex.Study-0.9.3-linux-x64.AppImage')
  const fixture = makeSignedUpdateFixture({ now, targetVersion: '0.9.3', category: 'recommended' })
  await writeFile(stagedPath, fixture.artifactBytes)

  const fetched = []
  let autoInstallDuringDownload = null
  const updater = makeFakeUpdater({
    providerVersion: '0.9.3',
    stagedFilePath: stagedPath,
    onDownload: (u) => { autoInstallDuringDownload = u.autoInstallOnAppQuit },
  })
  const timers = makeFakeTimerHarness()

  const manager = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater,
    stateDir: join(scratch, 'state'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active.AppImage'),
    env: { APPIMAGE: join(scratch, 'active.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch(fetched),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: () => now,
  })

  // autoInstallOnAppQuit MUST start false.
  assert.equal(updater.autoInstallOnAppQuit, false)
  manager.start()
  assert.equal(timers.pending().length, 1)

  // Fire scheduled timer -> MUST go through signed revocations -> timestamp -> feed BEFORE provider!
  await timers.fireNext()
  const waitDeadline = Date.now() + 5_000
  while (manager.getSnapshot().state.status !== 'ready' && Date.now() < waitDeadline) {
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.deepEqual(fetched, [
    'https://minnex.app/updates/revocations.json',
    'https://minnex.app/updates/study/timestamp.json',
    'https://minnex.app/updates/study/minnex-update.json',
  ])
  assert.equal(autoInstallDuringDownload, false, 'autoInstallOnAppQuit must stay false during download')
  assert.equal(updater.calls.checkForUpdates, 1)
  assert.equal(updater.calls.downloadUpdate, 1)
  assert.equal(manager.getSnapshot().state.status, 'ready')
  assert.equal(manager.getSnapshot().plan?.action, 'update_available')
  assert.equal(manager.getSnapshot().plan?.targetVersion, '0.9.3')
  assert.equal(manager.lastFeed?.feedSequence, 1, 'bundle.feed must be unwrapped cleanly')
  assert.equal(updater.autoInstallOnAppQuit, true, 'armed only after verified plan + verified artifact')

  // Valid artifact re-verifies cleanly on before-quit.
  const quitCheckValid = manager.handleBeforeQuit()
  assert.equal(quitCheckValid.allowAutoInstall, true)
  assert.equal(updater.autoInstallOnAppQuit, true)

  // Tamper the staged artifact before quit -> handleBeforeQuit() MUST disarm autoInstallOnAppQuit & delete file!
  await writeFile(stagedPath, 'TAMPERED-BINARY-BYTES')
  const quitCheckTampered = manager.handleBeforeQuit()
  assert.equal(quitCheckTampered.allowAutoInstall, false)
  assert.equal(quitCheckTampered.reason, 'artifact_reverify_failed')
  assert.equal(updater.autoInstallOnAppQuit, false)
  assert.equal(existsSync(stagedPath), false, 'tampered staged artifact must be deleted')
})

test('Track A: Stage 1 rejects provider version mismatch, revocations survive feed rejection, and 24h restart budget persists across restarts', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-stage1-sec-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const t0 = new Date('2027-01-02T12:00:00Z')
  const stateDir = join(scratch, 'state')
  const fixture = makeSignedUpdateFixture({ now: t0, targetVersion: '0.9.3', category: 'recommended' })

  // 1. Provider version mismatch (0.9.9 vs signed plan 0.9.3) must fail closed and never arm autoInstallOnAppQuit.
  const mismatchUpdater = makeFakeUpdater({ providerVersion: '0.9.9' })
  const mismatchMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater: mismatchUpdater,
    stateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active.AppImage'),
    env: { APPIMAGE: join(scratch, 'active.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch([]),
    now: () => t0,
  })
  await mismatchMgr.checkNow({ userInitiated: true })
  assert.equal(mismatchMgr.getSnapshot().state.status, 'error')
  assert.match(mismatchMgr.getSnapshot().lastError ?? '', /provider_version_mismatch/)
  assert.equal(mismatchUpdater.calls.downloadUpdate, 0)
  assert.equal(mismatchUpdater.autoInstallOnAppQuit, false)

  // 2. Restart twice within 24 hours (t0 + 2h, t0 + 4h): persisted check budget prevents premature automatic checks!
  const t2h = new Date(t0.getTime() + 2 * 60 * 60 * 1000)
  const timers2h = makeFakeTimerHarness()
  const restart1 = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater: makeFakeUpdater(),
    stateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active.AppImage'),
    env: { APPIMAGE: join(scratch, 'active.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch([]),
    setTimer: timers2h.setTimer,
    clearTimer: timers2h.clearTimer,
    random: () => 0,
    now: () => t2h,
  })
  restart1.start()
  assert.equal(timers2h.pending().length, 1)
  assert.equal(timers2h.pending()[0].ms, 22 * 60 * 60 * 1000, '24h budget must wait remaining 22h after restart')

  const t4h = new Date(t0.getTime() + 4 * 60 * 60 * 1000)
  const timers4h = makeFakeTimerHarness()
  const restart2 = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater: makeFakeUpdater(),
    stateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active.AppImage'),
    env: { APPIMAGE: join(scratch, 'active.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch([]),
    setTimer: timers4h.setTimer,
    clearTimer: timers4h.clearTimer,
    random: () => 0,
    now: () => t4h,
  })
  restart2.start()
  assert.equal(timers4h.pending().length, 1)
  assert.equal(timers4h.pending()[0].ms, 20 * 60 * 60 * 1000, 'second restart within 24h must still honor persisted budget')

  // 3. Revoked release key: revocations.json MUST be persisted immediately BEFORE feed verification fails!
  const revokedStateDir = join(scratch, 'state-revoked')
  const revokedFixture = makeSignedUpdateFixture({
    now: t0,
    targetVersion: '0.9.3',
    revocationSequence: 2,
    revokedKeys: [{ keyId: 'release-2027-v1', revokedAt: '2027-01-02T11:00:00Z', reason: 'key_compromise' }],
  })
  const readOnlyMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: revokedFixture.stage1Policy,
    updater: null,
    stateDir: revokedStateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    env: {},
    trustAnchors: revokedFixture.trustAnchors,
    fetchImpl: revokedFixture.makeFetch([]),
    now: () => t0,
  })
  await readOnlyMgr.checkNow({ userInitiated: true })
  assert.equal(readOnlyMgr.getSnapshot().state.status, 'error')
  const persistedAfterReject = realDesktopApi.readUpdateStateFile(join(revokedStateDir, 'updates.json'), '0.9.2')
  assert.equal(persistedAfterReject.lastRevocationSequence, 2)
  assert.ok(persistedAfterReject.cachedRevokedKeyIds.includes('release-2027-v1'))
})

test('Track A: Stage 1 migration update keeps autoInstallOnAppQuit false, retains .prev binary, and read-only Linux deb resolves manual category', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-stage1-mig-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const now = new Date('2027-01-02T12:00:00Z')
  const activeBinary = join(scratch, 'Minnex.Study.AppImage')
  await writeFile(activeBinary, 'active-v0.9.2-binary')
  const stagedBinary = join(scratch, 'Minnex.Study-0.9.3-linux-x64.AppImage')

  const migFixture = makeSignedUpdateFixture({
    now,
    targetVersion: '0.9.3',
    category: 'migration',
    migration: {
      fromSchemaVersions: { noteFormatVersion: 2 },
      toSchemaVersions: { noteFormatVersion: 3 },
      estimatedDurationSeconds: 12,
      description: 'Upgrades note index format safely.',
      downgradeSupported: false,
    },
  })
  await writeFile(stagedBinary, migFixture.artifactBytes)

  const stateDir = join(scratch, 'state-mig')
  const updater = makeFakeUpdater({ providerVersion: '0.9.3', stagedFilePath: stagedBinary })
  let beforeInstallCalled = false
  const migMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: migFixture.stage1Policy,
    updater,
    stateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: activeBinary,
    env: { APPIMAGE: activeBinary },
    trustAnchors: migFixture.trustAnchors,
    fetchImpl: migFixture.makeFetch([]),
    beforeInstall: async () => { beforeInstallCalled = true },
    now: () => now,
  })

  // Background check discovers migration plan without auto-downloading.
  await migMgr.checkNow({ userInitiated: false })
  assert.equal(migMgr.getSnapshot().plan?.effectiveCategory, 'migration')
  assert.equal(updater.calls.downloadUpdate, 0)
  assert.equal(updater.autoInstallOnAppQuit, false)

  // Explicit user install downloads, verifies, keeps autoInstallOnAppQuit=false, retains .prev, and calls quitAndInstall!
  // First verify that an unconfirmed server stop blocks quitAndInstall AND clears pending-migration-update.json!
  const blockedStateDir = join(scratch, 'state-mig-blocked')
  const blockedActiveBinary = join(scratch, 'Minnex.Study.Blocked.AppImage')
  await writeFile(blockedActiveBinary, 'active-v0.9.2-blocked')
  const blockedUpdater = makeFakeUpdater({ providerVersion: '0.9.3', stagedFilePath: stagedBinary })
  const blockedMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: migFixture.stage1Policy,
    updater: blockedUpdater,
    stateDir: blockedStateDir,
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: blockedActiveBinary,
    env: { APPIMAGE: blockedActiveBinary },
    trustAnchors: migFixture.trustAnchors,
    fetchImpl: migFixture.makeFetch([]),
    beforeInstall: async () => {
      const err = new Error('The study server did not confirm exit.')
      err.code = SERVER_STOP_UNCONFIRMED_CODE
      throw err
    },
    now: () => now,
  })
  await blockedMgr.checkNow({ userInitiated: false })
  await assert.rejects(() => blockedMgr.installUpdate(), (err) => err?.code === SERVER_STOP_UNCONFIRMED_CODE)
  assert.equal(blockedUpdater.calls.quitAndInstall, 0, 'unconfirmed server stop must block quitAndInstall')
  assert.equal(realDesktopApi.readPendingMigrationUpdate(blockedStateDir), null, 'blocked install must clear pending-migration-update.json')

  const installRes = await migMgr.installUpdate()
  assert.equal(installRes.installed, true)
  assert.equal(updater.autoInstallOnAppQuit, false)
  assert.equal(migMgr.handleBeforeQuit().allowAutoInstall, false)
  assert.equal(beforeInstallCalled, true)
  assert.equal(updater.calls.quitAndInstall, 1)
  assert.equal(existsSync(`${activeBinary}.prev`), true)
  assert.equal(await readFile(`${activeBinary}.prev`, 'utf8'), 'active-v0.9.2-binary')

  // Read-only mode (updater === null) resolves security (when network capability active), silent, and manual categories cleanly!
  const secFixture = makeSignedUpdateFixture({
    now,
    targetVersion: '0.9.3',
    category: 'security',
    security: { scope: 'network', advisoryId: 'MINNEX-SA-2027-001', pauseSurfaceUntilUpdated: true },
  })
  const secMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: secFixture.stage1Policy,
    updater: null,
    stateDir: join(scratch, 'state-sec'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    env: {},
    capabilities: { networkGatewayEnabled: true },
    trustAnchors: secFixture.trustAnchors,
    fetchImpl: secFixture.makeFetch([]),
    now: () => now,
  })
  const secSnap = await secMgr.checkNow({ userInitiated: true })
  assert.equal(secSnap.plan?.action, 'update_available')
  assert.equal(secSnap.plan?.effectiveCategory, 'security')
  assert.ok(secSnap.pausedSurfaces.some((p) => p.scope === 'network' && p.requiredVersion === '0.9.3'))

  // Category 1 (silent) never auto-downloads.
  const silentFixture = makeSignedUpdateFixture({
    now,
    targetVersion: '0.9.3',
    category: 'silent',
  })
  const silentUpdater = makeFakeUpdater({ providerVersion: '0.9.3' })
  const silentMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: silentFixture.stage1Policy,
    updater: silentUpdater,
    stateDir: join(scratch, 'state-silent'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: activeBinary,
    env: { APPIMAGE: activeBinary },
    trustAnchors: silentFixture.trustAnchors,
    fetchImpl: silentFixture.makeFetch([]),
    now: () => now,
  })
  await silentMgr.checkNow({ userInitiated: true })
  assert.equal(silentMgr.getSnapshot().plan?.effectiveCategory, 'silent')
  assert.equal(silentUpdater.calls.downloadUpdate, 0)
  assert.equal(silentUpdater.autoInstallOnAppQuit, false)

  // Category 5 (manual via manualInstallBelowVersion) resolves manual without auto-download and installUpdate returns manual info.
  const manualFixture = makeSignedUpdateFixture({
    now,
    targetVersion: '0.9.3',
    category: 'manual',
    manualInstallBelowVersion: '0.9.3',
    manualReason: 'Download the new signed installer for this transition.',
  })
  const manualUpdater = makeFakeUpdater({ providerVersion: '0.9.3' })
  const manualMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: manualFixture.stage1Policy,
    updater: manualUpdater,
    stateDir: join(scratch, 'state-manual'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: activeBinary,
    env: { APPIMAGE: activeBinary },
    trustAnchors: manualFixture.trustAnchors,
    fetchImpl: manualFixture.makeFetch([]),
    now: () => now,
  })
  await manualMgr.checkNow({ userInitiated: true })
  assert.equal(manualMgr.getSnapshot().plan?.effectiveCategory, 'manual')
  assert.equal(manualUpdater.calls.downloadUpdate, 0)
  const manualInstallRes = await manualMgr.installUpdate()
  assert.equal(manualInstallRes.installed, false)
  assert.equal(manualInstallRes.manual, true)
  assert.match(manualInstallRes.manualReason ?? '', /Download the new signed installer/)
})

test('Track A: stageDesktopUpdatePolicy bakes Stage 0/1 policy and packaged builder.files layout loads cleanly without minnex-desktop.config.mjs', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-asar-sim-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  // 1. Build-time policy resolution defaults to Stage 0, switches cleanly to Stage 1 on env,
  //    and strictly rejects non-HTTPS, credentialed, or cross-origin URL combinations.
  assert.equal(buildDesktopUpdatePolicy({}).stage, 0)
  assert.equal(buildDesktopUpdatePolicy({ MINNEX_RELEASE_STAGE: '0' }).stage, 0)
  assert.equal(buildDesktopUpdatePolicy({ MINNEX_RELEASE_STAGE: '1' }).stage, 1)
  const customPolicy = buildDesktopUpdatePolicy({
    MINNEX_UPDATE_FEED_URL: 'https://updates.example/study',
    MINNEX_UPDATE_REVOCATIONS_URL: 'https://updates.example/revocations.json',
  })
  assert.equal(customPolicy.stage, 1)
  assert.equal(customPolicy.feedUrl, 'https://updates.example/study/minnex-update.json')
  assert.equal(customPolicy.revocationsUrl, 'https://updates.example/revocations.json')
  assert.equal(customPolicy.timestampUrl, 'https://updates.example/study/timestamp.json')
  assert.deepEqual(
    resolveDesktopUpdatesConfig({
      MINNEX_UPDATE_FEED_URL: 'https://updates.example/study',
      MINNEX_UPDATE_REVOCATIONS_URL: 'https://updates.example/revocations.json',
    }),
    { url: 'https://updates.example/study' },
  )
  assert.throws(() => buildDesktopUpdatePolicy({ MINNEX_RELEASE_STAGE: '2' }), /Invalid MINNEX_RELEASE_STAGE/)

  const invalidPolicyEnvs = [
    { MINNEX_UPDATE_FEED_URL: 'http://minnex.app/updates/study' },
    { MINNEX_RELEASE_STAGE: '1', MINNEX_UPDATE_REVOCATIONS_URL: 'http://minnex.app/updates/revocations.json' },
    { MINNEX_RELEASE_STAGE: '1', MINNEX_UPDATE_TIMESTAMP_URL: 'http://minnex.app/updates/study/timestamp.json' },
    { MINNEX_UPDATE_FEED_URL: 'https://user:pass@minnex.app/updates/study' },
    { MINNEX_UPDATE_FEED_URL: 'https://evil.example/updates/study' }, // cross-origin against default minnex.app revocations
    { MINNEX_RELEASE_STAGE: '1', MINNEX_UPDATE_REVOCATIONS_URL: 'https://evil.example/revocations.json' },
    { MINNEX_RELEASE_STAGE: '1', MINNEX_UPDATE_TIMESTAMP_URL: 'https://evil.example/timestamp.json' },
  ]
  for (const badEnv of invalidPolicyEnvs) {
    assert.throws(() => buildDesktopUpdatePolicy(badEnv), /non-HTTPS|credentials|Cross-origin/i)
    assert.throws(() => resolveDesktopUpdatesConfig(badEnv), /non-HTTPS|credentials|Cross-origin/i)
  }

  // 2. builder.files AND asar.required MUST both contain src/update-policy.json and src/server-lifecycle.mjs.
  const releaseCfg = createDesktopReleaseConfig({})
  assert.ok(releaseCfg.builder.files.includes('src/update-policy.json'))
  assert.ok(releaseCfg.builder.files.includes('src/server-lifecycle.mjs'))
  assert.ok(releaseCfg.asar.required.includes('src/update-policy.json'))
  assert.ok(releaseCfg.asar.required.includes('src/server-lifecycle.mjs'))

  // 3. Simulate a packaged asar tree laid out strictly from builder.files (WITHOUT minnex-desktop.config.mjs).
  const simSrcDir = join(scratch, 'src')
  await mkdir(simSrcDir, { recursive: true })
  for (const name of ['app-updates-manager.mjs', 'server-lifecycle.mjs']) {
    await copyFile(join(REPO_ROOT, 'desktop', 'src', name), join(simSrcDir, name))
  }
  const simPolicyPath = join(simSrcDir, 'update-policy.json')
  stageDesktopUpdatePolicy({ policyPath: simPolicyPath, env: { MINNEX_RELEASE_STAGE: '1' } })

  const loadedMod = await import(pathToFileURL(join(simSrcDir, 'app-updates-manager.mjs')).href)
  const loadedPolicy = loadedMod.loadBakedUpdatePolicy({ desktopApi: realDesktopApi })
  assert.equal(loadedPolicy.stage, 1)
  assert.equal(loadedPolicy.app, 'study')

  const lifecycleMod = await import(pathToFileURL(join(simSrcDir, 'server-lifecycle.mjs')).href)
  assert.equal(typeof lifecycleMod.createServerProcessLifecycle, 'function')
})

test('Track A: AppUpdatesService and recordRolledBackVersion preserve all minnex.updates/2 security fields and avoid clobbering updates.json in desktop bridge mode', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-updates-v2-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))
  const settingsFile = join(scratch, 'updates.json')
  const seeded = {
    schema: 'minnex.updates/2',
    enabled: true,
    channel: 'latest',
    lastCheckedAt: '2027-01-02T12:00:00Z',
    lastFeedSequence: 7,
    lastFeedSha256: 'b'.repeat(64),
    lastRevocationSequence: 3,
    lastRevocationSha256: 'a'.repeat(64),
    cachedRevokedKeyIds: ['release-2027-v1'],
    cachedRevocationsVerifiedAt: '2027-01-02T12:00:00Z',
    lastTimestampSequence: 11,
    lastTimestampSha256: 'c'.repeat(64),
    initialCheckSent: true,
    rolledBackVersions: {},
    pausedSurfaces: [
      {
        scope: 'network',
        advisoryId: 'MINNEX-SA-2027-001',
        requiredVersion: '0.9.3',
        pausedAt: '2027-01-02T12:00:00Z',
      },
    ],
  }
  await writeFile(settingsFile, `${JSON.stringify(seeded, null, 2)}\n`, 'utf8')

  // 1. recordRolledBackVersion must preserve all 6 anti-rollback/revocation/equivocation fields.
  recordRolledBackVersion(scratch, '0.9.3', {
    fromVersion: '0.9.2',
    reason: 'Simulated rollback',
    now: new Date('2027-01-02T13:00:00Z'),
  })
  const afterRollback = JSON.parse(await readFile(settingsFile, 'utf8'))
  assert.deepEqual(afterRollback.cachedRevokedKeyIds, ['release-2027-v1'])
  assert.equal(afterRollback.cachedRevocationsVerifiedAt, '2027-01-02T12:00:00Z')
  assert.equal(afterRollback.lastRevocationSequence, 3)
  assert.equal(afterRollback.lastRevocationSha256, 'a'.repeat(64))
  assert.equal(afterRollback.lastFeedSequence, 7)
  assert.equal(afterRollback.lastFeedSha256, 'b'.repeat(64))
  assert.equal(afterRollback.lastTimestampSequence, 11)
  assert.equal(afterRollback.lastTimestampSha256, 'c'.repeat(64))
  assert.equal(afterRollback.rolledBackVersions['0.9.3']?.fromVersion, '0.9.2')

  // 2. Standalone AppUpdatesService.updateSettings (no desktop bridge) preserves all security fields.
  const standalone = new AppUpdatesService({
    stateDir: scratch,
    currentVersion: '0.9.2',
    parentPort: null,
    isOfflineOnly: async () => false,
  })
  await standalone.updateSettings({ enabled: false })
  const afterStandalone = JSON.parse(await readFile(settingsFile, 'utf8'))
  assert.equal(afterStandalone.enabled, false)
  assert.deepEqual(afterStandalone.cachedRevokedKeyIds, ['release-2027-v1'])
  assert.equal(afterStandalone.cachedRevocationsVerifiedAt, '2027-01-02T12:00:00Z')
  assert.equal(afterStandalone.lastRevocationSha256, 'a'.repeat(64))
  assert.equal(afterStandalone.lastFeedSha256, 'b'.repeat(64))
  assert.equal(afterStandalone.lastTimestampSequence, 11)
  assert.equal(afterStandalone.lastTimestampSha256, 'c'.repeat(64))

  // 3. Desktop-bridged AppUpdatesService.updateSettings delegates directly to parentPort without clobbering disk first.
  const bridgePort = new EventEmitter()
  const bridgeMessages = []
  bridgePort.postMessage = (msg) => {
    bridgeMessages.push(msg)
    if (msg?.type === 'app-updates:request' && msg.action === 'set-settings') {
      queueMicrotask(() => {
        bridgePort.emit('message', {
          data: {
            type: 'app-updates:response',
            requestId: msg.requestId,
            ok: true,
            result: { settings: { channel: msg.payload.channel, enabled: true }, state: { status: 'idle' } },
          },
        })
      })
    }
  }
  const bridged = new AppUpdatesService({
    stateDir: scratch,
    currentVersion: '0.9.2',
    parentPort: bridgePort,
    isOfflineOnly: async () => false,
  })
  const bridgedSnap = await bridged.updateSettings({ channel: 'beta' })
  assert.equal(bridgeMessages.length, 1)
  assert.equal(bridgeMessages[0].action, 'set-settings')
  assert.deepEqual(bridgeMessages[0].payload, { channel: 'beta' })
  assert.equal(bridgedSnap.settings.channel, 'beta')
  // On disk, server did NOT write channel: 'beta' ahead of the desktop controller!
  const afterBridge = JSON.parse(await readFile(settingsFile, 'utf8'))
  assert.equal(afterBridge.channel, 'latest')
  assert.deepEqual(afterBridge.cachedRevokedKeyIds, ['release-2027-v1'])
})

test('Track A (Finding 5): whole-state rollback preserves pre-existing .restoring files, removes new extraneous paths, and recovers across 0.9.1 -> 0.9.2 -> 0.9.3', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-whole-state-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))
  const paths = {
    data: join(scratch, 'data'),
    state: join(scratch, 'state'),
    cache: join(scratch, 'cache'),
    logs: join(scratch, 'logs'),
  }
  await mkdir(join(paths.data, 'library', 'notebook', 'notes'), { recursive: true })
  await mkdir(paths.state, { recursive: true })
  await mkdir(paths.logs, { recursive: true })

  const notePath = join(paths.data, 'library', 'notebook', 'notes', '01NOTE.md')
  const restoringCollisionPath = join(paths.data, 'library', 'personal.restoring')
  const newIndexPath = join(paths.data, 'library', 'new-index.json')
  const originalNote = '# Original Study Note (v0.9.1)\n'
  const originalRestoring = 'Pre-existing user file with .restoring suffix\n'

  await writeFile(join(paths.data, 'library', 'library.json'), '{"version":1}\n')
  await writeFile(notePath, originalNote)
  await writeFile(restoringCollisionPath, originalRestoring)
  await writeFile(join(paths.data, 'preferences.json'), '{"format":"memex.study.preferences/1","values":{}}\n')

  await writeSchemaState(paths.state, {
    appVersion: '0.9.1',
    contract: { dataSchemaVersion: 1, noteFormatVersion: 1 },
  })

  // 0.9.1 -> 0.9.2 fails mid-migration after corrupting note and creating a brand-new managed file.
  const failed092 = await prepareStudyStorageOnBoot({
    paths,
    repositoryRoot: REPO_ROOT,
    version: '0.9.2',
    migrate: async () => {
      await writeFile(notePath, 'CORRUPTED-BY-0.9.2\n')
      await writeFile(newIndexPath, '{"corrupt":true}\n')
      throw new Error('Simulated 0.9.2 migration failure')
    },
  })
  assert.equal(failed092.migration?.outcome, 'rolled_back')
  assert.equal(await readFile(notePath, 'utf8'), originalNote, 'original note restored byte-for-byte')
  assert.equal(await readFile(restoringCollisionPath, 'utf8'), originalRestoring, 'unrelated .restoring file must survive rollback')
  assert.equal(existsSync(newIndexPath), false, 'newly created extraneous migration file must be removed on rollback')

  // 0.9.2 -> 0.9.3 boots with a fixed migration; superseded rolled_back journal for 0.9.2 is cleared cleanly!
  const committed093 = await prepareStudyStorageOnBoot({
    paths,
    repositoryRoot: REPO_ROOT,
    version: '0.9.3',
    migrate: async () => {
      await writeFile(notePath, `${originalNote}Cleanly upgraded in 0.9.3.\n`)
    },
  })
  assert.equal(committed093.rollback, null)
  assert.equal(committed093.migration?.outcome, 'committed')
  assert.equal((await readSchemaState(paths.state))?.appVersion, '0.9.3')
  assert.equal(await readFile(restoringCollisionPath, 'utf8'), originalRestoring)
})

// =========================================================================================
// Track B (Findings 1, 2, 3): Dual-Boundary Sharing Gate, Scoped Invites & Fragment QR Hygiene
// =========================================================================================

test('Track B (Findings 1-3): request-boundary enforces live sharing, HTTPS, edit grants, and canonicalized host-admin bypass blocks', () => {
  const launchToken = 'launch_secret_token_abcdef0123456789'
  const makeReq = (method, url, extraHeaders = {}) => ({
    method,
    url,
    headers: {
      'x-forwarded-prefix': '/study',
      'x-forwarded-host': 'desk.ts.net:14443',
      'x-forwarded-proto': 'https',
      'x-minnex-gateway-device': 'dev_0123456789abcdef',
      'x-minnex-gateway-grant-mode': 'edit',
      authorization: `Bearer ${launchToken}`,
      ...extraHeaders,
    },
    remoteAddress: '127.0.0.1',
  })

  // 1. Local desktop (!remoteViewer) succeeds even when Study sharing is OFF.
  const localReq = { method: 'GET', url: '/api/resources', headers: {}, remoteAddress: '127.0.0.1' }
  const localGw = resolveGatewayContext(localReq, { launchToken })
  assert.equal(localGw.remoteViewer, false)
  const localAuth = authorizeStudyBoundaryRequest(localReq, localGw, {
    shareState: { enabled: false, allowEdits: false, shareGeneration: 1 },
    hasLocalLaunchCredential: true,
  })
  assert.equal(localAuth.ok, true)
  assert.equal(localAuth.decision.scope, 'runLocal')

  // 2. Remote viewer when sharing is OFF gets 403 app_sharing_disabled (even on loopback Host!).
  const offReq = makeReq('GET', '/study/api/resources')
  const offGw = resolveGatewayContext(offReq, { launchToken })
  const offRes = authorizeStudyBoundaryRequest(offReq, offGw, {
    shareState: { enabled: false, allowEdits: true, shareGeneration: 2 },
  })
  assert.equal(offRes.ok, false)
  assert.equal(offRes.problem.status, 403)
  assert.equal(offRes.problem.code, 'app_sharing_disabled')
  assert.equal(offRes.problem.message, 'Sharing is turned off for Minnex Study on this computer.')

  // 3. Plain HTTP or missing X-Forwarded-Proto fails with 403 https_required.
  for (const proto of ['http', '']) {
    const req = makeReq('GET', '/study/api/resources', proto ? { 'x-forwarded-proto': proto } : { 'x-forwarded-proto': undefined })
    const gw = resolveGatewayContext(req, { launchToken })
    const res = authorizeStudyBoundaryRequest(req, gw, {
      shareState: { enabled: true, allowEdits: true, shareGeneration: 1 },
    })
    assert.equal(res.ok, false, `proto=${JSON.stringify(proto)}`)
    assert.equal(res.problem.status, 403)
    assert.equal(res.problem.code, 'https_required')
  }

  // 4. Non-safe mutations require BOTH X-Minnex-Gateway-Grant-Mode: edit AND live allowEdits === true.
  const editReq = makeReq('POST', '/study/api/library/notebook/notes')
  const editGw = resolveGatewayContext(editReq, { launchToken })
  const editDisabled = authorizeStudyBoundaryRequest(editReq, editGw, {
    shareState: { enabled: true, allowEdits: false, shareGeneration: 1 },
  })
  assert.equal(editDisabled.ok, false)
  assert.equal(editDisabled.problem.code, 'app_edit_disabled')

  const viewReq = makeReq('POST', '/study/api/library/notebook/notes', { 'x-minnex-gateway-grant-mode': 'view' })
  const viewGw = resolveGatewayContext(viewReq, { launchToken })
  const viewDenied = authorizeStudyBoundaryRequest(viewReq, viewGw, {
    shareState: { enabled: true, allowEdits: true, shareGeneration: 1 },
  })
  assert.equal(viewDenied.ok, false)
  assert.equal(viewDenied.problem.code, 'edit_grant_required')

  const editAllowed = authorizeStudyBoundaryRequest(editReq, editGw, {
    shareState: { enabled: true, allowEdits: true, shareGeneration: 1 },
  })
  assert.equal(editAllowed.ok, true)
  assert.equal(editAllowed.decision.scope, 'app:edit')

  // 5. Canonicalized host-admin & surface bypass attempts across trailing /, //, .., #fragment, %61, %2561
  //    MUST ALL fail 403 device_scope_forbidden for BOTH edit-grant AND view-only remote viewers!
  const bypassCases = [
    ['POST', '/study/api/network/settings/'],
    ['POST', '/study/api//network//settings'],
    ['POST', '/study/api/library/../network/settings'],
    ['POST', '/study/api/network/settings#fragment'],
    ['POST', '/study/%61pi/network/settings'],
    ['POST', '/study/%2561pi/network/settings'],
    ['POST', '/study/api/%61pp-updates/settings'],
    ['POST', '/study/api/%2561pp-updates/settings'],
    ['POST', '/study/api/network/pair/inv_123/close/'],
    ['PUT', '/study/api/foo/../settings'],
    ['PUT', '/study/api/%2573ettings'],
    ['POST', '/study/api/v1/auth/code'],
    ['GET', '/study/api/v1'],
    ['GET', '/study/api/v1/openapi.json'],
    ['GET', '/study/auth'],
    ['GET', '/study/auth?code=abc'],
    ['GET', '/study/api/local-packs/llm-backends?url=http://127.0.0.1:11434'],
    ['POST', '/study/api/local-packs/import'],
    ['POST', '/study/api/local-packs/preview'],
    ['DELETE', '/study/api/local-packs/pack1'],
    ['POST', '/study/api/catalogs'],
    ['POST', '/study/api/resources/beowulf/offer-folder'],
    ['POST', '/study/api/resources/beowulf/acquire'],
  ]
  for (const [method, rawUrl] of bypassCases) {
    const rawSub = extractRawSubPath(rawUrl, '/study')
    assert.equal(isHostAdminMutation(method, rawSub), true, `isHostAdminMutation must block ${method} ${rawUrl}`)
    for (const [grantMode, allowEdits] of [['edit', true], ['view', false]]) {
      const req = makeReq(method, rawUrl, { 'x-minnex-gateway-grant-mode': grantMode })
      const gw = resolveGatewayContext(req, { launchToken })
      const decision = authorizeStudyBoundaryRequest(req, gw, {
        shareState: { enabled: true, allowEdits, shareGeneration: 1 },
        rawSubPath: rawSub,
      })
      assert.equal(decision.ok, false, `boundary must block ${method} ${rawUrl} (${grantMode})`)
      assert.equal(decision.problem.status, 403)
      assert.equal(decision.problem.code, 'device_scope_forbidden')
    }
  }

  // 6. GET /study/health stays allowed when sharing is ON, and legitimate %25 filenames pass cleanly,
  //    while malformed percent sequences fail closed with 400 invalid_input.
  const healthReq = makeReq('GET', '/study/health', { 'x-minnex-gateway-grant-mode': 'view' })
  const healthDecision = authorizeStudyBoundaryRequest(healthReq, resolveGatewayContext(healthReq, { launchToken }), {
    shareState: { enabled: true, allowEdits: false, shareGeneration: 1 },
    rawSubPath: extractRawSubPath('/study/health', '/study'),
  })
  assert.equal(healthDecision.ok, true)

  const percentNoteReq = makeReq('GET', '/study/api/notes/100%25-complete.md', { 'x-minnex-gateway-grant-mode': 'view' })
  const percentDecision = authorizeStudyBoundaryRequest(percentNoteReq, resolveGatewayContext(percentNoteReq, { launchToken }), {
    shareState: { enabled: true, allowEdits: false, shareGeneration: 1 },
    rawSubPath: extractRawSubPath('/study/api/notes/100%25-complete.md', '/study'),
  })
  assert.equal(percentDecision.ok, true)

  const malformedReq = makeReq('GET', '/study/api/notes/%ZZbad', { 'x-minnex-gateway-grant-mode': 'view' })
  const malformedDecision = authorizeStudyBoundaryRequest(malformedReq, resolveGatewayContext(malformedReq, { launchToken }), {
    shareState: { enabled: true, allowEdits: false, shareGeneration: 1 },
    rawSubPath: extractRawSubPath('/study/api/notes/%ZZbad', '/study'),
  })
  assert.equal(malformedDecision.ok, false)
  assert.equal(malformedDecision.problem.status, 400)
  assert.equal(malformedDecision.problem.code, 'invalid_input')
})

test('Track B (Findings 1-3): NodeNetworkService scopes toggles to shareApps.study without disrupting acceptCompute/Photos, scopes invites, supports closeInvite, and preserves fragment #code=', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-node-zt-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  // Pure fragment-preserving appendStudyAppParam checks.
  assert.equal(
    appendStudyAppParam('https://host.ts.net:14443/pair?invite=inv_abc#code=WXYZ-6789'),
    'https://host.ts.net:14443/pair?app=study&invite=inv_abc#code=WXYZ-6789',
  )
  assert.equal(
    appendStudyAppParam('https://host.ts.net:14443/pair?code=WXYZ-6789&invite=inv_abc'),
    'https://host.ts.net:14443/pair?app=study&invite=inv_abc#code=WXYZ-6789',
  )
  assert.equal(appendStudyAppParam('http://192.168.1.5:14480/pair?code=WXYZ-6789'), null)

  // Unavailable Node must NEVER emit fallback QR codes.
  const offlineSvc = new NodeNetworkService({ appsDir: join(scratch, 'no-apps') })
  await assert.rejects(() => offlineSvc.openPairing(), (err) => err?.requestProblem?.status === 503)
  assert.equal(offlineSvc.unavailableStatus().requireHttps, true)
  assert.equal('httpPort' in offlineSvc.unavailableStatus(), false)

  // Mock Node implementing minnex.security-policy/1 with acceptCompute=true and photos:lib_01=true.
  const policyState = {
    format: 'minnex.security-policy/1',
    policyVersion: 1,
    capabilities: {
      runLocal: { enabled: true },
      sendCompute: { enabled: false, localOnlyCategories: ['health_medical'] },
      acceptCompute: { enabled: true, allowedApps: ['photos'], allowedDataCategories: ['media_vision'] },
      shareApps: {
        'photos:lib_01': { enabled: true, app: 'photos', libraryId: 'lib_01', allowEdits: false, shareGeneration: 2 },
        study: { enabled: false, app: 'study', libraryId: null, allowEdits: false, shareGeneration: 1 },
      },
      allowRemoteAdmin: { enabled: false },
    },
    transport: {
      requireHttps: true,
      tailscaleEnabled: true,
      tailscaleOnly: false,
      bindAddress: '0.0.0.0', // legacy wildcard must be cleared to null on save!
      port: 14443,
      tlsCertPath: null,
      tlsKeyPath: null,
    },
    outboundPeers: {},
  }
  let lastPairBody = null
  let closedInviteId = null
  let lastPolicyPut = null

  const socketPath = process.platform === 'win32'
    ? `\\\\.\\pipe\\minnex-study-zt-${randomUUID()}`
    : join(scratch, 'node.sock')
  const nodeServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
    const send = (status, data) => {
      const text = JSON.stringify(data)
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
      res.end(text)
    }

    if (req.method === 'GET' && url.pathname === '/v1/network/policy') return send(200, policyState)
    if (req.method === 'PUT' && url.pathname === '/v1/network/policy') {
      lastPolicyPut = body
      Object.assign(policyState, body)
      return send(200, policyState)
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/status') {
      return send(200, {
        enabled: policyState.capabilities.shareApps.study.enabled,
        listening: true,
        port: 14443,
        gatewayUrl: 'https://desk.ts.net:14443',
        computerName: 'Desk',
        tlsMode: 'tailscale',
        trustedByDefault: true,
        tailscaleEnabled: policyState.transport.tailscaleEnabled,
        tailscaleOnly: policyState.transport.tailscaleOnly,
        requireHttps: true,
      })
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/pair') return send(200, { active: false, addresses: [] })
    if (req.method === 'GET' && url.pathname === '/v1/network/devices') return send(200, { devices: [] })
    if (req.method === 'POST' && url.pathname === '/v1/network/pair') {
      lastPairBody = body
      return send(200, {
        inviteId: 'inv_study001',
        usageMode: body.usageMode,
        code: 'QWER-5678',
        expiresAt: '2027-01-02T13:00:00Z',
        gatewayUrl: 'https://desk.ts.net:14443',
        pairUrl: 'https://desk.ts.net:14443/pair?invite=inv_study001#code=QWER-5678',
        qrSvg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      })
    }
    const closeMatch = url.pathname.match(/^\/v1\/network\/pair\/([^/]+)\/close$/u)
    if (req.method === 'POST' && closeMatch) {
      closedInviteId = decodeURIComponent(closeMatch[1])
      return send(200, { active: false, closedInviteId })
    }
    return send(404, { error: { code: 'not_found', message: 'not found' } })
  })
  await new Promise((r) => nodeServer.listen(socketPath, r))
  context.after(() => new Promise((r) => nodeServer.close(r)))

  const svc = new NodeNetworkService({ appsDir: scratch, socketPath })

  // Reject requireHttps: false explicitly.
  await assert.rejects(() => svc.updateSettings({ requireHttps: false }), (err) => err?.requestProblem?.code === 'https_required')

  // Enabling Study sharing sets ONLY shareApps.study, keeps acceptCompute + photos:lib_01 intact, clears wildcard bind to null.
  await svc.updateSettings({ enabled: true, allowEdits: false })
  assert.equal(lastPolicyPut.capabilities.shareApps.study.enabled, true)
  assert.equal(lastPolicyPut.capabilities.shareApps.study.allowEdits, false)
  assert.equal(lastPolicyPut.capabilities.acceptCompute.enabled, true)
  assert.equal(lastPolicyPut.capabilities.shareApps['photos:lib_01'].enabled, true)
  assert.equal(lastPolicyPut.transport.requireHttps, true)
  assert.equal(lastPolicyPut.transport.bindAddress, null)

  // View-only invite omits app:edit when allowEdits is false.
  const viewInvite = await svc.openPairing()
  assert.equal(lastPairBody.app, 'study')
  assert.equal(lastPairBody.usageMode, 'single_use')
  assert.deepEqual(lastPairBody.approvedGrants, [{ type: 'app:view', target: { kind: 'app', app: 'study' } }])
  assert.equal(viewInvite.studyPairUrl, 'https://desk.ts.net:14443/pair?app=study&invite=inv_study001#code=QWER-5678')
  assert.equal(viewInvite.studyPairUrl.includes('?code='), false)

  // Enabling allowEdits adds app:edit to scoped invite grants.
  await svc.updateSettings({ enabled: true, allowEdits: true })
  await svc.openPairing({ usageMode: 'multi_device_window' })
  assert.equal(lastPairBody.usageMode, 'multi_device_window')
  assert.deepEqual(lastPairBody.approvedGrants, [
    { type: 'app:view', target: { kind: 'app', app: 'study' } },
    { type: 'app:edit', target: { kind: 'app', app: 'study' } },
  ])

  // closeInvite hits POST /v1/network/pair/{inviteId}/close.
  await svc.closeInvite('inv_study001')
  assert.equal(closedInviteId, 'inv_study001')

  // Turning Study sharing OFF leaves acceptCompute and photos:lib_01 completely untouched!
  await svc.updateSettings({ enabled: false })
  assert.equal(policyState.capabilities.shareApps.study.enabled, false)
  assert.equal(policyState.capabilities.acceptCompute.enabled, true)
  assert.equal(policyState.capabilities.shareApps['photos:lib_01'].enabled, true)
  assert.equal((await svc.getLiveStudyShareState()).enabled, false)

  // Persistence failures must log and surface 500 share-state-persist-failed (never silently succeed).
  const persistLogs = []
  const failingPersistSvc = new NodeNetworkService({
    appsDir: scratch,
    socketPath,
    log: (line) => persistLogs.push(line),
    savePersistedShareState: async () => {
      throw new Error('ENOSPC simulated disk full')
    },
  })
  await assert.rejects(
    () => failingPersistSvc.updateSettings({ enabled: true, allowEdits: true }),
    (err) => err?.requestProblem?.status === 500 && err?.requestProblem?.code === 'share-state-persist-failed',
  )
  assert.ok(persistLogs.some((line) => line.includes('ENOSPC simulated disk full')))
})

test('Track B (Finding 1 live server E2E): disabling shareApps.study on Node immediately blocks loopback remoteViewer while local desktop keeps working', async (context) => {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'minnex-study-live-f1-'))
  const dataDir = join(scratchRoot, 'data')
  await mkdir(dataDir, { recursive: true })

  const port = await new Promise((resolvePort, rejectPort) => {
    const s = createNetServer()
    s.once('error', rejectPort)
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      s.close(() => resolvePort(addr.port))
    })
  })

  const policy = {
    format: 'minnex.security-policy/1',
    policyVersion: 1,
    capabilities: {
      runLocal: { enabled: true },
      sendCompute: { enabled: false, localOnlyCategories: ['health_medical'] },
      acceptCompute: { enabled: true, allowedApps: ['photos'], allowedDataCategories: ['media_vision'] },
      shareApps: {
        study: { enabled: true, app: 'study', libraryId: null, allowEdits: false, shareGeneration: 1 },
      },
      allowRemoteAdmin: { enabled: false },
    },
    transport: { requireHttps: true, tailscaleEnabled: false, tailscaleOnly: false, bindAddress: null, port: 14443 },
    outboundPeers: {},
  }
  const nodeSocket = process.platform === 'win32'
    ? `\\\\.\\pipe\\minnex-study-live-f1-${randomUUID()}`
    : join(scratchRoot, 'node.sock')
  const mockNode = createHttpServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null
    const send = (status, data) => {
      const text = JSON.stringify(data)
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
      res.end(text)
    }
    if (req.method === 'PUT' && reqUrl.pathname === '/v1/network/policy' && body) {
      Object.assign(policy, body)
      return send(200, policy)
    }
    if (req.method === 'GET' && reqUrl.pathname === '/v1/network/status') {
      return send(200, {
        enabled: policy.capabilities.shareApps.study.enabled,
        listening: true,
        port: 14443,
        gatewayUrl: 'https://desk.ts.net:14443',
        computerName: 'Desk',
        tlsMode: 'tailscale',
        trustedByDefault: true,
        tailscaleEnabled: false,
        tailscaleOnly: false,
        requireHttps: true,
      })
    }
    if (req.method === 'GET' && reqUrl.pathname === '/v1/network/pair') return send(200, { active: false, addresses: [] })
    if (req.method === 'GET' && reqUrl.pathname === '/v1/network/devices') return send(200, { devices: [] })
    if (req.method === 'GET' && reqUrl.pathname === '/v1/network/policy') return send(200, policy)
    return send(404, { error: { code: 'not_found', message: 'not found' } })
  })
  await new Promise((r) => mockNode.listen(nodeSocket, r))

  const env = studyEnv(dataDir, { MINNEX_STUDY_HOME: dataDir, PORT: String(port) })
  const folders = studyFolders(env)
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'node',
    name: 'Minnex Node',
    kind: 'service',
    version: '0.9.2',
    executable: process.execPath,
    running: { pid: process.pid, startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), socket: nodeSocket },
  }, { apps: folders.apps })

  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const errors = []
  child.stderr.on('data', (c) => errors.push(c))
  context.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise((r) => child.once('exit', r))
      child.kill('SIGTERM')
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3_000))])
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    await new Promise((r) => mockNode.close(r))
    await rm(scratchRoot, { recursive: true, force: true })
    await rm(`${dataDir}-folders`, { recursive: true, force: true })
  })

  // Wait for /health
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break
    } catch {
      // booting
    }
    await new Promise((r) => setTimeout(r, 30))
  }

  const baseUrl = `http://127.0.0.1:${port}`
  const apiToken = (await readFile(join(folders.state, 'token'), 'utf8')).trim()
  const cookie = await studyCookie(baseUrl, env)
  const viewerHeaders = {
    'x-forwarded-prefix': '/study',
    'x-forwarded-host': 'desk.ts.net:14443',
    'x-forwarded-proto': 'https',
    'x-minnex-gateway-device': 'dev_0123456789abcdef',
    'x-minnex-gateway-grant-mode': 'view',
    authorization: `Bearer ${apiToken}`,
  }

  // While shareApps.study.enabled === true, remoteViewer succeeds.
  assert.equal((await fetch(`${baseUrl}/api/resources`, { headers: viewerHeaders })).status, 200)

  // Flip shareApps.study.enabled = false directly on Node (acceptCompute stays ON!).
  policy.capabilities.shareApps.study.enabled = false
  policy.capabilities.shareApps.study.shareGeneration = 2

  // Next loopback remoteViewer request MUST fail immediately with 403 app_sharing_disabled!
  const blockedRes = await fetch(`${baseUrl}/api/resources`, { headers: viewerHeaders })
  assert.equal(blockedRes.status, 403)
  assert.deepEqual(await blockedRes.json(), {
    error: {
      code: 'app_sharing_disabled',
      message: 'Sharing is turned off for Minnex Study on this computer.',
    },
  })

  // Raw encoded bypass against /api/%2561pp-updates/settings when sharing is re-enabled with edit grant MUST fail 403!
  policy.capabilities.shareApps.study.enabled = true
  policy.capabilities.shareApps.study.allowEdits = true
  const rawBypass = await new Promise((resolveReq, rejectReq) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method: 'PUT',
      path: '/study/api/%2561pp-updates/settings',
      headers: {
        host: `127.0.0.1:${port}`,
        origin: 'https://desk.ts.net:14443',
        'content-type': 'application/json',
        ...viewerHeaders,
        'x-minnex-gateway-grant-mode': 'edit',
      },
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolveReq({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
    })
    req.on('error', rejectReq)
    req.end(JSON.stringify({ enabled: false }))
  })
  assert.equal(rawBypass.status, 403)
  assert.equal(rawBypass.body.error.code, 'device_scope_forbidden')

  // Host-only preferences (offlineOnly, autoUpdate, automaticUpdates, surfaces.*, network.*)
  // cannot be tampered via PUT /api/preferences by remoteViewer!
  for (const forbiddenPref of [
    { values: { offlineOnly: true } },
    { values: { autoUpdate: false } },
    { values: { automaticUpdates: false } },
    { values: { 'surfaces.mcp.permissions': '["*"]' } },
    { values: { 'network.shareStudyEnabled': 'true' } },
  ]) {
    const prefRes = await fetch(`${baseUrl}/study/api/preferences`, {
      method: 'PUT',
      headers: {
        ...viewerHeaders,
        'x-minnex-gateway-grant-mode': 'edit',
        origin: 'https://desk.ts.net:14443',
        'content-type': 'application/json',
      },
      body: JSON.stringify(forbiddenPref),
    })
    assert.equal(prefRes.status, 403, `remoteViewer must not overwrite host preference ${JSON.stringify(forbiddenPref)}`)
    assert.equal((await prefRes.json()).error.code, 'device_scope_forbidden')
  }

  // Host-local surface & pack/catalog/resource admin routes MUST return 403 device_scope_forbidden
  // for remoteViewer (both edit and view-only grants), while GET /study/health stays 200 when sharing is ON!
  const healthOk = await fetch(`${baseUrl}/study/health`, { headers: viewerHeaders })
  assert.equal(healthOk.status, 200)
  assert.equal((await healthOk.json()).status, 'ok')

  const editViewerHeaders = {
    ...viewerHeaders,
    'x-minnex-gateway-grant-mode': 'edit',
    origin: 'https://desk.ts.net:14443',
    'content-type': 'application/json',
  }
  const liveForbiddenRequests = [
    ['POST', '/study/api/v1/auth/code', editViewerHeaders, '{}'],
    ['GET', '/study/api/v1', viewerHeaders, undefined],
    ['GET', '/study/auth?code=fake-code', viewerHeaders, undefined],
    ['GET', '/study/api/local-packs/llm-backends?url=http://127.0.0.1:11434', viewerHeaders, undefined],
    ['POST', '/study/api/local-packs/import', editViewerHeaders, JSON.stringify({ folderPath: '/tmp' })],
    ['POST', '/study/api/local-packs/preview', editViewerHeaders, JSON.stringify({ folderPath: '/tmp' })],
    ['POST', '/study/api/catalogs', editViewerHeaders, JSON.stringify({ url: 'https://example.invalid/catalog.json' })],
    ['POST', '/study/api/resources/beowulf/offer-folder', editViewerHeaders, JSON.stringify({ folder: '/tmp' })],
  ]
  for (const [method, pathUrl, headers, body] of liveForbiddenRequests) {
    const res = await fetch(`${baseUrl}${pathUrl}`, { method, headers, ...(body !== undefined ? { body } : {}) })
    assert.equal(res.status, 403, `live server must block remoteViewer ${method} ${pathUrl}`)
    assert.equal((await res.json()).error.code, 'device_scope_forbidden')
  }

  // View-only remoteViewer (with allowEdits: false) hitting host-admin routes gets device_scope_forbidden (not app_edit_disabled).
  policy.capabilities.shareApps.study.allowEdits = false
  for (const [method, pathUrl, body] of [
    ['POST', '/study/api/network/pair/inv_123/close', '{}'],
    ['PUT', '/study/api/settings', JSON.stringify({ values: {} })],
  ]) {
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method,
      headers: {
        ...viewerHeaders,
        'x-minnex-gateway-grant-mode': 'view',
        origin: 'https://desk.ts.net:14443',
        'content-type': 'application/json',
      },
      body,
    })
    assert.equal(res.status, 403, `view-only remoteViewer must get 403 on ${method} ${pathUrl}`)
    assert.equal((await res.json()).error.code, 'device_scope_forbidden')
  }

  // Local desktop PUT /api/network/settings persists <state>/network-share.json with mode 0600 (no silent failure!).
  const saveSettingsRes = await fetch(`${baseUrl}/api/network/settings`, {
    method: 'PUT',
    headers: {
      cookie,
      origin: baseUrl,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ enabled: true, allowEdits: true }),
  })
  assert.equal(saveSettingsRes.status, 200)
  const shareStatePath = join(folders.state, 'network-share.json')
  assert.equal(existsSync(shareStatePath), true, 'network-share.json must be persisted on disk')
  const persistedShareJson = JSON.parse(await readFile(shareStatePath, 'utf8'))
  assert.equal(persistedShareJson.format, 'minnex.study.network-share/1')
  assert.equal(persistedShareJson.enabled, true)
  assert.equal(persistedShareJson.allowEdits, true)
  if (process.platform !== 'win32') {
    const shareStat = await stat(shareStatePath)
    assert.equal(shareStat.mode & 0o777, 0o600, 'network-share.json must have 0600 permissions')
  }

  // Local desktop session stays 200 OK and GET /study/health is blocked with app_sharing_disabled when Study sharing is OFF!
  policy.capabilities.shareApps.study.enabled = false
  assert.equal((await fetch(`${baseUrl}/api/resources`, { headers: { cookie } })).status, 200)
  const healthOff = await fetch(`${baseUrl}/study/health`, { headers: viewerHeaders })
  assert.equal(healthOff.status, 403)
  assert.equal((await healthOff.json()).error.code, 'app_sharing_disabled')
})

// =========================================================================================
// Track B (Finding 9): Confirmed Utility-Process Shutdown & Stale-Child Exit Isolation
// =========================================================================================

function makeFakeUtilityChild({ postMessageThrows = false } = {}) {
  const emitter = new EventEmitter()
  const events = []
  emitter.postMessage = (msg) => {
    events.push({ type: 'postMessage', msg })
    if (postMessageThrows) throw new Error('IPC channel closed')
  }
  emitter.kill = () => {
    events.push({ type: 'kill' })
    return true
  }
  emitter.events = events
  return emitter
}

test('Track B (Finding 9): concurrent stopServer callers share one promise and wait for confirmed exit', async () => {
  const timers = makeFakeTimerHarness()
  const lifecycle = createServerProcessLifecycle({
    graceTimeoutMs: 5_000,
    killConfirmTimeoutMs: 5_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  let unexpectedExits = 0
  const child = makeFakeUtilityChild()
  lifecycle.attach(child, { onUnexpectedExit: () => { unexpectedExits += 1 } })

  const p1 = lifecycle.stopServer()
  const p2 = lifecycle.stopServer()
  assert.strictEqual(p1, p2, 'concurrent callers must share the exact same shutdown promise')
  assert.strictEqual(lifecycle.getActiveServer(), child, 'serverProcess must stay retained until exit fires')

  let resolved = false
  void p1.then(() => { resolved = true })
  await new Promise((r) => setImmediate(r))
  assert.equal(resolved, false, 'must not resolve before exit event')

  child.emit('exit', 0)
  const [r1, r2] = await Promise.all([p1, p2])
  assert.deepEqual(r1, { stopped: true, forced: false, exitCode: 0 })
  assert.deepEqual(r2, r1)
  assert.equal(lifecycle.getActiveServer(), null)
  assert.equal(unexpectedExits, 0)
})

test('Track B (Finding 9): postMessage throw proceeds to kill() and waits for exit instead of resolving early', async () => {
  const timers = makeFakeTimerHarness()
  const lifecycle = createServerProcessLifecycle({
    graceTimeoutMs: 5_000,
    killConfirmTimeoutMs: 5_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  const child = makeFakeUtilityChild({ postMessageThrows: true })
  lifecycle.attach(child)

  const stopPromise = lifecycle.stopServer()
  assert.deepEqual(
    child.events.map((e) => e.type),
    ['postMessage', 'kill'],
    'must invoke kill() immediately when postMessage throws',
  )

  let settled = false
  void stopPromise.then(() => { settled = true })
  await new Promise((r) => setImmediate(r))
  assert.equal(settled, false, 'must still wait for exit after kill()')
  assert.strictEqual(lifecycle.getActiveServer(), child)

  child.emit('exit', 143)
  const result = await stopPromise
  assert.deepEqual(result, { stopped: true, forced: true, exitCode: 143 })
  assert.equal(lifecycle.getActiveServer(), null)
})

test('Track B (Finding 9): grace timeout calls kill() and waits for killConfirmTimeoutMs; unconfirmed exit returns server_stop_unconfirmed and blocks restart/install', async () => {
  const timers = makeFakeTimerHarness()
  const lifecycle = createServerProcessLifecycle({
    graceTimeoutMs: 5_000,
    killConfirmTimeoutMs: 5_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })

  // Case A: slow child exits after grace timeout + kill().
  const slowChild = makeFakeUtilityChild()
  lifecycle.attach(slowChild)
  const slowStop = lifecycle.stopServer()
  assert.equal(timers.pending().length, 1)
  assert.equal(timers.pending()[0].ms, 5_000)

  await timers.fireNext() // grace timeout fires -> kill() called, killConfirmTimer armed
  assert.equal(slowChild.events.some((e) => e.type === 'kill'), true)
  assert.equal(timers.pending().length, 1)
  assert.equal(timers.pending()[0].ms, 5_000)

  slowChild.emit('exit', 137)
  assert.deepEqual(await slowStop, { stopped: true, forced: true, exitCode: 137 })

  // Case B: completely hung child never emits exit -> resolves { stopped: false, code: 'server_stop_unconfirmed' }.
  const hungChild = makeFakeUtilityChild()
  lifecycle.attach(hungChild)
  const hungStop = lifecycle.stopServer()
  await timers.fireNext() // grace timeout
  await timers.fireNext() // kill confirmation timeout
  const unconfirmed = await hungStop
  assert.equal(unconfirmed.stopped, false)
  assert.equal(unconfirmed.code, SERVER_STOP_UNCONFIRMED_CODE)
  assert.strictEqual(lifecycle.getActiveServer(), hungChild, 'hung child remains tracked until actual exit')

  // Verify restart and beforeInstall callers block starting a second server / installer when stopped === false!
  let newServerStarted = false
  const blockedRestart = async () => {
    const res = await lifecycle.stopServer()
    if (!res.stopped) return res
    newServerStarted = true
    return res
  }
  const restartAttempt = blockedRestart()
  await timers.fireNext()
  await timers.fireNext()
  assert.equal((await restartAttempt).stopped, false)
  assert.equal(newServerStarted, false, 'restart must never start a second server while old child exit is unconfirmed')
})

test('Track B (Finding 9): stale late exit from a superseded child never clears or crashes the new active server', () => {
  const lifecycle = createServerProcessLifecycle()
  const crashes = []
  const oldChild = makeFakeUtilityChild()
  const newChild = makeFakeUtilityChild()

  lifecycle.attach(oldChild, { onUnexpectedExit: (code) => crashes.push({ child: 'old', code }) })
  lifecycle.attach(newChild, { onUnexpectedExit: (code) => crashes.push({ child: 'new', code }) })

  assert.strictEqual(lifecycle.getActiveServer(), newChild)
  assert.equal(lifecycle.isCurrent(oldChild), false)
  assert.equal(lifecycle.isCurrent(newChild), true)

  // Late exit from oldChild MUST be completely ignored!
  oldChild.emit('exit', 1)
  assert.strictEqual(lifecycle.getActiveServer(), newChild, 'stale exit must not clear newChild')
  assert.deepEqual(crashes, [], 'stale exit must not trigger crash screen')

  // Real unexpected exit of newChild DOES clear and notify.
  newChild.emit('exit', 2)
  assert.equal(lifecycle.getActiveServer(), null)
  assert.deepEqual(crashes, [{ child: 'new', code: 2 }])
})

test('Track B (Finding 9 + before-quit & installUpdate disarm latching): unconfirmed server stop permanently disarms autoInstallOnAppQuit across two-pass before-quit and installUpdate', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-quit-disarm-'))
  context.after(() => rm(scratch, { recursive: true, force: true }))

  const now = new Date('2027-01-02T12:00:00Z')
  const stagedPath = join(scratch, 'Minnex.Study-0.9.3-linux-x64.AppImage')
  const fixture = makeSignedUpdateFixture({ now, targetVersion: '0.9.3', category: 'recommended' })
  await writeFile(stagedPath, fixture.artifactBytes)

  // Case 1: Two-pass Electron before-quit sequence with a hung server child (mirrors desktop/src/main.mjs).
  const timers = makeFakeTimerHarness()
  const lifecycle = createServerProcessLifecycle({
    graceTimeoutMs: 5_000,
    killConfirmTimeoutMs: 5_000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  const hungChild = makeFakeUtilityChild()
  lifecycle.attach(hungChild)

  const quitUpdater = makeFakeUpdater({ providerVersion: '0.9.3', stagedFilePath: stagedPath })
  const quitMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater: quitUpdater,
    stateDir: join(scratch, 'state-quit'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active.AppImage'),
    env: { APPIMAGE: join(scratch, 'active.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch([]),
    now: () => now,
  })
  await quitMgr.checkNow({ userInitiated: true })
  assert.equal(quitUpdater.autoInstallOnAppQuit, true, 'verified recommended update starts armed before quit')

  let quitReady = false
  let serverStopUnconfirmedOnQuit = false
  let secondPassCompleted = false
  const runBeforeQuit = () => {
    let prevented = false
    quitMgr.stop()
    if (quitReady) {
      if (serverStopUnconfirmedOnQuit) quitMgr.disarmAutoInstall()
      else quitMgr.handleBeforeQuit()
      secondPassCompleted = true
      return { prevented }
    }
    if (!lifecycle.hasActiveServer()) {
      quitMgr.handleBeforeQuit()
      return { prevented }
    }
    prevented = true
    const done = lifecycle.stopServer()
      .then((result) => {
        if (!result.stopped) {
          serverStopUnconfirmedOnQuit = true
          quitMgr.disarmAutoInstall()
        } else {
          quitMgr.handleBeforeQuit()
        }
      })
      .finally(() => {
        quitReady = true
        runBeforeQuit()
      })
    return { prevented, done }
  }

  const pass1 = runBeforeQuit()
  assert.equal(pass1.prevented, true)
  await timers.fireNext() // grace timeout
  await timers.fireNext() // kill confirmation timeout -> { stopped: false, code: 'server_stop_unconfirmed' }
  await pass1.done
  assert.equal(secondPassCompleted, true)
  assert.equal(serverStopUnconfirmedOnQuit, true)
  assert.equal(quitUpdater.autoInstallOnAppQuit, false, 'second before-quit pass must never re-arm autoInstallOnAppQuit')
  // Even a subsequent direct handleBeforeQuit() call MUST stay latched disarmed!
  const lateReverify = quitMgr.handleBeforeQuit()
  assert.deepEqual(lateReverify, { allowAutoInstall: false, reason: 'server_stop_unconfirmed' })
  assert.equal(quitUpdater.autoInstallOnAppQuit, false)

  // Case 2: installUpdate() hitting server_stop_unconfirmed on a verified RECOMMENDED update disarms & latches!
  const recUpdater = makeFakeUpdater({ providerVersion: '0.9.3', stagedFilePath: stagedPath })
  const recMgr = createDesktopUpdateManager({
    desktopApi: realDesktopApi,
    policy: fixture.stage1Policy,
    updater: recUpdater,
    stateDir: join(scratch, 'state-rec'),
    currentVersion: '0.9.2',
    packaged: true,
    platform: 'linux',
    arch: 'x64',
    exePath: join(scratch, 'active2.AppImage'),
    env: { APPIMAGE: join(scratch, 'active2.AppImage') },
    trustAnchors: fixture.trustAnchors,
    fetchImpl: fixture.makeFetch([]),
    beforeInstall: async () => {
      const err = new Error('Server exit unconfirmed')
      err.code = SERVER_STOP_UNCONFIRMED_CODE
      throw err
    },
    now: () => now,
  })
  await recMgr.checkNow({ userInitiated: true })
  assert.equal(recUpdater.autoInstallOnAppQuit, true)
  await assert.rejects(() => recMgr.installUpdate(), (err) => err?.code === SERVER_STOP_UNCONFIRMED_CODE)
  assert.equal(recUpdater.calls.quitAndInstall, 0)
  assert.equal(recUpdater.autoInstallOnAppQuit, false, 'failed installUpdate must immediately disarm autoInstallOnAppQuit')
  assert.deepEqual(recMgr.handleBeforeQuit(), { allowAutoInstall: false, reason: 'server_stop_unconfirmed' })
  assert.equal(recUpdater.autoInstallOnAppQuit, false)

  // Case 3: Verify desktop/src/main.mjs keeps the two-pass guard intact.
  const mainSource = await readFile(join(REPO_ROOT, 'desktop', 'src', 'main.mjs'), 'utf8')
  assert.match(mainSource, /let serverStopUnconfirmedOnQuit = false/)
  assert.match(mainSource, /if \(quitReady\)\s*\{\s*if \(serverStopUnconfirmedOnQuit\)\s*\{\s*updateManager\?\.disarmAutoInstall\(\)/s)
})
