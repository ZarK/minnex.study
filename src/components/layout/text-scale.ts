// The interface's text size: one choice from 87.5% to 200%, kept in the reader's preferences like the theme
// and restored at startup (restoreTextScale, called from main.tsx before the first render). It is applied as the
// root font size, so everything measured in rem (type, spacing, controls, panels, the reading columns) grows
// together; the map's own lettering follows through map-text-scale.ts. Reading's own text size composes with it:
// it is set in rem too.

import { useCallback, useSyncExternalStore } from 'react'

import { preferences } from '../../preferences.ts'

// The same steps as Minnex Photos: one step smaller than normal, then larger in growing steps.
export const TEXT_SCALE_STEPS = [0.875, 1, 1.125, 1.25, 1.375, 1.5, 1.75, 2] as const
export const DEFAULT_TEXT_SCALE = 1

const STORAGE_KEY = 'minnex-study-text-scale'

// A stored or offered value as one of the steps; anything else is the normal size.
export function parseTextScale(value: unknown): number {
  if (value === null || value === undefined || value === '') return DEFAULT_TEXT_SCALE
  const scale = typeof value === 'number' ? value : Number(value)
  return (TEXT_SCALE_STEPS as readonly number[]).includes(scale) ? scale : DEFAULT_TEXT_SCALE
}

// One step smaller (-1) or larger (+1), held at the ends.
export function stepTextScale(current: number, direction: -1 | 1): number {
  const steps = TEXT_SCALE_STEPS as readonly number[]
  const index = steps.indexOf(parseTextScale(current))
  return steps[Math.min(steps.length - 1, Math.max(0, index + direction))]
}

export function isSmallestTextScale(scale: number): boolean {
  return parseTextScale(scale) === TEXT_SCALE_STEPS[0]
}

export function isLargestTextScale(scale: number): boolean {
  return parseTextScale(scale) === TEXT_SCALE_STEPS[TEXT_SCALE_STEPS.length - 1]
}

// "125%": whole percentages, as Minnex Photos says them (87.5% reads 88%).
export function textScalePercent(scale: number): string {
  return `${Math.round(parseTextScale(scale) * 100)}%`
}

// "Text size 125%": the control's tooltip and description.
export function textScaleLabel(scale: number): string {
  return `Text size ${textScalePercent(scale)}`
}

// The root font size for a step, as a percentage so it builds on the browser's own default
// size; the normal size leaves the browser's default untouched.
export function rootFontSize(scale: number): string {
  const parsed = parseTextScale(scale)
  return parsed === DEFAULT_TEXT_SCALE ? '' : `${parsed * 100}%`
}

let scale: number = DEFAULT_TEXT_SCALE

const listeners = new Set<() => void>()

function applyRootFontSize() {
  if (typeof document === 'undefined') return
  document.documentElement.style.fontSize = rootFontSize(scale)
}

export function restoreTextScale() {
  scale = parseTextScale(preferences.getItem(STORAGE_KEY))
  applyRootFontSize()
}

export function textScale(): number {
  return scale
}

export function setTextScale(next: number) {
  const parsed = parseTextScale(next)
  if (parsed === scale) return
  scale = parsed
  if (parsed === DEFAULT_TEXT_SCALE) preferences.removeItem(STORAGE_KEY)
  else preferences.setItem(STORAGE_KEY, String(parsed))
  applyRootFontSize()
  for (const listener of listeners) listener()
}

export function subscribeToTextScale(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useTextScale(): [number, (scale: number) => void] {
  const current = useSyncExternalStore(subscribeToTextScale, textScale, () => DEFAULT_TEXT_SCALE)
  return [current, setTextScale]
}

// A layout that needs `minimumRem` of today's rem: "(min-width: 120rem)" for 80rem at 150%.
// Media queries measure rem at the browser's own size, never the root's, so the query carries
// the text size itself. Layout choices made in script (the docked side panel) then step down as
// the text grows, as they would with the browser zoomed; the stylesheet's breakpoints stay put.
export function scaledMinWidthQuery(minimumRem: number, scale: number): string {
  return `(min-width: ${minimumRem * parseTextScale(scale)}rem)`
}

// Whether the side panel docks. Larger text opens it as a modal drawer once the current text size
// leaves it no room, but a panel already open keeps the way it opened until it closes: a press
// on the text size must never turn the page inert under the pointer, with the "a" that would
// undo it. A window too narrow for the panel at any text size always takes the drawer.
export function sidePanelDocks(wasDocked: boolean, { fits, panelOpen, windowWide }: { fits: boolean; panelOpen: boolean; windowWide: boolean }): boolean {
  if (!windowWide) return false
  return panelOpen ? wasDocked : fits
}

export function useScaledMinWidth(minimumRem: number): boolean {
  const [current] = useTextScale()
  const query = scaledMinWidthQuery(minimumRem, current)
  const subscribe = useCallback((listener: () => void) => {
    const media = window.matchMedia(query)
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}
