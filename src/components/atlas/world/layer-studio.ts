// The layer studio's model (design/09-layer-studio.png, 09b, 11): whole-map presets,
// per-layer blend recipes, Map Studio tab navigation, and the honest deep-time predicates.
// Everything here is pure data and math — the studio pane and the map read it, the library
// persists it.
//
// Blend note: MapLibre layers cannot GPU-composite against each other, so each blend
// mode is a documented paint recipe — a deterministic color transform that produces a
// visibly distinct look: `tint` is the plain translucent fill, `multiply` darkens the
// fill toward the ground as a heavier ink, `soft-light` flattens it into a pale wash.
//
// Kept dependency-free on purpose: tests/layer-studio.test.mjs and tests/map-studio.test.mjs
// import this module directly under Node's type stripping, so only erasable TypeScript syntax
// may appear.

import type { SemanticLayerSlotId, SurfaceManifest, SurfaceStudioTabId } from '../../../domain/surface-manifest'
import type { WorldLayerId } from '../../../domain/world-atlas'

export type LayerBlendMode = 'tint' | 'multiply' | 'soft-light'

export const LAYER_BLEND_MODES: readonly { id: LayerBlendMode; label: string }[] = [
  { id: 'tint', label: 'Tint' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'soft-light', label: 'Soft light' },
]

// ---- Map Studio tabs & keyboard navigation ----------------------------------------------

export type MapStudioTabId = SurfaceStudioTabId

export interface MapStudioTabDescriptor {
  id: MapStudioTabId
  label: string
}

export const MAP_STUDIO_TABS: readonly MapStudioTabDescriptor[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'base-relief', label: 'Base & relief' },
  { id: 'mix-compare', label: 'Mix & compare' },
  { id: 'sources-offline', label: 'Sources & offline' },
]

// Implements ARIA tablist keyboard navigation (ArrowLeft, ArrowRight, Home, End) with
// wrap-around so keyboard readers move across the four Map Studio tabs smoothly.
export function nextStudioTabId(
  currentId: MapStudioTabId,
  key: string,
  tabs: readonly MapStudioTabDescriptor[] = MAP_STUDIO_TABS,
): MapStudioTabId | null {
  if (tabs.length === 0) return null
  const currentIndex = tabs.findIndex((tab) => tab.id === currentId)
  if (currentIndex === -1) return null
  if (key === 'ArrowRight') return tabs[(currentIndex + 1) % tabs.length].id
  if (key === 'ArrowLeft') return tabs[(currentIndex - 1 + tabs.length) % tabs.length].id
  if (key === 'Home') return tabs[0].id
  if (key === 'End') return tabs[tabs.length - 1].id
  return null
}

// ---- Whole-map state & presets ----------------------------------------------------------

// One whole-map state: what a preset captures and what "Save preset" stores.
export interface LayerStudioState {
  visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>
  strengths: Readonly<Partial<Record<WorldLayerId, number>>>
  blends: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>>
  contextEnabled: boolean
  terrainOn: boolean
  satelliteOn: boolean
  terrainStrength?: number
  terrainExaggeration?: number
}

export interface LayerPreset {
  id: string
  label: string
  builtIn: boolean
  /** Optional semantic slots that must exist on the active surface for this preset to apply. */
  requiredSlots?: readonly SemanticLayerSlotId[]
  state: LayerStudioState
}

// The first view of the map: realms and borders, cities, and places. Archaeological finds
// (whose coverage is uneven, strongest in Europe) wait one checkbox away, and land-use
// overlays stay off by default. The atlas lays these choices beneath whatever the reader
// has saved, so an explicit choice always wins and an untouched layer follows this default.
export const DEFAULT_WORLD_LAYER_CHOICES: Readonly<Partial<Record<WorldLayerId, boolean>>> = {
  territories: true,
  landuse: false,
  settlements: true,
  landmarks: true,
  activity: false,
}

// Fresh-install blend defaults: realms multiply into the parchment ground like hand-colored
// ink while the remaining layers stay plain tints. Saved per-layer blends always win.
export const DEFAULT_WORLD_LAYER_BLENDS: Readonly<Partial<Record<WorldLayerId, LayerBlendMode>>> = {
  territories: 'multiply',
  landuse: 'tint',
  settlements: 'tint',
  activity: 'tint',
  landmarks: 'tint',
}

