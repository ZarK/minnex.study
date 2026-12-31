const CATALOG_REVIEWED_AT = '2026-08-03'
const GIBS_CAPABILITIES_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml'
const GIBS_HOST = 'gibs.earthdata.nasa.gov'
const MAPTERHORN_HOST = 'tiles.mapterhorn.com'
const SOILGRIDS_HOST = 'maps.isric.org'
const TERRASCOPE_HOST = 'wmts.terrascope.be'
const WEB_MERCATOR_HALF_WORLD_METRES = 20_037_508.342789244

const NASA_GIBS_ATTRIBUTION = "NASA Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS)"
const NASA_OPEN_DATA_URL = 'https://www.earthdata.nasa.gov/engage/open-data-services-software/data-use-policy'

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value

  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

export const BACKGROUND_MAP_CATALOG_VERSION = '2026-08-03.1'

export const TRUSTED_BACKGROUND_MAP_HOSTS = Object.freeze([
  GIBS_HOST,
  MAPTERHORN_HOST,
  SOILGRIDS_HOST,
  TERRASCOPE_HOST,
])

export const BACKGROUND_MAP_SOURCES = deepFreeze([
  {
    id: 'mapterhorn-terrain',
    label: 'Mapterhorn terrain',
    category: 'terrain',
    version: 'public-tile-service-reviewed-2026-08-03',
    type: 'raster-dem',
    encoding: 'terrarium',
    tileSize: 512,
    minZoom: 0,
    maxZoom: 12,
    attribution: '© Mapterhorn; retain the source-specific credits listed by Mapterhorn',
    licenseId: 'Mixed-open-data',
    licenseUrl: 'https://mapterhorn.com/attribution/',
    sourceUrl: 'https://mapterhorn.com/data-access/',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'terrain-model',
      cadence: 'not-applicable',
      description: 'A present-day elevation compilation, not a historical observation or time series.',
    },
    coverage: {
      world: 'Global 30 metre source coverage through zoom 12.',
      detail: 'The global source stops at zoom 12. Higher-resolution regional archives must be added as separate bounded sources.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'XYZ Terrarium WebP tiles',
      template: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
    },
    offline: {
      supported: true,
      method: 'Extract the official planet PMTiles archive for zooms 0–12 and add regional zoom 13–17 archives only where needed.',
      sourceUrl: 'https://mapterhorn.com/data-access/',
      rightsNote: 'The terrain compilation has mixed source licenses; preserve the attribution list for every packaged area.',
    },
    transport: {
      kind: 'xyz',
      host: MAPTERHORN_HOST,
      extension: 'webp',
    },
  },
  {
    id: 'nasa-blue-marble',
    label: 'NASA Blue Marble',
    category: 'satellite-composite',
    version: 'GIBS-BlueMarble_NextGeneration-reviewed-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 8,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'static-composite',
      cadence: 'none',
      description: 'A fixed MODIS-derived global composite. It is not live satellite imagery and does not follow the historical year.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
    },
    offline: {
      supported: true,
      method: 'Package a pinned NASA source image or a locally generated tile pyramid rather than depending on live GIBS tiles.',
      rightsNote: 'NASA-led data is open by default unless the product metadata states a restriction; retain the GIBS acknowledgement.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'BlueMarble_NextGeneration',
      matrixSet: 'GoogleMapsCompatible_Level8',
      extension: 'jpeg',
      timeMode: 'default',
    },
  },
  {
    id: 'nasa-blue-marble-relief',
    label: 'NASA Blue Marble shaded relief and bathymetry',
    category: 'relief',
    version: 'GIBS-BlueMarble_ShadedRelief_Bathymetry-reviewed-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 8,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://svs.gsfc.nasa.gov/2915/',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'static-composite',
      cadence: 'none',
      description: 'A fixed cartographic synthesis of MODIS imagery, shaded relief, and bathymetry; it is not year-aware terrain.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
    },
    offline: {
      supported: true,
      method: 'Package a pinned NASA source image or locally generated tile pyramid for an offline world overview.',
      rightsNote: 'Retain the NASA GIBS acknowledgement and inspect source-product metadata when refreshing the package.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'BlueMarble_ShadedRelief_Bathymetry',
      matrixSet: 'GoogleMapsCompatible_Level8',
      extension: 'jpeg',
      timeMode: 'default',
    },
  },
  {
    id: 'nasa-landsat-weld-true-color',
    label: 'Landsat regional satellite mosaic',
    category: 'regional-satellite',
    version: 'GIBS-Landsat-WELD-Global-Annual-2000',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 12,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual.json',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated-composite',
      cadence: 'annual-composite',
      startDate: '2000-12-01',
      endDate: '2000-12-01',
      defaultDate: '2000-12-01',
      description: 'A detailed Landsat WELD true-color annual mosaic for 2000. It is regional context, not current or historical-year-following imagery.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
    },
    offline: {
      supported: true,
      method: 'Save only the regions and zooms needed; the source reaches zoom 12 and a whole-world pack would be impractically large.',
      rightsNote: 'Retain the NASA GIBS acknowledgement and the Landsat mission credit for redistributed packs.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual',
      matrixSet: 'GoogleMapsCompatible_Level12',
      extension: 'jpeg',
      timeMode: 'date',
    },
  },
  {
    id: 'nasa-croplands-2000',
    label: 'Global cropland share in 2000',
    category: 'agriculture',
    version: 'GIBS-CIESIN_SEDAC_AGLANDS_CROP2000-v1.0',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 7,
    attribution: `${NASA_GIBS_ATTRIBUTION}; Ramankutty, Evan, Monfreda, and Foley; NASA SEDAC/CIESIN`,
    licenseId: 'Open-use-with-attribution',
    licenseUrl: 'https://cmr.earthdata.nasa.gov/search/concepts/C3550187110-ESDIS',
    sourceUrl: 'https://doi.org/10.7927/H4C8276G',
    legendUrl: 'https://gibs.earthdata.nasa.gov/colormaps/v1.0/output/Agricultural_Lands_Croplands_2000.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'single-year-estimate',
      cadence: 'none',
      nominalDate: '2000',
      description: 'A modeled estimate of the proportion of each cell used as cropland around 2000, not an annual historical series.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
    },
    offline: {
      supported: true,
      method: 'Download the versioned SEDAC dataset and generate local tiles.',
      rightsNote: 'The dataset permits commercial and non-commercial copying, adaptation, and distribution with clear attribution.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'Agricultural_Lands_Croplands_2000',
      matrixSet: 'GoogleMapsCompatible_Level7',
      extension: 'png',
      timeMode: 'default',
    },
  },
  {
    id: 'nasa-modis-land-cover',
    label: 'MODIS annual land cover',
    category: 'land-cover',
    version: 'GIBS-best-MCD12Q1-v061-at-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 8,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual.json',
    legendUrl: 'https://gibs.earthdata.nasa.gov/colormaps/v1.0/output/MODIS_IGBP_Land_Cover_Type.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated',
      cadence: 'annual',
      startDate: '2001-01-01',
      endDate: '2024-01-01',
      defaultDate: '2024-01-01',
      description: 'One IGBP land-cover classification per published year. Dates must be January 1 and do not imply observations before 2001.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS best-available Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
      mutable: true,
    },
    offline: {
      supported: true,
      method: 'Download a pinned MCD12Q1 release through NASA Earthdata and build local annual tiles.',
      rightsNote: 'The GIBS best-available endpoint may change product versions; an offline pack must pin the underlying release.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual',
      matrixSet: 'GoogleMapsCompatible_Level8',
      extension: 'png',
      timeMode: 'date',
    },
  },
  {
    id: 'nasa-modis-ndvi',
    label: 'MODIS monthly vegetation index',
    category: 'vegetation',
    version: 'GIBS-best-MOD13A3-v061-at-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 7,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/MODIS_Terra_L3_NDVI_Monthly.json',
    legendUrl: 'https://gibs.earthdata.nasa.gov/colormaps/v1.0/output/MODIS_L3_NDVI.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated',
      cadence: 'monthly',
      startDate: '2000-03-01',
      endDate: '2025-03-01',
      defaultDate: '2025-03-01',
      description: 'Monthly NDVI beginning with the MODIS record. Dates must be the first day of a month; service gaps after the pinned end require a catalog review.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS best-available Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
      mutable: true,
    },
    offline: {
      supported: true,
      method: 'Download pinned MOD13A3 months through NASA Earthdata and pre-render only the desired seasons or years.',
      rightsNote: 'A complete monthly global archive is much larger than a curated offline seasonal pack.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'MODIS_Terra_L3_NDVI_Monthly',
      matrixSet: 'GoogleMapsCompatible_Level7',
      extension: 'png',
      timeMode: 'date',
    },
  },
  {
    id: 'nasa-merra2-temperature',
    label: 'MERRA-2 monthly near-surface temperature',
    category: 'climate',
    version: 'GIBS-best-M2TMNXSLV-v5.12.4-at-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 6,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/MERRA2_2m_Air_Temperature_Monthly.json',
    legendUrl: 'https://gibs.earthdata.nasa.gov/colormaps/v1.0/output/MERRA2_2m_Air_Temperature_Monthly.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated',
      cadence: 'monthly',
      startDate: '1980-01-01',
      endDate: '2023-11-01',
      defaultDate: '2023-11-01',
      description: 'Monthly reanalysis, not direct historical observation. Dates must be the first day of a month; the conservative end excludes later service gaps.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS best-available Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
      mutable: true,
    },
    offline: {
      supported: true,
      method: 'Download pinned MERRA-2 monthly fields through NASA Earthdata and build a deliberately coarser local pyramid.',
      rightsNote: 'This modern reanalysis must never be extrapolated onto ancient atlas years.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'MERRA2_2m_Air_Temperature_Monthly',
      matrixSet: 'GoogleMapsCompatible_Level6',
      extension: 'png',
      timeMode: 'date',
    },
  },
  {
    id: 'nasa-merra2-precipitation',
    label: 'MERRA-2 monthly precipitation',
    category: 'climate',
    version: 'GIBS-best-M2TMNXFLX-v5.12.4-at-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 6,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/MERRA2_Precipitation_Bias_Corrected_Monthly.json',
    legendUrl: 'https://gibs.earthdata.nasa.gov/colormaps/v1.0/output/MERRA2_Precipitation_Bias_Corrected_Monthly.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated',
      cadence: 'monthly',
      startDate: '2000-06-01',
      endDate: '2025-04-01',
      defaultDate: '2025-04-01',
      description: 'Monthly bias-corrected reanalysis precipitation. Dates must be the first day of a month; the pinned range excludes known gaps.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS best-available Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
      mutable: true,
    },
    offline: {
      supported: true,
      method: 'Download pinned MERRA-2 monthly fields through NASA Earthdata and pre-render selected climatological or seasonal views.',
      rightsNote: 'This layer describes recent reanalysis conditions, not paleoclimate.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'MERRA2_Precipitation_Bias_Corrected_Monthly',
      matrixSet: 'GoogleMapsCompatible_Level6',
      extension: 'png',
      timeMode: 'date',
    },
  },
  {
    id: 'nasa-smap-root-zone-soil-moisture',
    label: 'SMAP root-zone soil moisture',
    category: 'soil-moisture',
    version: 'GIBS-best-SPL4SMAU-v008-at-2026-08-03',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 6,
    attribution: NASA_GIBS_ATTRIBUTION,
    licenseId: 'NASA-open-data',
    licenseUrl: NASA_OPEN_DATA_URL,
    sourceUrl: 'https://gibs.earthdata.nasa.gov/layer-metadata/v1.0/SMAP_L4_Analyzed_Root_Zone_Soil_Moisture.json',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'dated',
      cadence: 'daily',
      startDate: '2015-03-31',
      endDate: '2025-07-06',
      defaultDate: '2025-07-06',
      description: 'Daily 12:00 UTC model-assimilated root-zone moisture beginning with SMAP. The conservative end avoids later gaps in the service timeline.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'NASA GIBS best-available Web Mercator WMTS',
      capabilitiesUrl: GIBS_CAPABILITIES_URL,
      mutable: true,
    },
    offline: {
      supported: true,
      method: 'Download a pinned SPL4SMAU release through NASA Earthdata and package selected dates or aggregates.',
      rightsNote: 'Daily worldwide data is unsuitable for a small default offline pack without aggregation.',
    },
    transport: {
      kind: 'gibs-wmts',
      host: GIBS_HOST,
      layer: 'SMAP_L4_Analyzed_Root_Zone_Soil_Moisture',
      matrixSet: 'GoogleMapsCompatible_Level6',
      extension: 'png',
      timeMode: 'date',
    },
  },
  {
    id: 'isric-soilgrids-ph',
    label: 'SoilGrids topsoil pH',
    category: 'soil',
    version: 'SoilGrids-2.0-phh2o-0-5cm-mean',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 11,
    attribution: 'SoilGrids 2.0, ISRIC — World Soil Information',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    sourceUrl: 'https://docs.isric.org/globaldata/soilgrids/index.html',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'model-product',
      cadence: 'none',
      description: 'A static 250 metre modeled mean for pH in water at 0–5 cm depth. It has no defensible historical year and is not farm-scale ground truth.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'ISRIC SoilGrids WMS 1.3.0 rendered into Web Mercator tile bounds',
      capabilitiesUrl: 'https://maps.isric.org/mapserv?map=/map/phh2o.map&SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities',
    },
    offline: {
      supported: true,
      method: 'Use the official WCS or WebDAV VRT to extract an area and generate local tiles.',
      sourceUrl: 'https://docs.isric.org/globaldata/soilgrids/WebDav.html',
      rightsNote: 'CC BY 4.0 permits redistribution with attribution; one complete property/depth/statistic map is roughly 5 GB before deriving a smaller pack.',
    },
    transport: {
      kind: 'wms',
      host: SOILGRIDS_HOST,
      endpoint: '/mapserv',
      mapFile: '/map/phh2o.map',
      layer: 'phh2o_0-5cm_mean',
      format: 'image/png',
    },
  },
  {
    id: 'esa-worldcover-2021',
    label: 'ESA WorldCover 2021',
    category: 'regional-land-cover',
    version: 'esa-worldcover-map-10m-2021-v2',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 14,
    attribution: 'ESA WorldCover 2021 project, containing modified Copernicus Sentinel data (2021)',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    sourceUrl: 'https://esa-worldcover.org/en/data-access',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'single-year-classification',
      cadence: 'none',
      nominalDate: '2021',
      description: 'A 10 metre land-cover classification for 2021. It is excellent local context but not a change series or an ancient landscape reconstruction.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'Terrascope Web Mercator WMTS',
      capabilitiesUrl: 'https://wmts.terrascope.be/wmts?SERVICE=WMTS&REQUEST=GetCapabilities',
    },
    offline: {
      supported: true,
      method: 'Save a bounded regional tile pack or derive tiles from the official Cloud Optimized GeoTIFF archive.',
      rightsNote: 'CC BY 4.0 permits redistribution with the full WorldCover attribution.',
    },
    transport: {
      kind: 'wmts-kvp',
      host: TERRASCOPE_HOST,
      layer: 'esa-worldcover-map-10m-2021-v2_map',
      matrixSet: 'EPSG:3857',
      extension: 'png',
      time: '2021-01-01',
    },
  },
  {
    id: 'esa-worldcereal-crops-2021',
    label: 'ESA WorldCereal temporary crops 2021',
    category: 'regional-agriculture',
    version: 'esa-worldcereal-temporarycrops-10m-2021-v1',
    type: 'raster',
    tileSize: 256,
    minZoom: 0,
    maxZoom: 14,
    attribution: 'ESA WorldCereal 2021, containing modified Copernicus Sentinel data (2021)',
    licenseId: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    sourceUrl: 'https://esa-worldcereal.org/en/products/global-maps',
    retrievedAt: CATALOG_REVIEWED_AT,
    temporal: {
      kind: 'single-year-classification',
      cadence: 'none',
      nominalDate: '2021',
      description: 'A 10 metre 2021 classification of temporary crops. It excludes perennial crops and does not describe historical farming.',
    },
    online: {
      supported: true,
      authentication: 'none',
      service: 'Terrascope Web Mercator WMTS',
      capabilitiesUrl: 'https://wmts.terrascope.be/wmts?SERVICE=WMTS&REQUEST=GetCapabilities',
    },
    offline: {
      supported: true,
      method: 'Save a bounded regional tile pack or download a selected official area of interest.',
      rightsNote: 'CC BY 4.0 permits redistribution with the WorldCereal and modified Copernicus Sentinel attribution.',
    },
    transport: {
      kind: 'wmts-kvp',
      host: TERRASCOPE_HOST,
      layer: 'esa-worldcereal-temporarycrops-10m-2021-v1_classification',
      matrixSet: 'EPSG:3857',
      extension: 'png',
      time: '2021-01-01',
    },
  },
])

