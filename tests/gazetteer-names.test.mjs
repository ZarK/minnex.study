// The plain names gazetteer places wear on the map (src/components/atlas/world/
// gazetteer-names.ts), and the card that keeps the source's own title. Every title below is a
// real Pleiades 4.1 title from the installed gazetteer; the two records are the server's
// answers for Alope (pleiades:540623) and a temple of Apollo (pleiades:540650); pleiades:904493
// is an unnamed canal the source titles "Untitled". The authentic-gated test runs every title of
// the installed gazetteer through the same rules.

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import { readTarGzipEntries } from '../server/archive.mjs'
import { parsePleiadesGisCsvs } from '../server/atlas/pleiades.mjs'
import { ResourceStore } from '../server/resource-store.mjs'

const resolveTsExtensionsLoader = `
function hasExtension(specifier) {
  const lastSlash = specifier.lastIndexOf('/')
  return specifier.slice(lastSlash + 1).includes('.')
}
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !hasExtension(specifier)) {
    for (const extension of ['.ts', '.tsx']) {
      try { return await nextResolve(specifier + extension, context) } catch {}
    }
  }
  return nextResolve(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(resolveTsExtensionsLoader), import.meta.url)

const { gazetteerMapName, labelledGazetteerPlaces } = await import('../src/components/atlas/world/gazetteer-names.ts')
const { gazetteerPlaceLayout } = await import('../src/components/atlas/world/world-map-places.ts')
const { drawableMapLettering } = await import('../src/components/atlas/world/map-lettering.ts')
const { mapObjectKeyFacts } = await import('../src/components/atlas/world/cards/feature-card-model.ts')

const label = (title) => gazetteerMapName(title).label

test('an uncertain name loses its question mark on the map and keeps it as a flag', () => {
  assert.deepEqual(gazetteerMapName('Alope?'), { label: 'Alope', nameUncertain: true })
  assert.deepEqual(gazetteerMapName('Iton?'), { label: 'Iton', nameUncertain: true })
  assert.deepEqual(gazetteerMapName('Naryka/Tarphe?'), { label: 'Naryka', nameUncertain: true })
  assert.deepEqual(gazetteerMapName('Parthenon'), { label: 'Parthenon', nameUncertain: false })
})

test('the atlas abbreviations for temples, capes, mountains, lakes, islands and rivers read as words', () => {
  assert.equal(label('Apollo, T.'), 'Temple of Apollo')
  assert.equal(label('Apollo Thourios, T.'), 'Temple of Apollo Thourios')
  assert.equal(label('Athena Itonia?, T.'), 'Temple of Athena Itonia')
  assert.equal(label('Apa Antoniou, Mon.'), 'Monastery of Apa Antoniou')
  assert.equal(label('Apa Sabinou, Mon./Borrine Petra'), 'Monastery of Apa Sabinou')
  assert.equal(label('Aspis Pr.'), 'Cape Aspis')
  assert.equal(label('Adulas M.'), 'Mount Adulas')
  assert.equal(label('Albion/Albia M.'), 'Mount Albion')
  assert.equal(label('Alkyonia L.'), 'Lake Alkyonia')
  assert.equal(label('[Pambotis L.]'), 'Lake Pambotis')
  assert.equal(label('Herculis Ins.'), 'Herculis Island')
  assert.equal(label('Megale/Pityodes/Prinkipos Ins.'), 'Megale Island')
  assert.equal(label('Leukai Inss.'), 'Leukai Islands')
  assert.equal(label('Lesser Khabur R.'), 'Lesser Khabur River')
  assert.equal(label('Drinum Fl.'), 'Drinum River')
  assert.equal(label('[Claterna] fl.'), 'Claterna River')
  assert.equal(label('Krasos pr.'), 'Cape Krasos')
  assert.equal(label('Caepionis Monu.'), 'Caepionis Monument')
  // A list of gods sharing a temple reads as one list.
  assert.equal(label('Ares, Aphrodite, T.'), 'Temple of Ares and Aphrodite')
  assert.equal(label('Eileithyaia, Zeus Hypatos, Aphrodite?, T.'), 'Temple of Eileithyaia, Zeus Hypatos and Aphrodite')
  // The same abbreviations before or inside a name.
  assert.equal(label('Col. Lindum'), 'Colonia Lindum')
  assert.equal(label('Forum of Col. Augusta Raurica'), 'Forum of Colonia Augusta Raurica')
  assert.equal(label('Mun. Vindobona'), 'Municipium Vindobona')
  assert.equal(label('Mon. ton Salamiton'), 'Monastery ton Salamiton')
  assert.equal(label('Sep. Geta'), 'Tomb of Geta')
  assert.equal(label('Tower in R. Nestos Valley'), 'Tower in Nestos River Valley')
  // An index-style inversion reads the natural way round.
  assert.equal(label('Pan, Cave of'), 'Cave of Pan')
  assert.equal(label('Khentiamentiu, Temple of'), 'Temple of Khentiamentiu')
  // A French commune and a cross-reference are left to the card.
  assert.equal(label('Hérisson, Cm.'), 'Hérisson')
  assert.equal(label('Tutienses cf. Tutia/Tutienses'), 'Tutienses')
  // A Roman first name, and modern abbreviations the source writes the usual way, stay.
  assert.equal(label('Mausoleum of M. Coelius Vinicianus'), 'Mausoleum of M. Coelius Vinicianus')
  assert.equal(label('Ag. Demetrios'), 'Ag. Demetrios')
  assert.equal(label('S. Maria di Minerbe'), 'S. Maria di Minerbe')
})

test('every name of a place loses its own abbreviation, and the first is the one shown', () => {
  assert.equal(label('Chelidonium Pr./Hiera Akra/Tauri Pr.'), 'Cape Chelidonium')
  assert.equal(label('Garbaton M./Garbato M.'), 'Mount Garbaton')
  assert.equal(label('Madnhaye, Mon./Orientalium, Mon.'), 'Monastery of Madnhaye')
  assert.equal(label('Tabennese, Mon. S. Pachom/Tabennese, Mon.'), 'Tabennese, Monastery S. Pachom')
  assert.equal(label('Sava fl./Nasabath fl.'), 'Sava River')
  assert.equal(label('Sthenelou monu./Lyre'), 'Sthenelou Monument')
  // Two feature words on one name: the cape on Mount Kolobon.
  assert.equal(label('Kolobon M., Pr.'), 'Cape Kolobon')
  // A name that already says what it is gains nothing; a bare word gains its feature.
  assert.equal(label('Hieron Oros/Crania M.'), 'Hieron Oros')
  assert.equal(label('Kirkaion Akron/Veneris Pr.'), 'Kirkaion Akron')
  assert.equal(label('Akroterion Pr.'), 'Cape Akroterion')
})

test('optional letters, reconstructions, brackets, quotation marks and lost letters are cleaned', () => {
  assert.equal(label('(H)Ellopia'), 'Ellopia')
  assert.equal(label('Antron(es)'), 'Antron')
  assert.equal(label('Kynaitha(i)'), 'Kynaitha')
  assert.equal(label('A(u)xoume'), 'Axoume')
  assert.equal(label('*Labr(oc)inum'), 'Labrinum')
  assert.equal(label('[Girsu]/Tello(h)'), 'Girsu')
  assert.equal(label('Tal-i Malyan/[Anzan]'), 'Tal-i Malyan')
  assert.equal(label('‘Bacuntius’ (river)'), 'Bacuntius')
  assert.equal(label('(...)dana'), '...dana')
  assert.equal(label('Miz(…)'), 'Miz...')
  assert.equal(label('Unnamed bridge (E Fundus Moddol(...))'), 'Bridge (E Fundus Moddol...)')
  // "(?)" marks an uncertain identification; it leaves no empty brackets behind.
  assert.deepEqual(gazetteerMapName('Sanctuary of Phrontis(?)'), { label: 'Sanctuary of Phrontis', nameUncertain: true })
  assert.equal(label('Lefkandi Heroon(?)'), 'Lefkandi Heroon')
  assert.equal(label('Public building (?) area at Halos'), 'Public building area at Halos')
  // Optional letters may carry an article: (al-)Hira.
  assert.equal(label('[(al-)Hir(t)a]/Ertha?'), 'Hira')
  // A spelled-out abbreviation keeps its letters: C(aesarum).
  assert.equal(label('(Praedia) Zocliana C(aesarum) N(ostrorum)'), 'Zocliana Caesarum Nostrorum')
  // Straight and curly quotation marks around a name.
  assert.equal(label(`"Trajan's Bridge" at Drobeta-Turnu Severin`), "Trajan's Bridge at Drobeta-Turnu Severin")
  assert.equal(label('"Palaestra"'), 'Palaestra')
  assert.equal(label('Staranzano, Roman villa “Liberta Peticia”'), 'Staranzano, Roman villa Liberta Peticia')
  // A bracket the source never closes or opens.
  assert.equal(label('Siuddurusi Praesidium)/Siuddurusi Psidium)'), 'Siuddurusi Praesidium')
  // A lone ‘ is part of a transliterated name; it stays, as the apostrophe the map can draw.
  assert.equal(label('Jabal ‘Ārūdah'), "Jabal 'Ārūdah")
})

// The map's lettering holds U+0000-01FF and U+1E00-1EFF only. A name with any other character
// used to make MapLibre drop every label in its tile (the glyph range is not installed).
const drawableOnly = (text) => [...text].every((character) => {
  const codePoint = character.codePointAt(0)
  return codePoint <= 0x01ff || (codePoint >= 0x1e00 && codePoint <= 0x1eff)
})

test('map names are written in the letters the map can draw', () => {
  assert.equal(label('Casale dell’Infernaccio'), "Casale dell'Infernaccio")
  assert.equal(label('Marsiliana d’Albegna'), "Marsiliana d'Albegna")
  assert.equal(label('Jebel al-ʾAqraʿ'), "Jebel al-'Aqra'")
  assert.equal(label('Costești-Cetățuie'), 'Costeşti-Cetăţuie')
  assert.equal(label('Bliznet͡sy'), 'Bliznetsy')
  assert.equal(label('Road segment(s): Morlaix → Fanum Martis'), 'Road segment: Morlaix - Fanum Martis')
  assert.equal(label('Ponte romano – Ceggia'), 'Ponte romano - Ceggia')
  assert.equal(label('Böyük Kəsik'), 'Böyük Kesik')
  // A letter written with a separate mark becomes the one letter the font has.
  assert.equal(label('Synagogue at Aḥmadiah (Aḥmadiya, Ahmadiyye)'), 'Synagogue at Aḥmadiah (Aḥmadiya, Ahmadiyye)')
  for (const title of ['Casale dell’Infernaccio', 'Costești-Cetățuie', 'Bliznet͡sy', 'Jebel al-ʾAqraʿ', 'Gy(...)?']) {
    assert.ok(drawableOnly(label(title)), title)
  }
  // Letters the font has are left alone, and nothing drawable means no label.
  assert.equal(drawableMapLettering('Rājagṛha'), 'Rājagṛha')
  assert.equal(drawableMapLettering('Ἰουνωνία'), '')
})

test('a note on what a place is goes to the card; a note telling namesakes apart stays', () => {
  assert.equal(label('Salamis (settlement)'), 'Salamis')
  assert.equal(label('Iapis (river)'), 'Iapis')
  assert.equal(label('Ancient harbour (submerged) at Aegina'), 'Ancient harbour at Aegina')
  assert.equal(label('Acharnai (N)'), 'Acharnai (N)')
  assert.equal(label('Eutresis (Boeotia)'), 'Eutresis (Boeotia)')
  assert.equal(label('Nike (Monument at Marathon)'), 'Nike')
  assert.equal(label('Asia (Roman province)'), 'Asia')
  assert.equal(label('Baliares/Gymnesiae Inss. (Maior et Minor)'), 'Baliares Islands')
  assert.equal(label('Achaean League (Second)'), 'Achaean League (Second)')
  assert.deepEqual(gazetteerMapName('Ai Khanoum (Alexandria Oxiana?)'), { label: 'Ai Khanoum (Alexandria Oxiana)', nameUncertain: true })
  assert.equal(label('Stratoni (Stratonikeia/Stratonike?)'), 'Stratoni (Stratonikeia)')
  assert.equal(label('Olympos (mountain on Cyprus)'), 'Olympos')
  // A note that only says where reads on without brackets.
  assert.equal(label('Tralleis (in Lydia)'), 'Tralleis in Lydia')
})

test('a place the source names nothing gets no map label', () => {
  assert.equal(label('Untitled'), null)
  assert.equal(label('  untitled '), null)
  assert.equal(label(''), null)
  assert.equal(label(null), null)
  // "Unnamed villa" says what a site is but not where or which: no map label either.
  assert.equal(label('Unnamed villa'), null)
  assert.equal(label('Unnamed Place'), null)
  assert.equal(label('Unnamed Roman villa'), null)
  // An unnamed site the source places by name is labelled by that description.
  assert.equal(label('Untitled Villa on the island of Igilium'), 'Villa on the island of Igilium')
  assert.equal(label('Unnamed fort on Nisyrion Inss.'), 'Fort on Nisyrion Islands')
  assert.equal(label('Unnamed aqueduct at Sagalassos'), 'Aqueduct at Sagalassos')
  assert.equal(label('unnamed quarry (on Mykonos)'), 'Quarry on Mykonos')
  assert.equal(label('Unnamed bridge (south of Rusicade)'), 'Bridge south of Rusicade')
  assert.equal(label('Unnamed Roman bridge (Fidenza)'), 'Roman bridge (Fidenza)')
  assert.equal(label('Unnamed Roman villa, Commune de Cadillac'), 'Roman villa, Commune de Cadillac')
  assert.equal(label('Unnamed road sequence: Deultum to Argamum'), 'Road sequence: Deultum to Argamum')
})

test('the map draws gazetteer places by their plain name and leaves unnamed ones off', () => {
  const places = [
    { id: 'pleiades:540623', properties: { id: 'pleiades:540623', kind: 'place', name: 'Alope?' } },
    { id: 'pleiades:540650', properties: { id: 'pleiades:540650', kind: 'place', name: 'Apollo, T.' } },
    { id: 'pleiades:904493', properties: { id: 'pleiades:904493', kind: 'place', name: 'Untitled' } },
  ]
  const drawn = labelledGazetteerPlaces(places)
  assert.deepEqual(drawn.map((place) => [place.id, place.properties.name, place.properties.label]), [
    ['pleiades:540623', 'Alope?', 'Alope'],
    ['pleiades:540650', 'Apollo, T.', 'Temple of Apollo'],
  ])
  // The records themselves are not touched.
  assert.equal('label' in places[0].properties, false)
  assert.deepEqual(gazetteerPlaceLayout()['text-field'], ['get', 'label'])
})

test('the card keeps the source title and says when the source marks the name uncertain', () => {
  const record = (id, name, cell, [longitude, latitude]) => ({
    id,
    kind: 'place',
    name,
    description: `An ancient place, cited: BAtlas 55 ${cell} ${name}`,
    location: { longitude, latitude, precision: null },
    time: { startYear: -749, endYear: 640, label: '750 BCE – 640 CE' },
    links: { pleiades: `https://pleiades.stoa.org/places/${id.slice('pleiades:'.length)}` },
    about: { exactness: 'Approximate', note: 'A place from the installed Pleiades gazetteer. Dates come from the published location ranges, which can be open or debated.' },
  })
  const alope = mapObjectKeyFacts(record('pleiades:540623', 'Alope?', 'D3', [22.75, 38.75]))
  assert.deepEqual(alope[0], { label: 'Name', value: 'Uncertain in the source' })
  assert.ok(alope.some((fact) => fact.label === 'Known from'))
  const temple = mapObjectKeyFacts(record('pleiades:540650', 'Apollo, T.', 'E4', [23.252585, 38.453991]))
  assert.equal(temple.some((fact) => fact.label === 'Name'), false)
})

