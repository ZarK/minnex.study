// The card of a thing drawn on the world map (src/components/atlas/world/cards/
// feature-card-model.ts, rendered by WorldFeatureInspector.tsx): what it is, its one meta
// line, the few facts that lead, how a realm's borders step through its life, and where the
// card keeps its sources. The records are real server answers: the world map's query engine
// runs over the miniature authentic index in tests/fixtures/world-atlas-rows.mjs (Cliopatria,
// ArchaeoGLOBE, Wikidata). The neighbouring Roman borders below (ids 1137 and 1162) and the
// realm's full lifespan are pinned from the full Cliopatria index the app builds.

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { createWorldAtlasIndexes, createWorldAtlasSchema } = await import('../server/atlas/world/world-atlas-schema.mjs')
const { WorldAtlasQueryEngine } = await import('../server/atlas/world/world-atlas-worker.mjs')
const { insertWorldAtlasFixture } = await import('./fixtures/world-atlas-rows.mjs')
const {
  approximateArea,
  bordersSteps,
  bordersWindow,
  compactYearSpan,
  featureSourceLinks,
  goToTimeYear,
  historicalRealmLifespan,
  installedSummary,
  mapObjectBadge,
  mapObjectKeyFacts,
  mapObjectKindLabel,
  mapObjectMetaParts,
  otherNames,
  parseBarringtonReference,
  placeStory,
  realmLifespan,
  sameNameWritten,
  summaryArticleUrl,
  traceLeadSentence,
} = await import('../src/components/atlas/world/cards/feature-card-model.ts')
const { normalizeHistoricalEraNotation } = await import('../src/components/atlas/world/year-format.ts')

test('a name written another way is the same name; a renamed city is not', () => {
  // Natural Earth writes Cuzco where the history tables and Wikidata write Cusco.
  assert.equal(sameNameWritten('Cuzco', 'Cusco'), true)
  assert.equal(sameNameWritten('Ho Chi Minh City', 'Ho Chi Minh'), true)
  assert.equal(sameNameWritten('Xi\'an', 'Xian'), true)
  for (const [older, today] of [['Byzantium', 'Istanbul'], ['Leningrad', 'Saint Petersburg'], ['Bombay', 'Mumbai'], ['Edo', 'Tokyo']]) {
    assert.equal(sameNameWritten(older, today), false, older)
  }
  // A realm's other names are its card's "Also called", never the name it is shown under.
  assert.deepEqual(otherNames({ otherNames: ['Persian Empire'] }, 'Achaemenid Empire'), ['Persian Empire'])
  assert.deepEqual(otherNames({ otherNames: ['Persian Empire'] }, 'Persian Empire'), [])
  assert.deepEqual(otherNames({}, 'Rome'), [])
})

