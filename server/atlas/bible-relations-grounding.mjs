// Pure, deterministic STEPBible TIPNR grounding filter for contextual Bible spatial relations.
//
// Why this exists:
//   LLM extraction (scripts/data/enrich-bible-relations.mjs) gives the model a chapter's TIPNR
//   person roster so pronouns ("he", "they", "we") can resolve across verses. However, on verses
//   with collective nouns ("his disciples", "all the people with him") or homonyms ("John" =
//   John Mark / John the Apostle vs John the Baptist), the LLM can fan out a collective noun to
//   3–16 unattested chapter characters (e.g. attributing Mark 6:45 Bethsaida to John the Baptist,
//   Herod Philip, and Jesus's brothers 18 verses after John's beheading in Mark 6:27, or attributing
//   Genesis 35:6 Luz/Bethel to unborn Benjamin) or pick the wrong character across distant verses
//   (e.g. attributing Genesis 21:21 Paran to Isaac instead of Ishmael).
//
// This module grounds every candidate relation strictly against TIPNR person attestations, with
// ZERO hardcoded character names and ZERO filesystem/network I/O, so both build scripts and
// runtime services can reuse the exact same rules:
//
//   Rule 1 — Exact TIPNR verse attestation:
//     If TIPNR attests `r.person` at `r.osis`, KEEP.
//
//   Rule 2 — Collective fan-out guard (`unattestedFanout >= 3` sharing `(r.osis, r.place)`):
//     ONLY keep people who are EITHER:
//       (a) attested by TIPNR in the immediately preceding verse (`BOOK.chapter.(verse - 1)`), OR
//       (b) an active dominant protagonist of `BOOK` (`bookCount >= 20`, at least 45% of the book's
//           top-attested person count, AND attested in `BOOK.chapter` or the closing verses of
//           `BOOK.(chapter - 1)` outside Psalms).
//     Drop all other unattested people in the fan-out.
//
//   Rule 3 — Low fan-out (`1–2` unattested people at `(r.osis, r.place)`) pronoun resolution:
//     KEEP if `r.person` is ANY of:
//       (a) attested by TIPNR in the immediate local narrative window of the same chapter
//           (`verse - 1..4` prior anaphora OR `verse + 1` immediate cataphora),
//       (b) an active dominant protagonist of `BOOK` (same criteria as Rule 2b),
//       (c) an epistle's first-person author attested by TIPNR at `BOOK.1.1` of an NT epistle
//           (`ROM`..`JUD`), OR
//       (d) the opening first-person speech protagonist of Deuteronomy (`DEU.1.1` continuing
//           through the unbroken `DEU.1–4` wilderness narrative).
//     Drop everything else as ungrounded.

const OSIS_VERSE_RE = /^bible:osis:([A-Z0-9]{2,4})\.(\d+)\.(\d+)$/

/** Canonical OSIS book codes for New Testament epistles (first-person author attested at BOOK.1.1). */
export const NT_EPISTLE_BOOKS = Object.freeze(new Set([
  'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL',
  '1TH', '2TH', '1TI', '2TI', 'TIT', 'PHM',
  'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD',
]))

/** Default grounding thresholds (all purely structural / frequency-driven, zero hardcoded names). */
export const DEFAULT_GROUNDING_OPTIONS = Object.freeze({
  fanoutThreshold: 3,
  localPriorWindow: 4,
  localAfterWindow: 1,
  protagonistMinBookCount: 20,
  protagonistMinTopRatio: 0.45,
  prevChapterTailVerses: 5,
})

function parseOsis(osis) {
  const match = typeof osis === 'string' ? OSIS_VERSE_RE.exec(osis) : null
  if (!match) return null
  const book = match[1]
  const chapter = Number(match[2])
  const verse = Number(match[3])
  return {
    book,
    chapter,
    verse,
    chapterKey: `${book}.${chapter}`,
  }
}

