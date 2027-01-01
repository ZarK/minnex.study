// Tests for the pure "Simplified Forward" v2 linear-chain journey graph engine
// (src/components/atlas/world/journey-simplify.ts) and its integration into
// journeyMapData / journeyStopRoute / journeyHasLines (journey-map.ts).

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { register } from 'node:module'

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

const { buildJourney, journeyInputFromEntityJourney } = await import('../src/domain/journey.ts')
const { assembleEntityJourney, compareBibleAddresses, indexBibleRelations } = await import('../server/atlas/entity-journey.mjs')
const {
  cosBendAtB,
  estimateArrivalZoom,
  formatSimplifiedSubStopNote,
  isContainedIn,
  normalizeContainerKey,
  screenDistPx,
  selfKeysOf,
  spatialGranularity,
} = await import('../src/components/atlas/world/journey-simplify.ts')
const { fitZoom } = await import('../src/components/atlas/world/frame-camera.ts')
const { framePadding } = await import('../src/screens/atlas-map-context.ts')
const {
  JOURNEY_DISC_REACH,
  discsCollide,
  filterJourneyByBook,
  filterJourneyByPresence,
  formatSimplifiedSubLabel,
  journeyArrivalFrame,
  journeyCanSimplify,
  journeyFeaturesAtZoom,
  journeyHasLines,
  journeyMapAtZoom,
  journeyMapData,
  journeyQuarterZoom,
  journeyStopRoute,
  journeyTierZoom,
  resolveDefaultJourneyGraphMode,
  resolveJourneyPreviewHeading,
  simplifyJourneyGraph,
} = await import('../src/components/atlas/world/journey-map.ts')

// --- Helpers -----------------------------------------------------------------------------

function place(id, label, precision, point, extras = {}) {
  return { id: `test:${id}`, label, point, precision, kind: 'place', ...extras }
}

function makeEntityView(entries, options = {}) {
  const source = options.source ?? { kind: 'entity', entityId: 'bible:tipnr:TestPerson' }
  const title = options.title ?? 'TestPerson'
  const items = entries.map((entry, idx) => {
    const book = entry.bookId ?? 'MRK'
    const osis = entry.osis ?? `${book}.1.${idx + 1}`
    const start = `bible:osis:${osis}`
    const label = entry.label ?? `${book} 1:${idx + 1}`
    return {
      reference: { corpusId: 'bible', editionId: '', start, end: start, displayAddress: label },
      label,
    }
  })
  const located = entries.map((entry, idx) => ({
    places: entry.cluster ? entry.cluster : [entry.place],
    bookId: entry.bookId ?? 'MRK',
    bookLabel: entry.bookLabel ?? (entry.bookId ?? 'Mark'),
    presenceTier: entry.presenceTier ?? 'present',
    relationRole: entry.relationRole ?? 'located-at',
    ...(entry.seq !== undefined ? { seq: entry.seq } : { seq: idx + 1 }),
  }))
  const view = buildJourney(
    { source, title, orderLabel: 'Reading order', items, total: items.length },
    located,
    undefined,
    {
      subjectPlaces: [],
      hasVerifiedTravel: true,
      breakLinesAtBookBoundary: options.breakLinesAtBookBoundary ?? false,
    },
  )
  // Allow tests to attach multi-item indices on specific stops (e.g. merged multi-verse stops).
  if (entries.some((entry) => entry.itemIndices)) {
    return {
      ...view,
      stops: view.stops.map((stop, idx) => (
        entries[idx]?.itemIndices ? { ...stop, itemIndices: entries[idx].itemIndices } : stop
      )),
    }
  }
  return view
}

// Strict linear-chain graph invariants inside a single book:
//   - Primary numbers are exact continuous 1..M with zero gaps.
//   - Forward edges (`edgeKind === 'forward'`) form exact 1 -> 2 -> ... -> M:
//     Node 1: inDeg 0, outDeg 1 (when M >= 2); 2..M-1: inDeg 1, outDeg 1; M: inDeg 1, outDeg 0.
//   - At most ONE closing return edge (`edgeKind === 'return'`), always leaving M to some R
//     with M - R >= 3 (never adjacent, zero reciprocal pairs, zero self-loops, zero duplicates).
function assertStrictSingleBookLinearChain(g, label = 'graph') {
  const M = g.primaryCount
  assert.equal(g.nodes.length, M, `${label}: nodes.length === primaryCount`)
  assert.deepEqual(
    g.nodes.map((node) => node.primaryNumber),
    Array.from({ length: M }, (_, idx) => idx + 1),
    `${label}: primary numbers must be exact continuous 1..M`,
  )

  const forwardEdges = g.edges.filter((edge) => edge.edgeKind === 'forward')
  const returnEdges = g.edges.filter((edge) => edge.edgeKind === 'return')
  assert.equal(forwardEdges.length + returnEdges.length, g.edges.length, `${label}: every edge must carry edgeKind forward|return`)
  assert.ok(returnEdges.length <= 1, `${label}: at most 1 closing return edge per book segment`)

  const inDeg = new Map(g.nodes.map((n) => [n.primaryNumber, 0]))
  const outDeg = new Map(g.nodes.map((n) => [n.primaryNumber, 0]))
  const directed = new Set()

  assert.equal(forwardEdges.length, Math.max(0, M - 1), `${label}: forwardEdges.length must equal M - 1`)
  for (let idx = 0; idx < forwardEdges.length; idx += 1) {
    const edge = forwardEdges[idx]
    assert.equal(edge.kind, 'forward', `${label}: edge ${idx} must be forward`)
    assert.equal(edge.edgeKind, 'forward', `${label}: edge ${idx} edgeKind must be forward`)
    assert.equal(edge.fromPrimary, idx + 1, `${label}: edge ${idx} must leave ${idx + 1}`)
    assert.equal(edge.toPrimary, idx + 2, `${label}: edge ${idx} must enter ${idx + 2}`)
    const fwd = `${edge.fromPrimary}|${edge.toPrimary}`
    const rev = `${edge.toPrimary}|${edge.fromPrimary}`
    assert.equal(directed.has(fwd), false, `${label}: duplicate edge ${fwd}`)
    assert.equal(directed.has(rev), false, `${label}: reciprocal edge ${fwd}`)
    directed.add(fwd)
    outDeg.set(edge.fromPrimary, (outDeg.get(edge.fromPrimary) ?? 0) + 1)
    inDeg.set(edge.toPrimary, (inDeg.get(edge.toPrimary) ?? 0) + 1)
  }

  for (const node of g.nodes) {
    const k = node.primaryNumber
    const expectedIn = M <= 1 || k === 1 ? 0 : 1
    const expectedOut = M <= 1 || k === M ? 0 : 1
    assert.equal(inDeg.get(k), expectedIn, `${label}: node ${k} (${node.anchorPlace.name}) forward inDegree`)
    assert.equal(outDeg.get(k), expectedOut, `${label}: node ${k} (${node.anchorPlace.name}) forward outDegree`)
  }

  if (returnEdges.length === 1) {
    const ret = returnEdges[0]
    assert.equal(ret.kind, 'return', `${label}: closing return edge kind`)
    assert.equal(ret.fromPrimary, M, `${label}: return edge must leave final primary stage M`)
    assert.ok(ret.fromPrimary - ret.toPrimary >= 3, `${label}: return edge must span >= 3 primary stages`)
    const fwd = `${ret.fromPrimary}|${ret.toPrimary}`
    const rev = `${ret.toPrimary}|${ret.fromPrimary}`
    assert.equal(directed.has(fwd), false, `${label}: return edge duplicates forward edge`)
    assert.equal(directed.has(rev), false, `${label}: return edge opposes forward edge`)
    assert.ok(g.returnSummary, `${label}: returnSummary must be populated when a return edge exists`)
    assert.equal(g.returnSummary.fromPrimary, ret.fromPrimary)
    assert.equal(g.returnSummary.toPrimary, ret.toPrimary)
  } else {
    assert.equal(g.returnSummary, null, `${label}: returnSummary must be null when no return edge exists`)
  }
}

// Strict arrival-zoom map invariants (for regional/continental journeys with S >= 40 km):
//   - Zero primary-node pairs closer than 40 px at arrZoom (actually >= 42 px).
//   - At arrZoom (and every closer zoom z >= arrZoom): exact M unbadged discs numbered 1..M
//     with zero missing integers and zero +n/-n badges.
//   - At arrZoom: exact M - 1 forward non-reciprocal arrows + 0 or 1 closing return arrow (inside a single book).
function assertArrivalZoomClean(view, label = 'map', { isSingleBook = true } = {}) {
  const g = simplifyJourneyGraph(view)
  const arrZoom = g.arrivalZoom
  const M = g.primaryCount

  for (let i = 0; i < g.nodes.length; i += 1) {
    for (let j = i + 1; j < g.nodes.length; j += 1) {
      const dist = screenDistPx(g.nodes[i].anchorPlace.point, g.nodes[j].anchorPlace.point, arrZoom)
      assert.ok(
        dist >= 40,
        `${label}: nodes ${g.nodes[i].primaryNumber} (${g.nodes[i].anchorPlace.name}) and ${g.nodes[j].primaryNumber} (${g.nodes[j].anchorPlace.name}) collide at arrZoom=${arrZoom} (${dist.toFixed(1)} px < 40 px)`,
      )
    }
  }

  const map = journeyMapData(view, { showLines: true, graphMode: 'simplified' })
  for (const z of [arrZoom, Math.min(24, arrZoom + 0.25), Math.min(24, arrZoom + 1), Math.min(24, arrZoom + 2)]) {
    const discs = journeyFeaturesAtZoom(map.markers, z)
    assert.equal(discs.length, M, `${label} @ z=${z}: expected ${M} discs, got ${discs.length}`)
    for (const disc of discs) {
      assert.equal(disc.properties.badge, '', `${label} @ z=${z}: disc ${disc.properties.label} must be unbadged`)
    }
    const shownNumbers = discs.map((d) => Number(d.properties.label)).sort((a, b) => a - b)
    assert.deepEqual(
      shownNumbers,
      Array.from({ length: M }, (_, idx) => idx + 1),
      `${label} @ z=${z}: missing integers in 1..${M}`,
    )
  }

  if (isSingleBook) {
    const arrArrows = journeyFeaturesAtZoom(map.arrows, arrZoom)
    const forwardArrows = arrArrows.filter((arrow) => arrow.properties.kind !== 'return')
    const returnArrows = arrArrows.filter((arrow) => arrow.properties.kind === 'return')
    const expectedReturnCount = g.edges.filter((edge) => edge.edgeKind === 'return').length
    assert.equal(forwardArrows.length, Math.max(0, M - 1), `${label} @ arrZoom=${arrZoom}: expected ${Math.max(0, M - 1)} forward arrows`)
    assert.equal(returnArrows.length, expectedReturnCount, `${label} @ arrZoom=${arrZoom}: expected ${expectedReturnCount} return arrows`)
    for (const arrow of arrArrows) {
      assert.equal(arrow.properties.both, false, `${label} @ arrZoom=${arrZoom}: arrow ${arrow.properties.name} must be one-way`)
    }
  }
}

// Verifies at EVERY zoom 0..24 (including coarse zoom-outs z < arrZoom and quarter-steps):
//   - Zero double-headed arrows (`both: false`, no `⇄`)
//   - Zero opposing legs between the same two discs (including between forward & return legs!)
//   - Inside a single book: forward spine has inDeg <= 1, outDeg <= 1, and at most 1 return leg.
function assertZeroReciprocalAndLinearAtAllZooms(view, selectedStops = [null], { isSingleBook = true } = {}) {
  for (const selectedStop of selectedStops) {
    const map = journeyMapData(view, { showLines: true, selectedStop, graphMode: 'simplified' })
    for (let zoom = 0; zoom <= 24; zoom += 0.5) {
      const arrows = journeyFeaturesAtZoom(map.arrows, zoom)
      const lines = journeyFeaturesAtZoom(map.lines, zoom)
      for (const arrow of arrows) {
        assert.equal(arrow.properties.both, false, `zoom ${zoom}, selected ${selectedStop}: arrow must never be double-headed (${arrow.properties.name})`)
        assert.equal(String(arrow.properties.name).includes('⇄'), false, `zoom ${zoom}, selected ${selectedStop}: arrow name has ⇄ (${arrow.properties.name})`)
      }
      for (const line of lines) {
        assert.equal(line.properties.both, false, `zoom ${zoom}, selected ${selectedStop}: line must never be double-headed (${line.properties.name})`)
        assert.equal(String(line.properties.name).includes('⇄'), false, `zoom ${zoom}, selected ${selectedStop}: line name has ⇄ (${line.properties.name})`)
      }
      // Verify no two drawn lines connect the same unordered endpoint pair in opposite directions
      // and (within a single book) every forward disc has inDeg <= 1, outDeg <= 1, and <= 1 return leg.
      const seenPairs = new Set()
      const seenLegs = new Set()
      const degIn = new Map()
      const degOut = new Map()
      let returnLegCount = 0
      for (const line of lines) {
        const legId = String(line.properties.leg)
        if (seenLegs.has(legId)) continue
        seenLegs.add(legId)
        const start = line.geometry.coordinates[0].join(',')
        const end = line.geometry.coordinates.at(-1).join(',')
        const pair = start < end ? `${start}|${end}` : `${end}|${start}`
        assert.equal(seenPairs.has(pair), false, `zoom ${zoom}, selected ${selectedStop}: opposing legs between same discs`)
        seenPairs.add(pair)
        if (isSingleBook) {
          if (line.properties.kind === 'return') {
            returnLegCount += 1
          } else {
            degOut.set(start, (degOut.get(start) ?? 0) + 1)
            degIn.set(end, (degIn.get(end) ?? 0) + 1)
          }
        }
      }
      if (isSingleBook) {
        assert.ok(returnLegCount <= 1, `zoom ${zoom}, selected ${selectedStop}: at most 1 return leg, got ${returnLegCount}`)
        for (const [pt, deg] of degOut) {
          assert.ok(deg <= 1, `zoom ${zoom}, selected ${selectedStop}: multi-outgoing forward hub (outDeg=${deg}) at ${pt}`)
        }
        for (const [pt, deg] of degIn) {
          assert.ok(deg <= 1, `zoom ${zoom}, selected ${selectedStop}: multi-incoming forward hub (inDeg=${deg}) at ${pt}`)
        }
      }
    }
  }
}

