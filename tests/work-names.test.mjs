// Name packs: names mined from a Work's own text, linked only through reviewed sources, shipped as claim
// lists the reading, graph and atlas already carry. Small texts written for these tests; the map and the
// Lineage records are stood in for by small pinned answers.

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { keepFormsOnce, linkNames, yearsOf } from '../server/corpus/name-linking.mjs'
import { attestNameClaims, findNameClaims } from '../server/corpus/prose-names.mjs'
import { identityCandidate, notableCandidate } from '../server/corpus/name-identity.mjs'
import { mineNames, stripPossessive } from '../server/corpus/name-mining.mjs'
import { THREE_MUSKETEERS_PEOPLE, THREE_MUSKETEERS_PLACES } from '../server/corpus/three-musketeers-names.mjs'
import { NAME_PACK_FORMAT, NAME_PACK_LISTS, NOT_MEASURED, annotateFromPack, exclusionKey, namePackClaims, namesStatus, placeClaimsOf, registerReviewedNames, validatePack, withoutExcluded } from '../server/corpus/work-names.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'
import { WORK_NAME_PINS } from '../server/corpus/work-name-pins.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { emptyGeneratedWorkGraph } from '../server/graph/generated-work-graph.mjs'

let serial = 0
const unit = (text) => {
  serial += 1
  return { book: 'b', unit: `u${serial}`, text }
}
const repeat = (count, make) => Array.from({ length: count }, (_, index) => unit(make(index)))

// A small invented novel: Aldo and Berta act; Rovan is a town they go to; "the" and "and" are common words.
const novel = [
  ...repeat(8, (n) => `Aldo said that he would go to Rovan on the road. Then Aldo went and Berta followed him. The night was dark ${n}.`),
  ...repeat(8, (n) => `And Berta had waited in Rovan for a day. Aldo’s horse was tired, and Aldo was glad to rest at Rovan ${n}.`),
  ...repeat(6, (n) => `The King of Norway sent word. Hakon the Good had ruled long, and Hakon the Good was loved ${n}.`),
]

test('names are runs of capitalised words, counted away from sentence starts, with epithets and possessives kept whole', () => {
  const found = new Map(mineNames(novel).map((candidate) => [candidate.form, candidate]))
  assert.ok(found.has('Aldo') && found.has('Berta') && found.has('Rovan'))
  assert.ok(found.has('Hakon the Good'), 'an epithet with "the" is one name')
  assert.ok(found.has('King of Norway') || found.has('Norway'))
  // The possessive is the same name; a sentence-first common word is no name.
  assert.equal(stripPossessive('Aldo’s'), 'Aldo')
  assert.ok(!found.has('Aldo’s'))
  for (const common of ['The', 'Then', 'And']) assert.ok(!found.has(common), common)
  assert.equal(found.get('Aldo').units > 10, true)
})

const stubMap = {
  Rovan: [{ title: 'Rovan', detail: 'City · Norway · 800 CE – today', timeLabel: '800 CE – today', key: 'settlement:reba:rovan' }],
  Berta: [{ title: 'Berta', detail: 'City · Peru · Today', timeLabel: 'Today', key: 'settlement:ne:berta' }],
}
const lookups = {
  mapNames: async (form) => stubMap[form] ?? [],
  featurePoint: async (key) => (key === 'settlement:reba:rovan' ? [10.5, 59.9] : null),
  lineagePeople: async (form) => ({ 'Hakon the Good': [{ id: 'Q314477', label: 'Hakon the Good', born: { year: 920 }, died: { year: 961 }, offices: ['King of Norway'] }], Aldo: [{ id: 'Q1', label: 'Aldo' }] })[form] ?? [],
}

test('a place needs the map, the book\'s own use of it as a place, and the years; a name in the text alone has no identity', async () => {
  const setting = { startYear: 900, endYear: 980 }
  const linked = await linkNames(mineNames(novel), novel, setting, lookups)
  const place = linked.places.find((candidate) => candidate.label === 'Rovan')
  assert.ok(place, 'Rovan is on the map, in the years, and used as a place')
  assert.deepEqual(place.point, [10.5, 59.9])
  // Berta shares a name with a town of today, but the book never uses her as a place.
  assert.ok(!linked.places.some((candidate) => candidate.label === 'Berta'))
  assert.ok(linked.people.some((person) => person.label === 'Berta'))
  // The text alone never gives an identity: that is a second step with a second check (name-identity.mjs).
  assert.ok(linked.people.every((person) => person.qid === undefined))
})

