// ELK Sugiyama layered layout core for Minnex Study's Living Lineage Atlas.
// Runs identically in Node (unit tests) and inside a browser Web Worker via elkjs's bundled build.
// Supports three presets ('chronological', 'compact', 'dynasty') with crossing minimization
// (LAYER_SWEEP), orthogonal edge routing (routePoints), inline couple units, horizontal sibling
// rails, editorial era swimlanes, and an undated shelf.

import ELK, {
  type ELK as ElkInstance,
  type ElkExtendedEdge,
  type ElkNode,
  type ElkPort,
} from 'elkjs/lib/elk.bundled.js'

import {
  FAMILY_CARD_HEIGHT,
  FAMILY_CARD_WIDTH,
  ROW_GAP,
  YEARS_PER_GENERATION,
  anchorYear,
  computeGenerations,
  endYearOf,
} from './lineage.ts'
import { appendAll, maxBy, maxNumber, minBy, minNumber } from './array-safe.ts'
import type { FamilyEdge, FamilyPerson, PlacedPerson } from './lineage'
import {
  UNION_SIZE,
  extractGraphTopology,
  finalizePlacedGraph,
  joinIds,
  pairKey,
  type GraphTopology,
  type PlacedGraph,
  type RoutePoint,
  type TreeRecord,
} from './lineage-graph.ts'

export type LayoutPreset = 'chronological' | 'compact' | 'dynasty'

export interface ElkLayoutOptions {
  preset?: LayoutPreset
  expandedRails?: ReadonlySet<string>
}

interface PresetConfig {
  nodeNode: number
  layerGap: number
  edgeNodeGap: number
  edgeEdgeGap: number
  coupleGap: number
  laneGapX: number
  laneGapY: number
  housePadding: number
  maxLaneWidth: number
}

const PRESET_CONFIGS: Readonly<Record<LayoutPreset, PresetConfig>> = {
  chronological: {
    nodeNode: 28,
    layerGap: ROW_GAP,
    edgeNodeGap: 20,
    edgeEdgeGap: 12,
    coupleGap: 32,
    laneGapX: 56,
    laneGapY: 64,
    housePadding: 22,
    maxLaneWidth: 1680,
  },
  compact: {
    nodeNode: 16,
    layerGap: 52,
    edgeNodeGap: 14,
    edgeEdgeGap: 8,
    coupleGap: 24,
    laneGapX: 32,
    laneGapY: 42,
    housePadding: 16,
    maxLaneWidth: 1320,
  },
  dynasty: {
    nodeNode: 26,
    layerGap: 72,
    edgeNodeGap: 18,
    edgeEdgeGap: 12,
    coupleGap: 30,
    laneGapX: 56,
    laneGapY: 64,
    housePadding: 24,
    maxLaneWidth: 1800,
  },
}

let sharedElk: ElkInstance | null = null

function getElk(): ElkInstance {
  if (!sharedElk) sharedElk = new ELK()
  return sharedElk
}

interface CoupleUnit {
  id: string
  members: readonly string[]
  row: number
  width: number
  height: number
  inlineUnions: readonly { unionId: string; coupleKey: string; leftIndex: number }[]
  sortYear: number
  isSynthetic: boolean
}

interface SubgraphModel {
  units: readonly CoupleUnit[]
  unitByMember: ReadonlyMap<string, { unit: CoupleUnit; index: number }>
  inlineUnionByKey: ReadonlyMap<string, { unit: CoupleUnit; unionId: string; leftIndex: number }>
  elkChildren: ElkNode[]
  elkEdges: ElkExtendedEdge[]
  realEdgeLinkIds: ReadonlySet<string>
  inlineUnionLinks: ReadonlyMap<string, { unionId: string; unitId: string; portOffsetX: number }>
}

function personSortYear(person: FamilyPerson | undefined): number {
  if (!person) return Number.MAX_SAFE_INTEGER
  return person.born ?? person.reignStart ?? person.died ?? Number.MAX_SAFE_INTEGER
}

function pushPointDedup(points: RoutePoint[], x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  const rx = Math.round(x * 10) / 10
  const ry = Math.round(y * 10) / 10
  const prev = points[points.length - 1]
  if (prev && Math.abs(prev.x - rx) < 0.5 && Math.abs(prev.y - ry) < 0.5) return
  points.push({ x: rx, y: ry })
}

function extractHorizontalChannel(points: readonly RoutePoint[]): number | undefined {
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!
    const b = points[i + 1]!
    if (Math.abs(a.y - b.y) < 1 && Math.abs(a.x - b.x) > 1) return a.y
  }
  return undefined
}

function memberOffsetX(index: number, coupleGap: number): number {
  return index * (FAMILY_CARD_WIDTH + coupleGap)
}

