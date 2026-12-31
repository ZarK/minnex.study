// Dependency-free parser for the installed OpenBible "Bible-Geocoding-Data" resource (catalog
// id `bible-evidence`, asset `open-bible`, archive `open-bible-<rev>.tar.gz`, issue #4). Turns
// data/ancient.jsonl (one JSON object per ancient place) into atlas Place shapes from
// src/domain/atlas.ts, keyed to Bible verses via src/domain/corpus.ts `bible:osis:` References --
// the same address grammar server/corpus/bible-adapter.mjs uses for the reading layer, so a
// verse selected while reading resolves straight to its place occurrences through indexByOsis().
//
// Archive shape (data/ subdirectory of the extracted tarball; verified against the installed
// resource and pinned by server/validators.mjs's validateBibleEvidence/resource-catalog.mjs):
//   data/ancient.jsonl   -- one JSON object per ancient place: id, friendly_id, types[],
//                            identifications[] (candidate real-world locations, each with
//                            resolutions[] carrying a lonlat/ancient_geometry pair), verses[]
//                            (the OSIS/readable/translations Bible attestations), linked_data
//                            (place -> data/source.jsonl id -> external database entry, one of
//                            which is Pleiades when present).
//   data/source.jsonl    -- bibliography: id, display_name, type, contributors, year, url.
//   data/geometry.jsonl  -- catalog of full-precision path/polygon/isobands geometries, each with
//                            a geojson_file member name; NOT read by this module directly (see
//                            parseGeometryFile below).
//   geometry/<id>.<role>.geojson -- the actual GeoJSON (Feature or FeatureCollection) bodies.
//
// Each ancient.jsonl line ALSO carries a top-level `extra` field: a JSON-encoded STRING holding a
// looser, differently-shaped restatement of (part of) the same record (a `associations`/`osises`/
// `identifications` summary used by OpenBible's own site, not a superset or authoritative
// duplicate). This module never parses `extra` -- only the line's real top-level `verses` and
// `identifications` arrays are counted, so a record whose `extra` payload disagrees with (or
// pads out) the top-level fields can never inflate a place's reference or alternative count.
//
// Every export in this module is PURE: it takes bytes/Buffers already in hand (as produced by
// server/archive.mjs's readTarGzipEntries, which streams the .tar.gz once and hands back only the
// requested members). Nothing here touches the filesystem, the resource store, the network, or
// any installed-asset path -- server/atlas/atlas-service.mjs (a later issue) is responsible for
// resolving which installed bytes to read and for lazily fetching geometry/<id>.*.geojson members
// on demand through parseGeometryFile.
//
// Book-code translation (a documented surprise): OpenBible's `verses[].osis` field uses the
// *canonical* OSIS book abbreviation vocabulary (e.g. "2Kgs", "Song", "1Cor"), which differs from
// this app's own internal OSIS book ids -- server/corpus/bible-adapter.mjs's `bible:osis:` address
// grammar reuses the installed USFM editions' 3-letter book ids (e.g. "2KI", "SNG", "1CO"), since
// every installed Bible edition's `\id` marker is USFM, not canonical-OSIS. Rather than
// duplicating bible-adapter.mjs's book-alias table, this module imports its exported
// `BOOK_NAME_TO_OSIS` map and normalizes OpenBible's book token through the same
// lowercase/no-punctuation key bible-adapter.mjs's (private) normalizeBookToken produces, so a
// lookup here always hits the identical map entry the reading layer would resolve. Empirically,
// every one of the 61 distinct OpenBible book tokens present in the installed data (verified
// against the real archive) maps successfully -- see this module's test file for the authentic
// coverage assertion.

import { BOOK_NAME_TO_OSIS } from '../corpus/bible-adapter.mjs'

const ADDRESS_PREFIX = 'bible:osis:'

// The OpenBible OSIS address grammar is edition-agnostic: it names a verse under the shared
// eBible USFM versification every installed Bible edition uses (bible-adapter.mjs's own
// `alignment()` asserts exactly this equivalence), not any one specific translation. Reference
// requires a concrete `editionId` string (src/domain/corpus.ts), so this module uses the address
// scheme's own name as a stable, edition-independent marker rather than inventing a fake edition.
const REFERENCE_EDITION_ID = 'osis'

