import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'

import { buildWorldMapArtPack } from '../server/atlas/world/world-map-art-builder.mjs'

const args = parseArguments(process.argv.slice(2))
if (args.help) {
  process.stdout.write(`Build the immutable engraved world-map art pack.\n\n${usage()}\n`)
  process.exit(0)
}
if (!args.inputs || !args.output) throw new Error(`MAP_ART_BUILD_ARGUMENTS_REQUIRED\n${usage()}`)

const inputPlanPath = resolve(args.inputs)
const inputPlan = JSON.parse(await readFile(inputPlanPath, 'utf8'))
const inputPaths = resolveInputPlan(inputPlan, dirname(inputPlanPath))
const result = await buildWorldMapArtPack({
  outputPath: resolve(args.output),
  inputPaths,
  sourceManifestPath: args.sourceManifest ? resolve(args.sourceManifest) : undefined,
  artManifestPath: args.artManifest ? resolve(args.artManifest) : undefined,
  crosswalkPath: args.crosswalk ? resolve(args.crosswalk) : undefined,
  placementModelPath: args.placementModel ? resolve(args.placementModel) : undefined,
  overwrite: args.overwrite,
  options: {
    ...(args.maximumVectorZoom === undefined ? {} : { maximumVectorZoom: args.maximumVectorZoom }),
    ...(args.maximumRasterZoom === undefined ? {} : { maximumRasterZoom: args.maximumRasterZoom }),
    ...(args.rasterTileSize === undefined ? {} : { rasterTileSize: args.rasterTileSize }),
    ...(args.candidateSpacingKm === undefined ? {} : { candidateSpacingKm: args.candidateSpacingKm }),
  },
  onProgress(event) {
    const detail = Object.entries(event).filter(([key]) => key !== 'stage').map(([key, value]) => `${key}=${value}`).join(' ')
    process.stderr.write(`[${event.stage}]${detail ? ` ${detail}` : ''}\n`)
  },
})
process.stdout.write(`${JSON.stringify(result)}\n`)

function resolveInputPlan(plan, baseDirectory) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('MAP_ART_INPUT_PLAN_INVALID')
  const path = (value, label) => {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`MAP_ART_INPUT_PATH_MISSING:${label}`)
    return isAbsolute(value) ? resolve(value) : resolve(baseDirectory, value)
  }
  const years = (value, label) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`MAP_ART_INPUT_PATHS_MISSING:${label}`)
    return Object.fromEntries(Object.entries(value).map(([year, value]) => [year, path(value, `${label}:${year}`)]))
  }
  return {
    resolveEcoregions: path(plan.resolveEcoregions, 'resolveEcoregions'),
    land: path(plan.land, 'land'),
    lakes: path(plan.lakes, 'lakes'),
    etopo: path(plan.etopo, 'etopo'),
    bathymetry: path(plan.bathymetry, 'bathymetry'),
    rivers: path(plan.rivers, 'rivers'),
    artRoot: path(plan.artRoot, 'artRoot'),
    hydeLanduse: years(plan.hydeLanduse, 'hydeLanduse'),
    hydePopulation: years(plan.hydePopulation, 'hydePopulation'),
  }
}

function parseArguments(values) {
  const result = { overwrite: false, help: false }
  const names = new Map([
    ['--inputs', 'inputs'],
    ['--output', 'output'],
    ['--source-manifest', 'sourceManifest'],
    ['--art-manifest', 'artManifest'],
    ['--crosswalk', 'crosswalk'],
    ['--placement-model', 'placementModel'],
  ])
  const numbers = new Map([
    ['--maximum-vector-zoom', 'maximumVectorZoom'],
    ['--maximum-raster-zoom', 'maximumRasterZoom'],
    ['--raster-tile-size', 'rasterTileSize'],
    ['--candidate-spacing-km', 'candidateSpacingKm'],
  ])
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]
    if (value === '--overwrite') result.overwrite = true
    else if (value === '--help' || value === '-h') result.help = true
    else if (names.has(value)) result[names.get(value)] = requiredValue(values, ++index, value)
    else if (numbers.has(value)) {
      const number = Number(requiredValue(values, ++index, value))
      if (!Number.isFinite(number)) throw new Error(`MAP_ART_BUILD_ARGUMENT_INVALID:${value}`)
      result[numbers.get(value)] = number
    } else throw new Error(`MAP_ART_BUILD_ARGUMENT_UNKNOWN:${value}`)
  }
  return result
}

function requiredValue(values, index, option) {
  const value = values[index]
  if (!value || value.startsWith('--')) throw new Error(`MAP_ART_BUILD_ARGUMENT_MISSING:${option}`)
  return value
}

function usage() {
  return 'node scripts/build-world-map-art.mjs --inputs <explicit-input-plan.json> --output <world-map-art.sqlite> [--overwrite] [--maximum-vector-zoom 8] [--maximum-raster-zoom 4]'
}
