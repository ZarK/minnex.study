#!/usr/bin/env node
// Writes server/corpus/works/index.mjs, the list of the Works that have a file of their own in
// server/corpus/works/. Nothing else lists them: Reading, the Library catalog and the tests all read
// this index. Run it after adding a Work and after every merge of branches that added Works; the
// index is sorted, so two branches that ran it merge into the same file whichever came first.
//
//   node scripts/data/write-work-index.mjs           writes the index
//   node scripts/data/write-work-index.mjs --check   fails when the index is not what it would write
//
// Adding a Work touches only files of its own:
//
//   1. Pin its files. scripts/data/pin-prose-source.mjs writes server/corpus/sources/<name>-source.mjs
//      with every file's URL, size and SHA-256 (its header lists the source kinds). Set PIN_SAVE_DIR
//      to keep the downloaded files for step 3.
//   2. Write server/corpus/works/<work id>.mjs. It exports WORK, the row of the Work with its
//      editions, and RESOURCE, the catalog entry of the edition (or RESOURCES, a list, when the
//      editions of the Work download apart). The file is named after the Work's id, each edition's
//      resourceId names one of its catalog entries, and each entry's validator names its edition.
//      A Work already here in the same source format is the pattern to follow. Helpers that several
//      Works of one author or translator share live in server/corpus/works/shared/.
//   3. Run this script, then scripts/data/measure-prose-edition.mjs <work id> <edition id> <folder of
//      saved files>, and copy what it measured into the edition's spinePaths and the entry's
//      validator. Never write a count, a sample or a digest that was not measured.
//   4. Run tests/work-catalog.test.mjs. It holds every Work in the index to the same contract, so a
//      new Work needs no edit of a shared test; what only that Work can show goes in a test file of
//      its own.

import { readFile, readdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const WORKS_DIRECTORY = new URL('../../server/corpus/works/', import.meta.url)
const INDEX_FILE = new URL('index.mjs', WORKS_DIRECTORY)
const WORK_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/u

/** The index for the Work files of a folder, as text. */
export async function workIndexText(directory = WORKS_DIRECTORY) {
  const names = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs') && entry.name !== 'index.mjs')
    .map((entry) => entry.name.slice(0, -'.mjs'.length))
  const strays = names.filter((name) => !WORK_ID_RE.test(name))
  if (strays.length > 0) throw new Error(`A Work file is named after its Work id, in small letters, digits and hyphens: ${strays.join(', ')}.`)
  // Sorted by code unit, never by locale, so every machine writes the same file.
  names.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  const lines = names.map((name) => `export * as work_${name.replace(/-/gu, '_')} from './${name}.mjs'`)
  return `// Written by scripts/data/write-work-index.mjs from the Work files of this folder. Never edit it by\n// hand: run the script again after adding a Work or merging branches that added Works.\n\n${lines.join('\n')}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = await workIndexText()
  const count = text.split('\n').filter((line) => line.startsWith('export ')).length
  if (process.argv.includes('--check')) {
    const current = await readFile(INDEX_FILE, 'utf8').catch(() => '')
    if (current !== text) {
      console.error('server/corpus/works/index.mjs does not list the Work files of its folder. Run node scripts/data/write-work-index.mjs.')
      process.exit(1)
    }
    console.log(`The index lists all ${count} Works.`)
  } else {
    await writeFile(INDEX_FILE, text)
    console.log(`Wrote ${count} Works to server/corpus/works/index.mjs.`)
  }
}
