// Minnex Study under the storage contract and on the surfaces (minnex.core contracts/storage.md and surfaces.md),
// against the real server, the real minnex-study CLI and the real stdio MCP server, each in its own scratch folders.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, readdir } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { appLockPath } from '@tjalve/minnex-storage'
import { checkApp } from '@tjalve/minnex-surfaces'

import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const CLI = resolve('bin/minnex-study.mjs')
const SERVER = resolve('server/study-server.mjs')

async function scratch(name) {
  const root = await mkdtemp(join(tmpdir(), `minnex-study-${name}-`))
  const env = studyEnv(root)
  return { root, env, folders: studyFolders(env) }
}

// A server that stops when its standard input closes, as minnex-study runs it.
function startServer(env, args = []) {
  const child = spawn(process.execPath, [SERVER, '--attached', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { errors += chunk })
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Study did not start: ${errors}`)), 60_000)
    child.stdout.on('data', () => {
      if (output.includes('MINNEX_STUDY_READY ')) { clearTimeout(timer); resolveReady() }
    })
    child.once('exit', (code) => { clearTimeout(timer); rejectReady(new Error(`Study exited ${code}: ${errors}`)) })
  })
  const exited = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
  return {
    child, ready, exited,
    errors: () => errors,
    async stop() {
      if (child.exitCode !== null) return child.exitCode
      child.stdin.end()
      return exited
    },
  }
}

function runCli(env, args, input) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.end(input ?? '')
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

const record = (env) => JSON.parse(readFileSync(join(env.MINNEX_APPS_DIR, 'study.json'), 'utf8'))

test('Study keeps the reader\'s data in ~/Minnex/Study and what it can make again in the OS cache', async (context) => {
  const { env, folders } = await scratch('folders')
  const server = startServer({ ...env, MEMEX_STUDY_LIBRARY: join(folders.data, 'elsewhere') })
  context.after(() => server.stop())
  await server.ready
  // The data folder is MINNEX_HOME/Study; the library (notes, highlights, collections, lists) is in it.
  assert.equal(folders.data, join(env.MINNEX_HOME, 'Study'))
  assert.ok(existsSync(folders.library))
  assert.ok(!existsSync(join(folders.data, 'elsewhere')), 'MEMEX_STUDY_LIBRARY is never read')
  assert.match(server.errors(), /MEMEX_STUDY_LIBRARY is no longer read\. Use MINNEX_STUDY_HOME instead\./)
  // Resources, indexes and tiles are in the cache folder, which is marked as a cache for backup tools.
  assert.match(readFileSync(join(folders.cache, 'CACHEDIR.TAG'), 'utf8'), /^Signature: 8a477f597d28d172789f06886806bc55/)
  assert.ok(existsSync(join(folders.resources, 'state')))
  assert.ok(existsSync(folders.tiles))
  assert.deepEqual((await readdir(folders.data)).sort(), ['library', 'logs', 'map-areas'])
  assert.ok(existsSync(join(folders.data, 'logs', 'study.log')))
  // ~/Minnex gets its README; the lock and the token live in the machine-local state folder.
  assert.match(readFileSync(join(env.MINNEX_HOME, 'README.txt'), 'utf8'), /minnex-readme/)
  assert.ok(existsSync(join(folders.state, 'token')))
  assert.ok((await readdir(join(folders.state, 'locks'))).some((name) => name.endsWith('.lock')))
})

test('one Study per data folder: a second server stops with exit code 3 and names the first', async (context) => {
  const { env } = await scratch('lock')
  const first = startServer(env)
  context.after(() => first.stop())
  await first.ready
  const second = startServer(env)
  await assert.rejects(second.ready, /exited 3/)
  assert.match(second.errors(), new RegExp(`process ${first.child.pid}`))
})

test('a lock whose process number now belongs to another program is taken over, and the new Study keeps its lock', async (context) => {
  const { env, folders } = await scratch('reused')
  // A live process of another program: PowerShell on Windows, sleep elsewhere.
  const other = process.platform === 'win32'
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 120'], { stdio: 'ignore', windowsHide: true })
    : spawn('sleep', ['120'], { stdio: 'ignore' })
  context.after(() => other.kill())
  await new Promise((wait) => setTimeout(wait, 1500))
  // The lock a killed Study left, written after the other program started, so only the program tells them apart.
  const file = appLockPath({ app: 'study', data: folders.data, state: folders.state })
  mkdirSync(dirname(file), { recursive: true })
  const program = basename(process.execPath).replace(/\.exe$/i, '')
  writeFileSync(file, `${JSON.stringify({ app: 'study', data: resolve(folders.data), pid: other.pid, hostname: hostname(), startedAt: new Date().toISOString(), program })}\n`)

  const first = startServer(env)
  context.after(() => first.stop())
  await first.ready
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, first.child.pid)
  // The lock that was taken over is kept aside, not deleted.
  const aside = readdirSync(dirname(file)).filter((name) => name.startsWith(`${basename(file)}.stale-`))
  assert.deepEqual(aside.map((name) => JSON.parse(readFileSync(join(dirname(file), name), 'utf8')).pid), [other.pid])
  // A second Study on the same folder still stops.
  const second = startServer(env)
  await assert.rejects(second.ready, /exited 3/)
  assert.match(second.errors(), new RegExp(`process ${first.child.pid}`))
})

test('a chosen data folder that is gone stops Study instead of starting empty', async () => {
  const { env, root } = await scratch('missing')
  const server = startServer({ ...env, MINNEX_STUDY_HOME: join(root, 'unplugged-drive', 'Study') })
  await assert.rejects(server.ready, /exited 1/)
  assert.match(server.errors(), /unplugged-drive/)
})

test('the running Study passes minnex-surfaces check: app record, HTTP, request checks, MCP and CLI', { timeout: 180_000 }, async (context) => {
  const { env } = await scratch('check')
  const server = startServer(env)
  context.after(() => server.stop())
  await server.ready
  const saved = { ...process.env }
  Object.assign(process.env, env)
  try {
    const results = await checkApp('study', { timeoutMs: 60_000 })
    const failed = results.filter((result) => result.status === 'fail')
    assert.deepEqual(failed, [])
    assert.ok(results.filter((result) => result.status === 'pass').length >= 25)
  } finally {
    for (const key of Object.keys(env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  }
  assert.equal(record(env).running.pid, server.child.pid)
  // Stopped: the record says so, and the lock is free for the next Study.
  assert.equal(await server.stop(), 0)
  assert.equal(record(env).running, null)
  const next = startServer(env)
  await next.ready
  assert.equal(await next.stop(), 0)
})

test('/api/v1 serves the capabilities to a holder of the token, and minnex-study call goes through the running app', async (context) => {
  const { env } = await scratch('api')
  const server = startServer(env)
  context.after(() => server.stop())
  await server.ready
  const { url, tokenFile } = record(env).running
  const token = readFileSync(tokenFile, 'utf8').trim()
  const auth = { authorization: `Bearer ${token}` }
  const health = await fetch(`${url}/health`)
  const { STUDY_VERSION } = await import('../server/surfaces/capabilities.mjs')
  assert.deepEqual(await health.json(), { status: 'ok', app: 'study', version: STUDY_VERSION })
  assert.equal((await fetch(`${url}/api/v1`)).status, 401)
  const listed = await (await fetch(`${url}/api/v1`, { headers: auth })).json()
  assert.ok(listed.capabilities.length >= 40, `expected full Wave 2 capability matrix, got ${listed.capabilities.length}`)
  const notes = await (await fetch(`${url}/api/v1/study.notes.list`, { headers: auth })).json()
  assert.deepEqual(notes, { items: [], next: null, total: 0 })
  const bad = await fetch(`${url}/api/v1/study.lists.get?id=..`, { headers: auth })
  assert.equal(bad.status, 400)
  assert.equal((await bad.json()).error.field, 'id')

  const called = await runCli(env, ['call', 'study.lists.list', '{"limit":5}'])
  assert.equal(called.code, 0, called.stderr)
  assert.deepEqual(JSON.parse(called.stdout), { items: [], next: null, total: 0 })
  const missing = await runCli(env, ['call', 'study.resources.get', '{"id":"no-such-resource"}', '--json'])
  assert.equal(missing.code, 1)
  assert.equal(JSON.parse(missing.stdout).error.code, 'not_found')
})

test('minnex-study call without a running Study starts one for the call, refuses downloads there, and stops it', async () => {
  const { env } = await scratch('one-call')
  const listed = await runCli(env, ['call', 'study.notes.list', '--json'])
  assert.equal(listed.code, 0, listed.stderr)
  assert.deepEqual(JSON.parse(listed.stdout), { items: [], next: null, total: 0 })
  assert.equal(record(env).running, null)
  const install = await runCli(env, ['call', 'study.resources.install', '{"id":"odyssey-editions"}', '--json'])
  assert.equal(install.code, 1)
  assert.equal(JSON.parse(install.stdout).error.code, 'unavailable')
  const dryRun = await runCli(env, ['call', 'study.resources.install', '{"id":"odyssey-editions","dryRun":true}'])
  assert.equal(dryRun.code, 0, dryRun.stderr)
  assert.equal(JSON.parse(dryRun.stdout).changeId, null)
  // Bad input is answered without starting Study.
  const usage = await runCli(env, ['call', 'study.lists.get', '{}', '--json'])
  assert.equal(usage.code, 1)
  assert.equal(JSON.parse(usage.stdout).error.code, 'invalid_input')
})

test('parallel minnex-study calls while Study is closed all succeed', { timeout: 120_000 }, async () => {
  const { env } = await scratch('parallel')
  const calls = await Promise.all([1, 2, 3, 4].map(() => runCli(env, ['call', 'study.lists.list', '--json'])))
  for (const call of calls) {
    assert.equal(call.code, 0, call.stdout + call.stderr)
    assert.deepEqual(JSON.parse(call.stdout), { items: [], next: null, total: 0 })
  }
  assert.equal(record(env).running, null)
})

test('the page cookie comes only from a one-time /auth code, and every UI route needs it', async (context) => {
  const { env } = await scratch('cookie')
  const server = startServer(env)
  context.after(() => server.stop())
  await server.ready
  const { url, tokenFile } = record(env).running
  for (const path of ['/', '/api/library/notebook/notes', '/api/library/lists', '/api/preferences']) {
    const answer = await fetch(`${url}${path}`)
    assert.equal(answer.status, 401, path)
    assert.equal(answer.headers.get('set-cookie'), null, path)
  }
  assert.equal((await fetch(`${url}/api/library/notebook/notes`, { headers: { cookie: 'minnex_study_token=guess' } })).status, 401)
  const token = readFileSync(tokenFile, 'utf8').trim()
  const { code } = await (await fetch(`${url}/api/v1/auth/code`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })).json()
  const signedIn = await fetch(`${url}/auth?code=${encodeURIComponent(code)}`, { redirect: 'manual' })
  assert.equal(signedIn.status, 302)
  assert.match(signedIn.headers.get('set-cookie'), /^minnex_study_token=[A-Za-z0-9_-]+; HttpOnly; SameSite=Strict; Path=\/$/)
  const cookie = signedIn.headers.get('set-cookie').split(';', 1)[0]
  assert.equal((await fetch(`${url}/api/library/notebook/notes`, { headers: { cookie } })).status, 200)
  // A code works once.
  assert.equal((await fetch(`${url}/auth?code=${encodeURIComponent(code)}`, { redirect: 'manual' })).status, 401)
  // The page cookie is not the API token.
  assert.equal((await fetch(`${url}/api/v1`, { headers: { cookie } })).status, 401)
})

test('minnex-study mcp serves the tools, keeps one Study while calls come, and lets go of the folder when idle', { timeout: 120_000 }, async () => {
  const { env } = await scratch('mcp')
  const client = new Client({ name: 'study-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env: { ...env, MINNEX_STUDY_MCP_IDLE_MS: '1500' }, stderr: 'ignore' }))
  try {
    const { tools } = await client.listTools()
    // Default MCP permissions expose the read permission group only (25 read tools).
    assert.equal(tools.length, 25)
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true))
    const first = await client.callTool({ name: 'study_notes_list', arguments: {} })
    assert.notEqual(first.isError, true, first.content[0].text)
    assert.deepEqual(JSON.parse(first.content[0].text), { items: [], next: null, total: 0 })
    const pid = record(env).running.pid
    const second = await client.callTool({ name: 'study_lists_list', arguments: { limit: 3 } })
    assert.notEqual(second.isError, true)
    assert.equal(record(env).running.pid, pid)
    const bad = await client.callTool({ name: 'study_lists_get', arguments: {} })
    assert.equal(bad.isError, true)
    assert.equal(JSON.parse(bad.content[0].text).error.code, 'invalid_input')
    // Idle: the session's Study stops, so that the desktop app can take the data folder; the next call starts it.
    for (let i = 0; i < 100 && record(env).running !== null; i++) await new Promise((done) => setTimeout(done, 100))
    assert.equal(record(env).running, null)
    const again = await client.callTool({ name: 'study_notes_list', arguments: {} })
    assert.notEqual(again.isError, true, again.content[0].text)
    assert.notEqual(record(env).running?.pid ?? pid, pid)
  } finally {
    await client.close()
  }
  for (let i = 0; i < 100 && record(env).running !== null; i++) await new Promise((done) => setTimeout(done, 100))
  assert.equal(record(env).running, null)
})

test('UI preferences are saved in the data folder and survive a restart', async (context) => {
  const { env, folders } = await scratch('preferences')
  let server = startServer(env)
  context.after(() => server.stop())
  await server.ready
  let { url } = record(env).running
  // No page load hands out the page cookie; it comes from /auth?code= (memex-study open) or the desktop shell.
  const page = await fetch(`${url}/`)
  assert.equal(page.status, 401)
  assert.equal(page.headers.get('set-cookie'), null)
  assert.equal((await fetch(`${url}/api/library/notebook/notes`)).status, 401)
  assert.equal((await fetch(`${url}/api/preferences`)).status, 401)
  const cookie = await studyCookie(url, env)
  const put = (body) => fetch(`${url}/api/preferences`, { method: 'PUT', headers: { cookie, origin: url, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await put({ values: { 'memex-study-theme': 'light', 'memex-study-panel-side': 'right' } })).status, 200)
  assert.equal((await put({ values: { 'memex-study-panel-side': null } })).status, 200)
  assert.equal((await put({ values: { '../escape': 'x' } })).status, 400)
  assert.equal((await fetch(`${url}/api/preferences`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"values":{}}' })).status, 401)
  const saved = JSON.parse(readFileSync(folders.preferences, 'utf8'))
  assert.deepEqual(saved, { format: 'memex.study.preferences/1', values: { 'memex-study-theme': 'light' } })
  await server.stop()
  server = startServer(env)
  await server.ready
  ;({ url } = record(env).running)
  assert.deepEqual(await (await fetch(`${url}/api/preferences`, { headers: { cookie: await studyCookie(url, env) } })).json(), { values: { 'memex-study-theme': 'light' } })
})
