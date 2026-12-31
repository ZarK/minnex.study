// Pure, dependency-free parser for the installed STEPBible "TIPNR" (Translators Individualised
// Proper Names with all References) flat file (catalog id `bible-evidence`, asset `step-bible`,
// archive `step-bible-<rev>.tar.gz`, member matching `/Proper Nouns\/TIPNR.*\.txt$/`, ~8.6MB,
// ~36,150 lines, CC BY 4.0). Turns it into the graph domain shapes from src/domain/graph.ts
// (docs/spec.md 7.7, 8.4-8.9, issue #5): GraphNode/GraphEdge/Group/GroupMembership, keyed to Bible
// verses through the SAME `bible:osis:BOOK.chapter.verse` address grammar server/atlas/
// bible-geography.mjs and server/corpus/bible-adapter.mjs use for the reading layer.
//
// This module takes TEXT in and returns plain data out -- no file/network I/O, no resource-store
// reads. server/graph/graph-service.mjs (which already imports `parseTipnr` from here) is
// responsible for reading the installed asset via resource-store.mjs + server/archive.mjs's
// readTarGzipEntries and for stitching this module's output together with the authored curated
// claims in server/graph/{bible,odyssey}-relationship-claims.mjs.
//
// ---------------------------------------------------------------------------------------------
// FILE STRUCTURE (verified against the real installed file; a "malformed rows" warning in an
// earlier plan pointed here -- see "Column layout" below for what that turned out to mean)
// ---------------------------------------------------------------------------------------------
//
// The file opens with a ~155-line legend/licence block that itself contains three TEMPLATE rows
// shaped exactly like a real record marker (`$==========PERSON(s)` / `$==========PLACE` /
// `$==========OTHER` immediately followed by the literal column-label row "UniqueName=uStrong
// Description ..."). This parser distinguishes a template row from a real one the same way the
// legend documents records are found ("Records are separated by '$'"): a real record's marker is
// followed by a row whose first column actually contains "@" (a name/ref token); the legend's
// template rows do not. After the legend, EVERY entity gets its OWN `$==========LABEL` marker line
// (one marker per ENTITY, not one per section) -- five distinct labels are observed in the
// installed file: PERSON(s) (3,132 real records), PLACE (1,003), PERSON+PLACE (10 -- a place whose
// name doubles as a person name; laid out exactly like PLACE, not PERSON, and always Type=Place in
// the installed data), OTHER (102), and EXCLUDED OTHER (12 -- OTHER-shaped records the *source*
// flags as excluded from some upstream tagging pipeline, not from having real content: Latin/
// Aramaic/Greek/Hebrew languages, Gentiles, Asiarch/Candace/Rabbi titles, Seraph/Teraphim/Abaddon/
// Sheol supernaturals -- all with full descriptions and refs. This parser keeps them, classified
// exactly like any other OTHER record, since dropping perfectly good entities would lose real
// graph data for no benefit). 3,132 + 1,003 + 10 + 102 = 4,247, exactly the measured total this
// project's plan cites; the 12 EXCLUDED OTHER records are additional. A trailing "DEVELOPMENT
// NOTES" scratch section after the last real record (to-do notes, some themselves starting with a
// stray "– ") is never mistaken for record content, because this parser only trusts lines that
// look like a real sub-record (contain a tab) or a real @Brief/@Short/@Article line.
//
// ---- Column layout (a documented surprise: PLACE is NOT laid out like PERSON) ----
//
// Every record header row is 9 tab-separated columns (further trailing tabs are empty spreadsheet
// padding), but columns 2-6's MEANING depends on the record's own section label. An earlier
// measurement of this file assumed one uniform PERSON-shaped 9-column layout for every section;
// the real file's PLACE/PERSON+PLACE columns 4-5 hold raw Google-Maps/Palopenmaps URLs, which
// would read as a "URL leak" into Partners/Offspring under that wrong assumption. The real layout:
//
//   col0  UniqueName=uStrong           (every layout; see "Join key" below)
//   col1  Description                  (PERSON/OTHER) | "OpenBible name"       (PLACE/PERSON+PLACE)
//   col2  Parents "Father@Ref + Mother@Ref" (PERSON)  | Founder "F1@Ref + F2@Ref" (PLACE/PERSON+PLACE)
//   col3  Siblings, comma-separated    (PERSON)       | People living there -- NOT parsed (out of scope)
//   col4  Partners, comma-separated    (PERSON)       | Google Map URL       -- NOT parsed
//   col5  Offspring, comma-separated   (PERSON)       | Palopenmaps URL      -- NOT parsed
//   col6  free-text Tribe/Nation-of-father label (PERSON) | free-text Geographical-area label (PLACE)
//         -- same position, same treatment in both layouts: source of group-membership derivation.
//   col7  "#..." human-written summary sentence -- NOT used (see "AI-generated summary" below)
//   col8  Type
//
// OTHER/EXCLUDED OTHER records only ever populate col0, col1, col7, col8 (col2-6 are blank). A
// lone ">" in any of these free-text columns is STEPBible's own "no value" placeholder and is
// treated as empty throughout.
//
// NodeKind comes from col8 Type, not from the section label (so a PERSON+PLACE record, always
// Type=Place, becomes kind:'place'): Male/Female -> 'person'; Place -> 'place'; Group -> 'group';
// everything else (Supernatural/Time/Musical/Title/Star/Language/Other, all OTHER-layout) ->
// 'concept'.
//
// ---- Join key (cross-reference resolution) ----
//
// col0 is `DisplayName@FirstRef[-LastBook]=StrongCode` (e.g. "Aaron@Exo.4.14-Heb=H0175"); stripping
// the trailing "=StrongCode" gives this record's join key, verified unique across all 4,259 real
// records. A cross-reference token elsewhere in the file (Parents/Siblings/Partners/Offspring/
// Founder) is normally this SAME key with the Strong suffix already absent (e.g.
// "Amram@Exo.6.18-1Ch"); a handful of Founder-column tokens keep the Strong suffix anyway to
// disambiguate a shared name+ref (two different "Maon" records exist), so resolution tries the
// stripped key first and the token's own literal text (Strong suffix intact) second.
//
// ---- Sub-records and references ----
//
// Lines starting with an em-dash "– " immediately under the header row are sub-records, one per
// alternate name-form (Named/Spelled/Greek/Aramaic/Group/Mentioned/"same form as previous"/"LXX
// addition"/etc), each a 6-column row: Significance, UniqueName, dStrong«eStrong, TranslatedName,
// STEPBibleLink, AllRefs (semicolon-separated). The final "– Total" sub-record aggregates an
// ABBREVIATED ref list (e.g. "Exo.4.27ff; 5.1ff") that is not safe to parse structurally, so this
// module always skips "– Total" and instead unions every OTHER sub-record's full AllRefs.
//
// A ref token is `Book.C.V[a-z]?` (e.g. "Exo.7.10a"/"Exo.7.10b" -- a subverse letter distinguishing
// two tags on the same verse, STRIPPED here; both collapse to one `bible:osis:EXO.7.10` address,
// and duplicate addresses within one entity are deduped). A `LXX.` prefix (10 occurrences in the
// installed file) marks a Septuagint-only addition with no Masoretic-versification equivalent --
// skipped with a warning, never guessed at. The book token translates to this app's internal OSIS
// book id via server/corpus/bible-adapter.mjs's BOOK_NAME_TO_OSIS + a local normalizeBookToken
// mirror (all 66 distinct book tokens observed in the installed file map successfully). A small
// number of AllRefs entries (4 in the installed file: "[Act.26.7]", "Num.13.8,16", "etc", and one
// blank) don't match the ref grammar at all -- skipped with a warning rather than guessed at, the
// "malformed rows... tolerate, degrade" requirement this module was built to satisfy.
//
// `label` comes from the FIRST sub-record's TranslatedName. Per-translation annotations after "="
// or ";" are trimmed away (e.g. "Abiah =KJV; his father =ESV; Abijah =NIV" -> "Abiah"), and
// TIPNR's optional-name notation is expanded for readers (e.g. "(Mount )Nebo" -> "Mount Nebo").
// The source identity remains untouched. Labels fall back to col1 for PLACE-layout records (col1
// there is itself a name, e.g. "Abana") or, failing that, the join key's display-name segment.
//
// ---- Cross-reference markers and edge conventions ----
//
// Parents/Siblings/Partners/Offspring/Founder tokens are joined with " + " (Parents/Founder,
// two-sided, either side possibly empty) or "," (Siblings/Partners/Offspring, N-sided), and may
// carry a trailing marker (stripped before key lookup): `(?)` disputed; `(d)` the current entity/
// group DESCENDED from this ancestor (not a direct parent); `(a)` this parent entry is a distant
// ANCESTOR (not a direct parent); `(f)` (Offspring column only) this entity FOUNDED the named
// place/group; and the compounds `(d?)` / `(f)(?)` observed in the real file (disputed descent /
// disputed founding).
//
// Every edge reads "`edge.from` `edge.kind` `edge.to`" (subject-verb-object), so the shared
// inspector/legend can show the inverse direction via relationship-kinds.mjs's inverseOf/
// isSymmetric without this parser ever emitting a redundant mirror edge:
//   Parents,   no marker      -> 'parent-of',      from=parent,    to=this entity
//   Offspring, no marker      -> 'parent-of',      from=this entity, to=child
//     (same kind+convention as Parents -- a parent/child pair named from BOTH sides collapses to
//      ONE edge via dedup, not two)
//   Siblings / Partners       -> 'sibling-of' / 'partner-of', symmetric (deduped either direction)
//   Parents,   (d) / (d?)     -> 'descended-from', from=this entity, to=ancestor
//   Parents,   (a)            -> 'ancestor-of',    from=ancestor,  to=this entity
//   Offspring, (f) / (f)(?)   -> 'founder-of',     from=this entity, to=founded place/group
//   Founder column (PLACE)    -> 'founder-of',     from=founder,   to=this place
//     (same kind as the Offspring (f) case -- a founding fact recorded from both sides dedupes)
//   (?) alone (no d/a/f)      -> the ordinary edge above, confidence/status 'disputed' not
//                                 'high'/'asserted'
// family/label/symmetric always come from server/graph/relationship-kinds.mjs's familyOf/labelOf/
// isSymmetric -- the single authoritative kind table also used for curated claims -- never
// hand-rolled here, including 'founder-of', which that table places under 'claim-succession' (not
// 'reference-derivation'). A token that fails to resolve to any parsed node's key is DROPPED (never
// a dangling edge) and recorded in `warnings`. Measured resolution against the installed file:
// Parents 100.00%, Siblings 100.00%, Partners 100.00%, Offspring 99.95%, Founder 85.5% (the
// remaining Founder cells hold free-text notes like "Word sometimes translated as a place" instead
// of a cross-reference at all).
//
// ---- Group/tribe membership ----
//
// The col6 free-text label (Tribe/Nation-of-father for PERSON, Geographical-area for PLACE/
// PERSON+PLACE) is matched by normalized text (case-insensitive, a leading "Tribe of " stripped)
// against an already-parsed Type=Group node's label; a match links the entity to that node's id.
// No match synthesizes (or reuses, keyed by the same normalized text) a label-only Group record
// with no corresponding GraphNode. Membership confidence is always 'medium' (STEPBible's free-text
// label is a categorisation aid, not itself a sourced claim of formal membership); status is
// 'disputed' when the label carries a trailing `(?)`, 'asserted' otherwise.
//
// ---- AI-generated summary (spec 6.3) ----
//
// @Short (one generated sentence) is preferred for GraphNode.summary, falling back to @Brief (a
// short generated phrase), falling back to @Article (a longer generated write-up, "<BR>" turned
// into paragraph breaks) if neither is present. Whichever is used sets `generatedBy: 'machine'`,
// per the file's own header ("Adapted from the output by Claude 3 Opus AI in April 2024").
// @Briefest (frequently missing, 3-words-or-fewer) is never used as `summary`.

