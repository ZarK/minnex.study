// Typed client and pure helpers for Minnex Node pairing, sharing settings, and paired
// devices (/api/network/*). Every request routes through apiUrl(...) so Study works
// identically at root ("/") and behind the Minnex Node gateway ("/study/").

import { apiUrl } from './api-url.ts'

export interface NetworkRequestOptions {
  signal?: AbortSignal
  fetch?: typeof globalThis.fetch
}

export interface PairingAddressOption {
  address: string
  kind: string
  label: string
  isTailscale: boolean
  gatewayUrl: string
  pairUrl: string
  studyPairUrl: string
  qrSvg: string
}

export interface PairingSession {
  inviteId: string | null
  windowId: string | null
  usageMode: 'single_use' | 'multi_device_window'
  code: string
  formattedCode: string
  expiresAt: string
  remainingAttempts: number | null
  gatewayUrl: string
  pairUrl: string
  studyPairUrl: string
  qrSvg: string
  computerName: string | null
  tlsMode: string | null
  trustedByDefault: boolean
  requireHttps: boolean
  addresses: readonly PairingAddressOption[]
}

export interface PairedDevice {
  id: string
  label: string
  kind: string
  createdAt: string | null
  lastActiveAt: string | null
}

export interface NetworkStatus {
  available: boolean
  remoteViewer: boolean
  viaGateway: boolean
  computerName: string
  enabled: boolean
  allowEdits: boolean
  shareGeneration: number
  gatewayUrl: string | null
  tlsMode: string
  tlsProtocol: string | null
  tlsKeyExchangeGroup: string | null
  postQuantumTlsActive: boolean
  pairingProtocol: string | null
  trustedByDefault: boolean
  tailscaleEnabled: boolean
  tailscaleOnly: boolean
  tailscaleAvailable: boolean
  requireHttps: boolean
  activePairing: PairingSession | null
  addresses: readonly PairingAddressOption[]
  devices: readonly PairedDevice[]
  reason: string | null
}

export interface NetworkSettingsPatch {
  enabled?: boolean
  allowEdits?: boolean
  tailscaleEnabled?: boolean
  tailscaleOnly?: boolean
  computerName?: string
  port?: number | null
  bindAddress?: string | null
}

export class NetworkApiError extends Error {
  readonly status?: number
  readonly code?: string

  constructor(message: string, options?: { status?: number; code?: string }) {
    super(message)
    this.name = 'NetworkApiError'
    this.status = options?.status
    this.code = options?.code
  }
}

// --- pure helpers -----------------------------------------------------------------------

const SECRET_QUERY_PARAMS = new Set(['code', 'token', 'secret', 'pairingcode', 'pairing_code'])

export function appendStudyAppParam(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) return ''
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return ''
  }
  if (parsed.protocol !== 'https:') return ''

  const existingHash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash
  const hashParams = new URLSearchParams(existingHash)
  let relocatedCode: string | null = null
  const keysToDelete: string[] = []
  for (const [key, value] of parsed.searchParams.entries()) {
    const lower = key.toLowerCase()
    if (SECRET_QUERY_PARAMS.has(lower)) {
      if (lower === 'code' && !relocatedCode && value.trim()) {
        relocatedCode = value.trim()
      }
      keysToDelete.push(key)
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key)
  }

  const preserved: Array<[string, string]> = []
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key === 'app') continue
    preserved.push([key, value])
  }
  parsed.search = ''
  parsed.searchParams.set('app', 'study')
  for (const [key, value] of preserved) {
    parsed.searchParams.append(key, value)
  }

  if (relocatedCode && !hashParams.get('code')) {
    hashParams.set('code', relocatedCode)
  }
  const nextHash = hashParams.toString()
  parsed.hash = nextHash ? `#${nextHash}` : ''
  return parsed.toString()
}

