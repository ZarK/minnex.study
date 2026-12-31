import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import { LinkResolver } from '../server/notes/link-resolver.mjs'

import {
  excerptOf,
  extractInlineLinks,
  extractNoteMarks,
  parseNoteFile,
  renderNoteFile,
  targetKey,
  targetToUri,
  uriToTarget,
} from '../server/notes/note-format.mjs'

const NOTE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const HIGHLIGHT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW'
const OTHER_NOTE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAX'
const HIGHLIGHTER_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'

const referenceTarget = {
  kind: 'reference',
  corpusId: 'bible',
  workId: 'bible',
  start: 'bible:osis:JHN.3.16',
  end: 'bible:osis:JHN.3.16-JHN.3.18',
}

describe('parseNoteFile and renderNoteFile', () => {
  test('round-trips a Note through parse and render', () => {
    const frontMatter = {
      id: NOTE_ID,
      format: 'memex-study-note',
      version: 2,
      title: 'A kept title',
      collectionId: null,
      tags: ['study', 'gospel'],
      pinned: true,
      archived: false,
      origin: { kind: 'blank' },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      links: [],
    }
    const body = 'The body stays as written.\n\nA second paragraph.\n'
    const rendered = renderNoteFile(frontMatter, body)
    const parsed = parseNoteFile(rendered)
    assert.deepEqual(parsed.frontMatter, frontMatter)
    assert.equal(parsed.body, body)
    assert.deepEqual(parseNoteFile(renderNoteFile(parsed.frontMatter, parsed.body)), parsed)
  })

  test('writes known keys in a fixed order before unknown keys', () => {
    const rendered = renderNoteFile({
      links: [],
      archived: false,
      extra: 'after-known',
      id: NOTE_ID,
      origin: { kind: 'blank' },
      format: 'memex-study-note',
      updatedAt: '2026-01-02T00:00:00.000Z',
      title: 'Order check',
      another: 1,
      pinned: false,
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      collectionId: null,
      tags: [],
    }, 'Body.\n')
    const frontMatterLines = []
    for (const line of rendered.split('\n').slice(1)) {
      if (line === '---') break
      frontMatterLines.push(line.slice(0, line.indexOf(':')))
    }
    assert.deepEqual(frontMatterLines, [
      'id', 'format', 'version', 'title', 'collectionId', 'tags', 'pinned',
      'archived', 'origin', 'createdAt', 'updatedAt', 'links', 'extra', 'another',
    ])
  })

  test('an unknown key and a non-JSON raw line value survive parse, render, and parse', () => {
    const source = [
      '---',
      `id: ${JSON.stringify(NOTE_ID)}`,
      'title: "Kept"',
      'custom: not a json value',
      'count: 3',
      '---',
      '',
      'Hello.\n',
    ].join('\n')
    const first = parseNoteFile(source)
    assert.equal(first.frontMatter.custom, 'not a json value')
    assert.equal(first.frontMatter.count, 3)
    const second = parseNoteFile(renderNoteFile(first.frontMatter, first.body))
    assert.equal(second.frontMatter.custom, 'not a json value')
    assert.equal(second.frontMatter.count, 3)
    assert.equal(second.frontMatter.id, NOTE_ID)
    assert.equal(second.body, first.body)
  })

  test('a file with no front matter is all body', () => {
    const source = 'Just the body.\n\nMore lines.\n'
    assert.deepEqual(parseNoteFile(source), { frontMatter: {}, body: source })
  })

  test('CRLF input is normalized to LF', () => {
    const source = '---\r\ntitle: "CRLF"\r\n---\r\n\r\nLine one.\r\nLine two.\r\n'
    const parsed = parseNoteFile(source)
    assert.equal(parsed.frontMatter.title, 'CRLF')
    assert.equal(parsed.body, 'Line one.\nLine two.\n')
    assert.equal(parsed.body.includes('\r'), false)
  })
})

