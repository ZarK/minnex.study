// Where Minnex Study keeps its files (contracts/storage.md of minnex.core).
//
// data (~/Minnex/Study): what the reader would lose. Notes, highlights, collections, study lists, reading state,
//   UI preferences and the offline map areas the reader chose.
// cache (the OS cache folder): what Study can make or download again. Derived indexes and the map tile cache
//   (at most 2 GB, least recently used first).
// state (machine-local): the app lock, the token of this launch, Chromium's profile.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  dataSource,
  locationsFilePath,
  markCacheFolder,
  minnexPaths,
  minnexRoot,
  openDataFolder,
  readLocationsSync,
  writeMinnexReadme,
} from '@tjalve/minnex-storage'

export const STUDY_APP_ID = 'study'

const LEGACY_ENV_FALLBACKS = [
  ['MINNEX_STUDY_HOME', 'MEMEX_STUDY_HOME'],
  ['MINNEX_HOME', 'MEMEX_HOME'],
  ['MINNEX_PACKS_DIR', 'MEMEX_PACKS_DIR'],
  ['MINNEX_APPS_DIR', 'MEMEX_APPS_DIR'],
  ['MINNEX_ARCHIVE_HOME', 'MEMEX_ARCHIVE_HOME'],
  ['MINNEX_LOCAL_ROOT', 'MEMEX_LOCAL_ROOT'],
]

const RETIRED_VARIABLES = [
  { name: 'MEMEX_STUDY_LIBRARY', replacement: 'MINNEX_STUDY_HOME' },
  { name: 'MINNEX_STUDY_LIBRARY', replacement: 'MINNEX_STUDY_HOME' },
  { name: 'MEMEX_INSTANCE_DIR', replacement: 'MINNEX_STUDY_HOME' },
  { name: 'MINNEX_INSTANCE_DIR', replacement: 'MINNEX_STUDY_HOME' },
]

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Resolves Minnex storage environment variables, falling back to legacy MEMEX_* variables when the
 * corresponding MINNEX_* variable is unset.
 */
export function effectiveStorageEnv(env = process.env) {
  const resolved = { ...env }
  for (const [primary, legacy] of LEGACY_ENV_FALLBACKS) {
    if (!nonEmpty(resolved[primary]) && nonEmpty(env[legacy])) {
      resolved[primary] = env[legacy]
    }
  }
  return resolved
}

function storageInput({ app = STUDY_APP_ID, platform = process.platform, env = process.env, home = homedir(), flag } = {}) {
  const effectiveEnv = effectiveStorageEnv(env)
  const context = { platform, env: effectiveEnv, home }
  const locations = nonEmpty(effectiveEnv.MINNEX_HOME) === undefined ? readLocationsSync(locationsFilePath(context)) : undefined
  return { app, ...context, flag, locations }
}

/** The folders of Minnex Study, with the place of each part of its data. */
export function studyLayout(paths) {
  return {
    ...paths,
    library: join(paths.data, 'library'),
    studyLogs: join(paths.data, 'logs'),
    studyLogFile: join(paths.data, 'logs', 'study.log'),
    preferences: join(paths.data, 'preferences.json'),
    mapAreas: join(paths.data, 'map-areas'),
    localPacks: join(paths.data, 'local-packs'),
    catalogSources: join(paths.data, 'catalog-sources.json'),
    licenseAcceptances: join(paths.data, 'license-acceptances.json'),
    resources: join(paths.cache, 'resources'),
    indexes: join(paths.cache, 'indexes'),
    tiles: join(paths.cache, 'tiles'),
    idempotency: join(paths.state, 'idempotency.json'),
  }
}

/** The folders of Minnex Study for a given environment: MINNEX_STUDY_HOME, MINNEX_HOME/Study, locations.json, ~/Minnex/Study (with legacy MEMEX_* fallback). */
export function studyPathsForEnv(env = process.env, { platform = process.platform, home = homedir(), flag } = {}) {
  return studyLayout(minnexPaths(storageInput({ platform, env, home, flag })))
}

/** The folders of Minnex Study for this process. */
export function currentStudyPaths() {
  return studyPathsForEnv(process.env)
}

/** One warning line per retired variable that is set (MEMEX_STUDY_LIBRARY, MEMEX_INSTANCE_DIR, etc.). Study never reads them. */
export function retiredVariableWarnings(env = process.env) {
  return RETIRED_VARIABLES
    .filter(({ name }) => nonEmpty(env[name]) !== undefined)
    .map(({ name, replacement }) => (
      replacement ? `${name} is no longer read. Use ${replacement} instead.` : `${name} is no longer read.`
    ))
}

/** The folder of earlier Study builds, which kept everything in one application folder. Study does not read it. */
export function earlierApplicationFolder({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Memex.Study')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Memex.Study')
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'memex.study')
}

/**
 * Opens the data folder by the missing-folder rule (a chosen folder that is gone stops Study; it is never made
 * empty in its place), writes ~/Minnex/README.txt when the data folder is in the Minnex root, and marks the cache.
 */
export async function openStudyFolders(paths = currentStudyPaths()) {
  const input = storageInput()
  await openDataFolder({ app: STUDY_APP_ID, data: paths.data, source: dataSource(input), state: paths.state })
  try {
    const root = minnexRoot({ platform: input.platform, env: input.env, home: input.home })
    const same = process.platform === 'win32' ? dirname(paths.data).toLowerCase() === root.toLowerCase() : dirname(paths.data) === root
    if (same) await writeMinnexReadme(root)
  } catch {
    // The README is a courtesy; a read-only Minnex folder does not stop Study.
  }
  await markCacheFolder(paths.cache)
  return paths
}

/** Whether the folder of an earlier build exists, so that doctor can say where that data is. */
export function hasEarlierApplicationFolder(options) {
  return existsSync(earlierApplicationFolder(options))
}
