// Traces from digs (src/components/atlas/world/trace-areas.ts): radiocarbon finds whose spots the
// source moves to protect the sites are drawn as soft dotted areas, never pins, sized as the
// Copperplate boards draw them and kept clear of every name and mark's room.

import assert from 'node:assert/strict'
import test from 'node:test'

const traces = await import('../src/components/atlas/world/trace-areas.ts')

function alphaAt(image, x, y) {
  return image.data[(y * image.width + x) * 4 + 3]
}

test('a gathering of finds is a dotted area: a fuller centre inside a fainter band, clear outside', () => {
  const { image, pixelRatio } = traces.traceAreaImage('#6e5a7a')
  assert.equal(pixelRatio, 2)
  assert.equal(image.width, traces.TRACE_AREA_IMAGE_SIZE * 2)
  const centre = image.width / 2
  // The densest alpha within a few pixels of a point, so a test point between dots still reads.
  const near = (cssX, cssY) => {
    let best = 0
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) best = Math.max(best, alphaAt(image, Math.round(centre + cssX * 2) + dx, Math.round(centre + cssY * 2) + dy))
    }
    return best
  }
  const inner = near(8, 0)
  const band = near(23, 0)
  assert.ok(inner > 0.8 * 255, `centre dots are full (${inner})`)
  assert.ok(band > 0.3 * 255 && band < 0.5 * 255, `the outer band is fainter (${band})`)
  assert.equal(near(0, 0) > 0, true)
  // Clear beyond the band, and between the dots: never a filled disc that could read as a pin.
  assert.equal(alphaAt(image, 0, 0), 0)
  assert.equal(alphaAt(image, Math.round(centre + 29.5 * 2), Math.round(centre)), 0)
  let clear = 0
  for (let x = centre - 20; x < centre + 20; x += 1) if (alphaAt(image, x, centre + 3) === 0) clear += 1
  assert.ok(clear > 5, 'dots, with paper between them')
  // In the trace ink.
  assert.deepEqual([...image.data.slice(0, 3)], [0x6e, 0x5a, 0x7a])
})

test('areas never take room from names or marks, and grow with closer zooms and more finds', () => {
  const layout = traces.traceAreaLayout()
  assert.equal(layout['icon-image'], traces.TRACE_AREA_IMAGE_ID)
  assert.equal(layout['icon-allow-overlap'], true)
  assert.equal(layout['icon-ignore-placement'], true)
  // Zoom stays the outermost expression, with the finds' weight inside each stop.
  const size = layout['icon-size']
  assert.deepEqual(size.slice(0, 3), ['interpolate', ['linear'], ['zoom']])
  const stops = size.slice(3)
  const scales = stops.filter((_, index) => index % 2 === 1).map((stop) => stop[1])
  assert.deepEqual([...scales].sort((first, second) => first - second), scales)
  assert.equal(scales.at(-1), 1)
  // The areas show at every zoom, the world view included.
  assert.deepEqual(traces.TRACE_AREA_OPACITY.slice(0, 3), ['interpolate', ['linear'], ['zoom']])
  assert.equal(traces.TRACE_AREA_OPACITY[3], 0)
  assert.ok(traces.TRACE_AREA_OPACITY[4] > 0.5)
})

test('the finds take the style ink or a chosen strong colour', () => {
  assert.equal(traces.traceInkFor(null, '#6e5a7a'), '#6e5a7a')
  assert.equal(traces.traceInkFor('map', '#6e5a7a'), '#6e5a7a')
  assert.equal(traces.traceInkFor('teal', '#6e5a7a'), '#0f8f84')
  assert.equal(traces.traceInkFor('unknown', '#6e5a7a'), '#6e5a7a')
})

test('finds inside and outside realms both show at every zoom without blinking out', () => {
  assert.deepEqual(traces.OUTSIDE_REALMS_FILTER, ['!=', ['get', 'inRealm'], true])
  assert.deepEqual(traces.INSIDE_REALMS_FILTER, ['==', ['get', 'inRealm'], true])
  assert.equal(traces.IN_REALM_MIN_ZOOM, 0)
  // Finds inside realms stay visible at world zooms (softened opacity) and ramp smoothly to full strength.
  assert.deepEqual(traces.IN_REALM_TRACE_AREA_OPACITY.slice(0, 3), ['interpolate', ['linear'], ['zoom']])
  const stops = traces.IN_REALM_TRACE_AREA_OPACITY.slice(3)
  assert.equal(stops[0], 0)
  assert.ok(stops[1] >= 0.35 && stops[1] <= 0.6, `world-zoom in-realm opacity stays gently visible (${stops[1]})`)
  const opacities = stops.filter((_, index) => index % 2 === 1)
  assert.deepEqual([...opacities].sort((first, second) => first - second), opacities, 'opacity ramps monotonically with zoom')
  assert.equal(opacities.at(-1), 1)
})