function buildSubgraphModel(
  people: readonly FamilyPerson[],
  rows: ReadonlyMap<string, number>,
  topology: GraphTopology,
  cfg: PresetConfig,
  idPrefix: string,
): SubgraphModel {
  const memberSet = new Set(people.map((person) => person.id))
  const byId = new Map(people.map((person) => [person.id, person]))

  // Build same-row couple adjacency for inline grouping (prioritizing couples with shared children).
  const sameRowMates = new Map<string, { other: string; key: string; weight: number }[]>()
  for (const key of [...topology.wantedUnions].sort()) {
    const couple = topology.couples.get(key)
    if (!couple) continue
    const [a, b] = couple
    if (!memberSet.has(a) || !memberSet.has(b)) continue
    if (rows.get(a) !== rows.get(b)) continue
    const sharedKids = topology.unionChildren.get(key)?.length ?? 0
    const recordedBonus = topology.partnerPairs.has(key) ? 1 : 0
    const weight = sharedKids * 10 + recordedBonus
    sameRowMates.set(a, [...(sameRowMates.get(a) ?? []), { other: b, key, weight }])
    sameRowMates.set(b, [...(sameRowMates.get(b) ?? []), { other: a, key, weight }])
  }
  for (const list of sameRowMates.values()) {
    list.sort((left, right) => right.weight - left.weight || left.other.localeCompare(right.other))
  }

  const assigned = new Set<string>()
  const units: CoupleUnit[] = []
  const unitByMember = new Map<string, { unit: CoupleUnit; index: number }>()
  const inlineUnionByKey = new Map<string, { unit: CoupleUnit; unionId: string; leftIndex: number }>()

  const commitUnit = (members: readonly string[]) => {
    for (const id of members) assigned.add(id)
    const row = rows.get(members[0]!) ?? 0
    const width = members.length * FAMILY_CARD_WIDTH + (members.length - 1) * cfg.coupleGap
    const inlineUnions: { unionId: string; coupleKey: string; leftIndex: number }[] = []
    for (let i = 0; i < members.length - 1; i += 1) {
      const key = pairKey(members[i]!, members[i + 1]!)
      if (topology.wantedUnions.has(key)) {
        const [one, other] = [members[i]!, members[i + 1]!].sort()
        inlineUnions.push({ unionId: joinIds('union', one, other), coupleKey: key, leftIndex: i })
      }
    }
    const isSynthetic = members.every((id) => topology.syntheticRailIds.has(id))
    const sortYear = minBy(members, (id) => personSortYear(byId.get(id)))
    const unit: CoupleUnit = {
      id: `${idPrefix}u:${members.map((id) => encodeURIComponent(id)).join('+')}`,
      members,
      row,
      width,
      height: FAMILY_CARD_HEIGHT,
      inlineUnions,
      sortYear,
      isSynthetic,
    }
    units.push(unit)
    members.forEach((id, index) => unitByMember.set(id, { unit, index }))
    for (const iu of inlineUnions) {
      inlineUnionByKey.set(iu.coupleKey, { unit, unionId: iu.unionId, leftIndex: iu.leftIndex })
    }
  }

  // Pass 1: 3-person spouse chains [leftMate, hub, rightMate] when hub has >= 2 unshared mates on
  // the same row so BOTH marriages get crisp inline marriage rings.
  const hubs = [...sameRowMates.entries()]
    .filter(([, mates]) => mates.length >= 2)
    .sort((left, right) => right[1].length - left[1].length || left[0].localeCompare(right[0]))
  for (const [hub, mates] of hubs) {
    if (assigned.has(hub)) continue
    const leafMates = mates
      .map((entry) => entry.other)
      .filter((other) => !assigned.has(other) && (sameRowMates.get(other)?.length ?? 0) === 1)
    if (leafMates.length >= 2) {
      const [first, second] = leafMates.slice(0, 2).sort((a, b) => personSortYear(byId.get(a)) - personSortYear(byId.get(b)) || a.localeCompare(b))
      commitUnit([first!, hub, second!])
    }
  }

  // Pass 2: Pair remaining same-row spouses into 2-card inline Couple Units.
  const pairCandidates: { a: string; b: string; weight: number }[] = []
  for (const key of [...topology.wantedUnions].sort()) {
    const couple = topology.couples.get(key)
    if (!couple) continue
    const [a, b] = couple
    if (!memberSet.has(a) || !memberSet.has(b) || assigned.has(a) || assigned.has(b)) continue
    if (rows.get(a) !== rows.get(b)) continue
    const sharedKids = topology.unionChildren.get(key)?.length ?? 0
    pairCandidates.push({ a, b, weight: sharedKids * 10 + (topology.partnerPairs.has(key) ? 1 : 0) })
  }
  pairCandidates.sort((left, right) => right.weight - left.weight || left.a.localeCompare(right.a) || left.b.localeCompare(right.b))
  for (const { a, b } of pairCandidates) {
    if (assigned.has(a) || assigned.has(b)) continue
    const [left, right] = personSortYear(byId.get(a)) <= personSortYear(byId.get(b)) ? [a, b] : [b, a]
    commitUnit([left, right])
  }

  // Pass 3: Remaining people (and synthetic rail placeholders) become 1-card units.
  const remaining = [...people]
    .filter((person) => !assigned.has(person.id))
    .sort((left, right) => (rows.get(left.id) ?? 0) - (rows.get(right.id) ?? 0) || personSortYear(left) - personSortYear(right) || left.id.localeCompare(right.id))
  for (const person of remaining) commitUnit([person.id])

  // Deterministic chronological unit order so ELK model order naturally reads left-to-right and puts
  // synthetic rail placeholders on the right end of their sibling row.
  units.sort((left, right) =>
    left.row - right.row ||
    (left.isSynthetic ? 1 : 0) - (right.isSynthetic ? 1 : 0) ||
    left.sortYear - right.sortYear ||
    left.id.localeCompare(right.id),
  )

  const usedPorts = new Map<string, Map<string, ElkPort>>()
  const ensurePort = (unitId: string, portId: string, x: number, y: number) => {
    let map = usedPorts.get(unitId)
    if (!map) {
      map = new Map()
      usedPorts.set(unitId, map)
    }
    if (!map.has(portId)) map.set(portId, { id: portId, x, y, width: 1, height: 1 })
  }

  const elkEdges: ElkExtendedEdge[] = []
  const realEdgeLinkIds = new Set<string>()
  const inlineUnionLinks = new Map<string, { unionId: string; unitId: string; portOffsetX: number }>()
  const addedEdgeIds = new Set<string>()

  const addUnitEdge = (
    edgeId: string,
    sourceUnit: CoupleUnit,
    sourcePortId: string,
    sourcePortX: number,
    targetMemberId: string,
    isRealLink: boolean,
  ) => {
    const targetInfo = unitByMember.get(targetMemberId)
    if (!targetInfo) return
    if (sourceUnit.id === targetInfo.unit.id) return
    // Guard strictly downward across partitions so ELK never inverts a partition constraint.
    if (targetInfo.unit.row <= sourceUnit.row) return
    if (addedEdgeIds.has(edgeId)) return
    addedEdgeIds.add(edgeId)
    const targetPortId = `${targetInfo.unit.id}|top|${encodeURIComponent(targetMemberId)}`
    const targetPortX = memberOffsetX(targetInfo.index, cfg.coupleGap) + FAMILY_CARD_WIDTH / 2
    ensurePort(sourceUnit.id, sourcePortId, sourcePortX, FAMILY_CARD_HEIGHT)
    ensurePort(targetInfo.unit.id, targetPortId, targetPortX, 0)
    elkEdges.push({ id: edgeId, sources: [sourcePortId], targets: [targetPortId] })
    if (isRealLink) realEdgeLinkIds.add(edgeId)
  }

  // 1. Couple union -> child edges.
  for (const key of [...topology.wantedUnions].sort()) {
    const couple = topology.couples.get(key)
    if (!couple) continue
    const [one, other] = [...couple].sort()
    const unionId = joinIds('union', one, other)
    const inlineInfo = inlineUnionByKey.get(key)
    for (const child of topology.unionChildren.get(key) ?? []) {
      if (!memberSet.has(child)) continue
      const linkId = joinIds('d', unionId, child)
      if (inlineInfo) {
        const portX = memberOffsetX(inlineInfo.leftIndex, cfg.coupleGap) + FAMILY_CARD_WIDTH + cfg.coupleGap / 2
        const portId = `${inlineInfo.unit.id}|bot|${encodeURIComponent(unionId)}`
        addUnitEdge(linkId, inlineInfo.unit, portId, portX, child, true)
        inlineUnionLinks.set(linkId, { unionId, unitId: inlineInfo.unit.id, portOffsetX: portX })
      } else {
        // Non-inline union: add guide edges from each parent in this subgraph so ELK aligns child below both.
        for (const parent of [one, other]) {
          const parentInfo = unitByMember.get(parent)
          if (!parentInfo) continue
          const portX = memberOffsetX(parentInfo.index, cfg.coupleGap) + FAMILY_CARD_WIDTH / 2
          const portId = `${parentInfo.unit.id}|bot|${encodeURIComponent(parent)}`
          addUnitEdge(`__guide__|${linkId}|${encodeURIComponent(parent)}`, parentInfo.unit, portId, portX, child, false)
        }
      }
    }
  }

  // 2. Single-parent -> child edges.
  for (const { parent, child } of topology.singleParentLinks) {
    if (!memberSet.has(parent) || !memberSet.has(child)) continue
    const parentInfo = unitByMember.get(parent)
    if (!parentInfo) continue
    const portX = memberOffsetX(parentInfo.index, cfg.coupleGap) + FAMILY_CARD_WIDTH / 2
    const portId = `${parentInfo.unit.id}|bot|${encodeURIComponent(parent)}`
    addUnitEdge(joinIds('d', parent, child), parentInfo.unit, portId, portX, child, true)
  }

  // 3. Synthetic rail placeholder edges so each collapsed sibling rail reserves collision-free space.
  for (const planned of topology.plannedRails) {
    if (!memberSet.has(planned.syntheticNodeId)) continue
    if (planned.coupleKey) {
      const inlineInfo = inlineUnionByKey.get(planned.coupleKey)
      if (inlineInfo) {
        const portX = memberOffsetX(inlineInfo.leftIndex, cfg.coupleGap) + FAMILY_CARD_WIDTH + cfg.coupleGap / 2
        const portId = `${inlineInfo.unit.id}|bot|${encodeURIComponent(inlineInfo.unionId)}`
        addUnitEdge(`__rail_edge__|${planned.id}`, inlineInfo.unit, portId, portX, planned.syntheticNodeId, false)
      } else {
        const couple = topology.couples.get(planned.coupleKey)
        for (const parent of couple ?? []) {
          const parentInfo = unitByMember.get(parent)
          if (!parentInfo) continue
          const portX = memberOffsetX(parentInfo.index, cfg.coupleGap) + FAMILY_CARD_WIDTH / 2
          const portId = `${parentInfo.unit.id}|bot|${encodeURIComponent(parent)}`
          addUnitEdge(`__rail_edge__|${planned.id}|${encodeURIComponent(parent)}`, parentInfo.unit, portId, portX, planned.syntheticNodeId, false)
        }
      }
    } else if (planned.singleParentId) {
      const parentInfo = unitByMember.get(planned.singleParentId)
      if (parentInfo) {
        const portX = memberOffsetX(parentInfo.index, cfg.coupleGap) + FAMILY_CARD_WIDTH / 2
        const portId = `${parentInfo.unit.id}|bot|${encodeURIComponent(planned.singleParentId)}`
        addUnitEdge(`__rail_edge__|${planned.id}`, parentInfo.unit, portId, portX, planned.syntheticNodeId, false)
      }
    }
  }

  const elkChildren: ElkNode[] = units.map((unit) => {
    const ports = [...(usedPorts.get(unit.id)?.values() ?? [])]
    return {
      id: unit.id,
      width: unit.width,
      height: unit.height,
      layoutOptions: {
        'elk.partitioning.partition': String(unit.row),
        ...(ports.length > 0 ? { 'elk.portConstraints': 'FIXED_POS' } : {}),
      },
      ...(ports.length > 0 ? { ports } : {}),
    }
  })

  return {
    units,
    unitByMember,
    inlineUnionByKey,
    elkChildren,
    elkEdges,
    realEdgeLinkIds,
    inlineUnionLinks,
  }
}

