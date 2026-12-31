// Builds the Wikidata realm facts table: for every Wikidata id the realm sources use (Cliopatria's
// realms in the installed world atlas index, and the OpenHistoricalMap borders snapshot), plus one
// step to the realms they replace or are replaced by, the facts the atlas cross-checks against:
// English label and article, what the item is (and whether that is a state), when it began and
// ended, what it replaced and was replaced by, and its capitals. Every item is pinned to its
// Wikidata revision. Throttled, with backoff, as the Wikidata API asks of bulk readers.
//
//   node scripts/data/fetch-wikidata-realms.mjs <atlas.sqlite> <ohm-snapshot-dir> <output.json>
//
// Wikidata is CC0 1.0.

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

const API = 'https://www.wikidata.org/w/api.php'
const SPARQL = 'https://query.wikidata.org/sparql'
const USER_AGENT = 'OfflineAtlasBuilder/1.0 (historical dataset builder)'
const BATCH = 50
const PAUSE_MS = 1200
// The classes an item must descend from (instance of, then subclass of) to count as a state or
// a polity the atlas may name a realm after.
const POLITY_ROOTS = ['Q7275', 'Q3024240', 'Q1048835', 'Q6256', 'Q417175', 'Q48349', 'Q1250464', 'Q15642541']

function parseArgs(argv) {
  const pos = []
  let expand = false
  let cacheArg = null
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--expand') expand = true
    else if (argv[i] === '--cache') { cacheArg = argv[i + 1] ?? null; i += 1 }
    else pos.push(argv[i])
  }
  return { expand, pos, cacheArg }
}

const { expand, pos, cacheArg } = parseArgs(process.argv.slice(2))
const [atlasPath, secondArg, thirdArg] = pos
const ohmDir = expand ? null : secondArg
const baseRealmsPath = expand ? secondArg : null
const outputPath = thirdArg
if (!atlasPath || !secondArg || !outputPath) {
  throw new Error('Usage: fetch-wikidata-realms.mjs [--expand <atlas.sqlite> <base-realms.json> <output.json> [--cache <cache.json>]] | <atlas.sqlite> <ohm-snapshot-dir> <output.json>')
}
const cachePath = cacheArg ?? `${outputPath}.cache.json`
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : { entities: {}, classes: {}, articles: {}, sparql: {} }
cache.entities ??= {}
cache.classes ??= {}
cache.articles ??= {}
cache.sparql ??= {}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getJson(url, init = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(25_000),
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...(init.headers ?? {}) },
    }).catch(() => null)
    const type = response?.headers?.get('content-type') ?? ''
    if (response?.ok && type.includes('json')) {
      const json = await response.json().catch(() => null)
      // "maxlag": the servers ask bulk readers to wait while they catch up.
      if (json && json?.error?.code !== 'maxlag') return json
      const wait = Math.min(60_000, 4_000 * attempt)
      console.log(`  Wikidata lagging; waiting ${Math.round(wait / 1000)}s`)
      await sleep(wait)
      continue
    }
    if (attempt >= 8) throw new Error(`Wikidata failed (${response?.status}) for ${url.slice(0, 120)}`)
    const retryAfter = Number(response?.headers?.get('retry-after'))
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(60_000, 5_000 * attempt)
    console.log(`  Wikidata ${response?.status}; waiting ${Math.round(wait / 1000)}s`)
    await sleep(wait)
  }
}

const time = (claims, property) => (claims[property] ?? [])
  .filter((statement) => statement.rank !== 'deprecated')
  .map((statement) => statement.mainsnak?.datavalue?.value)
  .filter(Boolean)
  .map((value) => ({ time: value.time, precision: value.precision }))
const items = (claims, property) => [...new Set((claims[property] ?? [])
  .filter((statement) => statement.rank !== 'deprecated')
  .map((statement) => statement.mainsnak?.datavalue?.value?.id)
  .filter(Boolean))]

