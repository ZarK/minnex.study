// Converts the name packs of format memex.work-names/1, as a git revision holds them in
// server/corpus/work-names/, to format memex.work-names/2 in reviewed-sources/work-names/.
//
//   node scripts/data/convert-work-names-v1.mjs <git revision>
//
// The conversion adds what a v1 pack did not record: the rights and attribution of every data source
// its places and identities come from, the model it was checked with, and its build date (the date of
// the last commit that changed the v1 file). A v1 pack was never measured against an independent
// reading, so its quality block says "not measured"; a rebuilt pack replaces it. No name, form, count,
// identity or location is changed, and nothing is added.
//
// Run scripts/data/pin-work-names.mjs afterwards to pin the converted packs in the catalog.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const revision = process.argv[2]
if (!revision) {
  console.error('Usage: convert-work-names-v1.mjs <git revision>')
  process.exit(2)
}

const { NAME_PACK_BUILDER, NAME_PACK_FORMAT, NOT_MEASURED, validatePack } = await import(new URL('../../server/corpus/work-names.mjs', import.meta.url))
const { dataSourceOfFeature, packDataSources } = await import(new URL('./name-data-sources.mjs', import.meta.url))

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// The data sources a v1 pack drew on, as the world map and Wikidata that were installed or read then.
function dataIdOf(featureId) {
  const id = dataSourceOfFeature(featureId)
  if (!id) throw new Error(`No data source is known for the map entry ${featureId}.`)
  return id
}

function convertPerson(person) {
  return {
    key: person.key,
    label: person.label,
    matchNames: person.matchNames,
    ...(person.notNames ? { notNames: person.notNames } : {}),
    count: person.count,
    kind: 'person',
    ...(person.qid ? { identity: { qid: person.qid } } : {}),
    confidence: person.qid ? 'medium' : 'none',
    rule: person.qid ? person.identityCheck.how : 'named in the text',
  }
}

function convertPlace(place) {
  if (place.point && !place.featureId) throw new Error(`${place.label} has a point and no map entry.`)
  return {
    key: place.key,
    label: place.label,
    matchNames: place.matchNames,
    ...(place.notNames ? { notNames: place.notNames } : {}),
    count: place.count,
    kind: 'place',
    ...(place.point ? { point: { lon: place.point[0], lat: place.point[1], featureId: place.featureId, source: dataIdOf(place.featureId) } } : {}),
    ...(place.approximate ? { approximate: true } : {}),
    confidence: place.confidence,
    rule: place.rule,
  }
}

export function convertPack(v1, builtAt) {
  if (v1.format !== 'memex.work-names/1') throw new Error(`${v1.workId} is not a v1 pack.`)
  const people = v1.people.map(convertPerson)
  const places = v1.places.map(convertPlace)
  const used = new Set(places.flatMap((place) => (place.point ? [place.point.source] : [])))
  if (people.some((person) => person.identity)) used.add('wikidata')
  const data = packDataSources(used, builtAt)
  return {
    format: NAME_PACK_FORMAT,
    workId: v1.workId,
    editionId: v1.editionId,
    builder: NAME_PACK_BUILDER,
    convertedFrom: { format: v1.format, builder: { id: v1.method.id, version: v1.method.version } },
    model: { id: v1.method.kindCheck.model, via: 'Memex Node' },
    data,
    builtAt,
    setting: v1.setting,
    counts: {
      people: people.length,
      places: places.length,
      events: 0,
      groups: 0,
      identified: people.filter((person) => person.identity).length,
      located: places.filter((place) => place.point).length,
    },
    quality: NOT_MEASURED,
    people,
    places,
    events: [],
    groups: [],
    removed: v1.removed.map((entry) => ({ label: entry.label, kind: entry.kind, ...(entry.from ? { from: entry.from } : {}) })),
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folder = 'server/corpus/work-names'
  const files = git('ls-tree', '--name-only', `${revision}:${folder}`).split('\n').filter((name) => name.endsWith('.json') && !name.startsWith('_'))
  const out = join(root, 'reviewed-sources', 'work-names')
  mkdirSync(out, { recursive: true })
  for (const file of files) {
    const v1 = JSON.parse(git('show', `${revision}:${folder}/${file}`))
    const builtAt = git('log', '-1', '--format=%cs', revision, '--', `${folder}/${file}`).trim()
    const pack = convertPack(v1, builtAt)
    const problems = validatePack(pack)
    if (problems.length > 0) throw new Error(`${pack.workId}: ${problems.join('; ')}`)
    writeFileSync(join(out, `${pack.workId}.names.json`), `${JSON.stringify(pack, null, 1)}\n`)
    console.log(`${pack.workId}: ${pack.counts.people} people, ${pack.counts.places} places (${pack.counts.located} located), data ${pack.data.map((source) => source.id).join(', ')}`)
  }
}
