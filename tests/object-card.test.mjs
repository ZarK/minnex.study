// The words and rules behind the one object card (src/components/objects/object-card-model.ts):
// the meta line, family in words from explicit relationships, the connection lists, the
// passage order and book grouping Reading's stepping relies on, the summary split, and which
// sections show. Rendering is checked in the running app; these pin the logic it consumes.

import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  const lastSegment = specifier.slice(lastSlash + 1)
  return lastSegment.includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // try the next extension, then fall through to default resolution below
      }
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const model = await import('../src/components/objects/object-card-model.ts')

const edge = (id, from, kind, to, extra = {}) => ({ id, from, to, kind, label: kind.replace(/-/g, ' '), status: 'asserted', evidence: [{}], ...extra })

test('lists of names read as a sentence and count what they leave out', () => {
  assert.equal(model.joinNames([]), '')
  assert.equal(model.joinNames(['Terah']), 'Terah')
  assert.equal(model.joinNames(['Ishmael', 'Isaac']), 'Ishmael and Isaac')
  assert.equal(model.joinNames(['Ishmael', 'Isaac', 'Zimran']), 'Ishmael, Isaac and Zimran')
  assert.equal(model.joinNames(['A', 'B', 'C', 'D']), 'A, B, C and 1 other')
  assert.equal(model.joinNames(['A', 'B', 'C', 'D', 'E', 'F']), 'A, B, C and 3 others')
  assert.equal(model.countLabel(1, 'passage'), '1 passage')
  assert.equal(model.countLabel(2622, 'passage'), '2,622 passages')
})

test('era spans read as approximate reader years across the BCE/CE boundary', () => {
  // Internal astronomical years: 0 is 1 BCE, -1999 is 2000 BCE, -1699 is 1700 BCE.
  assert.equal(model.approximateSpan(-1999, -1699), 'about 2000–1700 BCE')
  assert.equal(model.approximateSpan(-4, 100), 'about 5 BCE–100 CE')
  assert.equal(model.approximateSpan(0, 0), 'about 1 BCE')
  assert.equal(model.approximateSpan(1, 30), 'about 1–30 CE')
  assert.equal(model.approximateSpan(undefined, -585), 'about 586 BCE')
  assert.equal(model.approximateSpan(undefined, undefined), null)
  // An era reads in its source's own span words; the bracketed qualifier stays out of the line.
  assert.equal(model.eraSpanWords({ label: 'the age of the Patriarchs', startYear: -1999, endYear: -1700, timeLabel: 'c. 2000-1700 BCE (traditional)' }), 'about 2000–1700 BCE')
  assert.equal(model.eraSpanWords({ label: 'the New Testament era', startYear: -4, endYear: 100, timeLabel: 'c. 5 BCE-100 CE' }), 'about 5 BCE–100 CE')
  assert.equal(model.eraSpanWords({ label: 'an era', startYear: -1049, endYear: -1049, timeLabel: 'c. 1050 BCE' }), 'about 1050 BCE')
  assert.equal(model.eraSpanWords({ label: 'an era', startYear: -1049, endYear: -929, timeLabel: 'the monarchy' }), 'about 1050–930 BCE')
  assert.equal(model.eraIsDebated({ label: 'the Conquest era', startYear: -1399, endYear: -1100, timeLabel: 'c. 1400-1100 BCE (dating disputed)' }), true)
  assert.equal(model.eraIsDebated({ label: 'the United Monarchy', startYear: -1049, endYear: -930, timeLabel: 'c. 1050-930 BCE' }), false)
})

test('the meta line is kind · book · time · count, with the first passage named', () => {
  const era = { label: 'the age of the Patriarchs', startYear: -1999, endYear: -1700, timeLabel: 'c. 2000-1700 BCE (traditional)' }
  assert.deepEqual(
    model.entityMetaParts({ kind: 'person', bookLabel: 'Bible', era, passageCount: 299, firstPassageLabel: 'Genesis 11:26' }),
    ['Person', 'Bible', 'lived about 2000–1700 BCE', '299 passages, first in Genesis 11:26'],
  )
  assert.deepEqual(
    model.entityMetaParts({ kind: 'place', bookLabel: 'Bible', passageCount: 136, firstPassageLabel: 'Genesis 2:14' }),
    ['Place', 'Bible', '136 passages, first in Genesis 2:14'],
  )
  // Unknown book (still loading or removed) and no passages: the line says only what it knows.
  assert.deepEqual(model.entityMetaParts({ kind: 'group', bookLabel: null, passageCount: 0 }), ['Group'])
  assert.deepEqual(model.entityMetaParts({ kind: 'place', timeLabel: '750 BCE – 640 CE', passageCount: 1 }), ['Place', '750 BCE – 640 CE', '1 passage'])
  assert.equal(model.yourNotesLabel(2), '2 of your notes')
})

