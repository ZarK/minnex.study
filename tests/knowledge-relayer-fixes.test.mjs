// The four live-verified data fixes plus the Seshat sentence grammar (issue #52;
// design/knowledge-details-log.md "Bugs found this pass").

import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeMaybeUtf8 } from '../server/atlas/world/text-encoding.mjs'
import { correctedCliopatriaTerritory, correctedWikidataId } from '../server/atlas/world/cliopatria.mjs'
import { cutOnSentenceBoundary } from '../server/preview-text.mjs'
import { stripReferenceLists, stripReferenceMarkup } from '../server/graph/tipnr.mjs'
import { bookDisplayTitle } from '../server/corpus/bible-adapter.mjs'
import { humanizeSeshatValue, parseVariableTables } from '../server/seshat-preview-service.mjs'
import { previewAttributionLine, previewProviderLabel } from '../src/resources/knowledge-preview-api.ts'

const A_UMLAUT = String.fromCharCode(0xe4)
const REPLACEMENT = String.fromCharCode(0xfffd)

test('mixed-encoding repair recovers both genuine encodings and never inserts a replacement character', () => {
  const quartaer = `Quart${A_UMLAUT}r`
  // A Latin-1 source: the byte 0xE4 arrives as ä after the byte-preserving decode and
  // must stay exactly that.
  assert.equal(decodeMaybeUtf8(quartaer), quartaer)
  // A UTF-8 source: ä arrives as the two-character mojibake pair under the Latin-1
  // decode and re-decodes to the real character.
  const utf8Pair = Buffer.from(quartaer, 'utf8').toString('latin1')
  assert.equal(decodeMaybeUtf8(utf8Pair), quartaer)
  // ASCII passes untouched, and nothing ever becomes U+FFFD.
  assert.equal(decodeMaybeUtf8('charcoal'), 'charcoal')
  assert.ok(!decodeMaybeUtf8(utf8Pair).includes(REPLACEMENT))
})

test('the Wikidata crosswalk correction fixes exactly the sourced mislink and nothing else', () => {
  assert.equal(correctedWikidataId('Roman Empire', 'Q12544'), 'Q2277')
  // A record the publisher later fixes is never touched.
  assert.equal(correctedWikidataId('Roman Empire', 'Q2277'), 'Q2277')
  // The Byzantine Empire keeps its own item.
  assert.equal(correctedWikidataId('Byzantine Empire', 'Q12544'), 'Q12544')
  assert.equal(correctedWikidataId('Roman Empire', null), null)

  // Alexander's 331–324 BCE conquests mislabeled as Ptolemaic Kingdom in Cliopatria re-attribute
  // to Macedonian Empire (Q83958), while genuine post-307 BCE Ptolemaic Kingdom rows stay intact.
  const alex331 = correctedCliopatriaTerritory({
    name: 'Ptolemaic Kingdom',
    wikidataId: 'Q2320005',
    wikipediaSlug: 'Ptolemaic_Kingdom',
    memberOf: null,
    sourceFromYear: -331,
    sourceToYear: -327,
  })
  assert.equal(alex331.name, 'Macedonian Empire')
  assert.equal(alex331.wikidataId, 'Q83958')
  assert.equal(alex331.memberOf, '(Macedonian Empire)')

  const alex326 = correctedCliopatriaTerritory({
    name: 'Ptolemaic Kingdom',
    wikidataId: 'Q2320005',
    wikipediaSlug: 'Ptolemaic_Kingdom',
    memberOf: null,
    sourceFromYear: -326,
    sourceToYear: -324,
  })
  assert.equal(alex326.name, 'Macedonian Empire')
  assert.equal(alex326.wikidataId, 'Q83958')

  const realPtolemy = correctedCliopatriaTerritory({
    name: 'Ptolemaic Kingdom',
    wikidataId: 'Q2320005',
    wikipediaSlug: 'Ptolemaic_Kingdom',
    memberOf: null,
    sourceFromYear: -307,
    sourceToYear: -302,
  })
  assert.equal(realPtolemy.name, 'Ptolemaic Kingdom')
  assert.equal(realPtolemy.wikidataId, 'Q2320005')
})

