// Corpus suggestion licensing pre-check and GitHub Issue Form parser.
// Evaluates Norway/EU Life+70 copyright math for BOTH the original author and any
// translator/critical editor, checks transcription licenses against NC/ND rules,
// detects duplicates against Study's catalog, and produces deterministic GitHub labels
// and a helpful contributor checklist comment.

import { HISTORICAL_LITERATURE_WORKS } from '../corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../resource-catalog.mjs'

export const INTAKE_COMMENT_SENTINEL = '<!-- minnex-corpus-intake-check -->'
export const LIFE_PLUS_YEARS = 70

export const KNOWN_OPEN_HOSTS = Object.freeze([
  {
    id: 'standard-ebooks',
    label: 'Standard Ebooks',
    defaultLicense: 'CC0-1.0',
    trust: 'trusted-open',
    match: (host) => host === 'standardebooks.org' || host === 'www.standardebooks.org',
    note: 'Standard Ebooks editions are dedicated to the public domain (CC0 1.0); verify EU/Norway Life+70 for author and translator.',
  },
  {
    id: 'project-gutenberg',
    label: 'Project Gutenberg',
    defaultLicense: 'Public Domain (US)',
    trust: 'known-open',
    match: (host) => host === 'gutenberg.org' || host === 'www.gutenberg.org' || host === 'gutenberg.pglaf.org',
    note: 'Project Gutenberg follows US pre-1931 public domain rules; Norway/EU Life+70 must still hold for author and translator.',
  },
  {
    id: 'perseus',
    label: 'Perseus Digital Library',
    defaultLicense: 'CC-BY-SA-4.0',
    trust: 'trusted-open',
    match: (host, pathname) => host === 'www.perseus.tufts.edu'
      || host === 'data.perseus.org'
      || (host === 'raw.githubusercontent.com' && pathname.startsWith('/PerseusDL/')),
    note: 'Perseus Digital Library TEI texts are generally CC BY-SA 4.0; verify translator death year on English editions.',
  },
  {
    id: 'wikisource',
    label: 'Wikisource',
    defaultLicense: 'CC-BY-SA-4.0',
    trust: 'trusted-open',
    match: (host) => /^[a-z]{2,3}(?:-[a-z]{2,8})?\.wikisource\.org$/u.test(host),
    note: 'Wikisource transcriptions are CC BY-SA 4.0; verify original author and translator Life+70 status.',
  },
  {
    id: 'bokselskap',
    label: 'Bokselskap.no',
    defaultLicense: 'Public Domain / Open Norwegian edition',
    trust: 'known-nordic-open',
    match: (host) => host === 'bokselskap.no' || host === 'www.bokselskap.no',
    note: 'Norwegian literary editions; confirm the specific edition colophon permits open redistribution without NC/ND.',
  },
  {
    id: 'heimskringla',
    label: 'Heimskringla.no',
    defaultLicense: 'Public Domain (Nordic sagas)',
    trust: 'known-nordic-open',
    match: (host) => host === 'heimskringla.no' || host === 'www.heimskringla.no',
    note: 'Check translator/editor death year closely: older Nordic editions are PD, while modern contributor translations may remain in copyright.',
  },
  {
    id: 'runeberg',
    label: 'Project Runeberg',
    defaultLicense: 'Public Domain (Nordic Life+70)',
    trust: 'trusted-open',
    match: (host) => host === 'runeberg.org' || host === 'www.runeberg.org',
    note: 'Project Runeberg applies Nordic Life+70 rules to digitized editions.',
  },
  {
    id: 'nb-no',
    label: 'Nasjonalbiblioteket (NB.no)',
    defaultLicense: 'Public Domain (Fri bruk)',
    trust: 'known-nordic-open',
    match: (host) => host === 'nb.no' || host === 'www.nb.no',
    note: 'Confirm the NB.no record is marked "Fri bruk" / public domain (Life+70 for author, translator, and illustrators).',
  },
  {
    id: 'ebible',
    label: 'eBible.org',
    defaultLicense: 'Varies by translation',
    trust: 'known-open',
    match: (host) => host === 'ebible.org' || host === 'www.ebible.org',
    note: 'Verify the specific translation is Public Domain, CC0, CC BY, or CC BY-SA (never CC BY-NC or CC BY-ND).',
  },
])

