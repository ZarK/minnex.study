import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib'
import { APP_RECORD_FORMAT, writeAppRecord, writeTokenFile } from '@tjalve/minnex-surfaces'

import { InstalledAppsService } from '../server/installed-apps-service.mjs'
import { NodeNetworkService } from '../server/node-network-service.mjs'
import {
  HOST_ADMIN_FORBIDDEN,
  applyLocalSecurityHeaders,
  injectBasePathHtml,
  isCompressibleContentType,
  isHostAdminMutation,
  negotiateEncoding,
  resolveGatewayContext,
  sendBufferedResponse,
  stripPrefixPath,
  validateForwardedPrefix,
  validateLocalRequest,
} from '../server/request-boundary.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const repositoryRoot = resolve('.')

function testIpcSocketPath(dir, filename) {
  if (process.platform === 'win32') {
    const slug = filename.replace(/[^a-z0-9._-]+/giu, '-')
    return `\\\\.\\pipe\\minnex-study-test-${slug}-${randomUUID()}`
  }
  return join(dir, filename)
}

function mockResponse() {
  const headers = new Map()
  let endedBody = null
  const response = {
    statusCode: 200,
    setHeader(name, value) { headers.set(String(name).toLowerCase(), value) },
    getHeader(name) { return headers.get(String(name).toLowerCase()) },
    end(chunk) {
      endedBody = chunk === undefined ? Buffer.alloc(0) : (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    },
  }
  return {
    response,
    headers,
    body: () => endedBody,
  }
}

async function availablePort() {
  const server = createNetServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolveClose) => server.close(resolveClose))
  return port
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // Server still booting.
    }
    await new Promise((wait) => setTimeout(wait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}

async function stopChildCleanly(child) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise((resolveExit) => child.once('exit', resolveExit))
  child.kill('SIGTERM')
  await Promise.race([exited, new Promise((wait) => setTimeout(wait, 3_000))])
  if (child.exitCode === null) child.kill('SIGKILL')
}

function rawHttpRequest(port, { method = 'GET', path = '/', headers = {}, body = undefined } = {}) {
  return new Promise((resolveRequest, rejectRequest) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers,
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolveRequest({
        status: res.statusCode ?? 0,
        headers: res.headers,
        raw: Buffer.concat(chunks),
      }))
      res.on('error', rejectRequest)
    })
    req.on('error', rejectRequest)
    req.end(body)
  })
}