export function formatPairingCode(rawCode: string): string {
  const clean = String(rawCode ?? '').trim().toUpperCase()
  if (!clean) return ''
  if (clean.includes('-')) return clean
  const compact = clean.replace(/[^A-Z0-9]/g, '')
  if (compact.length === 8) return `${compact.slice(0, 4)}-${compact.slice(4)}`
  return clean
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0))
  const minutes = Math.floor(safe / 60)
  const remainder = safe % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function remainingPairingSeconds(expiresAt: string | null | undefined, nowMs = Date.now()): number {
  if (!expiresAt) return 0
  const parsed = Date.parse(expiresAt)
  if (Number.isNaN(parsed)) return 0
  return Math.max(0, Math.floor((parsed - nowMs) / 1000))
}

/**
 * Converts a trusted Minnex Node QR SVG string into a safe data URL for <img src=...>.
 * Rejects any markup containing scripts, event handlers, or non-SVG roots.
 */
export function toSafeSvgDataUrl(svg: string | null | undefined): string | null {
  if (typeof svg !== 'string') return null
  const trimmed = svg.trim()
  if (!trimmed) return null
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>$/i.test(trimmed)) return null
  if (/<script\b|<foreignObject\b|javascript:|<!entity\b|\bon[a-z]+\s*=/i.test(trimmed)) return null
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`
}

export function sortPairingAddresses(options: readonly PairingAddressOption[]): PairingAddressOption[] {
  const sorted = [...options].sort((a, b) => (a.isTailscale ? 1 : 0) - (b.isTailscale ? 1 : 0))
  const labelCounts = new Map<string, number>()
  for (const item of sorted) {
    labelCounts.set(item.label, (labelCounts.get(item.label) ?? 0) + 1)
  }
  return sorted.map((item) =>
    (labelCounts.get(item.label) ?? 0) > 1 && item.address
      ? { ...item, label: `${item.label} (${item.address})` }
      : item,
  )
}

export function hasTailscaleSupport(status: NetworkStatus): boolean {
  if (status.tailscaleAvailable || status.tailscaleEnabled || status.tailscaleOnly) return true
  if (status.tlsMode.toLowerCase() === 'tailscale') return true
  if (status.addresses.some((item) => item.isTailscale)) return true
  if (status.activePairing?.addresses.some((item) => item.isTailscale)) return true
  return false
}

export function deviceKindLabel(kind: string): string {
  switch (kind.toLowerCase()) {
    case 'desktop':
      return 'Desktop app'
    case 'mobile-browser':
      return 'Mobile browser'
    case 'browser':
      return 'Web browser'
    case 'node':
      return 'Minnex Node'
    default:
      return 'Paired device'
  }
}

export function formatDeviceTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Unknown'
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))
  } catch {
    return iso.slice(0, 16).replace('T', ' ')
  }
}

/**
 * Formats a concise, factual transport and pairing security summary from Minnex Node's
 * `/v1/network/status` fields (for example `TLS 1.3 (X25519MLKEM768), Pairing v2 (SPAKE2 + ML-KEM-768)`).
 */
export function formatTransportSecurityLine(status: Pick<
  NetworkStatus,
  'tlsProtocol' | 'tlsKeyExchangeGroup' | 'postQuantumTlsActive' | 'pairingProtocol'
>): string | null {
  const parts: string[] = []
  if (status.tlsProtocol) {
    const tlsLabel = status.tlsProtocol.replace(/^TLSv/i, 'TLS ')
    parts.push(status.tlsKeyExchangeGroup ? `${tlsLabel} (${status.tlsKeyExchangeGroup})` : tlsLabel)
  } else if (status.tlsKeyExchangeGroup) {
    parts.push(`TLS 1.3 (${status.tlsKeyExchangeGroup})`)
  }

  if (status.pairingProtocol === 'minnex-pair-v2') {
    parts.push('Pairing v2 (SPAKE2 + ML-KEM-768)')
  } else if (status.pairingProtocol === 'minnex-pair-v1') {
    parts.push('Pairing v1 (SPAKE2)')
  } else if (status.pairingProtocol) {
    parts.push(`Pairing ${status.pairingProtocol}`)
  }

  return parts.length > 0 ? parts.join(', ') : null
}

// --- normalizers ------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function normalizeAddressOption(raw: unknown, fallbackPairUrl = '', fallbackGatewayUrl = '', fallbackQrSvg = ''): PairingAddressOption | null {
  if (!isRecord(raw)) return null
  const address = readString(raw.address).trim()
  const kind = readString(raw.kind).trim()
  const isTailscale =
    raw.isTailscale === true ||
    kind.toLowerCase() === 'tailscale' ||
    kind.toLowerCase() === 'vpn' ||
    address.toLowerCase().endsWith('.ts.net')
  const rawLabel = readString(raw.label).trim()
  const label = rawLabel || (isTailscale ? 'Tailscale' : 'Local Wi-Fi')
  const rawGatewayUrl = readString(raw.gatewayUrl, fallbackGatewayUrl).trim()
  const gatewayUrl = rawGatewayUrl.toLowerCase().startsWith('https://') ? rawGatewayUrl : ''
  const rawPairUrl = readString(raw.pairUrl || raw.pairingUrl, fallbackPairUrl).trim()
  const explicitStudyUrl = readString(raw.studyPairUrl).trim()
  const studyPairUrl = appendStudyAppParam(explicitStudyUrl) || appendStudyAppParam(rawPairUrl)
  const pairUrl = studyPairUrl || appendStudyAppParam(rawPairUrl)
  const qrSvg = readString(raw.qrSvg, fallbackQrSvg)
  if (!address && !pairUrl && !gatewayUrl) return null
  return {
    address,
    kind: kind || (isTailscale ? 'tailscale' : 'lan'),
    label,
    isTailscale,
    gatewayUrl,
    pairUrl,
    studyPairUrl,
    qrSvg,
  }
}

export function normalizePairingSession(raw: unknown): PairingSession | null {
  if (!isRecord(raw)) return null
  if ('active' in raw && raw.active === false) return null
  const source = isRecord(raw.session) ? raw.session : raw
  const code = readString(source.code).trim()
  const expiresAt = readString(source.expiresAt).trim()
  if (!code || !expiresAt) return null
  const rawGatewayUrl = readString(source.gatewayUrl).trim()
  const gatewayUrl = rawGatewayUrl.toLowerCase().startsWith('https://') ? rawGatewayUrl : ''
  const rawPairUrl = readString(source.pairUrl || source.pairingUrl).trim()
  const explicitStudyUrl = readString(source.studyPairUrl).trim()
  const studyPairUrl = appendStudyAppParam(explicitStudyUrl) || appendStudyAppParam(rawPairUrl)
  const pairUrl = studyPairUrl || appendStudyAppParam(rawPairUrl)
  const qrSvg = readString(source.qrSvg)
  const rawAddresses = Array.isArray(source.addresses)
    ? source.addresses
    : Array.isArray(raw.addresses)
      ? raw.addresses
      : []
  const addresses = sortPairingAddresses(
    rawAddresses
      .map((item) => normalizeAddressOption(item, pairUrl, gatewayUrl, qrSvg))
      .filter((item): item is PairingAddressOption => item !== null),
  )
  const usageMode = source.usageMode === 'multi_device_window' ? 'multi_device_window' : 'single_use'
  return {
    inviteId: readOptionalString(source.inviteId) ?? readOptionalString(source.windowId),
    windowId: readOptionalString(source.windowId),
    usageMode,
    code,
    formattedCode: readOptionalString(source.formattedCode) ?? formatPairingCode(code),
    expiresAt,
    remainingAttempts: typeof source.remainingAttempts === 'number' && Number.isFinite(source.remainingAttempts)
      ? source.remainingAttempts
      : null,
    gatewayUrl,
    pairUrl,
    studyPairUrl,
    qrSvg,
    computerName: readOptionalString(source.computerName),
    tlsMode: readOptionalString(source.tlsMode),
    trustedByDefault: source.trustedByDefault === true,
    requireHttps: true,
    addresses,
  }
}

export function normalizePairedDevice(raw: unknown): PairedDevice | null {
  if (!isRecord(raw)) return null
  const id = readString(raw.id).trim()
  if (!id) return null
  const label = readOptionalString(raw.label) ?? readOptionalString(raw.name) ?? 'Paired device'
  const kind = readOptionalString(raw.kind) ?? 'browser'
  const createdAt = readOptionalString(raw.createdAt) ?? readOptionalString(raw.pairedAt)
  const lastActiveAt = readOptionalString(raw.lastActiveAt)
  return { id, label, kind, createdAt, lastActiveAt }
}

export function normalizeNetworkStatus(raw: unknown): NetworkStatus {
  const source = isRecord(raw) ? raw : {}
  const activePairing = normalizePairingSession(source.activePairing)
  const rawAddresses = Array.isArray(source.addresses) ? source.addresses : []
  const addresses = sortPairingAddresses(
    rawAddresses
      .map((item) => normalizeAddressOption(item))
      .filter((item): item is PairingAddressOption => item !== null),
  )
  const rawDevices = Array.isArray(source.devices)
    ? source.devices
    : Array.isArray(source.pairedDevices)
      ? source.pairedDevices
      : []
  const devices = rawDevices
    .map(normalizePairedDevice)
    .filter((item): item is PairedDevice => item !== null)

  const tlsMode = readString(source.tlsMode, 'inactive')
  const tailscaleEnabled = source.tailscaleEnabled === true
  const tailscaleOnly = source.tailscaleOnly === true
  const tailscaleAvailable =
    source.tailscaleAvailable === true ||
    tailscaleEnabled ||
    tailscaleOnly ||
    tlsMode.toLowerCase() === 'tailscale' ||
    addresses.some((item) => item.isTailscale) ||
    Boolean(activePairing?.addresses.some((item) => item.isTailscale))

  const shareGeneration = typeof source.shareGeneration === 'number' && Number.isInteger(source.shareGeneration) && source.shareGeneration >= 1
    ? source.shareGeneration
    : 1

  return {
    available: source.available === true,
    remoteViewer: source.remoteViewer === true,
    viaGateway: source.viaGateway === true,
    computerName: readString(source.computerName).trim(),
    enabled: source.enabled === true || source.allowNetworkAccess === true,
    allowEdits: source.allowEdits === true,
    shareGeneration,
    gatewayUrl: readOptionalString(source.gatewayUrl),
    tlsMode,
    tlsProtocol: readOptionalString(source.tlsProtocol),
    tlsKeyExchangeGroup: readOptionalString(source.tlsKeyExchangeGroup),
    postQuantumTlsActive: source.postQuantumTlsActive === true,
    pairingProtocol: readOptionalString(source.pairingProtocol),
    trustedByDefault: source.trustedByDefault === true,
    tailscaleEnabled,
    tailscaleOnly,
    tailscaleAvailable,
    requireHttps: true,
    activePairing,
    addresses,
    devices,
    reason: readOptionalString(source.reason),
  }
}

// --- fetch helpers ----------------------------------------------------------------------

function resolveFetch(options?: NetworkRequestOptions): typeof globalThis.fetch {
  const fn = options?.fetch ?? globalThis.fetch
  if (typeof fn !== 'function') throw new NetworkApiError('Network requests are not available in this environment.')
  return fn
}

async function readApiError(response: Response, fallback: string): Promise<NetworkApiError> {
  try {
    const body = (await response.json()) as { error?: { message?: string; code?: string }; message?: string; code?: string }
    const message = body?.error?.message ?? body?.message
    const code = body?.error?.code ?? body?.code
    if (typeof message === 'string' && message.trim().length > 0) {
      return new NetworkApiError(message.trim(), { status: response.status, code })
    }
    return new NetworkApiError(`${fallback} (HTTP ${response.status}).`, { status: response.status, code })
  } catch {
    return new NetworkApiError(`${fallback} (HTTP ${response.status}).`, { status: response.status })
  }
}

function friendlyNetworkError(error: unknown, fallback: string): Error {
  if (error instanceof NetworkApiError) return error
  if (error instanceof DOMException && error.name === 'AbortError') return error
  if (error instanceof Error && error.name === 'AbortError') return error
  if (error instanceof TypeError) {
    return new NetworkApiError('Could not reach Minnex Study right now. Check that the local server is running.')
  }
  return error instanceof Error ? error : new NetworkApiError(fallback)
}

export async function fetchNetworkStatus(options?: NetworkRequestOptions): Promise<NetworkStatus> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/network/status'), {
      cache: 'no-store',
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not load sharing status')
    const body: unknown = await response.json()
    return normalizeNetworkStatus(body)
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not load sharing status.')
  }
}

export async function updateNetworkSettings(
  patch: NetworkSettingsPatch,
  options?: NetworkRequestOptions,
): Promise<NetworkStatus> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/network/settings'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not update sharing settings')
    const body: unknown = await response.json()
    return normalizeNetworkStatus(body)
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not update sharing settings.')
  }
}

export async function updateComputerName(
  computerName: string,
  options?: NetworkRequestOptions,
): Promise<{ computerName: string }> {
  const trimmed = computerName.trim()
  if (!trimmed) throw new NetworkApiError('Enter a computer name.')
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/network/computer-name'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ computerName: trimmed }),
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not save computer name')
    const body = (await response.json()) as { computerName?: unknown }
    return {
      computerName: readOptionalString(body?.computerName) ?? trimmed,
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not save computer name.')
  }
}

export async function createPairingSession(
  input?: { ttlSeconds?: number; usageMode?: 'single_use' | 'multi_device_window'; allowEdits?: boolean },
  options?: NetworkRequestOptions,
): Promise<PairingSession> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/network/pair'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input ?? {}),
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not create pairing code')
    const body: unknown = await response.json()
    const session = normalizePairingSession(body)
    if (!session) throw new NetworkApiError('Received an incomplete pairing response from Minnex Node.')
    return session
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not create pairing code.')
  }
}

export async function closePairingInvite(
  inviteId: string,
  options?: NetworkRequestOptions,
): Promise<{ active: boolean }> {
  const trimmed = inviteId.trim()
  if (!trimmed) throw new NetworkApiError('Invalid pairing invite id.')
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl(`/api/network/pair/${encodeURIComponent(trimmed)}/close`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not close pairing invite')
    const body = (await response.json()) as { active?: unknown }
    return { active: body?.active === true }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not close pairing invite.')
  }
}

export async function closePairingSession(options?: NetworkRequestOptions): Promise<{ active: boolean }> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl('/api/network/pair'), {
      method: 'DELETE',
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not close pairing window')
    const body = (await response.json()) as { active?: unknown }
    return { active: body?.active === true }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not close pairing window.')
  }
}

export async function renamePairedDevice(
  deviceId: string,
  label: string,
  options?: NetworkRequestOptions,
): Promise<PairedDevice> {
  const trimmed = label.trim()
  if (!trimmed) throw new NetworkApiError('Enter a device name.')
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl(`/api/network/devices/${encodeURIComponent(deviceId)}`), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: trimmed }),
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not rename device')
    const body: unknown = await response.json()
    const device = normalizePairedDevice(body)
    if (device) return device
    return { id: deviceId, label: trimmed, kind: 'browser', createdAt: null, lastActiveAt: null }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not rename device.')
  }
}

export async function revokePairedDevice(
  deviceId: string,
  options?: NetworkRequestOptions,
): Promise<{ revoked: boolean; id: string }> {
  const fetcher = resolveFetch(options)
  try {
    const response = await fetcher(apiUrl(`/api/network/devices/${encodeURIComponent(deviceId)}`), {
      method: 'DELETE',
      signal: options?.signal,
    })
    if (!response.ok) throw await readApiError(response, 'Could not revoke device access')
    const body = (await response.json()) as { revoked?: unknown; id?: unknown }
    return {
      revoked: body?.revoked !== false,
      id: readOptionalString(body?.id) ?? deviceId,
    }
  } catch (error) {
    throw friendlyNetworkError(error, 'Could not revoke device access.')
  }
}
