// Installed resources live in the shared Minnex pack store (contracts/packs.md), so every app and
// Minnex.Node see the same copy. Study's own downloader still fetches and validates; this module
// turns a validated folder of files into a minnex.pack/1 version under the store's locks, through
// the layout writer of @tjalve/minnex-packs.

import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, copyFile, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { MANIFEST_FILE, PACK_FORMAT, STORE_FORMAT, STORE_INDEX, activatePack, packDigest, packFolder, stagePack, withStoreLock } from '@tjalve/minnex-packs'

const PROGRAM = 'minnex-study'
const LOCK_WAIT_MS = 30_000
const PUBLIC_DOMAIN = 'LicenseRef-Public-Domain'

export const TRUST_TIERS = Object.freeze(['official', 'publisher', 'local'])
export const USER_PERSONAL_SPDX = 'LicenseRef-User-Personal'
export const LOCAL_PACK_LIMITS = Object.freeze([
  'Personal local library copy only. Not for redistribution or public export.',
])

// What a stored `directory` of an active manifest looks like when it names a pack version or a
// private local pack stored under <studyHome>/local-packs/.
export const PACK_DIRECTORY_PREFIX = 'pack:'
export const LOCAL_PACK_DIRECTORY_PREFIX = 'local:'

const PACK_KINDS = { corpus: 'corpus', evidence: 'data', data: 'data', map: 'map' }
const SPDX_ATOM_RE = /^(?:LicenseRef-[A-Za-z0-9][A-Za-z0-9.-]{0,63}|[A-Za-z0-9][A-Za-z0-9.+-]{0,63})$/u

export function isValidSpdxExpression(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 256) return false
  if (trimmed.toLowerCase() === 'unknown') return false
  const atoms = trimmed.split(/\s+(?:AND|OR)\s+/u)
  return atoms.length > 0 && atoms.every((atom) => SPDX_ATOM_RE.test(atom) && atom.toLowerCase() !== 'unknown')
}

export function packTrustTier(resource) {
  const tier = resource?.trustTier
  if (tier === 'local' || tier === 'publisher' || tier === 'official') return tier
  return 'official'
}

// Packs Minnex made from its sources, each saying what was done. Everything else is the publisher's.
const MINNEX_MADE = {
  'wikidata-realms': 'Selected facts of the realms the map names, from Wikidata.',
  lineage: 'Selected office holders, their dates and families, from Wikidata.',
  'world-landmarks': 'Selected notable places, from Wikidata.',
  'ohm-boundaries': 'Dated country borders extracted from OpenHistoricalMap.',
  'ohm-offline': 'Offline OpenHistoricalMap historical vector tiles built from the CC0 planet archive.',
  'world-map-art': 'Engraved map imagery rendered from the listed sources.',
  'world-settlement-art': 'Drawings of towns made for the map.',
  'world-terrain-relief': 'Global z0–z6 Terrarium WebP elevation extract from the official Mapterhorn planet PMTiles archive.',
  'world-terrain-relief-low': 'Compact global z0–z5 Terrarium WebP elevation extract from the official Mapterhorn planet PMTiles archive.',
  'world-atlas-index': 'Pre-compiled offline spatial and temporal SQLite index built from the pinned open atlas sources.',
}

// Resources that mix sources under different terms: the rights line stays the full statement.
const MIXED_LICENSES = {
  'historical-map': { spdx: `CC-BY-3.0 AND ${PUBLIC_DOMAIN}`, commercial: 'allowed' },
  'world-history-atlas': { spdx: `CC-BY-4.0 AND CC0-1.0 AND ${PUBLIC_DOMAIN}`, commercial: 'allowed' },
  'world-atlas-index': { spdx: `CC-BY-4.0 AND CC-BY-3.0 AND CC0-1.0 AND ${PUBLIC_DOMAIN}`, commercial: 'allowed' },
  'world-settlements': { spdx: `CC-BY-4.0 AND CC-BY-3.0 AND CC0-1.0 AND ${PUBLIC_DOMAIN}`, commercial: 'allowed' },
  'world-map-art': { spdx: `CC-BY-4.0 AND CC-BY-NC-SA-4.0 AND CC0-1.0 AND ${PUBLIC_DOMAIN}`, commercial: 'restricted', limits: ['HYDE 3.3 is labelled non-commercial.'] },
  'world-settlement-art': { spdx: 'AGPL-3.0-or-later', commercial: 'allowed' },
  'world-terrain-relief': { spdx: 'LicenseRef-Copernicus-Open AND CC-BY-4.0', commercial: 'allowed' },
  'world-terrain-relief-low': { spdx: 'LicenseRef-Copernicus-Open AND CC-BY-4.0', commercial: 'allowed' },
  'ebible-dan1931': { spdx: 'LicenseRef-Project-Gutenberg', commercial: 'allowed' },
  'heimskringla': { spdx: `${PUBLIC_DOMAIN} AND LicenseRef-Project-Gutenberg`, commercial: 'allowed' },
  'ebible-swef': { spdx: 'LicenseRef-Redistributable-Unmodified', commercial: 'restricted', limits: ['Unmodified copies only.'] },
}

