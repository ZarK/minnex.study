import assert from 'node:assert/strict'
import test from 'node:test'

import { notesUnderMarks, parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

const SECTIONS = [
  { pattern: /^CHAPTER ([IVXL]+)\.$/u, path: (match) => `c-${match[1].toLowerCase()}` },
  { pattern: /^APPENDIX TO THE REIGN OF JAMES I\.\[\*\]$/u, path: () => 'appendix', title: 'Appendix to the Reign of James I.' },
]
const read = (excerpt) => parseGutenbergText(`*** START OF THIS PROJECT GUTENBERG EBOOK HISTORY OF ENGLAND ***\n\n${excerpt}\n*** END OF THIS PROJECT GUTENBERG EBOOK HISTORY OF ENGLAND ***\n`, { sections: SECTIONS, notesUnderParagraphs: true })

// From Project Gutenberg eBook #19211, Hume's History of England, Part A, Chapter I. The notes of a
// page stand under the paragraph the page ends in, each in brackets behind its stars; the second
// note of this page is typed with one star. The paragraphs are cut short; marks and notes are whole.
const BRACKETED = `CHAPTER I.

The south-east parts, however, of Britain had already, before the age
of Cæsar, made the first and most requisite step towards a civil
settlement; and the Britons, by tillage and agriculture, had there
increased to a great multitude.[*]

     [* Cæsar, lib. iv.]

these treasures they kept in woods and forests, secured by no other
guard than the terrors of their religion;[*] and this steady conquest
over human avidity may be regarded as more signal than their prompting
men to the most extraordinary and most violent efforts.

a violence which had never, in any
other instance, been practised by those tolerating conquerors.[**]

     [* Cæsar, lib. vi.]

     [* Sueton. in vita Claudii.]

Their governments, though monarchical,[*] were free, as well as those of
all the Celtic nations; and the common people seem even to have enjoyed
more liberty among them,[**] than among the nations of Gaul.

     [* Diod. Sic. lib. iv. Mela, lib. iii. cap. 6.
     Strabo, lib. iv.]

     [** Dion Cassius, lib. lxxv.]
`

test('the notes of a page go to the paragraphs above them that cite them', () => {
  const [first, second, third, fourth] = read(BRACKETED).books[0].units
  assert.equal(first.text, 'The south-east parts, however, of Britain had already, before the age of Cæsar, made the first and most requisite step towards a civil settlement; and the Britons, by tillage and agriculture, had there increased to a great multitude.')
  assert.deepEqual(first.footnotes, ['Cæsar, lib. iv.'])
  // The notes answer the marks in the order printed, whatever stars the typist gave the second.
  assert.match(second.text, /the terrors of their religion; and this steady conquest/u)
  assert.deepEqual(second.footnotes, ['Cæsar, lib. vi.'])
  assert.match(third.text, /those tolerating conquerors\.$/u)
  assert.deepEqual(third.footnotes, ['Sueton. in vita Claudii.'])
  assert.equal(fourth.text, 'Their governments, though monarchical, were free, as well as those of all the Celtic nations; and the common people seem even to have enjoyed more liberty among them, than among the nations of Gaul.')
  assert.deepEqual(fourth.footnotes, ['Diod. Sic. lib. iv. Mela, lib. iii. cap. 6. Strabo, lib. iv.', 'Dion Cassius, lib. lxxv.'])
  assert.equal(read(BRACKETED).books[0].units.length, 4)
})

// From eBook #19212, Part B, Chapter XII: the notes stand behind bare stars, and the fourth has no
// mark in the text. From eBook #19213, Part C, Chapter XXXIII: after four stars the signs are "v",
// "v*", which the typist sets in capitals under the text.
const BARE = `CHAPTER XII.

he desisted from his enterprise, and raised the
siege.[*] The count, elated with this success, marched to Lincoln; they shut themselves up
within the city, and resolved to act upon the defensive.[**] But the
knights, were made prisoners by the English.[***] So little blood was
shed in this important action.

     * M. Paris, p. 203

     ** Chron. Dunst vol. i. p. 81.

     *** M. Paris, p. 204, 205.

     **** Chron. de Mailr. p. 195.

Prince Lewis was informed of this fatal event while employed in the
siege of Dover.


CHAPTER XXXIII.

and the benefit of clergy was taken
from them in other particulars.[****] Every one
under forty was ordered to have a bow;[v] butts were ordered
to be erected in every parish;[v*] and every bowyer was ordered, for each
bow of yew which he made, to make two of elm.

     **** 22 Henry VIII. c. 14.

     v    3 Henry VIII. c. 3.

     V*   3 Henry VIII. c. 3.
`

test('notes behind bare stars, a note with no mark, and the signs after four stars', () => {
  const parsed = read(BARE)
  const [battle, lewis] = parsed.books[0].units
  assert.equal(battle.text, 'he desisted from his enterprise, and raised the siege. The count, elated with this success, marched to Lincoln; they shut themselves up within the city, and resolved to act upon the defensive. But the knights, were made prisoners by the English. So little blood was shed in this important action.')
  // The fourth note has no mark: it stays with the paragraph it stands under.
  assert.deepEqual(battle.footnotes, ['M. Paris, p. 203', 'Chron. Dunst vol. i. p. 81.', 'M. Paris, p. 204, 205.', 'Chron. de Mailr. p. 195.'])
  assert.equal(lewis.footnotes, undefined)
  const [bows] = parsed.books[1].units
  assert.equal(bows.text, 'and the benefit of clergy was taken from them in other particulars. Every one under forty was ordered to have a bow; butts were ordered to be erected in every parish; and every bowyer was ordered, for each bow of yew which he made, to make two of elm.')
  assert.deepEqual(bows.footnotes, ['22 Henry VIII. c. 14.', '3 Henry VIII. c. 3.', '3 Henry VIII. c. 3.'])
})

// From eBook #19212, Chapter XVI: eight marks and seven notes, the note of the fifth mark lost.
// From eBook #19214, Part D: the note of a heading.
const LOST = `CHAPTER XVI.

first[*] year, in the thirteenth year,[**] in the
fourteenth,[***] in the twentieth.[****]

     * Rymer, vol. iv. p. 363.

     ** Rymer, vol. iv. p. 363.

     **** Rymer, vol. iv. p. 574.


APPENDIX TO THE REIGN OF JAMES I.[*]

     * This history of the house of Stuart was written and
     published by the author before the history of the house of
     Tudor.

It may not be improper, at this period, to make a pause.
`

test('a mark whose note is lost keeps its stars, and the note of a heading goes to its first paragraph', () => {
  const parsed = read(LOST)
  assert.equal(parsed.books[0].units[0].text, 'first year, in the thirteenth year, in the fourteenth,[***] in the twentieth.')
  assert.deepEqual(parsed.books[0].units[0].footnotes, ['Rymer, vol. iv. p. 363.', 'Rymer, vol. iv. p. 363.', 'Rymer, vol. iv. p. 574.'])
  assert.equal(parsed.books[1].title, 'Appendix to the Reign of James I.')
  assert.deepEqual(parsed.books[1].units.map((unit) => [unit.text, unit.footnotes]), [['It may not be improper, at this period, to make a pause.', ['This history of the house of Stuart was written and published by the author before the history of the house of Tudor.']]])
})

test('which mark each note of a group answers', () => {
  assert.deepEqual(notesUnderMarks(['*', '**'], ['*', '*']), [0, 1])
  assert.deepEqual(notesUnderMarks(['*', '*', '**'], ['*', '**']), [1, 2])
  assert.deepEqual(notesUnderMarks(['*', '**'], ['*', '**', '***']), [0, 1, -1])
  assert.deepEqual(notesUnderMarks([], ['*']), [-1])
})
