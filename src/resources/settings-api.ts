// Typed client and pure helpers for Settings, Storage, About, Preferences, First-Run Setup,
// and live Rail Activity summarization. Pure helpers stay free of React/DOM assumptions so
// Node contract tests (tests/settings-and-first-run.test.mjs) can exercise them directly.

import type { RailActivity } from '../components/layout/rail-activity'
import { preferences, subscribePreferences, syncPreferenceValues } from '../preferences.ts'
import { apiUrl } from './api-url.ts'
import type { ResourceEntry, ResourceStatus } from './resource-api'

export const SETUP_COMPLETED_STORAGE_KEY = 'minnex-study-setup-completed'
export const AUTOMATIC_UPDATES_LEGACY_KEY = 'memex-study-update-automatically'
export const SURFACES_MCP_PREF_KEY = 'surfaces.mcpPermissions'
export const SURFACES_API_PREF_KEY = 'surfaces.apiPermissions'

export const STUDY_PERMISSION_GROUPS = ['read', 'organize', 'library', 'author'] as const
export type StudyPermissionGroup = typeof STUDY_PERMISSION_GROUPS[number]

export interface SurfacesPermissions {
  mcpPermissions: StudyPermissionGroup[]
  apiPermissions: StudyPermissionGroup[]
}

export type SurfacesPermissionsPatch = Partial<SurfacesPermissions>

export interface PermissionGroupOption {
  id: StudyPermissionGroup
  label: string
  description: string
}

export const DEFAULT_MCP_PERMISSIONS: readonly StudyPermissionGroup[] = ['read']
export const DEFAULT_API_PERMISSIONS: readonly StudyPermissionGroup[] = ['read', 'organize', 'library', 'author']

export const PERMISSION_GROUP_OPTIONS: readonly PermissionGroupOption[] = [
  {
    id: 'read',
    label: 'Read library and maps',
    description: 'Read books, search passages, explore people, lineages, historical maps, notes, catalogs, and Study data contracts.',
  },
  {
    id: 'organize',
    label: 'Organize notes and views',
    description: 'Create, edit, and archive notes, study lists, and Map Studio layer presets.',
  },
  {
    id: 'library',
    label: 'Manage library and feeds',
    description: 'Install, remove, and switch resource tiers, subscribe to publisher catalogs, and import local books.',
  },
  {
    id: 'author',
    label: 'Author packs and extract names',
    description: 'Scaffold new pack or world templates and run local name extraction on imported books.',
  },
]

export const MCP_COMMAND_SNIPPET = 'minnex-study mcp'

const STUDY_PREFERENCE_KEYS = [
  'setupCompleted',
  'onlinePreviews',
  'onlineMapTiles',
  'offlineOnly',
  'autoUpdate',
  AUTOMATIC_UPDATES_LEGACY_KEY,
  SURFACES_MCP_PREF_KEY,
  SURFACES_API_PREF_KEY,
] as const

export interface StorageLocationWarning {
  key: string
  path: string
  location?: {
    kind?: string
    provider?: string | null
    root?: string | null
    evidence?: string
  }
  size?: {
    bytes: number
    files: number
    complete: boolean
  } | null
  text: string
}

export interface StorageSizes {
  dataBytes: number
  packsBytes: number
  tileCacheBytes: number
  totalBytes: number
}

export interface StorageMigrationBackupsSummary {
  count: number
  totalBytes: number
  deletableCount: number
  deletableBytes: number
}

export interface StorageInfo {
  dataDir: string
  packsDir: string
  cacheDir: string
  warnings: readonly StorageLocationWarning[]
  sizes: StorageSizes
  migrationBackups?: StorageMigrationBackupsSummary
}

export interface DeleteMigrationBackupsResult {
  deleted: readonly string[]
  freedBytes: number
  keptActive?: readonly string[]
}

export interface SaveStorageLocationsResult {
  locationsFile: string
  dataDir: string | null
  packsDir: string | null
  restartRequired: boolean
}

export interface ClearTileCacheResult {
  clearedBytes: number
}

export interface AboutInfo {
  name: string
  version: string
  license: string
  notices: string
}

export interface StudyPreferences {
  setupCompleted: boolean
  onlinePreviews: boolean
  onlineMapTiles: boolean
  offlineOnly: boolean
  autoUpdate: boolean
}

export type StudyPreferencesPatch = Partial<StudyPreferences>

export interface PreferencesResponse {
  preferences: StudyPreferences
  raw: Record<string, string>
}

export interface ApiRequestOptions {
  signal?: AbortSignal
  fetch?: typeof globalThis.fetch
}

export type StarterCollectionId = 'reader-and-atlas' | 'books-only' | 'start-empty'

export interface StarterCollectionDefinition {
  id: StarterCollectionId
  title: string
  badge?: string
  description: string
  resourceIds: readonly string[]
}

export const TERRAIN_RELIEF_TIER_IDS = {
  default: 'world-terrain-relief',
  low: 'world-terrain-relief-low',
} as const

export type TerrainReliefTier = keyof typeof TERRAIN_RELIEF_TIER_IDS
export type StarterTerrainOption = TerrainReliefTier | 'off'
export type StarterAtlasScope = 'full' | 'core'

export interface StarterAtlasOptions {
  scope: StarterAtlasScope
  terrainTier: StarterTerrainOption
  includeSettlementArt: boolean
}

export const SETTLEMENT_ART_RESOURCE_ID = 'world-settlement-art'

