#!/usr/bin/env node
// Reproducible Mapterhorn offline terrain relief pack builder.
// Extracts global Terrarium WebP elevation pyramids directly over HTTP byte ranges from
// https://download.mapterhorn.com/planet.pmtiles using the official `pmtiles` CLI, fetches
// https://download.mapterhorn.com/attribution.json, verifies every archive with Study's
// zero-dependency PMTiles v3 reader (header + sample land tiles in the Alps, Himalayas, and
// Norway), and emits exact byte sizes and SHA-256 digests.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants as fsConstants, createReadStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PMTILES_TILE_TYPE, PMTilesReader } from '../../server/atlas/pmtiles-reader.mjs'

const DEFAULT_SOURCE_URL = 'https://download.mapterhorn.com/planet.pmtiles'
const DEFAULT_ATTRIBUTION_URL = 'https://download.mapterhorn.com/attribution.json'
const DEFAULT_OUT_DIR = join(homedir(), '.cache', 'minnex-study-packs', 'mapterhorn')

export const MAPTERHORN_TIERS = Object.freeze({
  low: Object.freeze({
    id: 'world-terrain-relief-low',
    tier: 'low',
    maxZoom: 5,
    fileName: 'world-terrain-relief-z5.pmtiles',
  }),
  default: Object.freeze({
    id: 'world-terrain-relief',
    tier: 'default',
    maxZoom: 6,
    fileName: 'world-terrain-relief-z6.pmtiles',
  }),
})

export const LAND_PROBES = Object.freeze([
  { name: 'Alps (Matterhorn / Bernese Alps)', lat: 46.5, lon: 8.0 },
  { name: 'Himalayas (Mount Everest)', lat: 27.9881, lon: 86.925 },
  { name: 'Norway (Jotunheimen)', lat: 61.6365, lon: 8.3125 },
])

export const OCEAN_PROBE = Object.freeze({
  name: 'South Pacific Ocean (open water)',
  lat: -35.0,
  lon: -130.0,
})

export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z
  const x = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)))
  const rad = (lat * Math.PI) / 180
  const y = Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n)))
  return { z, x, y }
}

function isValidWebP(buffer) {
  return Buffer.isBuffer(buffer)
    && buffer.length >= 12
    && buffer.toString('ascii', 0, 4) === 'RIFF'
    && buffer.toString('ascii', 8, 12) === 'WEBP'
}

async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

function resolvePmtilesBinary(explicit) {
  if (explicit) return explicit
  for (const candidate of ['/opt/homebrew/bin/pmtiles', '/usr/local/bin/pmtiles']) {
    try {
      accessSync(candidate, fsConstants.X_OK)
      return candidate
    } catch {
      // try next path
    }
  }
  return 'pmtiles'
}

function runCommand(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: 'inherit' })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${binary} ${args.join(' ')} exited with code ${code}`))
    })
  })
}

async function fetchAttribution(url, outPath) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Failed to fetch Mapterhorn attribution from ${url}: HTTP ${response.status}`)
  }
  const text = await response.text()
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`Unexpected attribution payload from ${url}: expected a non-empty JSON array.`)
  }
  const normalized = `${JSON.stringify(parsed, null, 2)}\n`
  const tmpPath = `${outPath}.${process.pid}.tmp`
  await writeFile(tmpPath, normalized, 'utf8')
  await rename(tmpPath, outPath)
  const info = await stat(outPath)
  const sha256 = await sha256File(outPath)
  return { path: outPath, sources: parsed.length, bytes: info.size, sha256 }
}

async function verifyArchive(filePath, expectedMaxZoom) {
  const reader = await PMTilesReader.open(filePath)
  try {
    const { header } = reader
    if (header.specVersion !== 3) throw new Error(`Expected PMTiles v3, got v${header.specVersion}`)
    if (header.tileType !== PMTILES_TILE_TYPE.WEBP) throw new Error(`Expected WebP tiles (4), got ${header.tileType}`)
    if (header.minZoom !== 0) throw new Error(`Expected minZoom 0, got ${header.minZoom}`)
    if (header.maxZoom !== expectedMaxZoom) throw new Error(`Expected maxZoom ${expectedMaxZoom}, got ${header.maxZoom}`)

    const metadata = await reader.getMetadata()
    const landChecks = []
    for (const probe of LAND_PROBES) {
      for (const z of [0, expectedMaxZoom]) {
        const coord = lonLatToTile(probe.lon, probe.lat, z)
        const tile = await reader.getTile(coord.z, coord.x, coord.y)
        if (!tile) {
          throw new Error(`Missing expected land tile for ${probe.name} at ${coord.z}/${coord.x}/${coord.y}`)
        }
        if (!isValidWebP(tile.data)) {
          throw new Error(`Invalid WebP bytes for ${probe.name} at ${coord.z}/${coord.x}/${coord.y}`)
        }
        landChecks.push({ name: probe.name, ...coord, bytes: tile.data.length })
      }
    }

    const oceanCoord = lonLatToTile(OCEAN_PROBE.lon, OCEAN_PROBE.lat, expectedMaxZoom)
    const oceanTile = await reader.getTile(oceanCoord.z, oceanCoord.x, oceanCoord.y)
    if (oceanTile && !isValidWebP(oceanTile.data)) {
      throw new Error(`Corrupt ocean tile bytes at ${oceanCoord.z}/${oceanCoord.x}/${oceanCoord.y}`)
    }

    return {
      header,
      metadata,
      landChecks,
      oceanCheck: { ...oceanCoord, omitted: oceanTile === null, bytes: oceanTile?.data.length ?? 0 },
    }
  } finally {
    await reader.close()
  }
}