const PRIVATE_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[::1\]|172\.(?:1[6-9]|2\d|3[01])\.)/iu
const NC_ND_RE = /(?:^|[^A-Za-z])(?:NC|ND)(?:$|[^A-Za-z])|non-?commercial|no-?derivatives|not eligible/iu
const OPEN_LICENSE_RE = /\b(?:CC0(?:[- ]1\.0)?|CC[- ]BY(?:[- ]SA)?(?:[- ](?:3\.0|4\.0))?|PDM|public domain mark)\b/iu
const ANCIENT_RE = /\b(?:ancient|antiquity|classical|medieval|pre-1[0-8]\d{2}|old norse|traditional|anonymous(?:\s+(?:ancient|medieval|saga|epic|folk))?|unknown\s+(?:ancient|medieval))\b/iu
const LIVING_RE = /\b(?:living|alive|still alive|still living|present|active|contemporary|born\s+19[3-9]\d|born\s+20\d{2}|b\.\s*19[3-9]\d|b\.\s*20\d{2})\b/iu
const TRANSLATION_NEEDED_RE = /\b(?:translation|critical|annotated|modern\s+edition|edited)\b/iu
const ORIGINAL_ONLY_RE = /^original\s+language\s+text\b/iu
const UNCLEAR_LICENSE_RE = /\b(?:unclear|unknown|still in copyright|needs review|all rights reserved|copyrighted)\b/iu

const FIELD_HEADING_MAP = [
  ['workTitle', /^work\s+title$/iu],
  ['originalLanguage', /^original\s+language$/iu],
  ['editionLanguage', /^edition\s+language$/iu],
  ['worldAndEra', /^world(?:,\s*region,)?\s+and\s+(?:historical\s+)?era$/iu],
  ['upstreamUrl', /^upstream\s+(?:https\s+)?url$/iu],
  ['authorName', /^original\s+author(?:\s+name)?$/iu],
  ['authorRights', /^original\s+author\s+death\s+year\s+or\s+open\s+license$/iu],
  ['editionKind', /^is\s+this\s+a\s+translation\s+or\s+(?:modern\s+)?critical\s+edition\??$/iu],
  ['translatorName', /^translator(?:\s+or\s+critical\s+editor)?(?:\s+name)?$/iu],
  ['translatorRights', /^translator\s*\/?\s*(?:critical\s+)?editor\s+death\s+year\s+or\s+open\s+license$/iu],
  ['sourceLicense', /^source\s*\/?\s*transcription\s+license$/iu],
  ['rightsProofUrl', /^(?:direct\s+)?rights\s*\/?\s*colophon\s+proof\s+url$/iu],
  ['notes', /^(?:additional\s+context|notes)$/iu],
  ['attestationsRaw', /^(?:licensing\s+)?attestations$/iu],
]

/** Normalizes a work title for case-, diacritic-, and punctuation-insensitive duplicate lookup. */
export function normalizeTitleForMatch(value) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^(?:the|a|an)\s+/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Normalizes an HTTPS URL for duplicate detection across hosts and trailing slashes. */
export function normalizeUrlForMatch(value) {
  if (typeof value !== 'string') return ''
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return ''
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '')
    const path = parsed.pathname.replace(/\/+$/u, '') || '/'
    const search = parsed.searchParams.toString()
    return `${host}${path}${search ? `?${search}` : ''}`
  } catch {
    return ''
  }
}

/** Validates an HTTPS URL and rejects private/loopback addresses. */
export function inspectHttpsUrl(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { valid: false, reason: 'URL is missing.' }
  }
  const trimmed = value.trim()
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { valid: false, reason: 'Not a valid URL.' }
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: `URL must use https:// (found ${parsed.protocol}).` }
  }
  if (!parsed.hostname || PRIVATE_HOST_RE.test(parsed.hostname)) {
    return { valid: false, reason: 'Private or loopback hosts are not allowed.' }
  }
  return { valid: true, url: parsed.toString(), host: parsed.hostname.toLowerCase(), pathname: parsed.pathname }
}

