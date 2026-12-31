#!/usr/bin/env node
/**
 * Deterministic license gate and notices generator for Minnex Study.
 * Runs @tjalve/minnex-licenses (own, check, and notices) against minnex-licenses.json
 * and third-party.json, producing deterministic THIRD-PARTY-NOTICES.md, notices.json,
 * and licenses/ directories for desktop packaging and release verification.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
export const EXPECTED_OWN_LICENSE = 'AGPL-3.0-or-later'

function resolveGitPrimaryRepoRoot(repoRoot) {
  try {
    const dotGit = path.join(repoRoot, '.git')
    if (!fs.existsSync(dotGit)) return null
    const stat = fs.statSync(dotGit)
    if (!stat.isFile()) return null
    const content = fs.readFileSync(dotGit, 'utf8')
    const match = /^gitdir:\s*(.+)$/mu.exec(content)
    if (!match) return null
    const worktreeGitDir = path.resolve(repoRoot, match[1].trim())
    const commonDirFile = path.join(worktreeGitDir, 'commondir')
    if (!fs.existsSync(commonDirFile)) return null
    const commonDir = path.resolve(worktreeGitDir, fs.readFileSync(commonDirFile, 'utf8').trim())
    return path.dirname(commonDir)
  } catch {
    return null
  }
}

export function resolveMinnexLicensesBin(repoRoot = REPO_ROOT) {
  const primaryRoot = resolveGitPrimaryRepoRoot(repoRoot)
  const candidates = [
    process.env.MINNEX_LICENSES_BIN,
    process.env.MINNEX_CORE_DIR
      ? path.join(process.env.MINNEX_CORE_DIR, 'packages', 'licenses', 'dist', 'bin.js')
      : null,
    path.join(repoRoot, 'node_modules', '@tjalve', 'minnex-licenses', 'dist', 'bin.js'),
    path.resolve(repoRoot, '..', 'minnex-core', 'packages', 'licenses', 'dist', 'bin.js'),
    path.resolve(repoRoot, '..', 'minnex.core', 'packages', 'licenses', 'dist', 'bin.js'),
    primaryRoot
      ? path.resolve(primaryRoot, '..', 'minnex-core', 'packages', 'licenses', 'dist', 'bin.js')
      : null,
    primaryRoot
      ? path.resolve(primaryRoot, '..', 'minnex.core', 'packages', 'licenses', 'dist', 'bin.js')
      : null,
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  throw new Error(
    'Could not locate @tjalve/minnex-licenses CLI binary. Install @tjalve/minnex-licenses or set MINNEX_CORE_DIR / MINNEX_LICENSES_BIN.',
  )
}

export function resolveElectronDist(repoRoot = REPO_ROOT, explicitDist = null) {
  if (explicitDist) return path.resolve(repoRoot, explicitDist)
  const primaryRoot = resolveGitPrimaryRepoRoot(repoRoot)
  const candidates = [
    process.env.MINNEX_ELECTRON_DIST,
    path.join(repoRoot, 'desktop', 'node_modules', 'electron', 'dist'),
    path.join(repoRoot, 'node_modules', 'electron', 'dist'),
    primaryRoot ? path.join(primaryRoot, 'desktop', 'node_modules', 'electron', 'dist') : null,
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'LICENSES.chromium.html'))) {
      return candidate
    }
  }
  return null
}

/**
 * Verifies the repository's own LICENSE file and package.json license match AGPL-3.0-or-later.
 */
export function runOwnLicenseCheck({
  repoRoot = REPO_ROOT,
  expect = EXPECTED_OWN_LICENSE,
} = {}) {
  const bin = resolveMinnexLicensesBin(repoRoot)
  const child = spawnSync(
    process.execPath,
    [bin, 'own', '--expect', expect, '--repo', repoRoot, '--json'],
    { cwd: repoRoot, encoding: 'utf8' },
  )

  let report = null
  try {
    report = JSON.parse(child.stdout || '{}')
  } catch {
    report = null
  }

  const errors = []
  if (child.status !== 0 || report?.ok !== true) {
    const problems = Array.isArray(report?.problems) ? report.problems : []
    if (problems.length > 0) {
      for (const p of problems) errors.push(`own-license: ${p.file} (${p.detail})`)
    } else {
      errors.push((child.stderr || child.stdout || 'minnex-licenses own check failed').trim())
    }
  }

  return { ok: errors.length === 0, errors, report }
}

/**
 * Runs @tjalve/minnex-licenses own + check against the repository.
 */
