// Serves offline OpenHistoricalMap MVT vector tiles directly from an installed
// `ohm-offline` PMTiles v3 pack (zero network latency, 100% offline), reusing the
// zero-dependency PMTilesReader from server/atlas/pmtiles-reader.mjs.

import { findResourceDefinition } from '../resource-catalog.mjs'
import {
  PMTILES_COMPRESSION,
  PMTILES_CONTENT_ENCODINGS,
  PMTILES_CONTENT_TYPES,
  PMTILES_TILE_TYPE,
  PMTilesReader,
} from './pmtiles-reader.mjs'
import {
  OHM_BOUNDARIES_RESOURCE_ID,
  OHM_OFFLINE_ASSET_ID,
  OHM_OFFLINE_RESOURCE_ID,
} from './world/ohm-boundaries.mjs'

export { OHM_OFFLINE_ASSET_ID, OHM_OFFLINE_RESOURCE_ID }
export const OHM_OFFLINE_RESOURCE_IDS = new Set([OHM_OFFLINE_RESOURCE_ID, OHM_BOUNDARIES_RESOURCE_ID])

export const OHM_OFFLINE_ATTRIBUTION = 'OpenHistoricalMap contributors (CC0-1.0; offline pack)'

const MAX_TILE_ZOOM = 22