test('every installed gazetteer title gets a clean map name the map can draw', {
  skip: !process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT,
  timeout: 300_000,
}, async () => {
  const store = new ResourceStore(process.env.MEMEX_STUDY_AUTHENTIC_DATA_ROOT, {
    fetchImplementation: async () => { throw new Error('Map name tests must not use the network.') },
  })
  await store.initialize({ deferInstalledValidation: true })
  const asset = await store.openVerifiedInstalledAsset('historical-map', 'pleiades')
  let members
  try {
    members = await readTarGzipEntries(asset.handle, (name) => /\/data\/gis\/(places|location_points|location_linestrings|location_polygons|names)\.csv$/.test(name))
  } finally {
    await asset.handle.close()
  }
  const byName = new Map([...members].map(([name, bytes]) => [name.split('/').pop(), bytes]))
  const titles = [...parsePleiadesGisCsvs(byName).values()].map((place) => place.title).filter(Boolean)
  assert.ok(titles.length > 40_000, `${titles.length} titles`)
  const notation = /[?*[\]"“”‘]|\(\s*\)|(?:^|[\s,])(?:T|Pr|pr|M|Mon|L|Ins|Inss|R|Fl|fl|Monu|monu|Col)\.(?:$|[\s,/])|^Un(?:named|titled)\b/u
  const defects = []
  let labelled = 0
  for (const title of titles) {
    const { label: mapName } = gazetteerMapName(title)
    if (mapName === null) continue
    labelled += 1
    // A Roman first name ("M. Coelius") is the one single capital with a full stop that stays.
    const withoutFirstNames = mapName.replace(/(?:^|\s)[A-Z]\.\s(?=\p{Lu})/gu, ' ')
    if (notation.test(withoutFirstNames) || !drawableOnly(mapName) || mapName !== mapName.trim()) defects.push(`${title} => ${mapName}`)
  }
  assert.deepEqual(defects, [])
  assert.ok(labelled > 35_000, `${labelled} labelled`)
})
