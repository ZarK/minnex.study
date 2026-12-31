// Installed worlds & surfaces discovery for Minnex Study (/api/worlds, study.worlds.list,
// study.surfaces.list, and CustomWorldService). Always includes the built-in Earth world plus
// any valid local or publisher `minnex.study-world/1` manifests installed on this device.

import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

import { SEMANTIC_LAYER_SLOTS } from '../contracts/study-contracts.mjs'
import { validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'

const MAX_WORLD_MANIFEST_BYTES = 2 * 1024 * 1024

/**
 * Returns true only when a managed ResourceStore pack is actively installed on this device
 * (never available/queued/downloading/indexing/error/removing).
 */
export function isInstalledWorldPackState(state) {
  return Boolean(
    state?.activeVersion
    && (state.status === 'installed' || state.status === 'update-available'),
  )
}

export function builtInEarthWorld(currentYear = new Date().getUTCFullYear()) {
  const calendar = {
    id: 'gregorian-astronomical',
    label: 'BCE / CE (astronomical numbering)',
    unitLabel: 'year',
    epochTick: 0,
    minTick: -9999,
    maxTick: currentYear,
    defaultTick: 100,
    eras: [
      {
        id: 'bce',
        label: 'Before Common Era',
        shortLabel: 'BCE',
        direction: 'down',
        startTick: null,
        endTick: 0,
        displayOrigin: 1,
      },
      {
        id: 'ce',
        label: 'Common Era',
        shortLabel: 'CE',
        direction: 'up',
        startTick: 1,
        endTick: null,
        displayOrigin: 1,
      },
    ],
    scrubberMilestones: [
      { tick: -9999, label: 'Deep time' },
      { tick: -1399, label: 'Bronze Age' },
      { tick: -249, label: 'Classical' },
      { tick: 117, label: 'Imperial' },
      { tick: 750, label: 'Medieval' },
      { tick: 1279, label: 'Mongol era' },
      { tick: 1500, label: 'Early modern' },
      { tick: 1800, label: 'Industrial' },
    ],
  }

  return {
    worldId: 'earth',
    version: '1.0.0',
    title: 'Earth',
    summary: 'Historical world atlas spanning deep time through the present.',
    trustTier: 'official',
    builtIn: true,
    defaultSurfaceId: 'earth-globe',
    entityNamespace: 'wikidata',
    calendar,
    surfaces: [
      {
        worldId: 'earth',
        surfaceId: 'earth-globe',
        parentSurfaceId: null,
        title: 'Earth',
        subtitle: 'Historical world atlas',
        kind: 'globe',
        spatial: {
          crs: 'spherical-lonlat',
          radiusKm: 6371,
          bounds: [-180, -85, 180, 85],
          defaultCenter: [15, 28],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 18,
        },
        calendarEras: calendar.eras,
        semanticLayers: SEMANTIC_LAYER_SLOTS.map((slot) => slot.id),
        semanticLayerSlots: Object.fromEntries(
          SEMANTIC_LAYER_SLOTS.map((slot) => [
            slot.id,
            {
              label: slot.defaultEarthLabel,
              description: slot.description,
              timeBehavior: slot.defaultTimeBehavior,
            },
          ]),
        ),
        craft: {
          waterLines: true,
          coastalRipples: true,
          periodShips: true,
          decals: true,
          graticule: true,
          compassRose: true,
          engravedMapArt: true,
        },
        stylePresets: [
          { id: 'parchment', label: 'Parchment', groundHex: '#f1e7ca', waterHex: '#ccd8cf', inkHex: '#2a2118', accentHex: '#95421d', reliefOn: true },
          { id: 'daylight', label: 'Daylight', groundHex: '#e9ecdf', waterHex: '#b3d1de', inkHex: '#253137', accentHex: '#0e7490', reliefOn: true },
          { id: 'midnight', label: 'Midnight', groundHex: '#1d2a29', waterHex: '#0a1417', inkHex: '#f3efe6', accentHex: '#d47a52', reliefOn: true },
        ],
        levels: [],
        portals: [],
      },
    ],
  }
}

function summarizeSurface(worldId, surface, eras) {
  return {
    worldId,
    surfaceId: surface.surfaceId,
    parentSurfaceId: surface.parentSurfaceId ?? null,
    title: surface.title,
    subtitle: surface.summary ?? undefined,
    kind: surface.kind,
    ...(Number.isSafeInteger(surface.defaultTick) ? { defaultTick: surface.defaultTick } : {}),
    ...(surface.timelineBounds ? { timelineBounds: surface.timelineBounds } : {}),
    ...(Array.isArray(surface.scrubberMilestones) ? { scrubberMilestones: surface.scrubberMilestones } : {}),
    spatial: surface.spatial,
    calendarEras: eras,
    semanticLayers: Object.keys(surface.semanticLayers ?? {}),
    semanticLayerSlots: surface.semanticLayers ?? {},
    craft: surface.craft ?? {},
    stylePresets: surface.stylePresets ?? [],
    levels: surface.levels ?? [],
    portals: surface.portals ?? [],
  }
}

export function summarizeWorldManifest(manifest, { trustTier, packId = null }) {
  const eras = manifest.calendar?.eras ?? []
  const calendar = {
    ...manifest.calendar,
    scrubberMilestones: Array.isArray(manifest.calendar?.scrubberMilestones) ? manifest.calendar.scrubberMilestones : [],
  }
  return {
    worldId: manifest.worldId,
    version: manifest.version,
    title: manifest.title,
    summary: manifest.summary ?? '',
    trustTier: trustTier ?? manifest.trustTier ?? 'local',
    builtIn: false,
    ...(packId ? { packId } : {}),
    defaultSurfaceId: manifest.defaultSurfaceId,
    entityNamespace: manifest.entityNamespace,
    ...(manifest.license ? { license: manifest.license } : {}),
    calendar,
    surfaces: (manifest.surfaces ?? []).map((surface) => summarizeSurface(manifest.worldId, surface, eras)),
  }
}

async function readSafeManifestJson(dirReal, fileName) {
  const manifestPath = join(dirReal, fileName)
  const fileStat = await lstat(manifestPath).catch(() => null)
  if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size > MAX_WORLD_MANIFEST_BYTES) {
    return null
  }
  const resolvedFile = await realpath(manifestPath).catch(() => null)
  if (!resolvedFile || !resolvedFile.startsWith(`${dirReal}${sep}`)) return null
  const parsed = JSON.parse(await readFile(resolvedFile, 'utf8'))
  return { parsed, stat: { mtimeMs: fileStat.mtimeMs, size: fileStat.size } }
}

