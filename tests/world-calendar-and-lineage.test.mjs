// Comprehensive unit & integration tests for:
// 1. Declarative multi-era WorldCalendar (server + TypeScript mirror + Earth calendar.mjs compat)
// 2. Canonical <authority>:<id> entity IDs & minnex.work-names/4 runtime validation/normalization
// 3. World-scoped LineageService (minnex.study-lineage/1 discovery, normalization, isolation,
//    canonical wikidata:Q... <-> Q... equivalence, and multi-generation queries)

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  EARTH_WORLD_CALENDAR,
  WorldCalendar,
  createWorldCalendar,
  formatWorldSpan,
  formatWorldTick,
  parseWorldTickInput,
} from '../server/atlas/world/world-calendar.mjs'
import {
  formatInternalYear,
  formatInternalYearSpan,
  internalYearFromBce,
  internalYearFromCe,
  parseHistoricalYearInput,
} from '../server/atlas/world/calendar.mjs'
import {
  EARTH_WORLD_CALENDAR as CLIENT_EARTH_CALENDAR,
  createWorldCalendar as createClientWorldCalendar,
} from '../src/domain/world-calendar.ts'
import {
  buildWorkEntityId,
  buildWorldEntityId,
  canonicalEntityIdsEqual,
  externalReferenceUrlForEntity,
  isCanonicalEntityId,
  isWikidataEntityId,
  isWorkEntityId,
  isWorldEntityId,
  legacyQidOf,
  normalizeCanonicalEntityId,
  normalizeIdentityObject,
  parseCanonicalEntityId,
  worldIdOfEntityId,
} from '../server/corpus/entity-ids.mjs'
import {
  NAME_PACK_BUILDER_V4,
  NAME_PACK_FORMAT_V3,
  NAME_PACK_FORMAT_V4,
  NAME_PACK_FORMATS,
  namePackClaims,
  readNamePack,
  validatePack,
} from '../server/corpus/work-names.mjs'
import { bookPeopleOfItem, indexBookPeople } from '../server/lineage/lineage-people.mjs'
import {
  STUDY_LINEAGE_FORMAT,
  lineagePackProblems,
  normalizeStudyLineagePack,
  studyLineagePackProblems,
} from '../server/lineage/lineage-pack.mjs'
import { LineageService } from '../server/lineage/lineage-service.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { previewProviderLabel } from '../src/resources/knowledge-preview-api.ts'

// ---- Calendar Fixtures -------------------------------------------------------------------------

const MIDDLE_EARTH_CALENDAR = {
  id: 'arda-ages',
  label: 'Ages of the Sun',
  unitLabel: 'year',
  epochTick: 1,
  minTick: 1,
  maxTick: 8000,
  defaultTick: 7050,
  eras: [
    { id: 'first-age', label: 'First Age', shortLabel: 'FA', direction: 'up', startTick: 1, endTick: 590, displayOrigin: 1 },
    { id: 'second-age', label: 'Second Age', shortLabel: 'SA', direction: 'up', startTick: 591, endTick: 4031, displayOrigin: 1 },
    { id: 'third-age', label: 'Third Age', shortLabel: 'TA', direction: 'up', startTick: 4032, endTick: 7052, displayOrigin: 1 },
    { id: 'fourth-age', label: 'Fourth Age', shortLabel: 'FoA', direction: 'up', startTick: 7053, endTick: null, displayOrigin: 1 },
  ],
  scrubberMilestones: [
    { tick: 587, label: 'War of Wrath' },
    { tick: 4031, label: 'Last Alliance' },
    { tick: 7050, label: 'War of the Ring' },
    { tick: 7172, label: 'Passing of King Elessar' },
  ],
}

const STAR_WARS_CALENDAR = {
  id: 'yavin-standard',
  label: 'Galactic Standard (Yavin)',
  unitLabel: 'year',
  epochTick: 0,
  minTick: -25000,
  maxTick: 500,
  defaultTick: 0,
  eras: [
    { id: 'bby', label: 'Before Battle of Yavin', shortLabel: 'BBY', direction: 'down', startTick: null, endTick: -1, displayOrigin: 1 },
    { id: 'aby', label: 'After Battle of Yavin', shortLabel: 'ABY', direction: 'up', startTick: 0, endTick: null, displayOrigin: 0 },
  ],
  scrubberMilestones: [
    { tick: -19, label: 'Proclamation of the New Order' },
    { tick: 0, label: 'Battle of Yavin' },
    { tick: 4, label: 'Battle of Endor' },
  ],
}

