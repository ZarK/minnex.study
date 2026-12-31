import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parseNaturalEarthLayer } from '../server/atlas/natural-earth.mjs'
import { classifyInstalledAssetContract } from '../server/resource-store.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { labelAxisForPolygon } from '../server/atlas/world/label-axis.mjs'
import {
  WORLD_WATER_NAME_BUDGET,
  buildLakeLabels,
  buildMarineLabels,
  buildRiverLabels,
  marineDisplayName,
  marineMinZoom,
  namesAtZoom,
  riverMinZoom,
  uniqueByName,
} from '../server/atlas/world/named-waters.mjs'
import { SOURCED_FJORD_LABELS } from '../server/atlas/world/sourced-fjord-names.mjs'
import { isNamedWaterFeatureId, namedWaterFeatureDetail, namedWaterFeaturesFromPhysical, namedWaterRank, namedWatersInView } from '../src/components/atlas/world/named-water-detail.ts'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

function historicalMapDirectory(root) {
  if (!root) return null
  const versions = join(root, 'versions')
  if (!existsSync(versions)) return null
  const match = readdirSync(versions).find((entry) => entry.startsWith('historical-map-'))
  return match ? join(versions, match) : null
}

const authenticHistoricalMap = historicalMapDirectory(authenticRoot)
const authenticMarineZip = authenticHistoricalMap && existsSync(join(authenticHistoricalMap, 'ne_10m_geography_marine_polys.zip'))
  ? join(authenticHistoricalMap, 'ne_10m_geography_marine_polys.zip')
  : null
const authenticRiversZip = authenticHistoricalMap && existsSync(join(authenticHistoricalMap, 'ne_50m_rivers_lake_centerlines.zip'))
  ? join(authenticHistoricalMap, 'ne_50m_rivers_lake_centerlines.zip')
  : null

test('label axis follows the long side of a rectangle and falls back to a point for a tight shape', () => {
  const wide = [[[0, 0], [10, 0], [10, 1], [0, 1], [0, 0]]]
  const axis = labelAxisForPolygon(wide)
  assert.equal(axis.type, 'LineString')
  const [start, end] = axis.coordinates
  assert.ok(Math.abs(end[0] - start[0]) > Math.abs(end[1] - start[1]))

  const tight = [[[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1], [0, 0]]]
  const point = labelAxisForPolygon(tight)
  assert.equal(point.type, 'Point')
  assert.equal(labelAxisForPolygon([]), null)
  assert.equal(labelAxisForPolygon([[]]), null)
})

test('marine display names capitalise oceans and seas and never invent historical names', () => {
  assert.equal(marineDisplayName('Mediterranean Sea', '', 'sea'), 'MEDITERRANEAN SEA')
  assert.equal(marineDisplayName('Oslofjord', '', 'fjord'), 'Oslofjord')
  assert.equal(marineDisplayName('  ', '', 'ocean'), null)
  const labels = buildMarineLabels([
    { geometry: [[[0, 0], [8, 0], [8, 2], [0, 2], [0, 0]]], properties: { name: 'Mediterranean Sea', featurecla: 'sea', scalerank: 1, min_label: 2, max_label: 7.5, ne_id: 1 } },
    { geometry: [[[0, 0], [8, 0], [8, 2], [0, 2], [0, 0]]], properties: { name: 'Mediterranean Sea', featurecla: 'sea', scalerank: 1, ne_id: 2 } },
  ])
  assert.equal(labels.length, 1)
  assert.equal(labels[0].properties.name, 'MEDITERRANEAN SEA')
  const payload = JSON.stringify(labels)
  assert.equal(payload.includes('Mare Nostrum'), false)
  assert.equal(payload.includes('Pontus Euxinus'), false)
})

test('scalerank gates rivers: great rivers appear at continental zoom, rills wait', () => {
  assert.ok(riverMinZoom(1) < 3)
  assert.ok(riverMinZoom(4) >= 5)
  const rivers = buildRiverLabels([
    { geometry: [[[0, 0], [1, 1]]], properties: { name: 'Amazon', scalerank: 1 } },
    { geometry: [[[2, 2], [3, 3]]], properties: { name: 'Amazon', scalerank: 1 } },
    { geometry: [[[4, 4], [5, 5]]], properties: { name: 'Rill', scalerank: 9 } },
    { geometry: [[[6, 6], [7, 7]]], properties: { name: '' } },
  ])
  assert.deepEqual(rivers.map((feature) => feature.properties.name), ['Amazon', 'Rill'])
  assert.equal(rivers[0].geometry.coordinates.length, 2)
  const continental = namesAtZoom(rivers, 3, WORLD_WATER_NAME_BUDGET)
  assert.deepEqual(continental.map((feature) => feature.properties.name), ['Amazon'])
})

