// Deterministic Azgaar Fantasy Map Generator (.map & Full JSON / azgaar-import/1) importer.
// Converts Azgaar exports into validated `minnex.study-world/1` + `minnex.study-lineage/1`
// projects and compiles runtime-ready `minnex.pack/1` bundles with north-up planar GeoJSON.

import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { appendAll, maxNumber } from '../array-safe.mjs'
import { CatalogError } from '../catalog/catalog-registry.mjs'
import { validateStudyArtifact } from '../contracts/validate-study-artifact.mjs'
import { buildWorldPack } from './world-builder.mjs'
import { checkWorldProject } from './world-checker.mjs'

const MAX_AZGAAR_INPUT_BYTES = 50 * 1024 * 1024
const MAX_AZGAAR_UNCOMPRESSED_BYTES = 96 * 1024 * 1024
const DEFAULT_SEA_LEVEL = 20
const DEFAULT_MAX_ELEVATION_METERS = 4800
const DEFAULT_UNIT_SCALE_KM = 3
const DEFAULT_POPULATION_RATE = 1000
const HEX6_RE = /^#[0-9a-fA-F]{6}$/u
const HEX3_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/u
const AZGAAR_MAP_HEADER_RE = /^\d+\.\d+(?:\.\d+)?[^|\r\n]*\|[^|\r\n]*\|[^|\r\n]*\|[^|\r\n]*\|/u

const RESERVED_WORLD_IDS = new Set(['earth', 'location'])

// Standard Azgaar Fantasy Map Generator biome definitions (indices 0..12).
const DEFAULT_AZGAAR_BIOMES = Object.freeze([
  { i: 0, name: 'Marine', color: '#466eab' },
  { i: 1, name: 'Hot desert', color: '#fbe79f' },
  { i: 2, name: 'Cold desert', color: '#b5b887' },
  { i: 3, name: 'Savanna', color: '#d2d082' },
  { i: 4, name: 'Grassland', color: '#c8d68f' },
  { i: 5, name: 'Tropical seasonal forest', color: '#b6d95d' },
  { i: 6, name: 'Temperate deciduous forest', color: '#29bc56' },
  { i: 7, name: 'Tropical rainforest', color: '#7dcb35' },
  { i: 8, name: 'Temperate rainforest', color: '#409c43' },
  { i: 9, name: 'Taiga', color: '#4b6b32' },
  { i: 10, name: 'Tundra', color: '#96784b' },
  { i: 11, name: 'Glacier', color: '#d5e7eb' },
  { i: 12, name: 'Wetland', color: '#0b9131' },
])

const FALLBACK_STATE_PALETTE = Object.freeze([
  '#7c98b3', '#9db487', '#c48f65', '#9d82a8', '#c8a962', '#6fa3a0',
  '#b87872', '#7d9e76', '#8d8cb5', '#ba926a', '#6d8ca8', '#a3a86b',
])

const FORM_TO_OFFICE_TITLE = Object.freeze({
  Monarchy: 'Monarch',
  Republic: 'First Consul',
  Theocracy: 'High Prelate',
  Union: 'High Steward',
  Anarchy: 'Council',
})

const FORM_NAME_TITLE_RULES = Object.freeze([
  [/empire|imperium/iu, 'Emperor'],
  [/tsardom/iu, 'Tsar'],
  [/sultanate/iu, 'Sultan'],
  [/caliphate/iu, 'Caliph'],
  [/khanate/iu, 'Khan'],
  [/shogunate/iu, 'Shogun'],
  [/kingdom|realm/iu, 'Monarch'],
  [/grand duchy|duchy/iu, 'Duke'],
  [/principality/iu, 'Prince'],
  [/archbishopric|bishopric|theocracy|holy/iu, 'High Prelate'],
  [/republic|league|commonwealth|confederacy|free city/iu, 'First Consul'],
  [/dominion|protectorate|federation|union/iu, 'High Steward'],
])

const DIPLOMACY_RELATIONS = new Set(['Ally', 'Friendly', 'Rival', 'Enemy', 'Suzerain', 'Vassal'])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isGzipBuffer(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

function roundCoord(value) {
  return Math.round(value * 100) / 100
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function finiteNumber(value, fallback = null) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof num === 'number' && Number.isFinite(num) ? num : fallback
}

function integerOrNull(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/u.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10)
    return Number.isSafeInteger(parsed) ? parsed : null
  }
  return null
}

function slugifyWorld(raw, fallback = 'azgaar-world') {
  const ascii = String(raw ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 56)
    .replace(/-+$/u, '')
  if (!ascii || ascii.length < 2) return fallback
  if (RESERVED_WORLD_IDS.has(ascii)) return `${ascii}-world`
  return ascii
}

function slugifyPart(raw, fallback = 'item') {
  const ascii = String(raw ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48)
    .replace(/-+$/u, '')
  return ascii || fallback
}

function uniqueSlug(raw, usedSet, fallback = 'item') {
  const base = slugifyPart(raw, fallback)
  if (!usedSet.has(base)) {
    usedSet.add(base)
    return base
  }
  let suffix = 2
  while (usedSet.has(`${base}-${suffix}`)) suffix += 1
  const unique = `${base}-${suffix}`
  usedSet.add(unique)
  return unique
}

function normalizeHexColor(raw, fallbackIndex = 0) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (HEX6_RE.test(trimmed)) return trimmed.toLowerCase()
    const match3 = trimmed.match(HEX3_RE)
    if (match3) return `#${match3[1]}${match3[1]}${match3[2]}${match3[2]}${match3[3]}${match3[3]}`.toLowerCase()
  }
  return FALLBACK_STATE_PALETTE[Math.abs(fallbackIndex) % FALLBACK_STATE_PALETTE.length]
}

function distanceScaleToKm(scale, unit) {
  const num = finiteNumber(scale, null)
  if (num === null || num <= 0) return DEFAULT_UNIT_SCALE_KM
  const cleaned = String(unit ?? 'km').trim().toLowerCase()
  if (cleaned === 'mi' || cleaned === 'mile' || cleaned === 'miles') return roundCoord(num * 1.60934)
  if (cleaned === 'lg' || cleaned === 'league' || cleaned === 'leagues') return roundCoord(num * 4.82803)
  if (cleaned === 'nm' || cleaned === 'nmi') return roundCoord(num * 1.852)
  return roundCoord(num)
}

function deriveEraShort(eraLabel) {
  const words = String(eraLabel ?? '').trim().split(/\s+/u).filter(Boolean)
  if (words.length === 0) return 'AE'
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase()
  const initials = words
    .filter((word, idx) => idx === 0 || !/^(?:of|the|and|in|on|to)$/iu.test(word))
    .map((word) => word[0].toUpperCase())
    .join('')
  return (initials || words[0].slice(0, 3).toUpperCase()).slice(0, 12)
}

