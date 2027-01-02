// Unified Hybrid-PQC 5-category desktop update manager and `.prev` binary rollback coordinator
// for Minnex Study's Electron shell.
//
// Security invariants (Pre-release Update Review Sections 1–3):
// - Reads its baked-in `minnex.update-policy/1` JSON artifact packaged inside `app.asar`
//   (`desktop/src/update-policy.json`). NEVER reads `MINNEX_RELEASE_STAGE` or build config at runtime.
// - Stage 0 builds stay strictly `status: "off"` and make ZERO network requests on startup,
//   24-hour timers, or manual checks.
// - Stage 1 routes ALL operations (startup, 24h persisted-budget timer, manual check, retry,
//   channel switch, download, `handleBeforeQuit()`, `installNow()`) through `@tjalve/minnex-desktop`'s
//   unified signed `UpdateController` (or read-only `authorizeSignedDesktopUpdate` when `updater` is null).
// - `autoInstallOnAppQuit` stays `false` until signed revocations -> timestamp -> feed verification,
//   provider version parity, and downloaded artifact SHA-256/SHA-512 checks all pass, and is re-verified
//   on normal quit (`handleBeforeQuit()`) and explicit install (`installNow()`).

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const STUDY_APP_ID = 'study'
export const STUDY_PACKAGE_NAME = 'minnex-study'
export const STUDY_DOWNLOAD_URL = 'https://minnex.app/download'
export const BAKED_UPDATE_POLICY_URL = new URL('./update-policy.json', import.meta.url)

const DEFAULT_READ_ONLY_INTERVAL_MS = 24 * 60 * 60 * 1000
const DEFAULT_READ_ONLY_JITTER_MAX_MS = 30 * 60 * 1000
const DEFAULT_READ_ONLY_FIRST_CHECK_DELAY_MS = 30 * 1000

export function resolveDesktopTargetRid(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') return arch === 'x64' ? 'osx-x64' : 'osx-arm64'
  if (platform === 'win32') return arch === 'arm64' ? 'win-arm64' : 'win-x64'
  if (platform === 'linux') return arch === 'arm64' ? 'linux-arm64' : 'linux-x64'
  return 'linux-x64'
}

export function resolveActiveBinaryPath({
  packaged,
  platform = process.platform,
  exePath,
  env = process.env,
}) {
  if (!packaged || !exePath) return null
  if (platform === 'linux' && env.APPIMAGE) return env.APPIMAGE
  if (platform === 'darwin') {
    const match = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/u.exec(exePath)
    return match ? match[1] : exePath
  }
  if (platform === 'win32') {
    return path.win32.dirname(exePath)
  }
  return exePath
}

export function detectRetainedPrevBinary({
  desktopApi,
  platform = process.platform,
  activePath,
  stateDir,
  installKind,
  pendingMigration = null,
}) {
  if (pendingMigration?.prevBinaryPath && existsSync(pendingMigration.prevBinaryPath)) {
    return {
      prevPath: pendingMigration.prevBinaryPath,
      previousVersion: pendingMigration.fromVersion ?? null,
    }
  }
  if (!activePath) return { prevPath: null, previousVersion: null }
  const primary = desktopApi.prevBinaryPath({ platform, activePath, installKind })
  if (primary && existsSync(primary)) {
    return { prevPath: primary, previousVersion: pendingMigration?.fromVersion ?? null }
  }
  if (platform === 'darwin' && stateDir) {
    const fallback = desktopApi.macPrevFallbackPath(stateDir, activePath)
    if (fallback && existsSync(fallback)) {
      return { prevPath: fallback, previousVersion: pendingMigration?.fromVersion ?? null }
    }
  }
  return { prevPath: null, previousVersion: null }
}

/**
 * Loads and validates the build-baked `desktop/src/update-policy.json` (`minnex.update-policy/1`).
 * Never reads `process.env.MINNEX_RELEASE_STAGE` or imports `minnex-desktop.config.mjs`.
 */
export function loadBakedUpdatePolicy({
  desktopApi,
  policyUrl = BAKED_UPDATE_POLICY_URL,
} = {}) {
  const rawText = readFileSync(policyUrl, 'utf8')
  const parsed = JSON.parse(rawText)
  const policy = desktopApi.parseUpdatePolicy(parsed)
  if (policy.app !== STUDY_APP_ID) {
    throw new Error(`Baked update policy app "${policy.app}" does not match "${STUDY_APP_ID}".`)
  }
  return policy
}

