// Dynamic CatalogRegistry (`minnex.catalog/1`): unifies the built-in official catalog,
// optional persisted 3rd-party HTTPS publisher feeds (<studyHome>/catalog-sources.json),
// and auto-discovered private local packs (<studyHome>/local-packs/<packId>/).
//
// Security boundaries:
// - Official catalog entries are immutable and can never be shadowed by publisher feeds or local packs.
// - Publisher feeds must be HTTPS, resolve solely to public IP addresses (SSRF/private-IP refusal at
//   every redirect hop), pin every asset by HTTPS URL + positive byte size + 64-hex SHA-256, and
//   declare a valid SPDX or LicenseRef-<Slug> license (never "unknown" or "LicenseRef-User-Personal").
// - Local packs live strictly in <studyHome>/local-packs/<packId>/ with origin "local" and
//   LicenseRef-User-Personal, isolated from the shared downloadable pack store.

import { createHash, randomUUID } from 'node:crypto'
import { lookup as defaultDnsLookup } from 'node:dns/promises'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'

import { MANIFEST_FILE, PACK_FORMAT, readAcceptances, recordAcceptance } from '@tjalve/minnex-packs'

import { syncStudyCorpusResources } from '../corpus/corpus-registry.mjs'
import { readStudyNamePack, validateStudyCorpusManifest } from '../corpus/local-corpus-adapter.mjs'
import { NAME_PACK_ASSET_ID } from '../corpus/work-names.mjs'
import { RESOURCE_CATEGORIES } from '../resource-categories.mjs'
import { releaseResourceCatalog } from '../resource-catalog.mjs'
import { isShowcaseResourceId } from '../showcases/showcase-installer.mjs'
import {
  LOCAL_PACK_LIMITS,
  USER_PERSONAL_SPDX,
  isValidSpdxExpression,
  packLicense,
} from '../resource-packs.mjs'

export const CATALOG_FEED_FORMAT = 'minnex.catalog/1'
export const CATALOG_SOURCES_FORMAT = 'minnex.catalog-sources/1'
export const LICENSE_ACCEPTANCES_FORMAT = 'minnex.license-acceptances/1'

const MAXIMUM_FEED_BYTES = 4 * 1024 * 1024
const MAXIMUM_REDIRECTS = 3
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u
const SHA256_RE = /^[0-9a-f]{64}$/u
const PACK_KIND_TO_RESOURCE_KIND = Object.freeze({
  corpus: 'corpus',
  map: 'map',
  data: 'evidence',
  evidence: 'evidence',
})
const VALID_CATEGORIES = new Set(RESOURCE_CATEGORIES.map((category) => category.id))
const WINDOWS_DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu
const ILLEGAL_SEGMENT_CHARS_RE = /[\\:*?"<>|]/u

function hasControlCharacter(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isNonEmptyText = (value, maxLength = 2000) => typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength

export class CatalogError extends Error {
  constructor(code, message, { status = 400, details = {} } = {}) {
    super(message)
    this.name = 'CatalogError'
    this.code = code
    this.status = status
    this.details = details
    this.requestProblem = { status, code, message }
  }
}

/** Validates relative pack file paths against contracts/packs.md cross-OS path rules. */
export function isSafePackFilePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) return false
  if (value.startsWith('/') || value.endsWith('/')) return false
  const segments = value.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return false
    if (ILLEGAL_SEGMENT_CHARS_RE.test(segment) || hasControlCharacter(segment)) return false
    if (segment.endsWith('.') || segment.endsWith(' ')) return false
    const trimmedBase = segment.replace(/\s+\./u, '.')
    if (WINDOWS_DEVICE_RE.test(trimmedBase)) return false
  }
  return true
}

function canonicalIpv6(address) {
  try {
    return new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase()
  } catch {
    return address.toLowerCase()
  }
}

function ipv6ToBytes(address) {
  const normalized = canonicalIpv6(address)
  if (isIP(normalized) !== 6) return null
  let core = normalized
  const dotted = core.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/u)
  if (dotted) {
    const quad = dotted[1].split('.').map(Number)
    if (quad.some((part) => part > 255)) return null
    core = `${core.slice(0, dotted.index)}${((quad[0] << 8) | quad[1]).toString(16)}:${((quad[2] << 8) | quad[3]).toString(16)}`
  }
  const compressed = core.includes('::')
  const [head, tail = ''] = compressed ? core.split('::') : [core, '']
  const headGroups = head ? head.split(':') : []
  const tailGroups = tail ? tail.split(':') : []
  const missing = 8 - headGroups.length - tailGroups.length
  if (compressed ? missing < 0 : missing !== 0) return null
  const groups = [...headGroups, ...Array(compressed ? missing : 0).fill('0'), ...tailGroups]
  if (groups.length !== 8) return null
  const bytes = []
  for (const group of groups) {
    const value = Number.parseInt(group || '0', 16)
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return null
    bytes.push(value >> 8, value & 0xff)
  }
  return bytes
}

function embeddedIpv4Address(address) {
  const bytes = ipv6ToBytes(address)
  if (!bytes) return null
  const dottedQuad = () => `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`
  const highZero = bytes.slice(0, 10).every((byte) => byte === 0)
  if (highZero && bytes[10] === 0xff && bytes[11] === 0xff) return dottedQuad()
  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    const quad = dottedQuad()
    return quad === '0.0.0.0' || quad === '0.0.0.1' ? null : quad
  }
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes.slice(4, 12).every((byte) => byte === 0)) {
    return dottedQuad()
  }
  return null
}