describe('targetToUri and uriToTarget', () => {
  test('round-trips every target kind, including addresses that contain ":" and "."', () => {
    const cases = [
      referenceTarget,
      { ...referenceTarget, capturedFrom: { editionId: 'web-updated' } },
      { kind: 'highlight', highlightId: HIGHLIGHT_ID },
      { kind: 'note', noteId: OTHER_NOTE_ID },
      { kind: 'entity', entityId: 'openbible:nazareth' },
      { kind: 'feature', featureKind: 'city', featureId: 'Q1218', label: 'Jerusalem', year: -43 },
      { kind: 'feature', featureKind: 'landscape', featureId: 'nile-delta', label: 'Nile Delta' },
    ]
    for (const target of cases) {
      const uri = targetToUri(target)
      assert.equal(typeof uri, 'string')
      assert.deepEqual(uriToTarget(uri), target)
    }
    const uri = targetToUri(referenceTarget)
    assert.match(uri, /bible%3Aosis%3AJHN\.3\.16/)
    assert.match(uri, /bible%3Aosis%3AJHN\.3\.16-JHN\.3\.18/)
    assert.equal(uri.includes('?from='), false)
    assert.match(targetToUri({ ...referenceTarget, capturedFrom: { editionId: 'web-updated' } }), /\?from=web-updated$/)
    assert.equal(
      targetToUri({ kind: 'feature', featureKind: 'realm', featureId: 'rome/west', label: 'Roman realm', year: 117 }),
      'memex:feature/realm/rome%2Fwest?label=Roman+realm&year=117',
    )
  })

  test('returns null for a non-memex scheme, an unknown kind, wrong segment counts, malformed percent-encoding, and an empty segment', () => {
    const rejected = [
      'https://example.com/memex:note/' + NOTE_ID,
      'other:note/' + NOTE_ID,
      'memex:passage/abc',
      'memex:unknown/x',
      'memex:reference/bible/' + encodeURIComponent('bible:osis:JHN.3.16'),
      'memex:reference/bible/a/b/c',
      'memex:highlight',
      'memex:highlight/' + HIGHLIGHT_ID + '/extra',
      'memex:note/' + NOTE_ID + '/extra',
      'memex:entity/' + encodeURIComponent('openbible:nazareth') + '/extra',
      'memex:note/%ZZ',
      'memex:note/%E0%A4%A',
      'memex:note/%',
      'memex:note/',
      'memex:highlight/',
      'memex:entity/',
      'memex:reference/bible//end',
      'memex:reference//start/end',
      'memex:reference/bible/start/',
      'memex:feature/city/Q1218',
      'memex:feature/city/Q1218?year=117',
      'memex:feature/site/Q1218?label=Jerusalem',
    ]
    for (const uri of rejected) {
      assert.equal(uriToTarget(uri), null, uri)
    }
    assert.deepEqual(uriToTarget('memex:feature/city/Q1218?label=Jerusalem&year=117.5'), {
      kind: 'feature', featureKind: 'city', featureId: 'Q1218', label: 'Jerusalem',
    })
  })

  test('accepts both minnex: and legacy memex: link URIs in uriToTarget and extractInlineLinks', () => {
    const minnexRef = `minnex:reference/bible/${encodeURIComponent('bible:osis:JHN.3.16')}/${encodeURIComponent('bible:osis:JHN.3.16-JHN.3.18')}`
    assert.deepEqual(uriToTarget(minnexRef), referenceTarget)
    assert.deepEqual(uriToTarget(`minnex:note/${OTHER_NOTE_ID}`), { kind: 'note', noteId: OTHER_NOTE_ID })
    assert.deepEqual(uriToTarget(`minnex:highlight/${HIGHLIGHT_ID}`), { kind: 'highlight', highlightId: HIGHLIGHT_ID })
    assert.deepEqual(uriToTarget('minnex:entity/openbible%3Anazareth'), { kind: 'entity', entityId: 'openbible:nazareth' })
    assert.deepEqual(uriToTarget('minnex:feature/city/Q1218?label=Jerusalem&year=-43'), {
      kind: 'feature', featureKind: 'city', featureId: 'Q1218', label: 'Jerusalem', year: -43,
    })

    const body = `Compare [New](${minnexRef}) with [Legacy](${targetToUri({ kind: 'note', noteId: OTHER_NOTE_ID })}).`
    const links = extractInlineLinks(body)
    assert.equal(links.length, 2)
    assert.deepEqual(links.map((link) => link.target), [referenceTarget, { kind: 'note', noteId: OTHER_NOTE_ID }])
  })
})

describe('targetKey', () => {
  test('ignores capturedFrom on a reference', () => {
    const without = referenceTarget
    const withEdition = { ...referenceTarget, capturedFrom: { editionId: 'web-updated' } }
    assert.equal(targetKey(without), targetKey(withEdition))
    assert.equal(targetKey(without), 'reference|bible|bible:osis:JHN.3.16|bible:osis:JHN.3.16-JHN.3.18')
  })

  test('a feature key uses kind, id, and optional year but not its display label', () => {
    const first = { kind: 'feature', featureKind: 'city', featureId: 'Q1218', label: 'Jerusalem', year: 117 }
    const renamed = { ...first, label: 'Aelia Capitolina' }
    assert.equal(targetKey(first), 'feature|city|Q1218|117')
    assert.equal(targetKey(first), targetKey(renamed))
  })
})