// Lightweight ~160 MB Core Atlas + Rulers + Instant Index + Classic Books subset so new
// readers who skip the 1.1 GB full starter set still get an instant offline map, rulers &
// family trees, cities, and classic books right away.
export const CORE_ATLAS_PACK_IDS = [
  'world-history-atlas',
  'wikidata-realms',
  'world-settlements',
  'lineage',
  'world-atlas-index',
] as const

export const CORE_STARTER_BOOK_PACK_IDS = [
  'arrian-anabasis-of-alexander',
  'beowulf',
  'beowulf-ang',
  'eiriks-saga-rauda',
  'eiriks-saga-rauda-nob',
  'eiriks-saga-rauda-non',
  'travels-of-marco-polo-yule',
  'three-musketeers',
] as const

// Ordered so the physical land/coastlines base (historical-map) and lightweight core
// historical border, realm, settlement, ruler, landmark, and pre-built index packs finish
// FIRST (ensuring continents and coastlines are always present beneath political borders)
// before heavy shaded terrain relief (278 MB) and city & settlement art (300 MB) download
// quietly in the background.
export const DEFAULT_ATLAS_PACK_IDS = [
  'historical-map',
  'world-history-atlas',
  'wikidata-realms',
  'world-settlements',
  'lineage',
  'world-landmarks',
  'world-atlas-index',
  'world-terrain-relief',
  'world-settlement-art',
] as const

// Explicit install-queue priority for first-run starter downloads: physical land & coastlines
// (historical-map) first at priority 0 ahead of historical borders (world-history-atlas) so
// realms never render floating over ocean water without continents; core atlas & ruler packs +
// prebuilt index next, starter books after, and heavy multi-hundred-MB terrain/art/OHM archives
// strictly last.
const STARTER_QUEUE_PRIORITY: Readonly<Record<string, number>> = {
  'historical-map': 0,
  'world-history-atlas': 1,
  'wikidata-realms': 2,
  'world-settlements': 3,
  lineage: 4,
  'world-landmarks': 5,
  'world-atlas-index': 6,
  'world-terrain-relief-low': 90,
  'world-terrain-relief': 91,
  'world-settlement-art': 92,
  'ohm-boundaries': 95,
  'ohm-offline': 96,
}

export function orderStarterQueue<
  T extends { resource: { id: string; kind?: string; estimatedDownloadBytes?: number | null } },
>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => {
    const leftPriority = STARTER_QUEUE_PRIORITY[left.resource.id]
      ?? (left.resource.kind === 'corpus' || left.resource.kind === 'evidence' ? 20 : 50)
    const rightPriority = STARTER_QUEUE_PRIORITY[right.resource.id]
      ?? (right.resource.kind === 'corpus' || right.resource.kind === 'evidence' ? 20 : 50)
    if (leftPriority !== rightPriority) return leftPriority - rightPriority
    const leftBytes = left.resource.estimatedDownloadBytes ?? Number.MAX_SAFE_INTEGER
    const rightBytes = right.resource.estimatedDownloadBytes ?? Number.MAX_SAFE_INTEGER
    if (leftBytes !== rightBytes) return leftBytes - rightBytes
    return left.resource.id.localeCompare(right.resource.id)
  })
}

export const DEFAULT_STARTER_BOOK_PACK_IDS = [
  'ebible-engbsb',
  'ebible-eng-kjv',
  'bible-evidence',
  'arrian-anabasis-of-alexander',
  'beowulf',
  'beowulf-ang',
  'eiriks-saga-rauda',
  'eiriks-saga-rauda-nob',
  'eiriks-saga-rauda-non',
  'travels-of-marco-polo-yule',
  'three-musketeers',
] as const

export const STARTER_COLLECTIONS: readonly StarterCollectionDefinition[] = [
  {
    id: 'reader-and-atlas',
    title: 'Reader & World Atlas',
    badge: 'Recommended',
    description:
      'Complete offline World Atlas (historical borders, coastlines, shaded mountain relief, ancient places, worldwide landmarks, cities through time, realm names & dates, and rulers & lineages) plus The Bible (BSB & KJV), The Anabasis of Alexander, Beowulf (Old English & English), Eir\u00edks saga rau\u00f0a (Old Norse, Norwegian & English), The Travels of Marco Polo, and The Three Musketeers.',
    resourceIds: [
      ...DEFAULT_ATLAS_PACK_IDS,
      ...DEFAULT_STARTER_BOOK_PACK_IDS,
    ],
  },
  {
    id: 'books-only',
    title: 'Classic books only',
    description:
      'The Bible (BSB & KJV), The Anabasis of Alexander, Beowulf (Old English & English), Eir\u00edks saga rau\u00f0a (Old Norse, Norwegian & English), The Travels of Marco Polo, and The Three Musketeers \u2014 works offline with indexed people & places.',
    resourceIds: [...DEFAULT_STARTER_BOOK_PACK_IDS],
  },
  {
    id: 'start-empty',
    title: 'Start empty',
    description: 'Open Minnex Study with no downloads and browse the catalog yourself.',
    resourceIds: [],
  },
]

export const STARTER_LICENSE_SUMMARY =
  'Books are public domain; map & knowledge packs use open licenses (CC0, CC BY, CC BY-SA).'

const OFFLINE_PRESENT_STATUSES = new Set<ResourceStatus>([
  'installed',
  'update-available',
  'queued',
  'downloading',
  'verifying',
  'activating',
  'indexing',
  'paused',
])

const ACTIVE_DOWNLOAD_STATUSES = new Set<ResourceStatus>(['queued', 'downloading'])
const ACTIVE_PREPARE_STATUSES = new Set<ResourceStatus>(['verifying', 'activating', 'indexing'])

