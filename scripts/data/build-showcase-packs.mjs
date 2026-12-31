#!/usr/bin/env node
// Standalone CLI builder emitting redistributable `minnex.pack/1` bundles and a verified
// `minnex.catalog/1` feed for Minnex Study's copyright-clean showcases:
//   - Land of Oz (L. Frank Baum, 1900–1914, Public Domain)
//   - The Moon & Mars — Historic Exploration (NASA / USGS / IAU, Public Domain / CC0-1.0)
//
// Usage:
//   node scripts/data/build-showcase-packs.mjs --out <dir> [--base-url https://...] [--json]

import { resolve } from 'node:path'

import { buildAllShowcasePacks } from '../../server/showcases/showcase-installer.mjs'

function parseArgs(argv) {
  let outDir = null
  let baseUrl = null
  let json = false
  let help = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out' || arg === '-o') {
      outDir = argv[i + 1] ?? null
      i += 1
    } else if (arg.startsWith('--out=')) {
      outDir = arg.slice('--out='.length)
    } else if (arg === '--base-url') {
      baseUrl = argv[i + 1] ?? null
      i += 1
    } else if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length)
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--help' || arg === '-h') {
      help = true
    }
  }
  return { outDir, baseUrl, json, help }
}

const args = parseArgs(process.argv.slice(2))
if (args.help || !args.outDir) {
  process.stdout.write(
    'Usage: node scripts/data/build-showcase-packs.mjs --out <dir> [--base-url https://...] [--json]\n',
  )
  process.exit(args.help ? 0 : 1)
}

const result = await buildAllShowcasePacks(resolve(args.outDir), { baseUrl: args.baseUrl })
if (args.json) {
  process.stdout.write(`${JSON.stringify({
    ok: result.ok,
    outDir: result.outDir,
    catalogPath: result.catalogPath,
    catalogFormat: result.catalogFormat,
    packs: result.packs.map((pack) => ({
      id: pack.id,
      version: pack.version,
      title: pack.title,
      outDir: pack.outDir,
      totalBytes: pack.totalBytes,
      fileCount: pack.fileCount,
      artifactChecks: pack.artifactChecks,
    })),
  }, null, 2)}\n`)
} else {
  process.stdout.write(`Built ${result.packs.length} showcase packs into ${result.outDir}\n`)
  for (const pack of result.packs) {
    process.stdout.write(`  - ${pack.id} (${pack.fileCount} files, ${pack.totalBytes.toLocaleString('en-US')} bytes) -> ${pack.outDir}\n`)
  }
  process.stdout.write(`Catalog feed (${result.catalogFormat}): ${result.catalogPath}\n`)
}
