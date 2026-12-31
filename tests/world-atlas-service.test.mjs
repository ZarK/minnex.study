// Worker and runtime behavior tests for the worldwide atlas query engine
// (server/atlas/world/world-atlas-worker.mjs behind WorldAtlasRuntime),
// against a miniature authentic index built in a temp directory from pinned
// real rows (tests/fixtures/world-atlas-rows.mjs): Cliopatria territories,
// ArchaeoGLOBE land use, p3k14c radiocarbon samples, Wikidata landmarks, and
// Natural Earth countries.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'

import { ACTIVITY_CONSTANT_PADDING } from '../server/atlas/world/world-atlas-worker.mjs'
import { createWorldAtlasIndexes, createWorldAtlasSchema } from '../server/atlas/world/world-atlas-schema.mjs'
import { WorldAtlasRuntime } from '../server/atlas/world/world-atlas-runtime.mjs'
import { WorldAtlasService } from '../server/atlas/world/world-atlas-service.mjs'
import {
  insertWorldAtlasFixture,
  ANGKOR_UNDATED,
  CURRENT_COUNTRY_ROWS,
  HAN_XIONGNU_ALLIANCE,
  INCA_EMPIRE_FINAL,
  LANDMARK_ROWS,
  LATEST_FIXTURE_TERRITORY_YEAR,
  LUXEMBOURG,
  RADIOCARBON_ROWS,
  ROMAN_EMPIRE_LATE_BCE,
  ROMAN_EMPIRE_48,
  ROMAN_EMPIRE_FIRST,
  ROMAN_EMPIRE_117,
  TANG_DYNASTY_750,
  TANG_DYNASTY_FIRST,
  TANG_DYNASTY_LAST,
  TENOCHTITLAN,
  TERRITORY_ROWS,
  GREAT_ZIMBABWE,
  CAHOKIA,
  CARAL,
} from './fixtures/world-atlas-rows.mjs'
import { offsetMsFromUtcParts, formatPrecisionPhrase } from '../server/atlas/world/temporal-precision.mjs'
import { featureSourceChip } from '../src/components/atlas/world/feature-source-chip.ts'

const EUROPE = { west: -10, south: 20, east: 50, north: 60, crossesAntimeridian: false }
const CHINA = { west: 90, south: 15, east: 125, north: 45, crossesAntimeridian: false }
const SOUTH_AMERICA = { west: -85, south: -40, east: -60, north: 5, crossesAntimeridian: false }
const SRI_LANKA_VIEW = { west: 75, south: 0, east: 85, north: 12, crossesAntimeridian: false }
// Open Pacific: no fixture realm falls here, standing in for the regions the realm source
// genuinely never mapped (see the empty-realm coverage test).
const PACIFIC_EMPTY_VIEW = { west: -150, south: -30, east: -130, north: -10, crossesAntimeridian: false }
const ALASKA = { west: -160, south: 55, east: -140, north: 70, crossesAntimeridian: false }
const BERING_CROSSING = { west: 160, south: 55, east: -140, north: 70, crossesAntimeridian: true }
const MEXICO = { west: -105, south: 15, east: -95, north: 25, crossesAntimeridian: false }

function scene(runtime, { year, viewport, zoom = 4, layers = ['landuse', 'territories', 'activity', 'landmarks'] }) {
  return runtime.request('scene', { year, viewport, zoom, layers })
}

