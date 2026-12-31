// Moves saved references from the book's first home to the Work contract: The Three Musketeers
// was once its own corpus ("three-musketeers:prose:chapter-20.1") and is now a Work of the
// historical-literature corpus ("historical-literature:prose:three-musketeers/c20/u1"). Every note,
// highlight, list and reading place in the data folder moves once, file by file and atomically.
// A run that stops part way is finished by the next start: rewriting a moved file changes nothing.
// References to single-Work corpora need no move: their Work is the corpus.

import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { appendAll } from '../array-safe.mjs'
import { atomicWriteJson, atomicWriteText } from './safe-files.mjs'

const MIGRATION_MARKER = '.work-addresses-1'
const OLD_CORPUS_ID = 'three-musketeers'
const CORPUS_ID = 'historical-literature'
const WORK_ID = 'three-musketeers'
const DIVISION = '(chapter-\\d+|preface|epilogue)'
const OLD_ADDRESS = `three-musketeers:prose:${DIVISION}(?:\\.(\\d{1,4})(?:-(?:${DIVISION}\\.)?(\\d{1,4}))?)?`
const OLD_ADDRESS_RE = new RegExp(OLD_ADDRESS, 'gu')
const OLD_ADDRESS_ONLY_RE = new RegExp(`^${OLD_ADDRESS}$`, 'u')
const OLD_LINK_RE = /memex:reference\/three-musketeers\/([^/\s)]+)\/([^/\s)?]+)(?:\?([^\s)]*))?/gu

function division(value) {
  const chapter = value.match(/^chapter-(\d+)$/u)
  return chapter ? `c${chapter[1]}` : value
}

function moveAddress(book, unitStart, unitEnd) {
  const root = `${CORPUS_ID}:prose:${WORK_ID}/${division(book)}`
  if (unitStart === undefined) return root
  return unitEnd === undefined || unitEnd === unitStart ? `${root}/u${unitStart}` : `${root}/u${unitStart}-u${unitEnd}`
}

function moveAddresses(text) {
  return text.replace(OLD_ADDRESS_RE, (whole, book, unitStart, _endBook, unitEnd) => moveAddress(book, unitStart, unitEnd))
}

/** Rewrites the reference links in a note's text, and the links collected in its front matter. */
export function moveMarkdown(markdown) {
  const end = markdown.startsWith('---') ? markdown.indexOf('\n---', 3) : -1
  if (end === -1) return moveBody(markdown)
  const frontMatter = markdown.slice(0, end).replace(/^(\w+): ([[{].*)$/gmu, (line, key, value) => {
    try {
      return `${key}: ${JSON.stringify(moveJson(JSON.parse(value)))}`
    } catch {
      return line
    }
  })
  return `${frontMatter}${moveBody(markdown.slice(end))}`
}

function moveBody(markdown) {
  const links = markdown.replace(OLD_LINK_RE, (whole, start, end, query) => {
    const params = new URLSearchParams(query ?? '')
    const moved = new URLSearchParams({ work: WORK_ID })
    if (params.get('from')) moved.set('from', params.get('from'))
    const part = (value) => encodeURIComponent(moveAddresses(decodeURIComponent(value)))
    return `memex:reference/${CORPUS_ID}/${part(start)}/${part(end)}?${moved.toString()}`
  })
  return moveAddresses(links)
}

/** The address a Three Musketeers place had before it moved, for matching old file names. */
export function addressBeforeMove(address) {
  const match = address.match(/^historical-literature:prose:three-musketeers\/([a-z0-9-]+)(?:\/u(\d+)(?:-u(\d+))?)?$/u)
  if (!match) return null
  const chapter = match[1].match(/^c(\d+)$/u)
  const book = chapter ? `chapter-${chapter[1]}` : match[1]
  if (match[2] === undefined) return `${OLD_CORPUS_ID}:prose:${book}`
  const unit = `${OLD_CORPUS_ID}:prose:${book}.${match[2]}`
  return match[3] === undefined ? unit : `${unit}-${book}.${match[3]}`
}

/** Rewrites one parsed JSON value: every old address, and every record naming the old corpus. */
export function moveJson(value) {
  if (typeof value === 'string') return OLD_ADDRESS_ONLY_RE.test(value) ? moveAddresses(value) : value
  if (Array.isArray(value)) return value.map(moveJson)
  if (value === null || typeof value !== 'object') return value
  const moved = {}
  for (const [key, item] of Object.entries(value)) moved[key] = moveJson(item)
  if (moved.corpusId === OLD_CORPUS_ID) {
    moved.corpusId = CORPUS_ID
    moved.workId = WORK_ID
  }
  return moved
}

async function savedFiles(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if ((await lstat(path)).isSymbolicLink()) continue
    if (entry.isDirectory()) appendAll(files, await savedFiles(path))
    else if (entry.isFile() && /\.(?:json|md)$/u.test(entry.name)) files.push(path)
  }
  return files
}

/**
 * @param {{ library: string, preferences: string }} paths the data files (server/study-paths.mjs)
 * @returns {Promise<{ moved: number }>} how many files changed
 */
export async function migrateWorkAddresses(paths) {
  await mkdir(paths.library, { recursive: true })
  const marker = join(paths.library, MIGRATION_MARKER)
  try {
    await lstat(marker)
    return { moved: 0 }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  let moved = 0
  const files = await savedFiles(paths.library)
  try {
    await lstat(paths.preferences)
    files.push(paths.preferences)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  for (const file of files) {
    const text = await readFile(file, 'utf8')
    if (!text.includes(OLD_CORPUS_ID)) continue
    if (file.endsWith('.md')) {
      const next = moveMarkdown(text)
      if (next !== text) {
        await atomicWriteText(file, next)
        moved += 1
      }
      continue
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      // A file that does not parse is left for its own store to report, untouched.
      continue
    }
    const next = moveJson(parsed)
    if (JSON.stringify(next) !== JSON.stringify(parsed)) {
      await atomicWriteJson(file, next)
      moved += 1
    }
  }
  await writeFile(marker, '')
  return { moved }
}
