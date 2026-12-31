#!/usr/bin/env node
// Resolves every disagreement between reading A and reading B against the page image.
//
//   node scripts/data/produced-text/resolve-disagreements.mjs --work <folder> [--source <id>] [--pages 12,13] [--again]
//   node scripts/data/produced-text/resolve-disagreements.mjs --work <folder> --decide <id> --choose a|b|text [--text "<words>"] --note "<what the crop shows>"
//   node scripts/data/produced-text/resolve-disagreements.mjs --work <folder> --open
//
// For each disagreement two further vision models, both different from the models of readings A
// and B, read the crop of the disputed lines without seeing either reading. The decision rule:
//   1. both print the same words there  -> those words (A's, B's, or another wording)
//   2. anything else                    -> open: a person or agent looks at the crop and decides
//      with --decide. The words given with --decide must be what the crop shows.
//   3. a full stop or raised dot at a line end where A or B has a hyphen is decided by eye.
// With --again the crops of the open disagreements are read once more. Every decision is appended
// to decisions.jsonl with the readings it rests on; the last one for a disagreement counts. A
// page gets its text (text/<page>.txt) only when all its disagreements are decided.

import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { bestLines, normalLine, pageTokens, settleDisagreement, variantAt } from './text-compare.mjs'
import { readImage } from './vision-reader.mjs'
import { argument, openWorkspace, readJson, selectedPages, withGpuLock, writeJson } from './workspace.mjs'

const workspace = await openWorkspace()
const decisionsFile = workspace.file('decisions.jsonl')

async function loadDecisions() {
  const text = await readFile(decisionsFile, 'utf8').catch((error) => { if (error.code === 'ENOENT') return ''; throw error })
  const decisions = new Map()
  // A later decision for the same disagreement replaces an earlier one; both stay in the file.
  for (const line of text.split('\n')) if (line.trim()) { const decision = JSON.parse(line); decisions.set(decision.id, decision) }
  return decisions
}

/** The decision for a disagreement; one made for other words (the page was compared again) does not count. */
function decisionOf(decisions, disagreement) {
  const decision = decisions.get(disagreement.id)
  return decision && decision.a === disagreement.a && decision.b === disagreement.b ? decision : null
}

async function record(decisions, decision) {
  decisions.set(decision.id, decision)
  await appendFile(decisionsFile, `${JSON.stringify(decision)}\n`)
}

function decide(disagreement, chosen, text, by, readings) {
  return { id: disagreement.id, a: disagreement.a, b: disagreement.b, chosen, text, by, readings, crop: disagreement.crop, at: new Date().toISOString() }
}

async function pagesWithDisagreements() {
  const pages = []
  for (const id of await selectedPages(workspace, 'compare', '.json')) {
    const compared = await readJson(workspace.file('compare', `${id}.json`))
    if (compared.usable) pages.push(compared)
  }
  return pages
}

/** The page text: reading A with every disputed run replaced by the decided words, on A's lines. */
async function writePageText(compared, decisions) {
  if (compared.disagreements.some((disagreement) => (decisionOf(decisions, disagreement)?.chosen ?? 'open') === 'open')) return false
  const a = await readJson(workspace.file('a', `${compared.page}.json`))
  const tokens = pageTokens(a.lines.map((line) => line.text))
  // A page on which reading A has no line still gets one line, for words decided to stand there.
  const lines = a.lines.length > 0 ? a.lines.map(() => []) : [[]]
  let next = 0
  for (const disagreement of [...compared.disagreements, null]) {
    const until = disagreement ? disagreement.aStart : tokens.length
    for (; next < until; next += 1) lines[tokens[next].line].push(tokens[next].text)
    if (!disagreement) break
    const words = (decisions.get(disagreement.id).text ?? '').split(' ').filter(Boolean)
    const [firstLine, lastLine] = disagreement.lines
    // A run that crosses a line end is divided where the decided words end a line with a hyphen,
    // or else where reading A divided it, so that the word divided there is joined later.
    let onFirstLine = words.length
    if (lastLine > firstLine && disagreement.aEnd > disagreement.aStart) {
      const hyphen = words.findIndex((word) => word.length > 1 && word.endsWith('-'))
      const ofA = tokens.slice(disagreement.aStart, disagreement.aEnd).filter((token) => token.line === firstLine).length
      onFirstLine = hyphen >= 0 ? hyphen + 1 : Math.min(words.length, ofA)
    }
    lines[firstLine].push(...words.slice(0, onFirstLine))
    lines[lastLine].push(...words.slice(onFirstLine))
    next = disagreement.aEnd
  }
  await writeFile(workspace.file('text', `${compared.page}.txt`), `${lines.map((words) => words.join(' ')).join('\n')}\n`)
  return true
}

async function thirdReading(disagreement, model) {
  const reading = await readImage(workspace.file('crops', disagreement.crop), { model, language: workspace.work.language, maxTokens: 2000 })
  const words = bestLines(reading.text.split('\n'), disagreement.lineWords, disagreement.lines[1] - disagreement.lines[0] + 1)
  return { model, line: words.join(' '), variant: variantAt(disagreement.lineWords, disagreement.runStart, disagreement.runEnd, words), seconds: reading.seconds, truncated: reading.truncated }
}

const decisions = await loadDecisions()

