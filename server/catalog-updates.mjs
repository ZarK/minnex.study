// The catalog changes without an app release. A small document names new Works, each a link to an
// edition at its publisher, and any linked resource withdrawn because its rights turned out wrong.
// It is read after a start, kept in the cache folder, and applied at the next start, so a reader
// offline keeps the catalog they had. The document carries no signature, so nothing in it is
// trusted beyond the shape checked here: it holds data only, only the fields named below reach the
// catalog, every file comes from a publisher on the list, and rules for placing files are plain
// templates, never patterns.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

import { HISTORICAL_LITERATURE_WORKS } from './corpus/historical-literature-works.mjs'
import { RESOURCE_CATEGORIES } from './resource-categories.mjs'
import { releaseResourceCatalog } from './resource-catalog.mjs'

export const CATALOG_UPDATE_FORMAT = 'minnex.study.catalog/1'
const ACCEPTED_CATALOG_FORMATS = new Set([CATALOG_UPDATE_FORMAT, 'memex.study.catalog/1'])
const MAXIMUM_DOCUMENT_BYTES = 8 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 20_000

// The publishers a linked Work may download from: Wikisource in every language.
const LINK_HOSTS = new Set(['raw.githubusercontent.com', 'gutenberg.pglaf.org', 'www.gutenberg.org', 'runeberg.org'])
const WIKISOURCE_HOST_RE = /^[a-z]{2,3}(?:-[a-z]{2,8})?\.wikisource\.org$/u
const FORMATS = new Set(['standard-ebooks', 'gutenberg-text', 'wikisource-pages', 'wikisource-mainspace', 'gutenberg-html', 'epub', 'perseus-tei', 'runeberg'])
// The shelves a linked Work may stand on; maps are not books.
const BOOK_SHELVES = new Set(RESOURCE_CATEGORIES.map((category) => category.id).filter((id) => id !== 'maps'))
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/u
const SHA256_RE = /^[0-9a-f]{64}$/u

const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 2000

export function isLinkHost(hostname) {
  return LINK_HOSTS.has(hostname) || WIKISOURCE_HOST_RE.test(hostname)
}

function isLinkedAsset(asset) {
  if (!asset || !ID_RE.test(asset.id ?? '') || !text(asset.name) || !SHA256_RE.test(asset.sha256 ?? '') || !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0) return false
  if (asset.webPage !== undefined && typeof asset.webPage !== 'boolean') return false
  try {
    const url = new URL(asset.url)
    return url.protocol === 'https:' && isLinkHost(url.hostname)
  } catch {
    return false
  }
}

// The fields of an edition row that data may set for the formats whose structure is found in the
// source, each with the shape it must have. Nothing else reaches the row.
const small = (value, limit) => Number.isSafeInteger(value) && value >= 0 && value <= limit
const EDITION_FIELDS = {
  textAssetId: (value, assetIds) => assetIds.includes(value),
  indexAssetId: (value, assetIds) => assetIds.includes(value),
  wiki: (value) => typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z]{2,8})?$/u.test(value),
  title: text,
  pageTitles: (value, assetIds) => Array.isArray(value) && value.length <= 2048 && value.every((pair) => Array.isArray(pair) && pair.length === 2 && assetIds.includes(pair[0]) && text(pair[1])),
  transcludedPages: (value, assetIds) => Array.isArray(value) && value.length <= 2048 && value.every((entry) => Array.isArray(entry) && entry.length === 3 && assetIds.includes(entry[0]) && text(entry[1]) && small(entry[2], 100_000)),
  fromPage: (value) => small(value, 100_000),
  toPage: (value) => small(value, 100_000),
  divisionLevels: (value) => Array.isArray(value) && value.length > 0 && value.length <= 6 && value.every((level) => Number.isSafeInteger(level) && level >= 1 && level <= 6),
  leaveOutDivisions: (value) => Array.isArray(value) && value.length <= 200 && value.every(text),
  unproofreadPages: (value) => Array.isArray(value) && value.length <= 2048 && value.every((page) => typeof page === 'string' && /^\d{4}$/u.test(page)),
  encoding: (value) => typeof value === 'string' && /^[a-z0-9-]{2,20}$/u.test(value),
  damagedCharacters: (value) => small(value, 1000),
  unitLevel: (value) => value === 'paragraph',
  spaceAtEmphasisTags: (value) => value === true,
}

// A rule is a pair of templates, ["chapter-{1}-{2}", "b{1}/c{2}"]: each {n} stands for a number.
const TEMPLATE_RE = /^(?:[a-z0-9-]|\{[1-9]\}){1,64}$/u
const PATH_TEMPLATE_RE = /^(?:[a-z0-9/-]|\{[1-9]\}){1,64}$/u

