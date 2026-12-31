// River & approximate place geometry (server/atlas/three-musketeers-places.mjs +
// server/atlas/atlas-service.mjs): verifies that approximate claims and broad spatial roles
// (`river`, `sea`, `region`, `country`) produce `geometry.kind = 'approximate'`, that a work's
// exact-site centroid ignores rivers and regions, and that major rivers (`Nile`, `Euphrates`,
// `Danube`, etc.) snap to the Natural Earth river vertex closest to the work's cities.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { AtlasService } from '../server/atlas/atlas-service.mjs'
import { parseNaturalEarthLayer } from '../server/atlas/natural-earth.mjs'
import {
  buildRiverGeometryIndex,
  buildThreeMusketeersPlaceIndex,
  computeWorkSiteCentroid,
  isApproximatePlaceClaim,
  isRiverPlaceClaim,
  snapRiverPoint,
} from '../server/atlas/three-musketeers-places.mjs'
import { historicalLiteratureAdapter } from '../server/corpus/historical-literature-adapter.mjs'
import { buildDbfFile, buildShpFile, polyContent, storedZip } from './fixtures/natural-earth-zip.mjs'

// Synthetic Natural Earth river shapefile covering the full courses of the Nile (Khartoum
// through Upper & Lower Egypt + Delta), Euphrates (eastern Turkey through Syria & Babylon to
// the Gulf), and Danube (southern Germany through Vienna & Belgrade to the Black Sea).
function syntheticRiversZip() {
  const nileCourse = [
    [32.51, 15.64], // Khartoum (raw Wikidata coordinate)
    [31.82, 19.62], // Nubia
    [32.89, 24.09], // Aswan
    [32.64, 25.70], // Thebes / Luxor
    [31.18, 27.18], // Asyut
    [31.23, 29.85], // Memphis
    [31.24, 30.12], // Cairo / Delta apex
  ]
  const rosettaBranch = [
    [31.24, 30.12],
    [30.78, 30.90], // Sais / Naukratis
    [30.40, 31.46], // Rosetta mouth
  ]
  const euphratesTurkey = [
    [40.26, 39.73], // Eastern Turkey (raw Wikidata coordinate)
    [38.75, 38.80],
    [38.05, 36.85],
  ]
  const euphratesIraq = [
    [40.99, 34.43], // Syrian border
    [42.58, 34.10],
    [43.77, 33.35],
    [44.26, 32.50], // Babylon
    [45.30, 31.32],
    [47.45, 30.95], // Confluence near Basra
  ]
  const danubeUpper = [
    [8.50, 48.00],  // Black Forest
    [12.10, 49.02], // Regensburg
    [16.37, 48.21], // Vienna
  ]
  const danubeLower = [
    [19.04, 47.50], // Budapest
    [20.46, 44.82], // Belgrade
    [24.90, 43.70], // Lower Danube (near Thrace / Greece)
    [28.76, 45.20], // Delta
  ]
  const syrDarya = [
    [71.60, 40.90], // Fergana Valley (upper Syr Darya)
    [70.35, 40.44], // Upper middle reach
    [69.41, 40.23], // Khujand / Sogdiana border
    [68.40, 41.20], // Middle Syr Darya
    [65.50, 44.80], // Kyzylorda
    [60.91, 46.12], // Aral Sea mouth
  ]
  const gangesCourse = [
    [78.20, 30.00], // Upper Ganges (Himalayan foothills)
    [82.97, 25.32], // Varanasi
    [85.14, 25.61], // Pataliputra / Patna
    [90.44, 22.75], // Lower Ganges / Bengal Delta
  ]

  const shp = buildShpFile(3, [
    polyContent(3, [nileCourse]),
    polyContent(3, [rosettaBranch]),
    polyContent(3, [euphratesTurkey]),
    polyContent(3, [euphratesIraq]),
    polyContent(3, [danubeUpper]),
    polyContent(3, [danubeLower]),
    polyContent(3, [syrDarya]),
    polyContent(3, [gangesCourse]),
  ])
  const dbf = buildDbfFile([
    { name: 'name', type: 'C', length: 20 },
    { name: 'name_en', type: 'C', length: 20 },
    { name: 'scalerank', type: 'N', length: 4, decimal: 0 },
  ], [
    { values: { name: 'Nile', name_en: 'Nile', scalerank: 1 } },
    { values: { name: 'Rosetta Branch', name_en: 'Rosetta Branch', scalerank: 4 } },
    { values: { name: 'Firat', name_en: 'Euphrates', scalerank: 2 } },
    { values: { name: 'Euphrates', name_en: 'Euphrates', scalerank: 2 } },
    { values: { name: 'Donau', name_en: 'Danube', scalerank: 2 } },
    { values: { name: 'Danube', name_en: 'Danube', scalerank: 2 } },
    { values: { name: 'Syr Darya', name_en: 'Syr Darya', scalerank: 2 } },
    { values: { name: 'Ganges', name_en: 'Ganges', scalerank: 1 } },
  ])

  return storedZip([
    ['ne_50m_rivers_lake_centerlines.shp', shp],
    ['ne_50m_rivers_lake_centerlines.dbf', dbf],
  ])
}

