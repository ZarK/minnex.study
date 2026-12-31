// The Note editor's document model. CommonMark is the canonical body of a Note; the editor
// shows it as rich text and writes it back as Markdown. Only a documented safe subset is ever
// turned into markup (docs/M6-notes-links-and-highlights.md, "Trust and safety of authored
// content"): everything else in a body is shown and kept as literal text, never executed.
//
// Two custom constructs ride inside plain CommonMark:
//   [label](memex:…)                           a confirmed link to a typed target
//   <mark data-highlighter="ULID">text</mark>  Note text marked with a Highlighter
//
// The pure rules for typing a link (where `[[` opens the picker, where a chip may land) and
// for telling when the set of linked things changed live here too, so they can be tested
// without a browser (tests/note-editor-links.test.mjs).

import { targetKey, uriToTarget, type NoteTarget, type NoteTargetKind } from '../../domain/notes'

const HIGHLIGHTER_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/
// Private-use sentinels fence already-rendered fragments while the rest of a line is escaped.
const OPEN = String.fromCharCode(0xe000)
const CLOSE = String.fromCharCode(0xe001)
const NBSP_PATTERN = new RegExp(String.fromCharCode(0xa0), 'g')
const SLOT_PATTERN = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g')
// The confirmed links of a body, as written: `[label](minnex:…)` or legacy `[label](memex:…)`,
// never an escaped bracket.
const NOTE_LINK_PATTERN = /(?<!\\)\[((?:[^\]\\]|\\.)*)\]\(((?:minnex|memex):[^)\s]+)\)/g

// Accepts both `minnex:` and legacy `memex:` URIs seamlessly.
export function parseNoteLinkUri(uri: string): NoteTarget | null {
  if (!uri.startsWith('minnex:') && !uri.startsWith('memex:')) return null
  const normalized = uri.startsWith('minnex:') ? `memex:${uri.slice('minnex:'.length)}` : uri
  return uriToTarget(normalized)
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function safeExternalHref(href: string): string | null {
  return /^(https?:|mailto:)/i.test(href) ? href : null
}

// --- chips ------------------------------------------------------------------------------

// The kinds of person, place, or group a chip names with its own glyph (src/styles.css,
// `.note-link[data-entity-kind]`). Any other kind keeps the neutral name glyph.
export const CHIP_ENTITY_KINDS = ['person', 'place', 'group', 'event', 'period'] as const
export type ChipEntityKind = typeof CHIP_ENTITY_KINDS[number]

export function chipEntityKind(entityKind: string | null | undefined): ChipEntityKind | null {
  return entityKind && (CHIP_ENTITY_KINDS as readonly string[]).includes(entityKind) ? entityKind as ChipEntityKind : null
}

// A chip names what it links by a glyph, never by color: the target kind always, and for a
// person, place, or group link also its kind from the connections data, once known.
export function noteLinkMarkup(uri: string, label: string, kind: NoteTargetKind, entityKind?: string | null): string {
  const named = kind === 'entity' ? chipEntityKind(entityKind) : null
  const entityAttribute = named ? ` data-entity-kind="${named}"` : ''
  return `<a class="note-link" data-memex="${escapeHtml(uri)}" data-kind="${kind}"${entityAttribute} contenteditable="false" href="#" draggable="false">${escapeHtml(label)}</a>`
}

// --- the links of a body ----------------------------------------------------------------

// The `minnex:` / `memex:` destinations of a body's confirmed links, in text order, once each.
// Links inside code are text, exactly as the server reads them (server/notes/note-format.mjs).
export function noteLinkUris(markdown: string): string[] {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, (block) => ' '.repeat(block.length)).replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length))
  const seen = new Set<string>()
  const uris: string[] = []
  for (const match of withoutCode.matchAll(NOTE_LINK_PATTERN)) {
    const target = parseNoteLinkUri(match[2])
    if (!target) continue
    const key = targetKey(target)
    if (seen.has(key)) continue
    seen.add(key)
    uris.push(match[2])
  }
  return uris
}