test('a record is a candidate for a name only by its exact name, its dates, an office and the book\'s years', () => {
  const napoleon = { id: 'Q517', label: 'Napoleon', born: { year: 1769 }, died: { year: 1821 }, offices: [{ label: 'Monarch of Italy' }] }
  const third = { id: 'Q7721', label: 'Napoleon III', born: { year: 1808 }, died: { year: 1873 }, offices: [{ label: 'President of the French Republic' }] }
  const louis = { id: 'Q7750', label: 'Louis XVIII of France', born: { year: 1755 }, died: { year: 1824 }, offices: [{ label: 'King of France' }] }
  const setting = { startYear: 1815, endYear: 1832 }
  assert.equal(identityCandidate('Napoleon', [napoleon, third], setting)?.id, 'Q517', 'the record named exactly Napoleon, not Napoleon III')
  assert.equal(identityCandidate('Napoleon', [{ ...napoleon, offices: [] }, third], setting), null, 'no office')
  assert.equal(identityCandidate('Napoleon', [{ id: 'Q517', label: 'Napoleon', offices: [{ label: 'x' }] }], setting), null, 'undated')
  assert.equal(identityCandidate('Napoleon', [napoleon], { startYear: 1100, endYear: 1200 }), null, 'a century before his birth')
  assert.equal(identityCandidate('Napoleon', [napoleon, { ...napoleon, id: 'Q9' }], setting), null, 'two records of one name')
  assert.equal(identityCandidate('Louis', [louis], setting), null, 'a bare given name is not a regnal name')
  assert.equal(identityCandidate('Louis XVIII', [louis], setting)?.id, 'Q7750', 'a regnal name may carry its realm')
})

test('a notable person is a candidate by one whole-word name, the book\'s years and no notable rival', () => {
  const ney = { qid: 'Q40756', label: 'Michel Ney', description: 'French general', born: 1769, died: 1815, sitelinks: 60 }
  const rivals = [{ qid: 'Q99869', label: 'Elisabet Ney', born: 1833, died: 1907, sitelinks: 15 }, { qid: 'Q510151', label: 'Ney Elias', born: 1844, died: 1897, sitelinks: 7 }]
  const setting = { startYear: 1805, endYear: 1820 }
  assert.equal(notableCandidate('Ney', [ney, ...rivals], setting)?.qid, 'Q40756')
  assert.equal(notableCandidate('Ney', [ney, ...rivals], { startYear: 1930, endYear: 1950 }), null, 'a century after his death')
  assert.equal(notableCandidate('Ney', [{ ...ney, sitelinks: 10 }], setting), null, 'not notable')
  assert.equal(notableCandidate('Ney', [ney, { ...ney, qid: 'Q1', label: 'Peter Ney', born: 1770, died: 1846, sitelinks: 40 }], setting), null, 'two notable people of the years')
  assert.equal(notableCandidate('Ne', [ney], setting), null, 'a part of a word is not a name')
  assert.equal(notableCandidate('Michel Ney', [ney], setting)?.qid, 'Q40756')
})

// A small invented chronicle of places: Rovan and Selbu are towns of Norway the map is sure of; Tavra a town of
// Greece named four times; Kessa and Lomo the map holds twice, outside the years; Henric is a king the book
// writes only after "of"; Ostra is a place the map lacks; Marn the map holds more entries of than it lists.
function chronicle(extra = []) {
  return [
    ...repeat(10, (n) => `but Aldo said that Berta went home ${n}.`),
    ...repeat(3, () => 'They rode to Rovan at dawn.'), ...repeat(3, () => 'They slept in Rovan that night.'), ...repeat(3, () => 'They met at Rovan again.'), ...repeat(4, () => 'They saw the walls of Rovan rise.'),
    ...repeat(3, () => 'We sailed to Selbu once.'), ...repeat(3, () => 'We wintered in Selbu long.'), ...repeat(4, () => 'We knew the people of Selbu well.'),
    ...repeat(2, () => 'Some went to Tavra then.'), ...repeat(2, () => 'Some stayed in Tavra then.'),
    ...repeat(3, () => 'A ship went to Kessa later.'), ...repeat(3, () => 'A man lived in Kessa later.'),
    ...repeat(3, () => 'A cart went to Lomo later.'), ...repeat(3, () => 'A boy lived in Lomo later.'),
    ...repeat(10, () => 'It was the reign of Henric still.'),
    ...repeat(2, () => 'A girl went to Ostra soon.'), ...repeat(2, () => 'A girl lived in Ostra soon.'),
    ...repeat(3, () => 'The road beyond Marn was long.'),
    ...extra,
  ]
}
const town = (name, country, timeLabel = '800 CE – today') => ({ title: name, detail: `City · ${country} · ${timeLabel}`, timeLabel, key: `settlement:test:${name.toLowerCase()}-${country.toLowerCase()}` })
const chronicleMap = {
  Rovan: [town('Rovan', 'Norway')],
  Selbu: [town('Selbu', 'Norway')],
  Tavra: [town('Tavra', 'Greece')],
  Kessa: [town('Kessa', 'Greece', 'Today'), town('Kessa', 'Peru', 'Today')],
  Lomo: [town('Lomo', 'Norway', 'Today'), town('Lomo', 'Peru', 'Today')],
  Henric: [town('Henric', 'France')],
  Marn: Object.assign([town('Marn', 'Norway')], { incomplete: true }),
}
const chronicleLookups = (more = {}) => ({
  mapNames: async (form) => chronicleMap[form] ?? [],
  featurePoint: async () => [10, 60],
  lineagePeople: async () => [],
  ...more,
})
const chronicleYears = { startYear: 900, endYear: 980 }
const placeNamed = (linked, label) => linked.places.find((place) => place.label === label)

test('a name the book writes only after "of" is a weak place: marked so, and kept only when the model says it is the place meant', async () => {
  const linked = await linkNames(mineNames(chronicle()), chronicle(), chronicleYears, chronicleLookups())
  assert.ok(linked.locative.includes('of'), 'the book does write its towns after "of"')
  assert.ok(placeNamed(linked, 'Rovan')?.point && placeNamed(linked, 'Selbu')?.point)
  assert.equal(placeNamed(linked, 'Henric')?.weak, true)
  assert.equal(placeNamed(linked, 'Rovan')?.weak, undefined)
})