const EGYPTIAN_PRINCESS_CLAIMS = [
  { key: 'egypt', label: 'Egypt', matchNames: ['Egypt'], featureId: 'wikidata:Q79', spatialRole: 'country', approximate: true, point: [29.0, 27.0], confidence: 'medium' },
  { key: 'persia', label: 'Persia', matchNames: ['Persia'], featureId: 'wikidata:Q83311', spatialRole: 'region', point: [53.0, 33.0], confidence: 'medium' },
  { key: 'red-sea', label: 'Red Sea', matchNames: ['Red Sea'], featureId: 'wikidata:Q23406', spatialRole: 'sea', point: [38.0, 22.0], confidence: 'medium' },
  { key: 'naukratis', label: 'Naukratis', matchNames: ['Naukratis'], qid: 'Q137721', spatialRole: 'site', point: [30.6167, 30.9], confidence: 'high' },
  { key: 'sais', label: 'Sais', matchNames: ['Sais'], qid: 'Q381038', spatialRole: 'site', point: [30.7683, 30.9647], confidence: 'high' },
  { key: 'memphis', label: 'Memphis', matchNames: ['Memphis'], qid: 'Q5715', spatialRole: 'site', point: [31.2509, 29.8447], confidence: 'high' },
  { key: 'babylon', label: 'Babylon', matchNames: ['Babylon'], qid: 'Q5684', spatialRole: 'site', point: [44.4211, 32.5425], confidence: 'high' },
  { key: 'susa', label: 'Susa', matchNames: ['Susa'], qid: 'Q180773', spatialRole: 'site', point: [48.2561, 32.1894], confidence: 'high' },
  // Raw Wikidata points: Khartoum (15.64°N) for Nile and eastern Turkey (39.73°N) for Euphrates.
  { key: 'nile', label: 'Nile', matchNames: ['Nile'], featureId: 'wikidata:Q3392', point: [32.5055, 15.6401], confidence: 'medium' },
  { key: 'euphrates', label: 'Euphrates', matchNames: ['Euphrates'], featureId: 'wikidata:Q34589', point: [40.2569, 39.7283], confidence: 'medium' },
]

const SYNTHETIC_BOOK = {
  books: [
    {
      slug: 'b1/c1',
      units: [
        { unit: '1', text: 'In Egypt, between Naukratis and Sais along the Nile, merchants gathered from Memphis.' },
        { unit: '2', text: 'Far across Persia, envoys rode from Susa to Babylon beside the Euphrates and the Red Sea.' },
      ],
    },
  ],
}

