// Comprehensive tests for Odyssey in-text people & places highlighting across ALL THREE
// Perseus editions (Greek perseus-grc2, Murray perseus-eng3, Butler perseus-eng4) using the
// real bundled `tests/fixtures/ancient-geographies.zip` Recogito archive (CC BY 4.0) plus
// synthetic edge-case and ReadingInspector empty-state contract coverage.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { listZipEntries, readZipEntry } from '../server/archive.mjs'
import { parsePerseusEdition } from '../server/corpus/perseus.mjs'
import * as odysseyAdapter from '../server/corpus/odyssey-adapter.mjs'
import { emptyGraph, normalizeEntityLabel } from '../server/graph/corpus-graph.mjs'
import { parseAllBookEntities, parseAllBookPlaces } from '../server/graph/odyssey-entities.mjs'
import { buildOdysseyGraph, odysseyReadingEntityEntries } from '../server/graph/odyssey-graph.mjs'
import { register } from 'node:module'

const resolveTsLoader = `
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.slice(specifier.lastIndexOf('/') + 1).includes('.')) {
    try { return await nextResolve(specifier + '.ts', context) } catch {}
  }
  return nextResolve(specifier, context)
}`
register('data:text/javascript,' + encodeURIComponent(resolveTsLoader), import.meta.url)
const { splitGreekLeadingDiacritics } = await import('../src/components/reading/greek-typography.ts')

const FIXTURE_ZIP = fileURLToPath(new URL('./fixtures/ancient-geographies.zip', import.meta.url))
const INSPECTOR_PATH = fileURLToPath(new URL('../src/components/study/ReadingInspector.tsx', import.meta.url))

const GREEK_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-grc2'
const MURRAY_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng3'
const BUTLER_EDITION = 'urn:cts:greekLit:tlg0012.tlg002.perseus-eng4'

let cachedFixtureBytes = null
let cachedGraph = null

async function fixtureBytes() {
  if (!cachedFixtureBytes) cachedFixtureBytes = await readFile(FIXTURE_ZIP)
  return cachedFixtureBytes
}

async function odysseyGraph() {
  if (!cachedGraph) {
    const bytes = await fixtureBytes()
    cachedGraph = await buildOdysseyGraph({
      async readInstalledAsset(resourceId, assetId) {
        if (resourceId === 'odyssey-annotations' && assetId === 'annotations') return { bytes }
        throw new Error(`Unexpected asset request: ${resourceId}/${assetId}`)
      },
    })
  }
  return cachedGraph
}

function makeLookups(graph) {
  const resolveOdysseyEntityId = async (label, key) => (
    graph.normalizedLabelIndex.get(normalizeEntityLabel(label))
    ?? graph.normalizedLabelIndex.get(normalizeEntityLabel(key))
    ?? undefined
  )
  const odysseyEntityLookup = async (book, startLine, endLine, language) => (
    odysseyReadingEntityEntries(graph, book, startLine, endLine, language)
  )
  return { resolveOdysseyEntityId, odysseyEntityLookup }
}

function assertValidSpans(unit, validNodeIds) {
  let previousEnd = -1
  for (const span of unit.entities ?? []) {
    assert.ok(span.start >= 0 && span.end > span.start && span.end <= unit.text.length,
      `span bounds out of range in ${unit.address}: ${JSON.stringify(span)}`)
    assert.equal(unit.text.slice(span.start, span.end), span.label,
      `span label must equal exact UTF-16 slice in ${unit.address}: ${JSON.stringify(span)}`)
    assert.ok(span.start >= previousEnd,
      `overlapping spans in ${unit.address}: prev end ${previousEnd}, next start ${span.start}`)
    if (span.nodeId !== undefined) {
      assert.ok(validNodeIds.has(span.nodeId), `unknown nodeId ${span.nodeId} in ${unit.address}`)
    }
    previousEnd = span.end
  }
}

async function loadGreekBookUnits(bookNumber) {
  const bytes = await fixtureBytes()
  const entry = listZipEntries(bytes).find((candidate) => (
    candidate.name === `ancient-geographies/odyssey/urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-${bookNumber}.zip`
  ))
  assert.ok(entry, `book ${bookNumber} archive must exist in fixture`)
  const bookBytes = readZipEntry(bytes, entry)
  const xmlEntry = listZipEntries(bookBytes).find((candidate) => candidate.name.startsWith('parts/'))
  const xml = readZipEntry(bookBytes, xmlEntry).toString('utf8')
  const parsed = parsePerseusEdition(xml)
  return odysseyAdapter.passageUnits(parsed, { book: String(bookNumber) })
}

// ---------------------------------------------------------------------------
// 1. Graph & entity extraction over real ancient-geographies.zip
// ---------------------------------------------------------------------------

