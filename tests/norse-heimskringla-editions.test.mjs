// Tests for the heimskringla.no pinned MediaWiki parser (server/corpus/heimskringla-wiki.mjs)
// and the 6 strictly public-domain Norse editions added in Heimskringla (nob, nno, non),
// Orkneyinga saga (nno, non), and Friðþjófs saga (nob).

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import { chapteredDivisionDigest, parseChapteredEdition, printedDivisionLabels, strayControlCharacters } from '../server/corpus/chaptered-prose.mjs'
import { annotateHeimskringla } from '../server/corpus/heimskringla-names.mjs'
import {
  cleanInlineWikitext,
  extractMediaWikiWikitext,
  liftHeimskringlaFootnotes,
  parseHeimskringlaWiki,
  stripBalancedSilentLinks,
  stripNavboxTables,
  stripWikiTemplates,
} from '../server/corpus/heimskringla-wiki.mjs'
import { HISTORICAL_LITERATURE_CORPUS_ID, HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'
import { findResourceDefinition } from '../server/resource-catalog.mjs'
import { validateChapteredEdition } from '../server/validators.mjs'

const apiPayload = (content, title = 'Test') => Buffer.from(JSON.stringify({
  batchcomplete: true,
  query: {
    pages: [{
      pageid: 1,
      ns: 0,
      title,
      revisions: [{ slots: { main: { contentmodel: 'wikitext', contentformat: 'text/x-wiki', content } } }],
    }],
  },
}))

test('extractMediaWikiWikitext unwraps API JSON (v2 and v1) and raw wikitext, refusing empty/missing pages', () => {
  const v2 = apiPayload("'''1.''' Tekst.").toString('utf8')
  assert.equal(extractMediaWikiWikitext(v2, 'v2'), "'''1.''' Tekst.")

  const v1 = JSON.stringify({ query: { pages: { 42: { revisions: [{ '*': 'Rå tekst' }] } } } })
  assert.equal(extractMediaWikiWikitext(v1, 'v1'), 'Rå tekst')

  assert.equal(extractMediaWikiWikitext('\uFEFFLinje 1\r\nLinje 2', 'raw'), 'Linje 1\nLinje 2')

  const missing = JSON.stringify({ query: { pages: [{ missing: true }] } })
  assert.throws(() => extractMediaWikiWikitext(missing, 'missing'), /no revision content/u)
})

test('wikitext cleaners strip templates, navboxes, categories, nested image captions, and decode entities', () => {
  const withNav = [
    '{| class="toccolours" border="1"',
    '|-',
    '! Velg språk !! [[Fil:Norsk.gif|32px|link=Kongesogur]]',
    '|}',
    '',
    'Første linje.',
  ].join('\n')
  assert.equal(stripNavboxTables(withNav).trim(), 'Første linje.')

  const withNestedImage = "Før [[Bilde: Naustdal.jpg|thumb|400px|<center>'''''Tekst'''''. Foto: [[Bruker:Jesper|Jesper.</center>]]]]'''12.''' Etter[[Kategori:Kongesagaer]]"
  assert.equal(stripBalancedSilentLinks(withNestedImage), "Før '''12.''' Etter")

  const withTemplates = '<div class="toclimit-{{{1|{{{limit|3}}}}}}">__TOC__</div><!-- kommentar -->{{Mal|ytre {{indre|x}}}}Tekst __NOTOC__'
  assert.equal(stripWikiTemplates(withTemplates), 'Tekst ')

  const inline = "[[Snorre: Kongesagaer|'''Kongesagaer''']] om [[Nidaros]] og [[Medium:Kart.jpg|Orknøerne]], s&#491;gur (&amp;#596;: sagas) á <font face\"Old1NordicTimes\" size\"3\">Q</font>gdum [https://example.org ekstern]"
  assert.equal(cleanInlineWikitext(inline), 'Kongesagaer om Nidaros og Orknøerne, sǫgur (ɔ: sagas) á Ǫgdum ekstern')
})

test('liftHeimskringlaFootnotes extracts <ref> notes, strips wiki-editor Bruker asides and optional Flateyjarbók page markers', () => {
  const src = "Tunge<ref>''Dansk tunge'' [kommentar ([[Bruker:Jesper|jl]])] i Norden.</ref>, 12 hundrede<ref>1440</ref> skibe.<ref name=a>Første del</ref><ref follow=a>og andre del.</ref>\n<references/>"
  const { text, notes } = liftHeimskringlaFootnotes(src)
  assert.equal(text.includes('<ref'), false)
  assert.equal(text.includes('<references'), false)
  assert.deepEqual(notes, ['Dansk tunge i Norden.', '1440', 'Første del og andre del.'])

  const flatey = 'Nórr dualdizst þar um sumarit |<ref>111</ref> þar til er sniafade.<ref>tilf. Cd.</ref>'
  const lifted = liftHeimskringlaFootnotes(flatey, { stripPipePageMarkers: true })
  assert.equal(lifted.text.includes('|'), false)
  assert.deepEqual(lifted.notes, ['tilf. Cd.'])
})

test('parseHeimskringlaWiki preserves <poem>, colon-indented skaldic stanzas, and <blockquote> <br> stanzas as verse', () => {
  const wikitext = `{| class="toccolours"
! Velg språk
|}

<center>'''Haraldz saga ins hárfagra'''</center>

<center>'''18. Orrosta í Hafrsfirði.'''</center>

Tíðendi þau spurðusk<ref>Hafrsfjord i Rogaland.</ref> sunnan ór landi.

<blockquote>
51.<br>
Heyrðir í Hafrsfirði,<br>
hvé hizug barðisk<br>
<br>
52.<br>
Hlaðnir v&#491;&#769;ru h&#491;lða<br>
ok hvítra skjalda
</blockquote>

<poem>
Fyrste lina
Andre lina

Tredje lina
Fjerde lina
</poem>

::Vel har Harald Gamle
::hevnet, og Haakons svender

'''Noter:'''
<references/>
[[Kategori:Kongesagaer]]`

  const parsed = parseHeimskringlaWiki(
    [{ raw: apiPayload(wikitext).toString('utf8'), part: 'harald-harfager', partTitle: 'Haraldz saga ins hárfagra' }],
    { mode: 'numbered', edition: { title: 'Heimskringla', language: 'non' } },
  )
  assert.equal(parsed.books.length, 1)
  const [chapter] = parsed.books
  assert.equal(chapter.slug, 'harald-harfager/c18')
  assert.equal(chapter.title, '18. Orrosta í Hafrsfirði')
  assert.equal(chapter.units.length, 6)

  assert.equal(chapter.units[0].text, 'Tíðendi þau spurðusk sunnan ór landi.')
  assert.deepEqual(chapter.units[0].footnotes, ['Hafrsfjord i Rogaland.'])
  assert.equal(chapter.units[0].paragraphStyle, undefined)

  // Two <blockquote> stanzas split on <br>\n<br>\n, preserving single <br>\n line breaks.
  assert.equal(chapter.units[1].paragraphStyle, 'verse')
  assert.equal(chapter.units[1].text, '51.\nHeyrðir í Hafrsfirði,\nhvé hizug barðisk')
  assert.equal(chapter.units[2].paragraphStyle, 'verse')
  assert.equal(chapter.units[2].text, '52.\nHlaðnir vǫ́ru hǫlða\nok hvítra skjalda')

  // Two <poem> stanzas.
  assert.equal(chapter.units[3].paragraphStyle, 'verse')
  assert.equal(chapter.units[3].text, 'Fyrste lina\nAndre lina')
  assert.equal(chapter.units[4].paragraphStyle, 'verse')
  assert.equal(chapter.units[4].text, 'Tredje lina\nFjerde lina')

  // Colon-indented stanza.
  assert.equal(chapter.units[5].paragraphStyle, 'verse')
  assert.equal(chapter.units[5].text, 'Vel har Harald Gamle\nhevnet, og Haakons svender')
  assert.deepEqual(strayControlCharacters(parsed), [])
})

test('parseChapteredEdition handles multi-page Heimskringla with preface, chapterOffset merging, and irregular chapter headers', () => {
  const preface = `<center>'''Snorre Sturlasøns fortale'''</center>

I denne bog lod jeg skrive gamle frasagn.<ref>Første note.</ref>

'''Noter:'''
<references/>`

  const grafeld1 = `<center>'''Eiriksønnernes saga'''</center>

'''1.''' Eiriksønnerne tog nu kongedømme.

'''2'''. Andet kapitel med punktum udenfor.`

  const grafeld2 = `<center>'''Haakon jarls saga'''</center>

::<center>'''K. 1.'''</center>

Sigurd jarls søn Haakon var inde i Trondhjem.

K 2. Frá Úlfi Óspakssyni.

Úlfr var vitr maðr.`

  const edition = {
    id: 'test-hk',
    language: 'nob',
    format: 'heimskringla-wiki',
    wikiMode: 'numbered',
    chapterLabel: 'Kapittel',
    title: 'Kongesagaer',
    author: 'Snorre Sturlasøn',
    translator: 'Gustav Storm',
    pages: [
      { assetId: 'preface', mode: 'single', slug: 'preface', title: 'Snorre Sturlasøns fortale' },
      { assetId: 'harald-grafeld-1', part: 'harald-grafeld', partTitle: 'Eiriksønnernes saga og Haakon jarls saga' },
      { assetId: 'harald-grafeld-2', part: 'harald-grafeld', partTitle: 'Eiriksønnernes saga og Haakon jarls saga', chapterOffset: 2, titlePrefix: 'Haakon jarls saga, ' },
    ],
    assetIds: ['preface', 'harald-grafeld-1', 'harald-grafeld-2'],
    spinePaths: ['preface', 'harald-grafeld/c1', 'harald-grafeld/c2', 'harald-grafeld/c3', 'harald-grafeld/c4'],
  }

  const assets = new Map([
    ['preface', apiPayload(preface)],
    ['harald-grafeld-1', apiPayload(grafeld1)],
    ['harald-grafeld-2', apiPayload(grafeld2)],
  ])

  const parsed = parseChapteredEdition(edition, assets)
  assert.equal(parsed.printedLabels, true)
  assert.deepEqual(parsed.books.map((book) => book.slug), edition.spinePaths)
  assert.deepEqual(parsed.books.map((book) => book.title), [
    'Snorre Sturlasøns fortale',
    'Kapittel 1',
    'Kapittel 2',
    'Haakon jarls saga, 1',
    'Haakon jarls saga, 2. Frá Úlfi Óspakssyni',
  ])
  const labels = printedDivisionLabels(parsed)
  assert.equal(labels.get('harald-grafeld/c3'), 'Eiriksønnernes saga og Haakon jarls saga, Haakon jarls saga, 1')

  const validated = validateChapteredEdition(edition, assets, {
    books: 5,
    firstBook: 'preface',
    lastBook: 'harald-grafeld/c4',
    units: 5,
    words: 29,
    footnotes: 1,
    divisionsSha256: chapteredDivisionDigest(parsed),
    title: 'Kongesagaer',
    author: 'Snorre Sturlasøn',
    translator: 'Gustav Storm',
    samples: [['harald-grafeld/c3', 1, 'Sigurd jarls søn Haakon']],
  })
  assert.equal(validated.books, 5)
  assert.equal(validated.footnotes, 1)
})

test('parseChapteredEdition handles wiki-headings (Orkneyinga nno/non) and single with trailingSections (Frithiofs nob)', () => {
  const orkneyNno = `<div class="toclimit-{{{1|{{{limit|3}}}}}}">__TOC__</div>

==== 1. NOREG FUNNE. ====
Fornjot hev ein konge heitt.<ref>Note ein.</ref>

==== BISKOP ADAM VERT INNEBREND. ====
Då biskop Jon døydde på Katanes.

'''Fotnotar:'''
<references/>`

  const parsedNno = parseChapteredEdition({
    id: 'test-ork-nno',
    language: 'nno',
    format: 'heimskringla-wiki',
    wikiMode: 'wiki-headings',
    textAssetId: 'text',
    assetIds: ['text'],
  }, new Map([['text', apiPayload(orkneyNno)]]))
  assert.deepEqual(parsedNno.books.map((book) => book.slug), ['c1', 'biskop-adam-vert-innebrend'])
  assert.deepEqual(parsedNno.books[0].units[0].footnotes, ['Note ein.'])

  const orkneyNon = `===Fundinn Noregr===
Forniotr hefir konungr hæitit |<ref>111</ref> ok hann red.<ref>Cd.</ref>

'''Beitir feck Noregh'''
Górr hefir verit kalladr sækonungr.

===Brenna Adams byskups===
Þa er Jonn byskup anndadiz.`

  const parsedNon = parseChapteredEdition({
    id: 'test-ork-non',
    language: 'non',
    format: 'heimskringla-wiki',
    wikiMode: 'wiki-headings',
    boldSubheadings: true,
    stripPipePageMarkers: true,
    textAssetId: 'text',
    assetIds: ['text'],
  }, new Map([['text', apiPayload(orkneyNon)]]))
  assert.deepEqual(parsedNon.books.map((book) => book.slug), [
    'fundinn-noregr/opening',
    'fundinn-noregr/beitir-feck-noregh',
    'brenna-adams-byskups',
  ])
  assert.equal(parsedNon.books[0].units[0].text, 'Forniotr hefir konungr hæitit ok hann red.')
  assert.deepEqual(parsedNon.books[0].units[0].footnotes, ['Cd.'])

  const frithiofNob = `<center>'''Sagaen om Fridtjov den frøkne'''<br>Kristiania, 1901</center>

Der var engang en konge, som hed Bele.<ref>Sogn.</ref>

::Hil dig Ellide,
::il over bølgen

'''Noter:'''
<references />

'''Anmerkninger:'''

''Til side 3.''

Forklaring om skibet.`

  const parsedFrithiof = parseChapteredEdition({
    id: 'test-frithiof',
    language: 'nob',
    format: 'heimskringla-wiki',
    wikiMode: 'single',
    slug: 'saga',
    divisionTitle: 'Sagaen om Fridtjov den frøkne',
    trailingSections: [{ pattern: /^'''Anmerkninger:'''$/u, slug: 'anmerkninger', title: 'Anmerkninger' }],
    textAssetId: 'text',
    assetIds: ['text'],
  }, new Map([['text', apiPayload(frithiofNob)]]))
  assert.deepEqual(parsedFrithiof.books.map((book) => book.slug), ['saga', 'anmerkninger'])
  assert.equal(parsedFrithiof.books[0].units[0].text, 'Der var engang en konge, som hed Bele.')
  assert.equal(parsedFrithiof.books[0].units[1].paragraphStyle, 'verse')
  assert.equal(parsedFrithiof.books[0].units[1].text, 'Hil dig Ellide,\nil over bølgen')
  assert.equal(parsedFrithiof.books[1].units[0].text, 'Til side 3.')
})

test('Heimskringla trio shares 1-to-1 part slug parity with Laing English and identical 834-division spine paths', () => {
  const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === 'heimskringla')
  assert.ok(work)
  assert.deepEqual(work.editions.map((edition) => [edition.id, edition.language, edition.resourceId]), [
    ['laing-gutenberg', 'eng', 'heimskringla'],
    ['storm-1900-heimskringla-nob', 'nob', 'heimskringla-nob'],
    ['schjott-1900-heimskringla-nno', 'nno', 'heimskringla-nno'],
    ['finnur-jonsson-1911-heimskringla-non', 'non', 'heimskringla-non'],
  ])

  const partSlugsOf = (edition) => [...new Set(edition.spinePaths.map((path) => path.split('/')[0]))]
  const laingParts = partSlugsOf(work.editions[0])
  assert.equal(laingParts.length, 17)
  for (const edition of work.editions.slice(1)) {
    assert.deepEqual(partSlugsOf(edition), laingParts, `${edition.id} part slugs match Laing 1-to-1`)
    assert.deepEqual(edition.spinePaths, work.editions[1].spinePaths, `${edition.id} shares exact 834-division spine`)
    assert.equal(edition.spinePaths.length, 834)
    assert.ok(edition.spinePaths.includes('harald-harfager/c18'), `${edition.id} includes Battle of Hafrsfjord at harald-harfager/c18`)
    assert.equal(edition.annotate, annotateHeimskringla, `${edition.id} wires annotateHeimskringla`)
  }

  // Adapter parses every spine path across all 4 Heimskringla editions cleanly.
  const adapter = buildChapteredProseAdapter({ corpusId: HISTORICAL_LITERATURE_CORPUS_ID, label: 'Historical literature', works: HISTORICAL_LITERATURE_WORKS })
  for (const path of work.editions[1].spinePaths) {
    assert.ok(adapter.parseAddress(`${HISTORICAL_LITERATURE_CORPUS_ID}:prose:heimskringla/${path}`), path)
  }
})

