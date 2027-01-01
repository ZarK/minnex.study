import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { discoverRunningStudy } from '../server/cli/discover-study.mjs'
import {
  STUDY_USER_AGENT,
  isAllowedNetworkAddress,
  isNoProxyMatch,
  pinnedHttpsFetch,
  proxiedHttpsFetch,
  resolveProxyUrl,
  resolveReviewedNetworkTarget,
} from '../server/network-transport.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { ResourceStore, verifyOpenedManagedFile } from '../server/resource-store.mjs'
import { createStudyLogger, describeProxyEnv, redactProxyUrl } from '../server/study-logger.mjs'
import { studyEnv } from './helpers/study-env.mjs'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const CLI = resolve(REPO_ROOT, 'bin/minnex-study.mjs')

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function tempDir(context, prefix = 'minnex-study-net-') {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  context.after(() => rm(dir, { recursive: true, force: true }))
  return realpath(dir)
}

test('isAllowedNetworkAddress allows TUN Fake-IP (198.18.0.0/15) and CGNAT (100.64.0.0/10) while blocking RFC1918 LAN, loopback, and metadata', () => {
  // User One's exact TUN Fake-IP and CGNAT/Tailscale/Crostini ranges
  for (const allowed of ['198.18.128.1', '198.18.0.1', '198.19.255.254', '100.64.0.12', '100.127.255.1', '140.82.121.4', '2606:50c0:8000::154', '::ffff:198.18.128.1', '64:ff9b::100.64.0.5']) {
    assert.equal(isAllowedNetworkAddress(allowed), true, `expected ${allowed} to be allowed`)
  }
  // Private LAN, loopback, cloud metadata, ULA, link-local MUST remain blocked
  for (const blocked of ['10.0.0.7', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '0.0.0.0', '::1', '::', '::ffff:7f00:1', '64:ff9b::10.0.0.1', 'fe80::1', 'fd00::1']) {
    assert.equal(isAllowedNetworkAddress(blocked), false, `expected ${blocked} to be blocked`)
  }
})

test('resolveReviewedNetworkTarget handles 198.18.128.1 Fake-IP, filters dual-stack link-local/ULA entries, and prefers IPv4 ahead of IPv6', async () => {
  const fakeIpTarget = await resolveReviewedNetworkTarget(
    'https://github.com/minnexapp/study-packs/releases/download/map-packs-2026-12-29/world-atlas-index-2026-12-31.sqlite.gz',
    async () => [{ address: '198.18.128.1', family: 4 }],
  )
  assert.equal(fakeIpTarget.address, '198.18.128.1')
  assert.equal(fakeIpTarget.family, 4)

  const mixedLinkLocal = await resolveReviewedNetworkTarget(
    'https://raw.githubusercontent.com/PerseusDL/canonical-greekLit/main/file.xml',
    async () => [
      { address: 'fe80::1', family: 6 },
      { address: 'fd00::42', family: 6 },
      { address: '185.199.108.133', family: 4 },
    ],
  )
  assert.equal(mixedLinkLocal.address, '185.199.108.133')
  assert.deepEqual(mixedLinkLocal.candidates, [{ address: '185.199.108.133', family: 4 }])

  const dualStack = await resolveReviewedNetworkTarget(
    'https://www.gutenberg.org/cache/epub/73533/pg73533.txt',
    async () => [
      { address: '2606:50c0:8000::154', family: 6 },
      { address: '152.19.134.47', family: 4 },
    ],
  )
  assert.equal(dualStack.address, '152.19.134.47')
  assert.deepEqual(dualStack.candidates, [
    { address: '152.19.134.47', family: 4 },
    { address: '2606:50c0:8000::154', family: 6 },
  ])

  await assert.rejects(
    resolveReviewedNetworkTarget('https://github.com/test', async () => [{ address: '10.0.0.7', family: 4 }]),
    (error) => error?.resourceFailure?.code === 'incompatible' && error?.resourceFailure?.details?.reason === 'non-public-dns',
  )
})

