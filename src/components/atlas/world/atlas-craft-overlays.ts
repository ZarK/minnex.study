// Offline handcrafted historical atlas craft helpers (~30-40 KB total, zero held-pack
// dependency): multi-register copperplate laid-water pattern rasterization, water-only
// cartographic graticule geometry + coastline clipping, 8 monochrome inline SVG copperplate
// decal plates (16-point compass rose + 7 era- and region-specific period sea vessels), and a
// deterministic deep-ocean candidate grid.
//
// Kept dependency-free and strictly erasable-TypeScript so unit tests can import this module
// directly under Node's native type stripping without a DOM or bundler.

import type { MapDecorationRule } from '../../../resources/world-settlement-art'
import type { WorldBasemapColors } from './basemap-styles'

// ---- Atlas Craft Settings ----------------------------------------------------------------

export interface AtlasCraftSettings {
  waterLines: boolean
  coastalRipples: boolean
  decals: boolean
  graticule: boolean
}

export type AtlasCraftSettingKey = keyof AtlasCraftSettings

export const DEFAULT_ATLAS_CRAFT_SETTINGS: Readonly<AtlasCraftSettings> = {
  waterLines: true,
  coastalRipples: true,
  decals: true,
  graticule: true,
}

export const ATLAS_CRAFT_SETTING_KEYS: readonly AtlasCraftSettingKey[] = [
  'waterLines',
  'coastalRipples',
  'decals',
  'graticule',
]

export const ATLAS_CRAFT_LABELS: Readonly<Record<AtlasCraftSettingKey, string>> = {
  waterLines: 'Laid water lines',
  coastalRipples: 'Coastal ripples',
  decals: 'Sea decals & compass',
  graticule: 'Ocean graticule',
}

export const ATLAS_CRAFT_DESCRIPTIONS: Readonly<Record<AtlasCraftSettingKey, string>> = {
  waterLines: 'Engraved horizontal laid lines across open sea.',
  coastalRipples: 'Concentric copperplate waterlines etched along coastlines.',
  decals: 'Period ships and a compass rose in open sea, never over places or names.',
  graticule: 'Subtle 15° latitude, longitude, Equator and Tropic hairlines over water.',
}

export function normalizeAtlasCraftSettings(
  partial?: Partial<AtlasCraftSettings> | null,
): AtlasCraftSettings {
  return {
    waterLines: typeof partial?.waterLines === 'boolean' ? partial.waterLines : DEFAULT_ATLAS_CRAFT_SETTINGS.waterLines,
    coastalRipples: typeof partial?.coastalRipples === 'boolean' ? partial.coastalRipples : DEFAULT_ATLAS_CRAFT_SETTINGS.coastalRipples,
    decals: typeof partial?.decals === 'boolean' ? partial.decals : DEFAULT_ATLAS_CRAFT_SETTINGS.decals,
    graticule: typeof partial?.graticule === 'boolean' ? partial.graticule : DEFAULT_ATLAS_CRAFT_SETTINGS.graticule,
  }
}

// ---- Color Utilities ---------------------------------------------------------------------

export type RgbTuple = readonly [number, number, number]

export function parseCssColor(color: string): readonly [number, number, number, number] {
  const trimmed = color.trim()
  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(trimmed)
  if (hex6) {
    return [
      Number.parseInt(hex6[1], 16),
      Number.parseInt(hex6[2], 16),
      Number.parseInt(hex6[3], 16),
      1,
    ]
  }
  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed)
  if (hex3) {
    return [
      Number.parseInt(hex3[1] + hex3[1], 16),
      Number.parseInt(hex3[2] + hex3[2], 16),
      Number.parseInt(hex3[3] + hex3[3], 16),
      1,
    ]
  }
  const rgba = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(trimmed)
  if (rgba) {
    return [
      clampByte(Number(rgba[1])),
      clampByte(Number(rgba[2])),
      clampByte(Number(rgba[3])),
      rgba[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgba[4]))),
    ]
  }
  return [74, 52, 32, 1]
}

export function cssColorToRgb(color: string): RgbTuple {
  const [r, g, b] = parseCssColor(color)
  return [r, g, b]
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, Math.round(value)))
}

function relativeLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

// Deterministic Mulberry32 PRNG so patterns are identical across runs, platforms, and reloads.
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- Multi-Register Engraved Laid-Water Pattern Generator --------------------------------

export type WaterPatternRegister = 'world' | 'region' | 'battle'

export const WATER_PATTERN_REGISTERS: readonly WaterPatternRegister[] = ['world', 'region', 'battle']

export const WATER_PATTERN_IMAGE_IDS: Readonly<Record<WaterPatternRegister, string>> = {
  world: 'atlas-craft-water-world',
  region: 'atlas-craft-water-region',
  battle: 'atlas-craft-water-battle',
}

export interface CraftRasterImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface CraftDecorationImage extends CraftRasterImage {
  pixelRatio: number
}

export interface EngravedWaterPatternOptions {
  /** Base sea color (CSS hex or rgb/rgba, typically `colors.water`). */
  waterColor: string
  /** Engraved laid-line ink color (typically `colors.waterLaidInk`). */
  inkColor: string
  /** Zoom register controlling row density, amplitude, and stroke weight. Defaults to `'region'`. */
  register?: WaterPatternRegister
  /** Square tile dimension in pixels (seamless in X and Y). Defaults to `192`. */
  size?: number
  /** Deterministic PRNG seed override. Defaults per register. */
  seed?: number
  /** Whether to layer subtle warm paper-tooth specks and fibres under the water lines. Defaults to `true`. */
  paperGrain?: boolean
  /** Overall ink opacity of the engraved laid waterlines (0..1). Defaults to `0.24`. */
  lineOpacity?: number
}

interface RegisterSpec {
  readonly rows: number
  readonly weight: number
  readonly amplitude: number
  readonly cycles: number
  readonly skipRate: number
  readonly defaultSeed: number
}

// Procedural laid-water register specs, scaled cleanly for 192px seamless MapLibre tiles.
const REGISTER_SPECS: Readonly<Record<WaterPatternRegister, RegisterSpec>> = {
  world: { rows: 14, weight: 0.72, amplitude: 1.25, cycles: 2, skipRate: 0.16, defaultSeed: 101 },
  region: { rows: 20, weight: 0.84, amplitude: 1.6, cycles: 2, skipRate: 0.12, defaultSeed: 102 },
  battle: { rows: 28, weight: 0.96, amplitude: 1.9, cycles: 3, skipRate: 0.10, defaultSeed: 103 },
}

function blendPixel(
  data: Uint8ClampedArray,
  size: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  if (alpha <= 0) return
  const wx = ((x % size) + size) % size
  const wy = ((y % size) + size) % size
  const offset = (wy * size + wx) * 4
  const a = alpha > 1 ? 1 : alpha
  const inv = 1 - a
  data[offset] = Math.round(data[offset] * inv + r * a)
  data[offset + 1] = Math.round(data[offset + 1] * inv + g * a)
  data[offset + 2] = Math.round(data[offset + 2] * inv + b * a)
  data[offset + 3] = 255
}

/**
 * Generates a deterministic, 100% seamless RGBA tile (`{ width, height, data }`) of copperplate
 * horizontal wavy laid-water lines tinted to the active basemap's water & ink palette.
 * Works identically in both browser (MapLibre `addImage`) and Node.js without any DOM canvas.
 */
