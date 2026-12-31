// Auto-discovery and OpenAI-compatible chat transport for local LLM runtimes:
// Minnex Node (<apps>/node.json socket/pipe or loopback token), Tensorfold (:8010),
// Ollama (:11434/v1), LM Studio (:1234/v1), and explicit loopback/LAN OpenAI-compatible URLs.

import { isIP } from 'node:net'

import { NodeNetworkService, sendNodeRequest } from '../node-network-service.mjs'
import { currentStudyPaths } from '../study-paths.mjs'

export const DEFAULT_LOCAL_PROVIDERS = Object.freeze([
  {
    id: 'tensorfold',
    provider: 'tensorfold',
    label: 'Tensorfold',
    url: 'http://127.0.0.1:8010/v1',
  },
  {
    id: 'ollama',
    provider: 'ollama',
    label: 'Ollama',
    url: 'http://127.0.0.1:11434/v1',
    ollamaTagsUrl: 'http://127.0.0.1:11434/api/tags',
  },
  {
    id: 'lm-studio',
    provider: 'lm-studio',
    label: 'LM Studio',
    url: 'http://127.0.0.1:1234/v1',
  },
])

const DEFAULT_RETRY_DELAYS_MS = Object.freeze([1_000, 2_500, 5_000])

function stripIpv6Brackets(hostname) {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function isLoopbackOrLanHost(rawHostname) {
  const host = stripIpv6Brackets(String(rawHostname ?? '').trim().toLowerCase())
  if (!host) return false
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const family = isIP(host)
  if (family === 4) {
    const [a, b] = host.split('.').map(Number)
    if (a === 127) return true
    if (a === 10) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    // Refuse 0.0.0.0, 169.254.* link-local metadata, and public IPv4.
    return false
  }
  if (family === 6) {
    return host === '::1' || host.startsWith('fc') || host.startsWith('fd')
  }
  return false
}

/**
 * Validates that a URL is an allowed local (loopback or RFC1918 LAN) OpenAI-compatible HTTP(S) endpoint.
 * Never permits embedded credentials or link-local metadata endpoints.
 */
export function isAllowedLocalLlmUrl(rawUrl, { allowRemote = false } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  if (!parsed.hostname) return false
  if (allowRemote) {
    const host = stripIpv6Brackets(parsed.hostname.toLowerCase())
    if (host.startsWith('169.254.') || host === '0.0.0.0') return false
    return true
  }
  return isLoopbackOrLanHost(parsed.hostname)
}

/**
 * Normalizes an OpenAI-compatible base URL so `<base>/models` and `<base>/chat/completions` work consistently.
 */
export function normalizeOpenAiBaseUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim().replace(/\/+$/u, '')
  if (!trimmed) throw new Error('LLM endpoint URL is empty.')
  const parsed = new URL(trimmed)
  let path = parsed.pathname.replace(/\/+$/u, '')
  path = path.replace(/\/chat\/completions$/iu, '').replace(/\/models$/iu, '')
  if (!/\/v1$/iu.test(path)) {
    path = `${path}/v1`
  }
  parsed.pathname = path
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString().replace(/\/+$/u, '')
}

function normalizeModelList(rawItems) {
  const seen = new Set()
  const models = []
  for (const item of rawItems ?? []) {
    const id = typeof item === 'string'
      ? item.trim()
      : (typeof item?.id === 'string'
          ? item.id.trim()
          : (typeof item?.name === 'string' ? item.name.trim() : ''))
    if (!id || seen.has(id)) continue
    seen.add(id)
    const label = typeof item?.label === 'string' && item.label.trim() ? item.label.trim() : id
    const ownedBy = typeof item?.owned_by === 'string' ? item.owned_by : (typeof item?.ownedBy === 'string' ? item.ownedBy : null)
    models.push({ id, label, ...(ownedBy ? { ownedBy } : {}) })
  }
  return models
}

/**
 * Discovers chat-capable local models exposed by a running Minnex Node via `<apps>/node.json`
 * (or `MINNEX_NODE_SOCKET`) without starting Node on demand.
 */