async function startMockMinnexNode(socketPath) {
  const state = {
    computerName: 'Library Studio Mac',
    enabled: false,
    listening: false,
    port: 14443,
    gatewayUrl: 'https://library-studio.ts.net:14443',
    tlsMode: 'tailscale',
    trustedByDefault: true,
    tailscaleEnabled: true,
    tailscaleOnly: false,
    requireHttps: true,
    activePairing: null,
    policy: {
      format: 'minnex.security-policy/1',
      policyVersion: 1,
      capabilities: {
        runLocal: { enabled: true },
        sendCompute: { enabled: false, localOnlyCategories: ['health_medical'] },
        acceptCompute: { enabled: true, allowedApps: ['photos'], allowedDataCategories: ['media_vision'] },
        shareApps: {
          'photos:lib_01': { enabled: true, app: 'photos', libraryId: 'lib_01', allowEdits: false, shareGeneration: 1 },
          study: { enabled: false, app: 'study', libraryId: null, allowEdits: false, shareGeneration: 1 },
        },
        allowRemoteAdmin: { enabled: false },
      },
      transport: {
        requireHttps: true,
        tailscaleEnabled: true,
        tailscaleOnly: false,
        bindAddress: null,
        port: 14443,
        tlsCertPath: null,
        tlsKeyPath: null,
      },
      outboundPeers: {},
    },
    devices: [
      {
        id: 'dev_iphone1',
        label: 'Reading iPhone',
        kind: 'mobile-browser',
        createdAt: '2026-12-20T10:00:00Z',
        lastActiveAt: '2026-12-26T05:00:00Z',
      },
    ],
  }

  const buildAddresses = (code, inviteId = 'inv_0123456789abcdef') => {
    const queryAndFragment = code
      ? `?invite=${encodeURIComponent(inviteId)}#code=${encodeURIComponent(code)}`
      : ''
    return [
      {
        address: 'library-studio.local',
        kind: 'lan',
        label: 'Home network',
        gatewayUrl: 'https://library-studio.local:14443',
        pairUrl: `https://library-studio.local:14443/pair${queryAndFragment}`,
        qrSvg: '<svg viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><path d="M1 1h5v5H1z" fill="#000"/></svg>',
      },
      {
        address: 'library-studio.ts.net',
        kind: 'tailscale',
        label: 'Tailscale',
        gatewayUrl: 'https://library-studio.ts.net:14443',
        pairUrl: `https://library-studio.ts.net:14443/pair${queryAndFragment}`,
        qrSvg: '<svg viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><path d="M2 2h5v5H2z" fill="#000"/></svg>',
      },
    ]
  }

  const readJson = async (req) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
  }

  const send = (res, status, value) => {
    const text = JSON.stringify(value)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
    res.end(text)
  }

  const requests = []
  const nodeServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')

    if (req.method === 'GET' && url.pathname === '/v1/network/policy') {
      requests.push({ method: req.method, path: url.pathname })
      send(res, 200, state.policy)
      return
    }
    if (req.method === 'PUT' && url.pathname === '/v1/network/policy') {
      const body = await readJson(req)
      requests.push({ method: req.method, path: url.pathname, body })
      state.policy = body
      state.tailscaleEnabled = Boolean(body?.transport?.tailscaleEnabled)
      state.tailscaleOnly = Boolean(body?.transport?.tailscaleOnly)
      state.requireHttps = true
      const studyEntry = body?.capabilities?.shareApps?.study
      state.enabled = Boolean(studyEntry?.enabled)
      state.listening = Boolean(
        body?.capabilities?.acceptCompute?.enabled
        || Object.values(body?.capabilities?.shareApps ?? {}).some((entry) => entry?.enabled),
      )
      if (!studyEntry?.enabled) state.activePairing = null
      send(res, 200, state.policy)
      return
    }
    requests.push({ method: req.method, path: url.pathname })

    if (req.method === 'GET' && url.pathname === '/v1/network/status') {
      send(res, 200, {
        enabled: state.enabled,
        listening: state.listening,
        port: state.port,
        gatewayUrl: state.gatewayUrl,
        computerName: state.computerName,
        tlsMode: state.tlsMode,
        trustedByDefault: state.trustedByDefault,
        remoteCompute: Boolean(state.policy.capabilities.acceptCompute.enabled),
        pairing: { active: state.activePairing !== null },
        devices: state.devices,
        mdnsActive: state.listening,
        tailscaleEnabled: state.tailscaleEnabled,
        tailscaleOnly: state.tailscaleOnly,
        requireHttps: true,
      })
      return
    }
    if (req.method === 'PUT' && url.pathname === '/v1/network/settings') {
      const body = await readJson(req)
      if (body.shareApps?.study) {
        state.policy.capabilities.shareApps.study = {
          ...state.policy.capabilities.shareApps.study,
          ...body.shareApps.study,
        }
        state.enabled = Boolean(state.policy.capabilities.shareApps.study.enabled)
      }
      if (typeof body.tailscaleEnabled === 'boolean') state.tailscaleEnabled = body.tailscaleEnabled
      if (typeof body.tailscaleOnly === 'boolean') state.tailscaleOnly = body.tailscaleOnly
      if (typeof body.computerName === 'string' && body.computerName.trim()) {
        state.computerName = body.computerName.trim()
      }
      send(res, 200, {
        enabled: state.enabled,
        listening: state.listening,
        port: state.port,
        gatewayUrl: state.gatewayUrl,
        computerName: state.computerName,
        tlsMode: state.tlsMode,
        trustedByDefault: state.trustedByDefault,
        tailscaleEnabled: state.tailscaleEnabled,
        tailscaleOnly: state.tailscaleOnly,
        requireHttps: true,
        devices: state.devices,
      })
      return
    }
    if (req.method === 'PUT' && url.pathname === '/v1/network/computer-name') {
      const body = await readJson(req)
      if (!body.computerName || !String(body.computerName).trim()) {
        send(res, 400, { error: { code: 'invalid_input', message: 'computerName is required.' } })
        return
      }
      state.computerName = String(body.computerName).trim()
      send(res, 200, { computerName: state.computerName })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/pair') {
      send(res, 200, {
        active: state.activePairing !== null,
        session: state.activePairing,
        addresses: state.activePairing?.addresses ?? buildAddresses(null),
      })
      return
    }
    if (req.method === 'POST' && url.pathname === '/v1/network/pair') {
      const body = await readJson(req)
      requests[requests.length - 1].body = body
      state.policy.capabilities.shareApps.study.enabled = true
      state.enabled = true
      state.listening = true
      const inviteId = 'inv_0123456789abcdef'
      const code = 'ABCD-2345'
      const addresses = buildAddresses(code, inviteId)
      state.activePairing = {
        inviteId,
        windowId: inviteId,
        usageMode: body.usageMode ?? 'single_use',
        approvedGrants: body.approvedGrants ?? [],
        code,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        remainingAttempts: 5,
        gatewayUrl: state.gatewayUrl,
        pairUrl: `${state.gatewayUrl}/pair?invite=${encodeURIComponent(inviteId)}#code=${encodeURIComponent(code)}`,
        qrSvg: '<svg viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><path d="M3 3h4v4H3z" fill="#000"/></svg>',
        computerName: state.computerName,
        tlsMode: state.tlsMode,
        trustedByDefault: state.trustedByDefault,
        addresses,
        requireHttps: true,
      }
      send(res, 200, state.activePairing)
      return
    }
    const closeInviteMatch = url.pathname.match(/^\/v1\/network\/pair\/([^/]+)\/close$/u)
    if (req.method === 'POST' && closeInviteMatch) {
      await readJson(req)
      state.activePairing = null
      send(res, 200, { active: false, closedInviteId: decodeURIComponent(closeInviteMatch[1]) })
      return
    }
    if (req.method === 'DELETE' && url.pathname === '/v1/network/pair') {
      state.activePairing = null
      send(res, 200, { active: false })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/devices') {
      send(res, 200, { devices: state.devices })
      return
    }
    const devMatch = url.pathname.match(/^\/v1\/network\/devices\/([^/]+)$/u)
    if (devMatch) {
      const id = decodeURIComponent(devMatch[1])
      const idx = state.devices.findIndex((item) => item.id === id)
      if (req.method === 'PATCH') {
        const body = await readJson(req)
        if (idx === -1) {
          send(res, 404, { error: { code: 'not_found', message: `No paired device with id '${id}'.` } })
          return
        }
        state.devices[idx] = { ...state.devices[idx], label: String(body.label).trim() }
        send(res, 200, state.devices[idx])
        return
      }
      if (req.method === 'DELETE') {
        if (idx === -1) {
          send(res, 404, { error: { code: 'not_found', message: `No paired device with id '${id}'.` } })
          return
        }
        state.devices.splice(idx, 1)
        send(res, 200, { revoked: true, id })
        return
      }
    }
    send(res, 404, { error: { code: 'not_found', message: 'Unknown mock Node route.' } })
  })

  await new Promise((resolveListen, rejectListen) => {
    nodeServer.once('error', rejectListen)
    nodeServer.listen(socketPath, resolveListen)
  })
  return {
    state,
    requests,
    close: () => new Promise((resolveClose) => nodeServer.close(resolveClose)),
  }
}

async function startMockPhotosApp(expectedToken) {
  let issuedCount = 0
  const receivedAuthHeaders = []
  const photosServer = createHttpServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/v1/auth/code') {
      receivedAuthHeaders.push(req.headers.authorization ?? '')
      if (req.headers.authorization !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { code: 'unauthorized', message: 'Bad token.' } }))
        return
      }
      issuedCount += 1
      const body = JSON.stringify({ code: `photos_onetime_code_${issuedCount}` })
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
      res.end(body)
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolveListen, rejectListen) => {
    photosServer.once('error', rejectListen)
    photosServer.listen(0, '127.0.0.1', resolveListen)
  })
  const address = photosServer.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    receivedAuthHeaders,
    close: () => new Promise((resolveClose) => photosServer.close(resolveClose)),
  }
}

