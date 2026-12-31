// Checks the names builder makes on its entries, each found wrong in the quality check of a pack, and each tested on
// sentences of Rolf Boldrewood, "Robbery Under Arms" (1888, public domain), copied from the installed text: a horse
// is no person, a name the book prints after a title ("Master Warrigal") is, a word for a people used as an adjective and a title in the plural are no group, a given name the
// book gives to more than one person stays apart from the full name, and a Wikidata record found by a short form
// of the name of another person is no identity.

import assert from 'node:assert/strict'
import test from 'node:test'

import * as forms from '../server/corpus/name-forms.mjs'
import * as identity from '../server/corpus/name-identity.mjs'
import * as reading from '../server/corpus/name-reading.mjs'
import { wikidataClient } from '../scripts/data/wikidata-names.mjs'

const passage = [
  'There was old Rainbow always in the lead, playing with his bit and arching his neck.',
  'That’s young Termagant, a daughter of Mr. Rouncival’s racing mare of the same name.',
  'Starlight and Jim Marston rode on; Crib, the old dog, ran behind them.',
].join('\n')

test('a name a passage gives another kind ("animal", "horse") votes for no kind, and its entry is decided on excerpts', () => {
  const reply = '{"names":[["Rainbow","horse","Rainbow"],["Termagant","person","Termagant"],["Crib","animal","Crib"],["Jim Marston","person","Jim Marston"],["Starlight","person","Starlight"]]}'
  // The reference reading of the quality check still takes only the four kinds.
  assert.deepEqual(reading.namesInReply(reply, passage, { caseless: false }).map((name) => name.form), ['Termagant', 'Jim Marston', 'Starlight'])
  const names = reading.namesInReply(reply, passage, { caseless: false, otherKinds: true })
  assert.deepEqual(names.filter((name) => name.kind === 'other').map((name) => name.form), ['Rainbow', 'Crib'])
  // As the reading of the whole book gave Rainbow: 32 times a person, 4 times an animal or a horse.
  const entries = reading.gatherEntries([
    ...Array.from({ length: 32 }, () => ({ form: 'Rainbow', kind: 'person', full: 'Rainbow' })),
    ...Array.from({ length: 4 }, () => ({ form: 'Rainbow', kind: 'other', full: 'Rainbow' })),
    ...Array.from({ length: 5 }, () => ({ form: 'Jim Marston', kind: 'person', full: 'Jim Marston' })),
    { form: 'Neddy', kind: 'other', full: 'Neddy' },
  ])
  const byLabel = new Map(entries.map((entry) => [entry.label, entry]))
  assert.equal(byLabel.get('Rainbow').kind, 'person')
  assert.equal(byLabel.get('Rainbow').kindShare, 1, 'the other kind votes for nothing')
  assert.equal(byLabel.get('Rainbow').notName, 4)
  assert.equal(byLabel.get('Jim Marston').notName, 0)
  assert.equal(byLabel.has('Neddy'), false, 'a form no passage gave a kind of name makes no entry')
  assert.equal(reading.needsKindDecision({ ...byLabel.get('Jim Marston') }, { caseless: false }), false)
  assert.equal(reading.needsKindDecision({ ...byLabel.get('Rainbow'), forms: ['Rainbow', 'old Rainbow'] }, { caseless: false }), true, 'a passage called it an animal')
})

