import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path, { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  SMOKE_ENV,
  SMOKE_EXPECT_ENV,
  createSmokeEventHandler,
  createSmokeRecorder,
  pageOutcome,
  smokeEventLine,
  smokeFolder,
} from '../desktop/src/smoke.mjs'
import { buildDesktopPkgbuild, writePkgbuilds } from '../scripts/release/generate-pkgbuilds.mjs'
import {
  buildMergedChecksums,
  requiredArtifactsForVersion,
  verifyMergedChecksums,
} from '../scripts/release/merge-checksums.mjs'
import {
  isMergeableUpdaterYamlFilename,
  mergeUpdaterYamlFiles,
  mergeUpdaterYamls,
  parseUpdaterYaml,
} from '../scripts/release/merge-updater-yamls.mjs'
import {
  parseReleaseVersion,
  readCommittedSeries,
  resolveReleaseVersion,
  stampReleaseVersion,
} from '../scripts/release/release-version.mjs'
import {
  expectedReleaseArtifacts,
  resolveRunnerMatrix,
} from '../scripts/release/runner-profiles.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function makeMockWindow({
  title = 'Minnex Study',
  texts = ['Welcome to Minnex Study'],
  pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  captureFailTimes = 0,
  destroyed = false,
} = {}) {
  let textReads = 0
  let captureCalls = 0
  return {
    isDestroyed: () => destroyed,
    getTitle: () => title,
    webContents: {
      async executeJavaScript() {
        const idx = Math.min(textReads, texts.length - 1)
        textReads += 1
        return texts[idx]
      },
      async capturePage() {
        captureCalls += 1
        if (captureCalls <= captureFailTimes) {
          throw new Error('UnknownVizError: transient capture failure')
        }
        return { toPNG: () => pngBytes }
      },
    },
    stats: () => ({ textReads, captureCalls }),
  }
}

test('desktop smoke helpers validate env folder, HTTP 2xx outcomes, and plain-value event lines without cookies', () => {
  assert.equal(SMOKE_ENV, 'MINNEX_DESKTOP_SMOKE')
  assert.equal(SMOKE_EXPECT_ENV, 'MINNEX_DESKTOP_SMOKE_EXPECT')
  assert.equal(smokeFolder({}), null)
  assert.equal(smokeFolder({ [SMOKE_ENV]: '' }), null)
  assert.throws(() => smokeFolder({ [SMOKE_ENV]: 'relative/smoke' }), /must be an absolute path/)
  const abs = join(tmpdir(), 'minnex-study-smoke-check')
  assert.equal(smokeFolder({ [SMOKE_ENV]: abs }), abs)

  assert.deepEqual(pageOutcome(200), { ok: true, status: 200 })
  assert.deepEqual(pageOutcome(204), { ok: true, status: 204 })
  assert.equal(pageOutcome(null).ok, false)
  assert.match(pageOutcome(null).reason, /without an HTTP answer/)
  assert.equal(pageOutcome(401).ok, false)
  assert.equal(pageOutcome(401).status, 401)
  assert.equal(pageOutcome(500).ok, false)
  assert.match(pageOutcome(500).reason, /HTTP 500/)

  const line = smokeEventLine(
    {
      type: 'server-ready',
      announcement: { app: 'study', url: 'http://127.0.0.1:4123', cookie: { name: 'minnex_study_token', value: 'secret' } },
      window: { secretHandle: true },
      status: 200,
    },
    new Date('2026-12-30T12:00:00.000Z'),
  )
  const parsed = JSON.parse(line)
  assert.equal(parsed.at, '2026-12-30T12:00:00.000Z')
  assert.equal(parsed.type, 'server-ready')
  assert.deepEqual(parsed.announcement, { app: 'study', url: 'http://127.0.0.1:4123' })
  assert.equal('window' in parsed, false)
  assert.equal(line.includes('secret'), false)
})

