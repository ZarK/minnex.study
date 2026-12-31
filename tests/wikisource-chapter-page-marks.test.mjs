import assert from 'node:assert/strict'
import test from 'node:test'

import { parseWikisourceMainspace } from '../server/corpus/formats/wikisource.mjs'

const header = (work, section) => `{{Encabezado\n|título=[[${work}]]\n|autor=[[Benito Pérez Galdós]]\n|notas=\n|anterior =\n|sección = [[${work}/${section}|${section}]]\n|próximo =}}\n`
const parse = (work, sections) => parseWikisourceMainspace({
  index: `{{encabezado\n|título=${work}\n|autor=Benito Pérez Galdós\n}}\n${Object.keys(sections).map((section) => `[[${work}/${section}|${section}]]`).join(' -\n')}\n`,
  pages: new Map(Object.entries(sections).map(([section, text]) => [`${work}/${section}`, `${header(work, section)}\n${text}`])),
}, { wiki: 'es', title: work })

// Chapter XII of La Revolución de Julio on Spanish Wikisource (revision 1632205 of its page, cut
// to the first words of each paragraph): three letters, and under each ornament the transcription
// prints the chapter's number again.
test('a chapter whose page prints its own heading again under each break stays one chapter', () => {
  const { books } = parse('La Revolución de Julio', {
    XII: `{{t3|XII}}

Junio de 1854.- Sorprendido fui hace pocas noches, a deshora, por la visita de Rogelio Navascués.

{{c|🙝🙟}}

{{t3|XII}}



»Gracias, señor, por su ofrecimiento de socorro, que debe hacer efectivo a toca teja.


{{c|🙝🙟}}

{{t3|XII}}



»Gracias, señor, por su nuevo ofrecimiento.
`,
    XIII: `{{t3|XIII}}

Sigo con mi cuento.
`,
  })
  assert.deepEqual(books.map((book) => [book.slug, book.title, book.units.length]), [['c12', 'XII', 3], ['c13', 'XIII', 1]])
  // The ornaments are no words and are no reading units.
  assert.deepEqual(books[0].units.map((unit) => unit.text.slice(0, 24)), ['Junio de 1854.- Sorprend', '»Gracias, señor, por su ', '»Gracias, señor, por su '])
})

// The end of España sin rey on Spanish Wikisource (its chapter XXXII): a stray pair of table
// tags between two speeches, and the closing line in a centred block with the date under it.
test('a centred closing block is a paragraph of its own, and stray table tags print nothing', () => {
  const { books } = parse('España sin rey', {
    XXXII: `{{t3|XXXII}}

DON WIFREDO.- &nbsp; La Justicia Divina me ha burlado, Fernanda.

</td></tr> </td></tr> 

FERNANDA.- &nbsp; He sido yo, señor.

<br> <div align="center" style="font-size:10pt;"><br>&nbsp;<br>&nbsp;<br> FIN DE ESPAÑA SIN REY<br>&nbsp;<br>&nbsp;<br></div>
Madrid, Oct., Nov., Dic. de 1907; Enero de 1908.

[[Categoría:España sin rey]]
`,
  })
  assert.deepEqual(books[0].units.map((unit) => unit.text), [
    'DON WIFREDO.- La Justicia Divina me ha burlado, Fernanda.',
    'FERNANDA.- He sido yo, señor.',
    'FIN DE ESPAÑA SIN REY',
    'Madrid, Oct., Nov., Dic. de 1907; Enero de 1908.',
  ])
})

// Chapters I and II of De Cartago a Sagunto, chapter I of España trágica and the last chapter of
// España sin rey on Spanish Wikisource, as their pages stand: the transcription leaves no space
// beside many of its italic and bold tags, so the words on each side of the tag ran together.
test('an edition marked so reads the words beside an italic or bold tag as two words', () => {
  const sections = {
    I: `{{t3|I}}

A las seis de la mañana del 27 rompieron el fuego las fragatas <i>Numancia, Tetuán</i>y <i>Méndez Núñez</i> con pólvora sola.

Vino luego Lamartine con sus dramáticos<i>Girondinos</i>; siguieron Thiers con <i>El Consulado y el Imperio</i>, y Michelet con sus admirables <i>Historias</i>.
`,
    II: `{{t3|II}}

Salieron de Cartagena las fragatas <i>Numancia</i>, <i>Méndez Núñez</i>,<i>Tetuán</i> y el vapor <i>Fernando el Católico</i> (<i>Despertador del Cantón</i>), en busca de las fragatas<i>Vitoria</i>, <i>Almansa</i>, las goletas <i>Prosperidad</i>y <i>Diana</i>.

Otro departamento de <i>Servicios Públicos</i>(léase Fomento).

»<i>2 de Enero</i>.- Si escribir pudiera.

<b>&nbsp;(</b>MARCIANA<b> habla un momento con su marido. Este se va derecho a </b>FERNANDA<b>y la coge en brazos como a un niño; detrás </b>MARCIANA<b>.)&nbsp;</b>
`,
  }
  const work = 'De Cartago a Sagunto'
  const read = (options) => parseWikisourceMainspace({
    index: `{{encabezado\n|título=${work}\n|autor=Benito Pérez Galdós\n}}\n${Object.keys(sections).map((section) => `[[${work}/${section}|${section}]]`).join(' -\n')}\n`,
    pages: new Map(Object.entries(sections).map(([section, text]) => [`${work}/${section}`, `${header(work, section)}\n${text}`])),
  }, { wiki: 'es', title: work, ...options }).books.flatMap((book) => book.units.map((unit) => unit.text))

  assert.deepEqual(read({ spaceAtEmphasisTags: true }), [
    'A las seis de la mañana del 27 rompieron el fuego las fragatas Numancia, Tetuán y Méndez Núñez con pólvora sola.',
    'Vino luego Lamartine con sus dramáticos Girondinos; siguieron Thiers con El Consulado y el Imperio, y Michelet con sus admirables Historias.',
    'Salieron de Cartagena las fragatas Numancia, Méndez Núñez, Tetuán y el vapor Fernando el Católico (Despertador del Cantón), en busca de las fragatas Vitoria, Almansa, las goletas Prosperidad y Diana.',
    'Otro departamento de Servicios Públicos (léase Fomento).',
    // The mark that carries a quotation into a new paragraph stays against its first word.
    '»2 de Enero.- Si escribir pudiera.',
    // A tag beside a bracket or with a space on either side is left as it stands.
    '(MARCIANA habla un momento con su marido. Este se va derecho a FERNANDA y la coge en brazos como a un niño; detrás MARCIANA.)',
  ])
  // Any other edition reads its pages as they stand: a tag inside a word does not part it.
  assert.equal(read({})[0], 'A las seis de la mañana del 27 rompieron el fuego las fragatas Numancia, Tetuány Méndez Núñez con pólvora sola.')
})
