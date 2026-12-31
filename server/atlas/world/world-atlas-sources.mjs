// Logical sources inside the world-history-atlas resource. The resource
// catalog pins the byte-level download contract (URL, bytes, SHA-256); this
// module pins each source's rights, attribution, and interpretation metadata,
// which the index builder copies into the derived index so every scene can
// credit exactly the sources it draws from.

export const WORLD_ATLAS_SOURCES = [
  {
    id: 'cliopatria',
    label: 'Cliopatria worldwide historical realms',
    version: 'git-ad28a691b7c07c1fca89d0e0636d324667d2a258',
    sourceUrl: 'https://github.com/Seshat-Global-History-Databank/cliopatria/tree/ad28a691b7c07c1fca89d0e0636d324667d2a258',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'Cliopatria, Seshat Global History Databank contributors',
    retrievedAt: '2026-08-01',
    assetIds: ['cliopatria'],
    metadata: {
      scope: 'Worldwide realm and country boundaries from 3400 BCE through 2024 CE',
      temporalSemantics: 'Source FromYear and ToYear are inclusive integers; negative values are BCE and 0 stands for 1 BCE. Internal years are astronomical.',
      uncertainty: 'The publisher describes each territory as one reconstruction and notes uncertainty and differing historical opinions about boundaries, names, changes, and durations.',
      coverage: 'Many peoples are missing from this source, especially Indigenous nations across the Americas, Aboriginal Australia, and the Pacific. An area without drawn realms means the source is incomplete there, never that nobody lived there. Some community-maintained maps of Indigenous territories (such as Native Land Digital) are not openly licensed for redistribution and cannot be bundled.',
    },
  },
  {
    id: 'archaeoglobe',
    label: 'ArchaeoGLOBE worldwide human landscapes',
    version: 'Harvard-Dataverse-6.0-and-3.0',
    sourceUrl: 'https://doi.org/10.7910/DVN/CNCANQ',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'ArchaeoGLOBE Project contributors',
    retrievedAt: '2026-08-01',
    assetIds: ['archaeoglobe-regions', 'archaeoglobe-consensus', 'archaeoglobe-public'],
    metadata: {
      scope: 'Worldwide expert-assessed human land-use patterns in 146 regions at ten published time slices from 10,000 BP through 1850 CE',
      temporalSemantics: 'Ten discrete assessments mapped to internal years; the atlas selects the nearest published assessment and always shows its published label. It never fabricates annual observations.',
      geometrySource: 'Harvard Dataverse DOI 10.7910/DVN/CQWUBI, version 6.0',
      assessmentSource: 'Harvard Dataverse DOI 10.7910/DVN/CNCANQ, version 3.0',
    },
  },
  {
    id: 'natural-earth-countries',
    label: 'Natural Earth present-day countries',
    version: 'git-9380cca83db5f9aef52d5e762765100745f84b27',
    sourceUrl: 'https://github.com/nvkelso/natural-earth-vector/tree/9380cca83db5f9aef52d5e762765100745f84b27',
    licenseId: 'Public-Domain',
    licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
    attribution: 'Natural Earth',
    retrievedAt: '2026-08-01',
    assetIds: ['natural-earth-countries'],
    metadata: {
      scope: 'Present-day country polygons used as the global geographic reference and as the interactive country layer after the final historical realm year',
    },
  },
  {
    id: 'p3k14c',
    label: 'p3k14c traces of past lives',
    version: 'git-f61462b20959e33b13e181c48d4ae86601ff7ce1',
    sourceUrl: 'https://github.com/people3k/p3k14c/tree/f61462b20959e33b13e181c48d4ae86601ff7ce1',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Bird et al., p3k14c: a synthetic global database of archaeological radiocarbon dates',
    retrievedAt: '2026-08-01',
    assetIds: ['p3k14c'],
    metadata: {
      scope: 'Global archaeological radiocarbon samples with publicly fuzzed or obscured locations',
      coordinateWarning: 'Published public coordinates are deliberately obscured for sensitive archaeological locations and must never be presented as exact site positions. The atlas renders zoom-aware groups and density only.',
      citation: 'Bird, D. et al. Scientific Data 9, 27 (2022), https://doi.org/10.1038/s41597-022-01118-7',
    },
  },
  {
    id: 'intcal20-curves',
    label: 'IntCal20 radiocarbon calendar curves',
    version: '2020-official-curves',
    sourceUrl: 'https://www.intcal.org/curves.html',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://doi.org/10.1017/RDC.2020.41',
    attribution: 'IntCal20, SHCal20, and Marine20 curve authors',
    retrievedAt: '2026-08-01',
    assetIds: ['intcal20', 'shcal20', 'marine20'],
    metadata: {
      scope: 'Official 2020 calibration curves converting radiocarbon measurements into calendar-age probability distributions',
      method: 'IntCal20 north of an approximate seasonal ITCZ envelope, SHCal20 south of it, and a fixed 50:50 F14C-space mixture inside it; median calendar year with an equal-tailed 95 percent interval; marine records without local reservoir corrections stay off the calendar timeline.',
      citations: [
        'https://doi.org/10.1017/RDC.2020.41',
        'https://doi.org/10.1017/RDC.2020.59',
        'https://doi.org/10.1017/RDC.2020.68',
      ],
    },
  },
  {
    id: 'wikidata-landmarks',
    label: 'Worldwide landmark places from Wikidata',
    version: 'api-snapshot-2026-08-01',
    sourceUrl: 'https://www.wikidata.org/',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Wikidata contributors',
    retrievedAt: '2026-08-01',
    assetIds: ['wikidata-landmarks'],
    metadata: {
      scope: 'A deliberately small, worldwide landmark starter set; the separate worldwide landmark places pack replaces it with a region-balanced selection when installed',
      snapshot: true,
      mutableEndpoint: true,
      properties: ['P625', 'P571', 'P580', 'P576', 'P582', 'P1376', 'P1584'],
      selectedQids: [
        'Q242148', 'Q13695', 'Q5753', 'Q5582862', 'Q5725', 'Q676203', 'Q172613',
        'Q163607', 'Q209217', 'Q61750', 'Q6501000', 'Q9427', 'Q5832', 'Q333661',
        'Q464904', 'Q846967', 'Q214944', 'Q5780', 'Q1025802', 'Q219279',
        'Q732463', 'Q975775', 'Q277540', 'Q732554', 'Q1535226', 'Q62677',
        'Q389755', 'Q1165562',
      ],
    },
  },
  {
    id: 'openhistoricalmap-style',
    label: 'OpenHistoricalMap style and map lettering',
    version: 'web-snapshot-2026-08-01',
    sourceUrl: 'https://www.openhistoricalmap.org/',
    licenseId: 'CC0-1.0',
    licenseUrl: 'https://wiki.openstreetmap.org/wiki/Open_Historical_Map/Reuse',
    attribution: 'OpenHistoricalMap contributors; OpenStreetMap contributors for OSM-derived layers',
    retrievedAt: '2026-08-01',
    assetIds: ['ohm-style', 'glyphs-0-255', 'glyphs-256-511', 'glyphs-7680-7935'],
    metadata: {
      snapshot: true,
      mutableEndpoint: true,
      scope: 'Official style snapshot and the local map-lettering glyph ranges used by the atlas renderer',
      rightsNote: 'The downloaded official style package is CC0. Live tile contents are mixed: OpenHistoricalMap feature data is generally CC0, OSM-derived land and coastline data is ODbL, and feature-level license tags may impose additional terms.',
    },
  },
]

