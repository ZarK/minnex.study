import { createGunzip, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'

import {
  listTarGzipEntries,
  listZipEntries,
  readZipArchive,
  readZipEntry,
  stripArchiveRoot,
} from './archive.mjs'
import { parseUsfmArchive, parseUsfmBook } from './corpus/usfm.mjs'
import { scanBibleJsonStructure } from './corpus/bible-json.mjs'
import { parsePerseusEdition, perseusBookCount, perseusLineCount, perseusLineMilestoneCount } from './corpus/perseus.mjs'
import { eddaStructure, parsePoeticEdda, parsePoeticEddaWiki, parseProseEdda } from './corpus/edda.mjs'
import { findEddaNorseEdition } from './corpus/edda-norse-resources.mjs'
import {
  chapteredDivisionDigest,
  chapteredProseStructure,
  parseChapteredEdition,
} from './corpus/chaptered-prose.mjs'
import { historicalLiteratureEdition } from './corpus/historical-literature-works.mjs'
import { PRODUCED_TEXT_BAR, PRODUCED_TEXT_SMALLEST_SAMPLE, measuredErrorRate, parseProducedText } from './corpus/formats/produced-text.mjs'
import { NAME_PACK_ASSET_ID, NAME_PACK_LISTS, readNamePack, unprintedForms } from './corpus/work-names.mjs'
import { LINEAGE_ASSET_ID, lineagePackProblems, officeSuccession } from './lineage/lineage-pack.mjs'
import { validateLandmarkSnapshot } from './atlas/world/wikidata-landmark-pipeline.mjs'
import { parseDbfTable } from './atlas/world/shapefile.mjs'
import { inspectWorldMapArtPack, WorldMapArtPackError } from './atlas/world/world-map-art-validator.mjs'
import { inspectWorldSettlementArtPack, WorldSettlementArtPackError } from './atlas/world/world-settlement-art-validator.mjs'
import { WORLD_LANDMARK_CHUNKS } from './resource-catalog-landmarks.mjs'
import { DatabaseSync } from 'node:sqlite'
import { OHM_BOUNDARIES_SCHEMA_VERSION } from './atlas/world/ohm-boundaries.mjs'
import { WIKIDATA_REALMS_ASSET_ID } from './atlas/world/realm-reconciliation-ingest.mjs'
import { PMTILES_TILE_TYPE, PMTilesError, PMTilesReader } from './atlas/pmtiles-reader.mjs'
import {
  STUDY_CORPUS_FORMAT,
  parseStudyChapters,
  readStudyNamePack,
  validateStudyCorpusManifest,
} from './corpus/local-corpus-adapter.mjs'

export class ResourceValidationError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'ResourceValidationError'
    this.code = code
    this.details = details
  }
}

export async function hashFile(filePath, algorithm = 'sha256') {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

export async function validateResource(resource, assetPaths) {
  const integrity = []

  for (const asset of resource.assets.filter((candidate) => candidate.kind === 'download')) {
    const filePath = assetPaths.get(asset.id)
    if (!filePath) throw new ResourceValidationError('incomplete', `Missing ${asset.name}.`)

    if (!asset.sha256) {
      throw new ResourceValidationError('incompatible', `${asset.name} has no reviewed SHA-256 contract.`)
    }
    const sha256 = await hashFile(filePath)
    if (sha256 !== asset.sha256) {
      throw new ResourceValidationError('corrupt', `${asset.name} failed SHA-256 validation.`, {
        expected: asset.sha256,
        observed: sha256,
      })
    }

    if (asset.md5) {
      const md5 = await hashFile(filePath, 'md5')
      if (md5 !== asset.md5) {
        throw new ResourceValidationError('corrupt', `${asset.name} failed its published MD5 validation.`, {
          expected: asset.md5,
          observed: md5,
        })
      }
    }

    integrity.push({ assetId: asset.id, sha256, bytes: (await stat(filePath)).size })
  }

  let scope
  switch (resource.validator.kind) {
    case 'usfm':
      scope = await validateUsfm(resource, assetPaths.get('usfm'))
      break
    case 'usfm-structural':
      scope = await validateUsfmStructural(resource, assetPaths.get('usfm'))
      break
    case 'bible-json':
      scope = await validateBibleJson(resource, assetPaths.get('bible-json'))
      break
    case 'perseus-odyssey':
      scope = await validatePerseus(resource, assetPaths)
      break
    case 'edda':
      scope = await validateEdda(resource, assetPaths)
      break
    case 'edda-wiki':
      scope = await validateEddaWiki(resource, assetPaths)
      break
    case 'chaptered-prose':
      scope = await validateChapteredProse(resource, assetPaths)
      break
    case 'odyssey-annotations':
      scope = await validateOdysseyAnnotations(resource, assetPaths.get('annotations'))
      break
    case 'bible-evidence':
      scope = await validateBibleEvidence(resource, assetPaths)
      break
    case 'historical-map':
      scope = await validateHistoricalMap(resource, assetPaths)
      break
    case 'world-history-atlas':
      scope = await validateWorldHistoryAtlas(resource, assetPaths)
      break
    case 'world-atlas-index':
      scope = await validateWorldAtlasIndex(resource, assetPaths)
      break
    case 'wikidata-landmark-pack':
      scope = await validateWikidataLandmarkPack(resource, assetPaths)
      break
    case 'world-settlements':
      scope = await validateWorldSettlements(resource, assetPaths)
      break
    case 'environment-layers':
      scope = await validateEnvironmentLayers(resource, assetPaths)
      break
    case 'world-map-art':
      scope = await validateWorldMapArt(resource, assetPaths)
      break
    case 'world-settlement-art':
      scope = await validateWorldSettlementArt(resource, assetPaths)
      break
    case 'wikidata-realms':
      scope = await validateWikidataRealms(resource, assetPaths)
      break
    case 'lineage':
      scope = await validateLineagePack(resource, assetPaths)
      break
    case 'ohm-boundaries':
      scope = await validateOhmBoundaries(resource, assetPaths)
      break
    case 'pmtiles-terrain':
      scope = await validatePmtilesTerrain(resource, assetPaths)
      break
    case 'pmtiles-ohm':
      scope = await validatePmtilesOhm(resource, assetPaths)
      break
    case 'study-corpus':
      scope = await validateStudyCorpus(resource, assetPaths)
      break
    case 'study-showcase':
      throw new ResourceValidationError('incompatible', 'Showcase packs are not available in this release.')
    case 'generic-pack':
      scope = { files: integrity.length }
      break
    default:
      throw new ResourceValidationError('incompatible', `Unknown validator ${resource.validator.kind}.`)
  }

  return { integrity, scope }
}

export function validateLiveVectorService(resource, metadata, tileChecks) {
  const validator = resource.validator
  if (validator.kind !== 'live-vector-service') {
    throw new ResourceValidationError('incompatible', 'The resource is not configured as a live vector service.')
  }
  if (!metadata || typeof metadata !== 'object') {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned invalid TileJSON metadata.')
  }
  if (!Array.isArray(metadata.tiles) || metadata.tiles.length === 0 || metadata.tiles.length > 8) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned an invalid number of tile templates.')
  }
  if (typeof metadata.attribution !== 'string' || metadata.attribution.length > 4_096) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned invalid attribution metadata.')
  }

  const tileTemplate = validateLiveTileTemplate(resource, metadata)
  const tileUrl = new URL(tileTemplate.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'))

  if (typeof metadata.attribution !== 'string' || !metadata.attribution.includes(validator.attributionText)) {
    throw new ResourceValidationError('incomplete', 'OpenHistoricalMap TileJSON is missing required attribution.')
  }
  if (metadata.minzoom !== validator.minimumZoom || metadata.maxzoom !== validator.maximumZoom) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap zoom coverage does not match the reviewed service contract.', {
      expected: [validator.minimumZoom, validator.maximumZoom],
      observed: [metadata.minzoom, metadata.maxzoom],
    })
  }

  const layers = Array.isArray(metadata.vector_layers) ? metadata.vector_layers : []
  if (layers.length === 0 || layers.length > 256) throw new ResourceValidationError('incomplete', 'OpenHistoricalMap TileJSON has an invalid vector-layer schema.')
  for (const layer of layers) {
    const fields = layer && typeof layer === 'object' && layer.fields && typeof layer.fields === 'object' && !Array.isArray(layer.fields)
      ? Object.entries(layer.fields)
      : []
    if (!layer || typeof layer !== 'object' || typeof layer.id !== 'string' || layer.id.length > 256 || fields.length === 0 || fields.length > 1_024 || fields.some(([name, type]) => name.length > 128 || typeof type !== 'string' || type.length > 64)) {
      throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned an invalid vector-layer definition.')
    }
    for (const field of validator.requiredFields) {
      if (!layer.fields || !(field in layer.fields)) {
        throw new ResourceValidationError('incomplete', `OpenHistoricalMap layer ${layer.id ?? 'unknown'} is missing ${field}.`)
      }
    }
  }

  if (!Array.isArray(tileChecks) || tileChecks.length !== validator.tileChecks.length) {
    throw new ResourceValidationError('incomplete', 'OpenHistoricalMap did not complete every required scale check.')
  }
  for (const check of tileChecks) {
    const checkedUrl = new URL(check.url)
    if (checkedUrl.protocol !== 'https:' || checkedUrl.host !== tileUrl.host) {
      throw new ResourceValidationError('incompatible', 'OpenHistoricalMap tile verification escaped the reviewed host.', { url: check.url })
    }
    if (!check.ok || check.contentLength <= 0 || !check.contentType.includes('protobuf')) {
      throw new ResourceValidationError('source-unreachable', `OpenHistoricalMap ${check.scale} tile check failed.`, check)
    }
  }

  return {
    tileJsonUrl: validator.tileJsonUrl,
    tileTemplate,
    attribution: metadata.attribution,
    bounds: metadata.bounds,
    zoomRange: [metadata.minzoom, metadata.maxzoom],
    vectorLayers: layers.length,
    temporalFields: validator.requiredFields,
    tileChecks,
  }
}

export function validateLiveTileTemplate(resource, metadata) {
  const validator = resource.validator
  if (validator.kind !== 'live-vector-service') {
    throw new ResourceValidationError('incompatible', 'The resource is not configured as a live vector service.')
  }
  if (!metadata || typeof metadata !== 'object') {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned invalid TileJSON metadata.')
  }
  if (!Array.isArray(metadata.tiles) || metadata.tiles.length === 0 || metadata.tiles.length > 8) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned an invalid number of tile templates.')
  }
  if (metadata.tiles.some((candidate) => typeof candidate !== 'string' || candidate.length > 2_048)) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned an invalid vector-tile template.')
  }

  const tileTemplate = metadata.tiles?.find((candidate) => typeof candidate === 'string')
  if (!tileTemplate) throw new ResourceValidationError('incomplete', 'OpenHistoricalMap TileJSON has no vector-tile template.')
  let tileUrl
  try {
    tileUrl = new URL(tileTemplate.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0'))
  } catch {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap returned an invalid vector-tile template.')
  }
  if (tileUrl.protocol !== 'https:' || tileUrl.host !== validator.tileHost) {
    throw new ResourceValidationError('incompatible', 'OpenHistoricalMap TileJSON points to an unexpected tile host.')
  }
  for (const placeholder of ['{z}', '{x}', '{y}']) {
    if (!tileTemplate.includes(placeholder)) {
      throw new ResourceValidationError('incomplete', `OpenHistoricalMap tile template is missing ${placeholder}.`)
    }
  }
  return tileTemplate
}