test('desktop smoke recorder waits for expected text, retries capture, writes window.txt/window.png/result.json, and quits', async (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'minnex-study-smoke-pass-'))
  context.after(() => rmSync(folder, { recursive: true, force: true }))

  const info = {
    app: 'study',
    productName: 'Minnex Study',
    version: '0.9.0',
    platform: process.platform,
    arch: process.arch,
    electron: '45.6.1',
  }
  const recorder = createSmokeRecorder(folder, info, {
    expect: 'Minnex Study',
    waitMs: 1_000,
    pollMs: 10,
    captureAttempts: 3,
    captureRetryDelayMs: 5,
  })
  const finishedResults = []
  const handler = createSmokeEventHandler({
    recorder,
    isAllowedUrl: (url) => url.startsWith('http://127.0.0.1:45123/'),
    onFinish: (result) => finishedResults.push(result),
  })

  const win = makeMockWindow({
    texts: ['Starting...', 'Welcome to Minnex Study'],
    captureFailTimes: 1,
  })

  // Shell starting page must be logged without ending the smoke run.
  assert.equal(handler({ type: 'page-loaded', url: 'minnex-shell://app/starting', status: null, window: win }), null)
  assert.equal(existsSync(join(folder, 'result.json')), false)

  // First real app page load completes the smoke run.
  const result = await handler({ type: 'page-loaded', url: 'http://127.0.0.1:45123/', status: 200, window: win })
  assert.equal(result.ok, true)
  assert.equal(result.status, 200)
  assert.equal(result.app, 'study')
  assert.equal(result.productName, 'Minnex Study')
  assert.equal(result.title, 'Minnex Study')
  assert.equal(result.textLength, 'Welcome to Minnex Study'.length)
  assert.equal(finishedResults.length, 1)
  assert.equal(win.stats().textReads, 2)
  assert.equal(win.stats().captureCalls, 2)

  assert.equal(readFileSync(join(folder, 'window.txt'), 'utf8'), 'Welcome to Minnex Study')
  assert.equal(readFileSync(join(folder, 'window.png')).subarray(0, 4).toString('hex'), '89504e47')
  const writtenResult = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
  assert.equal(writtenResult.ok, true)
  const events = readFileSync(join(folder, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(events.map((e) => e.type), ['page-loaded', 'page-loaded'])
})

test('desktop smoke recorder fails cleanly on crash-screen, HTTP 500, missing expected text, and single-instance refusal', async (context) => {
  const scratch = mkdtempSync(join(tmpdir(), 'minnex-study-smoke-fail-'))
  context.after(() => rmSync(scratch, { recursive: true, force: true }))
  const info = { app: 'study', productName: 'Minnex Study', version: '0.9.0', platform: 'linux', arch: 'x64', electron: '45.6.1' }

  // 1. Crash screen records ok: false and triggers finish/quit.
  const crashDir = join(scratch, 'crash')
  const crashRecorder = createSmokeRecorder(crashDir, info, { expect: 'Minnex Study', waitMs: 50, pollMs: 5 })
  let quitCount = 0
  const crashHandler = createSmokeEventHandler({
    recorder: crashRecorder,
    isAllowedUrl: () => false,
    onFinish: () => { quitCount += 1 },
  })
  const crashResult = await crashHandler({
    type: 'crash-screen',
    reason: 'The study server exited before it was ready (1).',
    code: 1,
    window: makeMockWindow({ title: 'Minnex Study', texts: ['Something went wrong'] }),
  })
  assert.equal(crashResult.ok, false)
  assert.match(crashResult.reason, /exited before it was ready/)
  assert.equal(quitCount, 1)
  assert.equal(JSON.parse(readFileSync(join(crashDir, 'result.json'), 'utf8')).ok, false)

  // 2. HTTP 500 on first app page fails.
  const http500Dir = join(scratch, 'http500')
  const http500Recorder = createSmokeRecorder(http500Dir, info, { expect: 'Minnex Study', waitMs: 50, pollMs: 5 })
  const http500Handler = createSmokeEventHandler({
    recorder: http500Recorder,
    isAllowedUrl: (url) => url.startsWith('http://127.0.0.1:5000/'),
  })
  const http500Result = await http500Handler({
    type: 'page-loaded',
    url: 'http://127.0.0.1:5000/',
    status: 500,
    window: makeMockWindow({ texts: ['Internal Server Error'] }),
  })
  assert.equal(http500Result.ok, false)
  assert.equal(http500Result.status, 500)
  assert.match(http500Result.reason, /HTTP 500/)

  // 3. Missing expected text times out and fails.
  const missingExpectDir = join(scratch, 'missing-expect')
  const missingExpectRecorder = createSmokeRecorder(missingExpectDir, info, { expect: 'Minnex Study', waitMs: 40, pollMs: 10 })
  const missingExpectResult = await missingExpectRecorder.finish(
    makeMockWindow({ texts: ['Blank landing text'] }),
    { ok: true, status: 200 },
  )
  assert.equal(missingExpectResult.ok, false)
  assert.match(missingExpectResult.reason, /does not show "Minnex Study"/)

  // 4. Single-instance refusal fails with no window.
  const singleDir = join(scratch, 'single-instance')
  const singleRecorder = createSmokeRecorder(singleDir, info)
  const singleHandler = createSmokeEventHandler({ recorder: singleRecorder, isAllowedUrl: () => false })
  const singleResult = await singleHandler({ type: 'single-instance-refused' })
  assert.equal(singleResult.ok, false)
  assert.match(singleResult.reason, /Another instance/)
})