// data/source.jsonl id for "OpenBible.info (2007)" itself -- present on the great majority of
// records (it is the dataset's own self-citation) and used as Geometry.source's default fallback
// when no `sources` map is supplied at all.
const OPENBIBLE_INFO_SOURCE_ID = 's294e03'
const FALLBACK_PROVENANCE = Object.freeze({ id: 'openbible-info', label: 'OpenBible.info', kind: 'gazetteer' })

// data/source.jsonl id for STEPBible's TIPNR dataset in the pinned OpenBible revision. Only this
// linked-data namespace may mint graph entity ids; other linked databases can contain arbitrary
// strings (including `@`) and are provenance, not TIPNR authority joins.
const TIPNR_SOURCE_ID = 's3b25cf'
const TIPNR_AUTHORITY_ID = /^[A-Za-z0-9_][A-Za-z0-9_.+'’()\-]*@[1-3]?[A-Za-z]{2,5}\.\d+\.\d+[a-z]?(?:-[1-3]?[A-Za-z]{2,5})?-?$/u

const PLEIADES_PLACE_URL_PREFIX = 'https://pleiades.stoa.org/places/'
const WIKIDATA_PLACE_URL_RE = /wikidata\.org\/(?:wiki|entity)\/(Q\d+)\b/u

const OPENBIBLE_COUNTRY_TYPES = Object.freeze(new Set(['country', 'nation', 'empire', 'kingdom']))
const OPENBIBLE_RIVER_TYPES = Object.freeze(new Set(['river', 'wadi', 'stream', 'brook']))
const OPENBIBLE_SEA_TYPES = Object.freeze(new Set(['sea', 'lake', 'body of water', 'ocean', 'bay', 'gulf']))
const OPENBIBLE_ISLAND_TYPES = Object.freeze(new Set(['island', 'archipelago']))
const OPENBIBLE_SETTLEMENT_TYPES = Object.freeze(new Set(['settlement', 'city', 'town', 'village', 'fortification', 'port']))
const OPENBIBLE_REGION_TYPES = Object.freeze(new Set([
  'region',
  'province',
  'district',
  'wilderness',
  'desert',
  'valley',
  'mountain',
  'mountain range',
  'mountain ridge',
  'plain',
  'natural area',
  'territory',
  'land',
]))

/**
 * Derives a normalized `JourneySpatialRole` from an OpenBible place's `types[]`
 * array and resolved geometry kind (`point` -> exact, else approximate).
 *
 * @param {readonly string[] | undefined} types
 * @param {{ kind?: string } | null | undefined} [geometry]
 * @returns {'site' | 'island' | 'river' | 'sea' | 'region' | 'country' | undefined}
 */
export function deriveOpenBibleSpatialRole(types, geometry = null) {
  const normalized = Array.isArray(types)
    ? types.map((entry) => String(entry ?? '').trim().toLowerCase()).filter(Boolean)
    : []
  if (normalized.some((type) => OPENBIBLE_COUNTRY_TYPES.has(type))) return 'country'
  if (normalized.some((type) => OPENBIBLE_RIVER_TYPES.has(type))) return 'river'
  if (normalized.some((type) => OPENBIBLE_SEA_TYPES.has(type))) return 'sea'
  if (normalized.some((type) => OPENBIBLE_ISLAND_TYPES.has(type))) return 'island'
  if (geometry?.kind === 'point' && normalized.some((type) => OPENBIBLE_SETTLEMENT_TYPES.has(type))) return 'site'
  if (normalized.some((type) => OPENBIBLE_REGION_TYPES.has(type))) return 'region'
  if (!geometry) return undefined
  return geometry.kind === 'point' ? 'site' : 'region'
}

// OpenBible's per-identification `score.vote_total` is an unbounded signed aggregate of
// per-source agreement votes (observed range roughly -126..1017 across the installed data, median
// ~70, 90th percentile ~500). It is the closest thing to a confidence signal this dataset carries
// at the identification level, so it drives the atlas ConfidenceLevel ladder: net-negative votes
// (more sources voted against the identification than for it) are 'disputed'; a small positive
// total is 'low'; a middling total (roughly at or above the observed median) is 'medium'; a large
// total (roughly at or above the observed 90th percentile) is 'high'.
function confidenceFromVoteTotal(voteTotal) {
  if (typeof voteTotal !== 'number' || !Number.isFinite(voteTotal)) return 'medium'
  if (voteTotal < 0) return 'disputed'
  if (voteTotal < 50) return 'low'
  if (voteTotal < 300) return 'medium'
  return 'high'
}

// Mirrors server/corpus/bible-adapter.mjs's private normalizeBookToken exactly (lowercase, strip
// '.', collapse whitespace) so a lookup against the imported BOOK_NAME_TO_OSIS map hits the same
// keys that module builds for itself. Keep this in sync if that private function ever changes.
function normalizeBookToken(token) {
  return token.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
}

// Converts one OpenBible `verses[].osis` string (e.g. "2Kgs.5.12") into this app's canonical
// `bible:osis:BOOK.chapter.verse` address (e.g. "bible:osis:2KI.5.12"), translating the book token
// through BOOK_NAME_TO_OSIS. Returns null for a token this app's book table does not recognize (a
// defensive fallback: none of the installed data's 61 distinct book tokens hit this path, but a
// future data update should be dropped safely rather than producing a malformed address) or for
// any osis string that isn't the plain `Book.chapter.verse` shape.
function toBibleOsisAddress(osis) {
  const match = typeof osis === 'string' && osis.match(/^([A-Za-z0-9]+)\.(\d+)\.(\d+)$/)
  if (!match) return null
  const [, bookToken, chapterText, verseText] = match
  const appBook = BOOK_NAME_TO_OSIS.get(normalizeBookToken(bookToken))
  if (!appBook) return null
  return `${ADDRESS_PREFIX}${appBook}.${Number(chapterText)}.${Number(verseText)}`
}

function splitJsonLines(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes)
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0)
}

