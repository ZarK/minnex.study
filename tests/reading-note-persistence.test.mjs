// Reading writes the reader's own words only into Notes. The legacy per-verse note files
// (library/notes/ref-*.md) are no longer written by Reading: the migration moves them into Notes
// (server/notes/legacy-migration.mjs), and Reading's verse actions capture through "Add to note"
// and "Write a note" (the notebook's append endpoint).
//
// Two parts:
//   1. A source contract over Reading's own files: no per-verse note calls, no Study List
//      calls, no reference-suggestion machinery, and the capture paths it uses instead.
//   2. The server's legacy reference-note endpoint, which still answers for older data until
//      the migration has run (GET/PUT /api/library/notes/:id with a "ref:" id prefix): it keeps
//      round-tripping, clears recoverably, sanitizes its file names, and stays offline. Mirrors
//      tests/library-api.test.mjs's spawn/session-cookie/restart pattern against an empty
//      MEMEX_STUDY_HOME, so it needs no authentic data and is never gated.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, test, before, after } from 'node:test'
import { studyCookie, studyEnv } from './helpers/study-env.mjs'

// Every file that makes up Reading's screen.
const READING_SOURCES = [
  'src/screens/ReadingWorkspace.tsx',
  'src/screens/places/ReadingPlace.tsx',
  'src/components/study/ReadingHeader.tsx',
  'src/components/study/ReadingColumn.tsx',
  'src/components/study/ReadingInspector.tsx',
  'src/components/study/ParallelReadingPanel.tsx',
  'src/components/study/PassageNavigator.tsx',
  'src/components/study/CorpusEditionPicker.tsx',
  'src/components/notes/ReadingAnnotations.tsx',
  'src/components/reading/reading-selection.ts',
  'src/components/reading/reading-session.ts',
  'src/components/reading/VerseBar.tsx',
]

async function readingSource() {
  const parts = await Promise.all(READING_SOURCES.map((path) => readFile(resolve(path), 'utf8')))
  return parts.join('\n')
}

