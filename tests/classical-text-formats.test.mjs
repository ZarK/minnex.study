// What the classical shelf needed of Project Gutenberg plain text, each read from an excerpt of
// the real pinned file: a second work bound in the same volume is left out whole, and a note
// whose mark the transcription numbers wrongly is not lost.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { WORK as GALLIC_WAR } from '../server/corpus/works/caesar-gallic-war.mjs'
import { WORK as DIO } from '../server/corpus/works/cassius-dio-roman-history.mjs'
import { WORK as SALLUST } from '../server/corpus/works/sallust-catiline-jugurtha.mjs'

const text = (name) => readFileSync(new URL(`./fixtures/classical/${name}`, import.meta.url), 'latin1')
const words = (parsed) => parsed.books.flatMap((book) => book.units.map((unit) => unit.text)).join('\n')

test('Gutenberg text: a work bound in the same volume is left out, in the contents and in the text', () => {
  const parsed = parseGutenbergText(text('caesar-commentaries-excerpt.txt'), { sections: GALLIC_WAR.editions[0].sections })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.length]), [['introduction', 2], ['b1', 1], ['b8', 3]])
  assert.ok(parsed.books[1].units[0].text.startsWith('I.—All Gaul is divided into three parts'))
  assert.ok(parsed.books[2].units.at(-1).text.endsWith('rather than have recourse to arms.'))
  assert.ok(!words(parsed).includes('When Caesar\'s letter was delivered to the consuls'))
  assert.ok(!words(parsed).includes('The numerals refer to the book'))
})

test('Gutenberg text: a note no mark cites stays with the note before it', () => {
  const { sections, strayNotes } = SALLUST.editions[0]
  const parsed = parseGutenbergText(text('sallust-excerpt.txt'), { sections, strayNotes })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.length]), [['conspiracy-of-catiline', 1], ['chronology', 1]])
  const notes = parsed.books[0].units[0].footnotes
  assert.equal(notes.length, 4)
  assert.deepEqual(notes.map((note) => note.slice(0, 22)), ['All the ablest centuri', 'Veterans—Evocatos. Som', 'Into the foremost rank', 'A certain officer of F'])
  assert.ok(!/\[\d+\]/u.test(parsed.books[0].units[0].text))
  // Without it the note the transcription leaves uncited is lost.
  const lossy = parseGutenbergText(text('sallust-excerpt.txt'), { sections })
  assert.equal(lossy.books[0].units[0].footnotes.length, 3)
})

// Dio's Rome, each excerpt read as its volume is read: notes set in square brackets where the page
// has them beside the text or under it, and the chapter numbers of the margin.
const dioVolume = (number) => {
  const { assetId: _assetId, encoding: _encoding, ...own } = DIO.editions[0].volumes[number - 1]
  return { leaveOut: DIO.editions[0].leaveOut, bracketedNotes: DIO.editions[0].bracketedNotes, ...own }
}

test('Gutenberg text: a note set in brackets beside the text is a note of its paragraph', () => {
  const parsed = parseGutenbergText(text('dio-volume-5-excerpt.txt'), dioVolume(5))
  assert.deepEqual(parsed.books.map((division) => [division.slug, division.title, division.units.length]), [['b61', 'Book 61', 3]])
  const [argument, opening, montanus] = parsed.books[0].units
  assert.equal(argument.text, 'Nero seizes the sovereignty (chapters 1, 2).')
  assert.ok(opening.text.startsWith('—1— At the death of Claudius the leadership on most just principles belonged to Britannicus'))
  assert.deepEqual(opening.footnotes, ['A.D. 54 (a.u. 807)'])
  assert.ok(montanus.text.includes('that a certain Julius Montanus, a senator, enraged on his wife\'s account, fell upon this reveler'))
  assert.ok(montanus.text.startsWith('—9— At one spectacle men on horseback overcame bulls'))
  assert.deepEqual(montanus.footnotes, ['A.D. 56 (a.u. 809)', 'C. Iulius Montanus C.F. (Cp. Suetonius, Life of Nero, chapter 60).'])
  assert.ok(!/Sidenote|Footnote|\[/u.test(words(parsed)))
})

test('Gutenberg text: a date set on a line of its own goes to the paragraph under it, and a note of several paragraphs is one note', () => {
  const parsed = parseGutenbergText(text('dio-volume-2-excerpt.txt'), dioVolume(2))
  assert.deepEqual(parsed.books.map((division) => [division.slug, division.units.length]), [['b36', 4]])
  const [argument, marker, first, eighteenth] = parsed.books[0].units
  assert.equal(argument.text, 'Metellus subdues Crete by force (chapters 1, 2)')
  assert.ok(argument.footnotes[0].startsWith('As far as chapter 20 this argument of Leunclavius'))
  assert.equal(marker.text, '(BOOK 36, BOISSEVAIN.)')
  assert.ok(first.text.startsWith('—1— ... and because he had enjoyed the extremes of fortune'))
  assert.deepEqual(first.footnotes, ['B.C. 69 (a.u. 685)'])
  assert.ok(eighteenth.text.startsWith('—18— ... he spares. In his eagerness for supremacy'))
  assert.ok(eighteenth.text.includes('put to death the Cilicians, his followers. —19— Octavius, incensed at this'))
  assert.equal(eighteenth.footnotes.length, 1)
  const paragraphs = eighteenth.footnotes[0].split('\n\n')
  assert.equal(paragraphs.length, 3)
  assert.ok(paragraphs[0].startsWith('The subject must be Quintus Caecilius Metellus.'))
  assert.ok(paragraphs[1].startsWith('"And [Metellus] subjugated the entire island'))
  assert.ok(paragraphs[2].endsWith('is after 17, instead of before it.'))
  assert.ok(!words(parsed).includes('subjugated the entire island'))
})

test('Gutenberg text: volumes read with their own headings, and a half-title names the part under it', () => {
  const parsed = parseGutenbergText(text('dio-volume-1-excerpt.txt'), dioVolume(1))
  assert.deepEqual(parsed.books.map((division) => [division.slug, division.units.length]), [['original-arrangement', 1], ['epitome/b1', 1], ['epitome/b2', 1]])
  assert.deepEqual(parsed.dividers, [['epitome', 'An Epitome of the Lost Books I–XXI of Dio as found in the Chronicon of Ioannes Zonaras']])
  assert.ok(parsed.books[1].units[0].text.startsWith('VII, 1.—Æneas after the Trojan war came to the Aborigines'))
  assert.deepEqual(parsed.books[1].units[0].footnotes, ['FRAG. 1'])
  const second = parsed.books[2].units[0]
  assert.ok(second.text.includes('decided to dwell together in one city. BUT AS EACH CLUNG TO HIS OWN TOWN'))
  assert.ok(second.text.includes('As neither one would yield it to the other, THEY ARRANGED TO HAVE A CONTEST'))
  assert.deepEqual(second.footnotes, ['B.C. 672 (a.u. 82)', 'FRAG. 6^2', 'FRAG. 6^2', 'FRAG. 6^2'])
})
