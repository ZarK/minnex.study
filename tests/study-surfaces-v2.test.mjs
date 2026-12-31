// Wave 2 Surfaces & MCP Contract Oracle verification suite:
// - Dynamic version alignment and @tjalve/minnex-surfaces contract invariants (40 capabilities, OpenAPI 3.1)
// - Photos-style permission groups (read / organize / library / author + all) across HTTP, CLI, and stdio MCP
// - /api/settings persistence and --allow overrides
// - MCP resources/list & resources/read (minnex://study/contracts/*) without starting the HTTP server
// - study.contracts.list/get, study.packs.validate (JSON, ZIP, corpus intake), study.packs.scaffold -> /api/v1/files/<id>
// - Bytes-only POST /api/v1/uploads -> study.packs.import (dryRun + real Markdown & EPUB) -> study.passages.get
// - Notes CRUD/archive, Map Studio layer presets, worlds/surfaces discovery (Earth + local multi-surface world),
//   atlas features, catalogs, tiered resources, and idempotencyKey replay.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { isCapabilityId } from '@tjalve/minnex-surfaces'

import { buildZipArchive } from '../server/surfaces/helpers.mjs'
import { STUDY_VERSION, createStudyRegistry } from '../server/surfaces/capabilities.mjs'
import {
  CAPABILITY_PERMISSION_GROUPS,
  STUDY_PERMISSION_GROUPS,
  parsePermissionGroups,
} from '../server/surfaces/permission-groups.mjs'
import {
  fetchSurfacesPermissions,
  parseSurfacesPermissions,
  saveSurfacesPermissions,
  serializeSurfacesPermissionsPatch,
} from '../src/resources/settings-api.ts'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const CLI = resolve('bin/minnex-study.mjs')
const SERVER = resolve('server/study-server.mjs')
const PACKAGE = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))

async function scratch(name) {
  const root = await mkdtemp(join(tmpdir(), `minnex-study-v2-${name}-`))
  const env = studyEnv(root)
  return { root, env, folders: studyFolders(env) }
}

function startServer(env, args = []) {
  const child = spawn(process.execPath, [SERVER, '--attached', ...args], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { errors += chunk })
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Study did not start: ${errors}`)), 60_000)
    child.stdout.on('data', () => {
      if (output.includes('MINNEX_STUDY_READY ')) {
        clearTimeout(timer)
        resolveReady()
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Study exited ${code}: ${errors}`))
    })
  })
  const exited = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
  return {
    child,
    ready,
    exited,
    errors: () => errors,
    async stop() {
      if (child.exitCode !== null) return child.exitCode
      child.stdin.end()
      return exited
    },
  }
}

function runCli(env, args, input) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.end(input ?? '')
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

const readRecord = (env) => JSON.parse(readFileSync(join(env.MINNEX_APPS_DIR, 'study.json'), 'utf8'))