describe('Reading writes the reader\'s words only into Notes', () => {
  test('no per-verse note, Study List, or reference-suggestion path remains in Reading', async () => {
    const source = await readingSource()
    for (const retired of [
      'saveReferenceNote',
      'fetchReferenceNote',
      'addToStudyList',
      'saveReferencesAsStudyList',
      'requestNote(',
      'REFERENCE_CANDIDATE',
      'ReferenceSuggestion',
      'NoteConflictDialog',
      'Add to study list',
      'Passage links',
      'Reading note',
      'Link this passage to a note',
      'Clean reading',
    ]) {
      assert.ok(!source.includes(retired), `Reading must not use ${retired}`)
    }
  })

  test('verses, highlights, and names are captured with Add to note, and a new note goes through the notebook', async () => {
    const workspace = await readFile(resolve('src/screens/ReadingWorkspace.tsx'), 'utf8')
    const annotations = await readFile(resolve('src/components/notes/ReadingAnnotations.tsx'), 'utf8')
    const verseBar = await readFile(resolve('src/components/reading/VerseBar.tsx'), 'utf8')
    assert.match(workspace, /passageItem\(/)
    assert.match(workspace, /createNote\(/)
    assert.match(workspace, /appendToNote\(/)
    assert.match(verseBar, /<AddToNoteButton/)
    assert.match(annotations, /highlightItem\(/)
    assert.match(annotations, /passageItem\(/)
    // The gutter's notes open beside the text; nothing in it links.
    assert.match(annotations, /openNoteMode\(/)
  })
})

describe('legacy reference-note endpoint (spawned server, standalone — no installed corpus data required)', () => {
  let applicationData
  let child
  let port
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-study-reading-note-test-'))
    await startServer()
  })

  after(async () => {
    if (child && child.exitCode === null) child.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  async function startServer() {
    port = await availablePort()
    child = spawn(process.execPath, ['server/study-server.mjs'], {
      cwd: resolve('.'),
      env: studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData, PORT: String(port) }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const errors = []
    child.stderr.on('data', (chunk) => errors.push(chunk))
    await waitForServer(child, port, errors)

    baseUrl = `http://127.0.0.1:${port}`
    sessionCookie = await studyCookie(baseUrl, studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData }))
  }

  // Stops the current server and waits for the process to actually exit, so a subsequent
  // startServer() over the same MEMEX_STUDY_HOME never races the old process's file handles.
  async function stopServer() {
    const exited = new Promise((resolveExit) => child.once('exit', resolveExit))
    child.kill()
    await exited
  }

  function noteUrl(canonicalAddress) {
    return `/api/library/notes/${encodeURIComponent(`ref:${canonicalAddress}`)}`
  }

  async function get(path) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    return { status: response.status, body: await response.json() }
  }

  async function put(path, value) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: sessionCookie ?? '', origin: baseUrl },
      body: JSON.stringify(value),
    })
    return { status: response.status, body: await response.json() }
  }

  test('GET on a never-created reference note returns null', async () => {
    const { status, body } = await get(noteUrl('bible:osis:JHN.3.16'))
    assert.equal(status, 200)
    assert.equal(body, null)
  })

  test('PUT a reference note persists it, GET reflects it, and it survives a restart over the same MEMEX_STUDY_HOME', async () => {
    const address = 'bible:osis:GEN.1.1'
    const saved = await put(noteUrl(address), { markdown: 'In the beginning God created the heavens and the earth.' })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.id, `ref:${address}`)
    assert.equal(saved.body.markdown, 'In the beginning God created the heavens and the earth.')
    assert.equal(typeof saved.body.updatedAt, 'string')

    const read = await get(noteUrl(address))
    assert.equal(read.status, 200)
    assert.equal(read.body.markdown, 'In the beginning God created the heavens and the earth.')
    assert.equal(read.body.id, `ref:${address}`)

    // Restart: stop this server, start a fresh one over the identical MEMEX_STUDY_HOME temp
    // directory, and confirm the persisted note round-trips through a brand-new process —
    // this is the exact "typing a note loses it on reload" regression the finding reported.
    await stopServer()
    await startServer()

    const readAfterRestart = await get(noteUrl(address))
    assert.equal(readAfterRestart.status, 200)
    assert.equal(readAfterRestart.body.markdown, 'In the beginning God created the heavens and the earth.')
  })

  test('two different canonical addresses are stored independently and never collide', async () => {
    const johnAddress = 'bible:osis:JHN.3.16'
    const odysseyAddress = 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002.perseus-grc2:1.1'
    await put(noteUrl(johnAddress), { markdown: 'For God so loved the world.' })
    await put(noteUrl(odysseyAddress), { markdown: 'Tell me, Muse, of the man of many ways.' })

    const john = await get(noteUrl(johnAddress))
    const odyssey = await get(noteUrl(odysseyAddress))
    assert.equal(john.body.markdown, 'For God so loved the world.')
    assert.equal(odyssey.body.markdown, 'Tell me, Muse, of the man of many ways.')
  })

  test('PUT empty/whitespace markdown clears the note recoverably (to .trash) rather than leaving an empty file, and GET then returns null', async () => {
    const address = 'bible:osis:GEN.1.2'
    await put(noteUrl(address), { markdown: 'A draft note to be cleared.' })
    const midway = await get(noteUrl(address))
    assert.equal(midway.body.markdown, 'A draft note to be cleared.')

    const cleared = await put(noteUrl(address), { markdown: '   \n\t  ' })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body, null)

    const afterClear = await get(noteUrl(address))
    assert.equal(afterClear.status, 200)
    assert.equal(afterClear.body, null)

    // Recoverable, not destroyed: the cleared note's content still exists somewhere under
    // .trash/, exactly like deleteList's recoverable delete.
    const trashDirectory = join(applicationData, 'library', '.trash')
    const trashed = await readdir(trashDirectory)
    const trashedNote = await Promise.all(
      trashed.filter((name) => name.endsWith('.md')).map((name) => readFile(join(trashDirectory, name), 'utf8')),
    )
    assert.ok(trashedNote.some((content) => content.includes('A draft note to be cleared.')))
  })

  test('clearing a reference note that was never created is a harmless no-op', async () => {
    const cleared = await put(noteUrl('bible:osis:REV.22.21'), { markdown: '' })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body, null)
  })

  test('a path-traversal-shaped canonical address is sanitized into a safe, contained basename', async () => {
    const traversal = '../../../../etc/passwd'
    const saved = await put(noteUrl(traversal), { markdown: 'must stay inside notes/' })
    assert.equal(saved.status, 200)

    const read = await get(noteUrl(traversal))
    assert.equal(read.status, 200)
    assert.equal(read.body.markdown, 'must stay inside notes/')

    // Nothing escaped the managed notes/ directory: every entry it contains is a plain
    // basename with no path separator, so no write could have landed outside it.
    const notesDirectory = join(applicationData, 'library', 'notes')
    const entries = await readdir(notesDirectory)
    assert.ok(entries.length > 0)
    for (const entry of entries) {
      assert.equal(entry.includes('/'), false, `${entry} must not contain a path separator`)
      assert.equal(entry.includes('\\'), false, `${entry} must not contain a path separator`)
    }
  })

  test('an out-of-range ULID-shaped note id is unaffected by the ref: routing change and still round-trips via putNote/getNote', async () => {
    // Not a "ref:"-prefixed id, so it takes the pre-existing ULID note-file path untouched —
    // guards against the routing change in getNote/putNote having broken the original
    // Study List note-file contract.
    const id = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
    const saved = await put(`/api/library/notes/${id}`, { markdown: 'Study List note file content.' })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.id, id)
    assert.equal(saved.body.markdown, 'Study List note file content.')

    const read = await get(`/api/library/notes/${id}`)
    assert.equal(read.status, 200)
    assert.equal(read.body.markdown, 'Study List note file content.')
  })

  test('an invalid note id (neither "ref:"-prefixed nor a valid ULID) is rejected', async () => {
    const rejected = await put('/api/library/notes/not-a-ulid', { markdown: 'nope' })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.error.code, 'invalid-shape')
  })

  test('the reference-note routes are offline-safe: library-store.mjs performs no outbound network calls', async () => {
    const source = await readFile(resolve('server/library-store.mjs'), 'utf8')
    assert.ok(!/node:https|node:http['"]|(?<!\w)fetch\(/.test(source), 'library-store.mjs must not perform outbound network I/O')
  })
})

async function availablePort() {
  const server = createServer()
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolveClose) => server.close(resolveClose))
  return port
}

async function waitForServer(child, port, errors) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Study server exited early: ${Buffer.concat(errors).toString('utf8')}`)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  throw new Error(`Study server did not become ready: ${Buffer.concat(errors).toString('utf8')}`)
}
