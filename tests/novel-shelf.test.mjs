// The Historical novels shelf: series, filters and what each novel says of itself, over the catalog
// the app serves, and the chaptered shapes the Tier A works added.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseChapteredEdition, parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { HISTORICAL_LITERATURE_WORKS } from '../server/corpus/historical-literature-works.mjs'
import { releaseResourceCatalog } from '../server/resource-catalog.mjs'
import { firstCatalog } from './helpers/first-works.mjs'
import { ANYWHERE, ANY_TIME, buildLibraryGroups, matchesLibraryText, matchesNovelFilters, novelFilterOptions, novelShelfLine } from '../src/screens/library-shelf.ts'

const category = { id: 'historical-novels', label: 'Historical novels', description: '', order: 1 }
const novels = releaseResourceCatalog.filter((resource) => resource.category === 'historical-novels')
// Series, filters and shelf lines are read over the first thirty-four novels, which the tests below name.
const firstNovels = firstCatalog.filter((resource) => resource.category === 'historical-novels')
const entries = firstNovels.map((resource) => ({ resource: { ...resource, category, work: null, editions: [], delivery: 'download' }, state: { status: 'available' } }))

test('the shelf is whole: the first thirty-four novels and every one since, each with its shelf details and its rights', () => {
  assert.equal(firstNovels.length, 34)
  assert.ok(firstNovels.every((novel) => novels.includes(novel)))
  for (const novel of novels) {
    assert.ok(novel.shelf?.author && novel.shelf.region && novel.shelf.setting, novel.id)
    assert.ok(novel.shelf.startYear <= novel.shelf.endYear, novel.id)
    assert.match(novel.rights, /^Public domain/u, novel.id)
    assert.ok(novel.attribution.includes(novel.shelf.author) || novel.id === 'three-kingdoms' || novel.attribution.startsWith(novel.title), novel.id)
  }
})

test('no two Works in the corpus share an edition id', () => {
  const ids = HISTORICAL_LITERATURE_WORKS.flatMap((work) => work.editions.map((edition) => edition.id))
  assert.equal(new Set(ids).size, ids.length)
})

test('a series stands together in reading order, and the rest stand alone', () => {
  const [group] = buildLibraryGroups(entries)
  const trilogy = group.sections.find((section) => section.label === 'The Trilogy')
  assert.equal(trilogy.series, true)
  assert.deepEqual(trilogy.items.map((item) => item.id), ['with-fire-and-sword', 'the-deluge', 'pan-michael'])
  const dartagnan = group.sections.find((section) => section.label === 'The d’Artagnan Romances')
  assert.deepEqual(dartagnan.items.map((item) => item.id), ['three-musketeers', 'twenty-years-after', 'vicomte-de-bragelonne'])
  const alone = group.sections.find((section) => section.label === null)
  assert.ok(alone.items.some((item) => item.id === 'mhudi'))
  assert.ok(!alone.items.some((item) => item.id === 'the-deluge'))
})

test('filters read region and time from the shelf, and the options count what is there', () => {
  const { eras, regions } = novelFilterOptions(entries)
  assert.deepEqual(regions.map((option) => option.label), ['Anywhere', 'Africa', 'Asia', 'Europe', 'Oceania'])
  assert.equal(regions[0].count, 34)
  const inAsia = entries.filter((entry) => matchesNovelFilters(entry, 'Asia', ANY_TIME)).map((entry) => entry.resource.id).sort()
  assert.deepEqual(inAsia, ['el-filibusterismo', 'noli-me-tangere', 'sui-tang-yanyi', 'three-kingdoms'])
  const early = entries.filter((entry) => matchesNovelFilters(entry, ANYWHERE, 'before-1500')).map((entry) => entry.resource.id)
  assert.deepEqual(early, ['three-kingdoms', 'sui-tang-yanyi'])
  assert.ok(eras.every((era) => era.count > 0))
  const narrowed = novelFilterOptions(entries, 'Africa', ANY_TIME)
  assert.deepEqual(narrowed.eras.map((era) => era.label), ['Any time', '1800 onward'], 'a chip counts within the other filter')
  assert.deepEqual(novelFilterOptions(entries, 'Africa', 'before-1500').regions.map((region) => region.label), ['Anywhere', 'Africa', 'Asia'], 'a chosen chip stays to be cleared')
})

