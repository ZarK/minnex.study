// The family graph the Lineage screens draw: records in, a placed graph out. A person is a card; a
// couple that has children (or is recorded as partners) is a small joint point under both of them,
// and each child's line starts at that point. A child with one known parent hangs from that parent.
// Every line therefore ends on a person or on the joint point of two people, and no line runs
// sideways across cards that are not the couple.

import {
  COLUMN_GAP,
  FAMILY_CARD_HEIGHT,
  FAMILY_CARD_WIDTH,
  ROW_GAP,
  anchorYear,
  areOppositeRecordedSex,
  layoutFamily,
} from './lineage.ts'
import { maxNumber, minBy, minNumber } from './array-safe.ts'
import type { FamilyEdge, FamilyPerson, LineageDate, LineageSex, PlacedPerson } from './lineage'

export interface TreeHouse {
  id: string
  label: string
}

/** One person with every relative's id, as the server gives them: kin lists are whole, never cut. */
export interface TreeRecord {
  id: string
  label: string
  sex?: LineageSex
  born?: LineageDate
  died?: LineageDate
  // Set when the source's own dates disagree (a death before the birth); the dates are then withheld.
  dateIssue?: string
  houses: readonly TreeHouse[]
  ruled: boolean
  parents: readonly string[]
  // Subset of `parents` whose parent-child link is adoptive rather than biological.
  adoptedParents?: readonly string[]
  children: readonly string[]
  partners: readonly string[]
  // Brothers and sisters as a source records them, shared parents or not (the books give them).
  siblings?: readonly string[]
  // The relatives whose tie to this person the source itself calls debated.
  disputed?: readonly string[]
  // A person a book names: the book, and the Wikidata item the book's own record gives.
  workId?: string
  item?: string
  // The age a book places the person in ("c. 2000-1700 BCE"), where it gives no years.
  era?: { label: string; startYear: number; endYear: number; timeLabel: string }
  // Combined reign in the current office (when loaded for an office's Descent view).
  reign?: { start?: LineageDate; end?: LineageDate }
  // True when included as a connecting relative bridging office holders rather than a holder of this office.
  bridging?: boolean
}

export type Relation = 'parents' | 'children' | 'partners' | 'siblings'

export const RELATIONS: readonly Relation[] = ['parents', 'children', 'partners', 'siblings']

/** A person's relatives of one kind, as the record lists them. */
export const relativesOf = (record: TreeRecord, relation: Relation): readonly string[] => record[relation] ?? []

export interface GraphPerson {
  record: TreeRecord
  x: number
  y: number
  // Relatives not drawn yet, by relation.
  remaining: Readonly<Record<Relation, number>>
}

export interface GraphUnion {
  id: string
  x: number
  y: number
  partners: readonly [string, string]
  // True when the union ring sits inline between two adjacent same-row spouses at mid-card height.
  inline?: boolean
}

export interface RoutePoint {
  x: number
  y: number
}

export interface GraphLink {
  id: string
  from: string
  to: string
  kind: 'couple' | 'descent' | 'sibling'
  // The source calls this tie debated.
  debated: boolean
  // True when this descent link represents adoption rather than biological parentage.
  adopted?: boolean
  // A descent line runs down to this height, along, and down to the child: one channel per parent or
  // couple, so lines of different families do not share a stretch.
  channelY?: number
  // Orthogonal/rounded polyline points (start, bends, end) produced by ELK or custom routing.
  routePoints?: readonly RoutePoint[]
}

export interface SiblingRail {
  id: string
  parentOrUnionId: string
  visibleIds: readonly string[]
  hiddenIds: readonly string[]
  x: number
  y: number
}

export interface EraBand {
  id: string
  label: string
  startYear: number
  endYear: number
  y: number
  height: number
}

export interface PlaceGraphOptions {
  expandedRails?: ReadonlySet<string>
}

export interface PlacedGraph {
  people: readonly GraphPerson[]
  unions: readonly GraphUnion[]
  links: readonly GraphLink[]
  width: number
  height: number
  undatedY?: number
  siblingRails?: readonly SiblingRail[]
  eraBands?: readonly EraBand[]
}

export const UNION_SIZE = 10
export const RAIL_CHIP_WIDTH = 164
const INLINE_UNION_MAX_DX = FAMILY_CARD_WIDTH + COLUMN_GAP * 2.5
const MIN_UNION_CLEARANCE = 16

// Ids come from the sources and can hold any character, so pairs are keyed by one no id holds,
// and ids that are shown to the canvas are escaped before they are joined.
const SEPARATOR = '\u0000'
export const pairKey = (one: string, other: string) => (one < other ? `${one}${SEPARATOR}${other}` : `${other}${SEPARATOR}${one}`)
export const joinIds = (prefix: string, ...ids: readonly string[]) => [prefix, ...ids.map((id) => encodeURIComponent(id))].join('|')

// Gives each parent's or couple's descent lines their own channel just above their first child, stepped
// across the open inter-row gap when several sit side by side, so lines of different families do not
// share overlapping tracks.
export function withChannels(links: readonly GraphLink[], people: readonly GraphPerson[], unions: readonly GraphUnion[]): GraphLink[] {
  const top = new Map(people.map((person) => [person.record.id, person.y]))
  const where = new Map<string, number>([...people.map((person) => [person.record.id, person.x] as const), ...unions.map((union) => [union.id, union.x] as const)])
  const bySource = new Map<string, GraphLink[]>()
  for (const link of links) if (link.kind === 'descent') bySource.set(link.from, [...(bySource.get(link.from) ?? []), link])
  const channel = new Map<string, number>()
  const firstTop = new Map<string, number>()
  for (const [source, own] of bySource) firstTop.set(source, minBy(own, (link) => top.get(link.to) ?? Infinity))
  const rows = new Map<number, string[]>()
  for (const [source, y] of firstTop) rows.set(y, [...(rows.get(y) ?? []), source])
  const cardBottoms = people.map((person) => person.y + FAMILY_CARD_HEIGHT)
  for (const [y, sources] of rows) {
    sources.sort((one, other) => (where.get(one) ?? 0) - (where.get(other) ?? 0))
    const prevBottom = cardBottoms.filter((bottom) => bottom < y - 4).reduce((best, value) => Math.max(best, value), y - ROW_GAP)
    const maxChannel = y - 14
    const minChannel = Math.min(maxChannel, Math.max(prevBottom + 14, y - 54))
    const laneCount = Math.min(Math.max(sources.length, 1), 6)
    const step = laneCount > 1 ? Math.min(8, Math.max(4, (maxChannel - minChannel) / (laneCount - 1))) : 0
    sources.forEach((source, index) => channel.set(source, maxChannel - (index % laneCount) * step))
  }
  return links.map((link) => (link.kind === 'descent' && channel.has(link.from) ? { ...link, channelY: link.channelY ?? channel.get(link.from) } : link))
}

// A generation too wide for one line folds into lines of at most ROW_LIMIT cards, centred on where the
// contiguous cluster sat, and the generations below move down to make room. Disconnected horizontal
// clusters separated by empty space are NEVER merged or recentered across empty canvas.
export const ROW_LIMIT = 7
const FOLD_GAP = 28

