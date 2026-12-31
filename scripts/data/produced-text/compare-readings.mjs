#!/usr/bin/env node
// Compares reading A and reading B of every page that has both and lists each disagreement
// with the crop of the page image that shows it.
//
//   node scripts/data/produced-text/compare-readings.mjs --work <folder> [--source <id>] [--pages 12,13]
//
// Writes compare/<page>.json and crops/<page>-<n>.jpg. A page whose readings differ so much
// that one of them must have lost its place is reported and gets no disagreement list: read it
// again (read-scan.mjs --redo --pages n, or with another model).

import { cropLines, imageSize, inkLines } from './page-layout.mjs'
import { compareReadings, disagreementLines } from './text-compare.mjs'
import { rm } from 'node:fs/promises'
import { openWorkspace, readJson, selectedPages, writeJson } from './workspace.mjs'

const workspace = await openWorkspace()
const pages = await selectedPages(workspace, 'b', '.json')
let total = 0
let words = 0
for (const id of pages) {
  const a = await readJson(workspace.file('a', `${id}.json`))
  const b = await readJson(workspace.file('b', `${id}.json`))
  const linesA = a.lines.map((line) => line.text)
  const linesB = b.lines.map((line) => line.text)
  const compared = compareReadings(linesA, linesB)
  const share = compared.agreed / Math.max(1, Math.max(compared.a.length, compared.b.length))
  if (b.truncated || (Math.max(compared.a.length, compared.b.length) > 20 && share < 0.6)) {
    await writeJson(workspace.file('compare', `${id}.json`), { page: id, usable: false, agreedShare: share, disagreements: [] })
    console.log(`${id}: the readings agree on only ${(share * 100).toFixed(0)}% of the words${b.truncated ? ' and reading B was cut short' : ''}. Read the page again.`)
    continue
  }
  const image = workspace.file('pages', `${id}.jpg`)
  const size = await imageSize(image)
  let boxSource = 'reading A'
  // The boxes of printed lines `from` to `to` of reading A.
  let boxesOf = (from, to) => a.lines.slice(from, to + 1).map((line) => line.box)
  if (a.lines.some((line) => !line.box)) {
    // Reading A has no positions: the lines of ink in the image stand in. When they are as many
    // as the lines read they are those lines; otherwise the nearest lines of ink with one more
    // above and below, so that the disputed line is surely in the crop.
    const found = await inkLines(image, workspace.file('crops', `${id}.pgm`))
    await rm(workspace.file('crops', `${id}.pgm`), { force: true })
    if (found.length === 0) boxesOf = null
    else if (found.length === linesA.length) boxesOf = (from, to) => found.slice(from, to + 1)
    else {
      const near = (line) => Math.round((line * (found.length - 1)) / Math.max(1, linesA.length - 1))
      boxesOf = (from, to) => found.slice(Math.max(0, near(from) - 1), near(to) + 2)
    }
    boxSource = boxesOf ? `lines of ink in the image (${found.length} found, ${linesA.length} read)` : 'none'
  }
  const disagreements = []
  for (const [index, disagreement] of compared.disagreements.entries()) {
    const [fromLine, toLine] = disagreementLines(compared.a, disagreement)
    const crop = `${id}-${String(index + 1).padStart(3, '0')}.jpg`
    // A page on which reading A has no line (a blank page, a plate) is shown whole.
    if (boxesOf) await cropLines(image, workspace.file('crops', crop), a.lines.length === 0 ? [[0, 0, size.width, size.height]] : boxesOf(fromLine, toLine), size, a.lines.length === 0 ? { scale: 1 } : {})
    const lineTokens = compared.a.map((token, tokenIndex) => ({ ...token, tokenIndex })).filter((token) => token.line >= fromLine && token.line <= toLine)
    const offset = lineTokens[0]?.tokenIndex ?? 0
    disagreements.push({
      id: `${id}-${String(index + 1).padStart(3, '0')}`,
      a: disagreement.a,
      b: disagreement.b,
      lines: [fromLine, toLine],
      // The words of reading A on the cropped lines and where the disputed run sits among them.
      lineWords: lineTokens.map((token) => token.text),
      runStart: disagreement.aStart - offset,
      runEnd: disagreement.aEnd - offset,
      aStart: disagreement.aStart,
      aEnd: disagreement.aEnd,
      crop: boxesOf ? crop : null,
    })
  }
  await writeJson(workspace.file('compare', `${id}.json`), { page: id, usable: true, boxes: boxSource, wordsA: compared.a.length, wordsB: compared.b.length, agreed: compared.agreed, disagreements })
  total += disagreements.length
  words += compared.a.length
  console.log(`${id}: ${compared.a.length} words, ${disagreements.length} disagreements`)
}
console.log(`${pages.length} pages, ${words} words, ${total} disagreements`)