const WARCRAFT_CALENDAR = {
  id: 'dark-portal',
  label: 'Dark Portal Reckoning',
  unitLabel: 'year',
  epochTick: 0,
  minTick: -20000,
  maxTick: 100,
  defaultTick: 25,
  eras: [
    { id: 'bdp', name: 'Before the Dark Portal', short: 'BDP', direction: 'down', startTick: null, endTick: -1, displayOrigin: 1 },
    { id: 'adp', name: 'After the Dark Portal', short: 'ADP', direction: 'up', startTick: 0, endTick: null, displayOrigin: 0 },
  ],
  scrubberMilestones: [],
}

// ---- 1. WorldCalendar & Earth calendar.mjs Compatibility Tests ---------------------------------

test('WorldCalendar Earth config matches formatInternalYear, spans, year-zero rules, and error codes 100%', () => {
  const serverEarth = createWorldCalendar(EARTH_WORLD_CALENDAR)
  const clientEarth = createClientWorldCalendar(CLIENT_EARTH_CALENDAR)

  const samples = [-9999, -43, -1, 0, 1, 2, 117, 1453, 2026]
  for (const tick of samples) {
    assert.equal(serverEarth.formatTick(tick), formatInternalYear(tick))
    assert.equal(clientEarth.formatTick(tick), formatInternalYear(tick))
  }
  assert.equal(serverEarth.formatTick(-43), '44 BCE')
  assert.equal(serverEarth.formatTick(0), '1 BCE')
  assert.equal(serverEarth.formatTick(1), '1 CE')
  assert.equal(serverEarth.formatTick(117), '117 CE')
  assert.equal(serverEarth.formatTick(-9999), '10,000 BCE')

  assert.equal(serverEarth.formatSpan(-26, 476), '27 BCE – 476 CE')
  assert.equal(serverEarth.formatSpan(-26, 476), formatInternalYearSpan(-26, 476))
  assert.equal(serverEarth.formatSpan(null, 476), 'Until 476 CE')
  assert.equal(serverEarth.formatSpan(-26, null), 'From 27 BCE')
  assert.equal(serverEarth.formatSpan(null, null), 'No date is available')

  // Accepts both "<number> <era>" and "<era> <number>", plus bare signed integers (no year 0)
  assert.equal(parseHistoricalYearInput('450 BCE'), -449)
  assert.equal(parseHistoricalYearInput('BCE 450'), -449)
  assert.equal(parseHistoricalYearInput('AD 117'), 117)
  assert.equal(parseHistoricalYearInput('117 AD'), 117)
  assert.equal(parseHistoricalYearInput('10,000 BCE'), -9999)
  assert.equal(parseHistoricalYearInput('-450'), -449)
  assert.equal(parseHistoricalYearInput('0'), null)
  assert.equal(parseHistoricalYearInput('0 BCE'), null)
  assert.equal(parseHistoricalYearInput('0 CE'), null)
  assert.equal(clientEarth.parseInput('AD 117'), 117)
  assert.equal(clientEarth.parseInput('450 BCE'), -449)
  assert.equal(clientEarth.parseInput('0'), null)

  // Preserves exact historical error codes
  assert.throws(() => internalYearFromBce(0), /BCE_YEAR_INVALID:0/)
  assert.throws(() => internalYearFromCe(0), /CE_YEAR_INVALID:0/)
  assert.throws(() => formatInternalYear(1.5), /INTERNAL_YEAR_INVALID:1\.5/)
})

