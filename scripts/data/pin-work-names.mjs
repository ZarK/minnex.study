// Pins the reviewed names packs in reviewed-sources/work-names/ for the catalog: their byte size, SHA-256,
// entry counts, and the rights, credit and licence each one adds to its corpus resource. Every pack is
// validated first; one that is not whole stops the run.
//
//   node scripts/data/pin-work-names.mjs [--release YYYY-MM-DD]
//
// The release date names the public release the packs are published under
// (https://github.com/minnexapp/study-packs/releases/download/names-<date>/<workId>.names.json).
// Writes server/corpus/work-name-pins.mjs. Then it runs scripts/data/export-work-names-standards.mjs, which
// exports and validates the TEI and Linked Places Format file of every pack into the same folder, and records
// the bytes and SHA-256 of both files (`tei`, `lpf`) next to the pack's own pin. A pack whose files are missing
// or not valid stops the run, and the pins file is left as it was. Study reads only the JSON pack; the file pins
// are for the release check and for listing.

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const { NAME_PACK_LISTS, validatePack } = await import(new URL('../../server/corpus/work-names.mjs', import.meta.url))

// The licence and the short name of each data source a pack may credit. A source not listed here stops the
// run, so a new source is never pinned without its licence.
export const LICENSES = {
  'CC BY 4.0': 'CC-BY-4.0',
  'CC BY 3.0': 'CC-BY-3.0',
  'CC0 1.0': 'CC0-1.0',
  'Public domain': 'LicenseRef-Public-Domain',
}
export const SHORT_NAMES = {
  'reba-cities': 'Reba, Reitsma and Seto (2016)',
  'natural-earth-countries': 'Natural Earth',
  'natural-earth-places': 'Natural Earth',
  pleiades: 'Pleiades',
  wikidata: 'Wikidata',
}

const listed = (names) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

export function pinOf(file) {
  const bytes = readFileSync(file)
  const pack = JSON.parse(bytes.toString('utf8'))
  const problems = validatePack(pack)
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}`)
  const sources = pack.data.map((source) => {
    const license = LICENSES[source.rights]
    const name = SHORT_NAMES[source.id]
    if (!license || !name) throw new Error(`${pack.workId}: no licence or short name is known for the data source ${source.id} (${source.rights}).`)
    return { ...source, license, name }
  })
  // One credit per source name and licence, in the order the pack lists them.
  const credited = [...new Set(sources.map((source) => `${source.name} (${source.rights === 'Public domain' ? 'public domain' : source.rights})`))]
  const rights = sources.length === 0
    ? 'Prepared by Minnex from the text and holds no text of the book.'
    : `Prepared by Minnex from the text and holds no text of the book; its locations and identities come from ${listed(credited)}.`
  const attribution = sources.length === 0 ? '' : `People and places: ${[...new Set(sources.map((source) => source.attribution))].join(' ')}`
  return {
    workId: pack.workId,
    editionId: pack.editionId,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, pack[list].length])),
    license: [...new Set(sources.map((source) => source.license))].join(' AND '),
    rights,
    attribution,
  }
}

/** Pins every reviewed pack for the release of that date and writes server/corpus/work-name-pins.mjs. */
export function pinWorkNames(release) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(release ?? '')) throw new Error('The release is a date, YYYY-MM-DD.')
  const folder = join(root, 'reviewed-sources', 'work-names')
  const pins = readdirSync(folder).filter((name) => name.endsWith('.names.json')).sort().map((name) => {
    const pin = pinOf(join(folder, name))
    if (name !== `${pin.workId}.names.json`) throw new Error(`${name} holds the pack of ${pin.workId}.`)
    return pin
  })
  const pinsFile = join(root, 'server', 'corpus', 'work-name-pins.mjs')
  const before = readFileSync(pinsFile, 'utf8')
  const write = (list) => {
    const body = list.map(({ workId, ...pin }) => `  ${JSON.stringify(workId)}: ${JSON.stringify(pin)},`).join('\n')
    writeFileSync(pinsFile, `// The names packs of the corpus, pinned for the catalog from the reviewed copies in reviewed-sources/work-names/
// by scripts/data/pin-work-names.mjs. Regenerate with that script; do not edit by hand.
// \`tei\` and \`lpf\` pin the standard-format files released next to each pack (TEI P5 and Linked Places Format).

export const WORK_NAMES_RELEASE = ${JSON.stringify(`names-${release}`)}

export const WORK_NAME_PINS = Object.freeze({
${body}
})
`)
  }
  try {
    // The export reads the pack pins, so they are written first; it is a separate process so it sees them.
    write(pins)
    execFileSync(process.execPath, [join(root, 'scripts', 'data', 'export-work-names-standards.mjs')], { stdio: 'inherit' })
    const withFiles = pins.map((pin) => ({ ...pin, tei: filePin(join(folder, `${pin.workId}.names.tei.xml`)), lpf: filePin(join(folder, `${pin.workId}.places.lpf.json`)) }))
    write(withFiles)
    return withFiles
  } catch (error) {
    writeFileSync(pinsFile, before)
    throw error
  }
}

function filePin(file) {
  if (!existsSync(file)) throw new Error(`${file} is missing.`)
  const bytes = readFileSync(file)
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const releaseFlag = process.argv.indexOf('--release')
  const release = releaseFlag > 0 ? process.argv[releaseFlag + 1] : new Date().toISOString().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(release ?? '')) {
    console.error('Usage: pin-work-names.mjs [--release YYYY-MM-DD]')
    process.exit(2)
  }
  console.log(`${pinWorkNames(release).length} packs pinned for release names-${release}`)
}
