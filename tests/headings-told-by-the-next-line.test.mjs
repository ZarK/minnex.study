// A line that is a heading in one place and a line of the text in another ("A" over a glossary's
// title, and "A" over its first letter) is told apart by the line printed after it.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #49580, Wallace (Jamieson's edition in the reprint of 1869).
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 49580 ***

A

GLOSSARY

TO

_THE BRUCE_ AND _WALLACE_.


A

  A, _one_.

  Abad, _abode_, _delay_.

*** END OF THE PROJECT GUTENBERG EBOOK 49580 ***
`

test('a heading that names the line after it is a heading only there', () => {
  const parsed = parseGutenbergText(EXCERPT, {
    sections: [
      { pattern: /^A$/u, before: /^GLOSSARY$/u, skip: true },
      { pattern: /^THE BRUCE AND WALLACE\.$|^_THE BRUCE_ AND _WALLACE_\.$/u, path: () => 'glossary', title: 'A Glossary' },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.map((unit) => unit.text)]), [
    ['glossary', ['A', 'A, one.', 'Abad, abode, delay.']],
  ])
})
