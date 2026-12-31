#!/usr/bin/env node
// Counts a pinned chaptered-prose edition the way the resource validator will: its divisions in
// reading order, paragraphs, words, footnotes, printed metadata, one opening per division
// sample, and the digest of its division titles. It stops at a text that holds control characters,
// the mark of a file read in the wrong encoding. Run it after pin-prose-source.mjs saved the
// files (PIN_SAVE_DIR), the edition's row is in its Work file (server/corpus/works/<work id>.mjs)
// and write-work-index.mjs has listed that file, then copy what it prints into the row's
// spinePaths and the catalog entry's validator in the same file.
//
//   node scripts/data/measure-prose-edition.mjs <work id> <edition id> <folder of saved files>

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { chapteredDivisionDigest, chapteredProseStructure, parseChapteredEdition, strayControlCharacters } from '../../server/corpus/chaptered-prose.mjs'
import { historicalLiteratureEdition } from '../../server/corpus/historical-literature-works.mjs'

const [workId, editionId, folder] = process.argv.slice(2)
const edition = historicalLiteratureEdition(workId, editionId)
if (!edition) throw new Error(`${editionId} is not an edition of ${workId}.`)
const assets = new Map()
for (const assetId of edition.assetIds) assets.set(assetId, await readFile(join(folder, assetId)))
const parsed = parseChapteredEdition(edition, assets)
// A control character in the text is a letter lost to the wrong encoding, and nothing is counted.
const strays = strayControlCharacters(parsed)
if (strays.length > 0) {
  const first = strays.slice(0, 5).map((stray) => `${stray.character} in ${stray.division}, ${stray.where}`).join('; ')
  throw new Error(`${strays.length} control character${strays.length === 1 ? '' : 's'} in the parsed text (${first}). The edition's encoding is wrong: a Project Gutenberg "ISO-8859-1" file with œ or curled quotes is 'windows-1252'.`)
}
const structure = chapteredProseStructure(parsed)
const middle = parsed.books[Math.floor(parsed.books.length / 2)]
const last = parsed.books.at(-1)
const opening = (book, unit) => [book.slug, unit, book.units[unit - 1].text.slice(0, 40)]
console.log(JSON.stringify({
  spinePaths: structure.books,
  validator: {
    books: structure.books.length,
    firstBook: structure.books[0],
    lastBook: structure.books.at(-1),
    units: structure.units,
    words: structure.words,
    footnotes: structure.footnotes,
    divisionsSha256: chapteredDivisionDigest(parsed),
    title: parsed.edition.title,
    author: parsed.edition.author,
    translator: parsed.edition.translator,
    samples: [opening(parsed.books[0], 1), opening(middle, 1), opening(last, last.units.length)],
  },
  titles: parsed.books.map((book) => [book.slug, book.title]),
  dividers: parsed.dividers,
}, null, 2))
