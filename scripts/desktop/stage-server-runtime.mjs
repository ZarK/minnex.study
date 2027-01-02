#!/usr/bin/env node
/**
 * Stages a self-contained, symlink-free Node.js runtime (`node_modules/` + runtime `package.json`)
 * for Minnex Study's packaged `server/study-server.mjs` and `bin/minnex-study.mjs`.
 *
 * Only the server's runtime packages and their transitive dependencies are included — no frontend
 * build tools, React, Vite, MapLibre, or devDependencies.
 *
 * Usage:
 *   node scripts/desktop/stage-server-runtime.mjs [--out <dir>] [--full-bundle] [--json]
 */
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopBuildEntry = import.meta.resolve('@tjalve/minnex-desktop/build')
const {
  UPDATE_POLICY_FORMAT,
  parseUpdatePolicy,
} = await import(new URL('./update-schemas.js', desktopBuildEntry).href)
const {
  DEFAULT_REVOCATIONS_URL,
  defaultSignedFeedManifestUrl,
  defaultTimestampUrl,
} = await import(new URL('./update-keys.js', desktopBuildEntry).href)

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
export const DEFAULT_RUNTIME_OUT = path.join(DEFAULT_REPO_ROOT, 'desktop', 'build', 'server-runtime')
export const DEFAULT_UPDATE_POLICY_PATH = path.join(DEFAULT_REPO_ROOT, 'desktop', 'src', 'update-policy.json')

/** Direct external runtime packages imported by `server/` and `bin/` (excluding dev-only `vite`). */
export const SERVER_DIRECT_PACKAGES = Object.freeze([
  '@tjalve/minnex-desktop',
  '@tjalve/minnex-packs',
  '@tjalve/minnex-storage',
  '@tjalve/minnex-surfaces',
  '@maplibre/vt-pbf',
  'geojson-vt',
  'zod',
  '@modelcontextprotocol/sdk',
])

/** Required packages verified present at top-level of staged `node_modules/`. */
export const REQUIRED_STAGED_PACKAGES = Object.freeze([
  ...SERVER_DIRECT_PACKAGES,
  '@tjalve/minnex-node-client',
])

import { STARTER_BUNDLED_WORK_NAME_FILES } from '../../desktop/src/packaged-layout.mjs'

const STARTER_WORK_NAME_SET = new Set(STARTER_BUNDLED_WORK_NAME_FILES)

function isExcludedReviewedSource(relativePosixPath) {
  if (
    relativePosixPath.endsWith('.names.tei.xml')
    || relativePosixPath.endsWith('.places.lpf.json')
    || relativePosixPath === 'decisions.jsonl'
    || relativePosixPath.endsWith('/decisions.jsonl')
  ) {
    return true
  }
  if (relativePosixPath.startsWith('work-names/') && relativePosixPath.endsWith('.names.json')) {
    const fileName = relativePosixPath.slice('work-names/'.length)
    return !STARTER_WORK_NAME_SET.has(fileName)
  }
  return false
}

function findPackageDir(fromDir, packageName) {
  let current = path.resolve(fromDir)
  while (true) {
    const candidate = path.join(current, 'node_modules', ...packageName.split('/'), 'package.json')
    if (existsSync(candidate)) {
      return path.dirname(realpathSync(candidate))
    }
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function collectRuntimeGraph(repoRoot, rootPackages) {
  const nodes = new Map() // realDir -> { name, version, realDir, deps: Map<string, string>, rootDirect: boolean, refs: number }
  const byName = new Map() // name -> Set<realDir>

  function visit(fromDir, packageName, { optional = false, rootDirect = false } = {}) {
    const realDir = findPackageDir(fromDir, packageName)
    if (!realDir) {
      if (optional) return null
      throw new Error(`Could not resolve server runtime package "${packageName}" from ${fromDir}. Run \`pnpm install\` first.`)
    }
    let node = nodes.get(realDir)
    if (!node) {
      const pkg = JSON.parse(readFileSync(path.join(realDir, 'package.json'), 'utf8'))
      if (typeof pkg.name !== 'string' || pkg.name.length === 0) {
        throw new Error(`Resolved package at ${realDir} has no valid name in package.json.`)
      }
      node = {
        name: pkg.name,
        version: String(pkg.version ?? '0.0.0'),
        realDir,
        deps: new Map(),
        rootDirect,
        refs: 0,
      }
      nodes.set(realDir, node)
      if (!byName.has(pkg.name)) byName.set(pkg.name, new Set())
      byName.get(pkg.name).add(realDir)

      for (const depName of Object.keys(pkg.dependencies ?? {})) {
        const childDir = visit(realDir, depName, { optional: false })
        if (childDir) node.deps.set(depName, childDir)
      }
      for (const depName of Object.keys(pkg.optionalDependencies ?? {})) {
        const childDir = visit(realDir, depName, { optional: true })
        if (childDir) node.deps.set(depName, childDir)
      }
    }
    if (rootDirect) node.rootDirect = true
    node.refs += 1
    return realDir
  }

  for (const pkgName of rootPackages) {
    visit(repoRoot, pkgName, { optional: false, rootDirect: true })
  }
  return { nodes, byName }
}

function copyPackageTree(sourceDir, targetDir) {
  mkdirSync(targetDir, { recursive: true })
  const entries = readdirSync(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue
    if (entry.name.endsWith('.map')) continue
    const srcPath = path.join(sourceDir, entry.name)
    const dstPath = path.join(targetDir, entry.name)
    const stat = lstatSync(srcPath)
    if (stat.isSymbolicLink()) {
      const real = realpathSync(srcPath)
      const realStat = lstatSync(real)
      if (realStat.isDirectory()) {
        copyPackageTree(real, dstPath)
      } else if (realStat.isFile()) {
        copyFileSync(real, dstPath)
      }
    } else if (stat.isDirectory()) {
      copyPackageTree(srcPath, dstPath)
    } else if (stat.isFile()) {
      copyFileSync(srcPath, dstPath)
    }
  }
}

function assertNoSymlinks(rootDir) {
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) {
        throw new Error(`Staged runtime contains unexpected symlink: ${full}`)
      }
      if (stat.isDirectory()) walk(full)
    }
  }
  walk(rootDir)
}

