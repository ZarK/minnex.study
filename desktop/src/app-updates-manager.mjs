// Hybrid-PQC 5-category desktop update manager and `.prev` binary rollback coordinator
// for Minnex Study's Electron shell. Uses dependency injection for `@tjalve/minnex-desktop`
// primitives so the full verification, urgency-resolution, and `.prev` restore lifecycle is
// covered by deterministic Node unit tests as well as wired live in `desktop/src/main.mjs`.

import { existsSync } from 'node:fs'
import path from 'node:path'

export const STUDY_APP_ID = 'study'
export const STUDY_DOWNLOAD_URL = 'https://minnex.app/download'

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
 * Fetches `revocations.json` and `minnex-update.json` from `https://minnex.app/updates/study`,
 * verifies dual `Ed25519 + ML-DSA-65` signatures against the compiled Cold Root anchor (`root-2027-v1`)
 * with monotonic sequence enforcement, and resolves the 5-category effective update plan.
 */
export async function fetchAndResolveSignedStudyFeed({
  desktopApi,
  currentVersion,
  channel,
  target,
  installKind,
  stateDir,
  settingsFile,
  offlineOnly = false,
  capabilities = {},
  feedUrl,
  revocationsUrl,
  trustAnchors,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
}) {
  if (offlineOnly) {
    return {
      checkedAt: now().toISOString(),
      plan: { action: 'offline_disabled', installedVersion: currentVersion },
      feed: null,
      revocations: null,
      error: null,
    }
  }

  const stateFile = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
  const manifestUrl = feedUrl ?? desktopApi.defaultSignedFeedManifestUrl(STUDY_APP_ID)
  const revUrl = revocationsUrl ?? desktopApi.DEFAULT_REVOCATIONS_URL
  const anchors = trustAnchors ?? desktopApi.COMPILED_COLD_ROOT_KEYS

  // Privacy-preserving query params only: version, OS/arch target, initial=0|1 (zero IP/UUID/cookie).
  const queryUrl = new URL(manifestUrl)
  queryUrl.searchParams.set('v', currentVersion)
  queryUrl.searchParams.set('target', target)
  queryUrl.searchParams.set('initial', stateFile.initialCheckSent ? '0' : '1')

  const [revRes, feedRes] = await Promise.all([
    fetchImpl(revUrl, { headers: { accept: 'application/json' }, cache: 'no-store' }),
    fetchImpl(queryUrl.href, { headers: { accept: 'application/json' }, cache: 'no-store' }),
  ])

  if (!revRes.ok) {
    throw new Error(`Could not fetch update revocations (HTTP ${revRes.status}).`)
  }
  if (!feedRes.ok) {
    throw new Error(`Could not fetch signed update feed (HTTP ${feedRes.status}).`)
  }

  const revocationsJson = await revRes.json()
  const feedJson = await feedRes.json()
  const currentTime = now()

  const revVerify = desktopApi.verifyRevocationList(revocationsJson, {
    trustAnchors: anchors,
    minSequence: Math.max(1, stateFile.lastRevocationSequence || 1),
    now: currentTime,
  })
  if (!revVerify.ok) {
    throw new Error(`Update revocation list failed verification: ${revVerify.reason}`)
  }

  const feedVerify = desktopApi.verifyFeed(feedJson, {
    expectedApp: STUDY_APP_ID,
    trustAnchors: anchors,
    revocations: revVerify.value,
    minFeedSequence: Math.max(1, stateFile.lastFeedSequence || 1),
    now: currentTime,
  })
  if (!feedVerify.ok) {
    throw new Error(`Signed update feed failed PQC verification: ${feedVerify.reason}`)
  }

  const plan = desktopApi.resolveEffectiveUpdatePlan(feedVerify.value, {
    installedVersion: currentVersion,
    channel,
    target,
    installKind,
    packageName: 'minnex-study',
    capabilities,
    rolledBackVersions: stateFile.rolledBackVersions,
    offlineOnly,
  })

  const checkedAt = currentTime.toISOString()
  desktopApi.writeUpdateStateFile(settingsFile, {
    ...stateFile,
    lastCheckedAt: checkedAt,
    lastFeedSequence: Math.max(stateFile.lastFeedSequence || 0, feedVerify.value.feedSequence),
    lastRevocationSequence: Math.max(stateFile.lastRevocationSequence || 0, revVerify.value.sequence),
    initialCheckSent: true,
    pausedSurfaces:
      plan.action === 'update_available' && plan.pauseSurfaces.length > 0
        ? plan.pauseSurfaces.map((scope) => ({
            scope,
            requiredVersion: plan.targetVersion,
          }))
        : [],
  })

  return {
    checkedAt,
    plan,
    feed: feedVerify.value,
    revocations: revVerify.value,
    error: null,
  }
}

/**
 * Creates the desktop shell's hybrid-PQC UpdateManager, integrating `@tjalve/minnex-desktop`'s
 * `UpdateController`, signed feed verification, 5-category plan resolution, and `.prev` rollback.
 */
