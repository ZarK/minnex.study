import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

// The behavioral rules of the shared primitives live in plain TypeScript modules so
// they stay testable without a DOM: the action-row split (one primary, two quiet,
// everything else labeled overflow) and the time-badge vocabulary (four claims,
// nothing invented for unknown behaviors). Rendering states are proven in the UI
// audit; these tests pin the logic the components consume.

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

const { splitActionRow, VISIBLE_QUIET_LIMIT } = await import('../src/components/primitives/action-row-split.ts')
const { timeBadgeLabel } = await import('../src/components/primitives/time-badge-label.ts')

const action = (label) => ({ label, onSelect: () => {} })

test('an action row shows one primary and at most two quiet actions', () => {
  const split = splitActionRow(action('Primary'), [action('A'), action('B'), action('C'), action('D')])
  assert.equal(split.primary.label, 'Primary')
  assert.equal(split.quiet.length, VISIBLE_QUIET_LIMIT)
  assert.deepEqual(split.quiet.map((entry) => entry.label), ['A', 'B'])
  assert.deepEqual(split.overflow.map((entry) => entry.label), ['C', 'D'])
})

test('a short action set leaves the overflow empty', () => {
  const split = splitActionRow(action('Primary'), [action('A')])
  assert.deepEqual(split.quiet.map((entry) => entry.label), ['A'])
  assert.deepEqual(split.overflow, [])
})

test('the time badge speaks exactly the four claims', () => {
  assert.equal(timeBadgeLabel('follows-year'), 'Follows the year')
  assert.equal(timeBadgeLabel('nearest-snapshot', '1850 CE'), 'Nearest snapshot: 1850 CE')
  assert.equal(timeBadgeLabel('nearest-snapshot'), 'Nearest snapshot')
  assert.equal(timeBadgeLabel('all-times'), 'All times')
  assert.equal(timeBadgeLabel('today-reference'), 'Today, for reference')
})

test('an unknown time behavior renders nothing rather than inventing a claim', () => {
  assert.equal(timeBadgeLabel('made-up-behavior'), null)
})
