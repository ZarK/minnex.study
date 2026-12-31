// Tests for scripts/data/build-work-names.mjs (direct OpenAI-compatible HTTP, bounded concurrency,
// saga fallback settings) and scripts/data/build-work-names-batch.mjs (prioritized queue selection,
// Bible exclusion, multi-GPU sharding, resumable v3 pack skipping, auto-fetch & batch-status.json).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  FALLBACK_WORK_SETTINGS,
  mapWithConcurrency,
  normalizeOpenAiChatUrl,
  openAiChatRequest,
  resolveWorkSetting,
} from '../scripts/data/build-work-names.mjs'
import {
  applyShard,
  buildChildArgs,
  isExistingValidV3Pack,
  parseShard,
  readFailedWorkIdsFromStatusFiles,
  runBatch,
  selectBatchWorks,
  statusFilePath,
} from '../scripts/data/build-work-names-batch.mjs'
import { NAME_PACK_BUILDER_V3, NAME_PACK_FORMAT_V2, NAME_PACK_FORMAT_V3, validatePack } from '../server/corpus/work-names.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const batchScript = join(root, 'scripts', 'data', 'build-work-names-batch.mjs')

function makeValidV3Pack(workId, overrides = {}) {
  return {
    format: NAME_PACK_FORMAT_V3,
    workId,
    editionId: `${workId}-edition`,
    builder: NAME_PACK_BUILDER_V3,
    model: { id: 'gemma-4-26b-a4b-it', via: 'Direct OpenAI-compatible HTTP' },
    data: [],
    builtAt: '2026-12-26',
    setting: { startYear: -1200, endYear: -1190 },
    paratextExcluded: true,
    counts: { people: 1, places: 1, events: 0, groups: 0, identified: 0, located: 0, relations: 1 },
    quality: {
      method: 'An independent reading of three chapters by gemma-4-26b-a4b-it via Direct OpenAI-compatible HTTP.',
      chapters: ['c1', 'c2', 'c3'],
      reference: { names: 4, recurring: 2 },
      coverage: 1,
      correctness: 1,
      checkedEntries: 2,
    },
    people: [
      { key: 'achilles', label: 'Achilles', matchNames: ['Achilles'], units: ['c1/1'], kind: 'person', confidence: 'none', rule: 'named in the text' },
    ],
    places: [
      { key: 'troy', label: 'Troy', matchNames: ['Troy'], units: ['c1/1'], kind: 'place', spatialRole: 'site', confidence: 'none', rule: 'named in the text' },
    ],
    events: [],
    groups: [],
    relations: [
      { person: 'achilles', place: 'troy', unit: 'c1/1', sentence: 0, role: 'located-at', confidence: 'high', start: 0, end: 20 },
    ],
    removed: [],
    ...overrides,
  }
}

async function withMockServer(handler, run) {
  const server = http.createServer(handler)
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  try {
    return await run(baseUrl)
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
  }
}