test('buildThreeMusketeersPlaceIndex honors approximate flag and broad spatialRole values', () => {
  const { byKey } = buildThreeMusketeersPlaceIndex(
    SYNTHETIC_BOOK,
    historicalLiteratureAdapter,
    'an-egyptian-princess',
    'gutenberg-an-egyptian-princess',
    EGYPTIAN_PRINCESS_CLAIMS,
  )

  assert.equal(byKey.get('egypt').geometry.kind, 'approximate', 'country + approximate: true')
  assert.equal(byKey.get('persia').geometry.kind, 'approximate', 'spatialRole: region')
  assert.equal(byKey.get('red-sea').geometry.kind, 'approximate', 'spatialRole: sea')
  assert.equal(byKey.get('nile').geometry.kind, 'approximate', 'known major river Q3392')
  assert.equal(byKey.get('euphrates').geometry.kind, 'approximate', 'known major river Q34589')

  for (const exactKey of ['naukratis', 'sais', 'memphis', 'babylon', 'susa']) {
    assert.equal(byKey.get(exactKey).geometry.kind, 'point', `${exactKey} stays an exact point`)
  }

  assert.equal(isRiverPlaceClaim({ key: 'custom', label: 'Halys', spatialRole: 'river' }), true)
  assert.equal(isApproximatePlaceClaim({ key: 'island', label: 'Crete', spatialRole: 'site' }), false)
  assert.equal(isApproximatePlaceClaim({ key: 'meung', label: 'Meung-sur-Loire', qid: 'Q658776' }), false, 'town containing a river name is not a river')
})

test('computeWorkSiteCentroid ignores rivers and broad regions', () => {
  const centroid = computeWorkSiteCentroid([
    ...EGYPTIAN_PRINCESS_CLAIMS,
    // An extreme country centroid far away must not skew the exact-city median.
    { key: 'far-region', label: 'Far Region', spatialRole: 'region', point: [-100, -40], weight: 500 },
  ])
  assert.ok(centroid)
  // Median of [30.62, 30.77, 31.25, 44.42, 48.26] is 31.25; median lat of [29.84, 30.90, 30.96, 32.19, 32.54] is 30.96.
  assert.ok(centroid[0] >= 30.5 && centroid[0] <= 32.0, `lon ${centroid[0]}`)
  assert.ok(centroid[1] >= 29.8 && centroid[1] <= 31.5, `lat ${centroid[1]}`)
})

test('An Egyptian Princess snaps Nile to Lower Egypt (~29-31°N) and Euphrates toward Babylon (~32-34°N)', () => {
  const parsedRivers = parseNaturalEarthLayer(syntheticRiversZip())
  const riverGeometries = buildRiverGeometryIndex(parsedRivers)

  const { byKey } = buildThreeMusketeersPlaceIndex(
    SYNTHETIC_BOOK,
    historicalLiteratureAdapter,
    'an-egyptian-princess',
    'gutenberg-an-egyptian-princess',
    EGYPTIAN_PRINCESS_CLAIMS,
    { riverGeometries },
  )

  const nile = byKey.get('nile')
  assert.equal(nile.geometry.kind, 'approximate')
  const [nileLon, nileLat] = nile.geometry.coordinates
  assert.ok(nileLat >= 29 && nileLat <= 31, `expected Nile lat in 29..31°N (Lower Egypt), got ${nileLat}°N (lon ${nileLon})`)
  assert.ok(nileLon >= 30 && nileLon <= 32, `expected Nile lon in Lower Egypt, got ${nileLon}`)

  const euphrates = byKey.get('euphrates')
  assert.equal(euphrates.geometry.kind, 'approximate')
  const [euphLon, euphLat] = euphrates.geometry.coordinates
  assert.ok(euphLat >= 32 && euphLat <= 34, `expected Euphrates lat in 32..34°N (near Babylon), got ${euphLat}°N (lon ${euphLon})`)
  assert.ok(euphLon >= 43 && euphLon <= 45.5, `expected Euphrates lon near Babylon, got ${euphLon}`)

  // Exact cities stay untouched at their original points.
  assert.deepEqual(byKey.get('memphis').geometry.coordinates, [31.2509, 29.8447])
  assert.deepEqual(byKey.get('babylon').geometry.coordinates, [44.4211, 32.5425])
})