function splitComponents(people: readonly FamilyPerson[], edges: readonly FamilyEdge[]): FamilyPerson[][] {
  const byId = new Map(people.map((person) => [person.id, person]))
  const adj = new Map<string, string[]>(people.map((person) => [person.id, []]))
  for (const edge of edges) {
    if (!byId.has(edge.subject) || !byId.has(edge.object)) continue
    adj.get(edge.subject)!.push(edge.object)
    adj.get(edge.object)!.push(edge.subject)
  }
  const seen = new Set<string>()
  const groups: FamilyPerson[][] = []
  for (const person of people) {
    if (seen.has(person.id)) continue
    seen.add(person.id)
    const stack = [person.id]
    const component: FamilyPerson[] = []
    while (stack.length > 0) {
      const id = stack.pop()!
      component.push(byId.get(id)!)
      for (const other of adj.get(id) ?? []) {
        if (!seen.has(other)) {
          seen.add(other)
          stack.push(other)
        }
      }
    }
    groups.push(component)
  }
  return groups
}

function componentTimeRange(
  people: readonly FamilyPerson[],
  rows: ReadonlyMap<string, number>,
  syntheticRailIds: ReadonlySet<string>,
): { start: number | null; end: number | null } {
  const realPeople = people.filter((person) => !syntheticRailIds.has(person.id))
  const anchors = realPeople
    .map((person) => ({ person, year: anchorYear(person) }))
    .filter((entry): entry is { person: FamilyPerson; year: number } => entry.year !== null)
  if (anchors.length === 0) return { start: null, end: null }
  const ends = realPeople.map((person) => endYearOf(person)).filter((year): year is number => year !== null)
  const heightRows = maxBy(realPeople, (person) => (rows.get(person.id) ?? 0) + 1, 1)
  const start = minBy(anchors, ({ person, year }) => year - (rows.get(person.id) ?? 0) * YEARS_PER_GENERATION)
  const end = maxNumber(
    ends.length > 0 ? ends : [start],
    start + Math.max(0, heightRows - 1) * YEARS_PER_GENERATION + YEARS_PER_GENERATION,
  )
  return { start, end }
}

