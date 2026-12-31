// Copy and control contracts for honest map ink and ground: today's borders are one
// checkbox in the Layers popover, the map key names them as present-day context, and the
// map keeps its accessible structured equivalent. Source-read so the shipped UI cannot
// silently drop the labels the browser audit exercised.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { register } from 'node:module'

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

const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
const layerControls = await readFile(new URL('../src/components/atlas/world/WorldLayerControls.tsx', import.meta.url), 'utf8')
const inspector = await readFile(new URL('../src/components/atlas/world/WorldFeatureInspector.tsx', import.meta.url), 'utf8')
const worldMap = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')
const structuredView = await readFile(new URL('../src/components/atlas/world/WorldStructuredView.tsx', import.meta.url), 'utf8')
const journeyPanel = await readFile(new URL('../src/components/atlas/world/JourneyPanel.tsx', import.meta.url), 'utf8')
const { BORDERS_TODAY_KEY_ROW, mapKeyRows } = await import('../src/components/atlas/world/map-key.ts')
const { CALM_ATLAS_STATE } = await import('../src/components/atlas/world/layer-studio.ts')

test('Parchment (calm-atlas) ships the exact default wash weights, multiply realms, and terrain defaults', () => {
  assert.equal(CALM_ATLAS_STATE.strengths.territories, 0.5)
  assert.equal(CALM_ATLAS_STATE.strengths.landuse, 0.15)
  assert.equal(CALM_ATLAS_STATE.strengths.landmarks, 1)
  assert.equal(CALM_ATLAS_STATE.strengths.settlements, 1)
  assert.equal(CALM_ATLAS_STATE.blends.territories, 'multiply')
  assert.equal(CALM_ATLAS_STATE.visibility.landuse, false)
  assert.equal(CALM_ATLAS_STATE.visibility.activity, false)
  assert.equal(CALM_ATLAS_STATE.terrainStrength, 0.62)
  assert.equal(CALM_ATLAS_STATE.terrainExaggeration, 1.36)
  assert.notEqual(CALM_ATLAS_STATE.visibility.landmarks, false)
  assert.notEqual(CALM_ATLAS_STATE.visibility.settlements, false)
})

test('today’s borders are one checkbox in the Layers popover, never a floating toggle', () => {
  assert.match(layerControls, /label="Today’s borders"/)
  assert.match(layerControls, /name="today-borders-reference"/)
  assert.match(layerControls, /Present-day national lines, not historical realms\./)
  assert.match(layerControls, /Always shown for today’s map\./)
  assert.doesNotMatch(workspace, /today-borders-reference-map/)
  assert.doesNotMatch(workspace, /Today’s borders, for reference/)
})

test('the map key names today’s borders as present-day context', () => {
  assert.equal(BORDERS_TODAY_KEY_ROW.label, 'Today’s borders')
  assert.equal(BORDERS_TODAY_KEY_ROW.behavior, 'today-reference')
  const rows = mapKeyRows([], {}, {}, { bordersTodayVisible: true })
  assert.deepEqual(rows, [BORDERS_TODAY_KEY_ROW])
})

test('living-landscapes and Land use overlays are hidden from Earth Map Studio while history-first ground remains default', () => {
  assert.doesNotMatch(layerControls, /Download Living landscapes/)
  assert.match(workspace, /useState<MapLens>\('history'\)/)
  assert.match(worldMap, /Open ground currently selects/)
})

test('realm inspection keeps landscape and overlap information behind quiet disclosures', () => {
  assert.match(inspector, /Landscape at this point/)
  assert.match(inspector, /Biogeographic realm/)
  assert.match(inspector, /Today’s landscape character/)
  assert.match(inspector, /Other realms here/)
})

