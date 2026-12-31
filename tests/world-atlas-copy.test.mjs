// Consumer-language guards for the worldwide atlas server code: the visible
// experience speaks ordinary language ('No date is available', 'Approximate',
// a plain note about blurred locations) while research-workflow vocabulary
// ('provenance', 'evidence pack', 'integrity validation') stays out of
// user-facing message strings in server/atlas/world/*.mjs.
//
// The comment filter is pragmatic: lines whose trimmed text starts with //,
// /*, or * are treated as commentary and excluded from the banned-word scan,
// which is enough for this codebase's comment style.

import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'

const worldDirectory = new URL('../server/atlas/world/', import.meta.url)

async function worldSourceFiles() {
  const entries = await readdir(worldDirectory)
  return entries.filter((name) => name.endsWith('.mjs')).sort()
}

function withoutCommentLines(source) {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim()
      return !(trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*'))
    })
    .join('\n')
}

test('the query worker produces the documented consumer phrases', async () => {
  const workerSource = await readFile(new URL('world-atlas-worker.mjs', worldDirectory), 'utf8')

  // Landmark dateStatus for a fully undated place.
  assert.ok(workerSource.includes('No date is available'), "the worker must label undated places 'No date is available'")

  // The activity detail's about note explains blurred locations plainly.
  assert.ok(
    workerSource.includes('Public locations are deliberately blurred to protect sensitive archaeological places'),
    'the worker must carry the plain-language blurred-locations note',
  )

  // Territory details are honestly approximate, in one ordinary word.
  assert.ok(workerSource.includes("'Approximate'"), "territory and activity details must describe exactness as 'Approximate'")
  assert.ok(
    workerSource.includes('One published reconstruction'),
    'territory details must describe the map as one published reconstruction in plain words',
  )
})

test('research-workflow vocabulary stays out of world atlas source outside comments', async () => {
  const bannedWords = ['provenance', 'evidence pack', 'integrity validation']
  for (const name of await worldSourceFiles()) {
    const source = await readFile(new URL(name, worldDirectory), 'utf8')
    const scannable = withoutCommentLines(source).toLowerCase()
    for (const banned of bannedWords) {
      assert.ok(
        !scannable.includes(banned),
        `server/atlas/world/${name} must not use '${banned}' outside comments`,
      )
    }
  }
})