interface LaidOutComponent {
  people: readonly PlacedPerson[]
  routes: ReadonlyMap<string, readonly RoutePoint[]>
  width: number
  height: number
  start: number | null
  end: number | null
  tieKey: string
  realCount: number
}

async function layoutComponentWithElk(
  component: readonly FamilyPerson[],
  topology: GraphTopology,
  cfg: PresetConfig,
  index: number,
): Promise<LaidOutComponent> {
  const memberSet = new Set(component.map((person) => person.id))
  const componentEdges = topology.layoutEdges.filter((edge) => memberSet.has(edge.subject) && memberSet.has(edge.object))
  const rows = computeGenerations(component, componentEdges)
  const { start, end } = componentTimeRange(component, rows, topology.syntheticRailIds)
  const realIds = component.filter((person) => !topology.syntheticRailIds.has(person.id)).map((person) => person.id).sort()
  const tieKey = realIds[0] ?? component[0]?.id ?? ''

  // Fast path for a single standalone card (no ELK invocation needed).
  if (component.length === 1) {
    const only = component[0]!
    return {
      people: [{ ...only, x: 0, y: 0 }],
      routes: new Map(),
      width: FAMILY_CARD_WIDTH,
      height: FAMILY_CARD_HEIGHT,
      start,
      end,
      tieKey,
      realCount: realIds.length,
    }
  }

  const model = buildSubgraphModel(component, rows, topology, cfg, `c${index}|`)
  const graph: ElkNode = {
    id: `root_c${index}`,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.partitioning.activate': 'true',
      'elk.spacing.nodeNode': String(cfg.nodeNode),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(cfg.layerGap),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(cfg.edgeNodeGap),
      'elk.layered.spacing.edgeEdgeBetweenLayers': String(cfg.edgeEdgeGap),
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
    },
    children: model.elkChildren,
    edges: model.elkEdges,
  }

  const result = await getElk().layout(graph)
  const unitPos = new Map<string, { x: number; y: number }>()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const child of result.children ?? []) {
    const x = child.x ?? 0
    const y = child.y ?? 0
    const w = child.width ?? FAMILY_CARD_WIDTH
    const h = child.height ?? FAMILY_CARD_HEIGHT
    unitPos.set(child.id, { x, y })
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + w)
    maxY = Math.max(maxY, y + h)
  }
  if (!Number.isFinite(minX)) {
    minX = 0
    minY = 0
    maxX = FAMILY_CARD_WIDTH
    maxY = FAMILY_CARD_HEIGHT
  }

  const byId = new Map(component.map((person) => [person.id, person]))
  const placedPeople: PlacedPerson[] = []
  for (const unit of model.units) {
    const pos = unitPos.get(unit.id) ?? { x: minX, y: minY }
    unit.members.forEach((memberId, memberIndex) => {
      const person = byId.get(memberId)!
      placedPeople.push({
        ...person,
        x: Math.round((pos.x - minX + memberOffsetX(memberIndex, cfg.coupleGap)) * 10) / 10,
        y: Math.round((pos.y - minY) * 10) / 10,
      })
    })
  }

  const routes = new Map<string, RoutePoint[]>()
  for (const edge of result.edges ?? []) {
    if (!model.realEdgeLinkIds.has(edge.id) || !edge.sections || edge.sections.length === 0) continue
    const points: RoutePoint[] = []
    const inlineMeta = model.inlineUnionLinks.get(edge.id)
    if (inlineMeta) {
      const pos = unitPos.get(inlineMeta.unitId)
      if (pos) {
        const ringCenterX = pos.x - minX + inlineMeta.portOffsetX
        const ringBottomY = pos.y - minY + FAMILY_CARD_HEIGHT / 2 + UNION_SIZE / 2
        pushPointDedup(points, ringCenterX, ringBottomY)
      }
    }
    for (const section of edge.sections) {
      pushPointDedup(points, section.startPoint.x - minX, section.startPoint.y - minY)
      for (const bp of section.bendPoints ?? []) {
        pushPointDedup(points, bp.x - minX, bp.y - minY)
      }
      pushPointDedup(points, section.endPoint.x - minX, section.endPoint.y - minY)
    }
    if (points.length >= 2) routes.set(edge.id, points)
  }

  return {
    people: placedPeople,
    routes,
    width: Math.max(FAMILY_CARD_WIDTH, Math.round((maxX - minX) * 10) / 10),
    height: Math.max(FAMILY_CARD_HEIGHT, Math.round((maxY - minY) * 10) / 10),
    start,
    end,
    tieKey,
    realCount: realIds.length,
  }
}