function titleFromFilename(filename) {
  const base = basename(String(filename ?? 'Azgaar World'), extname(String(filename ?? '')))
  const spaced = base.replace(/[_-]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (!spaced) return 'Azgaar World'
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function flipPoint(x, y, width, height) {
  return [
    clamp(roundCoord(x), 0, width),
    clamp(roundCoord(height - y), 0, height),
  ]
}

function decodeAzgaarText(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (buffer.length === 0) {
    throw new CatalogError('empty-import', 'Choose a non-empty Azgaar map file to import.')
  }
  if (buffer.length > MAX_AZGAAR_INPUT_BYTES) {
    throw new CatalogError('payload-too-large', 'Azgaar map imports are limited to 50 MB per file.', { status: 413 })
  }
  if (isGzipBuffer(buffer)) {
    try {
      return gunzipSync(buffer, { maxOutputLength: MAX_AZGAAR_UNCOMPRESSED_BYTES }).toString('utf8')
    } catch (error) {
      throw new CatalogError('invalid-azgaar-map', `Could not decompress gzipped Azgaar map: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return buffer.toString('utf8')
}

function tryParseJson(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}

function parseCsvNumbers(line) {
  if (typeof line !== 'string' || line.trim() === '') return []
  const parts = line.split(',')
  const out = new Array(parts.length)
  for (let i = 0; i < parts.length; i += 1) {
    const val = Number(parts[i])
    out[i] = Number.isFinite(val) ? val : 0
  }
  return out
}

function isCsvNumericRow(line) {
  if (typeof line !== 'string') return false
  const trimmed = line.trim()
  if (trimmed.length === 0) return false
  return /^-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?)*$/u.test(trimmed)
}

function parseNotesMap(rawNotes) {
  const map = new Map()
  if (!Array.isArray(rawNotes)) return map
  for (const item of rawNotes) {
    if (!isPlainObject(item) || typeof item.id !== 'string') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const legend = typeof item.legend === 'string' ? item.legend.trim() : ''
    if (name || legend) map.set(item.id, { name, legend })
  }
  return map
}

function normalizeBiomes(rawBiomes) {
  const byId = new Map(DEFAULT_AZGAAR_BIOMES.map((b) => [b.i, { ...b }]))
  if (isPlainObject(rawBiomes) && Array.isArray(rawBiomes.name)) {
    for (let i = 0; i < rawBiomes.name.length; i += 1) {
      const idx = Array.isArray(rawBiomes.i) && Number.isInteger(rawBiomes.i[i]) ? rawBiomes.i[i] : i
      const name = String(rawBiomes.name[i] ?? '').trim() || `Biome ${idx}`
      const color = normalizeHexColor(rawBiomes.color?.[i], idx)
      byId.set(idx, { i: idx, name, color })
    }
  } else if (Array.isArray(rawBiomes)) {
    for (let i = 0; i < rawBiomes.length; i += 1) {
      const entry = rawBiomes[i]
      if (!isPlainObject(entry)) continue
      const idx = Number.isInteger(entry.i) ? entry.i : i
      const name = String(entry.name ?? '').trim() || `Biome ${idx}`
      const color = normalizeHexColor(entry.color, idx)
      byId.set(idx, { i: idx, name, color })
    }
  }
  return byId
}

function normalizeVertices(rawVertices) {
  if (!rawVertices) return null
  if (isPlainObject(rawVertices) && Array.isArray(rawVertices.p)) {
    return rawVertices.p
  }
  if (Array.isArray(rawVertices)) {
    const p = []
    for (const entry of rawVertices) {
      if (isPlainObject(entry) && Array.isArray(entry.p) && entry.p.length >= 2) {
        const idx = Number.isInteger(entry.i) ? entry.i : p.length
        p[idx] = [Number(entry.p[0]), Number(entry.p[1])]
      }
    }
    return p.length > 0 ? p : null
  }
  return null
}

function normalizeCells(rawCells) {
  if (!rawCells) return { count: 0, h: null, state: null, biome: null, v: null, p: null, c: null }
  if (Array.isArray(rawCells)) {
    const count = rawCells.length
    const h = new Array(count)
    const state = new Array(count)
    const biome = new Array(count)
    const v = new Array(count)
    const p = new Array(count)
    const c = new Array(count)
    let hasH = false
    let hasState = false
    let hasBiome = false
    let hasV = false
    let hasP = false
    let hasC = false
    for (let idx = 0; idx < count; idx += 1) {
      const cell = rawCells[idx]
      if (!isPlainObject(cell)) continue
      const ci = Number.isInteger(cell.i) ? cell.i : idx
      if (typeof cell.h === 'number') { h[ci] = cell.h; hasH = true }
      if (typeof cell.state === 'number') { state[ci] = cell.state; hasState = true }
      if (typeof cell.biome === 'number') { biome[ci] = cell.biome; hasBiome = true }
      if (Array.isArray(cell.v) && cell.v.length >= 3) { v[ci] = cell.v; hasV = true }
      if (Array.isArray(cell.p) && cell.p.length >= 2) { p[ci] = [Number(cell.p[0]), Number(cell.p[1])]; hasP = true }
      if (Array.isArray(cell.c)) { c[ci] = cell.c; hasC = true }
    }
    return {
      count,
      h: hasH ? h : null,
      state: hasState ? state : null,
      biome: hasBiome ? biome : null,
      v: hasV ? v : null,
      p: hasP ? p : null,
      c: hasC ? c : null,
    }
  }
  if (isPlainObject(rawCells)) {
    const h = Array.isArray(rawCells.h) ? rawCells.h : null
    const state = Array.isArray(rawCells.state) ? rawCells.state : null
    const biome = Array.isArray(rawCells.biome) ? rawCells.biome : null
    const v = Array.isArray(rawCells.v) ? rawCells.v : null
    const p = Array.isArray(rawCells.p) ? rawCells.p : null
    const c = Array.isArray(rawCells.c) ? rawCells.c : null
    const count = Math.max(h?.length ?? 0, state?.length ?? 0, v?.length ?? 0, p?.length ?? 0, biome?.length ?? 0)
    return { count, h, state, biome, v, p, c }
  }
  return { count: 0, h: null, state: null, biome: null, v: null, p: null, c: null }
}

/**
 * Detects whether an uploaded file buffer is an Azgaar `.map` export or Azgaar Full JSON /
 * `azgaar-import/1` file. Returns `'azgaar-map'`, `'azgaar-json'`, or `null`.
 */
export function detectAzgaarUpload({ filename = '', bytes }) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (buffer.length === 0) return null
  const ext = extname(String(filename ?? '')).toLowerCase()
  if (ext === '.map') return 'azgaar-map'

  if (isGzipBuffer(buffer)) {
    try {
      const text = gunzipSync(buffer, { maxOutputLength: 1024 * 1024 }).toString('utf8')
      const firstLine = text.split(/\r?\n/u, 1)[0] ?? ''
      if (AZGAAR_MAP_HEADER_RE.test(firstLine)) return 'azgaar-map'
      const parsed = tryParseJson(text)
      if (parsed && isAzgaarJsonObject(parsed)) return 'azgaar-json'
    } catch {
      return null
    }
    return null
  }

  if (ext === '.json' || buffer[0] === 0x7b) {
    const head = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('utf8').trimStart()
    if (!head.startsWith('{')) return null
    if (ext === '.json' || head.includes('"azgaar-import/1"') || (head.includes('"pack"') && head.includes('"info"'))) {
      const parsed = tryParseJson(buffer.toString('utf8'))
      if (parsed && isAzgaarJsonObject(parsed)) return 'azgaar-json'
    }
  }

  const firstLine = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').split(/\r?\n/u, 1)[0] ?? ''
  if (AZGAAR_MAP_HEADER_RE.test(firstLine)) return 'azgaar-map'
  return null
}

function isAzgaarJsonObject(data) {
  if (!isPlainObject(data)) return false
  if (data.format === 'azgaar-import/1') return true
  if (isPlainObject(data.info) && isPlainObject(data.pack)) {
    const hasPackData = Array.isArray(data.pack.states) || Array.isArray(data.pack.burgs)
    const hasDims = finiteNumber(data.info.width, 0) > 0 && finiteNumber(data.info.height, 0) > 0
    return hasPackData && hasDims
  }
  return false
}

// ---- Parsers for Azgaar Full JSON / azgaar-import/1 and line-delimited .map ------------

function parseAzgaarJsonModel(parsed, filename) {
  let source = parsed
  let mapping = null
  let wrapperMeta = {}

  if (parsed.format === 'azgaar-import/1') {
    const check = validateStudyArtifact({ format: 'azgaar-import/1', data: parsed })
    if (!check.valid) {
      throw new CatalogError('invalid-azgaar-json', `Invalid azgaar-import/1 descriptor: ${check.errors[0]?.message ?? 'schema mismatch'}`)
    }
    source = parsed.source
    mapping = parsed.mapping
    wrapperMeta = {
      worldId: parsed.worldId,
      surfaceId: parsed.surfaceId,
      title: parsed.title,
      summary: parsed.summary,
      trustTier: parsed.trustTier,
    }
  }

  const info = isPlainObject(source.info) ? source.info : {}
  const settings = isPlainObject(source.settings) ? source.settings : {}
  const options = isPlainObject(settings.options) ? settings.options : {}
  const pack = isPlainObject(source.pack) ? source.pack : null
  if (!pack) {
    throw new CatalogError('invalid-azgaar-json', 'Azgaar JSON file is missing the required pack object.')
  }

  const width = finiteNumber(info.width, 0)
  const height = finiteNumber(info.height, 0)
  if (width <= 0 || height <= 0) {
    throw new CatalogError('invalid-azgaar-json', 'Azgaar JSON info.width and info.height must be positive numbers.')
  }

  const distanceUnit = String(settings.distanceUnit ?? 'km').trim() || 'km'
  const distanceScale = finiteNumber(settings.distanceScale, DEFAULT_UNIT_SCALE_KM)
  const unitScaleKm = mapping?.spatial?.unitScaleKm ?? distanceScaleToKm(distanceScale, distanceUnit)
  const era = String(mapping?.calendar?.eraLabel ?? options.era ?? settings.era ?? info.era ?? 'Common Era').trim() || 'Common Era'
  const eraShort = String(mapping?.calendar?.eraShortLabel ?? options.eraShort ?? settings.eraShort ?? info.eraShort ?? deriveEraShort(era)).trim() || deriveEraShort(era)
  const year = integerOrNull(mapping?.calendar?.currentTick ?? options.year ?? settings.year ?? info.year) ?? 1000
  const populationRate = finiteNumber(settings.populationRate, DEFAULT_POPULATION_RATE)

  const notes = parseNotesMap(source.notes ?? pack.notes)
  const biomes = normalizeBiomes(source.biomesData ?? pack.biomes ?? source.biomes)
  const cells = normalizeCells(pack.cells)
  const verticesP = normalizeVertices(pack.vertices)
  const grid = isPlainObject(source.grid)
    ? {
        points: Array.isArray(source.grid.points) ? source.grid.points : null,
        h: Array.isArray(source.grid.cells?.h) ? source.grid.cells.h : null,
        cellsX: integerOrNull(source.grid.cellsX),
        cellsY: integerOrNull(source.grid.cellsY),
        spacing: finiteNumber(source.grid.spacing, null),
      }
    : null

  return {
    sourceFormat: 'azgaar-json',
    filename: basename(String(filename ?? source.mapFile ?? 'azgaar-map.json')),
    mapName: String(wrapperMeta.title ?? info.mapName ?? titleFromFilename(filename)).trim() || titleFromFilename(filename),
    seed: String(info.seed ?? '0'),
    version: String(info.version ?? '1.0'),
    width,
    height,
    distanceUnit,
    distanceScale,
    unitScaleKm,
    populationRate,
    seaLevel: mapping?.spatial?.heightmapSeaLevel ?? DEFAULT_SEA_LEVEL,
    maxElevationMeters: mapping?.spatial?.maxElevationMeters ?? DEFAULT_MAX_ELEVATION_METERS,
    era,
    eraShort,
    year,
    mapping,
    wrapperMeta,
    notes,
    biomes,
    cells,
    verticesP,
    grid,
    states: Array.isArray(pack.states) ? pack.states : [],
    burgs: Array.isArray(pack.burgs) ? pack.burgs : [],
    rivers: Array.isArray(pack.rivers) ? pack.rivers : [],
    routes: Array.isArray(pack.routes) ? pack.routes : [],
    markers: Array.isArray(pack.markers) ? pack.markers : [],
    provinces: Array.isArray(pack.provinces) ? pack.provinces : [],
    cultures: Array.isArray(pack.cultures) ? pack.cultures : [],
    religions: Array.isArray(pack.religions) ? pack.religions : [],
  }
}

function parseMapLine0(line0) {
  const parts = String(line0 ?? '').split('|')
  if (parts.length < 4) {
    throw new CatalogError('invalid-azgaar-map', 'Azgaar .map header line is malformed (expected pipe-separated version and dimensions).')
  }
  const version = parts[0].trim() || '1.0'
  const seed = parts[3]?.trim() || '0'
  let width = finiteNumber(parts[4], null)
  let height = finiteNumber(parts[5], null)
  if (width === null || height === null) {
    const nums = parts.slice(1).map((tok) => finiteNumber(tok, null)).filter((val) => val !== null && val >= 64 && val <= 100_000)
    if (nums.length >= 2) {
      width = nums[nums.length - 2]
      height = nums[nums.length - 1]
    }
  }
  return { version, seed, width, height }
}

function parseMapLine1Settings(line1) {
  const jsonSettings = tryParseJson(line1)
  if (isPlainObject(jsonSettings)) {
    return {
      distanceUnit: String(jsonSettings.distanceUnit ?? 'km').trim() || 'km',
      distanceScale: finiteNumber(jsonSettings.distanceScale, DEFAULT_UNIT_SCALE_KM),
      populationRate: finiteNumber(jsonSettings.populationRate, DEFAULT_POPULATION_RATE),
      era: typeof jsonSettings.era === 'string' ? jsonSettings.era : null,
      eraShort: typeof jsonSettings.eraShort === 'string' ? jsonSettings.eraShort : null,
      year: integerOrNull(jsonSettings.year),
      mapName: typeof jsonSettings.mapName === 'string' ? jsonSettings.mapName : null,
    }
  }

  const parts = String(line1 ?? '').split('|')
  const distanceUnit = String(parts[0] ?? 'km').trim() || 'km'
  const distanceScale = finiteNumber(parts[1], DEFAULT_UNIT_SCALE_KM)
  const populationRate = finiteNumber(parts[11], DEFAULT_POPULATION_RATE)
  let options = {}
  let optionsIndex = -1
  for (let i = 2; i < parts.length; i += 1) {
    const candidate = tryParseJson(parts[i])
    if (isPlainObject(candidate) && ('year' in candidate || 'era' in candidate || 'eraShort' in candidate || 'pinNotes' in candidate)) {
      options = candidate
      optionsIndex = i
      break
    }
  }
  const mapNameCandidate = optionsIndex >= 0 && parts[optionsIndex + 1]
    ? parts[optionsIndex + 1].trim()
    : (parts[19]?.trim() ?? '')
  return {
    distanceUnit,
    distanceScale,
    populationRate,
    era: typeof options.era === 'string' && options.era.trim() ? options.era.trim() : null,
    eraShort: typeof options.eraShort === 'string' && options.eraShort.trim() ? options.eraShort.trim() : null,
    year: integerOrNull(options.year),
    mapName: mapNameCandidate || null,
  }
}

function parseMapBiomesLine(line) {
  const parsed = tryParseJson(line)
  if (parsed) return normalizeBiomes(parsed)
  const parts = String(line ?? '').split('|')
  if (parts.length >= 3) {
    const colors = parts[0].split(',')
    const names = parts[2].split(',')
    if (names.length > 0 && names[0].trim()) {
      return normalizeBiomes({ name: names, color: colors })
    }
  }
  return normalizeBiomes(null)
}

function classifyJsonLine(parsed) {
  if (isPlainObject(parsed)) {
    if (Array.isArray(parsed.points) && ('spacing' in parsed || 'cellsX' in parsed)) return 'gridGeneral'
    if ('v' in parsed || 'state' in parsed || ('h' in parsed && !('latN' in parsed))) return 'packCells'
    if (Array.isArray(parsed.p) && Array.isArray(parsed.p[0]) && typeof parsed.p[0][0] === 'number') return 'packVertices'
    if ('latN' in parsed && 'lonW' in parsed) return 'mapCoordinates'
    return null
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null

  const first = parsed[0]
  const sample = parsed.find((item, idx) => idx > 0 && isPlainObject(item) && Object.keys(item).length > 0) ?? first
  if (!isPlainObject(sample)) return null

  if ('legend' in sample && typeof sample.id === 'string') return 'notes'
  if (isPlainObject(first) && first.i === 0 && (first.name === 'Neutrals' || 'diplomacy' in sample || 'fullName' in sample || 'pole' in sample)) {
    if (!('state' in sample && 'x' in sample && 'y' in sample)) return 'states'
  }
  if ('x' in sample && 'y' in sample && ('state' in sample || 'population' in sample || 'capital' in sample || (isPlainObject(first) && Object.keys(first).length === 0))) {
    if (!('icon' in sample)) return 'burgs'
  }
  if ('group' in sample && Array.isArray(sample.points)) return 'routes'
  if (('cells' in sample || 'mouth' in sample || 'discharge' in sample || 'basin' in sample) && typeof sample.name === 'string' && !('land' in sample)) {
    return 'rivers'
  }
  if (('icon' in sample || 'dx' in sample || 'px' in sample) && 'x' in sample && 'y' in sample) return 'markers'
  if ('type' in sample && 'x' in sample && 'y' in sample && !('state' in sample)) return 'markers'
  if ('land' in sample && 'border' in sample && 'type' in sample) return 'features'
  if ('base' in sample && 'shield' in sample) return 'cultures'
  if ('deity' in sample || ('form' in sample && 'origins' in sample)) return 'religions'
  if ('burg' in sample && 'state' in sample && 'fullName' in sample) return 'provinces'
  return null
}

function parseAzgaarMapModel(bytes, filename) {
  const text = decodeAzgaarText(bytes)
  const lines = text.split(/\r?\n/u)
  if (lines.length < 4) {
    throw new CatalogError('invalid-azgaar-map', 'Azgaar .map file appears truncated or empty.')
  }

  const header = parseMapLine0(lines[0])
  const settings = parseMapLine1Settings(lines[1])
  const biomes = parseMapBiomesLine(lines[3] ?? '')

  let svgWidth = null
  let svgHeight = null
  let gridGeneral = null
  let gridHeights = null
  let explicitCells = null
  let explicitVertices = null
  let notes = new Map()
  let states = []
  let burgs = []
  let burgsLineIndex = -1
  let rivers = []
  let routes = []
  let markers = []
  let provinces = []
  let cultures = []
  let religions = []
  const trailingCsvRows = []

  // Line 4 is conventionally notes JSON.
  const line4Notes = tryParseJson(lines[4] ?? '')
  if (Array.isArray(line4Notes)) notes = parseNotesMap(line4Notes)

  for (let i = 2; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line) continue
    if (line.startsWith('<svg')) {
      const wMatch = line.match(/\bwidth=["'](\d+(?:\.\d+)?)["']/iu)
      const hMatch = line.match(/\bheight=["'](\d+(?:\.\d+)?)["']/iu)
      if (wMatch) svgWidth = Number(wMatch[1])
      if (hMatch) svgHeight = Number(hMatch[1])
      continue
    }
    const parsed = tryParseJson(line)
    if (parsed !== null) {
      const kind = classifyJsonLine(parsed)
      if (kind === 'gridGeneral' && !gridGeneral) gridGeneral = parsed
      else if (kind === 'packCells' && !explicitCells) explicitCells = parsed
      else if (kind === 'packVertices' && !explicitVertices) explicitVertices = parsed
      else if (kind === 'notes' && notes.size === 0) notes = parseNotesMap(parsed)
      else if (kind === 'states' && states.length === 0) states = parsed
      else if (kind === 'burgs' && burgs.length === 0) { burgs = parsed; burgsLineIndex = i }
      else if (kind === 'rivers' && rivers.length === 0) rivers = parsed
      else if (kind === 'routes' && routes.length === 0) routes = parsed
      else if (kind === 'markers' && markers.length === 0) markers = parsed
      else if (kind === 'provinces' && provinces.length === 0) provinces = parsed
      else if (kind === 'cultures' && cultures.length === 0) cultures = parsed
      else if (kind === 'religions' && religions.length === 0) religions = parsed
      continue
    }
    if (i === 7 && isCsvNumericRow(line)) {
      gridHeights = parseCsvNumbers(line)
    } else if (i > 29 && isCsvNumericRow(line)) {
      trailingCsvRows.push({ index: i, values: parseCsvNumbers(line) })
    }
  }

  // Extract standard 13 pack.cells.* CSV rows immediately after the burgs line:
  // +1 biome, +2 burg, +3 conf, +4 culture, +5 fl, +6 pop, +7 r, +8 road, +9 s, +10 state, +11 religion, +12 province, +13 crossroad
  let packCellsBiome = null
  let packCellsState = null
  let packCellsHeight = null
  if (burgsLineIndex >= 0) {
    const readOffsetCsv = (offset) => {
      const candidate = lines[burgsLineIndex + offset]
      return isCsvNumericRow(candidate) ? parseCsvNumbers(candidate) : null
    }
    packCellsBiome = readOffsetCsv(1)
    packCellsState = readOffsetCsv(10)
    // Optional pack.cells.h row if appended after crossroad/routes in compact or v1.100+ maps.
    if (trailingCsvRows.length > 0 && packCellsState) {
      const matchingHeight = trailingCsvRows.find((row) => row.values.length === packCellsState.length)
      if (matchingHeight) packCellsHeight = matchingHeight.values
    }
  }

  // Also grab grid.cells.h right after gridGeneral if line indices shifted from standard line 7.
  if (!gridHeights && gridGeneral) {
    const gridIdx = lines.findIndex((line, idx) => idx >= 2 && tryParseJson(line)?.points && tryParseJson(line)?.spacing !== undefined)
    if (gridIdx >= 0 && isCsvNumericRow(lines[gridIdx + 1])) {
      gridHeights = parseCsvNumbers(lines[gridIdx + 1])
    }
  }

  const width = header.width ?? svgWidth ?? 1600
  const height = header.height ?? svgHeight ?? 900
  if (width <= 0 || height <= 0) {
    throw new CatalogError('invalid-azgaar-map', 'Could not determine positive map width and height from Azgaar .map file.')
  }
  if (states.length === 0 && burgs.length === 0 && !explicitCells && !gridGeneral) {
    throw new CatalogError('invalid-azgaar-map', 'Azgaar .map file does not contain recognizable states, burgs, or cell data.')
  }

  const mergedCells = normalizeCells(explicitCells ?? {
    ...(packCellsHeight ? { h: packCellsHeight } : (gridHeights && (!packCellsState || gridHeights.length === packCellsState.length) ? { h: gridHeights } : {})),
    ...(packCellsState ? { state: packCellsState } : {}),
    ...(packCellsBiome ? { biome: packCellsBiome } : {}),
  })

  const era = settings.era ?? 'Common Era'
  const eraShort = settings.eraShort ?? deriveEraShort(era)
  const year = settings.year ?? 1000
  const mapName = settings.mapName ?? titleFromFilename(filename)

  return {
    sourceFormat: 'azgaar-map',
    filename: basename(String(filename ?? 'world.map')),
    mapName,
    seed: header.seed,
    version: header.version,
    width,
    height,
    distanceUnit: settings.distanceUnit,
    distanceScale: settings.distanceScale,
    unitScaleKm: distanceScaleToKm(settings.distanceScale, settings.distanceUnit),
    populationRate: settings.populationRate,
    seaLevel: DEFAULT_SEA_LEVEL,
    maxElevationMeters: DEFAULT_MAX_ELEVATION_METERS,
    era,
    eraShort,
    year,
    mapping: null,
    wrapperMeta: {},
    notes,
    biomes,
    cells: mergedCells,
    verticesP: normalizeVertices(explicitVertices),
    grid: gridGeneral
      ? {
          points: Array.isArray(gridGeneral.points) ? gridGeneral.points : null,
          h: gridHeights,
          cellsX: integerOrNull(gridGeneral.cellsX),
          cellsY: integerOrNull(gridGeneral.cellsY),
          spacing: finiteNumber(gridGeneral.spacing, null),
        }
      : (gridHeights ? { points: null, h: gridHeights, cellsX: null, cellsY: null, spacing: null } : null),
    states,
    burgs,
    rivers,
    routes,
    markers,
    provinces,
    cultures,
    religions,
  }
}

function parseAzgaarInput({ filename, bytes }) {
  const detected = detectAzgaarUpload({ filename, bytes })
  if (!detected) {
    throw new CatalogError('unsupported-format', `"${filename}" is not a recognized Azgaar .map or Full JSON export.`)
  }
  if (detected === 'azgaar-json') {
    const text = decodeAzgaarText(bytes)
    const parsed = tryParseJson(text)
    if (!parsed) {
      throw new CatalogError('invalid-azgaar-json', 'Azgaar JSON file could not be parsed.')
    }
    return parseAzgaarJsonModel(parsed, filename)
  }
  return parseAzgaarMapModel(bytes, filename)
}

// ---- Exact Half-Edge Polygon Union (Zero Dependencies) ---------------------------------

function ringSignedArea(ring) {
  let area2 = 0
  for (let i = 0; i < ring.length - 1; i += 1) {
    area2 += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  }
  return area2 * 0.5
}

function pointInRing(point, ring) {
  const [px, py] = point
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const crosses = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi
    if (crosses) inside = !inside
  }
  return inside
}

function simplifyCollinearRing(ring) {
  if (ring.length <= 4) return ring
  const open = ring.slice(0, -1)
  const kept = []
  const n = open.length
  for (let i = 0; i < n; i += 1) {
    const prev = open[(i - 1 + n) % n]
    const curr = open[i]
    const next = open[(i + 1) % n]
    const cross = (curr[0] - prev[0]) * (next[1] - curr[1]) - (curr[1] - prev[1]) * (next[0] - curr[0])
    if (Math.abs(cross) > 1e-4) {
      kept.push(curr)
    }
  }
  if (kept.length < 3) return ring
  kept.push(kept[0])
  return kept
}

function coordKey(pt) {
  return `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`
}

/**
 * Snaps nearly-coincident vertices (e.g. Voronoi circumcenters computed from adjacent cells
 * within 1e-6) to a single canonical coordinate so shared half-edges cancel bit-for-bit.
 */
function createVertexSnapper(tolerance = 0.05) {
  const cellSize = tolerance * 2
  const buckets = new Map()
  const tolSq = tolerance * tolerance

  return function snapPoint(pt) {
    const gx = Math.floor(pt[0] / cellSize)
    const gy = Math.floor(pt[1] / cellSize)
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const list = buckets.get(`${gx + dx},${gy + dy}`)
        if (!list) continue
        for (const existing of list) {
          const ex = existing[0] - pt[0]
          const ey = existing[1] - pt[1]
          if (ex * ex + ey * ey <= tolSq) return existing
        }
      }
    }
    const canonical = [roundCoord(pt[0]), roundCoord(pt[1])]
    const key = `${gx},${gy}`
    const list = buckets.get(key)
    if (list) list.push(canonical)
    else buckets.set(key, [canonical])
    return canonical
  }
}

function chooseNextOutgoing(prevPt, currPt, candidates, pointsByKey) {
  if (candidates.length === 1) return 0
  const inAngle = Math.atan2(prevPt[1] - currPt[1], prevPt[0] - currPt[0])
  let bestIdx = 0
  let bestDelta = Number.POSITIVE_INFINITY
  for (let i = 0; i < candidates.length; i += 1) {
    const nextPt = pointsByKey.get(candidates[i])
    const outAngle = Math.atan2(nextPt[1] - currPt[1], nextPt[0] - currPt[0])
    let delta = outAngle - inAngle
    while (delta <= 0) delta += Math.PI * 2
    if (delta < bestDelta) {
      bestDelta = delta
      bestIdx = i
    }
  }
  return bestIdx
}

/**
 * Merges a collection of open polygon coordinate loops via directed half-edge cancellation.
 * Adjacent interior shared edges cancel cleanly, producing watertight Polygon / MultiPolygon
 * outer rings and interior hole rings with zero seams.
 */
function mergePolygonsByHalfEdges(cellPolygons) {
  if (!cellPolygons || cellPolygons.length === 0) return null

  const snapPoint = createVertexSnapper(0.05)
  const pointsByKey = new Map()
  const edgeCounts = new Map()

  for (const rawPoly of cellPolygons) {
    if (!Array.isArray(rawPoly) || rawPoly.length < 3) continue
    const snapped = rawPoly.map((pt) => snapPoint(pt))
    const closed = snapped[0][0] === snapped[snapped.length - 1][0] && snapped[0][1] === snapped[snapped.length - 1][1]
      ? snapped
      : [...snapped, snapped[0]]
    const area = ringSignedArea(closed)
    if (Math.abs(area) < 1e-6) continue
    const loop = area < 0 ? [...closed].reverse() : closed

    for (let i = 0; i < loop.length - 1; i += 1) {
      const a = loop[i]
      const b = loop[i + 1]
      const ak = coordKey(a)
      const bk = coordKey(b)
      if (ak === bk) continue
      pointsByKey.set(ak, a)
      pointsByKey.set(bk, b)
      const revEdge = `${bk}|${ak}`
      const revCount = edgeCounts.get(revEdge) ?? 0
      if (revCount > 0) {
        if (revCount === 1) edgeCounts.delete(revEdge)
        else edgeCounts.set(revEdge, revCount - 1)
      } else {
        const fwdEdge = `${ak}|${bk}`
        edgeCounts.set(fwdEdge, (edgeCounts.get(fwdEdge) ?? 0) + 1)
      }
    }
  }

  if (edgeCounts.size === 0) return null

  const outgoing = new Map()
  for (const [edgeKey, count] of edgeCounts.entries()) {
    const [fromKey, toKey] = edgeKey.split('|')
    let list = outgoing.get(fromKey)
    if (!list) {
      list = []
      outgoing.set(fromKey, list)
    }
    for (let c = 0; c < count; c += 1) list.push(toKey)
  }

  const rings = []
  for (const [startKey, startTargets] of outgoing.entries()) {
    while (startTargets.length > 0) {
      const ringKeys = [startKey]
      let currKey = startTargets.shift()
      let prevKey = startKey
      let guard = 0
      const maxSteps = edgeCounts.size + 4

      while (currKey && currKey !== startKey && guard < maxSteps) {
        ringKeys.push(currKey)
        const nextList = outgoing.get(currKey)
        if (!nextList || nextList.length === 0) break
        const nextIdx = chooseNextOutgoing(
          pointsByKey.get(prevKey),
          pointsByKey.get(currKey),
          nextList,
          pointsByKey,
        )
        const [picked] = nextList.splice(nextIdx, 1)
        prevKey = currKey
        currKey = picked
        guard += 1
      }

      if (currKey === startKey && ringKeys.length >= 3) {
        const coords = ringKeys.map((key) => pointsByKey.get(key))
        coords.push(coords[0])
        const simplified = simplifyCollinearRing(coords)
        if (simplified.length >= 4 && Math.abs(ringSignedArea(simplified)) > 1e-4) {
          rings.push(simplified)
        }
      }
    }
  }

  if (rings.length === 0) return null

  const outers = []
  const holes = []
  for (const ring of rings) {
    const area = ringSignedArea(ring)
    if (area > 0) outers.push({ ring, area, holes: [] })
    else holes.push({ ring, area: Math.abs(area) })
  }

  if (outers.length === 0) return null
  outers.sort((left, right) => right.area - left.area)

  for (const hole of holes) {
    const samplePt = hole.ring[0]
    let host = null
    for (const outer of outers) {
      if (pointInRing(samplePt, outer.ring)) {
        if (!host || outer.area < host.area) host = outer
      }
    }
    if (host) host.holes.push(hole.ring)
  }

  if (outers.length === 1) {
    return {
      type: 'Polygon',
      coordinates: [outers[0].ring, ...outers[0].holes],
    }
  }
  return {
    type: 'MultiPolygon',
    coordinates: outers.map((outer) => [outer.ring, ...outer.holes]),
  }
}

// ---- Cell Geometry Reconstruction (Tier 1 Mesh -> Tier 2 Point-Cloud -> Tier 3 Compact) -

function polygonCentroid(loop) {
  let sx = 0
  let sy = 0
  for (const pt of loop) {
    sx += pt[0]
    sy += pt[1]
  }
  return [roundCoord(sx / loop.length), roundCoord(sy / loop.length)]
}

function clipPolygonByBisector(poly, px, py, qx, qy) {
  const nx = qx - px
  const ny = qy - py
  if (nx * nx + ny * ny < 1e-9) return poly
  const midX = (px + qx) * 0.5
  const midY = (py + qy) * 0.5
  const out = []
  const n = poly.length
  for (let i = 0; i < n; i += 1) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    const da = (a[0] - midX) * nx + (a[1] - midY) * ny
    const db = (b[0] - midX) * nx + (b[1] - midY) * ny
    const aInside = da <= 1e-9
    const bInside = db <= 1e-9
    if (aInside) out.push(a)
    if (aInside !== bInside) {
      const denom = da - db
      if (Math.abs(denom) > 1e-12) {
        const t = da / denom
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
      }
    }
  }
  return out
}

function buildVoronoiCellPolygons(sourcePoints, width, height) {
  const count = sourcePoints.length
  const bucketCountX = Math.max(4, Math.min(40, Math.round(Math.sqrt(count * (width / height)))))
  const bucketCountY = Math.max(4, Math.min(40, Math.round(bucketCountX * (height / width))))
  const buckets = Array.from({ length: bucketCountX * bucketCountY }, () => [])

  for (let i = 0; i < count; i += 1) {
    const pt = sourcePoints[i]
    if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue
    const bx = clamp(Math.floor((pt[0] / width) * bucketCountX), 0, bucketCountX - 1)
    const by = clamp(Math.floor((pt[1] / height) * bucketCountY), 0, bucketCountY - 1)
    buckets[by * bucketCountX + bx].push(i)
  }

  const maxBucketRadius = Math.max(bucketCountX, bucketCountY)
  const polygons = new Array(count)

  for (let i = 0; i < count; i += 1) {
    const pt = sourcePoints[i]
    if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue
    const [px, py] = pt
    const bx0 = clamp(Math.floor((px / width) * bucketCountX), 0, bucketCountX - 1)
    const by0 = clamp(Math.floor((py / height) * bucketCountY), 0, bucketCountY - 1)

    let poly = [[0, 0], [width, 0], [width, height], [0, height]]
    let maxVertDistSq = Math.max(
      px * px + py * py,
      (width - px) ** 2 + py * py,
      (width - px) ** 2 + (height - py) ** 2,
      px * px + (height - py) ** 2,
    )

    const cellW = width / bucketCountX
    const cellH = height / bucketCountY
    const minCellSpan = Math.min(cellW, cellH)

    for (let radius = 0; radius <= maxBucketRadius; radius += 1) {
      if (radius >= 2) {
        const minRingDist = (radius - 1) * minCellSpan
        if (minRingDist * minRingDist > 4 * maxVertDistSq) break
      }

      const ringNeighbors = []
      const minX = Math.max(0, bx0 - radius)
      const maxX = Math.min(bucketCountX - 1, bx0 + radius)
      const minY = Math.max(0, by0 - radius)
      const maxY = Math.min(bucketCountY - 1, by0 + radius)
      for (let by = minY; by <= maxY; by += 1) {
        for (let bx = minX; bx <= maxX; bx += 1) {
          if (radius > 0 && bx > minX && bx < maxX && by > minY && by < maxY) continue
          for (const j of buckets[by * bucketCountX + bx]) {
            if (j === i) continue
            const q = sourcePoints[j]
            const dx = q[0] - px
            const dy = q[1] - py
            ringNeighbors.push({ j, d2: dx * dx + dy * dy })
          }
        }
      }
      ringNeighbors.sort((left, right) => left.d2 - right.d2)

      for (const nb of ringNeighbors) {
        if (nb.d2 > 4 * maxVertDistSq) break
        const q = sourcePoints[nb.j]
        poly = clipPolygonByBisector(poly, px, py, q[0], q[1])
        if (poly.length < 3) break
        let nextMax = 0
        for (const v of poly) {
          const vx = v[0] - px
          const vy = v[1] - py
          const vd2 = vx * vx + vy * vy
          if (vd2 > nextMax) nextMax = vd2
        }
        maxVertDistSq = nextMax
      }
      if (poly.length < 3) break
    }

    if (poly.length >= 3) {
      polygons[i] = poly.map((v) => flipPoint(v[0], v[1], width, height))
    }
  }
  return polygons
}

function buildJitteredHexPoints(width, height, cols = 30) {
  const rows = Math.max(16, Math.round(cols * (height / width)))
  const dx = width / cols
  const dy = height / rows
  const points = []
  for (let gy = 0; gy < rows; gy += 1) {
    const rowShift = gy % 2 === 1 ? dx * 0.5 : 0
    for (let gx = 0; gx < cols; gx += 1) {
      const seed = ((gx * 73856093) ^ (gy * 19349663)) >>> 0
      const jx = (((seed & 0xff) / 255) - 0.5) * dx * 0.34
      const jy = ((((seed >>> 8) & 0xff) / 255) - 0.5) * dy * 0.34
      const x = clamp((gx + 0.5) * dx + rowShift + jx, dx * 0.15, width - dx * 0.15)
      const y = clamp((gy + 0.5) * dy + jy, dy * 0.15, height - dy * 0.15)
      points.push([roundCoord(x), roundCoord(y)])
    }
  }
  return points
}

function collectStateAnchors(azgaar) {
  const anchors = []
  const activeStateIds = new Set()
  for (const state of azgaar.states) {
    if (!isPlainObject(state) || !Number.isInteger(state.i) || state.i <= 0 || state.removed) continue
    activeStateIds.add(state.i)
    if (Array.isArray(state.pole) && state.pole.length >= 2 && Number.isFinite(state.pole[0]) && Number.isFinite(state.pole[1])) {
      anchors.push({ stateId: state.i, x: state.pole[0], y: state.pole[1] })
    }
  }
  for (const burg of azgaar.burgs) {
    if (!isPlainObject(burg) || !Number.isInteger(burg.i) || burg.i <= 0 || burg.removed) continue
    if (!activeStateIds.has(burg.state)) continue
    if (typeof burg.x === 'number' && typeof burg.y === 'number' && Number.isFinite(burg.x) && Number.isFinite(burg.y)) {
      anchors.push({ stateId: burg.state, x: burg.x, y: burg.y })
    }
  }
  return anchors
}

function nearestStateId(x, y, anchors) {
  let bestState = 0
  let bestDistSq = Number.POSITIVE_INFINITY
  for (const anchor of anchors) {
    const dx = anchor.x - x
    const dy = anchor.y - y
    const d2 = dx * dx + dy * dy
    if (d2 < bestDistSq) {
      bestDistSq = d2
      bestState = anchor.stateId
    }
  }
  return bestState
}

function buildCellGeometryModel(azgaar) {
  const { width, height, seaLevel, cells, verticesP, grid } = azgaar

  // Tier 1: Exact Azgaar Voronoi mesh (`pack.cells.v` + `pack.vertices.p`).
  if (cells.v && verticesP && verticesP.length > 0) {
    const polygons = new Array(cells.count)
    const centers = new Array(cells.count)
    for (let i = 0; i < cells.count; i += 1) {
      const vIds = cells.v[i]
      if (!Array.isArray(vIds) || vIds.length < 3) continue
      const loop = []
      for (const vid of vIds) {
        const pt = verticesP[vid]
        if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue
        loop.push(flipPoint(pt[0], pt[1], width, height))
      }
      if (loop.length >= 3) {
        polygons[i] = loop
        if (cells.p?.[i]) {
          centers[i] = flipPoint(cells.p[i][0], cells.p[i][1], width, height)
        } else {
          centers[i] = polygonCentroid(loop)
        }
      }
    }
    return {
      tier: 'exact-mesh',
      polygons,
      centers,
      heights: cells.h,
      states: cells.state,
      biomes: cells.biome,
      neighbors: cells.c,
    }
  }

  // Tier 2: Exact clipped Voronoi diagram from point cloud (`pack.cells.p` or `grid.points`).
  const sourcePoints = cells.p?.length ? cells.p : (grid?.points?.length ? grid.points : null)
  if (sourcePoints && sourcePoints.length >= 4) {
    const pointHeights = (cells.h && cells.h.length === sourcePoints.length)
      ? cells.h
      : (grid?.h && grid.h.length === sourcePoints.length ? grid.h : null)

    // Align pack.cells.state & pack.cells.biome onto sourcePoints (handles both 1:1 and land-packed arrays).
    let pointStates = null
    let pointBiomes = null
    const anchors = collectStateAnchors(azgaar)

    if (cells.state && cells.state.length === sourcePoints.length) {
      pointStates = cells.state
    } else if (cells.state && pointHeights) {
      const landIndices = []
      for (let i = 0; i < pointHeights.length; i += 1) {
        if (pointHeights[i] >= seaLevel) landIndices.push(i)
      }
      if (landIndices.length === cells.state.length) {
        pointStates = new Array(sourcePoints.length).fill(0)
        for (let k = 0; k < landIndices.length; k += 1) {
          pointStates[landIndices[k]] = cells.state[k]
        }
      }
    }
    if (cells.biome && cells.biome.length === sourcePoints.length) {
      pointBiomes = cells.biome
    } else if (cells.biome && pointHeights) {
      const landIndices = []
      for (let i = 0; i < pointHeights.length; i += 1) {
        if (pointHeights[i] >= seaLevel) landIndices.push(i)
      }
      if (landIndices.length === cells.biome.length) {
        pointBiomes = new Array(sourcePoints.length).fill(0)
        for (let k = 0; k < landIndices.length; k += 1) {
          pointBiomes[landIndices[k]] = cells.biome[k]
        }
      }
    }

    const polygons = buildVoronoiCellPolygons(sourcePoints, width, height)
    const heights = new Array(sourcePoints.length)
    const states = new Array(sourcePoints.length)
    const biomes = pointBiomes ? new Array(sourcePoints.length) : null
    for (let i = 0; i < sourcePoints.length; i += 1) {
      const pt = sourcePoints[i]
      const hVal = pointHeights ? (pointHeights[i] ?? 0) : seaLevel
      let sVal = pointStates ? (pointStates[i] ?? 0) : 0
      if (hVal >= seaLevel && sVal === 0 && !pointStates && anchors.length > 0 && Array.isArray(pt)) {
        sVal = nearestStateId(pt[0], pt[1], anchors)
      }
      heights[i] = hVal
      states[i] = hVal >= seaLevel ? sVal : 0
      if (biomes) biomes[i] = hVal >= seaLevel ? (pointBiomes[i] ?? 0) : 0
    }

    const flippedCenters = sourcePoints.map((pt) => (
      Array.isArray(pt) && pt.length >= 2 ? flipPoint(pt[0], pt[1], width, height) : null
    ))
    return {
      tier: 'point-voronoi',
      polygons,
      centers: flippedCenters,
      heights,
      states,
      biomes,
      neighbors: null,
      pointHeights,
    }
  }

  // Tier 3: Compact export fallback (jittered hex Voronoi around state poles & burgs).
  const anchors = collectStateAnchors(azgaar)
  const landSites = [...anchors]
  for (const marker of azgaar.markers) {
    if (typeof marker?.x === 'number' && typeof marker?.y === 'number') {
      landSites.push({ stateId: 0, x: marker.x, y: marker.y })
    }
  }
  const hexPoints = buildJitteredHexPoints(width, height, 30)
  const polygons = buildVoronoiCellPolygons(hexPoints, width, height)
  const margin = Math.min(width, height) * 0.08
  const landRadius = Math.min(width, height) * 0.32
  const heights = new Array(hexPoints.length)
  const states = new Array(hexPoints.length)

  for (let i = 0; i < hexPoints.length; i += 1) {
    const [xAzgaar, yAzgaar] = hexPoints[i]
    let isLand = false
    if (landSites.length > 0) {
      for (const site of landSites) {
        const dx = site.x - xAzgaar
        const dy = site.y - yAzgaar
        const angle = Math.atan2(dy, dx)
        const wobble = 1 + 0.14 * Math.sin(angle * 3) + 0.08 * Math.cos(angle * 5)
        if (Math.hypot(dx, dy) <= landRadius * wobble) {
          isLand = true
          break
        }
      }
    } else {
      isLand = xAzgaar > margin && xAzgaar < width - margin && yAzgaar > margin && yAzgaar < height - margin
    }
    if (xAzgaar < margin * 0.5 || xAzgaar > width - margin * 0.5 || yAzgaar < margin * 0.5 || yAzgaar > height - margin * 0.5) {
      isLand = false
    }
    heights[i] = isLand ? seaLevel + 18 : seaLevel - 8
    states[i] = isLand && anchors.length > 0 ? nearestStateId(xAzgaar, yAzgaar, anchors) : 0
  }
  return {
    tier: 'compact-fallback',
    polygons,
    centers: [],
    heights,
    states,
    biomes: null,
    neighbors: null,
  }
}

// ---- Semantic Layer Builders -----------------------------------------------------------

function buildLandCollection(cellModel, { worldId, title, seaLevel }) {
  const landPolys = []
  for (let i = 0; i < cellModel.polygons.length; i += 1) {
    const poly = cellModel.polygons[i]
    if (!poly) continue
    const h = cellModel.heights ? (cellModel.heights[i] ?? seaLevel) : seaLevel
    if (h >= seaLevel) landPolys.push(poly)
  }
  const geometry = mergePolygonsByHalfEdges(landPolys)
  if (!geometry) return { type: 'FeatureCollection', features: [] }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: `world:${worldId}:land:continent`,
        geometry,
        properties: {
          id: `world:${worldId}:land:continent`,
          name: `${title} Landmass`,
          kind: 'land',
        },
      },
    ],
  }
}

function summarizeDiplomacy(state, statesById) {
  if (!Array.isArray(state.diplomacy)) return { relations: {}, text: '' }
  const grouped = new Map()
  for (let otherId = 1; otherId < state.diplomacy.length; otherId += 1) {
    if (otherId === state.i) continue
    const rel = state.diplomacy[otherId]
    if (typeof rel !== 'string' || !DIPLOMACY_RELATIONS.has(rel)) continue
    const other = statesById.get(otherId)
    if (!other || other.removed) continue
    const list = grouped.get(rel) ?? []
    list.push(other.fullName || other.name)
    grouped.set(rel, list)
  }
  const relations = Object.fromEntries([...grouped.entries()].map(([k, v]) => [k.toLowerCase(), v]))
  const clauses = []
  for (const [rel, names] of grouped.entries()) {
    clauses.push(`${rel}: ${names.slice(0, 3).join(', ')}`)
  }
  return { relations, text: clauses.join(' · ') }
}

function buildPolitiesCollection(cellModel, azgaar, { worldId, calendar }) {
  const ns = `world:${worldId}`
  const statesById = new Map()
  for (const state of azgaar.states) {
    if (isPlainObject(state) && Number.isInteger(state.i) && state.i > 0 && !state.removed) {
      statesById.set(state.i, state)
    }
  }
  const burgsById = new Map()
  for (const burg of azgaar.burgs) {
    if (isPlainObject(burg) && Number.isInteger(burg.i) && burg.i > 0 && !burg.removed && burg.name) {
      burgsById.set(burg.i, burg)
    }
  }

  // Group cell polygons by state id.
  const polysByState = new Map()
  if (cellModel.states) {
    for (let i = 0; i < cellModel.polygons.length; i += 1) {
      const poly = cellModel.polygons[i]
      if (!poly) continue
      const h = cellModel.heights ? (cellModel.heights[i] ?? azgaar.seaLevel) : azgaar.seaLevel
      if (h < azgaar.seaLevel) continue
      const stateId = cellModel.states[i] ?? 0
      if (!stateId || !statesById.has(stateId)) continue
      let list = polysByState.get(stateId)
      if (!list) {
        list = []
        polysByState.set(stateId, list)
      }
      list.push(poly)
    }
  }

  const usedSlugs = new Set()
  const features = []
  const activeStates = new Map()

  for (const [stateId, state] of statesById.entries()) {
    const polys = polysByState.get(stateId) ?? []
    const geometry = mergePolygonsByHalfEdges(polys)
    if (!geometry) continue

    const fullName = String(state.fullName || state.name).trim()
    const slug = uniqueSlug(state.name || fullName, usedSlugs, `realm-${stateId}`)
    const realmId = `${ns}:realm:${slug}`
    const color = normalizeHexColor(state.color, stateId)
    const capitalBurg = state.capital ? burgsById.get(state.capital) ?? null : null
    const diplomacy = summarizeDiplomacy(state, statesById)
    const note = azgaar.notes.get(`state${stateId}`)

    const descParts = []
    if (state.formName || state.form) descParts.push(String(state.formName || state.form))
    if (capitalBurg?.name) descParts.push(`Capital: ${capitalBurg.name}`)
    if (diplomacy.text) descParts.push(diplomacy.text)
    if (note?.legend) descParts.push(note.legend)

    const props = {
      id: realmId,
      realmId,
      name: fullName,
      shortName: String(state.name || fullName).trim(),
      kind: 'territory',
      color,
      colorHex: color,
      startTick: calendar.minTick,
      endTick: calendar.maxTick,
      ...(capitalBurg?.name ? { capital: capitalBurg.name } : {}),
      ...(state.form ? { form: String(state.form) } : {}),
      ...(state.formName ? { formName: String(state.formName) } : {}),
      ...(Object.keys(diplomacy.relations).length > 0 ? { diplomacy: diplomacy.relations } : {}),
      ...(isPlainObject(state.coa) ? { coa: { shield: state.coa.shield ?? null, t1: state.coa.t1 ?? null } } : {}),
      ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
    }

    features.push({ type: 'Feature', id: realmId, geometry, properties: props })
    activeStates.set(stateId, {
      state,
      slug,
      realmId,
      fullName,
      shortName: props.shortName,
      color,
      capitalName: capitalBurg?.name ?? null,
    })
  }

  return {
    collection: { type: 'FeatureCollection', features },
    activeStates,
  }
}

function buildSettlementsCollection(azgaar, { worldId, calendar, activeStates }) {
  const ns = `world:${worldId}`
  const usedSlugs = new Set()
  const features = []
  let capitals = 0
  let ports = 0
  const burgCountByState = new Map()

  for (const burg of azgaar.burgs) {
    if (!isPlainObject(burg) || !Number.isInteger(burg.i) || burg.i <= 0 || burg.removed) continue
    const name = typeof burg.name === 'string' ? burg.name.trim() : ''
    if (!name) continue
    const x = finiteNumber(burg.x, null)
    const y = finiteNumber(burg.y, null)
    if (x === null || y === null) continue

    const slug = uniqueSlug(name, usedSlugs, `burg-${burg.i}`)
    const id = `${ns}:place:${slug}`
    const isCapital = Boolean(burg.capital)
    const isPort = Boolean(burg.port)
    if (isCapital) capitals += 1
    if (isPort) ports += 1

    const stateMeta = activeStates.get(burg.state) ?? null
    if (stateMeta) {
      burgCountByState.set(burg.state, (burgCountByState.get(burg.state) ?? 0) + 1)
    }

    const rawPop = finiteNumber(burg.population, null)
    const population = rawPop !== null && rawPop > 0
      ? Math.round(rawPop < 1000 ? rawPop * azgaar.populationRate : rawPop)
      : undefined
    const note = azgaar.notes.get(`burg${burg.i}`)

    const descParts = []
    if (isCapital && stateMeta) descParts.push(`Capital of ${stateMeta.fullName}`)
    else if (stateMeta) descParts.push(`City in ${stateMeta.fullName}`)
    if (isPort) descParts.push('Port')
    if (burg.citadel) descParts.push('Citadel')
    if (burg.walls) descParts.push('Walled')
    if (population) descParts.push(`Pop. ${population.toLocaleString('en-US')}`)
    if (note?.legend) descParts.push(note.legend)

    features.push({
      type: 'Feature',
      id,
      geometry: {
        type: 'Point',
        coordinates: flipPoint(x, y, azgaar.width, azgaar.height),
      },
      properties: {
        id,
        name,
        kind: 'settlement',
        capital: isCapital,
        isCapital,
        port: isPort,
        ...(isCapital && stateMeta ? { capitalOf: stateMeta.fullName } : {}),
        ...(population !== undefined ? { population } : {}),
        ...(stateMeta ? { realmId: stateMeta.realmId } : {}),
        ...(burg.citadel ? { citadel: true } : {}),
        ...(burg.walls ? { walls: true } : {}),
        startTick: calendar.minTick,
        endTick: calendar.maxTick,
        ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
      },
    })
  }

  return {
    collection: { type: 'FeatureCollection', features },
    capitals,
    ports,
    burgCountByState,
  }
}

function buildSitesCollection(cellModel, azgaar, { worldId }) {
  const ns = `world:${worldId}`
  const usedSlugs = new Set()
  const features = []
  const placedPoints = []
  let markerCount = 0
  let peakCount = 0

  for (const marker of azgaar.markers) {
    if (!isPlainObject(marker)) continue
    const x = finiteNumber(marker.x, null)
    const y = finiteNumber(marker.y, null)
    if (x === null || y === null) continue
    const note = marker.i !== undefined ? azgaar.notes.get(`marker${marker.i}`) : null
    const rawType = typeof marker.type === 'string' && marker.type.trim() ? marker.type.trim() : 'landmark'
    const fallbackName = `${rawType.charAt(0).toUpperCase()}${rawType.slice(1)} ${marker.i ?? markerCount + 1}`
    const name = String(marker.name || note?.name || fallbackName).trim()
    const legend = String(marker.legend || marker.note || note?.legend || '').trim()
    const slug = uniqueSlug(name, usedSlugs, `site-${markerCount + 1}`)
    const id = `${ns}:site:${slug}`
    const coords = flipPoint(x, y, azgaar.width, azgaar.height)
    placedPoints.push(coords)
    markerCount += 1

    features.push({
      type: 'Feature',
      id,
      geometry: { type: 'Point', coordinates: coords },
      properties: {
        id,
        name,
        kind: rawType,
        ...(legend ? { description: legend } : {}),
      },
    })
  }

  // Extract notable highland peaks when per-cell elevation & centers exist.
  const peakHeights = cellModel.pointHeights ?? cellModel.heights
  if (peakHeights && cellModel.centers.length > 0) {
    const candidates = []
    for (let i = 0; i < Math.min(peakHeights.length, cellModel.centers.length); i += 1) {
      const h = peakHeights[i]
      const center = cellModel.centers[i]
      if (!center || typeof h !== 'number' || h < 70) continue
      if (cellModel.neighbors?.[i]) {
        const isLocalMax = cellModel.neighbors[i].every((nb) => (peakHeights[nb] ?? 0) <= h)
        if (!isLocalMax) continue
      }
      candidates.push({ i, h, center })
    }
    candidates.sort((left, right) => right.h - left.h || left.i - right.i)
    const minSpacing = Math.min(azgaar.width, azgaar.height) * 0.1
    const maxPeaks = 6
    for (const candidate of candidates) {
      if (peakCount >= maxPeaks) break
      const tooClose = placedPoints.some((pt) => Math.hypot(pt[0] - candidate.center[0], pt[1] - candidate.center[1]) < minSpacing)
      if (tooClose) continue
      const elevMeters = Math.round(((candidate.h - azgaar.seaLevel) / Math.max(1, 100 - azgaar.seaLevel)) * azgaar.maxElevationMeters)
      const cardinalNS = candidate.center[1] >= azgaar.height * 0.5 ? 'Northern' : 'Southern'
      const cardinalEW = candidate.center[0] >= azgaar.width * 0.5 ? 'Eastern' : 'Western'
      const name = `${cardinalNS} ${cardinalEW} Peak`
      const slug = uniqueSlug(`${name}-${peakCount + 1}`, usedSlugs, `peak-${peakCount + 1}`)
      const id = `${ns}:site:${slug}`
      placedPoints.push(candidate.center)
      peakCount += 1

      features.push({
        type: 'Feature',
        id,
        geometry: { type: 'Point', coordinates: candidate.center },
        properties: {
          id,
          name,
          kind: 'peak',
          elevationMeters: elevMeters,
          description: `Highland summit (${elevMeters.toLocaleString('en-US')} m).`,
        },
      })
    }
  }

  return {
    collection: { type: 'FeatureCollection', features },
    markerCount,
    peakCount,
  }
}

function buildCellCoordinateLookup(cellModel, azgaar) {
  const map = new Map()
  for (let i = 0; i < cellModel.centers.length; i += 1) {
    if (cellModel.centers[i]) map.set(i, cellModel.centers[i])
  }
  for (const route of azgaar.routes) {
    if (!Array.isArray(route?.points)) continue
    for (const pt of route.points) {
      if (Array.isArray(pt) && pt.length >= 3 && Number.isInteger(pt[2]) && !map.has(pt[2])) {
        map.set(pt[2], flipPoint(pt[0], pt[1], azgaar.width, azgaar.height))
      }
    }
  }
  for (const burg of azgaar.burgs) {
    if (isPlainObject(burg) && Number.isInteger(burg.cell) && typeof burg.x === 'number' && typeof burg.y === 'number' && !map.has(burg.cell)) {
      map.set(burg.cell, flipPoint(burg.x, burg.y, azgaar.width, azgaar.height))
    }
  }
  for (const state of azgaar.states) {
    if (isPlainObject(state) && Number.isInteger(state.center) && Array.isArray(state.pole) && !map.has(state.center)) {
      map.set(state.center, flipPoint(state.pole[0], state.pole[1], azgaar.width, azgaar.height))
    }
  }
  return map
}

function dedupeLineCoords(coords) {
  const out = []
  for (const pt of coords) {
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue
    const prev = out[out.length - 1]
    if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) out.push(pt)
  }
  return out
}

function buildDetailNetworkCollection(cellModel, azgaar, { worldId }) {
  const ns = `world:${worldId}`
  const usedSlugs = new Set()
  const cellLookup = buildCellCoordinateLookup(cellModel, azgaar)
  const features = []
  let riverCount = 0
  let routeCount = 0

  // Rivers
  for (const river of azgaar.rivers) {
    if (!isPlainObject(river) || !river.name) continue
    let coords = []
    if (Array.isArray(river.points) && river.points.length >= 2) {
      coords = river.points
        .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
        .map((pt) => flipPoint(pt[0], pt[1], azgaar.width, azgaar.height))
    } else if (Array.isArray(river.cells) && river.cells.length >= 2) {
      const totalCells = maxNumber(river.cells, azgaar.cells.count) + 1
      const fallbackCols = Math.max(2, Math.ceil(Math.sqrt(totalCells * (azgaar.width / azgaar.height))))
      const fallbackRows = Math.max(2, Math.ceil(totalCells / fallbackCols))
      coords = river.cells.map((cellId) => {
        const known = cellLookup.get(cellId)
        if (known) return known
        const gx = cellId % fallbackCols
        const gy = Math.floor(cellId / fallbackCols)
        const x = ((gx + 0.5) / fallbackCols) * azgaar.width
        const y = ((gy + 0.5) / fallbackRows) * azgaar.height
        return flipPoint(x, y, azgaar.width, azgaar.height)
      })
    }
    const cleanCoords = dedupeLineCoords(coords)
    if (cleanCoords.length < 2) continue

    const name = String(river.name).trim()
    const slug = uniqueSlug(name, usedSlugs, `river-${river.i ?? riverCount + 1}`)
    const id = `${ns}:river:${slug}`
    const note = river.i !== undefined ? azgaar.notes.get(`river${river.i}`) : null
    riverCount += 1

    features.push({
      type: 'Feature',
      id,
      geometry: { type: 'LineString', coordinates: cleanCoords },
      properties: {
        id,
        name,
        kind: 'river',
        color: '#4d7ea8',
        ...(river.type ? { riverType: String(river.type) } : {}),
        ...(typeof river.length === 'number' && Number.isFinite(river.length) ? { length: roundCoord(river.length) } : {}),
        ...(Number.isInteger(river.basin) ? { basin: river.basin } : {}),
        ...(note?.legend ? { description: note.legend } : {}),
      },
    })
  }

  // Routes (roads, trails, sea routes)
  for (const route of azgaar.routes) {
    if (!isPlainObject(route)) continue
    let coords = []
    if (Array.isArray(route.points) && route.points.length >= 2) {
      coords = route.points
        .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
        .map((pt) => flipPoint(pt[0], pt[1], azgaar.width, azgaar.height))
    } else if (Array.isArray(route.cells) && route.cells.length >= 2) {
      coords = route.cells.map((cellId) => cellLookup.get(cellId)).filter(Boolean)
    }
    const cleanCoords = dedupeLineCoords(coords)
    if (cleanCoords.length < 2) continue

    const group = String(route.group ?? 'roads').trim().toLowerCase()
    const kind = /sea|ocean|maritime|ferry/u.test(group) ? 'sea-route' : 'road'
    const defaultName = kind === 'sea-route'
      ? `Sea Route ${route.i ?? routeCount + 1}`
      : (group === 'trails' ? `Trail ${route.i ?? routeCount + 1}` : `Highroad ${route.i ?? routeCount + 1}`)
    const name = typeof route.name === 'string' && route.name.trim() ? route.name.trim() : defaultName
    const slug = uniqueSlug(`${kind}-${name}`, usedSlugs, `route-${route.i ?? routeCount + 1}`)
    const id = `${ns}:route:${slug}`
    routeCount += 1

    features.push({
      type: 'Feature',
      id,
      geometry: { type: 'LineString', coordinates: cleanCoords },
      properties: {
        id,
        name,
        kind,
        group,
      },
    })
  }

  return {
    collection: { type: 'FeatureCollection', features },
    riverCount,
    routeCount,
  }
}

function buildEnvironmentCollection(cellModel, azgaar, { worldId }) {
  if (!cellModel.biomes) return { type: 'FeatureCollection', features: [] }
  const ns = `world:${worldId}`
  const polysByBiome = new Map()
  for (let i = 0; i < cellModel.polygons.length; i += 1) {
    const poly = cellModel.polygons[i]
    if (!poly) continue
    const h = cellModel.heights ? (cellModel.heights[i] ?? azgaar.seaLevel) : azgaar.seaLevel
    if (h < azgaar.seaLevel) continue
    const biomeId = cellModel.biomes[i] ?? 0
    if (biomeId <= 0) continue
    let list = polysByBiome.get(biomeId)
    if (!list) {
      list = []
      polysByBiome.set(biomeId, list)
    }
    list.push(poly)
  }

  const usedSlugs = new Set()
  const features = []
  for (const [biomeId, polys] of [...polysByBiome.entries()].sort(([a], [b]) => a - b)) {
    const geometry = mergePolygonsByHalfEdges(polys)
    if (!geometry) continue
    const meta = azgaar.biomes.get(biomeId) ?? { i: biomeId, name: `Biome ${biomeId}`, color: normalizeHexColor(null, biomeId) }
    const slug = uniqueSlug(meta.name, usedSlugs, `biome-${biomeId}`)
    const id = `${ns}:biome:${slug}`
    features.push({
      type: 'Feature',
      id,
      geometry,
      properties: {
        id,
        name: meta.name,
        kind: 'biome',
        biomeId,
        color: meta.color,
        colorHex: meta.color,
      },
    })
  }
  return { type: 'FeatureCollection', features }
}

// ---- Calendar & Lineage Extraction -----------------------------------------------------

function buildAzgaarCalendar(azgaar, { title, surfaceId, overrides = {} }) {
  const eraLabel = String(overrides.era ?? azgaar.era ?? 'Common Era').trim().slice(0, 120) || 'Common Era'
  const eraShort = String(overrides.eraShort ?? azgaar.eraShort ?? deriveEraShort(eraLabel)).trim().slice(0, 24) || 'CE'
  const currentTick = integerOrNull(overrides.year) ?? azgaar.year ?? 1000

  const mappingCal = azgaar.mapping?.calendar
  const eraId = slugifyPart(overrides.era ? eraLabel : (mappingCal?.eraId ?? eraLabel), 'current-era')
  const beforeEraId = slugifyPart(`before-${eraId}`, 'before-era') === eraId ? 'prior-era' : slugifyPart(`before-${eraId}`, 'before-era')
  const beforeShort = `B${eraShort}`.slice(0, 24)
  const beforeLabel = `Before ${eraLabel}`.slice(0, 120)

  const minTick = integerOrNull(mappingCal?.minTick) ?? Math.min(-250, currentTick - 500)
  const maxTick = integerOrNull(mappingCal?.maxTick) ?? Math.max(currentTick + 250, 1000)
  const safeMin = Math.min(minTick, currentTick)
  const safeMax = Math.max(maxTick, currentTick)

  const milestones = []
  const seenTicks = new Set()
  const addMilestone = (tick, label, description) => {
    if (tick < safeMin || tick > safeMax || seenTicks.has(tick)) return
    seenTicks.add(tick)
    milestones.push({ tick, label, ...(description ? { description } : {}), surfaceId })
  }

  if (safeMin < 0) addMilestone(Math.max(safeMin, -200), 'Early chronicles', `Records before ${eraLabel}.`)
  addMilestone(1, `Dawn of ${eraLabel}`, `Opening year of ${eraLabel}.`)
  addMilestone(currentTick, `${title} (${currentTick} ${eraShort})`, 'Imported Azgaar map state.')
  if (safeMax > currentTick) addMilestone(safeMax, 'Late horizon', `Extended timeline for ${title}.`)

  return {
    id: slugifyPart(`${title}-calendar`, 'azgaar-calendar'),
    label: `${title} Reckoning`.slice(0, 120),
    unitLabel: 'year',
    epochTick: 0,
    minTick: safeMin,
    maxTick: safeMax,
    defaultTick: currentTick,
    eras: [
      {
        id: beforeEraId,
        label: beforeLabel,
        shortLabel: beforeShort,
        direction: 'down',
        startTick: null,
        endTick: 0,
        displayOrigin: 1,
      },
      {
        id: eraId,
        label: eraLabel,
        shortLabel: eraShort,
        direction: 'up',
        startTick: 1,
        endTick: null,
        displayOrigin: 1,
      },
    ],
    scrubberMilestones: milestones,
  }
}

function officeTitleForState(state, mappingLineage) {
  const customMap = mappingLineage?.stateFormToOfficeTitle
  if (customMap && state.form && typeof customMap[state.form] === 'string') {
    return customMap[state.form]
  }
  const formName = String(state.formName ?? '')
  for (const [pattern, title] of FORM_NAME_TITLE_RULES) {
    if (pattern.test(formName)) return title
  }
  if (state.form && FORM_TO_OFFICE_TITLE[state.form]) {
    return FORM_TO_OFFICE_TITLE[state.form]
  }
  return 'Ruler'
}

function normalizeRulerEntries(state) {
  const raw = []
  if (Array.isArray(state.rulers)) appendAll(raw, state.rulers)
  else if (state.monarch) raw.push(state.monarch)
  else if (state.ruler) raw.push(state.ruler)

  return raw
    .map((entry) => {
      if (typeof entry === 'string' && entry.trim()) {
        return { name: entry.trim() }
      }
      if (isPlainObject(entry) && typeof (entry.name ?? entry.label) === 'string' && String(entry.name ?? entry.label).trim()) {
        return {
          name: String(entry.name ?? entry.label).trim(),
          dynasty: typeof (entry.dynasty ?? entry.house) === 'string' ? String(entry.dynasty ?? entry.house).trim() : null,
          title: typeof entry.title === 'string' ? entry.title.trim() : null,
          birthTick: integerOrNull(entry.birthTick ?? entry.born),
          deathTick: integerOrNull(entry.deathTick ?? entry.died),
          startTick: integerOrNull(entry.startTick ?? entry.from),
          endTick: integerOrNull(entry.endTick ?? entry.to),
          summary: typeof entry.summary === 'string' ? entry.summary.trim() : null,
        }
      }
      return null
    })
    .filter(Boolean)
}

function buildAzgaarLineage(azgaar, { worldId, surfaceId, title, calendar, activeStates, trustTier }) {
  const ns = `world:${worldId}`
  const extractOffices = azgaar.mapping?.lineage?.extractStateOffices !== false
  const offices = []
  const houses = []
  const people = []
  const reigns = []

  if (!extractOffices) {
    return null
  }

  const usedHouseSlugs = new Set()
  const usedPersonSlugs = new Set()
  const houseIdByLabel = new Map()

  const ensureHouse = (label, colorHex) => {
    const key = label.toLowerCase()
    const existing = houseIdByLabel.get(key)
    if (existing) return existing
    const slug = uniqueSlug(label, usedHouseSlugs, 'house')
    const houseId = `${ns}:house:${slug}`
    houses.push({
      houseId,
      label: label.slice(0, 200),
      parentHouseId: null,
      ...(HEX6_RE.test(colorHex) ? { colorHex } : {}),
    })
    houseIdByLabel.set(key, houseId)
    return houseId
  }

  for (const meta of activeStates.values()) {
    const { state, slug, realmId, fullName, color } = meta
    const officeTitle = officeTitleForState(state, azgaar.mapping?.lineage)
    const officeId = `${ns}:office:${slug}`
    offices.push({
      officeId,
      label: `${officeTitle} of ${fullName}`.slice(0, 200),
      realmId,
      surfaceId,
    })

    const stateDynasty = typeof (state.dynasty ?? state.house) === 'string'
      ? String(state.dynasty ?? state.house).trim()
      : null
    let defaultHouseId = null
    if (stateDynasty) {
      defaultHouseId = ensureHouse(stateDynasty, color)
    }

    const rulers = normalizeRulerEntries(state)
    let previousPersonId = null
    for (let r = 0; r < rulers.length; r += 1) {
      const ruler = rulers[r]
      const houseId = ruler.dynasty ? ensureHouse(ruler.dynasty, color) : defaultHouseId
      const pSlug = uniqueSlug(`${slug}-${ruler.name}`, usedPersonSlugs, `ruler-${r + 1}`)
      const personId = `${ns}:person:${pSlug}`
      const birthTick = ruler.birthTick !== null && ruler.deathTick !== null && ruler.birthTick > ruler.deathTick
        ? undefined
        : (ruler.birthTick ?? undefined)
      const deathTick = ruler.birthTick !== null && ruler.deathTick !== null && ruler.birthTick > ruler.deathTick
        ? undefined
        : (ruler.deathTick ?? undefined)
      let startTick = ruler.startTick ?? (r === rulers.length - 1 ? Math.max(calendar.minTick, calendar.defaultTick - 12) : null)
      let endTick = ruler.endTick ?? (r === rulers.length - 1 ? calendar.defaultTick : null)
      if (startTick !== null && birthTick !== undefined && startTick < birthTick) startTick = birthTick
      if (endTick !== null && deathTick !== undefined && endTick > deathTick) endTick = deathTick

      people.push({
        personId,
        label: ruler.name.slice(0, 200),
        ...(houseId ? { houseIds: [houseId] } : {}),
        parentIds: [],
        spouseIds: [],
        ...(birthTick !== undefined ? { birthTick } : {}),
        ...(deathTick !== undefined ? { deathTick } : {}),
        summary: (ruler.summary || `${ruler.title || officeTitle} of ${fullName}.`).slice(0, 600),
      })

      const safeStart = startTick !== null && endTick !== null && startTick > endTick ? endTick : startTick
      reigns.push({
        reignId: `${ns}:reign:${pSlug}`,
        personId,
        officeId,
        realmId,
        ...(safeStart !== null ? { startTick: safeStart } : {}),
        ...(endTick !== null ? { endTick } : {}),
        ...(ruler.title ? { heldAs: ruler.title.slice(0, 200) } : {}),
        ...(previousPersonId ? { precededByPersonId: previousPersonId } : {}),
      })
      if (previousPersonId && reigns.length >= 2) {
        reigns[reigns.length - 2].succeededByPersonId = personId
      }
      previousPersonId = personId
    }
  }

  return {
    format: 'minnex.study-lineage/1',
    worldId,
    version: '1.0.0',
    title: `Realms and Rulers of ${title}`.slice(0, 200),
    source: `Azgaar Fantasy Map Generator (${azgaar.filename})`,
    builtAt: new Date().toISOString().slice(0, 10),
    trustTier,
    license: defaultAzgaarLicense(trustTier, title),
    offices,
    houses,
    people,
    reigns,
  }
}

function defaultAzgaarLicense(trustTier, title) {
  if (trustTier === 'local') {
    return {
      spdx: 'LicenseRef-User-Personal',
      commercial: 'restricted',
      limits: ['Private personal Azgaar world atlas on this device.'],
      attribution: `${title} (imported from Azgaar Fantasy Map Generator).`,
      acceptance: 'none',
    }
  }
  return {
    spdx: 'CC-BY-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    commercial: 'allowed',
    limits: [],
    attribution: `${title} (imported from Azgaar Fantasy Map Generator).`,
    acceptance: 'none',
  }
}

// ---- World Compilation & Preview API ---------------------------------------------------

/**
 * Compiles an Azgaar `.map` or Full JSON buffer into validated `minnex.study-world/1`,
 * `minnex.study-lineage/1`, and planar north-up GeoJSON surface layers in memory.
 */
export function compileAzgaarWorld({ filename = 'world.map', bytes, metadata = {} }) {
  const azgaar = parseAzgaarInput({ filename, bytes })
  const warnings = []

  const title = typeof metadata.title === 'string' && metadata.title.trim()
    ? metadata.title.trim().slice(0, 200)
    : azgaar.mapName
  const requestedId = metadata.worldId || metadata.id || azgaar.wrapperMeta.worldId || title
  const worldId = slugifyWorld(requestedId, 'azgaar-world')
  const surfaceId = slugifyPart(metadata.surfaceId || azgaar.wrapperMeta.surfaceId || 'mainland', 'mainland')
  const trustTier = ['official', 'publisher', 'local'].includes(metadata.trustTier ?? azgaar.wrapperMeta.trustTier)
    ? (metadata.trustTier ?? azgaar.wrapperMeta.trustTier)
    : 'local'
  const unitScaleKm = finiteNumber(metadata.unitScaleKm ?? metadata.distanceScaleKm, null)
  const resolvedScaleKm = unitScaleKm !== null && unitScaleKm > 0 ? roundCoord(unitScaleKm) : azgaar.unitScaleKm

  const calendar = buildAzgaarCalendar(azgaar, {
    title,
    surfaceId,
    overrides: {
      era: metadata.era,
      eraShort: metadata.eraShort,
      year: metadata.year,
    },
  })

  const cellModel = buildCellGeometryModel(azgaar)
  if (cellModel.tier === 'compact-fallback') {
    warnings.push('Input lacked Voronoi vertex geometry; reconstructed landmasses and realm borders from state poles and cities.')
  }

  const land = buildLandCollection(cellModel, { worldId, title, seaLevel: azgaar.seaLevel })
  const { collection: polities, activeStates } = buildPolitiesCollection(cellModel, azgaar, { worldId, calendar })
  const { collection: settlements, capitals, ports, burgCountByState } = buildSettlementsCollection(azgaar, { worldId, calendar, activeStates })
  const { collection: sites, markerCount, peakCount } = buildSitesCollection(cellModel, azgaar, { worldId })
  const { collection: detailNetwork, riverCount, routeCount } = buildDetailNetworkCollection(cellModel, azgaar, { worldId })
  const environment = buildEnvironmentCollection(cellModel, azgaar, { worldId })

  const lineage = buildAzgaarLineage(azgaar, {
    worldId,
    surfaceId,
    title,
    calendar,
    activeStates,
    trustTier,
  })

  const semanticLayers = {
    polities: {
      label: 'Realms and states',
      description: 'Political borders imported from Azgaar states.',
      sourceAsset: `surfaces/${surfaceId}/polities.geojson`,
      sourceFormat: 'geojson',
      timeBehavior: 'follows-tick',
      defaultVisible: true,
      defaultOpacity: 0.52,
      defaultBlend: 'multiply',
    },
    settlements: {
      label: 'Cities and burgs',
      description: 'Capitals, ports, and towns imported from Azgaar burgs.',
      sourceAsset: `surfaces/${surfaceId}/settlements.geojson`,
      sourceFormat: 'geojson',
      timeBehavior: 'follows-tick',
      defaultVisible: true,
    },
    ...(sites.features.length > 0
      ? {
          sites: {
            label: 'Landmarks and peaks',
            description: 'Markers, ruins, shrines, and notable summits.',
            sourceAsset: `surfaces/${surfaceId}/sites.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        }
      : {}),
    ...(detailNetwork.features.length > 0
      ? {
          'detail-network': {
            label: 'Rivers and trade routes',
            description: 'Rivers, highroads, trails, and sea routes.',
            sourceAsset: `surfaces/${surfaceId}/detail-network.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
          },
        }
      : {}),
    ...(environment.features.length > 0
      ? {
          environment: {
            label: 'Biomes',
            description: 'Climate and vegetation zones.',
            sourceAsset: `surfaces/${surfaceId}/environment.geojson`,
            sourceFormat: 'geojson',
            timeBehavior: 'all-times',
            defaultVisible: true,
            defaultOpacity: 0.28,
            defaultBlend: 'soft-light',
          },
        }
      : {}),
    craft: {
      label: 'Engraved parchment details',
      sourceFormat: 'procedural',
      timeBehavior: 'all-times',
      defaultVisible: true,
    },
  }

  const summaryParts = []
  if (polities.features.length > 0) summaryParts.push(`${polities.features.length} ${polities.features.length === 1 ? 'realm' : 'realms'}`)
  if (settlements.features.length > 0) summaryParts.push(`${settlements.features.length} ${settlements.features.length === 1 ? 'city' : 'cities'}`)
  if (riverCount > 0) summaryParts.push(`${riverCount} ${riverCount === 1 ? 'river' : 'rivers'}`)
  if (routeCount > 0) summaryParts.push(`${routeCount} ${routeCount === 1 ? 'route' : 'routes'}`)

  const summary = typeof metadata.summary === 'string' && metadata.summary.trim()
    ? metadata.summary.trim().slice(0, 1000)
    : (azgaar.wrapperMeta.summary
      ?? `Imported from Azgaar Fantasy Map Generator (${summaryParts.join(', ') || 'planar world'}).`)

  const worldManifest = {
    format: 'minnex.study-world/1',
    worldId,
    version: '1.0.0',
    title,
    summary,
    defaultSurfaceId: surfaceId,
    entityNamespace: `world:${worldId}`,
    trustTier,
    license: defaultAzgaarLicense(trustTier, title),
    calendar,
    surfaces: [
      {
        surfaceId,
        parentSurfaceId: null,
        title,
        summary: `Planar fantasy atlas (${Math.round(azgaar.width)} × ${Math.round(azgaar.height)}, ${resolvedScaleKm} km/unit).`,
        kind: 'continent',
        spatial: {
          crs: 'planar-bounds',
          bounds: [0, 0, azgaar.width, azgaar.height],
          unitScaleKm: resolvedScaleKm,
          origin: 'bottom-left',
          defaultCenter: [roundCoord(azgaar.width / 2), roundCoord(azgaar.height / 2)],
          defaultZoom: 2,
          minZoom: 0,
          maxZoom: 8,
        },
        semanticLayers,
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
          {
            id: 'midnight-atlas',
            label: 'Midnight atlas',
            groundHex: '#24211c',
            waterHex: '#121a20',
            inkHex: '#f3efe6',
            accentHex: '#d47a52',
            reliefOn: false,
          },
        ],
        portals: [],
      },
    ],
  }

  const worldCheck = validateStudyArtifact({ format: 'minnex.study-world/1', data: worldManifest, trustTier })
  if (!worldCheck.valid) {
    throw new CatalogError('invalid-azgaar-world', `Generated world manifest failed validation: ${worldCheck.errors[0]?.message ?? 'unknown error'}`)
  }
  if (lineage) {
    const lineageCheck = validateStudyArtifact({ format: 'minnex.study-lineage/1', data: lineage, trustTier })
    if (!lineageCheck.valid) {
      throw new CatalogError('invalid-azgaar-lineage', `Generated lineage failed validation: ${lineageCheck.errors[0]?.message ?? 'unknown error'}`)
    }
  }

  const assets = [
    [`surfaces/${surfaceId}/polities.geojson`, polities],
    [`surfaces/${surfaceId}/settlements.geojson`, settlements],
  ]
  if (land.features.length > 0) assets.unshift([`surfaces/${surfaceId}/land.geojson`, land])
  if (sites.features.length > 0) assets.push([`surfaces/${surfaceId}/sites.geojson`, sites])
  if (detailNetwork.features.length > 0) assets.push([`surfaces/${surfaceId}/detail-network.geojson`, detailNetwork])
  if (environment.features.length > 0) assets.push([`surfaces/${surfaceId}/environment.geojson`, environment])

  const counts = {
    states: polities.features.length,
    burgs: settlements.features.length,
    capitals,
    ports,
    rivers: riverCount,
    routes: routeCount,
    markers: markerCount,
    peaks: peakCount,
    biomes: environment.features.length,
    offices: lineage?.offices.length ?? 0,
    rulers: lineage?.people.length ?? 0,
    houses: lineage?.houses.length ?? 0,
  }

  const currentEra = calendar.eras[calendar.eras.length - 1]
  const stateSummaries = [...activeStates.values()].map((meta) => ({
    id: meta.realmId,
    name: meta.shortName,
    fullName: meta.fullName,
    form: meta.state.formName || meta.state.form || 'Realm',
    color: meta.color,
    capital: meta.capitalName,
    burgs: burgCountByState.get(meta.state.i) ?? 0,
  }))

  const preview = {
    worldId,
    surfaceId,
    title,
    summary,
    sourceFormat: azgaar.sourceFormat,
    seed: azgaar.seed,
    version: azgaar.version,
    width: azgaar.width,
    height: azgaar.height,
    distanceUnit: azgaar.distanceUnit,
    distanceScale: azgaar.distanceScale,
    unitScaleKm: resolvedScaleKm,
    geometryTier: cellModel.tier,
    era: currentEra.label,
    eraShort: currentEra.shortLabel,
    year: calendar.defaultTick,
    counts,
    states: stateSummaries,
  }

  return {
    worldId,
    surfaceId,
    title,
    summary,
    sourceFormat: azgaar.sourceFormat,
    filename: azgaar.filename,
    worldManifest,
    lineage,
    assets,
    counts,
    preview,
    warnings,
  }
}

/**
 * Synchronous preview for UI and MCP dry-run without writing any files to disk.
 */
export function previewAzgaarUpload({ filename = 'world.map', bytes, metadata = {} }) {
  const compiled = compileAzgaarWorld({ filename, bytes, metadata })
  return {
    kind: 'world',
    suggestedId: compiled.worldId,
    sourceFormat: compiled.sourceFormat,
    filename: compiled.filename,
    title: compiled.title,
    author: '',
    language: 'eng',
    languageName: 'English',
    worldId: compiled.worldId,
    category: 'maps',
    summary: compiled.summary,
    setting: null,
    chapters: [],
    totals: { chapters: 0, units: 0, words: 0 },
    hasNames: false,
    namesCounts: null,
    world: compiled.preview,
    warnings: compiled.warnings,
  }
}

async function writeProjectToDir(projectDir, compiled) {
  await mkdir(projectDir, { recursive: true })
  const writeJson = async (relPath, data) => {
    const full = join(projectDir, ...relPath.split('/'))
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  }
  await writeJson('world.json', compiled.worldManifest)
  if (compiled.lineage) await writeJson('lineage.json', compiled.lineage)
  for (const [relPath, data] of compiled.assets) {
    await writeJson(relPath, data)
  }
}

/**
 * Compiles, deeply validates (`checkWorldProject` + `validateStudyArtifact`), and builds an
 * Azgaar map buffer into a `minnex.pack/1` bundle (written to `outDir`, `localPacksDir`, and/or
 * `<studyHome>/local-packs/<worldId>/`).
 */
export async function importAzgaarBuffer({
  filename = 'world.map',
  bytes,
  metadata = {},
  outDir = null,
  projectOutDir = null,
  installLocal = false,
  studyHome = null,
  localPacksDir = null,
  includeCatalog = false,
  trustTier = 'local',
}) {
  const compiled = compileAzgaarWorld({
    filename,
    bytes,
    metadata: { ...metadata, trustTier },
  })

  const tempRoot = join(tmpdir(), `minnex-azgaar-${compiled.worldId}-${randomUUID()}`)
  const stagingProjectDir = projectOutDir ? resolve(String(projectOutDir)) : join(tempRoot, 'project')
  try {
    await writeProjectToDir(stagingProjectDir, compiled)

    const check = await checkWorldProject(stagingProjectDir, { trustTier })
    if (!check.valid) {
      throw new CatalogError(
        'invalid-azgaar-project',
        `Imported Azgaar world failed integrity checks: ${check.errors.map((e) => e.message).join('; ')}`,
      )
    }

    let built
    let installedDir = null

    if (localPacksDir) {
      await mkdir(localPacksDir, { recursive: true })
      const localRootReal = await realpath(localPacksDir)
      const targetDir = resolve(localRootReal, compiled.worldId)
      if (!targetDir.startsWith(`${localRootReal}${sep}`)) {
        throw new CatalogError('unsafe-path', 'Target world path escapes local-packs directory.')
      }
      const bundleStaging = join(localRootReal, `.staging-azgaar-${compiled.worldId}-${randomUUID()}`)
      try {
        built = await buildWorldPack(stagingProjectDir, {
          outDir: bundleStaging,
          installLocal: false,
          includeCatalog,
          trustTier,
        })
        if (!built.ok) {
          throw new CatalogError('build-failed', `Could not compile Azgaar world pack: ${built.errors[0]?.message ?? 'build error'}`)
        }
        await rm(targetDir, { recursive: true, force: true })
        await rename(bundleStaging, targetDir)
        installedDir = targetDir
      } catch (error) {
        await rm(bundleStaging, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      if (outDir) {
        built = await buildWorldPack(stagingProjectDir, {
          outDir,
          installLocal: false,
          includeCatalog,
          trustTier,
        })
      }
    } else {
      built = await buildWorldPack(stagingProjectDir, {
        outDir,
        installLocal,
        studyHome,
        includeCatalog,
        trustTier,
      })
      if (!built.ok) {
        throw new CatalogError('build-failed', `Could not compile Azgaar world pack: ${built.errors[0]?.message ?? 'build error'}`)
      }
      installedDir = built.installDir ?? null
    }

    const totalBytes = (built.files ?? []).reduce((sum, f) => sum + (f.bytes ?? 0), 0)
    return {
      ok: true,
      worldId: compiled.worldId,
      surfaceId: compiled.surfaceId,
      title: compiled.title,
      summary: compiled.summary,
      version: built.version ?? compiled.worldManifest.version,
      sourceFormat: compiled.sourceFormat,
      outDir: outDir ? resolve(String(outDir)) : null,
      projectDir: projectOutDir ? stagingProjectDir : null,
      installDir: installedDir,
      files: built.files ?? [],
      totalBytes,
      counts: compiled.counts,
      world: compiled.preview,
      stats: check.stats,
      warnings: [...compiled.warnings, ...(check.warnings ?? []).map((w) => w.message)],
    }
  } finally {
    if (!projectOutDir) {
      await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/**
 * CLI entrypoint helper: reads an Azgaar `.map` or `.json` file from disk and compiles/installs it.
 */
export async function importAzgaarFile(rawInputPath, options = {}) {
  const inputPath = resolve(String(rawInputPath ?? ''))
  const stat = await lstat(inputPath).catch(() => null)
  if (!stat || !stat.isFile()) {
    throw new CatalogError('not-found', `Azgaar map file "${inputPath}" was not found.`, { status: 404 })
  }
  const bytes = await readFile(inputPath)
  const metadata = {
    ...(options.id ? { worldId: options.id } : {}),
    ...(options.title ? { title: options.title } : {}),
    ...(options.era ? { era: options.era } : {}),
    ...(options.eraShort ? { eraShort: options.eraShort } : {}),
    ...(options.year !== undefined ? { year: options.year } : {}),
    ...(options.scale !== undefined ? { unitScaleKm: options.scale } : {}),
  }
  return importAzgaarBuffer({
    filename: basename(inputPath),
    bytes,
    metadata,
    outDir: options.outDir ?? null,
    projectOutDir: options.projectOutDir ?? null,
    installLocal: Boolean(options.installLocal),
    studyHome: options.studyHome ?? null,
    includeCatalog: Boolean(options.includeCatalog),
    trustTier: options.trustTier ?? 'local',
  })
}