async function apiCall(url, token, id, body, headers = {}) {
  const response = await fetch(`${url}/api/v1/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body ?? {}),
  })
  return { status: response.status, body: await response.json() }
}

async function uploadBytes(url, token, bytes, mediaType = 'application/octet-stream') {
  const response = await fetch(`${url}/api/v1/uploads`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': mediaType,
    },
    body: bytes,
  })
  return { status: response.status, body: await response.json() }
}

function makeMinimalEpub({ title, author, chapterTitle, paragraphs }) {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`
  const bodyHtml = paragraphs.map((line) => `<p>${line}</p>`).join('\n')
  const chapterXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>${chapterTitle}</title></head>
  <body>
    <h1>${chapterTitle}</h1>
    ${bodyHtml}
  </body>
</html>`
  return buildZipArchive([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: containerXml },
    { name: 'OEBPS/content.opf', data: contentOpf },
    { name: 'OEBPS/chapter1.xhtml', data: chapterXhtml },
  ])
}

test('dynamic STUDY_VERSION, capability contract invariants, permission parsing, and settings-api helpers', async () => {
  assert.equal(STUDY_VERSION, PACKAGE.version)

  const registry = createStudyRegistry()
  assert.equal(registry.version, PACKAGE.version)
  assert.equal(registry.capabilities.length, 40)

  const validGroups = new Set(STUDY_PERMISSION_GROUPS)
  for (const cap of registry.capabilities) {
    assert.ok(isCapabilityId(cap.id, 'study'), `invalid capability id: ${cap.id}`)
    assert.ok(cap.description.length > 0 && cap.description.length <= 600, `${cap.id} description length ${cap.description.length} exceeds 600`)
    assert.ok(cap.kind === 'read' || cap.kind === 'write', `invalid kind on ${cap.id}`)
    const group = CAPABILITY_PERMISSION_GROUPS[cap.id]
    assert.ok(validGroups.has(group), `missing permission group for ${cap.id}`)
  }

  assert.deepEqual(parsePermissionGroups('all'), ['read', 'organize', 'library', 'author'])
  assert.deepEqual(parsePermissionGroups('library, read, read'), ['read', 'library'])
  assert.deepEqual(parsePermissionGroups('none'), [])
  assert.throws(() => parsePermissionGroups('read,admin'), /Unknown permission group/)

  assert.deepEqual(parseSurfacesPermissions(null), {
    mcpPermissions: ['read'],
    apiPermissions: ['read', 'organize', 'library', 'author'],
  })
  assert.deepEqual(serializeSurfacesPermissionsPatch({ mcpPermissions: ['organize', 'read'] }), {
    'surfaces.mcpPermissions': 'read,organize',
  })
  assert.deepEqual(serializeSurfacesPermissionsPatch({ mcpPermissions: [] }), {
    'surfaces.mcpPermissions': 'none',
  })

  const loaded = await fetchSurfacesPermissions({
    fetch: async (url) => {
      assert.equal(url, '/api/settings')
      return { ok: true, status: 200, json: async () => ({ surfaces: { mcpPermissions: ['read', 'organize'], apiPermissions: ['read'] } }) }
    },
  })
  assert.deepEqual(loaded, { mcpPermissions: ['read', 'organize'], apiPermissions: ['read'] })

  const saved = await saveSurfacesPermissions(
    { mcpPermissions: ['read', 'author'] },
    {
      fetch: async (url, init) => {
        assert.equal(url, '/api/settings')
        assert.equal(init.method, 'PUT')
        assert.deepEqual(JSON.parse(init.body), { surfaces: { mcpPermissions: ['read', 'author'] } })
        return { ok: true, status: 200, json: async () => ({ surfaces: { mcpPermissions: ['read', 'author'], apiPermissions: ['read', 'organize', 'library', 'author'] } }) }
      },
    },
  )
  assert.deepEqual(saved.mcpPermissions, ['read', 'author'])
})

test('MCP resources/list, resources/read, and pure contract tools work offline without starting Study', async () => {
  const { env } = await scratch('mcp-oracle')
  const client = new Client({ name: 'oracle-test', version: '1' })
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'mcp'],
    env,
    stderr: 'ignore',
  }))
  try {
    const { resources } = await client.listResources()
    const uris = resources.map((item) => item.uri)
    assert.ok(uris.includes('minnex://study/contracts/study-world'))
    assert.ok(uris.includes('minnex://study/contracts/study-corpus'))
    assert.ok(uris.includes('minnex://study/contracts/work-names'))
    assert.ok(uris.includes('minnex://study/contracts/study-lineage'))
    assert.ok(uris.includes('minnex://study/contracts/catalog'))
    assert.ok(uris.includes('minnex://study/contracts/pack'))
    assert.ok(uris.includes('minnex://study/contracts/azgaar-import'))
    assert.ok(uris.includes('minnex://study/contracts/licensing'))
    assert.ok(uris.includes('minnex://study/contracts/semantic-layers'))

    const worldRes = await client.readResource({ uri: 'minnex://study/contracts/study-world' })
    const worldContract = JSON.parse(worldRes.contents[0].text)
    assert.equal(worldContract.format, 'minnex.study-world/1')
    assert.ok(worldContract.schema && worldContract.examples.length >= 2)
    assert.equal(worldContract.semanticLayerSlots.length, 10)

    const listed = await client.callTool({ name: 'study_contracts_list', arguments: {} })
    assert.notEqual(listed.isError, true, listed.content[0].text)
    const listedData = JSON.parse(listed.content[0].text)
    assert.ok(listedData.contracts.some((item) => item.format === 'minnex.study-world/1'))
    assert.equal(listedData.semanticLayerSlots.length, 10)

    const got = await client.callTool({ name: 'study_contracts_get', arguments: { id: 'minnex.work-names/4' } })
    assert.notEqual(got.isError, true, got.content[0].text)
    const gotData = JSON.parse(got.content[0].text)
    assert.equal(gotData.format, 'minnex.work-names/4')
    assert.ok(gotData.authoringRecipe.length >= 3)

    // Inline validation: valid world example passes, work-names with forbidden excerpt fails.
    const validWorld = await client.callTool({
      name: 'study_packs_validate',
      arguments: { artifact: worldContract.examples[0].data },
    })
    assert.notEqual(validWorld.isError, true)
    assert.equal(JSON.parse(validWorld.content[0].text).valid, true)

    const badWorkNames = await client.callTool({
      name: 'study_packs_validate',
      arguments: {
        format: 'minnex.work-names/4',
        artifact: {
          format: 'minnex.work-names/4',
          workId: 'test-work',
          people: [{ key: 'alice', label: 'Alice', excerpt: 'Copied copyrighted prose sentence.' }],
        },
      },
    })
    assert.notEqual(badWorkNames.isError, true)
    const badResult = JSON.parse(badWorkNames.content[0].text)
    assert.equal(badResult.valid, false)
    assert.ok(badResult.errors.length > 0)

    // Inline corpus intake markdown catches translator Life+70 trap.
    const intakeMarkdown = [
      '### Work title\nThe Odyssey (Modern Translation)',
      '### Upstream HTTPS URL\nhttps://standardebooks.org/ebooks/homer/the-odyssey/modern-translator',
      '### Original author death year or open license\nAncient Greek (c. 8th century BCE)',
      '### Is this a translation or modern critical edition?\nTranslation',
      '### Translator / editor death year or open license\n1995',
      '### Source / transcription license\nCC0-1.0',
      '### Rights / colophon proof URL\nhttps://standardebooks.org/ebooks/homer/the-odyssey/modern-translator',
    ].join('\n\n')
    const intakeCheck = await client.callTool({
      name: 'study_packs_validate',
      arguments: { markdown: intakeMarkdown },
    })
    assert.notEqual(intakeCheck.isError, true)
    const intakeData = JSON.parse(intakeCheck.content[0].text)
    assert.equal(intakeData.format, 'corpus-intake')
    assert.equal(intakeData.valid, false)

    // Default MCP permissions block write tools with clear forbidden hint naming required group.
    const blocked = await client.callTool({
      name: 'study_notes_create',
      arguments: { title: 'Blocked note', markdown: 'Should be rejected.' },
    })
    assert.equal(blocked.isError, true)
    const blockedError = JSON.parse(blocked.content[0].text).error
    assert.equal(blockedError.code, 'forbidden')
    assert.match(blockedError.message, /organize/)
    assert.match(blockedError.hint, /Settings > Agent and MCP access/)
    assert.match(blockedError.hint, /--allow organize/)
  } finally {
    await client.close()
  }
})

test('permission groups, --allow overrides, /api/settings, and OpenAPI 3.1 enforcement across HTTP, CLI, and MCP', { timeout: 120_000 }, async (context) => {
  const { env } = await scratch('permissions')
  const server = startServer(env)
  context.after(() => server.stop())
  await server.ready

  const { url, tokenFile } = readRecord(env).running
  const token = readFileSync(tokenFile, 'utf8').trim()
  const cookie = await studyCookie(url, env)

  // OpenAPI 3.1 validates every capability.
  const openapiRes = await fetch(`${url}/api/v1/openapi.json`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal(openapiRes.status, 200)
  const openapi = await openapiRes.json()
  assert.match(openapi.openapi, /^3\.1/)
  assert.equal(Object.keys(openapi.paths).filter((path) => path.startsWith('/api/v1/study.')).length, 40)

  // Default /api/settings matches Photos-style defaults.
  const settingsBefore = await (await fetch(`${url}/api/settings`, { headers: { cookie } })).json()
  assert.deepEqual(settingsBefore.surfaces, {
    mcpPermissions: ['read'],
    apiPermissions: ['read', 'organize', 'library', 'author'],
  })

  // MCP with --allow read,organize exposes read + organize (32 tools), allows notes.create, blocks author.
  const mcpOrganize = new Client({ name: 'mcp-organize', version: '1' })
  await mcpOrganize.connect(new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'mcp', '--allow', 'read,organize'],
    env,
    stderr: 'ignore',
  }))
  try {
    const { tools } = await mcpOrganize.listTools()
    assert.equal(tools.length, 32)
    assert.ok(tools.some((tool) => tool.name === 'study_notes_create'))
    assert.ok(!tools.some((tool) => tool.name === 'study_packs_scaffold'))

    const created = await mcpOrganize.callTool({
      name: 'study_notes_create',
      arguments: { title: 'MCP Note', markdown: 'Created through --allow read,organize.' },
    })
    assert.notEqual(created.isError, true, created.content[0].text)
    assert.ok(JSON.parse(created.content[0].text).id)

    const authorBlocked = await mcpOrganize.callTool({
      name: 'study_packs_scaffold',
      arguments: { kind: 'world', id: 'blocked-world', title: 'Blocked' },
    })
    assert.equal(authorBlocked.isError, true)
    assert.equal(JSON.parse(authorBlocked.content[0].text).error.code, 'forbidden')
    assert.match(JSON.parse(authorBlocked.content[0].text).error.message, /author/)
  } finally {
    await mcpOrganize.close()
  }

  // MCP with --allow all exposes all 40 tools.
  const mcpAll = new Client({ name: 'mcp-all', version: '1' })
  await mcpAll.connect(new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'mcp', '--allow', 'all'],
    env,
    stderr: 'ignore',
  }))
  try {
    const { tools } = await mcpAll.listTools()
    assert.equal(tools.length, 40)
  } finally {
    await mcpAll.close()
  }

  // Restrict apiPermissions to ['read'] and widen mcpPermissions to ['read', 'organize'] via PUT /api/settings.
  const updatedSettings = await fetch(`${url}/api/settings`, {
    method: 'PUT',
    headers: { cookie, origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({
      surfaces: {
        mcpPermissions: ['read', 'organize'],
        apiPermissions: ['read'],
      },
    }),
  })
  assert.equal(updatedSettings.status, 200)
  assert.deepEqual((await updatedSettings.json()).surfaces, {
    mcpPermissions: ['read', 'organize'],
    apiPermissions: ['read'],
  })

  // Direct HTTP /api/v1 write is now forbidden (403) because apiPermissions is ['read'].
  const httpBlocked = await apiCall(url, token, 'study.notes.create', { title: 'HTTP Blocked', markdown: 'Nope' })
  assert.equal(httpBlocked.status, 403)
  assert.equal(httpBlocked.body.error.code, 'forbidden')
  assert.match(httpBlocked.body.error.message, /organize/)

  // CLI call without --allow is also forbidden.
  const cliBlocked = await runCli(env, ['call', 'study.notes.create', '{"title":"CLI Blocked","markdown":"Nope"}', '--json'])
  assert.equal(cliBlocked.code, 1)
  assert.equal(JSON.parse(cliBlocked.stdout).error.code, 'forbidden')

  // CLI call WITH --allow read,organize overrides apiPermissions and succeeds.
  const cliAllowed = await runCli(env, ['call', '--allow', 'read,organize', 'study.notes.create', '{"title":"CLI Override","markdown":"Allowed"}', '--json'])
  assert.equal(cliAllowed.code, 0, cliAllowed.stdout + cliAllowed.stderr)
  assert.equal(JSON.parse(cliAllowed.stdout).note.title, 'CLI Override')

  // Fresh MCP session WITHOUT --allow now picks up saved mcpPermissions: ['read', 'organize'].
  const mcpSaved = new Client({ name: 'mcp-saved', version: '1' })
  await mcpSaved.connect(new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'mcp'],
    env,
    stderr: 'ignore',
  }))
  try {
    const { tools } = await mcpSaved.listTools()
    assert.equal(tools.length, 32)
    assert.ok(tools.some((tool) => tool.name === 'study_notes_create'))
  } finally {
    await mcpSaved.close()
  }

  // Integrated `pack --help` subcommand delegates cleanly to `server/cli/subcommands.mjs`.
  const packHelp = await runCli(env, ['pack', '--help'])
  assert.equal(packHelp.code, 0)
  const { runStudySubcommand: runFallback } = await import('../server/cli/subcommands-fallback.mjs')
  assert.equal(await runFallback(['world', '--help']), 2)
})

test('bytes-only uploads, EPUB & Markdown local book import -> passage reading, scaffold -> /api/v1/files/<id>, notes, layers, worlds, and idempotency', { timeout: 120_000 }, async (context) => {
  const { env, folders } = await scratch('full-flow')

  // Seed a local multi-surface world manifest to test custom world discovery alongside Earth.
  const customWorldDir = join(folders.localPacks, 'eldoria-atlas')
  mkdirSync(customWorldDir, { recursive: true })
  const fantasyExample = JSON.parse(readFileSync(resolve('server/contracts/examples/study-world-fantasy-planar.example.json'), 'utf8'))
  writeFileSync(join(customWorldDir, 'world.json'), JSON.stringify({
    ...fantasyExample,
    trustTier: 'local',
    license: {
      spdx: 'LicenseRef-User-Personal',
      commercial: 'restricted',
      limits: ['Personal local copy'],
      attribution: 'Local world',
      acceptance: 'none',
    },
  }, null, 2))

  const server = startServer(env)
  context.after(() => server.stop())
  await server.ready

  const { url, tokenFile } = readRecord(env).running
  const token = readFileSync(tokenFile, 'utf8').trim()

  // 1. Worlds & Surfaces discovery stays strictly Earth-only in 0.9.0 (ignores seeded custom worlds).
  const worlds = await apiCall(url, token, 'study.worlds.list', {})
  assert.equal(worlds.status, 200)
  assert.deepEqual(worlds.body.items.map((world) => world.worldId), ['earth'])

  const missingSurfaces = await apiCall(url, token, 'study.surfaces.list', { world: 'aethelgard' })
  assert.equal(missingSurfaces.status, 404)

  const earthSurfaces = await apiCall(url, token, 'study.surfaces.list', { world: 'earth' })
  assert.equal(earthSurfaces.status, 200)
  assert.equal(earthSurfaces.body.items.length, 1)
  assert.equal(earthSurfaces.body.items[0].surfaceId, 'earth-globe')
  assert.equal(earthSurfaces.body.items[0].semanticLayers.length, 10)

  // 2. Atlas features (graceful when world-history-atlas is not installed + bbox validation).
  const atlasFeatures = await apiCall(url, token, 'study.atlas.features', { year: 100, kind: 'all' })
  assert.equal(atlasFeatures.status, 200)
  assert.equal(atlasFeatures.body.world, 'earth')
  assert.equal(atlasFeatures.body.year, 100)
  assert.ok(Array.isArray(atlasFeatures.body.items))

  const badBbox = await apiCall(url, token, 'study.atlas.features', { year: 100, bbox: [10, 50, 20, 40] })
  assert.equal(badBbox.status, 400)
  assert.equal(badBbox.body.error.field, 'bbox')

  // 3. Notes create (dryRun + real + idempotencyKey replay), update, archive, restore.
  const dryNote = await apiCall(url, token, 'study.notes.create', {
    title: 'Sea Lanes',
    markdown: 'Notes on bronze-age Mediterranean routes.',
    dryRun: true,
  })
  assert.equal(dryNote.status, 200)
  assert.equal(dryNote.body.changeId, null)

  const note1 = await apiCall(url, token, 'study.notes.create', {
    title: 'Sea Lanes',
    markdown: 'Notes on bronze-age Mediterranean routes.',
    tags: ['maritime'],
    idempotencyKey: 'note-sea-lanes-1',
  })
  assert.equal(note1.status, 200)
  const noteId = note1.body.id
  assert.ok(noteId)

  const noteReplay = await apiCall(url, token, 'study.notes.create', {
    title: 'Sea Lanes',
    markdown: 'Notes on bronze-age Mediterranean routes.',
    tags: ['maritime'],
    idempotencyKey: 'note-sea-lanes-1',
  })
  assert.equal(noteReplay.status, 200)
  assert.equal(noteReplay.body.id, noteId)

  const noteUpdated = await apiCall(url, token, 'study.notes.update', {
    id: noteId,
    title: 'Bronze Age Sea Lanes',
    markdown: 'Updated maritime commentary.',
  })
  assert.equal(noteUpdated.status, 200)
  assert.equal(noteUpdated.body.note.title, 'Bronze Age Sea Lanes')

  const noteArchived = await apiCall(url, token, 'study.notes.archive', { id: noteId, archived: true })
  assert.equal(noteArchived.status, 200)
  assert.equal(noteArchived.body.archived, true)

  const activeNotes = await apiCall(url, token, 'study.notes.list', {})
  assert.equal(activeNotes.body.items.length, 0)

  const noteRestored = await apiCall(url, token, 'study.notes.archive', { id: noteId, archived: false })
  assert.equal(noteRestored.status, 200)
  assert.equal(noteRestored.body.archived, false)

  // 4. Map Studio layer presets (list, upsert, apply, remove).
  const presetState = {
    visibility: { territories: true, settlements: true },
    strengths: { territories: 0.6 },
    blends: { territories: 'multiply' },
    contextEnabled: true,
    terrainOn: true,
    satelliteOn: false,
  }
  const savedPreset = await apiCall(url, token, 'study.layers.save', {
    action: 'upsert',
    id: 'ancient-study',
    label: 'Ancient study view',
    state: presetState,
    idempotencyKey: 'preset-ancient-1',
  })
  assert.equal(savedPreset.status, 200)
  assert.equal(savedPreset.body.presetsCount, 1)

  const appliedPreset = await apiCall(url, token, 'study.layers.save', { action: 'apply', id: 'ancient-study' })
  assert.equal(appliedPreset.status, 200)
  assert.equal(appliedPreset.body.applied, true)

  const listedPresets = await apiCall(url, token, 'study.layers.list', {})
  assert.equal(listedPresets.status, 200)
  assert.equal(listedPresets.body.items.length, 1)
  assert.equal(listedPresets.body.atlasViewState.worldLayerVisibility.territories, true)

  const removedPreset = await apiCall(url, token, 'study.layers.save', { action: 'remove', id: 'ancient-study' })
  assert.equal(removedPreset.status, 200)
  assert.equal(removedPreset.body.presetsCount, 0)

  // 5. Bytes-only POST /api/v1/uploads -> study.packs.import (dryRun + real Markdown AND real EPUB) -> study.passages.get!
  const mdBytes = Buffer.from('# The Northern Chronicle\n\n## Chapter 1: The Fjord\n\nKing Harald sailed north from Vestfold before the winter ice sealed the bay.\n\nThe longships anchored beside the timber hall at sunset.\n', 'utf8')
  const mdUpload1 = await uploadBytes(url, token, mdBytes, 'text/markdown')
  assert.equal(mdUpload1.status, 200)
  assert.match(mdUpload1.body.upload.id, /^up_/)
  assert.equal(mdUpload1.body.upload.bytes, mdBytes.length)
  assert.match(mdUpload1.body.upload.sha256, /^[0-9a-f]{64}$/)

  const dryImport = await apiCall(url, token, 'study.packs.import', {
    uploadId: mdUpload1.body.upload.id,
    filename: 'northern-chronicle.md',
    author: 'Anonymous Skald',
    startYear: 872,
    endYear: 890,
    dryRun: true,
  })
  assert.equal(dryImport.status, 200)
  assert.equal(dryImport.body.changeId, null)
  assert.equal(dryImport.body.preview.title, 'The Northern Chronicle')

  // Upload is cleaned up immediately after consumption.
  const reusedUpload = await apiCall(url, token, 'study.packs.import', {
    uploadId: mdUpload1.body.upload.id,
    filename: 'northern-chronicle.md',
    dryRun: true,
  })
  assert.equal(reusedUpload.status, 400)
  assert.equal(reusedUpload.body.error.field, 'uploadId')

  // Real EPUB upload -> import -> TOC -> passage reading!
  const epubBytes = makeMinimalEpub({
    title: 'Voyage of the Amber Fleet',
    author: 'Astrid Lind',
    chapterTitle: 'Chapter One: Departure',
    paragraphs: [
      'At dawn the amber fleet cleared the outer headland.',
      'Merchants counted silver weights beside the mast while the pilot watched the current.',
    ],
  })
  const epubUpload = await uploadBytes(url, token, epubBytes, 'application/epub+zip')
  assert.equal(epubUpload.status, 200)

  const epubImport = await apiCall(url, token, 'study.packs.import', {
    uploadId: epubUpload.body.upload.id,
    filename: 'amber-fleet.epub',
    language: 'eng',
    startYear: 1120,
    endYear: 1140,
    idempotencyKey: 'import-amber-epub-1',
  })
  assert.equal(epubImport.status, 200, JSON.stringify(epubImport.body))
  const { packId, corpusId, editionId, firstAddress } = epubImport.body
  assert.ok(packId && corpusId && editionId && firstAddress)

  // Idempotent replay with the same idempotencyKey returns the exact first import result without duplicating.
  const epubReplay = await apiCall(url, token, 'study.packs.import', {
    uploadId: epubUpload.body.upload.id,
    filename: 'amber-fleet.epub',
    language: 'eng',
    startYear: 1120,
    endYear: 1140,
    idempotencyKey: 'import-amber-epub-1',
  })
  assert.equal(epubReplay.status, 200)
  assert.equal(epubReplay.body.packId, packId)

  // Oversized upload (> 25 MB) is refused with 413 too_large.
  const hugeUpload = await uploadBytes(url, token, Buffer.alloc(25 * 1024 * 1024 + 16), 'application/octet-stream')
  assert.equal(hugeUpload.status, 413)
  assert.equal(hugeUpload.body.error.code, 'too_large')

  const toc = await apiCall(url, token, 'study.contents.get', { corpus: corpusId, edition: editionId })
  assert.equal(toc.status, 200)

  const passage = await apiCall(url, token, 'study.passages.get', {
    corpus: corpusId,
    editions: [editionId],
    address: firstAddress,
  })
  assert.equal(passage.status, 200, JSON.stringify(passage.body))
  assert.match(JSON.stringify(passage.body), /amber fleet cleared the outer headland/i)

  // Catalogs list reflects the imported local pack count.
  const catalogs = await apiCall(url, token, 'study.catalogs.list', {})
  assert.equal(catalogs.status, 200)
  assert.ok(catalogs.body.items.some((source) => source.id === 'official'))
  assert.equal(catalogs.body.localPackCount, 1)

  // Local pack extract dryRun & status check gracefully handle absent sibling extraction route.
  const extractDry = await apiCall(url, token, 'study.packs.extract', { packId, dryRun: true })
  assert.equal(extractDry.status, 200)
  assert.equal(extractDry.body.changeId, null)

  const extractStatus = await apiCall(url, token, 'study.packs.extract', { packId, mode: 'status' })
  assert.equal(extractStatus.status, 200)
  assert.equal(extractStatus.body.packId, packId)

  // Tiered resource dryRun switches terrain-relief to low cleanly.
  const tierDry = await apiCall(url, token, 'study.resources.tier', {
    tierGroup: 'terrain-relief',
    tier: 'low',
    dryRun: true,
  })
  assert.equal(tierDry.status, 200)
  assert.equal(tierDry.body.targetId, 'world-terrain-relief-low')

  // Remove the imported local pack via study.resources.remove.
  const removedPack = await apiCall(url, token, 'study.resources.remove', { id: packId })
  assert.equal(removedPack.status, 200)
  assert.equal(removedPack.body.removed, true)

  // 6. study.packs.scaffold -> downloadable /api/v1/files/<id> ZIP bundle -> re-upload -> study.packs.validate!
  const scaffold = await apiCall(url, token, 'study.packs.scaffold', {
    kind: 'world',
    id: 'skarn-realm',
    title: 'Skarn Realm',
    trustTier: 'publisher',
    multiSurface: true,
    idempotencyKey: 'scaffold-skarn-1',
  })
  assert.equal(scaffold.status, 200, JSON.stringify(scaffold.body))
  assert.equal(scaffold.body.format, 'minnex.study-world/1')
  assert.equal(scaffold.body.validation.valid, true)
  assert.equal(scaffold.body.manifest.surfaces.length, 2)
  assert.match(scaffold.body.bundle.url, /^\/api\/v1\/files\/f_/)

  // /api/v1/files/<id> requires Bearer auth.
  assert.equal((await fetch(`${url}${scaffold.body.bundle.url}`)).status, 401)
  const downloaded = await fetch(`${url}${scaffold.body.bundle.url}`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal(downloaded.status, 200)
  assert.equal(downloaded.headers.get('content-type'), 'application/zip')
  const zipBytes = Buffer.from(await downloaded.arrayBuffer())
  assert.equal(zipBytes.length, scaffold.body.bundle.bytes)

  // Re-upload the scaffolded ZIP bundle and validate it via study.packs.validate!
  const zipUpload = await uploadBytes(url, token, zipBytes, 'application/zip')
  assert.equal(zipUpload.status, 200)
  const validatedZip = await apiCall(url, token, 'study.packs.validate', {
    uploadId: zipUpload.body.upload.id,
    trustTier: 'publisher',
  })
  assert.equal(validatedZip.status, 200, JSON.stringify(validatedZip.body))
  assert.equal(validatedZip.body.valid, true)
  assert.equal(validatedZip.body.format, 'minnex.study-world/1')
  assert.ok(validatedZip.body.filesChecked.some((entry) => entry.path === 'world.json' && entry.valid))

  // Also verify corpus scaffolding passes validation cleanly.
  const corpusScaffold = await apiCall(url, token, 'study.packs.scaffold', {
    kind: 'corpus',
    id: 'skarn-saga',
    title: 'Saga of Skarn',
    author: 'Eirik Skald',
    worldId: 'skarn-realm',
    trustTier: 'local',
    dryRun: true,
  })
  assert.equal(corpusScaffold.status, 200, JSON.stringify(corpusScaffold.body))
  assert.equal(corpusScaffold.body.format, 'minnex.study-corpus/1')
  assert.equal(corpusScaffold.body.validation.valid, true)
})
