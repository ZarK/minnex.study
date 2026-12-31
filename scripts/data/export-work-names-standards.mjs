// Exports each released names pack (format memex.work-names/2) as two files in standard formats, next to the
// pack in its release: a TEI P5 file with the people, places, events and groups and the paragraphs of the edition
// they occur in, and a Linked Places Format (LPF) file with the places. Both are made from the pinned pack and the
// catalog entry of its edition, and both are validated against the official schemas stored and pinned in
// scripts/data/standards/ (M7 requirements 23 to 26). A pack whose files do not validate stops the run, and no
// file of the run is written. Study itself reads only the JSON pack (requirement 27).
//
//   node scripts/data/export-work-names-standards.mjs [--out <folder>] [--work <workId>]
//
// Writes <workId>.names.tei.xml and <workId>.places.lpf.json for every pinned pack, by default into
// reviewed-sources/work-names/. The same pack, pins and catalog give the same bytes.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import Ajv from 'ajv'

import { NAME_PACK_LISTS, validatePack } from '../../server/corpus/work-names.mjs'
import { WORK_NAMES_RELEASE, WORK_NAME_PINS } from '../../server/corpus/work-name-pins.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'
import { LICENSES, SHORT_NAMES } from './pin-work-names.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const standardsFolder = join(root, 'scripts', 'data', 'standards')
const { validateXML } = createRequire(import.meta.url)('xmllint-wasm')

export const RELEASE_HOST = 'https://github.com/minnexapp/study-packs/releases/download'
export const LPF_CONTEXT = 'https://raw.githubusercontent.com/LinkedPasts/linked-places-format/3f0f00460fc783cb3da9cbb3aedf68918cf62dd4/linkedplaces-context-v1.1.jsonld'
export const TEI_FILE = (workId) => `${workId}.names.tei.xml`
export const LPF_FILE = (workId) => `${workId}.places.lpf.json`
export const PLACE_TYPE = 'place named in the text'
export const SETTING_LABEL = 'the years the work is set in'
const APPROXIMATE_NOTE = 'A point in the middle of the country, not a boundary.'
const WIKIDATA_ENTITY = 'http://www.wikidata.org/entity/'

