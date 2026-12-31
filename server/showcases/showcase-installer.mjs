// Offline installer, pack validator, dynamic corpus synchronizer, and redistributable
// bundle writer for Study's optional official showcases (`showcase-world-oz` and
// `showcase-solar-system`).

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { registerDynamicCorpus, unregisterDynamicCorpus } from '../corpus/corpus-registry.mjs'
import {
  buildStudyCorpusEntry,
  parseStudyChapters,
  readStudyNamePack,
  validateStudyCorpusManifest,
} from '../corpus/local-corpus-adapter.mjs'
import { OZ_SHOWCASE_ID, buildOzShowcaseBundle, ozShowcaseResourceDefinition } from './oz-showcase.mjs'
import {
  SOLAR_SYSTEM_SHOWCASE_ID,
  buildSolarSystemShowcaseBundle,
  solarSystemShowcaseResourceDefinition,
} from './solar-system-showcase.mjs'

export { OZ_SHOWCASE_ID, SOLAR_SYSTEM_SHOWCASE_ID }

export const SHOWCASE_IDS = Object.freeze([])

/** Showcases are deferred from 0.9.0; the official catalog exposes strictly Earth resources. */
export function showcaseCatalogResources() {
  return SHOWCASE_IDS
}

/** Returns null: bundled showcases are disabled in this release. */
export function findShowcaseBundle(_showcaseId) {
  return null
}

export function isShowcaseResourceId(resourceId) {
  return typeof resourceId === 'string' && (
    resourceId === OZ_SHOWCASE_ID
    || resourceId === SOLAR_SYSTEM_SHOWCASE_ID
    || /^showcase-/iu.test(resourceId)
  )
}

/**
 * Materializes one pinned asset from a built-in showcase bundle directly to disk (100% offline).
 * Returns `{ bytes, sha256 }` of the written asset.
 */
export async function materializeShowcaseAsset(showcaseId, assetName, destinationPath) {
  const bundle = findShowcaseBundle(showcaseId)
  if (!bundle) {
    throw new Error(`Unknown built-in showcase "${showcaseId}".`)
  }
  const file = bundle.filesByPath.get(assetName)
  if (!file) {
    throw new Error(`Asset "${assetName}" does not exist in showcase "${showcaseId}".`)
  }
  await mkdir(dirname(destinationPath), { recursive: true })
  await writeFile(destinationPath, file.content)
  return { bytes: file.bytes, sha256: file.sha256 }
}

function parseMaybeGzipJson(buffer) {
  const raw = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
    ? gunzipSync(buffer)
    : buffer
  return JSON.parse(raw.toString('utf8'))
}

function assertValidArtifact(format, data, trustTier, label, errorFactory) {
  const check = validateStudyArtifact({ format, data, trustTier })
  if (!check.valid) {
    const first = check.errors[0]
    throw errorFactory(
      'incompatible',
      `${label} failed ${format} validation: ${first?.message ?? 'invalid schema'}.`,
      { errors: check.errors },
    )
  }
}

/**
 * Validates every contract artifact inside a staged showcase pack before ResourceStore activates it.
 */