describe('extractInlineLinks', () => {
  test('keeps first-occurrence order and edited labels, unescapes brackets, and ignores code, https, and malformed memex destinations', () => {
    const referenceUri = targetToUri(referenceTarget)
    const highlightUri = targetToUri({ kind: 'highlight', highlightId: HIGHLIGHT_ID })
    const noteUri = targetToUri({ kind: 'note', noteId: OTHER_NOTE_ID })
    const entityUri = targetToUri({ kind: 'entity', entityId: 'openbible:nazareth' })
    const body = [
      `See [John 3:16](${referenceUri}) then [edited label](${highlightUri}).`,
      `Also [see \\[inner\\] place](${noteUri}).`,
      '```',
      `[fenced](${entityUri})`,
      '```',
      `Keep \`[inline](${noteUri})\` as code.`,
      'Ignore [web](https://example.com/page) and [bad](memex:unknown/x).',
      `End with [Nazareth](${entityUri}).`,
    ].join('\n')
    const links = extractInlineLinks(body)
    assert.equal(links.length, 4)
    assert.deepEqual(links.map((link) => link.label), [
      'John 3:16',
      'edited label',
      'see [inner] place',
      'Nazareth',
    ])
    assert.deepEqual(links.map((link) => link.target), [
      referenceTarget,
      { kind: 'highlight', highlightId: HIGHLIGHT_ID },
      { kind: 'note', noteId: OTHER_NOTE_ID },
      { kind: 'entity', entityId: 'openbible:nazareth' },
    ])
    assert.ok(links[0].position < links[1].position)
    assert.ok(links[1].position < links[2].position)
    assert.ok(links[2].position < links[3].position)
  })
})

describe('extractNoteMarks', () => {
  test('finds a Highlighter mark and strips nested tags from its text', () => {
    const body = `Hello <mark data-highlighter="${HIGHLIGHTER_ID}">shared <em>words</em> here</mark> after.`
    const marks = extractNoteMarks(body)
    assert.equal(marks.length, 1)
    assert.equal(marks[0].highlighterId, HIGHLIGHTER_ID)
    assert.equal(marks[0].text, 'shared words here')
    assert.equal(body.slice(marks[0].position, marks[0].position + 5), '<mark')
  })
})

describe('excerptOf', () => {
  test('strips Markdown syntax and link destinations and clips with an ellipsis', () => {
    const withMarkup = [
      '# Title',
      '',
      'See [the destination](https://example.com/hidden) and **strong** `ticks`.',
      '',
      '```',
      'secret fence',
      '```',
    ].join('\n')
    assert.equal(excerptOf(withMarkup), 'Title See the destination and strong ticks.')
    assert.equal(excerptOf(withMarkup).includes('example.com'), false)
    assert.equal(excerptOf(withMarkup).includes('secret'), false)

    const long = `${'word '.repeat(50)}tail`
    const excerpt = excerptOf(long)
    const plain = long.replace(/\s+/gu, ' ').trim()
    assert.equal(excerpt, `${plain.slice(0, 159).trimEnd()}…`)
    assert.equal(excerpt.endsWith('…'), true)
    assert.equal(excerpt.includes('tail'), false)
  })
})

describe('client grammar parity', () => {
  test('src/domain/notes.ts contains the same five memex path prefixes', async () => {
    const source = await readFile(new URL('../src/domain/notes.ts', import.meta.url), 'utf8')
    for (const prefix of ['memex:reference/', 'memex:highlight/', 'memex:note/', 'memex:entity/', 'memex:feature/']) {
      assert.equal(source.includes(prefix), true, `src/domain/notes.ts must contain ${prefix}`)
    }
  })
})

describe('feature link resolution', () => {
  test('keeps a feature available with its stored label and astronomical year detail', async () => {
    const target = { kind: 'feature', featureKind: 'find', featureId: 'terracotta-army', label: 'Terracotta Army', year: 0 }
    const note = { id: NOTE_ID, title: 'Finds' }
    const notesStore = {
      getNote: async () => note,
      getIndex: async () => ({
        linksByNote: new Map([[NOTE_ID, [{ form: 'inline', position: 4, target, label: 'Edited label' }]]]),
        backlinksByTarget: new Map(),
        marksByNote: new Map(),
      }),
    }
    const resolver = new LinkResolver(notesStore, {}, {})
    const context = await resolver.context(NOTE_ID)
    assert.equal(context.links[0].availability, 'available')
    assert.equal(context.links[0].label, 'Terracotta Army')
    assert.equal(context.links[0].detail, 'Archaeological find · 1 BCE')
    assert.equal('entityKind' in context.links[0], false)
    assert.equal('editionCount' in context.links[0], false)
  })
})