interface PlacedBox {
  x0: number
  x1: number
  y0: number
  y1: number
  start: number
  end: number
}

function packComponentsByEra(
  laidOut: readonly LaidOutComponent[],
  cfg: PresetConfig,
): {
  placed: Map<string, PlacedPerson>
  routePointsByLinkId: Map<string, RoutePoint[]>
  undatedY?: number
  width: number
  height: number
} {
  const dated = laidOut
    .filter((comp): comp is LaidOutComponent & { start: number; end: number } => comp.start !== null && comp.end !== null)
    .sort((left, right) => left.start - right.start || right.realCount - left.realCount || left.tieKey.localeCompare(right.tieKey))
  const undated = laidOut
    .filter((comp) => comp.start === null)
    .sort((left, right) => right.realCount - left.realCount || left.tieKey.localeCompare(right.tieKey))

  const widest = maxBy(laidOut, (comp) => comp.width, FAMILY_CARD_WIDTH)
  const totalPeople = laidOut.reduce((sum, comp) => sum + comp.realCount, 0)
  const targetMaxWidth = Math.max(
    widest,
    Math.min(cfg.maxLaneWidth, Math.max(4, Math.ceil(Math.sqrt(totalPeople * 1.35))) * (FAMILY_CARD_WIDTH + cfg.nodeNode)),
  )

  const placed = new Map<string, PlacedPerson>()
  const routePointsByLinkId = new Map<string, RoutePoint[]>()
  const boxes: PlacedBox[] = []

  const commit = (comp: LaidOutComponent, ox: number, oy: number) => {
    for (const person of comp.people) {
      placed.set(person.id, { ...person, x: Math.round((person.x + ox) * 10) / 10, y: Math.round((person.y + oy) * 10) / 10 })
    }
    for (const [linkId, pts] of comp.routes) {
      routePointsByLinkId.set(
        linkId,
        pts.map((pt) => ({ x: Math.round((pt.x + ox) * 10) / 10, y: Math.round((pt.y + oy) * 10) / 10 })),
      )
    }
  }

  const overlapsAny = (x0: number, y0: number, w: number, h: number) => {
    const x1 = x0 + w
    const y1 = y0 + h
    return boxes.some(
      (box) => x0 < box.x1 + cfg.laneGapX && x1 + cfg.laneGapX > box.x0 && y0 < box.y1 + cfg.laneGapY && y1 + cfg.laneGapY > box.y0,
    )
  }

  let maxDatedBottom = 0
  const rowStep = FAMILY_CARD_HEIGHT + cfg.layerGap

  for (const comp of dated) {
    let minY = 0
    let alignedY: number | null = null
    for (const box of boxes) {
      if (comp.start > box.end) {
        minY = Math.max(minY, box.y1 + cfg.laneGapY)
      } else {
        const candidate = box.y0 + Math.floor(Math.max(0, comp.start - box.start) / (YEARS_PER_GENERATION * 2)) * rowStep
        alignedY = alignedY === null ? candidate : Math.min(alignedY, candidate)
      }
    }
    const startY = alignedY !== null ? Math.max(minY, Math.min(alignedY, maxDatedBottom)) : minY

    // Try candidate Y levels starting from startY, preferring leftmost X reusing horizontal space.
    const yLevels = new Set<number>([startY])
    for (const box of boxes) {
      if (box.y1 + cfg.laneGapY >= startY) yLevels.add(box.y1 + cfg.laneGapY)
    }
    const sortedY = [...yLevels].sort((a, b) => a - b)

    let chosenX = 0
    let chosenY = startY
    let placedOk = false

    for (const y of sortedY) {
      const xCandidates = new Set<number>([0])
      for (const box of boxes) {
        if (y < box.y1 + cfg.laneGapY && y + comp.height + cfg.laneGapY > box.y0) {
          xCandidates.add(box.x1 + cfg.laneGapX)
        }
      }
      for (const x of [...xCandidates].sort((a, b) => a - b)) {
        if (x > 0 && x + comp.width > targetMaxWidth) continue
        if (!overlapsAny(x, y, comp.width, comp.height)) {
          chosenX = x
          chosenY = y
          placedOk = true
          break
        }
      }
      if (placedOk) break
    }
    if (!placedOk) {
      chosenX = 0
      chosenY = maxDatedBottom > 0 ? maxDatedBottom + cfg.laneGapY : 0
    }

    commit(comp, chosenX, chosenY)
    boxes.push({
      x0: chosenX,
      x1: chosenX + comp.width,
      y0: chosenY,
      y1: chosenY + comp.height,
      start: comp.start,
      end: comp.end,
    })
    maxDatedBottom = Math.max(maxDatedBottom, chosenY + comp.height)
  }

  let undatedY: number | undefined
  if (undated.length > 0) {
    const shelfStartY = dated.length > 0 ? maxDatedBottom + cfg.laneGapY + 24 : 0
    if (dated.length > 0) undatedY = shelfStartY
    let shelfX = 0
    let shelfY = shelfStartY
    let shelfRowHeight = 0
    for (const comp of undated) {
      if (shelfX > 0 && shelfX + comp.width > targetMaxWidth) {
        shelfY += shelfRowHeight + cfg.laneGapY
        shelfX = 0
        shelfRowHeight = 0
      }
      commit(comp, shelfX, shelfY)
      shelfX += comp.width + cfg.laneGapX
      shelfRowHeight = Math.max(shelfRowHeight, comp.height)
    }
  }

  const allPlaced = [...placed.values()]
  const width = maxBy(allPlaced, (person) => person.x + FAMILY_CARD_WIDTH, FAMILY_CARD_WIDTH)
  const height = maxBy(allPlaced, (person) => person.y + FAMILY_CARD_HEIGHT, FAMILY_CARD_HEIGHT)

  return { placed, routePointsByLinkId, ...(undatedY !== undefined ? { undatedY } : {}), width, height }
}

