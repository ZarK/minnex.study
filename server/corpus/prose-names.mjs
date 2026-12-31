// Name attestation for chaptered prose (pure, no I/O).
//
// A novel has no index of names the way the Eddas do, so a work supplies its own reviewed
// name claims: the people and places it depicts, each with the exact printed forms that refer
// to them. This module finds those forms in the reading text and records where each one
// stands. It keeps the same honesty rules as the Edda matcher (server/corpus/edda.mjs):
//
//   - only the capitalized printed form counts, matched case-sensitively, so a common noun
//     ("the cardinal", "the king") never attests a person; a script without capitals (Chinese,
//     Arabic) has no such mark, so a form in it is taken as printed;
//   - a form stands as a word of its own wherever the script puts spaces between words (Arabic,
//     Hebrew, Devanagari as much as Latin), and anywhere only in a script written without them
//     (Chinese, Japanese, Thai);
//   - the longest form wins ("Madame Bonacieux" is never also read as "Bonacieux"), and
//     spans never overlap;
//   - a form two claims share is ambiguous and attests neither;
//   - a claim may list `notNames`: longer phrases that start with one of its forms but name something
//     else ("Catherine Hospital" is not Catherine). They win as the longest form and attest nothing.
//
// A span's start/end are UTF-16 indices into the unit text, the shape ReadingUnit.entities
// carries (src/domain/corpus.ts EntityReference).

const LETTER_OR_DIGIT = '\\p{L}\\p{N}'

const NOT_A_CLAIM = Object.freeze({ key: null })

function escapeForPattern(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// A letter of a script with capitals. A form with none of them is in a script without case.
const CASED_LETTER = /[\p{Lu}\p{Ll}\p{Lt}]/u

/** Whether a printed form can stand as a name: capitalized, or written in a script without capitals. */
export const isNameForm = (form) => /\p{Lu}/u.test(form) || !CASED_LETTER.test(form)

// Scripts that write a sentence with no spaces between its words. A form in one of them stands anywhere.
const UNSPACED_LETTER = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}\p{scx=Tibetan}\p{scx=Javanese}\p{scx=Balinese}]/u
const ANY_LETTER = /\p{L}/gu

/** Whether a form or text is written in a script without spaces between words (Chinese, Japanese, Thai...). */
export function isWrittenWithoutSpaces(text) {
  const letters = String(text).match(ANY_LETTER)
  return Boolean(letters) && letters.every((letter) => UNSPACED_LETTER.test(letter))
}

// Every other form must stand as its own word: not glued to letters, marks, digits, a hyphen, or an elision
// apostrophe before it ("d’Artagnan" never yields a bare "Artagnan"), nor to letters, digits, a hyphen, or a mark
// of its word after it (a Devanagari vowel sign: राम is not in रामायण). A possessive "’s" after the form is allowed,
// and so are the vowel points Arabic and Hebrew may write after a word or leave out.
const JOINING_MARK = '(?![\\p{scx=Arabic}\\p{scx=Hebrew}])\\p{M}'
const GLUE_BEFORE = `${LETTER_OR_DIGIT}\\p{M}’'\\-`
const BEFORE_WORD = `(?<![${GLUE_BEFORE}])`
const AFTER_WORD = `(?![${LETTER_OR_DIGIT}\\-]|${JOINING_MARK})`
// Arabic and Hebrew write their one-letter words (and, so, with, to, like; and, in, to, from, that, like, the)
// joined to the word after them: "لبيدبا" is "to Bidpai". A name in those scripts may follow one or two of them.
const PROCLITICS = Object.freeze([[/\p{sc=Arabic}/u, 'وفبلك'], [/\p{sc=Hebrew}/u, 'ובלמשכה']])

function procliticsOf(form) {
  const first = form.match(/\p{L}/u)?.[0]
  return (first && PROCLITICS.find(([script]) => script.test(first))?.[1]) || ''
}

const GLUED_BEFORE = new RegExp(`[${GLUE_BEFORE}]`, 'u')
const GLUED_AFTER = new RegExp(`[${LETTER_OR_DIGIT}\\-]|${JOINING_MARK}`, 'u')
const MARK = /\p{M}/u

function codePointBefore(text, index) {
  if (index <= 0) return ''
  const low = text.charCodeAt(index - 1)
  const start = low >= 0xdc00 && low <= 0xdfff && index >= 2 ? index - 2 : index - 1
  return String.fromCodePoint(text.codePointAt(start))
}

