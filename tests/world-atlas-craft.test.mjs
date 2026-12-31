// Unit tests for the offline Handcrafted Historical Atlas Craft upgrades:
//   - src/components/atlas/world/atlas-craft-overlays.ts
//   - src/components/atlas/world/world-map-ground.ts
//   - src/components/atlas/world/map-decorations.ts
//   - src/components/atlas/world/basemap-styles.ts
//   - src/components/atlas/world/WorldLayerControls.tsx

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
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  WORLD_BASEMAP_STYLES,
  worldBasemapStyle,
} = await import('../src/components/atlas/world/basemap-styles.ts')

const {
  ATLAS_CRAFT_DESCRIPTIONS,
  ATLAS_CRAFT_LABELS,
  ATLAS_CRAFT_SETTING_KEYS,
  BUILTIN_DECORATIONS,
  BUILTIN_DECORATION_IDS,
  BUILTIN_DECORATION_RULES,
  BUILTIN_OCEAN_DECOR_CANDIDATES,
  DEFAULT_ATLAS_CRAFT_SETTINGS,
  GRATICULE_LAYER_IDS,
  GRATICULE_MAJOR_LAYER_ID,
  GRATICULE_MINOR_LAYER_ID,
  GRATICULE_SOURCE_ID,
  GRATICULE_SPECIAL_LAYER_ID,
  WATER_PATTERN_IMAGE_IDS,
  WATER_PATTERN_REGISTERS,
  buildCartographicGraticuleGeoJson,
  builtinDecorationSvgDataUrl,
  clipGraticuleToWater,
  createEngravedWaterPattern,
  createEngravedWaterSvg,
  cssColorToRgb,
  graticuleLayers,
  isBuiltinDecorationId,
  normalizeAtlasCraftSettings,
  parseCssColor,
  renderBuiltinDecorationImage,
  renderBuiltinDecorationSvg,
} = await import('../src/components/atlas/world/atlas-craft-overlays.ts')

const {
  COASTAL_RIPPLE_LAYER_IDS,
  COASTLINE_INNER_INK_LAYER_ID,
  COASTLINE_LAYER_ID,
  COASTLINE_RIPPLE_INNER_LAYER_ID,
  COASTLINE_RIPPLE_MID_LAYER_ID,
  COASTLINE_RIPPLE_OUTER_LAYER_ID,
  COASTLINE_SHALLOW_TINT_LAYER_ID,
  COASTLINE_WASH_LAYER_ID,
  SEA_FILL_LAYER_ID,
  shoreLayers,
  shorePaintEntries,
} = await import('../src/components/atlas/world/world-map-ground.ts')

const {
  MAP_DECORATION_MAX_PER_VIEW,
  MAP_DECORATION_MIN_SPACING_PX,
  isBuiltinDecorationAsset,
  placeMapDecorations,
  readBuiltinDecorationCandidates,
  resolveDecorationRules,
  selectDecorationForYearAndRegion,
} = await import('../src/components/atlas/world/map-decorations.ts')

const AREA = { left: 0, top: 0, right: 1600, bottom: 900 }
const FREE = () => ({ offMap: false, occupied: false, nearLand: false })

test('every basemap preset defines harmonious engraved craft palette tokens', () => {
  for (const style of WORLD_BASEMAP_STYLES) {
    for (const token of ['coastShallow', 'coastRipple', 'coastInk', 'graticule', 'waterLaidInk']) {
      const value = style.colors[token]
      assert.equal(typeof value, 'string', `${style.id}.${token} must be a string`)
      assert.ok(value.length > 0, `${style.id}.${token} must be non-empty`)
      const [r, g, b, a] = parseCssColor(value)
      assert.ok(r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255 && a > 0 && a <= 1)
    }
  }
  const parchment = worldBasemapStyle('parchment').colors
  const midnight = worldBasemapStyle('midnight').colors
  // Parchment coast ink stays dark sepia; Midnight coast ink stays lighter slate-teal on dark ground.
  const [pr, pg, pb] = cssColorToRgb(parchment.coastInk)
  const [mr, mg, mb] = cssColorToRgb(midnight.coastInk)
  assert.ok(pr > pb, 'parchment coastInk is warm sepia')
  assert.ok((mr + mg + mb) > (pr + pg + pb), 'midnight coastInk reads brighter than parchment coastInk')
})