function assertNoDiscOrBadgeCollisions(map, maxZoom = 18) {
  for (let stepIdx = 0; stepIdx <= maxZoom * 4; stepIdx += 1) {
    const zoom = stepIdx / 4
    const discs = journeyFeaturesAtZoom(map.markers, zoom)
    const scale = 512 * 2 ** zoom
    const toX = (lon) => ((lon + 180) / 360) * scale
    const toY = (lat) => {
      const sine = Math.sin((lat * Math.PI) / 180)
      return (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale
    }
    for (let i = 0; i < discs.length; i += 1) {
      for (let j = i + 1; j < discs.length; j += 1) {
        const first = discs[i]
        const second = discs[j]
        let dx = toX(second.geometry.coordinates[0]) - toX(first.geometry.coordinates[0])
        if (Math.abs(dx) > scale / 2) dx -= Math.sign(dx) * scale
        const dy = toY(second.geometry.coordinates[1]) - toY(first.geometry.coordinates[1])
        const fp = (disc) => ({ halfSize: disc.properties.selected ? 20 : 14, badge: disc.properties.badge !== '' })
        assert.equal(
          discsCollide(dx, dy, fp(first), fp(second)),
          false,
          `zoom ${zoom}: ${first.properties.name} (${first.properties.label}${first.properties.badge}) collides with ${second.properties.name} (${second.properties.label}${second.properties.badge})`,
        )
      }
    }
  }
}

// Verifies chronological sub-stop order (2a, 2b, ...) and clean non-tautological notes.
function assertChronologicalCleanSubStops(view, g, label = 'sub-stops') {
  const lastSubIndexByPrimary = new Map()
  for (const stop of view.stops) {
    const ann = g.annotationByStop.get(stop.number)
    assert.ok(ann, `${label}: stop ${stop.number} must have an annotation`)
    if (ann.isPrimary) {
      assert.equal(ann.subIndex, 0)
      assert.equal(ann.displayLabel, String(ann.primaryNumber))
      assert.equal(formatSimplifiedSubStopNote(ann, stop.place?.name), null)
    } else {
      const prev = lastSubIndexByPrimary.get(ann.primaryNumber) ?? 0
      assert.equal(ann.subIndex, prev + 1, `${label}: stop ${stop.number} subIndex must be chronological`)
      lastSubIndexByPrimary.set(ann.primaryNumber, ann.subIndex)
      assert.equal(ann.displayLabel, formatSimplifiedSubLabel(ann.primaryNumber, ann.subIndex))
      const placeName = stop.place?.name ?? null
      const note = formatSimplifiedSubStopNote(ann, placeName)
      assert.ok(note && note.length > 0, `${label}: folded stop ${stop.number} must have a calm note`)
      if (placeName) {
        assert.equal(note.startsWith(`Near ${placeName} `), false, `${label}: tautological note "${note}"`)
        assert.equal(note.startsWith(`Region around ${placeName} `), false, `${label}: tautological note "${note}"`)
      }
    }
  }
}

// --- Shared coordinates (realistic Biblical & Paris sites) -------------------------------

const BETHLEHEM = place('bethlehem', 'Bethlehem', 'exact', [35.2076, 31.7043])
const JERUSALEM = place('jerusalem', 'Jerusalem', 'exact', [35.2342, 31.7767])
const BETHANY = place('bethany', 'Bethany', 'exact', [35.2559, 31.7717])
const BETHPHAGE = place('bethphage', 'Bethphage', 'exact', [35.2508, 31.7776])
const OLIVET = place('olivet', 'Mount of Olives', 'exact', [35.2457, 31.7779])
const GETHSEMANE = place('gethsemane', 'Gethsemane', 'exact', [35.2394, 31.7794])
const GOLGOTHA = place('golgotha', 'Golgotha', 'exact', [35.2298, 31.7784])
const JUDEA = place('judea', 'Judea', 'approximate', [35.2342, 31.7767])
const JERICHO = place('jericho', 'Jericho', 'exact', [35.4362, 31.8519])
const JORDAN = place('jordan', 'Jordan', 'approximate', [35.5583, 31.7614])
const NAZARETH = place('nazareth', 'Nazareth', 'exact', [35.2977, 32.7021])
const CAPERNAUM = place('capernaum', 'Capernaum', 'exact', [35.5750, 32.8811])
const GERASA = place('gerasa', 'Gerasa', 'exact', [35.8914, 32.2723])
const GALILEE = place('galilee', 'Galilee', 'approximate', [35.5270, 32.7600])
const SEA_OF_GALILEE = place('sea-of-galilee', 'Sea of Galilee', 'approximate', [35.5900, 32.8189])
const TYRE = place('tyre', 'Tyre', 'exact', [35.1961, 33.2708])
const SIDON = place('sidon', 'Sidon', 'exact', [35.3719, 33.5610])
const DECAPOLIS = place('decapolis', 'Decapolis', 'approximate', [35.8000, 32.7167])
const CAESAREA_PHILIPPI = place('caesarea-philippi', 'Caesarea Philippi', 'exact', [35.6933, 33.2461])
const EGYPT = place('egypt', 'Egypt', 'approximate', [31.3075, 30.1294])
const NEGEB = place('negeb', 'Negeb', 'approximate', [34.8408, 31.2447])
const NILE = place('nile', 'Nile', 'approximate', [30.3667, 31.4653])
const MOUNT_HOREB = place('mount-horeb', 'Mount Horeb', 'exact', [33.9733, 28.5397])
const TABERAH = place('taberah', 'Taberah', 'approximate', [34.2754, 28.7887])
const MIDIAN = place('midian', 'Midian', 'approximate', [35.0122, 28.4947])
const KADESH = place('kadesh', 'Kadesh-barnea', 'exact', [34.4222, 30.6483])
const HEBRON = place('hebron', 'Hebron', 'exact', [35.1022, 31.5251])

// Paul in Acts (Eastern Mediterranean)
const DAMASCUS = place('damascus', 'Damascus', 'exact', [36.3064, 33.5111])
const ANTIOCH_SYRIA = place('antioch-syria', 'Antioch', 'exact', [36.1717, 36.2267])
const GALATIA = place('galatia', 'Galatia', 'approximate', [32.9833, 39.2667])
const PHRYGIA = place('phrygia', 'Phrygia', 'approximate', [31.0000, 39.0000])
const EPHESUS = place('ephesus', 'Ephesus', 'exact', [27.3407, 37.9391])
const NEAPOLIS = place('neapolis', 'Neapolis', 'exact', [24.4150, 40.9350])
const PHILIPPI = place('philippi', 'Philippi', 'exact', [24.2846, 41.0121])
const BEREA = place('berea', 'Berea', 'exact', [22.2000, 40.5183])
const ATHENS = place('athens', 'Athens', 'exact', [23.7267, 37.9719])
const CRETE = place('crete', 'Crete', 'approximate', [24.8933, 35.3097])
const ADRIATIC_SEA = place('adriatic-sea', 'Adriatic Sea', 'approximate', [19.0000, 38.0000])
const MALTA = place('malta', 'Malta', 'approximate', [14.4117, 35.9335])
const SYRACUSE = place('syracuse', 'Syracuse', 'exact', [15.2931, 37.0639])
const RHEGIUM = place('rhegium', 'Rhegium', 'exact', [15.6441, 38.1088])
const ROME = place('rome', 'Rome', 'exact', [12.4852, 41.8922])
const NAPLES = place('naples', 'Naples', 'exact', [14.2681, 40.8518])
const MILAN = place('milan', 'Milan', 'exact', [9.1900, 45.4642])
const MARSEILLE = place('marseille', 'Marseille', 'exact', [5.3698, 43.2965])
const ICONIUM = place('iconium', 'Iconium', 'exact', [32.4923, 37.8722])
const LYSTRA = place('lystra', 'Lystra', 'exact', [32.3384, 37.6017])
const DERBE = place('derbe', 'Derbe', 'exact', [33.3615, 37.3486])
const ANTIOCH_PISIDIA = place('antioch-pisidia', 'Antioch in Pisidia', 'exact', [31.1892, 38.3061])

// Paris street walk (city scale < 40 km)
const PARIS = place('paris', 'Paris', 'exact', [2.35222, 48.85667])
const LOUVRE = place('louvre', 'The Louvre', 'exact', [2.33589, 48.86103])
const BASTILLE = place('bastille', 'The Bastille', 'exact', [2.36917, 48.85333])
const LUXEMBOURG = place('luxembourg', 'The Luxembourg', 'exact', [2.33750, 48.84833])
const RUE_SERVANDONI = place('rue-servandoni', 'Rue Servandoni', 'exact', [2.33473, 48.85000])
const RUE_FEROU = place('rue-ferou', 'Rue Férou', 'exact', [2.33399, 48.84980])

// Pinned authentic OpenBible place records (from open-bible-7eb18a5, data/ancient.jsonl)
// used by the real reviewed-sources/bible-relations.json integration tests below.
const PINNED_OPENBIBLE_PLACES = new Map([
  ['openbible:a012705', 'Nile', 'approximate', [30.3667, 31.4653]],
  ['openbible:a028191', 'Taberah', 'approximate', [34.275439, 28.788667]],
  ['openbible:a075d61', 'Beersheba 2', 'exact', [34.840833, 31.244722]],
  ['openbible:a0a2ca7', 'Assos', 'exact', [26.336667, 39.490556]],
  ['openbible:a0f440a', 'Galatia', 'approximate', [32.983333, 39.266667]],
  ['openbible:a112427', 'Bethlehem 1', 'exact', [35.207639, 31.704306]],
  ['openbible:a149f13', 'Judea 1', 'approximate', [35.234167, 31.776667]],
  ['openbible:a15257a', 'Jerusalem', 'exact', [35.234167, 31.776667]],
  ['openbible:a160272', 'Tyre', 'exact', [35.196111, 33.270833]],
  ['openbible:a197f19', 'Asia', 'approximate', [28.3, 38.4]],
  ['openbible:a1b6474', 'Hazeroth', 'exact', [34.421667, 28.896944]],
  ['openbible:a1c44ea', 'Salmone', 'approximate', [26.31155, 35.31603]],
  ['openbible:a1cb244', 'Negeb', 'approximate', [34.840833, 31.244722]],
  ['openbible:a1e3697', 'Syracuse', 'exact', [15.293056, 37.063889]],
  ['openbible:a1fe6e7', 'Athens', 'exact', [23.726738, 37.971851]],
  ['openbible:a231f80', 'Jericho 1', 'exact', [35.444564, 31.871719]],
  ['openbible:a2410c1', 'Elim', 'approximate', [32.915833, 29.254722]],
  ['openbible:a26aa94', 'Crete', 'approximate', [24.893333, 35.309722]],
  ['openbible:a27d0e0', 'Etham', 'exact', [31.963611, 30.5475]],
  ['openbible:a282dce', 'Samaria 2', 'approximate', [35.195, 32.276111]],
  ['openbible:a2d9bc8', 'Mysia', 'approximate', [28.5, 40]],
  ['openbible:a2e7601', 'Cyprus', 'approximate', [33, 35]],
  ['openbible:a314765', 'Paphos', 'exact', [32.404167, 34.755667]],
  ['openbible:a33910d', 'Mitylene', 'exact', [26.547048, 39.110475]],
  ['openbible:a33d53e', 'Phoenicia', 'approximate', [35.196111, 33.270833]],
  ['openbible:a3668b6', 'Lycaonia', 'approximate', [33, 38]],
  ['openbible:a398e5d', 'Cos', 'approximate', [27.110278, 36.815278]],
  ['openbible:a3d18b2', 'Red Sea 1', 'approximate', [32.377778, 30.338333]],
  ['openbible:a3f5814', 'Gerar', 'exact', [34.6065, 31.3821]],
  ['openbible:a402ee4', 'Valley of Shaveh', 'approximate', [35.24, 31.780278]],
  ['openbible:a4218ee', 'Rhodes 1', 'approximate', [28.2109, 36.4402]],
  ['openbible:a42418f', 'Gethsemane', 'exact', [35.239425, 31.779419]],
  ['openbible:a4488e9', 'Puteoli', 'exact', [14.120556, 40.826111]],
  ['openbible:a4492a0', 'Greece', 'approximate', [23.726738, 37.971851]],
  ['openbible:a49e1d0', 'Philippi', 'exact', [24.284576, 41.012072]],
  ['openbible:a4bdea7', 'Amphipolis', 'exact', [23.847209, 40.820159]],
  ['openbible:a4c2c75', 'Chios', 'approximate', [26.1375, 38.3725]],
  ['openbible:a4f35bc', 'Bethany 1', 'exact', [35.255903, 31.771661]],
  ['openbible:a513646', 'Dan', 'exact', [35.652, 33.249]],
  ['openbible:a55027d', 'Miletus', 'exact', [27.275556, 37.531111]],
  ['openbible:a559399', 'The Lord Will Provide', 'exact', [35.235556, 31.777778]],
  ['openbible:a55aded', 'Pisidia', 'approximate', [31.189167, 38.306111]],
  ['openbible:a562fcc', 'Sea of Galilee', 'approximate', [35.590033, 32.818906]],
  ['openbible:a56788c', 'Lasea', 'exact', [24.811111, 34.940556]],
  ['openbible:a57835d', 'Malta', 'approximate', [14.411732, 35.933464]],
  ['openbible:a581f0c', 'Canaan', 'approximate', [35.333333, 32.766667]],
  ['openbible:a58735e', 'Caesarea', 'exact', [34.891667, 32.5]],
  ['openbible:a5feb15', 'Ephesus', 'exact', [27.3407, 37.939125]],
  ['openbible:a62fe31', 'Berea', 'exact', [22.2, 40.518333]],
  ['openbible:a631d35', 'Golgotha', 'exact', [35.22975, 31.778444]],
  ['openbible:a63bb26', 'Rhegium', 'exact', [15.64412, 38.1088]],
  ['openbible:a64f355', 'Bethel 1', 'exact', [35.241389, 31.922778]],
  ['openbible:a656cb6', 'Beer 1', 'approximate', [35.893333, 31.571944]],
  ['openbible:a666ea0', 'Tarsus', 'exact', [34.892056, 36.913028]],
  ['openbible:a6779cd', 'Hobah', 'approximate', [36.30639, 33.511112]],
  ['openbible:a68750d', 'Samothrace', 'approximate', [25.583333, 40.45]],
  ['openbible:a69c1d4', 'Damascus', 'exact', [36.30639, 33.511112]],
  ['openbible:a69e1b8', 'Macedonia', 'approximate', [22.54, 41.6]],
  ['openbible:a6a7150', 'Neapolis', 'exact', [24.415, 40.935]],
  ['openbible:a6c704a', 'Antioch 2', 'exact', [31.189167, 38.306111]],
  ['openbible:a6cf75c', 'Ur 1', 'exact', [46.104444, 30.962222]],
  ['openbible:a6d306d', 'Seleucia', 'exact', [35.922, 36.124]],
  ['openbible:a6d9af3', 'Haran', 'exact', [39.032778, 36.864444]],
  ['openbible:a6f437a', 'Corinth', 'exact', [22.878741, 37.905785]],
  ['openbible:a7de69e', 'Gennesaret', 'approximate', [35.507222, 32.860556]],
  ['openbible:a7e13e1', 'Ai 1', 'exact', [35.261111, 31.916944]],
  ['openbible:a815d89', 'Areopagus', 'exact', [23.723611, 37.972222]],
  ['openbible:a85151a', 'Hebron', 'exact', [35.10222, 31.525087]],
  ['openbible:a890adf', 'Syria 2', 'approximate', [36.30639, 33.511112]],
  ['openbible:a91c509', 'Troas', 'exact', [26.158611, 39.751944]],
  ['openbible:a98e4d7', 'Sidon', 'exact', [35.371944, 33.560985]],
  ['openbible:a9bb03e', 'Mount Horeb', 'exact', [33.973333, 28.539722]],
  ['openbible:a9cf1e8', 'Galilee 1', 'approximate', [35.527, 32.76]],
  ['openbible:a9fc13a', 'Bethsaida 2', 'exact', [35.63096, 32.91038]],
  ['openbible:aa28709', 'Succoth 2', 'exact', [32.099, 30.5527]],
  ['openbible:aa31dd3', 'Cenchreae', 'exact', [22.996816, 37.884335]],
  ['openbible:aa401a9', 'Derbe', 'exact', [33.361453, 37.348569]],
  ['openbible:aa4b3e2', 'Myra', 'exact', [29.985278, 36.259167]],
  ['openbible:aa6b19b', 'Paran', 'approximate', [34.776667, 30.303218]],
  ['openbible:aa95188', 'Pamphylia', 'approximate', [31, 37]],
  ['openbible:aae626a', 'Fair Havens', 'exact', [24.800306, 34.929694]],
  ['openbible:aaf03fa', 'Jericho 2', 'exact', [35.436238, 31.851872]],
  ['openbible:ab20df9', 'Apollonia', 'exact', [23.469685, 40.623703]],
  ['openbible:ab793ce', 'Cnidus', 'exact', [27.375, 36.685833]],
  ['openbible:ab7bf48', 'Caesarea Philippi', 'exact', [35.693333, 33.246111]],
  ['openbible:ab8ae56', 'Phrygia', 'approximate', [31, 39]],
  ['openbible:abc2af0', 'Ptolemais', 'exact', [35.0692, 32.9214]],
  ['openbible:abfba2a', 'Mount Sinai', 'exact', [33.973333, 28.539722]],
  ['openbible:abff59d', 'Bethphage', 'exact', [35.250839, 31.777619]],
  ['openbible:ac2c4c5', 'Mount of Olives', 'exact', [35.245686, 31.777946]],
  ['openbible:ac2cef0', 'Kadesh-barnea', 'exact', [34.422222, 30.648333]],
  ['openbible:ac744c1', 'Attalia', 'exact', [30.703614, 36.881272]],
  ['openbible:ac9f98d', 'King’s Valley', 'approximate', [35.235985, 31.767198]],
  ['openbible:aca2b0a', 'Cauda', 'approximate', [24.083333, 34.833333]],
  ['openbible:aca767b', 'Moab 2', 'approximate', [35.67368, 31.84018]],
  ['openbible:acc6d8e', 'Midian', 'approximate', [35.0122, 28.4947]],
  ['openbible:acdbce0', 'Shur', 'approximate', [32.956667, 30.493333]],
  ['openbible:acf6ec0', 'Samos', 'approximate', [26.8333, 37.75]],
  ['openbible:ad14067', 'Magadan', 'exact', [35.513552, 32.827069]],
  ['openbible:ad3970d', 'Marah', 'exact', [32.94284, 29.34604]],
  ['openbible:ad63819', 'Cilicia', 'approximate', [34.892056, 36.913028]],
  ['openbible:ad8027f', 'Mount Hor 1', 'exact', [35.056872, 30.832057]],
  ['openbible:ada6b64', 'Gerasa', 'exact', [35.891397, 32.272281]],
  ['openbible:adc77fb', 'Adriatic Sea', 'approximate', [19, 38]],
  ['openbible:ade301b', 'Patara', 'exact', [29.314167, 36.260278]],
  ['openbible:adf74d4', 'Shechem', 'exact', [35.281944, 32.213611]],
  ['openbible:ae00861', 'Machpelah', 'exact', [35.110758, 31.524672]],
  ['openbible:ae41ab4', 'Antioch 1', 'exact', [36.171743, 36.226691]],
  ['openbible:ae425aa', 'Iconium', 'exact', [32.492331, 37.872202]],
  ['openbible:ae50cf1', 'Wilderness of Sinai', 'approximate', [33.973333, 28.539722]],
  ['openbible:ae686c9', 'Jordan', 'approximate', [35.558333, 31.761389]],
  ['openbible:ae733a2', 'Decapolis', 'approximate', [35.8, 32.716667]],
  ['openbible:ae8d09d', 'Dalmanutha', 'exact', [35.513552, 32.827069]],
  ['openbible:aeb9e97', 'Mamre', 'exact', [35.105336, 31.556536]],
  ['openbible:af0719d', 'Lystra', 'exact', [32.3384, 37.6017]],
  ['openbible:af2161c', 'Capernaum', 'exact', [35.575, 32.881111]],
  ['openbible:af301ca', 'Egypt', 'approximate', [31.3075, 30.129444]],
  ['openbible:af5884f', 'Nazareth', 'exact', [35.29769, 32.70214]],
  ['openbible:afa863b', 'Salamis', 'exact', [33.901944, 35.184944]],
  ['openbible:afa9d8e', 'Thessalonica', 'exact', [22.945767, 40.637771]],
  ['openbible:afc8e7a', 'Rome', 'exact', [12.4852, 41.8922]],
  ['openbible:afed46a', 'Gadara', 'exact', [35.679352, 32.655998]],
  ['openbible:aff04b8', 'Perga', 'exact', [30.853686, 36.960353]],
].map(([id, label, precision, point]) => [
  id,
  {
    id,
    key: id.slice('openbible:'.length),
    label,
    kind: 'place',
    geometry: {
      kind: precision === 'exact' ? 'point' : 'approximate',
      coordinates: point,
    },
  },
]))

let cachedBibleRelationsIndex = null
async function loadRealBibleJourney(entityId, label, bookId) {
  if (!cachedBibleRelationsIndex) {
    const raw = JSON.parse(await readFile(new URL('../reviewed-sources/bible-relations.json', import.meta.url), 'utf8'))
    cachedBibleRelationsIndex = indexBibleRelations(raw)
  }
  const personMap = cachedBibleRelationsIndex.forPerson(entityId)
  const units = [...personMap.keys()]
    .filter((osis) => !bookId || osis.startsWith(`bible:osis:${bookId}.`))
    .sort(compareBibleAddresses)
  const references = units.map((osis) => ({
    address: osis,
    displayAddress: osis.slice('bible:osis:'.length),
  }))
  const placesByAddress = new Map()
  for (const ref of references) {
    const rels = personMap.get(ref.address) ?? []
    const uniqueIds = [...new Set(rels.map((rel) => rel.place))]
    placesByAddress.set(
      ref.address,
      uniqueIds.map((id) => PINNED_OPENBIBLE_PLACES.get(id)).filter(Boolean),
    )
  }
  const payload = assembleEntityJourney({
    entity: {
      id: entityId,
      key: entityId.split(':').slice(2).join(':'),
      label,
      kind: 'person',
      corpusId: 'bible',
      workId: 'bible',
    },
    era: null,
    setting: null,
    subjectPlaces: [],
    references,
    datedEvents: [],
    placesByAddress,
    unitsByAddress: new Map(),
    paratextBooks: new Set(),
    relationsIndex: null,
    bibleRelations: cachedBibleRelationsIndex,
    editionId: 'ebible-engbsb',
    includeParatext: false,
  })
  let view = buildJourney(journeyInputFromEntityJourney(entityId, payload))
  view = filterJourneyByPresence(view, 'present')
  if (bookId) view = filterJourneyByBook(view, bookId)
  return view
}

// --- Contract & Helper Tests -------------------------------------------------------------

test('formatSimplifiedSubLabel formats bijective base-26 labels ("2", "2a".."2z", "2aa".."2ba")', () => {
  assert.equal(formatSimplifiedSubLabel(2, 0), '2')
  assert.equal(formatSimplifiedSubLabel(2, -1), '2')
  assert.equal(formatSimplifiedSubLabel(2, 1), '2a')
  assert.equal(formatSimplifiedSubLabel(2, 2), '2b')
  assert.equal(formatSimplifiedSubLabel(12, 14), '12n')
  assert.equal(formatSimplifiedSubLabel(2, 26), '2z')
  assert.equal(formatSimplifiedSubLabel(2, 27), '2aa')
  assert.equal(formatSimplifiedSubLabel(2, 28), '2ab')
  assert.equal(formatSimplifiedSubLabel(2, 52), '2az')
  assert.equal(formatSimplifiedSubLabel(2, 53), '2ba')
})

test('estimateArrivalZoom and screenDistPx match overview framing across scales and the antimeridian', () => {
  // Single point / empty -> capped at 10.
  assert.equal(estimateArrivalZoom([]), 10)
  assert.equal(estimateArrivalZoom([JERUSALEM.point]), 10)
  // Conservative quarter-step arrival zoom: Paul Mediterranean span (~24° lon) -> z=4;
  // Galilee/Judea span (~1.8° lat, raw ~7.62) -> z=7.25.
  assert.equal(estimateArrivalZoom([JERUSALEM.point, DAMASCUS.point, ROME.point]), 4)
  assert.equal(estimateArrivalZoom([NAZARETH.point, JORDAN.point, SIDON.point, JERUSALEM.point]), 7.25)
  // Antimeridian pair (2° apart across 180°) frames tightly, not world-wide.
  const pacificZoom = estimateArrivalZoom([[179, -18], [-179, -18]])
  assert.ok(pacificZoom >= 7 && pacificZoom <= 10, `expected tight Pacific zoom, got ${pacificZoom}`)
  assert.ok(screenDistPx([179, 0], [-179, 0], 4) < 50, 'antimeridian screen distance takes the short way round')
})

test('resolveDefaultJourneyGraphMode and journeyCanSimplify follow source kind and simplification state', () => {
  const simpleChain = makeEntityView([
    { place: JERUSALEM },
    { place: NAZARETH },
    { place: DAMASCUS },
  ])
  assert.equal(resolveDefaultJourneyGraphMode(simpleChain), 'simplified')
  assert.equal(resolveDefaultJourneyGraphMode(null), 'full')
  assert.equal(resolveDefaultJourneyGraphMode({ ...simpleChain, source: { kind: 'note', noteId: 'n1' } }), 'full')
  assert.equal(resolveDefaultJourneyGraphMode({ ...simpleChain, source: { kind: 'folder', folderId: 'f1' } }), 'full')
  assert.equal(resolveDefaultJourneyGraphMode({ ...simpleChain, source: { kind: 'passage', corpusId: 'bible', address: 'bible:osis:MRK.1.9' } }), 'full')
  assert.equal(resolveDefaultJourneyGraphMode({ ...simpleChain, source: { kind: 'search', query: 'Galilee' } }), 'full')

  // No folds, no dropped edges -> journeyCanSimplify is false.
  assert.equal(journeyCanSimplify(null), false)
  assert.equal(journeyCanSimplify({ ...simpleChain, stops: [] }), false)
  assert.equal(journeyCanSimplify(simpleChain), false)

  // Adding a revisit -> folds stop & drops back-edge -> journeyCanSimplify is true.
  const withRevisit = makeEntityView([
    { place: JERUSALEM },
    { place: NAZARETH },
    { place: JERUSALEM },
  ])
  assert.equal(journeyCanSimplify(withRevisit), true)
})

test('cosBendAtB uses cos(lat)-scaled local tangent plane (+1 hairpin, -1 straight, 0 right angle)', () => {
  assert.ok(Math.abs(cosBendAtB([0, 30], [1, 30], [2, 30]) - (-1)) < 1e-9, 'straight forward = -1')
  assert.ok(Math.abs(cosBendAtB([0, 30], [1, 30], [0.2, 30]) - 1) < 1e-9, '180° hairpin = +1')
  assert.ok(Math.abs(cosBendAtB([0, 60], [1, 60], [1, 61])) < 1e-9, '90° turn = 0')
  assert.ok(Math.abs(cosBendAtB([179, 0], [-179, 0], [-177, 0]) - (-1)) < 1e-9, 'straight across antimeridian = -1')
  assert.equal(cosBendAtB([10, 20], [10, 20], [11, 20]), 0)
})

// --- Rule 1: City Scale vs Arrival-Zoom-Safe Stage Spacing -------------------------------

test('Rule 1: city-scale street walks (S < 40 km) keep distinct streets separate while folding revisits into a strict linear chain', () => {
  const parisWalk = makeEntityView([
    { place: PARIS },
    { place: LUXEMBOURG },
    { place: PARIS },
    { place: LOUVRE },
    { place: RUE_SERVANDONI },
    { place: RUE_FEROU },
    { place: BASTILLE },
  ], { title: 'd’Artagnan' })

  const g = simplifyJourneyGraph(parisWalk)
  assert.equal(g.primaryCount, 6)
  assert.equal(g.foldedStopCount, 1)
  assert.equal(g.droppedEdgeCount, 1)
  assert.equal(g.hasSimplification, true)
  assert.deepEqual(
    g.nodes.map((node) => [node.primaryNumber, node.anchorPlace.name]),
    [
      [1, 'Paris'],
      [2, 'The Luxembourg'],
      [3, 'The Louvre'],
      [4, 'Rue Servandoni'],
      [5, 'Rue Férou'],
      [6, 'The Bastille'],
    ],
  )
  assert.deepEqual(
    g.annotations.map((ann) => [ann.stopNumber, ann.displayLabel, ann.subReason]),
    [
      [1, '1', null],
      [2, '2', null],
      [3, '1a', 'revisit'],
      [4, '3', null],
      [5, '4', null],
      [6, '5', null],
      [7, '6', null],
    ],
  )
  assertStrictSingleBookLinearChain(g, 'parisWalk')
  assertChronologicalCleanSubStops(parisWalk, g, 'parisWalk')
  assertZeroReciprocalAndLinearAtAllZooms(parisWalk, [null, 1, 2, 3, 7])
})

test('Rule 1: regional journeys enforce minDiscPx=46 (46*1.1 approx) at arrZoom for 0 collisions and 0 missing numbers', () => {
  const regional = makeEntityView([
    { place: JERUSALEM, relationRole: 'located-at', bookId: 'MAT' },
    { place: BETHANY, relationRole: 'located-at', bookId: 'MAT' }, // folds into Jerusalem
    { place: BETHPHAGE, relationRole: 'located-at', bookId: 'MAT' }, // folds into Jerusalem
    { place: OLIVET, relationRole: 'located-at', bookId: 'MAT' }, // folds into Jerusalem
    { place: EGYPT, relationRole: 'arrived-at', bookId: 'MAT' }, // distinct hub
    { place: CAPERNAUM, relationRole: 'arrived-at', bookId: 'MAT' }, // distinct hub
    { place: GALILEE, relationRole: 'located-at', bookId: 'MAT' }, // approx within 46*1.1 px of Capernaum
    { place: TYRE, relationRole: 'arrived-at', bookId: 'MAT' }, // distinct hub
  ])

  const g = simplifyJourneyGraph(regional)
  assert.deepEqual(
    g.nodes.map((node) => [node.primaryNumber, node.anchorPlace.name]),
    [
      [1, 'Jerusalem'],
      [2, 'Egypt'],
      [3, 'Capernaum'],
      [4, 'Tyre'],
    ],
  )
  assertStrictSingleBookLinearChain(g, 'regional')
  assertArrivalZoomClean(regional, 'regional')
  assertChronologicalCleanSubStops(regional, g, 'regional')
  assertZeroReciprocalAndLinearAtAllZooms(regional, [null, 1, 2, 5, 6, 8])
})

// --- Rule 2: Transit-Region Suppression & Critical Safeguards ----------------------------

test('Rule 2: suppresses single-passage approx transit regions between visited hubs while safeguarding Egypt, Jordan, Sinai, Adriatic Sea, and multi-verse stays', () => {
  // Transit regions (Galatia -> Phrygia) between already-visited Antioch and already-visited Ephesus
  // MUST fold into Antioch instead of minting mid-journey spikes.
  const transitSpikes = makeEntityView([
    { place: ANTIOCH_SYRIA, relationRole: 'arrived-at', bookId: 'ACT' }, // #1 Antioch
    { place: EPHESUS, relationRole: 'arrived-at', bookId: 'ACT' }, // #2 Ephesus
    { place: ANTIOCH_SYRIA, relationRole: 'arrived-at', bookId: 'ACT' }, // revisit #1
    { place: GALATIA, relationRole: 'passes-through', bookId: 'ACT' }, // transit between #1 and #2 -> fold into #1!
    { place: PHRYGIA, relationRole: 'passes-through', bookId: 'ACT' }, // transit between #1 and #2 -> fold into #1!
    { place: EPHESUS, relationRole: 'arrived-at', bookId: 'ACT' }, // revisit #2
    { place: ROME, relationRole: 'arrived-at', bookId: 'ACT' }, // #3 Rome
  ])
  const transitGraph = simplifyJourneyGraph(transitSpikes)
  assert.deepEqual(
    transitGraph.nodes.map((n) => [n.primaryNumber, n.anchorPlace.name]),
    [[1, 'Antioch'], [2, 'Ephesus'], [3, 'Rome']],
  )
  assert.equal(transitGraph.annotationByStop.get(4).isPrimary, false)
  assert.equal(transitGraph.annotationByStop.get(4).primaryNumber, 1)
  assert.equal(transitGraph.annotationByStop.get(4).subReason, 'region')
  assert.equal(transitGraph.annotationByStop.get(5).isPrimary, false)
  assert.equal(transitGraph.annotationByStop.get(5).primaryNumber, 1)
  assert.equal(transitGraph.annotationByStop.get(5).subReason, 'region')
  assertStrictSingleBookLinearChain(transitGraph, 'transitSpikes')

  // SAFEGUARD 1: Multi-verse stay (itemIndices.length > 1) MUST NOT be suppressed even between visited hubs.
  const multiVerse = makeEntityView([
    { place: ANTIOCH_SYRIA, relationRole: 'arrived-at', bookId: 'ACT' },
    { place: EPHESUS, relationRole: 'arrived-at', bookId: 'ACT' },
    { place: ANTIOCH_SYRIA, relationRole: 'arrived-at', bookId: 'ACT' },
    { place: GALATIA, relationRole: 'located-at', bookId: 'ACT', itemIndices: [3, 4] },
    { place: EPHESUS, relationRole: 'arrived-at', bookId: 'ACT' },
  ])
  assert.deepEqual(simplifyJourneyGraph(multiVerse).nodes.map((n) => n.anchorPlace.name), ['Antioch', 'Ephesus', 'Galatia'])

  // SAFEGUARD 2: Adriatic Sea (passes-through) between Crete and UNVISITED Malta MUST be preserved!
  const shipwreck = makeEntityView([
    { place: CRETE, relationRole: 'arrived-at', bookId: 'ACT' },
    { place: ADRIATIC_SEA, relationRole: 'passes-through', bookId: 'ACT' },
    { place: MALTA, relationRole: 'arrived-at', bookId: 'ACT' },
    { place: ROME, relationRole: 'arrived-at', bookId: 'ACT' },
  ])
  assert.deepEqual(
    simplifyJourneyGraph(shipwreck).nodes.map((n) => n.anchorPlace.name),
    ['Crete', 'Adriatic Sea', 'Malta', 'Rome'],
  )

  // SAFEGUARD 3: Flight to Egypt (arrived-at) MUST be preserved.
  const flightToEgypt = makeEntityView([
    { place: BETHLEHEM, relationRole: 'departed-from', bookId: 'MAT' },
    { place: EGYPT, relationRole: 'arrived-at', bookId: 'MAT' },
    { place: NAZARETH, relationRole: 'arrived-at', bookId: 'MAT' },
  ])
  assert.deepEqual(simplifyJourneyGraph(flightToEgypt).nodes.map((n) => n.anchorPlace.name), ['Bethlehem', 'Egypt', 'Nazareth'])

  // SAFEGUARD 4: Baptism at the Jordan (arrived-at) MUST be preserved.
  const baptism = makeEntityView([
    { place: NAZARETH, relationRole: 'departed-from', bookId: 'MRK' },
    { place: JORDAN, relationRole: 'arrived-at', bookId: 'MRK' },
    { place: CAPERNAUM, relationRole: 'arrived-at', bookId: 'MRK' },
  ])
  assert.deepEqual(simplifyJourneyGraph(baptism).nodes.map((n) => n.anchorPlace.name), ['Nazareth', 'Jordan', 'Capernaum'])

  // SAFEGUARD 5: Abraham in Egypt A -> B[approx, located-at] -> A excursion MUST be preserved!
  const abrahamEgypt = makeEntityView([
    { place: NEGEB, relationRole: 'departed-from', bookId: 'GEN' },
    { place: EGYPT, relationRole: 'located-at', bookId: 'GEN' },
    { place: NEGEB, relationRole: 'arrived-at', bookId: 'GEN' },
  ])
  assert.deepEqual(simplifyJourneyGraph(abrahamEgypt).nodes.map((n) => n.anchorPlace.name), ['Negeb', 'Egypt'])

  // SAFEGUARD 6: Mount Sinai / Horeb (travels-to) MUST be preserved.
  const sinaiTrip = makeEntityView([
    { place: KADESH, relationRole: 'departed-from', bookId: 'EXO' },
    { place: MOUNT_HOREB, relationRole: 'travels-to', bookId: 'EXO' },
    { place: HEBRON, relationRole: 'arrived-at', bookId: 'EXO' },
  ])
  assert.deepEqual(simplifyJourneyGraph(sinaiTrip).nodes.map((n) => n.anchorPlace.name), ['Kadesh-barnea', 'Mount Horeb', 'Hebron'])

  // Guard: single approximate stop still produces 1 primary node.
  const approxOnly = makeEntityView([{ place: EGYPT, relationRole: 'located-at' }])
  assert.equal(simplifyJourneyGraph(approxOnly).primaryCount, 1)
})

// --- Rule 3: Smart Collision-Safe Stage Anchor Naming ------------------------------------

test('Rule 3: Smart anchor naming picks Jerusalem over Judea/Bethany, keeps Jordan over Jericho, keeps Mount Horeb over Taberah, picks Philippi over Neapolis, and keeps Malta over colliding Syracuse', () => {
  // 1) Mark-style: Jordan stays Jordan (later 1-stop Jericho does NOT steal its name),
  //    Sea of Galilee -> Capernaum (initial stay exact), Judea -> Jerusalem (busiest >= 2x exact over Bethany).
  const markAnchors = makeEntityView([
    { place: NAZARETH, bookId: 'MRK', relationRole: 'departed-from' }, // #1 Nazareth
    { place: JORDAN, bookId: 'MRK', relationRole: 'arrived-at' }, // #2 Jordan (initial stay)
    { place: SEA_OF_GALILEE, bookId: 'MRK', relationRole: 'located-at' }, // #3 -> upgrades to Capernaum
    { place: CAPERNAUM, bookId: 'MRK', relationRole: 'arrived-at' }, // initial stay in #3
    { place: CAPERNAUM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: TYRE, bookId: 'MRK', relationRole: 'arrived-at' }, // #4 Tyre
    { place: SIDON, bookId: 'MRK', relationRole: 'arrived-at' }, // #5 Sidon
    { place: JUDEA, bookId: 'MRK', relationRole: 'arrived-at' }, // #6 Judea -> leaves, then Jerusalem x4 & Bethany x2
    { place: JORDAN, bookId: 'MRK', relationRole: 'passes-through' }, // revisit #2 (Jordan count=2)
    { place: JERICHO, bookId: 'MRK', relationRole: 'arrived-at' }, // later 1-stop near #2 -> MUST NOT steal Jordan!
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: BETHANY, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: BETHANY, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
  ])
  const mg = simplifyJourneyGraph(markAnchors)
  assert.deepEqual(
    mg.nodes.map((n) => [n.primaryNumber, n.anchorPlace.name]),
    [
      [1, 'Nazareth'],
      [2, 'Jordan'],
      [3, 'Capernaum'],
      [4, 'Tyre'],
      [5, 'Sidon'],
      [6, 'Jerusalem'],
    ],
  )
  assertChronologicalCleanSubStops(markAnchors, mg, 'markAnchors')

  // 2) Moses-style: Mount Horeb stays Mount Horeb (later 1-stop Taberah folds in at z=6 and does NOT steal its name).
  const mosesAnchors = makeEntityView([
    { place: MIDIAN, bookId: 'EXO', relationRole: 'arrived-at' },
    { place: MOUNT_HOREB, bookId: 'EXO', relationRole: 'arrived-at' },
    { place: NILE, bookId: 'EXO', relationRole: 'arrived-at' },
    { place: MOUNT_HOREB, bookId: 'EXO', relationRole: 'located-at' },
    { place: TABERAH, bookId: 'EXO', relationRole: 'located-at' },
    { place: KADESH, bookId: 'EXO', relationRole: 'arrived-at' },
    { place: HEBRON, bookId: 'EXO', relationRole: 'arrived-at' },
  ])
  const mog = simplifyJourneyGraph(mosesAnchors)
  assert.equal(mog.arrivalZoom, 6.25)
  assert.equal(mog.nodes[1].anchorPlace.name, 'Mount Horeb')
  assert.equal(mog.nodes.some((n) => n.anchorPlace.name === 'Taberah'), false)

  // 3) Paul-style: Philippi beats Neapolis (initial stay, 2 stops vs 1, >= 42 px clear of Berea),
  //    AND Malta stays Malta because Syracuse (31 px from Rhegium at z=4) fails >= 42 px clearance!
  const paulAnchors = makeEntityView([
    { place: JERUSALEM, bookId: 'ACT', relationRole: 'located-at' },
    { place: NEAPOLIS, bookId: 'ACT', relationRole: 'arrived-at' },
    { place: PHILIPPI, bookId: 'ACT', relationRole: 'arrived-at' },
    { place: BEREA, bookId: 'ACT', relationRole: 'arrived-at' },
    { place: PHILIPPI, bookId: 'ACT', relationRole: 'departed-from' },
    { place: MALTA, bookId: 'ACT', relationRole: 'arrived-at' },
    { place: SYRACUSE, bookId: 'ACT', relationRole: 'arrived-at' }, // ~38 px from Malta, ~31 px from Rhegium (< 42 px)
    { place: RHEGIUM, bookId: 'ACT', relationRole: 'arrived-at' },
    { place: ROME, bookId: 'ACT', relationRole: 'arrived-at' },
  ])
  const pg = simplifyJourneyGraph(paulAnchors)
  const names = pg.nodes.map((n) => n.anchorPlace.name)
  assert.ok(names.includes('Philippi'), 'Philippi must beat Neapolis')
  assert.equal(names.includes('Neapolis'), false)
  assert.ok(names.includes('Malta'), 'Malta must stay Malta when Syracuse would collide with Rhegium')
  assert.equal(names.includes('Syracuse'), false)
  assertStrictSingleBookLinearChain(pg, 'paulAnchors')
  assertArrivalZoomClean(paulAnchors, 'paulAnchors')
})

// --- Rule 4 & Map Integration: Passion Week Sub-Labels, journeyStopRoute, Coarse Zooms ---

test('Rule 4: Passion Week sub-stops run 8a..8z..8aa chronologically, zero revisit badges on map, and journeyStopRoute matches exact (k-1)->k / k->(k+1) chain', () => {
  const entries = [
    { place: NAZARETH, bookId: 'MRK', relationRole: 'departed-from' }, // #1
    { place: JORDAN, bookId: 'MRK', relationRole: 'arrived-at' }, // #2
    { place: SEA_OF_GALILEE, bookId: 'MRK', relationRole: 'located-at' }, // #3 -> Capernaum
    { place: CAPERNAUM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: GERASA, bookId: 'MRK', relationRole: 'arrived-at' }, // #4
    { place: TYRE, bookId: 'MRK', relationRole: 'arrived-at' }, // #5
    { place: SIDON, bookId: 'MRK', relationRole: 'arrived-at' }, // #6
    { place: CAESAREA_PHILIPPI, bookId: 'MRK', relationRole: 'arrived-at' }, // #7
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' }, // #8 (stop #9)
    // 28 folded Passion Week stops -> 8a..8z, 8aa, 8ab
    ...Array.from({ length: 28 }, (_, idx) => ({
      place: idx % 3 === 0 ? BETHANY : idx % 3 === 1 ? OLIVET : JERUSALEM,
      bookId: 'MRK',
      relationRole: 'located-at',
    })),
  ]

  const view = makeEntityView(entries, { title: 'Jesus' })
  const g = simplifyJourneyGraph(view)
  assertStrictSingleBookLinearChain(g, 'passionWeek')
  assertArrivalZoomClean(view, 'passionWeek')
  assertChronologicalCleanSubStops(view, g, 'passionWeek')

  const jerLabels = g.annotations
    .filter((ann) => ann.primaryNumber === 8)
    .map((ann) => ann.displayLabel)
  assert.equal(jerLabels.length, 29)
  assert.equal(jerLabels[0], '8')
  assert.equal(jerLabels[1], '8a')
  assert.equal(jerLabels[26], '8z')
  assert.equal(jerLabels[27], '8aa')
  assert.equal(jerLabels[28], '8ab')

  // Selecting folded sub-stop 8a (stop #10, Bethany) highlights Jerusalem (#8) and ONLY the
  // single chain link 7 -> 8 (Caesarea Philippi -> Jerusalem)!
  const selectedMap = journeyMapData(view, { showLines: true, selectedStop: 10, graphMode: 'simplified' })
  const selectedDisc = journeyFeaturesAtZoom(selectedMap.markers, g.arrivalZoom).find((d) => d.properties.selected)
  assert.ok(selectedDisc)
  assert.equal(selectedDisc.properties.label, '8')
  assert.equal(selectedDisc.properties.badge, '')
  assert.equal(selectedDisc.properties.firstStop, 10)
  const selectedArrows = journeyFeaturesAtZoom(selectedMap.arrows, g.arrivalZoom)
  assert.equal(selectedArrows.length, 1)
  assert.equal(selectedArrows[0].properties.name, 'Caesarea Philippi → Jerusalem')
  assert.equal(selectedArrows[0].properties.both, false)

  // journeyStopRoute returns exact previous/next chain links for first, interior, and last stops!
  assert.deepEqual(journeyStopRoute(view, 1, { graphMode: 'simplified' }), {
    previous: null,
    next: { stop: 2, name: 'Jordan' },
    legs: [{ name: 'Nazareth → Jordan', trips: 1, otherWay: 0 }],
  })
  assert.deepEqual(journeyStopRoute(view, 6, { graphMode: 'simplified' }), {
    previous: { stop: 5, name: 'Gerasa' },
    next: { stop: 7, name: 'Sidon' },
    legs: [
      { name: 'Gerasa → Tyre', trips: 1, otherWay: 0 },
      { name: 'Tyre → Sidon', trips: 1, otherWay: 0 },
    ],
  })
  assert.deepEqual(journeyStopRoute(view, 10, { graphMode: 'simplified' }), {
    previous: { stop: 8, name: 'Caesarea Philippi' },
    next: null,
    legs: [{ name: 'Caesarea Philippi → Jerusalem', trips: 1, otherWay: 0 }],
  })

  assertZeroReciprocalAndLinearAtAllZooms(view, [null, 1, 6, 9, 10])
  assertNoDiscOrBadgeCollisions(journeyMapData(view, { showLines: true, graphMode: 'simplified' }))
})

test('Rule 4 (coarse zooms z < arrZoom): ASCII hyphen range badges, non-contiguous +n badges, and zero dead-ends / hubs / back-arrows when discs collapse', () => {
  // Five far-apart primary cities (so all 5 stay separate at arrival zoom z=3), which collapse
  // at very coarse zoom z=0..2:
  //   1: Rome -> 2: Jerusalem -> 3: Milan -> 4: Athens -> 5: Marseille
  // At z=2, Rome (#1) and Milan (#3) collapse onto Disc A (non-contiguous: "1" + "+1"),
  // while Jerusalem (#2) is Disc B, Athens (#4) is Disc C, Marseille (#5) is Disc D.
  // The coarse disc chain MUST be strictly A -> B -> C -> D (ZERO dead-end at B, ZERO
  // multi-outgoing hub at A, ZERO back-arrow B -> A, ZERO ⇄)!
  const coarseChain = makeEntityView([
    { place: ROME }, // #1
    { place: JERUSALEM }, // #2
    { place: MILAN }, // #3 (~475 km from Rome; at z=3 ~68 px apart -> separate primary!)
    { place: ATHENS }, // #4
    { place: MARSEILLE }, // #5
  ])
  const cg = simplifyJourneyGraph(coarseChain)
  assertStrictSingleBookLinearChain(cg, 'coarseChain')
  assertArrivalZoomClean(coarseChain, 'coarseChain')
  assertZeroReciprocalAndLinearAtAllZooms(coarseChain, [null, 1, 2, 3, 4, 5])

  const coarseMap = journeyMapData(coarseChain, { showLines: true, graphMode: 'simplified' })
  assertNoDiscOrBadgeCollisions(coarseMap)
  // Verify Rome (#1) & Milan (#3) collapse into a non-contiguous "+1" disc at zoom 2,
  // and verify NO U+2013 en-dash ever leaks into MapLibre text fields.
  const z2Discs = journeyFeaturesAtZoom(coarseMap.markers, 2)
  const italyDisc = z2Discs.find((d) => String(d.properties.stops).includes(',1,') && String(d.properties.stops).includes(',3,'))
  assert.ok(italyDisc, 'Rome and Milan share a disc at coarse zoom 2')
  assert.equal(italyDisc.properties.label, '1')
  assert.equal(italyDisc.properties.badge, '+1')
  for (const feature of coarseMap.markers.features) {
    assert.equal(String(feature.properties.badge).includes('–'), false, 'badge must not contain U+2013 en-dash')
    assert.equal(String(feature.properties.caption).includes('–'), false, 'caption must not contain U+2013 en-dash')
  }

  // Contiguous range badge at coarse zoom: 4 distinct primary stages in chronological order
  // (Rome -> Milan -> Marseille -> Athens) that collapse at zoom 0..1 with ASCII hyphen "-4".
  const contiguousCollapse = makeEntityView([
    { place: ROME }, // #1
    { place: MILAN }, // #2
    { place: MARSEILLE }, // #3
    { place: ATHENS }, // #4
  ])
  const contMap = journeyMapData(contiguousCollapse, { showLines: true, graphMode: 'simplified' })
  const z0Discs = journeyFeaturesAtZoom(contMap.markers, 0)
  assert.equal(z0Discs.length, 1)
  assert.equal(z0Discs[0].properties.label, '1')
  assert.equal(z0Discs[0].properties.badge, '-4')
  assert.match(String(z0Discs[0].properties.caption), / · 1-4$/)
  assertNoDiscOrBadgeCollisions(contMap)
  assertZeroReciprocalAndLinearAtAllZooms(contiguousCollapse, [null, 1, 2, 3, 4])
})

test('Book boundaries, clusters, presenceFilter, places mode, and Full-mode backward compatibility', () => {
  // Multi-book boundary: MAT -> MRK must break the chain edge between books.
  const multiBook = makeEntityView([
    { place: JERUSALEM, bookId: 'MAT', bookLabel: 'Matthew' },
    { place: EGYPT, bookId: 'MAT', bookLabel: 'Matthew' },
    { place: NAZARETH, bookId: 'MRK', bookLabel: 'Mark' },
    { place: TYRE, bookId: 'MRK', bookLabel: 'Mark' },
  ], { breakLinesAtBookBoundary: true })

  const mbGraph = simplifyJourneyGraph(multiBook)
  assert.deepEqual(
    mbGraph.edges.map((e) => [e.fromPrimary, e.toPrimary, e.kind]),
    [[1, 2, 'forward'], [3, 4, 'forward']],
  )
  assert.equal(journeyHasLines(multiBook, { graphMode: 'simplified' }), true)
  assertArrivalZoomClean(multiBook, 'multiBook', { isSingleBook: false })

  // One stop per book -> zero simplified lines.
  const onePerBook = makeEntityView([
    { place: JERUSALEM, bookId: 'MAT' },
    { place: NAZARETH, bookId: 'MRK' },
  ], { breakLinesAtBookBoundary: true })
  assert.equal(journeyHasLines(onePerBook, { graphMode: 'simplified' }), false)

  // Multi-place cluster stop (Matthew 15:21 Tyre/Sidon/Galilee): picks one unvisited exact
  // representative place (Tyre) and links cleanly into the forward chain; Full mode keeps raw cluster.
  const matthewCluster = makeEntityView([
    { place: EGYPT, bookId: 'MAT', relationRole: 'arrived-at' }, // #1 Egypt (sets Matthew regional scale z=6)
    { place: CAPERNAUM, bookId: 'MAT', relationRole: 'arrived-at' }, // #2 Capernaum
    { place: GALILEE, bookId: 'MAT', relationRole: 'located-at' }, // folds into #2 Capernaum
    { cluster: [GALILEE, TYRE, SIDON], bookId: 'MAT', relationRole: 'arrived-at' }, // #3 Tyre (unvisited exact!)
    { place: JERUSALEM, bookId: 'MAT', relationRole: 'arrived-at' }, // #4 Jerusalem
  ], { title: 'Jesus' })
  const clusterGraph = simplifyJourneyGraph(matthewCluster)
  assert.deepEqual(
    clusterGraph.nodes.map((n) => [n.primaryNumber, n.anchorPlace.name]),
    [[1, 'Egypt'], [2, 'Capernaum'], [3, 'Tyre'], [4, 'Jerusalem']],
  )
  assertStrictSingleBookLinearChain(clusterGraph, 'matthewCluster')
  assertArrivalZoomClean(matthewCluster, 'matthewCluster')

  const clusterMap = journeyMapData(matthewCluster, { showLines: true, graphMode: 'simplified' })
  const arrDiscs = journeyFeaturesAtZoom(clusterMap.markers, clusterGraph.arrivalZoom)
  assert.equal(arrDiscs.filter((m) => m.properties.label === '3').length, 1)
  assert.equal(arrDiscs.find((m) => m.properties.label === '3')?.properties.placeName, 'Tyre')

  // Full mode keeps raw multi-place clusters untouched (all 3 cluster places carry stop 4).
  const fullClusterMap = journeyMapData(matthewCluster, { showLines: true, graphMode: 'full' })
  const fullDiscs = journeyFeaturesAtZoom(fullClusterMap.markers, 10)
  assert.equal(fullDiscs.filter((m) => String(m.properties.stops).includes(',4,')).length, 3)

  // Default graphMode omitted inside journeyMapData equals 'full' (preserves reciprocal ⇄ arrow!).
  const roundTrip = makeEntityView([
    { place: ROME },
    { place: JERUSALEM },
    { place: ROME },
  ])
  const defaultMap = journeyMapData(roundTrip, { showLines: true })
  const fullMap = journeyMapData(roundTrip, { showLines: true, graphMode: 'full' })
  const simplifiedMap = journeyMapData(roundTrip, { showLines: true, graphMode: 'simplified' })
  assert.equal(journeyFeaturesAtZoom(defaultMap.arrows, 4)[0].properties.both, true)
  assert.equal(journeyFeaturesAtZoom(fullMap.arrows, 4)[0].properties.both, true)
  assert.equal(journeyFeaturesAtZoom(simplifiedMap.arrows, 4)[0].properties.both, false)

  // mode: 'places' takes precedence over graphMode: 'simplified' (no lines/arrows).
  const placesMap = journeyMapData(roundTrip, { showLines: true, mode: 'places', graphMode: 'simplified' })
  assert.equal(placesMap.lines.features.length, 0)
  assert.equal(placesMap.arrows.features.length, 0)

  // presenceFilter: 'present' composes cleanly with graphMode: 'simplified'.
  const mixedPresence = makeEntityView([
    { place: JERUSALEM, presenceTier: 'present' },
    { place: ROME, presenceTier: 'mentioned' },
    { place: NAZARETH, presenceTier: 'present' },
    { place: JERUSALEM, presenceTier: 'present' },
  ])
  const presentMap = journeyMapData(mixedPresence, { showLines: true, presenceFilter: 'present', graphMode: 'simplified' })
  const presentDiscs = journeyFeaturesAtZoom(presentMap.markers, 10)
  assert.deepEqual(presentDiscs.map((d) => d.properties.placeName).sort(), ['Jerusalem', 'Nazareth'])
  assert.equal(journeyFeaturesAtZoom(presentMap.arrows, 10)[0].properties.both, false)
})

// --- Real reviewed-sources/bible-relations.json Integration Tests ------------------------

test('Real bible-relations.json: Paul in Acts produces ONE continuous 1..M forward path with 0 collisions, 0 missing numbers, 0 dead ends, and smart anchors', async () => {
  const paulActs = await loadRealBibleJourney('bible:tipnr:Paul@Act.7.58-2Pe', 'Paul', 'ACT')
  const g = simplifyJourneyGraph(paulActs)
  assertStrictSingleBookLinearChain(g, 'Paul (Acts)')
  assertArrivalZoomClean(paulActs, 'Paul (Acts)')
  assertChronologicalCleanSubStops(paulActs, g, 'Paul (Acts)')
  assertZeroReciprocalAndLinearAtAllZooms(paulActs, [null, 1, 15, 42, 60, 102, 106])
  assertNoDiscOrBadgeCollisions(journeyMapData(paulActs, { showLines: true, graphMode: 'simplified' }))

  const names = g.nodes.map((n) => n.anchorPlace.name)
  assert.deepEqual(names, [
    'Jerusalem',
    'Damascus',
    'Antioch',
    'Salamis',
    'Perga',
    'Derbe',
    'Mysia',
    'Troas',
    'Philippi',
    'Berea',
    'Athens',
    'Ephesus',
    'Salmone',
    'Cauda',
    'Adriatic Sea',
    'Malta',
    'Rhegium',
    'Puteoli',
    'Rome',
  ])
  // Transit regions (Phoenicia, Samaria, Syria, Cilicia, Galatia, Phrygia, Asia) never spike as primary nodes.
  for (const transit of ['Phoenicia', 'Samaria', 'Syria', 'Cilicia', 'Galatia', 'Phrygia', 'Asia', 'Neapolis', 'Syracuse']) {
    assert.equal(names.includes(transit), false, `Paul (Acts) should not mint primary node for ${transit}`)
  }
  assert.equal(g.returnSummary, null, 'Paul ending in Rome emits zero closing return arc')
})

test('Real bible-relations.json: Jesus in Mark produces exact 1..9 continuous path with Jordan, Capernaum, and Jerusalem anchors, 0 collisions, and 0 return arc', async () => {
  const jesusMark = await loadRealBibleJourney('bible:tipnr:Jesus@Isa.7.14-Rev', 'Jesus', 'MRK')
  const g = simplifyJourneyGraph(jesusMark)
  assertStrictSingleBookLinearChain(g, 'Jesus (Mark)')
  assertArrivalZoomClean(jesusMark, 'Jesus (Mark)')
  assertChronologicalCleanSubStops(jesusMark, g, 'Jesus (Mark)')
  assertZeroReciprocalAndLinearAtAllZooms(jesusMark, [null, 1, 2, 5, 22, 25])
  assertNoDiscOrBadgeCollisions(journeyMapData(jesusMark, { showLines: true, graphMode: 'simplified' }))

  assert.deepEqual(
    g.nodes.map((n) => n.anchorPlace.name),
    ['Nazareth', 'Jordan', 'Capernaum', 'Gerasa', 'Tyre', 'Sidon', 'Decapolis', 'Caesarea Philippi', 'Jerusalem'],
  )
  assert.equal(g.returnSummary, null, 'Mark ending in Jerusalem emits zero closing return arc')
})

test('Real bible-relations.json: Jesus in Matthew produces exact continuous linear chain with Egypt preserved, closing return to Jerusalem, and 0 collisions', async () => {
  const jesusMatthew = await loadRealBibleJourney('bible:tipnr:Jesus@Isa.7.14-Rev', 'Jesus', 'MAT')
  const g = simplifyJourneyGraph(jesusMatthew)
  assertStrictSingleBookLinearChain(g, 'Jesus (Matthew)')
  assertArrivalZoomClean(jesusMatthew, 'Jesus (Matthew)')
  assertChronologicalCleanSubStops(jesusMatthew, g, 'Jesus (Matthew)')
  assertZeroReciprocalAndLinearAtAllZooms(jesusMatthew, [null, 1, 2, 8, 15, 24])
  assertNoDiscOrBadgeCollisions(journeyMapData(jesusMatthew, { showLines: true, graphMode: 'simplified' }))

  assert.deepEqual(
    g.nodes.map((n) => n.anchorPlace.name),
    ['Jerusalem', 'Egypt', 'Galilee', 'Tyre', 'Caesarea Philippi'],
  )
  assert.deepEqual(g.returnSummary, {
    fromPrimary: 5,
    toPrimary: 1,
    fromName: 'Caesarea Philippi',
    toName: 'Jerusalem',
    bookId: 'MAT',
  })
})

test('Real bible-relations.json: Abraham in Genesis and Moses in Exodus/Numbers satisfy all strict linear-chain & collision-free invariants', async () => {
  const abrahamGen = await loadRealBibleJourney('bible:tipnr:Abraham@Gen.11.26-1Pe', 'Abraham', 'GEN')
  const ag = simplifyJourneyGraph(abrahamGen)
  assertStrictSingleBookLinearChain(ag, 'Abraham (Genesis)')
  assertArrivalZoomClean(abrahamGen, 'Abraham (Genesis)')
  assertChronologicalCleanSubStops(abrahamGen, ag, 'Abraham (Genesis)')
  assertZeroReciprocalAndLinearAtAllZooms(abrahamGen, [null, 1, 2, 7, 19])
  assertNoDiscOrBadgeCollisions(journeyMapData(abrahamGen, { showLines: true, graphMode: 'simplified' }))
  assert.deepEqual(
    ag.nodes.map((n) => n.anchorPlace.name),
    ['Ur', 'Haran', 'Shechem', 'Negeb', 'Egypt'],
  )
  assert.equal(ag.returnSummary, null)

  const mosesExo = await loadRealBibleJourney('bible:tipnr:Moses@Exo.2.10-Rev', 'Moses', 'EXO')
  const meg = simplifyJourneyGraph(mosesExo)
  assertStrictSingleBookLinearChain(meg, 'Moses (Exodus)')
  assertArrivalZoomClean(mosesExo, 'Moses (Exodus)')
  assertChronologicalCleanSubStops(mosesExo, meg, 'Moses (Exodus)')
  assertZeroReciprocalAndLinearAtAllZooms(mosesExo, [null, 1, 2, 4, 14])
  assert.equal(meg.nodes[1].anchorPlace.name, 'Mount Horeb')
  assert.deepEqual(
    meg.nodes.map((n) => n.anchorPlace.name),
    ['Midian', 'Mount Horeb', 'Egypt', 'Nile', 'Succoth', 'Shur', 'Marah'],
  )
  assert.deepEqual(meg.returnSummary, {
    fromPrimary: 7,
    toPrimary: 2,
    fromName: 'Marah',
    toName: 'Mount Horeb',
    bookId: 'EXO',
  })

  const mosesNum = await loadRealBibleJourney('bible:tipnr:Moses@Exo.2.10-Rev', 'Moses', 'NUM')
  const mng = simplifyJourneyGraph(mosesNum)
  assertStrictSingleBookLinearChain(mng, 'Moses (Numbers)')
  assertArrivalZoomClean(mosesNum, 'Moses (Numbers)')
  assertChronologicalCleanSubStops(mosesNum, mng, 'Moses (Numbers)')
  assertZeroReciprocalAndLinearAtAllZooms(mosesNum, [null, 1, 7, 15])
  assert.equal(mng.nodes[0].anchorPlace.name, 'Mount Sinai')
  assert.equal(mng.nodes.some((n) => n.anchorPlace.name === 'Taberah'), false)
  assert.equal(mng.returnSummary, null)
})

// --- Country/Region vs Town/Site 4 Containment Rules ------------------------------------

test('Containment helpers: normalizeContainerKey, spatialGranularity, selfKeysOf, and isContainedIn handle roles, diacritics, and cross-country isolation', () => {
  assert.equal(normalizeContainerKey('Kingdom of Norway'), 'norway')
  assert.equal(normalizeContainerKey('The Kingdom of France'), 'france')
  assert.equal(normalizeContainerKey('Land of Egypt'), 'egypt')
  assert.equal(normalizeContainerKey('Achaemenid Empire'), 'achaemenid')
  assert.equal(normalizeContainerKey('United Kingdom'), 'united kingdom')
  assert.equal(normalizeContainerKey('Béarn'), 'bearn')
  assert.equal(normalizeContainerKey('Île-de-France'), 'ile de france')
  assert.equal(normalizeContainerKey('Judea 1'), 'judea')
  assert.equal(normalizeContainerKey('territory:12'), 'territory:12')
  assert.equal(normalizeContainerKey('wikidata:Q20'), 'wikidata:q20')

  const norway = place('norway', 'Norway', 'approximate', [10.68, 59.93], {
    spatialRole: 'country',
    containerKeys: ['norway', 'territory:12', 'wikidata:Q20'],
  })
  const hordaland = place('hordaland', 'Hordaland', 'approximate', [6.0, 60.25], {
    spatialRole: 'region',
    containerKeys: ['hordaland', 'norway', 'territory:12'],
  })
  const vik = place('vik', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['norway', 'territory:12'],
  })
  const herdla = place('herdla', 'Herdla', 'exact', [4.95, 60.57], {
    spatialRole: 'island',
    containerKeys: ['hordaland', 'norway', 'territory:12'],
  })
  const icelandAsIsland = place('iceland-island', 'Iceland', 'approximate', [-18.0, 65.0], {
    spatialRole: 'island',
    containerKeys: ['iceland', 'territory:42'],
  })
  const northSea = place('north-sea', 'North Sea', 'approximate', [3.0, 56.0], {
    spatialRole: 'sea',
    containerKeys: ['norway'],
  })
  const seine = place('seine', 'Seine', 'approximate', [2.3, 48.8], {
    spatialRole: 'river',
    containerKeys: ['france'],
  })
  const legacyApprox = place('legacy-approx', 'Galilee', 'approximate', [35.5, 32.8])
  const legacyExact = place('legacy-exact', 'Capernaum', 'exact', [35.57, 32.88])

  assert.equal(spatialGranularity(norway), 2)
  assert.equal(spatialGranularity(hordaland), 1)
  assert.equal(spatialGranularity(vik), 0)
  assert.equal(spatialGranularity(herdla), 0)
  assert.equal(spatialGranularity(northSea), 0)
  assert.equal(spatialGranularity(seine), 0)
  assert.equal(spatialGranularity(icelandAsIsland), 2)
  assert.equal(spatialGranularity(legacyApprox), 1)
  assert.equal(spatialGranularity(legacyExact), 0)

  // Country contains both regions and sites; regions contain sites tagged with that region,
  // NEVER sibling sites across the rest of the parent country!
  assert.equal(isContainedIn(hordaland, norway), true)
  assert.equal(isContainedIn(vik, norway), true)
  assert.equal(isContainedIn(herdla, norway), true)
  assert.equal(isContainedIn(herdla, hordaland), true)
  assert.equal(isContainedIn(vik, hordaland), false, 'region selfKeys must not inherit parent country "norway"')
  assert.equal(isContainedIn(norway, norway), false)
  assert.equal(isContainedIn(vik, northSea), false)
  assert.equal(isContainedIn(vik, herdla), false)
  assert.deepEqual([...selfKeysOf(hordaland)], ['hordaland'])
  assert.equal(selfKeysOf(norway).has('territory:12'), true)

  // Foreign plain-name guard: overarching union/empire on a country never leaks across siblings.
  const englandWithUk = place('eng-uk', 'England', 'approximate', [-1.32, 52.07], {
    spatialRole: 'country',
    containerKeys: ['england', 'territory:100', 'united kingdom', 'territory:200', 'wikidata:Q145'],
  })
  const edinburgh = place('edinburgh', 'Edinburgh', 'exact', [-3.19, 55.95], {
    spatialRole: 'site',
    containerKeys: ['scotland', 'territory:101', 'united kingdom', 'territory:200', 'wikidata:Q145'],
  })
  const london = place('london', 'London', 'exact', [-0.13, 51.51], {
    spatialRole: 'site',
    containerKeys: ['england', 'territory:100', 'united kingdom', 'territory:200', 'wikidata:Q145'],
  })
  assert.equal(isContainedIn(london, englandWithUk), true)
  assert.equal(isContainedIn(edinburgh, englandWithUk), false)

  // Opaque territory/wikidata key matching works on countries without conflicting plain names.
  const norwayOpaque = place('nor-opaque', 'Norway', 'approximate', [10.68, 59.93], {
    spatialRole: 'country',
    containerKeys: ['territory:12'],
  })
  const vikOpaque = place('vik-opaque', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['territory:12'],
  })
  assert.equal(isContainedIn(vikOpaque, norwayOpaque), true)
})