test('gender comes only from an explicit source category', () => {
  assert.equal(model.genderOf('Male'), 'male')
  assert.equal(model.genderOf('female'), 'female')
  assert.equal(model.genderOf('tribe-or-nation'), null)
  assert.equal(model.genderOf(undefined), null)
})

test('relationships read from the focus side, gendered only when the source says so, never "(inverse)"', () => {
  const parentOf = edge('e1', 'terah', 'parent-of', 'abraham')
  assert.equal(model.describeRelation(parentOf, 'abraham', 'male').phrase, 'Son of')
  assert.equal(model.describeRelation(parentOf, 'abraham', 'female').phrase, 'Daughter of')
  assert.equal(model.describeRelation(parentOf, 'abraham', null).phrase, 'Child of')
  assert.equal(model.describeRelation(parentOf, 'terah', 'male').phrase, 'Father of')
  assert.equal(model.describeRelation(edge('e2', 'abraham', 'partner-of', 'sarah', { symmetric: true }), 'sarah', 'female').phrase, 'Wife of')
  assert.equal(model.describeRelation(edge('e3', 'caleb', 'founder-of', 'hebron'), 'hebron', null).phrase, 'Founded by')
  assert.equal(model.describeRelation(edge('e4', 'joseph', 'member-of', 'house'), 'house', null).phrase, 'Includes')
  // A kind a newer book introduces reads forward by its own label and never guesses an inverse.
  const unknown = edge('e5', 'a', 'apprentice-to', 'b', { label: 'apprentice to' })
  assert.equal(model.describeRelation(unknown, 'a', null).phrase, 'Apprentice to')
  assert.equal(model.describeRelation(unknown, 'b', null).phrase, 'Linked with')
  for (const relation of [parentOf, unknown].map((candidate) => model.describeRelation(candidate, 'b', null)).filter(Boolean)) {
    assert.ok(!relation.phrase.includes('inverse'))
  }
  // Derived "mentioned together" links and edges elsewhere are not relationships of the focus.
  assert.equal(model.describeRelation(edge('co-mention:a|b', 'a', 'mentions', 'b'), 'a', null), null)
  assert.equal(model.describeRelation(edge('e6', 'x', 'parent-of', 'y'), 'a', null), null)
  assert.equal(model.describeRelation(edge('e7', 'terah', 'parent-of', 'abraham', { status: 'disputed' }), 'abraham', 'male').debated, true)
})

test('family in words puts parents, partners, siblings, then children, and counts the rest', () => {
  const edges = [
    edge('e1', 'abraham', 'parent-of', 'ishmael'),
    edge('e2', 'terah', 'parent-of', 'abraham'),
    edge('e3', 'abraham', 'partner-of', 'sarah', { symmetric: true }),
    edge('e4', 'abraham', 'parent-of', 'isaac'),
    edge('e5', 'abraham', 'sibling-of', 'nahor', { symmetric: true }),
    edge('e6', 'abraham', 'parent-of', 'zimran'),
    edge('e7', 'abraham', 'parent-of', 'jokshan'),
    edge('e8', 'abraham', 'founder-of', 'beersheba'),
    edge('co-mention:abraham|ur', 'abraham', 'mentions', 'ur'),
  ]
  const names = { ishmael: 'Ishmael', terah: 'Terah', sarah: 'Sarah', isaac: 'Isaac', nahor: 'Nahor', zimran: 'Zimran', jokshan: 'Jokshan', beersheba: 'Beersheba' }
  const relations = model.relationsOf(edges, 'abraham', 'male')
  assert.equal(
    model.familyInWords(relations, (id) => names[id]),
    'Son of Terah · Husband of Sarah · Brother of Nahor · Father of Ishmael, Isaac, Zimran and 1 other',
  )
  const closest = model.closestRelations(relations, 8)
  assert.deepEqual(closest.family.map((relation) => relation.otherId), ['terah', 'sarah', 'nahor', 'ishmael', 'isaac', 'zimran', 'jokshan'])
  assert.deepEqual(closest.others.map((relation) => `${relation.phrase} ${names[relation.otherId]}`), ['Founder of Beersheba'])
  const capped = model.closestRelations(relations, 3)
  assert.equal(capped.family.length + capped.others.length, 3)
  assert.equal(model.familyInWords(model.relationsOf([edge('e9', 'a', 'rules', 'b')], 'a', null), (id) => id), null)
})