async function fetchEntities(ids) {
  const wanted = [...new Set(ids)].filter((id) => /^Q\d+$/.test(id) && !(id in cache.entities))
  for (let index = 0; index < wanted.length; index += BATCH) {
    const batch = wanted.slice(index, index + BATCH)
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'info|claims|labels|aliases|sitelinks', languages: 'en', sitefilter: 'enwiki', format: 'json' })
    const json = await getJson(`${API}?${params}`)
    for (const id of batch) {
      const entity = json.entities?.[id]
      if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
      if (!entity || 'missing' in entity) { cache.entities[id] = { id, missing: true }; continue }
      // A redirect answers under the target's id.
      const resolved = entity.id !== id ? entity.id : id
      const claims = entity.claims ?? {}
      cache.entities[id] = {
        id: resolved,
        revision: entity.lastrevid,
        label: entity.labels?.en?.value ?? null,
        aliases: (entity.aliases?.en ?? []).map((alias) => alias.value),
        enwiki: entity.sitelinks?.enwiki?.title ?? null,
        instanceOf: items(claims, 'P31'),
        inception: time(claims, 'P571'),
        dissolved: time(claims, 'P576'),
        replaces: items(claims, 'P1365'),
        replacedBy: items(claims, 'P1366'),
        follows: items(claims, 'P155'),
        followedBy: items(claims, 'P156'),
        capitals: items(claims, 'P36'),
        country: items(claims, 'P17'),
      }
    }
    fs.writeFileSync(cachePath, JSON.stringify(cache))
    console.log(`entities ${Math.min(index + BATCH, wanted.length)}/${wanted.length}`)
    await sleep(PAUSE_MS)
  }
}

