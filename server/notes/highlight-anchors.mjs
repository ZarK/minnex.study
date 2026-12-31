// Exact, edition-specific Highlight anchoring (docs/M6-notes-links-and-highlights.md: Corpus
// Highlight). Pure functions over an edition's ordered reading units; nothing here touches the
// DOM or the disk.
//
// A Highlight is one continuous run of characters in one edition. Offsets are Unicode code
// points into the normalized `ReadingUnit.text`, never DOM positions, and the end offset is
// exclusive. The saved quote with its surrounding context and a fingerprint let a Highlight
// find its words again after an edition update; when that search is not unique the Highlight
// asks for review and never jumps to a guessed phrase.

import { appendAll } from '../array-safe.mjs'
import { createHash } from 'node:crypto'

export const HIGHLIGHT_MAX_CODE_POINTS = 10_000
export const HIGHLIGHT_MAX_UNITS = 100
export const HIGHLIGHT_LIMIT_EXPLANATION = `A highlight can cover up to ${HIGHLIGHT_MAX_UNITS} verses, lines, or paragraphs, or ${HIGHLIGHT_MAX_CODE_POINTS.toLocaleString('en-US')} characters. Select a shorter stretch and try again.`

const CONTEXT_CODE_POINTS = 32
// How many units around the saved start a moved quote is searched for before the Highlight
// is handed to the reader for review.
const REANCHOR_WINDOW_UNITS = 200
// Units are joined with a separator that cannot appear inside unit text, so a quote that
// crosses a boundary only ever matches across the same kind of boundary.
const UNIT_SEPARATOR = '\n'

export function codePoints(text) {
  return Array.from(text)
}

export function fingerprintOf(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)
}

function indexUnits(units) {
  const byAddress = new Map()
  units.forEach((unit, index) => byAddress.set(unit.address, index))
  return byAddress
}

// A span never starts after a unit's last character or ends before a unit's first one: such an
// edge marks nothing in that unit, so it moves to the neighbouring unit (a drag that began just
// past the end of John 3:17 marks John 3:18 only).
function trimmedSpan(units, { startIndex, startOffset, endIndex, endOffset }) {
  while (startIndex < endIndex && startOffset >= codePoints(units[startIndex].text).length) { startIndex += 1; startOffset = 0 }
  while (endIndex > startIndex && endOffset === 0) { endIndex -= 1; endOffset = codePoints(units[endIndex].text).length }
  return { startIndex, startOffset, endIndex, endOffset }
}

// Builds the persisted anchor for a selection, or reports why the selection cannot be kept.
export function buildAnchor(units, requested) {
  const byAddress = indexUnits(units)
  const requestedStart = byAddress.get(requested.start?.address)
  const requestedEnd = byAddress.get(requested.end?.address)
  if (requestedStart === undefined || requestedEnd === undefined) {
    return { ok: false, code: 'unknown-address', message: 'The selected text is not part of this edition.' }
  }
  if (requestedEnd < requestedStart) return { ok: false, code: 'invalid-range', message: 'The selection ends before it begins.' }
  const unitCount = requestedEnd - requestedStart + 1
  if (unitCount > HIGHLIGHT_MAX_UNITS) return { ok: false, code: 'highlight-too-long', message: HIGHLIGHT_LIMIT_EXPLANATION }
  const offsetsFit = [requested.start.codePointOffset, requested.end.codePointOffset].every((offset) => Number.isInteger(offset) && offset >= 0)
    && requested.start.codePointOffset <= codePoints(units[requestedStart].text).length
  if (!offsetsFit) return { ok: false, code: 'invalid-range', message: 'The selection does not fit the text it was made in.' }

  const { startIndex, startOffset, endIndex, endOffset } = trimmedSpan(units, {
    startIndex: requestedStart, startOffset: requested.start.codePointOffset, endIndex: requestedEnd, endOffset: requested.end.codePointOffset,
  })
  const selection = {
    start: { address: units[startIndex].address, codePointOffset: startOffset },
    end: { address: units[endIndex].address, codePointOffset: endOffset },
  }
  const pieces = []
  for (let index = startIndex; index <= endIndex; index += 1) {
    const points = codePoints(units[index].text)
    const from = index === startIndex ? selection.start.codePointOffset : 0
    const to = index === endIndex ? selection.end.codePointOffset : points.length
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > points.length || from > to) {
      return { ok: false, code: 'invalid-range', message: 'The selection does not fit the text it was made in.' }
    }
    pieces.push(points.slice(from, to).join(''))
  }
  const exact = pieces.join(UNIT_SEPARATOR)
  const exactLength = codePoints(exact).length
  if (exact.trim().length === 0) return { ok: false, code: 'invalid-range', message: 'Select some text to highlight.' }
  if (exactLength > HIGHLIGHT_MAX_CODE_POINTS) return { ok: false, code: 'highlight-too-long', message: HIGHLIGHT_LIMIT_EXPLANATION }

  const startPoints = codePoints(units[startIndex].text)
  const endPoints = codePoints(units[endIndex].text)
  const prefix = startPoints.slice(Math.max(0, selection.start.codePointOffset - CONTEXT_CODE_POINTS), selection.start.codePointOffset).join('')
  const suffix = endPoints.slice(selection.end.codePointOffset, selection.end.codePointOffset + CONTEXT_CODE_POINTS).join('')
  return {
    ok: true,
    anchor: {
      canonicalStart: units[startIndex].address,
      canonicalEnd: units[endIndex].address,
      start: { address: units[startIndex].address, codePointOffset: selection.start.codePointOffset },
      end: { address: units[endIndex].address, codePointOffset: selection.end.codePointOffset },
      quote: { exact, prefix, suffix },
      textFingerprint: fingerprintOf(JSON.stringify([prefix, exact, suffix])),
      coveredAddresses: units.slice(startIndex, endIndex + 1).map((unit) => unit.address),
    },
  }
}

