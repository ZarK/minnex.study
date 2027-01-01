// End-to-end verification of:
// - `minnex-study pack init | ingest | extract | verify | preview | submit` CLI (`server/cli/subcommands.mjs`)
// - Minnex Node socket + local OpenAI-compatible HTTP LLM auto-discovery (`server/pack-tools/llm-discovery.mjs`)
// - Resumable passage-cached `minnex.work-names/4` zero-excerpt extraction & quality check (`server/pack-tools/local-extractor.mjs`)
// - Strict public verification & PR bundle refusal of local/NC/ND/prose-leak/sub-threshold packs
// - Automated PR CI verifier (`scripts/catalog/verify-pr-bundle.mjs`)
// - In-app Local Extraction Service + HTTP routes (`/api/local-packs/llm-backends`, `/api/local-packs/:id/extract`, `/cancel`)
//   with live Reading/Graph/Atlas refresh (zero server restart required)

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { deflateRawSync } from 'node:zlib'

import { APP_RECORD_FORMAT, writeAppRecord } from '@tjalve/minnex-surfaces'

import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { CatalogRegistry } from '../server/catalog/catalog-registry.mjs'
import { handleLocalExtractionRoutes } from '../server/catalog/local-extraction-routes.mjs'
import { LocalExtractionService } from '../server/catalog/local-extraction-service.mjs'
import { LocalPacksService } from '../server/catalog/local-packs-service.mjs'
import { runStudySubcommand } from '../server/cli/subcommands.mjs'
import { listDynamicCorpusEntries, unregisterDynamicCorpus } from '../server/corpus/corpus-registry.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import {
  discoverLocalLlmBackends,
  discoverMinnexNodeBackends,
  isAllowedLocalLlmUrl,
  sendChatCompletion,
} from '../server/pack-tools/llm-discovery.mjs'
import { initPackWorkspace, verifyPackWorkspace } from '../server/pack-tools/pack-workspace.mjs'
import { verifyPrBundle } from '../server/pack-tools/pr-bundle.mjs'
import { ResourceStore } from '../server/resource-store.mjs'
import { runVerifyPrBundleCli } from '../scripts/catalog/verify-pr-bundle.mjs'

const execFileAsync = promisify(execFile)
const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SUBCOMMANDS_BIN = join(REPO_ROOT, 'server', 'cli', 'subcommands.mjs')
const VERIFY_BUNDLE_BIN = join(REPO_ROOT, 'scripts', 'catalog', 'verify-pr-bundle.mjs')

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

// --- Minimal standard ZIP/EPUB builder ---

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i]
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildZipBuffer(files) {
  const localChunks = []
  const centralChunks = []
  let offset = 0

  for (const { name, content, store = false } of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const method = store ? 0 : 8
    const compressed = store ? data : deflateRawSync(data)
    const checksum = crc32(data)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBytes.length, 26)
    localHeader.writeUInt16LE(0, 28)
    localChunks.push(localHeader, nameBytes, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBytes.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    centralChunks.push(centralHeader, nameBytes)
    offset += localHeader.length + nameBytes.length + compressed.length
  }

  const centralDir = Buffer.concat(centralChunks)
  const endRecord = Buffer.alloc(22)
  endRecord.writeUInt32LE(0x06054b50, 0)
  endRecord.writeUInt16LE(0, 4)
  endRecord.writeUInt16LE(0, 6)
  endRecord.writeUInt16LE(files.length, 8)
  endRecord.writeUInt16LE(files.length, 10)
  endRecord.writeUInt32LE(centralDir.length, 12)
  endRecord.writeUInt32LE(offset, 16)
  endRecord.writeUInt16LE(0, 20)
  return Buffer.concat([...localChunks, centralDir, endRecord])
}