test('all 6 new heimskringla.no catalog resources pass metadata, pin, and adapter address contracts', () => {
  const expected = [
    ['heimskringla-nob', 'heimskringla', 'nob', 'Norwegian (Bokmål)', 18, 834],
    ['heimskringla-nno', 'heimskringla', 'nno', 'Norwegian (Nynorsk)', 18, 834],
    ['heimskringla-non', 'heimskringla', 'non', 'Old Norse', 17, 834],
    ['orkneyinga-saga-nno', 'orkneyinga-saga', 'nno', 'Norwegian (Nynorsk)', 1, 113],
    ['orkneyinga-saga-non', 'orkneyinga-saga', 'non', 'Old Norse', 1, 137],
    ['frithiofs-saga-nob', 'frithiofs-saga', 'nob', 'Norwegian (Bokmål)', 1, 2],
  ]

  const adapter = buildChapteredProseAdapter({ corpusId: HISTORICAL_LITERATURE_CORPUS_ID, label: 'Historical literature', works: HISTORICAL_LITERATURE_WORKS })

  for (const [resourceId, workId, language, languageName, assetCount, bookCount] of expected) {
    const resource = findResourceDefinition(resourceId)
    assert.ok(resource, `catalog exposes ${resourceId}`)
    assert.equal(resource.language, language, resourceId)
    assert.equal(resource.languageName, languageName, resourceId)
    assert.equal(resource.sourceName, 'heimskringla.no', resourceId)
    assert.match(resource.sourceUrl, /^https:\/\/heimskringla\.no\/wiki\//u, resourceId)
    assert.equal(resource.reviewedVersion, resource.publishedVersion, resourceId)
    assert.match(resource.rights, /^Public domain/u, resourceId)
    assert.doesNotMatch(resource.rights, /non-?commercial|by-nc/iu, resourceId)
    assert.equal(resource.assets.length, assetCount, resourceId)
    assert.equal(resource.estimatedDownloadBytes, resource.assets.reduce((sum, asset) => sum + asset.bytes, 0), resourceId)
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes, resourceId)

    for (const asset of resource.assets) {
      const url = new URL(asset.url)
      assert.equal(url.protocol, 'https:', `${resourceId}/${asset.id}`)
      assert.equal(url.hostname, 'heimskringla.no', `${resourceId}/${asset.id}`)
      assert.equal(url.pathname, '/api.php', `${resourceId}/${asset.id}`)
      assert.equal(url.searchParams.get('action'), 'query', `${resourceId}/${asset.id}`)
      assert.equal(url.searchParams.get('revids'), asset.immutableRevision, `${resourceId}/${asset.id}`)
      assert.match(asset.immutableRevision, /^\d+$/u, `${resourceId}/${asset.id}`)
      assert.match(asset.sha256, /^[0-9a-f]{64}$/u, `${resourceId}/${asset.id}`)
      assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0, `${resourceId}/${asset.id}`)
    }

    assert.equal(resource.validator.kind, 'chaptered-prose', resourceId)
    assert.equal(resource.validator.workId, workId, resourceId)
    assert.equal(resource.validator.books, bookCount, resourceId)
    assert.match(resource.validator.divisionsSha256, /^[0-9a-f]{64}$/u, resourceId)
    assert.equal(resource.validator.samples.length, 3, resourceId)

    const work = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === workId)
    const edition = work.editions.find((candidate) => candidate.resourceId === resourceId)
    assert.ok(edition, resourceId)
    assert.equal(edition.format, 'heimskringla-wiki', resourceId)
    assert.equal(edition.spinePaths.length, bookCount, resourceId)
    for (const path of edition.spinePaths) {
      assert.ok(adapter.parseAddress(`${HISTORICAL_LITERATURE_CORPUS_ID}:prose:${workId}/${path}`), `${resourceId}: ${path}`)
    }
  }
})
