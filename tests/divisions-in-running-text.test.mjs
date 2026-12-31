// A book that numbers its divisions in the running text ("2. There was a man named Thorvald")
// and names them only in its contents list is still read division by division.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #17946, Eirik the Red's Saga (Sephton).
const EIRIK_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 17946 ***

CONTENTS.


1. How Vifil, Gudrid's grandfather, came to Iceland.

2. Of Eirik the Red, and his discovery of Greenland.




[Olaf, who was called Olaf the White, was styled a warrior king. He
was the son of King Ingjald, the son of Helgi.]

Vifil was the name of a man who came to Iceland with Aud.

2. There was a man named Thorvald, the son of Asvald, the son of Ulf,
the son of Yxna-Thoris.

*** END OF THE PROJECT GUTENBERG EBOOK 17946 ***
`

test('a division can open on a line of its own text, and the book can begin past its contents list', () => {
  const parsed = parseGutenbergText(EIRIK_EXCERPT, {
    begins: /^\[Olaf, who was called Olaf the White/u,
    sections: [
      { pattern: /^\[Olaf, who was called Olaf the White/u, path: () => 'c1', opensText: true },
      { pattern: /^(\d{1,2})\. \S/u, path: (match) => `c${match[1]}`, opensText: true },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [['c1', 'Chapter 1', 2], ['c2', 'Chapter 2', 1]])
  assert.equal(parsed.books[0].units[0].text, '[Olaf, who was called Olaf the White, was styled a warrior king. He was the son of King Ingjald, the son of Helgi.]')
  assert.equal(parsed.books[1].units[0].text, '2. There was a man named Thorvald, the son of Asvald, the son of Ulf, the son of Yxna-Thoris.')
})
