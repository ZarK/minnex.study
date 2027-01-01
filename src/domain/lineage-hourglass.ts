// Pure layout engines for Minnex Study's Hourglass Focus Mode (bidirectional Reingold-Tilford
// contour layout) and Companion Radial Fan Ancestor Chart. Both operate strictly on TreeRecord maps
// with zero DOM dependencies, deterministic coordinates, crossing-free tree geometry, docked
// spouse/sibling rails, and pedigree-collapse loop detection (clickable jump badges instead of
// crossing diagonal lines).

import { maxBy, minBy } from './array-safe.ts'
import { FAMILY_CARD_HEIGHT, FAMILY_CARD_WIDTH, areOppositeRecordedSex } from './lineage.ts'
import type { TreeRecord } from './lineage-graph'

export const HOURGLASS_MIN_GENERATIONS = 1
export const HOURGLASS_MAX_GENERATIONS = 5
export const HOURGLASS_DEFAULT_UP = 2
export const HOURGLASS_DEFAULT_DOWN = 2
export const HOURGLASS_CARD_WIDTH = FAMILY_CARD_WIDTH
export const HOURGLASS_CARD_HEIGHT = FAMILY_CARD_HEIGHT
export const HOURGLASS_UNION_SIZE = 12

export const RADIAL_FAN_MIN_GENERATIONS = 1
export const RADIAL_FAN_MAX_GENERATIONS = 7
export const RADIAL_FAN_DEFAULT_GENERATIONS = 6

const ROW_GAP_Y = 92
const COUPLE_GAP_X = 48
const COUSIN_GAP_X = 68
const SPOUSE_RAIL_GAP_X = 48
const EXTRA_PARTNER_GAP_X = 24
const SIBLING_RAIL_GAP_X = 24
const CHIP_OFFSET_X = 28
const CHIP_WIDTH_ESTIMATE = 136
const CHIP_HEIGHT = 32
const MIN_ROW_SEPARATION_X = 20
const ROW_STEP_Y = HOURGLASS_CARD_HEIGHT + ROW_GAP_Y

interface ContourSubtree {
  xBySlot: Map<string, number>
  minContour: number[]
  maxContour: number[]
}

/**
 * Crossing-free Reingold-Tilford contour layout for uniform-width cards (`HOURGLASS_CARD_WIDTH`).
 * Returns horizontal left-edge `x` offsets for every slot in the subtree with `rootId` anchored at `x = 0`.
 */
function layoutContourTree(
  rootId: string,
  getChildren: (slotId: string) => readonly string[],
  directSiblingGap: number,
  cousinGap: number,
): Map<string, number> {
  const buildSubtree = (slotId: string): ContourSubtree => {
    const childIds = getChildren(slotId)
    if (childIds.length === 0) {
      return {
        xBySlot: new Map([[slotId, 0]]),
        minContour: [0],
        maxContour: [HOURGLASS_CARD_WIDTH],
      }
    }

    const subtrees = childIds.map((childId) => buildSubtree(childId))
    const childShifts = new Array<number>(subtrees.length).fill(0)
    const mergedMin = [...subtrees[0].minContour]
    const mergedMax = [...subtrees[0].maxContour]

    for (let index = 1; index < subtrees.length; index += 1) {
      const current = subtrees[index]
      let shift = 0
      const sharedDepth = Math.min(mergedMax.length, current.minContour.length)
      for (let depth = 0; depth < sharedDepth; depth += 1) {
        const requiredGap = depth === 0 ? directSiblingGap : cousinGap
        const candidateShift = mergedMax[depth] + requiredGap - current.minContour[depth]
        if (candidateShift > shift) shift = candidateShift
      }
      childShifts[index] = shift

      for (let depth = 0; depth < current.minContour.length; depth += 1) {
        const shiftedMin = current.minContour[depth] + shift
        const shiftedMax = current.maxContour[depth] + shift
        if (depth < mergedMin.length) {
          if (shiftedMin < mergedMin[depth]) mergedMin[depth] = shiftedMin
          if (shiftedMax > mergedMax[depth]) mergedMax[depth] = shiftedMax
        } else {
          mergedMin.push(shiftedMin)
          mergedMax.push(shiftedMax)
        }
      }
    }

    // Center parent slot directly over its immediate child span (aligning inline couple rings).
    const firstChildX = childShifts[0]
    const lastChildX = childShifts[childShifts.length - 1]
    const rootX = (firstChildX + lastChildX) / 2

    const xBySlot = new Map<string, number>([[slotId, 0]])
    for (let index = 0; index < subtrees.length; index += 1) {
      const delta = childShifts[index] - rootX
      for (const [descendantId, localX] of subtrees[index].xBySlot) {
        xBySlot.set(descendantId, localX + delta)
      }
    }

    return {
      xBySlot,
      minContour: [0, ...mergedMin.map((val) => val - rootX)],
      maxContour: [HOURGLASS_CARD_WIDTH, ...mergedMax.map((val) => val - rootX)],
    }
  }

  return buildSubtree(rootId).xBySlot
}

export type HourglassNodeRole = 'focal' | 'ancestor' | 'descendant' | 'partner' | 'sibling'

export interface PedigreeLoopBadge {
  label: string
  targetNodeId: string
  targetPersonId: string
}

export interface HourglassNode {
  /** Unique tree-slot ID (distinct even when pedigree collapse repeats a person). */
  id: string
  /** Underlying TreeRecord ID. */
  personId: string
  record: TreeRecord
  role: HourglassNodeRole
  /** Relative generation: negative for ancestors (-1 = parents), 0 for focal row, positive for descendants. */
  generation: number
  /** 1-based Ahnentafel slot for focal (1) and ancestors (2, 3, ...); null for partners/siblings/descendants. */
  ahnentafel: number | null
  /** Calm human-readable kinship label relative to focal (e.g. "Parent", "Grandparent"). */
  relationLabel: string
  x: number
  y: number
  width: number
  height: number
  /** Parents recorded on this person that are not currently expanded above this node. */
  hiddenParents: number
  /** Children recorded on this person that are not currently expanded below this node. */
  hiddenChildren: number
  /** True when this slot repeats a person already placed elsewhere in the hourglass. */
  isDuplicate: boolean
  /** True for the primary partner docked immediately right of the focal card. */
  isPrimaryPartner?: boolean
  /** For direct children of focal whose other loaded parent is a secondary partner. */
  viaPartner?: { id: string; label: string } | null
  /** Clickable pedigree-collapse / intermarriage jump badges. */
  pedigreeLoops: readonly PedigreeLoopBadge[]
}

export interface HourglassUnion {
  id: string
  x: number
  y: number
  size: number
  /** Left and right tree node IDs joined by this inline marriage ring. */
  partners: readonly [string, string]
  /** Underlying person IDs of the joined partners. */
  partnerPersonIds: readonly [string, string]
  generation: number
  isFocalUnion: boolean
}

export interface HourglassEdge {
  id: string
  from: string
  to: string
  kind: 'couple' | 'ancestor-descent' | 'descendant-descent' | 'partner-rail' | 'sibling-rail'
  debated: boolean
  adopted?: boolean
  viaLabel?: string
  secondaryPartner?: boolean
  channelY?: number
}

export interface HourglassSpouseRail {
  primaryPartnerId: string | null
  visiblePartners: readonly TreeRecord[]
  hiddenPartners: readonly TreeRecord[]
  unloadedPartnerIds: readonly string[]
  totalPartnerCount: number
  chipX: number
  chipY: number
}

export interface HourglassSiblingRail {
  visibleSiblings: readonly TreeRecord[]
  hiddenSiblings: readonly TreeRecord[]
  unloadedSiblingIds: readonly string[]
  totalSiblingCount: number
  chipX: number
  chipY: number
}

export interface HourglassRegionBand {
  kind: 'ancestors' | 'focal' | 'descendants'
  label: string
  x: number
  y: number
  width: number
  height: number
}

export interface HourglassLayoutOptions {
  focalId: string
  upGenerations?: number
  downGenerations?: number
  showAllPartners?: boolean
  showSiblings?: boolean
}

