import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path, { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { electronPaths, locationsFilePath, minnexPaths, readLocationsSync } from '@tjalve/minnex-storage'

const LEGACY_ENV_FALLBACKS = [
  ['MINNEX_STUDY_HOME', 'MEMEX_STUDY_HOME'],
  ['MINNEX_HOME', 'MEMEX_HOME'],
  ['MINNEX_PACKS_DIR', 'MEMEX_PACKS_DIR'],
  ['MINNEX_APPS_DIR', 'MEMEX_APPS_DIR'],
  ['MINNEX_ARCHIVE_HOME', 'MEMEX_ARCHIVE_HOME'],
  ['MINNEX_LOCAL_ROOT', 'MEMEX_LOCAL_ROOT'],
]

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function hasForbiddenControlChars(value) {
  return /[\0\r\n]/.test(value)
}

function hasParentSegment(value) {
  return String(value).split(/[\\/]/).some((segment) => segment === '..')
}

export function effectiveDesktopStorageEnv(env = process.env) {
  const resolved = { ...env }
  for (const [primary, legacy] of LEGACY_ENV_FALLBACKS) {
    if (!nonEmpty(resolved[primary]) && nonEmpty(env[legacy])) {
      resolved[primary] = env[legacy]
    }
  }
  return resolved
}

export function concretePath(targetPath) {
  const resolved = isAbsolute(String(targetPath)) ? String(targetPath) : resolve(String(targetPath))
  try {
    return realpathSync(resolved)
  } catch {
    const missing = []
    let current = resolved
    while (true) {
      const parent = dirname(current)
      if (parent === current) return resolved
      missing.unshift(basename(current))
      try {
        return join(realpathSync(parent), ...missing)
      } catch {
        current = parent
      }
    }
  }
}

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

export function packagedInstallDirectory({
  packaged = false,
  platform = process.platform,
  exePath,
} = {}) {
  if (!packaged || !exePath) return null
  const io = pathApi(platform)
  const exeDirectory = io.dirname(exePath)
  const parts = exeDirectory.split(/[\\/]/).filter(Boolean)
  if (platform === 'darwin' && parts.at(-1) === 'MacOS' && parts.at(-2) === 'Contents') {
    return io.resolve(exeDirectory, '..', '..')
  }
  return exeDirectory
}

export function isInsideDirectory(candidate, parent, { platform = process.platform } = {}) {
  if (!parent) return false
  let resolvedCandidate = concretePath(candidate)
  let resolvedParent = concretePath(parent)
  if (platform === 'win32') {
    resolvedCandidate = resolvedCandidate.toLowerCase()
    resolvedParent = resolvedParent.toLowerCase()
  }
  if (resolvedCandidate === resolvedParent) return true
  const prefix = resolvedParent.endsWith(sep) ? resolvedParent : resolvedParent + sep
  return resolvedCandidate.startsWith(prefix)
}

/**
 * The folders of Minnex Study under the storage contract (minnex.core contracts/storage.md): the data folder
 * (MINNEX_STUDY_HOME, MINNEX_HOME/Study, the chosen folder in locations.json, or ~/Minnex/Study — with fallback
 * to legacy MEMEX_STUDY_HOME / MEMEX_HOME) and the cache, logs and state folders of the OS.
 * A traversing variable, or a folder inside the installation directory, is refused.
 */
export function studyFolders({
  env = process.env,
  installDirectory = null,
  platform = process.platform,
  home = homedir(),
  locations,
} = {}) {
  for (const name of ['MINNEX_STUDY_HOME', 'MINNEX_HOME', 'MEMEX_STUDY_HOME', 'MEMEX_HOME']) {
    const requested = typeof env[name] === 'string' ? env[name].trim() : ''
    if (requested && (hasForbiddenControlChars(requested) || hasParentSegment(requested))) {
      throw new Error(`${name} must be a concrete directory, not a traversing path.`)
    }
  }
  const resolvedEnv = effectiveDesktopStorageEnv(env)
  const hasMinnexHome = nonEmpty(resolvedEnv.MINNEX_HOME) !== undefined
  // locations: the parsed locations.json, null for none, or undefined to read it. MINNEX_HOME leaves it out.
  const chosen = hasMinnexHome
    ? undefined
    : locations !== undefined
      ? locations ?? undefined
      : readLocationsSync(locationsFilePath({ platform, env: resolvedEnv, home }))
  const folders = minnexPaths({ app: 'study', platform, env: resolvedEnv, home, locations: chosen })
  if (installDirectory) {
    for (const key of ['data', 'state', 'cache', 'logs']) {
      if (isInsideDirectory(folders[key], installDirectory, { platform })) {
        throw new Error(`The Study ${key} folder must not be inside the installation directory.`)
      }
    }
  }
  return folders
}

/** The Electron folders: Chromium's profile in the state folder, its caches in the cache folder, never in the data folder. */
export function studyElectronPaths(folders, { platform = process.platform } = {}) {
  return electronPaths(folders, { platform })
}

/** The server finds its own folders from the same environment. The OS chooses its port. */
export function buildServerEnvironment({ env = process.env } = {}) {
  const next = {
    ...env,
    PORT: '0',
  }
  delete next.ELECTRON_RUN_AS_NODE
  return next
}
