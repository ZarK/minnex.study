// Pure parser for the installed "Ancient Geographies Annotated Odyssey" resource (Zenodo
// 10.5281/zenodo.17591343, catalog id `odyssey-annotations`, asset `ancient-geographies.zip`).
// Turns the Recogito annotation export bundled per book into atlas evidence keyed to Odyssey
// CTS references (docs/spec.md 6.4/6.5, 8.4-8.9; src/domain/atlas.ts, src/domain/corpus.ts).
//
// This module takes bytes in and returns plain data out -- no installed-asset reads, no
// Pleiades coordinate lookups. server/atlas/atlas-service.mjs (a later issue) is responsible
// for reading the installed asset via resource-store.mjs's readInstalledAsset and for
// resolving `pleiadesUri` into actual coordinates from the installed Pleiades gazetteer. A
// PLACE annotation with no gazetteer identification, and any PERSON annotation (the Recogito
// tagset never gazetteers personal names -- see the bundled annotation-guidelines-english.md:
// "For personal names... we don't have a gazetteer we can reference to"), is surfaced here as
// `kind: 'literary'` with `geometry: null` and no coordinates are ever invented for it (spec 4).
//
// Archive shape (verified against the installed resource and mirrored by
// server/validators.mjs's validateOdysseyAnnotations):
//   ancient-geographies.zip
//     ancient-geographies/odyssey/urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-<1..24>.zip
//       manifest              -- Recogito export marker, not parsed here
//       metadata.json         -- { parts: [{ id, file, content_type }] }, exactly one TEI part
//       parts/<uuid>.xml      -- TEI of that book's Greek text (Perseus grc2 edition)
//       annotations.jsonl     -- one Recogito annotation JSON object per line
//       signature             -- export signature, not parsed here
//
// Anchor grammar: `from=<xpath>::<charOffset>;to=<xpath>::<charOffset>`, where <xpath> is an
// absolute path of `tagName[position]` steps, e.g.
//   /TEI[1]/text[1]/body[1]/div[1]/div[1]/q[2]/l[13]
//   /TEI[1]/text[1]/body[1]/div[1]/div[1]/l[71]
//   /TEI[1]/text[1]/body[1]/div[1]/div[1]/q[7]/q[2]/l[21]
// `position` is the element's 1-based rank among ITS PARENT's children that share its tag
// name (standard XPath sibling-position semantics) -- not its rank among all children, and
// not the target <l>'s own `n` attribute. <q> (direct-speech) wrapping is transparent to this
// count only in the sense that q and l never share a tag name, so a <q> nested at the same
// level as sibling <l>s does not perturb their l[N] positions; but an <l> nested INSIDE a
// <q> is itself only counted among that <q>'s own <l> children, at any nesting depth (q
// inside q is attested). The anchor always terminates at an <l> element; this module reads
// that element's `n` attribute as the canonical line number and ignores the char offset (only
// line-level resolution is needed to key a CTS reference). One annotation in the installed
// corpus anchors `from` and `to` on two different <l> elements (a same-book span); when that
// happens the resolved Reference carries different `start`/`end` addresses.

import { listZipEntries, readZipEntry } from '../archive.mjs'
import { corpusId, describeScope, toCanonicalAddress, workUrn } from '../corpus/odyssey-adapter.mjs'

// The Greek edition URN (see server/corpus/odyssey-adapter.mjs's EDITION_ASSETS) that this
// annotation set was made against ("Imported from ...tlg0012.tlg002.perseus-grc2:<book>" in
// every book's metadata.json description).
const GREEK_EDITION_ID = `${workUrn}.perseus-grc2`

const BOOK_ENTRY_PATTERN = /^ancient-geographies\/odyssey\/urn-cts-greekLit-tlg0012\.tlg002\.perseus-grc2-(\d+)\.zip$/

