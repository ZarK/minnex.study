// The printed lines of a scanned page: their text in a publisher's OCR layer (ALTO, hOCR, a
// PDF text layer) and where they stand on the page image. Boxes are [left, top, width, height]
// in pixels of the page image.

import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)

function decodeXml(text) {
  return text
    .replace(/&#x([0-9a-f]+);/giu, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&quot;/gu, '"').replace(/&apos;/gu, "'").replace(/&amp;/gu, '&')
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'u'))
  return match ? decodeXml(match[1]) : null
}

/**
 * The lines of an ALTO page, with boxes scaled to the pixel size of the page image.
 */
export function parseAlto(xml, image) {
  const page = xml.match(/<Page\b[^>]*>/u)?.[0]
  if (!page) throw new Error('The ALTO file has no Page element.')
  // The lines are measured in the unit of the Page element (the National Library of Norway
  // uses tenths of a millimetre there), while its blocks and margins use another unit: only the
  // lines are read, and they are scaled by the page size.
  const unitWidth = Number(attribute(page, 'WIDTH'))
  const unitHeight = Number(attribute(page, 'HEIGHT'))
  if (!(unitWidth > 0) || !(unitHeight > 0)) throw new Error('The ALTO file gives no page size.')
  const scaleX = image.width / unitWidth
  const scaleY = image.height / unitHeight
  const lines = []
  for (const [, tag, body] of xml.matchAll(/(<TextLine\b[^>]*>)(.*?)<\/TextLine>/gsu)) {
    let text = ''
    for (const [, kind, attributes] of body.matchAll(/<(String|SP|HYP)\b([^>]*)\/?>/gu)) {
      if (kind === 'String') text += attribute(attributes, 'CONTENT') ?? ''
      else if (kind === 'SP') text += ' '
      else text += '-'
    }
    if (!text.trim()) continue
    lines.push({
      text: text.trim(),
      box: [
        Math.round(Number(attribute(tag, 'HPOS')) * scaleX),
        Math.round(Number(attribute(tag, 'VPOS')) * scaleY),
        Math.round(Number(attribute(tag, 'WIDTH')) * scaleX),
        Math.round(Number(attribute(tag, 'HEIGHT')) * scaleY),
      ],
    })
  }
  return rowsOf(lines)
}

/**
 * The lines of a page as printed rows, from the head of the page down. An OCR layer sometimes
 * gives one printed line as several pieces (beside verse, or after a wide space) and lists
 * lines out of their order on the page; pieces that stand on the same row and do not overlap
 * sideways are one line, read from the left.
 */
export function rowsOf(lines) {
  const rows = []
  for (const line of [...lines].sort((first, second) => first.box[1] - second.box[1])) {
    const middle = line.box[1] + line.box[3] / 2
    const row = rows.find((candidate) => candidate.some((piece) => middle > piece.box[1] && middle < piece.box[1] + piece.box[3] && piece.box[1] + piece.box[3] / 2 > line.box[1] && piece.box[1] + piece.box[3] / 2 < line.box[1] + line.box[3])
      && candidate.every((piece) => line.box[0] >= piece.box[0] + piece.box[2] || line.box[0] + line.box[2] <= piece.box[0]))
    if (row) row.push(line)
    else rows.push([line])
  }
  return rows.map((row) => {
    if (row.length === 1) return row[0]
    const pieces = row.sort((first, second) => first.box[0] - second.box[0])
    const left = Math.min(...pieces.map((piece) => piece.box[0]))
    const top = Math.min(...pieces.map((piece) => piece.box[1]))
    return {
      text: pieces.map((piece) => piece.text).join(' '),
      box: [left, top, Math.max(...pieces.map((piece) => piece.box[0] + piece.box[2])) - left, Math.max(...pieces.map((piece) => piece.box[1] + piece.box[3])) - top],
    }
  })
}