test('same-name river parts keep the best scalerank so Paraná is continental', () => {
  const rivers = buildRiverLabels([
    { geometry: [[[0, 0], [1, 1]]], properties: { name: 'Paraná', scalerank: 4 } },
    { geometry: [[[2, 2], [3, 3]]], properties: { name: 'Paraná', scalerank: 2 } },
  ])
  assert.equal(rivers.length, 1)
  assert.equal(rivers[0].properties.scalerank, 2)
  assert.equal(rivers[0].geometry.coordinates.length, 2)
  assert.deepEqual(namesAtZoom(rivers, 3, WORLD_WATER_NAME_BUDGET).map((feature) => feature.properties.name), ['Paraná'])
})

test('seas join at continental zoom; fjords wait; source min_label cannot hide the Adriatic', () => {
  assert.equal(marineMinZoom('ocean', 0, 1), 0)
  assert.equal(marineMinZoom('sea', 3, 5), 2)
  assert.equal(marineMinZoom('bay', 1, 2), 2)
  assert.equal(marineMinZoom('fjord', 7, 7.6), 8)
  assert.equal(marineDisplayName('Øresund', 'The Sound', 'strait'), 'ØRESUND (The Sound)')
})

test('duplicate names in one view are dropped and a world budget is enforced', () => {
  const features = []
  for (let index = 0; index < 40; index += 1) {
    features.push({
      type: 'Feature',
      properties: { name: `Sea ${index}`, scalerank: index, minzoom: 0, maxzoom: 24 },
    })
  }
  features.push({ type: 'Feature', properties: { name: 'Sea 0', scalerank: 0, minzoom: 0, maxzoom: 24 } })
  const unique = uniqueByName(features)
  assert.equal(unique.filter((feature) => feature.properties.name === 'Sea 0').length, 1)
  const world = namesAtZoom(unique, 1, WORLD_WATER_NAME_BUDGET)
  assert.equal(world.length, WORLD_WATER_NAME_BUDGET)
})

test('pinned Natural Earth 5.1.2 marine names cover every ocean and the worldwide seas', {
  skip: !authenticMarineZip,
}, () => {
  const parsed = parseNaturalEarthLayer(readFileSync(authenticMarineZip))
  assert.equal(parsed.features.length, 306)
  const labels = buildMarineLabels(parsed.features)
  assert.equal(labels.length, 294)
  const names = new Set(labels.map((feature) => feature.properties.name))
  for (const name of [
    'ARCTIC OCEAN',
    'INDIAN OCEAN',
    'MEDITERRANEAN SEA',
    'ADRIATIC SEA',
    'CARIBBEAN SEA',
    'SOUTH CHINA SEA',
    'Bay of Bengal',
    'Sognefjorden',
    'Vestfjorden',
  ]) {
    assert.equal(names.has(name), true, name)
  }
  assert.equal(names.has('MARE NOSTRUM'), false)
  assert.equal(names.has('Oslofjord'), false)
  assert.equal(names.has('Drøbak Sound'), false)
  const oceans = labels.filter((feature) => feature.properties.featureClass === 'ocean')
  assert.equal(oceans.length, 7)
  const world = namesAtZoom(labels, 1, WORLD_WATER_NAME_BUDGET)
  assert.ok(world.length <= WORLD_WATER_NAME_BUDGET)
  assert.equal(world.every((feature) => feature.properties.featureClass === 'ocean'), true)
  for (const name of ['MEDITERRANEAN SEA', 'CARIBBEAN SEA', 'SOUTH CHINA SEA', 'Bay of Bengal', 'ADRIATIC SEA']) {
    const feature = labels.find((entry) => entry.properties.name === name)
    assert.ok(feature, name)
    assert.ok(feature.properties.minzoom <= 3, name)
  }
})

test('pinned Natural Earth 50m rivers name the worldwide majors under their source names', {
  skip: !authenticRiversZip,
}, () => {
  const parsed = parseNaturalEarthLayer(readFileSync(authenticRiversZip))
  const labels = buildRiverLabels(parsed.features)
  const names = new Set(labels.map((feature) => feature.properties.name))
  for (const name of ['Amazonas', 'Congo', 'Yangtze', 'Mekong', 'Danube', 'Nile', 'Paraná', 'Ob']) {
    assert.equal(names.has(name), true, name)
  }
  const parana = labels.find((feature) => feature.properties.name === 'Paraná')
  assert.equal(parana.properties.scalerank, 2)
  const continental = namesAtZoom(labels, 3, 48)
  const continentalNames = new Set(continental.map((feature) => feature.properties.name))
  for (const name of ['Amazonas', 'Congo', 'Yangtze', 'Mekong', 'Danube', 'Nile', 'Paraná']) {
    assert.equal(continentalNames.has(name), true, name)
  }
})