test('openAiChatRequest normalizes URLs, sends reasoning_effort, retries transient 503, and fails fast on 400', async () => {
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/v1/chat/completions')
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/v1/chat/completions')
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1/chat/completions')
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080/v1/'), 'http://127.0.0.1:8080/v1/chat/completions')
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080/v1/chat/completions'), 'http://127.0.0.1:8080/v1/chat/completions')
  assert.equal(normalizeOpenAiChatUrl('http://127.0.0.1:8080/custom/v1/chat/completions/'), 'http://127.0.0.1:8080/custom/v1/chat/completions')

  const seenRequests = []
  let mode = 'ok'
  let transientFailuresRemaining = 0

  await withMockServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      seenRequests.push({ url: req.url, method: req.method, body })
      if (mode === 'transient-503' && transientFailuresRemaining > 0) {
        transientFailuresRemaining -= 1
        res.writeHead(503, { 'content-type': 'text/plain' })
        res.end('backend warming up')
        return
      }
      if (mode === 'always-503') {
        res.writeHead(503, { 'content-type': 'text/plain' })
        res.end('still unavailable')
        return
      }
      if (mode === 'bad-400') {
        res.writeHead(400, { 'content-type': 'text/plain' })
        res.end('invalid model parameter')
        return
      }
      if (mode === 'slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ choices: [{ message: { content: 'too late' } }] }))
          }
        }, 250)
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '{"names":[]}' } }] }))
    })
  }, async (baseUrl) => {
    const fastSleep = async () => {}

    // 1. Bare host, /v1, and full /v1/chat/completions all normalize to /v1/chat/completions.
    for (const candidateUrl of [baseUrl, `${baseUrl}/v1`, `${baseUrl}/v1/chat/completions`]) {
      const reply = await openAiChatRequest(candidateUrl, {
        model: 'gemma-4-26b-a4b-it',
        messages: [{ role: 'user', content: 'Hello' }],
        maxTokens: 256,
        effort: 'low',
        sleepImpl: fastSleep,
      })
      assert.equal(reply, '{"names":[]}')
    }
    assert.equal(seenRequests.length, 3)
    for (const req of seenRequests) {
      assert.equal(req.url, '/v1/chat/completions')
      assert.equal(req.method, 'POST')
      assert.deepEqual(req.body, {
        model: 'gemma-4-26b-a4b-it',
        messages: [{ role: 'user', content: 'Hello' }],
        temperature: 0,
        max_tokens: 256,
        reasoning_effort: 'low',
      })
    }

    // 2. Omitting effort (empty string/null) omits reasoning_effort from payload; default sends 'none'.
    seenRequests.length = 0
    await openAiChatRequest(baseUrl, {
      model: 'm1',
      messages: [{ role: 'user', content: 'A' }],
      maxTokens: 100,
      sleepImpl: fastSleep,
    })
    assert.equal(seenRequests[0].body.reasoning_effort, 'none')
    await openAiChatRequest(baseUrl, {
      model: 'm1',
      messages: [{ role: 'user', content: 'B' }],
      maxTokens: 100,
      effort: '',
      sleepImpl: fastSleep,
    })
    assert.equal('reasoning_effort' in seenRequests[1].body, false)

    // 3. Transient 503 retries with backoff and succeeds.
    seenRequests.length = 0
    const recordedDelays = []
    mode = 'transient-503'
    transientFailuresRemaining = 2
    const recovered = await openAiChatRequest(`${baseUrl}/v1`, {
      model: 'gemma-4-26b-a4b-it',
      messages: [{ role: 'user', content: 'Retry me' }],
      maxTokens: 128,
      maxRetries: 4,
      retryDelaysMs: [10, 20, 30, 40],
      sleepImpl: async (ms) => { recordedDelays.push(ms) },
    })
    assert.equal(recovered, '{"names":[]}')
    assert.equal(seenRequests.length, 3, '2 transient 503s followed by 200 OK')
    assert.deepEqual(recordedDelays, [10, 20])

    // 4. Exhausted 503 retries throws error.
    seenRequests.length = 0
    mode = 'always-503'
    await assert.rejects(
      () => openAiChatRequest(baseUrl, {
        model: 'm1',
        messages: [{ role: 'user', content: 'Fail' }],
        maxTokens: 64,
        maxRetries: 2,
        retryDelaysMs: [5, 10],
        sleepImpl: fastSleep,
      }),
      /OpenAI chat answered 503/u,
    )
    assert.equal(seenRequests.length, 3, 'initial attempt + 2 retries')

    // 5. Non-retryable 400 fails immediately on attempt 1 without retrying.
    seenRequests.length = 0
    mode = 'bad-400'
    await assert.rejects(
      () => openAiChatRequest(baseUrl, {
        model: 'bad-model',
        messages: [{ role: 'user', content: 'Fail 400' }],
        maxTokens: 64,
        maxRetries: 4,
        sleepImpl: fastSleep,
      }),
      /OpenAI chat answered 400/u,
    )
    assert.equal(seenRequests.length, 1, '400 Bad Request must not retry')

    // 6. AbortController timeout aborts slow responses cleanly.
    seenRequests.length = 0
    mode = 'slow'
    await assert.rejects(
      () => openAiChatRequest(baseUrl, {
        model: 'm1',
        messages: [{ role: 'user', content: 'Slow' }],
        maxTokens: 64,
        timeoutMs: 40,
        maxRetries: 0,
        sleepImpl: fastSleep,
      }),
      /timed out|abort/iu,
    )
  })
})