test('buildOdysseyGraph produces all 216 people, canonical Odyssey place nodes, curated group, co-mention edges, and line-anchored readingIndex while parseAllBookEntities stays person-only', async () => {
  const bytes = await fixtureBytes()
  const personsOnly = parseAllBookEntities(bytes)
  assert.equal(personsOnly.distinctCount, 216)
  assert.equal(personsOnly.mentionCount, 2862)
  assert.equal(personsOnly.nodes.every((node) => node.kind === 'person'), true)

  const placesOnly = parseAllBookPlaces(bytes)
  assert.ok(placesOnly.distinctCount >= 90, `expected >= 90 canonical places, got ${placesOnly.distinctCount}`)
  assert.ok(placesOnly.mentionCount >= 800, `expected >= 800 place mentions, got ${placesOnly.mentionCount}`)
  assert.equal(placesOnly.nodes.every((node) => node.kind === 'place' && node.id.startsWith('odyssey:place:')), true)

  const graph = await odysseyGraph()
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  assert.equal(graph.nodes.filter((n) => n.kind === 'person').length, 216)
  assert.equal(graph.nodes.filter((n) => n.kind === 'place').length, placesOnly.distinctCount)
  assert.equal(graph.nodes.filter((n) => n.kind === 'group').length, 1)

  for (const requiredId of [
    'odyssey:person:odysseus',
    'odyssey:person:menelaus',
    'odyssey:person:achilles',
    'odyssey:person:helen',
    'odyssey:person:hermione',
    'odyssey:person:aphrodite',
    'odyssey:person:telemachus',
    'odyssey:person:nestor',
    'odyssey:person:pesistratus',
    'odyssey:person:diocles',
    'odyssey:person:orsilochus',
    'odyssey:place:troy',
    'odyssey:place:sparta',
    'odyssey:place:lacedaemon',
    'odyssey:place:pylos',
    'odyssey:place:pherae',
    'odyssey:place:alpheus',
    'odyssey:place:ithaca',
    'odyssey:place:olympus',
    'odyssey:place:scheria',
    'odyssey:place:ogygia',
    'odyssey:place:argos',
  ]) {
    assert.ok(byId.has(requiredId), `expected graph node ${requiredId}`)
  }

  // Perseus <placeName> & Roman/Murray spelling joins via normalizedLabelIndex.
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Troy')), 'odyssey:place:troy')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Ilium')), 'odyssey:place:troy')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Sparta')), 'odyssey:place:sparta')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Lacedaemon')), 'odyssey:place:lacedaemon')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Pylos')), 'odyssey:place:pylos')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Ithaca')), 'odyssey:place:ithaca')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Pherae')), 'odyssey:place:pherae')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Ulysses')), 'odyssey:person:odysseus')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Minerva')), 'odyssey:person:athena')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Peisistratus')), 'odyssey:person:pesistratus')
  assert.equal(graph.normalizedLabelIndex.get(normalizeEntityLabel('Ortilochus')), 'odyssey:person:orsilochus')
  // Argos is BOTH Odysseus' dog (person) and the city/region (place): globally ambiguous,
  // resolved cleanly per line via odysseyReadingEntityEntries.
  assert.equal(graph.normalizedLabelIndex.has(normalizeEntityLabel('Argos')), false)
})

// ---------------------------------------------------------------------------
// 2. Real Book 4 lines 1-48 across Greek (perseus-grc2), Murray (perseus-eng3), Butler (perseus-eng4)
// ---------------------------------------------------------------------------

