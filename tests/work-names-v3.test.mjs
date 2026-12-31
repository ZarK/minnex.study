// Tests for the minnex.work-names/3 format contract, backward compatibility with memex.work-names/2,
// Wikidata P31 spatialRole classification, build-work-names v3 bug fixes, and build-lineage-pack P19/P20.

import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  NAME_PACK_BUILDER_V3,
  NAME_PACK_FORMAT_V2,
  NAME_PACK_FORMAT_V3,
  PERSON_PLACE_RELATION_ROLES,
  RELATION_FRAMES,
  annotateFromPack,
  namePackClaims,
  personPlaceRelationsOf,
  placeClaimsOf,
  readNamePack,
  unprintedForms,
  validatePack,
  withoutExcluded,
  exclusionKey,
} from '../server/corpus/work-names.mjs'
import { lineagePackProblems } from '../server/lineage/lineage-pack.mjs'
import { LineCache } from '../scripts/data/build-cache.mjs'
import { buildPersonRecord, digest as digestLineageEntity } from '../scripts/data/build-lineage-pack.mjs'
import {
  KIND_BATCH,
  KIND_TEXT,
  KIND_WORDS,
  RECORD_BATCH,
  blockedMinerForms,
  buildBatchedChooseRecordQuestion,
  buildBatchedKindQuestion,
  buildChooseRecordQuestion,
  buildKindQuestion,
  buildQualityCheckQuestion,
  buildReadingQuestion,
  buildReferenceQuestion,
  buildUnitLeadIns,
  effectiveMaxTokens,
  formHoldsKeptName,
  isBareCardinalDirection,
  isBareKinshipOrPossessivePersonDescription,
  isBarePossessiveGenericPlaceDescription,
  isPossessiveOrRelationalPersonForm,
  isStandaloneTitleForm,
  mapPlaceSpatialRole,
  narrativeBooksOf,
  openAiChatRequest,
  parseBatchedChooseRecordReply,
  parseBatchedKindReply,
  qualityGateProblems,
  resolveWikidataCacheConfig,
  runBatchedKindDecisions,
  runBatchedRecordChoices,
  selectQualityCheckExcerpts,
  thinkingFlagForEffort,
} from '../scripts/data/build-work-names.mjs'
import { questionKey } from '../server/corpus/name-reading.mjs'
import { classifySpatialRole, isApproximateRole, spatialRoleOfItem, wikidataClient } from '../scripts/data/wikidata-names.mjs'

function sampleV3Pack(overrides = {}) {
  return {
    format: NAME_PACK_FORMAT_V3,
    workId: 'sample-ancient-novel',
    editionId: 'sample-edition-1',
    builder: NAME_PACK_BUILDER_V3,
    model: { id: 'gemma-4-26b-a4b-it', via: 'Minnex Node' },
    data: [
      {
        id: 'wikidata',
        version: 'items as read on or before 2026-12-26',
        rights: 'CC0 1.0',
        attribution: 'Wikidata contributors.',
        url: 'https://www.wikidata.org/',
      },
    ],
    builtAt: '2026-12-26',
    setting: { startYear: -527, endYear: -524 },
    paratextExcluded: true,
    counts: {
      people: 2,
      places: 3,
      events: 0,
      groups: 0,
      identified: 1,
      located: 3,
      relations: 3,
    },
    quality: {
      method: 'three chapters read independently',
      chapters: ['b1/c1', 'b1/c8', 'b2/c16'],
      reference: { names: 20, recurring: 10 },
      coverage: 0.95,
      correctness: 0.98,
      checkedEntries: 15,
    },
    people: [
      {
        key: 'phanes',
        label: 'Phanes',
        matchNames: ['Phanes'],
        units: ['b1/c1/1', 'b1/c1/2'],
        kind: 'person',
        identity: { qid: 'Q1405600' },
        confidence: 'high',
        rule: 'named in the text',
      },
      {
        key: 'amasis',
        label: 'Amasis',
        matchNames: ['Amasis'],
        units: ['b1/c1/2'],
        kind: 'person',
        confidence: 'none',
        rule: 'named in the text',
      },
    ],
    places: [
      {
        key: 'sais',
        label: 'Sais',
        matchNames: ['Sais'],
        units: ['b1/c1/1'],
        kind: 'place',
        identity: { qid: 'Q381038' },
        point: { lon: 30.77, lat: 30.96, featureId: 'wikidata:Q381038', source: 'wikidata' },
        spatialRole: 'site',
        confidence: 'medium',
        rule: 'located via Wikidata',
      },
      {
        key: 'nile',
        label: 'Nile',
        matchNames: ['Nile'],
        units: ['b1/c1/1', 'b1/c1/2'],
        kind: 'place',
        identity: { qid: 'Q3392' },
        point: { lon: 31.25, lat: 30.05, featureId: 'wikidata:Q3392', source: 'wikidata' },
        spatialRole: 'river',
        approximate: true,
        confidence: 'medium',
        rule: 'located via Wikidata',
      },
      {
        key: 'egypt',
        label: 'Egypt',
        matchNames: ['Egypt'],
        units: ['b1/c1/2'],
        kind: 'place',
        identity: { qid: 'Q79' },
        point: { lon: 29, lat: 27, featureId: 'wikidata:Q79', source: 'wikidata' },
        spatialRole: 'country',
        approximate: true,
        confidence: 'medium',
        rule: 'located via Wikidata',
      },
    ],
    events: [],
    groups: [],
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', sentence: 0, role: 'located-at', confidence: 'high', start: 0, end: 22 },
      { person: 'phanes', place: 'nile', unit: 'b1/c1/1', sentence: 1, role: 'travels-to', confidence: 'medium', start: 24, end: 52 },
      { person: 'amasis', place: 'egypt', unit: 'b1/c1/2', sentence: 0, role: 'origin-of', confidence: 'high', start: 0, end: 25 },
    ],
    removed: [{ label: 'Spartan', kind: 'a title on its own' }],
    ...overrides,
  }
}

test('validatePack and readNamePack accept v2, minnex.work-names/3, and memex.work-names/3 while rejecting v1 and malformed fields', () => {
  const v3 = sampleV3Pack()
  assert.deepEqual(validatePack(v3), [])
  assert.equal(readNamePack(Buffer.from(JSON.stringify(v3))).format, NAME_PACK_FORMAT_V3)

  const v3Alias = sampleV3Pack({ format: 'memex.work-names/3' })
  assert.deepEqual(validatePack(v3Alias), [])

  const v2 = sampleV3Pack({ format: NAME_PACK_FORMAT_V2 })
  delete v2.relations
  delete v2.counts.relations
  delete v2.paratextExcluded
  for (const place of v2.places) { delete place.spatialRole; delete place.approximate }
  assert.deepEqual(validatePack(v2), [])

  assert.deepEqual(validatePack(sampleV3Pack({ format: 'memex.work-names/1' })), ['format memex.work-names/1'])
  assert.ok(validatePack(sampleV3Pack({ paratextExcluded: 'yes' })).includes('paratextExcluded is not a boolean'))
})

test('validatePack enforces strict v3 relation and copyright rules (numeric sentence index ok, prose text forbidden)', () => {
  const withTextSentence = sampleV3Pack()
  withTextSentence.relations[0].sentence = 'Phanes dwelt in Sais.'
  const textProblems = validatePack(withTextSentence)
  assert.ok(textProblems.some((problem) => /holds text from the book/u.test(problem)), textProblems.join('; '))
  assert.ok(textProblems.some((problem) => /sentence index that is not a whole number/u.test(problem)))

  const withQuote = sampleV3Pack()
  withQuote.relations[0].quote = 'Phanes dwelt in Sais.'
  assert.ok(validatePack(withQuote).some((problem) => /pack\.relations\[0\]\.quote holds text from the book/u.test(problem)))

  const broken = sampleV3Pack()
  broken.relations = [
    { person: 'nobody', place: 'nowhere', unit: 'b1/c1/1', sentence: -1, role: 'teleports-to', confidence: 'sure', start: 20, end: 10 },
  ]
  broken.counts.relations = 2
  const problems = validatePack(broken)
  assert.ok(problems.some((p) => /unknown person nobody/u.test(p)))
  assert.ok(problems.some((p) => /unknown place nowhere/u.test(p)))
  assert.ok(problems.some((p) => /unknown role teleports-to/u.test(p)))
  assert.ok(problems.some((p) => /unknown confidence sure/u.test(p)))
  assert.ok(problems.some((p) => /sentence index that is not a whole number/u.test(p)))
  assert.ok(problems.some((p) => /end offset before its start/u.test(p)))
  assert.ok(problems.includes('counts.relations is not the number of relations'))
})

test('validatePack validates spatialRole and approximate on places and rejects them on non-places', () => {
  const badRole = sampleV3Pack()
  badRole.places[0].spatialRole = 'galaxy'
  assert.ok(validatePack(badRole).some((p) => /unknown spatialRole galaxy/u.test(p)))

  const wrongKind = sampleV3Pack()
  wrongKind.people[0].spatialRole = 'site'
  wrongKind.people[0].approximate = true
  const problems = validatePack(wrongKind)
  assert.ok(problems.some((p) => /people\[0\] has spatialRole on a person/u.test(p)))
  assert.ok(problems.some((p) => /people\[0\] has approximate on a person/u.test(p)))
})

test('placeClaimsOf and namePackClaims forward spatialRole, approximate, paratextExcluded, and exclusion-filtered relations', () => {
  const pack = sampleV3Pack()
  const claims = namePackClaims(pack)
  assert.equal(claims.paratextExcluded, true)
  assert.equal(claims.relations.length, 3)

  const sais = claims.places.find((p) => p.key === 'sais')
  assert.equal(sais.spatialRole, 'site')
  assert.equal(sais.approximate, undefined)
  assert.equal(sais.note, undefined)

  const nile = claims.places.find((p) => p.key === 'nile')
  assert.equal(nile.spatialRole, 'river')
  assert.equal(nile.approximate, true)
  assert.match(nile.note, /river/u)

  const egypt = claims.places.find((p) => p.key === 'egypt')
  assert.equal(egypt.spatialRole, 'country')
  assert.equal(egypt.approximate, true)
  assert.equal(egypt.note, 'A point in the middle of the country, not a boundary.')

  // placeClaimsOf automatically sets approximate: true when spatialRole !== 'site' even if approximate was omitted.
  const [islandClaim] = placeClaimsOf({ places: [{ key: 'crete', label: 'Crete', spatialRole: 'island' }] })
  assert.equal(islandClaim.spatialRole, 'island')
  assert.equal(islandClaim.approximate, true)
  assert.match(islandClaim.note, /island/u)

  // withoutExcluded drops relations pointing to excluded people or places.
  const pruned = withoutExcluded(pack, new Set([exclusionKey(pack.workId, 'Amasis')]))
  assert.equal(pruned.people.length, 1)
  assert.equal(pruned.relations.length, 2)
  assert.ok(pruned.relations.every((rel) => rel.person === 'phanes'))
})

