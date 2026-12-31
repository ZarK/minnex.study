// Sentence-boundary trimming for provider extracts (issue #52; the live Pleiades bug
// ended a preview at "was built ca."). When a cap forces a cut, the extract ends at the
// last real sentence end inside the window — a period that closes an abbreviation
// ("ca.", "c.", "e.g.", a single initial) never counts as one — and a single sentence
// longer than the whole cap keeps the hard cut with an ellipsis rather than vanishing.

const ABBREVIATIONS = new Set(['ca', 'c', 'cf', 'e.g', 'eg', 'etc', 'i.e', 'ie', 'vs', 'no', 'st', 'mt', 'dr', 'fl'])

function isSentenceEnd(text, index) {
  const character = text[index]
  if (character !== '.' && character !== '!' && character !== '?') return false
  const next = text[index + 1]
  if (next !== undefined && next !== ' ' && next !== '"' && next !== ')' && next !== ']' && next !== "'") return false
  if (character === '.') {
    const before = text.slice(0, index)
    const wordMatch = /([A-Za-z][A-Za-z.]*)$/.exec(before)
    if (wordMatch) {
      const word = wordMatch[1].toLowerCase().replace(/\.$/, '')
      if (word.length === 1 || ABBREVIATIONS.has(word)) return false
    }
  }
  return true
}

export function cutOnSentenceBoundary(text, max) {
  if (typeof text !== 'string') return ''
  if (text.length <= max) return text
  const window = text.slice(0, max)
  for (let index = window.length - 1; index > 0; index -= 1) {
    if (!isSentenceEnd(window, index)) continue
    // Include a closing quote/bracket that hugs the terminator.
    let end = index + 1
    while (end < window.length && ('"\')]'.includes(window[end]))) end += 1
    return window.slice(0, end).trimEnd()
  }
  return `${window.trimEnd()}…`
}