export function wrapWideRows<T extends { id: string; x: number; y: number }>(people: readonly T[], together: ReadonlySet<string> = new Set()): T[] {
  const rows = new Map<number, T[]>()
  for (const person of people) rows.set(person.y, [...(rows.get(person.y) ?? []), person])
  const cell = FAMILY_CARD_WIDTH + COLUMN_GAP
  const clusterGapThreshold = cell * 2.5
  const moved: T[] = []
  let shift = 0
  for (const y of [...rows.keys()].sort((one, other) => one - other)) {
    const row = rows.get(y)!.sort((one, other) => one.x - other.x || one.id.localeCompare(other.id))
    // Partition the row into contiguous clusters so unrelated disconnected components never merge.
    const clusters: T[][] = []
    for (const person of row) {
      const current = clusters[clusters.length - 1]
      if (!current || person.x - current[current.length - 1].x > clusterGapThreshold) clusters.push([person])
      else current.push(person)
    }
    let maxExtraLines = 0
    for (const cluster of clusters) {
      if (cluster.length <= ROW_LIMIT) {
        for (const person of cluster) moved.push({ ...person, y: y + shift })
        continue
      }
      // Lines of about ROW_LIMIT, never parting a couple at the end of a line.
      const lines: T[][] = []
      let start = 0
      while (start < cluster.length) {
        let end = Math.min(start + ROW_LIMIT, cluster.length)
        while (end < cluster.length && end - start < ROW_LIMIT + 3 && together.has(pairKey(cluster[end - 1].id, cluster[end].id))) end += 1
        lines.push(cluster.slice(start, end))
        start = end
      }
      const centre = (cluster[0].x + cluster[cluster.length - 1].x) / 2
      lines.forEach((line, lineIndex) => {
        // Every other line sits half a card along, so a line down to it passes between the cards above.
        const left = centre - ((lines[0].length - 1) * cell) / 2 + (lineIndex % 2) * (cell / 2)
        line.forEach((person, index) => moved.push({ ...person, x: left + index * cell, y: y + shift + lineIndex * (FAMILY_CARD_HEIGHT + FOLD_GAP) }))
      })
      maxExtraLines = Math.max(maxExtraLines, lines.length - 1)
    }
    shift += maxExtraLines * (FAMILY_CARD_HEIGHT + FOLD_GAP)
  }
  return moved
}

export interface PlannedSiblingRail {
  id: string
  parentOrUnionId: string
  coupleKey?: string
  singleParentId?: string
  visibleIds: readonly string[]
  hiddenIds: readonly string[]
  syntheticNodeId: string
}

export interface GraphTopology {
  allPeople: readonly FamilyPerson[]
  layoutPeople: readonly FamilyPerson[]
  allEdges: readonly FamilyEdge[]
  layoutEdges: readonly FamilyEdge[]
  partnerPairs: ReadonlySet<string>
  parentsOf: ReadonlyMap<string, ReadonlySet<string>>
  couples: ReadonlyMap<string, readonly [string, string]>
  wantedUnions: ReadonlySet<string>
  unionChildren: ReadonlyMap<string, readonly string[]>
  singleParentLinks: readonly { parent: string; child: string }[]
  hiddenIds: ReadonlySet<string>
  plannedRails: readonly PlannedSiblingRail[]
  syntheticRailIds: ReadonlySet<string>
}

export function recordToFamilyPerson(record: TreeRecord): FamilyPerson {
  const validDates = !record.dateIssue && !isImpossibleLife(record.born, record.died)
  let born: number | undefined
  if (validDates && record.born) {
    const bounds = dateBounds(record.born)
    born = record.died && record.born.year > record.died.year
      ? Math.min(Math.round((bounds.min + bounds.max) / 2), record.died.year)
      : record.born.year
  }
  const died = validDates && record.died ? record.died.year : undefined
  return {
    id: record.id,
    label: record.label,
    ...(record.sex ? { sex: record.sex } : {}),
    ...(born !== undefined ? { born } : {}),
    ...(died !== undefined ? { died } : {}),
    ...(record.reign?.start ? { reignStart: record.reign.start.year } : {}),
    ...(record.reign?.end ? { reignEnd: record.reign.end.year } : {}),
    houses: record.houses.map((house) => house.id),
    ruled: record.ruled,
  }
}

function recordRepresentativeYear(record: TreeRecord): number | null {
  const fp = recordToFamilyPerson(record)
  const anchor = anchorYear(fp)
  if (anchor !== null) return anchor
  if (record.era) return Math.round((record.era.startYear + record.era.endYear) / 2)
  return null
}

/**
 * Extracts normalized family topology, couple unions, and collapsed horizontal sibling rails
 * (when a single parent or couple has > ROW_LIMIT loaded children unless expanded via expandedRails).
 * Shared identically between placeGraph() and layoutGraphWithElk().
 */
