// Pack compiler & local preview installer for `minnex-study world build` and `world preview`.
// Compiles a validated world project into a runtime-ready `minnex.pack/1` bundle with
// SHA-256 checksums, normalized & gzipped GeoJSON surface layers, verbatim PMTiles/raster
// assets, optional `lineage.json.gz`, optional `catalog.json` (`minnex.catalog/1`), and
// atomic installation into `<studyHome>/local-packs/<worldId>/`.

import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

import { stablePolityColorIndex } from '../atlas/custom-world-service.mjs'
import { isSafePackRelativePath, validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { currentStudyPaths } from '../study-paths.mjs'
import { checkWorldProject } from './world-checker.mjs'

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function fileExists(path) {
  const info = await lstat(path).catch(() => null)
  return Boolean(info?.isFile() && !info.isSymbolicLink())
}

function toGzipAssetPath(relativePath) {
  return relativePath.endsWith('.gz') ? relativePath : `${relativePath}.gz`
}

function normalizeGeoJsonForPack(parsed, { assignPolityColors = false } = {}) {
  const features = parsed?.type === 'FeatureCollection' && Array.isArray(parsed.features)
    ? parsed.features
    : parsed?.type === 'Feature'
      ? [parsed]
      : []

  const normalized = features.map((feature, index) => {
    const props = feature.properties && typeof feature.properties === 'object' ? { ...feature.properties } : {}
    const featureId = String(feature.id ?? props.id ?? props.realmId ?? `f-${index}`)
    const nextProps = {
      ...props,
      id: featureId,
      name: String(props.name ?? props.label ?? props.title ?? featureId),
    }
    if (assignPolityColors && !Number.isInteger(nextProps.colorIndex)) {
      nextProps.colorIndex = stablePolityColorIndex(props.realmId ?? nextProps.name ?? featureId)
    }
    return {
      type: 'Feature',
      id: featureId,
      geometry: feature.geometry,
      properties: nextProps,
    }
  })

  return { type: 'FeatureCollection', features: normalized }
}

async function readRunningStudyUrl(appsDir) {
  try {
    const record = JSON.parse(await readFile(join(appsDir, 'study.json'), 'utf8'))
    const rawUrl = record?.running?.url ?? record?.url
    if (typeof rawUrl === 'string' && rawUrl.startsWith('http')) {
      return `${rawUrl.replace(/\/+$/u, '')}/#/atlas`
    }
  } catch {
    // Study is not running yet; callers print start instructions.
  }
  return null
}

/**
 * Compiles a custom world project into a runtime-ready `minnex.pack/1` bundle.
 * Supports writing to `--out <pack-dir>` and/or installing directly into
 * `<studyHome>/local-packs/<worldId>/` via `installLocal: true`.
 */
export async function buildWorldPack(rawDir, options = {}) {
  const check = await checkWorldProject(rawDir, { trustTier: options.trustTier })
  if (!check.valid) {
    return {
      ok: false,
      worldId: check.worldId,
      errors: check.errors,
      warnings: check.warnings,
    }
  }

  const rootReal = check.dir
  const rawWorld = JSON.parse(await readFile(join(rootReal, 'world.json'), 'utf8'))
  const worldId = rawWorld.worldId
  const trustTier = options.trustTier ?? rawWorld.trustTier ?? 'local'
  const builtWorld = structuredClone(rawWorld)

  const compiledFiles = new Map()
  const addCompiledFile = (relPath, buffer, role) => {
    if (!isSafePackRelativePath(relPath)) {
      throw new Error(`Unsafe compiled asset path: ${relPath}`)
    }
    compiledFiles.set(relPath, { path: relPath, content: buffer, role })
  }

  const compileGeoJsonAsset = async (srcRelPath, { assignPolityColors = false, role = 'surface-layer' } = {}) => {
    const srcFull = join(rootReal, ...srcRelPath.split('/'))
    const rawBytes = await readFile(srcFull)
    const decoded = srcRelPath.endsWith('.gz') ? gunzipSync(rawBytes) : rawBytes
    const parsed = JSON.parse(decoded.toString('utf8'))
    const normalized = normalizeGeoJsonForPack(parsed, { assignPolityColors })
    const gzipped = gzipSync(Buffer.from(JSON.stringify(normalized), 'utf8'), { level: 9 })
    const outRelPath = toGzipAssetPath(srcRelPath)
    addCompiledFile(outRelPath, gzipped, role)
    return outRelPath
  }

  const copyVerbatimAsset = async (srcRelPath, role = 'surface-asset') => {
    const srcFull = join(rootReal, ...srcRelPath.split('/'))
    const bytes = await readFile(srcFull)
    addCompiledFile(srcRelPath, bytes, role)
    return srcRelPath
  }

  for (const surface of builtWorld.surfaces) {
    for (const [slotId, slot] of Object.entries(surface.semanticLayers ?? {})) {
      if (!slot || !slot.sourceAsset || slot.sourceFormat === 'procedural') continue
      if (!slot.sourceFormat || slot.sourceFormat === 'geojson') {
        slot.sourceAsset = await compileGeoJsonAsset(slot.sourceAsset, {
          assignPolityColors: slotId === 'polities',
          role: `layer:${slotId}`,
        })
      } else {
        await copyVerbatimAsset(slot.sourceAsset, `layer:${slotId}`)
      }
    }

    const landRel = `surfaces/${surface.surfaceId}/land.geojson`
    if (await fileExists(join(rootReal, ...landRel.split('/')))) {
      await compileGeoJsonAsset(landRel, { role: 'surface-land' })
    }

    for (const level of surface.levels ?? []) {
      if (level.floorplanAsset) {
        level.floorplanAsset = await compileGeoJsonAsset(level.floorplanAsset, { role: 'surface-floorplan' })
      }
    }
  }

  // Optional lineage.json -> lineage.json.gz
  const lineagePath = join(rootReal, 'lineage.json')
  if (await fileExists(lineagePath)) {
    const rawLineage = JSON.parse(await readFile(lineagePath, 'utf8'))
    const lineageGz = gzipSync(Buffer.from(JSON.stringify(rawLineage), 'utf8'), { level: 9 })
    addCompiledFile('lineage.json.gz', lineageGz, 'lineage')
  }

  // Copy license file if declared.
  if (builtWorld.license?.file && await fileExists(join(rootReal, ...builtWorld.license.file.split('/')))) {
    await copyVerbatimAsset(builtWorld.license.file, 'license')
  }

  // Serialize compiled world.json
  const worldBuffer = Buffer.from(`${JSON.stringify(builtWorld, null, 2)}\n`, 'utf8')
  addCompiledFile('world.json', worldBuffer, 'world-manifest')

  const license = builtWorld.license ?? {
    spdx: 'LicenseRef-User-Personal',
    commercial: 'restricted',
    limits: ['Private personal world atlas on this device.'],
    attribution: `${builtWorld.title} (personal local atlas).`,
    acceptance: 'none',
  }

  const origin = trustTier === 'local' ? 'local' : 'upstream'
  const baseUrl = typeof options.baseUrl === 'string' && options.baseUrl.startsWith('https://')
    ? options.baseUrl.replace(/\/+$/u, '')
    : null

  const packFilesList = [...compiledFiles.values()]
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((entry) => ({
      path: entry.path,
      bytes: entry.content.length,
      sha256: sha256Buffer(entry.content),
      role: entry.role,
      ...(origin !== 'local' && baseUrl ? { url: `${baseUrl}/${entry.path}` } : {}),
    }))

  const packManifest = {
    format: 'minnex.pack/1',
    id: worldId,
    version: builtWorld.version,
    title: builtWorld.title,
    kind: 'map',
    engine: 'files',
    capabilities: ['study.worlds.list', 'study.surfaces.list', 'study.atlas.features'],
    origin: origin !== 'local' && !baseUrl ? 'local' : origin,
    source: {
      publisher: builtWorld.title,
      homepage: origin !== 'local' && baseUrl ? baseUrl : `local://${worldId}`,
      revision: builtWorld.version,
    },
    license: origin !== 'local' && !baseUrl
      ? {
          spdx: license.spdx || 'LicenseRef-User-Personal',
          commercial: license.commercial || 'restricted',
          limits: Array.isArray(license.limits) ? license.limits : [],
          attribution: license.attribution ?? `${builtWorld.title} world pack.`,
          acceptance: license.acceptance ?? 'none',
          ...(license.url ? { url: license.url } : {}),
          ...(license.file ? { file: license.file } : {}),
        }
      : license,
    files: packFilesList,
  }

  const packCheck = validateStudyArtifact({
    format: 'minnex.pack/1',
    data: packManifest,
    trustTier: packManifest.origin === 'local' ? 'local' : trustTier,
  })
  if (!packCheck.valid) {
    return {
      ok: false,
      worldId,
      errors: packCheck.errors,
      warnings: [...check.warnings, ...packCheck.warnings],
    }
  }

  const packManifestBuffer = Buffer.from(`${JSON.stringify(packManifest, null, 2)}\n`, 'utf8')
  let catalogBuffer = null
  if (options.includeCatalog) {
    const totalBytes = packFilesList.reduce((sum, item) => sum + item.bytes, 0)
    const catalogFeed = {
      format: 'minnex.catalog/1',
      id: `${worldId}-catalog`,
      title: `${builtWorld.title} Catalog`,
      version: builtWorld.version,
      updatedAt: new Date().toISOString().slice(0, 10),
      trustTier: packManifest.origin === 'local' ? 'local' : trustTier,
      publisher: {
        name: builtWorld.title,
        homepage: baseUrl ?? 'https://minnex.app/study/worlds',
      },
      packs: [
        {
          id: worldId,
          version: builtWorld.version,
          title: builtWorld.title,
          summary: builtWorld.summary,
          worldId,
          surfaceId: builtWorld.defaultSurfaceId,
          trustTier: packManifest.origin === 'local' ? 'local' : trustTier,
          packKind: 'world',
          category: 'worlds',
          estimatedDownloadBytes: totalBytes,
          requiredDiskBytes: totalBytes,
          license: packManifest.license,
          assets: packFilesList.map((file, idx) => ({
            id: `asset-${idx + 1}`,
            name: file.path,
            path: file.path,
            sha256: file.sha256,
            bytes: file.bytes,
            role: file.role,
            ...(file.url ? { url: file.url } : {}),
          })),
        },
      ],
    }
    const catCheck = validateStudyArtifact({
      format: 'minnex.catalog/1',
      data: catalogFeed,
      trustTier: catalogFeed.trustTier,
    })
    if (!catCheck.valid) {
      return { ok: false, worldId, errors: catCheck.errors, warnings: catCheck.warnings }
    }
    catalogBuffer = Buffer.from(`${JSON.stringify(catalogFeed, null, 2)}\n`, 'utf8')
  }

  const writeBundleTo = async (destinationDir) => {
    await mkdir(destinationDir, { recursive: true })
    for (const entry of compiledFiles.values()) {
      const target = join(destinationDir, ...entry.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, entry.content)
    }
    await writeFile(join(destinationDir, 'minnex.pack.json'), packManifestBuffer)
    if (catalogBuffer) {
      await writeFile(join(destinationDir, 'catalog.json'), catalogBuffer)
    }
  }

  let outDir = null
  if (options.outDir) {
    outDir = resolve(String(options.outDir))
    const parent = dirname(outDir)
    await mkdir(parent, { recursive: true })
    const staging = join(parent, `.staging-world-${worldId}-${randomUUID()}`)
    try {
      await writeBundleTo(staging)
      await rm(outDir, { recursive: true, force: true })
      await rename(staging, outDir)
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  let installDir = null
  if (options.installLocal) {
    const paths = currentStudyPaths()
    const studyHome = options.studyHome ? resolve(String(options.studyHome)) : paths.data
    const localPacksDir = join(studyHome, 'local-packs')
    await mkdir(localPacksDir, { recursive: true })
    const localRootReal = await realpath(localPacksDir)
    const targetDir = resolve(localRootReal, worldId)
    if (!targetDir.startsWith(`${localRootReal}${sep}`)) {
      throw new Error('Target world installation path escapes <studyHome>/local-packs.')
    }
    const staging = join(localRootReal, `.staging-world-${worldId}-${randomUUID()}`)
    try {
      if (outDir) {
        await cp(outDir, staging, { recursive: true })
      } else {
        await writeBundleTo(staging)
      }
      await rm(targetDir, { recursive: true, force: true })
      await rename(staging, targetDir)
      installDir = targetDir
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  return {
    ok: true,
    worldId,
    version: builtWorld.version,
    title: builtWorld.title,
    outDir,
    installDir,
    files: packFilesList.map((file) => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })),
    packManifestPath: outDir ? join(outDir, 'minnex.pack.json') : (installDir ? join(installDir, 'minnex.pack.json') : null),
    catalogPath: catalogBuffer && outDir ? join(outDir, 'catalog.json') : null,
    stats: check.stats,
    warnings: check.warnings,
  }
}

/**
 * Stages/builds a world project straight into `<studyHome>/local-packs/<worldId>/` for immediate preview in Study.
 */
export async function previewWorldProject(rawDir, options = {}) {
  const paths = currentStudyPaths()
  const appsDir = options.appsDir ? resolve(String(options.appsDir)) : paths.apps
  const built = await buildWorldPack(rawDir, {
    installLocal: true,
    studyHome: options.studyHome,
    trustTier: options.trustTier,
  })
  if (!built.ok) return built
  const runningUrl = await readRunningStudyUrl(appsDir)
  return {
    ...built,
    runningUrl,
  }
}
