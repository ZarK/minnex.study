// Rules on the printed forms of the entries a names pack holds (pure, no I/O), each general and read from the
// text itself: no word list of any language or book.
//
//   - A form printed straight before another person's name is a title written before names, whatever the entry's
//     kind ("Don Pedro Velarde": "Don" is no river).
//   - A longer phrase the pack does not keep (a saint's name, a ship) is kept as a phrase that is not the entry, so
//     the shorter name inside it is never marked there ("Santa María de la Cabeza" is no María).
//   - The forms of one man the reading gave to several entries are joined: a form of address before a name
//     ("Sr. de Santorcaz"), and a first name and a particle before a surname ("Luis de Santorcaz").
//   - A form of address before a full name ("D. Luis de Santorcaz") is a form of that name's entry, not of the
//     entry of the shorter name ("D. Luis") it starts with.

import { formsWithoutLeadingWords, LEADING_WORD } from './name-reading.mjs'
import { formIsPrinted, timesFormIsPrinted } from './prose-names.mjs'

const NAME_CHARACTER = /[\p{L}\p{N}\p{M}]/u

/**
 * Whether a form is printed straight before another entry's person name ("太傅陳蕃", "Colonel Brandon", "Don Pedro")
 * twice or more and in a tenth of its printings at least. Two names in a list with no mark between them ("曹操張魯")
 * are no title, and a form that is only printed inside another form of its own entry does not count.
 *
 * @param {string} fullText the whole work
 * @param {string} form
 * @param {object} owner the entry the form belongs to
 * @param {Map<string, object>} personOf printed form of a person -> its entry
 * @param {boolean} unspaced whether the work is written in a script without spaces
 */
export function isPrintedBeforeOtherNames(fullText, form, owner, personOf, unspaced) {
  let longest = 0
  for (const known of personOf.keys()) if (known.length > longest) longest = known.length
  // Precompute offsets where `form` sits inside a longer form of its own entry ("Bennet" inside "Bennet Hatch" or
  // "Maister Bennet Hatch") so a given name in an entry's own full name is never misread as a title before a surname.
  const ownerCovers = []
  for (const other of owner?.forms ?? []) {
    if (!other || other.length <= form.length) continue
    for (let pos = other.indexOf(form); pos >= 0; pos = other.indexOf(form, pos + 1)) {
      ownerCovers.push({ other, pos })
    }
  }
  const insideOwnerForm = (at) => ownerCovers.some(({ other, pos }) => {
    const start = at - pos
    if (start < 0 || start + other.length > fullText.length) return false
    if (!fullText.startsWith(other, start)) return false
    if (unspaced) return true
    return !NAME_CHARACTER.test(fullText[start - 1] ?? '') && !NAME_CHARACTER.test(fullText[start + other.length] ?? '')
  })
  let times = 0
  let printed = 0
  for (let at = fullText.indexOf(form); at >= 0; at = fullText.indexOf(form, at + 1)) {
    if (!unspaced && (NAME_CHARACTER.test(fullText[at - 1] ?? '') || NAME_CHARACTER.test(fullText[at + form.length] ?? ''))) continue
    if (insideOwnerForm(at)) continue
    printed += 1
    const after = at + form.length + (unspaced ? 0 : 1)
    if (!unspaced && fullText[after - 1] !== ' ') continue
    for (let length = 2; length <= longest; length += 1) {
      const next = personOf.get(fullText.slice(after, after + length))
      if (next && next !== owner && (unspaced || !NAME_CHARACTER.test(fullText[after + length] ?? ''))) { times += 1; break }
    }
  }
  return times >= 2 && times >= printed / 10
}

/**
 * The titles the book writes before people's names, in a script with spaces: the first word of two or more of the
 * reading's person forms that go on with different names ("Master Billy", "Master Warrigal"; "Mr. Knightley", "Mr.
 * Hood"; "don Alonso", "don Pedro"), which the text also prints before other people's names as a title is
 * (isPrintedBeforeOtherNames), and that is no person's name on its own: a given name starts names as well ("Dick
 * Marston"), and the reading gives it alone for its person ("Dick"). A given name the reading never gives alone
 * ("Pedro" of "Pedro Velarde" and "Pedro Grimarest") passes; the word printed after it is a family name, a
 * person's name as well.
 *
 * @param {string} fullText the whole work
 * @param {Array<{ kind: string, forms: string[] }>} entries the reading's entries
 * @returns {Set<string>}
 */