// The shortest BCP 47 tag of each edition language of the catalog (ISO 639-3). A language not listed stops the run.
const LANGUAGE_TAGS = { ang: 'ang', bul: 'bg', eng: 'en', spa: 'es', fra: 'fr', deu: 'de', grc: 'grc', hun: 'hu', ita: 'it', por: 'pt', nld: 'nl', nor: 'no', nob: 'nb', nno: 'nn', non: 'non', sco: 'sco', swe: 'sv', dan: 'da', fin: 'fi', isl: 'is', lat: 'la', pol: 'pl', rus: 'ru', tgl: 'tl', zho: 'zh' }
// The address of each licence a pack or a data source may carry, by SPDX identifier.
const LICENSE_URLS = {
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'LicenseRef-Public-Domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
}
// TEI @cert and LPF certainty for a pack confidence. `none` is no claim: no @cert, no certainty.
const TEI_CERT = { high: 'high', medium: 'medium' }
const LPF_CERTAINTY = { high: 'certain', medium: 'less-certain' }
const KNOWN_CONFIDENCE = new Set(['high', 'medium', 'none'])
const COUNT_UNITS = ['people', 'places', 'events', 'groups', 'identified', 'located']
const COUNT_UNIT_NAMES = { people: 'person', places: 'place', events: 'event', groups: 'group', identified: 'identified', located: 'located' }
const ELEMENTS = {
  people: { list: 'listPerson', entry: 'person', name: 'persName' },
  places: { list: 'listPlace', entry: 'place', name: 'placeName' },
  events: { list: 'listEvent', entry: 'event', name: 'eventName' },
  groups: { list: 'listOrg', entry: 'org', name: 'orgName' },
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// ---- the pinned schemas ------------------------------------------------------------------------------------------

/** The stored schema files, each checked against its pinned bytes and SHA-256; one that differs stops the run. */
export function readStandards(folder = standardsFolder) {
  const pins = JSON.parse(readFileSync(join(folder, 'pins.json'), 'utf8'))
  const files = {}
  for (const pin of pins.files) {
    const bytes = readFileSync(join(folder, pin.file))
    if (bytes.length !== pin.bytes || sha256(bytes) !== pin.sha256) throw new Error(`${pin.file} is not the pinned file (${pin.bytes} bytes, SHA-256 ${pin.sha256}).`)
    files[pin.file] = bytes
  }
  for (const needed of ['tei_all.rng', 'lpf_v2.0.jsonld', 'csl-citation.json']) if (!files[needed]) throw new Error(`${needed} is not pinned in ${join(folder, 'pins.json')}.`)
  return files
}

/** A validator of LPF FeatureCollections against the pinned World Historical Gazetteer schema. */
export function lpfValidator(standards) {
  // strict: false for the schema's own keys (comment, @context, required-NOT-IN-LPF-TSV-SPEC); unicodeRegExp: false
  // because its URL pattern escapes `:`, which a `u` pattern refuses.
  const ajv = new Ajv({ strict: false, unicodeRegExp: false, allErrors: true })
  ajv.addSchema(JSON.parse(standards['csl-citation.json'].toString('utf8')))
  const validate = ajv.compile(JSON.parse(standards['lpf_v2.0.jsonld'].toString('utf8')))
  return (collection) => (validate(collection) ? [] : validate.errors.map((error) => `${error.instancePath || '/'} ${error.message}`))
}

/**
 * Validates TEI documents against the pinned tei_all.rng (RELAX NG, libxml2 in WebAssembly, in a worker thread).
 * Takes `[{ name, xml }]`; returns a map of name to the list of problems (empty when valid).
 */
export async function validateTei(standards, documents) {
  if (documents.length === 0) return new Map()
  // Partition documents into cost-balanced buckets and validate them in parallel worker threads so
  // validating 250+ TEI standOff documents stays well within xmllint-wasm linear memory and keeps
  // every worker busy without an idle tail wave. libxml2 RELAX NG validation scales superlinearly
  // on very large <listPerson>/<listPlace> files, so weight each document quadratically in MB
  // plus a linear term and align bucketCount to a multiple of maxWorkers.
  const maxWorkers = Math.max(1, Math.min(8, availableParallelism(), documents.length))
  const totalBytes = documents.reduce((sum, doc) => sum + doc.xml.length, 0)
  const rawBuckets = Math.max(
    documents.length <= 16 ? 1 : maxWorkers,
    Math.ceil(totalBytes / (32 * 1024 * 1024)),
  )
  const alignedBuckets = documents.length <= 16
    ? rawBuckets
    : rawBuckets > maxWorkers
      ? Math.ceil(rawBuckets / maxWorkers) * maxWorkers
      : totalBytes > 32 * 1024 * 1024
        ? Math.min(documents.length, maxWorkers * 2)
        : rawBuckets
  const bucketCount = Math.min(alignedBuckets, documents.length)
  const docCost = (doc) => {
    const mb = doc.xml.length / (1024 * 1024)
    return (mb ** 4) + 0.5 * mb
  }
  const maxBucketBytes = 32 * 1024 * 1024
  const buckets = Array.from({ length: bucketCount }, () => ({ cost: 0, bytes: 0, docs: [] }))
  const sortedBySize = [...documents].sort((a, b) => b.xml.length - a.xml.length)
  for (const doc of sortedBySize) {
    let lightest = null
    for (let i = 0; i < buckets.length; i += 1) {
      const candidate = buckets[i]
      if (candidate.docs.length > 0 && candidate.bytes + doc.xml.length > maxBucketBytes) continue
      if (!lightest || candidate.cost < lightest.cost) lightest = candidate
    }
    if (!lightest) {
      lightest = buckets.reduce((best, candidate) => (candidate.bytes < best.bytes ? candidate : best), buckets[0])
    }
    lightest.docs.push(doc)
    lightest.cost += docCost(doc)
    lightest.bytes += doc.xml.length
  }
  const nonEmptyBuckets = buckets.filter((bucket) => bucket.docs.length > 0)
  nonEmptyBuckets.sort((a, b) => b.cost - a.cost)
  const problems = new Map()
  let nextIndex = 0
  const runWorker = async () => {
    while (nextIndex < nonEmptyBuckets.length) {
      const slice = nonEmptyBuckets[nextIndex].docs
      nextIndex += 1
      const names = slice.map((_, index) => `doc${index}.xml`)
      const result = await validateXML({
        xml: slice.map((document, index) => ({ fileName: names[index], contents: document.xml })),
        schema: [{ fileName: 'tei_all.rng', contents: standards['tei_all.rng'] }],
        extension: 'relaxng',
        maxMemoryPages: 16384,
      })
      // xmllint ends the output of each document with "<file> validates" or "<file> fails to validate"; a document is
      // valid only when it says so. Its problems are the errors that name it with a line.
      const output = result.rawOutput.split(/\r?\n/u)
      for (const [index, document] of slice.entries()) {
        const own = result.errors.filter((error) => error.loc?.fileName === names[index]).map((error) => `line ${error.loc.lineNumber}: ${error.message}`)
        const validates = output.includes(`${names[index]} validates`)
        problems.set(document.name, validates && own.length === 0 ? [] : own.length > 0 ? own : [output.filter((line) => line.includes(names[index])).join('; ') || 'not valid'])
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxWorkers, nonEmptyBuckets.length) }, () => runWorker()))
  return problems
}

