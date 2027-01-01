// Deterministic cost-balanced sharding helper for full-corpus TEI/LPF standards verification.
// Partitions all 254 pinned work-name packs across 4 disjoint shards using each pack's committed
// TEI byte size (weighted to match libxml2 RELAX NG validation cost), so all 4 CI/release test
// runners validate 100% of packs in parallel with zero missed or duplicate packs.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { NAME_PACK_LISTS } from '../../server/corpus/work-names.mjs'
import { WORK_NAMES_RELEASE, WORK_NAME_PINS } from '../../server/corpus/work-name-pins.mjs'
import {
  LPF_FILE, TEI_FILE, editionOf, entryUri, exportWorkNamesStandards, lpfOf, lpfText, lpfValidator,
  readPinnedPack, readStandards, teiOf, xmlIdOf,
} from '../../scripts/data/export-work-names-standards.mjs'

export const STANDARDS_SHARD_COUNT = 4

const standards = readStandards()
const validateLpf = lpfValidator(standards)
const escaped = (value) => value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
const scratch = () => mkdtempSync(join(process.env.MEMEX_STUDY_TEST_SCRATCH ?? tmpdir(), 'standards-'))

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function entryBlock(tei, element, key) {
  const start = tei.indexOf(`<${element} xml:id="${escaped(xmlIdOf(key))}">`)
  assert.ok(start >= 0, `${key} is in the TEI file as a ${element}`)
  return tei.slice(start, tei.indexOf(`</${element}>`, start))
}

function teiValidationCost(teiBytes) {
  const mb = teiBytes / (1024 * 1024)
  return 0.11 * (mb ** 4) + 0.5 * mb
}

/**
 * Deterministically partitions all `Object.keys(WORK_NAME_PINS)` into `total` disjoint shards
 * using LPT bin packing weighted by committed TEI byte size.
 */
export function partitionWorkNamePins(total = STANDARDS_SHARD_COUNT) {
  if (!Number.isInteger(total) || total < 1) {
    throw new Error(`Invalid work-names shard total '${total}'.`)
  }
  const workIds = Object.keys(WORK_NAME_PINS).sort(compareAscii)
  const items = workIds.map((workId) => ({
    workId,
    cost: teiValidationCost(WORK_NAME_PINS[workId].tei.bytes),
  }))
  items.sort((a, b) => (b.cost - a.cost) || compareAscii(a.workId, b.workId))

  const buckets = Array.from({ length: total }, (_, index) => ({
    shard: index + 1,
    total,
    cost: 0,
    workIds: [],
  }))

  for (const item of items) {
    let target = buckets[0]
    for (let i = 1; i < buckets.length; i += 1) {
      if (buckets[i].cost < target.cost) target = buckets[i]
    }
    target.workIds.push(item.workId)
    target.cost += item.cost
  }

  for (const bucket of buckets) {
    bucket.workIds.sort(compareAscii)
  }

  return buckets
}

/**
 * Exports, schema-validates, and verifies every pack assigned to `shard`/`total`:
 * - fresh TEI P5 + LPF export valid against pinned schemas with deterministic bytes
 * - every entry, form, identity, point, unit, @source, @corresp, standOff tag, licence, and credit
 * - committed file in reviewed-sources/work-names/ equals fresh export byte-for-byte and matches pin
 */