test('often mentioned with ranks the derived links by shared passages, and connections are counted once each', () => {
  const edges = [
    { id: 'co-mention:a|b', from: 'a', to: 'b', evidence: [{}, {}] },
    { id: 'co-mention:a|c', from: 'c', to: 'a', evidence: [{}, {}, {}, {}] },
    { id: 'co-mention:a|d', from: 'a', to: 'd', evidence: [{}] },
    { id: 'kin', from: 'a', to: 'e', evidence: [{}] },
  ]
  assert.deepEqual(model.oftenMentionedWith(edges, 'a', 2).map((entry) => entry.otherId), ['c', 'b'])
  assert.equal(model.connectionCount([...edges, { id: 'kin-2', from: 'e', to: 'a' }, { id: 'loop', from: 'a', to: 'a' }], 'a'), 4)
})

test('passages are one per address, in reading order, numbered as Reading steps through them', () => {
  const references = [
    { start: 'bible:osis:GEN.17.5', displayAddress: 'Gen.17.5' },
    { start: 'bible:osis:GEN.11.26', displayAddress: 'Gen.11.26' },
    { start: 'bible:osis:GEN.17.5', displayAddress: 'Gen.17.5' },
    { start: 'bible:osis:EXO.3.6', displayAddress: 'Exo.3.6' },
  ]
  const rows = model.orderPassages(model.passagesOfRecord(references))
  assert.deepEqual(rows.map((row) => [row.displayAddress, row.item]), [['Genesis 11:26', 1], ['Genesis 17:5', 2], ['Exodus 3:6', 3]])
  const groups = model.groupPassagesByBook(rows)
  assert.deepEqual(groups.map((group) => [group.book, group.rows.length]), [['Genesis', 2], ['Exodus', 1]])
  // Addresses a reader cannot key keep the book's own order.
  const prose = model.orderPassages([
    { address: 'three-musketeers:chapter:ch-2.p4', displayAddress: 'Chapter 2, paragraph 4' },
    { address: 'three-musketeers:chapter:ch-1.p9', displayAddress: 'Chapter 1, paragraph 9' },
  ])
  assert.deepEqual(prose.map((row) => row.item), [1, 2])
  assert.equal(prose[0].displayAddress, 'Chapter 2, paragraph 4')
})

test('a short passage list opens every book; a long one opens only the first', () => {
  const rows = (book, count) => Array.from({ length: count }, (_unused, index) => ({ address: `${book}.${index}`, displayAddress: `${book} ${index + 1}`, item: index + 1 }))
  const short = model.groupPassagesByBook([...rows('Genesis', 10), ...rows('Exodus', 20)])
  assert.deepEqual([...model.initiallyOpenBooks(short)], ['Genesis', 'Exodus'])
  const long = model.groupPassagesByBook([...rows('Genesis', 20), ...rows('Exodus', 11)])
  assert.deepEqual([...model.initiallyOpenBooks(long)], ['Genesis'])
  assert.deepEqual([...model.initiallyOpenBooks([])], [])
})

test('the summary leads with its first sentences and keeps the rest reachable', () => {
  const text = 'Abraham, originally named Abram, was the patriarch. He lived c. 2000 BCE in Ur. God called him to leave. He became the father of many nations.\n\nA second paragraph.'
  const { lead, rest } = model.splitSummary(text, 3)
  assert.equal(lead, 'Abraham, originally named Abram, was the patriarch. He lived c. 2000 BCE in Ur. God called him to leave.')
  assert.equal(rest, 'He became the father of many nations.\n\nA second paragraph.')
  assert.deepEqual(model.splitSummary('One sentence only', 3), { lead: 'One sentence only', rest: '' })
  assert.deepEqual(model.splitSummary('   ', 3), { lead: '', rest: '' })
})