test('DEFAULT_ATLAS_CRAFT_SETTINGS enables all handcrafted engraving features by default', () => {
  assert.deepEqual(DEFAULT_ATLAS_CRAFT_SETTINGS, {
    waterLines: true,
    coastalRipples: true,
    decals: true,
    graticule: true,
  })
  assert.deepEqual([...ATLAS_CRAFT_SETTING_KEYS], ['waterLines', 'coastalRipples', 'decals', 'graticule'])
  for (const key of ATLAS_CRAFT_SETTING_KEYS) {
    assert.ok(ATLAS_CRAFT_LABELS[key].length > 0)
    assert.ok(ATLAS_CRAFT_DESCRIPTIONS[key].length > 0)
  }
  assert.deepEqual(normalizeAtlasCraftSettings(null), DEFAULT_ATLAS_CRAFT_SETTINGS)
  assert.deepEqual(normalizeAtlasCraftSettings({ graticule: false }), {
    waterLines: true,
    coastalRipples: true,
    decals: true,
    graticule: false,
  })
})

test('createEngravedWaterPattern generates deterministic, seamless, multi-register laid-water tiles', () => {
  const parchment = worldBasemapStyle('parchment').colors
  const [wr, wg, wb] = cssColorToRgb(parchment.water)

  const changedPixelsByRegister = {}
  for (const register of WATER_PATTERN_REGISTERS) {
    assert.ok(WATER_PATTERN_IMAGE_IDS[register].includes(register))
    const tileA = createEngravedWaterPattern({
      waterColor: parchment.water,
      inkColor: parchment.waterLaidInk,
      register,
      size: 128,
      paperGrain: false,
    })
    const tileB = createEngravedWaterPattern({
      waterColor: parchment.water,
      inkColor: parchment.waterLaidInk,
      register,
      size: 128,
      paperGrain: false,
    })
    assert.equal(tileA.width, 128)
    assert.equal(tileA.height, 128)
    assert.equal(tileA.data.length, 128 * 128 * 4)
    assert.deepEqual(tileA.data, tileB.data, `${register} tile must be deterministic`)

    let inkPixels = 0
    for (let i = 0; i < tileA.data.length; i += 4) {
      assert.equal(tileA.data[i + 3], 255)
      if (tileA.data[i] !== wr || tileA.data[i + 1] !== wg || tileA.data[i + 2] !== wb) {
        inkPixels += 1
      }
    }
    assert.ok(inkPixels > 300, `${register} tile must draw visible engraved water lines`)
    changedPixelsByRegister[register] = inkPixels

    // Seamless horizontal wrapping: x = 0 and x = size - 1 must match closely row by row.
    let maxEdgeDelta = 0
    for (let y = 0; y < tileA.height; y += 1) {
      const left = (y * tileA.width) * 4
      const right = (y * tileA.width + (tileA.width - 1)) * 4
      const delta = Math.abs(tileA.data[left] - tileA.data[right])
        + Math.abs(tileA.data[left + 1] - tileA.data[right + 1])
        + Math.abs(tileA.data[left + 2] - tileA.data[right + 2])
      if (delta > maxEdgeDelta) maxEdgeDelta = delta
    }
    assert.ok(maxEdgeDelta <= 36, `${register} horizontal seam delta (${maxEdgeDelta}) must stay smooth`)
  }

  // Higher zoom registers pack more laid lines into the tile.
  assert.ok(changedPixelsByRegister.world < changedPixelsByRegister.region)
  assert.ok(changedPixelsByRegister.region < changedPixelsByRegister.battle)

  // Works across all basemaps (including dark Midnight and paperGrain on Parchment).
  for (const style of WORLD_BASEMAP_STYLES) {
    const img = createEngravedWaterPattern({
      waterColor: style.colors.water,
      inkColor: style.colors.waterLaidInk,
      register: 'region',
      size: 96,
      paperGrain: style.colors.paperGrain,
    })
    assert.equal(img.data.length, 96 * 96 * 4)
  }

  const svg = createEngravedWaterSvg({ inkColor: parchment.waterLaidInk, register: 'world' })
  assert.match(svg, /^<svg\b/)
  assert.ok(svg.includes(parchment.waterLaidInk))
  assert.match(svg, /<polyline\b/)
})

