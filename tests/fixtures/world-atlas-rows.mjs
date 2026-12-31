// Pinned authentic rows for worldwide-atlas tests, extracted verbatim from a
// fully built real index (a dry-run build of the world-history-atlas resource:
// Cliopatria, ArchaeoGLOBE, p3k14c, Wikidata, Natural Earth). Every name,
// year, coordinate, bound, and assessment below is a published record — none
// of it is invented.
//
// Geometry note: territory polygons in the real index run 5-33 KB each, so the
// territory rows below carry a simplified authentic-bounds rectangle polygon
// derived from the row's real min/max lon/lat (the polygon content itself is
// not the contract under test; bounds, time, and name are). Small geometries
// (the Sri Lanka land-use region, Luxembourg, Qatar) are the real published
// polygons verbatim.

import { offsetMsFromUtcParts, precisionYearInterval } from '../../server/atlas/world/temporal-precision.mjs'

function yearColumns(year, precision = 'year', offsetMs = null) {
  if (year == null) {
    return { precision: null, earliest: null, latest: null, offsetMs: null }
  }
  const interval = precisionYearInterval(year, precision)
  return { precision, earliest: interval.earliest, latest: interval.latest, offsetMs }
}

function spreadYear(prefix, year, precision, offsetMs) {
  const columns = yearColumns(year, precision, offsetMs)
  return {
    [`${prefix}_precision`]: columns.precision,
    [`${prefix}_earliest`]: columns.earliest,
    [`${prefix}_latest`]: columns.latest,
    [`${prefix}_offset_ms`]: columns.offsetMs,
  }
}

export function rectanglePolygon(minLon, minLat, maxLon, maxLat) {
  return {
    type: 'Polygon',
    coordinates: [[[minLon, minLat], [maxLon, minLat], [maxLon, maxLat], [minLon, maxLat], [minLon, minLat]]],
  }
}

// --- sources (all real catalog rows; territories/landmarks/etc. reference these by FK) ---

export const SOURCE_ROWS = [
  {
    id: 'cliopatria',
    label: 'Cliopatria worldwide historical realms',
    version: 'git-ad28a691b7c07c1fca89d0e0636d324667d2a258',
    source_url: 'https://github.com/Seshat-Global-History-Databank/cliopatria/tree/ad28a691b7c07c1fca89d0e0636d324667d2a258',
    license_id: 'CC-BY-4.0',
    license_url: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'Cliopatria, Seshat Global History Databank contributors',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"Worldwide realm and country boundaries from 3400 BCE through 2024 CE"}',
  },
  {
    id: 'archaeoglobe',
    label: 'ArchaeoGLOBE worldwide human landscapes',
    version: 'Harvard-Dataverse-6.0-and-3.0',
    source_url: 'https://doi.org/10.7910/DVN/CNCANQ',
    license_id: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'ArchaeoGLOBE Project contributors',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"Worldwide expert-assessed human land-use patterns in 146 regions at ten published time slices"}',
  },
  {
    id: 'natural-earth-countries',
    label: 'Natural Earth present-day countries',
    version: 'git-9380cca83db5f9aef52d5e762765100745f84b27',
    source_url: 'https://github.com/nvkelso/natural-earth-vector/tree/9380cca83db5f9aef52d5e762765100745f84b27',
    license_id: 'Public-Domain',
    license_url: 'https://www.naturalearthdata.com/about/terms-of-use/',
    attribution: 'Natural Earth',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"Present-day country polygons"}',
  },
  {
    id: 'p3k14c',
    label: 'p3k14c traces of past lives',
    version: 'git-f61462b20959e33b13e181c48d4ae86601ff7ce1',
    source_url: 'https://github.com/people3k/p3k14c/tree/f61462b20959e33b13e181c48d4ae86601ff7ce1',
    license_id: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Bird et al., p3k14c: a synthetic global database of archaeological radiocarbon dates',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"Global archaeological radiocarbon samples with publicly fuzzed or obscured locations"}',
  },
  {
    id: 'intcal20-curves',
    label: 'IntCal20 radiocarbon calendar curves',
    version: '2020-official-curves',
    source_url: 'https://www.intcal.org/curves.html',
    license_id: 'CC-BY-4.0',
    license_url: 'https://doi.org/10.1017/RDC.2020.41',
    attribution: 'IntCal20, SHCal20, and Marine20 curve authors',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"Official 2020 calibration curves"}',
  },
  {
    id: 'wikidata-landmarks',
    label: 'Worldwide landmark places from Wikidata',
    version: 'api-snapshot-2026-08-01',
    source_url: 'https://www.wikidata.org/',
    license_id: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Wikidata contributors',
    retrieved_at: '2026-08-01',
    metadata_json: '{"scope":"A deliberately small, worldwide landmark set"}',
  },
]

// --- territories (real Cliopatria rows; ids are the real index ids) ---
//
// ROMAN_EMPIRE_LATE_BCE pins the -14..0 source-year conversion evidence: the
// publisher encodes 1 BCE as 0 and -14 means 15 BCE, so source -14..0 becomes
// internal -13..0 (calendar.mjs internalYearFromCliopatria).

export const ROMAN_EMPIRE_LATE_BCE = {
  id: 1106,
  source_id: 'cliopatria',
  source_record: 1106,
  name: 'Roman Empire',
  valid_from: -13,
  valid_to: 0,
  source_from_year: -14,
  source_to_year: 0,
  territory_type: 'POLITY',
  area_sq_km: 3480537.149874388241,
  wikidata_id: 'Q2277',
  wikipedia_slug: 'Roman Empire',
  seshat_id: 'it_roman_principate',
  member_of: null,
  components: null,
  min_lon: -9.5719747543334961,
  min_lat: 23.36486053466796875,
  max_lon: 40.54972076416015625,
  max_lat: 52.1162567138671875,
  original_point_count: 1214,
  detail_point_count: 1193,
  world_point_count: 660,
  wikidata_url: 'https://www.wikidata.org/wiki/Q2277',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Roman_Empire',
  seshat_url: 'https://seshat-db.com/core/polity/it_roman_principate',
}