export function titlesBeforePeople(fullText, entries) {
  const people = entries.filter((entry) => entry.kind === 'person')
  const personOf = new Map(people.flatMap((entry) => entry.forms.map((form) => [form, entry])))
  const namesAfter = new Map()
  for (const form of personOf.keys()) {
    const words = wordsOf(form)
    if (words.length < 2 || !NAME_CHARACTER.test(words[0])) continue
    if (!namesAfter.has(words[0])) namesAfter.set(words[0], new Set())
    namesAfter.get(words[0]).add(words.slice(1).join(' '))
  }
  const titles = new Set()
  for (const [word, names] of namesAfter) {
    if (names.size >= 2 && !personOf.has(word) && isPrintedBeforeOtherNames(fullText, word, null, personOf, false)) titles.add(word)
  }
  return titles
}

/**
 * Whether the text prints a form of one word straight after one of the book's titles ("Master Warrigal"): the form
 * is the name of a person, though the word may name something else as well (a warrigal is a dingo).
 *
 * @param {string} fullText the whole work
 * @param {string} form
 * @param {Set<string>} titles the book's titles before people's names (titlesBeforePeople)
 */
export function isPrintedAfterTitle(fullText, form, titles) {
  if (form.includes(' ')) return false
  for (const title of titles) if (title !== form && formIsPrinted(fullText, `${title} ${form}`)) return true
  return false
}

/**
 * Whether a form of one word is a title in the plural, for the people who hold it ("the two Honourables" beside
 * "the Honourable Frank Haughton"): the form ends in -s or -es, and the word without that ending is printed before
 * other people's names as a title is (isPrintedBeforeOtherNames) and is no person's name itself. Such a form is no
 * name of a group.
 *
 * @param {string} fullText the whole work, in a script with spaces
 * @param {string} form
 * @param {Map<string, object>} personOf printed form of a person -> its entry
 */
export function isTitleInThePlural(fullText, form, personOf) {
  if (form.includes(' ') || !/^\p{Lu}/u.test(form)) return false
  const singulars = []
  if (/\p{Ll}es$/u.test(form)) singulars.push(form.slice(0, -2))
  if (/\p{Ll}s$/u.test(form)) singulars.push(form.slice(0, -1))
  // A person's own name is no title ("Danes" is no plural of "Dan" in "Dan Moran").
  return singulars.some((singular) => [...singular].length >= 2 && !personOf.has(singular) && isPrintedBeforeOtherNames(fullText, singular, null, personOf, false))
}

/**
 * The phrases the pack does not keep that stand around one of an entry's forms: the entry never marks the form
 * inside them. A phrase is the entry's own form when it is one.
 *
 * @param {string[]} forms the entry's printed forms
 * @param {string[]} phrases the labels and forms of everything the build took out
 */
export function notNamesAround(forms, phrases) {
  const found = new Set()
  for (const phrase of phrases) {
    if (!phrase || forms.includes(phrase)) continue
    if (forms.some((form) => phrase.length > form.length && formIsPrinted(phrase, form))) found.add(phrase)
  }
  return [...found].sort((left, right) => right.length - left.length || left.localeCompare(right))
}

const wordsOf = (form) => form.split(' ')

/** Whether a form begins with the words of another form, as whole words ("Luis de Santorcaz" begins with "Luis"). */
const beginsWith = (form, start) => form.length > start.length && form.startsWith(`${start} `)

/** Whether any person form other than the entry's own begins with the form ("Luis" begins "Luis XVI"): the form is a shared first name. */
function isSharedStart(form, owner, formOwners) {
  for (const [other, entry] of formOwners) if (entry !== owner && beginsWith(other, form)) return true
  return false
}

function absorb(target, source, entries) {
  target.forms = [...target.forms, ...source.forms.filter((form) => !target.forms.includes(form))].sort((left, right) => right.length - left.length || left.localeCompare(right))
  target.mentions += source.mentions
  entries.splice(entries.indexOf(source), 1)
}

