// Authoring SDK CLI for `minnex-study world <subcommand>`:
//   init | check | build | preview | import-azgaar
// Supports calm human-readable output and deterministic `--json` output.

import { importAzgaarFile } from './azgaar-importer.mjs'
import { buildWorldPack, previewWorldProject } from './world-builder.mjs'
import { checkWorldProject } from './world-checker.mjs'
import { initWorldProject } from './world-scaffold.mjs'

const WORLD_USAGE = `Usage: minnex-study world <command> [options]

Commands:
  init <dir>             Scaffold a new minnex.study-world/1 project (GeoJSON layers + lineage.json)
  check <dir>            Validate world.json, lineage.json, GeoJSON bounds, PMTiles, and portals
  build <dir>            Compile into a minnex.pack/1 bundle (--out <dir>, --install-local, --catalog)
  preview <dir>          Build and stage directly into Study's local-packs/ folder for live preview
  import-azgaar <file>   Convert an Azgaar .map or Full JSON export into a Study world pack

Init flags:
  --id <worldId>              Lowercase world slug
  --title <Title>             Human-readable world title
  --crs <crs>                 planar-bounds (default) or spherical-lonlat
  --eras "FA,SA,TA"           Comma-separated era short labels
  --multi-surface             Scaffold 3-surface hierarchy (planar chart + planet + 2-deck station)
  --trust-tier <tier>         local (default), publisher, or official

Build / Preview / Import flags:
  --out <pack-dir>            Output directory for compiled minnex.pack/1 bundle
  --project-out <dir>         (import-azgaar) Also write editable world.json + GeoJSON project dir
  --era <label>               (import-azgaar) Override calendar era label
  --era-short <short>         (import-azgaar) Override calendar era short label
  --year <int>                (import-azgaar) Override current year tick
  --scale <km>                (import-azgaar) Override distance scale in km per planar unit
  --install-local             Also install into <studyHome>/local-packs/<worldId>/
  --catalog                   Also emit a minnex.catalog/1 catalog.json feed
  --study-home <dir>          Override Study data folder for local installation
  --apps <dir>                Override Minnex apps discovery folder

Common flags:
  --json                      Emit deterministic JSON output
  --help, -h                  Show this help message
`

const VALUE_FLAGS = new Set([
  '--id',
  '--title',
  '--crs',
  '--eras',
  '--era',
  '--era-short',
  '--year',
  '--scale',
  '--trust-tier',
  '--out',
  '--project-out',
  '--study-home',
  '--apps',
  '--base-url',
])