describe('world atlas query worker against a miniature authentic index', () => {
  let directory
  let runtime

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'memex-world-atlas-service-'))
    const databasePath = join(directory, 'atlas.sqlite')
    const database = new DatabaseSync(databasePath)
    createWorldAtlasSchema(database)
    insertWorldAtlasFixture(database)
    createWorldAtlasIndexes(database)
    database.close()
    runtime = new WorldAtlasRuntime(databasePath)
  })

  after(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('meta returns the year domain, the six layers, and credits', async () => {
    const meta = await runtime.request('meta')
    assert.equal(meta.schemaVersion, 2)
    assert.equal(meta.yearDomain.minimum, -9999)
    assert.equal(meta.yearDomain.maximum, new Date().getUTCFullYear())
    assert.equal(meta.layers.length, 7)
    assert.deepEqual(meta.layers.map((layer) => layer.id), ['landuse', 'territories', 'activity', 'settlements', 'landmarks', 'biomes', 'periodlanduse'])
    // The fixture installs the environment pack's miniature ladder.
    assert.deepEqual(meta.environmentSnapshots.map((snapshot) => snapshot.year), [-999, 1500])
    assert.ok(Array.isArray(meta.credits) && meta.credits.length >= 6)
    const cliopatria = meta.credits.find((credit) => credit.id === 'cliopatria')
    assert.equal(cliopatria.attribution, 'Cliopatria, Seshat Global History Databank contributors')
    assert.deepEqual(meta.sourceYearDomains.territories, { min: -49, max: LATEST_FIXTURE_TERRITORY_YEAR })
    assert.deepEqual(meta.sourceYearDomains.settlements, { min: null, max: null })
  })

  test('a scene has the documented shape with counts matching its feature collections', async () => {
    const result = await scene(runtime, { year: 117, viewport: EUROPE })
    assert.equal(result.schemaVersion, 2)
    assert.deepEqual(result.year, { internal: 117, label: '117 CE' })
    for (const layer of ['landUse', 'territories', 'activity', 'landmarks']) {
      assert.equal(result.layers[layer].type, 'FeatureCollection')
      assert.ok(Array.isArray(result.layers[layer].features))
    }
    assert.equal(result.counts.landUseRegions, result.layers.landUse.features.length)
    assert.equal(result.counts.territories, result.layers.territories.features.length)
    assert.equal(result.counts.activityClusters, result.layers.activity.features.length)
    assert.equal(result.counts.landmarks, result.layers.landmarks.features.length)

    // Every landmark carries its recorded prominence (or an honest null) so the
    // client's label priority never invents a rank.
    for (const feature of result.layers.landmarks.features) {
      const sitelinks = feature.properties.sitelinkCount
      assert.ok(sitelinks === null || typeof sitelinks === 'number', `sitelinkCount must be number|null, got ${typeof sitelinks}`)
    }

    for (const layer of ['landUse', 'territories', 'activity', 'landmarks']) {
      for (const feature of result.layers[layer].features) {
        assert.equal(feature.geometry.type, 'Point', `${feature.id} must stay a listing point, not bulk geometry`)
      }
    }

    const roman = result.layers.territories.features.find((feature) => feature.id === 'territory:1236')
    assert.ok(roman, 'the Roman Empire slice covering 117 CE must be on the map')
    assert.equal(roman.properties.name, 'Roman Empire')
    assert.equal(roman.properties.startYear, 117)
    assert.equal(roman.properties.endYear, 126)
    assert.equal(roman.properties.spanLabel, '117 CE – 126 CE')
    assert.ok(result.credits.some((credit) => credit.id === 'cliopatria'))

    const detail = await runtime.request('feature', { featureId: roman.id })
    assert.equal(detail.links.wikipedia, 'https://en.wikipedia.org/wiki/Roman_Empire')
    assert.ok(Array.isArray(detail.related?.otherYears))
    assert.ok(detail.related.otherYears.some((item) => item.id === `territory:${ROMAN_EMPIRE_LATE_BCE.id}`))
    assert.ok(Array.isArray(detail.related?.places))
    const capital = detail.related.places.find((place) => place.id === 'landmark:Q220')
    assert.ok(capital, 'Rome must appear as a named capital of the Roman Empire')
    assert.equal(capital.role, 'Capital')
    assert.ok(Array.isArray(detail.related?.nearbyRealms))
  })

  test('a realm’s details list its other years so a reader can follow how it changed', async () => {
    const detail = await runtime.request('feature', { featureId: `territory:${TANG_DYNASTY_750.id}` })
    const otherIds = detail.related.otherYears.map((item) => item.id)
    assert.ok(otherIds.includes(`territory:${TANG_DYNASTY_FIRST.id}`))
    assert.ok(otherIds.includes(`territory:${TANG_DYNASTY_LAST.id}`))
    assert.equal(otherIds.includes(`territory:${TANG_DYNASTY_750.id}`), false)
  })

  test('realm lifespan spans every row while border dates describe the selected shape', async () => {
    const result = await scene(runtime, { year: 48, viewport: EUROPE, layers: ['territories'] })
    const roman = result.layers.territories.features.find((feature) => feature.id === `territory:${ROMAN_EMPIRE_48.id}`)
    assert.ok(roman, 'the Roman Empire border row covering 48 CE must be on the map')
    assert.equal(roman.properties.startYear, 43)
    assert.equal(roman.properties.endYear, 50)
    assert.equal(roman.properties.bordersStart, 43)
    assert.equal(roman.properties.bordersEnd, 50)
    assert.equal(roman.properties.bordersLabel, '43 CE – 50 CE')
    assert.deepEqual(roman.properties.lifespan, {
      startYear: ROMAN_EMPIRE_FIRST.valid_from,
      endYear: ROMAN_EMPIRE_117.valid_to,
      label: '31 BCE – 126 CE',
    })

    const detail = await runtime.request('feature', { featureId: roman.id })
    assert.deepEqual(detail.lifespan, roman.properties.lifespan)
    assert.equal(detail.bordersLabel, roman.properties.bordersLabel)
  })

  test('relation rows appear as alliances, not realms, with clean labels', async () => {
    const viewport = { west: 70, south: 15, east: 130, north: 55, crossesAntimeridian: false }
    const result = await scene(runtime, { year: -45, viewport, layers: ['territories'] })
    const alliance = result.layers.territories.features.find((feature) => feature.id === `territory:${HAN_XIONGNU_ALLIANCE.id}`)
    assert.ok(alliance)
    assert.equal(alliance.properties.kind, 'alliance')
    assert.equal(alliance.properties.name, 'Alliance between Han Dynasty and Xiongnu')
    assert.equal(result.counts.alliances, 1)
    assert.equal(result.layers.territories.features
      .filter((feature) => feature.properties.kind === 'territory')
      .some((feature) => feature.id === alliance.id), false)

    const detail = await runtime.request('feature', { featureId: alliance.id })
    assert.equal(detail.kind, 'alliance')
    assert.equal(detail.name, alliance.properties.name)
  })

  test('territory validity is inclusive at both endpoints and exclusive outside them', async () => {
    // The real first Tang Dynasty slice runs 623-625 CE inclusive.
    assert.equal(TANG_DYNASTY_FIRST.valid_from, 623)
    assert.equal(TANG_DYNASTY_FIRST.valid_to, 625)
    const presence = {}
    for (const year of [622, 623, 625, 626]) {
      const result = await scene(runtime, { year, viewport: CHINA, layers: ['territories'] })
      presence[year] = result.layers.territories.features.some((feature) => feature.id === `territory:${TANG_DYNASTY_FIRST.id}`)
    }
    assert.deepEqual(presence, { 622: false, 623: true, 625: true, 626: false })
  })

  test('after the last historical year the territories layer switches to present-day countries', async () => {
    // At the final historical year itself, the historical realm still shows.
    const historic = await scene(runtime, { year: LATEST_FIXTURE_TERRITORY_YEAR, viewport: SOUTH_AMERICA, layers: ['territories'] })
    const inca = historic.layers.territories.features.find((feature) => feature.id === `territory:${INCA_EMPIRE_FINAL.id}`)
    assert.ok(inca, 'the Inca Empire must still be on the map in its final year')
    assert.equal(inca.properties.isCurrentCountry, undefined)

    // One year later, current countries take over, marked as such.
    const modern = await scene(runtime, { year: LATEST_FIXTURE_TERRITORY_YEAR + 1, viewport: EUROPE, layers: ['territories'] })
    assert.ok(modern.layers.territories.features.length > 0)
    for (const feature of modern.layers.territories.features) {
      assert.equal(feature.properties.isCurrentCountry, true)
      assert.equal(feature.properties.spanLabel, 'Today')
    }
    const luxembourg = modern.layers.territories.features.find((feature) => feature.id === `country:${LUXEMBOURG.natural_earth_id}`)
    assert.ok(luxembourg, 'Luxembourg must appear as a present-day country in the Europe viewport')
    assert.equal(luxembourg.properties.startYear, LATEST_FIXTURE_TERRITORY_YEAR + 1)
    assert.ok(modern.credits.some((credit) => credit.id === 'natural-earth-countries'))
  })

  test('a viewport with no drawn realms says the maps are incomplete there, never that it was empty', async () => {
    // The realm source leaves whole regions undrawn (Indigenous nations across the Americas,
    // Aboriginal Australia, the Pacific). Blank ground must carry that explanation, so a user
    // never reads an unmapped continent as an uninhabited one.
    const empty = await scene(runtime, { year: 117, viewport: PACIFIC_EMPTY_VIEW, layers: ['territories'] })
    assert.equal(empty.layers.territories.features.length, 0)
    const note = empty.highlights.find((highlight) => highlight.startsWith('No realms are drawn here'))
    assert.ok(note, 'an empty realm layer must carry the honest coverage note')
    assert.match(note, /not the same as nobody living here/)

    // A viewport that does have realms states the count instead, with no gap note.
    const populated = await scene(runtime, { year: 117, viewport: EUROPE, layers: ['territories'] })
    assert.ok(populated.layers.territories.features.length > 0)
    assert.equal(populated.highlights.some((highlight) => highlight.startsWith('No realms are drawn here')), false)
  })

  test('requesting only the territories layer leaves every other layer honestly empty', async () => {
    const result = await scene(runtime, { year: 117, viewport: EUROPE, layers: ['territories'] })
    assert.ok(result.layers.territories.features.length > 0)
    assert.equal(result.layers.landUse.features.length, 0)
    assert.equal(result.layers.activity.features.length, 0)
    assert.equal(result.layers.landmarks.features.length, 0)
    assert.equal(result.counts.landUseRegions, 0)
    assert.equal(result.counts.activityClusters, 0)
    assert.equal(result.counts.activitySamples, 0)
    assert.equal(result.counts.landmarks, 0)
    assert.equal(result.landUsePeriod, null)
    assert.equal(result.activityWindow, null)
  })

  test('land-use scenes select the nearest published slice, ties resolving to the earlier slice', async () => {
    // Pinned slices: -50 (the source's '2,000 BP') and 950 ('1,000 BP') — the
    // visible period label speaks the consumer BCE/CE vocabulary.
    const exact = await scene(runtime, { year: -50, viewport: SRI_LANKA_VIEW, layers: ['landuse'] })
    assert.deepEqual(exact.landUsePeriod, { sourceYear: -50, label: '51 BCE', relationship: 'exact' })
    assert.equal(exact.layers.landUse.features.length, 1)
    const sriLanka = exact.layers.landUse.features[0]
    assert.equal(sriLanka.id, 'landuse:-50:113')
    assert.equal(sriLanka.properties.name, 'Sri Lanka')
    assert.equal(sriLanka.properties.dominantLabel, 'hunting and gathering')

    // 400 is 450 years from -50 and 550 from 950: nearest is -50.
    const nearer = await scene(runtime, { year: 400, viewport: SRI_LANKA_VIEW, layers: ['landuse'] })
    assert.deepEqual(nearer.landUsePeriod, { sourceYear: -50, label: '51 BCE', relationship: 'nearest' })

    // 450 is exactly 500 years from both slices: the tie goes to the earlier.
    const tied = await scene(runtime, { year: 450, viewport: SRI_LANKA_VIEW, layers: ['landuse'] })
    assert.deepEqual(tied.landUsePeriod, { sourceYear: -50, label: '51 BCE', relationship: 'nearest' })

    // 500 is 550 years from -50 and 450 from 950: nearest is 950, whose
    // assessment for the same region differs (mixed ways of living).
    const later = await scene(runtime, { year: 500, viewport: SRI_LANKA_VIEW, layers: ['landuse'] })
    assert.deepEqual(later.landUsePeriod, { sourceYear: 950, label: '950 CE', relationship: 'nearest' })
    assert.equal(later.layers.landUse.features[0].id, 'landuse:950:113')
    assert.equal(later.layers.landUse.features[0].properties.dominantLabel, 'mixed ways of living')
  })

  test('activity samples in one cell form one cluster with a zoom-invariant calibrated-interval window', async () => {
    // The three real Alaska samples share one published coordinate with calibrated 95%
    // intervals [-8830..-7505], [-7710..-6520], and [-8255..-7790]; at year -7750 all three
    // overlap [-7750 - 50, -7750 + 50] at EVERY zoom level (never dropping samples on zoom-in).
    const result = await scene(runtime, { year: -7750, viewport: ALASKA, zoom: 2, layers: ['activity'] })
    assert.equal(result.counts.activitySamples, 3)
    assert.equal(result.layers.activity.features.length, 1)
    const cluster = result.layers.activity.features[0]
    assert.equal(cluster.id, 'activity:-7750:2:4:25')
    assert.equal(cluster.properties.count, 3)
    assert.deepEqual(result.activityWindow, {
      startYear: -7750 - ACTIVITY_CONSTANT_PADDING,
      endYear: -7750 + ACTIVITY_CONSTANT_PADDING,
    })

    // Same viewport at zoom 0 and zoom 14: different zoom cell ids, IDENTICAL sample count & window.
    const zoomedOut = await scene(runtime, { year: -7750, viewport: ALASKA, zoom: 0, layers: ['activity'] })
    assert.equal(zoomedOut.counts.activitySamples, 3)
    assert.equal(zoomedOut.layers.activity.features.length, 1)
    assert.equal(zoomedOut.layers.activity.features[0].id, 'activity:-7750:0:2:12')
    assert.equal(zoomedOut.layers.activity.features[0].properties.count, 3)
    assert.deepEqual(zoomedOut.activityWindow, result.activityWindow)
    assert.notEqual(zoomedOut.layers.activity.features[0].id, cluster.id)

    const zoomedIn = await scene(runtime, { year: -7750, viewport: ALASKA, zoom: 14, layers: ['activity'] })
    assert.equal(zoomedIn.counts.activitySamples, 3)
    assert.deepEqual(zoomedIn.activityWindow, result.activityWindow)

    // The cluster id round-trips through a feature request.
    const detail = await runtime.request('feature', { featureId: cluster.id })
    assert.equal(detail.kind, 'activity')
    assert.equal(detail.count, 3)
    assert.ok(detail.sites.includes('Moose Creek'))
    assert.ok(detail.sites.includes('Dry Creek'))
    assert.ok(detail.materials.includes('organic soil'))
    assert.ok(detail.labIds.includes('A-2144'))
    assert.ok(detail.datasetSources.includes('CARD'))
    assert.ok(detail.ageBp.min <= detail.ageBp.max)
    assert.ok(detail.traces.some((trace) => trace.labId === 'AA-11730' && trace.site === 'Dry Creek'))
    assert.ok(detail.references.some((entry) => entry.includes('Bigelow')))
  })

  test('a viewport crossing the antimeridian returns activity from both sides', async () => {
    // At year -8880, calibrated 95% intervals ± 50y match both the real Chukotka sample
    // ([-9280..-8925], longitude 171.7) and the early Alaska sample ([-8830..-7505], -150.0)
    // identically at every zoom.
    const crossing = await scene(runtime, { year: -8880, viewport: BERING_CROSSING, zoom: 0, layers: ['activity'] })
    assert.equal(crossing.counts.activitySamples, 2)
    const longitudes = crossing.layers.activity.features.map((feature) => feature.geometry.coordinates[0])
    assert.ok(longitudes.some((longitude) => longitude > 160), 'the far-eastern (Chukotka) side must be present')
    assert.ok(longitudes.some((longitude) => longitude < -140), 'the far-western (Alaska) side must be present')

    // Zooming in preserves both sides without shrinking the temporal filter.
    const crossingClose = await scene(runtime, { year: -8880, viewport: BERING_CROSSING, zoom: 10, layers: ['activity'] })
    assert.equal(crossingClose.counts.activitySamples, 2)

    // The equivalent non-crossing viewport keeps only the Alaska side.
    const alaskaOnly = await scene(runtime, { year: -8880, viewport: ALASKA, zoom: 0, layers: ['activity'] })
    assert.equal(alaskaOnly.counts.activitySamples, 1)
    assert.ok(alaskaOnly.layers.activity.features.every((feature) => feature.geometry.coordinates[0] < -140))
  })

  test('dated landmarks appear only inside their span; an undated landmark stays visible and says no date is available', async () => {
    const during = await scene(runtime, { year: 1400, viewport: MEXICO, layers: ['landmarks'] })
    assert.ok(during.layers.landmarks.features.some((feature) => feature.id === `landmark:${TENOCHTITLAN.qid}`))
    const feature = during.layers.landmarks.features.find((entry) => entry.id === `landmark:${TENOCHTITLAN.qid}`)
    assert.equal(feature.properties.dateStatus, 'Dated')
    assert.equal(feature.properties.startYear, 1325)
    assert.equal(feature.properties.endYear, 1521)

    const after = await scene(runtime, { year: 1600, viewport: MEXICO, layers: ['landmarks'] })
    assert.equal(after.layers.landmarks.features.length, 0)

    // Angkor carries no date claims: it stays on the map at every year and
    // honestly reports that no date is available, instead of silently
    // vanishing from the layer its sources placed it in.
    const cambodia = { west: 100, south: 10, east: 107, north: 16, crossesAntimeridian: false }
    for (const year of [-2500, 1200, 2000]) {
      const overAngkor = await scene(runtime, { year, viewport: cambodia, layers: ['landmarks'] })
      const angkor = overAngkor.layers.landmarks.features.find((entry) => entry.id === `landmark:${ANGKOR_UNDATED.qid}`)
      assert.ok(angkor, `Angkor must stay visible in ${year}`)
      assert.equal(angkor.properties.dateStatus, 'No date is available')
      assert.equal(angkor.properties.startYear, null)
      assert.equal(angkor.properties.endYear, null)
    }

    const detail = await runtime.request('feature', { featureId: `landmark:${ANGKOR_UNDATED.qid}` })
    assert.equal(detail.name, 'Angkor')
    assert.equal(detail.time.label, 'No date is available')
    assert.equal(detail.time.startYear, null)
    assert.equal(detail.time.endYear, null)

    // Undated landmarks are also findable by name at any year.
    const found = await runtime.request('search', { query: 'Angkor', year: 900 })
    assert.ok(found.results.some((result) => result.id === `landmark:${ANGKOR_UNDATED.qid}`))
  })

  test('century-precision non-European landmarks are active across their century and worded plainly', async () => {
    const zimbabwe = { west: 28, south: -22, east: 33, north: -18, crossesAntimeridian: false }
    const illinois = { west: -92, south: 37, east: -88, north: 40, crossesAntimeridian: false }
    const peru = { west: -79, south: -12, east: -76, north: -9, crossesAntimeridian: false }
    const pins = [
      { row: GREAT_ZIMBABWE, viewport: zimbabwe, inside: 1050, outside: 900 },
      { row: CAHOKIA, viewport: illinois, inside: 1099, outside: 900 },
      { row: CARAL, viewport: peru, inside: -2550, outside: -2700 },
    ]
    for (const pin of pins) {
      const during = await scene(runtime, { year: pin.inside, viewport: pin.viewport, layers: ['landmarks'] })
      const feature = during.layers.landmarks.features.find((entry) => entry.id === `landmark:${pin.row.qid}`)
      assert.ok(feature, `${pin.row.label} must be active in ${pin.inside}`)
      const before = await scene(runtime, { year: pin.outside, viewport: pin.viewport, layers: ['landmarks'] })
      assert.equal(
        before.layers.landmarks.features.some((entry) => entry.id === `landmark:${pin.row.qid}`),
        false,
        `${pin.row.label} must be absent in ${pin.outside}`,
      )
      const detail = await runtime.request('feature', { featureId: `landmark:${pin.row.qid}` })
      assert.match(detail.time.label, /around the \d/)
      assert.equal(detail.time.precision, 'century')
      assert.equal(
        formatPrecisionPhrase(pin.row.valid_from, 'century'),
        detail.time.label.split(' – ')[0],
      )
    }
  })

  test('day-precision Tenochtitlan is a year at year grain and a day at day grain', async () => {
    const duringYear = await scene(runtime, { year: 1325, viewport: MEXICO, layers: ['landmarks'] })
    assert.ok(duringYear.layers.landmarks.features.some((feature) => feature.id === `landmark:${TENOCHTITLAN.qid}`))
    const foundingMorning = offsetMsFromUtcParts(1325, 3, 1, 8, 0)
    const nextDay = offsetMsFromUtcParts(1325, 3, 2, 8, 0)
    const onTheDay = await scene(runtime, { year: 1325, viewport: MEXICO, layers: ['landmarks'] })
    assert.ok(onTheDay)
    const atDay = await runtime.request('scene', {
      year: 1325, viewport: MEXICO, zoom: 4, layers: ['landmarks'], grain: 'day', offsetMs: foundingMorning,
    })
    assert.ok(atDay.layers.landmarks.features.some((feature) => feature.id === `landmark:${TENOCHTITLAN.qid}`))
    const afterDay = await runtime.request('scene', {
      year: 1325, viewport: MEXICO, zoom: 4, layers: ['landmarks'], grain: 'day', offsetMs: nextDay,
    })
    assert.ok(afterDay.layers.landmarks.features.some((feature) => feature.id === `landmark:${TENOCHTITLAN.qid}`),
      'Tenochtitlan remains through 1521, so 2 March 1325 is still inside its span')
    const detail = await runtime.request('feature', { featureId: `landmark:${TENOCHTITLAN.qid}` })
    assert.match(detail.time.label, /March 1325/)
    assert.equal(detail.time.precision, 'day')
  })


  test('search is year-aware for real names', async () => {
    const during = await runtime.request('search', { query: 'Tang', year: 750 })
    assert.deepEqual(during.year, { internal: 750, label: '750 CE' })
    const tang = during.results.find((result) => result.id === `territory:${TANG_DYNASTY_750.id}`)
    assert.ok(tang, 'the Tang Dynasty must be findable in 750 CE')
    assert.equal(tang.name, 'Tang Dynasty')
    assert.equal(tang.detail, '750 CE – 750 CE')

    const before = await runtime.request('search', { query: 'Tang', year: 300 })
    assert.equal(before.results.length, 0)

    const landmarkHit = await runtime.request('search', { query: 'Tenochtitlan', year: 1400 })
    assert.ok(landmarkHit.results.some((result) => result.id === `landmark:${TENOCHTITLAN.qid}`))
    const landmarkMiss = await runtime.request('search', { query: 'Tenochtitlan', year: 1600 })
    assert.equal(landmarkMiss.results.length, 0)

    // After the last historical year, present-day countries join the results.
    const modern = await runtime.request('search', { query: 'Luxembourg', year: 2000 })
    assert.ok(modern.results.some((result) => result.id === `country:${LUXEMBOURG.natural_earth_id}`))
  })

  test('worldwide counts match the scene predicates with the viewport removed and no display cap', async () => {
    const year = 117
    const zoom = 4
    const result = await runtime.request('counts', { year, zoom })
    assert.deepEqual(result.year, { internal: year, label: '117 CE' })
    assert.equal(result.zoom, zoom)

    // Expected totals derive from the fixture rows through the very same predicates
    // the scene queries use — the test recomputes rather than hardcoding.
    const expectedTerritories = TERRITORY_ROWS.filter((row) => row.valid_from <= year && row.valid_to >= year).length
    const expectedLandmarks = LANDMARK_ROWS.filter((row) =>
      (row.valid_from_earliest == null || row.valid_from_earliest <= year)
      && (row.valid_to_latest == null || row.valid_to_latest >= year)).length
    assert.equal(result.counts.territories, expectedTerritories)
    assert.equal(result.counts.landmarks, expectedLandmarks)
    assert.ok(expectedLandmarks >= 3, 'open-ended and undated landmarks remain counted')
    // One assessed region per slice in the fixture, whatever the nearest slice is.
    assert.equal(result.counts.landUseRegions, 1)

    // The activity window is zoom-invariant, matching calibrated 95% intervals overlapping
    // [year - ACTIVITY_CONSTANT_PADDING, year + ACTIVITY_CONSTANT_PADDING].
    const sceneResult = await scene(runtime, { year, viewport: EUROPE, zoom })
    assert.deepEqual(result.activityWindow, sceneResult.activityWindow)
    const [windowStart, windowEnd] = [result.activityWindow.startYear, result.activityWindow.endYear]
    const expectedSamples = RADIOCARBON_ROWS.filter((row) => row.calendar_from <= windowEnd && row.calendar_to >= windowStart).length
    assert.equal(result.counts.activitySamples, expectedSamples)

    // The worldwide total is never below what any viewport shows ("N in view of M").
    assert.ok(sceneResult.counts.territories <= result.counts.territories)
    assert.ok(sceneResult.counts.landmarks <= result.counts.landmarks)
    assert.ok(sceneResult.counts.landUseRegions <= result.counts.landUseRegions)
    assert.ok(sceneResult.counts.activitySamples <= result.counts.activitySamples)
  })

  test('the environment layers serve fills, glyphs, and the named nearest snapshot', async () => {
    const centralAsia = { west: 50, south: 30, east: 100, north: 55, crossesAntimeridian: false }
    const biomeScene = await scene(runtime, { year: -500, viewport: centralAsia, layers: ['biomes'] })
    const kinds = biomeScene.layers.biomes.features.map((feature) => feature.properties.kind).sort()
    assert.deepEqual(kinds, ['biome', 'biome-glyph'])
    const fill = biomeScene.layers.biomes.features.find((feature) => feature.properties.kind === 'biome')
    assert.equal(fill.properties.name, 'Alai-Western Tian Shan steppe')
    assert.equal(fill.properties.biome, 'Temperate grassland')
    assert.equal(fill.properties.realm, 'Palearctic')
    assert.equal(fill.properties.glyph, 'grass')
    assert.equal(biomeScene.counts.biomes, 2)
    assert.ok(biomeScene.credits.some((credit) => credit.id === 'resolve-ecoregions' && credit.license === 'CC-BY-4.0'))

    // 1200 CE is nearer to 1500 than to -999: the wash serves the 1500 snapshot
    // and names it; both classes arrive with reader names.
    const washScene = await scene(runtime, { year: 1200, viewport: EUROPE, layers: ['periodlanduse'] })
    assert.deepEqual(washScene.periodLandUsePeriod, { sourceYear: 1500, label: '1500 CE', relationship: 'nearest' })
    assert.deepEqual(
      washScene.layers.periodLandUse.features.map((feature) => feature.properties.name).sort(),
      ['Built-up land', 'Cropland', 'Pasture', 'Rangeland'],
    )
    assert.ok(washScene.credits.some((credit) => credit.id === 'hyde-landuse' && credit.license === 'CC-BY-NC-SA-4.0'))

    // The 1000 BCE side of the ladder serves its own snapshot with fewer cells.
    const earlyScene = await scene(runtime, { year: -999, viewport: EUROPE, layers: ['periodlanduse'] })
    assert.deepEqual(earlyScene.periodLandUsePeriod, { sourceYear: -999, label: '1000 BCE', relationship: 'exact' })
    assert.equal(earlyScene.layers.periodLandUse.features.length, 1)
    assert.equal(earlyScene.layers.periodLandUse.features[0].properties.cellCount, 12)

    // A viewport away from the fixture geography holds neither layer.
    const pacific = await scene(runtime, { year: 1200, viewport: PACIFIC_EMPTY_VIEW, layers: ['biomes', 'periodlanduse'] })
    assert.equal(pacific.layers.biomes.features.length, 0)
    assert.equal(pacific.layers.periodLandUse.features.length, 0)

    // Worldwide counts pair with the scenes: one biome bucket, and the nearest
    // snapshot's own row count at each year.
    const counts1200 = await runtime.request('counts', { year: 1200, zoom: 4 })
    assert.equal(counts1200.counts.biomes, 9)
    assert.equal(counts1200.counts.periodLandUse, 4)
    const countsEarly = await runtime.request('counts', { year: -999, zoom: 4 })
    assert.equal(countsEarly.counts.periodLandUse, 1)

    // Selecting either feature (map click or Browse's Show on map) resolves an
    // honest detail with its source credit — never a dead selection.
    const biomeDetail = await runtime.request('feature', { featureId: 'biome:70801' })
    assert.equal(biomeDetail.name, 'Alai-Western Tian Shan steppe')
    assert.equal(biomeDetail.biome, 'Temperate grassland')
    assert.equal(biomeDetail.realm, 'Palearctic')
    assert.equal(biomeDetail.time.label, 'All times')
    assert.match(biomeDetail.description, /Temperate grassland/)
    assert.match(biomeDetail.description, /Palearctic/)
    assert.match(biomeDetail.description, /not a reconstruction/)
    assert.equal(biomeDetail.credit.license, 'CC-BY-4.0')
    assert.ok(['Polygon', 'MultiPolygon'].includes(biomeDetail.geometry.type))
    assert.equal(featureSourceChip(biomeDetail), 'From RESOLVE Ecoregions 2017')
    const periodDetail = await runtime.request('feature', { featureId: washScene.layers.periodLandUse.features[0].id })
    assert.ok(['Polygon', 'MultiPolygon'].includes(periodDetail.geometry.type))
    const laterBiomes = await scene(runtime, { year: 1940, viewport: centralAsia, layers: ['biomes'] })
    assert.deepEqual(laterBiomes.layers.biomes, biomeScene.layers.biomes)
    const sameSnapshotLandUse = await scene(runtime, { year: 1400, viewport: EUROPE, layers: ['periodlanduse'] })
    assert.deepEqual(sameSnapshotLandUse.periodLandUsePeriod, washScene.periodLandUsePeriod)
    assert.deepEqual(sameSnapshotLandUse.layers.periodLandUse, washScene.layers.periodLandUse)
    const exactSnapshotLandUse = await scene(runtime, { year: 1500, viewport: EUROPE, layers: ['periodlanduse'] })
    assert.deepEqual(exactSnapshotLandUse.periodLandUsePeriod, { sourceYear: 1500, label: '1500 CE', relationship: 'exact' })
    assert.deepEqual(exactSnapshotLandUse.layers.periodLandUse, washScene.layers.periodLandUse)
    const worldBiomes = await scene(runtime, {
      year: 1940,
      viewport: { west: -180, south: -90, east: 180, north: 90, crossesAntimeridian: false },
      zoom: 4,
      layers: ['biomes'],
    })
    const worldFills = worldBiomes.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome')
    assert.ok(worldFills.length > 0)
    const globeBiomes = await scene(runtime, {
      year: 1940,
      viewport: { west: -180, south: -90, east: 180, north: 90, crossesAntimeridian: false },
      zoom: 2,
      layers: ['biomes'],
    })
    const globeFills = globeBiomes.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome')
    const detailedBiomes = await scene(runtime, {
      year: 1940,
      viewport: { west: -180, south: -90, east: 180, north: 90, crossesAntimeridian: false },
      zoom: 6,
      layers: ['biomes'],
    })
    const detailedFills = detailedBiomes.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome')
    const idsAt = (features) => features.map((feature) => feature.id).sort()
    assert.ok(globeFills.every((feature) => String(feature.id).startsWith('biome:')))
    assert.deepEqual(idsAt(globeFills), idsAt(worldFills), 'low and middle zooms keep exact ecoregion ids')
    assert.deepEqual(idsAt(detailedFills), idsAt(worldFills), 'detailed zoom keeps the same ecoregion ids')
    const underLevantWoodland = await runtime.request('biome-at', { longitude: 34.5, latitude: 33.5 })
    assert.equal(underLevantWoodland.name, 'Eastern Mediterranean conifer–sclerophyllous–broadleaf forests')
    assert.equal(featureSourceChip(underLevantWoodland), 'From RESOLVE Ecoregions 2017')
    assert.equal(await runtime.request('biome-at', { longitude: -140, latitude: -20 }), null, 'open water has no ecoregion')
    assert.equal(await runtime.request('feature', { featureId: 'biome-class:temperate-grassland' }), null, 'presentation classes are not selectable identities')
    const washDetail = await runtime.request('feature', { featureId: 'periodlanduse:1500:pasture' })
    assert.equal(washDetail.name, 'Pasture')
    assert.equal(washDetail.time.label, '1500 CE')
    assert.match(washDetail.description, /30 half-degree areas/)
    assert.equal(washDetail.credit.license, 'CC-BY-NC-SA-4.0')
    const croplandDetail = await runtime.request('feature', { featureId: 'periodlanduse:1500:cropland' })
    assert.match(croplandDetail.description, /Rice and irrigation splits/)
    const builtupDetail = await runtime.request('feature', { featureId: 'periodlanduse:1500:builtup' })
    assert.equal(builtupDetail.name, 'Built-up land')
  })

  test('pinned regional views keep distinct ecoregion biomes instead of one wash', async () => {
    const levant = await scene(runtime, {
      year: 117, viewport: { west: 30, south: 31, east: 44, north: 42, crossesAntimeridian: false }, layers: ['biomes'],
    })
    const levantBiomes = new Set(levant.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome').map((feature) => feature.properties.biome))
    assert.ok(levantBiomes.has('Mediterranean woodland'))
    assert.ok(levantBiomes.has('Temperate grassland'))
    assert.ok(levantBiomes.has('Desert and xeric shrubland'))
    assert.equal(levantBiomes.size, 3)

    const amazonAndes = await scene(runtime, {
      year: 117, viewport: { west: -74, south: -20, east: -58, north: 2, crossesAntimeridian: false }, layers: ['biomes'],
    })
    const southBiomes = new Set(amazonAndes.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome').map((feature) => feature.properties.biome))
    assert.ok(southBiomes.has('Tropical moist forest'))
    assert.ok(southBiomes.has('Montane grassland'))

    const sahelCongo = await scene(runtime, {
      year: 117, viewport: { west: -2, south: -1, east: 30, north: 18, crossesAntimeridian: false }, layers: ['biomes'],
    })
    const africaBiomes = new Set(sahelCongo.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome').map((feature) => feature.properties.biome))
    assert.ok(africaBiomes.has('Tropical grassland and savanna'))
    assert.ok(africaBiomes.has('Tropical moist forest'))

    const steppeBoreal = await scene(runtime, {
      year: 117, viewport: { west: 18, south: 34, east: 92, north: 70, crossesAntimeridian: false }, layers: ['biomes'],
    })
    const northBiomes = new Set(steppeBoreal.layers.biomes.features.filter((feature) => feature.properties.kind === 'biome').map((feature) => feature.properties.biome))
    assert.ok(northBiomes.has('Temperate grassland'))
    assert.ok(northBiomes.has('Boreal forest'))
  })

  test('worldwide counts include every dated trace whose calibrated interval overlaps the year, zoom-invariantly', async () => {
    // At year -8880, Alaska and Chukotka samples sit oceans apart and both overlap the interval;
    // zooming in never changes the worldwide count.
    const z4 = await runtime.request('counts', { year: -8880, zoom: 4 })
    const z14 = await runtime.request('counts', { year: -8880, zoom: 14 })
    assert.deepEqual(z14.activityWindow, z4.activityWindow)
    assert.equal(z14.counts.activitySamples, z4.counts.activitySamples)
    const [windowStart, windowEnd] = [z4.activityWindow.startYear, z4.activityWindow.endYear]
    const expected = RADIOCARBON_ROWS.filter((row) => row.calendar_from <= windowEnd && row.calendar_to >= windowStart)
    assert.ok(expected.length >= 2, 'the calibrated interval must cover samples on both sides of the antimeridian')
    assert.equal(z4.counts.activitySamples, expected.length)
  })

  test('after the last historical year the worldwide territory total counts present-day countries', async () => {
    const result = await runtime.request('counts', { year: LATEST_FIXTURE_TERRITORY_YEAR + 1, zoom: 4 })
    assert.equal(result.counts.territories, CURRENT_COUNTRY_ROWS.length)

    const finalHistoric = await runtime.request('counts', { year: LATEST_FIXTURE_TERRITORY_YEAR, zoom: 4 })
    assert.equal(finalHistoric.counts.territories, TERRITORY_ROWS.filter((row) =>
      row.valid_from <= LATEST_FIXTURE_TERRITORY_YEAR && row.valid_to >= LATEST_FIXTURE_TERRITORY_YEAR).length)
  })

  test('rapid scene requests supersede queued scenes but never non-scene requests', async () => {
    const sceneInput = { year: 117, viewport: EUROPE, zoom: 4, layers: ['territories'] }
    const scenePromises = []
    const metaPromises = []
    for (let index = 0; index < 8; index += 1) {
      scenePromises.push(runtime.request('scene', sceneInput))
      metaPromises.push(runtime.request('meta'))
    }

    const sceneOutcomes = await Promise.allSettled(scenePromises)
    const metaOutcomes = await Promise.allSettled(metaPromises)

    // The last scene request always fulfills.
    assert.equal(sceneOutcomes.at(-1).status, 'fulfilled')
    assert.equal(sceneOutcomes.at(-1).value.year.internal, 117)

    // Middle scene requests were replaced while queued.
    const superseded = sceneOutcomes.slice(1, -1).filter((outcome) =>
      outcome.status === 'rejected' && outcome.reason?.worldAtlasFailure?.code === 'superseded')
    assert.ok(superseded.length >= 1, 'queued scene requests must be superseded by newer ones')
    for (const outcome of sceneOutcomes) {
      if (outcome.status === 'rejected') {
        assert.equal(outcome.reason.worldAtlasFailure.code, 'superseded')
      }
    }

    // Non-scene requests are never superseded: every meta fulfills.
    for (const outcome of metaOutcomes) {
      assert.equal(outcome.status, 'fulfilled')
      assert.equal(outcome.value.schemaVersion, 2)
    }
  })
})

test('close() rejects queued requests and terminates the worker', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'memex-world-atlas-close-'))
  context.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  const databasePath = join(directory, 'atlas.sqlite')
  const database = new DatabaseSync(databasePath)
  createWorldAtlasSchema(database)
  insertWorldAtlasFixture(database)
  database.close()

  const runtime = new WorldAtlasRuntime(databasePath)
  // The first request goes in flight; the rest wait in the queue.
  const inFlight = runtime.request('meta')
  const queued = [runtime.request('meta'), runtime.request('meta'), runtime.request('meta')]
  const closePromise = runtime.close()

  const queuedOutcomes = await Promise.allSettled(queued)
  for (const outcome of queuedOutcomes) {
    assert.equal(outcome.status, 'rejected')
    assert.equal(outcome.reason.worldAtlasFailure.code, 'atlas-closed')
  }
  await closePromise
  // The in-flight request settles either way; it must never hang.
  await Promise.allSettled([inFlight])

  // After close, new requests are rejected immediately.
  await assert.rejects(runtime.request('meta'), (error) => error.worldAtlasFailure.code === 'atlas-closed')
})