// The optional environment pack's sources (issue #44). They join the index's
// sources table only when the pack is installed, so credits never name data
// the map is not actually drawing. The HYDE license is recorded exactly as the
// official Utrecht deposit publishes it — CC BY-NC-SA 4.0, verified live
// 2026-08-16 — usable for this free non-commercial project with terms kept.
export const ENVIRONMENT_SOURCES = [
  {
    id: 'resolve-ecoregions',
    label: 'RESOLVE Ecoregions 2017 biome character',
    version: '2017-gcs-2019-05-07',
    sourceUrl: 'https://ecoregions.appspot.com/',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'RESOLVE Ecoregions 2017, Dinerstein et al., An Ecoregion-Based Approach to Protecting Half the Terrestrial Realm',
    retrievedAt: '2026-08-16',
    assetIds: ['resolve-ecoregions'],
    metadata: {
      scope: '846 terrestrial ecoregion polygons in 14 biomes across 8 biogeographic realms, each ecoregion kept as its own region for inspection',
      citation: 'Dinerstein, E. et al. BioScience 67, 534-545 (2017), https://doi.org/10.1093/biosci/bix014',
      interpretation: 'Present-day biome character; the layer is timeless ambience, never a reconstruction of past vegetation.',
    },
  },
  {
    id: 'hyde-landuse',
    label: 'HYDE 3.3 period land use',
    version: 'yoda-2023-11-30-c7-base-mrt2023',
    sourceUrl: 'https://doi.org/10.24416/UU01-AEZZIT',
    licenseId: 'CC-BY-NC-SA-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    attribution: 'History Database of the Global Environment (HYDE) 3.3, Klein Goldewijk and Beusen, Utrecht University',
    retrievedAt: '2026-08-16',
    assetIds: ['hyde-10000bc', 'hyde-5000bc', 'hyde-3000bc', 'hyde-1000bc', 'hyde-0ad', 'hyde-500ad', 'hyde-1000ad', 'hyde-1500ad', 'hyde-1700ad', 'hyde-1850ad', 'hyde-1950ad', 'hyde-2023ad'],
    metadata: {
      scope: 'Cropland, pasture, rangeland, built-up area, and rice/irrigation splits at 5 arc-minutes for twelve published snapshots from 10,000 BCE through 2023 CE, aggregated to half-degree washes',
      temporalSemantics: 'The layer always shows the nearest published HYDE snapshot to the selected year and names it; it never fabricates years between snapshots.',
      uncertainty: 'HYDE is a model-based reconstruction from population estimates and allocation rules; deep-time values carry wide uncertainty the source itself documents.',
      licenseNote: 'The official HYDE 3.3 deposit is CC BY-NC-SA 4.0. This project is free and non-commercial; attribution and license terms are preserved verbatim.',
    },
  },
]