// The Parchment preset defaults ARE the fresh-install defaults: realms (50% multiply),
// cities and places on at full ink, hillshade at 62% with 1.36x relief, book places off,
// land-use overlays off, and nothing modern riding along. The strengths of layers that
// start off are kept so turning one on looks the way it always has.
export const CALM_ATLAS_STATE: LayerStudioState = {
  visibility: { territories: true, landuse: false, settlements: true, landmarks: true, activity: false },
  strengths: { territories: 0.5, landuse: 0.15, settlements: 1, activity: 0.45, landmarks: 1, biomes: 0.5, periodlanduse: 0.55 },
  blends: { territories: 'multiply', landuse: 'tint', settlements: 'tint', activity: 'tint', landmarks: 'tint' },
  contextEnabled: false,
  // Terrain relief starts on (the Parchment ground's own default); no satellite.
  terrainOn: true,
  satelliteOn: false,
  terrainStrength: 0.62,
  terrainExaggeration: 1.36,
}

// The land-use and environment layers default off. This module stays free of
// value imports so Node's type stripping can load it directly in tests; the
// list is asserted in-sync with map-key's canonical copy by the test suite.
const DEFAULT_OFF_LAYER_IDS: readonly WorldLayerId[] = ['landuse', 'biomes', 'periodlanduse']

function layerVisibleIn(visibility: Readonly<Partial<Record<WorldLayerId, boolean>>>, layer: WorldLayerId): boolean {
  return visibility[layer] ?? !DEFAULT_OFF_LAYER_IDS.includes(layer)
}

export const BUILT_IN_PRESETS: readonly LayerPreset[] = [
  {
    id: 'calm-atlas',
    label: 'Parchment',
    builtIn: true,
    state: CALM_ATLAS_STATE,
  },
  {
    id: 'scholarly',
    label: 'Scholarly',
    builtIn: true,
    requiredSlots: ['polities', 'traces'],
    state: {
      visibility: { landuse: false, territories: true, settlements: true, activity: true, landmarks: true },
      strengths: { territories: 0.55, landuse: 0.2, settlements: 1, activity: 0.85, landmarks: 1, biomes: 0.5, periodlanduse: 0.55 },
      blends: { territories: 'multiply', landuse: 'tint', settlements: 'tint', activity: 'tint', landmarks: 'tint' },
      contextEnabled: false,
      terrainOn: true,
      satelliteOn: false,
      terrainStrength: 0.55,
      terrainExaggeration: 1.25,
    },
  },
  {
    id: 'clean',
    label: 'Clean',
    builtIn: true,
    state: {
      visibility: { landuse: false, territories: true, settlements: true, activity: false, landmarks: true },
      strengths: { territories: 0.35, landuse: 0.15, settlements: 1, activity: 0.45, landmarks: 1, biomes: 0.5, periodlanduse: 0.55 },
      blends: { territories: 'soft-light', landuse: 'tint', settlements: 'tint', activity: 'tint', landmarks: 'tint' },
      contextEnabled: false,
      terrainOn: false,
      satelliteOn: false,
    },
  },
  {
    id: 'terrain',
    label: 'Terrain',
    builtIn: true,
    requiredSlots: ['relief'],
    state: {
      visibility: { landuse: false, territories: true, settlements: true, activity: false, landmarks: true },
      strengths: { territories: 0.3, landuse: 0.15, settlements: 1, activity: 0.45, landmarks: 1, biomes: 0.5, periodlanduse: 0.55 },
      blends: { territories: 'soft-light', landuse: 'tint', settlements: 'tint', activity: 'tint', landmarks: 'tint' },
      contextEnabled: false,
      terrainOn: true,
      satelliteOn: false,
      terrainStrength: 0.9,
      terrainExaggeration: 1.8,
    },
  },
]

export const DEFAULT_STUDIO_PRESET: LayerPreset = BUILT_IN_PRESETS[0]

// Omits built-in presets that depend on semantic slots absent from the active surface
// (for example, omitting Terrain on a flat deck plan or Scholarly on a surface without traces).
export function filterPresetsForSurface(
  presets: readonly LayerPreset[],
  manifest: SurfaceManifest,
): readonly LayerPreset[] {
  return presets.filter((preset) => {
    if (!preset.requiredSlots || preset.requiredSlots.length === 0) return true
    return preset.requiredSlots.every((slotId) => Boolean(manifest.slots[slotId]))
  })
}

const WORLD_LAYER_IDS: readonly WorldLayerId[] = ['landuse', 'territories', 'settlements', 'activity', 'landmarks', 'biomes', 'periodlanduse']