function buildSampleEpub() {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Chronicles of the Northern Quay</dc:title>
    <dc:creator>Henrik Lind</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="preface" href="preface.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="preface"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`
  const preface = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Preface</title></head><body><h1>Preface</h1><p>This editorial preface thanks the archivist in Oslo for checking dates.</p></body></html>`
  const ch1 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1: Departure from Bergen</title></head><body><h1>Chapter 1: Departure from Bergen</h1><p>Astrid Holm departed from Bergen at dawn with Captain Halvor aboard the schooner.</p><p>Before noon Astrid Holm spoke with merchants from Bergen and Antwerp about herring barrels.</p></body></html>`
  const ch2 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 2: The Antwerp Exchange</title></head><body><h1>Chapter 2: The Antwerp Exchange</h1><p>Captain Halvor arrived in Antwerp and met Astrid Holm beside the river docks.</p><p>The Hanseatic League posted new winter tariffs across Antwerp and London.</p></body></html>`
  const ch3 = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 3: Return to Bergen</title></head><body><h1>Chapter 3: Return to Bergen</h1><p>In autumn Astrid Holm sailed from Antwerp back to Bergen during the Autumn Storm.</p><p>Captain Halvor anchored safely in Bergen before the first frost.</p></body></html>`

  return buildZipBuffer([
    { name: 'mimetype', content: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', content: containerXml },
    { name: 'OEBPS/content.opf', content: opf },
    { name: 'OEBPS/preface.xhtml', content: preface },
    { name: 'OEBPS/ch1.xhtml', content: ch1 },
    { name: 'OEBPS/ch2.xhtml', content: ch2 },
    { name: 'OEBPS/ch3.xhtml', content: ch3 },
  ])
}

// --- Fast deterministic mock OpenAI-compatible HTTP server on 127.0.0.1:0 ---

function extractDeterministicEntitiesFromText(userPrompt) {
  const catalog = [
    ['Astrid Holm', 'person', 'Astrid Holm'],
    ['Captain Halvor', 'person', 'Captain Halvor'],
    ['Bergen', 'place', 'Bergen'],
    ['Antwerp', 'place', 'Antwerp'],
    ['London', 'place', 'London'],
    ['Hanseatic League', 'group', 'Hanseatic League'],
    ['Autumn Storm', 'event', 'Autumn Storm'],
  ]
  const names = catalog.filter(([form]) => userPrompt.includes(form))
  const relations = []
  if (userPrompt.includes('Astrid Holm') && userPrompt.includes('Bergen')) {
    relations.push({ person: 'Astrid Holm', place: 'Bergen', role: 'departed-from', frame: 'current', confidence: 'high' })
  }
  if (userPrompt.includes('Captain Halvor') && userPrompt.includes('Antwerp')) {
    relations.push({ person: 'Captain Halvor', place: 'Antwerp', role: 'arrived-at', frame: 'current', confidence: 'high' })
  }
  if (userPrompt.includes('Astrid Holm') && userPrompt.includes('Antwerp')) {
    relations.push({ person: 'Astrid Holm', place: 'Antwerp', role: 'travels-to', frame: 'current', confidence: 'high' })
  }
  if (userPrompt.includes('Captain Halvor') && userPrompt.includes('Bergen')) {
    relations.push({ person: 'Captain Halvor', place: 'Bergen', role: 'arrived-at', frame: 'current', confidence: 'high' })
  }
  return { names, relations }
}

async function startMockOpenAiServer(context, { delayMs = 0, modelId = 'local-test-model' } = {}) {
  let chatCalls = 0
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', data: [{ id: modelId, object: 'model', owned_by: 'local' }] }))
      return
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      chatCalls += 1
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (delayMs > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
      const userText = body.messages?.find((msg) => msg.role === 'user')?.content ?? ''
      const extracted = extractDeterministicEntitiesFromText(userText)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        id: `chatcmpl-${chatCalls}`,
        object: 'chat.completion',
        model: body.model || modelId,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: JSON.stringify(extracted) },
            finish_reason: 'stop',
          },
        ],
      }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'Not found' } }))
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  context.after(async () => {
    await new Promise((resolveClose) => server.close(resolveClose))
  })
  return {
    url: `http://127.0.0.1:${port}/v1`,
    modelId,
    getChatCalls: () => chatCalls,
    resetCalls: () => { chatCalls = 0 },
  }
}