async function layoutDynastyWithElk(
  records: ReadonlyMap<string, TreeRecord>,
  topology: GraphTopology,
  cfg: PresetConfig,
): Promise<{
  placed: Map<string, PlacedPerson>
  routePointsByLinkId: Map<string, RoutePoint[]>
  undatedY?: number
  width: number
  height: number
}> {
  // Split dated vs truly undated connected components first so undated components stay on the shelf.
  const components = splitComponents(topology.layoutPeople, topology.layoutEdges)
  const datedPeople: FamilyPerson[] = []
  const undatedComponents: FamilyPerson[][] = []

  for (const comp of components) {
    const memberSet = new Set(comp.map((person) => person.id))
    const compEdges = topology.layoutEdges.filter((edge) => memberSet.has(edge.subject) && memberSet.has(edge.object))
    const compRows = computeGenerations(comp, compEdges)
    const { start } = componentTimeRange(comp, compRows, topology.syntheticRailIds)
    if (start !== null) appendAll(datedPeople, comp)
    else undatedComponents.push(comp)
  }

  const placed = new Map<string, PlacedPerson>()
  const routePointsByLinkId = new Map<string, RoutePoint[]>()
  let maxDatedBottom = 0

  if (datedPeople.length > 0) {
    const datedSet = new Set(datedPeople.map((person) => person.id))
    const datedEdges = topology.layoutEdges.filter((edge) => datedSet.has(edge.subject) && datedSet.has(edge.object))
    const globalRows = computeGenerations(datedPeople, datedEdges)

    // Assign each dated person a dynasty house id, letting untagged spouses/parents/children
    // inherit their connected family's primary house so couples stay together inside their house.
    const houseOf = new Map<string, string>()
    for (const person of datedPeople) {
      if (topology.syntheticRailIds.has(person.id)) continue
      const primary = records.get(person.id)?.houses[0]?.id ?? person.houses[0]
      if (primary) houseOf.set(person.id, primary)
    }

    const adj = new Map<string, string[]>(datedPeople.map((person) => [person.id, []]))
    for (const edge of datedEdges) {
      adj.get(edge.subject)?.push(edge.object)
      adj.get(edge.object)?.push(edge.subject)
    }

    // Inherit house over partners first, then direct kin (2 passes).
    for (let pass = 0; pass < 3; pass += 1) {
      for (const person of datedPeople) {
        if (houseOf.has(person.id)) continue
        const neighborHouses = (adj.get(person.id) ?? [])
          .map((other) => houseOf.get(other))
          .filter((house): house is string => house !== undefined)
        if (neighborHouses.length > 0) houseOf.set(person.id, neighborHouses[0]!)
      }
    }

    // Assign synthetic rail placeholders to the same house as their parent/couple.
    for (const planned of topology.plannedRails) {
      if (!datedSet.has(planned.syntheticNodeId)) continue
      const sample = planned.visibleIds.find((id) => houseOf.has(id)) ?? planned.singleParentId
      const inherited = sample ? houseOf.get(sample) : undefined
      if (inherited) houseOf.set(planned.syntheticNodeId, inherited)
    }

    const byHouse = new Map<string, FamilyPerson[]>()
    for (const person of datedPeople) {
      const h = houseOf.get(person.id) ?? '__independent__'
      byHouse.set(h, [...(byHouse.get(h) ?? []), person])
    }

    // Build each house as an ELK compound subgraph with internal generation layering + inline couples.
    interface HouseSubgraph {
      houseId: string
      nodeId: string
      people: FamilyPerson[]
      model: SubgraphModel
      start: number
      end: number
      partition: number
    }

    const rawHouses: Omit<HouseSubgraph, 'partition'>[] = []
    let houseIdx = 0
    for (const houseId of [...byHouse.keys()].sort()) {
      const members = byHouse.get(houseId)!
      const memberSet = new Set(members.map((person) => person.id))
      const internalEdges = datedEdges.filter((edge) => memberSet.has(edge.subject) && memberSet.has(edge.object))
      // Normalize generation rows locally inside each house while respecting global generation order.
      const localRows = computeGenerations(members, internalEdges)
      const combinedRows = new Map<string, number>()
      for (const person of members) {
        combinedRows.set(person.id, Math.max(localRows.get(person.id) ?? 0, globalRows.get(person.id) ?? 0))
      }
      const minR = minNumber(combinedRows.values())
      for (const [id, r] of combinedRows) combinedRows.set(id, r - minR)

      const range = componentTimeRange(members, combinedRows, topology.syntheticRailIds)
      const model = buildSubgraphModel(members, combinedRows, topology, cfg, `h${houseIdx}|`)
      rawHouses.push({
        houseId,
        nodeId: `house:${houseIdx}:${encodeURIComponent(houseId)}`,
        people: members,
        model,
        start: range.start ?? 0,
        end: range.end ?? (range.start ?? 0) + YEARS_PER_GENERATION,
      })
      houseIdx += 1
    }

    rawHouses.sort((a, b) => a.start - b.start || b.people.length - a.people.length || a.houseId.localeCompare(b.houseId))

    // Assign outer chronological partitions so strictly later dynasties sit strictly below earlier ones
    // while contemporary dynasties share a partition and pack side-by-side.
    const houses: HouseSubgraph[] = []
    for (const house of rawHouses) {
      let partition = 0
      for (const prev of houses) {
        if (house.start > prev.end) partition = Math.max(partition, prev.partition + 1)
      }
      houses.push({ ...house, partition })
    }

    const houseByPerson = new Map<string, HouseSubgraph>()
    for (const house of houses) {
      for (const person of house.people) houseByPerson.set(person.id, house)
    }

    // Add strictly downward cross-house summary edges so ELK aligns connected dynasties cleanly.
    const outerEdges: ElkExtendedEdge[] = []
    const outerPairs = new Set<string>()
    for (const edge of datedEdges) {
      if (edge.kind !== 'parent-of') continue
      const fromHouse = houseByPerson.get(edge.subject)
      const toHouse = houseByPerson.get(edge.object)
      if (!fromHouse || !toHouse || fromHouse.nodeId === toHouse.nodeId) continue
      if (toHouse.partition <= fromHouse.partition) continue
      const key = `${fromHouse.nodeId}>${toHouse.nodeId}`
      if (outerPairs.has(key)) continue
      outerPairs.add(key)
      outerEdges.push({ id: `he|${outerEdges.length}`, sources: [fromHouse.nodeId], targets: [toHouse.nodeId] })
    }

    const pad = cfg.housePadding
    const padStr = `[top=${pad},left=${pad},bottom=${pad},right=${pad}]`
    const rootGraph: ElkNode = {
      id: 'root_dynasty',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'DOWN',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.hierarchyHandling': 'SEPARATE_CHILDREN',
        'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
        'elk.partitioning.activate': 'true',
        'elk.spacing.nodeNode': String(cfg.laneGapX),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(cfg.laneGapY),
        'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      },
      children: houses.map((house) => ({
        id: house.nodeId,
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': 'DOWN',
          'elk.edgeRouting': 'ORTHOGONAL',
          'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
          'elk.partitioning.activate': 'true',
          'elk.partitioning.partition': String(house.partition),
          'elk.spacing.nodeNode': String(cfg.nodeNode),
          'elk.layered.spacing.nodeNodeBetweenLayers': String(cfg.layerGap),
          'elk.layered.spacing.edgeNodeBetweenLayers': String(cfg.edgeNodeGap),
          'elk.layered.spacing.edgeEdgeBetweenLayers': String(cfg.edgeEdgeGap),
          'elk.padding': padStr,
        },
        children: house.model.elkChildren,
        edges: house.model.elkEdges,
      })),
      edges: outerEdges,
    }

    const result = await getElk().layout(rootGraph)
    const houseByNodeId = new Map(houses.map((house) => [house.nodeId, house]))
    const personById = new Map(datedPeople.map((person) => [person.id, person]))

    let minX = Infinity
    let minY = Infinity
    const rawPlaced: { person: FamilyPerson; x: number; y: number }[] = []
    const rawRoutes: { linkId: string; points: RoutePoint[] }[] = []

    for (const houseNode of result.children ?? []) {
      const house = houseByNodeId.get(houseNode.id)
      if (!house) continue
      const hx = houseNode.x ?? 0
      const hy = houseNode.y ?? 0
      const unitPos = new Map<string, { x: number; y: number }>()
      for (const unitNode of houseNode.children ?? []) {
        const ux = hx + (unitNode.x ?? 0)
        const uy = hy + (unitNode.y ?? 0)
        unitPos.set(unitNode.id, { x: ux, y: uy })
      }
      for (const unit of house.model.units) {
        const pos = unitPos.get(unit.id) ?? { x: hx, y: hy }
        unit.members.forEach((memberId, idx) => {
          const x = pos.x + memberOffsetX(idx, cfg.coupleGap)
          const y = pos.y
          minX = Math.min(minX, x)
          minY = Math.min(minY, y)
          rawPlaced.push({ person: personById.get(memberId)!, x, y })
        })
      }
      for (const edge of houseNode.edges ?? []) {
        if (!house.model.realEdgeLinkIds.has(edge.id) || !edge.sections || edge.sections.length === 0) continue
        const points: RoutePoint[] = []
        const inlineMeta = house.model.inlineUnionLinks.get(edge.id)
        if (inlineMeta) {
          const pos = unitPos.get(inlineMeta.unitId)
          if (pos) {
            pushPointDedup(points, pos.x + inlineMeta.portOffsetX, pos.y + FAMILY_CARD_HEIGHT / 2 + UNION_SIZE / 2)
          }
        }
        for (const section of edge.sections) {
          pushPointDedup(points, hx + section.startPoint.x, hy + section.startPoint.y)
          for (const bp of section.bendPoints ?? []) {
            pushPointDedup(points, hx + bp.x, hy + bp.y)
          }
          pushPointDedup(points, hx + section.endPoint.x, hy + section.endPoint.y)
        }
        if (points.length >= 2) rawRoutes.push({ linkId: edge.id, points })
      }
    }

    if (!Number.isFinite(minX)) {
      minX = 0
      minY = 0
    }
    for (const entry of rawPlaced) {
      const x = Math.round((entry.x - minX) * 10) / 10
      const y = Math.round((entry.y - minY) * 10) / 10
      placed.set(entry.person.id, { ...entry.person, x, y })
      maxDatedBottom = Math.max(maxDatedBottom, y + FAMILY_CARD_HEIGHT)
    }
    for (const entry of rawRoutes) {
      routePointsByLinkId.set(
        entry.linkId,
        entry.points.map((pt) => ({
          x: Math.round((pt.x - minX) * 10) / 10,
          y: Math.round((pt.y - minY) * 10) / 10,
        })),
      )
    }
  }

  let undatedY: number | undefined
  if (undatedComponents.length > 0) {
    const laidOutUndated = await Promise.all(
      undatedComponents.map((comp, idx) => layoutComponentWithElk(comp, topology, cfg, 10_000 + idx)),
    )
    laidOutUndated.sort((a, b) => b.realCount - a.realCount || a.tieKey.localeCompare(b.tieKey))
    const shelfStartY = datedPeople.length > 0 ? maxDatedBottom + cfg.laneGapY + 24 : 0
    if (datedPeople.length > 0) undatedY = shelfStartY
    let shelfX = 0
    let shelfY = shelfStartY
    let shelfRowHeight = 0
    for (const comp of laidOutUndated) {
      if (shelfX > 0 && shelfX + comp.width > cfg.maxLaneWidth) {
        shelfY += shelfRowHeight + cfg.laneGapY
        shelfX = 0
        shelfRowHeight = 0
      }
      for (const person of comp.people) {
        placed.set(person.id, { ...person, x: Math.round((person.x + shelfX) * 10) / 10, y: Math.round((person.y + shelfY) * 10) / 10 })
      }
      for (const [linkId, pts] of comp.routes) {
        routePointsByLinkId.set(
          linkId,
          pts.map((pt) => ({ x: Math.round((pt.x + shelfX) * 10) / 10, y: Math.round((pt.y + shelfY) * 10) / 10 })),
        )
      }
      shelfX += comp.width + cfg.laneGapX
      shelfRowHeight = Math.max(shelfRowHeight, comp.height)
    }
  }

  const allPlaced = [...placed.values()]
  const width = maxBy(allPlaced, (person) => person.x + FAMILY_CARD_WIDTH, FAMILY_CARD_WIDTH)
  const height = maxBy(allPlaced, (person) => person.y + FAMILY_CARD_HEIGHT, FAMILY_CARD_HEIGHT)
  return { placed, routePointsByLinkId, ...(undatedY !== undefined ? { undatedY } : {}), width, height }
}