/** True only for globally routable public IPv4/IPv6 addresses (matching resource-store.mjs). */
export function isPublicIpAddress(address) {
  const family = isIP(address)
  if (family === 4) {
    const [first, second, third] = address.split('.').map(Number)
    if (first === 0 || first === 10 || first === 127 || first >= 224) return false
    if (first === 100 && second >= 64 && second <= 127) return false
    if (first === 169 && second === 254) return false
    if (first === 172 && second >= 16 && second <= 31) return false
    if (first === 192 && (second === 0 || second === 168 || (second === 88 && third === 99))) return false
    if (first === 198 && (second === 18 || second === 19)) return false
    if (first === 198 && second === 51 && third === 100) return false
    if (first === 203 && second === 0 && third === 113) return false
    return true
  }
  if (family === 6) {
    const normalized = canonicalIpv6(address)
    const embedded = embeddedIpv4Address(address)
    if (embedded) return isPublicIpAddress(embedded)
    if (
      normalized === '::'
      || normalized === '::1'
      || normalized.startsWith('fc')
      || normalized.startsWith('fd')
      || /^fe[89ab]/u.test(normalized)
      || normalized.startsWith('ff')
    ) return false
    if (normalized.startsWith('100:') || normalized.startsWith('2001:2:') || normalized.startsWith('2001:db8:')) return false
    return true
  }
  return false
}

function stripIpv6Brackets(hostname) {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

/** Validates an HTTPS URL and confirms DNS resolution yields only public IP addresses. */
export async function assertSafeHttpsFeedUrl(rawUrl, { lookupImplementation = defaultDnsLookup } = {}) {
  let parsed
  try {
    parsed = new URL(String(rawUrl ?? '').trim())
  } catch {
    throw new CatalogError('invalid-catalog-url', 'Enter a valid HTTPS catalog feed address.', { status: 400 })
  }
  if (parsed.protocol !== 'https:') {
    throw new CatalogError('insecure-catalog-url', 'Catalog sources must use HTTPS.', { status: 400 })
  }
  if (parsed.username || parsed.password) {
    throw new CatalogError('invalid-catalog-url', 'Catalog source addresses cannot include credentials.', { status: 400 })
  }
  const hostname = stripIpv6Brackets(parsed.hostname.toLowerCase())
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new CatalogError('private-host-blocked', 'Catalog sources cannot point to localhost or private network addresses.', { status: 400 })
  }
  if (isIP(hostname)) {
    if (!isPublicIpAddress(hostname)) {
      throw new CatalogError('private-host-blocked', 'Catalog sources cannot point to private or loopback IP addresses.', { status: 400 })
    }
    return { url: parsed, target: { address: hostname, family: isIP(hostname) } }
  }

  let addresses
  try {
    const lookedUp = await lookupImplementation(hostname, { all: true, verbatim: true })
    addresses = Array.isArray(lookedUp) ? lookedUp : [lookedUp]
  } catch (error) {
    throw new CatalogError('catalog-unreachable', `Could not resolve ${hostname}: ${error instanceof Error ? error.message : String(error)}`, { status: 502 })
  }
  if (!addresses.length || addresses.some((entry) => !entry?.address || !isPublicIpAddress(entry.address))) {
    throw new CatalogError('private-host-blocked', `${hostname} resolves to a private or non-public address and was refused.`, { status: 400 })
  }
  return {
    url: parsed,
    target: { address: addresses[0].address, family: addresses[0].family ?? isIP(addresses[0].address) },
  }
}

async function pinnedHttpsGet(url, { signal, target }) {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = httpsRequest(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'Minnex.Study/0.8',
      },
      signal,
      servername: url.hostname,
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions?.all) callback(null, [target])
        else callback(null, target.address, target.family)
      },
    }, (incoming) => {
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item !== undefined) headers.append(name, item)
        }
      }
      resolveRequest(new Response(Readable.toWeb(incoming), {
        status: incoming.statusCode ?? 500,
        statusText: incoming.statusMessage,
        headers,
      }))
    })
    request.on('error', rejectRequest)
    request.end()
  })
}

