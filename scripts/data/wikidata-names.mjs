// The Wikidata items a printed name may be, asked in the languages of the book: the edition's language and the
// work's original language (and English for a name in Latin letters). An item is one of a name when the name is
// its label or one of its other names in one of those languages, or its label for every language ("mul").
// The names are asked many at a time from the Wikidata Query Service, and the items read in fifties from the
// Wikidata API. Build time only. Every answer is kept in a LineCache, so a rerun asks nothing again; a throttled or
// failed answer is asked again later and never kept as "none".

// The Wikidata language codes of the catalog's language codes (ISO 639-2/3). Chinese is searched in its
// traditional script as well, which most old editions print.
const WIKIDATA_LANGUAGES = {
  eng: ['en'], spa: ['es'], fra: ['fr'], deu: ['de'], ita: ['it'], nld: ['nl'], pol: ['pl'], rus: ['ru'], hun: ['hu'],
  por: ['pt'], swe: ['sv'], nor: ['nb'], dan: ['da'], isl: ['is'], non: ['is'], lat: ['la'], grc: ['grc', 'el'],
  ell: ['el'], zho: ['zh', 'zh-hant', 'zh-tw', 'zh-hk'], jpn: ['ja'], kor: ['ko'], ara: ['ar'], heb: ['he'], fas: ['fa'], tur: ['tr'],
  ces: ['cs'], fil: ['tl'], tgl: ['tl'], ukr: ['uk'], san: ['sa'], hin: ['hi'],
}

/** The Wikidata languages a name is asked in: the edition's, the original's, and English for a name in Latin letters. */
export function lookupLanguages(editionLanguage, originalLanguage, { latin = true } = {}) {
  const codes = [...(WIKIDATA_LANGUAGES[editionLanguage] ?? []), ...(WIKIDATA_LANGUAGES[originalLanguage] ?? [])]
  if (latin) codes.push('en')
  return [...new Set(codes)]
}

/** The English name of a catalog language code, for the questions a model is asked. */
export function languageName(code) {
  const wikidata = WIKIDATA_LANGUAGES[code]?.[0]
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(wikidata ?? code) ?? code } catch { return code }
}

// Classes (P31) an item of a place's name may have that are never an Earth place: human, ship, organisation,
// business, company, family name, given name, disambiguation page, list, fictional character, literary work,
// albedo feature (Mars/Moon), impact crater.
const NOT_PLACE_CLASSES = new Set(['Q5', 'Q11446', 'Q43229', 'Q4830453', 'Q783794', 'Q101352', 'Q202444', 'Q4167410', 'Q13406463', 'Q95074', 'Q7725634', 'Q1051581', 'Q3240715'])
const HUMAN = 'Q5'
const EARTH_GLOBE = 'http://www.wikidata.org/entity/Q2'

const isEarthCoordinate = (coordinate) => Boolean(
  coordinate
  && (!coordinate.globe || coordinate.globe === EARTH_GLOBE)
  && Number.isFinite(coordinate.longitude)
  && Number.isFinite(coordinate.latitude)
  && Math.abs(coordinate.longitude) <= 180
  && Math.abs(coordinate.latitude) <= 90,
)

const isValidEarthPoint = (point) => Array.isArray(point)
  && point.length === 2
  && Number.isFinite(point[0])
  && Number.isFinite(point[1])
  && Math.abs(point[0]) <= 180
  && Math.abs(point[1]) <= 90

const hasDescription = (descriptions) => Object.values(descriptions ?? {}).some((text) => typeof text === 'string' && text.trim().length > 0)

const isNotablePersonItem = (item) => (item.sitelinks ?? 0) >= 2
  || (hasDescription(item.descriptions) && (item.born !== undefined || item.died !== undefined))