test('request-boundary validates loopback X-Forwarded-Prefix, gateway context, host-admin rules, CSP base-uri, and HTML injection', () => {
  // Absent prefix is fine.
  assert.deepEqual(validateForwardedPrefix({ headers: {}, remoteAddress: '127.0.0.1' }), { ok: true, present: false, prefix: '' })

  // Valid /study accepted from all loopback forms.
  for (const addr of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::FFFF:127.0.0.1']) {
    assert.deepEqual(
      validateForwardedPrefix({ headers: { 'x-forwarded-prefix': '/study' }, remoteAddress: addr }),
      { ok: true, present: true, prefix: '/study' },
      addr,
    )
  }

  // Non-loopback rejected with 403 invalid-forwarded-prefix.
  for (const addr of ['192.168.1.50', '10.0.0.8', '::ffff:10.0.0.8', '2001:db8::1', '']) {
    const result = validateForwardedPrefix({ headers: { 'x-forwarded-prefix': '/study' }, remoteAddress: addr })
    assert.equal(result.ok, false, addr)
    assert.equal(result.problem.status, 403)
    assert.equal(result.problem.code, 'invalid-forwarded-prefix')
  }

  // Malformed, repeated, or mismatched prefixes rejected with 400 invalid-forwarded-prefix.
  for (const badValue of ['', '/study/', '/photos', '/study/extra', '/STUDY', '/study, /study', ['/study', '/study']]) {
    const result = validateForwardedPrefix({ headers: { 'x-forwarded-prefix': badValue }, remoteAddress: '127.0.0.1' })
    assert.equal(result.ok, false, String(badValue))
    assert.equal(result.problem.status, 400)
    assert.equal(result.problem.code, 'invalid-forwarded-prefix')
  }
  const repeatedRaw = validateForwardedPrefix({
    headers: { 'x-forwarded-prefix': '/study' },
    rawHeaders: ['X-Forwarded-Prefix', '/study', 'X-Forwarded-Prefix', '/study'],
    remoteAddress: '127.0.0.1',
  })
  assert.equal(repeatedRaw.ok, false)
  assert.equal(repeatedRaw.problem.status, 400)
  assert.equal(repeatedRaw.problem.code, 'invalid-forwarded-prefix')

  // Prefix stripping.
  assert.equal(stripPrefixPath('/study', '/study'), '/')
  assert.equal(stripPrefixPath('/study/', '/study'), '/')
  assert.equal(stripPrefixPath('/study/api/resources', '/study'), '/api/resources')
  assert.equal(stripPrefixPath('/api/resources', '/study'), '/api/resources')

  // Gateway context & remoteViewer & forwarded origin.
  const launchToken = 'super_secret_launch_token_1234567890'
  const gatewayHost = resolveGatewayContext({
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: `Bearer ${launchToken}`,
      'x-forwarded-host': 'my-mac.ts.net:8443',
      'x-forwarded-proto': 'https',
    },
    remoteAddress: '127.0.0.1',
  }, { launchToken })
  assert.equal(gatewayHost.ok, true)
  assert.equal(gatewayHost.gatewayForwarded, true)
  assert.equal(gatewayHost.remoteViewer, false)
  assert.equal(gatewayHost.forwardedOrigin, 'https://my-mac.ts.net:8443')

  const gatewayHttpViewer = resolveGatewayContext({
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: `Bearer ${launchToken}`,
      'x-forwarded-host': '192.168.1.10:14480',
      'x-forwarded-proto': 'http',
      'x-minnex-gateway-device': 'dev_ipad',
    },
    remoteAddress: '::1',
  }, { launchToken })
  assert.equal(gatewayHttpViewer.gatewayForwarded, true)
  assert.equal(gatewayHttpViewer.remoteViewer, true)
  assert.equal(gatewayHttpViewer.deviceId, 'dev_ipad')
  assert.equal(gatewayHttpViewer.forwardedOrigin, 'http://192.168.1.10:14480')

  const wrongToken = resolveGatewayContext({
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: 'Bearer wrong_token',
      'x-minnex-gateway-device': 'dev_ipad',
    },
    remoteAddress: '127.0.0.1',
  }, { launchToken })
  assert.equal(wrongToken.gatewayForwarded, false)
  assert.equal(wrongToken.remoteViewer, false)

  // Forwarded Origin CSRF checks on validateLocalRequest.
  assert.equal(validateLocalRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4173',
      origin: 'https://my-mac.ts.net:8443',
      'content-type': 'application/json',
    },
  }, 4173, {
    apiRequest: true,
    sessionToken: 'cookie-not-sent',
    gatewayForwarded: true,
    expectedOrigin: 'https://my-mac.ts.net:8443',
  }), null)
  assert.equal(validateLocalRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4173',
      origin: 'http://127.0.0.1:4173',
      'content-type': 'application/json',
    },
  }, 4173, {
    apiRequest: true,
    sessionToken: 'cookie-not-sent',
    gatewayForwarded: true,
    expectedOrigin: 'https://my-mac.ts.net:8443',
  })?.code, 'invalid-origin')

  // Host-admin mutation classification.
  for (const [method, path] of [
    ['PUT', '/api/network/settings'],
    ['PUT', '/api/network/computer-name'],
    ['POST', '/api/network/pair'],
    ['DELETE', '/api/network/pair'],
    ['PATCH', '/api/network/devices/dev_1'],
    ['DELETE', '/api/network/devices/dev_1'],
    ['POST', '/api/storage/clear-tile-cache'],
    ['POST', '/api/apps/photos/open'],
  ]) {
    assert.equal(isHostAdminMutation(method, path), true, `${method} ${path} should be host-admin`)
  }
  for (const [method, path] of [
    ['GET', '/api/network/status'],
    ['GET', '/api/apps'],
    ['GET', '/api/resources'],
    ['PUT', '/api/library/reading-state'],
    ['POST', '/api/library/notebook/notes'],
    ['PUT', '/api/library/lists/list-1'],
  ]) {
    assert.equal(isHostAdminMutation(method, path), false, `${method} ${path} should be allowed`)
  }
  assert.equal(HOST_ADMIN_FORBIDDEN.status, 403)
  assert.equal(HOST_ADMIN_FORBIDDEN.code, 'device_scope_forbidden')

  // CSP base-uri updated to 'self' while keeping strict directives.
  const secHeaders = new Map()
  applyLocalSecurityHeaders({ setHeader: (name, value) => secHeaders.set(name, value) })
  const csp = secHeaders.get('content-security-policy')
  assert.match(csp, /base-uri 'self'/u)
  assert.doesNotMatch(csp, /base-uri 'none'/u)
  assert.match(csp, /frame-ancestors 'none'/u)
  assert.match(csp, /object-src 'none'/u)
  assert.match(csp, /script-src 'self'/u)

  // HTML base/meta injection immediately after <head>.
  const injected = injectBasePathHtml('<!doctype html><html><head>\n  <meta charset="UTF-8" />\n</head></html>', '/study/')
  assert.match(
    injected,
    /<head>\n    <base href="\/study\/">\n    <meta name="minnex-base-path" content="\/study\/">/u,
  )
  assert.equal(injectBasePathHtml('<html><head></head></html>', '/'), '<html><head></head></html>')
})

