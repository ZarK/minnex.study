// Compact edition identity for a chip (mockup 22's "ASV" / "KJV" rows): the initials of
// the capitalized words in the label's main part, or — when the label carries only one
// capitalized word — that first word itself ("Murray translation (Loeb…)" → "Murray",
// "Greek (Perseus, ed. Allen)" → "Greek"). Derived from the installed edition's own
// label, never a hardcoded per-work map; the full label always rides along as a tooltip
// wherever this is shown.
//
// Tests import this module directly under Node's type stripping, so only erasable
// TypeScript syntax may appear here.

export function editionChipLabel(label: string): string {
  const main = (label.split('(')[0] ?? label).trim()
  const words = main.split(/\s+/).filter(Boolean)
  const initials = words.filter((word) => /^\p{Lu}/u.test(word)).map((word) => word[0].toUpperCase())
  if (initials.length >= 2) return initials.join('')
  return words[0] ?? label
}

const PROVENANCE_PARENS = /\s+\(([^()]+)\)\s*$/u
const PROVENANCE_HINT = /(?:text made from|national library|project gutenberg|standard ebooks|wikisource|perseus|icelandic saga database|chitanka|scan\b|loeb|bohn|everyman|dent\s+\d|ginn\s+\d|hatchard|pafraets|hodder|oxford\s+\d|tejado|longman|newnes|dutton|murray\s+\d)/i

// Moves trailing scan/source provenance parentheses ("(text made from the National Library
// of Norway scan)") out of primary reading headers while preserving short distinguishing
// edition notes like "(1923)" or "(Updated)".
export function splitEditionProvenance(label: string): { title: string; provenance: string | null } {
  const match = PROVENANCE_PARENS.exec(label)
  if (!match) return { title: label, provenance: null }
  const title = label.slice(0, match.index).trim()
  const inside = match[1].trim()
  if (!title || /^project gutenberg\b/i.test(title)) return { title: label, provenance: null }
  if (inside.length >= 28 || PROVENANCE_HINT.test(inside)) {
    return { title, provenance: inside }
  }
  return { title: label, provenance: null }
}