test('Containment Rules 1-4 (Egill’s Saga): eliminates Norway/Denmark/Iceland centroid spikes, preserves Courland/Flanders/England honestly, and tracks most-recent country return', () => {
  const BORG = place('borg', 'Borg', 'exact', [-21.9154, 64.5615], {
    spatialRole: 'site',
    containerKeys: ['iceland', 'territory:iceland'],
  })
  const HORDALAND = place('hordaland', 'Hordaland', 'approximate', [6.0, 60.25], {
    spatialRole: 'region',
    containerKeys: ['hordaland', 'norway', 'territory:norway'],
  })
  const SOGN = place('sogn', 'Sogn', 'approximate', [6.8, 61.1833], {
    spatialRole: 'region',
    containerKeys: ['sogn', 'norway', 'territory:norway'],
  })
  const NORWAY = place('norway', 'Norway', 'approximate', [8.5, 61.5], {
    spatialRole: 'country',
    containerKeys: ['norway', 'territory:norway'],
  })
  const COURLAND = place('courland', 'Courland', 'approximate', [22.0, 57.0], {
    spatialRole: 'region',
    containerKeys: ['courland', 'latvia'],
  })
  const DENMARK = place('denmark', 'Denmark', 'approximate', [10.0, 56.0], {
    spatialRole: 'country',
    containerKeys: ['denmark', 'territory:denmark'],
  })
  const VIK = place('vik', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['norway', 'territory:norway'],
  })
  const JUTLAND = place('jutland', 'Jutland', 'approximate', [9.2011, 55.6296], {
    spatialRole: 'region',
    containerKeys: ['jutland', 'denmark', 'territory:denmark'],
  })
  const FLANDERS = place('flanders', 'Flanders', 'approximate', [3.72, 51.06], {
    spatialRole: 'country',
    containerKeys: ['flanders'],
  })
  const ENGLAND = place('england', 'England', 'approximate', [-1.3167, 52.0667], {
    spatialRole: 'country',
    containerKeys: ['england'],
  })
  const ICELAND = place('iceland', 'Iceland', 'approximate', [-18.0, 65.0], {
    spatialRole: 'country',
    containerKeys: ['iceland', 'territory:iceland'],
  })
  const HERDLA = place('herdla', 'Herdla', 'exact', [4.95, 60.5667], {
    spatialRole: 'island',
    containerKeys: ['hordaland', 'norway', 'territory:norway'],
  })

  const egil = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' }, // 1 -> #1 Borg
    { place: HORDALAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 2 -> #2 Hordaland
    { place: SOGN, bookId: 'EGIL', relationRole: 'located-at' }, // 3 -> 2a (near Hordaland)
    { place: NORWAY, bookId: 'EGIL', relationRole: 'located-at' }, // 4 -> 2b Rule 1: In Norway (stop 2)
    { place: COURLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 5 -> #3 Courland (Rule 4)
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' }, // 6 -> #4 Vik
    { place: DENMARK, bookId: 'EGIL', relationRole: 'travels-to' }, // 7 -> 5a Rule 2 (immediately before Jutland): In Denmark (stop 5)
    { place: JUTLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 8 -> #5 Jutland
    { place: FLANDERS, bookId: 'EGIL', relationRole: 'arrived-at' }, // 9 -> #6 Flanders (Rule 4)
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 10 -> #7 England (Rule 4)
    { place: ICELAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 11 -> 1a Rule 3: Returned to Iceland (last stop: Borg, stop 1)
    { place: NORWAY, bookId: 'EGIL', relationRole: 'travels-to' }, // 12 -> 2c Rule 2->existing: Returned to Norway (last stop: Hordaland, stop 2)
    { place: HERDLA, bookId: 'EGIL', relationRole: 'arrived-at' }, // 13 -> 2d (near Hordaland)
  ], { title: 'Egill' })

  const g = simplifyJourneyGraph(egil)
  const names = g.nodes.map((n) => n.anchorPlace.name)
  assert.deepEqual(names, ['Borg', 'Hordaland', 'Courland', 'Vik', 'Jutland', 'Flanders', 'England'])
  for (const spiked of ['Norway', 'Denmark', 'Iceland']) {
    assert.equal(names.includes(spiked), false, `Egill must never spike to ${spiked} centroid`)
  }
  assert.ok(names.includes('Courland') && names.includes('Flanders') && names.includes('England'))

  // Verify exact containment annotations, matchedContainerName, and honest list notes.
  const stop4 = g.annotationByStop.get(4) // Norway while in Hordaland/Sogn (Rule 1)
  assert.equal(stop4.isPrimary, false)
  assert.equal(stop4.primaryNumber, 2)
  assert.equal(stop4.subReason, 'container')
  assert.equal(stop4.matchedContainerName, 'Norway')
  assert.equal(formatSimplifiedSubStopNote(stop4, 'Norway'), 'In Norway (stop 2)')

  const stop7 = g.annotationByStop.get(7) // Denmark snapped forward to immediately following Jutland (Rule 2)
  assert.equal(stop7.isPrimary, false)
  assert.equal(stop7.primaryNumber, 5)
  assert.equal(stop7.subReason, 'container')
  assert.equal(stop7.matchedContainerName, 'Denmark')
  assert.equal(formatSimplifiedSubStopNote(stop7, 'Denmark'), 'In Denmark (stop 5)')

  const stop11 = g.annotationByStop.get(11) // Iceland return to Borg (Rule 3)
  assert.equal(stop11.isPrimary, false)
  assert.equal(stop11.primaryNumber, 1)
  assert.equal(stop11.subReason, 'container-return')
  assert.equal(stop11.matchedContainerName, 'Iceland')
  assert.equal(formatSimplifiedSubStopNote(stop11, 'Iceland'), 'Returned to Iceland (last stop: Borg, stop 1)')

  const stop12 = g.annotationByStop.get(12) // Norway return before Herdla -> Hordaland (#2)
  assert.equal(stop12.isPrimary, false)
  assert.equal(stop12.primaryNumber, 2)
  assert.equal(stop12.subReason, 'container-return')
  assert.equal(stop12.matchedContainerName, 'Norway')
  assert.equal(formatSimplifiedSubStopNote(stop12, 'Norway'), 'Returned to Norway (last stop: Hordaland, stop 2)')

  assertStrictSingleBookLinearChain(g, 'Egill')
  assertArrivalZoomClean(egil, 'Egill')
  assertChronologicalCleanSubStops(egil, g, 'Egill')
  assertZeroReciprocalAndLinearAtAllZooms(egil, [null, 1, 4, 7, 11, 12, 13])
  assertNoDiscOrBadgeCollisions(journeyMapData(egil, { showLines: true, graphMode: 'simplified' }))

  // Rule 3 standalone country return (no Herdla following): must fold into the MOST RECENTLY
  // active primary stop in Norway (Vik #4, NOT earlier Hordaland #2) with honest note!
  const egilBareNorwayReturn = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: HORDALAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: COURLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: NORWAY, bookId: 'EGIL', relationRole: 'arrived-at' }, // bare return -> Vik (#4)!
  ], { title: 'Egill' })
  const bg = simplifyJourneyGraph(egilBareNorwayReturn)
  assert.deepEqual(bg.nodes.map((n) => n.anchorPlace.name), ['Borg', 'Hordaland', 'Courland', 'Vik', 'England'])
  const bareReturn = bg.annotationByStop.get(6)
  assert.equal(bareReturn.isPrimary, false)
  assert.equal(bareReturn.primaryNumber, 4)
  assert.equal(bareReturn.subReason, 'container-return')
  assert.equal(formatSimplifiedSubStopNote(bareReturn, 'Norway'), 'Returned to Norway (last stop: Vik, stop 4)')

  // Real promoted P10 pack tagging: Iceland marked spatialRole='island' with 'iceland' in
  // containerKeys still avoids central-Iceland spikes when returning from England!
  const ICELAND_ISLAND = place('iceland-p10', 'Iceland', 'approximate', [-18.0, 65.0], {
    spatialRole: 'island',
    containerKeys: ['iceland', 'territory:iceland'],
  })
  const egilIslandIceland = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: HORDALAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: ICELAND_ISLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
  ], { title: 'Egill' })
  const ig = simplifyJourneyGraph(egilIslandIceland)
  assert.deepEqual(ig.nodes.map((n) => n.anchorPlace.name), ['Borg', 'Hordaland', 'England'])
  assert.equal(ig.annotationByStop.get(4).subReason, 'container-return')
  assert.equal(formatSimplifiedSubStopNote(ig.annotationByStop.get(4), 'Iceland'), 'Returned to Iceland (last stop: Borg, stop 1)')
})