export async function validateShowcasePack(resource, assetPaths, { errorFactory } = {}) {
  const makeError = errorFactory ?? ((code, message, details = {}) => {
    const err = new Error(message)
    err.code = code
    err.details = details
    return err
  })
  const validator = resource.validator ?? {}
  const trustTier = resource.trustTier ?? 'official'
  const artifactsValidated = []
  let surfaces = 0
  let lineagePeople = 0
  let corpusChapters = 0
  let namesCounts = null

  if (validator.worldAssetId) {
    const worldPath = assetPaths.get(validator.worldAssetId)
    if (!worldPath) throw makeError('incomplete', `Missing world manifest asset "${validator.worldAssetId}".`)
    const worldDoc = parseMaybeGzipJson(await readFile(worldPath))
    assertValidArtifact('minnex.study-world/1', worldDoc, trustTier, 'world.json', makeError)
    surfaces = worldDoc.surfaces.length
    artifactsValidated.push('minnex.study-world/1')
  }

  if (validator.worldExtensionAssetId) {
    const extPath = assetPaths.get(validator.worldExtensionAssetId)
    if (!extPath) throw makeError('incomplete', `Missing world extension asset "${validator.worldExtensionAssetId}".`)
    const extDoc = parseMaybeGzipJson(await readFile(extPath))
    assertValidArtifact('minnex.study-world-extension/1', extDoc, trustTier, 'world-extension.json', makeError)
    surfaces = extDoc.surfaces.length
    artifactsValidated.push('minnex.study-world-extension/1')
  }

  if (validator.lineageAssetId) {
    const lineagePath = assetPaths.get(validator.lineageAssetId)
    if (!lineagePath) throw makeError('incomplete', `Missing lineage asset "${validator.lineageAssetId}".`)
    const lineageDoc = parseMaybeGzipJson(await readFile(lineagePath))
    assertValidArtifact('minnex.study-lineage/1', lineageDoc, trustTier, 'lineage.json.gz', makeError)
    lineagePeople = lineageDoc.people.length
    artifactsValidated.push('minnex.study-lineage/1')
  }

  if (validator.corpusAssetId) {
    const corpusPath = assetPaths.get(validator.corpusAssetId)
    if (!corpusPath) throw makeError('incomplete', `Missing corpus manifest asset "${validator.corpusAssetId}".`)
    const corpusDoc = parseMaybeGzipJson(await readFile(corpusPath))
    assertValidArtifact('minnex.study-corpus/1', corpusDoc, trustTier, 'corpus.json', makeError)
    const manifestProblems = validateStudyCorpusManifest(corpusDoc)
    if (manifestProblems.length > 0) {
      throw makeError('incompatible', `Invalid corpus.json: ${manifestProblems.join('; ')}.`)
    }
    for (let index = 0; index < corpusDoc.editions.length; index += 1) {
      const edition = corpusDoc.editions[index]
      const entryPath = edition.file ?? edition.entryAsset
      const matchedAsset = (resource.assets ?? []).find((asset) => asset.name === entryPath)
      const editionAssetId = edition.assetId ?? matchedAsset?.id ?? `edition-${index + 1}`
      const filePath = assetPaths.get(editionAssetId)
      if (!filePath) throw makeError('incomplete', `Missing edition asset "${editionAssetId}".`)
      const parsed = parseStudyChapters(await readFile(filePath), {
        workId: corpusDoc.workId,
        editionId: edition.id ?? edition.editionId,
        title: corpusDoc.title,
        language: edition.language,
      })
      corpusChapters += parsed.books.length
    }
    artifactsValidated.push('minnex.study-corpus/1')
  }

  if (validator.namesAssetId) {
    const namesPath = assetPaths.get(validator.namesAssetId)
    if (!namesPath) throw makeError('incomplete', `Missing names asset "${validator.namesAssetId}".`)
    const namesBytes = await readFile(namesPath)
    const namesDoc = parseMaybeGzipJson(namesBytes)
    assertValidArtifact('minnex.work-names/4', namesDoc, trustTier, 'names.json', makeError)
    const parsedNames = readStudyNamePack(namesBytes)
    namesCounts = parsedNames.counts
    artifactsValidated.push('minnex.work-names/4')
  }

  return {
    showcaseId: validator.showcaseId ?? resource.id,
    artifactsValidated,
    surfaces,
    ...(lineagePeople > 0 ? { lineagePeople } : {}),
    ...(corpusChapters > 0 ? { corpusChapters } : {}),
    ...(namesCounts ? { names: namesCounts } : {}),
  }
}

/**
 * Unregisters any legacy showcase corpus so leftover on-disk showcase directories from earlier
 * test builds are completely ignored in 0.9.0.
 */
export async function syncInstalledShowcaseCorpora(_resourceStore, catalogRegistry = null) {
  if (catalogRegistry && typeof catalogRegistry.setInstalledShowcaseCorpus === 'function') {
    catalogRegistry.setInstalledShowcaseCorpus(OZ_SHOWCASE_ID, null)
  }
  unregisterDynamicCorpus('oz-wonderful-wizard')
  return []
}

