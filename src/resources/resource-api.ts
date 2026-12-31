import { useCallback, useEffect, useMemo, useState } from 'react'

import { apiUrl } from './api-url.ts'
import { checkLiveServiceInBrowser } from './live-check'

export type ResourceKind = 'corpus' | 'evidence' | 'map' | 'service'
export type ResourceTrustTier = 'official' | 'publisher' | 'local'

export interface ResourceLicenseInfo {
  spdx: string
  url: string | null
  file: string | null
  text: string | null
  commercial: 'allowed' | 'restricted'
  limits: readonly string[]
  attribution: string | null
  acceptance: 'none' | 'required'
  accepted: boolean
  sha256: string | null
}

export interface CatalogSourceSummary {
  id: string
  title: string
  publisher: string
  trustTier: 'official' | 'publisher'
  builtIn: boolean
  url: string | null
  homepage: string | null
  resourceCount: number
  addedAt: string | null
  refreshedAt: string | null
  lastError: string | null
}

export interface LocalPackChapterPreview {
  slug: string
  title: string
  unitsCount: number
  wordsCount: number
  preview: string
}

export interface LocalPackPreview {
  kind?: 'corpus'
  suggestedId: string
  sourceFormat: string
  filename: string
  title: string
  author: string
  language: string
  languageName: string
  worldId: string
  category: string
  summary: string
  setting: { startYear: number; endYear: number } | null
  chapters: readonly LocalPackChapterPreview[]
  totals: { chapters: number; units: number; words: number }
  hasNames: boolean
  namesCounts: { people: number; places: number; events: number; groups: number } | null
  warnings: readonly string[]
}

export interface LocalImportMetadata {
  id?: string
  title?: string
  author?: string
  language?: string
  worldId?: string
  category?: string
  summary?: string
  setting?: { startYear: number; endYear: number } | null
}

export interface LocalPackImportResult {
  kind?: 'corpus'
  corpusId?: string
  workId?: string
  editionId?: string
  firstAddress?: string
  worldId?: string
  pack: {
    id: string
    title: string
    scope: string
    bytes: number
    hasNames: boolean
    worldId?: string
    kind?: string
  }
}
export type ResourceStatus =
  | 'available'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'activating'
  | 'indexing'
  | 'installed'
  | 'update-available'
  | 'removing'
  | 'error'
  | 'unchecked'
  | 'checking'
  | 'online'
  | 'unavailable'

export type ResourcePhase =
  | 'idle'
  | 'queued'
  | 'downloading'
  | 'preparing'
  | 'indexing'
  | 'ready'
  | 'paused'
  | 'removing'
  | 'checking'
  | 'error'

// Where a resource sits in the Library (server/resource-categories.mjs): its subject, and the
// work it belongs to when several resources make up one title (a scripture's translations
// and the people-and-places data made for it).
export interface ResourceCategory {
  description: string
  id: string
  label: string
  order: number
}

export interface ResourceWork {
  id: string
  title: string
}

// One edition a resource holds, as Reading lists it (server/corpus/corpus-registry.mjs
// listEditionsByResource): a translation or source text, the book it reads as, and its
// language by name. One resource can hold several editions (the Odyssey's Greek text and two
// English translations) or several books (the Poetic and the Prose Edda).
export interface ResourceEdition {
  corpusId: string
  workId: string
  corpusLabel: string
  id: string
  label: string
  language: string
  languageName: string
}

export interface ResourceAsset {
  acquisition?: 'local-file'
  bytes: number | null
  id: string
  kind: 'download' | 'service'
  immutableRevision?: string
  md5?: string
  name: string
  publisherPage?: string
  sha256?: string
  sourceTimestamp?: string
  sourceUrl: string
}

export interface ResourceShelf {
  author: string
  series?: { id: string; title: string; position: number }
  region: string
  setting: string
  startYear: number
  endYear: number
}