if (argument('decide')) {
  const id = argument('decide')
  const compared = await readJson(workspace.file('compare', `${id.replace(/-\d+$/u, '')}.json`))
  const disagreement = compared.disagreements.find((candidate) => candidate.id === id)
  if (!disagreement) throw new Error(`No disagreement ${id}. List the open ones with --open.`)
  const choice = argument('choose')
  const note = argument('note')
  if (!['a', 'b', 'text'].includes(choice) || !note || note === true) throw new Error('Give --choose a, b or text, and --note with what the crop shows.')
  const text = choice === 'a' ? disagreement.a : choice === 'b' ? disagreement.b : normalLine(String(argument('text', '')))
  const earlier = decisionOf(decisions, disagreement)
  await record(decisions, decide(disagreement, choice === 'text' ? 'other' : choice, text, `seen on the page image: ${note}`, earlier?.readings ?? []))
  await writePageText(compared, decisions)
  console.log(`${id}: "${text}"`)
  process.exit(0)
}

const pages = await pagesWithDisagreements()

if (argument('open')) {
  for (const compared of pages) {
    for (const disagreement of compared.disagreements) {
      const decision = decisionOf(decisions, disagreement)
      if (decision && decision.chosen !== 'open') continue
      console.log(JSON.stringify({ id: disagreement.id, a: disagreement.a, b: disagreement.b, others: (decision?.readings ?? []).map((reading) => reading.variant), crop: disagreement.crop ? workspace.file('crops', disagreement.crop) : null, lineA: disagreement.lineWords.join(' ') }))
    }
  }
  process.exit(0)
}

const [third, fourth] = workspace.work.readings?.third ?? []
if (!third || !fourth) throw new Error('work.json must name two models for the crop readings (readings.third), both different from the models of readings A and B.')
if ([third, fourth].some((model) => [workspace.work.readings.a, workspace.work.readings.b].includes(model)) || third === fourth) throw new Error('The crop readings must come from two different models, neither of them the model of reading A or reading B.')

// With --again the crops of the open disagreements are read once more.
const again = argument('again') === true
const byEye = (decision) => Boolean(decision?.by.startsWith('seen on the page image'))

/** What the readings of a crop decide: a decision, 'read' when a reading is still missing, or null. */
function settle(disagreement, readings) {
  const first = readings.find((reading) => reading.model === third)
  const second = readings.find((reading) => reading.model === fourth)
  if (!first || !second) return 'read'
  const settled = settleDisagreement(disagreement, first.variant, second.variant)
  return settled && { ...settled, by: `third (${third}) and fourth (${fourth}) readings agree${settled.chosen === 'other' ? ' with each other' : ` with ${settled.chosen.toUpperCase()}`}` }
}

// Recorded readings are placed on the line again and the rule is applied to them again, so a crop
// is read once by each model and a decision never rests on an older rule. What was decided by eye
// stays. A reading that came back empty or cut short is no reading.
const pending = []
for (const compared of pages) {
  for (const disagreement of compared.disagreements) {
    const decision = decisionOf(decisions, disagreement)
    if (byEye(decision)) continue
    const readings = again && decision?.chosen === 'open' ? [] : (decision?.readings ?? []).filter((reading) => [third, fourth].includes(reading.model) && reading.line !== '' && !reading.truncated).map((reading) => ({ ...reading, variant: variantAt(disagreement.lineWords, disagreement.runStart, disagreement.runEnd, reading.line.split(' ').filter(Boolean)) }))
    pending.push([disagreement, readings])
  }
}
const toRead = (model) => pending.filter(([disagreement, readings]) => disagreement.crop && settle(disagreement, readings) === 'read' && !readings.some((reading) => reading.model === model))
let seconds = 0
let crops = 0
if (toRead(third).length + toRead(fourth).length > 0) {
  await withGpuLock(async () => {
    for (const model of [third, fourth]) {
      for (const [disagreement, readings] of toRead(model)) {
        const reading = await thirdReading(disagreement, model)
        seconds += reading.seconds
        crops += 1
        readings.push(reading)
      }
    }
  })
}
for (const [disagreement, readings] of pending) {
  const settled = settle(disagreement, readings)
  const outcome = settled && settled !== 'read' ? settled : { chosen: 'open', text: null, by: 'the readings of the crop do not settle it: to be seen on the page image' }
  const earlier = decisionOf(decisions, disagreement)
  if (earlier && earlier.chosen === outcome.chosen && earlier.text === outcome.text && JSON.stringify(earlier.readings) === JSON.stringify(readings)) continue
  await record(decisions, decide(disagreement, outcome.chosen, outcome.text, outcome.by, readings))
}

let complete = 0
const counts = { a: 0, b: 0, other: 0, open: 0 }
for (const compared of pages) {
  for (const disagreement of compared.disagreements) counts[decisionOf(decisions, disagreement)?.chosen ?? 'open'] += 1
  const open = compared.disagreements.filter((disagreement) => (decisionOf(decisions, disagreement)?.chosen ?? 'open') === 'open')
  if (open.length === 0 && await writePageText(compared, decisions)) complete += 1
}
await writeJson(workspace.file('out', 'resolution.json'), { pages: pages.length, pagesWithText: complete, decided: counts, crops, seconds })
console.log(`${pages.length} pages: ${counts.a} decided for A, ${counts.b} for B, ${counts.other} for another wording, ${counts.open} open. ${complete} pages have their text. ${crops} crop readings in ${seconds.toFixed(0)} s.`)
if (counts.open) console.log('List the open disagreements with --open, look at each crop, and decide each with --decide.')
