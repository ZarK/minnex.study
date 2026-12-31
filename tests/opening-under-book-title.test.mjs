import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { GALDOS_CHARACTERS, GALDOS_LEAVE_OUT, GALDOS_SECTIONS } from '../server/corpus/works/shared/galdos.mjs'

// The front of Gerona as Project Gutenberg prints it (eBook #67415): the half-title, the title
// page, then the book's title again over the pages that stand before chapter I.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 67415 ***

EPISODIOS NACIONALES

GERONA




  Es propiedad. Queda hecho el depósito que marca la ley. Serán
  furtivos los ejemplares que no lleven el sello del autor.




  B. PÉREZ GALDÓS
  EPISODIOS NACIONALES
  PRIMERA SERIE

  GERONA

  41.000

  [Ilustración]

  MADRID
  LIBRERÍA DE LOS SUCESORES DE HERNANDO
  Calle del Arenal, núm. 11.
  --
  1908




GERONA


En el invierno de 1809 a 1810 las cosas de España no podían andar peor.
Lo de menos era que nos derrotaran en Ocaña, a los cuatro meses de la
casi indecisa victoria de Talavera.

Y aquel era enemigo, lo demás es flor de cantueso.




I


--Fui a Gerona --dijo-- a principios de febrero.

*** END OF THE PROJECT GUTENBERG EBOOK 67415 ***
`

test('a title printed on the half-title and again over the opening pages opens them only the second time', () => {
  const sections = [{ pattern: /^GERONA$/u, asPrinted: true, printing: 2, path: () => 'introduccion', title: 'Gerona' }, ...GALDOS_SECTIONS]
  const parsed = parseGutenbergText(EXCERPT, { sections, leaveOut: GALDOS_LEAVE_OUT, characters: GALDOS_CHARACTERS })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.map((unit) => unit.text.slice(0, 24))]), [
    ['introduccion', 'Gerona', ['En el invierno de 1809 a', 'Y aquel era enemigo, lo ']],
    ['c1', 'Capítulo I', ['—Fui a Gerona —dijo— a p']],
  ])
})
