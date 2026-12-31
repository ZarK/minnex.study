// Local book and pack importer: parses .epub, .txt, .md, .html/.xhtml, .xml (TEI), .usfm,
// and .zip / .minnexpack archives into Study's self-describing `minnex.study-corpus/1` and
// `study-chapters/1` chaptered JSON format using zero external npm dependencies.

import { basename, extname, posix } from 'node:path'

import { appendAll } from '../array-safe.mjs'
import { listZipEntries, readZipEntry, stripArchiveRoot } from '../archive.mjs'
import { settingPeriodFromSubjects } from '../corpus/chaptered-prose.mjs'
import { divisionsFromTree, nameSegment, readHeading, treeFromHeadings } from '../corpus/division-detection.mjs'
import { parseEpub } from '../corpus/formats/epub.mjs'
import { parseGutenbergHtml } from '../corpus/formats/gutenberg-html.mjs'
import { parsePerseusTei } from '../corpus/formats/perseus-tei.mjs'
import { htmlAttribute, htmlBlocks, resolveBlocks } from '../corpus/html-blocks.mjs'
import { decodeEditionText, decodeEntities } from '../corpus/text-decoding.mjs'
import { parseUsfmBook } from '../corpus/usfm.mjs'
import {
  STUDY_CHAPTERS_FORMAT,
  STUDY_CORPUS_FORMAT,
  parseStudyChapters,
  readStudyNamePack,
  validateStudyCorpusManifest,
} from '../corpus/local-corpus-adapter.mjs'
import { CatalogError, isSafePackFilePath } from './catalog-registry.mjs'

export const MAX_LOCAL_IMPORT_BYTES = 50 * 1024 * 1024
const ARCHIVE_LIMITS = Object.freeze({
  archiveBytes: MAX_LOCAL_IMPORT_BYTES,
  entryBytes: 64 * 1024 * 1024,
  entries: 20_000,
  expandedBytes: 256 * 1024 * 1024,
})

const DIVISION_SEGMENT_RE = /^(?:[vbpcs]\d{1,4}[a-z]?|(?![vbpcs]\d+[a-z]*$)[a-z][a-z0-9-]{2,})$/u
const PUBLISHER_EPUB_TYPES_RE = /(?:^|\s)(?:cover|titlepage|halftitlepage|imprint|colophon|copyright-page|toc|loi|lot|landmarks|seriespage|errata)(?:\s|$)/iu

const PARATEXT_HEADING_RE = /^(?:table of contents|contents|transcriber['’]?s? notes?|editor['’]?s? notes?|preliminary remarks|introductory editorial note|project gutenberg|end of (?:the )?project gutenberg|colophon|imprint|copyright|index|illustrations|list of illustrations)$/iu

const LANGUAGE_ALIASES = Object.freeze({
  en: ['eng', 'English'],
  eng: ['eng', 'English'],
  english: ['eng', 'English'],
  nb: ['nob', 'Norwegian Bokmål'],
  no: ['nob', 'Norwegian Bokmål'],
  nob: ['nob', 'Norwegian Bokmål'],
  norwegian: ['nob', 'Norwegian Bokmål'],
  nn: ['nno', 'Norwegian Nynorsk'],
  nno: ['nno', 'Norwegian Nynorsk'],
  nynorsk: ['nno', 'Norwegian Nynorsk'],
  fr: ['fra', 'French'],
  fra: ['fra', 'French'],
  fre: ['fra', 'French'],
  french: ['fra', 'French'],
  de: ['deu', 'German'],
  deu: ['deu', 'German'],
  ger: ['deu', 'German'],
  german: ['deu', 'German'],
  es: ['spa', 'Spanish'],
  spa: ['spa', 'Spanish'],
  spanish: ['spa', 'Spanish'],
  it: ['ita', 'Italian'],
  ita: ['ita', 'Italian'],
  italian: ['ita', 'Italian'],
  pt: ['por', 'Portuguese'],
  por: ['por', 'Portuguese'],
  portuguese: ['por', 'Portuguese'],
  nl: ['nld', 'Dutch'],
  nld: ['nld', 'Dutch'],
  dut: ['nld', 'Dutch'],
  dutch: ['nld', 'Dutch'],
  sv: ['swe', 'Swedish'],
  swe: ['swe', 'Swedish'],
  swedish: ['swe', 'Swedish'],
  da: ['dan', 'Danish'],
  dan: ['dan', 'Danish'],
  danish: ['dan', 'Danish'],
  is: ['isl', 'Icelandic'],
  isl: ['isl', 'Icelandic'],
  ice: ['isl', 'Icelandic'],
  icelandic: ['isl', 'Icelandic'],
  non: ['non', 'Old Norse'],
  fi: ['fin', 'Finnish'],
  fin: ['fin', 'Finnish'],
  finnish: ['fin', 'Finnish'],
  el: ['ell', 'Greek'],
  ell: ['ell', 'Greek'],
  grc: ['grc', 'Ancient Greek'],
  greek: ['grc', 'Ancient Greek'],
  la: ['lat', 'Latin'],
  lat: ['lat', 'Latin'],
  latin: ['lat', 'Latin'],
  ru: ['rus', 'Russian'],
  rus: ['rus', 'Russian'],
  russian: ['rus', 'Russian'],
  pl: ['pol', 'Polish'],
  pol: ['pol', 'Polish'],
  polish: ['pol', 'Polish'],
  zh: ['zho', 'Chinese'],
  zho: ['zho', 'Chinese'],
  chinese: ['zho', 'Chinese'],
  ja: ['jpn', 'Japanese'],
  jpn: ['jpn', 'Japanese'],
  japanese: ['jpn', 'Japanese'],
  ar: ['ara', 'Arabic'],
  ara: ['ara', 'Arabic'],
  arabic: ['ara', 'Arabic'],
  he: ['heb', 'Hebrew'],
  heb: ['heb', 'Hebrew'],
  hebrew: ['heb', 'Hebrew'],
})

const languageDisplayNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' })

export function normalizeLanguage(raw) {
  const cleaned = String(raw ?? '').trim().toLowerCase()
  if (!cleaned) return { code: 'eng', name: 'English' }
  const primary = cleaned.split(/[-_\s]/u)[0]
  if (LANGUAGE_ALIASES[cleaned]) {
    const [code, name] = LANGUAGE_ALIASES[cleaned]
    return { code, name }
  }
  if (LANGUAGE_ALIASES[primary]) {
    const [code, name] = LANGUAGE_ALIASES[primary]
    return { code, name }
  }
  const code = primary.replace(/[^a-z]/gu, '').slice(0, 8) || 'eng'
  let name = code
  try {
    name = languageDisplayNames.of(code) ?? code
  } catch {
    name = code
  }
  return { code, name }
}

export function slugifyIdentifier(raw, fallback = 'book') {
  const ascii = String(raw ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48)
    .replace(/-+$/u, '')
  return ascii || fallback
}

function titleFromFilename(filename) {
  const base = basename(String(filename ?? 'Untitled'), extname(String(filename ?? '')))
  const spaced = base.replace(/[_-]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (!spaced) return 'Untitled book'
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function wordCountOf(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/u).length
}

function normalizeChapterSlug(rawSlug, title, index, usedSlugs) {
  const candidateSegments = String(rawSlug ?? '')
    .split('/')
    .map((segment) => segment.trim().toLowerCase())
    .filter(Boolean)
  let slug = candidateSegments.length > 0 && candidateSegments.every((segment) => DIVISION_SEGMENT_RE.test(segment))
    ? candidateSegments.join('/')
    : null

  if (!slug) {
    const heading = readHeading(title ?? '')
    if (heading?.kind && heading?.number) {
      const candidate = `${heading.kind}${heading.number}`
      if (DIVISION_SEGMENT_RE.test(candidate)) slug = candidate
    } else {
      const named = nameSegment(title ?? '')
      if (named && DIVISION_SEGMENT_RE.test(named)) slug = named
    }
  }
  if (!slug) slug = `c${index + 1}`

  if (!usedSlugs.has(slug)) {
    usedSlugs.add(slug)
    return slug
  }
  let suffix = index + 1
  while (usedSlugs.has(`c${suffix}`)) suffix += 1
  const unique = `c${suffix}`
  usedSlugs.add(unique)
  return unique
}

function normalizeParsedBooks(rawBooks) {
  const usedSlugs = new Set()
  const books = []
  for (let index = 0; index < rawBooks.length; index += 1) {
    const rawBook = rawBooks[index]
    const rawUnits = Array.isArray(rawBook?.units) ? rawBook.units : []
    const units = []
    for (const rawUnit of rawUnits) {
      const text = typeof rawUnit === 'string'
        ? rawUnit.trim()
        : (typeof rawUnit?.text === 'string' ? rawUnit.text.trim() : '')
      if (!text) continue
      const unit = {
        unit: String(units.length + 1),
        text: text.normalize('NFC'),
      }
      if (rawUnit && typeof rawUnit === 'object' && typeof rawUnit.paragraphStyle === 'string' && rawUnit.paragraphStyle) {
        unit.paragraphStyle = rawUnit.paragraphStyle
      }
      if (rawUnit && typeof rawUnit === 'object' && Array.isArray(rawUnit.footnotes) && rawUnit.footnotes.length > 0) {
        unit.footnotes = rawUnit.footnotes.filter((note) => typeof note === 'string' && note.trim().length > 0)
      }
      units.push(unit)
    }
    if (units.length === 0) continue
    const title = typeof rawBook?.title === 'string' && rawBook.title.trim().length > 0
      ? rawBook.title.trim().normalize('NFC')
      : `Chapter ${books.length + 1}`
    const slug = normalizeChapterSlug(rawBook?.slug, title, books.length, usedSlugs)
    books.push({ slug, title, units })
  }
  return books
}

function detectSourceFormat(filename, bytes) {
  const ext = extname(String(filename ?? '')).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.minnexpack' || ext === '.zip') return 'minnexpack'
  if (ext === '.md' || ext === '.markdown') return 'md'
  if (ext === '.txt' || ext === '.text') return 'txt'
  if (ext === '.html' || ext === '.xhtml' || ext === '.htm') return 'html'
  if (ext === '.xml' || ext === '.tei') return 'xml'
  if (ext === '.usfm' || ext === '.sfm') return 'usfm'
  if (ext === '.json' || ext === '.map') {
    throw new CatalogError('unsupported-format', `Unsupported file format "${ext}". Supported formats: EPUB, plain text, Markdown, HTML, TEI XML, USFM, and .minnexpack archives.`)
  }

  // Magic-byte sniffing for uploads without an extension.
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    try {
      const entries = listZipEntries(bytes, ARCHIVE_LIMITS)
      if (entries.some((entry) => entry.name === 'META-INF/container.xml')) return 'epub'
      return 'minnexpack'
    } catch {
      return 'minnexpack'
    }
  }
  const head = bytes.subarray(0, 2048).toString('utf8').trimStart()
  if (/^\\id\s+[A-Z0-9]{2,4}\b/mu.test(head)) return 'usfm'
  if (/^<\?xml|^<TEI\b/iu.test(head)) return 'xml'
  if (/^<!doctype\s+html|^<html\b/iu.test(head)) return 'html'
  return 'txt'
}

