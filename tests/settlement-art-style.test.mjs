// The illustration a city's card shows (server/atlas/world/settlement-art-style.mjs), chosen from
// the city and settlement art pack's reviewed tables only. The records below are pinned rows of
// the reviewed pack (2026-08-25, build 1d7e64b6…): Rome's, Karakorum's and Constantinople's place
// rows, the Roman and Mongol Empire realm rows, their era bands, and the review's hold for
// Byzantine Constantinople. Rows written for a single test say so.

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createSettlementArtStyles,
  regionalTraditions,
  settlementArtSizeClass,
  settlementPortraitAssetKey,
} from '../server/atlas/world/settlement-art-style.mjs'

const ERA_BANDS = [
  { family: 'greco-roman', era: 'archaic', startYear: -799, endYear: -480, sourceIds: ['memex-settlement-art-program'] },
  { family: 'greco-roman', era: 'classical', startYear: -479, endYear: -27, sourceIds: ['memex-settlement-art-program'] },
  { family: 'greco-roman', era: 'imperial', startYear: -26, endYear: 476, sourceIds: ['memex-settlement-art-program'] },
  { family: 'steppe', era: 'mongol', startYear: 1206, endYear: 1368, sourceIds: ['memex-settlement-art-program'] },
  { family: 'islamic-medina', era: 'ottoman', startYear: 1299, endYear: 1922, sourceIds: ['memex-settlement-art-program'] },
  { family: 'modern', era: 'contemporary', startYear: 1990, endYear: null, sourceIds: ['memex-settlement-art-program'] },
]

const SETTLEMENT_MAPPINGS = [
  {
    settlementKey: 'rome', family: 'greco-roman', era: 'imperial', startYear: 100, endYear: 100, sizeOverride: 'metropolis',
    sourceIds: ['wikidata-q220-r2532854751', 'wikidata-q2277-r2534497255'], identityIds: ['pleiades:423025', 'wikidata:Q220'], note: null,
  },
  {
    settlementKey: 'karakorum', family: 'steppe', era: 'mongol', startYear: 1240, endYear: 1240, sizeOverride: 'city',
    sourceIds: ['unesco-orkhon-1081', 'wikidata-q62677-r2522091772'], identityIds: ['wikidata:Q62677'],
    note: 'The Wikidata point has weak statement provenance and is only a representative archaeological-site point.',
  },
  {
    settlementKey: 'constantinople', family: 'greco-roman', era: 'imperial', startYear: 330, endYear: 476, sizeOverride: null,
    sourceIds: ['ibb-istanbul-offering-circular-2022', 'unesco-istanbul-356', 'wikidata-q16869-r2523392602'], identityIds: ['wikidata:Q16869', 'pleiades:520998'], note: null,
  },
  {
    settlementKey: 'constantinople', family: 'islamic-medina', era: 'ottoman', startYear: 1453, endYear: 1922, sizeOverride: null,
    sourceIds: ['ibb-istanbul-offering-circular-2022', 'unesco-istanbul-356', 'wikidata-q16869-r2523392602'], identityIds: ['wikidata:Q16869', 'pleiades:520998'],
    note: 'This art family reflects the Ottoman monumental layer. It does not erase surviving Byzantine fabric.',
  },
  {
    settlementKey: 'constantinople', family: 'modern', era: 'contemporary', startYear: 1990, endYear: null, sizeOverride: null,
    sourceIds: ['ibb-istanbul-offering-circular-2022', 'unesco-istanbul-356'], identityIds: ['wikidata:Q406', 'pleiades:520998'], note: null,
  },
]

const TERRITORY_MAPPINGS = [
  {
    sourceId: null, sourceRecord: null, seshatId: null, wikidataId: 'Q2277', family: 'greco-roman', era: 'imperial', startYear: -26, endYear: 395,
    sourceIds: ['memex-settlement-art-program', 'wikidata-q2277-r2534497255'],
    note: 'A territory fallback is a broad product display interpretation. Exact settlement mappings take priority, and unmapped local traditions remain neutral.',
  },
  {
    sourceId: null, sourceRecord: null, seshatId: null, wikidataId: 'Q12557', family: 'steppe', era: 'mongol', startYear: 1206, endYear: 1368,
    sourceIds: ['memex-settlement-art-program', 'unesco-orkhon-1081', 'wikidata-q12557-r2532535339'],
    note: 'A territory fallback is a broad product display interpretation. Exact settlement mappings take priority, and culturally distinct places remain neutral without a reviewed exact row.',
  },
]

