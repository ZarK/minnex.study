// Tests for scripts/data/enrich-work-relations.mjs:
// - corpus priority queue ordering (Norwegian & English oldest-first -> other languages oldest-first)
// - resurrected demonym/removed-form cleanup
// - paratext & footnote exclusion
// - deterministic sentence-level person–place scoring
// - batched LLM classification + per-(person, place, unit) resumable disk cache
// - end-to-end v2 -> v3 upgrade + CLI dry-run & temp-dir write verification

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { LineCache } from '../scripts/data/build-cache.mjs'
import {
  P10_DEFAULT_OPTIONS,
  buildBookContextTargetWindows,
  buildP10VerifyPrompt,
  buildP10WindowPrompt,
  classifyPlaceHeuristic,
  classifyRelationDeterministic,
  classifyRelationsWithLlm,
  detectBookUnitPlaces,
  dialogueRanges,
  enrichPack,
  extractCoOccurrences,
  extractContextualRelationsWithLlm,
  hasFirstPersonPronoun,
  isInDialogue,
  isParatextDivision,
  isPriorityLanguage,
  openAiChat,
  parseP10RelationsReply,
  parseP10VerifyReply,
  prioritizeWorks,
  pruneResurrectedForms,
  selectWindowPeopleRoster,
  splitSentences,
  windowHasPotentialPerson,
  workPriorityMetadata,
} from '../scripts/data/enrich-work-relations.mjs'
import { readInstalledEdition } from '../scripts/data/work-text.mjs'
import { NAME_PACK_FORMAT_V2, NAME_PACK_FORMAT_V3, unprintedForms, validatePack } from '../server/corpus/work-names.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('prioritizeWorks sorts Norwegian & English oldest-first (BCE -> CE -> modern), then other languages oldest-first', () => {
  assert.equal(isPriorityLanguage('no'), true)
  assert.equal(isPriorityLanguage('nb'), true)
  assert.equal(isPriorityLanguage('nn'), true)
  assert.equal(isPriorityLanguage('nob'), true)
  assert.equal(isPriorityLanguage('en'), true)
  assert.equal(isPriorityLanguage('eng'), true)
  assert.equal(isPriorityLanguage('en-GB'), true)
  assert.equal(isPriorityLanguage('fra'), false)
  assert.equal(isPriorityLanguage('spa'), false)
  assert.equal(isPriorityLanguage('lat'), false)

  const unordered = [
    { workId: 'galdos-trafalgar', language: 'spa', startYear: 1805, endYear: 1805 },
    { workId: 'tacitus-germania', language: 'lat', startYear: 98, endYear: 98 },
    { workId: 'war-and-peace', language: 'eng', startYear: 1805, endYear: 1820 },
    { workId: 'paa-ski-over-gronland', language: 'nob', startYear: 1888, endYear: 1889 },
    { workId: 'norwegian-ancient', language: 'nn', startYear: -199, endYear: -150 },
    { workId: 'an-egyptian-princess', language: 'eng', startYear: -527, endYear: -524 },
    { workId: 'la-dame-de-monsoreau', language: 'fra', startYear: 1578, endYear: 1579 },
    { workId: 'old-greek-work', language: 'grc', startYear: -450, endYear: -420 },
    { workId: 'beowulf', language: 'en', startYear: 500, endYear: 550 },
  ]
  const ordered = prioritizeWorks(unordered)
  assert.deepEqual(ordered.map((w) => w.workId), [
    'an-egyptian-princess', // Tier 0 (eng), -527
    'norwegian-ancient', // Tier 0 (nn), -199
    'beowulf', // Tier 0 (en), 500
    'war-and-peace', // Tier 0 (eng), 1805
    'paa-ski-over-gronland', // Tier 0 (nob), 1888
    'old-greek-work', // Tier 1 (grc), -450
    'tacitus-germania', // Tier 1 (lat), 98
    'la-dame-de-monsoreau', // Tier 1 (fra), 1578
    'galdos-trafalgar', // Tier 1 (spa), 1805
  ])

  // Verify against the actual reviewed packs in the repo.
  const reviewedDir = join(root, 'reviewed-sources', 'work-names')
  const catalogQueue = prioritizeWorks(
    readdirSync(reviewedDir)
      .filter((f) => f.endsWith('.names.json'))
      .map((f) => {
        const workId = f.replace(/\.names\.json$/u, '')
        const pack = JSON.parse(readFileSync(join(reviewedDir, f), 'utf8'))
        return workPriorityMetadata(workId, { pack })
      }),
  )
  assert.equal(catalogQueue[0].workId, 'apollonius-argonautica')
  const milestones = ['apollonius-argonautica', 'an-egyptian-princess', 'arrian-anabasis-of-alexander', 'caesar-gallic-war']
  const positions = milestones.map((id) => catalogQueue.findIndex((item) => item.workId === id))
  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(positions[i] >= 0, `${milestones[i]} must appear in catalogQueue`)
    if (i > 0) assert.ok(positions[i - 1] < positions[i], `${milestones[i - 1]} must precede ${milestones[i]}`)
  }
  const noIdx = catalogQueue.findIndex((item) => item.workId === 'paa-ski-over-gronland')
  const latIdx = catalogQueue.findIndex((item) => item.workId === 'tacitus-germania')
  assert.ok(noIdx >= 0 && latIdx >= 0 && noIdx < latIdx, 'Norwegian work must run before Latin/other-language works')
})

test('pruneResurrectedForms drops resurrected single-form demonyms while preserving multi-form people', () => {
  const pack = {
    people: [
      { key: 'spartan', label: 'Spartan', matchNames: ['Spartan'], units: ['b1/c1/1'], kind: 'person', confidence: 'none', rule: 'mined' },
      { key: 'athenian', label: 'Athenian', matchNames: ['Athenian'], units: ['b1/c1/1'], kind: 'person', confidence: 'none', rule: 'mined' },
      {
        key: 'dartagnan',
        label: 'd’Artagnan',
        matchNames: ['d’Artagnan', 'Béarnais'],
        notNames: ['Béarnais wine'],
        units: ['b1/c1/1'],
        kind: 'person',
        confidence: 'none',
        rule: 'read',
      },
    ],
    places: [],
    events: [],
    groups: [],
    removed: [
      { label: 'Spartan', kind: 'a title on its own' },
      { label: 'Athenian', kind: 'a title on its own' },
      { label: 'Béarnais', kind: 'a title on its own' },
    ],
  }
  const { pack: cleaned, removedEntries, prunedForms } = pruneResurrectedForms(pack)
  assert.deepEqual(cleaned.people.map((p) => p.key), ['dartagnan'])
  assert.deepEqual(cleaned.people[0].matchNames, ['d’Artagnan'])
  assert.equal(cleaned.people[0].notNames, undefined, 'dangling notNames referencing pruned form are removed')
  assert.deepEqual(removedEntries.map((e) => e.label).sort(), ['Athenian', 'Spartan'])
  assert.equal(prunedForms.length, 1)
  assert.deepEqual(prunedForms[0].forms, ['Béarnais'])
})