export interface ResourceCatalogItem {
  assets: readonly ResourceAsset[]
  attribution: string
  category: ResourceCategory
  dependentCapabilities: readonly string[]
  // The people and places a book's text names: a list checked by hand, the counts its names pack is pinned to
  // (known before download), or none.
  names?:
    | { status: 'reviewed'; people: number; places: number }
    | { status: 'found'; people: number; places: number; events: number; groups: number }
    | { status: 'none' }
  /** True when the pack carries a non-commercial license (e.g. CC BY-NC). */
  nonCommercial?: boolean
  delivery: 'download' | 'live'
  editions: readonly ResourceEdition[]
  estimatedDownloadBytes: number | null
  id: string
  kind: ResourceKind
  /** ISO 639-3 language code for scripture editions (absent on non-corpus resources). */
  language?: string
  /** Plain-English language name for grouping ("Spanish", "Ancient Greek"). */
  languageName?: string
  publishedVersion: string
  requiredDiskBytes: number
  reviewedVersion: string
  rights: string
  scope: string
  sourceName: string
  sourceUrl: string
  summary: string
  title: string
  validationSummary: Record<string, unknown>
  work: ResourceWork | null
  // One of the few resources a new reader is offered first.
  starter?: boolean
  /** Quality tier inside a mutually exclusive tier group (e.g. terrain relief Default vs Low). */
  tier?: 'low' | 'default' | 'high'
  tierGroup?: string
  tierLabel?: string
  // A novel's place on the shelf: who wrote it, its series, and when and where it is set.
  shelf?: ResourceShelf
  /** Trust tier governing licensing and storage boundaries. */
  trustTier?: ResourceTrustTier
  /** World scope (defaults to "earth"). */
  worldId?: string
  catalogSourceId?: string
  catalogSourceTitle?: string
  license?: ResourceLicenseInfo
}

/** One publisher file whose current bytes no longer match the pinned contract. */
export interface ChangedAsset {
  assetId: string
  lastModified?: string | null
  name?: string
  pinnedBytes?: number
  pinnedSha256?: string | null
  remoteBytes?: number
}

/** A downloaded-and-checked publisher snapshot awaiting the user's acceptance. */
export interface StagedSnapshot {
  assets: readonly {
    assetId: string
    bytes: number
    name?: string
    pinnedBytes?: number | null
    pinnedSha256?: string | null
    sha256: string
  }[]
  attemptId: string
  scope: string
  sourceVersion: string
  stagedAt?: string
  validator?: Record<string, unknown>
}

export interface ResourceFailure {
  code: string
  details?: Record<string, unknown>
  message: string
}

export interface ResourceProgressAsset {
  assetId: string
  complete: boolean
  completedBytes: number | null
  totalBytes: number | null
}

export interface ResourceState {
  activeVersion: string | null
  attemptId: string | null
  failure: ResourceFailure | null
  installedAt: string | null
  phase: ResourcePhase
  progress: {
    assets: readonly ResourceProgressAsset[]
    completedBytes: number | null
    totalBytes: number | null
  } | null
  resourceId: string
  revalidating?: boolean
  processingAction?: 'install' | 'remove'
  status: ResourceStatus
  updatedAt: string | null
  updateComparison: {
    available: boolean | null
    canStage?: boolean
    changedAssets?: readonly ChangedAsset[]
    checkedAt?: string
    remoteAssets?: readonly {
      assetId: string
      bytes?: number | null
      error?: string
      expectedBytes?: number | null
      localFile?: boolean
      ok: boolean
      reusedInstalled?: boolean
      reviewedCopy?: boolean
    }[]
    publishedVersion: string
    reviewedVersion: string
    rights: string
    scope: string
    staged?: StagedSnapshot
    staging?: boolean
  } | null
  validation: Record<string, unknown> | null
}

export interface ResourceEntry {
  resource: ResourceCatalogItem
  state: ResourceState
}