import { appendAll } from '../array-safe.mjs'
import { BOOK_NAME_TO_OSIS } from '../corpus/bible-adapter.mjs'
import { familyOf, isSymmetric, labelOf } from './relationship-kinds.mjs'

const ADDRESS_PREFIX = 'bible:osis:'
const REFERENCE_EDITION_ID = 'osis' // mirrors bible-geography.mjs: an edition-agnostic address scheme name

const TIPNR_PROVENANCE = Object.freeze({
  id: 'stepbible-tipnr',
  label: 'STEPBible TIPNR (Translators Individualised Proper Names with all References)',
  kind: 'lexicon',
  url: 'https://www.STEPBible.org',
  rights: 'CC BY 4.0',
})

// TIPNR dates people by narrative era, never by year ("Prophet living at the time of the New
// Testament"). Each of its seven era names maps to a conventional approximate span so the atlas
// can open a person's world at a plausible year. Spans are internal astronomical years (0 = 1
// BCE) and deliberately wide: the monarchy follows the Thiele-style regnal chronology, the
// Egypt/Wilderness and Conquest windows use deliberately broad disputed ranges, and every
// timeLabel says "c." because none of these are exact dates.
// Prefix-matched in order, so compound TIPNR phrases ("United Monarchyand Divided Monarchy",
// "Egypt and Wilderness and Conquest") resolve to their first era.
const TIPNR_ERAS = Object.freeze([
  Object.freeze({ match: 'the Patriarchs', label: 'the age of the Patriarchs', startYear: -1999, endYear: -1700, timeLabel: 'c. 2000-1700 BCE (traditional)' }),
  Object.freeze({ match: 'Egypt and Wilderness', label: 'the Egypt and Wilderness era', startYear: -1699, endYear: -1200, timeLabel: 'c. 1700-1200 BCE (dating disputed)' }),
  Object.freeze({ match: 'Conquest', label: 'the Conquest era', startYear: -1399, endYear: -1100, timeLabel: 'c. 1400-1100 BCE (dating disputed)' }),
  Object.freeze({ match: 'United Monarchy', label: 'the United Monarchy', startYear: -1049, endYear: -930, timeLabel: 'c. 1050-930 BCE' }),
  Object.freeze({ match: 'Divided Monarchy', label: 'the Divided Monarchy', startYear: -929, endYear: -586, timeLabel: 'c. 930-586 BCE' }),
  Object.freeze({ match: 'Exile and Return', label: 'the Exile and Return', startYear: -585, endYear: -400, timeLabel: 'c. 586-400 BCE' }),
  Object.freeze({ match: 'the New Testament', label: 'the New Testament era', startYear: -4, endYear: 100, timeLabel: 'c. 5 BCE-100 CE' }),
])

