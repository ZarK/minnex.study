// The letters the map can draw, for names served in map tiles. Mirrors
// src/components/atlas/world/map-lettering.ts, which the map uses for the names it writes from
// its own data; tests/map-lettering.test.mjs keeps the two in step.
//
// The installed map lettering (the OpenHistorical font, /api/atlas/world/glyphs) holds U+0000-01FF
// and U+1E00-1EFF. Typographic quotes, dashes and ellipses become their plain forms, and a letter
// the font lacks keeps its base letter ("ș" reads "ş", "ȧ" reads "a").

const DRAWABLE_RANGES = [
  [0x0000, 0x01ff],
  [0x1e00, 0x1eff],
]

const STAND_INS = new Map([
  ...['‘', '’', '‚', '‛', '′', 'ʹ', 'ʻ', 'ʼ', 'ʽ', 'ʾ', 'ʿ', 'ˈ'].map((mark) => [mark, "'"]),
  ...['“', '”', '„', '‟', '″', 'ʺ'].map((mark) => [mark, '"']),
  ...['‐', '‑', '‒', '–', '—', '―', '−', '→', '←', '↔'].map((mark) => [mark, '-']),
  ['…', '...'],
  ['ș', 'ş'], ['Ș', 'Ş'], ['ț', 'ţ'], ['Ț', 'Ţ'],
  ['ə', 'e'],
  ...['​', '‌', '‍', '‎', '‏', '⁠', '﻿'].map((mark) => [mark, '']),
])

const COMBINING_MARK = /\p{M}/u

function drawable(character) {
  const codePoint = character.codePointAt(0) ?? 0
  return DRAWABLE_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last)
}

export function drawableMapLettering(name) {
  let lettering = ''
  for (const character of String(name).normalize('NFC')) {
    if (drawable(character)) lettering += character
    else if (STAND_INS.has(character)) lettering += STAND_INS.get(character)
    else {
      const [base = '', ...marks] = character.normalize('NFD')
      if (COMBINING_MARK.test(base)) continue
      const joined = marks.map((mark) => (base + mark).normalize('NFC')).find((letter) => letter.length === 1 && drawable(letter))
      const letter = joined ?? base
      if (drawable(letter)) lettering += letter
    }
  }
  return lettering.replace(/\s+/gu, ' ').trim()
}
