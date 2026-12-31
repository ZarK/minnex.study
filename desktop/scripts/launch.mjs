#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { accessSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)
const desktopRoot = resolve(dirname(scriptPath), '..')
const repositoryRoot = resolve(desktopRoot, '..')
const defaultRemoteDebuggingOrigins = 'http://127.0.0.1:*,http://localhost:*'

if (isMainModule()) {
  runLaunch(process.argv.slice(2), process.env)
}

function runLaunch(passthroughArgs, env) {
  const electronCommand = resolveElectronCommand({
    env,
    desktopRoot,
    repositoryRoot,
    platform: process.platform,
  })

  if (electronCommand === null) {
    console.error('Unable to launch Minnex Study because Electron is not available.')
    console.error('Run `pnpm electron:install` from the repository root or set MINNEX_ELECTRON_BIN.')
    process.exit(1)
  }

  const nextEnv = { ...env }
  delete nextEnv.ELECTRON_RUN_AS_NODE

  const result = spawnElectron(
    electronCommand,
    [
      ...(process.platform === 'linux' ? ['--ozone-platform-hint=auto'] : []),
      ...remoteDebuggingArgs(env),
      '.',
      ...passthroughArgs,
    ],
    {
      cwd: desktopRoot,
      env: nextEnv,
      stdio: 'inherit',
      windowsHide: true,
    },
  )
  process.exit(result.status ?? 1)
}

export function resolveElectronCommand({ env, desktopRoot: appDir = desktopRoot, repositoryRoot: repoDir = repositoryRoot, platform = process.platform } = {}) {
  const platformBinary = getPlatformPath(platform)
  const desktopElectronCommand = join(appDir, 'node_modules', 'electron', 'dist', platformBinary)
  const repositoryElectronCommand = join(repoDir, 'node_modules', 'electron', 'dist', platformBinary)
  const candidates = [
    { command: resolveElectronBinaryOverride(env?.MINNEX_ELECTRON_BIN, repoDir), prepare: false },
    { command: desktopElectronCommand, prepare: true },
    { command: repositoryElectronCommand, prepare: true },
  ].filter((candidate) => candidate.command !== undefined && candidate.command.length > 0)

  let prepared = false
  for (const candidate of candidates) {
    try {
      accessSync(candidate.command)
    } catch {
      if (!candidate.prepare || prepared || !ensureElectronRuntime(repoDir, env)) {
        continue
      }
      prepared = true
    }
    const check = spawnElectron(candidate.command, ['--version'], {
      cwd: repoDir,
      env: { ...env, ELECTRON_RUN_AS_NODE: undefined },
      encoding: 'utf-8',
    })
    if (check.status === 0) return candidate.command
    if (candidate.prepare && !prepared && ensureElectronRuntime(repoDir, env)) {
      prepared = true
      const retry = spawnElectron(candidate.command, ['--version'], {
        cwd: repoDir,
        env: { ...env, ELECTRON_RUN_AS_NODE: undefined },
        encoding: 'utf-8',
      })
      if (retry.status === 0) return candidate.command
    }
  }
  return null
}

function resolveElectronBinaryOverride(command, repoDir) {
  if (!command) return undefined
  return isAbsolute(command) ? command : resolve(repoDir, command)
}

function ensureElectronRuntime(repoDir, env) {
  const result = spawnSync(
    process.execPath,
    [join(repoDir, 'scripts', 'desktop', 'ensure-electron.mjs')],
    {
      cwd: repoDir,
      env,
      stdio: 'inherit',
      windowsHide: true,
    },
  )
  return result.status === 0
}

function spawnElectron(command, args, options) {
  const spawnOptions = { ...options, windowsHide: options.windowsHide ?? true }
  if (process.platform === 'win32' && /\.cmd$/i.test(command)) {
    return spawnSync('cmd.exe', ['/d', '/s', '/c', command, ...args], spawnOptions)
  }
  return spawnSync(command, args, spawnOptions)
}

export function remoteDebuggingArgs(env) {
  const port = env?.MINNEX_DESKTOP_REMOTE_DEBUGGING_PORT
  if (!port) return []
  if (!/^\d{1,5}$/.test(port)) {
    console.error('MINNEX_DESKTOP_REMOTE_DEBUGGING_PORT must be a TCP port between 1 and 65535.')
    process.exit(1)
  }
  const portNumber = Number(port)
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    console.error('MINNEX_DESKTOP_REMOTE_DEBUGGING_PORT must be a TCP port between 1 and 65535.')
    process.exit(1)
  }
  const origins = env?.MINNEX_DESKTOP_REMOTE_DEBUGGING_ALLOW_ORIGINS || defaultRemoteDebuggingOrigins
  return [`--remote-debugging-port=${port}`, `--remote-allow-origins=${origins}`]
}

function isMainModule() {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === scriptPath
}

function getPlatformPath(platform) {
  switch (platform) {
    case 'mas':
    case 'darwin':
      return 'Electron.app/Contents/MacOS/Electron'
    case 'freebsd':
    case 'openbsd':
    case 'linux':
      return 'electron'
    case 'win32':
      return 'electron.exe'
    default:
      throw new Error(`Electron builds are not available on platform: ${platform}`)
  }
}
