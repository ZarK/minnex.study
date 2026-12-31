#!/usr/bin/env node
// A reading of page images a few printed lines at a time, for small or closely set type that a
// vision model cannot read from the whole page: the page is cut into strips of printed lines
// (found as rows of ink in the image) and the model reads each strip and nothing else.
//
//   node scripts/data/produced-text/read-lines.mjs --work <folder> --as a|b [--source <id>] [--pages 12,13] [--redo]
//
// The model is readings.a or readings.b of work.json; readings.linesPerStrip (default 3) is the
// number of printed lines in a strip, and readings.note, when given, is added to the request as
// a description of how this edition is printed. Every line read gets the place of its printed
// line; when the model returns another number of lines than the strip holds, its lines share
// the place of the strip. Holds the graphics card lane lock while it runs.

import { execFile } from 'node:child_process'
import { access, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { imageSize, inkLines } from './page-layout.mjs'
import { readImage, transcriptionPrompt } from './vision-reader.mjs'
import { argument, openWorkspace, selectedPages, withGpuLock, writeJson } from './workspace.mjs'

const run = promisify(execFile)
const workspace = await openWorkspace()
const as = argument('as')
if (!['a', 'b'].includes(as)) throw new Error('Give --as a or --as b.')
const { readings = {}, language } = workspace.work
const model = argument('model', readings[as])
if (!model || model === true) throw new Error(`work.json names no model for reading ${as.toUpperCase()} (readings.${as}).`)
if (readings.a === readings.b) throw new Error('Reading A and reading B must come from different models.')
const perStrip = Number(argument('lines', readings.linesPerStrip ?? 3))
const pages = await selectedPages(workspace, 'pages', '.jpg')
const redo = argument('redo') === true
const prompt = (count) => [transcriptionPrompt(language), readings.note ?? '', `The image shows ${count === 1 ? 'one printed line' : `${count} printed lines`}.`].filter(Boolean).join('\n')

let seconds = 0
let read = 0
await withGpuLock(async () => {
  for (const id of pages) {
    const file = workspace.file(as, `${id}.json`)
    if (!redo && await access(file).then(() => true, () => false)) continue
    const image = workspace.file('pages', `${id}.jpg`)
    const size = await imageSize(image)
    const found = await inkLines(image, workspace.file(as, `${id}.pgm`))
    await rm(workspace.file(as, `${id}.pgm`), { force: true })
    const lines = []
    let pageSeconds = 0
    let truncated = false
    let unplaced = 0
    for (let first = 0; first < found.length; first += perStrip) {
      const boxes = found.slice(first, first + perStrip)
      const height = Math.max(...boxes.map((box) => box[3]))
      const top = Math.max(0, boxes[0][1] - Math.round(height * 0.3))
      const bottom = Math.min(size.height, boxes.at(-1)[1] + boxes.at(-1)[3] + Math.round(height * 0.3))
      const strip = workspace.file(as, `${id}-strip.jpg`)
      await run('vips', ['extract_area', image, strip, '0', String(top), String(size.width), String(bottom - top)])
      const reading = await readImage(strip, { model, language, prompt: prompt(boxes.length), maxTokens: 1500 })
      await rm(strip, { force: true })
      pageSeconds += reading.seconds
      truncated ||= reading.truncated
      const texts = reading.text.split('\n').map((text) => text.trim()).filter(Boolean)
      const placed = texts.length === boxes.length
      if (!placed) unplaced += 1
      const whole = [0, top, size.width, bottom - top]
      texts.forEach((text, index) => lines.push({ text, box: placed ? boxes[index] : whole, strip: first / perStrip + 1 }))
    }
    await writeJson(file, { page: id, reading: `vision model ${model} on strips of ${perStrip} printed lines of the page image`, model, seconds: pageSeconds, truncated, printedLines: found.length, stripsWithOtherLineCount: unplaced, lines })
    seconds += pageSeconds
    read += 1
    console.log(`${id}: ${found.length} printed lines, ${lines.length} read in ${pageSeconds.toFixed(1)} s${unplaced ? `, ${unplaced} strips with another number of lines` : ''}${truncated ? ' (a strip was cut short)' : ''}`)
  }
})
console.log(`${read} pages read by ${model}, ${read ? (seconds / read).toFixed(1) : 0} s per page`)
