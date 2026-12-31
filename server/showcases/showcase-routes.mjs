// Showcases are deferred from 0.9.0 (Earth-only public release).
//   GET  /api/showcases            -> { showcases: [] }
//   POST /api/showcases/:id/*      -> 404 not-found

/**
 * Handles `/api/showcases` routes. Returns `true` when handled, `false` otherwise.
 */
export async function handleShowcaseRoutes(
  request,
  response,
  url,
  { sendJson, sendProblem },
) {
  const pathname = url.pathname
  if (pathname !== '/api/showcases' && !pathname.startsWith('/api/showcases/')) return false

  if (pathname === '/api/showcases') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Use GET /api/showcases.')
      return true
    }
    sendJson(response, 200, { showcases: [] })
    return true
  }

  sendProblem(response, 404, 'not-found', 'Showcases are not available in this release.')
  return true
}
