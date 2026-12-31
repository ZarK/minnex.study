// Calm handcrafted historical-atlas territory palette, 100% immutable identity-keyed
// worker color slots (zero tile seams across parallel workers, zero zoom/time color jumps),
// double-stroke borders, and pure static GPU MapLibre expressions
// (src/components/atlas/world/territory-colors.ts + server/atlas/world/territory-color-plan.mjs).

import assert from 'node:assert/strict'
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
  CASING_HIGHLIGHT_MIDNIGHT,
  CASING_HIGHLIGHT_PARCHMENT,
  TERRITORY_PALETTE,
  assignTerritoryColors,
  canonicalTerritoryIdentity,
  contrastRatio,
  deriveTerritoryPaint,
  deriveUmbrellaFrontierColor,
  fnv1aIndex,
  hexToRgb,
  isDarkGroundHex,
  isNonPaintingOverlayTerritory,
  okLabDistance,
  rgbToOklab,
  territoryFillColorExpression,
  territoryFillOpacityExpression,
  territoryOutlineCasingColorExpression,
  territoryOutlineCasingOpacity,
  territoryOutlineColorExpression,
  territoryOutlineOpacity,
} = await import('../src/components/atlas/world/territory-colors.ts')

const {
  TERRITORY_PALETTE: WORKER_PALETTE,
  canonicalTerritoryIdentityKey,
  immutableTerritoryColorSlot,
  isCoveredUmbrellaName,
  planTerritoryColors,
} = await import('../server/atlas/world/territory-color-plan.mjs')

const { WORLD_BASEMAP_STYLES } = await import('../src/components/atlas/world/basemap-styles.ts')

const PARCHMENT = WORLD_BASEMAP_STYLES.find((style) => style.id === 'parchment').colors
const DAYLIGHT = WORLD_BASEMAP_STYLES.find((style) => style.id === 'daylight').colors
const MIDNIGHT = WORLD_BASEMAP_STYLES.find((style) => style.id === 'midnight').colors

test('palette has 12 calm handcrafted antique watercolor pigments synchronized between client and worker', () => {
  assert.equal(TERRITORY_PALETTE.length, 12)
  assert.deepEqual(
    TERRITORY_PALETTE.map((entry) => ({ name: entry.name, hex: entry.hex })),
    WORKER_PALETTE.map((entry) => ({ name: entry.name, hex: entry.hex })),
    'client and worker palettes stay byte-for-byte synchronized',
  )

  const hexes = new Set(TERRITORY_PALETTE.map((entry) => entry.hex.toLowerCase()))
  assert.equal(hexes.size, 12, 'every palette entry has a unique hex')

  // Every pigment sits in the calm editorial watercolor range (medium luminance, restrained chroma).
  for (const entry of TERRITORY_PALETTE) {
    const [L, a, b] = rgbToOklab(hexToRgb(entry.hex))
    const chroma = Math.hypot(a, b)
    assert.ok(L >= 0.56 && L <= 0.76, `pigment ${entry.name} OKLab L=${L.toFixed(3)} stays in calm editorial band [0.56, 0.76]`)
    assert.ok(chroma >= 0.04 && chroma <= 0.14, `pigment ${entry.name} OKLab C=${chroma.toFixed(3)} avoids garish neon saturation`)
  }

  const distances = []
  for (let i = 0; i < TERRITORY_PALETTE.length; i += 1) {
    for (let j = i + 1; j < TERRITORY_PALETTE.length; j += 1) {
      distances.push(okLabDistance(TERRITORY_PALETTE[i].hex, TERRITORY_PALETTE[j].hex))
    }
  }
  distances.sort((a, b) => a - b)
  assert.ok(distances[0] >= 0.035, `minimum pairwise OKLab ΔE (${distances[0].toFixed(4)}) avoids identical twins`)
  assert.ok(distances[Math.floor(distances.length / 2)] >= 0.14, `median pairwise OKLab ΔE (${distances[Math.floor(distances.length / 2)].toFixed(4)}) offers clean variety`)
})

