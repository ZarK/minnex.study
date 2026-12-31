// Structure read from a source's own headings or table of contents. A source gives a tree of
// printed titles, each holding paragraphs; this module turns it into the shared reading model:
// reading divisions with stable paths ("b1/c3", "preface") and the containers above them, titled
// as the edition prints them. Nothing here knows a book: the same rules serve every language,
// and the validator pins the result, so a source that changes its structure fails before it is read.

import { appendAll } from '../array-safe.mjs'

// The word that opens a printed heading, in the languages of the catalog, and the kind of
// division it names. Matching is on the folded word, so "CAPÍTULO" and "Capitulo" agree.
const DIVISION_WORDS = new Map([
  ...['volume', 'vol', 'tome', 'tomo', 'band', 'bind', 'kotet', 'svazek', 'том'].map((word) => [word, 'v']),
  ...['book', 'livre', 'libro', 'buch', 'liber', 'bok', 'bog', 'boek', 'konyv', 'ksiega', 'книга', 'kniha', 'كتاب', 'الكتاب'].map((word) => [word, 'b']),
  ...['part', 'partie', 'parte', 'teil', 'deel', 'resz', 'czesc', 'часть', 'الجزء', 'جزء', 'القسم'].map((word) => [word, 'p']),
  ...[
    'chapter', 'chap', 'chapitre', 'capitulo', 'capitolo', 'kapitel', 'kapittel', 'kapitola', 'caput', 'cap', 'rozdzial',
    'hoofdstuk', 'fejezet', 'глава', 'letter', 'lettre', 'carta', 'lettera', 'brief', 'canto', 'باب', 'الباب', 'فصل', 'الفصل',
  ].map((word) => [word, 'c']),
])

// Chinese headings number their divisions with 第…回 (a chapter of a novel), 第…章, 第…卷.
const CHINESE_HEADING_RE = /^第([〇○零一二三四五六七八九十百千两兩\d]+)([回章節节篇卷部])/u
const CHINESE_KINDS = { 回: 'c', 章: 'c', 節: 'c', 节: 'c', 篇: 'c', 卷: 'b', 部: 'p' }
const CHINESE_DIGITS = { '〇': 0, '○': 0, '零': 0, '一': 1, '二': 2, '两': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }

/** A Chinese numeral, written positionally ("一二○") or with its units ("二十一", "一百二十"). */
export function chineseNumber(numeral) {
  if (/^\d+$/u.test(numeral)) return Number(numeral)
  if (![...numeral].some((character) => '十百千'.includes(character))) {
    const digits = [...numeral].map((character) => CHINESE_DIGITS[character])
    return digits.every((digit) => digit !== undefined) ? Number(digits.join('')) : null
  }
  let total = 0
  let current = 0
  for (const character of numeral) {
    const unit = { 十: 10, 百: 100, 千: 1000 }[character]
    if (unit) {
      total += (current || 1) * unit
      current = 0
    } else if (CHINESE_DIGITS[character] !== undefined) {
      current = CHINESE_DIGITS[character]
    } else {
      return null
    }
  }
  return total + current
}

const ROMAN_VALUES = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }

function romanValue(numeral) {
  if (!/^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/iu.test(numeral) || numeral.length === 0) return null
  let total = 0
  const lower = numeral.toLowerCase()
  for (let index = 0; index < lower.length; index += 1) {
    const value = ROMAN_VALUES[lower[index]]
    const next = ROMAN_VALUES[lower[index + 1]] ?? 0
    total += value < next ? -value : value
  }
  return total
}

// Digits of other scripts read as the numbers they are: Arabic-Indic, Persian and Devanagari.
function westernDigits(token) {
  return token
    .replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/gu, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x0966))
}

