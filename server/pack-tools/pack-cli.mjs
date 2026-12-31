// Contributor CLI for `minnex-study pack <subcommand>`:
//   init | ingest | extract | verify | preview | submit
// Supports both calm human-readable output and deterministic `--json` output.

import {
  extractPackWorkspace,
  ingestPackWorkspace,
  initPackWorkspace,
  previewPackWorkspace,
  verifyPackWorkspace,
} from './pack-workspace.mjs'
import { submitPackBundle } from './pr-bundle.mjs'

const PACK_USAGE = `Usage: minnex-study pack <command> [options]

Commands:
  init <dir>     Run licensing pre-check and scaffold a pack workspace
  ingest <dir>   Parse an EPUB, TXT, MD, HTML, TEI XML, or USFM file into normalized chapters
  extract <dir>  Auto-discover a local LLM and extract zero-excerpt people, places, and relations
  verify <dir>   Validate manifests, checksums, zero-excerpt rules, and quality thresholds
  preview <dir>  Install a local preview into Study's local-packs/ folder
  submit <dir>   Export a zero-prose GitHub PR bundle (--out <bundle-dir>)

Common flags:
  --json         Emit deterministic JSON output
  --help, -h     Show this help message
`

const VALUE_FLAGS = new Set([
  '--world',
  '--title',
  '--work-id',
  '--author',
  '--author-died',
  '--translator',
  '--translator-died',
  '--language',
  '--category',
  '--summary',
  '--source-url',
  '--rights-proof-url',
  '--license',
  '--start-year',
  '--end-year',
  '--input',
  '--url',
  '--model',
  '--concurrency',
  '--apps',
  '--study-home',
  '--out',
  '--reference-year',
])