// ---------------------------------------------------------------------------------
// Bible verse references + evidence
// ---------------------------------------------------------------------------------

// Builds this place's corpusRefs (one Reference per verses[] entry with a translatable OSIS
// address) and the matching EvidenceRef list (same References, `count` carrying how many
// installed translations attest that name form) in lockstep, so the two arrays always describe
// exactly the same verse set.
function buildRefsAndEvidence(verses, evidenceSource) {
  const corpusRefs = []
  const evidence = []
  for (const verse of verses ?? []) {
    const address = toBibleOsisAddress(verse.osis)
    if (!address) continue
    const displayAddress = typeof verse.readable === 'string' && verse.readable.length > 0
      ? verse.readable
      : address.slice(ADDRESS_PREFIX.length)
    const reference = {
      corpusId: 'bible',
      editionId: REFERENCE_EDITION_ID,
      start: address,
      end: address,
      displayAddress,
    }
    corpusRefs.push(reference)
    evidence.push({
      reference,
      citation: displayAddress,
      count: Array.isArray(verse.translations) ? verse.translations.length : undefined,
      source: evidenceSource,
    })
  }
  return { corpusRefs, evidence }
}

// ---------------------------------------------------------------------------------
// Provenance (data/source.jsonl)
// ---------------------------------------------------------------------------------

/**
 * Parses data/source.jsonl into an id -> Provenance map. Every ancient.jsonl place's
 * `linked_data` object is keyed by these same source ids (each entry names one external database
 * or bibliographic work the place cites, e.g. OpenBible.info itself, Wikidata, Pleiades, the UBS
 * Names Database), so this map is how parseOpenBibleAncient resolves a place's `linked_data` keys
 * into full Provenance records.
 *
 * @param {Buffer|string} sourceBytes data/source.jsonl bytes
 * @returns {Map<string, import('../../src/domain/atlas').Provenance>}
 */
export function parseSources(sourceBytes) {
  const sources = new Map()
  for (const line of splitJsonLines(sourceBytes)) {
    const record = JSON.parse(line)
    if (!record?.id) continue
    sources.set(record.id, {
      id: record.id,
      label: record.display_name || record.friendly_id || record.id,
      kind: record.type || 'source',
      date: record.year !== undefined && record.year !== null ? String(record.year) : undefined,
      url: record.url,
    })
  }
  return sources
}