export function extractGraphTopology(
  records: ReadonlyMap<string, TreeRecord>,
  expandedRails?: ReadonlySet<string>,
): GraphTopology {
  const loaded = new Set(records.keys())
  const allPeople = [...records.values()].map(recordToFamilyPerson)
  const familyById = new Map(allPeople.map((person) => [person.id, person]))

  const allEdges: FamilyEdge[] = []
  const partnerPairs = new Set<string>()
  const descent = new Set<string>()
  for (const record of records.values()) {
    const adoptedSet = new Set(record.adoptedParents ?? [])
    for (const parent of record.parents) {
      if (loaded.has(parent) && !descent.has(`${parent}${SEPARATOR}${record.id}`)) {
        descent.add(`${parent}${SEPARATOR}${record.id}`)
        allEdges.push({ kind: 'parent-of', subject: parent, object: record.id, ...(adoptedSet.has(parent) ? { adopted: true } : {}) })
      }
    }
    for (const child of record.children) {
      if (loaded.has(child) && !descent.has(`${record.id}${SEPARATOR}${child}`)) {
        descent.add(`${record.id}${SEPARATOR}${child}`)
        const childAdopted = Boolean(records.get(child)?.adoptedParents?.includes(record.id))
        allEdges.push({ kind: 'parent-of', subject: record.id, object: child, ...(childAdopted ? { adopted: true } : {}) })
      }
    }
    for (const partner of record.partners) {
      if (loaded.has(partner) && partner !== record.id && !partnerPairs.has(pairKey(record.id, partner))) {
        partnerPairs.add(pairKey(record.id, partner))
        allEdges.push({ kind: 'partner-of', subject: record.id, object: partner })
      }
    }
  }

  const parentsOf = new Map<string, Set<string>>()
  const childrenOf = new Map<string, Set<string>>()
  const partnersOf = new Map<string, Set<string>>()
  for (const edge of allEdges) {
    if (edge.kind === 'parent-of') {
      if (!parentsOf.has(edge.object)) parentsOf.set(edge.object, new Set())
      parentsOf.get(edge.object)!.add(edge.subject)
      if (!childrenOf.has(edge.subject)) childrenOf.set(edge.subject, new Set())
      childrenOf.get(edge.subject)!.add(edge.object)
    } else {
      if (!partnersOf.has(edge.subject)) partnersOf.set(edge.subject, new Set())
      partnersOf.get(edge.subject)!.add(edge.object)
      if (!partnersOf.has(edge.object)) partnersOf.set(edge.object, new Set())
      partnersOf.get(edge.object)!.add(edge.subject)
    }
  }

  // Track lone siblings so we never collapse a child that anchors a sibling-only card.
  const tied = new Set(allEdges.flatMap((edge) => [edge.subject, edge.object]))
  const siblingAnchors = new Set<string>()
  for (const record of records.values()) {
    if (!tied.has(record.id) && (record.siblings ?? []).some((other) => other !== record.id && loaded.has(other))) {
      for (const other of record.siblings ?? []) if (loaded.has(other)) siblingAnchors.add(other)
    }
  }

  const unionChildren = new Map<string, string[]>()
  const couples = new Map<string, readonly [string, string]>()
  const wantedUnions = new Set<string>()
  const singleParentChildren = new Map<string, string[]>()
  const rawSingleParentLinks: { parent: string; child: string }[] = []

  const isAdopted = (parentId: string, childId: string) => Boolean(records.get(childId)?.adoptedParents?.includes(parentId))

  for (const [child, parentSet] of parentsOf) {
    const parents = [...parentSet].sort()
    const bioParents = parents.filter((parentId) => !isAdopted(parentId, child))
    const adoptiveParents = parents.filter((parentId) => isAdopted(parentId, child))

    // Never merge an adoptive parent with a biological parent into a shared solid couple-descent
    // line (e.g. Augustus [adoptive] + Livia [biological] -> Tiberius): keep biological couples
    // separate from adoptive parent-child links so adoption always renders clearly dashed.
    let couple: readonly [string, string] | undefined
    if (bioParents.length >= 2) {
      const recordedBio = bioParents.flatMap((one, index) => bioParents.slice(index + 1).filter((other) => partnerPairs.has(pairKey(one, other))).map((other) => [one, other] as const))[0]
      const inferredBio = !recordedBio && bioParents.length === 2
        && areOppositeRecordedSex(records.get(bioParents[0])?.sex, records.get(bioParents[1])?.sex)
        ? ([bioParents[0], bioParents[1]] as const)
        : undefined
      couple = recordedBio ?? inferredBio
    } else if (bioParents.length === 0 && adoptiveParents.length >= 2) {
      couple = adoptiveParents.flatMap((one, index) => adoptiveParents.slice(index + 1).filter((other) => partnerPairs.has(pairKey(one, other))).map((other) => [one, other] as const))[0]
    }

    if (!couple) {
      for (const parent of parents) {
        rawSingleParentLinks.push({ parent, child })
        singleParentChildren.set(parent, [...(singleParentChildren.get(parent) ?? []), child])
      }
      continue
    }
    const key = pairKey(couple[0], couple[1])
    wantedUnions.add(key)
    couples.set(key, couple)
    unionChildren.set(key, [...(unionChildren.get(key) ?? []), child])
    for (const parent of parents) {
      if (!couple.includes(parent)) {
        rawSingleParentLinks.push({ parent, child })
        singleParentChildren.set(parent, [...(singleParentChildren.get(parent) ?? []), child])
      }
    }
  }
  for (const edge of allEdges) {
    if (edge.kind !== 'partner-of') continue
    const key = pairKey(edge.subject, edge.object)
    wantedUnions.add(key)
    if (!couples.has(key)) couples.set(key, [edge.subject, edge.object])
  }

  // Plan horizontal sibling rails whenever a single parent or couple has > ROW_LIMIT loaded children
  // unless explicitly expanded in expandedRails.
  const hiddenIds = new Set<string>()
  const protectedByExpandedRail = new Set<string>()
  const plannedRails: PlannedSiblingRail[] = []
  const syntheticPeople: FamilyPerson[] = []
  const syntheticEdges: FamilyEdge[] = []
  const syntheticRailIds = new Set<string>()

  const childPrioritySort = (aId: string, bId: string) => {
    const aRec = records.get(aId)
    const bRec = records.get(bId)
    const aRuler = aRec && aRec.ruled && !aRec.bridging ? 0 : 1
    const bRuler = bRec && bRec.ruled && !bRec.bridging ? 0 : 1
    if (aRuler !== bRuler) return aRuler - bRuler
    const aYear = familyById.get(aId)?.born ?? familyById.get(aId)?.died ?? Number.MAX_SAFE_INTEGER
    const bYear = familyById.get(bId)?.born ?? familyById.get(bId)?.died ?? Number.MAX_SAFE_INTEGER
    return aYear - bYear || aId.localeCompare(bId)
  }

  const considerSiblingGroup = (
    parentOrUnionId: string,
    parentIds: readonly string[],
    children: readonly string[],
    extra: { coupleKey?: string; singleParentId?: string },
  ) => {
    const uniqueChildren = [...new Set(children)].filter((id) => !hiddenIds.has(id))
    if (uniqueChildren.length <= ROW_LIMIT) return
    const railId = joinIds('rail', parentOrUnionId)
    if (expandedRails?.has(railId)) {
      for (const id of uniqueChildren) protectedByExpandedRail.add(id)
      return
    }

    const parentSet = new Set(parentIds)
    const mustShow: string[] = []
    const collapsible: string[] = []
    for (const childId of uniqueChildren) {
      const hasLoadedChildren = (childrenOf.get(childId)?.size ?? 0) > 0
      const hasLoadedPartners = (partnersOf.get(childId)?.size ?? 0) > 0
      const hasOtherParents = [...(parentsOf.get(childId) ?? [])].some((p) => !parentSet.has(p))
      const anchorsSibling = siblingAnchors.has(childId)
      if (hasLoadedChildren || hasLoadedPartners || hasOtherParents || anchorsSibling || protectedByExpandedRail.has(childId)) {
        mustShow.push(childId)
      } else {
        collapsible.push(childId)
      }
    }
    const targetVisible = Math.max(ROW_LIMIT, mustShow.length)
    if (collapsible.length === 0 || uniqueChildren.length <= targetVisible) return

    collapsible.sort(childPrioritySort)
    const keepCount = Math.max(0, targetVisible - mustShow.length)
    const visibleSet = new Set([...mustShow, ...collapsible.slice(0, keepCount)])
    const visibleIds = uniqueChildren.filter((id) => visibleSet.has(id))
    const hidden = collapsible.slice(keepCount)
    if (hidden.length === 0) return

    for (const id of hidden) hiddenIds.add(id)
    const syntheticNodeId = `__rail__:${railId}`
    syntheticRailIds.add(syntheticNodeId)
    syntheticPeople.push({
      id: syntheticNodeId,
      label: '',
      born: Number.MAX_SAFE_INTEGER,
      houses: [],
      ruled: false,
    })
    for (const parentId of parentIds) {
      syntheticEdges.push({ kind: 'parent-of', subject: parentId, object: syntheticNodeId })
    }
    plannedRails.push({
      id: railId,
      parentOrUnionId,
      ...extra,
      visibleIds,
      hiddenIds: hidden,
      syntheticNodeId,
    })
  }

  for (const key of [...wantedUnions].sort()) {
    const couple = couples.get(key)
    const kids = unionChildren.get(key)
    if (!couple || !kids || kids.length <= ROW_LIMIT) continue
    const [one, other] = [...couple].sort()
    const unionId = joinIds('union', one, other)
    considerSiblingGroup(unionId, [one, other], kids, { coupleKey: key })
  }
  for (const parentId of [...singleParentChildren.keys()].sort()) {
    const kids = singleParentChildren.get(parentId)
    if (!kids || kids.length <= ROW_LIMIT) continue
    considerSiblingGroup(parentId, [parentId], kids, { singleParentId: parentId })
  }
  // Also catch a single multi-partner parent (e.g. Harald Fairhair with 24 children across 8 wives)
  // whose combined visible children across 2+ distinct parent groups still exceed ROW_LIMIT.
  for (const parentId of [...childrenOf.keys()].sort()) {
    const remainingVisible = [...(childrenOf.get(parentId) ?? [])].filter((id) => !hiddenIds.has(id))
    if (remainingVisible.length <= ROW_LIMIT) continue
    const distinctCoGroups = new Set(
      remainingVisible.map((childId) => [...(parentsOf.get(childId) ?? [])].sort().join(SEPARATOR)),
    )
    if (distinctCoGroups.size < 2) continue
    const railId = joinIds('rail', parentId)
    if (expandedRails?.has(railId)) continue
    const mustShow: string[] = []
    const collapsible: string[] = []
    // Protect at least one child for any co-parent-only other parent who has no partner-of link
    // to parentId so collapsing children never strands a co-parent as a disconnected card.
    const coParentNeedsOne = new Set<string>()
    for (const childId of remainingVisible) {
      for (const p of parentsOf.get(childId) ?? []) {
        if (p !== parentId && !partnerPairs.has(pairKey(parentId, p))) coParentNeedsOne.add(p)
      }
    }
    const coParentSatisfied = new Set<string>()
    const orderedCandidates = [...remainingVisible].sort(childPrioritySort)
    for (const childId of orderedCandidates) {
      const hasLoadedChildren = (childrenOf.get(childId)?.size ?? 0) > 0
      const hasLoadedPartners = (partnersOf.get(childId)?.size ?? 0) > 0
      const anchorsSibling = siblingAnchors.has(childId)
      const otherParents = [...(parentsOf.get(childId) ?? [])].filter((p) => p !== parentId)
      const bridgesUnpartneredCoParent = otherParents.some((p) => coParentNeedsOne.has(p) && !coParentSatisfied.has(p))
      if (hasLoadedChildren || hasLoadedPartners || anchorsSibling || bridgesUnpartneredCoParent || protectedByExpandedRail.has(childId)) {
        mustShow.push(childId)
        for (const p of otherParents) coParentSatisfied.add(p)
      } else {
        collapsible.push(childId)
      }
    }
    const targetVisible = Math.max(ROW_LIMIT, mustShow.length)
    if (collapsible.length === 0 || remainingVisible.length <= targetVisible) continue
    collapsible.sort(childPrioritySort)
    const keepCount = Math.max(0, targetVisible - mustShow.length)
    const visibleSet = new Set([...mustShow, ...collapsible.slice(0, keepCount)])
    const visibleIds = remainingVisible.filter((id) => visibleSet.has(id))
    const hidden = collapsible.slice(keepCount)
    if (hidden.length === 0) continue

    for (const id of hidden) hiddenIds.add(id)
    const existingIndex = plannedRails.findIndex((rail) => rail.id === railId)
    if (existingIndex >= 0) {
      const existingRail = plannedRails[existingIndex]!
      plannedRails[existingIndex] = {
        ...existingRail,
        visibleIds,
        hiddenIds: [...existingRail.hiddenIds, ...hidden],
      }
      continue
    }
    const syntheticNodeId = `__rail__:${railId}`
    syntheticRailIds.add(syntheticNodeId)
    syntheticPeople.push({
      id: syntheticNodeId,
      label: '',
      born: Number.MAX_SAFE_INTEGER,
      houses: [],
      ruled: false,
    })
    syntheticEdges.push({ kind: 'parent-of', subject: parentId, object: syntheticNodeId })
    plannedRails.push({
      id: railId,
      parentOrUnionId: parentId,
      singleParentId: parentId,
      visibleIds,
      hiddenIds: hidden,
      syntheticNodeId,
    })
  }

  const layoutPeople: FamilyPerson[] = [
    ...allPeople.filter((person) => !hiddenIds.has(person.id)),
    ...syntheticPeople,
  ]
  const layoutEdges: FamilyEdge[] = [
    ...allEdges.filter((edge) => !hiddenIds.has(edge.subject) && !hiddenIds.has(edge.object)),
    ...syntheticEdges,
  ]

  const visibleUnionChildren = new Map<string, readonly string[]>()
  for (const [key, kids] of unionChildren) {
    visibleUnionChildren.set(key, kids.filter((id) => !hiddenIds.has(id)))
  }
  const visibleSingleParentLinks = rawSingleParentLinks.filter((entry) => !hiddenIds.has(entry.parent) && !hiddenIds.has(entry.child))

  return {
    allPeople,
    layoutPeople,
    allEdges,
    layoutEdges,
    partnerPairs,
    parentsOf,
    couples,
    wantedUnions,
    unionChildren: visibleUnionChildren,
    singleParentLinks: visibleSingleParentLinks,
    hiddenIds,
    plannedRails,
    syntheticRailIds,
  }
}