test('personPlaceRelationsOf indexes relations by person, unit, and (person, place, unit) with role precedence', () => {
  const pack = sampleV3Pack()
  // Add a weaker duplicate relation for the same (person, place, unit) to check precedence.
  pack.relations.push({ person: 'phanes', place: 'nile', unit: 'b1/c1/1', sentence: 2, role: 'mentioned-with', confidence: 'high' })
  pack.counts.relations = pack.relations.length

  const index = personPlaceRelationsOf(pack)
  assert.equal(index.relations.length, 4)
  assert.equal([...index].length, 4)
  assert.equal(index.forPerson('phanes').length, 3)
  assert.equal(index.forUnit('b1/c1/1').length, 3)
  assert.equal(index.forUnit('b1/c1/2').length, 1)
  // travels-to beats mentioned-with for the same (person, place, unit).
  assert.equal(index.find('phanes', 'nile', 'b1/c1/1')?.role, 'travels-to')
  assert.equal(index.find('amasis', 'egypt', 'b1/c1/2')?.role, 'origin-of')
  assert.equal(index.find('phanes', 'egypt', 'b1/c1/1'), null)

  // Works transparently on annotated parsed.namePack and safely on v2 / null.
  const parsed = annotateFromPack({
    edition: {},
    books: [{ slug: 'b1/c1', units: [{ unit: '1', text: 'Phanes stood in Sais beside the Nile.' }, { unit: '2', text: 'Amasis ruled Egypt near the Nile.' }] }],
  }, pack, pack.editionId)
  assert.equal(personPlaceRelationsOf(parsed.namePack).find('phanes', 'sais', 'b1/c1/1')?.role, 'located-at')
  assert.deepEqual(personPlaceRelationsOf(null).relations, [])
  assert.equal(personPlaceRelationsOf({ format: NAME_PACK_FORMAT_V2 }).find('phanes', 'sais', 'b1/c1/1'), null)
})

test('unprintedForms includes footnotes only for legacy v2 packs and enforces non-paratext unit.text for v3', () => {
  const books = [
    { slug: 'preface', paratext: true, units: [{ unit: '1', text: 'Georg Ebers wrote this preface.' }] },
    { slug: 'b1/c1', units: [{ unit: '1', text: 'Phanes stood in Sais.', footnotes: ['See Herodotus, Book II.'] }] },
  ]
  const legacyV2 = {
    format: NAME_PACK_FORMAT_V2,
    people: [{ key: 'herodotus', matchNames: ['Herodotus'] }, { key: 'ebers', matchNames: ['Georg Ebers'] }],
    places: [], events: [], groups: [],
  }
  assert.deepEqual(unprintedForms(legacyV2, books), [], 'legacy v2 accepts forms lifted into footnotes and prefaces')

  const strictV3 = {
    format: NAME_PACK_FORMAT_V3,
    paratextExcluded: true,
    people: [{ key: 'phanes', matchNames: ['Phanes'] }, { key: 'herodotus', matchNames: ['Herodotus'] }, { key: 'ebers', matchNames: ['Georg Ebers'] }],
    places: [], events: [], groups: [],
  }
  assert.deepEqual(
    unprintedForms(strictV3, books).map((m) => m.key).sort(),
    ['ebers', 'herodotus'],
    'v3 rejects forms that only appear in paratext divisions or footnotes',
  )

  // Synthetic subset without format (used by work-name-packs.test.mjs) checks unit.text only.
  const synthetic = { people: [{ key: 'herodotus', matchNames: ['Herodotus'] }], places: [], events: [], groups: [] }
  assert.deepEqual(unprintedForms(synthetic, books), [{ key: 'herodotus', form: 'Herodotus' }])
})

