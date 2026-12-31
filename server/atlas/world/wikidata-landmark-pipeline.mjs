import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { parseWikidataLandmark } from './wikidata.mjs'

// Reproducible, region-balanced acquisition of worldwide landmark places from
// Wikidata for the world-landmarks resource pack.
//
// The pipeline is deterministic given a Wikidata snapshot in time:
//   1. Two pinned SPARQL selections gather notable candidates worldwide
//      (archaeological sites and World Heritage places, ranked by how many
//      Wikipedia language editions cover them).
//   2. A pinned curated list guarantees the places the product promises even
//      when their notability rank alone would not select them (Norse sites,
//      Japanese monuments, Native American mounds and pueblos, Aboriginal
//      Australian landscapes, Pacific monuments).
//   3. Candidates are grouped into six continental regions from their own
//      coordinates and the top-ranked places fill fixed per-region targets, so
//      no region can crowd out another.
//   4. The final selection is chunked into wbgetentities snapshot URLs (50
//      entities each, the API maximum) whose exact bytes are pinned with
//      SHA-256 in the generated server/resource-catalog-landmarks.mjs.
//
// Wikidata is a live wiki, so pinned snapshot bytes can drift when any pinned
// entity is edited; the resource store surfaces that honestly at install time
// and this pipeline is re-run to review and adopt a newer snapshot.
//
// Run directly to regenerate the pinned catalog module:
//   node server/atlas/world/wikidata-landmark-pipeline.mjs

export const LANDMARK_PIPELINE_VERSION = 1
export const WIKIDATA_SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql'
export const WIKIDATA_API_ENDPOINT = 'https://www.wikidata.org/w/api.php'
export const WBGETENTITIES_CHUNK_SIZE = 50

// Regions and per-region selection targets. Targets reflect both fairness and
// the honest depth of well-described candidates per region; the pipeline
// reports when a region cannot fill its target so scarcity is never hidden.
export const LANDMARK_REGIONS = [
  { id: 'africa', label: 'Africa', target: 90 },
  { id: 'asia', label: 'Asia', target: 130 },
  { id: 'europe', label: 'Europe', target: 130 },
  { id: 'north-america', label: 'North America', target: 100 },
  { id: 'south-america', label: 'South America', target: 70 },
  { id: 'oceania', label: 'Oceania', target: 50 },
]

// Pinned candidate selections. Sitelink counts order candidates by how many
// Wikipedia language editions describe a place — a language-neutral, openly
// auditable notability signal.
export const ARCHAEOLOGICAL_SITES_QUERY = `
SELECT DISTINCT ?site ?coord ?sitelinks WHERE {
  ?site wdt:P31/wdt:P279* wd:Q839954 .
  ?site wdt:P625 ?coord .
  ?site wikibase:sitelinks ?sitelinks .
  FILTER(?sitelinks >= 8)
}
ORDER BY DESC(?sitelinks) STR(?site)
LIMIT 6000
`.trim()

export const WORLD_HERITAGE_QUERY = `
SELECT DISTINCT ?site ?coord ?sitelinks ?critLabel WHERE {
  ?site p:P1435 ?designation .
  ?designation ps:P1435 wd:Q9259 .
  OPTIONAL {
    ?designation pq:P2614 ?crit .
    ?crit rdfs:label ?critLabel .
    FILTER(LANG(?critLabel) = "en")
  }
  ?site wdt:P625 ?coord .
  ?site wikibase:sitelinks ?sitelinks .
  FILTER(?sitelinks >= 3)
}
ORDER BY DESC(?sitelinks) STR(?site)
LIMIT 9000
`.trim()