/**
 * Executes the fail-closed signed update authorization chain (`revocations.json` -> `timestamp.json` ->
 * `minnex-update.json`), persisting revocations before feed evaluation and unwrapping `feed` properly.
 */
export async function fetchAndResolveSignedStudyFeed({
  desktopApi,
  policy,
  currentVersion,
  channel,
  target,
  installKind,
  support = undefined,
  settingsFile,
  offlineOnly = false,
  capabilities = {},
  feedUrl = undefined,
  revocationsUrl = undefined,
  timestampUrl = undefined,
  trustAnchors = undefined,
  fetchImpl = globalThis.fetch,
  allowLoopbackHttp = false,
  clockSkewToleranceMs = undefined,
  now = () => new Date(),
}) {
  const currentTime = now()
  const stateFile = desktopApi.readUpdateStateFile(settingsFile, currentVersion)

  if (policy?.stage === 0) {
    return {
      ok: false,
      code: 'stage_0_disabled',
      checkedAt: null,
      plan: null,
      feed: null,
      revocations: null,
      timestamp: null,
      stateFile,
      error: null,
    }
  }

  if (offlineOnly) {
    return {
      ok: true,
      code: null,
      checkedAt: currentTime.toISOString(),
      plan: { action: 'offline_disabled', installedVersion: currentVersion },
      feed: null,
      revocations: null,
      timestamp: null,
      stateFile,
      error: null,
    }
  }

  const auth = await desktopApi.authorizeSignedDesktopUpdate({
    version: currentVersion,
    channel,
    offlineOnly,
    stateFile,
    persistState: (next) => desktopApi.writeUpdateStateFile(settingsFile, next),
    signed: {
      app: STUDY_APP_ID,
      ...(policy ? { policy } : {}),
      ...(feedUrl ? { feedUrl } : {}),
      ...(revocationsUrl ? { revocationsUrl } : {}),
      ...(timestampUrl ? { timestampUrl } : {}),
      ...(trustAnchors ? { trustAnchors } : {}),
      target,
      installKind,
      ...(support ? { support } : {}),
      packageName: STUDY_PACKAGE_NAME,
      capabilities,
      fetch: fetchImpl,
      allowLoopbackHttp,
      ...(clockSkewToleranceMs !== undefined ? { clockSkewToleranceMs } : {}),
    },
    now: currentTime,
  })

  if (!auth.ok) {
    return {
      ok: false,
      code: auth.code,
      checkedAt: currentTime.toISOString(),
      plan: null,
      feed: null,
      revocations: null,
      timestamp: null,
      stateFile: auth.stateFile,
      error: `${auth.code}: ${auth.reason}`,
    }
  }

  return {
    ok: true,
    code: null,
    checkedAt: currentTime.toISOString(),
    plan: auth.plan,
    feed: auth.feed,
    revocations: auth.revocations,
    timestamp: auth.timestamp,
    stateFile: auth.stateFile,
    error: null,
  }
}

/**
 * Creates the desktop shell's unified signed UpdateManager, integrating `@tjalve/minnex-desktop`'s
 * `UpdateController`, baked-in `minnex.update-policy/1`, signed verification, 5-category plan
 * resolution, persisted 24h restart budget, `handleBeforeQuit()` re-verification, and `.prev` rollback.
 */