test('river snapping Tier 2 prefers nearby attested regions (Sogdiana -> Tanais) over distant book centroids', () => {
  const parsedRivers = parseNaturalEarthLayer(syntheticRiversZip())
  // In Arrian, Tanais (Syr Darya, raw Wikidata [71.76, 40.9]) has no exact city within 160 km,
  // while Sogdiana ([69.4, 40.4]) is a region within 240 km and the work centroid is far away in
  // Anatolia/Iran. Tier 2 must anchor Tanais near Sogdiana, never dragging it to the Aral Sea mouth.
  const snapped = snapRiverPoint(
    { key: 'tanais', label: 'Tanais', qid: 'Q483159', spatialRole: 'river', point: [71.76, 40.9] },
    parsedRivers,
    {
      centroid: [27.6, 37.5],
      exactSites: [{ point: [44.42, 32.54], weight: 40 }, { point: [31.25, 29.84], weight: 20 }],
      regionSites: [{ point: [69.4, 40.4], weight: 18 }],
    },
  )
  assert.ok(snapped)
  assert.ok(snapped[0] >= 69.0 && snapped[0] <= 71.8, `expected Tanais lon near Sogdiana, got ${snapped[0]}`)
  assert.ok(snapped[1] >= 40.0 && snapped[1] <= 41.0, `expected Tanais lat near Sogdiana, got ${snapped[1]}`)

  // buildThreeMusketeersPlaceIndex automatically extracts attested region claims as regionSites.
  const parsed = {
    books: [{
      slug: 'b4/c1',
      units: [{
        unit: '1',
        text: 'From Babylon Alexander marched into Sogdiana and crossed the Tanais.',
      }],
    }],
  }
  const { byKey } = buildThreeMusketeersPlaceIndex(
    parsed,
    historicalLiteratureAdapter,
    'arrian-test',
    'ed1',
    [
      { key: 'babylon', label: 'Babylon', matchNames: ['Babylon'], qid: 'Q5684', spatialRole: 'site', point: [44.42, 32.54], confidence: 'high' },
      { key: 'sogdiana', label: 'Sogdiana', matchNames: ['Sogdiana'], qid: 'Q486244', spatialRole: 'region', point: [69.4, 40.4], confidence: 'medium' },
      { key: 'tanais', label: 'Tanais', matchNames: ['Tanais'], qid: 'Q483159', spatialRole: 'river', point: [71.76, 40.9], confidence: 'medium' },
    ],
    { riverGeometries: parsedRivers },
  )
  const tanais = byKey.get('tanais')
  assert.ok(tanais)
  assert.equal(tanais.geometry.kind, 'approximate')
  assert.ok(tanais.geometry.coordinates[0] >= 69.0 && tanais.geometry.coordinates[0] <= 71.8)
  assert.ok(tanais.geometry.coordinates[1] >= 40.0 && tanais.geometry.coordinates[1] <= 41.0)
})

