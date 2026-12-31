// Dynasty Islands & Semantic Zoom Engine for Minnex Study's Living Lineage Atlas.
// Pure TypeScript: converts either an all-holders OfficeSkeleton or any loaded TreeRecord map
// into a chronological S-curve archipelago with zero overlaps, cross-house transition bridges,
// 3-tier semantic zoom thresholds, and Photos-style buoy collision nudging.

import { maxBy, maxNumber, minNumber } from './array-safe.ts'
import type { TreeRecord } from './lineage-graph'
import type { DynastyBridgeKind, DynastyIslandRuler, OfficeSkeleton } from '../resources/lineage-api'

export type ZoomTier = 'macro' | 'meso' | 'micro'

export const MACRO_ZOOM_MAX = 0.3
export const MESO_ZOOM_MAX = 0.6

/** Maps React Flow viewport zoom into 3 semantic zoom tiers: macro (<0.30), meso (<0.60), micro (>=0.60). */
export function resolveZoomTier(zoom: number): ZoomTier {
  if (!Number.isFinite(zoom)) return 'micro'
  if (zoom < MACRO_ZOOM_MAX) return 'macro'
  if (zoom < MESO_ZOOM_MAX) return 'meso'
  return 'micro'
}

export const ISLAND_WIDTH = 336
export const ISLAND_GUTTER_X = 148
export const ISLAND_GUTTER_Y = 104
export const ISLAND_COLUMNS = 3

export type IslandHandleSide = 't' | 'b' | 'l' | 'r'

export interface PlacedIsland {
  id: string
  houseId: string
  label: string
  mark: number
  startYear?: number
  endYear?: number
  ongoing?: boolean
  memberCount: number
  monarchCount: number
  topRulers: readonly DynastyIslandRuler[]
  memberIds: readonly string[]
  x: number
  y: number
  width: number
  height: number
  focusPersonId: string
}

export interface PlacedIslandBridge {
  id: string
  fromIslandId: string
  toIslandId: string
  label: string
  year?: number
  kind: DynastyBridgeKind
  weight: number
  fromPersonId?: string
  toPersonId?: string
  viaPersonLabel?: string
  sourceHandle: IslandHandleSide
  targetHandle: IslandHandleSide
}

export interface DynastyArchipelago {
  islands: readonly PlacedIsland[]
  bridges: readonly PlacedIslandBridge[]
  width: number
  height: number
  totalMembers: number
  totalMonarchs: number
}

export interface BuildDynastyArchipelagoInput {
  skeleton?: OfficeSkeleton | null
  records?: ReadonlyMap<string, TreeRecord>
  markOf?: ReadonlyMap<string, number>
  columns?: number
}

interface IslandDraft {
  id: string
  houseId: string
  aliasHouseIds?: readonly string[]
  label: string
  startYear?: number
  endYear?: number
  ongoing?: boolean
  memberCount: number
  monarchCount: number
  topRulers: readonly DynastyIslandRuler[]
  memberIds: readonly string[]
  focusPersonId: string
}

interface BridgeDraft {
  id: string
  fromIslandId: string
  toIslandId: string
  label: string
  year?: number
  kind: DynastyBridgeKind
  weight: number
  fromPersonId?: string
  toPersonId?: string
  viaPersonLabel?: string
}

function islandHeightFor(rulerCount: number): number {
  if (rulerCount <= 0) return 148
  if (rulerCount <= 2) return 208
  return 264
}

/** Picks clean opposing React Flow handle sides ('t' | 'b' | 'l' | 'r') between two placed islands. */
export function resolveBridgeHandles(
  from: Pick<PlacedIsland, 'x' | 'y' | 'width' | 'height'>,
  to: Pick<PlacedIsland, 'x' | 'y' | 'width' | 'height'>,
): { sourceHandle: IslandHandleSide; targetHandle: IslandHandleSide } {
  const cxA = from.x + from.width / 2
  const cyA = from.y + from.height / 2
  const cxB = to.x + to.width / 2
  const cyB = to.y + to.height / 2
  const dx = cxB - cxA
  const dy = cyB - cyA

  // Same horizontal row -> connect opposing left/right edges.
  if (Math.abs(dy) < Math.min(from.height, to.height) * 0.5) {
    return dx >= 0 ? { sourceHandle: 'r', targetHandle: 'l' } : { sourceHandle: 'l', targetHandle: 'r' }
  }
  // Same vertical column (e.g. S-curve row turn) -> connect bottom to top.
  if (Math.abs(dx) < Math.min(from.width, to.width) * 0.5) {
    return dy >= 0 ? { sourceHandle: 'b', targetHandle: 't' } : { sourceHandle: 't', targetHandle: 'b' }
  }
  // General diagonal -> prefer dominant axis.
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { sourceHandle: 'r', targetHandle: 'l' } : { sourceHandle: 'l', targetHandle: 'r' }
  }
  return dy >= 0 ? { sourceHandle: 'b', targetHandle: 't' } : { sourceHandle: 't', targetHandle: 'b' }
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
}