const ORDINAL_WORDS = new Map([
  ...['first', 'premier', 'premiere', 'primero', 'primera', 'primo', 'prima', 'erste', 'erstes', 'erster', 'primus', 'pierwszy'].map((word) => [word, 1]),
  ...['second', 'deuxieme', 'segundo', 'segunda', 'secondo', 'seconda', 'zweite', 'zweites', 'secundus'].map((word) => [word, 2]),
  ...['third', 'troisieme', 'tercero', 'tercera', 'terzo', 'terza', 'dritte', 'drittes', 'tertius'].map((word) => [word, 3]),
  ...['fourth', 'quatrieme', 'cuarto', 'cuarta', 'quarto', 'quarta', 'vierte', 'viertes', 'quartus'].map((word) => [word, 4]),
  ...['fifth', 'cinquieme', 'quinto', 'quinta', 'funfte', 'quintus'].map((word) => [word, 5]),
  ...['sixth', 'sixieme', 'sexto', 'sexta', 'sesto', 'sesta', 'sechste', 'sextus'].map((word) => [word, 6]),
  ...['seventh', 'septieme', 'septimo', 'septima', 'settimo', 'settima', 'siebte', 'septimus'].map((word) => [word, 7]),
  ...['eighth', 'huitieme', 'octavo', 'octava', 'ottavo', 'ottava', 'achte', 'octavus'].map((word) => [word, 8]),
  ...['ninth', 'neuvieme', 'noveno', 'novena', 'nono', 'nona', 'neunte', 'nonus'].map((word) => [word, 9]),
  ...['tenth', 'dixieme', 'decimo', 'decima', 'zehnte', 'decimus'].map((word) => [word, 10]),
])

// Letters that no accent removal reaches, written as Latin letters for a path.
const LATIN_LETTERS = { æ: 'ae', ø: 'o', œ: 'oe', ß: 'ss', þ: 'th', ð: 'd', ł: 'l', đ: 'd', ı: 'i', ħ: 'h' }
const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[æøœßþðłđıħ]/gu, (letter) => LATIN_LETTERS[letter])

/** The number a printed token stands for: 12, XII, ١٢, 十二, "first". Null when it is no number. */
export function numberOf(token) {
  const clean = westernDigits(String(token ?? '').trim().replace(/^[[(«“"]+|[\].,:;)»”"·—–-]+$/gu, ''))
  if (/^\d{1,4}$/u.test(clean)) return Number(clean)
  const roman = romanValue(clean)
  if (roman !== null) return roman
  if (/^[〇○零一二三四五六七八九十百千两兩]+$/u.test(clean)) return chineseNumber(clean)
  return ORDINAL_WORDS.get(fold(clean)) ?? null
}

/**
 * What a printed heading names: the kind of division ("v", "b", "p", "c" or null) and its number
 * (or null). "CHAPTER XII. THE SIEGE" is chapter 12, "第三回" chapter 3, "IV." a bare number, and
 * "Preface" neither.
 */
export function readHeading(title) {
  const text = String(title ?? '').trim()
  const chinese = text.match(CHINESE_HEADING_RE)
  if (chinese) return { kind: CHINESE_KINDS[chinese[2]], number: chineseNumber(chinese[1]) }
  const words = text.split(/[\s.,:;—–]+/u).filter(Boolean)
  const kind = DIVISION_WORDS.get(fold(words[0] ?? '').replace(/[^\p{L}]/gu, '')) ?? null
  if (kind) {
    // "Chapter the First" reads its ordinal past the article.
    const next = ['the', 'le', 'la', 'el', 'il', 'der', 'die', 'das'].includes(fold(words[1] ?? '')) ? words[2] : words[1]
    return { kind, number: numberOf(next) }
  }
  return { kind: null, number: numberOf(words[0]) }
}

const LEADING_ARTICLES = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'el', 'los', 'las', 'il', 'lo', 'der', 'die', 'das', 'de', 'het'])

/** A named division's path segment from its Latin-script title, or null for any other script. */
export function nameSegment(title) {
  const words = fold(String(title ?? '')).replace(/[^a-z]+/gu, ' ').trim().split(' ').filter(Boolean)
  if (words.length > 1 && LEADING_ARTICLES.has(words[0])) words.shift()
  let segment = ''
  for (const word of words.slice(0, 6)) {
    const next = segment ? `${segment}-${word}` : word
    if (next.length > 48 && segment) break
    segment = next.slice(0, 48)
  }
  return segment.length >= 3 ? segment : null
}

const linkShare = (units) => {
  let chars = 0
  let linked = 0
  for (const unit of units) {
    chars += unit.chars ?? unit.text.length
    linked += unit.linkChars ?? 0
  }
  return chars === 0 ? 0 : linked / chars
}

