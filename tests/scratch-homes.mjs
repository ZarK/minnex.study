// Loaded before every test file (pnpm test: node --test --import ./tests/scratch-homes.mjs). Every folder that
// Study or the Minnex libraries could reach goes to one scratch folder of this test run, so that no test reads or
// writes a real ~/Minnex, ~/Memex, a real archive, the real OS cache, or the real record of an installed app.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (!process.env.MINNEX_STUDY_TEST_SCRATCH) {
  const root = mkdtempSync(join(tmpdir(), 'minnex-study-tests-'))
  const minnexHome = join(root, 'minnex')
  const archive = join(root, 'archive')
  const apps = join(root, 'apps')
  const packs = join(root, 'packs')
  const services = join(root, 'services')
  const folders = {
    MINNEX_HOME: minnexHome,
    MINNEX_ARCHIVE_HOME: archive,
    MINNEX_APPS_DIR: apps,
    MINNEX_PACKS_DIR: packs,
    MINNEX_SERVICES_DIR: services,
    // Keep legacy MEMEX_* variables isolated to the same scratch folders.
    MEMEX_HOME: minnexHome,
    MEMEX_ARCHIVE_HOME: archive,
    MEMEX_APPS_DIR: apps,
    MEMEX_PACKS_DIR: packs,
    MEMEX_SERVICES_DIR: services,
    LOCALAPPDATA: join(root, 'local'),
    XDG_CACHE_HOME: join(root, 'xdg-cache'),
    XDG_STATE_HOME: join(root, 'xdg-state'),
    XDG_DATA_HOME: join(root, 'xdg-data'),
    XDG_CONFIG_HOME: join(root, 'xdg-config'),
    HOME: join(root, 'home'),
    USERPROFILE: join(root, 'home'),
  }
  for (const folder of new Set(Object.values(folders))) mkdirSync(folder, { recursive: true })
  Object.assign(process.env, folders, { MINNEX_STUDY_TEST_SCRATCH: root, MEMEX_STUDY_TEST_SCRATCH: root })
  for (const name of [
    'MINNEX_STUDY_HOME',
    'MINNEX_STUDY_LIBRARY',
    'MINNEX_INSTANCE_DIR',
    'MINNEX_LOCAL_ROOT',
    'MEMEX_STUDY_HOME',
    'MEMEX_STUDY_LIBRARY',
    'MEMEX_INSTANCE_DIR',
    'MEMEX_LOCAL_ROOT',
  ]) delete process.env[name]
}