// Wikidata P31 classes grouped into spatialRole ('river' | 'sea' | 'country' | 'region' | 'island' | 'site').
// Specific site/settlement classes take precedence over generic administrative-entity classes so major cities
// that are also first-level divisions (Athens, Rome, Berlin, Babylon, Memphis) remain exact 'site' markers.
const RIVER_CLASSES = new Set([
  'Q4022', // river
  'Q355304', // watercourse
  'Q47521', // stream
  'Q12284', // canal
  'Q55659167', // natural watercourse
  'Q159675', // tributary
  'Q47053', // estuary
  'Q43197', // river delta
  'Q179872', // wadi
  'Q11812418', // main stem
  'Q191839', // distributary
  'Q1049757', // intermittent river
])
const SEA_CLASSES = new Set([
  'Q165', // sea
  'Q9430', // ocean
  'Q1322134', // gulf
  'Q37901', // strait
  'Q39594', // bay
  'Q23397', // lake
  'Q15324', // body of water
  'Q204894', // marginal sea
  'Q1973404', // inland sea
  'Q986177', // mediterranean sea (class)
  'Q187223', // lagoon
  'Q1210950', // marine channel
])
const SITE_CLASSES = new Set([
  'Q515', // city
  'Q1549591', // big city
  'Q5119', // capital city
  'Q3957', // town
  'Q532', // village
  'Q486972', // human settlement
  'Q15661340', // ancient city
  'Q839954', // archaeological site
  'Q57821', // fortification
  'Q23413', // castle
  'Q16560', // palace
  'Q44539', // temple
  'Q811979', // architectural structure
  'Q41176', // building
  'Q79007', // street
  'Q44782', // port
  'Q8502', // mountain
  'Q22698', // park
  'Q174782', // square
  'Q200250', // metropolis
  'Q1637706', // city with millions of inhabitants
  'Q532', // village
  'Q350895', // polis
  'Q15284', // municipality
])
const COUNTRY_CLASSES = new Set([
  'Q6256', // country
  'Q3624078', // sovereign state
  'Q3024240', // historical country
  'Q7275', // state
  'Q48349', // empire
  'Q417175', // kingdom
  'Q7270', // republic
  'Q1250464', // realm
  'Q133156', // colony
  'Q1790360', // colonial empire
  'Q1520223', // constitutional republic
  'Q208500', // principality
  'Q154547', // duchy
  'Q1649296', // sultanate
  'Q131401', // caliphate
  'Q43702', // federation
  'Q112099', // island country
  'Q1311958', // transcontinental country
])
const ISLAND_CLASSES = new Set([
  'Q23442', // island
  'Q33837', // archipelago
  'Q207524', // islet
  'Q42523', // atoll
  'Q1402592', // island group
])
const REGION_CLASSES = new Set([
  'Q82794', // geographic region
  'Q1620908', // historical region
  'Q5107', // continent
  'Q34876', // province
  'Q10864048', // first-level administrative division
  'Q13220204', // second-level administrative division
  'Q35657', // U.S. state
  'Q107390', // federated state
  'Q8514', // desert
  'Q46831', // mountain range
  'Q34763', // peninsula
  'Q39816', // valley
  'Q160091', // plain
  'Q75520', // plateau
  'Q17018380', // ancient region
  'Q182547', // Roman province
  'Q19953632', // administrative territorial entity of a historical country
  'Q56061', // administrative territorial entity
  'Q28575', // county
  'Q176799', // military district
  'Q149621', // district
  'Q11828004', // province of a historical country
  'Q1710033', // historical province
  'Q36784', // region of France
  'Q207299', // region of Greece
  'Q16110', // region of Italy
  'Q10742', // autonomous community of Spain
  'Q2154459', // satrapy
])

/**
 * Classifies a place from its Wikidata P31 (`instance of`) class QIDs (and optional English description
 * fallback) into a v3 `spatialRole`: `'river' | 'sea' | 'country' | 'region' | 'island' | 'site'`.
 */
export function classifySpatialRole(classes = [], { description = '' } = {}) {
  const list = Array.isArray(classes) ? classes : []
  if (list.some((id) => RIVER_CLASSES.has(id))) return 'river'
  if (list.some((id) => SEA_CLASSES.has(id))) return 'sea'
  if (list.some((id) => SITE_CLASSES.has(id))) return 'site'
  if (list.some((id) => COUNTRY_CLASSES.has(id))) return 'country'
  if (list.some((id) => ISLAND_CLASSES.has(id))) return 'island'
  if (list.some((id) => REGION_CLASSES.has(id))) return 'region'
  if (description) {
    const desc = String(description)
    if (/\b(?:city|town|village|settlement|archaeological site|fortress|castle|palace|temple|sanctuary|street|square|port|harbour|harbor)\b/iu.test(desc)) return 'site'
    if (/\b(?:river|watercourse|tributary|stream|canal)\b/iu.test(desc)) return 'river'
    if (/\b(?:sea|ocean|gulf|strait|lake|body of water)\b/iu.test(desc)) return 'sea'
    if (/\b(?:sovereign state|country|empire|kingdom|historical country|realm|republic)\b/iu.test(desc)) return 'country'
    if (/\b(?:island|archipelago|islet)\b/iu.test(desc)) return 'island'
    if (/\b(?:region|province|continent|desert|peninsula|mountain range|satrapy|historical region)\b/iu.test(desc)) return 'region'
  }
  return 'site'
}

/** Whether a `spatialRole` represents an area or linear feature whose point coordinates are approximate. */
export const isApproximateRole = (role) => Boolean(role) && role !== 'site'

/** Spatial role of a Wikidata item returned by `wikidataClient().items()` (works on older cached items too). */
export function spatialRoleOfItem(item) {
  if (!item) return 'site'
  if (item.spatialRole) return item.spatialRole
  return classifySpatialRole(item.classes, { description: item.descriptions?.en ?? '' })
}

