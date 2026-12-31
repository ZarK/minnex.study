// Pure parsers for the two installed Norse Edda editions:
//
//   POETIC EDDA  -- "The Poetic Edda", translated by Henry Adams Bellows (The
//                   American-Scandinavian Foundation, 1923; Project Gutenberg #73533).
//                   35 poems; each poem's reading units are Bellows's own numbered
//                   stanzas plus the unnumbered prose passages the manuscripts
//                   interleave between stanzas (Bellows's notes cite them as "prose
//                   after stanza N", which is exactly the addressing used here).
//   PROSE EDDA   -- "The Younger Edda, also called Snorre's Edda, or The Prose Edda",
//                   translated by Rasmus Bjorn Anderson (1880; Project Gutenberg
//                   #18947). Snorri's Foreword, The Fooling of Gylfe (Gylfaginning),
//                   Brage's Talk, both Afterwords, and the Extracts from the Poetical
//                   Diction (Skaldskaparmal), with Anderson's own running section
//                   numbers as unit addresses (paragraph ordinals where the source
//                   itself numbers nothing).
//
// Both parsers also read the edition's OWN name apparatus -- Bellows's Pronouncing
// Index of Proper Names and Anderson's Vocabulary -- into an entity list, then derive
// per-unit attestations by exact word matching of those apparatus names against the
// reading text (diacritic-folded, capitalization-required, possessives stripped).
// Nothing is invented: entities come only from the printed apparatus, attestations only
// from the printed text, and a name shared by two different apparatus entries is
// excluded from matching entirely rather than guessed at (the same ambiguity policy as
// server/graph/corpus-graph.mjs buildNormalizedLabelIndex).
//
// This module is pure (no I/O); the corpus adapters (poetic-edda-adapter.mjs,
// prose-edda-adapter.mjs), the graph builder (server/graph/edda-graph.mjs), the atlas
// facade, and the resource validator all parse through these functions so the recorded
// structure and the read structure can never drift apart.

import { appendAll } from '../array-safe.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const START_MARKER = '*** START OF THE PROJECT GUTENBERG EBOOK'
const END_MARKER = '*** END OF THE PROJECT GUTENBERG EBOOK'

// ---------------------------------------------------------------------------------
// The Poetic Edda's 35 poems, in the edition's own order. `heading` is the exact
// all-caps title line the Gutenberg text carries; `title` is the reading label.
// ---------------------------------------------------------------------------------

export const POETIC_BOOKS = [
  { slug: 'voluspo', title: 'Voluspo', subtitle: 'The Wise-Woman’s Prophecy', heading: 'VOLUSPO' },
  { slug: 'hovamol', title: 'Hovamol', subtitle: 'The Ballad of the High One', heading: 'HOVAMOL' },
  { slug: 'vafthruthnismol', title: 'Vafthruthnismol', subtitle: 'The Ballad of Vafthruthnir', heading: 'VAFTHRUTHNISMOL' },
  { slug: 'grimnismol', title: 'Grimnismol', subtitle: 'The Ballad of Grimnir', heading: 'GRIMNISMOL' },
  { slug: 'skirnismol', title: 'Skirnismol', subtitle: 'The Ballad of Skirnir', heading: 'SKIRNISMOL' },
  { slug: 'harbarthsljoth', title: 'Harbarthsljoth', subtitle: 'The Poem of Harbarth', heading: 'HARBARTHSLJOTH' },
  { slug: 'hymiskvitha', title: 'Hymiskvitha', subtitle: 'The Lay of Hymir', heading: 'HYMISKVITHA' },
  { slug: 'lokasenna', title: 'Lokasenna', subtitle: 'Loki’s Wrangling', heading: 'LOKASENNA' },
  { slug: 'thrymskvitha', title: 'Thrymskvitha', subtitle: 'The Lay of Thrym', heading: 'THRYMSKVITHA' },
  { slug: 'alvissmol', title: 'Alvissmol', subtitle: 'The Ballad of Alvis', heading: 'ALVISSMOL' },
  { slug: 'baldrs-draumar', title: 'Baldrs Draumar', subtitle: 'Baldr’s Dreams', heading: 'BALDRS DRAUMAR' },
  { slug: 'rigsthula', title: 'Rigsthula', subtitle: 'The Song of Rig', heading: 'RIGSTHULA' },
  { slug: 'hyndluljoth', title: 'Hyndluljoth', subtitle: 'The Poem of Hyndla', heading: 'HYNDLULJOTH' },
  { slug: 'svipdagsmol', title: 'Svipdagsmol', subtitle: 'The Ballad of Svipdag', heading: 'SVIPDAGSMOL' },
  { slug: 'volundarkvitha', title: 'Völundarkvitha', subtitle: 'The Lay of Völund', heading: 'VÖLUNDARKVITHA' },
  { slug: 'helgakvitha-hjorvarthssonar', title: 'Helgakvitha Hjorvarthssonar', subtitle: 'The Lay of Helgi the Son of Hjorvarth', heading: 'HELGAKVITHA HJORVARTHSSONAR' },
  { slug: 'helgakvitha-hundingsbana-i', title: 'Helgakvitha Hundingsbana I', subtitle: 'The First Lay of Helgi Hundingsbane', heading: 'HELGAKVITHA HUNDINGSBANA I' },
  { slug: 'helgakvitha-hundingsbana-ii', title: 'Helgakvitha Hundingsbana II', subtitle: 'The Second Lay of Helgi Hundingsbane', heading: 'HELGAKVITHA HUNDINGSBANA II' },
  { slug: 'fra-dautha-sinfjotla', title: 'Fra Dautha Sinfjotla', subtitle: 'Of Sinfjotli’s Death', heading: 'FRA DAUTHA SINFJOTLA' },
  { slug: 'gripisspo', title: 'Gripisspo', subtitle: 'Gripir’s Prophecy', heading: 'GRIPISSPO' },
  { slug: 'reginsmol', title: 'Reginsmol', subtitle: 'The Ballad of Regin', heading: 'REGINSMOL' },
  { slug: 'fafnismol', title: 'Fafnismol', subtitle: 'The Ballad of Fafnir', heading: 'FAFNISMOL' },
  { slug: 'sigrdrifumol', title: 'Sigrdrifumol', subtitle: 'The Ballad of the Victory-Bringer', heading: 'SIGRDRIFUMOL' },
  { slug: 'brot', title: 'Brot af Sigurtharkvithu', subtitle: 'Fragment of a Sigurth Lay', heading: 'BROT AF SIGURTHARKVITHU' },
  { slug: 'guthrunarkvitha-i', title: 'Guthrunarkvitha I', subtitle: 'The First Lay of Guthrun', heading: 'GUTHRUNARKVITHA I' },
  { slug: 'sigurtharkvitha-en-skamma', title: 'Sigurtharkvitha en Skamma', subtitle: 'The Short Lay of Sigurth', heading: 'SIGURTHARKVITHA EN SKAMMA' },
  { slug: 'helreith-brynhildar', title: 'Helreith Brynhildar', subtitle: 'Brynhild’s Hell-Ride', heading: 'HELREITH BRYNHILDAR' },
  { slug: 'drap-niflunga', title: 'Drap Niflunga', subtitle: 'The Slaying of the Niflungs', heading: 'DRAP NIFLUNGA' },
  { slug: 'guthrunarkvitha-ii', title: 'Guthrunarkvitha II', subtitle: 'The Second, or Old, Lay of Guthrun', heading: 'GUTHRUNARKVITHA II, EN FORNA' },
  { slug: 'guthrunarkvitha-iii', title: 'Guthrunarkvitha III', subtitle: 'The Third Lay of Guthrun', heading: 'GUTHRUNARKVITHA III' },
  { slug: 'oddrunargratr', title: 'Oddrunargratr', subtitle: 'The Lament of Oddrun', heading: 'ODDRUNARGRATR' },
  { slug: 'atlakvitha', title: 'Atlakvitha en Grönlenzka', subtitle: 'The Greenland Lay of Atli', heading: 'ATLAKVITHA EN GRÖNLENZKA' },
  { slug: 'atlamol', title: 'Atlamol en Grönlenzku', subtitle: 'The Greenland Ballad of Atli', heading: 'ATLAMOL EN GRÖNLENZKU' },
  { slug: 'guthrunarhvot', title: 'Guthrunarhvot', subtitle: 'Guthrun’s Inciting', heading: 'GUTHRUNARHVOT' },
  { slug: 'hamthesmol', title: 'Hamthesmol', subtitle: 'The Ballad of Hamther', heading: 'HAMTHESMOL' },
]

// Additional Eddic poems carried by Norwegian editions (Gjessing 1899 includes both
// Grottasöngr and Sólarljóð; Mortensson-Egnund 1928 includes Grottasöngr) beyond the
// 35 poems Bellows printed in 1923. Kept separate from POETIC_BOOKS so Bellows's own
// 35-poem parser order stays unchanged while the Poetic Edda adapter recognizes all 37.
export const POETIC_EXTRA_BOOKS = [
  { slug: 'grottasongr', title: 'Grottasöngr', subtitle: 'The Song of Grotti' },
  { slug: 'solarljoth', title: 'Sólarljóð', subtitle: 'The Song of the Sun' },
]

export const POETIC_ALL_BOOKS = [...POETIC_BOOKS, ...POETIC_EXTRA_BOOKS]

const POETIC_INDEX_HEADING = 'PRONOUNCING INDEX OF PROPER NAMES'

// ---------------------------------------------------------------------------------
// The Prose Edda's reading parts, in the edition's own order. `numbered` parts carry
// Anderson's own running section numbers; the rest are addressed by paragraph ordinal.
// ---------------------------------------------------------------------------------

