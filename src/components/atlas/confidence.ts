// Shared confidence-level styling for the atlas + timeline workspace (spec 10: confidence must
// never be color-only). Every consumer (map markers, timeline bars, list rows, the inspector's
// meter, the structured table) pairs a color with a distinct, named border/dash pattern and a
// text label, so removing color entirely still leaves the distinction legible. `rank` orders the
// five levels for the inspector's 5-dot meter only -- it carries no other domain meaning, and in
// particular does not imply "disputed" is simply "less certain than low": a disputed claim is
// actively contested, not merely weakly evidenced.

import type { ConfidenceLevel } from '../../domain/atlas'

export interface ConfidenceStyle {
  badgeTone: 'error' | 'information' | 'neutral' | 'success' | 'warning'
  barColor: string // hex, for canvas drawing and inline chart fills
  dot: string // small status-dot background class
  label: string
  markerFill: string // background tint class for map/list markers
  markerRing: string // border color + width + dash-pattern classes for map/list markers
  markerStroke: { lineWidth: number; dash: readonly number[] } // canvas equivalent of markerRing
  rank: 1 | 2 | 3 | 4 | 5
}

export const CONFIDENCE_STYLES: Readonly<Record<ConfidenceLevel, ConfidenceStyle>> = {
  // Each level pairs its color with a DISTINCT width+style border so the five are legible without
  // color (spec 10): high=thick solid, medium=thin solid, low=thick dashed, disputed=thick dotted,
  // literary=thin dotted. `markerStroke` mirrors this for canvas markers (setLineDash + lineWidth).
  high: {
    badgeTone: 'success',
    barColor: 'var(--study-success)',
    dot: 'bg-study-success',
    label: 'Well placed',
    markerFill: 'bg-study-success/15',
    markerRing: 'border-2 border-solid border-study-success',
    markerStroke: { lineWidth: 2.5, dash: [] },
    rank: 5,
  },
  medium: {
    badgeTone: 'information',
    barColor: 'var(--study-info)',
    dot: 'bg-study-info',
    label: 'Likely',
    markerFill: 'bg-study-info/15',
    markerRing: 'border border-solid border-study-info',
    markerStroke: { lineWidth: 1, dash: [] },
    rank: 4,
  },
  low: {
    badgeTone: 'warning',
    barColor: 'var(--study-warning)',
    dot: 'bg-study-warning',
    label: 'Approximate',
    markerFill: 'bg-study-warning/15',
    markerRing: 'border-2 border-dashed border-study-warning',
    markerStroke: { lineWidth: 2, dash: [4, 3] },
    rank: 3,
  },
  disputed: {
    badgeTone: 'error',
    barColor: 'var(--study-debated)',
    dot: 'bg-study-debated',
    label: 'Debated',
    markerFill: 'bg-study-debated/15',
    markerRing: 'border-2 border-dotted border-study-debated',
    markerStroke: { lineWidth: 2, dash: [1, 3] },
    rank: 2,
  },
  literary: {
    badgeTone: 'neutral',
    barColor: 'var(--study-muted)',
    dot: 'bg-study-muted',
    label: 'Story location',
    markerFill: 'bg-study-ink/5',
    markerRing: 'border border-dotted border-study-muted',
    markerStroke: { lineWidth: 1, dash: [1, 2] },
    rank: 1,
  },
}

export function confidenceStyle(level: ConfidenceLevel): ConfidenceStyle {
  return CONFIDENCE_STYLES[level]
}

export const CONFIDENCE_ORDER: readonly ConfidenceLevel[] = ['high', 'medium', 'low', 'disputed', 'literary']
