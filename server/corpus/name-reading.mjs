// Names read from a book by a language model, passage by passage, and gathered into entries (pure, no I/O).
//
// The build (scripts/data/build-work-names.mjs) gives a model one passage at a time and asks for every name of
// a person, place, event or group it prints, each with its kind and the fullest name the book uses for the same
// one. This module cuts the passages, reads the replies, and gathers the printed forms into entries: forms the
// passages call by the same fullest name are one entry, and a form the passages give to two different ones
// stays an entry of its own. Nothing a reply says is taken unless the passage prints it.
//
// The same module counts how well a pack covers an independent reading of three chapters (M7 requirements 16-19).

import { createHash } from 'node:crypto'

import { maxBy } from '../array-safe.mjs'
import { formIsPrinted, isNameForm, isWrittenWithoutSpaces } from './prose-names.mjs'

export const NAME_KINDS = Object.freeze(['person', 'place', 'event', 'group'])

const CASED_LETTER = /[\p{Lu}\p{Ll}\p{Lt}]/gu
const LETTER = /\p{L}/gu

/** Whether a text is written in a script without capital letters (Chinese, Japanese, Arabic, Hebrew...). */
export function isCaselessText(text) {
  const letters = text.match(LETTER)?.length ?? 0
  if (letters === 0) return false
  return (text.match(CASED_LETTER)?.length ?? 0) / letters < 0.5
}

/** Whether a text is written mostly in a script without spaces between words (Chinese, Japanese, Thai...). */
export function isUnspacedText(text) {
  const letters = text.match(LETTER) ?? []
  if (letters.length === 0) return false
  return letters.filter((letter) => isWrittenWithoutSpaces(letter)).length / letters.length >= 0.5
}

