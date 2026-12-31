import { previewError } from './wikidata-preview-service.mjs'

const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_CACHE_TTL_MS = 15 * 60_000
const DEFAULT_CACHE_ENTRIES = 24
// Official polity pages embed the coded tables late in a multi-megabyte HTML
// document. Read enough to reach those tables; if the page is still larger,
// parse what arrived instead of failing the preview.
const MAX_RESPONSE_BYTES = 6_000_000
const CERTAINTY_WORDS = /\b(?:expert|inferred|suspected|undecided|uncoded|disputed|loading\.{0,3})\b/gi

// Live Seshat polity preview. The full databank is CC BY-NC-SA, so Memex never
// installs or redistributes it. A short structured extract is fetched only when
// the reader opens the preview, the same way Wikipedia is opened.
export class SeshatPreviewService {
  #cache = new Map()
  #cacheEntries
  #cacheTtlMs
  #fetch
  #timeoutMs

  constructor({
    cacheEntries = DEFAULT_CACHE_ENTRIES,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}) {
    this.#cacheEntries = cacheEntries
    this.#cacheTtlMs = cacheTtlMs
    this.#fetch = fetchImpl
    this.#timeoutMs = timeoutMs
  }

  async preview(sourceUrl) {
    const polity = parseSeshatPolityUrl(sourceUrl)
    const cached = this.#cache.get(polity.polityUrl)
    if (cached && cached.expiresAt > Date.now()) return cached.preview
    if (cached) this.#cache.delete(polity.polityUrl)

    const html = await fetchHtml(this.#fetch, new URL(polity.polityUrl), this.#timeoutMs)
    const parsed = parseSeshatPolityHtml(html, polity)
    if (!parsed.title || (!parsed.extract && parsed.facts.length === 0)) {
      throw previewError(404, 'seshat-preview-empty', 'Seshat does not have a readable page for this society.')
    }

    const preview = {
      extract: parsed.extract,
      facts: parsed.facts,
      language: 'en',
      sections: parsed.sections,
      title: parsed.title,
      url: polity.polityUrl,
    }
    this.#cache.set(polity.polityUrl, { expiresAt: Date.now() + this.#cacheTtlMs, preview })
    while (this.#cache.size > this.#cacheEntries) {
      const oldestKey = this.#cache.keys().next().value
      if (typeof oldestKey !== 'string') break
      this.#cache.delete(oldestKey)
    }
    return preview
  }
}

export function parseSeshatPolityUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw previewError(400, 'invalid-seshat-url', 'This is not a valid Seshat society link.')
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || url.username || url.password || url.port || (host !== 'seshat-db.com' && host !== 'www.seshat-db.com')) {
    throw previewError(400, 'invalid-seshat-url', 'This is not a valid Seshat society link.')
  }
  const match = /^\/core\/polity\/([A-Za-z0-9_]+)\/?$/.exec(url.pathname)
  if (!match) throw previewError(400, 'invalid-seshat-url', 'This is not a valid Seshat society link.')
  return { id: match[1], polityUrl: `https://seshat-db.com/core/polity/${match[1]}` }
}

export function parseSeshatPolityHtml(html, polity = { id: '', polityUrl: '' }) {
  const title = decodeEntities(firstMatch(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i)).replace(/\s+/g, ' ').trim()
  const description = extractGeneralDescription(html)
  const tables = parseVariableTables(html)
  const facts = pickInspectorFacts(tables)
  const sections = groupTableSections(tables)
  return {
    extract: description,
    facts,
    sections,
    title: title || humanizeSeshatId(polity.id),
  }
}

function extractGeneralDescription(html) {
  const matches = [...html.matchAll(/General Description/gi)]
  const start = matches.at(-1)?.index ?? -1
  if (start < 0) return ''
  const slice = html.slice(start, start + 20_000)
  const text = decodeEntities(slice.replace(/<[^>]+>/g, ' '))
    .replace(/General Description/i, '')
    .replace(/Population and political organization[\s\S]*$/i, '')
    .replace(/\[\d+]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length < 80 || /Add one more here/i.test(text)) return ''
  return text.slice(0, 2_400)
}

