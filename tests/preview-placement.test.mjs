// Where the map's passage preview opens (src/components/atlas/world/preview-placement.ts):
// above its disc when all of it fits there, else below, else cut to the roomier side (it
// scrolls), and always inside the open map, so a disc listing many stops never pushes its title
// off the screen and no preview ever covers its own disc; hidden while its disc is off the map or
// under the card, or with no room beside it; and what a pinned one does when the reader walks on
// to another stop.

import assert from 'node:assert/strict'
import test from 'node:test'

const { previewAfterStopChange, previewPlacement } = await import('../src/components/atlas/world/preview-placement.ts')

const DESKTOP = { width: 1344, height: 1000 }
const LAPTOP = { width: 1126, height: 768 }

test('a short preview opens above its disc, centred on it', () => {
  const placed = previewPlacement({ x: 600, y: 500 }, { width: 256, height: 160 }, DESKTOP)
  assert.deepEqual(placed, { left: 472, top: 316, side: 'above', maxHeight: null })
})

test('a tall preview that does not fit above its disc opens below it', () => {
  // The busiest disc near the top of a laptop screen: about 330px of title, stop list and text.
  const placed = previewPlacement({ x: 443, y: 254 }, { width: 256, height: 330 }, LAPTOP)
  assert.equal(placed.side, 'below')
  assert.equal(placed.top, 272)
  assert.ok(placed.top >= 8 && placed.top + 330 <= LAPTOP.height - 8)
})

// True when the preview, drawn at `placed` with its whole height or the height it is cut to,
// leaves the disc at `anchor` and its badge uncovered.
function clearOfDisc(placed, anchor, height) {
  const bottom = placed.top + (placed.maxHeight ?? height)
  return bottom <= anchor.y - 24 || placed.top >= anchor.y + 18
}

test('a preview fitting neither side is cut to the roomier one and scrolls, never covering its disc', () => {
  const short = { width: 390, height: 420 }
  const middle = previewPlacement({ x: 195, y: 180 }, { width: 256, height: 300 }, short)
  assert.deepEqual([middle.side, middle.top, middle.maxHeight], ['below', 198, 214])
  assert.ok(clearOfDisc(middle, { y: 180 }, 300))
  const low = previewPlacement({ x: 195, y: 330 }, { width: 256, height: 400 }, short)
  assert.deepEqual([low.side, low.top, low.maxHeight], ['above', 8, 298])
  assert.ok(clearOfDisc(low, { y: 330 }, 400))
  // Taller than the map: cut to the room below its disc, its top (the title) in view.
  const tall = previewPlacement({ x: 195, y: 200 }, { width: 256, height: 600 }, short)
  assert.deepEqual([tall.side, tall.top, tall.maxHeight], ['below', 218, 194])
  assert.ok(tall.top + tall.maxHeight <= short.height - 8)
})

test('a preview by the map’s side edges is pulled in, never cut off', () => {
  assert.equal(previewPlacement({ x: 20, y: 600 }, { width: 256, height: 160 }, DESKTOP).left, 8)
  assert.equal(previewPlacement({ x: 1330, y: 600 }, { width: 256, height: 160 }, DESKTOP).left, 1344 - 8 - 256)
  // A phone: the preview keeps its 8px margins.
  assert.equal(previewPlacement({ x: 380, y: 400 }, { width: 304, height: 160 }, { width: 390, height: 844 }).left, 78)
})

// The default desktop atlas: the stops card docked on the left (352px), the Map/List and Layers
// row along the top, the key and the time bar along the bottom.
const DOCKED_LEFT = {
  card: { top: 0, right: 0, bottom: 0, left: 352 },
  controls: { top: 56, right: 0, bottom: 150, left: 0 },
}