export interface HourglassLayout {
  focalId: string
  focalNodeId: string
  upGenerations: number
  downGenerations: number
  nodes: readonly HourglassNode[]
  unions: readonly HourglassUnion[]
  edges: readonly HourglassEdge[]
  spouseRail: HourglassSpouseRail
  siblingRail: HourglassSiblingRail
  bands: readonly HourglassRegionBand[]
  width: number
  height: number
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

export interface RadialFanSector {
  /** 0-based index within the generation ring (0..2^generation - 1). */
  slotIndex: number
  /** 0 = focal center semicircle, 1 = parents, 2 = grandparents, ... */
  generation: number
  /** 1-based Ahnentafel index (2^generation + slotIndex). */
  ahnentafel: number
  person: TreeRecord | null
  /** Human-readable relationship label for tooltips and screen readers. */
  relationLabel: string
  /** Polar angle in radians along the upper semicircle [-PI (left) .. 0 (right)]. */
  startAngle: number
  endAngle: number
  innerRadius: number
  outerRadius: number
  houseId: string | null
  isDuplicate: boolean
  duplicateOfAhnentafel: number | null
  pathD: string
  labelPos: { x: number; y: number; angle: number }
  labelOrientation: 'horizontal' | 'tangential' | 'radial'
}

export interface RadialFanLayout {
  focalId: string
  maxGenerations: number
  outerRadius: number
  centerRadius: number
  viewBox: { minX: number; minY: number; width: number; height: number }
  sectors: readonly RadialFanSector[]
  recordedCount: number
  totalSlots: number
  duplicateCount: number
}

// ---- Normalized kinship helpers ----------------------------------------------------------------

interface KinIndex {
  parents: Map<string, string[]>
  children: Map<string, string[]>
  partners: Map<string, string[]>
  siblings: Map<string, string[]>
}

const SEPARATOR = '\u0000'
const pairKey = (one: string, other: string) => (one < other ? `${one}${SEPARATOR}${other}` : `${other}${SEPARATOR}${one}`)

function pushUnique(list: string[], id: string, exclude: string) {
  if (id === exclude || list.includes(id)) return
  list.push(id)
}

function buildKinIndex(records: ReadonlyMap<string, TreeRecord>): KinIndex {
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  const partners = new Map<string, string[]>()
  const siblings = new Map<string, string[]>()

  const listOf = (map: Map<string, string[]>, id: string): string[] => {
    let list = map.get(id)
    if (!list) {
      list = []
      map.set(id, list)
    }
    return list
  }

  for (const record of records.values()) {
    const pList = listOf(parents, record.id)
    for (const parentId of record.parents) pushUnique(pList, parentId, record.id)

    const cList = listOf(children, record.id)
    for (const childId of record.children) pushUnique(cList, childId, record.id)

    const mList = listOf(partners, record.id)
    for (const partnerId of record.partners) pushUnique(mList, partnerId, record.id)

    const sList = listOf(siblings, record.id)
    for (const siblingId of record.siblings ?? []) pushUnique(sList, siblingId, record.id)
  }

  // Symmetrize across loaded records so missing reverse pointers never break layout or detection.
  for (const record of records.values()) {
    for (const parentId of record.parents) {
      if (records.has(parentId)) pushUnique(listOf(children, parentId), record.id, parentId)
    }
    for (const childId of record.children) {
      if (records.has(childId)) pushUnique(listOf(parents, childId), record.id, childId)
    }
    for (const partnerId of record.partners) {
      if (records.has(partnerId)) pushUnique(listOf(partners, partnerId), record.id, partnerId)
    }
    for (const siblingId of record.siblings ?? []) {
      if (records.has(siblingId)) pushUnique(listOf(siblings, siblingId), record.id, siblingId)
    }
  }

  // Infer siblings from shared parents across loaded records (Wikidata records parents/children
  // rather than an explicit siblings list on most royal profiles).
  for (const record of records.values()) {
    const recordParents = parents.get(record.id) ?? []
    if (recordParents.length === 0) continue
    const sList = listOf(siblings, record.id)
    for (const parentId of recordParents) {
      for (const peerId of children.get(parentId) ?? []) {
        pushUnique(sList, peerId, record.id)
      }
    }
  }

  return { parents, children, partners, siblings }
}

function isDebated(records: ReadonlyMap<string, TreeRecord>, one: string, other: string): boolean {
  return Boolean(records.get(one)?.disputed?.includes(other) || records.get(other)?.disputed?.includes(one))
}

function isAdoptedParent(records: ReadonlyMap<string, TreeRecord>, parentId: string, childId: string): boolean {
  return Boolean(records.get(childId)?.adoptedParents?.includes(parentId))
}

function birthSortKey(record: TreeRecord | undefined): number {
  if (!record || record.dateIssue) return Number.MAX_SAFE_INTEGER
  if (record.born) return record.born.year
  if (record.reign?.start) return record.reign.start.year - 25
  if (record.died) return record.died.year - 50
  return Number.MAX_SAFE_INTEGER
}

function clampGenerations(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

function ordinal(value: number): string {
  const mod100 = value % 100
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`
  switch (value % 10) {
    case 1: return `${value}st`
    case 2: return `${value}nd`
    case 3: return `${value}rd`
    default: return `${value}th`
  }
}

export function ancestorRelationLabel(depth: number, viaLabel?: string): string {
  let base: string
  if (depth <= 0) base = 'Focal'
  else if (depth === 1) base = 'Parent'
  else if (depth === 2) base = 'Grandparent'
  else if (depth === 3) base = 'Great-grandparent'
  else base = `${ordinal(depth - 2)} great-grandparent`
  return viaLabel ? `${base} via ${viaLabel}` : base
}

export function descendantRelationLabel(depth: number): string {
  if (depth <= 0) return 'Focal'
  if (depth === 1) return 'Child'
  if (depth === 2) return 'Grandchild'
  if (depth === 3) return 'Great-grandchild'
  return `${ordinal(depth - 2)} great-grandchild`
}

// ---- Entitree-flex Hourglass Engine ------------------------------------------------------------

interface EntitreeSlot {
  id: string
  personId: string
  role: HourglassNodeRole
  generation: number
  ahnentafel: number | null
  relationLabel: string
  isDuplicate: boolean
  isPrimaryPartner?: boolean
  viaPartner?: { id: string; label: string } | null
  parents?: string[]
  children?: string[]
  spouses?: string[]
  siblings?: string[]
  width?: number
  height?: number
}

function emptyHourglassLayout(focalId: string, upGenerations: number, downGenerations: number): HourglassLayout {
  return {
    focalId,
    focalNodeId: `focal:${focalId}`,
    upGenerations,
    downGenerations,
    nodes: [],
    unions: [],
    edges: [],
    spouseRail: {
      primaryPartnerId: null,
      visiblePartners: [],
      hiddenPartners: [],
      unloadedPartnerIds: [],
      totalPartnerCount: 0,
      chipX: 0,
      chipY: 0,
    },
    siblingRail: {
      visibleSiblings: [],
      hiddenSiblings: [],
      unloadedSiblingIds: [],
      totalSiblingCount: 0,
      chipX: 0,
      chipY: 0,
    },
    bands: [],
    width: 0,
    height: 0,
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  }
}

/**
 * Computes a strictly crossing-free Hourglass layout centered on `focalId`:
 * - Upward pure ancestor tree (`1..5` generations, default `2`)
 * - Center focal row with left sibling rail/chip and right docked spouse rail (inline primary ring + collapsible extra partners)
 * - Downward pure descendant tree (`1..5` generations, default `2`)
 * - Pedigree-collapse / royal intermarriage loop detection surfaced as clickable jump badges
 */
export function buildHourglassLayout(
  records: ReadonlyMap<string, TreeRecord>,
  options: HourglassLayoutOptions,
): HourglassLayout {
  const upGenerations = clampGenerations(
    options.upGenerations,
    HOURGLASS_DEFAULT_UP,
    HOURGLASS_MIN_GENERATIONS,
    HOURGLASS_MAX_GENERATIONS,
  )
  const downGenerations = clampGenerations(
    options.downGenerations,
    HOURGLASS_DEFAULT_DOWN,
    HOURGLASS_MIN_GENERATIONS,
    HOURGLASS_MAX_GENERATIONS,
  )
  const showAllPartners = Boolean(options.showAllPartners)
  const showSiblings = Boolean(options.showSiblings)

  const focalRecord = records.get(options.focalId)
  if (!focalRecord) return emptyHourglassLayout(options.focalId, upGenerations, downGenerations)

  const kin = buildKinIndex(records)
  const focalNodeId = `focal:${focalRecord.id}`

  const slotMap: Record<string, EntitreeSlot> = {}
  const slotOrder: string[] = []
  const registerSlot = (slot: EntitreeSlot) => {
    slotMap[slot.id] = slot
    slotOrder.push(slot.id)
  }

  const focalSlot: EntitreeSlot = {
    id: focalNodeId,
    personId: focalRecord.id,
    role: 'focal',
    generation: 0,
    ahnentafel: 1,
    relationLabel: 'Focal',
    isDuplicate: false,
    width: HOURGLASS_CARD_WIDTH,
    height: HOURGLASS_CARD_HEIGHT,
  }
  registerSlot(focalSlot)

  // Track which personIds have already been expanded in the upward / downward trees so pedigree
  // collapse creates a bounded duplicate leaf + jump badge instead of an infinite or exponential web.
  const primaryAncestorSlot = new Map<string, string>([[focalRecord.id, focalNodeId]])
  const primaryDescendantSlot = new Map<string, string>([[focalRecord.id, focalNodeId]])

  // ---- 1. Center focal row: docked spouse rail (right) + sibling rail (left) -------------------
  // Include explicit recorded partners first, followed by an unrecorded co-parent ONLY when a
  // child has exactly 2 parents of opposite recorded sex (male + female) — e.g. Napoleon III (m)
  // + Eléonore Vergeot (f). Never infer spouses between two same-sex parents or 3+ parent clusters.
  const allPartnerIds = [...(kin.partners.get(focalRecord.id) ?? [])]
  for (const childId of kin.children.get(focalRecord.id) ?? []) {
    const childRec = records.get(childId)
    if (!childRec) continue
    const childParents = kin.parents.get(childId) ?? []
    if (childParents.length !== 2) continue
    const coParentId = childParents.find((pid) => pid !== focalRecord.id)
    if (!coParentId) continue
    const coParentRec = records.get(coParentId)
    if (coParentRec && areOppositeRecordedSex(focalRecord.sex, coParentRec.sex)) {
      pushUnique(allPartnerIds, coParentId, focalRecord.id)
    }
  }
  const loadedPartners = allPartnerIds
    .map((id) => records.get(id))
    .filter((rec): rec is TreeRecord => Boolean(rec))
  const unloadedPartnerIds = allPartnerIds.filter((id) => !records.has(id))

  const primaryPartner = loadedPartners[0] ?? null
  const visiblePartners = primaryPartner
    ? (showAllPartners ? loadedPartners : [primaryPartner])
    : []
  const hiddenPartners = primaryPartner && !showAllPartners ? loadedPartners.slice(1) : []

  if (visiblePartners.length > 0) {
    focalSlot.spouses = visiblePartners.map((partner, index) => {
      const slotId = `partner:${index}:${partner.id}`
      registerSlot({
        id: slotId,
        personId: partner.id,
        role: 'partner',
        generation: 0,
        ahnentafel: null,
        relationLabel: index === 0 ? 'Partner' : `Partner #${index + 1}`,
        isDuplicate: false,
        isPrimaryPartner: index === 0,
        width: HOURGLASS_CARD_WIDTH,
        height: HOURGLASS_CARD_HEIGHT,
      })
      return slotId
    })
  }

  const allSiblingIds = kin.siblings.get(focalRecord.id) ?? []
  const loadedSiblings = allSiblingIds
    .map((id) => records.get(id))
    .filter((rec): rec is TreeRecord => Boolean(rec))
    .sort((left, right) => birthSortKey(left) - birthSortKey(right) || left.label.localeCompare(right.label))
  const unloadedSiblingIds = allSiblingIds.filter((id) => !records.has(id))

  const visibleSiblings = showSiblings ? loadedSiblings : []
  const hiddenSiblings = showSiblings ? [] : loadedSiblings

  if (visibleSiblings.length > 0) {
    focalSlot.siblings = visibleSiblings.map((sibling, index) => {
      const slotId = `sibling:${index}:${sibling.id}`
      registerSlot({
        id: slotId,
        personId: sibling.id,
        role: 'sibling',
        generation: 0,
        ahnentafel: null,
        relationLabel: 'Sibling',
        isDuplicate: false,
        width: HOURGLASS_CARD_WIDTH,
        height: HOURGLASS_CARD_HEIGHT,
      })
      return slotId
    })
  }

  // ---- 2. Upward strict ancestor tree (BFS level-by-level up to upGenerations) -----------------
  interface UpQueueItem {
    slot: EntitreeSlot
    depth: number
    pathChain: ReadonlySet<string>
    viaLabel?: string
  }
  const upQueue: UpQueueItem[] = [{
    slot: focalSlot,
    depth: 0,
    pathChain: new Set([focalRecord.id]),
  }]
  const parentChildrenMap = new Map<string, string[]>() // childSlotId -> parentSlotIds

  while (upQueue.length > 0) {
    const current = upQueue.shift()!
    if (current.depth >= upGenerations) continue

    const rawParentIds = (kin.parents.get(current.slot.personId) ?? []).filter(
      (parentId) => records.has(parentId) && !current.pathChain.has(parentId),
    )
    if (rawParentIds.length === 0) continue

    const childSlots: string[] = []
    const nextDepth = current.depth + 1
    const viaName = current.depth >= 1 ? records.get(current.slot.personId)?.label : undefined

    rawParentIds.forEach((parentId, parentIndex) => {
      const parentRecord = records.get(parentId)!
      const ahnentafel = current.slot.ahnentafel !== null && parentIndex < 2
        ? current.slot.ahnentafel * 2 + parentIndex
        : null
      const slotId = `anc:${nextDepth}:${ahnentafel ?? `${current.slot.id}_${parentIndex}`}:${parentId}`
      const alreadyPlaced = primaryAncestorSlot.has(parentId)
      if (!alreadyPlaced) primaryAncestorSlot.set(parentId, slotId)

      const parentSlot: EntitreeSlot = {
        id: slotId,
        personId: parentId,
        role: 'ancestor',
        generation: -nextDepth,
        ahnentafel,
        relationLabel: ancestorRelationLabel(nextDepth, viaName),
        isDuplicate: alreadyPlaced,
        width: HOURGLASS_CARD_WIDTH,
        height: HOURGLASS_CARD_HEIGHT,
      }
      registerSlot(parentSlot)
      childSlots.push(slotId)

      // Expand further upward only from the canonical (first/closest) occurrence to avoid exponential collapse.
      if (!alreadyPlaced && nextDepth < upGenerations) {
        const nextChain = new Set(current.pathChain)
        nextChain.add(parentId)
        upQueue.push({
          slot: parentSlot,
          depth: nextDepth,
          pathChain: nextChain,
          viaLabel: parentRecord.label,
        })
      }
    })

    if (childSlots.length > 0) {
      current.slot.parents = childSlots
      parentChildrenMap.set(current.slot.id, childSlots)
    }
  }

  // ---- 3. Downward strict descendant tree (BFS level-by-level up to downGenerations) -----------
  const partnerOrder = new Map(loadedPartners.map((partner, index) => [partner.id, index]))

  interface DownQueueItem {
    slot: EntitreeSlot
    depth: number
    pathChain: ReadonlySet<string>
  }
  const downQueue: DownQueueItem[] = [{
    slot: focalSlot,
    depth: 0,
    pathChain: new Set([focalRecord.id]),
  }]
  const childTreeMap = new Map<string, string[]>() // parentSlotId -> childSlotIds

  while (downQueue.length > 0) {
    const current = downQueue.shift()!
    if (current.depth >= downGenerations) continue

    const loadedChildren = (kin.children.get(current.slot.personId) ?? [])
      .filter((childId) => records.has(childId) && !current.pathChain.has(childId))
      .map((childId) => records.get(childId)!)

    if (loadedChildren.length === 0) continue

    const nextDepth = current.depth + 1

    // For direct children of focal, group primary-partner children first, solo children next,
    // and secondary-partner children grouped cleanly by partner so trunk branches stay ordered.
    const coPartnerOf = (child: TreeRecord): TreeRecord | null => {
      if (current.depth !== 0) return null
      const otherParents = (kin.parents.get(child.id) ?? []).filter((pid) => pid !== focalRecord.id && records.has(pid))
      if (otherParents.length === 0) return null
      const knownPartner = otherParents
        .filter((pid) => partnerOrder.has(pid))
        .sort((left, right) => (partnerOrder.get(left) ?? 999) - (partnerOrder.get(right) ?? 999))[0]
      return knownPartner ? (records.get(knownPartner) ?? null) : null
    }

    const sortedChildren = [...loadedChildren].sort((left, right) => {
      if (current.depth === 0) {
        const leftCo = coPartnerOf(left)
        const rightCo = coPartnerOf(right)
        const rankOf = (co: TreeRecord | null) => {
          if (primaryPartner && co?.id === primaryPartner.id) return 0
          if (!co) return 1
          return 2 + (partnerOrder.get(co.id) ?? 500)
        }
        const rankDelta = rankOf(leftCo) - rankOf(rightCo)
        if (rankDelta !== 0) return rankDelta
      }
      return birthSortKey(left) - birthSortKey(right) || left.label.localeCompare(right.label)
    })

    const nextChildSlots: string[] = []
    sortedChildren.forEach((childRecord, childIndex) => {
      const slotId = `desc:${nextDepth}:${current.slot.id}_${childIndex}:${childRecord.id}`
      const alreadyPlaced = primaryDescendantSlot.has(childRecord.id)
      if (!alreadyPlaced) primaryDescendantSlot.set(childRecord.id, slotId)

      const coPartner = coPartnerOf(childRecord)
      const viaPartner = coPartner && (!primaryPartner || coPartner.id !== primaryPartner.id)
        ? { id: coPartner.id, label: coPartner.label }
        : null

      const childSlot: EntitreeSlot = {
        id: slotId,
        personId: childRecord.id,
        role: 'descendant',
        generation: nextDepth,
        ahnentafel: null,
        relationLabel: descendantRelationLabel(nextDepth),
        isDuplicate: alreadyPlaced,
        viaPartner,
        width: HOURGLASS_CARD_WIDTH,
        height: HOURGLASS_CARD_HEIGHT,
      }
      registerSlot(childSlot)
      nextChildSlots.push(slotId)

      if (!alreadyPlaced && nextDepth < downGenerations) {
        const nextChain = new Set(current.pathChain)
        nextChain.add(childRecord.id)
        downQueue.push({
          slot: childSlot,
          depth: nextDepth,
          pathChain: nextChain,
        })
      }
    })

    if (nextChildSlots.length > 0) {
      current.slot.children = nextChildSlots
      childTreeMap.set(current.slot.id, nextChildSlots)
    }
  }

  // ---- 4. Run bidirectional Reingold-Tilford contour layout ------------------------------------
  const roundCoord = (value: number) => Math.round(value * 100) / 100
  const upwardX = layoutContourTree(
    focalNodeId,
    (slotId) => parentChildrenMap.get(slotId) ?? [],
    COUPLE_GAP_X,
    COUSIN_GAP_X,
  )
  const downwardX = layoutContourTree(
    focalNodeId,
    (slotId) => childTreeMap.get(slotId) ?? [],
    COUPLE_GAP_X,
    COUSIN_GAP_X,
  )

  const coords = new Map<string, { x: number; y: number }>()
  coords.set(focalNodeId, { x: 0, y: 0 })

  // Place upward ancestor slots strictly above focal row.
  for (const [slotId, offsetX] of upwardX) {
    if (slotId === focalNodeId) continue
    const slot = slotMap[slotId]
    if (!slot) continue
    coords.set(slotId, {
      x: roundCoord(offsetX),
      y: roundCoord(slot.generation * ROW_STEP_Y),
    })
  }

  // Place docked partners to the right of focal on the focal row (y = 0).
  // Primary partner reserves SPOUSE_RAIL_GAP_X for the inline marriage ring; extra partners dock compactly.
  if (focalSlot.spouses && focalSlot.spouses.length > 0) {
    let prevX = 0
    focalSlot.spouses.forEach((partnerSlotId, index) => {
      const gap = index === 0 ? SPOUSE_RAIL_GAP_X : EXTRA_PARTNER_GAP_X
      const nextX = prevX + HOURGLASS_CARD_WIDTH + gap
      coords.set(partnerSlotId, { x: roundCoord(nextX), y: 0 })
      prevX = nextX
    })
  }

  // Place expanded siblings to the left of focal on the focal row (y = 0) in left-to-right birth order.
  if (focalSlot.siblings && focalSlot.siblings.length > 0) {
    const count = focalSlot.siblings.length
    focalSlot.siblings.forEach((siblingSlotId, index) => {
      const nextX = -(count - index) * (HOURGLASS_CARD_WIDTH + SIBLING_RAIL_GAP_X)
      coords.set(siblingSlotId, { x: roundCoord(nextX), y: 0 })
    })
  }

  // Place downward descendant slots strictly below focal row, centered beneath the focal marriage
  // ring when a primary partner is visible (or beneath the focal card when unmarried).
  const downwardTrunkShiftX = focalSlot.spouses && focalSlot.spouses.length > 0
    ? (HOURGLASS_CARD_WIDTH + SPOUSE_RAIL_GAP_X) / 2
    : 0
  for (const [slotId, offsetX] of downwardX) {
    if (slotId === focalNodeId) continue
    const slot = slotMap[slotId]
    if (!slot) continue
    coords.set(slotId, {
      x: roundCoord(offsetX + downwardTrunkShiftX),
      y: roundCoord(slot.generation * ROW_STEP_Y),
    })
  }

  // Safety non-overlap pass per horizontal generation row (preserves left-to-right tree order).
  const byRow = new Map<number, string[]>()
  for (const [id, position] of coords) {
    const rowKey = Math.round(position.y)
    const row = byRow.get(rowKey)
    if (row) row.push(id)
    else byRow.set(rowKey, [id])
  }
  for (const ids of byRow.values()) {
    ids.sort((left, right) => (coords.get(left)!.x - coords.get(right)!.x) || left.localeCompare(right))
    for (let index = 1; index < ids.length; index += 1) {
      const prev = coords.get(ids[index - 1])!
      const curr = coords.get(ids[index])!
      const minX = prev.x + HOURGLASS_CARD_WIDTH + MIN_ROW_SEPARATION_X
      if (curr.x < minX) {
        const delta = minX - curr.x
        for (let tail = index; tail < ids.length; tail += 1) {
          const item = coords.get(ids[tail])!
          coords.set(ids[tail], { x: item.x + delta, y: item.y })
        }
      }
    }
  }

  // ---- 5. Assemble HourglassNode instances (before pedigree loop annotation) -------------------
  const mutableNodes: (HourglassNode & { pedigreeLoops: PedigreeLoopBadge[] })[] = []
  const nodeById = new Map<string, HourglassNode & { pedigreeLoops: PedigreeLoopBadge[] }>()

  for (const slotId of slotOrder) {
    const slot = slotMap[slotId]
    if (!slot) continue
    const record = records.get(slot.personId)
    if (!record) continue
    const pos = coords.get(slot.id) ?? { x: 0, y: 0 }

    const shownParentIds = new Set(
      (parentChildrenMap.get(slot.id) ?? []).map((pid) => slotMap[pid]?.personId).filter(Boolean),
    )
    const allParents = kin.parents.get(slot.personId) ?? []
    const hiddenParents = slot.generation <= 0 && !slot.isDuplicate
      ? allParents.filter((pid) => !shownParentIds.has(pid)).length
      : (slot.role === 'partner' || slot.role === 'sibling' ? allParents.length : 0)

    const shownChildIds = new Set(
      (childTreeMap.get(slot.id) ?? []).map((cid) => slotMap[cid]?.personId).filter(Boolean),
    )
    const allChildren = kin.children.get(slot.personId) ?? []
    const hiddenChildren = slot.generation >= 0 && !slot.isDuplicate
      ? allChildren.filter((cid) => !shownChildIds.has(cid)).length
      : 0

    const node: HourglassNode & { pedigreeLoops: PedigreeLoopBadge[] } = {
      id: slot.id,
      personId: slot.personId,
      record,
      role: slot.role,
      generation: slot.generation,
      ahnentafel: slot.ahnentafel,
      relationLabel: slot.relationLabel,
      x: pos.x,
      y: pos.y,
      width: HOURGLASS_CARD_WIDTH,
      height: HOURGLASS_CARD_HEIGHT,
      hiddenParents,
      hiddenChildren,
      isDuplicate: slot.isDuplicate,
      ...(slot.isPrimaryPartner ? { isPrimaryPartner: true } : {}),
      ...(slot.viaPartner ? { viaPartner: slot.viaPartner } : {}),
      pedigreeLoops: [],
    }
    mutableNodes.push(node)
    nodeById.set(node.id, node)
  }

  // ---- 6. Build inline marriage rings & crossing-free orthogonal edges -------------------------
  const unions: HourglassUnion[] = []
  const edges: HourglassEdge[] = []
  const drawnPartnerPairs = new Set<string>()
  const drawnParentChildPairs = new Set<string>()

  // 6a. Upward ancestor couples & parent -> child descent stems.
  for (const [childSlotId, parentSlotIds] of parentChildrenMap) {
    const childNode = nodeById.get(childSlotId)
    if (!childNode) continue
    const parentNodes = parentSlotIds
      .map((pid) => nodeById.get(pid))
      .filter((node): node is NonNullable<typeof node> => Boolean(node))
      .sort((left, right) => left.x - right.x)

    for (const parentNode of parentNodes) {
      drawnParentChildPairs.add(`${parentNode.personId}${SEPARATOR}${childNode.personId}`)
    }

    // Pick the primary adjacent couple to join with an inline marriage ring:
    // - Never mix a biological parent with an adoptive parent in one couple union.
    // - First prefer an adjacent biological pair explicitly recorded in `partners` (else an
    //   adoptive partner pair when no biological pair exists).
    // - Otherwise, ONLY when there are exactly 2 biological parents of opposite recorded sex,
    //   join them as a couple; same-sex or unknown-sex unpartnered parents connect on their own.
    const sameAdoptionStatus = (aIdx: number, bIdx: number) => (
      isAdoptedParent(records, parentNodes[aIdx].personId, childNode.personId)
      === isAdoptedParent(records, parentNodes[bIdx].personId, childNode.personId)
    )
    let couplePairIndices: readonly [number, number] | null = null
    for (let idx = 0; idx < parentNodes.length - 1; idx += 1) {
      if (!sameAdoptionStatus(idx, idx + 1)) continue
      const leftPartners = kin.partners.get(parentNodes[idx].personId) ?? []
      if (leftPartners.includes(parentNodes[idx + 1].personId)) {
        couplePairIndices = [idx, idx + 1]
        if (!isAdoptedParent(records, parentNodes[idx].personId, childNode.personId)) break
      }
    }
    if (
      !couplePairIndices
      && parentNodes.length === 2
      && !isAdoptedParent(records, parentNodes[0].personId, childNode.personId)
      && !isAdoptedParent(records, parentNodes[1].personId, childNode.personId)
      && areOppositeRecordedSex(parentNodes[0].record.sex, parentNodes[1].record.sex)
    ) {
      couplePairIndices = [0, 1]
    }

    const joinedSet = new Set<number>()
    if (couplePairIndices) {
      const [leftIdx, rightIdx] = couplePairIndices
      joinedSet.add(leftIdx)
      joinedSet.add(rightIdx)
      const leftParent = parentNodes[leftIdx]
      const rightParent = parentNodes[rightIdx]
      const unionId = `union:anc:${leftParent.id}|${rightParent.id}`
      const unionX = (leftParent.x + leftParent.width + rightParent.x) / 2 - HOURGLASS_UNION_SIZE / 2
      const unionY = leftParent.y + leftParent.height / 2 - HOURGLASS_UNION_SIZE / 2

      unions.push({
        id: unionId,
        x: unionX,
        y: unionY,
        size: HOURGLASS_UNION_SIZE,
        partners: [leftParent.id, rightParent.id],
        partnerPersonIds: [leftParent.personId, rightParent.personId],
        generation: leftParent.generation,
        isFocalUnion: false,
      })
      drawnPartnerPairs.add(pairKey(leftParent.personId, rightParent.personId))

      const coupleDebated = isDebated(records, leftParent.personId, rightParent.personId)
      edges.push(
        {
          id: `e:c:${leftParent.id}->${unionId}`,
          from: leftParent.id,
          to: unionId,
          kind: 'couple',
          debated: coupleDebated,
        },
        {
          id: `e:c:${unionId}->${rightParent.id}`,
          from: unionId,
          to: rightParent.id,
          kind: 'couple',
          debated: coupleDebated,
        },
      )

      const channelY = leftParent.y + leftParent.height + (childNode.y - (leftParent.y + leftParent.height)) * 0.5
      const unionAdopted = isAdoptedParent(records, leftParent.personId, childNode.personId)
        && isAdoptedParent(records, rightParent.personId, childNode.personId)
      edges.push({
        id: `e:ad:${unionId}->${childNode.id}`,
        from: unionId,
        to: childNode.id,
        kind: 'ancestor-descent',
        debated: isDebated(records, leftParent.personId, childNode.personId)
          || isDebated(records, rightParent.personId, childNode.personId),
        ...(unionAdopted ? { adopted: true } : {}),
        channelY,
      })
    }

    parentNodes.forEach((parentNode, idx) => {
      if (joinedSet.has(idx)) return
      const channelY = parentNode.y + parentNode.height + (childNode.y - (parentNode.y + parentNode.height)) * 0.5
      const adopted = isAdoptedParent(records, parentNode.personId, childNode.personId)
      edges.push({
        id: `e:ad:${parentNode.id}->${childNode.id}`,
        from: parentNode.id,
        to: childNode.id,
        kind: 'ancestor-descent',
        debated: isDebated(records, parentNode.personId, childNode.personId),
        ...(adopted ? { adopted: true } : {}),
        channelY,
      })
    })
  }

  // 6b. Focal inline marriage ring & docked spouse rail.
  const focalNode = nodeById.get(focalNodeId)!
  let focalUnionId: string | null = null
  const visiblePartnerSlotIds = focalSlot.spouses ?? []

  for (const partner of loadedPartners) {
    drawnPartnerPairs.add(pairKey(focalRecord.id, partner.id))
  }

  if (visiblePartnerSlotIds.length > 0) {
    const primaryNode = nodeById.get(visiblePartnerSlotIds[0])!
    focalUnionId = `union:focal:${focalNode.id}|${primaryNode.id}`
    const unionX = (focalNode.x + focalNode.width + primaryNode.x) / 2 - HOURGLASS_UNION_SIZE / 2
    const unionY = focalNode.y + focalNode.height / 2 - HOURGLASS_UNION_SIZE / 2

    unions.push({
      id: focalUnionId,
      x: unionX,
      y: unionY,
      size: HOURGLASS_UNION_SIZE,
      partners: [focalNode.id, primaryNode.id],
      partnerPersonIds: [focalNode.personId, primaryNode.personId],
      generation: 0,
      isFocalUnion: true,
    })

    const coupleDebated = isDebated(records, focalNode.personId, primaryNode.personId)
    edges.push(
      {
        id: `e:c:${focalNode.id}->${focalUnionId}`,
        from: focalNode.id,
        to: focalUnionId,
        kind: 'couple',
        debated: coupleDebated,
      },
      {
        id: `e:c:${focalUnionId}->${primaryNode.id}`,
        from: focalUnionId,
        to: primaryNode.id,
        kind: 'couple',
        debated: coupleDebated,
      },
    )

    // Docked extra partners chain neatly to the right on the focal row.
    for (let index = 1; index < visiblePartnerSlotIds.length; index += 1) {
      const prevId = visiblePartnerSlotIds[index - 1]
      const currId = visiblePartnerSlotIds[index]
      const currNode = nodeById.get(currId)!
      edges.push({
        id: `e:pr:${prevId}->${currId}`,
        from: prevId,
        to: currId,
        kind: 'partner-rail',
        debated: isDebated(records, focalNode.personId, currNode.personId),
      })
    }
  }

  // 6c. Left sibling rail edges (horizontal on focal row).
  const visibleSiblingSlotIds = focalSlot.siblings ?? []
  if (visibleSiblingSlotIds.length > 0) {
    const sortedSibs = visibleSiblingSlotIds
      .map((id) => nodeById.get(id)!)
      .sort((left, right) => left.x - right.x)
    for (let index = 0; index < sortedSibs.length; index += 1) {
      const fromNode = sortedSibs[index]
      const toNode = index === sortedSibs.length - 1 ? focalNode : sortedSibs[index + 1]
      edges.push({
        id: `e:sr:${fromNode.id}->${toNode.id}`,
        from: fromNode.id,
        to: toNode.id,
        kind: 'sibling-rail',
        debated: isDebated(records, fromNode.personId, focalNode.personId),
      })
    }
  }

  // 6d. Downward descendant edges (shared single trunk from focalUnion or focal -> zero crossings).
  for (const [parentSlotId, childSlotIds] of childTreeMap) {
    const parentNode = nodeById.get(parentSlotId)
    if (!parentNode) continue
    const trunkSourceId = parentSlotId === focalNodeId && focalUnionId ? focalUnionId : parentSlotId
    const childNodes = childSlotIds
      .map((cid) => nodeById.get(cid))
      .filter((node): node is NonNullable<typeof node> => Boolean(node))

    if (childNodes.length === 0) continue
    const firstChild = childNodes[0]
    const channelY = parentNode.y + parentNode.height + (firstChild.y - (parentNode.y + parentNode.height)) * 0.52

    for (const childNode of childNodes) {
      drawnParentChildPairs.add(`${parentNode.personId}${SEPARATOR}${childNode.personId}`)
      const adopted = isAdoptedParent(records, parentNode.personId, childNode.personId)
      const secondaryPartner = !adopted && Boolean(childNode.viaPartner)
      const sourceId = adopted ? parentNode.id : trunkSourceId
      edges.push({
        id: `e:dd:${sourceId}->${childNode.id}`,
        from: sourceId,
        to: childNode.id,
        kind: 'descendant-descent',
        debated: isDebated(records, parentNode.personId, childNode.personId),
        ...(adopted ? { adopted: true } : {}),
        ...(secondaryPartner && childNode.viaPartner
          ? { secondaryPartner: true, viaLabel: `via ${childNode.viaPartner.label}` }
          : {}),
        channelY,
      })
    }
  }

  // ---- 7. Pedigree Collapse & Royal Intermarriage Loop Detection -------------------------------
  // Group placed nodes by personId for duplicate detection and fast lookup.
  const nodesByPerson = new Map<string, (HourglassNode & { pedigreeLoops: PedigreeLoopBadge[] })[]>()
  for (const node of mutableNodes) {
    const list = nodesByPerson.get(node.personId)
    if (list) list.push(node)
    else nodesByPerson.set(node.personId, [node])
  }

  const addLoopBadge = (
    node: HourglassNode & { pedigreeLoops: PedigreeLoopBadge[] },
    badge: PedigreeLoopBadge,
  ) => {
    if (badge.targetNodeId === node.id && badge.targetPersonId === node.personId) return
    if (node.pedigreeLoops.some((existing) => existing.targetPersonId === badge.targetPersonId && existing.targetNodeId === badge.targetNodeId)) {
      return
    }
    node.pedigreeLoops.push(badge)
  }

  // Pass A: Same person appearing in multiple hourglass slots (pedigree collapse across lines, or
  // ancestor also appearing as partner/sibling/descendant).
  for (const occurrences of nodesByPerson.values()) {
    if (occurrences.length < 2) continue
    for (const node of occurrences) {
      for (const other of occurrences) {
        if (other.id === node.id) continue
        addLoopBadge(node, {
          label: `also ${other.relationLabel.toLowerCase()}`,
          targetNodeId: other.id,
          targetPersonId: other.personId,
        })
      }
    }
  }

  // Pass B: Direct cross-branch marriage between two nodes placed in the hourglass that are NOT
  // already joined as an inline couple or docked focal partner.
  for (const node of mutableNodes) {
    const partnerIds = kin.partners.get(node.personId) ?? []
    for (const partnerId of partnerIds) {
      if (drawnPartnerPairs.has(pairKey(node.personId, partnerId))) continue
      const partnerNodes = nodesByPerson.get(partnerId)
      if (!partnerNodes || partnerNodes.length === 0) continue
      const target = partnerNodes[0]
      addLoopBadge(node, {
        label: `also spouse of ${target.record.label}`,
        targetNodeId: target.id,
        targetPersonId: target.personId,
      })
    }
  }

  // Pass C: 1-hop royal intermarriage loop through an off-spine partner (e.g. Joséphine de
  // Beauharnais is maternal grandmother of Napoleon III AND spouse of Napoleon I, who is Louis
  // Bonaparte's brother / Carlo & Letizia's son — Napoleon III's uncle!).
  const offSpineRelation = (
    sourceNode: HourglassNode,
    offSpineId: string,
  ): { labelSuffix: string; anchorNodeId: string } | null => {
    const offParents = new Set(kin.parents.get(offSpineId) ?? [])
    const offChildren = new Set(kin.children.get(offSpineId) ?? [])
    const offSiblings = new Set(kin.siblings.get(offSpineId) ?? [])

    // Ignore immediate own parents/children of sourceNode (those are direct nuclear ties, not loops).
    const sourceParents = new Set(kin.parents.get(sourceNode.personId) ?? [])
    const sourceChildren = new Set(kin.children.get(sourceNode.personId) ?? [])

    // Priority 1: sibling of a placed ancestor or focal (e.g. parent's sibling = uncle/aunt).
    let bestSiblingAnchor: HourglassNode | null = null
    for (const candidate of mutableNodes) {
      if (candidate.personId === sourceNode.personId || candidate.personId === offSpineId) continue
      if (sourceParents.has(candidate.personId) || sourceChildren.has(candidate.personId)) continue
      const sharesParent = [...offParents].some((pid) => (kin.parents.get(candidate.personId) ?? []).includes(pid))
      if (!offSiblings.has(candidate.personId) && !sharesParent) continue
      // Prefer the closest generation to focal (e.g., Louis Bonaparte at gen -1 over deeper nodes).
      if (!bestSiblingAnchor || Math.abs(candidate.generation) < Math.abs(bestSiblingAnchor.generation)) {
        bestSiblingAnchor = candidate
      }
    }
    if (bestSiblingAnchor) {
      if (bestSiblingAnchor.generation === 0 && bestSiblingAnchor.role === 'focal') {
        return { labelSuffix: 'sibling', anchorNodeId: bestSiblingAnchor.id }
      }
      if (bestSiblingAnchor.generation === -1) {
        return { labelSuffix: 'aunt/uncle', anchorNodeId: bestSiblingAnchor.id }
      }
      if (bestSiblingAnchor.generation === -2) {
        return { labelSuffix: 'great-aunt/uncle', anchorNodeId: bestSiblingAnchor.id }
      }
      return { labelSuffix: `sibling of ${bestSiblingAnchor.record.label}`, anchorNodeId: bestSiblingAnchor.id }
    }

    // Priority 2: child of another placed ancestor (not sourceNode's own parent/child).
    for (const candidate of mutableNodes) {
      if (candidate.personId === sourceNode.personId || candidate.personId === offSpineId) continue
      if (sourceParents.has(candidate.personId) || sourceChildren.has(candidate.personId)) continue
      if (offParents.has(candidate.personId)) {
        return { labelSuffix: `child of ${candidate.record.label}`, anchorNodeId: candidate.id }
      }
    }

    // Priority 3: parent of another placed node (not sourceNode's own child).
    for (const candidate of mutableNodes) {
      if (candidate.personId === sourceNode.personId || candidate.personId === offSpineId) continue
      if (sourceChildren.has(candidate.personId)) continue
      if (offChildren.has(candidate.personId)) {
        return { labelSuffix: `parent of ${candidate.record.label}`, anchorNodeId: candidate.id }
      }
    }

    return null
  }

  for (const node of mutableNodes) {
    const partnerIds = kin.partners.get(node.personId) ?? []
    for (const partnerId of partnerIds) {
      if (drawnPartnerPairs.has(pairKey(node.personId, partnerId))) continue
      if (nodesByPerson.has(partnerId)) continue // handled in Pass B
      const partnerRecord = records.get(partnerId)
      if (!partnerRecord) continue
      const loop = offSpineRelation(node, partnerId)
      if (!loop) continue
      addLoopBadge(node, {
        label: `also spouse of ${partnerRecord.label} (${loop.labelSuffix})`,
        targetNodeId: loop.anchorNodeId,
        targetPersonId: partnerRecord.id,
      })
    }
  }

  // Pass D: Cross-branch sibling / parent-child loop between two placed ancestor nodes on
  // different branches (e.g. Napoleon I placed as Hortense's adoptive father while his brother
  // Louis Bonaparte sits on the paternal branch).
  for (const node of mutableNodes) {
    if (node.role !== 'ancestor') continue
    const nodeSiblings = new Set(kin.siblings.get(node.personId) ?? [])
    for (const other of mutableNodes) {
      if (other.id === node.id || other.personId === node.personId) continue
      if (other.role !== 'ancestor') continue
      if (nodeSiblings.has(other.personId)) {
        addLoopBadge(node, {
          label: `also sibling of ${other.record.label}`,
          targetNodeId: other.id,
          targetPersonId: other.personId,
        })
      }
    }
    for (const parentId of kin.parents.get(node.personId) ?? []) {
      if (drawnParentChildPairs.has(`${parentId}${SEPARATOR}${node.personId}`)) continue
      const parentNodes = nodesByPerson.get(parentId)
      if (!parentNodes || parentNodes.length === 0) continue
      const target = parentNodes[0]
      if (target.id === node.id) continue
      // Skip if we already added a closer sibling badge pointing to a child of this parent.
      const hasSiblingUnderParent = node.pedigreeLoops.some((badge) =>
        (kin.parents.get(badge.targetPersonId) ?? []).includes(parentId),
      )
      if (hasSiblingUnderParent) continue
      addLoopBadge(node, {
        label: `also child of ${target.record.label}`,
        targetNodeId: target.id,
        targetPersonId: target.personId,
      })
    }
  }

  // ---- 8. Rail chip positions, unified bounds, and editorial region bands ----------------------
  const rightmostPartnerNode = visiblePartnerSlotIds.length > 0
    ? nodeById.get(visiblePartnerSlotIds[visiblePartnerSlotIds.length - 1])!
    : focalNode
  const spouseChipX = rightmostPartnerNode.x + rightmostPartnerNode.width + CHIP_OFFSET_X
  const spouseChipY = focalNode.y + (focalNode.height - CHIP_HEIGHT) / 2

  const leftmostFocalRowNode = visibleSiblingSlotIds.length > 0
    ? visibleSiblingSlotIds.map((id) => nodeById.get(id)!).sort((a, b) => a.x - b.x)[0]
    : focalNode
  const siblingChipX = leftmostFocalRowNode.x - CHIP_OFFSET_X - CHIP_WIDTH_ESTIMATE
  const siblingChipY = focalNode.y + (focalNode.height - CHIP_HEIGHT) / 2

  const hasSpouseChip = loadedPartners.length > 1 || unloadedPartnerIds.length > 0
  const hasSiblingChip = loadedSiblings.length > 0 || unloadedSiblingIds.length > 0

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const expandBounds = (x0: number, y0: number, x1: number, y1: number) => {
    if (x0 < minX) minX = x0
    if (y0 < minY) minY = y0
    if (x1 > maxX) maxX = x1
    if (y1 > maxY) maxY = y1
  }

  for (const node of mutableNodes) {
    const loopExtraBottom = node.pedigreeLoops.length > 0 ? 34 : 0
    expandBounds(node.x, node.y, node.x + node.width, node.y + node.height + loopExtraBottom)
  }
  if (hasSpouseChip) {
    expandBounds(spouseChipX, spouseChipY, spouseChipX + CHIP_WIDTH_ESTIMATE, spouseChipY + CHIP_HEIGHT)
  }
  if (hasSiblingChip) {
    expandBounds(siblingChipX, siblingChipY, siblingChipX + CHIP_WIDTH_ESTIMATE, siblingChipY + CHIP_HEIGHT)
  }

  const BAND_PAD_X = 36
  const BAND_PAD_TOP = 40
  const BAND_PAD_BOTTOM = 26
  const bandX = minX - BAND_PAD_X
  const bandWidth = Math.max(HOURGLASS_CARD_WIDTH + BAND_PAD_X * 2, maxX - minX + BAND_PAD_X * 2)

  const bands: HourglassRegionBand[] = []
  const ancestorNodes = mutableNodes.filter((node) => node.generation < 0)
  if (ancestorNodes.length > 0) {
    const topY = minBy(ancestorNodes, (n) => n.y)
    const botY = maxBy(ancestorNodes, (n) => n.y + n.height + (n.pedigreeLoops.length > 0 ? 30 : 0))
    bands.push({
      kind: 'ancestors',
      label: '↑ Ancestors · Strict pedigree tree',
      x: bandX,
      y: topY - BAND_PAD_TOP,
      width: bandWidth,
      height: botY - topY + BAND_PAD_TOP + BAND_PAD_BOTTOM,
    })
  }

  bands.push({
    kind: 'focal',
    label: '⌖ Focal person & spouse rail',
    x: bandX,
    y: focalNode.y - 34,
    width: bandWidth,
    height: focalNode.height + 34 + 24,
  })

  const descendantNodes = mutableNodes.filter((node) => node.generation > 0)
  if (descendantNodes.length > 0) {
    const topY = minBy(descendantNodes, (n) => n.y)
    const botY = maxBy(descendantNodes, (n) => n.y + n.height + (n.pedigreeLoops.length > 0 ? 30 : 0))
    bands.push({
      kind: 'descendants',
      label: '↓ Descendants',
      x: bandX,
      y: topY - BAND_PAD_TOP,
      width: bandWidth,
      height: botY - topY + BAND_PAD_TOP + BAND_PAD_BOTTOM,
    })
  }

  for (const band of bands) {
    expandBounds(band.x, band.y, band.x + band.width, band.y + band.height)
  }

  return {
    focalId: focalRecord.id,
    focalNodeId,
    upGenerations,
    downGenerations,
    nodes: mutableNodes,
    unions,
    edges,
    spouseRail: {
      primaryPartnerId: primaryPartner?.id ?? null,
      visiblePartners,
      hiddenPartners,
      unloadedPartnerIds,
      totalPartnerCount: allPartnerIds.length,
      chipX: spouseChipX,
      chipY: spouseChipY,
    },
    siblingRail: {
      visibleSiblings,
      hiddenSiblings,
      unloadedSiblingIds,
      totalSiblingCount: allSiblingIds.length,
      chipX: siblingChipX,
      chipY: siblingChipY,
    },
    bands,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
    bounds: { minX, minY, maxX, maxY },
  }
}

