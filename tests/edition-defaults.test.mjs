// The two-edition reading default (src/components/study/edition-defaults.ts): a
// first-opened book pre-checks the primary plus exactly one comparison; the pile-up
// of every installed edition cannot happen by default.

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

const { defaultEditionSelection, editionBookKey, planBookTransition } = await import('../src/components/study/edition-defaults.ts')

test('six installed editions default to exactly the first two', () => {
  const corpus = { editions: ['kjv', 'ylt', 'asv', 'darby', 'web', 'douay'].map((id) => ({ id, installed: true })) }
  assert.deepEqual(defaultEditionSelection(corpus), ['kjv', 'ylt'])
})

test('uninstalled editions never join the default', () => {
  const corpus = { editions: [
    { id: 'kjv', installed: true },
    { id: 'not-here', installed: false },
    { id: 'ylt', installed: true },
    { id: 'asv', installed: true },
  ] }
  assert.deepEqual(defaultEditionSelection(corpus), ['kjv', 'ylt'])
})

test('a single installed edition stands alone; none yields none', () => {
  assert.deepEqual(defaultEditionSelection({ editions: [{ id: 'grc', installed: true }] }), ['grc'])
  assert.deepEqual(defaultEditionSelection({ editions: [{ id: 'x', installed: false }] }), [])
})

test('the per-book key carries corpus and book, and a bookless corpus keys on itself', () => {
  assert.equal(editionBookKey('bible', 'Matt'), 'bible:Matt')
  assert.equal(editionBookKey('odyssey', null), 'odyssey')
  assert.equal(editionBookKey('odyssey', undefined), 'odyssey')
})

const bible = { id: 'bible', editions: ['kjv', 'ylt', 'asv', 'web'].map((id) => ({ id, installed: true })) }

test('a same-collection book hop records the outgoing book and applies the saved selection', () => {
  const plan = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:John',
    previousBookKey: 'bible:Matt',
    currentEditions: ['kjv', 'ylt', 'asv'],
    editionsByBook: { 'bible:John': ['kjv', 'web'] },
  })
  assert.deepEqual(plan.record, { bookKey: 'bible:Matt', editions: ['kjv', 'ylt', 'asv'] })
  assert.deepEqual(plan.apply, ['kjv', 'web'])
})

test('arriving from another collection never records under the foreign key', () => {
  // The clobber case: the shown editions are already the new collection's; writing
  // them under the old collection's book key would corrupt its remembered choice.
  const plan = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:Matt',
    previousBookKey: 'odyssey:Book 1',
    currentEditions: ['kjv', 'ylt'],
    editionsByBook: { 'odyssey:Book 1': ['grc', 'murray', 'butler'], 'bible:Matt': ['kjv', 'asv'] },
  })
  assert.equal(plan.record, null)
  // The landing book still gets its own saved selection back.
  assert.deepEqual(plan.apply, ['kjv', 'asv'])
})

test('a corpus id sharing a prefix is still another collection', () => {
  const plan = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:Matt',
    previousBookKey: 'bible-greek:Matt',
    currentEditions: ['kjv', 'ylt'],
    editionsByBook: {},
  })
  assert.equal(plan.record, null)
})

test('a bookless previous key records only when it is the current collection itself', () => {
  const odyssey = { id: 'odyssey', editions: [{ id: 'grc', installed: true }, { id: 'murray', installed: true }] }
  const fromSelf = planBookTransition({
    corpus: odyssey,
    currentBookKey: 'odyssey:Book 2',
    previousBookKey: 'odyssey',
    currentEditions: ['grc'],
    editionsByBook: {},
  })
  assert.deepEqual(fromSelf.record, { bookKey: 'odyssey', editions: ['grc'] })
  const fromOther = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:Matt',
    previousBookKey: 'odyssey',
    currentEditions: ['kjv', 'ylt'],
    editionsByBook: {},
  })
  assert.equal(fromOther.record, null)
})

