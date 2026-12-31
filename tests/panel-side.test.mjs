// The side panel's side and the Layers popover's rows. The side is one choice for every place:
// kept per device, right unless the reader moves it, and honoured by the
// shell's subject panel, the docked Note, and the atlas's docked card, whose framing leaves
// room on that side. The Layers rows are whole-line controls that never close the popover.
// Pure decisions run directly; the markup contracts are source-read so the shipped UI cannot
// silently drop what the browser checks exercised.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// The reader's preferences (src/preferences.ts), before the store module reads them. They are not read from
// Study here, so they stay in memory.
globalThis.window = {}
const { preferences } = await import('../src/preferences.ts')

const { DEFAULT_PANEL_SIDE, otherPanelSide, panelSide, parsePanelSide, setPanelSide } = await import('../src/components/layout/panel-side.ts')
const {
  DOCKED_PANEL_MINIMIZED_WIDTH,
  DOCKED_PANEL_WIDTH,
  SHEET_PEEK_MAXIMUM,
  detailsCover,
  dockedResizeShift,
  expectedDetailsCover,
  framePadding,
  openAreaCentre,
  shiftedCamera,
} = await import('../src/screens/atlas-map-context.ts')

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('the side panel opens on the right until the reader moves it, and the move is kept', () => {
  assert.equal(DEFAULT_PANEL_SIDE, 'right')
  assert.equal(panelSide(), 'right')
  assert.equal(otherPanelSide('left'), 'right')
  assert.equal(otherPanelSide('right'), 'left')
  for (const unknown of [null, undefined, '', 'top', 'RIGHT', 1]) assert.equal(parsePanelSide(unknown), 'right')
  assert.equal(parsePanelSide('left'), 'left')

  setPanelSide('left')
  assert.equal(panelSide(), 'left')
  assert.equal(preferences.getItem('minnex-study-panel-side'), 'left')
  // Back to the default leaves nothing behind.
  setPanelSide('right')
  assert.equal(panelSide(), 'right')
  assert.equal(preferences.getItem('minnex-study-panel-side'), null)

  // Legacy memex-study-panel-side keys still read through transparently and clear on reset.
  preferences.setItem('memex-study-panel-side', 'left')
  assert.equal(preferences.getItem('minnex-study-panel-side'), 'left')
  preferences.removeItem('minnex-study-panel-side')
  assert.equal(preferences.getItem('minnex-study-panel-side'), null)
  assert.equal(preferences.getItem('memex-study-panel-side'), null)
})

test('the atlas frames the map beside the docked card, on whichever side it docks', () => {
  const layout = { bottomControlsHeight: 100, topControlsHeight: 48 }
  const stage = { left: 0, top: 0, right: 1344, bottom: 1000 }
  // The card is read from where it is drawn: flush left, flush right, or minimized to a strip.
  const leftCover = detailsCover(stage, { left: 0, top: 0, right: 352, bottom: 1000 })
  assert.deepEqual(leftCover, { side: 'left', size: 352 })
  const left = framePadding({ width: 1344, height: 1000 }, { ...layout, details: leftCover })
  assert.deepEqual(left, { top: 80, right: 32, bottom: 132, left: 32 + 352 })
  const rightCover = detailsCover(stage, { left: 1344 - 320, top: 0, right: 1344, bottom: 1000 })
  assert.deepEqual(rightCover, { side: 'right', size: 320 })
  const right = framePadding({ width: 1344, height: 1000 }, { ...layout, details: rightCover })
  assert.deepEqual(right, { top: 80, right: 32 + 320, bottom: 132, left: 32 })
  const minimized = framePadding({ width: 1344, height: 1000 }, { ...layout, details: detailsCover(stage, { left: 0, top: 0, right: DOCKED_PANEL_MINIMIZED_WIDTH, bottom: 1000 }) })
  assert.equal(minimized.left, 32 + 44)
  assert.ok(DOCKED_PANEL_WIDTH >= 320 && DOCKED_PANEL_WIDTH <= 360)
  // A narrow stage still keeps a third of the map open beside a docked card.
  const narrow = framePadding({ width: 600, height: 700 }, { ...layout, details: { side: 'left', size: 352 } })
  assert.ok(narrow.left + narrow.right <= 600 * (2 / 3) + 1)
  // Phones: a card spanning the width is the bottom sheet, never a side.
  const phone = { left: 0, top: 0, right: 390, bottom: 700 }
  const sheetCover = detailsCover(phone, { left: 0, top: 400, right: 390, bottom: 700 })
  assert.equal(sheetCover.side, 'bottom')
  const sheet = framePadding({ width: 390, height: 700 }, { ...layout, details: sheetCover })
  assert.equal(sheet.left, 32)
  assert.equal(sheet.right, 32)
})