test('one town of a country does not open that country to every later place; two towns or many mentions do', async () => {
  const linked = await linkNames(mineNames(chronicle()), chronicle(), chronicleYears, chronicleLookups())
  // Tavra is the map's one town of that name in the years, so it is a place; but alone it does not make Greece the book's.
  assert.ok(placeNamed(linked, 'Tavra')?.point)
  // It stays a place in the text, with no point claimed.
  assert.equal(placeNamed(linked, 'Kessa')?.point, null)
  assert.deepEqual(linked.ambiguous.find((entry) => entry.form === 'Kessa')?.alternatives, ['City · Greece · Today', 'City · Peru · Today'])
  // Norway holds Rovan and Selbu, so the Lomo of Norway is the book's.
  assert.equal(placeNamed(linked, 'Lomo')?.mapDetail, 'City · Norway · Today')
  // Forty mentions of Tavra make Greece the book's too.
  const busy = chronicle(repeat(40, () => 'Many went to Tavra often.'))
  const wider = await linkNames(mineNames(busy), busy, chronicleYears, chronicleLookups())
  assert.equal(placeNamed(wider, 'Kessa')?.mapDetail, 'City · Greece · Today')
})

test('a map answer that lists only part of its entries is a doubt, not a place', async () => {
  const linked = await linkNames(mineNames(chronicle()), chronicle(), chronicleYears, chronicleLookups())
  assert.equal(placeNamed(linked, 'Marn'), undefined)
  assert.ok(linked.ambiguous.find((entry) => entry.form === 'Marn')?.reason)
})

test('a place the map lacks stays a place in the text with no point, unless Wikidata holds its one well-known place in the book\'s countries', async () => {
  const text = chronicle()
  const unlocated = await linkNames(mineNames(text), text, chronicleYears, chronicleLookups())
  assert.deepEqual({ point: placeNamed(unlocated, 'Ostra')?.point, confidence: placeNamed(unlocated, 'Ostra')?.confidence }, { point: null, confidence: 'none' })
  const ostra = (sitelinks, extra = {}) => ({ qid: 'Q901', label: 'Ostra', point: [11, 61], country: 'Norway', sitelinks, ...extra })
  const withWikidata = (answer) => chronicleLookups({ wikidataPlaces: async (form) => (form === 'Ostra' ? answer : []) })
  const accepted = placeNamed(await linkNames(mineNames(text), text, chronicleYears, withWikidata([ostra(12)])), 'Ostra')
  assert.deepEqual([accepted.featureId, accepted.point], ['wikidata:Q901', [11, 61]])
  // Two items of that name in the book's countries are a doubt, however well known one of them is.
  const doubt = placeNamed(await linkNames(mineNames(text), text, chronicleYears, withWikidata([ostra(40), ostra(1, { qid: 'Q902', point: [12, 62] })])), 'Ostra')
  assert.equal(doubt.point, null)
  // An item few Wikipedias describe is not the well-known place of that name.
  assert.equal(placeNamed(await linkNames(mineNames(text), text, chronicleYears, withWikidata([ostra(1)])), 'Ostra').point, null)
  assert.equal(placeNamed(await linkNames(mineNames(text), text, chronicleYears, withWikidata([ostra(undefined)])), 'Ostra').point, null)
  // An item in a country the book is not set in is not the book's.
  assert.equal(placeNamed(await linkNames(mineNames(text), text, chronicleYears, withWikidata([ostra(30, { country: 'Peru' })])), 'Ostra').point, null)
})

test('a failed lookup is counted and read as no answer, never as a place', async () => {
  const text = chronicle()
  const failing = chronicleLookups({ wikidataPlaces: async () => { throw new Error('throttled') }, lineagePeople: async () => { throw new Error('no route') } })
  const linked = await linkNames(mineNames(text), text, chronicleYears, failing)
  assert.ok(linked.failedLookups >= 1)
  assert.equal(placeNamed(linked, 'Ostra').point, null)
})

test('a country is a point in its middle: low confidence, marked approximate, and its card says so', async () => {
  const text = [...chronicle(), ...repeat(4, () => 'They fled to Norland in haste.'), ...repeat(4, () => 'They lived in Norland in peace.')]
  const map = { ...chronicleMap, Norland: [{ title: 'Norland', detail: 'Country · Norland · Today', timeLabel: 'Today', key: 'country:norland' }] }
  const linked = await linkNames(mineNames(text), text, chronicleYears, chronicleLookups({ mapNames: async (form) => map[form] ?? [] }))
  const country = placeNamed(linked, 'Norland')
  assert.deepEqual([country.confidence, country.approximate], ['low', true])
  assert.equal(placeNamed(linked, 'Rovan').approximate, undefined)
  const [claim] = placeClaimsOf({ places: [country] })
  assert.equal(claim.note, 'A point in the middle of the country, not a boundary.')
})