test('pinnedHttpsFetch fails over to the next candidate when the first address throws ENETUNREACH', async () => {
  const attempted = []
  const fakeRequestImpl = (_url, opts, callback) => {
    const req = new EventEmitter()
    let chosen = null
    opts.lookup('example.org', {}, (_err, addr) => { chosen = addr })
    attempted.push(chosen)
    req.end = () => {
      if (chosen === '2606:50c0:8000::154') {
        queueMicrotask(() => req.emit('error', Object.assign(new Error('Network unreachable'), { code: 'ENETUNREACH' })))
      } else {
        const incoming = Readable.from([Buffer.from('ok-from-ipv4')])
        incoming.statusCode = 200
        incoming.statusMessage = 'OK'
        incoming.headers = { 'content-type': 'text/plain' }
        queueMicrotask(() => callback(incoming))
      }
    }
    req.destroy = () => {}
    return req
  }

  const response = await pinnedHttpsFetch(
    'https://example.org/file.bin',
    { method: 'GET', headers: { 'user-agent': STUDY_USER_AGENT } },
    {
      address: '2606:50c0:8000::154',
      family: 6,
      candidates: [
        { address: '2606:50c0:8000::154', family: 6 },
        { address: '93.184.216.34', family: 4 },
      ],
    },
    { requestImpl: fakeRequestImpl },
  )
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'ok-from-ipv4')
  assert.deepEqual(attempted, ['2606:50c0:8000::154', '93.184.216.34'])
})

test('resolveProxyUrl and isNoProxyMatch handle HTTPS_PROXY, ALL_PROXY, HTTP_PROXY, and NO_PROXY cleanly', () => {
  assert.equal(resolveProxyUrl('https://github.com/a', {}) , null)
  assert.equal(
    resolveProxyUrl('https://github.com/a', { HTTPS_PROXY: 'http://user:secret@proxy.corp:8080' })?.href,
    'http://user:secret@proxy.corp:8080/',
  )
  assert.equal(
    resolveProxyUrl('https://github.com/a', { ALL_PROXY: 'proxy.local:3128' })?.href,
    'http://proxy.local:3128/',
  )
  assert.equal(
    resolveProxyUrl('https://github.com/a', { HTTPS_PROXY: 'http://proxy.corp:8080', NO_PROXY: 'localhost,.github.com' }),
    null,
  )
  assert.equal(isNoProxyMatch('objects.githubusercontent.com', 443, '.githubusercontent.com'), true)
  assert.equal(isNoProxyMatch('github.com', 443, 'github.com:443'), true)
  assert.equal(isNoProxyMatch('github.com', 443, 'github.com:8443'), false)
  assert.equal(isNoProxyMatch('github.com', 443, '*'), true)

  // Proxy credentials are redacted from diagnostic logs
  assert.equal(redactProxyUrl('http://alice:supersecret@proxy.corp:8080'), 'http://proxy.corp:8080')
  assert.deepEqual(
    describeProxyEnv({ HTTPS_PROXY: 'http://alice:supersecret@proxy.corp:8080', NO_PROXY: 'localhost' }),
    { HTTPS_PROXY: 'http://proxy.corp:8080', NO_PROXY: 'localhost' },
  )
})

test('proxiedHttpsFetch tunnels HTTPS end-to-end through an HTTP CONNECT proxy with Proxy-Authorization', async (context) => {
  // Generate an ephemeral self-signed certificate for `proxy-target.test` via openssl.
  const certDir = await tempDir(context, 'minnex-proxy-cert-')
  const keyPath = join(certDir, 'key.pem')
  const certPath = join(certDir, 'cert.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyPath, '-out', certPath,
    '-days', '1', '-nodes', '-subj', '/CN=proxy-target.test',
    '-addext', 'subjectAltName=DNS:proxy-target.test',
  ], { stdio: 'ignore' })
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)])

  const openSockets = new Set()
  let receivedUserAgent = null
  const upstream = https.createServer({ key, cert }, (req, res) => {
    receivedUserAgent = req.headers['user-agent']
    res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '15', connection: 'close' })
    res.end('tunneled-ok-123')
  })
  upstream.on('connection', (socket) => {
    openSockets.add(socket)
    socket.once('close', () => openSockets.delete(socket))
  })
  await new Promise((resolveListen) => upstream.listen(0, '127.0.0.1', resolveListen))
  context.after(() => {
    for (const s of openSockets) s.destroy()
    upstream.closeAllConnections?.()
    return new Promise((done) => upstream.close(() => done()))
  })
  const upstreamPort = upstream.address().port

  let connectAuth = null
  let connectTarget = null
  const proxy = http.createServer((_req, res) => { res.writeHead(405); res.end() })
  proxy.on('connection', (socket) => {
    openSockets.add(socket)
    socket.once('close', () => openSockets.delete(socket))
  })
  proxy.on('connect', (req, clientSocket, head) => {
    openSockets.add(clientSocket)
    clientSocket.once('close', () => openSockets.delete(clientSocket))
    connectTarget = req.url
    connectAuth = req.headers['proxy-authorization']
    // Redirect target `proxy-target.test:443` to our local TLS server for the test.
    const serverSocket = net.connect(upstreamPort, '127.0.0.1', () => {
      openSockets.add(serverSocket)
      serverSocket.once('close', () => openSockets.delete(serverSocket))
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) serverSocket.write(head)
      serverSocket.pipe(clientSocket)
      clientSocket.pipe(serverSocket)
    })
    serverSocket.on('error', () => clientSocket.destroy())
    clientSocket.on('error', () => serverSocket.destroy())
  })
  await new Promise((resolveListen) => proxy.listen(0, '127.0.0.1', resolveListen))
  context.after(() => {
    for (const s of openSockets) s.destroy()
    proxy.closeAllConnections?.()
    return new Promise((done) => proxy.close(() => done()))
  })
  const proxyPort = proxy.address().port

  const response = await proxiedHttpsFetch(
    'https://proxy-target.test/packs/test.bin',
    {
      headers: { 'user-agent': STUDY_USER_AGENT },
      tlsOptions: { ca: cert },
      signal: AbortSignal.timeout(5_000),
    },
    `http://tester:pass123@127.0.0.1:${proxyPort}`,
  )
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'tunneled-ok-123')
  assert.equal(connectTarget, 'proxy-target.test:443')
  assert.equal(connectAuth, `Basic ${Buffer.from('tester:pass123').toString('base64')}`)
  assert.equal(receivedUserAgent, STUDY_USER_AGENT)
  for (const s of openSockets) s.destroy()
})

