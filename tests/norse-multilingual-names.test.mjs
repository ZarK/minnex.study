// Cross-language Norse/Viking proper-name pack (`reviewed-sources/norse-multilingual-names.json`),
// multilingual Heimskringla annotation (`nob`/`nno`/`non`/`isl`), and sibling-edition name pack
// projection across Norwegian, Icelandic, and Old Norse saga editions.

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChapteredProseAdapter } from '../server/corpus/chaptered-prose-adapter.mjs'
import {
  HEIMSKRINGLA_PEOPLE,
  HEIMSKRINGLA_PLACES,
  annotateHeimskringla,
  heimskringlaClaimsForLanguage,
} from '../server/corpus/heimskringla-names.mjs'
import { isNameForm } from '../server/corpus/prose-names.mjs'
import {
  NORSE_MULTILINGUAL_NAMES_FORMAT,
  annotateFromPack,
  declineNorseProperName,
  loadNorseMultilingualNamesSync,
  loadReviewedWorkNamePackSync,
  namePackClaims,
  norseOrthographicVariants,
} from '../server/corpus/work-names.mjs'

const pack = loadNorseMultilingualNamesSync()

function spanSummary(annotated, text) {
  const spans = annotated.books[0].units[0].spans ?? []
  const byKey = new Map((annotated.entities ?? []).map((e) => [e.key, e]))
  return spans.map((span) => {
    const entity = byKey.get(span.key)
    return {
      surface: text.slice(span.start, span.end),
      key: span.key,
      label: span.label,
      kind: entity?.kind ?? null,
      qid: entity?.qid ?? null,
    }
  })
}