test('the printer\'s marks stay out and the typist\'s letters come right', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'pan-michael').editions[0]
  const parsed = parseChapteredEdition(edition, new Map([['text', Buffer.from(gutenberg('Pan Michael', 'INTRODUCTION.\n\nA word.\n\nCHAPTER I.\n\n[Illustration: A plate.]\nCopyright, 1898, by Little, Brown, and Company.\n\nThe ph[oe]nix of [.Z]ytomir.[1]\n\n* * * * *\n\nEPILOGUE.\n\nTHE END.\n\nAnd so it ended.\n\nFOOTNOTES:\n\nFootnote 1: A town.'))]]))
  assert.deepEqual(parsed.books[1].units.map((unit) => unit.text), ['The phœnix of Żytomir.'])
  assert.deepEqual(parsed.books[1].units[0].footnotes, ['A town.'])
  assert.deepEqual(parsed.books[2].units.map((unit) => unit.text), ['And so it ended.'])
})

test('the French Dumas keeps each tome, its counted chapters and its notes in every printed form', () => {
  const work = (id) => HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === id).editions[0]
  const quarante = parseGutenbergText(gutenberg('Les Quarante-Cinq', 'XXVI\n\nLA LOGE EN GRÈVE DE S.M. LE ROI HENRI III ET\nCE QUI SE PASSAIT A L\'EXTÉRIEUR\n\nIl dit: _hilariter_. [Note:\n_Joyeusement_.]\n\nIX.\n\n-- Pourquoi?\n\nFIN DE LA PREMIÈRE PARTIE\n\nTABLE DES MATIÈRES\n\nI. La porte'), { part: 'v2', sections: work('les-quarante-cinq').sections, leaveOut: work('les-quarante-cinq').leaveOut })
  assert.deepEqual(quarante.books.map((book) => book.slug), ['v2/c1'])
  assert.equal(quarante.books[0].title, 'Chapitre 32: La Loge en Grève de S.M. le Roi Henri III et ce qui se Passait a l\'Extérieur')
  assert.deepEqual(quarante.books[0].units.map((unit) => unit.text), ['Il dit: hilariter.', 'IX.', '— Pourquoi?'])
  assert.deepEqual(quarante.books[0].units[0].footnotes, ['Joyeusement.'])

  const monsoreau = parseGutenbergText(gutenberg('La dame de Monsoreau', 'TABLE DES MATIÈRES\n\nXIV.\n\nCHAPITRE XIV\n\n\nLaissons les deux amis entrer.\n\nDe son nez.[*]\n\n  [*] La petite vérole.\n      Il semblait avoir deux nez.\n\nCHAPITRE XV\n\nLES NOCES.\n\nSuite.'), { sections: work('la-dame-de-monsoreau').sections })
  assert.deepEqual(monsoreau.books.map((book) => book.title), ['Chapitre XIV', 'Chapitre XV: Les Noces'])
  assert.equal(monsoreau.books[0].units[1].text, 'De son nez.')
  assert.deepEqual(monsoreau.books[0].units[1].footnotes, ['La petite vérole. Il semblait avoir deux nez.'])

  const collier = parseGutenbergText(gutenberg('Le Collier', 'Avant-propos.\n\nAvant-propos\n\nEt d\'abord.\n\nChapitre LI\n\n_Aegri somnia_[2]\n\n   [Note 2: «Rêve douloureux».]\n\nUn geindre[1] affublé.\n\n   [Note 1: Ouvrier boulanger.]'), { part: 'v2', sections: work('le-collier-de-la-reine').sections })
  assert.deepEqual(collier.books.map((book) => book.slug), ['v2/avant-propos', 'v2/c1'])
  assert.equal(collier.books[1].title, 'Chapitre LI: Aegri somnia')
  assert.deepEqual(collier.books[1].units[0].footnotes, ['«Rêve douloureux».', 'Ouvrier boulanger.'])

  const late = parseGutenbergText(gutenberg('La reine Margot', 'I\n\nLe titre\n\n_-- Cum ignoto. _\n\nFIN DE LA PREMIÈRE PARTIE.\n        -- Qui est à ma portière? -- Avec un inconnu.\n        Je suis seule; entrez, mon cher.'), { sections: work('la-reine-margot').sections, leaveOut: work('la-reine-margot').leaveOut, characters: work('la-reine-margot').characters, lateNotes: [[/— Qui est.*inconnu\./u, /Cum ignoto/u]] })
  assert.deepEqual(late.books[0].units.map((unit) => unit.text), ['— Cum ignoto. '.trim()])
  assert.deepEqual(late.books[0].units[0].footnotes, ['— Qui est à ma portière? — Avec un inconnu.'])

  const margot = parseGutenbergText(gutenberg('La reine Margot', 'I\n\nLe latin de M. de Guise\n\nLa reine Élisabeth[1], et un brasero[2].\n\nFIN\n\n      [1] Charles IX avait épousé\nÉlisabeth d\'Autriche.\n      [2] Espèce de brasero.'), { sections: work('la-reine-margot').sections, leaveOut: work('la-reine-margot').leaveOut })
  assert.deepEqual(margot.books[0].units.map((unit) => unit.text), ['La reine Élisabeth, et un brasero.'])
  assert.deepEqual(margot.books[0].units[0].footnotes, ['Charles IX avait épousé Élisabeth d\'Autriche.', 'Espèce de brasero.'])
})