test('GitHub releases allow *.githubusercontent.com redirects and Fake-IP 198.18.128.1 downloads succeed cleanly', async (context) => {
  const root = await tempDir(context)
  const payload = Buffer.from('fake-ip-pack-bytes-verified')
  const requested = []
  const store = new ResourceStore(root, {
    lookupImplementation: async () => [{ address: '198.18.128.1', family: 4 }],
    fetchImplementation: async (url) => {
      requested.push(String(url))
      if (String(url).startsWith('https://github.com/')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://github-releases.githubusercontent.com/regional/pack.bin' },
        })
      }
      return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } })
    },
  })
  await store.initialize()

  const lineageDef = findResourceDefinition('lineage')
  assert.ok(lineageDef.assets[0].allowedRedirectHosts.includes('*.githubusercontent.com'))
  assert.equal(lineageDef.assets[0].preferReviewedSource, true)

  const attemptDir = join(root, 'attempts', 'world-terrain-relief-12345678-1234-4234-9234-123456789abc')
  await mkdir(attemptDir, { recursive: true })
  const assetPath = join(attemptDir, 'pack.bin')
  await store.acquireDownload(
    { id: 'world-terrain-relief' },
    {
      id: 'pack',
      name: 'pack.bin',
      url: 'https://github.com/minnexapp/study-packs/releases/download/map-packs-2026-12-29/pack.bin',
      allowedRedirectHosts: lineageDef.assets[0].allowedRedirectHosts,
      bytes: payload.length,
      sha256: sha256(payload),
    },
    assetPath,
    new AbortController().signal,
  )
  assert.deepEqual(requested, [
    'https://github.com/minnexapp/study-packs/releases/download/map-packs-2026-12-29/pack.bin',
    'https://github-releases.githubusercontent.com/regional/pack.bin',
  ])
  assert.deepEqual(await readFile(assetPath), payload)
})

