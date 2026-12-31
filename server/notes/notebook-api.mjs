import { resolveLegacyListNote } from './legacy-migration.mjs'

export async function handleNotebookApi(request, response, url, services) {
  const { notesStore, linkResolver, libraryStore, legacyMigration } = services
  const path = url.pathname.slice('/api/library/notebook'.length) || '/'
  try {
    if (path === '/migration' && request.method === 'GET') { send(response, 200, legacyMigration); return }
    let match = path.match(/^\/legacy-lists\/([^/]+)$/u)
    if (match && request.method === 'GET') {
      const noteId = await resolveLegacyListNote(libraryStore, segment(match[1]))
      if (!noteId) throw serviceError('not-found', 'This saved list was not moved into Notes.')
      send(response, 200, { noteId }); return
    }
    if (path === '/notes' && request.method === 'GET') {
      send(response, 200, await notesStore.listNotes({ archived: url.searchParams.get('archived') === 'true', q: url.searchParams.get('q') ?? '' }))
      return
    }
    if (path === '/notes' && request.method === 'POST') { send(response, 201, await notesStore.createNote(await body(request))); return }

    match = path.match(/^\/notes\/([^/]+)\/context$/u)
    if (match && request.method === 'GET') { send(response, 200, await linkResolver.context(segment(match[1]))); return }
    match = path.match(/^\/notes\/([^/]+)\/append$/u)
    if (match && request.method === 'POST') { send(response, 200, { note: await notesStore.appendToNote(segment(match[1]), await body(request)) }); return }
    match = path.match(/^\/notes\/([^/]+)\/restore$/u)
    if (match && request.method === 'POST') { send(response, 200, await notesStore.restoreNote(segment(match[1]))); return }
    match = path.match(/^\/notes\/([^/]+)\/links\/order$/u)
    if (match && request.method === 'PUT') { const value = await body(request); send(response, 200, await notesStore.orderNoteLinks(segment(match[1]), value.order)); return }
    match = path.match(/^\/notes\/([^/]+)\/links\/([^/]+)$/u)
    if (match && request.method === 'DELETE') { send(response, 200, await notesStore.deleteNoteLink(segment(match[1]), segment(match[2]))); return }
    match = path.match(/^\/notes\/([^/]+)\/links$/u)
    if (match && request.method === 'POST') { send(response, 201, await notesStore.addNoteLink(segment(match[1]), await body(request))); return }
    match = path.match(/^\/notes\/([^/]+)$/u)
    if (match) {
      const id = segment(match[1])
      if (request.method === 'GET') { const note = await notesStore.getNote(id); if (!note) throw serviceError('not-found', `Note ${id} was not found.`); send(response, 200, note); return }
      if (request.method === 'PUT') { send(response, 200, await notesStore.updateNote(id, await body(request))); return }
      if (request.method === 'DELETE') { send(response, 200, await notesStore.deleteNote(id)); return }
    }

    if (path === '/reference-links' && request.method === 'GET') { send(response, 200, { links: await notesStore.referenceLinks(url.searchParams.get('corpus') ?? '') }); return }
    if (path === '/backlinks' && request.method === 'GET') { send(response, 200, { backlinks: await notesStore.backlinks(url.searchParams.get('target') ?? '') }); return }
    if (path === '/collections' && request.method === 'GET') { send(response, 200, { collections: await notesStore.listCollections() }); return }
    if (path === '/collections' && request.method === 'POST') { send(response, 201, await notesStore.createCollection(await body(request))); return }
    match = path.match(/^\/collections\/([^/]+)$/u)
    if (match && request.method === 'PUT') { send(response, 200, await notesStore.updateCollection(segment(match[1]), await body(request))); return }
    if (match && request.method === 'DELETE') { send(response, 200, await notesStore.deleteCollection(segment(match[1]))); return }

    if (path === '/highlighters' && request.method === 'GET') { send(response, 200, { highlighters: await notesStore.listHighlighters() }); return }
    if (path === '/highlighters' && request.method === 'POST') { send(response, 201, await notesStore.createHighlighter(await body(request))); return }
    match = path.match(/^\/highlighters\/([^/]+)$/u)
    if (match && request.method === 'PUT') { send(response, 200, await notesStore.updateHighlighter(segment(match[1]), await body(request))); return }
    if (match && request.method === 'DELETE') {
      send(response, 200, await notesStore.deleteHighlighter(segment(match[1]), { reassignTo: url.searchParams.get('reassignTo'), removeHighlights: url.searchParams.get('removeHighlights') === 'true' })); return
    }

    if (path === '/highlights' && request.method === 'GET') {
      const highlights = await notesStore.listHighlights({ corpus: url.searchParams.get('corpus'), edition: url.searchParams.get('edition') })
      // labels=true: each with the names of where it starts and ends, for the Highlights shelf.
      send(response, 200, { highlights: url.searchParams.get('labels') === 'true' ? await linkResolver.labelHighlights(highlights) : highlights }); return
    }
    if (path === '/highlights' && request.method === 'POST') { send(response, 201, await notesStore.createHighlight(await body(request))); return }
    if (path === '/highlights/remove' && request.method === 'POST') { send(response, 200, await notesStore.deleteHighlights((await body(request)).ids)); return }
    if (path === '/highlights/restore' && request.method === 'POST') { send(response, 200, await notesStore.restoreHighlights((await body(request)).highlights)); return }
    match = path.match(/^\/highlights\/([^/]+)$/u)
    if (match && request.method === 'GET') { const item = await notesStore.getHighlight(segment(match[1])); if (!item) throw serviceError('not-found', `Highlight ${segment(match[1])} was not found.`); send(response, 200, item); return }
    if (match && request.method === 'PUT') { send(response, 200, await notesStore.updateHighlight(segment(match[1]), await body(request))); return }
    if (match && request.method === 'DELETE') { send(response, 200, await notesStore.deleteHighlight(segment(match[1]))); return }

    if (path === '/link-suggestions' && request.method === 'GET') {
      const requested = url.searchParams.get('limit')
      const limit = requested === null ? 24 : Number(requested)
      send(response, 200, await linkResolver.suggest(url.searchParams.get('q') ?? '', { limit })); return
    }
    sendError(response, 404, 'not-found', 'The requested notebook route does not exist.')
  } catch (error) {
    const code = error?.code ?? error?.resourceFailure?.code
    const message = error?.resourceFailure?.message ?? (error instanceof Error ? error.message : String(error))
    const status = statusFor(code)
    if (code === 'version-conflict' && error.current) {
      send(response, 409, { error: { code, message }, current: error.current })
      return
    }
    sendError(response, status, code && status !== 500 ? code : 'server-error', message)
  }
}