test('WorldCalendar formats and parses 4-era Middle-earth (FA/SA/TA/FoA) cleanly on server and client', () => {
  const server = new WorldCalendar(MIDDLE_EARTH_CALENDAR)
  const client = createClientWorldCalendar(MIDDLE_EARTH_CALENDAR)

  const cases = [
    [587, 'FA 587'],
    [591, 'SA 1'],
    [4031, 'SA 3441'],
    [4032, 'TA 1'],
    [7050, 'TA 3019'],
    [7053, 'FoA 1'],
    [7172, 'FoA 120'],
  ]
  for (const [tick, expected] of cases) {
    assert.equal(server.formatTick(tick), expected)
    assert.equal(client.formatTick(tick), expected)
    assert.equal(formatWorldTick(tick, MIDDLE_EARTH_CALENDAR), expected)
  }

  assert.equal(server.formatSpan(4031, 7050), 'SA 3441 – TA 3019')
  assert.equal(formatWorldSpan(7050, 7172, MIDDLE_EARTH_CALENDAR), 'TA 3019 – FoA 120')
  assert.equal(client.formatSpan(7050, 7172), 'TA 3019 – FoA 120')

  // Both "<era> <number>" and "<number> <era>" round-trip identically
  assert.equal(server.parseInput('TA 3019'), 7050)
  assert.equal(server.parseInput('3019 TA'), 7050)
  assert.equal(server.parseInput('FoA 12'), 7064)
  assert.equal(server.parseInput('12 FoA'), 7064)
  assert.equal(server.parseInput('fa 587'), 587)
  assert.equal(server.parseInput('3441 SA'), 4031)
  assert.equal(server.parseInput('7050'), 7050)
  assert.equal(client.parseInput('3019 TA'), 7050)
  assert.equal(client.parseInput('FoA 12'), 7064)

  // Out-of-era / out-of-bounds values are rejected cleanly
  assert.equal(server.parseInput('FA 591'), null)
  assert.equal(server.parseInput('TA 0'), null)
  assert.equal(server.parseInput('-5'), null)
  assert.equal(server.parseInput('FoA 9000'), null)
})

test('WorldCalendar handles countdown/countup BBY/ABY (zero-origin) and BDP/ADP (5-digit comma grouping)', () => {
  const swServer = createWorldCalendar(STAR_WARS_CALENDAR)
  const swClient = createClientWorldCalendar(STAR_WARS_CALENDAR)

  assert.equal(swServer.formatTick(-19), '19 BBY')
  assert.equal(swServer.formatTick(0), '0 ABY')
  assert.equal(swServer.formatTick(4), '4 ABY')
  assert.equal(swClient.formatTick(-19), '19 BBY')
  assert.equal(swClient.formatTick(0), '0 ABY')
  assert.equal(swClient.formatTick(4), '4 ABY')
  assert.equal(swServer.formatSpan(-19, 4), '19 BBY – 4 ABY')

  assert.equal(swServer.parseInput('19 BBY'), -19)
  assert.equal(swServer.parseInput('BBY 19'), -19)
  assert.equal(swServer.parseInput('0 ABY'), 0)
  assert.equal(swServer.parseInput('ABY 4'), 4)
  assert.equal(swServer.parseInput('0'), 0)
  assert.equal(swServer.parseInput('-19'), -19)
  assert.equal(swServer.parseInput('0 BBY'), null)
  assert.equal(parseWorldTickInput('19 BBY', STAR_WARS_CALENDAR), -19)

  const wc = createWorldCalendar(WARCRAFT_CALENDAR)
  assert.equal(wc.formatTick(-10000), '10,000 BDP')
  assert.equal(wc.formatTick(25), '25 ADP')
  assert.equal(wc.parseInput('10,000 BDP'), -10000)
  assert.equal(wc.parseInput('BDP 10,000'), -10000)
  assert.equal(wc.parseInput('25 ADP'), 25)
  assert.equal(wc.parseInput('ADP 25'), 25)
})

// ---- 2. Canonical <authority>:<id> Entity IDs & minnex.work-names/4 ----------------------------