function recordStartYear(record: TreeRecord): number | undefined {
  if (record.reign?.start) return record.reign.start.year
  if (!record.dateIssue && record.born) return record.born.year
  if (record.reign?.end) return record.reign.end.year
  if (!record.dateIssue && record.died) return record.died.year
  if (record.era) return record.era.startYear
  return undefined
}

function recordEndYear(record: TreeRecord): number | undefined {
  if (record.reign?.end) return record.reign.end.year
  if (!record.dateIssue && record.died) return record.died.year
  if (record.reign?.start) return record.reign.start.year
  if (!record.dateIssue && record.born) return record.born.year
  if (record.era) return record.era.endYear
  return undefined
}

function primaryHouseOfRecord(record: TreeRecord): { groupKey: string; houseId: string; label: string; exactMatch: boolean } {
  const hint = (record as TreeRecord & { primaryHouse?: string }).primaryHouse?.trim()
  if (hint) {
    const exact = record.houses.find((house) => house.label === hint)
    if (exact) return { groupKey: `label:${hint}`, houseId: exact.id, label: hint, exactMatch: true }
    const fallbackId = record.houses[0]?.id ?? `house:${hint.toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/gu, '-')}`
    return { groupKey: `label:${hint}`, houseId: fallbackId, label: hint, exactMatch: false }
  }
  if (record.houses.length > 0) {
    return { groupKey: `id:${record.houses[0].id}`, houseId: record.houses[0].id, label: record.houses[0].label, exactMatch: true }
  }
  return { groupKey: 'independent', houseId: 'independent', label: 'Independent', exactMatch: true }
}

function draftsFromSkeleton(skeleton: OfficeSkeleton): { islands: IslandDraft[]; bridges: BridgeDraft[] } {
  const islands: IslandDraft[] = skeleton.islands.map((island) => ({
    id: island.id,
    houseId: island.houseId,
    label: island.label,
    ...(island.startYear !== undefined ? { startYear: island.startYear } : {}),
    ...(island.endYear !== undefined ? { endYear: island.endYear } : {}),
    ...(island.ongoing ? { ongoing: true } : {}),
    memberCount: island.memberIds.length,
    monarchCount: island.monarchCount,
    topRulers: island.topRulers,
    memberIds: island.memberIds,
    focusPersonId: island.topRulers[0]?.id ?? island.memberIds[0] ?? '',
  }))

  // Count how many skeleton links cross between each bridged pair so edge weight reflects kinship density.
  const islandByMember = new Map<string, string>()
  for (const island of skeleton.islands) {
    for (const memberId of island.memberIds) islandByMember.set(memberId, island.id)
  }
  const crossCounts = new Map<string, number>()
  for (const link of skeleton.links) {
    const fromIsl = islandByMember.get(link.from)
    const toIsl = islandByMember.get(link.to)
    if (!fromIsl || !toIsl || fromIsl === toIsl) continue
    const key = pairKey(fromIsl, toIsl)
    crossCounts.set(key, (crossCounts.get(key) ?? 0) + 1)
  }

  const bridges: BridgeDraft[] = skeleton.bridges.map((bridge) => ({
    id: bridge.id,
    fromIslandId: bridge.fromIslandId,
    toIslandId: bridge.toIslandId,
    label: bridge.label,
    ...(bridge.year !== undefined ? { year: bridge.year } : {}),
    kind: bridge.kind,
    weight: Math.max(1, crossCounts.get(pairKey(bridge.fromIslandId, bridge.toIslandId)) ?? 1),
    ...(bridge.fromPersonId ? { fromPersonId: bridge.fromPersonId } : {}),
    ...(bridge.toPersonId ? { toPersonId: bridge.toPersonId } : {}),
    ...(bridge.viaPersonLabel ? { viaPersonLabel: bridge.viaPersonLabel } : {}),
  }))

  return { islands, bridges }
}

