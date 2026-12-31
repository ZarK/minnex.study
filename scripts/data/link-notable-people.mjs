#!/usr/bin/env node
// Links the people a Work's name pack holds to notable people of Wikidata (CC0), for the people the
// Lineage records do not hold (generals, writers, artists, ministers). Build time only.
//
//   node scripts/data/link-notable-people.mjs <workId> --packs <folder> --apps <Node apps folder> --url <backend url> --model <id> --cache <file> --wikidata-cache <file>
//
// Run it after identify-work-people.mjs, which starts every pack from its names alone. The checks, in order:
// Wikidata knows a human who is described in many Wikipedias, whose label holds the printed name as whole
// words, whose life reaches into the book's years, and no other such human answers to the name
// (server/corpus/name-identity.mjs); then a model reads up to three excerpts and says it is that person.
// The people linked are written to server/corpus/notable-people.json with their life, a one-line
// description and the Wikipedia and Wikidata pages, as Wikidata gives them.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const workId = args.find((arg) => !arg.startsWith('--'))
const option = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined)
for (const required of ['packs', 'apps', 'url', 'model', 'cache', 'wikidata-cache']) if (!option(required)) { console.error(`Missing --${required}`); process.exit(2) }

const { readWorkUnits } = await import(pathToFileURL(join(root, 'scripts/data/work-text.mjs')))
const { chat, nodeEndpoint, routeChat } = await import(pathToFileURL(join(root, 'scripts/data/memex-node-chat.mjs')))
const { sameCheck } = await import(pathToFileURL(join(root, 'scripts/data/identity-check.mjs')))
const { notableCandidate, MIN_NOTABLE_SITELINKS } = await import(pathToFileURL(join(root, 'server/corpus/name-identity.mjs')))
const { mineNames } = await import(pathToFileURL(join(root, 'server/corpus/name-mining.mjs')))
const { releaseResourceCatalog } = await import(pathToFileURL(join(root, 'server/resource-catalog.mjs')))

const packFile = join(root, 'server/corpus/work-names', `${workId}.json`)
const notableFile = join(root, 'server/corpus/notable-people.json')
const pack = JSON.parse(readFileSync(packFile, 'utf8'))
const shelf = releaseResourceCatalog.find((entry) => entry.validator?.workId === workId)?.shelf
const units = await readWorkUnits(root, workId, option('packs'))

// Wikidata, one request at a time, each answer kept for the next run.
const wikidataCachePath = option('wikidata-cache')
const wikidataCache = existsSync(wikidataCachePath) ? JSON.parse(readFileSync(wikidataCachePath, 'utf8')) : {}
const ask = async (url) => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url, { headers: { 'user-agent': 'OfflineCorpusBuilder/1.0 (local, one request at a time)' } })
    if (response.status === 429 || response.status >= 500) { await new Promise((resolve) => setTimeout(resolve, Math.max(Number(response.headers.get('retry-after') ?? 0) * 1000, 6000 * (attempt + 1)))); continue }
    if (!response.ok) throw new Error(`Wikidata answered ${response.status}`)
    const answer = await response.json()
    if (/busy/u.test(answer.error?.code ?? '')) { await new Promise((resolve) => setTimeout(resolve, 10000 * (attempt + 1))); continue }
    if (answer.error) throw new Error(`Wikidata answered ${answer.error.code ?? 'an error'}`)
    return answer
  }
  throw new Error('Wikidata kept throttling')
}
const yearOf = (claims) => {
  const value = claims?.[0]?.mainsnak?.datavalue?.value
  const match = value?.time?.match(/^([+-])(\d+)-/u)
  if (!match || (value.precision ?? 9) < 9) return undefined
  return match[1] === '-' ? 1 - Number(match[2]) : Number(match[2])
}
// Wikidata is asked in two steps so that few requests are made: one search per printed form for the ids of
// humans that match it, then the descriptions of all those ids together, fifty to a request.
const searchCache = (wikidataCache.search ??= {})
const itemCache = (wikidataCache.items ??= {})
// An earlier run kept one answer per form: those answers are the same facts, filed under the new keys.
for (const [form, items] of Object.entries(wikidataCache)) {
  if (!Array.isArray(items)) continue
  searchCache[form] = items.map((item) => item.qid)
  for (const item of items) itemCache[item.qid] = item
  delete wikidataCache[form]
}
const save = () => writeFileSync(wikidataCachePath, JSON.stringify(wikidataCache))
const pause = () => new Promise((resolve) => setTimeout(resolve, 1200))

