import assert from 'node:assert/strict'
import test from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseAllBooks, parseBookAnnotations } from '../server/atlas/odyssey-annotations.mjs'
import { listZipEntries, readZipEntry } from '../server/archive.mjs'

const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

const ADDRESS_PATTERN = /^odyssey:cts:urn:cts:greekLit:tlg0012\.tlg002:(\d{1,2})\.(\d{1,4})$/

// ---------------------------------------------------------------------------
// Synthetic unit tests (always run): tiny hand-built Recogito book archives, asserting exact
// CTS resolution and the literary/no-invented-coordinates rule against known byte content.
// ---------------------------------------------------------------------------

test('parseBookAnnotations resolves a PLACE anchored inside a <q> to its enclosing line, keyed with a Pleiades uri and high confidence, while a URI-less PERSON becomes literary with no coordinates', () => {
  // Exactly the structure the task brief calls for: <div><l n="1"><l n="2"> then a <q>
  // wrapping <l n="3">. The <q> nesting must not affect which line number is read (the l's
  // own `n` attribute), even though the l's XPath sibling position inside <q> is 1, not 3.
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="5" subtype="book" type="textpart">'
    + '<l n="1">alpha</l><l n="2">beta</l>'
    + '<q type="unspecified"><l n="3">gamma delta</l></q>'
    + '</div></div></body></text></TEI>'

  const placeAnnotation = {
    annotation_id: 'place-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/q[1]/l[1]::6;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/q[1]/l[1]::11',
    bodies: [
      { type: 'QUOTE', value: 'delta' },
      { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/999999', status: { value: 'VERIFIED' } },
    ],
  }
  const personAnnotation = {
    annotation_id: 'person-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::5',
    bodies: [
      { type: 'QUOTE', value: 'alpha' },
      { type: 'PERSON' },
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [placeAnnotation, personAnnotation] })
  const { annotations } = parseBookAnnotations(zipBytes, 5)
  assert.equal(annotations.length, 2)

  const place = annotations.find((entry) => entry.annotationId === 'place-1')
  assert.equal(place.kind, 'place')
  assert.equal(place.reference.corpusId, 'odyssey')
  assert.equal(place.reference.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:5.3')
  assert.equal(place.reference.end, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:5.3')
  assert.equal(place.reference.displayAddress, 'Book 5, line 3')
  assert.equal(place.pleiadesUri, 'http://pleiades.stoa.org/places/999999')
  assert.equal(place.confidence, 'high')
  assert.equal(place.label, 'delta')
  assert.equal(place.geometry, null)

  const literary = annotations.find((entry) => entry.annotationId === 'person-1')
  assert.equal(literary.kind, 'literary')
  assert.equal(literary.geometry, null)
  assert.equal(literary.confidence, 'literary')
  assert.equal(literary.pleiadesUri, undefined)
  // No real-world identification exists for a PERSON mention, so no coordinate-bearing
  // field of any kind may be invented for it.
  assert.equal(literary.externalUri, undefined)
  assert.equal(literary.reference.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:5.1')
})

test('parseBookAnnotations treats a NOT_IDENTIFIABLE PLACE (no uri) as literary, and a PLACE with a non-Pleiades gazetteer uri as place evidence without a pleiadesUri', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="9" subtype="book" type="textpart">'
    + '<l n="1">unidentifiable place mention</l>'
    + '<l n="2">geonames place mention</l>'
    + '</div></div></body></text></TEI>'

  const notIdentifiable = {
    annotation_id: 'not-identifiable-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::13',
    bodies: [
      { type: 'QUOTE', value: 'unidentifiable' },
      { type: 'PLACE', status: { value: 'NOT_IDENTIFIABLE' } },
    ],
  }
  const externalGazetteer = {
    annotation_id: 'external-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::8',
    bodies: [
      { type: 'QUOTE', value: 'geonames' },
      { type: 'PLACE', uri: 'http://sws.geonames.org/357994', status: { value: 'VERIFIED' } },
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [notIdentifiable, externalGazetteer] })
  const { annotations } = parseBookAnnotations(zipBytes, 9)

  const literary = annotations.find((entry) => entry.annotationId === 'not-identifiable-1')
  assert.equal(literary.kind, 'literary')
  assert.equal(literary.geometry, null)
  assert.equal(literary.status, 'NOT_IDENTIFIABLE')
  assert.equal(literary.pleiadesUri, undefined)

  const external = annotations.find((entry) => entry.annotationId === 'external-1')
  assert.equal(external.kind, 'place')
  assert.equal(external.pleiadesUri, undefined)
  assert.equal(external.externalUri, 'http://sws.geonames.org/357994')
  assert.equal(external.geometry, null)
})

test('parseBookAnnotations resolves nested <q> inside <q>, and a from/to anchor spanning two different lines into a Reference with distinct start/end addresses', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="11" subtype="book" type="textpart">'
    + '<l n="10">first line of the span</l>'
    + '<l n="11">second line of the span</l>'
    + '<q type="unspecified"><q type="unspecified"><l n="99">deeply nested line</l></q></q>'
    + '</div></div></body></text></TEI>'

  const spanning = {
    annotation_id: 'span-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[2]::6',
    bodies: [
      { type: 'QUOTE', value: 'first line of the span second' },
      { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/111111', status: { value: 'VERIFIED' } },
    ],
  }
  const nested = {
    annotation_id: 'nested-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/q[1]/q[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/q[1]/q[1]/l[1]::7',
    bodies: [
      { type: 'QUOTE', value: 'deeply' },
      { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/222222', status: { value: 'VERIFIED' } },
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [spanning, nested] })
  const { annotations } = parseBookAnnotations(zipBytes, 11)

  const span = annotations.find((entry) => entry.annotationId === 'span-1')
  assert.equal(span.reference.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:11.10')
  assert.equal(span.reference.end, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:11.11')
  assert.equal(span.reference.displayAddress, 'Book 11, lines 10–11')

  const nestedResult = annotations.find((entry) => entry.annotationId === 'nested-1')
  assert.equal(nestedResult.reference.start, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:11.99')
  assert.equal(nestedResult.reference.end, 'odyssey:cts:urn:cts:greekLit:tlg0012.tlg002:11.99')
})

test('parseBookAnnotations preserves a second PLACE identification on the same annotation as an alternative rather than dropping it', () => {
  const xml = '<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body>'
    + '<div n="urn:cts:greekLit:tlg0012.tlg002.perseus-grc2" type="edition" xml:lang="grc">'
    + '<div n="1" subtype="book" type="textpart">'
    + '<l n="6">ambiguous place name</l>'
    + '</div></div></body></text></TEI>'

  const ambiguous = {
    annotation_id: 'ambiguous-1',
    anchor: 'from=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::0;to=/TEI[1]/text[1]/body[1]/div[1]/div[1]/l[1]::9',
    bodies: [
      { type: 'QUOTE', value: 'ambiguous' },
      { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/452469', status: { value: 'VERIFIED' } },
      { type: 'PLACE', uri: 'http://pleiades.stoa.org/places/707628', status: { value: 'VERIFIED' } },
      { type: 'COMMENT', value: 'could be either of these locations' },
    ],
  }

  const zipBytes = bookZip({ xml, annotations: [ambiguous] })
  const { annotations } = parseBookAnnotations(zipBytes, 1)

  const result = annotations[0]
  assert.equal(result.pleiadesUri, 'http://pleiades.stoa.org/places/452469')
  assert.deepEqual(result.alternatives, [{ pleiadesUri: 'http://pleiades.stoa.org/places/707628', status: 'VERIFIED' }])
})

// ---------------------------------------------------------------------------
// Authentic-gated test: the real installed ancient-geographies.zip, read straight off disk
// (not through ResourceStore, since this module is pure and only needs the version
// directory's bytes -- mirrors tests/atlas-natural-earth.test.mjs's convention).
// ---------------------------------------------------------------------------

test('the installed Odyssey annotation archive parses to CTS-resolved evidence across all 24 books, with a real literary (URI-less) example and no invented coordinates', { skip: !authenticRoot }, async () => {
  const versionDirectory = await findOdysseyAnnotationsVersionDirectory()
  const archiveBytes = await readFile(join(versionDirectory, 'ancient-geographies.zip'))

  const byBook = parseAllBooks(archiveBytes)
  assert.deepEqual([...byBook.keys()].sort((left, right) => left - right), Array.from({ length: 24 }, (_, index) => index + 1))

  const outerEntries = listZipEntries(archiveBytes)
  const perBookCounts = {}
  let totalAnnotations = 0
  let literaryTotal = 0
  const pleiadesUris = new Set()
  let sawLiteraryWithNullGeometry = false

  for (const [book, annotations] of byBook) {
    // Independently derive this book's real line-number set straight from its own TEI part,
    // using the shared archive reader but NOT the module's own tag-tree walk, so the bounds
    // check below is a genuine cross-check rather than a tautology against the code under test.
    const bookEntry = outerEntries.find((entry) => entry.name === `ancient-geographies/odyssey/urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-${book}.zip`)
    assert.ok(bookEntry, `book ${book} archive entry should exist`)
    const bookBytes = readZipEntry(archiveBytes, bookEntry)
    const innerEntries = listZipEntries(bookBytes)
    const xmlEntry = innerEntries.find((entry) => entry.name.startsWith('parts/'))
    const xml = readZipEntry(bookBytes, xmlEntry).toString('utf8')
    const realLineNumbers = new Set([...xml.matchAll(/<l\s+n="(\d+)"/g)].map((match) => Number(match[1])))

    let placeCount = 0
    let literaryCount = 0
    for (const annotation of annotations) {
      totalAnnotations += 1
      assert.ok(['place', 'literary'].includes(annotation.kind), `unexpected kind ${annotation.kind}`)
      if (annotation.kind === 'place') placeCount += 1
      else literaryCount += 1

      if (annotation.kind === 'literary') {
        assert.equal(annotation.geometry, null)
        assert.equal(annotation.pleiadesUri, undefined)
        sawLiteraryWithNullGeometry = true
      }
      if (annotation.pleiadesUri) pleiadesUris.add(annotation.pleiadesUri)

      for (const address of [annotation.reference.start, annotation.reference.end]) {
        const match = address.match(ADDRESS_PATTERN)
        assert.ok(match, `${address} should be a syntactically valid odyssey:cts address`)
        assert.equal(Number(match[1]), book, `${address} should belong to book ${book}`)
        assert.ok(realLineNumbers.has(Number(match[2])), `${address} line should be within book ${book}'s real line set`)
      }
    }

    perBookCounts[book] = { total: annotations.length, place: placeCount, literary: literaryCount }
    literaryTotal += literaryCount
  }

  console.log('Odyssey annotation per-book PLACE/literary counts:', perBookCounts)
  console.log('Odyssey annotation totals:', {
    totalAnnotations,
    literaryTotal,
    placeTotal: totalAnnotations - literaryTotal,
    distinctPleiadesUris: pleiadesUris.size,
  })

  assert.ok(totalAnnotations > 1000, 'expected a substantial number of annotations across 24 books')
  assert.ok(pleiadesUris.size > 0, 'expected at least one distinct Pleiades uri')
  assert.ok(sawLiteraryWithNullGeometry, 'expected at least one literary (URI-less) annotation with null geometry')
})

async function findOdysseyAnnotationsVersionDirectory() {
  const versionsDirectory = join(authenticRoot, 'versions')
  const entries = await readdir(versionsDirectory)
  const match = entries.find((entry) => entry.startsWith('odyssey-annotations-'))
  if (!match) throw new Error(`No odyssey-annotations version directory found under ${versionsDirectory}`)
  return join(versionsDirectory, match)
}

// ---------------------------------------------------------------------------
// Synthetic fixture helpers
// ---------------------------------------------------------------------------

// Assembles a single book's Recogito export archive (metadata.json + one TEI part +
// annotations.jsonl) exactly as parseBookAnnotations expects to read it.
function bookZip({ xml, annotations }) {
  const metadata = { parts: [{ id: 'test-part', file: 'test-part.xml', content_type: 'TEXT_TEIXML' }] }
  const jsonl = annotations.map((annotation) => JSON.stringify(annotation)).join('\n') + '\n'
  return storedZip([
    ['metadata.json', JSON.stringify(metadata)],
    ['parts/test-part.xml', xml],
    ['annotations.jsonl', jsonl],
  ])
}

// Minimal stored (uncompressed) .zip writer, mirroring tests/atlas-natural-earth.test.mjs's
// and tests/corpus-parsers.test.mjs's storedZip helper so this test file stays self-contained.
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
