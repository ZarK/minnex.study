// Comprehensive Wave 4 Lane A test suite for the 1-Click Azgaar Fantasy Map Generator
// importer across Full JSON (Voronoi mesh + compact azgaar-import/1), line-delimited .map
// (plain + gzipped), `minnex-study world import-azgaar` CLI, in-app /api/local-packs/preview
// & /api/local-packs/import, and MCP /api/v1/study.packs.import.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import { validateStudyArtifact } from '../server/contracts/validate-study-artifact.mjs'
import {
  compileAzgaarWorld,
  detectAzgaarUpload,
  importAzgaarBuffer,
  previewAzgaarUpload,
} from '../server/world-tools/azgaar-importer.mjs'
import { checkWorldProject } from '../server/world-tools/world-checker.mjs'
import { studyCookie, studyEnv, studyFolders } from './helpers/study-env.mjs'

const CLI = resolve('bin/minnex-study.mjs')
const SERVER = resolve('server/study-server.mjs')
const EXAMPLE_AZGAAR = resolve('server/contracts/examples/azgaar-import.example.json')

async function scratch(name) {
  const root = await mkdtemp(join(tmpdir(), `minnex-study-w4-azgaar-${name}-`))
  const env = studyEnv(root)
  return { root, env, folders: studyFolders(env) }
}

function runCli(env, args) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.end()
    child.once('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

function startServer(env) {
  const child = spawn(process.execPath, [SERVER, '--attached'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { errors += chunk })
  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`Study did not start: ${errors}`)), 60_000)
    child.stdout.on('data', () => {
      if (output.includes('MINNEX_STUDY_READY ')) {
        clearTimeout(timer)
        resolveReady()
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`Study exited ${code}: ${errors}`))
    })
  })
  const exited = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
  return {
    ready,
    async stop() {
      if (child.exitCode !== null) return child.exitCode
      child.stdin.end()
      return exited
    },
  }
}

const readRecord = (env) => JSON.parse(readFileSync(join(env.MINNEX_APPS_DIR, 'study.json'), 'utf8'))

/**
 * Builds a realistic multi-kingdom Azgaar Full JSON fixture with an exact shared-vertex
 * 8×6 cell mesh (48 cells), ocean border (h < 20), continent + eastern island (h >= 20),
 * highland peaks (h >= 75), 3 active kingdoms with diplomacy & rulers, 6 burgs (capitals
 * & ports), 2 rivers, 2 routes (highroad + sea-route), markers linked to notes, and biomes.
 */
