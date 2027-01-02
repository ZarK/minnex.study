import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { applySecurityPolicyPatch } from '@tjalve/minnex-desktop/server'
import { NodeNetworkService, sendNodeRequest } from '../server/node-network-service.mjs'

function testIpcSocketPath(scratchDir, filename) {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\minnex-study-policy-${randomUUID()}`
  }
  return join(scratchDir, filename)
}

function createInitialPolicy() {
  return {
    format: 'minnex.security-policy/1',
    policyVersion: 1,
    capabilities: {
      runLocal: { enabled: true },
      sendCompute: { enabled: false, localOnlyCategories: ['health_medical'] },
      acceptCompute: {
        enabled: true,
        allowedApps: ['photos'],
        allowedDataCategories: ['media_vision'],
      },
      shareApps: {
        photos: {
          enabled: true,
          app: 'photos',
          libraryId: null,
          allowEdits: false,
          shareGeneration: 2,
        },
        'photos:lib_01': {
          enabled: true,
          app: 'photos',
          libraryId: 'lib_01',
          allowEdits: false,
          shareGeneration: 1,
        },
        study: {
          enabled: false,
          app: 'study',
          libraryId: null,
          allowEdits: true,
          shareGeneration: 3,
        },
      },
      allowRemoteAdmin: { enabled: false },
    },
    transport: {
      requireHttps: true,
      tailscaleEnabled: false,
      tailscaleOnly: false,
      bindAddress: null,
      port: 14443,
    },
    outboundPeers: {},
  }
}

async function readJsonBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

function sendJson(res, status, payload) {
  const text = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

test('NodeNetworkService.updateSettings uses atomic scoped PATCH /v1/network/policy and never overwrites concurrent Photos disablement', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-patch-race-'))
  const socketPath = testIpcSocketPath(scratch, 'node.sock')
  let policyState = createInitialPolicy()
  let computerName = 'Studio Mac'
  const recordedRequests = []
  let onAfterFirstPolicyGet = null

  const nodeServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'GET' && url.pathname === '/v1/network/policy') {
      recordedRequests.push({ method: 'GET', path: '/v1/network/policy' })
      const snapshot = structuredClone(policyState)
      if (onAfterFirstPolicyGet) {
        const hook = onAfterFirstPolicyGet
        onAfterFirstPolicyGet = null
        await hook()
      }
      sendJson(res, 200, snapshot)
      return
    }
    if (req.method === 'PATCH' && url.pathname === '/v1/network/policy') {
      const body = await readJsonBody(req)
      recordedRequests.push({ method: 'PATCH', path: '/v1/network/policy', body })
      const { computerName: nextComputerName, ...policyPatch } = body
      try {
        policyState = applySecurityPolicyPatch(policyState, policyPatch)
        if (typeof nextComputerName === 'string' && nextComputerName.trim()) {
          computerName = nextComputerName.trim()
        }
        sendJson(res, 200, policyState)
      } catch (error) {
        sendJson(res, error?.status ?? 400, {
          error: {
            code: error?.code ?? 'invalid_policy',
            message: error instanceof Error ? error.message : String(error),
          },
        })
      }
      return
    }
    if (req.method === 'PUT' && url.pathname === '/v1/network/policy') {
      const body = await readJsonBody(req)
      recordedRequests.push({ method: 'PUT', path: '/v1/network/policy', body })
      sendJson(res, 500, { error: { code: 'unexpected_put', message: 'PUT should not be called when PATCH succeeds.' } })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/status') {
      sendJson(res, 200, {
        enabled: Boolean(policyState.capabilities.shareApps.study?.enabled),
        listening: true,
        port: policyState.transport.port,
        gatewayUrl: 'https://studio.ts.net:14443',
        computerName,
        tlsMode: 'tailscale',
        trustedByDefault: true,
        tailscaleEnabled: policyState.transport.tailscaleEnabled,
        tailscaleOnly: policyState.transport.tailscaleOnly,
        requireHttps: true,
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/pair') {
      sendJson(res, 200, { active: false, addresses: [] })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/devices') {
      sendJson(res, 200, { devices: [] })
      return
    }
    sendJson(res, 404, { error: { code: 'not_found', message: 'not found' } })
  })

  await new Promise((resolveListen, rejectListen) => {
    nodeServer.once('error', rejectListen)
    nodeServer.listen(socketPath, resolveListen)
  })
  context.after(async () => {
    await new Promise((resolveClose) => nodeServer.close(resolveClose))
    await rm(scratch, { recursive: true, force: true })
  })

  const persistedStates = []
  const svc = new NodeNetworkService({
    appsDir: scratch,
    socketPath,
    savePersistedShareState: async (state) => {
      persistedStates.push(state)
    },
  })

  // Simulate Photos turning sharing OFF concurrently AFTER Study reads GET /v1/network/policy
  // (to resolve omitted `allowEdits`) and BEFORE Study sends its mutation!
  onAfterFirstPolicyGet = async () => {
    const photosPatchRes = await sendNodeRequest({ socket: socketPath }, {
      method: 'PATCH',
      path: '/v1/network/policy',
      body: {
        capabilities: {
          shareApps: {
            photos: {
              enabled: false,
              app: 'photos',
              libraryId: null,
              allowEdits: false,
            },
            'photos:lib_01': {
              enabled: false,
              app: 'photos',
              libraryId: 'lib_01',
              allowEdits: false,
            },
          },
        },
      },
    })
    assert.equal(photosPatchRes.status, 200)
    assert.equal(policyState.capabilities.shareApps.photos.enabled, false)
    assert.equal(policyState.capabilities.shareApps['photos:lib_01'].enabled, false)
  }

  const statusAfterRace = await svc.updateSettings({ enabled: true })
  assert.equal(statusAfterRace.enabled, true)
  assert.equal(statusAfterRace.allowEdits, true)
  assert.equal(statusAfterRace.shareGeneration, 4)

  // Verify Study sent PATCH (never PUT) with ONLY `capabilities.shareApps.study` and no transport/sibling keys!
  const patchCalls = recordedRequests.filter((entry) => entry.method === 'PATCH' && entry.path === '/v1/network/policy')
  assert.equal(patchCalls.length, 2) // 1 from Photos + 1 from Study
  const studyPatchBody = patchCalls[1].body
  assert.deepEqual(Object.keys(studyPatchBody), ['capabilities'])
  assert.deepEqual(Object.keys(studyPatchBody.capabilities), ['shareApps'])
  assert.deepEqual(Object.keys(studyPatchBody.capabilities.shareApps), ['study'])
  assert.equal('photos' in studyPatchBody.capabilities.shareApps, false)
  assert.equal('photos:lib_01' in studyPatchBody.capabilities.shareApps, false)

  // Photos MUST remain disabled (`false`) and acceptCompute MUST remain untouched (`true`)!
  assert.equal(policyState.capabilities.shareApps.photos.enabled, false)
  assert.equal(policyState.capabilities.shareApps['photos:lib_01'].enabled, false)
  assert.equal(policyState.capabilities.shareApps.study.enabled, true)
  assert.equal(policyState.capabilities.shareApps.study.allowEdits, true)
  assert.equal(policyState.capabilities.shareApps.study.shareGeneration, 4)
  assert.equal(policyState.capabilities.acceptCompute.enabled, true)
  assert.deepEqual(persistedStates.at(-1), { enabled: true, allowEdits: true, shareGeneration: 4 })

  // When both `enabled` and `allowEdits` are explicitly provided, Study skips pre-flight GET and sends
  // a single atomic PATCH including normalized transport fields and computerName when supplied.
  recordedRequests.length = 0
  const statusWithTransport = await svc.updateSettings({
    enabled: true,
    allowEdits: false,
    tailscaleOnly: true,
    bindAddress: '0.0.0.0',
    port: 15443,
    computerName: '  Library Mac  ',
  })
  assert.equal(recordedRequests[0].method, 'PATCH')
  assert.deepEqual(recordedRequests[0].body.transport, {
    requireHttps: true,
    tailscaleOnly: true,
    tailscaleEnabled: true,
    bindAddress: null,
    port: 15443,
  })
  assert.equal(recordedRequests[0].body.computerName, 'Library Mac')
  assert.equal(statusWithTransport.allowEdits, false)
  assert.equal(statusWithTransport.shareGeneration, 5)
  assert.equal(statusWithTransport.tailscaleOnly, true)
  assert.equal(statusWithTransport.tailscaleEnabled, true)
  assert.equal(statusWithTransport.computerName, 'Library Mac')
  assert.equal(policyState.capabilities.shareApps.photos.enabled, false)
})

test('NodeNetworkService.updateSettings falls back to PUT /v1/network/policy on PATCH 404/405 and retries up to 2 times on 409 policy_version_conflict', async (context) => {
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-put-409-'))
  const socketPath = testIpcSocketPath(scratch, 'node-fallback.sock')
  let policyState = createInitialPolicy()
  let patchStatus = 405
  let conflictInjectionsRemaining = 2
  let forceAlwaysConflict = false
  let putAttempts = 0

  const nodeServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'PATCH' && url.pathname === '/v1/network/policy') {
      await readJsonBody(req)
      sendJson(res, patchStatus, { error: { code: 'method_not_allowed', message: 'PATCH unsupported' } })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/policy') {
      sendJson(res, 200, structuredClone(policyState))
      return
    }
    if (req.method === 'PUT' && url.pathname === '/v1/network/policy') {
      const body = await readJsonBody(req)
      putAttempts += 1

      // Simulate concurrent policy writes bumping policyVersion between Study's GET and PUT!
      if (conflictInjectionsRemaining > 0) {
        conflictInjectionsRemaining -= 1
        if (conflictInjectionsRemaining === 1) {
          policyState.capabilities.shareApps.photos.enabled = false
          policyState.capabilities.shareApps.photos.shareGeneration += 1
        } else {
          policyState.capabilities.acceptCompute.enabled = false
        }
        policyState.policyVersion += 1
      }

      if (forceAlwaysConflict || body.policyVersion !== policyState.policyVersion) {
        sendJson(res, 409, {
          error: {
            code: 'policy_version_conflict',
            message: `Stale security policy version ${body.policyVersion}; current policyVersion is ${policyState.policyVersion}.`,
          },
        })
        return
      }

      policyState = {
        ...body,
        policyVersion: policyState.policyVersion + 1,
      }
      sendJson(res, 200, policyState)
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/status') {
      sendJson(res, 200, {
        enabled: Boolean(policyState.capabilities.shareApps.study?.enabled),
        listening: true,
        port: 14443,
        gatewayUrl: 'https://studio.ts.net:14443',
        computerName: 'Fallback Mac',
        tlsMode: 'tailscale',
        trustedByDefault: true,
        tailscaleEnabled: policyState.transport.tailscaleEnabled,
        tailscaleOnly: policyState.transport.tailscaleOnly,
        requireHttps: true,
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/pair') {
      sendJson(res, 200, { active: false, addresses: [] })
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/network/devices') {
      sendJson(res, 200, { devices: [] })
      return
    }
    sendJson(res, 404, { error: { code: 'not_found', message: 'not found' } })
  })

  await new Promise((resolveListen, rejectListen) => {
    nodeServer.once('error', rejectListen)
    nodeServer.listen(socketPath, resolveListen)
  })
  context.after(async () => {
    await new Promise((resolveClose) => nodeServer.close(resolveClose))
    await rm(scratch, { recursive: true, force: true })
  })

  const svc = new NodeNetworkService({ appsDir: scratch, socketPath })

  // 1. PATCH returns 405 -> falls back to GET/PUT, hits two 409 conflicts, retries twice, and commits cleanly on attempt 3!
  const updated = await svc.updateSettings({ enabled: true, allowEdits: false })
  assert.equal(putAttempts, 3)
  assert.equal(updated.enabled, true)
  assert.equal(updated.allowEdits, false)
  assert.equal(policyState.policyVersion, 4)
  // Both concurrent mutations made during the 409 retries MUST be preserved!
  assert.equal(policyState.capabilities.shareApps.photos.enabled, false)
  assert.equal(policyState.capabilities.acceptCompute.enabled, false)
  assert.equal(policyState.capabilities.shareApps.study.enabled, true)
  assert.equal(policyState.capabilities.shareApps.study.allowEdits, false)

  // 2. PATCH returns 404 and PUT persistently conflicts (> 2 retries) -> surfaces 409 policy_version_conflict cleanly.
  patchStatus = 404
  putAttempts = 0
  forceAlwaysConflict = true
  await assert.rejects(
    () => svc.updateSettings({ enabled: false }),
    (err) => err?.requestProblem?.status === 409 && err?.requestProblem?.code === 'policy_version_conflict',
  )
  assert.equal(putAttempts, 3)
})