function isDivisionRule(rule) {
  return Array.isArray(rule) && rule.length === 2 && TEMPLATE_RE.test(rule[0] ?? '') && PATH_TEMPLATE_RE.test(rule[1] ?? '')
}

function placeAsset(rule, assetId) {
  const numbers = []
  const pattern = rule[0].replace(/\{[1-9]\}/gu, (slot) => {
    numbers.push(slot[1])
    return '(\\d{1,4})'
  })
  const match = assetId.match(new RegExp(`^${pattern}$`, 'u'))
  if (!match) return null
  return rule[1].replace(/\{([1-9])\}/gu, (slot, number) => match[numbers.indexOf(number) + 1] ?? slot)
}

function isWorkEntry(entry) {
  const { work, edition, resource } = entry ?? {}
  if (!ID_RE.test(work?.id ?? '') || !text(work.title) || !Array.isArray(work.authors) || !work.authors.every(text)) return false
  if (!ID_RE.test(edition?.id ?? '') || !text(edition.label) || !text(edition.language) || !FORMATS.has(edition.format)) return false
  if (!Array.isArray(edition.spinePaths) || edition.spinePaths.length === 0 || !edition.spinePaths.every(text)) return false
  if (edition.divisionRules !== undefined && !(Array.isArray(edition.divisionRules) && edition.divisionRules.every(isDivisionRule))) return false
  if (!ID_RE.test(resource?.id ?? '') || !['title', 'summary', 'sourceName', 'sourceUrl', 'publishedVersion', 'rights', 'attribution', 'scope'].every((field) => text(resource[field]))) return false
  if (!Array.isArray(resource.assets) || resource.assets.length === 0 || resource.assets.length > 2048 || !resource.assets.every(isLinkedAsset)) return false
  if (resource.category !== undefined && !BOOK_SHELVES.has(resource.category)) return false
  const assetIds = resource.assets.map((asset) => asset.id)
  if (!Object.entries(EDITION_FIELDS).every(([field, valid]) => edition[field] === undefined || valid(edition[field], assetIds))) return false
  const validator = resource.validator
  if (validator?.divisionsSha256 !== undefined && !SHA256_RE.test(validator.divisionsSha256)) return false
  if (validator?.samples !== undefined && !(Array.isArray(validator.samples) && validator.samples.every((sample) => Array.isArray(sample) && sample.length === 3 && text(sample[0]) && Number.isSafeInteger(sample[1]) && text(sample[2])))) return false
  return validator?.kind === 'chaptered-prose' && Number.isSafeInteger(validator.books) && Number.isSafeInteger(validator.units) && Number.isSafeInteger(validator.words)
}

/** True for a document this release can apply. Anything else is ignored whole. */
export function isCatalogUpdate(document) {
  if (!ACCEPTED_CATALOG_FORMATS.has(document?.format) || !Number.isSafeInteger(document.revision) || document.revision < 1) return false
  if (!Array.isArray(document.works) || !document.works.every(isWorkEntry)) return false
  return Array.isArray(document.withdrawn) && document.withdrawn.every((entry) => ID_RE.test(entry?.id ?? '') && text(entry.reason))
}

// An edition row of the Work table, from data: a file's place in the division tree is a list of
// rules, and every text file is an asset other than the package and the endnotes.
function editionFromData(edition, resource) {
  const assetIds = resource.assets.map((asset) => asset.id)
  const textAssetIds = assetIds.filter((id) => id !== edition.packageAssetId && id !== edition.endnotesAssetId)
  return {
    id: edition.id,
    label: edition.label,
    language: edition.language,
    format: edition.format,
    ...(edition.packageAssetId ? { packageAssetId: edition.packageAssetId } : {}),
    ...(edition.endnotesAssetId ? { endnotesAssetId: edition.endnotesAssetId } : {}),
    ...(edition.dividerAssetIds ? { dividerAssetIds: edition.dividerAssetIds } : {}),
    ...Object.fromEntries(Object.keys(EDITION_FIELDS).filter((field) => edition[field] !== undefined).map((field) => [field, edition[field]])),
    ...(['gutenberg-html', 'epub', 'perseus-tei'].includes(edition.format) && edition.textAssetId === undefined ? { textAssetId: assetIds[0] } : {}),
    spinePaths: edition.spinePaths,
    resourceId: resource.id,
    assetIds,
    textAssetIds,
    divisionPath: (assetId) => {
      for (const rule of edition.divisionRules ?? []) {
        const path = placeAsset(rule, assetId)
        if (path) return path
      }
      return assetId
    },
  }
}

/**
 * Applies a document to the catalog of this run. A new Work joins the Work table and the catalog;
 * an id the release already has is left as it is, so a document can never replace a reviewed pin.
 * A withdrawn resource leaves the catalog offers, and an installed copy keeps working.
 */