const isParticle = (word) => /^\p{Ll}[\p{L}\p{M}]*$/u.test(word)

/**
 * Joins the entries of people that are one man printed in several forms, in a script with spaces: an entry whose
 * form is another entry's form with forms of address in front ("Sr. de Santorcaz", "de Santorcaz" of "Santorcaz"),
 * and an entry whose form is a first name, a particle and another entry's form ("Luis de Santorcaz"). The shorter
 * form must not be a first name another person's form begins with, or two men would be joined ("María" of "María
 * Antonieta"). Mutates `entries`; returns how many entries were joined.
 *
 * @param {Array<{ kind: string, forms: string[], mentions: number }>} entries
 */
export function joinSplitPeople(entries) {
  let joined = 0
  for (let round = 0; round < 3; round += 1) {
    const people = entries.filter((entry) => entry.kind === 'person' && entry.forms.length > 0)
    const formOwners = new Map(people.flatMap((entry) => entry.forms.map((form) => [form, entry])))
    let changed = false
    for (const source of people) {
      if (!entries.includes(source)) continue
      const targets = new Set()
      for (const form of source.forms) {
        const words = wordsOf(form)
        const candidates = formsWithoutLeadingWords(form).slice(1)
        // A first name, a particle and a surname: the surname is the tail after the particle.
        if (words.length === 3 && /^\p{Lu}/u.test(words[0]) && isParticle(words[1]) && !LEADING_WORD.test(words[0])) candidates.push(words[2])
        for (const candidate of candidates) {
          const target = formOwners.get(candidate)
          if (target && target !== source && target.kind === 'person' && !isSharedStart(candidate, target, formOwners)) targets.add(target)
        }
      }
      if (targets.size === 1) {
        absorb([...targets][0], source, entries)
        joined += 1
        changed = true
        break
      }
    }
    if (!changed) break
  }
  return joined
}

/**
 * Adds to an entry the form of a longer name printed with a form of address in front, when the form of address and
 * a shorter name that is the start of that longer name make a form of another entry ("D. Luis" beside "Luis de
 * Santorcaz": "D. Luis de Santorcaz" is printed, and it is the longer name's). Mutates the entries; returns how many forms were added.
 */
export function addAddressedForms(entries, fullText) {
  const people = entries.filter((entry) => entry.kind === 'person')
  const formOwners = new Map(people.flatMap((entry) => entry.forms.map((form) => [form, entry])))
  let added = 0
  for (const [short, shortOwner] of [...formOwners]) {
    const words = wordsOf(short)
    if (words.length < 2 || !LEADING_WORD.test(words[0])) continue
    const address = words[0]
    const start = words.slice(1).join(' ')
    for (const [longer, longerOwner] of [...formOwners]) {
      if (longerOwner === shortOwner || !beginsWith(longer, start)) continue
      const addressed = `${address} ${longer}`
      if (formOwners.has(addressed) || timesFormIsPrinted(fullText, addressed, 1) === 0) continue
      longerOwner.forms = [addressed, ...longerOwner.forms].sort((left, right) => right.length - left.length || left.localeCompare(right))
      formOwners.set(addressed, longerOwner)
      added += 1
    }
  }
  return added
}

/**
 * The given names a person's entry holds printed alone beside a full name that begins with them ("Jim" beside "Jim
 * Marston", "Luis" beside "Luis de Santorcaz"), in a script with spaces: a form of one word with a capital, and the
 * entry's longest form that begins with it after the words in front ("old Jim").
 *
 * @param {Array<{ kind: string, forms: string[] }>} entries
 * @returns {Array<{ entry: object, form: string, full: string }>}
 */
export function givenNamesOfFullNames(entries) {
  const found = []
  for (const entry of entries) {
    if (entry.kind !== 'person') continue
    for (const form of entry.forms) {
      if (form.includes(' ') || !/^\p{Lu}/u.test(form)) continue
      const full = entry.forms.filter((other) => formsWithoutLeadingWords(other).some((bare) => beginsWith(bare, form)))
        .sort((left, right) => right.length - left.length || left.localeCompare(right))[0]
      if (full) found.push({ entry, form, full })
    }
  }
  return found
}
