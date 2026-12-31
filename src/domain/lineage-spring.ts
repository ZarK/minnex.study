// Anchor-tethered elastic spring and rounded-rectangle AABB collision physics for Minnex Study's
// Living Lineage Atlas. Inspired directly by Minnex Photos' simulation.mjs:
// - Warm-on-grab, cool-on-release so the simulation sleeps at 0% CPU when settled.
// - Elastic Peek default drag: grabbing a card makes linked kin lean smoothly along elastic tethers
//   (spouses tightest, parents/children medium, siblings gentle) while nearby cards yield politely
//   via 2-pass rounded-rectangle AABB repulsion. Releasing springs everything cleanly back home.
// - Holding Option/Alt on release (or calling pinNode) locks a card in place while neighbors stay
//   neatly reflowed around it; tidy() springs all cards home.
// - Also exports createIslandSpringSimulation for draggable Dynasty Islands with buoyant collision.

const ALPHA_MIN = 0.002
const ALPHA_DECAY = 1 - ALPHA_MIN ** (1 / 300)
const DEFAULT_FRICTION = 0.28
const DEFAULT_ANCHOR_STRENGTH = 0.068
const DEFAULT_PADDING = 14
const DEFAULT_ISLAND_PADDING = 28
const DEFAULT_ISLAND_ANCHOR_STRENGTH = 0.05
const LINK_SATURATION_PX = 360
const QUIET_EPSILON = 0.04
const QUIET_TICKS_TO_SETTLE = 6
const BLOOM_LAUNCH_TICKS = 12
const GOLDEN_ANGLE = 2.399963229728653

export type SpringLinkKind = 'couple' | 'descent' | 'sibling'

const LINK_STRENGTH: Readonly<Record<SpringLinkKind, number>> = {
  couple: 0.056,
  descent: 0.026,
  sibling: 0.011,
}

export interface SpringNodeInput {
  id: string
  x: number
  y: number
  width: number
  height: number
  pinned?: { x: number; y: number } | null
}

export interface SpringLinkInput {
  a: string
  b: string
  kind: SpringLinkKind
}

export interface SpringNode {
  id: string
  ax: number
  ay: number
  x: number
  y: number
  vx: number
  vy: number
  width: number
  height: number
  fx: number | null
  fy: number | null
  pinned: { x: number; y: number } | null
}

export interface SpringLink {
  a: string
  b: string
  kind: SpringLinkKind
  strength: number
  source: SpringNode
  target: SpringNode
}

export interface DragTether {
  id: string
  anchorX: number
  anchorY: number
  x: number
  y: number
}

export interface BloomFromOptions {
  originId: string
  addedIds: ReadonlySet<string>
}

export interface SetTargetsOptions {
  bloomFrom?: BloomFromOptions | null
  links?: readonly SpringLinkInput[]
}

export interface LineageSpringOptions {
  nodes?: readonly SpringNodeInput[]
  links?: readonly SpringLinkInput[]
  /** Comfortable minimum gap between card rectangles during drag/pin (default 14px). */
  padding?: number
  /** Stiffness pulling unpinned nodes back toward their layout home anchor (default 0.068). */
  anchorStrength?: number
  /** Per-tick velocity damping (default 0.28). */
  friction?: number
}

export interface LineageSpringSimulation {
  readonly nodes: readonly SpringNode[]
  readonly links: readonly SpringLink[]
  readonly padding: number
  readonly settled: boolean
  readonly alpha: number
  readonly heldId: string | null
  readonly dragTether: DragTether | null
  readonly pinnedIds: ReadonlySet<string>
  readonly pinnedCount: number
  getNode(id: string): SpringNode | undefined
  getPosition(id: string): { x: number; y: number } | undefined
  getPositions(): Map<string, { x: number; y: number }>
  grab(id: string, x?: number, y?: number): void
  move(id: string, x: number, y: number): void
  release(id: string, options?: { pin?: boolean }): void
  pinNode(id: string, pos?: { x: number; y: number }): void
  unpinNode(id: string): void
  tidy(): void
  setLinks(links: readonly SpringLinkInput[]): void
  setTargets(anchors: readonly SpringNodeInput[], options?: SetTargetsOptions): void
  heat(value: number): void
  keepWarm(value: number): void
  tick(): void
  settleAtOnce(maxTicks?: number): number
}

interface OverlapRect {
  id: string
  x: number
  y: number
  vx: number
  vy: number
  width: number
  height: number
}

/**
 * Exact rounded-rectangle (Minkowski) separation vector pushing `b` away from `a` so their
 * bounding boxes maintain at least `pad` Euclidean clearance around edges and corners.
 */