/** Classifies a validated HTTPS URL against known public-domain / open-license hosts. */
export function classifyOpenHost(urlString) {
  const inspected = inspectHttpsUrl(urlString)
  if (!inspected.valid) {
    return { known: false, hostId: null, label: null, trust: 'invalid', note: inspected.reason }
  }
  for (const entry of KNOWN_OPEN_HOSTS) {
    if (entry.match(inspected.host, inspected.pathname)) {
      return {
        known: true,
        hostId: entry.id,
        label: entry.label,
        defaultLicense: entry.defaultLicense,
        trust: entry.trust,
        note: entry.note,
      }
    }
  }
  return {
    known: false,
    hostId: null,
    label: inspected.host,
    trust: 'unclassified',
    note: `Host "${inspected.host}" is not on the pre-approved open-repository list and needs maintainer review.`,
  }
}

function parseAttestations(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { checkedCount: 0, totalCount: 0, allChecked: false, items: [] }
  }
  const items = []
  for (const line of raw.split(/\r?\n/u)) {
    const match = line.match(/^\s*[-*]\s*\[([ xX])\]\s+(.+)$/u)
    if (!match) continue
    items.push({ checked: match[1].toLowerCase() === 'x', label: match[2].trim() })
  }
  const checkedCount = items.filter((item) => item.checked).length
  return {
    checkedCount,
    totalCount: items.length,
    allChecked: items.length > 0 && checkedCount === items.length,
    items,
  }
}

function cleanFormValue(raw) {
  const trimmed = raw.trim()
  if (!trimmed || /^_no response_$/iu.test(trimmed)) return ''
  return trimmed
}

/**
 * Parses a GitHub Issue Form markdown body emitted by `.github/ISSUE_TEMPLATE/suggest-corpus.yml`.
 */
