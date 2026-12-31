import type { TreeRecord } from '../../domain/lineage-graph'
import { lifeText } from '../../domain/lineage-graph'
import { formatHistoricalYear } from '../atlas/world/year-format'
import { eraSpanWords } from '../objects/object-card-model'

/**
 * The life of a person in words, the same wherever they are met: their recorded years, else the
 * age the book places them in ("lived about 2000–1700 BCE", as their own page says). Null when the
 * source gives nothing, or gives dates that disagree.
 */
export function recordLife(
  record: TreeRecord,
  formatYear: (year: number) => string = formatHistoricalYear,
): string | null {
  if (record.dateIssue) return null
  const years = lifeText(record.born, record.died, formatYear)
  if (years) return years
  const span = record.era ? eraSpanWords(record.era) : null
  return span ? `lived ${span}` : null
}
