// Paratext tagging and bracketed footnote isolation for An Egyptian Princess (Project Gutenberg
// #5460) and chaptered-prose works: standalone [...] scholarly notes and inline --[...]-- glosses
// populate unit.footnotes[] instead of polluting unit.text or NER/Atlas stops, and Preface /
// front-matter divisions carry paratext: true so measuredChapters() never picks a preface.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { chapteredProseStructure, parseChapteredEdition, parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { isParatextDivision, measuredChapters } from '../server/corpus/name-reading.mjs'
import { attestNameClaims, findNameClaims } from '../server/corpus/prose-names.mjs'
import { WORK as EGYPTIAN_PRINCESS_WORK } from '../server/corpus/works/an-egyptian-princess.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'

const gutenberg = (body) => [
  'Title: An Egyptian Princess, Complete',
  'Author: Georg Ebers',
  '',
  '*** START OF THE PROJECT GUTENBERG EBOOK AN EGYPTIAN PRINCESS ***',
  '',
  body,
  '',
  '*** END OF THE PROJECT GUTENBERG EBOOK AN EGYPTIAN PRINCESS ***',
  '',
].join('\n')

const EDITION = EGYPTIAN_PRINCESS_WORK.editions[0]

test('standalone [...] and inline --[...]-- scholarly notes attach to unit.footnotes[] and stay out of narrative text', () => {
  const sample = gutenberg([
    'PREFACE TO THE SECOND GERMAN EDITION.',
    '',
    'Aut prodesse volunt ant delectare poetae. This preface discusses Phanes and Herodotus.',
    '',
    'BOOK 1.',
    '',
    'CHAPTER I.',
    '',
    'On this moonlight night a bark was crossing the Canopic mouth of the Nile.',
    '',
    '   [The chlanis was a light summer-mantle, worn especially by the more elegant',
    '   Athenians. Herodotus mentions it often.]',
    '',
    'The old man smoothed the thick grey beard which clothed his cheeks, but left the lips free,--[The Spartans were not in the habit of wearing a beard on the upper lip.]--and asked abruptly: “Why so much enthusiasm, Phanes?”',
    '',
    '   [Alkman (Attic, Alkmaeon) flourished in Sparta about 650 B. C. Diodorus',
    '   and Strabo praise his verses.]',
    '',
    '   [According to Herodotus the beauty of Rhodopis was known from the Ganges',
    '   to the Indus.]',
    '',
    '   [See the parallel in the history of 2000 years later in the reigns',
    '   of Henry III. and IV. confronting the Jesuit influence, finally',
    '   culminating in assassination. D.W.]',
    '',
    '“That is a new song,” answered the old woman. “But hark! did not you hear a knock?”',
    '',
    '   [The last lines which contain the point of this song are:',
    '',
    '       Thus he spoke, and she, the while,',
    '       Heard him with a soothing smile;',
    '',
    '   --Translation from one of Anacreon’s songs]',
    '',
    'Without a moment’s hesitation Darius answered, “Of my Zopyrus.”--[Plutarch]',
  ].join('\n'))

  const parsed = parseChapteredEdition(EDITION, new Map([['text', Buffer.from(sample, 'utf8')]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['preface-to-the-second-german-edition', 'b1/c1'])
  assert.equal(parsed.books[0].paratext, true)
  assert.equal(parsed.books[1].paratext, undefined)

  const units = parsed.books[1].units
  assert.equal(units.length, 4, 'only the four narrative paragraphs become units')
  assert.equal(units[0].text, 'On this moonlight night a bark was crossing the Canopic mouth of the Nile.')
  assert.deepEqual(units[0].footnotes, [
    'The chlanis was a light summer-mantle, worn especially by the more elegant Athenians. Herodotus mentions it often.',
  ])

  assert.equal(
    units[1].text,
    'The old man smoothed the thick grey beard which clothed his cheeks, but left the lips free, and asked abruptly: “Why so much enthusiasm, Phanes?”',
  )
  assert.deepEqual(units[1].footnotes, [
    'The Spartans were not in the habit of wearing a beard on the upper lip.',
    'Alkman (Attic, Alkmaeon) flourished in Sparta about 650 B. C. Diodorus and Strabo praise his verses.',
    'According to Herodotus the beauty of Rhodopis was known from the Ganges to the Indus.',
  ])

  // Multi-paragraph bracketed note (Anacreon verse) stays intact as one footnote on the preceding unit.
  assert.equal(units[2].text, '“That is a new song,” answered the old woman. “But hark! did not you hear a knock?”')
  assert.equal(units[2].footnotes?.length, 1)
  assert.match(units[2].footnotes[0], /^The last lines which contain the point of this song are:\n\n/u)
  assert.match(units[2].footnotes[0], /—Translation from one of Anacreon’s songs$/u)

  // Trailing inline citation leaves clean prose and moves to footnotes.
  assert.equal(units[3].text, 'Without a moment’s hesitation Darius answered, “Of my Zopyrus.”')
  assert.deepEqual(units[3].footnotes, ['Plutarch'])

  // Ebook maker's D.W. note is dropped completely (neither narrative unit nor footnote).
  for (const unit of units) {
    assert.equal(unit.text.includes('['), false)
    assert.equal(unit.text.includes(']'), false)
    assert.equal(unit.text.includes('D.W.'), false)
    for (const note of unit.footnotes ?? []) assert.equal(note.includes('D.W.'), false)
  }

  // Footnote-only scholarly names and places never pollute narrative NER/Atlas attestations.
  const narrativeBooks = parsed.books.filter((book) => !isParatextDivision(book))
  const claims = [
    { key: 'phanes', label: 'Phanes', kind: 'person', matchNames: ['Phanes'] },
    { key: 'herodotus', label: 'Herodotus', kind: 'person', matchNames: ['Herodotus'] },
    { key: 'diodorus', label: 'Diodorus', kind: 'person', matchNames: ['Diodorus'] },
    { key: 'plutarch', label: 'Plutarch', kind: 'person', matchNames: ['Plutarch'] },
    { key: 'nile', label: 'Nile', kind: 'place', matchNames: ['Nile'] },
    { key: 'ganges', label: 'Ganges', kind: 'place', matchNames: ['Ganges'] },
  ]
  const found = findNameClaims(narrativeBooks, claims)
  assert.equal(found.get('phanes').length, 1)
  assert.equal(found.get('nile').length, 1)
  assert.equal(found.get('herodotus').length, 0)
  assert.equal(found.get('diodorus').length, 0)
  assert.equal(found.get('plutarch').length, 0)
  assert.equal(found.get('ganges').length, 0)
  attestNameClaims(narrativeBooks, claims)
  assert.deepEqual(units[1].spans.map((span) => span.key), ['phanes'])
})

test('chaptered-prose bracketedNotes accepts shorthand "standalone-brackets" and { opens, closes } objects', () => {
  const body = gutenberg([
    'CHAPTER I.',
    '',
    'Narrative line with [an inline phrase] kept untouched under standalone-brackets.',
    '',
    '[A standalone scholarly footnote attached to the line above.]',
    '',
    'Next narrative paragraph.',
  ].join('\n'))
  const sections = [{ pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: () => 'c1' }]
  const viaShorthand = parseGutenbergText(body, { sections, bracketedNotes: 'standalone-brackets' })
  assert.equal(viaShorthand.books[0].units.length, 2)
  assert.equal(viaShorthand.books[0].units[0].text, 'Narrative line with [an inline phrase] kept untouched under standalone-brackets.')
  assert.deepEqual(viaShorthand.books[0].units[0].footnotes, ['A standalone scholarly footnote attached to the line above.'])

  const viaObject = parseGutenbergText(body, { sections, bracketedNotes: { opens: /^[ \t]*\[/u, closes: /\][ \t]*$/u, standalone: true } })
  assert.deepEqual(viaObject.books[0].units, viaShorthand.books[0].units)
})

test('paratext divisions are detected by flag, title, or slug, and measuredChapters() never selects a preface', () => {
  assert.equal(isParatextDivision({ slug: 'front-1', paratext: true }), true)
  assert.equal(isParatextDivision({ slug: 'sec-1', title: 'Preface to the Second German Edition' }), true)
  assert.equal(isParatextDivision({ slug: 'sec-2', title: 'Introduction' }), true)
  assert.equal(isParatextDivision({ slug: 'sec-3', title: 'Foreword by the Translator' }), true)
  assert.equal(isParatextDivision({ slug: 'sec-4', title: 'Note by the Author' }), true)
  assert.equal(isParatextDivision('preface-to-the-ninth-german-edition'), true)
  assert.equal(isParatextDivision('translators-introduction'), true)
  assert.equal(isParatextDivision({ slug: 'b1/c1', title: 'Chapter 1' }), false)

  // Even a long Preface (longer than median / 3!) is never chosen by measuredChapters().
  const chapters = [
    { slug: 'preface-to-the-second-german-edition', title: 'Preface to the Second German Edition', paratext: true, length: 24_000 },
    { slug: 'preface-to-the-fourth-german-edition', title: 'Preface to the Fourth German Edition', length: 8_000 },
    { slug: 'introduction', title: 'Introduction', length: 12_000 },
    { slug: 'b1/c1', title: 'Chapter 1', length: 20_000 },
    { slug: 'b1/c2', title: 'Chapter 2', length: 19_000 },
    { slug: 'b2/c1', title: 'Chapter 1', length: 21_000 },
    { slug: 'b2/c16', title: 'Chapter 16', length: 18_000 },
  ]
  assert.deepEqual(measuredChapters(chapters), ['b1/c1', 'b2/c1', 'b2/c16'])

  // An Egyptian Princess Work definition marks all four prefaces as paratext.
  const prefaceSections = EDITION.sections.filter((section) => section.paratext === true)
  assert.equal(prefaceSections.length, 1)
  assert.match('PREFACE TO THE SECOND GERMAN EDITION.', prefaceSections[0].pattern)
})

const INSTALLED_TEXT_PATH = process.env.MINNEX_TEST_EGYPTIAN_PRINCESS_TEXT ?? ''

test('installed An Egyptian Princess parses cleanly with 165 isolated footnotes and passes catalog validation', { skip: !INSTALLED_TEXT_PATH || !existsSync(INSTALLED_TEXT_PATH) }, () => {
  const textBytes = readFileSync(INSTALLED_TEXT_PATH)
  const namesBytes = readFileSync(new URL('../reviewed-sources/work-names/an-egyptian-princess.names.json', import.meta.url))
  const parsed = parseChapteredEdition(EDITION, new Map([['text', textBytes]]))
  const structure = chapteredProseStructure(parsed)
  assert.equal(structure.books.length, 36)
  assert.equal(structure.units, 2980)
  assert.equal(structure.words, 175_505)
  assert.equal(structure.footnotes, 165)
  assert.deepEqual(
    parsed.books.filter((book) => book.paratext).map((book) => book.slug),
    [
      'preface-to-the-second-german-edition',
      'preface-to-the-fourth-german-edition',
      'preface-to-the-fifth-german-edition',
      'preface-to-the-ninth-german-edition',
    ],
  )
  assert.equal(
    parsed.books.some((book) => book.units.some((unit) => unit.text.includes('[') || unit.text.includes(']'))),
    false,
    'no bracketed scholarly notes remain in narrative unit text',
  )
  const measured = measuredChapters(parsed.books.map((book) => ({
    slug: book.slug,
    title: book.title,
    paratext: book.paratext,
    length: book.units.reduce((total, unit) => total + unit.text.length, 0),
  })))
  assert.deepEqual(measured, ['b1/c1', 'b2/c1', 'b2/c16'])

  const resource = findResourceDefinition('an-egyptian-princess')
  const validated = validateChapteredEdition(EDITION, new Map([['text', textBytes]]), resource.validator, namesBytes)
  assert.equal(validated.footnotes, 165)
  assert.equal(validated.units, 2980)
})