// A line of a contents list or an index: short, and closing on a page number ("Preface . . . ix",
// "Aaron, King of Persia, 28.").
const LIST_LINE_RE = /(?:(?:\.\s?){3,}|[,\s])\s*(?:[ivxlcdm]{1,7}|\d{1,4})(?:\s*[-–]\s*\d{1,4})?\.?$|,\s*\d{1,4}(?:\s*[-–]\s*\d{1,4})?[,;.]/iu

// An index run together into one paragraph: page numbers after commas, many to the word.
function pageNumberDensity(text) {
  const words = text.split(/\s+/u).length
  return words < 20 ? 0 : (text.match(/,\s*\d{1,4}\b/gu)?.length ?? 0) / words
}

/**
 * True for paragraphs that point elsewhere in the book rather than tell anything. With
 * `linksOnly`, only a list of links counts: the edition's short lines that close on a number are
 * its text (notes keyed by page and line, a table of dates).
 */
function readsAsReferenceList(units, { linksOnly = false } = {}) {
  if (units.length === 0) return false
  if (linkShare(units) >= 0.5) return true
  if (linksOnly || units.length < 5) return false
  const listed = units.filter((unit) => (unit.text.length <= 200 && LIST_LINE_RE.test(unit.text)) || pageNumberDensity(unit.text) >= 0.12).length
  return listed / units.length >= 0.7
}

// A rule of dashes or stars between notes is no paragraph.
const hasWords = (unit) => /[\p{L}\p{N}]/u.test(unit.text ?? '')