// ---- Missing-people fetch planners -------------------------------------------------------------

/**
 * Returns the deduplicated list of unloaded person IDs needed to render the Hourglass around
 * `focalId` up to `upGen` ancestor generations and `downGen` descendant generations (plus focal's
 * direct partners and siblings for the docked rails).
 */
export function missingHourglassIds(
  records: ReadonlyMap<string, TreeRecord>,
  focalId: string,
  upGen = HOURGLASS_DEFAULT_UP,
  downGen = HOURGLASS_DEFAULT_DOWN,
): string[] {
  const focal = records.get(focalId)
  if (!focal) return [focalId]

  const upLimit = clampGenerations(upGen, HOURGLASS_DEFAULT_UP, 0, HOURGLASS_MAX_GENERATIONS)
  const downLimit = clampGenerations(downGen, HOURGLASS_DEFAULT_DOWN, 0, HOURGLASS_MAX_GENERATIONS)

  const missing: string[] = []
  const seenMissing = new Set<string>()
  const noteMissing = (id: string) => {
    if (!id || records.has(id) || seenMissing.has(id)) return
    seenMissing.add(id)
    missing.push(id)
  }

  // Priority 1: Direct partners of focal (plus co-parents of focal's 2-parent loaded children so
  // opposite-sex unmarried co-parents can hydrate and dock cleanly without fetching 3+ parent clusters).
  for (const partnerId of focal.partners) noteMissing(partnerId)
  for (const childId of focal.children) {
    const child = records.get(childId)
    if (!child || child.parents.length !== 2) continue
    for (const coParentId of child.parents) {
      if (coParentId !== focalId) noteMissing(coParentId)
    }
  }

  // Priority 2: Upward BFS up to `upLimit` generations.
  const visitedUp = new Set<string>([focalId])
  const upQueue: { id: string; depth: number }[] = [{ id: focalId, depth: 0 }]
  while (upQueue.length > 0) {
    const { id, depth } = upQueue.shift()!
    if (depth >= upLimit) continue
    const rec = records.get(id)
    if (!rec) continue
    for (const parentId of rec.parents) {
      if (!records.has(parentId)) {
        noteMissing(parentId)
      } else if (!visitedUp.has(parentId)) {
        visitedUp.add(parentId)
        upQueue.push({ id: parentId, depth: depth + 1 })
      }
    }
  }

  // Priority 3: Downward BFS up to `downLimit` generations.
  const visitedDown = new Set<string>([focalId])
  const downQueue: { id: string; depth: number }[] = [{ id: focalId, depth: 0 }]
  while (downQueue.length > 0) {
    const { id, depth } = downQueue.shift()!
    if (depth >= downLimit) continue
    const rec = records.get(id)
    if (!rec) continue
    for (const childId of rec.children) {
      if (!records.has(childId)) {
        noteMissing(childId)
      } else if (!visitedDown.has(childId)) {
        visitedDown.add(childId)
        downQueue.push({ id: childId, depth: depth + 1 })
      }
    }
  }

  // Priority 4: Focal's explicit and parent-shared siblings.
  for (const siblingId of focal.siblings ?? []) noteMissing(siblingId)
  for (const parentId of focal.parents) {
    const parent = records.get(parentId)
    if (!parent) continue
    for (const siblingId of parent.children) {
      if (siblingId !== focalId) noteMissing(siblingId)
    }
  }

  return missing
}