// Resolves a place record's linked_data keys through the sources map into a Provenance[] list,
// silently skipping any key the sources map doesn't know (e.g. synthetic test data supplying only
// a subset of data/source.jsonl).
function buildProvenance(record, sources) {
  if (!sources) return []
  const provenance = []
  for (const key of Object.keys(record.linked_data ?? {})) {
    const entry = sources.get(key)
    if (entry) provenance.push(entry)
  }
  return provenance
}

// A place's linked_data value whose url points at a specific Pleiades place (as opposed to
// data/source.jsonl's own generic "https://pleiades.stoa.org/" entry for the Pleiades database
// overall) is that place's pleiadesUri. linked_data is a place-level map, not per-identification,
// so this is the only Pleiades identity this dataset offers per ancient place -- the primary
// place and every alternative candidate share it.
function findPleiadesUri(record) {
  for (const entry of Object.values(record.linked_data ?? {})) {
    if (entry && typeof entry.url === 'string' && entry.url.startsWith(PLEIADES_PLACE_URL_PREFIX)) return entry.url
  }
  return undefined
}

function findWikidataQid(record) {
  for (const entry of Object.values(record.linked_data ?? {})) {
    if (!entry || typeof entry.url !== 'string') continue
    const match = entry.url.match(WIKIDATA_PLACE_URL_RE)
    if (match) return match[1]
  }
  return undefined
}

function defaultGeometrySource(provenance, sources) {
  return sources?.get(OPENBIBLE_INFO_SOURCE_ID) ?? provenance[0] ?? FALLBACK_PROVENANCE
}

// ---------------------------------------------------------------------------------
// Geometry from an identification's resolutions[]
// ---------------------------------------------------------------------------------

// A resolution only carries a proposable location when it has a parseable `lonlat` ("lon,lat")
// string; a resolution tagged `special: "not_a_place"` (OpenBible's marker for a candidate that
// turned out not to be a real place -- a person's name, a textual doublet, etc.) always lacks one
// and is skipped.
function usableResolution(resolution) {
  if (!resolution || typeof resolution.lonlat !== 'string') return false
  const [lon, lat] = resolution.lonlat.split(',').map(Number)
  return Number.isFinite(lon) && Number.isFinite(lat)
}

function parseLonLat(lonlat) {
  const [lon, lat] = lonlat.split(',').map(Number)
  return [lon, lat]
}

// A resolution's `lonlat_type` is OpenBible's own precision label for that coordinate: "point"
// means the coordinate IS the identified location; "representative point"/"center"/"settlement"
// mean the coordinate stands in for a larger path/polygon/settlement extent (the full shape lives
// in data/geometry.jsonl + geometry/<id>.geojson, read lazily through parseGeometryFile). Only the
// literal "point" case is a genuine atlas 'point'; anything else is 'approximate'.
function geometryKindFromResolution(resolution) {
  return resolution.lonlat_type === 'point' ? 'point' : 'approximate'
}

function geometryFromResolution(resolution, confidence, source, evidence) {
  return {
    kind: geometryKindFromResolution(resolution),
    coordinates: parseLonLat(resolution.lonlat),
    precision: resolution.lonlat_type,
    crs: 'wgs84',
    confidence,
    source,
    evidence,
  }
}

// Builds one identification's Geometry from its usable resolutions, ranked by `best_path_score`
// (highest first, defaulting missing scores to 0): the top-ranked resolution is the primary
// Geometry, and any remaining resolutions become `.alternatives` on it (kept, never collapsed --
// e.g. a river identification whose OSM geometry and representative point are both proposed).
function buildIdentificationGeometry(usableResolutions, confidence, source, evidence) {
  const ranked = usableResolutions
    .slice()
    .sort((left, right) => (right.best_path_score ?? 0) - (left.best_path_score ?? 0))
  const [primary, ...rest] = ranked
  const geometry = geometryFromResolution(primary, confidence, source, evidence)
  if (rest.length > 0) geometry.alternatives = rest.map((resolution) => geometryFromResolution(resolution, confidence, source, evidence))
  return geometry
}

