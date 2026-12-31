#!/usr/bin/env node
// CLI for evaluating Minnex Study corpus suggestion issues (GitHub Issue Form markdown or JSON).
//
// Usage:
//   node scripts/catalog/intake-check.mjs --issue-body-file <path> [--reference-year 2026] [--online]
//   node scripts/catalog/intake-check.mjs --json-file <path> [--json]
//   cat issue.md | node scripts/catalog/intake-check.mjs --stdin --json

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { evaluateCorpusIntake } from '../../server/contracts/corpus-license-intake.mjs'

function parseArgs(argv) {
  const args = {
    issueBodyFile: null,
    jsonFile: null,
    stdin: false,
    online: false,
    json: false,
    failOnReview: false,
    referenceYear: null,
    outputJson: null,
    outputComment: null,
    githubOutput: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--issue-body-file') args.issueBodyFile = argv[++i]
    else if (token === '--json-file') args.jsonFile = argv[++i]
    else if (token === '--stdin') args.stdin = true
    else if (token === '--online') args.online = true
    else if (token === '--json') args.json = true
    else if (token === '--fail-on-review') args.failOnReview = true
    else if (token === '--reference-year') args.referenceYear = Number(argv[++i])
    else if (token === '--output-json') args.outputJson = argv[++i]
    else if (token === '--output-comment') args.outputComment = argv[++i]
    else if (token === '--github-output') args.githubOutput = argv[++i]
    else if (token === '--help' || token === '-h') args.help = true
    else throw new Error(`Unknown argument: ${token}`)
  }
  return args
}

function readInputPayload(args) {
  if (args.jsonFile) {
    return JSON.parse(readFileSync(args.jsonFile, 'utf8'))
  }
  if (args.issueBodyFile) {
    return readFileSync(args.issueBodyFile, 'utf8')
  }
  if (args.stdin) {
    return readFileSync(0, 'utf8')
  }
  throw new Error('Provide one of --issue-body-file <path>, --json-file <path>, or --stdin.')
}

function writeGithubOutputs(filePath, report) {
  const lines = [
    `decision=${report.decision}`,
    `duplicate=${report.duplicate.found ? 'true' : 'false'}`,
    `labels_json=${JSON.stringify(report.labels)}`,
    `labels_csv=${report.labels.join(',')}`,
  ]
  appendFileSync(filePath, `${lines.join('\n')}\n`, 'utf8')
}

export async function runIntakeCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    io.stderr.write(`${error.message}\n`)
    return 2
  }
  if (args.help) {
    io.stdout.write(
      'Usage: node scripts/catalog/intake-check.mjs (--issue-body-file <file> | --json-file <file> | --stdin) [--reference-year YYYY] [--online] [--json] [--output-json <file>] [--output-comment <file>] [--github-output <file>] [--fail-on-review]\n',
    )
    return 0
  }

  let payload
  try {
    payload = readInputPayload(args)
  } catch (error) {
    io.stderr.write(`Could not read intake input: ${error.message}\n`)
    return 2
  }

  const options = {
    onlineCheck: args.online,
    ...(Number.isInteger(args.referenceYear) ? { referenceYear: args.referenceYear } : {}),
  }
  const report = await evaluateCorpusIntake(payload, options)

  if (args.outputJson) {
    writeFileSync(args.outputJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
  if (args.outputComment) {
    writeFileSync(args.outputComment, report.commentMarkdown, 'utf8')
  }
  if (args.githubOutput) {
    writeGithubOutputs(args.githubOutput, report)
  }

  if (args.json) {
    io.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    io.stdout.write(`${report.commentMarkdown}\nLabels: ${report.labels.join(', ')}\n`)
  }

  if (args.failOnReview && (report.decision !== 'auto-ok' || report.duplicate.found)) {
    return 1
  }
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = await runIntakeCli(process.argv.slice(2))
}