/** Builds a validated `minnex.pack/1` manifest for a standalone showcase bundle export. */
export function buildShowcasePackManifest(bundle, { baseUrl = null } = {}) {
  const normalizedBase = typeof baseUrl === 'string' && baseUrl.startsWith('https://')
    ? baseUrl.replace(/\/+$/u, '')
    : null
  const packOrigin = normalizedBase ? 'upstream' : 'local'
  const capabilities = bundle.worldManifest
    ? ['study.worlds.list', 'study.surfaces.list', 'study.atlas.features', 'study.lineage.graph', 'study.journeys.trace']
    : ['study.worlds.list', 'study.surfaces.list', 'study.atlas.features']

  const packManifest = {
    format: 'minnex.pack/1',
    id: bundle.id,
    version: bundle.version,
    title: bundle.title,
    kind: 'map',
    engine: 'files',
    capabilities,
    origin: packOrigin,
    source: {
      publisher: bundle.sourceName,
      homepage: normalizedBase ?? bundle.sourceUrl,
      revision: bundle.version,
    },
    license: { ...bundle.license },
    files: bundle.files
      .slice()
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((file) => ({
        path: file.path,
        bytes: file.bytes,
        sha256: file.sha256,
        role: file.role,
        ...(normalizedBase ? { url: `${normalizedBase}/${bundle.id}/${file.path}` } : {}),
      })),
  }

  const check = validateStudyArtifact({
    format: 'minnex.pack/1',
    data: packManifest,
    trustTier: packOrigin === 'local' ? 'local' : 'official',
  })
  if (!check.valid) {
    throw new Error(`Showcase pack manifest invalid for ${bundle.id}: ${check.errors.map((e) => e.message).join('; ')}`)
  }
  return packManifest
}

/**
 * Emits a standalone redistributable `minnex.pack/1` bundle directory for one showcase
 * and validates every contract artifact inside it via `validateStudyArtifact()`.
 */