async function scratchDir(context, label = 'study-packcli-test-') {
  const dir = await mkdtemp(join(tmpdir(), label))
  context.after(async () => {
    for (const entry of listDynamicCorpusEntries()) {
      unregisterDynamicCorpus(entry.id)
    }
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

function captureIo() {
  let out = ''
  let err = ''
  return {
    stdout: { write: (chunk) => { out += String(chunk) } },
    stderr: { write: (chunk) => { err += String(chunk) } },
    getOut: () => out,
    getErr: () => err,
  }
}

// -----------------------------------------------------------------------------------------
// 1. Full CLI pipeline: init -> ingest -> extract -> verify --strict-public -> preview -> submit
//    + verify-pr-bundle.mjs (including --verify-upstream)
// -----------------------------------------------------------------------------------------

test('full pack CLI pipeline (init -> ingest -> extract -> verify --strict-public -> preview -> submit -> verify-pr-bundle)', async (context) => {
  const root = await scratchDir(context)
  const workspaceDir = join(root, 'northern-quay-pack')
  const bundleDir = join(root, 'pr-bundle')
  const studyHome = join(root, 'study-home')
  const epubBytes = buildSampleEpub()
  const epubPath = join(root, 'northern-quay.epub')
  await writeFile(epubPath, epubBytes)

  const mockLlm = await startMockOpenAiServer(context)
  const upstreamUrl = 'https://standardebooks.org/ebooks/henrik-lind/chronicles-of-the-northern-quay/downloads/northern-quay.epub'

  // Step 1: pack init via direct CLI subprocess (`node server/cli/subcommands.mjs pack init ...`)
  const initRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'init', workspaceDir,
    '--world', 'earth',
    '--title', 'Chronicles of the Northern Quay',
    '--author', 'Henrik Lind',
    '--author-died', '1910',
    '--source-url', upstreamUrl,
    '--license', 'CC0-1.0',
    '--start-year', '1860',
    '--end-year', '1862',
    '--no-fetch',
    '--reference-year', '2026',
    '--json',
  ])
  const initJson = JSON.parse(initRun.stdout)
  assert.equal(initJson.ok, true)
  assert.equal(initJson.trustTier, 'official')
  assert.equal(initJson.license.spdx, 'CC0-1.0')
  assert.equal(initJson.workId, 'chronicles-of-the-northern-quay')

  // Step 2: pack ingest (uses Wave 1's local-book-importer.mjs & detects Preface paratext)
  const ingestRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'ingest', workspaceDir,
    '--input', epubPath,
    '--json',
  ])
  const ingestJson = JSON.parse(ingestRun.stdout)
  assert.equal(ingestJson.ok, true)
  assert.equal(ingestJson.sourceFormat, 'epub')
  assert.equal(ingestJson.totals.totalChapters, 4)
  assert.equal(ingestJson.totals.narrativeChapters, 3)
  assert.equal(ingestJson.skippedParatext.length, 1)
  assert.equal(ingestJson.skippedParatext[0].title, 'Preface')
  assert.equal(ingestJson.sourceSha256, sha256(epubBytes))

  // Step 3: pack extract against mock loopback OpenAI server
  const extractRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'extract', workspaceDir,
    '--url', mockLlm.url,
    '--model', mockLlm.modelId,
    '--concurrency', '2',
    '--json',
  ])
  const extractJson = JSON.parse(extractRun.stdout)
  assert.equal(extractJson.ok, true)
  assert.equal(extractJson.counts.people, 2)
  assert.equal(extractJson.counts.places, 3)
  assert.ok(extractJson.counts.located >= 2, 'Bergen/Antwerp/London should resolve coordinates from offline Wikidata gazetteer')
  assert.equal(extractJson.counts.events, 1)
  assert.equal(extractJson.counts.groups, 1)
  assert.ok(extractJson.counts.relations >= 3)
  assert.equal(extractJson.quality.passed, true)
  assert.ok(extractJson.quality.coverage >= 0.9)
  assert.ok(extractJson.quality.correctness >= 0.95)
  assert.ok(mockLlm.getChatCalls() >= 3)

  // Verify --resume uses disk cache and makes ZERO additional LLM calls!
  mockLlm.resetCalls()
  const resumeRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'extract', workspaceDir,
    '--url', mockLlm.url,
    '--model', mockLlm.modelId,
    '--resume',
    '--json',
  ])
  assert.equal(JSON.parse(resumeRun.stdout).ok, true)
  assert.equal(mockLlm.getChatCalls(), 0, 'resumed extraction must replay cached passages with 0 new LLM calls')

  // Verify Preface paratext was excluded (Oslo in Preface must NOT appear in names.json!)
  const namesDoc = JSON.parse(await readFile(join(workspaceDir, 'chronicles-of-the-northern-quay.names.json'), 'utf8'))
  assert.equal(namesDoc.format, 'minnex.work-names/4')
  assert.equal(namesDoc.paratextExcluded, true)
  assert.equal(namesDoc.places.some((p) => p.label === 'Oslo'), false, 'paratext Preface must not leak into extracted places')

  // Step 4: pack verify --strict-public passes cleanly
  const verifyRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'verify', workspaceDir,
    '--strict-public',
    '--reference-year', '2026',
    '--json',
  ])
  const verifyJson = JSON.parse(verifyRun.stdout)
  assert.equal(verifyJson.valid, true)
  assert.equal(verifyJson.strictPublic, true)
  assert.equal(verifyJson.errors.length, 0)

  // Step 5: pack preview stages into scratch studyHome/local-packs/
  const previewRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'preview', workspaceDir,
    '--study-home', studyHome,
    '--json',
  ])
  const previewJson = JSON.parse(previewRun.stdout)
  assert.equal(previewJson.ok, true)
  assert.equal(previewJson.hasNames, true)
  const previewManifest = JSON.parse(await readFile(join(previewJson.installDir, 'minnex.pack.json'), 'utf8'))
  assert.equal(previewManifest.origin, 'local')
  assert.equal(previewManifest.license.spdx, 'LicenseRef-User-Personal')

  // Step 6: pack submit exports zero-prose PR bundle
  const submitRun = await execFileAsync(process.execPath, [
    SUBCOMMANDS_BIN,
    'pack', 'submit', workspaceDir,
    '--out', bundleDir,
    '--reference-year', '2026',
    '--json',
  ])
  const submitJson = JSON.parse(submitRun.stdout)
  assert.equal(submitJson.ok, true)
  assert.deepEqual(submitJson.files.sort(), [
    'SUBMISSION.md',
    'catalog-entry.json',
    'chronicles-of-the-northern-quay.names.json',
    'quality-report.json',
  ])
  // Confirm NO book prose was copied into the PR bundle!
  await assert.rejects(access(join(bundleDir, 'edition-main.json')), { code: 'ENOENT' })
  await assert.rejects(access(join(bundleDir, 'sources')), { code: 'ENOENT' })

  // Step 7: Automated PR CI verifier script passes on exported bundle
  const ciRun = await execFileAsync(process.execPath, [
    VERIFY_BUNDLE_BIN,
    bundleDir,
    '--reference-year', '2026',
    '--json',
  ])
  const ciJson = JSON.parse(ciRun.stdout)
  assert.equal(ciJson.valid, true)
  assert.equal(ciJson.errors.length, 0)
  assert.match(ciJson.markdown, /PASS/)

  // Step 8: --verify-upstream verifies pinned SHA-256 against fetched upstream bytes
  const upstreamVerified = await verifyPrBundle(bundleDir, {
    verifyUpstream: true,
    referenceYear: 2026,
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => new Response(epubBytes, { status: 200 }),
  })
  assert.equal(upstreamVerified.valid, true)
  assert.equal(upstreamVerified.summary.upstreamVerified, true)
})