test('a pinned preview stays in the open map, clear of the card and of the controls along the top and bottom', () => {
  // Its disc high up, under the Map/List row: the preview opens below and never over the row.
  const high = previewPlacement({ x: 700, y: 30 }, { width: 256, height: 266 }, DESKTOP, DOCKED_LEFT)
  assert.equal(high.side, 'below')
  assert.ok(high.top >= 56 + 8)
  // Its disc low down, behind the time bar: the preview sits above the bottom controls.
  const low = previewPlacement({ x: 700, y: 930 }, { width: 256, height: 266 }, DESKTOP, DOCKED_LEFT)
  assert.equal(low.side, 'above')
  assert.ok(low.top + 266 <= 1000 - 150 - 8)
  // Its disc just beside the card: the preview is pulled out from under the card.
  assert.equal(previewPlacement({ x: 380, y: 500 }, { width: 256, height: 160 }, DESKTOP, DOCKED_LEFT).left, 352 + 8)
})

test('a preview whose disc is off the map or under the card is not shown, and shows again when the disc is back', () => {
  const size = { width: 256, height: 266 }
  // Walked on to a stop elsewhere: the old disc is far off the top, or off to the side.
  assert.equal(previewPlacement({ x: 700, y: -400 }, size, DESKTOP, DOCKED_LEFT), null)
  assert.equal(previewPlacement({ x: 1800, y: 500 }, size, DESKTOP, DOCKED_LEFT), null)
  assert.equal(previewPlacement({ x: 700, y: 1200 }, size, DESKTOP, DOCKED_LEFT), null)
  // Behind the docked card on the left; minimized, the card covers only its 44px strip.
  assert.equal(previewPlacement({ x: 200, y: 500 }, size, DESKTOP, DOCKED_LEFT), null)
  const minimized = { card: { top: 0, right: 0, bottom: 0, left: 44 }, controls: DOCKED_LEFT.controls }
  assert.equal(previewPlacement({ x: 200, y: 500 }, size, DESKTOP, minimized).side, 'above')
  // On a phone the bottom sheet hides what is under it.
  assert.equal(previewPlacement({ x: 195, y: 600 }, size, PHONE, PHONE_SHEET), null)
})

// A phone: the Map/List row along the top, the time bar along the bottom, and the stops sheet
// at its peek above the time bar.
const PHONE = { width: 390, height: 732 }
const PHONE_SHEET = {
  card: { top: 0, right: 0, bottom: 333, left: 0 },
  controls: { top: 56, right: 0, bottom: 65, left: 0 },
}

test('on a phone a preview stays in the open map above the sheet, cut to the room beside its disc, never over its disc, the sheet or the controls', () => {
  const sheetTop = PHONE.height - PHONE_SHEET.card.bottom
  const inOpenMap = (placed, height) => placed.top >= 56 + 8 && placed.top + (placed.maxHeight ?? height) <= sheetTop - 8
  // A short preview fits whole above its disc.
  const short = previewPlacement({ x: 195, y: 227 }, { width: 256, height: 120 }, PHONE, PHONE_SHEET)
  assert.deepEqual([short.side, short.maxHeight], ['above', null])
  assert.ok(inOpenMap(short, 120) && clearOfDisc(short, { y: 227 }, 120))
  // London's preview (title, nine stops, a line of text) fits neither above nor below in the
  // 327px left open: it is cut to the roomier side, below its disc, and scrolls.
  const tall = previewPlacement({ x: 195, y: 227 }, { width: 256, height: 206 }, PHONE, PHONE_SHEET)
  assert.deepEqual([tall.side, tall.top, tall.maxHeight], ['below', 245, 146])
  assert.ok(inOpenMap(tall, 206) && clearOfDisc(tall, { y: 227 }, 206))
  // Pinned on the map and walked on with ›: the new stop's disc just above the sheet's edge,
  // where the ‹ › buttons are. The preview (330px) goes above its disc, cut to fit, and leaves
  // the disc, the sheet and its buttons uncovered, whatever its height.
  for (const height of [180, 260, 330, 600]) {
    const followed = previewPlacement({ x: 244, y: 343 }, { width: 256, height }, PHONE, PHONE_SHEET)
    assert.equal(followed.side, 'above', `height ${height}`)
    assert.ok(inOpenMap(followed, height) && clearOfDisc(followed, { y: 343 }, height), `height ${height}`)
  }
  // With less than a title's worth of room either side of its disc, it waits out of sight.
  const opened = { card: { top: 0, right: 0, bottom: 520, left: 0 }, controls: PHONE_SHEET.controls }
  assert.equal(previewPlacement({ x: 195, y: 150 }, { width: 256, height: 206 }, PHONE, opened), null)
})

