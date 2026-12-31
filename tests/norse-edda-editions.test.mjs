// Multi-edition Poetic Edda adapter upgrade & strictly public-domain Norwegian Poetic
// Edda editions:
//   - edda-poetic-nob: G. A. Gjessing (1899, d. 1921 — Bokmål)
//   - edda-poetic-nno: Ivar Mortensson-Egnund (1928, d. 1934 — Nynorsk, excluding 1944 Atlemål)

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  POETIC_ALL_BOOKS,
  POETIC_BOOKS,
  eddaStructure,
  parsePoeticEddaWiki,
  unwrapMediaWikiContent,
} from '../server/corpus/edda.mjs'
import { EDDA_NORSE_EDITIONS, EDDA_NORSE_RESOURCES } from '../server/corpus/edda-norse-resources.mjs'
import * as poeticAdapter from '../server/corpus/poetic-edda-adapter.mjs'
import * as proseAdapter from '../server/corpus/prose-edda-adapter.mjs'
import * as nobSource from '../server/corpus/sources/edda-poetic-nob-source.mjs'
import * as nnoSource from '../server/corpus/sources/edda-poetic-nno-source.mjs'
import { CorpusService } from '../server/corpus/corpus-service.mjs'
import { GraphService } from '../server/graph/graph-service.mjs'
import { findResourceDefinition, releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { validateResource } from '../server/validators.mjs'

const poeticFixture = await readFile(new URL('./fixtures/edda/poetic-excerpt.txt', import.meta.url), 'utf8')
const proseFixture = await readFile(new URL('./fixtures/edda/prose-excerpt.txt', import.meta.url), 'utf8')

function wikiApiJson(title, revid, content) {
  return Buffer.from(JSON.stringify({
    batchcomplete: true,
    query: {
      pages: [{
        pageid: 1,
        ns: 0,
        title,
        revisions: [{
          revid,
          slots: { main: { contentmodel: 'wikitext', contentformat: 'text/x-wiki', content } },
        }],
      }],
    },
  }), 'utf8')
}

// Authentic excerpts matching the real heimskringla.no Gjessing (1899) and
// Mortensson-Egnund (1928) wikitext conventions.
const NOB_EXCERPTS = {
  voluspo: `{| class="toccolours"
| Velg språk || Norsk
|}
<center><big>'''[[Den ældre Edda]]'''</big>[[Fil:Gjessing Edda Cover.jpg|thumb|200px| <center>G. A. Gjessing: '''Den ældre Edda''' [[Heimskringla Reprint]]</center>]]
oversatt av<br>'''G. A. Gjessing'''
<big>''' Volvens spaadom '''</big><br>(V&#491;losp&#491;&#769;)</center>
<blockquote>
'''1'''
<br>Hør mig alle
<br>helgede ætter;
<br>høie og lave
<br>Heimdals sønner!
<br>Du, Valfader! vil,
<br>vel jeg forteller
<br>folke-frasagn,
<br>første, jeg mindes
<br><br>'''2.'''
<br>Mindes jeg jotner
<br>i old baarne,
<br>som mig fordum
<br>fostret havde,
<br>de verdner ni,
<br>verdensrum ni!
<br>lovsælt livstræ
<br>langt under muld.
</blockquote>
----
'''Noter'''
''Volve'' ɔ: spaakvinde.
<br>(1): alle jordens ætter kaldes Heimdals sønner.
{{DEFAULTSORT:Volvens Spaadom (Vølospå)}}
[[Kategori:Den eldre Edda]]`,

  hovamol: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Den Høies ord'''</big></center>
<blockquote>
'''1.'''
<br>Alle døre,
<br>før ind du gaar,
<br>speide du nøie skal;
<br>thi uvisst er at vide,
<br>hvor uvenner sidder
<br>inde paa benke.
</blockquote>`,

  thrymskvitha: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Thrymskvæde'''</big></center>
<blockquote>
'''1.'''
<br>Vred var Vingthor,
<br>han vaagned op,
<br>og hamren sin
<br>han savned da;
<br>reiste skjeg han,
<br>rysted haar han,
<br>«Jords» søn tog til
<br>om at famle.
<br><br>'''2.'''
<br>Og først af alt
<br>det ord han kvad:
<br>«Hør du nu, Loke!
<br>nu her mit ord,
<br>hamren er «aas» rant!»
<br><br>'''3.'''
<br>Gik ad Freyja’s
<br>fagre tun de,
<br>og først af alt
<br>det ord han kvad:
<br>«Vil du din fjærham,
<br>Freyja! mig laane?»
<br><br>'''5.'''
<br>Fløi da Loke,
<br>til ud han kom
<br>af æsers gaard,
<br>og ind han kom
<br>i Jotunheim.
</blockquote>
----
'''Noter'''
(1): ''Vingthor'' ɔ: Thor.`,

  'svipdagsmol-1': `{| class="toccolours"
| Velg språk
|}
<center><big>'''Grógaldr'''</big></center>
<blockquote>
'''1.'''
<br>«Vaagn op, Groa!
<br>vaagn op, gode moder!
<br>ved dødes døre jeg vekker dig.»
</blockquote>`,

  'svipdagsmol-2': `{| class="toccolours"
| Velg språk
|}
<center><big>'''Fjolsvinnsord'''</big></center>
<blockquote>
'''1.'''
<br>Udenfor gaarden
<br>han saa der kom
<br>Svipdag til tursers borg.
</blockquote>`,

  atlamol: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Grønlandske Atleord'''</big></center>
<blockquote>
1.
<br>Hørt har folk
<br>den svigfulde færd,
<br>da Gudrun og Gunnar
<br>mødte Atle i hallen.
</blockquote>`,

  grottasongr: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Grottesang'''</big></center>
<blockquote>
'''1.'''
<br>Nu er vi komne
<br>til kongens hus,
<br>fremsynte begge,
<br>Fenja og Menja.
</blockquote>`,

  solarljoth: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Solkvad'''</big></center>
<blockquote>
'''1.'''
<br>Gods og liv
<br>røved grumme mand
<br>fra folk, som fór paa vei.
</blockquote>`,
}

const NNO_EXCERPTS = {
  voluspo: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Voluspå'''</big></center>
<blockquote>
1.
<br>Um ljod bed eg alle
<br>helga lydar,
<br>store og småe
<br>søner åt Heimdall.
<br>Det vil du, Valfader,
<br>at vel eg fortel
<br>frå fyrndeheim
<br>det som fyrst eg minnest.
<br><br>38 (H. 31).
<br>Sal såg ho standa
<br>soli fjerne
<br>på Nåstrond;
<br>mot nord vender døri.
</blockquote>
[[Kategori:Ivar Mortensson-Egnund]]`,

  hovamol: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Håvamål'''</big></center>
<blockquote>
1.
<br>Alle dører
<br>fyrr inn du gjeng,
<br>du skode og skygne vel;
<br>for uvisst er å vita
<br>kvar uvener sit
<br>fyre på benk i hall.
</blockquote>`,

  thrymskvitha: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Trymskvida'''</big></center>
<blockquote>
1.
<br>Vreid var Vingtor
<br>då han vakna
<br>og hamaren sin
<br>han munde sakne.
<br><br>2.
<br>«Høyr du Loke,
<br>her kva eg segjer!»
<br><br>3.
<br>Gjekk han til Frøya
<br>i fagre tun.
</blockquote>
''Frøya kvad'':
<blockquote>
4.
<br>«Eg gav deg han gjerne,
<br>um av gull han vøre.»
<br><br>5.
<br>Flaug då Loke,
<br>til ut han kom
<br>av Åsagarden,
<br>og inn han kom
<br>i Jotunheimen.
</blockquote>`,

  'svipdagsmol-1': `{| class="toccolours"
| Velg språk
|}
<center><big>'''Svipdagsmaal'''</big>
'''I. Grogaldr'''</center>
[[Fil:Groas galder.jpg|thumb|right|500px|<center>W. G. Collingwood</center>]]
:''Sonen:''
:1.
:«Vakne Groa,
:vakne du gode,
:eg vekkjer ved daudheims dørar.»`,

  'svipdagsmol-2': `{| class="toccolours"
| Velg språk
|}
<center><big>'''Svipdagsmaal'''</big>
'''II. Fjolsvinnsmaal'''</center>
::1.
::Upp kom Svipdag
::ved utgarden fram.`,

  grottasongr: `{| class="toccolours"
| Velg språk
|}
<center><big>'''Grottesongen'''</big></center>
<blockquote>
1.
<br>No er me komne
<br>til kongens hus.
<br><br>[8.
<br>Me skal male
<br>for Frode gull.
</blockquote>`,
}

function makeStubWiki(title) {
  return `{| class="toccolours"
| Velg språk
|}
<center><big>'''${title}'''</big></center>
<blockquote>
1.
<br>Odin og Tor og Loke i Valhall og Midgard.
</blockquote>`
}

function buildMultiEditionStore() {
  const nobAssets = new Map(nobSource.TEXT_ASSET_IDS.map((id, i) => [
    id,
    wikiApiJson(id, 60000 + i, NOB_EXCERPTS[id] ?? makeStubWiki(id)),
  ]))
  const nnoAssets = new Map(nnoSource.TEXT_ASSET_IDS.map((id, i) => [
    id,
    wikiApiJson(id, 70000 + i, NNO_EXCERPTS[id] ?? makeStubWiki(id)),
  ]))

  const installedIds = new Set(['edda-editions', 'edda-poetic-nob', 'edda-poetic-nno'])
  return {
    async getResource(resourceId) {
      return installedIds.has(resourceId) ? { resource: { id: resourceId }, state: { activeVersion: 'fixture-multi-1' } } : null
    },
    async readActiveManifest(resourceId) {
      return installedIds.has(resourceId) ? { resourceId, sourceVersion: 'fixture-multi-1', directory: `/fixture/${resourceId}` } : null
    },
    async readInstalledAsset(resourceId, assetId) {
      if (resourceId === 'edda-editions' && assetId === 'poetic') {
        return { bytes: Buffer.from(poeticFixture, 'utf8'), assetName: 'pg73533.txt', sourceVersion: 'fixture-multi-1' }
      }
      if (resourceId === 'edda-editions' && assetId === 'prose') {
        return { bytes: Buffer.from(proseFixture, 'utf8'), assetName: 'pg18947.txt', sourceVersion: 'fixture-multi-1' }
      }
      if (resourceId === 'edda-poetic-nob' && nobAssets.has(assetId)) {
        return { bytes: nobAssets.get(assetId), assetName: `${assetId}.json`, sourceVersion: 'fixture-multi-1' }
      }
      if (resourceId === 'edda-poetic-nno' && nnoAssets.has(assetId)) {
        return { bytes: nnoAssets.get(assetId), assetName: `${assetId}.json`, sourceVersion: 'fixture-multi-1' }
      }
      const error = new Error(`${resourceId}/${assetId} is not installed.`)
      error.resourceFailure = { code: 'not-installed', message: error.message, details: {} }
      throw error
    },
  }
}

// ---------------------------------------------------------------------------
// 1. Catalog metadata, pinned revisions, and strict Atlemål exclusion
// ---------------------------------------------------------------------------

test('catalog registers both Norwegian Poetic Edda resources with exact pins and strictly excludes 1944 Atlemål from nno', () => {
  assert.equal(EDDA_NORSE_RESOURCES.length, 2)
  const nob = findResourceDefinition('edda-poetic-nob')
  const nno = findResourceDefinition('edda-poetic-nno')
  assert.ok(nob, 'edda-poetic-nob is in releaseResourceCatalog')
  assert.ok(nno, 'edda-poetic-nno is in releaseResourceCatalog')

  assert.equal(nob.language, 'nob')
  assert.equal(nob.languageName, 'Norwegian (Bokmål)')
  assert.equal(nob.category, 'myths-and-sagas')
  assert.equal(nob.assets.length, 38)
  assert.equal(nob.validator.kind, 'edda-wiki')
  assert.equal(nob.validator.books, 37)
  assert.equal(nob.validator.bookSlugs.includes('atlamol'), true)
  assert.equal(nob.validator.bookSlugs.includes('grottasongr'), true)
  assert.equal(nob.validator.bookSlugs.includes('solarljoth'), true)

  assert.equal(nno.language, 'nno')
  assert.equal(nno.languageName, 'Norwegian (Nynorsk)')
  assert.equal(nno.category, 'myths-and-sagas')
  assert.equal(nno.assets.length, 36)
  assert.equal(nno.validator.kind, 'edda-wiki')
  assert.equal(nno.validator.books, 35)
  // STRICT RIGHTS GATE: Erik Eggen's 1944 Atlemål (d. 1957) must NEVER appear in nno!
  assert.deepEqual(nno.validator.excludedBooks, ['atlamol'])
  assert.equal(nno.validator.bookSlugs.includes('atlamol'), false, 'atlamol excluded from nno bookSlugs')
  assert.equal(nnoSource.BOOK_SPECS.some((book) => book.slug === 'atlamol'), false, 'atlamol excluded from nno BOOK_SPECS')
  assert.equal(nnoSource.TEXT_ASSET_IDS.some((id) => /atlam/i.test(id)), false, 'atlamol excluded from nno asset IDs')
  assert.equal(nno.assets.some((asset) => /atlam/i.test(asset.id) || /atlam/i.test(asset.name)), false)

  for (const resource of [nob, nno]) {
    assert.equal(resource.reviewedVersion, resource.publishedVersion, `${resource.id} versions aligned`)
    assert.ok(resource.summary.length <= 160, `${resource.id} summary concise`)
    assert.match(resource.rights, /Public domain/i)
    assert.equal(Boolean(resource.nonCommercial), false)
    assert.equal(
      resource.estimatedDownloadBytes,
      resource.assets.reduce((sum, asset) => sum + asset.bytes, 0),
      `${resource.id} estimatedDownloadBytes matches asset sum`,
    )
    assert.ok(resource.requiredDiskBytes >= resource.estimatedDownloadBytes)
    for (const asset of resource.assets) {
      assert.match(
        asset.url,
        /^https:\/\/heimskringla\.no\/api\.php\?action=query&revids=\d+&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2$/,
        `${resource.id}/${asset.id} pins immutable heimskringla.no revid URL`,
      )
      assert.match(asset.sha256, /^[a-f0-9]{64}$/, `${resource.id}/${asset.id} valid sha256`)
      assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes > 0)
      assert.match(asset.immutableRevision, /^\d+$/)
    }
  }
})

test('poetic-edda exposes 3 editions while prose-edda and POETIC_BOOKS remain backward compatible', () => {
  assert.equal(POETIC_BOOKS.length, 35, 'Bellows POETIC_BOOKS remains exactly 35 poems')
  assert.equal(POETIC_ALL_BOOKS.length, 37, 'POETIC_ALL_BOOKS adds grottasongr and solarljoth')

  const poeticEditions = poeticAdapter.editionsMetadata(releaseResourceCatalog)
  assert.deepEqual(
    poeticEditions.map((e) => ({ id: e.id, language: e.language, resourceId: e.resourceId })),
    [
      { id: 'bellows-1923', language: 'eng', resourceId: 'edda-editions' },
      { id: 'gjessing-1899', language: 'nob', resourceId: 'edda-poetic-nob' },
      { id: 'mortensson-egnund-1928', language: 'nno', resourceId: 'edda-poetic-nno' },
    ],
  )
  assert.equal(poeticEditions[0].assetId, 'poetic')
  assert.equal(poeticEditions[1].assetIds.length, 38)
  assert.equal(poeticEditions[2].assetIds.length, 36)

  const proseEditions = proseAdapter.editionsMetadata(releaseResourceCatalog)
  assert.deepEqual(proseEditions.map((e) => e.id), ['anderson-1880'])
})

// ---------------------------------------------------------------------------
// 2. Multi-edition side-by-side reading, alignment, and Norwegian query resolution
// ---------------------------------------------------------------------------

test('CorpusService reads English, Norwegian Bokmål, and Norwegian Nynorsk side by side on canonical poem slugs', async () => {
  const store = buildMultiEditionStore()
  const graphService = new GraphService(store)
  const corpusService = new CorpusService(store, graphService.corpusReadingLookups())

  const corpora = await corpusService.listCorpora()
  const poetic = corpora.find((c) => c.id === 'poetic-edda')
  assert.deepEqual(
    poetic.editions.map((e) => ({ id: e.id, language: e.language, installed: e.installed })),
    [
      { id: 'bellows-1923', language: 'eng', installed: true },
      { id: 'gjessing-1899', language: 'nob', installed: true },
      { id: 'mortensson-egnund-1928', language: 'nno', installed: true },
    ],
  )

  // Side-by-side Thrymskvitha 1 across all three languages
  const thrym = await corpusService.passage(
    'poetic-edda',
    ['bellows-1923', 'gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:thrymskvitha.1',
  )
  assert.equal(thrym.editions.length, 3)
  assert.match(thrym.editions[0].units[0].text, /Wild was Vingthor/)
  assert.match(thrym.editions[1].units[0].text, /Vred var Vingthor/)
  assert.match(thrym.editions[2].units[0].text, /Vreid var Vingtor/)
  assert.equal(thrym.editions[1].units[0].footnotes[0], '(1): Vingthor ɔ: Thor.')

  // Side-by-side Voluspo 1 across all three languages
  const voluspo = await corpusService.passage(
    'poetic-edda',
    ['bellows-1923', 'gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:voluspo.1',
  )
  assert.match(voluspo.editions[0].units[0].text, /Heimdall/)
  assert.match(voluspo.editions[1].units[0].text, /Hør mig alle/)
  assert.match(voluspo.editions[2].units[0].text, /Um ljod bed eg alle/)

  // Side-by-side Hovamol 1 across all three languages
  const hovamol = await corpusService.passage(
    'poetic-edda',
    ['bellows-1923', 'gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:hovamol.1',
  )
  assert.equal(hovamol.editions.every((e) => e.units.length === 1), true)
  assert.match(hovamol.editions[1].units[0].text, /Alle døre/)
  assert.match(hovamol.editions[2].units[0].text, /Alle dører/)

  // Svipdagsmol merges Grogaldr (stanza 1) + Fjolsvinnsmol (offset +16 -> stanza 17)
  const svip = await corpusService.passage(
    'poetic-edda',
    ['gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:svipdagsmol',
  )
  assert.deepEqual(svip.editions[0].units.map((u) => u.address), [
    'poetic-edda:stanza:svipdagsmol.1',
    'poetic-edda:stanza:svipdagsmol.17',
  ])
  assert.deepEqual(svip.editions[1].units.map((u) => u.address), [
    'poetic-edda:stanza:svipdagsmol.1',
    'poetic-edda:stanza:svipdagsmol.17',
  ])
  assert.match(svip.editions[1].units[0].text, /^Sonen:\n«Vakne Groa/)

  // Extra Norwegian poems (Grottasöngr in nob+nno, Sólarljóð in nob only)
  const grotte = await corpusService.passage(
    'poetic-edda',
    ['bellows-1923', 'gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:grottasongr.1',
  )
  assert.equal(grotte.editions[0].units.length, 0, 'Bellows omits Grottasöngr')
  assert.match(grotte.editions[1].units[0].text, /Nu er vi komne/)
  assert.match(grotte.editions[2].units[0].text, /No er me komne/)

  // Multilingual entity highlighting resolves Norwegian forms onto canonical Poetic Edda graph nodes
  const thrym5 = await corpusService.passage(
    'poetic-edda',
    ['gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:thrymskvitha.5',
  )
  const nobEntities = thrym5.editions[0].units[0].entities ?? []
  const nnoEntities = thrym5.editions[1].units[0].entities ?? []
  assert.ok(nobEntities.some((e) => e.key === 'loki' && e.nodeId === 'poetic-edda:person:loki'), 'Gjessing Loke links to poetic-edda:person:loki')
  assert.ok(nobEntities.some((e) => e.key === 'jotunheim'), 'Gjessing Jotunheim highlighted')
  assert.ok(nnoEntities.some((e) => e.key === 'loki' && e.nodeId === 'poetic-edda:person:loki'), 'Mortensson-Egnund Loke links to poetic-edda:person:loki')
  assert.ok(nnoEntities.some((e) => e.key === 'asgarth'), 'Mortensson-Egnund Åsagarden maps to asgarth')
  assert.ok(nnoEntities.some((e) => e.key === 'jotunheim'), 'Mortensson-Egnund Jotunheimen maps to jotunheim')

  // Cross-edition alignment: aligned on Thrymskvitha 1, unavailable on Atlamol in nno
  const aligned = await corpusService.alignment(
    'poetic-edda',
    'bellows-1923',
    ['gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:thrymskvitha.1',
  )
  assert.deepEqual(aligned.map((link) => ({ target: link.targetEditionId, kind: link.kind, addresses: link.targetAddresses })), [
    { target: 'gjessing-1899', kind: 'one-to-one', addresses: ['poetic-edda:stanza:thrymskvitha.1'] },
    { target: 'mortensson-egnund-1928', kind: 'one-to-one', addresses: ['poetic-edda:stanza:thrymskvitha.1'] },
  ])

  const atlamolAlign = await corpusService.alignment(
    'poetic-edda',
    'bellows-1923',
    ['gjessing-1899', 'mortensson-egnund-1928'],
    'poetic-edda:stanza:atlamol.1',
  )
  assert.equal(atlamolAlign[0].kind, 'one-to-one', 'Gjessing aligns on Atlamol 1')
  assert.equal(atlamolAlign[1].kind, 'unavailable', 'Mortensson-Egnund honestly reports Atlamol unavailable')
  assert.match(atlamolAlign[1].reason, /not present in this edition/)

  // Self-alignment stays honestly unavailable (backward compatibility)
  const selfAlign = await corpusService.alignment('poetic-edda', 'bellows-1923', ['bellows-1923'], 'poetic-edda:stanza:thrymskvitha.1')
  assert.equal(selfAlign[0].kind, 'unavailable')
})

test('resolveQuery accepts Bokmål, Nynorsk, Old Norse, and English titles including extra poems', () => {
  assert.equal(poeticAdapter.resolveQuery('Volvens spaadom 1').address, 'poetic-edda:stanza:voluspo.1')
  assert.equal(poeticAdapter.resolveQuery('Voluspå 38').address, 'poetic-edda:stanza:voluspo.38')
  assert.equal(poeticAdapter.resolveQuery('Håvamål 76-77').address, 'poetic-edda:stanza:hovamol.76-hovamol.77')
  assert.equal(poeticAdapter.resolveQuery('Trymskvida 5').address, 'poetic-edda:stanza:thrymskvitha.5')
  assert.equal(poeticAdapter.resolveQuery('Thrymskvæde 1').address, 'poetic-edda:stanza:thrymskvitha.1')
  assert.equal(poeticAdapter.resolveQuery('Grottesang 1').address, 'poetic-edda:stanza:grottasongr.1')
  assert.equal(poeticAdapter.resolveQuery('Grottesongen 8').address, 'poetic-edda:stanza:grottasongr.8')
  assert.equal(poeticAdapter.resolveQuery('Solkvad 1').address, 'poetic-edda:stanza:solarljoth.1')
})

// ---------------------------------------------------------------------------
// 3. Wikitext edge-case parsing & validator contract enforcement
// ---------------------------------------------------------------------------

test('parsePoeticEddaWiki handles runes, editorial brackets, manuscript refs, colon stanzas, duplicate typo repair, and Innskot appendix', () => {
  const sampleWiki = `{| class="toccolours"
| Velg språk
|}
<center><big>'''Testkvad'''</big></center>
<blockquote>
1.
<br>Runer: [[Bilde:Runer tiwaz.png|12px]] og [[Bilde:Runer naudiz.png|12px]].
<br><br>[2.
<br>Odin og Tor reid til Åsgard.
<br><br>3 (H. 3).
<br>Sigurd Fåvnesbane og Brynhild i Valhall.
<br><br>5.
<br>Fyrste linje av strofe fire.
<br><br>5.
<br>Fyrste linje av strofe fem.
</blockquote>
'''Innskot:'''
<blockquote>
''Hårbard kvad:''
<br>18.
<br>Tilleggsstrofe etter slutt.
</blockquote>`

  const parsed = parsePoeticEddaWiki(
    new Map([['test', wikiApiJson('Test', 1, sampleWiki)]]),
    { editionId: 'test', language: 'nno', bookSpecs: [{ slug: 'test', title: 'Test', assetIds: ['test'] }] },
  )
  const units = parsed.books[0].units
  assert.deepEqual(units.map((u) => u.unit), ['1', '2', '3', '4', '5', 'p5'])
  assert.match(units[0].text, /ᛏ og ᚾ/)
  assert.ok(units[1].spans.some((s) => s.key === 'othin' && units[1].text.slice(s.start, s.end) === 'Odin'))
  assert.ok(units[1].spans.some((s) => s.key === 'thor' && units[1].text.slice(s.start, s.end) === 'Tor'))
  assert.ok(units[1].spans.some((s) => s.key === 'asgarth' && units[1].text.slice(s.start, s.end) === 'Åsgard'))
  assert.ok(units[2].spans.some((s) => s.key === 'sigurth' && units[2].text.slice(s.start, s.end) === 'Sigurd Fåvnesbane'))
  assert.ok(units[2].spans.some((s) => s.key === 'brynhild'))
  assert.ok(units[2].spans.some((s) => s.key === 'valhall'))
  assert.match(units[5].text, /^Innskot:/)
  assert.equal(eddaStructure(parsed).units, 6)
  assert.equal(unwrapMediaWikiContent(sampleWiki), sampleWiki)
})

test('validateResource rejects tampered or incomplete edda-wiki resources', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'edda-wiki-val-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const nno = findResourceDefinition('edda-poetic-nno')
  const assetPaths = new Map()
  for (const asset of nno.assets) {
    const filePath = join(dir, asset.name)
    await writeFile(filePath, wikiApiJson(asset.id, 1, makeStubWiki(asset.id)))
    assetPaths.set(asset.id, filePath)
  }

  // Wrong SHA-256 must fail with 'corrupt'
  await assert.rejects(
    validateResource(nno, assetPaths),
    (error) => error.code === 'corrupt',
  )

  // Matching SHA-256 on synthetic stubs must still fail structural unit-count / sample validation
  const syntheticResource = {
    ...nno,
    assets: await Promise.all(nno.assets.map(async (asset) => {
      const bytes = await readFile(assetPaths.get(asset.id))
      return { ...asset, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })),
  }
  await assert.rejects(
    validateResource(syntheticResource, assetPaths),
    (error) => error.code === 'incomplete',
  )
})