export function createEngravedWaterPattern(options: EngravedWaterPatternOptions): CraftRasterImage {
  const register: WaterPatternRegister = options.register ?? 'region'
  const spec = REGISTER_SPECS[register] ?? REGISTER_SPECS.region
  const size = Math.max(32, Math.min(512, Math.round(options.size ?? 192)))
  const scale = size / 192
  const seed = options.seed ?? spec.defaultSeed
  const paperGrain = options.paperGrain ?? true
  const lineOpacity = Math.max(0, Math.min(1, options.lineOpacity ?? 0.24))

  const [wr, wg, wb] = parseCssColor(options.waterColor)
  const [ir, ig, ib, ia] = parseCssColor(options.inkColor)
  const effectiveOpacity = lineOpacity * ia
  const isDarkWater = relativeLuminance(wr, wg, wb) < 0.25

  const data = new Uint8ClampedArray(size * size * 4)
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = wr
    data[offset + 1] = wg
    data[offset + 2] = wb
    data[offset + 3] = 255
  }

  const random = mulberry32(seed)

  // Subtle paper tooth & short wrapped fibres on parchment/paper grounds.
  if (paperGrain) {
    const speckCount = Math.round(1300 * scale * scale)
    for (let i = 0; i < speckCount; i += 1) {
      const dark = random() < 0.62
      const px = Math.floor(random() * size)
      const py = Math.floor(random() * size)
      const alpha = (isDarkWater ? 0.012 : 0.018) + random() * (isDarkWater ? 0.025 : 0.042)
      if (dark) {
        blendPixel(data, size, px, py, 58, 44, 24, alpha)
      } else {
        blendPixel(data, size, px, py, 255, 250, 235, alpha)
      }
    }
    const fibreCount = Math.round(22 * scale)
    for (let i = 0; i < fibreCount; i += 1) {
      const x0 = random() * size
      const y0 = random() * size
      const angle = random() * Math.PI * 2
      const length = (8 + random() * 18) * scale
      const alpha = (isDarkWater ? 0.01 : 0.014) + random() * 0.024
      const steps = Math.max(4, Math.ceil(length))
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps
        const fx = x0 + Math.cos(angle) * length * t
        const fy = y0 + Math.sin(angle) * length * t + Math.sin(t * Math.PI) * 1.6
        blendPixel(data, size, Math.round(fx), Math.round(fy), 58, 44, 24, alpha)
      }
    }
  }

  // Seamless engraved horizontal laid waterlines (integer horizontal cycle counts ensure
  // exact value & slope continuity across x = 0 and x = size).
  const rowCount = Math.max(4, Math.round(spec.rows * scale))
  const rowGap = size / rowCount
  const halfWeight = (spec.weight * scale) * 0.5
  const amplitude = spec.amplitude * scale

  for (let row = 0; row < rowCount; row += 1) {
    const baseY = rowGap * (row + 0.5)
    const phase = random() * Math.PI * 2
    const harmonicPhase = random() * Math.PI * 2
    const skip = random() < spec.skipRate
    const rowStrength = 0.72 + random() * 0.42
    // Subtle hand-engraved intermittent gaps on ~45% of rows; continuous gentle wave on others.
    const hasBreak = random() < 0.45
    const breakCenter = random() * size
    const breakHalfWidth = (6 + random() * 14) * scale
    if (skip) continue

    for (let x = 0; x < size; x += 1) {
      let envelope = 1
      if (hasBreak) {
        let dx = Math.abs(x - breakCenter)
        if (dx > size * 0.5) dx = size - dx
        if (dx < breakHalfWidth) {
          const taper = (dx / breakHalfWidth)
          envelope = taper < 0.65 ? 0 : (taper - 0.65) / 0.35
        }
      }
      if (envelope <= 0) continue

      const normX = x / size
      const y = baseY
        + Math.sin(phase + normX * Math.PI * 2 * spec.cycles) * amplitude
        + Math.sin(harmonicPhase + normX * Math.PI * 2 * (spec.cycles + 1)) * (amplitude * 0.24)

      const minY = Math.floor(y - halfWeight - 1)
      const maxY = Math.ceil(y + halfWeight + 1)
      for (let py = minY; py <= maxY; py += 1) {
        const dist = Math.abs((py + 0.5) - y)
        const coverage = Math.max(0, Math.min(1, 0.5 + halfWeight - dist))
        if (coverage > 0) {
          blendPixel(data, size, x, py, ir, ig, ib, effectiveOpacity * rowStrength * envelope * coverage)
        }
      }
    }
  }

  return { width: size, height: size, data }
}

/**
 * Produces a lightweight seamless SVG preview of an engraved laid-water register tile
 * (world, region, or battle register) tinted to the chosen basemap ink.
 */