function buildRichAzgaarFullJson() {
  const width = 1600
  const height = 900
  const cols = 8
  const rows = 6
  const dx = width / cols // 200
  const dy = height / rows // 150

  const vertexP = []
  const vid = (vx, vy) => vy * (cols + 1) + vx
  for (let vy = 0; vy <= rows; vy += 1) {
    for (let vx = 0; vx <= cols; vx += 1) {
      vertexP.push([vx * dx, vy * dy])
    }
  }

  // Row-major grid layout (Azgaar Y=0 at top / north, Y=height at bottom / south):
  // State 1 (Aurelia): north-west (cols 1..3, rows 1..2) -> 6 merged cells
  // State 2 (Kestrel): south-west (cols 1..3, rows 3..4) -> 6 merged cells
  // State 3 (Vaelen Isles): eastern island (cols 5..6, rows 1..4) -> 8 merged cells
  // Ocean around border (row 0, row 5, col 0, col 4, col 7)
  const cellsH = []
  const cellsState = []
  const cellsBiome = []
  const cellsV = []
  const cellsP = []
  const cellsC = []

  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const idx = gy * cols + gx
      const v0 = vid(gx, gy)
      const v1 = vid(gx + 1, gy)
      const v2 = vid(gx + 1, gy + 1)
      const v3 = vid(gx, gy + 1)
      cellsV.push([v0, v1, v2, v3])
      cellsP.push([(gx + 0.5) * dx, (gy + 0.5) * dy])

      const neighbors = []
      if (gx > 0) neighbors.push(idx - 1)
      if (gx < cols - 1) neighbors.push(idx + 1)
      if (gy > 0) neighbors.push(idx - cols)
      if (gy < rows - 1) neighbors.push(idx + cols)
      cellsC.push(neighbors)

      let h = 10
      let st = 0
      let biome = 0
      if (gx >= 1 && gx <= 3 && gy >= 1 && gy <= 2) {
        h = gx === 2 && gy === 1 ? 82 : 42 // Peak in Aurelia highlands!
        st = 1
        biome = 6 // Temperate deciduous forest
      } else if (gx >= 1 && gx <= 3 && gy >= 3 && gy <= 4) {
        h = 34
        st = 2
        biome = 4 // Grassland
      } else if (gx >= 5 && gx <= 6 && gy >= 1 && gy <= 4) {
        h = gx === 6 && gy === 2 ? 78 : 38 // Peak in Vaelen Isles!
        st = 3
        biome = 8 // Temperate rainforest
      }
      cellsH.push(h)
      cellsState.push(st)
      cellsBiome.push(biome)
    }
  }

  return {
    info: {
      version: '1.99.0',
      mapName: 'Shattered Crown',
      width,
      height,
      seed: '44719023',
      era: 'Age of Embers',
      eraShort: 'AE',
      year: 618,
    },
    settings: {
      distanceUnit: 'km',
      distanceScale: 4,
      populationRate: 1000,
      options: {
        year: 618,
        era: 'Age of Embers',
        eraShort: 'AE',
      },
    },
    notes: [
      { id: 'marker0', name: 'Ashwatch Caldera', legend: 'Smoking obsidian crater overlooking the northern pass.' },
      { id: 'marker1', name: 'Sunken Archway', legend: 'Tidal stone gate of the First Seafarers.' },
      { id: 'river1', name: 'Silverflow', legend: 'Principal trade waterway linking Aurelia to Kestrel Bay.' },
    ],
    pack: {
      cells: {
        h: cellsH,
        state: cellsState,
        biome: cellsBiome,
        v: cellsV,
        p: cellsP,
        c: cellsC,
      },
      vertices: {
        p: vertexP,
      },
      states: [
        { i: 0, name: 'Neutrals' },
        {
          i: 1,
          name: 'Aurelia',
          fullName: 'High Kingdom of Aurelia',
          form: 'Monarchy',
          formName: 'High Kingdom',
          color: '#7c98b3',
          capital: 1,
          center: 10,
          pole: [500, 225],
          diplomacy: ['x', 'x', 'Ally', 'Rival'],
          dynasty: 'House Solis',
          monarch: { name: 'Queen Isolde III', birthTick: 572, startTick: 599, endTick: 618 },
        },
        {
          i: 2,
          name: 'Kestrel',
          fullName: 'Free Republic of Kestrel',
          form: 'Republic',
          formName: 'Free Republic',
          color: '#9db487',
          capital: 3,
          center: 26,
          pole: [500, 525],
          diplomacy: ['x', 'Ally', 'x', 'Friendly'],
        },
        {
          i: 3,
          name: 'Vaelen',
          fullName: 'Grand Duchy of Vaelen',
          form: 'Monarchy',
          formName: 'Grand Duchy',
          color: '#c48f65',
          capital: 5,
          center: 21,
          pole: [1200, 450],
          diplomacy: ['x', 'Rival', 'Friendly', 'x'],
        },
      ],
      burgs: [
        {},
        { i: 1, name: 'Solhaven', x: 460, y: 210, state: 1, population: 54.2, capital: 1, port: 0, citadel: 1, walls: 1, cell: 10 },
        { i: 2, name: 'Northford', x: 680, y: 310, state: 1, population: 18.4, capital: 0, port: 1, cell: 19 },
        { i: 3, name: 'Kestrel Port', x: 490, y: 540, state: 2, population: 41.8, capital: 1, port: 1, walls: 1, cell: 26 },
        { i: 4, name: 'Grainreach', x: 310, y: 630, state: 2, population: 12.6, capital: 0, port: 0, cell: 33 },
        { i: 5, name: 'Vaelenhold', x: 1180, y: 420, state: 3, population: 29.5, capital: 1, port: 1, citadel: 1, cell: 21 },
        { i: 6, name: 'Saltspire', x: 1240, y: 620, state: 3, population: 9.7, capital: 0, port: 1, cell: 38 },
      ],
      rivers: [
        { i: 1, name: 'Silverflow', type: 'River', cells: [10, 18, 26, 34], length: 245.5, basin: 1 },
        { i: 2, name: 'Mistburn', type: 'Brook', cells: [14, 22, 30], length: 118.2, basin: 2 },
      ],
      routes: [
        {
          i: 1,
          group: 'roads',
          name: 'Crown Highroad',
          feature: 1,
          points: [[460, 210, 10], [490, 390, 18], [490, 540, 26]],
        },
        {
          i: 2,
          group: 'searoutes',
          name: 'Eastern Channel Crossing',
          feature: 0,
          points: [[680, 310, 19], [900, 360, 20], [1180, 420, 21]],
        },
      ],
      markers: [
        { i: 0, type: 'volcanoes', icon: '🌋', x: 520, y: 200 },
        { i: 1, type: 'ruins', icon: '🏛', x: 910, y: 500 },
      ],
    },
  }
}