const RIGHTS_LICENSES = [
  [/Noncommercial-NoDerivatives/iu, { spdx: 'CC-BY-NC-ND-4.0', commercial: 'restricted', limits: ['Non-commercial use only.', 'No derivatives.'] }],
  [/Attribution-NoDerivatives/iu, { spdx: 'CC-BY-ND-4.0', commercial: 'allowed', limits: ['No derivatives.'] }],
  [/Attribution-ShareAlike 4\.0|CC BY-SA 4\.0/iu, { spdx: 'CC-BY-SA-4.0', commercial: 'allowed' }],
  [/CC0/iu, { spdx: 'CC0-1.0', commercial: 'allowed' }],
  [/CC BY 4\.0/iu, { spdx: 'CC-BY-4.0', commercial: 'allowed' }],
  [/^public domain/iu, { spdx: PUBLIC_DOMAIN, commercial: 'allowed' }],
]

// The licences of the data a file of the resource carries beside its main text, as the file names them: a
// book's names pack credits CC BY and CC0 place data next to a public-domain text.
function assetLicenses(resource) {
  return (resource.assets ?? []).flatMap((asset) => (typeof asset.license === 'string' && asset.license ? asset.license.split(' AND ') : []))
}

// The sentence a book's names pack adds to the rights line (scripts/data/pin-work-names.mjs). The main text's
// licence is read from the rights line before it, so a pack's CC0 identities never stand for the book's own.
const NAMES_PACK_RIGHTS = /\s*(?:The people and places list was (?:made by Memex|prepared by Minnex)|Prepared by Minnex)[\s\S]*$/u

