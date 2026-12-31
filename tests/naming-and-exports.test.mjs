import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'

const sourceRoot = new URL('../src/', import.meta.url)

function collectSourceFiles(directoryUrl) {
  return readdirSync(directoryUrl, { withFileTypes: true }).flatMap((entry) => {
    const childUrl = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directoryUrl)

    if (entry.isDirectory()) return collectSourceFiles(childUrl)
    if (!['.ts', '.tsx', '.css'].includes(extname(entry.name))) return []

    return [childUrl]
  })
}

test('production source uses StudyList naming', () => {
  const forbiddenTerm = ['Ref', 'List'].join('')
  const matches = collectSourceFiles(sourceRoot).filter((fileUrl) =>
    readFileSync(fileUrl, 'utf8').includes(forbiddenTerm),
  )

  assert.deepEqual(matches, [])
})

test('public entry point exports each component layer', () => {
  const entryPoint = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')

  assert.match(entryPoint, /components\/layout/)
  assert.match(entryPoint, /components\/primitives/)
  assert.match(entryPoint, /components\/study/)
  assert.match(entryPoint, /domain\/study/)
})

test('the repository includes the public documentation and contributor guides', () => {
  const requiredDocs = [
    '../README.md',
    '../PRIVACY.md',
    '../SECURITY.md',
    '../CONTRIBUTING.md',
    '../docs/contributing-corpus.md',
    '../docs/creating-packs-and-worlds.md',
  ]
  for (const rel of requiredDocs) {
    const content = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.ok(content.trim().length > 0, `${rel} must be non-empty`)
  }
})