/** The pages of an hOCR file (Internet Archive), each with its lines; boxes are already in pixels. */
export function parseHocrPages(html) {
  const pages = []
  for (const part of html.split(/(?=<div class=['"]ocr_page['"])/u).filter((piece) => /^<div class=['"]ocr_page['"]/u.test(piece))) {
    const lines = []
    for (const [, title, body] of part.matchAll(/<span class=['"]ocr_(?:line|caption|header|textfloat)['"][^>]*title=['"]([^'"]*)['"][^>]*>(.*?)<\/span>\s*(?=<span class=['"]ocr_(?:line|caption|header|textfloat)|<\/p>|<\/div>)/gsu)) {
      const words = [...body.matchAll(/<span class=['"]ocrx_word['"][^>]*>(.*?)<\/span>/gsu)].map(([, word]) => decodeXml(word.replace(/<[^>]+>/gu, '')).trim()).filter(Boolean)
      const box = title.match(/bbox (\d+) (\d+) (\d+) (\d+)/u)
      if (words.length === 0 || !box) continue
      const [left, top, right, bottom] = box.slice(1).map(Number)
      lines.push({ text: words.join(' '), box: [left, top, right - left, bottom - top] })
    }
    pages.push(lines)
  }
  return pages
}

/** Pixel size of an image file. */
export async function imageSize(path) {
  const { stdout } = await run('vipsheader', ['-f', 'width', path])
  const height = await run('vipsheader', ['-f', 'height', path])
  return { width: Number(stdout.trim()), height: Number(height.stdout.trim()) }
}

/**
 * The text lines of a page found in the image itself: rows of ink between rows of white.
 * Used when no reading carries line positions. Returns boxes from top to bottom.
 */
export async function inkLines(imagePath, scratchPath) {
  await run('vips', ['colourspace', imagePath, scratchPath, 'b-w'])
  const pgm = await readFile(scratchPath)
  // The header of a grey PGM: "P5", comment lines, width, height, the largest value.
  const header = pgm.subarray(0, 256).toString('latin1').match(/^P5\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s/u)
  if (!header) throw new Error(`Could not read the grey image of ${imagePath}.`)
  const width = Number(header[1])
  const height = Number(header[2])
  const pixels = pgm.subarray(header[0].length)
  // Ink is whatever is clearly darker than the paper; the paper tone is the median of a sample.
  const sample = []
  for (let index = 0; index < pixels.length; index += 997) sample.push(pixels[index])
  sample.sort((left, right) => left - right)
  const paper = sample[Math.floor(sample.length / 2)]
  const dark = paper * 0.6
  const fromX = Math.floor(width * 0.08)
  const toX = Math.ceil(width * 0.92)
  // The rules of a frame round the text are not lines of text: a column that is dark over much
  // of the page height is left out, and so is a row that is dark over much of the width.
  const columnInk = new Uint32Array(width)
  for (let y = 0; y < height; y += 1) for (let x = fromX; x < toX; x += 1) if (pixels[y * width + x] < dark) columnInk[x] += 1
  const ruled = new Uint8Array(width)
  for (let x = fromX; x < toX; x += 1) if (columnInk[x] > height * 0.4) for (let near = Math.max(0, x - 4); near <= Math.min(width - 1, x + 4); near += 1) ruled[near] = 1
  const rowInk = new Uint32Array(height)
  for (let y = 0; y < height; y += 1) {
    let count = 0
    for (let x = fromX; x < toX; x += 1) if (!ruled[x] && pixels[y * width + x] < dark) count += 1
    rowInk[y] = count > (toX - fromX) * 0.5 ? 0 : count
  }
  const threshold = Math.max(3, Math.round((toX - fromX) * 0.004))
  const bands = []
  let start = -1
  for (let y = 0; y <= height; y += 1) {
    const inked = y < height && rowInk[y] >= threshold
    if (inked && start < 0) start = y
    if (!inked && start >= 0) { bands.push([start, y]); start = -1 }
  }
  // The distance from one line to the next is the shift at which the rows of ink best repeat.
  const mean = rowInk.reduce((sum, value) => sum + value, 0) / height
  let pitch = 0
  let bestRepeat = 0
  for (let shift = Math.round(height * 0.01); shift < height * 0.08; shift += 1) {
    let repeat = 0
    for (let y = 0; y + shift < height; y += 1) repeat += (rowInk[y] - mean) * (rowInk[y + shift] - mean)
    if (repeat > bestRepeat) { bestRepeat = repeat; pitch = shift }
  }
  const typical = pitch * 0.7
  // Marks above and below a line (accents, dots, descenders) leave thin bands: join each to the nearer line.
  const joined = []
  for (const band of bands) {
    const last = joined.at(-1)
    if (last && (band[1] - band[0] < typical * 0.5 || last[1] - last[0] < typical * 0.5) && band[0] - last[1] < typical * 0.35 && band[1] - last[0] < pitch * 1.4) last[1] = band[1]
    else joined.push([...band])
  }
  // Lines set close together touch: a band as tall as several lines is cut at its rows of least ink.
  const merged = []
  for (const [top, bottom] of joined) {
    const count = Math.max(1, Math.round((bottom - top) / pitch))
    let from = top
    for (let part = 1; part < count; part += 1) {
      const expected = top + Math.round(((bottom - top) * part) / count)
      let cut = expected
      for (let y = expected - Math.round(pitch * 0.3); y <= expected + Math.round(pitch * 0.3); y += 1) if (rowInk[y] < rowInk[cut]) cut = y
      merged.push([from, cut])
      from = cut
    }
    merged.push([from, bottom])
  }
  return merged.filter(([top, bottom]) => bottom - top >= typical * 0.4).map(([top, bottom]) => {
    let left = toX
    let right = fromX
    for (let y = top; y < bottom; y += 1) {
      for (let x = fromX; x < toX; x += 1) {
        if (!ruled[x] && pixels[y * width + x] < dark) { if (x < left) left = x; if (x > right) right = x }
      }
    }
    return [left, top, Math.max(1, right - left), bottom - top]
  })
}

async function greyPixels(imagePath, scratchPath) {
  await run('vips', ['colourspace', imagePath, scratchPath, 'b-w'])
  const pgm = await readFile(scratchPath)
  await rm(scratchPath, { force: true })
  const header = pgm.subarray(0, 256).toString('latin1').match(/^P5\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s/u)
  if (!header) throw new Error(`Could not read the grey image of ${imagePath}.`)
  return { width: Number(header[1]), height: Number(header[2]), pixels: pgm.subarray(header[0].length) }
}

const FRAME_SEGMENTS = 8

/**
 * Where rules run in a grey image. A line (a column or a row) is covered in one of eight
 * segments when three quarters of the segment are ink on it or within three lines of it; lines of
 * type never are. Returns, per segment, which lines are covered.
 */
function ruleCover(count, from, to, darkAt, share = 0.75) {
  const covered = Array.from({ length: FRAME_SEGMENTS }, () => new Uint8Array(count))
  const step = (to - from) / FRAME_SEGMENTS
  for (let line = 3; line < count - 3; line += 1) {
    for (let segment = 0; segment < FRAME_SEGMENTS; segment += 1) {
      const start = Math.round(from + segment * step)
      const end = Math.round(from + (segment + 1) * step)
      let ink = 0
      for (let along = start; along < end; along += 1) if (darkAt(line, along) || darkAt(line - 1, along) || darkAt(line + 1, along) || darkAt(line - 2, along) || darkAt(line + 2, along) || darkAt(line - 3, along) || darkAt(line + 3, along)) ink += 1
      if (ink >= (end - start) * share) covered[segment][line] = 1
    }
  }
  // A rule is thin. A broad run of covered lines is the dark ground around the book or the
  // shadow of the fold, not a rule.
  const broad = Math.max(12, Math.round(count * 0.018))
  for (const segment of covered) {
    for (let line = 0; line < count; line += 1) {
      if (!segment[line]) continue
      let end = line
      while (end < count && segment[end]) end += 1
      if (end - line > broad) segment.fill(0, line, end)
      line = end
    }
  }
  return covered
}

/** The lines that belong to rules: covered themselves, with at least seven segments covered within reach. */
function ruleLines(covered, count, reach, need = FRAME_SEGMENTS - 1) {
  const found = []
  for (let line = 0; line < count; line += 1) {
    if (!covered.some((segment) => segment[line])) continue
    let segments = 0
    for (const segment of covered) {
      for (let near = Math.max(0, line - reach); near <= Math.min(count - 1, line + reach); near += 1) if (segment[near]) { segments += 1; break }
    }
    if (segments >= need) found.push(line)
  }
  return found
}

function paperTone(pixels) {
  const sample = []
  for (let index = 0; index < pixels.length; index += 997) sample.push(pixels[index])
  sample.sort((left, right) => left - right)
  return sample[Math.floor(sample.length / 2)]
}

/**
 * How far the printed lines of a page are turned in the scan, in degrees clockwise: the angle
 * at which the rows of the image divide most sharply into rows of ink and rows of paper.
 */
export async function textSkew(imagePath, scratchPath) {
  await run('vips', ['shrink', imagePath, `${scratchPath}.small.v`, '4', '4'])
  const { width, height, pixels } = await greyPixels(`${scratchPath}.small.v`, scratchPath)
  await rm(`${scratchPath}.small.v`, { force: true })
  const dark = paperTone(pixels) * 0.7
  const fromX = Math.round(width * 0.25)
  const toX = Math.round(width * 0.75)
  const fromY = Math.round(height * 0.2)
  const toY = Math.round(height * 0.8)
  let best = 0
  let bestScore = -1
  for (let step = -25; step <= 25; step += 1) {
    const angle = step / 10
    const slope = Math.tan((angle * Math.PI) / 180)
    const rows = new Float64Array(height)
    for (let y = fromY; y < toY; y += 1) {
      for (let x = fromX; x < toX; x += 1) {
        if (pixels[y * width + x] < dark) rows[Math.round(y - (x - width / 2) * slope)] += 1
      }
    }
    let score = 0
    for (let y = fromY + 1; y < toY; y += 1) score += (rows[y] - rows[y - 1]) ** 2
    if (score > bestScore) { bestScore = score; best = angle }
  }
  return best
}

/**
 * The inside of the ruled frame a page is printed in, as [left, top, width, height], or null
 * when the image shows no frame (a cover, a blank leaf). The rule under the running title
 * counts as the top of the frame, so the running title and the page number stay outside; a
 * rule above footnotes is inside.
 */
export async function insideFrame(imagePath, scratchPath) {
  const { width, height, pixels } = await greyPixels(imagePath, scratchPath)
  // Thin rules print grey: ink here is whatever is a fifth darker than the paper.
  const dark = paperTone(pixels) * 0.8
  const reach = Math.round(Math.max(width, height) * 0.003)
  const columns = ruleLines(ruleCover(width, Math.round(height * 0.2), Math.round(height * 0.8), (x, y) => pixels[y * width + x] < dark), width, reach)
  const leftRules = columns.filter((x) => x < width * 0.4)
  const rightRules = columns.filter((x) => x > width * 0.6)
  if (leftRules.length === 0 || rightRules.length === 0) return null
  // Type is set close to the frame, so the cut is just inside the innermost rule.
  const left = Math.max(...leftRules) + 5
  const right = Math.min(...rightRules) - 5
  const inset = Math.round((right - left) * 0.06)
  const darkRow = (y, x) => pixels[y * width + x] < dark
  const rows = ruleLines(ruleCover(height, left + inset, right - inset, darkRow), height, reach)
  // The frame is a pair of rules close together. At the head the rule under the running title
  // follows within a sixth of the page; at the foot only the frame's own pair counts.
  const topRules = rows.filter((y) => y < height * 0.25)
  const bottomRules = rows.filter((y) => y > height * 0.75)
  if (topRules.length === 0 || bottomRules.length === 0) return null
  const frameTop = Math.min(...topRules)
  // The rule under the running title is thin and often printed faint or broken: just below the
  // frame, where no line of type runs the width of the page, a weaker trace of it is enough.
  const faint = ruleLines(ruleCover(height, left + inset, right - inset, darkRow, 0.5), height, reach, 5)
  const top = Math.max(...[...topRules, ...faint].filter((y) => y >= frameTop && y < frameTop + height * 0.055)) + 5
  const pair = height * 0.012
  let bottom = Math.max(...bottomRules)
  for (const y of [...bottomRules].sort((a, b) => b - a)) if (bottom - y <= pair) bottom = y
  bottom -= 5
  if (right - left < width * 0.3 || bottom - top < height * 0.3) return null
  return [left, top, right - left, bottom - top]
}

/** Cuts lines out of a page image, with room above and below, enlarged for reading. */
export async function cropLines(imagePath, cropPath, boxes, size, { scale = 2 } = {}) {
  const top = Math.min(...boxes.map((box) => box[1]))
  const bottom = Math.max(...boxes.map((box) => box[1] + box[3]))
  const lineHeight = Math.max(...boxes.map((box) => box[3]))
  const pad = Math.round(lineHeight * 0.18)
  const y = Math.max(0, top - pad)
  const height = Math.min(size.height, bottom + pad) - y
  await run('vips', ['extract_area', imagePath, `${cropPath}.v`, '0', String(y), String(size.width), String(height)])
  await run('vips', ['resize', `${cropPath}.v`, cropPath, String(scale)])
  const { rm } = await import('node:fs/promises')
  await rm(`${cropPath}.v`, { force: true })
}