test('desktop/src/main.mjs wires MINNEX_DESKTOP_SMOKE across page load, crash screen, and single-instance refusal', () => {
  const mainSource = readFileSync(join(REPO_ROOT, 'desktop', 'src', 'main.mjs'), 'utf8')
  assert.match(mainSource, /from '\.\/smoke\.mjs'/)
  assert.match(mainSource, /SMOKE_EXPECT_ENV/)
  assert.match(mainSource, /createSmokeRecorder/)
  assert.match(mainSource, /createSmokeEventHandler/)
  assert.match(mainSource, /win\.webContents\.on\('did-navigate'/)
  assert.match(mainSource, /win\.webContents\.on\('did-finish-load'/)
  assert.match(mainSource, /type: 'page-loaded'/)
  assert.match(mainSource, /type: 'crash-screen'/)
  assert.match(mainSource, /type: 'single-instance-refused'/)
})

test('release-version.mjs resolves 0.9.0 series versions and stamps package.json + desktop/package.json without touching services.json', (context) => {
  const scratch = mkdtempSync(join(tmpdir(), 'minnex-study-relver-'))
  context.after(() => rmSync(scratch, { recursive: true, force: true }))
  mkdirSync(join(scratch, 'desktop'), { recursive: true })

  writeFileSync(join(scratch, 'package.json'), `${JSON.stringify({ name: 'minnex-study', version: '0.9.0' }, null, 2)}\n`)
  writeFileSync(join(scratch, 'desktop', 'package.json'), `${JSON.stringify({ name: 'minnex-study-desktop', version: '0.9.0' }, null, 2)}\n`)
  const servicesBefore = `${JSON.stringify({ format: 'minnex.services/1', services: {} }, null, 2)}\n`
  writeFileSync(join(scratch, 'desktop', 'services.json'), servicesBefore)

  assert.deepEqual(readCommittedSeries(scratch), { major: 0, minor: 9, series: '0.9', baseVersion: '0.9.0' })
  assert.equal(parseReleaseVersion('0.9.1-rc.2').isPrerelease, true)
  assert.throws(() => parseReleaseVersion('v0.9.0'), /without a leading 'v'/)

  const autoFirst = resolveReleaseVersion({ repoRoot: scratch, tags: [] })
  assert.equal(autoFirst.version, '0.9.0')
  assert.equal(autoFirst.tag, 'v0.9.0')
  assert.equal(autoFirst.source, 'auto')

  const autoNext = resolveReleaseVersion({ repoRoot: scratch, tags: ['v0.8.10', 'v0.9.0', 'v0.9.1-rc.1', 'v0.9.2'] })
  assert.equal(autoNext.version, '0.9.3')
  assert.equal(autoNext.tag, 'v0.9.3')

  const tagRes = resolveReleaseVersion({ repoRoot: scratch, refType: 'tag', refName: 'v0.9.1-rc.1' })
  assert.equal(tagRes.version, '0.9.1-rc.1')
  assert.equal(tagRes.isTagRelease, true)
  assert.equal(tagRes.isPrerelease, true)

  assert.throws(
    () => resolveReleaseVersion({ repoRoot: scratch, refType: 'tag', refName: 'v1.0.0' }),
    /does not match committed series 0\.9/,
  )
  assert.throws(
    () => resolveReleaseVersion({ repoRoot: scratch, versionOverride: '0.9.0', tags: ['v0.9.0'], publishDraft: true }),
    /already exists/,
  )

  const stamped = stampReleaseVersion({ repoRoot: scratch, version: '0.9.1' })
  assert.equal(stamped.version, '0.9.1')
  assert.equal(JSON.parse(readFileSync(join(scratch, 'package.json'), 'utf8')).version, '0.9.1')
  assert.equal(JSON.parse(readFileSync(join(scratch, 'desktop', 'package.json'), 'utf8')).version, '0.9.1')
  assert.equal(readFileSync(join(scratch, 'desktop', 'services.json'), 'utf8'), servicesBefore)

  const cliStamp = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'release', 'release-version.mjs'), 'stamp', '--root', scratch, '--version', '0.9.2', '--json'],
    { encoding: 'utf8' },
  )
  assert.equal(cliStamp.status, 0, cliStamp.stderr)
  assert.equal(JSON.parse(cliStamp.stdout).version, '0.9.2')
})