test('canonical entity-ids resolve wikidata:Q1405 === Q1405 and parse world:/work:/pleiades: authorities', () => {
  assert.equal(normalizeCanonicalEntityId('Q1405'), 'wikidata:Q1405')
  assert.equal(normalizeCanonicalEntityId('wikidata:Q1405'), 'wikidata:Q1405')
  assert.equal(normalizeCanonicalEntityId('Wikidata:q1405'), 'wikidata:Q1405')
  assert.equal(legacyQidOf('wikidata:Q1405'), 'Q1405')
  assert.equal(legacyQidOf('Q1405'), 'Q1405')
  assert.equal(canonicalEntityIdsEqual('wikidata:Q1405', 'Q1405'), true)
  assert.equal(isWikidataEntityId('wikidata:Q1405'), true)
  assert.equal(isWikidataEntityId('Q1405'), true)
  assert.equal(isCanonicalEntityId('wikidata:Q1405'), true)
  assert.equal(isCanonicalEntityId('Q1405'), false)

  const ozma = buildWorldEntityId('oz', 'person', 'princess-ozma')
  assert.equal(ozma, 'world:oz:person:princess-ozma')
  assert.equal(isWorldEntityId(ozma), true)
  assert.equal(worldIdOfEntityId(ozma), 'oz')
  assert.equal(legacyQidOf(ozma), null)
  assert.deepEqual(parseCanonicalEntityId('world:middle-earth:realm:gondor'), {
    id: 'world:middle-earth:realm:gondor',
    authority: 'world',
    localId: 'middle-earth:realm:gondor',
    worldId: 'middle-earth',
    kind: 'realm',
    slug: 'gondor',
  })

  const localChar = buildWorkEntityId('chronicle-of-iron', 'person', 'soren-harbormaster')
  assert.equal(localChar, 'work:chronicle-of-iron:person:soren-harbormaster')
  assert.equal(isWorkEntityId(localChar), true)
  assert.equal(parseCanonicalEntityId(localChar)?.key, 'soren-harbormaster')

  assert.equal(externalReferenceUrlForEntity('wikidata:Q1405'), 'https://www.wikidata.org/wiki/Q1405')
  assert.equal(externalReferenceUrlForEntity('pleiades:423025'), 'https://pleiades.stoa.org/places/423025')
  assert.equal(
    externalReferenceUrlForEntity('world:oz:person:princess-ozma', 'https://oz.fandom.example/wiki/Princess_Ozma'),
    'https://oz.fandom.example/wiki/Princess_Ozma',
  )
  assert.equal(externalReferenceUrlForEntity('world:oz:person:princess-ozma'), null)

  // Reject malformed and prototype-pollution IDs
  assert.equal(normalizeCanonicalEntityId('__proto__'), null)
  assert.equal(normalizeCanonicalEntityId('constructor'), null)
  assert.equal(normalizeCanonicalEntityId('wikidata:not-a-qid'), null)
  assert.equal(normalizeCanonicalEntityId('world:missing-parts'), null)
  assert.equal(normalizeCanonicalEntityId('work:missing-parts'), null)
  assert.equal(normalizeIdentityObject({ id: 'wikidata:Q1405', qid: 'Q999' }), null)
  assert.equal(normalizeIdentityObject({ id: 'world:oz:person:ozma', referenceUrl: 'http://insecure.example/' }), null)
})