// --- EPUB parsing (with resilient OPF spine fallback) -----------------------------------

function xmlElements(markup, tag) {
  return [...markup.matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>)`, 'giu'))]
    .map((match) => ({ attributes: match[1], inner: match[2] ?? '' }))
}

const stripXml = (markup) => decodeEntities(markup.replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim().normalize('NFC')

function resolveZipHref(base, href) {
  return posix.normalize(posix.join(posix.dirname(base), decodeURIComponent(href.split('#')[0])))
}

function readEpubOpfMetadata(bytes) {
  const entries = new Map(listZipEntries(bytes, ARCHIVE_LIMITS).map((entry) => [entry.name, entry]))
  const containerEntry = entries.get('META-INF/container.xml')
  if (!containerEntry) return { subjects: [], title: '', author: '', language: '', spine: [], entries }
  const container = readZipEntry(bytes, containerEntry).toString('utf8')
  const rootfile = htmlAttribute(xmlElements(container, 'rootfile')[0]?.attributes ?? '', 'full-path')
  if (!rootfile || !entries.has(rootfile)) return { subjects: [], title: '', author: '', language: '', spine: [], entries }
  const opf = decodeEditionText(readZipEntry(bytes, entries.get(rootfile)), { encoding: 'declared' })
  const manifest = new Map()
  for (const item of xmlElements(opf, 'item')) {
    const id = htmlAttribute(item.attributes, 'id')
    const href = htmlAttribute(item.attributes, 'href')
    if (id && href) {
      manifest.set(id, {
        href: resolveZipHref(rootfile, href),
        mediaType: htmlAttribute(item.attributes, 'media-type') ?? '',
        properties: htmlAttribute(item.attributes, 'properties') ?? '',
      })
    }
  }
  const spineEl = xmlElements(opf, 'spine')[0]
  const spine = xmlElements(spineEl?.inner ?? '', 'itemref')
    .filter((itemref) => htmlAttribute(itemref.attributes, 'linear') !== 'no')
    .map((itemref) => manifest.get(htmlAttribute(itemref.attributes, 'idref')))
    .filter((item) => item && /x?html/iu.test(item.mediaType))
  const dc = (tag) => xmlElements(opf, `dc:${tag}`).map((el) => stripXml(el.inner)).filter(Boolean)
  return {
    title: dc('title')[0] ?? '',
    author: dc('creator')[0] ?? '',
    language: dc('language')[0] ?? '',
    subjects: dc('subject'),
    spine,
    entries,
  }
}

function parseEpubFallback(bytes, opfMeta) {
  const books = []
  for (let index = 0; index < opfMeta.spine.length; index += 1) {
    const item = opfMeta.spine[index]
    const entry = opfMeta.entries.get(item.href)
    if (!entry) continue
    const markup = decodeEditionText(readZipEntry(bytes, entry), { encoding: 'declared' })
    const bodyTypes = [...markup.matchAll(/<(?:body|section)\b([^>]*)>/giu)]
      .slice(0, 2)
      .map((match) => htmlAttribute(match[1], 'epub:type') ?? '')
      .join(' ')
    if (PUBLISHER_EPUB_TYPES_RE.test(bodyTypes)) continue
    const { blocks, notes } = htmlBlocks(markup, { documentId: item.href })
    const resolved = resolveBlocks(blocks, notes, { keepUncitedNotes: true })
      .filter((block) => block.kind === 'heading' || block.kind === 'paragraph')
    if (resolved.length === 0) continue

    const headings = resolved.filter((block) => block.kind === 'heading')
    const paragraphs = resolved.filter((block) => block.kind === 'paragraph')
    if (paragraphs.length === 0) continue

    if (headings.length > 1) {
      const tree = treeFromHeadings(resolved)
      const split = divisionsFromTree(tree)
      if (split.books.length > 0) {
        appendAll(books, split.books)
        continue
      }
    }
    const titleEl = xmlElements(markup, 'title')[0]
    const chapterTitle = headings[0]?.text || (titleEl ? stripXml(titleEl.inner) : '') || `Chapter ${books.length + 1}`
    if (PARATEXT_HEADING_RE.test(chapterTitle)) continue
    books.push({
      slug: `c${books.length + 1}`,
      title: chapterTitle,
      units: paragraphs.map((p, pIdx) => ({
        unit: String(pIdx + 1),
        text: p.text,
        ...(p.paragraphStyle ? { paragraphStyle: p.paragraphStyle } : {}),
        ...(p.footnotes ? { footnotes: p.footnotes } : {}),
      })),
    })
  }
  return { books, dividers: new Map() }
}

function importEpub(bytes, filename) {
  const warnings = []
  const opfMeta = readEpubOpfMetadata(bytes)
  let parsed = null
  try {
    parsed = parseEpub(bytes)
  } catch (error) {
    warnings.push(`Used spine-order EPUB chapter reader (${error instanceof Error ? error.message : String(error)}).`)
    parsed = parseEpubFallback(bytes, opfMeta)
  }
  let books = normalizeParsedBooks(parsed.books ?? [])
  if (books.length === 0) {
    const fallback = parseEpubFallback(bytes, opfMeta)
    books = normalizeParsedBooks(fallback.books)
  }
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No readable chapters were found inside this EPUB file.')
  }
  const settingPeriod = settingPeriodFromSubjects(opfMeta.subjects)
  const title = (parsed.edition?.title || opfMeta.title || titleFromFilename(filename)).trim()
  const author = (parsed.edition?.author || opfMeta.author || '').trim()
  const language = normalizeLanguage(parsed.edition?.language || opfMeta.language || 'eng')
  return {
    sourceFormat: 'epub',
    title,
    author,
    language: language.code,
    languageName: language.name,
    setting: settingPeriod ? { startYear: settingPeriod.startYear, endYear: settingPeriod.endYear } : null,
    books,
    dividers: parsed.dividers instanceof Map ? [...parsed.dividers.entries()] : [],
    warnings,
  }
}

// --- Plain text (.txt / Project Gutenberg) ----------------------------------------------

const GUTENBERG_START_RE = /^\*{3}\s*START OF (?:THE |THIS )?PROJECT GUTENBERG EBOOK[^\n]*\*{3}\s*$/imu
const GUTENBERG_END_RE = /^\*{3}\s*END OF (?:THE |THIS )?PROJECT GUTENBERG EBOOK[^\n]*\*{3}\s*$/imu
const PLAIN_HEADING_RE = /^(?:(?:chapter|chap\.?|book|part|canto|act|scene|letter|section|kapittel|kapitel|chapitre|livre|parte|cap[ií]tulo|del|bok)\s+(?:[ivxlcdm]+|\d+|[a-z]+)(?:[.:—–-]\s*.*)?|prologue|epilogue|preface|introduction|appendix(?:\s+[a-z0-9]+)?|(?:[IVXLCDM]{1,7})\.(?:\s+.+)?)$/iu

function parseGutenbergPlainHeader(rawText) {
  const head = rawText.slice(0, 6000)
  const matchField = (label) => head.match(new RegExp(`^${label}:\\s*(.+)$`, 'imu'))?.[1]?.trim() ?? ''
  return {
    title: matchField('Title'),
    author: matchField('Author'),
    language: matchField('Language'),
  }
}

function stripGutenbergBoilerplate(rawText) {
  let body = rawText.replace(/\r\n?/gu, '\n')
  const startMatch = body.match(GUTENBERG_START_RE)
  if (startMatch && startMatch.index !== undefined) {
    body = body.slice(startMatch.index + startMatch[0].length)
  }
  const endMatch = body.match(GUTENBERG_END_RE)
  if (endMatch && endMatch.index !== undefined) {
    body = body.slice(0, endMatch.index)
  }
  return body.trim()
}

function isPlainTextHeading(blockText) {
  if (!blockText || blockText.length > 140) return false
  const lines = blockText.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length === 0 || lines.length > 2) return false
  const first = lines[0]
  if (/[.!?]$/.test(first) && first.length > 60) return false
  const heading = readHeading(first)
  if (heading?.kind && heading?.number) return true
  if (PARATEXT_HEADING_RE.test(first)) return true
  if (PLAIN_HEADING_RE.test(first)) return true
  return false
}

function importPlainText(bytes, filename) {
  const rawText = decodeEditionText(bytes, { encoding: 'utf-8' })
  const header = parseGutenbergPlainHeader(rawText)
  const body = stripGutenbergBoilerplate(rawText)
  const rawBlocks = body
    .split(/\n{2,}/u)
    .map((block) => block.trim())
    .filter(Boolean)

  const warnings = []
  const chapters = []
  let current = null
  let skippedParatext = false

  const pushCurrent = () => {
    if (current && current.units.length > 0) {
      if (PARATEXT_HEADING_RE.test(current.title)) {
        skippedParatext = true
      } else {
        chapters.push(current)
      }
    }
    current = null
  }

  for (const block of rawBlocks) {
    const normalizedLines = block.split('\n').map((line) => line.trim()).filter(Boolean)
    const collapsed = normalizedLines.join(' ').replace(/\s+/gu, ' ').trim()
    if (!collapsed) continue

    if (isPlainTextHeading(block)) {
      const headingTitle = normalizedLines.join(': ').replace(/\s+/gu, ' ').trim()
      if (PARATEXT_HEADING_RE.test(headingTitle)) {
        pushCurrent()
        current = { title: headingTitle, units: [] }
        continue
      }
      pushCurrent()
      current = { title: headingTitle, units: [] }
      continue
    }

    if (!current) {
      current = { title: 'Chapter 1', units: [] }
    }
    current.units.push({ text: collapsed })
  }
  pushCurrent()

  if (skippedParatext) warnings.push('Skipped paratext boilerplate sections (table of contents or publisher notes).')
  const books = normalizeParsedBooks(chapters)
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No readable text paragraphs were found in this text file.')
  }
  const title = (header.title || titleFromFilename(filename)).trim()
  const author = (header.author || '').trim()
  const language = normalizeLanguage(header.language || 'eng')
  return {
    sourceFormat: 'txt',
    title,
    author,
    language: language.code,
    languageName: language.name,
    setting: null,
    books,
    dividers: [],
    warnings,
  }
}

// --- Markdown (.md) ---------------------------------------------------------------------

function parseMarkdownFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/u)
  if (!match) return { meta: {}, body: text }
  const meta = {}
  for (const line of match[1].split(/\r?\n/u)) {
    const pair = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.+?)\s*$/u)
    if (!pair) continue
    const key = pair[1].trim()
    let value = pair[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    meta[key] = value
  }
  return { meta, body: text.slice(match[0].length) }
}

function cleanMarkdownInline(text) {
  return text
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .replace(/(\*\*|__)([^*_]+)\1/gu, '$2')
    .replace(/(\*|_)([^*_]+)\1/gu, '$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim()
}

function importMarkdown(bytes, filename) {
  const decoded = decodeEditionText(bytes, { encoding: 'utf-8' }).replace(/\r\n?/gu, '\n')
  const { meta, body } = parseMarkdownFrontmatter(decoded)
  const lines = body.split('\n')
  const blocks = []
  let paragraphLines = []
  let inCodeFence = false

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return
    const text = cleanMarkdownInline(paragraphLines.join(' '))
    if (text) blocks.push({ kind: 'paragraph', text })
    paragraphLines = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (/^```|^~~~/u.test(trimmed)) {
      flushParagraph()
      inCodeFence = !inCodeFence
      continue
    }
    if (inCodeFence) {
      if (trimmed) paragraphLines.push(trimmed)
      continue
    }
    if (!trimmed) {
      flushParagraph()
      continue
    }
    const atx = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/u)
    if (atx) {
      flushParagraph()
      blocks.push({ kind: 'heading', level: atx[1].length, text: cleanMarkdownInline(atx[2]) })
      continue
    }
    const nextLine = lines[index + 1]?.trim() ?? ''
    if (/^={3,}$/u.test(nextLine) || /^-{3,}$/u.test(nextLine)) {
      flushParagraph()
      blocks.push({ kind: 'heading', level: nextLine.startsWith('=') ? 1 : 2, text: cleanMarkdownInline(trimmed) })
      index += 1
      continue
    }
    if (/^(?:[-*_]\s*){3,}$/u.test(trimmed)) {
      flushParagraph()
      continue
    }
    const quoteOrList = trimmed.replace(/^>\s*/u, '').replace(/^[-*+]\s+/u, '')
    paragraphLines.push(quoteOrList)
  }
  flushParagraph()

  let detectedTitle = meta.title ?? ''
  let contentBlocks = blocks
  const h1Count = blocks.filter((b) => b.kind === 'heading' && b.level === 1).length
  const h2Count = blocks.filter((b) => b.kind === 'heading' && b.level === 2).length
  if (blocks[0]?.kind === 'heading' && blocks[0].level === 1 && h1Count === 1 && h2Count > 0) {
    if (!detectedTitle) detectedTitle = blocks[0].text
    contentBlocks = blocks.slice(1)
  } else if (!detectedTitle && blocks[0]?.kind === 'heading' && blocks[0].level === 1 && h1Count === 1) {
    detectedTitle = blocks[0].text
  }

  const chapters = []
  let current = null
  for (const block of contentBlocks) {
    if (block.kind === 'heading' && block.level <= 3) {
      if (current && current.units.length > 0) chapters.push(current)
      current = { title: block.text, units: [] }
    } else if (block.kind === 'paragraph') {
      if (!current) current = { title: detectedTitle || 'Chapter 1', units: [] }
      current.units.push({ text: block.text })
    }
  }
  if (current && current.units.length > 0) chapters.push(current)

  const books = normalizeParsedBooks(chapters)
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No readable chapters or paragraphs were found in this Markdown file.')
  }

  const startYear = meta.startYear !== undefined ? Number.parseInt(meta.startYear, 10) : null
  const endYear = meta.endYear !== undefined ? Number.parseInt(meta.endYear, 10) : startYear
  const setting = Number.isInteger(startYear) && Number.isInteger(endYear) && startYear <= endYear
    ? { startYear, endYear }
    : null
  const language = normalizeLanguage(meta.language || 'eng')
  return {
    sourceFormat: 'md',
    title: (detectedTitle || titleFromFilename(filename)).trim(),
    author: (meta.author || '').trim(),
    language: language.code,
    languageName: language.name,
    worldId: meta.worldId && /^[a-z0-9][a-z0-9-]*$/u.test(meta.worldId) ? meta.worldId : 'earth',
    category: meta.category || undefined,
    summary: meta.summary || undefined,
    setting,
    books,
    dividers: [],
    warnings: [],
  }
}