test('capped extracts end on real sentence boundaries; abbreviations never count as ends', () => {
  const text = 'The Great Pyramid was built ca. 2560 BCE for Khufu. It stood as the tallest structure for millennia. A third sentence follows.'
  const cut = cutOnSentenceBoundary(text, 105)
  assert.equal(cut, 'The Great Pyramid was built ca. 2560 BCE for Khufu. It stood as the tallest structure for millennia.')
  // The "ca." period is not a boundary: cutting inside the first sentence keeps the
  // whole window with an ellipsis rather than ending at "ca.".
  const early = cutOnSentenceBoundary(text, 40)
  assert.ok(early.endsWith('…'))
  assert.ok(!early.endsWith('ca.'))
  // Short text passes through; a single over-long sentence keeps the hard cut.
  assert.equal(cutOnSentenceBoundary('One line.', 400), 'One line.')
  assert.ok(cutOnSentenceBoundary('word '.repeat(100), 50).endsWith('…'))
})

test('reference markup strips to its prose and never eats surrounding text', () => {
  assert.equal(
    stripReferenceMarkup('Paul stayed two years {<ref="Act.28.16; Rom. 1:7">with the church there</ref>} awaiting trial.'),
    'Paul stayed two years with the church there awaiting trial.',
  )
  assert.equal(stripReferenceMarkup('No markup here, 2 < 3 stays.'), 'No markup here, 2 < 3 stays.')
})

// The TIPNR descriptions of STEPBible b86d26c, as the installed data writes them.
test('the verse lists ending a description go; every other parenthesis stays', () => {
  assert.equal(
    stripReferenceLists('Rome was the capital of the Roman Empire, where Paul was imprisoned and wrote several epistles (Act.28.16; Rom. 1:7).'),
    'Rome was the capital of the Roman Empire, where Paul was imprisoned and wrote several epistles.',
  )
  assert.equal(stripReferenceLists('Abihu was a son of Aaron who served as a priest. (Exo.6.23)'), 'Abihu was a son of Aaron who served as a priest.')
  assert.equal(
    stripReferenceLists('Arpachshad was born two years after the flood and was an ancestor of Abraham (Gen.10.22,24; 11:10-13; 1Ch.1.17-18,24; Luke 3:36).'),
    'Arpachshad was born two years after the flood and was an ancestor of Abraham.',
  )
  assert.equal(stripReferenceLists('Midian was defeated by Gideon (Judges 6-8).'), 'Midian was defeated by Gideon.')
  assert.equal(stripReferenceLists('Asa reigned in Judah (1Kings 15; 2Chr 14-16).'), 'Asa reigned in Judah.')
  // Not reference lists: a count, a year, an aside.
  assert.equal(stripReferenceLists('Azgad was the ancestor of 1,222 (or 2,322) exiles who returned to Jerusalem.'), 'Azgad was the ancestor of 1,222 (or 2,322) exiles who returned to Jerusalem.')
  assert.equal(stripReferenceLists('Ashhur was the father (ie founder) of Tekoa.'), 'Ashhur was the father (ie founder) of Tekoa.')
  assert.equal(stripReferenceLists('A city destroyed (586) by Babylon.'), 'A city destroyed (586) by Babylon.')
})

test('book names a source writes in capitals read in title case; the rest stay as written', () => {
  // En Levende Bok (eBible.org noblb) writes its book names in capitals.
  assert.equal(bookDisplayTitle({ book: 'MAT', title: 'MATTEUS' }), 'Matteus')
  assert.equal(bookDisplayTitle({ book: 'ROM', title: 'ROMERNE' }), 'Romerne')
  assert.equal(bookDisplayTitle({ book: '1CO', title: '1. KORINTER' }), '1. Korinter')
  assert.equal(bookDisplayTitle({ book: 'ACT', title: 'APOSTLENES GJERNINGER' }), 'Apostlenes Gjerninger')
  assert.equal(bookDisplayTitle({ book: '2KI', title: 'II KINGS' }), 'II Kings')
  // Svenska Folkbibeln and the English editions already write names in mixed case.
  assert.equal(bookDisplayTitle({ book: 'GEN', title: 'Första Moseboken' }), 'Första Moseboken')
  assert.equal(bookDisplayTitle({ book: 'REV', title: 'Johannes’ åpenbaring' }), 'Johannes’ åpenbaring')
  // A book without a name of its own keeps its code.
  assert.equal(bookDisplayTitle({ book: 'MAT', title: null }), 'MAT')
})