const SOURCE_BY_ID = new Map(BACKGROUND_MAP_SOURCES.map((source) => [source.id, source]))

export function findBackgroundMapSource(sourceId) {
  return SOURCE_BY_ID.get(sourceId)
}

function requireBackgroundMapSource(sourceId) {
  if (typeof sourceId !== 'string' || !SOURCE_BY_ID.has(sourceId)) {
    throw new RangeError(`Unknown background map source: ${String(sourceId)}`)
  }
  return SOURCE_BY_ID.get(sourceId)
}

function assertPlainRequest(value, allowedKeys, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} must be a plain object`)
  }

  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${name} must be a plain object`)
  }

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowedKeys.has(key)) {
      throw new TypeError(`${name} contains an unsupported field: ${String(key)}`)
    }
  }
}

function validateCoordinateForSource(source, coordinate, allowedKeys) {
  assertPlainRequest(coordinate, allowedKeys, 'Tile coordinate')

  for (const key of ['z', 'x', 'y']) {
    if (!Object.prototype.hasOwnProperty.call(coordinate, key)) {
      throw new TypeError(`Tile coordinate is missing ${key}`)
    }
    if (!Number.isInteger(coordinate[key])) {
      throw new TypeError(`Tile coordinate ${key} must be an integer`)
    }
  }

  const { z, x, y } = coordinate
  if (z < source.minZoom || z > source.maxZoom) {
    throw new RangeError(`Tile zoom must be between ${source.minZoom} and ${source.maxZoom} for ${source.id}`)
  }

  const tilesPerAxis = 2 ** z
  if (x < 0 || x >= tilesPerAxis || y < 0 || y >= tilesPerAxis) {
    throw new RangeError(`Tile x and y must be between 0 and ${tilesPerAxis - 1} at zoom ${z}`)
  }

  return Object.freeze({ z, x, y })
}