// ---------------------------------------------------------------------------------
// Place from one ancient.jsonl record
// ---------------------------------------------------------------------------------

function buildAlternativePlaceId(ancientId, identification, index) {
  return `openbible:${ancientId}:${identification.id ?? index}`
}

// OpenBible carries the exact STEP Bible TIPNR join in linked_data.  Keeping that join is
// important: a verse can mention several places, so an address alone cannot tell the atlas
// which marker belongs to the name a reader clicked.  The linked value is either `id` or
// `ids`; both contain TIPNR's stable `Name@first-reference` key.  Other linked databases use
// different identifiers and are deliberately ignored here.
function linkedTipnrEntityIds(linkedData) {
  const ids = []
  const linked = linkedData?.[TIPNR_SOURCE_ID]
  const candidates = Array.isArray(linked?.ids) ? linked.ids : linked?.id ? [linked.id] : []
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !TIPNR_AUTHORITY_ID.test(candidate)) continue
    const id = `bible:tipnr:${candidate}`
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

function translationNameForms(record) {
  const forms = [record.friendly_id, ...Object.keys(record.translation_name_counts ?? {})]
    .filter((form) => typeof form === 'string' && form.trim().length > 0)
    .map((form) => form.trim())
  return [...new Set(forms)]
}

function buildCandidatePlace(id, label, corpusRefs, pleiadesUri, provenance, geometry, spatialRole, qid) {
  return {
    id,
    kind: 'place',
    label,
    corpusRefs,
    pleiadesUri,
    geometry,
    provenance,
    ...(spatialRole ? { spatialRole } : {}),
    ...(qid ? { qid } : {}),
    alternatives: [],
  }
}

// Turns one ancient.jsonl JSON record (already parsed, `extra` field ignored) into an atlas Place,
// or null when the record carries no OSIS-mappable verse (nothing for the atlas to key it to).
function buildPlace(record, sources) {
  const ancientId = record.id
  if (!ancientId) return null
  const label = record.friendly_id || ancientId

  const provenance = buildProvenance(record, sources)
  const pleiadesUri = findPleiadesUri(record)
  const qid = findWikidataQid(record)
  const entityIds = linkedTipnrEntityIds(record.linked_data)
  const nameForms = translationNameForms(record)
  const geometrySource = defaultGeometrySource(provenance, sources)
  const { corpusRefs, evidence } = buildRefsAndEvidence(record.verses, geometrySource)
  if (corpusRefs.length === 0) return null

  // Each identification is a distinct candidate real-world location for this ancient place (e.g.
  // competing modern-site guesses, or an equation with another ancient place). An identification
  // with no usable resolution (every resolution is a `special: "not_a_place"` marker, or the
  // identification is itself the not-a-place marker) proposes no location at all and is skipped;
  // if every identification is like that, the place is literary (geometry: null, spec 4's "never
  // invent a location" rule) rather than falling back to a fabricated point.
  const candidates = []
  for (const identification of record.identifications ?? []) {
    const usable = (identification.resolutions ?? []).filter(usableResolution)
    if (usable.length === 0) continue
    const confidence = confidenceFromVoteTotal(identification.score?.vote_total)
    const geometry = buildIdentificationGeometry(usable, confidence, geometrySource, evidence)
    candidates.push({ identification, geometry, voteTotal: identification.score?.vote_total ?? 0 })
  }
  candidates.sort((left, right) => right.voteTotal - left.voteTotal)

  const [primary, ...rest] = candidates
  const primaryGeometry = primary ? primary.geometry : null
  const spatialRole = deriveOpenBibleSpatialRole(record.types, primaryGeometry)
  return {
    id: `openbible:${ancientId}`,
    kind: 'place',
    label,
    corpusRefs,
    pleiadesUri,
    geometry: primaryGeometry,
    provenance,
    ...(spatialRole ? { spatialRole } : {}),
    ...(qid ? { qid } : {}),
    ...(entityIds.length > 0 ? { entityIds } : {}),
    ...(nameForms.length > 0 ? { nameForms } : {}),
    alternatives: rest.map((candidate, index) => buildCandidatePlace(
      buildAlternativePlaceId(ancientId, candidate.identification, index),
      label,
      corpusRefs,
      pleiadesUri,
      provenance,
      candidate.geometry,
      deriveOpenBibleSpatialRole(record.types, candidate.geometry),
      qid,
    )),
  }
}