export function createDesktopUpdateManager({
  desktopApi,
  updater = null,
  policy = undefined,
  policyUrl = BAKED_UPDATE_POLICY_URL,
  stateDir,
  currentVersion,
  packaged,
  platform = process.platform,
  arch = process.arch,
  exePath = '',
  env = process.env,
  macSigned = false,
  offlineOnly = false,
  capabilities = {},
  trustAnchors = undefined,
  fetchImpl = globalThis.fetch,
  allowLoopbackHttp = false,
  clockSkewToleranceMs = undefined,
  intervalMs = undefined,
  jitterMaxMs = undefined,
  firstCheckDelayMs = undefined,
  random = undefined,
  setTimer = undefined,
  clearTimer = undefined,
  resolveDownloadedArtifactPath = undefined,
  beforeInstall = async () => {},
  relaunchPrevious = () => {},
  log = () => {},
  onStateChange = () => {},
  now = () => new Date(),
}) {
  const effectivePolicy = policy !== undefined
    ? desktopApi.parseUpdatePolicy(policy)
    : loadBakedUpdatePolicy({ desktopApi, policyUrl })
  if (effectivePolicy.app !== STUDY_APP_ID) {
    throw new Error(`Update policy app "${effectivePolicy.app}" does not match "${STUDY_APP_ID}".`)
  }

  const settingsFile = path.join(stateDir, 'updates.json')
  const target = resolveDesktopTargetRid(platform, arch)
  const activeBinaryPath = resolveActiveBinaryPath({ packaged, platform, exePath, env })
  const support = desktopApi.updateSupport({
    platform,
    env,
    packaged,
    macSigned,
    bundlePath: platform === 'darwin' ? activeBinaryPath ?? undefined : undefined,
    offlineOnly,
  })
  const installKind = support.installKind ?? 'unknown'
  const feedBaseUrl = effectivePolicy.feedUrl.replace(/\/minnex-update\.json$/u, '')
  const feed = { provider: 'generic', url: feedBaseUrl }

  let isOfflineOnly = Boolean(offlineOnly)
  let disarmedForUnconfirmedStop = false
  let capabilitiesOverride = {}
  let readOnlyPlan = null
  let readOnlyFeed = null
  let readOnlyCheckedAt = desktopApi.readUpdateStateFile(settingsFile, currentVersion).lastCheckedAt
  let readOnlyError = null
  let readOnlyState = effectivePolicy.stage === 0 || isOfflineOnly || !desktopApi.readUpdateStateFile(settingsFile, currentVersion).enabled
    ? { status: 'off' }
    : { status: 'idle', ...(readOnlyCheckedAt ? { checkedAt: readOnlyCheckedAt } : {}) }
  let readOnlyStarted = false
  let readOnlyTimer = null
  let readOnlyRunning = null
  let controller = null

  const resolveCapabilities = () => {
    const base = typeof capabilities === 'function' ? capabilities() : capabilities
    return { ...(base ?? {}), ...capabilitiesOverride }
  }

  const notify = () => {
    try {
      onStateChange(getSnapshot())
    } catch {
      // Never throw from observer notifications.
    }
  }

  async function prepareMigrationRetention(plan) {
    if (!plan || !activeBinaryPath) return
    if (!plan.requiresPrevBinaryRetention && !plan.requiresMigrationSnapshot) return
    const retained = desktopApi.retainPrevBinary({
      platform,
      activePath: activeBinaryPath,
      stateDir,
      installKind,
      strategy: 'clone',
    })
    desktopApi.writePendingMigrationUpdate(stateDir, {
      app: STUDY_APP_ID,
      fromVersion: currentVersion,
      toVersion: plan.targetVersion,
      activeBinaryPath,
      prevBinaryPath: retained.prevPath,
      installKind,
      createdAt: now().toISOString(),
    })
  }

  const signedOptions = {
    app: STUDY_APP_ID,
    policy: effectivePolicy,
    ...(trustAnchors ? { trustAnchors } : {}),
    target,
    installKind,
    support,
    packageName: STUDY_PACKAGE_NAME,
    capabilities: resolveCapabilities,
    fetch: fetchImpl,
    allowLoopbackHttp,
    ...(clockSkewToleranceMs !== undefined ? { clockSkewToleranceMs } : {}),
    beforeMigrationInstall: prepareMigrationRetention,
  }

  if (updater) {
    controller = new desktopApi.UpdateController({
      updater,
      feed,
      version: currentVersion,
      settingsFile,
      policy: effectivePolicy,
      signed: signedOptions,
      offlineOnly: isOfflineOnly,
      log,
      beforeInstall,
      now,
      onState: () => notify(),
      ...(intervalMs !== undefined ? { intervalMs } : {}),
      ...(jitterMaxMs !== undefined ? { jitterMaxMs } : {}),
      ...(firstCheckDelayMs !== undefined ? { firstCheckDelayMs } : {}),
      ...(random !== undefined ? { random } : {}),
      ...(setTimer !== undefined ? { setTimer } : {}),
      ...(clearTimer !== undefined ? { clearTimer } : {}),
      ...(resolveDownloadedArtifactPath !== undefined ? { resolveDownloadedArtifactPath } : {}),
    })
  }

  function isStage0() {
    return effectivePolicy.stage === 0
  }

  function readOnlyEffectiveEnabled() {
    if (isStage0() || isOfflineOnly) return false
    return desktopApi.readUpdateStateFile(settingsFile, currentVersion).enabled
  }

  function clearReadOnlyTimer() {
    if (readOnlyTimer !== null) {
      (clearTimer ?? clearTimeout)(readOnlyTimer)
      readOnlyTimer = null
    }
  }

  function readOnlyJitterMs() {
    const max = jitterMaxMs ?? desktopApi.UPDATE_JITTER_MAX_MS ?? DEFAULT_READ_ONLY_JITTER_MAX_MS
    if (max <= 0) return 0
    const r = Math.min(0.9999999, Math.max(0, (random ?? Math.random)()))
    return Math.floor(r * max)
  }

  function readOnlyInitialDelayMs() {
    const baseInterval = intervalMs ?? desktopApi.UPDATE_INTERVAL_MS ?? DEFAULT_READ_ONLY_INTERVAL_MS
    const firstDelay = firstCheckDelayMs ?? DEFAULT_READ_ONLY_FIRST_CHECK_DELAY_MS
    const stateFile = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    if (stateFile.lastCheckedAt) {
      const lastMs = Date.parse(stateFile.lastCheckedAt)
      const nowMs = now().getTime()
      if (Number.isFinite(lastMs)) {
        const elapsed = nowMs - lastMs
        if (elapsed >= 0 && elapsed < baseInterval) {
          return baseInterval - elapsed + readOnlyJitterMs()
        }
      }
    }
    return firstDelay
  }

  function scheduleReadOnly(ms) {
    clearReadOnlyTimer()
    readOnlyTimer = (setTimer ?? setTimeout)(() => {
      readOnlyTimer = null
      if (!readOnlyStarted || !readOnlyEffectiveEnabled()) return
      void checkReadOnly().finally(() => {
        if (readOnlyStarted && readOnlyEffectiveEnabled() && readOnlyTimer === null) {
          const baseInterval = intervalMs ?? desktopApi.UPDATE_INTERVAL_MS ?? DEFAULT_READ_ONLY_INTERVAL_MS
          scheduleReadOnly(baseInterval + readOnlyJitterMs())
        }
      })
    }, ms)
    readOnlyTimer?.unref?.()
  }

  async function checkReadOnly() {
    if (!readOnlyEffectiveEnabled()) {
      readOnlyState = { status: 'off' }
      notify()
      return getSnapshot()
    }
    if (readOnlyRunning) return readOnlyRunning

    readOnlyRunning = (async () => {
      readOnlyState = { status: 'checking' }
      notify()
      const current = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
      const result = await fetchAndResolveSignedStudyFeed({
        desktopApi,
        policy: effectivePolicy,
        currentVersion,
        channel: current.channel,
        target,
        installKind,
        support,
        settingsFile,
        offlineOnly: isOfflineOnly,
        capabilities: resolveCapabilities(),
        trustAnchors,
        fetchImpl,
        allowLoopbackHttp,
        clockSkewToleranceMs,
        now,
      })

      if (!readOnlyEffectiveEnabled()) {
        readOnlyState = { status: 'off' }
        notify()
        return getSnapshot()
      }

      if (!result.ok) {
        readOnlyError = result.error ?? result.code ?? 'Signed update check failed.'
        readOnlyState = {
          status: 'error',
          message: readOnlyError,
          ...(result.checkedAt ? { checkedAt: result.checkedAt } : {}),
        }
        log(`Signed update check failed: ${readOnlyError}`)
      } else {
        readOnlyPlan = result.plan
        readOnlyFeed = result.feed
        readOnlyCheckedAt = result.checkedAt
        readOnlyError = null
        readOnlyState = {
          status: 'idle',
          ...(result.checkedAt ? { checkedAt: result.checkedAt } : {}),
        }
      }
      notify()
      return getSnapshot()
    })().finally(() => {
      readOnlyRunning = null
    })

    return readOnlyRunning
  }

  function getSnapshot() {
    const fileState = controller
      ? controller.persistedState
      : desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    const pendingMigration = desktopApi.readPendingMigrationUpdate(stateDir)
    const prev = detectRetainedPrevBinary({
      desktopApi,
      platform,
      activePath: activeBinaryPath,
      stateDir,
      installKind,
      pendingMigration,
    })

    const state = isStage0()
      ? { status: 'off' }
      : controller
        ? controller.state
        : readOnlyEffectiveEnabled()
          ? readOnlyState
          : { status: 'off' }
    const plan = controller ? controller.lastPlan : readOnlyPlan
    const lastError = state.status === 'error'
      ? (state.message ?? readOnlyError ?? 'Update check failed.')
      : (controller ? null : readOnlyError)
    const checkedAt = (state && 'checkedAt' in state && typeof state.checkedAt === 'string' ? state.checkedAt : null)
      ?? (controller ? fileState.lastCheckedAt : readOnlyCheckedAt ?? fileState.lastCheckedAt)

    return {
      currentVersion,
      policyStage: effectivePolicy.stage,
      feedUrl: feedBaseUrl,
      downloadUrl: STUDY_DOWNLOAD_URL,
      enabled: fileState.enabled,
      channel: fileState.channel,
      offlineOnly: isOfflineOnly,
      support,
      state,
      plan,
      checkedAt,
      lastError,
      pausedSurfaces: fileState.pausedSurfaces,
      canRestorePreviousVersion: Boolean(prev.prevPath),
      previousVersion: prev.previousVersion,
      rolledBackVersions: fileState.rolledBackVersions,
    }
  }

  function setOfflineOnly(nextOfflineOnly) {
    isOfflineOnly = Boolean(nextOfflineOnly)
    if (controller) {
      controller.setOfflineOnly(isOfflineOnly)
    } else {
      if (isOfflineOnly || isStage0()) {
        clearReadOnlyTimer()
        readOnlyState = { status: 'off' }
      } else if (readOnlyEffectiveEnabled()) {
        readOnlyState = { status: 'idle', ...(readOnlyCheckedAt ? { checkedAt: readOnlyCheckedAt } : {}) }
        if (readOnlyStarted) scheduleReadOnly(0)
      }
      notify()
    }
  }

  function setSettings({ enabled, channel }) {
    const current = controller
      ? controller.persistedState
      : desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    const nextEnabled = typeof enabled === 'boolean' ? enabled : current.enabled
    const nextChannel = channel === 'latest' || channel === 'beta' ? channel : current.channel

    if (controller) {
      controller.setEnabled(nextEnabled)
      controller.setChannel(nextChannel)
    } else {
      desktopApi.writeUpdateStateFile(settingsFile, {
        ...current,
        enabled: nextEnabled,
        channel: nextChannel,
      })
      if (!readOnlyEffectiveEnabled()) {
        clearReadOnlyTimer()
        readOnlyState = { status: 'off' }
      } else {
        readOnlyState = { status: 'idle', ...(readOnlyCheckedAt ? { checkedAt: readOnlyCheckedAt } : {}) }
        if (readOnlyStarted) scheduleReadOnly(0)
      }
      notify()
    }
    return getSnapshot()
  }

  async function checkNow({
    capabilities: nextCapabilities = undefined,
    userInitiated = false,
    approveMigrationDownload = false,
  } = {}) {
    if (nextCapabilities && typeof nextCapabilities === 'object') {
      capabilitiesOverride = { ...nextCapabilities }
    }

    if (isStage0()) {
      notify()
      return getSnapshot()
    }

    if (isOfflineOnly) {
      if (!controller) {
        readOnlyPlan = { action: 'offline_disabled', installedVersion: currentVersion }
        readOnlyError = null
        readOnlyState = { status: 'off' }
      }
      notify()
      return getSnapshot()
    }

    if (controller) {
      await controller.checkNow({ userInitiated, approveMigrationDownload })
      notify()
      return getSnapshot()
    }

    return checkReadOnly()
  }

  function handleBeforeQuit() {
    if (disarmedForUnconfirmedStop) {
      if (updater) updater.autoInstallOnAppQuit = false
      return { allowAutoInstall: false, reason: 'server_stop_unconfirmed' }
    }
    if (controller) {
      return controller.handleBeforeQuit()
    }
    return { allowAutoInstall: false, reason: 'no_updater' }
  }

  function disarmAutoInstall() {
    disarmedForUnconfirmedStop = true
    if (updater) {
      updater.autoInstallOnAppQuit = false
    }
  }

  async function installUpdate() {
    const activePlan = controller ? controller.lastPlan : readOnlyPlan
    if (activePlan?.action === 'update_available' && activePlan.effectiveCategory === 'manual') {
      return {
        installed: false,
        manual: true,
        downloadUrl: STUDY_DOWNLOAD_URL,
        manualReason: activePlan.manualReason,
        manualCommand: activePlan.manualCommand,
      }
    }

    if (!controller || !support.supported) {
      return {
        installed: false,
        manual: true,
        downloadUrl: STUDY_DOWNLOAD_URL,
        manualReason: activePlan?.manualReason ?? support.reason ?? 'Download the latest installer from minnex.app.',
        manualCommand: activePlan?.manualCommand ?? null,
      }
    }

    // If a migration update was discovered during background polling (not auto-downloaded),
    // download & verify it now on explicit user confirmation before handing off to installNow().
    if (
      activePlan?.action === 'update_available'
      && activePlan.effectiveCategory === 'migration'
      && controller.state.status !== 'ready'
    ) {
      await controller.checkNow({ userInitiated: true, approveMigrationDownload: true })
    }

    try {
      const ok = await controller.installNow()
      return { installed: ok, manual: false }
    } catch (error) {
      if (error?.code === 'server_stop_unconfirmed') {
        disarmAutoInstall()
        try {
          desktopApi.clearPendingMigrationUpdate(stateDir)
        } catch {
          // Best-effort cleanup when install is blocked by an unconfirmed server stop.
        }
      }
      throw error
    }
  }

  async function restorePreviousVersion() {
    const pendingMigration = desktopApi.readPendingMigrationUpdate(stateDir)
    const prev = detectRetainedPrevBinary({
      desktopApi,
      platform,
      activePath: activeBinaryPath,
      stateDir,
      installKind,
      pendingMigration,
    })
    if (!prev.prevPath || !activeBinaryPath) {
      throw new Error('No retained previous version is available on this device.')
    }

    await beforeInstall()
    const restored = desktopApi.restorePrevBinary({
      platform,
      activePath: activeBinaryPath,
      prevPath: prev.prevPath,
      installKind,
    })

    const current = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    desktopApi.writeUpdateStateFile(settingsFile, {
      ...current,
      rolledBackVersions: {
        ...current.rolledBackVersions,
        [currentVersion]: {
          fromVersion: prev.previousVersion ?? 'previous',
          rolledBackAt: now().toISOString(),
          reason: 'User restored previous version.',
        },
      },
    })
    desktopApi.clearPendingMigrationUpdate(stateDir)
    log(`Restored previous version at ${restored.activePath} in ${restored.elapsedMs} ms.`)
    relaunchPrevious(restored.activePath)
    return {
      restored: true,
      activePath: restored.activePath,
      elapsedMs: restored.elapsedMs,
      previousVersion: prev.previousVersion,
    }
  }

  function start() {
    if (controller) {
      controller.start()
      return
    }
    if (readOnlyStarted) return
    readOnlyStarted = true
    if (isStage0()) {
      log('Stage 0 update policy active; automatic polling is disabled (0 network calls).')
      return
    }
    if (!readOnlyEffectiveEnabled()) return
    scheduleReadOnly(readOnlyInitialDelayMs())
  }

  function stop() {
    if (controller) {
      controller.stop()
      return
    }
    readOnlyStarted = false
    clearReadOnlyTimer()
  }

  return {
    policy: effectivePolicy,
    controller,
    get lastFeed() {
      return controller ? controller.lastFeed : readOnlyFeed
    },
    getSnapshot,
    setOfflineOnly,
    setSettings,
    checkNow,
    handleBeforeQuit,
    disarmAutoInstall,
    installUpdate,
    restorePreviousVersion,
    start,
    stop,
  }
}
