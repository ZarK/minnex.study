import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  SMALL_ICON_MAX_SIZE,
  assertSafeRepositoryPath,
  buildIco,
  repositoryRootFrom,
  composeAppIconSvg,
  composeFaviconSvg,
  ensureSafeDirectory,
  readBrandMasters,
  resolveOutputDirectory,
} from '../scripts/brand-icons.mjs'
import { exportBrandIcons } from '../scripts/export-brand-icons.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

test('repositoryRootFrom decodes file URLs that contain spaces', () => {
  const root = repositoryRootFrom('file:///C:/Users/Ada%20Example/project/scripts/brand-icons.mjs')
  assert.match(root, /Ada Example/)
  assert.doesNotMatch(root, /%20/)
})

test('output directories outside the repository are rejected', async () => {
  await assert.rejects(() => resolveOutputDirectory(repoRoot, join(tmpdir(), 'icons')), /inside the repository/)
  await assert.rejects(() => resolveOutputDirectory(repoRoot, '../icons'), /parent-directory/)
  await assert.rejects(() => resolveOutputDirectory(repoRoot, 'assets/brand/../../desktop'), /parent-directory/)
})

test('a file symlink export target is rejected', async (context) => {
  const outsideDirectory = await mkdtemp(join(tmpdir(), 'memex-brand-file-outside-'))
  const outside = join(outsideDirectory, 'owned.svg')
  const link = join(repoRoot, 'tests', '.brand-file-link.svg')
  context.after(async () => {
    await rm(link, { force: true })
    await rm(outsideDirectory, { recursive: true, force: true })
  })
  await writeFile(outside, '<svg xmlns="http://www.w3.org/2000/svg"/>')
  try {
    await symlink(outside, link, process.platform === 'win32' ? 'file' : 'file')
  } catch (error) {
    context.skip(`file symlink is unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  await assert.rejects(() => assertSafeRepositoryPath(repoRoot, link), /link/)
})

test('a symlink or junction export root is rejected', async (context) => {
  const outside = await mkdtemp(join(tmpdir(), 'memex-brand-outside-'))
  const link = join(repoRoot, 'tests', '.brand-icon-link')
  context.after(async () => {
    await rm(link, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })
  try {
    await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    context.skip(`symlink/junction is unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  await assert.rejects(() => ensureSafeDirectory(repoRoot, link), /link|repository/)
})

test('small sizes use the small mark and drop the keyline; large sizes keep the tile', async () => {
  const masters = await readBrandMasters(repoRoot)
  const large = composeAppIconSvg(masters, { variant: 'light', size: 512 })
  const small = composeAppIconSvg(masters, { variant: 'light', size: SMALL_ICON_MAX_SIZE })
  assert.match(large, /Minnex Study app icon, light/)
  assert.match(large, /stroke="rgb\(42 33 24 \/ \.14\)"/)
  assert.match(large, /M12\.13 4\.31 V19\.28/)
  assert.doesNotMatch(small, /stroke="rgb\(42 33 24 \/ \.14\)"/)
  assert.match(small, /M5 19\.5 V6 L12 14 L19 6 V13\.5/)
  assert.match(small, /Memex\.Study app icon, light, small/)
  assert.equal(composeAppIconSvg(masters, { variant: 'light', size: 16 }), small)
  assert.equal(composeFaviconSvg(masters), small)
})

test('composing twice from the same masters is byte-identical', async () => {
  const masters = await readBrandMasters(repoRoot)
  const first = composeAppIconSvg(masters, { variant: 'dark', size: 16 })
  const second = composeAppIconSvg(masters, { variant: 'dark', size: 16 })
  assert.equal(first, second)
})

test('the ICO writer packs PNG payloads with their pixel sizes', () => {
  const png = (width, height) => {
    const buffer = Buffer.alloc(24)
    buffer.writeUInt32BE(width, 16)
    buffer.writeUInt32BE(height, 20)
    return buffer
  }
  const ico = buildIco([png(16, 16), png(32, 32)])
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 2)
  assert.equal(ico.readUInt8(6), 16)
  assert.equal(ico.readUInt8(22), 32)
})

test('brand masters are Study marks, not placeholders or third-party artwork', async () => {
  const files = [
    'assets/brand/app-icon-study.svg',
    'assets/brand/app-icon-study-dark.svg',
    'assets/brand/minnex-mark.svg',
    'assets/brand/minnex-mark-small.svg',
  ]
  for (const file of files) {
    const svg = await readFile(join(repoRoot, file), 'utf8')
    assert.match(svg, /Minnex|Memex/)
    assert.doesNotMatch(svg, /placeholder|heroicons|lucide|lorem/i)
  }
})

test('the app shell names the small-mark favicon', async () => {
  const html = await readFile(join(repoRoot, 'index.html'), 'utf8')
  assert.match(html, /rel="icon" href="\.?\/favicon\.svg"/)
  assert.match(html, /href="\.?\/favicon-16\.png"/)
  assert.match(html, /href="\.?\/favicon-32\.png"/)
  assert.match(html, /<title>Minnex Study<\/title>/)
})

test('the committed favicon and desktop icon set exist for the running app', async () => {
  const files = [
    'public/favicon.svg',
    'public/favicon.ico',
    'public/favicon-16.png',
    'public/favicon-32.png',
    'desktop/icons/icon.svg',
    'desktop/icons/icon.png',
    'desktop/icons/icon.ico',
    'desktop/icons/icon.icns',
    'desktop/icons/icon-16.png',
    'desktop/icons/icon-32.png',
    'desktop/icons/icon-48.png',
    'desktop/icons/icon-64.png',
    'desktop/icons/icon-128.png',
    'desktop/icons/icon-256.png',
    'desktop/icons/icon-512.png',
    'assets/brand/export/light/icon.ico',
    'assets/brand/export/dark/icon-512.png',
  ]
  for (const file of files) {
    await access(join(repoRoot, file))
  }
  const favicon = await readFile(join(repoRoot, 'public/favicon.svg'), 'utf8')
  assert.match(favicon, /Minnex Study app icon, light, small/)
})

test('SVG export writes composed sources without leaving the repository', async () => {
  const outputDirectory = 'tests/.tmp-brand-export'
  const absolute = join(repoRoot, outputDirectory)
  try {
    const result = await exportBrandIcons({ outputDirectory, skipRaster: true })
    assert.equal(result.rasterized, false)
    const favicon = await readFile(join(absolute, 'favicon.svg'), 'utf8')
    assert.match(favicon, /M5 19\.5 V6 L12 14/)
  } finally {
    await rm(absolute, { recursive: true, force: true })
  }
})