describe('map object cards over real world map records', () => {
  let directory
  let engine

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-atlas-cards-'))
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    createWorldAtlasIndexes(database)
    database.close()
    engine = new WorldAtlasQueryEngine(databasePath)
  })

  after(async () => {
    engine?.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('the Roman Empire at 48 CE states its own lifespan, never the years of the borders shown', () => {
    const realm = engine.feature('territory:1145', { year: 48 })
    assert.equal(mapObjectKindLabel(realm), 'Realm')
    // The fixture index holds four sets of Roman borders, 31 BCE to 126 CE.
    assert.deepEqual(realmLifespan(realm), { startYear: -30, endYear: 126, label: '31 BCE – 126 CE' })
    const meta = mapObjectMetaParts(realm, { year: 48, yearLabel: '48 CE' })
    assert.deepEqual(meta, ['Realm', '31 BCE – 126 CE', 'about 3.9 million km² in 48 CE'])
    assert.ok(!meta.join(' · ').includes('43'), 'the borders window never stands for the realm’s span')
    // The borders shown are their own, smaller fact.
    assert.deepEqual(bordersWindow(realm), { startYear: 43, endYear: 50, label: '43–50 CE' })
    // Outside the shown borders the area is dated by them, not by the year on screen.
    assert.equal(mapObjectMetaParts(realm, { year: 60, yearLabel: '60 CE' })[2], 'about 3.9 million km² in 43–50 CE')
    // The one exception badge opens the reconstruction note.
    assert.deepEqual(mapObjectBadge(realm), { label: 'Approximate', note: realm.about.note })
  })

  test('a realm leads with at most five installed facts and the Wikipedia article it links', () => {
    const realm = engine.feature('territory:1145', { year: 48 })
    const facts = mapObjectKeyFacts(realm)
    assert.ok(facts.length <= 5)
    assert.deepEqual(facts[0], { label: 'Area', value: '3,888,657 km²', numeric: true })
    assert.equal(summaryArticleUrl(realm), 'https://en.wikipedia.org/wiki/Roman_Empire')
    // A realm's description is a kind word, never a summary.
    assert.equal(installedSummary(realm), null)
    assert.deepEqual(featureSourceLinks(realm).map((link) => link.label), ['Wikipedia', 'Wikidata', 'Seshat'])
  })

  test('Go to its time appears only when the year on screen is outside the realm’s life', () => {
    const realm = engine.feature('territory:1145', { year: 48 })
    assert.equal(goToTimeYear(realm, 48), null)
    assert.equal(goToTimeYear(realm, 126), null)
    assert.equal(goToTimeYear(realm, -200), -30)
    assert.equal(goToTimeYear(realm, 476), 126)
  })

  test('the borders stepper moves to the borders right before and after the ones shown', () => {
    // The fixture index holds four sets of Roman borders with gaps between them; the record
    // lists all the others, so each step names the neighbouring borders, across a gap too.
    const realm = engine.feature('territory:1145', { year: 48 })
    assert.deepEqual(bordersSteps(realm), {
      previous: { year: 0, featureId: 'territory:1106' },
      next: { year: 117, featureId: 'territory:1236' },
    })
    // The first borders of the realm have nothing before them, the last nothing after.
    const first = engine.feature('territory:1080', { year: -30 })
    assert.deepEqual(bordersSteps(first), { previous: null, next: { year: -13, featureId: 'territory:1106' } })
    const last = engine.feature('territory:1236', { year: 117 })
    assert.equal(bordersSteps(last).next, null)
    assert.deepEqual(bordersSteps(last).previous, { year: 50, featureId: 'territory:1145' })

    // In the full index (55 sets of Roman borders, 31 BCE – 394 CE) the record lists only the
    // twelve earliest others. For 43–50 CE that list reaches past them, so both neighbours are
    // named: 23–42 CE (territory 1137) and 51–59 CE (territory 1162).
    const fullLifespan = { startYear: -30, endYear: 394, label: '31 BCE – 394 CE' }
    const listed = [
      [1080, -30, -30], [1084, -29, -27], [1095, -26, -25], [1100, -24, -19], [1103, -18, -14], [1106, -13, 0],
      [1112, 1, 5], [1119, 6, 8], [1122, 9, 13], [1127, 14, 22], [1137, 23, 42], [1145, 43, 50], [1162, 51, 59],
    ].map(([id, startYear, endYear]) => ({ id: `territory:${id}`, name: 'Roman Empire', kind: 'territory', startYear, endYear, bordersStart: startYear, bordersEnd: endYear }))
    const at48 = { ...realm, lifespan: fullLifespan, related: { ...realm.related, otherYears: listed.filter((item) => item.id !== 'territory:1145') } }
    assert.deepEqual(bordersSteps(at48), {
      previous: { year: 42, featureId: 'territory:1137' },
      next: { year: 51, featureId: 'territory:1162' },
    })
    assert.equal(mapObjectMetaParts(at48, { year: 48, yearLabel: '48 CE' })[1], '31 BCE – 394 CE')
    // For 117–126 CE the twelve listed are all earlier and end at 50 CE, so neither neighbour is
    // in the list: each step carries the year beside the shown borders for the atlas to find.
    const at117 = { ...last, lifespan: fullLifespan, related: { ...last.related, otherYears: listed.slice(0, 12) } }
    assert.deepEqual(bordersSteps(at117), {
      previous: { year: 116, featureId: null },
      next: { year: 127, featureId: null },
    })
  })

  test('an alliance says what it is, lists its members, and borrows no member’s summary', () => {
    const alliance = engine.feature('territory:1033', { year: -45 })
    assert.equal(mapObjectKindLabel(alliance), 'Alliance')
    assert.equal(summaryArticleUrl(alliance), null)
    const madeUpOf = mapObjectKeyFacts(alliance).find((fact) => fact.label === 'Made up of')
    assert.equal(madeUpOf.value, 'Han Dynasty, Xiongnu')
  })

  test('a notable place reads its own description and offers its time', () => {
    // Wikidata classes Tenochtitlan as a big city: its card calls it a city, as search does.
    const tenochtitlan = engine.feature('landmark:Q13695', { year: 1400 })
    assert.equal(mapObjectKindLabel(tenochtitlan), 'City')
    assert.deepEqual(mapObjectMetaParts(tenochtitlan, { year: 1400, yearLabel: '1400 CE' }), ['City', '1 March 1325 CE – 13 August 1521 CE'])
    // An archaeological site is an ancient site, drawn like a settlement of its region.
    assert.equal(mapObjectKindLabel(engine.feature('landmark:Q18097', { year: 1400 })), 'Ancient site')
    assert.equal(installedSummary(tenochtitlan), 'former city-state in the Valley of Mexico')
    // Its dates lead the meta line; the facts add only what the meta line does not say.
    assert.deepEqual(mapObjectKeyFacts(tenochtitlan), [{ label: 'Location', value: 'Precise location' }])
    assert.equal(goToTimeYear(tenochtitlan, 2000), 1521)
    // A place that lasts to today keeps its modern line one fold away.
    const rome = engine.feature('landmark:Q220', { year: 48 })
    const story = placeStory(rome)
    assert.equal(story.lead, null)
    assert.equal(story.modernLine, 'capital city of Italy')
  })

  test('a farming and land-use region states its map, region and size, and five assessments', () => {
    const region = engine.feature('landuse:-50:113', { year: 0 })
    assert.equal(mapObjectKindLabel(region), 'Farming and land use')
    assert.deepEqual(mapObjectMetaParts(region, { year: 0, yearLabel: '1 BCE' }), ['Farming and land use', 'Map from 51 BCE', 'Southern Asia', 'about 67,000 km²'])
    assert.deepEqual(mapObjectKeyFacts(region).map((fact) => `${fact.label}: ${fact.value}`), [
      'Foraging: widespread',
      'Extensive farming: common',
      'Intensive farming: common',
      'Herding: common',
      'Urban centers: absent',
    ])
    assert.equal(installedSummary(region), 'Hunting and gathering shaped this landscape in the mapped period.')
  })
})