test('runner-profiles.mjs, merge-checksums.mjs, and generate-pkgbuilds.mjs cover all six architectures deterministically', (context) => {
  const gh = resolveRunnerMatrix('github')
  assert.equal(gh.buildDesktop.length, 6)
  assert.equal(gh.smokeRunners.length, 6)
  assert.deepEqual(
    gh.buildDesktop.map((entry) => entry.rid),
    ['linux-x64', 'linux-arm64', 'win-x64', 'win-arm64', 'osx-arm64', 'osx-x64'],
  )
  assert.equal(resolveRunnerMatrix('blacksmith').slots['win-arm64'], 'windows-11-arm')
  assert.deepEqual(
    resolveRunnerMatrix('github', { macosRunner: 'self-hosted', isTagRelease: true }).slots['macos-arm64'],
    ['self-hosted', 'macOS', 'ARM64', 'minnex-release'],
  )

  const catalog = expectedReleaseArtifacts('0.9.0')
  assert.equal(catalog.desktop.length, 12)
  assert.deepEqual(catalog.pkgbuilds, ['minnex-study-bin.PKGBUILD'])

  const bundleDir = mkdtempSync(join(tmpdir(), 'minnex-study-bundle-'))
  context.after(() => rmSync(bundleDir, { recursive: true, force: true }))

  for (const artifact of catalog.desktop) {
    writeFileSync(join(bundleDir, artifact), `mock-bytes:${artifact}\n`, 'utf8')
  }

  const prePkg = buildMergedChecksums(bundleDir, {
    requiredFiles: requiredArtifactsForVersion('0.9.0', { includePkgbuilds: false }),
  })
  assert.equal(prePkg.count, 12)

  const pkgRes = writePkgbuilds({
    outDir: bundleDir,
    version: '0.9.0',
    releaseBaseUrl: 'https://github.com/ZarK/minnex.study/releases/download/v0.9.0',
    checksums: prePkg.checksums,
  })
  assert.ok(existsSync(pkgRes.desktopFile))
  assert.match(pkgRes.desktopText, /^pkgname=minnex-study-bin$/m)
  assert.match(pkgRes.desktopText, /^url="https:\/\/minnex\.app\/study"$/m)
  assert.match(pkgRes.desktopText, /^license=\('AGPL-3\.0-or-later'\)$/m)
  assert.match(pkgRes.desktopText, /Minnex\.Study-0\.9\.0-linux-x64\.pkg\.tar\.zst/)
  assert.match(pkgRes.desktopText, /Minnex\.Study-0\.9\.0-linux-arm64\.pkg\.tar\.zst/)
  assert.match(
    buildDesktopPkgbuild({
      version: '0.9.1-rc.1',
      releaseBaseUrl: 'https://github.com/ZarK/minnex.study/releases/download/v0.9.1-rc.1',
      sha256X64: 'a'.repeat(64),
      sha256Arm64: 'b'.repeat(64),
    }),
    /^pkgver=0\.9\.1_rc\.1$/m,
  )

  const fullSums = buildMergedChecksums(bundleDir, {
    requiredFiles: requiredArtifactsForVersion('0.9.0', { includePkgbuilds: true }),
  })
  assert.equal(fullSums.count, 13)
  const verified = verifyMergedChecksums(bundleDir, {
    requiredFiles: requiredArtifactsForVersion('0.9.0', { includePkgbuilds: true }),
  })
  assert.equal(verified.ok, true)
  assert.equal(verified.verified.length, 13)

  writeFileSync(join(bundleDir, catalog.desktop[0]), 'tampered', 'utf8')
  assert.throws(
    () => verifyMergedChecksums(bundleDir, { requiredFiles: requiredArtifactsForVersion('0.9.0') }),
    /SHA-256 mismatch/,
  )
})