const yearOf = (claims) => {
  const time = claims?.[0]?.mainsnak?.datavalue?.value?.time
  const match = time?.match(/^([+-])(\d+)-/u)
  return match ? (match[1] === '-' ? 1 - Number(match[2]) : Number(match[2])) : undefined
}
const firstId = (claims) => claims?.[0]?.mainsnak?.datavalue?.value?.id

// Answers that mean "ask again later": the server lags, or this client asks too often.
const BUSY = new Set(['maxlag', 'ratelimited', 'internal_api_error_DBQueryTimeoutError'])
const LABEL_BATCH = 40
// The items kept for one name, the best known first: a common place name ("San Isidro") names thousands of hamlets.
const ITEMS_PER_NAME = 12

export function wikidataClient({ cache, userAgent = 'OfflineNameLinker/2.0', pause = 300, timeoutMs = 90_000, fetchImplementation = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  // One request at a time, at least `pause` apart, and a longer wait each time Wikidata says it is busy or times out.
  async function request(url, init, read, { maxAttempts = 12 } = {}) {
    let lastError = null
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const backoff = Math.min(120, 10 * 2 ** Math.min(attempt, 4))
      let response
      try {
        const signal = init?.signal ?? (timeoutMs > 0 && typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined)
        response = await fetchImplementation(url, { ...init, ...(signal ? { signal } : {}), headers: { 'user-agent': userAgent, ...init?.headers } })
      } catch (error) {
        lastError = error
        if (attempt + 1 < maxAttempts) { await sleep(backoff * 1000); continue }
        throw error
      }
      if (response.status === 429 || response.status >= 500) {
        await sleep((Number(response.headers.get('retry-after')) || backoff) * 1000)
        continue
      }
      if (!response.ok) throw new Error(`Wikidata answered ${response.status}`)
      let answer
      try {
        answer = await response.json()
      } catch (error) {
        lastError = error
        if (attempt + 1 < maxAttempts) { await sleep(backoff * 1000); continue }
        throw error
      }
      if (answer.error && BUSY.has(answer.error.code)) { await sleep(backoff * 1000); continue }
      if (answer.error) throw new Error(`Wikidata answered ${answer.error.code ?? 'an error'}`)
      await sleep(pause)
      return read(answer)
    }
    throw lastError ?? new Error('Wikidata stayed busy after twelve tries.')
  }
  const api = (params) => request(`https://www.wikidata.org/w/api.php?format=json&maxlag=5&${params}`, {}, (answer) => answer)
  const sparql = (query, options) => request('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: { accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' },
    body: `query=${encodeURIComponent(query)}`,
  }, (answer) => answer.results.bindings, options)

  // What an item must be to stand for a name of each kind: a human, or something with coordinates.
  const KIND_PATTERN = { person: '?item wdt:P31 wd:Q5 .', place: '?item wdt:P625 ?point .' }
  const labelKey = (kind, languages, form) => `label\n${kind}\n${languages.join(',')}\n${form}`

  async function queryLabelBatch(kind, batch, languages, tags) {
    const literals = batch.flatMap((form) => tags.map((tag) => `${JSON.stringify(form)}@${tag}`)).join(' ')
    let rows
    try {
      rows = await sparql(
        `SELECT DISTINCT ?name ?item ?links WHERE { VALUES ?name { ${literals} } ?item rdfs:label|skos:altLabel ?name . ${KIND_PATTERN[kind]} ?item wikibase:sitelinks ?links . }`,
        { maxAttempts: batch.length > 1 ? 3 : 8 },
      )
    } catch (error) {
      if (batch.length <= 1) throw error
      const mid = Math.ceil(batch.length / 2)
      await queryLabelBatch(kind, batch.slice(0, mid), languages, tags)
      await queryLabelBatch(kind, batch.slice(mid), languages, tags)
      return
    }
    const found = new Map(batch.map((form) => [form, new Map()]))
    for (const row of rows) found.get(row.name.value)?.set(row.item.value.replace(/^.*\//u, ''), Number(row.links.value))
    for (const [form, ids] of found) {
      const best = [...ids].sort((left, right) => right[1] - left[1]).slice(0, ITEMS_PER_NAME).map(([id]) => id)
      cache.set(labelKey(kind, languages, form), best)
    }
  }

  /** The items that have each form as a label or another name in the languages, asked forty forms at a time (splitting smaller if SPARQL times out). */
  async function itemsNamed(kind, forms, languages) {
    const tags = [...new Set([...languages, 'mul'])]
    const missing = [...new Set(forms)].filter((form) => !cache.has(labelKey(kind, languages, form)))
    for (let at = 0; at < missing.length; at += LABEL_BATCH) {
      await queryLabelBatch(kind, missing.slice(at, at + LABEL_BATCH), languages, tags)
    }
    return [...new Set(forms.flatMap((form) => cache.get(labelKey(kind, languages, form)) ?? []))]
  }

  /** What the build reads of items: classes, dates, coordinates, country, labels and descriptions in the languages. */
  async function items(ids, languages) {
    const missing = ids.filter((id) => !cache.has(`item\n${id}`))
    for (let at = 0; at < missing.length; at += 50) {
      const batch = missing.slice(at, at + 50)
      const answer = await api(`action=wbgetentities&props=claims|labels|descriptions|sitelinks&languages=${encodeURIComponent([...languages, 'en'].join('|'))}&languagefallback=1&ids=${batch.join('|')}`)
      if (!answer.entities) throw new Error('Wikidata gave no items')
      for (const id of batch) {
        const entity = answer.entities[id]
        if (!entity || entity.missing !== undefined) { cache.set(`item\n${id}`, null); continue }
        const claims = entity.claims ?? {}
        const text = (field) => Object.fromEntries(Object.entries(entity[field] ?? {}).map(([language, value]) => [language, value.value]))
        const coordinate = claims.P625?.[0]?.mainsnak?.datavalue?.value
        const classes = (claims.P31 ?? []).map((claim) => claim.mainsnak?.datavalue?.value?.id).filter(Boolean)
        const descriptions = text('descriptions')
        const spatialRole = classifySpatialRole(classes, { description: descriptions.en ?? '' })
        cache.set(`item\n${id}`, {
          qid: id,
          classes,
          spatialRole,
          approximate: isApproximateRole(spatialRole),
          labels: text('labels'),
          descriptions,
          born: yearOf(claims.P569),
          died: yearOf(claims.P570),
          inception: yearOf(claims.P571),
          dissolved: yearOf(claims.P576),
          point: isEarthCoordinate(coordinate) ? [coordinate.longitude, coordinate.latitude] : null,
          country: firstId(claims.P17) ?? null,
          sitelinks: Object.keys(entity.sitelinks ?? {}).length,
        })
      }
    }
    return ids.map((id) => cache.get(`item\n${id}`)).filter(Boolean)
  }

  const pick = (texts, languages) => languages.map((language) => texts?.[language]).find(Boolean) ?? texts?.en ?? Object.values(texts ?? {})[0] ?? ''

  return {
    items,
    /** Asks the names of many entries at once, so the lookups of each entry read the kept answers. */
    async prefetch(kind, forms, languages) { await items(await itemsNamed(kind, forms, languages), languages) },
    /** The label and description of an item in the first of the languages that has them. */
    describe(item, languages) {
      return { label: pick(item.labels, languages), description: pick(item.descriptions, languages) }
    },
    /**
     * People of the printed names: humans (never a fictional character) born no later than the book's last
     * year, those whose lives reach into the book's years first, then the best known. Each carries `foundBy`, the
     * printed forms that are its label or one of its other names.
     */
    async people(forms, languages, setting, limit = 4) {
      const found = (await items(await itemsNamed('person', forms, languages), languages)).filter(
        (item) => item.classes.includes(HUMAN)
          && isNotablePersonItem(item)
          && !(item.born > setting.endYear)
          && !(item.born === undefined && item.died > setting.endYear + 120),
      )
      const reaches = (item) => (item.born ?? item.died ?? Number.NEGATIVE_INFINITY) <= setting.endYear && (item.died ?? item.born ?? Number.POSITIVE_INFINITY) >= setting.startYear - 40
      const foundBy = (item) => [...new Set(forms)].filter((form) => (cache.get(labelKey('person', languages, form)) ?? []).includes(item.qid))
      return found.sort((left, right) => Number(reaches(right)) - Number(reaches(left)) || right.sitelinks - left.sitelinks).slice(0, limit).map((item) => ({ ...item, foundBy: foundBy(item) }))
    },
    /**
     * Places of the printed names: Earth items with valid coordinates that are no person, ship, name, or
     * extraterrestrial feature. A place founded or named after the book's years is kept, since a book may call
     * a land by a later name; its years are shown. Each returned item carries `spatialRole` (derived from P31)
     * and `approximate: spatialRole !== 'site'`.
     */
    async places(forms, languages, setting, limit = 5) {
      const found = (await items(await itemsNamed('place', forms, languages), languages)).filter(
        (item) => isValidEarthPoint(item.point)
          && (!item.globe || item.globe === EARTH_GLOBE)
          && !item.classes.some((id) => NOT_PLACE_CLASSES.has(id)),
      )
      return found.sort((left, right) => right.sitelinks - left.sitelinks).slice(0, limit).map((item) => {
        const spatialRole = spatialRoleOfItem(item)
        return { ...item, spatialRole, approximate: isApproximateRole(spatialRole) }
      })
    },
  }
}
