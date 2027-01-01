// Typed client and pure 5-category urgency helpers for Minnex Study app updates
// (/api/app-updates/*). Pure helpers stay free of React/DOM assumptions so Node contract
// tests can exercise every update category and `.prev` rollback state directly.

import { apiUrl } from './api-url.ts'

export type AppUpdateCategory = 'silent' | 'recommended' | 'security' | 'migration' | 'manual'
export type AppUpdateChannel = 'latest' | 'beta'

export interface AppUpdateSupport {
  supported: boolean
  installKind?: string
  reason?: string
}

export interface AppUpdateRuntimeState {
  status: 'off' | 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  version?: string
  message?: string
  checkedAt?: string
}

export interface AppUpdateMigrationMeta {
  fromSchemaVersions: Record<string, number>
  toSchemaVersions: Record<string, number>
  estimatedDurationSeconds: number
  descriptions: readonly string[]
  downgradeSupported: false
}

export interface AppUpdateApplicableRelease {
  version: string
  category: AppUpdateCategory
  summary: string
}

export type AppUpdatePlan =
  | { action: 'offline_disabled'; installedVersion: string }
  | { action: 'up_to_date'; installedVersion: string; targetVersion: string }
  | {
      action: 'suppressed_rolled_back'
      installedVersion: string
      targetVersion: string
      rolledBackVersion: string
      record?: { fromVersion?: string; rolledBackAt?: string; reason?: string }
    }
  | {
      action: 'deferred_for_host'
      installedVersion: string
      targetVersion: string
      hostName: string
      hostVersion: string
      message: string
    }
  | {
      action: 'update_available'
      installedVersion: string
      targetVersion: string
      effectiveCategory: AppUpdateCategory
      rank: number
      applicableReleases: readonly AppUpdateApplicableRelease[]
      requiresMigrationSnapshot: boolean
      requiresPrevBinaryRetention: boolean
      autoInstallOnAppQuit: boolean
      requireUserConfirmBeforeInstall: boolean
      pauseSurfaces: readonly string[]
      migrationMeta: AppUpdateMigrationMeta | null
      manualReason: string | null
      manualCommand: string | null
      hostAheadPrompt?: { hostName: string; hostVersion: string; message: string }
    }

export interface AppMigrationRollbackInfo {
  fromVersion: string | null
  toVersion: string
  reason: string
  prevBinaryPath?: string | null
  rollbackLogPath?: string | null
  autoFallbackPrev?: boolean
}

export interface AppUpdateStatus {
  currentVersion: string
  feedUrl: string
  downloadUrl: string
  enabled: boolean
  channel: AppUpdateChannel
  offlineOnly: boolean
  support: AppUpdateSupport
  state: AppUpdateRuntimeState
  plan: AppUpdatePlan | null
  checkedAt: string | null
  lastError: string | null
  canRestorePreviousVersion: boolean
  previousVersion: string | null
  migrationRollback: AppMigrationRollbackInfo | null
}

export interface AppUpdateBannerModel {
  key: string
  kind: 'rollback' | 'recommended' | 'security' | 'migration' | 'manual'
  tone: 'neutral' | 'accent' | 'warning'
  title: string
  message: string
  detail?: string
  primaryAction: 'install' | 'restore-previous' | 'download' | 'settings'
  primaryLabel: string
  downloadUrl?: string
  manualCommand?: string | null
  dismissible: boolean
  targetVersion?: string
}

export interface AppUpdateRequestOptions {
  signal?: AbortSignal
  fetch?: typeof globalThis.fetch
}

export function formatAppUpdateCategoryLabel(category: AppUpdateCategory): string {
  switch (category) {
    case 'silent':
      return 'Minor update'
    case 'recommended':
      return 'Recommended update'
    case 'security':
      return 'Security update'
    case 'migration':
      return 'Library update'
    case 'manual':
      return 'New installer required'
  }
}