// Which of the given classes descend from a polity root (instance-of classes are few, so one
// SPARQL question per hundred of them).
async function classifyClasses(classes) {
  const wanted = [...new Set(classes)].filter((id) => !(id in cache.classes))
  for (let index = 0; index < wanted.length; index += 100) {
    const batch = wanted.slice(index, index + 100)
    const query = `SELECT DISTINCT ?c WHERE { VALUES ?c { ${batch.map((id) => `wd:${id}`).join(' ')} } VALUES ?root { ${POLITY_ROOTS.map((id) => `wd:${id}`).join(' ')} } ?c wdt:P279* ?root . }`
    const json = await getJson(`${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, { headers: { accept: 'application/sparql-results+json' } })
    const polities = new Set(json.results.bindings.map((binding) => binding.c.value.split('/').pop()))
    for (const id of batch) cache.classes[id] = polities.has(id)
    fs.writeFileSync(cachePath, JSON.stringify(cache))
    console.log(`classes ${Math.min(index + 100, wanted.length)}/${wanted.length}`)
    await sleep(PAUSE_MS * 2)
  }
}

async function runSparql(query) {
  if (cache.sparql[query]) return cache.sparql[query]
  await sleep(900)
  const json = await getJson(SPARQL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' },
    body: new URLSearchParams({ query }).toString(),
  })
  const rows = (json.results?.bindings ?? []).map((b) => Object.fromEntries(
    Object.entries(b).map(([k, v]) => [k, String(v.value ?? '').replace('http://www.wikidata.org/entity/', '')]),
  ))
  cache.sparql[query] = rows
  fs.writeFileSync(cachePath, JSON.stringify(cache))
  return rows
}

function candidateStemArticles(rawName) {
  const clean = String(rawName ?? '').replace(/^\(+|\)+$/gu, '').trim()
  if (!clean) return []
  const out = new Set([clean])
  const stripped = clean
    .replace(/\s+(?:City-States|city-states|States|states|Kingdoms|kingdoms|Tribes|tribes|Colonies|colonies|Confederacy|confederacy|Dynasty|dynasty|Empire|empire|Kingdom|kingdom|Civilization|civilization)$/u, '')
    .trim()
  if (stripped && stripped !== clean) {
    out.add(stripped)
    out.add(`${stripped} Empire`)
    out.add(`Kingdom of ${stripped}`)
    out.add(`${stripped} civilization`)
    // Adjective -> noun stem (e.g. "Sumerian" -> "Sumer", "Assyrian" -> "Assyria", "Phoenician" -> "Phoenicia")
    if (/ian$/iu.test(stripped) && stripped.length >= 6) {
      out.add(stripped.slice(0, -3))
      out.add(`${stripped.slice(0, -3)}a`)
      out.add(`${stripped} Empire`)
    } else if (/an$/iu.test(stripped) && stripped.length >= 5) {
      out.add(stripped.slice(0, -2))
      out.add(`${stripped.slice(0, -2)}a`)
    }
  }
  // Plural ethnonym -> polity/civilization titles (e.g. "Hittites" -> "Hittite Empire", "Sabaeans" -> "Sheba" / "Saba", "Etruscans" -> "Etruscan civilization")
  if (/s$/iu.test(clean) && !/\s/u.test(clean) && clean.length >= 5) {
    const sing = clean.slice(0, -1)
    out.add(`${sing} Empire`)
    out.add(`${sing} Kingdom`)
    out.add(`Kingdom of ${sing}`)
    out.add(`${sing} civilization`)
    if (/eans$/iu.test(clean)) {
      const root = clean.slice(0, -4)
      out.add(root)
      out.add(`${root}a`)
      out.add(`Kingdom of ${root}a`)
    } else if (/ians$/iu.test(clean)) {
      const root = clean.slice(0, -4)
      out.add(root)
      out.add(`${root}ia`)
    } else if (/ans$/iu.test(clean)) {
      const root = clean.slice(0, -3)
      out.add(root)
      out.add(`${root}a`)
    }
  }
  return [...out].filter((t) => t.length >= 3 && t.length <= 80)
}

if (expand) {
  const QID_RE = /^Q\d+$/u
  const base = JSON.parse(fs.readFileSync(baseRealmsPath, 'utf8'))
  for (const [id, ent] of Object.entries(base.entities ?? {})) {
    if (!(id in cache.entities)) cache.entities[id] = ent
    for (const cls of ent.instanceOf ?? []) {
      if (!(cls in cache.classes) && typeof ent.isPolity === 'boolean') {
        if (ent.isPolity && (ent.instanceOf ?? []).length === 1) cache.classes[cls] = true
      }
    }
  }
  Object.assign(cache.articles, base.articles ?? {})

  const atlas = new DatabaseSync(atlasPath, { readOnly: true })
  const hasSourceCols = atlas.prepare('PRAGMA table_info(territories)').all().some((c) => c.name === 'source_name')
  const tRows = atlas.prepare(
    hasSourceCols
      ? 'SELECT DISTINCT COALESCE(source_name, name) AS name, COALESCE(source_wikidata_id, wikidata_id) AS wikidata_id, COALESCE(source_wikipedia_slug, wikipedia_slug) AS wikipedia_slug FROM territories'
      : 'SELECT DISTINCT name, wikidata_id, wikipedia_slug FROM territories',
  ).all()

  const nonPolityIds = new Set()
  const extraTitles = new Set()
  for (const r of tRows) {
    const qid = r.wikidata_id?.trim()
    const ent = qid ? base.entities?.[qid] : null
    if (qid && QID_RE.test(qid) && (!ent || (!ent.isPolity && !ent.isHuman))) {
      nonPolityIds.add(qid)
      for (const title of candidateStemArticles(r.name)) extraTitles.add(title)
    } else if (!qid) {
      for (const title of candidateStemArticles(r.name)) extraTitles.add(title)
    }
  }

  console.log(`Expanding wikidata-realms: ${nonPolityIds.size} non-polity source QIDs, ${extraTitles.size} stem candidate titles`)

  // 1. Resolve candidate English Wikipedia titles -> Wikidata QIDs.
  const unresolvedTitles = [...extraTitles].filter((t) => !(t in cache.articles))
  for (let i = 0; i < unresolvedTitles.length; i += BATCH) {
    const batch = unresolvedTitles.slice(i, i + BATCH)
    const params = new URLSearchParams({ action: 'wbgetentities', sites: 'enwiki', titles: batch.join('|'), props: 'info|sitelinks', sitefilter: 'enwiki', format: 'json' })
    const json = await getJson(`${API}?${params}`)
    const byTitle = new Map(Object.values(json.entities ?? {}).filter((e) => e && !('missing' in e)).map((e) => [e.sitelinks?.enwiki?.title, e.id]))
    for (const title of batch) {
      const exact = byTitle.get(title)
      if (exact) cache.articles[title] = exact
      else {
        const ci = [...byTitle.entries()].find(([k]) => k && k.toLowerCase() === title.toLowerCase())
        cache.articles[title] = ci?.[1] ?? null
      }
    }
    fs.writeFileSync(cachePath, JSON.stringify(cache))
    await sleep(400)
  }

  // 2. 1-hop Wikidata graph links from non-polity source QIDs (facetOf P1269, country P17, partOf P361, list jurisdiction P360, reverse indigenous/culture polities).
  const linkedBySrc = new Map()
  const addLink = (src, target) => {
    if (!QID_RE.test(src) || !QID_RE.test(target) || src === target) return
    if (!linkedBySrc.has(src)) linkedBySrc.set(src, new Set())
    linkedBySrc.get(src).add(target)
  }
  const nonPolityList = [...nonPolityIds].sort()
  for (let i = 0; i < nonPolityList.length; i += 180) {
    const batch = nonPolityList.slice(i, i + 180)
    const vals = batch.map((q) => `wd:${q}`).join(' ')
    for (const row of await runSparql(`SELECT DISTINCT ?src ?target WHERE { VALUES ?src { ${vals} } ?src (wdt:P17|wdt:P1269|wdt:P361) ?target }`)) {
      addLink(row.src, row.target)
    }
    for (const row of await runSparql(`SELECT DISTINCT ?src ?target WHERE { VALUES ?src { ${vals} } ?src p:P360/(pq:P17|pq:P1001|pq:P642) ?target }`)) {
      addLink(row.src, row.target)
    }
    for (const row of await runSparql(`SELECT DISTINCT ?src ?target WHERE { VALUES ?src { ${vals} } ?target (wdt:P2341|wdt:P2596|wdt:P17) ?src . ?target (wdt:P571|wdt:P576) [] }`)) {
      addLink(row.src, row.target)
    }
  }

  const discoveredIds = new Set([
    ...Object.values(cache.articles).filter(Boolean),
    ...[...linkedBySrc.values()].flatMap((s) => [...s]),
  ])
  await fetchEntities([...discoveredIds])
  const hopNeighbours = [...discoveredIds].flatMap((id) => {
    const e = cache.entities[id]
    return e && !e.missing ? [...(e.replaces ?? []), ...(e.replacedBy ?? []), ...(e.follows ?? []), ...(e.followedBy ?? [])] : []
  })
  await fetchEntities(hopNeighbours)
  await classifyClasses(Object.values(cache.entities).flatMap((e) => e.instanceOf ?? []))

  const DYNASTY_OR_CIV_CLASSES = new Set(['Q164950', 'Q11876947', 'Q13417114', 'Q2061186', 'Q465299', 'Q28171280', 'Q8432'])
  const entities = {}
  for (const [id, entity] of Object.entries(cache.entities).sort(([a], [b]) => a.localeCompare(b))) {
    if (entity.missing) {
      entities[id] = { id, missing: true }
      continue
    }
    const isHuman = (entity.instanceOf ?? []).includes('Q5')
    const isPolity = typeof base.entities?.[id]?.isPolity === 'boolean'
      ? base.entities[id].isPolity
      : (entity.instanceOf ?? []).some((cls) => cache.classes[cls])
    const linked = [...(linkedBySrc.get(id) ?? [])].filter((tid) => {
      const target = cache.entities[tid]
      if (!target || target.missing || (target.instanceOf ?? []).includes('Q5')) return false
      const tPolity = typeof base.entities?.[tid]?.isPolity === 'boolean'
        ? base.entities[tid].isPolity
        : (target.instanceOf ?? []).some((cls) => cache.classes[cls])
      return tPolity || (target.instanceOf ?? []).some((cls) => DYNASTY_OR_CIV_CLASSES.has(cls))
    })
    entities[id] = {
      ...entity,
      isHuman,
      isPolity,
      ...(linked.length > 0 ? { linkedPolities: linked.sort() } : {}),
    }
  }

  const output = {
    schemaVersion: 1,
    source: 'Wikidata',
    license: 'CC0-1.0',
    builtAt: new Date().toISOString(),
    polityRoots: POLITY_ROOTS,
    inputs: base.inputs,
    articles: Object.fromEntries(Object.entries(cache.articles).sort(([a], [b]) => a.localeCompare(b))),
    entities,
  }
  fs.writeFileSync(outputPath, JSON.stringify(output))
  const values = Object.values(entities)
  console.log(`Expanded wikidata-realms -> ${outputPath}: ${values.length} entities (${values.filter((e) => e.isPolity).length} polities, ${values.filter((e) => e.linkedPolities?.length).length} non-polities linked to polities)`)
  process.exit(0)
}

// The ids the sources use.
const atlas = new DatabaseSync(atlasPath, { readOnly: true })
const cliopatriaIds = atlas.prepare('SELECT DISTINCT wikidata_id AS id FROM territories WHERE wikidata_id IS NOT NULL').all().map((row) => row.id.trim())
const ohmIds = new Set()
const manifest = JSON.parse(fs.readFileSync(path.join(ohmDir, 'manifest.json'), 'utf8'))
for (const batch of manifest.batches) {
  const json = JSON.parse(gunzipSync(fs.readFileSync(path.join(ohmDir, 'batches', batch.file))).toString())
  for (const relation of json.elements) {
    const id = relation.tags?.wikidata?.trim()
    if (id && /^Q\d+$/.test(id)) ohmIds.add(id)
  }
}
console.log(`ids: ${cliopatriaIds.length} from Cliopatria, ${ohmIds.size} from OpenHistoricalMap`)
const primary = [...new Set([...cliopatriaIds, ...ohmIds])]
const sourceSets = { cliopatriaIds, openHistoricalMapIds: [...ohmIds] }
await fetchEntities(primary)
// The items behind each record's own English Wikipedia article: the authoritative link from an
// article to its Wikidata id, for records whose published id is wrong.
const articleTitles = [...new Set(atlas.prepare('SELECT DISTINCT wikipedia_slug AS slug FROM territories WHERE wikipedia_slug IS NOT NULL').all().map((row) => row.slug.replace(/_/g, ' ').trim()).filter(Boolean))]
cache.articles ??= {}
const unresolved = articleTitles.filter((title) => !(title in cache.articles))
for (let index = 0; index < unresolved.length; index += BATCH) {
  const batch = unresolved.slice(index, index + BATCH)
  const params = new URLSearchParams({ action: 'wbgetentities', sites: 'enwiki', titles: batch.join('|'), props: 'info|sitelinks', sitefilter: 'enwiki', format: 'json' })
  const json = await getJson(`${API}?${params}`)
  if (!json.entities) throw new Error(`Wikidata answered without entities: ${JSON.stringify(json).slice(0, 200)}`)
  const byTitle = new Map(Object.values(json.entities).filter((entity) => !('missing' in entity)).map((entity) => [entity.sitelinks?.enwiki?.title, entity.id]))
  for (const title of batch) cache.articles[title] = byTitle.get(title) ?? null
  fs.writeFileSync(cachePath, JSON.stringify(cache))
  console.log(`articles ${Math.min(index + BATCH, unresolved.length)}/${unresolved.length}`)
  await sleep(PAUSE_MS)
}
await fetchEntities(Object.values(cache.articles).filter(Boolean))
primary.push(...Object.values(cache.articles).filter(Boolean))

// One step to predecessors and successors, so a realm's neighbours in time are known too.
const neighbours = primary.flatMap((id) => {
  const entity = cache.entities[id]
  return entity && !entity.missing ? [...entity.replaces, ...entity.replacedBy, ...entity.follows, ...entity.followedBy] : []
})
await fetchEntities(neighbours)
await classifyClasses(Object.values(cache.entities).flatMap((entity) => entity.instanceOf ?? []))

const entities = Object.fromEntries(Object.entries(cache.entities).map(([id, entity]) => [id, {
  ...entity,
  isHuman: (entity.instanceOf ?? []).includes('Q5'),
  isPolity: (entity.instanceOf ?? []).some((cls) => cache.classes[cls]),
}]))
const output = {
  schemaVersion: 1,
  source: 'Wikidata',
  license: 'CC0-1.0',
  builtAt: new Date().toISOString(),
  polityRoots: POLITY_ROOTS,
  inputs: {
    cliopatriaIds: cliopatriaIds.length,
    openHistoricalMapIds: ohmIds.size,
    openHistoricalMapSnapshot: manifest.snapshot,
  },
  // English article title → its Wikidata item, for every article a realm record names.
  articles: cache.articles,
  entities,
}
fs.writeFileSync(outputPath, JSON.stringify(output))
const values = Object.values(entities)
console.log(`wrote ${values.length} entities: ${values.filter((entity) => entity.isPolity).length} polities, ${values.filter((entity) => entity.isHuman).length} people, ${values.filter((entity) => entity.missing).length} missing`)
