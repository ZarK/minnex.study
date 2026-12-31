// Shared query-string parser for the local search (search-service.mjs is the only caller).
// Recognizes quoted phrases, `field:value` restrictions, and (via the injected
// `resolveCanonical` callback) a natural or canonical corpus address embedded in the free text
// -- e.g. typing "John 3:16" both tokenizes to ['john','3','16'] for ordinary token matching AND
// resolves to a canonical Bible address the index can look up directly (search-index.mjs's
// addressIndex).
//
// Corpus-neutral by construction: this module knows nothing about Bible/Odyssey address
// grammar. `resolveCanonical` is supplied by the caller (search-service.mjs wires it to
// CorpusService#resolve), so corpus specifics never leak in here.

import { tokenize } from './tokenize.mjs'

// Exported so server/search/search-service.mjs's suggest() can offer `field:` completions
// from this exact set (never a hand-duplicated copy that could drift), and so
// tests/search-suggest.test.mjs can assert the client's mirrored field-list constant
// (src/domain/search.ts's SEARCH_QUERY_FIELDS) stays in sync with it.
//
//   note     search inside Notes only        folder   Notes in one folder
//   tag      Notes carrying a tag            book     passages of one book (GEN, JHN, 1)
//   edition  passages of one edition (ASV)   entity   people and places whose name matches
//   address  passages at or under an address
export const KNOWN_FIELDS = new Set(['note', 'folder', 'tag', 'book', 'edition', 'entity', 'address'])

// Matches, in priority order: `field:"quoted value"`, a bare `"quoted phrase"`, or any
// other whitespace-delimited word (which may itself turn out to be `field:value`).
const WORD_PATTERN = /([A-Za-z]+):"([^"]*)"|"([^"]*)"|(\S+)/g

/**
 * @param {string} raw the raw query string a user typed
 * @param {{ resolveCanonical?: (text: string) => Promise<{ corpusId: string, address: string }|null> }} [options]
 * @returns {Promise<{
 *   phrases: string[][],
 *   tokens: string[],
 *   textTokens: string[],
 *   fields: Record<string, string>,
 *   canonical?: { corpusId: string, address: string },
 * }>}
 *   `textTokens` is every free-text word the reader typed, in typed order, quoted phrases
 *   included: what a title is compared against when people, places and notes are matched by
 *   their name.
 */
export async function parseQuery(raw, { resolveCanonical } = {}) {
  const input = typeof raw === 'string' ? raw : ''
  const phrases = []
  const fields = {}
  const freeWords = []
  const textTokens = []

  WORD_PATTERN.lastIndex = 0
  let match
  while ((match = WORD_PATTERN.exec(input))) {
    const [, fieldName, fieldQuotedValue, quotedPhrase, plainWord] = match

    if (fieldName !== undefined) {
      const value = fieldQuotedValue.trim()
      if (KNOWN_FIELDS.has(fieldName.toLowerCase()) && value.length > 0) {
        fields[fieldName.toLowerCase()] = value
      } else if (value.length > 0) {
        // An unrecognized `field:"..."` prefix is not a real field restriction; fall back
        // to treating its quoted content as an ordinary phrase so the text is not lost.
        const phraseTokens = tokenize(value).map((entry) => entry.token)
        if (phraseTokens.length > 0) {
          phrases.push(phraseTokens)
          textTokens.push(...phraseTokens)
        }
      }
      continue
    }

    if (quotedPhrase !== undefined) {
      const phraseTokens = tokenize(quotedPhrase).map((entry) => entry.token)
      if (phraseTokens.length > 0) {
        phrases.push(phraseTokens)
        textTokens.push(...phraseTokens)
      }
      continue
    }

    const word = plainWord
    const fieldMatch = word.match(/^([A-Za-z]+):(.+)$/)
    if (fieldMatch && KNOWN_FIELDS.has(fieldMatch[1].toLowerCase())) {
      fields[fieldMatch[1].toLowerCase()] = fieldMatch[2]
      continue
    }

    freeWords.push(word)
    textTokens.push(...tokenize(word).map((entry) => entry.token))
  }

  const tokens = freeWords.flatMap((word) => tokenize(word).map((entry) => entry.token))

  // `note:<text>` means "search within note content for <text>", not "notes tagged
  // exactly <text>" -- unlike book/tag/folder/entity/address, whose values are structural
  // metadata compared for equality (or, for folder, a title substring) rather than free
  // text, so a note field's value also joins the ordinary token-matching pool. This is
  // what lets `note:xenodochial` both restrict the search to Notes and require
  // "xenodochial" to actually appear in the note's text.
  if (fields.note) {
    const noteTokens = tokenize(fields.note).map((entry) => entry.token)
    tokens.push(...noteTokens)
    textTokens.push(...noteTokens)
  }

  const parsed = { phrases, tokens, textTokens, fields }

  const addressCandidate = (fields.address ?? freeWords.join(' ')).trim()
  if (typeof resolveCanonical === 'function' && addressCandidate.length > 0) {
    const resolved = await resolveCanonical(addressCandidate)
    if (resolved && typeof resolved.corpusId === 'string' && typeof resolved.address === 'string') {
      parsed.canonical = { corpusId: resolved.corpusId, address: resolved.address }
    }
  }

  return parsed
}

/** True when the parsed query carries any words to match (bare words or quoted phrases). */
export function hasFreeText(parsed) {
  return (parsed.tokens?.length ?? 0) > 0 || (parsed.phrases?.length ?? 0) > 0
}
