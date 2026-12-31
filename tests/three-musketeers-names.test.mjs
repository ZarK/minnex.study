// Reviewed people, places, and the Paris-to-London journey in The Three Musketeers,
// over the verbatim Standard Ebooks fixture chapters.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { buildThreeMusketeersPlaceIndex } from '../server/atlas/three-musketeers-places.mjs'
import { parseStandardEbooksPackage, parseStandardEbooksWork } from '../server/corpus/chaptered-prose.mjs'
import { attestNameClaims, compileNameClaims, findNameClaims } from '../server/corpus/prose-names.mjs'
import { historicalLiteratureAdapter as musketeersAdapter } from '../server/corpus/historical-literature-adapter.mjs'
import { historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import {
  annotateThreeMusketeers,
  NAME_REVIEW_SOURCE,
  THREE_MUSKETEERS_PEOPLE,
  THREE_MUSKETEERS_PLACES,
} from '../server/corpus/three-musketeers-names.mjs'
import { deriveThreeMusketeersNodes } from '../server/graph/three-musketeers-graph.mjs'

const fixtureRoot = new URL('./fixtures/three-musketeers/', import.meta.url)
const fixtureIds = ['preface', 'chapter-1', 'chapter-14', 'chapter-20', 'chapter-21', 'chapter-26', 'epilogue']
const fixtureText = new Map(fixtureIds.map((assetId) => [
  assetId,
  readFileSync(new URL(`${assetId}.xhtml`, fixtureRoot), 'utf8'),
]))
const endnotes = readFileSync(new URL('endnotes.xhtml', fixtureRoot), 'utf8')
const packageText = readFileSync(new URL('content.opf', fixtureRoot), 'utf8')
const assets = [
  ...fixtureIds.map((assetId) => ({ assetId, bytes: Buffer.from(fixtureText.get(assetId), 'utf8') })),
  { assetId: 'endnotes', bytes: Buffer.from(endnotes, 'utf8') },
  { assetId: 'package', bytes: Buffer.from(packageText, 'utf8') },
]
const parsed = annotateThreeMusketeers(parseStandardEbooksWork(
  fixtureIds.map((assetId) => ({ assetId, text: fixtureText.get(assetId) })),
  { endnotes, edition: parseStandardEbooksPackage(packageText), divisionPath: historicalLiteratureEdition('three-musketeers', 'robson-standard-ebooks').divisionPath },
))

const PERSON_CATEGORIES = new Set([
  'historical figure',
  'character drawn from a historical figure',
  'fictional character',
])
const STANDINGS = new Set(['historical', 'composite', 'fictional'])
const CONFIDENCES = new Set(['high', 'medium', 'low'])
const REVIEWED_CLAIMS = [
  ...THREE_MUSKETEERS_PEOPLE.map((claim) => ({ ...claim, kind: 'person' })),
  ...THREE_MUSKETEERS_PLACES.map((claim) => ({ ...claim, kind: 'place' })),
]

function unitAt(bookSlug, token) {
  const book = parsed.books.find((candidate) => candidate.slug === bookSlug)
  return book?.units.find((unit) => unit.unit === String(token))
}

function cloneBooks(books) {
  return books.map((book) => ({
    slug: book.slug,
    units: book.units.map((unit) => ({ unit: unit.unit, text: unit.text })),
  }))
}

function booksFromUnit(bookSlug, unit) {
  return [{ slug: bookSlug, units: [{ unit: unit.unit, text: unit.text }] }]
}

function assertSpansDoNotOverlap(spans) {
  const ordered = [...spans].sort((left, right) => left.start - right.start)
  for (let index = 1; index < ordered.length; index += 1) {
    assert.ok(ordered[index].start >= ordered[index - 1].end, 'name spans overlap')
  }
}

test('adapter.parseEdition refuses an incomplete spine by name instead of reading a shorter book', () => {
  assert.throws(() => musketeersAdapter.parseEdition(assets, { id: 'robson-standard-ebooks', workId: 'three-musketeers' }), /The file chapter-2 is missing/u)
})

test('the longest printed form wins and name spans never overlap', () => {
  const unit = unitAt('c26', '2')
  assert.ok(unit?.text.includes('Madame Bonacieux'), 'the fixture prints Madame Bonacieux')
  const claims = [
    { key: 'a', label: 'Madame Bonacieux', kind: 'person', matchNames: ['Madame Bonacieux'] },
    { key: 'b', label: 'Bonacieux', kind: 'person', matchNames: ['Bonacieux'] },
  ]
  const books = booksFromUnit('c26', unit)
  const attested = attestNameClaims(books, claims)
  const spans = books[0].units[0].spans
  const start = unit.text.indexOf('Madame Bonacieux')
  const end = start + 'Madame Bonacieux'.length
  assert.deepEqual(attested.get('a'), [{ book: 'c26', unit: '2' }])
  assert.deepEqual(attested.get('b'), [])
  assert.equal(spans.length, 1)
  assert.equal(spans[0].key, 'a')
  assert.equal(spans[0].start, start)
  assert.equal(spans[0].end, end)
  assertSpansDoNotOverlap(spans)
})

test('elision apostrophes attest d’Artagnan and block a bare Artagnan', () => {
  const unit = unitAt('c20', '61')
  assert.ok(unit.text.includes('d’Artagnan') && unit.text.includes('D’Artagnan'))
  const named = [{ key: 'd-artagnan', label: 'd’Artagnan', kind: 'person', matchNames: ['d’Artagnan', 'D’Artagnan'] }]
  const namedBooks = booksFromUnit('c20', unit)
  const attested = attestNameClaims(namedBooks, named)
  assert.deepEqual(attested.get('d-artagnan'), [{ book: 'c20', unit: '61' }])
  const printed = namedBooks[0].units[0].spans.map((span) => unit.text.slice(span.start, span.end))
  assert.ok(printed.includes('d’Artagnan'))
  assert.ok(printed.includes('D’Artagnan'))
  assert.ok(printed.every((form) => form === 'd’Artagnan' || form === 'D’Artagnan'))

  const bare = [{ key: 'artagnan', label: 'Artagnan', kind: 'person', matchNames: ['Artagnan'] }]
  const bareBooks = booksFromUnit('c20', unit)
  const bareAttested = attestNameClaims(bareBooks, bare)
  assert.deepEqual(bareAttested.get('artagnan'), [])
  assert.equal(bareBooks[0].units[0].spans, undefined)
})

test('a form two claims share is ambiguous and attests neither', () => {
  const claims = [
    { key: 'a', label: 'Buckingham', kind: 'person', matchNames: ['Buckingham'] },
    { key: 'b', label: 'The duke', kind: 'person', matchNames: ['Buckingham'] },
  ]
  const compiled = compileNameClaims(claims)
  assert.deepEqual(compiled.ambiguousForms, ['Buckingham'])
  assert.equal(compiled.claimByForm.has('Buckingham'), false)

  const unit = unitAt('c21', '32')
  assert.ok(unit.text.includes('Buckingham'))
  const books = booksFromUnit('c21', unit)
  const attested = attestNameClaims(books, claims)
  assert.deepEqual(attested.get('a'), [])
  assert.deepEqual(attested.get('b'), [])
  assert.equal(books[0].units[0].spans, undefined)
})

test('an all-lowercase form is rejected', () => {
  assert.throws(
    () => compileNameClaims([{ key: 'paris', label: 'Paris', kind: 'place', matchNames: ['paris'] }]),
    /must carry a capitalized printed name/,
  )
})

test('span offsets slice the unit text to exactly the printed form', () => {
  const unit = unitAt('c26', '2')
  const claims = [
    { key: 'a', label: 'Madame Bonacieux', kind: 'person', matchNames: ['Madame Bonacieux'] },
    { key: 'b', label: 'Bonacieux', kind: 'person', matchNames: ['Bonacieux'] },
  ]
  const books = booksFromUnit('c26', unit)
  attestNameClaims(books, claims)
  for (const span of books[0].units[0].spans) {
    const printed = unit.text.slice(span.start, span.end)
    const claim = claims.find((candidate) => candidate.key === span.key)
    assert.ok(claim.matchNames.includes(printed), printed)
  }
})

test('findNameClaims returns the same attestations as attestNameClaims without adding spans', () => {
  const foundBooks = cloneBooks(parsed.books)
  const attestedBooks = cloneBooks(parsed.books)
  const found = findNameClaims(foundBooks, REVIEWED_CLAIMS)
  const attested = attestNameClaims(attestedBooks, REVIEWED_CLAIMS)
  assert.deepEqual([...found.entries()], [...attested.entries()])
  for (const book of foundBooks) {
    for (const unit of book.units) assert.equal(unit.spans, undefined)
  }
  assert.ok(attestedBooks.some((book) => book.units.some((unit) => unit.spans?.length > 0)))
})

test('annotateThreeMusketeers marks the journey paragraphs and reviewed entities', () => {
  const chantilly = unitAt('c20', '4')
  const beauvais = unitAt('c20', '13')
  const crevecoeur = unitAt('c20', '24')
  const calais = unitAt('c20', '51')
  const dover = unitAt('c20', '133')
  assert.ok(chantilly.spans.some((span) => span.key === 'chantilly'))
  assert.ok(beauvais.spans.some((span) => span.key === 'beauvais'))
  assert.ok(crevecoeur.spans.some((span) => span.key === 'crevecoeur'))
  assert.ok(crevecoeur.spans.some((span) => span.key === 'amiens'))
  assert.ok(calais.spans.some((span) => span.key === 'calais'))
  assert.ok(dover.spans.some((span) => span.key === 'dover'))
  assert.match(chantilly.text, /Chantilly/)
  assert.match(beauvais.text, /Beauvais/)
  assert.match(crevecoeur.text, /Crèvecoeur/)
  assert.match(crevecoeur.text, /Amiens/)
  assert.match(calais.text, /Calais/)
  assert.match(dover.text, /Dover/)
  const claimByKey = new Map(REVIEWED_CLAIMS.map((claim) => [claim.key, claim]))
  for (const unit of [chantilly, beauvais, crevecoeur, calais, dover]) {
    assertSpansDoNotOverlap(unit.spans)
    for (const span of unit.spans) {
      const printed = unit.text.slice(span.start, span.end)
      assert.ok(claimByKey.get(span.key).matchNames.includes(printed), printed)
    }
  }

  assert.ok(parsed.entities.length > 0)
  for (const entity of parsed.entities) {
    assert.equal(typeof entity.key, 'string')
    assert.equal(typeof entity.label, 'string')
    assert.ok(entity.kind === 'person' || entity.kind === 'place', entity.key)
    assert.equal(entity.source, NAME_REVIEW_SOURCE.label)
    assert.ok(Array.isArray(entity.attestations) && entity.attestations.length > 0, entity.key)
    assert.equal(entity.ambiguous, false)
    if (entity.kind === 'person') {
      assert.ok(PERSON_CATEGORIES.has(entity.corpusCategory), entity.key)
    }
  }
  const dartagnan = parsed.entities.find((entity) => entity.key === 'd-artagnan')
  assert.equal(dartagnan.basedOn.qid, 'Q744183')
  assert.equal(dartagnan.corpusCategory, 'character drawn from a historical figure')
})

test('reviewed people and places keep unique keys, unique forms, and honest coordinates', () => {
  const keys = new Set()
  const forms = new Map()
  for (const claim of REVIEWED_CLAIMS) {
    assert.ok(!keys.has(claim.key), `duplicate claim key ${claim.key}`)
    keys.add(claim.key)
    for (const form of claim.matchNames) {
      assert.ok(/\p{Lu}/u.test(form), `form “${form}” of ${claim.key} has no capital letter`)
      const owner = forms.get(form)
      assert.ok(!owner || owner === claim.key, `form “${form}” is shared by ${owner} and ${claim.key}`)
      forms.set(form, claim.key)
    }
  }
  for (const place of THREE_MUSKETEERS_PLACES) {
    assert.match(place.qid, /^Q\d+$/)
    const [longitude, latitude] = place.point
    assert.ok(longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90, place.key)
    assert.ok(CONFIDENCES.has(place.confidence), place.key)
  }
  for (const person of THREE_MUSKETEERS_PEOPLE) {
    assert.ok(STANDINGS.has(person.standing), person.key)
    if (person.standing === 'composite') assert.match(person.basedOn.qid, /^Q\d+$/)
  }
})

test('the place index locates Chantilly and Dover from the printed names', () => {
  const { index, places, byKey } = buildThreeMusketeersPlaceIndex(
    parsed,
    musketeersAdapter,
    'three-musketeers',
    'robson-standard-ebooks',
  )
  const here = index.get('historical-literature:prose:three-musketeers/c20/u4')
  assert.ok(here, 'chapter-20.4 is in the place index')
  const chantilly = here.find((place) => place.label === 'Chantilly')
  const claim = THREE_MUSKETEERS_PLACES.find((place) => place.key === 'chantilly')
  assert.ok(chantilly)
  assert.equal(chantilly.geometry.kind, 'point')
  assert.equal(chantilly.geometry.crs, 'wgs84')
  assert.ok(chantilly.geometry.source.url.endsWith(claim.qid))
  assert.ok(byKey.get('dover'))
  for (const place of places) {
    assert.ok(place.corpusRefs.length > 0, place.label)
    for (const reference of place.corpusRefs) {
      assert.match(reference.displayAddress, /^(Chapter \d+|Preface|Epilogue), paragraph \d+$/)
    }
  }
})

test('graph nodes use person and place ids and keep Wikidata identities', () => {
  const nodes = deriveThreeMusketeersNodes(parsed, 'robson-standard-ebooks')
  for (const node of nodes) {
    assert.match(node.id, /^three-musketeers:(person|place):/)
    assert.equal(node.id, `three-musketeers:${node.kind}:${node.id.split(':')[2]}`)
  }
  assert.ok(nodes.some((node) => node.id.startsWith('three-musketeers:person:')))
  assert.ok(nodes.some((node) => node.id.startsWith('three-musketeers:place:')))
  const dartagnan = nodes.find((node) => node.id === 'three-musketeers:person:d-artagnan')
  assert.match(dartagnan.summary, /Drawn from/)
  const byId = new Map(parsed.entities.map((entity) => [`three-musketeers:${entity.kind}:${entity.key}`, entity]))
  for (const node of nodes) {
    const entity = byId.get(node.id)
    if (entity?.qid) assert.deepEqual(node.authorityIds, [`wikidata:${entity.qid}`])
  }
})