function normalizeLimits(limits) {
  if (!Array.isArray(limits)) return []
  return limits
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

function publisherPackLicense(resource) {
  const declared = resource.license
  if (!declared || typeof declared !== 'object') {
    throw new Error(`${resource.id} is a publisher pack without a declared license object.`)
  }
  const spdx = typeof declared.spdx === 'string' ? declared.spdx.trim() : ''
  if (!isValidSpdxExpression(spdx) || spdx.split(/\s+(?:AND|OR)\s+/u).includes(USER_PERSONAL_SPDX)) {
    throw new Error(`${resource.id} has an invalid publisher SPDX license: ${spdx || '(missing)'}.`)
  }
  const commercial = declared.commercial
  if (commercial !== 'allowed' && commercial !== 'restricted') {
    throw new Error(`${resource.id} must declare license.commercial as "allowed" or "restricted".`)
  }
  const acceptance = declared.acceptance === 'required' ? 'required' : 'none'
  const file = typeof declared.file === 'string' && declared.file.trim().length > 0 ? declared.file.trim() : null
  if (acceptance === 'required' && !file) {
    throw new Error(`${resource.id} requires license acceptance and must name license.file (for example LICENSE.txt).`)
  }
  const url = typeof declared.url === 'string' && /^https:\/\//u.test(declared.url)
    ? declared.url
    : (typeof resource.sourceUrl === 'string' && /^https:\/\//u.test(resource.sourceUrl) ? resource.sourceUrl : null)
  if (!url) {
    throw new Error(`${resource.id} requires an HTTPS license URL.`)
  }
  return {
    spdx,
    url,
    ...(file ? { file } : {}),
    commercial,
    limits: normalizeLimits(declared.limits),
    attribution: typeof declared.attribution === 'string' && declared.attribution.trim().length > 0
      ? declared.attribution.trim()
      : (resource.attribution ?? null),
    acceptance,
  }
}

function localPackLicense(resource) {
  return {
    spdx: USER_PERSONAL_SPDX,
    url: typeof resource.sourceUrl === 'string' && /^https:\/\//u.test(resource.sourceUrl) ? resource.sourceUrl : null,
    commercial: 'restricted',
    limits: [...LOCAL_PACK_LIMITS],
    attribution: typeof resource.attribution === 'string' && resource.attribution.trim().length > 0
      ? resource.attribution.trim()
      : 'Personal local import',
    acceptance: 'none',
  }
}

/** The license fields of a resource's pack, honoring official, publisher, and local trust tiers. */
export function packLicense(resource) {
  const tier = packTrustTier(resource)
  if (tier === 'local') return localPackLicense(resource)
  if (tier === 'publisher') return publisherPackLicense(resource)

  const textRights = (resource.rights ?? '').replace(NAMES_PACK_RIGHTS, '')
  const license = MIXED_LICENSES[resource.id] ?? RIGHTS_LICENSES.find(([pattern]) => pattern.test(textRights))?.[1]
  if (!license) throw new Error(`${resource.id} has rights no pack license is known for.`)
  // A resource whose files mix licences is labelled with all of them, the main text's first.
  const spdx = [...new Set([...license.spdx.split(' AND '), ...assetLicenses(resource)])].join(' AND ')
  return {
    spdx,
    url: resource.sourceUrl,
    commercial: license.commercial,
    limits: license.limits ?? [],
    attribution: resource.attribution,
    acceptance: 'none',
  }
}

/** A pack version is the published version in the characters a pack version allows. */
export function packVersion(publishedVersion) {
  return publishedVersion.replace(/[^0-9A-Za-z._+-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 64).replace(/-+$/u, '')
}

/**
 * The minnex.pack/1 manifest of an installed resource.
 *
 * @param {object} resource the catalog resource
 * @param {string} version the installed source version
 * @param {Array<{ name: string, url?: string, bytes: number, sha256: string }>} files
 */
export function packManifest(resource, version, files) {
  const tier = packTrustTier(resource)
  const license = packLicense(resource)
  if (tier === 'local') {
    return {
      format: PACK_FORMAT,
      id: resource.id,
      version: packVersion(version),
      title: resource.title,
      kind: PACK_KINDS[resource.kind] ?? 'corpus',
      engine: 'files',
      capabilities: [],
      origin: 'local',
      source: {
        publisher: resource.sourceName ?? 'Local library',
        homepage: resource.sourceUrl ?? null,
        revision: version,
      },
      license,
      files: files.map((file) => ({
        path: file.name,
        bytes: file.bytes,
        sha256: file.sha256,
        ...(file.role ? { role: file.role } : {}),
      })),
    }
  }
  const notice = tier === 'official' ? MINNEX_MADE[resource.id] : undefined
  return {
    format: PACK_FORMAT,
    id: resource.id,
    version: packVersion(version),
    title: resource.title,
    kind: PACK_KINDS[resource.kind] ?? 'data',
    engine: 'files',
    capabilities: [],
    origin: notice ? 'minnex' : 'upstream',
    ...(notice ? { derivedFrom: { url: resource.sourceUrl, revision: version, license: license.spdx, notice } } : {}),
    source: { publisher: resource.sourceName ?? resource.title, homepage: resource.sourceUrl, revision: version },
    license,
    files: files.map((file) => ({ path: file.name, bytes: file.bytes, sha256: file.sha256, url: file.url ?? resource.sourceUrl })),
  }
}

async function moveFile(from, to) {
  await mkdir(dirname(to), { recursive: true })
  try {
    await rename(from, to)
  } catch (error) {
    // The cache and the pack store can be on different volumes.
    if (error.code === 'EXDEV') {
      await copyFile(from, to)
      await rm(from, { force: true })
      return
    }
    // A run that stopped between the move and the activation left this file in staging already.
    if (error.code === 'ENOENT' && await exists(to)) return
    throw error
  }
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function fileHash(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// Whether a version folder holds every file of the manifest, byte for byte.
async function versionIsWhole(directory, manifest) {
  for (const file of manifest.files) {
    const path = join(directory, ...file.path.split('/'))
    if (!(await exists(path)) || await fileHash(path) !== file.sha256) return false
  }
  return true
}

/**
 * Moves validated files out of `directory` into a pack version and makes it the active one. The
 * same version already whole in the store only becomes active again, which also finishes a run
 * that stopped after the folder was renamed. A damaged folder of that version goes first: the
 * store's writer keeps a folder it finds, and these files are the repair.
 *
 * @returns {Promise<string>} the stored directory of the active manifest
 */
export async function publishResourcePack(root, manifest, directory, { acceptances } = {}) {
  await mkdir(root, { recursive: true })
  const folder = packFolder(manifest)
  const target = join(root, ...folder.split('/'))
  if (await exists(join(target, MANIFEST_FILE))) {
    if (await versionIsWhole(target, manifest)) {
      await restoreResourcePack(root, manifest.id, manifest.version, packDigest(manifest.files), folder)
      return `${PACK_DIRECTORY_PREFIX}${folder}`
    }
    await withStoreLock(root, () => rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }), { program: PROGRAM, waitMs: LOCK_WAIT_MS })
  }
  const staged = await stagePack(manifest, { root, program: PROGRAM, ...(acceptances ? { acceptances } : {}) })
  const moved = []
  try {
    for (const file of manifest.files) {
      await moveFile(join(directory, file.path), staged.filePath(file))
      moved.push(file)
    }
    const published = await activatePack(staged, { program: PROGRAM, lockWaitMs: LOCK_WAIT_MS, ...(acceptances ? { acceptances } : {}) })
    return `${PACK_DIRECTORY_PREFIX}${published.folder}`
  } catch (error) {
    // The files go back, so a version that cannot become a pack stays exactly as it was.
    for (const file of moved) await moveFile(staged.filePath(file), join(directory, file.path)).catch(() => undefined)
    await staged.close()
    throw error
  }
}

// packs.json as it stands. Minnex.Node and other writers keep their own entries and keys in it, so
// only the named pack is ever changed.
async function readRawStoreIndex(root) {
  try {
    return JSON.parse(await readFile(join(root, STORE_INDEX), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return { format: STORE_FORMAT, packs: {} }
    throw error
  }
}

async function writeStoreIndex(root, index) {
  const temporary = join(root, `${STORE_INDEX}.${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, `${JSON.stringify(index, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, join(root, STORE_INDEX))
  } finally {
    await rm(temporary, { force: true })
  }
}

/**
 * Removes the versions of a pack from the store, under its lock. `keepFolder`, a version folder's
 * absolute path, stays with its entry in packs.json; without one the pack leaves the index too.
 */
export async function removeResourcePack(root, id, keepFolder = null) {
  const packDirectory = join(root, id)
  await mkdir(root, { recursive: true })
  await withStoreLock(root, async () => {
    const index = await readRawStoreIndex(root)
    if (index.packs?.[id] && !keepFolder) {
      const { [id]: _removed, ...packs } = index.packs
      await writeStoreIndex(root, { ...index, packs })
    }
    const entries = await readdir(packDirectory, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const keep = keepFolder ? await realpath(keepFolder) : null
    for (const entry of entries) {
      const candidate = join(packDirectory, entry.name)
      if (keep && await realpath(candidate) === keep) continue
      await rm(candidate, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
    }
    if (!keep) await rm(packDirectory, { recursive: true, force: true })
  }, { program: PROGRAM, waitMs: LOCK_WAIT_MS })
}

/** Makes an installed version the active one, keeping the rest of packs.json as it stands. */
export async function restoreResourcePack(root, id, version, digest, folder) {
  await withStoreLock(root, async () => {
    const index = await readRawStoreIndex(root)
    await writeStoreIndex(root, {
      ...index,
      packs: { ...index.packs, [id]: { version, digest, folder, activatedAt: new Date().toISOString().replace(/\.\d+Z$/u, 'Z') } },
    })
  }, { program: PROGRAM, waitMs: LOCK_WAIT_MS })
}
