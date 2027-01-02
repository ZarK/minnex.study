import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DESKTOP_TARGETS, SERVICES_PINS_FORMAT, readServicesPins, serviceTarget } from '@tjalve/minnex-desktop/build'
import {
  EXCLUDED_REVIEWED_SOURCE_PATTERNS,
  STARTER_BUNDLED_WORK_NAME_FILES,
} from './src/packaged-layout.mjs'

export { DESKTOP_TARGETS, SERVICES_PINS_FORMAT, readServicesPins, serviceTarget }

const DESKTOP_DIR = path.dirname(fileURLToPath(import.meta.url))
export const PLACEHOLDER_SHA256 = '0'.repeat(64)
export const SHA256_PATTERN = /^[0-9a-f]{64}$/
export const REQUIRED_CARRIED_SERVICES = Object.freeze(['node', 'user'])
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function isSemanticVersion(value) {
  return typeof value === 'string' && SEMVER_PATTERN.test(value)
}

function parseRequireCarriedServicesFlag(env) {
  const raw = env?.MINNEX_REQUIRE_CARRIED_SERVICES
  if (raw === undefined || raw === null) return false
  const normalized = String(raw).trim().toLowerCase()
  if (normalized === '' || normalized === '0' || normalized === 'false') return false
  if (normalized === '1' || normalized === 'true') return true
  throw new Error(`Invalid MINNEX_REQUIRE_CARRIED_SERVICES value "${String(raw)}". Expected "1" or "0".`)
}

function readPinnedElectronVersion() {
  try {
    const pkg = JSON.parse(readFileSync(path.join(DESKTOP_DIR, 'package.json'), 'utf8'))
    const version = pkg?.devDependencies?.electron
    return typeof version === 'string' && /^\d+\.\d+\.\d+/.test(version) ? version : undefined
  } catch {
    return undefined
  }
}

export const DEFAULT_STUDY_UPDATES_FEED_URL = 'https://minnex.app/updates/study'
const DEFAULT_STUDY_REVOCATIONS_URL = 'https://minnex.app/updates/revocations.json'
const DEFAULT_STUDY_TIMESTAMP_URL = 'https://minnex.app/updates/study/timestamp.json'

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
 * Resolves Stage 0 vs. Stage 1 auto-update configuration for @tjalve/minnex-desktop.
 * Stage 0 evaluation builds set `updates: null` (zero background update requests).
 * Stage 1 public releases enable the signed hybrid-PQC feed at `https://minnex.app/updates/study`.
 * Validates HTTPS scheme, zero credentials, and identical origin across feed, revocations, and timestamp URLs.
 */
export function resolveDesktopUpdatesConfig(env = process.env) {
  const stage = String(env.MINNEX_RELEASE_STAGE ?? '0').trim()
  const feedUrl = String(env.MINNEX_UPDATE_FEED_URL ?? '').trim()
  const revocationsUrl = String(env.MINNEX_UPDATE_REVOCATIONS_URL ?? '').trim()
  const timestampUrl = String(env.MINNEX_UPDATE_TIMESTAMP_URL ?? '').trim()
  if (stage !== '1' && !feedUrl) return null
  if (feedUrl) {
    const normalizedFeed = feedUrl.replace(/\/+$/u, '')
    const parsedFeed = assertSafeHttpsUpdateUrl(normalizedFeed, 'MINNEX_UPDATE_FEED_URL')
    const derivedTimestamp = normalizedFeed.endsWith('.json')
      ? `${normalizedFeed.slice(0, normalizedFeed.lastIndexOf('/'))}/timestamp.json`
      : `${normalizedFeed}/timestamp.json`
    const parsedRevocations = assertSafeHttpsUpdateUrl(
      revocationsUrl || DEFAULT_STUDY_REVOCATIONS_URL,
      'MINNEX_UPDATE_REVOCATIONS_URL',
    )
    const parsedTimestamp = assertSafeHttpsUpdateUrl(
      timestampUrl || derivedTimestamp,
      'MINNEX_UPDATE_TIMESTAMP_URL',
    )
    if (parsedFeed.origin !== parsedRevocations.origin || parsedFeed.origin !== parsedTimestamp.origin) {
      throw new Error(
        `Cross-origin update URLs are forbidden (feed=${parsedFeed.origin}, revocations=${parsedRevocations.origin}, timestamp=${parsedTimestamp.origin}).`,
      )
    }
    return { url: normalizedFeed }
  }
  if (String(env.MINNEX_UPDATE_PROVIDER ?? '').trim().toLowerCase() === 'github') {
    const owner = String(env.MINNEX_UPDATE_REPO_OWNER ?? 'ZarK').trim() || 'ZarK'
    const repo = String(env.MINNEX_UPDATE_REPO_NAME ?? 'minnex.study').trim() || 'minnex.study'
    return { owner, repo }
  }
  const parsedFeed = assertSafeHttpsUpdateUrl(DEFAULT_STUDY_UPDATES_FEED_URL, 'feedUrl')
  const parsedRevocations = assertSafeHttpsUpdateUrl(
    revocationsUrl || DEFAULT_STUDY_REVOCATIONS_URL,
    'MINNEX_UPDATE_REVOCATIONS_URL',
  )
  const parsedTimestamp = assertSafeHttpsUpdateUrl(
    timestampUrl || DEFAULT_STUDY_TIMESTAMP_URL,
    'MINNEX_UPDATE_TIMESTAMP_URL',
  )
  if (parsedFeed.origin !== parsedRevocations.origin || parsedFeed.origin !== parsedTimestamp.origin) {
    throw new Error(
      `Cross-origin update URLs are forbidden (feed=${parsedFeed.origin}, revocations=${parsedRevocations.origin}, timestamp=${parsedTimestamp.origin}).`,
    )
  }
  return { url: DEFAULT_STUDY_UPDATES_FEED_URL }
}

