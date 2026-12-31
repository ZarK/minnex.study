// Automated completeness-policy scan (docs/spec.md section 4; issue #6). The spec prohibits
// shipping placeholder behavior, unfinished-work markers, or fake content in the product. This
// test sweeps every product source file (server/ and src/ -- not tests, whose synthetic fixtures
// are legitimate, and not docs, which may quote the policy itself) for the marker vocabulary that
// signals deferred or fabricated work. It intentionally does NOT flag the word "placeholder" --
// an HTML input's placeholder attribute and Tailwind's placeholder: variant are legitimate,
// pervasive, and were individually triaged in docs/verification/completeness-audit.md; the
// markers below have no legitimate product-source use. A hit is reported with its file:line so
// the failure is directly actionable.

import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import test from 'node:test'

const REPO_ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const SCAN_ROOTS = ['server', 'src']
const SCAN_EXTENSIONS = new Set(['.mjs', '.ts', '.tsx'])
// The pinned source lists are written by scripts/data/pin-prose-source.mjs and hold only addresses,
// sizes, digests and page titles. A book's thirtieth chapter is a page named XXX, which is no marker.
const GENERATED_PINS = join('server', 'corpus', 'sources')
const PROHIBITED = [
  /\bTODO\b/,
  /\bFIXME\b/,
  /\bXXX\b/,
  /\bHACK\b/,
  /not implemented/i,
  /coming soon/i,
  /lorem ipsum/i,
]

async function* walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (entry.isFile() && SCAN_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) yield path
  }
}

test('product source carries no prohibited incomplete-work markers (spec section 4)', async () => {
  const hits = []
  for (const root of SCAN_ROOTS) {
    for await (const path of walk(join(REPO_ROOT, root))) {
      if (relative(REPO_ROOT, path).startsWith(GENERATED_PINS)) continue
      const lines = (await readFile(path, 'utf8')).split('\n')
      lines.forEach((line, index) => {
        for (const pattern of PROHIBITED) {
          if (pattern.test(line)) hits.push(`${relative(REPO_ROOT, path)}:${index + 1}: ${line.trim().slice(0, 120)}`)
        }
      })
    }
  }
  assert.deepEqual(hits, [], `Prohibited incomplete-work markers found:\n${hits.join('\n')}`)
})