test('splitSentences and classifyRelationDeterministic separate travels-to, located-at, origin-of, and mentioned-with', () => {
  const text = 'Mr. Phanes sailed to Samos at dawn. Phanes dwelt in Sais for a year. My name is Phanes, and Athens is my home. “If Phanes would ever visit Crete, the gods of Egypt might watch.”'
  const sentences = splitSentences(text)
  assert.equal(sentences.length, 4, 'Mr. does not trigger a false sentence break')
  assert.equal(sentences[0].text, 'Mr. Phanes sailed to Samos at dawn.')

  const quotes = dialogueRanges(text)
  assert.equal(isInDialogue(quotes, text.indexOf('Crete'), text.indexOf('Crete') + 5), true)
  assert.equal(isInDialogue(quotes, text.indexOf('Samos'), text.indexOf('Samos') + 5), false)

  const check = (sentenceIdx, person, place) => {
    const sent = sentences[sentenceIdx]
    const pStart = text.indexOf(person, sent.start)
    const lStart = text.indexOf(place, sent.start)
    return classifyRelationDeterministic(
      text,
      sent,
      { start: pStart, end: pStart + person.length },
      { start: lStart, end: lStart + place.length },
      { sameSentence: true, inDialogue: isInDialogue(quotes, lStart, lStart + place.length) },
    )
  }

  assert.equal(check(0, 'Phanes', 'Samos').role, 'travels-to')
  assert.equal(check(1, 'Phanes', 'Sais').role, 'located-at')
  assert.equal(check(2, 'Phanes', 'Athens').role, 'origin-of')
  assert.equal(check(3, 'Phanes', 'Crete').role, 'mentioned-with')
  assert.equal(check(3, 'Phanes', 'Egypt').role, 'mentioned-with')

  // Cross-sentence paragraph co-occurrence stays mentioned-with.
  const cross = classifyRelationDeterministic(text, sentences[0], { start: 4, end: 10 }, { start: 50, end: 54 }, { sameSentence: false, inDialogue: false })
  assert.equal(cross.role, 'mentioned-with')
})