function unionClearOfCards(
  ux: number,
  uy: number,
  cards: readonly { x: number; y: number }[],
  existingUnions: readonly GraphUnion[],
  clearance: number,
): boolean {
  const uRight = ux + UNION_SIZE
  const uBottom = uy + UNION_SIZE
  for (const card of cards) {
    if (
      uRight > card.x - clearance &&
      ux < card.x + FAMILY_CARD_WIDTH + clearance &&
      uBottom > card.y - clearance &&
      uy < card.y + FAMILY_CARD_HEIGHT + clearance
    ) {
      return false
    }
  }
  for (const other of existingUnions) {
    if (
      uRight > other.x - 8 &&
      ux < other.x + UNION_SIZE + 8 &&
      uBottom > other.y - 8 &&
      uy < other.y + UNION_SIZE + 8
    ) {
      return false
    }
  }
  return true
}

function findSafeNonInlineUnionPosition(
  left: { x: number; y: number },
  right: { x: number; y: number },
  cards: readonly { x: number; y: number }[],
  existingUnions: readonly GraphUnion[],
): { x: number; y: number } {
  const rowBottom = Math.max(left.y, right.y) + FAMILY_CARD_HEIGHT
  const minY = rowBottom + MIN_UNION_CLEARANCE
  const preferredY = rowBottom + 22
  const centerX = (left.x + right.x) / 2 + FAMILY_CARD_WIDTH / 2 - UNION_SIZE / 2
  const leftX = left.x + FAMILY_CARD_WIDTH / 2 - UNION_SIZE / 2
  const rightX = right.x + FAMILY_CARD_WIDTH / 2 - UNION_SIZE / 2

  const xCandidates = [
    centerX,
    leftX,
    rightX,
    centerX + 24,
    centerX - 24,
    centerX + 48,
    centerX - 48,
    centerX + 80,
    centerX - 80,
    centerX + 120,
    centerX - 120,
    centerX + 180,
    centerX - 180,
  ]
  const yCandidates = [preferredY, preferredY + 8, minY, preferredY + 16, preferredY + 24, preferredY + 34]

  for (const y of yCandidates) {
    if (y < minY) continue
    for (const x of xCandidates) {
      if (unionClearOfCards(x, y, cards, existingUnions, MIN_UNION_CLEARANCE)) {
        return { x, y }
      }
    }
  }

  // Fallback scan downward until completely clear of every card rect and existing union.
  const maxCardBottom = cards.reduce((best, card) => Math.max(best, card.y + FAMILY_CARD_HEIGHT), rowBottom)
  for (let y = preferredY + 44; y <= maxCardBottom + MIN_UNION_CLEARANCE + 240; y += 20) {
    for (const x of xCandidates) {
      if (unionClearOfCards(x, y, cards, existingUnions, MIN_UNION_CLEARANCE)) {
        return { x, y }
      }
    }
  }
  return { x: centerX, y: maxCardBottom + MIN_UNION_CLEARANCE + 24 }
}

