// Twelve distinct, colorblind-friendly warm editorial tones paired with six geometric shapes
// (72 unique combinations) so dynasties read clearly at a glance and remain accessible without color.
export const HOUSE_COLOURS = [
  '#b84a2e', // terracotta
  '#355c7d', // deep slate
  '#b88424', // ochre
  '#4f7748', // sage
  '#7b4b7a', // plum
  '#2b7a78', // teal
  '#8c2f39', // burgundy
  '#737a2e', // olive
  '#3852a4', // cobalt
  '#a65e2e', // rust
  '#58508d', // indigo slate
  '#2f6652', // pine
] as const

export const HOUSE_SHAPES = [
  'M6 1 11 6 6 11 1 6Z', // diamond
  'M1.5 1.5H10.5V10.5H1.5Z', // square
  'M6 1 11 10.5H1Z', // triangle
  'M6 1a5 5 0 1 0 .01 0Z', // circle
  'M3 1.2H9L11.2 6 9 10.8H3L.8 6Z', // hexagon
  'M6 1 11 4.8 9.1 10.8H2.9L1 4.8Z', // pentagon
] as const

export const houseColour = (index: number) => HOUSE_COLOURS[Math.abs(index) % HOUSE_COLOURS.length]

export const houseTint = (index: number) => `color-mix(in srgb, ${houseColour(index)} 7%, var(--color-study-elevated))`

export const houseEdgeColour = (index: number) => `color-mix(in srgb, ${houseColour(index)} 62%, transparent)`

export function HouseMark({ index, className }: { index: number; className?: string }) {
  const safe = Math.abs(index)
  const shape = HOUSE_SHAPES[(safe + Math.floor(safe / HOUSE_COLOURS.length)) % HOUSE_SHAPES.length]
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" className={className ?? 'size-3 shrink-0'}>
      <path d={shape} fill={houseColour(safe)} />
    </svg>
  )
}
