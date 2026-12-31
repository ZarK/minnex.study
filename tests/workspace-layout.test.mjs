// Workspace contract: the app stays at the root, desktop exists as a private Electron
// package, and the Node floor matches node:sqlite without the experimental flag (22.13.0).

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import test from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
const desktopPackage = JSON.parse(readFileSync(join(root, 'desktop/package.json'), 'utf8'))
const websitePackagePath = join(root, 'website/package.json')
const websitePackage = existsSync(websitePackagePath)
  ? JSON.parse(readFileSync(websitePackagePath, 'utf8'))
  : null

const NODE_FLOOR = '22.13.0'

function parseVersion(value) {
  const match = String(value).replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

function versionAtLeast(value, floor) {
  const current = parseVersion(value)
  const required = parseVersion(floor)
  if (!current || !required) return false
  if (current.major !== required.major) return current.major > required.major
  if (current.minor !== required.minor) return current.minor > required.minor
  return current.patch >= required.patch
}

test('root scripts keep the app entry and meaning', () => {
  assert.equal(rootPackage.scripts.dev, 'node server/study-server.mjs --dev')
  assert.equal(rootPackage.scripts.start, 'node server/study-server.mjs')
  // Every test file runs with scratch homes: no test reaches a real ~/Minnex, archive, cache or app record.
  assert.equal(rootPackage.scripts.test, 'node --test --test-concurrency=1 --import ./tests/scratch-homes.mjs tests/*.test.mjs')
  assert.equal(rootPackage.scripts.typecheck, 'tsc --noEmit --pretty false')
  assert.equal(rootPackage.scripts.build, 'tsc --noEmit && vite build && vite build --config vite.library.config.ts')
})

test('engines.node is pinned to the sqlite-without-flag floor and this toolchain satisfies it', () => {
  assert.equal(rootPackage.engines?.node, `>=${NODE_FLOOR}`)
  assert.ok(versionAtLeast(process.version, NODE_FLOOR), `current Node ${process.version} must satisfy >=${NODE_FLOOR}`)
})

test('an engines floor below 22.13.0 is not the workspace contract', () => {
  assert.notEqual(rootPackage.engines?.node, '>=22.5.0')
  assert.notEqual(rootPackage.engines?.node, '>=18')
  assert.equal(versionAtLeast('22.12.0', NODE_FLOOR), false)
  assert.equal(versionAtLeast('22.13.0', NODE_FLOOR), true)
})

test('workspace members include desktop beside the root app', () => {
  assert.match(workspace, /^packages:\n(?:[ \t]+- [^\n]+\n)*[ \t]+- desktop\b/m)
  if (websitePackage) {
    assert.match(workspace, /^packages:\n(?:[ \t]+- [^\n]+\n)*[ \t]+- website\b/m)
  } else {
    assert.doesNotMatch(workspace, /^[ \t]+- website\b/m)
  }
  assert.match(workspace, /allowBuilds:/)
  assert.match(workspace, /electron: true/)
})

function isValidWebsiteScaffold(pkg) {
  return pkg?.private === true
    && typeof pkg.name === 'string'
    && (pkg.name.startsWith('minnex-study-') || pkg.name.startsWith('memex-study-'))
    && typeof pkg.scripts?.build === 'string'
    && /node --eval ["']process\.exit\(0\)["']/.test(pkg.scripts.build)
}

test('optional website scaffold package builds cleanly when present', (context) => {
  if (!websitePackage) {
    context.skip('website scaffold is omitted in the public repository')
    return
  }
  assert.equal(isValidWebsiteScaffold(websitePackage), true)
  const result = spawnSync('pnpm', ['run', 'build'], {
    cwd: join(root, 'website'),
    encoding: 'utf8',
    shell: true,
  })
  assert.equal(result.status, 0, `website build must succeed as a no-op\n${result.stdout}\n${result.stderr}`)
})

test('desktop is a private Electron package with a real packager build', () => {
  assert.equal(desktopPackage.private, true)
  assert.equal(desktopPackage.name, 'minnex-study-desktop')
  assert.equal(desktopPackage.main, 'src/main.mjs')
  assert.equal(desktopPackage.scripts?.dev, 'node scripts/launch.mjs --dev')
  assert.equal(desktopPackage.scripts?.build, 'node ../scripts/desktop/stage-server-runtime.mjs && minnex-desktop pack --dir')
  assert.equal(desktopPackage.devDependencies?.electron, '45.6.1')
  assert.equal(desktopPackage.devDependencies?.['electron-builder'], '26.18.1')
  assert.equal(typeof desktopPackage.dependencies?.['@tjalve/minnex-desktop'], 'string')
  assert.equal(isValidWebsiteScaffold(desktopPackage), false)
})

test('a website package without private or a quoted no-op build fails the contract', () => {
  assert.equal(isValidWebsiteScaffold({ name: 'minnex-study-website', scripts: { build: 'node --eval "process.exit(0)"' } }), false)
  assert.equal(isValidWebsiteScaffold({ name: 'minnex-study-website', private: true, scripts: {} }), false)
  assert.equal(isValidWebsiteScaffold({ name: 'minnex-study-website', private: true, scripts: { build: 'node --eval process.exit(0)' } }), false)
  assert.equal(isValidWebsiteScaffold({ name: 'other', private: true, scripts: { build: 'node --eval "process.exit(0)"' } }), false)
})