/**
 * Places a single couple union either inline between adjacent same-row spouses at mid-card height,
 * or safely in the gap below both cards with >= 16px clearance from every card rectangle.
 */
export function placeCoupleUnion(
  id: string,
  partners: readonly [string, string],
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  allCards: readonly { x: number; y: number }[],
  existingUnions: readonly GraphUnion[],
): GraphUnion {
  const [left, right] = p1.x <= p2.x ? [p1, p2] : [p2, p1]
  const sameRow = Math.abs(left.y - right.y) < 1
  const dx = Math.abs(right.x - left.x)
  const gapBetween = right.x - (left.x + FAMILY_CARD_WIDTH)
  if (sameRow && dx <= INLINE_UNION_MAX_DX && gapBetween >= UNION_SIZE) {
    const x = (left.x + FAMILY_CARD_WIDTH + right.x) / 2 - UNION_SIZE / 2
    const y = left.y + FAMILY_CARD_HEIGHT / 2 - UNION_SIZE / 2
    const overlapsOtherUnion = existingUnions.some(
      (other) => Math.abs(other.x - x) < UNION_SIZE + 4 && Math.abs(other.y - y) < UNION_SIZE + 4,
    )
    if (!overlapsOtherUnion) {
      return { id, x, y, partners, inline: true }
    }
  }
  const safe = findSafeNonInlineUnionPosition(left, right, allCards, existingUnions)
  return { id, x: safe.x, y: safe.y, partners, inline: false }
}

function formatEraYearRange(startYear: number, endYear: number): string {
  if (startYear <= 0 && endYear <= 0) {
    const startBce = 1 - startYear
    const endBce = 1 - endYear
    return startBce === endBce ? `${startBce} BCE` : `${startBce}–${endBce} BCE`
  }
  if (startYear <= 0 && endYear > 0) {
    return `${1 - startYear} BCE–${endYear} CE`
  }
  return startYear === endYear ? `${startYear} CE` : `${startYear}–${endYear} CE`
}

function roundDownEraYear(year: number): number {
  if (year > 0) return Math.max(1, Math.floor(year / 50) * 50)
  // Astronomical BCE: historicalBce = 1 - year; earlier means a larger BCE year number.
  const bce = Math.ceil((1 - year) / 50) * 50
  return 1 - bce
}

function roundUpEraYear(year: number): number {
  if (year > 0) return Math.ceil(year / 50) * 50
  // Later in BCE means a smaller BCE year number (down to 1 BCE = internal 0).
  const bce = Math.floor((1 - year) / 50) * 50
  return bce <= 0 ? 0 : 1 - bce
}

/**
 * Groups placed dated cards into calm, non-overlapping editorial era/century swimlanes
 * (e.g. "850–950 CE", "950–1050 CE"), merging sparse bands so multi-century canvases stay serene.
 */