test('work-names/4 validates and normalizes canonical identities, planar + multi-surface points, and zero-excerpt rules', async () => {
  assert.ok(NAME_PACK_FORMATS.includes(NAME_PACK_FORMAT_V4))
  assert.equal(NAME_PACK_BUILDER_V4.version, 4)

  const exampleBytes = await readFile(new URL('../server/contracts/examples/work-names-v4.example.json', import.meta.url))
  const exampleRaw = JSON.parse(exampleBytes.toString('utf8'))
  assert.deepEqual(validatePack(exampleRaw), [])

  const loaded = readNamePack(exampleBytes)
  assert.equal(loaded.format, NAME_PACK_FORMAT_V4)

  // Canonical wikidata:Q1405 keeps legacy .qid === 'Q1405' AND .id === 'wikidata:Q1405'
  const augustus = loaded.people.find((entry) => entry.key === 'augustus-allusion')
  assert.equal(augustus.identity.id, 'wikidata:Q1405')
  assert.equal(augustus.identity.qid, 'Q1405')

  // World-scoped person keeps canonical id + referenceUrl without bogus qid
  const aldric = loaded.people.find((entry) => entry.key === 'aldric-i')
  assert.equal(aldric.identity.id, 'world:aethelgard:person:aldric-i')
  assert.equal(aldric.identity.qid, undefined)
  assert.equal(aldric.identity.referenceUrl, 'https://packs.nordichistoricalpress.example/wiki/Aldric_I')

  // Planar point outside WGS84 bounds succeeds on custom world and exposes x/y & lon/lat aliases + surfaceId
  const ravenhold = loaded.places.find((entry) => entry.key === 'ravenhold')
  assert.equal(ravenhold.point.x, 1145)
  assert.equal(ravenhold.point.y, 812)
  assert.equal(ravenhold.point.lon, 1145)
  assert.equal(ravenhold.point.lat, 812)
  assert.equal(ravenhold.point.worldId, 'aethelgard')
  assert.equal(ravenhold.point.surfaceId, 'iron-coast')

  // Spherical Earth point exposes lon/lat & x/y aliases
  const rome = loaded.places.find((entry) => entry.key === 'rome-reference')
  assert.equal(rome.point.lon, 12.4964)
  assert.equal(rome.point.lat, 41.9028)
  assert.equal(rome.point.x, 12.4964)
  assert.equal(rome.point.y, 41.9028)

  // Legacy { qid: 'Q1405' } alone normalizes to { id: 'wikidata:Q1405', qid: 'Q1405' }
  const qidOnlyPack = structuredClone(exampleRaw)
  qidOnlyPack.people[2].identity = { qid: 'Q1405' }
  const qidLoaded = readNamePack(Buffer.from(JSON.stringify(qidOnlyPack)))
  assert.equal(qidLoaded.people[2].identity.id, 'wikidata:Q1405')
  assert.equal(qidLoaded.people[2].identity.qid, 'Q1405')

  // namePackClaims forwards canonical identityId, referenceUrl, worldId, and surfaceId
  const claims = namePackClaims(loaded)
  assert.equal(claims.worldId, 'aethelgard')
  assert.equal(claims.people.find((p) => p.key === 'augustus-allusion').qid, 'Q1405')
  assert.equal(claims.people.find((p) => p.key === 'aldric-i').identityId, 'world:aethelgard:person:aldric-i')
  assert.equal(claims.people.find((p) => p.key === 'aldric-i').referenceUrl, 'https://packs.nordichistoricalpress.example/wiki/Aldric_I')
  assert.deepEqual(claims.places.find((p) => p.key === 'ravenhold').point, [1145, 812])
  assert.equal(claims.places.find((p) => p.key === 'ravenhold').surfaceId, 'iron-coast')

  // Earth point outside WGS84 bounds MUST fail unless crs === 'planar-bounds'
  const badEarthPoint = structuredClone(exampleRaw)
  badEarthPoint.places[1].point = { x: 1145, y: 812, worldId: 'earth', featureId: 'bad', source: 'wikidata' }
  assert.ok(validatePack(badEarthPoint).some((problem) => /not a location/u.test(problem)))

  const explicitPlanar = structuredClone(badEarthPoint)
  explicitPlanar.places[1].point.crs = 'planar-bounds'
  assert.deepEqual(validatePack(explicitPlanar), [])

  // Strict zero-excerpt enforcement on v4 packs
  const withExcerpt = structuredClone(exampleRaw)
  withExcerpt.people[0].excerpt = 'Aldric marched along the cliffside.'
  assert.ok(validatePack(withExcerpt).some((problem) => /holds text from the book/u.test(problem)))

  // v3 backward compatibility stays untouched
  const v3Sample = {
    format: NAME_PACK_FORMAT_V3,
    workId: 'test-work',
    editionId: 'test-ed',
    paratextExcluded: true,
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'test-model', via: 'unit-test' },
    builtAt: '2026-12-30',
    setting: { startYear: -44, endYear: 14 },
    data: [{ id: 'wikidata', version: '2026', rights: 'CC0-1.0', attribution: 'Wikidata', url: 'https://www.wikidata.org/' }],
    counts: { people: 1, places: 0, events: 0, groups: 0 },
    quality: { method: 'independent audit', chapters: ['c1', 'c2', 'c3'], reference: { names: 10, recurring: 5 }, coverage: 0.95, correctness: 0.98, checkedEntries: 10 },
    people: [{ key: 'augustus', label: 'Augustus', kind: 'person', matchNames: ['Augustus'], units: ['c1/1'], identity: { qid: 'Q1405' }, confidence: 'high', rule: 'matched' }],
    places: [],
    events: [],
    groups: [],
    removed: [],
  }
  assert.deepEqual(validatePack(v3Sample), [])
  const v3Read = readNamePack(Buffer.from(JSON.stringify(v3Sample)))
  assert.equal(v3Read.people[0].identity.qid, 'Q1405')
  assert.equal(v3Read.people[0].identity.id, 'wikidata:Q1405')
})

