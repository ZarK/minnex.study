// HTTP route handler for in-app local LLM discovery and local book extraction:
//   GET  /api/local-packs/llm-backends[?url=...]
//   GET  /api/local-packs/:id/extract
//   POST /api/local-packs/:id/extract
//   POST /api/local-packs/:id/extract/cancel

function decodeSegment(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    const error = new Error('The route identifier is not valid.')
    error.requestProblem = { status: 400, code: 'invalid-shape', message: error.message }
    throw error
  }
}

/**
 * Handles local LLM backend discovery and local book extraction routes under `/api/local-packs/`.
 * Returns `true` when the request matched and was handled, `false` otherwise.
 */
export async function handleLocalExtractionRoutes(request, response, url, {
  extractionService,
  readJsonBody,
  sendJson,
  sendProblem,
  respondServiceError,
}) {
  if (!extractionService) return false
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts[0] !== 'api' || parts[1] !== 'local-packs') return false

  let sub
  try {
    sub = parts.slice(2).map(decodeSegment)
  } catch (error) {
    respondServiceError(response, error)
    return true
  }

  // GET /api/local-packs/llm-backends
  if (sub.length === 1 && sub[0] === 'llm-backends') {
    if (request.method !== 'GET') {
      sendProblem(response, 405, 'method-not-allowed', 'Local LLM backend discovery only accepts GET.')
      return true
    }
    try {
      const customUrl = url.searchParams.get('url')
      const result = await extractionService.listBackends({ customUrl })
      sendJson(response, 200, result)
    } catch (error) {
      respondServiceError(response, error)
    }
    return true
  }

  // GET/POST /api/local-packs/:id/extract
  if (sub.length === 2 && sub[1] === 'extract') {
    const packId = sub[0]
    try {
      if (request.method === 'GET') {
        const job = await extractionService.getStatus(packId)
        sendJson(response, 200, { job })
        return true
      }
      if (request.method === 'POST') {
        const body = await readJsonBody(request)
        const job = await extractionService.startExtraction(packId, {
          url: typeof body?.url === 'string' ? body.url : null,
          model: typeof body?.model === 'string' ? body.model : null,
          backendId: typeof body?.backendId === 'string' ? body.backendId : null,
          concurrency: body?.concurrency !== undefined ? Number(body.concurrency) : 2,
          resume: body?.resume !== false,
        })
        sendJson(response, 202, { job })
        return true
      }
      sendProblem(response, 405, 'method-not-allowed', 'Extraction status accepts GET and starting extraction accepts POST.')
      return true
    } catch (error) {
      respondServiceError(response, error)
      return true
    }
  }

  // POST /api/local-packs/:id/extract/cancel
  if (sub.length === 3 && sub[1] === 'extract' && sub[2] === 'cancel') {
    const packId = sub[0]
    if (request.method !== 'POST') {
      sendProblem(response, 405, 'method-not-allowed', 'Cancelling extraction requires POST.')
      return true
    }
    try {
      const body = await readJsonBody(request)
      const job = await extractionService.cancelExtraction(packId, {
        pause: body?.pause === true,
      })
      sendJson(response, 200, { job })
    } catch (error) {
      respondServiceError(response, error)
    }
    return true
  }

  return false
}