// -----------------------------------------------------------------------------------------
// 2. HTTPS fetch & SHA-256 pin during `pack init` + 4-point Life+70 / NC-ND licensing refusals
// -----------------------------------------------------------------------------------------

test('pack init fetches and hashes HTTPS sourceUrl and refuses Life+70 / translator-trap / NC-ND violations', async (context) => {
  const root = await scratchDir(context)
  const sampleText = Buffer.from('Chapter 1\n\nAstrid walked through Bergen harbor.\n', 'utf8')

  const okInit = await initPackWorkspace(join(root, 'fetched-ok'), {
    title: 'Harbor Letters',
    author: 'Nils Bakke',
    authorDied: '1920',
    sourceUrl: 'https://standardebooks.org/ebooks/nils-bakke/harbor-letters/downloads/harbor-letters.txt',
    license: 'CC0-1.0',
    fetchSource: true,
    referenceYear: 2026,
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => new Response(sampleText, { status: 200 }),
  })
  assert.equal(okInit.ok, true)
  assert.equal(okInit.sourceSha256, sha256(sampleText))
  assert.equal(okInit.sourceBytes, sampleText.length)
  assert.equal(okInit.sourceFilename, 'harbor-letters.txt')

  // Translator copyright trap (ancient author, translator died 2008 -> refused for 2026!)
  const translatorTrap = await initPackWorkspace(join(root, 'translator-trap'), {
    title: 'Modern Saga Translation',
    author: 'Ancient Author',
    authorDied: '1241',
    translator: 'Modern Translator',
    translatorDied: '2008',
    sourceUrl: 'https://www.gutenberg.org/ebooks/99999',
    license: 'CC-BY-4.0',
    noFetch: true,
    referenceYear: 2026,
  })
  assert.equal(translatorTrap.ok, false)
  assert.ok(translatorTrap.errors.some((msg) => /Translator|Life\+70/iu.test(msg)))

  // NC / ND license refused
  const ncRefused = await initPackWorkspace(join(root, 'nc-refused'), {
    title: 'Restricted Chronicle',
    author: 'Old Author',
    authorDied: '1890',
    sourceUrl: 'https://www.gutenberg.org/ebooks/88888',
    license: 'CC-BY-NC-4.0',
    noFetch: true,
    referenceYear: 2026,
  })
  assert.equal(ncRefused.ok, false)
  assert.ok(ncRefused.errors.some((msg) => /Non-Commercial|NC/iu.test(msg)))
})