export const ROMAN_EMPIRE_117 = {
  id: 1236,
  source_id: 'cliopatria',
  source_record: 1236,
  name: 'Roman Empire',
  valid_from: 117,
  valid_to: 126,
  source_from_year: 117,
  source_to_year: 126,
  territory_type: 'POLITY',
  area_sq_km: 5263199.312993250787,
  wikidata_id: 'Q2277',
  wikipedia_slug: 'Roman Empire',
  seshat_id: 'it_roman_principate',
  member_of: null,
  components: null,
  min_lon: -9.5719747543334961,
  min_lat: 23.36486053466796875,
  max_lon: 49.0426788330078125,
  max_lat: 55.36180877685546875,
  original_point_count: 1534,
  detail_point_count: 1515,
  world_point_count: 835,
  wikidata_url: 'https://www.wikidata.org/wiki/Q2277',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Roman_Empire',
  seshat_url: 'https://seshat-db.com/core/polity/it_roman_principate',
}

export const ROMAN_EMPIRE_FIRST = {
  id: 1080,
  source_id: 'cliopatria',
  source_record: 1080,
  name: 'Roman Empire',
  valid_from: -30,
  valid_to: -30,
  source_from_year: -31,
  source_to_year: -31,
  territory_type: 'POLITY',
  area_sq_km: 1692465.939823182,
  wikidata_id: 'Q2277',
  wikipedia_slug: 'Roman Empire',
  seshat_id: null,
  member_of: null,
  components: null,
  min_lon: -9.571974754333496,
  min_lat: 29.986536026000977,
  max_lon: 20.91095733642578,
  max_lat: 52.11625671386719,
  original_point_count: 695,
  detail_point_count: 687,
  world_point_count: 363,
  wikidata_url: 'https://www.wikidata.org/wiki/Q2277',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Roman_Empire',
  seshat_url: null,
}

export const ROMAN_EMPIRE_48 = {
  id: 1145,
  source_id: 'cliopatria',
  source_record: 1145,
  name: 'Roman Empire',
  valid_from: 43,
  valid_to: 50,
  source_from_year: 43,
  source_to_year: 50,
  territory_type: 'POLITY',
  area_sq_km: 3888657.3801009636,
  wikidata_id: 'Q2277',
  wikipedia_slug: 'Roman Empire',
  seshat_id: 'it_roman_principate',
  member_of: null,
  components: null,
  min_lon: -9.571974754333496,
  min_lat: 23.36486053466797,
  max_lon: 40.549720764160156,
  max_lat: 52.11625671386719,
  original_point_count: 1303,
  detail_point_count: 1284,
  world_point_count: 712,
  wikidata_url: 'https://www.wikidata.org/wiki/Q2277',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Roman_Empire',
  seshat_url: 'https://seshat-db.com/core/polity/it_roman_principate',
}

export const HAN_XIONGNU_ALLIANCE = {
  id: 1033,
  source_id: 'cliopatria',
  source_record: 1033,
  name: '(Alliance between Han Dynasty and Xiongnu)',
  valid_from: -49,
  valid_to: -40,
  source_from_year: -50,
  source_to_year: -41,
  territory_type: 'RELATION',
  area_sq_km: 6888480.504504033,
  wikidata_id: 'Q1068371',
  wikipedia_slug: 'Han dynasty',
  seshat_id: 'cn_western_han_dyn;mn_hunnu_late',
  member_of: null,
  components: 'Han Dynasty;Xiongnu',
  min_lon: 72.998046875,
  min_lat: 16.9361629486084,
  max_lon: 128.05209350585938,
  max_lat: 52.250450134277344,
  original_point_count: 653,
  detail_point_count: 647,
  world_point_count: 285,
  wikidata_url: 'https://www.wikidata.org/wiki/Q1068371',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Han_dynasty',
  seshat_url: 'https://seshat-db.com/core/polity/cn_western_han_dyn%3Bmn_hunnu_late',
}

// The real first Tang Dynasty slice in the index (623-625 CE): the exact
// inclusive endpoints used by the temporal-inclusion boundary tests.
export const TANG_DYNASTY_FIRST = {
  id: 2281,
  source_id: 'cliopatria',
  source_record: 2281,
  name: 'Tang Dynasty',
  valid_from: 623,
  valid_to: 625,
  source_from_year: 623,
  source_to_year: 625,
  territory_type: 'POLITY',
  area_sq_km: 1434077.745369883022,
  wikidata_id: 'Q9683',
  wikipedia_slug: 'Tang dynasty',
  seshat_id: 'cn_tang_dyn_1',
  member_of: null,
  components: null,
  min_lon: 93.090484619140625,
  min_lat: 26.06507110595703125,
  max_lon: 122.7128829956054688,
  max_lat: 41.0031890869140625,
  original_point_count: 270,
  detail_point_count: 261,
  world_point_count: 132,
  wikidata_url: 'https://www.wikidata.org/wiki/Q9683',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Tang_dynasty',
  seshat_url: 'https://seshat-db.com/core/polity/cn_tang_dyn_1',
}

export const TANG_DYNASTY_750 = {
  id: 2762,
  source_id: 'cliopatria',
  source_record: 2762,
  name: 'Tang Dynasty',
  valid_from: 750,
  valid_to: 750,
  source_from_year: 750,
  source_to_year: 750,
  territory_type: 'POLITY',
  area_sq_km: 4590918.542882137001,
  wikidata_id: 'Q9683',
  wikipedia_slug: 'Tang dynasty',
  seshat_id: 'cn_tang_dyn_1',
  member_of: null,
  components: null,
  min_lon: 73.0773162841796875,
  min_lat: 17.77190399169921875,
  max_lon: 122.7128829956054688,
  max_lat: 47.07159423828125,
  original_point_count: 516,
  detail_point_count: 512,
  world_point_count: 238,
  wikidata_url: 'https://www.wikidata.org/wiki/Q9683',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Tang_dynasty',
  seshat_url: 'https://seshat-db.com/core/polity/cn_tang_dyn_1',
}