function draftsFromRecords(records: ReadonlyMap<string, TreeRecord>): { islands: IslandDraft[]; bridges: BridgeDraft[] } {
  const byGroup = new Map<string, {
    groupKey: string
    houseId: string
    exactMatch: boolean
    aliasHouseIds: Set<string>
    label: string
    members: TreeRecord[]
  }>()
  const groupOfPerson = new Map<string, string>()

  for (const record of records.values()) {
    const house = primaryHouseOfRecord(record)
    groupOfPerson.set(record.id, house.groupKey)
    const group = byGroup.get(house.groupKey)
    if (group) {
      group.members.push(record)
      if (!group.exactMatch && house.exactMatch) {
        group.houseId = house.houseId
        group.exactMatch = true
      }
      group.aliasHouseIds.add(house.houseId)
      for (const h of record.houses) group.aliasHouseIds.add(h.id)
    } else {
      const aliasHouseIds = new Set<string>([house.houseId, ...record.houses.map((h) => h.id)])
      byGroup.set(house.groupKey, {
        groupKey: house.groupKey,
        houseId: house.houseId,
        exactMatch: house.exactMatch,
        aliasHouseIds,
        label: house.label,
        members: [record],
      })
    }
  }

  const rawGroups = [...byGroup.values()].map((group) => {
    const sorted = [...group.members].sort((left, right) => {
      const startL = recordStartYear(left) ?? Number.MAX_SAFE_INTEGER
      const startR = recordStartYear(right) ?? Number.MAX_SAFE_INTEGER
      return startL - startR || Number(right.ruled) - Number(left.ruled) || left.id.localeCompare(right.id)
    })
    const starts = sorted.map(recordStartYear).filter((year): year is number => year !== undefined)
    const ends = sorted.map(recordEndYear).filter((year): year is number => year !== undefined)
    const startYear = starts.length > 0 ? minNumber(starts) : undefined
    const endYear = ends.length > 0 ? maxNumber(ends) : undefined
    const monarchCount = sorted.filter((member) => member.ruled && !member.bridging).length

    // Pick up to 4 representative people: rulers first (founder + longest/earliest), else earliest connected.
    const score = (member: TreeRecord) => {
      const degree = member.parents.length + member.children.length + member.partners.length
      const rulerBonus = member.ruled && !member.bridging ? 1000 : member.ruled ? 500 : 0
      return rulerBonus + degree
    }
    const chosenIds = new Set(
      [...sorted]
        .sort((left, right) => score(right) - score(left) || (recordStartYear(left) ?? Infinity) - (recordStartYear(right) ?? Infinity) || left.id.localeCompare(right.id))
        .slice(0, 4)
        .map((member) => member.id),
    )
    const topRulers: DynastyIslandRuler[] = sorted
      .filter((member) => chosenIds.has(member.id))
      .map((member) => {
        const start = member.reign?.start?.year ?? (!member.dateIssue ? member.born?.year : undefined)
        const end = member.reign?.end?.year ?? (!member.dateIssue ? member.died?.year : undefined)
        return {
          id: member.id,
          label: member.label,
          ...(start !== undefined ? { start } : {}),
          ...(end !== undefined ? { end } : {}),
        }
      })

    return {
      groupKey: group.groupKey,
      houseId: group.houseId,
      aliasHouseIds: [...group.aliasHouseIds],
      label: group.label,
      startYear,
      endYear,
      memberCount: sorted.length,
      monarchCount,
      topRulers,
      memberIds: sorted.map((member) => member.id),
      focusPersonId: topRulers[0]?.id ?? sorted[0]?.id ?? '',
    }
  })

  // Order houses chronologically so the S-curve flows naturally from earliest era to latest.
  rawGroups.sort((left, right) => (
    (left.startYear ?? Number.MAX_SAFE_INTEGER) - (right.startYear ?? Number.MAX_SAFE_INTEGER)
    || right.monarchCount - left.monarchCount
    || right.memberCount - left.memberCount
    || left.label.localeCompare(right.label)
  ))

  const islandIdByGroup = new Map<string, string>()
  const orderByGroup = new Map<string, number>()
  const islands: IslandDraft[] = rawGroups.map((group, index) => {
    const id = `island-${index}`
    islandIdByGroup.set(group.groupKey, id)
    orderByGroup.set(group.groupKey, index)
    return {
      id,
      houseId: group.houseId,
      aliasHouseIds: group.aliasHouseIds,
      label: group.label,
      ...(group.startYear !== undefined ? { startYear: group.startYear } : {}),
      ...(group.endYear !== undefined ? { endYear: group.endYear } : {}),
      memberCount: group.memberCount,
      monarchCount: group.monarchCount,
      topRulers: group.topRulers,
      memberIds: group.memberIds,
      focusPersonId: group.focusPersonId,
    }
  })

  // Count distinct cross-house marriage and descent links among loaded records.
  const seenPartners = new Set<string>()
  const seenDescent = new Set<string>()
  const stats = new Map<string, {
    fromGroup: string
    toGroup: string
    marriages: number
    descents: number
    year?: number
    fromPersonId?: string
    toPersonId?: string
  }>()

  const recordCross = (
    personA: string,
    personB: string,
    relation: 'marriage' | 'descent',
  ) => {
    const groupA = groupOfPerson.get(personA)
    const groupB = groupOfPerson.get(personB)
    if (!groupA || !groupB || groupA === groupB) return
    const orderA = orderByGroup.get(groupA) ?? 0
    const orderB = orderByGroup.get(groupB) ?? 0
    const [fromGroup, toGroup, fromPerson, toPerson] = orderA <= orderB
      ? [groupA, groupB, personA, personB]
      : [groupB, groupA, personB, personA]
    const key = pairKey(fromGroup, toGroup)
    let entry = stats.get(key)
    if (!entry) {
      entry = { fromGroup, toGroup, marriages: 0, descents: 0, fromPersonId: fromPerson, toPersonId: toPerson }
      stats.set(key, entry)
    }
    if (relation === 'marriage') entry.marriages += 1
    else entry.descents += 1
    const recB = records.get(toPerson)
    const candidateYear = recB ? recordStartYear(recB) : undefined
    if (candidateYear !== undefined && (entry.year === undefined || candidateYear < entry.year)) {
      entry.year = candidateYear
    }
  }

  for (const record of records.values()) {
    for (const partnerId of record.partners) {
      if (!records.has(partnerId) || partnerId === record.id) continue
      const key = pairKey(record.id, partnerId)
      if (seenPartners.has(key)) continue
      seenPartners.add(key)
      recordCross(record.id, partnerId, 'marriage')
    }
    for (const childId of record.children) {
      if (!records.has(childId) || childId === record.id) continue
      const key = `${record.id}\u0000${childId}`
      if (seenDescent.has(key)) continue
      seenDescent.add(key)
      recordCross(record.id, childId, 'descent')
    }
    for (const parentId of record.parents) {
      if (!records.has(parentId) || parentId === record.id) continue
      const key = `${parentId}\u0000${record.id}`
      if (seenDescent.has(key)) continue
      seenDescent.add(key)
      recordCross(parentId, record.id, 'descent')
    }
  }

  const bridges: BridgeDraft[] = [...stats.values()]
    .sort((left, right) => (
      (right.marriages + right.descents) - (left.marriages + left.descents)
      || (orderByGroup.get(left.fromGroup) ?? 0) - (orderByGroup.get(right.fromGroup) ?? 0)
      || (orderByGroup.get(left.toGroup) ?? 0) - (orderByGroup.get(right.toGroup) ?? 0)
    ))
    .map((entry, index) => {
      const weight = entry.marriages + entry.descents
      const parts: string[] = []
      if (entry.marriages > 0) parts.push(`${entry.marriages} ${entry.marriages === 1 ? 'marriage' : 'marriages'}`)
      if (entry.descents > 0) parts.push(`${entry.descents} ${entry.descents === 1 ? 'descent' : 'descents'}`)
      const kind: DynastyBridgeKind = entry.marriages > 0 ? 'marriage' : 'descent'
      return {
        id: `bridge-${index}`,
        fromIslandId: islandIdByGroup.get(entry.fromGroup)!,
        toIslandId: islandIdByGroup.get(entry.toGroup)!,
        label: parts.join(' · '),
        ...(entry.year !== undefined ? { year: entry.year } : {}),
        kind,
        weight,
        ...(entry.fromPersonId ? { fromPersonId: entry.fromPersonId } : {}),
        ...(entry.toPersonId ? { toPersonId: entry.toPersonId } : {}),
      }
    })

  return { islands, bridges }
}

