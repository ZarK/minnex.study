// Deep validator for `minnex-study world check <dir>`.
// Validates `world.json`, optional `lineage.json`, every surface GeoJSON & PMTiles asset,
// coordinate containment within `spatial.bounds`, portal target/level/position integrity,
// calendar era validity, acyclic surface parent graph, and lineage `realmId` references.

import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { PMTilesReader } from '../atlas/pmtiles-reader.mjs'
import { isSafePackRelativePath, validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'

const MAX_JSON_BYTES = 32 * 1024 * 1024

function issue(path, code, message, hint) {
  return { path, code, message, hint }
}

async function resolveProjectFile(rootReal, relativePath) {
  if (!isSafePackRelativePath(relativePath)) {
    return { error: issue(relativePath, 'unsafe_file_path', `Path "${relativePath}" violates safe pack relative path rules.`, 'Use relative "/" paths with no "..", leading "/", or reserved names.') }
  }
  const full = resolve(rootReal, ...relativePath.split('/'))
  if (!full.startsWith(`${rootReal}${sep}`)) {
    return { error: issue(relativePath, 'path_escape', `Asset path "${relativePath}" escapes the project root.`, 'Keep all world assets inside the project directory.') }
  }
  const info = await lstat(full).catch(() => null)
  if (!info || !info.isFile() || info.isSymbolicLink()) {
    return { error: issue(relativePath, 'missing_asset', `Referenced asset "${relativePath}" does not exist as a regular file.`, 'Create the asset file or update sourceAsset/floorplanAsset in world.json.') }
  }
  const realFile = await realpath(full).catch(() => null)
  if (!realFile || !realFile.startsWith(`${rootReal}${sep}`)) {
    return { error: issue(relativePath, 'path_escape', `Asset "${relativePath}" resolves outside the project root.`, 'Remove symlinks pointing outside the project directory.') }
  }
  return { path: realFile, stat: info }
}

async function readJsonOrGzip(filePath, gzipped) {
  const raw = await readFile(filePath)
  const payload = gzipped ? gunzipSync(raw, { maxOutputLength: MAX_JSON_BYTES }) : raw
  return JSON.parse(payload.toString('utf8'))
}

function effectiveBoundsForSurface(surface) {
  if (surface.spatial?.crs === 'planar-bounds') {
    return surface.spatial.bounds
  }
  return surface.spatial?.bounds ?? [-180, -90, 180, 90]
}

function pointWithinBounds(point, bounds) {
  if (!Array.isArray(point) || point.length < 2) return false
  const [x, y] = point
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return false
  const [minX, minY, maxX, maxY] = bounds
  return x >= minX && x <= maxX && y >= minY && y <= maxY
}

function visitGeometryCoordinates(geometry, onCoord) {
  if (!geometry || typeof geometry !== 'object') return false
  if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
    for (const child of geometry.geometries) visitGeometryCoordinates(child, onCoord)
    return true
  }
  const coords = geometry.coordinates
  if (!Array.isArray(coords)) return false
  let found = false
  const walk = (node) => {
    if (!Array.isArray(node)) return
    if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
      found = true
      onCoord(node)
      return
    }
    for (const child of node) walk(child)
  }
  walk(coords)
  return found
}

