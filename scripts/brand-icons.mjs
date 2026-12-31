import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ICON_SIZES = Object.freeze([512, 256, 128, 64, 48, 32, 16])
export const SMALL_ICON_MAX_SIZE = 32
export const ICO_SIZES = Object.freeze([16, 32, 48, 256])
export const DEFAULT_EXPORT_SEGMENTS = Object.freeze(['assets', 'brand', 'export'])

export function repositoryRootFrom(moduleUrl) {
  return fileURLToPath(new URL('..', moduleUrl))
}

export function brandMastersDirectory(repoRoot) {
  return join(repoRoot, 'assets', 'brand')
}

export function defaultExportDirectory(repoRoot) {
  return join(repoRoot, ...DEFAULT_EXPORT_SEGMENTS)
}

export function desktopIconsDirectory(repoRoot) {
  return join(repoRoot, 'desktop', 'icons')
}

export function publicDirectory(repoRoot) {
  return join(repoRoot, 'public')
}

function withRootSeparator(root) {
  const resolved = resolve(root)
  return resolved.endsWith(sep) ? resolved : `${resolved}${sep}`
}

export async function resolveOutputDirectory(repoRoot, requested) {
  const root = resolve(repoRoot)
  if (requested == null || String(requested).trim() === '') {
    return defaultExportDirectory(root)
  }
  const value = String(requested).trim()
  if (isAbsolute(value)) {
    throw new Error('Output directory must be a path inside the repository.')
  }
  const rawSegments = value.replaceAll('\\', '/').split('/').filter((segment) => segment !== '' && segment !== '.')
  if (rawSegments.includes('..')) {
    throw new Error('Output directory must not contain parent-directory segments.')
  }
  const normalized = normalize(value)
  if (normalized.split(/[\\/]+/).includes('..')) {
    throw new Error('Output directory must not contain parent-directory segments.')
  }
  const resolved = resolve(root, normalized)
  if (resolved !== root && !resolved.startsWith(withRootSeparator(root))) {
    throw new Error('Output directory must be a path inside the repository.')
  }
  return resolved
}