test('norse-multilingual-names.json is valid CC0, zero-prose, and covers flagship monarchs, gods, heroes, and places across nob/nno/isl/non', () => {
  assert.ok(pack, 'reviewed-sources/norse-multilingual-names.json must load cleanly')
  assert.equal(pack.format, NORSE_MULTILINGUAL_NAMES_FORMAT)
  assert.deepEqual(pack.languages, ['nob', 'nno', 'isl', 'non', 'eng'])

  // Strict zero-prose & proper-name validation across every bucket in the pack.
  for (const [sectionName, section] of [
    ['byQid', pack.byQid],
    ['byEntity', pack.byEntity],
    ['byName', pack.byName],
  ]) {
    assert.ok(Object.keys(section).length > 0, `${sectionName} must be non-empty`)
    for (const [id, langMap] of Object.entries(section)) {
      for (const [lang, forms] of Object.entries(langMap)) {
        assert.ok(Array.isArray(forms) && forms.length > 0, `${sectionName}.${id}.${lang}`)
        for (const form of forms) {
          assert.equal(typeof form, 'string')
          assert.ok(form.length >= 3 && form.length <= 50, `unexpected length on ${sectionName}.${id}.${lang}: ${form}`)
          assert.ok(form.split(/\s+/u).length <= 5, `prose-like word count on ${sectionName}.${id}.${lang}: ${form}`)
          assert.ok(!/[()[\]{}/\\0-9.,;:!?«»"]/u.test(form), `disallowed punctuation on ${sectionName}.${id}.${lang}: ${form}`)
          assert.ok(isNameForm(form), `must be capitalized proper name: ${sectionName}.${id}.${lang}: ${form}`)
        }
      }
    }
  }

  // Flagship monarchs across nob, nno, isl, non (and zero bare ambiguous first names in byQid).
  const harald = pack.byQid.Q206123
  assert.ok(harald.nob.includes('Harald Haarfagre') && harald.nob.includes('Harald Hårfagre'))
  assert.ok(harald.nno.includes('Harald Haarfagre') && harald.nno.includes('Harald Hårfagre'))
  assert.ok(harald.isl.includes('Haraldur hárfagri') && harald.isl.includes('Haraldi hárfagra'))
  assert.ok(harald.non.includes('Haraldr hárfagri') && harald.non.includes('Haraldz ins hárfagra'))
  for (const lang of ['nob', 'nno', 'isl', 'non']) {
    assert.ok(!harald[lang].includes('Harald') && !harald[lang].includes('Haraldr') && !harald[lang].includes('Haraldur'))
  }

  const bloodaxe = pack.byQid.Q213791
  assert.ok(bloodaxe.nob.includes('Eirik Blodøks') && bloodaxe.nno.includes('Eirik Blodøks'))
  assert.ok(bloodaxe.isl.includes('Eiríkur blóðöx') && bloodaxe.non.includes('Eiríkr blóðøx'))

  const olafTrygg = pack.byQid.Q213801
  assert.ok(olafTrygg.nob.includes('Olav Trygvesøn') && olafTrygg.nob.includes('Olaf Tryggvessøn'))
  assert.ok(olafTrygg.isl.includes('Ólafur Tryggvason') && olafTrygg.non.includes('Óláfr Tryggvason'))

  // Core Eddic gods, heroes, and mythological worlds.
  for (const [name, expected] of [
    ['Odin', { nob: 'Odin', isl: 'Óðinn', non: 'Óðni' }],
    ['Thor', { nob: 'Tor', isl: 'Þórr', non: 'Þórs' }],
    ['Loki', { nob: 'Loke', isl: 'Loki', non: 'Loka' }],
    ['Freyja', { nob: 'Frøya', isl: 'Freyja', non: 'Freyju' }],
    ['Freyr', { nob: 'Frøy', isl: 'Freyr', non: 'Freys' }],
    ['Asgard', { nob: 'Åsgard', isl: 'Ásgarður', non: 'Ásgarðr' }],
    ['Midgard', { nob: 'Midgard', isl: 'Miðgarður', non: 'Miðgarðr' }],
    ['Valhalla', { nob: 'Valhall', isl: 'Valhöll', non: 'Valhallar' }],
    ['Yggdrasil', { nob: 'Yggdrasil', isl: 'Yggdrasill', non: 'Yggdrasils' }],
    ['Jotunheim', { nob: 'Jotunheimen', isl: 'Jötunheimur', non: 'Jötunheimr' }],
    ['Sigurd', { nob: 'Sigurd Fåvnesbane', non: 'Sigurðr Fáfnisbani' }],
    ['Brynhild', { nob: 'Brynhild', isl: 'Brynhildur', non: 'Brynhildr' }],
  ]) {
    const entry = pack.byName[name]
    assert.ok(entry, `byName.${name} must exist`)
    for (const [lang, form] of Object.entries(expected)) {
      assert.ok(entry[lang]?.includes(form), `byName.${name}.${lang} should contain ${form}`)
    }
  }

  // Inflected 4-case Old Norse & Icelandic declensions for saga protagonists and countries.
  for (const [name, lang, forms] of [
    ['Egil', 'non', ['Egill', 'Egil', 'Egli', 'Egils']],
    ['Njal', 'non', ['Njáll', 'Njál', 'Njáli', 'Njáls']],
    ['Gunnar', 'non', ['Gunnarr', 'Gunnar', 'Gunnari', 'Gunnars']],
    ['Skallagrim', 'non', ['Skalla-Grímr', 'Skalla-Grím', 'Skalla-Grími', 'Skalla-Gríms']],
    ['Thorolf', 'non', ['Þórólfr', 'Þórólf', 'Þórólfi', 'Þórólfs']],
    ['Kveldulf', 'non', ['Kveld-Úlfr', 'Kveld-Úlf', 'Kveld-Úlfi', 'Kveld-Úlfs']],
    ['Halfdan', 'non', ['Hálfdan', 'Hálfdanar']],
    ['Sigurd', 'non', ['Sigurðr', 'Sigurð', 'Sigurði', 'Sigurðar']],
    ['Magnus', 'non', ['Magnús', 'Magnúsi', 'Magnúss']],
    ['Svein', 'non', ['Sveinn', 'Svein', 'Sveini', 'Sveins']],
    ['Canute', 'non', ['Knútr', 'Knút', 'Knúti', 'Knúts']],
    ['Iceland', 'non', ['Ísland', 'Íslandi', 'Íslands']],
    ['Norway', 'non', ['Noregr', 'Noreg', 'Noregi', 'Noregs', 'Nóregr', 'Nóreg', 'Nóregi', 'Nóregs']],
  ]) {
    for (const form of forms) {
      assert.ok(pack.byName[name]?.[lang]?.includes(form), `byName.${name}.${lang} missing ${form}`)
    }
  }
})

test('declineNorseProperName and norseOrthographicVariants generate authentic inflections without false weak re-declensions', () => {
  const egil = declineNorseProperName('Egill', 'isl', 'person')
  for (const form of ['Egill', 'Egil', 'Egli', 'Egils']) assert.ok(egil.includes(form), form)
  assert.ok(!egil.includes('Egla'), 'dative Egli must never re-decline into Egla')

  const thor = declineNorseProperName('Þórr', 'non', 'person')
  for (const form of ['Þórr', 'Þór', 'Þóri', 'Þórs']) assert.ok(thor.includes(form), form)
  assert.ok(!thor.includes('Þóra'), 'dative Þóri must never become feminine Þóra')

  const loki = declineNorseProperName('Loki', 'isl', 'person')
  assert.ok(loki.includes('Loki') && loki.includes('Loka'))
  assert.ok(!loki.includes('Loku'))

  const hafrsfjord = declineNorseProperName('Hafrsfjörðr', 'non', 'place')
  for (const form of ['Hafrsfjörðr', 'Hafrsfjǫrðr', 'Hafrsfirði', 'Hafrsfjarðar']) {
    assert.ok(hafrsfjord.includes(form), form)
  }

  const egilFull = declineNorseProperName('Egill Skallagrímsson', 'isl', 'person')
  for (const form of ['Egill Skallagrímsson', 'Egil Skallagrímsson', 'Egli Skallagrímssyni', 'Egils Skallagrímssonar']) {
    assert.ok(egilFull.includes(form), form)
  }

  const storm = norseOrthographicVariants('Harald Hårfagre', 'nob')
  assert.ok(storm.includes('Harald Haarfagre'))
})

test('annotateHeimskringla resolves Storm (nob), Schjøtt (nno), and Finnur Jónsson (non) onto exact canonical Heimskringla entities and QIDs', () => {
  // Gustav Storm 1900 (nob)
  const stormText = 'Kong Harald og Olaf seilede bort, men Harald Haarfagre drog fra Trondhjem forbi Hordaland og Rogaland til Hafsfjord. Siden styrte Eirik Blodøks og Haakon den gode i Norge, og Olav Trygvesøn bygget Nidaros nær Viken og Agder.'
  const stormParsed = annotateHeimskringla({
    language: 'nob',
    books: [{ slug: 'harald-harfager/c18', title: '18', units: [{ unit: '1', text: stormText }] }],
  })
  const stormHits = spanSummary(stormParsed, stormText)
  assert.deepEqual(
    stormHits.map((h) => [h.surface, h.key, h.qid]),
    [
      ['Harald Haarfagre', 'harald-fairhair', 'Q206123'],
      ['Trondhjem', 'trondelag', 'Q50199070'],
      ['Hordaland', 'hordaland', 'Q50625'],
      ['Rogaland', 'rogaland', 'Q50624'],
      ['Hafsfjord', 'hafrsfjord', 'Q1303218'],
      ['Eirik Blodøks', 'eirik-bloodaxe', 'Q213791'],
      ['Haakon den gode', 'hakon-the-good', 'Q314477'],
      ['Norge', 'norway', 'Q20'],
      ['Olav Trygvesøn', 'olaf-tryggvason', 'Q213801'],
      ['Nidaros', 'trondheim', 'Q25804'],
      ['Viken', 'viken', 'Q1636415'],
      ['Agder', 'agder', 'Q2729021'],
    ],
  )
  // Bare "Harald" and "Olaf" must NEVER match in Heimskringla.
  assert.ok(!stormHits.some((h) => h.surface === 'Harald' || h.surface === 'Olaf'))

  // Steinar Schjøtt 1900 (nno)
  const schjottText = 'Harald Haarfagre samla ein her i Trondheim og fór sør-etter forbi Hordaland og Rogaland til Havrsfjorden. Sidan rådde Eirik Blodøks og Haakon den gode i Noreg, og Olav Trygveson bygde Nidaros.'
  const schjottParsed = annotateHeimskringla(
    { books: [{ slug: 'harald-harfager/c18', title: '18', units: [{ unit: '1', text: schjottText }] }] },
    'nno',
  )
  const schjottHits = spanSummary(schjottParsed, schjottText)
  assert.deepEqual(
    schjottHits.map((h) => [h.surface, h.key, h.qid]),
    [
      ['Harald Haarfagre', 'harald-fairhair', 'Q206123'],
      ['Trondheim', 'trondelag', 'Q50199070'],
      ['Hordaland', 'hordaland', 'Q50625'],
      ['Rogaland', 'rogaland', 'Q50624'],
      ['Havrsfjorden', 'hafrsfjord', 'Q1303218'],
      ['Eirik Blodøks', 'eirik-bloodaxe', 'Q213791'],
      ['Haakon den gode', 'hakon-the-good', 'Q314477'],
      ['Noreg', 'norway', 'Q20'],
      ['Olav Trygveson', 'olaf-tryggvason', 'Q213801'],
      ['Nidaros', 'trondheim', 'Q25804'],
    ],
  )

  // Finnur Jónsson 1911 (non, with `ǫ` o-ogonek and `-z` genitives)
  const fjText = 'Haraldr ok Óláfr fóru brott, en Haraldr inn hárfagri fór af Þrándheimi suðr um Hǫrðaland ok Rogaland til Hafrsfjarðar ok vann sigr í Hafrsfirði. Eiríkr blóðøx ok Hákon góði réðu Nóregi, en Óláfr Tryggvason reisti kaupstað í Niðarósi.'
  const fjParsed = annotateHeimskringla(
    { books: [{ slug: 'harald-harfager/c18', title: '18', units: [{ unit: '1', text: fjText }] }] },
    { language: 'non' },
  )
  const fjHits = spanSummary(fjParsed, fjText)
  assert.deepEqual(
    fjHits.map((h) => [h.surface, h.key, h.qid]),
    [
      ['Haraldr inn hárfagri', 'harald-fairhair', 'Q206123'],
      ['Þrándheimi', 'trondelag', 'Q50199070'],
      ['Hǫrðaland', 'hordaland', 'Q50625'],
      ['Rogaland', 'rogaland', 'Q50624'],
      ['Hafrsfjarðar', 'hafrsfjord', 'Q1303218'],
      ['Hafrsfirði', 'hafrsfjord', 'Q1303218'],
      ['Eiríkr blóðøx', 'eirik-bloodaxe', 'Q213791'],
      ['Hákon góði', 'hakon-the-good', 'Q314477'],
      ['Nóregi', 'norway', 'Q20'],
      ['Óláfr Tryggvason', 'olaf-tryggvason', 'Q213801'],
      ['Niðarósi', 'trondheim', 'Q25804'],
    ],
  )
  assert.ok(!fjHits.some((h) => h.surface === 'Haraldr' || h.surface === 'Óláfr'))

  // Ensure Heimskringla claims keep identical canonical keys and coordinates across languages.
  const nobClaims = heimskringlaClaimsForLanguage('nob')
  assert.deepEqual(nobClaims.people.map((p) => p.key), HEIMSKRINGLA_PEOPLE.map((p) => p.key))
  assert.deepEqual(nobClaims.places.map((p) => [p.key, p.qid, p.point]), HEIMSKRINGLA_PLACES.map((p) => [p.key, p.qid, p.point]))
})

test('annotateFromPack projects Egils saga onto Icelandic (isl) with identical keys, QIDs, coordinates, and safe relations scoping', () => {
  const egilsPack = loadReviewedWorkNamePackSync('egils-saga')
  assert.ok(egilsPack, 'egils-saga.names.json must load cleanly')
  assert.ok(Array.isArray(egilsPack.relations) && egilsPack.relations.length > 0)

  const islText = 'Haraldur hárfagri réð Noregi, en Eiríkur blóðöx og Gunnhildur voru óvinir Egils. Þórólfur, Skalla-Grímur og Kveld-Úlfur fóru af Hörðalandi til Íslands. Egill sigldi til Englands til Aðalsteins konungs, og síðar mætti Egli við Harald og Eirík.'
  const projected = annotateFromPack(
    {
      workId: 'egils-saga',
      language: 'isl',
      edition: {},
      books: [{ slug: 'c1', title: '1. kafli', units: [{ unit: '1', text: islText }] }],
    },
    egilsPack,
    'sagadb-egils-saga-isl',
  )

  const hits = spanSummary(projected, islText)
  const hitBySurface = new Map(hits.map((h) => [h.surface, h]))

  assert.equal(hitBySurface.get('Haraldur hárfagri')?.key, 'harold-fairhair')
  assert.equal(hitBySurface.get('Harald')?.key, 'harold')
  assert.equal(hitBySurface.get('Eiríkur blóðöx')?.key, 'eric-bloodaxe')
  assert.equal(hitBySurface.get('Eiríkur blóðöx')?.qid, 'Q213791')
  assert.equal(hitBySurface.get('Eirík')?.key, 'eric')
  assert.equal(hitBySurface.get('Egill')?.key, 'egil')
  assert.equal(hitBySurface.get('Egill')?.qid, 'Q314454')
  assert.equal(hitBySurface.get('Egils')?.key, 'egil')
  assert.equal(hitBySurface.get('Egli')?.key, 'egil')
  assert.equal(hitBySurface.get('Þórólfur')?.key, 'thorolf')
  assert.equal(hitBySurface.get('Skalla-Grímur')?.key, 'skallagrim')
  assert.equal(hitBySurface.get('Kveld-Úlfur')?.key, 'kveldulf')
  assert.equal(hitBySurface.get('Gunnhildur')?.key, 'gunnhilda')
  assert.equal(hitBySurface.get('Aðalsteins')?.key, 'athelstan')
  assert.equal(hitBySurface.get('Aðalsteins')?.qid, 'Q170017')
  assert.equal(hitBySurface.get('Noregi')?.key, 'norway')
  assert.equal(hitBySurface.get('Noregi')?.qid, 'Q20')
  assert.equal(hitBySurface.get('Íslands')?.key, 'iceland')
  assert.equal(hitBySurface.get('Íslands')?.qid, 'Q3740828')
  assert.equal(hitBySurface.get('Hörðalandi')?.key, 'hordaland')
  assert.equal(hitBySurface.get('Hörðalandi')?.qid, 'Q50625')
  assert.equal(hitBySurface.get('Englands')?.key, 'england')

  // Coordinates on projected places must be 100% identical to the canonical pack.
  const baseClaims = namePackClaims(egilsPack)
  const baseNorway = baseClaims.places.find((p) => p.key === 'norway')
  const projNorway = projected.namePack.places.find((p) => p.key === 'norway')
  assert.deepEqual(projNorway.point, baseNorway.point)
  assert.equal(projNorway.qid, baseNorway.qid)

  // Relations must NEVER be carried onto an unaligned sibling edition.
  assert.equal(projected.namePack.relations, undefined)
  assert.equal(projected.namePack.projectedFromEditionId, egilsPack.editionId)
  assert.equal(projected.namePack.editionId, 'sagadb-egils-saga-isl')

  // Non-Norse sibling editions remain strictly untouched.
  const french = { workId: 'egils-saga', language: 'fra', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: 'Egil alla en Norvège.' }] }] }
  assert.equal(annotateFromPack(french, egilsPack, 'egils-saga-fra'), french)
})