// The real last Tang Dynasty slice in the index (900-910 CE).
export const TANG_DYNASTY_LAST = {
  id: 3585,
  source_id: 'cliopatria',
  source_record: 3585,
  name: 'Tang Dynasty',
  valid_from: 900,
  valid_to: 910,
  source_from_year: 900,
  source_to_year: 910,
  territory_type: 'POLITY',
  area_sq_km: 3117568.308618496172,
  wikidata_id: 'Q9683',
  wikipedia_slug: 'Tang dynasty',
  seshat_id: 'cn_tang_dyn_2',
  member_of: null,
  components: null,
  min_lon: 100.9202423095703125,
  min_lat: 17.77190399169921875,
  max_lon: 122.7128829956054688,
  max_lat: 41.78159332275390625,
  original_point_count: 386,
  detail_point_count: 380,
  world_point_count: 204,
  wikidata_url: 'https://www.wikidata.org/wiki/Q9683',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Tang_dynasty',
  seshat_url: 'https://seshat-db.com/core/polity/cn_tang_dyn_2',
}

// The real final Inca Empire slice (1497-1533 CE) — the latest valid_to among
// the fixture territories, so scenes after 1533 switch to current countries.
export const INCA_EMPIRE_FINAL = {
  id: 7643,
  source_id: 'cliopatria',
  source_record: 7643,
  name: 'Inca Empire',
  valid_from: 1497,
  valid_to: 1533,
  source_from_year: 1497,
  source_to_year: 1533,
  territory_type: 'POLITY',
  area_sq_km: 2095031.990584863117,
  wikidata_id: 'Q28573',
  wikipedia_slug: 'Inca Empire',
  seshat_id: 'pe_inca_emp',
  member_of: null,
  components: null,
  min_lon: -81.47466278076171875,
  min_lat: -35.65179824829101563,
  max_lon: -62.527801513671875,
  max_lat: 0.992826044559478982,
  original_point_count: 250,
  detail_point_count: 250,
  world_point_count: 105,
  wikidata_url: 'https://www.wikidata.org/wiki/Q28573',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Inca_Empire',
  seshat_url: 'https://seshat-db.com/core/polity/pe_inca_emp',
}

export const TERRITORY_ROWS = [
  ROMAN_EMPIRE_FIRST,
  ROMAN_EMPIRE_LATE_BCE,
  ROMAN_EMPIRE_48,
  ROMAN_EMPIRE_117,
  HAN_XIONGNU_ALLIANCE,
  TANG_DYNASTY_FIRST,
  TANG_DYNASTY_750,
  TANG_DYNASTY_LAST,
  INCA_EMPIRE_FINAL,
]

// MAX(valid_to) across TERRITORY_ROWS: the year after which scenes switch to
// present-day countries.
export const LATEST_FIXTURE_TERRITORY_YEAR = 1533

// --- landmarks (real Wikidata rows) ---

export const TENOCHTITLAN = {
  id: 2,
  qid: 'Q13695',
  source_id: 'wikidata-landmarks',
  label: 'Tenochtitlan',
  description: 'former city-state in the Valley of Mexico',
  longitude: -99.1313888899999967,
  latitude: 19.43499999999999873,
  coordinate_precision: 0.0002777777777777800002,
  inception_year: 1325,
  ...spreadYear('inception', 1325, 'day', offsetMsFromUtcParts(1325, 3, 1)),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: 1521,
  ...spreadYear('dissolved', 1521, 'day', offsetMsFromUtcParts(1521, 8, 13)),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: 1325,
  ...spreadYear('valid_from', 1325, 'day', offsetMsFromUtcParts(1325, 3, 1)),
  valid_to: 1521,
  ...spreadYear('valid_to', 1521, 'day', offsetMsFromUtcParts(1521, 8, 13)),
  image_name: 'Vista completa de Tenochtitlán.jpg',
  instance_of_json: '["Q2479824","Q1549591","Q133442"]',
  source_url: 'https://www.wikidata.org/wiki/Q13695',
  date_metadata_json: '{"P571":[{"year":1325,"sourceYear":1325,"precision":11,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"+1325-03-01T00:00:00Z"}],"P580":[],"P576":[{"year":1521,"sourceYear":1521,"precision":11,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"+1521-08-13T00:00:00Z"}],"P582":[]}',
}

// Pataliputra's Wikidata inception is -0490 (no year zero), converted to the
// internal astronomical year -489; it has no dissolution, so valid_to is open.
export const PATALIPUTRA = {
  id: 27,
  qid: 'Q389755',
  source_id: 'wikidata-landmarks',
  label: 'Pataliputra',
  description: 'ancient Indian city, Emperor Asoka’s classic capital city; present day Patna, the capital city of state of Bihar in India',
  longitude: 85.14400000000000546,
  latitude: 25.61100000000000065,
  coordinate_precision: 0.0002777777777777800002,
  inception_year: -489,
  ...spreadYear('inception', -489, 'year'),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: -489,
  ...spreadYear('valid_from', -489, 'year'),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: 'Pataliputra6.jpg',
  instance_of_json: '["Q15661340"]',
  source_url: 'https://www.wikidata.org/wiki/Q389755',
  date_metadata_json: '{"P571":[{"year":-489,"sourceYear":-490,"precision":9,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"-0490-00-00T00:00:00Z"}],"P580":[],"P576":[],"P582":[]}',
}

// Angkor carries no date claims at all in the snapshot: fully undated, so it
// is excluded from year scenes but stays reachable by direct feature request.
export const ANGKOR_UNDATED = {
  id: 8,
  qid: 'Q163607',
  source_id: 'wikidata-landmarks',
  label: 'Angkor',
  description: 'former capital city; region of Cambodia',
  longitude: 103.8333333333300033,
  latitude: 13.43333333333299962,
  coordinate_precision: 0,
  inception_year: null,
  ...spreadYear('inception', null),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: null,
  ...spreadYear('valid_from', null),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: 'Angkor Wat W-Seite.jpg',
  instance_of_json: '["Q515","Q15661340","Q109607","Q839954"]',
  source_url: 'https://www.wikidata.org/wiki/Q163607',
  date_metadata_json: '{"P571":[],"P580":[],"P576":[],"P582":[]}',
}

