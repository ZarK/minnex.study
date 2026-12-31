import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseSeshatPolityHtml, parseSeshatPolityUrl } from '../server/seshat-preview-service.mjs'

test('parseSeshatPolityUrl accepts official polity pages and rejects lookalikes', () => {
  assert.deepEqual(parseSeshatPolityUrl('https://seshat-db.com/core/polity/it_roman_principate'), {
    id: 'it_roman_principate',
    polityUrl: 'https://seshat-db.com/core/polity/it_roman_principate',
  })
  assert.throws(() => parseSeshatPolityUrl('https://evil.example/core/polity/it_roman_principate'))
  assert.throws(() => parseSeshatPolityUrl('https://seshat-db.com/core/polity/it_roman_principate/edit'))
})

test('parseSeshatPolityHtml keeps the description and the useful coded facts', () => {
  const html = `
    <h1>Roman Empire - Principate</h1>
    <h2>General Description</h2>
    <p>The Roman Principate (31 BCE-284 CE) refers to the first period of the Roman Empire.</p>
    <p>Rome was able to unite a huge swathe of territory.</p>
    <a id="general_var">General Variables</a>
    <table>
      <tr><th>Variable</th><th>Coded Value / Certainty Tags</th><th>Year(s)</th></tr>
      <tr><td>Capital</td><td>Rome Expert</td><td>31 BCE 284 CE</td></tr>
      <tr><td>Language</td><td>Latin Expert</td><td>31 BCE 284 CE</td></tr>
      <tr><td>Polity Population</td><td>50,000,000 people</td><td>1 CE</td></tr>
      <tr><td>Professional Soldier</td><td>Present</td><td>31 BCE 284 CE</td></tr>
      <tr><td>Road</td><td>Present</td><td>31 BCE 284 CE</td></tr>
    </table>
  `
  const parsed = parseSeshatPolityHtml(html, { id: 'it_roman_principate', polityUrl: 'https://seshat-db.com/core/polity/it_roman_principate' })
  assert.equal(parsed.title, 'Roman Empire - Principate')
  assert.match(parsed.extract, /first period of the Roman Empire/)
  assert.ok(parsed.facts.some((fact) => fact.label === 'Capital' && fact.value.includes('Rome')))
  assert.ok(parsed.facts.some((fact) => fact.label === 'Language' && fact.value.includes('Latin')))
  // Values reach readers as sentences (issue #52): the raw `50,000,000 people (1 CE)`
  // notation reads "about 50 million people around 1 CE".
  assert.ok(parsed.facts.some((fact) => fact.label === 'Polity Population' && fact.value === 'about 50 million people around 1 CE'))
  // The grouped sections carry reader labels ("Polity Population" → "People", with the
  // unit word dropped beneath that label).
  assert.ok(parsed.sections.some((section) => section.heading === 'How large it was'
    && section.facts.some((fact) => fact.label === 'People' && fact.value === 'about 50 million around 1 CE')))
  assert.ok(parsed.sections.some((section) => section.heading === 'What was present' && section.facts.some((fact) => fact.label === 'Road')))
})
