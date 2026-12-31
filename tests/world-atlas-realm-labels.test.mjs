// A realm's name on the map is the name readers know it by, as its card and hover give it.
// Cliopatria writes a realm drawn with the lands it ruled in parentheses; the map does not.
// The row is Cliopatria's own (record 8695, the Kingdom of France for 1626-1628), carried as an
// authentic-bounds rectangle like the other pinned realm rows.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { territoryLabelFeatures } from '../server/atlas/world/world-atlas-worker.mjs'
import { rectanglePolygon } from './fixtures/world-atlas-rows.mjs'

test('realm labels drop the source\'s parentheses and keep the realm\'s id', () => {
  const france = {
    type: 'Feature',
    id: 'territory:8695',
    geometry: rectanglePolygon(-71.6248779296875, 17.707616806030273, 7.206159114837646, 51.112430572509766),
    properties: { id: 'territory:8695', name: '(Kingdom of France)' },
  }
  const plain = { ...france, id: 'territory:1236', properties: { id: 'territory:1236', name: 'Roman Empire' } }
  const labels = territoryLabelFeatures([france, plain], new Map(), 'detail')
  assert.deepEqual(labels.map((label) => label.properties), [
    { id: 'territory:8695', name: 'Kingdom of France' },
    { id: 'territory:1236', name: 'Roman Empire' },
  ])
  assert.equal(labels[0].geometry.type, 'Point')
})

test('realm labels omit alliances and duplicate covered umbrellas while keeping leaf polities first at detail zoom', () => {
  const rect = rectanglePolygon(8, 46, 16, 52)
  const alliance = {
    type: 'Feature',
    id: 'territory:6416',
    geometry: rect,
    properties: { id: 'territory:6416', kind: 'alliance', isUmbrella: false, name: 'Allegiance of Swiss Confederation to Holy Roman Empire' },
  }
  const hreUmbrella = {
    type: 'Feature',
    id: 'territory:6368',
    geometry: rect,
    properties: { id: 'territory:6368', kind: 'territory', isUmbrella: true, name: 'Holy Roman Empire' },
  }
  const bohemiaUmbrella = {
    type: 'Feature',
    id: 'territory:6363',
    geometry: rectanglePolygon(12, 48.5, 16, 51),
    properties: { id: 'territory:6363', kind: 'territory', isUmbrella: true, name: 'Kingdom of Bohemia' },
  }
  const bohemiaLeaf = {
    type: 'Feature',
    id: 'territory:6394',
    geometry: rectanglePolygon(12, 48.5, 16, 51),
    properties: { id: 'territory:6394', kind: 'territory', isUmbrella: false, name: 'Kingdom of Bohemia' },
  }
  const habsburgLeaf = {
    type: 'Feature',
    id: 'territory:6404',
    geometry: rectanglePolygon(13, 46.5, 16.5, 48.6),
    properties: { id: 'territory:6404', kind: 'territory', isUmbrella: false, name: 'House of Habsburg' },
  }

  const detailLabels = territoryLabelFeatures([alliance, hreUmbrella, bohemiaUmbrella, bohemiaLeaf, habsburgLeaf], new Map(), 'detail')
  assert.deepEqual(detailLabels.map((label) => label.properties), [
    { id: 'territory:6394', name: 'Kingdom of Bohemia' },
    { id: 'territory:6404', name: 'House of Habsburg' },
    { id: 'territory:6368', name: 'Holy Roman Empire' },
  ])

  const worldLabels = territoryLabelFeatures([alliance, hreUmbrella, bohemiaUmbrella, bohemiaLeaf, habsburgLeaf], new Map(), 'world')
  assert.equal(worldLabels[0].properties.id, 'territory:6368', 'world zoom keeps Holy Roman Empire umbrella first')
  assert.equal(worldLabels.some((label) => label.properties.id === 'territory:6416'), false, 'alliance omitted from map labels')
  assert.equal(worldLabels.some((label) => label.properties.id === 'territory:6363'), false, 'duplicate umbrella omitted')
})