test('mapWithConcurrency preserves exact input order and enforces concurrency cap', async () => {
  const inputs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  let inFlight = 0
  let maxInFlight = 0

  const outputs = await mapWithConcurrency(inputs, 3, async (value, index) => {
    inFlight += 1
    if (inFlight > maxInFlight) maxInFlight = inFlight
    // Earlier items deliberately take longer so completion order differs from input order.
    const delayMs = ((inputs.length - value) % 4) * 8 + 4
    await new Promise((done) => setTimeout(done, delayMs))
    inFlight -= 1
    return `${index}:${value * 10}`
  })

  assert.deepEqual(outputs, inputs.map((v, i) => `${i}:${v * 10}`), 'output order must exactly match input order')
  assert.equal(inFlight, 0)
  assert.ok(maxInFlight <= 3, `expected maxInFlight <= 3, got ${maxInFlight}`)
  assert.ok(maxInFlight >= 2, `expected real parallelism (>1 in flight), got ${maxInFlight}`)

  assert.deepEqual(await mapWithConcurrency([], 4, async () => 1), [])
})

test('resolveWorkSetting handles the 3 sagas without catalog shelf and validates explicit --setting', () => {
  for (const sagaId of ['volsunga-saga', 'heimskringla', 'orkneyinga-saga']) {
    assert.ok(FALLBACK_WORK_SETTINGS[sagaId], `fallback setting must exist for ${sagaId}`)
    const resolved = resolveWorkSetting(sagaId, { catalogEntry: null })
    assert.ok(Number.isInteger(resolved.setting.startYear))
    assert.ok(Number.isInteger(resolved.setting.endYear))
    assert.ok(resolved.setting.startYear <= resolved.setting.endYear)
    assert.ok(resolved.settingPlace)
  }

  const overridden = resolveWorkSetting('orkneyinga-saga', { catalogEntry: null, settingOption: '900:1150' })
  assert.deepEqual(overridden.setting, { startYear: 900, endYear: 1150 })

  const bce = resolveWorkSetting('an-egyptian-princess', { catalogEntry: null, settingOption: '-527:-524' })
  assert.deepEqual(bce.setting, { startYear: -527, endYear: -524 })

  assert.throws(() => resolveWorkSetting('unknown-book', { catalogEntry: null }), /has no shelf setting/u)
  assert.throws(() => resolveWorkSetting('orkneyinga-saga', { catalogEntry: null, settingOption: '1200:900' }), /Invalid --setting/u)
})

