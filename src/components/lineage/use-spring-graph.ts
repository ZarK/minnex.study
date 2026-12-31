// React hook bridging `createLineageSpringSimulation` to React Flow nodes and live union dots.
// Runs a requestAnimationFrame loop ONLY while `!sim.settled` (0% CPU at rest), respects
// `prefers-reduced-motion` via `settleAtOnce()`, and recomputes union ring positions from live
// partner coordinates on every frame so marriage rings never get stranded in mid-air during drag.

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  createLineageSpringSimulation,
  type DragTether,
  type LineageSpringSimulation,
  type SpringLinkInput,
  type SpringLinkKind,
} from '../../domain/lineage-spring.ts'

export interface SpringPlacedPerson {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export interface SpringGraphLink {
  from: string
  to: string
  kind: SpringLinkKind
}

export interface SpringGraphUnion {
  id: string
  x: number
  y: number
  partners: readonly [string, string]
  inline?: boolean
}

export interface BloomOrigin {
  originId: string
  addedIds: readonly string[] | ReadonlySet<string>
  seq: number
}

export interface UseSpringGraphOptions {
  placedPeople: readonly SpringPlacedPerson[]
  links: readonly SpringGraphLink[]
  unions: readonly SpringGraphUnion[]
  bloomOrigin?: BloomOrigin | null
  padding?: number
  /** Explicit override for tests; defaults to live `prefers-reduced-motion` media query. */
  reducedMotion?: boolean
}

export interface SpringGraphState {
  positions: ReadonlyMap<string, { x: number; y: number }>
  unionPositions: ReadonlyMap<string, { x: number; y: number }>
  pinnedIds: ReadonlySet<string>
  pinnedCount: number
  dragTether: DragTether | null
  isAnimating: boolean
  onDragStart: (id: string, pos: { x: number; y: number }) => void
  onDrag: (id: string, pos: { x: number; y: number }) => void
  onDragStop: (id: string, pos: { x: number; y: number }, options?: { pin?: boolean }) => void
  pinNode: (id: string, pos?: { x: number; y: number }) => void
  unpinNode: (id: string) => void
  tidy: () => void
}

interface SpringSnapshot {
  positions: ReadonlyMap<string, { x: number; y: number }>
  unionPositions: ReadonlyMap<string, { x: number; y: number }>
  pinnedIds: ReadonlySet<string>
  pinnedCount: number
  dragTether: DragTether | null
  isAnimating: boolean
}

const DEFAULT_UNION_SIZE = 10
const REDUCED_MOTION_FOLLOW_TICKS = 6

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Resolve `PlacedGraph` links (which route couples and two-parent descents through `union|...`
 * nodes) into direct person-to-person spring links so dragging a parent tugs both their spouse
 * and their children smoothly.
 */
export function resolvePersonSpringLinks(
  links: readonly SpringGraphLink[],
  unions: readonly SpringGraphUnion[],
): SpringLinkInput[] {
  const unionPartners = new Map<string, readonly [string, string]>()
  const resolved: SpringLinkInput[] = []

  for (const union of unions) {
    unionPartners.set(union.id, union.partners)
    resolved.push({ a: union.partners[0], b: union.partners[1], kind: 'couple' })
  }

  for (const link of links) {
    if (link.kind === 'couple') {
      if (!unionPartners.has(link.from) && !unionPartners.has(link.to)) {
        resolved.push({ a: link.from, b: link.to, kind: 'couple' })
      }
      continue
    }
    if (link.kind === 'descent') {
      const partners = unionPartners.get(link.from)
      if (partners) {
        resolved.push({ a: partners[0], b: link.to, kind: 'descent' })
        resolved.push({ a: partners[1], b: link.to, kind: 'descent' })
      } else if (!unionPartners.has(link.to)) {
        resolved.push({ a: link.from, b: link.to, kind: 'descent' })
      }
      continue
    }
    if (!unionPartners.has(link.from) && !unionPartners.has(link.to)) {
      resolved.push({ a: link.from, b: link.to, kind: 'sibling' })
    }
  }

  return resolved
}

/**
 * Recompute every union ring's live coordinates from its two partners' live spring positions.
 * Preserves the layout engine's exact resting position (inline or hanging) when partners sit at
 * their home anchors, and tracks the live midpoint seamlessly whenever either spouse moves.
 */
export function computeLiveUnionPositions(
  unions: readonly SpringGraphUnion[],
  livePositions: ReadonlyMap<string, { x: number; y: number }>,
  homePeople: ReadonlyMap<string, SpringPlacedPerson>,
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>()
  for (const union of unions) {
    const [p1, p2] = union.partners
    const live1 = livePositions.get(p1)
    const live2 = livePositions.get(p2)
    if (!live1 || !live2) {
      out.set(union.id, { x: union.x, y: union.y })
      continue
    }
    const home1 = homePeople.get(p1)
    const home2 = homePeople.get(p2)
    if (home1 && home2) {
      const dx = ((live1.x - home1.x) + (live2.x - home2.x)) / 2
      const dy = ((live1.y - home1.y) + (live2.y - home2.y)) / 2
      out.set(union.id, { x: union.x + dx, y: union.y + dy })
      continue
    }
    const w1 = home1?.width ?? 190
    const h1 = home1?.height ?? 70
    const w2 = home2?.width ?? 190
    const h2 = home2?.height ?? 70
    out.set(union.id, {
      x: ((live1.x + w1 / 2) + (live2.x + w2 / 2)) / 2 - DEFAULT_UNION_SIZE / 2,
      y: ((live1.y + h1 / 2) + (live2.y + h2 / 2)) / 2 - DEFAULT_UNION_SIZE / 2,
    })
  }
  return out
}

function buildSnapshot(
  sim: LineageSpringSimulation,
  unions: readonly SpringGraphUnion[],
  homePeople: ReadonlyMap<string, SpringPlacedPerson>,
): SpringSnapshot {
  const positions = sim.getPositions()
  const unionPositions = computeLiveUnionPositions(unions, positions, homePeople)
  const pinnedIds = sim.pinnedIds
  return {
    positions,
    unionPositions,
    pinnedIds,
    pinnedCount: pinnedIds.size,
    dragTether: sim.dragTether,
    isAnimating: !sim.settled,
  }
}

function layoutInputSignature(
  placedPeople: readonly SpringPlacedPerson[],
  links: readonly SpringGraphLink[],
  unions: readonly SpringGraphUnion[],
  bloomOrigin: BloomOrigin | null,
): string {
  const parts: string[] = [
    `p:${placedPeople.length}`,
    `l:${links.length}`,
    `u:${unions.length}`,
    `b:${bloomOrigin ? bloomOrigin.seq : -1}`,
  ]
  for (const person of placedPeople) {
    parts.push(`${person.id}@${person.x},${person.y},${person.width},${person.height}`)
  }
  for (const link of links) {
    parts.push(`${link.from}>${link.to}:${link.kind}`)
  }
  for (const union of unions) {
    parts.push(`${union.id}@${union.x},${union.y}:${union.partners[0]},${union.partners[1]}`)
  }
  return parts.join('|')
}

export function useSpringGraph({
  placedPeople,
  links,
  unions,
  bloomOrigin = null,
  padding,
  reducedMotion,
}: UseSpringGraphOptions): SpringGraphState {
  const simRef = useRef<LineageSpringSimulation | null>(null)
  if (!simRef.current) {
    simRef.current = createLineageSpringSimulation({
      nodes: placedPeople,
      links: resolvePersonSpringLinks(links, unions),
      padding,
    })
  }

  const unionsRef = useRef(unions)
  unionsRef.current = unions

  const homePeopleRef = useRef<Map<string, SpringPlacedPerson>>(
    new Map(placedPeople.map((person) => [person.id, person])),
  )
  homePeopleRef.current = new Map(placedPeople.map((person) => [person.id, person]))

  const reducedRef = useRef(reducedMotion)
  reducedRef.current = reducedMotion

  const isReducedMotion = useCallback(
    () => (reducedRef.current !== undefined ? reducedRef.current : detectReducedMotion()),
    [],
  )

  const [snapshot, setSnapshot] = useState<SpringSnapshot>(() =>
    buildSnapshot(simRef.current!, unions, homePeopleRef.current),
  )

  const rafRef = useRef<number>(0)
  const mountedRef = useRef(true)
  const consumedBloomSeqRef = useRef<number>(-1)
  const lastSignatureRef = useRef<string>(layoutInputSignature(placedPeople, links, unions, bloomOrigin))

  const stopLoop = useCallback(() => {
    if (rafRef.current !== 0 && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current)
    }
    rafRef.current = 0
  }, [])

