// How an SFB text is read: the plain structured text Chitanka keeps for each of its books. The
// excerpt is cut from the real public file of Под игото, with the lines between the cuts left out.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseChapteredEdition } from '../server/corpus/chaptered-prose.mjs'
import { parseSfb } from '../server/corpus/formats/sfb.mjs'

const excerpt = readFileSync(new URL('./fixtures/headings/under-the-yoke-excerpt.sfb', import.meta.url), 'utf8')
const outline = (parsed) => parsed.books.map((book) => [book.slug, book.title, book.units.length])

test('an SFB text divides by its marked headings, and its title lines name the book', () => {
  const parsed = parseSfb(excerpt)
  assert.deepEqual(outline(parsed), [
    ['p1/c1', 'I. Гост', 3],
    ['p1/c2', 'II. Бурята', 11],
    ['p2/c1', 'I. Бяла черква', 1],
    ['p2/c2', 'II. Болните на доктор Соколова', 12],
  ])
  assert.deepEqual([...parsed.dividers], [['p1', 'Част първа'], ['p2', 'Част втора']])
  assert.equal(parsed.edition.author, 'Иван Вазов')
  assert.equal(parsed.edition.title, 'Под игото')
  assert.match(parsed.books[0].units[0].text, /^Тая прохладна майска вечер чорбаджи Марко/u)
})

test('a note set under its paragraph goes to the paragraph that cites it, and the star leaves the text', () => {
  const units = parseSfb(excerpt).books.flatMap((book) => book.units)
  const cited = units.filter((unit) => unit.footnotes)
  assert.equal(cited.length, 2)
  assert.match(cited[0].text, /в градеца си — Бяла черкова\. И всякога/u)
  assert.deepEqual(cited[0].footnotes, ['Сопот. Бяла черква е превод на турско название на тая местност: „Акча клисе“. (Бележка от издателя).'])
  assert.match(cited[1].text, /^Другият гост беше Иванчо Йотата\. Той/u)
  assert.equal(units.some((unit) => /\*/u.test(unit.text)), false)

  // A reviewed edition leaves out the notes a later publisher added; their stars leave the text too.
  const reviewed = parseSfb(excerpt, { leaveOutNotes: /\(Бележка от издателя\)|^Това лице, както и Хаджи Смион/u })
  assert.equal(reviewed.books.some((book) => book.units.some((unit) => unit.footnotes)), false)
  assert.match(reviewed.books[0].units[1].text, /Бяла черкова\. И всякога/u)
  assert.deepEqual(outline(reviewed), outline(parseSfb(excerpt)))
})

test('verse keeps its lines, a stanza to a paragraph, and the marks of emphasis leave the words', () => {
  const [, first, , second] = parseSfb(excerpt).books
  const verse = first.units.filter((unit) => unit.paragraphStyle === 'verse')
  assert.deepEqual(verse.map((unit) => unit.text.split('\n').length), [3, 6, 6])
  assert.equal(verse[0].text, 'Димитре ле, русокосо момиче,\nя кажи на майка си, Димитро,\nда не ражда друго чедо като теб…')
  assert.match(first.units.find((unit) => unit.text.startsWith('„Избягване')).text, /^„Избягване на заточеник из Диарбекирската крепост: Иван Краличът/u)
  // A letter quoted in the text reads paragraph by paragraph, with its signature.
  const texts = second.units.map((unit) => unit.text)
  assert.deepEqual(texts.slice(2, 6).map((text) => text.slice(0, 12)), ['„Бай Лука!', 'Надявам се, ', 'Много здраве', 'Соколов“'])
  // A framed inscription keeps its lines.
  assert.equal(texts[7], 'Т (=300) У (=400) Р (=100) Ц (=900) І (=10) А (=1)\nК (=20) Е (=5)\nП (=80) А (=1) Д (=4) Н (=50) Е (=5)')
})

test('the library\'s own record of its source is not the book, and the book ends on its own last line', () => {
  const parsed = parseSfb(excerpt)
  const texts = parsed.books.flatMap((book) => book.units.map((unit) => unit.text))
  assert.equal(texts.at(-1), 'Одеса, 1888 г.')
  assert.equal(texts.some((text) => /chitanka|Словото|\$id|Корекция/u.test(text)), false)
})

test('a line that opens with a mark the reader does not know stops the reading', () => {
  assert.throws(() => parseSfb(excerpt.replace('C>\n', 'Z>\n')), /line 57 opens with “Z>”/u)
  assert.throws(() => parseSfb(excerpt.replace(/I\$\n$/u, '')), /never closes/u)
})

test('an edition row in the SFB format reads through the shared model', () => {
  const parsed = parseChapteredEdition({ id: 'excerpt', label: 'Excerpt', language: 'bul', format: 'sfb', textAssetId: 'text', assetIds: ['text'], spinePaths: [] }, new Map([['text', Buffer.from(excerpt, 'utf8')]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['p1/c1', 'p1/c2', 'p2/c1', 'p2/c2'])
  assert.equal(parsed.printedLabels, true)
})