// Several men share Harald; the book mostly writes Marius alone. Roman numerals and short capitals are no one.
const sagas = [
  ...repeat(4, (n) => `and Harald said nothing ${n}.`),
  ...['Fairhair', 'Hardrada', 'Gille'].flatMap((tail) => repeat(4, (n) => `and Harald ${tail} said nothing ${n}.`)),
  ...repeat(30, (n) => `and Marius said nothing ${n}.`),
  ...['Pontmercy', 'Brun', 'Vella'].flatMap((tail) => repeat(3, (n) => `and Marius ${tail} said nothing ${n}.`)),
  ...repeat(4, (n) => `and LXXVIII said nothing ${n}.`),
  ...repeat(4, (n) => `and NATO said nothing ${n}.`),
]

test('a given name several men share is left out; the full names stay, and a name mostly written alone stays', async () => {
  const linked = await linkNames(mineNames(sagas), sagas, chronicleYears, chronicleLookups())
  const labels = new Set(linked.people.map((person) => person.label))
  assert.ok(!labels.has('Harald'))
  for (const full of ['Harald Fairhair', 'Harald Hardrada', 'Harald Gille']) assert.ok(labels.has(full), full)
  assert.ok(labels.has('Marius') && labels.has('Marius Pontmercy'))
  assert.ok(!labels.has('LXXVIII') && !labels.has('NATO'))
})

test('a surname and its one honorific form stay two people', async () => {
  const text = [
    ...repeat(6, (n) => `and Gillenormand said nothing ${n}.`),
    ...repeat(4, (n) => `and Mademoiselle Gillenormand said nothing ${n}.`),
    ...['Mademoiselle Baptistine', 'Mademoiselle Magloire', 'Mademoiselle Vaubois'].flatMap((name) => repeat(3, (n) => `and ${name} said nothing ${n}.`)),
  ]
  const linked = await linkNames(mineNames(text), text, chronicleYears, chronicleLookups())
  assert.deepEqual(linked.people.find((person) => person.label === 'Gillenormand')?.matchNames, ['Gillenormand'])
  assert.deepEqual(linked.people.find((person) => person.label === 'Mademoiselle Gillenormand')?.matchNames, ['Mademoiselle Gillenormand'])
})

test('a printed form marks one claim: the one the book names more often keeps it', () => {
  const { places, people } = keepFormsOnce(
    [{ key: 'rufa-place', label: 'Rufa', matchNames: ['Rufa'], count: 5 }],
    [{ key: 'rufa', label: 'Rufa', matchNames: ['Rufa', 'Sister Rufa'], count: 31 }, { key: 'sister-rufa', label: 'Sister Rufa', matchNames: ['Sister Rufa', 'Rufina'], count: 3 }],
  )
  assert.deepEqual(places, [])
  assert.deepEqual(people.map((person) => [person.key, person.matchNames]), [['rufa', ['Rufa', 'Sister Rufa']], ['sister-rufa', ['Rufina']]])
})

test('the years of a map entry are read as the map writes them', () => {
  assert.deepEqual(yearsOf('800 CE – today'), { from: 800, to: 2026 })
  assert.deepEqual(yearsOf('100 BCE – today'), { from: -99, to: 2026 })
  assert.deepEqual(yearsOf('1046 CE – 1055 CE'), { from: 1046, to: 1055 })
  assert.equal(yearsOf('No date recorded'), null)
})

const here = dirname(fileURLToPath(import.meta.url))
const packFolder = join(here, '..', 'reviewed-sources', 'work-names')
const shipped = readdirSync(packFolder).filter((file) => file.endsWith('.names.json')).map((file) => JSON.parse(readFileSync(join(packFolder, file), 'utf8')))
const shippedPack = (workId) => structuredClone(shipped.find((pack) => pack.workId === workId))
// Small packs for the rules the released packs no longer show: a pack converted from format 1 that places cities
// by Reba et al. (War and Peace), and the Chinese pack of the Romance of the Three Kingdoms.
const fixtureFolder = join(here, 'fixtures', 'work-names')
const fixturePack = (name) => JSON.parse(readFileSync(join(fixtureFolder, name), 'utf8'))
const convertedPack = () => fixturePack('war-and-peace-converted.names.json')
const chinesePack = () => fixturePack('three-kingdoms-opening.names.json')

// A measured pack as a rebuilt pack carries it: three chapters read independently, the share of recurring names
// found and the share of entries right.
const measured = (pack, quality = {}) => {
  const { convertedFrom: _convertedFrom, ...rebuilt } = pack
  return { ...rebuilt, quality: { method: 'three chapters read independently', chapters: ['c1', 'c30', 'c64'], reference: { names: 40, recurring: 20 }, coverage: 0.95, correctness: 0.97, checkedEntries: 31, ...quality } }
}

test('a malformed pack is named for what is wrong with it', () => {
  assert.deepEqual(validatePack(null), ['not an object'])
  const problems = validatePack({ format: NAME_PACK_FORMAT, workId: 'w', editionId: 'e', people: { Aldo: 1 }, places: [{ key: 'rovan' }] })
  assert.ok(problems.includes('people is not a list'))
  assert.ok(problems.includes('places[0] has no printed forms'))
  assert.ok(problems.includes('no builder and version'))
  assert.ok(problems.includes('data is not a list'))
  assert.ok(problems.includes('no quality block'))
  assert.deepEqual(validatePack({ ...shippedPack('mhudi'), format: 'memex.work-names/1' }), ['format memex.work-names/1'], 'a format 1 pack is not read any more')
})

