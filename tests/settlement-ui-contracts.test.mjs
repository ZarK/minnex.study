import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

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
        // Try the next extension before the default resolver.
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(resolveTsExtensionsLoader)}`, import.meta.url)

const {
  settlementCapitalText,
  settlementDisplayNames,
  settlementIdentityText,
  settlementPopulationSummary,
  settlementSourceRecords,
} = await import('../src/components/atlas/world/settlement-detail.ts')

const worldMap = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')
const inspector = await readFile(new URL('../src/components/atlas/world/WorldFeatureInspector.tsx', import.meta.url), 'utf8')
const cardModel = await readFile(new URL('../src/components/atlas/world/cards/feature-card-model.ts', import.meta.url), 'utf8')
const structured = await readFile(new URL('../src/components/atlas/world/WorldStructuredView.tsx', import.meta.url), 'utf8')
const controls = await readFile(new URL('../src/components/atlas/world/WorldLayerControls.tsx', import.meta.url), 'utf8')
const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
const tileClient = await readFile(new URL('../src/resources/world-atlas-tiles.ts', import.meta.url), 'utf8')
const atlasApi = await readFile(new URL('../src/resources/world-atlas-api.ts', import.meta.url), 'utf8')
const mapKey = await readFile(new URL('../src/components/atlas/world/map-key.ts', import.meta.url), 'utf8')
const marks = await readFile(new URL('../src/components/atlas/world/settlement-marks.ts', import.meta.url), 'utf8')

test('cities are a dedicated default-on tier, not the places layer', () => {
  assert.match(mapKey, /settlements: 'Cities'/)
  assert.match(mapKey, /landmarks: 'Places'/)
  assert.match(workspace, /metadata\.settlementPackAvailability/)
  // Without Cities through time the Layers popover offers to add it instead of a dead checkbox.
  assert.match(controls, /Download Cities through time/)
  assert.match(controls, /onOpenLibrary=\{onOpenLibrary\}/)
  assert.match(structured, /settlementPackAvailability === 'installed' \|\| settlementPackAvailability === null/)
  assert.match(mapKey, /SETTLEMENT_INSTALL_NOTE/)
  assert.match(mapKey, /SETTLEMENT_UNAVAILABLE_NOTE/)
})

test('the scene, tiles, counts and details all use the same selected instant', () => {
  assert.match(workspace, /useWorldScene\(\{[\s\S]*?year,\s*grain: timeGrain,\s*offsetMs: yearOffsetMs/)
  assert.match(workspace, /useWorldCounts\(\{ enabled: worldReady && listMode, year, zoom: sceneZoom, grain: timeGrain, offsetMs: yearOffsetMs \}\)/)
  assert.match(workspace, /useWorldFeature\([\s\S]*?\{ year, grain: timeGrain, offsetMs: yearOffsetMs \}/)
  // The world search keeps its year-aware contract for the rail's search field.
  assert.match(atlasApi, /fetchWorldSearch\(trimmed, year, \{ signal: controller\.signal, grain, offsetMs \}\)/)
  assert.match(atlasApi, /\[query, year, enabled, grain, offsetMs\]/)
})

test('settlement hover names the direct mark before selection without a chooser', () => {
  assert.match(worldMap, /picked\?\.family === 'direct' && properties\.kind === 'settlement'/)
  // Capital status first, then its size in plain words ("City, about 71,000 people").
  assert.match(worldMap, /kind: \[capital \? \(capitalOf \? `Capital of \$\{capitalOf\}` : 'Capital in this year'\) : null, settlementSizePhrase\(properties\)\]/)
  assert.doesNotMatch(worldMap, /Choose what to open/)
})

test('marks, names, hover, and vector source share the settlement identity', () => {
  assert.match(worldMap, /'world-settlements': worldVectorSource\('settlements'/)
  assert.match(tileClient, /WORLD_ATLAS_YEAR_TILE_LAYERS[\s\S]*?'settlements'/)
  for (const layer of ['settlements-hover', 'settlements-points', 'settlements-capital-dots', 'settlements-marks', 'settlements-hover-mark', 'settlements-labels', 'settlements-mark-room']) {
    assert.match(worldMap, new RegExp(`id: '${layer}'[\\s\\S]*?source: 'world-settlements'[\\s\\S]*?'source-layer': 'settlements'`))
  }
  assert.match(worldMap, /promoteId: 'id'/)
  assert.match(marks, /\['get', 'capital'\]/)
  assert.match(marks, /'symbol-sort-key': \['coalesce', \['get', 'mapPriority'\]/)
  // MapLibre resolves symbol collisions from the end of the style toward the beginning, so
  // higher-priority names occur later in this source: a journey's stops, then the room the
  // capitals' and great cities' marks keep, their names, the smaller cities, towns and places,
  // and last the notable places.
  const minorLandmarks = worldMap.indexOf("id: 'landmarks-points-minor'")
  const rankedLandmarks = worldMap.indexOf("id: 'landmarks-points'")
  const gazetteerLabels = worldMap.indexOf("id: 'gazetteer-points'")
  const smallerSettlements = worldMap.indexOf("id: 'settlements-marks'")
  const settlementLabels = worldMap.indexOf("id: 'settlements-labels'")
  const markRoom = worldMap.indexOf("id: 'settlements-mark-room'")
  const journeyLabels = worldMap.indexOf("id: 'journey-marker-labels'")
  assert.ok(minorLandmarks < rankedLandmarks, 'ranked places outrank minor places')
  assert.ok(rankedLandmarks < gazetteerLabels, 'gazetteer places outrank curated places')
  assert.ok(gazetteerLabels < smallerSettlements, 'settlements outrank places and gazetteer names')
  assert.ok(smallerSettlements < settlementLabels, 'capitals and great cities name themselves before smaller cities')
  assert.ok(settlementLabels < markRoom, 'no name covers a capital or a great city')
  assert.ok(markRoom < journeyLabels, 'the numbers of a shown journey remain above every city')
})

test('the city card leads with names, observations, capitals and rank, and keeps its sources one fold away', () => {
  // The five key facts of a city, in the card's own order.
  for (const copy of [
    'Period name',
    'Modern name',
    'No period name is recorded for this year.',
    'Population observation',
    'Capital status',
    'Importance rank',
  ]) assert.ok(cardModel.includes(`'${copy}'`), `a city's key facts say: ${copy}`)
  // How a rank was reached and the exact source records live in Sources & details.
  for (const copy of ['Rank basis', 'Settlement dates', 'Source records']) assert.ok(inspector.includes(copy), copy)
  assert.ok(
    inspector.indexOf('function CreditsSection') < inspector.indexOf('heading="Source records"'),
    'technical settlement records stay inside Credits & use instead of crowding the main facts',
  )
  assert.ok(
    inspector.indexOf('<SourcesAndDetails>') < inspector.indexOf('<CreditsSection'),
    'credits sit inside the collapsed Sources & details',
  )
})