// --- formatting -------------------------------------------------------------------------

export function formatStorageBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1_000) return `${Math.round(bytes)} B`
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1_000))} KB`
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`
}

// --- preferences normalization & fast-path ----------------------------------------------

export function parseStudyPreferences(raw: Record<string, unknown> | null | undefined): StudyPreferences {
  const source = raw ?? {}
  const autoUpdateRaw = source.autoUpdate
  const autoUpdate =
    autoUpdateRaw !== undefined
      ? autoUpdateRaw === 'true' || autoUpdateRaw === true
      : source[AUTOMATIC_UPDATES_LEGACY_KEY] === 'on'
  return {
    setupCompleted: source.setupCompleted === 'true' || source.setupCompleted === true,
    onlinePreviews: source.onlinePreviews !== 'false' && source.onlinePreviews !== false,
    onlineMapTiles: source.onlineMapTiles !== 'false' && source.onlineMapTiles !== false,
    offlineOnly: source.offlineOnly === 'true' || source.offlineOnly === true,
    autoUpdate,
  }
}

export function serializePreferencesPatch(patch: StudyPreferencesPatch): Record<string, string> {
  const values: Record<string, string> = {}
  if (patch.setupCompleted !== undefined) values.setupCompleted = String(patch.setupCompleted)
  if (patch.onlinePreviews !== undefined) values.onlinePreviews = String(patch.onlinePreviews)
  if (patch.onlineMapTiles !== undefined) values.onlineMapTiles = String(patch.onlineMapTiles)
  if (patch.offlineOnly !== undefined) values.offlineOnly = String(patch.offlineOnly)
  if (patch.autoUpdate !== undefined) {
    values.autoUpdate = String(patch.autoUpdate)
    // Keep the server's startup update-checker preference key in step.
    values[AUTOMATIC_UPDATES_LEGACY_KEY] = patch.autoUpdate ? 'on' : 'off'
  }
  return values
}

export function readCachedStudyPreferences(): StudyPreferences {
  const raw: Record<string, string> = {}
  for (const key of STUDY_PREFERENCE_KEYS) {
    const value = preferences.getItem(key)
    if (value !== null) raw[key] = value
  }
  return parseStudyPreferences(raw)
}

export function subscribeStudyPreferences(listener: (prefs: StudyPreferences) => void): () => void {
  return subscribePreferences(() => listener(readCachedStudyPreferences()))
}

function normalizePermissionGroupList(
  raw: unknown,
  fallback: readonly StudyPermissionGroup[],
): StudyPermissionGroup[] {
  if (raw === undefined || raw === null) return [...fallback]
  const valid = new Set<string>(STUDY_PERMISSION_GROUPS)
  const selected = new Set<StudyPermissionGroup>()
  const tokens = Array.isArray(raw)
    ? raw.map((item) => String(item ?? '').trim().toLowerCase()).filter(Boolean)
    : typeof raw === 'string'
      ? raw.trim().toLowerCase() === '' || raw.trim().toLowerCase() === 'none'
        ? []
        : raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
      : null
  if (tokens === null) return [...fallback]
  for (const token of tokens) {
    if (token === 'all' || token === '*') {
      for (const group of STUDY_PERMISSION_GROUPS) selected.add(group)
    } else if (valid.has(token)) {
      selected.add(token as StudyPermissionGroup)
    }
  }
  return STUDY_PERMISSION_GROUPS.filter((group) => selected.has(group))
}

export function parseSurfacesPermissions(raw: Record<string, unknown> | null | undefined): SurfacesPermissions {
  const source = raw ?? {}
  const nested =
    source.surfaces && typeof source.surfaces === 'object' && !Array.isArray(source.surfaces)
      ? (source.surfaces as Record<string, unknown>)
      : null
  const mcpRaw = SURFACES_MCP_PREF_KEY in source ? source[SURFACES_MCP_PREF_KEY] : nested?.mcpPermissions
  const apiRaw = SURFACES_API_PREF_KEY in source ? source[SURFACES_API_PREF_KEY] : nested?.apiPermissions
  return {
    mcpPermissions: normalizePermissionGroupList(mcpRaw, DEFAULT_MCP_PERMISSIONS),
    apiPermissions: normalizePermissionGroupList(apiRaw, DEFAULT_API_PERMISSIONS),
  }
}

export function serializeSurfacesPermissionsPatch(patch: SurfacesPermissionsPatch): Record<string, string> {
  const values: Record<string, string> = {}
  if (patch.mcpPermissions !== undefined) {
    const groups = normalizePermissionGroupList(patch.mcpPermissions, [])
    values[SURFACES_MCP_PREF_KEY] = groups.length > 0 ? groups.join(',') : 'none'
  }
  if (patch.apiPermissions !== undefined) {
    const groups = normalizePermissionGroupList(patch.apiPermissions, [])
    values[SURFACES_API_PREF_KEY] = groups.length > 0 ? groups.join(',') : 'none'
  }
  return values
}

export function readCachedSurfacesPermissions(): SurfacesPermissions {
  const raw: Record<string, string> = {}
  const mcp = preferences.getItem(SURFACES_MCP_PREF_KEY)
  const api = preferences.getItem(SURFACES_API_PREF_KEY)
  if (mcp !== null) raw[SURFACES_MCP_PREF_KEY] = mcp
  if (api !== null) raw[SURFACES_API_PREF_KEY] = api
  return parseSurfacesPermissions(raw)
}