// -----------------------------------------------------------------------------------------
// 3. Negative tests: local pack submit refusal, strict-public rejections, PR bundle tampering
// -----------------------------------------------------------------------------------------

test('negative checks: pack submit refuses LicenseRef-User-Personal; verify --strict-public & verify-pr-bundle reject prose leaks, NC/ND, and low quality', async (context) => {
  const root = await scratchDir(context)
  const localDir = join(root, 'personal-book')
  const epubPath = join(root, 'personal.epub')
  await writeFile(epubPath, buildSampleEpub())
  const mockLlm = await startMockOpenAiServer(context)

  // Create a --local personal pack
  const io1 = captureIo()
  assert.equal(
    await runStudySubcommand(['pack', 'init', localDir, '--local', '--title', 'My Private Novel', '--author', 'Living Writer', '--json'], io1),
    0,
  )
  assert.equal(
    await runStudySubcommand(['pack', 'ingest', localDir, '--input', epubPath, '--json'], captureIo()),
    0,
  )
  assert.equal(
    await runStudySubcommand(['pack', 'extract', localDir, '--url', mockLlm.url, '--model', mockLlm.modelId, '--json'], captureIo()),
    0,
  )

  // Local verify (without --strict-public) passes
  const localVerify = await verifyPackWorkspace(localDir, { strictPublic: false })
  assert.equal(localVerify.valid, true)

  // verify --strict-public MUST reject LicenseRef-User-Personal
  const strictLocal = await verifyPackWorkspace(localDir, { strictPublic: true })
  assert.equal(strictLocal.valid, false)
  assert.ok(strictLocal.errors.some((e) => e.code === 'local_pack_not_public' || e.code === 'license_personal_not_allowed'))

  // pack submit MUST refuse local pack!
  const submitIo = captureIo()
  const submitExit = await runStudySubcommand(['pack', 'submit', localDir, '--out', join(root, 'refused-bundle'), '--json'], submitIo)
  assert.equal(submitExit, 1)
  const submitOut = JSON.parse(submitIo.getOut())
  assert.equal(submitOut.ok, false)
  assert.equal(submitOut.errors[0].code, 'local_pack_submit_refused')

  // Build a valid public workspace, then tamper with prose excerpt, low quality, and NC license
  const publicDir = join(root, 'public-tamper')
  assert.equal(
    await runStudySubcommand([
      'pack', 'init', publicDir,
      '--title', 'Tamper Test Book',
      '--author', 'Henrik Lind',
      '--author-died', '1910',
      '--source-url', 'https://standardebooks.org/ebooks/henrik-lind/tamper-test/downloads/tamper-test.epub',
      '--license', 'CC0-1.0',
      '--no-fetch',
      '--reference-year', '2026',
      '--json',
    ], captureIo()),
    0,
  )
  assert.equal(await runStudySubcommand(['pack', 'ingest', publicDir, '--input', epubPath, '--json'], captureIo()), 0)
  assert.equal(await runStudySubcommand(['pack', 'extract', publicDir, '--url', mockLlm.url, '--model', mockLlm.modelId, '--json'], captureIo()), 0)

  const goodBundleDir = join(root, 'tamper-bundle')
  assert.equal(await runStudySubcommand(['pack', 'submit', publicDir, '--out', goodBundleDir, '--reference-year', '2026', '--json'], captureIo()), 0)

  // Tamper A: prose excerpt leak in workspace names.json -> verify --strict-public rejects
  const namesPath = join(publicDir, 'tamper-test-book.names.json')
  const origNames = JSON.parse(await readFile(namesPath, 'utf8'))
  const leakyNames = structuredClone(origNames)
  leakyNames.people[0].excerpt = 'Astrid Holm departed from Bergen at dawn.'
  await writeFile(namesPath, JSON.stringify(leakyNames, null, 2))
  const leakVerify = await verifyPackWorkspace(publicDir, { strictPublic: true, referenceYear: 2026 })
  assert.equal(leakVerify.valid, false)
  assert.ok(leakVerify.errors.some((e) => e.code === 'work_names_excerpt_field'))

  // Tamper B: sub-threshold quality (coverage 0.72, correctness 0.80) -> verify --strict-public rejects
  const lowQualNames = structuredClone(origNames)
  lowQualNames.quality.coverage = 0.72
  lowQualNames.quality.correctness = 0.8
  await writeFile(namesPath, JSON.stringify(lowQualNames, null, 2))
  const lowQualVerify = await verifyPackWorkspace(publicDir, { strictPublic: true, referenceYear: 2026 })
  assert.equal(lowQualVerify.valid, false)
  assert.ok(lowQualVerify.errors.some((e) => e.code === 'quality_threshold_failed'))

  // Tamper C: PR bundle containing copied book prose file -> verify-pr-bundle rejects!
  await writeFile(join(goodBundleDir, 'edition-main.json'), JSON.stringify({ format: 'study-chapters/1', books: [] }))
  const proseBundleIo = captureIo()
  assert.equal(await runVerifyPrBundleCli([goodBundleDir, '--json'], proseBundleIo), 1)
  const proseBundleReport = JSON.parse(proseBundleIo.getOut())
  assert.equal(proseBundleReport.valid, false)
  assert.ok(proseBundleReport.errors.some((e) => e.code === 'prose_file_forbidden'))
  await rm(join(goodBundleDir, 'edition-main.json'))

  // Tamper D: PR bundle with NC license -> verify-pr-bundle rejects!
  const entryPath = join(goodBundleDir, 'catalog-entry.json')
  const entryDoc = JSON.parse(await readFile(entryPath, 'utf8'))
  entryDoc.pack.license.spdx = 'CC-BY-NC-4.0'
  await writeFile(entryPath, JSON.stringify(entryDoc, null, 2))
  const ncBundleReport = await verifyPrBundle(goodBundleDir, { referenceYear: 2026 })
  assert.equal(ncBundleReport.valid, false)
  assert.ok(ncBundleReport.errors.some((e) => e.code === 'license_nc_nd_forbidden'))
})