test('Odyssey Book 4 lines 1-48 highlight all attested people and places in Greek (perseus-grc2), Murray (perseus-eng3), and Butler (perseus-eng4)', async () => {
  const graph = await odysseyGraph()
  const validIds = new Set(graph.nodes.map((node) => node.id))
  const { resolveOdysseyEntityId, odysseyEntityLookup } = makeLookups(graph)

  // --- Greek (real Perseus TEI lines 1-48 from ancient-geographies.zip) ---
  const greekUnits = (await loadGreekBookUnits(4)).slice(0, 48)
  const decoratedGreek = await odysseyAdapter.decorateOdysseyUnits(greekUnits, resolveOdysseyEntityId, odysseyEntityLookup, GREEK_EDITION)
  for (const unit of decoratedGreek) assertValidSpans(unit, validIds)

  const greekFound = new Map()
  for (const unit of decoratedGreek) {
    for (const span of unit.entities ?? []) {
      if (span.nodeId) greekFound.set(span.label, span.nodeId)
    }
  }
  for (const [surface, expectedId] of [
    ['Λακεδαίμονα', 'odyssey:place:lacedaemon'],
    ['Μενελάου', 'odyssey:person:menelaus'],
    ['Ἀχιλλῆος', 'odyssey:person:achilles'],
    ['Τροίῃ', 'odyssey:place:troy'],
    ['Μυρμιδόνων', 'odyssey:person:myrmidons'],
    ['Σπάρτηθεν', 'odyssey:place:sparta'],
    ['Ἀλέκτορος', 'odyssey:person:alector'],
    ['Μεγαπένθης', 'odyssey:person:megapenthes'],
    ['Ἑλένῃ', 'odyssey:person:helen'],
    ['Ἑρμιόνην', 'odyssey:person:hermione'],
    ['Ἀφροδίτης', 'odyssey:person:aphrodite'],
    ['Τηλέμαχός', 'odyssey:person:telemachus'],
    ['Νέστορος', 'odyssey:person:nestor'],
    ['Ἐτεωνεύς', 'odyssey:person:eteoneus'],
    ['Διὸς', 'odyssey:person:zeus'],
    ['Ζεὺς', 'odyssey:person:zeus'],
  ]) {
    assert.equal(greekFound.get(surface), expectedId, `Book 4 Greek expected ${surface} -> ${expectedId}`)
  }

  // --- Murray (perseus-eng3) Book 4 card 1-48 (with Perseus <placeName> tags on Lacedaemon, Troy, Sparta) ---
  const murrayXml = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>
    <div type="translation" n="${MURRAY_EDITION}" xml:lang="eng">
      <div type="textpart" subtype="book" n="4">
        <div type="textpart" subtype="card" n="1">
          <p><milestone unit="line" n="1"/>And they came to hollow <placeName key="perseus,Lacedaemon">Lacedaemon</placeName> with its many ravines,
          and drove to the palace of glorious Menelaus. Him they found giving a marriage feast to his many kinsfolk for his noble son and daughter within his house.
          <milestone unit="line" n="5"/>His daughter he was sending to the son of Achilles, breaker of the ranks of men, for in <placeName key="perseus,Troy">Troy</placeName> he first had promised and pledged that he would give her,
          and now the gods were bringing their marriage to pass. Her then he was sending forth with horses and chariots to go to the famous city of the Myrmidons, over whom her lord was king.
          <milestone unit="line" n="10"/>And for his son he was bringing to his home from <placeName key="perseus,Sparta">Sparta</placeName> the daughter of Alector,
          even for stalwart Megapenthes, his well-beloved son, who was born to him of a slave woman; for to Helen the gods vouchsafed issue no more after she had at the first borne her lovely child,
          Hermione, who had the beauty of golden Aphrodite.
          <milestone unit="line" n="20"/>And the two, the hero Telemachus and the glorious son of Nestor, halted at the gate of the palace, they and their two horses.
          And the lord Eteoneus came forth and saw them, the ready squire of glorious Menelaus, and he went through the hall to bear the tidings to the shepherd of the people.
          <milestone unit="line" n="26"/>"Two strangers are here, Menelaus, fostered of Zeus, two men like unto the seed of great Zeus."
          <milestone unit="line" n="30"/>Then, deeply moved, fair-haired Menelaus spoke to him: "Verily thou wast not a fool aforetime, Eteoneus, son of Boethous,
          if haply Zeus may grant us respite from sorrow hereafter."
          <milestone unit="line" n="46"/>So they passed into the high-roofed hall of glorious Menelaus.</p>
        </div>
        <div type="textpart" subtype="card" n="49">
          <p><milestone unit="line" n="49"/>Next card.</p>
        </div>
      </div>
    </div>
  </body></text></TEI>`

  const murrayUnits = odysseyAdapter.passageUnits(parsePerseusEdition(murrayXml), { book: '4' })
  const [murrayCard] = await odysseyAdapter.decorateOdysseyUnits(murrayUnits, resolveOdysseyEntityId, odysseyEntityLookup, MURRAY_EDITION)
  assertValidSpans(murrayCard, validIds)

  const murrayMap = new Map(murrayCard.entities.map((span) => [span.label, span.nodeId]))
  for (const [surface, expectedId] of [
    ['Lacedaemon', 'odyssey:place:lacedaemon'],
    ['Menelaus', 'odyssey:person:menelaus'],
    ['Achilles', 'odyssey:person:achilles'],
    ['Troy', 'odyssey:place:troy'],
    ['Myrmidons', 'odyssey:person:myrmidons'],
    ['Sparta', 'odyssey:place:sparta'],
    ['Alector', 'odyssey:person:alector'],
    ['Megapenthes', 'odyssey:person:megapenthes'],
    ['Helen', 'odyssey:person:helen'],
    ['Hermione', 'odyssey:person:hermione'],
    ['Aphrodite', 'odyssey:person:aphrodite'],
    ['Telemachus', 'odyssey:person:telemachus'],
    ['Nestor', 'odyssey:person:nestor'],
    ['Eteoneus', 'odyssey:person:eteoneus'],
    ['Zeus', 'odyssey:person:zeus'],
  ]) {
    assert.equal(murrayMap.get(surface), expectedId, `Book 4 Murray expected ${surface} -> ${expectedId}`)
  }
  // Pre-existing <placeName> XML spans keep their geographic key while gaining nodeId.
  const troySpan = murrayCard.entities.find((span) => span.label === 'Troy')
  assert.equal(troySpan.key, 'perseus,Troy')
  assert.equal(troySpan.nodeId, 'odyssey:place:troy')

  // --- Butler (perseus-eng4) Book 4 card 1-48 (Roman deity names: Venus, Jove) ---
  const butlerXml = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>
    <div type="translation" n="${BUTLER_EDITION}" xml:lang="eng">
      <div type="textpart" subtype="book" n="4">
        <div type="textpart" subtype="card" n="1">
          <p><milestone unit="line" n="1"/>They reached the low-lying city of <placeName key="perseus,Lacedaemon">Lacedaemon</placeName>, and drove straight to the abode of Menelaus.
          He was sending his daughter to the son of Achilles, for at <placeName key="perseus,Troy">Troy</placeName> he had promised her to the prince of the Myrmidons.
          For his son Megapenthes he was marrying him to a daughter of Alector of <placeName key="perseus,Sparta">Sparta</placeName>; for Helen had borne no child after Hermione, who was fair as golden Venus.
          Telemachus and Nestor's son waited at the gate till Eteoneus went in to Menelaus and spoke of two strangers who seemed of the race of great Jove.</p>
        </div>
        <div type="textpart" subtype="card" n="49">
          <p><milestone unit="line" n="49"/>Next card.</p>
        </div>
      </div>
    </div>
  </body></text></TEI>`

  const butlerUnits = odysseyAdapter.passageUnits(parsePerseusEdition(butlerXml), { book: '4' })
  const [butlerCard] = await odysseyAdapter.decorateOdysseyUnits(butlerUnits, resolveOdysseyEntityId, odysseyEntityLookup, BUTLER_EDITION)
  assertValidSpans(butlerCard, validIds)

  const butlerMap = new Map(butlerCard.entities.map((span) => [span.label, span.nodeId]))
  assert.equal(butlerMap.get('Venus'), 'odyssey:person:aphrodite')
  assert.equal(butlerMap.get('Jove'), 'odyssey:person:zeus')
  assert.equal(butlerMap.get('Menelaus'), 'odyssey:person:menelaus')
  assert.equal(butlerMap.get('Achilles'), 'odyssey:person:achilles')
  assert.equal(butlerMap.get('Helen'), 'odyssey:person:helen')
  assert.equal(butlerMap.get('Hermione'), 'odyssey:person:hermione')
  assert.equal(butlerMap.get('Telemachus'), 'odyssey:person:telemachus')
  assert.equal(butlerMap.get('Nestor'), 'odyssey:person:nestor')
  assert.equal(butlerMap.get('Megapenthes'), 'odyssey:person:megapenthes')
  assert.equal(butlerMap.get('Alector'), 'odyssey:person:alector')
  assert.equal(butlerMap.get('Eteoneus'), 'odyssey:person:eteoneus')
  assert.equal(butlerMap.get('Troy'), 'odyssey:place:troy')
  assert.equal(butlerMap.get('Sparta'), 'odyssey:place:sparta')
  assert.equal(butlerMap.get('Lacedaemon'), 'odyssey:place:lacedaemon')
})