/**
 * Ensures every descent link carries an orthogonal routePoints polyline (either directly from ELK
 * sections or synthesized cleanly from the finalized source/target coordinates + channelY).
 */
function ensureDescentRoutePoints(graph: PlacedGraph): PlacedGraph {
  const personById = new Map(graph.people.map((person) => [person.record.id, person]))
  const unionById = new Map(graph.unions.map((union) => [union.id, union]))
  const links = graph.links.map((link) => {
    if (link.kind !== 'descent' || (link.routePoints && link.routePoints.length >= 2)) return link
    const target = personById.get(link.to)
    if (!target) return link
    const sourcePerson = personById.get(link.from)
    const sourceUnion = unionById.get(link.from)
    if (!sourcePerson && !sourceUnion) return link
    const sx = sourceUnion ? sourceUnion.x + UNION_SIZE / 2 : sourcePerson!.x + FAMILY_CARD_WIDTH / 2
    const sy = sourceUnion ? sourceUnion.y + UNION_SIZE : sourcePerson!.y + FAMILY_CARD_HEIGHT
    const tx = target.x + FAMILY_CARD_WIDTH / 2
    const ty = target.y
    const midY = link.channelY ?? Math.round(((sy + ty) / 2) * 10) / 10
    const pts: RoutePoint[] = []
    pushPointDedup(pts, sx, sy)
    if (Math.abs(tx - sx) >= 1) {
      pushPointDedup(pts, sx, midY)
      pushPointDedup(pts, tx, midY)
    }
    pushPointDedup(pts, tx, ty)
    return { ...link, routePoints: pts }
  })
  return { ...graph, links }
}

