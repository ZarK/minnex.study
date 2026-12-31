// The corpus-agnostic voice rule (issue #47, audit §5): "corpus/corpora" is a
// scholarly term that never reaches readers outside About/Credits. This scan
// walks the client sources, strips comments, and fails on any sentence-like
// string or JSX text that still says it — the automated form of the issue's
// `grep -ri corpus src/` criterion. Identifiers, ids, and comments are
// developer-facing and exempt by construction.

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const SOURCE_ROOT = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

// Files allowed to speak the term to readers (About/Credits surfaces), plus
// any deliberately technical remnant. Keep this list justified and short.
const ALLOWLIST = new Set([])

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await walk(path))
    else if (/\.(tsx|ts)$/.test(entry.name)) files.push(path)
  }
  return files
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

// Sentence-like strings (containing whitespace) trip the rule in any string
// position; bare LOWERCASE identifiers and keys ('corpus', 'corpus-stops')
// never do. A bare CAPITALIZED "Corpus"/"Corpora" is reader-facing label
// casing, so it trips even without whitespace — the review round caught two
// sidebar labels riding the old whitespace-only rule.
function offendingSegments(source) {
  const stripped = stripComments(source)
  const offenders = []
  for (const match of stripped.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const text = match[2]
    if (!/\bcorp(us|ora)\b/i.test(text)) continue
    if (/\s/.test(text.trim()) || /^Corp(us|ora)$/.test(text.trim())) offenders.push(text)
  }
  for (const match of stripped.matchAll(/>([^<>{}]*)</g)) {
    const text = match[1]
    // Code between a comparison's angle brackets is not JSX text: anything with
    // statement punctuation or a newline is skipped (quoted strings above still
    // cover copy carried in attributes and expressions).
    if (/[();=?[\]\n]/.test(text)) continue
    if (/\bcorp(us|ora)\b/i.test(text.trim())) offenders.push(text.trim())
  }
  return offenders
}

test('no reader-facing surface says corpus or corpora outside the allowlist', async () => {
  const files = await walk(SOURCE_ROOT)
  assert.ok(files.length > 100, 'the scan must actually cover the client sources')
  const problems = []
  for (const file of files) {
    const relative = file.slice(SOURCE_ROOT.length).replaceAll('\\', '/')
    if (ALLOWLIST.has(relative)) continue
    const source = await readFile(file, 'utf8')
    for (const segment of offendingSegments(source)) {
      problems.push(`${relative}: ${JSON.stringify(segment.slice(0, 90))}`)
    }
  }
  assert.deepEqual(problems, [], `reader-facing corpus wording remains:\n${problems.join('\n')}`)
})

// The tripwire proves the scanner can actually catch a violation — a scanner
// that silently matches nothing would make the criterion test vacuous.
test('the scanner catches a planted reader-facing sentence', () => {
  const planted = 'const label = "Pick a corpus to read"'
  assert.equal(offendingSegments(planted).length, 1)
  assert.equal(offendingSegments('const key = "corpus"').length, 0)
  assert.equal(offendingSegments('// the corpus id drives the query').length, 0)
  // Bare label casing trips the rule even without whitespace, in strings and
  // in JSX text alike — the two forms the first review round caught.
  assert.equal(offendingSegments('const heading = "Corpus"').length, 1)
  assert.equal(offendingSegments('<h2>Corpora</h2>').length, 1)
})

// Calm, honest, book-agnostic empty states across Atlas, Reading, and People.
test('the atlas, reading, and people empty states carry clean book-agnostic copy', async () => {
  const atlas = await readFile(join(SOURCE_ROOT, 'screens', 'AtlasWorkspace.tsx'), 'utf8')
  for (const exact of [
    'World history atlas',
    'Download the World history map to explore borders, cities, and places across time.',
    'Download World history map',
    'Browse Library',
  ]) {
    assert.ok(atlas.includes(exact), `atlas empty state must say: ${exact}`)
  }

  const reading = await readFile(join(SOURCE_ROOT, 'screens', 'ReadingWorkspace.tsx'), 'utf8')
  for (const exact of [
    'No books on this device yet. Download books from Library to read offline.',
    'Browse Library',
  ]) {
    assert.ok(reading.includes(exact), `reading empty state must say: ${exact}`)
  }
  // No work titles in ANY empty state: the corpus-agnostic voice names kinds.
  assert.ok(!/FirstUseEmptyState[\s\S]{0,1200}(Bible|Odyssey|Edda)/.test(reading), 'the reading empty state must name no works')
  const peopleHome = await readFile(join(SOURCE_ROOT, 'screens', 'people', 'PeopleHome.tsx'), 'utf8')
  assert.ok(!/No people or places yet[\s\S]{0,1200}(Bible|Odyssey|Edda)/.test(peopleHome), 'the People & places empty state must name no works')
  assert.ok(peopleHome.includes('Download books with indexed names or the Rulers and families pack from Library.'), 'the People & places empty state keeps its invitation')
  assert.ok(!/(Install|Add|Download)[^<>{}"']{0,120}(Bible|Odyssey|Edda)/.test(peopleHome), 'the People & places home must name no works')
})