// Curated places the product names explicitly, resolved by their exact English
// Wikipedia article titles (stable, human-auditable identifiers). These are
// human-history anchors for regions the notability queries describe thinly.
export const CURATED_SITE_TITLES = [
  // Norse and wider Scandinavia.
  'Jelling stones', 'Gamla Uppsala', 'Birka', 'Hedeby', 'Trelleborg (Slagelse)',
  'Lindholm Høje', 'Borre mound cemetery', 'Anundshög', 'Ale\'s Stones', 'Þingvellir',
  // Japan through the ages.
  'Tōdai-ji', 'Hōryū-ji', 'Heijō Palace', 'Yoshinogari site', 'Itsukushima Shrine',
  'Himeji Castle', 'Ise Shrine', 'Daisen Kofun',
  // Native American nations and ancestral places.
  'Cahokia', 'Mesa Verde National Park', 'Chaco Culture National Historical Park',
  'L\'Anse aux Meadows', 'Serpent Mound', 'Poverty Point', 'Moundville Archaeological Site',
  'Taos Pueblo', 'Head-Smashed-In Buffalo Jump', 'Spiro Mounds',
  'Ocmulgee Mounds National Historical Park', 'Etowah Indian Mounds', 'Newark Earthworks',
  'Angel Mounds', 'Effigy Mounds National Monument', 'Ninstints',
  // Mesoamerica and South America.
  'Tenochtitlan', 'Teotihuacan', 'Chichen Itza', 'Tikal', 'Palenque', 'Monte Albán',
  'Copán', 'El Tajín', 'Joya de Cerén', 'Ciudad Perdida', 'Kuélap', 'Sacsayhuamán',
  'Nazca lines', 'Cueva de las Manos',
  // Aboriginal Australia and the Pacific.
  'Budj Bim', 'Lake Mungo', 'Ubirr', 'Burrup Peninsula', 'Wilgie Mia', 'Kuk Swamp',
  'Nan Madol', 'Taputapuatea marae', 'Haʻamonga ʻa Maui', 'Rapa Nui National Park',
  'Ahu Tongariki', 'Orongo', 'Wairau Bar',
  // Africa beyond the Nile.
  'Great Zimbabwe', 'Lalibela', 'Kilwa Kisiwani', 'Khami', 'Tsodilo', 'Twyfelfontein',
  'Laas Geel', 'Tassili n\'Ajjer', 'Olduvai Gorge', 'Benin City',
]

// The pinned 28-place sample that shipped inside the world history map stays
// present in the pack, so installing the pack never removes a known place.
export const LEGACY_SAMPLE_QIDS = [
  'Q242148', 'Q13695', 'Q5753', 'Q5582862', 'Q5725', 'Q676203', 'Q172613',
  'Q163607', 'Q209217', 'Q61750', 'Q6501000', 'Q9427', 'Q5832', 'Q333661',
  'Q464904', 'Q846967', 'Q214944', 'Q5780', 'Q1025802', 'Q219279',
  'Q732463', 'Q975775', 'Q277540', 'Q732554', 'Q1535226', 'Q62677',
  'Q389755', 'Q1165562',
]

// World Heritage designations without recorded selection criteria cannot be
// told apart as cultural or natural from the designation alone. A candidate in
// that position is kept only when at least one of its instance-of classes is
// not one of these natural feature or protected-nature classes. (Labels
// verified against Wikidata on 2026-08-02.)
export const NATURAL_FEATURE_CLASSES = new Set([
  'Q8502', // mountain
  'Q46831', // mountain range
  'Q8072', // volcano
  'Q23397', // lake
  'Q4022', // river
  'Q47521', // stream
  'Q34038', // waterfall
  'Q23442', // island
  'Q33837', // archipelago
  'Q42523', // atoll
  'Q11292', // coral reef
  'Q184358', // reef
  'Q75520', // plateau
  'Q39816', // valley
  'Q54050', // hill
  'Q40080', // beach
  'Q39594', // bay
  'Q8514', // desert
  'Q55818', // impact crater
  'Q46169', // national park
  'Q1377575', // wildlife refuge
  'Q158454', // biosphere reserve
  'Q759421', // Naturschutzgebiet
  'Q179049', // nature reserve
  'Q473972', // protected area
  'Q1959314', // protected area of Russia
  'Q1367500', // marine protected area
])

// Classes excluded from the query-derived selection regardless of ranking:
// wrecked ships reach the archaeological-site subtree, but an undated wreck
// marker floating over every year of a deep-time map misleads more than it
// invites, and wreck rows crowded out on-land places in ocean-facing regions.
// (Labels verified against Wikidata on 2026-08-02.)
export const EXCLUDED_PLACE_CLASSES = new Set([
  'Q852190', // shipwreck
])

