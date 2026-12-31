// The name a gazetteer place wears on the map. Gazetteer titles follow the printed atlases they
// come from: "Alope?" (the identification is uncertain), "Apollo, T." (a temple), "Aspis Pr."
// (a cape), "(H)Ellopia" (an optional letter), "Naryka/Tarphe" (two names), "*Labr(oc)inum"
// (a reconstructed form), "Aigina (settlement)" (a note on what it is), and "Untitled" or
// "Unnamed villa" for a place the source names nothing at all. The record and its card keep
// that title exactly as the source gives it; the map shows a plain name instead, and the card
// says when the source marks the name as uncertain.
//
// The label is written in the letters the map's lettering can draw (map-lettering.ts).
//
// Kept free of other dependencies so tests and the card model can import it under Node's type
// stripping.

import { drawableMapLettering } from './map-lettering'

export interface GazetteerMapName {
  // What the map writes beside the place; null when the source gives it no name, and the map
  // then leaves the place unlabelled (and, since gazetteer places only show with a name,
  // undrawn) while its record stays searchable and opens as usual.
  label: string | null
  // The source marks the name itself as uncertain ("?").
  nameUncertain: boolean
}

// The placeholder titles of places the source has not named.
const UNNAMED_TITLES = new Set(['untitled', 'unnamed'])
// A placeholder word before a description: "Unnamed villa", "Untitled Villa on the island of …".
const UNNAMED_PREFIX = /^(?:untitled|unnamed)\s+/iu
// A description that places an unnamed site somewhere by name ("… at Sagalassos", "… on the
// Anastasian Wall", "… between Guerria and Meğana"). Without one, "Unnamed villa" names nothing.
const NAMED_LOCATION = /\b(?:at|on|in|of|over|near|between|supplying|by|from|to|along|beside|outside)\s+(?:the\s+)?\p{Lu}|[,:]\s+\p{Lu}/u
// A note that only says where ("(on Mykonos)", "(south of Rusicade)"), read on without brackets.
const WHERE_NOTE = /^(?:at|on|in|near|over|by|along|beside|outside|between|(?:north|south|east|west)(?:-?(?:east|west))? of)\s+(?:the\s+)?\p{Lu}/u

interface FeatureWord {
  // The abbreviation at the end of a name, with any comma before it.
  pattern: RegExp
  // The plain words around the name.
  expand: (name: string) => string
  // The name already says what the abbreviation would ("Hieron Oros" is a mountain, "Hiera
  // Akra" a cape); it is then dropped and nothing is added.
  said: RegExp
}

// Any of these words, whole, in a name.
const anyWord = (...words: string[]) => new RegExp(`(?<!\\p{L})(?:${words.join('|')})(?!\\p{L})`, 'iu')

// A list of dedications ("Ares, Aphrodite, T.") reads as one: "Ares and Aphrodite".
const asOneList = (name: string) => name.replace(/,\s+(?=[^,]*$)/u, ' and ')

// Trailing feature words the printed atlases abbreviate, read as plain English. Anything not
// listed here is left as the source writes it.
const FEATURE_WORDS: readonly FeatureWord[] = [
  { pattern: /,?\s+T\.$/u, expand: (name) => `Temple of ${asOneList(name)}`, said: anyWord('Temple', 'Templum') },
  { pattern: /,?\s+Mon\.$/u, expand: (name) => `Monastery of ${name}`, said: anyWord('Monastery', 'Monasterium', 'Mon\\.') },
  { pattern: /\s+M\.$/u, expand: (name) => `Mount ${name}`, said: anyWord('Mount', 'Mountains?', 'Mons', 'Montes', 'Monte', 'Mont', 'Oros', 'Dağı?', 'Dagh', 'Kuh', 'Jabal', 'Jebel', 'Djebel', 'Gebel', 'Tepe') },
  { pattern: /\s+[Pp]r\.$/u, expand: (name) => `Cape ${name}`, said: anyWord('Cape', 'Capo', 'Cabo', 'Akra', 'Akron', 'Akroterion', 'Akrotirion', 'Promontorium', 'Ras') },
  { pattern: /\s+L\.$/u, expand: (name) => `Lake ${name}`, said: anyWord('Lake', 'Lago', 'Lacus', 'Limne', 'Palus') },
  { pattern: /\s+Inss\.$/u, expand: (name) => `${name} Islands`, said: anyWord('Islands?', 'Insulae', 'Nesoi', 'Nisoi') },
  { pattern: /\s+Ins\.$/u, expand: (name) => `${name} Island`, said: anyWord('Island', 'Insula', 'Nesos', 'Nisos') },
  { pattern: /\s+(?:R|[Ff]l)\.$/u, expand: (name) => `${name} River`, said: anyWord('River', 'Flumen', 'Fluvius', 'Potamos', 'Nahr', 'Wadi', 'Fiume') },
  { pattern: /\s+[Mm]onu\.$/u, expand: (name) => `${name} Monument`, said: anyWord('Monument', 'Monumentum') },
]

