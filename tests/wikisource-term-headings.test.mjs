// A Wikisource page that sets its headings as definition terms (";Viernes, 3 de agosto") and opens
// with text before the first of them. Read from an excerpt of the Spanish Wikisource page
// "Diario de a bordo del primer viaje de Cristóbal Colón": its opening, its first three days and
// its last day.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseWikisourceMainspace } from '../server/corpus/formats/wikisource.mjs'

const page = readFileSync(new URL('./fixtures/prose-formats/wikisource/diario-primer-viaje-excerpt.txt', import.meta.url), 'utf8')
const title = 'Diario de a bordo del primer viaje de Cristóbal Colón'
const parse = (options) => parseWikisourceMainspace({ index: page, pages: new Map() }, { wiki: 'es', title, ...options })

test('left alone, the page has one heading and the log is lost', () => {
  assert.deepEqual(parse({}).books.map((book) => book.slug), ['referencias'])
})

test('the days divide the log, and the text before the first day is read under the title the edition gives it', () => {
  const parsed = parse({ termHeadings: true, openingTitle: 'Prólogo', divisionLevels: [2, 6], leaveOutDivisions: ['Referencias'] })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    ['prologo', 'Prólogo', 2],
    ['viernes-de-agosto', 'Viernes, 3 de agosto', 1],
    ['sabado-de-agosto', 'Sábado, 4 de agosto', 1],
    ['domingo-de-agosto', 'Domingo, 5 de agosto', 1],
    ['viernes-de-marzo', 'Viernes, 15 de marzo', 1],
  ])
  // The rule the page sets between the two opening paragraphs, and after the last day, is no text.
  assert.ok(!parsed.books.flatMap((book) => book.units).some((unit) => unit.text.includes('----')))
  assert.match(parsed.books[0].units[1].text, /^Porque, cristianísimos y muy altos/u)
  assert.match(parsed.books[0].units[0].text, /^Este es el primer viaje y las derrotas y camino que hizo el Almirante don Cristóbal Colón/u)
  assert.match(parsed.books.at(-1).units[0].text, /Estas son finales palabras del Almirante D\. Cristóbal Colón de su primer viaje a las Indias y al descubrimiento de ellas\.$/u)
})