function computeRoundedRectOverlap(a: OverlapRect, b: OverlapRect, pad: number): { px: number; py: number; penetration: number } | null {
  const acx = a.x + a.width / 2
  const acy = a.y + a.height / 2
  const bcx = b.x + b.width / 2
  const bcy = b.y + b.height / 2
  const dx = bcx - acx
  const dy = bcy - acy
  const halfW = (a.width + b.width) / 2
  const halfH = (a.height + b.height) / 2
  const gapX = Math.abs(dx) - halfW
  const gapY = Math.abs(dy) - halfH
  if (gapX >= pad || gapY >= pad) return null

  const signX = dx === 0 ? (a.id < b.id ? 1 : -1) : dx > 0 ? 1 : -1
  const signY = dy === 0 ? (a.id < b.id ? 1 : -1) : dy > 0 ? 1 : -1

  if (gapX >= 0 && gapY >= 0) {
    // Corner zone: smooth diagonal push using the Minkowski disk of radius `pad`.
    const cornerDist = Math.hypot(gapX, gapY)
    if (cornerDist >= pad) return null
    const penetration = pad - cornerDist
    if (cornerDist > 1e-6) {
      return {
        px: signX * (gapX / cornerDist) * penetration,
        py: signY * (gapY / cornerDist) * penetration,
        penetration,
      }
    }
    return {
      px: signX * Math.SQRT1_2 * penetration,
      py: signY * Math.SQRT1_2 * penetration,
      penetration,
    }
  }

  if (gapX < 0 && gapY >= 0) {
    const penetration = pad - gapY
    return { px: 0, py: signY * penetration, penetration }
  }

  if (gapY < 0 && gapX >= 0) {
    const penetration = pad - gapX
    return { px: signX * penetration, py: 0, penetration }
  }

  // True rectangle intersection: resolve along the minimum-penetration axis.
  const ox = pad - gapX
  const oy = pad - gapY
  if (ox < oy) {
    return { px: signX * ox, py: 0, penetration: ox }
  }
  return { px: 0, py: signY * oy, penetration: oy }
}

/**
 * Resolve rounded-rectangle AABB overlaps in 2 sweep-and-prune passes so cards glide cleanly
 * apart on large drags and settle with exact `pad` clearance at rest. On the final pass,
 * free-vs-free pairs resolve before fixed-vs-free pairs so a card sandwiched between a
 * pinned card and a free neighbor never gets pushed back into the pinned card.
 */