// The same abbreviations inside a name or a note, read as words wherever they stand: "Col.
// Lindum", "Mon. ton Salamiton", "Sep. Geta", "Tower in R. Nestos Valley", "on Proconnesus Ins.".
// A single capital before a Roman name ("M. Coelius") is a first name and stays.
const INNER_WORDS: readonly (readonly [RegExp, string])[] = [
  [/\bMon\.(?=\s)/gu, 'Monastery'],
  [/\bCol\.(?=\s|$)/gu, 'Colonia'],
  [/\bMun\.(?=\s)/gu, 'Municipium'],
  [/^Sep\.\s+/gu, 'Tomb of '],
  [/\bR\.\s+(\p{Lu}[\p{L}-]*)/gu, '$1 River'],
  [/\s+Inss\.(?=\s|,|$)/gu, ' Islands'],
  [/\s+Ins\.(?=\s|,|$)/gu, ' Island'],
]

function withInnerWords(text: string): string {
  let words = text
  for (const [pattern, replacement] of INNER_WORDS) words = words.replace(pattern, replacement)
  return words
}

export function gazetteerMapName(sourceName: string | null | undefined): GazetteerMapName {
  const title = typeof sourceName === 'string' ? sourceName.replace(/\s+/gu, ' ').trim() : ''
  const nameUncertain = title.includes('?')
  if (!title || UNNAMED_TITLES.has(title.toLowerCase())) return { label: null, nameUncertain }

  const unnamed = UNNAMED_PREFIX.test(title)
  let rest = title
    .replace(UNNAMED_PREFIX, '')
    // An uncertain identification, "Sanctuary of Phrontis(?)": said on the card instead.
    .replace(/\s*\(\s*\?\s*\)/gu, '')
    .replace(/\s*\(\s*\)/gu, '')
    // Letters lost from the source's text: "(...)dana".
    .replace(/\((?:\.\.\.|…)\)/gu, '...')
    // Square brackets around a name the source supplies.
    .replace(/[[\]]/gu, '')
    // Quotation marks around a whole name; a lone ‘ is part of a transliteration (‘Ammān).
    .replace(/‘([^‘’]+)’/gu, '$1')
    .replace(/“([^“”]+)”/gu, '$1')
    .replace(/"([^"]+)"/gu, '$1')
    // The French commune a site lies in ("Hérisson, Cm."), and a cross-reference ("cf. Tutia").
    .replace(/,\s*Cm\.[^()/]*/gu, '')
    .replace(/\s+cf\.\s[^/]*/gu, '')
    .trim()

  // Trailing notes in brackets: "(settlement)", "(river)" or "(Monument at Marathon)" says
  // what the place is and is left to the card; a name of its own, "(Boeotia)" or "(N)", tells
  // two places of one name apart and stays; "(on Mykonos)" says where and reads on without
  // brackets.
  const keptNotes: string[] = []
  for (let match = /\s+\(([^()]*)\)$/u.exec(rest); match; match = /\s+\(([^()]*)\)$/u.exec(rest)) {
    // Of several names in a note, the first, as for the place itself.
    const note = withInnerWords(match[1].split('/')[0].replace(/\?/gu, '').replace(/\s+/gu, ' ').trim())
    // For an unnamed site, a note that starts with a name is all that places it, and stays whole.
    const named = note.split(' ').every((word) => /^\p{Lu}/u.test(word)) || (unnamed && /^\p{Lu}/u.test(note))
    if (note && named) keptNotes.unshift(`(${note})`)
    else if (WHERE_NOTE.test(note)) keptNotes.unshift(note)
    rest = rest.slice(0, match.index)
  }
  // The same kind of note inside the title ("Ancient harbour (submerged) at Aegina").
  rest = rest.replace(/\s+\(\p{Ll}[^()]*\)/gu, '')

  // Of several names for one place, the first. Its own feature word reads with it ("Chelidonium
  // Pr./Hiera Akra/Tauri Pr." is Cape Chelidonium); a feature word only at the end of the last
  // name belongs to every name before it ("Megale/Pityodes Ins." is Megale Island).
  const names = rest.split('/').map((name) => name.trim()).filter(Boolean)
  const firstName = names[0] ?? ''
  const own = withoutFeatureWord(firstName)
  const shared = !own && names.length > 1 ? withoutFeatureWord(names[names.length - 1]) : null
  const feature = own ?? shared
  // A second feature word before the one read ("Kolobon M., Pr.", a cape on a mountain).
  const base = own ? own.rest.replace(/[\s,]+$/u, '') : firstName
  let name = plainName(own ? withoutFeatureWord(base)?.rest ?? base : base)
  if (!name) return { label: null, nameUncertain }
  if (feature && !(feature.word.said.test(name) && name.includes(' '))) name = feature.word.expand(name)

  let label = [name, ...keptNotes].join(' ')
  if (unnamed) {
    // "Unnamed villa" names nothing; "Unnamed aqueduct at Sagalassos" still places a site.
    if (!keptNotes.some((note) => note.startsWith('(')) && !NAMED_LOCATION.test(label)) return { label: null, nameUncertain }
    label = label.charAt(0).toLocaleUpperCase() + label.slice(1)
  }
  return { label: drawableMapLettering(label) || null, nameUncertain }
}