// -----------------------------------------------------------------------------------------
// 4. LLM discovery: Minnex Node Unix socket + loopback/LAN safety checks
// -----------------------------------------------------------------------------------------

test('llm-discovery validates loopback/LAN URLs and discovers running Minnex Node over Unix socket', async (context) => {
  assert.equal(isAllowedLocalLlmUrl('http://127.0.0.1:11434/v1'), true)
  assert.equal(isAllowedLocalLlmUrl('http://localhost:8010/v1'), true)
  assert.equal(isAllowedLocalLlmUrl('http://192.168.1.25:1234/v1'), true)
  assert.equal(isAllowedLocalLlmUrl('http://169.254.169.254/latest/meta-data'), false)
  assert.equal(isAllowedLocalLlmUrl('https://api.example.com/v1'), false)
  assert.equal(isAllowedLocalLlmUrl('http://user:pass@127.0.0.1:11434/v1'), false)

  const root = await scratchDir(context)
  const appsDir = join(root, 'apps')
  await mkdir(appsDir, { recursive: true })
  const socketPath = process.platform === 'win32'
    ? `\\\\.\\pipe\\minnex-study-mock-node-${process.pid}-${Date.now()}`
    : join(root, 'mock-node.sock')

  const mockNode = createServer((req, res) => {
    if (req.url === '/v1/backends') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ items: [{ id: 'local-gpu', label: 'Tensorfold GPU', url: 'http://127.0.0.1:8010/v1', defaultModel: 'gemma-4-local' }] }))
      return
    }
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'gemma-4-local', owned_by: 'minnex-node' }] }))
      return
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ names: [['Bergen', 'place', 'Bergen']], relations: [] }) } }],
      }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolveListen, rejectListen) => {
    mockNode.once('error', rejectListen)
    mockNode.listen(socketPath, resolveListen)
  })
  context.after(async () => {
    await new Promise((resolveClose) => mockNode.close(resolveClose))
  })

  await writeAppRecord({
    format: APP_RECORD_FORMAT,
    app: 'node',
    name: 'Minnex Node',
    kind: 'service',
    version: '0.8.8',
    executable: process.execPath,
    running: {
      pid: process.pid,
      startedAt: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
      socket: socketPath,
    },
  }, { apps: appsDir })

  const nodeBackends = await discoverMinnexNodeBackends({
    appsDir,
    isProcessAlive: async () => true,
  })
  assert.equal(nodeBackends.length, 1)
  assert.equal(nodeBackends[0].provider, 'minnex-node')
  assert.equal(nodeBackends[0].transport, 'node-socket')
  assert.equal(nodeBackends[0].defaultModel, 'gemma-4-local')

  const reply = await sendChatCompletion(nodeBackends[0], {
    model: 'gemma-4-local',
    messages: [{ role: 'user', content: 'Bergen' }],
  })
  assert.match(reply, /Bergen/)

  const fullDiscovery = await discoverLocalLlmBackends({
    appsDir,
    probeDefaults: false,
    isProcessAlive: async () => true,
  })
  assert.equal(fullDiscovery.recommended?.provider, 'minnex-node')
})