test('Seshat values read as sentences, never notation', () => {
  assert.equal(humanizeSeshatValue('[ 50,000,000 to 60,000,000 ] people', '100 CE'), 'about 50 to 60 million people around 100 CE')
  assert.equal(humanizeSeshatValue('5,800,000 km2', null), 'about 5.8 million square kilometers')
  assert.equal(humanizeSeshatValue('1,000,000 people', null), 'about 1 million people')
  assert.equal(humanizeSeshatValue('Latin', null), 'Latin')
  assert.equal(humanizeSeshatValue('inferred present', null), 'Probably present')
  assert.equal(humanizeSeshatValue('Rome', '31 BCE 284 CE'), 'Rome 31 BCE to 284 CE')
  // A bare no-data token is not a fact — never "about uncoded".
  assert.equal(humanizeSeshatValue('[ uncoded ]', null), '')
  assert.equal(humanizeSeshatValue('unknown', '100 CE'), '')
  // The production parse strips "uncoded" first, leaving an empty bracket — that
  // must format to nothing too, never a bare "about".
  assert.equal(humanizeSeshatValue('[ ]', null), '')
  assert.equal(humanizeSeshatValue('[]', '100 CE'), '')
  // A years string outside the canonical shapes joins with a dash, never parentheses.
  assert.equal(humanizeSeshatValue('Latin', 'late first millennium BCE'), 'Latin — late first millennium BCE')
  assert.ok(!humanizeSeshatValue('Latin', 'late first millennium BCE').includes('('))
})

test('the production table parse keeps inferred codes so readers see the certainty', () => {
  const html = `
    <table>
      <tr><th>Variable</th><th>Coded Value</th><th>Year</th></tr>
      <tr><td>Professional Soldier</td><td>Inferred Present</td><td>100 CE</td></tr>
      <tr><td>Written Record</td><td>disputed present</td><td></td></tr>
      <tr><td>Road</td><td>[ uncoded ]</td><td></td></tr>
    </table>`
  const rows = parseVariableTables(html)
  const soldier = rows.find((row) => row.label === 'Professional Soldier')
  // The scraped capitalization normalizes but the certainty survives the parse.
  assert.equal(soldier.value, 'inferred present')
  // The same path the fact sheet uses voices the code as words.
  assert.equal(humanizeSeshatValue(soldier.value, soldier.years), 'Probably present around 100 CE')
  // Other certainty words still clean away outside the inferred pair.
  const record = rows.find((row) => row.label === 'Written Record')
  assert.equal(record.value, 'present')
  // An uncoded cell survives the parse as an empty bracket and formats to nothing.
  const road = rows.find((row) => row.label === 'Road')
  assert.equal(humanizeSeshatValue(road.value, road.years), '')
})

test('provider labels and attribution lines bind to exact hosts, not lookalikes', () => {
  assert.equal(previewProviderLabel('https://seshat-db.com/core/polity/it_roman_principate'), 'Seshat')
  assert.equal(previewProviderLabel('https://www.seshat-db.com/core/polity/it_roman_principate'), 'Seshat')
  assert.equal(previewProviderLabel('https://seshat-db.evil.example/core/polity/x'), 'seshat-db.evil.example')
  // The allowlist is exact hosts, matching hasKnowledgePreview — no wildcard subdomains.
  assert.equal(previewProviderLabel('https://sub.seshat-db.com/core/polity/x'), 'sub.seshat-db.com')
  assert.equal(previewAttributionLine('https://seshat-db.evil.example/core/polity/x'), 'From seshat-db.evil.example')
  assert.equal(previewAttributionLine('https://pleiades.stoa.org/places/363962'), 'From Pleiades, a community-built gazetteer of ancient places — CC BY')
})