test('every data source of a pack says its version, rights, credit and address, and every located place names one of them', () => {
  const pack = convertedPack()
  assert.deepEqual(validatePack(pack), [])
  const withoutRights = structuredClone(pack)
  withoutRights.data.find((source) => source.id === 'reba-cities').rights = undefined
  assert.ok(validatePack(withoutRights).some((problem) => /does not give its id, version, rights, attribution and address/u.test(problem)))
  const uncredited = structuredClone(pack)
  uncredited.data = uncredited.data.filter((source) => source.id !== 'reba-cities')
  assert.ok(validatePack(uncredited).some((problem) => /has a point whose source the pack does not credit/u.test(problem)))
  const plain = structuredClone(pack)
  plain.data[0].url = 'http://example.org/'
  assert.ok(validatePack(plain).some((problem) => /not https/u.test(problem)))
})

test('a pack holds no text from the book beyond the names it prints', () => {
  const pack = convertedPack()
  pack.people[0].excerpts = ['a passage of the book']
  assert.deepEqual(validatePack(pack), ['pack.people[0].excerpts holds text from the book'])
  const nested = convertedPack()
  nested.places[0].evidence = { context: 'words around the name' }
  assert.deepEqual(validatePack(nested), ['pack.places[0].evidence.context holds text from the book'])
})

test('only a pack converted from format 1 may say it was not measured; a measured pack below the thresholds is not released', () => {
  const converted = convertedPack()
  assert.deepEqual(converted.quality, NOT_MEASURED)
  assert.deepEqual(validatePack(converted), [])
  const { convertedFrom: _convertedFrom, ...unconverted } = converted
  assert.deepEqual(validatePack(unconverted), ['quality not measured, and the pack is not a converted format 1 pack'])
  assert.deepEqual(validatePack(measured(converted)), [])
  assert.deepEqual(validatePack(measured(converted, { coverage: 0.89 })), ['coverage 0.89 is below 0.9'])
  assert.deepEqual(validatePack(measured(converted, { correctness: 0.949 })), ['correctness 0.949 is below 0.95'])
  assert.deepEqual(validatePack(measured(converted, { chapters: ['c1', 'c64'] })), ['quality names fewer than three chapters'])
  assert.deepEqual(validatePack(measured(converted, { chapters: ['c1', 'c64'], narrativeChapters: 2 })), [])
  assert.deepEqual(validatePack(measured(converted, { chapters: ['c1'], narrativeChapters: 2 })), ['quality names fewer than three chapters'])
  assert.deepEqual(validatePack(measured(converted, { checkedEntries: 0 })), ['quality checked no entries'])
})

test('entries keep their kind, a unique key, printed forms, units or a count, and an identity or a location in their own shape', () => {
  const pack = measured(convertedPack())
  pack.events = [{ key: 'battle-of-borodino', label: 'Battle of Borodinó', matchNames: ['Borodinó'], units: ['b3/p2/c19/u1'], kind: 'event', identity: { qid: 'Q131252' }, confidence: 'medium', rule: 'named as a battle in the text' }]
  pack.groups = [{ key: 'cossacks', label: 'Cossacks', matchNames: ['Cossacks'], count: 80, kind: 'group', confidence: 'none', rule: 'named in the text' }]
  pack.counts = { ...pack.counts, events: 1, groups: 1 }
  assert.deepEqual(validatePack(pack), [])
  const broken = structuredClone(pack)
  broken.groups[0].kind = 'person'
  broken.events[0].identity = { qid: 'Borodino' }
  broken.places[0].point = { lon: 37.6, lat: 155.7, featureId: 'settlement:reba:x', source: 'reba-cities' }
  broken.people[1].key = broken.people[0].key
  broken.people[2].count = undefined
  assert.deepEqual(validatePack(broken).sort(), [
    'events[0] has an identity that is not a Wikidata item',
    'groups[0] is not a group',
    `people[1] repeats the key ${pack.people[0].key}`,
    'people[2] has neither units nor a count',
    'places[0] has a point that is not a location',
  ])
  const miscounted = structuredClone(pack)
  miscounted.counts.places += 1
  assert.deepEqual(validatePack(miscounted), ['counts.places is not the number of places'])
})

test('every reviewed name pack is whole: unique keys, printed forms, located places credit their source', () => {
  // The packs in the folder are the ones the pins list: no fixed count.
  assert.ok(shipped.length > 0)
  assert.deepEqual(shipped.map((pack) => pack.workId).sort(), Object.keys(WORK_NAME_PINS).sort())
  for (const pack of shipped) {
    assert.deepEqual(validatePack(pack), [], pack.workId)
    // A form in two claims would mark neither: each printed form belongs to one claim.
    const forms = Object.keys(NAME_PACK_LISTS).flatMap((list) => pack[list].flatMap((claim) => claim.matchNames))
    assert.deepEqual(forms.filter((form, index) => forms.indexOf(form) !== index), [], `${pack.workId} forms`)
    // The packs converted from format 1 were mined by capital letters, and keep their forms exactly; a rebuilt pack
    // is read in any script, and every form of it carries a capital or is written in a script without capitals.
    const capitalised = pack.convertedFrom ? (form) => /\p{Lu}/u.test(form) : (form) => /\p{Lu}/u.test(form) || !/[\p{Ll}\p{Lt}]/u.test(form)
    for (const claim of [...pack.people, ...pack.places]) assert.ok(claim.matchNames.every(capitalised), `${pack.workId} ${claim.label}`)
    const credited = new Set(pack.data.map((source) => source.id))
    for (const place of pack.places.filter((candidate) => candidate.point)) assert.ok(credited.has(place.point.source), `${pack.workId} ${place.label}`)
    // A Reba et al. location is credited as CC BY 4.0 asks: authors, work and licence.
    const reba = pack.data.find((source) => source.id === 'reba-cities')
    if (reba) {
      assert.equal(reba.rights, 'CC BY 4.0')
      assert.match(reba.attribution, /Reba, M\., Reitsma, F\. and Seto, K\. C\. \(2016\)/u)
    }
    if (pack.people.some((person) => person.identity)) assert.equal(pack.data.find((source) => source.id === 'wikidata')?.rights, 'CC0 1.0')
  }
})

