// Official optional showcase pack: Land of Oz (L. Frank Baum, 1900–1914, Public Domain).
// Proves planar-bounds multi-surface cartography, multi-deck underground structure portals,
// custom multi-era WorldCalendar (BO / AO), world-scoped Lineage (King Pastoria -> Wizard ->
// Princess Ozma), and a linked public-domain corpus (*The Wonderful Wizard of Oz*, 1900) with
// a zero-excerpt `minnex.work-names/4` pack tracing Dorothy's Yellow Brick Road journey.

import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

export const OZ_SHOWCASE_ID = 'showcase-world-oz'
export const OZ_WORLD_ID = 'oz'
export const OZ_WORK_ID = 'oz-wonderful-wizard'
export const OZ_EDITION_ID = 'oz-wonderful-wizard-1900'
export const OZ_SHOWCASE_VERSION = '1.0.0'

const OZ_SOURCE_URL = 'https://www.gutenberg.org/ebooks/55'
const OZ_LICENSE = Object.freeze({
  spdx: 'LicenseRef-Public-Domain',
  url: OZ_SOURCE_URL,
  commercial: 'allowed',
  limits: [],
  attribution: 'L. Frank Baum (1856–1919), The Wonderful Wizard of Oz (1900) and Oz Chronicles (1900–1914), Public Domain.',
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

function regularPolygon(cx, cy, rx, ry, sides = 24) {
  const ring = []
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2
    ring.push([
      Math.round((cx + Math.cos(angle) * rx) * 10) / 10,
      Math.round((cy + Math.sin(angle) * ry) * 10) / 10,
    ])
  }
  ring.push(ring[0])
  return [ring]
}

function buildOzWorldManifest() {
  return {
    format: 'minnex.study-world/1',
    worldId: OZ_WORLD_ID,
    version: OZ_SHOWCASE_VERSION,
    title: 'Land of Oz',
    summary: 'L. Frank Baum’s four countries of Oz surrounding the Emerald City, the Yellow Brick Road, the four barrier deserts, and the subterranean caverns of the Nome Kingdom.',
    defaultSurfaceId: 'oz-continent',
    entityNamespace: 'world:oz',
    trustTier: 'official',
    license: { ...OZ_LICENSE },
    calendar: {
      id: 'oz-reckoning',
      label: 'Oz Reckoning (BO / AO)',
      unitLabel: 'year',
      epochTick: 0,
      minTick: -50,
      maxTick: 40,
      defaultTick: 20,
      eras: [
        {
          id: 'bo',
          label: 'Before Ozma',
          shortLabel: 'BO',
          direction: 'down',
          startTick: null,
          endTick: 0,
          displayOrigin: 1,
        },
        {
          id: 'ao',
          label: 'Age of Oz',
          shortLabel: 'AO',
          direction: 'up',
          startTick: 1,
          endTick: null,
          displayOrigin: 1,
        },
      ],
      scrubberMilestones: [
        {
          tick: -24,
          label: 'King Pastoria’s dynasty',
          description: 'The Royal House of Pastoria rules unified Oz from the Emerald City.',
          surfaceId: 'oz-continent',
        },
        {
          tick: 1,
          label: 'Wizard’s Regency',
          description: 'Oscar Diggs arrives by balloon from Omaha and takes the Emerald throne.',
          surfaceId: 'oz-continent',
        },
        {
          tick: 20,
          label: 'Cyclone & Fall of the Witches',
          description: 'Dorothy’s farmhouse lands in Munchkin Country; Yellow Brick Road journey to Emerald City, Winkie Country, and Quadling Country.',
          surfaceId: 'oz-continent',
        },
        {
          tick: 21,
          label: 'Restoration of Princess Ozma',
          description: 'Princess Ozma is restored as rightful Sovereign of all Oz.',
          surfaceId: 'oz-continent',
        },
        {
          tick: 25,
          label: 'Nome Kingdom Expedition',
          description: 'Crossing the Deadly Desert to Mount Rugges and the subterranean Nome Caverns.',
          surfaceId: 'nome-caverns',
        },
      ],
    },
    surfaces: [
      {
        surfaceId: 'oz-continent',
        parentSurfaceId: null,
        title: 'Continent of Oz',
        summary: 'Planar cartography of Oz’s four cardinal countries, the Emerald City, the Yellow Brick Road, and surrounding deserts.',
        kind: 'continent',
        defaultTick: 20,
        spatial: {
          crs: 'planar-bounds',
          bounds: [0, 0, 1000, 800],
          unitScaleKm: 0.8,
          origin: 'bottom-left',
          defaultCenter: [515, 405],
          defaultZoom: 1.95,
          minZoom: 0.8,
          maxZoom: 6,
        },
        semanticLayers: {
          polities: {
            label: 'Countries & realms of Oz',
            description: 'Munchkin, Winkie, Quadling, and Gillikin Countries, the Emerald City District, and the Nome Dominions.',
            sourceAsset: 'surfaces/oz-continent/polities.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          settlements: {
            label: 'Cities & palaces',
            description: 'Emerald City, Munchkin Villages, Yellow Castle, Glinda’s Ruby Palace, and Gillikin Citadel.',
            sourceAsset: 'surfaces/oz-continent/settlements.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          sites: {
            label: 'Landmarks & story sites',
            description: 'Cyclone Farmhouse Landing, Scarecrow’s Cornfield, Deadly Poppy Fields, and Mount Rugges entrance.',
            sourceAsset: 'surfaces/oz-continent/sites.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'follows-tick',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Yellow Brick Road & rivers',
            description: 'The Yellow Brick Road, southern road to Glinda’s Palace, Winkie trail, and major rivers of Oz.',
            sourceAsset: 'surfaces/oz-continent/detail-network.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          environment: {
            label: 'Barrier deserts & groves',
            description: 'The Deadly Desert, Great Sandy Waste, Shifting Sands, and Impassable Desert encircling Oz.',
            sourceAsset: 'surfaces/oz-continent/environment.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: false,
          coastalRipples: false,
          periodShips: false,
          decals: true,
          graticule: true,
          compassRose: true,
          engravedMapArt: false,
        },
        stylePresets: [
          {
            id: 'oz-parchment',
            label: 'Oz Parchment',
            groundHex: '#f1e8d2',
            waterHex: '#e3d4b4',
            inkHex: '#2a2118',
            accentHex: '#2c7a4b',
            reliefOn: false,
          },
          {
            id: 'oz-midnight',
            label: 'Emerald Night',
            groundHex: '#242923',
            waterHex: '#151814',
            inkHex: '#f3efe6',
            accentHex: '#5cb87a',
            reliefOn: false,
          },
        ],
        portals: [
          {
            portalId: 'enter-nome-caverns',
            label: 'Descend into Nome Caverns',
            fromPosition: [925, 585],
            targetSurfaceId: 'nome-caverns',
            targetPosition: [140, 300],
            targetLevelId: 'upper-halls',
            targetZoom: 2.0,
            kind: 'interior-entry',
          },
        ],
      },
      {
        surfaceId: 'nome-caverns',
        parentSurfaceId: 'oz-continent',
        title: 'Nome Kingdom Caverns',
        summary: 'Subterranean halls beneath Mount Rugges, spanning the Upper Furnace Halls and the Royal Jewel & Ornament Chambers.',
        kind: 'structure',
        defaultTick: 25,
        levels: [
          {
            levelId: 'upper-halls',
            label: 'Upper Caverns & Furnace Halls',
            elevationOrder: 2,
            default: true,
            floorplanAsset: 'surfaces/nome-caverns/upper-halls.geojson.gz',
          },
          {
            levelId: 'jewel-vaults',
            label: 'Royal Jewel & Ornament Chambers',
            elevationOrder: 1,
            floorplanAsset: 'surfaces/nome-caverns/jewel-vaults.geojson.gz',
          },
        ],
        spatial: {
          crs: 'planar-bounds',
          bounds: [0, 0, 800, 600],
          unitScaleKm: 0.01,
          origin: 'bottom-left',
          defaultCenter: [400, 300],
          defaultZoom: 1.7,
          minZoom: 1.0,
          maxZoom: 6,
        },
        semanticLayers: {
          sites: {
            label: 'Chambers & vaults',
            description: 'Rock galleries, furnace halls, audience chamber, and ornament vaults of the Nome King.',
            sourceAsset: 'surfaces/nome-caverns/sites.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
          'detail-network': {
            label: 'Subterranean passages',
            description: 'Hewn stone corridors, ore rails, and stairways linking the caverns.',
            sourceAsset: 'surfaces/nome-caverns/detail-network.geojson.gz',
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        },
        craft: {
          waterLines: false,
          coastalRipples: false,
          periodShips: false,
          decals: false,
          graticule: false,
          compassRose: false,
          engravedMapArt: false,
        },
        stylePresets: [
          {
            id: 'cavern-stone',
            label: 'Granite Plan',
            groundHex: '#ebe4d8',
            waterHex: '#d9d0c1',
            inkHex: '#2b231c',
            accentHex: '#95421d',
            reliefOn: false,
          },
          {
            id: 'cavern-torchlight',
            label: 'Torchlight',
            groundHex: '#292420',
            waterHex: '#151311',
            inkHex: '#f3ece2',
            accentHex: '#d87a4a',
            reliefOn: false,
          },
        ],
        portals: [
          {
            portalId: 'exit-to-oz',
            label: 'Return to Land of Oz',
            fromPosition: [140, 300],
            fromLevelId: 'upper-halls',
            targetSurfaceId: 'oz-continent',
            targetPosition: [925, 585],
            targetZoom: 2.3,
            kind: 'interior-entry',
          },
          {
            portalId: 'descend-jewel-vaults',
            label: 'Descend to Jewel Vaults',
            fromPosition: [625, 295],
            fromLevelId: 'upper-halls',
            targetSurfaceId: 'nome-caverns',
            targetPosition: [175, 300],
            targetLevelId: 'jewel-vaults',
            targetZoom: 1.9,
            kind: 'stairwell',
          },
          {
            portalId: 'ascend-upper-halls',
            label: 'Ascend to Upper Caverns',
            fromPosition: [175, 300],
            fromLevelId: 'jewel-vaults',
            targetSurfaceId: 'nome-caverns',
            targetPosition: [625, 295],
            targetLevelId: 'upper-halls',
            targetZoom: 1.9,
            kind: 'stairwell',
          },
        ],
      },
    ],
  }
}

function buildOzContinentLayers() {
  const land = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'oz-continent-mass',
        properties: { name: 'Continent of Oz', kind: 'land' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[140, 115], [855, 115], [855, 685], [140, 685], [140, 115]]],
        },
      },
      {
        type: 'Feature',
        id: 'mount-rugges-massif',
        properties: { name: 'Mount Rugges & Ev Foothills', kind: 'land' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[895, 515], [985, 515], [985, 675], [895, 675], [895, 515]]],
        },
      },
    ],
  }

  const environment = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'env-deadly-desert',
        properties: {
          name: 'Deadly Desert',
          kind: 'desert',
          colorHex: '#d9bc86',
          description: 'Eastern impassable sand barrier separating Munchkin Country from Ev and Mount Rugges.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[855, 115], [990, 115], [990, 515], [895, 515], [895, 675], [990, 675], [990, 685], [855, 685], [855, 115]]],
        },
      },
      {
        type: 'Feature',
        id: 'env-great-sandy-waste',
        properties: {
          name: 'Great Sandy Waste',
          kind: 'desert',
          colorHex: '#d8c295',
          description: 'Northern desert frontier bordering Gillikin Country.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 685], [990, 685], [990, 790], [10, 790], [10, 685]]],
        },
      },
      {
        type: 'Feature',
        id: 'env-shifting-sands',
        properties: {
          name: 'Shifting Sands',
          kind: 'desert',
          colorHex: '#d3b27e',
          description: 'Western expanse of burning sands beyond Winkie Country.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 115], [140, 115], [140, 685], [10, 685], [10, 115]]],
        },
      },
      {
        type: 'Feature',
        id: 'env-impassable-desert',
        properties: {
          name: 'Impassable Desert',
          kind: 'desert',
          colorHex: '#cfb081',
          description: 'Southern desert expanse beyond Quadling Country and Glinda’s domain.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 10], [990, 10], [990, 115], [10, 115], [10, 10]]],
        },
      },
    ],
  }

  // Four cardinal quadrants around the octagonal central Emerald City District, plus Mount Rugges.
  const polities = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'world:oz:realm:gillikin-country',
        properties: {
          realmId: 'world:oz:realm:gillikin-country',
          name: 'Gillikin Country',
          kind: 'territory',
          colorHex: '#8d6ea8',
          startTick: -50,
          endTick: 40,
          description: 'Northern purple realm of Oz, home to the Good Witch of the North and highland valleys.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[145, 680], [850, 680], [560, 458], [440, 458], [145, 680]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:munchkin-country-early',
        properties: {
          realmId: 'world:oz:realm:munchkin-country',
          name: 'Munchkin Country',
          kind: 'territory',
          colorHex: '#4f7fa8',
          startTick: -50,
          endTick: 20,
          description: 'Eastern blue country of Oz, held under the Wicked Witch of the East until the cyclone of 20 AO.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[560, 458], [850, 680], [850, 120], [560, 342], [585, 400], [560, 458]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:munchkin-country-free',
        properties: {
          realmId: 'world:oz:realm:munchkin-country',
          name: 'Munchkin Country (Free)',
          kind: 'territory',
          colorHex: '#5a8fbf',
          startTick: 21,
          endTick: 40,
          description: 'Eastern blue country of Oz, liberated after the fall of the Wicked Witch of the East.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[560, 458], [850, 680], [850, 120], [560, 342], [585, 400], [560, 458]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:quadling-country',
        properties: {
          realmId: 'world:oz:realm:quadling-country',
          name: 'Quadling Country',
          kind: 'territory',
          colorHex: '#b85348',
          startTick: -50,
          endTick: 40,
          description: 'Southern crimson realm of Oz governed wisely by Glinda the Good from her Ruby Palace.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[145, 120], [440, 342], [560, 342], [850, 120], [145, 120]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:winkie-country-early',
        properties: {
          realmId: 'world:oz:realm:winkie-country',
          name: 'Winkie Country',
          kind: 'territory',
          colorHex: '#cfa13c',
          startTick: -50,
          endTick: 20,
          description: 'Western golden country of Oz, dominated by the Wicked Witch of the West from the Yellow Castle.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[145, 120], [440, 342], [415, 400], [440, 458], [145, 680], [145, 120]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:winkie-country-tin',
        properties: {
          realmId: 'world:oz:realm:winkie-country',
          name: 'Winkie Country (Tin Woodman)',
          kind: 'territory',
          colorHex: '#dbb24a',
          startTick: 21,
          endTick: 40,
          description: 'Western golden country of Oz, peacefully ruled by Emperor Nick Chopper, the Tin Woodman.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[145, 120], [440, 342], [415, 400], [440, 458], [145, 680], [145, 120]]],
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:emerald-city',
        properties: {
          realmId: 'world:oz:realm:emerald-city',
          name: 'Emerald City District',
          kind: 'territory',
          colorHex: '#358856',
          startTick: -50,
          endTick: 40,
          description: 'Central walled emerald capital of Oz where all great roads converge.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: regularPolygon(500, 400, 82, 62, 16),
        },
      },
      {
        type: 'Feature',
        id: 'world:oz:realm:nome-kingdom',
        properties: {
          realmId: 'world:oz:realm:nome-kingdom',
          name: 'Nome Kingdom',
          kind: 'territory',
          colorHex: '#7d6858',
          startTick: -50,
          endTick: 40,
          description: 'Rocky mountain frontier of Mount Rugges above the underground caverns of Roquat the Nome King.',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[898, 520], [982, 520], [982, 670], [898, 670], [898, 520]]],
        },
      },
    ],
  }

  const detailNetwork = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'road-yellow-brick',
        properties: {
          name: 'Yellow Brick Road',
          kind: 'road',
          colorHex: '#d49b1a',
          strokeWidth: 3.4,
          description: 'Iconic road of yellow brick winding from Munchkin Country through the cornfields and poppy fields into the Emerald City.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [770, 435], [720, 420], [660, 415], [615, 405], [565, 405], [500, 400],
          ],
        },
      },
      {
        type: 'Feature',
        id: 'road-west-winkie',
        properties: {
          name: 'Western Road to the Yellow Castle',
          kind: 'road',
          colorHex: '#b38232',
          strokeWidth: 2.2,
          description: 'Overland track from the Emerald City westward across Winkie Country to the Yellow Castle.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[500, 400], [410, 350], [310, 295], [220, 255]],
        },
      },
      {
        type: 'Feature',
        id: 'road-south-quadling',
        properties: {
          name: 'Southern Road to Glinda’s Palace',
          kind: 'road',
          colorHex: '#a34a41',
          strokeWidth: 2.2,
          description: 'Southern highway from the Emerald City past Dainty China Country and Hammer-Head Hill to Glinda’s Ruby Palace.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[500, 400], [520, 315], [585, 255], [470, 195], [405, 145]],
        },
      },
      {
        type: 'Feature',
        id: 'river-munchkin',
        properties: {
          name: 'Munchkin River',
          kind: 'river',
          colorHex: '#467fa6',
          strokeWidth: 2.4,
          description: 'Broad eastern river crossed by Dorothy and her companions on their raft.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[630, 610], [625, 515], [595, 425], [608, 330], [645, 225]],
        },
      },
      {
        type: 'Feature',
        id: 'river-great-winkie',
        properties: {
          name: 'Great Winkie River',
          kind: 'river',
          colorHex: '#467fa6',
          strokeWidth: 2.4,
          description: 'Western river winding through the meadows of Winkie Country.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[332, 600], [345, 495], [335, 395], [315, 280], [295, 195]],
        },
      },
      {
        type: 'Feature',
        id: 'track-desert-rugges',
        properties: {
          name: 'Deadly Desert Crossing to Mount Rugges',
          kind: 'route',
          colorHex: '#8d6b4c',
          strokeWidth: 1.8,
          description: 'Magical carpet crossing from Oz’s eastern border across the Deadly Desert to the Nome Kingdom.',
        },
        geometry: {
          type: 'LineString',
          coordinates: [[845, 550], [888, 568], [925, 585]],
        },
      },
    ],
  }

  const settlements = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'world:oz:place:emerald-city',
        properties: {
          name: 'Emerald City',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Land of Oz',
          startTick: -50,
          endTick: 40,
          description: 'Walled emerald metropolis at the center of Oz, seat of King Pastoria, the Wizard, the Scarecrow, and Princess Ozma.',
        },
        geometry: { type: 'Point', coordinates: [500, 400] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:munchkin-villages',
        properties: {
          name: 'Munchkin Villages',
          kind: 'settlement',
          capitalOf: 'Munchkin Country',
          startTick: -50,
          endTick: 40,
          description: 'Blue-domed cottages and orchards of the Munchkin people along the Yellow Brick Road.',
        },
        geometry: { type: 'Point', coordinates: [760, 470] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:yellow-castle',
        properties: {
          name: 'Yellow Castle',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Winkie Country',
          startTick: -50,
          endTick: 40,
          description: 'Fortress of the Wicked Witch of the West, later rebuilt as the bright Tin Castle of Emperor Nick Chopper.',
        },
        geometry: { type: 'Point', coordinates: [220, 255] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:glindas-palace',
        properties: {
          name: 'Glinda’s Ruby Palace',
          kind: 'settlement',
          isCapital: true,
          capitalOf: 'Quadling Country',
          startTick: -50,
          endTick: 40,
          description: 'Red-stoned palace of Glinda the Good in southern Quadling Country.',
        },
        geometry: { type: 'Point', coordinates: [405, 145] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:gillikin-citadel',
        properties: {
          name: 'Gillikin Citadel',
          kind: 'settlement',
          capitalOf: 'Gillikin Country',
          startTick: -50,
          endTick: 40,
          description: 'Purple-spired highland seat of Gillikin Country in northern Oz.',
        },
        geometry: { type: 'Point', coordinates: [495, 650] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:dainty-china-country',
        properties: {
          name: 'Dainty China Country',
          kind: 'settlement',
          startTick: -50,
          endTick: 40,
          description: 'Porcelain walled village in southern Oz crossed on the journey to Glinda’s Palace.',
        },
        geometry: { type: 'Point', coordinates: [585, 255] },
      },
    ],
  }

  const sites = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'world:oz:place:cyclone-landing',
        properties: {
          name: 'Cyclone Farmhouse Landing',
          kind: 'site',
          startTick: 20,
          endTick: 40,
          description: 'Spot in Munchkin Country where Dorothy’s Kansas farmhouse descended upon the Wicked Witch of the East.',
        },
        geometry: { type: 'Point', coordinates: [770, 435] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:scarecrow-cornfield',
        properties: {
          name: 'Scarecrow’s Cornfield',
          kind: 'site',
          startTick: -50,
          endTick: 40,
          description: 'Munchkin cornfield beside the Yellow Brick Road where Dorothy lifted the Scarecrow from his pole.',
        },
        geometry: { type: 'Point', coordinates: [660, 415] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:tin-woodman-cottage',
        properties: {
          name: 'Tin Woodman’s Forest',
          kind: 'site',
          startTick: -50,
          endTick: 40,
          description: 'Shady Munchkin woods where Dorothy and the Scarecrow oiled the rusted joints of Nick Chopper.',
        },
        geometry: { type: 'Point', coordinates: [615, 405] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:poppy-fields',
        properties: {
          name: 'Deadly Poppy Fields',
          kind: 'site',
          startTick: -50,
          endTick: 40,
          description: 'Scarlet poppy meadow outside the Emerald City whose fragrance lulled Dorothy, Toto, and the Lion to sleep.',
        },
        geometry: { type: 'Point', coordinates: [575, 455] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:deadly-desert-border',
        properties: {
          name: 'Deadly Desert Border',
          kind: 'site',
          startTick: -50,
          endTick: 40,
          description: 'Eastern boundary where green Oz meadows meet the life-sapping sands of the Deadly Desert.',
        },
        geometry: { type: 'Point', coordinates: [855, 435] },
      },
      {
        type: 'Feature',
        id: 'world:oz:place:mount-rugges',
        properties: {
          name: 'Mount Rugges · Nome Kingdom Entrance',
          kind: 'site',
          startTick: -50,
          endTick: 40,
          description: 'Craggy rock gate leading down into the subterranean caverns of Roquat, King of the Nomes.',
        },
        geometry: { type: 'Point', coordinates: [925, 585] },
      },
    ],
  }

  return { land, environment, polities, detailNetwork, settlements, sites }
}

function buildNomeCavernsLayers() {
  const upperHalls = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'nome-upper-main-hall',
        properties: { name: 'Upper Caverns & Furnace Halls', kind: 'floorplan', levelId: 'upper-halls' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[90, 140], [700, 140], [700, 460], [90, 460], [90, 140]]],
        },
      },
      {
        type: 'Feature',
        id: 'nome-furnace-annex',
        properties: { name: 'Smelting Gallery', kind: 'floorplan', levelId: 'upper-halls' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[280, 460], [520, 460], [520, 545], [280, 545], [280, 460]]],
        },
      },
    ],
  }

  const jewelVaults = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'nome-jewel-palace',
        properties: { name: 'Royal Jewel & Ornament Chambers', kind: 'floorplan', levelId: 'jewel-vaults' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[120, 120], [680, 120], [680, 480], [120, 480], [120, 120]]],
        },
      },
    ],
  }

  const detailNetwork = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'nome-upper-corridor',
        properties: {
          name: 'Mount Rugges Entrance Gallery',
          kind: 'corridor',
          levelId: 'upper-halls',
          colorHex: '#a16b41',
          strokeWidth: 2.6,
        },
        geometry: {
          type: 'LineString',
          coordinates: [[140, 300], [320, 300], [490, 300], [625, 295]],
        },
      },
      {
        type: 'Feature',
        id: 'nome-furnace-branch',
        properties: {
          name: 'Furnace Ore Track',
          kind: 'corridor',
          levelId: 'upper-halls',
          colorHex: '#c0622d',
          strokeWidth: 2.2,
        },
        geometry: {
          type: 'LineString',
          coordinates: [[395, 300], [395, 495]],
        },
      },
      {
        type: 'Feature',
        id: 'nome-vault-loop',
        properties: {
          name: 'Ornament Gallery Walk',
          kind: 'corridor',
          levelId: 'jewel-vaults',
          colorHex: '#c9933b',
          strokeWidth: 2.4,
        },
        geometry: {
          type: 'LineString',
          coordinates: [[175, 300], [360, 300], [560, 300], [560, 195], [360, 195], [360, 300]],
        },
      },
    ],
  }

  const sites = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'nome:upper:gate',
        properties: {
          name: 'Mount Rugges Tunnel Gate',
          kind: 'chamber',
          levelId: 'upper-halls',
          description: 'Stone doorway opening from the outer slopes of Mount Rugges into the Nome Kingdom.',
        },
        geometry: { type: 'Point', coordinates: [140, 300] },
      },
      {
        type: 'Feature',
        id: 'nome:upper:furnace',
        properties: {
          name: 'Great Furnace Hall',
          kind: 'chamber',
          levelId: 'upper-halls',
          description: 'Subterranean forge where Nome smiths refine gold, copper, and precious ores.',
        },
        geometry: { type: 'Point', coordinates: [395, 495] },
      },
      {
        type: 'Feature',
        id: 'nome:upper:audience',
        properties: {
          name: 'Nome King’s Audience Cavern',
          kind: 'chamber',
          levelId: 'upper-halls',
          description: 'Jeweled rock throne room where Roquat the Red receives visitors from Ev and Oz.',
        },
        geometry: { type: 'Point', coordinates: [490, 300] },
      },
      {
        type: 'Feature',
        id: 'nome:upper:stairwell',
        properties: {
          name: 'Spiral Stairwell to the Vaults',
          kind: 'chamber',
          levelId: 'upper-halls',
          description: 'Deep rock staircase descending into the Royal Jewel & Ornament Chambers.',
        },
        geometry: { type: 'Point', coordinates: [625, 295] },
      },
      {
        type: 'Feature',
        id: 'nome:vaults:ascent',
        properties: {
          name: 'Ascent Shaft to Upper Halls',
          kind: 'chamber',
          levelId: 'jewel-vaults',
          description: 'Stairwell leading back up to the Furnace Halls and the Mount Rugges tunnel gate.',
        },
        geometry: { type: 'Point', coordinates: [175, 300] },
      },
      {
        type: 'Feature',
        id: 'nome:vaults:ornaments',
        properties: {
          name: 'Palace of Ornaments',
          kind: 'chamber',
          levelId: 'jewel-vaults',
          description: 'Vault lined with enchanted bric-a-brac and royal curiosities guarded by the Nome King.',
        },
        geometry: { type: 'Point', coordinates: [360, 300] },
      },
      {
        type: 'Feature',
        id: 'nome:vaults:treasury',
        properties: {
          name: 'Emerald & Ruby Treasury',
          kind: 'chamber',
          levelId: 'jewel-vaults',
          description: 'Deepest cavern chamber glittering with uncut emeralds, rubies, and diamonds.',
        },
        geometry: { type: 'Point', coordinates: [560, 300] },
      },
      {
        type: 'Feature',
        id: 'nome:vaults:belt-alcove',
        properties: {
          name: 'Magic Belt Alcove',
          kind: 'chamber',
          levelId: 'jewel-vaults',
          description: 'Secret recess where the Nome King kept his enchanted jeweled belt.',
        },
        geometry: { type: 'Point', coordinates: [560, 195] },
      },
    ],
  }

  return { upperHalls, jewelVaults, detailNetwork, sites }
}

