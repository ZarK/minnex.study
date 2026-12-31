// Parser for pinned MediaWiki raw-revision pages from heimskringla.no (and compatible MediaWiki
// wikis). Accepts either MediaWiki API JSON payloads (action=query&revids=...&prop=revisions&
// rvprop=content&rvslots=main&format=json&formatversion=2) or raw wikitext strings, and produces
// the shared chaptered-prose reading model (`edition`, `books`, `dividers`).
//
// Supports:
//   - Single-page sagas divided by MediaWiki headings (`wiki-headings`, optionally with standalone
//     bold rubrics as subheadings), numbered chapter openers (`numbered`), or continuous prose
//     (`single`, with optional trailing sections such as endnote commentary).
//   - Multi-page saga cycles (such as Heimskringla's 17–18 pages) mapped onto canonical part slugs
//     so parallel editions in Norwegian (Bokmål / Nynorsk), Old Norse, and English align 1-to-1 on
//     shared division paths (e.g. `harald-harfager/c18`).

import { appendAll } from '../array-safe.mjs'
import { divisionsFromTree, treeFromHeadings } from './division-detection.mjs'
import { decodeEntities } from './text-decoding.mjs'

// Silent MediaWiki namespaces dropped completely (balanced-bracket aware so nested links inside
// image captions do not leak). Note: `Medium:` is intentionally NOT silent because heimskringla.no
// uses `[[Medium:Orknøerne (kart).jpg|Orknøerne]]` as an inline prose link.
const SILENT_LINK_NAMESPACES = new Set(['bilde', 'fil', 'file', 'image', 'kategori', 'category'])

// Trailing automatic footnote section headings placed directly above `<references/>`.
const NOTES_HEADING_RE = /^(?:={2,6}\s*)?(?:''')?\s*(?:Noter|Notar|Note|Fotnoter|Fotnotar|Fodnoter):?\s*(?:''')?(?:\s*={2,6})?\s*$/iu

const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
function parseRomanNumeral(roman) {
  if (!/^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/iu.test(roman) || roman.length === 0) return null
  let total = 0
  let previous = 0
  for (let index = roman.length - 1; index >= 0; index -= 1) {
    const value = ROMAN_VALUES[roman[index].toUpperCase()]
    if (!value) return null
    total += value < previous ? -value : value
    previous = value
  }
  return total > 0 ? total : null
}