function parsePackArgs(argv) {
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
      const key = token.slice(0, eqIndex)
      const value = token.slice(eqIndex + 1)
      flags[key] = value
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

function formatProgressLine(progress) {
  const pct = progress.totalPassages > 0
    ? Math.round((progress.completedPassages / progress.totalPassages) * 100)
    : 100
  const eta = Number.isFinite(progress.etaSeconds) ? ` · ETA ${progress.etaSeconds}s` : ''
  return `[${progress.phase}] ${progress.completedPassages}/${progress.totalPassages} passages (${pct}%) · ${progress.foundPeople} people, ${progress.foundPlaces} places, ${progress.foundRelations} relations${eta}`
}

export async function runPackCli(argv, options = {}) {
  const io = {
    stdout: options.stdout ?? process.stdout,
    stderr: options.stderr ?? process.stderr,
  }

  let parsed
  try {
    parsed = parsePackArgs(argv)
  } catch (error) {
    io.stderr.write(`${error.message}\n`)
    return 2
  }

  const { positionals, flags } = parsed
  const subcommand = positionals[0]
  const json = Boolean(flags['--json'])

  if (!subcommand || subcommand === 'help' || (flags.help && !subcommand)) {
    io.stdout.write(PACK_USAGE)
    return 0
  }

  if (flags.help) {
    io.stdout.write(PACK_USAGE)
    return 0
  }

  const targetDir = positionals[1]
  if (!targetDir) {
    const message = `Missing workspace directory: minnex-study pack ${subcommand} <dir>`
    if (json) writeJson(io, { ok: false, error: message })
    else io.stderr.write(`${message}\n`)
    return 2
  }

  try {
    if (subcommand === 'init') {
      const result = await initPackWorkspace(targetDir, {
        world: flags['--world'],
        title: flags['--title'],
        workId: flags['--work-id'],
        author: flags['--author'],
        authorDied: flags['--author-died'],
        translator: flags['--translator'],
        translatorDied: flags['--translator-died'],
        language: flags['--language'],
        category: flags['--category'],
        summary: flags['--summary'],
        sourceUrl: flags['--source-url'],
        rightsProofUrl: flags['--rights-proof-url'],
        license: flags['--license'],
        startYear: flags['--start-year'],
        endYear: flags['--end-year'],
        local: Boolean(flags['--local']),
        fetchSource: Boolean(flags['--fetch']),
        noFetch: Boolean(flags['--no-fetch']),
        allowDuplicate: Boolean(flags['--allow-duplicate']),
        referenceYear: flags['--reference-year'] ? Number.parseInt(String(flags['--reference-year']), 10) : undefined,
        fetchImpl: options.fetchImpl,
        lookupImpl: options.lookupImpl,
      })

      if (json) {
        writeJson(io, result)
      } else if (!result.ok) {
        io.stderr.write(`Pack initialization refused for "${result.workId}":\n`)
        for (const err of result.errors) io.stderr.write(`  - ${err}\n`)
        if (result.hint) io.stderr.write(`Hint: ${result.hint}\n`)
      } else {
        io.stdout.write(`Initialized ${result.trustTier} pack workspace at ${result.dir}\n`)
        io.stdout.write(`  Work ID:  ${result.workId}\n`)
        io.stdout.write(`  World:    ${result.worldId}\n`)
        io.stdout.write(`  License:  ${result.license.spdx}\n`)
        if (result.sourceSha256) io.stdout.write(`  Source:   ${result.sourceFilename} (sha256:${result.sourceSha256.slice(0, 12)}…)\n`)
        for (const warn of result.warnings ?? []) io.stderr.write(`Warning: ${warn}\n`)
      }
      return result.ok ? 0 : 1
    }

    if (subcommand === 'ingest') {
      const result = await ingestPackWorkspace(targetDir, {
        input: flags['--input'],
        title: flags['--title'],
        author: flags['--author'],
        language: flags['--language'],
        category: flags['--category'],
        world: flags['--world'],
        summary: flags['--summary'],
      })

      if (json) {
        writeJson(io, result)
      } else {
        io.stdout.write(`Ingested ${result.filename} (${result.sourceFormat}) into ${result.dir}\n`)
        io.stdout.write(`  Chapters:  ${result.totals.totalChapters} (${result.totals.narrativeChapters} narrative)\n`)
        io.stdout.write(`  Units:     ${result.totals.totalUnits} paragraphs (${result.totals.words.toLocaleString('en-US')} words)\n`)
        io.stdout.write(`  SHA-256:   ${result.sourceSha256}\n`)
        if (result.skippedParatext.length > 0) {
          io.stdout.write(`  Paratext:  ${result.skippedParatext.length} section(s) marked as paratext (${result.skippedParatext.map((s) => s.title).join(', ')})\n`)
        } else {
          io.stdout.write('  Paratext:  none detected\n')
        }
      }
      return 0
    }

    if (subcommand === 'extract') {
      let lastLine = ''
      const result = await extractPackWorkspace(targetDir, {
        url: flags['--url'],
        model: flags['--model'],
        concurrency: flags['--concurrency'] ? Number.parseInt(String(flags['--concurrency']), 10) : 2,
        resume: !flags['--no-resume'],
        runQualityCheck: !flags['--no-quality-check'],
        appsDir: flags['--apps'],
        fetchImpl: options.fetchImpl,
        env: options.env,
        onProgress: json
          ? null
          : (progress) => {
              const line = formatProgressLine(progress)
              if (line !== lastLine) {
                io.stderr.write(`${line}\n`)
                lastLine = line
              }
            },
      })

      if (json) {
        writeJson(io, result)
      } else if (!result.ok) {
        for (const err of result.errors ?? []) io.stderr.write(`Error: ${err}\n`)
        if (result.hint) io.stderr.write(`Hint: ${result.hint}\n`)
      } else {
        io.stdout.write(`Extracted ${result.namesFile} using ${result.backend.label} (${result.backend.model})\n`)
        io.stdout.write(`  People:     ${result.counts.people}\n`)
        io.stdout.write(`  Places:     ${result.counts.places} (${result.counts.located ?? 0} located)\n`)
        io.stdout.write(`  Events:     ${result.counts.events}\n`)
        io.stdout.write(`  Groups:     ${result.counts.groups}\n`)
        io.stdout.write(`  Relations:  ${result.counts.relations ?? 0}\n`)
        io.stdout.write(`  Quality:    coverage ${((result.quality.coverage ?? 0) * 100).toFixed(1)}%, correctness ${((result.quality.correctness ?? 0) * 100).toFixed(1)}%\n`)
      }
      return result.ok ? 0 : 1
    }

    if (subcommand === 'verify') {
      const result = await verifyPackWorkspace(targetDir, {
        strictPublic: Boolean(flags['--strict-public']),
        referenceYear: flags['--reference-year'] ? Number.parseInt(String(flags['--reference-year']), 10) : undefined,
      })

      if (json) {
        writeJson(io, result)
      } else if (result.valid) {
        io.stdout.write(`PASS: ${result.workId} (${result.trustTier}${result.strictPublic ? ', strict-public' : ''})\n`)
        io.stdout.write(`  Files verified: ${result.stats.filesChecked}\n`)
        if (result.stats.counts) {
          io.stdout.write(`  Entities: ${result.stats.counts.people} people, ${result.stats.counts.places} places, ${result.stats.counts.relations ?? 0} relations\n`)
        }
      } else {
        io.stderr.write(`FAIL: ${result.workId ?? targetDir} (${result.errors.length} error(s))\n`)
        for (const err of result.errors) {
          io.stderr.write(`  - [${err.code}] ${err.path}: ${err.message}\n`)
        }
      }
      return result.valid ? 0 : 1
    }

    if (subcommand === 'preview') {
      const result = await previewPackWorkspace(targetDir, {
        studyHome: flags['--study-home'],
        appsDir: flags['--apps'],
      })

      if (json) {
        writeJson(io, result)
      } else {
        io.stdout.write(`Staged preview pack "${result.packId}" into ${result.installDir}\n`)
        if (result.runningUrl) {
          io.stdout.write(`Open in running Minnex Study: ${result.runningUrl}\n`)
        } else {
          io.stdout.write('Start Minnex Study (`minnex-study open`) and open the book from Library -> On this device.\n')
        }
      }
      return 0
    }

    if (subcommand === 'submit') {
      const outDir = flags['--out']
      if (!outDir) {
        const message = 'Missing required flag: --out <bundle-dir>'
        if (json) writeJson(io, { ok: false, error: message })
        else io.stderr.write(`${message}\n`)
        return 2
      }
      const result = await submitPackBundle(targetDir, {
        outDir,
        referenceYear: flags['--reference-year'] ? Number.parseInt(String(flags['--reference-year']), 10) : undefined,
      })

      if (json) {
        writeJson(io, result)
      } else if (!result.ok) {
        io.stderr.write(`Submission refused for ${targetDir}:\n`)
        for (const err of result.errors ?? []) {
          io.stderr.write(`  - [${err.code}] ${err.path}: ${err.message}\n`)
          if (err.hint) io.stderr.write(`    Hint: ${err.hint}\n`)
        }
      } else {
        io.stdout.write(`Exported zero-prose PR bundle to ${result.bundleDir}\n`)
        io.stdout.write(`  Files: ${result.files.join(', ')}\n`)
        io.stdout.write(`  Upstream SHA-256: ${result.upstream.sha256}\n`)
      }
      return result.ok ? 0 : 1
    }

    const unknown = `Unknown pack command "${subcommand}". Run \`minnex-study pack --help\`.`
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