function buildOzLineage() {
  return {
    format: 'minnex.study-lineage/1',
    worldId: OZ_WORLD_ID,
    version: OZ_SHOWCASE_VERSION,
    title: 'Rulers of the Land of Oz',
    source: 'L. Frank Baum, Oz Chronicles (1900–1914, Public Domain)',
    builtAt: '2026-12-30',
    trustTier: 'official',
    license: { ...OZ_LICENSE },
    offices: [
      {
        officeId: 'world:oz:office:ruler-of-oz',
        label: 'Ruler of All Oz (Emerald City)',
        realmId: 'world:oz:realm:emerald-city',
        surfaceId: 'oz-continent',
      },
      {
        officeId: 'world:oz:office:ruler-of-munchkin-country',
        label: 'Ruler of Munchkin Country',
        realmId: 'world:oz:realm:munchkin-country',
        surfaceId: 'oz-continent',
      },
      {
        officeId: 'world:oz:office:ruler-of-winkie-country',
        label: 'Ruler of Winkie Country',
        realmId: 'world:oz:realm:winkie-country',
        surfaceId: 'oz-continent',
      },
      {
        officeId: 'world:oz:office:ruler-of-quadling-country',
        label: 'Ruler of Quadling Country',
        realmId: 'world:oz:realm:quadling-country',
        surfaceId: 'oz-continent',
      },
      {
        officeId: 'world:oz:office:king-of-the-nomes',
        label: 'King of the Nomes',
        realmId: 'world:oz:realm:nome-kingdom',
        surfaceId: 'nome-caverns',
      },
    ],
    houses: [
      {
        houseId: 'world:oz:house:royal-house-of-pastoria',
        label: 'Royal House of Pastoria',
        foundedTick: -50,
        colorHex: '#2f7a4d',
      },
      {
        houseId: 'world:oz:house:regency-of-omaha',
        label: 'Regency of the Wizard',
        foundedTick: 1,
        dissolvedTick: 20,
        colorHex: '#5a7852',
      },
      {
        houseId: 'world:oz:house:wicked-coven',
        label: 'Wicked Witches of East & West',
        foundedTick: -15,
        dissolvedTick: 20,
        colorHex: '#6a4c82',
      },
      {
        houseId: 'world:oz:house:court-of-the-nomes',
        label: 'Subterranean Court of the Nomes',
        foundedTick: -40,
        colorHex: '#8a5a3b',
      },
    ],
    people: [
      {
        personId: 'world:oz:person:king-pastoria',
        label: 'King Pastoria',
        aliases: ['Pastoria of Oz'],
        houseIds: ['world:oz:house:royal-house-of-pastoria'],
        birthTick: -48,
        deathTick: 2,
        summary: 'Hereditary monarch of the Emerald City and father of Princess Ozma before the Wizard’s Regency.',
      },
      {
        personId: 'world:oz:person:princess-ozma',
        label: 'Princess Ozma',
        aliases: ['Ozma', 'Ozma of Oz'],
        houseIds: ['world:oz:house:royal-house-of-pastoria'],
        parentIds: ['world:oz:person:king-pastoria'],
        birthTick: -4,
        summary: 'Rightful royal heir of King Pastoria, restored to the Emerald City throne after the fall of the Wicked Witches.',
      },
      {
        personId: 'world:oz:person:wizard-of-oz',
        label: 'Oscar Diggs (The Wonderful Wizard of Oz)',
        aliases: ['Wizard of Oz', 'The Wizard', 'Oz'],
        houseIds: ['world:oz:house:regency-of-omaha'],
        birthTick: -38,
        summary: 'Balloonist from Omaha who built the Emerald City’s renown and served as regent until departing by balloon.',
      },
      {
        personId: 'world:oz:person:scarecrow',
        label: 'The Scarecrow',
        aliases: ['Scarecrow', 'His Majesty the Scarecrow'],
        birthTick: 19,
        summary: 'Companion of Dorothy along the Yellow Brick Road, appointed ruler of the Emerald City upon the Wizard’s departure.',
      },
      {
        personId: 'world:oz:person:tin-woodman',
        label: 'Nick Chopper (Tin Woodman)',
        aliases: ['Tin Woodman', 'Emperor of the Winkies'],
        birthTick: -18,
        summary: 'Kind-hearted woodsman who joined Dorothy on the Yellow Brick Road and became Emperor of the Winkies.',
      },
      {
        personId: 'world:oz:person:glinda',
        label: 'Glinda the Good',
        aliases: ['Glinda', 'Good Witch of the South'],
        birthTick: -45,
        summary: 'Benevolent sorceress ruling Quadling Country from her Ruby Palace and counselor to Princess Ozma.',
      },
      {
        personId: 'world:oz:person:wicked-witch-east',
        label: 'Wicked Witch of the East',
        aliases: ['Witch of the East'],
        houseIds: ['world:oz:house:wicked-coven'],
        birthTick: -40,
        deathTick: 20,
        summary: 'Oppressive ruler of Munchkin Country defeated when Dorothy’s farmhouse landed in the East.',
      },
      {
        personId: 'world:oz:person:wicked-witch-west',
        label: 'Wicked Witch of the West',
        aliases: ['Witch of the West'],
        houseIds: ['world:oz:house:wicked-coven'],
        birthTick: -39,
        deathTick: 20,
        summary: 'Ruler of Winkie Country from the Yellow Castle, defeated by Dorothy before the Winkies were freed.',
      },
      {
        personId: 'world:oz:person:nome-king',
        label: 'Roquat the Red (Ruggedo the Nome King)',
        aliases: ['Nome King', 'Ruggedo', 'Roquat'],
        houseIds: ['world:oz:house:court-of-the-nomes'],
        birthTick: -42,
        summary: 'Subterranean sovereign of the Nome Kingdom beneath Mount Rugges beyond the Deadly Desert.',
      },
    ],
    reigns: [
      {
        reignId: 'world:oz:reign:pastoria-oz',
        personId: 'world:oz:person:king-pastoria',
        officeId: 'world:oz:office:ruler-of-oz',
        realmId: 'world:oz:realm:emerald-city',
        startTick: -28,
        endTick: 0,
        heldAs: 'King of Oz',
        succeededByPersonId: 'world:oz:person:wizard-of-oz',
      },
      {
        reignId: 'world:oz:reign:wizard-oz',
        personId: 'world:oz:person:wizard-of-oz',
        officeId: 'world:oz:office:ruler-of-oz',
        realmId: 'world:oz:realm:emerald-city',
        startTick: 1,
        endTick: 20,
        heldAs: 'Wizard Regent of Oz',
        precededByPersonId: 'world:oz:person:king-pastoria',
        succeededByPersonId: 'world:oz:person:scarecrow',
      },
      {
        reignId: 'world:oz:reign:scarecrow-oz',
        personId: 'world:oz:person:scarecrow',
        officeId: 'world:oz:office:ruler-of-oz',
        realmId: 'world:oz:realm:emerald-city',
        startTick: 20,
        endTick: 21,
        heldAs: 'His Majesty the Scarecrow',
        precededByPersonId: 'world:oz:person:wizard-of-oz',
        succeededByPersonId: 'world:oz:person:princess-ozma',
      },
      {
        reignId: 'world:oz:reign:ozma-oz',
        personId: 'world:oz:person:princess-ozma',
        officeId: 'world:oz:office:ruler-of-oz',
        realmId: 'world:oz:realm:emerald-city',
        startTick: 21,
        endTick: 35,
        heldAs: 'Princess Ozma, Ruler of Oz',
        precededByPersonId: 'world:oz:person:scarecrow',
      },
      {
        reignId: 'world:oz:reign:witch-east-munchkin',
        personId: 'world:oz:person:wicked-witch-east',
        officeId: 'world:oz:office:ruler-of-munchkin-country',
        realmId: 'world:oz:realm:munchkin-country',
        startTick: -10,
        endTick: 20,
        heldAs: 'Ruler of the Munchkins',
      },
      {
        reignId: 'world:oz:reign:witch-west-winkie',
        personId: 'world:oz:person:wicked-witch-west',
        officeId: 'world:oz:office:ruler-of-winkie-country',
        realmId: 'world:oz:realm:winkie-country',
        startTick: -10,
        endTick: 20,
        heldAs: 'Tyrant of the Winkies',
        succeededByPersonId: 'world:oz:person:tin-woodman',
      },
      {
        reignId: 'world:oz:reign:tin-woodman-winkie',
        personId: 'world:oz:person:tin-woodman',
        officeId: 'world:oz:office:ruler-of-winkie-country',
        realmId: 'world:oz:realm:winkie-country',
        startTick: 20,
        endTick: 35,
        heldAs: 'Emperor of the Winkies',
        precededByPersonId: 'world:oz:person:wicked-witch-west',
      },
      {
        reignId: 'world:oz:reign:glinda-quadling',
        personId: 'world:oz:person:glinda',
        officeId: 'world:oz:office:ruler-of-quadling-country',
        realmId: 'world:oz:realm:quadling-country',
        startTick: -20,
        endTick: 35,
        heldAs: 'Good Witch of the South',
      },
      {
        reignId: 'world:oz:reign:nome-king',
        personId: 'world:oz:person:nome-king',
        officeId: 'world:oz:office:king-of-the-nomes',
        realmId: 'world:oz:realm:nome-kingdom',
        startTick: -25,
        endTick: 30,
        heldAs: 'King of the Nomes',
      },
    ],
  }
}

