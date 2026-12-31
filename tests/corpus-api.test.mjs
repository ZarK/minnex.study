// Integration tests for the /api/corpora routes (server/study-server.mjs handleCorpusApi),
// exercised against a real spawned server process over HTTP — mirrors tests/study-server.test.mjs's
// spawn/session-cookie pattern. These tests need the authentic installed Bible and Odyssey
// resources (server/corpus/corpus-service.mjs cannot serve a corpus that is not installed), so
// they are gated on MEMEX_STUDY_AUTHENTIC_DATA_ROOT and copy that root into a fresh, writable
// temp directory per run rather than pointing MEMEX_STUDY_HOME at it directly — the server also
// creates/writes a `library` subdirectory under MEMEX_STUDY_HOME, which must never land inside
// the real authentic root.
//
// tests/corpus-service.test.mjs exercises the same CorpusService directly (in-process, no HTTP);
// this file re-derives the same known facts about the installed data (book/verse/line counts,
// canonical addresses) through the actual HTTP API surface instead.

import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { cpSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, test, before, after } from 'node:test'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

const GREEK_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-grc2'
const MURRAY_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng3'
const BUTLER_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng4'

describe('corpus API routes (spawned server, authentic installed Bible/Odyssey data)', { skip: !authenticRoot }, () => {
  let applicationData
  let child
  let port
  let baseUrl
  let sessionCookie

  before(async () => {
    applicationData = await mkdtemp(join(tmpdir(), 'memex-study-corpus-api-test-'))
    // Copy (never mutate) the authentic installed root: the server writes a `library`
    // subdirectory and revalidation state under MEMEX_STUDY_HOME as a side effect of starting.
    cpSync(authenticRoot, studyFolders(studyEnv(applicationData, { MEMEX_STUDY_HOME: applicationData })).resources, { recursive: true })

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
  })

  after(async () => {
    child?.kill()
    await rm(applicationData, { recursive: true, force: true })
  })

  async function get(path) {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { cookie: sessionCookie ?? '', origin: baseUrl },
    })
    return { status: response.status, body: await response.json() }
  }

  function tocPath(corpusId, editionId) {
    return `/api/corpora/${encodeURIComponent(corpusId)}/editions/${encodeURIComponent(editionId)}/toc`
  }

  function passagePath(corpusId, { editions, address, range }) {
    const params = new URLSearchParams({ editions: editions.join(','), address })
    if (range) params.set('range', range)
    return `/api/corpora/${encodeURIComponent(corpusId)}/passage?${params}`
  }

  function alignmentPath(corpusId, { base, targets, address }) {
    const params = new URLSearchParams({ base, targets: targets.join(','), address })
    return `/api/corpora/${encodeURIComponent(corpusId)}/alignment?${params}`
  }

  function resolvePath(corpusId, query) {
    const params = new URLSearchParams({ query })
    return `/api/corpora/${encodeURIComponent(corpusId)}/resolve?${params}`
  }

  test('GET /api/corpora reports bible (web-updated, american-standard) and odyssey (three CTS-URN editions), all installed', async () => {
    const { status, body } = await get('/api/corpora')
    assert.equal(status, 200)

    const bible = body.corpora.find((corpus) => corpus.id === 'bible')
    assert.ok(bible, 'bible corpus should be present')
    assert.equal(bible.scheme, 'osis')
    // The editions registry now spans the worldwide eBible catalog; which are installed
    // depends on the local library, so assert the registry breadth, the pinned baseline
    // editions, and the per-edition shape rather than an exact two-edition list.
    const editionIds = bible.editions.map((edition) => edition.id)
    assert.ok(editionIds.includes('american-standard') && editionIds.includes('web-updated'), 'baseline editions should be present')
    assert.ok(bible.editions.length >= 40, `bible editions ${bible.editions.length}`)
    assert.equal(bible.editions.find((edition) => edition.id === 'american-standard').installed, true)
    for (const edition of bible.editions) {
      assert.equal(typeof edition.installed, 'boolean')
      assert.equal(edition.corpusId, 'bible')
    }

    const odyssey = body.corpora.find((corpus) => corpus.id === 'odyssey')
    assert.ok(odyssey, 'odyssey corpus should be present')
    assert.equal(odyssey.scheme, 'cts')
    assert.equal(odyssey.workUrn, 'urn:cts:greekLit:tlg0012.tlg002')
    assert.deepEqual(odyssey.editions.map((edition) => edition.id).sort(), [BUTLER_EDITION, GREEK_EDITION, MURRAY_EDITION].sort())
    for (const edition of odyssey.editions) {
      assert.equal(edition.installed, true, `${edition.id} should be installed`)
      assert.equal(edition.corpusId, 'odyssey')
    }
  })

  test('toc for web-updated has 81 books (GEN first with 50 units, REV present); the Greek edition has 24 books', async () => {
    const web = await get(tocPath('bible', 'web-updated'))
    assert.equal(web.status, 200)
    assert.equal(web.body.editionId, 'web-updated')
    assert.equal(web.body.scheme, 'osis')
    assert.equal(web.body.books.length, 81)
    assert.equal(web.body.books[0].book, 'GEN')

    const genesis = web.body.books.find((book) => book.book === 'GEN')
    assert.equal(genesis.units, 50)
    assert.equal(genesis.firstAddress, 'bible:osis:GEN.1.1')
    assert.equal(genesis.lastAddress, 'bible:osis:GEN.50.26')

    const revelation = web.body.books.find((book) => book.book === 'REV')
    assert.ok(revelation, 'REV should be present in web-updated')
    assert.equal(revelation.lastAddress, 'bible:osis:REV.22.21')

    const greek = await get(tocPath('odyssey', GREEK_EDITION))
    assert.equal(greek.status, 200)
    assert.equal(greek.body.editionId, GREEK_EDITION)
    assert.equal(greek.body.scheme, 'cts')
    assert.equal(greek.body.books.length, 24)
  })

  test('passage for bible:osis:JHN.3 returns 36 real-text verses per edition with stable addresses', async () => {
    const { status, body } = await get(passagePath('bible', { editions: ['web-updated', 'american-standard'], address: 'bible:osis:JHN.3' }))
    assert.equal(status, 200)
    assert.equal(body.corpusId, 'bible')
    assert.equal(body.address, 'bible:osis:JHN.3')
    assert.equal(body.editions.length, 2)

    for (const edition of body.editions) {
      assert.equal(edition.units.length, 36)
      for (let index = 0; index < 36; index += 1) {
        const unit = edition.units[index]
        assert.equal(unit.address, `bible:osis:JHN.3.${index + 1}`)
        assert.ok(typeof unit.text === 'string' && unit.text.length > 0, `unit ${unit.address} should have non-empty text`)
      }
    }
  })

  test('passage for Odyssey book 9 returns units across all three editions', async () => {
    const { status, body } = await get(passagePath('odyssey', {
      editions: [GREEK_EDITION, MURRAY_EDITION, BUTLER_EDITION],
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9',
    }))
    assert.equal(status, 200)
    assert.equal(body.editions.length, 3)

    const greek = body.editions.find((edition) => edition.editionId === GREEK_EDITION)
    const murray = body.editions.find((edition) => edition.editionId === MURRAY_EDITION)
    const butler = body.editions.find((edition) => edition.editionId === BUTLER_EDITION)

    assert.equal(greek.units.length, 566)
    assert.equal(greek.units[0].address, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.1')
    assert.ok(murray.units.length > 0)
    assert.ok(butler.units.length > 0)
    assert.ok(murray.units.every((unit) => unit.address.startsWith('odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.')))
  })

  test('alignment maps JHN.3.16 one-to-one/high between web-updated and american-standard; a WEB-only deuterocanon verse is unavailable', async () => {
    const aligned = await get(alignmentPath('bible', { base: 'web-updated', targets: ['american-standard'], address: 'bible:osis:JHN.3.16' }))
    assert.equal(aligned.status, 200)
    assert.equal(aligned.body.base, 'web-updated')
    assert.equal(aligned.body.links.length, 1)
    assert.equal(aligned.body.links[0].kind, 'one-to-one')
    assert.equal(aligned.body.links[0].confidence, 'high')
    assert.deepEqual(aligned.body.links[0].targetAddresses, ['bible:osis:JHN.3.16'])

    // Tobit is WEB-only deuterocanon: american-standard (66-book protocanon) has no such verse.
    const unavailable = await get(alignmentPath('bible', { base: 'web-updated', targets: ['american-standard'], address: 'bible:osis:TOB.1.1' }))
    assert.equal(unavailable.status, 200)
    assert.equal(unavailable.body.links.length, 1)
    assert.equal(unavailable.body.links[0].kind, 'unavailable')
    assert.deepEqual(unavailable.body.links[0].targetAddresses, [])
    assert.ok(unavailable.body.links[0].reason)
  })

  test('Odyssey alignment maps Greek 9.105-9.141 to Murray/Butler cards with high confidence', async () => {
    // Address grammar (server/corpus/odyssey-adapter.mjs parseAddress): the alignment route has
    // no separate `range` query parameter (unlike passage), so a line range is expressed as one
    // canonical bare-workUrn address with an embedded end line: `book.startLine-endLine`.
    const address = 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105-9.141'
    const { status, body } = await get(alignmentPath('odyssey', { base: GREEK_EDITION, targets: [MURRAY_EDITION, BUTLER_EDITION], address }))
    assert.equal(status, 200)
    assert.equal(body.links.length, 2)

    for (const link of body.links) {
      assert.notEqual(link.kind, 'unavailable')
      assert.equal(link.confidence, 'high')
      assert.ok(link.targetAddresses.length >= 1)
      assert.equal(link.evidence, 'Perseus CTS line milestones')
    }
    const murray = body.links.find((link) => link.targetEditionId === MURRAY_EDITION)
    assert.ok(['one-to-many', 'many-to-one'].includes(murray.kind))
  })

  test('resolve handles a natural bible query, a bare odyssey line query, and rejects unrecognized input', async () => {
    const bible = await get(resolvePath('bible', 'John 3:16'))
    assert.equal(bible.status, 200)
    assert.deepEqual(bible.body, {
      ok: true,
      address: 'bible:osis:JHN.3.16',
      displayAddress: 'John 3:16',
      scope: 'verse',
      editionId: 'web-updated',
    })

    const odyssey = await get(resolvePath('odyssey', '9.105'))
    assert.equal(odyssey.status, 200)
    assert.equal(odyssey.body.ok, true)
    assert.equal(odyssey.body.address, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.105')

    const unrecognized = await get(resolvePath('bible', 'not an address'))
    assert.equal(unrecognized.status, 200)
    assert.equal(unrecognized.body.ok, false)
  })

  test('an unknown corpus is a 404 and an out-of-range passage address is a 400 unknown-address', async () => {
    const unknownCorpus = await get(resolvePath('not-a-real-corpus', 'anything'))
    assert.equal(unknownCorpus.status, 404)
    assert.equal(unknownCorpus.body.error.code, 'unknown-corpus')

    // Genesis only has 50 chapters in web-updated; chapter 51 parses grammatically but exists
    // in no requested edition.
    const outOfRange = await get(passagePath('bible', { editions: ['web-updated'], address: 'bible:osis:GEN.51.1' }))
    assert.equal(outOfRange.status, 400)
    assert.equal(outOfRange.body.error.code, 'unknown-address')
  })

  test('an out-of-range alignment base address is a 400 unknown-address for both Bible and Odyssey', async () => {
    // John only has 21 chapters: JHN.99 parses grammatically but is not a real chapter.
    const bibleOutOfRange = await get(alignmentPath('bible', { base: 'web-updated', targets: ['american-standard'], address: 'bible:osis:JHN.99' }))
    assert.equal(bibleOutOfRange.status, 400)
    assert.equal(bibleOutOfRange.body.error.code, 'unknown-address')

    // The Odyssey only has 24 books: book 99 parses grammatically but is not a real book.
    const odysseyOutOfRange = await get(alignmentPath('odyssey', {
      base: GREEK_EDITION,
      targets: [MURRAY_EDITION],
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:99',
    }))
    assert.equal(odysseyOutOfRange.status, 400)
    assert.equal(odysseyOutOfRange.body.error.code, 'unknown-address')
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