test('indexBookPeople and bookPeopleOfItem resolve wikidata:Q1405 === Q1405 and world:... entities identically', () => {
  const index = indexBookPeople([
    {
      corpusId: 'chronicle-of-iron',
      graph: {
        nodes: [
          {
            id: 'chronicle-of-iron:person:augustus',
            kind: 'person',
            label: 'Augustus',
            workId: 'chronicle-of-iron',
            authorityIds: ['wikidata:Q1405'],
            corpusRefs: [{ start: 'c1/1' }, { start: 'c2/4' }],
          },
          {
            id: 'chronicle-of-iron:person:aldric-i',
            kind: 'person',
            label: 'Aldric I',
            workId: 'chronicle-of-iron',
            authorityIds: ['world:aethelgard:person:aldric-i'],
            corpusRefs: [{ start: 'c1/2' }],
          },
        ],
        edges: [],
      },
    },
  ])
  const byBareQid = bookPeopleOfItem(index, 'Q1405')
  const byCanonical = bookPeopleOfItem(index, 'wikidata:Q1405')
  assert.deepEqual(byBareQid, byCanonical)
  assert.equal(byBareQid.length, 1)
  assert.equal(byBareQid[0].label, 'Augustus')

  const byWorldId = bookPeopleOfItem(index, 'world:aethelgard:person:aldric-i')
  assert.equal(byWorldId.length, 1)
  assert.equal(byWorldId[0].label, 'Aldric I')
})

// ---- 3. World-Scoped LineageService (minnex.study-lineage/1) -----------------------------------