const DECOR_RULES = [
  {
    id: 'constantinople-byzantine-neutral-gap', decision: 'neutral-family', settlementKey: 'constantinople', startYear: 477, endYear: 1452,
    reason: 'The S3 taxonomy has no medieval Byzantine family. Do not substitute high-medieval-european or islamic-medina without a reviewed mapping.',
    sourceIds: ['memex-settlement-art-program', 'unesco-istanbul-356'],
  },
  {
    id: 'flourish-ship-classical-mediterranean', kind: 'flourish', flourishKind: 'period-ship', assetKey: 'decor.period-ship.classical-oared',
    startYear: -1199, endYear: 499, longitudeRanges: [[-20, 50]], latitudeRange: [15, 60], waterOnly: true, priority: 10, scale: 1.3, sourceIds: ['memex-map-decor-program'],
  },
]

const SIZES = ['farmstead', 'hamlet', 'village', 'town', 'city', 'metropolis']
const PORTRAITS = new Set(ERA_BANDS.flatMap((band) => SIZES.map((size) => settlementPortraitAssetKey(band.family, band.era, size))))

const styles = createSettlementArtStyles({ eraBands: ERA_BANDS, settlementMappings: SETTLEMENT_MAPPINGS, territoryMappings: TERRITORY_MAPPINGS, decorRules: DECOR_RULES }, PORTRAITS)
const ROMAN_EMPIRE = { name: 'Roman Empire', sourceId: 'cliopatria', sourceRecord: 1214, wikidataId: 'Q2277', seshatId: null }
const MONGOL_EMPIRE = { name: 'Mongol Empire', sourceId: 'cliopatria', sourceRecord: 5633, wikidataId: 'Q12557', seshatId: null }
const rome = { key: 'rome', identities: [{ system: 'wikidata', value: 'Q220' }, { system: 'pleiades', value: '423025' }] }
const constantinople = { key: 'constantinople', identities: [{ system: 'wikidata', value: 'Q16869' }, { system: 'pleiades', value: '520998' }] }
const karakorum = { key: 'karakorum', identities: [{ system: 'wikidata', value: 'Q62677' }] }
// Cities of the world map the pack has no reviewed row for, with the identifiers they carry.
const kaifeng = { key: 'kaifeng', identities: [{ system: 'wikidata', value: 'Q207520' }] }
const jerusalem = { key: 'jerusalem', identities: [{ system: 'wikidata', value: 'Q1218' }, { system: 'pleiades', value: '687928' }] }

test('the drawn size follows the recorded population, and no population means no size', () => {
  assert.equal(settlementArtSizeClass(0), 'farmstead')
  assert.equal(settlementArtSizeClass(249), 'farmstead')
  assert.equal(settlementArtSizeClass(250), 'hamlet')
  assert.equal(settlementArtSizeClass(2_000), 'village')
  assert.equal(settlementArtSizeClass(9_999), 'village')
  assert.equal(settlementArtSizeClass(10_000), 'town')
  assert.equal(settlementArtSizeClass(50_000), 'city')
  assert.equal(settlementArtSizeClass(250_000), 'metropolis')
  assert.equal(settlementArtSizeClass(1_000_000), 'metropolis')
  assert.equal(settlementArtSizeClass(null), null)
  assert.equal(settlementArtSizeClass(Number.NaN), null)
  assert.equal(settlementArtSizeClass(-5), null)
})

test('a place reviewed for the year gets its own style, at the size the review sets', () => {
  const portrait = styles.portraitFor({ settlement: rome, year: 100, population: 1_000_000, realms: [ROMAN_EMPIRE] })
  assert.equal(portrait.status, 'styled')
  assert.equal(portrait.assetKey, 'settlement-portrait.greco-roman.imperial.metropolis')
  assert.equal(portrait.basis, 'place')
  assert.equal(portrait.sizeBasis, 'size-override')
  assert.equal(portrait.realm, null)
  // The place's own sources and the art program behind the era's drawings.
  assert.deepEqual(portrait.sourceIds, ['wikidata-q220-r2532854751', 'wikidata-q2277-r2534497255', 'memex-settlement-art-program'])
})