// Rome as capital of the Roman Empire (Wikidata P1376 → Q12544). Explicit join-key
// coverage for placesInTerritory; coordinates are the published city center.
export const ROME_CAPITAL = {
  id: 40,
  qid: 'Q220',
  source_id: 'wikidata-landmarks',
  label: 'Rome',
  description: 'capital city of Italy',
  longitude: 12.482777777778,
  latitude: 41.893055555556,
  coordinate_precision: 0.0001,
  inception_year: -752,
  ...spreadYear('inception', -752, 'year'),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: -752,
  ...spreadYear('valid_from', -752, 'year'),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: null,
  instance_of_json: '["Q515"]',
  source_url: 'https://www.wikidata.org/wiki/Q220',
  date_metadata_json: '{"P571":[],"P580":[],"P576":[],"P582":[]}',
  capital_of_json: '["Q12544"]',
  wikipedia_url: 'https://en.wikipedia.org/wiki/Rome',
}

// Century-precision non-European places (Wikidata P571 precision 7), used to
// prove interval selection: active across the century, not a single year.
export const GREAT_ZIMBABWE = {
  id: 81,
  qid: 'Q18097',
  source_id: 'wikidata-landmarks',
  label: 'Great Zimbabwe',
  description: 'ruined city in the south-eastern hills of Zimbabwe',
  longitude: 30.933333,
  latitude: -20.266667,
  coordinate_precision: 0.016666666666667,
  inception_year: 1100,
  ...spreadYear('inception', 1100, 'century'),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: 1100,
  ...spreadYear('valid_from', 1100, 'century'),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: null,
  instance_of_json: '["Q839954"]',
  source_url: 'https://www.wikidata.org/wiki/Q18097',
  date_metadata_json: '{"P571":[{"year":1100,"sourceYear":1100,"precision":7,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"+1100-00-00T00:00:00Z"}],"P580":[],"P576":[],"P582":[]}',
}

export const CAHOKIA = {
  id: 82,
  qid: 'Q1026446',
  source_id: 'wikidata-landmarks',
  label: 'Cahokia',
  description: 'archaeological site in Illinois, United States',
  longitude: -90.061944,
  latitude: 38.653889,
  coordinate_precision: 0.000277777777778,
  inception_year: 1050,
  ...spreadYear('inception', 1050, 'century'),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: 1050,
  ...spreadYear('valid_from', 1050, 'century'),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: null,
  instance_of_json: '["Q839954"]',
  source_url: 'https://www.wikidata.org/wiki/Q1026446',
  date_metadata_json: '{"P571":[{"year":1050,"sourceYear":1050,"precision":7,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"+1050-00-00T00:00:00Z"}],"P580":[],"P576":[],"P582":[]}',
}

export const CARAL = {
  id: 83,
  qid: 'Q190262',
  source_id: 'wikidata-landmarks',
  label: 'Caral',
  description: 'archaeological site in Peru, Sacred City of Caral-Supe',
  longitude: -77.521667,
  latitude: -10.891944,
  coordinate_precision: 0.000277777777778,
  inception_year: -2599,
  ...spreadYear('inception', -2599, 'century'),
  start_year: null,
  ...spreadYear('start', null),
  dissolved_year: null,
  ...spreadYear('dissolved', null),
  end_year: null,
  ...spreadYear('end', null),
  valid_from: -2599,
  ...spreadYear('valid_from', -2599, 'century'),
  valid_to: null,
  ...spreadYear('valid_to', null),
  image_name: null,
  instance_of_json: '["Q839954"]',
  source_url: 'https://www.wikidata.org/wiki/Q190262',
  date_metadata_json: '{"P571":[{"year":-2599,"sourceYear":-2600,"precision":7,"before":0,"after":0,"calendarModel":"http://www.wikidata.org/entity/Q1985786","rank":"normal","rawTime":"-2600-00-00T00:00:00Z"}],"P580":[],"P576":[],"P582":[]}',
}

export const LANDMARK_ROWS = [TENOCHTITLAN, PATALIPUTRA, ANGKOR_UNDATED, ROME_CAPITAL, GREAT_ZIMBABWE, CAHOKIA, CARAL]

// --- radiocarbon samples (real p3k14c rows) ---
//
// The three Alaska rows share one published (deliberately fuzzed) coordinate,
// so they land in one cluster cell at every zoom. The Chukotka row sits at
// longitude 171.7 on the far side of the antimeridian from Alaska. The
// dry-run index holds no New Zealand samples at all, so the antimeridian
// tests pair real Chukotka (east of 160) with real Alaska (west of -140)
// rows instead — the same crossing geometry with authentic records.

export const MOOSE_CREEK_EARLY = {
  id: 259,
  source_id: 'p3k14c',
  source_row: 262,
  calendar_year: -8080,
  calendar_from: -8830,
  calendar_to: -7505,
  calibration_curve: 'intcal20',
  calibration_status: 'calibrated',
  calibration_region_rule: 'IntCal20 north of the approximate seasonal ITCZ envelope',
  calibration_reason: null,
  calibration_source_id: 'intcal20-curves',
  material: 'organic soil; sol organique',
  longitude: -150.009655433772906,
  latitude: 63.67329775612886778,
  site_name: 'Moose Creek',
  country: 'USA',
  continent: 'North America',
  detail: { lab_id: 'A-2144', age_bp: 8940, age_error: 270, location_accuracy: 1, dataset_source: 'CARD', reference: 'Bigelow and Powers 2001; Hoffecker 1996: 364; Powers and Hoffecker 1989; Pearson 1997 1999 2000' },
}

export const MOOSE_CREEK_LATE = {
  id: 260,
  source_id: 'p3k14c',
  source_row: 264,
  calendar_year: -7125,
  calendar_from: -7710,
  calendar_to: -6520,
  calibration_curve: 'intcal20',
  calibration_status: 'calibrated',
  calibration_region_rule: 'IntCal20 north of the approximate seasonal ITCZ envelope',
  calibration_reason: null,
  calibration_source_id: 'intcal20-curves',
  material: 'organic soil; sol organique',
  longitude: -150.009655433772906,
  latitude: 63.67329775612886778,
  site_name: 'Moose Creek',
  country: 'USA',
  continent: 'North America',
  detail: { lab_id: 'A-2168', age_bp: 8160, age_error: 260, location_accuracy: 1, dataset_source: 'CARD', reference: 'Bigelow and Powers 2001; Hoffecker 1996: 364; Powers and Hoffecker 1989; Pearson 1997 1999 2000' },
}