test('batch selection supports no-en-missing, missing, all-books in exact NO/EN oldest-first order, excludes Bibles, and shards cleanly', () => {
  const realMissing = selectBatchWorks({ group: 'missing' })
  const allBooks = selectBatchWorks({ group: 'all-books' })
  const reviewedPackCount = readdirSync(join(root, 'reviewed-sources', 'work-names'))
    .filter((file) => file.endsWith('.names.json'))
    .length
  assert.ok(reviewedPackCount >= 60, `expected >= 60 reviewed packs on disk, got ${reviewedPackCount}`)
  assert.equal(allBooks.length - realMissing.length, reviewedPackCount, `exact ${reviewedPackCount} reviewed packs accounted for`)

  // Evaluate no-en-missing / missing selection against an empty reviewed directory so full-catalog milestones
  // remain deterministic even after all 254 catalog works have reviewed packs committed on disk.
  const emptyReviewedDir = mkdtempSync(join(tmpdir(), 'batch-empty-reviewed-'))
  try {
    const noEnMissing = selectBatchWorks({ group: 'no-en-missing', reviewedDir: emptyReviewedDir })
    const missing = selectBatchWorks({ group: 'missing', reviewedDir: emptyReviewedDir })

    assert.ok(noEnMissing.length > 100, `expected >100 NO/EN books, got ${noEnMissing.length}`)
    assert.ok(missing.length > noEnMissing.length, 'missing includes other-language works too')
    assert.equal(missing.length, allBooks.length)

    // Every no-en-missing work is tier 0 and has no reviewed pack.
    assert.ok(noEnMissing.every((item) => item.tier === 0 && !item.hasReviewedPack))
    // missing starts with the exact no-en-missing sequence, followed by tier 1 works oldest-first.
    assert.deepEqual(
      missing.slice(0, noEnMissing.length).map((item) => item.workId),
      noEnMissing.map((item) => item.workId),
    )
    assert.ok(missing.slice(noEnMissing.length).every((item) => item.tier === 1 && !item.hasReviewedPack))

    // Verify Bibles and non-chaptered-prose corpora are excluded from every group.
    const allIds = new Set(allBooks.map((item) => item.workId))
    for (const excludedId of ['web-updated', 'american-standard', 'ebible-eng-kjv', 'ebible-noblb', 'odyssey-editions', 'edda-editions']) {
      assert.equal(allIds.has(excludedId), false, `${excludedId} must be excluded from chaptered-prose batches`)
    }
    assert.equal(allBooks.some((item) => item.resourceId.startsWith('ebible-')), false)

    // Verify exact NO/EN oldest-first ordering milestones.
    const noEnIds = noEnMissing.map((item) => item.workId)
    assert.equal(noEnIds[0], 'apollonius-argonautica')
    assert.equal(noEnIds[1], 'uarda')
    assert.equal(noEnIds[2], 'iliad')
    const milestones = ['apollonius-argonautica', 'uarda', 'iliad', 'aeneid', 'herodotus-histories', 'kransen']
    const positions = milestones.map((id) => noEnIds.indexOf(id))
    for (let i = 0; i < milestones.length; i += 1) {
      assert.ok(positions[i] >= 0, `${milestones[i]} must appear in no-en-missing`)
      if (i > 0) assert.ok(positions[i - 1] < positions[i], `${milestones[i - 1]} must precede ${milestones[i]}`)
    }

    // Verify the 3 sagas without catalog shelf have finite fallback years and appear in no-en-missing.
    for (const sagaId of ['volsunga-saga', 'heimskringla', 'orkneyinga-saga']) {
      const entry = noEnMissing.find((item) => item.workId === sagaId)
      assert.ok(entry, `${sagaId} must be present in no-en-missing`)
      assert.ok(Number.isInteger(entry.startYear) && Number.isInteger(entry.endYear))
    }

    // Verify --shard 1/2 + 2/2 exact disjoint partition.
    const shard1 = selectBatchWorks({ group: 'no-en-missing', shard: '1/2', reviewedDir: emptyReviewedDir })
    const shard2 = selectBatchWorks({ group: 'no-en-missing', shard: '2/2', reviewedDir: emptyReviewedDir })
    assert.equal(shard1.length + shard2.length, noEnMissing.length)
    const overlap = shard1.filter((a) => shard2.some((b) => b.workId === a.workId))
    assert.equal(overlap.length, 0, 'shards must be completely disjoint')
    const merged = new Set([...shard1, ...shard2].map((item) => item.workId))
    assert.deepEqual([...merged].sort(), [...noEnIds].sort())
    // Interleaved check: item 0 -> shard 1/2, item 1 -> shard 2/2, item 2 -> shard 1/2.
    assert.equal(shard1[0].workId, noEnIds[0])
    assert.equal(shard2[0].workId, noEnIds[1])
    assert.equal(shard1[1].workId, noEnIds[2])

    assert.deepEqual(parseShard('2/4'), { index: 2, total: 4, spec: '2/4' })
    assert.throws(() => parseShard('0/2'), /Invalid --shard/u)
    assert.throws(() => parseShard('3/2'), /Invalid --shard/u)
    assert.equal(applyShard(noEnMissing, '1/3').length + applyShard(noEnMissing, '2/3').length + applyShard(noEnMissing, '3/3').length, noEnMissing.length)
  } finally {
    rmSync(emptyReviewedDir, { recursive: true, force: true })
  }
})