/**
 * Resolves carried services pack configuration (`{ pins, from }`) when a non-placeholder
 * `services.json` and matching service archives directory exist.
 * Local dev builds degrade gracefully to `null` when binaries are not staged yet;
 * release builds setting `MINNEX_REQUIRE_CARRIED_SERVICES=1` fail loudly if any pin or archive is missing.
 */
export function resolveDesktopServicesConfig(
  env = process.env,
  { projectDir = DESKTOP_DIR, target = null } = {},
) {
  const requireServices = parseRequireCarriedServicesFlag(env)
  const failOrSkip = (reason) => {
    if (requireServices) {
      throw new Error(
        `MINNEX_REQUIRE_CARRIED_SERVICES=1: ${reason} Run scripts/release/stage-carried-services.mjs and set MINNEX_SERVICES_PINS / MINNEX_SERVICES_ARCHIVES_DIR.`,
      )
    }
    return null
  }

  // Prefer build-staged services when present unless explicitly overridden by env.
  const defaultPins = existsSync(path.resolve(projectDir, 'build/services.json'))
    ? 'build/services.json'
    : 'services.json'
  const defaultFrom = existsSync(path.resolve(projectDir, 'build/services-archives'))
    ? 'build/services-archives'
    : 'services-archives'

  const pinsSetting = String(env?.MINNEX_SERVICES_PINS ?? defaultPins).trim() || defaultPins
  const fromSetting = String(env?.MINNEX_SERVICES_ARCHIVES_DIR ?? defaultFrom).trim() || defaultFrom
  const rawTarget = target ?? String(env?.MINNEX_SERVICES_TARGET ?? env?.TARGET_RID ?? '').trim()
  const expectedTarget = rawTarget || null
  if (expectedTarget && !DESKTOP_TARGETS.includes(expectedTarget)) {
    return failOrSkip(
      `unknown carried services target "${expectedTarget}" (expected one of ${DESKTOP_TARGETS.join(', ')}).`,
    )
  }

  const pinsPath = path.resolve(projectDir, pinsSetting)
  const fromPath = path.resolve(projectDir, fromSetting)
  if (!existsSync(pinsPath)) return failOrSkip(`services pins file is missing (${pinsPath}).`)
  if (!existsSync(fromPath)) return failOrSkip(`services archives directory is missing (${fromPath}).`)
  try {
    if (!lstatSync(fromPath).isDirectory()) {
      return failOrSkip(`services archives path is not a directory (${fromPath}).`)
    }
  } catch (error) {
    return failOrSkip(`cannot inspect services archives directory (${fromPath}): ${error?.message ?? String(error)}.`)
  }

  let doc
  try {
    doc = JSON.parse(readFileSync(pinsPath, 'utf8'))
  } catch (error) {
    return failOrSkip(`services pins file is not valid JSON (${pinsPath}): ${error?.message ?? String(error)}.`)
  }
  if (doc?.format !== SERVICES_PINS_FORMAT) {
    return failOrSkip(`services pins file ${pinsPath} must use format "${SERVICES_PINS_FORMAT}".`)
  }
  const services = doc?.services
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    return failOrSkip(`services pins file ${pinsPath} has no services map.`)
  }
  const serviceEntries = Object.entries(services)
  if (serviceEntries.length === 0) {
    return failOrSkip(`services pins file ${pinsPath} declares zero services.`)
  }
  if (requireServices) {
    for (const requiredService of REQUIRED_CARRIED_SERVICES) {
      if (!Object.hasOwn(services, requiredService)) {
        return failOrSkip(`services pins file ${pinsPath} is missing required carried service "${requiredService}".`)
      }
    }
  }

  const validatePin = (serviceName, targetName, pin) => {
    if (
      typeof pin?.sha256 !== 'string'
      || !SHA256_PATTERN.test(pin.sha256)
      || pin.sha256 === PLACEHOLDER_SHA256
    ) {
      return `service "${serviceName}" target "${targetName}" has a placeholder or invalid SHA-256`
    }
    if (
      typeof pin?.archive !== 'string'
      || pin.archive !== path.basename(pin.archive)
      || !pin.archive.endsWith('.tar.gz')
    ) {
      return `service "${serviceName}" target "${targetName}" has an invalid archive filename`
    }
    const archivePath = path.join(fromPath, pin.archive)
    let stat
    try {
      stat = lstatSync(archivePath)
    } catch {
      return `service "${serviceName}" target "${targetName}" is missing archive ${pin.archive} in ${fromPath}`
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return `service "${serviceName}" target "${targetName}" archive ${pin.archive} is not a regular file`
    }
    if (requireServices) {
      const actualSha256 = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
      if (actualSha256 !== pin.sha256) {
        return `service "${serviceName}" target "${targetName}" archive ${pin.archive} SHA-256 mismatch (actual ${actualSha256}, pinned ${pin.sha256})`
      }
    }
    return null
  }

  for (const [serviceName, service] of serviceEntries) {
    if (!isSemanticVersion(service?.version)) {
      return failOrSkip(`service "${serviceName}" in ${pinsPath} has an invalid version.`)
    }
    const targetsMap = service?.targets && typeof service.targets === 'object' ? service.targets : null
    if (!targetsMap) {
      return failOrSkip(`service "${serviceName}" in ${pinsPath} has no targets map.`)
    }
    if (expectedTarget) {
      const pin = targetsMap[expectedTarget]
      if (!pin) return failOrSkip(`service "${serviceName}" in ${pinsPath} is missing target "${expectedTarget}".`)
      const problem = validatePin(serviceName, expectedTarget, pin)
      if (problem) return failOrSkip(`${problem}.`)
    } else {
      const problems = Object.entries(targetsMap).map(([targetName, pin]) => validatePin(serviceName, targetName, pin))
      if (!problems.some((problem) => problem === null)) {
        return failOrSkip(
          problems[0]
            ? `${problems[0]}.`
            : `service "${serviceName}" in ${pinsPath} has no real non-placeholder pinned archive present in ${fromPath}.`,
        )
      }
    }
  }

  return {
    pins: path.isAbsolute(pinsSetting)
      ? pinsSetting
      : path.relative(projectDir, pinsPath).replaceAll('\\', '/'),
    from: path.isAbsolute(fromSetting)
      ? fromSetting
      : path.relative(projectDir, fromPath).replaceAll('\\', '/'),
  }
}