export async function validateUsfm(resource, archivePath) {
  const { archiveBytes, entries } = await readZipArchive(archivePath)
  const { books, chapters, verses, addresses } = parseUsfmArchive(archiveBytes, entries)

  assertEqualList(books, resource.validator.expectedBooks, 'incomplete', 'The declared canon is incomplete or out of order.')
  assertEqual(chapters, resource.validator.expectedChapters, 'incomplete', 'The chapter count does not match the declared canon.')
  assertEqual(verses, resource.validator.expectedVerses, 'incomplete', 'The verse-marker count does not match the source snapshot.')
  // Every verse marker must be a distinct book.chapter.verse address so duplicate markers
  // cannot compensate for missing interior addresses while keeping the total count intact.
  assertEqual(addresses.size, verses, 'incomplete', 'The corpus repeats verse addresses, so the declared address coverage is incomplete.')

  for (const address of [
    resource.validator.firstAddress,
    resource.validator.interiorAddress,
    resource.validator.finalAddress,
  ]) {
    if (!addresses.has(address)) {
      throw new ResourceValidationError('incomplete', `Required address ${address} is missing.`)
    }
  }

  return { books: books.length, chapters, verses, boundaries: [resource.validator.firstAddress, resource.validator.interiorAddress, resource.validator.finalAddress] }
}

// Canonical USFM book identifiers (USFM 3.0 book list): the 66 protestant-canon books plus
// the deuterocanonical and Septuagint books publishers such as eBible.org distribute. Front
// matter (FRT/INT/GLO) is excluded by the scan itself, mirroring parseUsfmArchive; any other
// identifier is not a scripture book and fails structural validation honestly.
const CANONICAL_USFM_BOOK_IDS = new Set([
  'GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI',
  '2KI', '1CH', '2CH', 'EZR', 'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG',
  'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS', 'JOL', 'AMO', 'OBA', 'JON', 'MIC',
  'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL', 'MAT', 'MRK', 'LUK', 'JHN', 'ACT',
  'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL', '1TH', '2TH', '1TI', '2TI',
  'TIT', 'PHM', 'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV',
  'TOB', 'JDT', 'ESG', 'WIS', 'SIR', 'BAR', 'LJE', 'S3Y', 'SUS', 'BEL',
  '1MA', '2MA', '3MA', '4MA', '1ES', '2ES', 'MAN', 'PS2', 'ODA', 'PSS',
  'EZA', '5EZ', '6EZ', 'DAG', 'PS3', '2BA', 'LBA', 'JUB', 'ENO',
])

// Mirrors the front-matter exclusions parseUsfmArchive and the Bible reading adapter have
// always applied (documented in server/corpus/usfm.mjs).
const STRUCTURAL_EXCLUDED_BOOK_IDS = new Set(['FRT', 'INT', 'GLO'])

/**
 * Scans a USFM zip archive into its structural facts: canonical book codes in the
 * publisher's numbered file-name order, chapter/verse totals over those books, the
 * distinct verse-address count, the
 * non-empty reading-text verse count, and any non-canonical book identifiers found.
 * Chapter and verse boundaries are parseUsfmBook's \c/\v markers, which agree with
 * scanUsfm/parseUsfmArchive by construction (see server/corpus/usfm.mjs).
 *
 * Both the release pin tooling (recording expected counts) and validateUsfmStructural
 * (checking an acquired archive against those recorded counts) run exactly this scan, so
 * the recorded structure and the validated structure can never drift apart.
 */
export function scanUsfmStructure(archiveBytes, entries) {
  const books = []
  const nonCanonicalBooks = []
  let chapters = 0
  let verses = 0
  let nonEmptyVerses = 0
  const addresses = new Set()

  // eBible.org numbers every book file (02-GEN…, 90-1PE…); a few archives store entries
  // physically out of that order, so the scan follows the publisher's numbered name order
  // rather than raw archive order. Existing archives are already name-ordered, so this is
  // a no-op for them.
  const bookEntries = entries
    .filter((candidate) => candidate.name.endsWith('.usfm'))
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  for (const entry of bookEntries) {
    const parsed = parseUsfmBook(readZipEntry(archiveBytes, entry).toString('utf8'))
    if (!parsed.book || STRUCTURAL_EXCLUDED_BOOK_IDS.has(parsed.book)) continue
    if (!CANONICAL_USFM_BOOK_IDS.has(parsed.book)) {
      nonCanonicalBooks.push(parsed.book)
      continue
    }
    books.push(parsed.book)
    for (const chapter of parsed.chapters) {
      chapters += 1
      for (const verse of chapter.verses) {
        verses += 1
        addresses.add(`${parsed.book}.${chapter.chapter}.${verse.verse}`)
        if (verse.text.length > 0) nonEmptyVerses += 1
      }
    }
  }

  return { books, chapters, verses, nonEmptyVerses, distinctAddresses: addresses.size, nonCanonicalBooks }
}

/**
 * Structural soundness checks shared by every consumer of scanUsfmStructure: the archive
 * must contain at least one canonical book, no unrecognized book codes, no repeated books,
 * and readable verse text. Returns the structure so callers can record or compare counts.
 */
export async function auditUsfmStructure(archivePath) {
  const { archiveBytes, entries } = await readZipArchive(archivePath)
  const structure = scanUsfmStructure(archiveBytes, entries)
  if (structure.nonCanonicalBooks.length > 0) {
    throw new ResourceValidationError('incompatible', 'The archive contains unrecognized book codes.', { nonCanonicalBooks: structure.nonCanonicalBooks })
  }
  if (structure.books.length === 0) {
    throw new ResourceValidationError('incomplete', 'The archive contains no canonical scripture books.')
  }
  if (new Set(structure.books).size !== structure.books.length) {
    throw new ResourceValidationError('incomplete', 'The archive repeats a canonical book.', { books: structure.books })
  }
  if (structure.verses === 0 || structure.nonEmptyVerses === 0) {
    throw new ResourceValidationError('incomplete', 'The archive contains no readable verse text.')
  }
  return structure
}

/**
 * Structural USFM validation: the archive must parse, contain exactly the canonical book
 * codes recorded when the release was pinned (in order), and reproduce the pinned chapter,
 * verse, distinct-address, and non-empty-verse counts. Unlike validateUsfm it needs no
 * hand-built boundary-address fixtures — the pinned structure is recorded from the same
 * scan of the same reviewed bytes.
 */
export async function validateUsfmStructural(resource, archivePath) {
  const validator = resource.validator
  const structure = await auditUsfmStructure(archivePath)

  assertEqualList(structure.books, validator.expectedBooks, 'incomplete', 'The edition does not contain the pinned canonical book set in order.')
  assertEqual(structure.chapters, validator.expectedChapters, 'incomplete', 'The chapter count does not match the pinned structure.')
  assertEqual(structure.verses, validator.expectedVerses, 'incomplete', 'The verse count does not match the pinned structure.')
  assertEqual(structure.distinctAddresses, validator.expectedDistinctAddresses ?? validator.expectedVerses, 'incomplete', 'The distinct verse-address count does not match the pinned structure.')
  assertEqual(structure.nonEmptyVerses, validator.expectedNonEmptyVerses, 'incomplete', 'The readable verse-text count does not match the pinned structure.')

  return {
    books: structure.books.length,
    chapters: structure.chapters,
    verses: structure.verses,
    nonEmptyVerses: structure.nonEmptyVerses,
    distinctAddresses: structure.distinctAddresses,
  }
}

/**
 * Structural validation for JSON-packaged Bible corpora (server/corpus/bible-json.mjs):
 * parses through the same scanner reading uses, rejects unrecognized or duplicate book
 * codes, and verifies exact pinned book order, chapter, verse, distinct-address, and
 * non-empty-verse counts.
 */
export async function validateBibleJson(resource, filePath) {
  const validator = resource.validator
  let structure
  try {
    structure = scanBibleJsonStructure(await readFile(filePath))
  } catch (error) {
    throw new ResourceValidationError('incompatible', 'The Bible JSON file did not parse.', { cause: String(error) })
  }
  if (structure.unknownBooks.length > 0) {
    throw new ResourceValidationError('incompatible', 'The Bible JSON file contains unrecognized book names.', { unknownBooks: structure.unknownBooks })
  }
  if (structure.books.length === 0) {
    throw new ResourceValidationError('incomplete', 'The Bible JSON file contains no canonical scripture books.')
  }
  if (new Set(structure.books).size !== structure.books.length) {
    throw new ResourceValidationError('incomplete', 'The Bible JSON file repeats a canonical book.', { books: structure.books })
  }
  if (structure.verses === 0 || structure.nonEmptyVerses === 0) {
    throw new ResourceValidationError('incomplete', 'The Bible JSON file contains no readable verse text.')
  }

  assertEqualList(structure.books, validator.expectedBooks, 'incomplete', 'The edition does not contain the pinned canonical book set in order.')
  assertEqual(structure.chapters, validator.expectedChapters, 'incomplete', 'The chapter count does not match the pinned structure.')
  assertEqual(structure.verses, validator.expectedVerses, 'incomplete', 'The verse count does not match the pinned structure.')
  assertEqual(structure.distinctAddresses, validator.expectedDistinctAddresses ?? validator.expectedVerses, 'incomplete', 'The distinct verse-address count does not match the pinned structure.')
  assertEqual(structure.nonEmptyVerses, validator.expectedNonEmptyVerses, 'incomplete', 'The readable verse-text count does not match the pinned structure.')

  return {
    books: structure.books.length,
    chapters: structure.chapters,
    verses: structure.verses,
    nonEmptyVerses: structure.nonEmptyVerses,
    distinctAddresses: structure.distinctAddresses,
  }
}

async function validatePerseus(resource, assetPaths) {
  const cts = await readFile(assetPaths.get('cts'), 'utf8')
  if (!cts.includes(resource.validator.workUrn)) {
    throw new ResourceValidationError('incompatible', 'The Perseus work URN does not match the catalog.')
  }

  const editions = []
  for (const asset of resource.assets.filter((candidate) => candidate.id !== 'cts')) {
    const source = await readFile(assetPaths.get(asset.id), 'utf8')
    const edition = parsePerseusEdition(source)
    const bookCount = perseusBookCount(edition)
    const addressCount = edition.kind === 'edition' ? perseusLineCount(edition) : perseusLineMilestoneCount(edition)
    if (bookCount !== resource.validator.expectedBooks) {
      throw new ResourceValidationError('incomplete', `${asset.name} does not contain all 24 books.`, { bookCount })
    }
    if (addressCount !== asset.addressMarkers) {
      throw new ResourceValidationError('incomplete', `${asset.name} has an unexpected source-address count.`, { expected: asset.addressMarkers, observed: addressCount })
    }
    editions.push({ assetId: asset.id, books: bookCount, addresses: addressCount })
  }

  for (const editionUrn of resource.validator.editions) {
    if (!cts.includes(editionUrn)) throw new ResourceValidationError('incomplete', `Missing CTS edition ${editionUrn}.`)
  }
  return { workUrn: resource.validator.workUrn, editions }
}