// Approximate continental grouping from coordinates, used only to balance the
// acquisition across regions; it is never shown in the product. Boundary
// placements (Istanbul, the Caucasus, island chains) are deliberately coarse.
export function landmarkRegionForCoordinate(longitude, latitude) {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null
  if (latitude <= -60) return null // Antarctica is out of scope for this pack.
  const oceania = latitude < 50 && (
    (longitude >= 110 && latitude <= -8)
    || (longitude >= 129.5 && latitude <= 8)
    || longitude >= 155
    || (longitude <= -145 && latitude <= 30)
    || (longitude <= -100 && latitude <= -20)
  )
  if (oceania) return 'oceania'
  if (longitude <= -34) {
    if (latitude > 12.7) return 'north-america'
    if (longitude < -77.2 && latitude > 7) return 'north-america'
    return 'south-america'
  }
  const africa = (longitude <= 34.9 && latitude <= 31.6)
    || (longitude <= 43 && latitude <= 15.2)
    || (longitude <= 51.5 && latitude <= 12.6)
  if (africa && latitude >= -47) return 'africa'
  const asia = longitude >= 59
    || (longitude >= 26.4 && latitude <= 41.8)
    || (longitude >= 44.2 && latitude <= 47)
  if (asia) return 'asia'
  return 'europe'
}

// Parses one SPARQL Point literal ("Point(lon lat)").
export function parsePointLiteral(value) {
  const match = /^Point\(([-+0-9.eE]+) ([-+0-9.eE]+)\)$/.exec(String(value ?? '').trim())
  if (!match) return null
  const longitude = Number(match[1])
  const latitude = Number(match[2])
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null
  return { longitude, latitude }
}

// Folds raw SPARQL rows into unique candidates. World Heritage criteria rows
// repeat per criterion; criteria (i)–(vi) are cultural, (vii)–(x) natural.
export function collectCandidates({ archaeologyRows = [], worldHeritageRows = [] }) {
  const candidates = new Map()
  const upsert = (row, origin) => {
    const qid = String(row.site?.value ?? '').split('/').pop()
    if (!/^Q\d+$/.test(qid)) return null
    const point = parsePointLiteral(row.coord?.value)
    if (!point) return null
    const sitelinks = Number(row.sitelinks?.value)
    let candidate = candidates.get(qid)
    if (!candidate) {
      candidate = {
        qid,
        longitude: point.longitude,
        latitude: point.latitude,
        sitelinks: Number.isFinite(sitelinks) ? sitelinks : 0,
        origins: new Set(),
        criteria: new Set(),
      }
      candidates.set(qid, candidate)
    }
    candidate.origins.add(origin)
    if (Number.isFinite(sitelinks)) candidate.sitelinks = Math.max(candidate.sitelinks, sitelinks)
    return candidate
  }
  for (const row of archaeologyRows) upsert(row, 'archaeology')
  for (const row of worldHeritageRows) {
    const candidate = upsert(row, 'world-heritage')
    const criterion = row.critLabel?.value
    if (candidate && typeof criterion === 'string' && criterion.trim() !== '') candidate.criteria.add(criterion.trim())
  }
  return [...candidates.values()]
}

// Classifies recorded World Heritage criteria: cultural (i)–(vi) versus
// natural-only (vii)–(x). Places without recorded criteria return 'unknown'.
export function classifyHeritageCriteria(criteria) {
  const labels = [...criteria]
  if (labels.length === 0) return 'unknown'
  const cultural = labels.some((label) => /\((?:i|ii|iii|iv|v|vi)\)/.test(label))
  return cultural ? 'cultural' : 'natural-only'
}

// A candidate that reached the pool only through a World Heritage designation
// is dropped when its recorded criteria are natural-only, or when it has no
// recorded criteria and its instance-of classes are purely natural features.
export function excludedAsNaturalFeature(candidate, instanceOfQids = []) {
  if (candidate.origins.has('archaeology') || candidate.origins.has('curated')) return false
  const classification = classifyHeritageCriteria(candidate.criteria)
  if (classification === 'cultural') return false
  if (classification === 'natural-only') return true
  return instanceOfQids.length > 0 && instanceOfQids.every((qid) => NATURAL_FEATURE_CLASSES.has(qid))
}