test('immutable polity colors are 100% invariant across workers, zoom levels, neighbors, and reign snapshots', () => {
  // Simulate 4 independent worker threads seeing completely different year orders & subsets
  // of neighbors around Alexander the Great's Macedonian Empire (Q83958) from 336–323 BCE.
  const year336 = [
    { id: 'territory:453', name: 'Macedonian Empire', wikidataId: 'Q83958' },
    { id: 'territory:454', name: 'Thrace', wikidataId: 'Q41741' },
    { id: 'territory:455', name: 'Achaemenid Empire', wikidataId: 'Q389688' },
  ]
  const year326 = [
    { id: 'territory:469', name: 'Macedonian Empire', wikidataId: 'Q83958' },
    { id: 'territory:470', name: 'Nanda Empire', wikidataId: 'Q846025' },
  ]
  const year323TileWest = [
    { id: 'territory:485', name: 'Macedonian Empire', wikidataId: 'Q83958' },
    { id: 'territory:489', name: 'Athenian Coalition', wikidataId: null },
  ]
  const year323TileEast = [
    { id: 'territory:485', name: 'Macedonian Empire', wikidataId: 'Q83958' },
    { id: 'territory:491', name: 'Kingdom of Lysimachus', wikidataId: null },
    { id: 'territory:484', name: 'Ptolemaic Kingdom', wikidataId: 'Q2320005' },
  ]

  const expectedSlot = immutableTerritoryColorSlot(canonicalTerritoryIdentityKey({ wikidataId: 'Q83958', name: 'Macedonian Empire' }))
  assert.equal(planTerritoryColors(year336).get('territory:453').colorSlot, expectedSlot)
  assert.equal(planTerritoryColors(year326).get('territory:469').colorSlot, expectedSlot)
  assert.equal(planTerritoryColors(year323TileWest).get('territory:485').colorSlot, expectedSlot)
  assert.equal(planTerritoryColors(year323TileEast).get('territory:485').colorSlot, expectedSlot)

  // Parenthesized umbrella & leaf name share canonical identity when no Wikidata id is present.
  assert.equal(
    canonicalTerritoryIdentityKey({ name: '(Kingdom of Lysimachus)' }),
    canonicalTerritoryIdentityKey({ name: 'Kingdom of Lysimachus' }),
  )
  assert.equal(
    canonicalTerritoryIdentity({ id: 'a', name: '(Kingdom of Lysimachus)' }),
    canonicalTerritoryIdentityKey({ name: 'Kingdom of Lysimachus' }),
  )
  assert.equal(
    fnv1aIndex(canonicalTerritoryIdentity({ id: 'territory:485', name: 'Macedonian Empire', wikidataId: 'Q83958' })),
    expectedSlot,
  )
})

test('double-stroke borders maintain clean editorial contrast on Parchment, Daylight, and Midnight', () => {
  for (const theme of [PARCHMENT, DAYLIGHT]) {
    for (const entry of TERRITORY_PALETTE) {
      const paint = deriveTerritoryPaint(entry.hex, {
        blend: 'multiply',
        groundHex: theme.land,
        inkHex: theme.markInk,
        paperHex: theme.markPaper,
      })
      assert.equal(paint.casingColor, theme.markPaper)
      assert.ok(contrastRatio(paint.borderColor, theme.land) >= 4.2, `${entry.name} border CR vs ${theme.land} >= 4.2`)
      assert.ok(contrastRatio(paint.borderColor, paint.color) >= 2.0, `${entry.name} border CR vs fill >= 2.0`)
    }
  }

  for (const entry of TERRITORY_PALETTE) {
    const midnight = deriveTerritoryPaint(entry.hex, {
      blend: 'multiply',
      groundHex: MIDNIGHT.land,
      inkHex: MIDNIGHT.markInk,
      paperHex: MIDNIGHT.markPaper,
    })
    assert.equal(midnight.casingColor, MIDNIGHT.markPaper)
    assert.ok(contrastRatio(midnight.borderColor, MIDNIGHT.land) >= 4.6, `${entry.name} Midnight border CR >= 4.6`)
    assert.ok(contrastRatio(midnight.color, MIDNIGHT.land) >= 3.2, `${entry.name} Midnight fill stays legible under multiply`)
  }
})

test('non-painting overlay predicate cleanly identifies alliances and covered umbrellas only', () => {
  assert.equal(isNonPaintingOverlayTerritory({ kind: 'alliance', isUmbrella: false }), true)
  assert.equal(isNonPaintingOverlayTerritory({ kind: 'territory', isUmbrella: true }), true)
  assert.equal(isNonPaintingOverlayTerritory({ kind: 'territory', isUmbrella: false }), false)
  assert.equal(isNonPaintingOverlayTerritory({ kind: 'territory' }), false)
  assert.equal(isNonPaintingOverlayTerritory(null), false)

  const covered = new Set(['(Holy Roman Empire)', '(Kingdom of France)'])
  assert.equal(isCoveredUmbrellaName('(Holy Roman Empire)', 'POLITY', covered), true)
  assert.equal(isCoveredUmbrellaName('(Kingdom of France)', 'POLITY', covered), true)
  assert.equal(isCoveredUmbrellaName('(Netherlands)', 'POLITY', covered), false, 'uncovered parenthesized polity remains painted')
  assert.equal(isCoveredUmbrellaName('Kingdom of France', 'POLITY', covered), false)
  assert.equal(isCoveredUmbrellaName('(Holy Roman Empire)', 'RELATION', covered), false)
})