export function createEngravedWaterSvg(options: Pick<EngravedWaterPatternOptions, 'inkColor' | 'register' | 'size' | 'seed' | 'lineOpacity'>): string {
  const register: WaterPatternRegister = options.register ?? 'region'
  const spec = REGISTER_SPECS[register] ?? REGISTER_SPECS.region
  const size = Math.max(48, Math.round(options.size ?? 96))
  const random = mulberry32(options.seed ?? spec.defaultSeed)
  const rows = Math.max(4, Math.round(spec.rows * (size / 192)))
  const rowGap = size / rows
  const amplitude = spec.amplitude * (size / 192)
  const weight = (spec.weight * (size / 192)).toFixed(2)
  const opacity = Math.max(0, Math.min(1, options.lineOpacity ?? 0.3)).toFixed(2)
  const lines: string[] = []
  const segs = 12

  for (let row = 0; row < rows; row += 1) {
    const baseY = rowGap * (row + 0.5)
    const phase = random() * Math.PI * 2
    if (random() < spec.skipRate) continue
    const pts: string[] = []
    for (let s = 0; s <= segs; s += 1) {
      const x = (size / segs) * s
      const y = baseY + Math.sin(phase + (s / segs) * Math.PI * 2 * spec.cycles) * amplitude
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`)
    }
    lines.push(`<polyline stroke-width="${weight}" points="${pts.join(' ')}"/>`)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><g fill="none" stroke="${options.inkColor}" stroke-linecap="round" opacity="${opacity}">${lines.join('')}</g></svg>`
}

// ---- Water-Only Cartographic Graticule ---------------------------------------------------

export const GRATICULE_SOURCE_ID = 'atlas-craft-graticule'
export const GRATICULE_MINOR_LAYER_ID = 'atlas-craft-graticule-minor'
export const GRATICULE_MAJOR_LAYER_ID = 'atlas-craft-graticule-major'
export const GRATICULE_SPECIAL_LAYER_ID = 'atlas-craft-graticule-special'
export const GRATICULE_LAYER_IDS = [
  GRATICULE_MINOR_LAYER_ID,
  GRATICULE_MAJOR_LAYER_ID,
  GRATICULE_SPECIAL_LAYER_ID,
] as const

export type GraticuleTier = 'minor' | 'major' | 'equator' | 'tropic' | 'polar'

export interface GraticuleFeatureProperties {
  axis: 'latitude' | 'longitude'
  degrees: number
  major: boolean
  special: boolean
  tier: GraticuleTier
  label: string
}

export interface GraticuleFeature {
  type: 'Feature'
  id: string
  geometry: {
    type: 'LineString'
    coordinates: [number, number][]
  }
  properties: GraticuleFeatureProperties
}

export interface GraticuleFeatureCollection {
  type: 'FeatureCollection'
  features: GraticuleFeature[]
}

const SPECIAL_PARALLELS: readonly { degrees: number; tier: 'tropic' | 'polar'; label: string }[] = [
  { degrees: 23.436, tier: 'tropic', label: 'Tropic of Cancer' },
  { degrees: -23.436, tier: 'tropic', label: 'Tropic of Capricorn' },
  { degrees: 66.564, tier: 'polar', label: 'Arctic Circle' },
  { degrees: -66.564, tier: 'polar', label: 'Antarctic Circle' },
]

function sampleParallel(latitude: number, stepLon = 3): [number, number][] {
  const coords: [number, number][] = []
  for (let lon = -180; lon < 180; lon += stepLon) {
    coords.push([lon, latitude])
  }
  coords.push([180, latitude])
  return coords
}

function sampleMeridian(longitude: number, maxLat = 80, stepLat = 2): [number, number][] {
  const coords: [number, number][] = []
  for (let lat = -maxLat; lat < maxLat; lat += stepLat) {
    coords.push([longitude, lat])
  }
  coords.push([longitude, maxLat])
  return coords
}

/**
 * Builds a clean cartographic graticule GeoJSON FeatureCollection of subtle parallels,
 * meridians, Equator, Tropics of Cancer & Capricorn, and Polar Circles.
 *
 * Pair with `clipGraticuleToWater(graticule, physicalLand)` before mounting above `sea-fill`
 * (and below `coastline-shallow-tint`) so graticule hairlines sit strictly over open water
 * without ever cluttering land or historical realms.
 */
export function buildCartographicGraticuleGeoJson(stepDegrees = 15): GraticuleFeatureCollection {
  const step = Number.isFinite(stepDegrees) && stepDegrees > 0 ? Math.min(90, Math.max(1, stepDegrees)) : 15
  const majorStep = step * 2
  const maxParallel = 75
  const features: GraticuleFeature[] = []

  // Parallels (including Equator)
  for (let lat = -maxParallel; lat <= maxParallel + 1e-9; lat += step) {
    const rounded = Math.round(lat * 1000) / 1000
    if (Math.abs(rounded) > 85) continue
    const isEquator = Math.abs(rounded) < 1e-6
    const major = isEquator || Math.abs(rounded % majorStep) < 1e-6
    const tier: GraticuleTier = isEquator ? 'equator' : (major ? 'major' : 'minor')
    const label = isEquator ? 'Equator' : `${Math.abs(rounded)}°${rounded > 0 ? 'N' : 'S'}`
    features.push({
      type: 'Feature',
      id: `graticule:lat:${rounded}`,
      geometry: { type: 'LineString', coordinates: sampleParallel(rounded) },
      properties: { axis: 'latitude', degrees: rounded, major, special: isEquator, tier, label },
    })
  }

  // Tropics & Polar Circles
  for (const parallel of SPECIAL_PARALLELS) {
    features.push({
      type: 'Feature',
      id: `graticule:${parallel.tier}:${parallel.degrees}`,
      geometry: { type: 'LineString', coordinates: sampleParallel(parallel.degrees) },
      properties: {
        axis: 'latitude',
        degrees: parallel.degrees,
        major: false,
        special: true,
        tier: parallel.tier,
        label: parallel.label,
      },
    })
  }

  // Meridians (-180 .. 180 exclusive of +180 duplicate)
  for (let lon = -180; lon < 180 - 1e-9; lon += step) {
    const rounded = Math.round(lon * 1000) / 1000
    const isPrime = Math.abs(rounded) < 1e-6
    const isAntimeridian = Math.abs(rounded + 180) < 1e-6
    const major = isPrime || isAntimeridian || Math.abs(rounded % majorStep) < 1e-6
    const tier: GraticuleTier = major ? 'major' : 'minor'
    const label = isPrime ? 'Prime Meridian' : isAntimeridian ? '180°' : `${Math.abs(rounded)}°${rounded > 0 ? 'E' : 'W'}`
    features.push({
      type: 'Feature',
      id: `graticule:lon:${rounded}`,
      geometry: { type: 'LineString', coordinates: sampleMeridian(rounded) },
      properties: { axis: 'longitude', degrees: rounded, major, special: isPrime, tier, label },
    })
  }

  return { type: 'FeatureCollection', features }
}

// ---- Coastline-Aware Graticule Water Clipping --------------------------------------------

interface RingBox {
  readonly minLon: number
  readonly maxLon: number
  readonly minLat: number
  readonly maxLat: number
  readonly ring: readonly (readonly [number, number])[]
}

interface LandPolygonIndex {
  readonly minLon: number
  readonly maxLon: number
  readonly minLat: number
  readonly maxLat: number
  readonly outer: RingBox
  readonly holes: readonly RingBox[]
}

function buildRingBox(ring: readonly (readonly [number, number])[]): RingBox | null {
  if (!Array.isArray(ring) || ring.length < 4) return null
  let minLon = Infinity
  let maxLon = -Infinity
  let minLat = Infinity
  let maxLat = -Infinity
  for (const point of ring) {
    const lon = point[0]
    const lat = point[1]
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }
  return { minLon, maxLon, minLat, maxLat, ring }
}

function pointInRing(lon: number, lat: number, box: RingBox): boolean {
  if (lon < box.minLon || lon > box.maxLon || lat < box.minLat || lat > box.maxLat) return false
  const ring = box.ring
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersects = ((yi > lat) !== (yj > lat))
      && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
    if (intersects) inside = !inside
  }
  return inside
}

function indexLandPolygons(landCollection: { features?: readonly { geometry?: { type?: string; coordinates?: unknown } }[] } | null | undefined): readonly LandPolygonIndex[] {
  const indexed: LandPolygonIndex[] = []
  for (const feature of landCollection?.features ?? []) {
    const geom = feature?.geometry
    if (!geom) continue
    const polygons = geom.type === 'Polygon'
      ? [geom.coordinates as (readonly (readonly [number, number])[])[]]
      : geom.type === 'MultiPolygon'
        ? (geom.coordinates as (readonly (readonly [number, number])[])[][])
        : []
    for (const rings of polygons) {
      if (!Array.isArray(rings) || rings.length === 0) continue
      const outer = buildRingBox(rings[0])
      if (!outer) continue
      const holes: RingBox[] = []
      for (let idx = 1; idx < rings.length; idx += 1) {
        const hole = buildRingBox(rings[idx])
        if (hole) holes.push(hole)
      }
      indexed.push({
        minLon: outer.minLon,
        maxLon: outer.maxLon,
        minLat: outer.minLat,
        maxLat: outer.maxLat,
        outer,
        holes,
      })
    }
  }
  return indexed
}

function isPointOnLand(lon: number, lat: number, polygons: readonly LandPolygonIndex[]): boolean {
  for (let i = 0; i < polygons.length; i += 1) {
    const poly = polygons[i]
    if (lon < poly.minLon || lon > poly.maxLon || lat < poly.minLat || lat > poly.maxLat) continue
    if (!pointInRing(lon, lat, poly.outer)) continue
    let inHole = false
    for (let h = 0; h < poly.holes.length; h += 1) {
      if (pointInRing(lon, lat, poly.holes[h])) {
        inHole = true
        break
      }
    }
    if (!inHole) return true
  }
  return false
}

// Binary-search along a single segment between a water endpoint and a land endpoint to locate
// the shoreline crossing cleanly (4 iterations ≈ 0.06° accuracy at 1° sampling).
function refineShoreCrossing(
  waterPt: readonly [number, number],
  landPt: readonly [number, number],
  polygons: readonly LandPolygonIndex[],
): [number, number] {
  let wx = waterPt[0]
  let wy = waterPt[1]
  let lx = landPt[0]
  let ly = landPt[1]
  for (let step = 0; step < 4; step += 1) {
    const mx = (wx + lx) * 0.5
    const my = (wy + ly) * 0.5
    if (isPointOnLand(mx, my, polygons)) {
      lx = mx
      ly = my
    } else {
      wx = mx
      wy = my
    }
  }
  return [Math.round(wx * 1000) / 1000, Math.round(wy * 1000) / 1000]
}

/**
 * Clips a cartographic graticule strictly to open water by subtracting installed land polygons
 * (e.g. `physical.land` from `/api/atlas/world/physical`). Every inland segment is dropped and
 * coastal crossings are refined cleanly to the shoreline so graticule lines never clutter land.
 */
export function clipGraticuleToWater(
  graticule: GraticuleFeatureCollection,
  landCollection: { features?: readonly { geometry?: { type?: string; coordinates?: unknown } }[] } | null | undefined,
): GraticuleFeatureCollection {
  const polygons = indexLandPolygons(landCollection)
  if (polygons.length === 0) return graticule

  const clipped: GraticuleFeature[] = []
  for (const feature of graticule.features) {
    const raw = feature.geometry.coordinates
    if (raw.length < 2) continue

    // Densify to ~1° intervals along the line so narrow peninsulas and islands clip cleanly.
    const dense: [number, number][] = [raw[0]]
    for (let i = 1; i < raw.length; i += 1) {
      const [x0, y0] = raw[i - 1]
      const [x1, y1] = raw[i]
      const span = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
      const pieces = Math.max(1, Math.ceil(span))
      for (let p = 1; p <= pieces; p += 1) {
        const t = p / pieces
        dense.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t])
      }
    }

    let current: [number, number][] = []
    let segmentIndex = 0
    let prevOnLand = isPointOnLand(dense[0][0], dense[0][1], polygons)
    if (!prevOnLand) current.push(dense[0])

    for (let i = 1; i < dense.length; i += 1) {
      const pt = dense[i]
      const onLand = isPointOnLand(pt[0], pt[1], polygons)
      if (!prevOnLand && !onLand) {
        current.push(pt)
      } else if (!prevOnLand && onLand) {
        current.push(refineShoreCrossing(dense[i - 1], pt, polygons))
        if (current.length >= 2) {
          clipped.push({
            type: 'Feature',
            id: `${feature.id}:w${segmentIndex++}`,
            geometry: { type: 'LineString', coordinates: current },
            properties: feature.properties,
          })
        }
        current = []
      } else if (prevOnLand && !onLand) {
        current = [refineShoreCrossing(pt, dense[i - 1], polygons), pt]
      }
      prevOnLand = onLand
    }

    if (current.length >= 2) {
      clipped.push({
        type: 'Feature',
        id: `${feature.id}:w${segmentIndex}`,
        geometry: { type: 'LineString', coordinates: current },
        properties: feature.properties,
      })
    }
  }

  return { type: 'FeatureCollection', features: clipped }
}

/**
 * Ready-to-mount MapLibre line layers for the water-only cartographic graticule.
 * Insert directly above `SEA_FILL_LAYER_ID` and below `COASTLINE_SHALLOW_TINT_LAYER_ID`.
 */