async function assertNoLinkedAncestors(root, candidate) {
  let current = resolve(candidate)
  const repoRoot = resolve(root)
  while (true) {
    try {
      const status = await lstat(current)
      if (status.isSymbolicLink()) {
        throw new Error('Output path must not be a symbolic link or junction.')
      }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error
    }
    if (current === repoRoot) break
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

export async function assertSafeRepositoryPath(repoRoot, candidate) {
  const root = resolve(repoRoot)
  const resolved = resolve(candidate)
  if (resolved !== root && !resolved.startsWith(withRootSeparator(root))) {
    throw new Error(`Refusing to write outside the repository: ${relative(root, resolved) || candidate}`)
  }
  await assertNoLinkedAncestors(root, resolved)
  try {
    const real = await realpath(resolved)
    if (real !== root && !real.startsWith(withRootSeparator(root))) {
      throw new Error('Output path escaped the repository through a link.')
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') return resolved
    throw error
  }
  return resolved
}

export async function ensureSafeDirectory(repoRoot, directory) {
  const safe = await assertSafeRepositoryPath(repoRoot, directory)
  await mkdir(safe, { recursive: true })
  const status = await lstat(safe)
  if (status.isSymbolicLink() || !status.isDirectory()) {
    throw new Error('Output path must be a regular directory inside the repository.')
  }
  const real = await realpath(safe)
  const root = resolve(repoRoot)
  if (real !== root && !real.startsWith(withRootSeparator(root))) {
    throw new Error('Output directory escaped the repository through a link.')
  }
  return real
}

function svgInnerMarkup(svgText, fileName) {
  const openEnd = svgText.indexOf('>')
  const closeStart = svgText.lastIndexOf('</svg>')
  if (openEnd === -1 || closeStart === -1) throw new Error(`${fileName} is not an SVG document.`)
  return svgText
    .slice(openEnd + 1, closeStart)
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
}

function attribute(svgText, name) {
  const match = svgText.match(new RegExp(`\\b${name}="([^"]+)"`))
  if (!match) throw new Error(`Missing ${name} on the app icon tile.`)
  return match[1]
}

export async function readBrandMasters(repoRoot) {
  const directory = brandMastersDirectory(repoRoot)
  const [light, dark, displayMark, smallMark] = await Promise.all([
    readFile(join(directory, 'app-icon-study.svg'), 'utf8'),
    readFile(join(directory, 'app-icon-study-dark.svg'), 'utf8'),
    readFile(join(directory, 'minnex-mark.svg'), 'utf8'),
    readFile(join(directory, 'minnex-mark-small.svg'), 'utf8'),
  ])
  return { light, dark, displayMark, smallMark }
}

export function composeAppIconSvg(masters, { variant, size }) {
  const tile = variant === 'dark' ? masters.dark : masters.light
  const small = size <= SMALL_ICON_MAX_SIZE
  if (!small) return tile
  const fill = attribute(tile, 'fill')
  const ink = /color="([^"]+)"/.exec(tile)?.[1]
  if (!ink) throw new Error('App icon tile is missing ink color.')
  const mark = svgInnerMarkup(masters.smallMark, 'minnex-mark-small.svg')
  const label = variant === 'dark' ? 'dark, small' : 'light, small'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <title>Memex.Study app icon, ${label}</title>
  <rect width="512" height="512" rx="116" fill="${fill}"/>
  <g transform="translate(88 88) scale(14)" color="${ink}">
    ${mark}
  </g>
</svg>
`
}

export function composeFaviconSvg(masters) {
  return composeAppIconSvg(masters, { variant: 'light', size: 32 })
}

export function buildIco(pngBuffers) {
  const count = pngBuffers.length
  const header = Buffer.alloc(6 + count * 16)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(count, 4)
  const parts = [header]
  let offset = header.length
  pngBuffers.forEach((png, index) => {
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    const entry = 6 + index * 16
    header.writeUInt8(width >= 256 ? 0 : width, entry)
    header.writeUInt8(height >= 256 ? 0 : height, entry + 1)
    header.writeUInt8(0, entry + 2)
    header.writeUInt8(0, entry + 3)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    parts.push(png)
    offset += png.length
  })
  return Buffer.concat(parts)
}

export function buildIcns(icons) {
  const chunks = []
  for (const [type, png] of Object.entries(icons)) {
    const header = Buffer.alloc(8)
    header.write(type, 0, 4, 'ascii')
    header.writeUInt32BE(8 + png.length, 4)
    chunks.push(header, png)
  }
  const body = Buffer.concat(chunks)
  const file = Buffer.alloc(8 + body.length)
  file.write('icns', 0, 4, 'ascii')
  file.writeUInt32BE(file.length, 4)
  body.copy(file, 8)
  return file
}

export function exportLayout(exportRoot) {
  const light = join(exportRoot, 'light')
  const dark = join(exportRoot, 'dark')
  return {
    lightDirectory: light,
    darkDirectory: dark,
    sourceDirectory: join(exportRoot, 'source'),
    lightPng: (size) => join(light, `icon-${size}.png`),
    darkPng: (size) => join(dark, `icon-${size}.png`),
    lightIco: join(light, 'icon.ico'),
    darkIco: join(dark, 'icon.ico'),
    lightIcns: join(light, 'icon.icns'),
    darkIcns: join(dark, 'icon.icns'),
    faviconSvg: join(exportRoot, 'favicon.svg'),
    faviconIco: join(exportRoot, 'favicon.ico'),
    favicon16: join(exportRoot, 'favicon-16.png'),
    favicon32: join(exportRoot, 'favicon-32.png'),
  }
}

export function desktopIconTargets(repoRoot) {
  const icons = desktopIconsDirectory(repoRoot)
  return {
    svg: join(icons, 'icon.svg'),
    png: join(icons, 'icon.png'),
    ico: join(icons, 'icon.ico'),
    icns: join(icons, 'icon.icns'),
    sizedPng: (size) => join(icons, `icon-${size}.png`),
  }
}

export function publicFaviconTargets(repoRoot) {
  const directory = publicDirectory(repoRoot)
  return {
    svg: join(directory, 'favicon.svg'),
    ico: join(directory, 'favicon.ico'),
    png16: join(directory, 'favicon-16.png'),
    png32: join(directory, 'favicon-32.png'),
  }
}