export function subscribeSurfacesPermissions(listener: (perms: SurfacesPermissions) => void): () => void {
  return subscribePreferences(() => listener(readCachedSurfacesPermissions()))
}

export async function fetchSurfacesPermissions(options?: ApiRequestOptions): Promise<SurfacesPermissions> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/settings'), { cache: 'no-store', signal: options?.signal })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not load agent and MCP access settings'))
    const body = (await response.json()) as { values?: Record<string, unknown>; surfaces?: Record<string, unknown> }
    const parsed = parseSurfacesPermissions(body.surfaces ? { surfaces: body.surfaces } : body.values)
    syncPreferenceValues(serializeSurfacesPermissionsPatch(parsed))
    return parsed
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not load agent and MCP access settings.')
  }
}

export async function saveSurfacesPermissions(
  patch: SurfacesPermissionsPatch,
  options?: ApiRequestOptions,
): Promise<SurfacesPermissions> {
  const fetcher = resolveFetch(options)
  const values = serializeSurfacesPermissionsPatch(patch)
  const previous: Record<string, string | null> = {}
  for (const key of Object.keys(values)) previous[key] = preferences.getItem(key)
  syncPreferenceValues(values)
  try {
    const response = await fetcher(apiUrl('/api/settings'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ surfaces: patch }),
      signal: options?.signal,
    })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not save agent and MCP access settings'))
    const body = (await response.json()) as { values?: Record<string, unknown>; surfaces?: Record<string, unknown> }
    const parsed = parseSurfacesPermissions(body.surfaces ? { surfaces: body.surfaces } : body.values)
    syncPreferenceValues(serializeSurfacesPermissionsPatch(parsed))
    return parsed
  } catch (error) {
    syncPreferenceValues(previous)
    throw friendlyNetworkError(error, 'Could not save agent and MCP access settings.')
  }
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) return null
    const storage = window.localStorage
    return typeof storage?.getItem === 'function' ? storage : null
  } catch {
    return null
  }
}

export function readSetupCompletedFastPath(preferenceValue?: string | null): boolean {
  if (preferenceValue === 'true') return true
  const storage = safeLocalStorage()
  if (!storage) return false
  try {
    return storage.getItem(SETUP_COMPLETED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeSetupCompletedFastPath(completed: boolean): void {
  const storage = safeLocalStorage()
  if (!storage) return
  try {
    if (completed) storage.setItem(SETUP_COMPLETED_STORAGE_KEY, 'true')
    else storage.removeItem(SETUP_COMPLETED_STORAGE_KEY)
  } catch {
    // Storage unavailable (private mode, disabled): server preference still persists.
  }
}

// --- fetch helpers ----------------------------------------------------------------------

function resolveFetch(options?: ApiRequestOptions): typeof globalThis.fetch {
  const fn = options?.fetch ?? globalThis.fetch
  if (typeof fn !== 'function') throw new Error('Network requests are not available in this environment.')
  return fn
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string }; message?: string }
    const message = body?.error?.message ?? body?.message
    if (typeof message === 'string' && message.trim().length > 0) return message.trim()
  } catch {
    // Response was not JSON; use the calm fallback.
  }
  return `${fallback} (HTTP ${response.status}).`
}

function friendlyNetworkError(error: unknown, fallback: string): Error {
  if (error instanceof DOMException && error.name === 'AbortError') return error
  if (error instanceof Error && error.name === 'AbortError') return error
  if (error instanceof TypeError) return new Error('Could not reach Minnex Study right now. Check that the local server is running.')
  return error instanceof Error ? error : new Error(fallback)
}

function normalizeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

export async function fetchStorageInfo(options?: ApiRequestOptions): Promise<StorageInfo> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/storage/info'), { cache: 'no-store', signal: options?.signal })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not load storage details'))
    const body = (await response.json()) as Partial<StorageInfo> & { sizes?: Partial<StorageSizes> }
    const dataBytes = normalizeNumber(body.sizes?.dataBytes)
    const packsBytes = normalizeNumber(body.sizes?.packsBytes)
    const tileCacheBytes = normalizeNumber(body.sizes?.tileCacheBytes)
    const totalBytes =
      body.sizes?.totalBytes !== undefined ? normalizeNumber(body.sizes.totalBytes) : dataBytes + packsBytes + tileCacheBytes
    const warnings = Array.isArray(body.warnings)
      ? body.warnings.filter(
          (item): item is StorageLocationWarning =>
            item !== null && typeof item === 'object' && typeof (item as StorageLocationWarning).text === 'string',
        )
      : []
    const migrationBackupsRaw =
      body.migrationBackups && typeof body.migrationBackups === 'object' ? body.migrationBackups : null
    return {
      dataDir: typeof body.dataDir === 'string' ? body.dataDir : '',
      packsDir: typeof body.packsDir === 'string' ? body.packsDir : '',
      cacheDir: typeof body.cacheDir === 'string' ? body.cacheDir : '',
      warnings,
      sizes: { dataBytes, packsBytes, tileCacheBytes, totalBytes },
      ...(migrationBackupsRaw
        ? {
            migrationBackups: {
              count: normalizeNumber(migrationBackupsRaw.count),
              totalBytes: normalizeNumber(migrationBackupsRaw.totalBytes),
              deletableCount: normalizeNumber(migrationBackupsRaw.deletableCount),
              deletableBytes: normalizeNumber(migrationBackupsRaw.deletableBytes),
            },
          }
        : {}),
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not load storage details.')
  }
}