export function validateTileCoordinate(sourceId, coordinate) {
  const source = requireBackgroundMapSource(sourceId)
  return validateCoordinateForSource(source, coordinate, new Set(['z', 'x', 'y']))
}

function webMercatorBoundsForCoordinate({ z, x, y }) {
  const tilesPerAxis = 2 ** z
  const metresPerTile = (WEB_MERCATOR_HALF_WORLD_METRES * 2) / tilesPerAxis
  const minX = -WEB_MERCATOR_HALF_WORLD_METRES + x * metresPerTile
  const maxX = minX + metresPerTile
  const maxY = WEB_MERCATOR_HALF_WORLD_METRES - y * metresPerTile
  const minY = maxY - metresPerTile

  return Object.freeze({ minX, minY, maxX, maxY })
}

export function webMercatorTileBounds(sourceId, coordinate) {
  return webMercatorBoundsForCoordinate(validateTileCoordinate(sourceId, coordinate))
}

function validateIsoDate(date, source) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new TypeError(`Tile date for ${source.id} must use YYYY-MM-DD`)
  }

  const [year, month, day] = date.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  const roundTrip = [
    String(parsed.getUTCFullYear()).padStart(4, '0'),
    String(parsed.getUTCMonth() + 1).padStart(2, '0'),
    String(parsed.getUTCDate()).padStart(2, '0'),
  ].join('-')
  if (roundTrip !== date) throw new RangeError(`Tile date for ${source.id} is not a calendar date`)

  const { cadence, startDate, endDate } = source.temporal
  if (cadence === 'annual' && (month !== 1 || day !== 1)) {
    throw new RangeError(`Tile date for ${source.id} must be January 1`)
  }
  if (cadence === 'monthly' && day !== 1) {
    throw new RangeError(`Tile date for ${source.id} must be the first day of a month`)
  }
  if (date < startDate || date > endDate) {
    throw new RangeError(`Tile date for ${source.id} must be between ${startDate} and ${endDate}`)
  }

  return date
}