export function graticuleLayers(colors: WorldBasemapColors, visible = true) {
  const visibility = (visible ? 'visible' : 'none') as 'visible' | 'none'
  const minor = {
    id: GRATICULE_MINOR_LAYER_ID,
    type: 'line' as const,
    source: GRATICULE_SOURCE_ID,
    filter: ['==', ['get', 'tier'], 'minor'] as ['==', ['get', string], string],
    layout: { visibility, 'line-cap': 'butt' as const },
    paint: {
      'line-color': colors.graticule,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.45, 6, 0.65] as ['interpolate', ['linear'], ['zoom'], number, number, number, number],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 5, 0.72, 10, 0.45] as ['interpolate', ['linear'], ['zoom'], number, number, number, number, number, number],
    },
  }
  const major = {
    id: GRATICULE_MAJOR_LAYER_ID,
    type: 'line' as const,
    source: GRATICULE_SOURCE_ID,
    filter: ['in', ['get', 'tier'], ['literal', ['major', 'equator']]] as unknown[],
    layout: { visibility, 'line-cap': 'butt' as const },
    paint: {
      'line-color': colors.graticule,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.65, 6, 0.95] as ['interpolate', ['linear'], ['zoom'], number, number, number, number],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.85, 6, 0.95, 11, 0.65] as ['interpolate', ['linear'], ['zoom'], number, number, number, number, number, number],
    },
  }
  const special = {
    id: GRATICULE_SPECIAL_LAYER_ID,
    type: 'line' as const,
    source: GRATICULE_SOURCE_ID,
    filter: ['in', ['get', 'tier'], ['literal', ['tropic', 'polar']]] as unknown[],
    layout: { visibility, 'line-cap': 'butt' as const },
    paint: {
      'line-color': colors.graticule,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 6, 0.8] as ['interpolate', ['linear'], ['zoom'], number, number, number, number],
      'line-dasharray': [5, 3.5] as [number, number],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.78, 6, 0.9, 11, 0.6] as ['interpolate', ['linear'], ['zoom'], number, number, number, number, number, number],
    },
  }
  return [minor, major, special] as const
}

// ---- Built-in Monochrome Copperplate Period Decal Plates ---------------------------------

export type BuiltinDecorationId =
  | 'decor.compass-rose.classical'
  | 'decor.period-ship.classical-oared'
  | 'decor.period-ship.viking-longship'
  | 'decor.period-ship.medieval-cog'
  | 'decor.period-ship.medieval-dhow'
  | 'decor.period-ship.medieval-junk'
  | 'decor.period-ship.early-modern-galleon'
  | 'decor.period-ship.industrial-steamship'

export interface BuiltinDecorationPlate {
  readonly id: BuiltinDecorationId
  readonly kind: 'compass-rose' | 'period-ship'
  readonly label: string
  readonly width: number
  readonly height: number
  /** Monochrome inline SVG using `currentColor` so it recolors cleanly onto any basemap ink. */
  readonly svg: string
}

// 16-point classical compass rose with fleur-de-lis north pointer, faceted half-shaded
// copperplate star points, graduated degree bezel, delicate rhumb rays, and vector N/E/S/W marks.
const COMPASS_ROSE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="80" cy="80" r="46" stroke-width="1.15" opacity="0.88"/>
  <circle cx="80" cy="80" r="42" stroke-width="0.65" opacity="0.72"/>
  <circle cx="80" cy="80" r="16" stroke-width="0.7" opacity="0.62"/>
  <g stroke-width="0.55" opacity="0.45">
    <line x1="80" y1="6" x2="80" y2="154"/><line x1="6" y1="80" x2="154" y2="80"/>
    <line x1="27" y1="27" x2="133" y2="133"/><line x1="133" y1="27" x2="27" y2="133"/>
    <line x1="51.7" y1="11.6" x2="108.3" y2="148.4"/><line x1="108.3" y1="11.6" x2="51.7" y2="148.4"/>
    <line x1="11.6" y1="51.7" x2="148.4" y2="108.3"/><line x1="148.4" y1="51.7" x2="11.6" y2="108.3"/>
  </g>
  <g stroke-width="0.75" opacity="0.7">
    <path d="M80 34v4M80 122v4M34 80h4M122 80h4M47.5 47.5l2.8 2.8M109.7 109.7l2.8 2.8M112.5 47.5l-2.8 2.8M50.3 109.7l-2.8 2.8"/>
    <path d="M62.4 37.5l1.5 3.7M97.6 37.5l-1.5 3.7M62.4 122.5l1.5-3.7M97.6 122.5l-1.5-3.7M37.5 62.4l3.7 1.5M37.5 97.6l3.7-1.5M122.5 62.4l-3.7 1.5M122.5 97.6l-3.7-1.5"/>
  </g>
  <g stroke-width="0.85" opacity="0.82">
    <polygon points="80,80 65.5,45 76,66" fill="currentColor" opacity="0.35"/><polygon points="80,80 65.5,45 80,68"/>
    <polygon points="80,80 94.5,45 84,66"/><polygon points="80,80 94.5,45 80,68" fill="currentColor" opacity="0.35"/>
    <polygon points="80,80 115,65.5 94,76" fill="currentColor" opacity="0.35"/><polygon points="80,80 115,65.5 92,80"/>
    <polygon points="80,80 115,94.5 94,84"/><polygon points="80,80 115,94.5 92,80" fill="currentColor" opacity="0.35"/>
    <polygon points="80,80 94.5,115 84,94" fill="currentColor" opacity="0.35"/><polygon points="80,80 94.5,115 80,92"/>
    <polygon points="80,80 65.5,115 76,94"/><polygon points="80,80 65.5,115 80,92" fill="currentColor" opacity="0.35"/>
    <polygon points="80,80 45,94.5 66,84" fill="currentColor" opacity="0.35"/><polygon points="80,80 45,94.5 68,80"/>
    <polygon points="80,80 45,65.5 66,76"/><polygon points="80,80 45,65.5 68,80" fill="currentColor" opacity="0.35"/>
  </g>
  <g stroke-width="1">
    <polygon points="80,80 44,44 74,74" fill="currentColor" opacity="0.72"/><polygon points="80,80 44,44 68,80"/>
    <polygon points="80,80 116,44 86,74"/><polygon points="80,80 116,44 80,68" fill="currentColor" opacity="0.72"/>
    <polygon points="80,80 116,116 86,86" fill="currentColor" opacity="0.72"/><polygon points="80,80 116,116 92,80"/>
    <polygon points="80,80 44,116 74,86"/><polygon points="80,80 44,116 80,92" fill="currentColor" opacity="0.72"/>
  </g>
  <g stroke-width="1.2">
    <polygon points="80,80 80,22 72,72" fill="currentColor"/><polygon points="80,80 80,22 88,72"/>
    <polygon points="80,80 138,80 88,72" fill="currentColor"/><polygon points="80,80 138,80 88,88"/>
    <polygon points="80,80 80,138 88,88" fill="currentColor"/><polygon points="80,80 80,138 72,88"/>
    <polygon points="80,80 22,80 72,88" fill="currentColor"/><polygon points="80,80 22,80 72,72"/>
  </g>
  <path d="M80 7c-2.6 5.5-2.6 10.5 0 15.5 2.6-5 2.6-10 0-15.5ZM79.5 22c-3.8-4.2-8.4-5-9.6-1.4-1 2.8 2.2 4.8 5.2 3.2M80.5 22c3.8-4.2 8.4-5 9.6-1.4 1 2.8-2.2 4.8-5.2 3.2M74 23.2h12" fill="currentColor" fill-opacity="0.22" stroke-width="1.15"/>
  <circle cx="80" cy="80" r="6.2" fill="currentColor" fill-opacity="0.16" stroke-width="1.1"/>
  <circle cx="80" cy="80" r="2.4" fill="currentColor"/>
  <g stroke-width="1.25">
    <path d="M144 76v8M144 76h5M144 80h4M144 84h5"/>
    <path d="M82.5 144.8c-1.8-1-4.8-.6-4.8 1.2 0 2 5 1.8 5 4.2 0 1.8-3 2.4-5.2 1.2"/>
    <path d="M9.5 76l1.7 8 2-5.2 2 5.2 1.7-8"/>
  </g>
