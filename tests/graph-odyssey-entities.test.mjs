// Coverage for server/graph/odyssey-entities.mjs (docs/spec.md 7.7, 8.4-8.9; issue #5 relationship
// graph): the parser that surfaces PERSON entity mentions from the installed "Ancient Geographies
// Annotated Odyssey" Recogito export, which server/atlas/odyssey-annotations.mjs deliberately
// discards down to a `hasPerson` boolean. Synthetic tests always run; the authentic-gated test
// exercises the real installed archive and is skipped unless MEMEX_STUDY_AUTHENTIC_DATA_ROOT is
// set (mirrors tests/atlas-odyssey-annotations.test.mjs's convention).

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseAllBookEntities, parseAllBookOdysseyCorpus, parseAllBookPlaces, parseBookEntities, parseBookPlaces } from '../server/graph/odyssey-entities.mjs'
import { listZipEntries, readZipEntry } from '../server/archive.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT
const gate = { skip: !authenticRoot, timeout: 180_000 }

const ADDRESS_PATTERN = /^odyssey:cts:urn:cts:greekLit:tlg0012\.tlg002:(\d{1,2})\.(\d{1,4})$/

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run)
// ---------------------------------------------------------------------------

test('parseBookEntities reads the person name and uri from the TAG body (not the PERSON body, which the real corpus never populates), and skips a PERSON body with no usable TAG value while warning', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="1" subtype="book" type="textpart">'
    + '<l n="1">alpha</l><l n="2">beta</l>'
    + '</div></div></body></text></TEI>'

  const named = {
    annotation_id: 'person-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::5',
    bodies: [
      { type: 'QUOTE', value: 'alpha' },
      { type: 'PERSON' }, // no value/uri of its own -- exactly the real corpus's shape
      { type: 'TAG', value: 'Odysseus', uri: 'https://en.wikipedia.org/wiki/Odysseus' },
    ],
  }
  const unresolvable = {
    annotation_id: 'person-2',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::4',
    bodies: [
      { type: 'QUOTE', value: 'beta' },
      { type: 'PERSON' },
      // no TAG body at all -- observed in the real corpus (15 such annotations)
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [named, unresolvable] })
  const { entities, warnings } = parseBookEntities(zipBytes, 1)

  assert.equal(entities.length, 1)
  const entity = entities[0]
  assert.equal(entity.kind, 'person')
  assert.equal(entity.label, 'Odysseus')
  assert.equal(entity.quote, 'alpha')
  assert.equal(entity.book, '1')
  assert.equal(entity.fromLine, 1)
  assert.equal(entity.toLine, 1)
  assert.equal(entity.externalUri, 'https://en.wikipedia.org/wiki/Odysseus')
  assert.equal(entity.annotationId, 'person-1')
  assert.equal(entity.reference.corpusId, 'odyssey')
  assert.equal(entity.reference.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:1.1')

  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /person-2/)
  assert.match(warnings[0], /skipped/)
})

test('parseBookEntities picks the TAG body that carries a uri over a value-only TAG on the same PERSON body, and a PLACE-body-bearing annotation that ALSO carries a PERSON body still yields a person mention', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="11" subtype="book" type="textpart">'
    + '<l n="1">underworld</l>'
    + '</div></div></body></text></TEI>'

  // Mirrors the real corpus's "Ἀίδαο" annotations: a NOT_IDENTIFIABLE PLACE body coexists with a
  // PERSON body, and two TAG bodies compete (one without a uri, one with).
  const both = {
    annotation_id: 'both-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::10',
    bodies: [
      { type: 'QUOTE', value: 'underworld' },
      { type: 'PLACE', status: { value: 'NOT_IDENTIFIABLE' } },
      { type: 'PERSON' },
      { type: 'TAG', value: 'HadesUnderworld', uri: 'https://en.wikipedia.org/wiki/Greek_underworld' },
      { type: 'TAG', value: 'Hades', uri: 'https://en.wikipedia.org/wiki/Hades' },
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [both] })
  const { entities, warnings } = parseBookEntities(zipBytes, 11)

  assert.equal(warnings.length, 0)
  assert.equal(entities.length, 1)
  // pickPersonTag takes the FIRST tag body carrying both a value and a uri (deterministic tie-break)
  assert.equal(entities[0].label, 'HadesUnderworld')
  assert.equal(entities[0].externalUri, 'https://en.wikipedia.org/wiki/Greek_underworld')
})

