#!/usr/bin/env node
// Fetches page images of a scan and the first reading (A) that its publisher supplies:
// the OCR layer of the library (ALTO, hOCR) or of the PDF.
//
//   node scripts/data/produced-text/fetch-scan.mjs --work <folder> [--source <id>] --pages 12,13,60-62
//
// Source kinds in work.json:
//   nb-iiif  { itemId, urn }       National Library of Norway: page n is canvas <urn>_<nnnn>, counted from 1
//   ia       { item }              Internet Archive: page n is leaf n of the scan, counted from 0 (the leaf the OCR layer counts)
//   pdf      { url, dpi, textLayer } a scanned PDF: page n counted from 1; textLayer false when it has none
//   iiif     { imageBase, insideFrame } a library's IIIF image service with one image per page and no OCR layer:
//                                  page n is <imageBase>/<n>/full/full/0/default.jpg, counted from 1.
//                                  insideFrame true for books printed inside a ruled frame: the
//                                  page image kept is the inside of the frame, below the rule
//                                  under the running title; the whole image stays in dl/.
// Downloads are data only. One request at a time, with a pause between requests.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, copyFile, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { textSkew, imageSize, insideFrame, parseAlto, parseHocrPages } from './page-layout.mjs'
import { argument, openWorkspace, pageId, pageNumbers, sourceOf, writeJson } from './workspace.mjs'

const run = promisify(execFile)
const AGENT = 'produced-text-pipeline/1.0 (public-domain book text)'
const PAUSE_MS = 800

async function exists(file) {
  return access(file).then(() => true, () => false)
}

async function download(url, file) {
  if (await exists(file)) return
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(300000) }).catch((error) => ({ ok: false, status: error.message }))
    if (response.ok) {
      await writeFile(file, Buffer.from(await response.arrayBuffer()))
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
      return
    }
    if (attempt === 4) throw new Error(`${url} answered ${response.status} four times.`)
    await new Promise((resolve) => setTimeout(resolve, 5000 * attempt))
  }
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

async function fetchNbPage(workspace, source, number) {
  const id = pageId(source, number)
  const canvas = `${source.urn}_${String(number).padStart(4, '0')}`
  const image = workspace.file('pages', `${id}.jpg`)
  const alto = workspace.file('dl', `${id}.alto.xml`)
  await download(`https://www.nb.no/services/image/resolver/${canvas}/full/full/0/native.jpg`, image)
  await download(`https://api.nb.no/catalog/v1/metadata/${source.itemId}/altos/${canvas}`, alto)
  const lines = parseAlto(await readFile(alto, 'utf8'), await imageSize(image))
  await writeJson(workspace.file('a', `${id}.json`), { page: id, reading: 'publisher OCR layer (ALTO)', lines })
  return lines.length
}

async function fetchIaPage(workspace, source, number) {
  const id = pageId(source, number)
  const image = workspace.file('pages', `${id}.jpg`)
  const hocr = workspace.file('dl', `${source.item}_hocr.html`)
  await download(`https://archive.org/download/${source.item}/page/leaf${number}.jpg`, image)
  await download(`https://archive.org/download/${source.item}/${source.item}_hocr.html`, hocr)
  source.hocrPages ??= parseHocrPages(await readFile(hocr, 'utf8'))
  const lines = source.hocrPages[number] ?? []
  await writeJson(workspace.file('a', `${id}.json`), { page: id, reading: 'publisher OCR layer (hOCR)', lines })
  return lines.length
}

async function fetchIiifPage(workspace, source, number) {
  const id = pageId(source, number)
  const whole = workspace.file('dl', `${id}.jpg`)
  const image = workspace.file('pages', `${id}.jpg`)
  await download(`${source.imageBase ?? source.service}/${number}/full/full/0/default.jpg`, whole)
  if (await exists(image)) return 'page image only'
  if (!source.insideFrame) { await copyFile(whole, image); return 'page image only' }
  // The page is turned upright first, so that its printed lines run level.
  const skew = await textSkew(whole, workspace.file('dl', `${id}.pgm`))
  const upright = workspace.file('dl', `${id}.upright.v`)
  await run('vips', ['similarity', whole, upright, '--angle', String(-skew), '--background', '255'])
  const inside = await insideFrame(upright, workspace.file('dl', `${id}.pgm`))
  if (inside) await run('vips', ['extract_area', upright, image, ...inside.map(String)])
  else await copyFile(whole, image)
  await rm(upright, { force: true })
  return inside ? `inside of the frame, ${inside[2]} x ${inside[3]}, turned ${skew.toFixed(2)} degrees` : 'no frame found: whole image'
}

async function fetchPdfPages(workspace, source, numbers) {
  const file = workspace.file('dl', `${source.id}.pdf`)
  await download(source.url, file)
  const digest = await sha256(file)
  if (source.sha256 && source.sha256 !== digest) throw new Error(`${file} has SHA-256 ${digest}, but work.json expects ${source.sha256}.`)
  const helper = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pdf-text-layer.py')
  // A PDF without a text layer (textLayer false in work.json) gives page images only.
  const layer = source.textLayer === false ? null : JSON.parse((await run('python', ['-I', helper, file, ...numbers.map(String)], { maxBuffer: 256 * 1024 * 1024 })).stdout)
  for (const number of numbers) {
    const id = pageId(source, number)
    const image = workspace.file('pages', `${id}.jpg`)
    if (!(await exists(image))) await run('vips', ['pdfload', file, image, '--page', String(number - 1), '--dpi', String(source.dpi ?? 400)])
    if (!layer) { console.log(`${id}: page image only`); continue }
    const size = await imageSize(image)
    const page = layer[String(number)]
    const scale = size.height / page.height
    const lines = page.lines.map((line) => ({
      text: line.text,
      // The text layer gives the start of a line and its baseline; the box spans the page width.
      box: [Math.round(line.left * scale), Math.round((page.height - line.baseline - line.size * 0.85) * scale), size.width - Math.round(line.left * scale), Math.round(line.size * 1.15 * scale)],
    }))
    await writeJson(workspace.file('a', `${id}.json`), { page: id, reading: 'publisher OCR layer (PDF text layer)', lines })
    console.log(`${id}: ${lines.length} lines in reading A`)
  }
  return digest
}

const workspace = await openWorkspace()
const source = sourceOf(workspace)
const numbers = pageNumbers(argument('pages'))
if (source.kind === 'pdf') {
  const digest = await fetchPdfPages(workspace, source, numbers)
  console.log(`${source.id}.pdf SHA-256 ${digest}`)
} else {
  const fetchPage = { 'nb-iiif': fetchNbPage, ia: fetchIaPage, iiif: fetchIiifPage }[source.kind]
  if (!fetchPage) throw new Error(`Unknown source kind "${source.kind}". Known kinds: nb-iiif, ia, pdf, iiif.`)
  for (const number of numbers) {
    const fetched = await fetchPage(workspace, source, number)
    console.log(`${pageId(source, number)}: ${typeof fetched === 'number' ? `${fetched} lines in reading A` : fetched}`)
  }
}