export function parseSuggestCorpusIssueBody(markdown) {
  const sections = new Map()
  const lines = String(markdown ?? '').split(/\r?\n/u)
  let currentHeading = null
  let buffer = []

  const flush = () => {
    if (currentHeading !== null) {
      sections.set(currentHeading, buffer.join('\n').trim())
    }
    buffer = []
  }

  for (const line of lines) {
    const headingMatch = line.match(/^###\s+(.+?)\s*$/u)
    if (headingMatch) {
      flush()
      currentHeading = headingMatch[1].trim()
    } else if (currentHeading !== null) {
      buffer.push(line)
    }
  }
  flush()

  const result = {
    workTitle: '',
    originalLanguage: '',
    editionLanguage: '',
    worldAndEra: '',
    upstreamUrl: '',
    authorName: '',
    authorRights: '',
    editionKind: '',
    translatorName: '',
    translatorRights: '',
    sourceLicense: '',
    rightsProofUrl: '',
    notes: '',
    attestations: { checkedCount: 0, totalCount: 0, allChecked: false, items: [] },
  }

  for (const [heading, body] of sections.entries()) {
    for (const [field, pattern] of FIELD_HEADING_MAP) {
      if (!pattern.test(heading)) continue
      if (field === 'attestationsRaw') {
        result.attestations = parseAttestations(body)
      } else {
        result[field] = cleanFormValue(body)
      }
      break
    }
  }
  return result
}

function extractDeathYear(text) {
  const trimmed = text.trim()
  // Explicit BCE/BC date (e.g. "c. 700 BCE", "425 BC", "died 44 BCE")
  const bceMatch = trimmed.match(/\b(\d{1,4})\s*(?:bce|bc)\b/iu)
  if (bceMatch) {
    return { deathYear: 1 - Number(bceMatch[1]), isBce: true }
  }
  // Explicit death prefix ("died 1905", "d. 1898", "† 1930")
  const diedMatch = trimmed.match(/(?:died|d\.|†)\s*(?:c\.\s*)?(\d{3,4})\b/iu)
  if (diedMatch) {
    return { deathYear: Number(diedMatch[1]), isBce: false }
  }
  // Lifespan range ("1837-1898", "1845–1905")
  const spanMatch = trimmed.match(/\b\d{3,4}\s*[–—-]\s*(\d{3,4})\b/u)
  if (spanMatch) {
    return { deathYear: Number(spanMatch[1]), isBce: false }
  }
  // Standalone year or "1898 CE"
  const standaloneMatch = trimmed.match(/^(?:c\.\s*)?(\d{1,4})(?:\s*(?:ce|ad))?$/iu)
  if (standaloneMatch) {
    return { deathYear: Number(standaloneMatch[1]), isBce: false }
  }
  // Bare 4-digit year inside a short note when not preceded by "born" / "b." / "published"
  const cleanWithoutBirth = trimmed.replace(/\b(?:born|b\.|published|pub\.)\s*\d{3,4}\b/giu, '')
  const fallbackMatch = cleanWithoutBirth.match(/\b(1\d{3}|20\d{2})\b/u)
  if (fallbackMatch) {
    return { deathYear: Number(fallbackMatch[1]), isBce: false }
  }
  return null
}

/**
 * Evaluates Norway/EU Life+70 copyright eligibility (deathYear <= referenceYear - 71)
 * or explicit open license (CC0 / CC BY / CC BY-SA without NC or ND).
 */
export function evaluateLifePlus70(rightsInput, referenceYear = new Date().getUTCFullYear()) {
  const cutoffYear = referenceYear - (LIFE_PLUS_YEARS + 1)
  const raw = typeof rightsInput === 'number' && Number.isInteger(rightsInput)
    ? String(rightsInput)
    : String(rightsInput ?? '').trim()

  if (!raw) {
    return {
      status: 'needs-review',
      code: 'rights_missing',
      cutoffYear,
      message: 'No death year or open license was provided.',
    }
  }
  if (NC_ND_RE.test(raw)) {
    return {
      status: 'fail',
      code: 'nc_nd_forbidden',
      cutoffYear,
      message: 'Non-Commercial (NC) or No-Derivatives (ND) terms are not eligible for the official catalog.',
    }
  }
  if (LIVING_RE.test(raw)) {
    return {
      status: 'fail',
      code: 'living_or_in_copyright',
      cutoffYear,
      message: `Creator is living or too recent for Norway/EU Life+70 (must have died in or before ${cutoffYear} for ${referenceYear}).`,
    }
  }
  if (OPEN_LICENSE_RE.test(raw)) {
    return {
      status: 'ok',
      code: 'open_license',
      cutoffYear,
      message: 'Explicit open license (CC0 / CC BY / CC BY-SA without NC or ND).',
    }
  }
  if (ANCIENT_RE.test(raw)) {
    return {
      status: 'ok',
      code: 'ancient_public_domain',
      cutoffYear,
      message: 'Ancient or pre-modern public-domain authorship.',
    }
  }

  const parsed = extractDeathYear(raw)
  if (!parsed) {
    return {
      status: 'needs-review',
      code: 'rights_unparsed',
      cutoffYear,
      message: `Could not verify a death year (<= ${cutoffYear}) or open SPDX license from "${raw}".`,
    }
  }

  if (parsed.isBce || parsed.deathYear <= cutoffYear) {
    return {
      status: 'ok',
      code: 'life_plus_70_ok',
      deathYear: parsed.deathYear,
      cutoffYear,
      message: parsed.isBce
        ? 'Author died in antiquity (BCE); clearly in the public domain.'
        : `Death year ${parsed.deathYear} satisfies Norway/EU Life+70 (<= ${cutoffYear} for ${referenceYear}).`,
    }
  }

  return {
    status: 'fail',
    code: 'life_plus_70_failed',
    deathYear: parsed.deathYear,
    cutoffYear,
    entersPublicDomainYear: parsed.deathYear + LIFE_PLUS_YEARS + 1,
    message: `Death year ${parsed.deathYear} is after the ${referenceYear} Norway/EU Life+70 cutoff (${cutoffYear}); copyright runs through ${parsed.deathYear + LIFE_PLUS_YEARS} (enters public domain ${parsed.deathYear + LIFE_PLUS_YEARS + 1}).`,
  }
}

/**
 * Checks whether a suggested work or upstream URL duplicates an existing entry in Study.
 */
export function findCatalogDuplicates(submission, {
  catalog = releaseResourceCatalog,
  works = HISTORICAL_LITERATURE_WORKS,
} = {}) {
  const normTitle = normalizeTitleForMatch(submission.workTitle)
  const normUrl = normalizeUrlForMatch(submission.upstreamUrl)
  const matches = []
  const seenKeys = new Set()

  const recordMatch = (kind, id, title, sourceUrl, reason) => {
    const key = `${kind}:${id}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    matches.push({ kind, id, title, sourceUrl: sourceUrl ?? null, reason })
  }

  for (const work of works) {
    const titles = [work.title, work.originalTitle].filter(Boolean).map(normalizeTitleForMatch)
    const slugTitle = normalizeTitleForMatch(work.id.replace(/-/gu, ' '))
    if (normTitle && (titles.includes(normTitle) || slugTitle === normTitle)) {
      recordMatch('work', work.id, work.title, null, `Matches existing work "${work.title}" (${work.id}).`)
    }
  }

  for (const resource of catalog) {
    const resUrl = normalizeUrlForMatch(resource.sourceUrl)
    const assetUrls = (resource.assets ?? []).map((asset) => normalizeUrlForMatch(asset.url)).filter(Boolean)
    if (normUrl && (resUrl === normUrl || assetUrls.includes(normUrl))) {
      recordMatch('resource', resource.id, resource.title, resource.sourceUrl, `Upstream URL matches catalog resource "${resource.id}".`)
      continue
    }
    if (normTitle && normalizeTitleForMatch(resource.title) === normTitle) {
      recordMatch('resource', resource.id, resource.title, resource.sourceUrl, `Title matches catalog resource "${resource.title}" (${resource.id}).`)
    }
  }

  return { found: matches.length > 0, matches }
}

function evaluateTranscriptionLicense(sourceLicense) {
  const raw = String(sourceLicense ?? '').trim()
  if (!raw) {
    return { status: 'needs-review', code: 'transcription_missing', message: 'Source / transcription license is missing.' }
  }
  if (NC_ND_RE.test(raw)) {
    return { status: 'fail', code: 'transcription_nc_nd_forbidden', message: 'Non-Commercial (NC) and No-Derivatives (ND) sources cannot be added to the official catalog.' }
  }
  if (UNCLEAR_LICENSE_RE.test(raw)) {
    return { status: 'needs-review', code: 'transcription_unclear', message: 'Source license is marked unclear or still in copyright and requires review.' }
  }
  return { status: 'ok', code: 'transcription_open', message: `Source license declared: ${raw}.` }
}

async function checkOnlineReachability(urlString, fetchImpl) {
  try {
    const response = await fetchImpl(urlString, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    })
    return { checked: true, ok: response.ok, status: response.status }
  } catch (error) {
    return { checked: true, ok: false, status: null, error: error.message }
  }
}

function statusBadge(status) {
  if (status === 'ok') return 'PASS'
  if (status === 'fail') return 'FAIL'
  return 'REVIEW'
}

function renderChecklistComment(report) {
  const lines = [
    INTAKE_COMMENT_SENTINEL,
    '## Corpus Licensing & Intake Check',
    '',
    report.duplicate.found
      ? `**Status:** Possible duplicate of an existing work in Minnex Study (\`${report.duplicate.matches[0].id}\`).`
      : report.decision === 'auto-ok'
        ? '**Status:** Passed all 4 automated licensing checks and ready for pack processing.'
        : '**Status:** Needs maintainer licensing review before processing.',
    '',
    `**Reference year:** ${report.referenceYear} (Norway/EU Life+70 death-year cutoff: **<= ${report.cutoffYear}**).`,
    '',
    '| Check | Status | Details |',
    '| --- | --- | --- |',
    `| 1. Work metadata & HTTPS URL | **${statusBadge(report.checks.url.status)}** | ${report.checks.url.message} |`,
    `| 2. Original author rights | **${statusBadge(report.checks.author.status)}** | ${report.checks.author.message} |`,
    `| 3. Translator / editor rights | **${statusBadge(report.checks.translator.status)}** | ${report.checks.translator.message} |`,
    `| 4. Transcription license & proof | **${statusBadge(report.checks.transcription.status)}** | ${report.checks.transcription.message} |`,
    `| 5. Duplicate check | **${report.duplicate.found ? 'DUPLICATE' : 'CLEAR'}** | ${report.duplicate.found ? report.duplicate.matches.map((m) => `\`${m.id}\` (${m.title})`).join(', ') : 'No matching work or URL found in the official catalog.'} |`,
  ]

  if (report.reasons.length > 0) {
    lines.push('', '### Items requiring attention')
    for (const reason of report.reasons) lines.push(`- ${reason}`)
  }

  lines.push(
    '',
    '### Next steps',
    '- **Want to build or test a local pack right away?** Validate your manifest or package locally with `minnex-study pack` (see `docs/contributing-corpus.md`).',
    '- **Is this book copyrighted or a modern translation you own personally?** It cannot join the official public catalog, but you can import it privately on your own device into `~/Minnex/Study/local-packs/` using **Add local book or pack** in Library (see `docs/creating-packs-and-worlds.md`).',
  )
  return `${lines.join('\n')}\n`
}

/**
 * Evaluates a corpus suggestion (either raw GitHub Issue Form markdown or a structured object).
 */
export async function evaluateCorpusIntake(input, options = {}) {
  const referenceYear = options.referenceYear ?? new Date().getUTCFullYear()
  const cutoffYear = referenceYear - (LIFE_PLUS_YEARS + 1)
  const submission = typeof input === 'string' ? parseSuggestCorpusIssueBody(input) : {
    workTitle: '',
    originalLanguage: '',
    editionLanguage: '',
    worldAndEra: '',
    upstreamUrl: '',
    authorName: '',
    authorRights: '',
    editionKind: '',
    translatorName: '',
    translatorRights: '',
    sourceLicense: '',
    rightsProofUrl: '',
    notes: '',
    attestations: { checkedCount: 0, totalCount: 0, allChecked: false, items: [] },
    ...input,
  }

  const reasons = []

  // 1. Metadata & HTTPS URL check
  const urlInspect = inspectHttpsUrl(submission.upstreamUrl)
  const hostInfo = classifyOpenHost(submission.upstreamUrl)
  let online = null
  if (urlInspect.valid && options.onlineCheck) {
    online = await checkOnlineReachability(urlInspect.url, options.fetchImpl ?? fetch)
  }

  let urlStatus = 'ok'
  let urlMessage = hostInfo.known
    ? `Valid HTTPS URL on known repository **${hostInfo.label}** (${hostInfo.defaultLicense}).`
    : hostInfo.note

  if (!submission.workTitle) {
    urlStatus = 'needs-review'
    urlMessage = 'Work title is missing.'
    reasons.push('Add the work title.')
  } else if (!urlInspect.valid) {
    urlStatus = 'fail'
    urlMessage = urlInspect.reason
    reasons.push(`Upstream URL check failed: ${urlInspect.reason}`)
  } else if (!hostInfo.known) {
    urlStatus = 'needs-review'
    reasons.push(hostInfo.note)
  } else if (online && !online.ok) {
    urlStatus = 'needs-review'
    urlMessage = `URL check returned HTTP ${online.status ?? 'network error'}.`
    reasons.push(`Upstream URL could not be reached via HEAD (${online.error ?? `HTTP ${online.status}`}).`)
  }

  // 2. Original author rights
  const authorCheck = evaluateLifePlus70(submission.authorRights, referenceYear)
  if (authorCheck.status !== 'ok') {
    reasons.push(`Original author rights: ${authorCheck.message}`)
  }

  // 3. Translator / critical editor rights (the translation copyright trap!)
  const editionKind = String(submission.editionKind ?? '').trim()
  const needsTranslatorCheck = Boolean(
    submission.translatorName
    || submission.translatorRights
    || (editionKind && !ORIGINAL_ONLY_RE.test(editionKind) && TRANSLATION_NEEDED_RE.test(editionKind)),
  )

  let translatorCheck
  if (!needsTranslatorCheck) {
    translatorCheck = {
      status: 'ok',
      code: 'original_text_no_translator',
      message: 'Original-language edition (no translator or modern critical editor declared).',
    }
  } else if (!submission.translatorRights) {
    translatorCheck = {
      status: 'needs-review',
      code: 'translator_rights_missing',
      message: 'Translation or critical edition selected, but no translator/editor death year or open license was supplied.',
    }
    reasons.push('Translator/editor trap: even when the original author died centuries ago, a translation or modern critical edition carries its own Norway/EU Life+70 copyright. Supply the translator/editor death year or explicit open license.')
  } else {
    const rawEval = evaluateLifePlus70(submission.translatorRights, referenceYear)
    translatorCheck = {
      ...rawEval,
      code: rawEval.status === 'fail' ? 'translator_in_copyright' : rawEval.code,
      message: rawEval.status === 'fail'
        ? `Translator/editor copyright trap: ${rawEval.message}`
        : rawEval.message,
    }
    if (translatorCheck.status !== 'ok') {
      reasons.push(translatorCheck.message)
    }
  }

  // 4. Source / transcription license, proof URL & attestations
  const transcriptionBase = evaluateTranscriptionLicense(submission.sourceLicense)
  const proofInspect = inspectHttpsUrl(submission.rightsProofUrl)
  const attestationsOk = submission.attestations?.totalCount === 0
    ? false
    : Boolean(submission.attestations?.allChecked)

  let transcriptionStatus = transcriptionBase.status
  const transcriptionParts = [transcriptionBase.message]
  if (transcriptionBase.status !== 'ok') {
    reasons.push(transcriptionBase.message)
  }
  if (!proofInspect.valid) {
    transcriptionStatus = transcriptionStatus === 'fail' ? 'fail' : 'needs-review'
    transcriptionParts.push(`Rights proof URL invalid: ${proofInspect.reason}`)
    reasons.push(`Provide a direct https:// colophon or license proof URL (${proofInspect.reason}).`)
  }
  if (submission.attestations && submission.attestations.totalCount > 0 && !attestationsOk) {
    transcriptionStatus = transcriptionStatus === 'fail' ? 'fail' : 'needs-review'
    transcriptionParts.push(`Only ${submission.attestations.checkedCount}/${submission.attestations.totalCount} licensing attestations checked.`)
    reasons.push('Complete all licensing attestation checkboxes on the issue form.')
  } else if (typeof input === 'string' && (!submission.attestations || submission.attestations.totalCount === 0)) {
    transcriptionStatus = transcriptionStatus === 'fail' ? 'fail' : 'needs-review'
    transcriptionParts.push('Licensing attestation checkboxes were not completed.')
    reasons.push('Check all licensing attestation boxes on the issue form.')
  }

  // 5. Duplicate detection
  const duplicate = findCatalogDuplicates(submission, {
    catalog: options.catalog ?? releaseResourceCatalog,
    works: options.works ?? HISTORICAL_LITERATURE_WORKS,
  })
  if (duplicate.found) {
    reasons.push(`Duplicate check: ${duplicate.matches[0].reason}`)
  }

  const allChecksOk = urlStatus === 'ok'
    && authorCheck.status === 'ok'
    && translatorCheck.status === 'ok'
    && transcriptionStatus === 'ok'

  const licenseLabel = allChecksOk ? 'license:auto-ok' : 'license:needs-review'
  const labels = [licenseLabel]
  if (duplicate.found) {
    labels.push('status:duplicate')
  } else if (allChecksOk) {
    labels.push('status:ready-for-processing')
  }

  const report = {
    decision: allChecksOk ? 'auto-ok' : 'needs-review',
    referenceYear,
    cutoffYear,
    submission,
    host: hostInfo,
    online,
    duplicate,
    checks: {
      url: { status: urlStatus, message: urlMessage },
      author: authorCheck,
      translator: translatorCheck,
      transcription: { status: transcriptionStatus, code: transcriptionBase.code, message: transcriptionParts.join(' ') },
    },
    labels,
    reasons,
    commentMarkdown: '',
  }
  report.commentMarkdown = renderChecklistComment(report)
  return report
}