async function readBoundedText(response, maxBytes) {
  const declared = Number(response.headers?.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new CatalogError('catalog-too-large', 'The catalog feed exceeds the 4 MB size limit.', { status: 413 })
  }
  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new CatalogError('catalog-too-large', 'The catalog feed exceeds the 4 MB size limit.', { status: 413 })
    }
    return text
  }
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > maxBytes) {
      throw new CatalogError('catalog-too-large', 'The catalog feed exceeds the 4 MB size limit.', { status: 413 })
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function fetchSafeHttpsJson(rawUrl, {
  fetchImplementation = fetch,
  lookupImplementation = defaultDnsLookup,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  maxBytes = MAXIMUM_FEED_BYTES,
} = {}) {
  const usePinnedTransport = fetchImplementation === fetch
  let currentUrl = String(rawUrl ?? '').trim()
  const signal = AbortSignal.timeout(timeoutMs)

  for (let hop = 0; hop <= MAXIMUM_REDIRECTS; hop += 1) {
    const { url, target } = await assertSafeHttpsFeedUrl(currentUrl, { lookupImplementation })
    let response
    try {
      response = usePinnedTransport
        ? await pinnedHttpsGet(url, { signal, target })
        : await fetchImplementation(url.toString(), {
            method: 'GET',
            headers: { accept: 'application/json' },
            redirect: 'manual',
            signal,
          })
    } catch (error) {
      throw new CatalogError('catalog-unreachable', `Could not reach ${url.hostname}: ${error instanceof Error ? error.message : String(error)}`, { status: 502 })
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get('location')
      if (!location) {
        throw new CatalogError('catalog-invalid', 'The catalog server returned an empty redirect.', { status: 502 })
      }
      if (hop === MAXIMUM_REDIRECTS) {
        throw new CatalogError('catalog-invalid', 'The catalog source redirected too many times.', { status: 502 })
      }
      currentUrl = new URL(location, url).toString()
      continue
    }

    if (!response.ok) {
      throw new CatalogError('catalog-unreachable', `The catalog source answered HTTP ${response.status}.`, { status: 502 })
    }

    const body = await readBoundedText(response, maxBytes)
    try {
      return { url: url.toString(), document: JSON.parse(body) }
    } catch (error) {
      throw new CatalogError('catalog-invalid', `The catalog feed is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { status: 400 })
    }
  }

  throw new CatalogError('catalog-invalid', 'The catalog source could not be fetched.', { status: 502 })
}

function assertSafeAssetUrl(rawUrl, resourceId, assetId) {
  let parsed
  try {
    parsed = new URL(String(rawUrl ?? ''))
  } catch {
    throw new CatalogError('catalog-invalid', `${resourceId}.${assetId} must have a valid HTTPS URL.`)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new CatalogError('catalog-invalid', `${resourceId}.${assetId} must use an HTTPS URL without credentials.`)
  }
  const hostname = stripIpv6Brackets(parsed.hostname.toLowerCase())
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new CatalogError('private-host-blocked', `${resourceId}.${assetId} cannot point to a private or local host.`)
  }
  if (isIP(hostname) && !isPublicIpAddress(hostname)) {
    throw new CatalogError('private-host-blocked', `${resourceId}.${assetId} cannot point to a private IP address.`)
  }
  return parsed.toString()
}

export function licenseTextDigest(resource) {
  const license = resource?.license
  if (!license || typeof license !== 'object') return null
  if (typeof license.file === 'string' && Array.isArray(resource.assets)) {
    const fileAsset = resource.assets.find((asset) => asset?.name === license.file)
    if (typeof fileAsset?.sha256 === 'string' && SHA256_RE.test(fileAsset.sha256)) {
      return fileAsset.sha256
    }
  }
  if (typeof license.sha256 === 'string' && SHA256_RE.test(license.sha256)) return license.sha256
  if (typeof license.text === 'string' && license.text.trim().length > 0) {
    return createHash('sha256').update(license.text.replace(/\r\n/gu, '\n'), 'utf8').digest('hex')
  }
  const canonical = JSON.stringify({
    spdx: license.spdx ?? '',
    url: license.url ?? resource.sourceUrl ?? '',
    file: license.file ?? '',
    commercial: license.commercial ?? '',
    limits: Array.isArray(license.limits) ? license.limits : [],
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function normalizePublisherLicense(rawLicense, resourceId, sourceUrl, attribution) {
  if (!isRecord(rawLicense)) {
    throw new CatalogError('catalog-invalid', `Resource ${resourceId} is missing a license object.`)
  }
  const spdx = typeof rawLicense.spdx === 'string' ? rawLicense.spdx.trim() : ''
  if (!isValidSpdxExpression(spdx) || spdx.split(/\s+(?:AND|OR)\s+/u).includes(USER_PERSONAL_SPDX)) {
    throw new CatalogError('catalog-invalid', `Resource ${resourceId} has an unsupported publisher license "${spdx || 'missing'}".`)
  }
  const commercial = rawLicense.commercial
  if (commercial !== 'allowed' && commercial !== 'restricted') {
    throw new CatalogError('catalog-invalid', `Resource ${resourceId} must set license.commercial to "allowed" or "restricted".`)
  }
  const acceptance = rawLicense.acceptance === 'required' ? 'required' : 'none'
  let file = null
  if (rawLicense.file !== undefined && rawLicense.file !== null) {
    if (!isSafePackFilePath(rawLicense.file)) {
      throw new CatalogError('catalog-invalid', `Resource ${resourceId} has an invalid license.file path.`)
    }
    file = rawLicense.file
  }
  if (acceptance === 'required' && !file) {
    throw new CatalogError('catalog-invalid', `Resource ${resourceId} requires license acceptance and must name license.file (for example LICENSE.txt).`)
  }
  const url = typeof rawLicense.url === 'string' && rawLicense.url.trim().length > 0
    ? assertSafeAssetUrl(rawLicense.url, resourceId, 'license')
    : sourceUrl
  const limits = Array.isArray(rawLicense.limits)
    ? rawLicense.limits.filter((item) => isNonEmptyText(item, 400)).map((item) => item.trim())
    : []
  const text = typeof rawLicense.text === 'string' && rawLicense.text.trim().length > 0 && rawLicense.text.length <= 100_000
    ? rawLicense.text
    : null
  const sha256 = typeof rawLicense.sha256 === 'string' && SHA256_RE.test(rawLicense.sha256)
    ? rawLicense.sha256
    : null
  const normalized = {
    spdx,
    url,
    ...(file ? { file } : {}),
    ...(text ? { text } : {}),
    commercial,
    limits,
    attribution: isNonEmptyText(rawLicense.attribution) ? rawLicense.attribution.trim() : attribution,
    acceptance,
  }
  normalized.sha256 = sha256 ?? licenseTextDigest({ sourceUrl, license: normalized })
  return normalized
}

/** Validates a `minnex.catalog/1` publisher feed and returns a normalized source record. */
export function validateCatalogFeed(document, { officialIds = new Set(), feedUrl = '' } = {}) {
  if (!isRecord(document) || document.format !== CATALOG_FEED_FORMAT) {
    throw new CatalogError('catalog-invalid', `Catalog feed must declare format "${CATALOG_FEED_FORMAT}".`)
  }
  if (!isNonEmptyText(document.id, 64) || !ID_RE.test(document.id) || document.id === 'official') {
    throw new CatalogError('catalog-invalid', 'Catalog feed must provide a valid lowercase id (and cannot be "official").')
  }
  if (!isNonEmptyText(document.title, 200)) {
    throw new CatalogError('catalog-invalid', 'Catalog feed must provide a title.')
  }
  const publisher = isNonEmptyText(document.publisher, 200) ? document.publisher.trim() : document.title.trim()
  const homepage = isNonEmptyText(document.homepage, 1000)
    ? assertSafeAssetUrl(document.homepage, document.id, 'homepage')
    : feedUrl
  if (!Array.isArray(document.resources) || document.resources.length === 0) {
    throw new CatalogError('catalog-invalid', 'Catalog feed must include at least one resource.')
  }
  if (document.resources.length > 500) {
    throw new CatalogError('catalog-invalid', 'Catalog feed exceeds the 500-resource limit.')
  }

  const seenIds = new Set()
  const resources = []
  for (const raw of document.resources) {
    if (!isRecord(raw) || !isNonEmptyText(raw.id, 64) || !ID_RE.test(raw.id)) {
      throw new CatalogError('catalog-invalid', 'Every catalog resource requires a valid lowercase id.')
    }
    if (officialIds.has(raw.id)) {
      throw new CatalogError('catalog-collision', `Publisher resource "${raw.id}" conflicts with a built-in official resource and was refused.`)
    }
    if (seenIds.has(raw.id)) {
      throw new CatalogError('catalog-invalid', `Catalog feed repeats resource id "${raw.id}".`)
    }
    seenIds.add(raw.id)

    const rawKind = raw.kind ?? raw.packKind
    const kind = PACK_KIND_TO_RESOURCE_KIND[rawKind]
    if (!kind) {
      throw new CatalogError('catalog-invalid', `Resource ${raw.id} has unsupported kind "${rawKind ?? ''}".`)
    }
    if (!isNonEmptyText(raw.title, 240) || !isNonEmptyText(raw.summary, 1000)) {
      throw new CatalogError('catalog-invalid', `Resource ${raw.id} requires title and summary.`)
    }
    const version = isNonEmptyText(raw.publishedVersion ?? raw.version, 120)
      ? String(raw.publishedVersion ?? raw.version).trim()
      : ''
    if (!version) {
      throw new CatalogError('catalog-invalid', `Resource ${raw.id} requires version or publishedVersion.`)
    }
    const sourceUrl = isNonEmptyText(raw.sourceUrl, 1000)
      ? assertSafeAssetUrl(raw.sourceUrl, raw.id, 'sourceUrl')
      : homepage
    const sourceName = isNonEmptyText(raw.sourceName, 200) ? raw.sourceName.trim() : publisher
    const attribution = isNonEmptyText(raw.attribution, 1000) ? raw.attribution.trim() : `${raw.title.trim()}, ${sourceName}.`
    const license = normalizePublisherLicense(raw.license, raw.id, sourceUrl, attribution)
    const rights = isNonEmptyText(raw.rights, 2000)
      ? raw.rights.trim()
      : `${license.spdx}${license.limits.length > 0 ? ` (${license.limits.join(' ')})` : ''}`

    if (!Array.isArray(raw.assets) || raw.assets.length === 0 || raw.assets.length > 256) {
      throw new CatalogError('catalog-invalid', `Resource ${raw.id} must declare between 1 and 256 pinned assets.`)
    }
    const assetIds = new Set()
    const assets = []
    let totalBytes = 0
    for (const rawAsset of raw.assets) {
      if (!isRecord(rawAsset) || !isNonEmptyText(rawAsset.id, 64) || !ID_RE.test(rawAsset.id)) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} contains an asset with an invalid id.`)
      }
      if (assetIds.has(rawAsset.id)) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} repeats asset id "${rawAsset.id}".`)
      }
      assetIds.add(rawAsset.id)
      if (!isSafePackFilePath(rawAsset.name)) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} asset "${rawAsset.id}" has an unsafe file path.`)
      }
      if (!Number.isSafeInteger(rawAsset.bytes) || rawAsset.bytes <= 0) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} asset "${rawAsset.id}" must declare a positive integer byte size.`)
      }
      if (typeof rawAsset.sha256 !== 'string' || !SHA256_RE.test(rawAsset.sha256)) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} asset "${rawAsset.id}" must pin a 64-character lowercase SHA-256 hash.`)
      }
      const assetUrl = assertSafeAssetUrl(rawAsset.url, raw.id, rawAsset.id)
      totalBytes += rawAsset.bytes
      assets.push({
        id: rawAsset.id,
        name: rawAsset.name,
        kind: 'download',
        url: assetUrl,
        bytes: rawAsset.bytes,
        sha256: rawAsset.sha256,
        ...(Array.isArray(rawAsset.allowedRedirectHosts)
          ? { allowedRedirectHosts: rawAsset.allowedRedirectHosts.filter((host) => typeof host === 'string' && host.length > 0) }
          : {}),
      })
    }

    if (license.file) {
      const fileAsset = assets.find((asset) => asset.name === license.file)
      if (fileAsset?.sha256) license.sha256 = fileAsset.sha256
    }
    if (license.acceptance === 'required' && !assets.some((asset) => asset.name === license.file) && !license.text) {
      throw new CatalogError('catalog-invalid', `Resource ${raw.id} requires license acceptance and must include ${license.file} in assets or inline license.text.`)
    }

    const worldId = isNonEmptyText(raw.worldId, 64) && ID_RE.test(raw.worldId) ? raw.worldId : 'earth'
    const fallbackCategory = kind === 'map' ? 'maps' : 'other-books'
    const category = isNonEmptyText(raw.category, 64) && VALID_CATEGORIES.has(raw.category) ? raw.category : fallbackCategory

    let corpusManifest = null
    if (isRecord(raw.corpusManifest)) {
      const problems = validateStudyCorpusManifest(raw.corpusManifest)
      if (problems.length > 0) {
        throw new CatalogError('catalog-invalid', `Resource ${raw.id} has invalid corpusManifest: ${problems[0]}.`)
      }
      corpusManifest = raw.corpusManifest
    }

    const validator = isRecord(raw.validator) && isNonEmptyText(raw.validator.kind, 64)
      ? raw.validator
      : (kind === 'corpus' && (corpusManifest || assets.some((asset) => asset.id === 'corpus' || asset.name === 'corpus.json'))
          ? { kind: 'study-corpus', corpusAssetId: assets.find((asset) => asset.id === 'corpus' || asset.name === 'corpus.json')?.id ?? 'corpus' }
          : { kind: 'generic-pack' })

    resources.push({
      id: raw.id,
      kind,
      category,
      worldId,
      trustTier: 'publisher',
      catalogSourceId: document.id,
      catalogSourceTitle: document.title.trim(),
      title: raw.title.trim(),
      summary: raw.summary.trim(),
      sourceName,
      sourceUrl,
      reviewedVersion: version,
      publishedVersion: version,
      rights,
      attribution,
      scope: isNonEmptyText(raw.scope, 1000) ? raw.scope.trim() : `${assets.length} verified ${assets.length === 1 ? 'file' : 'files'}`,
      estimatedDownloadBytes: totalBytes,
      requiredDiskBytes: Number.isSafeInteger(raw.requiredDiskBytes) && raw.requiredDiskBytes >= totalBytes ? raw.requiredDiskBytes : totalBytes * 2,
      dependentCapabilities: Array.isArray(raw.dependentCapabilities) && raw.dependentCapabilities.every((item) => isNonEmptyText(item, 200))
        ? raw.dependentCapabilities
        : [`${raw.title.trim()} ${kind === 'corpus' ? 'reading' : 'data'}`],
      ...(isNonEmptyText(raw.language, 16) ? { language: raw.language.trim() } : {}),
      ...(isNonEmptyText(raw.languageName, 64) ? { languageName: raw.languageName.trim() } : {}),
      ...(license.commercial === 'restricted' ? { nonCommercial: true } : {}),
      ...(isNonEmptyText(raw.tierGroup, 64) ? { tierGroup: raw.tierGroup.trim() } : {}),
      ...(raw.tier === 'low' || raw.tier === 'default' || raw.tier === 'high' ? { tier: raw.tier } : {}),
      ...(isNonEmptyText(raw.tierLabel, 80) ? { tierLabel: raw.tierLabel.trim() } : {}),
      license,
      ...(corpusManifest ? { corpusManifest } : {}),
      validator,
      assets,
    })
  }

  return {
    id: document.id,
    title: document.title.trim(),
    publisher,
    homepage,
    url: feedUrl,
    updatedAt: isNonEmptyText(document.updatedAt, 64) ? document.updatedAt.trim() : null,
    resources,
  }
}