test('WorldAtlasService.tile() coalesces concurrent identical in-flight requests and isolates per-caller aborts', async () => {
  const service = new WorldAtlasService(null, '/tmp/unused-index-root')
  let workerCalls = 0
  let workerAborts = 0
  let resolveWorker
  const fakeRuntime = {
    request(type, input, { signal } = {}) {
      workerCalls += 1
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          workerAborts += 1
          const err = new Error('cancelled')
          err.worldAtlasFailure = { code: 'cancelled', message: 'cancelled' }
          reject(err)
        }, { once: true })
        resolveWorker = resolve
      })
    },
    close: async () => undefined,
  }
  service.open = { runtime: fakeRuntime, fingerprint: 'fp-1', path: '/tmp/fake.sqlite' }
  service.closeIfResourceChanged = async () => undefined
  service.ensureReady = async () => fakeRuntime

  const params = new URLSearchParams('year=273')
  const controllerA = new AbortController()
  const controllerB = new AbortController()
  const reqA = service.tile('territories', '4', '10', '6', params, { signal: controllerA.signal })
  const reqB = service.tile('territories', '4', '10', '6', params, { signal: controllerB.signal })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(workerCalls, 1, 'identical concurrent tile requests share one worker round-trip')

  // Aborting caller A must reject only A and MUST NOT abort the shared worker call while B waits.
  controllerA.abort()
  await assert.rejects(reqA, (error) => error?.worldAtlasFailure?.code === 'cancelled')
  assert.equal(workerAborts, 0, 'worker stays alive while caller B is still waiting')

  const payload = Uint8Array.from([1, 2, 3, 4])
  resolveWorker(payload)
  assert.deepEqual(await reqB, payload)
  assert.equal(service.tileInflight.size, 0)

  // Subsequent identical call hits tileCache without touching the worker.
  assert.deepEqual(await service.tile('territories', '4', '10', '6', params), payload)
  assert.equal(workerCalls, 1)

  // Aborting the sole waiter DOES abort the underlying worker call cleanly.
  const controllerSolo = new AbortController()
  const reqSolo = service.tile('territories', '4', '10', '5', params, { signal: controllerSolo.signal })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(workerCalls, 2)
  controllerSolo.abort()
  await assert.rejects(reqSolo, (error) => error?.worldAtlasFailure?.code === 'cancelled')
  assert.equal(workerAborts, 1)
  assert.equal(service.tileInflight.size, 0)
})

