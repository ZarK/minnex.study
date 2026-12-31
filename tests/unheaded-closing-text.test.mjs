import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { GALDOS_CHARACTERS, GALDOS_LEAVE_OUT, GALDOS_SECTIONS } from '../server/corpus/works/shared/galdos.mjs'

// The end of Un faccioso más y algunos frailes menos as Project Gutenberg prints it (eBook
// #17443): the novel's last lines and its date, then the author's closing words on the whole
// series, which the file sets under no heading of their own.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK UN FACCIOSO MáS Y ALGUNOS
FRAILES MENOS ***

-XXXI-


como verá el lector que no me abandone al abandonar yo para siempre y
con entera resolución el llamado _género histórico_.




FIN DE LA NOVELA Y DE LOS EPISODIOS NACIONALES

Santander.--Noviembre-Diciembre de 1879.

En el breve Prólogo impreso a la cabeza de la presente edición me dejé
decir que tenía preparado un largo escrito sobre el origen e intención
de esta obra, los elementos históricos de que dispuse, y los datos y
anécdotas que recogí, comprendiendo además algunos desahogos _sobre la
novela española contemporánea_.

Me desdigo resueltamente, recojo mi palabra, y como en aquella
espontaneidad pueril no hubo nada de juramento.



Madrid.--Noviembre de 1885



*** END OF THE PROJECT GUTENBERG EBOOK UN FACCIOSO MáS Y ALGUNOS
FRAILES MENOS ***
`

test('a text printed under no heading opens its own division at its first words, which stay in it', () => {
  const sections = [...GALDOS_SECTIONS, { pattern: /^En el breve Prólogo impreso a la cabeza de la presente edición/u, opensText: true, path: () => 'epilogo', title: 'Epílogo' }]
  const parsed = parseGutenbergText(EXCERPT, { sections, leaveOut: GALDOS_LEAVE_OUT, characters: GALDOS_CHARACTERS })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [['c1', 'Capítulo XXXI', 2], ['epilogo', 'Epílogo', 3]])
  // The novel keeps its own date, and the closing text loses none of its first line.
  assert.equal(parsed.books[0].units.at(-1).text, 'Santander.—Noviembre-Diciembre de 1879.')
  assert.equal(parsed.books[1].units[0].text, 'En el breve Prólogo impreso a la cabeza de la presente edición me dejé decir que tenía preparado un largo escrito sobre el origen e intención de esta obra, los elementos históricos de que dispuse, y los datos y anécdotas que recogí, comprendiendo además algunos desahogos sobre la novela española contemporánea.')
  assert.equal(parsed.books[1].units.at(-1).text, 'Madrid.—Noviembre de 1885')
})