async function atomicWriteJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, filePath)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function sha256OfFile(filePath) {
  const bytes = await readFile(filePath)
  return {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    buffer: bytes,
  }
}

function summarizeLocalBookResource({ packDir, packManifestData, corpusManifest, verifiedFiles, namesCounts }) {
  const packId = packManifestData.id
  const worldId = corpusManifest?.worldId ?? 'earth'
  const category = corpusManifest?.category && VALID_CATEGORIES.has(corpusManifest.category)
    ? corpusManifest.category
    : (packManifestData.kind === 'map' ? 'maps' : 'other-books')
  const totalBytes = verifiedFiles.reduce((sum, item) => sum + item.bytes, 0)
  const language = corpusManifest?.language ?? corpusManifest?.editions?.[0]?.language ?? 'eng'
  const languageName = corpusManifest?.languageName ?? 'English'
  const authors = Array.isArray(corpusManifest?.authors) && corpusManifest.authors.length > 0
    ? corpusManifest.authors
    : (isNonEmptyText(corpusManifest?.author) ? [corpusManifest.author.trim()] : [])
  const authorLine = authors.join(', ')
  const startYear = corpusManifest?.setting?.startYear ?? corpusManifest?.setting?.startTick ?? null
  const endYear = corpusManifest?.setting?.endYear ?? corpusManifest?.setting?.endTick ?? null

  const editionAssets = (corpusManifest?.editions ?? []).map((edition, index) => ({
    assetId: edition.assetId ?? `edition-${index + 1}`,
    file: edition.file,
  }))
  const assets = verifiedFiles.map((file) => {
    let assetId = file.role ?? null
    if (!assetId && file.path === 'corpus.json') assetId = 'corpus'
    if (!assetId && corpusManifest?.namesAsset && file.path === corpusManifest.namesAsset) assetId = NAME_PACK_ASSET_ID
    if (!assetId) {
      const matchedEdition = editionAssets.find((edition) => edition.file === file.path)
      if (matchedEdition) assetId = matchedEdition.assetId
    }
    if (!assetId) assetId = file.path.replace(/[^a-z0-9]+/giu, '-').replace(/^-+|-+$/gu, '').toLowerCase() || 'file'
    return {
      id: assetId,
      name: file.path,
      kind: 'download',
      url: `local://${packId}/${file.path}`,
      acquisition: { kind: 'local-pack' },
      bytes: file.bytes,
      sha256: file.sha256,
    }
  })

  const scope = corpusManifest?.scope
    ?? (corpusManifest
      ? `${corpusManifest.editions.length} ${corpusManifest.editions.length === 1 ? 'edition' : 'editions'}, local personal copy`
      : `${verifiedFiles.length} local ${verifiedFiles.length === 1 ? 'file' : 'files'}`)

  const summary = isNonEmptyText(corpusManifest?.summary, 1000)
    ? corpusManifest.summary.trim()
    : (authorLine ? `Personal local copy by ${authorLine}.` : 'Personal local copy stored privately on this device.')

  const shelf = authorLine && Number.isInteger(startYear) && Number.isInteger(endYear)
    ? {
        author: authorLine,
        region: worldId === 'earth' ? 'Local' : worldId,
        setting: corpusManifest?.setting?.place ?? (worldId === 'earth' ? 'Personal library' : worldId),
        startYear,
        endYear,
      }
    : undefined

  return {
    id: packId,
    kind: packManifestData.kind === 'map' ? 'map' : (corpusManifest ? 'corpus' : 'evidence'),
    category,
    worldId,
    trustTier: 'local',
    origin: 'local',
    catalogSourceId: 'local',
    catalogSourceTitle: 'Local library',
    localDirectory: packDir,
    title: corpusManifest?.title ?? packManifestData.title,
    summary,
    sourceName: packManifestData.source?.publisher ?? 'Local library',
    sourceUrl: packManifestData.source?.homepage ?? `local://${packId}`,
    reviewedVersion: packManifestData.version,
    publishedVersion: packManifestData.version,
    installedAt: packManifestData.importedAt ?? null,
    rights: 'Personal local library copy (LicenseRef-User-Personal). Stored privately on this device; not for redistribution or public export.',
    attribution: packManifestData.license?.attribution ?? (authorLine ? `${corpusManifest?.title ?? packManifestData.title} — ${authorLine} (personal local copy).` : 'Personal local copy.'),
    scope,
    language,
    languageName,
    ...(shelf ? { shelf } : {}),
    estimatedDownloadBytes: totalBytes,
    requiredDiskBytes: totalBytes,
    dependentCapabilities: corpusManifest
      ? [`${corpusManifest.title} reading`, `${corpusManifest.title} search`]
      : [`${packManifestData.title} local data`],
    license: {
      spdx: USER_PERSONAL_SPDX,
      url: null,
      commercial: 'restricted',
      limits: [...LOCAL_PACK_LIMITS],
      attribution: packManifestData.license?.attribution ?? 'Personal local import',
      acceptance: 'none',
      accepted: true,
    },
    ...(namesCounts ? { names: { status: 'found', ...namesCounts } } : {}),
    ...(corpusManifest ? { corpusManifest } : {}),
    validator: corpusManifest
      ? {
          kind: 'study-corpus',
          workId: corpusManifest.workId,
          corpusAssetId: 'corpus',
          ...(namesCounts ? { names: namesCounts } : {}),
        }
      : { kind: 'generic-pack' },
    assets,
  }
}