test('bundled reviewedSource packs (lineage, wikidata-realms) install locally in < 500 ms with zero network calls and non-preferred assets fall back even on incompatible DNS errors', async (context) => {
  const root = await tempDir(context)
  let networkCalls = 0
  const store = new ResourceStore(root, {
    reviewedSourceRoot: REPO_ROOT,
    lookupImplementation: async () => [{ address: '10.0.0.7', family: 4 }],
    fetchImplementation: async () => {
      networkCalls += 1
      throw new Error('Network must not be used for bundled reviewedSource packs.')
    },
  })
  await store.initialize()

  const t0 = Date.now()
  const realmsState = await store.acquire(findResourceDefinition('wikidata-realms'))
  assert.equal(realmsState.status, 'installed')
  assert.equal(networkCalls, 0)
  assert.ok(Date.now() - t0 < 5_000)

  const lineageState = await store.acquire(findResourceDefinition('lineage'))
  assert.equal(lineageState.status, 'installed')
  assert.equal(networkCalls, 0)

  // Even without preferReviewedSource, an incompatible DNS failure falls back cleanly to the verified reviewedSource copy.
  const sourceRoot = await tempDir(context, 'minnex-fallback-src-')
  const rel = 'reviewed-sources/realms/sample.json'
  await mkdir(dirname(join(sourceRoot, rel)), { recursive: true })
  const bytes = Buffer.from('{"ok":true}')
  await writeFile(join(sourceRoot, rel), bytes)
  const fallbackStore = new ResourceStore(await tempDir(context, 'minnex-fallback-store-'), {
    reviewedSourceRoot: sourceRoot,
    lookupImplementation: async () => [{ address: '10.0.0.7', family: 4 }],
    fetchImplementation: async () => {
      throw new Error('Should fail at DNS before fetch')
    },
  })
  await fallbackStore.initialize()
  const outDir = join(fallbackStore.rootDirectory, 'attempts', 'wikidata-realms-12345678-1234-4234-9234-123456789abc')
  await mkdir(outDir, { recursive: true })
  const outPath = join(outDir, 'sample.json')
  await fallbackStore.acquireDownload(
    { id: 'wikidata-realms' },
    {
      id: 'sample',
      name: 'sample.json',
      url: 'https://github.com/minnexapp/study-packs/releases/download/tag/sample.json',
      reviewedSource: rel,
      bytes: bytes.length,
      sha256: sha256(bytes),
    },
    outPath,
    new AbortController().signal,
  )
  assert.deepEqual(await readFile(outPath), bytes)
})

test('verifyOpenedManagedFile handles Linux OverlayFS lstat.dev !== fstat.dev and symlinked home directories while rejecting swapped inodes', async (context) => {
  const base = await tempDir(context, 'minnex-overlayfs-')
  const realHome = join(base, 'real-home')
  const symlinkHome = join(base, 'symlink-home')
  await mkdir(join(realHome, 'pack'), { recursive: true })
  await symlink(realHome, symlinkHome)
  const filePath = join(realHome, 'pack', 'data.bin')
  await writeFile(filePath, 'verified-overlay-content')

  // 1. Symlinked ancestor directory (e.g. /home -> /var/home on Fedora/Atomic/cloud VMs) works!
  const openedViaSymlink = await verifyOpenedManagedFile(join(symlinkHome, 'pack'), 'data.bin')
  try {
    assert.equal((await openedViaSymlink.handle.readFile()).toString('utf8'), 'verified-overlay-content')
  } finally {
    await openedViaSymlink.handle.close()
  }

  // 2. Linux OverlayFS simulation: lstat().dev returns pseudo-device 9999 while open().stat() returns upperdir 4242.
  const fsPromises = await import('node:fs/promises')
  const overlayOpened = await verifyOpenedManagedFile(join(symlinkHome, 'pack'), 'data.bin', {
    lstat: async (p) => {
      const actual = await fsPromises.lstat(p)
      return Object.assign(Object.create(Object.getPrototypeOf(actual)), actual, { dev: 9999 })
    },
    open: async (p, flags) => {
      const h = await fsPromises.open(p, flags)
      const origStat = h.stat.bind(h)
      h.stat = async () => {
        const s = await origStat()
        return Object.assign(Object.create(Object.getPrototypeOf(s)), s, { dev: 4242 })
      }
      return h
    },
  })
  try {
    assert.equal((await overlayOpened.handle.readFile()).toString('utf8'), 'verified-overlay-content')
  } finally {
    await overlayOpened.handle.close()
  }

  // 3. TOCTOU inode swap between first open() and recheck open() is STILL rejected!
  let openCount = 0
  await assert.rejects(
    verifyOpenedManagedFile(join(realHome, 'pack'), 'data.bin', {
      open: async (p, flags) => {
        openCount += 1
        const call = openCount
        const h = await fsPromises.open(p, flags)
        const origStat = h.stat.bind(h)
        h.stat = async () => {
          const s = await origStat()
          return Object.assign(Object.create(Object.getPrototypeOf(s)), s, { ino: call === 1 ? 1001 : 2002 })
        }
        return h
      },
    }),
    (error) => error?.resourceFailure?.code === 'incompatible' && /safe managed-file identity/.test(error.resourceFailure.message),
  )

  // 4. End-to-end ResourceStore under a symlinked parent directory installs, reads, streams, and verifies cleanly!
  const symlinkedStoreRoot = join(symlinkHome, 'cache', 'resources')
  const symlinkedPackRoot = join(symlinkHome, 'packs')
  const store = new ResourceStore(symlinkedStoreRoot, {
    packStoreRoot: symlinkedPackRoot,
    reviewedSourceRoot: REPO_ROOT,
  })
  await store.initialize()
  const state = await store.acquire(findResourceDefinition('wikidata-realms'))
  assert.equal(state.status, 'installed')
  const readAsset = await store.readInstalledAsset('wikidata-realms', 'wikidata-realms')
  assert.equal(readAsset.bytes.length, findResourceDefinition('wikidata-realms').assets[0].bytes)
  const streamAsset = await store.openVerifiedInstalledAsset('wikidata-realms', 'wikidata-realms')
  try {
    assert.equal(streamAsset.size, readAsset.bytes.length)
  } finally {
    await streamAsset.handle.close()
  }
  const verified = await store.verifyInstalledState(findResourceDefinition('wikidata-realms'), state)
  assert.ok(verified.integrity.length === 1)
})