function strengthOf(state: LayerStudioState, layer: WorldLayerId): number {
  const value = state.strengths[layer]
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100
  // Absent strengths fall back to the same per-layer default on both sides of a
  // comparison, so an untouched optional layer never breaks preset matching.
  return CALM_ATLAS_STATE.strengths[layer] ?? 1
}

function terrainStrengthOf(state: LayerStudioState): number {
  const value = state.terrainStrength
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100
  return CALM_ATLAS_STATE.terrainStrength ?? 0.62
}

function terrainExaggerationOf(state: LayerStudioState): number {
  const value = state.terrainExaggeration
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100
  return CALM_ATLAS_STATE.terrainExaggeration ?? 1.36
}

export function normalizedBlend(value: unknown): LayerBlendMode {
  return value === 'multiply' || value === 'soft-light' ? value : 'tint'
}

// Exact-state chip matching: a nudged slider honestly deactivates the preset chip.
export function presetMatchesState(preset: LayerPreset, state: LayerStudioState): boolean {
  for (const layer of WORLD_LAYER_IDS) {
    if (layerVisibleIn(preset.state.visibility, layer) !== layerVisibleIn(state.visibility, layer)) return false
    if (Math.abs(strengthOf(preset.state, layer) - strengthOf(state, layer)) > 0.005) return false
    if (normalizedBlend(preset.state.blends[layer]) !== normalizedBlend(state.blends[layer])) return false
  }
  if (preset.state.contextEnabled !== state.contextEnabled
    || preset.state.terrainOn !== state.terrainOn
    || preset.state.satelliteOn !== state.satelliteOn) {
    return false
  }
  if (preset.state.terrainOn) {
    if (Math.abs(terrainStrengthOf(preset.state) - terrainStrengthOf(state)) > 0.005) return false
    if (Math.abs(terrainExaggerationOf(preset.state) - terrainExaggerationOf(state)) > 0.005) return false
  }
  return true
}

export function isDefaultStudioState(state: LayerStudioState): boolean {
  return presetMatchesState(DEFAULT_STUDIO_PRESET, state)
}

// ---- blend color math ---------------------------------------------------------------

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function rgbToHex(rgb: readonly [number, number, number]): string {
  return `#${rgb.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`
}

// The per-mode recipe against the basemap's ground tone. Identity for tint; a real
// channel-wise multiply toward the ground for multiply; a desaturating lift toward
// the ground for soft-light. Invalid colors pass through untouched — never a crash
// in a paint path.
export function blendLayerColor(hex: string, mode: LayerBlendMode, groundHex: string): string {
  if (mode === 'tint') return hex
  const color = hexToRgb(hex)
  const ground = hexToRgb(groundHex)
  if (!color || !ground) return hex
  if (mode === 'multiply') {
    return rgbToHex([
      (color[0] * ground[0]) / 255,
      (color[1] * ground[1]) / 255,
      (color[2] * ground[2]) / 255,
    ])
  }
  // soft-light: pull the color toward the ground and toward its own luma — a pale wash.
  const luma = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]
  return rgbToHex([
    color[0] + (ground[0] - color[0]) * 0.35 + (luma - color[0]) * 0.25,
    color[1] + (ground[1] - color[1]) * 0.35 + (luma - color[1]) * 0.25,
    color[2] + (ground[2] - color[2]) * 0.35 + (luma - color[2]) * 0.25,
  ])
}

// The blend's opacity companion: multiply reads best slightly heavier, soft-light
// slightly lighter; tint leaves the strength alone.
export function blendOpacityFactor(mode: LayerBlendMode): number {
  if (mode === 'multiply') return 1.15
  if (mode === 'soft-light') return 0.85
  return 1
}

export function blendedOpacity(baseOpacity: number, mode: LayerBlendMode): number {
  return clamp01(baseOpacity * blendOpacityFactor(mode))
}

// ---- honest deep time ---------------------------------------------------------------

// Today's admin-0 line is a present-day reference, not history. It is on in the
// present-day view and after the last mapped realm year (when the realms layer
// itself becomes today's countries). In every earlier year it appears only when
// the reader asks via "Today's borders, for reference".
export function modernBordersAllowed(
  year: number,
  lastMappedYear: number | null,
  todayReferenceOn: boolean,
  presentYear: number,
): boolean {
  if (todayReferenceOn) return true
  if (Number.isFinite(presentYear) && year >= presentYear) return true
  if (lastMappedYear !== null && year > lastMappedYear) return true
  return false
}

// Whether the deep-time reference toggle should be offered at all.
export function inDeepTime(year: number, earliestMappedYear: number | null): boolean {
  return earliestMappedYear !== null && year < earliestMappedYear
}
