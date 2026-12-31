#!/usr/bin/env node
// Copies a finished produced text with its measurement record into the repository:
//
//   node scripts/data/produced-text/publish-text.mjs --work <folder>
//
// writes reviewed-sources/produced-texts/<id>/
//   <id>.txt            the produced text (format: produced-text.mjs)
//   measurement.json    sources with URLs and rights, the readings, the number of disagreements
//                       and how they were decided, the pages checked word by word, the errors
//                       found, the character error rate, and the size and SHA-256 of the text
//   decisions.jsonl     every decision on a disagreement, with the readings it rests on
//   checked/<page>.txt  the checked pages as printed
//
// Refuses when the measured error rate is above 1 in 2,000 characters, when the checked sample
// is too small, when a disagreement is still open, or when the measurement is older than the text.

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseProducedText, producedTextCounts } from './produced-text.mjs'
import { openWorkspace, readJson, writeJson } from './workspace.mjs'

const workspace = await openWorkspace()
const { id } = workspace.work
const measurement = await readJson(workspace.file('out', 'measurement.json'), null)
if (!measurement) throw new Error('No measurement. Run measure-sample.mjs after checking the sample pages.')
if (!measurement.passes) throw new Error(`The text is not released: ${measurement.statement}; the bar is ${measurement.bar}${measurement.sampleLargeEnough ? '' : ', and the checked sample is too small'}.`)
const decisions = (await readFile(workspace.file('decisions.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
const last = new Map(decisions.map((decision) => [decision.id, decision]))
const open = [...last.values()].filter((decision) => decision.chosen === 'open')
if (open.length > 0) throw new Error(`${open.length} disagreements are still open (first: ${open[0].id}).`)
const textFile = workspace.file('out', `${id}.txt`)
const text = await readFile(textFile)
const parsed = parseProducedText(text.toString('utf8'))
if (!parsed.header['Character error rate']) throw new Error('The text does not carry its measured error rate. Run assemble-text.mjs again after measure-sample.mjs.')
const report = await readJson(workspace.file('out', 'assembly-report.json'))
if (report.pagesWithoutText.length > 0) throw new Error(`${report.pagesWithoutText.length} pages have no text in the assembled work.`)
if ((await stat(workspace.file('out', 'measurement.json'))).mtimeMs > (await stat(textFile)).mtimeMs) throw new Error('The measurement is newer than the text. Run assemble-text.mjs again so that the text carries it.')

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'reviewed-sources', 'produced-texts', id)
await mkdir(path.join(target, 'checked'), { recursive: true })
await copyFile(textFile, path.join(target, `${id}.txt`))
await copyFile(workspace.file('decisions.jsonl'), path.join(target, 'decisions.jsonl'))
for (const name of await readdir(workspace.file('checked'))) if (name.endsWith('.txt')) await copyFile(workspace.file('checked', name), path.join(target, 'checked', name))
const record = {
  ...measurement,
  text: { file: `${id}.txt`, bytes: text.length, sha256: createHash('sha256').update(text).digest('hex'), ...producedTextCounts(parsed) },
  headings: report.headings,
  pages: report.pages,
}
await writeJson(path.join(target, 'measurement.json'), record)
console.log(`${path.join(target, `${id}.txt`)}: ${text.length} bytes, SHA-256 ${record.text.sha256}, ${measurement.statement}`)