export async function clearTileCache(options?: ApiRequestOptions): Promise<ClearTileCacheResult> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/storage/clear-tile-cache'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
      signal: options?.signal,
    })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not clear map tile cache'))
    const body = (await response.json()) as { clearedBytes?: unknown }
    return { clearedBytes: normalizeNumber(body.clearedBytes) }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not clear map tile cache.')
  }
}

export async function deleteMigrationBackups(options?: ApiRequestOptions): Promise<DeleteMigrationBackupsResult> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/storage/delete-migration-backups'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
      signal: options?.signal,
    })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not delete migration backups'))
    const body = (await response.json()) as { deleted?: unknown; freedBytes?: unknown; keptActive?: unknown }
    return {
      deleted: Array.isArray(body.deleted) ? body.deleted.filter((item): item is string => typeof item === 'string') : [],
      freedBytes: normalizeNumber(body.freedBytes),
      keptActive: Array.isArray(body.keptActive) ? body.keptActive.filter((item): item is string => typeof item === 'string') : [],
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not delete migration backups.')
  }
}

export async function saveStorageLocations(
  patch: { dataDir?: string | null; packsDir?: string | null },
  options?: ApiRequestOptions,
): Promise<SaveStorageLocationsResult> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/storage/locations'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
      signal: options?.signal,
    })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not update storage folders'))
    const body = (await response.json()) as Partial<SaveStorageLocationsResult>
    return {
      locationsFile: typeof body.locationsFile === 'string' ? body.locationsFile : '',
      dataDir: typeof body.dataDir === 'string' ? body.dataDir : null,
      packsDir: typeof body.packsDir === 'string' ? body.packsDir : null,
      restartRequired: body.restartRequired !== false,
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not update storage folders.')
  }
}

export async function pickDesktopFolder(title?: string): Promise<string | null> {
  try {
    const bridge = (window as unknown as {
      minnexDesktop?: { pickFolder?: (opts?: { title?: string }) => Promise<{ path?: string | null; canceled?: boolean } | string | null> }
    }).minnexDesktop
    if (!bridge || typeof bridge.pickFolder !== 'function') return null
    const result = await bridge.pickFolder(title ? { title } : undefined)
    if (typeof result === 'string' && result.trim()) return result.trim()
    if (result && typeof result === 'object' && !result.canceled && typeof result.path === 'string' && result.path.trim()) {
      return result.path.trim()
    }
    return null
  } catch {
    return null
  }
}

export async function fetchAboutInfo(options?: ApiRequestOptions): Promise<AboutInfo> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/about'), { cache: 'no-store', signal: options?.signal })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not load application details'))
    const body = (await response.json()) as Partial<AboutInfo>
    return {
      name: typeof body.name === 'string' && body.name.trim().length > 0 ? body.name : 'Minnex Study',
      version: typeof body.version === 'string' && body.version.trim().length > 0 ? body.version : '0.9.2',
      license: typeof body.license === 'string' && body.license.trim().length > 0 ? body.license : 'AGPL-3.0-or-later',
      notices: typeof body.notices === 'string' ? body.notices : '',
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not load application details.')
  }
}

export async function fetchPreferences(options?: ApiRequestOptions): Promise<PreferencesResponse> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/preferences'), { cache: 'no-store', signal: options?.signal })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not load preferences'))
    const body = (await response.json()) as { values?: Record<string, unknown> }
    const raw: Record<string, string> = {}
    for (const [key, value] of Object.entries(body.values ?? {})) {
      if (typeof value === 'string') raw[key] = value
    }
    const cacheUpdate: Record<string, string | null> = { ...raw }
    for (const key of STUDY_PREFERENCE_KEYS) {
      if (!(key in raw)) cacheUpdate[key] = null
    }
    syncPreferenceValues(cacheUpdate)
    const parsed = parseStudyPreferences(raw)
    if (parsed.setupCompleted) writeSetupCompletedFastPath(true)
    return { preferences: parsed, raw }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not load preferences.')
  }
}

export async function savePreferences(
  patch: StudyPreferencesPatch,
  options?: ApiRequestOptions,
): Promise<StudyPreferences> {
  const fetcher = resolveFetch(options)
  const values = serializePreferencesPatch(patch)
  const previousValues: Record<string, string | null> = {}
  for (const key of Object.keys(values)) {
    previousValues[key] = preferences.getItem(key)
  }
  syncPreferenceValues(values)
  if (patch.setupCompleted !== undefined) writeSetupCompletedFastPath(patch.setupCompleted)
  try {
    const response = await fetcher(apiUrl('/api/preferences'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values }),
      signal: options?.signal,
    })
    if (!response.ok) throw new Error(await readErrorMessage(response, 'Could not save preferences'))
    const body = (await response.json()) as { values?: Record<string, unknown> }
    const responseStrings: Record<string, string> = {}
    for (const [key, value] of Object.entries(body.values ?? values)) {
      if (typeof value === 'string') responseStrings[key] = value
    }
    const merged = { ...values, ...responseStrings }
    syncPreferenceValues(merged)
    const parsed = parseStudyPreferences(merged)
    if (parsed.setupCompleted) writeSetupCompletedFastPath(true)
    return parsed
  } catch (error) {
    syncPreferenceValues(previousValues)
    if (patch.setupCompleted !== undefined) {
      writeSetupCompletedFastPath(previousValues.setupCompleted === 'true')
    }
    throw friendlyNetworkError(error, 'Could not save preferences.')
  }
}

// --- first-run setup helpers ------------------------------------------------------------