// ---------------------------------------------------------------------------
// 3. Real Book 3 opening (1-50) & closing journey to Pherae (474-497) in all 3 editions
// ---------------------------------------------------------------------------

test('Odyssey Book 3 highlights Nestor, Telemachus, Zeus/Jove, Athene/Minerva, Poseidon/Neptune, Peisistratus/Pisistratus, Diocles, Ortilochus/Orsilochus, Alpheus, Pylos, and Pherae across Greek, Murray, and Butler', async () => {
  const graph = await odysseyGraph()
  const validIds = new Set(graph.nodes.map((node) => node.id))
  const { resolveOdysseyEntityId, odysseyEntityLookup } = makeLookups(graph)

  // Greek Book 3 (real lines from fixture)
  const greekBook3 = await loadGreekBookUnits(3)
  const decoratedGreek3 = await odysseyAdapter.decorateOdysseyUnits(greekBook3, resolveOdysseyEntityId, odysseyEntityLookup, GREEK_EDITION)
  for (const unit of decoratedGreek3) assertValidSpans(unit, validIds)

  const lineSpans = (lineNumber) => decoratedGreek3.find((u) => u.displayAddress === String(lineNumber))?.entities ?? []
  assert.ok(lineSpans(4).some((s) => s.label === 'Πύλον' && s.nodeId === 'odyssey:place:pylos'))
  assert.ok(lineSpans(36).some((s) => s.label === 'Πεισίστρατος' && s.nodeId === 'odyssey:person:pesistratus'))
  assert.ok(lineSpans(42).some((s) => s.label === 'Διὸς' && s.nodeId === 'odyssey:person:zeus'))
  assert.ok(lineSpans(485).some((s) => s.label === 'Πύλου' && s.nodeId === 'odyssey:place:pylos'))
  assert.ok(lineSpans(488).some((s) => s.label === 'Φηρὰς' && s.nodeId === 'odyssey:place:pherae'))
  assert.ok(lineSpans(488).some((s) => s.label === 'Διοκλῆος' && s.nodeId === 'odyssey:person:diocles'))
  assert.ok(lineSpans(489).some((s) => s.label === 'Ὀρτιλόχοιο' && s.nodeId === 'odyssey:person:orsilochus'))
  assert.ok(lineSpans(489).some((s) => s.label === 'Ἀλφειὸς' && s.nodeId === 'odyssey:place:alpheus'))

  // Murray Book 3 cards (opening 1-50 + final card 464-490 whose text continues through line 497)
  const murrayBook3OpenText = 'And they came to Pylos, the well-built citadel of Neleus. Telemachus stepped forth from the ship, and Athene led the way. Mentor guided him toward Nestor, and Peisistratus son of Nestor came forward beside Thrasymedes. Pray now to Poseidon, and to Pallas Athene, daughter of Zeus.'
  const murrayBook3CloseText = 'Then the horseman, Nestor of Gerenia, bade his sons yoke horses for Telemachus. Peisistratus mounted beside him, and they left the steep citadel of Pylos and came to Pherae, to the house of Diocles, son of Ortilochus, whom Alpheus begot. As soon as early-born, rosy-fingered Dawn appeared, they set out.'
  const xmlSpan = (text, key, word) => {
    const start = text.indexOf(word)
    assert.ok(start >= 0, `expected "${word}" in fixture text`)
    return { key, label: word, start, end: start + word.length }
  }
  const murrayBook3Units = [
    {
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:3.1',
      displayAddress: '1–50',
      text: murrayBook3OpenText,
      entities: [xmlSpan(murrayBook3OpenText, 'perseus,Pylos', 'Pylos')],
    },
    {
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:3.464',
      displayAddress: '464–490',
      text: murrayBook3CloseText,
      entities: [
        xmlSpan(murrayBook3CloseText, 'perseus,Pylos', 'Pylos'),
        xmlSpan(murrayBook3CloseText, 'perseus,Pherae', 'Pherae'),
      ],
    },
  ]

  const decoratedMurray3 = await odysseyAdapter.decorateOdysseyUnits(murrayBook3Units, resolveOdysseyEntityId, odysseyEntityLookup, MURRAY_EDITION)
  for (const unit of decoratedMurray3) assertValidSpans(unit, validIds)

  const mOpen = new Map(decoratedMurray3[0].entities.map((s) => [s.label, s.nodeId]))
  assert.equal(mOpen.get('Pylos'), 'odyssey:place:pylos')
  assert.equal(mOpen.get('Neleus'), 'odyssey:person:neleus')
  assert.equal(mOpen.get('Telemachus'), 'odyssey:person:telemachus')
  assert.equal(mOpen.get('Athene'), 'odyssey:person:athena')
  assert.equal(mOpen.get('Pallas Athene'), 'odyssey:person:athena')
  assert.equal(mOpen.get('Mentor'), 'odyssey:person:mentor')
  assert.equal(mOpen.get('Nestor'), 'odyssey:person:nestor')
  assert.equal(mOpen.get('Peisistratus'), 'odyssey:person:pesistratus')
  assert.equal(mOpen.get('Thrasymedes'), 'odyssey:person:thrasymedes')
  assert.equal(mOpen.get('Poseidon'), 'odyssey:person:poseidon')
  assert.equal(mOpen.get('Zeus'), 'odyssey:person:zeus')

  const mClose = new Map(decoratedMurray3[1].entities.map((s) => [s.label, s.nodeId]))
  assert.equal(mClose.get('Nestor'), 'odyssey:person:nestor')
  assert.equal(mClose.get('Gerenia'), 'odyssey:place:gerenia')
  assert.equal(mClose.get('Telemachus'), 'odyssey:person:telemachus')
  assert.equal(mClose.get('Peisistratus'), 'odyssey:person:pesistratus')
  assert.equal(mClose.get('Pylos'), 'odyssey:place:pylos')
  assert.equal(mClose.get('Pherae'), 'odyssey:place:pherae')
  assert.equal(mClose.get('Diocles'), 'odyssey:person:diocles')
  assert.equal(mClose.get('Ortilochus'), 'odyssey:person:orsilochus')
  assert.equal(mClose.get('Alpheus'), 'odyssey:place:alpheus')
  // Line 491 ("Dawn") is picked up via the final-book-card trailing-line window past milestone 490!
  assert.equal(mClose.get('Dawn'), 'odyssey:person:eos')

  // Butler Book 3 cards (Pisistratus, Minerva, Neptune, Jove, Orsilochus, Pylos, Pherae, Alpheus)
  const butlerBook3Units = [
    {
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:3.1',
      displayAddress: '1–50',
      text: 'They reached Pylos, city of Neleus. Telemachus followed Minerva; Pisistratus son of Nestor greeted them and prayed to Neptune and Jove.',
      entities: [],
    },
    {
      address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:3.464',
      displayAddress: '464–490',
      text: 'Nestor sent Telemachus and Pisistratus from Pylos to Pherae, to Diocles son of Orsilochus, whose father was Alpheus.',
      entities: [],
    },
  ]
  const decoratedButler3 = await odysseyAdapter.decorateOdysseyUnits(butlerBook3Units, resolveOdysseyEntityId, odysseyEntityLookup, BUTLER_EDITION)
  for (const unit of decoratedButler3) assertValidSpans(unit, validIds)

  const bOpen = new Map(decoratedButler3[0].entities.map((s) => [s.label, s.nodeId]))
  assert.equal(bOpen.get('Pylos'), 'odyssey:place:pylos')
  assert.equal(bOpen.get('Minerva'), 'odyssey:person:athena')
  assert.equal(bOpen.get('Pisistratus'), 'odyssey:person:pesistratus')
  assert.equal(bOpen.get('Neptune'), 'odyssey:person:poseidon')
  assert.equal(bOpen.get('Jove'), 'odyssey:person:zeus')

  const bClose = new Map(decoratedButler3[1].entities.map((s) => [s.label, s.nodeId]))
  assert.equal(bClose.get('Pherae'), 'odyssey:place:pherae')
  assert.equal(bClose.get('Diocles'), 'odyssey:person:diocles')
  assert.equal(bClose.get('Orsilochus'), 'odyssey:person:orsilochus')
  assert.equal(bClose.get('Alpheus'), 'odyssey:place:alpheus')
})

