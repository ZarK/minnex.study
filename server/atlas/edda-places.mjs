// Edda place resolution: which places each Edda reading address names, and where the
// honestly locatable ones are.
//
// Two layers, never mixed up:
//
//   1. REAL-WORLD PLACES the texts themselves name (Troy and Crete in Snorri's
//      Foreword, Sweden/Norway/Denmark, Upsala in Rolf Krake, the Rhine of the
//      Niflung story, ...). Each carries a pinned coordinate from Wikidata (CC0,
//      retrieved 2026-08-02, QID recorded per entry) with an honest confidence --
//      country-scale names are 'low' (Approximate), specific sites 'medium' (Likely).
//      An entry only ever surfaces at addresses where its name is actually attested
//      in the installed text (edda.mjs attestNames); an unattested entry yields
//      nothing.
//
//   2. STORY PLACES from the edition's own apparatus (Asgard, Jotunheim, Yggdrasil,
//      ...): present and searchable at their attested addresses, with geometry null
//      and confidence 'literary' ("Story location") -- no invented point, ever
//      (mirrors the Odyssey's literary annotations).

import { appendAll } from '../array-safe.mjs'
import { attestNames, foldEddaName } from '../corpus/edda.mjs'

const WIKIDATA_SOURCE = Object.freeze({ id: 'wikidata', label: 'Wikidata', kind: 'gazetteer', rights: 'CC0' })

// Pinned coordinate claims ([longitude, latitude], WGS84) for real-world places the
// Edda texts name. Reviewed against Wikidata P625 on 2026-08-02; each entry records
// its QID so the pin is re-checkable. `books` (optional) restricts matching to
// corpora where the identification is textually sound.
export const EDDA_PLACE_CLAIMS = [
  { key: 'troy', label: 'Troy', matchNames: ['Troy'], qid: 'Q22647', point: [26.2389, 39.9575], confidence: 'medium', note: 'Snorri’s Foreword places the old home of the Æsir at Troy in Turkland.' },
  { key: 'greece', label: 'Greece', matchNames: ['Greece'], qid: 'Q41', point: [23, 38.5], confidence: 'low', note: 'Country-scale name; the marker stands for the whole land.' },
  { key: 'crete', label: 'Crete', matchNames: ['Crete'], qid: 'Q34374', point: [24.8933, 35.3097], confidence: 'medium', note: 'Named in Snorri’s Foreword as the island where Saturn grew up.' },
  { key: 'jutland', label: 'Jutland', matchNames: ['Jutland'], qid: 'Q25389', point: [9.20105, 55.62955], confidence: 'medium', note: 'The Danish peninsula, named in Snorri’s Foreword.' },
  { key: 'sweden', label: 'Sweden', matchNames: ['Sweden', 'Svithjod'], qid: 'Q34', point: [15, 61], confidence: 'low', note: 'Country-scale name (the texts’ Svithjod); the marker stands for the whole land.' },
  { key: 'norway', label: 'Norway', matchNames: ['Norway'], qid: 'Q20', point: [10.6833, 59.9333], confidence: 'low', note: 'Country-scale name; the marker stands for the whole land.' },
  { key: 'denmark', label: 'Denmark', matchNames: ['Denmark'], qid: 'Q35', point: [10, 56], confidence: 'low', note: 'Country-scale name; the marker stands for the whole land.' },
  { key: 'zealand', label: 'Seeland (Zealand)', matchNames: ['Seeland'], qid: 'Q25535', point: [11.89, 55.57], confidence: 'medium', note: 'The Danish island Gefjun plowed out of Sweden in the story.' },
  { key: 'rhine', label: 'Rhine', matchNames: ['Rhine'], qid: 'Q584', point: [4.0931, 51.9808], confidence: 'low', note: 'The river of the Niflung treasure; the marker sits at a single representative point on a long river.' },
  { key: 'upsala', label: 'Upsala (Gamla Uppsala)', matchNames: ['Upsala'], qid: 'Q433032', point: [17.6389, 59.8944], confidence: 'medium', note: 'The old royal seat at Gamla Uppsala, named in Rolf Krake.' },
  { key: 'hlesey', label: 'Hlesey (Læsø)', matchNames: ['Hlesey'], qid: 'Q683719', point: [11, 57.26], confidence: 'medium', note: 'Bellows’s notes identify Hlesey, “the island of Hler,” with the Danish island of Læsø.' },
  { key: 'fjon', label: 'Fjon (Funen)', matchNames: ['Fjon'], qid: 'Q26503', point: [10.3558, 55.3503], confidence: 'medium', note: 'Bellows’s notes identify Fjon with the Danish island of Funen.' },
  { key: 'iceland', label: 'Iceland', matchNames: ['Iceland'], qid: 'Q189', point: [-19, 65], confidence: 'low', note: 'Country-scale name; the marker stands for the whole land.' },
  { key: 'greenland', label: 'Greenland', matchNames: ['Greenland'], qid: 'Q223', point: [-40, 72], confidence: 'low', note: 'Country-scale name; the marker stands for the whole land.' },
]