test('compression helpers compress all eligible MIME types >= 1024 bytes, negotiate br/gzip, respect HEAD, and never double-compress', () => {
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br')
  assert.equal(negotiateEncoding('gzip, deflate'), 'gzip')
  assert.equal(negotiateEncoding('br;q=0, gzip;q=1'), 'gzip')
  assert.equal(negotiateEncoding('br;q=0.5, gzip;q=0.9'), 'gzip')
  assert.equal(negotiateEncoding('identity'), null)
  assert.equal(negotiateEncoding(''), null)

  const compressibleTypes = [
    'application/json; charset=utf-8',
    'application/geo+json; charset=utf-8',
    'application/vnd.mapbox-vector-tile',
    'application/x-protobuf',
    'text/html; charset=utf-8',
    'text/css; charset=utf-8',
    'text/plain; charset=utf-8',
    'application/javascript',
    'text/javascript; charset=utf-8',
    'image/svg+xml',
  ]
  const samplePayload = Buffer.from(JSON.stringify({ repeated: 'Minnex Study Atlas Tile '.repeat(120) }))
  assert.ok(samplePayload.length >= 1024)

  for (const mime of compressibleTypes) {
    assert.equal(isCompressibleContentType(mime), true, mime)
    const brMock = mockResponse()
    sendBufferedResponse({ method: 'GET', headers: { 'accept-encoding': 'gzip, br' } }, brMock.response, 200, samplePayload, mime)
    assert.equal(brMock.headers.get('content-encoding'), 'br', mime)
    assert.equal(brMock.headers.get('vary'), 'Accept-Encoding', mime)
    assert.equal(brMock.headers.get('content-length'), brMock.body().length, mime)
    assert.deepEqual(brotliDecompressSync(brMock.body()), samplePayload, mime)

    const gzMock = mockResponse()
    sendBufferedResponse({ method: 'GET', headers: { 'accept-encoding': 'gzip' } }, gzMock.response, 200, samplePayload, mime)
    assert.equal(gzMock.headers.get('content-encoding'), 'gzip', mime)
    assert.deepEqual(gunzipSync(gzMock.body()), samplePayload, mime)
  }

  // Never double-compress already-encoded buffers.
  const preCompressed = gzipSync(samplePayload)
  const preMock = mockResponse()
  preMock.response.setHeader('content-encoding', 'gzip')
  sendBufferedResponse({ method: 'GET', headers: { 'accept-encoding': 'br, gzip' } }, preMock.response, 200, preCompressed, 'application/vnd.mapbox-vector-tile')
  assert.equal(preMock.headers.get('content-encoding'), 'gzip')
  assert.deepEqual(preMock.body(), preCompressed)

  // Non-compressible image/png is never compressed.
  const pngMock = mockResponse()
  sendBufferedResponse({ method: 'GET', headers: { 'accept-encoding': 'br, gzip' } }, pngMock.response, 200, samplePayload, 'image/png')
  assert.equal(pngMock.headers.get('content-encoding'), undefined)
  assert.equal(pngMock.headers.get('vary'), undefined)
  assert.deepEqual(pngMock.body(), samplePayload)

  // Payloads < 1024 bytes are not compressed, but still carry Vary: Accept-Encoding.
  const smallMock = mockResponse()
  const smallPayload = Buffer.from('{"ok":true}\n')
  sendBufferedResponse({ method: 'GET', headers: { 'accept-encoding': 'br, gzip' } }, smallMock.response, 200, smallPayload, 'application/json')
  assert.equal(smallMock.headers.get('content-encoding'), undefined)
  assert.equal(smallMock.headers.get('vary'), 'Accept-Encoding')
  assert.deepEqual(smallMock.body(), smallPayload)

  // HEAD sends accurate compressed Content-Length with empty body.
  const headMock = mockResponse()
  sendBufferedResponse({ method: 'HEAD', headers: { 'accept-encoding': 'br' } }, headMock.response, 200, samplePayload, 'application/geo+json')
  assert.equal(headMock.headers.get('content-encoding'), 'br')
  assert.ok(headMock.headers.get('content-length') > 0)
  assert.equal(headMock.body().length, 0)
})

