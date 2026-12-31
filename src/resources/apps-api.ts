// Typed client and pure helpers for installed Minnex app discovery and cross-app handoff
// (/api/apps, /api/apps/:id/open). Every fetch uses apiUrl(...) so Study works identically
// at root ("/") and behind the Minnex Node gateway ("/study/").

import { apiUrl } from './api-url.ts'

const APP_ID_PATTERN = /^[a-z][a-z0-9]*$/
const CACHE_TTL_MS = 10_000

export interface AppsRequestOptions {
  signal?: AbortSignal
  fetch?: typeof globalThis.fetch
}

export interface InstalledMinnexApp {
  id: string
  name: string
  version: string | null
  running: boolean
  current: boolean
  gatewayPath: string
  canOpenLocally: boolean
}

export interface InstalledAppsResponse {
  currentApp: string
  viaGateway: boolean
  remoteViewer: boolean
  computerName: string | null
  apps: readonly InstalledMinnexApp[]
}

export interface OpenAppResult {
  url: string
}

export type AppSwitchAction =
  | { kind: 'current' }
  | { kind: 'navigate'; url: string }
  | { kind: 'open-local'; appId: string }
  | { kind: 'not-running'; message: string }

export class AppsApiError extends Error {
  readonly status?: number
  readonly code?: string

  constructor(message: string, options?: { status?: number; code?: string }) {
    super(message)
    this.name = 'AppsApiError'
    this.status = options?.status
    this.code = options?.code
  }
}

export const FALLBACK_STUDY_APPS_RESPONSE: InstalledAppsResponse = {
  currentApp: 'study',
  viaGateway: false,
  remoteViewer: false,
  computerName: null,
  apps: [
    {
      id: 'study',
      name: 'Minnex Study',
      version: null,
      running: true,
      current: true,
      gatewayPath: '/study/',
      canOpenLocally: true,
    },
  ],
}

// --- pure helpers -----------------------------------------------------------------------

export function isValidAppId(id: string): boolean {
  return APP_ID_PATTERN.test(id)
}

export function normalizeGatewayPath(path: string | null | undefined, appId: string): string {
  const trimmed = String(path ?? '').trim()
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !/^\/[a-z]+:/i.test(trimmed)) {
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
  }
  const safeId = isValidAppId(appId) ? appId : 'study'
  return `/${safeId}/`
}