test('parseAllBookEntities dedups mentions of the same name (case-normalized) across two different books into one node with two corpusRefs, majority-voting the display casing and uri', () => {
  const xmlBook1 = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="1" subtype="book" type="textpart"><l n="10">line ten</l></div>'
    + '</div></body></text></TEI>'
  const xmlBook2 = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="2" subtype="book" type="textpart"><l n="20">line twenty</l></div>'
    + '</div></body></text></TEI>'

  // Book 1: two mentions, one mis-cased/uri-less ("athena"), one properly cased with a uri.
  const book1Annotations = [
    {
      annotation_id: 'b1-lower',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::4',
      bodies: [{ type: 'QUOTE', value: 'line' }, { type: 'PERSON' }, { type: 'TAG', value: 'athena' }],
    },
    {
      annotation_id: 'b1-proper',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::5;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::8',
      bodies: [{ type: 'QUOTE', value: 'ten' }, { type: 'PERSON' }, { type: 'TAG', value: 'Athena', uri: 'https://en.wikipedia.org/wiki/Athena' }],
    },
  ]
  // Book 2: one more properly-cased mention, so "Athena" (2 votes) outweighs "athena" (1 vote).
  const book2Annotations = [
    {
      annotation_id: 'b2-proper',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::4',
      bodies: [{ type: 'QUOTE', value: 'line' }, { type: 'PERSON' }, { type: 'TAG', value: 'Athena', uri: 'https://en.wikipedia.org/wiki/Athena' }],
    },
  ]

  const outerBytes = outerZip({
    1: bookZip({ xml: xmlBook1, annotations: book1Annotations }),
    2: bookZip({ xml: xmlBook2, annotations: book2Annotations }),
  })

  const { nodes, mentionCount, distinctCount, warnings } = parseAllBookEntities(outerBytes)

  assert.equal(warnings.length, 0)
  assert.equal(mentionCount, 3)
  assert.equal(distinctCount, 1)
  assert.equal(nodes.length, 1)

  const node = nodes[0]
  assert.equal(node.id, 'odyssey:person:athena')
  assert.equal(node.kind, 'person')
  assert.equal(node.corpusId, 'odyssey')
  assert.equal(node.label, 'Athena') // majority casing wins over the single "athena" mention
  assert.equal(node.corpusRefs.length, 2) // b1-lower and b1-proper share book1/line10 -> dedup to 1, plus book2/line20
  assert.deepEqual(node.groupIds, [])
  assert.deepEqual(node.alternatives, [])
  assert.ok(node.provenance.some((p) => p.id === 'ancient-geographies-odyssey'))
  const wikiProvenance = node.provenance.find((p) => p.id === 'wikipedia')
  assert.ok(wikiProvenance, 'a uri-bearing mention should add a Wikipedia provenance entry')
  assert.equal(wikiProvenance.url, 'https://en.wikipedia.org/wiki/Athena')
  // No installed artwork exists for this figure -- a wiki link is an identity link, not artwork,
  // so visualIdentity/localUri must never be invented for it (src/domain/graph.ts header comment).
  assert.equal(node.visualIdentity, undefined)

  for (const ref of node.corpusRefs) {
    assert.equal(ref.corpusId, 'odyssey')
    assert.match(ref.start, ADDRESS_PATTERN)
  }
})