test('the selected place and a shown journey stay GeoJSON and update immediately with setData', () => {
  for (const sourceId of [
    'corpus-uncertain-areas',
    'corpus-highlight',
    'corpus-context-places',
    'journey-lines',
    'journey-arrows',
    'journey-markers',
  ]) {
    assert.match(worldMap, new RegExp(`['\"]${sourceId}['\"]:\\s*emptyGeojsonSource\\(\\)`))
    assert.match(worldMap, new RegExp(`setSourceData\\(map, ['\"]${sourceId}['\"]`))
  }
  assert.match(worldMap, /source\?\.setData\(collection/)
  // The authored journeys are gone from the map entirely, and so are the faint dots of places
  // only a several-place passage names and the "×n" counts printed beside lines.
  for (const retired of ['corpus-route-lines', 'corpus-stops', 'chronology-markers', 'routeVisible', 'journey-cluster-members', 'journey-leg-counts']) {
    assert.doesNotMatch(worldMap, new RegExp(retired))
  }
})

test('a journey disc keeps its room from every label and names its place beside it', () => {
  // MapLibre places later layers first: the numbers and badges claim their room before the
  // journey's own names, and those before any city label, so no name lies half under a disc.
  const settlementLabels = worldMap.indexOf("id: 'settlements-labels'")
  const journeyNames = worldMap.indexOf("id: 'journey-marker-names'")
  const journeyNumbers = worldMap.indexOf("id: 'journey-marker-labels'")
  const journeyBadges = worldMap.indexOf("id: 'journey-marker-badges'")
  assert.ok(settlementLabels > 0 && settlementLabels < journeyNames && journeyNames < journeyNumbers && journeyNumbers < journeyBadges)
  const numbers = worldMap.slice(journeyNumbers, journeyBadges)
  assert.match(numbers, /'icon-image': \['case', \['boolean', \['get', 'selected'\], false\], JOURNEY_SELECTED_DISC_FOOTPRINT_ID, JOURNEY_DISC_FOOTPRINT_ID\]/)
  assert.match(numbers, /'icon-ignore-placement': false/)
  const names = worldMap.slice(journeyNames, journeyNumbers)
  assert.match(names, /'text-field': \['coalesce', \['get', 'caption'\], \['get', 'placeName'\]\]/)
  assert.match(names, /'text-variable-anchor-offset'/)
  assert.doesNotMatch(names, /'text-allow-overlap': true/)
  // A stop's name wears the label ink (warmed toward the journey sepia) on a full halo, so it
  // reads at least as strongly as the city names it takes precedence over.
  assert.match(worldMap, /\['journey-marker-names', 'text-color', colors\.journeyStopLabel\]/)
  assert.match(names, /'text-halo-width': 2/)
  // 3D terrain waits for the view's tiles before it goes on (a jump straight to street level).
  assert.match(worldMap, /!terrain3dActive\.current && !map\.areTilesLoaded\(\)/)
})

test('in a phone sheet the stops scroll as one with the sheet, so a chosen stop shows in its peek', () => {
  assert.match(workspace, /layout=\{detailsLayout\}/)
  const panel = journeyPanel
  assert.match(panel, /layout\?: 'beside' \| 'sheet'/)
  assert.match(panel, /if \(row && inSheet\) scrollToTop\(row\)/)
  assert.match(panel, /short && 'line-clamp-3'/)
})

test('accessibility and structured equivalents remain while List counts explain themselves', () => {
  assert.match(worldMap, /role=\{passive \? undefined : 'application'\}/)
  assert.match(worldMap, /aria-label=\{passive \? undefined : 'World history map'\}/)
  assert.match(worldMap, /canvas\.setAttribute\('aria-hidden', 'true'\)/)
  assert.match(workspace, /<WorldStructuredView/)
  assert.match(structuredView, /listCountLabel\(realms\.length, worldTotals\?\.realms, yearLabel\)/)
  assert.match(structuredView, /aria-selected=\{feature\.id === selectedFeatureId\}/)
  assert.match(structuredView, /aria-label=\{`\$\{feature\.properties\.name\} — show on the map`\}/)
  // The name is each row's one action; the mouse-only duplicate and the retired Browse copy are gone.
  assert.doesNotMatch(structuredView, /tabIndex=\{-1\}\s*aria-hidden="true"/)
  assert.doesNotMatch(structuredView, /Counts follow the map/)
  assert.doesNotMatch(workspace, /Counts follow the map/)
  // Alliances have their own group and never sit among the realms.
  assert.match(structuredView, /heading: 'Alliances'/)
})

test('the atlas has no header row, no side columns, and one time control', () => {
  const shellOpen = workspace.match(/<ApplicationShell\b[^>]*>/)?.[0] ?? ''
  assert.match(shellOpen, /originPlacement="screen"/)
  assert.doesNotMatch(shellOpen, /\b(header|inspector|inspectorColumn|inspectorPanel)=/)
  assert.match(workspace, /<ShellBackChip className=\{shellLayout\.usesPhoneChrome \? 'hidden' : undefined\} \/>/)
  assert.doesNotMatch(workspace, /WorkspaceHeader|eyebrow|ExplorePane|aria-label="What is open on the map"/)
  assert.equal(workspace.match(/<WorldTimelineBar/g)?.length, 1)
  const timeline = workspace.slice(workspace.indexOf('<WorldTimelineBar'), workspace.indexOf('</ApplicationShell>'))
  assert.doesNotMatch(timeline, /handleSelectRegion|requestCamera|selection:/)
})