export function createDesktopUpdateManager({
  desktopApi,
  updater = null,
  stateDir,
  currentVersion,
  packaged,
  platform = process.platform,
  arch = process.arch,
  exePath = '',
  env = process.env,
  macSigned = false,
  offlineOnly = false,
  feedUrl = undefined,
  revocationsUrl = undefined,
  trustAnchors = undefined,
  fetchImpl = globalThis.fetch,
  beforeInstall = async () => {},
  relaunchPrevious = () => {},
  log = () => {},
  onStateChange = () => {},
  now = () => new Date(),
}) {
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
  const feed = feedUrl
    ? { provider: 'generic', url: feedUrl.replace(/\/minnex-update\.json$/u, '') }
    : desktopApi.defaultUpdateFeed(STUDY_APP_ID)

  let isOfflineOnly = Boolean(offlineOnly)
  let lastPlan = null
  let lastCheckedAt = desktopApi.readUpdateStateFile(settingsFile, currentVersion).lastCheckedAt
  let lastError = null
  let controller = null

  const notify = () => {
    try {
      onStateChange(getSnapshot())
    } catch {
      // Never throw from observer notifications.
    }
  }

  if (support.supported && updater) {
    controller = new desktopApi.UpdateController({
      updater,
      feed,
      version: currentVersion,
      settingsFile,
      offlineOnly: isOfflineOnly,
      log,
      beforeInstall,
      now,
      onState: () => notify(),
    })
  }

  function getSnapshot() {
    const fileState = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    const pendingMigration = desktopApi.readPendingMigrationUpdate(stateDir)
    const prev = detectRetainedPrevBinary({
      desktopApi,
      platform,
      activePath: activeBinaryPath,
      stateDir,
      installKind,
      pendingMigration,
    })
    const effectiveEnabled = fileState.enabled && !isOfflineOnly
    const state = controller
      ? controller.state
      : effectiveEnabled
        ? { status: 'idle', ...(lastCheckedAt ? { checkedAt: lastCheckedAt } : {}) }
        : { status: 'off' }

    return {
      currentVersion,
      feedUrl: feed.provider === 'generic' ? feed.url : desktopApi.defaultUpdateFeed(STUDY_APP_ID).url,
      downloadUrl: STUDY_DOWNLOAD_URL,
      enabled: fileState.enabled,
      channel: fileState.channel,
      offlineOnly: isOfflineOnly,
      support,
      state,
      plan: lastPlan,
      checkedAt: lastCheckedAt ?? fileState.lastCheckedAt,
      lastError,
      canRestorePreviousVersion: Boolean(prev.prevPath),
      previousVersion: prev.previousVersion,
      rolledBackVersions: fileState.rolledBackVersions,
    }
  }

  function setOfflineOnly(nextOfflineOnly) {
    isOfflineOnly = Boolean(nextOfflineOnly)
    controller?.setOfflineOnly(isOfflineOnly)
    notify()
  }

  function setSettings({ enabled, channel }) {
    const current = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    const nextEnabled = typeof enabled === 'boolean' ? enabled : current.enabled
    const nextChannel = channel === 'latest' || channel === 'beta' ? channel : current.channel
    desktopApi.writeUpdateStateFile(settingsFile, {
      ...current,
      enabled: nextEnabled,
      channel: nextChannel,
    })
    if (controller) {
      controller.setEnabled(nextEnabled)
      controller.setChannel(nextChannel)
    }
    notify()
    return getSnapshot()
  }

  async function checkNow({ capabilities = {} } = {}) {
    if (isOfflineOnly) {
      lastPlan = { action: 'offline_disabled', installedVersion: currentVersion }
      lastError = null
      notify()
      return getSnapshot()
    }
    const current = desktopApi.readUpdateStateFile(settingsFile, currentVersion)
    try {
      const signed = await fetchAndResolveSignedStudyFeed({
        desktopApi,
        currentVersion,
        channel: current.channel,
        target,
        installKind,
        stateDir,
        settingsFile,
        offlineOnly: isOfflineOnly,
        capabilities,
        feedUrl,
        revocationsUrl,
        trustAnchors,
        fetchImpl,
        now,
      })
      lastPlan = signed.plan
      lastCheckedAt = signed.checkedAt
      lastError = null

      // Enforce 5-category download & auto-install policy on electron-updater controller:
      // - silent / manual: never background-download automatically
      // - migration (or sticky migration+security): force autoInstallOnAppQuit = false
      // - recommended / security: allow UpdateController to stage delta update
      if (controller && updater && signed.plan.action === 'update_available') {
        if (signed.plan.requiresMigrationSnapshot) {
          updater.autoInstallOnAppQuit = false
        }
        if (
          signed.plan.effectiveCategory !== 'silent'
          && signed.plan.effectiveCategory !== 'manual'
          && current.enabled
        ) {
          await controller.checkNow()
          if (signed.plan.requiresMigrationSnapshot) {
            updater.autoInstallOnAppQuit = false
          }
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      log(`Signed update check failed: ${lastError}`)
    }
    notify()
    return getSnapshot()
  }

  async function installUpdate() {
    if (lastPlan?.action === 'update_available' && lastPlan.effectiveCategory === 'manual') {
      return {
        installed: false,
        manual: true,
        downloadUrl: STUDY_DOWNLOAD_URL,
        manualReason: lastPlan.manualReason,
        manualCommand: lastPlan.manualCommand,
      }
    }

    // Retain `.prev` binary and write `<state>/pending-migration-update.json` before Category 4 migration updates.
    if (lastPlan?.action === 'update_available' && lastPlan.requiresPrevBinaryRetention && activeBinaryPath) {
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
        toVersion: lastPlan.targetVersion,
        activeBinaryPath,
        prevBinaryPath: retained.prevPath,
        installKind,
        createdAt: now().toISOString(),
      })
    }

    if (!controller) {
      return {
        installed: false,
        manual: true,
        downloadUrl: STUDY_DOWNLOAD_URL,
        manualReason: support.reason ?? 'Download the latest installer from minnex.app.',
        manualCommand: null,
      }
    }

    const ok = await controller.installNow()
    return { installed: ok, manual: false }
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
    controller?.start()
  }

  function stop() {
    controller?.stop()
  }

  return {
    getSnapshot,
    setOfflineOnly,
    setSettings,
    checkNow,
    installUpdate,
    restorePreviousVersion,
    start,
    stop,
  }
}
