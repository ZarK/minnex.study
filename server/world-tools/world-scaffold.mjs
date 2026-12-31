// Scaffolder for `minnex-study world init <dir>`.
// Generates a complete, schema-valid `minnex.study-world/1` project with GeoJSON layers,
// multi-era calendar, optional multi-surface hierarchy (planar overview + spherical planet
// + multi-deck orbital structure with bidirectional portals), `lineage.json`, and README.

import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

const SLUG_CLEAN_RE = /[^a-z0-9._-]+/gu

function slugify(raw, fallback = 'custom-world') {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, '-')
    .replace(SLUG_CLEAN_RE, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60)
  return cleaned && /^[a-z0-9]/u.test(cleaned) ? cleaned : fallback
}

function titleCase(slug) {
  return String(slug)
    .split(/[-_.\s]+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

function buildCalendarFromEras(rawEras, worldTitle) {
  const tokens = typeof rawEras === 'string' && rawEras.trim()
    ? rawEras.split(',').map((item) => item.trim()).filter(Boolean)
    : ['FA', 'SA', 'TA']

  const uniqueShorts = []
  const seen = new Set()
  for (const token of tokens) {
    const shortLabel = token.slice(0, 24)
    const key = shortLabel.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      uniqueShorts.push(shortLabel)
    }
  }
  if (uniqueShorts.length === 0) uniqueShorts.push('AE')

  if (uniqueShorts.length === 1) {
    const short = uniqueShorts[0]
    return {
      id: slugify(`${short}-calendar`, 'world-calendar'),
      label: `${worldTitle} Reckoning`,
      unitLabel: 'year',
      epochTick: 0,
      minTick: 1,
      maxTick: 1000,
      defaultTick: 350,
      eras: [
        {
          id: slugify(short, 'era-1'),
          label: `${short} Era`,
          shortLabel: short,
          direction: 'up',
          startTick: null,
          endTick: null,
          displayOrigin: 1,
        },
      ],
      scrubberMilestones: [
        { tick: 1, label: 'Founding Accord', description: `Beginning of the ${short} reckoning.` },
        { tick: 350, label: 'High Charter', description: 'Height of the central realms.' },
        { tick: 750, label: 'Late Compact', description: 'Realignment of the frontier holds.' },
      ],
    }
  }

  if (uniqueShorts.length === 2) {
    const [first, second] = uniqueShorts
    return {
      id: slugify(`${first}-${second}-calendar`, 'world-calendar'),
      label: `${worldTitle} Reckoning`,
      unitLabel: 'year',
      epochTick: 0,
      minTick: -500,
      maxTick: 900,
      defaultTick: 320,
      eras: [
        {
          id: slugify(first, 'era-1'),
          label: `Before ${second}`,
          shortLabel: first,
          direction: 'down',
          startTick: null,
          endTick: 0,
          displayOrigin: 1,
        },
        {
          id: slugify(second, 'era-2'),
          label: `${second} Era`,
          shortLabel: second,
          direction: 'up',
          startTick: 1,
          endTick: null,
          displayOrigin: 1,
        },
      ],
      scrubberMilestones: [
        { tick: -250, label: 'Early Charter', description: `Early realms of ${first}.` },
        { tick: 1, label: 'Epoch Turning', description: `Start of ${second}.` },
        { tick: 320, label: 'High Concord', description: 'Peak territorial consolidation.' },
        { tick: 700, label: 'Frontier Wars', description: 'Border shifts across the outer march.' },
      ],
    }
  }

  // Three or more eras: first era counts down (or starts open <= 0), middle eras span 500 ticks each,
  // final era runs open-ended upward. Every adjacent pair satisfies prev.endTick + 1 === next.startTick.
  const eras = []
  const milestones = []
  const spanPerEra = 500
  const minTick = -spanPerEra
  let cursor = 1

  for (let i = 0; i < uniqueShorts.length; i += 1) {
    const short = uniqueShorts[i]
    const id = slugify(`${short}-era-${i + 1}`, `era-${i + 1}`)
    if (i === 0) {
      eras.push({
        id,
        label: `${short} Era`,
        shortLabel: short,
        direction: 'down',
        startTick: null,
        endTick: 0,
        displayOrigin: 1,
      })
      milestones.push({
        tick: -240,
        label: `Founding of ${worldTitle}`,
        description: `Early chronicles of ${short}.`,
      })
    } else if (i === uniqueShorts.length - 1) {
      const startTick = cursor
      eras.push({
        id,
        label: `${short} Era`,
        shortLabel: short,
        direction: 'up',
        startTick,
        endTick: null,
        displayOrigin: 1,
      })
      milestones.push({
        tick: startTick + 120,
        label: `${short} Ascendancy`,
        description: `Opening century of ${short}.`,
      })
    } else {
      const startTick = cursor
      const endTick = cursor + spanPerEra - 1
      eras.push({
        id,
        label: `${short} Era`,
        shortLabel: short,
        direction: 'up',
        startTick,
        endTick,
        displayOrigin: 1,
      })
      milestones.push({
        tick: startTick + 180,
        label: `${short} Concord`,
        description: `Central epoch of ${short}.`,
      })
      cursor = endTick + 1
    }
  }

  const maxTick = cursor + spanPerEra
  const defaultTick = milestones[1]?.tick ?? 180
  return {
    id: slugify(`${worldTitle}-calendar`, 'world-calendar'),
    label: `${worldTitle} Reckoning`,
    unitLabel: 'year',
    epochTick: 0,
    minTick,
    maxTick,
    defaultTick,
    eras,
    scrubberMilestones: milestones,
  }
}

function defaultLicense(trustTier, title) {
  if (trustTier === 'local') {
    return {
      spdx: 'LicenseRef-User-Personal',
      commercial: 'restricted',
      limits: ['Private personal world atlas on this device.'],
      attribution: `${title} (personal local atlas).`,
      acceptance: 'none',
    }
  }
  return {
    spdx: 'CC-BY-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    commercial: 'allowed',
    limits: [],
    attribution: `${title} World Atlas (CC BY-SA 4.0).`,
    acceptance: 'none',
  }
}

function singlePlanarFiles(worldId, title, calendar, trustTier) {
  const surfaceId = 'mainland'
  const ns = `world:${worldId}`
  const earlyEnd = calendar.defaultTick - 1
  const midStart = calendar.defaultTick
  const lateEnd = calendar.maxTick

  const worldManifest = {
    format: 'minnex.study-world/1',
    worldId,
    version: '1.0.0',
    title,
    summary: `Planar atlas of ${title} with dated realms, strongholds, landmarks, and trade roads.`,
    defaultSurfaceId: surfaceId,
    entityNamespace: ns,
    trustTier,
    license: defaultLicense(trustTier, title),
    calendar: {
      ...calendar,
      scrubberMilestones: calendar.scrubberMilestones.map((m) => ({ ...m, surfaceId })),
    },
    surfaces: [
      {
        surfaceId,
        parentSurfaceId: null,
        title: `${title} Mainland`,
        summary: 'Bounded planar continent with engraved parchment styling.',
        kind: 'continent',
        spatial: {
          crs: 'planar-bounds',
          bounds: [0, 0, 2000, 1400],
          unitScaleKm: 2,
          origin: 'bottom-left',
          defaultCenter: [1000, 700],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 8,
        },
        semanticLayers: {
          polities: {
            label: 'Kingdoms and holds',
            description: 'Dated realm borders across the eras.',
            sourceAsset: `surfaces/${surfaceId}/polities.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
            defaultOpacity: 0.52,
            defaultBlend: 'multiply',
          },
          settlements: {
            label: 'Strongholds and ports',
            sourceAsset: `surfaces/${surfaceId}/settlements.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          sites: {
            label: 'Ruins and shrines',
            sourceAsset: `surfaces/${surfaceId}/sites.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Highroads and rivers',
            sourceAsset: `surfaces/${surfaceId}/detail-network.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          craft: {
            label: 'Engraved parchment details',
            sourceFormat: 'procedural',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: true,
          coastalRipples: true,
          periodShips: false,
          decals: false,
          graticule: false,
          compassRose: true,
        },
        stylePresets: [
          {
            id: 'parchment-chronicle',
            label: 'Parchment chronicle',
            groundHex: '#f1e7ca',
            waterHex: '#ccd8cf',
            inkHex: '#2a2118',
            accentHex: '#95421d',
            reliefOn: false,
          },
        ],
        portals: [],
      },
    ],
  }

  const realmA = `${ns}:realm:northern-crown`
  const realmB = `${ns}:realm:sunward-league`

  const landGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:land:mainland`,
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [240, 260], [640, 190], [1180, 210], [1690, 320],
            [1780, 660], [1640, 1080], [1210, 1210], [680, 1170],
            [310, 960], [210, 610], [240, 260],
          ]],
        },
        properties: { name: `${title} Mainland`, kind: 'land' },
      },
    ],
  }

  const politiesGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: realmA,
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [320, 680], [740, 640], [1160, 720], [1180, 1120],
            [700, 1140], [340, 930], [320, 680],
          ]],
        },
        properties: {
          id: realmA,
          realmId: realmA,
          name: 'Northern Crown',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: lateEnd,
          description: 'Highland monarchy anchoring the northern marches.',
        },
      },
      {
        type: 'Feature',
        id: realmB,
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [760, 260], [1610, 340], [1690, 680], [1180, 710],
            [740, 620], [760, 260],
          ]],
        },
        properties: {
          id: realmB,
          realmId: realmB,
          name: 'Sunward League',
          kind: 'territory',
          startTick: midStart,
          endTick: lateEnd,
          description: 'Maritime mercantile confederacy of the southern harbors.',
        },
      },
      {
        type: 'Feature',
        id: `${ns}:realm:old-marches`,
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [760, 260], [1480, 320], [1520, 620], [760, 600], [760, 260],
          ]],
        },
        properties: {
          id: `${ns}:realm:old-marches`,
          realmId: `${ns}:realm:old-marches`,
          name: 'Old Southern Marches',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: earlyEnd,
          description: 'Early feudal provinces preceding the Sunward League.',
        },
      },
    ],
  }

  const settlementsGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:place:highwatch`,
        geometry: { type: 'Point', coordinates: [690, 910] },
        properties: {
          id: `${ns}:place:highwatch`,
          name: 'Highwatch',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Northern Crown',
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
      {
        type: 'Feature',
        id: `${ns}:place:sunport`,
        geometry: { type: 'Point', coordinates: [1320, 450] },
        properties: {
          id: `${ns}:place:sunport`,
          name: 'Sunport',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Sunward League',
          startTick: midStart,
          endTick: lateEnd,
        },
      },
    ],
  }

  const sitesGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:site:stone-arch`,
        geometry: { type: 'Point', coordinates: [1010, 720] },
        properties: {
          id: `${ns}:site:stone-arch`,
          name: 'Standing Arch of the Pass',
          kind: 'place',
          description: 'Ancient boundary monument marking the central pass.',
        },
      },
    ],
  }

  const detailGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:route:kingsway`,
        geometry: {
          type: 'LineString',
          coordinates: [[690, 910], [1010, 720], [1320, 450]],
        },
        properties: {
          id: `${ns}:route:kingsway`,
          name: 'The Great Kingsway',
          kind: 'road',
        },
      },
    ],
  }

  const lineage = buildStarterLineage(worldId, title, trustTier, surfaceId, realmA, calendar)
  return {
    worldManifest,
    lineage,
    assets: [
      [`surfaces/${surfaceId}/land.geojson`, landGeo],
      [`surfaces/${surfaceId}/polities.geojson`, politiesGeo],
      [`surfaces/${surfaceId}/settlements.geojson`, settlementsGeo],
      [`surfaces/${surfaceId}/sites.geojson`, sitesGeo],
      [`surfaces/${surfaceId}/detail-network.geojson`, detailGeo],
    ],
  }
}