test('a city leads with its period and modern names, a published observation, capital status and rank', () => {
  // The worker's wire shape for Rome (tests/settlement-ui-contracts.test.mjs).
  const rome = {
    id: 'settlement:roma',
    kind: 'settlement',
    name: 'Roma',
    displayName: 'Roma',
    modernName: 'Rome',
    nameStatus: 'period',
    periodNameAvailable: true,
    description: 'Historical capital and settlement',
    time: { startYear: -752, endYear: null, label: 'From 753 BCE' },
    population: { value: 800_000, observationYear: 1, relationship: 'nearest', sourceId: 'chandler', globalRank: 1, source: { id: 'chandler', label: 'Chandler city populations' } },
    globalRank: 1,
    capitals: [{ territoryId: 'territory:roman-empire', territoryLabel: 'Roman Empire', startYear: -26, endYear: 395 }],
    links: { wikidata: 'https://www.wikidata.org/wiki/Q220', pleiades: 'https://pleiades.stoa.org/places/423025' },
  }
  assert.equal(mapObjectKindLabel(rome), 'City')
  assert.deepEqual(mapObjectMetaParts(rome, { year: 1, yearLabel: '1 CE' }), ['City', 'From 753 BCE'])
  assert.deepEqual(mapObjectKeyFacts(rome).map((fact) => `${fact.label}: ${fact.value}`), [
    'Period name: Roma',
    'Modern name: Rome',
    'Population observation: 800,000 in 1 CE',
    'Capital status: Capital of Roman Empire, 27 BCE – 395 CE',
    'Importance rank: #1',
  ])
  // No Wikipedia article is linked, so no summary is fetched or made up.
  assert.equal(summaryArticleUrl(rome), null)
  assert.equal(installedSummary(rome), null)
  assert.equal(goToTimeYear(rome, -800), -752)
})

test('dated finds lead with the dig story and say their area is approximate', () => {
  assert.equal(traceLeadSentence({ startYear: -8830, endYear: -7505 }), 'People left traces here across thirteen centuries — from about 8831 BCE to 7506 BCE.')
  assert.equal(traceLeadSentence({ startYear: -551, endYear: -551 }), 'People left traces here around 552 BCE.')
  const finds = { id: 'activity:-8080:6:4:9', kind: 'activity', name: 'Moose Creek', description: '', calendarRange: { startYear: -8830, endYear: -7505 } }
  assert.equal(mapObjectKindLabel(finds), 'Archaeological finds')
  assert.equal(mapObjectBadge(finds).label, 'Area approximate')
  assert.match(installedSummary(finds), /^People left traces here/)
})

test('year spans and areas read the way a person says them', () => {
  assert.equal(compactYearSpan(43, 50), '43–50 CE')
  assert.equal(compactYearSpan(48, 48), '48 CE')
  assert.equal(compactYearSpan(-30, -27), '31–28 BCE')
  assert.equal(compactYearSpan(-13, 1), '14 BCE – 1 CE')
  assert.equal(approximateArea(3_888_657.38), 'about 3.9 million km²')
  assert.equal(approximateArea(640_123), 'about 640,000 km²')
  assert.equal(approximateArea(66_915.4), 'about 67,000 km²')
  assert.deepEqual(parseBarringtonReference('BAtlas 44 E3 Roman city'), { knownFrom: 'the Barrington Atlas, map 44 E3', rest: 'Roman city' })
})

