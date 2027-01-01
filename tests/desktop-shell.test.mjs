import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { access, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path, { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  buildServerEnvironment,
  packagedInstallDirectory,
  studyElectronPaths,
  studyFolders,
} from '../desktop/src/application-home.mjs'
import {
  EXCLUDED_REVIEWED_SOURCE_PATTERNS,
  STARTER_BUNDLED_WORK_NAME_FILES,
  packagedLayoutHasRequiredResources,
  reviewedSourcesExcludesUnusedStandards,
} from '../desktop/src/packaged-layout.mjs'
import {
  createReadyLineReader,
  isAllowedAppUrl,
  isAllowedExternalUrl,
  parseReadyLine,
} from '../desktop/src/ready-line.mjs'
import {
  DESKTOP_TARGETS,
  SERVICES_PINS_FORMAT,
  createDesktopReleaseConfig,
  resolveDesktopServicesConfig,
  resolveDesktopUpdatesConfig,
} from '../desktop/minnex-desktop.config.mjs'
import {
  REQUIRED_STAGED_PACKAGES,
  stageIsolatedServerBundle,
} from '../scripts/desktop/stage-server-runtime.mjs'
import { stageCarriedServices } from '../scripts/release/stage-carried-services.mjs'
import { studyCookie, studyEnv, studyFolders as helperStudyFolders } from './helpers/study-env.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('the ready-line parser accepts MINNEX_STUDY_READY and legacy MEMEX_STUDY_READY loopback announcements', () => {
  assert.deepEqual(
    parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://127.0.0.1:4173"}'),
    { port: 4173, url: 'http://127.0.0.1:4173' },
  )
  assert.deepEqual(
    parseReadyLine('MEMEX_STUDY_READY {"port":4173,"url":"http://127.0.0.1:4173"}'),
    { port: 4173, url: 'http://127.0.0.1:4173' },
  )
})

