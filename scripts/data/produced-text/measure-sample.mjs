#!/usr/bin/env node
// The measured character error rate of a produced text, from pages checked word by word
// against the page image.
//
//   node scripts/data/produced-text/measure-sample.mjs --work <folder> --choose 12
//       names 12 pages spread evenly over the pages that have text
//   node scripts/data/produced-text/measure-sample.mjs --work <folder> --sheets --pages 60 [--source <id>]
//       cuts the page image into strips of six lines (sheets/<page>-<n>.jpg) and prints the
//       text of each strip, and writes checked/<page>.txt as a copy of the page text
//       (of reading A while the page has no resolved text yet).
//       The checker reads every strip beside its lines, word by word, and corrects
//       checked/<page>.txt until it prints exactly what the image shows.
//   node scripts/data/produced-text/measure-sample.mjs --work <folder>
//       counts the character errors of text/<page>.txt against checked/<page>.txt for every
//       checked page and writes out/measurement.json
//
// The rate is errors / characters of the checked pages, both in the normal form of
// text-compare.mjs. The bar is 1 error in 2,000 characters; a sample under 20,000 characters
// is reported as too small to release on.

import { execFile } from 'node:child_process'
import { access, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { imageSize } from './page-layout.mjs'
import { PRODUCED_TEXT_BAR, PRODUCED_TEXT_SMALLEST_SAMPLE } from './produced-text.mjs'
import { characterErrors, normalLine } from './text-compare.mjs'
import { argument, openWorkspace, readJson, selectedPages, writeJson } from './workspace.mjs'

const run = promisify(execFile)
const BAR = PRODUCED_TEXT_BAR
const SMALLEST_SAMPLE = PRODUCED_TEXT_SMALLEST_SAMPLE
const workspace = await openWorkspace()

async function pageLines(folder, id) {
  return (await readFile(workspace.file(folder, `${id}.txt`), 'utf8')).replace(/\r\n/gu, '\n').replace(/\n$/u, '').split('\n')
}

if (argument('choose')) {
  const count = Number(argument('choose'))
  const pages = (await readdir(workspace.file('text'))).filter((name) => name.endsWith('.txt')).map((name) => name.slice(0, -4)).sort()
  const chosen = Array.from({ length: Math.min(count, pages.length) }, (_, index) => pages[Math.floor((index + 0.5) * pages.length / Math.min(count, pages.length))])
  console.log(chosen.join(' '))
  process.exit(0)
}

if (argument('sheets')) {
  for (const id of await selectedPages(workspace, 'a', '.json')) {
    const a = await readJson(workspace.file('a', `${id}.json`))
    // The draft to correct is the resolved page text, or reading A while the page has none yet.
    const resolved = await access(workspace.file('text', `${id}.txt`)).then(() => true, () => false)
    const lines = resolved ? await pageLines('text', id) : a.lines.map((line) => normalLine(line.text))
    const image = workspace.file('pages', `${id}.jpg`)
    const size = await imageSize(image)
    const checked = workspace.file('checked', `${id}.txt`)
    if (!(await access(checked).then(() => true, () => false))) await writeFile(checked, `${lines.join('\n')}\n`)
    for (let first = 0, sheet = 1; first < lines.length; first += 6, sheet += 1) {
      const boxes = a.lines.slice(first, first + 6).map((line) => line.box).filter(Boolean)
      const file = workspace.file('sheets', `${id}-${sheet}.jpg`)
      if (boxes.length > 0) {
        // A strip runs from the foot of the strip before it to its own last line, so that a
        // line the first reading missed between two lines is still in view.
        const previous = first > 0 ? a.lines[first - 1].box : null
        const top = first === 0 ? 0 : Math.max(0, previous[1] + previous[3] - 10)
        const isLast = first + 6 >= lines.length
        const bottom = isLast ? size.height : Math.min(size.height, Math.max(...boxes.map((box) => box[1] + box[3])) + 24)
        await run('vips', ['extract_area', image, `${file}.v`, '0', String(Math.min(top, size.height - 10)), String(size.width), String(Math.max(10, Math.min(bottom, size.height) - Math.min(top, size.height - 10)))])
        await run('vips', ['copy', `${file}.v`, file])
        await rm(`${file}.v`, { force: true })
      }
      console.log(`--- ${file}`)
      lines.slice(first, first + 6).forEach((line, index) => console.log(`${String(first + index + 1).padStart(2)}  ${line}`))
    }
  }
  process.exit(0)
}

const checkedPages = (await readdir(workspace.file('checked'))).filter((name) => name.endsWith('.txt')).map((name) => name.slice(0, -4)).sort()
if (checkedPages.length === 0) throw new Error('No checked pages. Make the sheets of the sample pages with --sheets and correct checked/<page>.txt against them.')
const pages = []
for (const id of checkedPages) pages.push({ page: id, ...characterErrors(await pageLines('text', id), await pageLines('checked', id)) })
const errors = pages.reduce((sum, page) => sum + page.errors, 0)
const characters = pages.reduce((sum, page) => sum + page.characters, 0)
const rate = errors / characters
const statement = errors === 0
  ? `${errors} errors in ${characters} characters on ${pages.length} pages checked word by word against the scan`
  : `1 in ${Math.round(characters / errors)} (${errors} errors in ${characters} characters on ${pages.length} pages checked word by word against the scan)`
const compared = []
for (const name of await readdir(workspace.file('compare'))) if (name.endsWith('.json')) compared.push(await readJson(workspace.file('compare', name)))
// How the disagreements stand in decisions.jsonl: the last decision for each one counts.
const last = new Map()
for (const line of (await readFile(workspace.file('decisions.jsonl'), 'utf8').catch(() => '')).split('\n')) if (line.trim()) { const decision = JSON.parse(line); last.set(decision.id, decision) }
const decided = { a: 0, b: 0, other: 0, open: 0, byCropReadings: 0, byEye: 0 }
for (const page of compared) {
  for (const disagreement of page.disagreements) {
    const decision = last.get(disagreement.id)
    const stands = decision && decision.a === disagreement.a && decision.b === disagreement.b && decision.chosen !== 'open'
    decided[stands ? decision.chosen : 'open'] += 1
    if (stands) decided[decision.by.startsWith('seen on the page image') ? 'byEye' : 'byCropReadings'] += 1
  }
}
const measurement = {
  work: workspace.work.id,
  title: workspace.work.title,
  edition: workspace.work.edition,
  sources: workspace.work.sources.map(({ id, kind, url, page, rights, sha256 }) => ({ id, kind, url, page, rights, sha256 })),
  readings: {
    a: [...new Set((await Promise.all(compared.map((page) => readJson(workspace.file('a', `${page.page}.json`))))).map((page) => page.reading))],
    b: `vision model ${workspace.work.readings.b} on the page image`,
    third: workspace.work.readings.third,
  },
  pagesCompared: compared.length,
  wordsCompared: compared.reduce((sum, page) => sum + (page.wordsA ?? 0), 0),
  disagreements: compared.reduce((sum, page) => sum + page.disagreements.length, 0),
  decided,
  checkedPages: pages,
  errors,
  errorsWithoutSpaces: pages.reduce((sum, page) => sum + page.errorsWithoutSpaces, 0),
  characters,
  characterErrorRate: rate,
  statement,
  bar: `1 in ${BAR}`,
  sampleLargeEnough: characters >= SMALLEST_SAMPLE,
  passes: rate <= 1 / BAR && characters >= SMALLEST_SAMPLE,
  measured: new Date().toISOString().slice(0, 10),
}
await writeJson(workspace.file('out', 'measurement.json'), measurement)
console.log(`${statement}. Bar 1 in ${BAR}: ${rate <= 1 / BAR ? 'met' : 'NOT met'}${characters >= SMALLEST_SAMPLE ? '' : `; the sample is under ${SMALLEST_SAMPLE} characters, too small to release on`}.`)
for (const page of pages) console.log(`  ${page.page}: ${page.errors} errors in ${page.characters} characters`)