function isHiddenShowcaseOrNonEarthResource(resource) {
  if (!resource) return true
  if (isShowcaseResourceId(resource.id)) return true
  if (resource.kind === 'world') return true
  if (typeof resource.worldId === 'string' && resource.worldId.trim() !== '' && resource.worldId.trim() !== 'earth') {
    return true
  }
  return false
}

export class CatalogRegistry {
  constructor({
    studyHome,
    localPacksDir = null,
    catalogSourcesPath = null,
    licenseAcceptancesPath = null,
    officialCatalog = releaseResourceCatalog,
    fetchImplementation = fetch,
    lookupImplementation = null,
    requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  } = {}) {
    this.studyHome = studyHome ?? null
    this.localPacksDir = localPacksDir ?? (studyHome ? join(studyHome, 'local-packs') : null)
    this.catalogSourcesPath = catalogSourcesPath ?? (studyHome ? join(studyHome, 'catalog-sources.json') : null)
    this.licenseAcceptancesPath = licenseAcceptancesPath ?? (studyHome ? join(studyHome, 'license-acceptances.json') : null)
    this.officialCatalog = officialCatalog
    this.showcaseCatalog = []
    this.activeShowcaseCorpora = new Map()
    this.fetchImplementation = fetchImplementation
    this.lookupImplementation = lookupImplementation ?? (fetchImplementation === fetch
      ? defaultDnsLookup
      : async () => [{ address: '93.184.216.34', family: 4 }])
    this.requestTimeoutMs = requestTimeoutMs

    this.publisherSources = new Map()
    this.localResources = new Map()
    this.localDirectories = new Map()
    this.licenseAcceptances = new Map()
    this.listeners = new Set()
    this.mergedCatalog = null
    this.byId = new Map()
    this.#rebuildIndex()
  }