/**
 * Builds an authentic Azgaar line-delimited `.map` text buffer matching Azgaar's real
 * 38-line save format (pipe header, pipe settings with options JSON & mapName, coordinates,
 * pipe biomes, notes JSON, SVG header, gridGeneral with points, grid.cells.h CSV, states JSON,
 * burgs JSON, 13 pack.cells.* CSV rows, rivers JSON, markers JSON, routes JSON).
 */
function buildRealisticAzgaarMapText() {
  const width = 1400
  const height = 800
  const cols = 10
  const rows = 6
  const points = []
  const gridH = []
  const packBiome = []
  const packState = []
  const zeros = []

  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      points.push([Math.round((gx + 0.5) * (width / cols)), Math.round((gy + 0.5) * (height / rows))])
      zeros.push(0)
      let h = 10
      let st = 0
      let biome = 0
      if (gx >= 1 && gx <= 4 && gy >= 1 && gy <= 4) {
        h = gx === 2 && gy === 1 ? 80 : 44
        st = gy <= 2 ? 1 : 2
        biome = gy <= 2 ? 9 : 6
      } else if (gx >= 6 && gx <= 8 && gy >= 1 && gy <= 4) {
        h = gx === 7 && gy === 3 ? 76 : 36
        st = 3
        biome = 4
      }
      gridH.push(h)
      packState.push(st)
      packBiome.push(biome)
    }
  }

  const options = JSON.stringify({ year: 884, era: 'Starlight Era', eraShort: 'SE' })
  const settingsLine = [
    'km', '3.5', 'sq km', 'm', '1.8', '°C', '2', '', '#ffffff', '99', '99',
    '1000', '1', '100', '50', '27', '-30', '100', options, 'Aethelmar Reach',
  ].join('|')

  const biomesLine = [
    '#466eab,#fbe79f,#b5b887,#d2d082,#c8d68f,#b6d95d,#29bc56,#7dcb35,#409c43,#4b6b32',
    '0,4,10,22,30,50,100,80,90,12',
    'Marine,Hot desert,Cold desert,Savanna,Grassland,Tropical seasonal forest,Temperate deciduous forest,Tropical rainforest,Temperate rainforest,Taiga',
  ].join('|')

  const notes = [
    { id: 'marker0', name: 'Beacon of Frostpeak', legend: 'Ancient watchtower above the northern pines.' },
    { id: 'marker1', name: 'Whispering Standing Stones', legend: 'Pre-imperial stone ring on the eastern downs.' },
  ]

  const states = [
    { i: 0, name: 'Neutrals' },
    {
      i: 1,
      name: 'Frostmarch',
      fullName: 'Kingdom of Frostmarch',
      form: 'Monarchy',
      formName: 'Kingdom',
      color: '#6d8ca8',
      capital: 1,
      pole: [380, 220],
      diplomacy: ['x', 'x', 'Friendly', 'Enemy'],
      dynasty: 'House Halvorsen',
      ruler: { name: 'King Torsten IV', startTick: 860, endTick: 884 },
    },
    {
      i: 2,
      name: 'Aldervale',
      fullName: 'Merchant League of Aldervale',
      form: 'Republic',
      formName: 'Merchant League',
      color: '#88a876',
      capital: 3,
      pole: [380, 520],
      diplomacy: ['x', 'Friendly', 'x', 'Ally'],
    },
    {
      i: 3,
      name: 'Suncrown',
      fullName: 'Principality of Suncrown',
      form: 'Monarchy',
      formName: 'Principality',
      color: '#c8a962',
      capital: 4,
      pole: [1040, 380],
      diplomacy: ['x', 'Enemy', 'Ally', 'x'],
    },
  ]

  const burgs = [
    {},
    { i: 1, name: 'Frosthold', x: 350, y: 210, state: 1, population: 36.4, capital: 1, port: 0, citadel: 1, walls: 1 },
    { i: 2, name: 'Pineport', x: 610, y: 270, state: 1, population: 14.2, capital: 0, port: 1 },
    { i: 3, name: 'Alderhaven', x: 420, y: 520, state: 2, population: 48.0, capital: 1, port: 1, walls: 1 },
    { i: 4, name: 'Solspire', x: 1030, y: 370, state: 3, population: 33.1, capital: 1, port: 1, citadel: 1 },
    { i: 5, name: 'Goldbay', x: 960, y: 560, state: 3, population: 15.8, capital: 0, port: 1 },
  ]

  const rivers = [
    { i: 1, name: 'Whitewater', type: 'River', cells: [12, 22, 32, 42], length: 210.4, basin: 1 },
    { i: 2, name: 'Sunbrook', type: 'River', cells: [17, 27, 37], length: 142.0, basin: 2 },
  ]

  const markers = [
    { i: 0, type: 'towers', icon: '🗼', x: 310, y: 180 },
    { i: 1, type: 'ruins', icon: '🏛', x: 1120, y: 450 },
  ]

  const routes = [
    { i: 1, group: 'roads', name: 'North-South Causeway', points: [[350, 210, 12], [390, 360, 22], [420, 520, 32]] },
    { i: 2, group: 'searoutes', name: 'Strait Crossing', points: [[610, 270, 14], [800, 320, 15], [1030, 370, 27]] },
  ]

  const lines = [
    `1.99.0|Azgaar Fantasy Map Generator|2026-01-15|7741209|${width}|${height}|901`, // 0
    settingsLine, // 1
    JSON.stringify({ latT: 50, latN: 60, latS: 10, lonT: 70, lonW: -35, lonE: 35 }), // 2
    biomesLine, // 3
    JSON.stringify(notes), // 4
    `<svg id="map" width="${width}" height="${height}"></svg>`, // 5
    JSON.stringify({ spacing: 140, cellsX: cols, cellsY: rows, points }), // 6
    gridH.join(','), // 7
    zeros.join(','), // 8
    zeros.join(','), // 9
    zeros.join(','), // 10
    zeros.join(','), // 11
    '', // 12
    JSON.stringify([]), // 13 features
    JSON.stringify([]), // 14 cultures
    JSON.stringify(states), // 15 states
    JSON.stringify(burgs), // 16 burgs
    packBiome.join(','), // 17 pack.cells.biome
    zeros.join(','), // 18 pack.cells.burg
    zeros.join(','), // 19 pack.cells.conf
    zeros.join(','), // 20 pack.cells.culture
    zeros.join(','), // 21 pack.cells.fl
    zeros.join(','), // 22 pack.cells.pop
    zeros.join(','), // 23 pack.cells.r
    zeros.join(','), // 24 pack.cells.road
    zeros.join(','), // 25 pack.cells.s
    packState.join(','), // 26 pack.cells.state
    zeros.join(','), // 27 pack.cells.religion
    zeros.join(','), // 28 pack.cells.province
    zeros.join(','), // 29 pack.cells.crossroad
    JSON.stringify([]), // 30 religions
    JSON.stringify([]), // 31 provinces
    '', // 32 namesData
    JSON.stringify(rivers), // 33 rivers
    '', // 34 rulers
    JSON.stringify([]), // 35 fonts
    JSON.stringify(markers), // 36 markers
    JSON.stringify(routes), // 37 routes
  ]
  return `${lines.join('\n')}\n`
}

