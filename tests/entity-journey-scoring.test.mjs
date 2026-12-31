// Server-side entity-journey scoring (server/atlas/entity-journey.mjs), v3 pre-processed
// relations consumption, paratext filtering, client single-request loader (journey-api.ts),
// and derived journey view contracts (domain/journey.ts).

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import {
  assembleEntityJourney,
  buildCenteredExcerpt,
  createEntityJourneyService,
  isInsideQuotes,
  quotedRangesOf,
  scoreEntityPlaceInUnit,
  splitSentencesWithOffsets,
} from '../server/atlas/entity-journey.mjs'
import { personPlaceRelationsOf } from '../server/corpus/work-names.mjs'

const resolveTsExtensionsLoader = `
const STUBS = {
  './anchors-api': 'export async function fetchReferenceAnchors() { return [] }',
  './atlas-api': 'export async function fetchEntityPlaces() { return { places: [] } } export async function fetchPlaces() { return { places: [] } }',
  './corpus-api': 'export async function fetchBookSetting() { return { setting: null } } export async function fetchPassage() { return { editions: [] } } export async function listCorpora() { return { corpora: [] } }',
  './graph-api': 'export async function fetchEntityPassages(id) { return { entity: { id, label: "Fallback", kind: "person", corpusId: "bible", workId: "bible" }, references: [], datedEvents: [], counts: { references: 0, datedEvents: 0 } } }',
  './lineage-api': 'export async function fetchKnownBookPerson() { return null }',
  './source-references': 'export async function loadSourceList(source) { return { source, title: "Fallback", orderLabel: "Reading order", items: [], total: 0 } }',
  './world-atlas-api': 'export async function fetchWorldFeature() { throw new Error("stub") }',
}
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if (context.parentURL?.endsWith('/src/resources/journey-api.ts') && STUBS[specifier]) {
    return { url: 'data:text/javascript,' + encodeURIComponent(STUBS[specifier]), shortCircuit: true }
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { buildJourney, journeyInputFromEntityJourney } = await import('../src/domain/journey.ts')
const { loadJourneyInput } = await import('../src/resources/journey-api.ts')

// --- Sentence splitting and quotation range tracking -----------------------------------------

test('splitSentencesWithOffsets preserves exact UTF-16 offsets and respects abbreviations', () => {
  const text = 'In 528 B. C. Phanes landed near the Nile. Mr. Ebers wrote a note! Did Darius answer?'
  const sentences = splitSentencesWithOffsets(text)
  assert.equal(sentences.length, 3)
  assert.equal(sentences[0].text, 'In 528 B. C. Phanes landed near the Nile.')
  assert.equal(sentences[1].text, 'Mr. Ebers wrote a note!')
  assert.equal(sentences[2].text, 'Did Darius answer?')
  for (const sentence of sentences) {
    assert.equal(text.slice(sentence.start, sentence.end), sentence.text)
  }
})

test('quotedRangesOf tracks curly quotes, straight quotes, and multi-paragraph open dialogue', () => {
  const text = 'Phanes began: “When Rhodopis lived in Samos, she met Iadmon.” Then he left.'
  const ranges = quotedRangesOf(text)
  assert.equal(ranges.length, 1)
  assert.equal(isInsideQuotes(text.indexOf('Phanes'), ranges), false)
  assert.equal(isInsideQuotes(text.indexOf('Samos'), ranges), true)
  assert.equal(isInsideQuotes(text.indexOf('left'), ranges), false)

  const openQuote = '“As long as Phanes was in Babylon, the king forgot his grief.'
  const openRanges = quotedRangesOf(openQuote)
  assert.equal(isInsideQuotes(openQuote.indexOf('Phanes'), openRanges), true)
  assert.equal(isInsideQuotes(openQuote.indexOf('Babylon'), openRanges), true)

  const straight = 'He said "Phanes arrived in Memphis" quietly.'
  const straightRanges = quotedRangesOf(straight)
  assert.equal(isInsideQuotes(straight.indexOf('He'), straightRanges), false)
  assert.equal(isInsideQuotes(straight.indexOf('Memphis'), straightRanges), true)
})

// --- Deterministic sentence-level + speech/narrative + presence/movement scoring ------------

test('narrative movement and presence cues in the same sentence score as present', () => {
  const cases = [
    ['As Phanes uttered these words, they landed at the garden wall, washed by the Nile.', 'Phanes', 'Nile', 'present', 'travels-to'],
    ['Though he had known Phanes in Sais, he received him with cold politeness.', 'Phanes', 'Sais', 'present', 'located-at'],
    ['Phanes arrived in Memphis before sunrise.', 'Phanes', 'Memphis', 'present', 'travels-to'],
    ['Phanes fled from Egypt before Psamtik could seize him.', 'Phanes', 'Egypt', 'present', 'travels-to'],
    ['Phanes dwelt in Babylon throughout the winter.', 'Phanes', 'Babylon', 'present', 'located-at'],
    ['Phanes sailed to Cyprus with a small retinue.', 'Phanes', 'Cyprus', 'present', 'travels-to'],
    ['“So Phanes has gone to Arabia,” continued Darius.', 'Phanes', 'Arabia', 'present', 'travels-to'],
    ['“As long as Phanes was in Babylon, he seemed to forget his grief for Nitetis.', 'Phanes', 'Babylon', 'present', 'located-at'],
  ]
  for (const [text, subjectLabel, placeLabel, expectedTier, expectedRole] of cases) {
    const scored = scoreEntityPlaceInUnit({ text, subjectLabel, placeLabel })
    assert.equal(scored.presenceTier, expectedTier, text)
    assert.equal(scored.relationRole, expectedRole, text)
    assert.equal(scored.source, 'heuristic')
    assert.ok(scored.excerpt.includes(subjectLabel) && scored.excerpt.includes(placeLabel), text)
  }
})

test('epithets, idioms, speaker-attributed dialogue, counterfactuals, and cross-sentence mentions score as mentioned', () => {
  // Direct origin epithet
  const origin = scoreEntityPlaceInUnit({
    text: 'Phanes of Athens stood calmly before the king.',
    subjectLabel: 'Phanes',
    placeLabel: 'Athens',
  })
  assert.equal(origin.presenceTier, 'mentioned')
  assert.equal(origin.relationRole, 'origin-of')

  const home = scoreEntityPlaceInUnit({
    text: '“My name is Phanes, and Athens is my home.”',
    subjectLabel: 'Phanes',
    placeLabel: 'Athens',
  })
  assert.equal(home.presenceTier, 'mentioned')
  assert.equal(home.relationRole, 'origin-of')

  const nonPresenceCases = [
    // "in all <Place>" superlative idiom in dialogue
    ['“Why so much enthusiasm, Phanes? Yet I repeat that in all Egypt I know of no nobler creature.”', 'Phanes', 'Egypt'],
    // Subject outside quote while place is inside spoken story about someone else
    ['Phanes began: “When Rhodopis was a child she was carried to Samos and bought by Iadmon.”', 'Phanes', 'Samos'],
    // "of <Place>" title/merchant epithet for another person
    ['Around the table lay Phanes, Aristomachus, the merchant Theopompus of Miletus, and Croesus.', 'Phanes', 'Miletus'],
    // Counterfactual in dialogue
    ['“Had Phanes been murdered in Egypt, this hour might have seen our sons executed.”', 'Phanes', 'Egypt'],
    // Relative clause action performed by a different group
    ['As soon as Phanes heard this he warned the doomed men, who at once, instead of sailing to join the Persian forces, returned to Samos.', 'Phanes', 'Samos'],
    // Possessive subject modifier — another person leaves Egypt
    ['On the murder of Phanes’ son by Psamtik, Aristomachus declared his intention of leaving Egypt.', 'Phanes', 'Egypt'],
    // Paragraph-only co-occurrence across separate sentences
    ['Phanes drew up a clever plan of battle. Later the council sent for archers from Crete to guard the camp.', 'Phanes', 'Crete'],
  ]
  for (const [text, subjectLabel, placeLabel] of nonPresenceCases) {
    const scored = scoreEntityPlaceInUnit({ text, subjectLabel, placeLabel })
    assert.equal(scored.presenceTier, 'mentioned', text)
    assert.equal(scored.relationRole, 'mentioned-with', text)
  }
})

test('pre-processed v3 pack relations override heuristic scoring with zero runtime LLM cost', () => {
  const pack = {
    relations: [
      { person: 'phanes', place: 'crete', unit: 'b2/c12/24', sentence: 1, role: 'travels-to', confidence: 'high' },
      { person: 'phanes', place: 'babylon', unit: 'b2/c9/84', sentence: 0, role: 'travels-to', confidence: 'medium' },
      { person: 'phanes', place: 'athens', unit: 'b1/c1/7', sentence: 0, role: 'origin-of', confidence: 'high' },
    ],
  }
  const index = personPlaceRelationsOf(pack)
  const rel = index.find('phanes', 'crete', 'b2/c12/24')
  const scored = scoreEntityPlaceInUnit({
    text: 'Phanes addressed the council. He spoke of Crete in passing.',
    subjectLabel: 'Phanes',
    placeLabel: 'Crete',
    relation: rel,
  })
  assert.equal(scored.presenceTier, 'present')
  assert.equal(scored.relationRole, 'travels-to')
  assert.equal(scored.source, 'relation-pack')
  assert.equal(scored.verifiedTravel, true)
  assert.equal(scored.excerpt, 'He spoke of Crete in passing.')

  const originScored = scoreEntityPlaceInUnit({
    text: 'Phanes lived in Athens once.',
    subjectLabel: 'Phanes',
    placeLabel: 'Athens',
    relation: index.find('phanes', 'athens', 'b1/c1/7'),
  })
  assert.equal(originScored.presenceTier, 'mentioned')
  assert.equal(originScored.relationRole, 'origin-of')
  assert.equal(originScored.source, 'relation-pack')
  assert.equal(originScored.verifiedTravel, false)
})

test('buildCenteredExcerpt centers on subject + place and never emits double ellipses', () => {
  const text = `${'A'.repeat(160)} Phanes spoke quietly. ${'B'.repeat(160)} The road led toward Crete at dawn.`
  const subStart = text.indexOf('Phanes')
  const plcStart = text.indexOf('Crete')
  const excerpt = buildCenteredExcerpt(
    text,
    [{ start: subStart, end: subStart + 6 }],
    [{ start: plcStart, end: plcStart + 5 }],
    { maxChars: 160 },
  )
  assert.ok(excerpt.includes('Phanes'))
  assert.ok(excerpt.includes('Crete'))
  assert.equal(excerpt.includes('… …'), false)
})

// --- assembleEntityJourney, paratext filtering, and domain/journey.ts integration ------------

const SAIS = {
  id: 'an-egyptian-princess:place:sais',
  kind: 'place',
  label: 'Sais',
  geometry: { kind: 'point', coordinates: [30.7667, 30.9647] },
}
const BABYLON = {
  id: 'an-egyptian-princess:place:babylon',
  kind: 'place',
  label: 'Babylon',
  geometry: { kind: 'point', coordinates: [44.4208, 32.5364] },
}
const CRETE = {
  id: 'an-egyptian-princess:place:crete',
  kind: 'place',
  label: 'Crete',
  geometry: { kind: 'approximate', coordinates: [24.8, 35.2] },
}

function makeFixtureJourney({ includeParatext = false, relations = null } = {}) {
  const prefaceAddr = 'historical-literature:prose:an-egyptian-princess/preface-to-the-second-german-edition/u11'
  const saisAddr = 'historical-literature:prose:an-egyptian-princess/b2/c7/u72'
  const babylonAddr = 'historical-literature:prose:an-egyptian-princess/b2/c9/u84'
  const creteAddr = 'historical-literature:prose:an-egyptian-princess/b2/c12/u24'
  const unmappedAddr = 'historical-literature:prose:an-egyptian-princess/b1/c1/u3'

  const references = [
    { address: prefaceAddr, displayAddress: 'Preface to the Second German Edition, paragraph 11' },
    { address: unmappedAddr, displayAddress: 'Book 1, Chapter 1, paragraph 3' },
    { address: saisAddr, displayAddress: 'Book 2, Chapter 7, paragraph 72' },
    { address: babylonAddr, displayAddress: 'Book 2, Chapter 9, paragraph 84' },
    { address: creteAddr, displayAddress: 'Book 2, Chapter 12, paragraph 24' },
  ]
  const placesByAddress = new Map([
    [prefaceAddr, [SAIS]],
    [unmappedAddr, []],
    [saisAddr, [SAIS, CRETE]],
    [babylonAddr, [BABYLON]],
    [creteAddr, [CRETE]],
  ])
  const unitsByAddress = new Map([
    [prefaceAddr, { address: prefaceAddr, book: 'preface-to-the-second-german-edition', paratext: true, text: 'In this preface we discuss Phanes in Sais.', spans: [] }],
    [unmappedAddr, { address: unmappedAddr, book: 'b1/c1', paratext: false, text: 'Phanes smiled quietly.', spans: [] }],
    [saisAddr, { address: saisAddr, book: 'b2/c7', paratext: false, text: 'Though he had known Phanes in Sais, he received him coldly. Later someone mentioned Crete.', spans: [] }],
    [babylonAddr, { address: babylonAddr, book: 'b2/c9', paratext: false, text: 'Phanes arrived in Babylon before the festival.', spans: [] }],
    [creteAddr, { address: creteAddr, book: 'b2/c12', paratext: false, text: 'Phanes drew up the plan. Archers from Crete were discussed in council.', spans: [] }],
  ])

  return assembleEntityJourney({
    entity: {
      id: 'an-egyptian-princess:person:phanes',
      label: 'Phanes',
      kind: 'person',
      corpusId: 'historical-literature',
      workId: 'an-egyptian-princess',
    },
    setting: { startYear: -527, endYear: -524, place: 'Egypt', name: null, subject: 'Set in -527–-524' },
    references,
    placesByAddress,
    unitsByAddress,
    paratextBooks: new Set(['preface-to-the-second-german-edition']),
    relationsIndex: relations ? personPlaceRelationsOf({ relations }) : null,
    editionId: 'gutenberg-an-egyptian-princess',
    includeParatext,
  })
}

test('assembleEntityJourney skips paratext by default, honors includeParatext=1, and builds ranked placeSummary', () => {
  const defaultPayload = makeFixtureJourney({ includeParatext: false })
  assert.equal(defaultPayload.paratextSkipped, 1)
  assert.equal(defaultPayload.totalPassages, 4)
  assert.equal(defaultPayload.stops.length, 3)
  assert.equal(defaultPayload.unmappedCount, 1)
  assert.equal(defaultPayload.hasVerifiedTravel, false)
  // Sais and Babylon have presentCount=1; Crete has presentCount=0.
  assert.deepEqual(
    defaultPayload.placeSummary.map((place) => [place.label, place.presentCount, place.totalCount]),
    [['Babylon', 1, 1], ['Sais', 1, 1], ['Crete', 0, 2]],
  )

  const withParatext = makeFixtureJourney({ includeParatext: true })
  assert.equal(withParatext.paratextSkipped, 0)
  assert.equal(withParatext.totalPassages, 5)
  assert.equal(withParatext.stops.length, 4)

  // Verified v3 travel relations spanning >= 2 distinct places enable hasVerifiedTravel.
  const verifiedPayload = makeFixtureJourney({
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b2/c7/72', sentence: 0, role: 'travels-to', confidence: 'high' },
      { person: 'phanes', place: 'babylon', unit: 'b2/c9/84', sentence: 0, role: 'travels-to', confidence: 'high' },
    ],
  })
  assert.equal(verifiedPayload.hasVerifiedTravel, true)
})

test('domain/journey.ts builds placeGroups, presence counts, defaultShowLines, and preserves stop scoring metadata', () => {
  const payload = makeFixtureJourney({ includeParatext: false })
  const input = journeyInputFromEntityJourney('an-egyptian-princess:person:phanes', payload)

  // Both buildJourney(input) and buildJourney(list, located, order, context) produce identical results.
  const viewFromInput = buildJourney(input)
  const viewFromArgs = buildJourney(input.list, input.locatedByItem, undefined, input.context)
  assert.deepEqual(viewFromInput, viewFromArgs)

  assert.equal(viewFromInput.subjectEntityKey, 'phanes')
  assert.equal(viewFromInput.subjectLabel, 'Phanes')
  assert.equal(viewFromInput.hasVerifiedTravel, false)
  assert.equal(viewFromInput.defaultShowLines, false, 'raw co-mention entities default to lines OFF')
  assert.equal(viewFromInput.presentStopCount, 2)
  assert.equal(viewFromInput.mentionedStopCount, 1)
  assert.equal(viewFromInput.notOnMap.length, 1)

  // Stop 1 (saisAddr had Sais=present + Crete=mentioned): disambiguates cleanly to Sais!
  assert.equal(viewFromInput.stops[0].place?.name, 'Sais')
  assert.equal(viewFromInput.stops[0].presenceTier, 'present')
  assert.equal(viewFromInput.stops[0].relationRole, 'located-at')
  assert.equal(viewFromInput.stops[0].subjectEntityKey, 'phanes')
  assert.equal(viewFromInput.stops[0].placeEntityKey, 'sais')
  assert.match(viewFromInput.stops[0].excerpt, /Phanes in Sais/u)

  // Stop 2 (Babylon): travels-to
  assert.equal(viewFromInput.stops[1].place?.name, 'Babylon')
  assert.equal(viewFromInput.stops[1].presenceTier, 'present')
  assert.equal(viewFromInput.stops[1].relationRole, 'travels-to')

  // Stop 3 (Crete): mentioned-with
  assert.equal(viewFromInput.stops[2].place?.name, 'Crete')
  assert.equal(viewFromInput.stops[2].presenceTier, 'mentioned')
  assert.equal(viewFromInput.stops[2].relationRole, 'mentioned-with')

  // placeGroups are ranked by presentCount desc then totalCount desc, with { lon, lat } point shape.
  assert.deepEqual(
    viewFromInput.placeGroups.map((group) => [group.label, group.presentCount, group.totalCount, group.stopIndexes, group.firstStopIndex]),
    [
      ['Sais', 1, 1, [0], 0],
      ['Babylon', 1, 1, [1], 1],
      ['Crete', 0, 1, [2], 2],
    ],
  )
  assert.deepEqual(viewFromInput.placeGroups[0].point, { lon: 30.7667, lat: 30.9647 })
  assert.equal(viewFromInput.placeGroups[0].precision, 'exact')
  assert.equal(viewFromInput.placeGroups[2].precision, 'approximate')

  // Verified travel entity defaults showLines ON; notes & folders default showLines ON.
  const verifiedInput = journeyInputFromEntityJourney('an-egyptian-princess:person:phanes', makeFixtureJourney({
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b2/c7/72', role: 'travels-to', confidence: 'high' },
      { person: 'phanes', place: 'babylon', unit: 'b2/c9/84', role: 'travels-to', confidence: 'high' },
    ],
  }))
  assert.equal(buildJourney(verifiedInput).defaultShowLines, true)

  const noteView = buildJourney({
    source: { kind: 'note', noteId: 'n1' },
    title: 'Egypt Trip',
    orderLabel: 'Note order',
    items: [
      { reference: null, target: { kind: 'entity', entityId: SAIS.id, year: -527 }, label: 'Sais' },
      { reference: null, target: { kind: 'entity', entityId: BABYLON.id, year: -525 }, label: 'Babylon' },
    ],
    total: 2,
  }, [
    { places: [{ id: SAIS.id, label: 'Sais', point: [30.7667, 30.9647], precision: 'exact', kind: 'place' }] },
    { places: [{ id: BABYLON.id, label: 'Babylon', point: [44.4208, 32.5364], precision: 'exact', kind: 'place' }] },
  ])
  assert.equal(noteView.defaultShowLines, true)
  assert.equal(noteView.timeOrderAvailable, true)
  assert.equal(noteView.stops[0].year, -527)
  assert.equal(noteView.stops[0].yearLabel, '528 BCE')
  assert.equal(noteView.stops[1].year, -525)
  assert.equal(noteView.stops[1].yearLabel, '526 BCE')
})

test('loadJourneyInput uses single /api/atlas/entity-journey request for entities and falls back cleanly on 404', async () => {
  const originalFetch = globalThis.fetch
  const requestedUrls = []
  const payload = makeFixtureJourney({ includeParatext: false })
  try {
    globalThis.fetch = async (url) => {
      requestedUrls.push(String(url))
      if (String(url).includes('/api/atlas/entity-journey')) {
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      throw new Error(`Unexpected extra fetch: ${url}`)
    }
    const input = await loadJourneyInput({ kind: 'entity', entityId: 'an-egyptian-princess:person:phanes' })
    assert.equal(requestedUrls.length, 1, 'entity journey loads in exactly ONE HTTP request')
    assert.match(requestedUrls[0], /\/api\/atlas\/entity-journey\?id=an-egyptian-princess%3Aperson%3Aphanes/u)
    assert.equal(input.preScored, true)
    assert.equal(input.paratextSkipped, 1)
    assert.equal(input.setting?.startYear, -527)
    const view = buildJourney(input)
    assert.equal(view.stops.length, 3)
    assert.equal(view.presentStopCount, 2)

    // Older mock without /api/atlas/entity-journey returns 404 -> falls back cleanly without throwing.
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'not-found', message: 'no route' } }), { status: 404 })
    const fallback = await loadJourneyInput({ kind: 'entity', entityId: 'bible:tipnr:Abraham' })
    assert.equal(fallback.preScored, undefined)
    assert.equal(fallback.list.title, 'Fallback')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('createEntityJourneyService orchestrates graph, atlas, corpus, and lineage in one server pass', async () => {
  const service = createEntityJourneyService({
    graphService: {
      async entityPassages(id) {
        if (id !== 'bible:tipnr:Abraham@Gen.11.26-1Pe') return null
        return {
          entity: { id, label: 'Abraham', kind: 'person', corpusId: 'bible', workId: 'bible', era: { startYear: -1999, endYear: -1699, label: 'age of the Patriarchs', timeLabel: 'c. 2000-1700 BCE' } },
          references: [
            { address: 'bible:osis:GEN.12.4', displayAddress: 'Genesis 12:4' },
            { address: 'bible:osis:GEN.12.1', displayAddress: 'Genesis 12:1' },
          ],
          datedEvents: [],
          counts: { references: 2, datedEvents: 0 },
        }
      },
    },
    atlasService: {
      async placesForReference(_corpus, address) {
        if (address === 'bible:osis:GEN.12.4') {
          return [{ id: 'openbible:haran', label: 'Haran', geometry: { kind: 'point', coordinates: [39.03, 36.86] } }]
        }
        return []
      },
      async placesForEntity() { return [] },
    },
    corpusService: {
      async listCorpora() {
        return [{ id: 'bible', editions: [{ id: 'kjv', workId: 'bible', language: 'en', installed: true }] }]
      },
      async setting() { return { setting: null } },
      async passage(_corpus, _editions, address) {
        return {
          editions: [{
            editionId: 'kjv',
            units: [{ address, text: 'So Abraham departed from Haran as the Lord had spoken unto him.', entities: [] }],
          }],
        }
      },
    },
    lineageService: { async bookPerson() { return null } },
    resourceStore: null,
    bibleRelationsPath: null,
  })

  const journey = await service.entityJourney('bible:tipnr:Abraham@Gen.11.26-1Pe')
  assert.equal(journey.entity.label, 'Abraham')
  assert.equal(journey.era?.startYear, -1999)
  assert.equal(journey.stops.length, 1)
  assert.equal(journey.unmappedCount, 1)
  assert.equal(journey.stops[0].presenceTier, 'present')
  assert.equal(journey.stops[0].relationRole, 'travels-to')
  assert.equal(await service.entityJourney('unknown:entity'), null)
})