function copyDirectoryFiltered(sourceDir, targetDir, filterFn = null, baseRelative = '') {
  mkdirSync(targetDir, { recursive: true })
  for (const entry of readdirSync(sourceDir)) {
    const srcPath = path.join(sourceDir, entry)
    const relPosix = baseRelative ? `${baseRelative}/${entry}` : entry
    if (filterFn && !filterFn(relPosix)) continue
    const stat = lstatSync(srcPath)
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink while staging bundle: ${srcPath}`)
    }
    const dstPath = path.join(targetDir, entry)
    if (stat.isDirectory()) {
      copyDirectoryFiltered(srcPath, dstPath, filterFn, relPosix)
    } else if (stat.isFile()) {
      copyFileSync(srcPath, dstPath)
    }
  }
}

function assertSafeHttpsUpdateUrl(rawUrl, label) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid ${label} "${String(rawUrl)}": expected an HTTPS URL.`)
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS ${label} "${rawUrl}": update metadata URLs must use https://.`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Refusing ${label} with embedded credentials.`)
  }
  return parsed
}

/**
 * Resolves and validates the build-baked `minnex.update-policy/1` document from build-time env.
 * Defaults strictly to Stage 0 when `MINNEX_RELEASE_STAGE` and `MINNEX_UPDATE_FEED_URL` are unset.
 * Requires `https://`, zero embedded credentials, and identical origin across feedUrl, revocationsUrl,
 * and timestampUrl.
 */
export function buildDesktopUpdatePolicy(env = process.env) {
  const rawStage = String(env?.MINNEX_RELEASE_STAGE ?? '').trim()
  const rawFeedUrl = String(env?.MINNEX_UPDATE_FEED_URL ?? '').trim()
  const rawRevocationsUrl = String(env?.MINNEX_UPDATE_REVOCATIONS_URL ?? '').trim()
  const rawTimestampUrl = String(env?.MINNEX_UPDATE_TIMESTAMP_URL ?? '').trim()

  let stage
  if (rawStage === '') {
    stage = rawFeedUrl ? 1 : 0
  } else if (rawStage === '0') {
    stage = 0
  } else if (rawStage === '1') {
    stage = 1
  } else {
    throw new Error(`Invalid MINNEX_RELEASE_STAGE "${rawStage}". Expected "0" or "1".`)
  }

  let feedUrl = defaultSignedFeedManifestUrl('study')
  let timestampUrl = defaultTimestampUrl('study')
  if (rawFeedUrl) {
    const normalized = rawFeedUrl.replace(/\/+$/u, '')
    if (normalized.endsWith('.json')) {
      feedUrl = normalized
      const base = normalized.slice(0, normalized.lastIndexOf('/'))
      timestampUrl = `${base}/timestamp.json`
    } else {
      feedUrl = `${normalized}/minnex-update.json`
      timestampUrl = `${normalized}/timestamp.json`
    }
  }
  if (rawTimestampUrl) {
    timestampUrl = rawTimestampUrl
  }
  const revocationsUrl = rawRevocationsUrl || DEFAULT_REVOCATIONS_URL

  const parsedFeed = assertSafeHttpsUpdateUrl(feedUrl, 'feedUrl')
  const parsedRevocations = assertSafeHttpsUpdateUrl(revocationsUrl, 'revocationsUrl')
  const parsedTimestamp = assertSafeHttpsUpdateUrl(timestampUrl, 'timestampUrl')
  if (parsedFeed.origin !== parsedRevocations.origin || parsedFeed.origin !== parsedTimestamp.origin) {
    throw new Error(
      `Cross-origin update policy URLs are forbidden (feed=${parsedFeed.origin}, revocations=${parsedRevocations.origin}, timestamp=${parsedTimestamp.origin}).`,
    )
  }

  return parseUpdatePolicy({
    format: UPDATE_POLICY_FORMAT,
    app: 'study',
    stage,
    feedUrl: parsedFeed.href,
    revocationsUrl: parsedRevocations.href,
    timestampUrl: parsedTimestamp.href,
  })
}