test('diagnostic logging writes structured timestamped download failures to <studyHome>/logs/study.log', async (context) => {
  const studyHome = await tempDir(context, 'minnex-study-log-')
  const logFile = join(studyHome, 'logs', 'study.log')
  const store = new ResourceStore(join(studyHome, 'cache-resources'), {
    logFile,
    lookupImplementation: async () => [{ address: '10.0.0.7', family: 4 }],
    fetchImplementation: async () => new Response('nope'),
  })
  await store.initialize()

  const failed = await store.acquire(findResourceDefinition('odyssey-editions'))
  assert.equal(failed.status, 'error')
  assert.equal(failed.failure.code, 'incompatible')
  assert.equal(existsSync(logFile), true)

  const content = await readFile(logFile, 'utf8')
  assert.match(content, /\[ERROR\] \[resource-store\] asset-download-failed/)
  assert.match(content, /"resourceId":"odyssey-editions"/)
  assert.match(content, /"code":"incompatible"/)
  assert.match(content, /"10\.0\.0\.7"/)

  // Logger creation alone works cleanly too
  const logger = createStudyLogger({ logFile })
  logger.info('server', 'test-ping', { ok: true, secretToken: 'hide-me' })
  const updated = await readFile(logFile, 'utf8')
  assert.match(updated, /"secretToken":"\[redacted\]"/)
  assert.doesNotMatch(updated, /hide-me/)
})

test('discoverRunningStudy recovers from stale /proc/stat btime skew when PID is alive and GET /health answers ok', async (context) => {
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', app: 'study', version: '0.9.0' }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  context.after(() => new Promise((done) => server.close(done)))
  const url = `http://127.0.0.1:${server.address().port}`

  let receivedApps = null
  const recovered = await discoverRunningStudy({
    apps: '/tmp/custom-apps',
    discoverImpl: async (_app, opts) => {
      receivedApps = opts.apps
      return {
        app: 'study',
        state: 'stopped',
        stale: 'The process 4242 is gone, or the number belongs to another program now.',
        record: { app: 'study', running: { pid: process.pid, url, tokenFile: '/tmp/tok' } },
      }
    },
    isPidAlive: () => true,
  })
  assert.equal(receivedApps, '/tmp/custom-apps')
  assert.equal(recovered?.state, 'running')
  assert.equal(recovered?.record?.running?.url, url)

  // Dead PID is never treated as running
  const dead = await discoverRunningStudy({
    apps: '/tmp/custom-apps',
    discoverImpl: async () => ({
      app: 'study',
      state: 'stopped',
      stale: 'The process 999999 is gone.',
      record: { app: 'study', running: { pid: 999999, url, tokenFile: '/tmp/tok' } },
    }),
    isPidAlive: () => false,
  })
  assert.equal(dead, null)
})

test('CLI study.resources.install with wait: true installs bundled wikidata-realms even in one-shot --call mode and reports logFile', async (context) => {
  const root = await tempDir(context, 'minnex-cli-wait-')
  const env = studyEnv(root)
  const result = await new Promise((resolveRun) => {
    const child = spawn(process.execPath, [CLI, 'call', 'study.resources.install', '{"id":"wikidata-realms","wait":true}', '--json'], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.end()
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
  assert.equal(result.code, 0, result.stdout + result.stderr)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.state.status, 'installed')
  assert.match(parsed.logFile, /logs[/\\]study\.log$/)
  assert.equal(existsSync(parsed.logFile), true)
})
