// The hand-inked journey geometry (src/components/atlas/world/journey-arcs.ts): every
// leg follows its great circle bowed gently to the right of travel by the same share of
// its length, so short and long legs curve alike and an arc on its own never doubles back
// over the way out; the antimeridian splits cleanly, and nothing is ever drawn for a
// degenerate or unlocatable leg.

import assert from 'node:assert/strict'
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
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { greatCircleDistanceKm, journeyLegArc, splitAtAntimeridian } = await import('../src/components/atlas/world/journey-arcs.ts')

// Real places anchor the tests: Ithaca and Ismarus (a regional Aegean hop),
// Lisbon and New York (a genuinely long transatlantic leg), Suva and Apia
// (a Pacific pair on opposite sides of the antimeridian).
const ITHACA = [20.64, 38.44]
const ISMARUS = [25.65, 40.85]
const LISBON = [-9.14, 38.72]
const NEW_YORK = [-74.01, 40.71]
const SUVA = [178.44, -18.14]
const APIA = [-171.76, -13.83]

test('haversine distances match known geography within tolerance', () => {
  const aegean = greatCircleDistanceKm(ITHACA, ISMARUS)
  assert.ok(aegean > 350 && aegean < 560, `Ithaca–Ismarus ~495 km, got ${aegean}`)
  const atlantic = greatCircleDistanceKm(LISBON, NEW_YORK)
  assert.ok(atlantic > 5200 && atlantic < 5600, `Lisbon–New York ~5,420 km, got ${atlantic}`)
})

// Which side of the straight line from `from` to `to` a point lies on, in screen terms
// (longitude compressed by latitude): +1 right of travel, -1 left.
function sideOfTravel(from, to, point) {
  const scale = Math.cos(((from[1] + to[1]) / 2) * Math.PI / 180)
  const cross = (to[0] - from[0]) * scale * (point[1] - from[1]) - (to[1] - from[1]) * (point[0] - from[0]) * scale
  return -Math.sign(cross)
}

function middleOf(run) {
  return run[Math.floor(run.length / 2)]
}

test('a regional hop bows off its chord and starts/ends exactly on its stops', () => {
  const runs = journeyLegArc(ITHACA, ISMARUS)
  assert.equal(runs.length, 1)
  const run = runs[0]
  assert.deepEqual(run[0], ITHACA)
  assert.deepEqual(run[run.length - 1], ISMARUS)
  // The midpoint leaves the straight chord by about a twentieth of the leg: gentle, but visible.
  const middle = middleOf(run)
  const chordMid = [(ITHACA[0] + ISMARUS[0]) / 2, (ITHACA[1] + ISMARUS[1]) / 2]
  const offChordKm = greatCircleDistanceKm(middle, chordMid)
  const legKm = greatCircleDistanceKm(ITHACA, ISMARUS)
  assert.ok(offChordKm > legKm * 0.03 && offChordKm < legKm * 0.07, `bow ${offChordKm} km on a ${legKm} km leg`)
})

test('every leg bows to the right of travel, so the way back is a separate arc', () => {
  const out = journeyLegArc(ITHACA, ISMARUS)[0]
  const back = journeyLegArc(ISMARUS, ITHACA)[0]
  assert.equal(sideOfTravel(ITHACA, ISMARUS, middleOf(out)), 1)
  assert.equal(sideOfTravel(ISMARUS, ITHACA, middleOf(back)), 1)
  // Seen in one direction, the two arcs lie on opposite sides of the chord.
  assert.equal(sideOfTravel(ITHACA, ISMARUS, middleOf(back)), -1)
  const apart = greatCircleDistanceKm(middleOf(out), middleOf(back))
  assert.ok(apart > greatCircleDistanceKm(ITHACA, ISMARUS) * 0.08, `out and back must not overlap, ${apart} km apart`)
})

test('the bow is the same share of every leg, short or long', () => {
  // Paris → Calais (about 240 km) and Ithaca → Ismarus (about 495 km).
  const share = (from, to) => {
    const run = journeyLegArc(from, to)[0]
    const chordMid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]
    return greatCircleDistanceKm(middleOf(run), chordMid) / greatCircleDistanceKm(from, to)
  }
  const short = share([2.3522, 48.8566], [1.8587, 50.9513])
  const regional = share(ITHACA, ISMARUS)
  assert.ok(Math.abs(short - regional) < 0.02, `shares ${short} and ${regional} must match`)
})

test('a long leg follows its great circle, bowed no more than a few degrees', () => {
  const runs = journeyLegArc(LISBON, NEW_YORK)
  assert.equal(runs.length, 1)
  const run = runs[0]
  const highest = Math.max(...run.map((point) => point[1]))
  // The Lisbon–New York great circle peaks well above both endpoints (~46°N+); westward
  // travel bows north (to the right), never back down to the straight chord.
  assert.ok(highest > 43 && highest < 56, `great-circle route must arc north of the chord, peaked at ${highest}`)
  assert.ok(Math.abs(run[0][0] - LISBON[0]) < 1e-6 && Math.abs(run[run.length - 1][0] - NEW_YORK[0]) < 1e-6)
})

test('a Pacific leg splits at the antimeridian into runs that end exactly on ±180', () => {
  const runs = journeyLegArc(SUVA, APIA)
  assert.equal(runs.length, 2, 'the Suva–Apia leg must split into two runs')
  const [west, east] = runs
  assert.equal(Math.abs(west[west.length - 1][0]), 180)
  assert.equal(Math.abs(east[0][0]), 180)
  // Crossing latitudes agree — the two parts meet at one point on the line.
  assert.ok(Math.abs(west[west.length - 1][1] - east[0][1]) < 1e-9)
  // No run ever spans more than 180° of longitude (the 360° sweep this prevents).
  for (const run of runs) {
    const lons = run.map((point) => point[0])
    assert.ok(Math.max(...lons) - Math.min(...lons) < 180)
  }
})

test('splitAtAntimeridian leaves an ordinary run untouched', () => {
  const run = [[10, 10], [20, 20], [30, 30]]
  assert.deepEqual(splitAtAntimeridian(run), [run])
})

test('degenerate and unlocatable legs draw nothing', () => {
  assert.equal(journeyLegArc(ITHACA, ITHACA), null)
  assert.equal(journeyLegArc([Number.NaN, 0], ISMARUS), null)
  assert.equal(journeyLegArc(ITHACA, [20.64, Number.POSITIVE_INFINITY]), null)
})