test('a malformed annotations.jsonl line degrades to a warning without discarding the valid annotations around it', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="1" subtype="book" type="textpart">'
    + '<l n="1">alpha</l>'
    + '</div></div></body></text></TEI>'
  const valid = {
    annotation_id: 'person-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::5',
    bodies: [{ type: 'QUOTE', value: 'alpha' }, { type: 'PERSON' }, { type: 'TAG', value: 'Odysseus' }],
  }
  const metadata = { parts: [{ id: 'test-part', file: 'test-part.xml', content_type: 'TEXT_TEIXML' }] }
  // A raw broken line sits between two valid serializations -- exactly the shape a partially
  // corrupted export would have.
  const jsonl = `${JSON.stringify(valid)}\n{this is not json\n`
  const zipBytes = storedZip([
    ['metadata.json', JSON.stringify(metadata)],
    ['parts/test-part.xml', xml],
    ['annotations.jsonl', jsonl],
  ])
  const { entities, warnings } = parseBookEntities(zipBytes, 1)
  assert.equal(entities.length, 1, 'the valid annotation survives')
  assert.equal(entities[0].label, 'Odysseus')
  assert.ok(warnings.some((warning) => /malformed/.test(warning)), 'the broken line is warned about')
})

test('parseAllBookEntities preserves a name with no uri-bearing mention at all (externalUri/wikipedia provenance stay absent, never invented)', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="4" subtype="book" type="textpart"><l n="1">line one</l></div>'
    + '</div></body></text></TEI>'
  const annotations = [{
    annotation_id: 'no-uri-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::4',
    bodies: [{ type: 'QUOTE', value: 'line' }, { type: 'PERSON' }, { type: 'TAG', value: 'Phylo' }],
  }]
  const outerBytes = outerZip({ 4: bookZip({ xml, annotations }) })

  const { nodes } = parseAllBookEntities(outerBytes)
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].label, 'Phylo')
  assert.equal(nodes[0].provenance.length, 1)
  assert.equal(nodes[0].provenance[0].id, 'ancient-geographies-odyssey')
})