test('a person whose every form is one word is decided on excerpts: a horse has no family name', () => {
  // Termagant: twice a person in the reading, and a mare in both excerpts.
  const termagant = { label: 'Termagant', forms: ['Termagant'], kind: 'person', kindShare: 1, own: false, notName: 0 }
  assert.equal(reading.needsKindDecision(termagant, { caseless: false }), true)
  assert.equal(reading.needsKindDecision({ ...termagant, label: 'Jim Marston', forms: ['Jim Marston', 'Jim'] }, { caseless: false }), false)
  assert.equal(reading.needsKindDecision({ ...termagant, label: 'Jim Marston', forms: ['Jim Marston'], own: true }, { caseless: false }), true, 'a form held apart')
  assert.equal(reading.needsKindDecision({ ...termagant, label: '劉備', forms: ['劉備', '劉玄德'] }, { caseless: true }), true, 'every person of a caseless script')
  assert.equal(reading.needsKindDecision({ ...termagant, label: 'Jim Marston', forms: ['Jim Marston'], kindShare: 0.6 }, { caseless: false }), true, 'a split vote')
  assert.equal(reading.needsKindDecision({ ...termagant, kind: 'group', forms: ['Turon Star'] }, { caseless: false }), true, 'every group')
})

const masterText = [
  '“I don’t care about chestnuts myself,” says Master Billy, smoking a short pipe as if he was thirty.',
  'I believe that’s Master Warrigal, infernal scoundrel that he is.',
  'There’s not a man in the colony sharper looked after than Master Jim is this minute.',
  'And if you please who should come out of the hut last but Master Billy the Boy, as impudent as you like, with a pipe in his mouth.',
  'Starlight and Warrigal were out every day and all day.',
  'There was old Rainbow always in the lead, playing with his bit and arching his neck.',
].join('\n')

test('a person of one word the book also prints straight after a title is a person, and is not decided for that alone', () => {
  // As the reading gave them: Warrigal 90 times a person (the word also means a dingo), Rainbow a horse.
  const person = (label, entryForms) => ({ label, forms: entryForms, kind: 'person', kindShare: 1, own: false, notName: 0 })
  const warrigal = person('Warrigal', ['Warrigal'])
  const rainbow = person('Rainbow', ['Rainbow'])
  const entries = [warrigal, rainbow, person('Master Warrigal', ['Master Warrigal']), person('Billy the Boy', ['Master Billy the Boy', 'Billy the Boy', 'Billy']),
    person('Jim', ['Master Jim', 'Jim Marston', 'Jim']), person('Starlight', ['Starlight'])]
  const titles = forms.titlesBeforePeople(masterText, entries)
  assert.deepEqual([...titles], ['Master'], 'a given name is no title: "Jim" is a person\'s name on its own')
  assert.equal(forms.isPrintedAfterTitle(masterText, 'Warrigal', titles), true)
  assert.equal(forms.isPrintedAfterTitle(masterText, 'Rainbow', titles), false, '"old" before a horse is no title')
  assert.equal(forms.isPrintedAfterTitle(masterText, 'Starlight', titles), false)
  assert.equal(reading.needsKindDecision({ ...warrigal, afterTitle: true }, { caseless: false }), false)
  assert.equal(reading.needsKindDecision({ ...rainbow, afterTitle: false }, { caseless: false }), true)
  assert.equal(reading.needsKindDecision({ ...warrigal, afterTitle: true, notName: 4 }, { caseless: false }), true, 'a passage called it an animal')
  assert.equal(reading.needsKindDecision({ ...warrigal, afterTitle: true }, { caseless: true }), true, 'every person of a caseless script')
})

test('a decision that answers excerpt by excerpt is read: mostly "other" is other, one kind throughout is that kind', () => {
  const allowed = [...reading.NAME_KINDS, 'other']
  // The model's answer for "French" in the book: two adjectives, a "French convict" and the French as a group.
  const french = '```json\n[\n  {"kind": "other", "full": "French"},\n  {"kind": "person", "full": "A French convict"},\n  {"kind": "group", "full": "French"},\n  {"kind": "other", "full": "French leave"}\n]\n```'
  assert.equal(reading.kindInReply(french, allowed), 'other')
  assert.equal(reading.kindInReply('[{"kind": "place", "full": "Toledo"}, {"kind": "place", "full": "Toledo"}]', allowed), 'place')
  assert.equal(reading.kindInReply('[{"kind": "place", "full": "Sevilla"}, {"kind": "group", "full": "la Junta de Sevilla"}, {"kind": "group", "full": "los lanceros"}]', allowed), null, 'no one kind')
  assert.equal(reading.kindInReply('```json\n{"kind": "group", "full": "the Turon Star"}\n```', allowed), 'group')
  assert.equal(reading.kindInReply('[{"kind": "place", "full": "Adelaide"}, {"kind": "pla', allowed), null, 'cut short')
  assert.equal(reading.kindInReply('{"kind": "ship"}', allowed), null)
})