</g>
</svg>`

// Ancient / Classical oared Trireme / Galley (<= 500 CE) — curved aphlaston stern, bronze ram
// prow, apotropaic eye, central square sail, and crisp diagonal oar bank over sea ripples.
const CLASSICAL_OARED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M14 82l14-2c6-9 8-22 10-33 1.4 10 6 19 18 22h76c14-1 21-9 24-21 3 10 1 24-8 34-8 8-18 11-30 11H46c-12 0-21-4-32-11Z" fill="currentColor" fill-opacity="0.12" stroke-width="1.5"/>
  <path d="M14 82l11 3 12-5M38 47c-3 5-1 13 4 17M156 48c4-5 7-2 5 4-2 5-6 7-10 6" stroke-width="1.35"/>
  <path d="M36 74h108M40 80h102M44 86h94" stroke-width="0.75" opacity="0.65"/>
  <ellipse cx="44" cy="69" rx="4.2" ry="2.2" stroke-width="1"/><circle cx="44" cy="69" r="1.1" fill="currentColor"/>
  <line x1="90" y1="22" x2="90" y2="74" stroke-width="2"/>
  <path d="M58 34c22-4 44-4 64 0" stroke-width="1.6"/>
  <path d="M60 34c-6 12-7 22-3 31 20-5 44-5 64 0 4-10 3-20-3-31-18-3-40-3-58 0Z" fill="currentColor" fill-opacity="0.08" stroke-width="1.35"/>
  <path d="M72 33c-3 10-3 20-1 29M86 32c-2 10-2 20 0 29M100 32c1 10 1 20 1 29M113 33c3 10 3 19 2 28" stroke-width="0.7" opacity="0.55"/>
  <path d="M90 25L40 60M90 25l62 32M60 34L44 68M120 34l24 34" stroke-width="0.85" opacity="0.72"/>
  <g stroke-width="1.15">
    <line x1="56" y1="76" x2="66" y2="101"/><line x1="64" y1="76" x2="74" y2="101"/>
    <line x1="72" y1="76" x2="82" y2="101"/><line x1="80" y1="76" x2="90" y2="101"/>
    <line x1="88" y1="76" x2="98" y2="101"/><line x1="96" y1="76" x2="106" y2="101"/>
    <line x1="104" y1="76" x2="114" y2="101"/><line x1="112" y1="76" x2="122" y2="101"/>
    <line x1="120" y1="76" x2="130" y2="101"/><line x1="128" y1="76" x2="138" y2="101"/>
    <line x1="145" y1="74" x2="159" y2="100"/>
  </g>
  <path d="M18 101c18-3 36 3 54 0s36 3 54 0 26 2 38 0M30 107c20-2 42 2 62 0s38 2 56 0" stroke-width="0.9" opacity="0.62"/>
</g>
</svg>`

// Early Medieval / Viking Dragon Longship (500-1100 CE) — clinker double-ended hull, dragon
// prow, coiled tail stern, round shield row, striped billowing wool sail, and masthead vane.
const VIKING_LONGSHIP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M22 50c4 18 14 34 32 38h72c18-4 28-20 32-38-5 15-16 25-32 27H54c-16-2-27-12-32-27Z" fill="currentColor" fill-opacity="0.14" stroke-width="1.55"/>
  <path d="M22 50c-2-8 2-15 8-15 3 0 5 3 3 6-2 2-5 1-6-1M24 39l-5-2M25 43l-4 1M158 50c3-7 0-13-5-13-4 0-6 4-3 7 2 2 5 1 5-2" stroke-width="1.45"/>
  <path d="M37 82c28 3 78 3 106 0M44 87c24 2 68 2 92 0" stroke-width="0.75" opacity="0.65"/>
  <g fill="currentColor" fill-opacity="0.16" stroke-width="1.05">
    <circle cx="52" cy="76" r="4"/><circle cx="61" cy="76.5" r="4"/><circle cx="70" cy="77" r="4"/>
    <circle cx="79" cy="77" r="4"/><circle cx="88" cy="77" r="4"/><circle cx="97" cy="77" r="4"/>
    <circle cx="106" cy="77" r="4"/><circle cx="115" cy="76.5" r="4"/><circle cx="124" cy="76" r="4"/>
  </g>
  <line x1="88" y1="18" x2="88" y2="75" stroke-width="2"/>
  <path d="M88 18l11 3-9 4" fill="currentColor" fill-opacity="0.4" stroke-width="1"/>
  <path d="M54 30h68" stroke-width="1.65"/>
  <path d="M56 30c-9 14-8 28-1 38 22-6 46-6 68 0 6-11 6-25-1-38H56Z" fill="currentColor" fill-opacity="0.08" stroke-width="1.4"/>
  <path d="M67 30c-5 13-5 25-1 35M78 30c-3 13-3 24 0 34M89 30c-1 13-1 24 1 34M100 30c1 13 1 24 2 34M111 30c3 13 3 25 2 35" stroke-width="0.95" opacity="0.65"/>
  <path d="M88 21L30 62M88 21l59 41M56 30L38 69M122 30l18 39" stroke-width="0.85" opacity="0.72"/>
  <g stroke-width="1.05" opacity="0.85">
    <line x1="56" y1="81" x2="64" y2="99"/><line x1="68" y1="81" x2="76" y2="99"/>
    <line x1="80" y1="81" x2="88" y2="99"/><line x1="92" y1="81" x2="100" y2="99"/>
    <line x1="104" y1="81" x2="112" y2="99"/><line x1="116" y1="81" x2="124" y2="99"/>
  </g>
  <path d="M22 99c20-3 38 3 58 0s38 3 58 0 18 2 24 0M36 105c22-2 46 2 68 0s32 2 44 0" stroke-width="0.9" opacity="0.6"/>
</g>
</svg>`

// Medieval Northern European Cog (1100-1450 CE) — deep clinker belly, straight raked stem,
// crenellated fore & stern castles, crow's nest, wide single square sail, sternpost rudder.
const MEDIEVAL_COG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M38 66l14 27h74l12-27-16 4H54l-16-4Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>
  <path d="M36 66v-10h4v4h4v-4h5v4h5v-4h4v13M122 69v-15h5v4h5v-4h5v4h5v-4h4v12l-8 3" fill="currentColor" fill-opacity="0.1" stroke-width="1.3"/>
  <path d="M138 66l5 27-7 2" stroke-width="1.45"/>
  <path d="M44 76h90M48 82h82M51 88h76" stroke-width="0.75" opacity="0.62"/>
  <line x1="88" y1="14" x2="88" y2="70" stroke-width="2.1"/>
  <path d="M83 22h10l-1.5 6h-7L83 22Z" fill="currentColor" fill-opacity="0.22" stroke-width="1.15"/>
  <path d="M88 15c10-2 18 1 26-2-7 5-15 6-26 5" fill="currentColor" fill-opacity="0.3" stroke-width="1"/>
  <path d="M52 32h72" stroke-width="1.65"/>
  <path d="M54 32c-10 15-10 29-2 37 24-5 50-5 72 0 7-10 7-24-1-37H54Z" fill="currentColor" fill-opacity="0.08" stroke-width="1.4"/>
  <path d="M68 32c-5 12-5 24-1 34M88 32v33M108 32c4 12 4 24 1 34M51 50c24-3 50-3 76 0" stroke-width="0.8" opacity="0.58"/>
  <path d="M88 26L42 57M88 26l48 31M78 70l8-38M98 70l-8-38" stroke-width="0.85" opacity="0.7"/>
  <path d="M24 96c22-3 42 3 64 0s42 3 66 0M36 102c20-2 40 2 60 0s34 2 48 0" stroke-width="0.95" opacity="0.62"/>
</g>
</svg>`

// Dhow / Lateen vessel (Indian Ocean / Arabian / Mediterranean) — long raked prow, curved
// carved stern, twin sweeping triangular lateen sails on long inclined spars.
const MEDIEVAL_DHOW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M20 75c16 14 28 19 46 19h66c11 0 19-6 23-20l-20 2c-22 3-48 4-76 2L20 75Z" fill="currentColor" fill-opacity="0.15" stroke-width="1.55"/>
  <path d="M135 76l2-10 18-2 0 10M35 83h108M44 88h92" stroke-width="0.85" opacity="0.68"/>
  <line x1="78" y1="30" x2="82" y2="79" stroke-width="1.85"/>
  <line x1="126" y1="42" x2="128" y2="77" stroke-width="1.5"/>
  <path d="M34 65L108 16" stroke-width="1.6"/>
  <path d="M36 64c24-2 52-2 72 8 2-20 2-38 0-56L36 64Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.35"/>
  <path d="M56 51c10 5 18 11 22 18M75 38c10 7 17 16 20 29M93 26c6 12 9 25 9 43" stroke-width="0.7" opacity="0.52"/>
  <path d="M104 68l42-34" stroke-width="1.35"/>
  <path d="M105 68c16-2 30-1 42 5 1-14 1-26-1-39l-41 34Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.25"/>
  <path d="M122 54c7 4 12 9 14 16M108 16l12-3-9 6" stroke-width="0.8" opacity="0.68"/>
  <path d="M78 32L25 74M126 44l27 21" stroke-width="0.8" opacity="0.68"/>
  <path d="M16 97c22-3 44 3 66 0s44 3 66 0 12 1 16 0M32 103c22-2 42 2 64 0s34 2 48 0" stroke-width="0.9" opacity="0.62"/>