test('runBatch skips existing valid v3 packs in milliseconds, rebuilds v2/invalid or with --force, calls auto-fetch, and writes batch-status.json', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'build-work-names-batch-test-'))
  try {
    const outDir = join(tmp, 'out')
    const cacheDir = join(tmp, 'cache')
    const packsDir = join(tmp, 'packs')
    const storeDir = join(tmp, 'store')
    const queue = selectBatchWorks({ workIds: ['apollonius-argonautica', 'uarda', 'iliad', 'orkneyinga-saga'] })
    assert.deepEqual(queue.map((q) => q.workId), ['apollonius-argonautica', 'uarda', 'iliad', 'orkneyinga-saga'])

    // Seed outDir with:
    // - apollonius-argonautica: valid minnex.work-names/3 pack (MUST skip!)
    // - uarda: legacy v2 pack (MUST NOT skip -> rebuild!)
    // - iliad: missing (MUST build!)
    // - orkneyinga-saga: corrupt JSON (MUST NOT skip -> rebuild!)
    const validApollonius = makeValidV3Pack('apollonius-argonautica')
    assert.deepEqual(validatePack(validApollonius), [])
    const v2Uarda = makeValidV3Pack('uarda', { format: NAME_PACK_FORMAT_V2 })

    writeFileSync(join(tmp, 'dummy'), '')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'apollonius-argonautica.names.json'), `${JSON.stringify(validApollonius, null, 1)}\n`)
    writeFileSync(join(outDir, 'uarda.names.json'), `${JSON.stringify(v2Uarda, null, 1)}\n`)
    writeFileSync(join(outDir, 'orkneyinga-saga.names.json'), '{not valid json')

    assert.equal(isExistingValidV3Pack(join(outDir, 'apollonius-argonautica.names.json'), 'apollonius-argonautica').valid, true)
    assert.equal(isExistingValidV3Pack(join(outDir, 'uarda.names.json'), 'uarda').valid, false)
    assert.equal(isExistingValidV3Pack(join(outDir, 'orkneyinga-saga.names.json'), 'orkneyinga-saga').valid, false)

    const fetchedWorks = []
    const spawnedWorks = []
    const status = await runBatch(queue, {
      group: 'no-en-missing',
      shard: '1/2',
      packsDir,
      outDir,
      cacheDir,
      storeDir,
      autoFetch: true,
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      concurrency: 4,
      batchSize: 16,
      noWikidata: true,
      continueOnError: true,
      log: () => {},
      logError: () => {},
      fetchWork: async (workId, opts) => {
        fetchedWorks.push({ workId, opts })
        return { workId, status: 'fetched', editionId: `${workId}-ed` }
      },
      spawnWork: async (childArgs, { item }) => {
        spawnedWorks.push({ workId: item.workId, childArgs })
        if (item.workId === 'iliad') {
          return { ok: false, exitCode: 1, error: 'below thresholds' }
        }
        const built = makeValidV3Pack(item.workId)
        writeFileSync(join(outDir, `${item.workId}.names.json`), `${JSON.stringify(built, null, 1)}\n`)
        return { ok: true, exitCode: 0 }
      },
    })

    // apollonius-argonautica was skipped without fetching or spawning!
    assert.deepEqual(fetchedWorks.map((f) => f.workId), ['uarda', 'iliad', 'orkneyinga-saga'])
    assert.deepEqual(spawnedWorks.map((s) => s.workId), ['uarda', 'iliad', 'orkneyinga-saga'])
    assert.equal(fetchedWorks[0].opts.packsDir, packsDir)
    assert.equal(fetchedWorks[0].opts.storeDir, storeDir)

    // Verify saga child args include explicit fallback --setting and --no-wikidata.
    const sagaSpawn = spawnedWorks.find((s) => s.workId === 'orkneyinga-saga')
    assert.ok(sagaSpawn.childArgs.includes('--setting'))
    assert.ok(sagaSpawn.childArgs.includes('875:1200'))
    assert.ok(sagaSpawn.childArgs.includes('--no-wikidata'))
    assert.ok(sagaSpawn.childArgs.includes('--concurrency'))
    assert.ok(sagaSpawn.childArgs.includes('4'))

    // Verify shard-specific status file was written cleanly without overwriting batch-status.json.
    assert.equal(status.state, 'completed-with-errors')
    assert.deepEqual(status.counts, { built: 2, skipped: 1, failed: 1, remaining: 0 })
    assert.equal(existsSync(join(cacheDir, 'batch-status.json')), false, 'sharded run must not clobber shared batch-status.json')
    assert.equal(existsSync(join(cacheDir, 'batch-status-shard-1of2.json')), true)
    const saved = JSON.parse(readFileSync(join(cacheDir, 'batch-status-shard-1of2.json'), 'utf8'))
    assert.deepEqual(saved.works.map((w) => [w.workId, w.status]), [
      ['apollonius-argonautica', 'skipped-existing'],
      ['uarda', 'built'],
      ['iliad', 'failed'],
      ['orkneyinga-saga', 'built'],
    ])

    // Second run without --force or --shard skips all 3 valid packs, retries failed iliad, and writes batch-status.json!
    spawnedWorks.length = 0
    const rerun = await runBatch(queue, {
      packsDir,
      outDir,
      cacheDir,
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      log: () => {},
      logError: () => {},
      spawnWork: async (_args, { item }) => {
        spawnedWorks.push(item.workId)
        writeFileSync(join(outDir, `${item.workId}.names.json`), `${JSON.stringify(makeValidV3Pack(item.workId), null, 1)}\n`)
        return { ok: true, exitCode: 0 }
      },
    })
    assert.deepEqual(spawnedWorks, ['iliad'])
    assert.equal(rerun.state, 'completed')
    assert.deepEqual(rerun.counts, { built: 1, skipped: 3, failed: 0, remaining: 0 })
    assert.equal(existsSync(join(cacheDir, 'batch-status.json')), true, 'non-sharded run writes batch-status.json')

    // --force rebuilds even valid v3 packs.
    spawnedWorks.length = 0
    const forced = await runBatch(queue.slice(0, 2), {
      force: true,
      packsDir,
      outDir,
      cacheDir,
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      log: () => {},
      logError: () => {},
      spawnWork: async (_args, { item }) => {
        spawnedWorks.push(item.workId)
        return { ok: true, exitCode: 0 }
      },
    })
    assert.deepEqual(spawnedWorks, ['apollonius-argonautica', 'uarda'])
    assert.equal(forced.counts.built, 2)
    assert.equal(forced.counts.skipped, 0)

    // CLI --dry-run accurately annotates [skip: valid v3] on outDir.
    const dryOut = execFileSync(
      process.execPath,
      [batchScript, '--work', 'apollonius-argonautica,aeneid', '--dry-run', '--out', outDir],
      { encoding: 'utf8' },
    )
    assert.match(dryOut, /apollonius-argonautica \[skip: valid v3\]/u)
    assert.match(dryOut, /aeneid \[build\]/u)
    assert.match(dryOut, /wouldBuild=1, wouldSkip=1/u)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('CLI --list-order --group all-books --limit 25 prints prioritized NO/EN queue cleanly', () => {
  const out = execFileSync(
    process.execPath,
    [batchScript, '--list-order', '--group', 'all-books', '--limit', '25'],
    { encoding: 'utf8' },
  )
  assert.match(out, /1\. \[NO\/EN\] eng\s+1301 BCE–1291 BCE\s+apollonius-argonautica/u)
  assert.match(out, /2\. \[NO\/EN\] eng\s+1280 BCE–1280 BCE\s+uarda/u)
  assert.match(out, /3\. \[NO\/EN\] eng\s+1201 BCE–1191 BCE\s+iliad/u)
  assert.match(out, /\d+\. \[NO\/EN\] eng\s+1185 BCE–1176 BCE\s+aeneid/u)
  assert.match(out, /\d+\. \[NO\/EN\] eng\s+561 BCE–479 BCE\s+herodotus-histories/u)

  // buildChildArgs omits --apps and --check-model when not supplied.
  const args = buildChildArgs('iliad', {
    packsDir: '/tmp/p',
    outDir: '/tmp/o',
    cacheDir: '/tmp/c',
    url: 'http://127.0.0.1:8080/v1',
    model: 'gemma-4-26b-a4b-it',
    concurrency: 4,
    batchSize: 16,
  })
  assert.equal(args.includes('--apps'), false)
  assert.equal(args.includes('--check-model'), false)
  assert.equal(args.includes('--wikidata-cache'), false)
  assert.ok(args.includes('--out'))

  const argsWithWikidata = buildChildArgs('iliad', {
    packsDir: '/tmp/p',
    outDir: '/tmp/o',
    cacheDir: '/tmp/c',
    wikidataCache: '/tmp/shared-wikidata.jsonl',
    url: 'http://127.0.0.1:8080/v1',
    model: 'gemma-4-26b-a4b-it',
  })
  const wdIdx = argsWithWikidata.indexOf('--wikidata-cache')
  assert.ok(wdIdx >= 0, 'buildChildArgs forwards --wikidata-cache when provided')
  assert.equal(argsWithWikidata[wdIdx + 1], '/tmp/shared-wikidata.jsonl')
})