export function computeEraBands(people: readonly GraphPerson[], undatedY?: number): readonly EraBand[] {
  const dated: { person: GraphPerson; year: number }[] = []
  for (const person of people) {
    if (undatedY !== undefined && person.y >= undatedY - 1) continue
    const year = recordRepresentativeYear(person.record)
    if (year !== null) dated.push({ person, year })
  }
  if (dated.length === 0) return []

  dated.sort((a, b) => a.person.y - b.person.y || a.year - b.year)

  // Group cards into horizontal visual rows (tolerance: 75% card height).
  interface VisualRow {
    yMin: number
    yMax: number
    years: number[]
    medianYear: number
    count: number
  }
  const rows: VisualRow[] = []
  for (const entry of dated) {
    const current = rows[rows.length - 1]
    if (!current || entry.person.y - current.yMin > FAMILY_CARD_HEIGHT * 0.75) {
      rows.push({
        yMin: entry.person.y,
        yMax: entry.person.y + FAMILY_CARD_HEIGHT,
        years: [entry.year],
        medianYear: entry.year,
        count: 1,
      })
    } else {
      current.yMax = Math.max(current.yMax, entry.person.y + FAMILY_CARD_HEIGHT)
      current.years.push(entry.year)
      current.count += 1
    }
  }
  for (const row of rows) {
    row.years.sort((a, b) => a - b)
    row.medianYear = row.years[Math.floor(row.years.length / 2)]!
  }

  const allYears = dated.map((entry) => entry.year)
  const minYear = minNumber(allYears)
  const maxYear = maxNumber(allYears)
  const totalSpan = maxYear - minYear
  const step = totalSpan <= 120 ? 50 : totalSpan <= 900 ? 100 : 150
  const originYear = roundDownEraYear(minYear)

  interface BandCluster {
    bucket: number
    rows: VisualRow[]
    minYear: number
    maxYear: number
    cardCount: number
  }
  const clusters: BandCluster[] = []
  let prevBucket = -Infinity
  for (const row of rows) {
    const rawBucket = Math.floor((row.medianYear - originYear) / step)
    const bucket = Math.max(prevBucket, rawBucket)
    prevBucket = bucket
    const rowMin = row.years[0]!
    const rowMax = row.years[row.years.length - 1]!
    const current = clusters[clusters.length - 1]
    if (current && current.bucket === bucket) {
      current.rows.push(row)
      current.minYear = Math.min(current.minYear, rowMin)
      current.maxYear = Math.max(current.maxYear, rowMax)
      current.cardCount += row.count
    } else {
      clusters.push({ bucket, rows: [row], minYear: rowMin, maxYear: rowMax, cardCount: row.count })
    }
  }

  // Merge sparse tiny bands so the canvas looks calm and editorial (avoid noisy 1-card stripes).
  const mergePair = (left: BandCluster, right: BandCluster): BandCluster => ({
    bucket: left.bucket,
    rows: [...left.rows, ...right.rows],
    minYear: Math.min(left.minYear, right.minYear),
    maxYear: Math.max(left.maxYear, right.maxYear),
    cardCount: left.cardCount + right.cardCount,
  })

  while (clusters.length > 4) {
    // Prefer merging the sparsest band (<= 2 cards and 1 row), or if > 8 bands merge the smallest adjacent pair.
    let targetIndex = -1
    let smallestCards = Infinity
    for (let i = 0; i < clusters.length; i += 1) {
      const c = clusters[i]!
      if (c.rows.length === 1 && c.cardCount <= 2 && c.cardCount < smallestCards) {
        smallestCards = c.cardCount
        targetIndex = i
      }
    }
    if (targetIndex === -1) {
      if (clusters.length <= 8) break
      let bestPairScore = Infinity
      for (let i = 0; i < clusters.length - 1; i += 1) {
        const score = clusters[i]!.cardCount + clusters[i + 1]!.cardCount
        if (score < bestPairScore) {
          bestPairScore = score
          targetIndex = i
        }
      }
      clusters.splice(targetIndex, 2, mergePair(clusters[targetIndex]!, clusters[targetIndex + 1]!))
      continue
    }
    const mergeLeft =
      targetIndex > 0 &&
      (targetIndex === clusters.length - 1 || clusters[targetIndex - 1]!.cardCount <= clusters[targetIndex + 1]!.cardCount)
    if (mergeLeft) {
      clusters.splice(targetIndex - 1, 2, mergePair(clusters[targetIndex - 1]!, clusters[targetIndex]!))
    } else {
      clusters.splice(targetIndex, 2, mergePair(clusters[targetIndex]!, clusters[targetIndex + 1]!))
    }
  }

  const BAND_PAD = 24
  const bounds = clusters.map((cluster) => {
    const startYear = roundDownEraYear(cluster.minYear)
    let endYear = roundUpEraYear(cluster.maxYear)
    if (endYear <= startYear) endYear = startYear + Math.min(step, 100)
    const cardsTop = cluster.rows[0]!.yMin
    const cardsBottom = cluster.rows[cluster.rows.length - 1]!.yMax
    return { startYear, endYear, cardsTop, cardsBottom }
  })

  // Keep consecutive era ranges visually seamless (non-overlapping year labels).
  for (let i = 1; i < bounds.length; i += 1) {
    if (bounds[i]!.startYear < bounds[i - 1]!.endYear) {
      const mid = roundDownEraYear(Math.round((bounds[i - 1]!.endYear + bounds[i]!.startYear) / 2))
      const clamped = Math.max(bounds[i - 1]!.startYear + 50, Math.min(bounds[i]!.endYear - 50, mid))
      bounds[i - 1]!.endYear = clamped
      bounds[i]!.startYear = clamped
    }
  }

  const bands: EraBand[] = []
  for (let i = 0; i < bounds.length; i += 1) {
    const cur = bounds[i]!
    const prev = i > 0 ? bounds[i - 1]! : null
    const next = i + 1 < bounds.length ? bounds[i + 1]! : null
    const top = prev ? Math.round((prev.cardsBottom + cur.cardsTop) / 2) : cur.cardsTop - BAND_PAD
    let bottom = next ? Math.round((cur.cardsBottom + next.cardsTop) / 2) : cur.cardsBottom + BAND_PAD
    if (!next && undatedY !== undefined) {
      bottom = Math.min(bottom, Math.max(cur.cardsBottom + 8, undatedY - 40))
    }
    const height = Math.max(FAMILY_CARD_HEIGHT + 16, bottom - top)
    bands.push({
      id: `era|${i}|${cur.startYear}|${cur.endYear}`,
      label: formatEraYearRange(cur.startYear, cur.endYear),
      startYear: cur.startYear,
      endYear: cur.endYear,
      y: top,
      height,
    })
  }
  return bands
}

export interface FinalizeGraphOptions {
  undatedY?: number
  minWidth?: number
  minHeight?: number
  routePointsByLinkId?: ReadonlyMap<string, readonly RoutePoint[]>
  channelYByLinkId?: ReadonlyMap<string, number>
}

/**
 * Finalizes a positioned layout map into a complete PlacedGraph: extracts sibling rails from
 * synthetic placeholder slots, places lone siblings, positions inline/safe couple unions, builds
 * links with channels/routePoints, and computes editorial era swimlanes.
 */
