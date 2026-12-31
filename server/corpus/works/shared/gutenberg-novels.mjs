// Novels as Project Gutenberg's plain-text files print them: chapters numbered in Roman numerals
// or spelled out, under the volume, book or part they stand in, and headings set in capitals.

import { romanNumeralValue } from '../../chaptered-prose.mjs'

const UNITS = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN']
const ORDINALS = ['', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH', 'ELEVENTH', 'TWELFTH', 'THIRTEENTH', 'FOURTEENTH', 'FIFTEENTH', 'SIXTEENTH', 'SEVENTEENTH', 'EIGHTEENTH', 'NINETEENTH']
const TENS = { TWENTY: 20, THIRTY: 30, FORTY: 40, FIFTY: 50, SIXTY: 60, SEVENTY: 70, EIGHTY: 80, NINETY: 90 }
const TENTHS = { TWENTIETH: 20, THIRTIETH: 30, FORTIETH: 40, FIFTIETH: 50, SIXTIETH: 60, SEVENTIETH: 70, EIGHTIETH: 80, NINETIETH: 90 }

/** A number as a heading spells it: "FIRST", "TWENTY-SECOND", "THIRTEEN", "THE FIRST". Null when it is none. */
export function spelledNumber(printed) {
  const words = printed.toUpperCase().replace(/^THE\s+/u, '').replace(/\.$/u, '').trim().split(/[\s-]+/u)
  const small = (word) => (UNITS.indexOf(word) > 0 ? UNITS.indexOf(word) : ORDINALS.indexOf(word) > 0 ? ORDINALS.indexOf(word) : null)
  if (words.length === 1) return small(words[0]) ?? TENS[words[0]] ?? TENTHS[words[0]] ?? null
  if (words.length === 2 && TENS[words[0]] && small(words[1]) && small(words[1]) < 10) return TENS[words[0]] + small(words[1])
  return null
}

// Words a heading in capitals keeps small, past the first word of a sentence.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'with'])
const ROMAN_WORD = /^(?=[ivxlc])(?:x{0,3})(?:ix|iv|v?i{0,3})$/u

/**
 * A heading set in capitals, as a title: "THE POOR TORTOISE.  NEW CHANGES FOR NYDIA." A word the
 * heading itself sets in small letters stays as printed.
 */
export function capitalsAsTitle(printed) {
  const title = printed.replace(/\s+/gu, ' ').replace(/(?<!\p{Lu}\.\p{Lu})\.$/u, '')
  const inCapitals = (word) => /\p{Lu}/u.test(word) && !/\p{Ll}/u.test(word)
  const words = title.split(' ')
  if (words.filter(inCapitals).length < words.length / 2) return title
  let opens = true
  return words.map((word) => {
    const first = opens
    opens = /[.!?:—]["”’')]*$/u.test(word)
    if (!inCapitals(word)) return word
    // Initials keep their capitals: "W.S.", "M.P."
    if (/^(?:\p{Lu}\.){2,}[,;:]?$/u.test(word)) return word
    const bare = word.toLowerCase().replace(/[^\p{L}'’-]/gu, '')
    if (!first && SMALL_WORDS.has(bare)) return word.toLowerCase()
    if (ROMAN_WORD.test(bare) && bare.length > 1) return word
    // A name behind D’, O’, L’ or M’ keeps its own capital: "D’EYNCOURT".
    return word.toLowerCase()
      .replace(/(^['’]?|[-—“"‘(])(\p{L})/gu, (_match, before, letter) => `${before}${letter.toUpperCase()}`)
      .replace(/^([DOLM][’'])(\p{L})(?=\p{L}{2})/u, (_match, before, letter) => `${before}${letter.toUpperCase()}`)
  }).join(' ')
}

const under = (part, segment) => (part ? `${part}/${segment}` : segment)

/** A section that stands alone wherever it is printed: a preface, a postscript, the author's notes. */
export const standsAlone = (pattern, path, title, more = {}) => ({ pattern, path: () => path, title, ...more })

/** A section that belongs to the part it is printed in: an introduction to one volume. */
export const insidePart = (pattern, segment, title, more = {}) => ({ pattern, path: (_match, part) => under(part, segment), title, ...more })

/** Chapters numbered in Roman numerals, under the part they are printed in. */
export const romanChapters = (pattern = /^CHAPTER ([IVXLC]+)\.?$/u, more = {}) => ({
  pattern,
  path: (match, part) => under(part, `c${romanNumeralValue(match[1])}`),
  ...more,
})

/** Chapters numbered in words ("CHAPTER TWENTY-FIRST."), under the part they are printed in. */
export const spelledChapters = (pattern = /^CHAPTER ([A-Z]+(?:-[A-Z]+)?)\.?$/u, more = {}) => ({
  pattern,
  path: (match, part) => {
    const number = spelledNumber(match[1])
    if (!number) throw new Error(`${match[0]} is not a chapter number.`)
    return under(part, `c${number}`)
  },
  ...more,
})

/** The plates and their captions, which the reading text leaves out. */
export const ILLUSTRATIONS = /^\[Illustration[^\]]*\]?$/u

/** The typist's marks around words in italics, which the reading text does not show. */
export const ITALIC_MARKS = [[/_+/gu, '']]
