// Label priority for the map's symbol layers (src/components/atlas/world/label-priority.ts):
// MapLibre keeps the smallest symbol-sort-key when labels collide, so the most-attested
// corpus place and the most widely described landmark must produce the smallest keys, and
// unranked names must always sort after every ranked one.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { landmarkLabelSortKey, placeLabelSortKey } = await import('../src/components/atlas/world/label-priority.ts')

test('a more-attested place always wins contested label space (smaller key)', () => {
  assert.ok(placeLabelSortKey(812, 'Jerusalem') < placeLabelSortKey(3, 'Ai'))
  assert.ok(placeLabelSortKey(2, 'Gibeon') < placeLabelSortKey(1, 'Gibeon'))
})

test('every attested place ranks before every unattested one', () => {
  const leastAttested = placeLabelSortKey(1, 'Zzzzzzzzzzzz')
  assert.ok(leastAttested < placeLabelSortKey(0, 'Ai'))
  assert.ok(leastAttested < placeLabelSortKey(null, 'Ai'))
  assert.ok(leastAttested < placeLabelSortKey(undefined, 'Ai'))
})

test('unattested places tiebreak by name length, shorter first, never insertion order', () => {
  assert.ok(placeLabelSortKey(null, 'Ur') < placeLabelSortKey(null, 'Kiriath-jearim'))
  assert.equal(placeLabelSortKey(null, 'Emmaus'), placeLabelSortKey(0, 'Gilgal'))
})

test('hostile counts fall back to the unattested tier instead of poisoning the sort', () => {
  for (const count of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
    assert.equal(placeLabelSortKey(count, 'Ai'), placeLabelSortKey(null, 'Ai'))
  }
})

test('extreme name lengths stay bounded so the unattested tier never collides with the attested one', () => {
  const enormous = placeLabelSortKey(null, 'x'.repeat(5000))
  assert.equal(enormous, 1000 + 999)
  assert.ok(placeLabelSortKey(1, 'x') < 1000)
})

test('landmarks rank by recorded prominence with the same fallback shape', () => {
  assert.ok(landmarkLabelSortKey(290, 'Jerusalem') < landmarkLabelSortKey(4, 'Tel Arad'))
  assert.ok(landmarkLabelSortKey(1, 'Zzzz') < landmarkLabelSortKey(null, 'Ur'))
  assert.equal(landmarkLabelSortKey(null, 'Petra'), 1000 + 'Petra'.length)
  assert.equal(landmarkLabelSortKey(Number.NaN, 'Petra'), landmarkLabelSortKey(null, 'Petra'))
})
