// Reading helpers that works of several authors share: chapter paths, headings set in capitals,
// and Chinese chapter numerals.

// Words a chapter title in capitals keeps small, past its first word.
const SMALL_TITLE_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'his', 'in', 'of', 'on', 'the', 'to', 'with'])

export function readableHeading(capitals) {
  return capitals.toLowerCase().replace(/\.$/u, '').split(' ')
    .map((word, index) => (index > 0 && SMALL_TITLE_WORDS.has(word) ? word : word.replace(/\p{L}/u, (letter) => letter.toUpperCase())))
    .join(' ')
}

export const chapterRange = (count, prefix = '') => Array.from({ length: count }, (_, index) => `${prefix}c${index + 1}`)

// Chinese chapter numbers read positionally ("一二○") or as words ("二十一").
export function chineseNumber(numeral) {
  const digits = { '〇': 0, '○': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }
  if (![...numeral].some((character) => character === '十' || character === '百')) {
    return Number([...numeral].map((character) => digits[character]).join(''))
  }
  let total = 0
  let current = 0
  for (const character of numeral) {
    if (character === '百') { total += (current || 1) * 100; current = 0 } else if (character === '十') { total += (current || 1) * 10; current = 0 } else current = digits[character]
  }
  return total + current
}