function singleSphericalFiles(worldId, title, calendar, trustTier) {
  const surfaceId = 'planet-globe'
  const ns = `world:${worldId}`
  const midStart = calendar.defaultTick
  const lateEnd = calendar.maxTick
  const realmA = `${ns}:realm:equatorial-compact`

  const worldManifest = {
    format: 'minnex.study-world/1',
    worldId,
    version: '1.0.0',
    title,
    summary: `Spherical planetary atlas of ${title} with dated charters, ports, and orbital coordinates.`,
    defaultSurfaceId: surfaceId,
    entityNamespace: ns,
    trustTier,
    license: defaultLicense(trustTier, title),
    calendar: {
      ...calendar,
      scrubberMilestones: calendar.scrubberMilestones.map((m) => ({ ...m, surfaceId })),
    },
    surfaces: [
      {
        surfaceId,
        parentSurfaceId: null,
        title: `${title} Globe`,
        summary: 'Spherical lon/lat planetary body.',
        kind: 'globe',
        spatial: {
          crs: 'spherical-lonlat',
          radiusKm: 5120,
          bounds: [-180, -85, 180, 85],
          defaultCenter: [18, 22],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 10,
        },
        semanticLayers: {
          polities: {
            label: 'Planetary charters',
            sourceAsset: `surfaces/${surfaceId}/polities.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
            defaultOpacity: 0.48,
            defaultBlend: 'multiply',
          },
          settlements: {
            label: 'Cities and ports',
            sourceAsset: `surfaces/${surfaceId}/settlements.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          sites: {
            label: 'Landmarks and beacons',
            sourceAsset: `surfaces/${surfaceId}/sites.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Transit corridors',
            sourceAsset: `surfaces/${surfaceId}/detail-network.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: true,
          coastalRipples: true,
          graticule: true,
          compassRose: false,
        },
        portals: [],
      },
    ],
  }

  const landGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:land:prime-continent`,
        geometry: {
          type: 'Polygon',
          coordinates: [[[-25, -12], [58, -14], [64, 46], [-18, 50], [-25, -12]]],
        },
        properties: { name: 'Prime Continent', kind: 'land' },
      },
    ],
  }

  const politiesGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: realmA,
        geometry: {
          type: 'Polygon',
          coordinates: [[[-10, 4], [44, 4], [46, 38], [-8, 36], [-10, 4]]],
        },
        properties: {
          id: realmA,
          realmId: realmA,
          name: 'Equatorial Compact',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
    ],
  }

  const settlementsGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:place:meridian-port`,
        geometry: { type: 'Point', coordinates: [18, 22] },
        properties: {
          id: `${ns}:place:meridian-port`,
          name: 'Meridian Port',
          kind: 'settlement',
          isCapital: true,
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
      {
        type: 'Feature',
        id: `${ns}:place:east-citadel`,
        geometry: { type: 'Point', coordinates: [36, 15] },
        properties: {
          id: `${ns}:place:east-citadel`,
          name: 'East Citadel',
          kind: 'settlement',
          startTick: midStart,
          endTick: lateEnd,
        },
      },
    ],
  }

  const sitesGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:site:polar-observatory`,
        geometry: { type: 'Point', coordinates: [12, 42] },
        properties: {
          id: `${ns}:site:polar-observatory`,
          name: 'Northern Observatory',
          kind: 'place',
        },
      },
    ],
  }

  const detailGeo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:route:meridian-line`,
        geometry: { type: 'LineString', coordinates: [[18, 22], [36, 15]] },
        properties: { id: `${ns}:route:meridian-line`, name: 'Meridian Rail', kind: 'road' },
      },
    ],
  }

  const lineage = buildStarterLineage(worldId, title, trustTier, surfaceId, realmA, calendar)
  return {
    worldManifest,
    lineage,
    assets: [
      [`surfaces/${surfaceId}/land.geojson`, landGeo],
      [`surfaces/${surfaceId}/polities.geojson`, politiesGeo],
      [`surfaces/${surfaceId}/settlements.geojson`, settlementsGeo],
      [`surfaces/${surfaceId}/sites.geojson`, sitesGeo],
      [`surfaces/${surfaceId}/detail-network.geojson`, detailGeo],
    ],
  }
}