// One string per set of linked things, whatever their order or labels: what a note links
// changed exactly when this changed. Hosts reload a note's resolved links only then, never
// on a save that only changed words.
export function linkSetSignature(markdown: string): string {
  return noteLinkUris(markdown)
    .map((uri) => parseNoteLinkUri(uri))
    .filter((target) => target !== null)
    .map((target) => targetKey(target))
    .sort()
    .join('\n')
}

// What a newer saved version adds to the text an editor last saved, when it only adds lines at
// the end (what "Add to note" writes): the added Markdown, '' when the text is the same, or
// null when the text changed anywhere else. Trailing whitespace never counts as a change.
export function appendedTail(savedMarkdown: string, incomingMarkdown: string): string | null {
  const known = savedMarkdown.replace(/\s+$/, '')
  const next = incomingMarkdown.replace(/\s+$/, '')
  if (!next.startsWith(known)) return null
  const tail = next.slice(known.length)
  // Appended lines always start a new block; a change at the end of the last line is an edit.
  if (known.length > 0 && tail.length > 0 && !/^[ \t]*\n/.test(tail)) return null
  return tail
}

// The few parts of a DOM element joinAppendedList touches.
interface ListElementLike {
  tagName: string
  firstChild: unknown
  previousElementSibling: ListElementLike | null
  appendChild: (child: never) => unknown
  remove: () => void
}

// Added lines that open with a list right after the list the body already ends with join that
// list, as the saved Markdown reads once the note opens again: one list, never a run of
// one-item lists with gaps between them. `first` is the first element the added lines made.
export function joinAppendedList(first: ListElementLike | null): void {
  if (!first || (first.tagName !== 'UL' && first.tagName !== 'OL')) return
  const previous = first.previousElementSibling
  if (!previous || previous.tagName !== first.tagName) return
  while (first.firstChild) previous.appendChild(first.firstChild as never)
  first.remove()
}

// --- typing a link ----------------------------------------------------------------------

function isWordCharacter(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(character)
}

// `[[` opens the link picker only at the start of a word: after the start of the line, a
// space, or punctuation. Typed right after letters ("a[[b") it is just text, so a chip can
// never be pushed into the middle of a word. `textBeforeCaret` is the block's text up to the
// caret, ending with what was just typed.
export function endsWithLinkTrigger(textBeforeCaret: string): boolean {
  if (!textBeforeCaret.endsWith('[[')) return false
  const before = textBeforeCaret.slice(0, -2)
  return !isWordCharacter(before.at(-1))
}

export interface LinkSpacing {
  // A space must separate the chip from the word it follows.
  spaceBefore: boolean
  // A space must follow the chip: to keep it apart from the next word, or, at the end of the
  // text, to give the caret somewhere to go after it.
  spaceAfter: boolean
}

// The spaces a chip needs between the character before it and the character after it
// (undefined at either end of the text).
export function linkSpacing(previous: string | undefined, next: string | undefined): LinkSpacing {
  return { spaceBefore: isWordCharacter(previous), spaceAfter: next === undefined || isWordCharacter(next) }
}