export interface StarterCollectionSummary {
  definition: StarterCollectionDefinition
  entries: readonly ResourceEntry[]
  downloadBytes: number
  diskBytes: number
  availableCount: number
  installedCount: number
}

function entryWorkId(entry: ResourceEntry): string | null {
  const work = entry.resource.work as unknown
  if (typeof work === 'string' && work.length > 0) return work
  if (work && typeof work === 'object' && 'id' in work && typeof (work as { id?: unknown }).id === 'string') {
    return (work as { id: string }).id
  }
  return null
}

export function starterCollectionWithTerrainTier(
  definition: StarterCollectionDefinition,
  tier: TerrainReliefTier,
): StarterCollectionDefinition {
  const targetId = TERRAIN_RELIEF_TIER_IDS[tier]
  if (!definition.resourceIds.some((id) => id === TERRAIN_RELIEF_TIER_IDS.default || id === TERRAIN_RELIEF_TIER_IDS.low)) {
    return definition
  }
  return {
    ...definition,
    resourceIds: definition.resourceIds.map((id) => (
      id === TERRAIN_RELIEF_TIER_IDS.default || id === TERRAIN_RELIEF_TIER_IDS.low ? targetId : id
    )),
  }
}

export function applyStarterAtlasOptions(
  definition: StarterCollectionDefinition,
  options: StarterAtlasOptions,
): StarterCollectionDefinition {
  if (definition.id !== 'reader-and-atlas') return definition
  const baseIds = options.scope === 'core'
    ? [...CORE_ATLAS_PACK_IDS, ...CORE_STARTER_BOOK_PACK_IDS]
    : definition.resourceIds.filter(
        (id) =>
          id !== TERRAIN_RELIEF_TIER_IDS.default
          && id !== TERRAIN_RELIEF_TIER_IDS.low
          && id !== SETTLEMENT_ART_RESOURCE_ID,
      )
  const extras: string[] = []
  if (options.terrainTier === 'default') extras.push(TERRAIN_RELIEF_TIER_IDS.default)
  else if (options.terrainTier === 'low') extras.push(TERRAIN_RELIEF_TIER_IDS.low)
  if (options.includeSettlementArt) extras.push(SETTLEMENT_ART_RESOURCE_ID)
  return {
    ...definition,
    resourceIds: [...baseIds, ...extras],
  }
}

export function summarizeStarterCollection(
  definition: StarterCollectionDefinition,
  catalogEntries: readonly ResourceEntry[],
): StarterCollectionSummary {
  const byId = new Map(catalogEntries.map((entry) => [entry.resource.id, entry]))
  const entries: ResourceEntry[] = []
  const includedIds = new Set<string>()
  const countedWorks = new Set<string>()
  let downloadBytes = 0
  let diskBytes = 0
  let availableCount = 0
  let installedCount = 0
  for (const id of definition.resourceIds) {
    if (includedIds.has(id)) continue
    const entry = byId.get(id)
    if (!entry) continue
    entries.push(entry)
    includedIds.add(entry.resource.id)
    downloadBytes += entry.resource.estimatedDownloadBytes ?? 0
    diskBytes += entry.resource.requiredDiskBytes ?? entry.resource.estimatedDownloadBytes ?? 0
    if ((entry.state.status === 'installed' || entry.state.status === 'update-available') && entry.state.activeVersion !== null) {
      installedCount += 1
    } else {
      availableCount += 1
    }
  }
  // Account honestly for auto-fetched companion evidence packs (e.g. bible-evidence or
  // odyssey-annotations) when a collection includes a book without listing its companion.
  for (const entry of entries) {
    const workId = entry.resource.kind === 'corpus' ? entryWorkId(entry) : null
    if (workId && !countedWorks.has(workId)) {
      countedWorks.add(workId)
      for (const candidate of catalogEntries) {
        if (
          candidate.resource.kind === 'evidence'
          && candidate.resource.delivery === 'download'
          && entryWorkId(candidate) === workId
          && !includedIds.has(candidate.resource.id)
        ) {
          includedIds.add(candidate.resource.id)
          downloadBytes += candidate.resource.estimatedDownloadBytes ?? 0
          diskBytes += candidate.resource.requiredDiskBytes ?? candidate.resource.estimatedDownloadBytes ?? 0
        }
      }
    }
  }
  return { definition, entries, downloadBytes, diskBytes, availableCount, installedCount }
}

export function countOfflineResources(entries: readonly ResourceEntry[]): number {
  return entries.filter(
    (entry) =>
      entry.resource.delivery === 'download' &&
      (entry.state.activeVersion !== null || OFFLINE_PRESENT_STATUSES.has(entry.state.status)),
  ).length
}

export function shouldAutoOpenSetup(input: {
  hadExplicitHash: boolean
  fastPathCompleted: boolean
  serverSetupCompleted: boolean
  entries: readonly ResourceEntry[]
  libraryProblem: string | null
}): boolean {
  if (input.hadExplicitHash) return false
  if (input.fastPathCompleted || input.serverSetupCompleted) return false
  if (input.libraryProblem) return false
  return countOfflineResources(input.entries) === 0
}

// --- live rail activity derivation ------------------------------------------------------

export interface RailActivityOptions {
  trackedIds: ReadonlySet<string>
  onOpenLibrary: (resourceId?: string) => void
  onRetryFailed?: (resourceIds: readonly string[]) => void
}