// Query-derived candidates carrying an excluded class (wrecks) never enter the
// selection; a curated place is always the product's own explicit call.
export function excludedByPlaceClass(candidate, instanceOfQids = []) {
  if (candidate.origins.has('curated')) return false
  return instanceOfQids.some((qid) => EXCLUDED_PLACE_CLASSES.has(qid))
}

// Deterministic candidate ordering: curated first, then more widely described
// places, then stable numeric QID order.
export function compareCandidates(first, second) {
  const curatedFirst = Number(second.origins.has('curated')) - Number(first.origins.has('curated'))
  if (curatedFirst !== 0) return curatedFirst
  if (second.sitelinks !== first.sitelinks) return second.sitelinks - first.sitelinks
  return qidNumber(first.qid) - qidNumber(second.qid)
}

export function qidNumber(qid) {
  return Number(String(qid).slice(1))
}

// Fills each region's target from its ranked candidates. Returns the selection
// grouped by region plus honest shortfall reporting.
export function selectBalancedLandmarks(candidates, regions = LANDMARK_REGIONS) {
  const byRegion = new Map(regions.map((region) => [region.id, []]))
  for (const candidate of candidates) {
    const region = landmarkRegionForCoordinate(candidate.longitude, candidate.latitude)
    if (region && byRegion.has(region)) byRegion.get(region).push(candidate)
  }
  const selection = new Map()
  const shortfalls = []
  for (const region of regions) {
    const ranked = byRegion.get(region.id).sort(compareCandidates)
    const chosen = ranked.slice(0, region.target)
    selection.set(region.id, chosen)
    if (chosen.length < region.target) {
      shortfalls.push({ region: region.id, target: region.target, selected: chosen.length })
    }
  }
  return { selection, shortfalls }
}

// Splits one region's selected QIDs into wbgetentities chunks in stable
// numeric QID order (50 per request, the API maximum).
export function chunkLandmarkQids(qids, chunkSize = WBGETENTITIES_CHUNK_SIZE) {
  const sorted = [...qids].sort((first, second) => qidNumber(first) - qidNumber(second))
  const chunks = []
  for (let index = 0; index < sorted.length; index += chunkSize) {
    chunks.push(sorted.slice(index, index + chunkSize))
  }
  return chunks
}

// The exact pinned snapshot URL for one chunk. This mirrors the URL shape of
// the original 28-place sample so the resource store downloads the same bytes
// this pipeline hashed.
export function wbGetEntitiesUrl(qids) {
  if (qids.length === 0 || qids.length > WBGETENTITIES_CHUNK_SIZE) {
    throw new Error(`WIKIDATA_CHUNK_SIZE_INVALID:${qids.length}`)
  }
  const props = encodeURIComponent('labels|descriptions|claims|sitelinks')
  const ids = qids.map((qid) => encodeURIComponent(qid)).join('%7C')
  return `${WIKIDATA_API_ENDPOINT}?action=wbgetentities&format=json&languages=en&props=${props}&ids=${ids}`
}

// Validates one downloaded chunk snapshot against its pinned QIDs and parses
// every entity as a landmark. Throws on any drift, missing entity, or entity
// without an Earth coordinate; returns the parsed landmarks with date counts.
export function validateLandmarkSnapshot(snapshot, expectedQids) {
  if (snapshot?.success !== 1 || !snapshot.entities || typeof snapshot.entities !== 'object') {
    throw new Error('WIKIDATA_SNAPSHOT_INVALID')
  }
  const actual = Object.keys(snapshot.entities)
  const expected = new Set(expectedQids)
  if (actual.length !== expected.size || actual.some((qid) => !expected.has(qid))) {
    throw new Error('WIKIDATA_QID_SELECTION_DRIFT')
  }
  const landmarks = []
  let dated = 0
  for (const qid of expectedQids) {
    const landmark = parseWikidataLandmark(snapshot.entities[qid])
    if (!landmark) throw new Error(`WIKIDATA_P625_MISSING:${qid}`)
    if (landmark.validFrom !== null || landmark.validTo !== null) dated += 1
    landmarks.push(landmark)
  }
  return { landmarks, datedCount: dated, undatedCount: landmarks.length - dated }
}

// ---------------------------------------------------------------------------
// Acquisition entry point (network). Everything below only runs when this
// module is executed directly to regenerate the pinned catalog module.
// ---------------------------------------------------------------------------

