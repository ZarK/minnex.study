// Calm, handcrafted historical-atlas territory palette & static GPU paint expressions:
//
// 1. Handcrafted 12-color antique cartographic watercolor palette: warm, muted, editorial
//    pigments tuned for Parchment, Daylight, and Midnight basemaps — never neon or muddy.
// 2. 100% immutable per-polity color slots baked onto GeoJSON features in the worker BEFORE
//    `geojson-vt` slices tiles: zero tile-seam tearing across workers, zero zoom/pan color
//    jumping, zero neighbor-graph shuffling across years or reigns.
// 3. Clean double-stroke inland borders (`territories-outline-casing` + `territories-outline`):
//    crisp theme-harmonious darkened ink borders backed by a quiet paper/umber casing halo
//    for unambiguous neighbor separation without distorting fills.
//
// Pure on purpose: tests/territory-colors.test.mjs imports this module directly under
// Node's type stripping.

import { blendLayerColor, blendedOpacity, type LayerBlendMode } from './layer-studio'
import { LABEL_INK_FLOOR, opacityPaint } from './world-layer-opacity'

export interface TerritoryPaletteEntry {
  readonly name: string
  readonly hex: string
}

// 12 handcrafted antique cartographic watercolor pigments (keep byte-for-byte synchronized
// with server/atlas/world/territory-color-plan.mjs, asserted by tests/territory-colors.test.mjs).
export const TERRITORY_PALETTE: readonly TerritoryPaletteEntry[] = [
  { name: 'terracotta-rose', hex: '#d66f62' },
  { name: 'antique-ochre', hex: '#d49b55' },
  { name: 'dusty-mauve', hex: '#b37b9a' },
  { name: 'sage-moss', hex: '#6eaa93' },
  { name: 'slate-cerulean', hex: '#668fb8' },
  { name: 'olive-brass', hex: '#b1a154' },
  { name: 'warm-sienna', hex: '#a96c55' },
  { name: 'soft-periwinkle', hex: '#7c8fc7' },
  { name: 'verdigris-teal', hex: '#5d9f9b' },
  { name: 'laurel-green', hex: '#89a36f' },
  { name: 'apricot-clay', hex: '#cf8b68' },
  { name: 'muted-heather', hex: '#977ba8' },
]

export const CASING_HIGHLIGHT_PARCHMENT = '#f6eedb'
export const CASING_HIGHLIGHT_DAYLIGHT = '#fbfbf7'
export const CASING_HIGHLIGHT_MIDNIGHT = '#2a241e'

export interface TerritoryFeatureInput {
  id: string | number
  name: string
  wikidataId?: string | null
  identityKey?: string
}

export interface TerritoryPaintOptions {
  blend: LayerBlendMode
  groundHex: string
  inkHex: string
  /** Optional active basemap paper tone for double-stroke border casing. */
  paperHex?: string
}

export interface TerritoryColorAssignment {
  id: string | number
  key: string
  slot: number
  identityKey: string
  color: string
  borderColor: string
  casingColor: string
}

type Rgb = readonly [number, number, number]
type Oklab = readonly [number, number, number]

// Identifies diplomatic alliance polygons and parenthesized umbrella polities that are
// fully covered by leaf member polities in the same year, so they never paint stacked
// muddy fills while remaining selectable in tiles.
export function isNonPaintingOverlayTerritory(
  properties: Readonly<Record<string, unknown>> | null | undefined,
): boolean {
  if (!properties) return false
  return properties.kind === 'alliance' || properties.isUmbrella === true
}

// ---- Color math (sRGB <-> OKLab + WCAG luminance/contrast) --------------------------