export async function discoverMinnexNodeBackends({
  appsDir = null,
  socketPath = null,
  timeoutMs = 1_500,
  env = process.env,
  isProcessAlive = undefined,
} = {}) {
  const resolvedAppsDir = appsDir ?? currentStudyPaths().apps
  const network = new NodeNetworkService({
    appsDir: resolvedAppsDir,
    socketPath,
    timeoutMs,
    env,
    ...(isProcessAlive ? { isProcessAlive } : {}),
  })
  const endpoint = await network.resolveEndpoint().catch(() => null)
  if (!endpoint) return []

  const headers = { 'Memex-App': 'study' }
  const [backendsRes, modelsRes] = await Promise.all([
    sendNodeRequest(endpoint, { method: 'GET', path: '/v1/backends', headers, timeoutMs }).catch(() => null),
    sendNodeRequest(endpoint, { method: 'GET', path: '/v1/models', headers, timeoutMs }).catch(() => null),
  ])

  const topModels = normalizeModelList(
    Array.isArray(modelsRes?.data?.data)
      ? modelsRes.data.data
      : (Array.isArray(modelsRes?.data?.items) ? modelsRes.data.items : []),
  )
  const rawBackends = Array.isArray(backendsRes?.data?.items)
    ? backendsRes.data.items
    : (Array.isArray(backendsRes?.data?.backends) ? backendsRes.data.backends : [])

  const discovered = []
  for (const item of rawBackends) {
    if (!item || typeof item !== 'object') continue
    const itemModels = normalizeModelList(item.models ?? topModels)
    const defaultModel = item.defaultModel ?? item.model ?? itemModels[0]?.id ?? topModels[0]?.id ?? null
    const idSlug = String(item.id ?? item.label ?? 'default').replace(/[^a-z0-9._-]+/giu, '-').toLowerCase()
    discovered.push({
      id: `minnex-node:${idSlug}`,
      provider: 'minnex-node',
      label: item.label ? `Minnex Node (${item.label})` : 'Minnex Node',
      transport: 'socket' in endpoint ? 'node-socket' : 'node-http',
      endpoint,
      url: typeof item.url === 'string' ? item.url : null,
      models: itemModels.length > 0 ? itemModels : topModels,
      defaultModel,
      available: true,
    })
  }

  if (discovered.length === 0 && (modelsRes?.status === 200 || backendsRes?.status === 200)) {
    discovered.push({
      id: 'minnex-node',
      provider: 'minnex-node',
      label: 'Minnex Node',
      transport: 'socket' in endpoint ? 'node-socket' : 'node-http',
      endpoint,
      url: null,
      models: topModels,
      defaultModel: topModels[0]?.id ?? null,
      available: true,
    })
  }

  return discovered
}

/**
 * Probes an OpenAI-compatible HTTP endpoint for available models.
 */
export async function probeOpenAiEndpoint(rawUrl, {
  id = 'custom-local',
  provider = 'openai-compatible',
  label = 'Local OpenAI server',
  ollamaTagsUrl = null,
  timeoutMs = 1_500,
  fetchImpl = fetch,
  allowRemote = false,
} = {}) {
  if (!isAllowedLocalLlmUrl(rawUrl, { allowRemote })) return null
  let baseUrl
  try {
    baseUrl = normalizeOpenAiBaseUrl(rawUrl)
  } catch {
    return null
  }

  const tryJson = async (targetUrl) => {
    const response = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    return response.json().catch(() => null)
  }

  let models = []
  let reachable = false
  try {
    const payload = await tryJson(`${baseUrl}/models`)
    if (payload && typeof payload === 'object') {
      reachable = true
      models = normalizeModelList(
        Array.isArray(payload.data)
          ? payload.data
          : (Array.isArray(payload.models) ? payload.models : []),
      )
    }
  } catch {
    // Try Ollama tags fallback below when configured.
  }

  if (!reachable && ollamaTagsUrl) {
    try {
      const tags = await tryJson(ollamaTagsUrl)
      if (tags && Array.isArray(tags.models)) {
        reachable = true
        models = normalizeModelList(tags.models.map((item) => ({ id: item.name ?? item.model, label: item.name ?? item.model })))
      }
    } catch {
      // Endpoint unreachable.
    }
  }

  if (!reachable) return null
  return {
    id,
    provider,
    label,
    transport: 'openai-http',
    url: baseUrl,
    models,
    defaultModel: models[0]?.id ?? null,
    available: true,
  }
}

