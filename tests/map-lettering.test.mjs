// The letters the map can draw (src/components/atlas/world/map-lettering.ts and its server
// mirror, server/atlas/world/map-lettering.mjs), and the drawable names map tiles carry. The
// installed map lettering holds U+0000-01FF and U+1E00-1EFF only; a label with any other
// character used to make MapLibre drop every label and mark in its tile. The names are real:
// present-day places from the pinned Natural Earth populated places (Chișinău ne:1159150677,
// Brașov ne:1159135859, Constanța ne:1159149397, Amundsen–Scott South Pole Station
// ne:1159146123), a Wikidata landmark (Chief Roi Mata’s Domain) and Pleiades 4.1 titles.

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { drawableMapLettering } = await import('../src/components/atlas/world/map-lettering.ts')
const { drawableMapLettering: serverDrawableMapLettering } = await import('../server/atlas/world/map-lettering.mjs')
const { placeLabelLayout } = await import('../src/components/atlas/world/world-map-places.ts')
const { MAP_SERIF_REGULAR } = await import('../src/components/atlas/world/map-glyphs.ts')
const { decodeMvtTile } = await import('../src/components/atlas/mvt.ts')
const { encodeWorldAtlasTile } = await import('../server/atlas/world/world-atlas-tiles.mjs')

const NAMES = [
  'Chișinău', 'Brașov', 'Constanța', 'Amundsen–Scott South Pole Station', 'Granada‎',
  'Chief Roi Mata’s Domain', 'Casale dell’Infernaccio', 'Jebel al-ʾAqraʿ', 'Bliznet͡sy',
  'Böyük Kəsik', 'Road segment(s): Morlaix → Fanum Martis', 'Rājagṛha', 'Ἰουνωνία', 'Paris',
]

const drawableOnly = (text) => [...text].every((character) => {
  const codePoint = character.codePointAt(0)
  return codePoint <= 0x01ff || (codePoint >= 0x1e00 && codePoint <= 0x1eff)
})

test('names are brought into the letters the map can draw', () => {
  assert.equal(drawableMapLettering('Chișinău'), 'Chişinău')
  assert.equal(drawableMapLettering('Constanța'), 'Constanţa')
  assert.equal(drawableMapLettering('Amundsen–Scott South Pole Station'), 'Amundsen-Scott South Pole Station')
  assert.equal(drawableMapLettering('Granada‎'), 'Granada')
  assert.equal(drawableMapLettering('Chief Roi Mata’s Domain'), "Chief Roi Mata's Domain")
  assert.equal(drawableMapLettering('Rājagṛha'), 'Rājagṛha')
  assert.equal(drawableMapLettering('Paris'), 'Paris')
  for (const name of NAMES) assert.ok(drawableOnly(drawableMapLettering(name)), name)
})

test('the server writes tile names exactly as the map does', () => {
  for (const name of NAMES) assert.equal(serverDrawableMapLettering(name), drawableMapLettering(name), name)
})

function decodedLayer(layerName, features) {
  const bytes = encodeWorldAtlasTile([{ name: layerName, features }], { z: 5, x: 18, y: 11 })
  const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)
  return decodeMvtTile(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)).layers.find((layer) => layer.name === layerName)
}

const place = (id, name, longitude, latitude) => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: [longitude, latitude] },
  properties: { id: `settlement:${id}`, kind: 'settlement', name },
})

test('a place tile carries the drawable form beside a name the map cannot write as is', () => {
  const settlements = decodedLayer('settlements', [
    place(5724, 'Chișinău', 28.8577111, 47.0050236),
    place(2229, 'Brașov', 25.6071602, 45.6475354),
    place(2438, 'Bălți', 27.9053145, 47.7590861),
  ])
  const byName = new Map(settlements.features.map((feature) => [feature.properties.name, feature.properties]))
  // The record's own name is unchanged; the drawable form travels beside it.
  assert.equal(byName.get('Chișinău').mapName, 'Chişinău')
  assert.equal(byName.get('Brașov').mapName, 'Braşov')
  assert.equal(byName.get('Bălți').mapName, 'Bălţi')
  // A name the map can already draw gains nothing (Bucharest and Iasi, from the city tables).
  const plain = decodedLayer('settlements', [place(7586, 'Bucharest', 26.10626, 44.43225), place(6701, 'Iasi', 27.6, 47.16667)])
  assert.deepEqual(plain.features.map((feature) => feature.properties.mapName), [undefined, undefined])
  // Only the layers whose names are written as labels carry it.
  const activity = decodedLayer('activity', [place(5724, 'Chișinău', 28.8577111, 47.0050236)])
  assert.equal(activity.features[0].properties.mapName, undefined)
})

test('city and place names are set in the serif drawn in the browser, which writes every letter of the name', () => {
  // The drawable form above stays for the installed lettering; the serif needs none of it.
  assert.deepEqual(placeLabelLayout()['text-field'], ['get', 'name'])
  assert.deepEqual(placeLabelLayout()['text-font'], [MAP_SERIF_REGULAR])
})