export function applyCatalogUpdate(document, works = HISTORICAL_LITERATURE_WORKS, catalog = releaseResourceCatalog) {
  for (const { work, edition, resource } of document.works) {
    if (works.some((candidate) => candidate.id === work.id) || catalog.some((candidate) => candidate.id === resource.id)) continue
    works.push({
      id: work.id,
      title: work.title,
      authors: work.authors,
      ...(work.originalTitle ? { originalTitle: work.originalTitle } : {}),
      ...(work.originalLanguage ? { originalLanguage: work.originalLanguage } : {}),
      ...(work.firstPublished ? { firstPublished: work.firstPublished } : {}),
      editions: [editionFromData(edition, resource)],
    })
    const { id, title, summary, sourceName, sourceUrl, publishedVersion, rights, attribution, scope, language, languageName } = resource
    catalog.push({
      id, title, summary, sourceName, sourceUrl, publishedVersion, rights, attribution, scope,
      ...(language ? { language, languageName } : {}),
      ...(resource.shelf ? { shelf: resource.shelf } : {}),
      kind: 'corpus',
      category: resource.category ?? 'historical-novels',
      reviewedVersion: resource.publishedVersion,
      estimatedDownloadBytes: resource.assets.reduce((total, asset) => total + asset.bytes, 0),
      requiredDiskBytes: resource.assets.reduce((total, asset) => total + asset.bytes, 0) * 4,
      dependentCapabilities: [`${work.title} reading`, `${work.title} search`],
      // A pinned web page (a Gutenberg HTML book, a Runeberg page) is HTML itself.
      assets: resource.assets.map(({ id: assetId, name, url, bytes, sha256, webPage }) => ({ id: assetId, name, url, bytes, sha256, kind: 'download', ...(webPage === true ? { webPage: true } : {}) })),
      validator: {
        kind: 'chaptered-prose',
        workId: work.id,
        editionId: edition.id,
        books: resource.validator.books,
        firstBook: resource.validator.firstBook,
        lastBook: resource.validator.lastBook,
        units: resource.validator.units,
        words: resource.validator.words,
        footnotes: resource.validator.footnotes,
        ...(resource.validator.divisionsSha256 ? { divisionsSha256: resource.validator.divisionsSha256 } : {}),
        ...(resource.validator.samples ? { samples: resource.validator.samples } : {}),
      },
    })
  }
  for (const { id, reason } of document.withdrawn) {
    const resource = catalog.find((candidate) => candidate.id === id)
    if (resource) resource.withdrawn = reason
  }
}

/** The document kept by an earlier run, applied before anything reads the catalog. */
export async function loadCatalogUpdate(file) {
  try {
    const document = JSON.parse(await readFile(file, 'utf8'))
    if (!isCatalogUpdate(document)) return 0
    applyCatalogUpdate(document)
    return document.revision
  } catch (error) {
    // Study always opens: a kept document that cannot apply is ignored, and a newer one replaces it.
    if (error.code !== 'ENOENT') console.warn(`The catalog update could not be applied: ${error.message}`)
    return 0
  }
}

async function readLimited(response) {
  if (!response.body) {
    const body = await response.text()
    return body.length > MAXIMUM_DOCUMENT_BYTES ? null : body
  }
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > MAXIMUM_DOCUMENT_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// A Work once offered may be on a device, so a newer document keeps it, or withdraws it by name.
async function keepsEveryWork(file, document) {
  try {
    const kept = JSON.parse(await readFile(file, 'utf8'))
    const ids = new Set(document.works.map((entry) => entry.work.id))
    return (kept.works ?? []).every((entry) => ids.has(entry.work.id))
  } catch {
    return true
  }
}

/**
 * Asks for a newer document and keeps it for the next start when a catalog URL is explicitly
 * configured (MINNEX_STUDY_CATALOG_URL). Defaults to disabled/no-op so startup never contacts a
 * private or unconfigured host. Every failure is silent.
 */
export async function refreshCatalogUpdate(file, currentRevision, { fetchImplementation = fetch, url = process.env.MINNEX_STUDY_CATALOG_URL ?? '' } = {}) {
  if (typeof url !== 'string' || url.trim() === '') return false
  try {
    const response = await fetchImplementation(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: 'follow' })
    if (!response.ok) return false
    if (Number(response.headers?.get('content-length')) > MAXIMUM_DOCUMENT_BYTES) return false
    const body = await readLimited(response)
    if (body === null) return false
    const document = JSON.parse(body)
    if (!isCatalogUpdate(document) || document.revision <= currentRevision) return false
    if (!(await keepsEveryWork(file, document))) return false
    await mkdir(dirname(file), { recursive: true })
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, body, { encoding: 'utf8', flag: 'wx' })
      await rename(temporary, file)
    } finally {
      await rm(temporary, { force: true })
    }
    return true
  } catch {
    return false
  }
}
