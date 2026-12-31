import type { WorldFeatureDetail } from '../../../domain/world-atlas'

// Biome inspection names the source in the identity block as a chip, the same
// way Seshat facts wear "From Seshat". Credits & use still holds the licence.
export function featureSourceChip(
  detail: Pick<WorldFeatureDetail, 'kind' | 'credit' | 'credits'>,
): string | null {
  if (detail.kind !== 'biome') return null
  const label = detail.credit?.label ?? detail.credits?.[0]?.label
  if (!label) return null
  const name = label.replace(/\s+biome character$/i, '').trim()
  if (!name) return null
  return name.startsWith('From ') ? name : `From ${name}`
}