function checkGeoJsonCollection(data, { assetPath, surface, bounds, errors, collectRealmIds }) {
  const features = data?.type === 'FeatureCollection' && Array.isArray(data.features)
    ? data.features
    : data?.type === 'Feature'
      ? [data]
      : null

  if (!features) {
    errors.push(issue(assetPath, 'invalid_geojson', `${assetPath} must be a GeoJSON FeatureCollection or Feature.`, 'Wrap features in { "type": "FeatureCollection", "features": [...] }.'))
    return 0
  }

  let featureCount = 0
  for (let i = 0; i < features.length; i += 1) {
    const feature = features[i]
    const base = `${assetPath}:features[${i}]`
    if (!feature || feature.type !== 'Feature' || !feature.geometry) {
      errors.push(issue(base, 'invalid_geojson_feature', 'GeoJSON entry must be a Feature with a geometry object.', 'Provide { "type": "Feature", "geometry": ..., "properties": ... }.'))
      continue
    }
    featureCount += 1

    let firstBadCoord = null
    const hasCoords = visitGeometryCoordinates(feature.geometry, (coord) => {
      if (!firstBadCoord && !pointWithinBounds(coord, bounds)) {
        firstBadCoord = coord
      }
    })
    if (!hasCoords) {
      errors.push(issue(`${base}.geometry`, 'empty_geometry', `Feature "${feature.id ?? i}" has no numeric coordinates.`, 'Add valid geometry coordinates.'))
    } else if (firstBadCoord) {
      errors.push(issue(
        `${base}.geometry`,
        'coordinate_out_of_bounds',
        `Feature "${feature.id ?? feature.properties?.name ?? i}" coordinate [${firstBadCoord[0]}, ${firstBadCoord[1]}] lies outside surface "${surface.surfaceId}" spatial.bounds [${bounds.join(', ')}].`,
        `Adjust feature coordinates to fall within [${bounds.join(', ')}] or widen spatial.bounds in world.json.`,
      ))
    }

    if (collectRealmIds) {
      const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : {}
      for (const candidate of [feature.id, props.id, props.realmId]) {
        if (typeof candidate === 'string' && candidate.trim()) collectRealmIds.add(candidate.trim())
      }
    }
  }
  return featureCount
}

/**
 * Validates a custom world project directory (`world.json`, optional `lineage.json`,
 * all surface GeoJSON/PMTiles assets, bounds, portals, parent graph, and lineage cross-refs).
 */