export function resolveAppSwitchAction(
  app: InstalledMinnexApp,
  state: Pick<InstalledAppsResponse, 'currentApp' | 'viaGateway'>,
): AppSwitchAction {
  if (app.current || app.id === state.currentApp) {
    return { kind: 'current' }
  }
  if (state.viaGateway) {
    return { kind: 'navigate', url: normalizeGatewayPath(app.gatewayPath, app.id) }
  }
  if (app.running && app.canOpenLocally) {
    return { kind: 'open-local', appId: app.id }
  }
  return {
    kind: 'not-running',
    message: `${app.name} is installed on this computer, but isn\u2019t running right now.`,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function normalizeAppRecord(raw: unknown, currentApp: string): InstalledMinnexApp | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : ''
  if (!isValidAppId(id)) return null
  const fallbackName = `Minnex ${id.charAt(0).toUpperCase()}${id.slice(1)}`
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : fallbackName
  const version = typeof raw.version === 'string' && raw.version.trim().length > 0 ? raw.version.trim() : null
  const current = raw.current === true || id === currentApp
  const running = current || raw.running === true
  const gatewayPath = normalizeGatewayPath(typeof raw.gatewayPath === 'string' ? raw.gatewayPath : null, id)
  const canOpenLocally = typeof raw.canOpenLocally === 'boolean' ? raw.canOpenLocally : running && !current
  return {
    id,
    name,
    version,
    running,
    current,
    gatewayPath,
    canOpenLocally,
  }
}

export function normalizeInstalledAppsResponse(raw: unknown): InstalledAppsResponse {
  const source = isRecord(raw) ? raw : {}
  const currentApp =
    typeof source.currentApp === 'string' && isValidAppId(source.currentApp.trim())
      ? source.currentApp.trim()
      : 'study'
  const viaGateway = source.viaGateway === true
  const remoteViewer = source.remoteViewer === true
  const computerName =
    typeof source.computerName === 'string' && source.computerName.trim().length > 0
      ? source.computerName.trim()
      : null
  const rawApps = Array.isArray(source.apps) ? source.apps : []
  const apps = rawApps
    .map((item) => normalizeAppRecord(item, currentApp))
    .filter((item): item is InstalledMinnexApp => item !== null)
  if (!apps.some((app) => app.id === currentApp)) {
    apps.unshift({
      id: currentApp,
      name: currentApp === 'study' ? 'Minnex Study' : `Minnex ${currentApp.charAt(0).toUpperCase()}${currentApp.slice(1)}`,
      version: null,
      running: true,
      current: true,
      gatewayPath: `/${currentApp}/`,
      canOpenLocally: true,
    })
  }
  return { currentApp, viaGateway, remoteViewer, computerName, apps }
}

// --- brief in-memory cache --------------------------------------------------------------

let cachedApps: { data: InstalledAppsResponse; fetchedAt: number } | null = null

export function readCachedInstalledApps(nowMs = Date.now()): {
  data: InstalledAppsResponse
  fresh: boolean
} | null {
  if (!cachedApps) return null
  return {
    data: cachedApps.data,
    fresh: nowMs - cachedApps.fetchedAt < CACHE_TTL_MS,
  }
}

export function clearInstalledAppsCache(): void {
  cachedApps = null
}

// --- fetch helpers ----------------------------------------------------------------------

function resolveFetch(options?: AppsRequestOptions): typeof globalThis.fetch {
  const fn = options?.fetch ?? globalThis.fetch
  if (typeof fn !== 'function') throw new AppsApiError('Network requests are not available in this environment.')
  return fn
}

async function readApiError(response: Response, fallback: string): Promise<AppsApiError> {
  try {
    const body = (await response.json()) as { error?: { message?: string; code?: string }; message?: string; code?: string }
    const message = body?.error?.message ?? body?.message
    const code = body?.error?.code ?? body?.code
    if (typeof message === 'string' && message.trim().length > 0) {
      return new AppsApiError(message.trim(), { status: response.status, code })
    }
    return new AppsApiError(`${fallback} (HTTP ${response.status}).`, { status: response.status, code })
  } catch {
    return new AppsApiError(`${fallback} (HTTP ${response.status}).`, { status: response.status })
  }
}

function friendlyAppsError(error: unknown, fallback: string): Error {
  if (error instanceof AppsApiError) return error
  if (error instanceof DOMException && error.name === 'AbortError') return error
  if (error instanceof Error && error.name === 'AbortError') return error
  if (error instanceof TypeError) {
    return new AppsApiError('Could not reach Minnex Study right now.')
  }
  return error instanceof Error ? error : new AppsApiError(fallback)
}

function validateOpenUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new AppsApiError('App did not return a launch link.')
  }
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppsApiError('App returned an unsupported launch link.')
    }
    return parsed.toString()
  } catch (error) {
    if (error instanceof AppsApiError) throw error
    throw new AppsApiError('App returned an invalid launch link.')
  }
}

export async function fetchInstalledApps(options?: AppsRequestOptions): Promise<InstalledAppsResponse> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/apps'), {
      cache: 'no-store',
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not load installed Minnex apps')
    const body: unknown = await response.json()
    const normalized = normalizeInstalledAppsResponse(body)
    if (!options?.fetch) {
      cachedApps = { data: normalized, fetchedAt: Date.now() }
    }
    return normalized
  } catch (error) {
    throw friendlyAppsError(error, 'Could not load installed Minnex apps.')
  }
}

export async function openInstalledApp(
  appId: string,
  options?: AppsRequestOptions,
): Promise<OpenAppResult> {
  const cleanId = appId.trim().toLowerCase()
  if (!isValidAppId(cleanId)) {
    throw new AppsApiError('Invalid Minnex app identifier.')
  }
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl(`/api/apps/${encodeURIComponent(cleanId)}/open`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not open Minnex app')
    const body = (await response.json()) as { url?: unknown }
    return { url: validateOpenUrl(body?.url) }
  } catch (error) {
    throw friendlyAppsError(error, 'Could not open Minnex app.')
  }
}