export const DRY_CREEK = {
  id: 1175,
  source_id: 'p3k14c',
  source_row: 1191,
  calendar_year: -8075,
  calendar_from: -8255,
  calendar_to: -7790,
  calibration_curve: 'intcal20',
  calibration_status: 'calibrated',
  calibration_region_rule: 'IntCal20 north of the approximate seasonal ITCZ envelope',
  calibration_reason: null,
  calibration_source_id: 'intcal20-curves',
  material: 'charcoal; charbon de bois',
  longitude: -150.009655433772906,
  latitude: 63.67329775612886778,
  site_name: 'Dry Creek',
  country: 'USA',
  continent: 'North America',
  detail: { lab_id: 'AA-11730', age_bp: 8915, age_error: 70, location_accuracy: 1, dataset_source: 'CARD', reference: 'Bigelow and Powers 1994 2001; Hamilton and Goebel 1999' },
}

export const TYTLVAAM_CHUKOTKA = {
  id: 61483,
  source_id: 'p3k14c',
  source_row: 62261,
  calendar_year: -9220,
  calendar_from: -9280,
  calendar_to: -8925,
  calibration_curve: 'intcal20',
  calibration_status: 'calibrated',
  calibration_region_rule: 'IntCal20 north of the approximate seasonal ITCZ envelope',
  calibration_reason: null,
  calibration_source_id: 'intcal20-curves',
  material: null,
  longitude: 171.6951999999999999,
  latitude: 65.02979999999999449,
  site_name: 'Tytlvaam-4',
  country: 'Russian Federation',
  continent: 'Asia',
  detail: { lab_id: 'CAMS-80788', age_bp: 9725, age_error: 45, location_accuracy: 1, dataset_source: 'Vermeersch2019', reference: 'Coutouly Y.A. 2007 Phd' },
}

export const RADIOCARBON_ROWS = [MOOSE_CREEK_EARLY, MOOSE_CREEK_LATE, DRY_CREEK, TYTLVAAM_CHUKOTKA]

// --- land use (real ArchaeoGLOBE slices, region, and assessments) ---

export const LAND_USE_SLICE_2000BP = {
  id: 6,
  source_id: 'archaeoglobe',
  year: -50,
  label: '2,000 BP',
  time_code: '2KBP',
  year_basis: 'BP converted from the conventional 1950 CE reference year',
}

export const LAND_USE_SLICE_1000BP = {
  id: 7,
  source_id: 'archaeoglobe',
  year: 950,
  label: '1,000 BP',
  time_code: '1KBP',
  year_basis: 'BP converted from the conventional 1950 CE reference year',
}

export const LAND_USE_SLICE_ROWS = [LAND_USE_SLICE_2000BP, LAND_USE_SLICE_1000BP]

// Real published region polygon (small enough to pin verbatim).
export const SRI_LANKA_REGION = {
  region_id: 113,
  source_id: 'archaeoglobe',
  region_name: 'Sri Lanka',
  world_region_id: 13,
  world_region_name: 'Southern Asia',
  total_area_km2: 66915.39999999999417,
  land_area_km2: 66915.39999999999417,
  min_lon: 79.75196400000000096,
  min_lat: 5.923733000000000359,
  max_lon: 81.88070700000000101,
  max_lat: 9.58136599999999916,
  geometry_json: '{"type":"Polygon","coordinates":[[[80.468272,9.581366],[80.468272,9.581366],[80.268565,9.480292],[80.115977,9.291938],[80.073497,9.110419],[79.930186,8.88349],[79.950531,8.739814],[79.848155,8.438178],[79.811371,8.249661],[79.751964,8.054633],[79.76295,7.855455],[79.784679,7.589789],[79.827887,7.275993],[79.861583,7.011868],[79.900357,6.712009],[79.948741,6.588568],[79.993663,6.39411],[80.031993,6.266343],[80.185232,6.041164],[80.590831,5.923733],[80.7706,6.006741],[81.008474,6.098049],[81.362071,6.225409],[81.547699,6.370673],[81.775645,6.610419],[81.838552,6.821438],[81.875987,7.091946],[81.880707,7.327094],[81.767589,7.49018],[81.665294,7.715847],[81.575857,7.88939],[81.480642,8.065375],[81.40561,8.301011],[81.296641,8.476793],[81.224946,8.616848],[81.114268,8.799994],[80.922862,8.992255],[80.844168,9.220404],[80.625981,9.454753],[80.468272,9.581366]]]}',
}

export const SRI_LANKA_ASSESSMENT_2000BP = {
  id: 843,
  slice_id: 6,
  region_id: 113,
  foraging: 'widespread',
  foraging_rank: 3,
  extensive_agriculture: 'common',
  extensive_agriculture_rank: 2,
  intensive_agriculture: 'common',
  intensive_agriculture_rank: 2,
  pastoralism: 'common',
  pastoralism_rank: 2,
  urban_centers: 'absent',
  urban_centers_rank: 0,
  dominant_use: 'foraging',
  dominant_label: 'hunting and gathering',
  dominant_rank: 3,
  leading_uses: 'hunting and gathering',
  description: 'Hunting and gathering shaped this landscape in the mapped period.',
  responses_json: '{"responseCount":3,"contributorCount":3,"expertise":{"high":3},"dataQuality":{"good":1,"moderate":2},"publishedExcavations":{"< 50":1,"50-249":2},"landUse":{"foraging":{"common":1,"widespread":2},"extensiveAgriculture":{"common":1,"none":1,"widespread":1},"intensiveAgriculture":{"common":2,"minimal":1},"pastoralism":{"common":2,"minimal":1}},"urbanCenters":{"absent":2,"present":1}}',
}