function buildMultiGenerationCustomLineage() {
  return {
    format: STUDY_LINEAGE_FORMAT,
    worldId: 'gondor-realm',
    version: '1.0.0',
    title: 'Kings of Gondor & Arnor',
    source: 'Annals of the Reunited Kingdom',
    builtAt: '2026-12-30',
    trustTier: 'local',
    license: 'CC-BY-SA-4.0',
    offices: [
      {
        officeId: 'world:gondor-realm:office:steward-gondor',
        label: 'Steward of Gondor',
        realmId: 'world:gondor-realm:realm:gondor',
        continuedBy: ['world:gondor-realm:office:high-king'],
      },
      {
        officeId: 'world:gondor-realm:office:high-king',
        label: 'King of the Reunited Kingdom',
        realmId: 'world:gondor-realm:realm:gondor',
        precededBy: ['world:gondor-realm:office:steward-gondor'],
        referenceUrl: 'https://tolkiengateway.net/wiki/Reunited_Kingdom',
      },
    ],
    houses: [
      {
        houseId: 'world:gondor-realm:house:hurin',
        label: 'House of Húrin',
        parentHouseId: null,
        foundedTick: 5990,
        colorHex: '#5b6c7a',
      },
      {
        houseId: 'world:gondor-realm:house:telcontar',
        label: 'House of Telcontar',
        parentHouseId: null,
        foundedTick: 7050,
        colorHex: '#7a4a2a',
        referenceUrl: 'https://tolkiengateway.net/wiki/House_of_Telcontar',
      },
    ],
    people: [
      {
        personId: 'world:gondor-realm:person:arathorn-ii',
        label: 'Arathorn II',
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: [],
        spouseIds: ['world:gondor-realm:person:gilraen'],
        birthTick: 6904,
        deathTick: 6964,
        summary: 'Chieftain of the Dúnedain of the North.',
        referenceUrl: 'https://tolkiengateway.net/wiki/Arathorn_II',
      },
      {
        personId: 'world:gondor-realm:person:gilraen',
        label: 'Gilraen',
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: [],
        spouseIds: ['world:gondor-realm:person:arathorn-ii'],
        birthTick: 6938,
        deathTick: 7038,
      },
      {
        personId: 'world:gondor-realm:person:aragorn-ii',
        label: 'Aragorn II Elessar',
        aliases: ['Strider', 'Elessar'],
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: ['world:gondor-realm:person:arathorn-ii', 'world:gondor-realm:person:gilraen'],
        spouseIds: ['world:gondor-realm:person:arwen'],
        birthTick: 6962,
        deathTick: 7172,
        birthPlaceId: 'world:gondor-realm:place:eriador',
        deathPlaceId: 'world:gondor-realm:place:minas-tirith',
        summary: 'Restorer of the Reunited Kingdom of Gondor and Arnor.',
        referenceUrl: 'https://tolkiengateway.net/wiki/Aragorn',
      },
      {
        personId: 'world:gondor-realm:person:arwen',
        label: 'Arwen Undómiel',
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: [],
        spouseIds: ['world:gondor-realm:person:aragorn-ii'],
        birthTick: 4272,
        deathTick: 7173,
        referenceUrl: 'https://tolkiengateway.net/wiki/Arwen',
      },
      {
        personId: 'world:gondor-realm:person:eldarion',
        label: 'Eldarion',
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: ['world:gondor-realm:person:aragorn-ii', 'world:gondor-realm:person:arwen'],
        spouseIds: [],
        siblings: ['world:gondor-realm:person:elestelle'],
        bornTick: 7054,
        diedTick: 7272,
        summary: 'Second King of the Reunited Kingdom.',
        referenceUrl: 'https://tolkiengateway.net/wiki/Eldarion',
      },
      {
        personId: 'world:gondor-realm:person:elestelle',
        label: 'Elestelle',
        houseIds: ['world:gondor-realm:house:telcontar'],
        parentIds: ['world:gondor-realm:person:aragorn-ii', 'world:gondor-realm:person:arwen'],
        spouseIds: [],
        bornTick: 7057,
      },
      {
        personId: 'world:gondor-realm:person:denethor-ii',
        label: 'Denethor II',
        houseIds: ['world:gondor-realm:house:hurin'],
        parentIds: [],
        spouseIds: [],
        birthTick: 6961,
        deathTick: 7050,
        summary: 'Twenty-sixth Ruling Steward of Gondor.',
      },
    ],
    reigns: [
      {
        reignId: 'world:gondor-realm:reign:denethor-steward',
        personId: 'world:gondor-realm:person:denethor-ii',
        officeId: 'world:gondor-realm:office:steward-gondor',
        realmId: 'world:gondor-realm:realm:gondor',
        startTick: 7015,
        endTick: 7050,
      },
      {
        reignId: 'world:gondor-realm:reign:aragorn-king',
        personId: 'world:gondor-realm:person:aragorn-ii',
        officeId: 'world:gondor-realm:office:high-king',
        realmId: 'world:gondor-realm:realm:gondor',
        startTick: 7050,
        endTick: 7172,
        succeededByPersonId: 'world:gondor-realm:person:eldarion',
      },
      {
        reignId: 'world:gondor-realm:reign:eldarion-king',
        personId: 'world:gondor-realm:person:eldarion',
        officeId: 'world:gondor-realm:office:high-king',
        realmId: 'world:gondor-realm:realm:gondor',
        startTick: 7172,
        endTick: 7272,
        precededByPersonId: 'world:gondor-realm:person:aragorn-ii',
      },
    ],
  }
}

test('normalizeStudyLineagePack validates acyclicity and normalizes minnex.study-lineage/1 cleanly', () => {
  const doc = buildMultiGenerationCustomLineage()
  assert.deepEqual(studyLineagePackProblems(doc), [])
  assert.deepEqual(lineagePackProblems(doc), [])

  const normalized = normalizeStudyLineagePack(doc, { calendar: MIDDLE_EARTH_CALENDAR })
  assert.equal(normalized.worldId, 'gondor-realm')
  assert.equal(normalized.people['world:gondor-realm:person:eldarion'].born.year, 7054)
  assert.equal(normalized.people['world:gondor-realm:person:eldarion'].died.year, 7272)
  assert.equal(normalized.places['world:gondor-realm:place:minas-tirith'].label, 'Minas Tirith')
  assert.equal(normalized.formatTick(7050), 'TA 3019')

  // Reject parent-child cycle
  const cyclic = structuredClone(doc)
  cyclic.people[0].parentIds = ['world:gondor-realm:person:eldarion']
  assert.ok(studyLineagePackProblems(cyclic).some((msg) => /cycle/iu.test(msg)))

  // Reject dangling reign personId
  const brokenReign = structuredClone(doc)
  brokenReign.reigns[0].personId = 'world:gondor-realm:person:nobody'
  assert.ok(studyLineagePackProblems(brokenReign).some((msg) => /does not resolve/iu.test(msg)))
})

