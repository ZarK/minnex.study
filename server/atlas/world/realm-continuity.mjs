// Generic historical realm continuity index built from the installed `wikidata-realms` pack
// (P1365 replaces / P1366 replaced by / P155 follows / P156 followed by / P17 country).
// Explains why a polity ends or splits (e.g. Kingdom of Israel 1050–701 BCE -> Kingdom of Judah
// & Neo-Assyrian Empire via Samerina; Roman Republic -> Roman Empire; Kingdom of Judah ->
// Neo-Babylonian Empire via Yehud) and resolves clickable atlas targets generically across all realms.

import { maxNumber, minNumber } from '../../array-safe.mjs'
import { formatInternalYear } from './calendar.mjs'

const QID_RE = /^Q\d+$/u
const MAX_CONTINUITY_ITEMS = 8

const REALM_STOPWORDS = new Set([
  'the', 'of', 'and', 'in', 'to', 'for', 'a', 'an', 'united', 'northern', 'southern',
  'eastern', 'western', 'ancient', 'modern', 'greater', 'lesser', 'upper', 'lower',
  'kingdom', 'empire', 'republic', 'state', 'states', 'principality', 'duchy', 'county',
  'sultanate', 'caliphate', 'emirate', 'khanate', 'dynasty', 'crown', 'province', 'realm',
  'dominion', 'federation', 'confederation', 'commonwealth', 'tsardom', 'grand', 'archduchy',
  'first', 'second', 'third', 'fourth', 'fifth', 'new', 'old', 'neo',
])

function astroYearFromTime(entry) {
  const match = /^([+-]\d+)/u.exec(String(entry?.time ?? ''))
  if (!match) return null
  const raw = Number(match[1])
  if (!Number.isSafeInteger(raw)) return null
  return raw < 0 ? raw + 1 : raw
}