// Every form the book prints of "Honourable", and the names around it.
const honourables = [
  'it turned out he was the Honourable Mr. So-and-So, Captain This, or Major That.',
  'found out that his name was Dominick Devereux Wharton, the Honourable Mr. Wharton too, a younger son.',
  'the famous Starlight, who, under the cognomen of the Honourable Frank Haughton, has been for months a partner in this claim.',
  'it being rumoured that both Mr. Clifford and Mr. Hastings were entitled to that prefix; the Honourable Dominick Wharton said nothing.',
  'The crowd christened them “The Three Honourables.” The two Honourables walked over to the bar first of all.',
  'There were Germans, Swedes, Danes, Norwegians, Russians. Dan Moran rode up, and Dan Moran laughed.',
].join('\n')

test('a title in the plural for the people who hold it is no group; a people in the plural is one', () => {
  const person = (names) => ({ kind: 'person', forms: names })
  const personOf = new Map([
    ['Mr. Wharton', person(['Mr. Wharton', 'Dominick Wharton'])], ['Dominick Wharton', person(['Mr. Wharton', 'Dominick Wharton'])],
    ['Frank Haughton', person(['Frank Haughton'])], ['Mr. Clifford', person(['Mr. Clifford'])],
    ['Dan', person(['Dan'])], ['Moran', person(['Moran'])],
  ])
  assert.equal(forms.isTitleInThePlural(honourables, 'Honourables', personOf), true)
  assert.equal(forms.isTitleInThePlural(honourables, 'Germans', personOf), false)
  assert.equal(forms.isTitleInThePlural(honourables, 'Danes', personOf), false, 'Dan is a man before Moran, no title')
  assert.equal(forms.isTitleInThePlural(honourables, 'Honourable Frank Haughton', personOf), false, 'one word only')
})

test('a given name printed alone beside the full name that begins with it is found for its check', () => {
  const jim = { kind: 'person', forms: ['Jim Marston', 'old Jim', 'Jim'] }
  const starlight = { kind: 'person', forms: ['Starlight'] }
  const turon = { kind: 'place', forms: ['Turon River', 'Turon'] }
  const daly = { kind: 'person', forms: ['Mr. Daly', 'Daly'] }
  const found = forms.givenNamesOfFullNames([jim, starlight, turon, daly])
  assert.deepEqual(found.map(({ entry, form, full }) => [entry, form, full]), [[jim, 'Jim', 'Jim Marston']])
})