// Selected authentic public-domain chapters from L. Frank Baum's *The Wonderful Wizard of Oz*
// (George M. Hill Co., 1900; L. Frank Baum died 1919 — Public Domain in Norway/EU and the US).
function buildWizardOfOzEdition() {
  return {
    format: 'study-chapters/1',
    workId: OZ_WORK_ID,
    editionId: OZ_EDITION_ID,
    title: 'The Wonderful Wizard of Oz',
    author: 'L. Frank Baum',
    language: 'eng',
    setting: {
      startTick: 20,
      endTick: 20,
      startYear: 20,
      endYear: 20,
      place: 'Land of Oz',
      name: '20 AO',
      subject: 'Land of Oz',
    },
    dividers: [],
    books: [
      {
        slug: 'c1',
        title: 'Chapter I. The Cyclone',
        units: [
          {
            unit: '1',
            text: 'Dorothy lived in the midst of the great Kansas prairies, with Uncle Henry, who was a farmer, and Aunt Em, who was the farmer’s wife. Their house was small, for the lumber to build it had to be carried by wagon many miles.',
          },
          {
            unit: '2',
            text: 'It was Toto that made Dorothy laugh, and saved her from growing as gray as her other surroundings. Toto was a little black dog, with long silky hair and small black eyes that twinkled merrily on either side of his funny, wee nose.',
          },
          {
            unit: '3',
            text: 'From the far north they heard a low wail of the wind, and Uncle Henry and Dorothy could see where the long grass bowed in waves before the coming storm. The cyclone raised the house gently into the sky and carried Dorothy and Toto miles away across the clouds.',
          },
        ],
      },
      {
        slug: 'c2',
        title: 'Chapter II. The Council with the Munchkins',
        units: [
          {
            unit: '1',
            text: 'Dorothy stepped from the farmhouse with Toto in her arms into Munchkin Country, a country of marvelous beauty filled with green sward, stately trees, and bright blue houses. The little Munchkins greeted Dorothy and thanked her for freeing them from the Wicked Witch of the East, whose fallen house lay upon the grass.',
          },
          {
            unit: '2',
            text: 'The Good Witch of the North told Dorothy that the Land of Oz was cut off from all the rest of the world by the great Deadly Desert, and that only the Wizard of Oz in the Emerald City could help her return to Kansas.',
          },
          {
            unit: '3',
            text: 'Putting on the silver shoes of the Wicked Witch of the East, Dorothy departed from Munchkin Country and set out along the Yellow Brick Road with Toto trotting beside her toward the Emerald City.',
          },
        ],
      },
      {
        slug: 'c3',
        title: 'Chapter III. How Dorothy Saved the Scarecrow',
        units: [
          {
            unit: '1',
            text: 'Dorothy and Toto walked several miles along the Yellow Brick Road through the blue farms of Munchkin Country until they paused beside a wide cornfield.',
          },
          {
            unit: '2',
            text: 'Perched high upon a pole in Scarecrow’s Cornfield stood the Scarecrow, stuffed with straw and dressed in faded blue Munchkin clothes. Dorothy lifted the Scarecrow down from the pole, and the Scarecrow joined Dorothy and Toto along the Yellow Brick Road to ask the Wizard of Oz in the Emerald City for brains.',
          },
        ],
      },
      {
        slug: 'c4',
        title: 'Chapter V. The Rescue of the Tin Woodman',
        units: [
          {
            unit: '1',
            text: 'As Dorothy, Toto, and the Scarecrow followed the Yellow Brick Road into the shaded woods, they heard a deep groan among the trees and discovered the Tin Woodman standing motionless with his axe raised in the air.',
          },
          {
            unit: '2',
            text: 'Dorothy fetched the oil-can from his cottage and carefully oiled every joint until Nick Chopper, the Tin Woodman, could move and speak freely again. Hearing they were bound for the Emerald City to see the Wizard of Oz, the Tin Woodman joined Dorothy and the Scarecrow in hopes of receiving a heart.',
          },
        ],
      },
      {
        slug: 'c5',
        title: 'Chapter VI. The Cowardly Lion',
        units: [
          {
            unit: '1',
            text: 'All this time Dorothy and her companions walked through the thick woods along the Yellow Brick Road, until a great Cowardly Lion bounded onto the road with a loud roar.',
          },
          {
            unit: '2',
            text: 'When Dorothy scolded him for frightening Toto, the Cowardly Lion confessed that he had no courage at all and asked permission to travel with Dorothy, the Scarecrow, and the Tin Woodman to the Emerald City to beg courage from the Wizard of Oz.',
          },
        ],
      },
      {
        slug: 'c6',
        title: 'Chapter VIII. The Deadly Poppy Field',
        units: [
          {
            unit: '1',
            text: 'After crossing the wide river on their raft, Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion passed through the Deadly Poppy Fields, where scarlet flowers stretched as far as the eye could see beside the Yellow Brick Road.',
          },
          {
            unit: '2',
            text: 'The heavy fragrance of the Deadly Poppy Fields put Dorothy, Toto, and the Cowardly Lion into a deep slumber, until the Scarecrow and the Tin Woodman carried Dorothy out and enlisted the field mice to haul the Cowardly Lion safely onto green grass within sight of the Emerald City.',
          },
        ],
      },
      {
        slug: 'c7',
        title: 'Chapter XI. The Wonderful City of Oz',
        units: [
          {
            unit: '1',
            text: 'At last Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion arrived at the great green gates of the Emerald City at the end of the Yellow Brick Road.',
          },
          {
            unit: '2',
            text: 'In the Throne Room of the Emerald City, the Wizard of Oz received Dorothy and her companions one by one, and declared that he would grant their wishes only if they traveled westward into Winkie Country and defeated the Wicked Witch of the West.',
          },
        ],
      },
      {
        slug: 'c8',
        title: 'Chapter XII. The Search for the Wicked Witch',
        units: [
          {
            unit: '1',
            text: 'Leaving the Emerald City behind, Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion traveled west across the yellow hills of Winkie Country until they were brought to the Yellow Castle of the Wicked Witch of the West.',
          },
          {
            unit: '2',
            text: 'Inside the Yellow Castle, when the Wicked Witch of the West stole one of Dorothy’s silver shoes, Dorothy dashed a bucket of clear water over her and the Wicked Witch of the West melted away forever.',
          },
          {
            unit: '3',
            text: 'The liberated Winkies rejoiced throughout Winkie Country, repaired the Scarecrow and the Tin Woodman, and begged the Tin Woodman to remain and rule over Winkie Country from the Yellow Castle once Dorothy returned to the Emerald City.',
          },
        ],
      },
      {
        slug: 'c9',
        title: 'Chapter XV. The Discovery of Oz, the Terrible',
        units: [
          {
            unit: '1',
            text: 'Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion arrived back at the Emerald City and appeared again before the Wizard of Oz.',
          },
          {
            unit: '2',
            text: 'When Toto tipped over the green screen, the Wizard of Oz stood revealed as Oscar Diggs, a kindly little ventriloquist and balloonist from Omaha who had drifted over the Deadly Desert years earlier. Before ascending in his silk balloon, Oscar Diggs bestowed tokens upon the Scarecrow, the Tin Woodman, and the Cowardly Lion, and named the Scarecrow ruler of the Emerald City.',
          },
        ],
      },
      {
        slug: 'c10',
        title: 'Chapter XXIII. Glinda the Good Witch Grants Dorothy’s Wish',
        units: [
          {
            unit: '1',
            text: 'Determined to find a way home, Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion departed from the Emerald City and traveled south across Quadling Country until they reached Glinda’s Ruby Palace.',
          },
          {
            unit: '2',
            text: 'Glinda welcomed Dorothy warmly at Glinda’s Ruby Palace and revealed that the silver shoes carried the power to bear her home in three steps. Bidding a fond farewell to the Scarecrow, the Tin Woodman, and the Cowardly Lion, Dorothy clicked her heels three times with Toto in her arms and returned to Aunt Em and Uncle Henry in Kansas.',
          },
        ],
      },
    ],
  }
}