function collectNodeOsisRefs(node, attestationsByNodeId) {
  const osisSet = new Set()
  const attestations = attestationsByNodeId instanceof Map ? attestationsByNodeId.get(node.id) : null

  if (Array.isArray(attestations) && attestations.length > 0) {
    // Mirror buildTipnrPeopleIndex: skip collective Group and verbal sub-records (including
    // "(same form as previous)" continuations such as Judah->"Jews", Reuben->"Reubenites").
    let effectiveSig = ''
    for (const att of attestations) {
      if (att?.significance !== '(same form as previous)') {
        effectiveSig = att?.significance ?? ''
      }
      if (effectiveSig === 'Group' || effectiveSig === 'Form (verb)') continue
      for (const ref of att?.corpusRefs ?? []) {
        const start = typeof ref === 'string' ? ref : ref?.start
        if (typeof start === 'string' && OSIS_VERSE_RE.test(start)) {
          osisSet.add(start)
        }
      }
    }
    return osisSet
  }

  for (const ref of node?.corpusRefs ?? []) {
    const start = typeof ref === 'string' ? ref : ref?.start
    if (typeof start === 'string' && OSIS_VERSE_RE.test(start)) {
      osisSet.add(start)
    }
  }
  return osisSet
}

/**
 * Builds a reusable TIPNR grounding index from:
 *   - an array/iterable of parsed TIPNR nodes (`{ id, kind?, corpusRefs }`),
 *   - a full `parseTipnr()` graph object (`{ nodes, nameAttestationsByNodeId }`),
 *   - a `buildTipnrPeopleIndex()` object (`{ peopleById }`), or
 *   - an existing grounding index (returned as-is).
 *
 * @param {Array<{ id: string, kind?: string, corpusRefs?: Array<{ start?: string } | string> }> | object} tipnrSource
 * @param {{ nameAttestationsByNodeId?: Map<string, Array<{ significance?: string, corpusRefs?: Array<{ start?: string } | string> }>> }} [options]
 */
export function buildTipnrGroundingIndex(tipnrSource, options = {}) {
  if (tipnrSource && tipnrSource.__tipnrGroundingIndex === true) {
    return tipnrSource
  }

  const byPersonOsis = new Map()
  const byPersonChapterVerses = new Map()
  const byPersonBookCount = new Map()
  const maxVerseByChapter = new Map()
  const topBookCountByBook = new Map()

  const registerPerson = (personId, osisIterable) => {
    if (typeof personId !== 'string' || !personId) return
    let osisSet = byPersonOsis.get(personId)
    let chMap = byPersonChapterVerses.get(personId)
    let bkMap = byPersonBookCount.get(personId)
    if (!osisSet) {
      osisSet = new Set()
      chMap = new Map()
      bkMap = new Map()
      byPersonOsis.set(personId, osisSet)
      byPersonChapterVerses.set(personId, chMap)
      byPersonBookCount.set(personId, bkMap)
    }

    for (const osis of osisIterable) {
      if (osisSet.has(osis)) continue
      const parsed = parseOsis(osis)
      if (!parsed) continue
      osisSet.add(osis)

      let verseSet = chMap.get(parsed.chapterKey)
      if (!verseSet) {
        verseSet = new Set()
        chMap.set(parsed.chapterKey, verseSet)
      }
      verseSet.add(parsed.verse)

      const nextBookCount = (bkMap.get(parsed.book) ?? 0) + 1
      bkMap.set(parsed.book, nextBookCount)
      if (nextBookCount > (topBookCountByBook.get(parsed.book) ?? 0)) {
        topBookCountByBook.set(parsed.book, nextBookCount)
      }
      if (parsed.verse > (maxVerseByChapter.get(parsed.chapterKey) ?? 0)) {
        maxVerseByChapter.set(parsed.chapterKey, parsed.verse)
      }
    }
  }

  if (tipnrSource && tipnrSource.peopleById instanceof Map) {
    // Support buildTipnrPeopleIndex() output directly (already excludes Group/Form sub-records).
    for (const [personId, record] of tipnrSource.peopleById) {
      if (record?.osisSet instanceof Set) {
        registerPerson(personId, record.osisSet)
      }
    }
  } else {
    const nodes = Array.isArray(tipnrSource)
      ? tipnrSource
      : Array.isArray(tipnrSource?.nodes)
        ? tipnrSource.nodes
        : (tipnrSource && typeof tipnrSource[Symbol.iterator] === 'function' ? tipnrSource : [])

    const attestationsByNodeId = options?.nameAttestationsByNodeId instanceof Map
      ? options.nameAttestationsByNodeId
      : tipnrSource?.nameAttestationsByNodeId instanceof Map
        ? tipnrSource.nameAttestationsByNodeId
        : null

    for (const node of nodes) {
      if (!node || typeof node.id !== 'string') continue
      if (node.kind && node.kind !== 'person') continue
      registerPerson(node.id, collectNodeOsisRefs(node, attestationsByNodeId))
    }
  }

  return {
    __tipnrGroundingIndex: true,
    byPersonOsis,
    byPersonChapterVerses,
    byPersonBookCount,
    maxVerseByChapter,
    topBookCountByBook,
  }
}