test('Containment Rules 1-4 (d’Artagnan): eliminates central-France and central-England spikes while preserving crisp linear route', () => {
  const TARBES = place('tarbes', 'Tarbes', 'exact', [0.0744, 43.2328], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })
  const PARIS_FR = place('paris-fr', 'Paris', 'exact', [2.3522, 48.8567], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })
  const LOUVRE_FR = place('louvre-fr', 'The Louvre', 'exact', [2.3359, 48.8610], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })
  const FRANCE = place('france', 'France', 'approximate', [2.0, 47.0], {
    spatialRole: 'country',
    containerKeys: ['france', 'territory:fr'],
  })
  const CHANTILLY = place('chantilly', 'Chantilly', 'exact', [2.4608, 49.1869], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })
  const ENGLAND = place('england-3m', 'England', 'approximate', [-1.3167, 52.0667], {
    spatialRole: 'country',
    containerKeys: ['england', 'territory:eng'],
  })
  const LONDON = place('london', 'London', 'exact', [-0.1275, 51.5072], {
    spatialRole: 'site',
    containerKeys: ['england', 'territory:eng'],
  })
  const LA_ROCHELLE = place('la-rochelle', 'La Rochelle', 'exact', [-1.1514, 46.1594], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })
  const BASTILLE_FR = place('bastille-fr', 'The Bastille', 'exact', [2.3692, 48.8533], {
    spatialRole: 'site',
    containerKeys: ['france', 'territory:fr'],
  })

  const dartagnan = makeEntityView([
    { place: TARBES, bookId: '3M', relationRole: 'departed-from' }, // 1 -> #1 Tarbes
    { place: PARIS_FR, bookId: '3M', relationRole: 'arrived-at' }, // 2 -> #2 Paris
    { place: LOUVRE_FR, bookId: '3M', relationRole: 'located-at' }, // 3 -> 2a Near Paris
    { place: FRANCE, bookId: '3M', relationRole: 'located-at' }, // 4 -> 2b Rule 1: In France (stop 2)
    { place: CHANTILLY, bookId: '3M', relationRole: 'arrived-at' }, // 5 -> 2c Near Paris
    { place: ENGLAND, bookId: '3M', relationRole: 'travels-to' }, // 6 -> 3a Rule 2: In England (stop 3)
    { place: LONDON, bookId: '3M', relationRole: 'arrived-at' }, // 7 -> #3 London
    { place: FRANCE, bookId: '3M', relationRole: 'travels-to' }, // 8 -> 4a Rule 2: In France (stop 4)
    { place: LA_ROCHELLE, bookId: '3M', relationRole: 'arrived-at' }, // 9 -> #4 La Rochelle
  ], { title: 'd’Artagnan' })

  const g = simplifyJourneyGraph(dartagnan)
  assert.deepEqual(
    g.nodes.map((n) => [n.primaryNumber, n.anchorPlace.name]),
    [
      [1, 'Tarbes'],
      [2, 'Paris'],
      [3, 'London'],
      [4, 'La Rochelle'],
    ],
  )
  assert.equal(g.annotationByStop.get(4).subReason, 'container')
  assert.equal(formatSimplifiedSubStopNote(g.annotationByStop.get(4), 'France'), 'In France (stop 2)')
  assert.equal(g.annotationByStop.get(6).subReason, 'container')
  assert.equal(formatSimplifiedSubStopNote(g.annotationByStop.get(6), 'England'), 'In England (stop 3)')
  assert.equal(g.annotationByStop.get(8).subReason, 'container')
  assert.equal(formatSimplifiedSubStopNote(g.annotationByStop.get(8), 'France'), 'In France (stop 4)')

  assertStrictSingleBookLinearChain(g, 'd’Artagnan')
  assertArrivalZoomClean(dartagnan, 'd’Artagnan')
  assertChronologicalCleanSubStops(dartagnan, g, 'd’Artagnan')
  assertZeroReciprocalAndLinearAtAllZooms(dartagnan, [null, 1, 2, 4, 6, 7, 8, 9])
  assertNoDiscOrBadgeCollisions(journeyMapData(dartagnan, { showLines: true, graphMode: 'simplified' }))

  // City-scale walk mentioning France does NOT inflate spanKm past 40 km: Paris streets stay distinct!
  const parisWithFrance = makeEntityView([
    { place: PARIS_FR, bookId: '3M' },
    { place: LOUVRE_FR, bookId: '3M' },
    { place: FRANCE, bookId: '3M' },
    { place: BASTILLE_FR, bookId: '3M' },
  ], { title: 'd’Artagnan' })
  const pfg = simplifyJourneyGraph(parisWithFrance)
  assert.deepEqual(pfg.nodes.map((n) => n.anchorPlace.name), ['Paris', 'The Louvre', 'The Bastille'])
  assert.equal(pfg.annotationByStop.get(3).subReason, 'container')
  assert.equal(formatSimplifiedSubStopNote(pfg.annotationByStop.get(3), 'France'), 'In France (stop 2)')
})

