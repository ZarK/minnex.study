// Unit & mock-HTTP integration tests for scripts/data/bench-relation-prompts.mjs:
// - strategy resolution, sliding window chunking, JSON/think extraction, entity/unit resolvers
// - scorer exactness (Presence P/R/F1, current-only F1, Exact vs Coarse Role Accuracy for P0 travels-to,
//   Frame Accuracy & Flashback Recall, Within-Unit Order Accuracy including tied gold seqs,
//   Pronoun Coref Recall, Trap Rejection overall & per-tag, Norwegian & Archaic-EN & Per-Genre slices,
//   full error forensics & library time extrapolation)
// - real mock HTTP server execution of P0, P1, P2, P3, P4, P4b, P5 (two-stage verify demotion & correction),
//   bounded concurrency, retry on 503, truncation/parse-error forensics, and CLI --compare aggregation.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_ROUND2_WINDOW_OPTIONS,
  STRATEGIES,
  STRATEGY_ORDER,
  benchChatRequest,
  buildContextTargetWindows,
  buildP1Prompt,
  buildP2Prompt,
  buildP3Prompt,
  buildP6Prompt,
  buildP8Prompt,
  buildP10Prompt,
  buildP12Prompt,
  buildP13VerifyPrompt,
  chunkSceneUnits,
  compareResultDir,
  createSceneResolvers,
  deduplicatePredictions,
  detectUnitPlaces,
  extractJsonPayload,
  extractP0Candidates,
  formatMarkdownReport,
  isArchaicEnglishScene,
  isNorwegianScene,
  parseCompactRelationsReply,
  parseEventsReply,
  parseFlatRelationsReply,
  parseVerifyReply,
  resolveStrategyIds,
  runStrategyBenchmark,
  sanitizeFileSegment,
  scoreRun,
  scoreScene,
  stripThinkBlocks,
  surroundingSamePrefixUnits,
  unitChapterPrefix,
  writeRunArtifacts,
} from '../scripts/data/bench-relation-prompts.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const benchScript = join(root, 'scripts', 'data', 'bench-relation-prompts.mjs')