function buildMultipartBody(filename, fileBytes, metadata) {
  const boundary = '----MinnexAzgaarTestBoundary7MA4YWxkTrZu0gW'
  const parts = []
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    'utf8',
  ))
  parts.push(Buffer.isBuffer(fileBytes) ? fileBytes : Buffer.from(fileBytes))
  parts.push(Buffer.from('\r\n', 'utf8'))
  if (metadata && Object.keys(metadata).length > 0) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      'utf8',
    ))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  }
}

test('Azgaar Full JSON mesh import: Y-axis flip, exact half-edge polygon union, rivers/routes/markers/biomes, calendar & lineage validation', async () => {
  const fixture = buildRichAzgaarFullJson()
  const bytes = Buffer.from(JSON.stringify(fixture), 'utf8')

  assert.equal(detectAzgaarUpload({ filename: 'shattered-crown.json', bytes }), 'azgaar-json')

  const compiled = compileAzgaarWorld({ filename: 'shattered-crown.json', bytes })
  assert.equal(compiled.worldId, 'shattered-crown')
  assert.equal(compiled.title, 'Shattered Crown')
  assert.equal(compiled.preview.geometryTier, 'exact-mesh')
  assert.equal(compiled.counts.states, 3)
  assert.equal(compiled.counts.burgs, 6)
  assert.equal(compiled.counts.capitals, 3)
  assert.equal(compiled.counts.ports, 4)
  assert.equal(compiled.counts.rivers, 2)
  assert.equal(compiled.counts.routes, 2)
  assert.equal(compiled.counts.markers, 2)
  assert.ok(compiled.counts.peaks >= 1, 'should detect highland peaks with h >= 70')
  assert.equal(compiled.counts.biomes, 3)
  assert.equal(compiled.counts.offices, 3)
  assert.equal(compiled.counts.rulers, 1)
  assert.equal(compiled.counts.houses, 1)

  const assetMap = new Map(compiled.assets)
  const land = assetMap.get('surfaces/mainland/land.geojson')
  const polities = assetMap.get('surfaces/mainland/polities.geojson')
  const settlements = assetMap.get('surfaces/mainland/settlements.geojson')
  const sites = assetMap.get('surfaces/mainland/sites.geojson')
  const detail = assetMap.get('surfaces/mainland/detail-network.geojson')
  const envLayer = assetMap.get('surfaces/mainland/environment.geojson')

  // Land should merge into 2 disconnected landmasses (west continent + east island) as a MultiPolygon!
  assert.equal(land.features.length, 1)
  assert.equal(land.features[0].geometry.type, 'MultiPolygon')
  assert.equal(land.features[0].geometry.coordinates.length, 2)

  // State 1 (Aurelia: Azgaar x=200..800, y=150..450 -> flipped north-up y'=450..750)
  // Exact half-edge merge of 6 rectangular cells simplifies to a 4-corner rectangle (5 closed coords)!
  const aurelia = polities.features.find((f) => f.id === 'world:shattered-crown:realm:aurelia')
  assert.ok(aurelia)
  assert.equal(aurelia.properties.name, 'High Kingdom of Aurelia')
  assert.equal(aurelia.properties.color, '#7c98b3')
  assert.equal(aurelia.properties.capital, 'Solhaven')
  assert.equal(aurelia.geometry.type, 'Polygon')
  assert.equal(aurelia.geometry.coordinates[0].length, 5, 'merged 6-cell rectangle should simplify with zero internal seams')
  const aureliaYs = aurelia.geometry.coordinates[0].map((pt) => pt[1])
  assert.equal(Math.min(...aureliaYs), 450)
  assert.equal(Math.max(...aureliaYs), 750)
  assert.deepEqual(aurelia.properties.diplomacy.ally, ['Free Republic of Kestrel'])

  // Verify Y-axis flip on settlements: Solhaven (460, 210) -> (460, 900 - 210 = 690)
  const solhaven = settlements.features.find((f) => f.properties.name === 'Solhaven')
  assert.ok(solhaven)
  assert.deepEqual(solhaven.geometry.coordinates, [460, 690])
  assert.equal(solhaven.properties.capital, true)
  assert.equal(solhaven.properties.isCapital, true)
  assert.equal(solhaven.properties.port, false)
  assert.equal(solhaven.properties.population, 54200)
  assert.equal(solhaven.properties.realmId, 'world:shattered-crown:realm:aurelia')

  // Verify detail-network covers rivers, roads, and sea-routes with north-up flipped coordinates
  const silverflow = detail.features.find((f) => f.properties.name === 'Silverflow')
  const highroad = detail.features.find((f) => f.properties.name === 'Crown Highroad')
  const seaRoute = detail.features.find((f) => f.properties.name === 'Eastern Channel Crossing')
  assert.equal(silverflow?.properties.kind, 'river')
  assert.equal(highroad?.properties.kind, 'road')
  assert.deepEqual(highroad?.geometry.coordinates[0], [460, 690])
  assert.equal(seaRoute?.properties.kind, 'sea-route')

  // Verify marker notes linkage & Y-flip: Ashwatch Caldera (520, 200) -> (520, 700)
  const caldera = sites.features.find((f) => f.properties.name === 'Ashwatch Caldera')
  assert.ok(caldera)
  assert.deepEqual(caldera.geometry.coordinates, [520, 700])
  assert.match(caldera.properties.description, /obsidian crater/u)

  // Verify biomes merged cleanly
  assert.equal(envLayer.features.length, 3)

  // Verify calendar & lineage contracts pass validateStudyArtifact() with 0 errors
  const worldCheck = validateStudyArtifact({ format: 'minnex.study-world/1', data: compiled.worldManifest, trustTier: 'local' })
  assert.equal(worldCheck.valid, true, JSON.stringify(worldCheck.errors))
  assert.equal(compiled.worldManifest.calendar.defaultTick, 618)
  assert.equal(compiled.worldManifest.calendar.eras[1].shortLabel, 'AE')

  const lineageCheck = validateStudyArtifact({ format: 'minnex.study-lineage/1', data: compiled.lineage, trustTier: 'local' })
  assert.equal(lineageCheck.valid, true, JSON.stringify(lineageCheck.errors))
  assert.equal(compiled.lineage.offices.length, 3)
  assert.equal(compiled.lineage.people[0].label, 'Queen Isolde III')
  assert.equal(compiled.lineage.houses[0].label, 'House Solis')

  // Write project & check via checkWorldProject()
  const { root } = await scratch('json-project')
  const projectDir = join(root, 'project')
  const outDir = join(root, 'pack')
  const built = await importAzgaarBuffer({
    filename: 'shattered-crown.json',
    bytes,
    outDir,
    projectOutDir: projectDir,
  })
  assert.equal(built.ok, true)
  const projectCheck = await checkWorldProject(projectDir)
  assert.equal(projectCheck.valid, true, JSON.stringify(projectCheck.errors))
  assert.equal(projectCheck.errors.length, 0)

  const packManifest = JSON.parse(readFileSync(join(outDir, 'minnex.pack.json'), 'utf8'))
  const packCheck = validateStudyArtifact({ format: 'minnex.pack/1', data: packManifest, trustTier: 'local' })
  assert.equal(packCheck.valid, true, JSON.stringify(packCheck.errors))
})