export function runLicenseCheck({
  repoRoot = REPO_ROOT,
  configPath = path.join(repoRoot, 'minnex-licenses.json'),
  thirdPartyPath = null,
  electronDist = null,
  electronZip = null,
  expect = EXPECTED_OWN_LICENSE,
} = {}) {
  const own = runOwnLicenseCheck({ repoRoot, expect })
  const bin = resolveMinnexLicensesBin(repoRoot)
  const resolvedDist = electronZip ? null : resolveElectronDist(repoRoot, electronDist)

  const args = [bin, 'check', '--repo', repoRoot, '--json']
  if (configPath && fs.existsSync(configPath)) args.push('--config', configPath)
  if (thirdPartyPath) args.push('--third-party', thirdPartyPath)
  if (resolvedDist) args.push('--electron-dist', resolvedDist)
  if (electronZip) args.push('--electron-zip', path.resolve(repoRoot, electronZip))

  const child = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
  })

  let report = null
  try {
    report = JSON.parse(child.stdout || '{}')
  } catch {
    report = null
  }

  const licenseErrors = []
  if (child.status !== 0) {
    const findings = Array.isArray(report?.findings)
      ? report.findings.filter((f) => f.severity === 'error')
      : []
    if (findings.length > 0) {
      for (const f of findings) {
        licenseErrors.push(`${f.rule}: ${f.key} (${f.detail})`)
      }
    } else {
      licenseErrors.push((child.stderr || child.stdout || 'minnex-licenses check failed').trim())
    }
  }

  const allErrors = [...own.errors, ...licenseErrors]
  return {
    ok: allErrors.length === 0,
    errors: allErrors,
    own: own.report,
    report,
  }
}

/**
 * Generates deterministic THIRD-PARTY-NOTICES.md, notices.json, and licenses/ in outDir.
 */
export function runGenerateNotices({
  outDir,
  repoRoot = REPO_ROOT,
  configPath = path.join(repoRoot, 'minnex-licenses.json'),
  thirdPartyPath = null,
  electronDist = null,
  electronZip = null,
  clean = false,
} = {}) {
  if (!outDir) {
    throw new Error('--out <dir> is required for notices generation.')
  }
  const resolvedOut = path.resolve(repoRoot, outDir)
  if (clean && fs.existsSync(resolvedOut)) {
    fs.rmSync(resolvedOut, { recursive: true, force: true })
  }
  fs.mkdirSync(resolvedOut, { recursive: true })

  const bin = resolveMinnexLicensesBin(repoRoot)
  const resolvedDist = electronZip ? null : resolveElectronDist(repoRoot, electronDist)

  const args = [bin, 'notices', '--repo', repoRoot, '--out', resolvedOut, '--json']
  if (configPath && fs.existsSync(configPath)) args.push('--config', configPath)
  if (thirdPartyPath) args.push('--third-party', thirdPartyPath)
  if (resolvedDist) args.push('--electron-dist', resolvedDist)
  if (electronZip) args.push('--electron-zip', path.resolve(repoRoot, electronZip))

  const child = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  if (child.status !== 0) {
    throw new Error(`minnex-licenses notices failed: ${(child.stderr || child.stdout || '').trim()}`)
  }

  let summary = null
  try {
    summary = JSON.parse(child.stdout || '{}')
  } catch {
    summary = null
  }

  return {
    outDir: resolvedOut,
    noticesMarkdown: path.join(resolvedOut, 'THIRD-PARTY-NOTICES.md'),
    noticesJson: path.join(resolvedOut, 'notices.json'),
    licensesDir: path.join(resolvedOut, 'licenses'),
    summary,
  }
}

function parseCli(argv) {
  const mode = argv[0]
  const opts = { clean: false, json: false }
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out' && i + 1 < argv.length) opts.outDir = argv[++i]
    else if (arg === '--clean') opts.clean = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--config' && i + 1 < argv.length) opts.configPath = argv[++i]
    else if (arg === '--third-party' && i + 1 < argv.length) opts.thirdPartyPath = argv[++i]
    else if (arg === '--electron-dist' && i + 1 < argv.length) opts.electronDist = argv[++i]
    else if (arg === '--electron-zip' && i + 1 < argv.length) opts.electronZip = argv[++i]
    else if (arg === '--expect' && i + 1 < argv.length) opts.expect = argv[++i]
  }
  return { mode, opts }
}

if (
  process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const { mode, opts } = parseCli(process.argv.slice(2))
  if (mode === 'own') {
    const result = runOwnLicenseCheck(opts)
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else if (result.ok) {
      console.log(`Own license check passed (${result.report?.expected ?? EXPECTED_OWN_LICENSE}).`)
    } else {
      for (const err of result.errors) console.error(`ERROR: ${err}`)
    }
    process.exit(result.ok ? 0 : 1)
  } else if (mode === 'check') {
    const result = runLicenseCheck(opts)
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else if (result.ok) {
      console.log(
        `License check passed (${result.report?.components ?? 0} components, 0 errors).`,
      )
    } else {
      for (const err of result.errors) console.error(`ERROR: ${err}`)
    }
    process.exit(result.ok ? 0 : 1)
  } else if (mode === 'notices') {
    const result = runGenerateNotices(opts)
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log(`Generated deterministic notices in ${result.outDir}`)
    }
    process.exit(0)
  } else {
    console.error(
      'Usage: node scripts/licenses/run-licenses.mjs <own|check|notices> [--out <dir>] [--clean] [--electron-dist <dir>] [--json]',
    )
    process.exit(2)
  }
}
