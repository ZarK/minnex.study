// The interface's text size: the same steps as Minnex Photos (87.5% to 200%), one step per press
// and held at the ends, kept in the reader's preferences, applied as the root font size before
// the first render, and carried to the map's own lettering through one multiplier. Pure decisions
// run directly; the markup contracts are source-read so the shipped UI cannot silently drop the
// control from Settings or the phone menu, or let it move with the text.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// A document root, before the store module writes to it.
const root = { style: { fontSize: '' } }
globalThis.document = { documentElement: root }

const { preferences } = await import('../src/preferences.ts')
const {
  DEFAULT_TEXT_SCALE,
  TEXT_SCALE_STEPS,
  isLargestTextScale,
  isSmallestTextScale,
  parseTextScale,
  restoreTextScale,
  rootFontSize,
  scaledMinWidthQuery,
  sidePanelDocks,
  setTextScale,
  stepTextScale,
  subscribeToTextScale,
  textScale,
  textScaleLabel,
  textScalePercent,
} = await import('../src/components/layout/text-scale.ts')
const { installMapTextScale, scaleTextSize } = await import('../src/components/atlas/world/map-text-scale.ts')

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('the steps are the ones Minnex Photos offers, from 87.5% to 200%', () => {
  assert.deepEqual([...TEXT_SCALE_STEPS], [0.875, 1, 1.125, 1.25, 1.375, 1.5, 1.75, 2])
  assert.equal(DEFAULT_TEXT_SCALE, 1)
})

test('a stored value is one of the steps, and anything else is the normal size', () => {
  for (const step of TEXT_SCALE_STEPS) {
    assert.equal(parseTextScale(step), step)
    assert.equal(parseTextScale(String(step)), step)
  }
  for (const unknown of [null, undefined, '', 'large', '1.1', 0, -1, 3, 1.3, Number.NaN, '2px', {}]) {
    assert.equal(parseTextScale(unknown), 1)
  }
})

test('each press moves one step, and the ends hold', () => {
  assert.equal(stepTextScale(1, 1), 1.125)
  assert.equal(stepTextScale(1, -1), 0.875)
  assert.equal(stepTextScale(1.5, 1), 1.75)
  assert.equal(stepTextScale(1.75, 1), 2)
  assert.equal(stepTextScale(2, 1), 2)
  assert.equal(stepTextScale(0.875, -1), 0.875)
  // A value from nowhere steps from the normal size.
  assert.equal(stepTextScale(1.3, 1), 1.125)

  // Walking all the way up and down visits every step once and stops at each end.
  let scale = TEXT_SCALE_STEPS[0]
  const up = [scale]
  while (!isLargestTextScale(scale)) up.push(scale = stepTextScale(scale, 1))
  assert.deepEqual(up, [...TEXT_SCALE_STEPS])
  const down = [scale]
  while (!isSmallestTextScale(scale)) down.push(scale = stepTextScale(scale, -1))
  assert.deepEqual(down, [...TEXT_SCALE_STEPS].reverse())

  assert.equal(isSmallestTextScale(0.875), true)
  assert.equal(isSmallestTextScale(1), false)
  assert.equal(isLargestTextScale(2), true)
  assert.equal(isLargestTextScale(1.75), false)
})

test('the size is said in whole percentages, and set as a percentage of the browser size', () => {
  assert.equal(textScalePercent(0.875), '88%')
  assert.equal(textScalePercent(1), '100%')
  assert.equal(textScalePercent(1.125), '113%')
  assert.equal(textScalePercent(2), '200%')
  assert.equal(textScaleLabel(1.5), 'Text size 150%')
  // The normal size leaves the browser's own default untouched.
  assert.equal(rootFontSize(1), '')
  assert.equal(rootFontSize(0.875), '87.5%')
  assert.equal(rootFontSize(2), '200%')
  assert.equal(rootFontSize(7), '')
})