/**
 * Packs Dynasty Islands along a clean, chronological S-curve archipelago (default 3 columns wide
 * with generous gutters and zero overlaps). Works from either a full OfficeSkeleton or any loaded
 * TreeRecord map (Family or House views).
 */
export function buildDynastyArchipelago(input: BuildDynastyArchipelagoInput): DynastyArchipelago {
  const hasSkeleton = Boolean(input.skeleton && input.skeleton.islands.length > 0)
  const hasRecords = Boolean(input.records && input.records.size > 0)
  if (!hasSkeleton && !hasRecords) {
    return { islands: [], bridges: [], width: 0, height: 0, totalMembers: 0, totalMonarchs: 0 }
  }

  const { islands: islandDrafts, bridges: bridgeDrafts } = hasSkeleton
    ? draftsFromSkeleton(input.skeleton!)
    : draftsFromRecords(input.records!)

  if (islandDrafts.length === 0) {
    return { islands: [], bridges: [], width: 0, height: 0, totalMembers: 0, totalMonarchs: 0 }
  }

  // Resolve deterministic color/shape marks, honoring caller's markOf when supplied.
  const assignedMarks = new Map<string, number>()
  let nextMark = 0
  if (input.markOf) {
    for (const value of input.markOf.values()) {
      if (Number.isFinite(value) && value >= nextMark) nextMark = value + 1
    }
  }
  const markFor = (draft: IslandDraft): number => {
    const provided = input.markOf?.get(draft.houseId)
      ?? input.markOf?.get(draft.label)
      ?? draft.aliasHouseIds?.map((id) => input.markOf?.get(id)).find((v) => v !== undefined)
    if (provided !== undefined) return provided
    const existing = assignedMarks.get(draft.houseId)
    if (existing !== undefined) return existing
    const allocated = nextMark
    nextMark += 1
    assignedMarks.set(draft.houseId, allocated)
    return allocated
  }

  // Chronological S-curve (boustrophedon) grid:
  // Row 0: col 0 -> col 1 -> col 2 (left to right)
  // Row 1: col 2 -> col 1 -> col 0 (right to left, so col 2 drops straight down!)
  // Row 2: col 0 -> col 1 -> col 2 ...
  const requestedColumns = Math.max(1, Math.floor(input.columns ?? ISLAND_COLUMNS))
  const cols = Math.min(requestedColumns, islandDrafts.length)
  const rowCount = Math.ceil(islandDrafts.length / cols)

  // Precompute heights and per-row vertical bands so every row has >= ISLAND_GUTTER_Y clearance.
  const heights = islandDrafts.map((draft) => islandHeightFor(draft.topRulers.length))
  const rowY: number[] = []
  let cursorY = 0
  for (let row = 0; row < rowCount; row += 1) {
    rowY.push(cursorY)
    let maxRowHeight = 0
    for (let offset = 0; offset < cols; offset += 1) {
      const idx = row * cols + offset
      if (idx < heights.length) maxRowHeight = Math.max(maxRowHeight, heights[idx])
    }
    cursorY += maxRowHeight + ISLAND_GUTTER_Y
  }

  const placedIslands: PlacedIsland[] = islandDrafts.map((draft, index) => {
    const row = Math.floor(index / cols)
    const offsetInRow = index % cols
    const col = row % 2 === 0 ? offsetInRow : cols - 1 - offsetInRow
    const x = col * (ISLAND_WIDTH + ISLAND_GUTTER_X)
    const y = rowY[row]
    return {
      id: draft.id,
      houseId: draft.houseId,
      label: draft.label,
      mark: markFor(draft),
      ...(draft.startYear !== undefined ? { startYear: draft.startYear } : {}),
      ...(draft.endYear !== undefined ? { endYear: draft.endYear } : {}),
      ...(draft.ongoing ? { ongoing: true } : {}),
      memberCount: draft.memberCount,
      monarchCount: draft.monarchCount,
      topRulers: draft.topRulers,
      memberIds: draft.memberIds,
      x,
      y,
      width: ISLAND_WIDTH,
      height: heights[index],
      focusPersonId: draft.focusPersonId,
    }
  })

  const byId = new Map(placedIslands.map((island) => [island.id, island]))
  const placedBridges: PlacedIslandBridge[] = bridgeDrafts
    .filter((bridge) => byId.has(bridge.fromIslandId) && byId.has(bridge.toIslandId) && bridge.fromIslandId !== bridge.toIslandId)
    .map((bridge) => {
      const from = byId.get(bridge.fromIslandId)!
      const to = byId.get(bridge.toIslandId)!
      const { sourceHandle, targetHandle } = resolveBridgeHandles(from, to)
      return {
        ...bridge,
        sourceHandle,
        targetHandle,
      }
    })

  const width = maxBy(placedIslands, (island) => island.x + island.width, 0)
  const height = maxBy(placedIslands, (island) => island.y + island.height, 0)
  const totalMembers = placedIslands.reduce((sum, island) => sum + island.memberCount, 0)
  const totalMonarchs = placedIslands.reduce((sum, island) => sum + island.monarchCount, 0)

  return {
    islands: placedIslands,
    bridges: placedBridges,
    width,
    height,
    totalMembers,
    totalMonarchs,
  }
}