/**
 * Parses data/ancient.jsonl into atlas Place[], one per ancient place record that has at least
 * one Bible verse attesting it (a record with zero verses has nothing to key an atlas Place to and
 * is excluded -- see this module's test file for the exact installed count). Each returned Place's
 * `corpusRefs` are `bible:osis:` References built from that record's `verses[]`; its primary
 * `geometry` comes from the highest-voted identification with a proposable location (null when no
 * identification proposes one, i.e. a literary place); competing identifications become full
 * alternative Places (`Place.alternatives`) rather than being collapsed away; `provenance` and
 * `pleiadesUri` are resolved from the record's `linked_data` against the `sources` map.
 *
 * Only the line's real top-level fields are read -- the `extra` field (a JSON-string restatement
 * of part of the same record, used by OpenBible's own site) is never parsed, so it can never
 * double-count references or alternatives.
 *
 * @param {Buffer|string} ancientBytes data/ancient.jsonl bytes
 * @param {{ sources?: Map<string, import('../../src/domain/atlas').Provenance> }} [options]
 * @returns {import('../../src/domain/atlas').Place[]}
 */
export function parseOpenBibleAncient(ancientBytes, options = {}) {
  const { sources } = options
  const places = []
  for (const line of splitJsonLines(ancientBytes)) {
    const record = JSON.parse(line) // NOTE: `record.extra` is intentionally never read.
    const place = buildPlace(record, sources)
    if (place) places.push(place)
  }
  return places
}

/**
 * Reads only OpenBible's proper-name bridge: TIPNR identity -> published translation name
 * forms.  The graph builder uses this small projection so reading decoration and atlas identity
 * share the same installed authority without importing place geometry concerns into the graph.
 */
export function parseOpenBibleNameAuthority(ancientBytes) {
  const aliasesByEntityId = new Map()
  for (const line of splitJsonLines(ancientBytes)) {
    const record = JSON.parse(line)
    const forms = translationNameForms(record)
    if (forms.length === 0) continue
    for (const entityId of linkedTipnrEntityIds(record.linked_data)) {
      const bucket = aliasesByEntityId.get(entityId) ?? []
      for (const form of forms) if (!bucket.includes(form)) bucket.push(form)
      aliasesByEntityId.set(entityId, bucket)
    }
  }
  return aliasesByEntityId
}

/**
 * The same OpenBible proper-name bridge, retaining the exact verses carried by each ancient-place
 * record. Reading decoration must use this projection rather than applying every place spelling
 * to every TIPNR reference for that identity.
 */
export function parseOpenBibleNameAuthorityByAddress(ancientBytes) {
  const aliasesByEntityId = new Map()
  for (const line of splitJsonLines(ancientBytes)) {
    const record = JSON.parse(line)
    const forms = translationNameForms(record)
    if (forms.length === 0) continue
    const addresses = (record.verses ?? []).map((verse) => toBibleOsisAddress(verse.osis)).filter(Boolean)
    if (addresses.length === 0) continue
    for (const entityId of linkedTipnrEntityIds(record.linked_data)) {
      const byAddress = aliasesByEntityId.get(entityId) ?? new Map()
      for (const address of addresses) {
        const bucket = byAddress.get(address) ?? []
        for (const form of forms) if (!bucket.includes(form)) bucket.push(form)
        byAddress.set(address, bucket)
      }
      aliasesByEntityId.set(entityId, byAddress)
    }
  }
  return aliasesByEntityId
}

/**
 * Indexes a Place[] (parseOpenBibleAncient's output) by every `bible:osis:` address in each
 * place's corpusRefs, so a Bible reading selection resolves straight to its place occurrences
 * (a verse can mention several places, and a place can be mentioned in several verses, hence
 * Place[] per address rather than a single Place). Only each place's own corpusRefs are indexed --
 * not its alternatives' (identical) refs -- since an alternative is already reachable through its
 * parent's `place.alternatives`.
 *
 * @param {import('../../src/domain/atlas').Place[]} places
 * @returns {Map<string, import('../../src/domain/atlas').Place[]>}
 */
