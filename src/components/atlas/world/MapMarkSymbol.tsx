import { useId } from 'react'

import { mergeClassNames } from '../../merge-class-names'
import { MAP_MARKS, MAP_MARK_LABELS, PLACE_MARK_LABELS, type MapMarkId, type PlaceMarkId } from './settlement-marks'

// One of the map's Copperplate marks (settlement-marks.ts) as a small inline drawing, for the map
// key, the List and the Layers popover. Drawn in the panel's own ink on its own paper, so it
// reads on light and dark panels alike, with the same shapes and sizes as the map.

const SIZE = 20
const CENTRE = SIZE / 2

// `scale` draws the mark larger than on the map, for a swatch beside larger type.
export function MapMarkSymbol({ mark, className, size = SIZE, scale = 1 }: { mark: MapMarkId; className?: string; size?: number; scale?: number }) {
  const hatchId = useId()
  const base = MAP_MARKS[mark]
  const shape = { ...base, radius: base.radius * scale, strokeWidth: base.strokeWidth * Math.min(scale, 1.25), dotRadius: base.dotRadius === undefined ? undefined : base.dotRadius * scale }
  const ink = 'var(--color-study-ink)'
  const paper = 'var(--color-study-base)'
  const fill = shape.fill === 'ink' ? ink : paper
  const stroke = shape.stroke === null ? 'none' : shape.stroke === 'ink' ? ink : paper
  let drawing
  if (shape.shape === 'diamond') {
    const half = shape.radius
    drawing = (
      <path
        d={`M${CENTRE} ${CENTRE - half}L${CENTRE + half} ${CENTRE}L${CENTRE} ${CENTRE + half}L${CENTRE - half} ${CENTRE}Z`}
        fill={fill}
        stroke={stroke}
        strokeWidth={shape.strokeWidth}
        strokeLinejoin="round"
      />
    )
  } else if (shape.shape === 'area') {
    drawing = (
      <>
        <defs>
          <pattern id={hatchId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M0 0v4" stroke={ink} strokeWidth="1" strokeOpacity="0.45" />
          </pattern>
        </defs>
        <ellipse cx={CENTRE} cy={CENTRE} rx={8.5} ry={6} fill={`url(#${hatchId})`} stroke={ink} strokeWidth={shape.strokeWidth} strokeDasharray="3 2.5" />
      </>
    )
  } else {
    drawing = (
      <>
        <circle cx={CENTRE} cy={CENTRE} r={shape.radius} fill={fill} stroke={stroke} strokeWidth={shape.strokeWidth || undefined} />
        {shape.dotRadius ? <circle cx={CENTRE} cy={CENTRE} r={shape.dotRadius} fill={ink} /> : null}
      </>
    )
  }
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={mergeClassNames('shrink-0', className)}
    >
      {drawing}
    </svg>
  )
}

// A short legend: each mark with what it stands for. Among notable places the dot simply marks
// a place (`places`).
export function MapMarkLegend({ marks, className, label, places = false }: { marks: readonly MapMarkId[]; className?: string; label?: string; places?: boolean }) {
  if (marks.length === 0) return null
  return (
    <ul aria-label={label} className={mergeClassNames('grid grid-cols-2 gap-x-3 gap-y-1', className)}>
      {marks.map((mark) => (
        <li key={mark} className="flex min-w-0 items-center gap-1.5 text-style-meta text-study-text">
          <MapMarkSymbol mark={mark} size={18} />
          <span className="min-w-0">{places && mark in PLACE_MARK_LABELS ? PLACE_MARK_LABELS[mark as PlaceMarkId] : MAP_MARK_LABELS[mark]}</span>
        </li>
      ))}
    </ul>
  )
}