/** True when two island bounding boxes overlap (including optional clearance padding). */
export function islandsOverlap(
  a: Pick<PlacedIsland, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<PlacedIsland, 'x' | 'y' | 'width' | 'height'>,
  padding = 0,
): boolean {
  return (
    a.x < b.x + b.width + padding
    && a.x + a.width + padding > b.x
    && a.y < b.y + b.height + padding
    && a.y + a.height + padding > b.y
  )
}

const MAX_NUDGE_ITERATIONS = 24

/**
 * Lightweight Photos-style buoy collision helper: moves the held Dynasty Island by (dx, dy) and
 * lets neighboring islands glide politely aside along the shortest separation axis so zero
 * islands ever overlap. Pure and immutable.
 */
export function nudgeIslands(
  islands: readonly PlacedIsland[],
  heldId: string,
  dx: number,
  dy: number,
  padding = 24,
): PlacedIsland[] {
  const next = islands.map((island) => (
    island.id === heldId
      ? { ...island, x: island.x + dx, y: island.y + dy }
      : { ...island }
  ))
  if (!next.some((island) => island.id === heldId)) return next

  const safePadding = Math.max(0, padding)
  for (let iteration = 0; iteration < MAX_NUDGE_ITERATIONS; iteration += 1) {
    let moved = false
    for (let i = 0; i < next.length; i += 1) {
      for (let j = i + 1; j < next.length; j += 1) {
        const a = next[i]
        const b = next[j]
        const cxA = a.x + a.width / 2
        const cyA = a.y + a.height / 2
        const cxB = b.x + b.width / 2
        const cyB = b.y + b.height / 2
        const minX = (a.width + b.width) / 2 + safePadding
        const minY = (a.height + b.height) / 2 + safePadding
        const deltaX = cxB - cxA
        const deltaY = cyB - cyA
        const overlapX = minX - Math.abs(deltaX)
        const overlapY = minY - Math.abs(deltaY)
        if (overlapX <= 0 || overlapY <= 0) continue

        moved = true
        const wa = a.id === heldId ? 0 : b.id === heldId ? 1 : 0.5
        const wb = b.id === heldId ? 0 : a.id === heldId ? 1 : 0.5

        if (overlapX <= overlapY) {
          const sign = deltaX === 0 ? (a.id < b.id ? 1 : -1) : Math.sign(deltaX)
          a.x -= sign * overlapX * wa
          b.x += sign * overlapX * wb
        } else {
          const sign = deltaY === 0 ? (a.id < b.id ? 1 : -1) : Math.sign(deltaY)
          a.y -= sign * overlapY * wa
          b.y += sign * overlapY * wb
        }
      }
    }
    if (!moved) break
  }

  return next.map((island) => ({
    ...island,
    x: Math.round(island.x * 100) / 100,
    y: Math.round(island.y * 100) / 100,
  }))
}