test('Wikidata P31 spatialRole classifies rivers, seas, countries, islands, regions, and sites accurately', async () => {
  assert.equal(classifySpatialRole(['Q4022']), 'river')
  assert.equal(classifySpatialRole(['Q165']), 'sea')
  assert.equal(classifySpatialRole(['Q3624078', 'Q6256']), 'country')
  assert.equal(classifySpatialRole(['Q23442', 'Q207299']), 'island', 'Crete island takes precedence over admin region')
  assert.equal(classifySpatialRole(['Q1620908']), 'region')
  assert.equal(classifySpatialRole(['Q515', 'Q10864048']), 'site', 'city that is also a 1st-level division remains a site')
  assert.equal(isApproximateRole('site'), false)
  for (const role of ['river', 'sea', 'country', 'island', 'region']) assert.equal(isApproximateRole(role), true, role)

  // Verify wikidataClient().places() attaches spatialRole + approximate from live P31 claims.
  const dir = mkdtempSync(join(tmpdir(), 'wd-spatial-'))
  try {
    const mockFetch = async (url) => {
      if (String(url).includes('sparql')) {
        return new Response(JSON.stringify({
          results: {
            bindings: [
              { name: { value: 'Nile' }, item: { value: 'http://www.wikidata.org/entity/Q3392' }, links: { value: '180' } },
              { name: { value: 'Sais' }, item: { value: 'http://www.wikidata.org/entity/Q381038' }, links: { value: '50' } },
            ],
          },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        entities: {
          Q3392: {
            labels: { en: { value: 'Nile' } },
            descriptions: { en: { value: 'major north-flowing river in northeastern Africa' } },
            sitelinks: { enwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q4022' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 32.5, latitude: 15.64 } } } }],
            },
          },
          Q381038: {
            labels: { en: { value: 'Sais' } },
            descriptions: { en: { value: 'ancient Egyptian city' } },
            sitelinks: { enwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q15661340' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 30.77, latitude: 30.96 } } } }],
            },
          },
        },
      }), { status: 200 })
    }
    const client = wikidataClient({ cache: new LineCache(join(dir, 'wd.jsonl')), pause: 0, fetchImplementation: mockFetch, sleep: async () => {} })
    const found = await client.places(['Nile', 'Sais'], ['en'], { startYear: -527, endYear: -524 })
    const nile = found.find((item) => item.qid === 'Q3392')
    const sais = found.find((item) => item.qid === 'Q381038')
    assert.equal(nile.spatialRole, 'river')
    assert.equal(nile.approximate, true)
    assert.equal(sais.spatialRole, 'site')
    assert.equal(sais.approximate, false)
    // Older cached items without precomputed spatialRole still classify cleanly via spatialRoleOfItem.
    assert.equal(spatialRoleOfItem({ classes: ['Q34876'] }), 'region')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('build-work-names v3 fixes: demonym resurrection blocked, paratext skipped, effort low on mined candidates', () => {
  const entries = [
    { label: 'Phanes', forms: ['Phanes'], kind: 'person' },
    { label: 'Spartan', forms: [], dropped: ['Spartan'], kind: 'a title on its own' },
    { label: 'Athenian', forms: [], dropped: ['Athenian'], kind: 'a title on its own' },
    { label: 'Catherine', forms: ['Catherine'], notNames: ['Catherine Hospital'], kind: 'person' },
    { label: 'Colonel', forms: [], dropped: ['Colonel'], kind: 'a title written before names' },
  ]
  const blocked = blockedMinerForms(entries)
  for (const form of ['Phanes', 'Spartan', 'Athenian', 'Catherine', 'Catherine Hospital', 'Colonel']) {
    assert.ok(blocked.has(form), `${form} must be blocked from capital-letter resurrection`)
  }

  const books = [
    { slug: 'preface-to-the-second-german-edition', title: 'Preface to the Second German Edition', paratext: true, units: [{ unit: '1', text: 'Georg Ebers' }] },
    { slug: 'introduction', title: 'Introduction', units: [{ unit: '1', text: 'Translator intro' }] },
    { slug: 'b1/c1', title: 'Chapter 1', units: [{ unit: '1', text: 'Phanes arrived in Sais.' }] },
  ]
  assert.deepEqual(narrativeBooksOf(books).map((b) => b.slug), ['b1/c1'])

  assert.equal(mapPlaceSpatialRole({ key: 'country:egypt', detail: 'Country · Egypt' }), 'country')
  assert.equal(mapPlaceSpatialRole({ key: 'region:ionia', detail: 'Region · Greece' }), 'region')
  assert.equal(mapPlaceSpatialRole({ key: 'settlement:reba:sais', detail: 'City · Egypt' }), 'site')

  const src = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  assert.match(src, /kindOf\(candidate\.form,\s*\[candidate\.form\],\s*'low'\)/u)
  assert.match(src, /NAME_PACK_FORMAT_V3/u)
  assert.match(src, /paratextExcluded:\s*true/u)
  assert.match(src, /--no-relations/u)
})

test('build-lineage-pack captures P19 birthplace and P20 deathplace cleanly with schemaVersion 1 compatibility', () => {
  const cambyses = digestLineageEntity({
    lastrevid: 123456,
    labels: { en: { value: 'Cambyses II' } },
    sitelinks: { enwiki: { title: 'Cambyses II' } },
    claims: {
      P31: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
      P569: [{ rank: 'normal', mainsnak: { datavalue: { value: { time: '-0550-00-00T00:00:00Z', precision: 9 } } } }],
      P570: [{ rank: 'normal', mainsnak: { datavalue: { value: { time: '-0522-00-00T00:00:00Z', precision: 9 } } } }],
      P19: [
        { rank: 'deprecated', mainsnak: { datavalue: { value: { id: 'Q999' } } } },
        { rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q180773' } } } },
        { rank: 'preferred', mainsnak: { datavalue: { value: { id: 'Q230025' } } } },
      ],
      P20: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q696193' } } } }],
      P53: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q389688' } } } }],
    },
  })
  assert.equal(cambyses.birthplace, 'Q230025', 'preferred rank P19 wins over normal/deprecated')
  assert.equal(cambyses.deathplace, 'Q696193')

  const pasargadae = digestLineageEntity({
    lastrevid: 654321,
    labels: { en: { value: 'Pasargadae' } },
    claims: {
      P625: [{ rank: 'normal', mainsnak: { datavalue: { value: { longitude: 53.179, latitude: 30.194 } } } }],
    },
  })
  assert.deepEqual(pasargadae.point, [53.179, 30.194])

  const places = {
    Q230025: { label: 'Pasargadae', revision: 654321, point: pasargadae.point },
    Q696193: { label: 'Ecbatana', revision: 654322 },
  }
  const houses = { Q389688: { label: 'Achaemenid dynasty', revision: 111 } }
  const record = buildPersonRecord(cambyses, { houses, places, citizenOf: ['Q389688'] })
  assert.deepEqual(record.birthplace, { id: 'Q230025', label: 'Pasargadae' })
  assert.deepEqual(record.deathplace, { id: 'Q696193', label: 'Ecbatana' })

  const pack = {
    schemaVersion: 1,
    source: 'Wikidata',
    license: 'CC0-1.0',
    builtAt: '2026-12-26T00:00:00.000Z',
    realms: {},
    offices: { Q938153: { label: 'King of Kings', revision: 1, realms: { Q389688: 'office-of-head-of-state' } } },
    houses,
    places,
    people: { Q159607: record },
    tenures: [{ person: 'Q159607', office: 'Q938153', start: { year: -529, precision: 9 }, end: { year: -521, precision: 9 } }],
    edges: [],
  }
  assert.deepEqual(lineagePackProblems(pack), [], 'enriched lineage pack with places/birthplace/deathplace stays 100% schemaVersion 1 compatible')
})

test('validatePack supports P10 directional roles, RELATION_FRAMES, and positive seq while enforcing strict zero-prose rules', () => {
  assert.deepEqual(
    PERSON_PLACE_RELATION_ROLES,
    ['located-at', 'travels-to', 'departed-from', 'arrived-at', 'passes-through', 'origin-of', 'mentioned-with'],
  )
  assert.deepEqual(RELATION_FRAMES, ['current', 'flashback', 'future', 'hypothetical'])

  const rich = sampleV3Pack({
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
      { person: 'phanes', place: 'nile', unit: 'b1/c1/1', role: 'passes-through', frame: 'current', seq: 2, confidence: 'high' },
      { person: 'phanes', place: 'egypt', unit: 'b1/c1/1', role: 'arrived-at', frame: 'current', seq: 3, confidence: 'high' },
      { person: 'amasis', place: 'sais', unit: 'b1/c1/2', role: 'located-at', frame: 'flashback', seq: 1, confidence: 'medium' },
      { person: 'amasis', place: 'egypt', unit: 'b1/c1/2', role: 'origin-of', frame: 'current', seq: 2, confidence: 'high' },
    ],
  })
  rich.counts.relations = rich.relations.length
  assert.deepEqual(validatePack(rich), [])

  // Rejects invalid frame, non-positive / non-integer seq, and prose text fields.
  const invalid = sampleV3Pack({
    relations: [
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', role: 'departed-from', frame: 'dream', seq: 0, confidence: 'high' },
      { person: 'phanes', place: 'nile', unit: 'b1/c1/1', role: 'passes-through', frame: 'current', seq: 1.5, confidence: 'high' },
      { person: 'phanes', place: 'egypt', unit: 'b1/c1/1', role: 'arrived-at', frame: 'current', seq: 1, text: 'arrived in Egypt' },
    ],
  })
  invalid.counts.relations = invalid.relations.length
  const problems = validatePack(invalid)
  assert.ok(problems.some((p) => /unknown frame dream/u.test(p)), problems.join('; '))
  assert.ok(problems.some((p) => /relations\[0\] has a seq that is not a positive integer/u.test(p)), problems.join('; '))
  assert.ok(problems.some((p) => /relations\[1\] has a seq that is not a positive integer/u.test(p)), problems.join('; '))
  assert.ok(problems.some((p) => /pack\.relations\[2\]\.text holds text from the book/u.test(p)), problems.join('; '))
})

test('personPlaceRelationsOf sorts byPersonUnit / forPersonUnit by seq asc and applies directional & frame precedence', () => {
  const pack = sampleV3Pack({
    relations: [
      // Deliberately inserted out of seq order for the same (person, unit).
      { person: 'phanes', place: 'egypt', unit: 'b1/c1/1', role: 'arrived-at', frame: 'current', seq: 3, confidence: 'high' },
      { person: 'phanes', place: 'nile', unit: 'b1/c1/1', role: 'passes-through', frame: 'current', seq: 2, confidence: 'high' },
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', role: 'departed-from', frame: 'current', seq: 1, confidence: 'high' },
      // Competing roles on the same triple: directional beats travels-to beats located-at beats origin-of beats mentioned-with.
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', role: 'located-at', frame: 'current', seq: 4, confidence: 'high' },
      { person: 'phanes', place: 'sais', unit: 'b1/c1/1', role: 'travels-to', frame: 'current', seq: 5, confidence: 'high' },
      // Active physical current located-at beats future arrived-at on the same triple.
      { person: 'amasis', place: 'sais', unit: 'b1/c1/2', role: 'arrived-at', frame: 'future', seq: 1, confidence: 'high' },
      { person: 'amasis', place: 'sais', unit: 'b1/c1/2', role: 'located-at', frame: 'current', seq: 2, confidence: 'medium' },
    ],
  })
  pack.counts.relations = pack.relations.length

  const index = personPlaceRelationsOf(pack)
  const legs = index.forPersonUnit('phanes', 'b1/c1/1')
  assert.deepEqual(
    legs.map((r) => [r.seq, r.role, r.place]),
    [
      [1, 'departed-from', 'sais'],
      [2, 'passes-through', 'nile'],
      [3, 'arrived-at', 'egypt'],
      [4, 'located-at', 'sais'],
      [5, 'travels-to', 'sais'],
    ],
  )
  assert.deepEqual(index.byPersonUnit.get('phanes\nb1/c1/1'), legs)
  assert.deepEqual(index.forPersonUnit('phanes', 'b1/c99/1'), [])

  // Directional travel beats travels-to and located-at in find() / byTriple.
  assert.equal(index.find('phanes', 'sais', 'b1/c1/1')?.role, 'departed-from')
  assert.equal(index.byTriple.get('phanes\nsais\nb1/c1/1')?.role, 'departed-from')
  assert.equal(index.find('phanes', 'nile', 'b1/c1/1')?.role, 'passes-through')
  assert.equal(index.find('phanes', 'egypt', 'b1/c1/1')?.role, 'arrived-at')
  // Active current physical presence beats future arrived-at.
  assert.equal(index.find('amasis', 'sais', 'b1/c1/2')?.role, 'located-at')
  assert.equal(index.find('amasis', 'sais', 'b1/c1/2')?.frame, 'current')
})

test('build-work-names openAiChatRequest sends chat_template_kwargs enable_thinking:false on none effort and Stage 5 wires P10', async () => {
  const seenBodies = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seenBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '<think>hidden</think>{"ok":true}' } }] }))
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  try {
    const reply = await openAiChatRequest(baseUrl, {
      model: 'gemma-4-31b-it',
      messages: [{ role: 'user', content: 'Test' }],
      maxTokens: 128,
      effort: 'none',
    })
    assert.equal(reply, '{"ok":true}', 'strips inline <think> blocks cleanly')
    assert.deepEqual(seenBodies[0].chat_template_kwargs, { enable_thinking: false })
    assert.equal(seenBodies[0].reasoning_effort, 'none')

    await openAiChatRequest(baseUrl, {
      model: 'gemma-4-31b-it',
      messages: [{ role: 'user', content: 'Test low' }],
      maxTokens: 128,
      effort: 'low',
    })
    assert.equal(seenBodies[1].reasoning_effort, 'low')
    assert.equal('chat_template_kwargs' in seenBodies[1], false, 'effort:low does not force unconstrained thinking unless requested')

    await openAiChatRequest(baseUrl, {
      model: 'gemma-4-31b-it',
      messages: [{ role: 'user', content: 'Test explicit think' }],
      maxTokens: 128,
      effort: 'low',
      enableThinking: true,
    })
    assert.deepEqual(seenBodies[2].chat_template_kwargs, { enable_thinking: true })
    assert.equal(seenBodies[2].reasoning_effort, 'low')

    await openAiChatRequest(baseUrl, {
      model: 'gemma-4-31b-it',
      messages: [{ role: 'user', content: 'Test explicit no-think on low effort' }],
      maxTokens: 128,
      effort: 'low',
      enableThinking: false,
    })
    assert.deepEqual(seenBodies[3].chat_template_kwargs, { enable_thinking: false })
    assert.equal(seenBodies[3].reasoning_effort, 'none', 'downgrades reasoning_effort so SGLang/TensorFold honor enable_thinking:false')
  } finally {
    await new Promise((done) => server.close(done))
  }

  const src = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  assert.match(src, /extractContextualRelationsWithLlm/u)
  assert.match(src, /relations-p10\.jsonl/u)
  assert.match(src, /enable_thinking/u)
})