/**
 * Strips internal socket paths or bearer tokens before sending backend info to browser UI.
 */
export function serializeBackendForClient(backend) {
  if (!backend) return null
  return {
    id: backend.id,
    provider: backend.provider,
    label: backend.label,
    transport: backend.transport,
    url: backend.url ?? null,
    models: Array.isArray(backend.models) ? backend.models : [],
    defaultModel: backend.defaultModel ?? backend.models?.[0]?.id ?? null,
    available: Boolean(backend.available),
  }
}

/**
 * Discovers local LLM backends across Minnex Node, configured local env URL, Tensorfold,
 * Ollama, LM Studio, and an optional explicit URL/model pair.
 */
export async function discoverLocalLlmBackends({
  appsDir = null,
  socketPath = null,
  explicitUrl = null,
  explicitModel = null,
  probeDefaults = true,
  allowRemoteExplicit = false,
  timeoutMs = 1_500,
  fetchImpl = fetch,
  env = process.env,
  isProcessAlive = undefined,
} = {}) {
  const checkedAt = new Date().toISOString()
  const backends = []
  const seenKeys = new Set()

  const addBackend = (backend) => {
    if (!backend) return
    const key = backend.transport === 'openai-http'
      ? `http:${backend.url}`
      : `${backend.transport}:${backend.id}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    backends.push(backend)
  }

  if (explicitUrl) {
    const probed = await probeOpenAiEndpoint(explicitUrl, {
      id: 'explicit',
      provider: 'openai-compatible',
      label: 'Custom local server',
      timeoutMs,
      fetchImpl,
      allowRemote: allowRemoteExplicit,
    })
    if (probed) {
      if (explicitModel && !probed.models.some((item) => item.id === explicitModel)) {
        probed.models = [{ id: explicitModel, label: explicitModel }, ...probed.models]
      }
      if (explicitModel) probed.defaultModel = explicitModel
      addBackend(probed)
    } else if (explicitModel && isAllowedLocalLlmUrl(explicitUrl, { allowRemote: allowRemoteExplicit })) {
      const baseUrl = normalizeOpenAiBaseUrl(explicitUrl)
      addBackend({
        id: 'explicit',
        provider: 'openai-compatible',
        label: 'Custom local server',
        transport: 'openai-http',
        url: baseUrl,
        models: [{ id: explicitModel, label: explicitModel }],
        defaultModel: explicitModel,
        available: true,
      })
    }
  }

  const envUrl = String(env?.MINNEX_STUDY_LOCAL_LLM_URL ?? '').trim()
  const envModel = String(env?.MINNEX_STUDY_LOCAL_LLM_MODEL ?? '').trim() || null
  const skipDefaults = !probeDefaults || env?.MINNEX_STUDY_LLM_PROBE_DEFAULTS === '0'

  const probes = []
  if (envUrl && isAllowedLocalLlmUrl(envUrl, { allowRemote: false })) {
    probes.push(
      probeOpenAiEndpoint(envUrl, {
        id: 'configured-local',
        provider: 'openai-compatible',
        label: 'Local AI server',
        timeoutMs,
        fetchImpl,
        allowRemote: false,
      }).then((found) => {
        if (!found) return null
        if (envModel && !found.models.some((item) => item.id === envModel)) {
          found.models = [{ id: envModel, label: envModel }, ...found.models]
        }
        if (envModel) found.defaultModel = envModel
        return found
      }),
    )
  }

  probes.push(
    discoverMinnexNodeBackends({ appsDir, socketPath, timeoutMs, env, isProcessAlive })
      .catch(() => []),
  )

  if (!skipDefaults) {
    for (const provider of DEFAULT_LOCAL_PROVIDERS) {
      probes.push(
        probeOpenAiEndpoint(provider.url, {
          id: provider.id,
          provider: provider.provider,
          label: provider.label,
          ollamaTagsUrl: provider.ollamaTagsUrl ?? null,
          timeoutMs,
          fetchImpl,
          allowRemote: false,
        }).catch(() => null),
      )
    }
  }

  const results = await Promise.all(probes)
  for (const item of results) {
    if (Array.isArray(item)) {
      for (const entry of item) addBackend(entry)
    } else if (item) {
      addBackend(item)
    }
  }

  const recommended = backends.find((item) => item.models.length > 0) ?? backends[0] ?? null
  return { backends, recommended, checkedAt }
}

function stripReasoningTags(content) {
  const text = String(content ?? '')
  return /<(?:think|thought)>/iu.test(text)
    ? text.replace(/<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/giu, '').trim()
    : text.trim()
}

function createAbortError(message = 'Extraction aborted.') {
  const error = new Error(message)
  error.name = 'AbortError'
  error.code = 'ABORT_ERR'
  return error
}

/**
 * Sends a single chat completion request to either a Minnex Node socket/HTTP backend
 * or a standard OpenAI-compatible HTTP endpoint, honoring AbortSignal and bounded retries.
 */
export async function sendChatCompletion(backend, {
  model,
  messages,
  maxTokens = 900,
  temperature = 0,
  signal = null,
  timeoutMs = 120_000,
  maxRetries = 2,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (!backend) throw new Error('No LLM backend is configured.')
  const resolvedModel = model || backend.defaultModel || backend.models?.[0]?.id
  if (!resolvedModel) throw new Error(`Backend "${backend.label}" has no model selected.`)
  if (signal?.aborted) throw createAbortError()

  const payload = {
    model: resolvedModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    chat_template_kwargs: { enable_thinking: false },
  }

  if (backend.transport === 'node-socket' || backend.transport === 'node-http') {
    const response = await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError())
        return
      }
      const onAbort = () => reject(createAbortError())
      signal?.addEventListener('abort', onAbort, { once: true })
      sendNodeRequest(backend.endpoint, {
        method: 'POST',
        path: '/v1/chat/completions',
        body: payload,
        headers: {
          'Memex-App': 'study',
          'Memex-Function': 'study.local-extract',
          'Memex-Lane': 'background',
        },
        timeoutMs,
      }).then(
        (res) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(res)
        },
        (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
      )
    })
    if (response.status < 200 || response.status >= 300) {
      const detail = typeof response.data?.error?.message === 'string'
        ? response.data.error.message
        : `HTTP ${response.status}`
      throw new Error(`Minnex Node chat failed: ${detail}`)
    }
    return stripReasoningTags(response.data?.choices?.[0]?.message?.content ?? '')
  }

  const endpointUrl = `${normalizeOpenAiBaseUrl(backend.url)}/chat/completions`
  const bodyText = JSON.stringify(payload)
  let lastError = null

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) throw createAbortError()
    const controller = new AbortController()
    const onExternalAbort = () => controller.abort(createAbortError())
    signal?.addEventListener('abort', onExternalAbort, { once: true })
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error(`LLM request timed out after ${timeoutMs} ms.`)), timeoutMs)
      : null

    try {
      const response = await fetchImpl(endpointUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: bodyText,
        signal: controller.signal,
      })

      if (response.status === 429 || response.status >= 500) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        lastError = new Error(`Local model server answered HTTP ${response.status}: ${text}`)
        if (attempt < maxRetries && !signal?.aborted) {
          const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 1_000
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }

      if (!response.ok) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        const error = new Error(`Local model server answered HTTP ${response.status}: ${text}`)
        error.nonRetryable = true
        throw error
      }

      const raw = await response.text()
      const parsed = JSON.parse(raw)
      return stripReasoningTags(parsed?.choices?.[0]?.message?.content ?? '')
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw createAbortError()
      if (error?.nonRetryable || attempt >= maxRetries) throw error
      lastError = error
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 1_000
      await sleepImpl(delayMs)
    } finally {
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  throw lastError ?? new Error('Local LLM request failed.')
}
