// The TEI P5 and Linked Places Format files made from each released names pack (M7 requirements 23 to 26):
// every list and field of a pack goes where the mapping puts it, the same pack gives the same bytes, every
// released pack exports to files valid against the pinned official schemas, a broken file fails them, and both
// files carry the pack's licence and the credit of its data sources.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { NAME_PACK_LISTS } from '../server/corpus/work-names.mjs'
import { WORK_NAMES_RELEASE, WORK_NAME_PINS } from '../server/corpus/work-name-pins.mjs'
import {
  LPF_CONTEXT, LPF_FILE, PLACE_TYPE, SETTING_LABEL, TEI_FILE, editionOf, entryUri, exportWorkNamesStandards, keyOfXmlId,
  lpfOf, lpfText, lpfValidator, readPinnedPack, readStandards, teiOf, validateTei, xmlIdOf,
} from '../scripts/data/export-work-names-standards.mjs'

const standards = readStandards()
const validateLpf = lpfValidator(standards)
const RELEASE = 'names-2026-12-15'
const escaped = (value) => value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
const scratch = () => mkdtempSync(join(process.env.MEMEX_STUDY_TEST_SCRATCH ?? tmpdir(), 'standards-'))

// A small pack with every kind of entry and field the format has, in the shape validatePack accepts.
const quality = { method: 'An independent reading of three chapters.', chapters: ['c1', 'c2', 'c3'], reference: { names: 10, recurring: 6 }, coverage: 0.95, correctness: 0.97, checkedEntries: 20 }
const fixturePack = {
  format: 'memex.work-names/2',
  workId: 'fixture-work',
  editionId: 'fixture-edition',
  builder: { id: 'memex-work-names', version: 2 },
  model: { id: 'gemma4:26b-a4b-it-qat', via: 'Memex Node' },
  data: [{ id: 'wikidata', version: 'items as read on or before 2026-12-15', rights: 'CC0 1.0', attribution: 'Wikidata contributors.', url: 'https://www.wikidata.org/' }],
  builtAt: '2026-12-15',
  setting: { startYear: 1830, endYear: 1839 },
  counts: { people: 2, places: 3, events: 1, groups: 1, identified: 3, located: 2 },
  quality,
  people: [
    { key: 'mzilikazi', label: 'Mzilikazi', kind: 'person', matchNames: ['Mzilikazi', 'King Mzilikazi'], units: ['c1/2', 'c5/23'], identity: { qid: 'Q380143' }, confidence: 'high', rule: 'identified in Wikidata' },
    { key: 'd-ª-maría', label: 'D.ª María', kind: 'person', matchNames: ['D.ª María', 'Fish & <Chips>'], units: ['p1/c3/12'], confidence: 'none', rule: 'named in the text' },
  ],
  places: [
    { key: 'kunana', label: 'Kunana', kind: 'place', matchNames: ['Kunana'], units: ['c1/6'], confidence: 'none', rule: 'named in the text' },
    { key: 'basutoland', label: 'Basutoland', kind: 'place', matchNames: ['Basutoland'], units: ['c2/1', 'c3/4'], identity: { qid: 'Q2340665' }, point: { lon: 27.8, lat: -29.5, featureId: 'wikidata:Q2340665', source: 'wikidata' }, confidence: 'medium', rule: 'located in Wikidata' },
    { key: 'france', label: 'France', kind: 'place', matchNames: ['France'], units: ['translators-introduction/34'], identity: { qid: 'Q142' }, point: { lon: 2, lat: 46, featureId: 'wikidata:Q142', source: 'wikidata' }, approximate: true, confidence: 'medium', rule: 'located in Wikidata' },
  ],
  events: [{ key: 'battle-of-vegkop', label: 'Battle of Vegkop', kind: 'event', matchNames: ['Vegkop'], units: ['c9/1'], identity: { qid: 'Q2632547' }, confidence: 'medium', rule: 'identified in Wikidata' }],
  groups: [{ key: 'matebele', label: 'Matebele', kind: 'group', matchNames: ['Mate- bele', 'Matebele'], notNames: ['Queen of the Matebele'], units: ['preface/2'], confidence: 'none', rule: 'named in the text' }],
  removed: [{ label: 'Natives', kind: 'no name' }],
}
const fixturePin = { license: 'CC0-1.0', rights: 'Prepared by Minnex from the text and holds no text of the book; its locations and identities come from Wikidata (CC0 1.0).', attribution: 'People and places: Wikidata contributors.' }
const fixtureEdition = {
  editionId: 'fixture-edition', title: 'Mhudi', author: 'Solomon Tshekisho Plaatje', sourceName: 'English Wikisource', sourceUrl: 'https://en.wikisource.org/wiki/Mhudi',
  version: 'transcription pages at their revisions of 2026-10-31', attribution: 'Mhudi by Sol. T. Plaatje.', language: 'en',
  files: [{ url: 'https://en.wikisource.org/w/index.php?title=Mhudi&oldid=1', bytes: 1234, sha256: 'a'.repeat(64) }],
}