// Whether a form found at `at` stands as a word of its own, by the rule of the pattern compileNameClaims builds.
function standsAt(text, at, form, proclitics) {
  const end = at + form.length
  if (end < text.length && GLUED_AFTER.test(String.fromCodePoint(text.codePointAt(end)))) return false
  let start = at
  for (let joined = 0; ; joined += 1) {
    if (!GLUED_BEFORE.test(codePointBefore(text, start))) return true
    if (joined === 2 || !proclitics) return false
    // Step back over the vowel points of a joined one-letter word, then over its letter.
    while (start > 0 && MARK.test(codePointBefore(text, start))) start -= codePointBefore(text, start).length
    const letter = codePointBefore(text, start)
    if (!letter || !proclitics.includes(letter)) return false
    start -= letter.length
  }
}

/**
 * A pattern that finds any of the forms where it stands as a name, by the rule the reading marks it. The forms are
 * tried in the order given, so the caller lists the longest first.
 *
 * @param {string[]} forms
 * @param {string} flags
 */
export function namePattern(forms, flags) {
  const alone = []
  const anywhere = []
  const afterProclitics = new Map()
  for (const form of forms) {
    const escaped = escapeForPattern(form)
    const proclitics = procliticsOf(form)
    if (isWrittenWithoutSpaces(form)) anywhere.push(escaped)
    else if (proclitics) afterProclitics.set(proclitics, [...(afterProclitics.get(proclitics) ?? []), escaped])
    else alone.push(escaped)
  }
  return new RegExp([
    ...(alone.length > 0 ? [`${BEFORE_WORD}(?:${alone.join('|')})${AFTER_WORD}`] : []),
    ...[...afterProclitics].map(([letters, list]) => `(?<=(?:^|[^${GLUE_BEFORE}])(?:[${letters}]\\p{M}*){0,2})(?:${list.join('|')})${AFTER_WORD}`),
    ...(anywhere.length > 0 ? [`(?:${anywhere.join('|')})`] : []),
  ].join('|'), flags)
}

/**
 * Whether a text prints a form as a name, by the same rule the reading marks it. A whole book is searched
 * once per form, so this looks for the form directly and checks only the letters around each place it stands.
 */
export function formIsPrinted(text, form) {
  return timesFormIsPrinted(text, form, 1) > 0
}

/** How many times a text prints a form as a name, by the same rule; counting stops at `limit`. */
export function timesFormIsPrinted(text, form, limit = Infinity) {
  if (!form) return 0
  const anywhere = isWrittenWithoutSpaces(form)
  const proclitics = procliticsOf(form)
  let count = 0
  let at = text.indexOf(form)
  while (at !== -1 && count < limit) {
    const stands = anywhere || standsAt(text, at, form, proclitics)
    if (stands) count += 1
    // A counted form is passed whole; a glued one is passed by one character, so a form right after it is found.
    at = text.indexOf(form, at + (stands ? form.length : 1))
  }
  return count
}

/**
 * How many times `text` prints `form` as a name OUTSIDE any longer phrase in `longerForms`
 * (matching the longest-form-wins rule of `compileNameClaims` / `findNameClaims`), stopping at `limit`.
 */
export function timesFormIsPrintedOutside(text, form, longerForms = [], limit = Infinity) {
  if (!form) return 0
  const masks = [...new Set((longerForms ?? []).filter((phrase) => phrase && phrase.length > form.length && formIsPrinted(phrase, form)))]
  if (masks.length === 0) return timesFormIsPrinted(text, form, limit)
  const ordered = [form, ...masks].sort((left, right) => right.length - left.length || left.localeCompare(right))
  const pattern = namePattern(ordered, 'gu')
  let count = 0
  for (const match of text.matchAll(pattern)) {
    if (match[0] !== form) continue
    count += 1
    if (count >= limit) break
  }
  return count
}

/**
 * @param {Array<{ key: string, label: string, kind: string, matchNames: string[] }>} claims
 * @returns {{ pattern: RegExp|null, claimByForm: Map<string, object>, ambiguousForms: string[] }}
 */