function resolveRoundedRectCollisions<T extends OverlapRect>(
  items: readonly T[],
  pad: number,
  weights: (a: T, b: T) => readonly [number, number],
  onMove?: (item: T, dx: number, dy: number) => void,
  strengthScale?: (a: T, b: T) => number,
): void {
  if (items.length < 2) return
  const order = [...items]

  const applyPair = (a: T, b: T, wa: number, wb: number, pass: number) => {
    const scale = strengthScale ? strengthScale(a, b) : 1
    if (scale <= 0) return
    const overlap = computeRoundedRectOverlap(a, b, pad)
    if (!overlap) return
    const { px, py, penetration } = overlap
    // Soft glide for big sudden overlaps; exact resolution near boundary contact.
    const baseFactor = penetration <= 10 ? (pass === 1 ? 1 : 0.72) : pass === 0 ? 0.55 : 0.65
    const factor = baseFactor * scale
    const mx = px * factor
    const my = py * factor
    if (wa > 0) {
      const adx = -mx * wa
      const ady = -my * wa
      a.x += adx
      a.y += ady
      onMove?.(a, adx, ady)
    }
    if (wb > 0) {
      const bdx = mx * wb
      const bdy = my * wb
      b.x += bdx
      b.y += bdy
      onMove?.(b, bdx, bdy)
    }
    // Damp inward closing velocity along the contact normal so cards settle without bounce.
    const len = Math.hypot(px, py)
    if (len > 1e-6) {
      const nx = px / len
      const ny = py / len
      if (wa > 0) {
        const inward = a.vx * nx + a.vy * ny
        if (inward > 0) {
          a.vx -= nx * inward * scale
          a.vy -= ny * inward * scale
        }
      }
      if (wb > 0) {
        const inward = -(b.vx * nx + b.vy * ny)
        if (inward > 0) {
          b.vx += nx * inward * scale
          b.vy += ny * inward * scale
        }
      }
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    order.sort((one, other) => one.x - other.x)
    const deferredFixed: Array<[T, T, number, number]> = []
    for (let i = 0; i < order.length; i++) {
      const a = order[i]
      const limitX = a.x + a.width + pad
      for (let j = i + 1; j < order.length; j++) {
        const b = order[j]
        if (b.x >= limitX) break
        const [wa, wb] = weights(a, b)
        if (wa === 0 && wb === 0) continue
        if (pass === 1 && (wa === 0 || wb === 0)) {
          deferredFixed.push([a, b, wa, wb])
        } else {
          applyPair(a, b, wa, wb, pass)
        }
      }
    }
    for (const [a, b, wa, wb] of deferredFixed) {
      applyPair(a, b, wa, wb, pass)
    }
  }
}

function buildLinks(rawLinks: readonly SpringLinkInput[], byId: ReadonlyMap<string, SpringNode>): SpringLink[] {
  const priority: Record<SpringLinkKind, number> = { couple: 3, descent: 2, sibling: 1 }
  const deduped = new Map<string, SpringLinkInput>()
  for (const link of rawLinks) {
    if (link.a === link.b) continue
    if (!byId.has(link.a) || !byId.has(link.b)) continue
    const key = link.a < link.b ? `${link.a}\u0000${link.b}` : `${link.b}\u0000${link.a}`
    const existing = deduped.get(key)
    if (!existing || priority[link.kind] > priority[existing.kind]) {
      deduped.set(key, link)
    }
  }

  const degree = new Map<string, number>()
  for (const link of deduped.values()) {
    degree.set(link.a, (degree.get(link.a) ?? 0) + 1)
    degree.set(link.b, (degree.get(link.b) ?? 0) + 1)
  }

  const resolved: SpringLink[] = []
  for (const link of deduped.values()) {
    const source = byId.get(link.a)!
    const target = byId.get(link.b)!
    const minDeg = Math.max(1, Math.min(degree.get(link.a) ?? 1, degree.get(link.b) ?? 1))
    const degFactor = 1 / Math.sqrt(minDeg)
    resolved.push({
      a: link.a,
      b: link.b,
      kind: link.kind,
      strength: LINK_STRENGTH[link.kind] * degFactor,
      source,
      target,
    })
  }
  return resolved
}

export function createLineageSpringSimulation(options: LineageSpringOptions = {}): LineageSpringSimulation {
  const padding = options.padding ?? DEFAULT_PADDING
  const anchorStrength = options.anchorStrength ?? DEFAULT_ANCHOR_STRENGTH
  const friction = options.friction ?? DEFAULT_FRICTION

  let nodeList: SpringNode[] = []
  const byId = new Map<string, SpringNode>()
  // Newly bloomed cards ramp collision strength smoothly over BLOOM_LAUNCH_TICKS so they fan out
  // gracefully from their origin card without knocking the origin card off its anchor.
  const bloomWarmup = new Map<string, number>()
  let rawLinkInputs: readonly SpringLinkInput[] = options.links ?? []
  let resolvedLinks: SpringLink[] = []

  let alpha = 0
  let alphaTarget = 0
  let heldId: string | null = null
  let quietTicks = 0

  function makeNode(input: SpringNodeInput, spawnX?: number, spawnY?: number): SpringNode {
    const pinned = input.pinned ? { x: input.pinned.x, y: input.pinned.y } : null
    const x = pinned ? pinned.x : spawnX ?? input.x
    const y = pinned ? pinned.y : spawnY ?? input.y
    return {
      id: input.id,
      ax: input.x,
      ay: input.y,
      x,
      y,
      vx: 0,
      vy: 0,
      width: input.width,
      height: input.height,
      fx: pinned ? pinned.x : null,
      fy: pinned ? pinned.y : null,
      pinned,
    }
  }

  function rebuildLinks(): void {
    resolvedLinks = buildLinks(rawLinkInputs, byId)
  }

  if (options.nodes && options.nodes.length > 0) {
    for (const input of options.nodes) {
      const node = makeNode(input)
      nodeList.push(node)
      byId.set(node.id, node)
    }
    rebuildLinks()
    // If any initial node is pinned and overlaps a neighbor, wake briefly so neighbors reflow.
    if (nodeList.some((node) => node.pinned !== null)) {
      alpha = 0.45
    }
  }

  function heat(value: number): void {
    if (value <= 0) return
    alpha = Math.max(alpha, value)
    quietTicks = 0
  }

  function keepWarm(value: number): void {
    alphaTarget = Math.max(0, value)
    if (alphaTarget > 0) quietTicks = 0
  }

  function isSettled(): boolean {
    return alpha <= ALPHA_MIN && alphaTarget <= 0
  }

  function grab(id: string, x?: number, y?: number): void {
    const node = byId.get(id)
    if (!node) return
    heldId = id
    const gx = x ?? node.x
    const gy = y ?? node.y
    node.fx = gx
    node.fy = gy
    node.x = gx
    node.y = gy
    node.vx = 0
    node.vy = 0
    keepWarm(0.35)
    heat(0.35)
  }

  function move(id: string, x: number, y: number): void {
    const node = byId.get(id)
    if (!node) return
    heldId = id
    node.fx = x
    node.fy = y
    node.x = x
    node.y = y
    node.vx = 0
    node.vy = 0
    keepWarm(0.35)
    heat(0.35)
  }

  function release(id: string, releaseOptions?: { pin?: boolean }): void {
    const node = byId.get(id)
    if (!node) return
    if (heldId === id) heldId = null
    keepWarm(0)
    if (releaseOptions?.pin) {
      node.pinned = { x: node.x, y: node.y }
      node.fx = node.x
      node.fy = node.y
      node.vx = 0
      node.vy = 0
      heat(0.35)
    } else {
      node.pinned = null
      node.fx = null
      node.fy = null
      heat(0.55)
    }
  }

  function pinNode(id: string, pos?: { x: number; y: number }): void {
    const node = byId.get(id)
    if (!node) return
    const px = pos?.x ?? node.x
    const py = pos?.y ?? node.y
    node.pinned = { x: px, y: py }
    node.fx = px
    node.fy = py
    node.x = px
    node.y = py
    node.vx = 0
    node.vy = 0
    if (heldId === id) {
      heldId = null
      keepWarm(0)
    }
    heat(0.35)
  }

  function unpinNode(id: string): void {
    const node = byId.get(id)
    if (!node) return
    node.pinned = null
    if (heldId !== id) {
      node.fx = null
      node.fy = null
    }
    heat(0.55)
  }

  function tidy(): void {
    heldId = null
    for (const node of nodeList) {
      node.pinned = null
      node.fx = null
      node.fy = null
    }
    keepWarm(0)
    heat(0.65)
  }

  function setLinks(links: readonly SpringLinkInput[]): void {
    rawLinkInputs = links
    rebuildLinks()
  }

  function setTargets(anchors: readonly SpringNodeInput[], targetOptions?: SetTargetsOptions): void {
    const hadNodes = nodeList.length > 0
    const nextById = new Map<string, SpringNode>()
    const nextNodes: SpringNode[] = []
    const bloomFrom = targetOptions?.bloomFrom ?? null

    // Resolve bloom origin coordinate before replacing node map.
    let bloomOriginPos: { x: number; y: number } | null = null
    if (bloomFrom) {
      const existingOrigin = byId.get(bloomFrom.originId)
      if (existingOrigin) {
        bloomOriginPos = { x: existingOrigin.x, y: existingOrigin.y }
      } else {
        const anchorOrigin = anchors.find((item) => item.id === bloomFrom.originId)
        if (anchorOrigin) bloomOriginPos = { x: anchorOrigin.x, y: anchorOrigin.y }
      }
    }

    let needsHeat = 0
    let bloomIndex = 0
    let hasPinned = false
    let addedAny = false

    for (const anchor of anchors) {
      const existing = byId.get(anchor.id)
      if (existing) {
        const movedAnchor = Math.hypot(anchor.x - existing.ax, anchor.y - existing.ay)
        existing.ax = anchor.x
        existing.ay = anchor.y
        existing.width = anchor.width
        existing.height = anchor.height
        if (anchor.pinned) {
          existing.pinned = { x: anchor.pinned.x, y: anchor.pinned.y }
          existing.fx = anchor.pinned.x
          existing.fy = anchor.pinned.y
          existing.x = anchor.pinned.x
          existing.y = anchor.pinned.y
          existing.vx = 0
          existing.vy = 0
        }
        if (existing.pinned !== null) hasPinned = true
        if (movedAnchor > 0.5 && existing.fx === null) {
          needsHeat = Math.max(needsHeat, 0.55)
        }
        nextNodes.push(existing)
        nextById.set(existing.id, existing)
      } else if (bloomFrom && bloomOriginPos && bloomFrom.addedIds.has(anchor.id)) {
        // Spawn newly expanded cards tightly around the bloom origin, biased slightly toward their
        // final anchor so they fan outward gracefully without crossing.
        const angle = bloomIndex * GOLDEN_ANGLE
        const spread = 12 + (bloomIndex % 5) * 4
        bloomIndex += 1
        const dirX = anchor.x - bloomOriginPos.x
        const dirY = anchor.y - bloomOriginPos.y
        const dirLen = Math.hypot(dirX, dirY)
        const nudgeX = dirLen > 1 ? (dirX / dirLen) * 10 : 0
        const nudgeY = dirLen > 1 ? (dirY / dirLen) * 10 : 0
        const spawnX = bloomOriginPos.x + Math.cos(angle) * spread + nudgeX
        const spawnY = bloomOriginPos.y + Math.sin(angle) * spread + nudgeY
        const created = makeNode(anchor, spawnX, spawnY)
        if (created.pinned !== null) hasPinned = true
        addedAny = true
        bloomWarmup.set(created.id, BLOOM_LAUNCH_TICKS)
        nextNodes.push(created)
        nextById.set(created.id, created)
        needsHeat = Math.max(needsHeat, 0.65)
      } else {
        const created = makeNode(anchor)
        if (created.pinned !== null) hasPinned = true
        addedAny = true
        nextNodes.push(created)
        nextById.set(created.id, created)
        if (hadNodes && created.pinned !== null) {
          needsHeat = Math.max(needsHeat, 0.35)
        }
      }
    }

    if (hadNodes && addedAny && hasPinned) {
      needsHeat = Math.max(needsHeat, 0.35)
    }

    nodeList = nextNodes
    byId.clear()
    for (const node of nextNodes) byId.set(node.id, node)
    for (const id of [...bloomWarmup.keys()]) {
      if (!byId.has(id)) bloomWarmup.delete(id)
    }
    if (heldId !== null && !byId.has(heldId)) {
      heldId = null
      keepWarm(0)
    }

    if (targetOptions?.links) {
      rawLinkInputs = targetOptions.links
    }
    rebuildLinks()

    if (needsHeat > 0) {
      heat(needsHeat)
    }
  }

  function tick(): void {
    alpha += (alphaTarget - alpha) * ALPHA_DECAY

    // Snapshot positions before tick to detect true visual rest.
    const prevX = new Float64Array(nodeList.length)
    const prevY = new Float64Array(nodeList.length)
    for (let i = 0; i < nodeList.length; i++) {
      prevX[i] = nodeList[i].x
      prevY[i] = nodeList[i].y
    }

    // 1. Anchor spring: every unfixed node pulls steadily toward its layout home anchor (ax, ay).
    for (const node of nodeList) {
      if (node.fx !== null) continue
      node.vx += (node.ax - node.x) * anchorStrength
      node.vy += (node.ay - node.y) * anchorStrength
    }

    // 2. Elastic kin links: active while a card is grabbed so spouses, children/parents, and
    //    siblings lean organically toward the dragged card without distorting rest anchors.
    if (heldId !== null) {
      for (const link of resolvedLinks) {
        const s = link.source
        const t = link.target
        // Differential displacement stretch: zero at rest, proportional to relative tug during drag.
        const stretchX = (t.x - t.ax) - (s.x - s.ax)
        const stretchY = (t.y - t.ay) - (s.y - s.ay)
        const stretchDist = Math.hypot(stretchX, stretchY)
        if (stretchDist < 1e-4) continue
        // Soft nonlinear saturation so kin lean expressively without flying off screen.
        const softScale = 1 / (1 + stretchDist / LINK_SATURATION_PX)
        const k = link.strength * softScale
        const fx = stretchX * k
        const fy = stretchY * k
        if (s.fx === null) {
          s.vx += fx
          s.vy += fy
        }
        if (t.fx === null) {
          t.vx -= fx
          t.vy -= fy
        }
      }
    }

    // 3. Integrate velocity with damping; fixed (held or pinned) cards stay locked at (fx, fy).
    const damp = 1 - friction
    for (const node of nodeList) {
      if (node.fx !== null && node.fy !== null) {
        node.x = node.fx
        node.y = node.fy
        node.vx = 0
        node.vy = 0
        continue
      }
      node.vx *= damp
      node.vy *= damp
      node.x += node.vx
      node.y += node.vy
    }

    // 4. 2-pass rounded-rectangle AABB overlap repulsion so cards yield smoothly and never overlap.
    resolveRoundedRectCollisions(
      nodeList,
      padding,
      (a, b) => {
        const aFixed = a.fx !== null
        const bFixed = b.fx !== null
        if (aFixed && bFixed) return [0, 0]
        if (aFixed) return [0, 1]
        if (bFixed) return [1, 0]
        const aLaunching = (bloomWarmup.get(a.id) ?? 0) > 0
        const bLaunching = (bloomWarmup.get(b.id) ?? 0) > 0
        // Launching bloom petals never knock established cards (like their origin parent) off anchor.
        if (aLaunching && !bLaunching) return [1, 0]
        if (bLaunching && !aLaunching) return [0, 1]
        const areaA = Math.max(1, a.width * a.height)
        const areaB = Math.max(1, b.width * b.height)
        return [areaB / (areaA + areaB), areaA / (areaA + areaB)]
      },
      undefined,
      (a, b) => {
        const rem = Math.max(bloomWarmup.get(a.id) ?? 0, bloomWarmup.get(b.id) ?? 0)
        if (rem <= 0) return 1
        // Smoothly ramp from 0.08 -> 1 as newly bloomed cards clear their origin card.
        return 0.08 + 0.92 * (1 - rem / BLOOM_LAUNCH_TICKS)
      },
    )

    for (const [id, remaining] of [...bloomWarmup]) {
      if (remaining <= 1) bloomWarmup.delete(id)
      else bloomWarmup.set(id, remaining - 1)
    }

    // 5. Detect true rest when cooling so requestAnimationFrame sleeps cleanly at 0% CPU.
    let maxStep = 0
    let maxSpeed = 0
    for (let i = 0; i < nodeList.length; i++) {
      const node = nodeList[i]
      const step = Math.hypot(node.x - prevX[i], node.y - prevY[i])
      const speed = Math.hypot(node.vx, node.vy)
      if (step > maxStep) maxStep = step
      if (speed > maxSpeed) maxSpeed = speed
    }

    if (alphaTarget <= 0 && heldId === null && maxStep < QUIET_EPSILON && maxSpeed < QUIET_EPSILON) {
      quietTicks += 1
      if (quietTicks >= QUIET_TICKS_TO_SETTLE) {
        alpha = 0
        snapNearAnchors()
      }
    } else {
      quietTicks = 0
    }
  }

  function snapNearAnchors(): void {
    for (const node of nodeList) {
      if (node.fx !== null) continue
      node.vx = 0
      node.vy = 0
      if (Math.hypot(node.ax - node.x, node.ay - node.y) <= 0.6) {
        node.x = node.ax
        node.y = node.ay
      }
    }
  }

  function settleAtOnce(maxTicks = 400): number {
    let ticks = 0
    while (ticks < maxTicks && !isSettled()) {
      tick()
      ticks += 1
    }
    if (alphaTarget <= 0 && heldId === null) {
      alpha = 0
      snapNearAnchors()
    }
    return ticks
  }

  return {
    get nodes() { return nodeList },
    get links() { return resolvedLinks },
    padding,
    get settled() { return isSettled() },
    get alpha() { return alpha },
    get heldId() { return heldId },
    get dragTether(): DragTether | null {
      if (heldId === null) return null
      const node = byId.get(heldId)
      if (!node) return null
      return { id: node.id, anchorX: node.ax, anchorY: node.ay, x: node.x, y: node.y }
    },
    get pinnedIds(): ReadonlySet<string> {
      const ids = new Set<string>()
      for (const node of nodeList) if (node.pinned !== null) ids.add(node.id)
      return ids
    },
    get pinnedCount(): number {
      let count = 0
      for (const node of nodeList) if (node.pinned !== null) count += 1
      return count
    },
    getNode: (id) => byId.get(id),
    getPosition: (id) => {
      const node = byId.get(id)
      return node ? { x: node.x, y: node.y } : undefined
    },
    getPositions: () => new Map(nodeList.map((node) => [node.id, { x: node.x, y: node.y }])),
    grab,
    move,
    release,
    pinNode,
    unpinNode,
    tidy,
    setLinks,
    setTargets,
    heat,
    keepWarm,
    tick,
    settleAtOnce,
  }
}

// ---- Draggable Dynasty Islands (Minnex Photos buoyant cluster physics) -------------------------

export interface SpringIslandInput {
  id: string
  x: number
  y: number
  width: number
  height: number
  placed?: boolean
}

export interface SpringIsland {
  id: string
  ax: number
  ay: number
  /** Resting coordinate for a manually placed island (yields slightly when pushed by another). */
  px: number
  py: number
  x: number
  y: number
  vx: number
  vy: number
  width: number
  height: number
  held: boolean
  placed: boolean
}

export interface IslandSpringOptions {
  islands?: readonly SpringIslandInput[]
  /** Comfortable gutter between Dynasty Islands (default 28px). */
  padding?: number
  anchorStrength?: number
  friction?: number
}

export interface IslandSpringSimulation {
  readonly islands: readonly SpringIsland[]
  readonly padding: number
  readonly settled: boolean
  readonly alpha: number
  readonly heldId: string | null
  readonly placedIds: ReadonlySet<string>
  getIsland(id: string): SpringIsland | undefined
  getPosition(id: string): { x: number; y: number } | undefined
  getPositions(): Map<string, { x: number; y: number }>
  grab(id: string, x?: number, y?: number): void
  move(id: string, x: number, y: number): void
  moveBy(id: string, dx: number, dy: number): void
  release(id: string, options?: { keepPlaced?: boolean }): void
  tidy(): void
  setTargets(islands: readonly SpringIslandInput[]): void
  heat(value: number): void
  keepWarm(value: number): void
  tick(): void
  settleAtOnce(maxTicks?: number): number
}

/**
 * Buoyant spring simulation for draggable Dynasty Islands. Mirrors Minnex Photos' group.placed
 * weighting (`0.15` vs `0.85`): dragging an island smoothly parts neighboring islands like buoys,
 * dropping keeps the dragged island where placed until tidy() springs the archipelago home.
 */
export function createIslandSpringSimulation(options: IslandSpringOptions = {}): IslandSpringSimulation {
  const padding = options.padding ?? DEFAULT_ISLAND_PADDING
  const anchorStrength = options.anchorStrength ?? DEFAULT_ISLAND_ANCHOR_STRENGTH
  const friction = options.friction ?? DEFAULT_FRICTION

  let islandList: SpringIsland[] = []
  const byId = new Map<string, SpringIsland>()
  let alpha = 0
  let alphaTarget = 0
  let heldId: string | null = null
  let quietTicks = 0

  function makeIsland(input: SpringIslandInput): SpringIsland {
    return {
      id: input.id,
      ax: input.x,
      ay: input.y,
      px: input.x,
      py: input.y,
      x: input.x,
      y: input.y,
      vx: 0,
      vy: 0,
      width: input.width,
      height: input.height,
      held: false,
      placed: Boolean(input.placed),
    }
  }

  if (options.islands && options.islands.length > 0) {
    for (const input of options.islands) {
      const island = makeIsland(input)
      islandList.push(island)
      byId.set(island.id, island)
    }
  }

  function heat(value: number): void {
    if (value <= 0) return
    alpha = Math.max(alpha, value)
    quietTicks = 0
  }

  function keepWarm(value: number): void {
    alphaTarget = Math.max(0, value)
    if (alphaTarget > 0) quietTicks = 0
  }

  function isSettled(): boolean {
    return alpha <= ALPHA_MIN && alphaTarget <= 0
  }

  function grab(id: string, x?: number, y?: number): void {
    const island = byId.get(id)
    if (!island) return
    heldId = id
    island.held = true
    const gx = x ?? island.x
    const gy = y ?? island.y
    island.x = gx
    island.y = gy
    island.px = gx
    island.py = gy
    island.vx = 0
    island.vy = 0
    keepWarm(0.35)
    heat(0.35)
  }

  function move(id: string, x: number, y: number): void {
    const island = byId.get(id)
    if (!island) return
    heldId = id
    island.held = true
    island.x = x
    island.y = y
    island.px = x
    island.py = y
    island.vx = 0
    island.vy = 0
    keepWarm(0.35)
    heat(0.35)
  }

  function moveBy(id: string, dx: number, dy: number): void {
    const island = byId.get(id)
    if (!island) return
    move(id, island.x + dx, island.y + dy)
  }

  function release(id: string, releaseOptions?: { keepPlaced?: boolean }): void {
    const island = byId.get(id)
    if (!island) return
    island.held = false
    if (heldId === id) heldId = null
    keepWarm(0)
    if (releaseOptions?.keepPlaced === false) {
      island.placed = false
      heat(0.55)
    } else {
      island.placed = true
      island.px = island.x
      island.py = island.y
      heat(0.35)
    }
  }

  function tidy(): void {
    heldId = null
    for (const island of islandList) {
      island.held = false
      island.placed = false
    }
    keepWarm(0)
    heat(0.65)
  }

  function setTargets(anchors: readonly SpringIslandInput[]): void {
    const nextList: SpringIsland[] = []
    const nextMap = new Map<string, SpringIsland>()
    let shouldHeat = false
    for (const anchor of anchors) {
      const existing = byId.get(anchor.id)
      if (existing) {
        if (Math.hypot(anchor.x - existing.ax, anchor.y - existing.ay) > 0.5) {
          shouldHeat = true
        }
        existing.ax = anchor.x
        existing.ay = anchor.y
        existing.width = anchor.width
        existing.height = anchor.height
        nextList.push(existing)
        nextMap.set(existing.id, existing)
      } else {
        const created = makeIsland(anchor)
        nextList.push(created)
        nextMap.set(created.id, created)
      }
    }
    islandList = nextList
    byId.clear()
    for (const island of nextList) byId.set(island.id, island)
    if (heldId !== null && !byId.has(heldId)) {
      heldId = null
      keepWarm(0)
    }
    if (shouldHeat) heat(0.55)
  }

  function tick(): void {
    alpha += (alphaTarget - alpha) * ALPHA_DECAY

    const prevX = new Float64Array(islandList.length)
    const prevY = new Float64Array(islandList.length)
    for (let i = 0; i < islandList.length; i++) {
      prevX[i] = islandList[i].x
      prevY[i] = islandList[i].y
    }

    const damp = 1 - friction
    for (const island of islandList) {
      if (island.held) {
        island.vx = 0
        island.vy = 0
        continue
      }
      const targetX = island.placed ? island.px : island.ax
      const targetY = island.placed ? island.py : island.ay
      const k = island.placed ? anchorStrength * 1.4 : anchorStrength
      island.vx = (island.vx + (targetX - island.x) * k) * damp
      island.vy = (island.vy + (targetY - island.y) * k) * damp
      island.x += island.vx
      island.y += island.vy
    }

    // Buoyant collision: mirrors Minnex Photos `group.placed` weights (0.15 vs 0.85).
    resolveRoundedRectCollisions(
      islandList,
      padding,
      (a, b) => {
        if (a.held && b.held) return [0, 0]
        if (a.held) return [0, 1]
        if (b.held) return [1, 0]
        if (a.placed && !b.placed) return [0.15, 0.85]
        if (b.placed && !a.placed) return [0.85, 0.15]
        return [0.5, 0.5]
      },
      (island, dx, dy) => {
        // When a placed island yields slightly to another held/placed island, update its resting buoy.
        if (island.placed && !island.held) {
          island.px += dx * 0.5
          island.py += dy * 0.5
        }
      },
    )

    let maxStep = 0
    let maxSpeed = 0
    for (let i = 0; i < islandList.length; i++) {
      const island = islandList[i]
      const step = Math.hypot(island.x - prevX[i], island.y - prevY[i])
      const speed = Math.hypot(island.vx, island.vy)
      if (step > maxStep) maxStep = step
      if (speed > maxSpeed) maxSpeed = speed
    }

    if (alphaTarget <= 0 && heldId === null && maxStep < QUIET_EPSILON && maxSpeed < QUIET_EPSILON) {
      quietTicks += 1
      if (quietTicks >= QUIET_TICKS_TO_SETTLE) {
        alpha = 0
        for (const island of islandList) {
          island.vx = 0
          island.vy = 0
          if (!island.placed && !island.held && Math.hypot(island.ax - island.x, island.ay - island.y) <= 0.6) {
            island.x = island.ax
            island.y = island.ay
          }
        }
      }
    } else {
      quietTicks = 0
    }
  }

  function settleAtOnce(maxTicks = 400): number {
    let ticks = 0
    while (ticks < maxTicks && !isSettled()) {
      tick()
      ticks += 1
    }
    if (alphaTarget <= 0 && heldId === null) {
      alpha = 0
      for (const island of islandList) {
        island.vx = 0
        island.vy = 0
        if (!island.placed && !island.held && Math.hypot(island.ax - island.x, island.ay - island.y) <= 0.6) {
          island.x = island.ax
          island.y = island.ay
        }
      }
    }
    return ticks
  }

  return {
    get islands() { return islandList },
    padding,
    get settled() { return isSettled() },
    get alpha() { return alpha },
    get heldId() { return heldId },
    get placedIds(): ReadonlySet<string> {
      const ids = new Set<string>()
      for (const island of islandList) if (island.placed) ids.add(island.id)
      return ids
    },
    getIsland: (id) => byId.get(id),
    getPosition: (id) => {
      const island = byId.get(id)
      return island ? { x: island.x, y: island.y } : undefined
    },
    getPositions: () => new Map(islandList.map((island) => [island.id, { x: island.x, y: island.y }])),
    grab,
    move,
    moveBy,
    release,
    tidy,
    setTargets,
    heat,
    keepWarm,
    tick,
    settleAtOnce,
  }
}