/**
 * Builds one corpus's place lookup from its parsed edition:
 *   { index: Map(canonical address -> Place[]), places: Place[] }
 * Place records follow the same domain shape atlas-service's other sources produce
 * (id / kind:'place' / label / corpusRefs / geometry-or-null / provenance /
 * alternatives), so every consumer treats an Edda place exactly like a Bible or
 * Odyssey one.
 *
 * @param {object} parsed parsePoeticEdda/parseProseEdda output
 * @param {object} adapter the corpus's adapter module (address + display helpers)
 * @param {string} editionId the corpus's single installed edition id
 */
export function buildEddaPlaceIndex(parsed, adapter, editionId) {
  const places = []

  // ---- curated real-world places, only where their names are attested ----------------------
  const matchNames = EDDA_PLACE_CLAIMS.flatMap((claim) => claim.matchNames)
  const attested = attestNames(parsed, matchNames)
  const curatedFoldedNames = new Set()
  for (const claim of EDDA_PLACE_CLAIMS) {
    const occurrences = []
    for (const name of claim.matchNames) {
      curatedFoldedNames.add(foldEddaName(name))
      appendAll(occurrences, attested.get(foldEddaName(name)))
    }
    if (occurrences.length === 0) continue
    places.push({
      id: `${adapter.corpusId}:place:${claim.key}`,
      kind: 'place',
      label: claim.label,
      corpusRefs: occurrences.map((occurrence) => toReference(adapter, editionId, occurrence)),
      geometry: {
        kind: 'point',
        coordinates: claim.point,
        crs: 'wgs84',
        confidence: claim.confidence,
        source: { ...WIKIDATA_SOURCE, url: `https://www.wikidata.org/wiki/${claim.qid}` },
        evidence: [],
      },
      provenance: [{ ...WIKIDATA_SOURCE, url: `https://www.wikidata.org/wiki/${claim.qid}` }],
      summary: claim.note,
      alternatives: [],
    })
  }

  // ---- story places from the edition's own apparatus ---------------------------------------
  for (const entity of parsed.entities) {
    if (entity.kind !== 'place' || entity.ambiguous) continue
    if ((entity.attestations?.length ?? 0) === 0) continue
    // A curated real-world identification supersedes the bare apparatus entry.
    if (curatedFoldedNames.has(foldEddaName(entity.label))) continue
    places.push({
      id: `${adapter.corpusId}:place:${entity.key}`,
      kind: 'place',
      label: entity.label,
      corpusRefs: entity.attestations.map((occurrence) => toReference(adapter, editionId, occurrence)),
      geometry: null,
      unavailableReason: 'story place with no proposed real-world location',
      provenance: [{ id: 'edition-apparatus', label: entity.source, kind: 'edition apparatus' }],
      summary: entity.description,
      alternatives: [],
    })
  }

  const index = new Map()
  for (const place of places) {
    for (const reference of place.corpusRefs) {
      if (!index.has(reference.start)) index.set(reference.start, [])
      index.get(reference.start).push(place)
    }
  }
  return { index, places }
}

function toReference(adapter, editionId, occurrence) {
  const address = adapter.unitAddress(occurrence.book, occurrence.unit)
  return {
    corpusId: adapter.corpusId,
    editionId,
    start: address,
    end: address,
    displayAddress: adapter.unitDisplayAddress(occurrence.book, occurrence.unit),
  }
}