test('classifyRelationsWithLlm batches prompts, caches per-(person, place, unit), resumes without repeating cached calls, and stores zero text quotes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enrich-llm-cache-'))
  try {
    const cacheFile = join(dir, 'relations.jsonl')
    const books = [
      {
        slug: 'b1/c1',
        units: [
          { unit: '1', text: 'Phanes sailed from Samos to Sais.' },
          { unit: '2', text: 'Amasis of Egypt greeted Phanes in Sais.' },
        ],
      },
    ]
    const people = [
      { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'] },
      { key: 'amasis', label: 'Amasis', matchNames: ['Amasis'] },
    ]
    const places = [
      { key: 'samos', label: 'Samos', matchNames: ['Samos'] },
      { key: 'sais', label: 'Sais', matchNames: ['Sais'] },
      { key: 'egypt', label: 'Egypt', matchNames: ['Egypt'] },
    ]
    const candidates = extractCoOccurrences(books, people, places)
    assert.ok(candidates.length >= 4)

    // First run: fail on second batch to simulate interruption halfway through.
    let firstRunCalls = 0
    const first = await classifyRelationsWithLlm(candidates, {
      model: 'test-model',
      cache: new LineCache(cacheFile),
      batchSize: 2,
      ask: async () => {
        firstRunCalls += 1
        if (firstRunCalls === 1) {
          return JSON.stringify({
            relations: [
              { id: 0, role: 'travels-to', confidence: 'high' },
              { id: 1, role: 'travels-to', confidence: 'high' },
            ],
          })
        }
        throw new Error('simulated GPU interruption')
      },
    })
    assert.equal(first.stats.cachedHits, 0)
    assert.ok(first.stats.fallbackCount >= 2)

    // Second run on same cache file (even with a different batchSize): skips the 2 cached items immediately!
    let secondRunCalls = 0
    const second = await classifyRelationsWithLlm(candidates, {
      model: 'test-model',
      cache: new LineCache(cacheFile),
      batchSize: 10,
      ask: async (prompt) => {
        secondRunCalls += 1
        const count = (prompt.match(/^\d+\. Person:/gmu) ?? []).length
        return JSON.stringify({
          relations: Array.from({ length: count }, (_, id) => ({ id, role: 'located-at', confidence: 'medium' })),
        })
      },
    })
    assert.equal(second.stats.cachedHits, 2, 'previously cached pairs resume without calling LLM again')
    assert.equal(secondRunCalls, 1, 'only remaining uncached pairs are sent to LLM in a single batch')
    assert.equal(second.stats.fallbackCount, 0)
    // Verify ZERO raw text/excerpt fields in returned relations.
    for (const rel of second.relations) {
      assert.deepEqual(Object.keys(rel).sort(), ['confidence', 'end', 'person', 'place', 'role', 'sentence', 'start', 'unit'])
      assert.equal(typeof rel.sentence, 'number')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('enrichPack upgrades a v2 pack to valid v3, excluding paratext, footnotes, and resurrected demonyms', async () => {
  const v2 = {
    format: NAME_PACK_FORMAT_V2,
    workId: 'test-novel',
    editionId: 'test-edition',
    builder: { id: 'memex-work-names', version: 2 },
    model: { id: 'gemma-4-26b-a4b-it', via: 'Memex Node' },
    data: [{ id: 'wikidata', version: 'items as read on or before 2026-12-15', rights: 'CC0 1.0', attribution: 'Wikidata contributors.', url: 'https://www.wikidata.org/' }],
    builtAt: '2026-12-15',
    setting: { startYear: -527, endYear: -524 },
    counts: { people: 4, places: 4, events: 0, groups: 0, identified: 1, located: 3 },
    quality: {
      method: 'three chapters read independently',
      chapters: ['b1/c1', 'b1/c2', 'b1/c3'],
      reference: { names: 10, recurring: 5 },
      coverage: 0.95,
      correctness: 0.98,
      checkedEntries: 8,
    },
    people: [
      { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'], units: ['preface-to-the-second-german-edition/1', 'b1/c1/1', 'b1/c2/1'], kind: 'person', identity: { qid: 'Q1405600' }, confidence: 'high', rule: 'read' },
      { key: 'spartan', label: 'Spartan', matchNames: ['Spartan'], units: ['b1/c1/1'], kind: 'person', confidence: 'none', rule: 'mined' },
      { key: 'georg-ebers', label: 'Georg Ebers', matchNames: ['Georg Ebers'], units: ['preface-to-the-second-german-edition/1'], kind: 'person', confidence: 'none', rule: 'read' },
      { key: 'herodotus', label: 'Herodotus', matchNames: ['Herodotus'], units: ['b1/c1/1'], kind: 'person', confidence: 'none', rule: 'read' },
    ],
    places: [
      { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['b1/c1/1'], kind: 'place', identity: { qid: 'Q381038' }, point: { lon: 30.77, lat: 30.96, featureId: 'wikidata:Q381038', source: 'wikidata' }, confidence: 'medium', rule: 'located' },
      { key: 'nile', label: 'Nile', matchNames: ['Nile'], units: ['b1/c2/1'], kind: 'place', identity: { qid: 'Q3392' }, point: { lon: 32.5, lat: 15.64, featureId: 'wikidata:Q3392', source: 'wikidata' }, confidence: 'medium', rule: 'located' },
      { key: 'egypt', label: 'Egypt', matchNames: ['Egypt'], units: ['b1/c2/1'], kind: 'place', identity: { qid: 'Q79' }, point: { lon: 29, lat: 27, featureId: 'wikidata:Q79', source: 'wikidata' }, confidence: 'medium', rule: 'located' },
      { key: 'leipzig', label: 'Leipzig', matchNames: ['Leipzig'], units: ['preface-to-the-second-german-edition/1'], kind: 'place', confidence: 'none', rule: 'read' },
    ],
    events: [],
    groups: [],
    removed: [{ label: 'Spartan', kind: 'a title on its own' }],
  }
  const parsed = {
    books: [
      { slug: 'preface-to-the-second-german-edition', title: 'Preface to the Second German Edition', paratext: true, units: [{ unit: '1', text: 'Georg Ebers wrote of Phanes in Leipzig.' }] },
      { slug: 'b1/c1', title: 'Chapter 1', units: [{ unit: '1', text: 'Phanes dwelt in Sais with a Spartan guard.', footnotes: ['Herodotus records this in Book II.'] }] },
      { slug: 'b1/c2', title: 'Chapter 2', units: [{ unit: '1', text: 'Phanes sailed across the Nile to leave Egypt.' }] },
    ],
  }

  assert.equal(isParatextDivision(parsed.books[0]), true)
  assert.equal(isParatextDivision(parsed.books[1]), false)
  assert.equal(classifyPlaceHeuristic(v2.places[1]), 'river')
  assert.equal(classifyPlaceHeuristic(v2.places[2]), 'country')
  assert.equal(classifyPlaceHeuristic(v2.places[0]), 'site')

  const { pack: v3, metrics } = await enrichPack(v2, { parsed, skipLlm: true })
  assert.equal(v3.format, NAME_PACK_FORMAT_V3)
  assert.equal(v3.paratextExcluded, true)
  assert.deepEqual(validatePack(v3), [])
  assert.deepEqual(unprintedForms(v3, parsed.books), [])
  assert.deepEqual(v3.people.map((p) => p.key), ['phanes'], 'Spartan (resurrected), Georg Ebers (preface-only), and Herodotus (footnote-only) are all gone')
  assert.deepEqual(v3.places.map((p) => p.key), ['sais', 'nile', 'egypt'], 'Leipzig (preface-only) is gone')
  assert.equal(v3.places.find((p) => p.key === 'nile').spatialRole, 'river')
  assert.equal(v3.places.find((p) => p.key === 'nile').approximate, true)
  assert.equal(v3.places.find((p) => p.key === 'egypt').spatialRole, 'country')
  assert.equal(v3.places.find((p) => p.key === 'egypt').approximate, true)
  assert.equal(v3.places.find((p) => p.key === 'sais').spatialRole, 'site')
  assert.equal(v3.places.find((p) => p.key === 'sais').approximate, undefined)
  assert.equal(v3.relations.find((r) => r.place === 'sais')?.role, 'located-at')
  assert.equal(v3.relations.find((r) => r.place === 'nile')?.role, 'travels-to')
  assert.equal(metrics.removedResurrectedEntries.length, 1)
  assert.equal(metrics.paratextDivisionsSkipped.length, 1)
})

test('CLI --list-order and --work an-egyptian-princess --skip-llm --dry-run (and --out staging write) run cleanly', () => {
  const script = join(root, 'scripts', 'data', 'enrich-work-relations.mjs')
  const orderOut = execFileSync(process.execPath, [script, '--list-order'], { encoding: 'utf8' })
  assert.match(orderOut, /1\. \[NO\/EN\] eng\s+1301 BCE–1291 BCE\s+apollonius-argonautica/u)
  assert.match(orderOut, /\[NO\/EN\] eng\s+528 BCE–525 BCE\s+an-egyptian-princess/u)
  assert.match(orderOut, /\[NO\/EN\] nob\s+1888 CE–1889 CE\s+paa-ski-over-gronland/u)
  assert.match(orderOut, /\[OTHER\] lat\s+98 CE–98 CE\s+tacitus-germania/u)

  const staging = mkdtempSync(join(tmpdir(), 'v3-staging-'))
  try {
    const sourcePack = JSON.parse(readFileSync(join(root, 'reviewed-sources', 'work-names', 'an-egyptian-princess.names.json'), 'utf8'))
    const out = execFileSync(process.execPath, [script, '--work', 'an-egyptian-princess', '--skip-llm', '--out', staging], { encoding: 'utf8' })
    assert.match(out, /validatePack=OK/u)
    if (sourcePack.format === NAME_PACK_FORMAT_V2) {
      assert.match(out, /person:Athenian/u)
      assert.match(out, /person:Spartan/u)
    }
    assert.match(out, /Phanes \(phanes\):/u)
    const written = JSON.parse(readFileSync(join(staging, 'an-egyptian-princess.names.json'), 'utf8'))
    assert.equal(written.format, NAME_PACK_FORMAT_V3)
    assert.equal(written.paratextExcluded, true)
    assert.deepEqual(validatePack(written), [])
    assert.ok(written.relations.length > 0)
    assert.equal(written.people.some((p) => p.label === 'Spartan' || p.label === 'Athenian'), false)
    assert.equal(written.places.find((p) => p.key === 'nile')?.spatialRole, 'river')
    assert.equal(written.places.find((p) => p.key === 'nile')?.approximate, true)
    assert.equal(written.places.find((p) => p.key === 'egypt')?.spatialRole, 'country')
    assert.equal(written.places.find((p) => p.key === 'egypt')?.approximate, true)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
})

// ---- P10 / P10v contextual sliding-window tests & work-text.mjs kransen.txt tests ---------------------------

async function withMockChatServer(handler, run) {
  const server = http.createServer(handler)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  try {
    return await run(baseUrl)
  } finally {
    await new Promise((done) => server.close(done))
  }
}

test('buildBookContextTargetWindows respects division boundaries, maxTargetUnits/maxTargetWords, and skips paratext', () => {
  const books = [
    { slug: 'preface', paratext: true, units: [{ unit: '1', text: 'Preface by the editor.' }] },
    {
      slug: 'b1/c1',
      units: Array.from({ length: 11 }, (_, i) => ({
        unit: String(i + 1),
        text: `Chapter one paragraph ${i + 1} with several words.`,
      })),
    },
    {
      slug: 'b1/c2',
      units: [
        { unit: '1', text: 'Chapter two opening paragraph.' },
        { unit: '2', text: 'Chapter two second paragraph.' },
      ],
    },
  ]

  const windows = buildBookContextTargetWindows(books, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 4 })
  assert.equal(windows.length, 3)
  // Window 0: b1/c1 units 1..8, 0 context.
  assert.equal(windows[0].chapterSlug, 'b1/c1')
  assert.equal(windows[0].contextUnits.length, 0)
  assert.equal(windows[0].targetUnits.length, 8)
  assert.equal(windows[0].targetUnits[0].id, 'b1/c1/1')
  assert.equal(windows[0].targetUnits[7].id, 'b1/c1/8')
  // Window 1: b1/c1 units 9..11, 4 preceding context units (5..8) from the SAME chapter.
  assert.equal(windows[1].chapterSlug, 'b1/c1')
  assert.deepEqual(windows[1].contextUnits.map((u) => u.id), ['b1/c1/5', 'b1/c1/6', 'b1/c1/7', 'b1/c1/8'])
  assert.deepEqual(windows[1].targetUnits.map((u) => u.id), ['b1/c1/9', 'b1/c1/10', 'b1/c1/11'])
  // Window 2: b1/c2 starts fresh with 0 context units (never leaks across chapter boundary!).
  assert.equal(windows[2].chapterSlug, 'b1/c2')
  assert.equal(windows[2].contextUnits.length, 0)
  assert.deepEqual(windows[2].targetUnits.map((u) => u.id), ['b1/c2/1', 'b1/c2/2'])

  // Word-count split check (maxTargetWords: 12 splits 7-word paragraphs to 1 per window).
  const tight = buildBookContextTargetWindows([books[1]], { maxTargetUnits: 8, maxTargetWords: 12, contextUnits: 2 })
  assert.equal(tight.length, 11)
  assert.deepEqual(tight[2].contextUnits.map((u) => u.id), ['b1/c1/1', 'b1/c1/2'])
})

test('P10_DEFAULT_OPTIONS uses wider default packing (12 units / 1200 words / 3 context) while remaining overridable', () => {
  assert.equal(P10_DEFAULT_OPTIONS.maxTargetUnits, 12)
  assert.equal(P10_DEFAULT_OPTIONS.maxTargetWords, 1200)
  assert.equal(P10_DEFAULT_OPTIONS.contextUnits, 3)
  assert.equal(P10_DEFAULT_OPTIONS.skipZeroPeopleWindows, true)

  const books = [
    {
      slug: 'b1/c1',
      units: Array.from({ length: 16 }, (_, i) => ({
        unit: String(i + 1),
        text: `Paragraph ${i + 1} with twenty words of calm travel prose across ancient rivers and fertile valleys toward distant mountain cities today.`,
      })),
    },
  ]

  // Default packing: 16 short units pack into 2 windows (12 + 4) with 3 context units on window 1.
  const defaultWins = buildBookContextTargetWindows(books)
  assert.equal(defaultWins.length, 2)
  assert.equal(defaultWins[0].targetUnits.length, 12)
  assert.equal(defaultWins[0].contextUnits.length, 0)
  assert.deepEqual(defaultWins[1].contextUnits.map((u) => u.id), ['b1/c1/10', 'b1/c1/11', 'b1/c1/12'])
  assert.deepEqual(defaultWins[1].targetUnits.map((u) => u.id), ['b1/c1/13', 'b1/c1/14', 'b1/c1/15', 'b1/c1/16'])

  // Word-limit split at default 1200 words (each unit is 500 words -> 2 units = 1000 <= 1200, 3rd splits).
  const bigUnits = [
    {
      slug: 'b2/c1',
      units: Array.from({ length: 5 }, (_, i) => ({
        unit: String(i + 1),
        text: Array.from({ length: 500 }, () => 'word').join(' '),
      })),
    },
  ]
  const wordSplitDefault = buildBookContextTargetWindows(bigUnits)
  assert.deepEqual(wordSplitDefault.map((w) => w.targetUnits.length), [2, 2, 1])
  assert.equal(wordSplitDefault[1].contextUnits.length, 2, 'window 1 gets all 2 preceding units (< default 3)')
  assert.equal(wordSplitDefault[2].contextUnits.length, 3, 'window 2 caps context at default 3 preceding units')

  // Explicit override back to 8/750/4 works identically.
  const narrowOverride = buildBookContextTargetWindows(bigUnits, { maxTargetUnits: 8, maxTargetWords: 750, contextUnits: 4 })
  assert.deepEqual(narrowOverride.map((w) => w.targetUnits.length), [1, 1, 1, 1, 1])
  assert.equal(narrowOverride[4].contextUnits.length, 4)
})

test('extractContextualRelationsWithLlm safely skips pure-geography zero-people windows while preserving memoirs, biographies, and chapter pronoun continuations', async () => {
  // Helper sanity: case-sensitive English "I" vs Norwegian preposition "i".
  assert.equal(hasFirstPersonPronoun('I sailed from Sais at dawn.'), true)
  assert.equal(hasFirstPersonPronoun('Vi drog fra Bergen mot øst.'), true)
  assert.equal(hasFirstPersonPronoun('Byen ligger i Egypt ved Nilen.'), false, 'Norwegian preposition "i" is not English first-person "I"')
  assert.equal(hasFirstPersonPronoun('The river flows across Egypt to Memphis.'), false)
  assert.equal(typeof windowHasPotentialPerson, 'function')

  const books = [
    // Chapter 1: pure geography — places present, ZERO people in chapter, ZERO first-person pronouns -> SKIPPED!
    {
      slug: 'b1/geo',
      title: 'Description of the Nile Valley',
      units: [
        { unit: '1', text: 'The Nile flows northward through Egypt past Memphis and Sais toward the sea.' },
        { unit: '2', text: 'Fertile plains surround Sais and Memphis in every season.' },
      ],
    },
    // Chapter 2: first-person memoir — ZERO named people in chapter, but "We"/"I" present -> PRESERVED!
    {
      slug: 'b1/memoir',
      title: 'The Voyage North',
      units: [
        { unit: '1', text: 'At dawn we departed from Sais and sailed down the Nile to Memphis.' },
      ],
    },
    // Chapter 3: biography chapter whose subject appears only in the chapter title -> PRESERVED!
    {
      slug: 'b1/bio',
      title: 'Life of Phanes',
      units: [
        { unit: '1', text: 'He departed from Sais at dawn and reached Memphis by nightfall.' },
      ],
    },
    // Chapter 4: person named in window 0 (unit 1), pronoun continuation in window 1 (unit 4) -> BOTH PRESERVED!
    {
      slug: 'b1/cont',
      title: 'The Journey',
      units: [
        { unit: '1', text: 'Phanes rested in Sais before setting out.' },
        { unit: '2', text: 'The road was quiet and empty.' },
        { unit: '3', text: 'Rain fell throughout the afternoon.' },
        { unit: '4', text: 'At dusk he arrived at Memphis.' },
      ],
    },
  ]
  const people = [
    { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'], units: ['b1/cont/1'] },
  ]
  const places = [
    { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['b1/geo/1', 'b1/geo/2', 'b1/memoir/1', 'b1/bio/1', 'b1/cont/1'] },
    { key: 'memphis', label: 'Memphis', matchNames: ['Memphis'], units: ['b1/geo/1', 'b1/geo/2', 'b1/memoir/1', 'b1/bio/1', 'b1/cont/4'] },
    { key: 'nile', label: 'Nile', matchNames: ['Nile'], units: ['b1/geo/1', 'b1/memoir/1'] },
    { key: 'egypt', label: 'Egypt', matchNames: ['Egypt'], units: ['b1/geo/1'] },
  ]

  const calledPrompts = []
  const ask = async (prompt) => {
    calledPrompts.push(prompt)
    if (prompt.includes('[b1/memoir/1')) {
      return JSON.stringify({
        r: [
          { u: 'b1/memoir/1', p: 'phanes', l: 'sais', role: 'departed-from', f: 'current', s: 1 },
          { u: 'b1/memoir/1', p: 'phanes', l: 'memphis', role: 'arrived-at', f: 'current', s: 2 },
        ],
      })
    }
    if (prompt.includes('[b1/bio/1')) {
      return JSON.stringify({
        r: [{ u: 'b1/bio/1', p: 'phanes', l: 'memphis', role: 'arrived-at', f: 'current', s: 1 }],
      })
    }
    if (prompt.includes('[b1/cont/4')) {
      return JSON.stringify({
        r: [{ u: 'b1/cont/4', p: 'phanes', l: 'memphis', role: 'arrived-at', f: 'current', s: 1 }],
      })
    }
    return '{"r":[]}'
  }

  // With maxTargetUnits: 2, contextUnits: 1 so b1/cont splits into [1,2] and [3,4] where [3,4] + ctx[2] has NO explicit name,
  // testing that earlier same-chapter mention in b1/cont/1 preserves window [3,4]!
  const res = await extractContextualRelationsWithLlm(books, people, places, {
    ask,
    model: 'test-model',
    maxTargetUnits: 2,
    contextUnits: 1,
    concurrency: 1,
  })

  assert.equal(res.stats.totalWindows, 5)
  assert.equal(res.stats.skippedZeroPlaceWindows, 0)
  assert.equal(res.stats.skippedZeroPeopleWindows, 1, 'pure-geography chapter b1/geo skipped')
  assert.equal(res.stats.activeWindows, 4)
  assert.equal(calledPrompts.some((p) => p.includes('[b1/geo/1')), false, 'b1/geo never sent to LLM')
  assert.equal(calledPrompts.some((p) => p.includes('[b1/memoir/1')), true, 'first-person memoir preserved')
  assert.equal(calledPrompts.some((p) => p.includes('[b1/bio/1')), true, 'biography chapter title preserved')
  assert.equal(calledPrompts.some((p) => p.includes('[b1/cont/4')), true, 'same-chapter pronoun continuation preserved')
  assert.equal(res.relations.length, 4)

  // Explicit opt-out (`skipZeroPeopleWindows: false`) runs all 5 windows including b1/geo.
  calledPrompts.length = 0
  const optOut = await extractContextualRelationsWithLlm(books, people, places, {
    ask,
    model: 'test-model',
    maxTargetUnits: 2,
    contextUnits: 1,
    skipZeroPeopleWindows: false,
    concurrency: 1,
  })
  assert.equal(optOut.stats.skippedZeroPeopleWindows, 0)
  assert.equal(optOut.stats.activeWindows, 5)
  assert.equal(calledPrompts.some((p) => p.includes('[b1/geo/1')), true)
})

test('detectBookUnitPlaces combines pack units with surface/alias fallback, respects notNames, and rejects lowercase common nouns', () => {
  const units = [
    { id: 'c1/1', book: 'c1', text: 'Vi drog fra Bergens havn mot Grønlands kyst.' },
    { id: 'c1/2', book: 'c1', text: 'He took a warm bath after reading in March.' },
    { id: 'c1/3', book: 'c1', text: 'They passed Ostia Antica before entering Ostia, and went up to Hierusalem.' },
    { id: 'c1/4', book: 'c1', text: 'Near Ostia Antica nothing stirred.' },
    { id: 'c1/5', book: 'c1', text: 'They rested quietly without naming any town.' },
  ]
  const places = [
    { key: 'bergen', label: 'Bergen', matchNames: ['Bergen'], units: [] },
    { key: 'gronland', label: 'Grønland', matchNames: ['Grønland'], units: [] },
    { key: 'bath', label: 'Bath', matchNames: ['Bath'], units: [] },
    { key: 'ostia', label: 'Ostia', matchNames: ['Ostia'], notNames: ['Ostia Antica'], units: [] },
    { key: 'jerusalem', label: 'Jerusalem', matchNames: ['Jerusalem'], units: [] },
    { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['c1/5'] },
  ]

  const detected = detectBookUnitPlaces(units, places)
  assert.deepEqual(detected.get('c1/1'), ['bergen', 'gronland'], 'Norwegian genitive -s forms match cleanly in reading order')
  assert.deepEqual(detected.get('c1/2'), [], 'lowercase common noun "bath" never falsely triggers place "Bath"')
  assert.deepEqual(detected.get('c1/3'), ['ostia', 'jerusalem'], 'standalone Ostia matches despite Ostia Antica earlier, and Hierusalem maps to jerusalem')
  assert.deepEqual(detected.get('c1/4'), [], 'Ostia inside notName "Ostia Antica" is suppressed')
  assert.deepEqual(detected.get('c1/5'), ['sais'], 'authoritative pack.places[].units attestation is preserved')
})

test('selectWindowPeopleRoster preserves target people, context people, top protagonists, and recent chapter antecedents within cap', () => {
  const people = Array.from({ length: 50 }, (_, i) => ({
    key: `person-${i}`,
    label: `Person ${i}`,
    matchNames: [`Person ${i}`],
    units: Array.from({ length: i === 0 ? 40 : i === 1 ? 30 : i === 2 ? 20 : 1 }, (_, j) => `c9/${j}`),
  }))
  const chapterUnits = [
    { id: 'c1/1', book: 'c1', text: '' },
    { id: 'c1/2', book: 'c1', text: '' },
    { id: 'c1/3', book: 'c1', text: '' },
    { id: 'c1/4', book: 'c1', text: '' },
  ]
  const unitPeople = new Map([
    ['c1/1', new Set(['person-40'])],
    ['c1/2', new Set(['person-41'])],
    ['c1/3', new Set(['person-42'])],
    ['c1/4', new Set(['person-43'])],
  ])
  const personUnits = new Map(people.map((p) => [p.key, new Set(p.units)]))
  const win = {
    chapterSlug: 'c1',
    chapterStartIndex: 3,
    contextUnits: [chapterUnits[2]],
    targetUnits: [chapterUnits[3]],
  }

  const roster = selectWindowPeopleRoster(win, people, {
    chapterUnits,
    unitPeople,
    personUnits,
    maxPeoplePerWindow: 12,
    minProtagonists: 3,
  })
  assert.equal(roster.length, 12)
  const keys = roster.map((p) => p.key)
  assert.equal(keys[0], 'person-43', 'target-unit person comes first')
  assert.ok(keys.includes('person-42'), 'context-unit person included')
  assert.ok(keys.includes('person-0') && keys.includes('person-1') && keys.includes('person-2'), 'top book protagonists included for pronoun resolution')
  assert.ok(keys.includes('person-41') && keys.includes('person-40'), 'preceding same-chapter antecedents included')
})

test('extractContextualRelationsWithLlm (P10) sends enable_thinking:false, anchors places, skips zero-place windows, filters hallucinations/noise, and resumes cache', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'p10-window-test-'))
  try {
    const cacheFile = join(dir, 'relations-p10.jsonl')
    const books = [
      {
        slug: 'b1/c1',
        units: [
          { unit: '1', text: 'Phanes met Amasis at the harbor.' },
          { unit: '2', text: 'The next dawn he departed from Sais across the Nile to Memphis, though Amasis spoke of Babylon.' },
          { unit: '3', text: 'They rested quietly until evening.' },
        ],
      },
      {
        slug: 'b1/c2',
        units: [
          { unit: '1', text: 'A long quiet chapter with zero place mentions.' },
          { unit: '2', text: 'Still no places named here at all.' },
        ],
      },
      {
        slug: 'b1/c3',
        units: [
          { unit: '1', text: 'Amasis of Egypt greeted Phanes in Sais and planned to march to Babylon.' },
        ],
      },
    ]
    const people = [
      { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'], units: ['b1/c1/1', 'b1/c3/1'] },
      { key: 'amasis', label: 'Amasis', matchNames: ['Amasis'], units: ['b1/c1/1', 'b1/c1/2', 'b1/c3/1'] },
    ]
    const places = [
      { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['b1/c1/2', 'b1/c3/1'] },
      { key: 'nile', label: 'Nile', matchNames: ['Nile'], units: ['b1/c1/2'] },
      { key: 'memphis', label: 'Memphis', matchNames: ['Memphis'], units: ['b1/c1/2'] },
      { key: 'babylon', label: 'Babylon', matchNames: ['Babylon'], units: ['b1/c1/2', 'b1/c3/1'] },
      { key: 'egypt', label: 'Egypt', matchNames: ['Egypt'], units: ['b1/c3/1'] },
    ]

    const seenRequests = []
    let failSecondWindow = true

    await withMockChatServer((req, res) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        seenRequests.push(body)
        const prompt = body.messages[0].content
        if (prompt.includes('[b1/c1/2 | places: sais, nile, memphis, babylon]')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  r: [
                    // Valid multi-leg pronoun-resolved journey for Phanes:
                    { u: 'b1/c1/2', p: 'phanes', l: 'sais', role: 'departed-from', f: 'current', s: 1 },
                    { u: 'b1/c1/2', p: 'phanes', l: 'nile', role: 'passes-through', f: 'current', s: 2 },
                    { u: 'b1/c1/2', p: 'phanes', l: 'memphis', role: 'arrived-at', f: 'current', s: 3 },
                    // Explicit reject bin (mentioned-with): should be omitted from stored compact pack!
                    { u: 'b1/c1/2', p: 'amasis', l: 'babylon', role: 'mentioned-with', f: 'current', s: 1 },
                    // Hallucinated place NOT anchored in b1/c1/2 (egypt) — MUST be dropped deterministically!
                    { u: 'b1/c1/2', p: 'phanes', l: 'egypt', role: 'located-at', f: 'current', s: 4 },
                    // Hallucinated emission on [no places] unit b1/c1/3 — MUST be dropped deterministically!
                    { u: 'b1/c1/3', p: 'phanes', l: 'memphis', role: 'located-at', f: 'current', s: 1 },
                  ],
                }),
              },
            }],
          }))
          return
        }
        if (prompt.includes('[b1/c3/1 | places: egypt, sais, babylon]')) {
          if (failSecondWindow) {
            res.writeHead(400, { 'content-type': 'text/plain' })
            res.end('simulated interruption on window 2')
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  r: [
                    { u: 'b1/c3/1', p: 'amasis', l: 'egypt', role: 'origin-of', f: 'current', s: 1 },
                    { u: 'b1/c3/1', p: 'amasis', l: 'sais', role: 'located-at', f: 'current', s: 2 },
                    { u: 'b1/c3/1', p: 'phanes', l: 'sais', role: 'located-at', f: 'current', s: 1 },
                    // Explicit future reject bin — MUST be omitted from stored compact pack!
                    { u: 'b1/c3/1', p: 'amasis', l: 'babylon', role: 'arrived-at', f: 'future', s: 3 },
                  ],
                }),
              },
            }],
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: '{"r":[]}' } }] }))
      })
    }, async (baseUrl) => {
      // First run: window 0 (b1/c1) succeeds and caches; b1/c2 skipped (zero places!); window 2 (b1/c3) fails and falls back.
      const run1 = await extractContextualRelationsWithLlm(books, people, places, {
        url: baseUrl,
        model: 'gemma-4-31b-it',
        cache: new LineCache(cacheFile),
        workTitle: 'An Egyptian Princess',
        language: 'English',
        setting: { startYear: -527, endYear: -524 },
        concurrency: 1,
      })

      assert.equal(run1.stats.totalWindows, 3)
      assert.equal(run1.stats.activeWindows, 2, 'zero-place chapter b1/c2 skipped completely')
      assert.equal(run1.stats.skippedZeroPlaceWindows, 1)
      assert.equal(run1.stats.fallbackWindows, 1)
      assert.equal(seenRequests.length, 2)
      // Verify critical chat_template_kwargs: { enable_thinking: false } on every request!
      for (const body of seenRequests) {
        assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false })
        assert.equal(body.model, 'gemma-4-31b-it')
        assert.equal(body.temperature, 0)
      }
      // Verify P10 prompt structure: inline place tags, [no places], all 7 rules, and zero-leakage examples.
      const firstPrompt = seenRequests[0].messages[0].content
      assert.match(firstPrompt, /\[b1\/c1\/1 \| no places\]/u)
      assert.match(firstPrompt, /\[b1\/c1\/2 \| places: sais, nile, memphis, babylon\]/u)
      assert.match(firstPrompt, /\[b1\/c1\/3 \| no places\]/u)
      assert.match(firstPrompt, /1\. Strict place anchoring:/u)
      assert.match(firstPrompt, /6\. `current` memoir\/storyline vs `flashback` recollection:/u)
      assert.match(firstPrompt, /Examples \(fictional\):/u)

      // Second run on the SAME relations-p10.jsonl cache: window 0 hits cache (0 calls), only window 2 runs!
      seenRequests.length = 0
      failSecondWindow = false
      const run2 = await extractContextualRelationsWithLlm(books, people, places, {
        url: baseUrl,
        model: 'gemma-4-31b-it',
        cache: new LineCache(cacheFile),
        workTitle: 'An Egyptian Princess',
        language: 'English',
        setting: { startYear: -527, endYear: -524 },
        concurrency: 1,
      })
      assert.equal(seenRequests.length, 1, 'window 0 served directly from relations-p10.jsonl cache')
      assert.equal(run2.stats.cachedWindowHits, 1)
      assert.equal(run2.stats.pass1LlmCalls, 1)
      assert.equal(run2.stats.fallbackWindows, 0)
      assert.equal(run2.stats.omittedNoiseCount, 2, 'mentioned-with and future reject bins cleanly omitted')

      assert.deepEqual(
        run2.relations.map((r) => [r.unit, r.person, r.place, r.role, r.frame, r.seq]),
        [
          ['b1/c1/2', 'phanes', 'sais', 'departed-from', 'current', 1],
          ['b1/c1/2', 'phanes', 'nile', 'passes-through', 'current', 2],
          ['b1/c1/2', 'phanes', 'memphis', 'arrived-at', 'current', 3],
          ['b1/c3/1', 'amasis', 'egypt', 'origin-of', 'current', 1],
          ['b1/c3/1', 'amasis', 'sais', 'located-at', 'current', 2],
          ['b1/c3/1', 'phanes', 'sais', 'located-at', 'current', 1],
        ],
      )

      // Strict zero-prose check on every returned relation.
      for (const rel of run2.relations) {
        assert.deepEqual(Object.keys(rel).sort(), ['confidence', 'frame', 'person', 'place', 'role', 'seq', 'unit'])
      }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('extractContextualRelationsWithLlm with --verify (P10v) audits physical claims in Pass 2, demotes traps, and caches Pass 2 batches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'p10v-verify-test-'))
  try {
    const cacheFile = join(dir, 'relations-p10.jsonl')
    const books = [
      {
        slug: 'b1/c1',
        units: [
          { unit: '1', text: 'Phanes sat in the hall at Sais.' },
          { unit: '2', text: 'Tomas, who dwelt in Memphis, spoke of Phanes, and Phanes recalled sailing to Samos.' },
        ],
      },
    ]
    const people = [
      { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'], units: ['b1/c1/1', 'b1/c1/2'] },
      { key: 'tomas', label: 'Tomas', matchNames: ['Tomas'], units: ['b1/c1/2'] },
    ]
    const places = [
      { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['b1/c1/1'] },
      { key: 'memphis', label: 'Memphis', matchNames: ['Memphis'], units: ['b1/c1/2'] },
      { key: 'samos', label: 'Samos', matchNames: ['Samos'], units: ['b1/c1/2'] },
    ]

    const calls = []
    const mockAsk = async (prompt, _maxTokens, meta) => {
      calls.push({ stage: meta?.stage, enableThinking: meta?.enableThinking, prompt })
      if (meta?.stage === 'p10-window') {
        return JSON.stringify({
          r: [
            { u: 'b1/c1/1', p: 'phanes', l: 'sais', role: 'located-at', f: 'current', s: 1 },
            // Wrong-subject false positive from Pass 1 (should be demoted by Pass 2!):
            { u: 'b1/c1/2', p: 'phanes', l: 'memphis', role: 'located-at', f: 'current', s: 1 },
            // Mis-framed flashback from Pass 1 (should be corrected to flashback by Pass 2!):
            { u: 'b1/c1/2', p: 'phanes', l: 'samos', role: 'arrived-at', f: 'current', s: 2 },
            // Origin-of passthrough (should NOT be sent to Pass 2 physical verifier):
            { u: 'b1/c1/2', p: 'tomas', l: 'memphis', role: 'origin-of', f: 'current', s: 1 },
          ],
        })
      }
      if (meta?.stage === 'p10v-verify') {
        assert.match(prompt, />>> \[b1\/c1\/1\]/u)
        assert.match(prompt, />>> \[b1\/c1\/2\]/u)
        assert.equal(prompt.includes('origin-of'), true, 'rubric mentions origin-of')
        assert.equal(prompt.includes('person=tomas'), false, 'origin-of claim is not audited as physical claim')
        return JSON.stringify({
          verdicts: [
            { id: 0, keep: true, role: 'located-at', frame: 'current', seq: 1 },
            { id: 1, keep: false, role: 'mentioned-with', frame: 'current', seq: 1 },
            { id: 2, keep: true, role: 'arrived-at', frame: 'flashback', seq: 2 },
          ],
        })
      }
      return '{"r":[]}'
    }

    const first = await extractContextualRelationsWithLlm(books, people, places, {
      ask: mockAsk,
      model: 'gemma-4-31b-it',
      cache: new LineCache(cacheFile),
      verify: true,
      verifyBatchSize: 10,
      enableThinking: false,
      verifyEnableThinking: false,
      concurrency: 1,
    })

    assert.equal(calls.length, 2)
    assert.deepEqual(calls.map((c) => [c.stage, c.enableThinking]), [['p10-window', false], ['p10v-verify', false]])
    assert.equal(first.stats.mode, 'p10v')
    assert.equal(first.stats.verifiedClaimsCount, 3)
    assert.equal(first.stats.demotedByVerifyCount, 1)
    assert.deepEqual(
      first.relations.map((r) => [r.unit, r.person, r.place, r.role, r.frame, r.confidence]),
      [
        ['b1/c1/1', 'phanes', 'sais', 'located-at', 'current', 'high'],
        ['b1/c1/2', 'phanes', 'samos', 'arrived-at', 'flashback', 'high'],
        ['b1/c1/2', 'tomas', 'memphis', 'origin-of', 'current', 'medium'],
      ],
    )

    // Resume from the same cache: 0 LLM calls for both Pass 1 and Pass 2!
    calls.length = 0
    const resumed = await extractContextualRelationsWithLlm(books, people, places, {
      ask: mockAsk,
      model: 'gemma-4-31b-it',
      cache: new LineCache(cacheFile),
      verify: true,
      verifyBatchSize: 10,
      enableThinking: false,
      verifyEnableThinking: false,
      concurrency: 1,
    })
    assert.equal(calls.length, 0)
    assert.equal(resumed.stats.cachedWindowHits, 1)
    assert.equal(resumed.stats.verifyCachedHits, 1)
    assert.deepEqual(resumed.relations, first.relations)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('enrichPack defaults to P10 window mode in LLM mode and preserves legacy --mode pair fallback', async () => {
  const basePack = {
    format: NAME_PACK_FORMAT_V2,
    workId: 'test-p10-novel',
    editionId: 'test-ed',
    builder: { id: 'memex-work-names', version: 2 },
    model: { id: 'gemma-4-26b-a4b-it', via: 'Memex Node' },
    data: [],
    builtAt: '2026-12-15',
    setting: { startYear: -527, endYear: -524 },
    counts: { people: 1, places: 2, events: 0, groups: 0, identified: 0, located: 0 },
    quality: {
      method: 'three chapters read independently',
      chapters: ['c1', 'c2', 'c3'],
      reference: { names: 4, recurring: 2 },
      coverage: 0.95,
      correctness: 0.98,
      checkedEntries: 3,
    },
    people: [{ key: 'phanes', label: 'Phanes', matchNames: ['Phanes'], units: ['c1/1'], kind: 'person', confidence: 'none', rule: 'read' }],
    places: [
      { key: 'sais', label: 'Sais', matchNames: ['Sais'], units: ['c1/1'], kind: 'place', confidence: 'none', rule: 'read' },
      { key: 'memphis', label: 'Memphis', matchNames: ['Memphis'], units: ['c1/1'], kind: 'place', confidence: 'none', rule: 'read' },
    ],
    events: [],
    groups: [],
    removed: [],
  }
  const parsed = {
    books: [{ slug: 'c1', title: 'Chapter 1', units: [{ unit: '1', text: 'Phanes left Sais and arrived in Memphis.' }] }],
  }

  const windowRes = await enrichPack(basePack, {
    parsed,
    skipLlm: false,
    model: 'gemma-4-31b-it',
    ask: async () => JSON.stringify({
      r: [
        { u: 'c1/1', p: 'phanes', l: 'sais', role: 'departed-from', f: 'current', s: 1 },
        { u: 'c1/1', p: 'phanes', l: 'memphis', role: 'arrived-at', f: 'current', s: 2 },
      ],
    }),
  })
  assert.deepEqual(validatePack(windowRes.pack), [])
  assert.equal(windowRes.metrics.relationStats.mode, 'p10')
  assert.deepEqual(windowRes.pack.relations.map((r) => [r.seq, r.role, r.place]), [
    [1, 'departed-from', 'sais'],
    [2, 'arrived-at', 'memphis'],
  ])

  const pairRes = await enrichPack(basePack, {
    parsed,
    skipLlm: false,
    mode: 'pair',
    model: 'gemma-4-31b-it',
    ask: async () => JSON.stringify({
      relations: [
        { id: 0, role: 'travels-to', confidence: 'high' },
        { id: 1, role: 'travels-to', confidence: 'high' },
      ],
    }),
  })
  assert.deepEqual(validatePack(pairRes.pack), [])
  assert.equal(pairRes.metrics.relationStats.mode, 'pair')
  assert.equal(pairRes.pack.relations.length, 2)
  assert.ok(pairRes.pack.relations.every((r) => r.role === 'travels-to'))
})

test('work-text.mjs readInstalledEdition resolves single-file named editions like Norwegian kransen (kransen.txt)', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'work-text-kransen-'))
  try {
    const versionDir = join(tmp, 'kransen', 'test-scan-v1')
    mkdirSync(versionDir, { recursive: true })
    const sampleKransenText = [
      'Memex produced text 1',
      'Title: Kransen',
      'Author: Sigrid Undset',
      'Language: nob',
      'Edition: Kristin Lavransdatter [1]: Kransen. Kristiania: H. Aschehoug & Co. (W. Nygaard), 1920',
      'Source: https://api.nb.no/catalog/v1/iiif/01a7b519975f12c1d19bc7c40e8d2954/manifest',
      '',
      '# I JØRUNDGAARD',
      '',
      'Ved skiftet efter Ivar unge Gjesling paa Sundbu fik datteren Ragnfrid Jørundgaard i Sil.',
      '',
      'Kristin vokste op paa Jørundgaard i Gudbrandsdalen.',
      '',
    ].join('\n')
    writeFileSync(join(versionDir, 'kransen.txt'), sampleKransenText, 'utf8')

    // Works purely from releaseResourceCatalog asset `name` (`text` -> `kransen.txt`), even without minnex.pack.json!
    const { parsed, edition } = await readInstalledEdition(root, 'kransen', tmp)
    assert.equal(edition.id, 'aschehoug-1920-nb-scan')
    assert.ok(parsed.books.length >= 1)
    const combinedText = parsed.books.flatMap((b) => b.units.map((u) => u.text)).join('\n')
    assert.match(combinedText, /Jørundgaard/u)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('parseP10RelationsReply and parseP10VerifyReply handle markdown fences, think tags, and alias resolution cleanly', () => {
  const reply = '<think>reasoning...</think>\n```json\n{"r":[{"u":"[c1/1 | places: sais]","p":"Phanes","l":"Sais","role":"arrive-at","f":"recollection","s":2}]}\n```'
  const parsed = parseP10RelationsReply(reply, {
    targetUnits: [{ id: 'c1/1', text: 'Phanes arrived at Sais.' }],
    people: [{ key: 'phanes', label: 'Phanes', matchNames: ['Phanes'] }],
    places: [{ key: 'sais', label: 'Sais', matchNames: ['Sais'] }],
  })
  assert.equal(parsed.validSchema, true)
  assert.equal(parsed.predictions.length, 1)
  assert.deepEqual(parsed.predictions[0], {
    person: 'phanes',
    place: 'sais',
    unit: 'c1/1',
    role: 'arrived-at',
    frame: 'flashback',
    seq: 2,
    confidence: 'medium',
  })

  const verifyParsed = parseP10VerifyReply('```json\n{"verdicts":[{"id":0,"keep":false,"role":"mentioned-with","frame":"current","seq":1}]}\n```', 1)
  assert.equal(verifyParsed.validSchema, true)
  assert.deepEqual(verifyParsed.verdicts.get(0), { keep: false, role: 'mentioned-with', frame: 'current', seq: 1 })

  // Verify buildP10WindowPrompt and buildP10VerifyPrompt return clean strings with expected markers.
  const p10Prompt = buildP10WindowPrompt({
    win: { contextUnits: [{ id: 'c1/0', text: 'Context.' }], targetUnits: [{ id: 'c1/1', text: 'Target Sais.' }] },
    people: [{ key: 'phanes', label: 'Phanes', matchNames: ['Phanes'] }],
    places: [{ key: 'sais', label: 'Sais', matchNames: ['Sais'] }],
    detectedPlacesByUnit: new Map([['c1/1', ['sais']]]),
    workTitle: 'Sample',
    language: 'English',
  })
  assert.match(p10Prompt, /CONTEXT \(read-only/u)
  assert.match(p10Prompt, /\[c1\/1 \| places: sais\]/u)

  const verifyPrompt = buildP10VerifyPrompt({
    claimsBatch: [{ person: 'phanes', place: 'sais', unit: 'c1/1', role: 'located-at', frame: 'current', seq: 1 }],
    units: [{ id: 'c1/0', book: 'c1', text: 'Prev.' }, { id: 'c1/1', book: 'c1', text: 'Target Sais.' }],
    unitOrder: new Map([['c1/0', 0], ['c1/1', 1]]),
    peopleByKey: new Map([['phanes', { key: 'phanes', label: 'Phanes', matchNames: ['Phanes'] }]]),
    placesByKey: new Map([['sais', { key: 'sais', label: 'Sais', matchNames: ['Sais'] }]]),
  })
  assert.match(verifyPrompt, />>> \[c1\/1\] Target Sais\./u)
  assert.equal(typeof openAiChat, 'function')
})