test('parseBookPlaces and parseAllBookPlaces resolve Recogito PLACE annotations into canonical odyssey:place nodes without affecting parseAllBookEntities person counts', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="4" subtype="book" type="textpart">'
    + '<l n="1">Λακεδαίμονα</l>'
    + '<l n="6">Τροίῃ</l>'
    + '<l n="10">Σπάρτηθεν Ἀλέκτορος</l>'
    + '</div></div></body></text></TEI>'

  const annotations = [
    {
      annotation_id: 'place-lacedaemon',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::11',
      bodies: [
        { type: 'QUOTE', value: 'Λακεδαίμονα' },
        { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/570406', status: { value: 'VERIFIED' } },
      ],
    },
    {
      annotation_id: 'place-troy',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::5',
      bodies: [
        { type: 'QUOTE', value: 'Τροίῃ' },
        { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/550595', status: { value: 'VERIFIED' } },
      ],
    },
    {
      annotation_id: 'place-sparta',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[3]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[3]::9',
      bodies: [
        { type: 'QUOTE', value: 'Σπάρτηθεν' },
        { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/570685', status: { value: 'VERIFIED' } },
      ],
    },
    {
      annotation_id: 'person-alector',
      anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[3]::10;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[3]::19',
      bodies: [
        { type: 'QUOTE', value: 'Ἀλέκτορος' },
        { type: 'PERSON' },
        { type: 'TAG', value: 'Alector' },
      ],
    },
  ]

  const bookBytes = bookZip({ xml, annotations })
  const { places } = parseBookPlaces(bookBytes, 4)
  assert.equal(places.length, 3)
  assert.deepEqual(places.map((p) => [p.slug, p.label, p.quote, p.fromLine]), [
    ['lacedaemon', 'Lacedaemon', 'Λακεδαίμονα', 1],
    ['troy', 'Troy', 'Τροίῃ', 6],
    ['sparta', 'Sparta', 'Σπάρτηθεν', 10],
  ])

  const outerBytes = outerZip({ 4: bookBytes })
  const personsOnly = parseAllBookEntities(outerBytes)
  assert.equal(personsOnly.distinctCount, 1)
  assert.equal(personsOnly.nodes[0].id, 'odyssey:person:alector')

  const placesOnly = parseAllBookPlaces(outerBytes)
  assert.equal(placesOnly.distinctCount, 3)
  assert.deepEqual(placesOnly.nodes.map((n) => n.id).sort(), [
    'odyssey:place:lacedaemon',
    'odyssey:place:sparta',
    'odyssey:place:troy',
  ])
  const troy = placesOnly.nodes.find((n) => n.id === 'odyssey:place:troy')
  assert.equal(troy.kind, 'place')
  assert.ok(troy.provenance.some((p) => p.id === 'pleiades' && p.url === 'http://pleiades.stoa.org/places/550595'))

  const corpus = parseAllBookOdysseyCorpus(outerBytes)
  assert.equal(corpus.personNodes.length, 1)
  assert.equal(corpus.placeNodes.length, 3)
  const line10 = corpus.readingIndex.get('4')?.get(10) ?? []
  assert.deepEqual(line10.map((e) => e.key).sort(), ['odyssey:person:alector', 'odyssey:place:sparta'])
})

// ---------------------------------------------------------------------------
// Authentic-gated test: the real installed ancient-geographies.zip, read straight off disk
// (mirrors tests/atlas-odyssey-annotations.test.mjs's convention -- this module is pure and only
// needs the version directory's bytes).
// ---------------------------------------------------------------------------

test('the installed Odyssey annotation archive yields PERSON entities matching the measured corpus totals, with Odysseus the top entity and every node carrying valid corpusRefs', gate, async () => {
  const versionDirectory = await findOdysseyAnnotationsVersionDirectory()
  const archiveBytes = await readFile(join(versionDirectory, 'ancient-geographies.zip'))

  const { nodes, mentionCount, distinctCount, warnings } = parseAllBookEntities(archiveBytes)

  // Independent cross-check straight off the raw JSONL (bypassing parseBookEntities/parseAllBookEntities
  // entirely), mirroring tests/atlas-odyssey-annotations.test.mjs's independent-line-number
  // cross-check convention -- this is a genuine check against the source bytes, not a tautology.
  // (odyssey-annotations.mjs's own kind:'place'/'literary' split is NOT used for the PLACE count
  // here: it reclassifies a NOT_IDENTIFIABLE, uri-less PLACE body as kind:'literary', which answers
  // a different question -- "has a resolvable gazetteer identification" -- than "carries a PLACE
  // body at all", the number this module's PERSON/PLACE co-occurrence handling cares about.)
  const outerEntries = listZipEntries(archiveBytes)
  let totalAnnotations = 0
  let independentPlaceAnnotations = 0
  let independentPlaceBodyInstances = 0
  let independentPersonAnnotations = 0
  let independentResolvable = 0
  for (const entry of outerEntries) {
    if (!/^ancient-geographies\/odyssey\/urn-cts-greekLit-tlg0012\.tlg002\.perseus-grc2-\d+\.zip$/.test(entry.name)) continue
    const bookBytes = readZipEntry(archiveBytes, entry)
    const inner = listZipEntries(bookBytes)
    const jsonlEntry = inner.find((candidate) => candidate.name === 'annotations.jsonl')
    const lines = readZipEntry(bookBytes, jsonlEntry).toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l))
    totalAnnotations += lines.length
    for (const annotation of lines) {
      const bodies = Array.isArray(annotation.bodies) ? annotation.bodies : []
      const placeBodyCount = bodies.filter((body) => body.type === 'PLACE').length
      if (placeBodyCount > 0) independentPlaceAnnotations += 1
      independentPlaceBodyInstances += placeBodyCount
      if (!bodies.some((body) => body.type === 'PERSON')) continue
      independentPersonAnnotations += 1
      if (bodies.some((body) => body.type === 'TAG' && body.value)) independentResolvable += 1
    }
  }

  console.log('Odyssey entity totals (measured against the real installed archive):', {
    totalAnnotations,
    independentPlaceAnnotations,
    independentPlaceBodyInstances,
    independentPersonAnnotations,
    independentResolvable,
    distinctCount,
  })

  // These are the EXACT counts measured against the installed resource (a stable, versioned
  // download) -- see this file's header comment and server/graph/odyssey-entities.mjs's own
  // header for how they compare to the plan's approximate figures.
  assert.equal(totalAnnotations, 3735)
  assert.equal(independentPlaceAnnotations, 865) // annotations carrying >=1 PLACE body
  assert.equal(independentPlaceBodyInstances, 866) // the plan's "~866 PLACE" -- one annotation carries 2 PLACE bodies (alternatives)
  assert.equal(independentPersonAnnotations, 2877)
  assert.equal(independentResolvable, 2862)

  assert.equal(mentionCount, independentResolvable)
  assert.equal(warnings.length, independentPersonAnnotations - independentResolvable)
  assert.equal(distinctCount, 216)
  assert.equal(nodes.length, 216)

  const odysseus = nodes[0]
  assert.equal(odysseus.label, 'Odysseus')
  assert.equal(odysseus.id, 'odyssey:person:odysseus')
  assert.ok(odysseus.corpusRefs.length > 500, `Odysseus should have many corpusRefs, got ${odysseus.corpusRefs.length}`)

  for (const node of nodes) {
    assert.equal(node.kind, 'person')
    assert.equal(node.corpusId, 'odyssey')
    assert.ok(node.corpusRefs.length >= 1, `${node.label} should carry at least one corpusRef`)
    assert.ok(node.provenance.some((p) => p.id === 'ancient-geographies-odyssey'), `${node.label} should carry the Recogito provenance entry`)
    for (const ref of node.corpusRefs) {
      assert.equal(ref.corpusId, 'odyssey')
      assert.match(ref.start, ADDRESS_PATTERN, `${node.label}'s ref.start "${ref.start}" should be a valid odyssey:cts address`)
      assert.match(ref.end, ADDRESS_PATTERN, `${node.label}'s ref.end "${ref.end}" should be a valid odyssey:cts address`)
      assert.ok(ref.displayAddress.length > 0)
    }
  }
})