test('wikidataClient().people() rejects 0/1-sitelink empty stubs and far-future death dates while keeping notable or described+dated figures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-people-stubs-'))
  try {
    const cache = new LineCache(join(dir, 'wikidata.jsonl'))
    cache.set('label\nperson\nen\nSeth', ['Q55861139', 'Q100001', 'Q100002', 'Q100003'])
    cache.set('label\nperson\nen\nPlutarch', ['Q16737858', 'Q41523'])
    cache.set('label\nperson\nen\nPolydeuces', ['Q21804600', 'Q100004'])
    // Empty 0-sitelink and 1-sitelink stubs from Uarda & Argonautica — MUST be rejected.
    cache.set('item\nQ55861139', { qid: 'Q55861139', classes: ['Q5'], labels: { en: 'Seth' }, descriptions: {}, point: null, country: null, sitelinks: 0 })
    cache.set('item\nQ16737858', { qid: 'Q16737858', classes: ['Q5'], labels: { en: 'Plutarch' }, descriptions: {}, point: null, country: null, sitelinks: 1 })
    cache.set('item\nQ21804600', { qid: 'Q21804600', classes: ['Q5'], labels: { en: 'Polydeuces' }, descriptions: {}, point: null, country: null, sitelinks: 0 })
    // 1-sitelink item with description but NO dates — still rejected.
    cache.set('item\nQ100001', { qid: 'Q100001', classes: ['Q5'], labels: { en: 'Seth' }, descriptions: { en: 'obscure figure' }, point: null, country: null, sitelinks: 1 })
    // Dateless birth with died > setting.endYear + 120 — rejected!
    cache.set('item\nQ100002', { qid: 'Q100002', classes: ['Q5'], labels: { en: 'Seth' }, descriptions: { en: 'modern historian' }, died: 1950, point: null, country: null, sitelinks: 25 })
    // Genuine historical figure with 1 sitelink + description + birth/death date within era — KEPT!
    cache.set('item\nQ100003', { qid: 'Q100003', classes: ['Q5'], labels: { en: 'Seth' }, descriptions: { en: 'Egyptian official' }, died: -1250, point: null, country: null, sitelinks: 1 })
    // Genuine notable historical figure with >= 2 sitelinks (born before endYear) — KEPT!
    cache.set('item\nQ41523', { qid: 'Q41523', classes: ['Q5'], labels: { en: 'Plutarch' }, descriptions: { en: 'Greek biographer' }, born: 46, died: 119, point: null, country: null, sitelinks: 120 })
    // Notable figure with >= 2 sitelinks and no dates — KEPT!
    cache.set('item\nQ100004', { qid: 'Q100004', classes: ['Q5'], labels: { en: 'Polydeuces' }, descriptions: {}, point: null, country: null, sitelinks: 3 })

    const client = wikidataClient({ cache, pause: 0, fetchImplementation: () => { throw new Error('must read warm cache') }, sleep: async () => {} })
    const ancientSetting = { startYear: -1301, endYear: -1280 }
    const sethCandidates = await client.people(['Seth'], ['en'], ancientSetting)
    assert.deepEqual(sethCandidates.map((item) => item.qid), ['Q100003'])

    const polydeucesCandidates = await client.people(['Polydeuces'], ['en'], ancientSetting)
    assert.deepEqual(polydeucesCandidates.map((item) => item.qid), ['Q100004'])

    const plutarchAncient = await client.people(['Plutarch'], ['en'], ancientSetting)
    assert.deepEqual(plutarchAncient.map((item) => item.qid), [], 'Plutarch born 46 CE is after 1280 BCE, and stub Q16737858 is rejected')

    const plutarchRoman = await client.people(['Plutarch'], ['en'], { startYear: 40, endYear: 120 })
    assert.deepEqual(plutarchRoman.map((item) => item.qid), ['Q41523'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('wikidataClient().places() rejects Mars/Moon coordinates and albedo/crater classes from both live API and warm cache while keeping Earth places', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wd-places-mars-'))
  try {
    // 1. Live fetch: Mars globe (Q111), Moon globe (Q405), out-of-range lon (360), Q1051581 albedo feature, Q3240715 impact crater vs valid Earth places.
    const liveFetch = async (url) => {
      if (String(url).includes('sparql')) {
        return new Response(JSON.stringify({
          results: {
            bindings: [
              { name: { value: 'Ortygia' }, item: { value: 'http://www.wikidata.org/entity/Q24064280' }, links: { value: '5' } },
              { name: { value: 'Ortygia' }, item: { value: 'http://www.wikidata.org/entity/Q1137882' }, links: { value: '45' } },
              { name: { value: 'Chersonesus' }, item: { value: 'http://www.wikidata.org/entity/Q24064216' }, links: { value: '5' } },
              { name: { value: 'Chersonesus' }, item: { value: 'http://www.wikidata.org/entity/Q5092507' }, links: { value: '20' } },
              { name: { value: 'Tycho' }, item: { value: 'http://www.wikidata.org/entity/Q633862' }, links: { value: '50' } },
              { name: { value: 'CraterPlace' }, item: { value: 'http://www.wikidata.org/entity/Q999001' }, links: { value: '10' } },
            ],
          },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        entities: {
          // Mars Ortygia: Mars globe Q111 + lon=360 + P31 Q1051581 (albedo feature)
          Q24064280: {
            labels: { en: { value: 'Ortygia' } },
            descriptions: { en: { value: 'albedo feature on Mars' } },
            sitelinks: { enwiki: {}, dewiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q1051581' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 360, latitude: 59.71, globe: 'http://www.wikidata.org/entity/Q111' } } } }],
            },
          },
          // Earth Ortygia (Q2 globe, valid Earth lon/lat)
          Q1137882: {
            labels: { en: { value: 'Ortygia' } },
            descriptions: { en: { value: 'island in Syracuse, Italy' } },
            sitelinks: { enwiki: {}, itwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q23442' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 15.293, latitude: 37.059, globe: 'http://www.wikidata.org/entity/Q2' } } } }],
            },
          },
          // Mars Chersonesus: valid-looking Earth lon/lat range [100, -49.67] but Mars globe Q111 + P31 Q1051581!
          Q24064216: {
            labels: { en: { value: 'Chersonesus' } },
            descriptions: { en: { value: 'albedo feature on Mars' } },
            sitelinks: { enwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q1051581' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 100, latitude: -49.67, globe: 'http://www.wikidata.org/entity/Q111' } } } }],
            },
          },
          // Earth Chersonesus (omitted globe defaults to Earth)
          Q5092507: {
            labels: { en: { value: 'Chersonesus' } },
            descriptions: { en: { value: 'ancient peninsula in Thrace' } },
            sitelinks: { enwiki: {}, elwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q34763' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 26.5, latitude: 40.3 } } } }],
            },
          },
          // Lunar crater (Moon globe Q405)
          Q633862: {
            labels: { en: { value: 'Tycho' } },
            descriptions: { en: { value: 'lunar impact crater' } },
            sitelinks: { enwiki: {}, frwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q1348589' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: -11.22, latitude: -43.31, globe: 'http://www.wikidata.org/entity/Q405' } } } }],
            },
          },
          // Impact crater (P31 Q3240715) even on Earth globe — blocked by NOT_PLACE_CLASSES
          Q999001: {
            labels: { en: { value: 'CraterPlace' } },
            descriptions: { en: { value: 'impact crater' } },
            sitelinks: { enwiki: {} },
            claims: {
              P31: [{ mainsnak: { datavalue: { value: { id: 'Q3240715' } } } }],
              P625: [{ mainsnak: { datavalue: { value: { longitude: 10, latitude: 20, globe: 'http://www.wikidata.org/entity/Q2' } } } }],
            },
          },
        },
      }), { status: 200 })
    }
    const liveCache = new LineCache(join(dir, 'live.jsonl'))
    const liveClient = wikidataClient({ cache: liveCache, pause: 0, fetchImplementation: liveFetch, sleep: async () => {} })
    const livePlaces = await liveClient.places(['Ortygia', 'Chersonesus', 'Tycho', 'CraterPlace'], ['en'], { startYear: -1301, endYear: -1291 }, 10)
    assert.deepEqual(livePlaces.map((item) => item.qid).sort(), ['Q1137882', 'Q5092507'])
    // Also verify items() set point: null for Mars/Moon globes!
    assert.equal(liveCache.get('item\nQ24064280').point, null)
    assert.equal(liveCache.get('item\nQ24064216').point, null)
    assert.equal(liveCache.get('item\nQ633862').point, null)

    // 2. Warm cache with previously cached Mars points (before globe check existed) — MUST still be rejected!
    const warmCache = new LineCache(join(dir, 'warm.jsonl'))
    warmCache.set('label\nplace\nen\nOrtygia', ['Q24064280', 'Q1137882'])
    warmCache.set('label\nplace\nen\nChersonesus', ['Q24064216', 'Q5092507'])
    warmCache.set('item\nQ24064280', { qid: 'Q24064280', classes: ['Q1051581'], labels: { en: 'Ortygia' }, descriptions: {}, point: [360, 59.71], sitelinks: 5 })
    warmCache.set('item\nQ24064216', { qid: 'Q24064216', classes: ['Q1051581'], labels: { en: 'Chersonesus' }, descriptions: {}, point: [100, -49.67], sitelinks: 5 })
    warmCache.set('item\nQ1137882', { qid: 'Q1137882', classes: ['Q23442'], labels: { en: 'Ortygia' }, descriptions: { en: 'island' }, point: [15.293, 37.059], sitelinks: 45 })
    warmCache.set('item\nQ5092507', { qid: 'Q5092507', classes: ['Q34763'], labels: { en: 'Chersonesus' }, descriptions: { en: 'peninsula' }, point: [26.5, 40.3], sitelinks: 20 })
    // Out-of-range cached point even without Q1051581 class
    warmCache.set('label\nplace\nen\nMarsLeak', ['Q999002'])
    warmCache.set('item\nQ999002', { qid: 'Q999002', classes: ['Q82794'], labels: { en: 'MarsLeak' }, descriptions: {}, point: [245.5, 12.0], sitelinks: 8 })

    const warmClient = wikidataClient({ cache: warmCache, pause: 0, fetchImplementation: () => { throw new Error('must read warm cache') }, sleep: async () => {} })
    const warmPlaces = await warmClient.places(['Ortygia', 'Chersonesus', 'MarsLeak'], ['en'], { startYear: -1301, endYear: -1291 }, 10)
    assert.deepEqual(warmPlaces.map((item) => item.qid).sort(), ['Q1137882', 'Q5092507'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('all 4 build-work-names prompts align on deities, collectives, and exclusions, chooseRecord rejects ambiguous homonyms, and Stage 4 fails fast before Stage 5 relations', () => {
  const readingPrompt = buildReadingQuestion('Apollo Ecbasius watched the Argo near the Bistonian shore.', { language: 'English' })
  const kindPrompt = buildKindQuestion('Osiris', ['They prayed to Osiris in the Necropolis.'], { language: 'English' })
  const referencePrompt = buildReferenceQuestion('Paaker’s father prayed to Hathor by the Necropolis.', { language: 'English' })
  const checkPrompt = buildQualityCheckQuestion({
    entry: { label: 'Apollo Ecbasius', matchNames: ['Apollo Ecbasius'], kind: 'person' },
    given: 'Identity or location given: none',
    excerpts: ['They built an altar to Apollo Ecbasius.'],
    language: 'English',
    where: 'Greece and Colchis, -1301–-1291',
  })

  // All 4 prompts must agree explicitly on named deities/mythological figures, cult epithets, landmark complexes, and exclusions.
  for (const [name, prompt] of [['reading', readingPrompt], ['kind', kindPrompt], ['reference', referencePrompt], ['check', checkPrompt]]) {
    assert.match(prompt, /named deity|mythological/iu, `${name} must mention named deities/mythological beings`)
    assert.match(prompt, /Apollo Ecbasius/u, `${name} must cover cult epithets like Apollo Ecbasius`)
    assert.match(prompt, /Jasonian Athena/u, `${name} must cover cult epithets like Jasonian Athena`)
    assert.match(prompt, /Necropolis/u, `${name} must cover landmark complexes like Necropolis`)
    assert.match(prompt, /Bistonian/u, `${name} must exclude place adjectives like Bistonian`)
    assert.match(prompt, /Tritonian/u, `${name} must exclude place adjectives like Tritonian`)
    assert.match(prompt, /Argo/u, `${name} must exclude ships like Argo`)
    assert.match(prompt, /Lernaean hydra/u, `${name} must exclude monsters like Lernaean hydra`)
    assert.match(prompt, /Paaker’s father/u, `${name} must exclude possessive kinship phrases`)
    assert.match(prompt, /Leto’s son/u, `${name} must exclude possessive kinship phrases`)
    assert.match(prompt, /Providence/u, `${name} must distinguish generic monotheistic words for God`)
    assert.match(prompt, /"Fair", "Love", "Sea"/u, `${name} must exclude capitalized poetic common nouns`)
  }
  for (const [name, text] of [['KIND_WORDS', KIND_WORDS], ['KIND_TEXT.group', KIND_TEXT.group], ['check', checkPrompt]]) {
    assert.match(text, /Fates/u, `${name} must include named mythological collectives`)
    assert.match(text, /Thyiades/u, `${name} must include Thyiades`)
  }
  assert.match(readingPrompt, /Tyndareus/u, 'reading prompt forbids merging parent bare name with child patronymic')
  assert.match(kindPrompt, /Tyndareus/u, 'kind prompt forbids merging parent bare name with child patronymic')
  assert.match(referencePrompt, /Tyndareus/u, 'reference prompt forbids merging parent bare name with child patronymic')
  assert.match(checkPrompt, /"right" for person/u)
  assert.match(checkPrompt, /"right" for group/u)
  assert.match(checkPrompt, /Answer with one JSON object only, nothing else: \{"reason": "<brief 5-12 word reason from the excerpts>", "kind": "right" \| "wrong"\}\./u, 'unlinked entries ask for reason + kind only so the model never penalizes missing identity')
  const linkedCheckPrompt = buildQualityCheckQuestion({
    entry: { label: 'Ortygia', matchNames: ['Ortygia'], kind: 'place', point: { featureId: 'wd:Q1' } },
    given: 'Location given: Ortygia, ancient city of Ionia (37.83, 27.34)',
    excerpts: ['They sailed past Ortygia.'],
    language: 'English',
    where: 'Greece and Colchis, -1301–-1291',
  })
  assert.match(linkedCheckPrompt, /Answer with one JSON object only, nothing else: \{"reason": "<brief 5-12 word reason from the excerpts>", "kind": "right" \| "wrong", "identity": "right" \| "wrong"\}\./u, 'linked entries ask for reason + kind + identity')

  // Stage 3 chooseRecord prompt explicitly prefers "none" on missing descriptions, wrong region/era, and child/relative mismatches.
  const choosePerson = buildChooseRecordQuestion({
    entry: { label: 'Tyndareus', forms: ['Tyndareus'] },
    kind: 'person',
    records: [{ id: 'Q21804600', text: 'Polydeuces' }],
    excerpts: ['Polydeuces, son of Tyndareus, stepped forward.'],
    language: 'English',
    where: 'Greece, -1301–-1291',
  })
  assert.match(choosePerson, /lacks a meaningful description or dates/iu)
  assert.match(choosePerson, /Polydeuces ≠ Tyndareus/u)
  assert.match(choosePerson, /Prefer "none" over guessing/iu)

  const choosePlace = buildChooseRecordQuestion({
    entry: { label: 'Chersonesus', forms: ['Chersonesus'] },
    kind: 'place',
    records: [{ id: 'Q1', text: 'Chersonesus, Crimea' }],
    excerpts: ['They sailed past Chersonesus toward the Hellespont.'],
    language: 'English',
    where: 'Greece, -1301–-1291',
  })
  assert.match(choosePlace, /Crimean vs Thracian Chersonesus/u)
  assert.match(choosePlace, /Ionian vs Delian Ortygia/u)
  assert.match(choosePlace, /Prefer "none" over guessing/iu)

  // Stage 4 fail-fast quality gate checks.
  assert.deepEqual(qualityGateProblems({ coverage: 0.9, correctness: 0.95, checkedEntries: 20, reference: { names: 30, recurring: 15 } }), [])
  assert.ok(qualityGateProblems({ coverage: 0.89, correctness: 0.98, checkedEntries: 20, reference: { names: 30, recurring: 15 } }).some((p) => /coverage 0\.89 is below 0\.9/u.test(p)))
  assert.ok(qualityGateProblems({ coverage: 0.95, correctness: 0.94, checkedEntries: 20, reference: { names: 30, recurring: 15 } }).some((p) => /correctness 0\.94 is below 0\.95/u.test(p)))
  assert.ok(qualityGateProblems({ coverage: null, correctness: 0.98, checkedEntries: 20, reference: { names: 30, recurring: 15 } }).length > 0)
  assert.ok(qualityGateProblems({ coverage: 0.95, correctness: null, checkedEntries: 20, reference: { names: 30, recurring: 15 } }).length > 0)

  // Structural ordering check in build-work-names.mjs: Stage 4 quality gate + process.exit(1) MUST appear strictly BEFORE Stage 5 relations!
  const src = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  const stage4End = src.indexOf("stage('quality')")
  const gateCheck = src.indexOf('const gateProblems = qualityGateProblems(')
  const gateExit = src.indexOf('process.exit(1)', gateCheck)
  const stage5Start = src.indexOf('if (withRelations) {')
  const p10Call = src.indexOf('extractContextualRelationsWithLlm(', stage5Start)
  assert.ok(stage4End > 0 && gateCheck > stage4End, 'qualityGateProblems runs right after Stage 4 quality')
  assert.ok(gateExit > gateCheck && gateExit < stage5Start, 'fail-fast process.exit(1) runs strictly BEFORE Stage 5 relations')
  assert.ok(p10Call > stage5Start, 'Stage 5 relations only executes after Stage 4 quality gate passes')
})

test('isPossessiveOrRelationalPersonForm and formHoldsKeptName stop patronymics and derived demonyms from bypassing Stage 2 filters', () => {
  // Possessive and relational patronymic descriptions must be flagged for excerpt verification.
  for (const phrase of [
    'Leto’s son',
    'Aeetes’ son',
    'Paaker’s father',
    "Mena's wife",
    'son of Aeson',
    'Minyan son of Athamas',
    'daughter of Myrmidon',
    'sønn av Harald',
    'fils de Philippe',
  ]) {
    assert.equal(isPossessiveOrRelationalPersonForm(phrase), true, `${phrase} must be flagged as possessive/relational`)
  }
  // Regular personal names, titled names, cult epithets, and elided surnames must NOT be flagged.
  for (const name of [
    'Jason',
    'Lord Nelson',
    'Apollo Ecbasius',
    'Jasonian Athena',
    "O'Brien",
    "d'Artagnan",
    "Jean d'Arc",
    'Luis de Santorcaz',
  ]) {
    assert.equal(isPossessiveOrRelationalPersonForm(name), false, `${name} must not be flagged as possessive/relational`)
  }

  // formHoldsKeptName shields bare title/epithet + kept personal name combinations, never possessives/patronymics.
  assert.equal(formHoldsKeptName('Lord Nelson', ['Nelson'], { unspaced: false, kindGroup: 'person' }), true)
  assert.equal(formHoldsKeptName('Apollo Ecbasius', ['Apollo'], { unspaced: false, kindGroup: 'person' }), true)
  assert.equal(formHoldsKeptName('Pallas Athena', ['Athena'], { unspaced: false, kindGroup: 'person' }), true)
  assert.equal(formHoldsKeptName('Leto’s son', ['Leto'], { unspaced: false, kindGroup: 'person' }), false)
  assert.equal(formHoldsKeptName('Aeetes’ son', ['Aeetes'], { unspaced: false, kindGroup: 'person' }), false)
  assert.equal(formHoldsKeptName('Minyan son of Athamas', ['Athamas'], { unspaced: false, kindGroup: 'person' }), false)
  assert.equal(formHoldsKeptName('Phrygian', ['Phrygia'], { unspaced: false, kindGroup: 'person' }), false, 'substring inside derived word must not match')

  // Non-person forms sorted out by commonWords (derived demonyms, demonym phrases) are never shielded from excerpt judging.
  assert.equal(formHoldsKeptName('Phrygian', ['Phrygia'], { unspaced: false, kindGroup: 'other' }), false)
  assert.equal(formHoldsKeptName('Achaean', ['Achaea'], { unspaced: false, kindGroup: 'other' }), false)
  assert.equal(formHoldsKeptName('Colchian women', ['Colchian'], { unspaced: false, kindGroup: 'other' }), false)
  assert.equal(formHoldsKeptName('Hecate’s temple', ['Hecate'], { unspaced: false, kindGroup: 'other' }), false)

  // Unspaced scripts still shield CJK titled forms that contain a kept multi-character name.
  assert.equal(formHoldsKeptName('丞相曹操', ['曹操'], { unspaced: true, kindGroup: 'person' }), true)
  assert.equal(formHoldsKeptName('曹丞相', ['曹操'], { unspaced: true, kindGroup: 'person' }), false)

  // buildKindQuestion explicitly instructs judging bare place/people adjectives on their own without expanding to surrounding nouns.
  const kindPrompt = buildKindQuestion('Colchian', ['They beheld the Colchian land.'], { language: 'English' })
  assert.match(kindPrompt, /Judge the exact Name printed above on its own/u)
  assert.match(kindPrompt, /"Colchian" in "Colchian land"/u)
  assert.match(kindPrompt, /"Colchian women"/u)
})

test('LineCache tolerates corrupt/partial lines, inherits read-only seedFiles, and incrementally reloads concurrent appends', () => {
  const dir = mkdtempSync(join(tmpdir(), 'line-cache-shared-'))
  try {
    const seedFile = join(dir, 'per-work-wikidata.jsonl')
    const sharedFile = join(dir, 'wikidata-shared.jsonl')

    // Seed file contains valid entries, a corrupt mid-file line, a non-object JSON line, and a partial trailing line.
    writeFileSync(seedFile, [
      JSON.stringify({ key: 'item\nQ220', value: { qid: 'Q220', label: 'Rome (seed)' } }),
      '{corrupt mid-file json',
      '12345',
      '{"noKey": true}',
      JSON.stringify({ key: 'item\nQ1524', value: { qid: 'Q1524', label: 'Athens' } }),
      '{"key":"partial-cut',
    ].join('\n'))

    // Primary shared file overrides Q220 and adds Q79, plus has its own corrupt line and partial tail.
    writeFileSync(sharedFile, [
      JSON.stringify({ key: 'item\nQ220', value: { qid: 'Q220', label: 'Rome (shared)' } }),
      'not json at all',
      JSON.stringify({ key: 'item\nQ79', value: { qid: 'Q79', label: 'Egypt' } }),
      '{"key":"item\\nQ1048","value":',
    ].join('\n'))

    const cache = new LineCache(sharedFile, { seedFiles: [seedFile, join(dir, 'missing-seed.jsonl')] })
    assert.deepEqual(cache.get('item\nQ1524'), { qid: 'Q1524', label: 'Athens' }, 'inherits entries from seedFiles')
    assert.deepEqual(cache.get('item\nQ220'), { qid: 'Q220', label: 'Rome (shared)' }, 'primary file overrides seedFiles')
    assert.deepEqual(cache.get('item\nQ79'), { qid: 'Q79', label: 'Egypt' }, 'loads valid entries past corrupt lines')
    assert.equal(cache.has('partial-cut'), false)
    assert.equal(cache.has('item\nQ1048'), false)

    // Writes go ONLY to primary shared file, never mutating read-only seedFiles.
    const seedBefore = readFileSync(seedFile, 'utf8')
    cache.set('item\nQ517', { qid: 'Q517', label: 'Napoleon' })
    assert.equal(readFileSync(seedFile, 'utf8'), seedBefore, 'seedFiles must remain strictly read-only')
    assert.equal(cache.get('item\nQ517').label, 'Napoleon')

    // Simulate another shard appending complete lines + an in-progress partial write to sharedFile.
    const sharedShard2 = join(dir, 'wikidata-shared-2.jsonl')
    const shardA = new LineCache(sharedShard2)
    shardA.set('k1', 'v1')
    assert.equal(shardA.reloadNewLines(), 1)
    assert.equal(shardA.reloadNewLines(), 0, 'no new bytes -> 0 reloaded')

    // Another shard appends k2 + corrupt line + partial trailing line (unfinished).
    appendFileSync(sharedShard2, `${JSON.stringify({ key: 'k2', value: 'v2' })}\n{broken}\n{"key":"k3","value":`)
    assert.equal(shardA.reloadNewLines(), 1)
    assert.equal(shardA.get('k2'), 'v2')
    assert.equal(shardA.has('k3'), false, 'partial trailing line is ignored until complete')

    // Complete the partial trailing line (as another shard finishing a buffered write) + append k4.
    appendFileSync(sharedShard2, `"v3"}\n${JSON.stringify({ key: 'k4', value: null })}\n`)
    assert.equal(shardA.reloadNewLines(), 2)
    assert.equal(shardA.get('k3'), 'v3')
    assert.equal(shardA.has('k4'), true)
    assert.equal(shardA.get('k4'), null)

    // resolveWikidataCacheConfig defaults to <cacheDir>/wikidata-shared.jsonl and seeds per-work wikidata.jsonl.
    const workCache = join(dir, 'livy')
    const perWorkWd = join(workCache, 'wikidata.jsonl')
    writeFileSync(join(dir, 'placeholder'), '')
    const cfgNoPerWork = resolveWikidataCacheConfig({ cacheDir: dir, workCache })
    assert.equal(cfgNoPerWork.file, join(dir, 'wikidata-shared.jsonl'))
    assert.deepEqual(cfgNoPerWork.seedFiles, [])

    const workCacheWithExisting = join(dir, 'josephus')
    mkdirSync(workCacheWithExisting, { recursive: true })
    writeFileSync(join(workCacheWithExisting, 'wikidata.jsonl'), `${JSON.stringify({ key: 'a', value: 1 })}\n`)
    const cfgWithPerWork = resolveWikidataCacheConfig({ cacheDir: dir, workCache: workCacheWithExisting })
    assert.equal(cfgWithPerWork.file, join(dir, 'wikidata-shared.jsonl'))
    assert.deepEqual(cfgWithPerWork.seedFiles, [join(workCacheWithExisting, 'wikidata.jsonl')])

    const explicitPath = join(dir, 'custom-wd.jsonl')
    const cfgExplicit = resolveWikidataCacheConfig({ cacheDir: dir, workCache: workCacheWithExisting, wikidataCacheOption: explicitPath })
    assert.equal(cfgExplicit.file, explicitPath)
    assert.deepEqual(cfgExplicit.seedFiles, [join(workCacheWithExisting, 'wikidata.jsonl')])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage 2 buildBatchedKindQuestion / parseBatchedKindReply validate batches strictly and trigger single-item fallback on partial/invalid/duplicate items', () => {
  assert.equal(KIND_BATCH, 12)
  const longExcerpt = `${'Before text '.repeat(25)}Colchian land stretched before them${' after text'.repeat(25)}`
  const items = [
    { id: 0, label: 'Caesar', forms: ['Caesar', 'Julius Caesar'], excerpts: ['Caesar crossed the Rubicon.', 'Julius Caesar marched on Rome.', 'The Senate feared Caesar.', 'Extra 4th excerpt omitted.'] },
    { id: 1, label: 'Rome', forms: ['Rome'], excerpts: ['They marched toward Rome at dawn.'] },
    { id: 2, label: 'Colchian', forms: ['Colchian'], excerpts: [longExcerpt] },
    { id: 3, label: 'Argonauts', forms: ['Argonauts'], excerpts: ['The Argonauts rowed past the rocks.'] },
  ]

  const prompt = buildBatchedKindQuestion(items, { language: 'English' })
  assert.match(prompt, /\[0\] Name: Caesar/u)
  assert.match(prompt, /\[1\] Name: Rome/u)
  assert.match(prompt, /\[2\] Name: Colchian/u)
  assert.match(prompt, /\[3\] Name: Argonauts/u)
  assert.equal(prompt.includes('Extra 4th excerpt omitted.'), false, 'batched kind prompt caps excerpts at 3 per item')
  assert.match(prompt, /Colchian land stretched before them/u, 'long excerpt is trimmed centered around the mention')
  const colchianLine = prompt.split('\n').find((line) => line.includes('Colchian land stretched before them'))
  assert.ok(colchianLine && colchianLine.length <= 290, `trimmed excerpt line stays compact, got ${colchianLine?.length}`)

  // 1. Valid complete batch (inside markdown json code fence).
  const validReply = '```json\n' + JSON.stringify({
    results: [
      { id: 0, kind: 'person', full: 'Julius Caesar' },
      { id: 1, kind: 'place', full: 'Rome' },
      { id: 2, kind: 'other', full: '' },
      { id: 3, kind: 'group', full: 'Argonauts' },
    ],
  }) + '\n```'
  const parsedValid = parseBatchedKindReply(validReply, items, { caseless: false })
  assert.equal(parsedValid.size, 4)
  assert.deepEqual(parsedValid.get(0), { kind: 'person', full: 'Julius Caesar' })
  assert.deepEqual(parsedValid.get(1), { kind: 'place', full: 'Rome' })
  assert.deepEqual(parsedValid.get(2), { kind: 'other', full: 'Colchian' }, 'empty full falls back to item.label')
  assert.deepEqual(parsedValid.get(3), { kind: 'group', full: 'Argonauts' })

  // 2. Partial batch + invalid kind + duplicate id + unknown id: only valid unique items are accepted; all others trigger single-entry fallback!
  const mixedReply = JSON.stringify({
    results: [
      { id: 0, kind: 'person', full: 'Julius Caesar' },
      { id: 1, kind: 'city', full: 'Rome' }, // invalid kind (not in person|place|event|group|other) -> reject!
      // id 2 missing -> omitted for fallback!
      { id: 3, kind: 'group', full: 'Argonauts' },
      { id: 3, kind: 'person', full: 'Argonauts' }, // duplicate id -> reject id 3 completely!
      { id: 99, kind: 'place', full: 'Atlantis' }, // unknown id -> ignore!
    ],
  })
  const parsedMixed = parseBatchedKindReply(mixedReply, items, { caseless: false })
  assert.deepEqual([...parsedMixed.keys()], [0], 'only id 0 is unambiguously valid; ids 1, 2, 3 trigger single-item fallback')
  assert.deepEqual(parsedMixed.get(0), { kind: 'person', full: 'Julius Caesar' })

  // 3. Unparseable reply returns empty Map (all items fall back).
  assert.equal(parseBatchedKindReply('not json at all', items).size, 0)
  assert.equal(parseBatchedKindReply('{"results": "oops"}', items).size, 0)
})

test('Stage 3 buildBatchedChooseRecordQuestion / parseBatchedChooseRecordReply reject out-of-allowed-set QIDs, cross-item leaks, and duplicates', () => {
  assert.equal(RECORD_BATCH, 8)
  const items = [
    {
      id: 0,
      entry: { label: 'Caesar', forms: ['Caesar', 'Julius Caesar'] },
      kind: 'person',
      records: [
        { id: 'Q1048', text: 'Julius Caesar, Roman statesman (-100–-44)' },
        { id: 'Q1405', text: 'Augustus, Roman emperor (-63–14)' },
      ],
      excerpts: ['Julius Caesar crossed the Rubicon into Italy.'],
    },
    {
      id: 1,
      entry: { label: 'Rome', forms: ['Rome'] },
      kind: 'place',
      records: [
        { id: 'Q220', text: 'Rome, capital city of Italy (41.90, 12.50)' },
        { id: 'M1', text: 'Rome, City · Italy (41.90, 12.50)' },
      ],
      excerpts: ['All roads led back to Rome.'],
    },
    {
      id: 2,
      entry: { label: 'Chersonesus', forms: ['Chersonesus'] },
      kind: 'place',
      records: [
        { id: 'Q5092507', text: 'Thracian Chersonese, peninsula (40.30, 26.50)' },
      ],
      excerpts: ['They sailed past Chersonesus toward the Hellespont.'],
    },
  ]

  const prompt = buildBatchedChooseRecordQuestion(items, { language: 'English', where: 'Italy and Greece, -100–14' })
  assert.match(prompt, /\[0\] Kind: person \| Name: Caesar \(also printed as Julius Caesar\)/u)
  assert.match(prompt, /Q1048: Julius Caesar/u)
  assert.match(prompt, /\[1\] Kind: place \| Name: Rome/u)
  assert.match(prompt, /M1: Rome, City/u)
  assert.match(prompt, /Prefer "none" over guessing/iu)

  // 1. Valid complete batch accepting QID, map id M1, and 'none'.
  const validReply = JSON.stringify({
    results: [
      { id: 0, record: 'Q1048' },
      { id: 1, record: 'M1' },
      { id: 2, record: 'none' },
    ],
  })
  const parsedValid = parseBatchedChooseRecordReply(validReply, items)
  assert.equal(parsedValid.size, 3)
  assert.equal(parsedValid.get(0), 'Q1048')
  assert.equal(parsedValid.get(1), 'M1')
  assert.equal(parsedValid.get(2), 'none')

  // 2. Out-of-allowed-set QID (hallucinated Q999999 and cross-item Q220 for item 0) + duplicate id -> rejected for fallback!
  const invalidReply = JSON.stringify({
    results: [
      { id: 0, record: 'Q220' }, // Q220 belongs to item 1, NOT item 0 -> MUST reject!
      { id: 1, record: 'Q999999' }, // hallucinated QID not in records -> MUST reject!
      { id: 2, record: 'Q5092507' },
      { id: 2, record: 'none' }, // duplicate id -> MUST reject!
    ],
  })
  const parsedInvalid = parseBatchedChooseRecordReply(invalidReply, items)
  assert.equal(parsedInvalid.size, 0, 'all invalid/cross-item/duplicated answers must be rejected for single-entry fallback')

  // 3. Partial batch keeps valid items and omits missing/invalid ones.
  const partialReply = JSON.stringify({
    results: [
      { id: 0, record: 'Q1048' },
      { id: 1, record: 'Q999999' },
    ],
  })
  const parsedPartial = parseBatchedChooseRecordReply(partialReply, items)
  assert.deepEqual([...parsedPartial.entries()], [[0, 'Q1048']])
})

test('thinkingFlagForEffort and effectiveMaxTokens force enable_thinking:false and skip +3000 inflation unless --enable-thinking is set', () => {
  assert.equal(thinkingFlagForEffort('none', false), false)
  assert.equal(thinkingFlagForEffort('low', false), false)
  assert.equal(thinkingFlagForEffort('none', true), false)
  assert.equal(thinkingFlagForEffort('low', true), true)

  assert.equal(effectiveMaxTokens(220, 'none', false), 220)
  assert.equal(effectiveMaxTokens(220, 'low', false), 220)
  assert.equal(effectiveMaxTokens(220, 'none', true), 220)
  assert.equal(effectiveMaxTokens(220, 'low', true), 3220)

  // Verify atomic .names.json output write (tmp + renameSync) is wired in build-work-names.mjs.
  const src = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  assert.match(src, /const tmpOut = `\$\{out\}\.tmp\.\$\{process\.pid\}`/u)
  assert.match(src, /renameSync\(tmpOut,\s*out\)/u)
})

test('runBatchedKindDecisions and runBatchedRecordChoices hit existing single-entry cache first, persist valid batched results under single-entry keys, and fall back cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'batched-orch-'))
  try {
    const model = 'gemma-4-26b-a4b-it'
    const language = 'English'
    const where = 'Italy, -100–-44'
    const decisionsFile = join(dir, 'decisions.jsonl')
    const decisions = new LineCache(decisionsFile)

    // --- Stage 2: runBatchedKindDecisions ---
    const excerptsByLabel = {
      Caesar: ['Caesar crossed the Rubicon.'],
      Rome: ['Rome stood by the Tiber.'],
      Gaul: ['The legions marched into Gaul.'],
      Colchian: ['They saw the Colchian shore.'],
      Ghost: [],
    }
    // Pre-warm single-entry cache for Caesar (simulating already-cached work).
    const caesarSingleQ = buildKindQuestion('Caesar', excerptsByLabel.Caesar, { language })
    decisions.set(questionKey(model, caesarSingleQ), JSON.stringify({ kind: 'person', full: 'Julius Caesar' }))

    const targets = [
      { label: 'Caesar', forms: ['Caesar'] },
      { label: 'Rome', forms: ['Rome'] },
      { label: 'Gaul', forms: ['Gaul'] },
      { label: 'Colchian', forms: ['Colchian'] },
      { label: 'Ghost', forms: ['Ghost'] },
    ]
    const kindFallbacks = []
    let kindBatchCalls = 0
    const firstKindRun = await runBatchedKindDecisions(targets, {
      getExcerpts: ({ label }) => excerptsByLabel[label],
      decisions,
      model,
      language,
      batchSize: 12,
      askBatch: async () => {
        kindBatchCalls += 1
        // Uncached items are [0: Rome, 1: Gaul, 2: Colchian]. Return valid Rome, invalid kind for Gaul, omit Colchian!
        return JSON.stringify({
          results: [
            { id: 0, kind: 'place', full: 'Rome' },
            { id: 1, kind: 'province', full: 'Gaul' }, // invalid kind -> fallback!
          ],
        })
      },
      fallback: async (target) => {
        kindFallbacks.push(target.label)
        const answer = target.label === 'Gaul' ? { kind: 'place', full: 'Gaul' } : { kind: 'other', full: 'Colchian' }
        const singleQ = buildKindQuestion(target.label, excerptsByLabel[target.label], { language })
        decisions.set(questionKey(model, singleQ), JSON.stringify(answer))
        return answer
      },
    })

    assert.equal(kindBatchCalls, 1)
    assert.deepEqual(kindFallbacks, ['Gaul', 'Colchian'])
    assert.deepEqual(firstKindRun.stats, {
      total: 5,
      cachedHits: 1,
      batchedHits: 1,
      batchCalls: 1,
      fallbackCount: 2,
      noExcerptCount: 1,
    })
    assert.deepEqual(firstKindRun.results, [
      { kind: 'person', full: 'Julius Caesar' },
      { kind: 'place', full: 'Rome' },
      { kind: 'place', full: 'Gaul' },
      { kind: 'other', full: 'Colchian' },
      null,
    ])

    // Reload decisions.jsonl from disk in a fresh LineCache -> 100% cache hit, 0 LLM calls!
    const reloadedDecisions = new LineCache(decisionsFile)
    const secondKindRun = await runBatchedKindDecisions(targets, {
      getExcerpts: ({ label }) => excerptsByLabel[label],
      decisions: reloadedDecisions,
      model,
      language,
      askBatch: async () => { throw new Error('must hit warm single-entry cache') },
      fallback: async () => { throw new Error('must not need fallback when cached') },
    })
    assert.equal(secondKindRun.stats.cachedHits, 4)
    assert.equal(secondKindRun.stats.batchCalls, 0)
    assert.equal(secondKindRun.stats.fallbackCount, 0)
    assert.deepEqual(secondKindRun.results, firstKindRun.results)

    // --- Stage 3: runBatchedRecordChoices ---
    const recordTasks = [
      { entry: { label: 'Caesar', forms: ['Caesar'] }, kind: 'person', records: [{ id: 'Q1048', text: 'Julius Caesar' }] },
      { entry: { label: 'Rome', forms: ['Rome'] }, kind: 'place', records: [{ id: 'Q220', text: 'Rome, Italy' }] },
      { entry: { label: 'Gaul', forms: ['Gaul'] }, kind: 'place', records: [{ id: 'Q38060', text: 'Gaul, region' }] },
    ]
    // Pre-warm single-entry cache for Caesar.
    const caesarRecordQ = buildChooseRecordQuestion({
      entry: recordTasks[0].entry,
      kind: 'person',
      records: recordTasks[0].records,
      excerpts: excerptsByLabel.Caesar,
      language,
      where,
    })
    reloadedDecisions.set(questionKey(model, caesarRecordQ), JSON.stringify({ record: 'Q1048' }))

    const recordFallbacks = []
    let recordBatchCalls = 0
    const firstRecordRun = await runBatchedRecordChoices(recordTasks, {
      getExcerpts: ({ entry }) => excerptsByLabel[entry.label],
      decisions: reloadedDecisions,
      model,
      language,
      where,
      batchSize: 8,
      askBatch: async () => {
        recordBatchCalls += 1
        // Uncached items are [0: Rome, 1: Gaul]. Valid Q220 for Rome; out-of-allowed-set Q9999 for Gaul -> fallback!
        return JSON.stringify({
          results: [
            { id: 0, record: 'Q220' },
            { id: 1, record: 'Q9999' },
          ],
        })
      },
      fallback: async (task) => {
        recordFallbacks.push(task.entry.label)
        const singleQ = buildChooseRecordQuestion({
          entry: task.entry,
          kind: task.kind,
          records: task.records,
          excerpts: excerptsByLabel[task.entry.label],
          language,
          where,
        })
        reloadedDecisions.set(questionKey(model, singleQ), JSON.stringify({ record: 'none' }))
        return null
      },
    })

    assert.equal(recordBatchCalls, 1)
    assert.deepEqual(recordFallbacks, ['Gaul'])
    assert.deepEqual(firstRecordRun.stats, {
      total: 3,
      cachedHits: 1,
      batchedHits: 1,
      batchCalls: 1,
      fallbackCount: 1,
      noExcerptCount: 0,
    })
    assert.equal(firstRecordRun.results[0]?.id, 'Q1048')
    assert.equal(firstRecordRun.results[1]?.id, 'Q220')
    assert.equal(firstRecordRun.results[2], null)

    // Reload from disk again -> 100% cache hit, 0 LLM calls!
    const finalDecisions = new LineCache(decisionsFile)
    const secondRecordRun = await runBatchedRecordChoices(recordTasks, {
      getExcerpts: ({ entry }) => excerptsByLabel[entry.label],
      decisions: finalDecisions,
      model,
      language,
      where,
      askBatch: async () => { throw new Error('must hit warm single-entry cache') },
      fallback: async () => { throw new Error('must not need fallback when cached') },
    })
    assert.equal(secondRecordRun.stats.cachedHits, 3)
    assert.equal(secondRecordRun.stats.batchCalls, 0)
    assert.equal(secondRecordRun.stats.fallbackCount, 0)
    assert.equal(secondRecordRun.results[0]?.id, 'Q1048')
    assert.equal(secondRecordRun.results[1]?.id, 'Q220')
    assert.equal(secondRecordRun.results[2], null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stage 1 reading prompt key is unchanged, blockedMinerForms strips rejected articles, kinship filter catches bare patronymics, and Stage 4 excerpting/policy align', () => {
  // 1. Stage 1 reading.jsonl cache key MUST remain byte-for-byte stable so existing cached passages are never invalidated.
  const stage1Hash = questionKey('gemma-4-26b-a4b-it', buildReadingQuestion('Sample passage.', { language: 'English' }))
  assert.equal(stage1Hash, '302e7ab123bb1c0cba4340e330e0a3912b7dbb7cd0a037cb6e98bcdaed06433a')

  // 2. blockedMinerForms blocks bare "Princess" / "Duke" when "the Princess" / "the Duke" was rejected, while keeping active forms intact.
  const blocked = blockedMinerForms([
    { label: 'the Princess', kind: 'a title on its own', forms: ['the Princess'] },
    { label: 'Arthur', kind: 'person', forms: ['Arthur'], dropped: ['the Duke'] },
  ])
  assert.equal(blocked.has('the Princess'), true)
  assert.equal(blocked.has('Princess'), true)
  assert.equal(blocked.has('the Duke'), true)
  assert.equal(blocked.has('Duke'), true)
  assert.equal(blocked.has('Arthur'), true)

  // 3. isBareKinshipOrPossessivePersonDescription catches bare patronymic/kinship descriptions while preserving real names.
  for (const bare of [
    "Achilles' son",
    "Tydeus' son",
    "Arjuna's son",
    "Virata's daughter",
    "Phalguni's son",
    'Lemminkainen’s mother',
    "Cronos' Son",
    "Ares' child",
    "Atreus' sons",
    "Achilles' self",
    'son of Aeson',
  ]) {
    assert.equal(isBareKinshipOrPossessivePersonDescription(bare), true, `${bare} must be dropped as bare kinship description`)
  }
  for (const realName of [
    'Owain the son of Urien',
    "O'Brien",
    "d'Artagnan",
    'Apollo Ecbasius',
    'King Monmouth',
    "St. Paul's Cathedral",
  ]) {
    assert.equal(isBareKinshipOrPossessivePersonDescription(realName), false, `${realName} must be preserved`)
  }

  // 3b. Possessive generic place descriptions ("Dooty’s house", "Achilles' tomb", "Arthur’s Court") and bare standalone titles ("King", "the Duke").
  for (const genericPlace of ['Dooty’s house', "Dooty's house", "Achilles' tomb", 'Arthur’s Court', "Caesar's camp", "King's palace"]) {
    assert.equal(isBarePossessiveGenericPlaceDescription(genericPlace), true, `${genericPlace} must be flagged as possessive generic place`)
  }
  for (const properLandmark of ["St. Paul's Cathedral", "St. Mary's Abbey", "King's College", 'Mount Zion']) {
    assert.equal(isBarePossessiveGenericPlaceDescription(properLandmark), false, `${properLandmark} must be preserved`)
  }
  const sampleBookText = 'The king spoke to the duke. Master Hatch rode past King Harry.'
  assert.equal(isStandaloneTitleForm('King', { titles: new Set(['Master']), fullText: sampleBookText }), true)
  assert.equal(isStandaloneTitleForm('the Duke', { titles: new Set(['Master']), fullText: sampleBookText }), true)
  assert.equal(isStandaloneTitleForm('Master', { titles: new Set(['Master']), fullText: sampleBookText }), true)
  assert.equal(isStandaloneTitleForm('King Harry', { titles: new Set(['Master']), fullText: sampleBookText }), false)
  assert.equal(isStandaloneTitleForm('Mungo Park', { titles: new Set(['Master']), fullText: sampleBookText }), false)
  assert.equal(isStandaloneTitleForm('Emperor', { titles: new Set(), fullText: 'Only Augustus ruled here.' }), false, 'requires lowercase evidence or book title when absent from text')
  const droppedTitles = new Set(['lama', 'grand khan', 'living buddha'])
  assert.equal(isStandaloneTitleForm('Lama', { droppedTitles, fullText: '' }), true)
  assert.equal(isStandaloneTitleForm('the Grand Khan', { droppedTitles, fullText: '' }), true)
  assert.equal(isStandaloneTitleForm('Kublai Khan', { droppedTitles, fullText: '' }), false)
  for (const dir of ['East', 'West', 'the North', 'North-East', 'southwest']) {
    assert.equal(isBareCardinalDirection(dir), true, `${dir} must be flagged as bare cardinal direction`)
  }
  for (const realPlace of ['Eastern Europe', 'Westminster', 'North Sea', 'South America']) {
    assert.equal(isBareCardinalDirection(realPlace), false, `${realPlace} must be preserved`)
  }

  // 4. selectQualityCheckExcerpts masks other entries' longer forms and combines measured-chapter + book-wide spread excerpts.
  const unitByAddress = new Map([
    ['c1/1', 'They rode to Bethlen Castle at dusk and told Bethlen to guard the gate.'],
    ['c1/2', 'The messenger reached Bethlen Castle before midnight.'],
    ['c5/1', 'Alexius spoke with Bethlen in the council chamber.'],
    ['c9/1', 'Bethlen drew his sword and addressed the nobles.'],
    ['c12/1', 'At dawn Bethlen departed for the hills.'],
  ])
  const selected = selectQualityCheckExcerpts(
    { label: 'Bethlen', matchNames: ['Bethlen'], units: ['c1/1', 'c5/1', 'c9/1', 'c12/1'] },
    { chapterSlugs: ['c1'], otherPackForms: ['Bethlen Castle', 'Alexius Bethlen'], unitByAddress, limit: 4 },
  )
  assert.equal(selected.length, 4)
  assert.ok(selected[0].includes('told Bethlen to guard'), 'takes attested chapter excerpt without matching Bethlen Castle')
  assert.ok(selected.some((ex) => ex.includes('council chamber')), 'includes book-wide spread context')
  assert.equal(selected.some((ex) => ex.includes('reached Bethlen Castle')), false, 'never picks unit matched only by longer entry')

  // 4b. buildUnitLeadIns attaches colon-terminated catalogue/gazetteer headings (including elliptical sub-headings)
  // to list units without touching regular prose units.
  const gazetteerUnits = [
    { book: 'b4', address: 'b4/17', text: 'Normal prose sentence ending with a period.' },
    { book: 'b4', address: 'b4/18', text: 'The following new forts were built in Dardania:' },
    { book: 'b4', address: 'b4/19', text: 'Laberium, Castimum, Alistrus, Irene, Bacusta.' },
    { book: 'b4', address: 'b4/20', text: 'These were rebuilt:' },
    { book: 'b4', address: 'b4/21', text: 'Arcunes, Ardia, Barachthestes.' },
    { book: 'b5', address: 'b5/1', text: 'Next chapter starts fresh.' },
  ]
  const gazetteerLeadIns = buildUnitLeadIns(gazetteerUnits)
  assert.equal(gazetteerLeadIns.has('b4/17'), false)
  assert.equal(gazetteerLeadIns.get('b4/19'), 'The following new forts were built in Dardania:')
  assert.equal(gazetteerLeadIns.get('b4/21'), 'The following new forts were built in Dardania: These were rebuilt:')
  assert.equal(gazetteerLeadIns.has('b5/1'), false)
  const gazetteerExcerpts = selectQualityCheckExcerpts(
    { label: 'Barachthestes', matchNames: ['Barachthestes'], units: ['b4/21'] },
    {
      chapterSlugs: ['b4'],
      otherPackForms: ['Arcunes', 'Ardia'],
      unitByAddress: new Map(gazetteerUnits.map((u) => [u.address, u.text])),
      unitLeadIns: gazetteerLeadIns,
      limit: 2,
    },
  )
  assert.equal(gazetteerExcerpts.length, 1)
  assert.match(gazetteerExcerpts[0], /^The following new forts were built in Dardania: These were rebuilt:.*Barachthestes/)

  // 5. Stage 2/3/4 prompts align on attributive places, cited authors, events, realms, singular demonyms, and multi-person given names.
  const checkPrompt = buildQualityCheckQuestion({
    entry: { label: 'Somersetshire', matchNames: ['Somersetshire'], kind: 'place', point: { featureId: 'wd:Q23157' } },
    given: 'Location given: Somerset, county of England (51.15, -2.88)',
    excerpts: ['Fresh in the minds of Somersetshire folk.'],
    language: 'English',
    where: 'England, 1685–1685',
  })
  assert.match(checkPrompt, /Somersetshire folk/u)
  assert.match(checkPrompt, /Baronius' Universal Chronicle/u)
  assert.match(checkPrompt, /the Thing/u)
  assert.match(checkPrompt, /Holmgang/u)
  assert.match(checkPrompt, /Elysium/u)
  assert.match(checkPrompt, /Paradise/u)
  assert.match(checkPrompt, /Christianity/u)
  assert.match(checkPrompt, /East India Company/u)
  assert.match(checkPrompt, /conflate multiple distinct individuals/u)

  const choosePerson = buildChooseRecordQuestion({
    entry: { label: 'Alexander', forms: ['Alexander'] },
    kind: 'person',
    records: [{ id: 'Q2525263', text: 'Alexander, son of Herod' }],
    excerpts: ['Alexander Janneus reigned; later Alexander the Jew spoke.'],
    language: 'English',
    where: 'Judea, -170–74',
  })
  assert.match(choosePerson, /more than one different person sharing that name/u)

  const refPrompt = buildReferenceQuestion('Arthur sat in the Castle in the North.', { language: 'English' })
  assert.match(refPrompt, /"Castle"/u)
  assert.match(refPrompt, /"the North"/u)
  assert.match(refPrompt, /Achilles' son/u)
})