const ERA_PHRASE = /living at the time of\s+(.+)/

/**
 * Resolves a TIPNR description ("Prophet living at the time of the New Testament") to its era
 * span, or null when the description carries no era phrase or names an era outside the table.
 *
 * @param {string} description
 * @returns {{ label: string, startYear: number, endYear: number, timeLabel: string } | null}
 */
export function eraForDescription(description) {
  const phrase = ERA_PHRASE.exec(description ?? '')?.[1]
  if (!phrase) return null
  for (const era of TIPNR_ERAS) {
    if (phrase.startsWith(era.match)) {
      return { label: era.label, startYear: era.startYear, endYear: era.endYear, timeLabel: era.timeLabel }
    }
  }
  return null
}

// OSIS book id -> the reading layer's own book title (bible-adapter.mjs's BOOK_TABLE names,
// title-cased), so every reference the graph displays reads "Exodus 2:10" exactly like the
// reading workspace and resolver do -- never the raw TIPNR "Exo.2.10" token (which is kept as
// the canonical-address grammar only). TIPNR only cites the 66 Masoretic/NT books (LXX-only
// refs are skipped upstream), so this table is complete for every token this parser accepts.
const OSIS_BOOK_TITLES = new Map([
  ['GEN', 'Genesis'], ['EXO', 'Exodus'], ['LEV', 'Leviticus'], ['NUM', 'Numbers'],
  ['DEU', 'Deuteronomy'], ['JOS', 'Joshua'], ['JDG', 'Judges'], ['RUT', 'Ruth'],
  ['1SA', '1 Samuel'], ['2SA', '2 Samuel'], ['1KI', '1 Kings'], ['2KI', '2 Kings'],
  ['1CH', '1 Chronicles'], ['2CH', '2 Chronicles'], ['EZR', 'Ezra'], ['NEH', 'Nehemiah'],
  ['EST', 'Esther'], ['JOB', 'Job'], ['PSA', 'Psalms'], ['PRO', 'Proverbs'],
  ['ECC', 'Ecclesiastes'], ['SNG', 'Song of Solomon'], ['ISA', 'Isaiah'], ['JER', 'Jeremiah'],
  ['LAM', 'Lamentations'], ['EZK', 'Ezekiel'], ['DAN', 'Daniel'], ['HOS', 'Hosea'],
  ['JOL', 'Joel'], ['AMO', 'Amos'], ['OBA', 'Obadiah'], ['JON', 'Jonah'],
  ['MIC', 'Micah'], ['NAM', 'Nahum'], ['HAB', 'Habakkuk'], ['ZEP', 'Zephaniah'],
  ['HAG', 'Haggai'], ['ZEC', 'Zechariah'], ['MAL', 'Malachi'],
  ['MAT', 'Matthew'], ['MRK', 'Mark'], ['LUK', 'Luke'], ['JHN', 'John'],
  ['ACT', 'Acts'], ['ROM', 'Romans'], ['1CO', '1 Corinthians'], ['2CO', '2 Corinthians'],
  ['GAL', 'Galatians'], ['EPH', 'Ephesians'], ['PHP', 'Philippians'], ['COL', 'Colossians'],
  ['1TH', '1 Thessalonians'], ['2TH', '2 Thessalonians'], ['1TI', '1 Timothy'], ['2TI', '2 Timothy'],
  ['TIT', 'Titus'], ['PHM', 'Philemon'], ['HEB', 'Hebrews'], ['JAS', 'James'],
  ['1PE', '1 Peter'], ['2PE', '2 Peter'], ['1JN', '1 John'], ['2JN', '2 John'],
  ['3JN', '3 John'], ['JUD', 'Jude'], ['REV', 'Revelation'],
])

const OSIS_ADDRESS_RE = /^bible:osis:([0-9A-Z]{2,4})\.(\d+)\.(\d+)$/

// The consumer display form of a canonical `bible:osis:BOOK.C.V` address ("Exodus 2:10"). An
// address outside the grammar is returned unchanged, never guessed.
export function bibleDisplayAddress(address) {
  const match = typeof address === 'string' ? address.match(OSIS_ADDRESS_RE) : null
  if (!match) return address
  const title = OSIS_BOOK_TITLES.get(match[1])
  return title ? `${title} ${Number(match[2])}:${Number(match[3])}` : address
}

// ---------------------------------------------------------------------------------
// Record splitting
// ---------------------------------------------------------------------------------

const RECORD_MARKER_RE = /^\$==========\s*([A-Za-z+() ]+?)\s*(?:\t|$)/

// Splits the raw file into real entity records, skipping the legend's template rows (see header
// comment). Each record's `lines` spans from just after its own marker up to (not including) the
// next marker, or end of file for the last record -- any trailing non-record scratch content after
// the very last entity is inert here because nothing in it is ever treated as a marker line, and
// its stray "– " lines are filtered out downstream by requiring a tab character (see
// collectSubRecordLines).
function splitIntoRecords(text) {
  const lines = text.split(/\r?\n/)
  const markers = []
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(RECORD_MARKER_RE)
    if (!match) continue
    const headerLine = lines[index + 1] ?? ''
    if (!headerLine.includes('@')) continue // the legend's own template row, not a real record
    markers.push({ label: match[1].trim(), lineIndex: index })
  }
  const records = []
  for (let index = 0; index < markers.length; index += 1) {
    const start = markers[index].lineIndex
    const end = index + 1 < markers.length ? markers[index + 1].lineIndex : lines.length
    records.push({ label: markers[index].label, lines: lines.slice(start + 1, end) })
  }
  return records
}