// ---- the edition and the release -------------------------------------------------------------------------------

/** The pack of a pin, read from the reviewed copy and held to the pinned bytes and SHA-256. */
export function readPinnedPack(workId, folder = join(root, 'reviewed-sources', 'work-names')) {
  const pin = WORK_NAME_PINS[workId]
  if (!pin) throw new Error(`${workId} has no pinned names pack.`)
  const bytes = readFileSync(join(folder, `${workId}.names.json`))
  if (bytes.length !== pin.bytes || sha256(bytes) !== pin.sha256) throw new Error(`${workId}.names.json is not the pinned pack (${pin.bytes} bytes, SHA-256 ${pin.sha256}).`)
  return { pack: JSON.parse(bytes.toString('utf8')), pin }
}

/** The edition a pack was built from, as the catalog pins it: its title, author, source and the files read. */
export function editionOf(workId, editionId, pin, catalog = releaseResourceCatalog) {
  const resource = catalog.find((entry) => entry.validator?.workId === workId && entry.validator?.editionId === editionId)
  if (!resource) throw new Error(`${workId}: the catalog has no edition ${editionId}.`)
  const language = LANGUAGE_TAGS[resource.language]
  if (!language) throw new Error(`${workId}: no BCP 47 tag is known for the edition language ${resource.language}.`)
  const files = resource.assets.filter((asset) => asset.id !== 'names').map((asset) => {
    if (!/^https:\/\//u.test(asset.url ?? '') || !Number.isInteger(asset.bytes) || !/^[0-9a-f]{64}$/u.test(asset.sha256 ?? '')) throw new Error(`${workId}: the edition file ${asset.id} is not pinned by address, bytes and SHA-256.`)
    return { url: asset.url, bytes: asset.bytes, sha256: asset.sha256 }
  })
  if (files.length === 0) throw new Error(`${workId}: the edition has no pinned files.`)
  // The catalog adds the names release and the pack's credit to the edition's version and credit; the edition is without them.
  const version = resource.publishedVersion.replace(/, names \d{4}-\d{2}-\d{2}$/u, '')
  const attribution = pin.attribution && resource.attribution.endsWith(` ${pin.attribution}`) ? resource.attribution.slice(0, -pin.attribution.length - 1) : resource.attribution
  return {
    editionId,
    title: resource.title,
    ...(resource.validator.title && resource.validator.title !== resource.title ? { editionTitle: resource.validator.title } : {}),
    ...(resource.shelf?.author ?? resource.validator.author ? { author: resource.shelf?.author ?? resource.validator.author } : {}),
    ...(resource.validator.translator ? { translator: resource.validator.translator } : {}),
    sourceName: resource.sourceName,
    sourceUrl: resource.sourceUrl,
    version,
    attribution,
    language,
    files,
  }
}

const releaseTag = (release) => (release.startsWith('names-') ? release : `names-${release}`)
export const entryUri = (release, workId, key) => `${RELEASE_HOST}/${releaseTag(release)}/${TEI_FILE(workId)}#${xmlIdOf(key)}`

// ---- TEI -------------------------------------------------------------------------------------------------------

const escapeText = (value) => String(value).replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
const escapeAttribute = (value) => escapeText(value).replace(/"/gu, '&quot;')
const attributes = (values) => Object.entries(values).filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('')
const element = (name, values, text) => `<${name}${attributes(values)}>${escapeText(text)}</${name}>`
const empty = (name, values) => `<${name}${attributes(values)}/>`
const year = (value) => (value < 0 ? `-${String(-value).padStart(4, '0')}` : String(value).padStart(4, '0'))
const dataSourceId = (id) => `data-${id}`
const licenseUrl = (spdx) => {
  const url = LICENSE_URLS[spdx]
  if (!url) throw new Error(`No address is known for the licence ${spdx}.`)
  return url
}

// An entry's xml:id is its pack key. A character an XML name does not allow there (and `_` itself) is written as
// `_`, its code point in hexadecimal and `_`, so the id stays unique and the key can be read back from it. Allowed
// are the ASCII letters, digits, `-` and `.` (not first), and the Latin letters from U+00C0 to U+024F
// except U+00D7 and U+00F7, which both editions of the XML name rules accept.
const NAME_START = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/u
const NAME_PART = /[A-Za-z0-9.\-\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/u
export const xmlIdOf = (key) => [...key].map((character, index) => ((index === 0 ? NAME_START : NAME_PART).test(character) ? character : `_${character.codePointAt(0).toString(16)}_`)).join('')
export const keyOfXmlId = (id) => id.replace(/_([0-9a-f]+)_/gu, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
export const XML_ID_RULE = 'Each xml:id in the standOff is the key of the entry in the names pack; a character an XML name does not allow there, and _ itself, is written as _, its Unicode code point in hexadecimal, and _.'

function checkEntries(pack) {
  const problems = validatePack(pack)
  if (problems.length > 0) throw new Error(`${pack.workId}: the pack is not whole: ${problems.slice(0, 5).join('; ')}`)
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    for (const entry of pack[list]) {
      if (!Array.isArray(entry.units) || entry.units.length === 0) throw new Error(`${pack.workId}: ${entry.key} gives a count, not the paragraphs it occurs in.`)
      if (!KNOWN_CONFIDENCE.has(entry.confidence)) throw new Error(`${pack.workId}: ${entry.key} has the confidence ${entry.confidence}, which has no TEI or LPF form.`)
    }
  }
}

function entryLines(list, entry, edition, indent) {
  const { entry: tag, name } = ELEMENTS[list]
  const lines = []
  const push = (line) => lines.push(`${indent}  ${line}`)
  const names = () => {
    push(element(name, { type: 'main', 'xml:lang': edition.language }, entry.label))
    for (const form of entry.matchNames) push(element(name, { type: 'printed', 'xml:lang': edition.language }, form))
  }
  const identity = () => {
    if (entry.identity) push(element('idno', { type: 'URI', subtype: 'wikidata', cert: TEI_CERT[entry.confidence] }, `${WIKIDATA_ENTITY}${entry.identity.qid}`))
  }
  const location = () => {
    if (!entry.point) return
    const { lat, lon, featureId, source } = entry.point
    const values = { source: `#${dataSourceId(source)}`, corresp: featureId, cert: TEI_CERT[entry.confidence] }
    if (entry.approximate) {
      push(`<location${attributes(values)}>`)
      push(`  ${element('geo', {}, `${lat} ${lon}`)}`)
      push(`  ${element('note', {}, entry.note ?? APPROXIMATE_NOTE)}`)
      push('</location>')
    } else push(`<location${attributes(values)}>${element('geo', {}, `${lat} ${lon}`)}</location>`)
  }
  // The order each element takes in tei_all: a place takes its names and location before its identity, an event
  // its identity before its name, a person and a group their names first.
  if (list === 'events') {
    identity()
    names()
  } else if (list === 'places') {
    names()
    location()
    identity()
  } else {
    names()
    identity()
  }
  push(element('note', { type: 'rule' }, entry.rule))
  push('<listRef type="occurrences">')
  for (const unit of entry.units) push(`  ${empty('ptr', { cRef: unit })}`)
  push('</listRef>')
  return [`${indent}<${tag}${attributes({ 'xml:id': xmlIdOf(entry.key) })}>`, ...lines, `${indent}</${tag}>`]
}

/** The TEI P5 document of a pack: its header from the pack, the pins and the edition, and its entries as standOff lists. */
export function teiOf(pack, pin, edition, release) {
  checkEntries(pack)
  const tag = releaseTag(release)
  const licenses = pin.license ? pin.license.split(' AND ') : []
  const quality = pack.quality
  const measured = typeof quality.coverage === 'number'
  const sourceNames = new Map(pack.data.map((source) => [source.id, SHORT_NAMES[source.id] ?? source.id]))
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TEI xmlns="http://www.tei-c.org/ns/1.0" xml:lang="en">',
    '  <teiHeader>',
    '    <fileDesc>',
    '      <titleStmt>',
    `        ${element('title', {}, `People, places, events and groups named in ${edition.title}`)}`,
    '      </titleStmt>',
    '      <extent>',
    ...COUNT_UNITS.filter((unit) => Number.isInteger(pack.counts?.[unit])).map((unit) => `        ${empty('measure', { unit: COUNT_UNIT_NAMES[unit], quantity: pack.counts[unit] })}`),
    '      </extent>',
    '      <publicationStmt>',
    '        <publisher>Minnex Study</publisher>',
    `        ${element('idno', { type: 'workId' }, pack.workId)}`,
    `        ${element('idno', { type: 'editionId' }, pack.editionId)}`,
    `        ${element('idno', { type: 'release' }, tag)}`,
    `        ${element('idno', { type: 'URI' }, `${RELEASE_HOST}/${tag}/${TEI_FILE(pack.workId)}`)}`,
    `        ${empty('date', { when: pack.builtAt })}`,
    '        <availability status="free">',
    ...licenses.map((spdx) => `          ${element('licence', { target: licenseUrl(spdx) }, spdx)}`),
    `          ${element('p', {}, pin.rights)}`,
    ...(pin.attribution ? [`          ${element('p', {}, pin.attribution)}`] : []),
    '        </availability>',
    '      </publicationStmt>',
    '      <sourceDesc>',
    '        <bibl xml:id="edition">',
    `          ${element('title', { type: 'main' }, edition.title)}`,
    ...(edition.editionTitle ? [`          ${element('title', { type: 'alt' }, edition.editionTitle)}`] : []),
    ...(edition.author ? [`          ${element('author', {}, edition.author)}`] : []),
    ...(edition.translator ? [`          <respStmt><resp>translated by</resp>${element('name', {}, edition.translator)}</respStmt>`] : []),
    `          ${element('edition', {}, edition.version)}`,
    `          ${element('publisher', {}, edition.sourceName)}`,
    `          ${element('idno', { type: 'editionId' }, edition.editionId)}`,
    `          ${element('ref', { target: edition.sourceUrl }, edition.sourceUrl)}`,
    `          ${element('note', { type: 'attribution' }, edition.attribution)}`,
    ...edition.files.map((file) => `          <relatedItem type="file"><bibl>${element('ref', { target: file.url }, file.url)}${element('idno', { type: 'sha256' }, file.sha256)}${empty('measure', { unit: 'byte', quantity: file.bytes })}</bibl></relatedItem>`),
    '        </bibl>',
    ...(pack.data.length > 0 ? [
      '        <listBibl type="data">',
      ...pack.data.flatMap((source) => [
        `          <bibl${attributes({ 'xml:id': dataSourceId(source.id) })}>`,
        `            ${element('title', {}, sourceNames.get(source.id))}`,
        `            ${element('edition', {}, source.version)}`,
        `            ${element('ref', { target: source.url }, source.url)}`,
        `            <availability>${LICENSES[source.rights] ? element('licence', { target: licenseUrl(LICENSES[source.rights]) }, source.rights) : element('p', {}, source.rights)}</availability>`,
        `            ${element('note', { type: 'attribution' }, source.attribution)}`,
        '          </bibl>',
      ]),
      '        </listBibl>',
    ] : []),
    '      </sourceDesc>',
    '    </fileDesc>',
    '    <encodingDesc>',
    '      <appInfo>',
    `        <application${attributes({ ident: pack.builder.id, version: pack.builder.version })}>`,
    `          ${element('label', {}, `Minnex names builder, format ${pack.format}`)}`,
    `          ${element('p', {}, `Names read by the model ${pack.model.id} through ${pack.model.via}.`)}`,
    '        </application>',
    '      </appInfo>',
    '      <editorialDecl>',
    '        <interpretation>',
    `          ${element('p', {}, quality.method)}`,
    ...(quality.chapters.length > 0 ? [`          <p>Chapters measured: ${quality.chapters.map((chapter) => empty('ref', { cRef: chapter })).join(' ')}</p>`] : []),
    ...(measured ? [
      `          <p>${[
        empty('measure', { type: 'coverage', quantity: quality.coverage }),
        empty('measure', { type: 'correctness', quantity: quality.correctness }),
        empty('measure', { type: 'checkedEntries', quantity: quality.checkedEntries }),
        empty('measure', { type: 'referenceNames', quantity: quality.reference.names }),
        empty('measure', { type: 'referenceRecurring', quantity: quality.reference.recurring }),
      ].join('')}</p>`,
    ] : []),
    '        </interpretation>',
    '        <normalization>',
    `          ${element('p', {}, XML_ID_RULE)}`,
    '          <p>The printed forms are the names exactly as the edition prints them, a line-break hyphen included.</p>',
    '        </normalization>',
    '      </editorialDecl>',
    '      <refsDecl>',
    '        <p>An occurrence is given as a cRef of the form division/paragraph: the division path as Minnex Study divides the pinned files of the edition (#edition), then the number of the paragraph in that division, counting from 1. A cRef is not an address inside a source file.</p>',
    '      </refsDecl>',
    '      <listPrefixDef>',
    `        <prefixDef ident="wikidata" matchPattern="(Q\\d+)" replacementPattern="${WIKIDATA_ENTITY}$1"><p>A Wikidata item.</p></prefixDef>`,
    '      </listPrefixDef>',
    '      <geoDecl datum="WGS84">Each geo gives latitude, then longitude, in decimal degrees.</geoDecl>',
    '    </encodingDesc>',
    '    <profileDesc>',
    `      <langUsage>${element('language', { ident: edition.language }, `The names are printed in the language of the edition (${edition.language}).`)}</langUsage>`,
    '      <settingDesc>',
    `        <setting>${element('date', { from: year(pack.setting.startYear), to: year(pack.setting.endYear) }, `${pack.setting.startYear} to ${pack.setting.endYear}`)}</setting>`,
    '      </settingDesc>',
    '    </profileDesc>',
    '  </teiHeader>',
    '  <standOff>',
  ]
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    if (pack[list].length === 0) continue
    lines.push(`    <${ELEMENTS[list].list}>`)
    for (const entry of pack[list]) lines.push(...entryLines(list, entry, edition, '      '))
    lines.push(`    </${ELEMENTS[list].list}>`)
  }
  lines.push('  </standOff>', '</TEI>', '')
  return lines.join('\n')
}

// ---- LPF -------------------------------------------------------------------------------------------------------

/** The Linked Places Format FeatureCollection of a pack's places, one feature per place, located or not. */
export function lpfOf(pack, pin, edition, release) {
  checkEntries(pack)
  const sources = new Map(pack.data.map((source) => [source.id, source]))
  const when = {
    timespans: [{ start: { in: year(pack.setting.startYear) }, end: { in: year(pack.setting.endYear) } }],
    label: SETTING_LABEL,
  }
  const editionLabel = [edition.title, edition.editionTitle, edition.sourceName, edition.version].filter(Boolean).join(', ')
  const feature = (place) => {
    const certainty = LPF_CERTAINTY[place.confidence]
    let geometry = null
    if (place.point) {
      const source = sources.get(place.point.source)
      geometry = {
        type: 'Point',
        coordinates: [place.point.lon, place.point.lat],
        ...(place.approximate ? { certainty: 'less-certain' } : certainty ? { certainty } : {}),
        citations: [{ label: source.attribution, '@id': source.url }],
      }
    }
    return {
      '@id': entryUri(release, pack.workId, place.key),
      type: 'Feature',
      properties: { title: place.label },
      names: place.matchNames.map((form) => ({ toponym: form, lang: edition.language, citations: [{ label: editionLabel, '@id': edition.sourceUrl }], when })),
      types: [{ label: PLACE_TYPE }],
      geometry,
      ...(place.identity ? { links: [{ type: 'closeMatch', identifier: `${WIKIDATA_ENTITY}${place.identity.qid}` }] } : {}),
      ...(place.approximate ? { descriptions: [{ value: place.note ?? APPROXIMATE_NOTE, lang: 'en' }] } : {}),
    }
  }
  return {
    type: 'FeatureCollection',
    '@context': LPF_CONTEXT,
    ...(pin.license ? { license: pin.license } : {}),
    ...(pin.attribution ? { attribution: pin.attribution } : {}),
    features: pack.places.map(feature),
  }
}

export const lpfText = (collection) => `${JSON.stringify(collection, null, 2)}\n`

// ---- the run ---------------------------------------------------------------------------------------------------

/**
 * Exports the TEI and LPF files of the pinned packs, validates every file, and only then writes them into `out`.
 * Returns one record per work with the file names, bytes and SHA-256 of both files.
 */
export async function exportWorkNamesStandards({ out = join(root, 'reviewed-sources', 'work-names'), workIds = Object.keys(WORK_NAME_PINS).sort(), release = WORK_NAMES_RELEASE } = {}) {
  const standards = readStandards()
  const validateLpf = lpfValidator(standards)
  const made = workIds.map((workId) => {
    const { pack, pin } = readPinnedPack(workId)
    const edition = editionOf(workId, pack.editionId, pin)
    const collection = lpfOf(pack, pin, edition, release)
    return { workId, tei: teiOf(pack, pin, edition, release), collection, lpf: lpfText(collection) }
  })
  const problems = []
  const teiProblems = await validateTei(standards, made.map((work) => ({ name: work.workId, xml: work.tei })))
  for (const work of made) {
    for (const problem of teiProblems.get(work.workId)) problems.push(`${TEI_FILE(work.workId)}: ${problem}`)
    for (const problem of validateLpf(work.collection)) problems.push(`${LPF_FILE(work.workId)}: ${problem}`)
  }
  if (problems.length > 0) throw new Error(`Not valid against the pinned schemas, nothing written:\n${problems.slice(0, 20).join('\n')}`)
  mkdirSync(out, { recursive: true })
  return made.map((work) => {
    const files = [[TEI_FILE(work.workId), work.tei], [LPF_FILE(work.workId), work.lpf]].map(([name, text]) => {
      const bytes = Buffer.from(text, 'utf8')
      writeFileSync(join(out, name), bytes)
      return { name, bytes: bytes.length, sha256: sha256(bytes) }
    })
    return { workId: work.workId, files }
  })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const option = (name) => {
    const at = process.argv.indexOf(`--${name}`)
    return at > 0 ? process.argv[at + 1] : undefined
  }
  const work = option('work')
  const out = option('out')
  const results = await exportWorkNamesStandards({ ...(out ? { out: resolve(out) } : {}), ...(work ? { workIds: [work] } : {}) })
  for (const result of results) for (const file of result.files) console.log(`${file.name}  ${file.bytes} bytes  ${file.sha256}  valid`)
  console.log(`${results.length} packs exported for ${WORK_NAMES_RELEASE}; every file is valid against its pinned schema.`)
}
