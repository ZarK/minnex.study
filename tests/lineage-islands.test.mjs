// Phase 2 Dynasty Islands & Semantic Zoom tests:
// - Backend officeSkeleton() against the real wikidata-lineage-2026-12-30.json.gz pack
//   for Norway (Q1294765), France Monarchs (Q18384454), France Presidents (Q191954), England/UK, and Pope
// - Compact payload sizes, deduped combined reigns, 2-hop kinship bridges, honest transition badges
// - Pure TS buildDynastyArchipelago() from both OfficeSkeleton and TreeRecord maps (zero overlaps,
//   chronological S-curve geometry, cross-house marriage/descent bridges, markOf preservation)
// - Photos-style buoy collision resolution via nudgeIslands()
// - Semantic zoom resolveZoomTier() thresholds
// - LineageService.officeSkeleton(), study-server.mjs route wiring, lineage-api.ts, and DynastyIslandNode.tsx

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try next extension
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { officeHolders, officeSkeleton } = await import('../server/lineage/lineage-pack.mjs')
const { LineageService } = await import('../server/lineage/lineage-service.mjs')
const {
  ISLAND_GUTTER_X,
  ISLAND_GUTTER_Y,
  ISLAND_WIDTH,
  MACRO_ZOOM_MAX,
  MESO_ZOOM_MAX,
  buildDynastyArchipelago,
  islandsOverlap,
  nudgeIslands,
  resolveBridgeHandles,
  resolveZoomTier,
} = await import('../src/domain/lineage-islands.ts')

const PACK_URL = new URL('../reviewed-sources/lineage/wikidata-lineage-2026-12-31.json.gz', import.meta.url)
const packBytes = readFileSync(PACK_URL)
const pack = JSON.parse(gunzipSync(packBytes).toString('utf8'))