async function findOdysseyAnnotationsVersionDirectory() {
  const versionsDirectory = join(authenticRoot, 'versions')
  const entries = await readdir(versionsDirectory)
  const match = entries.find((entry) => entry.startsWith('odyssey-annotations-'))
  if (!match) throw new Error(`No odyssey-annotations version directory found under ${versionsDirectory}`)
  return join(versionsDirectory, match)
}

// ---------------------------------------------------------------------------
// Synthetic fixture helpers (mirrors tests/atlas-odyssey-annotations.test.mjs's bookZip/storedZip)
// ---------------------------------------------------------------------------

// Assembles a single book's Recogito export archive (metadata.json + one TEI part +
// annotations.jsonl) exactly as parseBookEntities expects to read it.
function bookZip({ xml, annotations }) {
  const metadata = { parts: [{ id: 'test-part', file: 'test-part.xml', content_type: 'TEXT_TEIXML' }] }
  const jsonl = annotations.map((annotation) => JSON.stringify(annotation)).join('\n') + '\n'
  return storedZip([
    ['metadata.json', JSON.stringify(metadata)],
    ['parts/test-part.xml', xml],
    ['annotations.jsonl', jsonl],
  ])
}

// Wraps one or more book-zip byte buffers into an outer archive matching the installed
// ancient-geographies.zip's entry naming (BOOK_ENTRY_PATTERN in server/graph/odyssey-entities.mjs
// and server/atlas/odyssey-annotations.mjs), for parseAllBookEntities to walk.
function outerZip(bookBytesByNumber) {
  const files = Object.entries(bookBytesByNumber).map(([bookNumber, bytes]) => [
    `ancient-geographies/odyssey/urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-${bookNumber}.zip`,
    bytes,
  ])
  return storedZip(files)
}

// Minimal stored (uncompressed) .zip writer, mirroring tests/atlas-odyssey-annotations.test.mjs's
// storedZip helper so this test file stays self-contained.
function storedZip(files) {
  const localRecords = []
  const centralRecords = []
  let localOffset = 0

  for (const [name, value] of files) {
    const nameBytes = Buffer.from(name)
    const content = Buffer.isBuffer(value) ? value : Buffer.from(value)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(content.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    localRecords.push(local, nameBytes, content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(content.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(localOffset, 42)
    centralRecords.push(central, nameBytes)
    localOffset += local.length + nameBytes.length + content.length
  }

  const centralBytes = Buffer.concat(centralRecords)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(localOffset, 16)
  return Buffer.concat([...localRecords, centralBytes, end])
}