function parseArgs(argv) {
  const options = {
    source: DEFAULT_SOURCE_URL,
    attributionUrl: DEFAULT_ATTRIBUTION_URL,
    outDir: DEFAULT_OUT_DIR,
    tiers: ['low', 'default'],
    pmtilesBin: null,
    downloadThreads: 8,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out-dir') options.outDir = argv[++i]
    else if (arg === '--source') options.source = argv[++i]
    else if (arg === '--attribution-url') options.attributionUrl = argv[++i]
    else if (arg === '--pmtiles-bin') options.pmtilesBin = argv[++i]
    else if (arg === '--download-threads') options.downloadThreads = Number(argv[++i]) || 8
    else if (arg === '--tiers') {
      options.tiers = argv[++i].split(',').map((t) => t.trim()).filter(Boolean)
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/data/build-mapterhorn-relief-pack.mjs [options]
  --out-dir <dir>            Output directory (default: ${DEFAULT_OUT_DIR})
  --tiers <low,default>      Comma-separated tiers to build (default: low,default)
  --source <url|path>        Source PMTiles URL or file (default: ${DEFAULT_SOURCE_URL})
  --attribution-url <url>    Attribution JSON URL (default: ${DEFAULT_ATTRIBUTION_URL})
  --pmtiles-bin <path>       Path to pmtiles CLI binary
  --download-threads <n>     Concurrent download threads for pmtiles extract (default: 8)`)
      process.exit(0)
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  for (const tier of options.tiers) {
    if (!Object.prototype.hasOwnProperty.call(MAPTERHORN_TIERS, tier)) {
      throw new Error(`Unknown tier "${tier}". Valid tiers: ${Object.keys(MAPTERHORN_TIERS).join(', ')}`)
    }
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const pmtilesBin = resolvePmtilesBinary(options.pmtilesBin)
  await mkdir(options.outDir, { recursive: true })

  console.log(`Fetching Mapterhorn attribution from ${options.attributionUrl}…`)
  const attributionPath = join(options.outDir, 'mapterhorn-attribution.json')
  const attribution = await fetchAttribution(options.attributionUrl, attributionPath)
  console.log(`  attribution: ${attribution.sources} sources, ${attribution.bytes} bytes, sha256=${attribution.sha256}`)

  const built = []
  for (const tierKey of options.tiers) {
    const spec = MAPTERHORN_TIERS[tierKey]
    const outPath = join(options.outDir, spec.fileName)
    const tmpPath = `${outPath}.${process.pid}.tmp`
    await rm(tmpPath, { force: true })

    console.log(`\nExtracting ${spec.id} (z0–z${spec.maxZoom}) -> ${outPath}…`)
    try {
      await runCommand(pmtilesBin, [
        'extract',
        options.source,
        tmpPath,
        `--maxzoom=${spec.maxZoom}`,
        `--download-threads=${options.downloadThreads}`,
      ])
      await rename(tmpPath, outPath)
    } catch (error) {
      await rm(tmpPath, { force: true })
      throw error
    }

    console.log(`Verifying ${spec.fileName} via PMTilesReader…`)
    const verified = await verifyArchive(outPath, spec.maxZoom)
    const info = await stat(outPath)
    const sha256 = await sha256File(outPath)

    const record = {
      id: spec.id,
      tier: spec.tier,
      fileName: spec.fileName,
      path: outPath,
      minZoom: verified.header.minZoom,
      maxZoom: verified.header.maxZoom,
      bytes: info.size,
      sha256,
      addressedTiles: verified.header.numAddressedTiles,
      tileEntries: verified.header.numTileEntries,
      tileContents: verified.header.numTileContents,
      metadata: verified.metadata,
      landChecks: verified.landChecks,
      oceanCheck: verified.oceanCheck,
    }
    built.push(record)
    console.log(`  OK: ${spec.fileName}`)
    console.log(`      bytes:  ${record.bytes.toLocaleString('en-US')} (${(record.bytes / 1_000_000).toFixed(2)} MB)`)
    console.log(`      sha256: ${record.sha256}`)
    console.log(`      tiles:  ${record.tileEntries} entries (${record.tileContents} unique contents)`)
    console.log(`      ocean:  ${record.oceanCheck.z}/${record.oceanCheck.x}/${record.oceanCheck.y} omitted=${record.oceanCheck.omitted}`)
  }

  const manifestPath = join(options.outDir, 'mapterhorn-packs-manifest.json')
  const manifest = {
    builtAt: new Date().toISOString(),
    sourceUrl: options.source,
    attributionUrl: options.attributionUrl,
    attribution: {
      fileName: 'mapterhorn-attribution.json',
      sources: attribution.sources,
      bytes: attribution.bytes,
      sha256: attribution.sha256,
    },
    packs: built,
  }
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`\nWrote pack manifest to ${manifestPath}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
