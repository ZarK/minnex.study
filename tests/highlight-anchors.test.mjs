import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  HIGHLIGHT_LIMIT_EXPLANATION,
  HIGHLIGHT_MAX_CODE_POINTS,
  HIGHLIGHT_MAX_UNITS,
  buildAnchor,
  resolveAnchor,
} from '../server/notes/highlight-anchors.mjs'

function authoredUnit(index, text) {
  return { address: `test:unit:${index}`, text }
}

function phraseOffsets(text, phrase) {
  const haystack = Array.from(text)
  const needle = Array.from(phrase)
  outer: for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer
    }
    return { start: index, end: index + needle.length }
  }
  throw new Error(`Phrase ${JSON.stringify(phrase)} was not found.`)
}

function sliceByCodePoints(text, start, end) {
  return Array.from(text).slice(start, end).join('')
}

const riverUnit = authoredUnit(1, 'The river runs through the valley at dawn.')
const bridgeUnit = authoredUnit(2, 'A wooden bridge crosses the stream.')
const oakUnit = authoredUnit(3, 'Children rest under the oak tree.')

describe('buildAnchor', () => {
  test('anchors a selection inside one unit', () => {
    const phrase = 'river runs'
    const offsets = phraseOffsets(riverUnit.text, phrase)
    const result = buildAnchor([riverUnit], {
      start: { address: riverUnit.address, codePointOffset: offsets.start },
      end: { address: riverUnit.address, codePointOffset: offsets.end },
    })
    assert.equal(result.ok, true)
    assert.equal(result.anchor.quote.exact, phrase)
    assert.equal(result.anchor.start.address, riverUnit.address)
    assert.equal(result.anchor.end.address, riverUnit.address)
    assert.equal(result.anchor.start.codePointOffset, offsets.start)
    assert.equal(result.anchor.end.codePointOffset, offsets.end)
    assert.deepEqual(result.anchor.coveredAddresses, [riverUnit.address])
    assert.equal(result.anchor.quote.prefix, 'The ')
    assert.equal(result.anchor.quote.suffix, ' through the valley at dawn.')
  })

  test('joins quote pieces with a newline across three units and lists coveredAddresses in order', () => {
    const units = [riverUnit, bridgeUnit, oakUnit]
    const start = phraseOffsets(riverUnit.text, 'valley at dawn.')
    const end = phraseOffsets(oakUnit.text, 'Children')
    const result = buildAnchor(units, {
      start: { address: riverUnit.address, codePointOffset: start.start },
      end: { address: oakUnit.address, codePointOffset: end.end },
    })
    assert.equal(result.ok, true)
    assert.equal(
      result.anchor.quote.exact,
      'valley at dawn.\nA wooden bridge crosses the stream.\nChildren',
    )
    assert.deepEqual(result.anchor.coveredAddresses, [
      riverUnit.address,
      bridgeUnit.address,
      oakUnit.address,
    ])
    assert.equal(result.anchor.canonicalStart, riverUnit.address)
    assert.equal(result.anchor.canonicalEnd, oakUnit.address)
  })

  test('captures at most 32 code points of prefix and suffix', () => {
    const before = 'Yesterday the travelers reached a quiet town near the river and '
    const phrase = 'sat down'
    const after = ' beside the market stalls to share a simple meal together.'
    const unit = authoredUnit(1, `${before}${phrase}${after}`)
    assert.ok(Array.from(before).length > 32)
    assert.ok(Array.from(after).length > 32)
    const offsets = phraseOffsets(unit.text, phrase)
    const result = buildAnchor([unit], {
      start: { address: unit.address, codePointOffset: offsets.start },
      end: { address: unit.address, codePointOffset: offsets.end },
    })
    assert.equal(result.ok, true)
    assert.equal(result.anchor.quote.exact, phrase)
    assert.equal(result.anchor.quote.prefix, Array.from(before).slice(-32).join(''))
    assert.equal(result.anchor.quote.suffix, Array.from(after).slice(0, 32).join(''))
    assert.equal(Array.from(result.anchor.quote.prefix).length, 32)
    assert.equal(Array.from(result.anchor.quote.suffix).length, 32)
  })

  test('offsets are Unicode code points, so an astral character before the selection still slices the right words', () => {
    const unit = authoredUnit(1, '𐤀 keep these words after.')
    const phrase = 'keep these words'
    const offsets = phraseOffsets(unit.text, phrase)
    assert.equal(offsets.start, 2)
    const result = buildAnchor([unit], {
      start: { address: unit.address, codePointOffset: offsets.start },
      end: { address: unit.address, codePointOffset: offsets.end },
    })
    assert.equal(result.ok, true)
    assert.equal(result.anchor.quote.exact, phrase)
    assert.equal(result.anchor.quote.prefix, '𐤀 ')
    assert.equal(
      sliceByCodePoints(unit.text, result.anchor.start.codePointOffset, result.anchor.end.codePointOffset),
      phrase,
    )
  })

  test('unknown address is unknown-address', () => {
    const result = buildAnchor([riverUnit], {
      start: { address: 'test:unit:missing', codePointOffset: 0 },
      end: { address: riverUnit.address, codePointOffset: 4 },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'unknown-address')
  })

  test('end before start is invalid-range', () => {
    const result = buildAnchor([riverUnit, bridgeUnit, oakUnit], {
      start: { address: oakUnit.address, codePointOffset: 0 },
      end: { address: riverUnit.address, codePointOffset: 5 },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid-range')
  })

  test('an offset past the text is invalid-range', () => {
    const length = Array.from(riverUnit.text).length
    const result = buildAnchor([riverUnit], {
      start: { address: riverUnit.address, codePointOffset: 0 },
      end: { address: riverUnit.address, codePointOffset: length + 1 },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid-range')
  })

  test('a whitespace-only selection is invalid-range', () => {
    const unit = authoredUnit(1, 'hello   world')
    const result = buildAnchor([unit], {
      start: { address: unit.address, codePointOffset: 5 },
      end: { address: unit.address, codePointOffset: 8 },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid-range')
  })

  test('101 units is highlight-too-long', () => {
    const units = Array.from({ length: HIGHLIGHT_MAX_UNITS + 1 }, (_, index) => (
      authoredUnit(index + 1, 'A short line written for this test.')
    ))
    const last = units[units.length - 1]
    const result = buildAnchor(units, {
      start: { address: units[0].address, codePointOffset: 0 },
      end: { address: last.address, codePointOffset: Array.from(last.text).length },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'highlight-too-long')
  })

  test('10,001 code points is highlight-too-long with HIGHLIGHT_LIMIT_EXPLANATION', () => {
    const unit = authoredUnit(1, 'x'.repeat(HIGHLIGHT_MAX_CODE_POINTS + 1))
    const result = buildAnchor([unit], {
      start: { address: unit.address, codePointOffset: 0 },
      end: { address: unit.address, codePointOffset: HIGHLIGHT_MAX_CODE_POINTS + 1 },
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'highlight-too-long')
    assert.equal(result.message, HIGHLIGHT_LIMIT_EXPLANATION)
  })
})

describe('resolveAnchor', () => {
  const phrase = 'river runs'
  const offsets = phraseOffsets(riverUnit.text, phrase)
  const built = buildAnchor([riverUnit], {
    start: { address: riverUnit.address, codePointOffset: offsets.start },
    end: { address: riverUnit.address, codePointOffset: offsets.end },
  })

  test('unchanged text resolves at the same offsets', () => {
    const result = resolveAnchor([riverUnit], built.anchor)
    assert.equal(result.status, 'resolved')
    assert.equal(result.moved, undefined)
    assert.deepEqual(result.start, built.anchor.start)
    assert.deepEqual(result.end, built.anchor.end)
    assert.deepEqual(result.coveredAddresses, [riverUnit.address])
  })

  test('text inserted before the quote resolves with moved:true and new offsets that slice the same words', () => {
    const movedUnit = authoredUnit(1, 'The cold river runs through the valley at dawn.')
    const result = resolveAnchor([movedUnit], built.anchor)
    assert.equal(result.status, 'resolved')
    assert.equal(result.moved, true)
    assert.equal(
      sliceByCodePoints(movedUnit.text, result.start.codePointOffset, result.end.codePointOffset),
      phrase,
    )
    assert.ok(result.start.codePointOffset > offsets.start)
    assert.deepEqual(result.coveredAddresses, [movedUnit.address])
  })

  test('a deleted quote is needs-review', () => {
    const result = resolveAnchor([authoredUnit(1, 'The valley is quiet at dawn.')], built.anchor)
    assert.equal(result.status, 'needs-review')
    assert.equal(result.candidateCount, 0)
  })

  test('the quote appearing twice with identical context is needs-review', () => {
    // A leading space makes the saved offsets miss so re-anchoring must search.
    const twice = authoredUnit(
      1,
      ' The river runs through the valley at dawn. The river runs through the valley at dawn.',
    )
    const result = resolveAnchor([twice], built.anchor)
    assert.equal(result.status, 'needs-review')
    assert.equal(result.candidateCount, 2)
  })

  test('appearing twice but only one with the saved prefix and suffix resolves to that one', () => {
    const twice = authoredUnit(
      1,
      'A river runs through the valley at dawn. The river runs through the valley at dawn.',
    )
    const result = resolveAnchor([twice], built.anchor)
    assert.equal(result.status, 'resolved')
    assert.equal(result.moved, true)
    assert.equal(
      sliceByCodePoints(twice.text, result.start.codePointOffset, result.end.codePointOffset),
      phrase,
    )
    const before = sliceByCodePoints(twice.text, 0, result.start.codePointOffset)
    assert.equal(before.endsWith('The '), true)
    assert.equal(before.endsWith('A '), false)
  })
})

describe('empty edges and corrected spacing', () => {
  // John 3:17 and 3:18 as the World English Bible Updated reads them, before and after its
  // contractions were read whole ("doesn’ t" became "doesn’t").
  const before = [
    { address: 'bible:osis:JHN.3.17', text: 'For God didn’ t send his Son into the world to judge the world, but that the world should be saved through him.' },
    { address: 'bible:osis:JHN.3.18', text: 'He who believes in him is not judged. He who doesn’ t believe has been judged already, because he has not believed in the name of the only born Son of God.' },
  ]
  const after = before.map((unit) => ({ ...unit, text: unit.text.replaceAll('’ t', '’t') }))
  const endOf = (unit) => Array.from(unit.text).length

  test('a selection that starts after the last character of a verse marks the next verse only', () => {
    const result = buildAnchor(before, { start: { address: before[0].address, codePointOffset: endOf(before[0]) }, end: { address: before[1].address, codePointOffset: endOf(before[1]) } })
    assert.equal(result.ok, true)
    assert.equal(result.anchor.canonicalStart, 'bible:osis:JHN.3.18')
    assert.deepEqual(result.anchor.start, { address: 'bible:osis:JHN.3.18', codePointOffset: 0 })
    assert.deepEqual(result.anchor.coveredAddresses, ['bible:osis:JHN.3.18'])
    assert.equal(result.anchor.quote.exact, before[1].text)
    // Ending at the very start of a verse leaves that verse out too.
    const ending = buildAnchor(before, { start: { address: before[0].address, codePointOffset: 4 }, end: { address: before[1].address, codePointOffset: 0 } })
    assert.equal(ending.anchor.canonicalEnd, 'bible:osis:JHN.3.17')
    assert.deepEqual(ending.anchor.end, { address: 'bible:osis:JHN.3.17', codePointOffset: endOf(before[0]) })
  })

  test('a saved highlight with an empty first edge resolves to the verse it marks', () => {
    // How such a highlight was saved before edges were trimmed: from the end of 3:17.
    const saved = {
      canonicalStart: 'bible:osis:JHN.3.17', canonicalEnd: 'bible:osis:JHN.3.18',
      start: { address: 'bible:osis:JHN.3.17', codePointOffset: endOf(before[0]) },
      end: { address: 'bible:osis:JHN.3.18', codePointOffset: endOf(before[1]) },
      quote: { exact: `\n${before[1].text}`, prefix: 'rld should be saved through him.', suffix: '' },
    }
    const resolved = resolveAnchor(before, saved)
    assert.equal(resolved.status, 'resolved')
    assert.equal(resolved.moved, true)
    assert.equal(resolved.canonicalStart, 'bible:osis:JHN.3.18')
    assert.deepEqual(resolved.coveredAddresses, ['bible:osis:JHN.3.18'])
    // After the spacing was corrected the exact words are gone, but they appear once with only
    // their spacing changed: the highlight follows them.
    const respaced = resolveAnchor(after, saved)
    assert.equal(respaced.status, 'resolved')
    assert.deepEqual(respaced.start, { address: 'bible:osis:JHN.3.18', codePointOffset: 0 })
    assert.deepEqual(respaced.end, { address: 'bible:osis:JHN.3.18', codePointOffset: endOf(after[1]) })
    // Found by searching, so it is anchored afresh; once it is, resolving again changes nothing.
    assert.equal(respaced.moved, true)
    const fresh = buildAnchor(after, { start: respaced.start, end: respaced.end })
    assert.equal(fresh.anchor.quote.exact, after[1].text)
    const again = resolveAnchor(after, { ...saved, ...fresh.anchor })
    assert.equal(again.status, 'resolved')
    assert.equal(again.moved, undefined)
  })

  test('words that appear twice once spacing is ignored still ask for review', () => {
    const twice = [{ address: 'test:unit:1', text: 'He who doesn’t believe. He who doesn’t believe.' }]
    const saved = { canonicalStart: 'test:unit:1', canonicalEnd: 'test:unit:1', start: { address: 'test:unit:1', codePointOffset: 0 }, end: { address: 'test:unit:1', codePointOffset: 5 }, quote: { exact: 'doesn’ t believe', prefix: '', suffix: '' } }
    assert.deepEqual(resolveAnchor(twice, saved), { status: 'needs-review', candidateCount: 2 })
  })
})

test('a quote keeps its place when a poem regains its line breaks, even as a refrain', () => {
  const refrain = 'Much do I know, and more can see'
  const flat = authoredUnit(1, `${refrain} of the fate of the gods. ${refrain} of the fate of the gods.`)
  const lined = authoredUnit(1, `${refrain}\nof the fate of the gods. ${refrain}\nof the fate of the gods.`)
  const end = flat.text.indexOf('gods') + 4
  const anchor = {
    start: { address: flat.address, codePointOffset: 0 },
    end: { address: flat.address, codePointOffset: end },
    canonicalStart: flat.address,
    quote: { exact: flat.text.slice(0, end), prefix: '', suffix: ' Much do I know' },
  }
  const result = resolveAnchor([lined], anchor)
  assert.equal(result.status, 'resolved')
})
