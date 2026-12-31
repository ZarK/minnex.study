// Wash vs ink for world-map layers. The strength slider multiplies wash (fills, outlines,
// heat, glyph art, landmark dots). Labels of a visible layer stay at full ink until the
// strength crosses the off-floor, where they fade as a step rather than a multiply.
//
// Kept dependency-free so tests can import this module under Node's type stripping.

import { blendedOpacity, type LayerBlendMode } from './layer-studio'
import { IN_REALM_TRACE_AREA_OPACITY, TRACE_AREA_OPACITY } from './trace-areas'
import type { WorldLayerId } from '../../../domain/world-atlas'

export type OpacityProperty =
  | 'fill-opacity'
  | 'line-opacity'
  | 'text-opacity'
  | 'heatmap-opacity'
  | 'circle-opacity'
  | 'circle-stroke-opacity'
  | 'icon-opacity'

export interface OpacityBinding {
  layerId: string
  property: OpacityProperty
  base: number | unknown[]
  // Ink bindings ignore wash multiply and the blend opacity companion.
  ink?: boolean
}

// Strengths at or below this read as "off": labels step away with the wash.
export const LABEL_INK_FLOOR = 0.05

export function labelInkOpacity(strength: number): number {
  const safe = Number.isFinite(strength) ? strength : 1
  return safe > LABEL_INK_FLOOR ? 1 : 0
}

export function isLayerWashLabelHidden(strength: number): boolean {
  return labelInkOpacity(strength) === 0
}

export function formatStrengthPercent(strength: number): string {
  const safe = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1
  return `${Math.round(safe * 100)}%`
}

// A zoom curve cannot be wrapped in arithmetic — the style spec requires ["zoom"] to
// feed a TOP-LEVEL interpolate/step, so ['*', zoomCurve, m] is rejected and the paint
// silently keeps its base. A zoom-based curve therefore scales its output stops in
// place; every other base multiplies as before.
export function isZoomCurve(base: unknown[]): boolean {
  return base[0] === 'interpolate' && Array.isArray(base[2]) && base[2].length === 1 && base[2][0] === 'zoom'
}

export function opacityPaint(base: number | unknown[], multiplier: number): number | unknown[] {
  const safe = Math.min(1, Math.max(0, Number.isFinite(multiplier) ? multiplier : 1))
  if (typeof base === 'number') return base * safe
  if (isZoomCurve(base)) {
    // ['interpolate', ['linear'], ['zoom'], in1, out1, in2, out2, ...] — outputs sit at
    // every second slot from index 4.
    return base.map((entry, index) => (index >= 3 && (index - 3) % 2 === 1 && typeof entry === 'number' ? entry * safe : entry))
  }
  return ['*', base, safe]
}

export function bindingOpacity(
  binding: OpacityBinding,
  strength: number,
  blend: LayerBlendMode = 'tint',
): number | unknown[] {
  const multiplier = binding.ink ? labelInkOpacity(strength) : blendedOpacity(strength, blend)
  return opacityPaint(binding.base, multiplier)
}

// Original paint values live here so slider updates always multiply the source value.
// Human-landscape fills used to top out at 0.3, so a 100% strength slider still
// looked washed out. These values are twice that, so today's 100% is what 50%
// used to look like and the slider still has headroom.
export const WORLD_LAYER_OPACITY_BINDINGS: Readonly<Record<WorldLayerId, readonly OpacityBinding[]>> = {
  landuse: [
    { layerId: 'landuse-fill', property: 'fill-opacity', base: ['interpolate', ['linear'], ['coalesce', ['get', 'dominantRank'], 0], 0, 0.07, 1, 0.24, 2, 0.42, 3, 0.6] },
    { layerId: 'landuse-outline', property: 'line-opacity', base: 1 },
  ],
  territories: [
    { layerId: 'territories-fill', property: 'fill-opacity', base: ['interpolate', ['linear'], ['zoom'], 1, 0.72, 6, 0.55] },
    { layerId: 'territories-outline', property: 'line-opacity', base: 1 },
    { layerId: 'territory-labels', property: 'text-opacity', base: 1, ink: true },
  ],
  settlements: [
    { layerId: 'settlements-hover', property: 'circle-opacity', base: ['case', ['boolean', ['feature-state', 'hover'], false], 0.1, 0] },
    { layerId: 'settlements-globe-marks', property: 'icon-opacity', base: 1 },
    { layerId: 'settlements-globe-marks', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'settlements-points', property: 'circle-opacity', base: 1 },
    { layerId: 'settlements-points', property: 'circle-stroke-opacity', base: 1 },
    { layerId: 'settlements-capital-dots', property: 'circle-opacity', base: 1 },
    { layerId: 'settlements-marks', property: 'icon-opacity', base: 1 },
    { layerId: 'settlements-marks', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'settlements-hover-mark', property: 'circle-opacity', base: ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0] },
    { layerId: 'settlements-hover-mark', property: 'circle-stroke-opacity', base: ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0] },
    { layerId: 'settlements-labels', property: 'text-opacity', base: 1, ink: true },
  ],
  activity: [
    // The dotted areas of traces from digs (trace-areas.ts).
    { layerId: 'activity-points', property: 'icon-opacity', base: TRACE_AREA_OPACITY },
    { layerId: 'activity-points-in-realms', property: 'icon-opacity', base: IN_REALM_TRACE_AREA_OPACITY },
  ],
  landmarks: [
    { layerId: 'landmarks-points', property: 'icon-opacity', base: 1 },
    { layerId: 'landmarks-points', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'landmarks-points-minor', property: 'icon-opacity', base: 1 },
    { layerId: 'landmarks-points-minor', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'gazetteer-points', property: 'icon-opacity', base: 1 },
    { layerId: 'gazetteer-points', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'gazetteer-area-labels', property: 'text-opacity', base: 1, ink: true },
    { layerId: 'gazetteer-areas-fill', property: 'fill-opacity', base: 1 },
    { layerId: 'gazetteer-areas-line', property: 'line-opacity', base: 1 },
  ],
  biomes: [
    { layerId: 'biomes-fill', property: 'fill-opacity', base: ['interpolate', ['linear'], ['zoom'], 1, 0.16, 6, 0.24] },
  ],
  periodlanduse: [
    { layerId: 'periodlanduse-fill', property: 'fill-opacity', base: ['interpolate', ['linear'], ['zoom'], 1, 0.3, 6, 0.38] },
  ],
}