function tileDateForSource(source, request) {
  const hasDate = Object.prototype.hasOwnProperty.call(request, 'date')
  if (source.transport.timeMode !== 'date') {
    if (hasDate) throw new TypeError(`${source.id} does not accept a tile date`)
    return 'default'
  }

  return validateIsoDate(hasDate ? request.date : source.temporal.defaultDate, source)
}

function formatMetres(value) {
  const rounded = Number(value.toFixed(6))
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function assertTrustedUrl(url) {
  const parsed = new URL(url)
  if (
    parsed.protocol !== 'https:'
    || parsed.username
    || parsed.password
    || parsed.port
    || !TRUSTED_BACKGROUND_MAP_HOSTS.includes(parsed.hostname)
  ) {
    throw new Error('Background map URL escaped the trusted HTTPS host allowlist')
  }
  return parsed.toString()
}

function buildXyzUrl(source, { z, x, y }) {
  return assertTrustedUrl(`https://${source.transport.host}/${z}/${x}/${y}.${source.transport.extension}`)
}

function buildGibsUrl(source, coordinate, date) {
  const time = source.transport.timeMode === 'date' ? date : 'default'
  const { z, x, y } = coordinate
  return assertTrustedUrl(
    `https://${source.transport.host}/wmts/epsg3857/best/${source.transport.layer}/default/${time}/${source.transport.matrixSet}/${z}/${y}/${x}.${source.transport.extension}`,
  )
}

function buildWmsUrl(source, coordinate) {
  const { minX, minY, maxX, maxY } = webMercatorBoundsForCoordinate(coordinate)
  const url = new URL(`https://${source.transport.host}${source.transport.endpoint}`)
  const parameters = [
    ['map', source.transport.mapFile],
    ['SERVICE', 'WMS'],
    ['VERSION', '1.3.0'],
    ['REQUEST', 'GetMap'],
    ['LAYERS', source.transport.layer],
    ['STYLES', ''],
    ['CRS', 'EPSG:3857'],
    ['BBOX', [minX, minY, maxX, maxY].map(formatMetres).join(',')],
    ['WIDTH', String(source.tileSize)],
    ['HEIGHT', String(source.tileSize)],
    ['FORMAT', source.transport.format],
    ['TRANSPARENT', 'TRUE'],
  ]
  for (const [key, value] of parameters) url.searchParams.set(key, value)
  return assertTrustedUrl(url)
}

function buildWmtsKvpUrl(source, coordinate) {
  const { z, x, y } = coordinate
  const url = new URL(`https://${source.transport.host}/wmts`)
  const parameters = [
    ['SERVICE', 'WMTS'],
    ['REQUEST', 'GetTile'],
    ['VERSION', '1.0.0'],
    ['LAYER', source.transport.layer],
    ['STYLE', ''],
    ['FORMAT', `image/${source.transport.extension}`],
    ['TILEMATRIXSET', source.transport.matrixSet],
    ['TILEMATRIX', String(z)],
    ['TILEROW', String(y)],
    ['TILECOL', String(x)],
    ['TIME', source.transport.time],
  ]
  for (const [key, value] of parameters) url.searchParams.set(key, value)
  return assertTrustedUrl(url)
}

export function buildBackgroundMapTileUrl(sourceId, request) {
  const source = requireBackgroundMapSource(sourceId)
  const allowedKeys = new Set(['z', 'x', 'y', 'date'])
  const coordinate = validateCoordinateForSource(source, request, allowedKeys)
  const date = tileDateForSource(source, request)

  if (source.transport.kind === 'xyz') return buildXyzUrl(source, coordinate)
  if (source.transport.kind === 'gibs-wmts') return buildGibsUrl(source, coordinate, date)
  if (source.transport.kind === 'wms') return buildWmsUrl(source, coordinate)
  if (source.transport.kind === 'wmts-kvp') return buildWmtsKvpUrl(source, coordinate)

  throw new Error(`Unsupported trusted background map transport: ${source.transport.kind}`)
}