test('the Episodios nacionales read their numbered chapters, their notes and nothing behind the end', () => {
  const edition = (id) => HISTORICAL_LITERATURE_WORKS.find((work) => work.id === id).editions[0]
  const options = ({ sections, leaveOut, characters }) => ({ sections, leaveOut, characters })
  const trafalgar = parseGutenbergText(gutenberg('Trafalgar', '-I-\n\nAsombrar al[1] mundo.\n\n[Nota 1: «el» en el original (N. del E.)]\n\n-II-\n\nSu muerte[2].\n\n[Nota 2:Murió en marzo de 1806.]\n\nFIN DE TRAFALGAR'), options(edition('galdos-trafalgar')))
  assert.deepEqual(trafalgar.books.map((book) => book.title), ['Capítulo I', 'Capítulo II'])
  assert.deepEqual(trafalgar.books[1].units.map((unit) => unit.text), ['Su muerte.'])
  assert.deepEqual(trafalgar.books[1].units[0].footnotes, ['Murió en marzo de 1806.'])
  const misprint = parseGutenbergText(gutenberg('Trafalgar', '-I-\n\nPor mi mano[5], puesta.\n\n[Nota 5: «ci» en el original (N. del E.)]\nEntonces ocurrió un hecho.'), options(edition('galdos-trafalgar')))
  assert.deepEqual(misprint.books[0].units.map((unit) => unit.text), ['Por mi mano, puesta.', 'Entonces ocurrió un hecho.'])
  assert.equal(misprint.books[0].units[0].footnotes, undefined)
  const zumalacarregui = parseGutenbergText(gutenberg('Zumalacárregui', 'MADRID\n\n1924\n\nAl terminar con la Segunda serie.\n\nI\n\nUfano de los triunfos.'), options(edition('galdos-zumalacarregui')))
  assert.deepEqual(zumalacarregui.books.map((book) => book.title), ['Prólogo', 'Capítulo I'])
  const zaragoza = parseGutenbergText(gutenberg('Zaragoza', 'I\n\nLa Cuchillería[1], camino.\n\nFIN DE ZARAGOZA\n\nÍNDICE\n\nCAPÍTULO I. Pág. 5\n\n[1] Esta calle se llama hoy Mayor.'), options(edition('galdos-zaragoza')))
  assert.equal(zaragoza.books[0].units.length, 1)
  assert.deepEqual(zaragoza.books[0].units[0].footnotes, ['Esta calle se llama hoy Mayor.'])
  const bailen = parseGutenbergText(gutenberg('Bailén', 'I\n\nUn hecho _heroico_.\n\nFIN DE «BAILÉN»\n\nOctubre-noviembre de 1878.\n\nTRADUCCIONES DE DIVERSAS OBRAS\n\nEN INGLÉS:\n\nTrafalgar. Londres.'), options(edition('galdos-bailen')))
  assert.deepEqual(bailen.books[0].units.map((unit) => unit.text), ['Un hecho heroico.', 'Octubre-noviembre de 1878.'])
})