// ---------------------------------------------------------------------------------
// Minimal dependency-free XML element-tree builder (extends the regex tag-scan style of
// server/corpus/perseus.mjs with an actual parent -> children index, which anchor resolution
// needs to evaluate `tagName[position]` XPath steps).
// ---------------------------------------------------------------------------------

function attr(attrsString, name) {
  const match = attrsString.match(new RegExp(`\\b${name}="([^"]*)"`))
  return match ? match[1] : null
}

/**
 * Builds a minimal element tree ({ tagName, attrsRaw, children }) from a TEI document,
 * ignoring text nodes (anchor resolution only needs element structure and the `n` attribute
 * of the <l> elements it terminates at).
 *
 * @param {string} xml
 * @returns {{ tagName: string, attrsRaw: string, children: Array<object> }}
 */
function buildElementTree(xml) {
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '')
  const tagPattern = /<(\/)?([A-Za-z][\w:.-]*)([^>]*)>/g
  const documentNode = { tagName: null, attrsRaw: '', children: [] }
  const stack = [documentNode]
  let match
  while ((match = tagPattern.exec(cleaned))) {
    const closing = Boolean(match[1])
    const tagName = match[2]
    let attrsRaw = match[3]
    let selfClosing = false
    if (/\/\s*$/.test(attrsRaw)) {
      selfClosing = true
      attrsRaw = attrsRaw.slice(0, attrsRaw.lastIndexOf('/'))
    }

    if (closing) {
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].tagName === tagName) {
          stack.length = index
          break
        }
      }
      continue
    }

    const node = { tagName, attrsRaw, children: [] }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }

  const root = documentNode.children[0]
  if (!root) throw new Error('The TEI document has no root element.')
  return root
}

// Resolves an absolute `/tagName[position]/...` XPath-lite path to the element it names.
// `position` is 1-based and counted only among same-tag-name siblings under that step's
// parent, matching standard XPath `tag[N]` position semantics.
function resolveElement(root, path) {
  const steps = path.split('/').filter(Boolean)
  let current = root
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const stepMatch = step.match(/^([A-Za-z][\w:.-]*)\[(\d+)\]$/)
    if (!stepMatch) throw new Error(`Unsupported anchor step "${step}" in path "${path}".`)
    const [, tagName, positionText] = stepMatch
    const position = Number(positionText)

    if (index === 0) {
      if (current.tagName !== tagName) {
        throw new Error(`Anchor path root "${tagName}" does not match the document root "${current.tagName}".`)
      }
      continue
    }

    const siblings = current.children.filter((child) => child.tagName === tagName)
    const next = siblings[position - 1]
    if (!next) throw new Error(`Anchor step "${step}" not found under <${current.tagName}> in path "${path}".`)
    current = next
  }
  return current
}

// Resolves an anchor path to the canonical line number of the <l> element it terminates at
// (the anchor grammar always terminates at an <l>; see this module's header comment).
function resolveAnchorLineNumber(root, path) {
  const element = resolveElement(root, path)
  if (element.tagName !== 'l') {
    throw new Error(`Anchor path "${path}" does not resolve to a <l> element (found <${element.tagName}>).`)
  }
  const lineNumber = attr(element.attrsRaw, 'n')
  if (lineNumber === null) throw new Error(`Anchor path "${path}" resolves to a <l> element with no "n" attribute.`)
  return lineNumber
}

// Splits `from=<path>::<offset>;to=<path>::<offset>` into its two element paths (the char
// offsets are not needed for line-level resolution and are discarded here).
function parseAnchor(anchor) {
  const match = typeof anchor === 'string' && anchor.match(/^from=([^;]+);to=(.+)$/)
  if (!match) throw new Error(`Unsupported anchor grammar: ${JSON.stringify(anchor)}.`)
  const [, fromRaw, toRaw] = match
  return { from: fromRaw.split('::')[0], to: toRaw.split('::')[0] }
}

// ---------------------------------------------------------------------------------
// Annotation body classification
// ---------------------------------------------------------------------------------