export function parseOhmTileCoordinate(zRaw, xRaw, yRaw) {
  const cleanY = String(yRaw ?? '').replace(/\.(?:pbf|mvt)$/i, '')
  if (!/^\d+$/.test(String(zRaw ?? '')) || !/^\d+$/.test(String(xRaw ?? '')) || !/^\d+$/.test(cleanY)) {
    return null
  }
  const z = Number.parseInt(String(zRaw), 10)
  const x = Number.parseInt(String(xRaw), 10)
  const y = Number.parseInt(cleanY, 10)
  if (!Number.isSafeInteger(z) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return null
  if (z < 0 || z > MAX_TILE_ZOOM) return null
  const limit = 2 ** z
  if (x < 0 || x >= limit || y < 0 || y >= limit) return null
  return { z, x, y }
}

export class OhmTilesService {
  constructor(resourceStore) {
    this.resourceStore = resourceStore
    this.pack = null
    this.packOpening = null
    this.packMissingRevision = -1
    this.resourceRevision = 0
  }

  markResourceDirty(resourceId) {
    if (!resourceId || OHM_OFFLINE_RESOURCE_IDS.has(resourceId)) {
      this.resourceRevision += 1
      this.packMissingRevision = -1
      return this.closePack().catch(() => undefined)
    }
    return Promise.resolve()
  }

  async closePack() {
    const previous = this.pack
    this.pack = null
    if (!previous) return
    await previous.reader.close().catch(() => undefined)
  }

  async close() {
    this.resourceRevision += 1
    await this.closePack()
  }

  async getActiveOfflinePack() {
    if (!this.resourceStore) return null
    if (this.pack?.resourceRevision === this.resourceRevision) return this.pack
    if (this.packMissingRevision === this.resourceRevision) return null

    const resourceRevision = this.resourceRevision
    if (this.packOpening) {
      if (this.packOpening.resourceRevision === resourceRevision) return this.packOpening.promise
      return this.packOpening.promise.catch(() => null).then(() => this.getActiveOfflinePack())
    }

    const attempt = { resourceRevision, promise: null }
    attempt.promise = this.#resolveActiveOfflinePack(resourceRevision).finally(() => {
      if (this.packOpening === attempt) this.packOpening = null
    })
    this.packOpening = attempt
    return attempt.promise
  }

  async #resolveActiveOfflinePack(resourceRevision) {
    const resource = findResourceDefinition(OHM_OFFLINE_RESOURCE_ID)
    if (!resource) {
      await this.closePack()
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }
    try {
      await this.resourceStore.requireServableState(resource)
    } catch {
      await this.closePack()
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }
    const manifest = await this.resourceStore.readActiveManifest(resource.id).catch(() => null)
    if (!manifest) {
      await this.closePack()
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }
    const manifestKey = `${resource.id}:${manifest.sourceVersion}:${manifest.installedAt}`
    if (resourceRevision !== this.resourceRevision) return this.getActiveOfflinePack()
    if (this.pack?.manifestKey === manifestKey) {
      this.pack.resourceRevision = resourceRevision
      return this.pack
    }

    await this.closePack()
    if (resourceRevision !== this.resourceRevision) return this.getActiveOfflinePack()

    let asset
    try {
      asset = await this.resourceStore.openVerifiedInstalledAsset(resource.id, OHM_OFFLINE_ASSET_ID)
    } catch {
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }

    let reader
    try {
      reader = await PMTilesReader.fromHandle(asset.handle, { ownsHandle: true })
    } catch {
      await asset.handle.close().catch(() => undefined)
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }

    if (reader.header.tileType !== PMTILES_TILE_TYPE.MVT) {
      await reader.close().catch(() => undefined)
      if (resourceRevision === this.resourceRevision) this.packMissingRevision = resourceRevision
      return null
    }

    if (resourceRevision !== this.resourceRevision) {
      await reader.close().catch(() => undefined)
      return this.getActiveOfflinePack()
    }

    this.pack = {
      id: resource.id,
      version: manifest.sourceVersion,
      minZoom: reader.header.minZoom,
      maxZoom: reader.header.maxZoom,
      manifestKey,
      resourceRevision,
      reader,
    }
    return this.pack
  }

  async isBoundariesInstalled() {
    if (!this.resourceStore) return false
    const resource = findResourceDefinition(OHM_BOUNDARIES_RESOURCE_ID)
    if (!resource) return false
    try {
      await this.resourceStore.requireServableState(resource)
      return true
    } catch {
      return false
    }
  }

  async status() {
    const [pack, boundariesInstalled] = await Promise.all([
      this.getActiveOfflinePack().catch(() => null),
      this.isBoundariesInstalled().catch(() => false),
    ])
    return {
      offlinePack: pack
        ? {
            id: pack.id,
            minZoom: pack.minZoom,
            maxZoom: pack.maxZoom,
            installed: true,
            tileTemplate: `/api/atlas/ohm/tiles/{z}/{x}/{y}?v=${encodeURIComponent(pack.version)}`,
          }
        : null,
      boundariesInstalled,
    }
  }

  /**
   * Fetches one MVT tile from the installed offline OHM PMTiles archive.
   * Returns:
   * - `{ status: 'not-installed' }` when `ohm-offline` is not installed
   * - `{ status: 'empty' }` when the tile has no features (caller responds 204 No Content)
   * - `{ status: 'ok', bytes, contentType, contentEncoding }` when tile bytes are ready
   */
  async getTile(z, x, y, { acceptEncoding = 'gzip' } = {}) {
    const pack = await this.getActiveOfflinePack()
    if (!pack) return { status: 'not-installed' }
    if (z < pack.minZoom || z > pack.maxZoom) return { status: 'empty' }

    const rawAccept = String(acceptEncoding ?? '').toLowerCase()
    const wantsDecompressed = pack.reader.header.tileCompression === PMTILES_COMPRESSION.GZIP
      && !rawAccept.includes('gzip')
      && !rawAccept.includes('*')

    const tile = await pack.reader.getTile(z, x, y, { decompress: wantsDecompressed })
    if (!tile || tile.data.length === 0) return { status: 'empty' }

    const contentType = PMTILES_CONTENT_TYPES[tile.tileType] ?? 'application/vnd.mapbox-vector-tile'
    const contentEncoding = PMTILES_CONTENT_ENCODINGS[tile.compression] ?? null
    return {
      status: 'ok',
      bytes: tile.data,
      contentType,
      contentEncoding,
    }
  }
}

export function writeOhmTileResponse(response, result) {
  if (result.status === 'empty') {
    response.writeHead(204, {
      'cache-control': 'public, max-age=86400',
      'x-minnex-map-cache': 'pack',
    })
    response.end()
    return true
  }
  if (result.status === 'ok') {
    const headers = {
      'content-type': result.contentType,
      'content-length': String(result.bytes.length),
      'cache-control': 'public, max-age=86400',
      'vary': 'accept-encoding',
      'x-minnex-map-cache': 'pack',
    }
    if (result.contentEncoding) headers['content-encoding'] = result.contentEncoding
    response.writeHead(200, headers)
    response.end(result.bytes)
    return true
  }
  return false
}
