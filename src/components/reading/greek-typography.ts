// Polytonic and monotonic Greek uppercase vowels (and rough-breathing Rho) in Literata Variable
// carry negative left sidebearings: their leading breathing/accent marks protrude to the left of
// the glyph origin by 0.08–0.36em, invading or completely swallowing the preceding word space
// (e.g. Odyssey 1.8 "βοῦς Ὑπερίονος Ἠελίοιο").
//
// Splitting only those glyphs into zero-text-change styled runs lets the reader compensate the
// negative sidebearing via CSS margin-inline-start without inserting extra characters, so DOM
// selection offsets, highlight anchors, entity spans, and clipboard text stay byte-for-byte exact.
//
// Pure & dependency-free so Node tests can import this module directly under type stripping.

export type GreekOverhangKind = 'narrow' | 'wide'

export interface GreekTypographyRun {
  text: string
  overhang?: GreekOverhangKind
}

// Double-diacritic capitals (breathing + acute/grave/circumflex) whose Literata Variable glyphs
// overhang left by 0.25–0.36em (exceeding the ~0.20em word space).
const WIDE_OVERHANG_RE = /[\u1F1A-\u1F1D\u1F2A-\u1F2F\u1F3A-\u1F3F\u1F4A-\u1F4D\u1F5B\u1F5D\u1F5F\u1F6A-\u1F6F\u1F9A-\u1F9F\u1FAA-\u1FAF]/u

// Single-diacritic capitals (and angled-A double-diacritic capitals Ἂ-Ἇ / ᾊ-ᾏ) whose Literata
// Variable glyphs overhang left by 0.08–0.19em (eating most of the ~0.20em word space).
const NARROW_OVERHANG_RE = /[\u0388-\u038A\u038C\u038E\u038F\u1F0A-\u1F0F\u1F18\u1F19\u1F28\u1F29\u1F38\u1F39\u1F48\u1F49\u1F59\u1F68\u1F69\u1F8A-\u1F8F\u1F98\u1F99\u1FA8\u1FA9\u1FC8-\u1FCB\u1FDA\u1FDB\u1FEA-\u1FEC\u1FF8-\u1FFB]/u

const ANY_OVERHANG_RE = /[\u0388-\u038A\u038C\u038E\u038F\u1F0A-\u1F0F\u1F18-\u1F1D\u1F28-\u1F2F\u1F38-\u1F3F\u1F48-\u1F4D\u1F59\u1F5B\u1F5D\u1F5F\u1F68-\u1F6F\u1F8A-\u1F8F\u1F98-\u1F9F\u1FA8-\u1FAF\u1FC8-\u1FCB\u1FDA\u1FDB\u1FEA-\u1FEC\u1FF8-\u1FFB]/u

export function greekLeadingOverhang(char: string): GreekOverhangKind | null {
  if (WIDE_OVERHANG_RE.test(char)) return 'wide'
  if (NARROW_OVERHANG_RE.test(char)) return 'narrow'
  return null
}

/**
 * Splits `text` into contiguous runs tagging each uppercase Greek vowel/rho with a left-overhanging
 * breathing or accent mark. Concatenating `run.text` always reproduces `text` verbatim.
 */
export function splitGreekLeadingDiacritics(text: string): readonly GreekTypographyRun[] {
  if (!text || !ANY_OVERHANG_RE.test(text)) return text ? [{ text }] : []
  const runs: GreekTypographyRun[] = []
  let plainStart = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const overhang = greekLeadingOverhang(ch)
    if (!overhang) continue
    if (i > plainStart) runs.push({ text: text.slice(plainStart, i) })
    runs.push({ text: ch, overhang })
    plainStart = i + 1
  }
  if (plainStart < text.length) runs.push({ text: text.slice(plainStart) })
  return runs
}