function quoteAt(units, startIndex, endIndex, startOffset, endOffset) {
  const pieces = []
  for (let index = startIndex; index <= endIndex; index += 1) {
    const points = codePoints(units[index].text)
    const from = index === startIndex ? startOffset : 0
    const to = index === endIndex ? endOffset : points.length
    if (from > points.length || to > points.length || from > to) return null
    pieces.push(points.slice(from, to).join(''))
  }
  return pieces.join(UNIT_SEPARATOR)
}

const sameWords = (left, right) => left.replace(/\s+/gu, ' ') === right.replace(/\s+/gu, ' ')

// Where a saved Highlight sits in the edition as it is installed now.
//   resolved      the saved offsets still hold the saved words (or they moved to exactly one place)
//   needs-review  the words are gone, or appear in more than one candidate place
//
// A resolved span is trimmed of empty edges (trimmedSpan), and names its canonical start and
// end. `moved` says the span differs from the saved one, so the caller can keep the new one.
// When the exact words are gone but the same words appear once with only their spacing
// changed (an edition reading corrected "didn’ t" to "didn’t"), the Highlight follows them.
export function resolveAnchor(units, highlight) {
  const byAddress = indexUnits(units)
  const startIndex = byAddress.get(highlight.start.address)
  const endIndex = byAddress.get(highlight.end.address)
  if (startIndex !== undefined && endIndex !== undefined && endIndex >= startIndex) {
    const current = quoteAt(units, startIndex, endIndex, highlight.start.codePointOffset, highlight.end.codePointOffset)
    // Words that hold their place with only their spacing changed (a poem's lines restored) are
    // still these words, however often they recur nearby.
    if (current && current !== highlight.quote.exact && sameWords(current, highlight.quote.exact)) {
      return resolvedSpan(units, highlight, { startIndex, startOffset: highlight.start.codePointOffset, endIndex, endOffset: highlight.end.codePointOffset }, true)
    }
    if (current === highlight.quote.exact) {
      return resolvedSpan(units, highlight, { startIndex, startOffset: highlight.start.codePointOffset, endIndex, endOffset: highlight.end.codePointOffset })
    }
  }

  const center = startIndex ?? byAddress.get(highlight.canonicalStart)
  const windowStart = center === undefined ? 0 : Math.max(0, center - REANCHOR_WINDOW_UNITS)
  const windowEnd = center === undefined ? units.length : Math.min(units.length, center + REANCHOR_WINDOW_UNITS)
  const candidates = findQuote(units, windowStart, windowEnd, highlight.quote)
  if (candidates.length === 1) return resolvedSpan(units, highlight, candidates[0], true)
  if (candidates.length === 0) {
    const respaced = findQuoteIgnoringSpacing(units, windowStart, windowEnd, highlight.quote.exact)
    if (respaced.length === 1) return resolvedSpan(units, highlight, respaced[0], true)
    return { status: 'needs-review', candidateCount: respaced.length }
  }
  return { status: 'needs-review', candidateCount: candidates.length }
}