test('officeSkeleton for Norway (Q1294765) spans Viking Age to 2026 CE with real dynasties, 2-hop links, and grounded bridges', () => {
  const skeleton = officeSkeleton(pack, 'Q1294765')
  assert.ok(skeleton, 'Norway skeleton resolves')
  assert.equal(skeleton.office.id, 'Q1294765')
  assert.equal(skeleton.office.label, 'Monarch of Norway')
  assert.equal(skeleton.office.total, skeleton.holders.length)
  assert.ok(skeleton.holders.length >= 64, `expected >= 64 Norwegian monarchs, got ${skeleton.holders.length}`)

  // Deduped holders with combined reigns (Swein Forkbeard ruled 986–995 & 1000–1014 -> single entry 986–1014)
  assert.equal(new Set(skeleton.holders.map((h) => h.id)).size, skeleton.holders.length, 'every holder appears once')
  assert.ok(skeleton.holders.every((h) => h.ruled === true), 'all skeleton holders carry ruled: true')
  const swein = skeleton.holders.find((h) => h.id === 'Q181896')
  assert.ok(swein, 'Swein Forkbeard present')
  assert.equal(swein.start, 986)
  assert.equal(swein.end, 1014)

  // Full chronological sweep: Harald Fairhair (Viking Age) through Harald V / Haakon VIII (2026 CE)
  assert.equal(skeleton.holders[0].label, 'Harald Fairhair')
  assert.ok(skeleton.holders[0].start <= 930, 'starts in Viking Age')
  const modern = skeleton.holders.filter((h) => (h.end ?? h.start ?? 0) >= 2026 || (h.start >= 1990 && h.end === undefined))
  assert.ok(modern.length >= 1, 'reaches 2026 CE')

  // Multiple Dynasty Islands including Fairhair, Hardrada, Sverre, Oldenburg, Glücksburg
  const labels = skeleton.islands.map((island) => island.label)
  for (const expected of [/Fairhair/u, /Hardrada/u, /Sverre/u, /Oldenburg/u, /Glücksburg/u]) {
    assert.ok(labels.some((label) => expected.test(label)), `expected Norway island matching ${expected}, got: ${labels.join(', ')}`)
  }
  const glucksburg = skeleton.islands.find((island) => /Glücksburg/u.test(island.label))
  assert.equal(glucksburg.ongoing, true, 'modern House of Glücksburg is ongoing')
  assert.equal(glucksburg.startYear, 1905)
  assert.equal(glucksburg.endYear, undefined)

  // Every holder belongs to exactly one island, and every island has valid houseId & 1..4 topRulers
  const assignedMembers = skeleton.islands.flatMap((island) => island.memberIds)
  assert.equal(assignedMembers.length, skeleton.holders.length)
  assert.equal(new Set(assignedMembers).size, skeleton.holders.length)
  for (const island of skeleton.islands) {
    assert.ok(island.houseId && typeof island.houseId === 'string')
    assert.equal(island.monarchCount, island.memberIds.length)
    assert.ok(island.topRulers.length >= 1 && island.topRulers.length <= 4)
  }

  // 2-hop bridging links capture maternal & marriage dynasty transitions
  const ingeborgLink = skeleton.links.find((link) => link.from === 'Q313153' && link.to === 'Q314457' && link.kind === 'bridge')
  assert.ok(ingeborgLink, 'Haakon V -> Ingeborg -> Magnus IV 2-hop bridge present')
  assert.match(ingeborgLink.bridgeName, /Ingeborg/u)
  assert.ok(skeleton.links.some((link) => link.kind === 'parent-of'), 'direct parent-of links present')
  assert.ok(skeleton.links.some((link) => link.kind === 'partner-of'), 'direct partner-of links present')

  // Historically grounded transition bridges between consecutive dated islands
  assert.ok(skeleton.bridges.length >= 5, 'multiple transition bridges generated')
  const ingeborgBridge = skeleton.bridges.find((bridge) => bridge.year === 1319 && bridge.kind === 'maternal')
  assert.ok(ingeborgBridge, '1319 maternal union bridge present')
  assert.match(ingeborgBridge.label, /1319 · Maternal union \(Ingeborg/u)
  assert.equal(ingeborgBridge.viaPersonLabel, 'Ingeborg of Norway')

  const marriage1388 = skeleton.bridges.find((bridge) => bridge.year === 1388)
  assert.ok(marriage1388 && marriage1388.kind === 'marriage', `expected 1388 marriage bridge (Haakon VI <-> Margaret I), got ${JSON.stringify(marriage1388)}`)

  const dorothea1450 = skeleton.bridges.find((bridge) => bridge.year === 1450)
  assert.ok(dorothea1450 && dorothea1450.kind === 'marriage', `expected 1450 marriage bridge via Dorothea, got ${JSON.stringify(dorothea1450)}`)
  assert.match(dorothea1450.label, /Dorothea/u)

  const louise1905 = skeleton.bridges.find((bridge) => bridge.year === 1905)
  assert.ok(louise1905 && louise1905.kind === 'maternal', `expected 1905 maternal bridge via Louise of Sweden, got ${JSON.stringify(louise1905)}`)
  assert.match(louise1905.label, /Louise of Sweden/u)

  // Compact payload size (< 25 KB raw JSON, < 5 KB gzipped)
  const json = JSON.stringify(skeleton)
  assert.ok(Buffer.byteLength(json) < 25_000, `Norway skeleton should be < 25 KB raw, got ${Buffer.byteLength(json)} bytes`)
  assert.ok(gzipSync(json).length < 5_000, `Norway skeleton gzip should be < 5 KB, got ${gzipSync(json).length} bytes`)

  // Range filtering narrows honestly
  const medieval = officeSkeleton(pack, 'Q1294765', { from: 1180, to: 1387 })
  assert.ok(medieval.holders.length < skeleton.holders.length)
  assert.ok(medieval.islands.some((island) => /Sverre/u.test(island.label)))
  assert.ok(medieval.islands.some((island) => /Bjelbo/u.test(island.label)))
  assert.equal(medieval.islands.some((island) => /Glücksburg/u.test(island.label)), false)

  // Unknown / prototype office IDs return null
  assert.equal(officeSkeleton(pack, 'Q1'), null)
  assert.equal(officeSkeleton(pack, 'constructor'), null)
  assert.equal(officeSkeleton(pack, '__proto__'), null)
})

test('officeSkeleton for France (Q18384454 stitched monarchs & Q191954 presidents) and large offices stay compact and honest', () => {
  // Stitched Monarchs of France (987–1792)
  const monarchy = officeSkeleton(pack, 'Q18384454')
  assert.ok(monarchy)
  assert.equal(monarchy.office.id, 'Q18384454')
  assert.equal(monarchy.islands.length, 3, 'Capetian, Valois, Bourbon')
  assert.deepEqual(monarchy.islands.map((i) => i.label), ['Capetian dynasty', 'House of Valois', 'House of Bourbon'])
  assert.equal(monarchy.bridges.length, 2)
  assert.equal(monarchy.bridges[0].kind, 'descent')
  assert.match(monarchy.bridges[0].label, /1328 · Descent \(Charles of Valois\)/u)
  assert.equal(monarchy.bridges[1].kind, 'marriage')
  assert.match(monarchy.bridges[1].label, /1589 · Marriage \(Margaret of Valois\)/u)
  assert.ok(Buffer.byteLength(JSON.stringify(monarchy)) < 15_000)

  // President of the French Republic (Q191954): predominantly Independent -> era clusters + Elected bridges
  const republic = officeSkeleton(pack, 'Q191954')
  assert.ok(republic)
  assert.equal(republic.office.id, 'Q191954')
  assert.ok(republic.islands.length >= 3 && republic.islands.length <= 5, `clean republic clusters, got ${republic.islands.length}`)
  assert.ok(republic.bridges.length >= 2)
  assert.ok(republic.bridges.every((bridge) => bridge.kind === 'elected'), 'republic transitions marked elected')
  assert.ok(Buffer.byteLength(JSON.stringify(republic)) < 10_000)

  // Large 200+ holder office (Pope Q19546, 269 holders): clean clusters & compact compressed transfer
  const popes = officeSkeleton(pack, 'Q19546')
  assert.ok(popes && popes.holders.length > 200)
  const popeJson = JSON.stringify(popes)
  assert.ok(gzipSync(popeJson).length < 10_000, `269-holder Pope skeleton gzipped < 10 KB, got ${gzipSync(popeJson).length}`)
  assert.equal(new Set(popes.islands.flatMap((i) => i.memberIds)).size, popes.holders.length, 'every pope accounted for once')
})

test('buildDynastyArchipelago packs OfficeSkeleton along a non-overlapping 3-column chronological S-curve', () => {
  const skeleton = officeSkeleton(pack, 'Q1294765')
  const markOf = new Map([
    ['Q2628452', 7], // Fairhair
    ['Q155594', 11], // Oldenburg
  ])
  const arch = buildDynastyArchipelago({ skeleton, markOf })
  assert.equal(arch.islands.length, skeleton.islands.length)
  assert.equal(arch.bridges.length, skeleton.bridges.length)
  assert.equal(arch.totalMonarchs, skeleton.holders.length)
  assert.ok(arch.width > 0 && arch.height > 0)

  // Caller markOf is honored
  assert.equal(arch.islands.find((i) => i.houseId === 'Q2628452').mark, 7)
  assert.equal(arch.islands.find((i) => i.houseId === 'Q155594').mark, 11)

  // S-curve serpentine geometry: Row 0 left-to-right, Row 1 right-to-left aligned directly under col 2
  const [i0, i1, i2, i3, i4, i5] = arch.islands
  assert.equal(i0.y, i1.y)
  assert.equal(i1.y, i2.y)
  assert.equal(i1.x - (i0.x + i0.width), ISLAND_GUTTER_X)
  assert.equal(i2.x - (i1.x + i1.width), ISLAND_GUTTER_X)
  assert.ok(ISLAND_GUTTER_X >= 72 && ISLAND_GUTTER_Y >= 72, 'generous >= 72px gutters')

  // Row 1 starts directly below i2 and snakes right-to-left
  assert.equal(i3.x, i2.x, 'S-curve turn aligns directly below column 2')
  assert.ok(i3.y - (i2.y + i2.height) >= ISLAND_GUTTER_Y, 'generous vertical gutter between rows')
  assert.equal(i3.y, i4.y)
  assert.equal(i4.y, i5.y)
  assert.ok(i3.x > i4.x && i4.x > i5.x, 'row 1 flows right-to-left')

  // Zero overlapping island bounding boxes across the whole archipelago
  for (let a = 0; a < arch.islands.length; a += 1) {
    for (let b = a + 1; b < arch.islands.length; b += 1) {
      assert.equal(islandsOverlap(arch.islands[a], arch.islands[b], 40), false, `islands ${a} and ${b} must have >= 40px clearance`)
    }
  }

  // Bridge handles match S-curve direction (r->l on row 0, b->t on turn, l->r on row 1)
  const b01 = arch.bridges.find((b) => b.fromIslandId === i0.id && b.toIslandId === i1.id)
  const b23 = arch.bridges.find((b) => b.fromIslandId === i2.id && b.toIslandId === i3.id)
  const b34 = arch.bridges.find((b) => b.fromIslandId === i3.id && b.toIslandId === i4.id)
  assert.deepEqual({ s: b01.sourceHandle, t: b01.targetHandle }, { s: 'r', t: 'l' })
  assert.deepEqual({ s: b23.sourceHandle, t: b23.targetHandle }, { s: 'b', t: 't' })
  assert.deepEqual({ s: b34.sourceHandle, t: b34.targetHandle }, { s: 'l', t: 'r' })

  // Empty inputs return an empty archipelago
  const empty = buildDynastyArchipelago({ skeleton: null, records: new Map() })
  assert.deepEqual(empty.islands, [])
  assert.deepEqual(empty.bridges, [])
})

test('buildDynastyArchipelago builds islands and cross-house bridges dynamically from TreeRecord maps', () => {
  // Synthetic intermarried royal European family spanning 4 houses + sub-branch normalization
  const records = new Map([
    ['P1', {
      id: 'P1', label: 'Louis XIV', born: { year: 1638 }, died: { year: 1715 },
      reign: { start: { year: 1643 }, end: { year: 1715 } },
      houses: [{ id: 'H_BOURBON', label: 'House of Bourbon' }], primaryHouse: 'House of Bourbon',
      ruled: true, parents: [], children: ['P3'], partners: ['P2'],
    }],
    ['P2', {
      id: 'P2', label: 'Maria Theresa of Spain', born: { year: 1638 }, died: { year: 1683 },
      houses: [{ id: 'H_HABSBURG', label: 'House of Habsburg' }], primaryHouse: 'House of Habsburg',
      ruled: false, parents: [], children: ['P3'], partners: ['P1'],
    }],
    ['P3', {
      id: 'P3', label: 'Louis, Grand Dauphin', born: { year: 1661 }, died: { year: 1711 },
      houses: [{ id: 'H_BOURBON', label: 'House of Bourbon' }], primaryHouse: 'House of Bourbon',
      ruled: false, parents: ['P1', 'P2'], children: ['P4'], partners: [],
    }],
    ['P4', {
      id: 'P4', label: 'Philip V of Spain', born: { year: 1683 }, died: { year: 1746 },
      reign: { start: { year: 1700 }, end: { year: 1746 } },
      houses: [{ id: 'H_BOURBON_ES', label: 'Spanish House of Bourbon' }], primaryHouse: 'House of Bourbon',
      ruled: true, parents: ['P3'], children: [], partners: ['P5'],
    }],
    ['P5', {
      id: 'P5', label: 'Maria Luisa of Savoy', born: { year: 1688 }, died: { year: 1714 },
      houses: [{ id: 'H_SAVOY', label: 'House of Savoy' }], primaryHouse: 'House of Savoy',
      ruled: false, parents: [], children: [], partners: ['P4'],
    }],
    ['P6', {
      id: 'P6', label: 'Haakon VII', born: { year: 1872 }, died: { year: 1957 },
      reign: { start: { year: 1905 }, end: { year: 1957 } },
      houses: [{ id: 'H_GLUCK_DK', label: 'House of Glücksburg (Denmark)' }], primaryHouse: 'House of Glücksburg',
      ruled: true, parents: [], children: ['P7'], partners: [],
    }],
    ['P7', {
      id: 'P7', label: 'Olav V', born: { year: 1903 }, died: { year: 1991 },
      reign: { start: { year: 1957 }, end: { year: 1991 } },
      houses: [{ id: 'H_GLUCK_NO', label: 'House of Glücksburg (Norway)' }], primaryHouse: 'House of Glücksburg',
      ruled: true, parents: ['P6'], children: [], partners: [],
    }],
  ])

  const arch = buildDynastyArchipelago({ records })
  // Bourbon sub-branch & Glücksburg sub-branches merge cleanly by primaryHouse -> 4 islands
  assert.equal(arch.islands.length, 4)
  const bourbon = arch.islands.find((i) => i.label === 'House of Bourbon')
  const habsburg = arch.islands.find((i) => i.label === 'House of Habsburg')
  const savoy = arch.islands.find((i) => i.label === 'House of Savoy')
  const glucksburg = arch.islands.find((i) => i.label === 'House of Glücksburg')
  assert.ok(bourbon && habsburg && savoy && glucksburg)
  assert.equal(bourbon.memberCount, 3)
  assert.equal(bourbon.monarchCount, 2)
  assert.equal(glucksburg.memberCount, 2)
  assert.equal(glucksburg.monarchCount, 2)

  // Cross-house bridges capture Bourbon<->Habsburg (1 marriage + 1 descent) and Bourbon<->Savoy (1 marriage)
  assert.equal(arch.bridges.length, 2)
  const bh = arch.bridges.find((b) => (
    (b.fromIslandId === bourbon.id && b.toIslandId === habsburg.id)
    || (b.fromIslandId === habsburg.id && b.toIslandId === bourbon.id)
  ))
  assert.ok(bh, 'Bourbon <-> Habsburg bridge present')
  assert.equal(bh.weight, 2)
  assert.match(bh.label, /1 marriage/u)
  assert.match(bh.label, /1 descent/u)

  // Zero overlaps
  for (let a = 0; a < arch.islands.length; a += 1) {
    for (let b = a + 1; b < arch.islands.length; b += 1) {
      assert.equal(islandsOverlap(arch.islands[a], arch.islands[b]), false)
    }
  }

  // Real pack TreeRecords from Norway officeHolders also pack with zero overlaps and real cross-house bridges
  const page = officeHolders(pack, 'Q1294765', {}, 0, 40)
  const realMap = new Map(page.people.map((person) => [person.id, person]))
  const realArch = buildDynastyArchipelago({ records: realMap })
  assert.ok(realArch.islands.length >= 4)
  assert.ok(realArch.bridges.length >= 2, 'intermarried/connected Norwegian dynasties bridge cleanly')
  for (let a = 0; a < realArch.islands.length; a += 1) {
    for (let b = a + 1; b < realArch.islands.length; b += 1) {
      assert.equal(islandsOverlap(realArch.islands[a], realArch.islands[b]), false)
    }
  }
})

test('nudgeIslands glides neighboring islands aside without overlapping and never mutates inputs', () => {
  const skeleton = officeSkeleton(pack, 'Q1294765')
  const arch = buildDynastyArchipelago({ skeleton })
  const original = arch.islands.map((island) => ({ ...island }))

  // Drag island-0 directly onto island-1's position
  const targetDx = arch.islands[1].x - arch.islands[0].x
  const targetDy = arch.islands[1].y - arch.islands[0].y
  const nudged = nudgeIslands(arch.islands, arch.islands[0].id, targetDx, targetDy, 24)

  // Input untouched
  assert.deepEqual(arch.islands, original)

  // Held island sits exactly where dragged
  const held = nudged.find((island) => island.id === arch.islands[0].id)
  assert.equal(held.x, original[0].x + targetDx)
  assert.equal(held.y, original[0].y + targetDy)

  // Bumped neighbor moved politely aside
  const neighbor = nudged.find((island) => island.id === arch.islands[1].id)
  assert.ok(neighbor.x !== original[1].x || neighbor.y !== original[1].y, 'bumped island glided aside')

  // Zero overlaps across ALL islands (with >= 23.9px clearance allowing rounding)
  for (let a = 0; a < nudged.length; a += 1) {
    for (let b = a + 1; b < nudged.length; b += 1) {
      assert.equal(islandsOverlap(nudged[a], nudged[b], 23), false, `nudged islands ${a} and ${b} must not overlap`)
    }
  }

  // Dragging directly onto an island's exact center resolves deterministically too
  const exactOverlap = nudgeIslands(arch.islands.slice(0, 3), arch.islands[1].id, -(ISLAND_WIDTH + ISLAND_GUTTER_X), 0, 20)
  for (let a = 0; a < exactOverlap.length; a += 1) {
    for (let b = a + 1; b < exactOverlap.length; b += 1) {
      assert.equal(islandsOverlap(exactOverlap[a], exactOverlap[b], 19), false)
    }
  }

  // Unknown heldId returns clean copy without crashing
  const unchanged = nudgeIslands(arch.islands.slice(0, 2), 'nonexistent', 50, 50)
  assert.equal(unchanged[0].x, original[0].x)
  assert.equal(unchanged[1].x, original[1].x)

  // resolveBridgeHandles responds to repositioned islands
  assert.deepEqual(
    resolveBridgeHandles(
      { x: 0, y: 400, width: 300, height: 200 },
      { x: 0, y: 0, width: 300, height: 200 },
    ),
    { sourceHandle: 't', targetHandle: 'b' },
  )
})

test('resolveZoomTier enforces 0.30 macro and 0.60 meso semantic zoom thresholds', () => {
  assert.equal(MACRO_ZOOM_MAX, 0.3)
  assert.equal(MESO_ZOOM_MAX, 0.6)
  assert.equal(resolveZoomTier(0.08), 'macro')
  assert.equal(resolveZoomTier(0.18), 'macro')
  assert.equal(resolveZoomTier(0.299), 'macro')
  assert.equal(resolveZoomTier(0.3), 'meso')
  assert.equal(resolveZoomTier(0.45), 'meso')
  assert.equal(resolveZoomTier(0.599), 'meso')
  assert.equal(resolveZoomTier(0.6), 'micro')
  assert.equal(resolveZoomTier(1.2), 'micro')
  assert.equal(resolveZoomTier(Number.NaN), 'micro')
})

test('LineageService.officeSkeleton, study-server.mjs route, lineage-api.ts, and DynastyIslandNode.tsx are cleanly wired', async () => {
  const installed = {
    readActiveManifest: async () => ({ sourceVersion: '2026-12-28' }),
    readInstalledAsset: async () => ({ bytes: packBytes }),
  }
  const service = new LineageService(installed, {})
  const norway = await service.officeSkeleton('Q1294765')
  assert.ok(norway && norway.office.id === 'Q1294765' && norway.islands.length >= 6)

  const absent = new LineageService({ readActiveManifest: async () => null }, {})
  assert.equal(await absent.officeSkeleton('Q1294765'), null)

  const serverSource = await readFile(new URL('../server/study-server.mjs', import.meta.url), 'utf8')
  assert.match(serverSource, /route === 'office-skeleton'/)
  assert.match(serverSource, /lineageService\.officeSkeleton\(/)

  const apiSource = await readFile(new URL('../src/resources/lineage-api.ts', import.meta.url), 'utf8')
  assert.match(apiSource, /export interface OfficeSkeleton/)
  assert.match(apiSource, /export interface SkeletonHolder/)
  assert.match(apiSource, /export interface DynastyIsland/)
  assert.match(apiSource, /export interface DynastyBridge/)
  assert.match(apiSource, /export const fetchOfficeSkeleton/)
  assert.match(apiSource, /'office-skeleton'/)

  const nodeSource = await readFile(new URL('../src/components/lineage/DynastyIslandNode.tsx', import.meta.url), 'utf8')
  assert.match(nodeSource, /export function DynastyIslandNode/)
  assert.match(nodeSource, /export function DynastyBridgeEdge/)
  assert.match(nodeSource, /export const DYNASTY_ISLAND_DRAG_HANDLE/)
  assert.match(nodeSource, /HouseMark/)
  assert.match(nodeSource, /houseColour/)
  assert.match(nodeSource, /onFocusIsland/)
  for (const handleId of ['"t"', '"b"', '"l"', '"r"']) {
    assert.ok(nodeSource.includes(`id=${handleId}`), `DynastyIslandNode exposes handle ${handleId}`)
  }
})