// Where a long paragraph may be cut: after the end of a sentence in any script.
const SENTENCE_END = /(?<=[.!?。！？；;…][”’"」』)]*)\s*/u

function piecesOf(text, limit) {
  if (text.length <= limit) return [text]
  const pieces = []
  let current = ''
  for (const sentence of text.split(SENTENCE_END)) {
    if (current && current.length + sentence.length > limit) {
      pieces.push(current)
      current = ''
    }
    // A sentence longer than a passage is cut where it must be.
    for (let at = 0; at < sentence.length; at += limit) {
      const part = sentence.slice(at, at + limit)
      if (current.length + part.length > limit) { pieces.push(current); current = '' }
      current += part
    }
  }
  if (current) pieces.push(current)
  return pieces.filter((piece) => piece.trim().length > 0)
}

/**
 * The passages a model reads: the units of one chapter in order, joined up to `limit` characters; a unit longer
 * than that is cut at sentence ends. A passage never spans two chapters, so a chapter reread is the same passages.
 *
 * @param {Array<{ book: string, address: string, text: string }>} units
 * @returns {Array<{ book: string, addresses: string[], text: string }>}
 */
export function readingPassages(units, limit) {
  const passages = []
  let current = null
  const close = () => { if (current) passages.push(current); current = null }
  for (const unit of units) {
    if (current && current.book !== unit.book) close()
    for (const piece of piecesOf(unit.text, limit)) {
      if (current && current.text.length + piece.length + 1 > limit) close()
      if (!current) current = { book: unit.book, addresses: [], text: '' }
      if (!current.addresses.includes(unit.address)) current.addresses.push(unit.address)
      current.text = current.text ? `${current.text}\n${piece}` : piece
    }
  }
  close()
  return passages
}

/** A stable key for one question to one model: a rerun with the same question reads the kept answer. */
export const questionKey = (model, question) => createHash('sha256').update(`${model}\n${question}`).digest('hex')

/** The JSON object of a reply: bare, or in one code fence. Anything else is null. */
export function replyObject(reply) {
  const text = String(reply ?? '').trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * The kind a decision on excerpts gives a name: the "kind" of the asked JSON object, one of `allowed`. A model may
 * answer instead with one object per excerpt: then the name is "other" when half the excerpts or more call it so
 * (a word for a people used as an adjective in most of them, "French leave", "a French convict"), the one kind
 * every excerpt gives when they agree, and no answer otherwise.
 *
 * @returns {string | null}
 */
export function kindInReply(reply, allowed) {
  const text = String(reply ?? '').trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  let parsed
  try { parsed = JSON.parse(text) } catch { return null }
  const kindOf = (item) => (item && typeof item === 'object' && typeof item.kind === 'string' && allowed.includes(item.kind) ? item.kind : null)
  if (!Array.isArray(parsed)) return kindOf(parsed)
  const kinds = parsed.map(kindOf)
  if (kinds.length === 0 || kinds.includes(null)) return null
  if (allowed.includes('other') && kinds.filter((kind) => kind === 'other').length * 2 >= kinds.length) return 'other'
  return kinds.every((kind) => kind === kinds[0]) ? kinds[0] : null
}

/**
 * Whether a decision on excerpts was read at all: the asked object with one of `allowed`, or one such object per
 * excerpt, even when the excerpts disagree and kindInReply gives no answer. An empty reply, or one cut short or in
 * another shape, is not read, and is asked again.
 */
export function kindReplyIsRead(reply, allowed) {
  if (kindInReply(reply, allowed)) return true
  const text = String(reply ?? '').trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  let parsed
  try { parsed = JSON.parse(text) } catch { return false }
  return Array.isArray(parsed) && parsed.length > 0 && parsed.every((item) => kindInReply(JSON.stringify(item), allowed))
}

const EDGE_PUNCTUATION = /^[\s"'“”‘’«»「」『』《》〈〉()（）[\]【】,，.。:：;；!！?？、—–-]+|[\s"“”‘«»「」『』《》〈〉()（）[\]【】,，.。:：;；!！?？、—–-]+$/gu
const POSSESSIVE = /[’']s$/u

/** A printed form as an entry keeps it: NFC, without the quotes and stops around it, and without a possessive. */
export function cleanForm(form, caseless) {
  let clean = String(form ?? '').normalize('NFC').replace(EDGE_PUNCTUATION, '').replace(/\s+/gu, ' ')
  if (!caseless) clean = clean.replace(POSSESSIVE, '')
  return clean
}

/**
 * The names a reply lists for one passage, each a form the passage prints, with an allowed kind and the fullest
 * name the reply gives (the form itself when it gives none). A reply that is not the asked JSON is null, so it
 * can be asked again; a listed name the passage does not print is left out. A name with another kind ("animal",
 * "horse", "ship") is left out too, or with `otherKinds` kept as kind "other": the passage said it is no name of
 * a person, place, event or group.
 *
 * @returns {Array<{ form: string, kind: string, full: string }> | null}
 */
export function namesInReply(reply, passage, { caseless = isCaselessText(passage), otherKinds = false } = {}) {
  const parsed = replyObject(reply)
  if (!parsed || !Array.isArray(parsed.names)) return null
  const names = []
  const seen = new Set()
  for (const item of parsed.names) {
    const [rawForm, rawKind, rawFull] = Array.isArray(item) ? item : [item?.name ?? item?.form, item?.kind, item?.full]
    const given = String(rawKind ?? '').trim().toLowerCase()
    if (!given || (!otherKinds && !NAME_KINDS.includes(given))) continue
    const kind = NAME_KINDS.includes(given) ? given : 'other'
    const form = cleanForm(rawForm, caseless)
    if (form.length === 0 || !isNameForm(form) || !formIsPrinted(passage, form)) continue
    // One letter, or one character of a script without capitals, is no name to find: the character stands
    // inside countless other words (馬 "horse" in 馬超), and a single letter is an initial.
    if ([...form].length < 2) continue
    const full = cleanForm(rawFull, caseless) || form
    const id = `${form}\n${kind}\n${full}`
    if (seen.has(id)) continue
    seen.add(id)
    names.push({ form, kind, full })
  }
  return names
}

class Partition {
  constructor() { this.parent = new Map() }
  find(item) {
    if (!this.parent.has(item)) this.parent.set(item, item)
    let root = item
    while (this.parent.get(root) !== root) root = this.parent.get(root)
    for (let at = item; at !== root;) { const next = this.parent.get(at); this.parent.set(at, root); at = next }
    return root
  }
  join(left, right) {
    const a = this.find(left)
    const b = this.find(right)
    if (a !== b) this.parent.set(b, a)
  }
}

const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n)
const ranked = (map) => [...map.entries()].sort((left, right) => right[1] - left[1] || String(left[0]).localeCompare(String(right[0])))

// A form is one entry's when at least this share of the passages that print it give it one fullest name.
const ONE_FULL_SHARE = 0.7
// A form is held apart as well when this share of its passages give it the fullest name of another entry: a title
// ("都督", "the Colonel") the book gives to one man in most chapters and to others in the rest.
const OTHER_ENTRY_SHARE = 0.15

/**
 * The entries a set of readings gives. Each mention is one form one passage listed. Forms whose passages give
 * them the same fullest name are one entry. A form whose passages give it two fullest names, each more than once
 * (a first name two men share), or another entry's fullest name in a fair share of them (a title two men hold),
 * joins neither and is an entry of its own. An entry's kind is the one most of its
 * mentions give, with the share they give it, so a split vote can be asked again. A mention of another kind (a
 * passage that called the form an animal or a ship) joins and votes nothing: it is counted as the entry's
 * `notName`, so the entry is decided on excerpts.
 *
 * @param {Array<{ form: string, kind: string, full: string }>} mentions
 * @returns {Array<{ label: string, forms: string[], kind: string, kindShare: number, votes: Record<string, number>, mentions: number, own: boolean, notName: number }>}
 */
export function gatherEntries(mentions) {
  const byForm = new Map()
  const notNameOf = new Map()
  for (const { form, kind, full } of mentions) {
    if (!NAME_KINDS.includes(kind)) { tally(notNameOf, form); continue }
    const entry = byForm.get(form) ?? { kinds: new Map(), fulls: new Map(), mentions: 0 }
    tally(entry.kinds, kind)
    tally(entry.fulls, full)
    entry.mentions += 1
    byForm.set(form, entry)
  }
  const partition = new Partition()
  const own = new Set()
  for (const [form, entry] of byForm) {
    partition.find(form)
    const fulls = ranked(entry.fulls)
    const [top, second] = fulls
    // A form whose passages mostly give it as its own fullest name is left to the courtesy-name join below.
    if (top[0] !== form && top[1] / entry.mentions < ONE_FULL_SHARE && second && second[1] >= 2) {
      own.add(form)
      continue
    }
    // Two forms are joined through the fullest name, which need not be printed itself.
    partition.join(form, `\u0000${top[0]}`)
    if (byForm.has(top[0]) && !own.has(top[0])) partition.join(form, top[0])
  }
  const entryOf = (full) => (partition.parent.has(`\u0000${full}`) ? partition.find(`\u0000${full}`) : byForm.has(full) ? partition.find(full) : `\u0002${full}`)
  // A passage that prints only a courtesy name or a short name ("孔明", "Natasha") mostly gives that name as the
  // fullest one. When the passages that give it a fuller name mostly give the names of one entry, the form joins
  // that entry; twice over, so a form joined so can carry another.
  for (let round = 0; round < 2; round += 1) {
    for (const [form, entry] of byForm) {
      if (own.has(form) || ranked(entry.fulls)[0][0] !== form) continue
      const home = partition.find(form)
      const fuller = new Map()
      let others = 0
      for (const [full, n] of entry.fulls) {
        if (full === form) continue
        others += n
        tally(fuller, entryOf(full), n)
      }
      const [best] = ranked(fuller)
      if (best && best[0] !== home && !String(best[0]).startsWith('\u0002') && best[1] >= 2 && best[1] / others >= ONE_FULL_SHARE) partition.join(best[0], form)
    }
  }
  // A form whose passages give it the fullest names of two entries, the other one more than once and in a fair
  // share of them, is held apart too.
  for (const [form, entry] of byForm) {
    if (own.has(form)) continue
    const home = partition.find(form)
    const elsewhere = new Map()
    for (const [full, n] of entry.fulls) { const root = entryOf(full); if (root !== home) tally(elsewhere, root, n) }
    const [other] = ranked(elsewhere)
    if (other && other[1] >= 2 && other[1] / entry.mentions >= OTHER_ENTRY_SHARE) own.add(form)
  }
  // A form held apart may have been joined as another form's fullest name: it is taken out again.
  const groups = new Map()
  for (const form of byForm.keys()) {
    const root = own.has(form) ? `\u0001${form}` : partition.find(form)
    const group = groups.get(root) ?? []
    group.push(form)
    groups.set(root, group)
  }
  for (const form of own) {
    for (const [root, group] of groups) if (root !== `\u0001${form}` && group.includes(form)) groups.set(root, group.filter((item) => item !== form))
  }
  const entries = []
  for (const forms of groups.values()) {
    if (forms.length === 0) continue
    const kinds = new Map()
    const fulls = new Map()
    let count = 0
    for (const form of forms) {
      const entry = byForm.get(form)
      for (const [kind, n] of entry.kinds) tally(kinds, kind, n)
      for (const [full, n] of entry.fulls) tally(fulls, full, n)
      count += entry.mentions
    }
    const [topKind, topVotes] = ranked(kinds)[0]
    // The label is the fullest name when the book prints it, else the form named most often.
    const printedFull = ranked(fulls).find(([full]) => forms.includes(full))?.[0]
    const label = printedFull ?? [...forms].sort((left, right) => byForm.get(right).mentions - byForm.get(left).mentions || right.length - left.length)[0]
    entries.push({
      label,
      forms: [...forms].sort((left, right) => right.length - left.length || left.localeCompare(right)),
      kind: topKind,
      kindShare: topVotes / count,
      votes: Object.fromEntries(kinds),
      mentions: count,
      own: forms.length === 1 && own.has(forms[0]),
      notName: forms.reduce((total, form) => total + (notNameOf.get(form) ?? 0), 0),
    })
  }
  return entries.sort((left, right) => right.mentions - left.mentions || left.label.localeCompare(right.label))
}

/**
 * Whether an entry's kind is decided on excerpts rather than taken from the passages' vote. Every place, event and
 * group is, and a person whose vote is split. So is a person whose every form is one word, with no family name or
 * title joined to it: it may be no person at all, but a horse or a dog ("Rainbow", "Crib") or a word the book also
 * writes in lower case ("Camp"), unless the book also prints it straight after a title before people's names
 * (`afterTitle`: "Master Warrigal"), which no horse and no common word is given. So is a form held apart, which may
 * be a title, and a name some passage gave another kind ("animal"). A script without capitals shows none of this,
 * so each of its people is decided.
 *
 * @param {{ kind: string, kindShare: number, forms: string[], own?: boolean, notName?: number, afterTitle?: boolean }} entry
 */
export function needsKindDecision(entry, { caseless }) {
  if (caseless || entry.kind !== 'person' || entry.kindShare < 0.75) return true
  if (typeof entry.mentions === 'number' && entry.mentions <= 2 && !entry.afterTitle) return true
  const oneWord = entry.forms.every((form) => !form.includes(' ')) && !entry.afterTitle
  return oneWord || Boolean(entry.own) || (entry.notName ?? 0) > 0
}

/** Up to `count` items taken evenly from all over a list: the first, the last and between. */
export function spread(list, count) {
  if (list.length <= count) return [...list]
  if (count === 1) return [list[0]]
  return Array.from({ length: count }, (_, index) => list[Math.round((index * (list.length - 1)) / (count - 1))])
}

/** Matches front-matter / back-matter paratext division titles and labels (prefaces, introductions, forewords, advertisements, appendices, bibliographies, vocabularies, subscriber lists, editorial notes). */
export const PARATEXT_HEADING_RE = /^(?:(?:the\s+)?(?:original\s+|editorial\s+)?(?:preface|foreword)\b|[\p{L}]+['’]s\s+(?:preface|foreword|introduction)\b|(?:the\s+)?life\s+and\s+writings\s+of\b|extracts?\s+from\s+the\s+preface\b|prefatory\s+(?:note|notes|remarks|observations|notice)\b|preliminary\s+(?:remarks|notes?|observations|notice|essay|sketch)\b|(?:the\s+)?introduction\b|introducci[oó]n\b|introduzione\b|introductory(?:\s+(?:note|notes|notices?|remarks|observations|essay|chapter)\b|\.?$)|(?:the\s+)?(?:translator|author|editor|publisher)s?['’]?\s+(?:preface|introduction|foreword|note|notes|remarks|observations|notice|epistle|advertisement)\b|(?:the\s+)?arguments?\s*\.?$|argument\s+to\b|advertisement(?:\s+(?:to|of|by)\b|\s*\.?$)|notice\s*\.?$|epigraph\s*\.?$|note\s*\.?$|note\s+by\b|note\s+on\s+the\b|note\s+[a-z]{1,3}\b[\s.:]|additional\s+notes?\s+to\b|rejected\s+stanzas?\s+note\b|notes(?:\s*\.?$|\s+(?:to|on|and|containing)\b)|merknader\b|dedication\b|dedicatory\s+epistle\b|appendix\b|appendices\b|appendice\b|bibliography\b|list\s+of\s+(?:the\s+)?(?:more\s+important|principal|more\s+recent)?\s*(?:works|books|sources|references|authorities|dissertations|articles|illustrations|maps|plates|subscribers)\b|a\s+list\s+of\s+(?:the\s+)?(?:more\s+important|principal|more\s+recent)?\s*(?:works|books|sources|references|authorities|dissertations|articles|subscribers)\b|subscribers['’]?\s+names\b|works\s+(?:referred\s+to|cited|consulted)\b|concerning\s+the\s+(?:translation|original|edition|text)\b|the\s+original\s+arrangement\b|(?:a\s+)?summary\s+of\s+(?:the\s+)?contents\b|table\s+of\s+contents\b|contents\s*\.?$|chronology(?:\s+of\b|\s*\.?$)|[\p{L}-]+\s+chronology\s*\.?$|(?:a\s+)?vocabulary\b|glossary\b|lexicon\b|footnotes\b|endnotes\b|index\s*\.?$|errata\b|abbreviations\b|post-?script(?:um)?\s*\.?$|memoir(?:\s+of\b|,\s*&c\.?$)|biographical\s+(?:sketch|notice|memoir)\b)/iu
const PARATEXT_SLUG_RE = /^(?:(?:the[-_])?(?:original[-_]|editorial[-_])?(?:preface|foreword)|[a-z]+[-_]s[-_](?:preface|foreword|introduction)|(?:the[-_])?life[-_]and[-_]writings[-_]of|extracts?[-_]from[-_]the[-_]preface|prefatory|preliminary[-_](?:remarks|notes?|observations|notice|essay|sketch)|introduction|introducci[oó]n|introduzione|introductory$|introductory[-_](?:note|notes|notices?|remarks|observations|essay|chapter)|(?:the[-_])?(?:translator|author|editor|publisher)(?:[-_]?s)?[-_](?:preface|introduction|foreword|note|notes|remarks|observations|notice|epistle|advertisement)|(?:the[-_])?arguments?$|[a-z0-9]+[-_]argument$|advertisement$|advertisement[-_](?:to|of|by)|notice$|epigraph$|note$|note[-_]by|note[-_]on[-_]the|additional[-_]notes?[-_]to|rejected[-_]stanzas?[-_]note|notes$|notes[-_](?:to|on|and|containing)|merknader$|dedication|dedicatory[-_]epistle|subscribers[-_]?names|list[-_]of[-_]subscribers|appendix|appendices|appendice|bibliography|list[-_]of[-_](?:the[-_])?(?:more[-_]important[-_]|principal[-_]|more[-_]recent[-_])?(?:works|books|sources|references|authorities|dissertations|articles|illustrations|maps|plates)|works[-_](?:referred[-_]to|cited|consulted)|concerning[-_]the[-_](?:translation|original|edition|text)|dissertations[-_]on|articles[-_]on|original[-_]arrangement|(?:a[-_])?summary[-_]of[-_](?:the[-_])?contents|contents$|table[-_]of[-_]contents|chronology$|[a-z]+[-_]chronology$|vocabulary|glossary|lexicon|footnotes|endnotes|index$|errata$|colophon$|abbreviations$|post[-_]?script(?:um)?$|memoir[-_](?:of|c$)|biographical[-_](?:sketch|notice|memoir)|front[-_]matter|back[-_]matter)(?:[-_/]|$)/iu

/**
 * Whether a division is editorial front-matter or back-matter paratext (preface, introduction,
 * foreword, appendix, bibliography, editorial notes, etc.) rather than narrative body text.
 * Checks explicit `paratext: true` first, then the division's title and slug segments.
 *
 * @param {string | { slug?: string, title?: string, paratext?: boolean } | null | undefined} division
 */
export function isParatextDivision(division) {
  if (!division) return false
  const slugMatches = (slug) => {
    const segments = String(slug).trim().split('/').filter(Boolean)
    return segments.some((segment) => PARATEXT_SLUG_RE.test(segment))
  }
  if (typeof division === 'string') {
    const trimmed = division.trim()
    const tail = trimmed.split('/').at(-1) ?? trimmed
    return PARATEXT_HEADING_RE.test(trimmed)
      || PARATEXT_HEADING_RE.test(tail.replace(/-/gu, ' '))
      || slugMatches(trimmed)
  }
  if (division.paratext === true) return true
  if (typeof division.title === 'string' && PARATEXT_HEADING_RE.test(division.title.trim())) return true
  if (typeof division.slug === 'string') {
    const tail = division.slug.split('/').at(-1) ?? division.slug
    if (PARATEXT_HEADING_RE.test(tail.replace(/-/gu, ' ')) || slugMatches(division.slug)) return true
  }
  return false
}

/**
 * The three chapters a pack is measured on: the first, the middle and the last narrative chapter
 * with a full share of text (at least a third of the median chapter), excluding paratext divisions
 * (prefaces, introductions, forewords, notes by ...) so a long preface is never selected.
 *
 * @param {Array<{ slug: string, title?: string, paratext?: boolean, length: number }>} chapters in reading order
 */
export function measuredChapters(chapters) {
  const narrative = chapters.filter((chapter) => !isParatextDivision(chapter))
  const lengths = narrative.map((chapter) => chapter.length).sort((left, right) => left - right)
  const median = lengths[Math.floor(lengths.length / 2)] ?? 0
  const full = narrative.filter((chapter) => chapter.length >= median / 3)
  if (full.length < 3) throw new Error('A pack is measured on three chapters, and the work has fewer than three of full length.')
  return [full[0], full[Math.floor(full.length / 2)], full.at(-1)].map((chapter) => chapter.slug)
}

/** The chapter a unit address (`<chapter slug>/<unit>`) lies in; a chapter slug may hold books, parts or volumes. */
export function unitChapter(address) {
  return address.slice(0, address.lastIndexOf('/'))
}

/**
 * The pack entries found in the measured chapters, the ones whose correctness is checked (M7 requirement 18).
 *
 * @param {Array<{ units?: string[] }>} entries
 * @param {string[]} chapterSlugs
 */
export function entriesInChapters(entries, chapterSlugs) {
  const chapters = new Set(chapterSlugs)
  return entries.filter((entry) => Array.isArray(entry.units) && entry.units.some((address) => chapters.has(unitChapter(address))))
}

export const LEADING_WORD = /^(?:\p{Ll}[\p{L}\p{M}’'-]*|\p{Lu}[\p{L}\p{M}]{0,3}\.[ªº]?)$/u

/** A printed form, and the form without each run of leading lower-case words and short forms of address. */
export function formsWithoutLeadingWords(form) {
  const words = form.split(' ')
  const forms = [form]
  for (let at = 0; at < words.length - 1 && LEADING_WORD.test(words[at]); at += 1) forms.push(words.slice(at + 1).join(' '))
  return forms
}

const normalizeCoverageQuotes = (text) => String(text ?? '').replace(/[’‘]/gu, '\'')

const APPOSITIVE_TERRITORIAL_TITLE_RE = /^(?:(?:the|a|an|el|la|le)\s+)?\p{Lu}[\p{L}\p{M}’'-]*(?:\s+\p{Lu}[\p{L}\p{M}’'-]*)*\s+(?:of|de|del|du|des|von)\s+\p{Lu}/u

/**
 * Strips leading lower-case words, abbreviated forms of address, trailing comma-appositive peerage
 * titles ("Conrade, Marquis of Montserrat" -> "Conrade"), and (when provided) leading capitalized
 * titles verified from the book's own text ("Master Hatch" -> "Hatch").
 */
export function coverageCandidateForms(form, titles = null) {
  const candidates = formsWithoutLeadingWords(form)
  for (const candidate of [...candidates]) {
    const comma = candidate.indexOf(',')
    if (comma <= 1) continue
    const head = candidate.slice(0, comma).trim()
    const tail = candidate.slice(comma + 1).trim()
    if ([...head].length >= 2 && /\p{Lu}/u.test(head) && APPOSITIVE_TERRITORIAL_TITLE_RE.test(tail)) {
      for (const stripped of formsWithoutLeadingWords(head)) {
        if (!candidates.includes(stripped)) candidates.push(stripped)
      }
    }
  }
  if (titles && titles.size > 0) {
    const extra = []
    for (const candidate of candidates) {
      const words = candidate.split(' ')
      for (let at = 0; at < words.length - 1 && titles.has(words[at]); at += 1) {
        extra.push(words.slice(at + 1).join(' '))
      }
    }
    for (const item of extra) if (!candidates.includes(item)) candidates.push(item)
  }
  return candidates
}

function formCoveredByPack(form, normalizedPackForms, titles) {
  const direct = (text) => coverageCandidateForms(text, titles)
    .some((candidate) => normalizedPackForms.has(normalizeCoverageQuotes(candidate)))
  if (direct(form)) return true
  if (form.includes(',')) {
    const parts = form.split(/\s*,\s*/u).map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 2 && parts.every(direct)) return true
  }
  return false
}

/**
 * The coverage of a pack (M7 requirement 17): of the names an independent reading listed that the whole work
 * prints three or more times, the share the pack holds by one of their printed forms.
 *
 * @param {Array<{ label: string, forms: string[] }>} reference the names the independent reading listed
 * @param {Set<string>} packForms every printed form of the pack's entries
 * @param {(form: string) => number} printedTimes how many times the whole work prints a form
 * @param {{ titles?: Set<string> | null }} [options]
 *
 * The reading may print a name with the words that lead up to it ("el Gran Capitán", "D. Pedro Velarde",
 * "sister Aileen"), with a title verified in the book ("Master Hatch"), or as a comma-separated compound
 * dateline/place whose every component the pack already holds ("Paris, France"). Reference entries differing
 * only by leading lower-case words or apostrophe style ("the Goat and Bagpipes" vs "Goat and Bagpipes")
 * merge so the same name is never double-counted.
 */
export function packCoverage(reference, packForms, printedTimes, { titles = null } = {}) {
  const merged = new Map()
  for (const name of reference) {
    const bare = normalizeCoverageQuotes(formsWithoutLeadingWords(name.label).at(-1))
    const existing = merged.get(bare)
    if (existing) {
      for (const form of name.forms) if (!existing.forms.includes(form)) existing.forms.push(form)
      if (name.label.length < existing.label.length) existing.label = name.label
    } else {
      merged.set(bare, { label: name.label, forms: [...name.forms] })
    }
  }
  const uniqueReference = [...merged.values()]
  const normalizedPackForms = new Set([...packForms].map(normalizeCoverageQuotes))
  const recurring = uniqueReference.filter((name) => maxBy(name.forms, printedTimes) >= 3)
  const missed = recurring.filter((name) => !name.forms.some((form) => formCoveredByPack(form, normalizedPackForms, titles)))
  return {
    names: uniqueReference.length,
    recurring: recurring.length,
    coverage: recurring.length === 0 ? null : (recurring.length - missed.length) / recurring.length,
    missed: missed.map((name) => name.label),
  }
}