export function indexByOsis(places) {
  const index = new Map()
  for (const place of places) {
    for (const reference of place.corpusRefs) {
      const bucket = index.get(reference.start)
      if (bucket) bucket.push(place)
      else index.set(reference.start, [place])
    }
  }
  return index
}

/**
 * Indexes OpenBible places by their exact TIPNR graph identity.  This is the entity-click
 * counterpart to indexByOsis: it prevents an entity at a crowded verse from opening every
 * other place named in that verse.
 */
export function indexByEntityId(places) {
  const index = new Map()
  for (const place of places) {
    for (const entityId of place.entityIds ?? []) {
      const bucket = index.get(entityId)
      if (bucket) bucket.push(place)
      else index.set(entityId, [place])
    }
  }
  return index
}

/**
 * Resolves one current TIPNR graph identity against OpenBible's pinned TIPNR links. The two
 * source snapshots sometimes use different first-reference/range suffixes for the same base
 * identity (for example Jerusalem@Gen.14.18-Rev versus Jerusalem@Jos.10.1). This join never
 * consults verse occurrences: it stays inside the shared `bible:tipnr:` authority namespace and
 * accepts a suffix-drift match only when exactly one linked OpenBible place publishes the same
 * normalized proper-name identity.
 *
 * @param {Map<string, import('../../src/domain/atlas').Place[]>} entityIndex
 * @param {string} entityId
 * @returns {import('../../src/domain/atlas').Place[]}
 */
export function placesForTipnrEntity(entityIndex, entityId) {
  const wantedIdentity = normalizedTipnrBaseIdentity(entityId)
  if (!wantedIdentity) return []

  const exact = entityIndex.get(entityId) ?? []
  if (exact.length === 1) return exact
  if (exact.length > 1) return uniqueIdentityPlace(exact, wantedIdentity)

  // A current TIPNR key can add or remove only the trailing attestation-range book while
  // retaining the same first reference. Keep this literal compatibility ahead of the broader
  // base-identity join, but apply the same unique-place rule when OpenBible links synonyms too.
  const rangeCompatible = uniquePlaces([...entityIndex.entries()]
    .filter(([authorityId]) => (
      entityId.startsWith(`${authorityId}-`) || authorityId.startsWith(`${entityId}-`)
    ))
    .flatMap(([, places]) => places))
  if (rangeCompatible.length === 1) return rangeCompatible
  if (rangeCompatible.length > 1) return uniqueIdentityPlace(rangeCompatible, wantedIdentity)

  const sameIdentity = uniquePlaces([...entityIndex.entries()]
    .filter(([authorityId]) => normalizedTipnrBaseIdentity(authorityId) === wantedIdentity)
    .flatMap(([, places]) => places))
  return uniqueIdentityPlace(sameIdentity, wantedIdentity)
}

function uniqueIdentityPlace(places, wantedIdentity) {
  const candidates = uniquePlaces(places)
  const primaryMatches = candidates.filter((place) => normalizedNameIdentity(place.label) === wantedIdentity)
  if (primaryMatches.length === 1) return primaryMatches
  if (primaryMatches.length > 1) return []
  const aliasMatches = candidates.filter((place) => (
    (place.nameForms ?? []).some((name) => normalizedNameIdentity(name) === wantedIdentity)
  ))
  return aliasMatches.length === 1 ? aliasMatches : []
}

function uniquePlaces(places) {
  return [...new Map(places.map((place) => [place.id, place])).values()]
}

function normalizedTipnrBaseIdentity(entityId) {
  if (typeof entityId !== 'string' || !entityId.startsWith('bible:tipnr:')) return null
  const base = entityId.slice('bible:tipnr:'.length).split('@', 1)[0]
  return normalizedNameIdentity(base)
}