/**
 * Pure async ELK Sugiyama layered layout for Minnex Study's lineage graph.
 * Computes crossing-minimized coordinates, orthogonal route bend points, inline couple rings,
 * horizontal sibling rails, editorial era swimlanes, and an undated shelf.
 */
export async function layoutGraphWithElk(
  records: ReadonlyMap<string, TreeRecord>,
  options: ElkLayoutOptions = {},
): Promise<PlacedGraph> {
  if (records.size === 0) {
    return { people: [], unions: [], links: [], width: 0, height: 0, siblingRails: [], eraBands: [] }
  }
  const preset: LayoutPreset = options.preset ?? 'chronological'
  const cfg = PRESET_CONFIGS[preset]
  const topology = extractGraphTopology(records, options.expandedRails)

  let packed: {
    placed: Map<string, PlacedPerson>
    routePointsByLinkId: Map<string, RoutePoint[]>
    undatedY?: number
    width: number
    height: number
  }

  if (preset === 'dynasty') {
    packed = await layoutDynastyWithElk(records, topology, cfg)
  } else {
    const components = splitComponents(topology.layoutPeople, topology.layoutEdges)
    const laidOut = await Promise.all(
      components.map((comp, idx) => layoutComponentWithElk(comp, topology, cfg, idx)),
    )
    packed = packComponentsByEra(laidOut, cfg)
  }

  const channelYByLinkId = new Map<string, number>()
  for (const [linkId, points] of packed.routePointsByLinkId) {
    const ch = extractHorizontalChannel(points)
    if (ch !== undefined) channelYByLinkId.set(linkId, ch)
  }

  const finalized = finalizePlacedGraph(records, topology, packed.placed, {
    undatedY: packed.undatedY,
    minWidth: packed.width,
    minHeight: packed.height,
    routePointsByLinkId: packed.routePointsByLinkId,
    channelYByLinkId,
  })
  return ensureDescentRoutePoints(finalized)
}