function joinsWord(text: string, index: number): boolean {
  return isWordCharacter(text[index])
    || (/['’-]/.test(text[index] ?? '') && isWordCharacter(text[index - 1]) && isWordCharacter(text[index + 1]))
}

// Where a link inserted at a caret lands so it never splits a word: a caret inside a word
// moves to the end of that word (apostrophes and hyphens inside a name, as in "d'Artagnan",
// belong to it).
export function linkInsertionPoint(text: string, offset: number): { offset: number } & LinkSpacing {
  let position = Math.max(0, Math.min(offset, text.length))
  if (position > 0 && joinsWord(text, position - 1) && joinsWord(text, position)) {
    while (position < text.length && joinsWord(text, position)) position += 1
  }
  return { offset: position, ...linkSpacing(text[position - 1], text[position]) }
}

// A selection a link will replace grows to whole words, so its chip never starts or ends
// inside one. Offsets are into `text`; `end` is exclusive.
export function wholeWordSpan(text: string, start: number, end: number): { start: number; end: number } {
  let from = Math.max(0, Math.min(start, text.length))
  let to = Math.max(from, Math.min(end, text.length))
  while (from > 0 && joinsWord(text, from - 1) && joinsWord(text, from)) from -= 1
  while (to < text.length && to > 0 && joinsWord(text, to - 1) && joinsWord(text, to)) to += 1
  return { start: from, end: to }
}

// --- Markdown -> editor markup -----------------------------------------------------------

function renderInline(source: string): string {
  const slots: string[] = []
  const hold = (markup: string) => `${OPEN}${slots.push(markup) - 1}${CLOSE}`
  let text = source.split(OPEN).join('').split(CLOSE).join('')

  text = text.replace(/`([^`\n]+)`/g, (_match, code: string) => hold(`<code>${escapeHtml(code)}</code>`))
  text = text.replace(/<mark data-highlighter="([^"]*)">([\s\S]*?)<\/mark>/g, (match, id: string, inner: string) =>
    HIGHLIGHTER_ID_PATTERN.test(id) ? hold(`<mark data-highlighter="${id}">${renderInline(inner)}</mark>`) : match)
  // An opening bracket that is itself escaped is prose, never the start of a link.
  text = text.replace(/(?<!\\)\[((?:[^\]\\]|\\.)*)\]\(([^)\s]+)\)/g, (match, rawLabel: string, destination: string) => {
    const label = rawLabel.replace(/\\(.)/g, '$1')
    const target = parseNoteLinkUri(destination)
    if (target) return hold(noteLinkMarkup(destination, label, target.kind))
    const href = safeExternalHref(destination)
    return href ? hold(`<a href="${escapeHtml(href)}" rel="noreferrer noopener" target="_blank">${escapeHtml(label)}</a>`) : match
  })
  // A backslash before any ASCII punctuation makes it literal (CommonMark): the headings a
  // capture writes escape characters such as "-" and ".", and the reader sees them plain.
  text = text.replace(/\\([!-/:-@[-`{-~])/g, (_match, character: string) => hold(escapeHtml(character)))
  text = text.replace(/\\\n| {2,}\n/g, () => hold('<br>'))

  text = escapeHtml(text).replace(/\n/g, ' ')
  text = text.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>')
  text = text.replace(/(^|[^_\w])_(?=[^\s_])([^_]*?[^\s_])_(?![_\w])/g, '$1<em>$2</em>')

  let restored = text
  // Slots can nest (a link inside a mark), so restore until none remain.
  for (let pass = 0; pass < 4 && restored.includes(OPEN); pass += 1) {
    restored = restored.replace(SLOT_PATTERN, (_match, index: string) => slots[Number(index)] ?? '')
  }
  return restored
}