function parseWorldArgs(argv) {
  const positionals = []
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (!token.startsWith('-')) {
      positionals.push(token)
      continue
    }
    if (token === '-h' || token === '--help') {
      flags.help = true
      continue
    }
    const eqIndex = token.indexOf('=')
    if (eqIndex !== -1) {
      flags[token.slice(0, eqIndex)] = token.slice(eqIndex + 1)
      continue
    }
    if (VALUE_FLAGS.has(token)) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${token}.`)
      flags[token] = argv[i + 1]
      i += 1
      continue
    }
    flags[token] = true
  }
  return { positionals, flags }
}

function writeJson(io, payload) {
  io.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
}

export async function runWorldCli(argv, options = {}) {
  const io = {
    stdout: options.stdout ?? process.stdout,
    stderr: options.stderr ?? process.stderr,
  }

  let parsed
  try {
    parsed = parseWorldArgs(argv)
  } catch (error) {
    io.stderr.write(`${error.message}\n`)
    return 2
  }

  const { positionals, flags } = parsed
  const subcommand = positionals[0]
  const json = Boolean(flags['--json'])

  if (!subcommand || subcommand === 'help' || flags.help) {
    io.stdout.write(WORLD_USAGE)
    return 0
  }

  const targetDir = positionals[1]
  if (!targetDir) {
    const targetKind = subcommand === 'import-azgaar' ? 'input file' : 'project directory'
    const usageArg = subcommand === 'import-azgaar' ? '<file.map|file.json>' : '<dir>'
    const message = `Missing ${targetKind}: minnex-study world ${subcommand} ${usageArg}`
    if (json) writeJson(io, { ok: false, error: message })
    else io.stderr.write(`${message}\n`)
    return 2
  }

  try {
    if (subcommand === 'init') {
      const result = await initWorldProject(targetDir, {
        id: flags['--id'],
        title: flags['--title'],
        crs: flags['--crs'],
        eras: flags['--eras'],
        multiSurface: Boolean(flags['--multi-surface']),
        trustTier: flags['--trust-tier'],
      })
      if (json) {
        writeJson(io, result)
      } else {
        io.stdout.write(`Scaffolded world project "${result.title}" (${result.worldId}) at ${result.dir}\n`)
        io.stdout.write(`  Surfaces: ${result.surfaceCount} (${result.crs})\n`)
        io.stdout.write(`  Eras:     ${result.eras.join(', ')}\n`)
        io.stdout.write(`  Files:    ${result.files.length} created\n`)
      }
      return 0
    }

    if (subcommand === 'check') {
      const result = await checkWorldProject(targetDir, {
        trustTier: flags['--trust-tier'],
      })
      if (json) {
        writeJson(io, result)
      } else if (result.valid) {
        io.stdout.write(`PASS: ${result.worldId} (${result.stats.surfaces} surface(s), ${result.stats.features} feature(s), ${result.stats.portals} portal(s), ${result.stats.realms} realm(s))\n`)
        for (const warn of result.warnings) {
          io.stderr.write(`  Warning [${warn.code}] ${warn.path}: ${warn.message}\n`)
        }
      } else {
        io.stderr.write(`FAIL: ${result.worldId ?? targetDir} (${result.errors.length} error(s))\n`)
        for (const err of result.errors) {
          io.stderr.write(`  - [${err.code}] ${err.path}: ${err.message}\n`)
        }
      }
      return result.valid ? 0 : 1
    }

    if (subcommand === 'build') {
      const outDir = flags['--out']
      const installLocal = Boolean(flags['--install-local'])
      if (!outDir && !installLocal) {
        const message = 'Specify --out <pack-dir> and/or --install-local for `minnex-study world build`.'
        if (json) writeJson(io, { ok: false, error: message })
        else io.stderr.write(`${message}\n`)
        return 2
      }
      const result = await buildWorldPack(targetDir, {
        outDir,
        installLocal,
        studyHome: flags['--study-home'],
        includeCatalog: Boolean(flags['--catalog']),
        trustTier: flags['--trust-tier'],
        baseUrl: flags['--base-url'],
      })
      if (json) {
        writeJson(io, result)
      } else if (!result.ok) {
        io.stderr.write(`Build refused for ${targetDir} (${result.errors.length} error(s)):\n`)
        for (const err of result.errors) {
          io.stderr.write(`  - [${err.code}] ${err.path}: ${err.message}\n`)
        }
      } else {
        io.stdout.write(`Built world pack "${result.title}" (${result.worldId} v${result.version})\n`)
        if (result.outDir) io.stdout.write(`  Bundle:    ${result.outDir}\n`)
        if (result.installDir) io.stdout.write(`  Installed: ${result.installDir}\n`)
        io.stdout.write(`  Files:     ${result.files.length} compiled with SHA-256 checksums\n`)
      }
      return result.ok ? 0 : 1
    }

    if (subcommand === 'preview') {
      const result = await previewWorldProject(targetDir, {
        studyHome: flags['--study-home'],
        appsDir: flags['--apps'],
        trustTier: flags['--trust-tier'],
      })
      if (json) {
        writeJson(io, result)
      } else if (!result.ok) {
        io.stderr.write(`Preview refused for ${targetDir} (${result.errors.length} error(s)):\n`)
        for (const err of result.errors) {
          io.stderr.write(`  - [${err.code}] ${err.path}: ${err.message}\n`)
        }
      } else {
        io.stdout.write(`Staged world "${result.worldId}" into ${result.installDir}\n`)
        if (result.runningUrl) {
          io.stdout.write(`Open in running Minnex Study: ${result.runningUrl}\n`)
        } else {
          io.stdout.write('Start Minnex Study (`minnex-study open`) and select the world in Atlas.\n')
        }
      }
      return result.ok ? 0 : 1
    }

    if (subcommand === 'import-azgaar') {
      const outDir = flags['--out']
      const projectOutDir = flags['--project-out']
      const installLocal = Boolean(flags['--install-local'])
      if (!outDir && !installLocal && !projectOutDir) {
        const message = 'Specify --out <pack-dir> and/or --install-local for `minnex-study world import-azgaar`.'
        if (json) writeJson(io, { ok: false, error: message })
        else io.stderr.write(`${message}\n`)
        return 2
      }
      const parsedYear = flags['--year'] !== undefined ? Number.parseInt(flags['--year'], 10) : undefined
      if (flags['--year'] !== undefined && !Number.isSafeInteger(parsedYear)) {
        const message = '--year must be an integer.'
        if (json) writeJson(io, { ok: false, error: message })
        else io.stderr.write(`${message}\n`)
        return 2
      }
      const parsedScale = flags['--scale'] !== undefined ? Number(flags['--scale']) : undefined
      if (flags['--scale'] !== undefined && (!Number.isFinite(parsedScale) || parsedScale <= 0)) {
        const message = '--scale must be a positive number (km per planar unit).'
        if (json) writeJson(io, { ok: false, error: message })
        else io.stderr.write(`${message}\n`)
        return 2
      }
      const result = await importAzgaarFile(targetDir, {
        id: flags['--id'],
        title: flags['--title'],
        era: flags['--era'],
        eraShort: flags['--era-short'],
        year: parsedYear,
        scale: parsedScale,
        outDir,
        projectOutDir,
        installLocal,
        studyHome: flags['--study-home'],
        includeCatalog: Boolean(flags['--catalog']),
        trustTier: flags['--trust-tier'] ?? 'local',
      })
      if (json) {
        writeJson(io, result)
      } else {
        io.stdout.write(`Imported Azgaar world "${result.title}" (${result.worldId})\n`)
        io.stdout.write(`  Counts:    ${result.counts.states} realm(s), ${result.counts.burgs} city/cities, ${result.counts.rivers} river(s), ${result.counts.routes} route(s), ${result.counts.markers + result.counts.peaks} landmark(s)\n`)
        io.stdout.write(`  Calendar:  ${result.world.year} ${result.world.eraShort} (${result.world.era})\n`)
        if (result.outDir) io.stdout.write(`  Bundle:    ${result.outDir}\n`)
        if (result.installDir) io.stdout.write(`  Installed: ${result.installDir}\n`)
        io.stdout.write(`  Files:     ${result.files.length} compiled with SHA-256 checksums\n`)
      }
      return 0
    }

    const unknown = `Unknown world command "${subcommand}". Run \`minnex-study world --help\`.`
    if (json) writeJson(io, { ok: false, error: unknown })
    else io.stderr.write(`${unknown}\n`)
    return 2
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (json) writeJson(io, { ok: false, error: message })
    else io.stderr.write(`Error: ${message}\n`)
    return 1
  }
}