// One name with the atlas notation taken out.
function plainName(source: string): string {
  const name = source
    // Uncertainty and reconstruction marks.
    .replace(/\?/gu, '')
    .replace(/(^|\s)\*+/gu, '$1')
    // An abbreviation the source spells out: "C(aesarum) N(ostrorum)".
    .replace(/\b(\p{Lu})\((\p{Ll}{2,})\)(?!\p{L})/gu, '$1$2')
    // Optional letters written into a word: (H)Ellopia, Antron(es), A(u)xoume, (al-)Hira.
    .replace(/\(([\p{L}'’-]+)\)(?=\p{L})|(?<=\p{L})\(([\p{L}'’-]+)\)/gu, '')
    // An optional leading word: "(Praedia) Zocliana".
    .replace(/^\([^()]*\)\s+/u, '')
    // An index-style inversion: "Pan, Cave of" is the Cave of Pan.
    .replace(/^([^,]+), (\p{Lu}\p{Ll}+ of(?: the)?)$/u, '$2 $1')
  return withoutUnmatchedBrackets(withInnerWords(name))
    .replace(/\s+/gu, ' ')
    .replace(/^[\s,;:]+|[\s,;:]+$/gu, '')
}

function withoutFeatureWord(name: string): { rest: string; word: FeatureWord } | null {
  for (const word of FEATURE_WORDS) {
    const rest = name.replace(word.pattern, '')
    if (rest !== name && rest.trim()) return { rest, word }
  }
  return null
}

// A bracket the source opens or closes without its pair ("Siuddurusi Praesidium)").
function withoutUnmatchedBrackets(name: string): string {
  const unmatched = new Set<number>()
  const open: number[] = []
  for (let index = 0; index < name.length; index += 1) {
    if (name[index] === '(') open.push(index)
    else if (name[index] === ')') {
      if (open.length) open.pop()
      else unmatched.add(index)
    }
  }
  for (const index of open) unmatched.add(index)
  if (!unmatched.size) return name
  return name.split('').filter((_, index) => !unmatched.has(index)).join('')
}

// The gazetteer places the map draws, each carrying its plain map name as `label`. A place the
// source names nothing stays off the map; its record is unchanged everywhere else.
export function labelledGazetteerPlaces<Feature extends { properties: { name?: unknown } }>(features: readonly Feature[]): Feature[] {
  const labelled: Feature[] = []
  for (const feature of features) {
    const { label } = gazetteerMapName(typeof feature.properties.name === 'string' ? feature.properties.name : null)
    if (label) labelled.push({ ...feature, properties: { ...feature.properties, label } })
  }
  return labelled
}