test('a change applies to the page at once, tells its listeners, and is kept for the next visit', () => {
  assert.equal(textScale(), 1)
  assert.equal(root.style.fontSize, '')
  let heard = 0
  const stop = subscribeToTextScale(() => { heard += 1 })

  setTextScale(1.5)
  assert.equal(textScale(), 1.5)
  assert.equal(root.style.fontSize, '150%')
  assert.equal(preferences.getItem('minnex-study-text-scale'), '1.5')
  assert.equal(heard, 1)

  // The same size again changes nothing; a value that is not a step means the normal size.
  setTextScale(1.5)
  assert.equal(heard, 1)
  setTextScale(2)
  assert.equal(preferences.getItem('minnex-study-text-scale'), '2')
  setTextScale(1.3)
  assert.equal(textScale(), 1)
  assert.equal(root.style.fontSize, '')
  // Back to the normal size leaves nothing behind.
  assert.equal(preferences.getItem('minnex-study-text-scale'), null)
  assert.equal(heard, 3)
  stop()
  setTextScale(0.875)
  assert.equal(heard, 3)
  setTextScale(1)
})

test('layouts chosen in script ask for room in the current rem', () => {
  assert.equal(scaledMinWidthQuery(80, 1), '(min-width: 80rem)')
  assert.equal(scaledMinWidthQuery(80, 1.5), '(min-width: 120rem)')
  assert.equal(scaledMinWidthQuery(64, 2), '(min-width: 128rem)')
  assert.equal(scaledMinWidthQuery(64, 0.875), '(min-width: 56rem)')
})

test('the saved size is restored from the preferences before the first render', async () => {
  preferences.setItem('minnex-study-text-scale', '1.75')
  restoreTextScale()
  assert.equal(textScale(), 1.75)
  assert.equal(root.style.fontSize, '175%')
  // A value from an older release, or from nowhere, is the normal size.
  preferences.setItem('minnex-study-text-scale', '9')
  restoreTextScale()
  assert.equal(textScale(), 1)
  assert.equal(root.style.fontSize, '')
  preferences.removeItem('minnex-study-text-scale')
  // Legacy memex-study-text-scale keys still restore seamlessly.
  preferences.setItem('memex-study-text-scale', '1.25')
  restoreTextScale()
  assert.equal(textScale(), 1.25)
  assert.equal(root.style.fontSize, '125%')
  setTextScale(1)
  assert.equal(preferences.getItem('memex-study-text-scale'), null)
  const main = await read('src/main.tsx')
  assert.ok(main.indexOf('restoreTextScale()') < main.indexOf('createRoot(rootElement)'))
})

test('the map scales each label size once, keeping zoom curves valid', () => {
  assert.equal(scaleTextSize(12, 2), 24)
  assert.equal(scaleTextSize(10.5, 1.5), 15.75)
  assert.equal(scaleTextSize(undefined, 1.5), 24)
  // Zoom stays the input of the top-level curve; only the sizes change.
  assert.deepEqual(
    scaleTextSize(['interpolate', ['linear'], ['zoom'], 2, 12, 6, 18, 10, 22], 2),
    ['interpolate', ['linear'], ['zoom'], 2, 24, 6, 36, 10, 44],
  )
  assert.deepEqual(
    scaleTextSize(['step', ['zoom'], 10, 5, 12, 8, ['get', 'size']], 1.5),
    ['step', ['zoom'], 15, 5, 18, 8, ['*', ['get', 'size'], 1.5]],
  )
  // A curve over a feature's own value multiplies its sizes too.
  assert.deepEqual(
    scaleTextSize(['interpolate', ['linear'], ['coalesce', ['get', 'rank'], 500], 1, 15.5, 500, 11.5], 2),
    ['interpolate', ['linear'], ['coalesce', ['get', 'rank'], 500], 1, 31, 500, 23],
  )
  assert.deepEqual(scaleTextSize(['get', 'size'], 1.25), ['*', ['get', 'size'], 1.25])
  assert.deepEqual(scaleTextSize({ base: 1.2, stops: [[4, 10], [8, 14]] }, 2), { base: 1.2, stops: [[4, 20], [8, 28]] })
  // The normal size returns the very value as written.
  const written = ['interpolate', ['linear'], ['zoom'], 1, 11, 5, 16]
  assert.equal(scaleTextSize(written, 1), written)
})

// A stand-in for the few MapLibre calls the multiplier uses.
function fakeMap(styleLayers) {
  const layers = new Map(styleLayers.map((layer) => [layer.id, structuredClone(layer)]))
  const handlers = new Map()
  return {
    layers,
    isStyleLoaded: () => true,
    getLayersOrder: () => [...layers.keys()],
    getLayer: (id) => layers.get(id),
    getLayoutProperty: (id, name) => layers.get(id)?.layout?.[name],
    setLayoutProperty(id, name, value) {
      const layer = layers.get(id)
      layer.layout = { ...layer.layout, [name]: value }
      return this
    },
    addLayer(layer) {
      layers.set(layer.id, structuredClone(layer))
      return this
    },
    on: (event, handler) => handlers.set(event, handler),
    off: (event) => handlers.delete(event),
    handlers,
  }
}