test('sourced Wikidata fjord names cover Oslofjord and Drøbak Sound at fjord zoom', () => {
  const names = SOURCED_FJORD_LABELS.map((feature) => feature.properties.name)
  assert.deepEqual(names, ['Oslofjord', 'Drøbak Sound'])
  const visible = namesAtZoom(SOURCED_FJORD_LABELS, 8, 16)
  assert.deepEqual(visible.map((feature) => feature.properties.name), ['Oslofjord', 'Drøbak Sound'])
  assert.equal(namesAtZoom(SOURCED_FJORD_LABELS, 3, 16).length, 0)
})

test('named waters in view follow zoom and bounds, and rank 0 stays first', () => {
  const arctic = {
    type: 'Feature',
    id: 'marine:0',
    geometry: { type: 'Point', coordinates: [0, 80] },
    properties: { id: 'marine:0', kind: 'water-name', name: 'ARCTIC OCEAN', scalerank: 0, minzoom: 0, maxzoom: 24 },
  }
  const oslo = {
    type: 'Feature',
    id: 'marine:oslo',
    geometry: { type: 'Point', coordinates: [10.57, 59.42] },
    properties: { id: 'marine:oslo', kind: 'water-name', name: 'Oslofjord', scalerank: 6, minzoom: 8, maxzoom: 24 },
  }
  assert.equal(namedWaterRank(arctic), 0)
  const world = namedWatersInView([oslo, arctic], { west: -20, south: 30, east: 40, north: 85 }, 1)
  assert.deepEqual(world.map((feature) => feature.properties.name), ['ARCTIC OCEAN'])
  const fjord = namedWatersInView([oslo, arctic], { west: 9, south: 58, east: 12, north: 61 }, 9)
  assert.deepEqual(fjord.map((feature) => feature.properties.name), ['Oslofjord'])
})

test('named waters from a physical payload keep rank 0 first and skip unnamed rows', () => {
  const named = namedWaterFeaturesFromPhysical({
    marineLabels: { features: [
      { id: 'marine:1', geometry: { type: 'Point', coordinates: [0, 80] }, properties: { id: 'marine:1', name: 'ARCTIC OCEAN', kind: 'water-name', scalerank: 0, minzoom: 0 } },
      { id: 'marine:2', geometry: { type: 'Point', coordinates: [10, 59] }, properties: { name: '', kind: 'water-name' } },
    ] },
    riverLabels: { features: [
      { id: 'river:1', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { id: 'river:1', name: 'Nile', kind: 'river-name', scalerank: 1 } },
    ] },
  })
  assert.deepEqual(named.map((feature) => feature.properties.name), ['ARCTIC OCEAN', 'Nile'])
})

test('named-water inspector details stay modern and timeless', () => {
  assert.equal(isNamedWaterFeatureId('marine:1'), true)
  assert.equal(isNamedWaterFeatureId('territory:rome'), false)
  const detail = namedWaterFeatureDetail({
    type: 'Feature',
    id: 'marine:1',
    geometry: { type: 'Point', coordinates: [15, 35] },
    properties: { id: 'marine:1', kind: 'water-name', name: 'MEDITERRANEAN SEA', featureClass: 'sea' },
  })
  assert.equal(detail.kind, 'water-name')
  assert.equal(detail.time.label, 'All times')
  assert.match(detail.about.note, /Historical names/)
  assert.equal(detail.description.includes('Mare Nostrum'), false)
})

test('an installed historical-map pack without the new named-water files remains valid', () => {
  const resource = releaseResourceCatalog.find((entry) => entry.id === 'historical-map')
  const predecessor = resource.assets
    .filter((asset) => asset.kind === 'download' && asset.id !== 'marine' && asset.id !== 'lakes-10m')
    .map((asset) => ({ id: asset.id, kind: asset.kind, name: asset.name }))
  const contract = classifyInstalledAssetContract(resource, predecessor, resource.publishedVersion)
  assert.equal(contract.predecessorMatch, true)
  const current = classifyInstalledAssetContract(resource, resource.assets.filter((asset) => asset.kind === 'download').map((asset) => ({ id: asset.id, kind: asset.kind, name: asset.name })), resource.publishedVersion)
  assert.equal(current.predecessorMatch ?? false, false)
})

test('lake labels skip unnamed polygons', () => {
  const labels = buildLakeLabels([
    { geometry: [[[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]]], properties: { name: 'Caspian Sea', scalerank: 0, min_label: 2 } },
    { geometry: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]], properties: { name: '', scalerank: 4 } },
  ])
  assert.equal(labels.length, 1)
  assert.equal(labels[0].properties.name, 'Caspian Sea')
})