test('.github/workflows/release.yml and ci.yml wire six-arch builds, carried services, Stage 1 updater YAML merge, annotated-tag dereferencing, and sibling SHA pins', () => {
  const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
  for (const needle of [
    'scripts/release/release-version.mjs',
    'scripts/release/runner-profiles.mjs',
    'scripts/release/stage-carried-services.mjs',
    'scripts/release/merge-checksums.mjs',
    'scripts/release/merge-updater-yamls.mjs',
    'scripts/release/generate-pkgbuilds.mjs',
    'scripts/release/run-test-shard.mjs',
    'scripts/desktop/stage-server-runtime.mjs',
    'pnpm run licenses:check',
    'dep-check --repo .',
    'release-check --tag "$RELEASE_TAG"',
    '92452cc87c8b1f2b2eb474db57c63a9e1bed96ad',
    'dab536248850604076e21aca9a26d890cd4bf963',
    '19d37c5a96669143843a2e251f9f2da9910fe6d9',
    '^(latest|beta|rc)(-mac)?\\.yml$',
    'Minnex.Study-${RELEASE_VERSION}-macos-${TARGET_ARCH}.zip',
    'repos/${REPO_SLUG}/git/tags/${obj_sha}',
    'mac-keychain setup',
    'mac-keychain cleanup',
    '--expect "Minnex Study"',
    'actions/attest-build-provenance@',
    'Windows SmartScreen warning:',
    'gh attestation verify <installer-filename> -R ZarK/minnex.study',
    'event_type=study-release-published',
    'repos/Minnexapp/minnex.app/dispatches',
    'static-gates:',
    'test-shards:',
    'shard: [1, 2, 3, 4]',
    'needs: [plan, static-gates]',
    'needs: [plan, static-gates, test-shards, build-desktop, smoke-test]',
  ]) {
    assert.ok(workflow.includes(needle), `release.yml must include ${needle}`)
  }

  const siblingCheckouts = [
    ...workflow.matchAll(
      /repository:\s*\$\{\{\s*github\.repository_owner\s*\}\}\/(minnex\.(?:core|node|user))\s+ref:\s*([0-9a-f]{40})/g,
    ),
  ].map(([, repo, ref]) => [repo, ref])
  assert.deepEqual(siblingCheckouts, [
    ['minnex.core', '92452cc87c8b1f2b2eb474db57c63a9e1bed96ad'],
    ['minnex.core', '92452cc87c8b1f2b2eb474db57c63a9e1bed96ad'],
    ['minnex.node', 'dab536248850604076e21aca9a26d890cd4bf963'],
    ['minnex.user', '19d37c5a96669143843a2e251f9f2da9910fe6d9'],
    ['minnex.core', '92452cc87c8b1f2b2eb474db57c63a9e1bed96ad'],
  ])

  const ciWorkflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.ok(
    ciWorkflow.includes('ZarK/minnex.core/.github/workflows/reusable-ci.yml@92452cc87c8b1f2b2eb474db57c63a9e1bed96ad'),
    'ci.yml must pin reusable-ci.yml to 92452cc87c8b1f2b2eb474db57c63a9e1bed96ad',
  )

  const vendorReadme = readFileSync(join(REPO_ROOT, 'vendor', 'README.md'), 'utf8')
  assert.ok(
    vendorReadme.includes('92452cc87c8b1f2b2eb474db57c63a9e1bed96ad'),
    'vendor/README.md must document minnex.core commit 92452cc87c8b1f2b2eb474db57c63a9e1bed96ad',
  )
  const vendorRows = [
    ...vendorReadme.matchAll(/^\|\s*`(tjalve-minnex-[^`]+\.tgz)`\s*\|[^|]+\|[^|]+\|\s*`([0-9a-f]{64})`\s*\|$/gm),
  ].map(([, file, sha256]) => ({ file, sha256 }))
  assert.equal(vendorRows.length, 5, 'vendor/README.md must list all 5 vendored tarballs')
  for (const { file, sha256 } of vendorRows) {
    const actualSha256 = createHash('sha256').update(readFileSync(join(REPO_ROOT, 'vendor', file))).digest('hex')
    assert.equal(actualSha256, sha256, `vendor/${file} SHA-256 must match vendor/README.md`)
  }
})

test('merge-updater-yamls.mjs deterministically merges Stage 1 multi-arch latest-mac.yml (.zip primary path) and latest.yml manifests', (context) => {
  for (const allowed of ['latest.yml', 'latest-mac.yml', 'beta.yml', 'beta-mac.yml', 'rc.yml', 'rc-mac.yml']) {
    assert.equal(isMergeableUpdaterYamlFilename(allowed), true, `${allowed} should be mergeable`)
  }
  for (const disallowed of ['latest-linux.yml', 'latest-linux-arm64.yml', 'SHA256SUMS.txt', 'Minnex.Study-0.9.2-windows-x64.exe']) {
    assert.equal(isMergeableUpdaterYamlFilename(disallowed), false, `${disallowed} must not be mergeable`)
  }

  const macArm64Yaml = [
    'version: 0.9.2',
    'files:',
    '  - url: Minnex.Study-0.9.2-macos-arm64.zip',
    '    sha512: sha512MacArmZip==',
    '    size: 148001000',
    '  - url: Minnex.Study-0.9.2-macos-arm64.dmg',
    '    sha512: sha512MacArmDmg==',
    '    size: 152002000',
    '    blockMapSize: 161234',
    'path: Minnex.Study-0.9.2-macos-arm64.zip',
    'sha512: sha512MacArmZip==',
    "releaseDate: '2027-01-02T10:00:00.000Z'",
    '',
  ].join('\n')

  const macX64Yaml = [
    'version: 0.9.2',
    'files:',
    '  - url: Minnex.Study-0.9.2-macos-x64.dmg',
    '    sha512: sha512MacX64Dmg==',
    '    size: 158004000',
    '    blockMapSize: 167890',
    '  - url: Minnex.Study-0.9.2-macos-x64.zip',
    '    sha512: sha512MacX64Zip==',
    '    size: 154003000',
    'path: Minnex.Study-0.9.2-macos-x64.dmg',
    'sha512: sha512MacX64Dmg==',
    "releaseDate: '2027-01-02T10:05:00.000Z'",
    '',
  ].join('\n')

  const mergedMacForward = mergeUpdaterYamls([macArm64Yaml, macX64Yaml], { expectedVersion: '0.9.2' })
  const mergedMacReverse = mergeUpdaterYamls([macX64Yaml, macArm64Yaml], { expectedVersion: '0.9.2' })
  assert.equal(mergedMacForward, mergedMacReverse, 'YAML merge must be order-independent')

  const parsedMac = parseUpdaterYaml(mergedMacForward)
  assert.equal(parsedMac.version, '0.9.2')
  assert.equal(parsedMac.releaseDate, '2027-01-02T10:05:00.000Z')
  assert.deepEqual(
    parsedMac.files.map((entry) => entry.url),
    [
      'Minnex.Study-0.9.2-macos-arm64.dmg',
      'Minnex.Study-0.9.2-macos-arm64.zip',
      'Minnex.Study-0.9.2-macos-x64.dmg',
      'Minnex.Study-0.9.2-macos-x64.zip',
    ],
  )
  // Top-level path: MUST select .zip over .dmg when .zip entries are present!
  assert.match(mergedMacForward, /^path: Minnex\.Study-0\.9\.2-macos-x64\.zip$/m)
  assert.match(mergedMacForward, /^sha512: sha512MacX64Zip==$/m)

  // Single-arch arm64 .dmg + .zip merge also selects .zip over .dmg for top-level path.
  const mergedArmOnly = mergeUpdaterYamls([
    [
      'version: 0.9.2',
      'files:',
      '  - url: Minnex.Study-0.9.2-macos-arm64.dmg',
      '    sha512: sha512MacArmDmg==',
      '  - url: Minnex.Study-0.9.2-macos-arm64.zip',
      '    sha512: sha512MacArmZip==',
      'path: Minnex.Study-0.9.2-macos-arm64.dmg',
      'sha512: sha512MacArmDmg==',
    ].join('\n'),
  ])
  assert.match(mergedArmOnly, /^path: Minnex\.Study-0\.9\.2-macos-arm64\.zip$/m)
  assert.match(mergedArmOnly, /^sha512: sha512MacArmZip==$/m)

  // Windows win-x64 + win-arm64 latest.yml merge via file helper and CLI.
  const winX64Yaml = [
    'version: 0.9.2',
    'files:',
    '  - url: Minnex.Study-0.9.2-windows-x64.exe',
    '    sha512: sha512WinX64Exe==',
    '    size: 131000000',
    '    blockMapSize: 138000',
    'path: Minnex.Study-0.9.2-windows-x64.exe',
    'sha512: sha512WinX64Exe==',
    "releaseDate: '2027-01-02T10:01:00.000Z'",
    '',
  ].join('\n')
  const winArm64Yaml = [
    'version: 0.9.2',
    'files:',
    '  - url: Minnex.Study-0.9.2-windows-arm64.exe',
    '    sha512: sha512WinArm64Exe==',
    '    size: 129000000',
    '    blockMapSize: 136000',
    'path: Minnex.Study-0.9.2-windows-arm64.exe',
    'sha512: sha512WinArm64Exe==',
    "releaseDate: '2027-01-02T10:02:00.000Z'",
    '',
  ].join('\n')

  const scratch = mkdtempSync(join(tmpdir(), 'minnex-study-updater-yaml-'))
  context.after(() => rmSync(scratch, { recursive: true, force: true }))
  const bundleDir = join(scratch, 'bundle')
  const incomingDir = join(scratch, 'incoming')
  mkdirSync(bundleDir, { recursive: true })
  mkdirSync(incomingDir, { recursive: true })
  const destWinPath = join(bundleDir, 'latest.yml')
  const srcWinPath = join(incomingDir, 'latest.yml')
  writeFileSync(destWinPath, winArm64Yaml, 'utf8')
  writeFileSync(srcWinPath, winX64Yaml, 'utf8')

  const cliMerge = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'scripts', 'release', 'merge-updater-yamls.mjs'), destWinPath, srcWinPath, '--version', '0.9.2'],
    { encoding: 'utf8' },
  )
  assert.equal(cliMerge.status, 0, cliMerge.stderr)
  const mergedWin = readFileSync(destWinPath, 'utf8')
  const parsedWin = parseUpdaterYaml(mergedWin)
  assert.deepEqual(
    parsedWin.files.map((entry) => entry.url),
    ['Minnex.Study-0.9.2-windows-arm64.exe', 'Minnex.Study-0.9.2-windows-x64.exe'],
  )
  assert.match(mergedWin, /^path: Minnex\.Study-0\.9\.2-windows-x64\.exe$/m)
  assert.match(mergedWin, /^sha512: sha512WinX64Exe==$/m)

  // Rejects version mismatches, conflicting sha512 digests, path traversal, and non-updater filenames.
  assert.throws(
    () => mergeUpdaterYamls([winX64Yaml, winArm64Yaml.replace('version: 0.9.2', 'version: 0.9.3')]),
    /disagree on version/,
  )
  assert.throws(
    () => mergeUpdaterYamls([winX64Yaml], { expectedVersion: '0.9.3' }),
    /disagree on version/,
  )
  assert.throws(
    () => mergeUpdaterYamls([winX64Yaml, winX64Yaml.replaceAll('sha512WinX64Exe==', 'differentSha512==')]),
    /Conflicting sha512 digests/,
  )
  assert.throws(
    () => parseUpdaterYaml('version: 0.9.2\nfiles:\n  - url: ../outside.exe\n    sha512: abc==\n'),
    /outside the release/,
  )
  const badDest = join(bundleDir, 'Minnex.Study-0.9.2-windows-x64.exe')
  writeFileSync(badDest, 'binary', 'utf8')
  assert.throws(
    () => mergeUpdaterYamlFiles(badDest, [srcWinPath]),
    /Refusing to merge non-updater file/,
  )
})

test('public root and contributor docs have zero em-dashes, zero Memex references, valid relative links, and commercial licensing copy', () => {
  const docs = [
    'README.md',
    'PRIVACY.md',
    'SECURITY.md',
    'CONTRIBUTING.md',
    'docs/contributing-corpus.md',
    'docs/creating-packs-and-worlds.md',
  ]
  const commercialLine =
    'For commercial licensing inquiries (for organizations that cannot use AGPL-3.0 or commercial use of Minnex-trained models), contact [licensing@minnex.app](mailto:licensing@minnex.app).'
  const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8')
  assert.ok(readme.includes(commercialLine), 'README.md must include standard commercial licensing inquiry sentence')

  const linkRe = /\[[^\]]*\]\(([^)]+)\)/g
  for (const rel of docs) {
    const full = join(REPO_ROOT, rel)
    const text = readFileSync(full, 'utf8')
    assert.equal(text.includes('\u2014'), false, `${rel} must not contain an em-dash`)
    assert.equal(/\bmemex\b/i.test(text), false, `${rel} must not contain a Memex reference`)
    let match
    while ((match = linkRe.exec(text)) !== null) {
      const target = match[1].trim().split(/\s+/)[0]
      if (/^(?:https?:|mailto:|#)/i.test(target)) continue
      const cleanPath = target.split('#')[0]
      if (!cleanPath) continue
      const resolved = path.resolve(dirname(full), cleanPath)
      assert.equal(existsSync(resolved), true, `Broken relative link in ${rel}: ${target}`)
    }
  }
})
