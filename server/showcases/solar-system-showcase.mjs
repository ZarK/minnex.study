// Official optional showcase pack: The Moon & Mars — Historic Exploration
// (NASA / USGS / IAU Gazetteer of Planetary Nomenclature — Public Domain / CC0-1.0).
// Contributes two `spherical-lonlat` globe surfaces (`moon-globe` and `mars-globe`) onto
// `worldId: 'earth'` via `minnex.study-world-extension/1`, sharing Earth's BCE/CE calendar
// with dated lunar and Martian missions (1959 CE – 2023 CE) and omitting ocean/ship craft flags.

import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

export const SOLAR_SYSTEM_SHOWCASE_ID = 'showcase-solar-system'
export const SOLAR_SYSTEM_SHOWCASE_VERSION = '1.0.0'

const USGS_SOURCE_URL = 'https://planetarynames.wr.usgs.gov/'
const SOLAR_SYSTEM_LICENSE = Object.freeze({
  spdx: 'CC0-1.0',
  url: USGS_SOURCE_URL,
  commercial: 'allowed',
  limits: [],
  attribution: 'NASA, USGS Astrogeology Science Center, and IAU Gazetteer of Planetary Nomenclature (Public Domain / CC0-1.0).',
  acceptance: 'none',
})

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function jsonBuffer(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function gzipJsonBuffer(value) {
  return gzipSync(Buffer.from(JSON.stringify(value), 'utf8'), { level: 9 })
}

function sphericalEllipsePolygon(centerLon, centerLat, radiusLon, radiusLat, sides = 28) {
  const ring = []
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2
    const lon = Math.max(-179.5, Math.min(179.5, centerLon + Math.cos(angle) * radiusLon))
    const lat = Math.max(-84.5, Math.min(84.5, centerLat + Math.sin(angle) * radiusLat))
    ring.push([Math.round(lon * 100) / 100, Math.round(lat * 100) / 100])
  }
  ring.push(ring[0])
  return [ring]
}

function fullPlanetRegolithCollection(name, id) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id,
        properties: { name, kind: 'land' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[-179.8, -85], [179.8, -85], [179.8, 85], [-179.8, 85], [-179.8, -85]]],
        },
      },
    ],
  }
}