export function hexToRgb(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`
}

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function rgbToOklab(rgb: Rgb): Oklab {
  const r = srgbToLinear(rgb[0])
  const g = srgbToLinear(rgb[1])
  const b = srgbToLinear(rgb[2])
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ]
}

export function okLabDistance(hexA: string, hexB: string): number {
  const rgbA = hexToRgb(hexA)
  const rgbB = hexToRgb(hexB)
  if (!rgbA || !rgbB) return 0
  const labA = rgbToOklab(rgbA)
  const labB = rgbToOklab(rgbB)
  return Math.hypot(labA[0] - labB[0], labA[1] - labB[1], labA[2] - labB[2])
}

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2])
}

export function contrastRatio(hexA: string, hexB: string): number {
  const rgbA = hexToRgb(hexA)
  const rgbB = hexToRgb(hexB)
  if (!rgbA || !rgbB) return 1
  const lA = relativeLuminance(rgbA)
  const lB = relativeLuminance(rgbB)
  return (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05)
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const clamped = Math.min(1, Math.max(0, t))
  return [
    a[0] + (b[0] - a[0]) * clamped,
    a[1] + (b[1] - a[1]) * clamped,
    a[2] + (b[2] - a[2]) * clamped,
  ]
}

export function fnv1aIndex(name: string, modulus: number = TERRITORY_PALETTE.length): number {
  if (modulus <= 0) return 0
  let hash = 0x811c9dc5
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % modulus
}

export function normalizePolityName(name: string): string {
  const trimmed = String(name ?? '').normalize('NFKC').trim()
  const unwrapped = /^\((.*)\)$/u.exec(trimmed)
  const core = unwrapped ? unwrapped[1].trim() : trimmed
  return core.replace(/\s+/gu, ' ').toLowerCase()
}

export function canonicalTerritoryIdentity(input: Pick<TerritoryFeatureInput, 'id' | 'name' | 'wikidataId' | 'identityKey'>): string {
  if (typeof input.identityKey === 'string' && input.identityKey.trim()) return input.identityKey.trim()
  const qid = typeof input.wikidataId === 'string' ? input.wikidataId.trim() : ''
  if (qid) return `wikidata:${qid}`
  const normalized = normalizePolityName(input.name)
  if (normalized) return `name:${normalized}`
  return `id:${String(input.id)}`
}

export function fallbackTerritoryHex(name: string): string {
  return TERRITORY_PALETTE[fnv1aIndex(normalizePolityName(name) || name, TERRITORY_PALETTE.length)].hex
}

export function isDarkGroundHex(groundHex: string): boolean {
  const rgb = hexToRgb(groundHex)
  return rgb !== null && relativeLuminance(rgb) < 0.2
}

// Subtle secondary imperial contour for covered umbrella polities (e.g. Holy Roman Empire)
// so their grand outer frontier stays legible without painting any fill over leaf states.
export function deriveUmbrellaFrontierColor(groundHex: string, inkHex: string): string {
  const groundRgb = hexToRgb(groundHex)
  const inkRgb = hexToRgb(inkHex)
  if (!groundRgb || !inkRgb) return 'rgba(74, 52, 32, 0.45)'
  const darkGround = relativeLuminance(groundRgb) < 0.2
  const mixed = mixRgb(groundRgb, inkRgb, darkGround ? 0.68 : 0.78)
  const alpha = darkGround ? 0.46 : 0.48
  return `rgba(${Math.round(mixed[0])}, ${Math.round(mixed[1])}, ${Math.round(mixed[2])}, ${alpha})`
}

// ---- Theme-harmonious fill & double-stroke border paint derivation ------------------

export interface DeriveTerritoryPaintOptions {
  blend: LayerBlendMode
  groundHex: string
  inkHex: string
  paperHex?: string
}

export interface DerivedTerritoryPaint {
  color: string
  borderColor: string
  casingColor: string
}

export function deriveTerritoryPaint(
  baseHex: string,
  options: DeriveTerritoryPaintOptions,
): DerivedTerritoryPaint {
  const baseRgb = hexToRgb(baseHex)
  const groundRgb = hexToRgb(options.groundHex)
  const inkRgb = hexToRgb(options.inkHex)
  if (!baseRgb || !groundRgb || !inkRgb) {
    return {
      color: blendLayerColor(baseHex, options.blend, options.groundHex),
      borderColor: baseHex,
      casingColor: options.paperHex ?? CASING_HIGHLIGHT_PARCHMENT,
    }
  }

  const darkGround = relativeLuminance(groundRgb) < 0.2
  const casingColor = options.paperHex ?? (darkGround ? CASING_HIGHLIGHT_MIDNIGHT : CASING_HIGHLIGHT_PARCHMENT)

  // On Midnight dark grounds, channel-multiplying a pigment against near-black ground
  // (#1d2a29) crushes every hue to black; keep the lifted watercolor pigment cleanly tinted
  // on dark grounds while Parchment/Daylight use the exact requested blend recipe.
  const fillRgb: Rgb = darkGround ? mixRgb(baseRgb, inkRgb, 0.12) : baseRgb
  const effectiveBlend: LayerBlendMode = darkGround && options.blend === 'multiply' ? 'tint' : options.blend
  const color = blendLayerColor(rgbToHex(fillRgb), effectiveBlend, options.groundHex)

  // Crisp, editorial double-stroke border ink: tinted with each realm's own pigment and
  // anchored toward the basemap's ink tone so borders read cleanly without turning harsh.
  if (darkGround) {
    const targetGroundCr = 4.6
    let mixAmount = 0.44
    let borderHex = rgbToHex(mixRgb(baseRgb, inkRgb, mixAmount))
    while (contrastRatio(borderHex, options.groundHex) < targetGroundCr && mixAmount < 0.88) {
      mixAmount = Math.min(0.88, mixAmount + 0.06)
      borderHex = rgbToHex(mixRgb(baseRgb, inkRgb, mixAmount))
    }
    return { color, borderColor: borderHex, casingColor }
  }

  // Parchment / Daylight: warm hand-inked border darker than both the pigment and paper.
  const targetGroundCr = 4.2
  const targetFillCr = 2.6
  let mixAmount = 0.5
  let borderHex = rgbToHex(mixRgb(baseRgb, inkRgb, mixAmount))
  while (
    (contrastRatio(borderHex, options.groundHex) < targetGroundCr
      || contrastRatio(borderHex, color) < targetFillCr)
    && mixAmount < 0.88
  ) {
    mixAmount = Math.min(0.88, mixAmount + 0.06)
    borderHex = rgbToHex(mixRgb(baseRgb, inkRgb, mixAmount))
  }
  return { color, borderColor: borderHex, casingColor }
}

// Pure stateless deterministic assignment over stable polity identities (zero graph
// recoloring, zero viewport sensitivity, zero neighbor-induced color flips).
export function assignTerritoryColors(
  features: readonly TerritoryFeatureInput[],
  options: TerritoryPaintOptions,
): Map<string, TerritoryColorAssignment> {
  const assignments = new Map<string, TerritoryColorAssignment>()
  for (const feature of features) {
    const key = String(feature.id)
    if (assignments.has(key)) continue
    const identityKey = canonicalTerritoryIdentity(feature)
    const slot = fnv1aIndex(identityKey, TERRITORY_PALETTE.length)
    const entry = TERRITORY_PALETTE[slot]
    const paint = deriveTerritoryPaint(entry.hex, options)
    assignments.set(key, {
      id: feature.id,
      key,
      slot,
      identityKey,
      color: paint.color,
      borderColor: paint.borderColor,
      casingColor: paint.casingColor,
    })
  }
  return assignments
}

// ---- Pure static GPU MapLibre expressions (zero feature-state / tile-seam flicker) --

export interface TerritoryStyleExpressionOptions {
  blend: LayerBlendMode
  groundHex: string
  inkHex: string
  paperHex?: string
  unpaintedColor?: string
}

const DEFAULT_UNPAINTED = 'rgba(0,0,0,0)'

function slotMatchExpression(valuesBySlot: readonly string[], fallback: string): unknown[] {
  const expr: unknown[] = ['match', ['coalesce', ['get', 'colorSlot'], -1]]
  for (let slot = 0; slot < valuesBySlot.length; slot += 1) {
    expr.push(slot, valuesBySlot[slot])
  }
  expr.push(fallback)
  return expr
}

// Pure GPU fill-color expression over worker-baked immutable `colorSlot`.
// Alliances and covered umbrellas carry `colorSlot: -1` and evaluate directly to transparent.
export function territoryFillColorExpression(options: TerritoryStyleExpressionOptions): unknown[] {
  const unpainted = options.unpaintedColor ?? DEFAULT_UNPAINTED
  const fills = TERRITORY_PALETTE.map((entry) =>
    deriveTerritoryPaint(entry.hex, {
      blend: options.blend,
      groundHex: options.groundHex,
      inkHex: options.inkHex,
      paperHex: options.paperHex,
    }).color,
  )
  return slotMatchExpression(fills, unpainted)
}

// Pure GPU border-color expression over worker-baked `borderMode` and `colorSlot`.
// - 'none' (alliance) -> transparent
// - 'umbrella' (covered umbrella like Holy Roman Empire) -> subtle outer frontier contour
// - painted realm -> harmonious darkened pigment ink on Parchment/Daylight, luminous ink on Midnight
export function territoryOutlineColorExpression(options: TerritoryStyleExpressionOptions): unknown[] {
  const unpainted = options.unpaintedColor ?? DEFAULT_UNPAINTED
  const umbrellaFrontier = deriveUmbrellaFrontierColor(options.groundHex, options.inkHex)
  const borders = TERRITORY_PALETTE.map((entry) =>
    deriveTerritoryPaint(entry.hex, {
      blend: options.blend,
      groundHex: options.groundHex,
      inkHex: options.inkHex,
      paperHex: options.paperHex,
    }).borderColor,
  )
  const paintedBorder = slotMatchExpression(borders, unpainted)

  return [
    'match', ['coalesce', ['get', 'borderMode'], 'none'],
    'none', unpainted,
    'umbrella', umbrellaFrontier,
    paintedBorder,
  ]
}

// Pure GPU double-stroke casing color beneath inland realm borders: quiet warm paper
// highlight on Parchment/Daylight (or warm dark umber on Midnight) so neighboring realms
// always separate cleanly even when two adjacent polities share a similar muted watercolor hue.
export function territoryOutlineCasingColorExpression(options: TerritoryStyleExpressionOptions): unknown[] {
  const unpainted = options.unpaintedColor ?? DEFAULT_UNPAINTED
  const darkGround = isDarkGroundHex(options.groundHex)
  const casingHex = options.paperHex ?? (darkGround ? CASING_HIGHLIGHT_MIDNIGHT : CASING_HIGHLIGHT_PARCHMENT)

  return [
    'match', ['coalesce', ['get', 'borderMode'], 'none'],
    'none', unpainted,
    'umbrella', unpainted,
    casingHex,
  ]
}

// ---- Territory opacity helpers (calm watercolor wash + crisp double-stroke borders) -

function safeStrength(strength: number): number {
  return Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1
}

// Keeps the single-layer watercolor fill warm and translucent so terrain relief, rivers,
// and paper grain shine through while remaining clearly legible at default strength.
export function territoryFillOpacityExpression(
  baseZoomCurve: number | unknown[],
  strength: number,
  blend: LayerBlendMode = 'tint',
): number | unknown[] {
  const safe = safeStrength(strength)
  if (safe <= LABEL_INK_FLOOR) return opacityPaint(baseZoomCurve, 0)
  const blended = blendedOpacity(safe, blend)
  const lifted = Math.min(1, 0.36 + 0.64 * blended)
  return opacityPaint(baseZoomCurve, lifted)
}

// Borders keep crisp cartographic ink presence above the off-floor so adjacent realms
// stay clearly delineated even at quiet fill strengths.
export function territoryOutlineOpacity(
  strength: number,
  blend: LayerBlendMode = 'tint',
): number {
  const safe = safeStrength(strength)
  if (safe <= LABEL_INK_FLOOR) return 0
  const base = 0.74 + 0.18 * safe
  const modeScale = blend === 'soft-light' ? 0.85 : 1
  return Math.min(0.92, Math.max(0, base * modeScale))
}

// Subtle paper/umber highlight casing beneath inland realm boundaries fades in smoothly
// past world zoom (z >= 2.2) to separate neighboring realms cleanly with zero flicker.
export const TERRITORY_OUTLINE_CASING_BASE_OPACITY: unknown[] = [
  'interpolate', ['linear'], ['zoom'],
  2.2, 0,
  3.5, 0.54,
  5.5, 0.66,
  7.5, 0.74,
]

export function territoryOutlineCasingOpacity(
  strength: number,
  blend: LayerBlendMode = 'tint',
  darkGround = false,
): number | unknown[] {
  const safe = safeStrength(strength)
  if (safe <= LABEL_INK_FLOOR) return opacityPaint(TERRITORY_OUTLINE_CASING_BASE_OPACITY, 0)
  const scale = Math.min(1, 0.72 + 0.28 * safe)
    * (blend === 'soft-light' ? 0.7 : 1)
    * (darkGround ? 1.05 : 1)
  return TERRITORY_OUTLINE_CASING_BASE_OPACITY.map((entry, index) => {
    if (index >= 3 && (index - 3) % 2 === 1 && typeof entry === 'number') {
      if (entry <= 0) return 0
      const casingOpacity = Number(Math.min(0.84, entry * scale).toFixed(4))
      return [
        'match', ['coalesce', ['get', 'borderMode'], 'none'],
        'none', 0,
        'umbrella', 0,
        casingOpacity,
      ]
    }
    return entry
  })
}