test('a realm row carries a place\'s reviewed tradition across the realm\'s years, at the size of its recorded population', () => {
  // Rome is reviewed in the Greco-Roman style for 100 CE; the Roman Empire's row carries that
  // style across the empire's years.
  const portrait = styles.portraitFor({ settlement: rome, year: 101, population: 1_000_000, realms: [ROMAN_EMPIRE] })
  assert.equal(portrait.status, 'styled')
  assert.equal(portrait.basis, 'realm')
  assert.deepEqual(portrait.realm, { name: 'Roman Empire', wikidataId: 'Q2277' })
  assert.equal(portrait.sizeBasis, 'population')
  assert.equal(portrait.assetKey, 'settlement-portrait.greco-roman.imperial.metropolis')
  assert.equal(styles.portraitFor({ settlement: rome, year: -20, population: 300_000, realms: [ROMAN_EMPIRE] }).assetKey, 'settlement-portrait.greco-roman.imperial.metropolis')
  // Karakorum, reviewed in the steppe style for 1240, through the Mongol Empire's years.
  const steppe = styles.portraitFor({ settlement: karakorum, year: 1260, population: 20_000, realms: [MONGOL_EMPIRE] })
  assert.equal(steppe.assetKey, 'settlement-portrait.steppe.mongol.town')
  assert.equal(steppe.basis, 'realm')
  // The realm row covers only its own years, and only while the place lies within the realm.
  assert.deepEqual(styles.portraitFor({ settlement: rome, year: 400, population: 60_000, realms: [ROMAN_EMPIRE] }), { status: 'unstyled', reason: 'no-style' })
  assert.deepEqual(styles.portraitFor({ settlement: rome, year: 101, population: 1_000_000, realms: [] }), { status: 'unstyled', reason: 'no-style' })
})

test('a realm row never gives a city a tradition the pack has not reviewed it in', () => {
  // The Mongol Empire's row keeps culturally distinct places neutral without a reviewed row:
  // Kaifeng in 1250 gets no steppe camp.
  assert.deepEqual(styles.portraitFor({ settlement: kaifeng, year: 1250, population: 90_000, realms: [MONGOL_EMPIRE] }), { status: 'unstyled', reason: 'no-style' })
  // The Roman Empire's row keeps unmapped local traditions neutral: Jerusalem in 100 CE.
  assert.deepEqual(styles.portraitFor({ settlement: jerusalem, year: 100, population: 30_000, realms: [ROMAN_EMPIRE] }), { status: 'unstyled', reason: 'no-style' })
  // A place reviewed only in another tradition is not drawn in the realm's either: Rome under a
  // realm row of the steppe style written for this test.
  const realmRowInOtherTradition = createSettlementArtStyles({
    eraBands: ERA_BANDS,
    settlementMappings: SETTLEMENT_MAPPINGS.filter((mapping) => mapping.settlementKey === 'rome'),
    territoryMappings: [{ ...TERRITORY_MAPPINGS[1], wikidataId: 'Q-test', startYear: 100, endYear: 200 }],
    decorRules: [],
  }, PORTRAITS)
  assert.deepEqual(realmRowInOtherTradition.portraitFor({ settlement: rome, year: 150, population: 1_000_000, realms: [{ ...MONGOL_EMPIRE, wikidataId: 'Q-test' }] }), { status: 'unstyled', reason: 'no-style' })
})

test('no culture is ever guessed for an unreviewed place; a styled place without a recorded size is drawn as a village', () => {
  // Paris in 1627: no reviewed row, no reviewed realm.
  assert.deepEqual(styles.portraitFor({ settlement: { key: 'paris', identities: [{ system: 'wikidata', value: 'Q90' }] }, year: 1627, population: 400_000, realms: [] }), { status: 'unstyled', reason: 'no-style' })
  // Rome's realm style applies, but the city has no recorded population in the year.
  const noSize = styles.portraitFor({ settlement: rome, year: 150, population: null, realms: [ROMAN_EMPIRE] })
  assert.equal(noSize.status, 'styled')
  assert.equal(noSize.sizeClass, 'village')
  assert.equal(noSize.sizeBasis, 'unrecorded')
})

test('a reviewed hold only keeps the place from its own rows: it gets the generic art of its region', () => {
  // Until a held place has art of its own, the card shows its region's tradition for the year.
  const held = styles.portraitFor({ settlement: { ...constantinople, longitude: 28.98, latitude: 41.01 }, year: 900, population: 500_000, realms: [] })
  assert.notEqual(held.reason, 'held')
  if (held.status === 'styled') assert.equal(held.basis, 'region')
  // Before and after the hold the reviewed rows apply.
  assert.equal(styles.portraitFor({ settlement: constantinople, year: 400, population: 400_000, realms: [ROMAN_EMPIRE] }).basis, 'place')
  const ottoman = styles.portraitFor({ settlement: constantinople, year: 1600, population: 700_000, realms: [] })
  assert.equal(ottoman.assetKey, 'settlement-portrait.islamic-medina.ottoman.metropolis')
  assert.match(ottoman.note, /Ottoman monumental layer/)
  // An open-ended row covers today.
  assert.equal(styles.portraitFor({ settlement: constantinople, year: 2020, population: 15_000_000, realms: [] }).assetKey, 'settlement-portrait.modern.contemporary.metropolis')
})