  const flushSnapshot = useCallback(() => {
    if (!mountedRef.current || !simRef.current) return
    setSnapshot(buildSnapshot(simRef.current, unionsRef.current, homePeopleRef.current))
  }, [])

  const ensureRunning = useCallback(() => {
    const sim = simRef.current
    if (!sim) return
    if (isReducedMotion()) {
      stopLoop()
      sim.settleAtOnce()
      flushSnapshot()
      return
    }
    if (sim.settled) {
      stopLoop()
      flushSnapshot()
      return
    }
    if (rafRef.current !== 0) return
    if (typeof requestAnimationFrame !== 'function') {
      sim.settleAtOnce()
      flushSnapshot()
      return
    }
    const step = () => {
      rafRef.current = 0
      if (!mountedRef.current || !simRef.current) return
      simRef.current.tick()
      flushSnapshot()
      if (!simRef.current.settled) {
        rafRef.current = requestAnimationFrame(step)
      }
    }
    rafRef.current = requestAnimationFrame(step)
  }, [flushSnapshot, isReducedMotion, stopLoop])

  useEffect(() => {
    mountedRef.current = true
    if (simRef.current && !simRef.current.settled) {
      ensureRunning()
    }
    return () => {
      mountedRef.current = false
      stopLoop()
    }
  }, [ensureRunning, stopLoop])