  onChange(listener) {
    if (typeof listener !== 'function') return () => {}
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  #notifyChange() {
    for (const listener of this.listeners) {
      try {
        listener(this)
      } catch {
        // Listener errors never corrupt registry state.
      }
    }
  }

  #officialIdSet() {
    const ids = new Set(this.officialCatalog.map((resource) => resource.id))
    for (const resource of this.showcaseCatalog) ids.add(resource.id)
    return ids
  }

  /** Attaches or detaches an installed showcase's corpus manifest for Reading & Search. */
  setInstalledShowcaseCorpus(resourceId, corpusManifest) {
    if (corpusManifest) {
      this.activeShowcaseCorpora.set(resourceId, corpusManifest)
    } else {
      this.activeShowcaseCorpora.delete(resourceId)
    }
    this.#rebuildIndex({ syncCorpora: true })
    this.#notifyChange()
  }

  #rebuildIndex({ syncCorpora = false } = {}) {
    const officialIds = this.#officialIdSet()
    const merged = []
    const byId = new Map()

    for (const resource of this.officialCatalog) {
      if (isHiddenShowcaseOrNonEarthResource(resource)) continue
      // Keep the original official resource object untouched so WeakMap caches and
      // reference equality against releaseResourceCatalog remain 100% intact.
      merged.push(resource)
      byId.set(resource.id, resource)
    }

    for (const source of this.publisherSources.values()) {
      for (const resource of source.resources) {
        if (officialIds.has(resource.id) || byId.has(resource.id) || isHiddenShowcaseOrNonEarthResource(resource)) continue
        const accepted = this.isLicenseAccepted(resource)
        const hydrated = {
          ...resource,
          license: {
            ...resource.license,
            accepted,
          },
        }
        merged.push(hydrated)
        byId.set(hydrated.id, hydrated)
      }
    }

    for (const resource of this.localResources.values()) {
      if (officialIds.has(resource.id) || byId.has(resource.id) || isHiddenShowcaseOrNonEarthResource(resource)) continue
      merged.push(resource)
      byId.set(resource.id, resource)
    }

    this.mergedCatalog = merged
    this.byId = byId
    if (syncCorpora) {
      syncStudyCorpusResources(merged)
    }
  }

  async initialize() {
    await this.#loadLicenseAcceptances()
    await this.#loadCatalogSources()
    await this.refreshLocalPacks({ syncCorpora: false })
    this.#rebuildIndex({ syncCorpora: true })
    return this
  }

  allResources() {
    return this.mergedCatalog
  }

  findResource(resourceId) {
    return this.byId.get(resourceId)
  }

  getLocalPackDirectory(resourceId) {
    return this.localDirectories.get(resourceId) ?? null
  }

  isLicenseAccepted(resource) {
    if (!resource?.license || resource.license.acceptance !== 'required') return true
    const record = this.licenseAcceptances.get(resource.id)
    if (!record) return false
    const expectedSha = licenseTextDigest(resource)
    return Boolean(expectedSha && record.licenseSha256 === expectedSha)
  }

  async acceptLicense({ resourceId, licenseSha256 = null }) {
    const resource = this.findResource(resourceId)
    if (!resource) {
      throw new CatalogError('not-found', `Unknown resource ${resourceId}.`, { status: 404 })
    }
    if (resource.trustTier !== 'publisher' || resource.license?.acceptance !== 'required') {
      return { resourceId, accepted: true, licenseSha256: licenseTextDigest(resource) }
    }
    const expected = licenseTextDigest(resource)
    if (licenseSha256 && licenseSha256 !== expected) {
      throw new CatalogError('license-mismatch', 'The license text has changed. Review the current license before accepting.', { status: 409 })
    }
    const record = {
      resourceId,
      licenseSha256: expected,
      spdx: resource.license.spdx,
      acceptedAt: new Date().toISOString(),
    }
    if (this.licenseAcceptancesPath) {
      await mkdir(dirname(this.licenseAcceptancesPath), { recursive: true })
      const saved = await recordAcceptance(
        {
          pack: resourceId,
          version: resource.publishedVersion ?? resource.reviewedVersion ?? '1',
          textSha256: expected,
          app: 'study',
        },
        { file: this.licenseAcceptancesPath },
      )
      record.acceptedAt = saved.acceptedAt
    }
    this.licenseAcceptances.set(resourceId, record)
    this.#rebuildIndex({ syncCorpora: false })
    this.#notifyChange()
    return { ...record, accepted: true }
  }

  listSources() {
    const official = {
      id: 'official',
      title: 'Minnex Study official catalog',
      publisher: 'Minnex Study',
      trustTier: 'official',
      builtIn: true,
      url: null,
      homepage: 'https://github.com/ZarK/minnex.study',
      resourceCount: this.officialCatalog.filter((resource) => !(resource.held || resource.withdrawn)).length,
      addedAt: null,
      refreshedAt: null,
      lastError: null,
    }
    const publishers = [...this.publisherSources.values()].map((source) => ({
      id: source.id,
      title: source.title,
      publisher: source.publisher,
      trustTier: 'publisher',
      builtIn: false,
      url: source.url,
      homepage: source.homepage,
      resourceCount: source.resources.length,
      addedAt: source.addedAt,
      refreshedAt: source.refreshedAt,
      lastError: source.lastError ?? null,
    }))
    return [official, ...publishers]
  }

  async addSource(rawUrl) {
    const { url, document } = await fetchSafeHttpsJson(rawUrl, {
      fetchImplementation: this.fetchImplementation,
      lookupImplementation: this.lookupImplementation,
      timeoutMs: this.requestTimeoutMs,
    })
    const validated = validateCatalogFeed(document, { officialIds: this.#officialIdSet(), feedUrl: url })
    const now = new Date().toISOString()
    const existing = this.publisherSources.get(validated.id)
    const entry = {
      ...validated,
      addedAt: existing?.addedAt ?? now,
      refreshedAt: now,
      lastError: null,
    }
    this.publisherSources.set(entry.id, entry)
    await this.#persistCatalogSources()
    this.#rebuildIndex({ syncCorpora: true })
    this.#notifyChange()
    return this.listSources().find((item) => item.id === entry.id)
  }

  async refreshSource(sourceId) {
    if (sourceId === 'official') {
      throw new CatalogError('invalid-source', 'The built-in official catalog cannot be refreshed as an external feed.', { status: 400 })
    }
    const existing = this.publisherSources.get(sourceId)
    if (!existing) {
      throw new CatalogError('not-found', `Unknown catalog source ${sourceId}.`, { status: 404 })
    }
    try {
      const { url, document } = await fetchSafeHttpsJson(existing.url, {
        fetchImplementation: this.fetchImplementation,
        lookupImplementation: this.lookupImplementation,
        timeoutMs: this.requestTimeoutMs,
      })
      const validated = validateCatalogFeed(document, { officialIds: this.#officialIdSet(), feedUrl: url })
      const now = new Date().toISOString()
      const updated = {
        ...validated,
        id: existing.id,
        addedAt: existing.addedAt,
        refreshedAt: now,
        lastError: null,
      }
      this.publisherSources.set(existing.id, updated)
      await this.#persistCatalogSources()
      this.#rebuildIndex({ syncCorpora: true })
      this.#notifyChange()
      return this.listSources().find((item) => item.id === existing.id)
    } catch (error) {
      existing.lastError = error instanceof Error ? error.message : String(error)
      await this.#persistCatalogSources().catch(() => undefined)
      throw error
    }
  }

  async removeSource(sourceId) {
    if (sourceId === 'official') {
      throw new CatalogError('invalid-source', 'The built-in official catalog cannot be removed.', { status: 400 })
    }
    if (!this.publisherSources.has(sourceId)) {
      throw new CatalogError('not-found', `Unknown catalog source ${sourceId}.`, { status: 404 })
    }
    this.publisherSources.delete(sourceId)
    await this.#persistCatalogSources()
    this.#rebuildIndex({ syncCorpora: true })
    this.#notifyChange()
    return { removed: true, id: sourceId }
  }

  async refreshLocalPacks({ syncCorpora = true } = {}) {
    const nextResources = new Map()
    const nextDirectories = new Map()
    if (!this.localPacksDir) {
      this.localResources = nextResources
      this.localDirectories = nextDirectories
      this.#rebuildIndex({ syncCorpora })
      return []
    }
    let rootReal
    try {
      const rootStat = await lstat(this.localPacksDir)
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return []
      rootReal = await realpath(this.localPacksDir)
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.localResources = nextResources
        this.localDirectories = nextDirectories
        this.#rebuildIndex({ syncCorpora })
        return []
      }
      throw error
    }

    const officialIds = this.#officialIdSet()
    const entries = await readdir(rootReal, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (!ID_RE.test(entry.name) || officialIds.has(entry.name)) continue
      const candidatePath = join(rootReal, entry.name)
      try {
        const dirStatus = await lstat(candidatePath)
        if (!dirStatus.isDirectory() || dirStatus.isSymbolicLink()) continue
        const resolvedDir = await realpath(candidatePath)
        if (!resolvedDir.startsWith(`${rootReal}${sep}`)) continue
        const loaded = await this.#loadLocalPackDirectory(resolvedDir, entry.name)
        if (!loaded) continue
        nextResources.set(loaded.resource.id, loaded.resource)
        nextDirectories.set(loaded.resource.id, resolvedDir)
      } catch {
        // Ignore damaged or incomplete local folders without blocking startup.
      }
    }

    this.localResources = nextResources
    this.localDirectories = nextDirectories
    this.#rebuildIndex({ syncCorpora })
    this.#notifyChange()
    return [...nextResources.values()]
  }

  async #loadLocalPackDirectory(packDir, expectedId) {
    const manifestPath = join(packDir, MANIFEST_FILE)
    const manifestStat = await lstat(manifestPath)
    if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) return null
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (
      !isRecord(manifest)
      || manifest.format !== PACK_FORMAT
      || manifest.id !== expectedId
      || manifest.origin !== 'local'
      || manifest.license?.spdx !== USER_PERSONAL_SPDX
      || manifest.license?.commercial !== 'restricted'
      || !Array.isArray(manifest.files)
      || manifest.files.length === 0
    ) {
      return null
    }

    const verifiedFiles = []
    let corpusManifest = null
    let namesCounts = null
    for (const file of manifest.files) {
      if (!isRecord(file) || !isSafePackFilePath(file.path) || !SHA256_RE.test(file.sha256 ?? '')) return null
      // Non-Earth world / surface-extension packs are deferred from 0.9.0 and never loaded in Library.
      if (file.path === 'world.json' || file.path === 'world-extension.json') return null
      const fullPath = resolve(packDir, ...file.path.split('/'))
      if (!fullPath.startsWith(`${packDir}${sep}`)) return null
      const fileStatus = await lstat(fullPath)
      if (!fileStatus.isFile() || fileStatus.isSymbolicLink()) return null
      const resolvedFile = await realpath(fullPath)
      if (!resolvedFile.startsWith(`${packDir}${sep}`)) return null
      const actual = await sha256OfFile(resolvedFile)
      if (actual.bytes !== file.bytes || actual.sha256 !== file.sha256) return null
      verifiedFiles.push({ path: file.path, bytes: actual.bytes, sha256: actual.sha256, role: file.role })
      if (file.path === 'corpus.json') {
        const parsedCorpus = JSON.parse(actual.buffer.toString('utf8'))
        if (validateStudyCorpusManifest(parsedCorpus).length > 0) return null
        corpusManifest = parsedCorpus
      }
    }

    if (corpusManifest?.namesAsset) {
      const namesFile = verifiedFiles.find((file) => file.path === corpusManifest.namesAsset)
      if (namesFile) {
        const namesBytes = await readFile(join(packDir, ...namesFile.path.split('/')))
        const parsedNames = readStudyNamePack(namesBytes)
        namesCounts = parsedNames.counts
      }
    }

    const resource = summarizeLocalBookResource({
      packDir,
      packManifestData: manifest,
      corpusManifest,
      verifiedFiles,
      namesCounts,
    })
    return { resource, manifest }
  }

  async #loadCatalogSources() {
    if (!this.catalogSourcesPath) return
    try {
      const stored = JSON.parse(await readFile(this.catalogSourcesPath, 'utf8'))
      if (!isRecord(stored) || stored.format !== CATALOG_SOURCES_FORMAT || !Array.isArray(stored.sources)) return
      const officialIds = this.#officialIdSet()
      for (const source of stored.sources) {
        if (!isRecord(source) || !isNonEmptyText(source.url)) continue
        try {
          const validated = validateCatalogFeed(
            {
              format: CATALOG_FEED_FORMAT,
              id: source.id,
              title: source.title,
              publisher: source.publisher,
              homepage: source.homepage,
              updatedAt: source.updatedAt,
              resources: source.resources,
            },
            { officialIds, feedUrl: source.url },
          )
          this.publisherSources.set(validated.id, {
            ...validated,
            addedAt: source.addedAt ?? null,
            refreshedAt: source.refreshedAt ?? null,
            lastError: source.lastError ?? null,
          })
        } catch {
          // Ignore malformed persisted feed entries rather than blocking startup.
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn(`Could not read catalog sources: ${error.message}`)
      }
    }
  }

  async #persistCatalogSources() {
    if (!this.catalogSourcesPath) return
    const payload = {
      format: CATALOG_SOURCES_FORMAT,
      sources: [...this.publisherSources.values()].map((source) => ({
        id: source.id,
        title: source.title,
        publisher: source.publisher,
        homepage: source.homepage,
        url: source.url,
        updatedAt: source.updatedAt,
        addedAt: source.addedAt,
        refreshedAt: source.refreshedAt,
        lastError: source.lastError ?? null,
        resources: source.resources.map(({ license, ...rest }) => ({
          ...rest,
          license: {
            spdx: license.spdx,
            url: license.url,
            ...(license.file ? { file: license.file } : {}),
            ...(license.text ? { text: license.text } : {}),
            commercial: license.commercial,
            limits: license.limits,
            attribution: license.attribution,
            acceptance: license.acceptance,
            ...(license.sha256 ? { sha256: license.sha256 } : {}),
          },
        })),
      })),
    }
    await atomicWriteJson(this.catalogSourcesPath, payload)
  }

  async #loadLicenseAcceptances() {
    if (!this.licenseAcceptancesPath) return
    try {
      const entries = await readAcceptances({ file: this.licenseAcceptancesPath })
      for (const entry of entries) {
        if (isNonEmptyText(entry?.pack) && SHA256_RE.test(entry.textSha256 ?? '')) {
          this.licenseAcceptances.set(entry.pack, {
            resourceId: entry.pack,
            licenseSha256: entry.textSha256,
            acceptedAt: entry.acceptedAt ?? null,
          })
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn(`Could not read license acceptances: ${error.message}`)
      }
    }
  }
}

/** Summarizes license info for public API responses cleanly across all 3 trust tiers. */
export function publicLicenseInfo(resource, registry = null) {
  const tier = resource.trustTier ?? 'official'
  if (tier === 'local' || tier === 'publisher') {
    const license = resource.license ?? packLicense(resource)
    const accepted = registry ? registry.isLicenseAccepted(resource) : (license.acceptance !== 'required' || license.accepted === true)
    return {
      spdx: license.spdx,
      url: license.url ?? null,
      file: license.file ?? null,
      text: license.text ?? null,
      commercial: license.commercial,
      limits: license.limits ?? [],
      attribution: license.attribution ?? resource.attribution ?? null,
      acceptance: license.acceptance ?? 'none',
      accepted,
      sha256: license.sha256 ?? licenseTextDigest({ ...resource, license }),
    }
  }
  return undefined
}