// --- HTML / XHTML -----------------------------------------------------------------------

function extractHtmlMeta(markup) {
  const titleMatch = markup.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)
  const langMatch = markup.match(/<html\b[^>]*\b(?:xml:)?lang=["']([^"']+)["']/iu)
  const authorMatch = markup.match(/<meta\b[^>]*\bname=["']author["'][^>]*\bcontent=["']([^"']+)["']/iu)
    ?? markup.match(/<meta\b[^>]*\bcontent=["']([^"']+)["'][^>]*\bname=["']author["']/iu)
  return {
    title: titleMatch ? stripXml(titleMatch[1]) : '',
    author: authorMatch ? decodeEntities(authorMatch[1]).trim() : '',
    language: langMatch ? langMatch[1].trim() : '',
  }
}

function importHtml(bytes, filename) {
  const markup = decodeEditionText(bytes, { encoding: 'declared' })
  const meta = extractHtmlMeta(markup)
  const warnings = []
  let books = []
  let dividers = []
  let edition = { title: '', author: '', language: '' }
  try {
    const parsed = parseGutenbergHtml(markup)
    books = normalizeParsedBooks(parsed.books ?? [])
    dividers = parsed.dividers instanceof Map ? [...parsed.dividers.entries()] : []
    edition = parsed.edition ?? edition
  } catch (error) {
    warnings.push(`Used direct HTML paragraph extraction (${error instanceof Error ? error.message : String(error)}).`)
  }
  if (books.length === 0) {
    const { blocks, notes } = htmlBlocks(markup, { documentId: 'html' })
    const resolved = resolveBlocks(blocks, notes, { keepUncitedNotes: true })
      .filter((block) => block.kind === 'heading' || block.kind === 'paragraph')
    const headings = resolved.filter((block) => block.kind === 'heading')
    if (headings.length > 0) {
      const split = divisionsFromTree(treeFromHeadings(resolved))
      books = normalizeParsedBooks(split.books)
    }
    if (books.length === 0) {
      const paragraphs = resolved.filter((block) => block.kind === 'paragraph')
      if (paragraphs.length > 0) {
        books = normalizeParsedBooks([{ slug: 'c1', title: meta.title || titleFromFilename(filename), units: paragraphs }])
      }
    }
  }
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No readable chapters or paragraphs were found in this HTML file.')
  }
  const title = (edition.title || meta.title || titleFromFilename(filename)).trim()
  const author = (edition.author || meta.author || '').trim()
  const language = normalizeLanguage(edition.language || meta.language || 'eng')
  return {
    sourceFormat: 'html',
    title,
    author,
    language: language.code,
    languageName: language.name,
    setting: null,
    books,
    dividers,
    warnings,
  }
}

// --- TEI XML (.xml) ---------------------------------------------------------------------

function importTeiXml(bytes, filename) {
  const markup = decodeEditionText(bytes, { encoding: 'declared' })
  const warnings = []
  try {
    const parsed = parsePerseusTei(markup)
    const books = normalizeParsedBooks(parsed.books ?? [])
    if (books.length > 0) {
      const language = normalizeLanguage(parsed.edition?.language || 'eng')
      return {
        sourceFormat: 'xml',
        title: (parsed.edition?.title || titleFromFilename(filename)).trim(),
        author: (parsed.edition?.author || '').trim(),
        language: language.code,
        languageName: language.name,
        setting: null,
        books,
        dividers: parsed.dividers instanceof Map ? [...parsed.dividers.entries()] : [],
        warnings,
      }
    }
  } catch (error) {
    warnings.push(`Used general TEI chapter extractor (${error instanceof Error ? error.message : String(error)}).`)
  }

  const titleEl = xmlElements(markup, 'title')[0]
  const authorEl = xmlElements(markup, 'author')[0]
  const langMatch = markup.match(/\bxml:lang=["']([^"']+)["']/iu)
  const bodyEl = xmlElements(markup, 'body')[0]
  const bodyMarkup = bodyEl?.inner ?? markup
  const divs = xmlElements(bodyMarkup, 'div')
  const rawBooks = []
  if (divs.length > 0) {
    for (let index = 0; index < divs.length; index += 1) {
      const div = divs[index]
      const head = xmlElements(div.inner, 'head')[0]
      const paragraphs = [...xmlElements(div.inner, 'p'), ...xmlElements(div.inner, 'l')]
        .map((el) => stripXml(el.inner))
        .filter(Boolean)
      if (paragraphs.length === 0) continue
      rawBooks.push({
        slug: `c${rawBooks.length + 1}`,
        title: head ? stripXml(head.inner) : `Section ${rawBooks.length + 1}`,
        units: paragraphs.map((text) => ({ text })),
      })
    }
  }
  if (rawBooks.length === 0) {
    const paragraphs = [...xmlElements(bodyMarkup, 'p'), ...xmlElements(bodyMarkup, 'l')]
      .map((el) => stripXml(el.inner))
      .filter(Boolean)
    if (paragraphs.length > 0) {
      rawBooks.push({
        slug: 'c1',
        title: titleEl ? stripXml(titleEl.inner) : titleFromFilename(filename),
        units: paragraphs.map((text) => ({ text })),
      })
    }
  }
  const books = normalizeParsedBooks(rawBooks)
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No readable divisions or paragraphs were found in this TEI XML file.')
  }
  const language = normalizeLanguage(langMatch?.[1] || 'eng')
  return {
    sourceFormat: 'xml',
    title: (titleEl ? stripXml(titleEl.inner) : titleFromFilename(filename)).trim(),
    author: authorEl ? stripXml(authorEl.inner) : '',
    language: language.code,
    languageName: language.name,
    setting: null,
    books,
    dividers: [],
    warnings,
  }
}

// --- USFM (.usfm / .sfm) ----------------------------------------------------------------

function importUsfm(bytes, filename) {
  const source = decodeEditionText(bytes, { encoding: 'utf-8' })
  const parsed = parseUsfmBook(source)
  const bookTitle = parsed.title || parsed.book || titleFromFilename(filename)
  const rawBooks = []
  for (const chapter of parsed.chapters) {
    const units = chapter.verses
      .filter((verse) => verse.text && verse.text.trim().length > 0)
      .map((verse) => ({
        unit: String(verse.verse),
        text: verse.text.trim(),
        ...(verse.footnotes?.length > 0 ? { footnotes: verse.footnotes } : {}),
      }))
    if (units.length === 0) continue
    rawBooks.push({
      slug: `c${chapter.chapter}`,
      title: `${bookTitle} ${chapter.chapter}`,
      units,
    })
  }
  const books = normalizeParsedBooks(rawBooks)
  if (books.length === 0) {
    throw new CatalogError('empty-import', 'No USFM chapters or verses were found in this file.')
  }
  return {
    sourceFormat: 'usfm',
    title: bookTitle,
    author: '',
    language: 'eng',
    languageName: 'English',
    category: 'religions-and-scriptures',
    setting: null,
    books,
    dividers: [],
    warnings: [],
  }
}

// --- Prebuilt .minnexpack / .zip archives -----------------------------------------------

function readSafeArchiveMap(bytes) {
  let entries
  try {
    entries = listZipEntries(bytes, ARCHIVE_LIMITS)
  } catch (error) {
    throw new CatalogError('invalid-archive', `Could not open archive: ${error instanceof Error ? error.message : String(error)}`)
  }
  const nonDirEntries = entries.filter((entry) => !entry.name.endsWith('/'))
  if (nonDirEntries.length === 0) {
    throw new CatalogError('empty-import', 'This archive contains no files.')
  }
  for (const entry of nonDirEntries) {
    if (!isSafePackFilePath(entry.name)) {
      throw new CatalogError('unsafe-archive-path', `Archive contains an unsafe path: ${entry.name}.`)
    }
  }
  // Strip a common single top-level wrapper folder (e.g. `my-book/corpus.json`) if every entry shares it.
  const firstSegment = nonDirEntries[0].name.includes('/') ? nonDirEntries[0].name.split('/')[0] : null
  const sharedRoot = Boolean(
    firstSegment
    && isSafePackFilePath(firstSegment)
    && nonDirEntries.every((entry) => entry.name.startsWith(`${firstSegment}/`)),
  )
  const byPath = new Map()
  for (const entry of nonDirEntries) {
    const normalizedPath = sharedRoot ? stripArchiveRoot(entry.name) : entry.name
    if (!isSafePackFilePath(normalizedPath)) {
      throw new CatalogError('unsafe-archive-path', `Archive contains an unsafe path: ${entry.name}.`)
    }
    byPath.set(normalizedPath, entry)
  }
  return {
    has: (path) => byPath.has(path),
    paths: () => [...byPath.keys()],
    read: (path) => readZipEntry(bytes, byPath.get(path)),
  }
}

function importMinnexPackArchive(bytes, filename) {
  const archive = readSafeArchiveMap(bytes)
  const warnings = []

  // Case 1: Prebuilt `minnex.study-corpus/1` pack archive.
  if (archive.has('corpus.json')) {
    let manifest
    try {
      manifest = JSON.parse(archive.read('corpus.json').toString('utf8'))
    } catch (error) {
      throw new CatalogError('invalid-archive', `corpus.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
    const problems = validateStudyCorpusManifest(manifest)
    if (problems.length > 0) {
      throw new CatalogError('invalid-archive', `corpus.json is invalid: ${problems.join('; ')}.`)
    }
    const primaryEdition = manifest.editions[0]
    const editionFile = primaryEdition.file
    if (!editionFile || !archive.has(editionFile)) {
      throw new CatalogError('invalid-archive', `Archive is missing edition file "${editionFile ?? '(unnamed)'}".`)
    }
    const editionBytes = archive.read(editionFile)
    let parsedChapters
    if (editionFile.toLowerCase().endsWith('.json')) {
      parsedChapters = parseStudyChapters(editionBytes, {
        workId: manifest.workId,
        editionId: primaryEdition.id,
        title: manifest.title,
        author: manifest.author ?? manifest.authors?.[0] ?? '',
        language: primaryEdition.language ?? manifest.language ?? 'eng',
        setting: manifest.setting ?? null,
      })
    } else {
      const nested = parseLocalBookUpload({ filename: editionFile, bytes: editionBytes })
      parsedChapters = { books: nested.books, dividers: new Map(nested.dividers) }
    }

    let namesPack = null
    let namesBytes = null
    if (manifest.namesAsset) {
      if (!archive.has(manifest.namesAsset)) {
        throw new CatalogError('invalid-archive', `Archive is missing declared names asset "${manifest.namesAsset}".`)
      }
      namesBytes = archive.read(manifest.namesAsset)
      namesPack = readStudyNamePack(namesBytes)
    }

    const language = normalizeLanguage(manifest.language ?? primaryEdition.language ?? 'eng')
    const authors = Array.isArray(manifest.authors) && manifest.authors.length > 0
      ? manifest.authors
      : (manifest.author ? [manifest.author] : [])
    const startYear = manifest.setting?.startYear ?? manifest.setting?.startTick ?? null
    const endYear = manifest.setting?.endYear ?? manifest.setting?.endTick ?? null
    return {
      sourceFormat: 'minnexpack',
      suggestedId: manifest.workId,
      title: manifest.title,
      author: authors.join(', '),
      language: language.code,
      languageName: manifest.languageName ?? language.name,
      worldId: manifest.worldId ?? 'earth',
      category: manifest.category,
      summary: manifest.summary,
      setting: Number.isInteger(startYear) && Number.isInteger(endYear) ? { startYear, endYear } : null,
      books: normalizeParsedBooks(parsedChapters.books),
      dividers: parsedChapters.dividers instanceof Map ? [...parsedChapters.dividers.entries()] : [],
      namesPack,
      namesBytes,
      warnings,
    }
  }

  // Case 2: Archive of USFM files.
  const usfmFiles = archive.paths().filter((path) => /\.(?:usfm|sfm)$/iu.test(path)).sort()
  if (usfmFiles.length > 0) {
    const rawBooks = []
    for (const filePath of usfmFiles) {
      const single = importUsfm(archive.read(filePath), filePath)
      appendAll(rawBooks, single.books)
    }
    const books = normalizeParsedBooks(rawBooks)
    if (books.length === 0) throw new CatalogError('empty-import', 'No readable USFM chapters found in archive.')
    return {
      sourceFormat: 'usfm',
      title: titleFromFilename(filename),
      author: '',
      language: 'eng',
      languageName: 'English',
      category: 'religions-and-scriptures',
      setting: null,
      books,
      dividers: [],
      warnings,
    }
  }

  // Case 3: ZIP wrapping a single book file (.epub, .md, .txt, .html, .xml).
  const bookFile = archive.paths().find((path) => /\.(?:epub|md|markdown|txt|html|xhtml|htm|xml)$/iu.test(path))
  if (bookFile) {
    return parseLocalBookUpload({ filename: bookFile, bytes: archive.read(bookFile) })
  }

  throw new CatalogError('unsupported-format', 'This archive does not contain a Study pack (corpus.json) or supported book file.')
}

/**
 * Parses an uploaded local book or pack archive into normalized chapters and metadata without
 * touching disk. Used by both `POST /api/local-packs/preview` and `POST /api/local-packs/import`.
 */
export function parseLocalBookUpload({ filename = 'book.txt', bytes, metadata = {} }) {
  if (!Buffer.isBuffer(bytes)) {
    bytes = Buffer.from(bytes ?? [])
  }
  if (bytes.length === 0) {
    throw new CatalogError('empty-import', 'Choose a non-empty file to import.')
  }
  if (bytes.length > MAX_LOCAL_IMPORT_BYTES) {
    throw new CatalogError('payload-too-large', 'Local book imports are limited to 50 MB per file.', { status: 413 })
  }

  const format = detectSourceFormat(filename, bytes)
  let parsed
  switch (format) {
    case 'epub':
      parsed = importEpub(bytes, filename)
      break
    case 'md':
      parsed = importMarkdown(bytes, filename)
      break
    case 'txt':
      parsed = importPlainText(bytes, filename)
      break
    case 'html':
      parsed = importHtml(bytes, filename)
      break
    case 'xml':
      parsed = importTeiXml(bytes, filename)
      break
    case 'usfm':
      parsed = importUsfm(bytes, filename)
      break
    case 'minnexpack':
      parsed = importMinnexPackArchive(bytes, filename)
      break
    default:
      throw new CatalogError('unsupported-format', `Unsupported file format for "${filename}".`)
  }

  const title = typeof metadata.title === 'string' && metadata.title.trim().length > 0
    ? metadata.title.trim()
    : parsed.title
  const author = typeof metadata.author === 'string'
    ? metadata.author.trim()
    : (parsed.author ?? '')
  const language = metadata.language
    ? normalizeLanguage(metadata.language)
    : { code: parsed.language ?? 'eng', name: parsed.languageName ?? 'English' }
  const worldId = 'earth'
  const category = typeof metadata.category === 'string' && metadata.category.trim().length > 0
    ? metadata.category.trim()
    : (parsed.category ?? 'other-books')
  const summary = typeof metadata.summary === 'string' && metadata.summary.trim().length > 0
    ? metadata.summary.trim()
    : (parsed.summary ?? (author ? `Personal local copy by ${author}.` : 'Personal local copy stored privately on this device.'))

  let setting = parsed.setting ?? null
  if (metadata.setting === null) {
    setting = null
  } else if (metadata.setting && typeof metadata.setting === 'object') {
    const startYear = Number(metadata.setting.startYear)
    const endYear = Number(metadata.setting.endYear ?? metadata.setting.startYear)
    if (Number.isInteger(startYear) && Number.isInteger(endYear) && startYear <= endYear) {
      setting = { startYear, endYear }
    }
  }

  let totalUnits = 0
  let totalWords = 0
  const chapters = parsed.books.map((book) => {
    const unitsCount = book.units.length
    const wordsCount = book.units.reduce((sum, unit) => sum + wordCountOf(unit.text), 0)
    totalUnits += unitsCount
    totalWords += wordsCount
    const firstText = book.units[0]?.text ?? ''
    return {
      slug: book.slug,
      title: book.title,
      unitsCount,
      wordsCount,
      preview: firstText.length > 140 ? `${firstText.slice(0, 137).trimEnd()}…` : firstText,
    }
  })

  const baseSlug = slugifyIdentifier(metadata.id || parsed.suggestedId || title, 'book')
  const suggestedId = baseSlug.startsWith('local-') ? baseSlug : `local-${baseSlug}`

  return {
    suggestedId,
    sourceFormat: parsed.sourceFormat,
    filename: basename(String(filename ?? 'book')),
    title,
    author,
    language: language.code,
    languageName: language.name,
    worldId,
    category,
    summary,
    setting,
    chapters,
    totals: {
      chapters: chapters.length,
      units: totalUnits,
      words: totalWords,
    },
    hasNames: Boolean(parsed.namesPack),
    namesCounts: parsed.namesPack?.counts ?? null,
    warnings: parsed.warnings ?? [],
    books: parsed.books,
    dividers: parsed.dividers ?? [],
    namesBytes: parsed.namesBytes ?? null,
    corpusFormat: STUDY_CORPUS_FORMAT,
    chaptersFormat: STUDY_CHAPTERS_FORMAT,
  }
}