function classifyRelation(relation, index, unattestedFanout, cfg) {
  if (!relation || typeof relation !== 'object') {
    return { keep: false, reason: 'invalid-record' }
  }

  const osisSet = index.byPersonOsis.get(relation.person)
  if (!osisSet) {
    return { keep: false, reason: 'unknown-person' }
  }

  // Rule 1: Exact TIPNR verse attestation -> always KEEP.
  if (osisSet.has(relation.osis)) {
    return { keep: true, reason: 'exact' }
  }

  const parsed = parseOsis(relation.osis)
  if (!parsed) {
    return { keep: false, reason: 'invalid-osis' }
  }

  const chMap = index.byPersonChapterVerses.get(relation.person)
  const chVerses = chMap?.get(parsed.chapterKey) ?? null
  const bkCount = index.byPersonBookCount.get(relation.person)?.get(parsed.book) ?? 0
  const topBkCount = index.topBookCountByBook.get(parsed.book) ?? 0

  const isDominantProtagonist =
    bkCount >= cfg.protagonistMinBookCount
    && topBkCount > 0
    && (bkCount / topBkCount) >= cfg.protagonistMinTopRatio

  const inSameChapter = Boolean(chVerses && chVerses.size > 0)
  // Psalms are independent poems per chapter; never carry a protagonist across psalm boundaries.
  const prevChapterKey = parsed.book !== 'PSA' && parsed.chapter > 1
    ? `${parsed.book}.${parsed.chapter - 1}`
    : null
  const prevChapterVerses = prevChapterKey ? chMap?.get(prevChapterKey) : null
  const prevChapterMax = prevChapterKey ? (index.maxVerseByChapter.get(prevChapterKey) ?? 0) : 0
  let inPrevChapterTail = false
  if (prevChapterVerses && prevChapterMax > 0) {
    const tailFloor = prevChapterMax - cfg.prevChapterTailVerses
    for (const v of prevChapterVerses) {
      if (v >= tailFloor) {
        inPrevChapterTail = true
        break
      }
    }
  }

  const isActiveProtagonist = isDominantProtagonist && (inSameChapter || inPrevChapterTail)

  // Rule 2: Collective noun fan-out guard (fanout >= 3 unattested people sharing (osis, place)).
  if (unattestedFanout >= cfg.fanoutThreshold) {
    if (chVerses?.has(parsed.verse - 1)) {
      return { keep: true, reason: 'fanout-prev-verse' }
    }
    if (isActiveProtagonist) {
      return { keep: true, reason: 'fanout-protagonist' }
    }
    return { keep: false, reason: 'fanout-ungrounded' }
  }

  // Rule 3: Low fan-out (1–2) pronoun resolution.
  if (chVerses) {
    for (const v of chVerses) {
      const diff = parsed.verse - v
      if (diff >= 1 && diff <= cfg.localPriorWindow) {
        return { keep: true, reason: 'local-prior' }
      }
      if (diff < 0 && -diff <= cfg.localAfterWindow) {
        return { keep: true, reason: 'local-cataphora' }
      }
    }
  }

  if (isActiveProtagonist) {
    return { keep: true, reason: 'protagonist' }
  }

  // NT epistle first-person author attested at BOOK.1.1 (e.g. Paul in GAL.1.17, 1CO.15.32, 2CO.1.8).
  if (NT_EPISTLE_BOOKS.has(parsed.book) && osisSet.has(`bible:osis:${parsed.book}.1.1`)) {
    return { keep: true, reason: 'epistle-author' }
  }

  // Continuous opening first-person wilderness speech of Deuteronomy (DEU.1.1 through DEU.4).
  if (
    parsed.book === 'DEU'
    && parsed.chapter <= 4
    && isDominantProtagonist
    && osisSet.has('bible:osis:DEU.1.1')
  ) {
    return { keep: true, reason: 'first-person-speech' }
  }

  return { keep: false, reason: 'ungrounded' }
}

