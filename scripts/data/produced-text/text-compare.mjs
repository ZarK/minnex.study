// Comparison of two readings of the same printed page.
//
// A reading is a list of printed lines. Readings are compared in a normal form that removes
// only what a reader of the page would not call a difference in the text: the Unicode form,
// runs of spaces, the space a printer sets before ; : ! ? and inside « », and the several code
// points for the same dash, quote or apostrophe. Letters, accents, capitals and punctuation
// marks are never folded: "rábia" and "rabia" disagree, and so do "ى" and "ي".

const DASHES = /[‐‑‒–—―−]/gu
const SINGLE_QUOTES = /[‘’‚‛ʼ`´]/gu
const DOUBLE_QUOTES = /[“”„‟]/gu
// Tatweel only stretches an Arabic word to fill the line; it is not a letter.
const TATWEEL = /ـ/gu
const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿­]/gu

// What a work says about its print (work.json "conventions"), set by openWorkspace:
//   closedDashes    the print sets its dashes close to the words on both sides ("Goi—me dijo:—sé"),
//                   so a space a reading puts beside a dash is not a difference in the text
//   lowClosingQuote the print closes its quotations with the low mark „ ; a reading that writes
//                   it as two commas, or apart from the word before it, prints the same mark
let conventions = {}

export function useConventions(of) {
  conventions = of ?? {}
}

/** The normal form of one printed line. */
export function normalLine(line) {
  // In right-to-left print the same pair of angle quotes is encoded either way round, so in a
  // line of Arabic script both become the plain double quote, standing apart from the words.
  let source = /\p{Script=Arabic}/u.test(line) ? line.replace(/[«»]/gu, ' " ') : line
  if (conventions.lowClosingQuote) source = source.replace(/\s*(?:,,|„)/gu, '„')
  const normal = source
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(TATWEEL, '')
    .replace(/ | | /gu, ' ')
    .replace(DASHES, '—')
    // A hyphen between spaces is the printer's dash; a hyphen at the end of a line stays a hyphen.
    .replace(/(^|\s)-(?=\s)/gu, '$1—')
    // No word begins with a hyphen: before a letter, after a space or a punctuation mark, it is the dash of speech.
    .replace(/(^|[\s,.;:!?»])-(?=[\p{L}¿¡«])/gu, '$1—')
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(/\.\s\.(?:\s\.)*/gu, (dots) => dots.replace(/\s/gu, ''))
    .replace(/…/gu, '...')
    .replace(/\s+([;:!?,.»؛؟،])/gu, '$1')
    .replace(/([«¿¡])\s+/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
  return conventions.closedDashes ? normal.replace(/\s*—\s*/gu, '—') : normal
}

export function normalLines(lines) {
  return lines.map(normalLine).filter((line) => line.length > 0)
}

/** Words of a page with the printed line each stands on. */
export function pageTokens(lines) {
  const tokens = []
  lines.forEach((line, lineIndex) => {
    for (const text of normalLine(line).split(' ')) if (text) tokens.push({ text, line: lineIndex })
  })
  return tokens
}

/**
 * The longest common subsequence of two word lists, as pairs of indexes. Pages hold a few
 * hundred words, so the full table is small.
 */
export function matchTokens(a, b) {
  const rows = a.length + 1
  const columns = b.length + 1
  const table = new Uint16Array(rows * columns)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * columns + j] = a[i] === b[j]
        ? table[(i + 1) * columns + j + 1] + 1
        : Math.max(table[(i + 1) * columns + j], table[i * columns + j + 1])
    }
  }
  const pairs = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { pairs.push([i, j]); i += 1; j += 1 }
    else if (table[(i + 1) * columns + j] >= table[i * columns + j + 1]) i += 1
    else j += 1
  }
  return pairs
}

/**
 * Every place where two readings of a page differ. A disagreement is a maximal run of words
 * that one or both readings hold between two words they agree on.
 */
export function compareReadings(linesA, linesB) {
  const a = pageTokens(linesA)
  const b = pageTokens(linesB)
  const pairs = matchTokens(a.map((token) => token.text), b.map((token) => token.text))
  const disagreements = []
  let previousA = -1
  let previousB = -1
  const push = (aStart, aEnd, bStart, bEnd) => disagreements.push({
    a: a.slice(aStart, aEnd).map((token) => token.text).join(' '),
    b: b.slice(bStart, bEnd).map((token) => token.text).join(' '),
    aStart,
    aEnd,
    bStart,
    bEnd,
  })
  for (const [indexA, indexB] of [...pairs, [a.length, b.length]]) {
    const countA = indexA - previousA - 1
    const countB = indexB - previousB - 1
    // Neighbouring words that each reading has, one for one and alike, are disputed one by one:
    // "mellem feiden" against "mellom felden" is two questions, and each reading may be right once.
    const wordForWord = countA === countB && countA > 1 && a.slice(previousA + 1, indexA).every((token, offset) => {
      const other = b[previousB + 1 + offset].text
      return editDistance(token.text, other) * 2 <= Math.max([...token.text].length, [...other].length)
    })
    if (wordForWord) for (let offset = 0; offset < countA; offset += 1) push(previousA + 1 + offset, previousA + 2 + offset, previousB + 1 + offset, previousB + 2 + offset)
    else if (countA > 0 || countB > 0) push(previousA + 1, indexA, previousB + 1, indexB)
    previousA = indexA
    previousB = indexB
  }
  return { a, b, agreed: pairs.length, disagreements }
}

/** The printed lines of reading A that a disagreement touches (a run with no A words borrows its neighbours' lines). */
export function disagreementLines(tokensA, disagreement) {
  if (tokensA.length === 0) return [0, 0]
  if (disagreement.aEnd > disagreement.aStart) return [tokensA[disagreement.aStart].line, tokensA[disagreement.aEnd - 1].line]
  const before = tokensA[Math.max(0, disagreement.aStart - 1)].line
  const after = tokensA[Math.min(tokensA.length - 1, disagreement.aStart)].line
  return [before, after]
}

/**
 * What a third reading of the disputed lines prints at the place of a disagreement.
 * `lineWords` are the words of reading A on those lines, `start` and `end` bound the disputed
 * run inside them, and `third` are the words of the third reading. The words next to the run
 * anchor it; when the third reading does not hold an anchor the place cannot be found and the
 * answer is null.
 */
export function variantAt(lineWords, start, end, third) {
  const pairs = matchTokens(lineWords, third)
  // Words between the run and the nearest word both have must stand one for one and be alike
  // ("Skamkelig" for "Skammelig"); then the place of the run in the third reading is certain.
  const alike = (expected, from, count) => {
    if (from < 0 || from + count > third.length) return false
    for (let offset = 0; offset < count; offset += 1) {
      const left = lineWords[expected + offset]
      const right = third[from + offset]
      if (editDistance(left, right) * 2 > Math.max([...left].length, [...right].length)) return false
    }
    return true
  }
  const before = pairs.filter(([index]) => index < start).at(-1) ?? [-1, -1]
  const from = before[1] + (start - before[0])
  if (!alike(before[0] + 1, before[1] + 1, start - before[0] - 1)) return null
  const after = pairs.find(([index]) => index >= end) ?? [lineWords.length, third.length]
  const to = after[1] - (after[0] - end)
  if (to < from || !alike(end, to, after[0] - end)) return null
  return third.slice(from, to).join(' ')
}

/**
 * The decision rule for a disagreement { a, b, lineWords, runEnd }, given what two further
 * readers printed at its place (null when a reading could not be placed). Returns
 * { chosen: 'a' | 'b' | 'other', text } or null when the eye must decide:
 *   - both readers must print the same words;
 *   - on worn type a hyphen at a line end is read as a full stop or a raised dot, so where the
 *     words taken end without a hyphen and reading A or B has the same word with one, the eye decides.
 */
export function settleDisagreement(disagreement, first, second) {
  if (first === null || first !== second) return null
  if (disagreement.runEnd === disagreement.lineWords.length) {
    const bare = (words) => words.replace(/[-.·•]$/u, '')
    if ([disagreement.a, disagreement.b].some((other) => other !== first && bare(other) === bare(first) && other.endsWith('-') && !first.endsWith('-'))) return null
  }
  return { chosen: first === disagreement.a ? 'a' : first === disagreement.b ? 'b' : 'other', text: first }
}

/**
 * A reading of a crop can hold slivers of the lines above and below the disputed ones. Of the
 * lines the reader wrote, this returns the words of the run of `count` lines that shares most
 * words with the words expected there.
 */
export function bestLines(readLines, expectedWords, count) {
  const lines = readLines.map((line) => pageTokens([line]).map((token) => token.text)).filter((words) => words.length > 0)
  let best = []
  let bestShared = -1
  for (let first = 0; first + Math.min(count, lines.length) <= lines.length; first += 1) {
    const words = lines.slice(first, first + count).flat()
    const shared = matchTokens(expectedWords, words).length
    if (shared > bestShared) { best = words; bestShared = shared }
  }
  return best
}

/** Levenshtein distance between two strings, counted in characters (code points). */
export function editDistance(left, right) {
  const a = [...left]
  const b = [...right]
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let previous = new Uint32Array(b.length + 1)
  let current = new Uint32Array(b.length + 1)
  for (let j = 0; j <= b.length; j += 1) previous[j] = j
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(substitution, previous[j] + 1, current[j - 1] + 1)
    }
    ;[previous, current] = [current, previous]
  }
  return previous[b.length]
}

/** Character errors of a page text against the checked text of the same page, in the normal form. */
export function characterErrors(lines, checkedLines) {
  // Line ends count as spaces: the produced text keeps the words of the page, not its lines.
  const text = normalLines(lines).join(' ')
  const checked = normalLines(checkedLines).join(' ')
  // The second count leaves spaces out: where a printer sets words close, a space is a judgement.
  const tight = (value) => value.replace(/ /gu, '')
  return { errors: editDistance(text, checked), characters: [...checked].length, errorsWithoutSpaces: editDistance(tight(text), tight(checked)) }
}