test('a summary that cites references with stops inside them leads with its whole sentence', () => {
  // STEPBible TIPNR's own summary for Rome, as the place page receives it.
  const rome = 'Rome was the capital of the Roman Empire, where Paul was imprisoned and wrote several epistles (Act.28.16; Rom. 1:7).'
  assert.deepEqual(model.splitSummary(rome, 3), { lead: rome, rest: '' })
  const twice = `${rome} Many believers lived there. Peter wrote from Babylon (1Pe.5.13). Paul hoped to visit.`
  const { lead, rest } = model.splitSummary(twice, 3)
  assert.equal(lead, `${rome} Many believers lived there. Peter wrote from Babylon (1Pe.5.13).`)
  assert.equal(rest, 'Paul hoped to visit.')
  // Every word is kept: what leads and what follows make up the text.
  for (const text of [rome, twice, 'No stop at the end', 'Ends (Gen.1.1).']) {
    const split = model.splitSummary(text, 1)
    assert.equal(`${split.lead} ${split.rest}`.trim(), text)
    assert.ok(text.startsWith(split.lead))
  }
})

test('sections show only with content, in the fixed order, with Sources & details always last', () => {
  assert.deepEqual(model.visibleEntitySections({ keyFacts: 0, passages: 0, connections: 0, notes: 0 }), ['sources'])
  assert.deepEqual(
    model.visibleEntitySections({ keyFacts: 2, passages: 299, connections: 8, notes: 2 }),
    ['key-facts', 'appears-in', 'connections', 'your-notes', 'sources'],
  )
  assert.deepEqual(model.visibleEntitySections({ keyFacts: 0, passages: 3, connections: 0, notes: 1 }), ['appears-in', 'your-notes', 'sources'])
})

test('key facts state only sourced rows, at most five', () => {
  const era = { label: 'the age of the Patriarchs', startYear: -1999, endYear: -1700, timeLabel: 'c. 2000-1700 BCE (traditional)' }
  assert.deepEqual(model.entityKeyFacts({ kind: 'person', family: 'Son of Terah', era, typeLabel: 'Prophet' }), [
    { label: 'Family', value: 'Son of Terah' },
    { label: 'When', value: 'The age of the Patriarchs, c. 2000-1700 BCE (traditional)' },
  ])
  assert.deepEqual(model.entityKeyFacts({ kind: 'group', typeLabel: 'Tribe or nation', memberCount: 12, memberOf: ['Israel'] }), [
    { label: 'Type', value: 'Tribe or nation' },
    { label: 'Member of', value: 'Israel' },
    { label: 'Members', value: '12 members' },
  ])
  assert.deepEqual(model.entityKeyFacts({ kind: 'place' }), [])
  assert.ok(model.entityKeyFacts({ kind: 'group', family: 'x', era, typeLabel: 't', memberOf: ['m'], memberCount: 3 }).length <= model.KEY_FACTS_LIMIT)
})

test('where sources differ, the reading in use follows the saved choice', () => {
  const readings = [{ key: 'kiriathaim-2', choiceNote: 'Preferred the installed alternative identification "Kiriathaim 2".' }]
  const choices = [
    { id: 'c1', targetId: 'place:kiriathaim', sourceNote: 'Preferred the installed alternative identification "Kiriathaim 2".' },
    { id: 'c2', targetId: 'place:kiriathaim', sourceNote: 'My own reading of the site.' },
  ]
  assert.equal(model.readingInUse({ preferredId: null, choices, readings, targetId: 'place:kiriathaim' }), 'default')
  assert.equal(model.readingInUse({ preferredId: 'c1', choices, readings, targetId: 'place:kiriathaim' }), 'kiriathaim-2')
  // A choice the reader saved some other way marks none of these readings.
  assert.equal(model.readingInUse({ preferredId: 'c2', choices, readings, targetId: 'place:kiriathaim' }), null)
  assert.equal(model.readingInUse({ preferredId: 'gone', choices, readings, targetId: 'place:kiriathaim' }), null)
  assert.equal(model.savedChoiceFor(choices, 'place:kiriathaim', readings[0].choiceNote)?.id, 'c1')
  assert.equal(model.savedChoiceFor(choices, 'place:other', readings[0].choiceNote), null)
})

test('a name outside the loaded connections reads from its id', () => {
  assert.equal(model.entityNameFromId('bible:tipnr:Mary@Act.12.12'), 'Mary')
  assert.equal(model.entityNameFromId('odyssey:person:odysseus'), 'Odysseus')
})
