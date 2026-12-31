// Bible JSON parser, structural scanner, validator, and pinned public-domain Norwegian
// Bible definitions (server/corpus/bible-json.mjs, server/validators.mjs).

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  LOCALIZED_BIBLE_BOOK_TITLES,
  NORWEGIAN_PUBLIC_DOMAIN_BIBLE_RESOURCES,
  SCROLLMAPPER_BOOK_TO_OSIS,
  parseBibleJson,
  scanBibleJsonStructure,
} from '../server/corpus/bible-json.mjs'
import { ResourceValidationError, validateBibleJson } from '../server/validators.mjs'

const syntheticNorskJson = JSON.stringify({
  translation: 'Norsk: Bibelen på Norsk (1930)',
  books: [
    {
      name: 'Genesis',
      chapters: [
        {
          chapter: 1,
          verses: [
            { verse: 1, text: 'I begynnelsen skapte Gud himmelen og jorden.' },
            { verse: 2, text: 'Og jorden var øde og tom.' },
          ],
        },
      ],
    },
    {
      name: 'John',
      chapters: [
        {
          chapter: 1,
          verses: [
            { verse: 25, text: 'og de spurte ham: Hvorfor døper du da, når du ikke er Messias, og heller ikke Elias, og heller ikke profeten?' },
          ],
        },
      ],
    },
    {
      name: 'Revelation of John',
      chapters: [
        {
          chapter: 22,
          verses: [
            { verse: 21, text: 'Vår Herre Jesu Kristi nåde være med eder alle! Amen.' },
          ],
        },
      ],
    },
  ],
})

test('parseBibleJson produces bible-adapter-compatible book/chapter/verse structures with Norwegian titles', () => {
  const bokmal = parseBibleJson(syntheticNorskJson, { language: 'nob' })
  assert.equal(bokmal.length, 3)
  assert.equal(bokmal[0].book, 'GEN')
  assert.equal(bokmal[0].title, '1. Mosebok')
  assert.equal(bokmal[0].chapters[0].verses[0].text, 'I begynnelsen skapte Gud himmelen og jorden.')
  assert.deepEqual(bokmal[0].chapters[0].verses[0].paragraphs, [{ style: 'p', text: 'I begynnelsen skapte Gud himmelen og jorden.' }])
  assert.equal(bokmal[1].book, 'JHN')
  assert.equal(bokmal[1].title, 'Johannes')
  assert.equal(bokmal[2].book, 'REV')
  assert.equal(bokmal[2].title, 'Johannes’ åpenbaring')

  const nynorsk = parseBibleJson(syntheticNorskJson, { language: 'nno' })
  assert.equal(nynorsk[2].title, 'Openberringa')
})

test('localized Norwegian Bokmål and Nynorsk title tables cover all 66 canonical Protestant books', () => {
  const uniqueCodes = new Set(SCROLLMAPPER_BOOK_TO_OSIS.values())
  assert.equal(uniqueCodes.size, 66)
  for (const language of ['nob', 'nno']) {
    const titles = LOCALIZED_BIBLE_BOOK_TITLES[language]
    assert.equal(titles.size, 66, `${language} title count`)
    for (const code of uniqueCodes) {
      assert.ok(titles.get(code)?.length > 0, `${language} missing title for ${code}`)
    }
  }
})

test('scanBibleJsonStructure and validateBibleJson enforce exact pinned structure and reject drift', async (context) => {
  const structure = scanBibleJsonStructure(syntheticNorskJson)
  assert.deepEqual(structure.books, ['GEN', 'JHN', 'REV'])
  assert.equal(structure.chapters, 3)
  assert.equal(structure.verses, 4)
  assert.equal(structure.distinctAddresses, 4)
  assert.equal(structure.nonEmptyVerses, 4)
  assert.deepEqual(structure.unknownBooks, [])

  const directory = await mkdtemp(join(tmpdir(), 'minnex-bible-json-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const filePath = join(directory, 'Norsk.json')
  await writeFile(filePath, syntheticNorskJson, 'utf8')

  const resource = {
    validator: {
      kind: 'bible-json',
      expectedBooks: ['GEN', 'JHN', 'REV'],
      expectedChapters: 3,
      expectedVerses: 4,
      expectedDistinctAddresses: 4,
      expectedNonEmptyVerses: 4,
    },
  }
  const validated = await validateBibleJson(resource, filePath)
  assert.deepEqual(validated, {
    books: 3,
    chapters: 3,
    verses: 4,
    nonEmptyVerses: 4,
    distinctAddresses: 4,
  })

  // Mismatched verse count fails honestly.
  await assert.rejects(
    validateBibleJson({ validator: { ...resource.validator, expectedVerses: 5 } }, filePath),
    (error) => error instanceof ResourceValidationError && error.code === 'incomplete',
  )
})

test('pinned Norwegian public-domain Bible definitions carry immutable commit SHAs, SHA-256 hashes, and 66-book contracts', () => {
  assert.deepEqual(
    NORWEGIAN_PUBLIC_DOMAIN_BIBLE_RESOURCES.map((resource) => resource.id),
    ['bible-nob-1930', 'bible-nno-1921'],
  )
  for (const resource of NORWEGIAN_PUBLIC_DOMAIN_BIBLE_RESOURCES) {
    assert.equal(resource.kind, 'corpus')
    assert.equal(resource.work, 'bible')
    assert.equal(resource.validator.kind, 'bible-json')
    assert.equal(resource.validator.expectedBooks.length, 66)
    assert.equal(resource.validator.expectedChapters, 1_189)
    assert.equal(resource.validator.expectedVerses, 31_102)
    assert.match(resource.rights, /Public domain/i)
    assert.equal(resource.assets.length, 1)
    assert.match(resource.assets[0].sha256, /^[0-9a-f]{64}$/u)
    assert.match(resource.assets[0].url, /^https:\/\/raw\.githubusercontent\.com\/scrollmapper\/bible_databases\/[0-9a-f]{40}\//u)
  }
})