test('annotateFromPack projects Færeyinga saga (nob), Eiríks saga rauða (nob/isl), Eyrbyggja saga (isl), and Bandamanna saga (isl)', () => {
  // Færeyinga saga (nob, Bugge 1901)
  const faerPack = loadReviewedWorkNamePackSync('faereyinga-saga')
  const faerText = 'I Harald Haarfagres dage satte folk bo paa Færøerne og Østerø. Trond i Gata og Sigmund Brestessøn seilte til Norge til Haakon jarl og siden til Olav Tryggvessøn i Trondhjem.'
  const faerRes = annotateFromPack(
    { workId: 'faereyinga-saga', language: 'nob', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: faerText }] }] },
    faerPack,
    'bugge-sagadb-faereyinga-saga',
  )
  const faerMap = new Map(spanSummary(faerRes, faerText).map((h) => [h.surface, h]))
  assert.equal(faerMap.get('Harald Haarfagres')?.key, 'harold-fairhair')
  assert.equal(faerMap.get('Færøerne')?.key, 'færeys')
  assert.equal(faerMap.get('Østerø')?.key, 'eastrey')
  assert.equal(faerMap.get('Trond i Gata')?.key, 'thrond-of-gate')
  assert.equal(faerMap.get('Sigmund Brestessøn')?.key, 'sigmund')
  assert.equal(faerMap.get('Norge')?.key, 'norway')
  assert.equal(faerMap.get('Haakon jarl')?.key, 'earl-hacon')
  assert.equal(faerMap.get('Olav Tryggvessøn')?.key, 'olave-tryggwesson')
  assert.equal(faerMap.get('Trondhjem')?.key, 'throndham')
  assert.equal(faerRes.namePack.relations, undefined)

  // Eiríks saga rauða (nob, Storm 1899)
  const eirikPack = loadReviewedWorkNamePackSync('eiriks-saga-rauda')
  const eirikText = 'Eirik Raude drog fra Island til Grønland og bosatte sig paa Brattahlid. Leiv Eiriksson kom til Olav Tryggvessøn i Norge, og Torfinn Karlsevne og Gudrid seilte til Helluland, Markland og Vinland.'
  const eirikRes = annotateFromPack(
    { workId: 'eiriks-saga-rauda', language: 'nob', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: eirikText }] }] },
    eirikPack,
    'storm-sagadb-eiriks-saga-rauda',
  )
  const eirikMap = new Map(spanSummary(eirikRes, eirikText).map((h) => [h.surface, h]))
  assert.equal(eirikMap.get('Eirik Raude')?.key, 'eirik-the-red')
  assert.equal(eirikMap.get('Island')?.key, 'iceland')
  assert.equal(eirikMap.get('Grønland')?.key, 'greenland')
  assert.equal(eirikMap.get('Brattahlid')?.key, 'brattahlid')
  assert.equal(eirikMap.get('Leiv Eiriksson')?.key, 'leif')
  assert.equal(eirikMap.get('Leiv Eiriksson')?.qid, 'Q42838')
  assert.equal(eirikMap.get('Olav Tryggvessøn')?.key, 'king-olaf-tryggvason')
  assert.equal(eirikMap.get('Norge')?.key, 'norway')
  assert.equal(eirikMap.get('Torfinn Karlsevne')?.key, 'thorfinn-karlsefni')
  assert.equal(eirikMap.get('Torfinn Karlsevne')?.qid, 'Q137732')
  assert.equal(eirikMap.get('Gudrid')?.key, 'gudrid')
  assert.equal(eirikMap.get('Helluland')?.key, 'helluland')
  assert.equal(eirikMap.get('Markland')?.key, 'markland')
  assert.equal(eirikMap.get('Vinland')?.key, 'vinland')

  // Eyrbyggja saga (isl)
  const eyrPack = loadReviewedWorkNamePackSync('eyrbyggja-saga')
  const eyrText = 'Snorri goði bjó að Helgafelli við Breiðafjörð, og Eiríkur rauði sigldi frá Íslandi.'
  const eyrRes = annotateFromPack(
    { workId: 'eyrbyggja-saga', language: 'isl', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: eyrText }] }] },
    eyrPack,
    'sagadb-eyrbyggja-saga-isl',
  )
  const eyrMap = new Map(spanSummary(eyrRes, eyrText).map((h) => [h.surface, h]))
  assert.equal(eyrMap.get('Snorri goði')?.key, 'snorri-the-priest')
  assert.equal(eyrMap.get('Helgafelli')?.key, 'holyfell')
  assert.equal(eyrMap.get('Breiðafjörð')?.key, 'broadfirth')
  assert.equal(eyrMap.get('Eiríkur rauði')?.key, 'eric-the-red')
  assert.equal(eyrMap.get('Íslandi')?.key, 'iceland')

  // Bandamanna saga (isl)
  const bandPack = loadReviewedWorkNamePackSync('bandamanna-saga')
  const bandText = 'Ófeigur bjó í Miðfirði og sonur hans Oddur fór til Alþingis.'
  const bandRes = annotateFromPack(
    { workId: 'bandamanna-saga', language: 'isl', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text: bandText }] }] },
    bandPack,
    'sagadb-bandamanna-saga-isl',
  )
  const bandMap = new Map(spanSummary(bandRes, bandText).map((h) => [h.surface, h]))
  assert.equal(bandMap.get('Ófeigur')?.key, 'ufeig')
  assert.equal(bandMap.get('Miðfirði')?.key, 'midfirth')
  assert.equal(bandMap.get('Oddur')?.key, 'odd')
  assert.equal(bandMap.get('Alþingis')?.key, 'althing')
})

