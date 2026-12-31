// The environment of one Study server in a test, so that two tests never share a cache, a lock or an app record.
// The folders other than the data folder are beside root (root-folders), not in it: a test removes its data folder
// while the stopped server may still write its app record and release its lock. studyFolders() gives the same
// folders the server computes (contracts/storage.md).
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { studyPathsForEnv } from '../../server/study-paths.mjs'

export function studyEnv(dataRoot, extra = {}) {
  const root = `${dataRoot}-folders`
  const minnexHome = join(root, 'minnex')
  const archive = join(root, 'archive')
  const apps = join(root, 'apps')
  const packs = join(root, 'packs')
  const env = {
    ...process.env,
    MINNEX_HOME: minnexHome,
    MINNEX_ARCHIVE_HOME: archive,
    MINNEX_APPS_DIR: apps,
    MINNEX_PACKS_DIR: packs,
    MEMEX_HOME: minnexHome,
    MEMEX_ARCHIVE_HOME: archive,
    MEMEX_APPS_DIR: apps,
    MEMEX_PACKS_DIR: packs,
    LOCALAPPDATA: join(root, 'local'),
    XDG_CACHE_HOME: join(root, 'xdg-cache'),
    XDG_STATE_HOME: join(root, 'xdg-state'),
    XDG_DATA_HOME: join(root, 'xdg-data'),
    XDG_CONFIG_HOME: join(root, 'xdg-config'),
    ...extra,
  }
  // macOS keeps caches under the home folder; the home of a server in a test is its own.
  if (process.platform === 'darwin') Object.assign(env, { HOME: join(root, 'home') })
  for (const name of ['MINNEX_STUDY_LIBRARY', 'MINNEX_INSTANCE_DIR', 'MEMEX_STUDY_LIBRARY', 'MEMEX_INSTANCE_DIR']) delete env[name]
  if (!('MINNEX_STUDY_HOME' in extra) && !('MEMEX_STUDY_HOME' in extra)) {
    delete env.MINNEX_STUDY_HOME
    delete env.MEMEX_STUDY_HOME
  } else if ('MEMEX_STUDY_HOME' in extra && !('MINNEX_STUDY_HOME' in extra)) {
    env.MINNEX_STUDY_HOME = extra.MEMEX_STUDY_HOME
  }
  // MINNEX_LOCAL_ROOT / MEMEX_LOCAL_ROOT would move the cache, state and lock folders out of root.
  if (!('MINNEX_LOCAL_ROOT' in extra) && !('MEMEX_LOCAL_ROOT' in extra)) {
    delete env.MINNEX_LOCAL_ROOT
    delete env.MEMEX_LOCAL_ROOT
  }
  return env
}

/** The folders of the Study server that runs with this environment. */
export function studyFolders(env) {
  const home = process.platform === 'darwin' ? env.HOME : homedir()
  return studyPathsForEnv(env, { platform: process.platform, home })
}

/**
 * The page cookie of the Study server that runs with this environment, as a Cookie header value. It signs in the
 * way minnex-study open does: a code from POST /api/v1/auth/code with the launch token, then GET /auth?code=.
 * Study's pages and their /api routes answer 401 without it.
 */
export async function studyCookie(baseUrl, env) {
  const token = (await readFile(join(studyFolders(env).state, 'token'), 'utf8')).trim()
  const answer = await fetch(`${baseUrl}/api/v1/auth/code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}',
  })
  if (answer.status !== 200) throw new Error(`No sign-in code: HTTP ${answer.status} ${await answer.text()}`)
  const { code } = await answer.json()
  const signedIn = await fetch(`${baseUrl}/auth?code=${encodeURIComponent(code)}`, { redirect: 'manual' })
  const cookie = signedIn.headers.get('set-cookie')?.split(';', 1)[0]
  if (signedIn.status !== 302 || !/^minnex_study_token=[A-Za-z0-9_-]+$/.test(cookie ?? '')) throw new Error(`No page cookie: HTTP ${signedIn.status}`)
  return cookie
}