export function useResourceLibrary() {
  const [entries, setEntries] = useState<readonly ResourceEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [busyResource, setBusyResource] = useState<string | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(apiUrl('/api/resources'), { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load the library right now. Try refreshing.')
      const payload = await response.json() as { resources: readonly ResourceEntry[] }
      setEntries(payload.resources)
      setProblem(null)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const operationActive = entries.some((entry) => ['queued', 'downloading', 'verifying', 'activating', 'indexing', 'removing', 'checking'].includes(entry.state.status)
    || entry.state.updateComparison?.staging === true)
  useEffect(() => {
    let timer: number | null = null
    let cancelled = false
    const schedule = () => {
      if (cancelled || document.visibilityState === 'hidden') return
      // Fast interval while an acquisition/removal/check is active; otherwise fall
      // back to a slow background poll so an idle, visible tab still notices changes
      // made by another process (or another Minnex Study window) instead of going silent.
      const interval = operationActive ? 1_500 : 15_000
      timer = window.setTimeout(async () => {
        await refresh()
        schedule()
      }, interval)
    }
    const handleVisibility = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = null
      if (document.visibilityState === 'visible') {
        void refresh()
        schedule()
      }
    }
    schedule()
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [operationActive, refresh])

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  const continueAfterPublisherCopy = useCallback(async (resourceId: string, payload: Partial<ResourceState>) => {
    if (remainingFilesNeeded(payload.failure?.details)) {
      await refresh()
      return { response: new Response(null, { status: 200 }), payload }
    }
    const response = await fetch(apiUrl(`/api/resources/${encodeURIComponent(resourceId)}/retry`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    const next = await response.json() as Partial<ResourceState> & { error?: { message?: string } }
    if (!response.ok && response.status !== 409) {
      throw new Error(next.error?.message ?? 'That library action could not be completed. Try again.')
    }
    await refresh()
    return { response, payload: next }
  }, [refresh])

  const offerPublisherFolder = useCallback(async (resourceId: string, folder?: string, { silent = false }: { silent?: boolean } = {}) => {
    setBusyResource(resourceId)
    try {
      const response = await fetch(apiUrl(`/api/resources/${encodeURIComponent(resourceId)}/offer-folder`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(folder ? { folder } : {}),
      })
      const payload = await response.json() as Partial<ResourceState> & {
        copied?: string[]
        missing?: string[]
        error?: { message?: string }
      }
      if (!response.ok) {
        throw new Error(payload.error?.message ?? 'Could not copy the needed files from Downloads. Check that they are saved there and try again.')
      }
      const continued = await continueAfterPublisherCopy(resourceId, payload)
      return { ...continued, copied: payload.copied ?? [], missing: payload.missing ?? [] }
    } catch (error) {
      await refresh().catch(() => undefined)
      if (!silent) setProblem(error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      setBusyResource(null)
    }
  }, [continueAfterPublisherCopy, refresh])

  const runAction = useCallback(async (
    resourceId: string,
    action: 'acquire' | 'pause' | 'retry' | 'compare-update' | 'stage-update' | 'accept-update' | 'remove' | 'check',
    body: Record<string, boolean> = {},
  ) => {
    setBusyResource(resourceId)
    try {
      // A live service is checked from the browser first (live-check.ts).
      if (action === 'check') {
        const state = await checkLiveServiceInBrowser(resourceId)
        if (state) {
          await refresh()
          return { response: new Response(JSON.stringify(state), { status: 200 }), payload: state as Partial<ResourceState> }
        }
      }
      const response = await fetch(apiUrl(`/api/resources/${encodeURIComponent(resourceId)}/${action}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json() as Partial<ResourceState> & {
        error?: { message?: string }
        state?: ResourceState
      }
      if (!response.ok && response.status !== 409) {
        throw new Error(payload.error?.message ?? 'That library action could not be completed. Try again.')
      }
      await refresh()
      return { response, payload }
    } catch (error) {
      // A failed operation can still have advanced the durable state (for example a
      // stale staged snapshot being dropped), so re-fetch before surfacing the problem —
      // refresh() clears the problem banner on success, so it must run first.
      await refresh().catch(() => undefined)
      setProblem(error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      setBusyResource(null)
    }
  }, [refresh])

  const installedCount = useMemo(
    () => entries.filter((entry) => ['installed', 'update-available'].includes(entry.state.status) && entry.state.activeVersion !== null).length,
    [entries],
  )
  const downloadableCount = useMemo(
    () => entries.filter((entry) => entry.resource.delivery === 'download').length,
    [entries],
  )
  const onlineServiceCount = useMemo(
    () => entries.filter((entry) => entry.resource.delivery === 'live' && entry.state.status === 'online').length,
    [entries],
  )

  return { busyResource, downloadableCount, entries, installedCount, loading, offerPublisherFolder, online, onlineServiceCount, problem, refresh, runAction }
}

function remainingFilesNeeded(details?: Record<string, unknown>) {
  const remaining = Array.isArray(details?.remainingFiles) ? details.remainingFiles : []
  return remaining.length > 0
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: string }; message?: string }
    const message = body?.error?.message ?? body?.message
    if (typeof message === 'string' && message.trim().length > 0) return message.trim()
  } catch {
    // Non-JSON error body; keep fallback.
  }
  return fallback
}

export async function listCatalogSources(): Promise<readonly CatalogSourceSummary[]> {
  const response = await fetch(apiUrl('/api/catalogs'), { cache: 'no-store' })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not load catalog sources.'))
  const payload = await response.json() as { sources: readonly CatalogSourceSummary[] }
  return payload.sources ?? []
}

export async function addCatalogSource(url: string): Promise<{ source: CatalogSourceSummary; sources: readonly CatalogSourceSummary[] }> {
  const response = await fetch(apiUrl('/api/catalogs'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not add that catalog source.'))
  return await response.json() as { source: CatalogSourceSummary; sources: readonly CatalogSourceSummary[] }
}

export async function refreshCatalogSource(sourceId: string): Promise<{ source: CatalogSourceSummary; sources: readonly CatalogSourceSummary[] }> {
  const response = await fetch(apiUrl(`/api/catalogs/${encodeURIComponent(sourceId)}/refresh`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not refresh that catalog source.'))
  return await response.json() as { source: CatalogSourceSummary; sources: readonly CatalogSourceSummary[] }
}

export async function removeCatalogSource(sourceId: string): Promise<{ removed: boolean; id: string; sources: readonly CatalogSourceSummary[] }> {
  const response = await fetch(apiUrl(`/api/catalogs/${encodeURIComponent(sourceId)}`), {
    method: 'DELETE',
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not remove that catalog source.'))
  return await response.json() as { removed: boolean; id: string; sources: readonly CatalogSourceSummary[] }
}

export async function acceptResourceLicense(resourceId: string, licenseSha256?: string | null): Promise<void> {
  const response = await fetch(apiUrl('/api/catalogs/accept-license'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resourceId, ...(licenseSha256 ? { licenseSha256 } : {}) }),
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not record license acceptance.'))
}

export async function previewLocalPack(file: File, metadata?: LocalImportMetadata): Promise<LocalPackPreview> {
  const form = new FormData()
  form.append('file', file, file.name)
  if (metadata && Object.keys(metadata).length > 0) {
    form.append('metadata', JSON.stringify(metadata))
  }
  const response = await fetch(apiUrl('/api/local-packs/preview'), {
    method: 'POST',
    body: form,
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not read that file. Check the format and try again.'))
  const payload = await response.json() as { preview: LocalPackPreview }
  return payload.preview
}

export async function importLocalPack(file: File, metadata: LocalImportMetadata): Promise<LocalPackImportResult> {
  const form = new FormData()
  form.append('file', file, file.name)
  form.append('metadata', JSON.stringify(metadata))
  const response = await fetch(apiUrl('/api/local-packs/import'), {
    method: 'POST',
    body: form,
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not add that book to your local library.'))
  return await response.json() as LocalPackImportResult
}

export async function removeLocalPack(packId: string): Promise<void> {
  const response = await fetch(apiUrl(`/api/local-packs/${encodeURIComponent(packId)}`), {
    method: 'DELETE',
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not remove that local book.'))
}

export interface LocalLlmModelInfo {
  id: string
  label: string
  ownedBy?: string | null
}

export interface LocalLlmBackendInfo {
  id: string
  provider: string
  label: string
  transport: string
  url: string | null
  models: readonly LocalLlmModelInfo[]
  defaultModel: string | null
  available: boolean
}

export interface LocalLlmDiscoveryResult {
  backends: readonly LocalLlmBackendInfo[]
  recommended: LocalLlmBackendInfo | null
  checkedAt: string
}

export type LocalExtractionStatus = 'idle' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error'

export interface LocalExtractionJob {
  packId: string
  status: LocalExtractionStatus
  phase: string
  completedPassages: number
  totalPassages: number
  foundPeople: number
  foundPlaces: number
  foundEvents: number
  foundGroups: number
  foundRelations: number
  etaSeconds: number | null
  model: string | null
  backendLabel: string | null
  startedAt: string | null
  updatedAt: string | null
  finishedAt: string | null
  hasNames: boolean
  namesCounts: { people: number; places: number; events: number; groups: number } | null
  canResume: boolean
  error: string | null
  corpusId: string
  workId: string
  editionId: string
  firstAddress: string
}

export async function listLocalLlmBackends(customUrl?: string): Promise<LocalLlmDiscoveryResult> {
  const query = customUrl && customUrl.trim().length > 0
    ? `?url=${encodeURIComponent(customUrl.trim())}`
    : ''
  const response = await fetch(apiUrl(`/api/local-packs/llm-backends${query}`), { cache: 'no-store' })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not check local AI models right now.'))
  return await response.json() as LocalLlmDiscoveryResult
}

export async function getLocalPackExtractionStatus(packId: string): Promise<LocalExtractionJob> {
  const response = await fetch(apiUrl(`/api/local-packs/${encodeURIComponent(packId)}/extract`), { cache: 'no-store' })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not read extraction progress.'))
  const payload = await response.json() as { job: LocalExtractionJob }
  return payload.job
}

export async function startLocalPackExtraction(
  packId: string,
  options: { url?: string; model?: string; backendId?: string; concurrency?: number; resume?: boolean } = {},
): Promise<LocalExtractionJob> {
  const response = await fetch(apiUrl(`/api/local-packs/${encodeURIComponent(packId)}/extract`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(options),
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not start local extraction.'))
  const payload = await response.json() as { job: LocalExtractionJob }
  return payload.job
}

export async function cancelLocalPackExtraction(
  packId: string,
  options: { pause?: boolean } = {},
): Promise<LocalExtractionJob> {
  const response = await fetch(apiUrl(`/api/local-packs/${encodeURIComponent(packId)}/extract/cancel`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pause: options.pause === true }),
  })
  if (!response.ok) throw new Error(await readApiError(response, 'Could not stop extraction.'))
  const payload = await response.json() as { job: LocalExtractionJob }
  return payload.job
}