test('river snapping Tier 3 prefers own raw coordinate within 350 km and guards centroid fallback at 450 km', () => {
  const parsedRivers = parseNaturalEarthLayer(syntheticRiversZip())

  // Case 1: no exact sites or regions near the Ganges, distant western work centroid (> 4,000 km away),
  // raw Wikidata coordinate [90.9, 22.0] sits within 350 km of the lower Ganges -> snaps near rawPoint,
  // never dragged 1,500 km NW toward the Himalayas!
  const snappedGanges = snapRiverPoint(
    { key: 'ganges', label: 'Ganges', qid: 'Q5089', point: [90.9, 22.0] },
    parsedRivers,
    { centroid: [27.6, 37.5], exactSites: [{ point: [27.6, 37.5], weight: 50 }], regionSites: [] },
  )
  assert.ok(snappedGanges)
  assert.ok(snappedGanges[0] >= 89.0 && snappedGanges[1] <= 24.0, `expected lower Ganges near rawPoint, got ${JSON.stringify(snappedGanges)}`)

  // Case 2: claim has no nearby rawPoint (> 350 km off-river) AND work centroid sits within 450 km
  // of the lower Danube (e.g. Thrace/Macedonia [24.5, 41.2], ~280 km south) -> falls back to centroid.
  const snappedDanubeNear = snapRiverPoint(
    { key: 'danube', label: 'Danube', qid: 'Q1653', point: [0.0, 0.0] },
    parsedRivers,
    { centroid: [24.5, 41.2], exactSites: [], regionSites: [] },
  )
  assert.ok(snappedDanubeNear)
  assert.ok(snappedDanubeNear[0] > 23 && snappedDanubeNear[1] < 45, `expected lower Danube near Thrace centroid, got ${JSON.stringify(snappedDanubeNear)}`)

  // Case 3: claim has no nearby rawPoint AND centroid is > 450 km from the river -> returns null
  // instead of dragging an unrelated river 1,000+ km across the map.
  const unsnappedFar = snapRiverPoint(
    { key: 'syr-darya', label: 'Tanais', qid: 'Q483159', point: [0.0, 0.0] },
    parsedRivers,
    { centroid: [27.6, 37.5], exactSites: [], regionSites: [] },
  )
  assert.equal(unsnappedFar, null)
})

test('AtlasService shares parsed Natural Earth rivers with worldPhysical without extra shapefile reads', async () => {
  const reads = []
  const riversBytes = syntheticRiversZip()
  const store = {
    async readActiveManifest(resourceId) {
      return resourceId === 'historical-map' ? { sourceVersion: 'v-river-test' } : null
    },
    async readInstalledAsset(resourceId, assetId) {
      reads.push(`${resourceId}:${assetId}`)
      if (resourceId === 'historical-map' && assetId === 'rivers') return { bytes: riversBytes }
      throw new Error(`not stubbed: ${resourceId}:${assetId}`)
    },
  }

  const service = new AtlasService(store)
  // Verify river snapping works end-to-end with the exact GeoJSON shape worldPhysical exposes too.
  const parsed = parseNaturalEarthLayer(riversBytes)
  const geojsonRivers = {
    type: 'FeatureCollection',
    features: parsed.features.map((f, index) => ({
      type: 'Feature',
      id: index,
      geometry: { type: 'MultiLineString', coordinates: f.geometry },
      properties: { name: f.properties.name, scalerank: f.properties.scalerank },
    })),
  }
  const snappedFromGeoJson = snapRiverPoint(
    { key: 'nile', label: 'Nile', featureId: 'wikidata:Q3392', point: [32.5055, 15.6401] },
    geojsonRivers,
    { exactSites: [{ point: [31.2509, 29.8447], weight: 38 }] },
  )
  assert.ok(snappedFromGeoJson)
  assert.ok(snappedFromGeoJson[1] >= 29 && snappedFromGeoJson[1] <= 31)
  assert.equal(await service.gazetteerInstalled(), true)
  assert.equal(reads.length, 0)
})