async function readDirectoryWorldOrExtension(rootDir, { trustTier = 'local', packId = null } = {}) {
  const dirReal = await realpath(rootDir).catch(() => null)
  if (!dirReal) return null

  const worldHit = await readSafeManifestJson(dirReal, 'world.json').catch(() => null)
  if (worldHit?.parsed?.format === 'minnex.study-world/1') {
    const resolvedTier = trustTier ?? worldHit.parsed.trustTier ?? 'local'
    const check = validateStudyArtifact({
      format: 'minnex.study-world/1',
      data: worldHit.parsed,
      trustTier: resolvedTier,
    })
    if (check.valid) {
      return {
        kind: 'world',
        world: summarizeWorldManifest(worldHit.parsed, { trustTier: resolvedTier, packId }),
        manifest: worldHit.parsed,
        rootDir: dirReal,
        manifestStat: worldHit.stat,
        surfaceRoots: new Map(),
        surfaceCredits: new Map(),
      }
    }
  }

  const extHit = (worldHit?.parsed?.format === 'minnex.study-world-extension/1' ? worldHit : null)
    ?? (await readSafeManifestJson(dirReal, 'world-extension.json').catch(() => null))
  if (extHit?.parsed?.format === 'minnex.study-world-extension/1') {
    const resolvedTier = trustTier ?? extHit.parsed.trustTier ?? 'local'
    const check = validateStudyArtifact({
      format: 'minnex.study-world-extension/1',
      data: extHit.parsed,
      trustTier: resolvedTier,
    })
    if (check.valid) {
      return {
        kind: 'extension',
        extension: extHit.parsed,
        trustTier: resolvedTier,
        packId,
        rootDir: dirReal,
        manifestStat: extHit.stat,
      }
    }
  }

  return null
}

async function readLocalWorldOrExtension(rootReal, entryName) {
  const candidateDir = join(rootReal, entryName)
  const dirStat = await lstat(candidateDir).catch(() => null)
  if (!dirStat || !dirStat.isDirectory() || dirStat.isSymbolicLink()) return null
  const resolvedDir = await realpath(candidateDir).catch(() => null)
  if (!resolvedDir || !resolvedDir.startsWith(`${rootReal}${sep}`)) return null
  return readDirectoryWorldOrExtension(resolvedDir, { trustTier: 'local', packId: entryName })
}