/** The block of lines of one standOff entry, by the pack key. */
function entryBlock(tei, element, key) {
  const start = tei.indexOf(`<${element} xml:id="${escaped(xmlIdOf(key))}">`)
  assert.ok(start >= 0, `${key} is in the TEI file as a ${element}`)
  return tei.slice(start, tei.indexOf(`</${element}>`, start))
}

test('an entry key becomes its xml:id unchanged, or with each character an XML name refuses written as its code point', () => {
  assert.equal(xmlIdOf('kunana'), 'kunana')
  assert.equal(xmlIdOf('josé-maría'), 'josé-maría')
  assert.equal(xmlIdOf('d-ª-maría'), 'd-_aa_-maría')
  assert.equal(xmlIdOf('1808'), '_31_808')
  assert.equal(xmlIdOf('a_b'), 'a_5f_b')
  for (const key of ['kunana', 'd-ª-maría', '1808', 'a_b', 'ō-ʻuhane']) assert.equal(keyOfXmlId(xmlIdOf(key)), key)
})

test('every list and field of a pack goes to its place in the TEI file', () => {
  const tei = teiOf(fixturePack, fixturePin, fixtureEdition, RELEASE)
  // Header: builder, model, ids, release, date, licence, data source, setting, counts, quality, prefix, datum.
  assert.match(tei, /<application ident="memex-work-names" version="2">\s*<label>Minnex names builder, format memex.work-names\/2<\/label>\s*<p>Names read by the model gemma4:26b-a4b-it-qat through Memex Node.<\/p>/u)
  assert.match(tei, /<idno type="workId">fixture-work<\/idno>\s*<idno type="editionId">fixture-edition<\/idno>\s*<idno type="release">names-2026-12-15<\/idno>/u)
  assert.match(tei, /<date when="2026-12-15"\/>/u)
  assert.match(tei, /<licence target="https:\/\/creativecommons.org\/publicdomain\/zero\/1.0\/">CC0-1.0<\/licence>/u)
  assert.ok(tei.includes(`<p>${fixturePin.attribution}</p>`))
  assert.match(tei, /<bibl xml:id="data-wikidata">\s*<title>Wikidata<\/title>\s*<edition>items as read on or before 2026-12-15<\/edition>\s*<ref target="https:\/\/www.wikidata.org\/">/u)
  assert.match(tei, /<note type="attribution">Wikidata contributors.<\/note>/u)
  assert.match(tei, /<bibl xml:id="edition">\s*<title type="main">Mhudi<\/title>\s*<author>Solomon Tshekisho Plaatje<\/author>/u)
  assert.ok(tei.includes(`<idno type="sha256">${'a'.repeat(64)}</idno><measure unit="byte" quantity="1234"/>`))
  assert.match(tei, /<setting><date from="1830" to="1839">/u)
  for (const [unit, quantity] of [['person', 2], ['place', 3], ['event', 1], ['group', 1], ['identified', 3], ['located', 2]]) assert.ok(tei.includes(`<measure unit="${unit}" quantity="${quantity}"/>`), unit)
  assert.ok(tei.includes('<ref cRef="c1"/> <ref cRef="c2"/> <ref cRef="c3"/>'))
  for (const [type, quantity] of [['coverage', 0.95], ['correctness', 0.97], ['checkedEntries', 20], ['referenceNames', 10], ['referenceRecurring', 6]]) assert.ok(tei.includes(`<measure type="${type}" quantity="${quantity}"/>`), type)
  assert.ok(tei.includes('<prefixDef ident="wikidata" matchPattern="(Q\\d+)" replacementPattern="http://www.wikidata.org/entity/$1">'))
  assert.ok(tei.includes('<geoDecl datum="WGS84">'))

  const person = entryBlock(tei, 'person', 'mzilikazi')
  assert.ok(person.includes('<persName type="main" xml:lang="en">Mzilikazi</persName>'))
  assert.ok(person.includes('<persName type="printed" xml:lang="en">King Mzilikazi</persName>'))
  assert.ok(person.includes('<idno type="URI" subtype="wikidata" cert="high">http://www.wikidata.org/entity/Q380143</idno>'))
  assert.ok(person.includes('<note type="rule">identified in Wikidata</note>'))
  assert.ok(person.includes('<ptr cRef="c1/2"/>') && person.includes('<ptr cRef="c5/23"/>'))
  // A form with XML characters is escaped; an entry with no identity has no idno and no cert.
  const unnamed = entryBlock(tei, 'person', 'd-ª-maría')
  assert.ok(unnamed.includes('<persName type="printed" xml:lang="en">Fish &amp; &lt;Chips&gt;</persName>'))
  assert.ok(!unnamed.includes('<idno') && !unnamed.includes('cert='))
  assert.ok(unnamed.includes('<ptr cRef="p1/c3/12"/>'))

  assert.ok(!entryBlock(tei, 'place', 'kunana').includes('<location'))
  const located = entryBlock(tei, 'place', 'basutoland')
  assert.ok(located.includes('<location source="#data-wikidata" corresp="wikidata:Q2340665" cert="medium"><geo>-29.5 27.8</geo></location>'))
  assert.ok(located.indexOf('<location') < located.indexOf('<idno'), 'a place gives its location before its identity')
  const approximate = entryBlock(tei, 'place', 'france')
  assert.ok(approximate.includes('<note>A point in the middle of the country, not a boundary.</note>'))

  const event = entryBlock(tei, 'event', 'battle-of-vegkop')
  assert.ok(event.indexOf('<idno') < event.indexOf('<eventName'), 'an event gives its identity before its name')
  assert.ok(event.includes('<eventName type="printed" xml:lang="en">Vegkop</eventName>'))
  const group = entryBlock(tei, 'org', 'matebele')
  assert.ok(group.includes('<orgName type="printed" xml:lang="en">Mate- bele</orgName>'), 'a printed form stays as printed')
  // notNames and removed are matching rules of Study, not names of an entry: they are not exported.
  assert.ok(!tei.includes('Queen of the Matebele') && !tei.includes('Natives'))
})