export const PROSE_BOOKS = [
  { slug: 'foreword', title: 'The Foreword', heading: 'FOREWORD.', numbered: true },
  { slug: 'gylfe', title: 'The Fooling of Gylfe', heading: 'THE FOOLING OF GYLFE.', numbered: true },
  { slug: 'gylfe-afterword', title: 'Afterword to the Fooling of Gylfe', heading: 'AFTERWORD', numbered: false },
  { slug: 'brage', title: 'Brage’s Talk', heading: 'BRAGE’S TALK.', numbered: true },
  { slug: 'brage-afterword', title: 'Afterword to Brage’s Talk', heading: 'AFTERWORD', numbered: false },
  { slug: 'thor-and-hrungner', title: 'Thor and Hrungner', heading: 'THOR AND HRUNGNER.', numbered: false },
  { slug: 'thors-journey-to-geirrods', title: 'Thor’s Journey to Geirrod’s', heading: 'THOR’S JOURNEY TO GEIRROD’S.', numbered: false },
  { slug: 'idun', title: 'Idun', heading: 'IDUN.', numbered: false },
  { slug: 'aegers-feast', title: 'Æger’s Feast', heading: 'ÆGER’S FEAST.', numbered: false },
  { slug: 'lokes-wager', title: 'Loke’s Wager with the Dwarfs', heading: 'LOKE’S WAGER WITH THE DWARFS.', numbered: false },
  { slug: 'niflungs-and-gjukungs', title: 'The Niflungs and Gjukungs', heading: 'THE NIFLUNGS AND GJUKUNGS.', numbered: false },
  { slug: 'menja-and-fenja', title: 'Menja and Fenja', heading: 'MENJA AND FENJA.', numbered: false },
  { slug: 'grottesong', title: 'The Grottesong', heading: 'THE GROTTESONG.', numbered: false },
  { slug: 'rolf-krake', title: 'Rolf Krake', heading: 'ROLF KRAKE.', numbered: false },
  { slug: 'hogne-and-hild', title: 'Hogne and Hild', heading: 'HOGNE AND HILD.', numbered: false },
]

const PROSE_VOCABULARY_HEADING = 'VOCABULARY.'
const PROSE_NOTES_HEADING = 'NOTES.'
const PROSE_INDEX_HEADING = 'INDEX.'

// ---------------------------------------------------------------------------------
// Shared text helpers
// ---------------------------------------------------------------------------------

// The Gutenberg text between the START/END markers, with normalized newlines. Throws
// (for the caller to surface as 'unparseable') when the markers are absent, since a
// file without them is not the reviewed ebook format at all.
function ebookBody(text) {
  const normalized = text.replace(/\r\n/g, '\n')
  const startAt = normalized.indexOf(START_MARKER)
  const endAt = normalized.indexOf(END_MARKER)
  if (startAt === -1 || endAt === -1 || endAt <= startAt) {
    throw new Error('The Project Gutenberg START/END markers are missing.')
  }
  const afterStart = normalized.indexOf('\n', startAt)
  return normalized.slice(afterStart + 1, endAt)
}