test('walking on to another stop moves a preview pinned on the map to it, and closes any other', () => {
  // Pinned by clicking disc 62, then › to stop 63: the preview follows to stop 63.
  assert.equal(previewAfterStopChange({ stop: 62, pinned: true }, 63), 'move')
  // The click itself selects the disc's stop: nothing to do.
  assert.equal(previewAfterStopChange({ stop: 62, pinned: true }, 62), 'keep')
  // The stop folded (Escape) or the map cleared: the preview goes with it.
  assert.equal(previewAfterStopChange({ stop: 62, pinned: true }, null), 'close')
  // A hovered preview belongs to the disc under the pointer, never to the new stop.
  assert.equal(previewAfterStopChange({ stop: 62, pinned: false }, 63), 'close')
  // No preview: none appears.
  assert.equal(previewAfterStopChange(null, 63), 'keep')
})

test('with avoidPoints, placement avoids occluding sibling markers by choosing below, right, or left when room allows', () => {
  const size = { width: 256, height: 160 }
  const anchor = { x: 600, y: 500 }

  // Sibling directly above (like Sogn Stop 1 sitting above Hordaland Stop 4): flips below!
  const avoidAbove = previewPlacement(anchor, size, DESKTOP, null, {
    avoidPoints: [{ x: 600, y: 400 }],
  })
  assert.equal(avoidAbove.side, 'below')
  assert.equal(avoidAbove.maxHeight, null)
  assert.ok(avoidAbove.top >= anchor.y + 18)

  // Siblings both above AND below: flips to the right of the disc!
  const avoidVertical = previewPlacement(anchor, size, DESKTOP, null, {
    avoidPoints: [{ x: 600, y: 400 }, { x: 600, y: 590 }],
  })
  assert.equal(avoidVertical.side, 'right')
  assert.equal(avoidVertical.maxHeight, null)
  assert.ok(avoidVertical.left >= anchor.x + 22)

  // Siblings above, below, AND right: flips to the left of the disc!
  const avoidThreeSides = previewPlacement(anchor, size, DESKTOP, null, {
    avoidPoints: [{ x: 600, y: 400 }, { x: 600, y: 590 }, { x: 740, y: 500 }],
  })
  assert.equal(avoidThreeSides.side, 'left')
  assert.equal(avoidThreeSides.maxHeight, null)
  assert.ok(avoidThreeSides.left + size.width <= anchor.x - 22)

  // Anchor's own point inside avoidPoints is ignored, and unobstructed above stays preferred.
  const clearAbove = previewPlacement(anchor, size, DESKTOP, null, {
    avoidPoints: [anchor, { x: 100, y: 100 }],
  })
  assert.equal(clearAbove.side, 'above')
  assert.deepEqual(clearAbove, { left: 472, top: 316, side: 'above', maxHeight: null })

  // Respects docked left card cover when evaluating left/right sides.
  const nearCardAnchor = { x: 420, y: 500 }
  const avoidNearCard = previewPlacement(nearCardAnchor, size, DESKTOP, DOCKED_LEFT, {
    avoidPoints: [{ x: 420, y: 400 }, { x: 420, y: 590 }],
  })
  assert.equal(avoidNearCard.side, 'right', 'picks right when left does not fit beside docked card')
  assert.ok(avoidNearCard.left >= 352 + 8)
})