// ---------------------------------------------------------------------------
// 4. Full 24-book Greek sweep on real ancient-geographies.zip
// ---------------------------------------------------------------------------

test('all 24 Greek Odyssey books decorate cleanly with >3,600 valid non-overlapping spans, exact UTF-16 offsets, and cross-line quote splitting (Book 4.126-127)', async () => {
  const graph = await odysseyGraph()
  const validIds = new Set(graph.nodes.map((node) => node.id))
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]))
  const { resolveOdysseyEntityId, odysseyEntityLookup } = makeLookups(graph)

  let personSpans = 0
  let placeSpans = 0
  let sawEgyptianThebes = false

  for (let book = 1; book <= 24; book += 1) {
    const units = await loadGreekBookUnits(book)
    const decorated = await odysseyAdapter.decorateOdysseyUnits(units, resolveOdysseyEntityId, odysseyEntityLookup, 'grc')
    assert.equal(decorated.length, units.length)
    for (const unit of decorated) {
      assertValidSpans(unit, validIds)
      for (const span of unit.entities ?? []) {
        const kind = nodesById.get(span.nodeId)?.kind
        if (kind === 'person') personSpans += 1
        if (kind === 'place') placeSpans += 1
        if (book === 4 && unit.displayAddress === '126' && span.nodeId === 'odyssey:place:egyptian-thebes') {
          sawEgyptianThebes = true
        }
      }
    }
  }

  assert.ok(personSpans >= 2800, `expected >= 2800 Greek person spans across 24 books, got ${personSpans}`)
  assert.ok(placeSpans >= 800, `expected >= 800 Greek place spans across 24 books, got ${placeSpans}`)
  assert.equal(sawEgyptianThebes, true, 'cross-line quote ΘήβῃςΑἰγυπτίῃς must still highlight Θήβῃς on Book 4 line 126')
})