</g>
</svg>`

// East & Southeast Asian Junk — upswept high-sterned hull with stern gallery, three masts
// carrying authentic fully-battened bamboo lug sails and fluttering swallowtail pennants.
const MEDIEVAL_JUNK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M26 71c8 15 18 22 34 23h72c12-1 22-8 26-26l-16-4-12 10c-26 5-64 5-104-3Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>
  <path d="M132 74v-9h22l-2 9M141 68h6M149 68h4M36 81c30 4 68 4 104 0M44 87c26 3 60 3 90 0M152 78l4 18-6 1" stroke-width="0.95" opacity="0.72"/>
  <line x1="56" y1="36" x2="54" y2="75" stroke-width="1.5"/>
  <line x1="94" y1="18" x2="94" y2="77" stroke-width="1.9"/>
  <line x1="128" y1="32" x2="130" y2="74" stroke-width="1.55"/>
  <path d="M40 42l26-4c3 10 3 20 1 30l-28-2c-2-8-1-16 1-24Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.25"/>
  <path d="M39 48l28-3M39 54l29-2M39 60l28-1" stroke-width="0.85" opacity="0.72"/>
  <path d="M74 25l38-5c5 15 5 32 1 48l-41-2c-3-14-2-28 2-41Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.35"/>
  <path d="M73 33l41-4M72 41l43-3M72 49l43-2M72 57l42-1" stroke-width="0.9" opacity="0.76"/>
  <path d="M114 38l27-4c3 10 3 21 0 30l-28-1c-2-8-1-17 1-25Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.25"/>
  <path d="M114 45l28-3M113 52l29-2M113 58l28-1" stroke-width="0.85" opacity="0.72"/>
  <path d="M94 18l13 2-3 2 3 2-13-1M128 32l10 1.5-2 2 2 1.5-10-1" fill="currentColor" fill-opacity="0.32" stroke-width="0.85"/>
  <path d="M20 97c22-3 44 3 66 0s44 3 66 0M34 103c22-2 42 2 64 0s34 2 48 0" stroke-width="0.9" opacity="0.62"/>
</g>
</svg>`

// Early Modern Carrack / Galleon (1450-1830 CE) — projecting bowsprit with spritsail, high
// multi-decked sterncastle with gallery windows, gunports, 3 masts (square fore/main + lateen mizzen).
const EARLY_MODERN_GALLEON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M36 74l12 20h76l16-14 4-24-22 6-14 8H54l-18-6 0 10Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.5"/>
  <path d="M38 66L14 54M22 58c-2 6-2 11 1 15l12-3c-1-5-1-9 0-12" stroke-width="1.25"/>
  <path d="M122 62h22M126 68h17M46 78h88M49 85h81" stroke-width="0.8" opacity="0.68"/>
  <g fill="currentColor" opacity="0.75">
    <rect x="58" y="80" width="2.4" height="2.4"/><rect x="67" y="80" width="2.4" height="2.4"/>
    <rect x="76" y="80" width="2.4" height="2.4"/><rect x="85" y="80" width="2.4" height="2.4"/>
    <rect x="94" y="80" width="2.4" height="2.4"/><rect x="103" y="80" width="2.4" height="2.4"/>
    <rect x="112" y="80" width="2.4" height="2.4"/>
  </g>
  <line x1="60" y1="22" x2="60" y2="72" stroke-width="1.65"/>
  <line x1="94" y1="14" x2="94" y2="73" stroke-width="1.95"/>
  <line x1="126" y1="28" x2="126" y2="66" stroke-width="1.5"/>
  <path d="M46 44h28c3 8 3 16 0 22H46c-4-7-4-15 0-22ZM50 28h20c2 5 2 10 0 14H50c-3-4-3-9 0-14Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.2"/>
  <path d="M77 40h34c4 10 4 19 0 27H77c-5-8-5-18 0-27ZM81 22h26c3 6 3 11 0 16H81c-3-5-3-10 0-16Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.3"/>
  <path d="M113 55l28-23c1 10 1 18 0 26l-28-3Z" fill="currentColor" fill-opacity="0.09" stroke-width="1.2"/>
  <path d="M94 14c10-2 17 1 24-2-6 4-13 5-24 4M60 22c8-1.5 14 1 19-1.5-5 3.5-10 4-19 3.5" fill="currentColor" fill-opacity="0.32" stroke-width="0.9"/>
  <path d="M60 24L18 55M94 16L60 36M94 16l32 18M126 30l18 27" stroke-width="0.75" opacity="0.65"/>
  <path d="M18 97c22-3 44 3 66 0s44 3 68 0M32 103c22-2 42 2 64 0s34 2 48 0" stroke-width="0.9" opacity="0.62"/>
</g>
</svg>`

// Industrial Steamship (>= 1830 CE) — long raked iron hull, bridge deckhouse, twin banded
// funnels with curling copperplate smoke plumes, auxiliary masts, paddlebox/portholes, wake.
const INDUSTRIAL_STEAMSHIP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120" viewBox="0 0 180 120" color="currentColor">
<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M16 74l13 18h118c8-2 13-8 15-16l-18 1H38l-22-3Z" fill="currentColor" fill-opacity="0.18" stroke-width="1.55"/>
  <path d="M44 77v-9h82v9M58 68v-7h34v7" fill="currentColor" fill-opacity="0.1" stroke-width="1.2"/>
  <path d="M72 61v-20h8v20M96 68v-24h8v24" fill="currentColor" fill-opacity="0.22" stroke-width="1.35"/>
  <path d="M72 47h8M96 50h8" stroke-width="1.6"/>
  <path d="M77 39c4-7 13-9 22-7 8 2 15-4 24-2 6 1 11 4 16 3M101 42c5-6 14-7 23-5 8 2 15-2 23 1" stroke-width="1.05" opacity="0.62"/>
  <line x1="48" y1="30" x2="48" y2="68" stroke-width="1.45"/>
  <line x1="124" y1="36" x2="124" y2="68" stroke-width="1.4"/>
  <path d="M48 33L18 73M48 38l24 23M124 39l26 36M124 42l-20 20M48 44h16" stroke-width="0.75" opacity="0.66"/>
  <path d="M81 84a10 10 0 0 1 20 0" fill="currentColor" fill-opacity="0.14" stroke-width="1.2"/>
  <path d="M30 84h122" stroke-width="0.75" opacity="0.6"/>
  <g fill="currentColor" opacity="0.72">
    <circle cx="48" cy="81" r="1.2"/><circle cx="56" cy="81" r="1.2"/><circle cx="64" cy="81" r="1.2"/>
    <circle cx="72" cy="81" r="1.2"/><circle cx="110" cy="81" r="1.2"/><circle cx="118" cy="81" r="1.2"/>
    <circle cx="126" cy="81" r="1.2"/><circle cx="134" cy="81" r="1.2"/>
  </g>
  <path d="M14 95c24-2.5 48 2.5 72 0s48 2.5 76 0M28 101c22-2 46 2 68 0s38 2 54 0" stroke-width="0.9" opacity="0.62"/>
</g>
</svg>`

export const BUILTIN_DECORATIONS: Readonly<Record<BuiltinDecorationId, BuiltinDecorationPlate>> = {
  'decor.compass-rose.classical': {
    id: 'decor.compass-rose.classical',
    kind: 'compass-rose',
    label: 'Classical 16-point compass rose',
    width: 160,
    height: 160,
    svg: COMPASS_ROSE_SVG,
  },
  'decor.period-ship.classical-oared': {
    id: 'decor.period-ship.classical-oared',
    kind: 'period-ship',
    label: 'Ancient oared trireme',
    width: 180,
    height: 120,
    svg: CLASSICAL_OARED_SVG,
  },
  'decor.period-ship.viking-longship': {
    id: 'decor.period-ship.viking-longship',
    kind: 'period-ship',
    label: 'Early medieval longship',
    width: 180,
    height: 120,
    svg: VIKING_LONGSHIP_SVG,
  },
  'decor.period-ship.medieval-cog': {
    id: 'decor.period-ship.medieval-cog',
    kind: 'period-ship',
    label: 'Medieval cog',
    width: 180,
    height: 120,
    svg: MEDIEVAL_COG_SVG,
  },
  'decor.period-ship.medieval-dhow': {
    id: 'decor.period-ship.medieval-dhow',
    kind: 'period-ship',
    label: 'Lateen dhow',
    width: 180,
    height: 120,
    svg: MEDIEVAL_DHOW_SVG,
  },
  'decor.period-ship.medieval-junk': {
    id: 'decor.period-ship.medieval-junk',
    kind: 'period-ship',
    label: 'East Asian battened-sail junk',
    width: 180,
    height: 120,
    svg: MEDIEVAL_JUNK_SVG,
  },
  'decor.period-ship.early-modern-galleon': {
    id: 'decor.period-ship.early-modern-galleon',
    kind: 'period-ship',
    label: 'Early modern carrack / galleon',
    width: 180,
    height: 120,
    svg: EARLY_MODERN_GALLEON_SVG,
  },
  'decor.period-ship.industrial-steamship': {
    id: 'decor.period-ship.industrial-steamship',
    kind: 'period-ship',
    label: 'Industrial steamship',
    width: 180,
    height: 120,
    svg: INDUSTRIAL_STEAMSHIP_SVG,
  },
}