// Exported so tests can drive the production parse path (table HTML → rows) rather
// than only the formatter's public grammar.
export function parseVariableTables(html) {
  const rows = []
  const seen = new Set()
  for (const table of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    for (const row of table.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((match) => decodeEntities(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
      if (cells.length < 2) continue
      const label = cells[0]
      if (!label || /^(variable|coded value|year)/i.test(label)) continue
      const value = cleanCodedValue(cells[1])
      if (!value || /^loading/i.test(value)) continue
      const key = `${label}|${value}|${cells[2] ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({
        label,
        value,
        years: cells[2] && !/^see more$/i.test(cells[2]) ? cells[2] : null,
      })
    }
  }
  return rows
}

function cleanCodedValue(value) {
  if (value.includes('${')) return ''
  // `inferred present` / `inferred absent` are coded values the formatter voices as
  // "Probably present/absent" — keep them whole so the certainty survives to readers.
  const inferredCode = /^\s*inferred\s+(present|absent)\s*$/i.exec(value)
  if (inferredCode) return `inferred ${inferredCode[1].toLowerCase()}`
  return value
    .replace(CERTAINTY_WORDS, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:.\-–]+|[\s:.\-–]+$/g, '')
    .trim()
}

function pickInspectorFacts(rows) {
  const wanted = [
    'Capital',
    'Original Name',
    'Duration',
    'Peak Years',
    'Language',
    'Linguistic Family',
    'Religion Genus',
    'Religion Family',
    'Polity Population',
    'Polity Territory',
    'Population of the Largest Settlement',
    'Degree of Centralization',
    'Succeeding Entity',
    'Preceding Entity',
    'Administrative Level',
    'Settlement Hierarchy',
    'Professional Soldier',
    'Written Record',
    'Formal Legal Code',
    'Road',
  ]
  const picked = []
  const used = new Set()
  for (const label of wanted) {
    const matches = rows.filter((row) => row.label.toLowerCase() === label.toLowerCase())
    if (matches.length === 0) continue
    const combined = uniqueValues(matches.map((row) => formatFactValue(row)).filter(Boolean))
    if (combined.length === 0) continue
    picked.push({ label, value: combined.join('; ') })
    for (const row of matches) used.add(row)
  }
  return picked
}

function groupTableSections(rows) {
  const identity = takeLabels(rows, ['Capital', 'Original Name', 'Alternative Name', 'Duration', 'Peak Years'])
  const language = takeLabels(rows, ['Language', 'Linguistic Family'])
  const religion = takeLabels(rows, ['Religion Genus', 'Religion Family', 'Alternate Religion'])
  const scale = takeLabels(rows, ['Polity Population', 'Polity Territory', 'Population of the Largest Settlement'])
  const organization = takeLabels(rows, ['Degree of Centralization', 'Administrative Level', 'Settlement Hierarchy', 'Military Level', 'Religious Level'])
  const present = rows
    .filter((row) => /^(?:inferred\s+)?(present|absent)/i.test(row.value) && /^(Professional |Written |Formal |Road|Port|Bridge|Market|Irrigation |Court|Judge|Script|Philosophy|History|Calendar|Iron|Steel|Horse|Sword|Helmet)/i.test(row.label))
    .slice(0, 24)
    .map((row) => ({ label: row.label, value: formatFactValue(row) }))
    .filter((fact) => fact.value)
  return [
    { heading: 'People and place', facts: identity },
    { heading: 'Language and belief', facts: [...language, ...religion] },
    { heading: 'How large it was', facts: scale },
    { heading: 'How it was organized', facts: organization },
    { heading: 'What was present', facts: present },
  ].filter((section) => section.facts.length > 0)
}

// Seshat's own field names read as reader labels ("Polity Population" → "People");
// fields sharing a reader label ("Original Name" and "Alternative Name" → "Also
// called") merge into one row. An unmapped field keeps its own name.
const READER_LABELS = new Map([
  ['Original Name', 'Also called'],
  ['Alternative Name', 'Also called'],
  ['Duration', 'When'],
  ['Peak Years', 'At its peak'],
  ['Linguistic Family', 'Language family'],
  ['Religion Genus', 'Religion'],
  ['Religion Family', 'Religion family'],
  ['Alternate Religion', 'Also practiced'],
  ['Polity Population', 'People'],
  ['Polity Territory', 'Land'],
  ['Population of the Largest Settlement', 'Largest city'],
  ['Degree of Centralization', 'How centralized'],
  ['Administrative Level', 'Levels of administration'],
  ['Settlement Hierarchy', 'Settlement levels'],
  ['Military Level', 'Military levels'],
  ['Religious Level', 'Religious levels'],
])

function readerLabel(label) {
  return READER_LABELS.get(label) ?? label
}

function takeLabels(rows, labels) {
  const wanted = new Set(labels.map((label) => label.toLowerCase()))
  const grouped = new Map()
  for (const row of rows) {
    if (!wanted.has(row.label.toLowerCase())) continue
    const label = readerLabel(row.label)
    const list = grouped.get(label) ?? []
    let value = formatFactValue(row)
    // Under the "People" label a trailing unit word restates the label; drop it.
    if (label === 'People') value = value.replace(/ people\b/, '')
    if (value) list.push(value)
    grouped.set(label, list)
  }
  return [...grouped.entries()]
    .map(([label, values]) => ({ label, value: uniqueValues(values).join('; ') }))
    .filter((fact) => fact.value)
}

// Seshat table values reach readers as sentences, never database notation (issue #52;
// design/knowledge-details-log.md bug 4): `[ 50,000,000 to 60,000,000 ] people` reads
// "about 50 to 60 million people", `5,800,000 km2` reads "about 5.8 million square
// kilometers", and a `(31 BCE 284 CE)` year pair reads "31 BCE to 284 CE". The rules
// are grammar over the stored rows — brackets, ranges, units, magnitudes, and year
// parentheticals — never per-realm strings; a value the grammar cannot parse passes
// through with only the notation cleaned away. Exported for direct testing.
export function humanizeSeshatValue(rawValue, rawYears) {
  let value = String(rawValue ?? '').trim()
  let approximate = false

  // `[ A to B ]` / `[A, B]` bracket ranges are Seshat's uncertainty notation. Only a
  // comma followed by whitespace is list punctuation — digit-grouping commas stay.
  value = value.replace(/\[\s*([^\]]*?)\s*\]/g, (unused, inner) => {
    approximate = true
    return inner.replace(/,\s+/g, ' to ')
  })

  // Unit cleanup before magnitude collapsing.
  value = value.replace(/\bkm\s*\^?\s*2\b/gi, 'square kilometers').replace(/\bkm²\b/g, 'square kilometers')

  // Collapse comma-grouped magnitudes to million-words: a range shares one magnitude
  // word ("50 to 60 million"); a lone figure keeps its own ("about 5.8 million").
  const numberToken = /\d{1,3}(?:,\d{3})+(?:\.\d+)?/g
  const numbers = value.match(numberToken) ?? []
  const allMillions = numbers.length > 0 && numbers.every((token) => Number(token.replace(/,/g, '')) >= 1_000_000)
  if (allMillions) {
    approximate = true
    const inMillions = (token) => {
      const millions = Number(token.replace(/,/g, '')) / 1_000_000
      const rounded = Math.round(millions * 10) / 10
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    }
    value = value.replace(new RegExp(`(${numberToken.source})(\\s+to\\s+)(${numberToken.source})`, 'g'),
      (unused, first, joiner, second) => `${inMillions(first)} to ${inMillions(second)} million`)
    value = value.replace(numberToken, (token) => `${inMillions(token)} million`)
    value = value.replace(/million million/g, 'million')
  }

  // Present/absent codes read as words.
  value = value
    .replace(/^inferred present$/i, 'Probably present')
    .replace(/^inferred absent$/i, 'Probably absent')
    .replace(/^present$/i, 'Present')
    .replace(/^absent$/i, 'Absent')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // A bare no-data token is not a fact: "uncoded" wrapped in uncertainty brackets
  // would otherwise read "about uncoded", a quantified estimate of a non-value —
  // and a bracket whose content already cleaned away must not leave a bare "about".
  if (!value || /^(?:uncoded|unknown|uncertain|unclear)$/i.test(value)) return ''

  if (approximate && !/^about /i.test(value)) value = `about ${value}`

  const years = humanizeSeshatYears(rawYears)
  return years ? `${value} ${years}` : value
}

// `100 CE` reads "around 100 CE"; a `31 BCE 284 CE` pair (the source omits the
// separator) reads "31 BCE to 284 CE"; anything else joins with a dash — never
// parentheses, which the fact sheet forbids as notation.
function humanizeSeshatYears(rawYears) {
  const years = String(rawYears ?? '').trim()
  if (!years) return ''
  const pair = /^(\d+\s*(?:BCE|CE))\s+(\d+\s*(?:BCE|CE))$/i.exec(years)
  if (pair) return `${pair[1]} to ${pair[2]}`
  if (/^\d+\s*(?:BCE|CE)$/i.test(years)) return `around ${years}`
  return `— ${years}`
}

function formatFactValue(row) {
  return humanizeSeshatValue(row.value, row.years)
}

function uniqueValues(values) {
  const seen = new Set()
  const result = []
  for (const value of values) {
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

function firstMatch(html, pattern) {
  const match = pattern.exec(html)
  return match ? match[1] : ''
}

function humanizeSeshatId(id) {
  if (!id) return 'Seshat society'
  return id.replace(/_/g, ' ')
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
}

async function fetchHtml(fetchImpl, endpoint, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetchImpl(endpoint, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'user-agent': 'Minnex.Study/0.8 (https://minnex.app/study)',
      },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (response.status === 429) throw previewError(503, 'seshat-busy', 'Seshat is busy right now. Try again in a moment.')
    if (response.status === 404) throw previewError(404, 'seshat-not-found', 'Seshat does not have this society page anymore.')
    if (!response.ok) throw previewError(502, 'seshat-unavailable', 'Seshat could not provide this preview right now.')
    const finalUrl = typeof response.url === 'string' && response.url ? response.url : endpoint.href
    let finalHost
    try {
      finalHost = new URL(finalUrl).hostname.toLowerCase()
    } catch {
      finalHost = ''
    }
    if (finalHost && finalHost !== 'seshat-db.com' && finalHost !== 'www.seshat-db.com') {
      throw previewError(502, 'seshat-unavailable', 'Seshat could not provide this preview right now.')
    }
    if (!response.body) return ''
    const chunks = []
    let bytes = 0
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
        if (bytes > MAX_RESPONSE_BYTES) {
          await reader.cancel()
          break
        }
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks).toString('utf8')
  } catch (error) {
    if (error?.requestProblem) throw error
    if (error?.name === 'AbortError') throw previewError(504, 'seshat-timeout', 'Seshat took too long to answer. Try again in a moment.')
    throw previewError(502, 'seshat-unavailable', 'Seshat could not be reached right now.')
  } finally {
    clearTimeout(timer)
  }
}