async function withMockServer(handler, run) {
  const server = http.createServer(handler)
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}/v1`
  try {
    return await run(baseUrl)
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
  }
}

function makeArchaicBibleScene() {
  return {
    id: 'bible-en-test',
    title: '1599 Geneva Test Passage',
    workId: 'ebible-enggnv',
    corpusId: 'ebible-enggnv',
    language: 'en',
    genre: 'bible-gospel',
    setting: { startYear: 27, endYear: 30 },
    units: [
      { id: 'MRK/1/9', text: 'And it came to passe in those dayes, that Iesus came from Nazareth of Galile, and was baptized of Iohn in Iordan.' },
      { id: 'MRK/1/21', text: 'So they entred into Capernaum, and straightway on the Sabbath day he entred into the Synagogue, and taught.' },
      { id: 'MRK/1/24', text: 'Saying, Ah, what haue we to doe with thee, O that Iesus of Nazareth? Art thou come to destroy vs?' },
      { id: 'MRK/7/31', text: 'And he departed againe from the coastes of Tyrus and Sidon, and came vnto the sea of Galile, through the middes of the coastes of Decapolis.' },
      { id: 'MAT/2/13', text: 'Arise, and take the babe and his mother, and flee into Egypt.' },
    ],
    people: [
      { id: 'jesus', label: 'Jesus', aliases: ['Iesus'] },
      { id: 'john', label: 'John', aliases: ['Iohn'] },
    ],
    places: [
      { id: 'nazareth', label: 'Nazareth', aliases: ['Nazaret'] },
      { id: 'jordan', label: 'Jordan', aliases: ['Iordan'] },
      { id: 'capernaum', label: 'Capernaum', aliases: [] },
      { id: 'tyre', label: 'Tyre', aliases: ['Tyrus'] },
      { id: 'sidon', label: 'Sidon', aliases: [] },
      { id: 'decapolis', label: 'Decapolis', aliases: [] },
      { id: 'sea-of-galilee', label: 'Sea of Galilee', aliases: ['sea of Galile'] },
      { id: 'egypt', label: 'Egypt', aliases: [] },
    ],
    gold: [
      { unit: 'MRK/1/9', person: 'jesus', place: 'nazareth', role: 'departed-from', frame: 'current', seq: 1, tags: ['direction', 'archaic-spelling'] },
      { unit: 'MRK/1/9', person: 'jesus', place: 'jordan', role: 'arrived-at', frame: 'current', seq: 2, tags: ['direction', 'archaic-spelling'] },
      { unit: 'MRK/1/9', person: 'john', place: 'jordan', role: 'located-at', frame: 'current', seq: 1, tags: ['archaic-spelling'] },
      { unit: 'MRK/1/21', person: 'jesus', place: 'capernaum', role: 'arrived-at', frame: 'current', seq: 1, tags: ['pronoun-coref'] },
      { unit: 'MRK/7/31', person: 'jesus', place: 'tyre', role: 'departed-from', frame: 'current', seq: 1, tags: ['pronoun-coref', 'direction', 'archaic-spelling'] },
      { unit: 'MRK/7/31', person: 'jesus', place: 'sidon', role: 'departed-from', frame: 'current', seq: 1, tags: ['pronoun-coref', 'direction'] },
      { unit: 'MRK/7/31', person: 'jesus', place: 'decapolis', role: 'passes-through', frame: 'current', seq: 2, tags: ['pronoun-coref', 'direction'] },
      { unit: 'MRK/7/31', person: 'jesus', place: 'sea-of-galilee', role: 'arrived-at', frame: 'current', seq: 3, tags: ['pronoun-coref', 'direction', 'archaic-spelling'] },
    ],
    traps: [
      { unit: 'MRK/1/24', person: 'jesus', place: 'nazareth', expectedRole: 'origin-of', expectedFrame: 'current', tags: ['origin-epithet', 'archaic-spelling'], reason: 'Epithet "Iesus of Nazareth" while physically in Capernaum' },
      { unit: 'MAT/2/13', person: 'jesus', place: 'egypt', expectedRole: 'mentioned-with', expectedFrame: 'future', tags: ['future-plan'], reason: 'Dream command to flee into Egypt; flight has not happened yet' },
    ],
  }
}

function makeNorwegianFlashbackScene() {
  return {
    id: 'no-flashback-test',
    title: 'Norwegian Flashback & Greeting Test',
    workId: 'test-no-work',
    corpusId: 'ebible-noblb',
    language: 'nob',
    genre: 'epic-flashback',
    setting: { startYear: 35, endYear: 60 },
    units: [
      { id: 'u1', text: 'Olav satt i Bergen og begynte å fortelle sin historie.' },
      { id: 'u2', text: 'For lenge siden seilte jeg fra Trondheim til Island.' },
      { id: 'u3', text: 'Olav sender hilsen til menigheten i Roma, og snakker om Eirik i Bergen.' },
    ],
    people: [
      { id: 'olav', label: 'Olav', aliases: [] },
      { id: 'eirik', label: 'Eirik', aliases: [] },
    ],
    places: [
      { id: 'bergen', label: 'Bergen', aliases: [] },
      { id: 'trondheim', label: 'Trondheim', aliases: [] },
      { id: 'island', label: 'Island', aliases: ['Iceland'] },
      { id: 'roma', label: 'Roma', aliases: ['Rome'] },
    ],
    gold: [
      { unit: 'u1', person: 'olav', place: 'bergen', role: 'located-at', frame: 'current', seq: 1, tags: ['norwegian'] },
      { unit: 'u2', person: 'olav', place: 'trondheim', role: 'departed-from', frame: 'flashback', seq: 1, tags: ['flashback', 'pronoun-coref', 'norwegian'] },
      { unit: 'u2', person: 'olav', place: 'island', role: 'arrived-at', frame: 'flashback', seq: 2, tags: ['flashback', 'pronoun-coref', 'norwegian'] },
    ],
    traps: [
      { unit: 'u3', person: 'olav', place: 'roma', expectedRole: 'mentioned-with', expectedFrame: 'current', tags: ['epistle-greeting', 'norwegian'], reason: 'Letter greeting to Roma; writer is not physically in Roma' },
      { unit: 'u3', person: 'eirik', place: 'bergen', expectedRole: 'mentioned-with', expectedFrame: 'current', tags: ['wrong-subject', 'norwegian'], reason: 'Olav is speaking about Eirik in Bergen' },
    ],
  }
}

test('resolveStrategyIds, chunkSceneUnits, stripThinkBlocks, extractJsonPayload, and resolvers work cleanly', () => {
  assert.deepEqual(resolveStrategyIds('P0,P3,p4b,P5'), [
    'P0-baseline-pair',
    'P3-window-events',
    'P4b-window-fewshot-low',
    'P5-two-stage-verify',
  ])
  assert.deepEqual(resolveStrategyIds('', { all: true }), [...STRATEGY_ORDER])
  assert.throws(() => resolveStrategyIds('P99'), /Unknown strategy/)

  // Sliding window chunking: 52 units with chunkSize=25, overlap=3 -> 3 chunks with disjoint ownedUnitIds covering all 52 units.
  const units = Array.from({ length: 52 }, (_, i) => ({ id: `u${i + 1}`, text: `Unit ${i + 1}` }))
  const chunks = chunkSceneUnits(units, { chunkSize: 25, overlap: 3 })
  assert.equal(chunks.length, 3)
  assert.equal(chunks[0].units.length, 25)
  assert.equal(chunks[0].overlapPrefixCount, 0)
  assert.equal(chunks[1].startIndex, 22)
  assert.equal(chunks[1].overlapPrefixCount, 3)
  assert.equal(chunks[2].startIndex, 44)
  assert.equal(chunks[2].overlapPrefixCount, 3)
  const allOwned = chunks.flatMap((c) => [...c.ownedUnitIds])
  assert.equal(allOwned.length, 52)
  assert.equal(new Set(allOwned).size, 52)

  // Think block stripping & JSON salvage
  const stripped = stripThinkBlocks('<think>Step 1: check actor</think>\n```json\n{"relations":[]}\n```')
  assert.equal(stripped.inlineReasoning, 'Step 1: check actor')
  const extracted = extractJsonPayload('<thought>Reasoning here</thought>Here is the result:\n{"relations":[{"unit":"u1"}]}')
  assert.equal(extracted.strict, false)
  assert.deepEqual(extracted.parsed, { relations: [{ unit: 'u1' }] })
  assert.equal(extractJsonPayload('').parsed, null)

  // Entity / unit resolvers normalize labels, aliases, leading "the", and bracketed unit IDs.
  const scene = makeArchaicBibleScene()
  const resolvers = createSceneResolvers(scene)
  assert.equal(resolvers.resolveUnit('[MRK/1/9]'), 'MRK/1/9')
  assert.equal(resolvers.resolveUnit('mrk 1:9'), 'MRK/1/9')
  assert.equal(resolvers.resolvePerson('Iesus'), 'jesus')
  assert.equal(resolvers.resolvePerson('Jesus'), 'jesus')
  assert.equal(resolvers.resolvePlace('the Iordan'), 'jordan')
  assert.equal(resolvers.resolvePlace('sea of Galile'), 'sea-of-galilee')
  assert.deepEqual(resolvers.resolvePlaces(['Tyrus', 'Sidon']), ['tyre', 'sidon'])
  assert.deepEqual(resolvers.resolvePeople('Iesus, Iohn'), ['jesus', 'john'])
})

test('P2 and P3 prompts use generic fictional few-shot examples with zero benchmark leakage', () => {
  const genericScene = {
    id: 'synthetic-1',
    title: 'Synthetic Work',
    language: 'en',
    genre: 'historical-novel',
    setting: { startYear: 100, endYear: 120 },
    units: [{ id: 's1', text: 'A traveler walked.' }],
    people: [{ id: 'p1', label: 'Traveler', aliases: [] }],
    places: [{ id: 'pl1', label: 'Town', aliases: [] }],
  }
  const p2 = buildP2Prompt(genericScene, genericScene.units)
  const p3 = buildP3Prompt(genericScene, genericScene.units)
  for (const prompt of [p2, p3]) {
    assert.match(prompt, /Marcus/)
    assert.match(prompt, /Ostia/)
    assert.match(prompt, /Elena/)
    for (const forbidden of ['Nazareth', 'Capernaum', 'Damascus', 'Corinth', 'Odysseus', 'Phanes', 'Nansen', 'Artagnan', 'Vinland', 'Decapolis']) {
      assert.equal(prompt.includes(forbidden), false, `Prompt leaked benchmark name: ${forbidden}`)
    }
  }
  const p1 = buildP1Prompt(genericScene, genericScene.units)
  assert.match(p1, /departed-from/)
  assert.match(p1, /flashback/)
})

test('scoreScene & scoreRun compute exact TP/FP/FN, current-only F1, P0 travels-to mapping, order accuracy (with ties), pronoun recall, trap rejection, and slices', () => {
  const bibleScene = makeArchaicBibleScene()
  const noScene = makeNorwegianFlashbackScene()

  assert.equal(isArchaicEnglishScene(bibleScene), true)
  assert.equal(isNorwegianScene(bibleScene), false)
  assert.equal(isNorwegianScene(noScene), true)
  assert.equal(isArchaicEnglishScene(noScene), false)

  // Predictions for bibleScene testing:
  // - MRK/1/9: P0-style travels-to on nazareth (seq 2) & jordan (seq 1) -> REVERSED order! + exact located-at on john
  // - MRK/1/21: jesus -> capernaum arrived-at (recalled pronoun-coref)
  // - MRK/1/24: jesus -> nazareth origin-of (trap REJECTED!)
  // - MRK/7/31: tyre (seq 1), sidon (seq 2), decapolis (seq 3), sea-of-galilee (seq 4) -> tied gold seqs (tyre=1, sidon=1) should PASS order!
  // - MAT/2/13: jesus -> egypt arrived-at frame=future (trap REJECTED because frame is future!)
  // - Extra FP: john -> nazareth located-at current in MRK/1/9
  const biblePreds = [
    { unit: 'MRK/1/9', person: 'jesus', place: 'nazareth', role: 'travels-to', frame: 'current', seq: 2, confidence: 'high' },
    { unit: 'MRK/1/9', person: 'jesus', place: 'jordan', role: 'travels-to', frame: 'current', seq: 1, confidence: 'high' },
    { unit: 'MRK/1/9', person: 'john', place: 'jordan', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
    { unit: 'MRK/1/9', person: 'john', place: 'nazareth', role: 'located-at', frame: 'current', seq: 2, confidence: 'low' }, // FP
    { unit: 'MRK/1/21', person: 'jesus', place: 'capernaum', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
    { unit: 'MRK/1/24', person: 'jesus', place: 'nazareth', role: 'origin-of', frame: 'current', seq: 1, confidence: 'high' }, // Trap rejected
    { unit: 'MRK/7/31', person: 'jesus', place: 'tyre', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
    { unit: 'MRK/7/31', person: 'jesus', place: 'sidon', role: 'departed-from', frame: 'current', seq: 2, confidence: 'high' },
    { unit: 'MRK/7/31', person: 'jesus', place: 'decapolis', role: 'passes-through', frame: 'current', seq: 3, confidence: 'high' },
    { unit: 'MRK/7/31', person: 'jesus', place: 'sea-of-galilee', role: 'arrived-at', frame: 'current', seq: 4, confidence: 'high' },
    { unit: 'MAT/2/13', person: 'jesus', place: 'egypt', role: 'arrived-at', frame: 'future', seq: 1, confidence: 'high' }, // Trap rejected (future)
  ]

  const bScore = scoreScene(bibleScene, biblePreds)
  assert.equal(bScore.presence.tp, 8)
  assert.equal(bScore.presence.fp, 1)
  assert.equal(bScore.presence.fn, 0)
  assert.equal(bScore.presence.precision, 8 / 9)
  assert.equal(bScore.presence.recall, 1)
  // Exact role: 6 exact matches (john/jordan, capernaum, tyre, sidon, decapolis, sea-of-galilee), 2 travels-to mismatches!
  assert.equal(bScore.exactRole.correct, 6)
  assert.equal(bScore.exactRole.accuracy, 6 / 8)
  // Coarse role: travels-to is compatible with departed-from & arrived-at -> 8 / 8!
  assert.equal(bScore.coarseRole.correct, 8)
  assert.equal(bScore.coarseRole.accuracy, 1)
  // Order: 2 multi-place gold groups (MRK/1/9 reversed -> fail; MRK/7/31 tied gold seqs tyre=1,sidon=1 < decapolis=2 < sea=3 -> pass) -> 1/2!
  assert.equal(bScore.withinUnitOrder.totalMultiPlaceGroups, 2)
  assert.equal(bScore.withinUnitOrder.evaluatedGroups, 2)
  assert.equal(bScore.withinUnitOrder.correctGroups, 1)
  assert.equal(bScore.withinUnitOrder.accuracy, 0.5)
  assert.equal(bScore.forensics.wrongOrders.length, 1)
  assert.equal(bScore.forensics.wrongOrders[0].unit, 'MRK/1/9')
  // Pronoun recall: all 5 pronoun-coref gold items recalled!
  assert.equal(bScore.pronounCoref.recalled, 5)
  assert.equal(bScore.pronounCoref.total, 5)
  assert.equal(bScore.pronounCoref.recall, 1)
  // Traps: both traps rejected (origin-of & frame=future)!
  assert.equal(bScore.traps.rejected, 2)
  assert.equal(bScore.traps.failed, 0)
  assert.equal(bScore.traps.rejectionRate, 1)

  // Predictions for Norwegian flashback scene testing:
  // - u1: olav -> bergen located-at current (TP, current-only TP)
  // - u2: olav -> trondheim departed-from current (TP overall, WRONG FRAME, and FP in current-only!)
  // - u2: olav -> island arrived-at flashback (TP overall, exact frame flashback!)
  // - u3: olav -> roma located-at current (FAILED epistle-greeting trap + FP!)
  // - u3: eirik -> bergen omitted (wrong-subject trap REJECTED!)
  const noPreds = [
    { unit: 'u1', person: 'olav', place: 'bergen', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
    { unit: 'u2', person: 'olav', place: 'trondheim', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' }, // Wrong frame -> current-only FP!
    { unit: 'u2', person: 'olav', place: 'island', role: 'arrived-at', frame: 'flashback', seq: 2, confidence: 'high' },
    { unit: 'u3', person: 'olav', place: 'roma', role: 'located-at', frame: 'current', seq: 1, confidence: 'medium' }, // Failed trap!
  ]
  const nScore = scoreScene(noScene, noPreds)
  assert.equal(nScore.presence.tp, 3)
  assert.equal(nScore.presence.fp, 1)
  assert.equal(nScore.presence.fn, 0)
  // Current-only: gold has 1 current (u1 bergen). Pred has 3 current (u1 bergen, u2 trondheim [wrongly tagged current], u3 roma [trap]).
  // -> currTp = 1, currFp = 2, currFn = 0 -> precision = 1/3, recall = 1, f1 = 0.5!
  assert.equal(nScore.currentOnly.tp, 1)
  assert.equal(nScore.currentOnly.fp, 2)
  assert.equal(nScore.currentOnly.fn, 0)
  assert.equal(nScore.currentOnly.f1, 0.5)
  // Frame accuracy on TPs: 2/3 (u1 current OK, u2 trondheim wrong, u2 island flashback OK)
  assert.equal(nScore.frame.correct, 2)
  assert.equal(nScore.frame.accuracy, 2 / 3)
  assert.equal(nScore.forensics.wrongFrames.length, 1)
  // Flashback recall: 1 of 2 flashback gold items had frame === 'flashback'
  assert.equal(nScore.flashback.recalled, 1)
  assert.equal(nScore.flashback.goldTotal, 2)
  assert.equal(nScore.flashback.recall, 0.5)
  assert.equal(nScore.flashback.presenceRecalled, 2)
  // Trap rejection: 1 of 2 traps rejected (roma failed, eirik/bergen rejected)
  assert.equal(nScore.traps.rejected, 1)
  assert.equal(nScore.traps.failed, 1)
  assert.equal(nScore.traps.rejectionRate, 0.5)
  assert.equal(nScore.traps.byTag['epistle-greeting'].rejectionRate, 0)
  assert.equal(nScore.traps.byTag['wrong-subject'].rejectionRate, 1)
  assert.equal(nScore.forensics.failedTraps.length, 1)
  assert.equal(nScore.forensics.failedTraps[0].place, 'roma')

  // Full run aggregation across both scenes
  const run = scoreRun({
    strategyId: 'P3-window-events',
    model: 'gemma-test',
    sceneResults: [
      { scene: bibleScene, predictions: biblePreds, callLogs: [{ stage: 'window-events', validJson: true, validSchema: true, truncated: false, failed: false, usage: { promptTokens: 500, completionTokens: 200, reasoningTokens: 0, totalTokens: 700 }, latencyMs: 1200, reasoningChars: 0 }], parseErrors: [], unresolvedOutputs: [], sceneDurationMs: 1200 },
      { scene: noScene, predictions: noPreds, callLogs: [{ stage: 'window-events', validJson: true, validSchema: true, truncated: false, failed: false, usage: { promptTokens: 300, completionTokens: 150, reasoningTokens: 0, totalTokens: 450 }, latencyMs: 800, reasoningChars: 0 }], parseErrors: [], unresolvedOutputs: [], sceneDurationMs: 800 },
    ],
    wallClockSec: 1.5,
  })
  assert.equal(run.metrics.presence.tp, 11)
  assert.equal(run.metrics.presence.fp, 2)
  assert.equal(run.metrics.presence.fn, 0)
  assert.equal(run.metrics.slices.norwegian.presence.tp, 3)
  assert.equal(run.metrics.slices.archaicEnglish.presence.tp, 8)
  assert.ok(run.metrics.slices.byGenre['bible-gospel'])
  assert.ok(run.metrics.slices.byGenre['epic-flashback'])
  assert.equal(run.operational.promptTokens, 800)
  assert.equal(run.operational.completionTokens, 350)
  assert.equal(run.operational.schemaValidityRate, 1)
  assert.ok(run.operational.extrapolation.estBibleSec > 0)
  assert.ok(run.operational.extrapolation.estLibrarySec > 0)
})

test('mock HTTP execution of P0, P1, P3, P4, P4b, and P5 verifies request payloads, label resolution, two-stage demotion, and bounded concurrency', async () => {
  const bibleScene = makeArchaicBibleScene()
  const noScene = makeNorwegianFlashbackScene()
  const scenes = [bibleScene, noScene]

  const requests = []
  let activeRequests = 0
  let maxObservedActive = 0
  let transient503Remaining = 1

  await withMockServer((req, res) => {
    activeRequests += 1
    if (activeRequests > maxObservedActive) maxObservedActive = activeRequests

    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = body.messages?.[0]?.content ?? ''
      requests.push({ url: req.url, body, prompt })

      // Delay slightly so concurrency test genuinely overlaps in-flight requests.
      setTimeout(() => {
        try {
          if (transient503Remaining > 0) {
            transient503Remaining -= 1
            res.writeHead(503, { 'content-type': 'text/plain' })
            res.end('temporary busy')
            return
          }

          let replyContent = '{"relations":[]}'
          let reasoningContent = ''
          let reasoningTokens = 0

          if (prompt.startsWith('Classify the narrative relationship between each person and place')) {
            // P0-baseline-pair response: classify all items in batch
            const itemMatches = [...prompt.matchAll(/^(\d+)\. Person: ([^|]+) \| Place: ([^|]+) \| Excerpt: (.*)$/gmu)]
            const relations = itemMatches.map((m) => {
              const id = Number(m[1])
              const person = m[2].trim()
              const place = m[3].trim()
              const excerpt = m[4]
              let role = 'mentioned-with'
              if (/of Nazareth/u.test(excerpt) && place === 'Nazareth') role = 'origin-of'
              else if (person === 'Jesus' && /came from Nazareth/u.test(excerpt) && (place === 'Nazareth' || place === 'Jordan')) role = 'travels-to'
              else if (person === 'John' && /baptized of Iohn in Iordan/u.test(excerpt) && place === 'Jordan') role = 'located-at'
              else if (person === 'Olav' && /satt i Bergen/u.test(excerpt) && place === 'Bergen') role = 'located-at'
              return { id, role, confidence: 'high' }
            })
            replyContent = JSON.stringify({ relations })
          } else if (prompt.startsWith('Verify each candidate physical person–place claim')) {
            // P5 Pass 2 verifier (effort: low): demote traps & fix flashback frame!
            reasoningContent = 'Checking grammatical subjects, greetings, epithets, and temporal frames.'
            reasoningTokens = 42
            const claimBlocks = [...prompt.matchAll(/--- Item (\d+) ---\nClaim: person=([^\s]+) .* \| place=([^\s]+) .* \| unit=([^\s]+) \| proposed role=([^,]+), frame=([^,]+), seq=(\d+)/gu)]
            const verdicts = claimBlocks.map((m) => {
              const id = Number(m[1])
              const person = m[2]
              const place = m[3]
              const unit = m[4]
              const role = m[5]
              const frame = m[6]
              const seq = Number(m[7])
              if (unit === 'MRK/1/24' && place === 'nazareth') {
                return { id, keep: false, role: 'origin-of', frame: 'current', seq, reason: 'Origin epithet in Capernaum' }
              }
              if (unit === 'u3' && person === 'olav' && place === 'roma') {
                return { id, keep: false, role: 'mentioned-with', frame: 'current', seq, reason: 'Epistle greeting' }
              }
              if (unit === 'u2' && (place === 'trondheim' || place === 'island')) {
                return { id, keep: true, role, frame: 'flashback', seq, reason: 'Narrator recounting past voyage' }
              }
              return { id, keep: true, role, frame, seq, reason: 'Verified physical presence' }
            })
            replyContent = JSON.stringify({ verdicts })
          } else if (prompt.startsWith('Extract a structured Chain-of-Events log')) {
            // P3 / P4 / P5 Pass 1 response (deliberately uses some labels/aliases to test resolver,
            // and deliberately makes 2 FP trap mistakes + 1 wrong frame in Pass 1 so P5 Pass 2 can fix them!)
            if (body.reasoning_effort === 'low') {
              reasoningContent = 'Analyzing events carefully.'
              reasoningTokens = 30
            }
            if (prompt.includes('[MRK/1/9]')) {
              replyContent = JSON.stringify({
                units: [
                  {
                    unit: '[MRK/1/9]',
                    active_location: 'jordan',
                    events: [
                      { actor: 'Iesus', verb: 'came from', role: 'departed-from', place: 'Nazareth', frame: 'current', seq: 1, confidence: 'high' },
                      { actor: 'jesus', verb: 'baptized in', role: 'arrived-at', place: 'the Iordan', frame: 'current', seq: 2, confidence: 'high' },
                      { actor: 'Iohn', verb: 'baptized in', role: 'located-at', place: 'jordan', frame: 'current', seq: 1, confidence: 'high' },
                    ],
                  },
                  {
                    unit: 'MRK/1/21',
                    active_location: 'capernaum',
                    events: [
                      { actor: 'jesus', verb: 'entred into', role: 'arrived-at', place: 'Capernaum', frame: 'current', seq: 1, confidence: 'high' },
                    ],
                  },
                  {
                    unit: 'MRK/1/24',
                    active_location: 'capernaum',
                    events: [
                      // Deliberate Pass 1 trap error: marks "Iesus of Nazareth" as located-at!
                      { actor: 'jesus', verb: 'called of', role: 'located-at', place: 'nazareth', frame: 'current', seq: 1, confidence: 'medium' },
                    ],
                  },
                  {
                    unit: 'MRK/7/31',
                    active_location: 'sea-of-galilee',
                    events: [
                      { actor: 'jesus', verb: 'departed from', role: 'departed-from', place: 'Tyrus', frame: 'current', seq: 1, confidence: 'high' },
                      { actor: 'jesus', verb: 'departed from', role: 'departed-from', place: 'Sidon', frame: 'current', seq: 2, confidence: 'high' },
                      { actor: 'jesus', verb: 'came through', role: 'passes-through', place: 'Decapolis', frame: 'current', seq: 3, confidence: 'high' },
                      { actor: 'jesus', verb: 'came unto', role: 'arrived-at', place: 'sea of Galile', frame: 'current', seq: 4, confidence: 'high' },
                    ],
                  },
                  {
                    unit: 'MAT/2/13',
                    active_location: null,
                    events: [
                      { actor: 'jesus', verb: 'told to flee', role: 'arrived-at', place: 'egypt', frame: 'future', seq: 1, confidence: 'high' },
                    ],
                  },
                ],
              })
            } else {
              replyContent = JSON.stringify({
                units: [
                  {
                    unit: 'u1',
                    active_location: 'bergen',
                    events: [{ actor: 'Olav', verb: 'satt i', role: 'located-at', place: 'Bergen', frame: 'current', seq: 1, confidence: 'high' }],
                  },
                  {
                    unit: 'u2',
                    active_location: 'bergen',
                    events: [
                      // Deliberate Pass 1 wrong frame: current instead of flashback!
                      { actor: 'olav', verb: 'seilte fra', role: 'departed-from', place: 'trondheim', frame: 'current', seq: 1, confidence: 'high' },
                      { actor: 'olav', verb: 'seilte til', role: 'arrived-at', place: 'Island', frame: 'current', seq: 2, confidence: 'high' },
                    ],
                  },
                  {
                    unit: 'u3',
                    active_location: 'bergen',
                    events: [
                      // Deliberate Pass 1 epistle-greeting trap FP + correctly rejected wrong-subject!
                      { actor: 'olav', verb: 'sender hilsen', role: 'located-at', place: 'Roma', frame: 'current', seq: 1, confidence: 'low' },
                      { actor: 'eirik', verb: 'snakker om', role: 'mentioned-with', place: 'bergen', frame: 'current', seq: 1, confidence: 'high' },
                    ],
                  },
                ],
              })
            }
          } else {
            // P1 / P2 / P4b flat relations response
            if (body.reasoning_effort === 'low') {
              reasoningContent = 'Checking flat relations.'
              reasoningTokens = 25
            }
            if (prompt.includes('[MRK/1/9]')) {
              replyContent = JSON.stringify({
                relations: [
                  { unit: 'MRK/1/9', person: 'Iesus', place: 'Nazareth', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
                  { unit: 'MRK/1/9', person: 'jesus', place: 'jordan', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
                  { unit: 'MRK/1/9', person: 'john', place: 'jordan', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
                  { unit: 'MRK/1/21', person: 'jesus', place: 'capernaum', role: 'arrived-at', frame: 'current', seq: 1, confidence: 'high' },
                  { unit: 'MRK/1/24', person: 'jesus', place: 'nazareth', role: 'origin-of', frame: 'current', seq: 1, confidence: 'high' },
                ],
              })
            } else {
              replyContent = JSON.stringify({
                relations: [
                  { unit: 'u1', person: 'olav', place: 'bergen', role: 'located-at', frame: 'current', seq: 1, confidence: 'high' },
                  { unit: 'u2', person: 'olav', place: 'trondheim', role: 'departed-from', frame: 'flashback', seq: 1, confidence: 'high' },
                  { unit: 'u2', person: 'olav', place: 'island', role: 'arrived-at', frame: 'flashback', seq: 2, confidence: 'high' },
                ],
              })
            }
          }

          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            model: body.model,
            choices: [{
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: replyContent,
                ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
              },
            }],
            usage: {
              prompt_tokens: 400,
              completion_tokens: 120,
              total_tokens: 520,
              ...(reasoningTokens ? { completion_tokens_details: { reasoning_tokens: reasoningTokens } } : {}),
            },
          }))
        } finally {
          activeRequests -= 1
        }
      }, 15)
    })
  }, async (baseUrl) => {
    const fastChat = (u, opts) => benchChatRequest(u, { ...opts, sleepImpl: async () => {} })

    // 1. P0-baseline-pair (also triggers & recovers from the transient 503 retry!)
    const p0Cands = extractP0Candidates(bibleScene)
    // Mark 1:21 and Mark 7:31 have NO explicit "Jesus"/"Iesus" mention -> P0 cannot find them!
    assert.equal(p0Cands.some((c) => c.unit === 'MRK/1/21'), false)
    assert.equal(p0Cands.some((c) => c.unit === 'MRK/7/31'), false)
    assert.equal(p0Cands.some((c) => c.unit === 'MRK/1/9' && c.person === 'jesus' && c.place === 'nazareth'), true)

    const p0Report = await runStrategyBenchmark({
      strategyId: 'P0-baseline-pair',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.equal(p0Report.metrics.pronounCoref.recall, 0) // Wave 3 misses all pronoun-only units
    assert.equal(p0Report.metrics.presence.tp, 4) // nazareth, jordan (jesus), jordan (john), bergen (olav)
    assert.equal(p0Report.metrics.coarseRole.accuracy, 1) // travels-to counts as coarse match!
    assert.equal(p0Report.metrics.exactRole.accuracy, 0.5) // 2 located-at match exact, 2 travels-to do not!

    // 2. P1-window-flat
    requests.length = 0
    const p1Report = await runStrategyBenchmark({
      strategyId: 'P1-window-flat',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.equal(requests.length, 2)
    assert.ok(requests.every((r) => r.body.reasoning_effort === 'none' && r.body.max_tokens === 4096))
    assert.equal(p1Report.metrics.presence.tp, 7)
    assert.equal(p1Report.metrics.presence.fp, 0)
    assert.equal(p1Report.metrics.traps.rejectionRate, 1)
    assert.equal(p1Report.operational.promptTokens, 800)

    // 3. P2-window-rules-fewshot, P4-window-events-low, & P4b-window-fewshot-low
    requests.length = 0
    const p2Report = await runStrategyBenchmark({
      strategyId: 'P2-window-rules-fewshot',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.ok(requests.every((r) => r.body.reasoning_effort === 'none' && r.body.max_tokens === 4096))
    assert.equal(p2Report.metrics.presence.tp, 7)

    requests.length = 0
    const p4Report = await runStrategyBenchmark({
      strategyId: 'P4-window-events-low',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.ok(requests.every((r) => r.body.reasoning_effort === 'low' && r.body.max_tokens === 8192))
    assert.equal(p4Report.operational.reasoningTokens, 60)

    requests.length = 0
    const p4bReport = await runStrategyBenchmark({
      strategyId: 'P4b-window-fewshot-low',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.ok(requests.every((r) => r.body.reasoning_effort === 'low' && r.body.max_tokens === 8192))
    assert.ok(p4bReport.operational.reasoningChars > 0)
    assert.equal(p4bReport.operational.reasoningTokens, 50)

    // 4. P3-window-events (has 2 deliberate trap FPs & 2 wrong flashback frames)
    requests.length = 0
    const p3Report = await runStrategyBenchmark({
      strategyId: 'P3-window-events',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.equal(p3Report.metrics.presence.tp, 11) // 100% recall including all pronoun-coref & alias resolution!
    assert.equal(p3Report.metrics.presence.fp, 2) // MRK/1/24 nazareth & u3 roma traps failed in Pass 1
    assert.equal(p3Report.metrics.traps.rejectionRate, 0.5)
    assert.equal(p3Report.metrics.flashback.recall, 0) // u2 wrongly tagged current
    assert.equal(p3Report.metrics.withinUnitOrder.accuracy, 1)

    // 5. P5-two-stage-verify (Pass 1 P3 + Pass 2 verifier fixes both traps AND both flashback frames!)
    requests.length = 0
    const p5Report = await runStrategyBenchmark({
      strategyId: 'P5-two-stage-verify',
      scenes,
      model: 'mock-gemma-26b',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    const pass1Reqs = requests.filter((r) => r.prompt.startsWith('Extract a structured Chain-of-Events log'))
    const pass2Reqs = requests.filter((r) => r.prompt.startsWith('Verify each candidate physical person–place claim'))
    assert.equal(pass1Reqs.length, 2)
    assert.ok(pass1Reqs.every((r) => r.body.reasoning_effort === 'none' && r.body.max_tokens === 4096))
    assert.ok(pass2Reqs.length >= 2)
    assert.ok(pass2Reqs.every((r) => r.body.reasoning_effort === 'low' && r.body.max_tokens === 8192))
    // Verify Pass 2 received 3-unit context with ">>>" marker and excluded non-physical Pass 1 mentions (eirik/bergen).
    assert.ok(pass2Reqs.some((r) => r.prompt.includes('>>> [MRK/1/24]') && r.prompt.includes('[MRK/1/21]')))
    assert.equal(pass2Reqs.some((r) => r.prompt.includes('person=eirik')), false)

    // P5 achieves 100% Presence F1, 100% Current-only F1, 100% Frame Acc, 100% Flashback Recall, 100% Trap Rejection!
    assert.equal(p5Report.metrics.presence.tp, 11)
    assert.equal(p5Report.metrics.presence.fp, 0)
    assert.equal(p5Report.metrics.presence.fn, 0)
    assert.equal(p5Report.metrics.presence.f1, 1)
    assert.equal(p5Report.metrics.currentOnly.f1, 1)
    assert.equal(p5Report.metrics.frame.accuracy, 1)
    assert.equal(p5Report.metrics.flashback.recall, 1)
    assert.equal(p5Report.metrics.traps.rejectionRate, 1)
    assert.equal(p5Report.metrics.withinUnitOrder.accuracy, 1)
    assert.ok(p5Report.operational.stages['pass1-events'])
    assert.ok(p5Report.operational.stages['pass2-verify'])

    // Concurrency limit of 2 was never violated across all runs!
    assert.ok(maxObservedActive <= 2, `Expected max concurrency <= 2, got ${maxObservedActive}`)

    // 6. Test writeRunArtifacts + CLI --compare across multiple models!
    const tmpDir = mkdtempSync(join(tmpdir(), 'bench-rel-test-'))
    try {
      const otherModelReport = structuredClone(p5Report)
      otherModelReport.model = 'google/gemma-4-31b-it:Q4_K_M'
      const { writtenFiles, summaryPath } = writeRunArtifacts(tmpDir, [p0Report, p1Report, p3Report, p5Report, otherModelReport])
      assert.equal(writtenFiles.length, 5)
      assert.ok(existsSync(join(tmpDir, `P5-two-stage-verify__${sanitizeFileSegment(otherModelReport.model)}.json`)))
      assert.ok(existsSync(summaryPath))

      const compared = compareResultDir(tmpDir)
      assert.equal(compared.reports.length, 5)
      assert.match(compared.markdown, /Headline Quality Metrics/)
      assert.match(compared.markdown, /Per-Genre Presence F1 Breakdown/)
      assert.match(compared.markdown, /Trap Rejection Rate by Category/)
      assert.match(compared.markdown, /google\/gemma-4-31b-it:Q4_K_M/)
      assert.match(compared.markdown, /P5-two-stage-verify/)

      // Verify CLI --compare works end-to-end
      const cliOut = execFileSync(process.execPath, [benchScript, '--compare', tmpDir], { encoding: 'utf8' })
      assert.match(cliOut, /# Relation Extraction Prompt Benchmark Summary/)
      assert.match(cliOut, /Est\. 5,616 Bible/)
      assert.match(cliOut, /Est\. 254 Books/)
      assert.equal(readFileSync(join(tmpDir, 'summary.md'), 'utf8'), cliOut.trimEnd() + '\n')
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

test('parse errors, truncated JSON, unresolved entities, and deduplication are tracked accurately', async () => {
  const scene = makeArchaicBibleScene()
  const resolvers = createSceneResolvers(scene)

  // Unresolved actor/place and invalid role tracked cleanly without crashing
  const flatParsed = parseFlatRelationsReply(JSON.stringify({
    relations: [
      { unit: 'MRK/1/9', person: 'jesus', place: 'nazareth', role: 'departed-from', frame: 'current', seq: 1 },
      { unit: 'MRK/1/9', person: 'unknown-person', place: 'nazareth', role: 'located-at', frame: 'current', seq: 2 },
      { unit: 'MRK/1/9', person: 'jesus', place: 'atlantis', role: 'located-at', frame: 'current', seq: 3 },
    ],
  }), resolvers, { sceneId: scene.id })
  assert.equal(flatParsed.validSchema, true)
  assert.equal(flatParsed.predictions.length, 1)
  assert.equal(flatParsed.unresolved.length, 2)

  // parseEventsReply handles non-schema JSON cleanly
  const badEvents = parseEventsReply('{"wrongKey": 123}', resolvers, { sceneId: scene.id })
  assert.equal(badEvents.validJson, true)
  assert.equal(badEvents.validSchema, false)

  // parseVerifyReply handles keep: false cleanly
  const verified = parseVerifyReply('{"verdicts":[{"id":0,"keep":false,"role":"origin-of","frame":"current","reason":"epithet"}]}', 1)
  assert.equal(verified.validSchema, true)
  assert.equal(verified.verdicts.get(0).keep, false)
  assert.equal(verified.verdicts.get(0).role, 'origin-of')

  // Deduplication keeps physical directional claim over mentioned-with for same (unit, person, place)
  const deduped = deduplicatePredictions([
    { unit: 'MRK/1/9', person: 'jesus', place: 'jordan', role: 'mentioned-with', frame: 'current', seq: 1, confidence: 'low' },
    { unit: 'MRK/1/9', person: 'jesus', place: 'jordan', role: 'arrived-at', frame: 'current', seq: 2, confidence: 'high' },
  ])
  assert.equal(deduped.length, 1)
  assert.equal(deduped[0].role, 'arrived-at')

  // Truncated JSON reply over HTTP records parseError and truncatedCalls = 1
  await withMockServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      choices: [{ finish_reason: 'length', message: { content: '{"units":[{"unit":"MRK/1/9","events":[' } }],
      usage: { prompt_tokens: 200, completion_tokens: 4096, total_tokens: 4296 },
    }))
  }, async (baseUrl) => {
    const report = await runStrategyBenchmark({
      strategyId: 'P3-window-events',
      scenes: [scene],
      model: 'truncated-model',
      url: baseUrl,
      concurrency: 1,
      chatRequestImpl: (u, opts) => benchChatRequest(u, { ...opts, sleepImpl: async () => {} }),
    })
    assert.equal(report.operational.truncatedCalls, 1)
    assert.equal(report.operational.jsonParseRate, 0)
    assert.equal(report.operational.schemaValidityRate, 0)
    assert.equal(report.forensics.parseErrors.length, 1)
    const md = formatMarkdownReport([report])
    assert.match(md, /0\.0%/)
  })
})

test('Round 2 strategy registry, buildContextTargetWindows chunking, and chapter discontinuity detection work cleanly', () => {
  // Short aliases and full IDs resolve cleanly for P6-P9, and --all includes P0..P9.
  assert.deepEqual(resolveStrategyIds('P6,P7,P8,P9'), [
    'P6-ctx-focused-none',
    'P7-ctx-focused-low',
    'P8-ctx-grounded-none',
    'P9-ctx-grounded-low',
  ])
  assert.deepEqual(
    resolveStrategyIds('P6-ctx-focused-none,P7-ctx-focused-low,P8-ctx-grounded-none,P9-ctx-grounded-low'),
    ['P6-ctx-focused-none', 'P7-ctx-focused-low', 'P8-ctx-grounded-none', 'P9-ctx-grounded-low'],
  )
  const allIds = resolveStrategyIds('', { all: true })
  assert.equal(allIds.includes('P0-baseline-pair'), true)
  assert.equal(allIds.includes('P5-two-stage-verify'), true)
  assert.equal(allIds.includes('P6-ctx-focused-none'), true)
  assert.equal(allIds.includes('P9-ctx-grounded-low'), true)

  assert.equal(STRATEGIES['P6-ctx-focused-none'].effort, 'none')
  assert.equal(STRATEGIES['P6-ctx-focused-none'].maxTokens, 4096)
  assert.equal(STRATEGIES['P7-ctx-focused-low'].effort, 'low')
  assert.equal(STRATEGIES['P7-ctx-focused-low'].maxTokens, 8192)
  assert.equal(STRATEGIES['P8-ctx-grounded-none'].effort, 'none')
  assert.equal(STRATEGIES['P8-ctx-grounded-none'].maxTokens, 4096)
  assert.equal(STRATEGIES['P9-ctx-grounded-low'].effort, 'low')
  assert.equal(STRATEGIES['P9-ctx-grounded-low'].maxTokens, 8192)
  assert.deepEqual(DEFAULT_ROUND2_WINDOW_OPTIONS, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 4 })

  // Chapter prefix extraction across dot, slash, and plain IDs.
  assert.equal(unitChapterPrefix('9.105-115'), '9')
  assert.equal(unitChapterPrefix('3.1-50'), '3')
  assert.equal(unitChapterPrefix('ACT.9.25'), 'ACT.9')
  assert.equal(unitChapterPrefix('ACT.18.1'), 'ACT.18')
  assert.equal(unitChapterPrefix('b1/c1/31'), 'b1/c1')
  assert.equal(unitChapterPrefix('b2/c12/16'), 'b2/c12')
  assert.equal(unitChapterPrefix('u1'), '')

  // Continuous 20-unit chapter -> 3 windows (8, 8, 4) with read-only contextUnits of 0, 4, 4.
  const contUnits = Array.from({ length: 20 }, (_, i) => ({ id: `MRK.1.${i + 1}`, text: `Short verse ${i + 1} with no places.` }))
  const contWins = buildContextTargetWindows(contUnits)
  assert.equal(contWins.length, 3)
  assert.deepEqual(contWins.map((w) => w.targetUnits.length), [8, 8, 4])
  assert.deepEqual(contWins.map((w) => w.contextUnits.length), [0, 4, 4])
  assert.deepEqual(contWins[1].contextUnits.map((u) => u.id), ['MRK.1.5', 'MRK.1.6', 'MRK.1.7', 'MRK.1.8'])
  assert.deepEqual(contWins[2].contextUnits.map((u) => u.id), ['MRK.1.13', 'MRK.1.14', 'MRK.1.15', 'MRK.1.16'])
  const allTargets = contWins.flatMap((w) => w.targetUnits.map((u) => u.id))
  assert.equal(allTargets.length, 20)
  assert.equal(new Set(allTargets).size, 20)

  // Word-count cap + oversized single unit (>= 1 unit per chunk, never drops or loops).
  const wordsOf = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')
  const wordUnits = [
    { id: '9.1-18', text: wordsOf(320) },
    { id: '9.19-36', text: wordsOf(320) },
    { id: '9.37-46', text: wordsOf(320) },
    { id: '9.47-61', text: wordsOf(920) }, // Exceeds maxTargetWords=750 on its own!
    { id: '9.62-81', text: wordsOf(150) },
  ]
  const wordWins = buildContextTargetWindows(wordUnits, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 4 })
  assert.equal(wordWins.length, 4)
  assert.deepEqual(wordWins[0].targetUnits.map((u) => u.id), ['9.1-18', '9.19-36'])
  assert.equal(wordWins[0].targetWordCount, 640)
  assert.deepEqual(wordWins[1].targetUnits.map((u) => u.id), ['9.37-46'])
  assert.deepEqual(wordWins[1].contextUnits.map((u) => u.id), ['9.1-18', '9.19-36'])
  assert.deepEqual(wordWins[2].targetUnits.map((u) => u.id), ['9.47-61'])
  assert.equal(wordWins[2].targetWordCount, 920)
  assert.deepEqual(wordWins[2].contextUnits.map((u) => u.id), ['9.1-18', '9.19-36', '9.37-46'])
  assert.deepEqual(wordWins[3].targetUnits.map((u) => u.id), ['9.62-81'])
  assert.deepEqual(wordWins[3].contextUnits.map((u) => u.id), ['9.1-18', '9.19-36', '9.37-46', '9.47-61'])

  // Discontinuous chapter/book jumps split cleanly AND never leak context across prefixes!
  const jumpUnits = [
    { id: '9.82-104', text: 'Book nine first part.' },
    { id: '9.105-115', text: 'Book nine second part.' },
    { id: '3.1-50', text: 'Book three opening.' },
    { id: 'ACT.9.25', text: 'Acts nine ending.' },
    { id: 'ACT.18.1', text: 'Acts eighteen opening.' },
    { id: 'b1/c1/31', text: 'Book one chapter one.' },
    { id: 'b2/c12/16', text: 'Book two chapter twelve.' },
    { id: 'b2/c12/17', text: 'Book two chapter twelve continued.' },
  ]
  const jumpWins = buildContextTargetWindows(jumpUnits, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 4 })
  assert.equal(jumpWins.length, 6)
  assert.deepEqual(jumpWins.map((w) => w.chapterPrefix), ['9', '3', 'ACT.9', 'ACT.18', 'b1/c1', 'b2/c12'])
  assert.ok(jumpWins.every((w) => w.contextUnits.length === 0))
  assert.deepEqual(jumpWins[5].targetUnits.map((u) => u.id), ['b2/c12/16', 'b2/c12/17'])

  // Explicit contextUnits: 0 disables context without reverting to default 4.
  const noCtxWins = buildContextTargetWindows(contUnits, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 0 })
  assert.ok(noCtxWins.every((w) => w.contextUnits.length === 0))
  assert.deepEqual(buildContextTargetWindows([]), [])
})

test('P6 and P8 prompts follow Round 2 layout, preserve zero benchmark leakage, and parseCompactRelationsReply accepts compact & long keys', () => {
  const genericScene = {
    id: 'synthetic-r2',
    title: 'Synthetic Work',
    language: 'en',
    genre: 'historical-novel',
    setting: { startYear: 100, endYear: 120 },
    units: [
      { id: 'c1/1', text: 'First unit context.' },
      { id: 'c1/2', text: 'Second unit target.' },
    ],
    people: [{ id: 'p1', label: 'Traveler', aliases: ['Wanderer'] }],
    places: [{ id: 'pl1', label: 'Town', aliases: ['Toun'] }],
  }

  const p6NoCtx = buildP6Prompt(genericScene, { contextUnits: [], targetUnits: [genericScene.units[1]] })
  const p6WithCtx = buildP6Prompt(genericScene, { contextUnits: [genericScene.units[0]], targetUnits: [genericScene.units[1]] })
  const p8WithCtx = buildP8Prompt(genericScene, { contextUnits: [genericScene.units[0]], targetUnits: [genericScene.units[1]] })

  // Optional CONTEXT block omitted when empty, present when non-empty.
  assert.equal(p6NoCtx.includes('CONTEXT (read-only'), false)
  assert.equal(p6WithCtx.includes('CONTEXT (read-only'), true)
  assert.equal(p6WithCtx.includes('TARGET UNITS (emit events ONLY for these units):'), true)
  assert.equal(p6WithCtx.includes('p1: Traveler (Wanderer)'), true)
  assert.equal(p6WithCtx.includes('pl1: Town (Toun)'), true)

  // P8 asks for verbatim "ev" before "role" and "f"; P6 does not.
  assert.equal(p6WithCtx.includes('"ev":"2-4 word cue"'), false)
  assert.equal(p8WithCtx.includes('"ev":"2-4 word cue","role":'), true)
  assert.ok(p8WithCtx.indexOf('"ev":"departed from Capua"') < p8WithCtx.indexOf('"role":"departed-from"'))

  // Zero benchmark leakage & valid few-shot JSON blocks across both P6 and P8.
  const forbiddenNames = [
    'Nazareth', 'Capernaum', 'Damascus', 'Corinth', 'Odysseus', 'Phanes', 'Nansen',
    'Artagnan', 'Vinland', 'Decapolis', 'Hierusalem', 'Galile', 'Bethleem', 'Iordan',
    'Grønland', 'Kristiania', 'Reykjavik', 'Philippi', 'Macedonia', 'Chantilly',
    'Porthos', 'Peary', 'Erik Raude', 'Silas', 'Paul', 'Jesus',
  ]
  for (const prompt of [p6WithCtx, p8WithCtx]) {
    assert.match(prompt, /marcus/)
    assert.match(prompt, /elena/)
    assert.match(prompt, /tomas/)
    assert.match(prompt, /lucia/)
    assert.match(prompt, /ostia/)
    assert.match(prompt, /capua/)
    assert.match(prompt, /ravenna/)
    assert.match(prompt, /verona/)
    assert.match(prompt, /tiber/)
    for (const forbidden of forbiddenNames) {
      assert.equal(prompt.includes(forbidden), false, `Round 2 prompt leaked benchmark name: ${forbidden}`)
    }
    const jsonBlocks = [...prompt.matchAll(/^-> (\{.*\})$/gmu)]
    assert.equal(jsonBlocks.length, 3)
    for (const m of jsonBlocks) {
      const parsed = JSON.parse(m[1])
      assert.ok(Array.isArray(parsed.r) && parsed.r.length > 0)
    }
  }

  // parseCompactRelationsReply accepts compact keys, long keys, evidence cues, empty {"r":[]}, and tracks invalid roles cleanly.
  const bibleScene = makeArchaicBibleScene()
  const resolvers = createSceneResolvers(bibleScene)

  const compactParsed = parseCompactRelationsReply(
    '<think>checking</think>\n```json\n{"r":[{"u":"MRK/1/9","p":"Iesus","l":"Nazareth","ev":"came from Nazareth","role":"departed-from","f":"current","s":1},{"unit":"MRK/1/9","person":"jesus","place":"the Iordan","evidence":"baptized in Iordan","role":"arrived-at","frame":"current","seq":2},{"u":"MAT/2/13","p":"jesus","l":"egypt","role":"future","f":"current","s":1}]}\n```',
    resolvers,
    { sceneId: bibleScene.id },
  )
  assert.equal(compactParsed.validJson, true)
  assert.equal(compactParsed.validSchema, true)
  assert.equal(compactParsed.predictions.length, 2)
  assert.equal(compactParsed.predictions[0].person, 'jesus')
  assert.equal(compactParsed.predictions[0].place, 'nazareth')
  assert.equal(compactParsed.predictions[0].ev, 'came from Nazareth')
  assert.equal(compactParsed.predictions[1].place, 'jordan')
  assert.equal(compactParsed.predictions[1].ev, 'baptized in Iordan')
  assert.equal(compactParsed.predictions[1].seq, 2)
  assert.equal(compactParsed.unresolved.length, 1)
  assert.match(compactParsed.unresolved[0].reason, /invalid role:future/)

  const longKeyParsed = parseCompactRelationsReply(
    JSON.stringify({ relations: [{ unit: 'MRK/1/21', person: 'jesus', place: 'capernaum', role: 'arrived-at', frame: 'current', seq: 1 }] }),
    resolvers,
    { sceneId: bibleScene.id },
  )
  assert.equal(longKeyParsed.validSchema, true)
  assert.equal(longKeyParsed.predictions.length, 1)
  assert.equal(longKeyParsed.predictions[0].place, 'capernaum')

  const emptyParsed = parseCompactRelationsReply('{"r":[]}', resolvers, { sceneId: bibleScene.id })
  assert.equal(emptyParsed.validJson, true)
  assert.equal(emptyParsed.validSchema, true)
  assert.equal(emptyParsed.predictions.length, 0)

  const badSchema = parseCompactRelationsReply('{"unexpected":true}', resolvers, { sceneId: bibleScene.id })
  assert.equal(badSchema.validJson, true)
  assert.equal(badSchema.validSchema, false)
})

test('mock HTTP execution of P6, P7, P8, and P9 verifies effort/maxTokens, context-target windowing, read-only context filtering, and ev forensics', async () => {
  const bibleScene = makeArchaicBibleScene()
  // Add a 2-window continuous scene to test CONTEXT (read-only) echo filtering!
  const multiWinScene = {
    id: 'cont-ctx-test',
    title: 'Continuous Multi-Window Attrition Test',
    language: 'nob',
    genre: 'memoir',
    setting: { startYear: 1888, endYear: 1889 },
    units: [
      { id: 'c1/1', text: 'Olav og Eirik kom til Bergen, der Eirik ble igjen.' },
      { id: 'c1/2', text: 'Neste dag seilte han fra Bergen til Island.' },
      { id: 'c1/3', text: 'Han ble der hele vinteren uten å nevne noe sted.' },
    ],
    people: [
      { id: 'olav', label: 'Olav', aliases: [] },
      { id: 'eirik', label: 'Eirik', aliases: [] },
    ],
    places: [
      { id: 'bergen', label: 'Bergen', aliases: [] },
      { id: 'island', label: 'Island', aliases: [] },
    ],
    gold: [
      { unit: 'c1/1', person: 'olav', place: 'bergen', role: 'arrived-at', frame: 'current', seq: 1, tags: ['norwegian'] },
      { unit: 'c1/1', person: 'eirik', place: 'bergen', role: 'arrived-at', frame: 'current', seq: 1, tags: ['norwegian'] },
      { unit: 'c1/2', person: 'olav', place: 'bergen', role: 'departed-from', frame: 'current', seq: 1, tags: ['pronoun-coref', 'norwegian'] },
      { unit: 'c1/2', person: 'olav', place: 'island', role: 'arrived-at', frame: 'current', seq: 2, tags: ['pronoun-coref', 'norwegian'] },
    ],
    traps: [
      { unit: 'c1/2', person: 'eirik', place: 'island', expectedRole: 'mentioned-with', expectedFrame: 'current', tags: ['attrition', 'norwegian'], reason: 'Eirik stayed behind in Bergen' },
    ],
  }

  const requests = []

  await withMockServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = body.messages?.[0]?.content ?? ''
      requests.push({ body, prompt })

      const targetPart = prompt.split('TARGET UNITS (emit events ONLY for these units):')[1] ?? ''
      const isGrounded = prompt.includes('"ev":"2-4 word cue"')
      const addEv = (obj, ev) => (isGrounded ? { ...obj, ev } : obj)

      const rows = []
      if (targetPart.includes('[MRK/1/9]')) {
        rows.push(
          addEv({ u: 'MRK/1/9', p: 'Iesus', l: 'Nazareth', role: 'departed-from', f: 'current', s: 1 }, 'came from Nazareth'),
          addEv({ u: 'MRK/1/9', p: 'jesus', l: 'jordan', role: 'arrived-at', f: 'current', s: 2 }, 'baptized in Iordan'),
          addEv({ u: 'MRK/1/9', p: 'john', l: 'jordan', role: 'located-at', f: 'current', s: 1 }, 'baptized of Iohn'),
          addEv({ u: 'MRK/1/21', p: 'jesus', l: 'capernaum', role: 'arrived-at', f: 'current', s: 1 }, 'entred into Capernaum'),
          addEv({ u: 'MRK/1/24', p: 'jesus', l: 'nazareth', role: 'origin-of', f: 'current', s: 1 }, 'Iesus of Nazareth'),
        )
      }
      if (targetPart.includes('[MRK/7/31]')) {
        // Test long keys on this window!
        rows.push(
          addEv({ unit: 'MRK/7/31', person: 'jesus', place: 'tyre', role: 'departed-from', frame: 'current', seq: 1 }, 'departed from Tyrus'),
          addEv({ unit: 'MRK/7/31', person: 'jesus', place: 'sidon', role: 'departed-from', frame: 'current', seq: 1 }, 'and Sidon'),
          addEv({ unit: 'MRK/7/31', person: 'jesus', place: 'decapolis', role: 'passes-through', frame: 'current', seq: 2 }, 'coastes of Decapolis'),
          addEv({ unit: 'MRK/7/31', person: 'jesus', place: 'sea-of-galilee', role: 'arrived-at', frame: 'current', seq: 3 }, 'vnto sea of Galile'),
        )
      }
      // MAT/2/13 is a future-plan trap -> intentionally returns empty {"r":[]} (omitted!).
      if (targetPart.includes('[c1/1]')) {
        rows.push(
          addEv({ u: 'c1/1', p: 'olav', l: 'bergen', role: 'arrived-at', f: 'current', s: 1 }, 'kom til Bergen'),
          addEv({ u: 'c1/1', p: 'eirik', l: 'bergen', role: 'arrived-at', f: 'current', s: 1 }, 'kom til Bergen'),
        )
      }
      if (targetPart.includes('[c1/2]')) {
        // Deliberately echo a bogus read-only CONTEXT unit (c1/1 -> island) to verify targetUnitIds filtering discards it!
        rows.push(
          addEv({ u: 'c1/1', p: 'olav', l: 'island', role: 'located-at', f: 'current', s: 1 }, 'bogus context echo'),
          addEv({ u: 'c1/2', p: 'olav', l: 'bergen', role: 'departed-from', f: 'current', s: 1 }, 'fra Bergen'),
          addEv({ u: 'c1/2', p: 'olav', l: 'island', role: 'arrived-at', f: 'current', s: 2 }, 'til Island'),
        )
      }

      const reasoningContent = body.reasoning_effort === 'low' ? 'Checking target units against read-only context.' : ''
      const reasoningTokens = body.reasoning_effort === 'low' ? 28 : 0

      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        model: body.model,
        choices: [{
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({ r: rows }),
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
          },
        }],
        usage: {
          prompt_tokens: 350,
          completion_tokens: 90,
          total_tokens: 440,
          ...(reasoningTokens ? { completion_tokens_details: { reasoning_tokens: reasoningTokens } } : {}),
        },
      }))
    })
  }, async (baseUrl) => {
    const fastChat = (u, opts) => benchChatRequest(u, { ...opts, sleepImpl: async () => {} })

    // Run P6, P7, P8, P9 with maxTargetUnits=1 on multiWinScene (and default 8 on bibleScene) to exercise CONTEXT windows!
    const expectations = [
      { id: 'P6-ctx-focused-none', effort: 'none', maxTokens: 4096, grounded: false },
      { id: 'P7-ctx-focused-low', effort: 'low', maxTokens: 8192, grounded: false },
      { id: 'P8-ctx-grounded-none', effort: 'none', maxTokens: 4096, grounded: true },
      { id: 'P9-ctx-grounded-low', effort: 'low', maxTokens: 8192, grounded: true },
    ]
    const reports = []

    for (const exp of expectations) {
      requests.length = 0
      // Run with maxTargetUnits=2 so multiWinScene splits into [c1/1, c1/2]? Better: maxTargetUnits=1 on multiWinScene
      // splits c1/1, c1/2, c1/3 into 3 windows so c1/2 gets c1/1 as read-only CONTEXT!
      // On bibleScene (MRK/1/9, MRK/1/21, MRK/1/24, MRK/7/31, MAT/2/13), default maxTargetUnits=8 splits at
      // chapter jumps into 3 windows: [MRK/1/*], [MRK/7/31], [MAT/2/13].
      const bibleReport = await runStrategyBenchmark({
        strategyId: exp.id,
        scenes: [bibleScene],
        model: 'mock-gemma-r2',
        url: baseUrl,
        concurrency: 2,
        chatRequestImpl: fastChat,
      })
      assert.equal(requests.length, 3, `${exp.id} should split bibleScene into 3 chapter-discontinuous windows`)
      assert.ok(requests.every((r) => r.body.reasoning_effort === exp.effort && r.body.max_tokens === exp.maxTokens))
      assert.ok(requests.every((r) => r.prompt.includes('CONTEXT (read-only') === false))
      assert.ok(requests.every((r) => r.prompt.includes('"ev":"2-4 word cue"') === exp.grounded))

      assert.equal(bibleReport.metrics.presence.tp, 8)
      assert.equal(bibleReport.metrics.presence.fp, 0)
      assert.equal(bibleReport.metrics.presence.fn, 0)
      assert.equal(bibleReport.metrics.presence.f1, 1)
      assert.equal(bibleReport.metrics.exactRole.accuracy, 1)
      assert.equal(bibleReport.metrics.withinUnitOrder.accuracy, 1)
      assert.equal(bibleReport.metrics.traps.rejectionRate, 1)
      assert.equal(bibleReport.operational.schemaValidityRate, 1)
      assert.equal(bibleReport.config.maxTargetUnits, 8)
      assert.equal(bibleReport.config.maxTargetWords, 750)
      assert.equal(bibleReport.config.contextUnits, 4)
      if (exp.effort === 'low') {
        assert.equal(bibleReport.operational.reasoningTokens, 84)
        assert.ok(bibleReport.operational.reasoningChars > 0)
      } else {
        assert.equal(bibleReport.operational.reasoningTokens, 0)
      }
      if (exp.grounded) {
        const preds = bibleReport.scenes[0].predictions
        assert.ok(preds.every((p) => typeof p.ev === 'string' && p.ev.length > 0))
      }

      // Now run multiWinScene with maxTargetUnits=1 so c1/2 receives c1/1 in CONTEXT and its bogus c1/1 echo is filtered out!
      requests.length = 0
      const ctxReport = await runStrategyBenchmark({
        strategyId: exp.id,
        scenes: [multiWinScene],
        model: 'mock-gemma-r2',
        url: baseUrl,
        concurrency: 2,
        maxTargetUnits: 1,
        contextUnits: 2,
        chatRequestImpl: fastChat,
      })
      assert.equal(requests.length, 3)
      const c2Req = requests.find((r) => r.prompt.split('TARGET UNITS (emit events ONLY for these units):')[1]?.includes('[c1/2]'))
      assert.ok(c2Req, 'Expected dedicated window targeting c1/2')
      assert.equal(c2Req.prompt.includes('CONTEXT (read-only'), true)
      assert.equal(c2Req.prompt.split('TARGET UNITS (emit events ONLY for these units):')[0].includes('[c1/1]'), true)
      // Bogus echoed c1/1 -> island from window 2 was discarded, so 0 FPs and 100% F1!
      assert.equal(ctxReport.metrics.presence.tp, 4)
      assert.equal(ctxReport.metrics.presence.fp, 0)
      assert.equal(ctxReport.metrics.presence.fn, 0)
      assert.equal(ctxReport.metrics.traps.rejectionRate, 1)

      reports.push(bibleReport)
    }

    const md = formatMarkdownReport(reports)
    assert.match(md, /P6-ctx-focused-none/)
    assert.match(md, /P7-ctx-focused-low/)
    assert.match(md, /P8-ctx-grounded-none/)
    assert.match(md, /P9-ctx-grounded-low/)
  })
})

test('detectUnitPlaces handles labels, aliases, Unicode word boundaries, inflections, and Early Modern normalization with zero leakage', () => {
  const places = [
    { id: 'jerusalem', label: 'Jerusalem', aliases: [] },
    { id: 'jordan', label: 'Jordan', aliases: [] },
    { id: 'olives', label: 'Mount of Olives', aliases: [] },
    { id: 'capernaum', label: 'Capernaum', aliases: [] },
    { id: 'sea-of-galilee', label: 'Sea of Galilee', aliases: ['sea of Galile'] },
    { id: 'bergen', label: 'Bergen', aliases: [] },
    { id: 'fjord', label: 'Fjord', aliases: [] },
    { id: 'hav', label: 'Hav', aliases: [] },
    { id: 'oy', label: 'Øy', aliases: ['Øye'] },
    { id: 'ur', label: 'Ur', aliases: [] },
  ]

  // Early Modern Hierusalem -> Ierusalem, I/J (Iordan), U/V (Oliues, Capernavm), ordered by earliest text position.
  assert.deepEqual(
    detectUnitPlaces('They went from Hierusalem across Iordan past Mount of Oliues unto Capernavm.', places),
    ['jerusalem', 'jordan', 'olives', 'capernaum'],
  )
  // Possessives ('s, ’s), plural/genitive s, Norwegian -et/-en/-ne inflections, and alias matching.
  assert.deepEqual(
    detectUnitPlaces("Hierusalem's gates and Jordan’s banks near Bergens havn by Fjorden, Havet, and Øyene.", places),
    ['jerusalem', 'jordan', 'bergen', 'fjord', 'hav', 'oy'],
  )
  assert.deepEqual(
    detectUnitPlaces('Walking beside the sea of Galile in the morning.', places),
    ['sea-of-galilee'],
  )
  // Word boundaries prevent substring false positives ("urn", "four", "juror", "havn", "øye" inside longer words).
  assert.deepEqual(
    detectUnitPlaces('Four urns stood in the harbor with no named cities here.', places),
    [],
  )
  // Empty/null inputs return empty array safely.
  assert.deepEqual(detectUnitPlaces('', places), [])
  assert.deepEqual(detectUnitPlaces('Jerusalem', []), [])
  assert.deepEqual(detectUnitPlaces(null, places), [])
})

test('benchChatRequest sends chat_template_kwargs enable_thinking cleanly and captures reasoning_content and reasoning fallback telemetry', async () => {
  const seenPayloads = []
  let callNum = 0

  await withMockServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      seenPayloads.push(body)
      callNum += 1

      let message
      if (callNum === 1) {
        // Default enableThinking: null (P0-P9 path) -> no reasoning
        message = { role: 'assistant', content: '{"r":[]}' }
      } else if (callNum === 2) {
        // enableThinking: false -> no reasoning
        message = { role: 'assistant', content: '{"r":[]}' }
      } else if (callNum === 3) {
        // enableThinking: true -> native llama-server reasoning_content
        message = { role: 'assistant', content: '{"r":[]}', reasoning_content: 'Checking subject ownership and frame.' }
      } else {
        // enableThinking: true with empty reasoning_content -> falls back to message.reasoning
        message = { role: 'assistant', content: '{"r":[]}', reasoning_content: '', reasoning: 'Fallback reasoning field text.' }
      }

      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        model: body.model,
        choices: [{ finish_reason: 'stop', message }],
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
      }))
    })
  }, async (baseUrl) => {
    const messages = [{ role: 'user', content: 'test' }]

    // 1. Default (enableThinking omitted/null): preserves reasoning_effort and omits chat_template_kwargs (P0-P9 backward compat)
    const r0 = await benchChatRequest(baseUrl, { model: 'gemma-4', messages, effort: 'low', maxTokens: 4096 })
    assert.equal(seenPayloads[0].reasoning_effort, 'low')
    assert.equal('chat_template_kwargs' in seenPayloads[0], false)
    assert.equal(r0.reasoningChars, 0)

    // 2. enableThinking: false -> sets chat_template_kwargs: { enable_thinking: false }, omits reasoning_effort
    const r1 = await benchChatRequest(baseUrl, { model: 'gemma-4', messages, enableThinking: false, maxTokens: 4096 })
    assert.deepEqual(seenPayloads[1].chat_template_kwargs, { enable_thinking: false })
    assert.equal('reasoning_effort' in seenPayloads[1], false)
    assert.equal(r1.reasoningChars, 0)

    // 3. enableThinking: true -> sets chat_template_kwargs: { enable_thinking: true }, captures reasoning_content
    const r2 = await benchChatRequest(baseUrl, { model: 'gemma-4', messages, enableThinking: true, maxTokens: 8192 })
    assert.deepEqual(seenPayloads[2].chat_template_kwargs, { enable_thinking: true })
    assert.equal('reasoning_effort' in seenPayloads[2], false)
    assert.equal(r2.reasoningContent, 'Checking subject ownership and frame.')
    assert.equal(r2.reasoningChars, 'Checking subject ownership and frame.'.length)

    // 4. Empty reasoning_content falls back cleanly to message.reasoning
    const r3 = await benchChatRequest(baseUrl, { model: 'gemma-4', messages, enableThinking: true, maxTokens: 8192 })
    assert.equal(r3.reasoningContent, 'Fallback reasoning field text.')
    assert.equal(r3.reasoningChars, 'Fallback reasoning field text.'.length)
  })
})

test('Round 3 registry, [places: ...] prompt formatting, zero leakage, resolveUnit pipe fallback, and P13 4-unit context window work cleanly', () => {
  // Short aliases, full IDs, and --all include P10-P13 while preserving P0-P9.
  assert.deepEqual(resolveStrategyIds('P10,P11,P12,P13'), [
    'P10-anchored-bins-nothink',
    'P11-anchored-bins-think',
    'P12-anchored-grounded-think',
    'P13-fast-extract-think-verify',
  ])
  const allIds = resolveStrategyIds('', { all: true })
  assert.equal(allIds.length, 17)
  assert.equal(allIds.includes('P0-baseline-pair'), true)
  assert.equal(allIds.includes('P9-ctx-grounded-low'), true)
  assert.equal(allIds.includes('P10-anchored-bins-nothink'), true)
  assert.equal(allIds.includes('P10g-anchored-grounded-nothink'), true)
  assert.equal(allIds.includes('P10v-anchored-nothink-verify'), true)
  assert.equal(allIds.includes('P13-fast-extract-think-verify'), true)

  assert.equal(STRATEGIES['P10-anchored-bins-nothink'].enableThinking, false)
  assert.equal(STRATEGIES['P10-anchored-bins-nothink'].maxTokens, 4096)
  assert.equal(STRATEGIES['P11-anchored-bins-think'].enableThinking, true)
  assert.equal(STRATEGIES['P11-anchored-bins-think'].maxTokens, 8192)
  assert.equal(STRATEGIES['P12-anchored-grounded-think'].enableThinking, true)
  assert.equal(STRATEGIES['P12-anchored-grounded-think'].maxTokens, 8192)
  assert.equal(STRATEGIES['P13-fast-extract-think-verify'].enableThinking, false)
  assert.equal(STRATEGIES['P13-fast-extract-think-verify'].verifyEnableThinking, true)
  assert.equal(STRATEGIES['P13-fast-extract-think-verify'].verifyBatchSize, 10)
  assert.equal(STRATEGIES['P13-fast-extract-think-verify'].verifyMaxTokens, 8192)

  // Prompt formatting: inline [unitId | places: ...] and [unitId | no places], reject bins, and zero leakage.
  const genericScene = {
    id: 'synthetic-r3',
    title: 'Synthetic R3 Work',
    language: 'en',
    genre: 'historical-novel',
    setting: { startYear: 100, endYear: 120 },
    units: [
      { id: 'c1/1', text: 'Traveler left Town A.' },
      { id: 'c1/2', text: 'He walked toward Town B and passed Port C.' },
      { id: 'c1/3', text: 'Then he rested without naming any location.' },
    ],
    people: [{ id: 'p1', label: 'Traveler', aliases: [] }],
    places: [
      { id: 'town-a', label: 'Town A', aliases: [] },
      { id: 'town-b', label: 'Town B', aliases: [] },
      { id: 'port-c', label: 'Port C', aliases: [] },
    ],
  }
  const win = { contextUnits: [genericScene.units[0]], targetUnits: [genericScene.units[1], genericScene.units[2]] }
  const p10 = buildP10Prompt(genericScene, win)
  const p12 = buildP12Prompt(genericScene, win)

  for (const prompt of [p10, p12]) {
    assert.equal(prompt.includes('[c1/1] Traveler left Town A.'), true)
    assert.equal(prompt.includes('[c1/2 | places: town-b, port-c] He walked toward Town B and passed Port C.'), true)
    assert.equal(prompt.includes('[c1/3 | no places] Then he rested without naming any location.'), true)
    assert.equal(prompt.includes('mentioned-with'), true)
    assert.equal(prompt.includes('future|hypothetical'), true)
    assert.equal(prompt.includes('[ex1/2 | places: capua, tiber, ravenna]'), true)
    assert.equal(prompt.includes('[ex1/3 | no places]'), true)

    // Zero benchmark leakage & valid few-shot JSON blocks showing explicit reject bins.
    for (const forbidden of [
      'Nazareth', 'Capernaum', 'Damascus', 'Corinth', 'Odysseus', 'Phanes', 'Nansen',
      'Artagnan', 'Vinland', 'Decapolis', 'Hierusalem', 'Galile', 'Bethleem', 'Iordan',
      'Grønland', 'Kristiania', 'Reykjavik', 'Philippi', 'Macedonia', 'Chantilly',
      'Porthos', 'Peary', 'Erik Raude', 'Silas', 'Paul', 'Jesus',
    ]) {
      assert.equal(prompt.includes(forbidden), false, `Round 3 prompt leaked benchmark name: ${forbidden}`)
    }
    const jsonBlocks = [...prompt.matchAll(/^-> (\{.*\})$/gmu)]
    assert.equal(jsonBlocks.length, 3)
    const parsedExamples = jsonBlocks.map((m) => JSON.parse(m[1]))
    assert.ok(parsedExamples.some((ex) => ex.r.some((row) => row.role === 'mentioned-with')))
    assert.ok(parsedExamples.some((ex) => ex.r.some((row) => row.f === 'future')))
    assert.ok(parsedExamples.some((ex) => ex.r.some((row) => row.f === 'flashback')))
    assert.ok(parsedExamples.some((ex) => ex.r.some((row) => row.role === 'origin-of')))
  }
  assert.equal(p10.includes('"ev":"2-4 word cue"'), false)
  assert.equal(p12.includes('"ev":"2-4 word cue","role":'), true)
  assert.ok(p12.indexOf('"ev":"departed from Capua"') < p12.indexOf('"role":"departed-from"'))

  // resolveUnit rescues accidental "| places: ..." annotation echo cleanly.
  const resolvers = createSceneResolvers(genericScene)
  assert.equal(resolvers.resolveUnit('c1/2 | places: town-b, port-c'), 'c1/2')
  assert.equal(resolvers.resolveUnit('[c1/2 | places: town-b]'), 'c1/2')

  // surroundingSamePrefixUnits gives 4-unit context without crossing chapter boundaries.
  const multiChapUnits = [
    { id: 'CH1.1', text: 'one' },
    { id: 'CH1.2', text: 'two' },
    { id: 'CH1.3', text: 'three' },
    { id: 'CH1.4', text: 'four' },
    { id: 'CH1.5', text: 'five' },
    { id: 'CH2.1', text: 'other chapter one' },
    { id: 'CH2.2', text: 'other chapter two' },
  ]
  assert.deepEqual(surroundingSamePrefixUnits(multiChapUnits, 0, 4).map((u) => u.id), ['CH1.1', 'CH1.2', 'CH1.3', 'CH1.4'])
  assert.deepEqual(surroundingSamePrefixUnits(multiChapUnits, 2, 4).map((u) => u.id), ['CH1.1', 'CH1.2', 'CH1.3', 'CH1.4'])
  assert.deepEqual(surroundingSamePrefixUnits(multiChapUnits, 3, 4).map((u) => u.id), ['CH1.2', 'CH1.3', 'CH1.4', 'CH1.5'])
  assert.deepEqual(surroundingSamePrefixUnits(multiChapUnits, 4, 4).map((u) => u.id), ['CH1.2', 'CH1.3', 'CH1.4', 'CH1.5'])
  assert.deepEqual(surroundingSamePrefixUnits(multiChapUnits, 5, 4).map((u) => u.id), ['CH2.1', 'CH2.2'])

  // buildP13VerifyPrompt renders 4-unit context with ">>>" marker and all 3 audit criteria.
  const vScene = {
    ...genericScene,
    units: multiChapUnits,
    people: [{ id: 'p1', label: 'Traveler', aliases: ['Wanderer'] }],
    places: [{ id: 'town-a', label: 'Town A', aliases: ['Toun A'] }],
  }
  const vPrompt = buildP13VerifyPrompt(
    vScene,
    [{ unit: 'CH1.4', person: 'p1', place: 'town-a', role: 'arrived-at', frame: 'current', seq: 1 }],
    createSceneResolvers(vScene),
  )
  assert.match(vPrompt, /4-unit surrounding context/)
  assert.match(vPrompt, />>> \[CH1\.4\] four/)
  assert.match(vPrompt, /    \[CH1\.2\] two/)
  assert.match(vPrompt, /    \[CH1\.5\] five/)
  assert.equal(vPrompt.includes('[CH2.1]'), false)
  assert.match(vPrompt, /aliases: Wanderer/)
  assert.match(vPrompt, /aliases: Toun A/)
})

test('mock HTTP execution of P10, P11, P12, and P13 verifies enable_thinking, window skipping, deterministic place filtering, reject bins, and batchSize=10 think verifier', async () => {
  const bibleScene = makeArchaicBibleScene()
  // Add a separate chapter with ZERO places so we verify empty-place windows skip the LLM call completely,
  // plus a no-place unit inside a place-bearing chapter to verify deterministic post-filtering of carry-over FPs!
  const anchoredBibleScene = {
    ...bibleScene,
    units: [
      ...bibleScene.units.slice(0, 3), // MRK/1/9, MRK/1/21, MRK/1/24
      { id: 'MRK/1/25', text: 'And Iesus rebuked him, saying, Holde thy peace, and come out of him.' }, // [no places] in MRK/1
      ...bibleScene.units.slice(3), // MRK/7/31, MAT/2/13
      { id: 'LUK/4/1', text: 'And he walked alone in silence for forty days.' }, // Separate chapter with ZERO detected places -> window skipped!
    ],
  }

  const noScene = makeNorwegianFlashbackScene()
  // Add 6 extra claims in a third scene so P13 Pass 2 gets >10 physical claims and exercises batchSize=10 splitting!
  const extraBatchScene = {
    id: 'batch10-test',
    title: 'Batch 10 Verifier Test',
    language: 'en',
    genre: 'memoir',
    setting: { startYear: 1850, endYear: 1851 },
    units: [
      { id: 'b1/1', text: 'Alice arrived at Port Alpha, Port Beta, and Port Gamma.' },
      { id: 'b1/2', text: 'She then visited Port Delta, Port Epsilon, and Port Zeta.' },
      { id: 'b1/3', text: 'Later she traveled to Port Eta, Port Theta, and Port Iota.' },
      { id: 'b1/4', text: 'Finally she reached Port Kappa and Port Lambda.' },
    ],
    people: [{ id: 'alice', label: 'Alice', aliases: [] }],
    places: [
      'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda',
    ].map((slug) => ({ id: `port-${slug}`, label: `Port ${slug[0].toUpperCase()}${slug.slice(1)}`, aliases: [] })),
    gold: [
      'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda',
    ].map((slug, idx) => ({
      unit: `b1/${Math.floor(idx / 3) + 1}`,
      person: 'alice',
      place: `port-${slug}`,
      role: 'arrived-at',
      frame: 'current',
      seq: (idx % 3) + 1,
      tags: [],
    })),
    traps: [],
  }

  const requests = []
  let injectPass1Mistakes = false

  await withMockServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = body.messages?.[0]?.content ?? ''
      requests.push({ body, prompt })

      const isVerify = prompt.startsWith('Audit each candidate physical person–place claim')
      const isGrounded = prompt.includes('"ev":"2-4 word cue"')
      const thinkingOn = body.chat_template_kwargs?.enable_thinking === true

      let replyContent = '{"r":[]}'
      let reasoningContent = thinkingOn ? 'Native Gemma 4 thinking trace verifying subjects, anchors, and frames.' : ''

      if (isVerify) {
        const claimBlocks = [...prompt.matchAll(/--- Item (\d+) ---\nClaim: person=([^\s]+) \([^)]*\) \| place=([^\s]+) \([^)]*\) \| unit=([^\s]+) \| proposed role=([^,]+), frame=([^,]+), seq=(\d+)/gu)]
        const verdicts = claimBlocks.map((m) => {
          const id = Number(m[1])
          const person = m[2]
          const place = m[3]
          const unit = m[4]
          const role = m[5]
          const frame = m[6]
          const seq = Number(m[7])
          if (unit === 'MRK/1/24' && place === 'nazareth') {
            return { id, keep: false, role: 'origin-of', frame: 'current', seq, reason: 'Origin epithet in Capernaum' }
          }
          if (unit === 'u3' && person === 'olav' && place === 'roma') {
            return { id, keep: false, role: 'mentioned-with', frame: 'current', seq, reason: 'Epistle greeting to Roma' }
          }
          if (unit === 'u2' && (place === 'trondheim' || place === 'island')) {
            return { id, keep: true, role, frame: 'flashback', seq, reason: 'Embedded past voyage recollection' }
          }
          return { id, keep: true, role, frame, seq, reason: 'Verified physical presence' }
        })
        replyContent = JSON.stringify({ verdicts })
      } else {
        const targetPart = prompt.split('TARGET UNITS (emit ONLY for units annotated')[1] ?? ''
        const addEv = (obj, ev) => (isGrounded ? { ...obj, ev } : obj)
        const rows = []

        if (targetPart.includes('[MRK/1/9 | places:')) {
          rows.push(
            addEv({ u: 'MRK/1/9', p: 'Iesus', l: 'Nazareth', role: 'departed-from', f: 'current', s: 1 }, 'came from Nazareth'),
            addEv({ u: 'MRK/1/9', p: 'jesus', l: 'jordan', role: 'arrived-at', f: 'current', s: 2 }, 'baptized in Iordan'),
            addEv({ u: 'MRK/1/9', p: 'john', l: 'jordan', role: 'located-at', f: 'current', s: 1 }, 'baptized of Iohn'),
            // Deliberate unanchored carry-over hallucination on MRK/1/21 (jordan not in MRK/1/21) & MRK/1/25 ([no places])!
            // Deterministic detectUnitPlaces post-filter MUST eliminate both!
            addEv({ u: 'MRK/1/21', p: 'jesus', l: 'capernaum', role: 'arrived-at', f: 'current', s: 1 }, 'entred into Capernaum'),
            addEv({ u: 'MRK/1/21', p: 'jesus', l: 'jordan', role: 'located-at', f: 'current', s: 2 }, 'bogus carry-over'),
            addEv({ u: 'MRK/1/25', p: 'jesus', l: 'capernaum', role: 'located-at', f: 'current', s: 1 }, 'bogus no-place carry-over'),
            // In P13 Pass 1 test, deliberately misclassify MRK/1/24 as located-at so Pass 2 think-verifier catches it!
            addEv(
              { u: 'MRK/1/24', p: 'jesus', l: 'nazareth', role: injectPass1Mistakes ? 'located-at' : 'origin-of', f: 'current', s: 1 },
              'Iesus of Nazareth',
            ),
          )
        }
        if (targetPart.includes('[MRK/7/31 | places:')) {
          rows.push(
            addEv({ u: 'MRK/7/31', p: 'jesus', l: 'tyre', role: 'departed-from', f: 'current', s: 1 }, 'departed from Tyrus'),
            addEv({ u: 'MRK/7/31', p: 'jesus', l: 'sidon', role: 'departed-from', f: 'current', s: 1 }, 'and Sidon'),
            addEv({ u: 'MRK/7/31', p: 'jesus', l: 'decapolis', role: 'passes-through', f: 'current', s: 2 }, 'coastes of Decapolis'),
            addEv({ u: 'MRK/7/31', p: 'jesus', l: 'sea-of-galilee', role: 'arrived-at', f: 'current', s: 3 }, 'sea of Galile'),
          )
        }
        if (targetPart.includes('[MAT/2/13 | places: egypt]')) {
          // Explicit future reject bin!
          rows.push(addEv({ u: 'MAT/2/13', p: 'jesus', l: 'egypt', role: 'arrived-at', f: 'future', s: 1 }, 'flee into Egypt'))
        }
        if (targetPart.includes('[u1 | places: bergen]')) {
          rows.push(
            addEv({ u: 'u1', p: 'olav', l: 'bergen', role: 'located-at', f: 'current', s: 1 }, 'satt i Bergen'),
            addEv({ u: 'u2', p: 'olav', l: 'trondheim', role: 'departed-from', f: injectPass1Mistakes ? 'current' : 'flashback', s: 1 }, 'fra Trondheim'),
            addEv({ u: 'u2', p: 'olav', l: 'island', role: 'arrived-at', f: injectPass1Mistakes ? 'current' : 'flashback', s: 2 }, 'til Island'),
            addEv({ u: 'u3', p: 'olav', l: 'roma', role: injectPass1Mistakes ? 'located-at' : 'mentioned-with', f: 'current', s: 1 }, 'hilsen til Roma'),
            addEv({ u: 'u3', p: 'eirik', l: 'bergen', role: 'mentioned-with', f: 'current', s: 1 }, 'snakker om Eirik'),
          )
        }
        if (targetPart.includes('[b1/1 | places:')) {
          for (const g of extraBatchScene.gold) {
            rows.push(addEv({ u: g.unit, p: g.person, l: g.place, role: g.role, f: g.frame, s: g.seq }, `to ${g.place}`))
          }
        }
        replyContent = JSON.stringify({ r: rows })
      }

      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        model: body.model,
        choices: [{
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: replyContent,
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
          },
        }],
        usage: { prompt_tokens: 300, completion_tokens: thinkingOn ? 180 : 80, total_tokens: thinkingOn ? 480 : 380 },
      }))
    })
  }, async (baseUrl) => {
    const fastChat = (u, opts) => benchChatRequest(u, { ...opts, sleepImpl: async () => {} })

    // 1. P10-anchored-bins-nothink
    requests.length = 0
    injectPass1Mistakes = false
    const p10 = await runStrategyBenchmark({
      strategyId: 'P10-anchored-bins-nothink',
      scenes: [anchoredBibleScene, noScene],
      model: 'mock-gemma-4',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    // anchoredBibleScene has 4 windows (MRK/1, MRK/7, MAT/2, LUK/4) -> LUK/4 has zero detected places and MUST be skipped!
    // Plus 1 window for noScene = 4 total LLM calls!
    assert.equal(requests.length, 4)
    assert.equal(requests.some((r) => r.prompt.includes('LUK/4/1')), false, 'Zero-place window LUK/4/1 must be skipped!')
    assert.ok(requests.every((r) => r.body.chat_template_kwargs?.enable_thinking === false))
    assert.ok(requests.every((r) => !('reasoning_effort' in r.body)))
    assert.ok(requests.every((r) => r.body.max_tokens === 4096))
    assert.ok(requests.some((r) => r.prompt.includes('[MRK/1/25 | no places]')))
    assert.equal(p10.operational.reasoningChars, 0)
    // Both bogus carry-overs (MRK/1/21 jordan & MRK/1/25 capernaum) deterministically filtered out -> 0 FPs, 100% F1!
    assert.equal(p10.metrics.presence.tp, 11)
    assert.equal(p10.metrics.presence.fp, 0)
    assert.equal(p10.metrics.presence.fn, 0)
    assert.equal(p10.metrics.presence.f1, 1)
    assert.equal(p10.metrics.traps.rejectionRate, 1)
    assert.equal(p10.config.enableThinking, false)
    assert.equal(p10.config.placeAnchored, true)

    // 2. P11-anchored-bins-think
    requests.length = 0
    const p11 = await runStrategyBenchmark({
      strategyId: 'P11-anchored-bins-think',
      scenes: [anchoredBibleScene, noScene],
      model: 'mock-gemma-4',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.equal(requests.length, 4)
    assert.ok(requests.every((r) => r.body.chat_template_kwargs?.enable_thinking === true))
    assert.ok(requests.every((r) => r.body.max_tokens === 8192))
    assert.ok(p11.operational.reasoningChars > 0)
    assert.equal(p11.metrics.presence.f1, 1)
    assert.equal(p11.metrics.traps.rejectionRate, 1)
    assert.equal(p11.config.enableThinking, true)

    // 3. P12-anchored-grounded-think
    requests.length = 0
    const p12 = await runStrategyBenchmark({
      strategyId: 'P12-anchored-grounded-think',
      scenes: [anchoredBibleScene, noScene],
      model: 'mock-gemma-4',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    assert.equal(requests.length, 4)
    assert.ok(requests.every((r) => r.body.chat_template_kwargs?.enable_thinking === true))
    assert.ok(requests.every((r) => r.body.max_tokens === 8192))
    assert.ok(requests.every((r) => r.prompt.includes('"ev":"2-4 word cue"')))
    assert.ok(p12.operational.reasoningChars > 0)
    assert.equal(p12.metrics.presence.f1, 1)
    assert.ok(p12.scenes[0].predictions.every((p) => typeof p.ev === 'string' && p.ev.length > 0))

    // 4. P13-fast-extract-think-verify (with deliberate Pass 1 mistakes + 11 claims in extraBatchScene to verify batchSize=10!)
    requests.length = 0
    injectPass1Mistakes = true
    const p13 = await runStrategyBenchmark({
      strategyId: 'P13-fast-extract-think-verify',
      scenes: [anchoredBibleScene, noScene, extraBatchScene],
      model: 'mock-gemma-4',
      url: baseUrl,
      concurrency: 2,
      chatRequestImpl: fastChat,
    })
    const pass1Reqs = requests.filter((r) => !r.prompt.startsWith('Audit each candidate physical person–place claim'))
    const pass2Reqs = requests.filter((r) => r.prompt.startsWith('Audit each candidate physical person–place claim'))

    // Pass 1: 3 windows for anchoredBibleScene (LUK/4 skipped!) + 1 for noScene + 1 for extraBatchScene = 5 calls, all enable_thinking: false
    assert.equal(pass1Reqs.length, 5)
    assert.ok(pass1Reqs.every((r) => r.body.chat_template_kwargs?.enable_thinking === false && r.body.max_tokens === 4096))

    // Pass 2: anchoredBibleScene has 9 physical claims (1 batch), noScene has 4 physical claims (1 batch),
    // extraBatchScene has 11 physical claims -> split at batchSize=10 into 2 batches (10 + 1)! Total = 4 Pass 2 calls!
    assert.equal(pass2Reqs.length, 4)
    assert.ok(pass2Reqs.every((r) => r.body.chat_template_kwargs?.enable_thinking === true && r.body.max_tokens === 8192))
    // Verify non-physical Pass 1 claims (MAT/2/13 future egypt, u3 mentioned-with eirik/bergen) were NOT sent to Pass 2!
    assert.equal(pass2Reqs.some((r) => r.prompt.includes('place=egypt')), false)
    assert.equal(pass2Reqs.some((r) => r.prompt.includes('person=eirik')), false)
    // Verify 4-unit same-prefix context + ">>>" marker in Pass 2 prompt (MRK/1/24 gets MRK/1/9, MRK/1/21, >>> MRK/1/24, MRK/1/25, NOT MRK/7/31).
    const mrkVerify = pass2Reqs.find((r) => r.prompt.includes('>>> [MRK/1/24]'))
    assert.ok(mrkVerify)
    assert.equal(mrkVerify.prompt.includes('[MRK/1/9]'), true)
    assert.equal(mrkVerify.prompt.includes('[MRK/1/25]'), true)
    assert.equal(mrkVerify.prompt.includes('    [MRK/7/31]'), false)

    // Pass 2 repaired both trap mistakes (MRK/1/24 origin-of, u3 roma mentioned-with) AND both flashback frames (u2)!
    assert.equal(p13.metrics.presence.tp, 22)
    assert.equal(p13.metrics.presence.fp, 0)
    assert.equal(p13.metrics.presence.fn, 0)
    assert.equal(p13.metrics.presence.f1, 1)
    assert.equal(p13.metrics.currentOnly.f1, 1)
    assert.equal(p13.metrics.frame.accuracy, 1)
    assert.equal(p13.metrics.flashback.recall, 1)
    assert.equal(p13.metrics.traps.rejectionRate, 1)
    assert.ok(p13.operational.stages['pass1-anchored-nothink'])
    assert.ok(p13.operational.stages['pass2-think-verify'])
    assert.equal(p13.operational.stages['pass1-anchored-nothink'].reasoningChars, 0)
    assert.ok(p13.operational.stages['pass2-think-verify'].reasoningChars > 0)
    assert.equal(p13.config.verifyBatchSize, 10)
    assert.equal(p13.config.enableThinking, false)
    assert.equal(p13.config.verifyEnableThinking, true)

    const md = formatMarkdownReport([p10, p11, p12, p13])
    assert.match(md, /P10-anchored-bins-nothink/)
    assert.match(md, /P11-anchored-bins-think/)
    assert.match(md, /P12-anchored-grounded-think/)
    assert.match(md, /P13-fast-extract-think-verify/)
  })
})