async function findHumans(forms) {
  for (const form of forms) {
    if (searchCache[form]) continue
    const search = await ask(`https://www.wikidata.org/w/api.php?action=query&list=search&format=json&srlimit=10&srsearch=${encodeURIComponent(`${form} haswbstatement:P31=Q5`)}`)
    searchCache[form] = (search.query?.search ?? []).map((hit) => hit.title)
    save()
    await pause()
  }
  const wanted = [...new Set(forms.flatMap((form) => searchCache[form]))].filter((qid) => !(qid in itemCache))
  for (let start = 0; start < wanted.length; start += 50) {
    const ids = wanted.slice(start, start + 50)
    const entities = (await ask(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|descriptions|claims|sitelinks&languages=en&ids=${ids.join('|')}`)).entities ?? {}
    for (const qid of ids) {
      const entity = entities[qid]
      const sitelinks = Object.keys(entity?.sitelinks ?? {}).filter((site) => site.endsWith('wiki') && !site.startsWith('commons') && !['specieswiki', 'wikidatawiki'].includes(site)).length
      // Only notable humans are kept; the rest are known as not worth asking about again.
      itemCache[qid] = !entity?.labels?.en || sitelinks < MIN_NOTABLE_SITELINKS ? null : { qid, label: entity.labels.en.value, ...(entity.descriptions?.en ? { description: entity.descriptions.en.value } : {}), born: yearOf(entity.claims?.P569), died: yearOf(entity.claims?.P570), sitelinks, ...(entity.sitelinks?.enwiki ? { enwiki: entity.sitelinks.enwiki.title } : {}) }
    }
    save()
    await pause()
  }
}
const humansNamed = (form) => (searchCache[form] ?? []).map((qid) => itemCache[qid]).filter(Boolean)

const socket = nodeEndpoint(option('apps'))
const model = option('model')
await routeChat(socket, { url: option('url'), model, label: 'name-kind backend' })
const cachePath = option('cache')
const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {}
const same = sameCheck({ chat, socket, model, cache, cachePath, units, setting: pack.setting, country: shelf?.setting })

// Names a person reviewed as not the historical person of that name in this book.
const excluded = new Set(JSON.parse(readFileSync(join(root, 'server/corpus/identity-exclusions.json'), 'utf8')).exclusions.filter((entry) => entry.workId === workId).map((entry) => entry.form))
const notable = existsSync(notableFile) ? JSON.parse(readFileSync(notableFile, 'utf8')) : { format: 'memex.notable-people/1', source: { id: 'wikidata', label: 'Wikidata', rights: 'CC0', url: 'https://www.wikidata.org/' }, people: {} }
const linked = []
const refused = []
const checkOf = (item) => ({ record: item.label, born: item.born ?? null, died: item.died ?? null, model, how: 'Wikidata holds one notable human with the printed name whose life reaches into the book\'s years; a model read up to three excerpts and said it is that person' })

async function link(person) {
  for (const form of person.matchNames) {
    if (excluded.has(form)) return null
    const item = notableCandidate(form, await humansNamed(form), pack.setting)
    if (!item) continue
    const answer = await same(person, { label: item.label, born: item.born, died: item.died, held: item.description ?? 'a notable person' }, { each: !/\s/u.test(form) })
    if (answer === 'yes') {
      notable.people[item.qid] = { label: item.label, ...(item.description ? { description: item.description } : {}), ...(item.born !== undefined ? { born: item.born } : {}), ...(item.died !== undefined ? { died: item.died } : {}), ...(item.enwiki ? { enwiki: item.enwiki } : {}), sitelinks: item.sitelinks }
      return item
    }
    refused.push(`${form} ~ ${item.label} (${answer ?? 'unanswered'})`)
    return null
  }
  return null
}

// The names the text prints that the pack does not hold yet, printed often enough to matter.
const owned = new Set([...pack.people, ...pack.places].flatMap((claim) => claim.matchNames))
const removed = new Set((pack.removed ?? []).map((entry) => entry.label))
const taken = new Set([...pack.people, ...pack.places].map((claim) => claim.key))
const keyOf = (form) => form.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '')
const extras = mineNames(units.map((text, index) => ({ book: 'all', unit: String(index), text })), { minNonInitial: 2, minUnits: 2 })
  .filter((item) => !owned.has(item.form) && !removed.has(item.form) && item.total >= 15 && !taken.has(keyOf(item.form)))
  .slice(0, 80)
await findHumans([...new Set([...pack.people.filter((person) => !person.qid).flatMap((person) => person.matchNames), ...extras.map((item) => item.form)])])

const people = []
for (const person of pack.people) {
  if (person.qid) { people.push(person); continue }
  const item = await link(person)
  if (item) { people.push({ ...person, qid: item.qid, standing: 'historical', identityCheck: checkOf(item) }); linked.push(`${person.label} = ${item.label} [${item.qid}] (${person.count})`) } else people.push(person)
}

for (const item of extras) {
  if (taken.has(keyOf(item.form))) continue
  const claim = { key: keyOf(item.form), label: item.form, matchNames: [item.form], standing: 'named', count: item.total }
  const found = await link(claim)
  if (!found) continue
  taken.add(claim.key)
  people.push({ ...claim, qid: found.qid, standing: 'historical', identityCheck: checkOf(found) })
  linked.push(`${item.form} = ${found.label} [${found.qid}] (${item.total}) (new)`)
}

// Two printed forms of one person ("Barclay", "Barclay de Tolly") are one person with both forms.
const merged = []
for (const person of people) {
  const same = person.qid ? merged.find((other) => other.qid === person.qid) : null
  // A form that is only a regnal number ("XVIII") is called by the person's name.
  if (person.qid && /^[IVXLC]+$/u.test(person.label) && notable.people[person.qid]) person.label = notable.people[person.qid].label
  if (!same) { merged.push({ ...person }); continue }
  const [first, second] = same.count >= person.count ? [same, person] : [person, same]
  Object.assign(same, { ...first, matchNames: [...new Set([...first.matchNames, ...second.matchNames])], count: same.count + person.count })
}

const sorted = Object.fromEntries(Object.entries(notable.people).sort(([left], [right]) => Number(left.slice(1)) - Number(right.slice(1))))
writeFileSync(notableFile, `${JSON.stringify({ ...notable, people: sorted }, null, 1)}\n`)
writeFileSync(packFile, `${JSON.stringify({ ...pack, counts: { ...pack.counts, people: merged.length, identified: merged.filter((person) => person.qid).length }, people: merged }, null, 1)}\n`)
console.log(workId, 'linked', linked.length, 'refused', refused.length)
for (const line of linked) console.log('  +', line)
for (const line of refused) console.log('  -', line)
