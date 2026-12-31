// Rules on the printed forms of a names pack's entries, each tested on sentences of Galdós, "Bailén" (public domain,
// Spanish), copied from the installed text: a title written before names, a phrase that is no name around a name,
// one man in several entries, and a form of address before a full name.

import assert from 'node:assert/strict'
import test from 'node:test'

import { addAddressedForms, isPrintedBeforeOtherNames, joinSplitPeople, notNamesAround } from '../server/corpus/name-forms.mjs'
import { findNameClaims } from '../server/corpus/prose-names.mjs'
import { excerptsOf } from '../scripts/data/work-text.mjs'

const entry = (kind, forms, mentions = 5) => ({ kind, label: forms[0], forms: [...forms], mentions })

const donText = [
  '—No, no; y quien lo dijere miente—exclamó D. Santiago. Don Pedro Velarde pasaba por un oficial muy entendido en el arma.',
  'Don Paco era un gran pendolista, que pasaba por tal.',
  '—Don Diego ha de parecer, señora—dije yo.',
  'Quería guarnecer las orillas del Don y de la Moscowa, y Prusia...',
].join('\n')

test('a form printed before other people\'s names is a title whatever its entry\'s kind', () => {
  const river = entry('place', ['Don'])
  const madrid = entry('place', ['Madrid'])
  const personOf = new Map([['Pedro Velarde', entry('person', ['Pedro Velarde'])], ['Paco', entry('person', ['Paco'])], ['Diego', entry('person', ['Diego'])]])
  assert.equal(isPrintedBeforeOtherNames(donText, 'Don', river, personOf, false), true)
  assert.equal(isPrintedBeforeOtherNames(`${donText}\nVolvimos a Madrid y Madrid estaba en calma.`, 'Madrid', madrid, personOf, false), false)
})

test('a person form that is the name of the entry it stands before is no title', () => {
  const owner = entry('person', ['Paco', 'Don Paco'])
  const personOf = new Map([['Paco', owner]])
  assert.equal(isPrintedBeforeOtherNames('Don Paco habló. Don Paco calló. Don Paco se fue.', 'Don', entry('person', ['Don']), personOf, false), true)
  assert.equal(isPrintedBeforeOtherNames('Paco habló. Paco calló.', 'Paco', owner, personOf, false), false)
})

test('a given name printed inside its own entry\'s full name is not misread as a title before a separate surname entry', () => {
  const bennetHatch = entry('person', ['Maister Bennet Hatch', 'Bennet Hatch', 'Bennet'])
  const hatch = entry('person', ['Hatch'])
  const personOf = new Map([
    ['Maister Bennet Hatch', bennetHatch],
    ['Bennet Hatch', bennetHatch],
    ['Bennet', bennetHatch],
    ['Hatch', hatch],
  ])
  const text = 'Maister Bennet Hatch rode out. Bennet Hatch called the guard. Bennet Hatch stood ready. "Here," said Bennet.'
  assert.equal(isPrintedBeforeOtherNames(text, 'Bennet', bennetHatch, personOf, false), false)
  // A genuine title printed before other people's names is still flagged.
  const brandon = entry('person', ['Brandon'])
  const forster = entry('person', ['Forster'])
  const colonel = entry('person', ['Colonel Brandon', 'Colonel'])
  const titledMap = new Map([['Colonel Brandon', colonel], ['Colonel', colonel], ['Brandon', brandon], ['Forster', forster]])
  assert.equal(isPrintedBeforeOtherNames('Colonel Brandon spoke to Colonel Forster and Colonel Forster replied.', 'Colonel', colonel, titledMap, false), true)
})

const saint = '—¡Inflamándose en patriótico ardor—. ¿Y cree usted que les tenemos miedo? ¡Santa María de la Cabeza! Ya veo que están fortificando el Retiro.'
const later = 'Entonces María dijo que sí.'

test('a longer phrase the pack does not keep stops the shorter name inside it from being marked there', () => {
  const books = [{ slug: 'c1', units: [{ unit: '1', text: saint }, { unit: '2', text: later }] }]
  const without = findNameClaims(books, [{ key: 'm', label: 'María', matchNames: ['María'] }])
  assert.equal(without.get('m').length, 2)
  const around = notNamesAround(['María'], ['Santa María de la Cabeza', 'María', 'Virgen', 'Norte del Tajo'])
  assert.deepEqual(around, ['Santa María de la Cabeza'])
  const withPhrase = findNameClaims(books, [{ key: 'm', label: 'María', matchNames: ['María'], notNames: around }])
  assert.deepEqual(withPhrase.get('m'), [{ book: 'c1', unit: '2' }])
})

test('the excerpts of an entry are not taken from inside a phrase that is no name of it', () => {
  const excerpts = excerptsOf([saint, later], ['María'], { limit: 3, spread: true, notNames: ['Santa María de la Cabeza'] })
  assert.equal(excerpts.length, 1)
  assert.match(excerpts[0], /Entonces María dijo/u)
  assert.equal(excerptsOf([saint, later], ['María'], { limit: 3, spread: true }).length, 2)
})

test('the forms of one man in several entries are joined, and a shared first name joins nothing', () => {
  const santorcaz = entry('person', ['Santorcaz'], 78)
  const sr = entry('person', ['Sr. de Santorcaz'], 20)
  const de = entry('person', ['de Santorcaz'], 12)
  const luisDe = entry('person', ['Luis de Santorcaz'], 1)
  const luis = entry('person', ['D. Luis', 'Luis'], 14)
  const maria = entry('person', ['Dª. María', 'María'], 8)
  const doña = entry('person', ['D.ª María'], 27)
  const antonieta = entry('person', ['María Antonieta'], 1)
  const entries = [santorcaz, sr, de, luisDe, luis, maria, doña, antonieta]
  assert.equal(joinSplitPeople(entries), 3)
  assert.deepEqual(entries, [santorcaz, luis, maria, doña, antonieta])
  assert.deepEqual(santorcaz.forms, ['Luis de Santorcaz', 'Sr. de Santorcaz', 'de Santorcaz', 'Santorcaz'])
  assert.equal(santorcaz.mentions, 111)
  assert.deepEqual(luis.forms, ['D. Luis', 'Luis'])
})

test('a form of address before a full name is a form of that name\'s entry, not of the shorter name it starts with', () => {
  const text = 'vi salir de la oficina al capitán D. Luis Daoiz. El día anterior...\n—España no se somete, Sr. D. Luis de Santorcaz, porque aquí no somos como esos cobardes.'
  const luis = entry('person', ['D. Luis', 'Luis'])
  const daoiz = entry('person', ['Luis Daoiz'])
  const santorcaz = entry('person', ['Luis de Santorcaz'])
  assert.equal(addAddressedForms([luis, daoiz, santorcaz], text), 2)
  assert.deepEqual(daoiz.forms, ['D. Luis Daoiz', 'Luis Daoiz'])
  assert.deepEqual(santorcaz.forms, ['D. Luis de Santorcaz', 'Luis de Santorcaz'])
  const books = [{ slug: 'c', units: [{ unit: '1', text }] }]
  const claims = [luis, daoiz, santorcaz].map((item, index) => ({ key: String(index), label: item.label, matchNames: item.forms }))
  assert.deepEqual(findNameClaims(books, claims).get('0'), [])
})