function hostOf(uri) {
  try {
    return new URL(uri).host
  } catch {
    return null
  }
}

// Classifies a single Recogito PLACE body into this module's evidence shape. A PLACE body
// carries a gazetteer `uri` only when the annotator found a real-world identification; a
// `status.value` of NOT_IDENTIFIABLE (the only other status observed in the installed corpus
// besides VERIFIED) means the annotator looked and found none, so no uri is present -- that is
// exactly a 'literary' place in the atlas domain sense (src/domain/atlas.ts: no proposed
// real-world location, so geometry must stay null and no coordinates may be invented for it).
//
// The installed corpus's gazetteer URIs are not exclusively Pleiades: alongside
// pleiades.stoa.org, a handful of PLACE bodies cite sws.geonames.org or geo-kima.org (see this
// module's header/report notes). Only a pleiades.stoa.org URI is surfaced as `pleiadesUri`,
// because that is the only gazetteer this project installs locally (server/resource-catalog.mjs
// 'historical-map') and the only one atlas-service can resolve coordinates from; the other
// gazetteer's URI is preserved losslessly as `externalUri` instead of being dropped or
// misrepresented as either a resolvable Pleiades identification or a literary non-identification.
function classifyPlaceBody(body) {
  const status = body.status?.value ?? null
  if (!body.uri) return { kind: 'literary', status, confidence: 'literary' }

  const host = hostOf(body.uri)
  if (host === 'pleiades.stoa.org') {
    return { kind: 'place', pleiadesUri: body.uri, status, confidence: status === 'VERIFIED' ? 'high' : 'medium' }
  }
  return { kind: 'place', externalUri: body.uri, status, confidence: status === 'VERIFIED' ? 'medium' : 'low' }
}

function alternativeFromPlaceBody(body) {
  const classification = classifyPlaceBody(body)
  const alternative = {}
  if (classification.pleiadesUri) alternative.pleiadesUri = classification.pleiadesUri
  if (classification.externalUri) alternative.externalUri = classification.externalUri
  if (classification.status) alternative.status = classification.status
  return alternative
}

/**
 * @typedef {object} OdysseyAnnotation
 * @property {string} annotationId
 * @property {'place'|'literary'} kind
 * @property {import('../../src/domain/corpus').Reference} reference
 * @property {string} [pleiadesUri] present only when a PLACE body cites pleiades.stoa.org
 * @property {string} [externalUri] present only when a PLACE body cites a non-Pleiades gazetteer
 * @property {string} [status] the raw PLACE body status.value (e.g. 'VERIFIED', 'NOT_IDENTIFIABLE')
 * @property {import('../../src/domain/atlas').ConfidenceLevel} confidence
 * @property {string} label the annotated span's own text (the QUOTE body value)
 * @property {null} geometry always null -- coordinates are resolved later, from Pleiades, by atlas-service
 * @property {Array<{pleiadesUri?: string, externalUri?: string, status?: string}>} [alternatives]
 *   additional PLACE-body identifications competing for the same span, never collapsed to one
 */