test('Containment Rule 4 (Eirik the Red): countries with no named towns stay honestly on the map as 1 -> 2 -> 3', () => {
  const NORWAY = place('eirik-norway', 'Norway', 'approximate', [10.6833, 59.9333], {
    spatialRole: 'country',
    containerKeys: ['norway'],
  })
  const ICELAND = place('eirik-iceland', 'Iceland', 'approximate', [-18.0, 65.0], {
    spatialRole: 'country',
    containerKeys: ['iceland'],
  })
  const GREENLAND = place('eirik-greenland', 'Greenland', 'approximate', [-40.0, 72.0], {
    spatialRole: 'country',
    containerKeys: ['greenland'],
  })

  const eirik = makeEntityView([
    { place: NORWAY, bookId: 'EIRIK', relationRole: 'departed-from' },
    { place: ICELAND, bookId: 'EIRIK', relationRole: 'arrived-at' },
    { place: GREENLAND, bookId: 'EIRIK', relationRole: 'arrived-at' },
  ], { title: 'Eirik the Red' })

  const g = simplifyJourneyGraph(eirik)
  assert.deepEqual(
    g.nodes.map((n) => [n.primaryNumber, n.anchorPlace.name]),
    [
      [1, 'Norway'],
      [2, 'Iceland'],
      [3, 'Greenland'],
    ],
  )
  assert.equal(g.foldedStopCount, 0)
  assert.equal(g.hasSimplification, false)
  assertStrictSingleBookLinearChain(g, 'Eirik the Red')
  assertArrivalZoomClean(eirik, 'Eirik the Red')
  assertChronologicalCleanSubStops(eirik, g, 'Eirik the Red')

  // Same holds when Iceland/Greenland carry P10 spatialRole='island' with self-named territory keys.
  const eirikIslands = makeEntityView([
    { place: NORWAY, bookId: 'EIRIK' },
    { place: place('eirik-iceland-isl', 'Iceland', 'approximate', [-18.0, 65.0], { spatialRole: 'island', containerKeys: ['iceland'] }), bookId: 'EIRIK' },
    { place: place('eirik-greenland-isl', 'Greenland', 'approximate', [-40.0, 72.0], { spatialRole: 'island', containerKeys: ['greenland'] }), bookId: 'EIRIK' },
  ], { title: 'Eirik the Red' })
  assert.deepEqual(
    simplifyJourneyGraph(eirikIslands).nodes.map((n) => n.anchorPlace.name),
    ['Norway', 'Iceland', 'Greenland'],
  )
})

test('Containment edge cases: duplicate country lead-ins, Country -> Region -> Town chain forwarding, cross-country barrier, and book boundaries', () => {
  const NORWAY = place('edge-norway', 'Norway', 'approximate', [8.5, 61.5], {
    spatialRole: 'country',
    containerKeys: ['norway'],
  })
  const HORDALAND = place('edge-hordaland', 'Hordaland', 'approximate', [6.0, 60.25], {
    spatialRole: 'region',
    containerKeys: ['hordaland', 'norway'],
  })
  const VIK = place('edge-vik', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['norway'],
  })
  const FRANCE = place('edge-france', 'France', 'approximate', [2.0, 47.0], {
    spatialRole: 'country',
    containerKeys: ['france'],
  })
  const NORMANDY = place('edge-normandy', 'Normandy', 'approximate', [0.0, 49.0], {
    spatialRole: 'region',
    containerKeys: ['normandy', 'france'],
  })
  const ROUEN = place('edge-rouen', 'Rouen', 'exact', [1.0993, 49.4432], {
    spatialRole: 'site',
    containerKeys: ['normandy', 'france'],
  })
  const ENGLAND = place('edge-england', 'England', 'approximate', [-1.3167, 52.0667], {
    spatialRole: 'country',
    containerKeys: ['england'],
  })
  const PARIS_EDGE = place('edge-paris', 'Paris', 'exact', [2.3522, 48.8567], {
    spatialRole: 'site',
    containerKeys: ['france'],
  })

  // 1) Leading duplicate country mentions (including alias "Kingdom of Norway" with distinct id)
  //    before a finer place all snap cleanly into the finer place.
  const KINGDOM_OF_NORWAY = place('edge-kingdom-norway', 'Kingdom of Norway', 'approximate', [8.5, 61.5], {
    spatialRole: 'country',
    containerKeys: ['norway'],
  })
  const dupLead = makeEntityView([
    { place: NORWAY, bookId: 'B1' },
    { place: KINGDOM_OF_NORWAY, bookId: 'B1' },
    { place: HORDALAND, bookId: 'B1' },
  ])
  const dupGraph = simplifyJourneyGraph(dupLead)
  assert.deepEqual(dupGraph.nodes.map((n) => n.anchorPlace.name), ['Hordaland'])
  assert.equal(dupGraph.annotationByStop.get(1).subReason, 'container')
  assert.equal(dupGraph.annotationByStop.get(2).subReason, 'container')
  assert.equal(dupGraph.annotationByStop.get(3).isPrimary, true)
  assert.equal(formatSimplifiedSubStopNote(dupGraph.annotationByStop.get(1), 'Norway'), 'In Norway (stop 1)')
  assert.equal(formatSimplifiedSubStopNote(dupGraph.annotationByStop.get(2), 'Kingdom of Norway'), 'In Kingdom of Norway (stop 1)')

  // 2) Nested Country -> Region -> Town chain forwards both France and Normandy onto Rouen!
  const nestedChain = makeEntityView([
    { place: FRANCE, bookId: 'B1' },
    { place: NORMANDY, bookId: 'B1' },
    { place: ROUEN, bookId: 'B1' },
  ])
  const nestedGraph = simplifyJourneyGraph(nestedChain)
  assert.deepEqual(nestedGraph.nodes.map((n) => n.anchorPlace.name), ['Rouen'])
  assert.equal(formatSimplifiedSubStopNote(nestedGraph.annotationByStop.get(1), 'France'), 'In France (stop 1)')
  assert.equal(formatSimplifiedSubStopNote(nestedGraph.annotationByStop.get(2), 'Normandy'), 'In Normandy (stop 1)')
  assert.equal(nestedGraph.annotationByStop.get(3).isPrimary, true)

  // 3) Rule 2 never jumps over a DIFFERENT country (France -> England -> Paris stays 1: France -> 2: England -> 3: Paris).
  const crossCountry = makeEntityView([
    { place: FRANCE, bookId: 'B1' },
    { place: ENGLAND, bookId: 'B1' },
    { place: PARIS_EDGE, bookId: 'B1' },
  ])
  assert.deepEqual(
    simplifyJourneyGraph(crossCountry).nodes.map((n) => n.anchorPlace.name),
    ['France', 'England', 'Paris'],
  )

  // 4) Book boundary isolates Rule 2 lookahead & Rule 3 memory when breakLinesAtBookBoundary is true.
  const acrossBooks = makeEntityView([
    { place: VIK, bookId: 'B1' },
    { place: ENGLAND, bookId: 'B1' },
    { place: NORWAY, bookId: 'B2' },
    { place: ENGLAND, bookId: 'B2' },
  ], { breakLinesAtBookBoundary: true })
  const abg = simplifyJourneyGraph(acrossBooks)
  assert.ok(
    abg.nodes.some((n) => n.anchorPlace.name === 'Norway'),
    'Norway in Book 2 must not Rule-3 fold back into Vik from Book 1 across a book boundary',
  )

  // 5) Multi-place cluster pairing a country with a finer region/site prefers the finer place
  //    instead of spiking to the country centroid.
  const countryRegionCluster = makeEntityView([
    { place: ENGLAND, bookId: 'B1' },
    { cluster: [NORWAY, HORDALAND], bookId: 'B1' },
    { place: VIK, bookId: 'B1' },
  ])
  const crg = simplifyJourneyGraph(countryRegionCluster)
  assert.deepEqual(crg.nodes.map((n) => n.anchorPlace.name), ['England', 'Hordaland', 'Vik'])
  assertStrictSingleBookLinearChain(crg, 'countryRegionCluster')
})

test('Bug 5A: Rule 2 lookahead breaks immediately on an intervening foreign stop (Courland -> Denmark -> Vik(Norway) -> Jutland(Denmark) never emits 4a before 3)', () => {
  const BORG = place('b5a-borg', 'Borg', 'exact', [-21.9154, 64.5615], {
    spatialRole: 'site',
    containerKeys: ['iceland'],
  })
  const COURLAND = place('b5a-courland', 'Courland', 'approximate', [22.0, 57.0], {
    spatialRole: 'region',
    containerKeys: ['courland', 'latvia'],
  })
  const DENMARK = place('b5a-denmark', 'Denmark', 'approximate', [10.0, 56.0], {
    spatialRole: 'country',
    containerKeys: ['denmark'],
  })
  const VIK = place('b5a-vik', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['norway'],
  })
  const JUTLAND = place('b5a-jutland', 'Jutland', 'approximate', [9.2011, 55.6296], {
    spatialRole: 'region',
    containerKeys: ['jutland', 'denmark'],
  })

  // Exact Egill sequence: Borg -> Courland -> Denmark -> Vik (Norway) -> Jutland (Denmark).
  const egilCrossStop = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: COURLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: DENMARK, bookId: 'EGIL', relationRole: 'travels-to' },
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: JUTLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
  ], { title: 'Egill' })

  const g = simplifyJourneyGraph(egilCrossStop)
  // Denmark MUST NOT jump over Vik (Norway) to snap onto Jutland and emit "4a" before "3"!
  const denmarkAnn = g.annotationByStop.get(3)
  const vikAnn = g.annotationByStop.get(4)
  assert.equal(denmarkAnn.isPrimary, true, 'Denmark must not snap across foreign Vik')
  assert.equal(denmarkAnn.displayLabel, '3')
  assert.equal(vikAnn.isPrimary, true)
  assert.equal(vikAnn.displayLabel, '4')
  assert.ok(denmarkAnn.primaryNumber < vikAnn.primaryNumber, 'Denmark must precede Vik cleanly in order')

  // Verify no sub-stop label ever jumps ahead of an intervening primary stage.
  const labels = g.annotations.map((ann) => ann.displayLabel)
  assert.equal(labels.includes('4a') && labels.indexOf('4a') < labels.indexOf('3'), false)
  let maxPrimarySeen = 0
  for (let idx = 0; idx < g.annotations.length; idx += 1) {
    const ann = g.annotations[idx]
    if (ann.isPrimary) {
      assert.equal(ann.primaryNumber, maxPrimarySeen + 1)
      maxPrimarySeen = ann.primaryNumber
    } else {
      assert.ok(
        ann.primaryNumber <= maxPrimarySeen,
        `out-of-order sub-label ${ann.displayLabel} appeared when highest primary reached was ${maxPrimarySeen}`,
      )
    }
  }
  assertStrictSingleBookLinearChain(g, 'egilCrossStop')
  assertArrivalZoomClean(egilCrossStop, 'egilCrossStop')

  // Even when the later town inside the country is far away (would mint its own primary stage),
  // Rule 2 still breaks immediately on the intervening foreign town (never emitting "4a" before "3").
  const FRANCE = place('b5a-france', 'France', 'approximate', [2.0, 47.0], {
    spatialRole: 'country',
    containerKeys: ['france'],
  })
  const LONDON = place('b5a-london', 'London', 'exact', [-0.1275, 51.5072], {
    spatialRole: 'site',
    containerKeys: ['england'],
  })
  const MARSEILLE_FR = place('b5a-marseille', 'Marseille', 'exact', [5.3698, 43.2965], {
    spatialRole: 'site',
    containerKeys: ['france'],
  })
  const farCross = makeEntityView([
    { place: BORG, bookId: 'B1' },
    { place: FRANCE, bookId: 'B1' },
    { place: LONDON, bookId: 'B1' },
    { place: MARSEILLE_FR, bookId: 'B1' },
  ])
  const fcg = simplifyJourneyGraph(farCross)
  assert.deepEqual(fcg.nodes.map((n) => n.anchorPlace.name), ['Borg', 'France', 'London', 'Marseille'])
  assert.deepEqual(fcg.annotations.map((a) => a.displayLabel), ['1', '2', '3', '4'])
})

test('Bug 5B: multi-place cluster container-return (England, Norway -> Vik in Norway) records matchedContainerName === "Norway" and never prints England', () => {
  const BORG = place('b5b-borg', 'Borg', 'exact', [-21.9154, 64.5615], {
    spatialRole: 'site',
    containerKeys: ['iceland'],
  })
  const COURLAND = place('b5b-courland', 'Courland', 'approximate', [22.0, 57.0], {
    spatialRole: 'region',
    containerKeys: ['courland'],
  })
  const VIK = place('b5b-vik', 'Vik', 'exact', [10.75, 59.91], {
    spatialRole: 'site',
    containerKeys: ['norway'],
  })
  const ENGLAND = place('b5b-england', 'England', 'approximate', [-1.3167, 52.0667], {
    spatialRole: 'country',
    containerKeys: ['england'],
  })
  const NORWAY = place('b5b-norway', 'Norway', 'approximate', [8.5, 61.5], {
    spatialRole: 'country',
    containerKeys: ['norway'],
  })

  // Egill visits Borg (#1), Courland (#2), Vik (#3, Norway), England (#4), then a multi-place
  // passage naming (England, Norway) returning to Vik (#3) in Norway!
  const egilClusterReturn = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' }, // 1 -> #1 Borg
    { place: COURLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 2 -> #2 Courland
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' }, // 3 -> #3 Vik (Norway)
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 4 -> #4 England
    { cluster: [ENGLAND, NORWAY], bookId: 'EGIL', relationRole: 'travels-to' }, // 5 -> 3a Returned to Norway (last stop: Vik, stop 3)
  ], { title: 'Egill' })

  const g = simplifyJourneyGraph(egilClusterReturn)
  assert.deepEqual(g.nodes.map((n) => n.anchorPlace.name), ['Borg', 'Courland', 'Vik', 'England'])
  const returnAnn = g.annotationByStop.get(5)
  assert.equal(returnAnn.isPrimary, false)
  assert.equal(returnAnn.primaryNumber, 3)
  assert.equal(returnAnn.displayLabel, '3a')
  assert.equal(returnAnn.subReason, 'container-return')
  assert.equal(returnAnn.anchorName, 'Vik')
  assert.equal(returnAnn.matchedContainerName, 'Norway')

  // Even when a caller passes the cluster's first place ("England") as fallback stopPlaceName,
  // formatSimplifiedSubStopNote MUST prefer annotation.matchedContainerName ("Norway")!
  assert.equal(
    formatSimplifiedSubStopNote(returnAnn, 'England'),
    'Returned to Norway (last stop: Vik, stop 3)',
  )
  assert.equal(
    formatSimplifiedSubStopNote(returnAnn, null),
    'Returned to Norway (last stop: Vik, stop 3)',
  )

  // Rule 1 container fold on a multi-place cluster (England, Norway) while staying at Vik (#3)
  // also records matchedContainerName === 'Norway' and formats "In Norway (stop 3)".
  const egilClusterStay = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' }, // 1 -> #1 Borg
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' }, // 2 -> #2 England
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' }, // 3 -> #3 Vik (Norway)
    { cluster: [ENGLAND, NORWAY], bookId: 'EGIL', relationRole: 'located-at' }, // 4 -> 3a In Norway (stop 3)
  ], { title: 'Egill' })
  const sg = simplifyJourneyGraph(egilClusterStay)
  const stayAnn = sg.annotationByStop.get(4)
  assert.equal(stayAnn.subReason, 'container')
  assert.equal(stayAnn.matchedContainerName, 'Norway')
  assert.equal(formatSimplifiedSubStopNote(stayAnn, 'England'), 'In Norway (stop 3)')
})

