import { createElement, useId, type ComponentType, type SVGProps } from 'react'

import { ICON_ELEMENTS, type IconName } from './icon-paths'

// The app's category icon system: one monochrome line-icon language
// for every structured category, rendered from currentColor at 1.5px stroke on the
// 24x24 grid, at the three sanctioned sizes. Icons name categories, never individuals
// (monograms carry identity), and every name comes from the generated module — a
// missing name is a programming error surfaced loudly in development, never a blank.

export type CategoryIconName = IconName

export const CATEGORY_ICON_SIZES = [16, 20, 24] as const
export type CategoryIconSize = (typeof CATEGORY_ICON_SIZES)[number]

export interface CategoryIconProperties extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: CategoryIconName
  size?: CategoryIconSize
  // A visible meaning for assistive technology; without it the icon is decorative
  // (aria-hidden) and the adjacent text carries the meaning.
  label?: string
}

export function CategoryIcon({ name, size = 16, label, ...svgProps }: CategoryIconProperties) {
  const titleId = useId()
  const elements = ICON_ELEMENTS[name]
  if (!elements) throw new Error(`Unknown category icon "${name}" — regenerate src/components/icons/icon-paths.ts from assets/icons/`)
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      aria-labelledby={label ? titleId : undefined}
      role={label ? 'img' : undefined}
      {...svgProps}
    >
      {label ? <title id={titleId}>{label}</title> : null}
      {elements.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  )
}

// A Heroicons-shaped component for one icon name, so existing style records (e.g. the
// graph's NODE_KIND_STYLES.icon) swap sources without changing their consumers.
export function categoryIconComponent(name: CategoryIconName): ComponentType<SVGProps<SVGSVGElement>> {
  const Component = (svgProps: SVGProps<SVGSVGElement>) => <CategoryIcon {...svgProps} name={name} />
  Component.displayName = `CategoryIcon(${name})`
  return Component
}
