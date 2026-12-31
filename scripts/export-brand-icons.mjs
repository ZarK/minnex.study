import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ICON_SIZES,
  ICO_SIZES,
  assertSafeRepositoryPath,
  buildIcns,
  buildIco,
  composeAppIconSvg,
  composeFaviconSvg,
  desktopIconTargets,
  desktopIconsDirectory,
  ensureSafeDirectory,
  exportLayout,
  publicDirectory,
  publicFaviconTargets,
  readBrandMasters,
  repositoryRootFrom,
  resolveOutputDirectory,
} from './brand-icons.mjs'

async function writeSafe(repoRoot, path, contents) {
  await assertSafeRepositoryPath(repoRoot, path)
  await writeFile(path, contents)
}

async function copySafe(repoRoot, from, to) {
  await assertSafeRepositoryPath(repoRoot, to)
  await copyFile(from, to)
}

const repoRoot = repositoryRootFrom(import.meta.url)

function argumentValue(name) {
  const index = process.argv.indexOf(name)
  if (index === -1) return null
  return process.argv[index + 1] ?? null
}

function electronBinary() {
  const require = createRequire(join(repoRoot, 'desktop', 'package.json'))
  const binary = require('electron')
  if (typeof binary !== 'string' || binary.length === 0) {
    throw new Error('The desktop Electron binary is missing; install the desktop workspace before exporting icons.')
  }
  return binary
}

function runElectron(scriptPath, jobPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronBinary(), [scriptPath], {
      cwd: join(repoRoot, 'desktop'),
      env: { ...process.env, MEMEX_RASTER_JOB: jobPath },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Icon rasterizer exited ${code}${stderr ? `: ${stderr.trim()}` : ''}`))
    })
  })
}

export async function exportBrandIcons({ outputDirectory, skipRaster } = {}) {
  const exportRoot = await resolveOutputDirectory(repoRoot, outputDirectory)
  await ensureSafeDirectory(repoRoot, exportRoot)
  const layout = exportLayout(exportRoot)
  await Promise.all([
    ensureSafeDirectory(repoRoot, layout.sourceDirectory),
    ensureSafeDirectory(repoRoot, layout.lightDirectory),
    ensureSafeDirectory(repoRoot, layout.darkDirectory),
  ])

  const masters = await readBrandMasters(repoRoot)
  const lightLarge = composeAppIconSvg(masters, { variant: 'light', size: 512 })
  const lightSmall = composeAppIconSvg(masters, { variant: 'light', size: 16 })
  const darkLarge = composeAppIconSvg(masters, { variant: 'dark', size: 512 })
  const darkSmall = composeAppIconSvg(masters, { variant: 'dark', size: 16 })
  const faviconSvg = composeFaviconSvg(masters)

  const sources = {
    lightLarge: join(layout.sourceDirectory, 'app-icon-light.svg'),
    lightSmall: join(layout.sourceDirectory, 'app-icon-light-small.svg'),
    darkLarge: join(layout.sourceDirectory, 'app-icon-dark.svg'),
    darkSmall: join(layout.sourceDirectory, 'app-icon-dark-small.svg'),
    favicon: join(layout.sourceDirectory, 'favicon.svg'),
  }
  await writeSafe(repoRoot, sources.lightLarge, lightLarge)
  await writeSafe(repoRoot, sources.lightSmall, lightSmall)
  await writeSafe(repoRoot, sources.darkLarge, darkLarge)
  await writeSafe(repoRoot, sources.darkSmall, darkSmall)
  await writeSafe(repoRoot, sources.favicon, faviconSvg)
  await writeSafe(repoRoot, layout.faviconSvg, faviconSvg)

  if (skipRaster) {
    return { exportRoot, layout, rasterized: false }
  }

  const jobs = []
  for (const size of ICON_SIZES) {
    const small = size <= 32
    jobs.push({
      svg: small ? sources.lightSmall : sources.lightLarge,
      png: layout.lightPng(size),
      size,
    })
    jobs.push({
      svg: small ? sources.darkSmall : sources.darkLarge,
      png: layout.darkPng(size),
      size,
    })
  }

  const jobDirectory = join(tmpdir(), `memex-brand-icons-${process.pid}`)
  await mkdir(jobDirectory, { recursive: true })
  const jobPath = join(jobDirectory, 'job.json')
  await writeFile(jobPath, `${JSON.stringify({ jobs }, null, 2)}\n`)
  try {
    await runElectron(join(repoRoot, 'desktop', 'scripts', 'rasterize-svgs.cjs'), jobPath)
  } finally {
    await rm(jobDirectory, { recursive: true, force: true })
  }

  const lightPngs = Object.fromEntries(
    await Promise.all(ICON_SIZES.map(async (size) => [size, await readFile(layout.lightPng(size))])),
  )
  const darkPngs = Object.fromEntries(
    await Promise.all(ICON_SIZES.map(async (size) => [size, await readFile(layout.darkPng(size))])),
  )

  await writeSafe(repoRoot, layout.lightIco, buildIco(ICO_SIZES.map((size) => lightPngs[size])))
  await writeSafe(repoRoot, layout.darkIco, buildIco(ICO_SIZES.map((size) => darkPngs[size])))
  await writeSafe(repoRoot, layout.lightIcns, buildIcns({ ic07: lightPngs[128], ic08: lightPngs[256], ic09: lightPngs[512] }))
  await writeSafe(repoRoot, layout.darkIcns, buildIcns({ ic07: darkPngs[128], ic08: darkPngs[256], ic09: darkPngs[512] }))
  await writeSafe(repoRoot, layout.favicon16, lightPngs[16])
  await writeSafe(repoRoot, layout.favicon32, lightPngs[32])
  await writeSafe(repoRoot, layout.faviconIco, buildIco([lightPngs[16], lightPngs[32], lightPngs[48]]))

  const desktop = desktopIconTargets(repoRoot)
  await ensureSafeDirectory(repoRoot, desktopIconsDirectory(repoRoot))
  await writeSafe(repoRoot, desktop.svg, lightLarge)
  await copySafe(repoRoot, layout.lightPng(512), desktop.png)
  await copySafe(repoRoot, layout.lightIco, desktop.ico)
  await copySafe(repoRoot, layout.lightIcns, desktop.icns)
  for (const size of ICON_SIZES) {
    await copySafe(repoRoot, layout.lightPng(size), desktop.sizedPng(size))
  }

  const favicons = publicFaviconTargets(repoRoot)
  await ensureSafeDirectory(repoRoot, publicDirectory(repoRoot))
  await writeSafe(repoRoot, favicons.svg, faviconSvg)
  await copySafe(repoRoot, layout.faviconIco, favicons.ico)
  await copySafe(repoRoot, layout.favicon16, favicons.png16)
  await copySafe(repoRoot, layout.favicon32, favicons.png32)

  return { exportRoot, layout, rasterized: true }
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (invokedDirectly) {
  const outputDirectory = argumentValue('--out')
  exportBrandIcons({ outputDirectory }).catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