function isResourceActive(entry: ResourceEntry): boolean {
  if (entry.resource.delivery !== 'download') return false
  return (
    ACTIVE_DOWNLOAD_STATUSES.has(entry.state.status) ||
    ACTIVE_PREPARE_STATUSES.has(entry.state.status) ||
    entry.state.updateComparison?.staging === true
  )
}

function isResourceReady(entry: ResourceEntry): boolean {
  return (
    (entry.state.status === 'installed' || entry.state.status === 'update-available') &&
    entry.state.activeVersion !== null
  )
}

const FRIENDLY_PACK_SUBJECTS: Readonly<Record<string, string>> = {
  'world-history-atlas': 'historical borders and realms',
  'world-atlas-index': 'pre-built offline map index',
  'historical-map': 'coastlines and ancient places',
  'world-landmarks': 'worldwide landmarks',
  'world-settlements': 'cities and capitals through time',
  'wikidata-realms': 'realm names and dates',
  lineage: 'rulers and lineages',
  'world-terrain-relief': 'shaded mountain relief',
  'world-terrain-relief-low': 'compact mountain relief',
  'world-settlement-art': 'city and settlement art',
  'ohm-offline': 'offline OpenHistoricalMap tiles',
  'ohm-boundaries': 'OpenHistoricalMap dated borders',
}

export function activeStepSubtitleFor(entry: ResourceEntry): string {
  const subject = FRIENDLY_PACK_SUBJECTS[entry.resource.id] ?? entry.resource.title
  if (entry.state.updateComparison?.staging) return `Updating ${subject}\u2026`
  switch (entry.state.status) {
    case 'verifying':
      return `Verifying ${subject}\u2026`
    case 'activating':
      return `Preparing ${subject}\u2026`
    case 'indexing':
      return `Indexing ${subject}\u2026`
    case 'queued':
      return `Queued ${subject}\u2026`
    default:
      return `Downloading ${subject}\u2026`
  }
}

export interface AtlasHeroProgress {
  heading: string
  description: string
  summary: string
  stepSubtitle: string
  percent: number | null
  primaryResourceId: string
  batchMode: boolean
}

export function deriveAtlasHeroProgress(
  entries: readonly ResourceEntry[],
  rail: RailActivity | null,
  worldStatus?: { status?: string; waitingForBatch?: boolean; message?: string; progress?: { stage?: string; message?: string } | null } | null,
): AtlasHeroProgress | null {
  const activeEntries = entries.filter(isResourceActive)
  const worldAtlasEntry = entries.find((entry) => entry.resource.id === 'world-history-atlas') ?? null
  const atlasPackInFlight = activeEntries.some((entry) =>
    entry.resource.kind === 'map' || entry.resource.id === 'world-history-atlas',
  )
  const railActive = rail?.state === 'active'
  const waitingForBatch = worldStatus?.status === 'preparing' && worldStatus.waitingForBatch === true

  if (railActive && rail?.batch && (atlasPackInFlight || waitingForBatch || (worldAtlasEntry && isResourceActive(worldAtlasEntry)))) {
    const { readyCount, totalCount, completedBytes, totalBytes, activeResourceId, activeStep, indexingOnly } = rail.batch
    const percent = typeof rail.progress === 'number' && Number.isFinite(rail.progress)
      ? Math.max(0, Math.min(100, Math.round(rail.progress * 100)))
      : null
    const batchMode = totalCount > 1
    let summary: string
    if (batchMode) {
      const packLabel = totalCount === 1 ? 'pack' : 'packs'
      const bytePart = totalBytes > 0 && !indexingOnly
        ? ` (${formatStorageBytes(completedBytes)} of ${formatStorageBytes(totalBytes)})`
        : ''
      const pctPart = percent !== null ? ` \u00b7 ${percent}%` : ''
      summary = `${readyCount} of ${totalCount} ${packLabel} ready${bytePart}${pctPart}`
    } else if (totalBytes > 0 && !indexingOnly) {
      summary = `${formatStorageBytes(completedBytes)} of ${formatStorageBytes(totalBytes)}${percent !== null ? ` \u00b7 ${percent}%` : ''}`
    } else {
      summary = rail.summary ?? 'Preparing World history atlas\u2026'
    }
    return {
      heading: 'Setting up World History Atlas',
      description: 'Downloading borders, coastlines, places, and rulers for offline use.',
      summary,
      stepSubtitle: activeStep ?? rail.detail ?? 'Preparing offline packs\u2026',
      percent,
      primaryResourceId: activeResourceId ?? 'world-history-atlas',
      batchMode,
    }
  }

  if (activeEntries.length > 0 && (atlasPackInFlight || waitingForBatch)) {
    const derived = deriveRailActivity(entries, {
      trackedIds: new Set(activeEntries.map((entry) => entry.resource.id)),
      onOpenLibrary: () => undefined,
    })
    if (derived?.batch) {
      return deriveAtlasHeroProgress(entries, derived, worldStatus)
    }
  }

  if (worldStatus?.status === 'preparing') {
    const unpacking = /unpack|pre-built/iu.test(worldStatus.message ?? '')
      || /unpack|pre-built/iu.test(worldStatus.progress?.message ?? '')
    return {
      heading: unpacking ? 'Opening World History Atlas' : (worldStatus.message || 'Preparing World History Atlas'),
      description: unpacking
        ? 'Activating the pre-built offline map index. The map opens automatically in a moment.'
        : 'Building the offline map index. The map opens automatically when ready.',
      summary: unpacking ? 'Unpacking pre-built map index' : (worldStatus.progress?.message ?? 'Preparing offline map index'),
      stepSubtitle: unpacking ? 'Ready in about a second\u2026' : 'This only runs once for custom pack combinations.',
      percent: null,
      primaryResourceId: 'world-history-atlas',
      batchMode: false,
    }
  }

  return null
}