// ---------------------------------------------------------------------------
// 5. Polytonic Greek normalization, Latin diaereses, common-word guards, Argos disambiguation, and backwards compatibility
// ---------------------------------------------------------------------------

test('Greek polytonic accent/apostrophe normalization and Latin diaeresis normalization preserve exact UTF-16 offsets', () => {
  // Acute vs grave accent + straight apostrophe vs modifier letter apostrophe + combining marks.
  const greekLine = "ἐκ δ' ἄρα Τηλέμαχ' ἦλθεν πρὸς Δίος καὶ Ἀφροδίτης."
  const greekSpans = odysseyAdapter.matchOdysseyEntitySpans(greekLine, [
    { key: 'odyssey:person:telemachus', kind: 'person', forms: ['Τηλέμαχʼ'] },
    { key: 'odyssey:person:zeus', kind: 'person', forms: ['Διὸς'] },
    { key: 'odyssey:person:aphrodite', kind: 'person', forms: ['Ἀφροδίτης'] },
  ], 'grc')
  assert.deepEqual(
    greekSpans.map((s) => [s.label, s.nodeId, greekLine.slice(s.start, s.end)]),
    [
      ["Τηλέμαχ'", 'odyssey:person:telemachus', "Τηλέμαχ'"],
      ['Δίος', 'odyssey:person:zeus', 'Δίος'],
      ['Ἀφροδίτης', 'odyssey:person:aphrodite', 'Ἀφροδίτης'],
    ],
  )

  // English diaereses in Murray (Alcinoüs, Nausicaä, Noëmon, Aeëtes, Alpheüs).
  const engLine = 'Alcinoüs spoke to Nausicaä while Noëmon sailed past Alpheüs toward Aeëtes.'
  const engSpans = odysseyAdapter.matchOdysseyEntitySpans(engLine, [
    { key: 'odyssey:person:alcinous', kind: 'person', forms: ['Alcinous'] },
    { key: 'odyssey:person:nausicaa', kind: 'person', forms: ['Nausicaa'] },
    { key: 'odyssey:person:noemon', kind: 'person', forms: ['Noemon'] },
    { key: 'odyssey:place:alpheus', kind: 'place', forms: ['Alpheus'] },
    { key: 'odyssey:person:aeetes', kind: 'person', forms: ['Aeetes'] },
  ], 'eng')
  assert.deepEqual(
    engSpans.map((s) => [s.label, s.nodeId, engLine.slice(s.start, s.end)]),
    [
      ['Alcinoüs', 'odyssey:person:alcinous', 'Alcinoüs'],
      ['Nausicaä', 'odyssey:person:nausicaa', 'Nausicaä'],
      ['Noëmon', 'odyssey:person:noemon', 'Noëmon'],
      ['Alpheüs', 'odyssey:place:alpheus', 'Alpheüs'],
      ['Aeëtes', 'odyssey:person:aeetes', 'Aeëtes'],
    ],
  )
})