test('a card opening in the same step counts at the size it opens at, so a clicked place never lands under it', () => {
  const layout = { bottomControlsHeight: 100, topControlsHeight: 48 }
  // Beside the map: the docked width on the reader's side, or the strip when minimized.
  assert.deepEqual(expectedDetailsCover({ layout: 'beside', side: 'left', collapsed: false }), { side: 'left', size: DOCKED_PANEL_WIDTH })
  assert.deepEqual(expectedDetailsCover({ layout: 'beside', side: 'right', collapsed: true }), { side: 'right', size: DOCKED_PANEL_MINIMIZED_WIDTH })
  const left = framePadding({ width: 1344, height: 1000 }, { ...layout, details: expectedDetailsCover({ layout: 'beside', side: 'left', collapsed: false }) })
  assert.equal(left.left, 32 + DOCKED_PANEL_WIDTH)
  const right = framePadding({ width: 1344, height: 1000 }, { ...layout, details: expectedDetailsCover({ layout: 'beside', side: 'right', collapsed: false }) })
  assert.equal(right.right, 32 + DOCKED_PANEL_WIDTH)
  assert.equal(right.left, 32)
  // On a phone: the sheet at its peek above the controls along the bottom, never taller than
  // its 22rem cap.
  assert.deepEqual(expectedDetailsCover({ layout: 'sheet', sheetRoom: 500, bottomControlsHeight: 90 }), { side: 'bottom', size: 90 + 225 })
  assert.deepEqual(expectedDetailsCover({ layout: 'sheet', sheetRoom: 2000, bottomControlsHeight: 90 }), { side: 'bottom', size: 90 + SHEET_PEEK_MAXIMUM })
  const sheet = framePadding({ width: 390, height: 844 }, { ...layout, details: expectedDetailsCover({ layout: 'sheet', sheetRoom: 600, bottomControlsHeight: 100 }) })
  assert.equal(sheet.bottom, 100 + 270 + 32)
})

test('zooming keeps the middle of the open map still, and resizing the card keeps the selection in it', () => {
  // The open part beside a left card: what zooming keeps still is its middle, not the canvas's.
  const padding = { top: 80, right: 32, bottom: 132, left: 32 + 352 }
  assert.deepEqual(openAreaCentre({ width: 1344, height: 1000 }, padding), { x: 384 + (1344 - 384 - 32) / 2, y: 80 + (1000 - 80 - 132) / 2 })
  // Opening a minimized left card moves the open middle right by half the change, so the map
  // slides the same way (its centre moves left); on the right everything mirrors.
  assert.equal(dockedResizeShift('left', 44, 352), -154)
  assert.equal(dockedResizeShift('right', 44, 352), 154)
  assert.equal(dockedResizeShift('left', 352, 44), 154)
  const before = openAreaCentre({ width: 1344, height: 1000 }, { ...padding, left: 32 + 44 })
  const after = openAreaCentre({ width: 1344, height: 1000 }, padding)
  assert.equal(after.x - before.x, -dockedResizeShift('left', 44, 352))
})

test('moving the docked card slides the map by its width, so the view stays in the open part', () => {
  // At zoom 5 the world is 16,384 pixels wide: 352 pixels is 7.734375 degrees of longitude.
  const camera = { longitude: 2, latitude: 46, zoom: 5 }
  const moved = shiftedCamera(camera, 352)
  assert.ok(Math.abs(moved.longitude - 9.734375) < 1e-9)
  assert.ok(Math.abs(moved.latitude - 46) < 1e-9)
  assert.equal(moved.zoom, 5)
  // Moving back returns exactly where it was.
  const back = shiftedCamera(moved, -352)
  assert.ok(Math.abs(back.longitude - 2) < 1e-9 && Math.abs(back.latitude - 46) < 1e-9)
  // A slide across the antimeridian wraps.
  assert.ok(Math.abs(shiftedCamera({ longitude: 179, latitude: 0, zoom: 0 }, 10).longitude - -173.96875) < 1e-9)
  // A map turned to face east slides south when the card moves right.
  const turned = shiftedCamera({ longitude: 0, latitude: 0, zoom: 2, bearing: 90 }, 100)
  assert.ok(Math.abs(turned.longitude) < 1e-9)
  assert.ok(turned.latitude < 0)
})