function stageLabelFor(entry: ResourceEntry): string {
  if (entry.state.updateComparison?.staging) return 'Updating'
  switch (entry.state.status) {
    case 'downloading': {
      const done = entry.state.progress?.completedBytes ?? null
      const total = entry.state.progress?.totalBytes ?? entry.resource.estimatedDownloadBytes
      if (done !== null && total !== null && total > 0) {
        return `${Math.min(100, Math.round((done / total) * 100))}%`
      }
      return 'Downloading'
    }
    case 'queued':
      return 'Queued'
    case 'verifying':
      return 'Verifying'
    case 'activating':
      return 'Activating'
    case 'indexing':
      return 'Indexing'
    default:
      return ''
  }
}

export function deriveRailActivity(
  entries: readonly ResourceEntry[],
  options: RailActivityOptions,
): RailActivity | null {
  const activeEntries = entries.filter(isResourceActive)
  if (activeEntries.length > 0) {
    const batchEntries = entries.filter(
      (entry) => entry.resource.delivery === 'download' && (options.trackedIds.has(entry.resource.id) || isResourceActive(entry)),
    )
    const totalCount = Math.max(batchEntries.length, activeEntries.length)
    const readyCount = batchEntries.filter(isResourceReady).length
    const downloadingEntries = activeEntries.filter(
      (entry) => ACTIVE_DOWNLOAD_STATUSES.has(entry.state.status) || entry.state.updateComparison?.staging === true,
    )
    const indexingEntries = activeEntries.filter((entry) => entry.state.status === 'indexing')
    const indexingOnly = downloadingEntries.length === 0

    let completedBytes = 0
    let totalBytes = 0
    for (const entry of batchEntries) {
      const estimated = entry.resource.estimatedDownloadBytes ?? 0
      if (isResourceReady(entry) || ACTIVE_PREPARE_STATUSES.has(entry.state.status)) {
        const size = entry.state.progress?.totalBytes ?? estimated
        totalBytes += size
        completedBytes += size
      } else if (ACTIVE_DOWNLOAD_STATUSES.has(entry.state.status) || entry.state.updateComparison?.staging === true) {
        const itemTotal = entry.state.progress?.totalBytes ?? estimated
        const itemDone = entry.state.progress?.completedBytes ?? 0
        totalBytes += itemTotal
        completedBytes += itemTotal > 0 ? Math.min(itemDone, itemTotal) : itemDone
      }
    }

    const primary =
      downloadingEntries.find((entry) => entry.state.status === 'downloading') ??
      indexingEntries[0] ??
      activeEntries[0]

    const title = indexingOnly
      ? indexingEntries.length > 0
        ? 'Building offline index'
        : 'Preparing library'
      : 'Downloading'

    let progress: number | null
    if (indexingOnly && totalCount === 1) {
      progress = null
    } else if (totalBytes > 0 && !indexingOnly) {
      progress = Math.max(0, Math.min(1, completedBytes / totalBytes))
    } else if (totalCount > 1) {
      progress = Math.max(0, Math.min(1, readyCount / totalCount))
    } else {
      progress = null
    }

    let summary: string
    if (totalCount > 1) {
      summary =
        totalBytes > 0 && !indexingOnly
          ? `${readyCount} of ${totalCount} ready (${formatStorageBytes(completedBytes)} of ${formatStorageBytes(totalBytes)})`
          : `${readyCount} of ${totalCount} ready`
    } else if (indexingOnly) {
      summary = indexingEntries.length > 0 ? 'Preparing offline search & maps\u2026' : 'Verifying downloaded files\u2026'
    } else if (totalBytes > 0) {
      summary = `${formatStorageBytes(completedBytes)} of ${formatStorageBytes(totalBytes)}`
    } else {
      summary = 'Starting download\u2026'
    }

    const stage = primary ? stageLabelFor(primary) : ''
    const detail = primary
      ? totalCount > 1 && stage
        ? `${primary.resource.title} \u00b7 ${stage}`
        : primary.resource.title
      : undefined
    const activeStep = primary ? activeStepSubtitleFor(primary) : undefined

    return {
      state: 'active',
      title,
      summary,
      detail,
      progress,
      batch: {
        readyCount,
        totalCount,
        completedBytes,
        totalBytes,
        activeResourceId: primary?.resource.id,
        activeTitle: primary?.resource.title,
        activeStep,
        indexingOnly,
      },
      onOpen: () => options.onOpenLibrary(primary?.resource.id),
    }
  }

  // Only surface a failed card for downloads initiated/tracked during this session.
  const failedEntries = entries.filter(
    (entry) =>
      entry.resource.delivery === 'download' &&
      options.trackedIds.has(entry.resource.id) &&
      entry.state.status === 'error',
  )
  if (failedEntries.length === 0) return null

  const first = failedEntries[0]
  const failedIds = failedEntries.map((entry) => entry.resource.id)
  return {
    state: 'failed',
    title: 'Download interrupted',
    summary:
      failedEntries.length === 1
        ? first.resource.title
        : `${failedEntries.length} downloads need attention`,
    detail: first.state.failure?.message || 'Check Library to retry.',
    onOpen: () => options.onOpenLibrary(first.resource.id),
    action: options.onRetryFailed
      ? {
          label: 'Retry',
          onAct: () => options.onRetryFailed?.(failedIds),
        }
      : undefined,
  }
}
