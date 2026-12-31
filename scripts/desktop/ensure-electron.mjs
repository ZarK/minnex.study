#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)
const repositoryRoot = resolve(dirname(scriptPath), '..', '..')
const desktopRoot = join(repositoryRoot, 'desktop')

function resolveElectronRoot() {
  const candidates = [
    join(desktopRoot, 'node_modules', 'electron'),
    join(repositoryRoot, 'node_modules', 'electron'),
  ]
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return null
}

const electronRoot = resolveElectronRoot()
if (!electronRoot) {
  console.error('Electron is not installed in desktop/node_modules. Run `pnpm install` from the repository root.')
  process.exit(1)
}

const electronPackage = JSON.parse(await readFile(join(electronRoot, 'package.json'), 'utf-8'))
const electronVersion = electronPackage.version
const platform =
  process.env.ELECTRON_INSTALL_PLATFORM
  ?? process.env.npm_config_platform
  ?? process.platform
const arch =
  process.env.ELECTRON_INSTALL_ARCH
  ?? process.env.npm_config_arch
  ?? process.arch
const platformPath = getPlatformPath(platform)
const distPath = resolveElectronDistPath(process.env.ELECTRON_OVERRIDE_DIST_PATH)
const executablePath = join(distPath, platformPath)

if (await isInstalled(electronVersion, platformPath, executablePath)) {
  console.log(`Electron ${electronVersion} runtime is already installed.`)
  process.exit(0)
}

const artifactName = `electron-v${electronVersion}-${platform}-${arch}.zip`
const checksums = JSON.parse(await readFile(join(electronRoot, 'checksums.json'), 'utf-8'))
const expectedHash = checksums[artifactName]

if (typeof expectedHash !== 'string') {
  console.error(`Electron package does not include a checksum for ${artifactName}.`)
  process.exit(1)
}

const archivePath = await ensureArtifact(artifactName, expectedHash)
await extractRuntime(archivePath)
await writeFile(join(electronRoot, 'path.txt'), platformPath)

if (!existsSync(executablePath)) {
  console.error(`Electron extraction finished without ${platformPath}.`)
  process.exit(1)
}

console.log(`Installed Electron ${electronVersion} runtime for ${platform}-${arch}.`)

async function isInstalled(version, relativeExecutablePath, absoluteExecutablePath) {
  try {
    const installedVersion = (await readFile(join(distPath, 'version'), 'utf-8')).replace(/^v/, '').trim()
    const installedPath = (await readFile(join(electronRoot, 'path.txt'), 'utf-8')).trim()
    return (
      installedVersion === version
      && installedPath === relativeExecutablePath
      && existsSync(absoluteExecutablePath)
    )
  } catch {
    return false
  }
}

async function ensureArtifact(name, expectedSha256) {
  const cacheRoot = process.env.MINNEX_ELECTRON_CACHE_DIR
    ? resolve(repositoryRoot, process.env.MINNEX_ELECTRON_CACHE_DIR)
    : join(desktopRoot, '.cache', 'electron')
  await mkdir(cacheRoot, { recursive: true })

  const archivePath = join(cacheRoot, name)
  if (existsSync(archivePath) && (await sha256(archivePath)) === expectedSha256) {
    return archivePath
  }

  // Reuse a sibling Minnex repo's cached zip only if its SHA-256 exactly matches checksums.json.
  const siblingSeeds = [
    join(repositoryRoot, '..', 'minnex.photos', '.cache', 'electron', name),
    join(repositoryRoot, '..', 'minnex.core', '.cache', 'electron', name),
  ]
  for (const seed of siblingSeeds) {
    if (!existsSync(seed)) continue
    if ((await sha256(seed)) === expectedSha256) {
      const temporarySeedCopy = `${archivePath}.seed-${process.pid}.tmp`
      await rm(temporarySeedCopy, { force: true })
      await copyFile(seed, temporarySeedCopy)
      if ((await sha256(temporarySeedCopy)) === expectedSha256) {
        await rename(temporarySeedCopy, archivePath)
        return archivePath
      }
      await rm(temporarySeedCopy, { force: true })
    }
  }

  const temporaryPath = `${archivePath}.tmp`
  await rm(temporaryPath, { force: true })

  const url = `https://github.com/electron/electron/releases/download/v${electronVersion}/${name}`
  let response
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  } catch (error) {
    await rm(temporaryPath, { force: true })
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      console.error(`Timed out downloading ${url} after 60 seconds.`)
      process.exit(1)
    }
    throw error
  }
  if (!response.ok || response.body === null) {
    console.error(`Failed to download ${url}: HTTP ${response.status}`)
    process.exit(1)
  }

  await pipeline(Readable.fromWeb(response.body), createWriteStream(temporaryPath))

  const actualHash = await sha256(temporaryPath)
  if (actualHash !== expectedSha256) {
    await rm(temporaryPath, { force: true })
    console.error(`Checksum mismatch for ${name}. Expected ${expectedSha256}, got ${actualHash}.`)
    process.exit(1)
  }

  await rename(temporaryPath, archivePath)
  return archivePath
}