// PERSON+PLACE is column-shaped exactly like PLACE (see header comment); OTHER and EXCLUDED OTHER
// share the same (mostly-blank) shape.
function layoutForLabel(label) {
  if (label === 'PERSON(s)') return 'person'
  if (label === 'PLACE' || label === 'PERSON+PLACE') return 'place'
  return 'other'
}

// ---------------------------------------------------------------------------------
// Join key (col0 UniqueName=uStrong)
// ---------------------------------------------------------------------------------

const KEY_STRONG_RE = /^(.*)=([A-Za-z][A-Za-z0-9]*)$/

function splitKey(rawKey) {
  const match = rawKey.match(KEY_STRONG_RE)
  return match ? { baseKey: match[1], strong: match[2] } : { baseKey: rawKey, strong: null }
}

// ---------------------------------------------------------------------------------
// Cross-reference token markers: (?) (d) (a) (f) and the observed compounds (d?) / (f)(?)
// ---------------------------------------------------------------------------------

const TRAILING_MARKERS_RE = /((?:\((?:\?|d\??|a|f)\))+)$/

// Splits a Parents/Founder "A + B" field; tolerant of the whitespace-loss issue documented on
// forEachResolvedToken above.
const PLUS_JOIN_RE = /\s*\+\s*/

function parseCrossRefToken(raw) {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return null
  const match = trimmed.match(TRAILING_MARKERS_RE)
  const markerBlock = match ? match[1] : ''
  const base = (markerBlock ? trimmed.slice(0, trimmed.length - markerBlock.length) : trimmed).trim()
  if (!base) return null
  const disputed = markerBlock.includes('?')
  let variant = null
  if (markerBlock.includes('(d')) variant = 'descended'
  else if (markerBlock.includes('(a)')) variant = 'ancestor'
  else if (markerBlock.includes('(f)')) variant = 'founder'
  return { base, disputed, variant }
}

function resolveKey(base, keyMap, fullKeyMap) {
  return keyMap.get(base) ?? fullKeyMap.get(base) ?? null
}

// ---------------------------------------------------------------------------------
// Bible references (AllRefs column of each non-Total sub-record)
// ---------------------------------------------------------------------------------

function normalizeBookToken(token) {
  return token.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
}

const REF_TOKEN_RE = /^([1-3]?[A-Za-z]+)\.(\d+)\.(\d+)([a-z])?$/

// Resolves one `Book.C.V[a-z]?` ref token (subverse letter stripped) to a Reference, or null with a
// warning pushed for an LXX-only addition, an unrecognized book, or a token that doesn't match the
// ref grammar at all (see header comment's "4 malformed AllRefs entries").
function resolveRefToken(rawToken, entityKey, warnings) {
  const token = rawToken.trim()
  if (!token) return null
  if (token.startsWith('LXX.')) {
    warnings.push(`${entityKey}: skipped Septuagint-only reference "${token}" (no Masoretic-versification address).`)
    return null
  }
  const match = token.match(REF_TOKEN_RE)
  if (!match) {
    warnings.push(`${entityKey}: unparseable reference token "${token}".`)
    return null
  }
  const [, bookToken, chapterText, verseText] = match
  const osisBook = BOOK_NAME_TO_OSIS.get(normalizeBookToken(bookToken))
  if (!osisBook) {
    warnings.push(`${entityKey}: unmapped book token "${bookToken}" in reference "${token}".`)
    return null
  }
  const address = `${ADDRESS_PREFIX}${osisBook}.${Number(chapterText)}.${Number(verseText)}`
  return {
    corpusId: 'bible',
    editionId: REFERENCE_EDITION_ID,
    start: address,
    end: address,
    // The reading layer's "Exodus 2:10" form, never the raw "Exo.2.10" token (spec: one
    // consumer reference format everywhere).
    displayAddress: bibleDisplayAddress(address),
  }
}

const HEBREW_SCRIPT_RE = /[\u0590-\u05FF]/u
const GREEK_SCRIPT_RE = /[\u0370-\u03FF\u1F00-\u1FFF]/u

/**
 * Extracts original-language Hebrew/Aramaic (`hbo`) and Greek (`grc`) headword forms from
 * TIPNR's col2 `dStrong«eStrong=Heb/Grk` field (e.g. `H1732«H1732=דָּוִד`,
 * `G1138«G1138=Δαυείδ, Δαυίδ, Δαβίδ`, or compound `G4588«G4588=Σέργιος+G3972H«G3972=Παῦλος`).
 * Placeholder values (`H0802J=.`, `G0000=.`) yield empty arrays.
 *
 * @param {string} strongLex
 * @returns {{ hbo: string[], grc: string[] }}
 */
export function extractTipnrNativeForms(strongLex) {
  const hbo = []
  const grc = []
  const raw = String(strongLex ?? '').trim()
  if (!raw || !raw.includes('=')) return { hbo, grc }

  const add = (target, value) => {
    const cleaned = value.replace(/\s+/gu, ' ').trim()
    if (!cleaned || cleaned === '.') return
    if (!target.includes(cleaned)) target.push(cleaned)
  }

  const parts = raw.split('+').map((part) => part.trim()).filter(Boolean)
  if (parts.length === 1) {
    const eqIndex = parts[0].indexOf('=')
    if (eqIndex < 0) return { hbo, grc }
    const rhs = parts[0].slice(eqIndex + 1).trim()
    if (!rhs || rhs === '.') return { hbo, grc }
    for (const token of rhs.split(',')) {
      const cleaned = token.replace(/\s+/gu, ' ').trim()
      if (!cleaned || cleaned === '.') continue
      if (HEBREW_SCRIPT_RE.test(cleaned)) add(hbo, cleaned)
      else if (GREEK_SCRIPT_RE.test(cleaned)) add(grc, cleaned)
    }
    return { hbo, grc }
  }

  // Compound Strong's expressions (`A=w1+B=w2`, e.g. Valley of Achor or Sergius Paulus):
  // keep only complete joined phrases (both forward and reverse word order, since TIPNR lists
  // Hebrew compounds in proper-noun-first order while prose prints construct-noun-first),
  // never emitting bare generic nouns like "valley" or "father" alone.
  const hboParts = []
  const grcParts = []
  for (const part of parts) {
    const eqIndex = part.indexOf('=')
    if (eqIndex < 0) continue
    const rhs = part.slice(eqIndex + 1).trim()
    if (!rhs || rhs === '.') continue
    const firstVariant = rhs.split(',')[0].replace(/\s+/gu, ' ').trim()
    if (!firstVariant || firstVariant === '.') continue
    if (HEBREW_SCRIPT_RE.test(firstVariant)) hboParts.push(firstVariant)
    else if (GREEK_SCRIPT_RE.test(firstVariant)) grcParts.push(firstVariant)
  }
  if (hboParts.length >= 2) {
    add(hbo, hboParts.join(' '))
    add(hbo, [...hboParts].reverse().join(' '))
  }
  if (grcParts.length >= 2) {
    add(grc, grcParts.join(' '))
    add(grc, [...grcParts].reverse().join(' '))
  }
  return { hbo, grc }
}

