// The creation toasts' verbatim copy (issue #48 criterion 2; mockup 14), pinned as an
// automated oracle for the exact words the three flows show.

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

const { PRESET_SAVED_TOAST_MESSAGE, addedToListToastMessage, savedSearchToastMessage } = await import('../src/components/study/creation-toast-copy.ts')

test('the saved-search toast reads exactly the issue wording', () => {
  assert.equal(
    savedSearchToastMessage('Gethsemane — search results', 10),
    'Saved Gethsemane — search results, 10 passages',
  )
  assert.equal(savedSearchToastMessage('Rome — search results', 1), 'Saved Rome — search results, 1 passage')
})

test('the saved-search toast never adds quotes of any kind around the title', () => {
  const message = savedSearchToastMessage('Search: "Jerusalem"', 5)
  assert.equal(message, 'Saved Search: "Jerusalem", 5 passages')
  assert.ok(!message.includes('""'))
})

test('the added-to-list toast is "Added to <list name>"', () => {
  assert.equal(addedToListToastMessage('Journeys of Jesus'), 'Added to Journeys of Jesus')
})

test('the preset toast is the verbatim sentence fragment', () => {
  assert.equal(PRESET_SAVED_TOAST_MESSAGE, 'Layer preset saved')
})
