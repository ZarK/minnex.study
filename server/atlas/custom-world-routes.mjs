// HTTP route handlers for installed worlds & multi-surface custom world scenes and PMTiles:
//   GET /api/worlds
//   GET /api/atlas/worlds/:worldId/surfaces/:surfaceId/scene?year=<tick>[&level=<levelId>]
//   GET /api/atlas/worlds/:worldId/surfaces/:surfaceId/tiles/:layer/:z/:x/:y

import { CustomWorldError } from './custom-world-service.mjs'

const SCENE_PATH_RE = /^\/api\/atlas\/worlds\/([^/]+)\/surfaces\/([^/]+)\/scene$/u
const TILE_PATH_RE = /^\/api\/atlas\/worlds\/([^/]+)\/surfaces\/([^/]+)\/tiles\/([^/]+)\/(\d+)\/(\d+)\/(\d+)(?:\.[a-z0-9]+)?$/iu

function decodeSegment(raw) {
  try {
    return decodeURIComponent(raw)
  } catch {
    return ''
  }
}

/**
 * Handles `/api/worlds` and `/api/atlas/worlds/*` requests.
 * Returns `true` when the request was handled, `false` when it belongs to another router.
 */
export async function handleCustomWorldRoutes(
  request,
  response,
  url,
  { customWorldService, sendJson, sendProblem, sendBufferedResponse },
) {
  const pathname = url.pathname
  const isWorldsRoot = pathname === '/api/worlds'
  const isAtlasWorlds = pathname.startsWith('/api/atlas/worlds/')
  if (!isWorldsRoot && !isAtlasWorlds) return false

  if (request.method !== 'GET') {
    sendProblem(response, 405, 'method-not-allowed', 'World endpoints accept GET only.')
    return true
  }

  try {
    if (isWorldsRoot) {
      const worlds = await customWorldService.listWorlds()
      sendJson(response, 200, { worlds })
      return true
    }

    const sceneMatch = pathname.match(SCENE_PATH_RE)
    if (sceneMatch) {
      const worldId = decodeSegment(sceneMatch[1])
      const surfaceId = decodeSegment(sceneMatch[2])
      const year = url.searchParams.get('year') ?? url.searchParams.get('tick')
      const level = url.searchParams.get('level')
      const scene = await customWorldService.getSurfaceScene({ worldId, surfaceId, year, level })
      sendJson(response, 200, scene)
      return true
    }

    const tileMatch = pathname.match(TILE_PATH_RE)
    if (tileMatch) {
      const worldId = decodeSegment(tileMatch[1])
      const surfaceId = decodeSegment(tileMatch[2])
      const layer = decodeSegment(tileMatch[3])
      const z = Number.parseInt(tileMatch[4], 10)
      const x = Number.parseInt(tileMatch[5], 10)
      const y = Number.parseInt(tileMatch[6], 10)
      const tile = await customWorldService.getSurfaceTile({ worldId, surfaceId, layer, z, x, y })
      if (!tile) {
        response.writeHead(204, { 'cache-control': 'private, max-age=300' })
        response.end()
        return true
      }
      const headers = { 'cache-control': 'private, max-age=3600' }
      if (tile.contentEncoding) headers['content-encoding'] = tile.contentEncoding
      sendBufferedResponse(request, response, 200, tile.data, tile.contentType, headers)
      return true
    }

    sendProblem(response, 404, 'not-found', 'Unknown custom world route.')
    return true
  } catch (error) {
    if (error instanceof CustomWorldError) {
      sendProblem(response, error.status, error.code, error.message)
      return true
    }
    const message = error instanceof Error ? error.message : String(error)
    sendProblem(response, 500, 'internal-error', message)
    return true
  }
}
