import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'

// The design-language contract: every user-visible string wears one of the five text
// voices, the parchment tokens are the only palette, and the retired recipes stay
// retired. These scans keep the foundation from drifting back, file by file.

const SOURCE_ROOT = new URL('../src', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, '')

function sourceFiles(root) {
  const entries = readdirSync(root)
  const files = []
  for (const entry of entries) {
    const full = join(root, entry)
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full))
      continue
    }
    if (['.ts', '.tsx', '.css'].includes(extname(entry))) files.push(full)
  }
  return files
}

const files = sourceFiles(SOURCE_ROOT)

// Ad-hoc size/leading combos are retired in favor of the five text-style utilities.
// The one sanctioned exception is serif reading text: class strings that carry
// `text-reading` keep their own larger Literata scale.
const AD_HOC_TYPE = /text-(?:xs|sm|base|lg|xl|2xl)\/\d/
const RAW_PALETTE = /(?<![A-Za-z])(?:indigo|zinc|slate|stone|gray|neutral)-\d/
const MONO_LABEL = /font-mono[^"']*uppercase/

test('no ad-hoc text size combos outside reading serif contexts', () => {
  const offenders = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (AD_HOC_TYPE.test(line) && !line.includes('text-reading')) {
        offenders.push(`${file}:${index + 1}`)
      }
    })
  }
  assert.deepEqual(offenders, [], `ad-hoc type combos found:\n${offenders.join('\n')}`)
})

test('no raw palette utilities outside the study tokens', () => {
  const offenders = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (RAW_PALETTE.test(line)) offenders.push(`${file}:${index + 1}`)
    })
  }
  assert.deepEqual(offenders, [], `raw palette classes found:\n${offenders.join('\n')}`)
})

test('the mono-uppercase label recipe stays retired', () => {
  const offenders = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (MONO_LABEL.test(line)) offenders.push(`${file}:${index + 1}`)
    })
  }
  assert.deepEqual(offenders, [], `mono label recipes found:\n${offenders.join('\n')}`)
})

test('the five text-style utilities are defined once in styles.css', () => {
  const styles = readFileSync(join(SOURCE_ROOT, 'styles.css'), 'utf8')
  for (const utility of ['text-style-display', 'text-style-section', 'text-style-body', 'text-style-meta', 'text-style-label']) {
    const definitions = styles.split(`@utility ${utility} `).length - 1
    assert.equal(definitions, 1, `${utility} must be defined exactly once`)
  }
})

test('shared primitives exist, export from the index, and merge class names', () => {
  const primitiveFiles = ['ActionRow.tsx', 'ContextBar.tsx', 'Disclosure.tsx', 'InfoIcon.tsx', 'PopoverCard.tsx', 'TimeBadge.tsx', 'Chip.tsx']
  const index = readFileSync(join(SOURCE_ROOT, 'components', 'primitives', 'index.ts'), 'utf8')
  for (const file of primitiveFiles) {
    const source = readFileSync(join(SOURCE_ROOT, 'components', 'primitives', file), 'utf8')
    assert.ok(index.includes(file.replace('.tsx', '')), `${file} must export through the primitives index`)
    if (file !== 'InfoIcon.tsx') {
      assert.ok(source.includes('mergeClassNames('), `${file} must merge a caller className`)
      assert.ok(source.includes('className'), `${file} must accept a className`)
    }
  }
})

// The scans themselves must catch regressions: seed each forbidden pattern and make
// sure the detector fires, so a silent regex break cannot pass as compliance.
test('the detectors flag seeded regressions', () => {
  assert.ok(AD_HOC_TYPE.test('className="text-sm/5 text-study-text"'))
  assert.ok(RAW_PALETTE.test('className="text-indigo-700"'))
  assert.ok(RAW_PALETTE.test('className="ring-zinc-950/10"'))
  assert.ok(!RAW_PALETTE.test('className="-translate-1/2"'))
  assert.ok(MONO_LABEL.test('className="font-mono text-xs tracking-wide uppercase"'))
})