test('Azgaar Full JSON array-of-objects cells/vertices and inland lake hole rings merge cleanly', () => {
  const width = 1000
  const height = 1000
  const cols = 5
  const rows = 5
  const step = 200
  const vertices = []
  const vid = (vx, vy) => vy * (cols + 1) + vx
  for (let vy = 0; vy <= rows; vy += 1) {
    for (let vx = 0; vx <= cols; vx += 1) {
      vertices.push({ i: vid(vx, vy), p: [vx * step, vy * step] })
    }
  }

  // 3×3 ring of land (gx=1..3, gy=1..3) with an inland lake (h=12) at the center cell (2,2)!
  const cells = []
  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const i = gy * cols + gx
      const isRing = gx >= 1 && gx <= 3 && gy >= 1 && gy <= 3 && !(gx === 2 && gy === 2)
      cells.push({
        i,
        v: [vid(gx, gy), vid(gx + 1, gy), vid(gx + 1, gy + 1), vid(gx, gy + 1)],
        p: [(gx + 0.5) * step, (gy + 0.5) * step],
        h: isRing ? 36 : 12,
        state: isRing ? 1 : 0,
        biome: isRing ? 6 : 0,
      })
    }
  }

  const doc = {
    info: { mapName: 'Caldera Ring', width, height, seed: '9911', version: '1.105.0', era: 'Ring Era', eraShort: 'RE', year: 300 },
    settings: { distanceUnit: 'mi', distanceScale: 2, populationRate: 1000 },
    pack: {
      cells,
      vertices,
      states: [
        { i: 0, name: 'Neutrals' },
        { i: 1, name: 'Ringhaven', fullName: 'Republic of Ringhaven', form: 'Republic', color: '#8ab', capital: 1, pole: [300, 300] },
      ],
      burgs: [
        {},
        { i: 1, name: 'Lakecrest', x: 300, y: 300, state: 1, population: 24, capital: 1, port: 1 },
      ],
      rivers: [],
      routes: [],
      markers: [],
    },
  }

  const compiled = compileAzgaarWorld({ filename: 'caldera-ring.json', bytes: Buffer.from(JSON.stringify(doc), 'utf8') })
  assert.equal(compiled.preview.geometryTier, 'exact-mesh')
  // Distance scale converted from 2 miles -> ~3.22 km!
  assert.equal(compiled.preview.unitScaleKm, 3.22)
  const assetMap = new Map(compiled.assets)
  const land = assetMap.get('surfaces/mainland/land.geojson')
  const polities = assetMap.get('surfaces/mainland/polities.geojson')

  // Outer ring + 1 inland lake hole ring!
  assert.equal(land.features[0].geometry.type, 'Polygon')
  assert.equal(land.features[0].geometry.coordinates.length, 2, 'land polygon should preserve interior lake hole ring')
  assert.equal(polities.features[0].geometry.type, 'Polygon')
  assert.equal(polities.features[0].geometry.coordinates.length, 2, 'polity polygon should preserve interior lake hole ring')
  assert.equal(polities.features[0].properties.color, '#88aabb', '3-digit hex color should normalize to 6-digit hex')
})

