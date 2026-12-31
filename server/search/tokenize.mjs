// Shared tokenizer used by BOTH index build (search-index.mjs) and query parsing
// (query-parser.mjs), so a token produced while indexing a document always matches the
// identical token produced while parsing a search query typed against it. Deliberately
// tiny and dependency-free: NFC-normalize for stable snippet offsets, split on Unicode
// letters/digits, then lowercase and remove combining marks for the search key. This makes
// Scandinavian and Greek names forgiving to type (Jomsvikinga finds Jómsvíkinga) while
// snippets retain the source's original spelling.

// Chinese is written without spaces, so each character is its own token: 曹操 finds 曹 beside 操.
const TOKEN_PATTERN = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu

function foldSearchToken(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    // These letters do not decompose under NFD. Folding them here lets a reader type
    // familiar keyboard approximations such as "Ogmund", "Aegir", or "Thingvellir"
    // while the displayed text keeps Øgmund, Ægir, and Þingvellir.
    .replaceAll('ø', 'o')
    .replaceAll('æ', 'ae')
    .replaceAll('ð', 'd')
    .replaceAll('þ', 'th')
    .replaceAll('ł', 'l')
}

/**
 * @param {string} text
 * @returns {Array<{ token: string, start: number, length: number, position: number }>}
 *   `token` is lowercased and accent-folded (so an indexed token and a query token match
 *   case-insensitively even when a reader omits diacritics);
 *   `start`/`length` are character offsets into `text.normalize('NFC')` — NFC-normalized but
 *   NOT lowercased — so a caller that renders snippets from the same NFC-normalized string gets
 *   correctly-aligned, original-case occurrence highlights. (Lowercasing the offset string could
 *   shift positions for the few characters whose case fold changes length.)
 *   `position` is this token's 0-based sequential index (used for phrase adjacency: two tokens
 *   are "consecutive" when their positions differ by 1).
 */
export function tokenize(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const normalized = text.normalize('NFC')

  const tokens = []
  let position = 0
  let match
  TOKEN_PATTERN.lastIndex = 0
  while ((match = TOKEN_PATTERN.exec(normalized))) {
    const token = foldSearchToken(match[0])
    tokens.push({ token, start: match.index, length: match[0].length, position })
    position += 1
  }
  return tokens
}