const USER_AGENT = 'OfflineAtlasBuilder/1.0 (resource pinning pipeline)'

async function fetchWithRetries(url, options = {}, attempts = 5) {
  let delay = 2_000
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await fetch(url, {
      ...options,
      headers: { 'user-agent': USER_AGENT, ...options.headers },
    })
    if (response.ok) return response
    if ((response.status === 429 || response.status >= 500) && attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, delay))
      delay *= 2
      continue
    }
    throw new Error(`WIKIDATA_REQUEST_FAILED:${response.status}:${url.slice(0, 120)}`)
  }
  throw new Error('WIKIDATA_REQUEST_EXHAUSTED')
}

async function runSparql(query) {
  const response = await fetchWithRetries(WIKIDATA_SPARQL_ENDPOINT, {
    method: 'POST',
    headers: {
      accept: 'application/sparql-results+json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: `query=${encodeURIComponent(query)}`,
  })
  const payload = await response.json()
  return payload.results.bindings
}

// The exact wbgetentities URL that resolves a batch of English Wikipedia
// article titles to their Wikidata entities (50 titles per request, the API
// maximum). Exported so tests can pin the resolution contract.
export function wbGetEntitiesByTitleUrl(titles) {
  if (titles.length === 0 || titles.length > WBGETENTITIES_CHUNK_SIZE) {
    throw new Error(`WIKIDATA_TITLE_BATCH_INVALID:${titles.length}`)
  }
  const props = encodeURIComponent('labels|descriptions|claims|sitelinks')
  const encoded = titles.map((title) => encodeURIComponent(title)).join('%7C')
  return `${WIKIDATA_API_ENDPOINT}?action=wbgetentities&format=json&languages=en&sites=enwiki&props=${props}&titles=${encoded}`
}

// Resolves curated English Wikipedia titles to parsed landmark candidates.
async function resolveCuratedTitles(titles) {
  const resolved = new Map()
  for (let index = 0; index < titles.length; index += WBGETENTITIES_CHUNK_SIZE) {
    const batch = titles.slice(index, index + WBGETENTITIES_CHUNK_SIZE)
    const response = await fetchWithRetries(wbGetEntitiesByTitleUrl(batch))
    const snapshot = await response.json()
    const byTitle = new Map()
    for (const entity of Object.values(snapshot.entities ?? {})) {
      if (entity.missing !== undefined || typeof entity.id !== 'string') continue
      const title = entity.sitelinks?.enwiki?.title
      if (typeof title === 'string') byTitle.set(title, entity)
    }
    // The API normalizes some requested titles; map each request through the
    // reported normalization before matching.
    const normalized = new Map((snapshot.normalized ?? []).map((entry) => [entry.from, entry.to]))
    for (const title of batch) {
      const entity = byTitle.get(normalized.get(title) ?? title)
      if (!entity) continue
      let landmark = null
      try {
        landmark = parseWikidataLandmark(entity)
      } catch {
        landmark = null
      }
      if (landmark) resolved.set(title, landmark)
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500))
  }
  return resolved
}

async function fetchEntityChunk(qids) {
  const response = await fetchWithRetries(wbGetEntitiesUrl(qids))
  const bytes = Buffer.from(await response.arrayBuffer())
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  return bytes
}