test('Bug 4: continental-scale Alexander (Greece -> India) arrival zoom stays safe for 1440x900 docked-drawer fitBounds with zero badge collapse', () => {
  const EUROPE = place('alex-europe', 'Europe', 'approximate', [9.14, 48.69], { spatialRole: 'region', containerKeys: ['europe'] })
  const PELOPONNESUS = place('alex-pelop', 'Peloponnesus', 'approximate', [22.3, 37.4], { spatialRole: 'region', containerKeys: ['greece'] })
  const AMPHIPOLIS = place('alex-amphipolis', 'Amphipolis', 'exact', [23.85, 40.82], { spatialRole: 'site', containerKeys: ['greece'] })
  const BYZANTIUM = place('alex-byzantium', 'Byzantium', 'exact', [28.98, 41.01], { spatialRole: 'site', containerKeys: ['turkey'] })
  const EPHESUS = place('alex-ephesus', 'Ephesus', 'exact', [27.34, 37.94], { spatialRole: 'site', containerKeys: ['turkey'] })
  const TARSUS = place('alex-tarsus', 'Tarsus', 'exact', [34.89, 36.91], { spatialRole: 'site', containerKeys: ['turkey'] })
  const TYRE = place('alex-tyre', 'Tyre', 'exact', [35.2, 33.27], { spatialRole: 'site', containerKeys: ['lebanon'] })
  const MEMPHIS = place('alex-memphis', 'Memphis', 'exact', [31.25, 29.84], { spatialRole: 'site', containerKeys: ['egypt'] })
  const LIBYA = place('alex-libya', 'Libya', 'approximate', [17.0, 27.0], { spatialRole: 'country', containerKeys: ['libya'] })
  const THAPSACUS = place('alex-thapsacus', 'Thapsacus', 'exact', [40.43, 35.16], { spatialRole: 'site', containerKeys: ['syria'] })
  const BABYLON = place('alex-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const SUSA = place('alex-susa', 'Susa', 'exact', [48.25, 32.19], { spatialRole: 'site', containerKeys: ['iran'] })
  const PASARGADAE = place('alex-pasargadae', 'Pasargadae', 'exact', [53.18, 30.2], { spatialRole: 'site', containerKeys: ['iran'] })
  const ECBATANA = place('alex-ecbatana', 'Ecbatana', 'exact', [48.52, 34.81], { spatialRole: 'site', containerKeys: ['iran'] })
  const HYRCANIA = place('alex-hyrcania', 'Hyrcania', 'approximate', [55.01, 36.97], { spatialRole: 'region', containerKeys: ['iran'] })
  const BACTRA = place('alex-bactra', 'Bactra', 'exact', [66.9, 36.77], { spatialRole: 'site', containerKeys: ['afghanistan'] })
  const TANAIS_JAXARTES = place('alex-tanais', 'Tanais', 'approximate', [68.0, 41.0], { spatialRole: 'river', containerKeys: ['uzbekistan'] })
  const SOGDIANA = place('alex-sogdiana', 'Sogdiana', 'approximate', [69.4, 40.4], { spatialRole: 'region', containerKeys: ['uzbekistan'] })
  const INDIA = place('alex-india', 'India', 'approximate', [83.0, 22.8], { spatialRole: 'country', containerKeys: ['india'] })
  const HYDASPES = place('alex-hydaspes', 'Hydaspes', 'approximate', [75.25, 33.53], { spatialRole: 'river', containerKeys: ['india'] })
  const INDUS = place('alex-indus', 'Indus', 'approximate', [67.43, 23.99], { spatialRole: 'river', containerKeys: ['india'] })
  const CARMANIA = place('alex-carmania', 'Carmania', 'approximate', [57.07, 30.29], { spatialRole: 'region', containerKeys: ['iran'] })

  // Continental Alexander route including a cluster stop naming Europe and a shadowed country
  // stop naming India (matching real Arrian Anabasis P10 spans: Libya/Europe -> India).
  const alexander = makeEntityView([
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { cluster: [AMPHIPOLIS, EUROPE], bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BYZANTIUM, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: TARSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: TYRE, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: MEMPHIS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: THAPSACUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: SUSA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ECBATANA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HYRCANIA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: TANAIS_JAXARTES, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: SOGDIANA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDIA, bookId: 'ARRIAN', relationRole: 'travels-to' },
    { place: HYDASPES, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: CARMANIA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
  ], { title: 'Alexander' })

  const g = simplifyJourneyGraph(alexander)
  const frame = journeyArrivalFrame(alexander)
  assert.ok(frame)
  const map = journeyMapData(alexander, { showLines: true, graphMode: 'simplified' })

  // Verify across both 1440x900 docked-drawer layouts (240px rail + 320px w-80 drawer, and
  // 232px rail + 340px drawer) with exact framePadding + JOURNEY_DISC_REACH that live fitZoom
  // stays >= g.arrivalZoom and journeyMapAtZoom(map, liveZoom) produces ZERO +N/-N badge collapses
  // or missing numbers while recovering crisp quarter-step separation!
  for (const [label, stageW, drawerW] of [
    ['1440x900 (240px rail, 320px w-80 drawer)', 1440 - 240, 320],
    ['1440x900 (232px rail, 340px drawer)', 1440 - 232, 340],
  ]) {
    const pad = framePadding(
      { width: stageW, height: 900 },
      { details: { side: 'right', size: drawerW }, topControlsHeight: 56, bottomControlsHeight: 112 },
    )
    const totalPad = {
      top: pad.top + JOURNEY_DISC_REACH.top,
      right: pad.right + JOURNEY_DISC_REACH.right,
      bottom: pad.bottom + JOURNEY_DISC_REACH.bottom,
      left: pad.left + JOURNEY_DISC_REACH.left,
    }
    const liveZoom = fitZoom(frame.bounds, { width: stageW, height: 900, padding: totalPad })
    const liveStep = journeyQuarterZoom(liveZoom)
    assert.ok(
      g.arrivalZoom <= liveStep && liveStep <= liveZoom,
      `${label}: arrivalZoom=${g.arrivalZoom} must be <= liveStep=${liveStep} <= liveZoom=${liveZoom.toFixed(3)}`,
    )
    const discs = journeyMapAtZoom(map, liveZoom).markers.features
    assert.equal(discs.length, g.primaryCount, `${label} @ liveZoom ${liveZoom.toFixed(2)}: expected ${g.primaryCount} discs`)
    for (const disc of discs) {
      assert.equal(disc.properties.badge, '', `${label} @ liveZoom ${liveZoom.toFixed(2)}: disc ${disc.properties.label} must have no +N/-N badge`)
    }
    const shown = discs.map((d) => Number(d.properties.label)).sort((a, b) => a - b)
    assert.deepEqual(shown, Array.from({ length: g.primaryCount }, (_, idx) => idx + 1))
  }

  // Quarter-step estimateArrivalZoom on a 66° continental span (Libya 17°E -> India 83°E)
  // recovers z=2.5 (instead of coarse floor 2.0) while remaining strictly below 1440x900 live fitZoom (~2.88).
  assert.equal(estimateArrivalZoom([LIBYA.point, INDIA.point]), 2.5)
  assertStrictSingleBookLinearChain(g, 'alexander')
  assertArrivalZoomClean(alexander, 'alexander')
  assertZeroReciprocalAndLinearAtAllZooms(alexander, [null, 1, 10, 15])
  assertNoDiscOrBadgeCollisions(map)
})

// --- Wave 8: Stage 1 Departure Anchor, Quarter-Step Zoom, & Closing Return Journeys ------

test('Wave 8 Task 1: Stage 1 departure anchor upgrades ONCE to earliest exact site (Amphipolis/Sais) and rejects distant busier hubs (> 80 km), while preserving <= 80 km & Stage >= 2 hub preference', () => {
  const PELOPONNESUS = place('w8-pelop', 'Peloponnesus', 'approximate', [22.3, 37.4], { spatialRole: 'region', containerKeys: ['greece'] })
  const MACEDONIA = place('w8-macedonia', 'Macedonia', 'approximate', [22.54, 41.6], { spatialRole: 'region', containerKeys: ['greece'] })
  const AMPHIPOLIS = place('w8-amphipolis', 'Amphipolis', 'exact', [23.85, 40.82], { spatialRole: 'site', containerKeys: ['greece'] })
  const EPHESUS_W8 = place('w8-ephesus', 'Ephesus', 'exact', [27.34, 37.94], { spatialRole: 'site', containerKeys: ['turkey'] })
  const HALICARNASSUS = place('w8-halicarnassus', 'Halicarnassus', 'exact', [27.43, 37.04], { spatialRole: 'site', containerKeys: ['turkey'] })
  const BABYLON = place('w8-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const INDUS = place('w8-indus', 'Indus', 'approximate', [67.43, 23.99], { spatialRole: 'river', containerKeys: ['india'] })
  const CHINA_ANCHOR = place('w8-far-east', 'Chang’an', 'exact', [108.94, 34.26], { spatialRole: 'site' })

  // 1) Even at extreme continental scale (arrZoom ~1.75 where Halicarnassus folds directly into
  //    Stage 1 with 8 interleaved visits!), Peloponnesus -> Macedonia -> Amphipolis -> Halicarnassus (x8)
  //    MUST stay anchored at Amphipolis (Macedonia), NOT Halicarnassus (Turkey, 530 km away)!
  const pelopAmphipolisHali = makeEntityView([
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: MACEDONIA, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: CHINA_ANCHOR, bookId: 'ARRIAN', relationRole: 'arrived-at' },
  ], { title: 'Alexander' })
  const g1 = simplifyJourneyGraph(pelopAmphipolisHali)
  assert.equal(g1.nodes[0].anchorPlace.name, 'Amphipolis', 'Stage 1 must stay anchored at earliest exact site Amphipolis, never Halicarnassus')
  assert.equal(g1.nodes[0].placeIds.includes(HALICARNASSUS.id), true, 'Halicarnassus was inside Stage 1 disc and still could not steal Stage 1')

  // 2) Direct exact Stage 1 (Amphipolis) + 8 visits at distant Ephesus (438 km > 80 km) inside Stage 1:
  //    Amphipolis MUST NOT be overwritten by Ephesus!
  const directExactStage1 = makeEntityView([
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: EPHESUS_W8, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
  ], { title: 'Alexander' })
  const g2 = simplifyJourneyGraph(directExactStage1)
  assert.equal(g2.nodes[0].anchorPlace.name, 'Amphipolis', 'Exact Stage 1 anchor Amphipolis must not be overwritten by distant Ephesus (> 80 km)')

  // 3) Egypt (approx) -> Sais (exact) -> Memphis (exact, 132 km > 80 km, many visits): Stage 1 stays Sais!
  const EGYPT_W8 = place('w8-egypt', 'Egypt', 'approximate', [30.8, 26.8], { spatialRole: 'country', containerKeys: ['egypt'] })
  const SAIS = place('w8-sais', 'Sais', 'exact', [30.77, 30.96], { spatialRole: 'site', containerKeys: ['egypt'] })
  const MEMPHIS_W8 = place('w8-memphis', 'Memphis', 'exact', [31.25, 29.85], { spatialRole: 'site', containerKeys: ['egypt'] })
  const phanesAnchor = makeEntityView([
    { place: EGYPT_W8, bookId: 'EP', relationRole: 'located-at' },
    { place: SAIS, bookId: 'EP', relationRole: 'located-at' },
    { place: MEMPHIS_W8, bookId: 'EP', relationRole: 'arrived-at' },
    { place: EGYPT_W8, bookId: 'EP', relationRole: 'located-at' },
    { place: MEMPHIS_W8, bookId: 'EP', relationRole: 'arrived-at' },
    { place: EGYPT_W8, bookId: 'EP', relationRole: 'located-at' },
    { place: MEMPHIS_W8, bookId: 'EP', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'EP', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'EP', relationRole: 'arrived-at' },
  ], { title: 'Phanes' })
  assert.equal(simplifyJourneyGraph(phanesAnchor).nodes[0].anchorPlace.name, 'Sais')

  // 4) Mid-journey Stage >= 2 STILL prefers the busiest exact hub (Bethany -> Jerusalem x4 => Jerusalem)!
  const midJourneyHub = makeEntityView([
    { place: EGYPT, bookId: 'MRK', relationRole: 'departed-from' }, // Stage 1: Egypt
    { place: BETHANY, bookId: 'MRK', relationRole: 'arrived-at' }, // Stage 2: starts at Bethany
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: BETHANY, bookId: 'MRK', relationRole: 'located-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: OLIVET, bookId: 'MRK', relationRole: 'located-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
    { place: OLIVET, bookId: 'MRK', relationRole: 'located-at' },
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' },
  ])
  assert.equal(simplifyJourneyGraph(midJourneyHub).nodes[1].anchorPlace.name, 'Jerusalem', 'Stage >= 2 keeps visit-count preference')
})

test('Wave 8 Task 2: quarter-step arrivalZoom separates continental return corridors with 0 badge collapses across 1440x900 docked-drawer view', async () => {
  // Verify live 1440x900 docked-drawer zero-badge invariant across ALL real Bible journeys too!
  const realJourneys = [
    ['Paul (Acts)', await loadRealBibleJourney('bible:tipnr:Paul@Act.7.58-2Pe', 'Paul', 'ACT')],
    ['Jesus (Mark)', await loadRealBibleJourney('bible:tipnr:Jesus@Isa.7.14-Rev', 'Jesus', 'MRK')],
    ['Jesus (Matthew)', await loadRealBibleJourney('bible:tipnr:Jesus@Isa.7.14-Rev', 'Jesus', 'MAT')],
    ['Abraham (Genesis)', await loadRealBibleJourney('bible:tipnr:Abraham@Gen.11.26-1Pe', 'Abraham', 'GEN')],
    ['Moses (Exodus)', await loadRealBibleJourney('bible:tipnr:Moses@Exo.2.10-Rev', 'Moses', 'EXO')],
    ['Moses (Numbers)', await loadRealBibleJourney('bible:tipnr:Moses@Exo.2.10-Rev', 'Moses', 'NUM')],
  ]
  for (const [label, view] of realJourneys) {
    const g = simplifyJourneyGraph(view)
    const frame = journeyArrivalFrame(view)
    const map = journeyMapData(view, { showLines: true, graphMode: 'simplified' })
    for (const [layoutLabel, stageW, drawerW] of [
      ['240+320', 1440 - 240, 320],
      ['232+340', 1440 - 232, 340],
    ]) {
      const pad = framePadding(
        { width: stageW, height: 900 },
        { details: { side: 'right', size: drawerW }, topControlsHeight: 56, bottomControlsHeight: 112 },
      )
      const liveZoom = fitZoom(frame.bounds, {
        width: stageW,
        height: 900,
        padding: {
          top: pad.top + JOURNEY_DISC_REACH.top,
          right: pad.right + JOURNEY_DISC_REACH.right,
          bottom: pad.bottom + JOURNEY_DISC_REACH.bottom,
          left: pad.left + JOURNEY_DISC_REACH.left,
        },
      })
      assert.ok(
        g.arrivalZoom <= journeyQuarterZoom(liveZoom),
        `${label} (${layoutLabel}): arrZoom=${g.arrivalZoom} must be <= liveStep=${journeyQuarterZoom(liveZoom)} (liveZoom=${liveZoom.toFixed(3)})`,
      )
      const discs = journeyMapAtZoom(map, liveZoom).markers.features
      assert.equal(discs.length, g.primaryCount, `${label} (${layoutLabel}): expected ${g.primaryCount} discs`)
      assert.equal(discs.filter((d) => d.properties.badge !== '').length, 0, `${label} (${layoutLabel}): 0 +N/-N badges`)
    }
  }
})

test('Wave 8 Task 3: genuine closing return arcs fire cleanly for Alexander (-> Babylon), Egill (-> Borg), and Phanes (-> Sais) with outward-bowing geometry', () => {
  // 1) Alexander: Peloponnesus/Macedonia/Amphipolis -> Halicarnassus -> ... -> Babylon -> ... -> Hydaspes -> Indus
  //    followed by 9 closing stops at Babylon + 1 closing eulogy stop at Athens!
  const PELOP = place('ret-pelop', 'Peloponnesus', 'approximate', [22.3, 37.4], { spatialRole: 'region', containerKeys: ['greece'] })
  const AMPHIPOLIS = place('ret-amphipolis', 'Amphipolis', 'exact', [23.85, 40.82], { spatialRole: 'site', containerKeys: ['greece'] })
  const HALICARNASSUS = place('ret-halicarnassus', 'Halicarnassus', 'exact', [27.43, 37.04], { spatialRole: 'site', containerKeys: ['turkey'] })
  const TARSUS = place('ret-tarsus', 'Tarsus', 'exact', [34.89, 36.91], { spatialRole: 'site', containerKeys: ['turkey'] })
  const MEMPHIS = place('ret-memphis', 'Memphis', 'exact', [31.25, 29.84], { spatialRole: 'site', containerKeys: ['egypt'] })
  const LIBYA = place('ret-libya', 'Libya', 'approximate', [17.0, 27.0], { spatialRole: 'country', containerKeys: ['libya'] })
  const BABYLON = place('ret-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const PASARGADAE = place('ret-pasargadae', 'Pasargadae', 'exact', [53.18, 30.2], { spatialRole: 'site', containerKeys: ['iran'] })
  const HYRCANIA = place('ret-hyrcania', 'Hyrcania', 'approximate', [55.01, 36.97], { spatialRole: 'region', containerKeys: ['iran'] })
  const BACTRA = place('ret-bactra', 'Bactra', 'exact', [66.9, 36.77], { spatialRole: 'site', containerKeys: ['afghanistan'] })
  const HYDASPES = place('ret-hydaspes', 'Hydaspes', 'approximate', [75.25, 33.53], { spatialRole: 'river', containerKeys: ['india'] })
  const INDUS = place('ret-indus', 'Indus', 'approximate', [67.43, 23.99], { spatialRole: 'river', containerKeys: ['india'] })
  const ATHENS_RET = place('ret-athens', 'Athens', 'exact', [23.73, 37.97], { spatialRole: 'site', containerKeys: ['greece'] })

  const alexander = makeEntityView([
    { place: PELOP, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    ...Array.from({ length: 8 }, () => ({ place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' })),
    { place: TARSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: MEMPHIS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HYRCANIA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HYDASPES, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    ...Array.from({ length: 9 }, () => ({ place: BABYLON, bookId: 'ARRIAN', relationRole: 'located-at' })),
    { place: ATHENS_RET, bookId: 'ARRIAN', relationRole: 'located-at' }, // 1 closing eulogy mention
  ], { title: 'Alexander' })

  const ag = simplifyJourneyGraph(alexander)
  assert.equal(ag.nodes[0].anchorPlace.name, 'Amphipolis')
  assert.ok(ag.returnSummary, 'Alexander must emit a closing return summary')
  assert.equal(ag.returnSummary.toName, 'Babylon')
  assert.equal(ag.returnSummary.fromName, 'Indus')
  assert.ok(ag.returnSummary.fromPrimary - ag.returnSummary.toPrimary >= 3)
  assertStrictSingleBookLinearChain(ag, 'Alexander return')
  assertArrivalZoomClean(alexander, 'Alexander return')
  assertZeroReciprocalAndLinearAtAllZooms(alexander, [null, 1, 6, 11])

  // Verify map GeoJSON features for Alexander's closing return arc:
  //   - kind === 'return' on both line and arrow
  //   - curves cleanly SOUTH of the Indus -> Babylon chord (away from northern Bactra/Hyrcania)
  //   - 1..M discs untouched with 0 badges and 0 duplicates!
  const alexMap = journeyMapData(alexander, { showLines: true, graphMode: 'simplified' })
  const alexTier = journeyMapAtZoom(alexMap, ag.arrivalZoom)
  const retLines = alexTier.lines.features.filter((f) => f.properties.kind === 'return')
  const fwdLines = alexTier.lines.features.filter((f) => f.properties.kind === 'forward')
  const retArrows = alexTier.arrows.features.filter((f) => f.properties.kind === 'return')
  assert.equal(retLines.length, 1)
  assert.equal(fwdLines.length, ag.primaryCount - 1)
  assert.equal(retArrows.length, 1)
  assert.equal(retLines[0].properties.both, false)
  assert.equal(retArrows[0].properties.both, false)
  assert.equal(retLines[0].properties.name, 'Indus → Babylon')
  const coords = retLines[0].geometry.coordinates
  const midPt = coords[Math.floor(coords.length / 2)]
  const chordMidLat = (INDUS.point[1] + BABYLON.point[1]) / 2
  assert.ok(midPt[1] < chordMidLat, `Alexander return arc should bow south (${midPt[1].toFixed(2)} < ${chordMidLat.toFixed(2)})`)
  // journeyStopRoute keeps Prev/Next strictly linear without looping at stage 1 or stage M.
  assert.equal(journeyStopRoute(alexander, 1, { graphMode: 'simplified' })?.previous, null)
  const indusStopNum = ag.nodes[ag.nodes.length - 1].anchorStopNumber
  assert.equal(journeyStopRoute(alexander, indusStopNum, { graphMode: 'simplified' })?.next, null)

  // 2) Egill: 1. Borg -> 2. Hordaland -> 3. Courland -> 4. Vik -> 5. Jutland -> 6. Flanders -> 7. England,
  //    then 6 closing stops returning home to Borg / Iceland!
  const BORG = place('ret-borg', 'Borg', 'exact', [-21.9154, 64.5615], { spatialRole: 'site', containerKeys: ['iceland'] })
  const ICELAND = place('ret-iceland', 'Iceland', 'approximate', [-18.0, 65.0], { spatialRole: 'country', containerKeys: ['iceland'] })
  const HORDALAND = place('ret-hordaland', 'Hordaland', 'approximate', [6.0, 60.25], { spatialRole: 'region', containerKeys: ['hordaland', 'norway'] })
  const COURLAND = place('ret-courland', 'Courland', 'approximate', [22.0, 57.0], { spatialRole: 'region', containerKeys: ['courland'] })
  const VIK = place('ret-vik', 'Vik', 'exact', [10.75, 59.91], { spatialRole: 'site', containerKeys: ['norway'] })
  const JUTLAND = place('ret-jutland', 'Jutland', 'approximate', [9.2011, 55.6296], { spatialRole: 'region', containerKeys: ['jutland', 'denmark'] })
  const FLANDERS = place('ret-flanders', 'Flanders', 'approximate', [3.72, 51.06], { spatialRole: 'country', containerKeys: ['flanders'] })
  const ENGLAND = place('ret-england', 'England', 'approximate', [-1.3167, 52.0667], { spatialRole: 'country', containerKeys: ['england'] })

  const egilReturn = makeEntityView([
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: HORDALAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: COURLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: VIK, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: JUTLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: FLANDERS, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: ENGLAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    // 6 closing stops back in Iceland / Borg
    { place: ICELAND, bookId: 'EGIL', relationRole: 'arrived-at' },
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: ICELAND, bookId: 'EGIL', relationRole: 'located-at' },
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
    { place: ICELAND, bookId: 'EGIL', relationRole: 'located-at' },
    { place: BORG, bookId: 'EGIL', relationRole: 'located-at' },
  ], { title: 'Egill' })
  const eg = simplifyJourneyGraph(egilReturn)
  assert.deepEqual(eg.returnSummary, {
    fromPrimary: 7,
    toPrimary: 1,
    fromName: 'England',
    toName: 'Borg',
    bookId: 'EGIL',
  })
  assertStrictSingleBookLinearChain(eg, 'Egill return')
  assertArrivalZoomClean(egilReturn, 'Egill return')
  assertZeroReciprocalAndLinearAtAllZooms(egilReturn, [null, 1, 7])

  // 3) Phanes: 1. Sais -> 2. Ephesus -> 3. Susa -> 4. Babylon, then 5 closing stops returning to Sais / Egypt!
  const SAIS = place('ret-sais', 'Sais', 'exact', [30.77, 30.96], { spatialRole: 'site', containerKeys: ['egypt'] })
  const EGYPT_RET = place('ret-egypt', 'Egypt', 'approximate', [30.8, 26.8], { spatialRole: 'country', containerKeys: ['egypt'] })
  const EPHESUS_RET = place('ret-ephesus', 'Ephesus', 'exact', [27.34, 37.94], { spatialRole: 'site', containerKeys: ['turkey'] })
  const SUSA_RET = place('ret-susa', 'Susa', 'exact', [48.25, 32.19], { spatialRole: 'site', containerKeys: ['iran'] })
  const phanesReturn = makeEntityView([
    { place: EGYPT_RET, bookId: 'EP', relationRole: 'located-at' },
    { place: SAIS, bookId: 'EP', relationRole: 'located-at' },
    { place: EPHESUS_RET, bookId: 'EP', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'EP', relationRole: 'arrived-at' },
    { place: SUSA_RET, bookId: 'EP', relationRole: 'arrived-at' },
    { place: EGYPT_RET, bookId: 'EP', relationRole: 'arrived-at' },
    { place: SAIS, bookId: 'EP', relationRole: 'located-at' },
    { place: EGYPT_RET, bookId: 'EP', relationRole: 'located-at' },
    { place: SAIS, bookId: 'EP', relationRole: 'located-at' },
    { place: SAIS, bookId: 'EP', relationRole: 'located-at' },
  ], { title: 'Phanes' })
  const pg = simplifyJourneyGraph(phanesReturn)
  assert.equal(pg.nodes[0].anchorPlace.name, 'Sais')
  assert.deepEqual(pg.returnSummary, {
    fromPrimary: 4,
    toPrimary: 1,
    fromName: 'Susa',
    toName: 'Sais',
    bookId: 'EP',
  })
  assertStrictSingleBookLinearChain(pg, 'Phanes return')
  assertArrivalZoomClean(phanesReturn, 'Phanes return')
})

test('Wave 8 Task 3 (negative guards): ZERO return arc on A->B->C->B->D, A->B->A, A->B->C->A, single flashback, return-to-M ending, Eirik, d’Artagnan, or cross-book boundaries', () => {
  // 1) A -> B -> C -> B -> D mid-journey ping-pong: ZERO return arc!
  const pingPong = makeEntityView([
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: ATHENS },
    { place: DAMASCUS },
  ])
  const ppg = simplifyJourneyGraph(pingPong)
  assert.equal(ppg.returnSummary, null)
  assert.equal(ppg.edges.some((e) => e.edgeKind === 'return'), false)

  // 2) A -> B -> A (only 2 stages) and A -> B -> C -> A -> A (only 3 stages, gap = 2 < 3): ZERO return arc!
  const shortBounce = makeEntityView([{ place: ROME }, { place: JERUSALEM }, { place: ROME }, { place: ROME }])
  assert.equal(simplifyJourneyGraph(shortBounce).returnSummary, null)

  const threeStageReturn = makeEntityView([
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: ROME },
    { place: ATHENS },
    { place: ROME },
    { place: ROME },
  ])
  assert.equal(simplifyJourneyGraph(threeStageReturn).returnSummary, null)

  // 3) Single stray closing flashback A -> B -> C -> D -> A (only 1 tail stop < 2): ZERO return arc!
  const strayFlashback = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE }, // 1 single passage mention!
  ])
  assert.equal(simplifyJourneyGraph(strayFlashback).returnSummary, null)

  // 4) Brief dip to A then returning to end at D (A -> B -> C -> D -> A -> A -> D): ZERO return arc!
  const endsAtLast = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE },
    { place: MARSEILLE },
    { place: JERUSALEM },
  ])
  assert.equal(simplifyJourneyGraph(endsAtLast).returnSummary, null)

  // 5) Scattered closing chatter where no qualifying R reaches >= 50%: ZERO return arc!
  const scatteredTail = makeEntityView([
    { place: MARSEILLE }, // #1
    { place: ROME }, // #2
    { place: ATHENS }, // #3
    { place: JERUSALEM }, // #4
    { place: MARSEILLE }, // 1/5
    { place: ROME }, // 1/5
    { place: ATHENS }, // 1/5
    { place: ROME }, // 2/5 (gap 2 < 3)
    { place: MARSEILLE }, // 2/5 = 40% < 50%!
  ])
  assert.equal(simplifyJourneyGraph(scatteredTail).returnSummary, null)

  // 6) Eirik the Red ending in Greenland & d’Artagnan ending in La Rochelle: ZERO return arc!
  const NORWAY = place('neg-norway', 'Norway', 'approximate', [10.68, 59.93], { spatialRole: 'country', containerKeys: ['norway'] })
  const ICELAND = place('neg-iceland', 'Iceland', 'approximate', [-18.0, 65.0], { spatialRole: 'country', containerKeys: ['iceland'] })
  const GREENLAND = place('neg-greenland', 'Greenland', 'approximate', [-40.0, 72.0], { spatialRole: 'country', containerKeys: ['greenland'] })
  assert.equal(
    simplifyJourneyGraph(makeEntityView([{ place: NORWAY }, { place: ICELAND }, { place: GREENLAND }], { title: 'Eirik' })).returnSummary,
    null,
  )

  const TARBES = place('neg-tarbes', 'Tarbes', 'exact', [0.07, 43.23], { spatialRole: 'site', containerKeys: ['france'] })
  const PARIS_NEG = place('neg-paris', 'Paris', 'exact', [2.35, 48.86], { spatialRole: 'site', containerKeys: ['france'] })
  const LONDON_NEG = place('neg-london', 'London', 'exact', [-0.13, 51.51], { spatialRole: 'site', containerKeys: ['england'] })
  const LA_ROCHELLE = place('neg-la-rochelle', 'La Rochelle', 'exact', [-1.15, 46.16], { spatialRole: 'site', containerKeys: ['france'] })
  assert.equal(
    simplifyJourneyGraph(makeEntityView([
      { place: TARBES },
      { place: PARIS_NEG },
      { place: LONDON_NEG },
      { place: LA_ROCHELLE },
    ], { title: 'd’Artagnan' })).returnSummary,
    null,
  )

  // 7) Cross-book boundary isolation: Book 2 visiting Book 1's Stage 1 MUST NOT emit a cross-book return arc!
  const crossBook = makeEntityView([
    { place: MARSEILLE, bookId: 'B1' },
    { place: ROME, bookId: 'B1' },
    { place: ATHENS, bookId: 'B2' },
    { place: JERUSALEM, bookId: 'B2' },
    { place: MARSEILLE, bookId: 'B2' },
    { place: MARSEILLE, bookId: 'B2' },
  ], { breakLinesAtBookBoundary: true })
  const cbg = simplifyJourneyGraph(crossBook)
  assert.equal(cbg.returnArcs.length, 0, 'return detection must never jump across a book boundary')
  assert.equal(cbg.returnSummary, null)
})

