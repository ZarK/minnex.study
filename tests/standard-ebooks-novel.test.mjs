// Standard Ebooks novels filed as books, parts or volumes holding chapters: where each file
// stands in the division tree, and a book that opens with pages of its own before its first
// chapter. The fixtures are the real files of The History of Henry Esmond, cut short.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { chapteredDivisionTree, parseStandardEbooksWork, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'
import { standardEbooksNovelEdition } from '../server/corpus/works/shared/standard-ebooks-novel.mjs'

const fixture = (name) => readFile(new URL(`fixtures/standard-ebooks-novel/${name}.xhtml`, import.meta.url), 'utf8')

test('files stand in the tree as the spine orders them', () => {
  const pinned = [{ id: 'package' }, { id: 'endnotes' }]
  const numberedInside = standardEbooksNovelEdition({ id: 'e', resourceId: 'r', label: 'l', assets: pinned, textAssetIds: ['preface', 'book-1', 'chapter-1-1', 'chapter-1-2', 'book-2', 'chapter-2-1', 'note'] })
  assert.deepEqual(numberedInside.spinePaths, ['preface', 'b1/c1', 'b1/c2', 'b2/c1', 'note'])
  assert.deepEqual(numberedInside.dividerAssetIds, ['book-1', 'book-2'])
  assert.deepEqual(numberedInside.assetIds, ['preface', 'book-1', 'chapter-1-1', 'chapter-1-2', 'book-2', 'chapter-2-1', 'note', 'endnotes', 'package'])
  const straightThrough = standardEbooksNovelEdition({ id: 'e', resourceId: 'r', label: 'l', assets: [{ id: 'package' }], textAssetIds: ['preface', 'book-1', 'chapter-1', 'book-2', 'chapter-2', 'epilogue'] })
  assert.deepEqual(straightThrough.spinePaths, ['preface', 'b1/c1', 'b2/c2', 'epilogue'])
  assert.equal(straightThrough.endnotesAssetId, undefined)
  assert.deepEqual(straightThrough.assetIds.slice(-2), ['epilogue', 'package'])
  const parts = standardEbooksNovelEdition({ id: 'e', resourceId: 'r', label: 'l', assets: pinned, textAssetIds: ['part-1', 'chapter-1-1', 'part-2', 'chapter-2-1', 'glossary'] })
  assert.deepEqual(parts.spinePaths, ['p1/c1', 'p2/c1', 'glossary'])
  const plain = standardEbooksNovelEdition({ id: 'e', resourceId: 'r', label: 'l', assets: pinned, textAssetIds: ['dedication', 'chapter-1', 'chapter-2'] })
  assert.deepEqual(plain.spinePaths, ['dedication', 'c1', 'c2'])
})

test('a book that opens with pages of its own keeps them, under the book’s title', async () => {
  const edition = standardEbooksNovelEdition({ id: 'e', resourceId: 'r', label: 'l', assets: [{ id: 'package' }], textAssetIds: ['book-1', 'chapter-1-1'], openings: ['book-1'] })
  assert.deepEqual(edition.spinePaths, ['b1/opening', 'b1/c1'])
  const parsed = parseStandardEbooksWork(
    [{ assetId: 'book-1', text: await fixture('henry-esmond-book-1') }, { assetId: 'chapter-1-1', text: await fixture('henry-esmond-chapter-1-1') }],
    { divisionPath: edition.divisionPath, dividerAssetIds: edition.dividerAssetIds, edition: {} },
  )
  const title = 'Book I: The Early Youth of Henry Esmond, Up to the Time of His Leaving Trinity College, in Cambridge'
  assert.deepEqual(parsed.dividers, [['b1', title]])
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b1/opening', 'b1/c1'])
  assert.equal(parsed.books[0].title, title)
  assert.equal(parsed.books[0].units.length, 2)
  assert.match(parsed.books[0].units[0].text, /^The actors in the old tragedies, as we read, piped their iambics to a tune/u)
  assert.match(parsed.books[0].units[1].text, /including a rope’s end, as long as it is in fashion\.$/u)
  assert.equal(parsed.books[1].title, 'Chapter 1: An Account of the Family of Esmond of Castlewood Hall')
  assert.match(parsed.books[1].units[0].text, /^When Francis, fourth Viscount Castlewood, came to his title/u)
  // The opening reads under the book's own title, and the book holds it beside its chapters.
  assert.equal(printedDivisionLabels({ ...parsed, printedLabels: true }).get('b1/opening'), title)
  const [book] = chapteredDivisionTree(parsed)
  assert.equal(book.title, title)
  assert.deepEqual(book.children.map((child) => child.id), ['b1/opening', 'b1/c1'])
})

test('a book file with a heading alone is still only a divider', async () => {
  const heading = (await fixture('henry-esmond-book-1')).replace(/\t\t\t<p>[\s\S]*?<\/p>\n/gu, '')
  const parsed = parseStandardEbooksWork(
    [{ assetId: 'book-1', text: heading }, { assetId: 'chapter-1-1', text: await fixture('henry-esmond-chapter-1-1') }],
    { divisionPath: (id) => (id === 'book-1' ? 'b1' : 'b1/c1'), dividerAssetIds: ['book-1'], edition: {} },
  )
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b1/c1'])
})

test('a chapter’s motto stays in the text, with the name under it, and only the heading goes', async () => {
  const parsed = parseStandardEbooksWork(
    [{ assetId: 'chapter-1', text: await fixture('ivanhoe-chapter-1') }],
    { divisionPath: () => 'c1', headerText: true, edition: {} },
  )
  const [chapter] = parsed.books
  assert.equal(chapter.title, 'Chapter 1')
  assert.deepEqual(chapter.units.slice(0, 2).map((unit) => [unit.paragraphStyle, unit.text]), [
    ['verse', 'Thus commun’d these; while to their lowly dome, / The full-fed swine returned with evening home; / Compelled, reluctant, to the several sties, / With din obstreperous, and ungrateful cries.'],
    ['verse', 'Pope’s Odyssey'],
  ])
  assert.match(chapter.units[2].text, /^In that pleasant district of merry England/u)
  assert.equal(chapter.units[2].paragraphStyle, undefined)
  // The number of the chapter is its heading and no paragraph.
  assert.ok(chapter.units.every((unit) => unit.text !== 'I'))
})

test('an edition read before mottoes were kept reads as it did', async () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'chapter-1', text: await fixture('ivanhoe-chapter-1') }], { divisionPath: () => 'c1', edition: {} })
  assert.match(parsed.books[0].units[0].text, /^In that pleasant district of merry England/u)
})

test('the source named under a quotation is read after it', async () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'epigraph', text: await fixture('waverley-epigraph') }], { edition: {} })
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), ['“Under which King, Bezonian? Speak, or die!”', 'Henry IV, Part II'])
})

test('a glossary entry reads as its word and then its meaning', async () => {
  const parsed = parseStandardEbooksWork([{ assetId: 'glossary', text: await fixture('waverley-glossary') }], { glossaryEntries: true, edition: {} })
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), ['A’: All.', 'Aboon: Above.', 'Accolade: Salutation marking the bestowal of knighthood.'])
})