export function compileNameClaims(claims) {
  const claimByForm = new Map()
  const ambiguous = new Set()
  for (const claim of claims) {
    for (const form of claim.matchNames) {
      // A form may open with a particle ("de Tréville", "d’Artagnan") but must carry the
      // capitalized name itself; an all-lowercase form would attest a common noun.
      if (!isNameForm(form)) {
        throw new Error(`Name form “${form}” of ${claim.key} must carry a capitalized printed name.`)
      }
      const existing = claimByForm.get(form)
      if (existing && existing.key !== claim.key) ambiguous.add(form)
      else claimByForm.set(form, claim)
    }
  }
  // A phrase that is not the claim is matched like any form, so it wins over the shorter form inside it.
  for (const claim of claims) {
    for (const phrase of claim.notNames ?? []) if (!claimByForm.has(phrase)) claimByForm.set(phrase, NOT_A_CLAIM)
  }
  for (const form of ambiguous) claimByForm.delete(form)

  const forms = [...claimByForm.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b))
  if (forms.length === 0) return { pattern: null, claimByForm, ambiguousForms: [...ambiguous] }
  return { pattern: namePattern(forms, 'gu'), claimByForm, ambiguousForms: [...ambiguous] }
}

/**
 * Attaches `spans` to every unit that names a claim, and returns each claim's attestations.
 * Mutates the units (the same in-place contract as the Edda's attachAttestations).
 *
 * @param {Array<{ slug: string, units: Array<{ unit: string, text: string }> }>} books
 * @param {Array<object>} claims
 * @returns {Map<string, Array<{ book: string, unit: string }>>} claim key -> where it stands
 */
export function attestNameClaims(books, claims) {
  const { pattern, claimByForm } = compileNameClaims(claims)
  const attestations = new Map(claims.map((claim) => [claim.key, []]))
  if (!pattern) return attestations

  for (const book of books) {
    for (const unit of book.units) {
      const spans = []
      const seenInUnit = new Set()
      for (const match of unit.text.matchAll(pattern)) {
        const claim = claimByForm.get(match[0])
        if (!claim?.key) continue
        spans.push({ start: match.index, end: match.index + match[0].length, key: claim.key, label: claim.label })
        if (seenInUnit.has(claim.key)) continue
        seenInUnit.add(claim.key)
        attestations.get(claim.key).push({ book: book.slug, unit: unit.unit })
      }
      if (spans.length > 0) unit.spans = spans
    }
  }
  return attestations
}

/**
 * Where a set of printed names stands, without touching the units: the atlas uses this to
 * place a located claim only where the text actually names it.
 *
 * @returns {Map<string, Array<{ book: string, unit: string }>>} claim key -> where it stands
 */
export function findNameClaims(books, claims) {
  const { pattern, claimByForm } = compileNameClaims(claims)
  const found = new Map(claims.map((claim) => [claim.key, []]))
  if (!pattern) return found
  for (const book of books) {
    for (const unit of book.units) {
      const seenInUnit = new Set()
      for (const match of unit.text.matchAll(pattern)) {
        const claim = claimByForm.get(match[0])
        if (!claim?.key || seenInUnit.has(claim.key)) continue
        seenInUnit.add(claim.key)
        found.get(claim.key).push({ book: book.slug, unit: unit.unit })
      }
    }
  }
  return found
}

/**
 * Marks every reviewed name in the reading text and lists the attested people and places as the
 * edition's entities, in the shape the Edda's apparatus entities have
 * ({ key, label, kind, corpusCategory?, description?, source, attestations }).
 */
export function annotateWithClaims(parsed, peopleClaims, placeClaims, source, categoryOf, otherClaims = []) {
  const people = peopleClaims.map((claim) => ({ ...claim, kind: 'person' }))
  const places = placeClaims.map((claim) => ({ ...claim, kind: 'place' }))
  // Events and groups a name pack lists keep their own kind.
  const all = [...people, ...places, ...otherClaims]
  const attestations = attestNameClaims(parsed.books, all)

  const entities = []
  for (const claim of all) {
    const found = attestations.get(claim.key) ?? []
    if (found.length === 0) continue
    const entity = { key: claim.key, label: claim.label, kind: claim.kind, source: source.label, attestations: found, ambiguous: false }
    if (claim.kind === 'person') entity.corpusCategory = categoryOf(claim)
    const description = claim.description ?? claim.note
    if (description) entity.description = description
    if (claim.qid) entity.qid = claim.qid
    if (claim.basedOn) entity.basedOn = claim.basedOn
    entities.push(entity)
  }
  return { ...parsed, entities }
}