test('annotateFromPack preserves notNames and word-boundary ambiguity guards on sibling editions', () => {
  const miniPack = {
    format: 'minnex.work-names/3',
    workId: 'test-saga',
    editionId: 'test-saga-eng',
    builder: { id: 'minnex-work-names', version: 3 },
    model: { id: 'test', via: 'test' },
    builtAt: '2026-12-28',
    setting: { startYear: 900, endYear: 1000 },
    data: [{ id: 'wikidata', version: '2026', rights: 'CC0 1.0', attribution: 'Wikidata', url: 'https://www.wikidata.org/' }],
    quality: { method: 'three chapters', chapters: ['c1', 'c2', 'c3'], reference: { names: 10, recurring: 5 }, coverage: 1, correctness: 1, checkedEntries: 5 },
    people: [
      { key: 'eric', label: 'Eric', kind: 'person', matchNames: ['Eric'], notNames: ['Ericsson', 'Eiríksson'], count: 10, confidence: 'high', rule: 'named' },
      { key: 'egil', label: 'Egil', kind: 'person', matchNames: ['Egil'], count: 10, confidence: 'high', rule: 'named' },
    ],
    places: [
      { key: 'norway', label: 'Norway', kind: 'place', matchNames: ['Norway'], identity: { qid: 'Q20' }, count: 10, confidence: 'high', rule: 'named' },
    ],
    events: [],
    groups: [],
    counts: { people: 2, places: 1, events: 0, groups: 0 },
    removed: [],
  }
  const text = 'Eiríkur fór til Noregs með Egli, en ekki Eiríksson.'
  const parsed = annotateFromPack(
    { workId: 'test-saga', language: 'isl', edition: {}, books: [{ slug: 'c1', units: [{ unit: '1', text }] }] },
    miniPack,
    'test-saga-isl',
  )
  const hits = spanSummary(parsed, text)
  assert.deepEqual(hits.map((h) => [h.surface, h.key]), [
    ['Eiríkur', 'eric'],
    ['Noregs', 'norway'],
    ['Egli', 'egil'],
  ])
})