export async function verifyWorkNamesStandardsShard(shard, total = STANDARDS_SHARD_COUNT) {
  const buckets = partitionWorkNamePins(total)
  const selected = buckets[shard - 1]
  assert.ok(selected && selected.workIds.length > 0, `Standards shard ${shard}/${total} must be non-empty`)
  const expectedWorkIds = selected.workIds

  const out = scratch()
  const results = await exportWorkNamesStandards({ out, workIds: expectedWorkIds })
  assert.deepEqual(results.map((result) => result.workId), expectedWorkIds)
  assert.match(WORK_NAMES_RELEASE, /^names-\d{4}-\d{2}-\d{2}$/u)

  const committedFolder = new URL('../../reviewed-sources/work-names/', import.meta.url)

  for (const { workId, files } of results) {
    const { pack, pin } = readPinnedPack(workId)
    const edition = editionOf(workId, pack.editionId, pin)
    const teiBytes = readFileSync(join(out, TEI_FILE(workId)))
    const lpfBytes = readFileSync(join(out, LPF_FILE(workId)))
    assert.deepEqual(files.map((file) => file.name), [TEI_FILE(workId), LPF_FILE(workId)])
    assert.notEqual(teiBytes[0], 0xef, 'no byte order mark')
    assert.notEqual(lpfBytes[0], 0xef, 'no byte order mark')
    const tei = teiBytes.toString('utf8')
    assert.equal(tei, teiOf(pack, pin, edition, WORK_NAMES_RELEASE), `${workId}: the same pack gives the same TEI bytes`)
    assert.equal(lpfBytes.toString('utf8'), lpfText(lpfOf(pack, pin, edition, WORK_NAMES_RELEASE)), `${workId}: the same pack gives the same LPF bytes`)

    // Every entry, form, identity, point and unit of the pack is in the TEI file.
    const ids = [...tei.matchAll(/xml:id="([^"]+)"/gu)].map((match) => match[1])
    assert.equal(new Set(ids).size, ids.length, `${workId}: xml:id values are unique`)
    const elements = { people: ['person', 'persName'], places: ['place', 'placeName'], events: ['event', 'eventName'], groups: ['org', 'orgName'] }
    let units = 0
    for (const list of Object.keys(NAME_PACK_LISTS)) {
      for (const entry of pack[list]) {
        const block = entryBlock(tei, elements[list][0], entry.key)
        for (const form of entry.matchNames) assert.ok(block.includes(`<${elements[list][1]} type="printed" xml:lang="${edition.language}">${escaped(form)}</${elements[list][1]}>`), `${workId} ${entry.key}: ${form}`)
        if (entry.identity) assert.ok(block.includes(`>http://www.wikidata.org/entity/${entry.identity.qid}</idno>`), `${workId} ${entry.key}: identity`)
        if (entry.point) assert.ok(block.includes(`<geo>${entry.point.lat} ${entry.point.lon}</geo>`), `${workId} ${entry.key}: point`)
        const pointers = [...block.matchAll(/<ptr cRef="([^"]+)"\/>/gu)].map((match) => match[1])
        assert.deepEqual(pointers, entry.units, `${workId} ${entry.key}: units`)
        units += pointers.length
      }
    }
    assert.equal([...tei.matchAll(/<ptr /gu)].length, units, `${workId}: no pointer that is not a unit of the pack`)
    // Every @source and @corresp resolves: to a bibl of the file, or through the wikidata prefix.
    for (const [, source] of tei.matchAll(/ source="#([^"]+)"/gu)) assert.ok(ids.includes(source), `${workId}: #${source} resolves`)
    for (const [, corresp] of tei.matchAll(/ corresp="([^"]+)"/gu)) assert.match(corresp, /^wikidata:Q\d+$/u)
    // The standOff holds names, identities, locations, rules and pointers only: no text of the book.
    const standOff = tei.slice(tei.indexOf('<standOff>'))
    const used = new Set([...standOff.matchAll(/<([A-Za-z]+)[\s>/]/gu)].map((match) => match[1]))
    assert.deepEqual([...used].filter((name) => !['standOff', 'listPerson', 'listPlace', 'listEvent', 'listOrg', 'person', 'place', 'event', 'org', 'persName', 'placeName', 'eventName', 'orgName', 'idno', 'location', 'geo', 'note', 'listRef', 'ptr'].includes(name)), [])
    // Licence and credit: the pack's licence, its rights and attribution, the credit of every data source.
    assert.ok(tei.includes('<licence target="https://creativecommons.org/publicdomain/zero/1.0/">CC0-1.0</licence>'))
    assert.ok(tei.includes(`<p>${escaped(pin.rights)}</p>`) && tei.includes(`<p>${escaped(pin.attribution)}</p>`))
    for (const source of pack.data) assert.ok(tei.includes(`<note type="attribution">${escaped(source.attribution)}</note>`))

    // Every place is in the LPF file, with its point and certainty, and its feature is the TEI entry.
    const collection = JSON.parse(lpfBytes.toString('utf8'))
    assert.deepEqual(validateLpf(collection), [])
    assert.equal(collection.license, pin.license)
    assert.equal(collection.features.length, pack.places.length)
    for (const [index, place] of pack.places.entries()) {
      const feature = collection.features[index]
      assert.equal(feature['@id'], entryUri(WORK_NAMES_RELEASE, workId, place.key))
      assert.ok(ids.includes(xmlIdOf(place.key)))
      assert.deepEqual(feature.names.map((name) => name.toponym), place.matchNames)
      if (place.point) {
        assert.deepEqual(feature.geometry.coordinates, [place.point.lon, place.point.lat])
        assert.equal(feature.geometry.certainty, place.confidence === 'high' ? 'certain' : 'less-certain')
        assert.ok(feature.geometry.citations.length > 0)
      } else assert.equal(feature.geometry, null)
    }

    // Committed TEI and LPF files equal fresh export byte for byte and match pin bytes + SHA-256.
    for (const [kind, name, freshBytes] of [['tei', TEI_FILE(workId), teiBytes], ['lpf', LPF_FILE(workId), lpfBytes]]) {
      const committed = readFileSync(new URL(name, committedFolder))
      assert.ok(committed.equals(freshBytes), `${name} equals a fresh export`)
      assert.deepEqual(pin[kind], { bytes: committed.length, sha256: createHash('sha256').update(committed).digest('hex') }, `${name} matches its pin`)
    }
  }
}