// Sub-record row shape: Significance (col0, "– " stripped), UniqueName (col1), dStrong«eStrong
// (col2), TranslatedName (col3), STEPBibleLink (col4), AllRefs (col5). Requires a tab so the
// trailing-junk "– add entries to STEP Lexicons"-style scratch lines after the very last record
// (see splitIntoRecords) are never mistaken for real sub-records.
function collectSubRecordLines(lines) {
  const rows = []
  for (const line of lines) {
    if (!line.startsWith('–') || !line.includes('\t')) continue
    const cols = line.split('\t')
    const significance = cols[0].replace(/^–\s*/, '').trim()
    rows.push({
      significance,
      uniqueName: cols[1] ?? '',
      strongLex: cols[2] ?? '',
      translatedName: cols[3] ?? '',
      allRefs: cols[5] ?? '',
    })
  }
  return rows
}

function buildCorpusRefs(subRecords, entityKey, warnings, nameAttestations = [], nativeAttestations = []) {
  const byAddress = new Map()
  for (const row of subRecords) {
    if (row.significance === 'Total') continue // abbreviated ref list -- see header comment
    if (!row.allRefs.trim()) continue
    const rowRefs = new Map()
    for (const token of row.allRefs.split(';')) {
      const reference = resolveRefToken(token, entityKey, warnings)
      if (!reference) continue
      if (!byAddress.has(reference.start)) byAddress.set(reference.start, reference)
      if (!rowRefs.has(reference.start)) rowRefs.set(reference.start, reference)
    }
    const form = translatedNameForDisplay(row.translatedName)
    if (form && rowRefs.size > 0) {
      const refsList = [...rowRefs.values()]
      nameAttestations.push({
        form,
        significance: row.significance,
        uniqueName: row.uniqueName,
        corpusRefs: refsList,
      })
      const native = extractTipnrNativeForms(row.strongLex)
      if (native.hbo.length > 0 || native.grc.length > 0) {
        nativeAttestations.push({
          form,
          significance: row.significance,
          hbo: native.hbo,
          grc: native.grc,
          corpusRefs: refsList,
        })
      }
    }
  }
  return [...byAddress.values()]
}