async function main() {
  const retrievedAt = new Date().toISOString().slice(0, 10)
  console.log('Selecting candidates from the pinned queries…')
  const [archaeologyRows, worldHeritageRows] = [
    await runSparql(ARCHAEOLOGICAL_SITES_QUERY),
    await runSparql(WORLD_HERITAGE_QUERY),
  ]
  console.log(`  archaeology rows: ${archaeologyRows.length}, world-heritage rows: ${worldHeritageRows.length}`)

  console.log('Resolving curated titles…')
  const curatedByTitle = await resolveCuratedTitles(CURATED_SITE_TITLES)
  const unresolvedTitles = CURATED_SITE_TITLES.filter((title) => !curatedByTitle.has(title))
  if (unresolvedTitles.length > 0) console.warn('  UNRESOLVED curated titles:', unresolvedTitles)

  const candidates = collectCandidates({ archaeologyRows, worldHeritageRows })
  const candidateIndex = new Map(candidates.map((candidate) => [candidate.qid, candidate]))
  const addCurated = (qid, point, sitelinks) => {
    let candidate = candidateIndex.get(qid)
    if (!candidate) {
      if (!point) return
      candidate = { qid, longitude: point.longitude, latitude: point.latitude, sitelinks, origins: new Set(), criteria: new Set() }
      candidateIndex.set(qid, candidate)
      candidates.push(candidate)
    }
    candidate.origins.add('curated')
  }
  for (const [title, landmark] of curatedByTitle) {
    addCurated(landmark.qid, { longitude: landmark.longitude, latitude: landmark.latitude }, landmark.sitelinkCount ?? 0)
    console.log(`  ${title} -> ${landmark.qid} (${landmark.label})`)
  }

  console.log('Fetching curated legacy sample entities for coordinates…')
  const legacyMissing = LEGACY_SAMPLE_QIDS.filter((qid) => !candidateIndex.has(qid))
  for (const chunk of chunkLandmarkQids(legacyMissing)) {
    const snapshot = JSON.parse(fetchBufferToString(await fetchEntityChunk(chunk)))
    for (const qid of chunk) {
      const landmark = parseWikidataLandmark(snapshot.entities?.[qid])
      if (landmark) addCurated(qid, { longitude: landmark.longitude, latitude: landmark.latitude }, landmark.sitelinkCount ?? 0)
    }
  }
  for (const qid of LEGACY_SAMPLE_QIDS) {
    const candidate = candidateIndex.get(qid)
    if (candidate) candidate.origins.add('curated')
  }

  console.log('Balancing regions…')
  const { selection, shortfalls } = selectBalancedLandmarks(candidates)
  for (const shortfall of shortfalls) console.warn('  region below target:', shortfall)

  // Over-fetch every selected entity to (a) verify it parses with an Earth
  // coordinate and (b) drop criteria-less World Heritage rows whose classes
  // are purely natural. Replacement candidates fill any dropped slots.
  console.log('Auditing selected entities…')
  const audited = new Map()
  const rejected = []
  for (const region of LANDMARK_REGIONS) {
    const ranked = candidates
      .filter((candidate) => landmarkRegionForCoordinate(candidate.longitude, candidate.latitude) === region.id)
      .sort(compareCandidates)
    const accepted = []
    let cursor = 0
    while (accepted.length < region.target && cursor < ranked.length) {
      const window = ranked.slice(cursor, cursor + WBGETENTITIES_CHUNK_SIZE)
      cursor += window.length
      const wanted = window.filter((candidate) => !audited.has(candidate.qid))
      for (const chunk of chunkLandmarkQids(wanted.map((candidate) => candidate.qid))) {
        const snapshot = JSON.parse(fetchBufferToString(await fetchEntityChunk(chunk)))
        for (const qid of chunk) {
          const entity = snapshot.entities?.[qid]
          let landmark = null
          try {
            landmark = entity && !entity.missing ? parseWikidataLandmark(entity) : null
          } catch {
            landmark = null
          }
          audited.set(qid, landmark ? { landmark, instanceOf: landmark.instanceOf } : null)
        }
      }
      for (const candidate of window) {
        if (accepted.length >= region.target) break
        const audit = audited.get(candidate.qid)
        if (!audit) {
          rejected.push({ qid: candidate.qid, reason: 'no-earth-coordinate' })
          continue
        }
        if (excludedAsNaturalFeature(candidate, audit.instanceOf)) {
          rejected.push({ qid: candidate.qid, reason: 'natural-feature' })
          continue
        }
        if (excludedByPlaceClass(candidate, audit.instanceOf)) {
          rejected.push({ qid: candidate.qid, reason: 'excluded-place-class' })
          continue
        }
        accepted.push(candidate)
      }
    }
    selection.set(region.id, accepted)
    console.log(`  ${region.id}: ${accepted.length} of ${region.target}`)
  }
  console.log(`  rejected: ${rejected.length}`)

  console.log('Pinning final chunk snapshots…')
  const chunks = []
  let totalLandmarks = 0
  let datedLandmarks = 0
  const sampleEntities = {}
  for (const region of LANDMARK_REGIONS) {
    const qids = selection.get(region.id).map((candidate) => candidate.qid)
    totalLandmarks += qids.length
    const regionChunks = chunkLandmarkQids(qids)
    for (let index = 0; index < regionChunks.length; index += 1) {
      const chunkQids = regionChunks[index]
      const bytes = await fetchEntityChunk(chunkQids)
      const snapshot = JSON.parse(fetchBufferToString(bytes))
      const validated = validateLandmarkSnapshot(snapshot, chunkQids)
      datedLandmarks += validated.datedCount
      if (region.id === 'oceania' && index === 0) {
        for (const qid of chunkQids.slice(0, 3)) sampleEntities[qid] = snapshot.entities[qid]
      }
      chunks.push({
        id: `landmarks-${region.id}-${index + 1}`,
        name: `wikidata-landmarks-${region.id}-${index + 1}-${retrievedAt}.json`,
        region: region.id,
        url: wbGetEntitiesUrl(chunkQids),
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        qids: chunkQids,
      })
      console.log(`  ${region.id} chunk ${index + 1}: ${chunkQids.length} places, ${bytes.length} bytes`)
    }
  }

  const regionCounts = Object.fromEntries(LANDMARK_REGIONS.map((region) => [region.id, selection.get(region.id).length]))
  const generatedPath = new URL('../../resource-catalog-landmarks.mjs', import.meta.url)
  await writeFile(generatedPath, renderCatalogModule({ retrievedAt, chunks, regionCounts, totalLandmarks, datedLandmarks }))
  const fixturePath = new URL('../../../tests/fixtures/wikidata-landmark-pack-sample.json', import.meta.url)
  await writeFile(fixturePath, `${JSON.stringify({ entities: sampleEntities, success: 1 }, null, 1)}\n`)
  console.log(`Wrote ${fileURLToPath(generatedPath)} (${totalLandmarks} places, ${datedLandmarks} dated) and the test fixture.`)
  if (unresolvedTitles.length > 0 || shortfalls.length > 0) {
    console.warn('Review warnings above before adopting the generated pin.')
  }
}