test('a pack marks the names it holds in the edition it was built from, and in no other', () => {
  const pack = convertedPack()
  const text = () => ({ edition: {}, books: [{ slug: 'b', units: [{ unit: 'u1', text: 'Anna Pávlovna walked to Moscow with Dron.' }] }] })
  const parsed = annotateFromPack(text(), pack, pack.editionId)
  assert.ok(parsed.entities.some((entity) => entity.label === 'Moscow' && entity.kind === 'place'))
  assert.ok(parsed.entities.some((entity) => entity.label === 'Dron' && entity.kind === 'person'))
  // The claims ride along, so the atlas places Moscow from the very pack the reading marked.
  const moscow = parsed.namePack.places.find((place) => place.label === 'Moscow')
  assert.equal(moscow.point.length, 2)
  assert.equal(moscow.source.id, pack.places.find((place) => place.label === 'Moscow').point.source)
  assert.ok(moscow.source.rights)
  assert.deepEqual(parsed.edition.settingPeriod.startYear, pack.setting.startYear)
  // A pack holds the forms of the edition it was built from; another edition of the Work is left unmarked.
  const other = text()
  assert.equal(annotateFromPack(other, pack, 'another-edition'), other)
})

test('a pack\'s events and groups are marked with their own kinds, and a name in a script without capitals is found where it stands', () => {
  const pack = measured(shippedPack('mhudi'))
  pack.groups = [{ key: 'barolong', label: 'Barolong', matchNames: ['Barolong'], count: 40, kind: 'group', confidence: 'none', rule: 'named in the text' }]
  pack.events = [{ key: 'dong-zhuo', label: '董卓', matchNames: ['董卓'], count: 3, kind: 'event', confidence: 'none', rule: 'named in the text' }]
  pack.counts = { ...pack.counts, events: 1, groups: 1 }
  assert.deepEqual(validatePack(pack), [])
  const parsed = annotateFromPack({ edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: 'The Barolong were a peaceful people.' }, { unit: '2', text: '且說董卓字仲穎，隴西臨洮人也。' }] }] }, pack, pack.editionId)
  assert.deepEqual(parsed.entities.map((entity) => [entity.kind, entity.label]), [['event', '董卓'], ['group', 'Barolong']])
})

test('the Chinese pack marks the people, places and groups of the opening of chapter 1, and a title is no one\'s name', () => {
  // The first four paragraphs of 三國演義 chapter 1, as the installed Project Gutenberg edition prints them.
  const opening = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'three-kingdoms', 'c1-opening.txt'), 'utf8').trim().split(/\n\n/u)
  const pack = chinesePack()
  const parsed = annotateFromPack({ edition: {}, books: [{ slug: 'c1', units: opening.map((text, index) => ({ unit: String(index + 1), text })) }] }, pack, pack.editionId)
  const marked = new Set(parsed.entities.map((entity) => `${entity.kind}:${entity.label}`))
  for (const name of ['person:竇武', 'person:陳蕃', 'person:曹節', 'person:張讓', 'person:靈帝', 'place:洛陽', 'place:溫德殿', 'group:十常侍']) assert.ok(marked.has(name), name)
  // "太傅陳蕃": the title before Chen Fan's name is no name of the later Grand Tutor 司馬懿.
  assert.ok(!marked.has('person:司馬懿'))
  assert.ok(pack.people.every((person) => person.matchNames.every((form) => [...form].length >= 2)), 'one character is no name to find')
  const luoyang = parsed.namePack.places.find((place) => place.label === '洛陽')
  assert.equal(luoyang.source.id, 'wikidata')
  assert.ok(Math.abs(luoyang.point[0] - 112.6) < 0.5 && Math.abs(luoyang.point[1] - 34.7) < 0.5)
  assert.ok(pack.quality.coverage >= 0.9 && pack.quality.correctness >= 0.95)
})

test('the claims of a pack leave out the names the exclusion list holds and say where each location comes from', () => {
  const pack = convertedPack()
  const claims = namePackClaims(pack)
  const moscow = claims.places.find((place) => place.label === 'Moscow')
  assert.deepEqual(moscow.point, [pack.places.find((place) => place.label === 'Moscow').point.lon, pack.places.find((place) => place.label === 'Moscow').point.lat])
  assert.equal(moscow.source.label, 'Historical cities (Reba et al.)')
  assert.equal(moscow.source.rights, 'CC BY 4.0')
  const barclay = claims.people.find((person) => person.label === 'Barclay')
  assert.match(barclay.qid, /^Q\d+$/u)
  const country = claims.places.find((place) => place.approximate)
  assert.equal(country.note, 'A point in the middle of the country, not a boundary.')
})