export const BUILTIN_DECORATION_IDS: readonly BuiltinDecorationId[] = Object.keys(BUILTIN_DECORATIONS) as BuiltinDecorationId[]

export function isBuiltinDecorationId(id: string): id is BuiltinDecorationId {
  return Object.prototype.hasOwnProperty.call(BUILTIN_DECORATIONS, id)
}

/**
 * Returns the standalone recolored inline SVG for a built-in decal plate, matching the active
 * basemap's ink RGB cleanly without white-paper fringe artifacts.
 */
export function renderBuiltinDecorationSvg(
  id: string,
  inkRgb: RgbTuple,
): string | null {
  if (!isBuiltinDecorationId(id)) return null
  const plate = BUILTIN_DECORATIONS[id]
  const color = `rgb(${clampByte(inkRgb[0])},${clampByte(inkRgb[1])},${clampByte(inkRgb[2])})`
  return plate.svg.replaceAll('currentColor', color)
}

export function builtinDecorationSvgDataUrl(
  id: string,
  inkRgb: RgbTuple,
): string | null {
  const svg = renderBuiltinDecorationSvg(id, inkRgb)
  if (!svg) return null
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * Rasterizes a built-in monochrome SVG decal plate at 2× HiDPI onto a transparent canvas tinted
 * cleanly to `inkRgb`, returning `{ width, height, data, pixelRatio }` for `map.addImage`.
 * Returns `null` when running in a headless environment without DOM `document` / `Image`.
 */
export async function renderBuiltinDecorationImage(
  id: string,
  inkRgb: RgbTuple,
  options: { pixelRatio?: number } = {},
): Promise<CraftDecorationImage | null> {
  if (!isBuiltinDecorationId(id)) return null
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null
  const plate = BUILTIN_DECORATIONS[id]
  const dataUrl = builtinDecorationSvgDataUrl(id, inkRgb)
  if (!dataUrl) return null

  const pixelRatio = Math.max(1, Math.min(3, options.pixelRatio ?? 2))
  const width = Math.round(plate.width * pixelRatio)
  const height = Math.round(plate.height * pixelRatio)

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.decoding = 'async'
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error(`Could not rasterize built-in decoration "${id}".`))
    element.src = dataUrl
  })

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.clearRect(0, 0, width, height)
  context.drawImage(img, 0, 0, width, height)
  const imageData = context.getImageData(0, 0, width, height)
  const [r, g, b] = [clampByte(inkRgb[0]), clampByte(inkRgb[1]), clampByte(inkRgb[2])]
  const pixels = imageData.data
  // Snap RGB channels to the exact ink so anti-aliased edge alpha never carries dark/white fringe.
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] > 0) {
      pixels[i] = r
      pixels[i + 1] = g
      pixels[i + 2] = b
    }
  }
  return { width, height, data: pixels, pixelRatio }
}

// ---- Reviewed Temporal & Regional Rules for Built-in Offline Decals ----------------------
// Grounded strictly in reviewed-sources/settlement-art/settlement-art-review.json (lines 760-926):
// zero anachronisms (no European galleons in the Americas before 1492, no steamships before 1830,
// no Viking longships outside northern Atlantic/European seas, regional dhows & junks preserved).

export const BUILTIN_DECORATION_RULES: readonly MapDecorationRule[] = [
  {
    id: 'builtin-compass-rose-classical',
    flourishKind: 'compass-rose',
    assetKey: 'decor.compass-rose.classical',
    startYear: -3000,
    endYear: 9999,
    longitudeRanges: [[-180, 180]],
    latitudeRange: [-65, 76],
    priority: 100,
    scale: 1,
  },
  {
    id: 'builtin-ship-classical-oared',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.classical-oared',
    startYear: -3000,
    endYear: 500,
    longitudeRanges: [[-20, 60]],
    latitudeRange: [12, 60],
    priority: 10,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-viking-longship',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.viking-longship',
    startYear: 500,
    endYear: 1100,
    longitudeRanges: [[-65, 45]],
    latitudeRange: [44, 76],
    priority: 10,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-medieval-junk',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.medieval-junk',
    startYear: 500,
    endYear: 1829,
    longitudeRanges: [[95, 165]],
    latitudeRange: [-15, 55],
    priority: 10,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-mediterranean-lateen',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.medieval-dhow',
    startYear: 501,
    endYear: 1449,
    longitudeRanges: [[-6, 42]],
    latitudeRange: [30, 45],
    priority: 12,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-indian-ocean-dhow',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.medieval-dhow',
    startYear: 500,
    endYear: 1829,
    longitudeRanges: [[32, 95]],
    latitudeRange: [-40, 32],
    priority: 15,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-medieval-cog',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.medieval-cog',
    startYear: 1100,
    endYear: 1449,
    longitudeRanges: [[-30, 45]],
    latitudeRange: [30, 75],
    priority: 20,
    scale: 1.25,
  },
  {
    id: 'builtin-ship-early-modern-old-world-galleon',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.early-modern-galleon',
    startYear: 1450,
    endYear: 1829,
    longitudeRanges: [[-35, 120]],
    latitudeRange: [-60, 75],
    priority: 25,
    scale: 1.3,
  },
  {
    id: 'builtin-ship-early-modern-americas-pacific-galleon',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.early-modern-galleon',
    startYear: 1492,
    endYear: 1829,
    longitudeRanges: [[-180, -35], [120, 180]],
    latitudeRange: [-60, 75],
    priority: 25,
    scale: 1.3,
  },
  {
    id: 'builtin-ship-industrial-steamship',
    flourishKind: 'period-ship',
    assetKey: 'decor.period-ship.industrial-steamship',
    startYear: 1830,
    endYear: 9999,
    longitudeRanges: [[-180, 180]],
    latitudeRange: [-65, 75],
    priority: 30,
    scale: 1.3,
  },
]

// ---- Deterministic Deep-Ocean Seed Grid (~170 Open-Water Coordinates) --------------------

export type OceanDecorRegion =
  | 'north-atlantic'
  | 'norwegian-sea'
  | 'north-sea'
  | 'baltic-sea'
  | 'bay-of-biscay'
  | 'mediterranean'
  | 'black-sea'
  | 'red-sea'
  | 'arabian-sea'
  | 'bay-of-bengal'
  | 'indian-ocean'
  | 'south-china-sea'
  | 'east-china-sea'
  | 'pacific'
  | 'south-atlantic'
  | 'caribbean-gulf'

export interface OceanDecorCandidate {
  readonly id: string
  readonly longitude: number
  readonly latitude: number
  readonly region: OceanDecorRegion
  readonly minZoom: number
  readonly rank: number
}