test('Compact azgaar-import/1 canonical example JSON compiles cleanly with fallback polygons and passes checkWorldProject()', async () => {
  const bytes = readFileSync(EXAMPLE_AZGAAR)
  assert.equal(detectAzgaarUpload({ filename: 'azgaar-import.example.json', bytes }), 'azgaar-json')

  const { root } = await scratch('example-compact')
  const outDir = join(root, 'valdris-pack')
  const projectDir = join(root, 'valdris-project')
  const result = await importAzgaarBuffer({
    filename: 'azgaar-import.example.json',
    bytes,
    outDir,
    projectOutDir: projectDir,
  })
  assert.equal(result.ok, true)
  assert.equal(result.worldId, 'valdris-archipelago')
  assert.equal(result.surfaceId, 'valdris-main')
  assert.equal(result.counts.states, 2)
  assert.equal(result.counts.burgs, 2)
  assert.equal(result.counts.rivers, 1)
  assert.equal(result.counts.routes, 1)

  const check = await checkWorldProject(projectDir)
  assert.equal(check.valid, true, JSON.stringify(check.errors))
})

test('Line-delimited Azgaar .map (BOTH plain text and gzipped) parses identically and validates cleanly', async () => {
  const mapText = buildRealisticAzgaarMapText()
  const plainBytes = Buffer.from(mapText, 'utf8')
  const gzippedBytes = gzipSync(plainBytes)

  assert.equal(detectAzgaarUpload({ filename: 'aethelmar.map', bytes: plainBytes }), 'azgaar-map')
  assert.equal(detectAzgaarUpload({ filename: 'aethelmar.map', bytes: gzippedBytes }), 'azgaar-map')

  const plainPreview = previewAzgaarUpload({ filename: 'aethelmar.map', bytes: plainBytes })
  const gzipPreview = previewAzgaarUpload({ filename: 'aethelmar.map', bytes: gzippedBytes })

  assert.equal(plainPreview.kind, 'world')
  assert.equal(plainPreview.sourceFormat, 'azgaar-map')
  assert.equal(plainPreview.title, 'Aethelmar Reach')
  assert.equal(plainPreview.world.era, 'Starlight Era')
  assert.equal(plainPreview.world.eraShort, 'SE')
  assert.equal(plainPreview.world.year, 884)
  assert.equal(plainPreview.world.unitScaleKm, 3.5)
  assert.equal(plainPreview.world.counts.states, 3)
  assert.equal(plainPreview.world.counts.burgs, 5)
  assert.equal(plainPreview.world.counts.rivers, 2)
  assert.equal(plainPreview.world.counts.routes, 2)
  assert.equal(plainPreview.world.counts.markers, 2)
  assert.equal(plainPreview.world.counts.biomes, 3)
  assert.equal(plainPreview.world.counts.offices, 3)
  assert.equal(plainPreview.world.counts.rulers, 1)
  assert.deepEqual(gzipPreview.world.counts, plainPreview.world.counts)

  const { root } = await scratch('map-gzip')
  const projectDir = join(root, 'aethelmar-project')
  const built = await importAzgaarBuffer({
    filename: 'aethelmar.map',
    bytes: gzippedBytes,
    outDir: join(root, 'aethelmar-pack'),
    projectOutDir: projectDir,
  })
  assert.equal(built.ok, true)
  const check = await checkWorldProject(projectDir)
  assert.equal(check.valid, true, JSON.stringify(check.errors))
})