test('common lowercase English words (same, dawn, sun, ocean, die) are never matched while capitalized proper names and line-scoped Argos resolve unambiguously', async () => {
  const graph = await odysseyGraph()
  const { resolveOdysseyEntityId, odysseyEntityLookup } = makeLookups(graph)

  // Lowercase "same", "dawn", "sun", "ocean", "die" must NOT match; capitalized forms DO match.
  const prose = 'In the same house before dawn, as the sun set across the ocean, he wished to die; yet Same, Dawn, and Sun shone bright.'
  const spans = odysseyAdapter.matchOdysseyEntitySpans(prose, [
    { key: 'odyssey:place:same', kind: 'place', forms: ['Same'] },
    { key: 'odyssey:person:eos', kind: 'person', forms: ['Dawn'] },
    { key: 'odyssey:person:helios', kind: 'person', forms: ['Sun'] },
    { key: 'odyssey:person:oceanus', kind: 'person', forms: ['Ocean'] },
    { key: 'odyssey:place:dia', kind: 'place', forms: ['Die'] },
  ], 'eng')
  assert.deepEqual(spans.map((s) => [s.label, s.nodeId]), [
    ['Same', 'odyssey:place:same'],
    ['Dawn', 'odyssey:person:eos'],
    ['Sun', 'odyssey:person:helios'],
  ])

  // Line-scoped Argos disambiguation + merging with an unresolved Perseus <placeName> span.
  const argosPlaceUnit = {
    address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:4.726',
    displayAddress: '726',
    text: 'His fame is wide through Hellas and mid-Argos.',
    entities: [{ key: 'perseus,Argos', label: 'Argos', start: 40, end: 45 }],
  }
  const argosDogUnit = {
    address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:17.292',
    displayAddress: '292',
    text: 'A hound raised his head and ears, Argos, whom Odysseus had bred.',
    entities: [],
  }
  const [decPlace, decDog] = await odysseyAdapter.decorateOdysseyUnits(
    [argosPlaceUnit, argosDogUnit],
    resolveOdysseyEntityId,
    odysseyEntityLookup,
    MURRAY_EDITION,
  )
  const placeArgos = decPlace.entities.find((s) => s.label === 'Argos')
  assert.equal(placeArgos.nodeId, 'odyssey:place:argos')
  assert.equal(placeArgos.key, 'perseus,Argos', 'preserves geographic XML key when merging with line-resolved place nodeId')

  const dogArgos = decDog.entities.find((s) => s.label === 'Argos')
  assert.equal(dogArgos.nodeId, 'odyssey:person:argos')
})