export const SRI_LANKA_ASSESSMENT_1000BP = {
  id: 989,
  slice_id: 7,
  region_id: 113,
  foraging: 'widespread',
  foraging_rank: 3,
  extensive_agriculture: 'widespread',
  extensive_agriculture_rank: 3,
  intensive_agriculture: 'common',
  intensive_agriculture_rank: 2,
  pastoralism: 'common',
  pastoralism_rank: 2,
  urban_centers: 'present',
  urban_centers_rank: 2,
  dominant_use: 'mixed',
  dominant_label: 'mixed ways of living',
  dominant_rank: 3,
  leading_uses: 'extensive farming, hunting and gathering',
  description: 'Several ways of living shared this landscape in the mapped period.',
  responses_json: '{"responseCount":3,"contributorCount":3,"expertise":{"high":3},"dataQuality":{"good":1,"moderate":2},"publishedExcavations":{"< 50":1,"50-249":2},"landUse":{"foraging":{"common":1,"widespread":2},"extensiveAgriculture":{"common":1,"widespread":2},"intensiveAgriculture":{"common":2,"widespread":1},"pastoralism":{"common":2,"widespread":1}},"urbanCenters":{"absent":1,"present":2}}',
}

export const LAND_USE_ASSESSMENT_ROWS = [SRI_LANKA_ASSESSMENT_2000BP, SRI_LANKA_ASSESSMENT_1000BP]

// --- current countries (real Natural Earth rows; polygons small enough to pin verbatim) ---

export const LUXEMBOURG = {
  id: 129,
  source_id: 'natural-earth-countries',
  natural_earth_id: '1159321031',
  name: 'Luxembourg',
  continent: 'Europe',
  iso_a3: 'LUX',
  wikidata_id: 'Q32',
  population_estimate: 619896,
  map_color: 7,
  label_lon: 6.077619999999999579,
  label_lat: 49.73373200000000338,
  min_lon: 5.674051999999999652,
  min_lat: 49.44266700000000014,
  max_lon: 6.242751000000000161,
  max_lat: 50.12805199999999673,
  geometry_json: '{"type":"Polygon","coordinates":[[[6.043073,50.128052],[6.242751,49.902226],[6.18632,49.463803],[5.897759,49.442667],[5.674052,49.529484],[5.782417,50.090328],[6.043073,50.128052]]]}',
}

export const QATAR = {
  id: 86,
  source_id: 'natural-earth-countries',
  natural_earth_id: '1159321197',
  name: 'Qatar',
  continent: 'Asia',
  iso_a3: 'QAT',
  wikidata_id: 'Q846',
  population_estimate: 2832067,
  map_color: 4,
  label_lon: 51.14350900000000166,
  label_lat: 25.23738300000000123,
  min_lon: 50.74391099999999711,
  min_lat: 24.55633100000000013,
  max_lon: 51.60669999999999647,
  max_lat: 26.11458199999999863,
  geometry_json: '{"type":"Polygon","coordinates":[[[50.810108,24.754743],[50.743911,25.482424],[51.013352,26.006992],[51.286462,26.114582],[51.589079,25.801113],[51.6067,25.21567],[51.389608,24.627386],[51.112415,24.556331],[50.810108,24.754743]]]}',
}

export const CURRENT_COUNTRY_ROWS = [LUXEMBOURG, QATAR]

// --- insertion helper ---
//
// Inserts every pinned row (sources first, for the foreign keys) plus one
// bounds row per feature into a database that already has the world atlas
// schema, matching the builder's RTree parity invariant.