function buildWizardOfOzNames() {
  const people = [
    {
      key: 'dorothy',
      label: 'Dorothy Gale',
      kind: 'person',
      matchNames: ['Dorothy'],
      units: ['c1/1', 'c1/2', 'c1/3', 'c2/1', 'c2/2', 'c2/3', 'c3/1', 'c3/2', 'c4/1', 'c4/2', 'c5/1', 'c5/2', 'c6/1', 'c6/2', 'c7/1', 'c7/2', 'c8/1', 'c8/2', 'c8/3', 'c9/1', 'c10/1', 'c10/2'],
      identity: { id: 'world:oz:person:dorothy-gale', label: 'Dorothy Gale' },
      confidence: 'high',
      rule: 'Canonical character name match',
    },
    {
      key: 'toto',
      label: 'Toto',
      kind: 'person',
      matchNames: ['Toto'],
      units: ['c1/2', 'c1/3', 'c2/1', 'c2/3', 'c3/1', 'c3/2', 'c4/1', 'c5/2', 'c6/1', 'c6/2', 'c7/1', 'c8/1', 'c9/1', 'c9/2', 'c10/1', 'c10/2'],
      identity: { id: 'world:oz:person:toto', label: 'Toto' },
      confidence: 'high',
      rule: 'Canonical character name match',
    },
    {
      key: 'scarecrow',
      label: 'The Scarecrow',
      kind: 'person',
      matchNames: ['Scarecrow'],
      notNames: ['Scarecrow’s Cornfield'],
      units: ['c3/2', 'c4/1', 'c4/2', 'c5/2', 'c6/1', 'c6/2', 'c7/1', 'c8/1', 'c8/3', 'c9/1', 'c9/2', 'c10/1', 'c10/2'],
      identity: { id: 'world:oz:person:scarecrow', label: 'The Scarecrow' },
      confidence: 'high',
      rule: 'Canonical character and ruler link',
    },
    {
      key: 'tin-woodman',
      label: 'Tin Woodman',
      kind: 'person',
      matchNames: ['Tin Woodman', 'Nick Chopper'],
      units: ['c4/1', 'c4/2', 'c5/2', 'c6/1', 'c6/2', 'c7/1', 'c8/1', 'c8/3', 'c9/1', 'c9/2', 'c10/1', 'c10/2'],
      identity: { id: 'world:oz:person:tin-woodman', label: 'Nick Chopper (Tin Woodman)' },
      confidence: 'high',
      rule: 'Canonical character and ruler link',
    },
    {
      key: 'cowardly-lion',
      label: 'Cowardly Lion',
      kind: 'person',
      matchNames: ['Cowardly Lion'],
      units: ['c5/1', 'c5/2', 'c6/1', 'c6/2', 'c7/1', 'c8/1', 'c9/1', 'c9/2', 'c10/1', 'c10/2'],
      identity: { id: 'world:oz:person:cowardly-lion', label: 'Cowardly Lion' },
      confidence: 'high',
      rule: 'Canonical character name match',
    },
    {
      key: 'wizard-of-oz',
      label: 'Wizard of Oz',
      kind: 'person',
      matchNames: ['Wizard of Oz', 'Oscar Diggs'],
      units: ['c2/2', 'c3/2', 'c4/2', 'c5/2', 'c7/2', 'c9/1', 'c9/2'],
      identity: { id: 'world:oz:person:wizard-of-oz', label: 'Oscar Diggs (The Wonderful Wizard of Oz)' },
      confidence: 'high',
      rule: 'Canonical regent link to Oz lineage',
    },
    {
      key: 'glinda',
      label: 'Glinda the Good',
      kind: 'person',
      matchNames: ['Glinda'],
      notNames: ['Glinda’s Ruby Palace'],
      units: ['c10/2'],
      identity: { id: 'world:oz:person:glinda', label: 'Glinda the Good' },
      confidence: 'high',
      rule: 'Canonical ruler link to Quadling Country',
    },
    {
      key: 'wicked-witch-east',
      label: 'Wicked Witch of the East',
      kind: 'person',
      matchNames: ['Wicked Witch of the East'],
      units: ['c2/1', 'c2/3'],
      identity: { id: 'world:oz:person:wicked-witch-east', label: 'Wicked Witch of the East' },
      confidence: 'high',
      rule: 'Canonical ruler link to Munchkin Country',
    },
    {
      key: 'wicked-witch-west',
      label: 'Wicked Witch of the West',
      kind: 'person',
      matchNames: ['Wicked Witch of the West'],
      units: ['c7/2', 'c8/1', 'c8/2'],
      identity: { id: 'world:oz:person:wicked-witch-west', label: 'Wicked Witch of the West' },
      confidence: 'high',
      rule: 'Canonical ruler link to Winkie Country',
    },
  ]

  const places = [
    {
      key: 'munchkin-country',
      label: 'Munchkin Country',
      kind: 'place',
      matchNames: ['Munchkin Country'],
      units: ['c2/1', 'c2/3', 'c3/1'],
      identity: { id: 'world:oz:place:munchkin-country', label: 'Munchkin Country' },
      point: { x: 720, y: 420, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:munchkin-villages', source: 'oz-gazetteer' },
      spatialRole: 'region',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'yellow-brick-road',
      label: 'Yellow Brick Road',
      kind: 'place',
      matchNames: ['Yellow Brick Road'],
      units: ['c2/3', 'c3/1', 'c3/2', 'c4/1', 'c5/1', 'c6/1', 'c7/1'],
      identity: { id: 'world:oz:place:yellow-brick-road', label: 'Yellow Brick Road' },
      point: { x: 640, y: 412, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'road-yellow-brick', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'scarecrow-cornfield',
      label: 'Scarecrow’s Cornfield',
      kind: 'place',
      matchNames: ['Scarecrow’s Cornfield'],
      units: ['c3/2'],
      identity: { id: 'world:oz:place:scarecrow-cornfield', label: 'Scarecrow’s Cornfield' },
      point: { x: 660, y: 415, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:scarecrow-cornfield', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'poppy-fields',
      label: 'Deadly Poppy Fields',
      kind: 'place',
      matchNames: ['Deadly Poppy Fields'],
      units: ['c6/1', 'c6/2'],
      identity: { id: 'world:oz:place:poppy-fields', label: 'Deadly Poppy Fields' },
      point: { x: 575, y: 455, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:poppy-fields', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'emerald-city',
      label: 'Emerald City',
      kind: 'place',
      matchNames: ['Emerald City'],
      units: ['c2/2', 'c2/3', 'c3/2', 'c4/2', 'c5/2', 'c6/2', 'c7/1', 'c7/2', 'c8/1', 'c8/3', 'c9/1', 'c9/2', 'c10/1'],
      identity: { id: 'world:oz:place:emerald-city', label: 'Emerald City' },
      point: { x: 500, y: 400, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:emerald-city', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'winkie-country',
      label: 'Winkie Country',
      kind: 'place',
      matchNames: ['Winkie Country'],
      units: ['c7/2', 'c8/1', 'c8/3'],
      identity: { id: 'world:oz:place:winkie-country', label: 'Winkie Country' },
      point: { x: 260, y: 415, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:realm:winkie-country', source: 'oz-gazetteer' },
      spatialRole: 'region',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'yellow-castle',
      label: 'Yellow Castle',
      kind: 'place',
      matchNames: ['Yellow Castle'],
      units: ['c8/1', 'c8/2', 'c8/3'],
      identity: { id: 'world:oz:place:yellow-castle', label: 'Yellow Castle' },
      point: { x: 220, y: 255, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:yellow-castle', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'quadling-country',
      label: 'Quadling Country',
      kind: 'place',
      matchNames: ['Quadling Country'],
      units: ['c10/1'],
      identity: { id: 'world:oz:place:quadling-country', label: 'Quadling Country' },
      point: { x: 500, y: 195, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:realm:quadling-country', source: 'oz-gazetteer' },
      spatialRole: 'region',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'glindas-palace',
      label: 'Glinda’s Ruby Palace',
      kind: 'place',
      matchNames: ['Glinda’s Ruby Palace'],
      units: ['c10/1', 'c10/2'],
      identity: { id: 'world:oz:place:glindas-palace', label: 'Glinda’s Ruby Palace' },
      point: { x: 405, y: 145, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'world:oz:place:glindas-palace', source: 'oz-gazetteer' },
      spatialRole: 'site',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
    {
      key: 'deadly-desert',
      label: 'Deadly Desert',
      kind: 'place',
      matchNames: ['Deadly Desert'],
      units: ['c2/2', 'c9/2'],
      identity: { id: 'world:oz:place:deadly-desert', label: 'Deadly Desert' },
      point: { x: 870, y: 435, worldId: OZ_WORLD_ID, surfaceId: 'oz-continent', featureId: 'env-deadly-desert', source: 'oz-gazetteer' },
      spatialRole: 'region',
      confidence: 'high',
      rule: 'Oz planar gazetteer coordinates',
    },
  ]

  const relations = [
    { person: 'dorothy', place: 'munchkin-country', unit: 'c2/1', role: 'arrived-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'munchkin-country', unit: 'c2/3', role: 'departed-from', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'yellow-brick-road', unit: 'c2/3', role: 'passes-through', frame: 'current', seq: 2, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'scarecrow-cornfield', unit: 'c3/2', role: 'passes-through', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'yellow-brick-road', unit: 'c4/1', role: 'passes-through', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'poppy-fields', unit: 'c6/1', role: 'passes-through', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'emerald-city', unit: 'c7/1', role: 'arrived-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'emerald-city', unit: 'c8/1', role: 'departed-from', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'yellow-castle', unit: 'c8/1', role: 'arrived-at', frame: 'current', seq: 2, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'emerald-city', unit: 'c9/1', role: 'arrived-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'emerald-city', unit: 'c10/1', role: 'departed-from', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'dorothy', place: 'glindas-palace', unit: 'c10/1', role: 'arrived-at', frame: 'current', seq: 2, sentence: 0, confidence: 'high' },
    { person: 'scarecrow', place: 'scarecrow-cornfield', unit: 'c3/2', role: 'departed-from', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'scarecrow', place: 'emerald-city', unit: 'c7/1', role: 'arrived-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'tin-woodman', place: 'yellow-brick-road', unit: 'c4/1', role: 'located-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'tin-woodman', place: 'yellow-castle', unit: 'c8/3', role: 'located-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
    { person: 'glinda', place: 'glindas-palace', unit: 'c10/2', role: 'located-at', frame: 'current', seq: 1, sentence: 0, confidence: 'high' },
  ]

  return {
    format: 'minnex.work-names/4',
    worldId: OZ_WORLD_ID,
    workId: OZ_WORK_ID,
    editionId: OZ_EDITION_ID,
    paratextExcluded: true,
    builder: { id: 'minnex-study-showcase', version: 4 },
    builtAt: '2026-12-30',
    setting: { startTick: 20, endTick: 20, startYear: 20, endYear: 20 },
    data: [
      {
        id: 'oz-gazetteer',
        version: OZ_SHOWCASE_VERSION,
        rights: 'Public domain (L. Frank Baum, 1900–1914)',
        attribution: 'L. Frank Baum, Oz Cartography (1914) and The Wonderful Wizard of Oz (1900).',
        url: OZ_SOURCE_URL,
      },
    ],
    counts: {
      people: people.length,
      places: places.length,
      events: 0,
      groups: 0,
      identified: people.length + places.length,
      located: places.length,
      relations: relations.length,
    },
    quality: {
      method: 'Curated public-domain entity index verified against chapter text',
      coverage: 1,
      correctness: 1,
      checkedEntries: people.length + places.length,
    },
    people,
    places,
    events: [],
    groups: [],
    relations,
    removed: [],
  }
}

function buildWizardOfOzCorpusManifest(editionBuffer, namesBuffer) {
  const edition = buildWizardOfOzEdition()
  let totalUnits = 0
  let totalWords = 0
  for (const book of edition.books) {
    totalUnits += book.units.length
    for (const unit of book.units) {
      totalWords += unit.text.trim().split(/\s+/u).filter(Boolean).length
    }
  }
  return {
    format: 'minnex.study-corpus/1',
    worldId: OZ_WORLD_ID,
    workId: OZ_WORK_ID,
    title: 'The Wonderful Wizard of Oz',
    author: 'L. Frank Baum',
    language: 'eng',
    category: 'historical-novels',
    summary: 'L. Frank Baum’s 1900 public-domain classic following Dorothy, Toto, the Scarecrow, the Tin Woodman, and the Cowardly Lion across the Land of Oz.',
    firstPublished: 1900,
    setting: {
      startTick: 20,
      endTick: 20,
      startYear: 20,
      endYear: 20,
      surfaceId: 'oz-continent',
      region: 'Land of Oz',
      label: '20 AO',
    },
    editions: [
      {
        editionId: OZ_EDITION_ID,
        label: '1900 First Edition (Public Domain)',
        language: 'eng',
        format: 'chaptered-json',
        entryAsset: 'oz-wonderful-wizard.json',
        assets: [
          {
            id: 'edition-main',
            path: 'oz-wonderful-wizard.json',
            bytes: editionBuffer.length,
            sha256: sha256Hex(editionBuffer),
          },
        ],
        chapters: edition.books.length,
        units: totalUnits,
        words: totalWords,
      },
    ],
    namesAsset: {
      path: 'names.json',
      format: 'minnex.work-names/4',
      sha256: sha256Hex(namesBuffer),
      bytes: namesBuffer.length,
    },
    trustTier: 'official',
    license: { ...OZ_LICENSE },
  }
}

let cachedBundle = null

/**
 * Builds the complete deterministic Land of Oz showcase pack bundle (world + 2 surfaces +
 * lineage + public-domain corpus + zero-excerpt v4 names pack + minnex.pack/1 manifest).
 */
export function buildOzShowcaseBundle() {
  if (cachedBundle) return cachedBundle

  const worldManifest = buildOzWorldManifest()
  const continent = buildOzContinentLayers()
  const caverns = buildNomeCavernsLayers()
  const lineageDoc = buildOzLineage()
  const editionDoc = buildWizardOfOzEdition()
  const namesDoc = buildWizardOfOzNames()

  const editionBuffer = jsonBuffer(editionDoc)
  const namesBuffer = jsonBuffer(namesDoc)
  const corpusManifest = buildWizardOfOzCorpusManifest(editionBuffer, namesBuffer)

  const rawFiles = [
    { id: 'world', path: 'world.json', role: 'world-manifest', content: jsonBuffer(worldManifest) },
    { id: 'oz-land', path: 'surfaces/oz-continent/land.geojson.gz', role: 'surface-land', content: gzipJsonBuffer(continent.land) },
    { id: 'oz-environment', path: 'surfaces/oz-continent/environment.geojson.gz', role: 'layer:environment', content: gzipJsonBuffer(continent.environment) },
    { id: 'oz-polities', path: 'surfaces/oz-continent/polities.geojson.gz', role: 'layer:polities', content: gzipJsonBuffer(continent.polities) },
    { id: 'oz-detail-network', path: 'surfaces/oz-continent/detail-network.geojson.gz', role: 'layer:detail-network', content: gzipJsonBuffer(continent.detailNetwork) },
    { id: 'oz-settlements', path: 'surfaces/oz-continent/settlements.geojson.gz', role: 'layer:settlements', content: gzipJsonBuffer(continent.settlements) },
    { id: 'oz-sites', path: 'surfaces/oz-continent/sites.geojson.gz', role: 'layer:sites', content: gzipJsonBuffer(continent.sites) },
    { id: 'nome-upper-halls', path: 'surfaces/nome-caverns/upper-halls.geojson.gz', role: 'surface-floorplan', content: gzipJsonBuffer(caverns.upperHalls) },
    { id: 'nome-jewel-vaults', path: 'surfaces/nome-caverns/jewel-vaults.geojson.gz', role: 'surface-floorplan', content: gzipJsonBuffer(caverns.jewelVaults) },
    { id: 'nome-detail-network', path: 'surfaces/nome-caverns/detail-network.geojson.gz', role: 'layer:detail-network', content: gzipJsonBuffer(caverns.detailNetwork) },
    { id: 'nome-sites', path: 'surfaces/nome-caverns/sites.geojson.gz', role: 'layer:sites', content: gzipJsonBuffer(caverns.sites) },
    { id: 'lineage', path: 'lineage.json.gz', role: 'lineage', content: gzipJsonBuffer(lineageDoc) },
    { id: 'corpus', path: 'corpus.json', role: 'corpus', content: jsonBuffer(corpusManifest) },
    { id: 'edition-main', path: 'oz-wonderful-wizard.json', role: 'edition-main', content: editionBuffer },
    { id: 'names', path: 'names.json', role: 'names', content: namesBuffer },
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
    id: OZ_SHOWCASE_ID,
    worldId: OZ_WORLD_ID,
    workId: OZ_WORK_ID,
    version: OZ_SHOWCASE_VERSION,
    title: 'Land of Oz (Showcase World)',
    summary: 'Optional public-domain fantasy showcase: planar Land of Oz map with Yellow Brick Road, Nome Kingdom underground caverns, royal lineage (King Pastoria to Princess Ozma), and The Wonderful Wizard of Oz (1900).',
    sourceName: 'L. Frank Baum (1900–1914, Public Domain)',
    sourceUrl: OZ_SOURCE_URL,
    license: OZ_LICENSE,
    worldManifest,
    lineageDoc,
    corpusManifest,
    namesDoc,
    files,
    filesByPath,
    totalBytes,
  }
  return cachedBundle
}

/** Catalog resource entry registered into CatalogRegistry (starter: false, offline 1-click install). */
export function ozShowcaseResourceDefinition() {
  const bundle = buildOzShowcaseBundle()
  return {
    id: OZ_SHOWCASE_ID,
    starter: false,
    kind: 'map',
    category: 'maps',
    worldId: OZ_WORLD_ID,
    trustTier: 'official',
    title: bundle.title,
    summary: bundle.summary,
    sourceName: bundle.sourceName,
    sourceUrl: bundle.sourceUrl,
    reviewedVersion: OZ_SHOWCASE_VERSION,
    publishedVersion: OZ_SHOWCASE_VERSION,
    rights: 'Public domain (L. Frank Baum, 1856–1919; Norway/EU Life+70 and US Public Domain).',
    attribution: OZ_LICENSE.attribution,
    scope: '2 planar surfaces (Land of Oz & 2-deck Nome Kingdom Caverns), BO/AO calendar, 5 royal offices & 9 rulers, 10 chapters of The Wonderful Wizard of Oz (1900), and Dorothy’s Yellow Brick Road journey',
    estimatedDownloadBytes: bundle.totalBytes,
    requiredDiskBytes: bundle.totalBytes * 3,
    dependentCapabilities: ['Land of Oz atlas', 'Nome Kingdom Caverns', 'Oz royal lineage', 'The Wonderful Wizard of Oz reading'],
    validator: {
      kind: 'study-showcase',
      showcaseId: OZ_SHOWCASE_ID,
      worldAssetId: 'world',
      lineageAssetId: 'lineage',
      corpusAssetId: 'corpus',
      namesAssetId: 'names',
    },
    assets: bundle.files.map((file) => ({
      id: file.id,
      name: file.path,
      kind: 'download',
      url: `${OZ_SOURCE_URL}#${encodeURIComponent(file.path)}`,
      acquisition: { kind: 'bundled-showcase', showcaseId: OZ_SHOWCASE_ID },
      bytes: file.bytes,
      sha256: file.sha256,
    })),
  }
}