test('the Library shows the counts a resource pins for its names pack, before download and after; a book with none says so', () => {
  // Every released pack is shown with the counts its resource pins, which are the counts of the pack itself,
  // unless a person checked a list of the Work's names: that list is shown instead (the next test).
  for (const pack of shipped) {
    if (namesStatus(findResourceDefinition(pack.workId)).status === 'reviewed') continue
    assert.deepEqual(namesStatus(findResourceDefinition(pack.workId)), { status: 'found', people: pack.people.length, places: pack.places.length, events: pack.events.length, groups: pack.groups.length }, pack.workId)
  }
  // A corpus book with no released pack says so.
  assert.deepEqual(namesStatus({ id: 'a-book', assets: [], validator: { kind: 'chaptered-prose', workId: 'a-book' } }), { status: 'none' })
})

test('a reviewed name list registers itself, and the Library reads its counts from that registry', () => {
  assert.deepEqual(namesStatus(findResourceDefinition('three-musketeers')), { status: 'reviewed', people: THREE_MUSKETEERS_PEOPLE.length, places: THREE_MUSKETEERS_PLACES.length })
  registerReviewedNames('a-reviewed-test-work', { people: 2, places: 3 })
  assert.deepEqual(namesStatus({ validator: { kind: 'chaptered-prose', workId: 'a-reviewed-test-work' } }), { status: 'reviewed', people: 2, places: 3 })
})

test('a Work whose pack was built from another edition has an empty graph of the usual shape', () => {
  const graph = emptyGeneratedWorkGraph('les-miserables')
  assert.equal(graph.workId, 'les-miserables')
  for (const list of ['nodes', 'edges', 'groups', 'memberships', 'events', 'warnings']) assert.deepEqual(graph[list], [], list)
  assert.ok(graph.normalizedLabelIndex)
})

test('a longer phrase a claim lists as not its own is left unmarked, and the shorter form is marked elsewhere', () => {
  const books = [{ slug: 'b', units: [{ unit: 'u1', text: 'The portrait of Catherine hung over the door of the Catherine Hospital.' }] }]
  const claims = [{ key: 'catherine', label: 'Catherine', kind: 'person', matchNames: ['Catherine'], notNames: ['Catherine Hospital'] }]
  attestNameClaims(books, claims)
  const spans = books[0].units[0].spans
  assert.equal(spans.length, 1, 'only the portrait of Catherine is marked')
  assert.equal(books[0].units[0].text.slice(spans[0].start, spans[0].end), 'Catherine')
  assert.equal(spans[0].start, books[0].units[0].text.indexOf('Catherine'))
  assert.deepEqual(findNameClaims(books, claims).get('catherine'), [{ book: 'b', unit: 'u1' }])
})

test('the reviewed identity exclusions name a Work, a printed form and a reason', () => {
  const file = JSON.parse(readFileSync(join(here, '..', 'server/corpus/identity-exclusions.json'), 'utf8'))
  assert.equal(file.format, 'memex.identity-exclusions/1')
  for (const entry of file.exclusions) {
    assert.ok(entry.workId && entry.form && entry.reason, JSON.stringify(entry))
    // An exclusion is read by the build of its Work (scripts/data/build-work-names.mjs and link-notable-people.mjs),
    // so it must name a Work of the catalog; it need not name a Work whose pack is released.
    assert.ok(HISTORICAL_LITERATURE_WORKS.some((work) => work.id === entry.workId), `${entry.workId} is a Work of the catalog`)
    // Where the pack of that Work is released, it holds no identity for the excluded form.
    const pack = shipped.find((candidate) => candidate.workId === entry.workId)
    if (pack) assert.ok(!pack.people.some((person) => person.identity && person.matchNames.includes(entry.form)), `${entry.form} is excluded from ${entry.workId}`)
  }
})

test('a name on the exclusion list is dropped from a pack whatever built it, and no reviewed pack holds one', () => {
  const pack = { workId: 'w', people: [{ key: 'a', label: 'Aldo', matchNames: ['Aldo'] }, { key: 'b', label: 'Berta', matchNames: ['Berta'] }], places: [{ key: 'c', label: 'Rovan', matchNames: ['Rovan'] }], events: [], groups: [{ key: 'd', label: 'Rovanites', matchNames: ['Aldo Rovanites'] }] }
  const kept = withoutExcluded(pack, new Set([exclusionKey('w', 'Aldo'), exclusionKey('w', 'Rovan'), exclusionKey('w', 'Aldo Rovanites')]))
  assert.deepEqual(kept.people.map((person) => person.key), ['b'])
  assert.deepEqual(kept.places, [])
  assert.deepEqual(kept.groups, [])
  assert.equal(withoutExcluded(pack, new Set([exclusionKey('other', 'Aldo')])).people.length, 2, 'another Work\'s exclusion does not apply')
  const file = JSON.parse(readFileSync(join(here, '..', 'server/corpus/name-exclusions.json'), 'utf8'))
  assert.equal(file.format, 'memex.name-exclusions/1')
  const listed = new Set(file.exclusions.flatMap((entry) => entry.formSha256.map((hash) => `${entry.workId}
${hash}`)))
  for (const content of shipped) {
    for (const list of Object.keys(NAME_PACK_LISTS)) for (const claim of content[list]) assert.ok(!claim.matchNames.some((form) => listed.has(exclusionKey(content.workId, form))), `${content.workId} holds an excluded name`)
  }
})