const normalizedTitle = (title) => fold(String(title ?? '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function cleanUnit(unit, index) {
  const result = { unit: String(index + 1), text: unit.text }
  if (unit.paragraphStyle) result.paragraphStyle = unit.paragraphStyle
  if (unit.footnotes?.length > 0) result.footnotes = [...unit.footnotes]
  return result
}

/**
 * A printed contents page set as headings: entries whose titles are links to their divisions.
 * The entries leave the tree, and the contents heading ends where its list ends, so whatever
 * follows the list under it moves up beside it.
 */
function withoutContentsPages(nodes) {
  const result = []
  for (const node of nodes) {
    if (node.linkedTitle) continue
    const children = withoutContentsPages(node.children)
    const listed = node.children.some((child) => child.linkedTitle)
    if (listed && (node.units.length === 0 || readsAsReferenceList(node.units))) appendAll(result, children)
    else result.push({ ...node, children })
  }
  return result
}

/**
 * Build reading divisions from a tree of `{ title, units, children }` nodes, each unit
 * `{ text, paragraphStyle?, footnotes?, chars?, linkChars? }`. A node with children is a
 * container; any paragraphs it holds before its first child read as its `opening`. A node marked
 * `linkedTitle` is a line of a printed contents page and is left out. A node with
 * no paragraphs and no children is left out, and so is a list of links (a table of contents, a
 * list of plates or an index), which is mostly words that point elsewhere in the book.
 * `leaveOut` names printed titles the reviewed edition leaves out whole. `listsAreText` keeps
 * the divisions that read like a list of page numbers, for an edition reviewed to hold none but
 * the ones it leaves out by title, and `tables` names the titles of divisions that are tables of
 * the book's own figures (distances, a census) and are kept. `keep` names printed
 * titles it reads whole, with what stands under them, though their lines look like a list of
 * pages (a table of marches with the hours of each).
 */
export function divisionsFromTree(tree, { leaveOut = [], listsAreText = false, tables = [], keep = [] } = {}) {
  const isReferenceList = (units) => readsAsReferenceList(units, { linksOnly: listsAreText })
  const leftOut = new Set(leaveOut.map(normalizedTitle))
  const tabled = new Set(tables.map(normalizedTitle))
  const readWhole = new Set(keep.map(normalizedTitle))
  const marked = (nodes, inside) => nodes.map((node) => {
    const whole = inside || readWhole.has(normalizedTitle(node.title))
    return { ...node, ...(whole ? { readWhole: true } : {}), children: marked(node.children, whole) }
  })
  let roots = readWhole.size > 0 ? marked(withoutContentsPages(tree), false) : withoutContentsPages(tree)
  const books = []
  const dividers = new Map()

  const kept = (node) => !leftOut.has(normalizedTitle(node.title))
  const ownUnits = (node) => node.units.filter(hasWords)
  // A division the edition names as a table, or reads whole, is the book's own text, however
  // much its lines look like an index.
  const pointsElsewhere = (node) => !node.readWhole && !tabled.has(normalizedTitle(node.title)) && isReferenceList(ownUnits(node))
  const hasText = (node) => kept(node) && ((ownUnits(node).length > 0 && !pointsElsewhere(node)) || node.children.some(hasText))

  // A lone heading over the whole book with no text of its own is the book's title (or its
  // title page), not a division: what it holds is the book.
  for (;;) {
    const top = roots.filter(hasText)
    if (top.length !== 1 || ownUnits(top[0]).length > 0 || !top[0].children.some(hasText)) break
    roots = top[0].children
  }

  const walk = (nodes, parentPath) => {
    const used = new Set()
    const counters = { v: 0, b: 0, p: 0, c: 0 }
    const claim = (letter, number) => {
      let value = number
      if (value === null || value === undefined || value < 0 || value > 9999 || used.has(`${letter}${value}`)) {
        value = counters[letter] + 1
        while (used.has(`${letter}${value}`)) value += 1
      }
      counters[letter] = Math.max(counters[letter], value)
      return `${letter}${value}`
    }
    for (const node of nodes.filter(hasText)) {
      const container = node.children.some(hasText)
      const { kind, number } = readHeading(node.title)
      let segment
      // A source that marks its own division numbers (a TEI edition) gives the segment itself.
      const marked = node.segment?.match(/^([vbpc])(\d{1,4})([a-z]?)$/u)
      // A number with a letter ("121a") is the source's own and stands as marked.
      if (marked?.[3] && !used.has(node.segment)) segment = node.segment
      else if (marked) segment = claim(marked[1], Number(marked[2]))
      else if (kind) segment = claim(kind, number)
      else if (number !== null) segment = claim(container ? 'p' : 'c', number)
      else {
        const named = nameSegment(node.title)
        if (named && !/^[vbpcu]\d/u.test(named)) {
          segment = named
          for (let suffix = 2; used.has(segment); suffix += 1) segment = `${named}-${suffix}`
        } else {
          segment = claim(container ? 'p' : 'c', null)
        }
      }
      used.add(segment)
      const path = parentPath ? `${parentPath}/${segment}` : segment
      const title = node.title?.trim() || segment
      if (container) {
        dividers.set(path, title)
        const opening = ownUnits(node)
        if (opening.length > 0 && !pointsElsewhere(node)) books.push({ slug: `${path}/opening`, title, heading: title, units: opening.map(cleanUnit) })
        walk(node.children, path)
      } else {
        books.push({ slug: path, title, heading: title, units: ownUnits(node).map(cleanUnit) })
      }
    }
  }
  walk(roots, '')
  return { books, dividers }
}

const KIND_LEVELS = { v: 1, b: 2, p: 3, c: 4 }
const APPENDIX_LABEL_RE = /^appendi(?:x|ces)(?:\s+(?:[ivxlc]+|\d+|[a-z]))?\.?$/iu
// How far above its own heading level a numbered volume, book or part stands when kinds nest.
const KIND_DEPTHS = { v: -0.75, b: -0.5, p: -0.25 }

/**
 * A text with no marked headings (an ebook made from plain text) still prints them: a short
 * line that names a numbered division, "CHAPTER XII" or "第十二回　…", heads what follows. Such
 * lines become headings when there are at least three of them.
 */
export function withPrintedHeadings(blocks) {
  const levelOf = (line) => {
    if (!line || line.length > 60 || line.includes('\n')) return null
    const { kind, number } = readHeading(line)
    return kind && number !== null ? KIND_LEVELS[kind] : null
  }
  // A heading line may share its paragraph with the text that follows it.
  const printed = blocks.map((block) => {
    if (block.kind !== 'paragraph') return null
    const whole = levelOf(block.text)
    if (whole) return { level: whole }
    const first = levelOf(block.firstLine)
    return first ? { level: first, line: block.firstLine } : null
  })
  if (printed.filter(Boolean).length < 3) return blocks
  return blocks.flatMap((block, index) => {
    const found = printed[index]
    if (!found) return [block]
    const { firstLine: _line, ...paragraph } = block
    if (!found.line) return [{ ...paragraph, kind: 'heading', level: found.level, text: block.text.replace(/\s+/gu, ' ') }]
    const rest = block.text.slice(found.line.length).trim()
    return [
      { kind: 'heading', level: found.level, text: found.line.replace(/\s+/gu, ' '), ids: block.ids, chars: found.line.length, linkChars: 0 },
      { ...paragraph, text: rest, ids: [], chars: rest.replace(/\s+/gu, '').length },
    ]
  })
}

/**
 * The tree of a document whose headings mark its divisions. `blocks` run in reading order:
 * `{ kind: 'heading', level, text }` or a paragraph unit. `levels` are the heading levels that
 * divide the book, outermost first; by default every level but a lone top heading (the book's
 * own title). A heading at another level stays in the text as a paragraph. Paragraphs before the
 * first dividing heading are the front matter of the printing and are left out. With no marked
 * headings at all, the printed ones are read (`withPrintedHeadings`). `headingLevels` are
 * `[pattern, level]` pairs for a source that marks headings of different rank alike ("BOOK I" and
 * "Chapter I" both as h3): a heading the pattern matches is read at that level.
 *
 * `leaveOut` names printed titles the reviewed edition leaves out: a heading at a level that does
 * not divide the book (the book's title set again before its first chapter) is dropped, where it
 * would otherwise stay as a paragraph. With `kindsNest`, headings of one level nest by what they
 * name, for a book that sets "PART II" no larger than "CHAPTER I": a volume holds books, a book
 * parts and a part everything else at its level.
 * Levels given together as a list (`[[2, 3]]`) divide the book as one level, for a printing that
 * sets its preface larger than its books. `nestKinds` nests the headings of one place by the kind
 * of division they name, for a printing that sets "BOOK II" and "CHAPTER 1" in the same size: a
 * book holds the chapters after it, a heading that names no kind stands beside the books, and one
 * set straight under a heading that names a kind is that division's title.
 * `outerDivisions` names the printed titles that
 * divide the book and stand outside whatever is open before them, whatever their size: the
 * appendices after the last book, a first chapter set smaller than the rest under the book's
 * running title, or the notes an ebook's maker sets in a small heading after the last chapter.
 *
 * A reviewed edition can say three more things of its printed lines. `partDivisions` names the
 * titles that hold the divisions after them as a part does: a second writer's narrative with
 * chapters numbered from one. `textHeadings` names headings that are lines of the text and divide
 * nothing: an editor's remark set between two paragraphs. `openingLines` names lines, set as
 * headings or as paragraphs, that are printed over the division that follows them and open it: a
 * running heading above a chapter's number, or the title page of an account before its heading.
 * With `carryHeadingNotes`, a note cited from a heading that holds only smaller headings goes to
 * the first paragraph under them.
 */
export function treeFromHeadings(sourceBlocks, { levels, headingLevels = [], leaveOut = [], kindsNest = false, nestKinds = false, outerDivisions = [], partDivisions = [], textHeadings = [], openingLines = [], carryHeadingNotes = false, outermost = [], opening } = {}) {
  const marked = sourceBlocks.some((block) => block.kind === 'heading' && block.linkChars * 2 < block.chars) ? sourceBlocks : withPrintedHeadings(sourceBlocks)
  const reviewedLevel = (block) => (block.kind === 'heading' ? headingLevels.find(([pattern]) => pattern.test(block.text))?.[1] : undefined)
  const found = headingLevels.length === 0 ? marked : marked.map((block) => (reviewedLevel(block) === undefined ? block : { ...block, level: reviewedLevel(block) }))
  let dividing = levels
  if (!dividing) {
    const counts = new Map()
    for (const heading of found) if (heading.kind === 'heading') counts.set(heading.level, (counts.get(heading.level) ?? 0) + 1)
    dividing = [...counts.keys()].sort((left, right) => left - right)
    if (dividing.length > 1 && counts.get(dividing[0]) === 1) dividing = dividing.slice(1)
  }
  // `outermost` names printed titles that divide the book at its outermost level, though the file
  // marks them smaller (an opening part set under the same small heading as the lists before it)
  // or as a plain line ("INDEX").
  const raised = new Set(outermost.map(normalizedTitle))
  const blocks = raised.size > 0 && dividing.length > 0 ? found.map((block) => (raised.has(normalizedTitle(block.text)) ? { ...block, kind: 'heading', level: [dividing[0]].flat()[0] } : block)) : found
  const headings = blocks.filter((block) => block.kind === 'heading')
  const leftOut = new Set(leaveOut.map(normalizedTitle))
  // Each dividing level's place, outermost first; levels given together share a place.
  const placeOfLevel = new Map()
  dividing.forEach((entry, index) => {
    for (const level of [entry].flat()) placeOfLevel.set(level, index)
  })
  const dividingLevels = new Set(placeOfLevel.keys())
  const byPlace = nestKinds || dividing.some(Array.isArray)
  // The kinds the headings of one place name, outermost first.
  const kindsOfPlace = new Map()
  if (nestKinds) {
    for (const heading of headings) {
      const { kind } = readHeading(heading.text)
      if (!kind || !dividingLevels.has(heading.level)) continue
      const place = placeOfLevel.get(heading.level)
      kindsOfPlace.set(place, [...new Set([...(kindsOfPlace.get(place) ?? []), kind])].sort((left, right) => KIND_LEVELS[left] - KIND_LEVELS[right]))
    }
  }
  const rankOf = (block) => {
    const place = placeOfLevel.get(block.level)
    const kinds = kindsOfPlace.get(place) ?? []
    const kind = kinds.length > 1 ? readHeading(block.text).kind : null
    return place * 10 + (kind ? kinds.indexOf(kind) : 0)
  }
  const outer = new Set(outerDivisions.map(normalizedTitle))
  const parts = new Set(partDivisions.map(normalizedTitle))
  const inText = new Set(textHeadings.map(normalizedTitle))
  const openers = new Set(openingLines.map(normalizedTitle))
  const opensNext = (block) => openers.size > 0 && block.text.length <= 400 && openers.has(normalizedTitle(block.text))
  // Where a heading stands among the open ones: its place when levels share one or kinds nest
  // by place, else its level, and with `kindsNest` within a level the kind it names.
  const depthOf = (block) => {
    if (byPlace) return rankOf(block)
    if (parts.has(normalizedTitle(block.text))) return block.level + KIND_DEPTHS.p
    // A heading the edition leaves out holds its own text and nothing after it.
    if (!kindsNest || leftOut.has(normalizedTitle(block.text))) return block.level
    // An appendix with chapters of its own holds them as a part does.
    if (APPENDIX_LABEL_RE.test(block.text.trim())) return block.level + KIND_DEPTHS.p
    const { kind, number } = readHeading(block.text)
    return block.level + (number !== null && KIND_DEPTHS[kind] ? KIND_DEPTHS[kind] : 0)
  }
  // "Chapter II" set over "Preparations and Equipment" in a heading of the same size, with no
  // text between them, is the label of one division.
  const isLabel = (title) => {
    const text = title.trim()
    if (APPENDIX_LABEL_RE.test(text)) return true
    const { kind, number } = readHeading(text)
    return kind !== null && number !== null && text.split(/\s+/u).length <= 3
  }
  const namesDivision = (title) => {
    // "Second Autumn in the Ice" is a title, though it opens on an ordinal.
    return readHeading(title).kind !== null || /^(?:[ivxlc]+|\d+)\.?$/iu.test(title.trim()) || APPENDIX_LABEL_RE.test(title.trim())
  }
  const roots = []
  const stack = []
  // `opening` is the title the edition gives the text that stands before the first heading, where
  // that text is the book's own (a prologue) and not the front matter of the printing.
  if (opening && dividing.length > 0) {
    const first = blocks.find((block) => block.kind === 'heading' && dividingLevels.has(block.level))
    const node = { title: opening, level: first?.level ?? [dividing[0]].flat()[0], units: [], children: [] }
    roots.push(node)
    stack.push({ node, depth: depthOf({ level: node.level, text: opening }) })
  }
  let pendingNotes = []
  // Lines printed over the division that follows, held until its heading is read.
  let held = []
  const asUnit = (block) => (block.kind === 'heading' ? { text: block.text, chars: block.text.length, linkChars: 0, footnotes: block.footnotes } : block)
  const place = (node, unit) => {
    if (!unit.text) return
    // A note the heading cites goes with the division's first paragraph.
    if (pendingNotes.length > 0) {
      node.units.push({ ...unit, footnotes: [...pendingNotes, ...(unit.footnotes ?? [])] })
      pendingNotes = []
    } else {
      node.units.push(unit)
    }
  }
  const releaseHeld = () => {
    const current = stack.at(-1)?.node
    if (current) for (const unit of held) place(current, unit)
    held = []
  }
  for (const block of blocks) {
    const standsOutside = block.kind === 'heading' && outer.has(normalizedTitle(block.text))
    const lineOfText = block.kind === 'heading' && inText.has(normalizedTitle(block.text))
    if (block.kind === 'heading' && !lineOfText && !opensNext(block) && (dividingLevels.has(block.level) || standsOutside)) {
      const above = stack.at(-1)?.node
      if (!nestKinds && above && above.level === block.level && above.units.length === 0 && above.children.length === 0 && !above.labelled && isLabel(above.title) && !namesDivision(block.text) && !leftOut.has(normalizedTitle(block.text)) && !leftOut.has(normalizedTitle(above.title))) {
        above.title = `${above.title.trim()}${/[.:;!?]$/u.test(above.title.trim()) ? ' ' : ': '}${block.text.trim()}`
        above.labelled = true
        appendAll(pendingNotes, block.footnotes)
        continue
      }
      // With `nestKinds`, a heading set straight under one that names a kind is that division's title.
      const titles = nestKinds && above && above.level === block.level && !above.linkedTitle && above.units.length === 0 && above.children.length === 0 && readHeading(above.title).kind && !readHeading(block.text).kind
      const depth = titles ? stack.at(-1).depth + 1 : depthOf(block)
      if (standsOutside) stack.length = 0
      while (stack.length > 0 && stack.at(-1).depth >= depth) stack.pop()
      const node = { title: block.text, level: block.level, units: [], children: [], ...(block.linkChars * 2 >= block.chars ? { linkedTitle: true } : {}) }
      if (stack.length === 0) roots.push(node)
      else stack.at(-1).node.children.push(node)
      stack.push({ node, depth })
      pendingNotes = [...(carryHeadingNotes ? pendingNotes : []), ...(block.footnotes ?? [])]
      const opening = held
      held = []
      for (const unit of opening) place(node, unit)
      continue
    }
    if (opensNext(block)) {
      held.push(asUnit(block))
      continue
    }
    // A held line that no division follows at once stays where it is printed.
    if (held.length > 0) releaseHeld()
    const current = stack.at(-1)?.node
    if (!current) continue
    if (block.kind === 'heading' && !lineOfText && leftOut.has(normalizedTitle(block.text))) continue
    place(current, asUnit(block))
  }
  releaseHeld()
  // A chapter's heading may link back to the contents page: a linked title with running text of
  // its own, and no later heading of the same name, is the division and no line of the contents.
  const titles = new Map()
  const walk = (nodes, visit) => { for (const node of nodes) { visit(node); walk(node.children, visit) } }
  let order = 0
  walk(roots, (node) => { node.order = order++; titles.set(normalizedTitle(node.title), node.order) })
  walk(roots, (node) => {
    if (node.linkedTitle && node.units.length >= 3 && !readsAsReferenceList(node.units) && titles.get(normalizedTitle(node.title)) === node.order) delete node.linkedTitle
    delete node.order
  })
  return roots.map(mergeHeadingPairs)
}

// "CHAPTER IV" over "The Siege" printed as two headings is one division, "CHAPTER IV: The Siege".
function mergeHeadingPairs(node) {
  const children = node.children.map(mergeHeadingPairs)
  if (node.units.length === 0 && children.length === 1 && children[0].children.length === 0) {
    const [only] = children
    const joiner = /[.:;!?]$/u.test(node.title.trim()) ? ' ' : ': '
    return { ...only, title: `${node.title.trim()}${joiner}${only.title.trim()}`, level: node.level }
  }
  return { ...node, children }
}