function multiSurfaceFiles(worldId, title, calendar, trustTier) {
  const ns = `world:${worldId}`
  const sectorId = 'sector-chart'
  const planetId = 'prime-planet'
  const stationId = 'orbital-station'
  const earlyEnd = calendar.defaultTick - 1
  const midStart = calendar.defaultTick
  const lateEnd = calendar.maxTick

  const sectorRealm = `${ns}:realm:core-compact`
  const frontierRealm = `${ns}:realm:outer-alliance`
  const planetRealm = `${ns}:realm:basin-charter`

  const milestones = calendar.scrubberMilestones.map((m, idx) => ({
    ...m,
    surfaceId: idx === 0 ? sectorId : idx === 1 ? planetId : stationId,
  }))

  const worldManifest = {
    format: 'minnex.study-world/1',
    worldId,
    version: '1.0.0',
    title,
    summary: `Multi-surface universe for ${title} linking a planar star chart, a spherical planet globe, and a two-deck orbital station.`,
    defaultSurfaceId: sectorId,
    entityNamespace: ns,
    trustTier,
    license: defaultLicense(trustTier, title),
    calendar: {
      ...calendar,
      scrubberMilestones: milestones,
    },
    surfaces: [
      {
        surfaceId: sectorId,
        parentSurfaceId: null,
        title: `${title} Star Chart`,
        summary: 'Planar celestial overview of star systems, faction zones, and jump corridors.',
        kind: 'celestial-overview',
        spatial: {
          crs: 'planar-bounds',
          bounds: [-500, -400, 500, 400],
          unitScaleKm: 1000000,
          origin: 'center',
          defaultCenter: [0, 0],
          defaultZoom: 1.4,
          minZoom: 0,
          maxZoom: 7,
        },
        semanticLayers: {
          polities: {
            label: 'Star leagues and compacts',
            description: 'Faction spheres of influence across the sector.',
            sourceAsset: `surfaces/${sectorId}/polities.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
            defaultOpacity: 0.44,
            defaultBlend: 'tint',
          },
          settlements: {
            label: 'Inhabited star systems',
            sourceAsset: `surfaces/${sectorId}/settlements.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Hyperlanes and beacons',
            sourceAsset: `surfaces/${sectorId}/detail-network.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'reference-frame': {
            label: 'Sector coordinate grid',
            sourceFormat: 'procedural',
            timeBehavior: 'reference',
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
        },
        stylePresets: [
          {
            id: 'star-chart',
            label: 'Star chart',
            groundHex: '#19222d',
            waterHex: '#0d131a',
            inkHex: '#f1ece0',
            accentHex: '#d47a52',
            reliefOn: false,
          },
        ],
        portals: [
          {
            portalId: `approach-${planetId}`,
            label: `Enter ${title} Prime`,
            fromPosition: [140, -60],
            targetSurfaceId: planetId,
            targetPosition: [16, 20],
            targetZoom: 2.2,
            kind: 'orbital-transfer',
          },
        ],
      },
      {
        surfaceId: planetId,
        parentSurfaceId: sectorId,
        title: `${title} Prime`,
        summary: 'Spherical rocky world with canyon spaceports and equatorial charters.',
        kind: 'globe',
        spatial: {
          crs: 'spherical-lonlat',
          radiusKm: 4820,
          bounds: [-180, -85, 180, 85],
          defaultCenter: [16, 20],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 10,
        },
        semanticLayers: {
          polities: {
            label: 'Basin charters',
            sourceAsset: `surfaces/${planetId}/polities.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
            defaultOpacity: 0.48,
            defaultBlend: 'multiply',
          },
          settlements: {
            label: 'Spaceports and domes',
            sourceAsset: `surfaces/${planetId}/settlements.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          sites: {
            label: 'Relay arrays and canyons',
            sourceAsset: `surfaces/${planetId}/sites.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: true,
          coastalRipples: true,
          periodShips: false,
          decals: false,
          graticule: true,
          compassRose: false,
        },
        portals: [
          {
            portalId: `ascend-${stationId}`,
            label: 'Dock at Orbital Station',
            fromPosition: [16, 20],
            targetSurfaceId: stationId,
            targetPosition: [150, 110],
            targetLevelId: 'deck-2',
            targetZoom: 2.5,
            kind: 'orbital-transfer',
          },
          {
            portalId: `return-${sectorId}`,
            label: `Return to ${title} Star Chart`,
            fromPosition: [-18, 10],
            targetSurfaceId: sectorId,
            targetPosition: [140, -60],
            targetZoom: 2,
            kind: 'warp-lane',
          },
        ],
      },
      {
        surfaceId: stationId,
        parentSurfaceId: planetId,
        title: `${title} Orbital Station`,
        summary: 'Two-deck rotating transfer ring in synchronous orbit.',
        kind: 'structure',
        levels: [
          {
            levelId: 'deck-1',
            label: 'Deck 1 · Command Sector',
            elevationOrder: 1,
            floorplanAsset: `surfaces/${stationId}/deck-1.geojson`,
          },
          {
            levelId: 'deck-2',
            label: 'Deck 2 · Docking Concourse',
            elevationOrder: 2,
            default: true,
            floorplanAsset: `surfaces/${stationId}/deck-2.geojson`,
          },
        ],
        spatial: {
          crs: 'planar-bounds',
          bounds: [0, 0, 300, 220],
          unitScaleKm: 0.002,
          origin: 'bottom-left',
          defaultCenter: [150, 110],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 6,
        },
        semanticLayers: {
          'detail-network': {
            label: 'Bulkheads and corridors',
            sourceAsset: `surfaces/${stationId}/bulkheads.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          sites: {
            label: 'Bays and chambers',
            sourceAsset: `surfaces/${stationId}/chambers.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          traces: {
            label: 'Telemetry logs',
            sourceAsset: `surfaces/${stationId}/traces.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: false,
          },
        },
        craft: {
          waterLines: false,
          coastalRipples: false,
          periodShips: false,
          decals: false,
          graticule: false,
          compassRose: false,
        },
        portals: [
          {
            portalId: `shuttle-${planetId}`,
            label: `Shuttle to ${title} Prime`,
            fromPosition: [150, 36],
            fromLevelId: 'deck-2',
            targetSurfaceId: planetId,
            targetPosition: [16, 20],
            targetZoom: 3,
            kind: 'landing-site',
          },
        ],
      },
    ],
  }

  const sectorPolities = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: sectorRealm,
        geometry: {
          type: 'Polygon',
          coordinates: [[[-360, -240], [20, -220], [40, 240], [-340, 260], [-360, -240]]],
        },
        properties: {
          id: sectorRealm,
          realmId: sectorRealm,
          name: 'Core Compact',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: lateEnd,
          description: 'Founding federation governing the inner systems.',
        },
      },
      {
        type: 'Feature',
        id: frontierRealm,
        geometry: {
          type: 'Polygon',
          coordinates: [[[50, -260], [390, -220], [410, 240], [60, 220], [50, -260]]],
        },
        properties: {
          id: frontierRealm,
          realmId: frontierRealm,
          name: 'Outer Rim Alliance',
          kind: 'territory',
          startTick: midStart,
          endTick: lateEnd,
          description: 'Independent frontier coalition around Prime System.',
        },
      },
      {
        type: 'Feature',
        id: `${ns}:realm:early-protectorate`,
        geometry: {
          type: 'Polygon',
          coordinates: [[[60, -210], [350, -190], [360, 180], [70, 170], [60, -210]]],
        },
        properties: {
          id: `${ns}:realm:early-protectorate`,
          realmId: `${ns}:realm:early-protectorate`,
          name: 'Rimward Protectorate',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: earlyEnd,
          description: 'Early colonial charter prior to the Outer Rim Alliance.',
        },
      },
    ],
  }

  const sectorSettlements = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:system:beacon-prime`,
        geometry: { type: 'Point', coordinates: [-180, 40] },
        properties: {
          id: `${ns}:system:beacon-prime`,
          name: 'Beacon Prime',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Core Compact',
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
      {
        type: 'Feature',
        id: `${ns}:system:prime-system`,
        geometry: { type: 'Point', coordinates: [140, -60] },
        properties: {
          id: `${ns}:system:prime-system`,
          name: `${title} Prime System`,
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Outer Rim Alliance',
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
      {
        type: 'Feature',
        id: `${ns}:system:drift-anchor`,
        geometry: { type: 'Point', coordinates: [280, 140] },
        properties: {
          id: `${ns}:system:drift-anchor`,
          name: 'Drift Anchor',
          kind: 'settlement',
          startTick: midStart,
          endTick: lateEnd,
        },
      },
    ],
  }

  const sectorLanes = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:lane:core-rim`,
        geometry: { type: 'LineString', coordinates: [[-180, 40], [140, -60], [280, 140]] },
        properties: { id: `${ns}:lane:core-rim`, name: 'Spine Transit Corridor', kind: 'route' },
      },
    ],
  }

  const planetLand = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:land:equatorial-shelf`,
        geometry: {
          type: 'Polygon',
          coordinates: [[[-32, -18], [62, -20], [72, 48], [-28, 52], [-32, -18]]],
        },
        properties: { name: 'Equatorial Shelf', kind: 'land' },
      },
    ],
  }

  const planetPolities = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: planetRealm,
        geometry: {
          type: 'Polygon',
          coordinates: [[[-12, 2], [44, 2], [48, 36], [-10, 38], [-12, 2]]],
        },
        properties: {
          id: planetRealm,
          realmId: planetRealm,
          name: 'Canyon Basin Charter',
          kind: 'territory',
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
    ],
  }

  const planetSettlements = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:place:starport-alpha`,
        geometry: { type: 'Point', coordinates: [16, 20] },
        properties: {
          id: `${ns}:place:starport-alpha`,
          name: 'Starport Alpha',
          kind: 'settlement',
          isCapital: true,
          startTick: calendar.minTick,
          endTick: lateEnd,
        },
      },
      {
        type: 'Feature',
        id: `${ns}:place:dune-outpost`,
        geometry: { type: 'Point', coordinates: [34, 12] },
        properties: {
          id: `${ns}:place:dune-outpost`,
          name: 'Dune Outpost',
          kind: 'settlement',
          startTick: midStart,
          endTick: lateEnd,
        },
      },
    ],
  }

  const planetSites = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:site:canyon-relay`,
        geometry: { type: 'Point', coordinates: [24, 28] },
        properties: { id: `${ns}:site:canyon-relay`, name: 'Deep Canyon Relay', kind: 'place' },
      },
    ],
  }

  const deck1Floor = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:deck:command-ring`,
        geometry: {
          type: 'Polygon',
          coordinates: [[[30, 30], [270, 30], [270, 190], [30, 190], [30, 30]]],
        },
        properties: { name: 'Command Sector Hull', kind: 'floorplan', levelId: 'deck-1' },
      },
    ],
  }

  const deck2Floor = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:deck:docking-ring`,
        geometry: {
          type: 'Polygon',
          coordinates: [[[20, 20], [280, 20], [280, 200], [20, 200], [20, 20]]],
        },
        properties: { name: 'Docking Concourse Ring', kind: 'floorplan', levelId: 'deck-2' },
      },
    ],
  }

  const stationBulkheads = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:bulkhead:d1-spine`,
        geometry: { type: 'LineString', coordinates: [[50, 110], [250, 110]] },
        properties: { id: `${ns}:bulkhead:d1-spine`, name: 'Command Spine Corridor', kind: 'corridor', levelId: 'deck-1' },
      },
      {
        type: 'Feature',
        id: `${ns}:bulkhead:d2-concourse`,
        geometry: { type: 'LineString', coordinates: [[40, 110], [260, 110]] },
        properties: { id: `${ns}:bulkhead:d2-concourse`, name: 'Docking Bay Concourse', kind: 'corridor', levelId: 'deck-2' },
      },
    ],
  }

  const stationChambers = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:chamber:bridge`,
        geometry: { type: 'Point', coordinates: [150, 140] },
        properties: { id: `${ns}:chamber:bridge`, name: 'Operations Bridge', kind: 'place', levelId: 'deck-1' },
      },
      {
        type: 'Feature',
        id: `${ns}:chamber:bay-01`,
        geometry: { type: 'Point', coordinates: [90, 110] },
        properties: { id: `${ns}:chamber:bay-01`, name: 'Docking Bay 01', kind: 'place', levelId: 'deck-2' },
      },
      {
        type: 'Feature',
        id: `${ns}:chamber:detention`,
        geometry: { type: 'Point', coordinates: [215, 110] },
        properties: { id: `${ns}:chamber:detention`, name: 'Customs Vault', kind: 'place', levelId: 'deck-2' },
      },
    ],
  }

  const stationTraces = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `${ns}:trace:beacon-log`,
        geometry: { type: 'Point', coordinates: [150, 110] },
        properties: {
          id: `${ns}:trace:beacon-log`,
          name: 'Transit Signal Log',
          kind: 'activity',
          levelId: 'deck-2',
          startTick: midStart,
          endTick: lateEnd,
        },
      },
    ],
  }

  const lineage = buildStarterLineage(worldId, title, trustTier, sectorId, sectorRealm, calendar)

  return {
    worldManifest,
    lineage,
    assets: [
      [`surfaces/${sectorId}/polities.geojson`, sectorPolities],
      [`surfaces/${sectorId}/settlements.geojson`, sectorSettlements],
      [`surfaces/${sectorId}/detail-network.geojson`, sectorLanes],
      [`surfaces/${planetId}/land.geojson`, planetLand],
      [`surfaces/${planetId}/polities.geojson`, planetPolities],
      [`surfaces/${planetId}/settlements.geojson`, planetSettlements],
      [`surfaces/${planetId}/sites.geojson`, planetSites],
      [`surfaces/${stationId}/deck-1.geojson`, deck1Floor],
      [`surfaces/${stationId}/deck-2.geojson`, deck2Floor],
      [`surfaces/${stationId}/bulkheads.geojson`, stationBulkheads],
      [`surfaces/${stationId}/chambers.geojson`, stationChambers],
      [`surfaces/${stationId}/traces.geojson`, stationTraces],
    ],
  }
}