test('the places of a pack go to their place in the LPF file, located or not', () => {
  const collection = lpfOf(fixturePack, fixturePin, fixtureEdition, RELEASE)
  assert.equal(collection.type, 'FeatureCollection')
  assert.equal(collection['@context'], LPF_CONTEXT)
  assert.equal(collection.license, 'CC0-1.0')
  assert.equal(collection.attribution, fixturePin.attribution)
  assert.deepEqual(collection.features.map((feature) => feature.properties.title), ['Kunana', 'Basutoland', 'France'])
  const [unlocated, located, approximate] = collection.features
  assert.equal(unlocated.geometry, null)
  assert.equal(unlocated.links, undefined)
  assert.equal(located['@id'], 'https://github.com/minnexapp/study-packs/releases/download/names-2026-12-15/fixture-work.names.tei.xml#basutoland')
  assert.equal(located['@id'], entryUri(RELEASE, 'fixture-work', 'basutoland'))
  assert.deepEqual(located.geometry, { type: 'Point', coordinates: [27.8, -29.5], certainty: 'less-certain', citations: [{ label: 'Wikidata contributors.', '@id': 'https://www.wikidata.org/' }] })
  assert.deepEqual(located.links, [{ type: 'closeMatch', identifier: 'http://www.wikidata.org/entity/Q2340665' }])
  assert.deepEqual(located.types, [{ label: PLACE_TYPE }])
  assert.deepEqual(located.names, [{
    toponym: 'Basutoland', lang: 'en',
    citations: [{ label: 'Mhudi, English Wikisource, transcription pages at their revisions of 2026-10-31', '@id': 'https://en.wikisource.org/wiki/Mhudi' }],
    when: { timespans: [{ start: { in: '1830' }, end: { in: '1839' } }], label: SETTING_LABEL },
  }])
  assert.deepEqual(approximate.descriptions, [{ value: 'A point in the middle of the country, not a boundary.', lang: 'en' }])
  assert.equal(approximate.geometry.certainty, 'less-certain')
  assert.equal(entryUri(RELEASE, 'fixture-work', 'd-ª-maría').endsWith('#d-_aa_-maría'), true)
})

