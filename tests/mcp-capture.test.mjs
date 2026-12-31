import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// Runs only against a Study that runs with an independently copied library and installed Bible resources:
// MEMEX_STUDY_CAPTURE_TEST_APPS is the apps folder that holds its app record, and MEMEX_STUDY_BROWSER a headless
// Chrome for the captures.
// Withdrawn with study.maps.capture and study.connections.capture; kept for the step that restores them.
const apps = process.env.MEMEX_STUDY_CAPTURE_TEST_APPS
const json = (result) => JSON.parse(result.content.find((block) => block.type === 'text').text)

test('MCP resolves source names, saves references, and captures both application views', { skip: 'The capture tools are withdrawn until the atlas and connections views mark when they are ready.', timeout: 180_000 }, async () => {
  const client = new Client({ name: 'study-capture-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('bin/memex-study.mjs'), 'mcp'], env: { ...process.env, MEMEX_APPS_DIR: apps }, stderr: 'ignore' }))
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args })
    if (result.isError) throw new Error(result.content[0].text)
    return result
  }
  try {
    const search = json(await call('study_people_find', { corpus: 'bible', query: 'Aquilos' }))
    const aquila = search.suggestions.find((person) => person.label === 'Aquila')
    assert.ok(aquila)
    assert.match(aquila.anchor, /18:2/)
    const passages = json(await call('study_mentions_list', { id: aquila.id, limit: 100 }))
    assert.equal(passages.items.length, 6)
    const saved = json(await call('study_lists_save', { personId: aquila.id, edition: 'american-standard', title: 'Aquila reference capture check' }))
    const list = json(await call('study_lists_get', { id: saved.id, limit: 100 }))
    assert.deepEqual(list.items.map((entry) => entry.reference.start), passages.items.map((reference) => reference.address))
    for (const [name, args] of [
      ['study_maps_capture', { personId: aquila.id }],
      ['study_maps_capture', { listId: saved.id }],
      ['study_connections_capture', { id: aquila.id }],
    ]) {
      const result = await call(name, args)
      const image = result.content.find((block) => block.type === 'image')
      assert.ok(image, name)
      const bytes = Buffer.from(image.data, 'base64')
      assert.equal(bytes.readUInt32BE(16), 1440)
      assert.equal(bytes.readUInt32BE(20), 1000)
      assert.ok(bytes.length > 10000)
      assert.equal(json(result).screenshot.mediaType, 'image/png')
      assert.match(json(result).description, /Aquila/)
    }
    const connections = json(await call('study_connections_list', { id: aquila.id }))
    assert.ok(connections.edges.every((edge) => !edge.authoredBy))
    await assert.rejects(call('study_maps_capture', { listId: '01AAAAAAAAAAAAAAAAAAAAAAAA' }), /not_found/)
  } finally {
    await client.close()
  }
})