// Standalone numbered chapter headings:
//   - `<center>'''18. Orrosta í Hafrsfirði.'''</center>`
//   - `<center>'''K. 1.'''</center>` / `::<center>'''K. 5.'''</center>`
//   - `<center>'''K. 19.Kvánfang Hákonar jarls.'''</center>`
//   - `<center>'''K. 10.'''Orrosta in fjórða í Suðrvík.'''</center>`
//   - `<center>'''4 Frá Steigarþóri.'''</center>`
//   - `'''K. 1. Hér segir frá landa-skipan'''` / `'''K. 50.'''`
//   - `'''1.'''</center>` / `'''1. Uphaf Magnús blinda.'''</center>`
//   - `<center>'''I.'''</center>` .. `<center>'''XIII.'''</center>` (when `romanChapters: true`)
const STANDALONE_BOLD_CHAPTER_RE = /^(?::*\s*)?(?:<center>\s*)?(?:<big>\s*)?'''\s*(?:(?:K|Kap|Kapittel)\.?\s*)?(\d{1,3})(?:\.(?:\s*''')?|\s+)(.*?)'''\s*(?:<\/big>\s*)?(?:<\/center>)?\s*$/iu
const STANDALONE_BARE_BOLD_NUMBER_RE = /^(?::*\s*)?(?:<center>\s*)?(?:<big>\s*)?'''\s*(?:(?:K|Kap|Kapittel)\.?\s*)?(\d{1,3})\.?'''\.?\s*(?:<\/big>\s*)?(?:<\/center>)?\s*$/iu
const STANDALONE_BOLD_ROMAN_CHAPTER_RE = /^(?::*\s*)?(?:<center>\s*)?(?:<big>\s*)?'''\s*(?:(?:K|Kap|Kapittel)\.?\s*)?([IVXLCDM]{1,8})\.?'''\.?\s*(?:<\/big>\s*)?(?:<\/center>)?\s*$/iu
// Unbolded Finnur Jónsson chapter line (e.g. `K 37. Frá Úlfi Óspakssyni.`).
const STANDALONE_K_CHAPTER_RE = /^(?:<center>\s*)?K\.?\s+(\d{1,3})\.\s+(.+?)\s*(?:<\/center>)?\s*$/u
// MediaWiki heading with chapter number (e.g. `==== 1. NOREG FUNNE. ====`).
const WIKI_NUMBERED_HEADING_RE = /^(={2,6})\s*(?:(?:K|Kap|Kapittel)\.?\s*)?(\d{1,3})\.\s*(.*?)\s*\1\s*$/iu
// Inline bold chapter opener at the start of a paragraph (Storm / Schjøtt / FJ):
//   - `'''1.''' Harald tog kongedømme...`
//   - `'''9'''. Kong Magnus kom...`
//   - `'''K. 1.''' Eptir fall Magnús konungs...`
const INLINE_NUMBERED_CHAPTER_RE = /^'''\s*(?:(?:K|Kap|Kapittel)\.?\s*)?(\d{1,3})\.?'''\.?\s+([\s\S]+)$/iu

// Sentinel characters for lifted footnotes and verse blocks (never present in source prose).
const NOTE_OPEN = '\u0001'
const NOTE_CLOSE = '\u0002'
const VERSE_MARK = '\u0003'
const NOTE_REF_RE = /\u0001(\d+)\u0002/gu

/**
 * Unwrap raw MediaWiki wikitext from either a MediaWiki API JSON response (`action=query&
 * revids=...&prop=revisions&rvprop=content&rvslots=main&format=json`) or a plain wikitext string.
 */
export function extractMediaWikiWikitext(raw, source = 'heimskringla.no page') {
  if (typeof raw !== 'string') throw new Error(`${source} content must be a UTF-8 string.`)
  const trimmed = raw.replace(/^\uFEFF/u, '').trimStart()
  if (!trimmed.startsWith('{')) return raw.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  let payload
  try {
    payload = JSON.parse(trimmed)
  } catch (error) {
    throw new Error(`${source} is not valid MediaWiki API JSON: ${error.message}`)
  }
  const rawPages = payload?.query?.pages
  const pages = Array.isArray(rawPages) ? rawPages : rawPages && typeof rawPages === 'object' ? Object.values(rawPages) : []
  const page = pages.find((candidate) => candidate && !candidate.missing)
  const revision = page?.revisions?.[0]
  const content = revision?.slots?.main?.content ?? revision?.slots?.main?.['*'] ?? revision?.content ?? revision?.['*']
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new Error(`${source} MediaWiki payload contains no revision content.`)
  }
  return content.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
}

/**
 * Remove silent MediaWiki links (`[[Bilde:...]]`, `[[Fil:...]]`, `[[File:...]]`, `[[Image:...]]`,
 * `[[Kategori:...]]`, `[[Category:...]]`) using balanced bracket scanning so nested links inside
 * captions never truncate surrounding text.
 */
export function stripBalancedSilentLinks(wikitext) {
  let result = ''
  let index = 0
  while (index < wikitext.length) {
    if (wikitext.startsWith('[[', index)) {
      const prefix = wikitext.slice(index + 2).match(/^\s*:?\s*([^\]|:\n]+)\s*:/u)
      if (prefix && SILENT_LINK_NAMESPACES.has(prefix[1].trim().toLowerCase())) {
        let depth = 0
        let cursor = index
        while (cursor < wikitext.length) {
          if (wikitext.startsWith('[[', cursor)) {
            depth += 1
            cursor += 2
          } else if (wikitext.startsWith(']]', cursor)) {
            depth -= 1
            cursor += 2
            if (depth === 0) break
          } else {
            cursor += 1
          }
        }
        index = cursor
        continue
      }
    }
    result += wikitext[index]
    index += 1
  }
  return result
}

/**
 * Remove `heimskringla.no` navigation tables (`{| class="toccolours" ... |}` language switchers
 * and cross-reference banners) while preserving any non-navbox table rows as readable text.
 */
export function stripNavboxTables(wikitext) {
  let result = ''
  let index = 0
  while (index < wikitext.length) {
    const atLineStart = index === 0 || wikitext[index - 1] === '\n'
    if (atLineStart && wikitext.startsWith('{|', index)) {
      let depth = 0
      let cursor = index
      while (cursor < wikitext.length) {
        const lineStart = cursor === 0 || wikitext[cursor - 1] === '\n'
        if (lineStart && wikitext.startsWith('{|', cursor)) {
          depth += 1
          cursor += 2
        } else if (lineStart && wikitext.startsWith('|}', cursor)) {
          depth -= 1
          cursor += 2
          while (cursor < wikitext.length && wikitext[cursor] !== '\n') cursor += 1
          if (depth === 0) break
        } else {
          cursor += 1
        }
      }
      const table = wikitext.slice(index, cursor)
      if (/toccolours|Velg språk|Se desuden/iu.test(table)) {
        result += '\n'
      } else {
        const rows = table
          .replace(/^\{\|[^\n]*$|^\|\}\s*$|^\|-[^\n]*$|^\|\+[^\n]*$/gmu, '\n\n')
          .replace(/^[|!][^\n]*$/gmu, (row) => row.replace(/\s*(?:\|\||!!)\s*/gu, ' · ').replace(/^[|!]\s*(?:[^|\n[\]]*?\|(?!\|))?/u, ''))
        result += `\n\n${rows}\n\n`
      }
      index = cursor
      continue
    }
    result += wikitext[index]
    index += 1
  }
  return result
}

/**
 * Strip HTML comments, `__TOC__`-style magic words, TOC wrappers, and MediaWiki templates
 * (`{{...}}` / `{{{...}}}`), innermost first.
 */
export function stripWikiTemplates(wikitext) {
  let text = wikitext
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<div\b[^>]*class\s*=\s*["']?(?:toclimit-|toccolours\b)[^>]*>[\s\S]*?<\/div>/giu, '')
    .replace(/__[A-Z]+__/gu, '')
  for (;;) {
    const next = text.replace(/\{\{\{[^{}]*\}\}\}/gu, '').replace(/\{\{[^{}]*\}\}/gu, '')
    if (next === text) return next
    text = next
  }
}

/**
 * Convert inline MediaWiki markup (`[[Target|Label]]`, `[[Word]]`, `[https://... Label]`,
 * `'''`/`''`, inline HTML tags, and legacy Old1NordicTimes `Q` -> `Ǫ`) to clean NFC plain text.
 * Preserves `\u0001N\u0002` footnote sentinels so callers can attach notes after cleaning.
 */
export function cleanInlineWikitext(markup, { preserveLineBreaks = false } = {}) {
  let text = markup
    // Legacy Old1NordicTimes font encodes capital Ǫ (o-ogonek) in the ASCII `Q` slot.
    .replace(/<font\b[^>]*Old1NordicTimes[^>]*>Q<\/font>/giu, 'Ǫ')
    .replace(/<nowiki\s*\/>/giu, '')
    .replace(/'''''|'''|''/gu, '')
    .replace(/<br\b[^>]*\/?\s*>/giu, preserveLineBreaks ? '\n' : ' ')
    .replace(/<\/?(?:span|div|p|big|small|u|i|b|s|sup|sub|font|center|tt|em|strong|abbr|code|section|includeonly|onlyinclude|blockquote|poem|ol|ul|li)\b[^>]*>/giu, '')
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/gu, (_whole, target, label) => {
      if (label !== undefined) return label.split('|').at(-1)
      return target.replace(/^:/u, '').replace(/#.*$/u, '')
    })
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/gu, '$1')
  text = decodeEntities(text.replace(/&amp;(#(?:\d+|x[\da-f]+);)/giu, '&$1')).replace(/\u00A0/gu, ' ')
  if (preserveLineBreaks) {
    return text
      .split('\n')
      .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .normalize('NFC')
  }
  return text.replace(/\s+/gu, ' ').trim().normalize('NFC')
}

/**
 * Lift `<ref>...</ref>` footnotes into a numbered array and leave sentinel marks in running text.
 * Optionally strips Flateyjarbók manuscript edition page-break markers (`|<ref>111</ref>`).
 * Drops modern wiki-editor bracketed asides signed with `[[Bruker:...]]` inside footnotes.
 */
export function liftHeimskringlaFootnotes(wikitext, { stripPipePageMarkers = false } = {}) {
  let working = wikitext
  if (stripPipePageMarkers) {
    working = working
      .replace(/[ \t]*\|<ref\b[^>]*>\s*\d+[abrv]?\s*<\/ref>[ \t]*(?=[.,;:!?)»”])/giu, '')
      .replace(/(^|\n)[ \t]*\|<ref\b[^>]*>\s*\d+[abrv]?\s*<\/ref>[ \t]*/giu, '$1')
      .replace(/[ \t]*\|<ref\b[^>]*>\s*\d+[abrv]?\s*<\/ref>[ \t]*/giu, ' ')
  }
  const notes = []
  const byName = new Map()
  const text = working
    .replace(/<ref\b([^>/]*)>([\s\S]*?)<\/ref>/giu, (_whole, attributes, body) => {
      // Remove modern wiki-transcriber parenthetical asides (`[... ([[Bruker:...|...]])]`) while
      // preserving the original public-domain translator's footnote verbatim.
      const withoutEditorAsides = body
        .replace(/\s*\[[^[\]]*\[\[Bruker:[^\]]*\]\][^[\]]*\]/giu, '')
        .replace(/\s*\(\[\[Bruker:[^\]]*\]\]\)/giu, '')
        .replace(/^[ \t]*:+[ \t]*/gmu, '')
      const cleaned = cleanInlineWikitext(withoutEditorAsides)
      if (!cleaned) return ''
      const follow = attributes.match(/\bfollow\s*=\s*["']?([^\s"']+)/iu)?.[1]
      if (follow && byName.has(follow)) {
        notes[byName.get(follow)] += ` ${cleaned}`
        return ''
      }
      const name = attributes.match(/\bname\s*=\s*["']?([^\s"']+)/iu)?.[1]
      if (name) byName.set(name, notes.length)
      notes.push(cleaned)
      return `${NOTE_OPEN}${notes.length - 1}${NOTE_CLOSE}`
    })
    .replace(/<ref\b[^>]*\/>/giu, '')
    .replace(/<references\s*\/?>|<references>[\s\S]*?<\/references>/giu, '')
  return { text, notes }
}

function stripLeadingBanner(wikitext) {
  return wikitext.replace(/^\s*<center>[\s\S]*?<\/center>\s*/iu, '')
}

function extractFootnotesFromText(text, notes) {
  const footnotes = []
  for (const match of text.matchAll(NOTE_REF_RE)) {
    const note = notes[Number(match[1])]
    if (note) footnotes.push(note)
  }
  const cleaned = text
    .replace(/[ \t]*\u0001\d+\u0002(?=[.,;:!?)»”])/gu, '')
    .replace(/\u0001\d+\u0002/gu, '')
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n[ \t]+/gu, '\n')
    .trim()
  return { text: cleaned, footnotes }
}

function expandHtmlLists(wikitext) {
  return wikitext
    .replace(/<ol\b([^>]*)>([\s\S]*?)<\/ol>/giu, (_whole, attributes, inner) => {
      let itemNumber = Number(attributes.match(/\bstart\s*=\s*["']?(\d+)/iu)?.[1] ?? 1)
      const items = [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/giu)]
        .map((match) => `${itemNumber++}. ${match[1].trim()}`)
        .filter(Boolean)
      return items.length > 0 ? `\n\n${items.join('\n\n')}\n\n` : '\n\n'
    })
    .replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/giu, (_whole, inner) => {
      const items = [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/giu)]
        .map((match) => match[1].trim())
        .filter(Boolean)
      return items.length > 0 ? `\n\n${items.join('\n\n')}\n\n` : '\n\n'
    })
}

function preprocessWikitext(raw, { source = 'heimskringla.no', stripPipePageMarkers = false } = {}) {
  const wikitext = extractMediaWikiWikitext(raw, source)
  const noTables = stripNavboxTables(wikitext)
  const noSilent = stripBalancedSilentLinks(noTables)
  const noTemplates = stripWikiTemplates(noSilent)
  const { text: lifted, notes } = liftHeimskringlaFootnotes(noTemplates, { stripPipePageMarkers })
  // Clean empty `<center></center>` left behind by removed illustrations, drop modern
  // wiki-transcriber notes signed `([[Bruker:...]])`, and expand HTML `<ol>`/`<ul>` endnote lists.
  const text = expandHtmlLists(
    lifted
      .replace(/<center>\s*<\/center>/giu, '')
      .replace(/^[ \t]*[^\n]*\(\s*\[\[Bruker:[^\]]*\]\]\s*\)[ \t]*$/gmu, ''),
  )
  return { text, notes }
}

// Protect `<poem>...</poem>` and `<blockquote>...</blockquote>` verse stanzas before line splitting.
function markVerseTags(text) {
  const formatStanzas = (inner) => {
    const normalized = inner.replace(/<br\b[^>]*\/?\s*>[ \t]*\n?/giu, '\n')
    const stanzas = normalized
      .split(/\n[ \t]*\n+/u)
      .map((stanza) => stanza.split('\n').map((line) => line.replace(/^:+/u, '').trim()).filter(Boolean).join('\n'))
      .filter(Boolean)
    if (stanzas.length === 0) return '\n\n'
    return `\n\n${stanzas.map((stanza) => `${VERSE_MARK}${stanza.replace(/\n/gu, `\n${VERSE_MARK}`)}`).join('\n\n')}\n\n`
  }
  return text
    .replace(/<poem\b[^>]*>([\s\S]*?)<\/poem>/giu, (_whole, inner) => formatStanzas(inner))
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/giu, (_whole, inner) => formatStanzas(inner))
}

function matchNumberedChapterLine(line, { romanChapters = false } = {}) {
  let match = line.match(WIKI_NUMBERED_HEADING_RE)
  if (match) return { number: Number(match[2]), subtitle: match[3].trim(), body: '' }

  match = line.match(STANDALONE_BARE_BOLD_NUMBER_RE)
  if (match) return { number: Number(match[1]), subtitle: '', body: '' }

  if (romanChapters) {
    match = line.match(STANDALONE_BOLD_ROMAN_CHAPTER_RE)
    if (match) {
      const value = parseRomanNumeral(match[1])
      if (value !== null) return { number: value, subtitle: '', body: '' }
    }
  }

  match = line.match(STANDALONE_BOLD_CHAPTER_RE)
  if (match) return { number: Number(match[1]), subtitle: match[2].trim(), body: '' }

  match = line.match(STANDALONE_K_CHAPTER_RE)
  if (match) return { number: Number(match[1]), subtitle: match[2].trim(), body: '' }

  match = line.match(INLINE_NUMBERED_CHAPTER_RE)
  if (match) return { number: Number(match[1]), subtitle: '', body: match[2].trim() }

  return null
}

function matchStandaloneBoldHeading(line) {
  if (!line.startsWith("'''") || !line.endsWith("'''") || line.length <= 6) return null
  const inner = line.slice(3, -3)
  // Reject prose lines that happen to open and close with separate bold spans while permitting
  // inline `''` italics (such as expanded manuscript abbreviations in Hauksbók rubrics).
  if (/(?<!')'''(?!')/u.test(inner)) return null
  return inner
}

function makeParagraphUnit(rawLines, notes, { verse = false } = {}) {
  const joined = verse
    ? rawLines
        .map((line) => cleanInlineWikitext(line, { preserveLineBreaks: true }))
        .filter(Boolean)
        .join('\n')
    : cleanInlineWikitext(rawLines.join(' '))
  const { text, footnotes } = extractFootnotesFromText(joined, notes)
  if (!text) return null
  return {
    text,
    ...(verse ? { paragraphStyle: 'verse' } : {}),
    ...(footnotes.length > 0 ? { footnotes } : {}),
  }
}

function finalizeUnits(rawUnits) {
  return rawUnits.map((unit, index) => ({
    unit: String(index + 1),
    text: unit.text,
    ...(unit.paragraphStyle ? { paragraphStyle: unit.paragraphStyle } : {}),
    ...(unit.footnotes?.length > 0 ? { footnotes: unit.footnotes } : {}),
  }))
}

/**
 * Parse a single `heimskringla.no` wiki page in `'numbered'` mode (inline `'''1.''' ...` or
 * standalone `<center>'''18. Orrosta í Hafrsfirði.'''</center>` / `'''K. 1. ...'''`).
 */
export function parseNumberedWikiPage(raw, options = {}) {
  const {
    part = null,
    chapterOffset = 0,
    chapterLabel = 'Kapittel',
    titlePrefix = '',
    romanChapters = false,
    trailingSections = [],
    stripPipePageMarkers = false,
    source = part ?? 'heimskringla.no',
  } = options
  const { text, notes } = preprocessWikitext(raw, { source, stripPipePageMarkers })
  const lines = markVerseTags(text).split('\n')

  const chapters = []
  let current = null
  let pendingNotes = []
  let buffer = []
  let bufferVerse = false
  let inTrailingSection = false

  const flush = () => {
    if (buffer.length === 0) return
    if (current) {
      const unit = makeParagraphUnit(buffer, notes, { verse: bufferVerse })
      if (unit) {
        if (pendingNotes.length > 0) {
          unit.footnotes = [...pendingNotes, ...(unit.footnotes ?? [])]
          pendingNotes = []
        }
        current.rawUnits.push(unit)
      }
    }
    buffer = []
    bufferVerse = false
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^-{4,}$/u.test(trimmed)) {
      flush()
      continue
    }

    const trailing = trailingSections.find((section) => section.pattern.test(trimmed))
    if (trailing) {
      flush()
      current = { slug: trailing.slug, title: trailing.title, heading: trailing.title, rawUnits: [] }
      chapters.push(current)
      pendingNotes = []
      inTrailingSection = true
      continue
    }

    if (NOTES_HEADING_RE.test(trimmed)) {
      flush()
      continue
    }

    // Check numbered chapter opener BEFORE verse check so `::<center>'''K. 5.'''</center>` is
    // parsed as a chapter heading rather than a colon-indented stanza.
    const chapter = inTrailingSection ? null : matchNumberedChapterLine(trimmed, { romanChapters })
    if (chapter) {
      flush()
      const printedNumber = chapter.number
      const chapterNumber = printedNumber + chapterOffset
      const slug = part ? `${part}/c${chapterNumber}` : `c${chapterNumber}`
      const cleanSub = chapter.subtitle ? extractFootnotesFromText(cleanInlineWikitext(chapter.subtitle), notes) : { text: '', footnotes: [] }
      const subtitle = cleanSub.text.replace(/\.\s*$/u, '').trim()
      const title = subtitle
        ? `${titlePrefix}${printedNumber}. ${subtitle}`
        : titlePrefix
          ? `${titlePrefix}${printedNumber}`
          : `${chapterLabel} ${printedNumber}`
      current = { slug, title, heading: title, rawUnits: [] }
      chapters.push(current)
      pendingNotes = [...cleanSub.footnotes]
      if (chapter.body) {
        buffer = [chapter.body]
        bufferVerse = false
      }
      continue
    }

    if (!current) continue

    const isMarkedVerse = trimmed.startsWith(VERSE_MARK)
    const isColonVerse = !isMarkedVerse && /^:+\s*\S/u.test(trimmed)
    if (isMarkedVerse || isColonVerse) {
      if (!bufferVerse && buffer.length > 0) flush()
      bufferVerse = true
      buffer.push(isMarkedVerse ? trimmed.slice(VERSE_MARK.length) : trimmed.replace(/^:+\s*/u, ''))
      continue
    }

    if (bufferVerse) flush()
    buffer.push(trimmed)
  }
  flush()

  return chapters.map((chapter) => {
    const units = finalizeUnits(chapter.rawUnits)
    if (units.length === 0) throw new Error(`${chapter.slug} yields zero reading units.`)
    return { slug: chapter.slug, title: chapter.title, heading: chapter.heading, units }
  })
}

/**
 * Parse a single continuous `heimskringla.no` wiki page (`mode: 'single'`), stripping the leading
 * `<center>...</center>` title banner and optionally splitting trailing sections (e.g. Bugge's
 * `'''Anmerkninger:'''` commentary at the end of *Friðþjófs saga*).
 */
export function parseSingleWikiPage(raw, options = {}) {
  const {
    slug = 'text',
    title = 'Text',
    trailingSections = [],
    stripPipePageMarkers = false,
    source = slug,
  } = options
  const { text, notes } = preprocessWikitext(raw, { source, stripPipePageMarkers })
  const body = stripLeadingBanner(text)
  const lines = markVerseTags(body).split('\n')

  const divisions = [{ slug, title, heading: title, rawUnits: [] }]
  let current = divisions[0]
  let buffer = []
  let bufferVerse = false

  const flush = () => {
    if (buffer.length === 0) return
    const unit = makeParagraphUnit(buffer, notes, { verse: bufferVerse })
    if (unit) current.rawUnits.push(unit)
    buffer = []
    bufferVerse = false
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^-{4,}$/u.test(trimmed)) {
      flush()
      continue
    }
    const trailing = trailingSections.find((section) => section.pattern.test(trimmed))
    if (trailing) {
      flush()
      current = { slug: trailing.slug, title: trailing.title, heading: trailing.title, rawUnits: [] }
      divisions.push(current)
      continue
    }
    if (NOTES_HEADING_RE.test(trimmed)) {
      flush()
      continue
    }

    const isMarkedVerse = trimmed.startsWith(VERSE_MARK)
    const isColonVerse = !isMarkedVerse && /^:+\s*\S/u.test(trimmed)
    if (isMarkedVerse || isColonVerse) {
      if (!bufferVerse && buffer.length > 0) flush()
      bufferVerse = true
      buffer.push(isMarkedVerse ? trimmed.slice(VERSE_MARK.length) : trimmed.replace(/^:+\s*/u, ''))
      continue
    }

    if (bufferVerse) flush()
    buffer.push(trimmed)
  }
  flush()

  return divisions.map((division) => {
    const units = finalizeUnits(division.rawUnits)
    if (units.length === 0) throw new Error(`${division.slug} yields zero reading units.`)
    return { slug: division.slug, title: division.title, heading: division.heading, units }
  })
}

/**
 * Parse a `heimskringla.no` wiki page divided by MediaWiki headings (`== ... ==` / `=== ... ===` /
 * `==== ... ====`) and optionally standalone bold rubrics (`'''...'''`) as subheadings, using
 * Study's shared `treeFromHeadings` + `divisionsFromTree`.
 */
export function parseHeadedWikiPage(raw, options = {}) {
  const {
    boldSubheadings = false,
    openingTitle = null,
    stripPipePageMarkers = false,
    leaveOutDivisions = [],
    divisionLevels,
    part = null,
    source = part ?? 'heimskringla.no',
  } = options
  const { text, notes } = preprocessWikitext(raw, { source, stripPipePageMarkers })
  const body = openingTitle ? stripLeadingBanner(text) : text
  const lines = markVerseTags(body).split('\n')

  const blocks = []
  let buffer = []
  let bufferVerse = false

  const flush = () => {
    if (buffer.length === 0) return
    const unit = makeParagraphUnit(buffer, notes, { verse: bufferVerse })
    if (unit) {
      blocks.push({
        kind: 'paragraph',
        text: unit.text,
        chars: unit.text.replace(/\s+/gu, '').length,
        linkChars: 0,
        ...(unit.paragraphStyle ? { paragraphStyle: unit.paragraphStyle } : {}),
        ...(unit.footnotes ? { footnotes: unit.footnotes } : {}),
      })
    }
    buffer = []
    bufferVerse = false
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || /^-{4,}$/u.test(trimmed)) {
      flush()
      continue
    }
    if (NOTES_HEADING_RE.test(trimmed)) {
      flush()
      continue
    }

    const eqHeading = trimmed.match(/^(={2,6})\s*(.+?)\s*\1\s*$/u)
    if (eqHeading) {
      flush()
      const cleaned = extractFootnotesFromText(cleanInlineWikitext(eqHeading[2]), notes)
      if (cleaned.text) {
        blocks.push({
          kind: 'heading',
          level: eqHeading[1].length,
          text: cleaned.text,
          chars: cleaned.text.length,
          linkChars: 0,
          ...(cleaned.footnotes.length > 0 ? { footnotes: cleaned.footnotes } : {}),
        })
      }
      continue
    }

    if (boldSubheadings) {
      const boldInner = matchStandaloneBoldHeading(trimmed)
      if (boldInner) {
        flush()
        const cleaned = extractFootnotesFromText(cleanInlineWikitext(boldInner), notes)
        if (cleaned.text) {
          blocks.push({
            kind: 'heading',
            level: 4,
            text: cleaned.text,
            chars: cleaned.text.length,
            linkChars: 0,
            ...(cleaned.footnotes.length > 0 ? { footnotes: cleaned.footnotes } : {}),
          })
        }
        continue
      }
    }

    const isMarkedVerse = trimmed.startsWith(VERSE_MARK)
    const isColonVerse = !isMarkedVerse && /^:+\s*\S/u.test(trimmed)
    if (isMarkedVerse || isColonVerse) {
      if (!bufferVerse && buffer.length > 0) flush()
      bufferVerse = true
      buffer.push(isMarkedVerse ? trimmed.slice(VERSE_MARK.length) : trimmed.replace(/^:+\s*/u, ''))
      continue
    }

    if (bufferVerse) flush()
    buffer.push(trimmed)
  }
  flush()

  if (openingTitle && blocks.length > 0 && blocks[0].kind !== 'heading') {
    const firstHeadingLevel = blocks.find((block) => block.kind === 'heading')?.level ?? 4
    blocks.unshift({
      kind: 'heading',
      level: firstHeadingLevel,
      text: openingTitle,
      chars: openingTitle.length,
      linkChars: 0,
    })
  }

  const tree = treeFromHeadings(blocks, { levels: divisionLevels, leaveOut: leaveOutDivisions })
  const parsed = divisionsFromTree(tree, { leaveOut: leaveOutDivisions })
  if (!part) return parsed
  return {
    books: parsed.books.map((book) => ({ ...book, slug: `${part}/${book.slug}` })),
    dividers: new Map([...parsed.dividers].map(([path, title]) => [`${part}/${path}`, title])),
  }
}

/**
 * Parse one or more pinned `heimskringla.no` wiki pages into `{ edition, books, dividers }`.
 *
 * Each entry in `pages` is `{ raw, assetId?, mode?, part?, partTitle?, slug?, title?,
 * chapterOffset?, chapterLabel?, titlePrefix?, boldSubheadings?, stripPipePageMarkers?,
 * trailingSections?, leaveOutDivisions?, divisionLevels? }`.
 */
export function parseHeimskringlaWiki(pages, options = {}) {
  const pageList = Array.isArray(pages) ? pages : [pages]
  if (pageList.length === 0) throw new Error('A heimskringla-wiki edition requires at least one page.')

  const books = []
  const dividers = new Map()
  const defaultMode = options.mode ?? 'wiki-headings'

  for (const page of pageList) {
    const mode = page.mode ?? defaultMode
    const source = page.assetId ?? page.part ?? page.slug ?? 'heimskringla.no'
    if (page.part && page.partTitle && !dividers.has(page.part)) {
      dividers.set(page.part, page.partTitle)
    }
    if (mode === 'single') {
      appendAll(books, parseSingleWikiPage(page.raw, {
        slug: page.slug ?? options.slug ?? 'text',
        title: page.title ?? options.title ?? 'Text',
        trailingSections: page.trailingSections ?? options.trailingSections ?? [],
        stripPipePageMarkers: page.stripPipePageMarkers ?? options.stripPipePageMarkers ?? false,
        source,
      }))
      continue
    }
    if (mode === 'numbered') {
      appendAll(books, parseNumberedWikiPage(page.raw, {
        part: page.part ?? null,
        chapterOffset: page.chapterOffset ?? 0,
        chapterLabel: page.chapterLabel ?? options.chapterLabel ?? 'Kapittel',
        titlePrefix: page.titlePrefix ?? '',
        romanChapters: page.romanChapters ?? options.romanChapters ?? false,
        trailingSections: page.trailingSections ?? options.trailingSections ?? [],
        stripPipePageMarkers: page.stripPipePageMarkers ?? options.stripPipePageMarkers ?? false,
        source,
      }))
      continue
    }
    if (mode === 'wiki-headings') {
      const parsed = parseHeadedWikiPage(page.raw, {
        boldSubheadings: page.boldSubheadings ?? options.boldSubheadings ?? false,
        openingTitle: page.openingTitle ?? options.openingTitle ?? null,
        stripPipePageMarkers: page.stripPipePageMarkers ?? options.stripPipePageMarkers ?? false,
        leaveOutDivisions: page.leaveOutDivisions ?? options.leaveOutDivisions ?? [],
        divisionLevels: page.divisionLevels ?? options.divisionLevels,
        part: page.part ?? null,
        source,
      })
      for (const [path, divTitle] of parsed.dividers) dividers.set(path, divTitle)
      appendAll(books, parsed.books)
      continue
    }
    throw new Error(`Unknown heimskringla-wiki mode ${mode}.`)
  }

  return {
    edition: {
      title: options.edition?.title ?? '',
      author: options.edition?.author ?? '',
      translator: options.edition?.translator ?? '',
      language: options.edition?.language ?? '',
      settingPeriod: null,
    },
    books,
    dividers,
  }
}
