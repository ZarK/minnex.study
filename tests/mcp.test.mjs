// The capabilities of Minnex Study: one definition each, from which /api/v1, the MCP tools and minnex-study call are
// made (contracts/surfaces.md). These checks run without a server; tests/study-surfaces.test.mjs runs the real ones.
import assert from 'node:assert/strict'
import test from 'node:test'
import { capabilityTool } from '@tjalve/minnex-surfaces'

import { createStudyRegistry, spellingSuggestions } from '../server/surfaces/capabilities.mjs'

const registry = createStudyRegistry()

const EXPECTED_CAPABILITY_IDS = [
  'study.corpora.list', 'study.resources.get', 'study.resources.install', 'study.notes.list', 'study.notes.get',
  'study.lists.list', 'study.lists.get', 'study.contents.get', 'study.passages.get', 'study.passages.search',
  'study.people.find', 'study.lineage.rulers', 'study.lineage.person', 'study.connections.list', 'study.lists.save', 'study.mentions.list',
  'study.worlds.list', 'study.surfaces.list', 'study.atlas.features', 'study.atlas.reign', 'study.journeys.trace',
  'study.lineage.graph', 'study.layers.list', 'study.layers.save', 'study.contracts.list', 'study.contracts.get',
  'study.packs.validate', 'study.packs.scaffold', 'study.packs.extract', 'study.notes.create', 'study.notes.update',
  'study.notes.archive', 'study.lists.update', 'study.lists.archive', 'study.catalogs.list', 'study.catalogs.add',
  'study.catalogs.remove', 'study.resources.remove', 'study.resources.tier', 'study.packs.import',
]

const EXPECTED_WRITE_CAPABILITY_IDS = [
  'study.resources.install', 'study.lists.save', 'study.layers.save', 'study.packs.scaffold', 'study.packs.extract',
  'study.notes.create', 'study.notes.update', 'study.notes.archive', 'study.lists.update', 'study.lists.archive',
  'study.catalogs.add', 'study.catalogs.remove', 'study.resources.remove', 'study.resources.tier', 'study.packs.import',
]

test('every Study operation is a study.<noun>.<verb> capability with a description for agents', () => {
  assert.equal(registry.app, 'study')
  assert.deepEqual(registry.capabilities.map((cap) => cap.id), EXPECTED_CAPABILITY_IDS)
  for (const cap of registry.capabilities) {
    assert.match(cap.id, /^study\.[a-z0-9]+\.[a-z0-9]+$/)
    assert.ok(cap.description.length > 20 && cap.description.length <= 600, cap.id)
  }
  assert.deepEqual(registry.capabilities.filter((cap) => cap.kind === 'write').map((cap) => cap.id), EXPECTED_WRITE_CAPABILITY_IDS)
})

test('the MCP tools are the capabilities: names with underscores, read-only reads, guarded destructive removals', () => {
  const tools = registry.capabilities.map(capabilityTool)
  const expectedWriteTools = EXPECTED_WRITE_CAPABILITY_IDS.map((id) => id.replaceAll('.', '_'))
  assert.ok(tools.every((tool) => /^study_[a-z0-9]+_[a-z0-9]+$/.test(tool.name)))
  assert.deepEqual(tools.filter((tool) => !tool.annotations.readOnlyHint).map((tool) => tool.name), expectedWriteTools)
  // Notes and lists only archive (never hard-delete); only explicit catalog/resource removal carries destructiveHint.
  assert.deepEqual(
    tools.filter((tool) => tool.annotations.destructiveHint).map((tool) => tool.name),
    ['study_catalogs_remove', 'study_resources_remove'],
  )
  // Every write takes dryRun and idempotencyKey (contracts/surfaces.md, Data rules).
  for (const name of expectedWriteTools) {
    const properties = tools.find((tool) => tool.name === name).inputSchema.properties
    assert.ok(properties.dryRun && properties.idempotencyKey, name)
  }
})

test('inputs are checked before Study is asked: unknown fields, bad ids, page sizes, control characters', async () => {
  const code = async (id, input) => {
    try {
      await registry.invoke(id, input, { origin: 'cli' })
      return 'ran'
    } catch (error) {
      return `${error.code}${error.field ? `:${error.field}` : ''}`
    }
  }
  assert.equal(await code('study.lists.get', {}), 'invalid_input:id')
  assert.equal(await code('study.lists.get', { id: 'note', method: 'DELETE' }), 'invalid_input:method')
  assert.equal(await code('study.lists.get', { id: 'note', limit: 0 }), 'invalid_input:limit')
  assert.equal(await code('study.mentions.list', { id: 'a\nprocess.exit()' }), 'invalid_input:id')
  assert.equal(await code('study.mentions.list', { id: 'a', url: 'file:///etc/passwd' }), 'invalid_input:url')
  assert.equal(await code('study.passages.get', { corpus: 'bible', editions: [], address: 'Gen.1.1' }), 'invalid_input:editions')
  // The capture tools are withdrawn until the atlas and connections views mark when they are ready.
  assert.equal(await code('study.maps.capture', {}), 'unknown_capability')
  assert.equal(await code('study.notes.delete', {}), 'unknown_capability')
  // A good input needs the Study server, which this registry does not have.
  assert.equal(await code('study.notes.list', {}), 'unavailable')
})

test('misspelled names produce suggestions without rewriting source identity', () => {
  const aquila = { id: 'bible:tipnr:Aquila@Act.18.2-2Ti', label: 'Aquila', anchor: 'Acts 18:2' }
  for (const query of ['Aquilo', 'Aquilos']) assert.deepEqual(spellingSuggestions([aquila], query).map(({ distance, ...entity }) => entity), [aquila])
  assert.deepEqual(spellingSuggestions([aquila], 'Apollos'), [])
  assert.deepEqual(spellingSuggestions([aquila], 'a'), [])
})