test('the French novels sit in their series, with the French shown as French', () => {
  for (const [id, seriesId, position] of [['la-reine-margot', 'dumas-valois', 1], ['les-quarante-cinq', 'dumas-valois', 3], ['chevalier-de-maison-rouge', 'dumas-marie-antoinette', 5]]) {
    const entry = entries.find((candidate) => candidate.resource.id === id)
    assert.equal(entry.resource.shelf.series.id, seriesId)
    assert.equal(entry.resource.shelf.series.position, position)
    assert.equal(entry.resource.languageName, 'French')
    assert.ok(matchesLibraryText(entry, 'french'))
  }
})

test('a novel says who wrote it and where and when it is set, and can be found by those', () => {
  const musketeers = entries.find((entry) => entry.resource.id === 'three-musketeers')
  assert.equal(novelShelfLine(musketeers.resource.shelf), 'Alexandre Dumas · France and England, 1625 to 1628')
  assert.equal(novelShelfLine(entries.find((entry) => entry.resource.id === 'chevalier-de-maison-rouge').resource.shelf), 'Alexandre Dumas · Paris, 1793')
  const kingdoms = entries.find((entry) => entry.resource.id === 'three-kingdoms')
  assert.equal(novelShelfLine(kingdoms.resource.shelf), 'Luo Guanzhong · China, 184 to 280 CE')
  assert.ok(matchesLibraryText(musketeers, 'dumas'))
  assert.ok(matchesLibraryText(kingdoms, 'asia'))
})

const gutenberg = (title, body) => `Title: ${title}\n\n*** START OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()}\nA SECOND LINE OF THE TITLE ***\n\n${body}\n\n*** END OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()}\nA SECOND LINE OF THE TITLE ***\n`

test('a marker that wraps over two lines still opens and closes the text', () => {
  const parsed = parseGutenbergText(gutenberg('Pan Michael', 'CHAPTER I.\n\nThe text.'), { sections: [{ pattern: /^CHAPTER ([IVX]+)\.$/u, path: () => 'c1' }] })
  assert.equal(parsed.books[0].units[0].text, 'The text.')
})

test('a book in two volumes reads as one Work, its chapters under each volume', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'the-deluge').editions[0]
  const [first, second] = edition.volumes
  const parsed = parseChapteredEdition(edition, new Map([
    [first.assetId, Buffer.from(gutenberg('The Deluge', 'INTRODUCTION.\n\nThe great struggle.\n\nCHAPTER I.\n\nThe first volume.'))],
    [second.assetId, Buffer.from(gutenberg('The Deluge', 'CHAPTER I.\n\nThe second volume.'))],
  ]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['v1/introduction', 'v1/c1', 'v2/c1'])
})

test('Chinese lines join with nothing, and chapters number from their own numerals', () => {
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'three-kingdoms').editions[0]
  const parsed = parseChapteredEdition(edition, new Map([['text', Buffer.from(gutenberg('Three Kingdoms', '第一回：宴桃園\n\n話說天下大勢，\n分久必合。\n\n第一二○回：薦杜預\n\n三分歸一。'))]]))
  assert.deepEqual(parsed.books.map((book) => book.slug), ['c1', 'c120'])
  assert.equal(parsed.books[0].units[0].text, '話說天下大勢，分久必合。')
})

test('a chapter La San-Felice prints with a number and no name keeps its first paragraph as text', () => {
  // Tome 6 (Project Gutenberg #18773): chapter C is named under its number, chapter CI is not,
  // and the tome's own table names it "CI.--La tempête".
  const { sections, leaveOut, characters } = HISTORICAL_LITERATURE_WORKS.find((candidate) => candidate.id === 'la-san-felice').editions[0]
  const body = '                                   C\n\n                               UN GRAIN\n\n\nOn n\'a pas oublié qu\'après avoir été retenu.\n\n\n\n\n                                  CI\n\n\nEn voyant la facilité de la _Minerve_ et comment, pareille à un bon\ncheval, elle semblait obéir à son commandant.\n\nIl descendit dans la grande chambre.\n\n\n\n\n                                  CII\n\n               OU LE ROI RECOUVRE ENFIN L\'APPÉTIT\n\nLes scènes qui s\'étaient passées sur le pont.\n\n\n\n\n                                 XCVII\n\n            LES NOUVELLES QU\'APPORTAIT LA GOELETTE _the Runner_\n\nLa goélette.'
  const tome = parseGutenbergText(gutenberg('La San-Felice, Tome 06', body), { part: 'v6', sections, leaveOut, characters })
  assert.deepEqual(tome.books.map((book) => book.title), ['Chapitre C: Un Grain', 'Chapitre CI: La Tempête', 'Chapitre CII: Ou le Roi Recouvre Enfin l\'Appétit', 'Chapitre XCVII: Les Nouvelles qu\'apportait la Goelette The Runner'])
  assert.deepEqual(tome.books[1].units.map((unit) => unit.text), ['En voyant la facilité de la Minerve et comment, pareille à un bon cheval, elle semblait obéir à son commandant.', 'Il descendit dans la grande chambre.'])
})