// Structural validation for the Norse Edda editions: each asset must parse through the
// SAME parser the reading adapters use (server/corpus/edda.mjs) and reproduce the
// reviewed book, unit, and apparatus-entity counts recorded in the catalog validator,
// so the recorded structure and the read structure can never drift apart.
async function validateEdda(resource, assetPaths) {
  const parsers = { poetic: parsePoeticEdda, prose: parseProseEdda }
  const editions = []
  for (const expected of resource.validator.editions) {
    const filePath = assetPaths.get(expected.assetId)
    const parser = parsers[expected.assetId]
    if (!filePath || !parser) throw new ResourceValidationError('incomplete', `Missing Edda edition asset ${expected.assetId}.`)
    let structure
    try {
      structure = eddaStructure(parser(await readFile(filePath, 'utf8')))
    } catch (error) {
      throw new ResourceValidationError('incompatible', `The ${expected.assetId} Edda edition did not parse.`, { cause: String(error) })
    }
    assertEqual(structure.books.length, expected.books, 'incomplete', `The ${expected.assetId} Edda edition does not contain every reviewed book.`)
    assertEqual(structure.books[0], expected.firstBook, 'incomplete', `The ${expected.assetId} Edda edition does not open with the reviewed first book.`)
    assertEqual(structure.books[structure.books.length - 1], expected.lastBook, 'incomplete', `The ${expected.assetId} Edda edition does not close with the reviewed final book.`)
    assertEqual(structure.units, expected.units, 'incomplete', `The ${expected.assetId} Edda edition unit count does not match the reviewed structure.`)
    assertEqual(structure.notes, expected.notes, 'incomplete', `The ${expected.assetId} Edda edition note count does not match the reviewed edition.`)
    assertEqual(structure.entities, expected.entities, 'incomplete', `The ${expected.assetId} Edda apparatus entry count does not match the reviewed structure.`)
    assertEqual(structure.attestedEntities, expected.attestedEntities, 'incomplete', `The ${expected.assetId} Edda attested-name count does not match the reviewed structure.`)
    editions.push({ assetId: expected.assetId, books: structure.books.length, units: structure.units, entities: structure.entities })
  }
  return { editions }
}

// Structural validation for pinned Norwegian Poetic Edda MediaWiki editions (Gjessing 1899
// Bokmål and Mortensson-Egnund 1928 Nynorsk): parses every poem asset through the same
// parsePoeticEddaWiki parser reading uses, enforces exact book list, excluded-poem rights
// exclusions (e.g. 1944 Atlemål), unit/note counts, monotonic unit tokens, and samples.
async function validateEddaWiki(resource, assetPaths) {
  const validator = resource.validator
  const edition = findEddaNorseEdition(validator.editionId)
  if (!edition) throw new ResourceValidationError('incompatible', `Unknown Norwegian Edda edition ${validator.editionId}.`)

  const assets = new Map()
  for (const assetId of edition.assetIds) {
    const filePath = assetPaths.get(assetId)
    if (!filePath) throw new ResourceValidationError('incomplete', `Missing Edda poem asset ${assetId}.`)
    assets.set(assetId, await readFile(filePath))
  }

  let parsed
  try {
    parsed = parsePoeticEddaWiki(assets, {
      editionId: edition.id,
      language: edition.language,
      bookSpecs: edition.bookSpecs,
    })
  } catch (error) {
    throw new ResourceValidationError('incompatible', `The ${edition.id} Edda edition did not parse.`, { cause: String(error) })
  }

  const structure = eddaStructure(parsed)
  assertEqual(structure.books.length, validator.books, 'incomplete', `The ${edition.id} Edda edition does not contain every reviewed poem.`)
  assertEqual(structure.books[0], validator.firstBook, 'incomplete', `The ${edition.id} Edda edition does not open with the reviewed first poem.`)
  assertEqual(structure.books.at(-1), validator.lastBook, 'incomplete', `The ${edition.id} Edda edition does not close with the reviewed final poem.`)
  if (Array.isArray(validator.bookSlugs)) {
    assertEqualList(structure.books, validator.bookSlugs, 'incomplete', `The ${edition.id} Edda edition poem slugs do not match the reviewed canon.`)
  }
  for (const excluded of validator.excludedBooks ?? []) {
    if (structure.books.includes(excluded)) {
      throw new ResourceValidationError('incompatible', `The ${edition.id} Edda edition must exclude ${excluded}.`)
    }
  }
  assertEqual(structure.units, validator.units, 'incomplete', `The ${edition.id} Edda edition unit count does not match the reviewed structure.`)
  assertEqual(structure.notes, validator.notes, 'incomplete', `The ${edition.id} Edda edition note count does not match the reviewed edition.`)
  if (Number.isInteger(validator.minAttestedEntities) && structure.attestedEntities < validator.minAttestedEntities) {
    throw new ResourceValidationError('incomplete', `The ${edition.id} Edda edition attested fewer entities than expected.`, {
      expectedAtLeast: validator.minAttestedEntities,
      observed: structure.attestedEntities,
    })
  }
  for (const book of parsed.books) {
    const seen = new Set()
    for (const unit of book.units) {
      if (!unit.text.trim()) throw new ResourceValidationError('incomplete', `${book.slug} has an empty reading unit.`)
      if (seen.has(unit.unit)) throw new ResourceValidationError('incomplete', `${book.slug} repeats reading unit ${unit.unit}.`)
      seen.add(unit.unit)
    }
  }
  for (const [bookSlug, unitToken, opening] of validator.samples ?? []) {
    const unit = parsed.books.find((book) => book.slug === bookSlug)?.units.find((candidate) => candidate.unit === unitToken)
    if (!unit || !unit.text.startsWith(opening)) {
      throw new ResourceValidationError('incomplete', `${bookSlug}.${unitToken} is not the reviewed text.`)
    }
  }
  return {
    editionId: edition.id,
    language: edition.language,
    books: structure.books.length,
    units: structure.units,
    notes: structure.notes,
    attestedEntities: structure.attestedEntities,
  }
}

async function validateChapteredProse(resource, assetPaths) {
  const validator = resource.validator
  const edition = historicalLiteratureEdition(validator.workId, validator.editionId)
  if (!edition) throw new ResourceValidationError('incompatible', `${validator.editionId} is not an edition of ${validator.workId}.`)
  const assets = new Map()
  for (const assetId of edition.assetIds) {
    const filePath = assetPaths.get(assetId)
    if (filePath) assets.set(assetId, await readFile(filePath))
  }
  const namesPath = assetPaths.get(NAME_PACK_ASSET_ID)
  return validateChapteredEdition(edition, assets, validator, namesPath ? await readFile(namesPath) : null)
}

// A names pack is proven against the very text it marks before the resource activates: it is whole, it names
// the Work and edition, its counts are the ones the catalog pins and shows in the Library, and every name form
// it lists is printed in the parsed text, so it can never mark a passage of another book or edition.
function validateNamePackAsset(bytes, parsed, edition, validator) {
  const pinned = validator.names
  if (!pinned) throw new ResourceValidationError('incompatible', 'The resource carries a names pack the catalog does not pin.')
  if (!bytes) throw new ResourceValidationError('incomplete', `Missing chaptered-prose asset ${NAME_PACK_ASSET_ID}.`)
  assertEqual(bytes.length, pinned.bytes, 'incomplete', 'The names pack is not the size the catalog pins.')
  assertEqual(createHash('sha256').update(bytes).digest('hex'), pinned.sha256, 'corrupt', 'The names pack does not match the checksum the catalog pins.')
  let pack
  try {
    pack = readNamePack(bytes)
  } catch (error) {
    throw new ResourceValidationError('incompatible', 'The names pack is not whole.', { cause: error.message })
  }
  assertEqual(pack.workId, validator.workId, 'incompatible', 'The names pack belongs to another Work.')
  assertEqual(pack.editionId, edition.id, 'incompatible', 'The names pack was built from another edition.')
  for (const list of Object.keys(NAME_PACK_LISTS)) {
    assertEqual(pack[list].length, pinned[list], 'incompatible', `The names pack ${list} count does not match the catalog.`)
  }
  const unprinted = unprintedForms(pack, parsed.books)
  if (unprinted.length > 0) {
    throw new ResourceValidationError('incompatible', 'The names pack lists name forms this edition does not print.', { forms: unprinted.slice(0, 10), count: unprinted.length })
  }
  return Object.fromEntries(Object.keys(NAME_PACK_LISTS).map((list) => [list, pack[list].length]))
}

// A text Memex made from a scan carries its measured character error rate in its header. The text is
// released only with a measurement the catalog pins: the header states it, it is within the bar of
// 1 error in 2000 characters, and it was measured on a sample large enough to mean something.
function validateProducedTextRecord(bytes, validator) {
  if (typeof validator.characterErrorRate !== 'string') throw new ResourceValidationError('incompatible', 'The catalog does not pin the measured character error rate of this produced text.')
  const stated = parseProducedText(Buffer.from(bytes).toString('utf8')).header['Character error rate']
  assertEqual(stated, validator.characterErrorRate, 'incompatible', 'The produced text does not state the measured character error rate the catalog pins.')
  const measured = measuredErrorRate(stated)
  if (!measured || measured.errors * PRODUCED_TEXT_BAR > measured.characters) {
    throw new ResourceValidationError('incompatible', `The produced text's measured error rate is above 1 in ${PRODUCED_TEXT_BAR} characters.`)
  }
  if (measured.characters < PRODUCED_TEXT_SMALLEST_SAMPLE) {
    throw new ResourceValidationError('incompatible', `The produced text's error rate was measured on fewer than ${PRODUCED_TEXT_SMALLEST_SAMPLE} characters.`)
  }
}

// Proves a Work edition against its reviewed topology, through the same parser reading uses. A
// missing division, a duplicated one, a short text or a wrong contributor fails here, before
// activation, so an incomplete edition can never read as a shorter book.
export function validateChapteredEdition(edition, assets, validator, namesBytes = null) {
  for (const assetId of edition.assetIds) {
    if (!assets.has(assetId)) throw new ResourceValidationError('incomplete', `Missing chaptered-prose asset ${assetId}.`)
  }

  let parsed
  try {
    parsed = parseChapteredEdition(edition, assets)
  } catch (error) {
    throw new ResourceValidationError('incompatible', 'The chaptered-prose edition did not parse.', { cause: String(error) })
  }

  const structure = chapteredProseStructure(parsed)
  assertEqual(structure.books.length, validator.books, 'incomplete', 'The chaptered-prose book count does not match the reviewed structure.')
  assertEqual(structure.books[0], validator.firstBook, 'incomplete', 'The chaptered-prose edition does not open with the reviewed first book.')
  assertEqual(structure.books.at(-1), validator.lastBook, 'incomplete', 'The chaptered-prose edition does not close with the reviewed final book.')
  assertEqual(structure.units, validator.units, 'incomplete', 'The chaptered-prose unit count does not match the reviewed structure.')
  assertEqual(structure.words, validator.words, 'incomplete', 'The chaptered-prose word count does not match the reviewed structure.')
  assertEqual(structure.footnotes, validator.footnotes, 'incomplete', 'The chaptered-prose footnote count does not match the reviewed structure.')
  assertEqual(JSON.stringify(structure.books), JSON.stringify(edition.spinePaths), 'incomplete', 'The chaptered-prose divisions are not the reviewed divisions in the reviewed order.')
  if (validator.divisionsSha256 !== undefined) {
    assertEqual(chapteredDivisionDigest(parsed), validator.divisionsSha256, 'incomplete', 'The chaptered-prose division titles are not the reviewed titles.')
  }
  for (const book of parsed.books) {
    book.units.forEach((unit, index) => {
      assertEqual(Number(unit.unit), index + 1, 'incomplete', `${book.slug} does not number its paragraphs in order.`)
      if (!unit.text.trim()) throw new ResourceValidationError('incomplete', `${book.slug} has an empty paragraph.`)
    })
  }
  for (const [bookSlug, unitNumber, opening] of validator.samples ?? []) {
    const text = parsed.books.find((book) => book.slug === bookSlug)?.units[unitNumber - 1]?.text ?? ''
    if (!text.startsWith(opening)) {
      throw new ResourceValidationError('incomplete', `${bookSlug} paragraph ${unitNumber} is not the reviewed text.`)
    }
  }
  for (const field of ['title', 'author', 'translator']) {
    if (validator[field] !== undefined) {
      assertEqual(parsed.edition[field], validator[field], 'incompatible', `The edition ${field} does not match the reviewed package.`)
    }
  }
  if (edition.format === 'produced-text') validateProducedTextRecord(assets.get(edition.textAssetId), validator)
  const names = validator.names || namesBytes ? validateNamePackAsset(namesBytes, parsed, edition, validator) : null
  return {
    books: structure.books.length,
    units: structure.units,
    words: structure.words,
    footnotes: structure.footnotes,
    ...(names ? { names } : {}),
  }
}