test('the atlas card docks on the chosen side, minimizes, and can be measured', async () => {
  const slot = await read('components/atlas/world/AtlasDetailsSlot.tsx')
  assert.match(slot, /data-atlas-panel=""/)
  assert.match(slot, /data-atlas-panel-side=\{side\}/)
  assert.match(slot, /data-atlas-panel-layout="docked"/)
  assert.match(slot, /data-atlas-panel-layout="sheet"/)
  assert.match(slot, /data-atlas-panel-side="bottom"/)
  assert.match(slot, /<PanelSideButton \/>/)
  assert.match(slot, /label="Minimize the panel"/)
  assert.match(slot, /label=\{`Expand \$\{label\}`\}/)
  // The content stays mounted while minimized, so an open stop survives.
  assert.match(slot, /<div hidden=\{collapsed\}/)

  const workspace = await read('screens/AtlasWorkspace.tsx')
  assert.match(workspace, /const \[panelSide\] = usePanelSide\(\)/)
  assert.match(workspace, /useCollapsePreference\('atlas-details-panel'\)/)
  assert.match(workspace, /detailsCover\(stage, card/)
  // The docked card is a true in-flow flex sibling beside the map stage (never position: absolute),
  // so floating controls always span inset-x-0 cleanly inside the map stage without collisions.
  assert.match(workspace, /const dockedDetails = detailsDocked && details \? \(\s*<div ref=\{detailsReference\} className="flex h-full min-h-0 shrink-0">/)
  assert.match(workspace, /className="atlas-stage relative h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-study-base"/)
  assert.match(workspace, /className="atlas-stage-chrome @container pointer-events-none absolute inset-0 flex flex-col gap-2 overflow-y-auto overscroll-contain p-3"/)
  // Document order follows the screen: before the map stage & controls on the left, after them on the right.
  const leftDock = workspace.indexOf("{panelSide === 'left' ? dockedDetails : null}")
  const stage = workspace.indexOf('ref={stageReference}')
  const controls = workspace.indexOf('ref={topControlsReference}')
  const rightDock = workspace.indexOf("{panelSide === 'right' ? dockedDetails : null}")
  assert.ok(leftDock > 0 && leftDock < stage && stage < controls && controls < rightDock)
})

test('the shell puts its side panel, the docked Note, and its drawers on the chosen side', async () => {
  const shell = await read('components/layout/ApplicationShell.tsx')
  const leftSlot = shell.indexOf('{panelOnLeft ? sideColumn : null}')
  const main = shell.indexOf('<main ref={main}')
  const rightSlot = shell.indexOf('{panelOnLeft ? null : sideColumn}')
  assert.ok(leftSlot > 0 && leftSlot < main && main < rightSlot, 'document order follows the screen')
  assert.match(shell, /panelOnLeft \? 'mr-auto' : 'ml-auto'/)
  assert.match(shell, /panelOnLeft \? 'mr-auto sm:border-r' : 'ml-auto sm:border-l'/)
  assert.match(shell, /<PanelSideButton \/>/)

  const settings = await read('components/layout/SettingsPopover.tsx')
  assert.match(settings, /<SegmentedControl label="Side panel" options=\{PANEL_SIDE_OPTIONS\}/)
  assert.match(settings, /\{ label: 'Left', value: 'left' \}/)
  assert.match(settings, /\{ label: 'Right', value: 'right' \}/)
})

test('a press anywhere on a Layers row toggles it and keeps the popover open', async () => {
  const popover = await read('components/atlas/world/LayersPopover.tsx')
  const panel = popover.slice(popover.indexOf('ref={panel}'))
  assert.match(panel, /tabIndex=\{-1\}/, 'the panel takes focus from presses on its text, so focus never leaves it')

  const controls = await read('components/atlas/world/WorldLayerControls.tsx')
  const layerCheck = controls.slice(controls.indexOf('function LayerCheck'), controls.indexOf('function InstallRow'))
  assert.match(layerCheck, /<label[\s\S]*-mx-2 flex min-h-11/)
  assert.match(layerCheck, /has-focus-visible:outline-2/)
  assert.match(layerCheck, /event\.key !== 'Enter'/)
  // The background switches carry their icon inside the label.
  assert.match(controls, /icon=\{iconElement\}/)

  const toggle = await read('components/primitives/Toggle.tsx')
  assert.match(toggle, /\{icon\}/)
  assert.match(toggle, /event\.key !== 'Enter'/)
})