export async function checkWorldProject(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const errors = []
  const warnings = []

  const rootReal = await realpath(dir).catch(() => null)
  if (!rootReal) {
    return {
      valid: false,
      dir,
      worldId: null,
      stats: { surfaces: 0, features: 0, portals: 0, realms: 0, assetsChecked: 0 },
      errors: [issue('$', 'directory_not_found', `World project directory "${dir}" does not exist.`, 'Check the directory path or scaffold one with `minnex-study world init <dir>`.')],
      warnings: [],
    }
  }

  const worldFile = await resolveProjectFile(rootReal, 'world.json')
  if (worldFile.error) {
    return {
      valid: false,
      dir: rootReal,
      worldId: null,
      stats: { surfaces: 0, features: 0, portals: 0, realms: 0, assetsChecked: 0 },
      errors: [worldFile.error],
      warnings: [],
    }
  }

  let worldData
  try {
    worldData = await readJsonOrGzip(worldFile.path, false)
  } catch (error) {
    return {
      valid: false,
      dir: rootReal,
      worldId: null,
      stats: { surfaces: 0, features: 0, portals: 0, realms: 0, assetsChecked: 0 },
      errors: [issue('world.json', 'invalid_json', `world.json could not be parsed: ${error instanceof Error ? error.message : String(error)}`, 'Fix JSON syntax errors in world.json.')],
      warnings: [],
    }
  }

  const trustTier = options.trustTier ?? worldData?.trustTier ?? 'local'
  const manifestCheck = validateStudyArtifact({
    format: 'minnex.study-world/1',
    data: worldData,
    trustTier,
  })
  for (const err of manifestCheck.errors) errors.push({ ...err, path: `world.json:${err.path}` })
  for (const warn of manifestCheck.warnings) warnings.push({ ...warn, path: `world.json:${warn.path}` })

  const surfaces = Array.isArray(worldData?.surfaces) ? worldData.surfaces : []
  const surfacesById = new Map(surfaces.map((surface) => [surface.surfaceId, surface]))
  const knownRealmIds = new Set()
  let totalFeatures = 0
  let totalPortals = 0
  let assetsChecked = 1

  for (let s = 0; s < surfaces.length; s += 1) {
    const surface = surfaces[s]
    if (!surface || typeof surface !== 'object') continue
    const bounds = effectiveBoundsForSurface(surface)
    const validBounds = Array.isArray(bounds) && bounds.length === 4 && bounds[0] < bounds[2] && bounds[1] < bounds[3]

    if (validBounds && Array.isArray(surface.spatial?.defaultCenter) && !pointWithinBounds(surface.spatial.defaultCenter, bounds)) {
      errors.push(issue(
        `world.json:surfaces[${s}].spatial.defaultCenter`,
        'coordinate_out_of_bounds',
        `defaultCenter [${surface.spatial.defaultCenter.join(', ')}] lies outside spatial.bounds [${bounds.join(', ')}].`,
        'Place defaultCenter inside spatial.bounds.',
      ))
    }

    // Check portal coordinates against source and target surface bounds.
    const portals = Array.isArray(surface.portals) ? surface.portals : []
    totalPortals += portals.length
    for (let p = 0; p < portals.length; p += 1) {
      const portal = portals[p]
      const portalPath = `world.json:surfaces[${s}].portals[${p}]`
      if (validBounds && Array.isArray(portal.fromPosition) && !pointWithinBounds(portal.fromPosition, bounds)) {
        errors.push(issue(
          `${portalPath}.fromPosition`,
          'coordinate_out_of_bounds',
          `Portal "${portal.portalId}" fromPosition [${portal.fromPosition.join(', ')}] lies outside surface "${surface.surfaceId}" bounds [${bounds.join(', ')}].`,
          'Move portal.fromPosition inside the source surface bounds.',
        ))
      }
      const targetSurface = surfacesById.get(portal.targetSurfaceId)
      if (targetSurface && Array.isArray(portal.targetPosition)) {
        const targetBounds = effectiveBoundsForSurface(targetSurface)
        if (Array.isArray(targetBounds) && targetBounds.length === 4 && !pointWithinBounds(portal.targetPosition, targetBounds)) {
          errors.push(issue(
            `${portalPath}.targetPosition`,
            'coordinate_out_of_bounds',
            `Portal "${portal.portalId}" targetPosition [${portal.targetPosition.join(', ')}] lies outside target surface "${targetSurface.surfaceId}" bounds [${targetBounds.join(', ')}].`,
            'Move portal.targetPosition inside the target surface bounds.',
          ))
        }
      }
    }

    // Validate all declared semantic layer assets.
    for (const [slotId, slot] of Object.entries(surface.semanticLayers ?? {})) {
      if (!slot || !slot.sourceAsset || slot.sourceFormat === 'procedural') continue
      const resolved = await resolveProjectFile(rootReal, slot.sourceAsset)
      if (resolved.error) {
        errors.push(resolved.error)
        continue
      }
      assetsChecked += 1

      if (typeof slot.sourceFormat === 'string' && slot.sourceFormat.startsWith('pmtiles-')) {
        try {
          const reader = await PMTilesReader.open(resolved.path)
          await reader.close()
        } catch (error) {
          errors.push(issue(
            slot.sourceAsset,
            'invalid_pmtiles',
            `PMTiles asset "${slot.sourceAsset}" failed verification: ${error instanceof Error ? error.message : String(error)}`,
            'Provide a valid PMTiles v3 archive.',
          ))
        }
        continue
      }

      if (!slot.sourceFormat || slot.sourceFormat === 'geojson') {
        try {
          const parsed = await readJsonOrGzip(resolved.path, slot.sourceAsset.endsWith('.gz'))
          if (validBounds) {
            totalFeatures += checkGeoJsonCollection(parsed, {
              assetPath: slot.sourceAsset,
              surface,
              bounds,
              errors,
              collectRealmIds: slotId === 'polities' ? knownRealmIds : null,
            })
          }
        } catch (error) {
          errors.push(issue(
            slot.sourceAsset,
            'invalid_geojson',
            `Failed to parse GeoJSON asset "${slot.sourceAsset}": ${error instanceof Error ? error.message : String(error)}`,
            'Ensure the asset is valid UTF-8 GeoJSON (or gzipped GeoJSON).',
          ))
        }
      }
    }

    // Validate optional surface land.geojson if present.
    const optionalLandRel = `surfaces/${surface.surfaceId}/land.geojson`
    const landCheck = await resolveProjectFile(rootReal, optionalLandRel)
    if (!landCheck.error && validBounds) {
      assetsChecked += 1
      try {
        const parsed = await readJsonOrGzip(landCheck.path, false)
        totalFeatures += checkGeoJsonCollection(parsed, {
          assetPath: optionalLandRel,
          surface,
          bounds,
          errors,
          collectRealmIds: null,
        })
      } catch (error) {
        errors.push(issue(optionalLandRel, 'invalid_geojson', `Failed to parse "${optionalLandRel}": ${error instanceof Error ? error.message : String(error)}`, 'Fix JSON syntax in land.geojson.'))
      }
    }

    // Validate multi-deck floorplanAsset files.
    for (let l = 0; l < (surface.levels ?? []).length; l += 1) {
      const level = surface.levels[l]
      if (!level?.floorplanAsset) continue
      const resolved = await resolveProjectFile(rootReal, level.floorplanAsset)
      if (resolved.error) {
        errors.push(resolved.error)
        continue
      }
      assetsChecked += 1
      try {
        const parsed = await readJsonOrGzip(resolved.path, level.floorplanAsset.endsWith('.gz'))
        if (validBounds) {
          totalFeatures += checkGeoJsonCollection(parsed, {
            assetPath: level.floorplanAsset,
            surface,
            bounds,
            errors,
            collectRealmIds: null,
          })
        }
      } catch (error) {
        errors.push(issue(level.floorplanAsset, 'invalid_geojson', `Failed to parse floorplan "${level.floorplanAsset}": ${error instanceof Error ? error.message : String(error)}`, 'Ensure floorplanAsset is valid GeoJSON.'))
      }
    }
  }

  // Validate optional lineage.json and cross-reference every realmId against surface polities.
  const lineagePath = join(rootReal, 'lineage.json')
  const lineageStat = await lstat(lineagePath).catch(() => null)
  if (lineageStat?.isFile() && !lineageStat.isSymbolicLink()) {
    assetsChecked += 1
    let lineageData = null
    try {
      lineageData = await readJsonOrGzip(lineagePath, false)
    } catch (error) {
      errors.push(issue('lineage.json', 'invalid_json', `lineage.json could not be parsed: ${error instanceof Error ? error.message : String(error)}`, 'Fix JSON syntax errors in lineage.json.'))
    }
    if (lineageData) {
      const lineageCheck = validateStudyArtifact({
        format: 'minnex.study-lineage/1',
        data: lineageData,
        trustTier,
      })
      for (const err of lineageCheck.errors) errors.push({ ...err, path: `lineage.json:${err.path}` })
      for (const warn of lineageCheck.warnings) warnings.push({ ...warn, path: `lineage.json:${warn.path}` })

      if (worldData?.worldId && lineageData.worldId && lineageData.worldId !== worldData.worldId) {
        errors.push(issue(
          'lineage.json:worldId',
          'lineage_world_mismatch',
          `lineage.json worldId "${lineageData.worldId}" does not match world.json worldId "${worldData.worldId}".`,
          `Set lineage.json worldId to "${worldData.worldId}".`,
        ))
      }

      for (let i = 0; i < (lineageData.offices ?? []).length; i += 1) {
        const office = lineageData.offices[i]
        const realmRefs = [
          ...(office.realmId ? [office.realmId] : []),
          ...(Array.isArray(office.realmIds) ? office.realmIds : []),
        ]
        for (const realmRef of realmRefs) {
          if (!knownRealmIds.has(realmRef)) {
            errors.push(issue(
              `lineage.json:offices[${i}].realmId`,
              'lineage_unknown_realm_id',
              `Office "${office.officeId}" references realmId "${realmRef}", which was not found in any surface polities layer.`,
              'Add a matching polity feature id/realmId to a surface polities GeoJSON layer or update office.realmId.',
            ))
          }
        }
        if (office.surfaceId && !surfacesById.has(office.surfaceId)) {
          errors.push(issue(
            `lineage.json:offices[${i}].surfaceId`,
            'unknown_surface_reference',
            `Office "${office.officeId}" references unknown surfaceId "${office.surfaceId}".`,
            'Use a surfaceId defined in world.json.',
          ))
        }
      }

      for (let i = 0; i < (lineageData.reigns ?? []).length; i += 1) {
        const reign = lineageData.reigns[i]
        if (reign.realmId && !knownRealmIds.has(reign.realmId)) {
          errors.push(issue(
            `lineage.json:reigns[${i}].realmId`,
            'lineage_unknown_realm_id',
            `Reign "${reign.reignId ?? i}" references realmId "${reign.realmId}", which was not found in any surface polities layer.`,
            'Ensure every reign.realmId matches a polity feature in surfaces[].semanticLayers.polities.',
          ))
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    dir: rootReal,
    worldId: worldData?.worldId ?? null,
    trustTier,
    stats: {
      surfaces: surfaces.length,
      features: totalFeatures,
      portals: totalPortals,
      realms: knownRealmIds.size,
      assetsChecked,
    },
    errors,
    warnings,
  }
}