async function validateOdysseyAnnotations(resource, archivePath) {
  const { entries } = await readZipArchive(archivePath)
  const pattern = /odyssey\/urn-cts-greekLit-tlg0012\.tlg002\.perseus-grc2-(\d+)\.zip$/
  const books = entries.map((entry) => entry.name.match(pattern)?.[1]).filter(Boolean).map(Number).sort((left, right) => left - right)
  const expected = Array.from({ length: resource.validator.expectedBooks }, (_, index) => index + 1)
  assertEqualList(books, expected, 'incomplete', 'The Odyssey annotation archive does not contain all 24 book archives.')
  return { workUrn: resource.validator.workUrn, books }
}

export async function validateBibleEvidence(resource, assetPaths) {
  const stepEntries = await listTarGzipEntries(assetPaths.get('step-bible'))
  const openBibleEntries = await listTarGzipEntries(assetPaths.get('open-bible'))
  const stepFiles = normalizedFiles(stepEntries)
  const openBibleFiles = normalizedFiles(openBibleEntries)
  assertUniqueFiles(stepFiles, 'STEPBible')
  assertUniqueFiles(openBibleFiles, 'OpenBible')
  assertEqual(stepFiles.length, resource.validator.stepFiles, 'incomplete', 'The STEPBible archive file count is incomplete.')
  assertEqual(openBibleFiles.length, resource.validator.openBibleFiles, 'incomplete', 'The OpenBible archive file count is incomplete.')

  for (const requiredPath of resource.validator.openBibleJsonLines) {
    if (!openBibleFiles.includes(requiredPath)) throw new ResourceValidationError('incomplete', `OpenBible is missing ${requiredPath}.`)
  }
  if (!stepFiles.some((name) => name.startsWith('Versification/TVTMS'))) throw new ResourceValidationError('incomplete', 'STEPBible versification evidence is missing.')
  if (!stepFiles.some((name) => name.startsWith('Proper Nouns/TIPNR'))) throw new ResourceValidationError('incomplete', 'STEPBible proper-name evidence is missing.')
  return { stepFiles: stepFiles.length, openBibleFiles: openBibleFiles.length }
}

export async function validateHistoricalMap(resource, assetPaths) {
  const pleiadesEntries = await listTarGzipEntries(assetPaths.get('pleiades'))
  const pleiadesFiles = normalizedFiles(pleiadesEntries)
  assertUniqueFiles(pleiadesFiles, 'Pleiades')
  const pleiadesPlaceFiles = pleiadesFiles.filter((name) => /^data\/json\/.+\.json$/.test(name))
  const pleiadesPlaces = new Set(pleiadesPlaceFiles).size
  assertEqual(pleiadesPlaces, resource.validator.pleiadesPlaces, 'incomplete', 'The Pleiades place-resource count is incomplete.')

  for (const layer of resource.validator.naturalEarthLayers) {
    const { entries } = await readZipArchive(assetPaths.get(layer))
    const layerFiles = entries.map((entry) => entry.name.replaceAll('\\', '/'))
    assertUniqueFiles(layerFiles, `Natural Earth ${layer}`)
    const baseName = {
      land: 'ne_50m_land',
      coastline: 'ne_50m_coastline',
      ocean: 'ne_50m_ocean',
      lakes: 'ne_50m_lakes',
      rivers: 'ne_50m_rivers_lake_centerlines',
      relief: 'ne_50m_geography_regions_elevation_points',
    }[layer]
    for (const extension of ['shp', 'shx', 'dbf', 'prj']) {
      if (!layerFiles.some((name) => name.endsWith(`${baseName}.${extension}`))) {
        throw new ResourceValidationError('incomplete', `Natural Earth ${layer} is missing its reviewed .${extension} file.`)
      }
    }
  }

  const naturalEarth10mBaseNames = {
    'land-10m': 'ne_10m_land',
    'minor-islands-10m': 'ne_10m_minor_islands',
    'coastline-10m': 'ne_10m_coastline',
    'lakes-10m': 'ne_10m_lakes',
    marine: 'ne_10m_geography_marine_polys',
  }
  const validated10mLayers = []
  for (const layer of resource.validator.naturalEarth10mLayers ?? []) {
    const zipPath = assetPaths.get(layer)
    if (!zipPath) continue
    const { entries } = await readZipArchive(zipPath)
    const layerFiles = entries.map((entry) => entry.name.replaceAll('\\', '/'))
    assertUniqueFiles(layerFiles, `Natural Earth ${layer}`)
    const baseName = naturalEarth10mBaseNames[layer]
    if (!baseName) {
      throw new ResourceValidationError('incompatible', `Unknown Natural Earth 10m layer ${layer}.`)
    }
    for (const extension of ['shp', 'shx', 'dbf', 'prj']) {
      if (!layerFiles.some((name) => name.endsWith(`${baseName}.${extension}`))) {
        throw new ResourceValidationError('incomplete', `Natural Earth ${layer} is missing its reviewed .${extension} file.`)
      }
    }
    validated10mLayers.push(layer)
  }

  return {
    pleiadesPlaces,
    naturalEarthLayers: resource.validator.naturalEarthLayers,
    ...(validated10mLayers.length > 0 ? { naturalEarth10mLayers: validated10mLayers } : {}),
  }
}

export async function validateWorldHistoryAtlas(resource, assetPaths) {
  const validator = resource.validator

  // Cliopatria archive must contain the reviewed inner GeoJSON member.
  const { entries: cliopatriaEntries } = await readZipArchive(assetPaths.get('cliopatria'))
  const innerFile = cliopatriaEntries.find((entry) => entry.name === validator.cliopatriaInnerFile || entry.name.endsWith(`/${validator.cliopatriaInnerFile}`))
  if (!innerFile) throw new ResourceValidationError('incomplete', `The Cliopatria archive is missing ${validator.cliopatriaInnerFile}.`)
  if (innerFile.uncompressedBytes <= 0) throw new ResourceValidationError('incomplete', 'The Cliopatria polities member is empty.')

  // ArchaeoGLOBE regions archive must contain exactly one shapefile and one
  // attribute table; the assessment tables must contain the reviewed row counts.
  const { entries: regionEntries } = await readZipArchive(assetPaths.get('archaeoglobe-regions'))
  for (const extension of ['.shp', '.dbf']) {
    const matches = regionEntries.filter((entry) => entry.name.toLowerCase().endsWith(extension))
    if (matches.length !== 1) throw new ResourceValidationError('incomplete', `The ArchaeoGLOBE region archive must contain exactly one ${extension} member.`)
  }
  const consensusRows = countTabRows(await readFile(assetPaths.get('archaeoglobe-consensus'), 'utf8'))
  assertEqual(consensusRows, validator.expectedConsensusRows, 'incomplete', 'The ArchaeoGLOBE consensus table row count is incomplete.')
  const publicRows = countTabRows(await readFile(assetPaths.get('archaeoglobe-public'), 'utf8'))
  assertEqual(publicRows, validator.expectedPublicResponses, 'incomplete', 'The ArchaeoGLOBE public response table row count is incomplete.')

  // Natural Earth present-day countries (1:110m reference + optional 1:10m high-precision shapefile).
  const countries = JSON.parse(await readFile(assetPaths.get('natural-earth-countries'), 'utf8'))
  if (countries?.type !== 'FeatureCollection' || !Array.isArray(countries.features)) {
    throw new ResourceValidationError('incompatible', 'The Natural Earth countries file is not a GeoJSON FeatureCollection.')
  }
  assertEqual(countries.features.length, validator.expectedCountries, 'incomplete', 'The Natural Earth country count is incomplete.')

  let countries10mCount = null
  const countries10mPath = assetPaths.get('countries-10m')
  if (countries10mPath) {
    const { archiveBytes, entries: countryEntries } = await readZipArchive(countries10mPath)
    const countryFiles = countryEntries.map((entry) => entry.name.replaceAll('\\', '/'))
    assertUniqueFiles(countryFiles, 'Natural Earth 10m countries')
    for (const extension of ['shp', 'shx', 'dbf', 'prj']) {
      if (!countryFiles.some((name) => name.endsWith(`ne_10m_admin_0_countries.${extension}`))) {
        throw new ResourceValidationError('incomplete', `Natural Earth 10m countries is missing its reviewed .${extension} file.`)
      }
    }
    const dbfEntry = countryEntries.find((entry) => entry.name.toLowerCase().endsWith('ne_10m_admin_0_countries.dbf'))
    const dbf = parseDbfTable(readZipEntry(archiveBytes, dbfEntry))
    countries10mCount = dbf.rows.filter(Boolean).length
    if (Number.isSafeInteger(validator.expectedCountries10m)) {
      assertEqual(countries10mCount, validator.expectedCountries10m, 'incomplete', 'The Natural Earth 10m country count is incomplete.')
    }
  }

  // p3k14c logical row count (CSV rows can span physical lines, so count
  // newlines outside quoted fields).
  const radiocarbonRows = await countCsvRows(assetPaths.get('p3k14c'))
  assertEqual(radiocarbonRows, validator.expectedRadiocarbonRows, 'incomplete', 'The p3k14c radiocarbon row count is incomplete.')

  // Calibration curves: comma-separated calBP rows with positive uncertainty.
  const curvePoints = {}
  for (const curveId of ['intcal20', 'shcal20', 'marine20']) {
    const rows = (await readFile(assetPaths.get(curveId), 'utf8')).split(/\r?\n/).filter((line) => line && !line.startsWith('#'))
    if (rows.length < validator.minimumCurvePoints) {
      throw new ResourceValidationError('incomplete', `The ${curveId} calibration curve is incomplete.`, { rows: rows.length })
    }
    const [calendarBp, radiocarbonAge, sigma] = rows[0].split(',').slice(0, 3).map(Number)
    if (![calendarBp, radiocarbonAge, sigma].every(Number.isFinite) || sigma <= 0) {
      throw new ResourceValidationError('incompatible', `The ${curveId} calibration curve has an invalid format.`)
    }
    curvePoints[curveId] = rows.length
  }

  // The Wikidata snapshot must contain exactly the reviewed landmark set.
  const snapshot = JSON.parse(await readFile(assetPaths.get('wikidata-landmarks'), 'utf8'))
  if (snapshot?.success !== 1 || !snapshot.entities || typeof snapshot.entities !== 'object') {
    throw new ResourceValidationError('incompatible', 'The Wikidata landmark snapshot has an invalid shape.')
  }
  assertEqual(Object.keys(snapshot.entities).length, validator.expectedLandmarkQids, 'incomplete', 'The Wikidata landmark snapshot entity count is incomplete.')

  // OpenHistoricalMap style snapshot and local glyph ranges.
  const style = JSON.parse(await readFile(assetPaths.get('ohm-style'), 'utf8'))
  if (style?.version !== 8 || !Array.isArray(style.layers) || style.layers.length === 0) {
    throw new ResourceValidationError('incompatible', 'The OpenHistoricalMap style snapshot is invalid.')
  }
  for (const glyphAsset of ['glyphs-0-255', 'glyphs-256-511', 'glyphs-7680-7935']) {
    const glyphBytes = await readFile(assetPaths.get(glyphAsset))
    if (glyphBytes.length === 0 || glyphBytes[0] !== 0x0a) {
      throw new ResourceValidationError('incompatible', `The ${glyphAsset} map lettering file is invalid.`)
    }
  }

  return {
    cliopatriaInnerFile: validator.cliopatriaInnerFile,
    currentCountries: countries10mCount ?? countries.features.length,
    ...(countries10mCount !== null ? { countries10m: countries10mCount } : {}),
    consensusRows,
    publicResponses: publicRows,
    radiocarbonRows,
    curvePoints,
    landmarkQids: Object.keys(snapshot.entities).length,
    glyphRanges: 3,
  }
}

