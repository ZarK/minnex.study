#!/usr/bin/env node
// Automated PR bundle verifier for `Minnexapp/study-catalog` submissions.
//
// Usage:
//   node scripts/catalog/verify-pr-bundle.mjs <bundle-dir> [--verify-upstream] [--json]
//     [--output-markdown <file>] [--output-json <file>] [--github-output <file>] [--reference-year YYYY]

import { appendFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { verifyPrBundle } from '../../server/pack-tools/pr-bundle.mjs'

function parseArgs(argv) {
  const args = {
    bundleDir: null,
    verifyUpstream: false,
    json: false,
    outputMarkdown: null,
    outputJson: null,
    githubOutput: null,
    referenceYear: null,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--bundle') args.bundleDir = argv[++i]
    else if (token === '--verify-upstream') args.verifyUpstream = true
    else if (token === '--json') args.json = true
    else if (token === '--output-markdown') args.outputMarkdown = argv[++i]
    else if (token === '--output-json') args.outputJson = argv[++i]
    else if (token === '--github-output') args.githubOutput = argv[++i]
    else if (token === '--reference-year') args.referenceYear = Number.parseInt(argv[++i], 10)
    else if (token === '--help' || token === '-h') args.help = true
    else if (!token.startsWith('-') && !args.bundleDir) args.bundleDir = token
    else throw new Error(`Unknown argument: ${token}`)
  }
  return args
}

export async function runVerifyPrBundleCli(argv, io = { stdout: process.stdout, stderr: process.stderr }, options = {}) {
  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    io.stderr.write(`${error.message}\n`)
    return 2
  }
  if (args.help) {
    io.stdout.write(
      'Usage: node scripts/catalog/verify-pr-bundle.mjs <bundle-dir> [--verify-upstream] [--json] [--output-markdown <file>] [--output-json <file>] [--github-output <file>] [--reference-year YYYY]\n',
    )
    return 0
  }
  if (!args.bundleDir) {
    io.stderr.write('Provide a PR bundle directory path.\n')
    return 2
  }

  const report = await verifyPrBundle(args.bundleDir, {
    verifyUpstream: args.verifyUpstream,
    ...(Number.isInteger(args.referenceYear) ? { referenceYear: args.referenceYear } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.lookupImpl ? { lookupImpl: options.lookupImpl } : {}),
  })

  if (args.outputJson) {
    writeFileSync(args.outputJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  if (args.outputMarkdown) {
    writeFileSync(args.outputMarkdown, report.markdown, 'utf8')
  }
  if (args.githubOutput) {
    const lines = [
      `valid=${report.valid ? 'true' : 'false'}`,
      `work_id=${report.workId ?? ''}`,
      `error_count=${report.errors.length}`,
    ]
    appendFileSync(args.githubOutput, `${lines.join('\n')}\n`, 'utf8')
  }

  if (args.json) {
    io.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    io.stdout.write(report.markdown)
  }

  return report.valid ? 0 : 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = await runVerifyPrBundleCli(process.argv.slice(2))
}
