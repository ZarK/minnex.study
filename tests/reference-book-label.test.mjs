// The one-list-rule book grouping (src/components/study/address-display.ts):
// referenceBookLabel derives a book heading from a friendly reference label without
// corpus knowledge — trailing chapter/verse numerals fall away, line-form labels keep
// their book part, numeric book.line addresses state their book structurally, and
// anything else groups under itself rather than an invented heading.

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

const { referenceBookLabel } = await import('../src/components/study/address-display.ts')

test('plain and numbered book labels drop their trailing chapter and verse', () => {
  assert.equal(referenceBookLabel('Genesis 12:1'), 'Genesis')
  assert.equal(referenceBookLabel('1 Kings 4:6'), '1 Kings')
  assert.equal(referenceBookLabel('2 Chronicles 29:12'), '2 Chronicles')
  assert.equal(referenceBookLabel('Song of Solomon 2:1'), 'Song of Solomon')
  assert.equal(referenceBookLabel('Genesis 12'), 'Genesis')
})

test('ranges and dotted references group under the book', () => {
  assert.equal(referenceBookLabel('Odyssey 9.19–9.28'), 'Odyssey')
  assert.equal(referenceBookLabel('John 11:48-52'), 'John')
})

test('line-form labels keep their book part', () => {
  assert.equal(referenceBookLabel('Book 9, line 105'), 'Book 9')
  assert.equal(referenceBookLabel('Book 12, line 1'), 'Book 12')
})

test('purely numeric book.line addresses state their book structurally', () => {
  assert.equal(referenceBookLabel('9.105'), 'Book 9')
  assert.equal(referenceBookLabel('12.1'), 'Book 12')
})

test('labels that fit no pattern group under themselves, never an invented heading', () => {
  assert.equal(referenceBookLabel('Prologue'), 'Prologue')
  assert.equal(referenceBookLabel('Völuspá'), 'Völuspá')
})

test('a label that names its unit in a clause groups under the part before it', () => {
  // The Three Musketeers (chaptered prose): a place page reads "Chapter 1 (5)", never
  // "Chapter 1, paragraph (5)".
  assert.equal(referenceBookLabel('Chapter 1, paragraph 6'), 'Chapter 1')
  assert.equal(referenceBookLabel('Chapter 12, paragraphs 3–7'), 'Chapter 12')
  assert.equal(referenceBookLabel('Preface, paragraph 7'), 'Preface')
  // The Poetic Edda: the prose passages around the stanzas group with the stanzas.
  assert.equal(referenceBookLabel('Gripisspo, opening prose'), 'Gripisspo')
  assert.equal(referenceBookLabel('Gripisspo, prose after 3'), 'Gripisspo')
  assert.equal(referenceBookLabel('Gripisspo, prose after 3–prose after 9'), 'Gripisspo')
  assert.equal(referenceBookLabel('Gripisspo 5'), 'Gripisspo')
  // The Prose Edda's numbered sections, and the Odyssey's line ranges.
  assert.equal(referenceBookLabel('The Fooling of Gylfe 15'), 'The Fooling of Gylfe')
  assert.equal(referenceBookLabel('Book 9, lines 403–407'), 'Book 9')
  assert.equal(referenceBookLabel('Book 9 line 403'), 'Book 9')
})

// Real "Appears in" lists: Paris in The Three Musketeers, Nineveh in the Bible, Polyphemus in
// the Odyssey, and Sigurth in Gripisspo, as /api/graph/entity-passages answers them.
test('grouping passages by book keeps every corpus in its own headings', async () => {
  const { groupPassagesByBook, orderPassages } = await import('../src/components/objects/object-card-model.ts')
  const headings = (references) => groupPassagesByBook(orderPassages(references)).map((group) => `${group.book} (${group.rows.length})`)
  assert.deepEqual(
    headings([
      { address: 'three-musketeers:prose:preface.7', displayAddress: 'Preface, paragraph 7' },
      { address: 'three-musketeers:prose:chapter-1.6', displayAddress: 'Chapter 1, paragraph 6' },
      { address: 'three-musketeers:prose:chapter-1.39', displayAddress: 'Chapter 1, paragraph 39' },
      { address: 'three-musketeers:prose:chapter-1.69', displayAddress: 'Chapter 1, paragraph 69' },
    ]),
    ['Preface (1)', 'Chapter 1 (3)'],
  )
  assert.deepEqual(
    headings([
      { address: 'bible:osis:GEN.10.11', displayAddress: 'Genesis 10:11' },
      { address: 'bible:osis:GEN.10.12', displayAddress: 'Genesis 10:12' },
      { address: 'bible:osis:2KI.19.36', displayAddress: '2 Kings 19:36' },
      { address: 'bible:osis:JON.1.2', displayAddress: 'Jonah 1:2' },
    ]),
    ['Genesis (2)', '2 Kings (1)', 'Jonah (1)'],
  )
  assert.deepEqual(
    headings([
      { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.70', displayAddress: 'Book 1, line 70' },
      { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.403', displayAddress: 'Book 9, line 403' },
      { address: 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:9.407', displayAddress: 'Book 9, line 407' },
    ]),
    ['Book 1 (1)', 'Book 9 (2)'],
  )
  assert.deepEqual(
    headings([
      { address: 'poetic-edda:stanza:gripisspo.p0', displayAddress: 'Gripisspo, opening prose' },
      { address: 'poetic-edda:stanza:gripisspo.2', displayAddress: 'Gripisspo 2' },
      { address: 'poetic-edda:stanza:gripisspo.p3', displayAddress: 'Gripisspo, prose after 3' },
      { address: 'poetic-edda:stanza:gripisspo.5', displayAddress: 'Gripisspo 5' },
    ]),
    ['Gripisspo (4)'],
  )
})
