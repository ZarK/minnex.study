// Where a highlight was marked, named the way Reading names it: "John 3:18", "John 3:16–18",
// "Chapter 49, paragraph 3". The Highlights shelf and a note's Read view both say it this way,
// never with the words a note stored when the highlight was added to it.

import type { CorpusHighlight } from '../../domain/notes'
import { compressRangeLabel } from '../reading/reading-selection'
import { friendlyReferenceLabel } from '../study/address-display'

export function highlightSpanLabel(highlight: Pick<CorpusHighlight, 'canonicalStart' | 'canonicalEnd' | 'startLabel' | 'endLabel'>): string {
  // The names the server gives, as Reading shows them.
  if (highlight.startLabel && highlight.endLabel) return compressRangeLabel(highlight.startLabel, highlight.endLabel)
  // A Bible address the server could not name still reads as a reference.
  const friendly = (address: string) => friendlyReferenceLabel(address, address.split(':').pop() ?? address)
  return highlight.canonicalStart === highlight.canonicalEnd
    ? friendly(highlight.canonicalStart)
    : compressRangeLabel(friendly(highlight.canonicalStart), friendly(highlight.canonicalEnd))
}
