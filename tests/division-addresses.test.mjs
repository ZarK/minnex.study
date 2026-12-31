// Every division of every chaptered-prose edition must open by its address in the reader: the
// address parser accepts the path, and opening the address gives that division back. The full run
// reads the pinned files of all editions from the folder named in PROSE_PINS (the folder of
// <resource id>/<asset id> that scripts/data/check-prose-editions.mjs reads); without it only the
// forms the editions are known to print are checked.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { historicalLiteratureAdapter as adapter } from '../server/corpus/historical-literature-adapter.mjs'
import { historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'

const WORK = 'historical-literature:prose:demo'

test('division paths of every printed form are accepted and kept whole', () => {
  for (const path of ['b1', 'c15', 'p2/c3', 'v1/b2/c3', 'epilogue', 'magnus-the-good/c3', 'b1/preface', 'b1/s4', 'b18/s6', 'b6/s25', 'b1/s236', 'c121a']) {
    const scope = adapter.parseAddress(`${WORK}/${path}`)
    assert.ok(scope, `${path} is accepted`)
    assert.equal(scope.book, path)
    const withUnit = adapter.parseAddress(`${WORK}/${path}/u7`)
    assert.equal(withUnit?.book, path, `${path} with a paragraph`)
    assert.equal(adapter.toCanonicalAddress(withUnit), `${WORK}/${path}/u7`)
  }
})

test('division paths that are not addresses are refused', () => {
  for (const path of ['s', 'S4', 'b1/s', 'b1//s4', 'b1/s4x/', 'b1/s12345', 'xx', '../b1']) {
    assert.equal(adapter.parseAddress(`${WORK}/${path}`), null, `${path} is refused`)
  }
})

const pins = process.env.PROSE_PINS
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('every division of every pinned edition opens by its address', { skip: pins ? false : 'PROSE_PINS names no folder of pinned files' }, () => {
  const failing = []
  let checked = 0
  let divisions = 0
  for (const resource of releaseResourceCatalog) {
    const validator = resource.validator
    if (validator?.kind !== 'chaptered-prose') continue
    const edition = historicalLiteratureEdition(validator.workId, validator.editionId)
    const files = edition.assetIds.map((assetId) => {
      const asset = resource.assets.find((candidate) => candidate.id === assetId)
      const path = join(pins, resource.id, assetId)
      assert.ok(existsSync(path), `${resource.id}/${assetId} is in the pins`)
      const bytes = readFileSync(path)
      assert.equal(sha256(bytes), asset.sha256, `${resource.id}/${assetId} is the pinned file`)
      return { assetId, bytes }
    })
    const parsed = adapter.parseEdition(files, { workId: validator.workId, id: validator.editionId })
    checked += 1
    const bad = []
    for (const book of parsed.books) {
      divisions += 1
      const address = adapter.tableOfContents(parsed).find((row) => row.book === book.slug)?.readingAddress
      const scope = address ? adapter.parseAddress(address) : null
      const opened = scope ? adapter.findBook(parsed, scope.book) : null
      const units = opened ? adapter.passageUnits(opened, scope) : []
      if (!scope || scope.book !== book.slug || opened?.slug !== book.slug || units.length !== book.units.length
        || adapter.toCanonicalAddress(scope) !== address) bad.push(book.slug)
      for (const unit of book.units.slice(0, 1)) {
        const unitScope = adapter.parseAddress(adapter.unitAddress(validator.workId, book.slug, unit.unit))
        if (!unitScope || unitScope.book !== book.slug) bad.push(`${book.slug}/u${unit.unit}`)
      }
    }
    if (bad.length > 0) failing.push(`${resource.id}: ${bad.length} of ${parsed.books.length} (${bad.slice(0, 3).join(', ')})`)
  }
  assert.ok(checked > 0)
  assert.deepEqual(failing, [], `${failing.length} of ${checked} editions have divisions that do not open (${divisions} divisions read)`)
})