/**
 * Writes the validated build-baked `desktop/src/update-policy.json` before `minnex-desktop pack`.
 */
export function stageDesktopUpdatePolicy({
  repoRoot = DEFAULT_REPO_ROOT,
  policyPath = path.join(path.resolve(repoRoot), 'desktop', 'src', 'update-policy.json'),
  env = process.env,
} = {}) {
  const policy = buildDesktopUpdatePolicy(env)
  const serialized = `${JSON.stringify(policy, null, 2)}\n`
  mkdirSync(path.dirname(policyPath), { recursive: true })
  const existing = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : null
  if (existing !== serialized) {
    writeFileSync(policyPath, serialized, 'utf8')
  }
  return { policyPath, policy }
}

/**
 * Stages `node_modules/` and runtime `package.json` into `outDir`.
 * When `writeUpdatePolicy` is true (default), also writes the validated `desktop/src/update-policy.json`.
 */
export function stageServerRuntime({
  repoRoot = DEFAULT_REPO_ROOT,
  outDir = DEFAULT_RUNTIME_OUT,
  rootPackages = SERVER_DIRECT_PACKAGES,
  env = process.env,
  writeUpdatePolicy = true,
  policyPath = undefined,
} = {}) {
  const resolvedRepo = path.resolve(repoRoot)
  const resolvedOut = path.resolve(outDir)
  const nodeModulesDir = path.join(resolvedOut, 'node_modules')

  const stagedPolicy = writeUpdatePolicy
    ? stageDesktopUpdatePolicy({ repoRoot: resolvedRepo, policyPath, env })
    : null

  const { nodes, byName } = collectRuntimeGraph(resolvedRepo, rootPackages)

  // Pick one hoisted copy per package name (root direct deps win, then highest reference count).
  const hoisted = new Map() // name -> realDir
  for (const [name, candidateDirs] of byName.entries()) {
    const sorted = [...candidateDirs]
      .map((dir) => nodes.get(dir))
      .sort((a, b) => {
        if (a.rootDirect !== b.rootDirect) return a.rootDirect ? -1 : 1
        if (a.refs !== b.refs) return b.refs - a.refs
        return b.version.localeCompare(a.version)
      })
    hoisted.set(name, sorted[0].realDir)
  }

  rmSync(nodeModulesDir, { recursive: true, force: true })
  mkdirSync(nodeModulesDir, { recursive: true })

  const placements = [] // { node, destDir }
  for (const [name, realDir] of [...hoisted.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const destDir = path.join(nodeModulesDir, ...name.split('/'))
    copyPackageTree(realDir, destDir)
    placements.push({ node: nodes.get(realDir), destDir })
  }

  // Place conflicting transitive versions nested inside the dependent's own node_modules/.
  const nestedCount = { count: 0 }
  const seenPlacement = new Set(placements.map((p) => `${p.destDir}::${p.node.realDir}`))
  const queue = [...placements]
  while (queue.length > 0) {
    const { node, destDir } = queue.shift()
    for (const [depName, childRealDir] of node.deps.entries()) {
      if (hoisted.get(depName) === childRealDir) continue
      const nestedDest = path.join(destDir, 'node_modules', ...depName.split('/'))
      const key = `${nestedDest}::${childRealDir}`
      if (seenPlacement.has(key)) continue
      seenPlacement.add(key)
      copyPackageTree(childRealDir, nestedDest)
      nestedCount.count += 1
      queue.push({ node: nodes.get(childRealDir), destDir: nestedDest })
    }
  }

  // Write clean runtime package.json for server/study-server.mjs (`new URL('../package.json', import.meta.url)`).
  const rootManifest = JSON.parse(readFileSync(path.join(resolvedRepo, 'package.json'), 'utf8'))
  const runtimeManifest = {
    name: rootManifest.name,
    version: rootManifest.version,
    private: true,
    type: rootManifest.type ?? 'module',
    license: rootManifest.license,
    engines: rootManifest.engines,
  }
  writeFileSync(path.join(resolvedOut, 'package.json'), `${JSON.stringify(runtimeManifest, null, 2)}\n`, 'utf8')
  const noticesSrc = path.join(resolvedRepo, 'THIRD-PARTY-NOTICES.md')
  if (existsSync(noticesSrc)) {
    copyFileSync(noticesSrc, path.join(resolvedOut, 'THIRD-PARTY-NOTICES.md'))
  }
  const storageContractSrc = path.join(resolvedRepo, 'storage-contract.json')
  if (existsSync(storageContractSrc)) {
    copyFileSync(storageContractSrc, path.join(resolvedOut, 'storage-contract.json'))
  }

  assertNoSymlinks(nodeModulesDir)
  for (const required of REQUIRED_STAGED_PACKAGES) {
    const check = path.join(nodeModulesDir, ...required.split('/'), 'package.json')
    if (!existsSync(check)) {
      throw new Error(`Staged server runtime is missing required package ${required} (${check}).`)
    }
  }

  return {
    outDir: resolvedOut,
    nodeModulesDir,
    packageJsonPath: path.join(resolvedOut, 'package.json'),
    hoistedPackages: hoisted.size,
    nestedPackages: nestedCount.count,
    totalUniquePackages: nodes.size,
    requiredPackages: [...REQUIRED_STAGED_PACKAGES],
    ...(stagedPolicy ? { updatePolicyPath: stagedPolicy.policyPath, updatePolicy: stagedPolicy.policy } : {}),
  }
}

/**
 * Stages a complete standalone resources bundle (server + bin + runtime node_modules + package.json +
 * THIRD-PARTY-NOTICES.md + optional dist + filtered reviewed-sources) into `outDir` for isolated verification.
 */
export function stageIsolatedServerBundle({
  repoRoot = DEFAULT_REPO_ROOT,
  outDir,
  includeDist = true,
  includeReviewedSources = true,
} = {}) {
  if (!outDir) throw new Error('stageIsolatedServerBundle requires outDir.')
  const resolvedRepo = path.resolve(repoRoot)
  const resolvedOut = path.resolve(outDir)
  mkdirSync(resolvedOut, { recursive: true })

  const runtime = stageServerRuntime({
    repoRoot: resolvedRepo,
    outDir: resolvedOut,
    writeUpdatePolicy: false,
  })
  copyDirectoryFiltered(path.join(resolvedRepo, 'server'), path.join(resolvedOut, 'server'))
  copyDirectoryFiltered(path.join(resolvedRepo, 'bin'), path.join(resolvedOut, 'bin'))

  const noticesSrc = path.join(resolvedRepo, 'THIRD-PARTY-NOTICES.md')
  if (existsSync(noticesSrc)) {
    copyFileSync(noticesSrc, path.join(resolvedOut, 'THIRD-PARTY-NOTICES.md'))
  }
  const storageContractSrc = path.join(resolvedRepo, 'storage-contract.json')
  if (existsSync(storageContractSrc)) {
    copyFileSync(storageContractSrc, path.join(resolvedOut, 'storage-contract.json'))
  }

  const distSrc = path.join(resolvedRepo, 'dist')
  if (includeDist && existsSync(distSrc)) {
    copyDirectoryFiltered(
      distSrc,
      path.join(resolvedOut, 'dist'),
      (rel) => rel !== 'library' && !rel.startsWith('library/'),
    )
  }

  const reviewedSrc = path.join(resolvedRepo, 'reviewed-sources')
  if (includeReviewedSources && existsSync(reviewedSrc)) {
    copyDirectoryFiltered(
      reviewedSrc,
      path.join(resolvedOut, 'reviewed-sources'),
      (rel) => !isExcludedReviewedSource(rel),
    )
  }

  return {
    ...runtime,
    serverEntry: path.join(resolvedOut, 'server', 'study-server.mjs'),
    reviewedSourcesDir: path.join(resolvedOut, 'reviewed-sources'),
  }
}

function parseCliArgs(argv) {
  const options = { outDir: DEFAULT_RUNTIME_OUT, fullBundle: false, json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out') {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) throw new Error('Missing value for --out.')
      options.outDir = next
      i += 1
    } else if (arg === '--full-bundle') {
      options.fullBundle = true
    } else if (arg === '--json') {
      options.json = true
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return options
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  try {
    const options = parseCliArgs(process.argv.slice(2))
    const result = options.fullBundle
      ? stageIsolatedServerBundle({ outDir: options.outDir })
      : stageServerRuntime({ outDir: options.outDir })
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    } else {
      console.log(
        `Staged Minnex Study server runtime (${result.hoistedPackages} hoisted, ${result.nestedPackages} nested) -> ${result.outDir}`,
      )
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
