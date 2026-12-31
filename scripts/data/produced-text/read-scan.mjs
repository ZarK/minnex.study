#!/usr/bin/env node
// The second reading (B) of page images: a local vision model reads each whole page image and
// nothing else, so the reading is independent of the publisher's OCR layer (reading A).
//
//   node scripts/data/produced-text/read-scan.mjs --work <folder> [--source <id>] [--pages 12,13] [--model <name>] [--redo] [--as a]
//
// Without --pages every fetched page that has no reading B yet is read. Holds the graphics card
// lane lock while it runs.
//
// A scan whose publisher supplies no OCR layer gets both readings from vision models: reading A
// with --as a (model readings.a in work.json), reading B from a different model. The lines of
// such a reading A get their place on the page from the lines of ink in the image.
//
// Small type on a large page is read in strips: readings.linesPerStrip in work.json ({ "a": 4,
// "b": 5 }, or one number for both) cuts each page at its lines of ink into strips of that many
// lines, and the model reads one strip at a time at the full size of the scan. Different counts
// for A and B make the two readings cut the page at different places.

import { access, rm } from 'node:fs/promises'
import { cropLines, imageSize, inkLines } from './page-layout.mjs'
import { readImage } from './vision-reader.mjs'
import { argument, openWorkspace, selectedPages, withGpuLock, writeJson } from './workspace.mjs'

const workspace = await openWorkspace()
const as = argument('as', 'b')
if (!['a', 'b'].includes(as)) throw new Error('--as takes a or b.')
const model = argument('model', workspace.work.readings?.[as])
if (!model || model === true) throw new Error(`work.json names no model for reading ${as.toUpperCase()} (readings.${as}), and --model was not given.`)
if (as === 'a' && model === workspace.work.readings?.b) throw new Error('Reading A and reading B must come from different models.')
const pages = await selectedPages(workspace, 'pages', '.jpg')
const redo = argument('redo') === true
const perStripOf = workspace.work.readings?.linesPerStrip
const perStrip = Number((typeof perStripOf === 'object' ? perStripOf?.[as] : perStripOf) ?? 0)

/** One reading of a page: whole, or strip by strip when the work asks for strips. */
async function readPage(id) {
  const image = workspace.file('pages', `${id}.jpg`)
  const found = perStrip > 0 || as === 'a' ? await inkLines(image, workspace.file(as, `${id}.pgm`)) : []
  await rm(workspace.file(as, `${id}.pgm`), { force: true })
  if (!(perStrip > 0) || found.length === 0) {
    const reading = await readImage(image, { model, language: workspace.work.language })
    const lines = reading.text.split('\n').map((text) => ({ text: text.trim() })).filter((line) => line.text)
    // Boxes are given only when every line read has its line of ink.
    if (as === 'a') lines.forEach((line, index) => { line.box = found.length === lines.length ? found[index] : null })
    return { lines, seconds: reading.seconds, truncated: reading.truncated }
  }
  const size = await imageSize(image)
  const lines = []
  let seconds = 0
  let truncated = false
  for (let first = 0; first < found.length; first += perStrip) {
    const boxes = found.slice(first, first + perStrip)
    const strip = workspace.file(as, `${id}-strip.jpg`)
    await cropLines(image, strip, boxes, size, { scale: 1 })
    const reading = await readImage(strip, { model, language: workspace.work.language })
    await rm(strip, { force: true })
    const read = reading.text.split('\n').map((text) => ({ text: text.trim() })).filter((line) => line.text)
    // A line read gets the box of its line of ink when the strip was read line for line.
    read.forEach((line, index) => { line.box = read.length === boxes.length ? boxes[index] : null; line.strip = first / perStrip + 1 })
    lines.push(...read)
    seconds += reading.seconds
    truncated ||= reading.truncated
  }
  return { lines, seconds, truncated, strips: Math.ceil(found.length / perStrip), inkLines: found.length }
}
let seconds = 0
let read = 0
await withGpuLock(async () => {
  for (const id of pages) {
    const file = workspace.file(as, `${id}.json`)
    if (!redo && await access(file).then(() => true, () => false)) continue
    const reading = await readPage(id)
    const lines = reading.lines
    await writeJson(file, { page: id, reading: `vision model ${model} on the page image${reading.strips ? `, in strips of ${perStrip} lines` : ''}`, model, seconds: reading.seconds, truncated: reading.truncated, strips: reading.strips, inkLines: reading.inkLines, lines })
    seconds += reading.seconds
    read += 1
    console.log(`${id}: ${lines.length} lines in ${reading.seconds.toFixed(1)} s${reading.truncated ? ' (cut short: read this page again in two halves)' : ''}`)
  }
})
console.log(`${read} pages read by ${model}, ${read ? (seconds / read).toFixed(1) : 0} s per page`)