test('CLI `minnex-study world import-azgaar` writes offline artifacts while live 0.9.0 HTTP server remains strictly Earth-only', { timeout: 120_000 }, async (context) => {
  const { root, env, folders } = await scratch('cli-and-server')

  // 1. CLI import of Full JSON with --out + --install-local still validates offline contracts cleanly.
  const jsonFile = join(root, 'shattered-crown.json')
  writeFileSync(jsonFile, JSON.stringify(buildRichAzgaarFullJson(), null, 2))
  const cliOutDir = join(root, 'cli-pack-out')

  const cliRes = await runCli(env, [
    'world', 'import-azgaar', jsonFile,
    '--out', cliOutDir,
    '--id', 'crown-cli',
    '--title', 'Crown From CLI',
    '--install-local',
    '--json',
  ])
  assert.equal(cliRes.code, 0, cliRes.stderr)
  const cliJson = JSON.parse(cliRes.stdout)
  assert.equal(cliJson.ok, true)
  assert.equal(cliJson.worldId, 'crown-cli')
  assert.equal(cliJson.title, 'Crown From CLI')
  assert.ok(realpathSync.native(cliJson.installDir).startsWith(realpathSync.native(join(folders.data, 'local-packs'))))

  // Negative CLI check: missing --out / --install-local exits 2
  const badCli = await runCli(env, ['world', 'import-azgaar', jsonFile, '--json'])
  assert.equal(badCli.code, 2)

  // Start Study server against scratch homes
  const server = startServer(env)
  context.after(async () => { await server.stop() })
  await server.ready

  const { url } = readRecord(env).running
  const cookie = await studyCookie(url, env)

  const getJson = async (path) => {
    const res = await fetch(`${url}${path}`, { headers: { cookie } })
    return { status: res.status, body: await res.json() }
  }

  // 2. 0.9.0 public runtime stays strictly Earth-only: GET /api/worlds ignores non-Earth local packs,
  // custom scenes return 404, and /api/resources never lists non-Earth worlds.
  const worldsRes = await getJson('/api/worlds')
  assert.equal(worldsRes.status, 200)
  assert.deepEqual(worldsRes.body.worlds.map((w) => w.worldId), ['earth'])

  const crownScene = await getJson('/api/atlas/worlds/crown-cli/surfaces/mainland/scene')
  assert.equal(crownScene.status, 404)

  const resourcesRes = await getJson('/api/resources')
  assert.equal(resourcesRes.status, 200)
  assert.equal(resourcesRes.body.resources.some((entry) => entry.resource.id === 'crown-cli'), false)

  // 3. In-app multipart upload rejects Azgaar .map and .json files cleanly with 400 in 0.9.0.
  const mapBytes = Buffer.from(buildRealisticAzgaarMapText(), 'utf8')
  const previewForm = buildMultipartBody('aethelmar.map', mapBytes)
  const previewRes = await fetch(`${url}/api/local-packs/preview`, {
    method: 'POST',
    headers: { cookie, origin: url, 'content-type': previewForm.contentType },
    body: previewForm.body,
  })
  assert.equal(previewRes.status, 400)

  const badJsonForm = buildMultipartBody('random.json', Buffer.from('{"hello":"world"}', 'utf8'))
  const badJsonRes = await fetch(`${url}/api/local-packs/preview`, {
    method: 'POST',
    headers: { cookie, origin: url, 'content-type': badJsonForm.contentType },
    body: badJsonForm.body,
  })
  assert.equal(badJsonRes.status, 400)
})