async function readCatalogWorldOrExtension(resource, resourceStore) {
  if (!resource || resource.held || resource.withdrawn) return null

  const requireStoreInstalled = async () => {
    if (!resourceStore || typeof resourceStore.readState !== 'function') return true
    const state = await resourceStore.readState(resource.id).catch(() => null)
    return isInstalledWorldPackState(state)
  }

  // Inline manifests (used by unit tests or in-memory publisher stubs).
  if (resource.worldManifest?.format === 'minnex.study-world/1') {
    if (!(await requireStoreInstalled())) return null
    const trustTier = resource.trustTier ?? resource.worldManifest.trustTier ?? 'publisher'
    const check = validateStudyArtifact({
      format: 'minnex.study-world/1',
      data: resource.worldManifest,
      trustTier,
    })
    if (!check.valid) return null
    const rootDir = typeof resource.rootDir === 'string' ? await realpath(resource.rootDir).catch(() => null) : null
    return {
      kind: 'world',
      world: summarizeWorldManifest(resource.worldManifest, { trustTier, packId: resource.id }),
      manifest: resource.worldManifest,
      rootDir,
      manifestStat: null,
      surfaceRoots: new Map(),
      surfaceCredits: new Map(),
    }
  }

  if (resource.worldExtensionManifest?.format === 'minnex.study-world-extension/1') {
    if (!(await requireStoreInstalled())) return null
    const trustTier = resource.trustTier ?? resource.worldExtensionManifest.trustTier ?? 'publisher'
    const check = validateStudyArtifact({
      format: 'minnex.study-world-extension/1',
      data: resource.worldExtensionManifest,
      trustTier,
    })
    if (!check.valid) return null
    const rootDir = typeof resource.rootDir === 'string' ? await realpath(resource.rootDir).catch(() => null) : null
    return {
      kind: 'extension',
      extension: resource.worldExtensionManifest,
      trustTier,
      packId: resource.id,
      rootDir,
      manifestStat: null,
    }
  }

  if (!resourceStore) return null

  // Active installed pack inside ResourceStore (supports optional showcases & publisher packs).
  const hasWorldAsset = Array.isArray(resource.assets) && resource.assets.some((asset) => (
    asset?.name === 'world.json' || asset?.name === 'world-extension.json' || asset?.id === 'world' || asset?.id === 'world-extension'
  ))
  if (!hasWorldAsset && resource.kind !== 'world') return null

  if (!(await requireStoreInstalled())) return null
  if (typeof resourceStore.readActiveManifest === 'function') {
    const active = await resourceStore.readActiveManifest(resource.id).catch(() => null)
    if (active?.directory) {
      return readDirectoryWorldOrExtension(active.directory, {
        trustTier: resource.trustTier ?? 'official',
        packId: resource.id,
      })
    }
    return null
  }

  if (typeof resourceStore.resolveInstalledAssetPath === 'function') {
    const manifestPath = (await resourceStore.resolveInstalledAssetPath(resource.id, 'world.json').catch(() => null))
      ?? (await resourceStore.resolveInstalledAssetPath(resource.id, 'world-extension.json').catch(() => null))
    if (manifestPath) {
      return readDirectoryWorldOrExtension(resolve(manifestPath, '..'), {
        trustTier: resource.trustTier ?? 'publisher',
        packId: resource.id,
      })
    }
  }

  return null
}

function applyWorldExtension(targetRecord, extRecord) {
  const { extension, rootDir } = extRecord
  const world = targetRecord.world
  const eras = world.calendar?.eras ?? []
  const existingSurfaceIds = new Set(world.surfaces.map((surface) => surface.surfaceId))

  for (const rawSurface of extension.surfaces ?? []) {
    if (existingSurfaceIds.has(rawSurface.surfaceId)) continue
    existingSurfaceIds.add(rawSurface.surfaceId)
    world.surfaces.push(summarizeSurface(world.worldId, rawSurface, eras))
    if (rootDir) targetRecord.surfaceRoots.set(rawSurface.surfaceId, rootDir)
    if (extension.license || extension.title) {
      targetRecord.surfaceCredits.set(rawSurface.surfaceId, {
        title: extension.title,
        version: extension.version,
        license: extension.license ?? null,
      })
    }
  }

  for (const attachment of extension.attachPortals ?? []) {
    const host = world.surfaces.find((surface) => surface.surfaceId === attachment.fromSurfaceId)
    if (!host) continue
    const alreadyHas = host.portals.some((portal) => portal.portalId === attachment.portal.portalId)
    if (!alreadyHas) host.portals.push(attachment.portal)
  }
}

/**
 * Returns the active world records for Minnex Study 0.9.0 (strictly Earth, single surface
 * `earth-globe`, zero portals). Any legacy `showcase-*`, planetary, or custom-world packs
 * present on disk are completely ignored.
 */
export async function listInstalledWorldRecords(_options = {}) {
  const earth = builtInEarthWorld()
  return [{
    world: earth,
    manifest: null,
    rootDir: null,
    manifestStat: null,
    surfaceRoots: new Map(),
    surfaceCredits: new Map(),
  }]
}

/**
 * Returns installed worlds for Minnex Study 0.9.0 (strictly built-in Earth).
 */
export async function listInstalledWorlds(options = {}) {
  const records = await listInstalledWorldRecords(options)
  return records.map((record) => record.world)
}
