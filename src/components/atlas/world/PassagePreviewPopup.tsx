// The map's passage preview: hovering (or first-tapping, or keyboard-selecting) a
// passage-backed marker shows the place name, its reference, and a sentence-centered excerpt
// from the actual installed text highlighting the subject and place, with "Go to text" jumping
// straight to the reading workspace. The text comes from the same /passage endpoint the reading
// workspace uses (or a pre-extracted excerpt from the same installed text) — never a paraphrase.
// Fetches are cached per address so waving the pointer across a crowded coastline never
// re-downloads the same verse.

import { BookOpenIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { workIdOfAddress } from '../../../domain/corpus'
import type { EntityReference, Reference } from '../../../domain/corpus'
import { fetchPassage } from '../../../resources/corpus-api'
import { mergeClassNames } from '../../merge-class-names'

// What a passage-backed marker offers the popup. `key` identifies the marker (so moving
// between markers swaps content), `point` is the marker's lon/lat (the parent projects it to
// screen space), and `editionId` is the installed edition preview text may be read from —
// null when no edition of that corpus is installed, in which case the popup still shows the
// reference and the "Go to text" action, just without preview text it cannot honestly have.
export interface PassagePreviewTarget {
  key: string
  title: string
  subtitle?: string | null
  corpusId: string | null
  editionId: string | null
  address: string | null
  displayAddress: string | null
  point: readonly [number, number]
  subjectEntityKey?: string
  subjectLabel?: string
  placeEntityKey?: string
  placeLabel?: string
  excerpt?: string
}

const DEFAULT_KWIC_MAX_CHARS = 240

// A passage's opening lines between quotation marks, unless the text already opens with one of
// its own (dialogue), which would otherwise show doubled.
export function quotedPassage(text: string): string {
  return /^[“"‘'«„]/u.test(text) ? text : `“${text}”`
}

export interface KwicHighlightRange {
  start: number
  end: number
  role: 'subject' | 'place'
}

export interface KwicExcerptOptions {
  subjectEntityKey?: string
  subjectLabel?: string
  placeEntityKey?: string
  placeLabel?: string
  excerpt?: string
  maxChars?: number
}

export interface KwicExcerptResult {
  text: string
  highlights: readonly KwicHighlightRange[]
  matchedSubject: boolean
  matchedPlace: boolean
}

export interface KwicSegment {
  text: string
  role: 'plain' | 'subject' | 'place'
}

interface IndexedSentence {
  index: number
  start: number
  end: number
}

interface SpanMatch {
  start: number
  end: number
  role: 'subject' | 'place'
}

// Common abbreviations that end in a period without terminating a sentence.
const NON_TERMINAL_ABBREVIATION = /(?:^|[\s(“"‘'\[(])(?:Mr|Mrs|Ms|Dr|St|Prof|Rev|Gen|Col|Capt|Lt|Jr|Sr|vs|etc|cf|eg|ie|e\.g|i\.e|No|Vol|Ch|Fig|c|ca|B\.C|A\.D|[A-Z])\.$/u

// Collapses whitespace into single spaces and trims outer whitespace while recording a mapping
// from every UTF-16 index in `raw` to its corresponding index in the collapsed string.
function normalizeTextWithMap(raw: string): { text: string; mapIndex: (index: number) => number } {
  const trimmedStart = raw.search(/\S/u)
  if (trimmedStart === -1) return { text: '', mapIndex: () => 0 }
  let trimmedEnd = raw.length
  while (trimmedEnd > trimmedStart && /\s/u.test(raw[trimmedEnd - 1])) trimmedEnd -= 1

  const chars: string[] = []
  const origToNorm = new Int32Array(raw.length + 1)
  let inSpace = false
  let normPos = 0

  for (let i = 0; i < raw.length; i += 1) {
    origToNorm[i] = normPos
    if (i < trimmedStart || i >= trimmedEnd) continue
    const ch = raw[i]
    if (/\s/u.test(ch)) {
      if (!inSpace) {
        chars.push(' ')
        normPos += 1
        inSpace = true
      }
    } else {
      chars.push(ch)
      normPos += 1
      inSpace = false
    }
  }
  origToNorm[raw.length] = normPos

  return {
    text: chars.join(''),
    mapIndex: (index: number) => origToNorm[Math.max(0, Math.min(raw.length, index))],
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function cleanLabelForMatch(label?: string | null): string | null {
  if (typeof label !== 'string') return null
  // Strip trailing numeric disambiguators like "Beersheba 2" without touching real titles.
  const cleaned = label.replace(/\s+\d+$/u, '').trim()
  return cleaned.length > 0 ? cleaned : null
}

function bareKeyTail(key: string): string {
  const colon = key.lastIndexOf(':')
  const tail = colon >= 0 ? key.slice(colon + 1) : key
  const at = tail.indexOf('@')
  return (at > 0 ? tail.slice(0, at) : tail).trim().toLocaleLowerCase('en-US')
}

function matchesEntityTarget(
  entity: EntityReference,
  targetKey?: string,
  targetLabel?: string,
): boolean {
  if (targetKey) {
    const wanted = targetKey.trim().toLocaleLowerCase('en-US')
    const entityKey = entity.key?.trim().toLocaleLowerCase('en-US') ?? ''
    const entityNodeId = entity.nodeId?.trim().toLocaleLowerCase('en-US') ?? ''
    if (wanted && (entityKey === wanted || entityNodeId === wanted)) return true
    const wantedTail = bareKeyTail(wanted)
    if (wantedTail && (bareKeyTail(entityKey) === wantedTail || (entityNodeId && bareKeyTail(entityNodeId) === wantedTail))) {
      return true
    }
  }
  const cleanTarget = cleanLabelForMatch(targetLabel)
  if (cleanTarget) {
    const cleanEntity = cleanLabelForMatch(entity.label)
    if (cleanEntity && cleanEntity.toLocaleLowerCase('en-US') === cleanTarget.toLocaleLowerCase('en-US')) {
      return true
    }
  }
  return false
}

function findLabelSpans(text: string, label: string, role: 'subject' | 'place'): SpanMatch[] {
  const clean = cleanLabelForMatch(label)
  if (!clean) return []
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(clean)}(?![\\p{L}\\p{N}])`, 'giu')
  const matches: SpanMatch[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    matches.push({ start: match.index, end: match.index + match[0].length, role })
  }
  return matches
}

function splitSentences(text: string): IndexedSentence[] {
  if (!text) return []
  const sentences: IndexedSentence[] = []
  let start = 0
  const length = text.length

  for (let i = 0; i < length; i += 1) {
    const ch = text[i]
    if (ch !== '.' && ch !== '!' && ch !== '?') continue
    // Do not split inside an ellipsis ("...") or a common abbreviation ("Mr.", "St.").
    if (ch === '.' && (text[i + 1] === '.' || (i > 0 && text[i - 1] === '.'))) continue
    if (ch === '.' && NON_TERMINAL_ABBREVIATION.test(text.slice(start, i + 1))) continue

    // Absorb closing quotation marks or parentheses attached to the sentence end.
    let end = i + 1
    while (end < length && /["”’')\]»]/u.test(text[end])) end += 1
    if (end >= length) break
    if (text[end] !== ' ') continue

    // Only split when the following token looks like the start of a new sentence (a capital
    // letter, digit, opening quote/bracket) or after `?`/`!`.
    let next = end
    while (next < length && text[next] === ' ') next += 1
    if (next >= length) break
    const afterQuotes = text.slice(next).replace(/^[“"‘'«„(\[]+/u, '')
    const startsSentence = ch !== '.' || /^[\p{Lu}\p{Lt}\d]/u.test(afterQuotes)
    if (!startsSentence) continue

    const trimmedEnd = trimEndSpace(text, start, end)
    if (trimmedEnd > start) {
      sentences.push({ index: sentences.length, start, end: trimmedEnd })
    }
    start = next
    i = next - 1
  }

  const finalEnd = trimEndSpace(text, start, length)
  if (finalEnd > start) {
    sentences.push({ index: sentences.length, start, end: finalEnd })
  }
  return sentences.length > 0 ? sentences : [{ index: 0, start: 0, end: length }]
}

function trimEndSpace(text: string, start: number, end: number): number {
  let cursor = end
  while (cursor > start && text[cursor - 1] === ' ') cursor -= 1
  return cursor
}

function snapStartToWord(text: string, pos: number, minStart: number, maxStart: number): number {
  if (pos <= minStart) return minStart
  if (text[pos - 1] === ' ') return pos
  const nextSpace = text.indexOf(' ', pos)
  if (nextSpace !== -1 && nextSpace + 1 <= maxStart) return nextSpace + 1
  return Math.min(pos, maxStart)
}

function snapEndToWord(text: string, pos: number, minEnd: number, maxEnd: number): number {
  if (pos >= maxEnd) return maxEnd
  if (text[pos] === ' ') return pos
  const prevSpace = text.lastIndexOf(' ', pos)
  if (prevSpace > minEnd) return prevSpace
  return Math.max(pos, minEnd)
}

function stripTrailingJoinPunctuation(value: string): string {
  return value.replace(/[\s,;:\-–—]+$/u, '')
}

interface SlicedWindow {
  text: string
  slices: Array<{ origStart: number; origEnd: number; outOffset: number }>
}

// Trims `text[segStart..segEnd]` to at most `maxChars`, keeping `anchorStart..anchorEnd`
// centered and intact, adding leading/trailing `…` only where the segment was cut mid-sentence.
function trimSegmentAroundAnchor(
  text: string,
  segStart: number,
  segEnd: number,
  anchorStart: number,
  anchorEnd: number,
  maxChars: number,
  options: { allowLeadingEllipsis?: boolean; allowTrailingEllipsis?: boolean } = {},
): SlicedWindow {
  const allowLeading = options.allowLeadingEllipsis ?? true
  const allowTrailing = options.allowTrailingEllipsis ?? true
  const segLen = segEnd - segStart
  if (segLen <= maxChars) {
    return {
      text: text.slice(segStart, segEnd),
      slices: [{ origStart: segStart, origEnd: segEnd, outOffset: 0 }],
    }
  }

  const clampedAnchorStart = Math.max(segStart, Math.min(segEnd, anchorStart))
  const clampedAnchorEnd = Math.max(clampedAnchorStart, Math.min(segEnd, anchorEnd))
  const anchorSpan = clampedAnchorEnd - clampedAnchorStart
  const reserve = (allowLeading ? 1 : 0) + (allowTrailing ? 1 : 0)
  const budget = Math.max(16, maxChars - reserve)

  let winStart: number
  let winEnd: number
  if (anchorSpan >= budget) {
    winStart = clampedAnchorStart
    winEnd = Math.min(segEnd, clampedAnchorStart + budget)
  } else {
    const spare = budget - anchorSpan
    const leftPad = Math.floor(spare / 2)
    winStart = Math.max(segStart, clampedAnchorStart - leftPad)
    winEnd = Math.min(segEnd, winStart + budget)
    if (winEnd - winStart < budget) {
      winStart = Math.max(segStart, winEnd - budget)
    }
  }

  const cutStart = winStart > segStart
  const cutEnd = winEnd < segEnd
  if (cutStart) winStart = snapStartToWord(text, winStart, segStart, clampedAnchorStart)
  if (cutEnd) winEnd = snapEndToWord(text, winEnd, clampedAnchorEnd, segEnd)
  while (winStart < winEnd && text[winStart] === ' ') winStart += 1
  while (winEnd > winStart && text[winEnd - 1] === ' ') winEnd -= 1

  const prefix = cutStart && allowLeading ? '…' : ''
  const suffix = cutEnd && allowTrailing ? '…' : ''
  let body = text.slice(winStart, winEnd)
  if (suffix) {
    const cleaned = stripTrailingJoinPunctuation(body)
    if (cleaned.length >= clampedAnchorEnd - winStart) {
      body = cleaned
      winEnd = winStart + body.length
    }
  }

  return {
    text: `${prefix}${body}${suffix}`,
    slices: [{ origStart: winStart, origEnd: winEnd, outOffset: prefix.length }],
  }
}

function joinDualSnippets(
  text: string,
  firstSeg: { start: number; end: number },
  firstAnchor: SpanMatch,
  secondSeg: { start: number; end: number },
  secondAnchor: SpanMatch,
  maxChars: number,
): SlicedWindow {
  const joiner = ' … '
  const available = Math.max(32, maxChars - joiner.length)
  const firstBudget = Math.floor(available / 2)
  const first = trimSegmentAroundAnchor(
    text,
    firstSeg.start,
    firstSeg.end,
    firstAnchor.start,
    firstAnchor.end,
    firstBudget,
    { allowLeadingEllipsis: true, allowTrailingEllipsis: false },
  )
  const secondBudget = Math.max(16, available - first.text.length)
  const second = trimSegmentAroundAnchor(
    text,
    secondSeg.start,
    secondSeg.end,
    secondAnchor.start,
    secondAnchor.end,
    secondBudget,
    { allowLeadingEllipsis: false, allowTrailingEllipsis: true },
  )

  // Trim dangling commas/spaces right before the joiner without disturbing highlights inside first.
  const firstClean = stripTrailingJoinPunctuation(first.text)
  const firstLen = firstClean.length
  const firstSlice = first.slices[0]
  const adjustedFirstEnd = Math.min(firstSlice.origEnd, firstSlice.origStart + Math.max(0, firstLen - firstSlice.outOffset))
  const secondBaseOffset = firstLen + joiner.length

  return {
    text: `${firstClean}${joiner}${second.text}`,
    slices: [
      { origStart: firstSlice.origStart, origEnd: adjustedFirstEnd, outOffset: firstSlice.outOffset },
      ...second.slices.map((slice) => ({
        origStart: slice.origStart,
        origEnd: slice.origEnd,
        outOffset: secondBaseOffset + slice.outOffset,
      })),
    ],
  }
}

function projectHighlights(
  spans: readonly SpanMatch[],
  slices: readonly { origStart: number; origEnd: number; outOffset: number }[],
  outLength: number,
): KwicHighlightRange[] {
  const projected: KwicHighlightRange[] = []
  for (const span of spans) {
    for (const slice of slices) {
      if (span.end <= slice.origStart || span.start >= slice.origEnd) continue
      const clippedStart = Math.max(span.start, slice.origStart)
      const clippedEnd = Math.min(span.end, slice.origEnd)
      const start = slice.outOffset + (clippedStart - slice.origStart)
      const end = slice.outOffset + (clippedEnd - slice.origStart)
      if (start >= 0 && end > start && end <= outLength) {
        projected.push({ start, end, role: span.role })
      }
    }
  }
  projected.sort((left, right) => (
    left.start - right.start
    || right.end - left.end
    || (left.role === 'subject' ? -1 : 1)
  ))
  // Keep strictly non-overlapping ranges (preferring subject when identical span matches both).
  const deduped: KwicHighlightRange[] = []
  for (const range of projected) {
    const previous = deduped[deduped.length - 1]
    if (previous && range.start < previous.end) continue
    deduped.push(range)
  }
  return deduped
}

function spansInSentence(spans: readonly SpanMatch[], sentence: IndexedSentence): SpanMatch[] {
  return spans.filter((span) => span.start >= sentence.start && span.end <= sentence.end)
}

function closestPair(first: readonly SpanMatch[], second: readonly SpanMatch[]): { a: SpanMatch; b: SpanMatch; distance: number } {
  let best = { a: first[0], b: second[0], distance: Infinity }
  for (const a of first) {
    for (const b of second) {
      const distance = a.end <= b.start ? b.start - a.end : b.end <= a.start ? a.start - b.end : 0
      if (distance < best.distance) best = { a, b, distance }
    }
  }
  return best
}

/**
 * Extracts a Key-Word-In-Context (KWIC) excerpt centered on both subject and place spans:
 *   1. Best case: a sentence containing BOTH subject and place (trimmed around both if long).
 *   2. Second best: the closest (subjectSentence, placeSentence) pair — combined when adjacent
 *      and within `maxChars`, otherwise joined as `subjectSnippet … placeSnippet`.
 *   3. Fallback: centered on subject span, else place span, else clean sentence/word start.
 */
export function buildKwicExcerpt(
  rawText: string,
  entities: readonly EntityReference[] | undefined | null = [],
  options: KwicExcerptOptions = {},
): KwicExcerptResult {
  const maxChars = Math.max(40, Math.floor(options.maxChars ?? DEFAULT_KWIC_MAX_CHARS))

  // When a pre-centered excerpt is already provided (e.g., from /api/atlas/entity-journey),
  // preserve it verbatim (whitespace-normalized) and highlight subject & place terms cleanly.
  if (typeof options.excerpt === 'string' && options.excerpt.trim().length > 0) {
    const { text: excerptText } = normalizeTextWithMap(options.excerpt)
    const spans: SpanMatch[] = [
      ...(options.subjectLabel ? findLabelSpans(excerptText, options.subjectLabel, 'subject') : []),
      ...(options.placeLabel ? findLabelSpans(excerptText, options.placeLabel, 'place') : []),
    ]
    const highlights = projectHighlights(
      spans,
      [{ origStart: 0, origEnd: excerptText.length, outOffset: 0 }],
      excerptText.length,
    )
    return {
      text: excerptText,
      highlights,
      matchedSubject: highlights.some((range) => range.role === 'subject'),
      matchedPlace: highlights.some((range) => range.role === 'place'),
    }
  }

  const { text, mapIndex } = normalizeTextWithMap(rawText)
  if (!text) return { text: '', highlights: [], matchedSubject: false, matchedPlace: false }

  const rawEntities = Array.isArray(entities) ? entities : []
  let subjectSpans: SpanMatch[] = []
  let placeSpans: SpanMatch[] = []

  for (const entity of rawEntities) {
    if (!entity || typeof entity.start !== 'number' || typeof entity.end !== 'number') continue
    if (entity.start < 0 || entity.end <= entity.start || entity.end > rawText.length) continue
    const start = mapIndex(entity.start)
    const end = mapIndex(entity.end)
    if (end <= start) continue
    if ((options.subjectEntityKey || options.subjectLabel) && matchesEntityTarget(entity, options.subjectEntityKey, options.subjectLabel)) {
      subjectSpans.push({ start, end, role: 'subject' })
    }
    if ((options.placeEntityKey || options.placeLabel) && matchesEntityTarget(entity, options.placeEntityKey, options.placeLabel)) {
      placeSpans.push({ start, end, role: 'place' })
    }
  }

  if (subjectSpans.length === 0 && options.subjectLabel) {
    subjectSpans = findLabelSpans(text, options.subjectLabel, 'subject')
  }
  if (placeSpans.length === 0 && options.placeLabel) {
    placeSpans = findLabelSpans(text, options.placeLabel, 'place')
  }

  const allSpans = [...subjectSpans, ...placeSpans]
  const sentences = splitSentences(text)
  let windowed: SlicedWindow

  // 1. Best case: sentence containing BOTH subject and place.
  let bestBoth: { sentence: IndexedSentence; a: SpanMatch; b: SpanMatch; distance: number } | null = null
  if (subjectSpans.length > 0 && placeSpans.length > 0) {
    for (const sentence of sentences) {
      const subs = spansInSentence(subjectSpans, sentence)
      const places = spansInSentence(placeSpans, sentence)
      if (subs.length === 0 || places.length === 0) continue
      const pair = closestPair(subs, places)
      if (!bestBoth || pair.distance < bestBoth.distance) {
        bestBoth = { sentence, ...pair }
      }
    }
  }

  if (bestBoth) {
    const firstSpan = bestBoth.a.start <= bestBoth.b.start ? bestBoth.a : bestBoth.b
    const secondSpan = firstSpan === bestBoth.a ? bestBoth.b : bestBoth.a
    const combinedSpan = secondSpan.end - firstSpan.start
    if (bestBoth.sentence.end - bestBoth.sentence.start <= maxChars) {
      windowed = {
        text: text.slice(bestBoth.sentence.start, bestBoth.sentence.end),
        slices: [{ origStart: bestBoth.sentence.start, origEnd: bestBoth.sentence.end, outOffset: 0 }],
      }
    } else if (combinedSpan <= maxChars - 6) {
      windowed = trimSegmentAroundAnchor(
        text,
        bestBoth.sentence.start,
        bestBoth.sentence.end,
        firstSpan.start,
        secondSpan.end,
        maxChars,
      )
    } else {
      // Very long sentence where subject and place sit farther apart than maxChars:
      // keep both visible via two centered snippets from the same sentence.
      const midpoint = Math.floor((firstSpan.end + secondSpan.start) / 2)
      windowed = joinDualSnippets(
        text,
        { start: bestBoth.sentence.start, end: midpoint },
        firstSpan,
        { start: midpoint, end: bestBoth.sentence.end },
        secondSpan,
        maxChars,
      )
    }
  } else if (subjectSpans.length > 0 && placeSpans.length > 0) {
    // 2. Second best: closest (subjectSentence, placeSentence) pair.
    const subjectSentences = sentences
      .map((sentence) => ({ sentence, spans: spansInSentence(subjectSpans, sentence) }))
      .filter((entry) => entry.spans.length > 0)
    const placeSentences = sentences
      .map((sentence) => ({ sentence, spans: spansInSentence(placeSpans, sentence) }))
      .filter((entry) => entry.spans.length > 0)

    let bestPair: {
      subEntry: { sentence: IndexedSentence; spans: SpanMatch[] }
      placeEntry: { sentence: IndexedSentence; spans: SpanMatch[] }
      indexGap: number
      pair: { a: SpanMatch; b: SpanMatch; distance: number }
    } | null = null

    for (const subEntry of subjectSentences) {
      for (const placeEntry of placeSentences) {
        const indexGap = Math.abs(subEntry.sentence.index - placeEntry.sentence.index)
        const pair = closestPair(subEntry.spans, placeEntry.spans)
        if (
          !bestPair
          || indexGap < bestPair.indexGap
          || (indexGap === bestPair.indexGap && pair.distance < bestPair.pair.distance)
        ) {
          bestPair = { subEntry, placeEntry, indexGap, pair }
        }
      }
    }

    if (bestPair) {
      const subFirst = bestPair.subEntry.sentence.index <= bestPair.placeEntry.sentence.index
      const firstSentence = subFirst ? bestPair.subEntry.sentence : bestPair.placeEntry.sentence
      const secondSentence = subFirst ? bestPair.placeEntry.sentence : bestPair.subEntry.sentence
      const firstAnchor = subFirst ? bestPair.pair.a : bestPair.pair.b
      const secondAnchor = subFirst ? bestPair.pair.b : bestPair.pair.a

      if (bestPair.indexGap === 1 && secondSentence.end - firstSentence.start <= maxChars) {
        windowed = {
          text: text.slice(firstSentence.start, secondSentence.end),
          slices: [{ origStart: firstSentence.start, origEnd: secondSentence.end, outOffset: 0 }],
        }
      } else {
        windowed = joinDualSnippets(text, firstSentence, firstAnchor, secondSentence, secondAnchor, maxChars)
      }
    } else {
      windowed = trimSegmentAroundAnchor(text, 0, text.length, 0, 0, maxChars)
    }
  } else if (subjectSpans.length > 0) {
    // 3a. Fallback: center on subject span.
    const anchor = subjectSpans[0]
    const sentence = sentences.find((candidate) => anchor.start >= candidate.start && anchor.end <= candidate.end) ?? sentences[0]
    windowed = trimSegmentAroundAnchor(text, sentence.start, sentence.end, anchor.start, anchor.end, maxChars)
  } else if (placeSpans.length > 0) {
    // 3b. Fallback: center on place span.
    const anchor = placeSpans[0]
    const sentence = sentences.find((candidate) => anchor.start >= candidate.start && anchor.end <= candidate.end) ?? sentences[0]
    windowed = trimSegmentAroundAnchor(text, sentence.start, sentence.end, anchor.start, anchor.end, maxChars)
  } else {
    // 3c. Fallback: clean sentence / word start.
    const trimmed = trimCleanStart(text, maxChars)
    windowed = {
      text: trimmed.text,
      slices: [{ origStart: 0, origEnd: trimmed.origEnd, outOffset: 0 }],
    }
  }

  const highlights = projectHighlights(allSpans, windowed.slices, windowed.text.length)
  return {
    text: windowed.text,
    highlights,
    matchedSubject: highlights.some((range) => range.role === 'subject'),
    matchedPlace: highlights.some((range) => range.role === 'place'),
  }
}

function trimCleanStart(text: string, maxChars: number): { text: string; origEnd: number } {
  if (text.length <= maxChars) return { text, origEnd: text.length }
  const budget = Math.max(16, maxChars - 1)
  const cut = text.slice(0, budget)
  const lastSpace = cut.lastIndexOf(' ')
  const end = lastSpace > Math.floor(budget * 0.4) ? lastSpace : budget
  const body = stripTrailingJoinPunctuation(text.slice(0, end))
  return { text: `${body}…`, origEnd: body.length }
}

/** Splits excerpt text into plain and highlighted segments for safe React rendering. */
export function kwicSegments(text: string, highlights: readonly KwicHighlightRange[]): KwicSegment[] {
  if (!text) return []
  if (highlights.length === 0) return [{ text, role: 'plain' }]
  const segments: KwicSegment[] = []
  let cursor = 0
  for (const range of highlights) {
    if (range.start < cursor || range.end > text.length || range.end <= range.start) continue
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), role: 'plain' })
    segments.push({ text: text.slice(range.start, range.end), role: range.role })
    cursor = range.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), role: 'plain' })
  return segments
}

interface LoadedPassageText {
  text: string
  entities: readonly EntityReference[]
}

// Address-keyed cache of raw fetched passage text + entity spans. null = fetched but no text available.
// Storing raw text+entities lets different (subject, place) popups reuse one fetch without cross-polluting excerpts.
const passageCache = new Map<string, LoadedPassageText | null>()

async function loadPassageUnits(corpusId: string, editionId: string, address: string): Promise<LoadedPassageText | null> {
  const cacheKey = `${corpusId}|${editionId}|${address}`
  if (passageCache.has(cacheKey)) return passageCache.get(cacheKey) ?? null
  try {
    const passage = await fetchPassage(corpusId, [editionId], address)
    const units = passage.editions.find((edition) => edition.editionId === editionId)?.units
      ?? passage.editions[0]?.units
      ?? []
    const parts: string[] = []
    const entities: EntityReference[] = []
    let offset = 0
    for (const unit of units) {
      if (parts.length > 0) {
        parts.push(' ')
        offset += 1
      }
      parts.push(unit.text)
      if (Array.isArray(unit.entities)) {
        for (const entity of unit.entities) {
          entities.push({
            ...entity,
            start: entity.start + offset,
            end: entity.end + offset,
          })
        }
      }
      offset += unit.text.length
    }
    const text = parts.join('').trim()
    const loaded = text.length > 0 ? { text: parts.join(''), entities } : null
    passageCache.set(cacheKey, loaded)
    return loaded
  } catch {
    // Not cached: a transient failure may succeed on the next hover.
    return null
  }
}

export interface PassagePreviewPopupProperties {
  target: PassagePreviewTarget
  // True when the popup was opened by click/keyboard and stays until dismissed; a hover
  // popup (false) closes by itself when the pointer leaves the marker.
  pinned: boolean
  // Bumped when the popup should take keyboard focus (opened via the keyboard).
  focusSignal: number
  // The height it is cut to where the map leaves too little room beside its disc; it scrolls.
  maxHeight?: number | null
  onClose: () => void
  onOpenReading?: (reference: Reference) => void
}

function renderHighlightedExcerpt(excerpt: KwicExcerptResult) {
  const needsQuotes = !/^[“"‘'«„]/u.test(excerpt.text)
  const segments = kwicSegments(excerpt.text, excerpt.highlights)
  return (
    <>
      {needsQuotes ? '“' : null}
      {segments.map((segment, index) => (
        segment.role === 'plain' ? (
          <Fragment key={index}>{segment.text}</Fragment>
        ) : (
          <mark
            key={index}
            data-kwic-role={segment.role}
            className={segment.role === 'subject'
              ? 'rounded-xs bg-study-accent-soft px-0.5 font-medium text-study-accent-text'
              : 'rounded-xs bg-study-warning/20 px-0.5 font-medium text-study-ink'}
          >
            {segment.text}
          </mark>
        )
      ))}
      {needsQuotes ? '”' : null}
    </>
  )
}

export function PassagePreviewPopup({ focusSignal, maxHeight = null, onClose, onOpenReading, pinned, target }: PassagePreviewPopupProperties) {
  const providedExcerpt = target.excerpt?.trim() ? target.excerpt.trim() : null
  const [loaded, setLoaded] = useState<{ key: string; data: LoadedPassageText | null; loading: boolean }>({
    key: target.key,
    data: null,
    loading: false,
  })
  const goToTextRef = useRef<HTMLButtonElement>(null)

  const { address, corpusId, editionId } = target
  useEffect(() => {
    if (providedExcerpt || !corpusId || !editionId || !address) {
      setLoaded({ key: target.key, data: null, loading: false })
      return
    }
    let cancelled = false
    setLoaded({ key: target.key, data: null, loading: true })
    void loadPassageUnits(corpusId, editionId, address).then((data) => {
      if (!cancelled) setLoaded({ key: target.key, data, loading: false })
    })
    return () => { cancelled = true }
  }, [target.key, providedExcerpt, corpusId, editionId, address])

  useEffect(() => {
    if (focusSignal > 0) window.requestAnimationFrame(() => goToTextRef.current?.focus())
  }, [focusSignal])

  const kwicOptions = useMemo<KwicExcerptOptions>(() => ({
    subjectEntityKey: target.subjectEntityKey,
    subjectLabel: target.subjectLabel,
    placeEntityKey: target.placeEntityKey,
    placeLabel: target.placeLabel ?? target.title,
    maxChars: DEFAULT_KWIC_MAX_CHARS,
  }), [target.subjectEntityKey, target.subjectLabel, target.placeEntityKey, target.placeLabel, target.title])

  const excerpt = useMemo<KwicExcerptResult | null>(() => {
    if (providedExcerpt) {
      return buildKwicExcerpt('', [], {
        ...kwicOptions,
        excerpt: providedExcerpt,
      })
    }
    if (loaded.key !== target.key || !loaded.data) return null
    const built = buildKwicExcerpt(loaded.data.text, loaded.data.entities, kwicOptions)
    return built.text.length > 0 ? built : null
  }, [providedExcerpt, loaded, target.key, kwicOptions])

  const loading = !providedExcerpt && loaded.key === target.key && loaded.loading

  const reference: Reference | null = corpusId && address
    ? { corpusId, workId: workIdOfAddress(corpusId, address), editionId: '', start: address, end: address, displayAddress: target.displayAddress ?? target.title }
    : null

  return (
    <div
      role="group"
      aria-label={`Passage preview for ${target.title}`}
      data-preview-pinned={pinned ? 'true' : 'false'}
      style={maxHeight === null ? undefined : { maxHeight }}
      // Cut short, a pinned preview scrolls from the keyboard too; unpinned hover previews
      // stay pointer-events-none so they never intercept hovers or clicks aimed at nodes behind them.
      tabIndex={pinned && maxHeight !== null ? 0 : undefined}
      className={mergeClassNames(
        'w-64 max-w-[78vw] rounded-xl bg-study-elevated/97 p-3 shadow-xl inset-ring inset-ring-study-ink/15 backdrop-blur',
        pinned
          ? 'pointer-events-auto'
          : 'pointer-events-none select-none',
        maxHeight !== null && 'overflow-y-auto overscroll-contain',
        pinned && maxHeight !== null && 'focus-visible:outline-2 focus-visible:outline-study-accent',
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-style-body font-medium text-study-ink">{target.title}</p>
          {target.subtitle ? (
            // Wraps rather than truncates: a journey disc lists every stop it holds here.
            <p className="text-style-meta text-pretty break-words">{target.subtitle}</p>
          ) : null}
        </div>
        {pinned ? (
          <button
            type="button"
            aria-label="Close the passage preview"
            onClick={onClose}
            className="-m-1 grid size-7 shrink-0 place-items-center rounded-md text-study-faint hover:bg-study-ink/8 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
          >
            <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
          </button>
        ) : null}
      </div>
      {target.displayAddress ? (
        <p className="mt-1 flex items-center gap-1.5 text-style-meta">
          <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-faint" />
          <span className="min-w-0 truncate">{target.displayAddress}</span>
        </p>
      ) : null}
      {loading ? (
        <p role="status" className="mt-1.5 text-style-meta">Fetching the passage…</p>
      ) : excerpt ? (
        <p className="mt-1.5 text-style-body text-pretty text-study-text">{renderHighlightedExcerpt(excerpt)}</p>
      ) : reference ? (
        <p className="mt-1.5 text-style-meta text-pretty">Open the passage to read it.</p>
      ) : (
        <p className="mt-1.5 text-style-meta text-pretty">No passage is linked to this marker yet.</p>
      )}
      {reference && onOpenReading ? (
        pinned ? (
          <button
            ref={goToTextRef}
            type="button"
            onClick={() => onOpenReading(reference)}
            className={mergeClassNames(
              'mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-md bg-study-accent-soft px-2.5 py-1 text-style-meta font-medium',
              'text-study-accent-text inset-ring inset-ring-study-accent/25 hover:inset-ring-study-accent/45',
              'focus-visible:outline-2 focus-visible:outline-study-accent',
            )}
          >
            <BookOpenIcon aria-hidden="true" className="size-3.5 fill-current" />
            Go to text
          </button>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-style-meta text-study-faint">
            <BookOpenIcon aria-hidden="true" className="size-3 shrink-0 fill-current opacity-75" />
            <span>Click stop to open in text</span>
          </p>
        )
      ) : null}
    </div>
  )
}