test('rows join a place kept under another key only by a shared exact identifier', () => {
  const sameRome = { key: 'reba:00000000000000000000', identities: [{ system: 'wikidata', value: 'Q220' }] }
  assert.equal(styles.portraitFor({ settlement: sameRome, year: 100, population: 1_000_000, realms: [] }).basis, 'place')
  // Sharing a name or a neighbourhood is not an identity.
  const otherPlace = { key: 'romea', identities: [{ system: 'geonames', value: '3169070' }] }
  assert.equal(styles.portraitFor({ settlement: otherPlace, year: 100, population: 1_000_000, realms: [] }).status, 'unstyled')
})

test('two different styles for the same place and year cancel each other', () => {
  // Written for this test: a place reviewed in two traditions, and a second realm row in the
  // other one that overlaps the Roman Empire's years.
  const conflicting = createSettlementArtStyles({
    eraBands: ERA_BANDS,
    settlementMappings: [
      { ...SETTLEMENT_MAPPINGS[0], settlementKey: 'x', identityIds: [], startYear: 50, endYear: 50 },
      { ...SETTLEMENT_MAPPINGS[1], settlementKey: 'x', identityIds: [], startYear: 60, endYear: 60 },
    ],
    territoryMappings: [...TERRITORY_MAPPINGS, { ...TERRITORY_MAPPINGS[1], wikidataId: 'Q-test', startYear: 100, endYear: 200 }],
    decorRules: [],
  }, PORTRAITS)
  const realms = [ROMAN_EMPIRE, { ...MONGOL_EMPIRE, wikidataId: 'Q-test' }]
  assert.deepEqual(conflicting.portraitFor({ settlement: { key: 'x', identities: [] }, year: 150, population: 60_000, realms }), { status: 'unstyled', reason: 'ambiguous' })
})

test('a drawing the pack does not hold is never asked for', () => {
  const missing = createSettlementArtStyles({ eraBands: ERA_BANDS, settlementMappings: SETTLEMENT_MAPPINGS, territoryMappings: [], decorRules: [] }, new Set())
  const portrait = missing.portraitFor({ settlement: rome, year: 100, population: 1_000_000, realms: [] })
  assert.equal(portrait.status, 'unstyled')
  assert.equal(portrait.reason, 'no-image')
})

test('realms are looked up only for a place reviewed in a realm\'s tradition, in years no row of its own covers', () => {
  const none = { wikidataIds: [], seshatIds: [], sourceRecords: [] }
  assert.deepEqual(styles.realmIdentitiesFor(rome, 101), { wikidataIds: ['Q2277'], seshatIds: [], sourceRecords: [] })
  assert.deepEqual(styles.realmIdentitiesFor(karakorum, 1250), { wikidataIds: ['Q12557'], seshatIds: [], sourceRecords: [] })
  // Rome's own row covers 100 CE; the hold covers Constantinople in 900; the realm rows cover
  // neither 800 nor, for Rome, the Mongol years.
  assert.deepEqual(styles.realmIdentitiesFor(rome, 100), none)
  assert.deepEqual(styles.realmIdentitiesFor(constantinople, 900), none)
  assert.deepEqual(styles.realmIdentitiesFor(rome, 800), none)
  assert.deepEqual(styles.realmIdentitiesFor(rome, 1250), none)
  // A place with no reviewed row never needs its realms.
  assert.deepEqual(styles.realmIdentitiesFor(kaifeng, 1250), none)
  assert.deepEqual(styles.realmIdentitiesFor(jerusalem, 100), none)
})

test('the southern Levant draws in its own tradition, the Nile valley in the Egyptian one', () => {
  // Jericho and Gaza lie east of the Egyptian box; Cairo and the Delta lie inside it.
  assert.equal(regionalTraditions(35.44, 31.87)[0], 'levantine')
  assert.equal(regionalTraditions(34.47, 31.5)[0], 'levantine')
  assert.equal(regionalTraditions(31.24, 30.04)[0], 'egyptian')
})