test('cities the book names with no word of place before them are kept as weak places, in countries its other places or two of them stand in', async () => {
  const bare = [
    ...chronicle(),
    ...repeat(3, () => 'We saw Orsa, Pella fall that year.'),
    ...repeat(3, () => 'We heard Orsa, Pella, Dun rise again.'),
  ]
  const map = { ...chronicleMap, Orsa: [town('Orsa', 'Egypt')], Pella: [town('Pella', 'Egypt')], Dun: [town('Dun', 'Peru', 'Today')] }
  const linked = await linkNames(mineNames(bare), bare, chronicleYears, chronicleLookups({ mapNames: async (form) => map[form] ?? [] }))
  assert.equal(placeNamed(linked, 'Orsa')?.weak, true, 'a city of the map in the years, in a country the book has no other place in, with two such cities')
  assert.equal(placeNamed(linked, 'Pella')?.weak, true)
  assert.ok(placeNamed(linked, 'Orsa').rule.includes('named without a word of place'))
  assert.equal(placeNamed(linked, 'Dun'), undefined, 'a city of today alone is not a city of the years')
})

test('a work graph kept on disk comes back whole for the same pack and edition, and never otherwise', async () => {
  const { mkdtempSync, rmSync, readdirSync: list, writeFileSync: write } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { keepGraph, readCachedGraph, useWorkGraphFolder } = await import('../server/graph/generated-work-graph.mjs')
  const folder = mkdtempSync(join(tmpdir(), 'work-graph-'))
  try {
    useWorkGraphFolder(folder)
    const graph = { workId: 'w', nodes: [{ id: 'w:person:aldo', label: 'Aldo' }], edges: [], groups: [], memberships: [], events: [], warnings: [], normalizedLabelIndex: new Map([['aldo', 'w:person:aldo']]) }
    assert.equal(readCachedGraph('w', 'a'.repeat(64)), null, 'nothing kept yet')
    keepGraph('w', 'a'.repeat(64), graph)
    const back = readCachedGraph('w', 'a'.repeat(64))
    assert.deepEqual(back.nodes, graph.nodes)
    assert.equal(back.normalizedLabelIndex.get('aldo'), 'w:person:aldo', 'the label index is a map again')
    assert.equal(readCachedGraph('w', 'b'.repeat(64)), null, 'another pack or edition makes another graph')
    assert.equal(readCachedGraph('other', 'a'.repeat(64)), null)
    const file = list(folder).find((name) => name.endsWith('.json'))
    write(join(folder, file), '{"schema":1,"fingerprint":')
    assert.equal(readCachedGraph('w', 'a'.repeat(64)), null, 'a damaged file is built again, not read')
    assert.ok(!list(folder).some((name) => name.endsWith('.tmp')), 'no half-written file is left behind')
  } finally {
    useWorkGraphFolder(null)
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a model reply is an answer only when it is one JSON object holding an allowed word', async () => {
  const { answerField } = await import('../scripts/data/memex-node-chat.mjs')
  const same = (reply) => answerField(reply, 'same', ['yes', 'no', 'unsure'])
  assert.equal(same('{"same": "yes"}'), 'yes')
  assert.equal(same('```json\n{"same": "no"}\n```'), 'no')
  assert.equal(same('{"same": "yes" | "no" | "unsure"}'), null, 'the schema echoed back is no answer')
  assert.equal(same('No. I would not say {"same": "yes"} here.'), null, 'a yes inside prose is no answer')
  assert.equal(same('{"same": "no"} {"same": "yes"}'), null, 'two objects are no answer')
  assert.equal(same('{"same": "certainly"}'), null, 'a word outside the allowed ones')
  assert.equal(same('[{"same": "yes"}]'), null)
  assert.equal(same(undefined), null)
})

test('a cry after an opening exclamation or question mark starts a sentence and is no name', () => {
  // Bailén (Galdós), chapters 17, 26, 28 and 29.
  const units = [
    '—¡Viva España, Fernando VII y la Virgen de la Fuensanta!',
    '—¡Viva España! ¡Viva el rey Fernando! ¡Mueran los franceses!—exclamaron todos.',
    'Los gritos de «¡Viva España!, ¡Viva Fernando VII!» parecían sublime concierto.',
    'puesto que al fin hemos salido vencedores! ¡Viva España!',
    'venga el Emperador en persona a dirigir la guerra, España no podrá menos de someterse;',
    'porque si Francia tiene a Napoleón, España tiene a Santiago, que es, además de general, un santo.',
  ].map((text, index) => ({ book: 'c1', unit: String(index + 1), text }))
  const forms = mineNames(units).map((candidate) => candidate.form)
  assert.ok(!forms.includes('Viva España'), forms.join(', '))
  assert.ok(forms.includes('España'))
})