/**
 * Returns the deduplicated list of unloaded ancestor IDs needed to populate the Radial Fan up to
 * `maxGenerations` rings above `focalId`.
 */
export function missingRadialFanIds(
  records: ReadonlyMap<string, TreeRecord>,
  focalId: string,
  maxGenerations = RADIAL_FAN_DEFAULT_GENERATIONS,
): string[] {
  const focal = records.get(focalId)
  if (!focal) return [focalId]

  const limit = clampGenerations(
    maxGenerations,
    RADIAL_FAN_DEFAULT_GENERATIONS,
    RADIAL_FAN_MIN_GENERATIONS,
    RADIAL_FAN_MAX_GENERATIONS,
  )
  const missing: string[] = []
  const seenMissing = new Set<string>()
  const visited = new Set<string>([focalId])
  const queue: { id: string; depth: number }[] = [{ id: focalId, depth: 0 }]

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!
    if (depth >= limit) continue
    const rec = records.get(id)
    if (!rec) continue
    for (const parentId of rec.parents.slice(0, 2)) {
      if (!records.has(parentId)) {
        if (!seenMissing.has(parentId)) {
          seenMissing.add(parentId)
          missing.push(parentId)
        }
      } else if (!visited.has(parentId)) {
        visited.add(parentId)
        queue.push({ id: parentId, depth: depth + 1 })
      }
    }
  }
  return missing
}