export function insertWorldAtlasFixture(database) {
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const row of SOURCE_ROWS) {
    insertSource.run(row.id, row.label, row.version, row.source_url, row.license_id, row.license_url, row.attribution, row.retrieved_at, row.metadata_json)
  }

  const insertTerritory = database.prepare(`
    INSERT INTO territories (
      id, source_id, source_record, name, valid_from, valid_to, source_from_year, source_to_year,
      territory_type, area_sq_km, wikidata_id, wikipedia_slug, seshat_id, member_of, components,
      min_lon, min_lat, max_lon, max_lat, geometry_detail_json, geometry_world_json,
      original_point_count, detail_point_count, world_point_count, wikidata_url, wikipedia_url, seshat_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertTerritoryBounds = database.prepare('INSERT INTO territory_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of TERRITORY_ROWS) {
    const rectangle = JSON.stringify(rectanglePolygon(row.min_lon, row.min_lat, row.max_lon, row.max_lat))
    insertTerritory.run(
      row.id, row.source_id, row.source_record, row.name, row.valid_from, row.valid_to, row.source_from_year, row.source_to_year,
      row.territory_type, row.area_sq_km, row.wikidata_id, row.wikipedia_slug, row.seshat_id, row.member_of, row.components,
      row.min_lon, row.min_lat, row.max_lon, row.max_lat, rectangle, rectangle,
      row.original_point_count, row.detail_point_count, row.world_point_count, row.wikidata_url, row.wikipedia_url, row.seshat_url,
    )
    insertTerritoryBounds.run(row.id, row.min_lon, row.max_lon, row.min_lat, row.max_lat)
  }

  const insertSlice = database.prepare('INSERT INTO land_use_slices (id, source_id, year, label, time_code, year_basis) VALUES (?, ?, ?, ?, ?, ?)')
  for (const row of LAND_USE_SLICE_ROWS) {
    insertSlice.run(row.id, row.source_id, row.year, row.label, row.time_code, row.year_basis)
  }

  const insertRegion = database.prepare(`
    INSERT INTO land_use_regions (
      region_id, source_id, region_name, world_region_id, world_region_name,
      total_area_km2, land_area_km2, min_lon, min_lat, max_lon, max_lat, geometry_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  insertRegion.run(
    SRI_LANKA_REGION.region_id, SRI_LANKA_REGION.source_id, SRI_LANKA_REGION.region_name,
    SRI_LANKA_REGION.world_region_id, SRI_LANKA_REGION.world_region_name,
    SRI_LANKA_REGION.total_area_km2, SRI_LANKA_REGION.land_area_km2,
    SRI_LANKA_REGION.min_lon, SRI_LANKA_REGION.min_lat, SRI_LANKA_REGION.max_lon, SRI_LANKA_REGION.max_lat,
    SRI_LANKA_REGION.geometry_json,
  )
  database.prepare('INSERT INTO land_use_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
    .run(SRI_LANKA_REGION.region_id, SRI_LANKA_REGION.min_lon, SRI_LANKA_REGION.max_lon, SRI_LANKA_REGION.min_lat, SRI_LANKA_REGION.max_lat)

  const insertAssessment = database.prepare(`
    INSERT INTO land_use_assessments (
      id, slice_id, region_id, foraging, foraging_rank, extensive_agriculture, extensive_agriculture_rank,
      intensive_agriculture, intensive_agriculture_rank, pastoralism, pastoralism_rank,
      urban_centers, urban_centers_rank, dominant_use, dominant_label, dominant_rank,
      leading_uses, description, responses_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const row of LAND_USE_ASSESSMENT_ROWS) {
    insertAssessment.run(
      row.id, row.slice_id, row.region_id, row.foraging, row.foraging_rank,
      row.extensive_agriculture, row.extensive_agriculture_rank,
      row.intensive_agriculture, row.intensive_agriculture_rank,
      row.pastoralism, row.pastoralism_rank, row.urban_centers, row.urban_centers_rank,
      row.dominant_use, row.dominant_label, row.dominant_rank,
      row.leading_uses, row.description, row.responses_json,
    )
  }

  const insertSample = database.prepare(`
    INSERT INTO radiocarbon_samples (
      id, source_id, source_row, calendar_year, calendar_from, calendar_to,
      calibration_curve, calibration_status, calibration_region_rule, calibration_reason,
      calibration_source_id, material, longitude, latitude, site_name, country, continent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSampleBounds = database.prepare('INSERT INTO radiocarbon_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  const insertDetail = database.prepare(`
    INSERT INTO radiocarbon_details (sample_id, lab_id, age_bp, age_error, location_accuracy, dataset_source, reference)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  for (const row of RADIOCARBON_ROWS) {
    insertSample.run(
      row.id, row.source_id, row.source_row, row.calendar_year, row.calendar_from, row.calendar_to,
      row.calibration_curve, row.calibration_status, row.calibration_region_rule, row.calibration_reason,
      row.calibration_source_id, row.material, row.longitude, row.latitude, row.site_name, row.country, row.continent,
    )
    insertSampleBounds.run(row.id, row.longitude, row.longitude, row.latitude, row.latitude)
    insertDetail.run(row.id, row.detail.lab_id, row.detail.age_bp, row.detail.age_error, row.detail.location_accuracy, row.detail.dataset_source, row.detail.reference)
  }

  const insertLandmark = database.prepare(`
    INSERT INTO landmarks (
      id, qid, source_id, label, description, longitude, latitude, coordinate_precision,
      inception_year, inception_precision, inception_earliest, inception_latest, inception_offset_ms,
      start_year, start_precision, start_earliest, start_latest, start_offset_ms,
      dissolved_year, dissolved_precision, dissolved_earliest, dissolved_latest, dissolved_offset_ms,
      end_year, end_precision, end_earliest, end_latest, end_offset_ms,
      valid_from, valid_from_precision, valid_from_earliest, valid_from_latest, valid_from_offset_ms,
      valid_to, valid_to_precision, valid_to_earliest, valid_to_latest, valid_to_offset_ms,
      image_name, instance_of_json, source_url, date_metadata_json, capital_of_json, wikipedia_url
    ) VALUES (${Array(44).fill('?').join(', ')})
  `)
  const insertLandmarkBounds = database.prepare('INSERT INTO landmark_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of LANDMARK_ROWS) {
    insertLandmark.run(
      row.id, row.qid, row.source_id, row.label, row.description, row.longitude, row.latitude, row.coordinate_precision,
      row.inception_year, row.inception_precision, row.inception_earliest, row.inception_latest, row.inception_offset_ms,
      row.start_year, row.start_precision, row.start_earliest, row.start_latest, row.start_offset_ms,
      row.dissolved_year, row.dissolved_precision, row.dissolved_earliest, row.dissolved_latest, row.dissolved_offset_ms,
      row.end_year, row.end_precision, row.end_earliest, row.end_latest, row.end_offset_ms,
      row.valid_from, row.valid_from_precision, row.valid_from_earliest, row.valid_from_latest, row.valid_from_offset_ms,
      row.valid_to, row.valid_to_precision, row.valid_to_earliest, row.valid_to_latest, row.valid_to_offset_ms,
      row.image_name, row.instance_of_json, row.source_url, row.date_metadata_json,
      row.capital_of_json ?? '[]', row.wikipedia_url ?? null,
    )
    insertLandmarkBounds.run(row.id, row.longitude, row.longitude, row.latitude, row.latitude)
  }

  const insertCountry = database.prepare(`
    INSERT INTO current_countries (
      id, source_id, natural_earth_id, name, continent, iso_a3, wikidata_id,
      population_estimate, map_color, label_lon, label_lat,
      min_lon, min_lat, max_lon, max_lat, geometry_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertCountryBounds = database.prepare('INSERT INTO current_country_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)')
  for (const row of CURRENT_COUNTRY_ROWS) {
    insertCountry.run(
      row.id, row.source_id, row.natural_earth_id, row.name, row.continent, row.iso_a3, row.wikidata_id,
      row.population_estimate, row.map_color, row.label_lon, row.label_lat,
      row.min_lon, row.min_lat, row.max_lon, row.max_lat, row.geometry_json,
    )
    insertCountryBounds.run(row.id, row.min_lon, row.max_lon, row.min_lat, row.max_lat)
  }

  insertEnvironmentFixture(database)
}

// The environment pack's miniature fixture (issue #44): one steppe bucket over
// Central Asia with a single glyph, and two HYDE snapshots (1000 BCE and
// 1500 CE) each holding a cropland wash over Europe, so the worker's scene,
// counts, and nearest-snapshot naming run against real rows.
export function insertEnvironmentFixture(database) {
  const insertSource = database.prepare(`
    INSERT INTO sources (id, label, version, source_url, license_id, license_url, attribution, retrieved_at, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  insertSource.run(
    'resolve-ecoregions', 'RESOLVE Ecoregions 2017 biome character', '2017-gcs-2019-05-07',
    'https://ecoregions.appspot.com/', 'CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/',
    'RESOLVE Ecoregions 2017, Dinerstein et al.', '2026-08-16', '{}',
  )
  insertSource.run(
    'hyde-landuse', 'HYDE 3.3 period land use', 'yoda-2023-11-30-c7-base-mrt2023',
    'https://doi.org/10.24416/UU01-AEZZIT', 'CC-BY-NC-SA-4.0', 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    'History Database of the Global Environment (HYDE) 3.3', '2026-08-16', '{}',
  )

  const insertBiome = database.prepare(`
    INSERT INTO biome_regions (
      id, ecoregion_id, name, biome_id, biome_number, biome_label, realm, glyph,
      source_id, license_id, min_lon, min_lat, max_lon, max_lat, geometry_json, geometry_world_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertBiomeBounds = database.prepare(
    'INSERT INTO biome_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  )
  const ecoregions = [
    { id: 1, eco: '70801', name: 'Alai-Western Tian Shan steppe', biomeId: 'temperate-grassland', biomeNumber: 8, biome: 'Temperate grassland', realm: 'Palearctic', glyph: 'grass', west: 55, south: 35, east: 90, north: 50 },
    { id: 2, eco: '80708', name: 'Eastern Mediterranean conifer–sclerophyllous–broadleaf forests', biomeId: 'mediterranean-woodland', biomeNumber: 12, biome: 'Mediterranean woodland', realm: 'Palearctic', glyph: 'broadleaf', west: 32, south: 31, east: 37, north: 36 },
    { id: 3, eco: 'PA0810', name: 'Central Anatolian steppe', biomeId: 'temperate-grassland', biomeNumber: 8, biome: 'Temperate grassland', realm: 'Palearctic', glyph: 'grass', west: 31, south: 37, east: 37, north: 41 },
    { id: 4, eco: 'PA1320', name: 'Syrian Desert', biomeId: 'desert', biomeNumber: 13, biome: 'Desert and xeric shrubland', realm: 'Palearctic', glyph: 'shrub', west: 37, south: 32, east: 43, north: 36 },
    { id: 5, eco: 'NT0163', name: 'Solimões-Japurá moist forests', biomeId: 'tropical-moist-forest', biomeNumber: 1, biome: 'Tropical moist forest', realm: 'Neotropic', glyph: 'palm', west: -70, south: -5, east: -60, north: 0 },
    { id: 6, eco: 'NT1001', name: 'Central Andean dry puna', biomeId: 'montane-grassland', biomeNumber: 10, biome: 'Montane grassland', realm: 'Neotropic', glyph: 'grass', west: -72, south: -18, east: -66, north: -12 },
    { id: 7, eco: 'AT0705', name: 'Sahelian Acacia savanna', biomeId: 'tropical-grassland', biomeNumber: 7, biome: 'Tropical grassland and savanna', realm: 'Afrotropic', glyph: 'grass', west: 0, south: 12, east: 10, north: 16 },
    { id: 8, eco: 'AT0124', name: 'Northeast Congolian lowland forests', biomeId: 'tropical-moist-forest', biomeNumber: 1, biome: 'Tropical moist forest', realm: 'Afrotropic', glyph: 'palm', west: 20, south: 0, east: 28, north: 4 },
    { id: 9, eco: 'PA0608', name: 'Scandinavian and Russian taiga', biomeId: 'boreal-forest', biomeNumber: 6, biome: 'Boreal forest', realm: 'Palearctic', glyph: 'conifer', west: 20, south: 60, east: 40, north: 68 },
  ]
  for (const row of ecoregions) {
    const geometry = JSON.stringify(rectanglePolygon(row.west, row.south, row.east, row.north))
    insertBiome.run(
      row.id, row.eco, row.name, row.biomeId, row.biomeNumber, row.biome, row.realm, row.glyph,
      'resolve-ecoregions', 'CC-BY-4.0',
      row.west, row.south, row.east, row.north, geometry, geometry,
    )
    insertBiomeBounds.run(row.id, row.west, row.east, row.south, row.north)
  }
  database.prepare(`
    INSERT INTO biome_glyphs (id, bucket, longitude, latitude, rank) VALUES (1, 'temperate-grassland', 70, 44, 1)
  `).run()
  database.prepare('INSERT INTO biome_glyph_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (1, 70, 70, 44, 44)').run()

  const insertSnapshot = database.prepare('INSERT INTO environment_snapshots (year, source_label, splits_json) VALUES (?, ?, ?)')
  insertSnapshot.run(-999, '1000BC', JSON.stringify({ ir_rice: 0, rf_rice: 0, ir_norice: 4, rf_norice: 8 }))
  insertSnapshot.run(1500, '1500AD', JSON.stringify({ ir_rice: 2, rf_rice: 6, ir_norice: 10, rf_norice: 20 }))
  const europeWash = JSON.stringify(rectanglePolygon(0, 40, 20, 50))
  const insertLandUseRow = database.prepare(`
    INSERT INTO environment_landuse (id, snapshot_year, class, cell_count, min_lon, min_lat, max_lon, max_lat, geometry_json)
    VALUES (?, ?, ?, ?, 0, 40, 20, 50, ?)
  `)
  insertLandUseRow.run(1, -999, 'cropland', 12, europeWash)
  insertLandUseRow.run(2, 1500, 'cropland', 48, europeWash)
  insertLandUseRow.run(3, 1500, 'pasture', 30, europeWash)
  insertLandUseRow.run(4, 1500, 'builtup', 6, europeWash)
  insertLandUseRow.run(5, 1500, 'rangeland', 18, europeWash)
  const insertLandUseBounds = database.prepare('INSERT INTO environment_landuse_bounds (id, min_lon, max_lon, min_lat, max_lat) VALUES (?, 0, 20, 40, 50)')
  insertLandUseBounds.run(1)
  insertLandUseBounds.run(2)
  insertLandUseBounds.run(3)
  insertLandUseBounds.run(4)
  insertLandUseBounds.run(5)
}
