// Entity+place-centered KWIC excerpts in PassagePreviewPopup.tsx:
// verifies sentence selection priority (same sentence > closest adjacent sentences > dual
// snippets joined by "…" > subject-only > place-only > clean start), span-offset alignment
// across collapsed whitespace, pre-provided excerpt highlighting, safe React <mark> rendering
// with zero dangerouslySetInnerHTML, and word-boundary matching.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

const tsModuleUrl = import.meta.resolve('typescript')

const tsxLoader = `
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from ${JSON.stringify(tsModuleUrl)}

const STUB_PREFIX = 'data:text/javascript,'
function stub(source) {
  return { url: STUB_PREFIX + encodeURIComponent(source), shortCircuit: true }
}

function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@heroicons/')) {
    return stub('export function BookOpenIcon() { return null }\\nexport function XMarkIcon() { return null }')
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mjs', '.js']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {}
    }
  }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: decodeURIComponent(url.slice(STUB_PREFIX.length)), shortCircuit: true }
  }
  if (url.endsWith('.tsx') || url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(raw, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(tsxLoader), import.meta.url)

const React = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const {
  PassagePreviewPopup,
  buildKwicExcerpt,
  kwicSegments,
  quotedPassage,
} = await import('../src/components/atlas/world/PassagePreviewPopup.tsx')

function spanOf(text, needle, key, label, nodeId) {
  const start = text.indexOf(needle)
  assert.ok(start >= 0, `expected "${needle}" in text`)
  return { key, label, start, end: start + needle.length, ...(nodeId ? { nodeId } : {}) }
}

test('best case: picks the sentence containing both subject and place even deep in a long paragraph', () => {
  const text = [
    'The courtyard of the royal palace lay bathed in golden afternoon light as courtiers gathered beneath the painted columns.',
    'From every province of the kingdom envoys had come bearing gifts of cedar, linen, and hammered silver for the approaching feast.',
    'A herald called for silence along the marble colonnade while priests prepared the incense.',
    'Only moments earlier, Phanes had returned from Crete with news of the mercenaries.',
    'The guests exchanged quiet glances as the doors opened.',
  ].join('   \n  ')

  const entities = [
    spanOf(text, 'Phanes', 'phanes', 'Phanes', 'an-egyptian-princess:person:phanes'),
    spanOf(text, 'Crete', 'crete', 'Crete', 'an-egyptian-princess:place:crete'),
  ]

  const result = buildKwicExcerpt(text, entities, {
    subjectEntityKey: 'an-egyptian-princess:person:phanes',
    subjectLabel: 'Phanes',
    placeEntityKey: 'an-egyptian-princess:place:crete',
    placeLabel: 'Crete',
    maxChars: 240,
  })

  assert.equal(result.text, 'Only moments earlier, Phanes had returned from Crete with news of the mercenaries.')
  assert.equal(result.matchedSubject, true)
  assert.equal(result.matchedPlace, true)
  assert.deepEqual(
    result.highlights.map((h) => ({ slice: result.text.slice(h.start, h.end), role: h.role })),
    [
      { slice: 'Phanes', role: 'subject' },
      { slice: 'Crete', role: 'place' },
    ],
  )
})

test('trims an over-long single sentence around both subject and place with ellipses', () => {
  const text = 'Before the long council convened beneath the outer colonnade of the temple, '
    + 'after hours of heated debate among the elders and scribes of the realm, '
    + 'Phanes finally sailed from Crete with forty armed companions, '
    + 'leaving behind the quiet harbors and terraced olive groves of the southern shore until winter fell.'

  const entities = [
    spanOf(text, 'Phanes', 'phanes', 'Phanes'),
    spanOf(text, 'Crete', 'crete', 'Crete'),
  ]

  const result = buildKwicExcerpt(text, entities, {
    subjectEntityKey: 'phanes',
    placeEntityKey: 'crete',
    maxChars: 130,
  })

  assert.ok(result.text.length <= 130, `expected <= 130 chars, got ${result.text.length}: ${result.text}`)
  assert.ok(result.text.startsWith('…'))
  assert.ok(result.text.endsWith('…'))
  assert.equal(result.matchedSubject, true)
  assert.equal(result.matchedPlace, true)
  assert.ok(result.text.includes('Phanes'))
  assert.ok(result.text.includes('Crete'))
})

test('second best (adjacent sentences): keeps both adjacent sentences when they fit within maxChars', () => {
  const text = 'The evening air was warm beside the harbor walls. '
    + 'Phanes stepped ashore at dusk. '
    + 'His ship had cleared Crete before the storm broke. '
    + 'Watchmen lit beacons along the jetty.'

  const entities = [
    spanOf(text, 'Phanes', 'phanes', 'Phanes'),
    spanOf(text, 'Crete', 'crete', 'Crete'),
  ]

  const result = buildKwicExcerpt(text, entities, {
    subjectEntityKey: 'phanes',
    placeEntityKey: 'crete',
    maxChars: 240,
  })

  assert.equal(result.text, 'Phanes stepped ashore at dusk. His ship had cleared Crete before the storm broke.')
  assert.equal(result.matchedSubject, true)
  assert.equal(result.matchedPlace, true)
  assert.deepEqual(
    result.highlights.map((h) => ({ slice: result.text.slice(h.start, h.end), role: h.role })),
    [
      { slice: 'Phanes', role: 'subject' },
      { slice: 'Crete', role: 'place' },
    ],
  )
})

test('second best (non-adjacent sentences): joins subject and place snippets with " … " so both appear', () => {
  const text = 'Among the Greek captains stood Phanes, calm and watchful. '
    + 'The Egyptian court had debated the alliance for three whole weeks without agreement. '
    + 'Merchants along the riverfront traded oil, papyrus, and bronze vessels from dawn until dusk. '
    + 'Fresh orders had just arrived from Crete before sunrise.'

  const entities = [
    spanOf(text, 'Phanes', 'phanes', 'Phanes'),
    spanOf(text, 'Crete', 'crete', 'Crete'),
  ]

  const result = buildKwicExcerpt(text, entities, {
    subjectEntityKey: 'phanes',
    placeEntityKey: 'crete',
    maxChars: 200,
  })

  assert.ok(result.text.length <= 200, `expected <= 200 chars, got ${result.text.length}: ${result.text}`)
  assert.ok(result.text.includes(' … '))
  assert.equal(result.matchedSubject, true)
  assert.equal(result.matchedPlace, true)
  assert.ok(result.text.includes('Phanes'))
  assert.ok(result.text.includes('Crete'))
  assert.deepEqual(
    result.highlights.map((h) => ({ slice: result.text.slice(h.start, h.end), role: h.role })),
    [
      { slice: 'Phanes', role: 'subject' },
      { slice: 'Crete', role: 'place' },
    ],
  )
})

test('fallback priority: centers on subject, then place, then clean start', () => {
  const text = 'The road ran south through dry hills for many miles. '
    + 'Near the ford waited Phanes with two guides. '
    + 'No caravan passed before noon.'

  const subjectOnly = buildKwicExcerpt(text, [spanOf(text, 'Phanes', 'phanes', 'Phanes')], {
    subjectEntityKey: 'phanes',
    placeEntityKey: 'babylon',
    placeLabel: 'Babylon',
  })
  assert.equal(subjectOnly.text, 'Near the ford waited Phanes with two guides.')
  assert.equal(subjectOnly.matchedSubject, true)
  assert.equal(subjectOnly.matchedPlace, false)

  const placeOnly = buildKwicExcerpt(text, [], {
    subjectLabel: 'Cambyses',
    placeLabel: 'ford',
  })
  assert.equal(placeOnly.text, 'Near the ford waited Phanes with two guides.')
  assert.equal(placeOnly.matchedSubject, false)
  assert.equal(placeOnly.matchedPlace, true)

  const neither = buildKwicExcerpt('A'.repeat(30) + ' ' + 'word '.repeat(60), [], {
    subjectLabel: 'Missing',
    placeLabel: 'Nowhere',
    maxChars: 80,
  })
  assert.ok(neither.text.length <= 80)
  assert.ok(neither.text.endsWith('…'))
  assert.equal(neither.highlights.length, 0)
})

test('provided excerpt is preserved verbatim with subject and place highlighted on word boundaries', () => {
  // "secrete" must NOT falsely match "Crete", and "senile" must NOT falsely match "Nile".
  const provided = 'Phanes did not secrete the letter; he carried it straight from Crete to the Nile.'
  const result = buildKwicExcerpt('ignored raw text', [], {
    excerpt: provided,
    subjectLabel: 'Phanes',
    placeLabel: 'Crete',
  })

  assert.equal(result.text, provided)
  assert.deepEqual(
    result.highlights.map((h) => ({ slice: result.text.slice(h.start, h.end), role: h.role })),
    [
      { slice: 'Phanes', role: 'subject' },
      { slice: 'Crete', role: 'place' },
    ],
  )
  assert.deepEqual(
    kwicSegments(result.text, result.highlights).filter((s) => s.role !== 'plain'),
    [
      { text: 'Phanes', role: 'subject' },
      { text: 'Crete', role: 'place' },
    ],
  )
})

test('PassagePreviewPopup renders highlighted <mark> elements safely with zero dangerouslySetInnerHTML', () => {
  const source = readFileSync(new URL('../src/components/atlas/world/PassagePreviewPopup.tsx', import.meta.url), 'utf8')
  assert.equal(source.includes('dangerouslySetInnerHTML'), false, 'must never use dangerouslySetInnerHTML')

  const html = renderToStaticMarkup(
    React.createElement(PassagePreviewPopup, {
      pinned: true,
      focusSignal: 0,
      onClose: () => {},
      target: {
        key: 'journey:1',
        title: 'Crete',
        corpusId: 'historical-literature',
        editionId: 'gutenberg-an-egyptian-princess',
        address: 'historical-literature:prose:an-egyptian-princess/b1/c2/u5',
        displayAddress: 'Book 1, Chapter 2, paragraph 5',
        point: [24.89, 35.31],
        subjectEntityKey: 'phanes',
        subjectLabel: 'Phanes',
        placeEntityKey: 'crete',
        placeLabel: 'Crete',
        excerpt: 'Phanes sailed from Crete <script>alert(1)</script> at dawn.',
      },
    }),
  )

  assert.ok(html.includes('<mark data-kwic-role="subject"'), 'renders subject <mark>')
  assert.ok(html.includes('>Phanes</mark>'))
  assert.ok(html.includes('<mark data-kwic-role="place"'), 'renders place <mark>')
  assert.ok(html.includes('>Crete</mark>'))
  assert.equal(html.includes('<script>'), false, 'escapes HTML safely via React text nodes')
  assert.ok(html.includes('&lt;script&gt;'))
  assert.equal(quotedPassage('“Already quoted.”'), '“Already quoted.”')
  assert.equal(quotedPassage('Plain prose.'), '“Plain prose.”')
})
