// The List's self-explaining counts (src/components/atlas/world/browse-counts.ts):
// "N here · M in <year>" when the worldwide total for the shown year is known, "N here"
// alone while it is loading or unavailable, and never a pairing the numbers cannot
// stand behind.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { listCountLabel, pairedWorldTotals } = await import('../src/components/atlas/world/browse-counts.ts')

test('a known worldwide total reads "N here · M in <year>" with locale separators', () => {
  assert.equal(listCountLabel(11, 45, '48 CE'), '11 here · 45 in 48 CE')
  assert.equal(listCountLabel(1240, 35712, '1500 CE'), '1,240 here · 35,712 in 1500 CE')
})

test('a missing total honestly reads "N here" alone', () => {
  assert.equal(listCountLabel(38, null, '48 CE'), '38 here')
  assert.equal(listCountLabel(38, undefined, '48 CE'), '38 here')
})

test('a total smaller than what is here is never claimed', () => {
  assert.equal(listCountLabel(50, 41, '48 CE'), '50 here')
})

test('equal numbers still pair — the whole world can be in view', () => {
  assert.equal(listCountLabel(41, 41, '48 CE'), '41 here · 41 in 48 CE')
})

test('zero here keeps the honest phrasing with and without a total', () => {
  assert.equal(listCountLabel(0, 41, '450 BCE'), '0 here · 41 in 450 BCE')
  assert.equal(listCountLabel(0, null, '450 BCE'), '0 here')
})

test('a non-finite total falls back instead of printing NaN or Infinity', () => {
  assert.equal(listCountLabel(3, Number.NaN, '48 CE'), '3 here')
  assert.equal(listCountLabel(3, Number.POSITIVE_INFINITY, '48 CE'), '3 here')
})

const TOTALS_117_Z4 = { year: { internal: 117 }, zoom: 4, counts: { territories: 41 } }

test('totals pair only with the displayed scene at the very same year and zoom', () => {
  assert.equal(pairedWorldTotals(TOTALS_117_Z4, { year: { internal: 117 }, zoom: 4 }), TOTALS_117_Z4)
})

test('totals for a newly selected year never pair with the still-displayed previous scene', () => {
  // A year scrub keeps the old scene on screen while its replacement loads, and the
  // lighter counts request can resolve first — that pairing must be refused.
  assert.equal(pairedWorldTotals(TOTALS_117_Z4, { year: { internal: -1399 }, zoom: 4 }), null)
})

test('totals from another zoom (a different activity window) never pair', () => {
  assert.equal(pairedWorldTotals(TOTALS_117_Z4, { year: { internal: 117 }, zoom: 6 }), null)
})

test('a missing scene or missing totals pairs nothing', () => {
  assert.equal(pairedWorldTotals(null, { year: { internal: 117 }, zoom: 4 }), null)
  assert.equal(pairedWorldTotals(TOTALS_117_Z4, null), null)
})
