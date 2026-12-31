import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { GALDOS_CHARACTERS, GALDOS_LEAVE_OUT, GALDOS_SECTIONS } from '../server/corpus/works/shared/galdos.mjs'

// Two notes of La corte de Carlos IV as Project Gutenberg prints them (eBook #67155): the page's
// first note under one star and its second under two.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 67155 ***

XVIII

--No: es para un tío de Gregorilla la hermana de leche del
chiquitín[*]. Ya ves: se le ha puesto en la cabeza que su tío ha de ser
obispo, y verdaderamente no hay motivo alguno para que no lo sea.

  [*] D. Francisco de Paula.

--¿Y el Príncipe se opone?

--Sí; dice que el tío de Gregorilla ha sido contrabandista. Ahí tienes a mi primo, el
cardenalito de la Escala[**], que no sabe más latín que nosotras, y si
le examinaran, creo que ni aun para monaguillo le darían el _exequatur_.

  [**] El cardenal infante D. Luis de Borbón, arzobispo de Toledo.

--Pero ese nombramiento lo ha de hacer Caballero --dijo Amaranta--.

*** END OF THE PROJECT GUTENBERG EBOOK 67155 ***
`

test('a note under two stars goes to the paragraph that cites it, like a note under one', () => {
  const parsed = parseGutenbergText(EXCERPT, { sections: GALDOS_SECTIONS, leaveOut: GALDOS_LEAVE_OUT, characters: GALDOS_CHARACTERS })
  const units = parsed.books[0].units
  assert.equal(units.length, 4)
  assert.deepEqual(units.map((unit) => unit.footnotes ?? []), [['D. Francisco de Paula.'], [], ['El cardenal infante D. Luis de Borbón, arzobispo de Toledo.'], []])
  assert.ok(units.every((unit) => !unit.text.includes('*')))
  assert.match(units[2].text, /el cardenalito de la Escala, que no sabe más latín/u)
})