test('WorldAtlasService coalesces index builds and worker reloads while companion atlas packs are still downloading', async (context) => {
  const indexRoot = await mkdtemp(join(tmpdir(), 'minnex-atlas-coalesce-'))
  context.after(() => rm(indexRoot, { recursive: true, force: true }))
  const fakeStore = {
    acquisitionJobs: new Set(['wikidata-realms', 'world-atlas-index']),
  }
  const service = new WorldAtlasService(fakeStore, indexRoot)
  let buildStarts = 0
  service.installedAssets = async () => ({
    paths: { cliopatria: '/tmp/fake-cliopatria.zip' },
    hashes: { cliopatria: 'a'.repeat(64) },
    manifestKey: 'v1',
    settlementPackAvailability: 'not-installed',
    prebuiltArchivePath: '/tmp/fake-prebuilt.sqlite.gz',
  })
  service.startBackgroundBuild = () => {
    buildStarts += 1
  }

  // Companion atlas-index packs are still downloading: status reports waitingForBatch and MUST NOT start a throwaway build.
  assert.equal(service.hasPendingAtlasIndexInputs(), true)
  const waiting = await service.status()
  assert.equal(waiting.installed, true)
  assert.equal(waiting.ready, false)
  assert.equal(waiting.status, 'preparing')
  assert.equal(waiting.waitingForBatch, true)
  assert.equal(buildStarts, 0)

  // Non-atlas-index packs (terrain relief, starter books) do NOT hold back the atlas!
  fakeStore.acquisitionJobs = new Set(['world-terrain-relief', 'odyssey-editions', 'lineage'])
  assert.equal(service.hasPendingAtlasIndexInputs(), false)
  const starting = await service.status()
  assert.equal(starting.waitingForBatch, false)
  assert.equal(buildStarts, 1, 'starts building/adopting once all atlas-index inputs have finished')
})