test('a book never opened before preserves the reader’s chosen editions when turning within the same work', () => {
  // Single-edition choice in Odyssey Book 3 -> Continue to Book 4 must stay 1 edition
  // (never force-reopening the Greek column).
  const odyssey = { id: 'odyssey', editions: [{ id: 'grc', installed: true }, { id: 'murray', installed: true }] }
  const singleEditionHop = planBookTransition({
    corpus: odyssey,
    currentBookKey: 'odyssey:4',
    previousBookKey: 'odyssey:3',
    currentEditions: ['murray'],
    editionsByBook: {},
  })
  assert.deepEqual(singleEditionHop.record, { bookKey: 'odyssey:3', editions: ['murray'] })
  assert.equal(singleEditionHop.apply, null)

  // Two- and three-edition choices also stay intact when turning to an unseen book.
  const alreadyTwo = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:Mark',
    previousBookKey: 'bible:Matt',
    currentEditions: ['kjv', 'ylt'],
    editionsByBook: {},
  })
  assert.equal(alreadyTwo.apply, null)
  const fromThree = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:Mark',
    previousBookKey: 'bible:Matt',
    currentEditions: ['kjv', 'ylt', 'asv'],
    editionsByBook: {},
  })
  assert.equal(fromThree.apply, null)

  // Multi-work corpora key on corpus.workId rather than corpus.id.
  const multiWork = { id: 'classical', workId: 'iliad', editions: [{ id: 'grc', installed: true }, { id: 'murray', installed: true }] }
  const multiWorkHop = planBookTransition({
    corpus: multiWork,
    currentBookKey: 'iliad:2',
    previousBookKey: 'iliad:1',
    currentEditions: ['murray'],
    editionsByBook: {},
  })
  assert.deepEqual(multiWorkHop.record, { bookKey: 'iliad:1', editions: ['murray'] })
  assert.equal(multiWorkHop.apply, null)
})

test('same-work book turn with bookEditions filters active editions to those carrying the book and falls back only when none carry it', () => {
  // Reader has 1 carrying edition open -> stays 1 edition.
  const singleCarrying = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:EXO',
    previousBookKey: 'bible:GEN',
    currentEditions: ['asv'],
    editionsByBook: {},
    bookEditions: ['kjv', 'ylt', 'asv'],
  })
  assert.equal(singleCarrying.apply, null)

  // Reader has 3 carrying editions open -> all 3 stay open without truncating to 2.
  const threeCarrying = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:EXO',
    previousBookKey: 'bible:GEN',
    currentEditions: ['kjv', 'ylt', 'asv'],
    editionsByBook: {},
    bookEditions: ['kjv', 'ylt', 'asv', 'web'],
  })
  assert.equal(threeCarrying.apply, null)

  // Reader has 2 editions open, only 1 carries the incoming book -> keeps the carrying one.
  const partialCarrying = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:TOB',
    previousBookKey: 'bible:MAT',
    currentEditions: ['ylt', 'asv'],
    editionsByBook: {},
    bookEditions: ['asv', 'web'],
  })
  assert.deepEqual(partialCarrying.apply, ['asv'])

  // None of the open editions carry the incoming book -> falls back to up to 2 carrying installed editions.
  const noneCarrying = planBookTransition({
    corpus: bible,
    currentBookKey: 'bible:TOB',
    previousBookKey: 'bible:MAT',
    currentEditions: ['kjv'],
    editionsByBook: {},
    bookEditions: ['asv', 'web', 'ylt'],
  })
  assert.deepEqual(noneCarrying.apply, ['ylt', 'asv'])
})

test('saved or active editions no longer installed are dropped, falling back to default when none remain', () => {
  const partial = { id: 'bible', editions: [
    { id: 'kjv', installed: true },
    { id: 'ylt', installed: true },
    { id: 'gone', installed: false },
  ] }
  const plan = planBookTransition({
    corpus: partial,
    currentBookKey: 'bible:John',
    previousBookKey: 'bible:Matt',
    currentEditions: ['kjv', 'ylt', 'asv'],
    editionsByBook: { 'bible:John': ['gone'] },
  })
  assert.deepEqual(plan.apply, ['kjv', 'ylt'])

  const noneInstalled = planBookTransition({
    corpus: partial,
    currentBookKey: 'bible:John',
    previousBookKey: 'bible:Matt',
    currentEditions: ['gone'],
    editionsByBook: { 'bible:John': ['gone'] },
  })
  assert.deepEqual(noneInstalled.apply, ['kjv', 'ylt'])
})