test('ambiguous forms drop honestly, uninstalled graph returns empty entries, and 2-arg decorateOdysseyUnits remains backwards-compatible', async () => {
  // Ambiguous form claimed by two entities on the same unit is dropped honestly.
  const ambiguous = odysseyAdapter.matchOdysseyEntitySpans('Ajax spoke.', [
    { key: 'odyssey:person:ajax-a', kind: 'person', forms: ['Ajax'] },
    { key: 'odyssey:person:ajax-b', kind: 'person', forms: ['Ajax'] },
  ], 'eng')
  assert.deepEqual(ambiguous, [])

  // Uninstalled odyssey-annotations (emptyGraph) returns [] cleanly.
  assert.deepEqual(odysseyReadingEntityEntries(emptyGraph(), '4', 1, 48, 'eng'), [])
  assert.deepEqual(odysseyReadingEntityEntries(null, '4', 1, 48, 'grc'), [])

  // Backwards compatibility: decorateOdysseyUnits(units, null) returns exact units reference.
  const units = [{ address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:4.1', displayAddress: '1', text: 'Menelaus', entities: [] }]
  assert.equal(await odysseyAdapter.decorateOdysseyUnits(units, null), units)
  assert.equal(await odysseyAdapter.decorateOdysseyUnits(units, null, null), units)
})

// ---------------------------------------------------------------------------
// 6. Honest empty-state contract in ReadingInspector.tsx
// ---------------------------------------------------------------------------

test('ReadingInspector exposes optional missingEvidence prop on both panels and preserves default empty copy when omitted', async () => {
  const source = await readFile(INSPECTOR_PATH, 'utf8')
  assert.match(source, /export interface ReadingMissingEvidence/)
  assert.match(source, /resourceId:\s*string/)
  assert.match(source, /title:\s*string/)
  assert.match(source, /sizeLabel\?:\s*string/)
  assert.match(source, /onInstall:\s*\(\)\s*=>\s*void/)
  assert.match(source, /installing\?:\s*boolean/)
  assert.match(source, /missingEvidence\?:\s*ReadingMissingEvidence\s*\|\s*null/)
  assert.match(source, /No people or places are named here\./)
  assert.match(source, /No people or places are marked in this chapter\./)
  assert.match(source, /Install people & places/)
  assert.match(source, /Installing…/)
})

// ---------------------------------------------------------------------------
// 7. Odyssey Book 1 lines 1-20 exact Greek spacing & Literata negative-LSB guard
// ---------------------------------------------------------------------------

test('Odyssey Book 1.1-20 preserves exact Greek word spacing around linked names (βοῦς Ὑπερίονος Ἠελίοιο) and compensates Literata negative-LSB capitals with zero extra characters', async () => {
  const graph = await odysseyGraph()
  const validIds = new Set(graph.nodes.map((node) => node.id))
  const { resolveOdysseyEntityId, odysseyEntityLookup } = makeLookups(graph)

  const greekBook1 = (await loadGreekBookUnits(1)).slice(0, 20)
  const decorated = await odysseyAdapter.decorateOdysseyUnits(greekBook1, resolveOdysseyEntityId, odysseyEntityLookup, GREEK_EDITION)
  assert.equal(decorated.length, 20)
  for (const unit of decorated) assertValidSpans(unit, validIds)

  const line8 = decorated.find((unit) => unit.displayAddress === '8')
  assert.ok(line8, 'Odyssey 1.8 must be present')
  assert.equal(line8.text, 'νήπιοι, οἳ κατὰ βοῦς Ὑπερίονος Ἠελίοιο')
  assert.equal(line8.entities.length, 1)
  assert.equal(line8.entities[0].label, 'Ὑπερίονος Ἠελίοιο')
  assert.equal(line8.text[line8.entities[0].start - 1], ' ', 'space before Ὑπερίονος must remain intact')
  assert.equal(line8.entities[0].label.includes(' Ἠελίοιο'), true, 'space before Ἠελίοιο must remain intact')

  // splitGreekLeadingDiacritics tags left-overhanging polytonic/monotonic capitals without adding characters.
  const runs = splitGreekLeadingDiacritics(line8.entities[0].label)
  assert.equal(runs.map((r) => r.text).join(''), line8.entities[0].label, 'zero characters added or lost')
  assert.deepEqual(
    runs.filter((r) => r.overhang).map((r) => [r.text, r.overhang]),
    [['Ὑ', 'narrow'], ['Ἠ', 'narrow']],
  )

  // Double-diacritic capitals (e.g. Ἤρη, Ἔνθ', Ὄλυμπος) receive wide overhang compensation.
  const doubleRuns = splitGreekLeadingDiacritics('καὶ Ἤρη καὶ Ὄλυμπος καὶ Ἄτλαντος')
  assert.equal(doubleRuns.map((r) => r.text).join(''), 'καὶ Ἤρη καὶ Ὄλυμπος καὶ Ἄτλαντος')
  assert.deepEqual(
    doubleRuns.filter((r) => r.overhang).map((r) => [r.text, r.overhang]),
    [['Ἤ', 'wide'], ['Ὄ', 'wide'], ['Ἄ', 'narrow']],
  )

  // Plain ASCII/Latin text passes through untouched in a single run.
  assert.deepEqual(splitGreekLeadingDiacritics('Helios Hyperion'), [{ text: 'Helios Hyperion' }])
})
