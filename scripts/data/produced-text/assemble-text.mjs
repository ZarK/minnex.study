#!/usr/bin/env node
// Builds the produced text of a work from its resolved page texts.
//
//   node scripts/data/produced-text/assemble-text.mjs --work <folder>
//
// Reads text/<page>.txt of every source in the order of work.json (pages named in
// structure.leaveOutPages are skipped), and writes out/<id>.txt and out/assembly-report.json.
// Stops when a fetched page has no resolved text yet. The report lists the division headings
// found, to be held against the table of contents of the edition, the words divided at line
// ends whose joined form the book prints nowhere else, and footnotes whose mark was not found.

import { readFile, readdir, writeFile } from 'node:fs/promises'
import { assemblePages } from './assemble.mjs'
import { imageSize } from './page-layout.mjs'
import { formatProducedText, parseProducedText, producedTextCounts } from './produced-text.mjs'
import { openWorkspace, readJson, writeJson } from './workspace.mjs'

const workspace = await openWorkspace()
const { work } = workspace
const structure = work.structure ?? {}
const leaveOut = new Set(structure.leaveOutPages ?? [])
const fetched = (await readdir(workspace.file('a'))).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5))
const pages = []
const missing = []
for (const source of work.sources) {
  for (const id of fetched.filter((candidate) => candidate.startsWith(`${source.id}-`)).sort()) {
    if (leaveOut.has(id)) continue
    const text = await readFile(workspace.file('text', `${id}.txt`), 'utf8').catch(() => null)
    if (text === null) { missing.push(id); continue }
    const a = await readJson(workspace.file('a', `${id}.json`))
    // The page text keeps the lines of reading A, one for one, so each line has A's box.
    const lines = text.replace(/\n$/u, '').split('\n').map((line, index) => ({ text: line, box: a.lines[index]?.box ?? null }))
    pages.push({ id, width: (await imageSize(workspace.file('pages', `${id}.jpg`))).width, lines })
  }
}
if (missing.length > 0 && !process.argv.includes('--partial')) throw new Error(`${missing.length} pages have no resolved text yet (first: ${missing.slice(0, 5).join(', ')}). Resolve their disagreements, or name them in structure.leaveOutPages when they hold no text of the work.`)

const { divisions, report } = assemblePages(pages, structure)
const measurement = await readJson(workspace.file('out', 'measurement.json'), null)
const header = [
  ['Title', work.title],
  ['Author', work.author],
  ['Language', work.language],
  ['Edition', work.edition],
  ...work.sources.map((source) => ['Source', source.page ?? source.url]),
  ...(measurement ? [['Character error rate', measurement.statement]] : []),
]
const text = formatProducedText(header, divisions)
const counts = producedTextCounts(parseProducedText(text))
await writeFile(workspace.file('out', `${work.id}.txt`), text)
await writeJson(workspace.file('out', 'assembly-report.json'), { pages: pages.length, pagesWithoutText: missing, counts, ...report })
console.log(`${pages.length} pages -> out/${work.id}.txt: ${JSON.stringify(counts)}; ${report.headings.length} headings, ${report.unattestedJoins.length} joined words not printed elsewhere, ${report.footnotesWithoutMark.length} footnotes without a mark`)