test('chaptered-prose-adapter parseEdition propagates language to annotateHeimskringla and projects sibling Norse saga packs automatically', () => {
  const sampleGutenberg = (body) => Buffer.from(
    `*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\n\nCHAPTER I.\n\n${body}\n\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\n`,
    'utf8',
  )
  const sections = [{ pattern: /^CHAPTER I\.$/u, path: () => 'c1', title: 'Chapter 1' }]
  const adapter = buildChapteredProseAdapter({
    corpusId: 'test-norse',
    label: 'Test Norse',
    works: [
      {
        id: 'heimskringla',
        title: 'Heimskringla',
        authors: ['Snorri Sturluson'],
        originalLanguage: 'non',
        editions: [{
          id: 'storm-nob-test',
          resourceId: 'heimskringla-nob-test',
          label: 'Storm test',
          language: 'nob',
          format: 'gutenberg-text',
          textAssetId: 'text',
          assetIds: ['text'],
          sections,
          annotate: annotateHeimskringla,
          spinePaths: ['c1'],
        }],
      },
      {
        id: 'egils-saga',
        title: 'Egils saga',
        authors: ['Anonymous'],
        originalLanguage: 'non',
        editions: [
          {
            id: 'green-sagadb-egils-saga',
            resourceId: 'egils-saga',
            label: 'Green English',
            language: 'eng',
            format: 'gutenberg-text',
            textAssetId: 'text',
            assetIds: ['text'],
            sections,
            spinePaths: ['c1'],
          },
          {
            id: 'sagadb-egils-saga-isl-test',
            resourceId: 'egils-saga-isl-test',
            label: 'Icelandic test',
            language: 'isl',
            format: 'gutenberg-text',
            textAssetId: 'text',
            assetIds: ['text'],
            sections,
            spinePaths: ['c1'],
          },
        ],
      },
    ],
  })

  // 1. Heimskringla `nob` edition auto-annotates through parseEdition without needing explicit options.
  const hkParsed = adapter.parseEdition(
    [{ assetId: 'text', bytes: sampleGutenberg('Harald Haarfagre vann ved Hafsfjord og drog til Trondhjem i Norge.') }],
    { id: 'storm-nob-test', workId: 'heimskringla', language: 'nob' },
  )
  assert.equal(hkParsed.language, 'nob')
  assert.deepEqual(
    hkParsed.entities.map((e) => [e.key, e.qid]),
    [
      ['harald-fairhair', 'Q206123'],
      ['norway', 'Q20'],
      ['trondelag', 'Q50199070'],
      ['hafrsfjord', 'Q1303218'],
    ],
  )

  // 2. Sibling Icelandic Egils saga edition projects canonical egils-saga.names.json automatically
  // even when the sibling resource carries no `names` download asset of its own.
  const egilIsl = adapter.parseEdition(
    [{ assetId: 'text', bytes: sampleGutenberg('Egill og Þórólfur fóru frá Noregi til Íslands undan Haraldi hárfagra.') }],
    { id: 'sagadb-egils-saga-isl-test', workId: 'egils-saga', language: 'isl' },
  )
  const egilKeys = new Set(egilIsl.entities.map((e) => e.key))
  for (const expectedKey of ['egil', 'thorolf', 'norway', 'iceland', 'harold-fairhair']) {
    assert.ok(egilKeys.has(expectedKey), `expected sibling Egils saga entity ${expectedKey}`)
  }
  assert.equal(egilIsl.namePack.relations, undefined)

  // 3. Primary English edition without an installed `names` asset remains plain text (never bypassed).
  const egilEngPlain = adapter.parseEdition(
    [{ assetId: 'text', bytes: sampleGutenberg('Egil and Thorolf sailed from Norway to Iceland.') }],
    { id: 'green-sagadb-egils-saga', workId: 'egils-saga', language: 'eng' },
  )
  assert.deepEqual(egilEngPlain.entities ?? [], [])
  assert.equal(egilEngPlain.namePack, undefined)
})