// TIPNR compresses optional words into parentheses in TranslatedName ("(Mount )Nebo",
// "Beautiful (Gate)", "Queen( of Sheba)"). These are source notation, not punctuation a reader
// should see. Expand the optional text, normalize the one observed word separator
// ("(Mount_of )Olives"), and collapse the spacing that removing parentheses can leave. This is
// display-name cleanup only: UniqueName, ids, cross-reference tokens, and reference grammar never
// pass through it.
function translatedNameForDisplay(raw) {
  return (raw ?? '')
    .split(/[;=]/)[0]
    .replace(/\(([^()]*)\)/gu, '$1')
    .replaceAll('_', ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

// The first sub-record's reader-facing TranslatedName.
function labelFromSubRecords(subRecords) {
  for (const row of subRecords) {
    if (row.significance === 'Total') continue
    const cleaned = translatedNameForDisplay(row.translatedName)
    if (cleaned) return cleaned
  }
  return ''
}

// Every distinct name FORM this entity is attested under across its own sub-records: the display
// label plus each sub-record's own TranslatedName, normalized for readers the same way as the
// primary label and deduped in first-seen order.
// Used ONLY downstream, by graph-service's Bible in-text entity-mention index (issue #19) to match
// verse text against known name strings -- this function never stems or invents a form; it only
// surfaces what TIPNR's own sub-records already assert.
function collectNameForms(subRecords, label) {
  const forms = []
  const seen = new Set()
  const add = (value) => {
    const trimmed = (value ?? '').trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      forms.push(trimmed)
    }
  }
  add(label)
  for (const row of subRecords) {
    if (row.significance === 'Total') continue
    add(translatedNameForDisplay(row.translatedName))
  }
  return forms
}

// A place is titled by the name TIPNR files it under ("Rome", "Libya") when its own references
// use that name too and the first reference only has another form of the same one word
// ("Roman", "Libyan"). A first name that adds words ("Mount Zemaraim", "Sea of Chinnereth")
// stays, and no name is ever made up: the title is always one of the attested forms.
function placeTitle(layout, firstName, baseKey, nameForms) {
  if (layout !== 'place') return firstName
  const ownName = baseKey.split('@')[0].replaceAll('_', ' ').trim()
  if (!ownName || ownName === firstName || /\s/u.test(ownName) || /\s/u.test(firstName)) return firstName
  return nameForms.includes(ownName) ? ownName : firstName
}

function buildLabel(layout, headerCols, subRecords, baseKey) {
  const fromSubRecords = labelFromSubRecords(subRecords)
  if (fromSubRecords) return fromSubRecords
  if (layout === 'place') {
    const openBibleName = (headerCols[1] ?? '').split(/[;=]/)[0].trim()
    if (openBibleName) return openBibleName
  }
  const displayName = baseKey.split('@')[0].trim()
  return displayName || baseKey
}

// ---------------------------------------------------------------------------------
// AI-generated summary (@Short/@Brief/@Article; @Briefest is never used -- see header comment)
// ---------------------------------------------------------------------------------

const DESCRIPTION_LINE_RE = /^@(Briefest|Brief|Short|Article)=\s?(.*)$/

function collectDescriptionFields(lines) {
  const fields = {}
  for (const line of lines) {
    const match = line.match(DESCRIPTION_LINE_RE)
    if (!match) continue
    fields[match[1]] = match[2].replace(/\t+$/, '').trim()
  }
  return fields
}

// TIPNR descriptions embed citation markup — `{<ref="Act.28.16; Rom. 1:7">the church
// there</ref>}` reached readers raw (design/knowledge-details-log.md, bug 5). The prose
// inside the tag stays; the tag, its address attribute, and any hugging braces go.
// Exported for direct testing.
export function stripReferenceMarkup(text) {
  return text
    .replace(/\{?<ref="[^"]*">/gi, '')
    .replace(/<\/ref>\}?/gi, '')
}

// A reference list in parentheses: "(Act.28.16; Rom. 1:7)", "(Gen.10.22,24; 11:10-13;
// Luke 3:36)", "(Judges 6-8)". Each item is an optional book name and chapter, verse, range,
// and list numbers; items are separated by semicolons.
const REFERENCE_NUMBER = String.raw`\d+(?:[.:]\d+)*[a-z]?`
const REFERENCE_SPAN = String.raw`${REFERENCE_NUMBER}(?:\s*[-–]\s*${REFERENCE_NUMBER})?`
const REFERENCE_ITEM = String.raw`(?:(?:[1-3]\s?)?[A-Z][A-Za-z]*\.?\s*)?${REFERENCE_SPAN}(?:\s*,\s*${REFERENCE_SPAN})*`
const REFERENCE_LIST_RE = new RegExp(String.raw`^\s*${REFERENCE_ITEM}(?:\s*;\s*${REFERENCE_ITEM})*\s*$`)
const BOOK_ITEM_RE = /^\s*(?:[1-3]\s?)?[A-Z][A-Za-z]{2,}\.?\s*\d/

function isReferenceList(text) {
  if (!REFERENCE_LIST_RE.test(text)) return false
  // A chapter and verse somewhere ("28.16", "1:7"), or a book named in every item ("Judges
  // 6-8"), so a plain number in parentheses ("(or 2,322)", a year) is never taken for one.
  return /\d[.:]\d/.test(text) || text.split(';').every((item) => BOOK_ITEM_RE.test(item))
}

// TIPNR descriptions end their sentences with the verses they come from: "Rome was the
// capital of the Roman Empire, where Paul was imprisoned and wrote several epistles
// (Act.28.16; Rom. 1:7)." Those lists are where the description comes from, not part of it;
// the passages themselves are listed with every name. They go, and any other parentheses stay.
// Exported for direct testing.
export function stripReferenceLists(text) {
  return text
    .replace(/\s*\(([^()]*)\)/g, (whole, inner) => (isReferenceList(inner) ? '' : whole))
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function readerSummary(text) {
  return stripReferenceLists(stripReferenceMarkup(text))
}

function buildSummary(fields) {
  if (fields.Short) return { summary: readerSummary(fields.Short), generatedBy: 'machine' }
  if (fields.Brief) return { summary: readerSummary(fields.Brief), generatedBy: 'machine' }
  if (fields.Article) return { summary: readerSummary(fields.Article.replace(/<BR>/gi, '\n\n')), generatedBy: 'machine' }
  return {}
}

// ---------------------------------------------------------------------------------
// NodeKind from col8 Type (not from the section label -- see header comment)
// ---------------------------------------------------------------------------------

const TYPE_TO_KIND = { male: 'person', female: 'person', place: 'place', group: 'group' }

function kindFromType(typeText) {
  return TYPE_TO_KIND[(typeText ?? '').trim().toLowerCase()] ?? 'concept'
}

function cleanFreeTextField(raw) {
  return (raw ?? '').replace(/^[>\s]+/, '').trim()
}

// ---------------------------------------------------------------------------------
// Pass 1: parse every record into an intermediate shape (GraphNode fields + the raw column data
// pass 2 needs for edges/groups) and build the join-key maps.
// ---------------------------------------------------------------------------------

function collectCanonicalNativeForms(subRecords, label) {
  const labelLower = String(label ?? '').trim().toLowerCase()
  const exactHbo = []
  const exactGrc = []
  const fallbackHbo = []
  const fallbackGrc = []
  const add = (list, items) => {
    for (const item of items) {
      if (item && !list.includes(item)) list.push(item)
    }
  }
  for (const row of subRecords) {
    if (row.significance === 'Total' || row.significance === 'Group') continue
    const native = extractTipnrNativeForms(row.strongLex)
    if (native.hbo.length === 0 && native.grc.length === 0) continue
    const formLower = translatedNameForDisplay(row.translatedName).toLowerCase()
    if (labelLower && formLower === labelLower) {
      add(exactHbo, native.hbo)
      add(exactGrc, native.grc)
    } else {
      add(fallbackHbo, native.hbo)
      add(fallbackGrc, native.grc)
    }
  }
  return {
    hbo: exactHbo.length > 0 ? exactHbo : (exactGrc.length === 0 ? fallbackHbo : []),
    grc: exactGrc.length > 0 ? exactGrc : (exactHbo.length === 0 ? fallbackGrc : []),
  }
}

function parseRecord(record, warnings) {
  const layout = layoutForLabel(record.label)
  const headerLine = record.lines[0] ?? ''
  const headerCols = headerLine.split('\t')
  const { baseKey, strong } = splitKey(headerCols[0] ?? '')
  if (!baseKey) return null

  const bodyLines = record.lines.slice(1)
  const subRecords = collectSubRecordLines(bodyLines)
  const entityKey = baseKey
  const nameAttestations = []
  const nativeAttestations = []
  const corpusRefs = buildCorpusRefs(subRecords, entityKey, warnings, nameAttestations, nativeAttestations)
  const firstName = buildLabel(layout, headerCols, subRecords, baseKey)
  const nameForms = collectNameForms(subRecords, firstName)
  const label = placeTitle(layout, firstName, baseKey, nameForms)
  const nativeForms = collectCanonicalNativeForms(subRecords, label)
  const type = headerCols[8] ?? ''
  const kind = kindFromType(type)
  const { summary, generatedBy } = buildSummary(collectDescriptionFields(bodyLines))

  const id = `bible:tipnr:${baseKey}`
  /** @type {import('../../src/domain/graph').GraphNode} */
  const node = {
    id,
    kind,
    label,
    corpusId: 'bible',
    corpusCategory: type.trim() || undefined,
    corpusRefs,
    groupIds: [],
    provenance: [TIPNR_PROVENANCE],
    alternatives: [],
  }
  if (summary) node.summary = summary
  if (generatedBy) node.generatedBy = generatedBy
  const era = eraForDescription(headerCols[1] ?? '')
  if (era) node.era = era

  return {
    node,
    layout,
    baseKey,
    fullKey: headerCols[0] ?? '',
    strong,
    nameForms,
    nameAttestations,
    nativeForms,
    nativeAttestations,
    // Kinship/founder/group columns, raw text -- resolved in pass 2 once every node's key exists.
    parentsRaw: layout === 'person' ? headerCols[2] : layout === 'place' ? headerCols[2] : '',
    siblingsRaw: layout === 'person' ? headerCols[3] : '',
    partnersRaw: layout === 'person' ? headerCols[4] : '',
    offspringRaw: layout === 'person' ? headerCols[5] : '',
    groupLabelRaw: layout === 'other' ? '' : headerCols[6],
  }
}

// ---------------------------------------------------------------------------------
// Pass 2: edges (kinship/descent/founder) and groups/memberships, now that every record's node +
// join key is known.
// ---------------------------------------------------------------------------------

function evidenceFor(node) {
  const reference = node.corpusRefs[0]
  return [{ reference, citation: reference?.displayAddress ?? node.label, source: TIPNR_PROVENANCE }]
}

function makeEdgeAdder(edges) {
  const seen = new Map()
  let counter = 0
  return function addEdge(kind, from, to, { disputed, evidence }) {
    const symmetric = isSymmetric(kind)
    let a = from
    let b = to
    if (symmetric && b < a) { a = to; b = from }
    const dedupeKey = `${kind}::${a}::${b}`
    if (seen.has(dedupeKey)) return
    counter += 1
    const edge = {
      id: `bible:tipnr:edge:${counter}`,
      from: a,
      to: b,
      family: familyOf(kind),
      kind,
      label: labelOf(kind),
      evidence,
      confidence: disputed ? 'disputed' : 'high',
      status: disputed ? 'disputed' : 'asserted',
    }
    if (symmetric) edge.symmetric = true
    seen.set(dedupeKey, edge)
    edges.push(edge)
  }
}

// Resolves and classifies every token in a two-sided (" + ") or N-sided (",") cross-reference
// field, dropping (and warning on) anything that doesn't resolve to a parsed node. `splitter` is a
// regex (not a literal string): cleanFreeTextField's outer .trim() can eat ONE side of the " + "
// Parents/Founder delimiter's padding (e.g. "Guni@1Ch.5.15 + " -> "Guni@1Ch.5.15 +"), so the split
// must tolerate zero-or-more whitespace around the delimiter rather than requiring an exact " + ".
function forEachResolvedToken(raw, splitter, keyMap, fullKeyMap, entityKey, fieldLabel, warnings, callback) {
  const value = cleanFreeTextField(raw)
  if (!value) return
  for (const part of value.split(splitter)) {
    const parsed = parseCrossRefToken(part)
    if (!parsed) continue
    const target = resolveKey(parsed.base, keyMap, fullKeyMap)
    if (!target) {
      warnings.push(`${entityKey}: unresolved ${fieldLabel} cross-reference "${parsed.base}".`)
      continue
    }
    callback(target, parsed)
  }
}

function buildEdges(records, keyMap, fullKeyMap, warnings) {
  const edges = []
  const addEdge = makeEdgeAdder(edges)

  for (const record of records) {
    const { node } = record
    const evidence = evidenceFor(node)

    if (record.layout === 'person') {
      // Parents: "Father@Ref + Mother@Ref" -- (d)/(d?) descended-from, (a) ancestor-of, else parent-of.
      forEachResolvedToken(record.parentsRaw, PLUS_JOIN_RE, keyMap, fullKeyMap, record.baseKey, 'parent', warnings,
        (target, marker) => {
          if (marker.variant === 'descended') addEdge('descended-from', node.id, target.node.id, { disputed: marker.disputed, evidence })
          else if (marker.variant === 'ancestor') addEdge('ancestor-of', target.node.id, node.id, { disputed: marker.disputed, evidence })
          else addEdge('parent-of', target.node.id, node.id, { disputed: marker.disputed, evidence })
        })

      forEachResolvedToken(record.siblingsRaw, ',', keyMap, fullKeyMap, record.baseKey, 'sibling', warnings,
        (target, marker) => addEdge('sibling-of', node.id, target.node.id, { disputed: marker.disputed, evidence }))

      forEachResolvedToken(record.partnersRaw, ',', keyMap, fullKeyMap, record.baseKey, 'partner', warnings,
        (target, marker) => addEdge('partner-of', node.id, target.node.id, { disputed: marker.disputed, evidence }))

      // Offspring: (f)/(f)(?) this entity founded the named place/group, else parent-of (child).
      forEachResolvedToken(record.offspringRaw, ',', keyMap, fullKeyMap, record.baseKey, 'offspring', warnings,
        (target, marker) => {
          if (marker.variant === 'founder') addEdge('founder-of', node.id, target.node.id, { disputed: marker.disputed, evidence })
          else addEdge('parent-of', node.id, target.node.id, { disputed: marker.disputed, evidence })
        })
    } else if (record.layout === 'place') {
      // Founder: "Founder1@Ref + Founder2@Ref" -- same kind as the Offspring (f) case, dedupes with it.
      forEachResolvedToken(record.parentsRaw, PLUS_JOIN_RE, keyMap, fullKeyMap, record.baseKey, 'founder', warnings,
        (target, marker) => addEdge('founder-of', target.node.id, node.id, { disputed: marker.disputed, evidence }))
    }
  }

  return edges
}

// ---------------------------------------------------------------------------------
// Groups + memberships (col6 free-text label; see header comment)
// ---------------------------------------------------------------------------------

function normalizeGroupLabel(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'group'
}

function buildGroupsAndMemberships(records) {
  const groups = []
  const memberships = []
  const groupNodesByNormalizedLabel = new Map()
  for (const record of records) {
    if (record.node.kind === 'group') groupNodesByNormalizedLabel.set(normalizeGroupLabel(record.node.label), record.node)
  }
  const synthesizedByKey = new Map()

  for (const record of records) {
    if (record.layout === 'other') continue
    const parsed = parseCrossRefToken(cleanFreeTextField(record.groupLabelRaw))
    if (!parsed) continue
    const cleanLabel = parsed.base.replace(/^[>\s]+/, '').trim()
    if (!cleanLabel) continue
    const normalized = normalizeGroupLabel(cleanLabel)
    const withoutPrefix = normalized.replace(/^tribe of /, '').trim()

    const matchedNode = groupNodesByNormalizedLabel.get(normalized) ?? groupNodesByNormalizedLabel.get(withoutPrefix)
    let group
    if (matchedNode) {
      group = synthesizedByKey.get(`node:${matchedNode.id}`)
      if (!group) {
        group = {
          id: matchedNode.id,
          kind: 'group',
          label: matchedNode.label,
          corpusId: 'bible',
          corpusCategory: 'tribe-or-nation',
          memberIds: [],
          provenance: [TIPNR_PROVENANCE],
        }
        synthesizedByKey.set(`node:${matchedNode.id}`, group)
        groups.push(group)
      }
    } else {
      const groupId = `bible:tipnr:group:${slugify(cleanLabel)}`
      group = synthesizedByKey.get(`id:${groupId}`)
      if (!group) {
        group = {
          id: groupId,
          kind: 'group',
          label: cleanLabel,
          corpusId: 'bible',
          corpusCategory: 'tribe-or-nation',
          memberIds: [],
          provenance: [TIPNR_PROVENANCE],
        }
        synthesizedByKey.set(`id:${groupId}`, group)
        groups.push(group)
      }
    }

    if (!group.memberIds.includes(record.node.id)) group.memberIds.push(record.node.id)
    if (!record.node.groupIds.includes(group.id)) record.node.groupIds = [...record.node.groupIds, group.id]
    const reference = record.node.corpusRefs[0]
    memberships.push({
      id: `bible:tipnr:membership:${record.node.id}:${group.id}`,
      entityId: record.node.id,
      groupId: group.id,
      confidence: 'medium',
      status: parsed.disputed ? 'disputed' : 'asserted',
      evidence: [{ reference, citation: reference?.displayAddress ?? cleanLabel, source: TIPNR_PROVENANCE }],
    })
  }

  return { groups, memberships }
}

// ---------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------

/**
 * @typedef {object} TipnrGraph
 * @property {import('../../src/domain/graph').GraphNode[]} nodes
 * @property {import('../../src/domain/graph').GraphEdge[]} edges
 * @property {import('../../src/domain/graph').GroupMembership[]} memberships
 * @property {import('../../src/domain/graph').Group[]} groups
 * @property {string[]} warnings
 * @property {Map<string, string[]>} nameFormsByNodeId every node id's distinct attested name
 *   forms (label + sub-record TranslatedName variants), for issue #19's Bible in-text entity
 *   matching -- not part of the GraphNode contract itself, so src/domain/graph.ts stays untouched.
 * @property {Map<string, Array<{form: string, significance: string, uniqueName: string,
 *   corpusRefs: import('../../src/domain/corpus').Reference[]}>>} nameAttestationsByNodeId the
 *   same name forms kept with the exact sub-record references that publish each form.
 */

/**
 * Parses the installed STEPBible TIPNR flat file's full text into graph nodes, kinship/descent/
 * founder edges, and tribe/nation group memberships. Never throws on malformed input: an
 * unparseable record is skipped (with a warning), an unresolved cross-reference is dropped (with a
 * warning) rather than becoming a dangling edge, and a reference token this app's OSIS book table
 * doesn't recognise is skipped (with a warning) rather than guessed at. See this module's header
 * comment for the full format, marker vocabulary, and edge-direction conventions.
 *
 * @param {string} tipnrText
 * @returns {TipnrGraph}
 */
export function parseTipnr(tipnrText) {
  const warnings = []
  const rawRecords = splitIntoRecords(tipnrText ?? '')

  const records = []
  for (const rawRecord of rawRecords) {
    let parsed = null
    try {
      parsed = parseRecord(rawRecord, warnings)
    } catch (error) {
      warnings.push(`Skipped a malformed ${rawRecord.label} record: ${error.message}`)
      continue
    }
    if (parsed) records.push(parsed)
  }

  const merged = mergeSiblingRecords(records, warnings)

  const keyMap = new Map()
  const fullKeyMap = new Map()
  for (const record of records) {
    const target = record.mergedInto ?? record
    keyMap.set(record.baseKey, target)
    fullKeyMap.set(record.fullKey, target)
  }

  const edges = buildEdges(merged, keyMap, fullKeyMap, warnings)
  const { groups, memberships } = buildGroupsAndMemberships(merged)
  const nodes = merged.map((record) => record.node)
  const nameFormsByNodeId = new Map(merged.map((record) => [record.node.id, record.nameForms]))
  const nameAttestationsByNodeId = new Map(merged.map((record) => [record.node.id, record.nameAttestations]))
  const nativeFormsByNodeId = new Map(
    merged
      .filter((record) => record.nativeForms && (record.nativeForms.hbo.length > 0 || record.nativeForms.grc.length > 0))
      .map((record) => [record.node.id, record.nativeForms]),
  )
  const nativeAttestationsByNodeId = new Map(
    merged
      .filter((record) => (record.nativeAttestations?.length ?? 0) > 0)
      .map((record) => [record.node.id, record.nativeAttestations]),
  )

  return {
    nodes,
    edges,
    memberships,
    groups,
    warnings,
    nameFormsByNodeId,
    nameAttestationsByNodeId,
    nativeFormsByNodeId,
    nativeAttestationsByNodeId,
  }
}

// TIPNR occasionally splits one figure across sibling records whose raw keys differ ONLY
// by a trailing last-book strand on the reference part — the installed data really
// carries both Abaddon@Job.26.6 and Abaddon@Job.26.6-Pro. One entity must be one node
// (the directory showed an inexplicable double row), so strand siblings merge here,
// before edges resolve; every original key still resolves to the survivor through
// record.mergedInto. The rule is deliberately narrow: same name, same kind, same
// category, and the SAME first-reference token once the strand suffix is stripped.
// Anything looser corrupts real distinctions — the two Marys first named in the same
// verse, the three Elnathans of Ezra 8:16 (subverse letters are part of the reference
// token and never stripped), Azariah beside Azariahu — all of which must stay apart.
function strandStrippedKey(baseKey) {
  const atIndex = baseKey.indexOf('@')
  if (atIndex < 0) return null
  const name = baseKey.slice(0, atIndex)
  const reference = baseKey.slice(atIndex + 1)
  const stripped = reference.replace(/-[0-9]?[A-Z][a-z]{1,2}$/, '')
  if (stripped === reference || stripped.length === 0) return null
  return `${name}@${stripped}`
}

function mergeSiblingRecords(records, warnings) {
  const byBaseKey = new Map(records.map((record) => [record.baseKey, record]))
  const merged = []
  for (const record of records) {
    const strippedKey = strandStrippedKey(record.baseKey)
    const survivor = strippedKey ? byBaseKey.get(strippedKey) : undefined
    if (!survivor || survivor === record
      || survivor.node.kind !== record.node.kind
      || (survivor.node.corpusCategory ?? '') !== (record.node.corpusCategory ?? '')) {
      merged.push(record)
      continue
    }
    const seenStarts = new Set((survivor.node.corpusRefs ?? []).map((reference) => reference.start))
    for (const reference of record.node.corpusRefs ?? []) {
      if (seenStarts.has(reference.start)) continue
      seenStarts.add(reference.start)
      survivor.node.corpusRefs.push(reference)
    }
    for (const form of record.nameForms ?? []) {
      if (!survivor.nameForms.includes(form)) survivor.nameForms.push(form)
    }
    appendAll(survivor.nameAttestations, record.nameAttestations)
    for (const lang of ['hbo', 'grc']) {
      for (const form of record.nativeForms?.[lang] ?? []) {
        if (!survivor.nativeForms[lang].includes(form)) survivor.nativeForms[lang].push(form)
      }
    }
    appendAll(survivor.nativeAttestations, record.nativeAttestations)
    if (!survivor.node.summary && record.node.summary) {
      survivor.node.summary = record.node.summary
      if (record.node.generatedBy) survivor.node.generatedBy = record.node.generatedBy
    }
    for (const field of ['parentsRaw', 'siblingsRaw', 'partnersRaw', 'offspringRaw', 'groupLabelRaw']) {
      if (!survivor[field] && record[field]) survivor[field] = record[field]
    }
    record.mergedInto = survivor
    warnings.push(`Merged sibling records for ${record.node.label} (${survivor.fullKey} + ${record.fullKey}).`)
  }
  return merged
}