// Optional settlements-through-time pack. The three Reba files keep their
// population observations as separate claims. Natural Earth contributes only
// present-day reference places. The reviewed claims file supplies exact
// identity and time-qualified capital links; Pleiades contributes period names
// only for explicitly linked settlement records.
export const SETTLEMENT_SOURCES = [
  {
    id: 'chandler',
    label: 'Chandler historical city populations',
    version: 'figshare-2059494-v3',
    sourceUrl: 'https://doi.org/10.6084/m9.figshare.2059494.v3',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'Tertius Chandler; data published by Reba, Reitsma, and Seto',
    retrievedAt: '2026-08-24',
    assetIds: ['chandler'],
    metadata: {
      scope: 'Published historical city population estimates through 1975',
      interpretation: 'Every value remains a separate published observation. The atlas does not interpolate or average estimates.',
    },
  },
  {
    id: 'modelski-ancient',
    label: 'Modelski ancient city populations',
    version: 'figshare-2059497-v2',
    sourceUrl: 'https://doi.org/10.6084/m9.figshare.2059497.v2',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'George Modelski; data published by Reba, Reitsma, and Seto',
    retrievedAt: '2026-08-24',
    assetIds: ['modelski-ancient'],
    metadata: {
      scope: 'Published ancient city population estimates from 3700 BCE through 1000 CE',
      interpretation: 'Modelski is the preferred display estimate in the published 2000 BCE through 1000 CE overlap. Competing Chandler claims remain stored.',
    },
  },
  {
    id: 'modelski-modern',
    label: 'Modelski modern city populations',
    version: 'figshare-2059500-v3',
    sourceUrl: 'https://doi.org/10.6084/m9.figshare.2059500.v3',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'George Modelski; data published by Reba, Reitsma, and Seto',
    retrievedAt: '2026-08-24',
    assetIds: ['modelski-modern'],
    metadata: {
      scope: 'Published city population estimates for 2000 CE',
      interpretation: 'The observation applies to its published year. It does not establish a city in earlier periods.',
    },
  },
  {
    id: 'natural-earth-populated-places',
    label: 'Natural Earth present-day populated places',
    version: '5.1.2',
    sourceUrl: 'https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/',
    licenseId: 'Public-Domain',
    licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
    attribution: 'Natural Earth',
    retrievedAt: '2026-08-24',
    assetIds: ['natural-earth-populated-places'],
    metadata: {
      scope: 'Present-day populated places, display ranks, current capital flags, and 2020 population fields',
      interpretation: 'These records are modern reference data. POP2020 values are published in thousands and are converted to people. The records never backfill a settlement into an earlier historical year.',
    },
  },
  {
    id: 'settlement-claims',
    label: 'Reviewed settlement identities and capital periods',
    version: '2026-08-24',
    sourceUrl: 'https://github.com/ZarK/minnex.study/blob/main/reviewed-sources/settlements/settlement-claims-2026-08-24.json',
    licenseId: 'Mixed-citations',
    licenseUrl: 'https://github.com/ZarK/minnex.study/blob/main/reviewed-sources/settlements/settlement-claims-2026-08-24.json',
    attribution: 'Wikidata, Statistics Norway, and Store norske leksikon',
    retrievedAt: '2026-08-24',
    assetIds: ['settlement-claims'],
    metadata: {
      scope: 'A reviewed crosswalk for anchor settlements and time-qualified capital relations',
      interpretation: 'Only explicit identifiers join source records. Missing date qualifiers remain unknown.',
    },
  },
  {
    id: 'pleiades',
    label: 'Pleiades ancient place names',
    version: '4.1',
    sourceUrl: 'https://pleiades.stoa.org/',
    licenseId: 'CC-BY-3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
    attribution: 'Pleiades contributors',
    retrievedAt: '2026-08-24',
    assetIds: ['pleiades'],
    metadata: {
      scope: 'Published period names and place types for explicitly linked ancient settlements, and the other names of the ancient states it records under the name of a mapped realm',
    },
  },
]

export function findWorldAtlasSource(sourceId) {
  return WORLD_ATLAS_SOURCES.find((source) => source.id === sourceId)
    ?? ENVIRONMENT_SOURCES.find((source) => source.id === sourceId)
    ?? SETTLEMENT_SOURCES.find((source) => source.id === sourceId)
}

// The wikidata-landmarks source row the index builder writes when the
// installed worldwide landmark places pack supplies the landmark layer
// instead of the built-in starter sample.
export function worldLandmarkPackSource({ version, retrievedAt, chunkAssetIds, regionCounts, totalLandmarks, datedLandmarks }) {
  const base = findWorldAtlasSource('wikidata-landmarks')
  return {
    ...base,
    version: `pack-${version}`,
    retrievedAt,
    assetIds: [...chunkAssetIds],
    metadata: {
      scope: `${totalLandmarks} notable places across Africa, Asia, Europe, North America, South America, and Oceania, selected by a reproducible region-balanced acquisition; ${datedLandmarks} carry dates from Wikidata and the rest honestly say no date is available`,
      snapshot: true,
      mutableEndpoint: true,
      properties: ['P625', 'P571', 'P580', 'P576', 'P582', 'P1376', 'P1584'],
      regionCounts,
    },
  }
}