test('the card follows the one anatomy and keeps Seshat behind its own fold', async () => {
  const card = await readFile(new URL('../src/components/atlas/world/WorldFeatureInspector.tsx', import.meta.url), 'utf8')
  const seshat = await readFile(new URL('../src/components/atlas/world/cards/SeshatFactSheet.tsx', import.meta.url), 'utf8')
  // Retired layout: no "World atlas" heading, no kind badge, no "From Seshat" chip per section,
  // no "Other years" list, no "Show this period".
  for (const retired of ['heading="World atlas"', '>From Seshat<', 'Other years of this realm', 'Show this period', '<Badge']) {
    assert.ok(!card.includes(retired), `the card no longer has: ${retired}`)
  }
  // Sections in the anatomy's order, with Sources & details last.
  const order = ['heading="Key facts"', 'heading="Places here"', 'Neighbours in', '<AlsoHere', 'heading="Your notes"', '<MapObjectSources']
  const positions = order.map((marker) => card.indexOf(marker))
  assert.ok(positions.every((position) => position > 0), 'every section is present')
  assert.deepEqual([...positions].sort((first, second) => first - second), positions)
  assert.match(card, /Borders shown: \{label\}/)
  // The fact sheet is read only once its fold is opened, says when it needs a connection, and
  // carries Seshat's own licence.
  assert.match(seshat, /if \(!open\) \{\s*setState\(\{ status: 'closed' \}\)\s*return\s*\}/)
  assert.match(seshat, /Needs a connection/)
  assert.match(seshat, /CC BY-NC-SA 4\.0/)
})

test('the atlas shows a source as numbered stops and reads each stop’s own passage', async () => {
  const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(workspace, /journey=\{journeyMap\}/)
  assert.match(workspace, /journeyMapData\(journey, \{ (?:\.\.\.surfaceOptions, )?showLines: showJourneyLines, selectedStop \}\)/)
  assert.match(workspace, /<JourneyPanel/)
  assert.match(workspace, /<JourneyStopsTable/)
  // Read opens the stop's own passage with its place in the source, after the entry keeps the stop.
  assert.match(workspace, /navigateAtlas\(\{ stop: passage\.stop \}, 'replace'\)\s*shell\.openObject\(/)
  assert.match(workspace, /\{ source, item: passage\.readItem \}/)
  // Clear map replaces the entry without the source, its order and its stop.
  assert.match(workspace, /navigateAtlas\(\{ source: undefined, order: undefined, stop: undefined \}, 'replace'\)/)
  assert.match(workspace, /Your stops · shown at every year/)
  assert.match(workspace, /Moved to \$\{label\}/)
})

test('historicalRealmLifespan leads the card meta line while goToTimeYear still targets mapped borders, and BC/AD text normalizes to BCE/CE', () => {
  const saiteEgypt = {
    id: 'territory:235',
    kind: 'territory',
    name: 'Twenty-sixth Dynasty of Egypt',
    lifespan: { startYear: -614, endYear: -524, label: '615 BCE – 525 BCE' },
    historicalLifespan: { startYear: -663, endYear: -524, label: '664 BCE – 525 BCE' },
    bordersStart: -614,
    bordersEnd: -550,
    areaSqKm: 620_000,
  }
  assert.deepEqual(historicalRealmLifespan(saiteEgypt), { startYear: -663, endYear: -524, label: '664 BCE – 525 BCE' })
  assert.deepEqual(
    mapObjectMetaParts(saiteEgypt, { year: -573, yearLabel: '574 BCE' }),
    ['Realm', '664 BCE – 525 BCE', 'about 620,000 km² in 574 BCE'],
  )
  // At 650 BCE (inside historicalLifespan, outside mapped borders), goToTimeYear still offers a jump to 615 BCE.
  assert.equal(goToTimeYear(saiteEgypt, -649), -614)

  assert.equal(
    normalizeHistoricalEraNotation(
      'Beginning with the coronation of Nabopolassar in 626 BC and established in 612–609 BC, it fell in 539 BC; post-imperial (609 BC–c. 240 AD) from the 21st to the 7th century BC and AD 240.',
    ),
    'Beginning with the coronation of Nabopolassar in 626 BCE and established in 612–609 BCE, it fell in 539 BCE; post-imperial (609 BCE–c. 240 CE) from the 21st to the 7th century BCE and 240 CE.',
  )
  assert.equal(normalizeHistoricalEraNotation('British Columbia (BC) and Washington, D.C.'), 'British Columbia (BC) and Washington, D.C.')
})