test('real reviewed-sources an-egyptian-princess.names.json places snap Nile and Euphrates accurately', () => {
  const packPath = new URL('../reviewed-sources/work-names/an-egyptian-princess.names.json', import.meta.url)
  const pack = JSON.parse(readFileSync(packPath, 'utf8'))
  const claims = pack.places
    .filter((entry) => entry.point)
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      matchNames: entry.matchNames,
      featureId: entry.point.featureId,
      point: [entry.point.lon, entry.point.lat],
      weight: entry.units?.length ?? 1,
    }))

  // Prefer a locally provided Natural Earth 50m rivers zip when configured, else synthetic.
  const localNePath = process.env.MINNEX_TEST_NE_RIVERS_ZIP ?? ''
  const riversBytes = localNePath && existsSync(localNePath) ? readFileSync(localNePath) : syntheticRiversZip()
  const riverIndex = buildRiverGeometryIndex(parseNaturalEarthLayer(riversBytes))

  const exactSites = claims
    .filter((claim) => !isApproximatePlaceClaim(claim))
    .map((claim) => ({ point: claim.point, weight: claim.weight }))
  const centroid = computeWorkSiteCentroid(claims)

  const nileClaim = claims.find((claim) => claim.key === 'nile')
  const euphratesClaim = claims.find((claim) => claim.key === 'euphrates')
  assert.ok(nileClaim && euphratesClaim)

  // Raw Wikidata coordinates are Khartoum (15.64°N) and eastern Turkey (39.73°N).
  assert.ok(nileClaim.point[1] < 16, 'raw Nile starts near Khartoum')
  assert.ok(euphratesClaim.point[1] > 39, 'raw Euphrates starts in eastern Turkey')

  const snappedNile = snapRiverPoint(nileClaim, riverIndex, { centroid, exactSites })
  const snappedEuphrates = snapRiverPoint(euphratesClaim, riverIndex, { centroid, exactSites })

  assert.ok(snappedNile, 'Nile snaps onto Natural Earth geometry')
  assert.ok(snappedNile[1] >= 29 && snappedNile[1] <= 31, `expected snapped Nile in 29..31°N, got ${snappedNile[1]}°N`)

  assert.ok(snappedEuphrates, 'Euphrates snaps onto Natural Earth geometry')
  assert.ok(snappedEuphrates[1] >= 32 && snappedEuphrates[1] <= 34, `expected snapped Euphrates in 32..34°N, got ${snappedEuphrates[1]}°N`)
})

test('real reviewed-sources arrian-anabasis-of-alexander.names.json snaps Tanais near Sogdiana/Fergana, not Aral Sea', () => {
  const packPath = new URL('../reviewed-sources/work-names/arrian-anabasis-of-alexander.names.json', import.meta.url)
  const pack = JSON.parse(readFileSync(packPath, 'utf8'))
  const claims = pack.places
    .filter((entry) => entry.point)
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      qid: entry.identity?.qid,
      spatialRole: entry.spatialRole,
      approximate: entry.approximate,
      point: [entry.point.lon, entry.point.lat],
      weight: entry.count ?? 1,
    }))

  const localNePath = process.env.MINNEX_TEST_NE_RIVERS_ZIP ?? ''
  const riversBytes = localNePath && existsSync(localNePath) ? readFileSync(localNePath) : syntheticRiversZip()
  const riverIndex = buildRiverGeometryIndex(parseNaturalEarthLayer(riversBytes))

  const exactSites = claims
    .filter((claim) => !isApproximatePlaceClaim(claim))
    .map((claim) => ({ point: claim.point, weight: claim.weight }))
  const regionSites = claims
    .filter((claim) => claim.spatialRole === 'region' && !isRiverPlaceClaim(claim))
    .map((claim) => ({ point: claim.point, weight: claim.weight }))
  const centroid = computeWorkSiteCentroid(claims)

  const tanaisClaim = claims.find((claim) => claim.key === 'tanais')
  assert.ok(tanaisClaim)

  const snappedTanais = snapRiverPoint(tanaisClaim, riverIndex, { centroid, exactSites, regionSites })
  assert.ok(snappedTanais, 'Tanais snaps onto Syr Darya geometry')
  assert.ok(
    snappedTanais[0] >= 69.3 && snappedTanais[0] <= 71.8 && snappedTanais[1] >= 40.1 && snappedTanais[1] <= 41.0,
    `expected Tanais near Sogdiana/Fergana (~[69.4..71.8, 40.2..40.9]), got ${JSON.stringify(snappedTanais)}`,
  )
})