test('buildCartographicGraticuleGeoJson builds clean 15-degree parallels, meridians, Equator, and Tropics', () => {
  const graticule = buildCartographicGraticuleGeoJson(15)
  assert.equal(graticule.type, 'FeatureCollection')
  // 11 parallels (-75..75 by 15) + 4 special parallels (Tropics + Polar circles) + 24 meridians (-180..165 by 15)
  assert.equal(graticule.features.length, 11 + 4 + 24)

  const equator = graticule.features.find((f) => f.properties.tier === 'equator')
  assert.ok(equator)
  assert.equal(equator.properties.degrees, 0)
  assert.equal(equator.properties.major, true)
  assert.equal(equator.properties.special, true)
  assert.equal(equator.geometry.coordinates[0][0], -180)
  assert.equal(equator.geometry.coordinates.at(-1)[0], 180)

  const tropics = graticule.features.filter((f) => f.properties.tier === 'tropic')
  assert.equal(tropics.length, 2)
  assert.deepEqual(tropics.map((f) => f.properties.degrees), [23.436, -23.436])

  const polars = graticule.features.filter((f) => f.properties.tier === 'polar')
  assert.equal(polars.length, 2)

  const majorMeridians = graticule.features.filter((f) => f.properties.axis === 'longitude' && f.properties.major)
  const minorMeridians = graticule.features.filter((f) => f.properties.axis === 'longitude' && !f.properties.major)
  assert.equal(majorMeridians.length, 12)
  assert.equal(minorMeridians.length, 12)

  // Coarser step works cleanly.
  const step30 = buildCartographicGraticuleGeoJson(30)
  assert.ok(step30.features.length < graticule.features.length)

  // MapLibre layers wire cleanly to GRATICULE_SOURCE_ID and preset graticule color.
  const parchment = worldBasemapStyle('parchment').colors
  const layers = graticuleLayers(parchment, true)
  assert.deepEqual(layers.map((layer) => layer.id), [...GRATICULE_LAYER_IDS])
  assert.deepEqual([...GRATICULE_LAYER_IDS], [GRATICULE_MINOR_LAYER_ID, GRATICULE_MAJOR_LAYER_ID, GRATICULE_SPECIAL_LAYER_ID])
  for (const layer of layers) {
    assert.equal(layer.source, GRATICULE_SOURCE_ID)
    assert.equal(layer.paint['line-color'], parchment.graticule)
    assert.equal(layer.layout.visibility, 'visible')
  }
  assert.equal(graticuleLayers(parchment, false)[0].layout.visibility, 'none')
})

test('clipGraticuleToWater removes inland stretches while preserving open sea and inland-sea holes', () => {
  const graticule = buildCartographicGraticuleGeoJson(15)
  // Synthetic rectangular continent covering lon [10, 40], lat [20, 50], with an inland sea hole
  // covering lon [22, 30], lat [28, 36] (like the Caspian Sea).
  const syntheticLand = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[10, 20], [40, 20], [40, 50], [10, 50], [10, 20]],
          [[22, 28], [30, 28], [30, 36], [22, 36], [22, 28]],
        ],
      },
    }],
  }
  const clipped = clipGraticuleToWater(graticule, syntheticLand)
  const lat30Segments = clipped.features.filter((f) => f.properties.axis === 'latitude' && f.properties.degrees === 30)
  // Expect 3 water stretches along 30°N: [-180..10], inland sea [22..30], and [40..180].
  assert.equal(lat30Segments.length, 3)
  assert.ok(Math.abs(lat30Segments[0].geometry.coordinates.at(-1)[0] - 10) < 0.2)
  assert.ok(lat30Segments[1].geometry.coordinates[0][0] >= 21.8 && lat30Segments[1].geometry.coordinates.at(-1)[0] <= 30.2)
  assert.ok(Math.abs(lat30Segments[2].geometry.coordinates[0][0] - 40) < 0.2)

  // Verify no coordinate of any clipped segment lies inside solid land (outside the inland sea).
  for (const segment of clipped.features) {
    for (const [lon, lat] of segment.geometry.coordinates) {
      const inOuter = lon > 10.2 && lon < 39.8 && lat > 20.2 && lat < 49.8
      const inHole = lon >= 21.8 && lon <= 30.2 && lat >= 27.8 && lat <= 36.2
      assert.equal(inOuter && !inHole, false, `clipped vertex (${lon}, ${lat}) must not lie on solid land`)
    }
  }
})