test('shard-specific status file naming (batch-status-shard-1of4.json), --wikidata-cache forwarding, and --skip-failed-status', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-shard-status-test-'))
  try {
    const outDir = join(tmp, 'out')
    const cacheDir = join(tmp, 'cache')
    const packsDir = join(tmp, 'packs')
    const sharedWd = join(cacheDir, 'wikidata-shared.jsonl')

    assert.equal(statusFilePath(cacheDir, null), join(cacheDir, 'batch-status.json'))
    assert.equal(statusFilePath(cacheDir, '1/4'), join(cacheDir, 'batch-status-shard-1of4.json'))
    assert.equal(statusFilePath(cacheDir, '4/4'), join(cacheDir, 'batch-status-shard-4of4.json'))

    const queue = selectBatchWorks({ workIds: ['apollonius-argonautica', 'uarda', 'iliad', 'aeneid'] })
    const shard1Queue = applyShard(queue, '1/4')
    const shard2Queue = applyShard(queue, '2/4')

    const seenChildArgs = []
    await runBatch(shard1Queue, {
      shard: '1/4',
      packsDir,
      outDir,
      cacheDir,
      wikidataCache: sharedWd,
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      log: () => {},
      logError: () => {},
      spawnWork: async (childArgs, { item }) => {
        seenChildArgs.push(childArgs)
        writeFileSync(join(outDir, `${item.workId}.names.json`), `${JSON.stringify(makeValidV3Pack(item.workId), null, 1)}\n`)
        return { ok: true, exitCode: 0 }
      },
    })
    await runBatch(shard2Queue, {
      shard: '2/4',
      packsDir,
      outDir,
      cacheDir,
      wikidataCache: sharedWd,
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      log: () => {},
      logError: () => {},
      spawnWork: async (childArgs, { item }) => {
        seenChildArgs.push(childArgs)
        return { ok: false, exitCode: 1, error: 'quality gate failed' }
      },
    })

    // Each shard writes its own isolated status file and never touches batch-status.json.
    const shard1StatusFile = join(cacheDir, 'batch-status-shard-1of4.json')
    const shard2StatusFile = join(cacheDir, 'batch-status-shard-2of4.json')
    assert.equal(existsSync(join(cacheDir, 'batch-status.json')), false)
    assert.equal(existsSync(shard1StatusFile), true)
    assert.equal(existsSync(shard2StatusFile), true)

    const shard1Status = JSON.parse(readFileSync(shard1StatusFile, 'utf8'))
    const shard2Status = JSON.parse(readFileSync(shard2StatusFile, 'utf8'))
    assert.equal(shard1Status.shard, '1/4')
    assert.equal(shard1Status.counts.built, 1)
    assert.equal(shard2Status.shard, '2/4')
    assert.equal(shard2Status.counts.failed, 1)

    // --wikidata-cache was forwarded to every spawned child.
    for (const args of seenChildArgs) {
      const idx = args.indexOf('--wikidata-cache')
      assert.ok(idx >= 0)
      assert.equal(args[idx + 1], sharedWd)
    }

    // --skip-failed-status skips works recorded as failed in prior status file(s).
    const priorFailed = readFailedWorkIdsFromStatusFiles([shard1StatusFile, shard2StatusFile])
    assert.deepEqual([...priorFailed], [shard2Queue[0].workId])

    const spawnedOnRetry = []
    const skippedRun = await runBatch(shard2Queue, {
      shard: '2/4',
      packsDir,
      outDir,
      cacheDir,
      skipFailedStatus: [shard2StatusFile],
      url: 'http://127.0.0.1:8080/v1',
      model: 'gemma-4-26b-a4b-it',
      log: () => {},
      logError: () => {},
      spawnWork: async (_args, { item }) => {
        spawnedOnRetry.push(item.workId)
        return { ok: true, exitCode: 0 }
      },
    })
    assert.deepEqual(spawnedOnRetry, [])
    assert.equal(skippedRun.counts.skipped, 1)
    assert.equal(skippedRun.works[0].status, 'skipped-prior-failure')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