test('The Heart of Mid-Lothian reads its damaged apostrophes as apostrophes and its damaged accents as accents', () => {
  // Project Gutenberg #6944 prints í for ’ and ë for ‘, and for the one mark the typist set after an e for its accent, acute or grave.
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'heart-of-mid-lothian').editions[0]
  const body = 'THE HEART OF MIDLOTHIAN\n\nCHAPTER FIRST.\n\n               Whoeíerís been at Paris must needs know the Greíve,\n\nfate of his unfortunate proteígeíe, in the _Causes Ceíleíbres_; an\n_eíclaircissement,_ the _enleívement,_ a _secreítaire._\n\n“you must not remain on the paveí here;” the bailies, _Angliceí,_ aldermen.\n\ncalled _Le Meídecin Malgreí Lui,_ where “_Cela eítait autrefois ainsi, mais nous avons changeí\ntout cela._”\n\nfor conscienceí sake, ëGod bless ye, Jeanieí--thereís a plough-gateí'
  const parsed = parseChapteredEdition(edition, new Map([['text', Buffer.from(gutenberg('The Heart of Mid-Lothian', body))]]))
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), [
    'Whoe’er’s been at Paris must needs know the Grève,',
    'fate of his unfortunate protégée, in the Causes Célèbres; an éclaircissement, the enlèvement, a secrétaire.',
    '“you must not remain on the pavé here;” the bailies, Anglicè, aldermen.',
    'called Le Médecin Malgré Lui, where “Cela était autrefois ainsi, mais nous avons changé tout cela.”',
    'for conscience’ sake, ‘God bless ye, Jeanie’—there’s a plough-gate’',
  ])
})

test('Le Chevalier d’Harmental reads its numbered chapters and its postscript, and leaves out the list of Dumas’s works', () => {
  // Project Gutenberg #18028: the contents list, the first and last chapter headings, the song
  // that ends the postscript and the appended bibliography.
  const edition = HISTORICAL_LITERATURE_WORKS.find((work) => work.id === 'chevalier-d-harmental').editions[0]
  const body = 'Table des matières\n\n\nChapitre 1.\nChapitre 48.\nPost Scriptum.\nBibliographie--OEuvres complètes.\n\n\n\n\nChapitre 1\n\n\nLe 22 mars de l\'an de grâce 1718, jour de la mi-carême, un jeune\nseigneur de haute mine.\n\n\n\n\nChapitre 48\n\n\n--Et notre escorte? demanda le chevalier.\n\n\n\n\nPost-Scriptum\n\n\nrefrain de la chanson que Saint-Simon avait faite sur lui:\n\n          _Je suis débonnaire, moi,_\n          _Je suis débonnaire._\n\nla Normande était entrée aux Filles-Repenties.\n\n\n\n\nBibliographie--OEuvres complètes\n\n\nTiré de _Bibliographie des Auteurs\nModernes (1801-1934)_ par Hector Talvart et Joseph Place.\n\n1. =Élégie sur la mort du général Foy.= Paris, Sétier, 1825.'
  const parsed = parseChapteredEdition(edition, new Map([['text', Buffer.from(gutenberg('Le chevalier d\'Harmental', body), 'latin1')]]))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title]), [['c1', 'Chapitre 1'], ['c48', 'Chapitre 48'], ['post-scriptum', 'Post-Scriptum']])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), ['Le 22 mars de l\'an de grâce 1718, jour de la mi-carême, un jeune seigneur de haute mine.'])
  assert.deepEqual(parsed.books[1].units.map((unit) => unit.text), ['—Et notre escorte? demanda le chevalier.'])
  assert.deepEqual(parsed.books[2].units.map((unit) => unit.text), ['refrain de la chanson que Saint-Simon avait faite sur lui:', 'Je suis débonnaire, moi,\nJe suis débonnaire.', 'la Normande était entrée aux Filles-Repenties.'])
})