export function markdownToEditorHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  let index = 0
  const isBlank = (line: string | undefined) => line === undefined || line.trim().length === 0
  const listItem = (line: string) => /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line)
  // A list goes on only with the same bullet character, or the same ordered delimiter.
  const listMarker = (line: string) => /^\s{0,3}(?:([-*+])|\d{1,9}([.)]))/.exec(line)?.slice(1).find(Boolean) ?? null
  const startsBlock = (line: string) => /^(#{1,3}\s|>|```)/.test(line) || listItem(line) !== null

  while (index < lines.length) {
    const line = lines[index]
    if (isBlank(line)) { index += 1; continue }

    if (line.startsWith('```')) {
      const code: string[] = []
      index += 1
      while (index < lines.length && !lines[index].startsWith('```')) { code.push(lines[index]); index += 1 }
      index += 1
      blocks.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    const heading = /^(#{1,3})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      const level = heading[1].length
      blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      index += 1
      continue
    }
    if (line.startsWith('>')) {
      const quoted: string[] = []
      while (index < lines.length && lines[index].startsWith('>')) { quoted.push(lines[index].replace(/^>\s?/, '')); index += 1 }
      blocks.push(`<blockquote>${quoted.join('\n').split(/\n\s*\n/).map((part) => `<p>${renderInline(part)}</p>`).join('')}</blockquote>`)
      continue
    }
    if (listItem(line)) {
      const ordered = /^\s{0,3}\d/.test(line)
      const marker = listMarker(line)
      const items: string[] = []
      while (index < lines.length) {
        const item = listItem(lines[index])
        if (!item || listMarker(lines[index]) !== marker) {
          // Items of one list may stand apart with blank lines between them (CommonMark):
          // they stay one list, not a run of one-item lists with gaps between them.
          let next = index
          while (next < lines.length && isBlank(lines[next])) next += 1
          if (next > index && next < lines.length && listItem(lines[next]) && listMarker(lines[next]) === marker) {
            index = next
            continue
          }
          break
        }
        items.push(`<li>${renderInline(item[1])}</li>`)
        index += 1
      }
      blocks.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
      continue
    }
    const paragraph: string[] = []
    while (index < lines.length && !isBlank(lines[index]) && (paragraph.length === 0 || !startsBlock(lines[index]))) {
      paragraph.push(lines[index])
      index += 1
    }
    blocks.push(`<p>${renderInline(paragraph.join('\n'))}</p>`)
  }
  return blocks.join('')
}

// --- editor markup -> Markdown -----------------------------------------------------------

function escapeLabel(label: string): string {
  return label.replace(/([\[\]\\])/g, '\\$1')
}

// Literal brackets in prose are escaped on the way out, so text the reader typed (a stray
// `[[`) can never fuse with the label of a link that follows it. A literal backslash is
// escaped too, so it never turns the character after it into an escape on the way back in.
function escapeProse(text: string): string {
  return text.replace(/([\\\[\]])/g, '\\$1')
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeProse((node.textContent ?? '').replace(NBSP_PATTERN, ' ').replace(/\n/g, ' '))
  if (!(node instanceof HTMLElement)) return ''
  const children = () => Array.from(node.childNodes).map(inlineMarkdown).join('')
  // Emphasis markers must hug their text, so surrounding spaces move outside them.
  const wrap = (marker: string) => {
    const inner = children()
    const trimmed = inner.trim()
    if (trimmed.length === 0) return inner
    const lead = inner.slice(0, inner.length - inner.trimStart().length)
    const trail = inner.slice(inner.trimEnd().length)
    return `${lead}${marker}${trimmed}${marker}${trail}`
  }
  switch (node.tagName) {
    case 'BR':
      return '\\\n'
    case 'STRONG':
    case 'B':
      return wrap('**')
    case 'EM':
    case 'I':
      return wrap('*')
    case 'CODE':
      return `\`${node.textContent ?? ''}\``
    case 'MARK': {
      const id = node.dataset.highlighter ?? ''
      return HIGHLIGHTER_ID_PATTERN.test(id) ? `<mark data-highlighter="${id}">${children()}</mark>` : children()
    }
    case 'A': {
      const label = escapeLabel((node.textContent ?? '').replace(NBSP_PATTERN, ' '))
      const uri = node.dataset.memex ?? node.dataset.minnex
      if (uri && parseNoteLinkUri(uri)) return `[${label}](${uri})`
      const href = safeExternalHref(node.getAttribute('href') ?? '')
      return href ? `[${label}](${href})` : label
    }
    default:
      return children()
  }
}

// A browser leaves a trailing <br> in an otherwise finished block; it is layout, not a
// hard break the reader typed.
function tidyInline(markdown: string): string {
  return markdown.replace(/[ \t]+\n/g, '\n').replace(/(?:\\\n\s*)+$/, '').trim()
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL', 'BLOCKQUOTE', 'PRE'])

function blockMarkdown(element: HTMLElement): string {
  const inline = () => tidyInline(inlineMarkdown(element))
  switch (element.tagName) {
    case 'H1':
      return `# ${inline()}`
    case 'H2':
      return `## ${inline()}`
    case 'H3':
      return `### ${inline()}`
    case 'UL':
    case 'OL': {
      const ordered = element.tagName === 'OL'
      return Array.from(element.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement && child.tagName === 'LI')
        .map((item, position) => `${ordered ? `${position + 1}.` : '-'} ${tidyInline(inlineMarkdown(item))}`)
        .join('\n')
    }
    case 'BLOCKQUOTE': {
      const parts = Array.from(element.childNodes).some((child) => child instanceof HTMLElement && BLOCK_TAGS.has(child.tagName))
        ? rootBlocks(element)
        : [inline()]
      return parts.filter((part) => part.length > 0).map((part) => part.split('\n').map((line) => `> ${line}`).join('\n')).join('\n>\n')
    }
    case 'PRE':
      return `\`\`\`\n${(element.textContent ?? '').replace(/\n$/, '')}\n\`\`\``
    default:
      // A div that itself wraps blocks (the browser nests them when pasting) flattens.
      if (Array.from(element.children).some((child) => BLOCK_TAGS.has(child.tagName))) return rootBlocks(element).join('\n\n')
      return inline()
  }
}

function rootBlocks(root: HTMLElement): string[] {
  const blocks: string[] = []
  let loose: Node[] = []
  const flushLoose = () => {
    if (loose.length === 0) return
    const text = tidyInline(loose.map(inlineMarkdown).join(''))
    if (text.length > 0) blocks.push(text)
    loose = []
  }
  for (const child of Array.from(root.childNodes)) {
    if (child instanceof HTMLElement && BLOCK_TAGS.has(child.tagName)) {
      flushLoose()
      const markdown = blockMarkdown(child)
      if (markdown.length > 0) blocks.push(markdown)
    } else {
      loose.push(child)
    }
  }
  flushLoose()
  return blocks
}

export function editorToMarkdown(root: HTMLElement): string {
  const blocks = rootBlocks(root)
  return blocks.length === 0 ? '' : `${blocks.join('\n\n')}\n`
}

// Pasted rich text is reduced to the same safe subset the editor itself produces: structure
// and emphasis survive, every attribute, style, script, image, and embed is dropped.
const PASTE_INLINE = new Set(['STRONG', 'B', 'EM', 'I', 'CODE', 'BR'])
const PASTE_BLOCK = new Set(['P', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE'])
const PASTE_DROPPED = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IMG', 'VIDEO', 'AUDIO', 'LINK', 'META', 'HEAD', 'TITLE'])

export function sanitizePastedHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const clean = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent ?? '')
    if (!(node instanceof HTMLElement) || PASTE_DROPPED.has(node.tagName)) return ''
    const inner = Array.from(node.childNodes).map(clean).join('')
    const tag = node.tagName
    if (tag === 'BR') return '<br>'
    if (tag === 'A') {
      const href = safeExternalHref(node.getAttribute('href') ?? '')
      return href ? `<a href="${escapeHtml(href)}" rel="noreferrer noopener" target="_blank">${inner}</a>` : inner
    }
    if (tag === 'H4' || tag === 'H5' || tag === 'H6') return `<h3>${inner}</h3>`
    if (tag === 'DIV') return inner.trim().length > 0 ? `<p>${inner}</p>` : ''
    if (PASTE_INLINE.has(tag) || PASTE_BLOCK.has(tag)) return `<${tag.toLowerCase()}>${inner}</${tag.toLowerCase()}>`
    return inner
  }
  return Array.from(parsed.body.childNodes).map(clean).join('')
}
