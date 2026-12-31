// Minimal fallback for `minnex-study pack` and `minnex-study world` subcommands when
// `server/cli/subcommands.mjs` is not installed in this checkout.

export async function runStudySubcommand(argv) {
  const command = argv.find((arg) => !arg.startsWith('-'))
  if (command !== 'pack' && command !== 'world') return null
  process.stderr.write(`The "${command}" subcommand suite is not installed in this checkout.\n`)
  return 2
}