// The worldwide landmark places pack: every pinned snapshot chunk must hold
// exactly its reviewed entity set, and every entity must parse as a landmark
// with an Earth coordinate. Dated-place counts are re-derived and compared so
// a drifted snapshot can never silently change what the map promises.
export async function validateWikidataLandmarkPack(resource, assetPaths) {
  const validator = resource.validator
  let landmarks = 0
  let dated = 0
  for (const chunk of WORLD_LANDMARK_CHUNKS) {
    const path = assetPaths.get(chunk.id)
    if (!path) throw new ResourceValidationError('incomplete', `Missing landmark snapshot ${chunk.id}.`)
    let snapshot
    try {
      snapshot = JSON.parse(await readFile(path, 'utf8'))
    } catch {
      throw new ResourceValidationError('corrupt', `The ${chunk.id} landmark snapshot is not valid JSON.`)
    }
    let validated
    try {
      validated = validateLandmarkSnapshot(snapshot, chunk.qids)
    } catch (error) {
      throw new ResourceValidationError('incompatible', `The ${chunk.id} landmark snapshot does not match its reviewed place set.`, {
        reason: error instanceof Error ? error.message : String(error),
      })
    }
    landmarks += validated.landmarks.length
    dated += validated.datedCount
  }
  assertEqual(landmarks, validator.expectedLandmarks, 'incomplete', 'The landmark place count does not match the reviewed selection.')
  assertEqual(dated, validator.expectedDatedLandmarks, 'incomplete', 'The dated landmark place count does not match the reviewed selection.')
  return { landmarks, datedLandmarks: dated, chunks: WORLD_LANDMARK_CHUNKS.length }
}

// The optional settlements pack keeps published population observations,
// present-day reference places, and reviewed identity claims as separate
// inputs. Exact structural checks prevent a changed publisher file or an
// ambiguous crosswalk from entering the local atlas index.
export async function validateWorldSettlements(resource, assetPaths) {
  const validator = resource.validator
  const citySeriesRows = {}
  for (const [assetId, contract] of Object.entries(validator.csvAssets ?? {})) {
    const filePath = assetPaths.get(assetId)
    if (!filePath) throw new ResourceValidationError('incomplete', `The ${assetId} city table is missing.`)
    const bytes = await readFile(filePath)
    const lineFeed = bytes.indexOf(0x0a)
    const headerEnd = lineFeed === -1 ? bytes.length : (lineFeed > 0 && bytes[lineFeed - 1] === 0x0d ? lineFeed - 1 : lineFeed)
    const headerBytes = bytes.subarray(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0, headerEnd)
    const observedHeader = createHash('sha256').update(headerBytes).digest('hex')
    assertEqual(observedHeader, contract.expectedHeaderSha256, 'incompatible', `The ${assetId} city table header changed.`)

    const columns = headerBytes.toString('latin1').split(',')
    assertEqualList(
      columns.slice(0, 6),
      ['City', 'OtherName', 'Country', 'Latitude', 'Longitude', 'Certainty'],
      'incompatible',
      `The ${assetId} city identity columns changed.`,
    )
    if (columns.length < 7 || columns.slice(6).some((column) => !/^(?:BC|AD)_\d+$/.test(column))) {
      throw new ResourceValidationError('incompatible', `The ${assetId} city year columns are invalid.`)
    }
    if (new Set(columns).size !== columns.length) {
      throw new ResourceValidationError('incompatible', `The ${assetId} city table has duplicate columns.`)
    }
    const rows = await countCsvRows(filePath)
    assertEqual(rows, contract.expectedRows, 'incomplete', `The ${assetId} city table row count is incomplete.`)
    citySeriesRows[assetId] = rows
  }

  const methodPath = assetPaths.get('reba-combine-script')
  if (!methodPath) throw new ResourceValidationError('incomplete', 'The Reba combination method is missing.')
  const method = await readFile(methodPath, 'utf8')
  for (const marker of validator.combineScriptMarkers ?? []) {
    if (!method.includes(marker)) {
      throw new ResourceValidationError('incompatible', 'The Reba combination method does not match the reviewed city identity and overlap rules.')
    }
  }

  const naturalEarthPath = assetPaths.get('natural-earth-populated-places')
  if (!naturalEarthPath) throw new ResourceValidationError('incomplete', 'The Natural Earth populated-places archive is missing.')
  let archiveBytes
  let archiveEntries
  try {
    archiveBytes = await readFile(naturalEarthPath)
    archiveEntries = listZipEntries(archiveBytes)
  } catch (error) {
    throw new ResourceValidationError('corrupt', 'The Natural Earth populated-places archive is invalid.', {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
  const memberNames = archiveEntries.map((entry) => entry.name)
  assertEqualList(
    memberNames.slice().sort(),
    validator.naturalEarthMembers.slice().sort(),
    'incomplete',
    'The Natural Earth populated-places archive members changed.',
  )
  const dbfEntry = archiveEntries.find((entry) => entry.name === 'ne_10m_populated_places.dbf')
  if (!dbfEntry) throw new ResourceValidationError('incomplete', 'The Natural Earth populated-places DBF is missing.')
  let dbf
  try {
    dbf = parseDbfTable(readZipEntry(archiveBytes, dbfEntry))
  } catch (error) {
    throw new ResourceValidationError('corrupt', 'The Natural Earth populated-places DBF is invalid.', {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
  assertEqual(dbf.rows.length, validator.naturalEarthRows, 'incomplete', 'The Natural Earth populated-place count is incomplete.')
  if (dbf.rows.some((row) => row === null)) {
    throw new ResourceValidationError('incompatible', 'The Natural Earth populated-places DBF contains deleted records.')
  }
  const dbfFields = new Set(dbf.fields.map((field) => field.name))
  for (const field of validator.naturalEarthFields ?? []) {
    if (!dbfFields.has(field)) {
      throw new ResourceValidationError('incompatible', `The Natural Earth populated-places DBF is missing ${field}.`)
    }
  }

  const claimsPath = assetPaths.get('settlement-claims')
  if (!claimsPath) throw new ResourceValidationError('incomplete', 'The reviewed settlement claims are missing.')
  let claims
  try {
    claims = JSON.parse(await readFile(claimsPath, 'utf8'))
  } catch {
    throw new ResourceValidationError('corrupt', 'The reviewed settlement claims are not valid JSON.')
  }
  const claimScope = validateSettlementClaims(claims, validator)

  return {
    citySeriesRows,
    naturalEarthRows: dbf.rows.length,
    method: 'Reba cityid and overlapping-source preservation',
    ...claimScope,
  }
}

export function validateSettlementClaims(snapshot, validator) {
  assertPlainObject(snapshot, 'The reviewed settlement claims have an invalid root.')
  assertExactKeys(snapshot, ['schemaVersion', 'reviewedAt', 'calendar', 'sources', 'settlements'], 'The reviewed settlement claim keys changed.')
  assertEqual(snapshot.schemaVersion, validator.claimsSchemaVersion, 'incompatible', 'The reviewed settlement claim schema changed.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshot.reviewedAt) || typeof snapshot.calendar !== 'string' || snapshot.calendar.length === 0) {
    throw new ResourceValidationError('incompatible', 'The reviewed settlement claim metadata is invalid.')
  }
  if (!Array.isArray(snapshot.sources) || !Array.isArray(snapshot.settlements)) {
    throw new ResourceValidationError('incompatible', 'The reviewed settlement source or place list is invalid.')
  }
  assertEqual(snapshot.sources.length, validator.expectedClaimSources, 'incomplete', 'The reviewed settlement source list is incomplete.')
  assertEqual(snapshot.settlements.length, validator.expectedSettlements, 'incomplete', 'The reviewed settlement list is incomplete.')

  const sourceIds = new Set()
  for (const source of snapshot.sources) {
    assertPlainObject(source, 'A reviewed settlement source is invalid.')
    assertExactKeys(source, ['id', 'name', 'rights', 'sourceUrl', 'revisionUrl', 'revisionId', 'retrievedAt'], 'A reviewed settlement source has unknown or missing keys.')
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(source.id) || sourceIds.has(source.id)) {
      throw new ResourceValidationError('incompatible', 'A reviewed settlement source id is invalid or duplicated.', { sourceId: source.id })
    }
    sourceIds.add(source.id)
    if (![source.name, source.rights].every((value) => typeof value === 'string' && value.trim().length > 0)) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement source ${source.id} has incomplete descriptive fields.`)
    }
    for (const field of ['sourceUrl', 'revisionUrl']) {
      let url
      try {
        url = new URL(source[field])
      } catch {
        throw new ResourceValidationError('incompatible', `The reviewed settlement source ${source.id} has an invalid ${field}.`)
      }
      if (url.protocol !== 'https:') throw new ResourceValidationError('incompatible', `The reviewed settlement source ${source.id} must use HTTPS.`)
    }
    if (source.revisionId !== null && (!Number.isSafeInteger(source.revisionId) || source.revisionId <= 0)) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement source ${source.id} has an invalid revision id.`)
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(source.retrievedAt)) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement source ${source.id} has an invalid retrieval date.`)
    }
    const wikidata = source.id.match(/^wikidata-(q\d+)-r(\d+)$/)
    if (wikidata) {
      const entityId = wikidata[1].toUpperCase()
      const revisionId = Number(wikidata[2])
      if (source.revisionId !== revisionId || !source.sourceUrl.endsWith(`/${entityId}`)) {
        throw new ResourceValidationError('incompatible', `The reviewed Wikidata source ${source.id} does not match its entity and revision.`)
      }
      const revisionUrl = new URL(source.revisionUrl)
      if (revisionUrl.hostname !== 'www.wikidata.org' || revisionUrl.searchParams.get('title') !== entityId || revisionUrl.searchParams.get('oldid') !== String(revisionId)) {
        throw new ResourceValidationError('incompatible', `The reviewed Wikidata source ${source.id} does not pin its official revision.`)
      }
    }
  }

  const settlementIds = new Set()
  const crosswalks = new Map()
  let capitalClaims = 0
  let successorValidities = 0
  for (const settlement of snapshot.settlements) {
    assertPlainObject(settlement, 'A reviewed settlement is invalid.')
    assertAllowedKeys(
      settlement,
      ['id', 'label', 'labelSourceIds', 'coordinates', 'validity', 'successorValidity', 'identities', 'names', 'capitalClaims'],
      ['id', 'label', 'labelSourceIds', 'coordinates', 'validity', 'identities', 'names', 'capitalClaims'],
      'A reviewed settlement has unknown or missing keys.',
    )
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(settlement.id) || settlementIds.has(settlement.id)) {
      throw new ResourceValidationError('incompatible', 'A reviewed settlement id is invalid or duplicated.', { settlementId: settlement.id })
    }
    settlementIds.add(settlement.id)
    if (typeof settlement.label !== 'string' || settlement.label.trim().length === 0) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} has no label.`)
    }
    validateClaimSourceIds(settlement.labelSourceIds, sourceIds, settlement.id, 'label')

    assertPlainObject(settlement.coordinates, `The reviewed settlement ${settlement.id} has invalid coordinates.`)
    assertExactKeys(settlement.coordinates, ['longitude', 'latitude', 'sourceIds', 'sourceProperty', 'statementId'], `The reviewed settlement ${settlement.id} coordinate keys changed.`)
    if (!Number.isFinite(settlement.coordinates.longitude) || settlement.coordinates.longitude < -180 || settlement.coordinates.longitude > 180
      || !Number.isFinite(settlement.coordinates.latitude) || settlement.coordinates.latitude < -90 || settlement.coordinates.latitude > 90) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} coordinates are outside Earth.`)
    }
    validateClaimFields(settlement.coordinates, sourceIds, settlement.id, 'coordinates')

    if (settlement.validity !== null) {
      assertPlainObject(settlement.validity, `The reviewed settlement ${settlement.id} validity is invalid.`)
      assertExactKeys(settlement.validity, ['startYear', 'endYear', 'precision', 'sourceIds', 'sourceProperty', 'statementId', 'sourceStartTime', 'sourceEndTime'], `The reviewed settlement ${settlement.id} validity keys changed.`)
      validateYearRange(settlement.validity.startYear, settlement.validity.endYear, settlement.id, 'validity')
      if (!['day', 'month', 'year', 'decade', 'century', 'unknown'].includes(settlement.validity.precision)) {
        throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} validity precision is invalid.`)
      }
      validateClaimFields(settlement.validity, sourceIds, settlement.id, 'validity')
    }

    if (settlement.successorValidity !== undefined) {
      const successor = settlement.successorValidity
      assertPlainObject(successor, `The reviewed settlement ${settlement.id} successor validity is invalid.`)
      assertExactKeys(
        successor,
        ['label', 'startYear', 'endYear', 'precision', 'sourceIds', 'sourceProperty', 'statementId', 'sourceStartTime', 'sourceEndTime', 'startBasis', 'derivedFromSources'],
        `The reviewed settlement ${settlement.id} successor validity keys changed.`,
      )
      if (typeof successor.label !== 'string' || successor.label.trim().length === 0) {
        throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} successor validity has no label.`)
      }
      validateYearRange(successor.startYear, successor.endYear, settlement.id, 'successor validity')
      if (!['day', 'month', 'year', 'decade', 'century'].includes(successor.precision)) {
        throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} successor validity precision is invalid.`)
      }
      validateClaimFields(successor, sourceIds, settlement.id, 'successor validity')
      if (settlement.validity?.endYear === null || successor.startYear !== settlement.validity.endYear + 1) {
        throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} successor validity is not contiguous with its historical phase.`)
      }
      if (successor.sourceStartTime !== null || typeof successor.startBasis !== 'string' || successor.startBasis.length === 0 || successor.derivedFromSources !== true) {
        throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} successor validity does not retain its reviewed derivation basis.`)
      }
      successorValidities += 1
    }

    if (!Array.isArray(settlement.identities) || settlement.identities.length === 0 || !Array.isArray(settlement.names) || !Array.isArray(settlement.capitalClaims)) {
      throw new ResourceValidationError('incompatible', `The reviewed settlement ${settlement.id} claim lists are invalid.`)
    }
    for (const identity of settlement.identities) {
      assertPlainObject(identity, `A reviewed settlement identity for ${settlement.id} is invalid.`)
      assertExactKeys(identity, ['system', 'value', 'sourceIds', 'sourceProperty', 'statementId'], `A reviewed settlement identity for ${settlement.id} has unknown or missing keys.`)
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(identity.system) || typeof identity.value !== 'string' || identity.value.trim().length === 0) {
        throw new ResourceValidationError('incompatible', `A reviewed settlement identity for ${settlement.id} is invalid.`)
      }
      validateClaimFields(identity, sourceIds, settlement.id, 'identity')
      const crosswalkKey = `${identity.system.toLowerCase()}\u0000${identity.value.trim().toLocaleLowerCase('en-US')}`
      const previous = crosswalks.get(crosswalkKey)
      if (previous && previous !== settlement.id) {
        throw new ResourceValidationError('incompatible', 'A reviewed settlement identity maps to more than one settlement.', {
          system: identity.system,
          value: identity.value,
          settlements: [previous, settlement.id],
        })
      }
      crosswalks.set(crosswalkKey, settlement.id)
    }

    for (const name of settlement.names) {
      assertPlainObject(name, `A reviewed settlement name for ${settlement.id} is invalid.`)
      assertExactKeys(name, ['value', 'language', 'startYear', 'endYear', 'sourceIds', 'sourceProperty', 'statementId', 'sourceStartTime', 'sourceEndTime'], `A reviewed settlement name for ${settlement.id} has unknown or missing keys.`)
      if (typeof name.value !== 'string' || name.value.trim().length === 0 || !/^[A-Za-z][A-Za-z0-9-]*$/.test(name.language)) {
        throw new ResourceValidationError('incompatible', `A reviewed settlement name for ${settlement.id} is invalid.`)
      }
      validateYearRange(name.startYear, name.endYear, settlement.id, 'name')
      validateClaimFields(name, sourceIds, settlement.id, 'name')
    }

    for (const claim of settlement.capitalClaims) {
      assertPlainObject(claim, `A reviewed capital claim for ${settlement.id} is invalid.`)
      assertAllowedKeys(
        claim,
        ['territoryId', 'territoryLabel', 'scope', 'startYear', 'endYear', 'sourceIds', 'sourceProperty', 'statementId', 'qualifierStartTime', 'qualifierEndTime', 'startBasis', 'derivedFromSources'],
        ['territoryId', 'territoryLabel', 'scope', 'startYear', 'endYear', 'sourceIds', 'sourceProperty', 'statementId', 'qualifierStartTime', 'qualifierEndTime'],
        `A reviewed capital claim for ${settlement.id} has unknown or missing keys.`,
      )
      if (!/^Q\d+$/.test(claim.territoryId) || typeof claim.territoryLabel !== 'string' || claim.territoryLabel.trim().length === 0 || !['state', 'municipality'].includes(claim.scope)) {
        throw new ResourceValidationError('incompatible', `A reviewed capital claim for ${settlement.id} is invalid.`)
      }
      validateYearRange(claim.startYear, claim.endYear, settlement.id, 'capital claim')
      validateClaimFields(claim, sourceIds, settlement.id, 'capital claim')
      if (claim.startYear !== null && claim.qualifierStartTime === null) {
        if (typeof claim.startBasis !== 'string' || claim.startBasis.length === 0 || claim.derivedFromSources !== true) {
          throw new ResourceValidationError('incompatible', `The reviewed capital claim for ${settlement.id} extrapolates an unqualified start.`)
        }
      }
      if (claim.startBasis !== undefined && (typeof claim.startBasis !== 'string' || typeof claim.derivedFromSources !== 'boolean')) {
        throw new ResourceValidationError('incompatible', `The reviewed capital claim basis for ${settlement.id} is invalid.`)
      }
      capitalClaims += 1
    }
  }
  assertEqual(capitalClaims, validator.expectedCapitalClaims, 'incomplete', 'The reviewed capital claim list is incomplete.')
  return {
    claimSources: snapshot.sources.length,
    settlements: snapshot.settlements.length,
    identities: crosswalks.size,
    capitalClaims,
    successorValidities,
  }
}

