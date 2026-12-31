// A decision reply of the names builder that is empty or cannot be read is asked again with more room, each try
// kept under a key of its own. The model is a fake here: an empty first reply, a readable one with more room.

import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { LineCache, RETRY_ROOMS, readableThrough } from '../scripts/data/build-cache.mjs'
import { answerField } from '../scripts/data/memex-node-chat.mjs'
import { kindInReply, kindReplyIsRead } from '../server/corpus/name-reading.mjs'

const givenName = (reply) => answerField(reply, 'people', ['one', 'several'])
const cacheFile = () => join(mkdtempSync(join(tmpdir(), 'names-decisions-')), 'decisions.jsonl')
const keysIn = (file) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line).key)

test('an empty decision reply is asked again with more room, and the rebuild reads both tries from the cache', async () => {
  const file = cacheFile()
  const rooms = []
  const fake = async (room) => { rooms.push(room); return room === null ? '' : '{"people": "several"}' }
  const counts = { retried: 0, unreadable: 0 }
  const reply = await readableThrough(new LineCache(file), 'question about Jim', fake, givenName, { counts })
  assert.equal(givenName(reply), 'several')
  assert.deepEqual(rooms, [null, RETRY_ROOMS[0]])
  assert.deepEqual(counts, { retried: 1, unreadable: 0 })
  assert.deepEqual(keysIn(file), ['question about Jim', `question about Jim\nmore room: ${RETRY_ROOMS[0]}`])

  // A rebuild asks the model nothing: the empty reply and the readable try are both kept.
  const rebuilt = { retried: 0, unreadable: 0 }
  const again = await readableThrough(new LineCache(file), 'question about Jim', async () => assert.fail('the model was asked'), givenName, { counts: rebuilt })
  assert.equal(givenName(again), 'several')
  assert.deepEqual(rebuilt, { retried: 1, unreadable: 0 })
})

test('an empty reply a cache already holds does not answer the try with more room', async () => {
  const file = cacheFile()
  appendFileSync(file, `${JSON.stringify({ key: 'question about Jim', value: '' })}\n`)
  const rooms = []
  const reply = await readableThrough(new LineCache(file), 'question about Jim', async (room) => { rooms.push(room); return '{"people": "several"}' }, givenName)
  assert.equal(givenName(reply), 'several')
  assert.deepEqual(rooms, [RETRY_ROOMS[0]])
})

test('a readable first reply is asked once, and a reply never read stops after a fixed number of tries', async () => {
  const readableRooms = []
  const counts = { retried: 0, unreadable: 0 }
  await readableThrough(new LineCache(cacheFile()), 'q', async (room) => { readableRooms.push(room); return '{"people": "one"}' }, givenName, { counts })
  assert.deepEqual(readableRooms, [null])
  const rooms = []
  const reply = await readableThrough(new LineCache(cacheFile()), 'q', async (room) => { rooms.push(room); return '{"people": ' }, givenName, { counts })
  assert.equal(givenName(reply), null)
  assert.deepEqual(rooms, [null, ...RETRY_ROOMS])
  assert.deepEqual(counts, { retried: 1, unreadable: 1 })
})

test('a kind decision is read when each excerpt has its kind, even where they disagree, and not when it is empty', () => {
  const kinds = ['person', 'place', 'event', 'group', 'other']
  assert.equal(kindReplyIsRead('', kinds), false)
  assert.equal(kindReplyIsRead('{"kind": "pers', kinds), false)
  assert.equal(kindReplyIsRead('{"kind": "person", "full": "Jim Marston"}', kinds), true)
  const disagreeing = '[{"kind": "person"}, {"kind": "place"}, {"kind": "person"}]'
  assert.equal(kindInReply(disagreeing, kinds), null)
  assert.equal(kindReplyIsRead(disagreeing, kinds), true)
})

test('the names builder asks every decision through the asking again with more room', () => {
  const builder = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  assert.match(builder, /readableThrough\(decisions,/u)
  assert.equal(builder.match(/decisions\.through\(/gu), null)
  assert.match(builder, /decisionReplies/u)
})
