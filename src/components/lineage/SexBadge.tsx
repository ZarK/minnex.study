import { sexLabel, sexSymbol, type LineageSex } from '../../domain/lineage'
import { mergeClassNames } from '../merge-class-names'

/**
 * Subtle typographic factual sex glyph (`♂` / `♀`) sourced strictly from Wikidata P21 or
 * STEPBible TIPNR. Cleanly omitted whenever sex is unrecorded or unknown.
 */
export function SexBadge({
  sex,
  className,
  decorative = false,
}: {
  sex?: LineageSex | null
  className?: string
  decorative?: boolean
}) {
  const symbol = sexSymbol(sex)
  const label = sexLabel(sex)
  if (!symbol || !label) return null
  return (
    <span
      title={label}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? 'true' : undefined}
      className={mergeClassNames('inline-block shrink-0 font-normal text-study-muted/85 select-none', className)}
    >
      {symbol}
    </span>
  )
}