// `searched`: the words were found by searching, not at the saved offsets, so the saved quote
// no longer reads there exactly and the caller anchors it afresh.
function resolvedSpan(units, highlight, span, searched = false) {
  const { startIndex, startOffset, endIndex, endOffset } = trimmedSpan(units, span)
  const start = { address: units[startIndex].address, codePointOffset: startOffset }
  const end = { address: units[endIndex].address, codePointOffset: endOffset }
  const moved = searched || start.address !== highlight.start.address || start.codePointOffset !== highlight.start.codePointOffset
    || end.address !== highlight.end.address || end.codePointOffset !== highlight.end.codePointOffset
  return {
    status: 'resolved',
    ...(moved ? { moved: true } : {}),
    start,
    end,
    canonicalStart: start.address,
    canonicalEnd: end.address,
    coveredAddresses: units.slice(startIndex, endIndex + 1).map((unit) => unit.address),
  }
}

// Every place the quote's characters occur in the window when spaces and unit boundaries are
// left out on both sides, mapped back to real offsets: the first and last matched characters
// bound the span.
function findQuoteIgnoringSpacing(units, windowStart, windowEnd, exact) {
  const needle = codePoints(exact).filter((point) => !/\s/u.test(point))
  if (needle.length === 0) return []
  const letters = []
  for (let index = windowStart; index < windowEnd; index += 1) {
    codePoints(units[index].text).forEach((point, offset) => {
      if (!/\s/u.test(point)) letters.push({ point, unit: index, offset })
    })
  }
  const found = []
  outer: for (let at = 0; at <= letters.length - needle.length; at += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (letters[at + offset].point !== needle[offset]) continue outer
    }
    const first = letters[at]
    const last = letters[at + needle.length - 1]
    found.push({ startIndex: first.unit, startOffset: first.offset, endIndex: last.unit, endOffset: last.offset + 1 })
  }
  return found
}

// Every place the exact quote occurs inside the window, narrowed by the saved prefix and
// suffix when the bare quote is ambiguous.
function findQuote(units, windowStart, windowEnd, quote) {
  const unitPoints = []
  const joined = []
  const starts = []
  for (let index = windowStart; index < windowEnd; index += 1) {
    const points = codePoints(units[index].text)
    unitPoints.push(points)
    starts.push(joined.length)
    appendAll(joined, points)
    if (index < windowEnd - 1) joined.push(UNIT_SEPARATOR)
  }
  const needle = codePoints(quote.exact)
  if (needle.length === 0 || needle.length > joined.length) return []

  const positions = []
  outer: for (let at = 0; at <= joined.length - needle.length; at += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (joined[at + offset] !== needle[offset]) continue outer
    }
    positions.push(at)
  }
  const locate = (position) => {
    let unit = starts.length - 1
    while (unit > 0 && starts[unit] > position) unit -= 1
    return { unit, offset: position - starts[unit] }
  }
  const withContext = positions.filter((position) => {
    const before = joined.slice(Math.max(0, position - codePoints(quote.prefix).length), position).join('')
    const after = joined.slice(position + needle.length, position + needle.length + codePoints(quote.suffix).length).join('')
    return before.endsWith(quote.prefix.split(UNIT_SEPARATOR).pop() ?? '') && after.startsWith(quote.suffix.split(UNIT_SEPARATOR)[0] ?? '')
  })
  const chosen = positions.length > 1 && withContext.length > 0 ? withContext : positions
  return chosen.map((position) => {
    const from = locate(position)
    const to = locate(position + needle.length)
    return { startIndex: windowStart + from.unit, startOffset: from.offset, endIndex: windowStart + to.unit, endOffset: to.offset }
  })
}