export function formatEstimatedDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return 'a few seconds'
  if (seconds < 60) return `about ${Math.round(seconds)} seconds`
  const minutes = Math.max(1, Math.round(seconds / 60))
  return `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

/**
 * Resolves the top-level non-nagging banner model across all 5 update categories plus
 * migration rollback recovery.
 * - `silent`: returns `null` (shown only in Settings -> Updates; zero badges or banners).
 * - `recommended`: subtle dismissible notice.
 * - `security`: clear top banner with plain fix summary (non-dismissible while active).
 * - `migration`: calm banner describing automatic pre-migration backup snapshot + confirm button.
 * - `manual`: clear "New installer required" banner with download link or OS package command.
 */
export function deriveAppUpdateBanner(
  status: AppUpdateStatus | null,
  dismissedKeys: ReadonlySet<string> = new Set(),
): AppUpdateBannerModel | null {
  if (!status) return null

  if (status.migrationRollback) {
    const fromLabel = status.migrationRollback.fromVersion ?? status.previousVersion ?? 'the previous version'
    const key = `rollback:${status.migrationRollback.toVersion}`
    if (dismissedKeys.has(key) && !status.canRestorePreviousVersion) return null
    return {
      key,
      kind: 'rollback',
      tone: 'warning',
      title: 'Previous library restored',
      message: `Update ${status.migrationRollback.toVersion} could not finish updating your library. Your data was restored to version ${fromLabel} with no changes lost.`,
      primaryAction: status.canRestorePreviousVersion ? 'restore-previous' : 'settings',
      primaryLabel: status.canRestorePreviousVersion ? `Restore previous version (${fromLabel})` : 'Open Updates',
      dismissible: !status.canRestorePreviousVersion,
    }
  }

  if (status.offlineOnly) return null
  const plan = status.plan
  if (!plan || plan.action !== 'update_available') return null

  // Category 1 (silent): zero badges, zero banners; shown only inside Settings -> Updates.
  if (plan.effectiveCategory === 'silent') return null

  const key = `${plan.effectiveCategory}:${plan.targetVersion}`
  const latestSummary = plan.applicableReleases.at(-1)?.summary ?? ''

  if (plan.effectiveCategory === 'manual') {
    if (dismissedKeys.has(key)) return null
    return {
      key,
      kind: 'manual',
      tone: 'warning',
      title: `New installer required for ${plan.targetVersion}`,
      message: plan.manualReason ?? `Minnex Study ${plan.targetVersion} requires installing a fresh package.`,
      primaryAction: 'download',
      primaryLabel: 'Download installer',
      downloadUrl: status.downloadUrl || 'https://minnex.app/download',
      manualCommand: plan.manualCommand,
      dismissible: true,
      targetVersion: plan.targetVersion,
    }
  }

  if (plan.effectiveCategory === 'security') {
    const pausedNote = plan.pauseSurfaces.length > 0
      ? `Sharing over ${plan.pauseSurfaces.join(' and ')} is paused until this security update is installed. Local reading and notes remain available.`
      : undefined
    return {
      key,
      kind: 'security',
      tone: 'warning',
      title: `Security update ${plan.targetVersion} available`,
      message: latestSummary || `Minnex Study ${plan.targetVersion} includes a security fix.`,
      detail: pausedNote,
      primaryAction: status.support.supported ? 'install' : 'download',
      primaryLabel: plan.requiresMigrationSnapshot ? 'Back up & update now' : 'Update & restart now',
      downloadUrl: status.downloadUrl || 'https://minnex.app/download',
      dismissible: false,
      targetVersion: plan.targetVersion,
    }
  }

  if (plan.effectiveCategory === 'migration') {
    if (dismissedKeys.has(key)) return null
    const duration = formatEstimatedDuration(plan.migrationMeta?.estimatedDurationSeconds)
    const detail = plan.migrationMeta?.descriptions?.[0]
      ?? `An automatic backup snapshot of your library is created first (${duration}).`
    return {
      key,
      kind: 'migration',
      tone: 'accent',
      title: `Update ${plan.targetVersion} updates your library format`,
      message: `${latestSummary || `Minnex Study ${plan.targetVersion} updates local library storage.`} An automatic backup snapshot is created before any changes run.`,
      detail,
      primaryAction: status.support.supported ? 'install' : 'settings',
      primaryLabel: 'Back up & update now',
      dismissible: true,
      targetVersion: plan.targetVersion,
    }
  }

  // Category 2 (recommended): calm non-blocking notice.
  if (dismissedKeys.has(key)) return null
  const isReady = status.state.status === 'ready'
  return {
    key,
    kind: 'recommended',
    tone: 'neutral',
    title: isReady ? `Update ${plan.targetVersion} is ready` : `Update ${plan.targetVersion} is available`,
    message: isReady
      ? `Update ${plan.targetVersion} is ready. Restart when convenient.`
      : latestSummary || `Minnex Study ${plan.targetVersion} is available.`,
    primaryAction: isReady && status.support.supported ? 'install' : 'settings',
    primaryLabel: isReady && status.support.supported ? 'Restart to update' : 'View in Updates',
    dismissible: true,
    targetVersion: plan.targetVersion,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeAppUpdateStatus(raw: unknown): AppUpdateStatus {
  const src = isRecord(raw) ? raw : {}
  const supportRaw = isRecord(src.support) ? src.support : {}
  const stateRaw = isRecord(src.state) ? src.state : {}
  const rollbackRaw = isRecord(src.migrationRollback) ? src.migrationRollback : null
  const statusName = stateRaw.status
  const validStatus =
    statusName === 'off'
    || statusName === 'idle'
    || statusName === 'checking'
    || statusName === 'downloading'
    || statusName === 'ready'
    || statusName === 'error'
      ? statusName
      : 'idle'

  return {
    currentVersion: typeof src.currentVersion === 'string' && src.currentVersion ? src.currentVersion : '0.9.2',
    feedUrl: typeof src.feedUrl === 'string' && src.feedUrl ? src.feedUrl : 'https://minnex.app/updates/study',
    downloadUrl: typeof src.downloadUrl === 'string' && src.downloadUrl ? src.downloadUrl : 'https://minnex.app/download',
    enabled: src.enabled !== false,
    channel: src.channel === 'beta' ? 'beta' : 'latest',
    offlineOnly: src.offlineOnly === true,
    support: {
      supported: supportRaw.supported === true,
      installKind: typeof supportRaw.installKind === 'string' ? supportRaw.installKind : undefined,
      reason: typeof supportRaw.reason === 'string' ? supportRaw.reason : undefined,
    },
    state: {
      status: validStatus,
      version: typeof stateRaw.version === 'string' ? stateRaw.version : undefined,
      message: typeof stateRaw.message === 'string' ? stateRaw.message : undefined,
      checkedAt: typeof stateRaw.checkedAt === 'string' ? stateRaw.checkedAt : undefined,
    },
    plan: isRecord(src.plan) && typeof src.plan.action === 'string' ? (src.plan as AppUpdatePlan) : null,
    checkedAt: typeof src.checkedAt === 'string' ? src.checkedAt : null,
    lastError: typeof src.lastError === 'string' ? src.lastError : null,
    canRestorePreviousVersion: src.canRestorePreviousVersion === true,
    previousVersion: typeof src.previousVersion === 'string' ? src.previousVersion : null,
    migrationRollback: rollbackRaw && typeof rollbackRaw.toVersion === 'string'
      ? {
          fromVersion: typeof rollbackRaw.fromVersion === 'string' ? rollbackRaw.fromVersion : null,
          toVersion: rollbackRaw.toVersion,
          reason: typeof rollbackRaw.reason === 'string' ? rollbackRaw.reason : 'Migration could not finish.',
          prevBinaryPath: typeof rollbackRaw.prevBinaryPath === 'string' ? rollbackRaw.prevBinaryPath : null,
          rollbackLogPath: typeof rollbackRaw.rollbackLogPath === 'string' ? rollbackRaw.rollbackLogPath : null,
          autoFallbackPrev: rollbackRaw.autoFallbackPrev === true,
        }
      : null,
  }
}

function resolveFetch(options?: AppUpdateRequestOptions): typeof globalThis.fetch {
  const fn = options?.fetch ?? globalThis.fetch
  if (typeof fn !== 'function') throw new Error('Network requests are not available in this environment.')
  return fn
}

async function readApiError(response: Response, fallback: string): Promise<Error> {
  try {
    const body = (await response.json()) as { error?: { message?: string }; message?: string }
    const message = body?.error?.message ?? body?.message
    if (typeof message === 'string' && message.trim()) return new Error(message.trim())
  } catch {
    // Non-JSON response.
  }
  return new Error(`${fallback} (HTTP ${response.status}).`)
}

export async function fetchAppUpdateStatus(options?: AppUpdateRequestOptions): Promise<AppUpdateStatus> {
  const fetcher = resolveFetch(options)
  const response = await fetcher(apiUrl('/api/app-updates/status'), { cache: 'no-store', signal: options?.signal })
  if (!response.ok) throw await readApiError(response, 'Could not load app update status')
  return normalizeAppUpdateStatus(await response.json())
}

export async function saveAppUpdateSettings(
  patch: { enabled?: boolean; channel?: AppUpdateChannel },
  options?: AppUpdateRequestOptions,
): Promise<AppUpdateStatus> {
  const fetcher = resolveFetch(options)
  const response = await fetcher(apiUrl('/api/app-updates/settings'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
    signal: options?.signal,
  })
  if (!response.ok) throw await readApiError(response, 'Could not save app update settings')
  return normalizeAppUpdateStatus(await response.json())
}

export async function checkForAppUpdates(options?: AppUpdateRequestOptions): Promise<AppUpdateStatus> {
  const fetcher = resolveFetch(options)
  const response = await fetcher(apiUrl('/api/app-updates/check'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  if (!response.ok) throw await readApiError(response, 'Could not check for app updates')
  return normalizeAppUpdateStatus(await response.json())
}

export async function installAppUpdate(
  options?: AppUpdateRequestOptions,
): Promise<{ installed: boolean; manual?: boolean; downloadUrl?: string; manualReason?: string | null; manualCommand?: string | null }> {
  const fetcher = resolveFetch(options)
  const response = await fetcher(apiUrl('/api/app-updates/install'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  if (!response.ok) throw await readApiError(response, 'Could not start update installation')
  return (await response.json()) as {
    installed: boolean
    manual?: boolean
    downloadUrl?: string
    manualReason?: string | null
    manualCommand?: string | null
  }
}

export async function restorePreviousAppVersion(
  options?: AppUpdateRequestOptions,
): Promise<{ restored: boolean; previousVersion?: string | null }> {
  const fetcher = resolveFetch(options)
  const response = await fetcher(apiUrl('/api/app-updates/restore-previous'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  if (!response.ok) throw await readApiError(response, 'Could not restore previous version')
  return (await response.json()) as { restored: boolean; previousVersion?: string | null }
}