export function finalizePlacedGraph(
  records: ReadonlyMap<string, TreeRecord>,
  topology: GraphTopology,
  placed: Map<string, PlacedPerson>,
  options: FinalizeGraphOptions = {},
): PlacedGraph {
  const loaded = new Set(records.keys())
  const debated = (one: string, other: string) => Boolean(records.get(one)?.disputed?.includes(other) || records.get(other)?.disputed?.includes(one))

  // Pop synthetic rail placeholders out of `placed` before building real GraphPerson nodes.
  const syntheticPositions = new Map<string, PlacedPerson>()
  for (const synId of topology.syntheticRailIds) {
    const found = placed.get(synId)
    if (found) {
      syntheticPositions.set(synId, found)
      placed.delete(synId)
    }
  }

  const links: GraphLink[] = []
  const siblingLinks = placeSiblings(records, topology.layoutEdges, placed)
  for (const [anchor, sibling] of siblingLinks) {
    links.push({ id: joinIds('s', anchor, sibling), from: anchor, to: sibling, kind: 'sibling', debated: debated(anchor, sibling) })
  }

  // Finalize horizontal sibling rail positions so each rail chip sits cleanly at the right end of
  // its visible siblings on the same generation row without overlapping any card.
  const allRealCards = [...placed.values()]
  const railSpotFree = (x: number, y: number) =>
    !allRealCards.some(
      (card) =>
        x + RAIL_CHIP_WIDTH > card.x - 8 &&
        x < card.x + FAMILY_CARD_WIDTH + 8 &&
        y + FAMILY_CARD_HEIGHT > card.y - 4 &&
        y < card.y + FAMILY_CARD_HEIGHT + 4,
    )

  const siblingRails: SiblingRail[] = []
  for (const planned of topology.plannedRails) {
    const visiblePlaced = planned.visibleIds
      .map((id) => placed.get(id))
      .filter((person): person is PlacedPerson => person !== undefined)
      .sort((a, b) => a.x - b.x || a.id.localeCompare(b.id))
    if (visiblePlaced.length === 0) continue
    const rightmost = visiblePlaced[visiblePlaced.length - 1]!
    const syn = syntheticPositions.get(planned.syntheticNodeId)
    const idealX = rightmost.x + FAMILY_CARD_WIDTH + COLUMN_GAP
    const idealY = rightmost.y
    let x = idealX
    let y = idealY
    if (!railSpotFree(idealX, idealY)) {
      if (syn && railSpotFree(syn.x, syn.y)) {
        x = syn.x
        y = syn.y
      } else {
        // Scan right along the same row until free.
        let candidateX = idealX
        while (!railSpotFree(candidateX, idealY)) candidateX += FAMILY_CARD_WIDTH + COLUMN_GAP
        x = candidateX
        y = idealY
      }
    }
    siblingRails.push({
      id: planned.id,
      parentOrUnionId: planned.parentOrUnionId,
      visibleIds: visiblePlaced.map((person) => person.id),
      hiddenIds: planned.hiddenIds,
      x,
      y,
    })
  }

  const attachRoute = (link: GraphLink): GraphLink => {
    const pts = options.routePointsByLinkId?.get(link.id)
    const ch = options.channelYByLinkId?.get(link.id)
    if (!pts && ch === undefined) return link
    return {
      ...link,
      ...(ch !== undefined ? { channelY: ch } : {}),
      ...(pts && pts.length >= 2 ? { routePoints: pts } : {}),
    }
  }

  const isAdoptedLink = (parentId: string, childId: string) => Boolean(records.get(childId)?.adoptedParents?.includes(parentId))

  for (const { parent, child } of topology.singleParentLinks) {
    if (!placed.has(parent) || !placed.has(child)) continue
    const adopted = isAdoptedLink(parent, child)
    links.push(attachRoute({ id: joinIds('d', parent, child), from: parent, to: child, kind: 'descent', debated: debated(parent, child), ...(adopted ? { adopted: true } : {}) }))
  }

  const unions: GraphUnion[] = []
  for (const key of [...topology.wantedUnions].sort()) {
    const [one, other] = [...topology.couples.get(key)!].sort()
    const [p1, p2] = [placed.get(one), placed.get(other)]
    if (!p1 || !p2) continue
    const id = joinIds('union', one, other)
    const union = placeCoupleUnion(id, [one, other], p1, p2, allRealCards, unions)
    unions.push(union)
    const coupleDebated = debated(one, other)
    links.push(
      attachRoute({ id: joinIds('c', one, id), from: one, to: id, kind: 'couple', debated: coupleDebated }),
      attachRoute({ id: joinIds('c', other, id), from: other, to: id, kind: 'couple', debated: coupleDebated }),
    )
    for (const child of topology.unionChildren.get(key) ?? []) {
      if (!placed.has(child)) continue
      const adopted = isAdoptedLink(one, child) && isAdoptedLink(other, child)
      links.push(attachRoute({ id: joinIds('d', id, child), from: id, to: child, kind: 'descent', debated: debated(one, child) || debated(other, child), ...(adopted ? { adopted: true } : {}) }))
    }
  }

  const countLoaded = (ids: readonly string[]) => ids.filter((id) => loaded.has(id)).length
  const graphPeople: GraphPerson[] = allRealCards.map((person) => {
    const record = records.get(person.id)!
    const remaining = Object.fromEntries(RELATIONS.map((relation) => [relation, relativesOf(record, relation).length - countLoaded(relativesOf(record, relation))])) as Record<Relation, number>
    return { record, x: person.x, y: person.y, remaining }
  })

  const right = Math.max(
    0,
    ...graphPeople.map((person) => person.x + FAMILY_CARD_WIDTH),
    ...siblingRails.map((rail) => rail.x + RAIL_CHIP_WIDTH),
    ...unions.map((union) => union.x + UNION_SIZE),
  )
  const bottom = Math.max(
    0,
    ...graphPeople.map((person) => person.y + FAMILY_CARD_HEIGHT),
    ...siblingRails.map((rail) => rail.y + FAMILY_CARD_HEIGHT),
    ...unions.map((union) => union.y + UNION_SIZE),
  )

  const eraBands = computeEraBands(graphPeople, options.undatedY)

  return {
    people: graphPeople,
    unions,
    links: withChannels(links, graphPeople, unions),
    width: Math.max(options.minWidth ?? 0, right),
    height: Math.max(options.minHeight ?? 0, bottom),
    ...(options.undatedY !== undefined ? { undatedY: options.undatedY } : {}),
    siblingRails,
    eraBands,
  }
}

/**
 * The graph of the people loaded so far, placed synchronously. Wide sibling sets stay on one
 * honest generation row via collapsible sibling rails instead of wrapping into stacked pseudo-rows.
 */
export function placeGraph(records: ReadonlyMap<string, TreeRecord>, options?: PlaceGraphOptions): PlacedGraph {
  if (records.size === 0) {
    return { people: [], unions: [], links: [], width: 0, height: 0, siblingRails: [], eraBands: [] }
  }
  const topology = extractGraphTopology(records, options?.expandedRails)
  const layout = topology.layoutPeople.length > 0
    ? layoutFamily({ people: topology.layoutPeople, edges: topology.layoutEdges })
    : { people: [], lines: [], width: 0, height: 0 }
  const placed = new Map<string, PlacedPerson>(layout.people.map((person) => [person.id, person]))
  return finalizePlacedGraph(records, topology, placed, {
    undatedY: layout.undatedY,
    minWidth: layout.width,
    minHeight: layout.height,
  })
}

// A brother or sister drawn with no parent, child or partner of their own on the graph stands on
// the row of a sibling who is placed, in the first free seat to that sibling's right, and the
// pairs that are moved are returned so a line can join them.
function placeSiblings(records: ReadonlyMap<string, TreeRecord>, edges: readonly FamilyEdge[], placed: Map<string, PlacedPerson>): [string, string][] {
  const tied = new Set(edges.flatMap((edge) => [edge.subject, edge.object]))
  const siblingsOf = (id: string) => (records.get(id)?.siblings ?? []).filter((other) => other !== id && placed.has(other))
  const lone = [...placed.keys()].filter((id) => !tied.has(id) && siblingsOf(id).length > 0).sort()
  if (lone.length === 0) return []
  const loneSet = new Set(lone)
  const settled = new Set([...placed.keys()].filter((id) => !loneSet.has(id)))
  const cell = FAMILY_CARD_WIDTH + COLUMN_GAP
  const moved: [string, string][] = []
  let waiting = lone
  while (waiting.length > 0) {
    const left: string[] = []
    for (const id of waiting) {
      const anchor = siblingsOf(id).find((other) => settled.has(other))
      if (!anchor) {
        left.push(id)
        continue
      }
      const at = placed.get(anchor)!
      const taken = (x: number) => [...placed.values()].some((other) => other.id !== id && other.y === at.y && Math.abs(other.x - x) < cell)
      let x = at.x + cell
      while (taken(x)) x += cell
      placed.set(id, { ...placed.get(id)!, x, y: at.y })
      settled.add(id)
      moved.push([anchor, id])
    }
    // Siblings with no one settled among them: the first stays where it is, and the rest join it.
    if (left.length === waiting.length) settled.add(left.shift()!)
    waiting = left
  }
  return moved
}

// ---- Loading more ------------------------------------------------------------------------------

/**
 * The next relatives not drawn yet: pages are asked for from `offset` on until one brings someone
 * new or the list ends, so asking always gets further. Returns the newcomers and where to go on.
 */
export async function loadUnseenRelatives(
  fetchPage: (offset: number) => Promise<{ total: number; people: readonly TreeRecord[] }>,
  offset: number,
  isLoaded: (id: string) => boolean,
): Promise<{ people: TreeRecord[]; offset: number; total: number }> {
  let next = offset
  for (;;) {
    const page = await fetchPage(next)
    next += page.people.length
    const people = page.people.filter((person) => !isLoaded(person.id))
    if (people.length > 0 || page.people.length === 0 || next >= page.total) return { people, offset: next, total: page.total }
  }
}

