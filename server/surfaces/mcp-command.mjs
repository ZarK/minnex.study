import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STUDY_CLI = fileURLToPath(new URL('../../bin/minnex-study.mjs', import.meta.url))

/** The minnex-study command on PATH, as an absolute path, or null. On Windows a command script (.cmd) counts. */
export function findOnPath(name, { env = process.env, platform = process.platform } = {}) {
  const extensions = platform === 'win32' ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : ['']
  for (const folder of String(env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter)) {
    if (!folder || !isAbsolute(folder)) continue
    for (const extension of extensions) {
      const candidate = join(folder, name + extension.toLowerCase())
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/**
 * The command that starts Study's stdio MCP server, for the app record. The installed minnex-study command when
 * there is one; else, under Node, this copy's CLI script; else the bare name.
 */
export function studyMcpCommand({ env = process.env, platform = process.platform, execPath = process.execPath, versions = process.versions } = {}) {
  const installed = findOnPath('minnex-study', { env, platform })
  if (installed) return { command: installed, args: ['mcp'] }
  if (!versions.electron) return { command: execPath, args: [STUDY_CLI, 'mcp'] }
  return { command: 'minnex-study', args: ['mcp'] }
}
