// Text as an edition's files carry it: the character encoding a file declares, and the named and
// numbered character references of HTML and XML. Shared by every chaptered-prose format.

import { HTML_ENTITIES, LEGACY_ENTITY_NAMES } from './html-entities.mjs'

// What a numbered reference in the C1 range means in a web page: the Windows-1252 character a
// typist meant (&#151; is an em dash), as the HTML Standard reads it.
const WINDOWS_1252_C1 = new Map([
  [0x80, '€'], [0x82, '‚'], [0x83, 'ƒ'], [0x84, '„'], [0x85, '…'], [0x86, '†'], [0x87, '‡'], [0x88, 'ˆ'],
  [0x89, '‰'], [0x8a, 'Š'], [0x8b, '‹'], [0x8c, 'Œ'], [0x8e, 'Ž'], [0x91, '‘'], [0x92, '’'], [0x93, '“'],
  [0x94, '”'], [0x95, '•'], [0x96, '–'], [0x97, '—'], [0x98, '˜'], [0x99, '™'], [0x9a, 'š'], [0x9b, '›'],
  [0x9c, 'œ'], [0x9e, 'ž'], [0x9f, 'Ÿ'],
])

function numberedCharacter(digits, radix, entity) {
  const codePoint = Number.parseInt(digits, radix)
  if (!Number.isSafeInteger(codePoint) || codePoint > 0x10ffff) return entity
  if (WINDOWS_1252_C1.has(codePoint)) return WINDOWS_1252_C1.get(codePoint)
  if (codePoint === 0 || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return '�'
  return String.fromCodePoint(codePoint)
}

/**
 * Every named reference of the HTML Standard (2,125 names, case as the standard writes them),
 * the older names a page may leave without their semicolon, and numbered references. A name the
 * standard does not know stays as printed, so nothing is silently dropped.
 */
export function decodeEntities(value) {
  return value.replace(/&(?:#[xX]([0-9a-fA-F]{1,8});?|#(\d{1,8});?|([A-Za-z][A-Za-z0-9]{1,31});|([A-Za-z][A-Za-z0-9]{1,31})(?![A-Za-z0-9=;]))/gu, (entity, hex, decimal, named, bare) => {
    if (hex) return numberedCharacter(hex, 16, entity)
    if (decimal) return numberedCharacter(decimal, 10, entity)
    if (named) return HTML_ENTITIES.get(named) ?? HTML_ENTITIES.get(named.toLowerCase()) ?? entity
    return LEGACY_ENTITY_NAMES.has(bare) ? HTML_ENTITIES.get(bare) : entity
  })
}

// The labels a file may declare, mapped to what TextDecoder knows. Latin-1 as a declaration means
// Windows-1252 on the web, and Project Gutenberg's "ISO-8859-1" files use its quotes and dashes.
function decoderLabel(declared) {
  const label = String(declared ?? '').trim().toLowerCase().replace(/^["']|["']$/gu, '')
  if (label === 'utf8' || label === 'utf-8') return 'utf-8'
  if (label === 'latin1' || label === 'iso-8859-1' || label === 'iso8859-1' || label === 'us-ascii' || label === 'ascii') return 'windows-1252'
  return label
}

// The encoding a file names for itself: a byte-order mark, an XML declaration, an HTML meta tag,
// or the "Character set encoding:" line of a Project Gutenberg header.
export function declaredEncoding(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  const head = bytes.subarray(0, 4096).toString('latin1')
  const declared = head.match(/<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/iu)?.[1]
    ?? head.match(/<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/iu)?.[1]
    ?? head.match(/^Character set encoding:\s*([\w-]+)/imu)?.[1]
  return declared ? decoderLabel(declared) : null
}

const REPLACEMENT_BYTES = Buffer.from('�', 'utf8')

function countOccurrences(bytes, needle) {
  let count = 0
  for (let index = bytes.indexOf(needle); index !== -1; index = bytes.indexOf(needle, index + needle.length)) count += 1
  return count
}

/**
 * Decode a file as its edition says. `encoding` is a label TextDecoder knows ("utf8", "latin1",
 * "windows-1256", "gb18030") or "declared", which reads the file's own declaration and falls
 * back to UTF-8. Decoding is not strict, but it is checked: a byte sequence the encoding cannot
 * read becomes U+FFFD, and more of those than the edition's reviewed `damagedCharacters` (none by
 * default) stops the parse, so a damaged or wrongly labelled file never reads on as a book.
 */
export function decodeEditionText(bytes, { encoding = 'utf8', damagedCharacters = 0 } = {}) {
  // "latin1" named by an edition row is ISO-8859-1 byte for byte, as its reviewed counts were made.
  if (encoding === 'latin1') return bytes.toString('latin1')
  const label = encoding === 'declared' ? declaredEncoding(bytes) ?? 'utf-8' : decoderLabel(encoding)
  let decoder
  try {
    decoder = new TextDecoder(label)
  } catch {
    throw new Error(`The encoding ${encoding} is not one this release can read.`)
  }
  const text = decoder.decode(bytes)
  const printed = decoder.encoding === 'utf-8' ? countOccurrences(bytes, REPLACEMENT_BYTES) : 0
  let replaced = -printed
  for (let index = text.indexOf('�'); index !== -1; index = text.indexOf('�', index + 1)) replaced += 1
  if (replaced > damagedCharacters) {
    throw new Error(`${replaced} byte sequence${replaced === 1 ? '' : 's'} cannot be read as ${decoder.encoding}; the reviewed edition allows ${damagedCharacters}.`)
  }
  return text.replace(/^﻿/u, '')
}