// Collapses internal whitespace runs (including the alignment spaces around Bellows's
// half-line " | " marks) to single spaces and trims. Underscore emphasis markers are
// dropped; the characters themselves stay exactly as printed.
function flattenText(lines) {
  return lines
    .join(' ')
    .replace(/_/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// A poem's lines as printed: each stays its own line, with its inner spacing collapsed. Line
// ends take the place of the single space flattenText would put there, so offsets into a unit's
// text are the same either way.
function verseText(lines) {
  return lines
    .map((line) => line.replace(/_/g, '').replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
}

// Blocks of consecutive non-blank lines, each with the count of blank lines that
// preceded it (used to recognize the wide section gaps the ebook places around
// headings and between front matter and body).
function toBlocks(lines) {
  const blocks = []
  let current = null
  let blanksBefore = 0
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '')
    if (line.trim() === '') {
      if (current) blocks.push(current)
      current = null
      blanksBefore += 1
      continue
    }
    if (!current) {
      current = { lines: [line], blanksBefore }
      blanksBefore = 0
    } else {
      current.lines.push(line)
    }
  }
  if (current) blocks.push(current)
  return blocks
}

function isAllCapsHeading(line) {
  const trimmed = line.trim()
  if (trimmed.length < 2 || trimmed.length > 80) return false
  if (!/^[A-ZÆÖÓÁÉÍÚ0-9ÐÞ][A-ZÆÖÓÁÉÍÚ0-9ÐÞ '’,.\-:;]*$/.test(trimmed)) return false
  return !/[a-z]/.test(trimmed)
}

// ---------------------------------------------------------------------------------
// Poetic Edda (Bellows 1923)
// ---------------------------------------------------------------------------------

const STANZA_START_RE = /^(\d{1,3})\.\s+(.*)$/

/**
 * Parses the complete Bellows Poetic Edda ebook text into its 35 poems and the
 * Pronouncing Index entity list, with per-unit attestation spans derived from the
 * index names.
 */
export function parsePoeticEdda(text) {
  const body = ebookBody(text)
  const lines = body.split('\n')

  // Locate each poem's heading line, searching forward in order (headings are unique
  // as whole lines in document order; sequential search keeps an accidental later
  // occurrence of the same words from mislocating an earlier poem).
  const headingAt = []
  let cursor = 0
  for (const book of POETIC_BOOKS) {
    const at = findLine(lines, book.heading, cursor)
    if (at === -1) throw new Error(`Poem heading ${book.heading} is missing.`)
    headingAt.push(at)
    cursor = at + 1
  }
  const indexAt = findLine(lines, POETIC_INDEX_HEADING, cursor)
  if (indexAt === -1) throw new Error('The Pronouncing Index of Proper Names is missing.')
  // The index proper starts at the second "PRONOUNCING INDEX" heading; between the two
  // sits Bellows's pronunciation-key essay, which is not entries.
  const entriesAt = findLine(lines, 'PRONOUNCING INDEX', indexAt + 1)
  if (entriesAt === -1) throw new Error('The Pronouncing Index entry list is missing.')

  const books = POETIC_BOOKS.map((book, index) => {
    const from = headingAt[index]
    const to = index + 1 < headingAt.length ? headingAt[index + 1] : indexAt
    const units = parsePoemUnits(lines.slice(from + 1, to), book)
    return { slug: book.slug, title: book.title, subtitle: book.subtitle, units }
  })

  const entities = parsePronouncingIndex(lines.slice(entriesAt + 1))
  attachAttestations(books, entities)
  return { edition: 'poetic', books, entities }
}

function findLine(lines, wanted, from) {
  for (let index = from; index < lines.length; index += 1) {
    if (lines[index].trim() === wanted) return index
  }
  return -1
}

// The wide gap the ebook leaves between a poem's introductory note and its text. Narrower gaps
// fall inside some introductory notes.
const POEM_BODY_GAP = 4

// One poem's reading units: numbered stanzas plus merged prose passages. The region
// after the poem heading starts with a subtitle and INTRODUCTORY NOTE prose and ends
// at the poem's NOTES section; the body between them is what becomes units. Bellows's
// introductory note and notes stay out of the reading text, on the units as footnotes.
function parsePoemUnits(regionLines, book) {
  const blocks = toBlocks(regionLines)

  // The poem body starts at the first stanza-shaped block after the INTRODUCTORY NOTE
  // heading, or -- for prose-opening poems -- at the first block set off by the wide
  // section gap the ebook places after the introductory note.
  let introAt = blocks.findIndex((block) => block.lines.length === 1 && block.lines[0].trim() === 'INTRODUCTORY NOTE')
  if (introAt === -1) introAt = 0
  let bodyFrom = -1
  for (let index = introAt + 1; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (isStanzaBlock(block)) { bodyFrom = index; break }
    if (index > introAt + 1 && block.blanksBefore >= POEM_BODY_GAP) { bodyFrom = index; break }
  }
  if (bodyFrom === -1) throw new Error(`${book.heading} has no recognizable poem body.`)

  // The body ends at the poem's own NOTES (sometimes NOTE) heading.
  let bodyTo = blocks.length
  for (let index = bodyFrom; index < blocks.length; index += 1) {
    const only = blocks[index].lines.length === 1 ? blocks[index].lines[0].trim() : null
    if (only === 'NOTES' || only === 'NOTE') { bodyTo = index; break }
  }

  const units = []
  let lastStanza = 0
  // A one-line "Othin spake:" attribution belongs to the stanza (or prose passage) it
  // introduces, not to a unit of its own.
  let pendingSpeaker = null
  for (let index = bodyFrom; index < bodyTo; index += 1) {
    const block = blocks[index]
    const only = block.lines.length === 1 ? block.lines[0].trim() : null
    // Interior division headings (Svipdagsmol's two parts, the prose-section titles in
    // the Helgi lays) are structure, not reading text.
    if (only && isAllCapsHeading(only)) continue
    if (block.lines.every((line) => isAllCapsHeading(line))) continue
    // Typographic lacuna rows ("* * * * * *") mark missing stanzas; they carry no text.
    if (only && /^\*(\s+\*)*$/.test(only)) continue
    // The numbered parts of a poem ("(I)") are structure too.
    if (only && /^\([IVXL]+\)$/.test(only)) continue
    if (only && SPEAKER_TAG_RE.test(only)) {
      pendingSpeaker = only
      continue
    }

    const stanzaMatch = block.lines[0].match(STANZA_START_RE)
    // Inside the poem body every numbered block whose continuation lines are indented
    // is a stanza -- including Harbarthsljoth's one-line numbered replies. (The
    // numbered notes paragraphs, whose continuations are flush left, live past the
    // NOTES heading and never reach here.)
    if (stanzaMatch && block.lines.slice(1).every((line) => /^\s/.test(line))) {
      const n = Number(stanzaMatch[1])
      const text = withSpeaker(pendingSpeaker, verseText([stanzaMatch[2], ...block.lines.slice(1)]))
      pendingSpeaker = null
      units.push({ unit: `${n}`, kind: 'stanza', n, text })
      lastStanza = n
      continue
    }

    // Prose: merged into one unit per stanza gap, addressed by the stanza it follows
    // (`p0` for prose before the first stanza) -- the same "prose after stanza N"
    // convention Bellows's own notes cite these passages by.
    const text = withSpeaker(pendingSpeaker, flattenText(block.lines))
    pendingSpeaker = null
    const previous = units[units.length - 1]
    if (previous && previous.kind === 'prose' && previous.n === lastStanza) {
      previous.text = `${previous.text} ${text}`.trim()
    } else {
      units.push({ unit: `p${lastStanza}`, kind: 'prose', n: lastStanza, text })
    }
  }
  if (units.length === 0) throw new Error(`${book.heading} parsed to no reading units.`)
  attachPoemNotes(units, blocks.slice(introAt + 1, bodyFrom), blocks.slice(bodyTo + 1))
  return units
}

const NOTE_START_RE = /^(\d{1,3})(?:[–-](\d{1,3}))?\.\s+/
const PROSE_NOTE_START_RE = /^Prose(?: \(after stanza (\d{1,3})\))?[.:]\s+/

// Bellows's commentary on a poem, set beside its text: the introductory note on the first unit,
// each numbered note on its stanza, a note on a run of stanzas on the first of them, and a "Prose"
// note on the prose passage it follows. A paragraph that opens with neither continues the note
// before it.
function attachPoemNotes(units, introductionBlocks, noteBlocks) {
  const noteOn = (unit, text) => {
    unit.footnotes = [...(unit.footnotes ?? []), text]
  }
  const introduction = introductionBlocks.map((block) => flattenText(block.lines)).join('\n\n')
  if (introduction) noteOn(units[0], introduction)

  const stanzaAt = (n) => units.filter((unit) => unit.kind === 'stanza' && unit.n <= n).at(-1) ?? units[0]
  const notes = []
  let lastStanza = 0
  for (const block of noteBlocks) {
    // Divisions of the book print between poems, after the last note.
    if (block.lines.every((line) => isAllCapsHeading(line))) continue
    const text = flattenText(block.lines)
    const numbered = text.match(NOTE_START_RE)
    const proseNote = text.match(PROSE_NOTE_START_RE)
    if (numbered) {
      lastStanza = Number(numbered[1])
      const label = numbered[2] ? `Stanzas ${numbered[1]}–${numbered[2]}. ` : ''
      notes.push({ unit: stanzaAt(lastStanza), text: `${label}${text.slice(numbered[0].length)}` })
    } else if (proseNote) {
      // A stanza without a note of its own can lie between: the passage is the next one on.
      if (proseNote[1]) lastStanza = Number(proseNote[1])
      const prose = units.find((unit) => unit.kind === 'prose' && unit.n >= lastStanza)
      notes.push({ unit: prose ?? stanzaAt(lastStanza), text: text.slice(proseNote[0].length) })
    } else if (notes.length > 0) {
      notes[notes.length - 1].text += `\n\n${text}`
    } else {
      notes.push({ unit: units[0], text })
    }
  }
  for (const note of notes) noteOn(note.unit, note.text)
}

// "Othin spake:", "The ferryman spake:", "Regin answered:", "The Maiden said:" -- Bellows's
// speech attributions between dialogue stanzas.
const SPEAKER_TAG_RE = /^[A-ZÆÖ][\p{L}’' \-]{0,40}(?:spake|said|answered)(?: to [\p{L}’' \-]{1,30})?:?$/u

function withSpeaker(speaker, text) {
  return speaker ? `${speaker.replace(/:?$/, ':')}\n${text}` : text
}

// A stanza block for BODY-START detection only: opens with "N. " and either carries
// Bellows's half-line mark or continues with indented lines. Stricter than the in-body
// rule above so a numbered aside inside an introductory note cannot start the body
// early.
function isStanzaBlock(block) {
  const match = block.lines[0].match(STANZA_START_RE)
  if (!match) return false
  if (block.lines.length === 1) return block.lines[0].includes('|')
  return block.lines.slice(1).every((line) => /^\s/.test(line))
}

// Pronouncing Index entries: "Æg′-ir, the sea-god, 102, 132, ..." -- the name with its
// pronunciation marks, a short identifying description, and the printed page list
// (page numbers belong to the 1923 printing, not to this addressing, so they are
// dropped). Cross-reference-only entries ("see ...") carry no description of their own.
function parsePronouncingIndex(regionLines) {
  const blocks = toBlocks(regionLines)
  const entities = []
  for (const block of blocks) {
    const only = block.lines.length === 1 ? block.lines[0].trim() : null
    if (only && isAllCapsHeading(only)) continue
    const flattened = flattenText(block.lines)
    const match = flattened.match(/^([^,]+), (.*)$/)
    if (!match) continue
    const rawName = match[1].trim()
    // An entry's head must actually look like an indexed name (with its pronunciation
    // marks), not a sentence of the surrounding front matter.
    if (rawName.length > 40 || !/^[\p{Lu}][\p{L}′″\-]*(?: [\p{Lu}][\p{L}′″\-]*)*$/u.test(rawName)) continue
    // Strip the index's own pronunciation marks: accents (′ ″) and the syllable
    // hyphens, then length marks over vowels (Ā -> A) -- giving the name form the
    // reading text itself uses.
    const label = rawName
      .replace(/[′″]/g, '')
      .replace(/-/g, '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
    if (!/^[A-ZÆÖ]/.test(label)) continue
    const description = match[2]
      .replace(/[,;]?\s*[\d,–\-\s]+\.?$/, '')
      .replace(/\.$/, '')
      .trim()
    entities.push({ label, description, source: 'Pronouncing Index of Proper Names' })
  }
  return finishEntities(entities)
}

// ---------------------------------------------------------------------------------
// Prose Edda (Anderson 1880)
// ---------------------------------------------------------------------------------

const SECTION_START_RE = /^(\d{1,3})\.\s+(.*)$/
const CHAPTER_RE = /^CHAPTER [IVXL]+\.?$/
const FOOTNOTE_START_RE = /^\s*\[Footnote \d+:/

/**
 * Parses the complete Anderson Prose Edda ebook text into its reading parts and the
 * Vocabulary entity list, with per-unit attestation spans derived from the vocabulary
 * names. The translator's Preface, Introduction, Notes, and Index are apparatus, not
 * reading parts, and stay out of the book list.
 */
export function parseProseEdda(text) {
  const body = ebookBody(text)
  const lines = body.split('\n')

  // Locate the reading parts in document order, starting the search past the table of
  // contents (which repeats every heading). The FOREWORD heading is the first real
  // part; everything before the NOTES heading that follows the last extract is reading
  // text.
  const contentsAt = findLine(lines, 'CONTENTS.', 0)
  let cursor = contentsAt === -1 ? 0 : contentsAt + 1
  // Skip past the table of contents: the INTRODUCTION heading follows it, and the
  // FOREWORD we want is the actual part after the introduction essay.
  const introductionAt = findLine(lines, 'INTRODUCTION.', cursor)
  if (introductionAt !== -1) cursor = introductionAt + 1

  const partAt = []
  for (const book of PROSE_BOOKS) {
    const at = findLine(lines, book.heading, cursor)
    if (at === -1) throw new Error(`Prose Edda part heading ${book.heading} is missing.`)
    partAt.push(at)
    cursor = at + 1
  }
  let notesAt = findLine(lines, PROSE_NOTES_HEADING, cursor)
  if (notesAt === -1) notesAt = lines.length
  const vocabularyAt = findLine(lines, PROSE_VOCABULARY_HEADING, cursor)
  if (vocabularyAt === -1) throw new Error('The Vocabulary is missing.')
  const indexAt = findLine(lines, PROSE_INDEX_HEADING, vocabularyAt + 1)

  const books = PROSE_BOOKS.map((book, index) => {
    const from = partAt[index]
    const to = index + 1 < partAt.length ? partAt[index + 1] : notesAt
    const units = parsePartUnits(lines.slice(from + 1, to), book)
    return { slug: book.slug, title: book.title, units }
  })

  const entities = parseVocabulary(lines.slice(vocabularyAt + 1, indexAt === -1 ? lines.length : indexAt))
  attachAttestations(books, entities)
  return { edition: 'prose', books, entities }
}

// One part's reading units. Numbered parts read Anderson's own running section
// numbers; unnumbered parts (the Afterwords and each Extract) are addressed by
// paragraph ordinal. Chapter headings and part titles are structure, not reading text;
// Anderson's footnotes go on the unit they follow, and embedded verse quotations stay
// inside their section's text, on lines of their own.
function parsePartUnits(regionLines, book) {
  const blocks = toBlocks(regionLines)
  const units = []
  let paragraphOrdinal = 0
  let afterVerse = false
  for (const block of blocks) {
    for (const footnote of footnotesIn(block.lines)) {
      const unit = units[units.length - 1]
      if (unit) unit.footnotes = [...(unit.footnotes ?? []), footnote]
    }
    const only = block.lines.length === 1 ? block.lines[0].trim() : null
    if (only && (CHAPTER_RE.test(only) || isAllCapsHeading(only))) continue
    if (block.lines.every((line) => isAllCapsHeading(line))) continue
    if (FOOTNOTE_START_RE.test(block.lines[0])) continue

    const cleanedLines = stripFootnoteLines(block.lines)
    if (cleanedLines.length === 0) continue
    const verse = cleanedLines.every((line) => /^\s/.test(line))
    const text = (verse ? verseText(cleanedLines) : flattenText(cleanedLines)).replace(/\[\d+\]/g, '')
    if (text === '' || /^\*( \*)+$/.test(text)) continue

    const sectionMatch = book.numbered ? cleanedLines[0].match(SECTION_START_RE) : null
    if (sectionMatch && !/^\s/.test(cleanedLines[0])) {
      const n = Number(sectionMatch[1])
      units.push({ unit: `${n}`, kind: 'section', n, text: text.replace(/^\d{1,3}\.\s+/, '') })
      afterVerse = false
      continue
    }

    const previous = units[units.length - 1]
    if (book.numbered && previous) {
      // An unnumbered block inside a numbered part (an embedded verse quotation or a
      // continuation paragraph) belongs to the section it follows.
      previous.text = `${previous.text}${verse || afterVerse ? '\n' : ' '}${text}`.trim()
      afterVerse = verse
      continue
    }
    paragraphOrdinal += 1
    units.push({ unit: `${paragraphOrdinal}`, kind: 'paragraph', n: paragraphOrdinal, text })
  }
  if (units.length === 0) throw new Error(`${book.heading} parsed to no reading units.`)
  return units
}

// The text of each [Footnote N: ...] span in a block, without its label and brackets.
function footnotesIn(lines) {
  const footnotes = []
  const text = lines.map((line) => line.trim()).join(' ')
  for (const start of text.matchAll(/\[Footnote \d+:\s*/g)) {
    let depth = 1
    let at = start.index + start[0].length
    const from = at
    for (; at < text.length && depth > 0; at += 1) {
      if (text[at] === '[') depth += 1
      else if (text[at] === ']') depth -= 1
    }
    footnotes.push(flattenText([text.slice(from, at - 1)]))
  }
  return footnotes.filter(Boolean)
}

// Removes [Footnote N: ...] spans (which may cover several lines of a block) while
// keeping the surrounding reading text.
function stripFootnoteLines(lines) {
  const kept = []
  let inFootnote = false
  let depth = 0
  for (const line of lines) {
    if (!inFootnote && FOOTNOTE_START_RE.test(line)) {
      inFootnote = true
      depth = 0
    }
    if (inFootnote) {
      for (const character of line) {
        if (character === '[') depth += 1
        else if (character === ']') depth -= 1
      }
      if (depth <= 0) inFootnote = false
      continue
    }
    kept.push(line)
  }
  return kept
}

// Vocabulary entries: "BALDER. Son of Odin and Frigg, slain by Hoder." -- an all-caps
// name (continuation lines indented two spaces) and Anderson's identifying
// description.
function parseVocabulary(regionLines) {
  const entities = []
  let current = null
  for (const rawLine of regionLines) {
    const line = rawLine.replace(/\s+$/, '')
    if (line.trim() === '') continue
    const entryMatch = line.match(/^([A-ZÆÖ][A-ZÆÖ'’\-]*(?:[ -][A-ZÆÖ][A-ZÆÖ'’\-]*)*)\.\s+(.*)$/)
    if (entryMatch && !/^\s/.test(line)) {
      if (current) entities.push(current)
      current = { label: titleCaseName(entryMatch[1]), description: entryMatch[2].trim(), source: 'Vocabulary' }
    } else if (current && /^\s/.test(line)) {
      current.description = `${current.description} ${line.trim()}`
    }
  }
  if (current) entities.push(current)
  for (const entity of entities) {
    entity.description = entity.description.replace(/\s+/g, ' ').replace(/\.$/, '').trim()
  }
  return finishEntities(entities)
}

// "ASA-THOR" -> "Asa-Thor", "ÆGER" -> "Æger".
function titleCaseName(caps) {
  return caps
    .toLowerCase()
    .replace(/(^|[ \-'’])(\p{L})/gu, (whole, before, letter) => `${before}${letter.toUpperCase()}`)
}

// ---------------------------------------------------------------------------------
// Entities and attestation matching (shared)
// ---------------------------------------------------------------------------------

// Classification keyword lists per general node kind (src/domain/graph.ts NodeKind).
// The EARLIEST keyword in the apparatus description decides the kind ("The home of
// the giants" is a place because "home" precedes "giants"; "Son of Odin" is a person
// because "son" comes first). A description with no keyword at all defaults to person
// -- the apparatus's overwhelmingly common case (bynames, "A name of Odin").
const KIND_PATTERNS = [
  { kind: 'person', re: /\b(?:god|goddess|king|queen|son|daughter|wife|husband|father|mother|brother|sister|dwarf|giant|giantess|hero|heroine|warrior|maiden|valkyrie|norn|skald|man|woman|berserks?|watchman|messenger|servant|bonde|jarl|earl|chief|ruler|ancestor|priest|prophetess|wise-woman|witch|slave|smith|ferryman|shepherd|husbandman|singer|poet|figure|personification)\b/i },
  { kind: 'group', re: /\b(?:gods|goddesses|races?|tribes?|peoples?|family|dynasty|asas|asynjes|wanes|elves)\b/i },
  { kind: 'place', re: /\b(?:home|homes|land|lands|hall|halls|river|rivers|mountain|mountains|world|worlds|heaven|heavens|abode|abodes|island|isle|sea|seas|realm|place|region|forest|plain|plains|bridge|spring|well|field|fields|cave|grove|city|town|burg|kingdom|dwelling|country|lake|shore|vale|dale|rock|crags?|stream|strand|gate|grave|mound|fjord|firth|valley|coast|province|district|residence|palace|earth|tree|ash|rainbow)\b/i },
  { kind: 'creature', re: /\b(?:horse|horses|wolf|serpent|snake|hawk|eagle|cow|goat|goats|squirrel|dragon|hound|dog|boar|steed|stag|harts?|ox|oxen|falcon|raven|ravens|cock|birds?|swans?|otter|pike|eight-footed)\b/i },
  { kind: 'object', re: /\b(?:ship|sword|swords|hammer|ring|rings|necklace|horn|mill|mill-stones?|chain|fetter|band|spear|shield|helmet|helm|boat|cauldron|kettle|vessel|stone|treasure|mead|cup|rope|cord)\b/i },
]

const PERSON_CATEGORY_PATTERNS = [
  { category: 'deity', re: /\bgod\b|\bgoddess\b/i },
  { category: 'giant', re: /\bgiantess\b|\bgiant\b/i },
  { category: 'dwarf', re: /\bdwarf\b/i },
  { category: 'valkyrie', re: /\bvalkyrie\b/i },
  { category: 'ruler', re: /\bking\b|\bqueen\b/i },
]

function classifyEntity(description) {
  const text = description ?? ''
  let best = null
  for (const { kind, re } of KIND_PATTERNS) {
    const match = text.match(re)
    if (match && (best === null || match.index < best.index)) best = { kind, index: match.index }
  }
  if (!best) return { kind: 'person' }
  if (best.kind === 'creature') return { kind: 'person', corpusCategory: 'creature' }
  if (best.kind !== 'person') return { kind: best.kind }
  for (const { category, re } of PERSON_CATEGORY_PATTERNS) {
    if (re.test(text)) return { kind: 'person', corpusCategory: category }
  }
  return { kind: 'person' }
}

// Lowercased, diacritic-folded matching form of a name or text token (Æ -> ae, ö -> o,
// ’ dropped), so the apparatus spelling and the reading text spelling meet in one key.
export function foldEddaName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ÆÄ]/g, 'Ae')
    .replace(/[æä]/g, 'ae')
    .replace(/[Øø]/g, 'o')
    .replace(/[’']/g, '')
    .toLowerCase()
}

// Deduplicates apparatus entries into the final entity list: entries whose folded name
// is shared by SEVERAL different apparatus entries are kept but flagged ambiguous
// (excluded from text matching -- never guessed at), and each entity receives a stable
// key derived from its folded name.
function finishEntities(rawEntities) {
  const byFolded = new Map()
  for (const raw of rawEntities) {
    const folded = foldEddaName(raw.label)
    if (!folded) continue
    if (!byFolded.has(folded)) byFolded.set(folded, [])
    byFolded.get(folded).push(raw)
  }
  const entities = []
  for (const [folded, entries] of byFolded) {
    if (entries.length > 1) {
      // Same printed name, several distinct figures (the three Agnars): keep one
      // combined directory entry that says so honestly, but never attribute a text
      // occurrence to any single one of them.
      entities.push({
        key: folded.replace(/[^a-z0-9]+/g, '-'),
        label: entries[0].label,
        description: entries.map((entry) => entry.description).filter(Boolean).join('; also: '),
        source: entries[0].source,
        ambiguous: true,
        ...classifyEntity(entries[0].description),
      })
      continue
    }
    const entry = entries[0]
    entities.push({
      key: folded.replace(/[^a-z0-9]+/g, '-'),
      label: entry.label,
      description: entry.description,
      source: entry.source,
      ambiguous: false,
      ...classifyEntity(entry.description),
    })
  }
  return entities
}

const TOKEN_RE = /[\p{L}][\p{L}\-]*/gu

// Apparatus names indistinguishable from ordinary English words in running text (the
// dwarf "An", the river "Not"): a capitalized sentence-initial article or negation
// would false-attest them constantly, so -- like a shared name -- they are excluded
// from text matching entirely rather than guessed at. They stay in the parsed
// apparatus list; they simply carry no derived attestations.
const UNMATCHABLE_NAME_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'he', 'her', 'him', 'his', 'i', 'in', 'is', 'it', 'me', 'my', 'no', 'not', 'of', 'on', 'one', 'or', 'so', 'the', 'they', 'this', 'to', 'was', 'we', 'with', 'you'])

// Derives attestations by scanning every reading unit's text for unambiguous apparatus
// names: a word token matches an entity when its folded form equals the entity's
// folded name AND the token itself is capitalized in the text (so "bil" the word never
// counts as Bil the name). Possessive endings ("Odin's") are stripped before folding.
// Each unit receives its matching spans (offset ranges into the unit text) and each
// entity the ordered list of unit indexes it appears at; the caller turns those into
// canonical addresses.
function attachAttestations(books, entities) {
  const byFolded = new Map()
  for (const entity of entities) {
    entity.attestations = []
    if (entity.ambiguous) continue
    const folded = foldEddaName(entity.label)
    if (UNMATCHABLE_NAME_WORDS.has(folded)) continue
    byFolded.set(folded, entity)
  }

  for (const book of books) {
    for (const unit of book.units) {
      const spans = []
      const seenHere = new Set()
      for (const match of unit.text.matchAll(TOKEN_RE)) {
        const token = match[0].replace(/[’']s$/, '')
        if (!/^[A-ZÆÖÁÓ]/.test(token)) continue
        const entity = byFolded.get(foldEddaName(token))
        if (!entity) continue
        spans.push({ start: match.index, end: match.index + token.length, key: entity.key, label: entity.label })
        if (!seenHere.has(entity.key)) {
          seenHere.add(entity.key)
          entity.attestations.push({ book: book.slug, unit: unit.unit })
        }
      }
      if (spans.length > 0) unit.spans = spans
    }
  }
}

/**
 * Where the given names appear in a parsed edition's reading text, using exactly the
 * same matching contract as the apparatus attestations above (capitalized token,
 * folded-name equality, possessives stripped). Returns folded name -> ordered
 * [{ book, unit }] occurrences (absent names simply yield no key). Used by the atlas
 * layer to attest its curated real-world place names without re-inventing matching.
 */
export function attestNames(parsed, names) {
  const wanted = new Map()
  for (const name of names) {
    const folded = foldEddaName(name)
    if (folded && !wanted.has(folded)) wanted.set(folded, [])
  }
  for (const book of parsed.books) {
    for (const unit of book.units) {
      const seenHere = new Set()
      for (const match of unit.text.matchAll(TOKEN_RE)) {
        const token = match[0].replace(/[’']s$/, '')
        if (!/^[A-ZÆÖÁÓ]/.test(token)) continue
        const folded = foldEddaName(token)
        const hits = wanted.get(folded)
        if (!hits || seenHere.has(folded)) continue
        seenHere.add(folded)
        hits.push({ book: book.slug, unit: unit.unit })
      }
    }
  }
  return wanted
}

// ---------------------------------------------------------------------------------
// Structure counts (shared by the resource validator and tests)
// ---------------------------------------------------------------------------------

export function eddaStructure(parsed) {
  const books = parsed.books.map((book) => book.slug)
  let units = 0
  let notes = 0
  for (const book of parsed.books) {
    units += book.units.length
    for (const unit of book.units) notes += unit.footnotes?.length ?? 0
  }
  const attestedEntities = parsed.entities.filter((entity) => !entity.ambiguous && (entity.attestations?.length ?? 0) > 0).length
  return { books, units, notes, entities: parsed.entities.length, attestedEntities }
}

// ---------------------------------------------------------------------------------
// Norwegian Poetic Edda editions (heimskringla.no pinned MediaWiki API revisions:
// G. A. Gjessing 1899 Bokmål and Ivar Mortensson-Egnund 1928 Nynorsk)
// ---------------------------------------------------------------------------------

// Canonical Poetic Edda entity table keyed to Bellows's graph identities so Norwegian
// spans join straight to the Poetic Edda graph (poetic-edda:<kind>:<key>) via
// resolveEddaEntityId. Each entry lists unambiguous Norwegian (Bokmål 1899 + Nynorsk
// 1928) and Old Norse printed forms.
const BUILTIN_NORSE_EDDA_ENTITIES = [
  { key: 'othin', label: 'Othin', kind: 'person', corpusCategory: 'deity', forms: ['Oden', 'Odens', 'Odin', 'Odins', 'Óðinn', 'Óðins'] },
  { key: 'valfather', label: 'Valfather', kind: 'person', corpusCategory: 'deity', forms: ['Valfader', 'Valfar'] },
  { key: 'heerfather', label: 'Heerfather', kind: 'person', corpusCategory: 'deity', forms: ['Hærfader', 'Hærfar'] },
  { key: 'thor', label: 'Thor', kind: 'person', corpusCategory: 'deity', forms: ['Thor', 'Thors', 'Tor', 'Tors', 'Åsator', 'Aasathor', 'Þórr'] },
  { key: 'vingthor', label: 'Vingthor', kind: 'person', corpusCategory: 'deity', forms: ['Vingthor', 'Vingtor'] },
  { key: 'hlorrithi', label: 'Hlorrithi', kind: 'person', corpusCategory: 'deity', forms: ['Hlóride', 'Hloride', 'Loride', 'Lorride', 'Lorrides'] },
  { key: 'loki', label: 'Loki', kind: 'person', corpusCategory: 'deity', forms: ['Loke', 'Lokes', 'Loki', 'Lokis'] },
  { key: 'freyja', label: 'Freyja', kind: 'person', corpusCategory: 'deity', forms: ['Freyja', 'Freyjas', 'Frøya', 'Frøyas'] },
  { key: 'freyr', label: 'Freyr', kind: 'person', corpusCategory: 'deity', forms: ['Frey', 'Freys', 'Freyr', 'Frøy', 'Frøys'] },
  { key: 'frigg', label: 'Frigg', kind: 'person', corpusCategory: 'deity', forms: ['Frigg', 'Friggs'] },
  { key: 'baldr', label: 'Baldr', kind: 'person', corpusCategory: 'deity', forms: ['Balder', 'Balders', 'Baldr'] },
  { key: 'heimdall', label: 'Heimdall', kind: 'person', corpusCategory: 'deity', forms: ['Heimdal', 'Heimdals', 'Heimdall', 'Heimdalls'] },
  { key: 'tyr', label: 'Tyr', kind: 'person', corpusCategory: 'deity', forms: ['Tyr', 'Tyrs', 'Ty', 'Tys'] },
  { key: 'njorth', label: 'Njorth', kind: 'person', corpusCategory: 'deity', forms: ['Njord', 'Njords', 'Njørðr'] },
  { key: 'skathi', label: 'Skathi', kind: 'person', corpusCategory: 'deity', forms: ['Skade', 'Skades', 'Skadi'] },
  { key: 'sif', label: 'Sif', kind: 'person', corpusCategory: 'deity', forms: ['Siv', 'Sivs', 'Sif'] },
  { key: 'ithun', label: 'Ithun', kind: 'person', corpusCategory: 'deity', forms: ['Idunn', 'Idun', 'Iduns'] },
  { key: 'vithar', label: 'Vithar', kind: 'person', corpusCategory: 'deity', forms: ['Vidar', 'Vidars'] },
  { key: 'hoth', label: 'Hoth', kind: 'person', corpusCategory: 'deity', forms: ['Hød', 'Høds', 'Hod'] },
  { key: 'ull', label: 'Ull', kind: 'person', corpusCategory: 'deity', forms: ['Ull', 'Ulls', 'Ullr'] },
  { key: 'aegir', label: 'Ægir', kind: 'person', corpusCategory: 'giant', forms: ['Æge', 'Æges', 'Æger', 'Ægir'] },
  { key: 'hel', label: 'Hel', kind: 'person', corpusCategory: 'deity', forms: ['Hel', 'Hels'] },
  { key: 'gefjun', label: 'Gefjun', kind: 'person', corpusCategory: 'deity', forms: ['Gjevjon', 'Gevjon', 'Gefjon', 'Gefjun'] },
  { key: 'ymir', label: 'Ymir', kind: 'person', corpusCategory: 'giant', forms: ['Yme', 'Ymes', 'Ymir'] },
  { key: 'thrym', label: 'Thrym', kind: 'person', corpusCategory: 'giant', forms: ['Thrym', 'Thryms', 'Trym', 'Tryms'] },
  { key: 'hymir', label: 'Hymir', kind: 'person', corpusCategory: 'giant', forms: ['Hyme', 'Hymes', 'Hymir'] },
  { key: 'vafthruthnir', label: 'Vafthruthnir', kind: 'person', corpusCategory: 'giant', forms: ['Vavthrudne', 'Vavthrudnes', 'Vavtrudne', 'Vavtrudnes'] },
  { key: 'skirnir', label: 'Skirnir', kind: 'person', forms: ['Skirne', 'Skirnes', 'Skirner', 'Skirnir'] },
  { key: 'gerth', label: 'Gerth', kind: 'person', corpusCategory: 'giant', forms: ['Gerd', 'Gerds', 'Gjerd', 'Gjerds'] },
  { key: 'alvis', label: 'Alvis', kind: 'person', corpusCategory: 'dwarf', forms: ['Alvis', 'Allvis'] },
  { key: 'harbarth', label: 'Harbarth', kind: 'person', forms: ['Haarbard', 'Hårbard'] },
  { key: 'hyndla', label: 'Hyndla', kind: 'person', corpusCategory: 'giant', forms: ['Hyndla', 'Hyndle'] },
  { key: 'rig', label: 'Rig', kind: 'person', forms: ['Rig', 'Rigs'] },
  { key: 'svipdag', label: 'Svipdag', kind: 'person', forms: ['Svipdag', 'Svipdags'] },
  { key: 'groa', label: 'Groa', kind: 'person', forms: ['Groa', 'Groas'] },
  { key: 'mengloth', label: 'Mengloth', kind: 'person', forms: ['Menglad', 'Menglads', 'Menglød'] },
  { key: 'volund', label: 'Volund', kind: 'person', forms: ['Volund', 'Volunds', 'Valund', 'Valunds'] },
  { key: 'nithuth', label: 'Nithuth', kind: 'person', corpusCategory: 'ruler', forms: ['Nidud', 'Niduds'] },
  { key: 'bothvild', label: 'Bothvild', kind: 'person', forms: ['Bodvild', 'Bodvilds', 'Bødvild'] },
  { key: 'sigurth', label: 'Sigurth', kind: 'person', forms: ['Sigurd', 'Sigurds', 'Sigurd Fåvnesbane', 'Sigurd Faavnesbane', 'Sigurðr'] },
  { key: 'guthrun', label: 'Guthrun', kind: 'person', forms: ['Gudrun', 'Gudruns', 'Guðrún'] },
  { key: 'brynhild', label: 'Brynhild', kind: 'person', corpusCategory: 'valkyrie', forms: ['Brynhild', 'Brynhilds', 'Brynhildr'] },
  { key: 'fafnir', label: 'Fafnir', kind: 'person', corpusCategory: 'creature', forms: ['Faavne', 'Faavnes', 'Fåvne', 'Fåvnes', 'Fafne'] },
  { key: 'sigrdrifa', label: 'Sigrdrifa', kind: 'person', corpusCategory: 'valkyrie', forms: ['Sigrdriv', 'Sigrdriva', 'Sigerdrive'] },
  { key: 'gripir', label: 'Gripir', kind: 'person', forms: ['Gripe', 'Gripes'] },
  { key: 'grani', label: 'Grani', kind: 'person', corpusCategory: 'creature', forms: ['Grane', 'Granes'] },
  { key: 'sinfjotli', label: 'Sinfjotli', kind: 'person', forms: ['Sinfjotle', 'Sinfjotles', 'Sinfjøtle'] },
  { key: 'sigrun', label: 'Sigrun', kind: 'person', corpusCategory: 'valkyrie', forms: ['Sigrun', 'Sigruns'] },
  { key: 'buthli', label: 'Buthli', kind: 'person', corpusCategory: 'ruler', forms: ['Budle', 'Budles'] },
  { key: 'oddrun', label: 'Oddrun', kind: 'person', forms: ['Oddrun', 'Oddruns'] },
  { key: 'grimhild', label: 'Grimhild', kind: 'person', forms: ['Grimhild', 'Grimhilds'] },
  { key: 'gjukungs', label: 'Gjukungs', kind: 'group', forms: ['Gjukungane', 'Gjukungar', 'Gjukungene', 'Gjukunger'] },
  { key: 'niflungs', label: 'Niflungs', kind: 'group', forms: ['Nivlungane', 'Nivlungar', 'Nivlungene', 'Nivlunger', 'Nivlungernes'] },
  { key: 'volsung', label: 'Volsung', kind: 'person', forms: ['Volsung', 'Volsungs', 'Volsunger', 'Volsungane'] },
  { key: 'ylfings', label: 'Ylfings', kind: 'group', forms: ['Ylvingane', 'Ylvingene', 'Ylvinger'] },
  { key: 'hamther', label: 'Hamther', kind: 'person', forms: ['Hamde', 'Hamdes', 'Hamdir'] },
  { key: 'sorli', label: 'Sorli', kind: 'person', forms: ['Sorle', 'Sorles', 'Sørle'] },
  { key: 'svanhild', label: 'Svanhild', kind: 'person', forms: ['Svanhild', 'Svanhilds'] },
  { key: 'jormunrek', label: 'Jormunrek', kind: 'person', corpusCategory: 'ruler', forms: ['Jormunrek', 'Jormunrekk', 'Jørmunrek'] },
  { key: 'hunding', label: 'Hunding', kind: 'person', corpusCategory: 'ruler', forms: ['Hunding', 'Hundings'] },
  { key: 'hothbrodd', label: 'Hothbrodd', kind: 'person', forms: ['Hodbrodd', 'Hødbrodd', 'Hodbrod'] },
  { key: 'andvari', label: 'Andvari', kind: 'person', corpusCategory: 'dwarf', forms: ['Andvare', 'Andvares'] },
  { key: 'hreithmar', label: 'Hreithmar', kind: 'person', forms: ['Reidmar', 'Reitmar', 'Hreidmar'] },
  { key: 'ottar', label: 'Ottar', kind: 'person', forms: ['Ottar', 'Ottars'] },
  { key: 'hrungnir', label: 'Hrungnir', kind: 'person', corpusCategory: 'giant', forms: ['Rungne', 'Rungner', 'Hrungne', 'Hrungner'] },
  { key: 'thjazi', label: 'Thjazi', kind: 'person', corpusCategory: 'giant', forms: ['Tjasse', 'Tjatse', 'Thjasse'] },
  { key: 'surt', label: 'Surt', kind: 'person', corpusCategory: 'giant', forms: ['Surt', 'Surts'] },
  { key: 'fenrir', label: 'Fenrir', kind: 'person', corpusCategory: 'creature', forms: ['Fenre', 'Fenres', 'Fenrir', 'Fenresulven', 'Fenres-ulven', 'Fenrisulven'] },
  { key: 'sleipnir', label: 'Sleipnir', kind: 'person', corpusCategory: 'creature', forms: ['Sleipne', 'Sleipner', 'Sleipnir'] },
  { key: 'nithhogg', label: 'Nithhogg', kind: 'person', corpusCategory: 'creature', forms: ['Nidhogg', 'Nidhøgg', 'Nidhog'] },
  { key: 'garm', label: 'Garm', kind: 'person', corpusCategory: 'creature', forms: ['Garm', 'Garms'] },
  { key: 'ratatosk', label: 'Ratatosk', kind: 'person', corpusCategory: 'creature', forms: ['Ratatosk'] },
  { key: 'mimir', label: 'Mimir', kind: 'person', forms: ['Mime', 'Mimes', 'Mimer', 'Mimir'] },
  { key: 'urth', label: 'Urth', kind: 'person', forms: ['Urd', 'Urds'] },
  { key: 'suttung', label: 'Suttung', kind: 'person', corpusCategory: 'giant', forms: ['Suttung', 'Suttungs'] },
  { key: 'gunnloth', label: 'Gunnloth', kind: 'person', forms: ['Gunnlod', 'Gunnlød'] },
  { key: 'loddfafnir', label: 'Loddfafnir', kind: 'person', forms: ['Loddfaavne', 'Loddfåvne'] },
  { key: 'byggvir', label: 'Byggvir', kind: 'person', forms: ['Byggve', 'Byggver'] },
  { key: 'eldir', label: 'Eldir', kind: 'person', forms: ['Elde', 'Eldir'] },
  { key: 'beyla', label: 'Beyla', kind: 'person', forms: ['Bøyla', 'Bøyle'] },
  { key: 'hjalprek', label: 'Hjalprek', kind: 'person', corpusCategory: 'ruler', forms: ['Hjalprek', 'Hjalpreks'] },
  { key: 'hjordis', label: 'Hjordis', kind: 'person', forms: ['Hjordis', 'Hjørdis'] },
  { key: 'kostbera', label: 'Kostbera', kind: 'person', forms: ['Kostbera'] },
  { key: 'glaumvor', label: 'Glaumvor', kind: 'person', forms: ['Glaumvor', 'Glaumvør'] },
  { key: 'asgarth', label: 'Asgarth', kind: 'place', forms: ['Åsgard', 'Åsgards', 'Åsagarden', 'Aasgard', 'Asgard', 'Ásgarðr'] },
  { key: 'mithgarth', label: 'Mithgarth', kind: 'place', forms: ['Midgard', 'Midgards', 'Miðgarðr'] },
  { key: 'valhall', label: 'Valhall', kind: 'place', forms: ['Valhall', 'Valhalls', 'Valhal', 'Valhals', 'Valholl', 'Valhöll'] },
  { key: 'jotunheim', label: 'Jotunheim', kind: 'place', forms: ['Jotunheim', 'Jotunheimen', 'Jotunheims', 'Jötunheimr'] },
  { key: 'yggdrasil', label: 'Yggdrasil', kind: 'place', forms: ['Yggdrasil', 'Yggdrasils'] },
  { key: 'ithavoll', label: 'Ithavoll', kind: 'place', forms: ['Idavoll', 'Idavollen', 'Idavold', 'Idavolden'] },
  { key: 'gnitaheith', label: 'Gnitaheith', kind: 'place', forms: ['Gnitahei', 'Gnitaheia', 'Gnitaheide', 'Gnitaheden'] },
  { key: 'mjollnir', label: 'Mjollnir', kind: 'object', forms: ['Mjolne', 'Mjølne', 'Mjolner', 'Mjølner', 'Mjolnir'] },
  { key: 'gram', label: 'Gram', kind: 'object', forms: ['Gram'] },
]

// Common Norwegian words that might appear capitalized at sentence start and must never
// be mistaken for an Eddic proper name.
const NORSE_UNMATCHABLE_WORDS = new Set([
  'at', 'av', 'da', 'de', 'deg', 'dei', 'dem', 'den', 'der', 'det', 'di', 'din', 'du',
  'eg', 'ei', 'ein', 'eit', 'el', 'en', 'er', 'et', 'for', 'fra', 'før', 'han', 'har',
  'her', 'ho', 'hun', 'i', 'ikke', 'ikkje', 'inn', 'jeg', 'kan', 'kva', 'med', 'meg',
  'men', 'mig', 'min', 'mot', 'nar', 'nei', 'no', 'nu', 'og', 'ok', 'om', 'op', 'pa',
  'paa', 'sa', 'saa', 'seg', 'sig', 'sin', 'skal', 'so', 'som', 'til', 'um', 'ut',
  'var', 'ved', 'vel', 'vi', 'vil',
])

const MULTILINGUAL_PACK_PATH = fileURLToPath(new URL('../../reviewed-sources/norse-multilingual-names.json', import.meta.url))
let cachedMultilingualPack = undefined

function loadNorseMultilingualPack() {
  if (cachedMultilingualPack !== undefined) return cachedMultilingualPack
  try {
    if (!existsSync(MULTILINGUAL_PACK_PATH)) {
      cachedMultilingualPack = null
      return null
    }
    const parsed = JSON.parse(readFileSync(MULTILINGUAL_PACK_PATH, 'utf8'))
    cachedMultilingualPack = parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    cachedMultilingualPack = null
  }
  return cachedMultilingualPack
}

function localizedPackFormsFor(entry, language) {
  const pack = loadNorseMultilingualPack()
  if (!pack) return []
  const langKeys = language === 'nno' ? ['nno', 'nob', 'non'] : language === 'nob' ? ['nob', 'nno', 'non'] : [language]
  const lookupKeys = new Set([
    entry.key,
    foldEddaName(entry.label),
    `poetic-edda:${entry.kind}:${entry.key}`,
    `poetic-edda:${entry.key}`,
    ...entry.forms.map(foldEddaName),
  ])
  const extra = []
  const buckets = [pack.entities, pack.nodes, pack.byKey, pack.edda].filter((b) => b && typeof b === 'object')
  for (const bucket of buckets) {
    const records = Array.isArray(bucket) ? bucket : Object.entries(bucket).map(([id, value]) => ({ id, ...(value && typeof value === 'object' ? value : {}) }))
    for (const record of records) {
      const recordKeys = [
        record.id,
        record.key,
        record.canonicalKey,
        record.label ? foldEddaName(record.label) : null,
        record.en ? foldEddaName(record.en) : null,
      ].filter(Boolean)
      if (!recordKeys.some((candidate) => lookupKeys.has(candidate) || lookupKeys.has(String(candidate).split(':').pop()))) continue
      const formsBag = record.forms ?? record.languages ?? record
      for (const lang of langKeys) {
        const list = formsBag?.[lang]
        if (Array.isArray(list)) {
          for (const form of list) {
            if (typeof form === 'string' && form.trim().length >= 2) extra.push(form.trim())
          }
        }
      }
    }
  }
  return extra
}

/** Extracts raw wikitext from either a heimskringla.no MediaWiki API JSON envelope or plain wikitext. */
export function unwrapMediaWikiContent(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '')
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{') && !trimmed.startsWith('{|') && !trimmed.startsWith('{{')) {
    const payload = JSON.parse(trimmed)
    const page = payload?.query?.pages?.[0]
    const content = page?.revisions?.[0]?.slots?.main?.content ?? page?.revisions?.[0]?.content
    if (typeof content !== 'string') {
      throw new Error('MediaWiki API JSON does not contain revision wikitext content.')
    }
    return content
  }
  return text
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
}

function stripWikiFiles(text) {
  // Preserve the two Sigrdrífumál rune glyphs before stripping decorative image embeds.
  const withRunes = text
    .replace(/\[\[Bilde:Runer tiwaz\.png[^\]]*\]\]/gi, 'ᛏ')
    .replace(/\[\[Bilde:Runer naudiz\.png[^\]]*\]\]/gi, 'ᚾ')
  let result = ''
  let index = 0
  while (index < withRunes.length) {
    if (withRunes.startsWith('[[Fil:', index) || withRunes.startsWith('[[Bilde:', index) || withRunes.startsWith('[[File:', index)) {
      let depth = 2
      index += 2
      while (index < withRunes.length && depth > 0) {
        if (withRunes[index] === '[' && withRunes[index + 1] === '[') { depth += 2; index += 2 }
        else if (withRunes[index] === ']' && withRunes[index + 1] === ']') { depth -= 2; index += 2 }
        else index += 1
      }
      continue
    }
    result += withRunes[index]
    index += 1
  }
  return result
}

function stripWikiTables(text) {
  let out = text
  while (true) {
    const start = out.indexOf('{|')
    if (start === -1) break
    const end = out.indexOf('|}', start + 2)
    if (end === -1) break
    out = out.slice(0, start) + out.slice(end + 2)
  }
  return out
}

function cleanWikiInline(text) {
  return decodeHtmlEntities(text)
    .replace(/\[\[(?:Kategori|Category):[^\]]*\]\]/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[[^|\]]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/'{2,3}/g, '')
    .replace(/<\/?(?:big|small|span|font|b|i|u|sub|sup)[^>]*>/gi, '')
}

const NORSE_SPEAKER_RE = /^(?:(?:Då |Da )?(?:mælte |kvad |sagde |sa |svarede |svara |ropa |ropte )?[\p{Lu}][\p{L}’' \-]{0,36}(?: kvad| sagde| sa| svarede| svara| ropa| ropte| mælte)?\.?:?|\[?[\p{Lu}][\p{L}’' \-]{0,30}:\]?|(?:Han|Hun|Ho|Dei|De) (?:svarede|svara|kvad|sagde|sa|mælte)\.?)$/u
const WIKI_STANZA_NUM_ONLY_RE = /^\[?(\d{1,3})\s*[.:]{0,2}(?:\s*\([^)]{1,16}\))?[.:]{0,2}$/
const WIKI_STANZA_NUM_LEAD_RE = /^\[?(\d{1,3})\s*\.\s+(.+)$/
const WIKI_NOTES_SPLIT_RE = /(?:^|\n)(?:----\s*\n+)?(?:<br\s*\/?>\s*)?(?:'{2,3})?Noter[:.]?\s*(?:'{2,3})?\s*(?:<br\s*\/?>\s*|\n)([\s\S]*)$/i
const WIKI_INNSKOT_SPLIT_RE = /\n(?:'{2,3})?Innskot:?(?:'{2,3})?\s*\n+([\s\S]*)$/i

function isNorseSpeakerLine(line) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.length > 52) return false
  if (/[«»"“”!?]/.test(trimmed)) return false
  if (/\.$/.test(trimmed) && !/(?:kvad|svarede|svara|sagde|sa|mælte|ropa|ropte)\.$/.test(trimmed)) return false
  return NORSE_SPEAKER_RE.test(trimmed)
}

function parseSinglePoemWiki(rawContent, { stanzaOffset = 0 } = {}) {
  let text = unwrapMediaWikiContent(rawContent).replace(/\r\n/g, '\n')
  text = stripWikiTables(text)
  text = stripWikiFiles(text)

  const firstCenterEnd = text.search(/<\/center>/i)
  if (firstCenterEnd !== -1) text = text.slice(firstCenterEnd + '</center>'.length)
  text = text.replace(/<center>[\s\S]*?<\/center>/gi, '\n\n')
  text = text.replace(/\[\[(?:Kategori|Category):[^\]]*\]\]/gi, '')
  text = text.replace(/\{\{[^{}]*\}\}/g, '')

  let notesRaw = ''
  const notesMatch = text.match(WIKI_NOTES_SPLIT_RE)
  if (notesMatch) {
    notesRaw = notesMatch[1]
    text = text.slice(0, notesMatch.index)
  }

  // Editorial appendix placed after the final stanza (e.g. Mortensson-Egnund's Innskot at
  // the end of Hårbardsljod): kept verbatim as closing prose so unit ordering stays monotonic.
  let appendixRaw = ''
  const appendixMatch = text.match(WIKI_INNSKOT_SPLIT_RE)
  if (appendixMatch) {
    appendixRaw = appendixMatch[1]
    text = text.slice(0, appendixMatch.index)
  }

  const segments = []
  if (/<blockquote>/i.test(text)) {
    let pos = 0
    const bqRe = /<blockquote>([\s\S]*?)<\/blockquote>/gi
    let match
    while ((match = bqRe.exec(text)) !== null) {
      const before = text.slice(pos, match.index).trim()
      if (before) segments.push({ kind: 'prose', raw: before })
      segments.push({ kind: 'verse', raw: match[1] })
      pos = match.index + match[0].length
    }
    const after = text.slice(pos).trim()
    if (after) segments.push({ kind: 'prose', raw: after })
  } else if (/^:+/m.test(text)) {
    const lines = text.split('\n')
    let currentKind = null
    let buffer = []
    const flush = () => {
      const joined = buffer.join('\n').trim()
      if (joined) segments.push({ kind: currentKind, raw: joined })
      buffer = []
    }
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed === '') {
        if (currentKind) buffer.push('')
        continue
      }
      const isColon = /^:+/.test(trimmed)
      const lineKind = isColon ? 'verse' : 'prose'
      if (currentKind && currentKind !== lineKind) flush()
      currentKind = lineKind
      buffer.push(isColon ? trimmed.replace(/^:+\s*/, '') : trimmed)
    }
    flush()
  } else if (text.trim()) {
    segments.push({ kind: 'prose', raw: text.trim() })
  }

  const units = []
  let lastStanza = stanzaOffset
  let pendingSpeaker = null

  const pushProse = (proseText) => {
    const cleaned = proseText.replace(/\s+/g, ' ').trim()
    if (!cleaned) return
    if (isNorseSpeakerLine(cleaned)) {
      pendingSpeaker = pendingSpeaker ? `${pendingSpeaker}\n${cleaned}` : cleaned
      return
    }
    const withSp = pendingSpeaker ? `${pendingSpeaker}\n${cleaned}` : cleaned
    pendingSpeaker = null
    const previous = units[units.length - 1]
    if (previous && previous.kind === 'prose' && previous.n === lastStanza) {
      previous.text = `${previous.text} ${withSp}`.trim()
    } else {
      units.push({ unit: `p${lastStanza}`, kind: 'prose', n: lastStanza, text: withSp })
    }
  }

  for (const seg of segments) {
    if (seg.kind === 'prose') {
      const paragraphs = cleanWikiInline(seg.raw)
        .replace(/<br\s*\/?>/gi, '\n')
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
      for (const paragraph of paragraphs) {
        if (/^[-–—*.\s]{3,}$/.test(paragraph)) continue
        pushProse(paragraph)
      }
      continue
    }

    const rawLines = cleanWikiInline(
      seg.raw
        .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, '\n\n')
        .replace(/<br\s*\/?>/gi, '\n'),
    ).split('\n')

    let currentStanzaNum = null
    let currentLines = []
    let preNumberedBlocks = []

    const flushStanza = () => {
      const cleanedLines = currentLines
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter((line) => line && !/^[-–—*.\s]{3,}$/.test(line))
      currentLines = []
      if (cleanedLines.length === 0) return
      if (currentStanzaNum !== null) {
        const n = currentStanzaNum + stanzaOffset
        const body = pendingSpeaker ? `${pendingSpeaker}\n${cleanedLines.join('\n')}` : cleanedLines.join('\n')
        pendingSpeaker = null
        units.push({ unit: `${n}`, kind: 'stanza', n, text: body })
        lastStanza = n
        currentStanzaNum = null
      } else {
        const body = pendingSpeaker ? `${pendingSpeaker}\n${cleanedLines.join('\n')}` : cleanedLines.join('\n')
        pendingSpeaker = null
        preNumberedBlocks.push(body)
      }
    }

    const flushPreNumbered = () => {
      if (preNumberedBlocks.length === 0) return
      const combined = preNumberedBlocks.join('\n\n')
      preNumberedBlocks = []
      const previous = units[units.length - 1]
      if (previous && previous.kind === 'prose' && previous.n === lastStanza) {
        previous.text = `${previous.text}\n\n${combined}`.trim()
      } else {
        units.push({ unit: `p${lastStanza}`, kind: 'prose', n: lastStanza, text: combined })
      }
    }

    for (const rawLine of rawLines) {
      const line = rawLine.replace(/\s+/g, ' ').trim()
      if (!line) {
        if (currentStanzaNum === null && currentLines.length > 0) flushStanza()
        continue
      }
      if (/^[-–—*.\s]{3,}$/.test(line)) continue

      const numOnly = line.match(WIKI_STANZA_NUM_ONLY_RE)
      if (numOnly && Number(numOnly[1]) >= 1 && Number(numOnly[1]) <= 200) {
        flushStanza()
        flushPreNumbered()
        currentStanzaNum = Number(numOnly[1])
        continue
      }
      const numLead = line.match(WIKI_STANZA_NUM_LEAD_RE)
      if (numLead && Number(numLead[1]) >= 1 && Number(numLead[1]) <= 200) {
        flushStanza()
        flushPreNumbered()
        currentStanzaNum = Number(numLead[1])
        currentLines.push(numLead[2])
        continue
      }
      if (currentStanzaNum === null && isNorseSpeakerLine(line)) {
        pendingSpeaker = pendingSpeaker ? `${pendingSpeaker}\n${line}` : line
        continue
      }
      currentLines.push(line)
    }
    flushStanza()
    flushPreNumbered()
  }

  // Move any speaker attribution that stood right before the next stanza number inside
  // the same blockquote onto the stanza it introduces.
  for (let index = 0; index + 1 < units.length; index += 1) {
    const unit = units[index]
    if (unit.kind !== 'stanza') continue
    const lines = unit.text.split('\n')
    if (lines.length >= 2 && isNorseSpeakerLine(lines[lines.length - 1])) {
      const speaker = lines.pop()
      unit.text = lines.join('\n')
      units[index + 1].text = `${speaker}\n${units[index + 1].text}`
    }
  }

  // Repair a single-digit publisher numbering typo where stanza N is printed twice in a row
  // while N-1 was skipped (e.g. Mortensson-Egnund H.H. II prints "38 ... 40 ... 40 ... 41"):
  // restoring the first duplicate to N-1 keeps every unit address strictly unique and aligns
  // stanza 39 with Bellows and Gjessing.
  for (let index = 0; index < units.length; index += 1) {
    if (units[index].kind !== 'stanza') continue
    const n = units[index].n
    const prevStanza = units.slice(0, index).filter((u) => u.kind === 'stanza').at(-1)
    const nextStanza = units.slice(index + 1).find((u) => u.kind === 'stanza')
    if (nextStanza && nextStanza.n === n && (!prevStanza || prevStanza.n < n - 1)) {
      const fixed = n - 1
      units[index].n = fixed
      units[index].unit = `${fixed}`
      for (let j = index + 1; j < units.length && units[j].kind === 'prose'; j += 1) {
        if (units[j].n === n) {
          units[j].n = fixed
          units[j].unit = `p${fixed}`
        }
      }
    }
  }

  if (appendixRaw.trim()) {
    const appendixLines = cleanWikiInline(
      appendixRaw
        .replace(/<\/?blockquote>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n'),
    )
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    if (appendixLines.length > 0) {
      const appendixText = `Innskot:\n${appendixLines.join('\n')}`
      const previous = units[units.length - 1]
      if (previous && previous.kind === 'prose' && previous.n === lastStanza) {
        previous.text = `${previous.text}\n\n${appendixText}`
      } else {
        units.push({ unit: `p${lastStanza}`, kind: 'prose', n: lastStanza, text: appendixText })
      }
    }
  }

  if (notesRaw.trim()) {
    const noteLines = cleanWikiInline(notesRaw.replace(/<br\s*\/?>/gi, '\n'))
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    const stanzaAt = (n) => units.find((u) => u.kind === 'stanza' && u.n === n + stanzaOffset)
      ?? units.filter((u) => u.kind === 'stanza' && u.n <= n + stanzaOffset).at(-1)
      ?? units[0]
    for (const noteLine of noteLines) {
      const match = noteLine.match(/^\(?(\d{1,3})(?:[,–\-]\s*\d{1,3})*\)?\s*:\s*(.+)$/)
      const target = match ? stanzaAt(Number(match[1])) : units[0]
      if (target) target.footnotes = [...(target.footnotes ?? []), noteLine]
    }
  }

  return units
}

function attachMultilingualEddaAttestations(books, language) {
  const entities = BUILTIN_NORSE_EDDA_ENTITIES.map((entry) => ({
    key: entry.key,
    label: entry.label,
    kind: entry.kind,
    ...(entry.corpusCategory ? { corpusCategory: entry.corpusCategory } : {}),
    description: '',
    source: 'Norse multilingual Edda entity map',
    ambiguous: false,
    attestations: [],
  }))

  // Build form -> entity map, rejecting any form claimed by two distinct entities.
  const ownersByForm = new Map()
  for (let index = 0; index < BUILTIN_NORSE_EDDA_ENTITIES.length; index += 1) {
    const spec = BUILTIN_NORSE_EDDA_ENTITIES[index]
    const entity = entities[index]
    const allForms = [...spec.forms, ...localizedPackFormsFor(spec, language)]
    for (const rawForm of allForms) {
      const trimmed = String(rawForm ?? '').trim()
      if (trimmed.length < 2) continue
      const folded = foldEddaName(trimmed)
      if (!folded || NORSE_UNMATCHABLE_WORDS.has(folded) || UNMATCHABLE_NAME_WORDS.has(folded)) continue
      let owners = ownersByForm.get(folded)
      if (!owners) { owners = new Set(); ownersByForm.set(folded, owners) }
      owners.add(entity)
    }
  }

  const singleWordByFolded = new Map()
  const multiWordPatterns = []
  for (const [folded, owners] of ownersByForm) {
    if (owners.size !== 1) continue
    const [entity] = owners
    if (folded.includes(' ')) {
      multiWordPatterns.push({ folded, entity })
    } else {
      singleWordByFolded.set(folded, entity)
    }
  }
  multiWordPatterns.sort((left, right) => right.folded.length - left.folded.length)

  const NORSE_WORD_RE = /[\p{L}][\p{L}\-’']*/gu

  for (const book of books) {
    for (const unit of book.units) {
      const spans = []
      const occupied = []
      const seenHere = new Set()
      const overlaps = (start, end) => occupied.some((span) => start < span.end && end > span.start)

      // 1. Multi-word epithet forms (e.g. "Sigurd Fåvnesbane") first.
      for (const { folded, entity } of multiWordPatterns) {
        const words = folded.split(/\s+/)
        const regex = new RegExp(`(?<![\\p{L}\\p{N}])([\\p{Lu}][\\p{L}\\-’']*(?:\\s+[\\p{L}\\-’']*){${words.length - 1}})(?![\\p{L}\\p{N}])`, 'gu')
        for (const match of unit.text.matchAll(regex)) {
          const candidate = match[1].replace(/[’']s$/, '')
          if (foldEddaName(candidate) !== folded) continue
          const start = match.index
          const end = start + candidate.length
          if (overlaps(start, end)) continue
          occupied.push({ start, end })
          spans.push({ start, end, key: entity.key, label: entity.label })
          if (!seenHere.has(entity.key)) {
            seenHere.add(entity.key)
            entity.attestations.push({ book: book.slug, unit: unit.unit })
          }
        }
      }

      // 2. Single-word capitalized forms (longest match via exact word token).
      for (const match of unit.text.matchAll(NORSE_WORD_RE)) {
        const token = match[0].replace(/[’']s$/, '')
        if (!/^[\p{Lu}]/u.test(token)) continue
        const entity = singleWordByFolded.get(foldEddaName(token))
        if (!entity) continue
        const start = match.index
        const end = start + token.length
        if (overlaps(start, end)) continue
        occupied.push({ start, end })
        spans.push({ start, end, key: entity.key, label: entity.label })
        if (!seenHere.has(entity.key)) {
          seenHere.add(entity.key)
          entity.attestations.push({ book: book.slug, unit: unit.unit })
        }
      }

      if (spans.length > 0) {
        spans.sort((left, right) => left.start - right.start)
        unit.spans = spans
      }
    }
  }

  return entities
}

/**
 * Parses a pinned Norwegian Poetic Edda edition (G. A. Gjessing 1899 Bokmål or
 * Ivar Mortensson-Egnund 1928 Nynorsk) from its per-poem heimskringla.no MediaWiki API
 * JSON assets into the exact same `{ edition, language, books, entities }` shape as
 * `parsePoeticEdda`, aligned onto the canonical Eddic poem slugs and stanza/prose tokens.
 *
 * @param {Array<{ assetId: string, bytes: Buffer|string }>|Map<string, Buffer|string>|Record<string, Buffer|string>} assetInput
 * @param {{ editionId: string, language: string, bookSpecs: Array<{ slug: string, title: string, subtitle?: string, assetIds: string[], stanzaOffsets?: number[] }> }} options
 */
export function parsePoeticEddaWiki(assetInput, { editionId, language, bookSpecs }) {
  const byAssetId = new Map()
  if (assetInput instanceof Map) {
    for (const [id, bytes] of assetInput) byAssetId.set(id, bytes)
  } else if (Array.isArray(assetInput)) {
    for (const entry of assetInput) byAssetId.set(entry.assetId, entry.bytes)
  } else if (assetInput && typeof assetInput === 'object') {
    for (const [id, bytes] of Object.entries(assetInput)) byAssetId.set(id, bytes)
  }

  const books = []
  for (const spec of bookSpecs) {
    const combinedUnits = []
    for (let index = 0; index < spec.assetIds.length; index += 1) {
      const assetId = spec.assetIds[index]
      const raw = byAssetId.get(assetId)
      if (raw === undefined) throw new Error(`Missing Poetic Edda asset ${assetId} for ${spec.slug}.`)
      const stanzaOffset = spec.stanzaOffsets?.[index] ?? 0
      const parsedUnits = parseSinglePoemWiki(raw, { stanzaOffset })
      if (parsedUnits.length === 0) throw new Error(`${spec.slug} (${assetId}) parsed to no reading units.`)
      appendAll(combinedUnits, parsedUnits)
    }
    books.push({
      slug: spec.slug,
      title: spec.title,
      ...(spec.subtitle ? { subtitle: spec.subtitle } : {}),
      units: combinedUnits,
    })
  }

  const entities = attachMultilingualEddaAttestations(books, language)
  return { edition: editionId, editionId, language, books, entities }
}
