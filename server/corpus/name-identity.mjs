// Which person of the Lineage records a name in a book may be (pure, no I/O).
//
// A record is only a candidate here. It becomes the book's person when a second, independent check
// agrees (a model reading the book's own excerpts, in scripts/data/build-work-names.mjs); this
// stage only keeps the records that cannot be ruled out by the records themselves.
//
// A candidate has all of these: its name is the printed name exactly (a regnal name may carry
// "of <realm>" after it), and no other record has that name; it is dated and records an office,
// which is what makes the name a known one; and its life reaches into the years the book is set
// in. A bare given name that several records share ("Louis", "Henry") has no candidate.

const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
const REGNAL = /\s[IVXLC]{1,6}$/u

// A person's life may reach this far outside the setting and still be of it (a ruler an old man remembers).
export const LIFETIME_SLACK = 40

/**
 * @param {string} form the name as the book prints it
 * @param {Array<{ id: string, label: string, born?: { year: number }, died?: { year: number }, offices?: Array<{ label: string }> }>} found the Lineage records the find route gave for it
 * @param {{ startYear: number, endYear: number }} setting the years the book is set in
 * @returns {{ id: string, label: string, born: number | null, died: number | null, offices: string[] } | null}
 */
export function identityCandidate(form, found, setting) {
  const wanted = fold(form)
  const named = found.filter((person) => {
    const label = fold(person.label)
    return label === wanted || (REGNAL.test(form) && label.startsWith(`${wanted} of `))
  })
  if (named.length !== 1) return null
  const person = named[0]
  const born = person.born?.year ?? person.died?.year
  const died = person.died?.year ?? person.born?.year
  if (!Number.isFinite(born) || !Number.isFinite(died)) return null
  if (!Array.isArray(person.offices) || person.offices.length === 0) return null
  if (!(born <= setting.endYear + LIFETIME_SLACK && died >= setting.startYear - LIFETIME_SLACK)) return null
  return { id: person.id, label: person.label, born: person.born?.year ?? null, died: person.died?.year ?? null, offices: person.offices.map((office) => office.label) }
}

// A person who is not a ruler can be known from Wikidata alone, and only when they are notable (described in
// many Wikipedias), the printed name is a whole word of their label, their life reaches into the book's years,
// and no other notable person of those years answers to the same name.
export const MIN_NOTABLE_SITELINKS = 25
// A person described in this many Wikipedias may be spoken of in a book a generation after their death.
const WELL_KNOWN_SITELINKS = 60
const NEAR_SLACK = 10

const wordsOf = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * @param {string} form the name as the book prints it
 * @param {Array<{ qid: string, label: string, description?: string, born?: number, died?: number, sitelinks: number, enwiki?: string }>} found human items Wikidata gave for it
 * @param {{ startYear: number, endYear: number }} setting the years the book is set in
 * @returns {object | null} the one item the name can be, or null when none or several can
 */
export function notableCandidate(form, found, setting) {
  const wanted = wordsOf(form.replace(/[’']s$/u, ''))
  if (wanted.length === 0) return null
  const passing = found.filter((person) => {
    if (!Number.isFinite(person.born) || person.sitelinks < MIN_NOTABLE_SITELINKS) return false
    const label = new Set(wordsOf(person.label))
    if (!wanted.every((word) => label.has(word))) return false
    const slack = person.sitelinks >= WELL_KNOWN_SITELINKS ? LIFETIME_SLACK : NEAR_SLACK
    const died = Number.isFinite(person.died) ? person.died : person.born + 80
    return person.born <= setting.endYear + slack && died >= setting.startYear - slack
  })
  return passing.length === 1 ? passing[0] : null
}

// A record a model chose for a person of the book is kept only when one of its names is the printed name: its label
// in a language, or an alias the lookup found it by. Wikidata finds a record by any alias, so a short form of the
// entry ("Mad" of "Maddie Barnes") can bring the record of another person ("Madeleine Hughes", alias "Mad").

const LOWER_LEADING_WORD = /^(?:\p{Ll}[\p{L}\p{M}’'-]*|\p{Lu}[\p{L}\p{M}]{0,3}\.[ªº]?)$/u

/** The words of a printed name without the lower-case words and short forms of address in front ("old Jim", "D. Luis"). */
function printedWords(name) {
  const words = name.replace(/[’']s$/u, '').split(/\s+/u).filter(Boolean)
  let at = 0
  while (at < words.length - 1 && LOWER_LEADING_WORD.test(words[at])) at += 1
  return words.slice(at).join(' ').split(/[^\p{L}\p{N}\p{M}]+/u).map(fold).filter(Boolean)
}

/** The fullest names of an entry: its label, and the forms of the most words and of those the longest, without the words in front. */
export function fullestPrintedNames(label, forms) {
  const all = [...new Set([label, ...forms])]
  const size = (form) => { const words = printedWords(form); return [words.length, words.join(' ').length] }
  const [mostWords] = all.map(size).sort((left, right) => right[0] - left[0] || right[1] - left[1])
  return all.filter((form) => form === label || (size(form)[0] === mostWords[0] && size(form)[1] === mostWords[1]))
}

const wordMatches = (word, other) => word === other || ([...word].length === 1 && other.startsWith(word))

/**
 * Whether a record's name is a printed name, as people are written: the same name in another case or without its
 * diacritics; the printed name with fewer given names or particles than the record ("Gregorio de la Cuesta" of
 * "Gregorio García de la Cuesta", "Napoleon" of "Napoleon Bonaparte"), an initial for a given name ("R. Murray
 * Smith"); or the record's name with a title or another name in front ("Emperor Napoleon"), ending in the same
 * word. In a script without spaces the printed name is the record's name, or ends with it after a title ("魏主曹叡").
 */
export function nameFitsRecord(printed, recordName, { unspaced = false } = {}) {
  if (unspaced) {
    const left = fold(printed).replace(/\s+/gu, '')
    const right = fold(recordName).replace(/\s+/gu, '')
    return right.length > 0 && (left === right || left.endsWith(right))
  }
  const left = printedWords(printed)
  const right = printedWords(recordName)
  if (left.length === 0 || right.length === 0) return false
  if (left.every((word) => right.some((other) => wordMatches(word, other)))) return true
  return right.every((word) => left.includes(word)) && left.at(-1) === right.at(-1)
}

/** Whether a printed form is a record's label itself, in another case or without its diacritics or the words in front. */
function isLabel(printed, label, { unspaced = false } = {}) {
  if (unspaced) return fold(printed).replace(/\s+/gu, '') === fold(label).replace(/\s+/gu, '') && label.trim().length > 0
  const left = printedWords(printed)
  return left.length > 0 && left.join(' ') === printedWords(label).join(' ')
}

/**
 * Whether a record may be an entry's person: one of the entry's fullest printed names fits one of the record's
 * names (its labels, and the forms the lookup found it by), or one of the record's labels (never an alias) is one
 * of the entry's printed forms: the book may spell the full name otherwise ("Napoleon Buonaparte") than the record
 * whose label it also prints ("Napoleon").
 *
 * @param {{ label: string, forms: string[] }} entry
 * @param {string[]} recordNames
 * @param {{ unspaced?: boolean, labels?: string[] }} [options]
 */
export function recordFitsEntry(entry, recordNames, { labels = [], ...options } = {}) {
  const names = recordNames.filter(Boolean)
  if (fullestPrintedNames(entry.label, entry.forms).some((printed) => names.some((name) => nameFitsRecord(printed, name, options)))) return true
  return labels.filter(Boolean).some((label) => [entry.label, ...entry.forms].some((printed) => isLabel(printed, label, options)))
}