function buildWorldExtensionManifest() {
  return {
    format: 'minnex.study-world-extension/1',
    extensionId: SOLAR_SYSTEM_SHOWCASE_ID,
    extendsWorldId: 'earth',
    version: SOLAR_SYSTEM_SHOWCASE_VERSION,
    title: 'The Moon & Mars — Historic Exploration',
    summary: 'Adds 3D globe surfaces for The Moon and Mars under Earth’s BCE/CE timeline, featuring authentic IAU nomenclature, lunar maria, Martian basins and volcanoes, and dated robotic and crewed landing sites from Luna 2 (1959 CE) through Chandrayaan-3 (2023 CE) and Perseverance (2021 CE).',
    trustTier: 'official',
    license: { ...SOLAR_SYSTEM_LICENSE },
    surfaces: [
      {
        surfaceId: 'moon-globe',
        parentSurfaceId: 'earth-globe',
        title: 'The Moon',
        summary: 'IAU lunar maria, major impact craters, and historic exploration landing sites (1959–2023 CE).',
        kind: 'globe',
        defaultTick: 1972,
        timelineBounds: { minTick: 1958, maxTick: 2026 },
        scrubberMilestones: [
          { tick: 1959, label: 'Luna 2', description: 'First human-made spacecraft reaches the lunar surface.', surfaceId: 'moon-globe' },
          { tick: 1966, label: 'Luna 9', description: 'First soft landing on the Moon in Oceanus Procellarum.', surfaceId: 'moon-globe' },
          { tick: 1969, label: 'Apollo 11', description: 'First crewed landing at Tranquility Base in Mare Tranquillitatis.', surfaceId: 'moon-globe' },
          { tick: 1971, label: 'Apollo 15', description: 'First Lunar Roving Vehicle traverse at Hadley-Apennine.', surfaceId: 'moon-globe' },
          { tick: 1972, label: 'Apollo 17', description: 'Final Apollo lunar mission in Taurus-Littrow valley.', surfaceId: 'moon-globe' },
          { tick: 2019, label: 'Chang’e 4', description: 'First soft landing on the lunar far side in Von Kármán crater.', surfaceId: 'moon-globe' },
          { tick: 2023, label: 'Chandrayaan-3', description: 'First soft landing in the lunar south-polar region at Statio Shiv Shakti.', surfaceId: 'moon-globe' },
        ],
        spatial: {
          crs: 'spherical-lonlat',
          radiusKm: 1737.4,
          bounds: [-180, -90, 180, 90],
          defaultCenter: [8, 12],
          defaultZoom: 1.9,
          minZoom: 0.6,
          maxZoom: 7,
        },
        semanticLayers: {
          polities: {
            label: 'Lunar maria & basins',
            description: 'Basaltic lunar plains and major impact basins named by the IAU.',
            sourceAsset: 'surfaces/moon-globe/polities.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          settlements: {
            label: 'Historic lunar missions',
            description: 'Dated robotic impactors, soft landers, and crewed Apollo landing sites.',
            sourceAsset: 'surfaces/moon-globe/settlements.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-year',
            defaultVisible: true,
          },
          sites: {
            label: 'Major lunar craters',
            description: 'Prominent rayed and polar impact craters from the IAU Gazetteer.',
            sourceAsset: 'surfaces/moon-globe/sites.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Apollo rover traverses',
            description: 'Lunar Roving Vehicle exploration traverses from Apollo 15, 16, and 17.',
            sourceAsset: 'surfaces/moon-globe/detail-network.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-year',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: false,
          coastalRipples: false,
          periodShips: false,
          decals: false,
          graticule: true,
          compassRose: false,
          engravedMapArt: false,
        },
        stylePresets: [
          {
            id: 'lunar-atlas',
            label: 'Lunar Atlas',
            groundHex: '#d7d3cb',
            waterHex: '#bdb8ae',
            inkHex: '#201e1b',
            accentHex: '#95421d',
            reliefOn: false,
          },
          {
            id: 'lunar-night',
            label: 'Lunar Night',
            groundHex: '#3c3f45',
            waterHex: '#0b0e14',
            inkHex: '#f1efe9',
            accentHex: '#e28858',
            reliefOn: false,
          },
        ],
        portals: [
          {
            portalId: 'moon-to-earth',
            label: 'Return to Earth',
            fromPosition: [-4, -46],
            targetSurfaceId: 'earth-globe',
            targetPosition: [15, 28],
            targetZoom: 1.5,
            kind: 'orbital-transfer',
          },
          {
            portalId: 'moon-to-mars',
            label: 'Transfer to Mars',
            fromPosition: [52, -26],
            targetSurfaceId: 'mars-globe',
            targetPosition: [-10, 6],
            targetZoom: 1.85,
            kind: 'orbital-transfer',
          },
        ],
      },
      {
        surfaceId: 'mars-globe',
        parentSurfaceId: 'earth-globe',
        title: 'Mars',
        summary: 'IAU Martian plains, Tharsis volcanoes, Valles Marineris, and dated robotic landers and rovers (1976–2021 CE).',
        kind: 'globe',
        defaultTick: 2021,
        timelineBounds: { minTick: 1975, maxTick: 2026 },
        scrubberMilestones: [
          { tick: 1975, label: 'Pre-lander Mars', description: 'Mars prior to the first sustained surface landers.', surfaceId: 'mars-globe' },
          { tick: 1976, label: 'Viking 1 & 2', description: 'First successful long-duration Mars surface landers.', surfaceId: 'mars-globe' },
          { tick: 1997, label: 'Pathfinder · Sojourner', description: 'First wheeled rover operates on Mars in Ares Vallis.', surfaceId: 'mars-globe' },
          { tick: 2004, label: 'Spirit & Opportunity', description: 'Twin Mars Exploration Rovers land in Gusev Crater and Meridiani Planum.', surfaceId: 'mars-globe' },
          { tick: 2012, label: 'Curiosity', description: 'Mars Science Laboratory arrives in Gale Crater beneath Aeolis Mons.', surfaceId: 'mars-globe' },
          { tick: 2018, label: 'InSight', description: 'Geophysical lander begins seismic monitoring on Elysium Planitia.', surfaceId: 'mars-globe' },
          { tick: 2021, label: 'Perseverance', description: 'Rover and Ingenuity helicopter land in Jezero Crater.', surfaceId: 'mars-globe' },
        ],
        spatial: {
          crs: 'spherical-lonlat',
          radiusKm: 3389.5,
          bounds: [-180, -90, 180, 90],
          defaultCenter: [-10, 6],
          defaultZoom: 1.85,
          minZoom: 0.6,
          maxZoom: 7,
        },
        semanticLayers: {
          polities: {
            label: 'Martian regions & basins',
            description: 'Major volcanic provinces, impact basins, and plains from the IAU Gazetteer.',
            sourceAsset: 'surfaces/mars-globe/polities.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          settlements: {
            label: 'Mars landers & rovers',
            description: 'Dated robotic exploration missions from Viking 1 (1976 CE) through Perseverance (2021 CE).',
            sourceAsset: 'surfaces/mars-globe/settlements.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-year',
            defaultVisible: true,
          },
          sites: {
            label: 'Volcanoes & craters',
            description: 'Olympus Mons, Tharsis Montes, Gale Crater, Jezero Crater, and prominent Martian landmarks.',
            sourceAsset: 'surfaces/mars-globe/sites.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Canyons & rover traverses',
            description: 'Valles Marineris canyon axis and historic Opportunity, Curiosity, and Perseverance rover traverses.',
            sourceAsset: 'surfaces/mars-globe/detail-network.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-year',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: false,
          coastalRipples: false,
          periodShips: false,
          decals: false,
          graticule: true,
          compassRose: false,
          engravedMapArt: false,
        },
        stylePresets: [
          {
            id: 'martian-atlas',
            label: 'Martian Ochre',
            groundHex: '#d7a583',
            waterHex: '#c38b67',
            inkHex: '#2b1810',
            accentHex: '#95421d',
            reliefOn: false,
          },
          {
            id: 'martian-night',
            label: 'Martian Night',
            groundHex: '#5c3325',
            waterHex: '#0b090d',
            inkHex: '#f6ede4',
            accentHex: '#ef935b',
            reliefOn: false,
          },
        ],
        portals: [
          {
            portalId: 'mars-to-earth',
            label: 'Return to Earth',
            fromPosition: [-22, -46],
            targetSurfaceId: 'earth-globe',
            targetPosition: [15, 28],
            targetZoom: 1.5,
            kind: 'orbital-transfer',
          },
          {
            portalId: 'mars-to-moon',
            label: 'Transfer to The Moon',
            fromPosition: [44, 52],
            targetSurfaceId: 'moon-globe',
            targetPosition: [8, 12],
            targetZoom: 1.9,
            kind: 'orbital-transfer',
          },
        ],
      },
    ],
    attachPortals: [
      {
        fromSurfaceId: 'earth-globe',
        portal: {
          portalId: 'earth-to-moon',
          label: 'The Moon',
          fromPosition: [-80.604, 28.608],
          targetSurfaceId: 'moon-globe',
          targetPosition: [23.473, 0.674],
          targetZoom: 1.6,
          kind: 'orbital-transfer',
        },
      },
      {
        fromSurfaceId: 'earth-globe',
        portal: {
          portalId: 'earth-to-mars',
          label: 'Mars',
          fromPosition: [-80.577, 28.562],
          targetSurfaceId: 'mars-globe',
          targetPosition: [25, 10],
          targetZoom: 1.4,
          kind: 'orbital-transfer',
        },
      },
    ],
  }
}

function buildMoonLayers() {
  const land = fullPlanetRegolithCollection('Lunar Highlands', 'moon-highlands')

  const polities = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'iau:moon:mare-tranquillitatis',
        properties: {
          name: 'Mare Tranquillitatis',
          kind: 'mare',
          colorHex: '#6e737b',
          description: 'Sea of Tranquility — dark basaltic plain on the lunar near side where Apollo 11 landed in 1969 CE.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(31.4, 8.5, 14.5, 11.0) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:mare-imbrium',
        properties: {
          name: 'Mare Imbrium',
          kind: 'mare',
          colorHex: '#656b74',
          description: 'Sea of Showers — vast multi-ring impact basin (1,145 km diameter) bordered by Montes Apenninus.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-15.6, 32.8, 22.0, 17.5) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:mare-serenitatis',
        properties: {
          name: 'Mare Serenitatis',
          kind: 'mare',
          colorHex: '#6a7078',
          description: 'Sea of Serenity — circular basaltic basin northeast of Mare Imbrium, site of Apollo 17 on its eastern rim.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(17.5, 28.0, 12.5, 10.5) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:mare-crisium',
        properties: {
          name: 'Mare Crisium',
          kind: 'mare',
          colorHex: '#5e646c',
          description: 'Sea of Crises — isolated elliptical basalt basin on the northeastern near side.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(59.1, 17.0, 9.5, 7.5) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:mare-fecunditatis',
        properties: {
          name: 'Mare Fecunditatis',
          kind: 'mare',
          colorHex: '#727780',
          description: 'Sea of Fertility — eastern near-side basaltic plain south of Mare Crisium.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(51.3, -7.8, 13.5, 12.0) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:oceanus-procellarum',
        properties: {
          name: 'Oceanus Procellarum',
          kind: 'mare',
          colorHex: '#616770',
          description: 'Ocean of Storms — largest lunar mare stretching over 2,500 km across the western near side.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-54.0, 14.0, 26.0, 28.0) },
      },
      {
        type: 'Feature',
        id: 'iau:moon:south-pole-aitken',
        properties: {
          name: 'South Pole–Aitken Basin',
          kind: 'basin',
          colorHex: '#565c66',
          description: 'Largest and deepest impact basin on the Moon (~2,500 km across), spanning the southern far side.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-155.0, -53.0, 24.0, 20.0) },
      },
    ],
  }

  const sites = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'iau:moon:crater-tycho',
        properties: { name: 'Tycho', kind: 'crater', description: 'Prominent 85 km ray crater in the southern lunar highlands.' },
        geometry: { type: 'Point', coordinates: [-11.2, -43.3] },
      },
      {
        type: 'Feature',
        id: 'iau:moon:crater-copernicus',
        properties: { name: 'Copernicus', kind: 'crater', description: '93 km terraced impact crater on the eastern border of Oceanus Procellarum.' },
        geometry: { type: 'Point', coordinates: [-20.1, 9.6] },
      },
      {
        type: 'Feature',
        id: 'iau:moon:crater-kepler',
        properties: { name: 'Kepler', kind: 'crater', description: '31 km bright-rayed crater in Oceanus Procellarum.' },
        geometry: { type: 'Point', coordinates: [-38.0, 8.1] },
      },
      {
        type: 'Feature',
        id: 'iau:moon:crater-aristarchus',
        properties: { name: 'Aristarchus', kind: 'crater', description: '40 km high-albedo crater on the Aristarchus Plateau.' },
        geometry: { type: 'Point', coordinates: [-47.5, 23.7] },
      },
      {
        type: 'Feature',
        id: 'iau:moon:crater-plato',
        properties: { name: 'Plato', kind: 'crater', description: '101 km lava-flooded crater on the northern rim of Mare Imbrium.' },
        geometry: { type: 'Point', coordinates: [-9.3, 51.6] },
      },
      {
        type: 'Feature',
        id: 'iau:moon:crater-shackleton',
        properties: { name: 'Shackleton', kind: 'crater', description: '21 km permanently shadowed crater at the lunar south pole.' },
        geometry: { type: 'Point', coordinates: [129.8, -84.8] },
      },
    ],
  }

  const settlements = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'mission:moon:luna-2',
        properties: {
          name: 'Luna 2',
          kind: 'mission',
          startTick: 1959,
          description: 'Soviet spacecraft (14 Sept 1959 CE) — first human-made object to reach the lunar surface, east of Mare Imbrium.',
        },
        geometry: { type: 'Point', coordinates: [0.0, 29.1] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:luna-9',
        properties: {
          name: 'Luna 9',
          kind: 'mission',
          startTick: 1966,
          description: 'Soviet lander (3 Feb 1966 CE) — first survivable soft landing on another celestial body, in Oceanus Procellarum.',
        },
        geometry: { type: 'Point', coordinates: [-64.37, 7.08] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-11',
        properties: {
          name: 'Apollo 11 · Tranquility Base',
          kind: 'mission',
          isCapital: true,
          startTick: 1969,
          description: 'NASA crewed lunar landing (20 July 1969 CE) — Neil Armstrong and Buzz Aldrin land on Mare Tranquillitatis.',
        },
        geometry: { type: 'Point', coordinates: [23.473, 0.674] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-12',
        properties: {
          name: 'Apollo 12',
          kind: 'mission',
          startTick: 1969,
          description: 'NASA crewed landing (19 Nov 1969 CE) — pinpoint touchdown in Oceanus Procellarum near Surveyor 3.',
        },
        geometry: { type: 'Point', coordinates: [-23.422, -3.012] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-14',
        properties: {
          name: 'Apollo 14',
          kind: 'mission',
          startTick: 1971,
          description: 'NASA crewed mission (5 Feb 1971 CE) — Fra Mauro Highlands exploration.',
        },
        geometry: { type: 'Point', coordinates: [-17.471, -3.645] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-15',
        properties: {
          name: 'Apollo 15 · Hadley-Apennine',
          kind: 'mission',
          isCapital: true,
          startTick: 1971,
          description: 'NASA J-mission (30 July 1971 CE) — first deployment of the Lunar Roving Vehicle along Hadley Rille.',
        },
        geometry: { type: 'Point', coordinates: [3.634, 26.132] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-16',
        properties: {
          name: 'Apollo 16',
          kind: 'mission',
          startTick: 1972,
          description: 'NASA crewed mission (21 April 1972 CE) — Descartes lunar highlands geological survey.',
        },
        geometry: { type: 'Point', coordinates: [15.501, -8.973] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:apollo-17',
        properties: {
          name: 'Apollo 17 · Taurus-Littrow',
          kind: 'mission',
          isCapital: true,
          startTick: 1972,
          description: 'NASA crewed mission (11 Dec 1972 CE) — final Apollo landing and 35.9 km rover expedition.',
        },
        geometry: { type: 'Point', coordinates: [30.772, 20.191] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:change-4',
        properties: {
          name: 'Chang’e 4 · Von Kármán',
          kind: 'mission',
          startTick: 2019,
          description: 'CNSA lander and Yutu-2 rover (3 Jan 2019 CE) — first soft landing on the lunar far side.',
        },
        geometry: { type: 'Point', coordinates: [177.599, -45.445] },
      },
      {
        type: 'Feature',
        id: 'mission:moon:chandrayaan-3',
        properties: {
          name: 'Chandrayaan-3 · Statio Shiv Shakti',
          kind: 'mission',
          startTick: 2023,
          description: 'ISRO Vikram lander and Pragyan rover (23 Aug 2023 CE) — first soft landing in the south-polar region.',
        },
        geometry: { type: 'Point', coordinates: [32.319, -69.373] },
      },
    ],
  }

  const detailNetwork = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'traverse:moon:apollo-15',
        properties: {
          name: 'Apollo 15 LRV Traverse (27.9 km)',
          kind: 'traverse',
          startTick: 1971,
          colorHex: '#d96b27',
          strokeWidth: 2.6,
          description: 'Three Lunar Roving Vehicle EVA loops across Hadley Rille and Mons Hadley Delta.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[3.63, 26.13], [3.55, 25.92], [3.78, 25.98], [3.42, 26.18], [3.63, 26.13]],
        },
      },
      {
        type: 'Feature',
        id: 'traverse:moon:apollo-16',
        properties: {
          name: 'Apollo 16 LRV Traverse (26.7 km)',
          kind: 'traverse',
          startTick: 1972,
          colorHex: '#d96b27',
          strokeWidth: 2.6,
          description: 'Lunar Roving Vehicle sampling drives to Stone Mountain and North Ray Crater.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[15.50, -8.97], [15.42, -9.15], [15.58, -9.10], [15.48, -8.78], [15.50, -8.97]],
        },
      },
      {
        type: 'Feature',
        id: 'traverse:moon:apollo-17',
        properties: {
          name: 'Apollo 17 LRV Traverse (35.9 km)',
          kind: 'traverse',
          startTick: 1972,
          colorHex: '#d96b27',
          strokeWidth: 2.6,
          description: 'Longest crewed lunar rover expedition across Taurus-Littrow valley and Shorty Crater.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[30.77, 20.19], [30.52, 20.10], [30.58, 20.32], [30.92, 20.28], [30.77, 20.19]],
        },
      },
    ],
  }

  return { land, polities, sites, settlements, detailNetwork }
}

function buildMarsLayers() {
  const land = fullPlanetRegolithCollection('Martian Surface', 'mars-regolith')

  const polities = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'iau:mars:tharsis',
        properties: {
          name: 'Tharsis',
          kind: 'region',
          colorHex: '#b86342',
          description: 'Immense western volcanic plateau crowned by Olympus Mons and the three Tharsis Montes.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-108.0, 2.0, 26.0, 24.0) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:olympus-mons-edifice',
        properties: {
          name: 'Olympus Mons',
          kind: 'region',
          colorHex: '#9e4730',
          description: 'Largest shield volcano in the Solar System (21.9 km high, ~600 km across).',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-133.8, 18.65, 8.5, 6.5) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:valles-marineris',
        properties: {
          name: 'Valles Marineris',
          kind: 'region',
          colorHex: '#7e3322',
          description: '4,000 km equatorial rift canyon system up to 7 km deep east of Tharsis.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[-96, -3], [-68, -6], [-44, -12], [-46, -17], [-72, -12], [-96, -9], [-96, -3]]],
        },
      },
      {
        type: 'Feature',
        id: 'iau:mars:hellas-planitia',
        properties: {
          name: 'Hellas Planitia',
          kind: 'basin',
          colorHex: '#c68a64',
          description: '2,300 km southern impact basin and lowest surface elevation on Mars.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(70.0, -42.4, 22.0, 15.5) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:elysium-planitia',
        properties: {
          name: 'Elysium Planitia',
          kind: 'region',
          colorHex: '#b87654',
          description: 'Broad equatorial volcanic plain hosting Mars’s second largest volcanic province and the InSight lander.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(147.2, 3.0, 20.0, 14.0) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:utopia-planitia',
        properties: {
          name: 'Utopia Planitia',
          kind: 'basin',
          colorHex: '#aa6d4e',
          description: '3,300 km northern lowland impact basin explored by Viking 2.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(117.5, 46.7, 28.0, 17.0) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:chryse-planitia',
        properties: {
          name: 'Chryse Planitia',
          kind: 'region',
          colorHex: '#c07f5b',
          description: 'Smooth northern plain fed by ancient outflow channels; landing region of Viking 1 and Pathfinder.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-40.0, 26.0, 16.0, 13.0) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:acidalia-planitia',
        properties: {
          name: 'Acidalia Planitia',
          kind: 'region',
          colorHex: '#895644',
          description: 'Dark northern plain between Tharsis and Arabia Terra.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(-21.3, 49.8, 22.0, 14.0) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:isidis-planitia',
        properties: {
          name: 'Isidis Planitia',
          kind: 'basin',
          colorHex: '#be805a',
          description: '1,200 km impact basin bordered on the northwest by Jezero Crater.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(87.0, 12.9, 13.0, 10.5) },
      },
      {
        type: 'Feature',
        id: 'iau:mars:syrtis-major',
        properties: {
          name: 'Syrtis Major Planum',
          kind: 'region',
          colorHex: '#6a4236',
          description: 'Prominent low-relief dark basaltic shield volcano visible from Earth telescopes.',
        },
        geometry: { type: 'Polygon', coordinates: sphericalEllipsePolygon(67.2, 8.4, 10.0, 11.5) },
      },
    ],
  }

  const sites = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'iau:mars:olympus-mons',
        properties: { name: 'Olympus Mons', kind: 'volcano', description: '21.9 km shield volcano — tallest planetary mountain in the Solar System.' },
        geometry: { type: 'Point', coordinates: [-133.8, 18.65] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:ascraeus-mons',
        properties: { name: 'Ascraeus Mons', kind: 'volcano', description: 'Northernmost and tallest (18.2 km) of the three Tharsis Montes shield volcanoes.' },
        geometry: { type: 'Point', coordinates: [-104.08, 11.92] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:pavonis-mons',
        properties: { name: 'Pavonis Mons', kind: 'volcano', description: 'Central equatorial volcano of the Tharsis Montes chain.' },
        geometry: { type: 'Point', coordinates: [-112.96, 1.48] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:arsia-mons',
        properties: { name: 'Arsia Mons', kind: 'volcano', description: 'Southernmost of the three Tharsis Montes with a 110 km summit caldera.' },
        geometry: { type: 'Point', coordinates: [-120.09, -8.26] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:gale-crater',
        properties: { name: 'Gale Crater · Aeolis Mons', kind: 'crater', description: '154 km ancient lake-bed crater with the 5.5 km central layered peak Aeolis Mons (Mount Sharp).' },
        geometry: { type: 'Point', coordinates: [137.44, -5.4] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:jezero-crater',
        properties: { name: 'Jezero Crater', kind: 'crater', description: '45 km crater preserving a dramatic ancient river delta on the western rim of Isidis Planitia.' },
        geometry: { type: 'Point', coordinates: [77.58, 18.38] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:gusev-crater',
        properties: { name: 'Gusev Crater', kind: 'crater', description: '166 km crater entered by Ma’adim Vallis and explored by the Spirit rover.' },
        geometry: { type: 'Point', coordinates: [175.47, -14.58] },
      },
      {
        type: 'Feature',
        id: 'iau:mars:meridiani-planum',
        properties: { name: 'Meridiani Planum', kind: 'landmark', description: 'Hematite-rich equatorial plain defining the Martian prime meridian.' },
        geometry: { type: 'Point', coordinates: [-5.53, -1.95] },
      },
    ],
  }

  const settlements = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'mission:mars:viking-1',
        properties: {
          name: 'Viking 1',
          kind: 'mission',
          isCapital: true,
          startTick: 1976,
          description: 'NASA lander (20 July 1976 CE) — first long-duration operational spacecraft on Mars, in Chryse Planitia.',
        },
        geometry: { type: 'Point', coordinates: [-47.95, 22.27] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:viking-2',
        properties: {
          name: 'Viking 2',
          kind: 'mission',
          startTick: 1976,
          description: 'NASA lander (3 Sept 1976 CE) — northern-latitude exploration in Utopia Planitia.',
        },
        geometry: { type: 'Point', coordinates: [134.26, 47.67] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:pathfinder',
        properties: {
          name: 'Mars Pathfinder · Sojourner',
          kind: 'mission',
          startTick: 1997,
          description: 'NASA lander and Sojourner rover (4 July 1997 CE) — first wheeled rover on Mars, in Ares Vallis.',
        },
        geometry: { type: 'Point', coordinates: [-33.22, 19.13] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:spirit',
        properties: {
          name: 'Spirit',
          kind: 'mission',
          startTick: 2004,
          description: 'NASA Mars Exploration Rover (4 Jan 2004 CE) — explored Gusev Crater and the Columbia Hills.',
        },
        geometry: { type: 'Point', coordinates: [175.47, -14.57] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:opportunity',
        properties: {
          name: 'Opportunity',
          kind: 'mission',
          startTick: 2004,
          endTick: 2018,
          description: 'NASA Mars Exploration Rover (25 Jan 2004 – June 2018 CE) — drove 45.16 km across Meridiani Planum.',
        },
        geometry: { type: 'Point', coordinates: [-5.53, -1.95] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:phoenix',
        properties: {
          name: 'Phoenix',
          kind: 'mission',
          startTick: 2008,
          description: 'NASA polar lander (25 May 2008 CE) — verified shallow subsurface water ice in Vastitas Borealis.',
        },
        geometry: { type: 'Point', coordinates: [-125.75, 68.22] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:curiosity',
        properties: {
          name: 'Curiosity',
          kind: 'mission',
          isCapital: true,
          startTick: 2012,
          description: 'NASA Mars Science Laboratory rover (6 Aug 2012 CE) — ascending Mount Sharp in Gale Crater.',
        },
        geometry: { type: 'Point', coordinates: [137.44, -4.59] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:insight',
        properties: {
          name: 'InSight',
          kind: 'mission',
          startTick: 2018,
          description: 'NASA geophysical lander (26 Nov 2018 CE) — recorded over 1,300 marsquakes on Elysium Planitia.',
        },
        geometry: { type: 'Point', coordinates: [135.62, 4.50] },
      },
      {
        type: 'Feature',
        id: 'mission:mars:perseverance',
        properties: {
          name: 'Perseverance',
          kind: 'mission',
          isCapital: true,
          startTick: 2021,
          description: 'NASA rover and Ingenuity helicopter (18 Feb 2021 CE) — sampling the ancient river delta in Jezero Crater.',
        },
        geometry: { type: 'Point', coordinates: [77.45, 18.44] },
      },
    ],
  }

  const detailNetwork = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'canyon:mars:valles-marineris-axis',
        properties: {
          name: 'Valles Marineris Canyon Axis',
          kind: 'canyon',
          colorHex: '#6c2b1c',
          strokeWidth: 3.0,
          description: 'Main east-west rift axis spanning Noctis Labyrinthus, Coprates Chasma, and Eos Chasma.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[-95, -6], [-82, -7.5], [-68, -9.5], [-55, -12.5], [-45, -14.5]],
        },
      },
      {
        type: 'Feature',
        id: 'traverse:mars:opportunity',
        properties: {
          name: 'Opportunity Traverse (45.16 km)',
          kind: 'traverse',
          startTick: 2004,
          endTick: 2018,
          colorHex: '#f0944d',
          strokeWidth: 2.6,
          description: 'Marathon traverse from Eagle Crater through Endurance and Victoria Craters to Endeavour Crater.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[-5.53, -1.95], [-5.46, -2.08], [-5.36, -2.24], [-5.28, -2.35]],
        },
      },
      {
        type: 'Feature',
        id: 'traverse:mars:curiosity',
        properties: {
          name: 'Curiosity Traverse (Gale Crater)',
          kind: 'traverse',
          startTick: 2012,
          colorHex: '#f0944d',
          strokeWidth: 2.6,
          description: 'Bradbury Landing southwest across Yellowknife Bay and up the foothills of Aeolis Mons.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[137.44, -4.59], [137.40, -4.68], [137.36, -4.77], [137.39, -4.86]],
        },
      },
      {
        type: 'Feature',
        id: 'traverse:mars:perseverance',
        properties: {
          name: 'Perseverance Traverse (Jezero Delta)',
          kind: 'traverse',
          startTick: 2021,
          colorHex: '#f0944d',
          strokeWidth: 2.6,
          description: 'Octavia E. Butler Landing across Seitah and up the western Jezero river delta front.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[77.45, 18.44], [77.42, 18.42], [77.38, 18.46], [77.33, 18.50]],
        },
      },
    ],
  }

  return { land, polities, sites, settlements, detailNetwork }
}

let cachedBundle = null

/**
 * Builds the complete deterministic Moon & Mars surface-extension showcase bundle
 * (`minnex.study-world-extension/1` extending `worldId: 'earth'`).
 */
export function buildSolarSystemShowcaseBundle() {
  if (cachedBundle) return cachedBundle

  const extensionManifest = buildWorldExtensionManifest()
  const moon = buildMoonLayers()
  const mars = buildMarsLayers()

  const rawFiles = [
    { id: 'world-extension', path: 'world-extension.json', role: 'world-extension-manifest', content: jsonBuffer(extensionManifest) },
    { id: 'moon-land', path: 'surfaces/moon-globe/land.geojson.gz', role: 'surface-land', content: gzipJsonBuffer(moon.land) },
    { id: 'moon-polities', path: 'surfaces/moon-globe/polities.geojson.gz', role: 'layer:polities', content: gzipJsonBuffer(moon.polities) },
    { id: 'moon-sites', path: 'surfaces/moon-globe/sites.geojson.gz', role: 'layer:sites', content: gzipJsonBuffer(moon.sites) },
    { id: 'moon-settlements', path: 'surfaces/moon-globe/settlements.geojson.gz', role: 'layer:settlements', content: gzipJsonBuffer(moon.settlements) },
    { id: 'moon-detail-network', path: 'surfaces/moon-globe/detail-network.geojson.gz', role: 'layer:detail-network', content: gzipJsonBuffer(moon.detailNetwork) },
    { id: 'mars-land', path: 'surfaces/mars-globe/land.geojson.gz', role: 'surface-land', content: gzipJsonBuffer(mars.land) },
    { id: 'mars-polities', path: 'surfaces/mars-globe/polities.geojson.gz', role: 'layer:polities', content: gzipJsonBuffer(mars.polities) },
    { id: 'mars-sites', path: 'surfaces/mars-globe/sites.geojson.gz', role: 'layer:sites', content: gzipJsonBuffer(mars.sites) },
    { id: 'mars-settlements', path: 'surfaces/mars-globe/settlements.geojson.gz', role: 'layer:settlements', content: gzipJsonBuffer(mars.settlements) },
    { id: 'mars-detail-network', path: 'surfaces/mars-globe/detail-network.geojson.gz', role: 'layer:detail-network', content: gzipJsonBuffer(mars.detailNetwork) },
  ]

  const files = rawFiles.map((entry) => ({
    id: entry.id,
    path: entry.path,
    role: entry.role,
    bytes: entry.content.length,
    sha256: sha256Hex(entry.content),
    content: entry.content,
  }))
  const filesByPath = new Map(files.map((entry) => [entry.path, entry]))
  const totalBytes = files.reduce((sum, entry) => sum + entry.bytes, 0)

  cachedBundle = {
    id: SOLAR_SYSTEM_SHOWCASE_ID,
    worldId: 'earth',
    extendsWorldId: 'earth',
    version: SOLAR_SYSTEM_SHOWCASE_VERSION,
    title: 'The Moon & Mars — Historic Exploration',
    summary: 'Optional NASA/USGS/IAU showcase adding 3D globes of The Moon and Mars under Earth’s BCE/CE timeline, with lunar maria, Martian basins and volcanoes, and dated robotic & crewed landing sites (1959–2023 CE).',
    sourceName: 'NASA, USGS, and IAU Gazetteer of Planetary Nomenclature',
    sourceUrl: USGS_SOURCE_URL,
    license: SOLAR_SYSTEM_LICENSE,
    extensionManifest,
    files,
    filesByPath,
    totalBytes,
  }
  return cachedBundle
}

/** Catalog resource entry registered into CatalogRegistry (starter: false, offline 1-click install). */
export function solarSystemShowcaseResourceDefinition() {
  const bundle = buildSolarSystemShowcaseBundle()
  return {
    id: SOLAR_SYSTEM_SHOWCASE_ID,
    starter: false,
    kind: 'map',
    category: 'maps',
    worldId: 'earth',
    trustTier: 'official',
    title: bundle.title,
    summary: bundle.summary,
    sourceName: bundle.sourceName,
    sourceUrl: bundle.sourceUrl,
    reviewedVersion: SOLAR_SYSTEM_SHOWCASE_VERSION,
    publishedVersion: SOLAR_SYSTEM_SHOWCASE_VERSION,
    rights: 'CC0 1.0 / Public Domain (NASA, USGS Astrogeology Science Center, and IAU Gazetteer of Planetary Nomenclature).',
    attribution: SOLAR_SYSTEM_LICENSE.attribution,
    scope: '2 spherical planetary globes (The Moon & Mars), 17 IAU maria & Martian regions, 14 major craters & volcanoes, 19 dated missions (1959–2023 CE), and 6 rover traverse tracks',
    estimatedDownloadBytes: bundle.totalBytes,
    requiredDiskBytes: bundle.totalBytes * 3,
    dependentCapabilities: ['The Moon 3D exploration globe', 'Mars 3D exploration globe', 'Space-age mission timeline'],
    validator: {
      kind: 'study-showcase',
      showcaseId: SOLAR_SYSTEM_SHOWCASE_ID,
      worldExtensionAssetId: 'world-extension',
    },
    assets: bundle.files.map((file) => ({
      id: file.id,
      name: file.path,
      kind: 'download',
      url: `${USGS_SOURCE_URL}#${encodeURIComponent(file.path)}`,
      acquisition: { kind: 'bundled-showcase', showcaseId: SOLAR_SYSTEM_SHOWCASE_ID },
      bytes: file.bytes,
      sha256: file.sha256,
    })),
  }
}
