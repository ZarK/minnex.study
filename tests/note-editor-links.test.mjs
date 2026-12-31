// The pure rules of linking inside the Note editor (src/components/notes/note-markdown.ts):
// where `[[` opens the link picker, where a chip may land so it never splits a word, what a
// chip carries so it shows the glyph of its kind, which links a body holds, and when the set
// of linked things changed. Runs the TypeScript module directly under Node's type stripping,
// with extensionless relative imports resolved to .ts.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'

const resolveTsExtensionsLoader = `
export async function resolve(specifier, context, nextResolve) {
  const lastSegment = specifier.slice(specifier.lastIndexOf('/') + 1)
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !lastSegment.includes('.')) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const {
  CHIP_ENTITY_KINDS,
  appendedTail,
  chipEntityKind,
  endsWithLinkTrigger,
  joinAppendedList,
  linkInsertionPoint,
  linkSetSignature,
  linkSpacing,
  markdownToEditorHtml,
  noteLinkMarkup,
  noteLinkUris,
  wholeWordSpan,
} = await import('../src/components/notes/note-markdown.ts')

// Pinned real records: Genesis 2:14 (the Hiddekel and the Euphrates) and 2:10 in the
// installed Bible, the TIPNR records of Abraham (a person) and Eden (a place), and the world
// map's Alexandria settlement.
const GENESIS_2_14 = 'memex:reference/bible/bible%3Aosis%3AGEN.2.14/bible%3Aosis%3AGEN.2.14'
const GENESIS_2_10 = 'memex:reference/bible/bible%3Aosis%3AGEN.2.10/bible%3Aosis%3AGEN.2.10'
const ABRAHAM = 'memex:entity/tipnr%3AAbraham%40Gen.11.26-1Pe'
const EDEN = 'memex:entity/tipnr%3AEden%40Gen.2.8-Jol'
const ALEXANDRIA_CITY = 'memex:feature/city/settlement%3Aalexandria?label=Alexandria&year=117'

test('[[ opens the picker only at the start of a word', () => {
  assert.equal(endsWithLinkTrigger('[['), true, 'at the start of a line')
  assert.equal(endsWithLinkTrigger('The river [['), true, 'after a space')
  assert.equal(endsWithLinkTrigger('the rivers ([['), true, 'after punctuation')
  assert.equal(endsWithLinkTrigger('Hiddekel[['), false, 'never right after letters')
  assert.equal(endsWithLinkTrigger('Genesis 2[['), false, 'never right after digits')
  assert.equal(endsWithLinkTrigger('Tréville[['), false, 'letters with accents are letters')
  assert.equal(endsWithLinkTrigger('The river ['), false, 'one bracket is just a bracket')
  assert.equal(endsWithLinkTrigger('[[ and more'), false, 'only what was just typed counts')
})

test('a link at a caret inside a word lands after the word', () => {
  // "Jeru|salem": the chip goes after "Jerusalem", separated by a space.
  const text = 'by Jerusalem now'
  assert.deepEqual(linkInsertionPoint(text, 7), { offset: 12, spaceBefore: true, spaceAfter: false })
  // A name with an apostrophe is one word.
  assert.deepEqual(linkInsertionPoint("d'Artagnan", 1), { offset: 10, spaceBefore: true, spaceAfter: true })
  // Between words nothing moves: before a word the chip needs a space after it.
  assert.deepEqual(linkInsertionPoint('see Eden', 4), { offset: 4, spaceBefore: false, spaceAfter: true })
  // Right after a word, a space keeps the chip apart from it.
  assert.deepEqual(linkInsertionPoint('see Eden', 8), { offset: 8, spaceBefore: true, spaceAfter: true })
  // At the very start of the text the chip leads.
  assert.deepEqual(linkInsertionPoint('Eden', 0), { offset: 0, spaceBefore: false, spaceAfter: true })
  // A hyphen between words joins them; a hyphen at a word's end does not.
  assert.equal(linkInsertionPoint('Beth-eden', 2).offset, 9)
  assert.equal(linkInsertionPoint('Beth- eden', 2).offset, 4)
})

test('spacing around a chip keeps it apart from words, not from punctuation', () => {
  assert.deepEqual(linkSpacing(undefined, undefined), { spaceBefore: false, spaceAfter: true })
  assert.deepEqual(linkSpacing('(', ')'), { spaceBefore: false, spaceAfter: false })
  assert.deepEqual(linkSpacing('n', 'a'), { spaceBefore: true, spaceAfter: true })
  assert.deepEqual(linkSpacing(' ', ' '), { spaceBefore: false, spaceAfter: false })
})

test('selected words widen to whole words before they become a chip', () => {
  const text = 'the Jerusalem road'
  assert.deepEqual(wholeWordSpan(text, 6, 10), { start: 4, end: 13 })
  assert.deepEqual(wholeWordSpan(text, 4, 13), { start: 4, end: 13 })
  assert.deepEqual(wholeWordSpan(text, 3, 13), { start: 3, end: 13 }, 'a leading space stays as selected')
})

test('a chip carries its target kind, and a person, place, or group its own kind', () => {
  const place = noteLinkMarkup(EDEN, 'Eden', 'entity', 'place')
  assert.match(place, /data-kind="entity"/)
  assert.match(place, /data-entity-kind="place"/)
  assert.match(noteLinkMarkup(ABRAHAM, 'Abraham', 'entity', 'person'), /data-entity-kind="person"/)
  assert.doesNotMatch(noteLinkMarkup(ABRAHAM, 'Abraham', 'entity'), /data-entity-kind/, 'unknown until the links resolve')
  assert.doesNotMatch(noteLinkMarkup(ABRAHAM, 'Abraham', 'entity', 'work'), /data-entity-kind/, 'kinds without a glyph keep the neutral one')
  assert.doesNotMatch(noteLinkMarkup(GENESIS_2_14, 'Genesis 2:14', 'reference', 'place'), /data-entity-kind/, 'only names carry a name kind')
  assert.match(noteLinkMarkup(ALEXANDRIA_CITY, 'Alexandria · 117 CE', 'feature'), /data-kind="feature"/)
  assert.equal(chipEntityKind('group'), 'group')
  assert.equal(chipEntityKind(undefined), null)
})

test('every chip kind has its own glyph in the stylesheet', async () => {
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8')
  for (const kind of ['reference', 'note', 'highlight', 'entity', 'feature']) {
    assert.match(styles, new RegExp(`\\.note-link\\[data-kind='${kind}'\\]\\s*\\{\\s*--note-link-glyph`), `a glyph for ${kind} links`)
  }
  for (const kind of CHIP_ENTITY_KINDS) {
    assert.match(styles, new RegExp(`\\.note-link\\[data-kind='entity'\\]\\[data-entity-kind='${kind}'\\]`), `a glyph for a ${kind}`)
  }
  // A place never wears the person glyph again: its rule names its own image.
  const rule = (selector) => {
    const start = styles.indexOf(selector)
    return styles.slice(start, styles.indexOf('}', start))
  }
  assert.notEqual(rule("[data-entity-kind='place']"), rule("[data-entity-kind='person']"))
})

test('the body is read back into chips of the right kind', () => {
  const html = markdownToEditorHtml(`Rivers of Eden\n\n- [Genesis 2:14](${GENESIS_2_14})\n- [Alexandria · 117 CE](${ALEXANDRIA_CITY})`)
  assert.match(html, /<li><a class="note-link" data-memex="memex:reference\/[^"]+" data-kind="reference"/)
  assert.match(html, /data-kind="feature"[^>]*>Alexandria · 117 CE<\/a>/)
})

test('list items with blank lines between them read back as one list', () => {
  const spaced = markdownToEditorHtml(`Moved here\n\n- [Genesis 2:14](${GENESIS_2_14})\n\n- [Genesis 2:10](${GENESIS_2_10})\n\n\n- [Abraham](${ABRAHAM})`)
  assert.equal(spaced.match(/<ul>/g)?.length, 1)
  assert.equal(spaced.match(/<li>/g)?.length, 3)
  // A paragraph between them, or another bullet character, starts a new list (CommonMark).
  assert.equal(markdownToEditorHtml(`- [Genesis 2:14](${GENESIS_2_14})\n\nBetween.\n\n- [Abraham](${ABRAHAM})`).match(/<ul>/g)?.length, 2)
  assert.equal(markdownToEditorHtml(`- [Genesis 2:14](${GENESIS_2_14})\n\n* [Abraham](${ABRAHAM})`).match(/<ul>/g)?.length, 2)
  assert.match(markdownToEditorHtml('1. One\n\n2. Two'), /^<ol><li>One<\/li><li>Two<\/li><\/ol>$/)
})

// A small stand-in for the editor's body: elements with a tag and children, enough to watch
// added lines join the list the body ends with.
function element(tagName, children = []) {
  const node = {
    tagName,
    parent: null,
    children: [],
    get firstChild() { return this.children[0] ?? null },
    get previousElementSibling() { const siblings = this.parent?.children ?? []; return siblings[siblings.indexOf(this) - 1] ?? null },
    appendChild(child) { child.parent?.children.splice(child.parent.children.indexOf(child), 1); child.parent = this; this.children.push(child); return child },
    remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); this.parent = null },
  }
  for (const child of children) node.appendChild(child)
  return node
}

test('passages added to an open note join the list it ends with', () => {
  // "Passages:" then Genesis 2:1, with Genesis 2:4 added from Reading while the note is docked.
  const kept = element('UL', [element('LI')])
  const added = element('UL', [element('LI')])
  const body = element('DIV', [element('P'), kept, added])
  joinAppendedList(added)
  assert.deepEqual(body.children.map((child) => child.tagName), ['P', 'UL'])
  assert.equal(kept.children.length, 2)
  // A numbered list after bullets, or a list after a paragraph, stays its own block.
  const numbered = element('OL', [element('LI')])
  const other = element('DIV', [element('UL', [element('LI')]), numbered])
  joinAppendedList(numbered)
  assert.deepEqual(other.children.map((child) => child.tagName), ['UL', 'OL'])
  const afterProse = element('UL', [element('LI')])
  const prose = element('DIV', [element('P'), afterProse])
  joinAppendedList(afterProse)
  assert.deepEqual(prose.children.map((child) => child.tagName), ['P', 'UL'])
  // Added lines that open with anything else, or nothing added, change nothing.
  joinAppendedList(null)
  const heading = element('P')
  const headed = element('DIV', [element('UL', [element('LI')]), heading])
  joinAppendedList(heading)
  assert.deepEqual(headed.children.map((child) => child.tagName), ['UL', 'P'])
})

test('backslash escapes in a capture heading read as the plain characters', () => {
  // What the server writes for the heading "Real-data append" (server/notes/note-format.mjs).
  const html = markdownToEditorHtml('**Real\\-data append**\n- [Genesis 2:14](' + GENESIS_2_14 + ')')
  assert.match(html, /<strong>Real-data append<\/strong>/)
  assert.doesNotMatch(html, /\\-/)
  assert.match(markdownToEditorHtml('a \\[ b \\\\ c'), /a \[ b \\ c/, 'brackets and backslashes stay literal')
})

test('the links of a body: in text order, once each, never inside code', () => {
  const body = [
    'The Hiddekel is the Tigris, see [Genesis 2:14](' + GENESIS_2_14 + ').',
    '',
    '- [Abraham](' + ABRAHAM + ')',
    '- [the fourth river](' + GENESIS_2_14 + ')',
    '',
    '`[not a link](' + GENESIS_2_10 + ')`',
    '\\[escaped](' + GENESIS_2_10 + ')',
  ].join('\n')
  assert.deepEqual(noteLinkUris(body), [GENESIS_2_14, ABRAHAM])
})

test('the set of linked things changes only when a link is added or removed', () => {
  const before = `Notes on Eden: [Genesis 2:14](${GENESIS_2_14}) and [Abraham](${ABRAHAM}).`
  const reworded = `Eden, rewritten: [Abraham](${ABRAHAM}) first, then [the Euphrates verse](${GENESIS_2_14}).`
  const added = `${before}\n\n- [Genesis 2:10](${GENESIS_2_10})`
  assert.equal(linkSetSignature(before), linkSetSignature(reworded), 'words, labels, and order do not count')
  assert.notEqual(linkSetSignature(before), linkSetSignature(added))
  assert.equal(linkSetSignature('Just words.'), '')
})

test('lines added at the end are told apart from any other change', () => {
  const saved = `The rivers of Eden.\n\n- [Genesis 2:14](${GENESIS_2_14})\n`
  // What the server writes for a capture (server/notes/note-format.mjs appendNoteMarkdown).
  const added = `\n\n**Eden — search results**\n- [Genesis 2:10](${GENESIS_2_10})`
  assert.equal(appendedTail(saved, saved.trimEnd() + added), added)
  assert.equal(appendedTail(saved, saved.trimEnd()), '', 'the same text')
  assert.equal(appendedTail('', `- [Abraham](${ABRAHAM})`), `- [Abraham](${ABRAHAM})`, 'a new note takes everything')
  assert.equal(appendedTail(saved, saved.replace('rivers', 'four rivers')), null, 'an edit earlier in the text')
  assert.equal(appendedTail('The rivers', 'The rivers of Eden'), null, 'words added to the last line are an edit')
  assert.equal(appendedTail('A line with spaces  ', `A line with spaces  \n\n- [Abraham](${ABRAHAM})`), `  \n\n- [Abraham](${ABRAHAM})`, 'trailing spaces before new lines are not an edit')
})