test('live Study server handles /study/ gateway mounting, CSRF, remoteViewer scope, compression, Node pairing proxy, and /api/apps handoff', async (context) => {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'minnex-gateway-e2e-'))
  const dataDir = join(scratchRoot, 'data')
  await mkdir(dataDir, { recursive: true })
  const port = await availablePort()
  const env = studyEnv(dataDir, { MINNEX_STUDY_HOME: dataDir, PORT: String(port) })
  const folders = studyFolders(env)

  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: repositoryRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  context.after(async () => {
    await stopChildCleanly(child)
    await rm(scratchRoot, { recursive: true, force: true })
    await rm(`${dataDir}-folders`, { recursive: true, force: true })
  })
  await waitForServer(child, port, errors)

  const baseUrl = `http://127.0.0.1:${port}`
  const apiToken = (await readFile(join(folders.state, 'token'), 'utf8')).trim()
  const cookie = await studyCookie(baseUrl, env)

  // --- 1. Gateway prefix validation, stripping, /auth cookie scoping, and HTML <base> injection ---
  for (const badPrefix of ['', '/study/', '/photos', '/study/extra']) {
    const res = await rawHttpRequest(port, {
      path: '/api/health',
      headers: { host: `127.0.0.1:${port}`, 'x-forwarded-prefix': badPrefix, cookie },
    })
    assert.equal(res.status, 400, `expected 400 for prefix ${JSON.stringify(badPrefix)}`)
    assert.equal(JSON.parse(res.raw.toString('utf8')).error.code, 'invalid-forwarded-prefix')
  }
  const repeatedPrefixRes = await rawHttpRequest(port, {
    path: '/api/health',
    headers: { host: `127.0.0.1:${port}`, 'x-forwarded-prefix': ['/study', '/study'], cookie },
  })
  assert.equal(repeatedPrefixRes.status, 400)
  assert.equal(JSON.parse(repeatedPrefixRes.raw.toString('utf8')).error.code, 'invalid-forwarded-prefix')

  // Bare local GET /study -> 302 /study/
  const bareStudyRedirect = await rawHttpRequest(port, {
    path: '/study?view=atlas',
    headers: { host: `127.0.0.1:${port}`, cookie },
  })
  assert.equal(bareStudyRedirect.status, 302)
  assert.equal(bareStudyRedirect.headers.location, '/study/?view=atlas')

  // GET /study/health with valid X-Forwarded-Prefix: /study
  const prefixedHealth = await fetch(`${baseUrl}/study/health`, {
    headers: { 'x-forwarded-prefix': '/study' },
  })
  assert.equal(prefixedHealth.status, 200)
  assert.equal((await prefixedHealth.json()).app, 'study')

  // /auth?code= scopes cookie Path to /study/ and redirects to /study/ when prefixed.
  const codeRes = await fetch(`${baseUrl}/api/v1/auth/code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(codeRes.status, 200)
  const { code } = await codeRes.json()
  const prefixedAuth = await fetch(`${baseUrl}/study/auth?code=${encodeURIComponent(code)}`, {
    headers: { 'x-forwarded-prefix': '/study' },
    redirect: 'manual',
  })
  assert.equal(prefixedAuth.status, 302)
  assert.equal(prefixedAuth.headers.get('location'), '/study/')
  assert.match(prefixedAuth.headers.get('set-cookie') ?? '', /Path=\/study\/$/u)

  // Prefixed index.html via gateway Bearer auth (no cookie!) injects <base href="/study/"> + meta + CSP base-uri 'self'.
  const gatewayHtmlRes = await fetch(`${baseUrl}/study/`, {
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: `Bearer ${apiToken}`,
    },
  })
  assert.equal(gatewayHtmlRes.status, 200)
  assert.match(gatewayHtmlRes.headers.get('content-security-policy') ?? '', /base-uri 'self'/u)
  const gatewayHtml = await gatewayHtmlRes.text()
  assert.match(
    gatewayHtml,
    /<head>\s*<base href="\/study\/">\s*<meta name="minnex-base-path" content="\/study\/">/u,
  )

  // Exact /study path with X-Forwarded-Prefix: /study also strips to / and serves injected HTML.
  const gatewayExactRes = await fetch(`${baseUrl}/study`, {
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: `Bearer ${apiToken}`,
    },
  })
  assert.equal(gatewayExactRes.status, 200)
  assert.ok((await gatewayExactRes.text()).includes('<base href="/study/">'))

  // Unprefixed index.html does NOT inject <base href="/study/">.
  const localHtml = await (await fetch(`${baseUrl}/`, { headers: { cookie } })).text()
  assert.ok(!localHtml.includes('<base href="/study/">'))

  // Wrong Bearer token under X-Forwarded-Prefix without cookie is rejected 401.
  const badBearer = await fetch(`${baseUrl}/api/resources`, {
    headers: {
      'x-forwarded-prefix': '/study',
      authorization: 'Bearer not-the-launch-token',
    },
  })
  assert.equal(badBearer.status, 401)

  // --- 2. Zero-trust boundary check before sharing is enabled (fails closed on remoteViewer!) ---
  const remoteViewerHeaders = {
    'x-forwarded-prefix': '/study',
    'x-forwarded-host': 'library-studio.ts.net:14443',
    'x-forwarded-proto': 'https',
    'x-minnex-gateway-device': 'dev_iphone1',
    'x-minnex-gateway-grant-mode': 'edit',
    authorization: `Bearer ${apiToken}`,
  }

  // While Minnex Node is offline / Study sharing is off, remoteViewer fails closed with 403 app_sharing_disabled
  // while host-local desktop sessions stay 200 OK.
  const deniedWhileOff = await fetch(`${baseUrl}/api/resources`, { headers: remoteViewerHeaders })
  assert.equal(deniedWhileOff.status, 403)
  assert.equal((await deniedWhileOff.json()).error.code, 'app_sharing_disabled')
  assert.equal((await fetch(`${baseUrl}/api/resources`, { headers: { cookie } })).status, 200)

  // --- 3. Live HTTP compression (br, gzip, HEAD, threshold, non-compressible) ---
  const brResources = await rawHttpRequest(port, {
    path: '/api/resources',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'gzip, br' },
  })
  assert.equal(brResources.status, 200)
  assert.equal(brResources.headers['content-encoding'], 'br')
  assert.match(String(brResources.headers.vary ?? ''), /Accept-Encoding/iu)
  assert.equal(Number(brResources.headers['content-length']), brResources.raw.length)
  const decompressedResourcesBr = JSON.parse(brotliDecompressSync(brResources.raw).toString('utf8'))
  assert.ok(Array.isArray(decompressedResourcesBr.resources) && decompressedResourcesBr.resources.length > 10)

  const gzResources = await rawHttpRequest(port, {
    path: '/api/resources',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'gzip' },
  })
  assert.equal(gzResources.status, 200)
  assert.equal(gzResources.headers['content-encoding'], 'gzip')
  assert.equal(Number(gzResources.headers['content-length']), gzResources.raw.length)
  const decompressedResourcesGz = JSON.parse(gunzipSync(gzResources.raw).toString('utf8'))
  assert.equal(decompressedResourcesGz.resources.length, decompressedResourcesBr.resources.length)

  // /api/atlas/world/* carries Vary: Accept-Encoding cleanly.
  const worldStatusRaw = await rawHttpRequest(port, {
    path: '/api/atlas/world/status',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'br, gzip' },
  })
  assert.equal(worldStatusRaw.status, 200)
  assert.match(String(worldStatusRaw.headers.vary ?? ''), /Accept-Encoding/iu)

  // /api/health (< 1024 bytes) stays uncompressed with Vary: Accept-Encoding.
  const smallHealthRaw = await rawHttpRequest(port, {
    path: '/api/health',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'br, gzip' },
  })
  assert.equal(smallHealthRaw.status, 200)
  assert.equal(smallHealthRaw.headers['content-encoding'], undefined)
  assert.match(String(smallHealthRaw.headers.vary ?? ''), /Accept-Encoding/iu)

  // dist/index.html compresses with br and HEAD returns accurate Content-Length with empty body.
  const htmlBr = await rawHttpRequest(port, {
    path: '/',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'br' },
  })
  assert.equal(htmlBr.status, 200)
  assert.equal(htmlBr.headers['content-encoding'], 'br')
  assert.match(String(htmlBr.headers.vary ?? ''), /Accept-Encoding/iu)
  assert.match(String(htmlBr.headers.vary ?? ''), /X-Forwarded-Prefix/iu)
  assert.ok(brotliDecompressSync(htmlBr.raw).toString('utf8').includes('<!doctype html>'))

  const htmlHead = await rawHttpRequest(port, {
    method: 'HEAD',
    path: '/',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'br' },
  })
  assert.equal(htmlHead.status, 200)
  assert.equal(htmlHead.headers['content-encoding'], 'br')
  assert.equal(Number(htmlHead.headers['content-length']), htmlBr.raw.length)
  assert.equal(htmlHead.raw.length, 0)

  // Binary favicon.ico (> 1024 bytes, image/x-icon) is NOT compressed.
  const icoRaw = await rawHttpRequest(port, {
    path: '/favicon.ico',
    headers: { host: `127.0.0.1:${port}`, cookie, 'accept-encoding': 'br, gzip' },
  })
  assert.equal(icoRaw.status, 200)
  assert.equal(icoRaw.headers['content-encoding'], undefined)

  // --- 4. Minnex Node offline vs live Unix-socket pairing & device proxy ---
  const offlineStatus = await (await fetch(`${baseUrl}/api/network/status`, { headers: { cookie } })).json()
  assert.equal(offlineStatus.available, false)
  assert.equal(offlineStatus.reason, 'Minnex Node is not running on this computer.')
  assert.equal(offlineStatus.activePairing, null)
  assert.deepEqual(offlineStatus.devices, [])

  const offlinePair = await fetch(`${baseUrl}/api/network/pair`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(offlinePair.status, 503)
  assert.equal((await offlinePair.json()).error.code, 'node-unavailable')

  // Start mock Minnex.Node on a scratch Unix socket (or Windows named pipe) and register <apps>/node.json.
  const nodeSocket = testIpcSocketPath(scratchRoot, 'node.sock')
  const mockNode = await startMockMinnexNode(nodeSocket)
  context.after(() => mockNode.close())
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'node',
    name: 'Minnex Node',
    kind: 'service',
    version: '0.8.0',
    executable: process.execPath,
    running: {
      pid: process.pid,
      startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      socket: nodeSocket,
    },
  }, { apps: folders.apps })

  const onlineStatus = await (await fetch(`${baseUrl}/api/network/status`, { headers: { cookie } })).json()
  assert.equal(onlineStatus.available, true)
  assert.equal(onlineStatus.remoteViewer, false)
  assert.equal(onlineStatus.viaGateway, false)
  assert.equal(onlineStatus.computerName, 'Library Studio Mac')
  assert.equal(onlineStatus.enabled, false)
  assert.equal(onlineStatus.tlsMode, 'tailscale')
  assert.equal(onlineStatus.trustedByDefault, true)
  assert.equal(onlineStatus.tailscaleEnabled, true)
  assert.equal(onlineStatus.devices.length, 1)
  assert.equal(onlineStatus.devices[0].id, 'dev_iphone1')
  assert.equal(onlineStatus.addresses.length, 2)
  assert.match(onlineStatus.addresses[0].studyPairUrl, /\?app=study$/u)

  // PUT /api/network/settings enables Study sharing (with allowEdits: true) strictly scoped to shareApps["study"].
  const updatedSettings = await (await fetch(`${baseUrl}/api/network/settings`, {
    method: 'PUT',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: true, allowEdits: true, tailscaleOnly: true }),
  })).json()
  assert.equal(updatedSettings.available, true)
  assert.equal(updatedSettings.enabled, true)
  assert.equal(updatedSettings.allowEdits, true)
  assert.equal(updatedSettings.tailscaleOnly, true)
  assert.equal(updatedSettings.requireHttps, true)
  assert.equal('httpPort' in updatedSettings, false)

  // Now that Study sharing is ON over HTTPS, verify remoteViewer read/edit/CSRF/HTTPS/host-admin gates!
  assert.equal((await fetch(`${baseUrl}/api/resources`, { headers: remoteViewerHeaders })).status, 200)
  assert.equal((await fetch(`${baseUrl}/api/atlas/world/status`, { headers: remoteViewerHeaders })).status, 200)

  // Plain HTTP X-Forwarded-Proto is rejected with 403 https_required.
  const httpViewerRejected = await fetch(`${baseUrl}/api/resources`, {
    headers: {
      ...remoteViewerHeaders,
      'x-forwarded-host': '192.168.1.25:14480',
      'x-forwarded-proto': 'http',
    },
  })
  assert.equal(httpViewerRejected.status, 403)
  assert.equal((await httpViewerRejected.json()).error.code, 'https_required')

  // View-only grant cannot mutate even when allowEdits is true (403 edit_grant_required).
  const viewOnlyMutation = await fetch(`${baseUrl}/study/api/library/notebook/notes`, {
    method: 'POST',
    headers: {
      ...remoteViewerHeaders,
      'x-minnex-gateway-grant-mode': 'view',
      origin: 'https://library-studio.ts.net:14443',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title: 'Should fail view-only' }),
  })
  assert.equal(viewOnlyMutation.status, 403)
  assert.equal((await viewOnlyMutation.json()).error.code, 'edit_grant_required')

  // Edit grant + allowEdits + matching HTTPS forwarded Origin succeeds.
  const remoteNoteCreate = await fetch(`${baseUrl}/study/api/library/notebook/notes`, {
    method: 'POST',
    headers: {
      ...remoteViewerHeaders,
      origin: 'https://library-studio.ts.net:14443',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title: 'Remote reading note', body: 'Written from paired phone.' }),
  })
  assert.equal(remoteNoteCreate.status, 201)

  // Wrong Origin on gateway mutation fails 403 invalid-origin (even if it matches loopback).
  const badGatewayOrigin = await fetch(`${baseUrl}/api/library/notebook/notes`, {
    method: 'POST',
    headers: {
      ...remoteViewerHeaders,
      origin: `http://127.0.0.1:${port}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title: 'Should fail' }),
  })
  assert.equal(badGatewayOrigin.status, 403)
  assert.equal((await badGatewayOrigin.json()).error.code, 'invalid-origin')

  // Paired remote viewer is blocked with 403 device_scope_forbidden on ALL host-admin mutations.
  const hostAdminCalls = [
    ['PUT', '/api/network/settings', { enabled: false }],
    ['PUT', '/api/network/computer-name', { computerName: 'Hijacked' }],
    ['POST', '/api/network/pair', {}],
    ['POST', '/api/network/pair/inv_0123456789abcdef/close', {}],
    ['DELETE', '/api/network/pair', null],
    ['PATCH', '/api/network/devices/dev_iphone1', { label: 'Renamed' }],
    ['DELETE', '/api/network/devices/dev_iphone1', null],
    ['POST', '/api/storage/clear-tile-cache', {}],
    ['POST', '/api/apps/photos/open', {}],
  ]
  for (const [method, path, payload] of hostAdminCalls) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...remoteViewerHeaders,
        origin: 'https://library-studio.ts.net:14443',
        ...(payload !== null ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload !== null ? { body: JSON.stringify(payload) } : {}),
    })
    assert.equal(res.status, 403, `${method} ${path} must return 403 for remoteViewer`)
    const body = await res.json()
    assert.equal(body.error.code, 'device_scope_forbidden', `${method} ${path}`)
    assert.equal(body.error.message, 'Host management settings must be changed on the host computer.')
  }

  // PUT /api/network/computer-name
  const renamedComputer = await (await fetch(`${baseUrl}/api/network/computer-name`, {
    method: 'PUT',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ computerName: 'Library Desk Mac' }),
  })).json()
  assert.deepEqual(renamedComputer, { computerName: 'Library Desk Mac' })

  // POST /api/network/pair opens a Study-scoped invite with fragment #code=... and zero ?code= query secrets!
  const pairSession = await (await fetch(`${baseUrl}/api/network/pair`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  })).json()
  assert.equal(pairSession.code, 'ABCD-2345')
  assert.equal(pairSession.inviteId, 'inv_0123456789abcdef')
  assert.equal(pairSession.usageMode, 'single_use')
  assert.equal(pairSession.computerName, 'Library Desk Mac')
  assert.match(pairSession.qrSvg, /^<svg /u)
  assert.equal(pairSession.studyPairUrl, 'https://library-studio.ts.net:14443/pair?app=study&invite=inv_0123456789abcdef#code=ABCD-2345')
  assert.equal(pairSession.addresses.length, 2)
  assert.equal(pairSession.addresses[0].studyPairUrl, 'https://library-studio.local:14443/pair?app=study&invite=inv_0123456789abcdef#code=ABCD-2345')
  assert.equal(pairSession.addresses[1].studyPairUrl, 'https://library-studio.ts.net:14443/pair?app=study&invite=inv_0123456789abcdef#code=ABCD-2345')

  // Host GET /api/network/status sees activePairing; remoteViewer omits sensitive pairing code/QR & devices!
  const hostWhilePairing = await (await fetch(`${baseUrl}/api/network/status`, { headers: { cookie } })).json()
  assert.equal(hostWhilePairing.activePairing.code, 'ABCD-2345')
  assert.equal(hostWhilePairing.activePairing.studyPairUrl, 'https://library-studio.ts.net:14443/pair?app=study&invite=inv_0123456789abcdef#code=ABCD-2345')

  const viewerStatus = await (await fetch(`${baseUrl}/api/network/status`, { headers: remoteViewerHeaders })).json()
  assert.equal(viewerStatus.available, true)
  assert.equal(viewerStatus.remoteViewer, true)
  assert.equal(viewerStatus.viaGateway, true)
  assert.equal(viewerStatus.enabled, true)
  assert.equal(viewerStatus.computerName, 'Library Desk Mac')
  assert.equal(viewerStatus.activePairing, null)
  assert.deepEqual(viewerStatus.devices, [])
  assert.ok(!JSON.stringify(viewerStatus).includes('ABCD-2345'))

  // POST /api/network/pair/:inviteId/close closes the scoped invite.
  const closedInvite = await (await fetch(`${baseUrl}/api/network/pair/inv_0123456789abcdef/close`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })).json()
  assert.deepEqual(closedInvite, { active: false, closedInviteId: 'inv_0123456789abcdef' })

  // DELETE /api/network/pair also closes cleanly.
  const closedPair = await (await fetch(`${baseUrl}/api/network/pair`, {
    method: 'DELETE',
    headers: { cookie, origin: baseUrl },
  })).json()
  assert.deepEqual(closedPair, { active: false })

  // PATCH & DELETE /api/network/devices/:id
  const renamedDevice = await (await fetch(`${baseUrl}/api/network/devices/dev_iphone1`, {
    method: 'PATCH',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ label: 'Study iPad' }),
  })).json()
  assert.equal(renamedDevice.id, 'dev_iphone1')
  assert.equal(renamedDevice.label, 'Study iPad')

  const revokedDevice = await (await fetch(`${baseUrl}/api/network/devices/dev_iphone1`, {
    method: 'DELETE',
    headers: { cookie, origin: baseUrl },
  })).json()
  assert.deepEqual(revokedDevice, { revoked: true, id: 'dev_iphone1' })

  // --- 5. Installed Minnex Apps discovery (/api/apps) & 1-time auth-code handoff (/api/apps/:id/open) ---
  const photosToken = 'photos_secret_launch_token_never_leaked_123456'
  const photosTokenFile = join(scratchRoot, 'photos.token')
  await writeTokenFile(photosTokenFile, photosToken)
  const mockPhotos = await startMockPhotosApp(photosToken)
  context.after(() => mockPhotos.close())

  const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'photos',
    name: 'Minnex Photos',
    kind: 'app',
    version: '1.2.0',
    executable: process.execPath,
    running: { pid: process.pid, startedAt, url: mockPhotos.url, tokenFile: photosTokenFile },
  }, { apps: folders.apps })
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'calendar',
    name: 'Minnex Calendar',
    kind: 'app',
    version: '0.5.0',
    executable: process.execPath,
    running: null,
  }, { apps: folders.apps })
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'atlasapp',
    name: 'Minnex Atlas',
    kind: 'app',
    version: '0.3.0',
    executable: process.execPath,
    running: { pid: 999_999_999, startedAt, url: 'http://127.0.0.1:49199', tokenFile: photosTokenFile },
  }, { apps: folders.apps })
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'user',
    name: 'Minnex User',
    kind: 'service',
    version: '0.4.0',
    executable: process.execPath,
    running: null,
  }, { apps: folders.apps })
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'contacts',
    name: 'Minnex Contacts',
    kind: 'tool',
    version: '0.4.0',
    executable: process.execPath,
    running: null,
  }, { apps: folders.apps })
  await writeFile(join(folders.apps, 'corrupt.json'), '{not valid json', 'utf8')

  const localApps = await (await fetch(`${baseUrl}/api/apps`, { headers: { cookie } })).json()
  assert.equal(localApps.currentApp, 'study')
  assert.equal(localApps.viaGateway, false)
  assert.equal(localApps.remoteViewer, false)
  assert.equal(localApps.computerName, 'Library Desk Mac')
  assert.deepEqual(localApps.apps.map((item) => item.id), ['study', 'photos', 'atlasapp', 'calendar'])
  assert.deepEqual(
    localApps.apps.map((item) => ({ id: item.id, running: item.running, current: item.current, gatewayPath: item.gatewayPath, canOpenLocally: item.canOpenLocally })),
    [
      { id: 'study', running: true, current: true, gatewayPath: '/study/', canOpenLocally: false },
      { id: 'photos', running: true, current: false, gatewayPath: '/photos/', canOpenLocally: true },
      { id: 'atlasapp', running: false, current: false, gatewayPath: '/atlasapp/', canOpenLocally: false },
      { id: 'calendar', running: false, current: false, gatewayPath: '/calendar/', canOpenLocally: false },
    ],
  )

  // Gateway viewer /api/apps sets viaGateway=true, remoteViewer=true, and canOpenLocally=false.
  const gatewayApps = await (await fetch(`${baseUrl}/api/apps`, { headers: remoteViewerHeaders })).json()
  assert.equal(gatewayApps.viaGateway, true)
  assert.equal(gatewayApps.remoteViewer, true)
  assert.equal(gatewayApps.apps.every((item) => item.canOpenLocally === false), true)

  // POST /api/apps/photos/open exchanges 1-time code and NEVER leaks the bearer token!
  const openPhotosRes = await fetch(`${baseUrl}/api/apps/photos/open`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(openPhotosRes.status, 200)
  const openPhotosText = await openPhotosRes.text()
  assert.ok(!openPhotosText.includes(photosToken), 'bearer token must never be returned')
  assert.deepEqual(JSON.parse(openPhotosText), {
    url: `${mockPhotos.url}/auth?code=photos_onetime_code_1`,
  })
  assert.deepEqual(mockPhotos.receivedAuthHeaders, [`Bearer ${photosToken}`])

  // POST /api/apps/calendar/open (not running) -> 503 app-not-running with calm message.
  const openStoppedRes = await fetch(`${baseUrl}/api/apps/calendar/open`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(openStoppedRes.status, 503)
  assert.deepEqual(await openStoppedRes.json(), {
    error: {
      code: 'app-not-running',
      message: 'Minnex Calendar is installed but not currently running.',
    },
  })

  // Stopped Photos returns exact calm message.
  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'photos',
    name: 'Minnex Photos',
    kind: 'app',
    version: '1.2.0',
    executable: process.execPath,
    running: null,
  }, { apps: folders.apps })
  const openStoppedPhotos = await fetch(`${baseUrl}/api/apps/photos/open`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(openStoppedPhotos.status, 503)
  assert.deepEqual(await openStoppedPhotos.json(), {
    error: {
      code: 'app-not-running',
      message: 'Minnex Photos is installed but not currently running.',
    },
  })

  // Invalid app ids rejected cleanly.
  const openSelf = await fetch(`${baseUrl}/api/apps/study/open`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(openSelf.status, 400)
  assert.equal((await openSelf.json()).error.code, 'invalid-app-id')

  const openUnknown = await fetch(`${baseUrl}/api/apps/finance/open`, {
    method: 'POST',
    headers: { cookie, origin: baseUrl, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(openUnknown.status, 404)
  assert.equal((await openUnknown.json()).error.code, 'app-not-installed')
})

test('NodeNetworkService supports MINNEX_NODE_SOCKET override and InstalledAppsService blocks non-loopback endpoints', async (context) => {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'minnex-service-unit-'))
  const socketPath = testIpcSocketPath(scratchRoot, 'override-node.sock')
  const mockNode = await startMockMinnexNode(socketPath)
  context.after(async () => {
    try {
      await mockNode.close()
    } finally {
      await rm(scratchRoot, { recursive: true, force: true })
    }
  })

  const nodeService = new NodeNetworkService({
    appsDir: join(scratchRoot, 'empty-apps'),
    env: { MINNEX_NODE_SOCKET: socketPath },
  })
  const status = await nodeService.getStatus()
  assert.equal(status.available, true)
  assert.equal(status.computerName, 'Library Studio Mac')

  // Verify InstalledAppsService refuses any app record attempting SSRF to a non-loopback host.
  const appsDir = join(scratchRoot, 'apps')
  await mkdir(appsDir, { recursive: true })
  const fakeTokenFile = join(scratchRoot, 'token')
  await writeTokenFile(fakeTokenFile, 'token_value_12345')
  let outboundCalls = 0
  await writeFile(join(appsDir, 'evil.json'), JSON.stringify({
    format: APP_RECORD_FORMAT,
    app: 'evil',
    name: 'Evil App',
    kind: 'app',
    version: '1.0.0',
    executable: process.execPath,
    running: {
      pid: process.pid,
      startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      url: 'http://192.168.1.99:8080',
      tokenFile: fakeTokenFile,
    },
  }), 'utf8')
  const appsService = new InstalledAppsService({
    appsDir,
    requestImpl: async () => {
      outboundCalls += 1
      return { status: 200, headers: {}, text: '{"code":"should-never-happen"}' }
    },
  })
  await assert.rejects(
    () => appsService.openLocalApp('evil'),
    (error) => error?.requestProblem?.status === 502,
  )
  assert.equal(outboundCalls, 0)
})