test('the fixture files are valid, and a broken TEI file and a broken LPF file are not', async () => {
  const tei = teiOf(fixturePack, fixturePin, fixtureEdition, RELEASE)
  const collection = lpfOf(fixturePack, fixturePin, fixtureEdition, RELEASE)
  // A place that gives its identity before its name, and a feature with no date at all.
  const brokenTei = tei.replace('<placeName type="main" xml:lang="en">Basutoland</placeName>', '<idno type="x">1</idno><placeName type="main" xml:lang="en">Basutoland</placeName>')
  const brokenLpf = structuredClone(collection)
  for (const name of brokenLpf.features[0].names) delete name.when
  const notXml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader>'
  const verdicts = await validateTei(standards, [{ name: 'fixture', xml: tei }, { name: 'broken', xml: brokenTei }, { name: 'not xml', xml: notXml }])
  assert.deepEqual(verdicts.get('fixture'), [])
  assert.ok(verdicts.get('broken').some((problem) => /placeName/u.test(problem)), verdicts.get('broken').join('\n'))
  assert.ok(verdicts.get('not xml').length > 0)
  assert.deepEqual(validateLpf(collection), [])
  assert.ok(validateLpf(brokenLpf).length > 0)
  const noGeometry = structuredClone(collection)
  delete noGeometry.features[0].geometry
  assert.ok(validateLpf(noGeometry).length > 0)
})

test('the same pack gives the same bytes, as UTF-8 with no byte order mark', () => {
  const once = teiOf(fixturePack, fixturePin, fixtureEdition, RELEASE)
  assert.equal(teiOf(structuredClone(fixturePack), { ...fixturePin }, structuredClone(fixtureEdition), RELEASE), once)
  assert.equal(lpfText(lpfOf(structuredClone(fixturePack), fixturePin, fixtureEdition, RELEASE)), lpfText(lpfOf(fixturePack, fixturePin, fixtureEdition, RELEASE)))
  assert.ok(once.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'))
  assert.ok(!once.includes('\r'))
})

test('a pack the export cannot map stops it: an entry with a count and no paragraphs, a confidence with no form', () => {
  const counted = structuredClone(fixturePack)
  delete counted.places[0].units
  counted.places[0].count = 3
  assert.throws(() => teiOf(counted, fixturePin, fixtureEdition, RELEASE), /gives a count/u)
  const unknown = structuredClone(fixturePack)
  unknown.people[1].confidence = 'low'
  assert.throws(() => lpfOf(unknown, fixturePin, fixtureEdition, RELEASE), /has the confidence low/u)
})

test('a schema file that is not the pinned file stops the export', () => {
  const folder = scratch()
  const source = new URL('../scripts/data/standards/', import.meta.url)
  for (const name of readdirSync(source)) copyFileSync(new URL(name, source), join(folder, name))
  assert.doesNotThrow(() => readStandards(folder))
  writeFileSync(join(folder, 'lpf_v2.0.jsonld'), `${readFileSync(join(folder, 'lpf_v2.0.jsonld'), 'utf8')} `)
  assert.throws(() => readStandards(folder), /lpf_v2.0.jsonld is not the pinned file/u)
})

// Run the full 254-pack schema-validated export once per test file invocation and reuse the
// read-only scratch output across both full-corpus verification tests without skipping any check.
let freshStandardsExportPromise = null
function getFreshStandardsExport() {
  if (!freshStandardsExportPromise) {
    const out = scratch()
    freshStandardsExportPromise = exportWorkNamesStandards({ out }).then((results) => ({ out, results }))
  }
  return freshStandardsExportPromise
}

test('every released pack exports to a TEI file and an LPF file valid against the pinned schemas, the same bytes each time', async () => {
  const { out, results } = await getFreshStandardsExport()
  assert.deepEqual(results.map((result) => result.workId), Object.keys(WORK_NAME_PINS).sort())
  assert.match(WORK_NAMES_RELEASE, /^names-\d{4}-\d{2}-\d{2}$/u)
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
  }
})

test('every released pack has its TEI and LPF file committed next to it, equal to a fresh export byte for byte, and pinned', async () => {
  const folder = new URL('../reviewed-sources/work-names/', import.meta.url)
  const { out } = await getFreshStandardsExport()
  const files = readdirSync(folder).filter((name) => /\.(names\.tei\.xml|places\.lpf\.json)$/u.test(name)).sort()
  const expected = Object.keys(WORK_NAME_PINS).flatMap((workId) => [TEI_FILE(workId), LPF_FILE(workId)]).sort()
  assert.deepEqual(files, expected, 'no pack lacks a file and no file lacks a pack')
  for (const [workId, pin] of Object.entries(WORK_NAME_PINS)) {
    for (const [kind, name] of [['tei', TEI_FILE(workId)], ['lpf', LPF_FILE(workId)]]) {
      const committed = readFileSync(new URL(name, folder))
      assert.ok(committed.equals(readFileSync(join(out, name))), `${name} equals a fresh export`)
      assert.deepEqual(pin[kind], { bytes: committed.length, sha256: createHash('sha256').update(committed).digest('hex') }, `${name} matches its pin`)
    }
  }
})