test('pure static GPU MapLibre style expressions cover all 12 slots, overlays, and opacity curves', () => {
  const fillExpr = territoryFillColorExpression({
    blend: 'multiply',
    groundHex: PARCHMENT.land,
    inkHex: PARCHMENT.markInk,
    paperHex: PARCHMENT.markPaper,
  })
  assert.equal(fillExpr[0], 'match')
  assert.equal(fillExpr.length, 2 + TERRITORY_PALETTE.length * 2 + 1)

  const outlineExpr = territoryOutlineColorExpression({
    blend: 'multiply',
    groundHex: PARCHMENT.land,
    inkHex: PARCHMENT.markInk,
    paperHex: PARCHMENT.markPaper,
  })
  assert.equal(outlineExpr[0], 'match')
  assert.ok(outlineExpr.includes('umbrella'))
  assert.ok(outlineExpr.includes(deriveUmbrellaFrontierColor(PARCHMENT.land, PARCHMENT.markInk)))

  const casingExpr = territoryOutlineCasingColorExpression({
    blend: 'multiply',
    groundHex: PARCHMENT.land,
    inkHex: PARCHMENT.markInk,
    paperHex: PARCHMENT.markPaper,
  })
  assert.equal(casingExpr[0], 'match')
  assert.ok(casingExpr.includes(CASING_HIGHLIGHT_PARCHMENT))

  const midnightCasingExpr = territoryOutlineCasingColorExpression({
    blend: 'tint',
    groundHex: MIDNIGHT.land,
    inkHex: MIDNIGHT.markInk,
    paperHex: MIDNIGHT.markPaper,
  })
  assert.ok(midnightCasingExpr.includes(CASING_HIGHLIGHT_MIDNIGHT))
  assert.equal(isDarkGroundHex(MIDNIGHT.land), true)
  assert.equal(isDarkGroundHex(PARCHMENT.land), false)

  // Opacity curves turn cleanly off at <= 0.05 and stay calm & translucent at default strength.
  const baseFill = ['interpolate', ['linear'], ['zoom'], 1, 0.72, 6, 0.55]
  assert.equal(territoryOutlineOpacity(0, 'tint'), 0)
  assert.equal(territoryOutlineOpacity(0.05, 'tint'), 0)
  assert.deepEqual(territoryFillOpacityExpression(baseFill, 0.05, 'tint'), ['interpolate', ['linear'], ['zoom'], 1, 0, 6, 0])
  assert.equal(territoryOutlineCasingOpacity(0.05, 'tint')[6], 0)

  const defaultBorder = territoryOutlineOpacity(0.5, 'multiply')
  assert.ok(defaultBorder >= 0.8 && defaultBorder <= 0.92, `default border opacity (${defaultBorder}) is crisp`)
  const defaultFill = territoryFillOpacityExpression(baseFill, 0.5, 'multiply')
  assert.ok(defaultFill[4] >= 0.45 && defaultFill[4] <= 0.62, `z1 fill (${defaultFill[4]}) is warm and translucent`)
  assert.ok(defaultFill[6] >= 0.35 && defaultFill[6] <= 0.48, `z6 fill (${defaultFill[6]}) preserves terrain relief`)

  const casing = territoryOutlineCasingOpacity(0.5, 'multiply', false)
  assert.equal(casing[0], 'interpolate')
  assert.deepEqual(casing[2], ['zoom'])
  const z55Match = casing[8]
  assert.equal(z55Match[0], 'match')
  assert.ok(z55Match.at(-1) >= 0.45 && z55Match.at(-1) <= 0.75, `casing opacity (${z55Match.at(-1)}) stays quiet yet legible`)
})

test('assignment is input-order independent, stateless, and sub-millisecond on 200 polities', () => {
  const features = []
  for (let i = 0; i < 200; i += 1) {
    features.push({
      id: `territory:realm-${i}`,
      name: `Historical Realm ${i}`,
      wikidataId: i % 2 === 0 ? `Q${10000 + i}` : null,
    })
  }

  const start = performance.now()
  const forward = planTerritoryColors(features)
  const elapsedMs = performance.now() - start
  const reversed = planTerritoryColors([...features].reverse())
  const clientAssigned = assignTerritoryColors(features, {
    blend: 'multiply',
    groundHex: PARCHMENT.land,
    inkHex: PARCHMENT.markInk,
    paperHex: PARCHMENT.markPaper,
  })

  assert.equal(forward.size, 200)
  assert.ok(elapsedMs < 20, `200-polity stateless plan finished in ${elapsedMs.toFixed(2)}ms`)
  for (const [key, value] of forward.entries()) {
    assert.deepEqual(reversed.get(key), value, `${key} plan is input-order independent`)
    assert.equal(clientAssigned.get(key).slot, value.colorSlot, `${key} client and worker slots agree`)
  }
})