// ---- Companion Semicircular Radial Fan Engine --------------------------------------------------

function roundCoord(value: number): string {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function buildArcSectorPath(
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
): string {
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0
  const ox0 = outerRadius * Math.cos(startAngle)
  const oy0 = outerRadius * Math.sin(startAngle)
  const ox1 = outerRadius * Math.cos(endAngle)
  const oy1 = outerRadius * Math.sin(endAngle)

  if (innerRadius <= 0) {
    return [
      `M ${roundCoord(ox0)} ${roundCoord(oy0)}`,
      `A ${roundCoord(outerRadius)} ${roundCoord(outerRadius)} 0 ${largeArc} 1 ${roundCoord(ox1)} ${roundCoord(oy1)}`,
      'L 0 0',
      'Z',
    ].join(' ')
  }

  const ix1 = innerRadius * Math.cos(endAngle)
  const iy1 = innerRadius * Math.sin(endAngle)
  const ix0 = innerRadius * Math.cos(startAngle)
  const iy0 = innerRadius * Math.sin(startAngle)

  return [
    `M ${roundCoord(ox0)} ${roundCoord(oy0)}`,
    `A ${roundCoord(outerRadius)} ${roundCoord(outerRadius)} 0 ${largeArc} 1 ${roundCoord(ox1)} ${roundCoord(oy1)}`,
    `L ${roundCoord(ix1)} ${roundCoord(iy1)}`,
    `A ${roundCoord(innerRadius)} ${roundCoord(innerRadius)} 0 ${largeArc} 0 ${roundCoord(ix0)} ${roundCoord(iy0)}`,
    'Z',
  ].join(' ')
}

function ringRadiiFor(maxGenerations: number): { centerRadius: number; rings: readonly [number, number][] } {
  const centerRadius = 68
  const widths = [58, 56, 54, 52, 48, 44, 40]
  const rings: [number, number][] = []
  let r = centerRadius
  for (let gen = 1; gen <= maxGenerations; gen += 1) {
    const thickness = widths[gen - 1] ?? 40
    rings.push([r, r + thickness])
    r += thickness
  }
  return { centerRadius, rings }
}

/**
 * Computes a warm-parchment semicircular (180°) ancestor fan chart around `focalId` covering
 * generations `0..maxGenerations` (default `6`, up to `7` rings / 128 outer slots).
 * Polar angles span `-Math.PI` (left) clockwise through `-Math.PI / 2` (top) to `0` (right).
 */
export function buildRadialFanLayout(
  records: ReadonlyMap<string, TreeRecord>,
  focalId: string,
  maxGenerations = RADIAL_FAN_DEFAULT_GENERATIONS,
): RadialFanLayout {
  const limit = clampGenerations(
    maxGenerations,
    RADIAL_FAN_DEFAULT_GENERATIONS,
    RADIAL_FAN_MIN_GENERATIONS,
    RADIAL_FAN_MAX_GENERATIONS,
  )
  const { centerRadius, rings } = ringRadiiFor(limit)
  const outerRadius = rings.length > 0 ? rings[rings.length - 1][1] : centerRadius
  const pad = 20

  const kin = buildKinIndex(records)
  const focalRecord = records.get(focalId) ?? null

  // Store assigned person & lineage chain per 1-based Ahnentafel index.
  const personByAhn = new Map<number, TreeRecord | null>()
  const chainByAhn = new Map<number, ReadonlySet<string>>()
  const firstSeenAhn = new Map<string, number>()

  personByAhn.set(1, focalRecord)
  chainByAhn.set(1, focalRecord ? new Set([focalRecord.id]) : new Set())
  if (focalRecord) firstSeenAhn.set(focalRecord.id, 1)

  const sectors: RadialFanSector[] = []
  let recordedCount = 0
  let duplicateCount = 0

  // Generation 0: focal center semicircle.
  const focalStart = -Math.PI
  const focalEnd = 0
  sectors.push({
    slotIndex: 0,
    generation: 0,
    ahnentafel: 1,
    person: focalRecord,
    relationLabel: 'Focal',
    startAngle: focalStart,
    endAngle: focalEnd,
    innerRadius: 0,
    outerRadius: centerRadius,
    houseId: focalRecord?.houses[0]?.id ?? null,
    isDuplicate: false,
    duplicateOfAhnentafel: null,
    pathD: buildArcSectorPath(0, centerRadius, focalStart, focalEnd),
    labelPos: { x: 0, y: -centerRadius * 0.44, angle: 0 },
    labelOrientation: 'horizontal',
  })
  if (focalRecord) recordedCount += 1

  // Generations 1..limit: concentric semicircular ancestor rings.
  for (let generation = 1; generation <= limit; generation += 1) {
    const slotCount = 1 << generation
    const [innerRadius, ringOuterRadius] = rings[generation - 1]
    const span = Math.PI / slotCount

    for (let slotIndex = 0; slotIndex < slotCount; slotIndex += 1) {
      const ahnentafel = slotCount + slotIndex
      const childAhn = Math.floor(ahnentafel / 2)
      const parentPosition = ahnentafel % 2 // 0 = first parent, 1 = second parent
      const childPerson = personByAhn.get(childAhn) ?? null
      const childChain = chainByAhn.get(childAhn) ?? new Set<string>()

      let person: TreeRecord | null = null
      if (childPerson) {
        const candidateParents = (kin.parents.get(childPerson.id) ?? []).filter(
          (pid) => records.has(pid) && !childChain.has(pid),
        )
        const parentId = candidateParents[parentPosition]
        person = parentId ? records.get(parentId) ?? null : null
      }

      personByAhn.set(ahnentafel, person)
      if (person) {
        const nextChain = new Set(childChain)
        nextChain.add(person.id)
        chainByAhn.set(ahnentafel, nextChain)
      } else {
        chainByAhn.set(ahnentafel, childChain)
      }

      let isDuplicate = false
      let duplicateOfAhnentafel: number | null = null
      if (person) {
        recordedCount += 1
        const existingAhn = firstSeenAhn.get(person.id)
        if (existingAhn !== undefined) {
          isDuplicate = true
          duplicateOfAhnentafel = existingAhn
          duplicateCount += 1
        } else {
          firstSeenAhn.set(person.id, ahnentafel)
        }
      }

      const startAngle = -Math.PI + slotIndex * span
      const endAngle = startAngle + span
      const midAngle = (startAngle + endAngle) / 2
      const midRadius = (innerRadius + ringOuterRadius) / 2
      const x = Math.round(midRadius * Math.cos(midAngle) * 1000) / 1000
      const y = Math.round(midRadius * Math.sin(midAngle) * 1000) / 1000

      // Rings 1..3 read tangentially along the arc; outer rings 4..7 read radially right-side-up.
      const useRadialLabel = generation >= 4
      const midDeg = (midAngle * 180) / Math.PI
      const labelAngle = useRadialLabel
        ? (midAngle < -Math.PI / 2 ? midDeg + 180 : midDeg)
        : midDeg + 90

      const viaName = generation >= 2 ? childPerson?.label : undefined
      sectors.push({
        slotIndex,
        generation,
        ahnentafel,
        person,
        relationLabel: ancestorRelationLabel(generation, viaName),
        startAngle,
        endAngle,
        innerRadius,
        outerRadius: ringOuterRadius,
        houseId: person?.houses[0]?.id ?? null,
        isDuplicate,
        duplicateOfAhnentafel,
        pathD: buildArcSectorPath(innerRadius, ringOuterRadius, startAngle, endAngle),
        labelPos: { x, y, angle: Math.round(labelAngle * 100) / 100 },
        labelOrientation: useRadialLabel ? 'radial' : 'tangential',
      })
    }
  }

  return {
    focalId,
    maxGenerations: limit,
    outerRadius,
    centerRadius,
    viewBox: {
      minX: -(outerRadius + pad),
      minY: -(outerRadius + pad),
      width: (outerRadius + pad) * 2,
      height: outerRadius + pad + 26,
    },
    sectors,
    recordedCount,
    totalSlots: sectors.length,
    duplicateCount,
  }
}