function validateClaimFields(claim, sourceIds, settlementId, kind) {
  validateClaimSourceIds(claim.sourceIds, sourceIds, settlementId, kind)
  if (claim.sourceProperty !== null && (typeof claim.sourceProperty !== 'string' || claim.sourceProperty.trim().length === 0)) {
    throw new ResourceValidationError('incompatible', `The reviewed ${kind} claim for ${settlementId} has an invalid source property.`)
  }
  if (claim.statementId !== null && (typeof claim.statementId !== 'string' || claim.statementId.trim().length === 0)) {
    throw new ResourceValidationError('incompatible', `The reviewed ${kind} claim for ${settlementId} has an invalid statement id.`)
  }
  if (typeof claim.statementId === 'string' && /^q\d+\$/i.test(claim.statementId)
    && !claim.sourceIds.some((sourceId) => sourceId.startsWith('wikidata-'))) {
    throw new ResourceValidationError('incompatible', `The reviewed ${kind} claim for ${settlementId} does not cite its Wikidata revision.`)
  }
}

function validateClaimSourceIds(claimSourceIds, sourceIds, settlementId, kind) {
  if (!Array.isArray(claimSourceIds) || claimSourceIds.length === 0 || new Set(claimSourceIds).size !== claimSourceIds.length) {
    throw new ResourceValidationError('incompatible', `The reviewed ${kind} claim for ${settlementId} has invalid source references.`)
  }
  for (const sourceId of claimSourceIds) {
    if (!sourceIds.has(sourceId)) {
      throw new ResourceValidationError('incomplete', `The reviewed ${kind} claim for ${settlementId} cites an unknown source.`, { sourceId })
    }
  }
}

function validateYearRange(startYear, endYear, settlementId, kind) {
  for (const [label, year] of [['start', startYear], ['end', endYear]]) {
    if (year !== null && (!Number.isSafeInteger(year) || year < -10_000 || year > new Date().getUTCFullYear() + 1)) {
      throw new ResourceValidationError('incompatible', `The reviewed ${kind} ${label} year for ${settlementId} is invalid.`)
    }
  }
  if (startYear !== null && endYear !== null && startYear > endYear) {
    throw new ResourceValidationError('incompatible', `The reviewed ${kind} range for ${settlementId} is reversed.`)
  }
}

// The environment pack (issue #44): the ecoregions zip must carry its
// shapefile pair and every HYDE year zip must carry both grid variables, so a
// hostile or truncated archive is rejected before any index build reads it.
export async function validateEnvironmentLayers(resource, assetPaths) {
  const validator = resource.validator
  const ecoregionsPath = assetPaths.get('resolve-ecoregions')
  if (!ecoregionsPath) throw new ResourceValidationError('incomplete', 'The ecoregions archive is missing.')
  const ecoregionMembers = listZipEntries(await readFile(ecoregionsPath)).map((entry) => entry.name)
  for (const required of validator.expectedEcoregionMembers) {
    if (!ecoregionMembers.includes(required)) {
      throw new ResourceValidationError('incomplete', `The ecoregions archive is missing ${required}.`)
    }
  }
  let hydeGrids = 0
  for (const yearToken of validator.hydeYearTokens) {
    const assetId = `hyde-${yearToken.toLowerCase()}`
    const path = assetPaths.get(assetId)
    if (!path) throw new ResourceValidationError('incomplete', `The HYDE ${yearToken} archive is missing.`)
    const members = listZipEntries(await readFile(path)).map((entry) => entry.name.toLowerCase())
    for (const variable of validator.hydeVariables) {
      const expected = `${variable}${yearToken.toLowerCase()}.asc`
      if (!members.includes(expected)) {
        throw new ResourceValidationError('incomplete', `The HYDE ${yearToken} archive is missing ${expected}.`)
      }
      hydeGrids += 1
    }
  }
  return {
    ecoregionMembers: validator.expectedEcoregionMembers.length,
    hydeSnapshots: validator.hydeYearTokens.length,
    hydeGrids,
  }
}

// The engraved substrate installs as one immutable SQLite pack. The pack's
// own source manifest, tile hashes, sprite ids, worldwide probes, and payload
// budgets are checked in addition to the resource-level file hash above.
export async function validateWorldMapArt(resource, assetPaths) {
  try {
    return await inspectWorldMapArtPack(resource, assetPaths)
  } catch (error) {
    if (error instanceof WorldMapArtPackError) {
      throw new ResourceValidationError(error.code, error.message, error.details)
    }
    throw error
  }
}

