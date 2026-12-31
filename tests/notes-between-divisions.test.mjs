import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #77660, Os Lusiadas (The Lusiads), Englished by Richard Francis
// Burton, volume 1: the footnotes of each canto stand at its end, and the next canto follows them.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 77660 ***

CANTO I.

  The feats of Arms, and famed heroick Host,              1
      from occidental Lusitanian strand,
      who o’er the waters ne’er by seaman crost,
      farèd beyond the Taprobáne-land,[1]

  And you, my Tagian Nymphs,[2] who have create           4
      in me new purpose with new genius firing;


CANTO I. ENDNOTES.

[1: Ceylon.]

[2: The “Tagides” are the Poet’s Muses.]


CANTO II.

  And now the Planet-lamp of clearest ray,                1
      distinguishing the hours as they fly,

*** END OF THE PROJECT GUTENBERG EBOOK 77660 ***
`

test('notes at the end of a division stop at the next division', () => {
  const parsed = parseGutenbergText(EXCERPT, {
    sections: [
      { pattern: /^CANTO [IVX]+\. ENDNOTES\.$/u, notes: true, untilHeading: true },
      { pattern: /^CANTO ([IVX]+)\.$/u, path: (match) => `canto-${match[1].toLowerCase()}`, lines: true },
    ],
  })
  assert.deepEqual(parsed.books.map((book) => book.slug), ['canto-i', 'canto-ii'])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.footnotes), [['Ceylon.'], ['The “Tagides” are the Poet’s Muses.']])
  assert.equal(parsed.books[0].units[0].text.split('\n').at(-1), 'farèd beyond the Taprobáne-land,')
  assert.deepEqual(parsed.books[1].units.map((unit) => unit.text), ['And now the Planet-lamp of clearest ray, 1\ndistinguishing the hours as they fly,'])
})

// From volume 2 (eBook #77661): one note is cited twice in its stanza, as 132a and 132b.
const TWICE_CITED = `*** START OF THE PROJECT GUTENBERG EBOOK 77661 ***

MANUSCRIPT NO. 1.

  “He gaineth now the Porte inexpugnable      2
  Whereof the Traitor-Count[132a] first oped the gate,
  T’ avenge him of the love inevitable
  Fired in Rodrigo’s[132b] heart by hand of Fate.


REJECTED STANZAS ENDNOTES.

[132: Count Julian and Roderick the Goth.]

*** END OF THE PROJECT GUTENBERG EBOOK 77661 ***
`

test('a mark the edition rewrites still finds its note', () => {
  const parsed = parseGutenbergText(TWICE_CITED, {
    characters: [[/\[132a\]/u, '[132]'], [/\[132b\]/u, '']],
    sections: [
      { pattern: /^REJECTED STANZAS ENDNOTES\.$/u, notes: true, untilHeading: true },
      { pattern: /^MANUSCRIPT NO\. 1\.$/u, path: () => 'manuscript-1', lines: true },
    ],
  })
  assert.deepEqual(parsed.books[0].units, [{
    unit: '1',
    text: '“He gaineth now the Porte inexpugnable 2\nWhereof the Traitor-Count first oped the gate,\nT’ avenge him of the love inevitable\nFired in Rodrigo’s heart by hand of Fate.',
    footnotes: ['Count Julian and Roderick the Goth.'],
  }])
})
