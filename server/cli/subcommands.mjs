#!/usr/bin/env node
// Unified subcommand router for `minnex-study` (`pack`, and optional `world` delegation).
// Exports `runStudySubcommand(argv, options)` returning `Promise<number | null>`:
//   - numeric exit code (0/1/2) when handled
//   - null when argv does not start with a registered subcommand
// Also runnable directly: `node server/cli/subcommands.mjs pack ...`

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runPackCli } from '../pack-tools/pack-cli.mjs'

/**
 * Routes `minnex-study` contributor subcommands (`pack`, and `world` when `../world-tools/world-cli.mjs` is present).
 *
 * @param {string[]} argv
 * @param {object} [options]
 * @returns {Promise<number | null>}
 */
export async function runStudySubcommand(argv = [], options = {}) {
  const args = Array.isArray(argv) ? argv : []
  const commandIndex = args.findIndex((token) => !token.startsWith('-'))
  if (commandIndex === -1) return null
  const command = args[commandIndex]
  const rest = [...args.slice(0, commandIndex), ...args.slice(commandIndex + 1)]

  if (command === 'pack') {
    return runPackCli(rest, options)
  }

  if (command === 'world') {
    let worldMod = null
    try {
      worldMod = await import('../world-tools/world-cli.mjs')
    } catch (error) {
      if (error?.code === 'ERR_MODULE_NOT_FOUND') {
        const stderr = options.stderr ?? process.stderr
        stderr.write('The `minnex-study world` command is not installed in this build yet.\n')
        return 1
      }
      throw error
    }
    const runner = worldMod.runWorldCli ?? worldMod.default
    if (typeof runner === 'function') {
      return runner(rest, options)
    }
    return 1
  }

  return null
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const exitCode = await runStudySubcommand(process.argv.slice(2))
  if (exitCode === null) {
    process.stdout.write('Usage: node server/cli/subcommands.mjs pack <init|ingest|extract|verify|preview|submit> ...\n')
    process.exitCode = 2
  } else {
    process.exitCode = exitCode
  }
}