// The Wikidata realm facts: one pinned JSON snapshot of Wikidata items, each with its revision.
// Proves the pack holds together, and that the reviewed lines are all there in their order: the
// popes of the Investiture Contest, the kings of Jerusalem, the kings of Norway.
export async function validateLineagePack(resource, assetPaths) {
  const path = assetPaths.get(LINEAGE_ASSET_ID)
  if (!path) throw new ResourceValidationError('incomplete', 'The lineage records are missing.')
  let pack
  try {
    pack = JSON.parse(gunzipSync(await readFile(path)).toString('utf8'))
  } catch {
    throw new ResourceValidationError('corrupt', 'The lineage records do not read.')
  }
  const problems = lineagePackProblems(pack)
  if (problems.length > 0) throw new ResourceValidationError('incompatible', problems[0], { problems: problems.length })
  const validator = resource.validator
  assertEqual(Object.keys(pack.people).length, validator.people, 'incomplete', 'The number of people does not match the pinned lineage.')
  assertEqual(pack.tenures.length, validator.tenures, 'incomplete', 'The number of tenures does not match the pinned lineage.')
  assertEqual(pack.edges.length, validator.edges, 'incomplete', 'The number of family links does not match the pinned lineage.')
  for (const line of validator.reviewedLines ?? []) {
    const found = officeSuccession(pack, line.office, { from: line.from, to: line.to })?.holders.map((holder) => holder.id) ?? []
    let position = -1
    for (const holder of line.holders) {
      const next = found.indexOf(holder, position + 1)
      if (next === -1) throw new ResourceValidationError('incomplete', `${pack.people[holder]?.label ?? holder} is missing from ${line.label}, or out of order.`)
      position = next
    }
  }
  return { people: validator.people, tenures: validator.tenures, edges: validator.edges }
}

export async function validateWikidataRealms(resource, assetPaths) {
  const path = assetPaths.get(WIKIDATA_REALMS_ASSET_ID)
  if (!path) throw new ResourceValidationError('incomplete', 'The Wikidata realm facts are missing.')
  let facts
  try {
    facts = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw new ResourceValidationError('corrupt', 'The Wikidata realm facts are not valid JSON.')
  }
  if (facts?.schemaVersion !== 1 || facts.license !== 'CC0-1.0' || !facts.entities || typeof facts.entities !== 'object') {
    throw new ResourceValidationError('incompatible', 'The Wikidata realm facts do not have the expected shape.')
  }
  const entities = Object.values(facts.entities)
  assertEqual(entities.length, resource.validator.expectedEntities, 'incomplete', 'The number of Wikidata items does not match the pinned build.')
  if (entities.some((entity) => !entity.missing && !Number.isSafeInteger(entity.revision))) {
    throw new ResourceValidationError('incompatible', 'A Wikidata item has no pinned revision.')
  }
  return { entities: entities.length, polities: entities.filter((entity) => entity.isPolity).length, articles: Object.keys(facts.articles ?? {}).length }
}

// The OpenHistoricalMap borders pack: one immutable SQLite file whose metadata names the
// snapshot it was built from and how many borders it holds.
export async function validateOhmBoundaries(resource, assetPaths) {
  const path = assetPaths.get(resource.validator.databaseAssetId)
  if (!path) throw new ResourceValidationError('incomplete', 'The OpenHistoricalMap borders pack is missing.')
  let database
  try {
    database = new DatabaseSync(path, { readOnly: true })
    const metadata = Object.fromEntries(database.prepare('SELECT key, value FROM pack_metadata').all().map((row) => [row.key, row.value]))
    if (metadata.schema_version !== String(OHM_BOUNDARIES_SCHEMA_VERSION) || metadata.source !== 'OpenHistoricalMap') {
      throw new ResourceValidationError('incompatible', 'The OpenHistoricalMap borders pack has an unexpected format.')
    }
    if (metadata.snapshot_fingerprint !== resource.validator.expectedSnapshotFingerprint) {
      throw new ResourceValidationError('incompatible', 'The OpenHistoricalMap borders pack was not built from the pinned snapshot.')
    }
    const boundaries = database.prepare('SELECT COUNT(*) AS total FROM boundaries').get().total
    assertEqual(boundaries, resource.validator.expectedBoundaries, 'incomplete', 'The number of OpenHistoricalMap borders does not match the pinned build.')
    return { boundaries, snapshot: metadata.database_timestamp }
  } catch (error) {
    if (error instanceof ResourceValidationError) throw error
    throw new ResourceValidationError('corrupt', 'The OpenHistoricalMap borders pack could not be read.')
  } finally {
    database?.close()
  }
}

// The city and settlement art also installs as one immutable SQLite pack. Its schema, totals,
// fingerprints, image payloads, portrait coverage, and decoration rules are checked in addition
// to the resource-level file hash above.
export async function validateWorldSettlementArt(resource, assetPaths) {
  try {
    return await inspectWorldSettlementArtPack(resource, assetPaths)
  } catch (error) {
    if (error instanceof WorldSettlementArtPackError) {
      throw new ResourceValidationError(error.code, error.message, error.details)
    }
    throw error
  }
}

const VALID_WEBP_FOURCCS = new Set(['VP8 ', 'VP8L', 'VP8X'])

function isValidWebPTile(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return false
  const fourcc = buffer.toString('ascii', 12, 16)
  if (!VALID_WEBP_FOURCCS.has(fourcc)) return false
  const riffSize = buffer.readUInt32LE(4)
  return riffSize >= 8 && riffSize + 8 <= buffer.length + 1
}

// Offline Mapterhorn Terrarium WebP elevation archive: verifies PMTiles v3 header,
// WebP tile format, expected zoom coverage, JSON metadata, and sample land tiles.
export async function validatePmtilesTerrain(resource, assetPaths) {
  const validator = resource.validator
  const assetId = validator.assetId ?? 'terrain-pmtiles'
  const filePath = assetPaths.get(assetId)
  if (!filePath) throw new ResourceValidationError('incomplete', 'The offline terrain archive is missing.')
  let reader
  try {
    reader = await PMTilesReader.open(filePath)
    const { header } = reader
    if (header.specVersion !== 3) {
      throw new ResourceValidationError('incompatible', `Expected PMTiles v3 archive, found v${header.specVersion}.`)
    }
    if (header.tileType !== PMTILES_TILE_TYPE.WEBP) {
      throw new ResourceValidationError('incompatible', 'The offline terrain archive does not store WebP elevation tiles.', {
        tileType: header.tileType,
      })
    }
    const expectedMinZoom = validator.expectedMinZoom ?? 0
    if (header.minZoom !== expectedMinZoom) {
      throw new ResourceValidationError('incomplete', `The offline terrain archive starts at zoom ${header.minZoom} instead of ${expectedMinZoom}.`, {
        expected: expectedMinZoom,
        observed: header.minZoom,
      })
    }
    if (header.maxZoom < validator.expectedMaxZoom) {
      throw new ResourceValidationError('incomplete', `The offline terrain archive reaches zoom ${header.maxZoom}, below required zoom ${validator.expectedMaxZoom}.`, {
        expectedAtLeast: validator.expectedMaxZoom,
        observed: header.maxZoom,
      })
    }
    if (header.numTileEntries <= 0) {
      throw new ResourceValidationError('incomplete', 'The offline terrain archive contains no elevation tiles.')
    }
    const metadata = await reader.getMetadata()
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new ResourceValidationError('incompatible', 'The offline terrain archive metadata is not a JSON object.')
    }

    const samples = Array.isArray(validator.sampleTiles) && validator.sampleTiles.length > 0
      ? validator.sampleTiles
      : [{ label: 'World overview', z: 0, x: 0, y: 0 }]
    const verifiedSamples = []
    for (const sample of samples) {
      const tile = await reader.getTile(sample.z, sample.x, sample.y)
      if (!tile) {
        throw new ResourceValidationError('incomplete', `The offline terrain archive is missing sample tile ${sample.label ?? `${sample.z}/${sample.x}/${sample.y}`}.`, sample)
      }
      if (!isValidWebPTile(tile.data)) {
        throw new ResourceValidationError('corrupt', `Sample terrain tile ${sample.label ?? `${sample.z}/${sample.x}/${sample.y}`} is not a valid WebP image.`, sample)
      }
      verifiedSamples.push({ label: sample.label ?? `${sample.z}/${sample.x}/${sample.y}`, z: sample.z, x: sample.x, y: sample.y, bytes: tile.data.length })
    }

    return {
      specVersion: header.specVersion,
      tileType: 'webp',
      minZoom: header.minZoom,
      maxZoom: header.maxZoom,
      tileEntries: header.numTileEntries,
      sampleTilesVerified: verifiedSamples.length,
    }
  } catch (error) {
    if (error instanceof ResourceValidationError) throw error
    if (error instanceof PMTilesError) {
      const code = ['invalid-header', 'unsupported-version', 'unsupported-compression'].includes(error.code) ? 'incompatible' : 'corrupt'
      throw new ResourceValidationError(code, error.message, error.details)
    }
    throw new ResourceValidationError('corrupt', 'The offline terrain archive could not be read.', {
      cause: error instanceof Error ? error.message : String(error),
    })
  } finally {
    await reader?.close()
  }
}

// Lightweight protobuf wire check confirming a decompressed MVT buffer contains at least one
// length-delimited Layer message (field 3, wire type 2 -> tag 0x1a) with a non-empty layer name.
function parseMvtLayerNames(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return []
  const names = []
  let offset = 0
  const readVarint = (buf, pos) => {
    let value = 0
    let shift = 0
    let i = pos
    while (i < buf.length && shift <= 49) {
      const byte = buf[i++]
      value += (byte & 0x7f) * (2 ** shift)
      if ((byte & 0x80) === 0) return { value, next: i }
      shift += 7
    }
    return null
  }
  while (offset < buffer.length) {
    const tagRes = readVarint(buffer, offset)
    if (!tagRes) return null
    offset = tagRes.next
    const field = tagRes.value >>> 3
    const wire = tagRes.value & 0x7
    if (wire === 0) {
      const skip = readVarint(buffer, offset)
      if (!skip) return null
      offset = skip.next
    } else if (wire === 1) {
      offset += 8
    } else if (wire === 5) {
      offset += 4
    } else if (wire === 2) {
      const lenRes = readVarint(buffer, offset)
      if (!lenRes) return null
      offset = lenRes.next
      if (offset + lenRes.value > buffer.length) return null
      if (field === 3) {
        const layerEnd = offset + lenRes.value
        let inner = offset
        while (inner < layerEnd) {
          const innerTag = readVarint(buffer, inner)
          if (!innerTag) return null
          inner = innerTag.next
          const innerField = innerTag.value >>> 3
          const innerWire = innerTag.value & 0x7
          if (innerWire === 0) {
            const skip = readVarint(buffer, inner)
            if (!skip) return null
            inner = skip.next
          } else if (innerWire === 1) {
            inner += 8
          } else if (innerWire === 5) {
            inner += 4
          } else if (innerWire === 2) {
            const innerLen = readVarint(buffer, inner)
            if (!innerLen || innerLen.next + innerLen.value > layerEnd) return null
            if (innerField === 1) {
              names.push(buffer.toString('utf8', innerLen.next, innerLen.next + innerLen.value))
              break
            }
            inner = innerLen.next + innerLen.value
          } else {
            return null
          }
        }
      }
      offset += lenRes.value
    } else {
      return null
    }
    if (offset > buffer.length) return null
  }
  return names
}

