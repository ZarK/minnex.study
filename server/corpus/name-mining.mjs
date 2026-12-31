// The names a work prints, mined from its own text and nothing else (pure, no I/O).
//
// A name is a run of capitalised words, with the connectors a language sets inside names (de, van,
// of, the in an epithet). Candidates are counted away from sentence starts, and a word the same book
// also writes in lower case about as often is a common word, not a name. Language is never named:
// capitalisation, the book's own lower-case vocabulary and its own frequencies decide.
//
// This stage only proposes. Whether a candidate is a place, a person with an identity, or a name in
// the text with none is decided against reviewed sources in name-linking.mjs.

const CONNECTORS = new Set(['de', 'du', 'des', 'di', 'da', 'del', 'della', 'van', 'von', 'der', 'den', 'la', 'le', 'of', 'y', 'ibn', 'bin', 'al', 'el', 'af', 'av', 'og', 'zu', 'ten', 'ter', 'ap', 'mac', 'ben', 'the'])
const WORD = /[\p{L}\p{M}][\p{L}\p{M}’'\-.]*[\p{L}\p{M}]|[\p{L}\p{M}]/gu
const isCapital = (word) => /^\p{Lu}/u.test(word) || /^[dDlL][’']\p{Lu}/u.test(word)
const POSSESSIVE = /[’']s$/u
const SPACES = /^\s+$/u

/** Strips a possessive: "d’Artagnan’s" is "d’Artagnan". */
export const stripPossessive = (form) => form.replace(POSSESSIVE, '')

function wordsOf(text) {
  return [...text.matchAll(WORD)].map((match) => ({ word: match[0], index: match.index, end: match.index + match[0].length }))
}

/**
 * @param {Array<{ book: string, unit: string, text: string }>} units the work's reading units
 * @param {{ minNonInitial?: number, minUnits?: number }} [options]
 * @returns {Array<{ form: string, total: number, nonInitial: number, units: number, tokens: number, quote: string, where: { book: string, unit: string } }>}
 */
export function mineNames(units, { minNonInitial = 2, minUnits = 2 } = {}) {
  const lower = new Map()
  for (const { text } of units) {
    for (const { word } of wordsOf(text)) {
      if (!isCapital(word)) lower.set(word, (lower.get(word) ?? 0) + 1)
    }
  }
  // A first word the book writes in lower case this often ("and", "but", "the") is not part of a name.
  const commonWord = (word) => (lower.get(word.toLocaleLowerCase()) ?? 0) >= 20

  const spans = new Map()
  for (const { book, unit, text } of units) {
    const words = wordsOf(text)
    let i = 0
    while (i < words.length) {
      if (!isCapital(words[i].word)) { i += 1; continue }
      let j = i
      while (j + 1 < words.length) {
        const next = words[j + 1]
        if (isCapital(next.word) && SPACES.test(text.slice(words[j].end, next.index))) { j += 1; continue }
        if (CONNECTORS.has(next.word) && j + 2 < words.length && isCapital(words[j + 2].word) && SPACES.test(text.slice(words[j].end, next.index)) && SPACES.test(text.slice(next.end, words[j + 2].index))) { j += 2; continue }
        break
      }
      // "And Athos" at a sentence start: the common word comes off, the name stays.
      let first = i
      while (first < j && commonWord(words[first].word)) first += 1
      const start = words[first].index
      const end = words[j].end
      const form = text.slice(start, end).replace(/\s+/gu, ' ')
      const before = text.slice(0, start).trimEnd()
      // Spanish opens a question or a cry with a mark of its own ("¡Viva España!"): the word after it starts a sentence.
      const initial = before.length === 0 || /[.!?¡¿:«“"—–\-]$/u.test(before)
      const entry = spans.get(form) ?? { form, total: 0, nonInitial: 0, units: new Set(), quote: null, quoteInitial: true, tokens: j - first + 1, where: { book, unit } }
      entry.total += 1
      if (!initial) entry.nonInitial += 1
      entry.units.add(`${book}/${unit}`)
      if (entry.quote === null || (entry.quoteInitial && !initial)) {
        entry.quote = text.slice(Math.max(0, start - 50), Math.min(text.length, end + 50)).replace(/\s+/gu, ' ')
        entry.quoteInitial = initial
        entry.where = { book, unit }
      }
      spans.set(form, entry)
      i = j + 1
    }
  }

  // The same name with and without a possessive is one name.
  const merged = new Map()
  for (const entry of spans.values()) {
    const form = stripPossessive(entry.form)
    const known = merged.get(form)
    if (known) {
      known.total += entry.total
      known.nonInitial += entry.nonInitial
      for (const key of entry.units) known.units.add(key)
    } else {
      merged.set(form, { ...entry, form, units: new Set(entry.units) })
    }
  }

  const candidates = []
  for (const entry of merged.values()) {
    if (entry.form.length <= 2) continue
    if (entry.nonInitial < minNonInitial || entry.units.size < minUnits) continue
    // A single word the book also writes in lower case about as often is a common word.
    if (entry.tokens === 1 && (lower.get(entry.form.toLocaleLowerCase()) ?? 0) * 4 >= entry.total) continue
    candidates.push({ form: entry.form, lower: lower.get(entry.form.toLocaleLowerCase()) ?? 0, total: entry.total, nonInitial: entry.nonInitial, units: entry.units.size, tokens: entry.tokens, quote: entry.quote, where: entry.where })
  }
  return candidates.sort((left, right) => right.total - left.total || left.form.localeCompare(right.form))
}

/** The lower-case words standing right after a name in the text (same sentence), counted. */
export function followingWords(units, form) {
  const counts = new Map()
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}’'-])${escaped}(?:[’']s)?\\s+(\\p{Ll}[\\p{L}’']*)`, 'gu')
  let total = 0
  for (const { text } of units) {
    for (const match of text.matchAll(pattern)) counts.set(match[1], (counts.get(match[1]) ?? 0) + 1)
  }
  for (const n of counts.values()) total += n
  return { counts, total }
}

/**
 * What follows a name in the same sentence: for each of the next `window` words, in how many
 * occurrences it stands there (once per occurrence). A person is followed by the words that speak
 * of a person (he, she, his, her), a place by those that speak of a thing; the book teaches which.
 */
export function wordsAfter(units, form, window = 8) {
  const counts = new Map()
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}’'-])${escaped}(?![\\p{L}\\p{N}-])([^.!?]*)`, 'gu')
  const sets = []
  let occurrences = 0
  for (const { text } of units) {
    for (const match of text.matchAll(pattern)) {
      occurrences += 1
      const words = new Set((match[1].toLocaleLowerCase().match(/[\p{L}’']+/gu) ?? []).slice(0, window))
      sets.push(words)
      for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  return { counts, occurrences, sets }
}

/** The lower-case words standing right before a name in the text, counted, and how often it stands anywhere. */
export function precedingWords(units, form) {
  const counts = new Map()
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}’'-])(?:([\\p{L}’']+)\\s+)?([\\p{L}’']+)\\s+${escaped}(?![\\p{L}\\p{N}-])`, 'gu')
  let total = 0
  for (const { text } of units) {
    for (const match of text.matchAll(pattern)) {
      total += 1
      // "King of France", "Duke of Buckingham": a word after a capitalised title says whose man it is, not
      // where a place is, so it is not counted.
      if (match[1] && /^\p{Lu}/u.test(match[1])) continue
      if (/^\p{Ll}/u.test(match[2])) counts.set(match[2], (counts.get(match[2]) ?? 0) + 1)
    }
  }
  return { counts, total }
}