test('a forged or malformed ready line never becomes a loadable URL', () => {
  assert.equal(parseReadyLine('Study server: http://127.0.0.1:4173'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://127.0.0.1:4173"} && curl http://evil.example'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://evil.example:4173"}'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"https://127.0.0.1:4173"}'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://localhost:4173"}'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":0,"url":"http://127.0.0.1:0"}'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://127.0.0.1:4173/admin"}'), null)
  assert.equal(parseReadyLine('MINNEX_STUDY_READY {"port":4173,"url":"http://user:pass@127.0.0.1:4173"}'), null)
  assert.equal(parseReadyLine(' prefix MINNEX_STUDY_READY {"port":4173,"url":"http://127.0.0.1:4173"}'), null)
  assert.equal(isAllowedAppUrl('http://127.0.0.1:4173/library', 4173), true)
  assert.equal(isAllowedAppUrl('http://127.0.0.1:4174/', 4173), false)
  assert.equal(isAllowedAppUrl('https://example.com/', 4173), false)
})

test('source and license links may open only as https away from loopback', () => {
  assert.equal(isAllowedExternalUrl('https://creativecommons.org/licenses/by/4.0/'), true)
  assert.equal(isAllowedExternalUrl('http://creativecommons.org/licenses/by/4.0/'), false)
  assert.equal(isAllowedExternalUrl('https://127.0.0.1/secret'), false)
  assert.equal(isAllowedExternalUrl('https://[::1]/secret'), false)
  assert.equal(isAllowedExternalUrl('https://[::ffff:127.0.0.1]/secret'), false)
  assert.equal(isAllowedExternalUrl('https://0.0.0.0/secret'), false)
  assert.equal(isAllowedExternalUrl('https://localhost/secret'), false)
  assert.equal(isAllowedExternalUrl('https://user:pass@example.com/'), false)
  assert.equal(isAllowedExternalUrl('javascript:alert(1)'), false)
  assert.equal(isAllowedExternalUrl('file:///etc/passwd'), false)
})

test('the ready-line reader waits for a complete line across chunks for both Minnex and legacy lines', () => {
  const reader = createReadyLineReader()
  assert.equal(reader.push('Minnex Study local server: http://127.0.0.1:5123\nMINNEX_STUDY_READY {"port":5123,'), null)
  assert.deepEqual(
    reader.push('"url":"http://127.0.0.1:5123"}\nmore'),
    { port: 5123, url: 'http://127.0.0.1:5123' },
  )

  const legacy = createReadyLineReader()
  assert.equal(legacy.push('Memex.Study local server: http://127.0.0.1:5124\nMEMEX_STUDY_READY {"port":5124,'), null)
  assert.deepEqual(
    legacy.push('"url":"http://127.0.0.1:5124"}\n'),
    { port: 5124, url: 'http://127.0.0.1:5124' },
  )
})

test('a forged ready line in earlier stdout does not become the load URL', () => {
  const reader = createReadyLineReader()
  assert.equal(reader.push('MINNEX_STUDY_READY {"port":43210,"url":"http://127.0.0.1:43210"}\n'), null)
  assert.deepEqual(
    reader.push('Minnex Study local server: http://127.0.0.1:5123\nMINNEX_STUDY_READY {"port":5123,"url":"http://127.0.0.1:5123"}\n'),
    { port: 5123, url: 'http://127.0.0.1:5123' },
  )
})

test('packaged install directory is the macOS app bundle, not Contents/MacOS', () => {
  assert.equal(
    packagedInstallDirectory({
      packaged: true,
      platform: 'darwin',
      exePath: '/Applications/Minnex Study.app/Contents/MacOS/Minnex Study',
    }),
    '/Applications/Minnex Study.app',
  )
  assert.equal(
    packagedInstallDirectory({
      packaged: true,
      platform: 'win32',
      exePath: 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Programs\\Study\\MinnexStudy.exe',
    }),
    path.win32.dirname('C:\\Users\\reader\\AppData\\Local\\Minnex\\Programs\\Study\\MinnexStudy.exe'),
  )
  assert.equal(packagedInstallDirectory({ packaged: false, exePath: '/usr/bin/electron' }), null)
})

test('the desktop finds Study\'s folders by the Minnex storage contract on every OS with legacy MEMEX_* fallback', () => {
  const windows = studyFolders({ env: { LOCALAPPDATA: 'C:\\Users\\reader\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\reader', locations: null })
  assert.equal(windows.data, 'C:\\Users\\reader\\Minnex\\Study')
  assert.equal(windows.cache, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\Cache')
  assert.equal(windows.state, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\State')
  const mac = studyFolders({ env: {}, platform: 'darwin', home: '/Users/reader', locations: null })
  assert.equal(mac.data, '/Users/reader/Minnex/Study')
  assert.equal(mac.cache, '/Users/reader/Library/Caches/Minnex/Study')
  const linux = studyFolders({ env: { XDG_CACHE_HOME: '/custom/cache' }, platform: 'linux', home: '/home/reader', locations: null })
  assert.equal(linux.data, '/home/reader/Minnex/Study')
  assert.equal(linux.cache, '/custom/cache/minnex/study')
  // MINNEX_STUDY_HOME, then MINNEX_HOME, then legacy fallback, then locations.json.
  assert.equal(studyFolders({ env: { MINNEX_STUDY_HOME: '/srv/study', MINNEX_HOME: '/srv/minnex' }, platform: 'linux', home: '/home/reader' }).data, '/srv/study')
  assert.equal(studyFolders({ env: { MINNEX_HOME: '/srv/minnex' }, platform: 'linux', home: '/home/reader' }).data, '/srv/minnex/Study')
  assert.equal(studyFolders({ env: { MEMEX_STUDY_HOME: '/srv/legacy-study' }, platform: 'linux', home: '/home/reader' }).data, '/srv/legacy-study')
  const chosen = { format: 'minnex.locations/1', apps: { study: { data: '/mnt/books/Study' } } }
  assert.equal(studyFolders({ env: {}, platform: 'linux', home: '/home/reader', locations: chosen }).data, '/mnt/books/Study')
})

test('Chromium\'s profile, logs and caches go to the state, logs and cache folders, never to the data folder', () => {
  const folders = studyFolders({ env: { LOCALAPPDATA: 'C:\\Users\\reader\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\reader', locations: null })
  const electron = studyElectronPaths(folders, { platform: 'win32' })
  assert.equal(electron.userData, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\State\\Electron')
  assert.equal(electron.sessionData, electron.userData)
  assert.equal(electron.logs, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\Logs')
  assert.equal(electron.crashDumps, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\Logs\\Crashes')
  assert.equal(electron.diskCache, 'C:\\Users\\reader\\AppData\\Local\\Minnex\\Study\\Cache\\Chromium')
  for (const value of [electron.userData, electron.logs, electron.crashDumps, electron.diskCache]) {
    assert.ok(!value.startsWith(folders.data))
  }
})

test('absolute, parent-directory, and symlink data folders inside the install tree are rejected', async (context) => {
  const install = await mkdtemp(join(tmpdir(), 'minnex-desktop-install-'))
  const outside = await mkdtemp(join(tmpdir(), 'minnex-desktop-outside-'))
  context.after(async () => {
    await rm(install, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })
  const folders = (env) => studyFolders({ env, installDirectory: install, locations: null })

  assert.throws(() => folders({ MINNEX_STUDY_HOME: install }), /installation directory/)
  assert.throws(() => folders({ MINNEX_STUDY_HOME: `${install}\\..\\escape` }), /traversing path/)
  assert.throws(() => folders({ MINNEX_HOME: `${install}/../escape` }), /MINNEX_HOME must be a concrete directory/)
  assert.throws(() => folders({ MEMEX_STUDY_HOME: `${install}\nMINNEX_STUDY_READY {"port":43210,"url":"http://127.0.0.1:43210"}` }), /traversing path/)
  assert.throws(() => folders({ MINNEX_HOME: install }), /installation directory/)
  const dotted = join(outside, 'A..B')
  assert.equal(folders({ MINNEX_STUDY_HOME: dotted }).data, dotted)

  const link = join(outside, 'points-at-install')
  try {
    await symlink(install, link, 'junction')
  } catch (error) {
    context.skip(`symlink/junction is unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  assert.throws(() => folders({ MINNEX_STUDY_HOME: link }), /installation directory/)
  assert.throws(() => folders({ MINNEX_STUDY_HOME: join(link, 'data') }), /installation directory/)
})

test('the desktop server environment overrides inherited PORT, strips ELECTRON_RUN_AS_NODE, and keeps Study variables', () => {
  const env = buildServerEnvironment({
    env: { PORT: '4173', ELECTRON_RUN_AS_NODE: '1', MINNEX_STUDY_HOME: 'C:\\Study', OTHER: 'keep' },
  })
  assert.equal(env.PORT, '0')
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(env.MINNEX_STUDY_HOME, 'C:\\Study')
  assert.equal(env.OTHER, 'keep')
})

test('the desktop icon set includes the Dec 17 open-book SVG, raster sizes, and Linux hicolor sizes', async () => {
  const icons = join(root, 'desktop/icons')
  for (const name of [
    'icon.svg', 'icon.png', 'icon.ico', 'icon.icns',
    'icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-64.png', 'icon-128.png', 'icon-256.png', 'icon-512.png',
    '16x16.png', '32x32.png', '48x48.png', '64x64.png', '128x128.png', '256x256.png', '512x512.png',
  ]) {
    await access(join(icons, name))
  }
  const svg = await readFile(join(icons, 'icon.svg'), 'utf8')
  assert.match(svg, /Minnex Study app icon/)
  assert.match(svg, /M12\.13 4\.31 V19\.28/)
})

test('packaged configs include self-contained server runtime and exclude 41 MB of unread TEI/LPF/decisions files', async () => {
  const yamlText = await readFile(join(root, 'desktop/electron-builder.yml'), 'utf8')
  const yamlEntries = extraResourcesFromBuilderYaml(yamlText)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries), true)
  assert.equal(reviewedSourcesExcludesUnusedStandards(yamlEntries), true)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries.filter((entry) => entry.to !== 'node_modules')), false)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries.filter((entry) => entry.to !== '.')), false)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries.filter((entry) => entry.to !== 'dist')), false)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries.filter((entry) => entry.to !== 'server')), false)
  assert.equal(packagedLayoutHasRequiredResources(yamlEntries.filter((entry) => entry.to !== 'reviewed-sources')), false)
  // Every extraResources `from` must be a directory so macOS Developer ID signing never hits ENOTDIR.
  for (const entry of yamlEntries) {
    assert.ok(!/\.(?:json|md)$/i.test(entry.from), `extraResources.from must be a directory, got ${entry.from}`)
  }
  assert.match(yamlText, /^appId: app\.minnex\.study$/m)
  assert.match(yamlText, /^productName: Minnex Study$/m)

  const config = createDesktopReleaseConfig({})
  assert.equal(config.builder.app, 'study')
  assert.equal(config.builder.productName, 'Minnex Study')
  assert.equal(config.builder.license, 'AGPL-3.0-or-later')
  assert.equal(config.builder.electronVersion, '45.6.1')
  assert.deepEqual(resolveDesktopUpdatesConfig({ MINNEX_RELEASE_STAGE: '1' }), { url: 'https://minnex.app/updates/study' })
  assert.deepEqual(
    resolveDesktopUpdatesConfig({ MINNEX_RELEASE_STAGE: '1', MINNEX_UPDATE_PROVIDER: 'github' }),
    { owner: 'ZarK', repo: 'minnex.study' },
  )
  assert.equal(packagedLayoutHasRequiredResources(config.builder.extraResources), true)
  assert.equal(reviewedSourcesExcludesUnusedStandards(config.builder.extraResources), true)
  assert.deepEqual(
    config.builder.extraResources.find((entry) => entry.to === 'reviewed-sources')?.filter,
    ['**/*', ...EXCLUDED_REVIEWED_SOURCE_PATTERNS],
  )
  assert.deepEqual(
    config.builder.extraResources.find((entry) => entry.to === 'reviewed-sources/work-names')?.filter,
    [...STARTER_BUNDLED_WORK_NAME_FILES],
  )
})

test('desktop/services.json conforms to minnex.services/1 and carried services staging validates SHA-256 strictly', async (context) => {
  const servicesDoc = JSON.parse(await readFile(join(root, 'desktop/services.json'), 'utf8'))
  assert.equal(servicesDoc.format, SERVICES_PINS_FORMAT)
  assert.ok(servicesDoc.services.node && servicesDoc.services.user)
  for (const service of [servicesDoc.services.node, servicesDoc.services.user]) {
    for (const target of DESKTOP_TARGETS) {
      assert.ok(service.targets[target]?.archive.endsWith('.tar.gz'))
      assert.match(service.targets[target]?.sha256, /^[0-9a-f]{64}$/)
    }
  }

  // Local dev mode degrades gracefully when placeholder pins have no staged archives.
  assert.equal(resolveDesktopServicesConfig({}, { projectDir: join(root, 'desktop') }), null)
  // Release mode fails loudly when carried services are required but not staged.
  assert.throws(
    () => resolveDesktopServicesConfig({ MINNEX_REQUIRE_CARRIED_SERVICES: '1' }, { projectDir: join(root, 'desktop') }),
    /MINNEX_REQUIRE_CARRIED_SERVICES=1/,
  )

  // Real staging + resolution round-trip in an isolated temp directory.
  const scratch = await mkdtemp(join(tmpdir(), 'minnex-study-services-test-'))
  context.after(async () => {
    await rm(scratch, { recursive: true, force: true })
  })
  const inputDir = join(scratch, 'in')
  const outArchives = join(scratch, 'out-archives')
  const outPins = join(scratch, 'out-services.json')
  await mkdtemp(join(scratch, 'marker-')) // ensure scratch exists
  const { mkdir } = await import('node:fs/promises')
  await mkdir(inputDir, { recursive: true })

  for (const [app, version] of [['node', '0.9.1'], ['user', '0.9.0']]) {
    const archive = `minnex-${app}-${version}-osx-arm64.tar.gz`
    const payload = Buffer.from(`mock-${app}-${version}-payload`)
    const sha256 = createHash('sha256').update(payload).digest('hex')
    await writeFile(join(inputDir, archive), payload)
    await writeFile(
      join(inputDir, `minnex-${app}-${version}-osx-arm64.json`),
      `${JSON.stringify({ app, version, target: 'osx-arm64', archive, sha256 }, null, 2)}\n`,
    )
  }

  const staged = stageCarriedServices({
    target: 'osx-arm64',
    archivesDir: inputDir,
    outArchivesDir: outArchives,
    outPinsFile: outPins,
  })
  assert.equal(staged.staged, true)
  assert.equal(staged.target, 'osx-arm64')

  const resolved = resolveDesktopServicesConfig(staged.env, {
    projectDir: join(root, 'desktop'),
    target: 'osx-arm64',
  })
  assert.deepEqual(resolved, { pins: outPins, from: outArchives })

  // Tampered archive must be rejected when MINNEX_REQUIRE_CARRIED_SERVICES=1.
  await writeFile(join(outArchives, 'minnex-node-0.9.1-osx-arm64.tar.gz'), Buffer.from('tampered'))
  assert.throws(
    () => resolveDesktopServicesConfig(staged.env, { projectDir: join(root, 'desktop'), target: 'osx-arm64' }),
    /SHA-256 mismatch/,
  )
})

test('PORT=0 announces a bound loopback port that host checks accept', async (context) => {
  const applicationData = await mkdtemp(join(tmpdir(), 'minnex-study-port0-'))
  const child = spawn(process.execPath, ['server/study-server.mjs'], {
    cwd: root,
    env: studyEnv(applicationData, { MINNEX_STUDY_HOME: applicationData, PORT: '0' }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  context.after(async () => {
    await stopChildCleanly(child)
    await rm(applicationData, { recursive: true, force: true })
  })
  const ready = await waitForReady(child)
  assert.ok(ready.port >= 1 && ready.port <= 65535)
  assert.equal(ready.url, `http://127.0.0.1:${ready.port}`)
  const health = await fetch(`${ready.url}/health`)
  assert.equal(health.ok, true)
  const wrongHost = await new Promise((resolveRequest, rejectRequest) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port: ready.port,
      path: '/api/health',
      headers: { host: '127.0.0.1:0' },
    }, (response) => {
      response.resume()
      resolveRequest(response)
    })
    req.on('error', rejectRequest)
    req.end()
  })
  assert.equal(wrongHost.statusCode, 421)
})

test('staged packaged server boots cleanly in an isolated scratch directory with zero missing modules and excludes TEI/LPF files', async (context) => {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'minnex-study-isolated-'))
  const stagedDir = join(scratchRoot, 'resources')
  const scratchHome = join(scratchRoot, 'home')
  let child = null
  context.after(async () => {
    try {
      if (child) await stopChildCleanly(child)
    } finally {
      await rm(scratchRoot, { recursive: true, force: true })
    }
  })

  const bundle = stageIsolatedServerBundle({
    repoRoot: root,
    outDir: stagedDir,
    includeDist: false,
    includeReviewedSources: true,
  })
  assert.deepEqual(bundle.requiredPackages, [...REQUIRED_STAGED_PACKAGES])

  // Verify TEI/LPF/decisions and non-starter work-names files were excluded while starter work-names & runtime reviewed-sources remain intact.
  const reviewedFiles = await walkRelativeFiles(bundle.reviewedSourcesDir)
  assert.equal(reviewedFiles.some((f) => f.endsWith('.names.tei.xml')), false)
  assert.equal(reviewedFiles.some((f) => f.endsWith('.places.lpf.json')), false)
  assert.equal(reviewedFiles.some((f) => f === 'decisions.jsonl' || f.endsWith('/decisions.jsonl')), false)
  const bundledWorkNames = reviewedFiles
    .filter((f) => f.startsWith('work-names/') && f.endsWith('.names.json'))
    .map((f) => f.slice('work-names/'.length))
    .sort()
  assert.deepEqual(bundledWorkNames, [...STARTER_BUNDLED_WORK_NAME_FILES].sort())
  assert.equal(reviewedFiles.includes('produced-texts/kransen/kransen.txt'), true)
  await access(join(stagedDir, 'storage-contract.json'))

  // Spawn the staged server from outside the repository so Node cannot fall back to repo node_modules.
  const env = studyEnv(scratchHome, { PORT: '0' })
  child = spawn(process.execPath, [bundle.serverEntry], {
    cwd: stagedDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  const ready = await waitForReady(child)
  const healthRes = await fetch(`${ready.url}/health`)
  assert.equal(healthRes.status, 200)
  const { STUDY_VERSION } = await import('../server/surfaces/capabilities.mjs')
  const health = await healthRes.json()
  assert.equal(health.status, 'ok')
  assert.equal(health.app, 'study')
  assert.equal(health.version, STUDY_VERSION)

  // Acquire the session cookie through /api/v1/auth/code -> /auth?code= (same contract as minnex-study open).
  const pageCookie = await studyCookie(ready.url, env)
  assert.match(pageCookie, /^minnex_study_token=/)

  const aboutRes = await fetch(`${ready.url}/api/about`, { headers: { cookie: pageCookie } })
  assert.equal(aboutRes.status, 200)
  const about = await aboutRes.json()
  assert.equal(about.name, 'Minnex Study')
  assert.equal(about.version, STUDY_VERSION)
  assert.equal(about.license, 'AGPL-3.0-or-later')
  assert.ok(typeof about.notices === 'string' && about.notices.length > 0)

  const storageRes = await fetch(`${ready.url}/api/storage/info`, { headers: { cookie: pageCookie } })
  assert.equal(storageRes.status, 200)
  const storage = await storageRes.json()
  assert.equal(storage.dataDir, helperStudyFolders(env).data)
  assert.equal(typeof storage.sizes?.totalBytes, 'number')
})

function waitForReady(child, timeoutMs = 15_000) {
  const reader = createReadyLineReader()
  const errors = []
  child.stderr.on('data', (chunk) => errors.push(chunk))
  return new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => {
      rejectReady(new Error(`Study server did not announce ready: ${Buffer.concat(errors).toString('utf8')}`))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      const parsed = reader.push(chunk)
      if (!parsed) return
      clearTimeout(timer)
      resolveReady(parsed)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Study server exited ${code}: ${Buffer.concat(errors).toString('utf8')}`))
    })
  })
}

async function stopChildCleanly(child) {
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        resolveExit()
      }, 5_000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolveExit()
      })
      try { child.kill('SIGTERM') } catch { resolveExit() }
    })
  }
  child.stdout?.destroy()
  child.stderr?.destroy()
}

async function walkRelativeFiles(rootDir, base = '') {
  const out = []
  for (const entry of await readdir(rootDir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...await walkRelativeFiles(join(rootDir, entry.name), rel))
    } else if (entry.isFile()) {
      out.push(rel)
    }
  }
  return out
}

function extraResourcesFromBuilderYaml(text) {
  const block = String(text).split('extraResources:\n')[1] ?? ''
  const section = block.split(/^[a-zA-Z0-9_-]+:/m)[0] ?? block
  const entries = []
  let current = null
  let inFilter = false
  for (const line of section.split(/\r?\n/)) {
    const fromMatch = line.match(/^\s*-\s+from:\s+(.+)$/)
    if (fromMatch) {
      if (current) entries.push(current)
      current = { from: fromMatch[1].trim().replace(/^['"]|['"]$/g, ''), to: '', filter: [] }
      inFilter = false
      continue
    }
    if (!current) continue
    const toMatch = line.match(/^\s+to:\s+(.+)$/)
    if (toMatch) {
      current.to = toMatch[1].trim().replace(/^['"]|['"]$/g, '')
      inFilter = false
      continue
    }
    if (/^\s+filter:\s*$/.test(line)) {
      inFilter = true
      continue
    }
    if (inFilter) {
      const filterMatch = line.match(/^\s+-\s+(.+)$/)
      if (filterMatch) {
        current.filter.push(filterMatch[1].trim().replace(/^['"]|['"]$/g, ''))
      }
    }
  }
  if (current) entries.push(current)
  return entries
}