test('a record is an identity only when one of its names is the fullest printed name', () => {
  // Wikidata found "Madeleine Hughes" by her alias "Mad", a short form of Maddie Barnes.
  assert.equal(identity.recordFitsEntry({ label: 'Maddie Barnes', forms: ['Maddie Barnes', 'Mad'] }, ['Madeleine Hughes', 'Mad']), false)
  assert.equal(identity.recordFitsEntry({ label: 'Rolf Boldrewood', forms: ['Rolf Boldrewood'] }, ['Thomas Alexander Browne', 'Rolf Boldrewood']), true, 'found by its alias')
  assert.equal(identity.recordFitsEntry({ label: 'Gregorio de la Cuesta', forms: ['Gregorio de la Cuesta'] }, ['Gregorio García de la Cuesta']), true, 'fewer given names')
  assert.equal(identity.recordFitsEntry({ label: 'Castaños', forms: ['Castaños'] }, ['Francisco Javier Castaños']), true, 'the family name alone')
  assert.equal(identity.recordFitsEntry({ label: 'castanos', forms: ['castanos'] }, ['Francisco Javier Castaños']), true, 'case and diacritics')
  assert.equal(identity.recordFitsEntry({ label: 'R. Murray Smith', forms: ['R. Murray Smith'] }, ['Robert Murray Smith']), true, 'an initial')
  assert.equal(identity.recordFitsEntry({ label: 'Emperor Napoleon', forms: ['Emperor Napoleon', 'Napoleon'] }, ['Napoleon']), true, 'a title in front')
  assert.equal(identity.recordFitsEntry({ label: 'Jim Marston', forms: ['Jim Marston', 'old Jim', 'Jim'] }, ['Jim Bridger', 'Jim']), false, 'another man of the given name')
  assert.equal(identity.recordFitsEntry({ label: '魏主曹叡', forms: ['魏主曹叡'] }, ['曹叡'], { unspaced: true }), true)
  assert.equal(identity.recordFitsEntry({ label: '曹操', forms: ['曹操', '孟德'] }, ['曹丕'], { unspaced: true }), false)
  assert.equal(identity.recordFitsEntry({ label: 'Maddie', forms: ['Maddie', 'Mad'] }, ['Madeleine Hughes', 'Mad']), false, 'the longest of the one-word forms')
})

test('the people Wikidata gives for the printed forms carry the forms that found them', async () => {
  const kept = new Map([
    ['label\nperson\nen\nMaddie Barnes', []],
    ['label\nperson\nen\nMad', ['Q3275117', 'Q75938578']],
    ['item\nQ75938578', { qid: 'Q75938578', classes: ['Q5'], labels: { en: 'Madeleine Hughes' }, descriptions: { en: 'British noblewoman' }, born: 1840, point: null, country: null, sitelinks: 0 }],
    ['item\nQ3275117', { qid: 'Q3275117', classes: ['Q5'], labels: { en: 'Mad Professor' }, descriptions: {}, point: null, country: null, sitelinks: 9 }],
  ])
  const cache = { has: (key) => kept.has(key), get: (key) => kept.get(key), set: (key, value) => kept.set(key, value) }
  const client = wikidataClient({ cache, fetchImplementation: () => { throw new Error('no request: every answer is kept') } })
  const people = await client.people(['Maddie Barnes', 'Mad'], ['en'], { startYear: 1850, endYear: 1870 })
  assert.deepEqual(people.map((item) => [item.qid, item.foundBy]), [['Q3275117', ['Mad']], ['Q75938578', ['Mad']]])
  assert.equal(people.filter((item) => identity.recordFitsEntry({ label: 'Maddie Barnes', forms: ['Maddie Barnes', 'Mad'] }, [...Object.values(item.labels), ...item.foundBy])).length, 0)
})

test('a record whose label is one of the printed forms fits, though the fullest printed name spells it otherwise', () => {
  // The book prints "Napoleon Buonaparte"; the record's label is "Napoleon", and it has no alias of that spelling.
  const napoleon = { label: 'Napoleon Buonaparte', forms: ['Napoleon Buonaparte', 'Napoleon', 'Buonaparte'] }
  assert.equal(identity.recordFitsEntry(napoleon, ['Napoleon', 'Napoleon'], { labels: ['Napoleon'] }), true)
  // An alias the lookup found the record by is not enough: "Mad" is no name of Madeleine Hughes as a label is.
  assert.equal(identity.recordFitsEntry({ label: 'Maddie Barnes', forms: ['Maddie Barnes', 'Mad'] }, ['Madeleine Hughes', 'Mad'], { labels: ['Madeleine Hughes'] }), false)
  assert.equal(identity.recordFitsEntry({ label: 'Jim Marston', forms: ['Jim Marston', 'Jim'] }, ['Jim Bridger', 'Jim'], { labels: ['Jim Bridger'] }), false)
})