async function body(request) {
  const chunks = []; let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 1_000_000) throw requestError('payload-too-large', 'Request body is too large.')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw requestError('invalid-shape', 'Request body must contain a JSON object.')
    return value
  } catch (error) {
    if (error.code) throw error
    throw requestError('invalid-json', 'Request body must contain valid JSON.')
  }
}

function statusFor(code) {
  if (['not-found', 'unknown-edition', 'not-installed', 'unknown-corpus'].includes(code)) return 404
  if (['version-conflict', 'collection-has-children', 'highlighter-in-use', 'concurrent-operation'].includes(code)) return 409
  if (['invalid-shape', 'unsafe-path', 'unknown-address', 'invalid-range', 'highlight-too-long', 'unknown-highlighter', 'collection-too-deep', 'unparseable', 'invalid-json'].includes(code)) return 400
  if (code === 'payload-too-large') return 413
  return 500
}

function segment(value) { try { return decodeURIComponent(value) } catch { throw requestError('invalid-shape', 'The route id is not valid.') } }
function requestError(code, message) { const error = new Error(message); error.code = code; return error }
function serviceError(code, message) { return requestError(code, message) }
function sendError(response, status, code, message) { send(response, status, { error: { code, message } }) }
function send(response, status, value) { const data = `${JSON.stringify(value)}\n`; response.statusCode = status; response.setHeader('content-type', 'application/json; charset=utf-8'); response.setHeader('content-length', Buffer.byteLength(data)); response.end(data) }
