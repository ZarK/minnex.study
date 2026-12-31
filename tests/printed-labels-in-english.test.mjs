import assert from 'node:assert/strict'
import test from 'node:test'

import { parseChapteredEdition, printedDivisionLabels } from '../server/corpus/chaptered-prose.mjs'

// From Project Gutenberg eBook #5186, The Kalevala in John Martin Crawford's English: the poem is
// divided into runes, not chapters.
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 5186 ***

RUNE I.

BIRTH OF WAINAMOINEN.

In primeval times, a maiden,
Beauteous Daughter of the Ether,
Passed for ages her existence
In the great expanse of heaven,

*** END OF THE PROJECT GUTENBERG EBOOK 5186 ***
`

const edition = (extra) => ({
  language: 'eng',
  format: 'gutenberg-text',
  textAssetId: 'text',
  assetIds: ['text'],
  sections: [{ pattern: /^RUNE ([IVXL]+)\.$/u, path: () => 'c1', title: (match) => `Rune ${match[1]}`, titled: (name) => name.replace(/\.$/u, ''), lines: true }],
  ...extra,
})
const assets = new Map([['text', Buffer.from(EXCERPT, 'utf8')]])

test('an English poem can be labelled by the divisions it prints', () => {
  assert.equal(printedDivisionLabels(parseChapteredEdition(edition({}), assets)), null)
  const labels = printedDivisionLabels(parseChapteredEdition(edition({ printedLabels: true }), assets))
  assert.deepEqual([...labels], [['c1', 'Rune I: BIRTH OF WAINAMOINEN']])
})