/** A person's relatives of one kind for a list: the names that are loaded, and how many are not. */
export function namedRelatives(record: TreeRecord, relation: Relation, records: ReadonlyMap<string, TreeRecord>): { named: { id: string; label: string; debated: boolean; adopted?: boolean }[]; unnamed: number } {
  const ids = relativesOf(record, relation)
  const named = ids.flatMap((id) => {
    const found = records.get(id)
    if (!found) return []
    const adopted = relation === 'parents'
      ? Boolean(record.adoptedParents?.includes(id))
      : relation === 'children'
        ? Boolean(found.adoptedParents?.includes(record.id))
        : false
    return [{ id, label: found.label, debated: Boolean(record.disputed?.includes(id) || found.disputed?.includes(record.id)), ...(adopted ? { adopted: true } : {}) }]
  })
  return { named, unnamed: ids.length - named.length }
}

/**
 * The lineage branch of one person within the loaded records: the person, all their loaded
 * ancestors and descendants, their partners, and any co-parents of children in the branch.
 */
export function branchIds(records: ReadonlyMap<string, TreeRecord>, focusId: string): ReadonlySet<string> {
  if (!records.has(focusId)) return new Set()
  const branch = new Set<string>([focusId])
  // Walk upward (ancestors) and downward (descendants) independently, cycle-safe.
  const walk = (direction: 'parents' | 'children') => {
    const stack = [focusId]
    const visited = new Set<string>([focusId])
    while (stack.length > 0) {
      const id = stack.pop()!
      const record = records.get(id)
      if (!record) continue
      for (const relative of record[direction]) {
        if (!records.has(relative) || visited.has(relative)) continue
        visited.add(relative)
        branch.add(relative)
        stack.push(relative)
      }
      // Also check reverse links in case a loaded record lists `id` without symmetric back-pointer.
      const reverse = direction === 'parents' ? 'children' : 'parents'
      for (const candidate of records.values()) {
        if (visited.has(candidate.id)) continue
        if (candidate[reverse].includes(id)) {
          visited.add(candidate.id)
          branch.add(candidate.id)
          stack.push(candidate.id)
        }
      }
    }
  }
  walk('parents')
  walk('children')
  // Include direct partners of the focused person, plus co-parents of children inside the branch.
  const focus = records.get(focusId)!
  for (const partner of focus.partners) if (records.has(partner)) branch.add(partner)
  for (const candidate of records.values()) {
    if (candidate.partners.includes(focusId)) branch.add(candidate.id)
  }
  for (const id of [...branch]) {
    const record = records.get(id)
    if (!record) continue
    if (id !== focusId && record.parents.some((parent) => branch.has(parent))) {
      for (const parent of record.parents) if (records.has(parent)) branch.add(parent)
    }
  }
  return branch
}

// ---- Dates, said as Wikidata gives them ---------------------------------------------------------

// Wikidata's precision: 6 millennium, 7 century, 8 decade, 9 year, 10 month, 11 day.
const isCoarse = (date: LineageDate) => (date.precision ?? 9) < 9

export function dateBounds(date: LineageDate): { min: number; max: number } {
  const precision = date.precision ?? 9
  const { year } = date
  if (precision >= 9) return { min: year, max: year }
  if (precision === 8) {
    if (year > 0) {
      const start = Math.floor(year / 10) * 10
      return { min: start, max: start + 9 }
    }
    const bce = 1 - year
    const decade = Math.floor(bce / 10) * 10
    return { min: 1 - (decade + 9), max: Math.min(0, 1 - decade) }
  }
  if (precision === 7) {
    if (year > 0) {
      const century = Math.ceil(year / 100)
      return { min: (century - 1) * 100 + 1, max: century * 100 }
    }
    const century = Math.ceil((1 - year) / 100)
    return { min: 1 - century * 100, max: -((century - 1) * 100) || 0 }
  }
  if (precision === 6) {
    if (year > 0) {
      const millennium = Math.ceil(year / 1000)
      return { min: (millennium - 1) * 1000 + 1, max: millennium * 1000 }
    }
    const millennium = Math.ceil((1 - year) / 1000)
    return { min: 1 - millennium * 1000, max: -((millennium - 1) * 1000) || 0 }
  }
  return { min: year, max: year }
}

export function isImpossibleLife(born: LineageDate | undefined, died: LineageDate | undefined): boolean {
  if (!born || !died) return false
  return dateBounds(died).max < dateBounds(born).min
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

function coarseBeforeDeathText(born: LineageDate, formatYear: (year: number) => string): string {
  const formatted = formatYear(born.year)
  const eraMatch = formatted.match(/\s+(BCE|CE)$/u)
  const era = eraMatch ? ` ${eraMatch[1]}` : ''
  if (born.precision === 7) {
    const century = born.year > 0 ? Math.ceil(born.year / 100) : Math.ceil((1 - born.year) / 100)
    return `${ordinal(century)} c.${era}`
  }
  const bounds = dateBounds(born)
  return `about ${formatYear(bounds.min)}`
}

/**
 * A life in words: "851 CE to 933 CE", "about 800 CE" for a coarse date or one year given twice,
 * "born 1136 CE", "died 1174 CE". Returns null with nothing recorded, and null only when even
 * precision intervals contradict each other.
 */
export function lifeText(born: LineageDate | undefined, died: LineageDate | undefined, formatYear: (year: number) => string): string | null {
  if (isImpossibleLife(born, died)) return null
  const say = (date: LineageDate) => `${isCoarse(date) ? 'about ' : ''}${formatYear(date.year)}`
  if (born && died) {
    if (born.year === died.year) return `${isCoarse(born) || isCoarse(died) ? 'about ' : ''}${formatYear(born.year)}`
    if (died.year < born.year) return `${coarseBeforeDeathText(born, formatYear)} to ${say(died)}`
    return `${say(born)} to ${say(died)}`
  }
  if (born) return `born ${say(born)}`
  if (died) return `died ${say(died)}`
  return null
}

/** Compact reign span for cards and action buttons ("530–522 BCE", "from 423 BCE", "until 338 BCE"). */
export function reignText(reign: { start?: LineageDate; end?: LineageDate } | undefined, formatYear: (year: number) => string): string | null {
  if (!reign || (!reign.start && !reign.end)) return null
  if (reign.start && reign.end) {
    if (reign.start.year === reign.end.year) return formatYear(reign.start.year)
    const start = formatYear(reign.start.year)
    const end = formatYear(reign.end.year)
    const startSpace = start.lastIndexOf(' ')
    const endSpace = end.lastIndexOf(' ')
    if (startSpace > 0 && endSpace > 0 && start.slice(startSpace) === end.slice(endSpace)) {
      return `${start.slice(0, startSpace)}–${end}`
    }
    return `${start}–${end}`
  }
  if (reign.start) return `from ${formatYear(reign.start.year)}`
  return `until ${formatYear(reign.end!.year)}`
}