/**
 * Audits candidate Bible spatial relations against TIPNR attestations and returns both the kept
 * relations, the dropped records with reasons, and summary breakdown counts.
 *
 * @template {{ person: string, place: string, osis: string }} T
 * @param {T[]} relations
 * @param {Array<{ id: string, kind?: string, corpusRefs?: Array<{ start?: string } | string> }> | object} tipnrNodes
 * @param {Partial<typeof DEFAULT_GROUNDING_OPTIONS> & { nameAttestationsByNodeId?: Map<string, any[]> }} [options]
 * @returns {{ kept: T[], dropped: Array<{ relation: T, reason: string, fanout: number }>, stats: Record<string, number> }}
 */
export function auditBibleRelationsGrounding(relations, tipnrNodes, options = {}) {
  const list = Array.isArray(relations) ? relations : []
  if (list.length === 0) {
    return { kept: [], dropped: [], stats: { input: 0, kept: 0, dropped: 0 } }
  }

  const cfg = { ...DEFAULT_GROUNDING_OPTIONS, ...options }
  const index = buildTipnrGroundingIndex(tipnrNodes, options)

  // Count distinct unattested people sharing each `(osis, place)` pair.
  const unattestedPeopleByKey = new Map()
  for (const rel of list) {
    if (!rel || typeof rel !== 'object') continue
    const attested = index.byPersonOsis.get(rel.person)?.has(rel.osis) ?? false
    if (attested) continue
    const key = `${rel.osis}\0${rel.place}`
    let people = unattestedPeopleByKey.get(key)
    if (!people) {
      people = new Set()
      unattestedPeopleByKey.set(key, people)
    }
    people.add(rel.person)
  }

  const kept = []
  const dropped = []
  const stats = {
    input: list.length,
    kept: 0,
    dropped: 0,
  }

  for (const rel of list) {
    const key = rel && typeof rel === 'object' ? `${rel.osis}\0${rel.place}` : ''
    const fanout = key ? (unattestedPeopleByKey.get(key)?.size ?? 0) : 0
    const verdict = classifyRelation(rel, index, fanout, cfg)
    const bucketKey = `${verdict.keep ? 'kept' : 'dropped'}:${verdict.reason}`
    stats[bucketKey] = (stats[bucketKey] ?? 0) + 1
    if (verdict.keep) {
      kept.push(rel)
      stats.kept += 1
    } else {
      dropped.push({ relation: rel, reason: verdict.reason, fanout })
      stats.dropped += 1
    }
  }

  return { kept, dropped, stats }
}

/**
 * Filters Bible person–place relations to only those grounded by STEPBible TIPNR attestations,
 * eliminating collective-noun fan-out and distant homonym misattributions while preserving genuine
 * pronoun resolution for local contexts, active dominant book protagonists, and epistle authors.
 *
 * @template {{ person: string, place: string, osis: string }} T
 * @param {T[]} relations
 * @param {Array<{ id: string, kind?: string, corpusRefs?: Array<{ start?: string } | string> }> | object} tipnrNodes
 * @param {Partial<typeof DEFAULT_GROUNDING_OPTIONS> & { nameAttestationsByNodeId?: Map<string, any[]> }} [options]
 * @returns {T[]}
 */
export function filterGroundedBibleRelations(relations, tipnrNodes, options = {}) {
  return auditBibleRelationsGrounding(relations, tipnrNodes, options).kept
}
