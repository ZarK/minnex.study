import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #6967, Prescott's History of the Reign of Ferdinand and Isabella,
// volume 2, Part First, Chapter XVIII: the transcription numbers two notes 12, at their marks and
// again among the chapter's notes. The paragraphs are cut short; the marks and notes are whole.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK FERDINAND AND ISABELLA, VOL. 2 ***

CHAPTER XVIII.

poured forth by the choir of the royal chapel, as in commemoration of some
glorious victory. [12]

considerations of profit or policy, than to the prospect which they
unfolded of enlarging the boundaries of knowledge. [12]

as the West Indies, an appellation by which they are still recognized in
the titles of the Spanish. crown. [13]


FOOTNOTES

[12] Herrera, Indias Occidental., tom. i. dec. 1, lib. 2, cap. 3.--Muñoz,
Hist. del Nuevo-Mundo, lib. 4, sec. 15, 16, 17.--Fernando Colon, Hist. del
Almirante, ubi supra.

[12] In a letter, written soon after the admiral's return, Martyr
announces the discovery to his correspondent, Cardinal Sforza.

[13] Bernaldez, Reyes Católicos, MS., cap. 118.--Gallo, apud Muratori,
Rerum Ital. Script., tom. xxiii. p. 203.--Gomara, Hist. de las Indias,
cap. 18.


CHAPTER XIX.

We have now arrived at the period, when the history of Spain becomes
incorporated with that of the other states of Europe. [1]

A similar impulse was felt in the other countries of Europe. [12]


FOOTNOTES

[1] Ante, Part I. Chapter 7.

*** END OF THE PROJECT GUTENBERG EBOOK FERDINAND AND ISABELLA, VOL. 2 ***
`

const SECTIONS = [
  { pattern: /^FOOTNOTES$/u, notes: true, untilHeading: true },
  { pattern: /^CHAPTER ([IVX]+)\.$/u, path: (match) => `c-${match[1].toLowerCase()}` },
]

test('a number printed twice among a chapter’s marks and notes is two notes, in the order printed', () => {
  const parsed = parseGutenbergText(EXCERPT, { sections: SECTIONS, repeatedNoteNumbers: true })
  const [first, second, third] = parsed.books[0].units
  assert.equal(first.text, 'poured forth by the choir of the royal chapel, as in commemoration of some glorious victory.')
  assert.deepEqual(first.footnotes, ['Herrera, Indias Occidental., tom. i. dec. 1, lib. 2, cap. 3.—Muñoz, Hist. del Nuevo-Mundo, lib. 4, sec. 15, 16, 17.—Fernando Colon, Hist. del Almirante, ubi supra.'])
  assert.deepEqual(second.footnotes, ['In a letter, written soon after the admiral\'s return, Martyr announces the discovery to his correspondent, Cardinal Sforza.'])
  assert.equal(third.footnotes.length, 1)
  assert.match(third.footnotes[0], /^Bernaldez, Reyes Católicos/u)
})

test('a mark whose note the chapter does not print takes no note of a later chapter', () => {
  const parsed = parseGutenbergText(`${EXCERPT.replace('[12] In a letter, written soon after the admiral\'s return, Martyr\nannounces the discovery to his correspondent, Cardinal Sforza.\n\n', '')}`, { sections: SECTIONS, repeatedNoteNumbers: true })
  assert.equal(parsed.books[0].units[1].footnotes, undefined)
  assert.deepEqual(parsed.books[1].units.map((unit) => unit.footnotes), [['Ante, Part I. Chapter 7.'], undefined])
})