  // Synchronize layout targets, links, and optional expansion bloom into the physics simulation.
  const signature = layoutInputSignature(placedPeople, links, unions, bloomOrigin)
  useEffect(() => {
    if (signature === lastSignatureRef.current) return
    lastSignatureRef.current = signature

    const sim = simRef.current!
    const springLinks = resolvePersonSpringLinks(links, unions)

    let bloomFrom: { originId: string; addedIds: ReadonlySet<string> } | null = null
    if (bloomOrigin && bloomOrigin.seq !== consumedBloomSeqRef.current) {
      const addedSet = bloomOrigin.addedIds instanceof Set
        ? bloomOrigin.addedIds
        : new Set(bloomOrigin.addedIds)
      const hasIncoming = placedPeople.some((person) => addedSet.has(person.id) && !sim.getNode(person.id))
      if (hasIncoming) {
        bloomFrom = { originId: bloomOrigin.originId, addedIds: addedSet }
        consumedBloomSeqRef.current = bloomOrigin.seq
      }
    }

    sim.setTargets(placedPeople, { bloomFrom, links: springLinks })

    if (isReducedMotion()) {
      stopLoop()
      sim.settleAtOnce()
      flushSnapshot()
    } else {
      flushSnapshot()
      if (!sim.settled) ensureRunning()
      else stopLoop()
    }
  }, [signature, placedPeople, links, unions, bloomOrigin, ensureRunning, flushSnapshot, isReducedMotion, stopLoop])

  const onDragStart = useCallback((id: string, pos: { x: number; y: number }) => {
    const sim = simRef.current
    if (!sim) return
    sim.grab(id, pos.x, pos.y)
    if (isReducedMotion()) {
      for (let i = 0; i < REDUCED_MOTION_FOLLOW_TICKS; i++) sim.tick()
      flushSnapshot()
    } else {
      flushSnapshot()
      ensureRunning()
    }
  }, [ensureRunning, flushSnapshot, isReducedMotion])

  const onDrag = useCallback((id: string, pos: { x: number; y: number }) => {
    const sim = simRef.current
    if (!sim) return
    sim.move(id, pos.x, pos.y)
    if (isReducedMotion()) {
      for (let i = 0; i < REDUCED_MOTION_FOLLOW_TICKS; i++) sim.tick()
      flushSnapshot()
    } else {
      flushSnapshot()
      ensureRunning()
    }
  }, [ensureRunning, flushSnapshot, isReducedMotion])

  const onDragStop = useCallback((id: string, pos: { x: number; y: number }, options?: { pin?: boolean }) => {
    const sim = simRef.current
    if (!sim) return
    sim.move(id, pos.x, pos.y)
    sim.release(id, { pin: Boolean(options?.pin) })
    ensureRunning()
  }, [ensureRunning])

  const pinNode = useCallback((id: string, pos?: { x: number; y: number }) => {
    const sim = simRef.current
    if (!sim) return
    sim.pinNode(id, pos)
    flushSnapshot()
    ensureRunning()
  }, [ensureRunning, flushSnapshot])

  const unpinNode = useCallback((id: string) => {
    const sim = simRef.current
    if (!sim) return
    sim.unpinNode(id)
    flushSnapshot()
    ensureRunning()
  }, [ensureRunning, flushSnapshot])

  const tidy = useCallback(() => {
    const sim = simRef.current
    if (!sim) return
    sim.tidy()
    flushSnapshot()
    ensureRunning()
  }, [ensureRunning, flushSnapshot])

  return {
    positions: snapshot.positions,
    unionPositions: snapshot.unionPositions,
    pinnedIds: snapshot.pinnedIds,
    pinnedCount: snapshot.pinnedCount,
    dragTether: snapshot.dragTether,
    isAnimating: snapshot.isAnimating,
    onDragStart,
    onDrag,
    onDragStop,
    pinNode,
    unpinNode,
    tidy,
  }
}