function fetchBufferToString(buffer) {
  return buffer.toString('utf8')
}

function renderCatalogModule({ retrievedAt, chunks, regionCounts, totalLandmarks, datedLandmarks }) {
  const chunkLiterals = chunks.map((chunk) => `  {
    id: ${JSON.stringify(chunk.id)},
    name: ${JSON.stringify(chunk.name)},
    region: ${JSON.stringify(chunk.region)},
    url: ${JSON.stringify(chunk.url)},
    bytes: ${chunk.bytes},
    sha256: ${JSON.stringify(chunk.sha256)},
    qids: ${JSON.stringify(chunk.qids)},
  },`).join('\n')
  return `// Worldwide landmark places pack: pinned Wikidata snapshot chunks.
//
// GENERATED by server/atlas/world/wikidata-landmark-pipeline.mjs, then
// reviewed. Every chunk below was selected by the pipeline's pinned queries
// and curated list, downloaded from the recorded URL, and hashed byte-exact
// (SHA-256). Do not edit counts, URLs, or hashes by hand — re-run the
// pipeline to review and adopt a newer snapshot instead.
//
// Wikidata is a live wiki: editing any pinned entity changes a chunk's bytes.
// The resource store surfaces that honestly at install time as a publisher
// change; re-running the pipeline reviews and re-pins the current snapshot.

export const WORLD_LANDMARKS_VERSION = ${JSON.stringify(retrievedAt)}
export const WORLD_LANDMARK_COUNT = ${totalLandmarks}
export const WORLD_LANDMARK_DATED_COUNT = ${datedLandmarks}
export const WORLD_LANDMARK_REGION_COUNTS = ${JSON.stringify(regionCounts, null, 2)}

export const WORLD_LANDMARK_CHUNKS = [
${chunkLiterals}
]

export const worldLandmarkAssets = WORLD_LANDMARK_CHUNKS.map(({ id, name, url, bytes, sha256 }) => ({
  id,
  name,
  kind: 'download',
  url,
  bytes,
  sha256,
}))

export function worldLandmarkQids() {
  return WORLD_LANDMARK_CHUNKS.flatMap((chunk) => chunk.qids)
}
`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