// Offline OpenHistoricalMap vector-tile archive: verifies PMTiles v3 header, MVT tile format,
// zoom range, JSON vector_layers metadata, and sample MVT tile readability.
export async function validatePmtilesOhm(resource, assetPaths) {
  const validator = resource.validator
  const assetId = validator.assetId ?? 'ohm-pmtiles'
  const filePath = assetPaths.get(assetId)
  if (!filePath) throw new ResourceValidationError('incomplete', 'The offline OpenHistoricalMap archive is missing.')
  let reader
  try {
    reader = await PMTilesReader.open(filePath)
    const { header } = reader
    if (header.specVersion !== 3) {
      throw new ResourceValidationError('incompatible', `Expected PMTiles v3 archive, found v${header.specVersion}.`)
    }
    if (header.tileType !== PMTILES_TILE_TYPE.MVT) {
      throw new ResourceValidationError('incompatible', 'The offline OpenHistoricalMap archive does not store MVT vector tiles.', {
        tileType: header.tileType,
      })
    }
    const expectedMinZoom = validator.expectedMinZoom ?? 0
    if (header.minZoom !== expectedMinZoom) {
      throw new ResourceValidationError('incomplete', `The offline OpenHistoricalMap archive starts at zoom ${header.minZoom} instead of ${expectedMinZoom}.`, {
        expected: expectedMinZoom,
        observed: header.minZoom,
      })
    }
    if (header.maxZoom < validator.expectedMaxZoom) {
      throw new ResourceValidationError('incomplete', `The offline OpenHistoricalMap archive reaches zoom ${header.maxZoom}, below required zoom ${validator.expectedMaxZoom}.`, {
        expectedAtLeast: validator.expectedMaxZoom,
        observed: header.maxZoom,
      })
    }
    if (header.numTileEntries <= 0) {
      throw new ResourceValidationError('incomplete', 'The offline OpenHistoricalMap archive contains no vector tiles.')
    }
    const metadata = await reader.getMetadata()
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new ResourceValidationError('incompatible', 'The offline OpenHistoricalMap archive metadata is not a JSON object.')
    }
    const vectorLayers = Array.isArray(metadata.vector_layers) ? metadata.vector_layers : []
    const layerIds = new Set(vectorLayers.map((layer) => layer?.id).filter((id) => typeof id === 'string'))
    for (const requiredLayer of validator.requiredLayers ?? []) {
      if (!layerIds.has(requiredLayer)) {
        throw new ResourceValidationError('incomplete', `The offline OpenHistoricalMap archive is missing vector layer ${requiredLayer}.`, {
          requiredLayer,
          observedLayers: [...layerIds],
        })
      }
    }

    const samples = Array.isArray(validator.sampleTiles) && validator.sampleTiles.length > 0
      ? validator.sampleTiles
      : [{ label: 'World overview', z: 0, x: 0, y: 0 }]
    const verifiedSamples = []
    for (const sample of samples) {
      const tile = await reader.getTile(sample.z, sample.x, sample.y, { decompress: true })
      if (!tile || tile.data.length === 0) {
        throw new ResourceValidationError('incomplete', `The offline OpenHistoricalMap archive is missing sample tile ${sample.label ?? `${sample.z}/${sample.x}/${sample.y}`}.`, sample)
      }
      const decodedLayers = parseMvtLayerNames(tile.data)
      if (!decodedLayers || decodedLayers.length === 0) {
        throw new ResourceValidationError('corrupt', `Sample OpenHistoricalMap tile ${sample.label ?? `${sample.z}/${sample.x}/${sample.y}`} is not a valid MVT tile.`, sample)
      }
      verifiedSamples.push({
        label: sample.label ?? `${sample.z}/${sample.x}/${sample.y}`,
        z: sample.z,
        x: sample.x,
        y: sample.y,
        bytes: tile.data.length,
        layers: decodedLayers.length,
      })
    }

    return {
      specVersion: header.specVersion,
      tileType: 'mvt',
      minZoom: header.minZoom,
      maxZoom: header.maxZoom,
      tileEntries: header.numTileEntries,
      vectorLayers: vectorLayers.length,
      sampleTilesVerified: verifiedSamples.length,
    }
  } catch (error) {
    if (error instanceof ResourceValidationError) throw error
    if (error instanceof PMTilesError) {
      const code = ['invalid-header', 'unsupported-version', 'unsupported-compression'].includes(error.code) ? 'incompatible' : 'corrupt'
      throw new ResourceValidationError(code, error.message, error.details)
    }
    throw new ResourceValidationError('corrupt', 'The offline OpenHistoricalMap archive could not be read.', {
      cause: error instanceof Error ? error.message : String(error),
    })
  } finally {
    await reader?.close()
  }
}

// Counts data rows in a tab-separated table (header excluded, blank lines
// ignored). ArchaeoGLOBE tables never quote newlines.
function countTabRows(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '').length - 1
}

// Counts logical CSV rows (header excluded) respecting RFC-4180 quoting, so a
// quoted field containing a newline never inflates the count.
async function countCsvRows(filePath) {
  let rows = 0
  let inQuotes = false
  let sawCharacter = false
  const stream = createReadStream(filePath, { encoding: 'utf8' })
  for await (const chunk of stream) {
    for (let index = 0; index < chunk.length; index += 1) {
      const character = chunk[index]
      if (character === '"') {
        inQuotes = !inQuotes
        sawCharacter = true
      } else if (character === '\n' && !inQuotes) {
        if (sawCharacter) rows += 1
        sawCharacter = false
      } else if (character !== '\r') {
        sawCharacter = true
      }
    }
  }
  if (sawCharacter) rows += 1
  return rows - 1
}

function normalizedFiles(entries) {
  return entries.filter((entry) => entry.type === '0' || entry.type === '\0').map((entry) => stripArchiveRoot(entry.name))
}

function assertUniqueFiles(files, sourceName) {
  if (new Set(files).size !== files.length) {
    throw new ResourceValidationError('incomplete', `${sourceName} contains duplicate archive paths.`)
  }
}

function assertPlainObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ResourceValidationError('incompatible', message)
  }
}

function assertExactKeys(value, expectedKeys, message) {
  assertEqualList(Object.keys(value).slice().sort(), expectedKeys.slice().sort(), 'incompatible', message)
}

function assertAllowedKeys(value, allowedKeys, requiredKeys, message) {
  const observed = Object.keys(value)
  if (observed.some((key) => !allowedKeys.includes(key)) || requiredKeys.some((key) => !observed.includes(key))) {
    throw new ResourceValidationError('incompatible', message, { allowedKeys, requiredKeys, observed })
  }
}

function assertEqual(observed, expected, code, message) {
  if (observed !== expected) throw new ResourceValidationError(code, message, { expected, observed })
}

function assertEqualList(observed, expected, code, message) {
  if (observed.length !== expected.length || observed.some((value, index) => value !== expected[index])) {
    throw new ResourceValidationError(code, message, { expected, observed })
  }
}

async function validateWorldAtlasIndex(resource, assetPaths) {
  const validator = resource.validator ?? {}
  const assetId = validator.assetId ?? 'world-atlas-index'
  const filePath = assetPaths.get(assetId)
  if (!filePath) throw new ResourceValidationError('incomplete', 'The pre-built world atlas index archive is missing.')
  const sqliteMagic = Buffer.from('SQLite format 3\0', 'utf8')
  const maxBytes = 1024 * 1024 * 1024
  let uncompressedBytes = 0
  const headerChunks = []
  let headerLen = 0
  try {
    const stream = createReadStream(filePath).pipe(createGunzip())
    for await (const chunk of stream) {
      uncompressedBytes += chunk.length
      if (uncompressedBytes > maxBytes) {
        throw new ResourceValidationError('incompatible', 'The pre-built world atlas index exceeds the allowed uncompressed size.')
      }
      if (headerLen < sqliteMagic.length) {
        const needed = sqliteMagic.length - headerLen
        headerChunks.push(chunk.subarray(0, needed))
        headerLen += Math.min(chunk.length, needed)
      }
    }
  } catch (error) {
    if (error instanceof ResourceValidationError) throw error
    throw new ResourceValidationError('corrupt', 'The pre-built world atlas index archive could not be decompressed.', {
      cause: error instanceof Error ? error.message : String(error),
    })
  }
  const header = Buffer.concat(headerChunks)
  if (header.length < sqliteMagic.length || !header.subarray(0, sqliteMagic.length).equals(sqliteMagic)) {
    throw new ResourceValidationError('corrupt', 'The pre-built world atlas index does not contain a valid SQLite database.')
  }
  if (Number.isSafeInteger(validator.expectedSqliteBytes)) {
    assertEqual(uncompressedBytes, validator.expectedSqliteBytes, 'incomplete', 'The pre-built world atlas index has an unexpected uncompressed size.')
  }
  return {
    format: 'world-atlas-sqlite-gz',
    schemaVersion: validator.schemaVersion ?? null,
    sqliteBytes: uncompressedBytes,
    prebuiltCompatibilityKey: validator.prebuiltCompatibilityKey ?? null,
  }
}

async function validateStudyCorpus(resource, assetPaths) {
  const validator = resource.validator ?? {}
  const corpusAssetId = validator.corpusAssetId ?? 'corpus'
  const corpusPath = assetPaths.get(corpusAssetId)
  let manifest = resource.corpusManifest ?? null
  if (corpusPath) {
    try {
      manifest = JSON.parse(await readFile(corpusPath, 'utf8'))
    } catch (error) {
      throw new ResourceValidationError('corrupt', `corpus.json is not valid JSON: ${error.message}`)
    }
  }
  if (!manifest) {
    throw new ResourceValidationError('incomplete', `Missing ${STUDY_CORPUS_FORMAT} manifest for ${resource.id}.`)
  }
  const problems = validateStudyCorpusManifest(manifest)
  if (problems.length > 0) {
    throw new ResourceValidationError('incompatible', `Invalid ${STUDY_CORPUS_FORMAT} manifest: ${problems.join('; ')}.`)
  }

  let totalChapters = 0
  let totalUnits = 0
  let totalWords = 0
  for (let index = 0; index < manifest.editions.length; index += 1) {
    const edition = manifest.editions[index]
    const assetId = edition.assetId ?? `edition-${index + 1}`
    const editionPath = assetPaths.get(assetId)
    if (!editionPath) {
      throw new ResourceValidationError('incomplete', `Missing edition asset "${assetId}" for ${manifest.workId}.`)
    }
    const bytes = await readFile(editionPath)
    let parsed
    try {
      parsed = parseStudyChapters(bytes, {
        workId: manifest.workId,
        editionId: edition.id,
        title: manifest.title,
        language: edition.language,
      })
    } catch (error) {
      throw new ResourceValidationError('corrupt', `Edition ${edition.id} could not be parsed: ${error.message}`)
    }
    totalChapters += parsed.books.length
    for (const book of parsed.books) {
      totalUnits += book.units.length
      for (const unit of book.units) {
        totalWords += unit.text.trim().split(/\s+/u).filter(Boolean).length
      }
    }
  }

  let names = null
  const namesPath = assetPaths.get(NAME_PACK_ASSET_ID)
  if (namesPath) {
    try {
      const parsedNames = readStudyNamePack(await readFile(namesPath))
      names = parsedNames.counts
    } catch (error) {
      throw new ResourceValidationError('corrupt', `Invalid names pack: ${error.message}`)
    }
  }

  return {
    format: STUDY_CORPUS_FORMAT,
    workId: manifest.workId,
    editions: manifest.editions.length,
    chapters: totalChapters,
    units: totalUnits,
    words: totalWords,
    ...(names ? { names } : {}),
  }
}
