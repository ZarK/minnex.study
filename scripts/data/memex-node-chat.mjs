// A small caller of a running Memex Node for build scripts: finds Node by its app record (MEMEX_APPS_DIR), sets
// one chat route to a backend the builder names, and sends chat completions through it, one at a time.
// It speaks the same pipe or socket and the same /v1 routes as the Node client packages; no model runs here.

import { readFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'

export const FUNCTION = 'study.name-kind'

export function nodeEndpoint(appsDir) {
  const record = JSON.parse(readFileSync(join(appsDir, 'node.json'), 'utf8'))
  if (!record.running?.socket) throw new Error('No Memex Node runs for these folders.')
  return record.running.socket
}

function call(socketPath, method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body)
    const request = http.request({ socketPath, path, method, headers: { 'Memex-App': 'study', ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}), ...headers } }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed = null
        try { parsed = JSON.parse(text) } catch { /* a non-JSON answer keeps its text */ }
        resolve({ status: response.statusCode ?? 0, body: parsed, text })
      })
    })
    request.on('error', reject)
    request.setTimeout(10 * 60_000, () => request.destroy(new Error('Node did not answer in time.')))
    if (payload) request.write(payload)
    request.end()
  })
}

/**
 * Adds the backend (once) and routes each named function of app `study` to it and its model: `functions` maps a
 * function name ("name-kind") to a model id. Returns the backend id.
 */
export async function routeFunctions(socketPath, { url, label, functions }) {
  const listed = await call(socketPath, 'GET', '/v1/backends')
  let backend = listed.body?.items?.find((entry) => entry.url === url)
  if (!backend) {
    const created = await call(socketPath, 'POST', '/v1/backends', { url, type: 'openai', label, concurrency: 1 })
    if (created.status >= 300) throw new Error(`Adding the backend failed: ${created.status} ${created.text.slice(0, 200)}`)
    backend = created.body?.backend ?? created.body
  }
  // The app says what it will ask of Node, then each function goes to the backend and its model.
  const names = Object.keys(functions)
  const registered = await call(socketPath, 'POST', '/v1/apps/register', { app: 'study', version: '0.1.0', functions: names.map((name) => ({ name, capabilities: ['chat'], lane: 'background', runsIn: 'node', required: false, packs: [] })) })
  if (registered.status >= 300) throw new Error(`Registering the app failed: ${registered.status} ${registered.text.slice(0, 200)}`)
  const routes = await call(socketPath, 'GET', '/v1/routes')
  const routed = Object.fromEntries(names.map((name) => [`study.${name}`, { kind: 'url', backend: backend.id, model: functions[name] }]))
  const next = { default: routes.body?.default ?? { kind: 'auto' }, functions: { ...(routes.body?.functions ?? {}), ...routed } }
  const put = await call(socketPath, 'PUT', '/v1/routes', next)
  if (put.status >= 300) throw new Error(`Setting the route failed: ${put.status} ${put.text.slice(0, 200)}`)
  return backend.id
}

/** Adds the backend (once) and routes `chat` to it and the model. Returns the backend id. */
export async function routeChat(socketPath, { url, model, label }) {
  return routeFunctions(socketPath, { url, label, functions: { 'name-kind': model } })
}

/**
 * One chat completion through Node, as app `study`, in the background lane, by the function named (`name-kind`
 * by default). `options` are further fields of the request the backend reads, such as `reasoning_effort`.
 */
export async function chat(socketPath, { model, messages, maxTokens = 400, functionName = 'name-kind', options = {} }) {
  const answer = await call(socketPath, 'POST', '/v1/chat/completions', { ...options, model, messages, temperature: 0, max_tokens: maxTokens }, { 'Memex-Function': `study.${functionName}`, 'Memex-Lane': 'background' })
  if (answer.status >= 300) throw new Error(`chat answered ${answer.status}: ${answer.text.slice(0, 300)}`)
  return answer.body?.choices?.[0]?.message?.content ?? ''
}

export const nodeCall = call

/**
 * The one answer a model gave, read from a reply that is a single JSON object (optionally in a code fence):
 * `field` must hold one of the allowed words. Anything else, a reply that quotes the schema or holds two objects,
 * is no answer (null), so a reply can never be read as a yes by what it happens to contain.
 */
export function answerField(reply, field, allowed) {
  const text = String(reply ?? '').trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  let parsed
  try { parsed = JSON.parse(text) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const value = parsed[field]
  return typeof value === 'string' && allowed.includes(value) ? value : null
}
