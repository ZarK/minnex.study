// The letters the map can draw. The installed map lettering (the world history map's
// OpenHistorical font, served by /api/atlas/world/glyphs) holds three ranges: Basic Latin and
// Latin-1 (U+0000-00FF), Latin Extended-A and the first half of Extended-B (U+0100-01FF), and
// Latin Extended Additional (U+1E00-1EFF: ḥ, ṣ, ṭ, ẓ). A name the map writes in its own
// labels is brought into those ranges here: typographic quotes, dashes and ellipses become
// their plain forms, and a letter the font lacks keeps its base letter ("ș" reads "ş", "ȧ"
// reads "a"). The record keeps its own spelling everywhere else.
//
// Kept dependency-free so tests and the card model can import it under Node's type stripping.

const DRAWABLE_RANGES: readonly (readonly [number, number])[] = [
  [0x0000, 0x01ff],
  [0x1e00, 0x1eff],
]

// Characters outside those ranges with a plain stand-in the font has.
const STAND_INS = new Map<string, string>([
  ...['‘', '’', '‚', '‛', '′', 'ʹ', 'ʻ', 'ʼ', 'ʽ', 'ʾ', 'ʿ', 'ˈ'].map((mark) => [mark, "'"] as const),
  ...['“', '”', '„', '‟', '″', 'ʺ'].map((mark) => [mark, '"'] as const),
  ...['‐', '‑', '‒', '–', '—', '―', '−', '→', '←', '↔'].map((mark) => [mark, '-'] as const),
  ['…', '...'],
  // Romanian comma-below letters, written with the cedilla letters the font has.
  ['ș', 'ş'], ['Ș', 'Ş'], ['ț', 'ţ'], ['Ț', 'Ţ'],
  ['ə', 'e'],
  // Marks that only steer the direction of the text.
  ...['​', '‌', '‍', '‎', '‏', '⁠', '﻿'].map((mark) => [mark, ''] as const),
])

const COMBINING_MARK = /\p{M}/u

function drawable(character: string): boolean {
  const codePoint = character.codePointAt(0) ?? 0
  return DRAWABLE_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last)
}

// The name as the map's lettering can draw it; empty when nothing of it can be drawn.
export function drawableMapLettering(name: string): string {
  let lettering = ''
  // Composed first, so a letter written with a separate mark ("h" and a dot below) becomes the
  // one letter the font has (ḥ).
  for (const character of name.normalize('NFC')) {
    if (drawable(character)) lettering += character
    else if (STAND_INS.has(character)) lettering += STAND_INS.get(character)
    else {
      // A letter the font lacks keeps its base letter and any mark the font can still join to it.
      const [base = '', ...marks] = character.normalize('NFD')
      if (COMBINING_MARK.test(base)) continue
      const joined = marks.map((mark) => (base + mark).normalize('NFC')).find((letter) => letter.length === 1 && drawable(letter))
      const letter = joined ?? base
      if (drawable(letter)) lettering += letter
    }
  }
  return lettering.replace(/\s+/gu, ' ').trim()
}