test('every label on the map follows the text size: style layers, added layers and later changes', () => {
  const map = fakeMap([
    { id: 'realm-labels', type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-size': ['interpolate', ['linear'], ['zoom'], 1, 11, 5, 16] } },
    { id: 'marks', type: 'symbol', layout: { 'icon-image': 'ring' } },
    { id: 'rivers', type: 'line', layout: {} },
  ])
  const originalAddLayer = map.addLayer
  const originalSetLayoutProperty = map.setLayoutProperty
  let scale = 1.5
  let notify = () => {}
  const uninstall = installMapTextScale(map, () => scale, (listener) => {
    notify = listener
    return () => { notify = () => {} }
  })

  // The style's own labels are scaled; icons and lines are left alone.
  assert.deepEqual(map.getLayoutProperty('realm-labels', 'text-size'), ['interpolate', ['linear'], ['zoom'], 1, 16.5, 5, 24])
  assert.equal(map.getLayoutProperty('marks', 'text-size'), undefined)

  // A label layer added later arrives scaled, so its first tiles are laid out at that size.
  map.addLayer({ id: 'city-labels', type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-size': 12 } })
  assert.equal(map.getLayoutProperty('city-labels', 'text-size'), 18)
  map.addLayer({ id: 'journey-line', type: 'line', layout: {} })
  assert.equal(map.getLayoutProperty('journey-line', 'text-size'), undefined)

  // A layer that sets its own size again is scaled from the new size, never twice.
  map.setLayoutProperty('city-labels', 'text-size', 14)
  assert.equal(map.getLayoutProperty('city-labels', 'text-size'), 21)

  // A new text size reaches every label from the sizes as written.
  scale = 2
  notify()
  assert.deepEqual(map.getLayoutProperty('realm-labels', 'text-size'), ['interpolate', ['linear'], ['zoom'], 1, 22, 5, 32])
  assert.equal(map.getLayoutProperty('city-labels', 'text-size'), 28)
  scale = 1
  notify()
  assert.deepEqual(map.getLayoutProperty('realm-labels', 'text-size'), ['interpolate', ['linear'], ['zoom'], 1, 11, 5, 16])
  assert.equal(map.getLayoutProperty('city-labels', 'text-size'), 14)

  // Stopping hands the map back its own methods.
  uninstall()
  assert.equal(map.addLayer, originalAddLayer)
  assert.equal(map.setLayoutProperty, originalSetLayoutProperty)
  assert.equal(map.handlers.has('style.load'), false)
})

test('the control is in Settings and the phone menu, and not duplicated in the rail header', async () => {
  const rail = await read('src/components/layout/WorkspaceNavigation.tsx')
  assert.match(rail, /<span>minnex<\/span>/)
  assert.match(rail, /<span>study<\/span>/)
  assert.doesNotMatch(rail, /<TextScaleControl/)
  const settings = await read('src/components/layout/SettingsPopover.tsx')
  assert.match(settings, /<TextScaleControl size="comfortable" \/>/)
  assert.match(settings, /<TextScaleRow /)
  const phone = await read('src/components/layout/PhoneNavigation.tsx')
  assert.match(phone, /<TextScaleRow /)
  assert.match(phone, /<AppearanceSettings \/>/)

  const control = await read('src/components/layout/TextScaleControl.tsx')
  assert.match(control, /role="group"\s+aria-label="Text size"/)
  assert.match(control, /aria-label="Smaller text"/)
  assert.match(control, /aria-label="Larger text"/)
  // The ends turn a button off without taking it out of the keyboard's reach.
  assert.match(control, /aria-disabled=\{smallest \|\| undefined\}/)
  assert.match(control, /aria-disabled=\{largest \|\| undefined\}/)
  assert.doesNotMatch(control, /\sdisabled=\{/)
  assert.match(control, /title=\{label\}/)

  // Each map instance (Earth WorldMap + CustomSurfaceWorldMap) installs one multiplier and removes it on cleanup.
  const worldMap = await read('src/components/atlas/world/WorldMap.tsx')
  const mapInstances = worldMap.match(/\bnew maplibregl\.Map\(/g)?.length ?? 0
  assert.equal(mapInstances, 2)
  assert.equal(worldMap.match(/\binstallMapTextScale\(/g)?.length, mapInstances)
  assert.equal(worldMap.match(/\buninstallMapTextScale\(\)/g)?.length, mapInstances)
})

test('the buttons stay where they are at every size: nothing that places them is measured in rem', async () => {
  // Tailwind's spacing and text scales are rem; only bracketed pixels hold still.
  const remClass = /\b(?:h|w|size|p|px|py|ps|pe|pt|pb|m|mx|my|mt|mb|gap|top|left|right|bottom)-(?:\d|\[[\d.]+rem\])|\btext-(?:xs|sm|base|lg|xl|\[[\d.]+rem\])/
  const control = (await read('src/components/layout/TextScaleControl.tsx')).split('export function TextScaleControl')[1]
  for (const name of control.match(/'[^']*'|"[^"]*"/g)) assert.doesNotMatch(name, remClass, name)

  // A card holding the control is pinned to the window when it opens, so a change of text size
  // cannot carry it away with the button that opened it; only the window's own size moves it.
  const settings = await read('src/components/layout/SettingsPopover.tsx')
  assert.match(settings, /usePinnedPlace\(open, measurePlace\)/)
  assert.match(settings, /style=\{place\}\s+className="fixed /)
  assert.match(settings, /<TextScaleRow className="mx-\[16px\] mb-\[12px\]" \/>\s*<\/div>/)
  const phone = await read('src/components/layout/PhoneNavigation.tsx')
  assert.match(phone, /\bpinned\n/)
  assert.match(phone, /<TextScaleRow className="mx-\[16px\] mt-\[12px\] flex-row-reverse justify-between" \/>/)
  const card = await read('src/components/primitives/PopoverCard.tsx')
  assert.match(card, /addEventListener\('resize', update\)/)
  assert.doesNotMatch(card, /onTextScaleChange|useTextScale/)
})

test('what is lettered inside a drawn shape keeps its size, so a number stays in its disc', () => {
  const map = fakeMap([
    { id: 'journey-marker-labels', type: 'symbol', layout: { 'text-field': ['get', 'label'], 'text-size': 12 } },
    { id: 'journey-marker-names', type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-size': 11 } },
  ])
  const uninstall = installMapTextScale(map, () => 2, () => () => {})
  map.addLayer({ id: 'journey-marker-badges', type: 'symbol', layout: { 'text-field': ['get', 'badge'], 'text-size': 10.5 } })
  assert.equal(map.getLayoutProperty('journey-marker-labels', 'text-size'), 12)
  assert.equal(map.getLayoutProperty('journey-marker-badges', 'text-size'), 10.5)
  assert.equal(map.getLayoutProperty('journey-marker-names', 'text-size'), 22)
  uninstall()
})

test('a press on the text size never turns an open panel into a modal drawer', () => {
  // Closed, the panel takes the way that fits the current text size.
  assert.equal(sidePanelDocks(true, { fits: false, panelOpen: false, windowWide: true }), false)
  assert.equal(sidePanelDocks(false, { fits: true, panelOpen: false, windowWide: true }), true)
  // Open, it keeps the way it opened, whatever the text size does.
  assert.equal(sidePanelDocks(true, { fits: false, panelOpen: true, windowWide: true }), true)
  assert.equal(sidePanelDocks(false, { fits: true, panelOpen: true, windowWide: true }), false)
  // A window too narrow for it is the drawer at any text size.
  assert.equal(sidePanelDocks(true, { fits: true, panelOpen: true, windowWide: false }), false)
})

test('labels read as the style loads follow the text size', () => {
  const map = fakeMap([{ id: 'realm-labels', type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-size': 11 } }])
  map.isStyleLoaded = () => false
  let scale = 1.5
  let notify = () => {}
  const uninstall = installMapTextScale(map, () => scale, (listener) => {
    notify = listener
    return () => {}
  })
  // Installed before the style is ready, as the map does: nothing is read yet.
  assert.equal(map.getLayoutProperty('realm-labels', 'text-size'), 11)
  map.handlers.get('style.load')()
  assert.equal(map.getLayoutProperty('realm-labels', 'text-size'), 16.5)
  scale = 2
  notify()
  assert.equal(map.getLayoutProperty('realm-labels', 'text-size'), 22)
  uninstall()
})