function buildStarterLineage(worldId, title, trustTier, surfaceId, primaryRealmId, calendar) {
  const ns = `world:${worldId}`
  const start = Math.max(calendar.minTick, calendar.defaultTick - 40)
  const mid = calendar.defaultTick
  const end = Math.min(calendar.maxTick, calendar.defaultTick + 45)
  return {
    format: 'minnex.study-lineage/1',
    worldId,
    version: '1.0.0',
    title: `Rulers of ${title}`,
    source: `${title} World Atlas`,
    builtAt: new Date().toISOString().slice(0, 10),
    trustTier,
    license: defaultLicense(trustTier, title),
    offices: [
      {
        officeId: `${ns}:office:high-seat`,
        label: `High Steward of ${title}`,
        realmId: primaryRealmId,
        surfaceId,
      },
    ],
    houses: [
      {
        houseId: `${ns}:house:founders`,
        label: 'Founding House',
        parentHouseId: null,
        foundedTick: start - 20,
        colorHex: '#6d4c3d',
      },
    ],
    people: [
      {
        personId: `${ns}:person:founder-i`,
        label: 'Kaelen I',
        houseIds: [`${ns}:house:founders`],
        parentIds: [],
        spouseIds: [],
        birthTick: start - 24,
        deathTick: mid,
        summary: `First steward recorded in the ${title} chronicle.`,
      },
      {
        personId: `${ns}:person:heir-ii`,
        label: 'Lyra II',
        houseIds: [`${ns}:house:founders`],
        parentIds: [`${ns}:person:founder-i`],
        spouseIds: [],
        birthTick: start + 2,
        deathTick: end,
        summary: `Successor steward expanding the charter of ${title}.`,
      },
    ],
    reigns: [
      {
        reignId: `${ns}:reign:founder-i`,
        personId: `${ns}:person:founder-i`,
        officeId: `${ns}:office:high-seat`,
        realmId: primaryRealmId,
        startTick: start,
        endTick: mid,
        succeededByPersonId: `${ns}:person:heir-ii`,
      },
      {
        reignId: `${ns}:reign:heir-ii`,
        personId: `${ns}:person:heir-ii`,
        officeId: `${ns}:office:high-seat`,
        realmId: primaryRealmId,
        startTick: mid,
        endTick: end,
        precededByPersonId: `${ns}:person:founder-i`,
      },
    ],
  }
}