test('Wave 8 Fix 1: backward closing-return detection fires cleanly for multi-stop return journeys (Alexander via Pasargadae/Ecbatana -> Babylon + Athens eulogy; Egill via mid-saga Norway -> Borg) while rejecting false positives', () => {
  const AMPHIPOLIS = place('fix1-amphipolis', 'Amphipolis', 'exact', [23.85, 40.82], { spatialRole: 'site', containerKeys: ['greece'] })
  const ATHENS_F1 = place('fix1-athens', 'Athens', 'exact', [23.73, 37.97], { spatialRole: 'site', containerKeys: ['greece'] })
  const TYRE_F1 = place('fix1-tyre', 'Tyre', 'exact', [35.2, 33.27], { spatialRole: 'site', containerKeys: ['lebanon'] })
  const ALEXANDRIA_F1 = place('fix1-alexandria', 'Alexandria', 'exact', [29.89, 31.2], { spatialRole: 'site', containerKeys: ['egypt'] })
  const LIBYA_F1 = place('fix1-libya', 'Libya', 'approximate', [21.58, 32.45], { spatialRole: 'country', containerKeys: ['libya'] })
  const BABYLON_F1 = place('fix1-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const EUPHRATES_F1 = place('fix1-euphrates', 'Euphrates', 'approximate', [44.42, 32.54], { spatialRole: 'river', containerKeys: ['iraq'] })
  const ARABIA_F1 = place('fix1-arabia', 'Arabia', 'approximate', [35.35, 30.07], { spatialRole: 'region', containerKeys: ['arabia'] })
  const PASARGADAE_F1 = place('fix1-pasargadae', 'Pasargadae', 'exact', [53.18, 30.2], { spatialRole: 'site', containerKeys: ['iran'] })
  const ECBATANA_F1 = place('fix1-ecbatana', 'Ecbatana', 'exact', [48.52, 34.81], { spatialRole: 'site', containerKeys: ['iran'] })
  const BACTRA_F1 = place('fix1-bactra', 'Bactra', 'exact', [66.9, 36.77], { spatialRole: 'site', containerKeys: ['afghanistan'] })
  const INDUS_F1 = place('fix1-indus', 'Indus', 'approximate', [72.65, 34.03], { spatialRole: 'river', containerKeys: ['pakistan'] })

  // 1) Alexander with long mid-return campaign after Indus (Indus stays + Pasargadae/Ecbatana
  //    march that diluted Babylon to 14% under the old tail-share rule), ending with 11
  //    consecutive passages at Babylon/Euphrates + 1 isolated Athens eulogy!
  const alexanderContiguousClosing = makeEntityView([
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: TYRE_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ALEXANDRIA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ECBATANA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // last primary stage M
    // Long Indus + mid-return march diluting Babylon across 40+ tail passages:
    ...Array.from({ length: 10 }, (_, idx) => ({
      place: idx % 2 === 0 ? BACTRA_F1 : INDUS_F1,
      bookId: 'ARRIAN',
      relationRole: 'located-at',
      itemIndices: [9 + idx * 3, 10 + idx * 3, 11 + idx * 3],
    })),
    ...Array.from({ length: 6 }, (_, idx) => ({
      place: idx % 2 === 0 ? PASARGADAE_F1 : ECBATANA_F1,
      bookId: 'ARRIAN',
      relationRole: 'arrived-at',
      itemIndices: [40 + idx * 2, 41 + idx * 2],
    })),
    // Book 7: 11 consecutive closing passages at Babylon/Euphrates + 1 lone Athens eulogy!
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [60, 61, 62] },
    { place: EUPHRATES_F1, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [64, 65, 66] },
    { place: EUPHRATES_F1, bookId: 'ARRIAN', relationRole: 'passes-through' },
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [68, 69, 70] },
    { place: ATHENS_F1, bookId: 'ARRIAN', relationRole: 'located-at' }, // 1-passage eulogy
  ], { title: 'Alexander' })

  const alexG1 = simplifyJourneyGraph(alexanderContiguousClosing)
  assert.ok(alexG1.returnSummary, 'Alexander multi-stop return must emit closing return to Babylon')
  assert.equal(alexG1.returnSummary.fromName, 'Indus')
  assert.equal(alexG1.returnSummary.toName, 'Babylon')
  assert.ok(alexG1.returnSummary.fromPrimary - alexG1.returnSummary.toPrimary >= 3)
  assertStrictSingleBookLinearChain(alexG1, 'Alexander multi-stop return')
  assertArrivalZoomClean(alexanderContiguousClosing, 'Alexander multi-stop return')
  assertZeroReciprocalAndLinearAtAllZooms(alexanderContiguousClosing, [null, 1, 5, 9])

  // 2) Real Arrian Book 7 tail: single 1-passage Pallacopas/Arabia side-note inside the
  //    closing Babylon stay (`Babylon(3) -> Euphrates(1) -> Arabia(1) -> Babylon(2) -> Athens(1)`).
  const alexanderWithArabiaSideNote = makeEntityView([
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: TYRE_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ALEXANDRIA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ECBATANA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [9, 10, 11, 12] },
    { place: ECBATANA_F1, bookId: 'ARRIAN', relationRole: 'located-at', itemIndices: [13, 14] },
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [15, 16, 17] },
    { place: EUPHRATES_F1, bookId: 'ARRIAN', relationRole: 'passes-through' },
    { place: ARABIA_F1, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // 1-passage Pallacopas side-note
    { place: BABYLON_F1, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [20, 21] },
    { place: ATHENS_F1, bookId: 'ARRIAN', relationRole: 'located-at' }, // 1-passage eulogy
  ], { title: 'Alexander' })
  const alexG2 = simplifyJourneyGraph(alexanderWithArabiaSideNote)
  assert.ok(alexG2.returnSummary, 'Alexander Book 7 closing stay with 1-passage Arabia side-note must fire')
  assert.equal(alexG2.returnSummary.fromName, 'Indus')
  assert.equal(alexG2.returnSummary.toName, 'Babylon')
  assertStrictSingleBookLinearChain(alexG2, 'Alexander Book 7 side-note')

  // 3) Egill with mid-saga Norway campaigns (35-stop tail previously diluting Borg to 44%),
  //    ending with 4 consecutive closing stops (weight 10, 100%) back at 1:Borg / Iceland!
  const BORG_F1 = place('fix1-borg', 'Borg', 'exact', [-21.9154, 64.5615], { spatialRole: 'site', containerKeys: ['iceland'] })
  const ICELAND_F1 = place('fix1-iceland', 'Iceland', 'approximate', [-18.0, 65.0], { spatialRole: 'country', containerKeys: ['iceland'] })
  const HORDALAND_F1 = place('fix1-hordaland', 'Hordaland', 'approximate', [6.0, 60.25], { spatialRole: 'region', containerKeys: ['hordaland', 'norway'] })
  const COURLAND_F1 = place('fix1-courland', 'Courland', 'approximate', [22.0, 57.0], { spatialRole: 'region', containerKeys: ['courland'] })
  const DENMARK_F1 = place('fix1-denmark', 'Denmark', 'approximate', [8.92, 55.77], { spatialRole: 'country', containerKeys: ['denmark'] })
  const VIK_F1 = place('fix1-vik', 'Vik', 'exact', [10.5, 59.33], { spatialRole: 'site', containerKeys: ['norway'] })
  const FLANDERS_F1 = place('fix1-flanders', 'Flanders', 'approximate', [2.99, 50.74], { spatialRole: 'country', containerKeys: ['flanders'] })
  const NORWAY_F1 = place('fix1-norway', 'Norway', 'approximate', [8.91, 61.13], { spatialRole: 'country', containerKeys: ['norway'] })

  const egilMultiStop = makeEntityView([
    { place: BORG_F1, bookId: 'EGIL', relationRole: 'located-at' }, // #1 Borg
    { place: HORDALAND_F1, bookId: 'EGIL', relationRole: 'arrived-at' }, // #2 Hordaland
    { place: COURLAND_F1, bookId: 'EGIL', relationRole: 'arrived-at' }, // #3 Courland
    { place: DENMARK_F1, bookId: 'EGIL', relationRole: 'arrived-at' }, // #4 Denmark
    { place: VIK_F1, bookId: 'EGIL', relationRole: 'arrived-at' }, // #5 Vik
    { place: FLANDERS_F1, bookId: 'EGIL', relationRole: 'arrived-at' }, // #6 Flanders (lastNode M)
    // Heavy mid-saga Norway campaigns (weight 28 across Hordaland/Vik/Norway):
    ...Array.from({ length: 14 }, (_, idx) => ({
      place: idx % 3 === 0 ? HORDALAND_F1 : idx % 3 === 1 ? VIK_F1 : NORWAY_F1,
      bookId: 'EGIL',
      relationRole: 'arrived-at',
      itemIndices: [6 + idx * 2, 7 + idx * 2],
    })),
    // Ch 80-91: 4 consecutive closing stops (weight 10, 100%) back at Iceland / Borg!
    { place: ICELAND_F1, bookId: 'EGIL', relationRole: 'arrived-at', itemIndices: [40, 41] },
    { place: BORG_F1, bookId: 'EGIL', relationRole: 'located-at', itemIndices: [42, 43, 44, 45] },
    { place: ICELAND_F1, bookId: 'EGIL', relationRole: 'located-at', itemIndices: [46, 47] },
    { place: BORG_F1, bookId: 'EGIL', relationRole: 'located-at', itemIndices: [48, 49] },
  ], { title: 'Egill' })

  const egilG = simplifyJourneyGraph(egilMultiStop)
  assert.deepEqual(egilG.returnSummary, {
    fromPrimary: 6,
    toPrimary: 1,
    fromName: 'Flanders',
    toName: 'Borg',
    bookId: 'EGIL',
  })
  assertStrictSingleBookLinearChain(egilG, 'Egill multi-stop return')
  assertArrivalZoomClean(egilMultiStop, 'Egill multi-stop return')
  assertZeroReciprocalAndLinearAtAllZooms(egilMultiStop, [null, 1, 6])

  // 4) Strict negative guards for epilogue skipping & bridging:
  //    - Epilogue skip requires closingRunWeight >= 3 (weight 2 before 1-passage epilogue stays null).
  const tooShortBeforeEpilogue = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE, itemIndices: [4, 5] }, // weight 2 < 3
    { place: ATHENS }, // 1-passage epilogue
  ])
  assert.equal(simplifyJourneyGraph(tooShortBeforeEpilogue).returnSummary, null)

  //    - Never skip a multi-passage epilogue (weight >= 2) or a return back to lastNode M.
  const twoPassageEpilogue = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE, itemIndices: [4, 5, 6, 7] },
    { place: ATHENS, itemIndices: [8, 9] }, // 2-passage ending at Athens (gap 1 < 3)
  ])
  assert.equal(simplifyJourneyGraph(twoPassageEpilogue).returnSummary, null)

  const endsBackAtLastNode = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE, itemIndices: [4, 5, 6, 7] },
    { place: JERUSALEM }, // returns to lastNode M itself -> no closing return!
  ])
  assert.equal(simplifyJourneyGraph(endsBackAtLastNode).returnSummary, null)

  //    - Lone 1-passage closing mention never bridges across an earlier interruption.
  const loneClosingNeverBridges = makeEntityView([
    { place: MARSEILLE },
    { place: ROME },
    { place: ATHENS },
    { place: JERUSALEM },
    { place: MARSEILLE }, // w=1
    { place: ROME }, // w=1
    { place: MARSEILLE }, // w=1
  ])
  assert.equal(simplifyJourneyGraph(loneClosingNeverBridges).returnSummary, null)
})

