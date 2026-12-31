// The language tag and writing direction of an edition's text, from the language its catalog
// entry names (an ISO 639-3 code such as "ara", "heb" or "zho"). The reader sets both on the
// column that shows the text, so Arabic, Persian, Hebrew and Urdu read right to left with the
// fonts and line breaking their language needs, and the app around them stays as it is.
//
// Tests import this module directly under Node's type stripping, so it imports nothing.

// Languages written right to left, by their canonical tag's primary language subtag.
const RIGHT_TO_LEFT = new Set(['ar', 'arc', 'ckb', 'dv', 'fa', 'he', 'hbo', 'ks', 'ku-arab', 'pa-arab', 'prs', 'ps', 'sd', 'syc', 'syr', 'ug', 'ur', 'yi'])

export interface TextLanguage {
  lang: string
  dir: 'ltr' | 'rtl'
}

/** The BCP 47 tag and direction for an edition language; an unknown code reads left to right. */
export function editionTextLanguage(language: string | undefined | null): TextLanguage {
  const code = (language ?? '').trim()
  if (!code) return { lang: '', dir: 'ltr' }
  let tag = code
  try {
    // "ara" and "arb" are "ar", "pes" is "fa", "cmn" and "zho" are "zh".
    tag = Intl.getCanonicalLocales(code)[0] ?? code
  } catch {
    return { lang: '', dir: 'ltr' }
  }
  const primary = tag.toLowerCase().split('-')[0]
  return { lang: tag, dir: RIGHT_TO_LEFT.has(primary) || RIGHT_TO_LEFT.has(tag.toLowerCase()) ? 'rtl' : 'ltr' }
}