// -----------------------------------------------------------------------------------------
// 5. End-to-end In-App Local Extraction API & live Reading/Graph/Atlas refresh (no restart!)
// -----------------------------------------------------------------------------------------

test('in-app local extraction imports EPUB, extracts via mock OpenAI server, and live-updates Reading, Graph, and Atlas without restart', async (context) => {
  const root = await scratchDir(context)
  const studyHome = join(root, 'study-home')
  const localPacksDir = join(studyHome, 'local-packs')
  const resourceCache = join(root, 'cache-resources')
  const packStoreRoot = join(root, 'shared-packs')
  const appsDir = join(root, 'apps')
  await mkdir(appsDir, { recursive: true })

  const mockLlm = await startMockOpenAiServer(context)
  const epubBytes = buildSampleEpub()

  const catalogRegistry = new CatalogRegistry({ studyHome, localPacksDir })
  await catalogRegistry.initialize()
  const store = new ResourceStore(resourceCache, { catalogRegistry, packStoreRoot })
  await store.initialize({ deferInstalledValidation: true, deferLifecycleProcessing: true })
  const graphService = new GraphService(store)
  const corpusService = new CorpusService(store, graphService.corpusReadingLookups())
  const atlasService = new AtlasService(store)

  const markResourceCachesDirty = (resourceId) => {
    graphService.markResourceDirty(resourceId)
    atlasService.markResourceDirty(resourceId)
  }

  const localPacks = new LocalPacksService({
    localPacksDir,
    catalogRegistry,
    onPackActivated: async (resource) => {
      markResourceCachesDirty(resource.id)
      await graphService.prepareResource(resource.id, { batchActive: false }).catch(() => undefined)
      await atlasService.prepareResource(resource.id).catch(() => undefined)
    },
  })

  const extractionService = new LocalExtractionService({
    appsDir,
    localPacksDir,
    catalogRegistry,
    corpusService,
    graphService,
    atlasService,
    markResourceCachesDirty,
    env: {
      MINNEX_STUDY_LOCAL_LLM_URL: mockLlm.url,
      MINNEX_STUDY_LLM_PROBE_DEFAULTS: '0',
    },
  })

  // Mount the exact route handler on a lightweight local HTTP server
  const apiServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const handled = await handleLocalExtractionRoutes(req, res, url, {
      extractionService,
      readJsonBody: async (request) => {
        const chunks = []
        for await (const c of request) chunks.push(c)
        return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      },
      sendJson: (response, status, body) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
      },
      sendProblem: (response, status, code, message) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { code, message } }))
      },
      respondServiceError: (response, error) => {
        const problem = error?.requestProblem ?? { status: 500, code: 'error', message: error.message }
        response.writeHead(problem.status, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: problem }))
      },
    })
    if (!handled) {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise((resolveListen) => apiServer.listen(0, '127.0.0.1', resolveListen))
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`
  context.after(async () => {
    await new Promise((resolveClose) => apiServer.close(resolveClose))
  })

  // 1. Import plain local EPUB (zero names initially)
  const imported = await localPacks.importUpload({
    filename: 'northern-quay.epub',
    bytes: epubBytes,
    metadata: { title: 'Chronicles of the Northern Quay', author: 'Henrik Lind' },
  })
  const packId = imported.corpusId
  assert.equal(imported.pack.hasNames, false)

  // Confirm passage currently has zero highlighted entities
  const tocBefore = await corpusService.tableOfContents(packId, imported.editionId)
  const ch1Before = await corpusService.passage(packId, [imported.editionId], tocBefore.books[1].readingAddress)
  assert.equal(ch1Before.editions[0].units[0].entities?.length ?? 0, 0)

  // 2. Discover local LLM backends via GET /api/local-packs/llm-backends
  const backendsRes = await fetch(`${apiBase}/api/local-packs/llm-backends`)
  assert.equal(backendsRes.status, 200)
  const backendsBody = await backendsRes.json()
  assert.equal(backendsBody.backends.length, 1)
  assert.equal(backendsBody.recommended.defaultModel, mockLlm.modelId)

  // Public internet URL must be refused with HTTP 400
  const badUrlRes = await fetch(`${apiBase}/api/local-packs/${encodeURIComponent(packId)}/extract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://api.openai.com/v1', model: 'gpt-4o' }),
  })
  assert.equal(badUrlRes.status, 400)

  // 3. Trigger extraction via POST /api/local-packs/:id/extract
  const startRes = await fetch(`${apiBase}/api/local-packs/${encodeURIComponent(packId)}/extract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: mockLlm.modelId }),
  })
  assert.equal(startRes.status, 202)

  // 4. Poll GET /api/local-packs/:id/extract until completed
  let finalJob = null
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const statusRes = await fetch(`${apiBase}/api/local-packs/${encodeURIComponent(packId)}/extract`)
    assert.equal(statusRes.status, 200)
    const statusBody = await statusRes.json()
    finalJob = statusBody.job
    if (finalJob.status === 'completed' || finalJob.status === 'error') break
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.equal(finalJob?.status, 'completed', `Expected completed, got ${JSON.stringify(finalJob)}`)
  assert.equal(finalJob.foundPeople, 2)
  assert.equal(finalJob.foundPlaces, 3)
  assert.ok(finalJob.foundRelations >= 3)

  // 5. Verify live updates WITHOUT restarting Study!
  // 5a. Resource entry immediately reports names counts
  const refreshedResource = await store.getResource(packId)
  assert.equal(refreshedResource.resource.names?.status, 'found')
  assert.equal(refreshedResource.resource.names?.people, 2)
  assert.equal(refreshedResource.resource.names?.places, 3)

  // 5b. Reading immediately decorates clickable entity highlights (with resolved graph nodeId)!
  const ch1After = await corpusService.passage(packId, [imported.editionId], tocBefore.books[1].readingAddress)
  const entitiesInUnit0 = ch1After.editions[0].units[0].entities ?? []
  assert.ok(entitiesInUnit0.some((span) => span.label === 'Astrid Holm' && Boolean(span.nodeId)), 'Astrid Holm must be highlighted with resolved nodeId in Reading immediately')
  assert.ok(entitiesInUnit0.some((span) => span.label === 'Bergen' && Boolean(span.nodeId)), 'Bergen must be highlighted with resolved nodeId in Reading immediately')

  // 5c. Graph immediately contains extracted people & places!
  const graphAfter = await graphService.corpusGraph(packId)
  assert.ok(graphAfter.nodes.some((node) => node.label === 'Astrid Holm' && node.kind === 'person'))
  const bergenNode = graphAfter.nodes.find((node) => node.label === 'Bergen' && node.kind === 'place')
  assert.ok(bergenNode, 'Bergen place node must resolve in Graph immediately')

  // 5d. Atlas immediately resolves Bergen's authentic coordinates at the passage and by entity ID!
  const placesAtUnit = await atlasService.placesForReference(packId, ch1After.editions[0].units[0].address)
  assert.ok(placesAtUnit.some((place) => place.label === 'Bergen' && place.geometry?.coordinates?.length === 2))
  const placesForBergen = await atlasService.placesForEntity(bergenNode.id)
  assert.equal(placesForBergen.length, 1)
  assert.equal(placesForBergen[0].label, 'Bergen')

  // 5e. Test pause/cancel endpoint on a slower mock run
  const slowLlm = await startMockOpenAiServer(context, { delayMs: 80, modelId: 'slow-model' })
  const slowStart = await fetch(`${apiBase}/api/local-packs/${encodeURIComponent(packId)}/extract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: slowLlm.url, model: 'slow-model', resume: false, concurrency: 1 }),
  })
  assert.equal(slowStart.status, 202)
  const pauseRes = await fetch(`${apiBase}/api/local-packs/${encodeURIComponent(packId)}/extract/cancel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pause: true }),
  })
  assert.equal(pauseRes.status, 200)
  const pauseBody = await pauseRes.json()
  assert.ok(['paused', 'completed'].includes(pauseBody.job.status))
})

test('ResourceLibraryWorkspace wires in-app local extraction controls and modal states', async () => {
  const source = await readFile(join(REPO_ROOT, 'src', 'screens', 'ResourceLibraryWorkspace.tsx'), 'utf8')
  assert.match(source, /Find people and places/)
  assert.match(source, /Update people and places/)
  assert.match(source, /Extract locally/)
  assert.match(source, /LocalExtractionModal/)
  assert.match(source, /View on Atlas/)
  assert.match(source, /Open in Reading/)
})
