// A table set line by line (a chronology, a list of names) reads line by line, not as one run of prose.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #12747, The Story of Grettir the Strong (Magnússon and Morris).
const GRETTIR_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 12747 ***

CHRONOLOGY OF THE STORY.

     872. The battle of Hafrsfirth.
     874. Begins the settlement of Iceland.
cca. 897. Thrand and Ufeigh Grettir settle Gnup-Wardsrape.
cca. 900. Onund Treefoot comes to Iceland.


CHAP. I.


There was a man named Onund, who was the son of Ufeigh Clubfoot, the
son of Ivar the Smiter; Onund was brother of Gudbiorg.

*** END OF THE PROJECT GUTENBERG EBOOK 12747 ***
`

test('a section marked as lines keeps each printed line, and the prose after it still runs on', () => {
  const parsed = parseGutenbergText(GRETTIR_EXCERPT, {
    sections: [
      { pattern: /^CHRONOLOGY OF THE STORY\.$/u, path: () => 'chronology', title: 'Chronology of the Story', lines: true },
      { pattern: /^CHAP\. I\.$/u, path: () => 'c1' },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => book.slug), ['chronology', 'c1'])
  assert.equal(parsed.books[0].units[0].text, '872. The battle of Hafrsfirth.\n874. Begins the settlement of Iceland.\ncca. 897. Thrand and Ufeigh Grettir settle Gnup-Wardsrape.\ncca. 900. Onund Treefoot comes to Iceland.')
  assert.equal(parsed.books[1].units[0].text, 'There was a man named Onund, who was the son of Ufeigh Clubfoot, the son of Ivar the Smiter; Onund was brother of Gudbiorg.')
  assert.equal('headingNotes' in parsed.books[0] || 'keepLines' in parsed.books[0], false)
})

// From Project Gutenberg eBook #44292, The Bruce (Mackenzie's edition): "BOOK I." heads the poem
// and, further on, the notes to it.
const BRUCE_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 44292 ***

BOOK I.


Storys to rede ar delitabill,
Suppos that thai be nocht bot fabill:

NOTES

_For fuller details of the more important works referred to see
Bibliographical List._


BOOK I.

4 _on gud maner._ The best expansion of this phrase as an expression of
Barbour’s ideal of style is in the _Alexander_:

*** END OF THE PROJECT GUTENBERG EBOOK 44292 ***
`

test('one heading can keep the lines of a poem and let the notes under the same heading run on', () => {
  const parsed = parseGutenbergText(BRUCE_EXCERPT, {
    sections: [
      { pattern: /^NOTES$/u, path: () => 'notes' },
      { pattern: /^BOOK I\.$/u, path: (_match, _part, count) => (count === 1 ? 'b1' : 'notes-to-book-1'), lines: (_match, _part, count) => count === 1 },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units[0].text]), [
    ['b1', 'Storys to rede ar delitabill,\nSuppos that thai be nocht bot fabill:'],
    ['notes', 'For fuller details of the more important works referred to see Bibliographical List.'],
    ['notes-to-book-1', '4 on gud maner. The best expansion of this phrase as an expression of Barbour’s ideal of style is in the Alexander:'],
  ])
})

// From Project Gutenberg eBook #49580, Wallace (Jamieson's edition): the poem's lines are set in
// from the margin, and so are the entries of the glossary, which are not verse.
const WALLACE_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 49580 ***

BUKE FYRST.


  Our antecessowris, that we suld of reide,
  And hald in mynde thar nobille worthi deid,

GLOSSARY

  Kyrkynfest, _feast given when a woman first goes to church after
    childbirth_.

*** END OF THE PROJECT GUTENBERG EBOOK 49580 ***
`

test('a section marked as running on is prose in a book whose indented lines are verse', () => {
  const parsed = parseGutenbergText(WALLACE_EXCERPT, {
    verseIndent: 2,
    sections: [
      { pattern: /^BUKE FYRST\.$/u, path: () => 'b1' },
      { pattern: /^GLOSSARY$/u, path: () => 'glossary', lines: false },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units[0].text]), [
    ['b1', 'Our antecessowris, that we suld of reide,\nAnd hald in mynde thar nobille worthi deid,'],
    ['glossary', 'Kyrkynfest, feast given when a woman first goes to church after childbirth.'],
  ])
})