// Compact [lon, lat, region, minZoom] table compiled into deterministic OceanDecorCandidate rows.
const RAW_OCEAN_SEEDS: readonly (readonly [number, number, OceanDecorRegion, number])[] = [
  // North Atlantic (24)
  [-36, 46, 'north-atlantic', 0], [-32, 34, 'north-atlantic', 0], [-46, 36, 'north-atlantic', 0],
  [-42, 24, 'north-atlantic', 0], [-28, 22, 'north-atlantic', 0], [-20, 48, 'north-atlantic', 1],
  [-22, 55, 'north-atlantic', 1], [-38, 56, 'north-atlantic', 1], [-54, 42, 'north-atlantic', 1],
  [-60, 34, 'north-atlantic', 1], [-50, 28, 'north-atlantic', 1], [-24, 36, 'north-atlantic', 1],
  [-19, 31, 'north-atlantic', 2], [-15, 52, 'north-atlantic', 2], [-28, 49, 'north-atlantic', 1],
  [-48, 52, 'north-atlantic', 1], [-34, 61, 'north-atlantic', 2], [-26, 59, 'north-atlantic', 2],
  [-30, 14, 'north-atlantic', 1], [-48, 16, 'north-atlantic', 1], [-36, 9, 'north-atlantic', 1],
  [-26, 6, 'north-atlantic', 1], [-40, 3, 'north-atlantic', 1], [-18, 41, 'north-atlantic', 2],
  // Norwegian Sea (10)
  [2, 65, 'norwegian-sea', 2], [6, 69, 'norwegian-sea', 2], [-3, 66, 'norwegian-sea', 2],
  [0, 72, 'norwegian-sea', 2], [10, 73, 'norwegian-sea', 3], [-5, 69, 'norwegian-sea', 2],
  [3, 62.5, 'norwegian-sea', 3], [12, 75, 'norwegian-sea', 3], [-2, 75, 'norwegian-sea', 3],
  [18, 72.5, 'norwegian-sea', 3],
  // North Sea (6)
  [3, 56, 'north-sea', 3], [1.5, 58.5, 'north-sea', 3], [4.5, 54.2, 'north-sea', 4],
  [2.8, 53.3, 'north-sea', 4], [3.2, 59.8, 'north-sea', 4], [5.2, 56.8, 'north-sea', 4],
  // Baltic Sea (4)
  [19.5, 56.5, 'baltic-sea', 4], [17.2, 55.2, 'baltic-sea', 5],
  [20.0, 58.5, 'baltic-sea', 4], [19.4, 61.5, 'baltic-sea', 5],
  // Bay of Biscay & Western Iberian Approaches (5)
  [-5.5, 45.8, 'bay-of-biscay', 3], [-3.8, 44.8, 'bay-of-biscay', 4],
  [-7.5, 46.8, 'bay-of-biscay', 3], [-10.5, 44.5, 'bay-of-biscay', 2],
  [-11.5, 40.5, 'bay-of-biscay', 2],
  // Mediterranean (15)
  [4.5, 38.8, 'mediterranean', 2], [17.8, 36.2, 'mediterranean', 2], [29.5, 33.8, 'mediterranean', 2],
  [1.2, 38.0, 'mediterranean', 3], [6.2, 41.0, 'mediterranean', 3], [4.2, 41.2, 'mediterranean', 4],
  [-1.5, 36.4, 'mediterranean', 4], [11.8, 40.2, 'mediterranean', 4], [13.2, 39.4, 'mediterranean', 4],
  [18.8, 34.2, 'mediterranean', 3], [14.5, 34.2, 'mediterranean', 3], [16.8, 38.2, 'mediterranean', 4],
  [26.5, 33.4, 'mediterranean', 3], [32.8, 33.2, 'mediterranean', 4], [22.2, 34.0, 'mediterranean', 3],
  // Black Sea (4)
  [31.5, 43.2, 'black-sea', 4], [34.8, 43.0, 'black-sea', 4],
  [38.0, 42.6, 'black-sea', 4], [30.5, 44.5, 'black-sea', 5],
  // Red Sea & Gulf of Aden (4)
  [36.8, 24.5, 'red-sea', 4], [38.5, 20.5, 'red-sea', 4],
  [40.2, 17.0, 'red-sea', 5], [48.0, 12.8, 'red-sea', 4],
  // Arabian Sea (12)
  [62, 18, 'arabian-sea', 1], [65, 13, 'arabian-sea', 1], [58, 14, 'arabian-sea', 1],
  [68, 18, 'arabian-sea', 2], [60, 21, 'arabian-sea', 2], [54, 11, 'arabian-sea', 2],
  [64, 8, 'arabian-sea', 1], [69, 12, 'arabian-sea', 2], [57, 7, 'arabian-sea', 1],
  [66, 22, 'arabian-sea', 3], [55, 16, 'arabian-sea', 2], [62, 10, 'arabian-sea', 2],
  // Bay of Bengal (9)
  [87, 15, 'bay-of-bengal', 1], [89, 18, 'bay-of-bengal', 2], [85, 11, 'bay-of-bengal', 2],
  [88, 9, 'bay-of-bengal', 2], [90, 14, 'bay-of-bengal', 2], [84, 15, 'bay-of-bengal', 3],
  [91, 17, 'bay-of-bengal', 3], [86, 6, 'bay-of-bengal', 2], [90, 6, 'bay-of-bengal', 2],
  // Indian Ocean (16)
  [76, -8, 'indian-ocean', 0], [64, -14, 'indian-ocean', 0], [84, -12, 'indian-ocean', 0],
  [92, -16, 'indian-ocean', 0], [72, -24, 'indian-ocean', 0], [88, -26, 'indian-ocean', 0],
  [102, -22, 'indian-ocean', 1], [58, -26, 'indian-ocean', 1], [76, -34, 'indian-ocean', 1],
  [96, -34, 'indian-ocean', 1], [62, -40, 'indian-ocean', 1], [84, -42, 'indian-ocean', 1],
  [42, -18, 'indian-ocean', 3], [50, -34, 'indian-ocean', 1], [106, -32, 'indian-ocean', 1],
  [68, -4, 'indian-ocean', 1],
  // South China Sea (8)
  [114, 15, 'south-china-sea', 2], [111.5, 13.5, 'south-china-sea', 3],
  [115.5, 18.5, 'south-china-sea', 3], [111, 8.5, 'south-china-sea', 3],
  [113.5, 12, 'south-china-sea', 3], [107.5, 5.5, 'south-china-sea', 3],
  [116, 14.5, 'south-china-sea', 3], [110, 11, 'south-china-sea', 4],
  // East China Sea, Yellow Sea, Sea of Japan & Philippine Sea (9)
  [125, 29, 'east-china-sea', 3], [123.5, 27, 'east-china-sea', 4],
  [126, 31.5, 'east-china-sea', 3], [124, 34.5, 'east-china-sea', 4],
  [134, 38.5, 'east-china-sea', 3], [136.5, 41.2, 'east-china-sea', 3],
  [131.5, 36.5, 'east-china-sea', 4], [130, 26, 'east-china-sea', 2],
  [135, 22, 'east-china-sea', 1],
  // Pacific Ocean (24)
  [146, 30, 'pacific', 0], [156, 38, 'pacific', 0], [170, 34, 'pacific', 0],
  [152, 18, 'pacific', 0], [166, 22, 'pacific', 0], [-174, 38, 'pacific', 0],
  [-158, 42, 'pacific', 0], [-142, 36, 'pacific', 0], [-132, 26, 'pacific', 0],
  [-144, 16, 'pacific', 0], [-124, 16, 'pacific', 0], [-114, 8, 'pacific', 1],
  [-136, 46, 'pacific', 1], [-152, 50, 'pacific', 1], [-168, -6, 'pacific', 0],
  [-148, -10, 'pacific', 0], [-126, -12, 'pacific', 0], [-104, -14, 'pacific', 0],
  [-92, -26, 'pacific', 0], [-118, -30, 'pacific', 0], [-146, -32, 'pacific', 0],
  [-168, -36, 'pacific', 1], [162, -28, 'pacific', 1], [156, -38, 'pacific', 2],
  // South Atlantic (14)
  [-26, -8, 'south-atlantic', 0], [-14, -12, 'south-atlantic', 0], [-2, -16, 'south-atlantic', 0],
  [-22, -20, 'south-atlantic', 0], [-8, -24, 'south-atlantic', 0], [4, -22, 'south-atlantic', 1],
  [-32, -28, 'south-atlantic', 0], [-16, -32, 'south-atlantic', 0], [2, -32, 'south-atlantic', 1],
  [-42, -36, 'south-atlantic', 1], [-26, -42, 'south-atlantic', 1], [-8, -42, 'south-atlantic', 1],
  [10, -40, 'south-atlantic', 1], [-48, -44, 'south-atlantic', 1],
  // Caribbean & Gulf of Mexico (7)
  [-90, 25, 'caribbean-gulf', 2], [-87, 23.5, 'caribbean-gulf', 3],
  [-93.5, 24, 'caribbean-gulf', 3], [-76, 15.5, 'caribbean-gulf', 2],
  [-70, 15, 'caribbean-gulf', 3], [-66, 15.5, 'caribbean-gulf', 3],
  [-81, 17, 'caribbean-gulf', 3],
]

export const BUILTIN_OCEAN_DECOR_CANDIDATES: readonly OceanDecorCandidate[] = RAW_OCEAN_SEEDS.map(
  ([longitude, latitude, region, minZoom], index) => ({
    id: `ocean-seed:${region}:${index + 1}`,
    longitude,
    latitude,
    region,
    minZoom,
    // Prefer broader open-ocean points first, then regional seas, deterministically.
    rank: minZoom * 100 + index + 1,
  }),
)
