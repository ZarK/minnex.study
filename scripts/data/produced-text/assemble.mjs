// From page texts to the text of the work: page headers and numbers removed, paragraphs found
// from the indent of their first line, words divided at line ends joined, division headings
// and footnotes placed. The spelling of the print is never touched.

function patterns(list) {
  return (list ?? []).map((pattern) => new RegExp(pattern, 'u'))
}

function bare(word) {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

/**
 * Words the book prints inside a line, lower-cased: the evidence for how a word divided at a
 * line end is written when it is not divided.
 */
export function vocabularyOf(pages) {
  const vocabulary = new Set()
  for (const page of pages) {
    for (const line of page.lines) {
      const words = line.text.split(' ').filter(Boolean)
      words.forEach((word, index) => {
        if (index === words.length - 1 && word.endsWith('-')) return
        const plain = bare(word).toLowerCase()
        if (plain) vocabulary.add(plain)
      })
    }
  }
  return vocabulary
}

/**
 * Joins a line that ends in a hyphen with the first word of the next line. The hyphen goes
 * unless the book itself prints the word with the hyphen and never without it.
 */
export function joinDivided(left, right, vocabulary, report) {
  const stem = left.slice(0, -1)
  const lastWord = stem.split(' ').at(-1)
  const [firstWord] = right.split(' ')
  const joined = bare(lastWord + firstWord).toLowerCase()
  const hyphenated = bare(`${lastWord}-${firstWord}`).toLowerCase()
  if (vocabulary.has(joined)) return stem + right
  if (vocabulary.has(hyphenated)) return `${stem}-${right}`
  report?.unattestedJoins.push(`${lastWord}-${firstWord}`)
  return stem + right
}

/**
 * How far each line starts inside the edge where the lines of the page begin. Scans are seldom
 * square to the print, so the edge is a sloping line fitted through the starts of the lines,
 * with the indented lines left out of the fit step by step.
 */
export function lineIndents(lines, startOf, tolerance) {
  let kept = lines
  let slope = 0
  let offset = 0
  for (let round = 0; round < 4 && kept.length > 0; round += 1) {
    const meanTop = kept.reduce((sum, line) => sum + line.box[1], 0) / kept.length
    const meanStart = kept.reduce((sum, line) => sum + startOf(line), 0) / kept.length
    const spread = kept.reduce((sum, line) => sum + (line.box[1] - meanTop) ** 2, 0)
    slope = spread > 0 && kept.length > 2 ? kept.reduce((sum, line) => sum + (line.box[1] - meanTop) * (startOf(line) - meanStart), 0) / spread : 0
    offset = meanStart - slope * meanTop
    const next = kept.filter((line) => startOf(line) - (offset + slope * line.box[1]) <= tolerance / 2)
    if (next.length === kept.length || next.length === 0) break
    kept = next
  }
  return lines.map((line) => startOf(line) - (offset + slope * line.box[1]))
}

/**
 * pages: [{ id, width, lines: [{ text, box }] }] in reading order, with box [left, top, width, height] or null.
 * structure (from work.json):
 *   pageHeaders   patterns of lines at the head or foot of a page that are not text (page numbers,
 *                 running titles, sheet signatures); only the first two and the last two lines are tried
 *   headings      [{ level, pattern, continues, pageLinesAtMost }] for lines that are division
 *                 headings; continues true for the second line of a heading printed on two lines;
 *                 pageLinesAtMost for a heading that stands on a title page of its own (a part
 *                 title "I" is then told from a chapter heading "I"). The first rule that fits counts.
 *   footnoteStart pattern for the first line of a footnote at the foot of a page; its first
 *                 capture group is the mark that cites it in the text
 *   verse         pattern for lines kept as lines of their own (optional)
 *   verseLines    { "<page id>": [[first, last], ...] } lines of a page, counted from 1 in its
 *                 page text, that are set as verse: kept as lines, a wider gap between two
 *                 lines starts a new stanza, and a line set further in keeps two spaces for it
 *   rightToLeft   true when the script runs right to left
 * Returns { divisions, report }.
 */
export function assemblePages(pages, structure = {}) {
  const headerPatterns = patterns(structure.pageHeaders)
  const headingPatterns = (structure.headings ?? []).map(({ level, pattern, continues, pageLinesAtMost }) => ({ level, continues: continues === true, pageLinesAtMost: pageLinesAtMost ?? Infinity, pattern: new RegExp(pattern, 'u') }))
  const footnoteStart = structure.footnoteStart ? new RegExp(structure.footnoteStart, 'u') : null
  const versePattern = structure.verse ? new RegExp(structure.verse, 'u') : null
  const report = { unattestedJoins: [], headings: [], footnotesWithoutMark: [], pagesWithoutBoxes: [], removedHeaders: {} }
  const vocabulary = vocabularyOf(pages)
  const divisions = [{ level: 0, title: null, blocks: [] }]
  let paragraph = null
  let footnoteCount = 0
  // Notes wait until the paragraph that is open at the foot of their page is complete.
  let pendingNotes = []
  const close = () => {
    if (paragraph !== null) { divisions.at(-1).blocks.push({ kind: 'paragraph', text: paragraph }); paragraph = null }
    if (pendingNotes.length > 0) { divisions.at(-1).blocks.push(...pendingNotes); pendingNotes = [] }
  }
  const add = (text, startsParagraph) => {
    if (startsParagraph) close()
    if (paragraph === null) paragraph = text
    else if (paragraph.endsWith('-') && !paragraph.endsWith(' -')) paragraph = joinDivided(paragraph, text, vocabulary, report)
    else paragraph = `${paragraph} ${text}`
  }

  for (const page of pages) {
    const verseRanges = structure.verseLines?.[page.id] ?? []
    page.lines.forEach((line, index) => { line.verse = verseRanges.some(([first, last]) => index + 1 >= first && index + 1 <= last) })
    let lines = page.lines.filter((line) => line.text.trim())
    const isHeader = (line) => headerPatterns.some((pattern) => pattern.test(line.text))
    const drop = new Set()
    for (const index of [0, 1, lines.length - 2, lines.length - 1]) if (lines[index] && isHeader(lines[index])) drop.add(index)
    for (const index of drop) report.removedHeaders[lines[index].text] = (report.removedHeaders[lines[index].text] ?? 0) + 1
    lines = lines.filter((_, index) => !drop.has(index))

    let notes = []
    if (footnoteStart) {
      const first = lines.findIndex((line, index) => index > 0 && footnoteStart.test(line.text))
      if (first >= 0) { notes = lines.slice(first); lines = lines.slice(0, first) }
    }

    const boxed = lines.length > 0 && lines.every((line) => line.box)
    if (!boxed && lines.length > 0) report.pagesWithoutBoxes.push(page.id)
    // The edge where lines begin: left for left-to-right scripts, right for right-to-left ones.
    const startOf = (line) => (structure.rightToLeft ? -(line.box[0] + line.box[2]) : line.box[0])
    const indent = (page.width ?? 2000) * 0.012
    const headingOf = (text) => headingPatterns.find((rule) => lines.length <= rule.pageLinesAtMost && rule.pattern.test(text))
    const body = lines.filter((line) => !line.verse && !headingOf(line.text.trim()))
    const verseLeft = Math.min(...lines.filter((line) => line.verse && line.box).map((line) => line.box[0]))
    const indents = new Map(boxed ? lineIndents(body, startOf, indent).map((value, index) => [body[index], value]) : [])
    const pageBlocksFrom = divisions.at(-1).blocks.length
    const pageDivisionFrom = divisions.length

    for (const [index, line] of lines.entries()) {
      const text = line.text.trim()
      const heading = headingOf(text)
      if (heading) {
        close()
        const last = divisions.at(-1)
        // A heading printed on two lines ("III" over "LAVRANS BJØRGULFSØN") is one heading.
        if (heading.continues && last.title !== null && last.level === heading.level && last.blocks.length === 0) {
          last.title = `${last.title} ${text}`
          report.headings.at(-1).title = last.title
          continue
        }
        divisions.push({ level: heading.level, title: text, blocks: [] })
        report.headings.push({ page: page.id, level: heading.level, title: text })
        continue
      }
      if (line.verse || versePattern?.test(text)) {
        close()
        const last = divisions.at(-1).blocks.at(-1)
        const set = line.verse && line.box && line.box[0] - verseLeft > indent * 2 ? `  ${text}` : text
        const before = lines[index - 1]
        // A gap of most of a line's height between two lines of verse is the space between stanzas.
        const sameStanza = !(line.verse && line.box && before?.box) || line.box[1] - (before.box[1] + before.box[3]) < line.box[3] * 0.9
        if (last?.kind === 'verse' && last.page === page.id && last.lastLine === index - 1 && sameStanza) { last.lines.push(set); last.lastLine = index }
        else divisions.at(-1).blocks.push({ kind: 'verse', lines: [set], page: page.id, lastLine: index })
        continue
      }
      const indented = boxed && indents.get(line) > indent
      // A division's first line starts a paragraph whether or not the printer indented it.
      add(text, indented || (paragraph === null))
    }

    if (notes.length > 0) {
      const texts = []
      for (const line of notes) {
        if (footnoteStart.test(line.text)) texts.push({ mark: line.text.match(footnoteStart)[1] ?? '', text: line.text.replace(footnoteStart, '').trim() })
        else if (texts.at(-1).text.endsWith('-')) texts.at(-1).text = joinDivided(texts.at(-1).text, line.text.trim(), vocabulary, report)
        else texts.at(-1).text += ` ${line.text.trim()}`
      }
      for (const note of texts) {
        footnoteCount += 1
        const id = String(footnoteCount)
        // The mark is looked for in the text of this page: the open paragraph first, then the page's closed blocks, last first.
        const cite = (text) => { const at = note.mark ? text.lastIndexOf(note.mark) : -1; return at < 0 ? null : `${text.slice(0, at).replace(/\s+$/u, '')}[^${id}]${text.slice(at + note.mark.length)}` }
        let cited = false
        if (paragraph !== null && cite(paragraph) !== null) { paragraph = cite(paragraph); cited = true }
        for (let d = divisions.length - 1; !cited && d >= pageDivisionFrom - 1; d -= 1) {
          const blocks = divisions[d].blocks
          for (let b = blocks.length - 1; !cited && b >= (d === pageDivisionFrom - 1 ? pageBlocksFrom : 0); b -= 1) {
            if (blocks[b].kind === 'paragraph' && cite(blocks[b].text) !== null) { blocks[b].text = cite(blocks[b].text); cited = true }
          }
        }
        if (!cited) { report.footnotesWithoutMark.push({ page: page.id, mark: note.mark, text: note.text.slice(0, 60) }); if (paragraph !== null) paragraph += `[^${id}]`; else add(`[^${id}]`, true) }
        pendingNotes.push({ kind: 'footnote', id, text: note.text })
      }
    }
    if (paragraph === null) close()
  }
  close()
  for (const division of divisions) for (const block of division.blocks) { delete block.page; delete block.lastLine }
  return { divisions: divisions.filter((division) => division.title !== null || division.blocks.length > 0), report }
}