export async function writeShowcasePackBundle(showcaseId, destinationDir, { baseUrl = null } = {}) {
  const bundle = findShowcaseBundle(showcaseId)
  if (!bundle) throw new Error(`Unknown showcase "${showcaseId}".`)

  const artifactChecks = []
  if (bundle.worldManifest) {
    const check = validateStudyArtifact({ format: 'minnex.study-world/1', data: bundle.worldManifest, trustTier: 'official' })
    if (!check.valid) throw new Error(`Invalid world.json: ${check.errors[0]?.message}`)
    artifactChecks.push({ path: 'world.json', format: 'minnex.study-world/1', valid: true })
  }
  if (bundle.extensionManifest) {
    const check = validateStudyArtifact({ format: 'minnex.study-world-extension/1', data: bundle.extensionManifest, trustTier: 'official' })
    if (!check.valid) throw new Error(`Invalid world-extension.json: ${check.errors[0]?.message}`)
    artifactChecks.push({ path: 'world-extension.json', format: 'minnex.study-world-extension/1', valid: true })
  }
  if (bundle.lineageDoc) {
    const check = validateStudyArtifact({ format: 'minnex.study-lineage/1', data: bundle.lineageDoc, trustTier: 'official' })
    if (!check.valid) throw new Error(`Invalid lineage.json.gz: ${check.errors[0]?.message}`)
    artifactChecks.push({ path: 'lineage.json.gz', format: 'minnex.study-lineage/1', valid: true })
  }
  if (bundle.corpusManifest) {
    const check = validateStudyArtifact({ format: 'minnex.study-corpus/1', data: bundle.corpusManifest, trustTier: 'official' })
    if (!check.valid) throw new Error(`Invalid corpus.json: ${check.errors[0]?.message}`)
    artifactChecks.push({ path: 'corpus.json', format: 'minnex.study-corpus/1', valid: true })
  }
  if (bundle.namesDoc) {
    const check = validateStudyArtifact({ format: 'minnex.work-names/4', data: bundle.namesDoc, trustTier: 'official' })
    if (!check.valid) throw new Error(`Invalid names.json: ${check.errors[0]?.message}`)
    artifactChecks.push({ path: 'names.json', format: 'minnex.work-names/4', valid: true })
  }

  const packManifest = buildShowcasePackManifest(bundle, { baseUrl })
  artifactChecks.push({ path: 'minnex.pack.json', format: 'minnex.pack/1', valid: true })

  const outDir = resolve(destinationDir)
  const parent = dirname(outDir)
  await mkdir(parent, { recursive: true })
  const staging = join(parent, `.staging-showcase-${bundle.id}-${randomUUID()}`)
  try {
    await mkdir(staging, { recursive: true })
    for (const file of bundle.files) {
      const target = join(staging, ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, file.content)
    }
    await writeFile(join(staging, 'minnex.pack.json'), `${JSON.stringify(packManifest, null, 2)}\n`, 'utf8')
    await rm(outDir, { recursive: true, force: true })
    await rename(staging, outDir)
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  return {
    id: bundle.id,
    version: bundle.version,
    title: bundle.title,
    outDir,
    totalBytes: bundle.totalBytes,
    fileCount: bundle.files.length,
    packManifest,
    artifactChecks,
  }
}

/**
 * Writes both standalone showcase `minnex.pack/1` bundles plus a verified combined
 * `catalog.json` (`minnex.catalog/1`) into `outRoot`.
 */
export async function buildAllShowcasePacks(outRoot, { baseUrl = null } = {}) {
  const rootDir = resolve(outRoot)
  await mkdir(rootDir, { recursive: true })
  const normalizedBase = typeof baseUrl === 'string' && baseUrl.startsWith('https://')
    ? baseUrl.replace(/\/+$/u, '')
    : null
  const feedTier = normalizedBase ? 'official' : 'local'

  const emitted = []
  for (const showcaseId of SHOWCASE_IDS) {
    emitted.push(await writeShowcasePackBundle(showcaseId, join(rootDir, showcaseId), { baseUrl: normalizedBase }))
  }

  const catalogFeed = {
    format: 'minnex.catalog/1',
    id: 'minnex-study-showcases',
    title: 'Minnex Study Official Showcases',
    summary: 'Copyright-clean optional multi-world and planetary exploration showcases for Minnex Study.',
    version: '1.0.0',
    updatedAt: '2026-12-30',
    trustTier: feedTier,
    publisher: {
      name: 'Minnex Study',
      homepage: normalizedBase ?? 'https://github.com/ZarK/minnex.study',
    },
    packs: emitted.map((entry) => {
      const bundle = findShowcaseBundle(entry.id)
      const defaultSurfaceId = bundle.worldManifest?.defaultSurfaceId
        ?? bundle.extensionManifest?.surfaces?.[0]?.surfaceId
      return {
        id: bundle.id,
        version: bundle.version,
        title: bundle.title,
        summary: bundle.summary,
        worldId: bundle.worldId,
        ...(defaultSurfaceId ? { surfaceId: defaultSurfaceId } : {}),
        trustTier: feedTier,
        packKind: 'world',
        category: 'worlds',
        starter: false,
        sourceName: bundle.sourceName,
        sourceUrl: bundle.sourceUrl,
        estimatedDownloadBytes: bundle.totalBytes,
        requiredDiskBytes: bundle.totalBytes * 3,
        license: { ...bundle.license },
        assets: bundle.files.map((file) => ({
          id: file.id,
          name: file.path,
          path: file.path,
          ...(normalizedBase ? { url: `${normalizedBase}/${bundle.id}/${file.path}` } : {}),
          sha256: file.sha256,
          bytes: file.bytes,
          role: file.role,
        })),
      }
    }),
  }

  const catCheck = validateStudyArtifact({
    format: 'minnex.catalog/1',
    data: catalogFeed,
    trustTier: feedTier,
  })
  if (!catCheck.valid) {
    throw new Error(`Showcase catalog.json failed validation: ${catCheck.errors.map((e) => e.message).join('; ')}`)
  }

  const catalogPath = join(rootDir, 'catalog.json')
  await writeFile(catalogPath, `${JSON.stringify(catalogFeed, null, 2)}\n`, 'utf8')

  return {
    ok: true,
    outDir: rootDir,
    catalogPath,
    catalogFormat: catalogFeed.format,
    packs: emitted,
  }
}