export function studyExtraResources() {
  return [
    {
      from: '../server',
      to: 'server',
      filter: ['**/*'],
    },
    {
      from: '../bin',
      to: 'bin',
      filter: ['**/*'],
    },
    {
      from: '../dist',
      to: 'dist',
      filter: ['**/*', '!library/**'],
    },
    {
      from: '../reviewed-sources',
      to: 'reviewed-sources',
      filter: ['**/*', ...EXCLUDED_REVIEWED_SOURCE_PATTERNS],
    },
    {
      from: '../reviewed-sources/work-names',
      to: 'reviewed-sources/work-names',
      filter: [...STARTER_BUNDLED_WORK_NAME_FILES],
    },
    {
      from: 'build/server-runtime/node_modules',
      to: 'node_modules',
      filter: ['**/*'],
    },
    {
      from: 'build/server-runtime',
      to: '.',
      filter: ['package.json', 'THIRD-PARTY-NOTICES.md', 'storage-contract.json'],
    },
  ]
}

export function createDesktopReleaseConfig(
  env = process.env,
  { projectDir = DESKTOP_DIR, target = null } = {},
) {
  const updates = resolveDesktopUpdatesConfig(env)
  const services = resolveDesktopServicesConfig(env, { projectDir, target })
  const electronVersion = readPinnedElectronVersion()
  const noticesPath = path.resolve(projectDir, 'build', 'notices', 'notices.json')
  return {
    ...(services ? { services } : {}),
    builder: {
      app: 'study',
      productName: 'Minnex Study',
      license: 'AGPL-3.0-or-later',
      linuxCategory: 'Education',
      output: 'release',
      copyright: 'Copyright (c) 2026 Tjalve Aarflot',
      homepage: 'https://minnex.app/study',
      maintainer: 'Tjalve Aarflot <tjalve.github@proton.me>',
      files: [
        'src/**/*.mjs',
        'src/server-lifecycle.mjs',
        'src/update-policy.json',
        'package.json',
        'icons/icon.ico',
        'icons/icon.png',
        'icons/icon.icns',
      ],
      extraResources: studyExtraResources(),
      ...(existsSync(noticesPath) ? { notices: 'build/notices' } : {}),
      electronDist: 'node_modules/electron/dist',
      ...(electronVersion ? { electronVersion } : {}),
      ...(updates ? { updates } : {}),
    },
    asar: {
      required: [
        'src/main.mjs',
        'src/app-updates-manager.mjs',
        'src/application-home.mjs',
        'src/ready-line.mjs',
        'src/server-lifecycle.mjs',
        'src/update-policy.json',
        'node_modules/@tjalve/minnex-desktop/assets/shell-preload.cjs',
      ],
      forbiddenPrefixes: ['build/', 'release/', 'packaged/', '.cache/'],
    },
    versionFiles: ['package.json', '../package.json'],
  }
}

export default createDesktopReleaseConfig()
