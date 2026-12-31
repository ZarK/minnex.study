// The Work an address belongs to. A corpus of several Works writes `{corpus}:{scheme}:{work}/...`;
// in every other corpus the Work is the corpus itself. src/domain/corpus.ts holds the same rule.
export function workIdOfAddress(corpusId, address) {
  const body = String(address).split(':').slice(2).join(':')
  const slash = body.indexOf('/')
  return slash > 0 ? body.slice(0, slash) : corpusId
}