test('built-in monochrome copperplate decal plates stay lean, valid, and cleanly recolorable', async () => {
  const expectedIds = [
    'decor.compass-rose.classical',
    'decor.period-ship.classical-oared',
    'decor.period-ship.viking-longship',
    'decor.period-ship.medieval-cog',
    'decor.period-ship.medieval-dhow',
    'decor.period-ship.medieval-junk',
    'decor.period-ship.early-modern-galleon',
    'decor.period-ship.industrial-steamship',
  ]
  assert.deepEqual([...BUILTIN_DECORATION_IDS].sort(), [...expectedIds].sort())

  let totalSvgBytes = 0
  for (const id of expectedIds) {
    assert.equal(isBuiltinDecorationId(id), true)
    assert.equal(isBuiltinDecorationAsset(id), true)
    const plate = BUILTIN_DECORATIONS[id]
    totalSvgBytes += Buffer.byteLength(plate.svg, 'utf8')
    assert.match(plate.svg, /^<svg\b[^>]*viewBox="0 0 \d+ \d+"/)
    assert.ok(plate.svg.includes('currentColor'), `${id} uses currentColor for monochrome recoloring`)
    const svgWithoutXmlns = plate.svg.replace('xmlns="http://www.w3.org/2000/svg"', '')
    assert.doesNotMatch(svgWithoutXmlns, /<text\b|https?:\/\//i, `${id} must be self-contained vector geometry`)

    const recolored = renderBuiltinDecorationSvg(id, [74, 52, 32])
    assert.ok(recolored && recolored.includes('rgb(74,52,32)'))
    assert.equal(recolored.includes('currentColor'), false)
    const dataUrl = builtinDecorationSvgDataUrl(id, [239, 225, 196])
    assert.ok(dataUrl?.startsWith('data:image/svg+xml;charset=utf-8,'))
  }
  assert.ok(totalSvgBytes < 30_000, `built-in SVG plates (${totalSvgBytes} B) must stay under 30 KB`)

  // Unknown ids and headless rasterization fail cleanly without throwing.
  assert.equal(isBuiltinDecorationId('decor.unknown'), false)
  assert.equal(renderBuiltinDecorationSvg('decor.unknown', [0, 0, 0]), null)
  assert.equal(await renderBuiltinDecorationImage('decor.compass-rose.classical', [74, 52, 32]), null)
  assert.equal(await renderBuiltinDecorationImage('decor.unknown', [74, 52, 32]), null)

  // Every built-in rule references a real built-in plate.
  for (const rule of BUILTIN_DECORATION_RULES) {
    assert.equal(isBuiltinDecorationId(rule.assetKey), true, `rule ${rule.id} references ${rule.assetKey}`)
  }
})

test('BUILTIN_OCEAN_DECOR_CANDIDATES covers ~160+ unique deep-ocean seeds across all major basins', () => {
  assert.ok(BUILTIN_OCEAN_DECOR_CANDIDATES.length >= 160, `expected >= 160 ocean seeds, got ${BUILTIN_OCEAN_DECOR_CANDIDATES.length}`)
  const seenCoords = new Set()
  const seenRegions = new Set()
  for (const seed of BUILTIN_OCEAN_DECOR_CANDIDATES) {
    assert.ok(Number.isFinite(seed.longitude) && seed.longitude >= -180 && seed.longitude <= 180)
    assert.ok(Number.isFinite(seed.latitude) && seed.latitude >= -75 && seed.latitude <= 80)
    assert.ok(Number.isInteger(seed.minZoom) && seed.minZoom >= 0 && seed.minZoom <= 6)
    const key = `${seed.longitude.toFixed(2)},${seed.latitude.toFixed(2)}`
    assert.equal(seenCoords.has(key), false, `duplicate ocean seed at ${key}`)
    seenCoords.add(key)
    seenRegions.add(seed.region)
  }
  for (const requiredRegion of [
    'north-atlantic',
    'norwegian-sea',
    'north-sea',
    'mediterranean',
    'bay-of-biscay',
    'black-sea',
    'red-sea',
    'arabian-sea',
    'bay-of-bengal',
    'south-china-sea',
    'east-china-sea',
    'pacific',
    'south-atlantic',
    'indian-ocean',
  ]) {
    assert.ok(seenRegions.has(requiredRegion), `missing ocean region ${requiredRegion}`)
  }

  // Projection into screen candidates respects minZoom and rank sorting.
  const equirectangular = (lon, lat) => ({ x: ((lon + 180) / 360) * 1600, y: ((90 - lat) / 180) * 900 })
  const z0 = readBuiltinDecorationCandidates(equirectangular, AREA, 0)
  const z5 = readBuiltinDecorationCandidates(equirectangular, AREA, 5)
  assert.ok(z0.length > 20 && z5.length > z0.length)
  for (let i = 1; i < z5.length; i += 1) {
    assert.ok(z5[i].rank >= z5[i - 1].rank)
  }
})

test('selectDecorationForYearAndRegion honors reviewed era and region rules with zero anachronisms', () => {
  // Ancient / Classical oared trireme (<= 500 CE) in Mediterranean
  assert.equal(selectDecorationForYearAndRegion(100, 17.8, 36.2)?.assetKey, 'decor.period-ship.classical-oared')
  assert.equal(selectDecorationForYearAndRegion(-480, 26.5, 33.4)?.assetKey, 'decor.period-ship.classical-oared')
  // No classical European trireme in the Pacific: falls back cleanly to compass rose (and null for period-ship).
  assert.equal(selectDecorationForYearAndRegion(100, -140, 20, { kind: 'period-ship' }), null)
  assert.equal(selectDecorationForYearAndRegion(100, -140, 20)?.assetKey, 'decor.compass-rose.classical')

  // Early Medieval / Viking longship (500-1100 CE) in Northern / Atlantic seas
  assert.equal(selectDecorationForYearAndRegion(900, 2, 65)?.assetKey, 'decor.period-ship.viking-longship')
  assert.equal(selectDecorationForYearAndRegion(1000, -22, 55)?.assetKey, 'decor.period-ship.viking-longship')

  // Medieval Cog (1100-1449 CE) in Northern European seas
  assert.equal(selectDecorationForYearAndRegion(1250, 3, 56)?.assetKey, 'decor.period-ship.medieval-cog')
  assert.equal(selectDecorationForYearAndRegion(1350, -5.5, 45.8)?.assetKey, 'decor.period-ship.medieval-cog')

  // Dhow / Lateen in Indian Ocean, Arabian Sea, and Medieval Mediterranean
  assert.equal(selectDecorationForYearAndRegion(1000, 62, 18)?.assetKey, 'decor.period-ship.medieval-dhow')
  assert.equal(selectDecorationForYearAndRegion(1250, 17.8, 36.2)?.assetKey, 'decor.period-ship.medieval-dhow')
  assert.equal(selectDecorationForYearAndRegion(1600, 65, 13)?.assetKey, 'decor.period-ship.medieval-dhow')

  // East / Southeast Asian Junk
  assert.equal(selectDecorationForYearAndRegion(1200, 114, 15)?.assetKey, 'decor.period-ship.medieval-junk')
  assert.equal(selectDecorationForYearAndRegion(1650, 125, 29)?.assetKey, 'decor.period-ship.medieval-junk')

  // Early Modern Carrack / Galleon (1450-1829 Old World; >= 1492 Americas/Pacific)
  assert.equal(selectDecorationForYearAndRegion(1550, -32, 34)?.assetKey, 'decor.period-ship.early-modern-galleon')
  assert.equal(selectDecorationForYearAndRegion(1400, -70, 15, { kind: 'period-ship' }), null)
  assert.equal(selectDecorationForYearAndRegion(1550, -70, 15)?.assetKey, 'decor.period-ship.early-modern-galleon')

  // Industrial Steamship (>= 1830 CE) globally
  assert.equal(selectDecorationForYearAndRegion(1830, -36, 46)?.assetKey, 'decor.period-ship.industrial-steamship')
  assert.equal(selectDecorationForYearAndRegion(1920, -142, 36)?.assetKey, 'decor.period-ship.industrial-steamship')

  // Explicit installed pack rules override built-ins transparently.
  const customPackRules = [{
    id: 'pack-custom-ship',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.world-war-cruiser',
    startYear: 1914,
    endYear: 1944,
    longitudeRanges: [[-180, 180]],
    latitudeRange: [-65, 75],
    priority: 10,
    scale: 1.3,
  }]
  assert.equal(resolveDecorationRules(customPackRules), customPackRules)
  assert.equal(resolveDecorationRules([]), BUILTIN_DECORATION_RULES)
  assert.equal(selectDecorationForYearAndRegion(1920, -36, 46, { rules: customPackRules })?.assetKey, 'decor.period-ship.world-war-cruiser')
})

test('placeMapDecorations works seamlessly offline when world-settlement-art is absent', () => {
  const equirectangular = (lon, lat) => ({ x: ((lon + 180) / 360) * 1600, y: ((90 - lat) / 180) * 900 })
  const candidates = readBuiltinDecorationCandidates(equirectangular, AREA, 3)

  const placedOffline = placeMapDecorations(null, 900, candidates, FREE)
  assert.equal(placedOffline.length, MAP_DECORATION_MAX_PER_VIEW)
  assert.deepEqual(placedOffline.map((p) => p.kind), ['period-ship', 'compass-rose'])
  assert.ok(Math.hypot(placedOffline[0].x - placedOffline[1].x, placedOffline[0].y - placedOffline[1].y) >= MAP_DECORATION_MIN_SPACING_PX)

  // Empty array also falls back seamlessly unless allowBuiltins is explicitly false.
  assert.deepEqual(placeMapDecorations([], 900, candidates, FREE), placedOffline)
  assert.deepEqual(placeMapDecorations([], 900, candidates, FREE, { allowBuiltins: false }), [])

  // Clearance checks (occupied & nearLand) still keep decals off places and coasts.
  assert.deepEqual(placeMapDecorations(null, 900, candidates, () => ({ offMap: false, occupied: false, nearLand: true })), [])
})

test('shoreLayers builds progressive concentric copperplate coastal ripples and double-ink border', () => {
  const parchment = worldBasemapStyle('parchment').colors
  const layers = shoreLayers(parchment)
  assert.equal(layers[0].id, SEA_FILL_LAYER_ID)

  const shallow = layers.find((l) => l.id === COASTLINE_SHALLOW_TINT_LAYER_ID)
  const outer = layers.find((l) => l.id === COASTLINE_RIPPLE_OUTER_LAYER_ID)
  const mid = layers.find((l) => l.id === COASTLINE_RIPPLE_MID_LAYER_ID)
  const inner = layers.find((l) => l.id === COASTLINE_RIPPLE_INNER_LAYER_ID)
  const wash = layers.find((l) => l.id === COASTLINE_WASH_LAYER_ID)
  const primary = layers.find((l) => l.id === COASTLINE_LAYER_ID)
  const innerInk = layers.find((l) => l.id === COASTLINE_INNER_INK_LAYER_ID)

  assert.ok(shallow && outer && mid && inner && wash && primary && innerInk)
  assert.deepEqual([...COASTAL_RIPPLE_LAYER_IDS], [
    COASTLINE_SHALLOW_TINT_LAYER_ID,
    COASTLINE_RIPPLE_OUTER_LAYER_ID,
    COASTLINE_RIPPLE_MID_LAYER_ID,
    COASTLINE_RIPPLE_INNER_LAYER_ID,
  ])

  // Ripple gaps step strictly inward (outer > mid > inner) and opacities step upward (outer < mid < inner).
  for (const stopValueIndex of [4, 6, 8, 10]) {
    assert.ok(outer.paint['line-gap-width'][stopValueIndex] > mid.paint['line-gap-width'][stopValueIndex])
    assert.ok(mid.paint['line-gap-width'][stopValueIndex] > inner.paint['line-gap-width'][stopValueIndex])
    assert.ok(outer.paint['line-opacity'][stopValueIndex] < mid.paint['line-opacity'][stopValueIndex])
    assert.ok(mid.paint['line-opacity'][stopValueIndex] < inner.paint['line-opacity'][stopValueIndex])
  }

  // Primary shoreline & inner hairline use basemap coastInk across every preset.
  for (const style of WORLD_BASEMAP_STYLES) {
    const entries = new Map(shorePaintEntries(style.colors).map(([id, prop, val]) => [`${id}:${prop}`, val]))
    assert.equal(entries.get(`${COASTLINE_SHALLOW_TINT_LAYER_ID}:line-color`), style.colors.coastShallow)
    assert.equal(entries.get(`${COASTLINE_RIPPLE_OUTER_LAYER_ID}:line-color`), style.colors.coastRipple)
    assert.equal(entries.get(`${COASTLINE_LAYER_ID}:line-color`), style.colors.coastInk)
    assert.equal(entries.get(`${COASTLINE_INNER_INK_LAYER_ID}:line-color`), style.colors.coastInk)
  }
})

test('WorldLayerControls surfaces Engraved atlas details unconditionally with safe optional props', async () => {
  const controls = await readFile(new URL('../src/components/atlas/world/WorldLayerControls.tsx', import.meta.url), 'utf8')
  assert.match(controls, /export const ATLAS_CRAFT_SECTION_LABEL = 'Engraved atlas details'/)
  assert.match(controls, /atlasCraft\?:/)
  assert.match(controls, /<AtlasCraftSection/)
  for (const name of [
    'atlas-craft-water-lines',
    'atlas-craft-coastal-ripples',
    'atlas-craft-decals',
    'atlas-craft-graticule',
  ]) {
    assert.ok(controls.includes(name), `WorldLayerControls exposes toggle ${name}`)
  }
  // Never gated on held-pack installation.
  const craftSection = controls.slice(
    controls.indexOf('function AtlasCraftSection'),
    controls.indexOf('const MAP_ART_PART_ICONS'),
  )
  assert.ok(craftSection.length > 0)
  assert.doesNotMatch(craftSection, /not-installed|mapArt\.availability/)
})

test('AtlasWorkspace persists atlasCraft settings and threads them to MapStudio and WorldMap', async () => {
  const workspace = await readFile(new URL('../src/screens/AtlasWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(workspace, /normalizeAtlasCraftSettings\(DEFAULT_ATLAS_CRAFT_SETTINGS\)/)
  assert.match(workspace, /readStoredAtlasCraft\(/)
  assert.match(workspace, /serializeAtlasCraftVisibility\(atlasCraft\)/)
  assert.match(workspace, /atlasCraft:\s*\{\s*settings: atlasCraft,\s*onPhotoBackground: activeFoundation !== null,\s*onToggle: handleToggleAtlasCraft,\s*\}/)
  assert.match(workspace, /<MapStudio\s+\{\.\.\.sharedMapStudioProps\}/)
  assert.match(workspace, /atlasCraft=\{atlasCraft\}/)
})

test('WorldMap wires offline atlas craft overlays, 5-layer 1:10m MVT physical stack, and inland realm outlines', async () => {
  const worldMap = await readFile(new URL('../src/components/atlas/world/WorldMap.tsx', import.meta.url), 'utf8')

  // 1. Optional atlasCraft prop defaults to DEFAULT_ATLAS_CRAFT_SETTINGS and hides under photo foundation.
  assert.match(worldMap, /atlasCraft\?: AtlasCraftSettings/)
  assert.match(worldMap, /atlasCraft: atlasCraftInput = DEFAULT_ATLAS_CRAFT_SETTINGS/)
  assert.match(worldMap, /const engravedWaterOn = atlasCraft\.waterLines && foundation === null/)
  assert.match(worldMap, /const coastalRipplesOn = atlasCraft\.coastalRipples && foundation === null/)
  assert.match(worldMap, /const graticuleOn = atlasCraft\.graticule && foundation === null/)
  assert.match(worldMap, /const decalsOn = atlasCraft\.decals && foundation === null/)

  // 2. Offline laid water pattern via createEngravedWaterPattern + replacePatternImage (never map.updateImage).
  assert.match(worldMap, /WATER_PATTERN_IMAGE_IDS\.region/)
  assert.match(worldMap, /createEngravedWaterPattern\(\{\s*waterColor: colors\.water,\s*inkColor: colors\.waterLaidInk,\s*register,\s*paperGrain: colors\.paperGrain,\s*\}\)/)
  assert.match(worldMap, /replacePatternImage\(map, imageId, image\)/)

  // 3. Concentric coastal ripples & double-ink shoreline recolored via shorePaintEntries and toggled via COASTAL_RIPPLE_LAYER_IDS.
  assert.match(worldMap, /\.\.\.shorePaintEntries\(colors\)/)
  assert.match(worldMap, /for \(const layerId of COASTAL_RIPPLE_LAYER_IDS\)/)

  // 4. Water-only graticule sits between SEA_FILL_LAYER_ID and coastal ripples, clipped to water via physical.land.
  assert.match(worldMap, /\[GRATICULE_SOURCE_ID\]: emptyGeojsonSource\(\)/)
  assert.match(worldMap, /const \[seaLayer, \.\.\.coastLayers\] = shoreLayers\(colors\)/)
  assert.match(worldMap, /seaLayer,\s*\.\.\.graticuleLayers\(colors, graticuleVisible\),\s*\.\.\.configuredCoastLayers/)
  assert.match(worldMap, /clipGraticuleToWater\(buildCartographicGraticuleGeoJson\(15\), physical\.land\)/)
  assert.match(worldMap, /\.\.\.GRATICULE_LAYER_IDS\.map\(\(layerId\) => \[layerId, 'line-color', colors\.graticule\] as const\)/)
  assert.match(worldMap, /for \(const layerId of GRATICULE_LAYER_IDS\)/)

  // 5. Offline period decals decoupled from held packs, using built-in rules, candidates, and 2x SVG rasterizer.
  assert.match(worldMap, /const decorationsShown = decalsOn/)
  assert.match(worldMap, /const activeRules = resolveDecorationRules\(mapDecorations\?\.rules\)/)
  assert.match(worldMap, /readBuiltinDecorationCandidates\(project, area, map\.getZoom\(\)\)/)
  assert.match(worldMap, /isBuiltinDecorationAsset\(assetKey\) && !buildFingerprint/)
  assert.match(worldMap, /renderBuiltinDecorationImage\(assetKey, builtinInk\)/)
  assert.match(worldMap, /map\.addImage\(imageId, image, \{ pixelRatio: image\.pixelRatio \}\)/)

  // 6. Exact-parity 5-layer 1:10m MVT physical stack, disabling z>=8 DEM fade-out on 10m, plus inland realm borders.
  assert.match(worldMap, /const PHYSICAL_MVT_REQUIRED_LAYERS = \['sea', 'land', 'coastline', 'lakes', 'lakes-line'\] as const/)
  for (const [layerRef, sourceLayer] of [
    ['LAND_FILL_LAYER_ID', 'land'],
    ['COASTLINE_SHALLOW_TINT_LAYER_ID', 'coastline'],
    ['COASTLINE_RIPPLE_OUTER_LAYER_ID', 'coastline'],
    ['COASTLINE_RIPPLE_MID_LAYER_ID', 'coastline'],
    ['COASTLINE_RIPPLE_INNER_LAYER_ID', 'coastline'],
    ['COASTLINE_WASH_LAYER_ID', 'coastline'],
    ['COASTLINE_LAYER_ID', 'coastline'],
    ['COASTLINE_INNER_INK_LAYER_ID', 'coastline'],
    ["'physical-lakes-fill'", 'lakes'],
    ["'physical-lakes-line'", 'lakes-line'],
  ]) {
    assert.ok(
      worldMap.includes(`[${layerRef}, '${sourceLayer}']`),
      `PHYSICAL_MVT_LAYER_BINDINGS maps ${layerRef} -> ${sourceLayer}`,
    )
  }
  assert.match(worldMap, /switchPhysicalLayersToVectorTiles\(map\)/)
  // Vector sea-fill, coastline, and coastal ripples NEVER fade out into DEM coast-water at any zoom.
  assert.doesNotMatch(worldMap, /coast-water|COAST_WATER_LAYER_ID|fadeOpacityAtZoom/)
  assert.match(worldMap, /const TERRITORY_INLAND_BOUNDARIES_SOURCE_LAYER = 'territory-inland-boundaries'/)
  assert.match(worldMap, /'source-layer': TERRITORY_INLAND_BOUNDARIES_SOURCE_LAYER/)
  assert.match(worldMap, /territoryOutlineColorExpression\(/)
  assert.match(worldMap, /territoryOutlineCasingColorExpression\(/)
  // Zero client-side sourcedata feature-state recoloring on world-territories (zero zoom flicker).
  assert.doesNotMatch(worldMap, /querySourceFeatures\('world-territories'/)
})