function coreTokens(label) {
  return String(label ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter((word) => word.length >= 3 && !REALM_STOPWORDS.has(word))
}

function sharesRealmCore(leftLabel, rightLabel) {
  const left = coreTokens(leftLabel)
  const right = new Set(coreTokens(rightLabel))
  if (left.length === 0 || right.size === 0) return false
  return left.some((token) => right.has(token))
}

function formatYearSpan(startYear, endYear) {
  const hasStart = Number.isSafeInteger(startYear)
  const hasEnd = Number.isSafeInteger(endYear)
  if (!hasStart && !hasEnd) return ''
  if (hasStart && hasEnd) {
    return startYear === endYear
      ? formatInternalYear(startYear)
      : `${formatInternalYear(startYear)} – ${formatInternalYear(endYear)}`
  }
  return hasStart ? `from ${formatInternalYear(startYear)}` : `until ${formatInternalYear(endYear)}`
}

function plausibleContinuityDates(direction, target, { startYear, endYear } = {}) {
  const plausibleStart = target?.startYear !== null && Number.isSafeInteger(target?.startYear)
    && !(direction === 'preceded' && Number.isSafeInteger(endYear) && target.startYear > endYear + 300)
    ? target.startYear
    : null
  const plausibleEnd = target?.endYear !== null && Number.isSafeInteger(target?.endYear)
    && !(direction === 'preceded' && Number.isSafeInteger(endYear) && target.endYear > endYear + 300)
    && !(direction === 'succeeded' && Number.isSafeInteger(startYear) && target.endYear < startYear - 300)
    ? target.endYear
    : null
  return { startYear: plausibleStart, endYear: plausibleEnd }
}

/**
 * Picks a representative navigation year inside a predecessor/successor's active span near the
 * transition with `[realmStart, realmEnd]`, falling back to `realmStart - 1` / `realmEnd + 1`
 * so even undated continuity entries remain navigable on the timeline.
 */
export function continuityTargetYear(direction, itemStart, itemEnd, realmStart = null, realmEnd = null) {
  const hasStart = Number.isSafeInteger(itemStart)
  const hasEnd = Number.isSafeInteger(itemEnd)
  if (direction === 'preceded') {
    if (hasStart && hasEnd) {
      if (Number.isSafeInteger(realmStart) && itemStart < realmStart) {
        return Math.max(itemStart, Math.min(itemEnd, realmStart - 1))
      }
      return itemEnd
    }
    if (hasEnd) return itemEnd
    if (hasStart) return itemStart
    return Number.isSafeInteger(realmStart) ? realmStart - 1 : null
  }
  if (hasStart && hasEnd) {
    if (Number.isSafeInteger(realmEnd) && itemEnd > realmEnd) {
      return Math.min(itemEnd, Math.max(itemStart, realmEnd + 1))
    }
    return itemStart
  }
  if (hasStart) return itemStart
  if (hasEnd) return itemEnd
  return Number.isSafeInteger(realmEnd) ? realmEnd + 1 : null
}

/**
 * Builds a symmetric continuity lookup table over every entity in `wikidata-realms`.
 * Forward statements (`replaces`, `follows`, `replacedBy`, `followedBy`) keep priority over
 * reverse-indexed edges so high-degree empires stay concise and accurate.
 */
export function buildRealmContinuityIndex(facts) {
  const entities = new Map()
  const rawEntities = facts?.entities ?? {}
  for (const [id, raw] of Object.entries(rawEntities)) {
    if (!QID_RE.test(id) || !raw || raw.missing) continue
    const starts = (raw.inception ?? []).map(astroYearFromTime).filter((y) => y !== null)
    const ends = (raw.dissolved ?? []).map(astroYearFromTime).filter((y) => y !== null)
    const directPredecessors = [...new Set([...(raw.replaces ?? []), ...(raw.follows ?? [])].filter((q) => QID_RE.test(q) && q !== id))]
    const directSuccessors = [...new Set([...(raw.replacedBy ?? []), ...(raw.followedBy ?? [])].filter((q) => QID_RE.test(q) && q !== id))]
    const country = [...new Set((raw.country ?? []).filter((q) => QID_RE.test(q) && q !== id))]
    entities.set(id, {
      id,
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : null,
      isHuman: Boolean(raw.isHuman),
      isPolity: Boolean(raw.isPolity),
      startYear: starts.length > 0 ? minNumber(starts) : null,
      endYear: ends.length > 0 ? maxNumber(ends) : null,
      country,
      directPredecessors,
      directSuccessors,
      reversePredecessors: [],
      reverseSuccessors: [],
    })
  }

  // Symmetric reverse edges: if B says `replaces`/`follows` A, A gets reverse successor B;
  // if A says `replacedBy`/`followedBy` B, B gets reverse predecessor A.
  for (const entity of entities.values()) {
    if (entity.isHuman) continue
    for (const predId of entity.directPredecessors) {
      const pred = entities.get(predId)
      if (!pred || pred.isHuman) continue
      if (!pred.directSuccessors.includes(entity.id) && !pred.reverseSuccessors.includes(entity.id)) {
        pred.reverseSuccessors.push(entity.id)
      }
    }
    for (const succId of entity.directSuccessors) {
      const succ = entities.get(succId)
      if (!succ || succ.isHuman) continue
      if (!succ.directPredecessors.includes(entity.id) && !succ.reversePredecessors.includes(entity.id)) {
        succ.reversePredecessors.push(entity.id)
      }
    }
  }

  return { entities }
}

/**
 * Returns every candidate Wikidata QID that could resolve to a clickable predecessor or successor
 * realm on the atlas for `wikidataId` (including conquering empires of unmapped provinces and
 * same-realm continuation phases).
 */
export function collectContinuityCandidateIds(index, wikidataId) {
  const source = index?.entities?.get(wikidataId)
  if (!source || source.isHuman) return []
  const candidates = new Set()
  const consider = (targetId, allowSameRealmExpand = false) => {
    if (!targetId || targetId === wikidataId) return
    const ent = index.entities.get(targetId)
    if (!ent || ent.isHuman) return
    candidates.add(targetId)
    for (const countryId of ent.country) {
      if (countryId !== wikidataId && !index.entities.get(countryId)?.isHuman) {
        candidates.add(countryId)
      }
    }
    if (allowSameRealmExpand && source.label && ent.label && sharesRealmCore(source.label, ent.label)) {
      for (const nextId of [...ent.directSuccessors, ...ent.reverseSuccessors]) {
        if (nextId === wikidataId) continue
        const nextEnt = index.entities.get(nextId)
        if (!nextEnt || nextEnt.isHuman) continue
        candidates.add(nextId)
        for (const countryId of nextEnt.country) {
          if (countryId !== wikidataId && !index.entities.get(countryId)?.isHuman) {
            candidates.add(countryId)
          }
        }
      }
    }
  }

  for (const id of [...source.directPredecessors, ...source.reversePredecessors]) {
    consider(id, false)
    const ent = index.entities.get(id)
    if (ent?.label && !ent.isHuman) {
      for (const predPhaseId of ent.directPredecessors) {
        if (predPhaseId === wikidataId) continue
        const predPhase = index.entities.get(predPhaseId)
        if (predPhase?.label && !predPhase.isHuman && sharesRealmCore(ent.label, predPhase.label)) {
          candidates.add(predPhaseId)
        }
      }
    }
  }
  for (const id of [...source.directSuccessors, ...source.reverseSuccessors]) consider(id, true)
  return [...candidates]
}

/**
 * Returns structured candidate hints (direction, plausible span, target transition year, and
 * whether the link is direct) for `realmsByWikidataIds` so QID, name, and spatial coverage
 * fallbacks pick the border version and covering territory closest to each transition.
 */
export function collectContinuityCandidateHints(index, wikidataId, span = {}) {
  const source = index?.entities?.get(wikidataId)
  if (!source || source.isHuman) return []
  const hints = new Map()
  const addHint = (qid, direction, direct) => {
    if (!qid || qid === wikidataId) return
    const ent = index.entities.get(qid)
    if (!ent || ent.isHuman) return
    const existing = hints.get(qid)
    if (existing && (existing.direct || !direct)) return
    const dates = plausibleContinuityDates(direction, ent, span)
    const referenceYear = continuityTargetYear(direction, dates.startYear, dates.endYear, span.startYear, span.endYear)
    hints.set(qid, {
      qid,
      name: ent.label,
      direction,
      direct: Boolean(direct),
      isPolity: Boolean(ent.isPolity),
      startYear: dates.startYear,
      endYear: dates.endYear,
      referenceYear,
    })
  }

  for (const id of source.directPredecessors) addHint(id, 'preceded', true)
  for (const id of source.reversePredecessors) addHint(id, 'preceded', false)
  for (const id of source.directSuccessors) addHint(id, 'succeeded', true)
  for (const id of source.reverseSuccessors) addHint(id, 'succeeded', false)

  // Ensure every expanded candidate (P17 countries, same-realm phases) also has a direction hint.
  for (const id of collectContinuityCandidateIds(index, wikidataId)) {
    if (hints.has(id)) continue
    addHint(id, 'succeeded', false)
  }
  return [...hints.values()]
}

function transitionDistance(direction, itemStart, itemEnd, realmStart, realmEnd) {
  const ref = direction === 'preceded'
    ? (Number.isSafeInteger(realmStart) ? realmStart : realmEnd)
    : (Number.isSafeInteger(realmEnd) ? realmEnd : realmStart)
  if (!Number.isSafeInteger(ref)) return 0
  if (direction === 'preceded') {
    const edge = Number.isSafeInteger(itemEnd) ? itemEnd : itemStart
    return Number.isSafeInteger(edge) ? Math.abs(ref - edge) : 100_000
  }
  const edge = Number.isSafeInteger(itemStart) ? itemStart : itemEnd
  return Number.isSafeInteger(edge) ? Math.abs(edge - ref) : 100_000
}

function resolveDirection(index, source, direction, mappedByQid, { startYear, endYear, longitude = null, latitude = null } = {}) {
  const directIds = direction === 'preceded' ? source.directPredecessors : source.directSuccessors
  const reverseIds = direction === 'preceded' ? source.reversePredecessors : source.reverseSuccessors
  const bestByKey = new Map()

  const recordCandidate = (entry) => {
    const key = entry.dedupeKey
    const existing = bestByKey.get(key)
    if (!existing) {
      bestByKey.set(key, entry)
      return
    }
    if (
      entry.rank < existing.rank
      || (entry.rank === existing.rank && entry.distance < existing.distance)
    ) {
      bestByKey.set(key, entry)
    }
  }

  const addMapped = (targetQid, { direct, viaLabel = null }) => {
    const mapped = mappedByQid.get(targetQid)
    if (!mapped || !mapped.id || mapped.matchBasis === 'spatial') return false
    const cleanVia = typeof viaLabel === 'string' && viaLabel.trim()
      && viaLabel.trim().toLocaleLowerCase('en-US') !== mapped.name.trim().toLocaleLowerCase('en-US')
      ? viaLabel.trim()
      : null
    const spanText = formatYearSpan(mapped.lifespanStart ?? mapped.startYear, mapped.lifespanEnd ?? mapped.endYear)
    const detail = [cleanVia ? `via ${cleanVia}` : null, spanText || null].filter(Boolean).join(' · ')
    const rawTargetYear = continuityTargetYear(direction, mapped.startYear, mapped.endYear, startYear, endYear)
    const targetYear = Number.isSafeInteger(rawTargetYear) && Number.isSafeInteger(mapped.startYear) && Number.isSafeInteger(mapped.endYear)
      ? Math.min(mapped.endYear, Math.max(mapped.startYear, rawTargetYear))
      : rawTargetYear
    recordCandidate({
      dedupeKey: `qid:${targetQid}`,
      nameKey: mapped.name.trim().toLocaleLowerCase('en-US'),
      rank: direct ? (cleanVia ? 1 : 0) : (cleanVia ? 3 : 2),
      distance: transitionDistance(direction, mapped.lifespanStart ?? mapped.startYear, mapped.lifespanEnd ?? mapped.endYear, startYear, endYear),
      item: {
        id: mapped.id,
        name: mapped.name,
        kind: 'territory',
        ...(detail ? { detail } : {}),
        ...(Number.isSafeInteger(targetYear) ? { year: targetYear } : {}),
        startYear: mapped.startYear,
        endYear: mapped.endYear,
        ...(Number.isFinite(mapped.longitude) ? { longitude: mapped.longitude } : {}),
        ...(Number.isFinite(mapped.latitude) ? { latitude: mapped.latitude } : {}),
      },
    })
    return true
  }

  const inspectTarget = (targetId, { direct, allowSameRealmExpand }) => {
    if (!targetId || targetId === source.id) return
    const target = index.entities.get(targetId)
    if (!target || target.isHuman) return

    if (addMapped(targetId, { direct })) return

    // Unmapped same-realm phase (e.g. United Kingdom of Israel Q3185305 <-> Northern Kingdom of Israel Q230407
    // when the atlas draws both phases under Q3185305): resolve to the mapped phase or its successors.
    const sameRealmPhase = allowSameRealmExpand
      && direction === 'succeeded'
      && source.label
      && target.label
      && sharesRealmCore(source.label, target.label)
      && (target.startYear === null || !Number.isSafeInteger(endYear) || endYear >= target.startYear - 50)

    if (sameRealmPhase) {
      for (const nextId of target.directSuccessors) {
        if (nextId === source.id) continue
        if (addMapped(nextId, { direct: true })) continue
        const nextEnt = index.entities.get(nextId)
        if (!nextEnt || nextEnt.isHuman) continue
        for (const countryId of nextEnt.country) {
          if (countryId !== source.id) {
            addMapped(countryId, { direct: true, viaLabel: nextEnt.label })
          }
        }
      }
      for (const nextId of target.reverseSuccessors) {
        if (nextId === source.id) continue
        addMapped(nextId, { direct: false })
      }
      return
    }

    // When a predecessor target is an unmapped split/later phase (e.g. Neo-Assyrian Empire follows
    // Q230407 Kingdom of Israel, whose polygon the atlas maps under Q3185305), resolve to that mapped phase.
    if (direction === 'preceded' && target.label) {
      for (const predPhaseId of target.directPredecessors) {
        if (predPhaseId === source.id) continue
        const predPhase = index.entities.get(predPhaseId)
        if (predPhase?.label && sharesRealmCore(target.label, predPhase.label) && addMapped(predPhaseId, { direct })) {
          return
        }
      }
    }

    // Unmapped conquered province / dependency (e.g. Samerina -> Neo-Assyrian Empire, Yehud -> Neo-Babylonian Empire):
    // surface the sovereign empire that held it when that empire is mapped on the atlas.
    let viaCountryAdded = false
    for (const countryId of target.country) {
      if (countryId === source.id) continue
      const countryMapped = mappedByQid.get(countryId)
      if (!countryMapped || countryMapped.matchBasis === 'spatial') continue
      // Only follow P17 when the sovereign state's lifespan is historically near this transition
      // (prevents modern P17 tags like "State of Israel" from leaking onto ancient realms).
      const dist = transitionDistance(direction, countryMapped.lifespanStart ?? countryMapped.startYear, countryMapped.lifespanEnd ?? countryMapped.endYear, startYear, endYear)
      const cStart = countryMapped.lifespanStart ?? countryMapped.startYear
      const cEnd = countryMapped.lifespanEnd ?? countryMapped.endYear
      const overlapsTransition = Number.isSafeInteger(endYear) && Number.isSafeInteger(cStart) && Number.isSafeInteger(cEnd)
        ? (cStart <= endYear + 150 && cEnd >= (startYear ?? endYear) - 150)
        : dist <= 250
      if (overlapsTransition && addMapped(countryId, { direct, viaLabel: target.label })) {
        viaCountryAdded = true
      }
    }
    if (viaCountryAdded) return

    // Direct historical predecessor/successor without a direct QID/name polygon:
    // use spatial coverage at `targetYear` when a governing territory covers this realm's region,
    // and ALWAYS populate `year` so the inspector can navigate directly to that year on the map.
    // Omit obviously erroneous Wikidata dates (e.g. Canaan P576 +1420 CE vs 929 BCE Judah).
    if (direct && target.label) {
      const { startYear: plausibleStart, endYear: plausibleEnd } = plausibleContinuityDates(direction, target, { startYear, endYear })
      const spanText = formatYearSpan(plausibleStart, plausibleEnd)
      const targetYear = continuityTargetYear(direction, plausibleStart, plausibleEnd, startYear, endYear)
      const spatial = mappedByQid.get(targetId)
      const directMatchedIds = new Set(
        [...bestByKey.values()]
          .filter((entry) => entry.item.id && !entry.item.spatialFallback)
          .map((entry) => entry.item.id),
      )
      if (spatial?.id && spatial.matchBasis === 'spatial' && !directMatchedIds.has(spatial.id)) {
        const spatialYear = Number.isSafeInteger(spatial.year) ? spatial.year : targetYear
        const spatialVia = spatial.name && spatial.name.trim().toLocaleLowerCase('en-US') !== target.label.trim().toLocaleLowerCase('en-US')
          ? `via ${spatial.name.trim()}`
          : null
        const detail = [spatialVia, spanText || null].filter(Boolean).join(' · ')
        recordCandidate({
          dedupeKey: `spatial:${targetId}`,
          nameKey: target.label.trim().toLocaleLowerCase('en-US'),
          rank: 3.5,
          distance: transitionDistance(direction, plausibleStart ?? spatial.startYear, plausibleEnd ?? spatial.endYear, startYear, endYear),
          item: {
            id: spatial.id,
            name: target.label,
            kind: 'territory',
            ...(detail ? { detail } : {}),
            ...(Number.isSafeInteger(spatialYear) ? { year: spatialYear } : {}),
            ...(plausibleStart !== null ? { startYear: plausibleStart } : (Number.isSafeInteger(spatial.startYear) ? { startYear: spatial.startYear } : {})),
            ...(plausibleEnd !== null ? { endYear: plausibleEnd } : (Number.isSafeInteger(spatial.endYear) ? { endYear: spatial.endYear } : {})),
            ...(Number.isFinite(spatial.longitude) ? { longitude: spatial.longitude } : (Number.isFinite(longitude) ? { longitude } : {})),
            ...(Number.isFinite(spatial.latitude) ? { latitude: spatial.latitude } : (Number.isFinite(latitude) ? { latitude } : {})),
            spatialFallback: true,
          },
        })
        return
      }
      recordCandidate({
        dedupeKey: `unmapped:${targetId}`,
        nameKey: target.label.trim().toLocaleLowerCase('en-US'),
        rank: 4,
        distance: transitionDistance(direction, plausibleStart, plausibleEnd, startYear, endYear),
        item: {
          id: null,
          name: target.label,
          kind: 'territory',
          ...(spanText ? { detail: spanText } : {}),
          ...(Number.isSafeInteger(targetYear) ? { year: targetYear } : {}),
          ...(plausibleStart !== null ? { startYear: plausibleStart } : {}),
          ...(plausibleEnd !== null ? { endYear: plausibleEnd } : {}),
          ...(Number.isFinite(longitude) ? { longitude } : {}),
          ...(Number.isFinite(latitude) ? { latitude } : {}),
        },
      })
    }
  }

  for (const id of directIds) inspectTarget(id, { direct: true, allowSameRealmExpand: true })
  for (const id of reverseIds) inspectTarget(id, { direct: false, allowSameRealmExpand: false })

  // Deduplicate by normalized name too (so a clickable realm wins over an unmapped duplicate label).
  const ordered = [...bestByKey.values()].sort((left, right) => (
    left.rank - right.rank
    || left.distance - right.distance
    || left.item.name.localeCompare(right.item.name)
  ))
  const seenNames = new Set()
  const items = []
  for (const entry of ordered) {
    if (seenNames.has(entry.nameKey)) continue
    seenNames.add(entry.nameKey)
    items.push(entry.item)
    if (items.length >= MAX_CONTINUITY_ITEMS) break
  }
  return items
}

/**
 * Resolves `precededBy` and `succeededBy` related realm items for one realm's Wikidata QID.
 */
export function buildRealmContinuityRelated(index, wikidataId, mappedByQid, span = {}) {
  const source = index?.entities?.get(wikidataId)
  if (!source || source.isHuman) return { precededBy: [], succeededBy: [] }
  const mapped = mappedByQid instanceof Map ? mappedByQid : new Map(Object.entries(mappedByQid ?? {}))
  return {
    precededBy: resolveDirection(index, source, 'preceded', mapped, span),
    succeededBy: resolveDirection(index, source, 'succeeded', mapped, span),
  }
}