test('Wave 8 Fix 2 (Rule 4b): shadowed bare-country pruning folds Alexander’s Bihar India spike into Indus (carrying Hydaspes in India) while preserving Libya, Persia, Denmark, England, Eirik, and cross-book isolation', () => {
  const AMPHIPOLIS = place('r4b-amphipolis', 'Amphipolis', 'exact', [23.85, 40.82], { spatialRole: 'site', containerKeys: ['greece'] })
  const TYRE_R4B = place('r4b-tyre', 'Tyre', 'exact', [35.2, 33.27], { spatialRole: 'site', containerKeys: ['lebanon'] })
  const ALEXANDRIA_R4B = place('r4b-alexandria', 'Alexandria', 'exact', [29.89, 31.2], { spatialRole: 'site', containerKeys: ['egypt'] })
  const LIBYA_R4B = place('r4b-libya', 'Libya', 'approximate', [21.58, 32.45], { spatialRole: 'country', containerKeys: ['libya', 'wikidata:Q1016'] })
  const BABYLON_R4B = place('r4b-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const PASARGADAE_R4B = place('r4b-pasargadae', 'Pasargadae', 'exact', [53.18, 30.2], { spatialRole: 'site', containerKeys: ['iran'] })
  const BACTRA_R4B = place('r4b-bactra', 'Bactra', 'exact', [66.9, 36.77], { spatialRole: 'site', containerKeys: ['afghanistan'] })
  const INDIA_BIHAR = place('r4b-india', 'India', 'approximate', [84.59, 25.56], { spatialRole: 'country', containerKeys: ['india', 'wikidata:Q668'] })
  const INDUS_PAK = place('r4b-indus', 'Indus', 'approximate', [72.65, 34.03], { spatialRole: 'river', containerKeys: ['pakistan', 'wikidata:Q843'] })
  const HYDASPES_IND = place('r4b-hydaspes', 'Hydaspes', 'approximate', [75.25, 33.53], { spatialRole: 'river', containerKeys: ['india', 'wikidata:Q668'] })

  // 1) Alexander exact sequence: Bactra -> India(Bihar) -> Indus(Pakistan) -> Hydaspes(India, folded onto Indus).
  //    Rule 4b prunes bare 13:India into Indus (carrying Hydaspes inside India!), eliminating
  //    the 1,250 km Bihar spike while preserving bare Libya (no finer Libyan town on another node)!
  const alexanderIndiaPrune = makeEntityView([
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: TYRE_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ALEXANDRIA_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: PASARGADAE_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDIA_BIHAR, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // stop 8: bare country before Indus!
    { place: INDUS_PAK, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // stop 9: Indus (Pakistan)
    { place: INDIA_BIHAR, bookId: 'ARRIAN', relationRole: 'located-at' }, // stop 10: India before Hydaspes arrives
    { place: HYDASPES_IND, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // stop 11: Hydaspes (India Q668, folds onto Indus!)
    { place: BABYLON_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at', itemIndices: [11, 12, 13, 14] },
  ], { title: 'Alexander' })

  const ag = simplifyJourneyGraph(alexanderIndiaPrune)
  const names = ag.nodes.map((n) => n.anchorPlace.name)
  assert.equal(names.includes('India'), false, 'bare India (Bihar) must be pruned into Indus')
  assert.equal(names.includes('Indus'), true, 'Indus must survive as the primary eastern stage')
  assert.equal(names.includes('Libya'), true, 'bare Libya with no finer Libyan site must be preserved')
  assert.deepEqual(names, ['Amphipolis', 'Tyre', 'Alexandria', 'Libya', 'Babylon', 'Pasargadae', 'Bactra', 'Indus'])

  const indiaStop8 = ag.annotationByStop.get(8)
  assert.equal(indiaStop8.isPrimary, false)
  assert.equal(indiaStop8.primaryNumber, 8)
  assert.equal(indiaStop8.displayLabel, '8a')
  assert.equal(indiaStop8.subReason, 'container')
  assert.equal(indiaStop8.matchedContainerName, 'India')
  assert.equal(formatSimplifiedSubStopNote(indiaStop8, 'India'), 'In India (stop 8)')

  const indusStop9 = ag.annotationByStop.get(9)
  assert.equal(indusStop9.isPrimary, true)
  assert.equal(indusStop9.primaryNumber, 8)
  assert.equal(indusStop9.displayLabel, '8')

  assert.deepEqual(ag.returnSummary, {
    fromPrimary: 8,
    toPrimary: 5,
    fromName: 'Indus',
    toName: 'Babylon',
    bookId: 'ARRIAN',
  })
  assertStrictSingleBookLinearChain(ag, 'Alexander Rule 4b')
  assertArrivalZoomClean(alexanderIndiaPrune, 'Alexander Rule 4b')
  assertChronologicalCleanSubStops(alexanderIndiaPrune, ag, 'Alexander Rule 4b')
  assertZeroReciprocalAndLinearAtAllZooms(alexanderIndiaPrune, [null, 1, 5, 8, 9, 11])
  assertNoDiscOrBadgeCollisions(journeyMapData(alexanderIndiaPrune, { showLines: true, graphMode: 'simplified' }))

  // 2) Bare country C appearing AFTER P (`Indus -> India -> Hydaspes(folded onto Indus)`):
  //    Rule 4b folds C back onto earlier P with subReason === 'container-return'!
  const indiaAfterIndus = makeEntityView([
    { place: AMPHIPOLIS, bookId: 'ARRIAN', relationRole: 'departed-from' },
    { place: BABYLON_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA_R4B, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS_PAK, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDIA_BIHAR, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // stop 5: after Indus, before Hydaspes!
    { place: HYDASPES_IND, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // stop 6: folds onto Indus!
  ], { title: 'Alexander' })
  const iai = simplifyJourneyGraph(indiaAfterIndus)
  assert.deepEqual(iai.nodes.map((n) => n.anchorPlace.name), ['Amphipolis', 'Babylon', 'Bactra', 'Indus'])
  const stop5 = iai.annotationByStop.get(5)
  assert.equal(stop5.isPrimary, false)
  assert.equal(stop5.primaryNumber, 4)
  assert.equal(stop5.subReason, 'container-return')
  assert.equal(stop5.matchedContainerName, 'India')
  assert.equal(formatSimplifiedSubStopNote(stop5, 'India'), 'Returned to India (last stop: Indus, stop 4)')
  assertStrictSingleBookLinearChain(iai, 'India after Indus')
  assertChronologicalCleanSubStops(indiaAfterIndus, iai, 'India after Indus')

  // 3) Preservation guards: Eirik (Norway -> Iceland -> Greenland) and Phanes (Persia) stay untouched!
  const NORWAY_R4B = place('r4b-norway', 'Norway', 'approximate', [10.68, 59.93], { spatialRole: 'country', containerKeys: ['norway'] })
  const ICELAND_R4B = place('r4b-iceland', 'Iceland', 'approximate', [-18.0, 65.0], { spatialRole: 'country', containerKeys: ['iceland'] })
  const GREENLAND_R4B = place('r4b-greenland', 'Greenland', 'approximate', [-40.0, 72.0], { spatialRole: 'country', containerKeys: ['greenland'] })
  const eirikG = simplifyJourneyGraph(makeEntityView([
    { place: NORWAY_R4B, bookId: 'EIRIK' },
    { place: ICELAND_R4B, bookId: 'EIRIK' },
    { place: GREENLAND_R4B, bookId: 'EIRIK' },
  ], { title: 'Eirik the Red' }))
  assert.deepEqual(eirikG.nodes.map((n) => n.anchorPlace.name), ['Norway', 'Iceland', 'Greenland'])
  assert.equal(eirikG.returnSummary, null)

  const SAIS_R4B = place('r4b-sais', 'Sais', 'exact', [30.77, 30.96], { spatialRole: 'site', containerKeys: ['egypt'] })
  const OLYMPIA_R4B = place('r4b-olympia', 'Olympia', 'exact', [21.63, 37.64], { spatialRole: 'site', containerKeys: ['greece'] })
  const PERSIA_R4B = place('r4b-persia', 'Persia', 'approximate', [58.13, 33.78], { spatialRole: 'country', containerKeys: ['persia'] })
  const ACCHO_R4B = place('r4b-accho', 'Accho', 'exact', [35.08, 32.93], { spatialRole: 'site', containerKeys: ['israel'] })
  const phanesG = simplifyJourneyGraph(makeEntityView([
    { place: SAIS_R4B, bookId: 'EP' },
    { place: OLYMPIA_R4B, bookId: 'EP' },
    { place: PERSIA_R4B, bookId: 'EP' },
    { place: ACCHO_R4B, bookId: 'EP' },
    { place: SAIS_R4B, bookId: 'EP', itemIndices: [4, 5, 6] },
  ], { title: 'Phanes' }))
  assert.deepEqual(phanesG.nodes.map((n) => n.anchorPlace.name), ['Sais', 'Olympia', 'Persia', 'Accho'])
  assert.deepEqual(phanesG.returnSummary, {
    fromPrimary: 4,
    toPrimary: 1,
    fromName: 'Accho',
    toName: 'Sais',
    bookId: 'EP',
  })

  // 4) Cross-book boundary isolation: bare India in Book 1 MUST NOT be pruned by Indus/Hydaspes in Book 2!
  const acrossBooks = makeEntityView([
    { place: BACTRA_R4B, bookId: 'B1' },
    { place: INDIA_BIHAR, bookId: 'B1' },
    { place: INDUS_PAK, bookId: 'B2' },
    { place: HYDASPES_IND, bookId: 'B2' },
  ], { breakLinesAtBookBoundary: true })
  assert.equal(
    simplifyJourneyGraph(acrossBooks).nodes.some((n) => n.anchorPlace.name === 'India'),
    true,
    'Rule 4b must never prune a bare country across a book boundary',
  )
})

test('Exact anchor hijack guard: Planchet’s St. Omer is never hijacked by distant later Festubert (39 km > 15 km), while same-city upgrades (<= 15 km), approximate region firstStop alignment, and preview headings stay consistent', () => {
  // 1) Real Planchet geometry from The Three Musketeers:
  //    Stage 1 Paris -> Stage 2 Calais -> Stage 3 exact St. Omer (c20/50, count 1) ->
  //    Stage 4 London -> Stage 5 La Rochelle -> 44 chapters later Festubert (c64/29, c65/4,
  //    39 km away, count 2) folds into Stage 3 within 46 px at overview zoom.
  //    Festubert MUST NOT hijack exact St. Omer's anchor!
  const PARIS_P = place('planchet-paris', 'Paris', 'exact', [2.3522, 48.8566], { spatialRole: 'site', containerKeys: ['france'] })
  const CALAIS_P = place('planchet-calais', 'Calais', 'exact', [1.8587, 50.9513], { spatialRole: 'site', containerKeys: ['france'] })
  const ST_OMER = place('planchet-st-omer', 'St. Omer', 'exact', [2.261, 50.748], { spatialRole: 'site', containerKeys: ['france'] })
  const LONDON_P = place('planchet-london', 'London', 'exact', [-0.1276, 51.5072], { spatialRole: 'site', containerKeys: ['england'] })
  const LA_ROCHELLE_P = place('planchet-la-rochelle', 'La Rochelle', 'exact', [-1.1511, 46.1603], { spatialRole: 'site', containerKeys: ['france'] })
  const FESTUBERT = place('planchet-festubert', 'Festubert', 'exact', [2.737, 50.543], { spatialRole: 'site', containerKeys: ['france'] })
  const FAR_SOUTH = place('planchet-rome', 'Rome', 'exact', [12.4964, 41.9028], { spatialRole: 'site', containerKeys: ['italy'] })

  const planchet = makeEntityView([
    { place: PARIS_P, bookId: 'TM', relationRole: 'departed-from' }, // stop 1
    { place: ST_OMER, bookId: 'TM', relationRole: 'arrived-at' }, // stop 2: Stage 2 (exact St. Omer, count 1)
    { place: LONDON_P, bookId: 'TM', relationRole: 'arrived-at' }, // stop 3
    { place: LA_ROCHELLE_P, bookId: 'TM', relationRole: 'arrived-at' }, // stop 4
    { place: FAR_SOUTH, bookId: 'TM', relationRole: 'arrived-at' }, // stop 5: sets overview zoom where 39 km <= 46 px
    { place: FESTUBERT, bookId: 'TM', relationRole: 'arrived-at' }, // stop 6: 39 km from St. Omer, 44 chapters later!
    { place: PARIS_P, bookId: 'TM', relationRole: 'located-at' }, // stop 7: separates Festubert visits so buildJourney keeps 2 distinct stops
    { place: FESTUBERT, bookId: 'TM', relationRole: 'arrived-at' }, // stop 8: count=2 >= 2 * initialCount
  ], { title: 'Planchet' })

  const pg = simplifyJourneyGraph(planchet)
  assert.ok(screenDistPx(ST_OMER.point, FESTUBERT.point, pg.arrivalZoom) <= 46, 'Festubert must fall within 46 px of St. Omer at arrivalZoom')
  const stOmerNode = pg.nodes.find((node) => node.memberStopNumbers.includes(2))
  assert.ok(stOmerNode, 'St. Omer stop must belong to a primary stage')
  assert.equal(stOmerNode.anchorPlace.name, 'St. Omer', 'distant later Festubert (39 km > 15 km) must never hijack exact St. Omer')
  assert.equal(stOmerNode.memberStopNumbers.includes(6), true, 'first Festubert visit folds into St. Omer stage at overview zoom')
  assert.equal(stOmerNode.memberStopNumbers.includes(8), true, 'second Festubert visit folds into St. Omer stage (count=2 >= 2x initial)')
  const festubertAnn = pg.annotationByStop.get(6)
  assert.equal(festubertAnn.isPrimary, false)
  assert.equal(festubertAnn.subReason, 'nearby')
  assert.equal(festubertAnn.anchorName, 'St. Omer')
  assert.equal(formatSimplifiedSubStopNote(festubertAnn, 'Festubert'), 'Near St. Omer (stop 2)')

  const planchetMap = journeyMapData(planchet, { showLines: true, graphMode: 'simplified' })
  const stOmerDisc = journeyFeaturesAtZoom(planchetMap.markers, pg.arrivalZoom).find((d) => d.properties.placeName === 'St. Omer')
  assert.ok(stOmerDisc)
  assert.equal(stOmerDisc.properties.firstStop, 2, 'St. Omer disc opens St. Omer stop (stop 2)')
  assertStrictSingleBookLinearChain(pg, 'Planchet St. Omer')
  assertArrivalZoomClean(planchet, 'Planchet St. Omer')

  // Also ensure Calais (29 km from St. Omer) in a wider route never hijacks exact St. Omer when arriving later!
  const widePlanchet = makeEntityView([
    { place: PARIS_P, bookId: 'TM', relationRole: 'departed-from' },
    { place: ST_OMER, bookId: 'TM', relationRole: 'arrived-at' },
    { place: LONDON_P, bookId: 'TM', relationRole: 'arrived-at' },
    { place: LA_ROCHELLE_P, bookId: 'TM', relationRole: 'arrived-at' },
    { place: FAR_SOUTH, bookId: 'TM', relationRole: 'arrived-at' },
    { place: CALAIS_P, bookId: 'TM', relationRole: 'arrived-at' },
    { place: PARIS_P, bookId: 'TM', relationRole: 'located-at' },
    { place: CALAIS_P, bookId: 'TM', relationRole: 'arrived-at' },
  ], { title: 'Planchet' })
  assert.equal(simplifyJourneyGraph(widePlanchet).nodes[1].anchorPlace.name, 'St. Omer')

  // 2) Same-city exact upgrades <= 15 km (e.g. Bethlehem -> Jerusalem at 7.1 km) STILL upgrade cleanly!
  const BETHLEHEM = place('exact-bethlehem', 'Bethlehem', 'exact', [35.2024, 31.7054], { spatialRole: 'site', containerKeys: ['israel'] })
  const bethlehemToJerusalem = makeEntityView([
    { place: NAZARETH, bookId: 'LUK', relationRole: 'departed-from' },
    { place: BETHLEHEM, bookId: 'LUK', relationRole: 'arrived-at' }, // stop 2: exact Bethlehem (count 1)
    { place: EGYPT, bookId: 'LUK', relationRole: 'arrived-at' }, // stop 3: leaves initial stay
    { place: JERUSALEM, bookId: 'LUK', relationRole: 'arrived-at' }, // stop 4: ~7.1 km <= 15 km
    { place: EGYPT, bookId: 'LUK', relationRole: 'located-at' }, // stop 5: keeps Jerusalem as 2 distinct stops
    { place: JERUSALEM, bookId: 'LUK', relationRole: 'arrived-at' }, // stop 6: count 2 >= 2 * 1
  ])
  const bj = simplifyJourneyGraph(bethlehemToJerusalem)
  assert.equal(bj.nodes[1].anchorPlace.name, 'Jerusalem', 'same-city exact upgrade <= 15 km (Bethlehem -> Jerusalem) still upgrades')

  // 3) Legitimate approximate-region upgrades (Sea of Galilee -> Capernaum, Judea -> Jerusalem)
  //    set the simplified disc's `firstStop` to the earliest member stop matching `anchorPlace`!
  const regionUpgrades = makeEntityView([
    { place: NAZARETH, bookId: 'MRK', relationRole: 'departed-from' }, // stop 1
    { place: SEA_OF_GALILEE, bookId: 'MRK', relationRole: 'located-at' }, // stop 2 (approx region)
    { place: CAPERNAUM, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 3 (earliest Capernaum!)
    { place: TYRE, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 4
    { place: JUDEA, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 5 (approx region)
    { place: BETHANY, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 6
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 7 (earliest Jerusalem!)
    { place: BETHANY, bookId: 'MRK', relationRole: 'located-at' }, // stop 8
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 9
    { place: OLIVET, bookId: 'MRK', relationRole: 'located-at' }, // stop 10
    { place: JERUSALEM, bookId: 'MRK', relationRole: 'arrived-at' }, // stop 11 (count=3 -> Jerusalem beats Bethany)
  ])
  const rg = simplifyJourneyGraph(regionUpgrades)
  const regionMap = journeyMapData(regionUpgrades, { showLines: true, graphMode: 'simplified' })
  const regionDiscs = journeyFeaturesAtZoom(regionMap.markers, rg.arrivalZoom)
  const capDisc = regionDiscs.find((d) => d.properties.placeName === 'Capernaum')
  const jerDisc = regionDiscs.find((d) => d.properties.placeName === 'Jerusalem')
  assert.ok(capDisc && jerDisc)
  assert.equal(capDisc.properties.firstStop, 3, 'upgraded Capernaum disc opens Capernaum stop (3), not Sea of Galilee (2)')
  assert.equal(jerDisc.properties.firstStop, 7, 'upgraded Jerusalem disc opens Jerusalem stop (7), not Judea (5)')

  // 4) WorldMap preview heading guard: folded sub-stops whose placeLabel differs from the disc
  //    anchor lead with their own place name and explain disc context in the subtitle.
  assert.deepEqual(
    resolveJourneyPreviewHeading({
      previewTitle: 'Festubert',
      previewSubtitle: null,
      stopPlaceLabel: 'Festubert',
      discName: 'St. Omer',
      discPlaceName: 'St. Omer',
      shared: true,
      stopsLabel: 'Stop 2 · 3 passages',
    }),
    { title: 'Festubert', subtitle: 'Near St. Omer · Stop 2 · 3 passages' },
  )
  assert.deepEqual(
    resolveJourneyPreviewHeading({
      previewTitle: 'Festubert',
      previewSubtitle: null,
      stopPlaceLabel: 'Festubert',
      discName: 'St. Omer',
      discPlaceName: 'St. Omer',
      shared: false,
      stopsLabel: null,
    }),
    { title: 'Festubert', subtitle: 'Near St. Omer' },
  )
  // Matching place keeps the disc's group name and stopsLabel cleanly.
  assert.deepEqual(
    resolveJourneyPreviewHeading({
      previewTitle: 'The Luxembourg',
      previewSubtitle: null,
      stopPlaceLabel: 'The Luxembourg',
      discName: 'The Luxembourg and 8 places nearby',
      discPlaceName: 'The Luxembourg',
      shared: true,
      stopsLabel: 'Stops 1, 12 and 30',
    }),
    { title: 'The Luxembourg and 8 places nearby', subtitle: 'Stops 1, 12 and 30' },
  )
  // Multi-place cluster stop (no single stopPlaceLabel) preserves disc title and cluster subtitle.
  assert.deepEqual(
    resolveJourneyPreviewHeading({
      previewTitle: 'Genesis 2:14',
      previewSubtitle: 'Euphrates · Tigris',
      stopPlaceLabel: null,
      discName: 'Euphrates',
      discPlaceName: 'Euphrates',
      shared: false,
      stopsLabel: null,
    }),
    { title: 'Euphrates', subtitle: 'Euphrates · Tigris' },
  )
})

test('Chronology guards: Stage 1 never hijacked by post-departure return (Thermopylae after Thrace) and isolated early spikes defer to primary campaign presence (Ephesus before Cappadocia)', () => {
  const PELOPONNESUS = place('chr-pelop', 'Peloponnesus', 'approximate', [22.3, 37.4], { spatialRole: 'region', containerKeys: ['greece'] })
  const THRACE = place('chr-thrace', 'Thrace', 'approximate', [26.0, 42.0], { spatialRole: 'region', containerKeys: ['thrace'] })
  const THERMOPYLAE = place('chr-thermopylae', 'Thermopylae', 'exact', [22.54, 38.80], { spatialRole: 'site', containerKeys: ['greece'] })
  const EPHESUS = place('chr-ephesus', 'Ephesus', 'exact', [27.34, 37.94], { spatialRole: 'site', containerKeys: ['turkey'] })
  const HALICARNASSUS = place('chr-hali', 'Halicarnassus', 'exact', [27.42, 37.04], { spatialRole: 'site', containerKeys: ['turkey'] })
  const CAPPADOCIA = place('chr-cappadocia', 'Cappadocia', 'approximate', [34.84, 38.67], { spatialRole: 'region', containerKeys: ['turkey'] })
  const TYRE = place('chr-tyre', 'Tyre', 'exact', [35.2, 33.3], { spatialRole: 'site', containerKeys: ['lebanon'] })
  const ALEXANDRIA = place('chr-alexandria', 'Alexandria', 'exact', [29.9, 31.2], { spatialRole: 'site', containerKeys: ['egypt'] })
  const LIBYA = place('chr-libya', 'Libya', 'approximate', [17.0, 27.0], { spatialRole: 'country', containerKeys: ['libya'] })
  const BABYLON = place('chr-babylon', 'Babylon', 'exact', [44.42, 32.54], { spatialRole: 'site', containerKeys: ['iraq'] })
  const BACTRA = place('chr-bactra', 'Bactra', 'exact', [66.9, 36.77], { spatialRole: 'site', containerKeys: ['afghanistan'] })
  const INDUS = place('chr-indus', 'Indus', 'approximate', [71.2, 31.8], { spatialRole: 'river', containerKeys: ['india'] })

  // 1) Peloponnesus (1.1.2) -> Thrace (1.1.3) -> Thermopylae (1.7.3) -> isolated early Cappadocia spike (1.16.2)
  //    -> Ephesus (1.17) -> Halicarnassus (1.20) -> Cappadocia primary arrival (2.4) -> Tyre -> Alexandria -> Libya -> Babylon -> Bactra -> Indus.
  const campaign = makeEntityView([
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: THRACE, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: THERMOPYLAE, bookId: 'ARRIAN', relationRole: 'passes-through' },
    { place: THRACE, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: CAPPADOCIA, bookId: 'ARRIAN', relationRole: 'located-at' }, // isolated early spike!
    { place: EPHESUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HALICARNASSUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: EPHESUS, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: CAPPADOCIA, bookId: 'ARRIAN', relationRole: 'arrived-at' }, // true campaign arrival!
    { place: CAPPADOCIA, bookId: 'ARRIAN', relationRole: 'located-at' },
    { place: TYRE, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: ALEXANDRIA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: LIBYA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
  ], { title: 'Alexander' })

  const g = simplifyJourneyGraph(campaign)
  const names = g.nodes.map((n) => n.anchorPlace.name)
  assert.equal(names[0], 'Peloponnesus', 'Stage 1 must remain Peloponnesus (never hijacked by post-departure Thermopylae)')
  assert.equal(names.includes('Thermopylae'), false, 'Post-departure Thermopylae folds under Stage 1 rather than inverting before Thrace')
  assert.ok(names.indexOf('Thrace') > names.indexOf('Peloponnesus'), 'Thrace follows Peloponnesus')
  const ephesusIdx = names.indexOf('Ephesus')
  const cappadociaIdx = names.indexOf('Cappadocia')
  assert.ok(ephesusIdx >= 0 && cappadociaIdx >= 0, `Both Ephesus and Cappadocia must be primary stages, got ${JSON.stringify(names)}`)
  assert.ok(ephesusIdx < cappadociaIdx, `Ephesus (${ephesusIdx + 1}) must precede Cappadocia (${cappadociaIdx + 1}), got ${JSON.stringify(names)}`)
  assert.ok(cappadociaIdx < names.indexOf('Tyre'), 'Cappadocia must precede Tyre')
  assertStrictSingleBookLinearChain(g, 'alexander-chronology')
  assertArrivalZoomClean(campaign, 'alexander-chronology')
  assertZeroReciprocalAndLinearAtAllZooms(campaign, [null, 1, 5])

  // 2) Rule 4b border-river crossing: bare country followed by a border river and then a finer
  //    site/river inside that country (`Bactra -> India -> Indus(river) -> Hydaspes(in India)`)
  //    folds the phantom country centroid onto Hydaspes without jumping over foreign countries.
  const INDIA = place('chr-india', 'India', 'approximate', [84.59, 25.56], { spatialRole: 'country', containerKeys: ['india'] })
  const INDUS_DELTA = place('chr-indus-delta', 'Indus', 'approximate', [67.43, 23.99], { spatialRole: 'river', containerKeys: ['pakistan'] })
  const HYDASPES = place('chr-hydaspes', 'Hydaspes', 'approximate', [75.25, 33.53], { spatialRole: 'river', containerKeys: ['india'] })
  const riverBorder = makeEntityView([
    { place: PELOPONNESUS, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BABYLON, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: BACTRA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDIA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: INDUS_DELTA, bookId: 'ARRIAN', relationRole: 'arrived-at' },
    { place: HYDASPES, bookId: 'ARRIAN', relationRole: 'arrived-at' },
  ], { title: 'Alexander border river' })
  const rg = simplifyJourneyGraph(riverBorder)
  const rNames = rg.nodes.map((n) => n.anchorPlace.name)
  assert.equal(rNames.includes('India'), false, `Phantom bare-country India must fold into Hydaspes across border river Indus, got ${JSON.stringify(rNames)}`)
  assert.ok(rNames.includes('Indus') && rNames.includes('Hydaspes'))
  assertStrictSingleBookLinearChain(rg, 'alexander-border-river')
})
