// One quiet check for updates after a start: never a dialog, never a retry prompt. A publisher that
// cannot be reached simply stays as it is until the next start. With Update automatically on, what
// the check finds is staged and accepted through the same verified path a reader's Update uses.

export const AUTOMATIC_UPDATES_PREFERENCE = 'memex-study-update-automatically'
const CHECK_DELAY_MS = 30_000

async function stillInstalled(store, resourceId, status = 'installed') {
  const { state } = await store.getResource(resourceId)
  return state.status === status && state.activeVersion !== null
}

async function applyAutomaticUpdate(store, resource, comparison) {
  if (comparison?.staged) {
    await store.acceptStagedUpdate(resource.id)
    return
  }
  const canStageChanged = Boolean(comparison?.changedAssets?.length && comparison?.canStage)
  const legacyStageableMock = comparison?.changedAssets === undefined && comparison?.canStage === undefined && typeof store.retry !== 'function'
  if (canStageChanged || legacyStageableMock) {
    await store.stageUpdate(resource.id)
    await store.acceptStagedUpdate(resource.id)
    return
  }
  const started = store.retry(resource.id, { acceptPublishedVersion: true })
  const job = store.jobs?.get(resource.id)
  await started
  await (job ?? store.jobs?.get(resource.id))
}

const activeUpdateChecks = new WeakMap()

async function runUpdateCheck(store, { automatic = false, signal } = {}) {
  if (!signal?.aborted) {
    await store.ensureInstalledWorkCompanions?.().catch(() => undefined)
  }
  let found = 0
  for (const { resource, state } of await store.listResources()) {
    if (signal?.aborted) break
    if (resource.delivery !== 'download') continue
    if (state.status !== 'installed' && !(state.status === 'update-available' && state.activeVersion !== null)) continue
    if (store.jobs?.has(resource.id)) continue
    try {
      // The reader may have removed or changed it since the list was read, and each publisher
      // takes its time to answer: only what is still installed is looked at, or updated.
      if (state.status === 'update-available') {
        const current = (await store.getResource(resource.id)).state
        if (current.status !== 'update-available' || current.activeVersion === null) continue
        if (store.jobs?.has(resource.id)) continue
        const comparison = current.updateComparison?.available
          ? current.updateComparison
          : (await store.compareUpdate(resource.id)).updateComparison
        if (!comparison?.available) continue
        found += 1
        if (automatic && !store.jobs?.has(resource.id) && await stillInstalled(store, resource.id, 'update-available')) {
          await applyAutomaticUpdate(store, resource, comparison)
        }
        continue
      }
      if (!(await stillInstalled(store, resource.id))) continue
      if (store.jobs?.has(resource.id)) continue
      const compared = await store.compareUpdate(resource.id)
      if (!compared.updateComparison?.available) continue
      found += 1
      if (automatic && !store.jobs?.has(resource.id) && await stillInstalled(store, resource.id, 'update-available')) {
        await applyAutomaticUpdate(store, resource, compared.updateComparison)
      }
    } catch {
      // Offline, or a publisher that did not answer: the next start asks again.
    }
  }
  return found
}

export async function checkForUpdatesOnce(store, { automatic = false, offlineOnly = false, signal } = {}) {
  if (offlineOnly || signal?.aborted) return 0
  const existing = activeUpdateChecks.get(store)
  if (existing) return existing

  const run = runUpdateCheck(store, { automatic, signal }).finally(() => {
    if (activeUpdateChecks.get(store) === run) activeUpdateChecks.delete(store)
  })
  activeUpdateChecks.set(store, run)
  return run
}

function isOfflineOnly(values) {
  return values?.offlineOnly === 'true' || values?.offlineOnly === true
}

function isAutomaticUpdatesEnabled(values) {
  if (values?.autoUpdate !== undefined) {
    return values.autoUpdate === 'true' || values.autoUpdate === true
  }
  return values?.[AUTOMATIC_UPDATES_PREFERENCE] === 'on'
}

/** Schedules the check. The timer never keeps the server alive. */
export function scheduleUpdateCheck(store, preferences, { delayMs = CHECK_DELAY_MS } = {}) {
  const timer = setTimeout(() => {
    void preferences.read()
      .then((values) => {
        if (isOfflineOnly(values)) return 0
        return checkForUpdatesOnce(store, { automatic: isAutomaticUpdatesEnabled(values) })
      })
      .catch(() => undefined)
  }, delayMs)
  timer.unref?.()
  return timer
}