test('the List provides the same settlement facts through keyboard-operable table rows', () => {
  assert.match(structured, /heading: WORLD_LAYER_LABELS\.settlements/)
  assert.match(structured, /scene\.layers\.settlements/)
  for (const heading of ['Period name', 'Modern name', 'Population observation', 'Rank', 'Capital', 'Sources']) {
    assert.match(structured, new RegExp(`header: '${heading}'`))
  }
  assert.match(structured, /stringProperty\(feature, 'nameSourceId'\)/)
  assert.match(structured, /stringListProperty\(feature, 'capitalSourceIds'\)/)
  assert.match(structured, /settlementSourceSummary\(feature, scene\.credits\)/)
  assert.match(structured, /Natural Earth populated places/)
  assert.match(structured, /tabIndex=\{index === rovingIndex \? 0 : -1\}/)
  assert.match(structured, /onKeyDown=\{handleKeyDown\}/)
  assert.match(structured, /<div className="overflow-x-auto">[\s\S]*?<table className="mt-3 w-full min-w-max text-left">/)
  assert.match(structured, /'py-2 pr-3 text-style-body whitespace-nowrap text-study-text'/)
})

test('settlement detail presentation consumes the worker wire shape without losing names, years, or claim sources', () => {
  const detail = {
    id: 'settlement:roma',
    kind: 'settlement',
    name: 'Roma',
    displayName: 'Roma',
    modernName: 'Rome',
    nameStatus: 'period',
    periodNameAvailable: true,
    description: 'Historical capital and settlement',
    location: { longitude: 12.48, latitude: 41.89, country: 'Italy', sourceIds: ['wikidata'], claim: {} },
    time: { startYear: -752, endYear: null, label: 'From 753 BCE', sourceIds: ['pleiades'], activeAtYear: true, claim: {} },
    population: {
      value: 800_000,
      observationYear: 1,
      relationship: 'nearest',
      sourceId: 'chandler',
      sourceIds: ['chandler'],
      sourceRecord: 'roma-1',
      globalRank: 1,
      source: { id: 'chandler', label: 'Chandler city populations' },
    },
    populationValue: 800_000,
    populationYear: 1,
    populationRelationship: 'nearest',
    populationSourceId: 'chandler',
    globalRank: 1,
    isCapital: true,
    capitalOf: ['Roman Empire'],
    capitals: [{
      territoryId: 'territory:roman-empire',
      territoryLabel: 'Roman Empire',
      sourceId: 'settlement-claims',
      sourceIds: ['settlement-claims', 'wikidata'],
      startYear: -26,
      endYear: 395,
      claim: {},
    }],
    identities: { pleiades: '423025', wikidata: ['Q220', 'Q1747689'] },
    identityClaims: [{ system: 'wikidata', value: 'Q220', sourceIds: ['settlement-claims', 'wikidata'], claim: {} }],
    names: [{ sourceId: 'pleiades', sourceIds: ['pleiades'], sourceRecord: '423025', name: 'Roma', claim: {} }],
    populationClaims: [{
      sourceId: 'chandler',
      sourceIds: ['chandler'],
      sourceRecord: 'roma-1',
      observationYear: 1,
      population: 800_000,
    }],
    capitalClaims: [{ sourceId: 'settlement-claims', sourceIds: ['settlement-claims', 'wikidata'], territoryId: 'territory:roman-empire' }],
    credits: [
      { id: 'chandler', label: 'Chandler city populations' },
      { id: 'settlement-claims', label: 'Reviewed settlement claims' },
    ],
  }

  assert.deepEqual(settlementDisplayNames(detail), { periodName: 'Roma', modernName: 'Rome' })
  assert.deepEqual(settlementPopulationSummary(detail), {
    label: '800,000 in 1 CE',
    globalRank: 1,
    basis: 'Nearest published observation · Chandler city populations',
  })
  // The years it was the capital, as search offers them.
  assert.equal(settlementCapitalText(detail), 'Capital of Roman Empire, 27 BCE – 395 CE')
  assert.deepEqual(settlementIdentityText(detail), [
    'pleiades: 423025',
    'wikidata: Q220',
    'wikidata: Q1747689',
  ])
  const sources = settlementSourceRecords(detail)
  for (const sourceId of ['chandler', 'pleiades', 'settlement-claims', 'wikidata']) {
    assert.ok(sources.some((source) => source.includes(sourceId)), `shows exact ${sourceId} claim source`)
  }
  assert.ok(sources.some((source) => source.includes('Chandler city populations')), 'keeps the dataset credit label')
  assert.ok(sources.includes('pleiades: 423025'), 'keeps the exact period-name record')
  assert.ok(sources.includes('chandler: roma-1'), 'keeps the exact population record')
})