test('LineageService enforces Earth-only 0.9.0 discovery (ignoring legacy custom worlds) and serves canonical Earth queries cleanly', async (context) => {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'study-world-lineage-'))
  context.after(() => rm(scratchRoot, { recursive: true, force: true }))
  const localPacksDir = join(scratchRoot, 'local-packs')
  const packDir = join(localPacksDir, 'gondor-realm')
  await mkdir(packDir, { recursive: true })

  const customLineageDoc = buildMultiGenerationCustomLineage()
  const customWorldManifest = {
    format: 'minnex.study-world/1',
    worldId: 'gondor-realm',
    version: '1.0.0',
    title: 'Middle-earth',
    summary: 'Test world for multi-era lineage queries.',
    defaultSurfaceId: 'westlands',
    entityNamespace: 'world:gondor-realm',
    calendar: MIDDLE_EARTH_CALENDAR,
    surfaces: [
      {
        surfaceId: 'westlands',
        title: 'Westlands',
        kind: 'continent',
        spatial: { crs: 'planar-bounds', bounds: [0, 0, 1000, 1000], unitScaleKm: 2 },
        semanticLayers: {},
      },
    ],
  }
  await writeFile(join(packDir, 'world.json'), JSON.stringify(customWorldManifest, null, 2))
  await writeFile(join(packDir, 'lineage.json.gz'), gzipSync(JSON.stringify(customLineageDoc)))

  const earthResource = releaseResourceCatalog.find((candidate) => candidate.id === 'lineage')
  const earthBytes = readFileSync(new URL(`../${earthResource.assets[0].reviewedSource}`, import.meta.url))
  const aethelgardExample = JSON.parse(
    readFileSync(new URL('../server/contracts/examples/study-lineage.example.json', import.meta.url), 'utf8'),
  )
  const aethelgardWorld = JSON.parse(
    readFileSync(new URL('../server/contracts/examples/study-world-fantasy-planar.example.json', import.meta.url), 'utf8'),
  )

  const mockResourceStore = {
    readActiveManifest: async (id) => (id === 'lineage' ? { sourceVersion: '2026-10-31' } : null),
    readInstalledAsset: async (id) => (id === 'lineage' ? { bytes: earthBytes } : null),
  }
  const mockCatalogRegistry = {
    localPacksDir,
    allResources: () => [
      {
        id: 'pub-aethelgard',
        worldId: 'aethelgard',
        worldManifest: aethelgardWorld,
        lineageManifest: aethelgardExample,
      },
    ],
  }

  const service = new LineageService(mockResourceStore, {}, { catalogRegistry: mockCatalogRegistry, localPacksDir })

  // 1. listWorlds stays strictly Earth-only in 0.9.0, ignoring local and catalog custom worlds.
  const worlds = await service.listWorlds()
  assert.deepEqual(worlds.map((w) => w.worldId), ['earth'])

  // 2. Non-Earth world queries return empty/null cleanly.
  const officesRes = await service.offices('', { worldId: 'gondor-realm' })
  assert.equal(officesRes.installed, false)
  assert.deepEqual(officesRes.offices, [])
  assert.equal(await service.person('world:gondor-realm:person:aragorn-ii', { worldId: 'gondor-realm' }), null)
  assert.equal(await service.succession('world:aethelgard:office:iron-crown', {}, { worldId: 'aethelgard' }), null)
  assert.equal(previewProviderLabel('https://tolkiengateway.net/wiki/Aragorn'), 'tolkiengateway.net')

  // 3. Earth stays 100% untouched & supports canonical wikidata:Q... === Q... equivalence!
  const haakonBare = await service.person('Q316039')
  const haakonCanonical = await service.person('wikidata:Q316039')
  assert.equal(haakonBare.label, 'Haakon IV of Norway')
  assert.deepEqual(haakonCanonical, haakonBare)
  assert.equal(await service.person('world:gondor-realm:person:aragorn-ii'), null)
  assert.equal(await service.person('Q316039', { worldId: 'gondor-realm' }), null)
  assert.equal(await service.succession('world:gondor-realm:office:high-king', {}), null)
})
