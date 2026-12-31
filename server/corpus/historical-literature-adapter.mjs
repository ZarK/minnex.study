// The one corpus of novels and other long prose: every Work in the Work table reads through the
// generic chaptered-prose adapter.

import { buildChapteredProseAdapter } from './chaptered-prose-adapter.mjs'
import { HISTORICAL_LITERATURE_CORPUS_ID, HISTORICAL_LITERATURE_WORKS } from './historical-literature-works.mjs'

export const historicalLiteratureAdapter = buildChapteredProseAdapter({
  corpusId: HISTORICAL_LITERATURE_CORPUS_ID,
  label: 'Historical literature',
  works: HISTORICAL_LITERATURE_WORKS,
})