async function extractRuntime(archivePath) {
  assertInside(repositoryRoot, distPath)
  await rm(distPath, { recursive: true, force: true })
  await mkdir(distPath, { recursive: true })

  const extraction = spawnZipExtractor(archivePath, distPath)
  if (extraction.status !== 0) {
    console.error(`Failed to extract ${archivePath}.`)
    if (extraction.stdout?.trim().length > 0) console.error(extraction.stdout.trim())
    if (extraction.stderr?.trim().length > 0) console.error(extraction.stderr.trim())
    process.exit(extraction.status ?? 1)
  }

  const extractedTypeDefinitions = join(distPath, 'electron.d.ts')
  if (existsSync(extractedTypeDefinitions)) {
    await rename(extractedTypeDefinitions, join(electronRoot, 'electron.d.ts'))
  }
}

function spawnZipExtractor(archivePath, targetPath) {
  if (process.platform === 'win32') {
    const tarExe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    if (existsSync(tarExe)) {
      return spawnSync(tarExe, ['-xf', archivePath, '-C', targetPath], {
        cwd: repositoryRoot,
        encoding: 'utf-8',
        windowsHide: true,
      })
    }
    return spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        '& { param($zip, $target) Expand-Archive -LiteralPath $zip -DestinationPath $target -Force }',
        archivePath,
        targetPath,
      ],
      { cwd: repositoryRoot, encoding: 'utf-8', windowsHide: true },
    )
  }
  if (process.platform === 'darwin') {
    // ditto preserves internal symlinks inside Electron.app/Contents/Frameworks.
    return spawnSync('/usr/bin/ditto', ['-x', '-k', archivePath, targetPath], {
      cwd: repositoryRoot,
      encoding: 'utf-8',
      windowsHide: true,
    })
  }
  return spawnSync('unzip', ['-q', '-o', archivePath, '-d', targetPath], {
    cwd: repositoryRoot,
    encoding: 'utf-8',
    windowsHide: true,
  })
}

function resolveElectronDistPath(overridePath) {
  if (overridePath === undefined || overridePath.length === 0) {
    return join(electronRoot, 'dist')
  }
  return isAbsolute(overridePath) ? overridePath : resolve(repositoryRoot, overridePath)
}

async function sha256(filePath) {
  const hash = createHash('sha256')
  const stream = createReadStream(filePath)
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

function assertInside(parent, child) {
  const resolvedParent = resolve(parent)
  const resolvedChild = resolve(child)
  const pathToChild = relative(resolvedParent, resolvedChild)
  if (pathToChild.startsWith('..') || isAbsolute(pathToChild)) {
    throw new Error(`Refusing to modify path outside repository: ${resolvedChild}`)
  }
}

function getPlatformPath(targetPlatform) {
  switch (targetPlatform) {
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
      throw new Error(`Electron builds are not available on platform: ${targetPlatform}`)
  }
}
