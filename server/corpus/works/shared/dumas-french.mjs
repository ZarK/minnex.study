// Dumas in French, as Project Gutenberg prints the novels: chapter headings, tables and typist's marks.

// French chapter titles in capitals: names and nouns take a capital, the small words none.
const SMALL_FRENCH_WORDS = new Set(['a', 'à', 'au', 'aux', 'avec', 'ce', 'ces', 'dans', 'de', 'des', 'du', 'elle', 'en', 'est', 'et', 'il', 'la', 'le', 'les', 'ne', 'ni', 'ou', 'où', 'par', 'pas', 'pour', 'que', 'qui', 'sa', 'se', 'ses', 'son', 'sur', 'un', 'une'])
const ROMAN_WORD = /^x{0,3}(?:ix|iv|v?i{1,3}|v|x)$/u

export function readableFrenchHeading(printed) {
  const title = printed.replace(/_/gu, '').replace(/\.$/u, '')
  const letters = title.replace(/\P{L}/gu, '')
  if (letters.replace(/\P{Lu}/gu, '').length < letters.length * 0.6) return title
  const capital = (word) => word.replace(/\p{L}/u, (letter) => letter.toUpperCase())
  return title.toLowerCase().split(' ').map((word, index) => {
    if (ROMAN_WORD.test(word.replace(/[.,;:!?]+$/u, '')) && word !== 'v') return word.toUpperCase()
    if (word === 'mm.' || /^\p{L}\.\p{L}\.?$/u.test(word)) return word.toUpperCase()
    if (/^(?:qu|n|s|c|j)['’]/u.test(word)) return index === 0 ? capital(word) : word
    if (index > 0 && SMALL_FRENCH_WORDS.has(word)) return word
    return word.split('-').map((piece) => capital(piece).replace(/^([ld]['’])(\p{L})/iu, (_match, article, letter) => `${index === 0 ? capital(article) : article.toLowerCase()}${letter.toUpperCase()}`)).join('-')
  }).join(' ')
}

// Dumas's chapters in French. Tomes restart the path, and a title under the number can run on.
const dumasChapterPath = (_match, part, count) => `${part ? `${part}/` : ''}c${count}`
const DUMAS_CHAPTER = { path: dumasChapterPath, titled: readableFrenchHeading, wraps: true }
export const DUMAS_NUMBERED_CHAPTERS = { pattern: /^([IVXLC]+)$/u, title: (match) => `Chapitre ${match[1]}`, ...DUMAS_CHAPTER }
export const DUMAS_NAMED_CHAPTERS = { pattern: /^(?:CHAPITRE|Chapitre) (PREMIER|[IVXLC]+)\.?$/u, title: (match) => `Chapitre ${match[1] === 'PREMIER' ? 'I' : match[1]}`, ...DUMAS_CHAPTER }
export const DUMAS_TABLE = { pattern: /^TABLE DES MATI[ÈE]RES\b.*$/u, skip: true }

export const DUMAS_LEAVE_OUT = /^(?:- \d+ -|FIN(?: D[EU] .*)?\.?|\[Illustration.*)$/u
// Stray typist's marks: leftover italics, a stray paragraph tag, and stars over damaged letters.
export const DUMAS_CHARACTERS = [[/fa\*\*\*e/gu, 'fausse'], [/faite\* /gu, 'faites '], [/\*+<p>\*+ /gu, ''], [/([\p{L},])\*+/gu, '$1'], [/_+/gu, '']]