function toOdysseyAnnotation(annotation, root, bookId) {
  const { from, to } = parseAnchor(annotation.anchor)
  const fromLine = Number(resolveAnchorLineNumber(root, from))
  const toLine = to === from ? fromLine : Number(resolveAnchorLineNumber(root, to))

  const startAddress = toCanonicalAddress({ book: bookId, lineStart: fromLine, lineEnd: fromLine })
  const endAddress = toCanonicalAddress({ book: bookId, lineStart: toLine, lineEnd: toLine })
  const displayAddress = fromLine === toLine
    ? describeScope({ book: bookId, lineStart: fromLine, lineEnd: fromLine })
    : describeScope({ book: bookId, lineStart: fromLine, lineEnd: toLine })

  /** @type {import('../../src/domain/corpus').Reference} */
  const reference = {
    corpusId,
    editionId: GREEK_EDITION_ID,
    start: startAddress,
    end: endAddress,
    displayAddress,
  }

  const bodies = Array.isArray(annotation.bodies) ? annotation.bodies : []
  const label = bodies.find((body) => body.type === 'QUOTE')?.value ?? ''
  const placeBodies = bodies.filter((body) => body.type === 'PLACE')
  const hasPerson = bodies.some((body) => body.type === 'PERSON')

  let classification
  let alternatives = []
  if (placeBodies.length > 0) {
    classification = classifyPlaceBody(placeBodies[0])
    alternatives = placeBodies.slice(1).map(alternativeFromPlaceBody)
  } else if (hasPerson) {
    // Recogito never gazetteers personal names (see this module's header comment), so a
    // PERSON-only annotation always carries no real-world location -- 'literary' per the
    // same rule a URI-less PLACE body gets.
    classification = { kind: 'literary', status: null, confidence: 'literary' }
  } else {
    throw new Error(`Annotation ${annotation.annotation_id} has neither a PLACE nor a PERSON body.`)
  }

  /** @type {OdysseyAnnotation} */
  const result = {
    annotationId: annotation.annotation_id,
    kind: classification.kind,
    reference,
    confidence: classification.confidence,
    label,
    geometry: null,
  }
  if (classification.pleiadesUri) result.pleiadesUri = classification.pleiadesUri
  if (classification.externalUri) result.externalUri = classification.externalUri
  if (classification.status) result.status = classification.status
  if (alternatives.length > 0) result.alternatives = alternatives
  return result
}

// ---------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------

/**
 * Parses one book's Recogito export archive (the inner
 * `urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-<book>.zip`) into atlas evidence.
 *
 * @param {Buffer} bookZipBytes
 * @param {number|string} bookNumber the Odyssey book this archive covers (1-24)
 * @returns {{ annotations: OdysseyAnnotation[] }}
 */
export function parseBookAnnotations(bookZipBytes, bookNumber) {
  const entries = listZipEntries(bookZipBytes)

  const metadataEntry = entries.find((entry) => entry.name === 'metadata.json')
  if (!metadataEntry) throw new Error('The book archive is missing metadata.json.')
  const metadata = JSON.parse(readZipEntry(bookZipBytes, metadataEntry).toString('utf8'))
  const part = metadata.parts?.[0]
  if (!part?.file) throw new Error('The book archive metadata.json declares no TEI part.')

  const xmlEntry = entries.find((entry) => entry.name === `parts/${part.file}`)
  if (!xmlEntry) throw new Error(`The book archive is missing parts/${part.file}.`)
  const root = buildElementTree(readZipEntry(bookZipBytes, xmlEntry).toString('utf8'))

  const jsonlEntry = entries.find((entry) => entry.name === 'annotations.jsonl')
  if (!jsonlEntry) throw new Error('The book archive is missing annotations.jsonl.')
  const jsonl = readZipEntry(bookZipBytes, jsonlEntry).toString('utf8')

  const bookId = String(bookNumber)
  const annotations = jsonl
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map((annotation) => toOdysseyAnnotation(annotation, root, bookId))

  return { annotations }
}

/**
 * Parses every one of the 24 per-book archives inside the installed
 * `ancient-geographies.zip` asset.
 *
 * @param {Buffer} ancientGeographiesZipBytes
 * @returns {Map<number, OdysseyAnnotation[]>} book number (1-24) -> that book's annotations
 */
export function parseAllBooks(ancientGeographiesZipBytes) {
  const entries = listZipEntries(ancientGeographiesZipBytes)
  const byBook = new Map()

  for (const entry of entries) {
    const match = entry.name.match(BOOK_ENTRY_PATTERN)
    if (!match) continue
    const bookNumber = Number(match[1])
    const bookBytes = readZipEntry(ancientGeographiesZipBytes, entry)
    const { annotations } = parseBookAnnotations(bookBytes, bookNumber)
    byBook.set(bookNumber, annotations)
  }

  return byBook
}