function buildReadme(worldManifest) {
  const surfaceLines = worldManifest.surfaces
    .map((s) => `- \`${s.surfaceId}\` (${s.kind}, \`${s.spatial.crs}\`): ${s.title}`)
    .join('\n')
  return `# ${worldManifest.title}

Minnex Study custom world project (\`minnex.study-world/1\`, world id \`${worldManifest.worldId}\`).

## Surfaces

${surfaceLines}

## Workflow

\`\`\`bash
# Validate manifests, bounds, portals, and lineage realm links
minnex-study world check .

# Compile into a minnex.pack/1 bundle and install locally
minnex-study world build . --out ./dist-pack --install-local

# Stage directly into Study's local-packs/ folder for live preview
minnex-study world preview .
\`\`\`
`
}

/**
 * Scaffolds a new `minnex.study-world/1` project directory.
 */
export async function initWorldProject(rawDir, options = {}) {
  const dir = resolve(String(rawDir ?? '.'))
  const worldId = slugify(options.id ?? basename(dir), 'custom-world')
  const title = typeof options.title === 'string' && options.title.trim()
    ? options.title.trim()
    : titleCase(worldId)
  const crs = options.crs === 'spherical-lonlat' ? 'spherical-lonlat' : 'planar-bounds'
  const multiSurface = Boolean(options.multiSurface)
  const trustTier = ['official', 'publisher', 'local'].includes(options.trustTier) ? options.trustTier : 'local'
  const calendar = buildCalendarFromEras(options.eras, title)

  const bundle = multiSurface
    ? multiSurfaceFiles(worldId, title, calendar, trustTier)
    : crs === 'spherical-lonlat'
      ? singleSphericalFiles(worldId, title, calendar, trustTier)
      : singlePlanarFiles(worldId, title, calendar, trustTier)

  await mkdir(dir, { recursive: true })
  const writtenFiles = []

  const writeJson = async (relPath, data) => {
    const full = join(dir, ...relPath.split('/'))
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    writtenFiles.push(relPath)
  }

  await writeJson('world.json', bundle.worldManifest)
  await writeJson('lineage.json', bundle.lineage)
  for (const [relPath, data] of bundle.assets) {
    await writeJson(relPath, data)
  }

  const readmePath = join(dir, 'README.md')
  await writeFile(readmePath, buildReadme(bundle.worldManifest), 'utf8')
  writtenFiles.push('README.md')

  return {
    ok: true,
    dir,
    worldId,
    title,
    crs: multiSurface ? 'multi-surface' : crs,
    surfaceCount: bundle.worldManifest.surfaces.length,
    eras: bundle.worldManifest.calendar.eras.map((e) => e.shortLabel),
    files: writtenFiles,
  }
}
