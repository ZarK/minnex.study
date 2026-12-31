import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import {
  SURFACES_API_PREF_KEY,
  SURFACES_MCP_PREF_KEY,
  readSurfacesPermissionsFromValues,
  serializePermissionGroups,
} from './surfaces/permission-groups.mjs'

// The reader's UI preferences (theme, text size, panel side, collapsed panels, and surfaces
// permission groups) in the data folder, so that they are kept with the notes and move with
// them, not in Chromium's local storage.
export const PREFERENCES_FORMAT = 'memex.study.preferences/1'
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u
const MAX_VALUE_LENGTH = 4096
const MAX_KEYS = 1000

export class PreferencesError extends Error {
  constructor(message) {
    super(message)
    this.code = 'invalid-shape'
  }
}

export class PreferencesStore {
  constructor(file) {
    this.file = file
    this.values = null
    this.legacySurfaces = null
    this.writes = Promise.resolve()
  }

  async read({ fresh = false } = {}) {
    if (this.values && !fresh) return { ...this.values }
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'))
      const values = parsed?.format === PREFERENCES_FORMAT && parsed.values && typeof parsed.values === 'object' ? parsed.values : {}
      this.values = Object.fromEntries(Object.entries(values).filter(([key, value]) => KEY.test(key) && typeof value === 'string' && value.length <= MAX_VALUE_LENGTH))
      this.legacySurfaces = parsed?.surfaces && typeof parsed.surfaces === 'object' && !Array.isArray(parsed.surfaces)
        ? parsed.surfaces
        : null
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      this.values = {}
      this.legacySurfaces = null
    }
    return { ...this.values }
  }

  async getSurfacesPermissions({ fresh = false } = {}) {
    const values = await this.read({ fresh })
    return readSurfacesPermissionsFromValues(
      this.legacySurfaces ? { ...values, surfaces: this.legacySurfaces } : values,
    )
  }

  async updateSurfacesPermissions(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new PreferencesError('Surfaces permissions need an object with mcpPermissions or apiPermissions.')
    }
    const changes = {}
    try {
      if (patch.mcpPermissions !== undefined) {
        changes[SURFACES_MCP_PREF_KEY] = serializePermissionGroups(patch.mcpPermissions)
      }
      if (patch.apiPermissions !== undefined) {
        changes[SURFACES_API_PREF_KEY] = serializePermissionGroups(patch.apiPermissions)
      }
    } catch (error) {
      throw new PreferencesError(error instanceof Error ? error.message : String(error))
    }
    if (Object.keys(changes).length === 0) {
      return this.getSurfacesPermissions()
    }
    const updatedValues = await this.update(changes)
    return readSurfacesPermissionsFromValues(updatedValues)
  }

  // changes: { key: string } sets, { key: null } removes. Returns all values.
  async update(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new PreferencesError('Preferences need an object of values.')
    for (const [key, value] of Object.entries(changes)) {
      if (!KEY.test(key)) throw new PreferencesError(`The preference name ${JSON.stringify(key).slice(0, 60)} is not allowed.`)
      if (value !== null && (typeof value !== 'string' || value.length > MAX_VALUE_LENGTH)) throw new PreferencesError(`The value of ${key} must be text of at most ${MAX_VALUE_LENGTH} characters, or null.`)
    }
    const task = this.writes.then(async () => {
      const next = await this.read()
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) delete next[key]
        else next[key] = value
      }
      if (Object.keys(next).length > MAX_KEYS) throw new PreferencesError('There are too many preferences.')
      await mkdir(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, `${JSON.stringify({ format: PREFERENCES_FORMAT, values: next }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
        await rename(temporary, this.file)
      } finally {
        await rm(temporary, { force: true })
      }
      this.values = next
      return { ...next }
    })
    this.writes = task.catch(() => undefined)
    return task
  }
}
