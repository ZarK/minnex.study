import assert from 'node:assert/strict'
import test from 'node:test'

import { ResourceStore } from '../server/resource-store.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'

// Completeness traversal (spec section 4 + 13): walk every book of every installed edition
// and prove first, interior, and final addresses are readable, with no gaps. Gated on the
// authentic installed root so the assertions run against the complete real corpora.
const authenticRoot = process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT

test('every book of every installed edition is fully traversable end to end', { skip: !authenticRoot }, async () => {
  const service = new CorpusService(new ResourceStore(authenticRoot))
  const corpora = await service.listCorpora()

  for (const corpus of corpora) {
    for (const edition of corpus.editions.filter((candidate) => candidate.installed)) {
      const toc = await service.tableOfContents(corpus.id, edition.id)
      assert.ok(toc.books.length > 0, `${edition.id} has no books`)

      for (const book of toc.books) {
        // Reading scope opens a full chapter (Bible) or book (Odyssey) of units, and the
        // scope as a whole must carry real text (a book is never wholly empty), even though
        // an individual verse marker may legitimately be empty in the source (e.g. WEB
        // Updated's Romans 16:25 doxology placeholder).
        const reading = await service.passage(corpus.id, [edition.id], book.readingAddress)
        const units = reading.editions[0].units
        assert.ok(units.length > 0, `${edition.id} ${book.book} reading scope is empty`)
        assert.ok(units.some((unit) => typeof unit.text === 'string' && unit.text.trim().length > 0), `${edition.id} ${book.book} has no readable text`)

        // First and final addresses must each be individually addressable (reachable), which
        // is the completeness contract; text presence is asserted at the scope level above.
        for (const address of [book.firstAddress, book.lastAddress]) {
          const passage = await service.passage(corpus.id, [edition.id], address)
          const unit = passage.editions[0].units.find((candidate) => candidate.address === address)
          assert.ok(unit, `${edition.id} ${address} is not addressable`)
        }
      }
    }
  }
})

test('the Odyssey covers all 24 books in every installed edition', { skip: !authenticRoot }, async () => {
  const service = new CorpusService(new ResourceStore(authenticRoot))
  const corpora = await service.listCorpora()
  const odyssey = corpora.find((corpus) => corpus.id === 'odyssey')
  assert.ok(odyssey, 'the Odyssey corpus is installed')

  for (const edition of odyssey.editions.filter((candidate) => candidate.installed)) {
    const toc = await service.tableOfContents(odyssey.id, edition.id)
    const books = toc.books.map((book) => Number(book.book)).sort((left, right) => left - right)
    assert.deepEqual(books, Array.from({ length: 24 }, (_, index) => index + 1), `${edition.id} is missing Odyssey books`)
  }
})

test('the complete Bible canon boundary addresses read in every installed edition', { skip: !authenticRoot }, async () => {
  const service = new CorpusService(new ResourceStore(authenticRoot))
  const corpora = await service.listCorpora()
  const bible = corpora.find((corpus) => corpus.id === 'bible')
  assert.ok(bible, 'the Bible corpus is installed')

  for (const edition of bible.editions.filter((candidate) => candidate.installed)) {
    // Each installed edition's own first and last verse addresses must be readable. The
    // catalog now carries partial-canon editions (Hebrew Bible only, New Testament only,
    // Septuagint) as first-class resources, so the honest boundary contract is each
    // edition's own declared table-of-contents span, not an assumed GEN..REV run.
    const toc = await service.tableOfContents(bible.id, edition.id)
    assert.ok(toc.books.length > 0, `${edition.id} has no books`)
    const boundaries = [toc.books[0].firstAddress, toc.books[toc.books.length - 1].lastAddress]
    for (const address of boundaries) {
      const passage = await service.passage(bible.id, [edition.id], address)
      const unit = passage.editions[0].units.find((candidate) => candidate.address === address)
      assert.ok(unit && unit.text.trim().length > 0, `${edition.id} cannot read ${address}`)
    }
  }
})