// TIPNR base keys use identifier order for geographic classifiers (`Nebo_Mount`) while the
// published proper name uses reading order (`Mount Nebo`). A sorted token identity reconciles
// only that order/punctuation difference; the authority-key match and unique-candidate guard
// above prevent it from becoming an open-ended fuzzy-name lookup.
function normalizedNameIdentity(value) {
  if (typeof value !== 'string') return ''
  return (value.normalize('NFKD').toLowerCase().match(/[a-z0-9]+/gu) ?? []).sort().join(' ')
}

// ---------------------------------------------------------------------------------
// Lazy geometry/<id>.<role>.geojson reads
// ---------------------------------------------------------------------------------

function toLonLat(pair) {
  const [lon, lat] = Array.isArray(pair) ? pair : []
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error('OPENBIBLE_GEOMETRY_COORDINATE_INVALID')
  return [lon, lat]
}

function bareGeometry(kind, coordinates, source) {
  return {
    kind,
    coordinates,
    crs: 'wgs84',
    // A bare geometry/<id>.geojson file carries no per-file vote/certainty signal of its own
    // (that lives on the identification that referenced it, already captured by
    // parseOpenBibleAncient); 'medium' is a neutral default rather than inventing one.
    confidence: 'medium',
    source,
    evidence: [],
  }
}

// Maps one GeoJSON `geometry` object (Point/LineString/MultiLineString/Polygon/MultiPolygon) to an
// atlas Geometry. MultiLineString/MultiPolygon members are flattened into the single path/region
// ring-array shape src/domain/atlas.ts's Geometry.coordinates already supports, since the atlas
// domain has no separate "multi-part" kind.
function geometryFromGeoJsonGeometry(geometry, source) {
  if (!geometry || typeof geometry.type !== 'string') throw new Error('OPENBIBLE_GEOMETRY_INVALID')
  switch (geometry.type) {
    case 'Point':
      return bareGeometry('point', toLonLat(geometry.coordinates), source)
    case 'LineString':
      return bareGeometry('path', geometry.coordinates.map(toLonLat), source)
    case 'MultiLineString':
      return bareGeometry('path', geometry.coordinates.map((line) => line.map(toLonLat)), source)
    case 'Polygon':
      return bareGeometry('region', geometry.coordinates.map((ring) => ring.map(toLonLat)), source)
    case 'MultiPolygon':
      return bareGeometry('region', geometry.coordinates.flatMap((polygon) => polygon.map((ring) => ring.map(toLonLat))), source)
    default:
      throw new Error(`OPENBIBLE_GEOMETRY_UNSUPPORTED_TYPE:${geometry.type}`)
  }
}

/**
 * Parses one geometry/<id>.<role>.geojson member's bytes into an atlas Geometry. Two shapes are
 * observed in the installed archive: a single GeoJSON Feature (the precise/simplified path or
 * polygon geometries referenced by identifications[].resolutions[].geometry_id/
 * precise_geometry_id/local_geometry_id), and a multi-Point FeatureCollection keyed by an ancient
 * place's own id (one Point feature per candidate modern-place identification for that place) --
 * the latter is returned as an 'alternative' Geometry wrapping every candidate point so none are
 * dropped. A bare (Feature-less) GeoJSON geometry object is also accepted defensively.
 *
 * @param {Buffer|string} geojsonBytes
 * @returns {import('../../src/domain/atlas').Geometry}
 */
export function parseGeometryFile(geojsonBytes) {
  const text = Buffer.isBuffer(geojsonBytes) ? geojsonBytes.toString('utf8') : String(geojsonBytes)
  const parsed = JSON.parse(text)
  const source = FALLBACK_PROVENANCE

  if (parsed.type === 'FeatureCollection') {
    const features = Array.isArray(parsed.features) ? parsed.features : []
    if (features.length === 0) throw new Error('OPENBIBLE_GEOMETRY_EMPTY_COLLECTION')
    const built = features.map((feature) => geometryFromGeoJsonGeometry(feature.geometry, source))
    if (built.length === 1) return built[0]
    return { ...built[0], kind: 'alternative', alternatives: built }
  }

  if (parsed.type === 'Feature') return geometryFromGeoJsonGeometry(parsed.geometry, source)

  // A bare geometry object (no Feature/FeatureCollection envelope).
  return geometryFromGeoJsonGeometry(parsed, source)
}
