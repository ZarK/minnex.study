#!/usr/bin/env node
// Builds the CC0 multilingual Norse/Viking proper-name pack
// (`reviewed-sources/norse-multilingual-names.json`, format `minnex.norse-multilingual-names/1`)
// covering Norwegian Bokmål (`nob`), Norwegian Nynorsk (`nno`), Icelandic (`isl`),
// Old Norse (`non`), and English (`eng`).
//
// Grounding & licensing (100% CC0, zero prose, zero hallucinated QIDs):
//   - Canonical identities pulled from:
//     1. `server/corpus/heimskringla-names.mjs` (reviewed Heimskringla people & places)
//     2. `reviewed-sources/work-names/*-saga.names.json` (all Norse/Viking saga packs)
//     3. `server/lineage/lineage-people.mjs` (`REVIEWED_BOOK_PERSON_ITEMS` / `CORRECTIONS`)
//     4. `reviewed-sources/lineage/wikidata-lineage-*.json.gz` (Viking-Age/medieval Nordic rulers & kin)
//     5. Core Eddic gods, heroes, realms & Viking-Age places resolved dynamically via enwiki `pageprops`
//   - Multilingual labels & aliases fetched from Wikidata (`wbgetentities`, CC0 1.0 Universal)
//     for `nb`, `nn`, `no`, `is`, `non`, `en`, combined with curated historical/orthographic
//     variants (1899/1900 Storm Riksmål, Schjøtt Landsmål, Finnur Jónsson Old Norse) and
//     systematic Old Norse / Icelandic 4-case declensions.
//
// Usage:
//   node scripts/data/build-norse-multilingual-names.mjs \
//     [--cache "/tmp/norse-multilingual-cache.jsonl"] \
//     [--out "reviewed-sources/norse-multilingual-names.json"]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import { HEIMSKRINGLA_PEOPLE, HEIMSKRINGLA_PLACES } from '../../server/corpus/heimskringla-names.mjs'
import { isNameForm } from '../../server/corpus/prose-names.mjs'
import {
  NORSE_MULTILINGUAL_NAMES_FORMAT,
  declineNorseProperName,
  norseOrthographicVariants,
} from '../../server/corpus/work-names.mjs'
import {
  REVIEWED_BOOK_PERSON_CORRECTIONS,
  REVIEWED_BOOK_PERSON_ITEMS,
} from '../../server/lineage/lineage-people.mjs'

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const DEFAULT_OUT_PATH = path.join(REPO_ROOT, 'reviewed-sources', 'norse-multilingual-names.json')
const WORK_NAMES_DIR = path.join(REPO_ROOT, 'reviewed-sources', 'work-names')
const LINEAGE_DIR = path.join(REPO_ROOT, 'reviewed-sources', 'lineage')
const USER_AGENT = 'OfflineCorpusBuilder/1.0'

const TARGET_LANGUAGES = ['nob', 'nno', 'isl', 'non', 'eng']
const WIKIDATA_LANGS = ['nb', 'nn', 'no', 'is', 'non', 'en']
const WD_TO_TARGET = Object.freeze({
  nob: ['nb', 'no'],
  nno: ['nn'],
  isl: ['is'],
  non: ['non'],
  eng: ['en'],
})

// Forbidden Wikidata instance-of classes (disambiguation pages, Wikimedia lists/templates, books, etc.)
const FORBIDDEN_P31 = new Set([
  'Q4167410', // Wikimedia disambiguation page
  'Q13406463', // Wikimedia list article
  'Q4167836', // Wikimedia category
  'Q11266439', // Wikimedia template
])

// Generic nouns / titles / bureaucratic words that must never appear as standalone proper names.
const PURE_GENERIC_BLOCKLIST = new Set([
  'king', 'queen', 'earl', 'jarl', 'duke', 'prince', 'princess', 'lord', 'lady', 'chief', 'chieftain',
  'god', 'goddess', 'deity', 'giant', 'dwarf', 'hero', 'poet', 'skald', 'viking', 'saga', 'edda',
  'konge', 'kong', 'dronning', 'fyrste', 'høvding', 'bonde', 'gud', 'gudinne', 'jotun', 'dverg',
  'konungr', 'konungur', 'dróttning', 'höfðingi', 'maðr', 'maður', 'goð',
  'land', 'rike', 'ríki', 'fjord', 'fjörður', 'fjörðr', 'øy', 'ey', 'by', 'stad', 'thing', 'ting', 'þing',
  'blodøks', 'hårfagre', 'haarfagre', 'hardråde', 'haardraade', 'gråfell', 'graafeld', 'storråde', 'storraade',
])

// Bare first names shared across multiple Scandinavian monarchs/figures that must NEVER be emitted
// inside a multi-word person's `byQid` bucket (so Heimskringla & multi-king sagas stay unambiguous).
const SHARED_BARE_GIVEN_NAMES = new Set([
  'harald', 'haraldr', 'haraldur', 'harold',
  'eirik', 'eiríkr', 'eiríkur', 'erik', 'eric',
  'olav', 'olaf', 'óláfr', 'ólafur', 'olave',
  'magnus', 'magnús',
  'haakon', 'håkon', 'hákon', 'hakon', 'hacon',
  'sigurd', 'sigurðr', 'sigurður',
  'svein', 'sveinn', 'svend', 'sweyn', 'swein',
  'knut', 'knútr', 'knútur', 'cnut', 'canute',
  'halvdan', 'halfdan', 'hálfdan',
  'inge', 'ingi',
  'eystein', 'eysteinn', 'øystein',
  'erling', 'erlingr', 'erlingur',
  'trygve', 'tryggvi', 'tryggve',
  'ragnvald', 'rögnvaldr', 'rögnvaldur', 'ragnvaldr',
  'torfinn', 'þorfinnr', 'þorfinnur', 'thorfinn',
  'gorm', 'gormr', 'gormur',
  'bjørn', 'björn', 'bjǫrn', 'bjorn',
  'torstein', 'þorsteinn', 'thorstein',
  'tore', 'þórir', 'thorer', 'thorir',
  'kalv', 'kálfr', 'kálfur', 'kalf',
  'einar', 'einarr',
  'sigmund', 'sigmundr', 'sigmundur',
  'snorre', 'snorri',
  'egil', 'egill',
  'gunnar', 'gunnarr',
  'njål', 'njáll', 'njal',
  'leiv', 'leif', 'leifr', 'leifur',
  'trond', 'þrándr', 'þrándur', 'thrond',
  'odd', 'oddr', 'oddur',
  'helge', 'helgi',
  'edvard', 'edward', 'játvarðr',
  'vilhelm', 'william', 'vilhjálmr',
  'valdemar', 'kristian', 'christian', 'frederik', 'fredrik', 'johan', 'karl', 'henrik', 'sverre',
  'sigrid', 'sigríðr', 'sigríður', 'astrid', 'ástríðr', 'ingeborg', 'ingebjørg', 'margrete', 'gunnhild', 'gunnhildr', 'gunnhildur',
  'gudrun', 'guðrún', 'gudrid', 'guðríðr', 'guðríður', 'aud', 'auðr', 'auður', 'unn', 'unnr', 'unnur',
])

// ---- Core Eddic & Viking-Age Wikipedia titles resolved dynamically to verified Wikidata QIDs ----

const CORE_EDDIC_GODS_ENWIKI = Object.freeze([
  ['Odin', 'person'], ['Thor', 'person'], ['Loki', 'person'], ['Freyja', 'person'], ['Freyr', 'person'],
  ['Frigg', 'person'], ['Baldr', 'person'], ['Heimdall', 'person'], ['Týr', 'person'], ['Njörðr', 'person'],
  ['Skaði', 'person'], ['Bragi', 'person'], ['Iðunn', 'person'], ['Höðr', 'person'], ['Víðarr', 'person'],
  ['Váli', 'person'], ['Forseti', 'person'], ['Ullr', 'person'], ['Sif', 'person'], ['Hel (being)', 'person'],
  ['Rán', 'person'], ['Ægir', 'person'], ['Mímir', 'person'], ['Kvasir', 'person'], ['Hœnir', 'person'],
  ['Lóðurr', 'person'], ['Gefjon', 'person'], ['Hermóðr', 'person'], ['Nanna (Norse deity)', 'person'],
  ['Sigyn', 'person'], ['Angrboða', 'person'], ['Fenrir', 'person'], ['Jörmungandr', 'person'],
  ['Sleipnir', 'person'], ['Surtr', 'person'], ['Ymir', 'person'], ['Þrymr', 'person'], ['Hymir', 'person'],
  ['Hrungnir', 'person'], ['Geirröðr', 'person'], ['Útgarða-Loki', 'person'], ['Vafþrúðnir', 'person'],
  ['Alvíss', 'person'], ['Wayland the Smith', 'person'], ['Rígr', 'person'], ['Ratatoskr', 'person'],
  ['Níðhöggr', 'person'], ['Mjölnir', 'other'], ['Gungnir', 'other'], ['Draupnir', 'other'],
  ['Skíðblaðnir', 'other'], ['Naglfar', 'other'], ['Gullinbursti', 'other'], ['Norns', 'group'], ['Valkyrie', 'group'],
])

const CORE_EDDIC_PLACES_ENWIKI = Object.freeze([
  ['Asgard', 'place'], ['Midgard', 'place'], ['Valhalla', 'place'], ['Yggdrasil', 'place'],
  ['Jötunheimr', 'place'], ['Útgarðar', 'place'], ['Vanaheimr', 'place'], ['Álfheimr', 'place'],
  ['Svartálfaheimr', 'place'], ['Niðavellir', 'place'], ['Muspelheim', 'place'], ['Niflheim', 'place'],
  ['Hel (location)', 'place'], ['Bifröst', 'place'], ['Gimlé', 'place'], ['Glaðsheimr', 'place'],
  ['Fólkvangr', 'place'], ['Hliðskjálf', 'place'], ['Vígríðr', 'place'], ['Iðavöllr', 'place'],
  ['Urðarbrunnr', 'place'], ['Ginnungagap', 'place'],
])

const CORE_SAGA_HEROES_ENWIKI = Object.freeze([
  ['Sigurd', 'person'], ['Brynhildr', 'person'], ['Gundahar', 'person'], ['Gudrun', 'person'],
  ['Högni', 'person'], ['Attila', 'person'], ['Fafnir', 'person'], ['Regin', 'person'], ['Sigmund', 'person'],
  ['Sinfjötli', 'person'], ['Völsung', 'person'], ['Helgi Hundingsbane', 'person'], ['Svanhildr', 'person'],
  ['Ermanaric', 'person'], ['Starkad', 'person'], ['Hrólfr Kraki', 'person'], ['Ragnar Lodbrok', 'person'],
  ['Ivar the Boneless', 'person'], ['Björn Ironside', 'person'], ['Sigurd Snake-in-the-Eye', 'person'],
  ['Halfdan Ragnarsson', 'person'], ['Aslaug', 'person'], ['Egill Skallagrímsson', 'person'],
  ['Skalla-Grímr', 'person'], ['Njáll Þorgeirsson', 'person'],
  ['Gunnarr Hámundarson', 'person'], ['Snorri Goði', 'person'],
  ['Grettir Ásmundarson', 'person'], ['Gísli Súrsson', 'person'], ['Gunnlaugr Ormstunga', 'person'],
  ['Guðrún Ósvífrsdóttir', 'person'], ['Aud the Deep-Minded', 'person'],
  ['Erik the Red', 'person'], ['Leif Erikson', 'person'], ['Thorfinn Karlsefni', 'person'],
  ['Gudrid Thorbjarnardóttir', 'person'], ['Freydís Eiríksdóttir', 'person'], ['Sigmundur Brestisson', 'person'],
  ['Tróndur í Gøtu', 'person'], ['Snorri Sturluson', 'person'], ['Ari Þorgilsson', 'person'],
  ['Sæmundr fróði', 'person'], ['Sighvatr Þórðarson', 'person'], ['Eyvindr skáldaspillir', 'person'],
  ['Rollo', 'person'], ['Rognvald Eysteinsson', 'person'], ['Torf-Einarr', 'person'],
  ['Sigurd the Stout', 'person'], ['Thorfinn the Mighty', 'person'],
  ['Magnus Erlendsson, Earl of Orkney', 'person'], ['Rögnvald Kali Kolsson', 'person'],
  ['Halfdan the Black', 'person'], ['Haakon Sigurdsson', 'person'],
])

const CORE_VIKING_PLACES_ENWIKI = Object.freeze([
  ['Garðaríki', 'place'], ['Vinland', 'place'], ['Markland', 'place'], ['Helluland', 'place'],
  ['Brattahlíð', 'place'], ['Veliky Novgorod', 'place'], ['Staraya Ladoga', 'place'], ['Kyiv', 'place'],
  ['Jomsborg', 'place'], ['Hedeby', 'place'], ['Birka', 'place'], ['Sigtuna', 'place'],
  ['Roskilde', 'place'], ['Lund', 'place'], ['Skåne', 'place'], ['Zealand', 'place'], ['Funen', 'place'],
  ['Limfjord', 'place'], ['Gotland', 'place'], ['Öland', 'place'], ['Västergötland', 'place'],
  ['Östergötland', 'place'], ['Svealand', 'place'], ['Mälaren', 'place'], ['Isle of Man', 'place'],
  ['Normandy', 'place'], ['Lindisfarne', 'place'], ['Stamford Bridge, East Riding of Yorkshire', 'place'],
  ['Hastings', 'place'], ['Battle of Svolder', 'event'], ['Battle of Nesjar', 'event'],
  ['Ringerike', 'place'], ['Gudbrandsdalen', 'place'], ['Hadeland', 'place'],
  ['Valdres', 'place'], ['Hallingdal', 'place'], ['Sunnmøre', 'place'], ['Nordmøre', 'place'],
  ['Romsdal', 'place'], ['Mære', 'place'], ['Avaldsnes', 'place'], ['Karmøy', 'place'], ['Selja', 'place'],
  ['Moster', 'place'], ['Kungälv', 'place'], ['Finnmark', 'place'], ['Bjarmaland', 'place'],
  ['Þingvellir', 'place'], ['Breiðafjörður', 'place'], ['Borgarfjörður', 'place'], ['Eyjafjörður', 'place'],
  ['Skagafjörður', 'place'], ['Miðfjörður', 'place'], ['Snæfellsnes', 'place'], ['Helgafell', 'place'],
  ['Reykholt', 'place'], ['Skálholt', 'place'], ['Hólar', 'place'], ['Drangey', 'place'],
])

// ---- Curated historical/orthographic forms by Wikidata QID ----
// Captures 1899/1900 Gustav Storm (Riksmål), Steinar Schjøtt (Landsmål), Alexander Bugge,
// Finnur Jónsson (Old Norse with `ǫ` and `-z` genitives), and modern Icelandic (`-ur`).

const CURATED_BY_QID = Object.freeze({
  // ---- Heimskringla & Viking-Age Monarchs / Earls / Chiefs ----
  Q206123: { // Harald Fairhair
    nob: ['Harald Hårfagre', 'Harald Haarfagre', 'Harald Luva', 'Harald Lufa'],
    nno: ['Harald Hårfagre', 'Harald Haarfagre', 'Harald Luva', 'Harald Lufa'],
    isl: ['Haraldur hárfagri', 'Haraldur hinn hárfagri', 'Haraldur konungur hinn hárfagri', 'Haraldur lúfa', 'Harald hárfagra', 'Haraldi hárfagra', 'Haralds hárfagra', 'Haraldur Hálfdanarson'],
    non: ['Haraldr hárfagri', 'Haraldr inn hárfagri', 'Haraldr konungr inn hárfagri', 'Haraldz ins hárfagra', 'Haralds ins hárfagra', 'Haraldi inum hárfagra', 'Harald inn hárfagra', 'Harald hárfagra', 'Haraldi hárfagra', 'Haralds hárfagra', 'Haraldr lúfa'],
  },
  Q504932: { // Halfdan the Black
    nob: ['Halvdan Svarte', 'Halfdan Svarte'],
    nno: ['Halvdan Svarte', 'Halfdan Svarte'],
    isl: ['Hálfdan svarti', 'Hálfdanar svarta', 'Hálfdani svarta'],
    non: ['Hálfdan svarti', 'Hálfdanar svarta', 'Hálfdani svarta'],
  },
  Q213791: { // Eirik Bloodaxe
    nob: ['Eirik Blodøks', 'Eirik Blodøx', 'Erik Blodøks', 'Eirik Haraldssøn', 'Eirik Haraldsson'],
    nno: ['Eirik Blodøks', 'Eirik Blodøx', 'Eirik Haraldsson'],
    isl: ['Eiríkur blóðöx', 'Eirík blóðöx', 'Eiríki blóðöx', 'Eiríks blóðöx', 'Eiríkur Haraldsson'],
    non: ['Eiríkr blóðøx', 'Eiríkr blóðöx', 'Eirík blóðøx', 'Eiríki blóðøx', 'Eiríks blóðøx', 'Eiríks blóðöxar', 'Eiríkr Haraldsson'],
  },
  Q314477: { // Hakon the Good
    nob: ['Håkon den gode', 'Haakon den gode', 'Håkon Adalsteinsfostre', 'Haakon Adalsteinsfostre'],
    nno: ['Håkon den gode', 'Haakon den gode', 'Håkon Adalsteinsfostre', 'Haakon Adalsteinsfostre'],
    isl: ['Hákon góði', 'Hákon hinn góði', 'Hákon Aðalsteinsfóstri', 'Hákonar góða', 'Hákoni góða'],
    non: ['Hákon góði', 'Hákon inn góði', 'Hákon Aðalsteinsfóstri', 'Hákonar góða', 'Hákoni góða', 'Hákonar ins góða'],
  },
  Q31704: { // Hakon Sigurdsson, Jarl of Lade
    nob: ['Håkon jarl', 'Haakon jarl', 'Håkon Sigurdssøn', 'Haakon Sigurdsøn', 'Håkon Ladejarl'],
    nno: ['Håkon jarl', 'Haakon jarl', 'Håkon Sigurdsson', 'Haakon Sigurdsson', 'Håkon Ladejarl'],
    isl: ['Hákon jarl', 'Hákon Sigurðarson', 'Hákon Hlaðajarl', 'Hákonar jarls', 'Hákoni jarli'],
    non: ['Hákon jarl', 'Hákon Sigurðarson', 'Hákon Hlaðajarl', 'Hákonar jarls', 'Hákoni jarli'],
  },
  Q182680: { // Harald Greycloak
    nob: ['Harald Gråfell', 'Harald Graafeld', 'Harald Graafell', 'Harald Eirikssøn'],
    nno: ['Harald Gråfell', 'Harald Graafell', 'Harald Graafeld', 'Harald Eiriksson'],
    isl: ['Haraldur gráfeldur', 'Haraldur Eiríksson', 'Harald gráfeld', 'Haraldi gráfeld', 'Haralds gráfelds'],
    non: ['Haraldr gráfeldr', 'Haraldi konungi gráfeld', 'Haralds konungs gráfelds', 'Haraldz gráfelds', 'Harald gráfeld', 'Haraldi gráfeld', 'Haraldr Eiríksson'],
  },
  Q213801: { // Olaf Tryggvason
    nob: ['Olav Tryggvason', 'Olav Trygvesøn', 'Olav Tryggvessøn', 'Olaf Tryggvessøn', 'Olaf Tryggvason', 'Olav Trygveson'],
    nno: ['Olav Tryggvason', 'Olav Trygveson', 'Olav Tryggveson', 'Olaf Tryggvason'],
    isl: ['Ólafur Tryggvason', 'Ólaf Tryggvason', 'Ólafi Tryggvasyni', 'Ólafs Tryggvasonar', 'Ólafur konungur Tryggvason'],
    non: ['Óláfr Tryggvason', 'Óláf Tryggvason', 'Óláfi Tryggvasyni', 'Óláfs Tryggvasonar', 'Óláfs konungs Tryggvasonar', 'Óláfr konungr Tryggvason'],
  },
  Q208331: { // Olaf the Saint
    nob: ['Olav den hellige', 'Olaf den hellige', 'Hellig Olav', 'Sankt Olav', 'Olav Digre', 'Olaf Digre', 'Olav Haraldssøn'],
    nno: ['Olav den heilage', 'Olav den hellige', 'Heilag-Olav', 'Heilage Olav', 'Olav Digre', 'Olav Haraldsson'],
    isl: ['Ólafur helgi', 'Ólafur hinn helgi', 'Ólafur digri', 'Ólafur Haraldsson', 'Ólafs helga', 'Ólafi helga'],
    non: ['Óláfr helgi', 'Óláfr inn helgi', 'ins helga Óláfs', 'Óláfs ins helga', 'Óláfr digri', 'Óláfs digra', 'Óláfr Haraldsson'],
  },
  Q310999: { // Magnus the Good
    nob: ['Magnus den gode', 'Magnus Olavssøn', 'Magnus Olavsøn', 'Magnus Olafssøn'],
    nno: ['Magnus den gode', 'Magnus Olavsson'],
    isl: ['Magnús góði', 'Magnús hinn góði', 'Magnús Ólafsson', 'Magnús góða', 'Magnúsi góða'],
    non: ['Magnús góði', 'Magnús inn góði', 'Magnús konungs góða', 'Magnús Óláfsson', 'Magnúss góða', 'Magnúsi góða'],
  },
  Q203647: { // Harald Hardrade
    nob: ['Harald Hardråde', 'Harald Haardraade', 'Harald Hardraade', 'Harald Sigurdssøn', 'Harald Sigurdsøn'],
    nno: ['Harald Hardråde', 'Harald Hardraade', 'Harald Haardraade', 'Harald Sigurdsson'],
    isl: ['Haraldur harðráði', 'Haraldur Sigurðarson', 'Harald harðráða', 'Haraldi harðráða', 'Haralds harðráða'],
    non: ['Haraldr harðráði', 'Haraldz konungs harðráða', 'Haralds harðráða', 'Haraldi harðráða', 'Harald harðráða', 'Haraldr Sigurðarson'],
  },
  Q316042: { // Olaf Kyrre
    nob: ['Olav Kyrre', 'Olaf Kyrre', 'Olav Haraldssøn Kyrre'],
    nno: ['Olav Kyrre', 'Olaf Kyrre'],
    isl: ['Ólafur kyrri', 'Ólafs kyrra', 'Ólafi kyrra'],
    non: ['Óláfr kyrri', 'Óláfs konungs kyrra', 'Óláfs kyrra', 'Óláfi kyrra'],
  },
  Q311996: { // Magnus Barefoot
    nob: ['Magnus Berrføtt', 'Magnus Barfot', 'Magnus Olavssøn'],
    nno: ['Magnus Berrføtt', 'Magnus Barfot', 'Magnus Olavsson'],
    isl: ['Magnús berfættur', 'Magnús berfœttr', 'Magnús Ólafsson'],
    non: ['Magnús berfœttr', 'Magnús berfættr', 'Magnús konungs berfœtts', 'Magnús berfœtta'],
  },
  Q313005: { // Sigurd the Crusader
    nob: ['Sigurd Jorsalfare', 'Sigurd Jorsalfar', 'Sigurd Magnussøn'],
    nno: ['Sigurd Jorsalfare', 'Sigurd Jorsalfar', 'Sigurd Magnusson'],
    isl: ['Sigurður Jórsalafari', 'Sigurð Jórsalafara', 'Sigurði Jórsalafara', 'Sigurðar Jórsalafara'],
    non: ['Sigurðr Jórsalafari', 'Sigurð Jórsalafara', 'Sigurði Jórsalafara', 'Sigurðar Jórsalafara'],
  },
  Q343101: { // Magnus the Blind
    nob: ['Magnus Blinde', 'Magnus den blinde', 'Magnus Sigurdssøn'],
    nno: ['Magnus Blinde', 'Magnus den blinde', 'Magnus Sigurdsson'],
    isl: ['Magnús blindi', 'Magnús blinda', 'Magnúsi blinda'],
    non: ['Magnús blindi', 'Magnús blinda', 'Magnúsi blinda', 'Magnús Sigurðarson'],
  },
  Q260543: { // Harald Gille
    nob: ['Harald Gille', 'Harald Gilkrist'],
    nno: ['Harald Gille', 'Harald Gilkrist'],
    isl: ['Haraldur gilli', 'Harald gilla', 'Haraldi gilla', 'Haralds gilla'],
    non: ['Haraldr gilli', 'Harald gilla', 'Haraldi gilla', 'Haralds gilla', 'Haraldz gilla'],
  },
  Q316398: { // Hakon Herdebreid
    nob: ['Håkon Herdebrei', 'Haakon Herdebred', 'Håkon Herdebred', 'Haakon Herdebreid'],
    nno: ['Håkon Herdebrei', 'Haakon Herdebreid', 'Håkon Herdebreid'],
    isl: ['Hákon herðibreiður', 'Hákonar herðibreiðs', 'Hákoni herðibreið'],
    non: ['Hákon herðibreiðr', 'Hákonar herðibreiðs', 'Hákoni herðibreið'],
  },
  Q725219: { // Erling Skakke
    nob: ['Erling Skakke', 'Erling Ormssøn'],
    nno: ['Erling Skakke', 'Erling Ormsson'],
    isl: ['Erlingur skakki', 'Erling skakka', 'Erlingi skakka', 'Erlings skakka'],
    non: ['Erlingr skakki', 'Erling skakka', 'Erlingi skakka', 'Erlings skakka'],
  },
  Q350213: { // Magnus Erlingson
    nob: ['Magnus Erlingsson', 'Magnus Erlingsøn', 'Magnus Erlingssøn'],
    nno: ['Magnus Erlingsson', 'Magnus Erlingson'],
    isl: ['Magnús Erlingsson', 'Magnúsi Erlingssyni', 'Magnús Erlingssonar'],
    non: ['Magnús Erlingsson', 'Magnús konungs Erlingssonar', 'Magnúsi Erlingssyni', 'Magnús Erlingssonar'],
  },
  Q463505: { // Sigurd Slembe
    nob: ['Sigurd Slembe', 'Sigurd Slembedjakn', 'Sigurd Slembedegn'],
    nno: ['Sigurd Slembe', 'Sigurd Slembedjakn'],
    isl: ['Sigurður slembidjákn', 'Sigurður slembir', 'Sigurðar slembidjákns'],
    non: ['Sigurðr slembidjákn', 'Sigurðr slembir', 'Sigurð slembi', 'Sigurðar slembidjákns'],
  },
  Q3108524: { // Sigurd Syr
    nob: ['Sigurd Syr'],
    nno: ['Sigurd Syr'],
    isl: ['Sigurður sýr', 'Sigurð sýr', 'Sigurði sýr', 'Sigurðar sýrs'],
    non: ['Sigurðr sýr', 'Sigurð sýr', 'Sigurði sýr', 'Sigurðar sýrs'],
  },
  Q2520347: { // Trygve Olafson
    nob: ['Trygve Olavssøn', 'Trygve Olavsøn', 'Tryggve Olavsson'],
    nno: ['Trygve Olavsson', 'Tryggve Olavsson'],
    isl: ['Tryggvi Ólafsson', 'Tryggva Ólafsson', 'Tryggva Ólafssonar'],
    non: ['Tryggvi Óláfsson', 'Tryggva Óláfsson', 'Tryggva Óláfssonar'],
  },
  Q2259303: { // Harald Grenske
    nob: ['Harald Grenske', 'Harald Gudrødssøn'],
    nno: ['Harald Grenske', 'Harald Gudrødsson'],
    isl: ['Haraldur grenski', 'Harald grenska', 'Haraldi grenska', 'Haralds grenska'],
    non: ['Haraldr grenski', 'Harald grenska', 'Haraldi grenska', 'Haralds grenska'],
  },
  Q134128: { // Canute the Great
    nob: ['Knut den mektige', 'Knut den mægtige', 'Knut den store', 'Knud den Store', 'Knut Sveinssøn'],
    nno: ['Knut den mektige', 'Knut den store', 'Knut Sveinsson'],
    isl: ['Knútur ríki', 'Knútur hinn ríki', 'Knútur mikli', 'Knúts ríka', 'Knúti ríka'],
    non: ['Knútr inn ríki', 'Knútr ríki', 'Knúts ins ríka', 'Knúti ríka', 'Knút ríka'],
  },
  Q201041: { // Harald Bluetooth / Gormson
    nob: ['Harald Blåtann', 'Harald Blaatand', 'Harald Gormssøn', 'Harald Gormsøn', 'Harald Gormsson'],
    nno: ['Harald Blåtann', 'Harald Blaatann', 'Harald Gormsson'],
    isl: ['Haraldur blátönn', 'Haraldur Gormsson', 'Haralds Gormssonar', 'Haraldi Gormssyni'],
    non: ['Haraldr blátǫnn', 'Haraldr blátönn', 'Haraldr Gormsson', 'Haralds Gormssonar', 'Haraldi Gormssyni'],
  },
  Q246812: { // Svein Ulfson / Estridsen
    nob: ['Svein Estridsson', 'Svein Estridssøn', 'Svend Estridsen', 'Svein Ulvssøn', 'Svend Ulvsøn'],
    nno: ['Svein Estridsson', 'Svein Ulvsson'],
    isl: ['Sveinn Úlfsson', 'Sveinn Ástríðarson', 'Sveins Úlfssonar', 'Sveini Úlfssyni'],
    non: ['Sveinn Úlfsson', 'Sveinn Ástríðarson', 'Sveins Úlfssonar', 'Sveini Úlfssyni'],
  },
  Q181896: { // Swein Forkbeard
    nob: ['Svein Tjugeskjegg', 'Svend Tveskjæg', 'Svein Haraldssøn'],
    nno: ['Svein Tjugeskjegg', 'Svein Haraldsson'],
    isl: ['Sveinn tjúguskegg', 'Sveins tjúguskeggs'],
    non: ['Sveinn tjúguskegg', 'Sveins tjúguskeggs'],
  },
  Q313436: { // Olaf Skötkonung / the Swede
    nob: ['Olav Skotkonung', 'Olav Svenske', 'Olaf Svenske', 'Olav den svenske'],
    nno: ['Olav Skotkonung', 'Olav Svenske', 'Olav den svenske'],
    isl: ['Ólafur skautkonungur', 'Ólafur sænski', 'Ólafur svenski', 'Ólafs sænska'],
    non: ['Óláfr sœnski', 'Óláfr svenski', 'Óláfr skautkonungr', 'Óláfs sœnska', 'Óláfi sœnska'],
  },
  Q318912: { // Eric the Victorious
    nob: ['Eirik Seiersæl', 'Erik Seiersæl', 'Eirik Sigersæl'],
    nno: ['Eirik Sigersæl', 'Eirik Seiersæl'],
    isl: ['Eiríkur sigursæli', 'Eiríkur inn sigrsæli', 'Eiríks sigursæla'],
    non: ['Eiríkr inn sigrsæli', 'Eiríkr sigrsæli', 'Eiríks sigrsæla', 'Eiríki sigrsæla'],
  },
  Q242746: { // Sigrid the Haughty
    nob: ['Sigrid Storråde', 'Sigrid Storraade'],
    nno: ['Sigrid Storråde', 'Sigrid Storraade'],
    isl: ['Sigríður stórráða', 'Sigríður hin stórráða', 'Sigríðar stórráðu'],
    non: ['Sigríðr in stórráða', 'Sigríðr stórráða', 'Sigríðar stórráðu'],
  },
  Q37594: { // William the Conqueror / Bastard
    nob: ['Vilhelm Erobreren', 'Vilhelm Bastard', 'Vilhjalm Bastard'],
    nno: ['Vilhelm Erobraren', 'Vilhelm Bastard', 'Vilhjalm Bastard'],
    isl: ['Vilhjálmur bastarður', 'Vilhjálmur sigursæli'],
    non: ['Vilhjálmr bastarðr', 'Vilhiálmr bastarðr', 'Vilhjálms bastarðs'],
  },
  Q159597: { // Harold Godwinson
    nob: ['Harald Godwinson', 'Harald Godvinsøn', 'Harald Godvinssøn', 'Harald Gudinessøn'],
    nno: ['Harald Godwinson', 'Harald Godvinsson', 'Harald Gudinesson'],
    isl: ['Haraldur Guðinason', 'Haralds Guðinasonar', 'Haraldi Guðinasyni'],
    non: ['Haraldr Guðinason', 'Haralds Guðinasonar', 'Haraldi Guðinasyni'],
  },
  Q130005: { // Edward the Confessor / the Good
    nob: ['Edvard Bekjenneren', 'Edvard den gode', 'Jatvard den gode'],
    nno: ['Edvard Vedkjennaren', 'Edvard den gode', 'Jatvard den gode'],
    isl: ['Játvarður góði', 'Játvarður helgi', 'Játvarðar góða'],
    non: ['Játvarðr inn góði', 'Játvarðr góði', 'Játvarðar góða'],
  },
  Q2530678: { // Thorer Hund
    nob: ['Tore Hund', 'Thore Hund'],
    nno: ['Tore Hund'],
    isl: ['Þórir hundur', 'Þóri hund', 'Þóris hunds'],
    non: ['Þórir hundr', 'Þóri hund', 'Þóris hunds'],
  },
  Q75460: { // Kalf Arnason
    nob: ['Kalv Arnesson', 'Kalv Arnesøn', 'Kalv Arnessøn'],
    nno: ['Kalv Arnesson', 'Kalv Arneson'],
    isl: ['Kálfur Árnason', 'Kálf Árnason', 'Kálfi Árnasyni', 'Kálfs Árnasonar'],
    non: ['Kálfr Árnason', 'Kálf Árnason', 'Kálfi Árnasyni', 'Kálfs Árnasonar'],
  },
  Q31706: { // Einar Thambarskelfir
    nob: ['Einar Tambarskjelve', 'Einar Tambarskjelver'],
    nno: ['Einar Tambarskjelve', 'Einar Tambarskjelvar'],
    isl: ['Einar þambarskelfir', 'Einari þambarskelfi', 'Einars þambarskelfis'],
    non: ['Einarr þambarskelfir', 'Einar þambarskelfi', 'Einari þambarskelfi', 'Einars þambarskelfis'],
  },
  Q936090: { // Erling Skjalgsson
    nob: ['Erling Skjalgsson', 'Erling Skjalgsøn', 'Erling Skjalgssøn'],
    nno: ['Erling Skjalgsson', 'Erling Skjalgson'],
    isl: ['Erlingur Skjálgsson', 'Erling Skjálgsson', 'Erlingi Skjálgssyni', 'Erlings Skjálgssonar'],
    non: ['Erlingr Skjálgsson', 'Erling Skjálgsson', 'Erlingi Skjálgssyni', 'Erlings Skjálgssonar'],
  },
  Q270541: { // Gunnhild Mother of Kings
    nob: ['Gunnhild Kongemor', 'Gunnhild kongemor', 'Dronning Gunnhild'],
    nno: ['Gunnhild Kongemor', 'Gunnhild kongemor', 'Dronning Gunnhild'],
    isl: ['Gunnhildur konungamóðir', 'Gunnhildur drottning', 'Gunnhildi konungamóður'],
    non: ['Gunnhildr konungamóðir', 'Gunnhildr dróttning', 'Gunnhildi konungamóður'],
  },
  Q314454: { // Egill Skallagrímsson
    nob: ['Egil Skallagrimsson', 'Egil Skallagrimssøn', 'Egil Skalla-Grimsson'],
    nno: ['Egil Skallagrimsson', 'Egil Skalla-Grimsson'],
    isl: ['Egill Skallagrímsson', 'Egill Skalla-Grímsson', 'Egil Skallagrímsson', 'Egli Skallagrímssyni', 'Egils Skallagrímssonar'],
    non: ['Egill Skallagrímsson', 'Egill Skalla-Grímsson', 'Egil Skallagrímsson', 'Egli Skallagrímssyni', 'Egils Skallagrímssonar'],
  },
  Q172345: { // Erik the Red
    nob: ['Eirik Raude', 'Eirik den røde', 'Erik den Røde', 'Erik den røde', 'Eirik Røde', 'Erik Røde'],
    nno: ['Eirik Raude', 'Eirik den raude', 'Eirik den røde'],
    isl: ['Eiríkur rauði', 'Eirík rauða', 'Eiríki rauða', 'Eiríks rauða'],
    non: ['Eiríkr rauði', 'Eirík rauða', 'Eiríki rauða', 'Eiríks rauða'],
  },
  Q42838: { // Leif Erikson
    nob: ['Leiv Eiriksson', 'Leiv Eirikssøn', 'Leif Eiriksson', 'Leif Eriksson', 'Leiv den hepne', 'Leiv den heldige'],
    nno: ['Leiv Eiriksson', 'Leiv den hepne'],
    isl: ['Leifur Eiríksson', 'Leifur heppni', 'Leif Eiríksson', 'Leifi Eiríkssyni', 'Leifs Eiríkssonar'],
    non: ['Leifr Eiríksson', 'Leifr inn heppni', 'Leif Eiríksson', 'Leifi Eiríkssyni', 'Leifs Eiríkssonar'],
  },
  Q137732: { // Thorfinn Karlsefni
    nob: ['Torfinn Karlsevne', 'Torfinn Karlsefne', 'Torfinn Karlsefni', 'Thorfinn Karlsefne'],
    nno: ['Torfinn Karlsevne', 'Torfinn Karlsefne'],
    isl: ['Þorfinnur karlsefni', 'Þorfinn karlsefni', 'Þorfinni karlsefni', 'Þorfinns karlsefnis'],
    non: ['Þorfinnr karlsefni', 'Þorfinn karlsefni', 'Þorfinni karlsefni', 'Þorfinns karlsefnis'],
  },
  Q170017: { // Athelstan
    nob: ['Adalstein', 'Athelstan', 'Æthelstan'],
    nno: ['Adalstein', 'Athelstan', 'Æthelstan'],
    isl: ['Aðalsteinn', 'Aðalstein', 'Aðalsteini', 'Aðalsteins'],
    non: ['Aðalsteinn', 'Aðalstein', 'Aðalsteini', 'Aðalsteins'],
  },
  Q314492: { // Ragnar Lodbrok
    nob: ['Ragnar Lodbrok', 'Ragnar Loðbrok'],
    nno: ['Ragnar Lodbrok'],
    isl: ['Ragnar loðbrók', 'Ragnars loðbrókar'],
    non: ['Ragnarr loðbrók', 'Ragnars loðbrókar'],
  },

  // ---- Heimskringla & Viking-Age Places ----
  Q20: { // Norway
    nob: ['Norge', 'Noreg'],
    nno: ['Noreg', 'Norge'],
    isl: ['Noregur', 'Noreg', 'Noregi', 'Noregs'],
    non: ['Noregr', 'Noreg', 'Noregi', 'Noregs', 'Nóregr', 'Nóreg', 'Nóregi', 'Nóregs'],
  },
  Q21: { // England
    nob: ['England'],
    nno: ['England'],
    isl: ['England', 'Englandi', 'Englands'],
    non: ['England', 'Englandi', 'Englands', 'Englandz'],
  },
  Q179876: { // Kingdom of England (used in saga packs)
    nob: ['England'],
    nno: ['England'],
    isl: ['England', 'Englandi', 'Englands'],
    non: ['England', 'Englandi', 'Englands', 'Englandz'],
  },
  Q22: { // Scotland
    nob: ['Skottland', 'Skotland'],
    nno: ['Skottland', 'Skotland'],
    isl: ['Skotland', 'Skotlandi', 'Skotlands'],
    non: ['Skotland', 'Skotlandi', 'Skotlands', 'Skotlandz'],
  },
  Q230791: { // Kingdom of Scotland (used in saga packs)
    nob: ['Skottland', 'Skotland'],
    nno: ['Skottland', 'Skotland'],
    isl: ['Skotland', 'Skotlandi', 'Skotlands'],
    non: ['Skotland', 'Skotlandi', 'Skotlands', 'Skotlandz'],
  },
  Q27: { // Ireland
    nob: ['Irland'],
    nno: ['Irland'],
    isl: ['Írland', 'Írlandi', 'Írlands'],
    non: ['Írland', 'Írlandi', 'Írlands', 'Írlandz'],
  },
  Q22890: { // Ireland island (used in saga packs)
    nob: ['Irland'],
    nno: ['Irland'],
    isl: ['Írland', 'Írlandi', 'Írlands'],
    non: ['Írland', 'Írlandi', 'Írlands', 'Írlandz'],
  },
  Q33: { // Finland
    nob: ['Finland'],
    nno: ['Finland'],
    isl: ['Finnland', 'Finnlandi', 'Finnlands'],
    non: ['Finnland', 'Finnlandi', 'Finnlands'],
  },
  Q34: { // Sweden
    nob: ['Sverige', 'Svitjod', 'Sverike'],
    nno: ['Sverige', 'Sverike', 'Svitjod'],
    isl: ['Svíþjóð', 'Svíþjóðu', 'Svíþjóðar', 'Svíaríki'],
    non: ['Svíþjóð', 'Svíþjóðu', 'Svíþjóðar', 'Svíaveldi'],
  },
  Q35: { // Denmark
    nob: ['Danmark'],
    nno: ['Danmark'],
    isl: ['Danmörk', 'Danmerkur'],
    non: ['Danmörk', 'Danmǫrk', 'Danmerkr', 'Danmerkur'],
  },
  Q189: { // Iceland
    nob: ['Island'],
    nno: ['Island'],
    isl: ['Ísland', 'Íslandi', 'Íslands'],
    non: ['Ísland', 'Íslandi', 'Íslands', 'Íslandz'],
  },
  Q3740828: { // Iceland (saga packs QID)
    nob: ['Island'],
    nno: ['Island'],
    isl: ['Ísland', 'Íslandi', 'Íslands'],
    non: ['Ísland', 'Íslandi', 'Íslands', 'Íslandz'],
  },
  Q223: { // Greenland
    nob: ['Grønland', 'Grønnland'],
    nno: ['Grønland'],
    isl: ['Grænland', 'Grænlandi', 'Grænlands'],
    non: ['Grænland', 'Grænlandi', 'Grænlands', 'Grœnland', 'Grœnlandi', 'Grœnlands'],
  },
  Q4148644: { // Greenland (saga packs QID)
    nob: ['Grønland', 'Grønnland'],
    nno: ['Grønland'],
    isl: ['Grænland', 'Grænlandi', 'Grænlands'],
    non: ['Grænland', 'Grænlandi', 'Grænlands', 'Grœnland', 'Grœnlandi', 'Grœnlands'],
  },
  Q192823: { // Vinland
    nob: ['Vinland', 'Vínland'],
    nno: ['Vinland', 'Vínland'],
    isl: ['Vínland', 'Vínlandi', 'Vínlands'],
    non: ['Vínland', 'Vínlandi', 'Vínlands'],
  },
  Q234: { // Flanders
    nob: ['Flandern'],
    nno: ['Flandern'],
    isl: ['Flæmingjaland', 'Flæmingjalandi'],
    non: ['Flæmingjaland', 'Flæmingjalandi', 'Flæmingjalands'],
  },
  Q157070: { // County of Flanders (saga packs)
    nob: ['Flandern'],
    nno: ['Flandern'],
    isl: ['Flæmingjaland', 'Flæmingjalandi'],
    non: ['Flæmingjaland', 'Flæmingjalandi'],
  },
  Q770: { // Friesland
    nob: ['Frisland'],
    nno: ['Frisland'],
    isl: ['Frísland', 'Fríslandi', 'Fríslands'],
    non: ['Frísland', 'Fríslandi', 'Fríslands'],
  },
  Q164092: { // Saxony
    nob: ['Saksland', 'Saxland', 'Sachsen'],
    nno: ['Saksland', 'Saxland', 'Sachsen'],
    isl: ['Saxland', 'Saxlandi', 'Saxlands'],
    non: ['Saxland', 'Saxlandi', 'Saxlands'],
  },
  Q84: { // London
    nob: ['London'],
    nno: ['London'],
    isl: ['Lundúnir', 'Lundúnum', 'Lundúna', 'London'],
    non: ['Lundúnir', 'Lundúnum', 'Lundúna', 'Lundúnaborg'],
  },
  Q220: { // Rome
    nob: ['Roma', 'Rom', 'Romaborg'],
    nno: ['Roma', 'Rom', 'Romaborg'],
    isl: ['Róm', 'Rómaborg', 'Rúmaborg'],
    non: ['Rúmaborg', 'Rómaborg', 'Róm'],
  },
  Q1761: { // Dublin
    nob: ['Dublin', 'Dyflin'],
    nno: ['Dublin', 'Dyflin'],
    isl: ['Dyflinn', 'Dyflinni', 'Dyflinnar', 'Dublin'],
    non: ['Dyflinn', 'Dyflinni', 'Dyflinnar'],
  },
  Q42462: { // York
    nob: ['York', 'Jorvik'],
    nno: ['York', 'Jorvik'],
    isl: ['Jórvík', 'Jórvíkur'],
    non: ['Jórvík', 'Jórvíkur'],
  },
  Q25804: { // Trondheim / Nidaros
    nob: ['Nidaros', 'Trondheim', 'Trondhjem'],
    nno: ['Nidaros', 'Trondheim'],
    isl: ['Niðarós', 'Niðarósi', 'Þrándheimur'],
    non: ['Niðaróss', 'Niðarós', 'Niðarósi'],
  },
  Q50199070: { // Trøndelag / Throndhjem
    nob: ['Trondhjem', 'Trøndelag', 'Trondheim'],
    nno: ['Trondheim', 'Trøndelag', 'Trondhjem'],
    isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims', 'Þrændalög'],
    non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims', 'Þrœndalǫg'],
  },
  Q26793: { // Bergen / Bjørgvin
    nob: ['Bergen', 'Bjørgvin'],
    nno: ['Bergen', 'Bjørgvin'],
    isl: ['Björgvin', 'Björgvinjar', 'Bergen'],
    non: ['Björgvin', 'Bjǫrgvin', 'Björgvinjar', 'Bjǫrgvinjar'],
  },
  Q369100: { // Stiklestad
    nob: ['Stiklestad'],
    nno: ['Stiklestad'],
    isl: ['Stiklastaðir', 'Stiklastöðum', 'Stiklastaða'],
    non: ['Stiklastaðir', 'Stiklastöðum', 'Stiklastǫðum', 'Stiklastaði', 'Stiklastaða'],
  },
  Q433032: { // Gamla Uppsala
    nob: ['Uppsala', 'Upsala'],
    nno: ['Uppsala', 'Upsala'],
    isl: ['Uppsalir', 'Uppsölum', 'Uppsala'],
    non: ['Uppsalir', 'Uppsali', 'Uppsölum', 'Uppsǫlum', 'Uppsala'],
  },
  Q10661956: { // Sarpsborg
    nob: ['Sarpsborg', 'Borg'],
    nno: ['Sarpsborg', 'Borg'],
    isl: ['Sarpsborg', 'Borg'],
    non: ['Sarpsborg', 'Borg'],
  },
  Q25389: { // Jutland
    nob: ['Jylland', 'Jutland'],
    nno: ['Jylland', 'Jutland'],
    isl: ['Jótland', 'Jótlandi', 'Jótlands'],
    non: ['Jótland', 'Jótlandi', 'Jótlands'],
  },
  Q47134: { // Shetland / Hjaltland
    nob: ['Hjaltland', 'Shetland'],
    nno: ['Hjaltland', 'Shetland'],
    isl: ['Hjaltland', 'Hjaltlandi', 'Hjaltlands'],
    non: ['Hjaltland', 'Hjaltlandi', 'Hjaltlands'],
  },
  Q100166: { // Orkney
    nob: ['Orknøyene', 'Orknøerne', 'Orknøyane'],
    nno: ['Orknøyane', 'Orknøyene'],
    isl: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'],
    non: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'],
  },
  Q123377: { // Hebrides / Suderøyene
    nob: ['Suderøyene', 'Suderøerne', 'Sudrøerne', 'Hebridene', 'Hebriderne'],
    nno: ['Suderøyane', 'Hebridane'],
    isl: ['Suðureyjar', 'Suðureyjum', 'Suðureyja', 'Suðreyjar', 'Suðreyjum'],
    non: ['Suðreyjar', 'Suðreyjum', 'Suðreyja'],
  },
  Q4628: { // Faroe Islands
    nob: ['Færøyene', 'Færøerne', 'Færøyane'],
    nno: ['Færøyane', 'Færøyene'],
    isl: ['Færeyjar', 'Færeyjum', 'Færeyja'],
    non: ['Færeyjar', 'Færeyjum', 'Færeyja'],
  },
  Q50624: { // Rogaland
    nob: ['Rogaland'],
    nno: ['Rogaland'],
    isl: ['Rogaland', 'Rogalandi', 'Rogalands'],
    non: ['Rogaland', 'Rogalandi', 'Rogalands', 'Rogalandz'],
  },
  Q50625: { // Hordaland
    nob: ['Hordaland'],
    nno: ['Hordaland'],
    isl: ['Hörðaland', 'Hörðalandi', 'Hörðalands'],
    non: ['Hörðaland', 'Hǫrðaland', 'Hörðalandi', 'Hǫrðalandi', 'Hǫrðalands', 'Hǫrðalandz'],
  },
  Q104662: { // Øresund
    nob: ['Øresund'],
    nno: ['Øresund'],
    isl: ['Eyrarsund', 'Eyrarsundi'],
    non: ['Eyrarsund', 'Eyrarsundi', 'Eyrarsunds'],
  },
  Q201694: { // Götaland / Gautland
    nob: ['Gautland', 'Gøtaland', 'Vestergøtland', 'Østergøtland'],
    nno: ['Gautland', 'Gøtaland', 'Vestergautland', 'Auster-Gautland'],
    isl: ['Gautland', 'Gautlandi', 'Gautlands', 'Vestur-Gautland', 'Austur-Gautland'],
    non: ['Gautland', 'Gautlandi', 'Gautlands', 'Vestrgautland', 'Eystragautland'],
  },
  Q206564: { // Hälsingland
    nob: ['Helsingland', 'Helsingeland', 'Hälsingland'],
    nno: ['Helsingland', 'Helsingjaland'],
    isl: ['Helsingjaland', 'Helsingjalandi'],
    non: ['Helsingjaland', 'Helsingjalandi', 'Helsingjalands'],
  },
  Q211638: { // Värmland
    nob: ['Värmland', 'Vermeland', 'Vermland'],
    nno: ['Vermeland', 'Värmland'],
    isl: ['Vermaland', 'Vermalandi'],
    non: ['Vermaland', 'Vermalandi', 'Vermalands'],
  },
  Q211661: { // Jämtland
    nob: ['Jemtland', 'Jämtland', 'Jamtaland'],
    nno: ['Jemtland', 'Jamtaland'],
    isl: ['Jamtaland', 'Jamtalandi'],
    non: ['Jamtaland', 'Jamtalandi', 'Jamtalands'],
  },
  Q626045: { // Halland
    nob: ['Halland'],
    nno: ['Halland'],
    isl: ['Halland', 'Hallandi', 'Hallands'],
    non: ['Halland', 'Hallandi', 'Hallands'],
  },
  Q864668: { // Caithness
    nob: ['Katanes', 'Caithness'],
    nno: ['Katanes', 'Caithness'],
    isl: ['Katanes', 'Katanesi', 'Kataness'],
    non: ['Katanes', 'Katanesi', 'Kataness'],
  },
  Q1061313: { // Sutherland
    nob: ['Suderland', 'Sudrland', 'Sutherland'],
    nno: ['Suderland', 'Sudrland', 'Sutherland'],
    isl: ['Suðurland', 'Suðrland', 'Suðurlandi'],
    non: ['Suðrland', 'Suðrlandi'],
  },
  Q1545695: { // Grenland
    nob: ['Grenland'],
    nno: ['Grenland'],
    isl: ['Grenland', 'Grenlandi'],
    non: ['Grenland', 'Grenlandi', 'Grenlands'],
  },
  Q1303218: { // Hafrsfjord
    nob: ['Hafrsfjord', 'Hafrsfjorden', 'Hafsfjord', 'Hafsfjorden'],
    nno: ['Hafrsfjord', 'Hafrsfjorden', 'Havrsfjorden', 'Havsfjorden'],
    isl: ['Hafrsfjörður', 'Hafrsfjörð', 'Hafrsfirði', 'Hafrsfjarðar'],
    non: ['Hafrsfjörðr', 'Hafrsfjǫrðr', 'Hafrsfjörð', 'Hafrsfjǫrð', 'Hafrsfirði', 'Hafrsfjarðar'],
  },
  Q1636415: { // Viken
    nob: ['Viken', 'Vikens', 'Vika'],
    nno: ['Vika', 'Viki', 'Viken'],
    isl: ['Víkin', 'Víkinni', 'Víkurinnar', 'Vík'],
    non: ['Víkin', 'Víkinni', 'Vík', 'Víkur'],
  },
  Q2729021: { // Agder
    nob: ['Agder'],
    nno: ['Agder', 'Agdir'],
    isl: ['Agðir', 'Ögðum', 'Agða'],
    non: ['Agðir', 'Ǫgðum', 'Ögðum', 'Agða'],
  },
  Q585: { // Oslo
    nob: ['Oslo'],
    nno: ['Oslo'],
    isl: ['Ósló', 'Óslóar'],
    non: ['Ósló', 'Óslóar'],
  },
  Q10853792: { // Tønsberg / Tunsberg
    nob: ['Tønsberg', 'Tunsberg'],
    nno: ['Tønsberg', 'Tunsberg'],
    isl: ['Túnsberg', 'Túnsbergi', 'Túnsbergs'],
    non: ['Túnsberg', 'Túnsbergi', 'Túnsbergs'],
  },
  Q16869: { // Constantinople / Miklagard
    nob: ['Miklagard', 'Konstantinopel'],
    nno: ['Miklagard', 'Konstantinopel'],
    isl: ['Mikligarður', 'Miklagarð', 'Miklagarði', 'Miklagarðs', 'Konstantínópel'],
    non: ['Miklagarðr', 'Mikligarðr', 'Miklagarð', 'Miklagarði', 'Miklagarðs'],
  },
  Q1415162: { // Gardarike
    nob: ['Gardarike'],
    nno: ['Gardarike'],
    isl: ['Garðaríki', 'Garðaríkis'],
    non: ['Garðaríki', 'Garðaríkis', 'Garðar'],
  },
  Q2262887: { // Hålogaland
    nob: ['Hålogaland', 'Haalogaland', 'Halogaland'],
    nno: ['Hålogaland', 'Haalogaland', 'Halogaland'],
    isl: ['Hálogaland', 'Hálogalandi', 'Hálogalands'],
    non: ['Hálogaland', 'Hálogalandi', 'Hálogalands'],
  },
  Q975708: { // Sogn
    nob: ['Sogn'],
    nno: ['Sogn'],
    isl: ['Sogn', 'Sogni', 'Sogns'],
    non: ['Sogn', 'Sogni', 'Sogns'],
  },
  Q50619: { // Vestfold
    nob: ['Vestfold'],
    nno: ['Vestfold'],
    isl: ['Vestfold', 'Vestfoldar'],
    non: ['Vestfold', 'Vestfoldar'],
  },
  Q50617: { // Oppland
    nob: ['Oppland', 'Oplandene', 'Opplandene'],
    nno: ['Oppland', 'Upplandi', 'Opplanda'],
    isl: ['Upplönd', 'Upplöndum', 'Upplanda'],
    non: ['Upplǫnd', 'Upplönd', 'Upplǫndum', 'Upplöndum', 'Upplanda'],
  },
  Q2254: { // Telemark
    nob: ['Telemark', 'Telemarken'],
    nno: ['Telemark', 'Telemarki'],
    isl: ['Þelamörk', 'Þelamerkur'],
    non: ['Þelamǫrk', 'Þelamörk', 'Þelamerkr'],
  },
  Q50616: { // Hedmark
    nob: ['Hedmark', 'Hedemarken'],
    nno: ['Hedmark', 'Heidmarki'],
    isl: ['Heiðmörk', 'Heiðmerkur'],
    non: ['Heiðmǫrk', 'Heiðmörk', 'Heiðmerkr'],
  },
  Q1479714: { // Romerike
    nob: ['Romerike', 'Raumarike'],
    nno: ['Romerike', 'Raumarike'],
    isl: ['Raumaríki', 'Raumaríkis'],
    non: ['Raumaríki', 'Raumaríkis'],
  },
  Q3335462: { // Namdalen
    nob: ['Namdalen', 'Naumdal'],
    nno: ['Namdalen', 'Naumdal'],
    isl: ['Naumudalur', 'Naumudal'],
    non: ['Naumudalr', 'Naumudal', 'Naumudali'],
  },
  Q1020895: { // Lade
    nob: ['Lade'],
    nno: ['Lade', 'Ladir'],
    isl: ['Hlaðir', 'Hlöðum', 'Hlaða'],
    non: ['Hlaðir', 'Hlǫðum', 'Hlöðum', 'Hlaða'],
  },
  Q6516968: { // Hjørungavåg
    nob: ['Hjørungavåg', 'Hjørungavaag'],
    nno: ['Hjørungavåg', 'Hjørungavaag'],
    isl: ['Hjörungavágur', 'Hjörungavági'],
    non: ['Hjǫrungavágr', 'Hjörungavágr', 'Hjǫrungavági', 'Hjörungavági'],
  },
})

// Curated Eddic & mythological supplements by English title (merged onto resolved QIDs AND `byName`).
const CURATED_EDDIC_AND_HERO_BY_TITLE = Object.freeze({
  Odin: { nob: ['Odin', 'Odins'], nno: ['Odin', 'Odins'], isl: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'], non: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'] },
  Thor: { nob: ['Tor', 'Tors', 'Thor', 'Thors'], nno: ['Tor', 'Tors'], isl: ['Þór', 'Þórr', 'Þóri', 'Þórs'], non: ['Þórr', 'Þór', 'Þóri', 'Þórs'] },
  Loki: { nob: ['Loke', 'Lokes', 'Loki'], nno: ['Loke', 'Lokes'], isl: ['Loki', 'Loka'], non: ['Loki', 'Loka'] },
  Freyja: { nob: ['Frøya', 'Frøyas', 'Freja', 'Freyja'], nno: ['Frøya', 'Frøyas'], isl: ['Freyja', 'Freyju'], non: ['Freyja', 'Freyju'] },
  Freyr: { nob: ['Frøy', 'Frøys', 'Frej', 'Freyr'], nno: ['Frøy', 'Frøys'], isl: ['Freyr', 'Frey', 'Freys'], non: ['Freyr', 'Frey', 'Freys'] },
  Frigg: { nob: ['Frigg', 'Friggs'], nno: ['Frigg', 'Friggs'], isl: ['Frigg', 'Friggjar'], non: ['Frigg', 'Friggjar'] },
  Baldr: { nob: ['Balder', 'Balders', 'Baldr'], nno: ['Balder', 'Balders'], isl: ['Baldur', 'Baldri', 'Baldurs'], non: ['Baldr', 'Baldri', 'Baldrs'] },
  Heimdall: { nob: ['Heimdall', 'Heimdalls', 'Heimdal'], nno: ['Heimdall', 'Heimdalls'], isl: ['Heimdallur', 'Heimdall', 'Heimdalli', 'Heimdalls'], non: ['Heimdallr', 'Heimdall', 'Heimdalli', 'Heimdalls'] },
  'Týr': { nob: ['Tyr', 'Tyrs', 'Ty'], nno: ['Tyr', 'Tyrs', 'Ty'], isl: ['Týr', 'Tý', 'Týs'], non: ['Týr', 'Tý', 'Týs'] },
  'Njörðr': { nob: ['Njord', 'Njords'], nno: ['Njord', 'Njords'], isl: ['Njörður', 'Njörð', 'Nirði', 'Njarðar'], non: ['Njǫrðr', 'Njörðr', 'Njǫrð', 'Nirði', 'Njarðar'] },
  'Skaði': { nob: ['Skade', 'Skades'], nno: ['Skade', 'Skades'], isl: ['Skaði', 'Skaða'], non: ['Skaði', 'Skaða'] },
  Bragi: { nob: ['Brage', 'Brages'], nno: ['Brage', 'Brages'], isl: ['Bragi', 'Braga'], non: ['Bragi', 'Braga'] },
  'Iðunn': { nob: ['Idunn', 'Idun', 'Iduns'], nno: ['Idunn', 'Idun'], isl: ['Iðunn', 'Iðunni', 'Iðunnar'], non: ['Iðunn', 'Iðunni', 'Iðunnar'] },
  'Höðr': { nob: ['Hod', 'Hoder', 'Hød'], nno: ['Hod', 'Hoder'], isl: ['Höður', 'Höð', 'Haðar'], non: ['Hǫðr', 'Höðr', 'Hǫð', 'Haðar'] },
  'Víðarr': { nob: ['Vidar', 'Vidars'], nno: ['Vidar', 'Vidars'], isl: ['Víðar', 'Víðari', 'Víðars'], non: ['Víðarr', 'Víðar', 'Víðari', 'Víðars'] },
  'Váli': { nob: ['Våle', 'Vale'], nno: ['Våle', 'Vale'], isl: ['Váli', 'Vála'], non: ['Váli', 'Vála'] },
  Forseti: { nob: ['Forsete', 'Forseti'], nno: ['Forsete'], isl: ['Forseti', 'Forseta'], non: ['Forseti', 'Forseta'] },
  Ullr: { nob: ['Ull', 'Ulls'], nno: ['Ull', 'Ulls'], isl: ['Ullur', 'Ull', 'Ulli', 'Ulls'], non: ['Ullr', 'Ull', 'Ulli', 'Ulls'] },
  'Ægir': { nob: ['Ægir', 'Egir', 'Æge'], nno: ['Ægir', 'Egir', 'Æge'], isl: ['Ægir', 'Ægi', 'Ægis'], non: ['Ægir', 'Ægi', 'Ægis'] },
  'Mímir': { nob: ['Mime', 'Mimer', 'Mimes'], nno: ['Mime', 'Mimer'], isl: ['Mímir', 'Mími', 'Mímis'], non: ['Mímir', 'Mími', 'Mímis'] },
  Fenrir: { nob: ['Fenris', 'Fenrisulven', 'Fenrir'], nno: ['Fenris', 'Fenrisulven', 'Fenrir'], isl: ['Fenrir', 'Fenrisúlfur', 'Fenris'], non: ['Fenrir', 'Fenrisúlfr', 'Fenris'] },
  'Jörmungandr': { nob: ['Midgardsormen', 'Jormungand'], nno: ['Midgardsormen'], isl: ['Miðgarðsormur', 'Jörmungandur'], non: ['Miðgarðsormr', 'Jǫrmungandr'] },
  Sleipnir: { nob: ['Sleipner', 'Sleipne', 'Sleipnir'], nno: ['Sleipne', 'Sleipner'], isl: ['Sleipnir', 'Sleipni', 'Sleipnis'], non: ['Sleipnir', 'Sleipni', 'Sleipnis'] },
  Surtr: { nob: ['Surt', 'Surtr'], nno: ['Surt'], isl: ['Surtur', 'Surt', 'Surti', 'Surts'], non: ['Surtr', 'Surt', 'Surti', 'Surts'] },
  Ymir: { nob: ['Yme', 'Ymer', 'Ymir'], nno: ['Yme', 'Ymer'], isl: ['Ýmir', 'Ými', 'Ýmis'], non: ['Ymir', 'Ýmir', 'Ymi', 'Ymis'] },
  'Þrymr': { nob: ['Trym', 'Tryms'], nno: ['Trym', 'Tryms'], isl: ['Þrymur', 'Þrym', 'Þrymi', 'Þryms'], non: ['Þrymr', 'Þrym', 'Þrymi', 'Þryms'] },
  Hymir: { nob: ['Hyme', 'Hymer', 'Hymir'], nno: ['Hyme', 'Hymer'], isl: ['Hymir', 'Hymi', 'Hymis'], non: ['Hymir', 'Hymi', 'Hymis'] },
  Hrungnir: { nob: ['Rungne', 'Hrungne', 'Hrungnir'], nno: ['Rungne', 'Hrungne'], isl: ['Hrungnir', 'Hrungni', 'Hrungnis'], non: ['Hrungnir', 'Hrungni', 'Hrungnis'] },
  'Vafþrúðnir': { nob: ['Vavtrudne', 'Vavtrudner'], nno: ['Vavtrudne'], isl: ['Vafþrúðnir', 'Vafþrúðni', 'Vafþrúðnis'], non: ['Vafþrúðnir', 'Vafþrúðni', 'Vafþrúðnis'] },
  'Alvíss': { nob: ['Alvis'], nno: ['Alvis'], isl: ['Alvíss', 'Alvísi'], non: ['Alvíss', 'Alvísi'] },
  'Wayland the Smith': { nob: ['Volund', 'Vølund'], nno: ['Volund', 'Vølund'], isl: ['Völundur', 'Völund', 'Völundi', 'Völundar'], non: ['Vǫlundr', 'Völundr', 'Vǫlund', 'Vǫlundi', 'Vǫlundar'] },
  'Mjölnir': { nob: ['Mjølner', 'Mjølne', 'Mjølnir'], nno: ['Mjølne', 'Mjølner'], isl: ['Mjölnir', 'Mjölni', 'Mjölnis'], non: ['Mjǫllnir', 'Mjölnir', 'Mjǫllni', 'Mjölni'] },
  Asgard: { nob: ['Åsgard', 'Åsgård', 'Aasgard', 'Aasgaard', 'Asgard'], nno: ['Åsgard', 'Aasgard', 'Asgard'], isl: ['Ásgarður', 'Ásgarð', 'Ásgarði', 'Ásgarðs'], non: ['Ásgarðr', 'Ásgarð', 'Ásgarði', 'Ásgarðs'] },
  Midgard: { nob: ['Midgard', 'Midgård', 'Midgaard'], nno: ['Midgard'], isl: ['Miðgarður', 'Miðgarð', 'Miðgarði', 'Miðgarðs'], non: ['Miðgarðr', 'Miðgarð', 'Miðgarði', 'Miðgarðs'] },
  Valhalla: { nob: ['Valhall', 'Valhal', 'Valhalls'], nno: ['Valhall', 'Valhalls'], isl: ['Valhöll', 'Valhöllu', 'Valhallar'], non: ['Valhǫll', 'Valhöll', 'Valhǫllu', 'Valhallar'] },
  Yggdrasil: { nob: ['Yggdrasil', 'Yggdrasils'], nno: ['Yggdrasil', 'Yggdrasils'], isl: ['Yggdrasill', 'Yggdrasil', 'Yggdrasils'], non: ['Yggdrasill', 'Yggdrasil', 'Yggdrasils'] },
  'Jötunheimr': { nob: ['Jotunheim', 'Jotunheimen', 'Jøtunheim'], nno: ['Jotunheim', 'Jotunheimen'], isl: ['Jötunheimar', 'Jötunheimur', 'Jötunheimum', 'Jötunheima'], non: ['Jǫtunheimr', 'Jötunheimr', 'Jǫtunheimar', 'Jǫtunheimum'] },
  'Útgarðar': { nob: ['Utgard', 'Utgård', 'Utgaard'], nno: ['Utgard'], isl: ['Útgarðar', 'Útgarð', 'Útgarði', 'Útgörðum'], non: ['Útgarðr', 'Útgarðar', 'Útgarð', 'Útgarði'] },
  'Vanaheimr': { nob: ['Vanaheim'], nno: ['Vanaheim'], isl: ['Vanaheimur', 'Vanaheim', 'Vanaheimi'], non: ['Vanaheimr', 'Vanaheim', 'Vanaheimi'] },
  'Álfheimr': { nob: ['Alvheim', 'Alfheim'], nno: ['Alvheim'], isl: ['Álfheimur', 'Álfheim', 'Álfheimi'], non: ['Álfheimr', 'Álfheim', 'Álfheimi'] },
  Muspelheim: { nob: ['Muspelheim', 'Muspellsheim'], nno: ['Muspelheim'], isl: ['Múspellsheimur', 'Múspellsheim', 'Múspellsheimi'], non: ['Múspellsheimr', 'Múspellsheim', 'Múspellsheimi'] },
  Niflheim: { nob: ['Nivlheim', 'Niflheim'], nno: ['Nivlheim', 'Niflheim'], isl: ['Niflheimur', 'Niflheim', 'Niflheimi'], non: ['Niflheimr', 'Niflheim', 'Niflheimi'] },
  'Bifröst': { nob: ['Bivrost', 'Bifrost'], nno: ['Bivrost', 'Bifrost'], isl: ['Bifröst', 'Bifrastar'], non: ['Bifrǫst', 'Bifröst', 'Bifrastar'] },
  'Gimlé': { nob: ['Gimle'], nno: ['Gimle'], isl: ['Gimlé'], non: ['Gimlé'] },
  'Hliðskjálf': { nob: ['Lidskjalv', 'Hlidskjalv'], nno: ['Lidskjalv'], isl: ['Hliðskjálf'], non: ['Hliðskjálf'] },
  Sigurd: { nob: ['Sigurd Fåvnesbane', 'Sigurd Favnesbane', 'Sigurd Fåvnisbane'], nno: ['Sigurd Fåvnesbane', 'Sigurd Favnesbane'], isl: ['Sigurður Fáfnisbani', 'Sigurð Fáfnisbana', 'Sigurði Fáfnisbana'], non: ['Sigurðr Fáfnisbani', 'Sigurð Fáfnisbana', 'Sigurði Fáfnisbana'] },
  Brynhildr: { nob: ['Brynhild', 'Brynhilds', 'Brynhild Budlesdatter'], nno: ['Brynhild', 'Brynhilds'], isl: ['Brynhildur', 'Brynhildi', 'Brynhildar'], non: ['Brynhildr', 'Brynhildi', 'Brynhildar'] },
  Fafnir: { nob: ['Fåvne', 'Favne', 'Fåvnes'], nno: ['Fåvne', 'Favne'], isl: ['Fáfnir', 'Fáfni', 'Fáfnis'], non: ['Fáfnir', 'Fáfni', 'Fáfnis'] },
  Regin: { nob: ['Regin', 'Regins'], nno: ['Regin', 'Regins'], isl: ['Reginn', 'Regin', 'Regni', 'Regins'], non: ['Reginn', 'Regin', 'Regni', 'Regins'] },
  'Högni': { nob: ['Hogne', 'Hognes'], nno: ['Hogne', 'Hognes'], isl: ['Högni', 'Högna'], non: ['Hǫgni', 'Högni', 'Hǫgna', 'Högna'] },
  Attila: { nob: ['Atle', 'Atles', 'Attila'], nno: ['Atle', 'Atles'], isl: ['Atli', 'Atla'], non: ['Atli', 'Atla'] },
  'Sinfjötli': { nob: ['Sinfjøtle', 'Sinfjotle'], nno: ['Sinfjøtle'], isl: ['Sinfjötli', 'Sinfjötla'], non: ['Sinfjǫtli', 'Sinfjötli', 'Sinfjǫtla'] },
  'Völsung': { nob: ['Volsung', 'Vølsung'], nno: ['Volsung'], isl: ['Völsungur', 'Völsung', 'Völsungi', 'Völsungs'], non: ['Vǫlsungr', 'Völsungr', 'Vǫlsung', 'Vǫlsungi'] },
  'Snorri Sturluson': { nob: ['Snorre Sturlason', 'Snorre Sturlasøn', 'Snorri Sturluson'], nno: ['Snorre Sturlason', 'Snorri Sturluson'], isl: ['Snorri Sturluson', 'Snorra Sturluson', 'Snorra Sturlusyni', 'Snorra Sturlusonar'], non: ['Snorri Sturluson', 'Snorra Sturluson', 'Snorra Sturlusyni', 'Snorra Sturlusonar'] },
  'Snorri Goði': { nob: ['Snorre Gode', 'Snorre gode'], nno: ['Snorre Gode', 'Snorre gode'], isl: ['Snorri goði', 'Snorra goða'], non: ['Snorri goði', 'Snorra goða'] },
  'Grettir Ásmundarson': { nob: ['Grette', 'Grette Åsmundsson', 'Grettir'], nno: ['Grette', 'Grette Åsmundsson'], isl: ['Grettir', 'Gretti', 'Grettis', 'Grettir Ásmundarson'], non: ['Grettir', 'Gretti', 'Grettis', 'Grettir Ásmundarson'] },
  'Njáll Þorgeirsson': { nob: ['Njål Torgeirsson', 'Njål på Bergtorskvål'], nno: ['Njål Torgeirsson'], isl: ['Njáll Þorgeirsson', 'Njál Þorgeirsson', 'Njáli Þorgeirssyni', 'Njáls Þorgeirssonar'], non: ['Njáll Þorgeirsson', 'Njál Þorgeirsson', 'Njáli Þorgeirssyni'] },
  'Gunnarr Hámundarson': { nob: ['Gunnar på Lidarende', 'Gunnar Hamundsson'], nno: ['Gunnar på Lidarende', 'Gunnar Hamundsson'], isl: ['Gunnar á Hlíðarenda', 'Gunnar Hámundarson', 'Gunnari á Hlíðarenda', 'Gunnars á Hlíðarenda'], non: ['Gunnarr á Hlíðarenda', 'Gunnarr Hámundarson'] },
  'Skalla-Grímr': { nob: ['Skallagrim', 'Skalla-Grim', 'Skallagrims'], nno: ['Skallagrim', 'Skalla-Grim'], isl: ['Skalla-Grímur', 'Skallagrímur', 'Skalla-Grím', 'Skallagrím', 'Skalla-Grími', 'Skallagrími', 'Skalla-Gríms', 'Skallagríms'], non: ['Skalla-Grímr', 'Skallagrímr', 'Skalla-Grím', 'Skalla-Grími', 'Skalla-Gríms'] },
  'Kveldúlfr': { nob: ['Kveldulv', 'Kveld-Ulv', 'Kveldulvs'], nno: ['Kveldulv', 'Kveld-Ulv'], isl: ['Kveld-Úlfur', 'Kveldúlfur', 'Kveld-Úlf', 'Kveldúlf', 'Kveld-Úlfi', 'Kveldúlfi', 'Kveld-Úlfs', 'Kveldúlfs'], non: ['Kveld-Úlfr', 'Kveldúlfr', 'Kveld-Úlf', 'Kveld-Úlfi', 'Kveld-Úlfs'] },
  'Sigmundur Brestisson': { nob: ['Sigmund Brestessøn', 'Sigmund Brestesson'], nno: ['Sigmund Brestesson'], isl: ['Sigmundur Brestisson', 'Sigmund Brestisson', 'Sigmundi Brestissyni', 'Sigmundar Brestissonar'], non: ['Sigmundr Brestisson', 'Sigmund Brestisson', 'Sigmundi Brestissyni', 'Sigmundar Brestissonar'] },
  'Tróndur í Gøtu': { nob: ['Trond i Gata', 'Trond i Gøte', 'Trond i Gate'], nno: ['Trond i Gata', 'Trond i Gøte'], isl: ['Þrándur í Götu', 'Þránd í Götu', 'Þrándi í Götu', 'Þrándar í Götu'], non: ['Þrándr í Gǫtu', 'Þrándr í Götu', 'Þránd í Gǫtu', 'Þrándi í Gǫtu'] },
})

// ---- Curated work-scoped overrides (`byEntity["<workId>:<key>"]`) ----
const CURATED_BY_ENTITY = Object.freeze({
  // Heimskringla keeps Nidaros (city Q25804) strictly separate from Trondhjem/Trondheim (region Q50199070).
  'heimskringla:trondheim': {
    nob: ['Nidaros'],
    nno: ['Nidaros'],
    isl: ['Niðarós', 'Niðarósi', 'Niðaróss'],
    non: ['Niðaróss', 'Niðarós', 'Niðarósi'],
  },
  'heimskringla:trondelag': {
    nob: ['Trondhjem', 'Trøndelag', 'Trondheim'],
    nno: ['Trondheim', 'Trøndelag', 'Trondhjem'],
    isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims', 'Þrændalög'],
    non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims', 'Þrœndalǫg'],
  },

  // Egils saga unlinked core cast & places
  'egils-saga:thorolf': {
    nob: ['Torolv', 'Thorolv', 'Torolf'],
    nno: ['Torolv', 'Torolf'],
    isl: ['Þórólfur', 'Þórólf', 'Þórólfi', 'Þórólfs'],
    non: ['Þórólfr', 'Þórólf', 'Þórólfi', 'Þórólfs'],
  },
  'egils-saga:skallagrim': {
    nob: ['Skallagrim', 'Skalla-Grim'],
    nno: ['Skallagrim', 'Skalla-Grim'],
    isl: ['Skalla-Grímur', 'Skallagrímur', 'Skalla-Grím', 'Skallagrím', 'Skalla-Grími', 'Skallagrími', 'Skalla-Gríms', 'Skallagríms'],
    non: ['Skalla-Grímr', 'Skallagrímr', 'Skalla-Grím', 'Skalla-Grími', 'Skalla-Gríms'],
  },
  'egils-saga:kveldulf': {
    nob: ['Kveldulv', 'Kveld-Ulv'],
    nno: ['Kveldulv', 'Kveld-Ulv'],
    isl: ['Kveld-Úlfur', 'Kveldúlfur', 'Kveld-Úlf', 'Kveldúlf', 'Kveld-Úlfi', 'Kveldúlfi', 'Kveld-Úlfs', 'Kveldúlfs'],
    non: ['Kveld-Úlfr', 'Kveldúlfr', 'Kveld-Úlf', 'Kveld-Úlfi', 'Kveld-Úlfs'],
  },
  'egils-saga:arinbjorn': {
    nob: ['Arinbjørn', 'Arnbjørn'],
    nno: ['Arinbjørn', 'Arnbjørn'],
    isl: ['Arinbjörn', 'Arinbirni', 'Arinbjarnar'],
    non: ['Arinbjǫrn', 'Arinbjörn', 'Arinbirni', 'Arinbjarnar'],
  },
  'egils-saga:aulvir-hnuf': {
    nob: ['Ølve Nuva', 'Ølve Hnuva'],
    nno: ['Ølve Nuva', 'Ølve Hnuva'],
    isl: ['Ölvir hnúfa', 'Ölvi hnúfu', 'Ölvis hnúfu', 'Ölvir', 'Ölvi', 'Ölvis'],
    non: ['Ǫlvir hnúfa', 'Ölvir hnúfa', 'Ǫlvir', 'Ǫlvi', 'Ǫlvis'],
  },
  'egils-saga:throndheim': {
    nob: ['Trondhjem', 'Trondheim', 'Trøndelag'],
    nno: ['Trondheim', 'Trøndelag'],
    isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims'],
    non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims'],
  },
  'egils-saga:halogaland': {
    nob: ['Hålogaland', 'Haalogaland', 'Halogaland'],
    nno: ['Hålogaland', 'Haalogaland', 'Halogaland'],
    isl: ['Hálogaland', 'Hálogalandi', 'Hálogalands'],
    non: ['Hálogaland', 'Hálogalandi', 'Hálogalands'],
  },
  'egils-saga:borgar-firth': {
    nob: ['Borgarfjord', 'Borgarfjorden'],
    nno: ['Borgarfjord', 'Borgarfjorden'],
    isl: ['Borgarfjörður', 'Borgarfjörð', 'Borgarfirði', 'Borgarfjarðar'],
    non: ['Borgarfjǫrðr', 'Borgarfjörðr', 'Borgarfirði', 'Borgarfjarðar'],
  },
  'egils-saga:the-firths': {
    nob: ['Fjordene', 'Fjordane'],
    nno: ['Fjordane', 'Firdafylke'],
    isl: ['Firðir', 'Fjörðum', 'Firða'],
    non: ['Firðir', 'Fjǫrðum', 'Firða'],
  },

  // Eyrbyggja saga core unlinked cast & places
  'eyrbyggja-saga:snorri-the-priest': {
    nob: ['Snorre Gode', 'Snorre gode', 'Snorre'],
    nno: ['Snorre Gode', 'Snorre gode', 'Snorre'],
    isl: ['Snorri goði', 'Snorra goða', 'Snorri', 'Snorra'],
    non: ['Snorri goði', 'Snorra goða', 'Snorri', 'Snorra'],
  },
  'eyrbyggja-saga:holyfell': {
    nob: ['Helgafjell', 'Helgafell'],
    nno: ['Helgafjell', 'Helgafell'],
    isl: ['Helgafell', 'Helgafelli', 'Helgafells'],
    non: ['Helgafell', 'Helgafelli', 'Helgafells'],
  },
  'eyrbyggja-saga:broadfirth': {
    nob: ['Breidafjord', 'Bredefjord'],
    nno: ['Breidafjord', 'Breidfjord'],
    isl: ['Breiðafjörður', 'Breiðafjörð', 'Breiðafirði', 'Breiðafjarðar'],
    non: ['Breiðafjǫrðr', 'Breiðafjörðr', 'Breiðafirði', 'Breiðafjarðar'],
  },
  'eyrbyggja-saga:frodis-water': {
    nob: ['Frodaa', 'Fródá'],
    nno: ['Frodå', 'Fródá'],
    isl: ['Fróðá', 'Fróðár'],
    non: ['Fróðá', 'Fróðár'],
  },
  'eyrbyggja-saga:ere': {
    nob: ['Øyr', 'Eyrr'],
    nno: ['Øyr', 'Eyrr'],
    isl: ['Eyri', 'Eyrr', 'Eyrar'],
    non: ['Eyrr', 'Eyri', 'Eyrar'],
  },

  // Færeyinga saga core unlinked cast & places
  'faereyinga-saga:sigmund': {
    nob: ['Sigmund Brestessøn', 'Sigmund Brestesson', 'Sigmund'],
    nno: ['Sigmund Brestesson', 'Sigmund'],
    isl: ['Sigmundur Brestisson', 'Sigmund Brestisson', 'Sigmundi Brestissyni', 'Sigmundur', 'Sigmund', 'Sigmundi', 'Sigmundar'],
    non: ['Sigmundr Brestisson', 'Sigmundr', 'Sigmund', 'Sigmundi', 'Sigmundar'],
  },
  'faereyinga-saga:thrond': {
    nob: ['Trond'],
    nno: ['Trond'],
    isl: ['Þrándur', 'Þránd', 'Þrándi', 'Þrándar'],
    non: ['Þrándr', 'Þránd', 'Þrándi', 'Þrándar'],
  },
  'faereyinga-saga:thrond-of-gate': {
    nob: ['Trond i Gata', 'Trond i Gate', 'Trond i Gøte'],
    nno: ['Trond i Gata', 'Trond i Gøte'],
    isl: ['Þrándur í Götu', 'Þránd í Götu', 'Þrándi í Götu', 'Þrándar í Götu'],
    non: ['Þrándr í Gǫtu', 'Þrándr í Götu', 'Þránd í Gǫtu', 'Þrándi í Gǫtu'],
  },
  'faereyinga-saga:laf-ossursson': {
    nob: ['Leiv Ossurssøn', 'Leiv Ossursson', 'Leiv'],
    nno: ['Leiv Ossursson', 'Leiv'],
    isl: ['Leifur Össurarson', 'Leifur Össursson', 'Leifur', 'Leif', 'Leifi', 'Leifs'],
    non: ['Leifr Ǫzurarson', 'Leifr', 'Leif', 'Leifi', 'Leifs'],
  },
  'faereyinga-saga:thore': {
    nob: ['Tore', 'Thore'],
    nno: ['Tore'],
    isl: ['Þórir', 'Þóri', 'Þóris'],
    non: ['Þórir', 'Þóri', 'Þóris'],
  },
  'faereyinga-saga:færeys': {
    nob: ['Færøyene', 'Færøerne', 'Færøyane'],
    nno: ['Færøyane', 'Færøyene'],
    isl: ['Færeyjar', 'Færeyjum', 'Færeyja'],
    non: ['Færeyjar', 'Færeyjum', 'Færeyja'],
  },
  'faereyinga-saga:eastrey': {
    nob: ['Østerø', 'Østerøy', 'Eysturoy'],
    nno: ['Østerøy', 'Austerøy', 'Eysturoy'],
    isl: ['Austurey', 'Austureyju', 'Austureyjar'],
    non: ['Austrey', 'Eystrey', 'Austreyju'],
  },
  'faereyinga-saga:streamsey': {
    nob: ['Strømø', 'Strømøy', 'Streymoy'],
    nno: ['Straumøy', 'Strømøy', 'Streymoy'],
    isl: ['Straumey', 'Straumeyju', 'Straumeyjar'],
    non: ['Straumey', 'Straumeyju', 'Straumeyjar'],
  },
  'faereyinga-saga:southrey': {
    nob: ['Suderø', 'Suderøy', 'Syderø', 'Suðuroy'],
    nno: ['Suderøy', 'Suðuroy'],
    isl: ['Suðurey', 'Suðureyju', 'Suðureyjar'],
    non: ['Suðrey', 'Suðreyju', 'Suðreyjar'],
  },
  'faereyinga-saga:scufey': {
    nob: ['Skuvø', 'Skuvøy', 'Skúvoy'],
    nno: ['Skuvøy', 'Skúvoy'],
    isl: ['Skúfey', 'Skúfeyju', 'Skúfeyjar'],
    non: ['Skúfey', 'Skúfeyju', 'Skúfeyjar'],
  },
  'faereyinga-saga:thorshaven': {
    nob: ['Torshavn', 'Thorshavn'],
    nno: ['Torshamn', 'Torshavn'],
    isl: ['Þórshöfn', 'Þórshafnar'],
    non: ['Þórshǫfn', 'Þórshöfn', 'Þórshafnar'],
  },
  'faereyinga-saga:the-wick': {
    nob: ['Viken', 'Vika'],
    nno: ['Vika', 'Viki', 'Viken'],
    isl: ['Víkin', 'Víkinni', 'Vík'],
    non: ['Víkin', 'Víkinni', 'Vík'],
  },
  'faereyinga-saga:throndham': {
    nob: ['Trondhjem', 'Trondheim', 'Trøndelag'],
    nno: ['Trondheim', 'Trøndelag'],
    isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims'],
    non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims'],
  },
  'faereyinga-saga:holmgard': {
    nob: ['Holmgard', 'Novgorod'],
    nno: ['Holmgard', 'Novgorod'],
    isl: ['Hólmgarður', 'Hólmgarð', 'Hólmgarði', 'Hólmgarðs'],
    non: ['Hólmgarðr', 'Hólmgarð', 'Hólmgarði', 'Hólmgarðs'],
  },

  // Eiríks saga rauða core unlinked cast & places
  'eiriks-saga-rauda:karlsefni': {
    nob: ['Karlsevne', 'Karlsefne', 'Karlsefni'],
    nno: ['Karlsevne', 'Karlsefne'],
    isl: ['Karlsefni', 'Karlsefnis'],
    non: ['Karlsefni', 'Karlsefnis'],
  },
  'eiriks-saga-rauda:gudrid': {
    nob: ['Gudrid', 'Gudrids'],
    nno: ['Gudrid', 'Gudrids'],
    isl: ['Guðríður', 'Guðríði', 'Guðríðar'],
    non: ['Guðríðr', 'Guðríði', 'Guðríðar'],
  },
  'eiriks-saga-rauda:vinland': {
    nob: ['Vinland', 'Vínland'],
    nno: ['Vinland', 'Vínland'],
    isl: ['Vínland', 'Vínlandi', 'Vínlands'],
    non: ['Vínland', 'Vínlandi', 'Vínlands'],
  },
  'eiriks-saga-rauda:markland': {
    nob: ['Markland'],
    nno: ['Markland'],
    isl: ['Markland', 'Marklandi', 'Marklands'],
    non: ['Markland', 'Marklandi', 'Marklands'],
  },
  'eiriks-saga-rauda:helluland': {
    nob: ['Helluland'],
    nno: ['Helluland'],
    isl: ['Helluland', 'Hellulandi', 'Hellulands'],
    non: ['Helluland', 'Hellulandi', 'Hellulands'],
  },
  'eiriks-saga-rauda:brattahlid': {
    nob: ['Brattahlid', 'Brattalid'],
    nno: ['Brattalid', 'Brattahlid'],
    isl: ['Brattahlíð', 'Brattahlíðar'],
    non: ['Brattahlíð', 'Brattahlíðar'],
  },

  // Bandamanna saga core unlinked cast & places
  'bandamanna-saga:odd': {
    nob: ['Odd', 'Odd Ofeigsson'],
    nno: ['Odd', 'Odd Ofeigsson'],
    isl: ['Oddur', 'Odd', 'Oddi', 'Odds'],
    non: ['Oddr', 'Odd', 'Oddi', 'Odds'],
  },
  'bandamanna-saga:ufeig': {
    nob: ['Ofeig', 'Ufeig'],
    nno: ['Ofeig', 'Ufeig'],
    isl: ['Ófeigur', 'Ófeig', 'Ófeigi', 'Ófeigs'],
    non: ['Ófeigr', 'Ófeig', 'Ófeigi', 'Ófeigs'],
  },
  'bandamanna-saga:midfirth': {
    nob: ['Midfjord'],
    nno: ['Midfjord'],
    isl: ['Miðfjörður', 'Miðfjörð', 'Miðfirði', 'Miðfjarðar'],
    non: ['Miðfjǫrðr', 'Miðfjörðr', 'Miðfirði', 'Miðfjarðar'],
  },
  'bandamanna-saga:althing': {
    nob: ['Altinget', 'Alltinget'],
    nno: ['Alltinget', 'Altinget'],
    isl: ['Alþingi', 'Alþingis'],
    non: ['Alþingi', 'Alþingis'],
  },
})

// ---- Curated `byName` dictionary (single-word Norse given names, Eddic names, and places) ----
// Powers saga projection (for single-word entries like Egil, Thorolf, Gunnar, Njal, Harold, Eric,
// Hacon) AND Edda name lookup AND future Marvin v3 Norse saga packs!
const CURATED_BY_NAME = Object.freeze({
  // Single-word personal names (NEVER carry royal epithets here so unrelated namesakes stay safe)
  Harald: { nob: ['Harald'], nno: ['Harald'], isl: ['Haraldur', 'Harald', 'Haraldi', 'Haralds'], non: ['Haraldr', 'Harald', 'Haraldi', 'Haralds', 'Haraldz'] },
  Harold: { nob: ['Harald'], nno: ['Harald'], isl: ['Haraldur', 'Harald', 'Haraldi', 'Haralds'], non: ['Haraldr', 'Harald', 'Haraldi', 'Haralds', 'Haraldz'] },
  Eirik: { nob: ['Eirik', 'Erik'], nno: ['Eirik'], isl: ['Eiríkur', 'Eirík', 'Eiríki', 'Eiríks'], non: ['Eiríkr', 'Eirík', 'Eiríki', 'Eiríks'] },
  Eric: { nob: ['Eirik', 'Erik'], nno: ['Eirik'], isl: ['Eiríkur', 'Eirík', 'Eiríki', 'Eiríks'], non: ['Eiríkr', 'Eirík', 'Eiríki', 'Eiríks'] },
  Hakon: { nob: ['Håkon', 'Haakon'], nno: ['Håkon', 'Haakon'], isl: ['Hákon', 'Hákoni', 'Hákonar'], non: ['Hákon', 'Hákoni', 'Hákonar'] },
  Hacon: { nob: ['Håkon', 'Haakon'], nno: ['Håkon', 'Haakon'], isl: ['Hákon', 'Hákoni', 'Hákonar'], non: ['Hákon', 'Hákoni', 'Hákonar'] },
  Olaf: { nob: ['Olav', 'Olaf'], nno: ['Olav'], isl: ['Ólafur', 'Ólaf', 'Ólafi', 'Ólafs'], non: ['Óláfr', 'Óláf', 'Óláfi', 'Óláfs'] },
  Olave: { nob: ['Olav', 'Olaf'], nno: ['Olav'], isl: ['Ólafur', 'Ólaf', 'Ólafi', 'Ólafs'], non: ['Óláfr', 'Óláf', 'Óláfi', 'Óláfs'] },
  Egil: { nob: ['Egil'], nno: ['Egil'], isl: ['Egill', 'Egil', 'Egli', 'Egils'], non: ['Egill', 'Egil', 'Egli', 'Egils'] },
  Njal: { nob: ['Njål', 'Njaal'], nno: ['Njål', 'Njaal'], isl: ['Njáll', 'Njál', 'Njáli', 'Njáls'], non: ['Njáll', 'Njál', 'Njáli', 'Njáls'] },
  Gunnar: { nob: ['Gunnar'], nno: ['Gunnar'], isl: ['Gunnar', 'Gunnari', 'Gunnars'], non: ['Gunnarr', 'Gunnar', 'Gunnari', 'Gunnars'] },
  Skallagrim: { nob: ['Skallagrim', 'Skalla-Grim'], nno: ['Skallagrim', 'Skalla-Grim'], isl: ['Skalla-Grímur', 'Skallagrímur', 'Skalla-Grím', 'Skallagrím', 'Skalla-Grími', 'Skallagrími', 'Skalla-Gríms', 'Skallagríms'], non: ['Skalla-Grímr', 'Skallagrímr', 'Skalla-Grím', 'Skalla-Grími', 'Skalla-Gríms'] },
  Kveldulf: { nob: ['Kveldulv', 'Kveld-Ulv'], nno: ['Kveldulv', 'Kveld-Ulv'], isl: ['Kveld-Úlfur', 'Kveldúlfur', 'Kveld-Úlf', 'Kveldúlf', 'Kveld-Úlfi', 'Kveldúlfi', 'Kveld-Úlfs', 'Kveldúlfs'], non: ['Kveld-Úlfr', 'Kveldúlfr', 'Kveld-Úlf', 'Kveld-Úlfi', 'Kveld-Úlfs'] },
  Thorolf: { nob: ['Torolv', 'Thorolv', 'Torolf'], nno: ['Torolv', 'Torolf'], isl: ['Þórólfur', 'Þórólf', 'Þórólfi', 'Þórólfs'], non: ['Þórólfr', 'Þórólf', 'Þórólfi', 'Þórólfs'] },
  Thorstein: { nob: ['Torstein', 'Thorstein'], nno: ['Torstein'], isl: ['Þorsteinn', 'Þorstein', 'Þorsteini', 'Þorsteins'], non: ['Þorsteinn', 'Þorstein', 'Þorsteini', 'Þorsteins'] },
  Thorir: { nob: ['Tore', 'Thore'], nno: ['Tore'], isl: ['Þórir', 'Þóri', 'Þóris'], non: ['Þórir', 'Þóri', 'Þóris'] },
  Thore: { nob: ['Tore', 'Thore'], nno: ['Tore'], isl: ['Þórir', 'Þóri', 'Þóris'], non: ['Þórir', 'Þóri', 'Þóris'] },
  Thord: { nob: ['Tord', 'Thord'], nno: ['Tord'], isl: ['Þórður', 'Þórð', 'Þórði', 'Þórðar'], non: ['Þórðr', 'Þórð', 'Þórði', 'Þórðar'] },
  Thorkel: { nob: ['Torkel', 'Torkjell'], nno: ['Torkjell', 'Torkel'], isl: ['Þorkell', 'Þorkel', 'Þorkeli', 'Þorkatli', 'Þorkels'], non: ['Þorkell', 'Þorkel', 'Þorkatli', 'Þorkels'] },
  Thorvald: { nob: ['Torvald', 'Thorvald'], nno: ['Torvald'], isl: ['Þorvaldur', 'Þorvald', 'Þorvaldi', 'Þorvalds'], non: ['Þorvaldr', 'Þorvald', 'Þorvaldi', 'Þorvalds'] },
  Thorfinn: { nob: ['Torfinn', 'Thorfinn'], nno: ['Torfinn'], isl: ['Þorfinnur', 'Þorfinn', 'Þorfinni', 'Þorfinns'], non: ['Þorfinnr', 'Þorfinn', 'Þorfinni', 'Þorfinns'] },
  Thorgrim: { nob: ['Torgrim', 'Thorgrim'], nno: ['Torgrim'], isl: ['Þorgrímur', 'Þorgrím', 'Þorgrími', 'Þorgríms'], non: ['Þorgrímr', 'Þorgrím', 'Þorgrími', 'Þorgríms'] },
  Thorleif: { nob: ['Torleiv', 'Torleif'], nno: ['Torleiv'], isl: ['Þorleifur', 'Þorleif', 'Þorleifi', 'Þorleifs'], non: ['Þorleifr', 'Þorleif', 'Þorleifi', 'Þorleifs'] },
  Thorbjorn: { nob: ['Torbjørn', 'Thorbjørn'], nno: ['Torbjørn'], isl: ['Þorbjörn', 'Þorbirni', 'Þorbjarnar'], non: ['Þorbjǫrn', 'Þorbjörn', 'Þorbirni', 'Þorbjarnar'] },
  Thorbiorn: { nob: ['Torbjørn', 'Thorbjørn'], nno: ['Torbjørn'], isl: ['Þorbjörn', 'Þorbirni', 'Þorbjarnar'], non: ['Þorbjǫrn', 'Þorbjörn', 'Þorbirni', 'Þorbjarnar'] },
  Thorgeir: { nob: ['Torgeir'], nno: ['Torgeir'], isl: ['Þorgeir', 'Þorgeiri', 'Þorgeirs'], non: ['Þorgeirr', 'Þorgeir', 'Þorgeiri', 'Þorgeirs'] },
  Thorbrand: { nob: ['Torbrand'], nno: ['Torbrand'], isl: ['Þorbrandur', 'Þorbrand', 'Þorbrandi', 'Þorbrands'], non: ['Þorbrandr', 'Þorbrand', 'Þorbrandi', 'Þorbrands'] },
  Thorarin: { nob: ['Torarin'], nno: ['Torarin'], isl: ['Þórarinn', 'Þórarin', 'Þórarni', 'Þórarins'], non: ['Þórarinn', 'Þórarin', 'Þórarni', 'Þórarins'] },
  Thurid: { nob: ['Turid'], nno: ['Turid'], isl: ['Þuríður', 'Þuríði', 'Þuríðar'], non: ['Þuríðr', 'Þuríði', 'Þuríðar'] },
  Thora: { nob: ['Tora', 'Thora'], nno: ['Tora'], isl: ['Þóra', 'Þóru'], non: ['Þóra', 'Þóru'] },
  Thrond: { nob: ['Trond'], nno: ['Trond'], isl: ['Þrándur', 'Þránd', 'Þrándi', 'Þrándar'], non: ['Þrándr', 'Þránd', 'Þrándi', 'Þrándar'] },
  Halfdan: { nob: ['Halvdan', 'Halfdan'], nno: ['Halvdan'], isl: ['Hálfdan', 'Hálfdani', 'Hálfdanar'], non: ['Hálfdan', 'Hálfdani', 'Hálfdanar'] },
  Sigurd: { nob: ['Sigurd'], nno: ['Sigurd'], isl: ['Sigurður', 'Sigurð', 'Sigurði', 'Sigurðar'], non: ['Sigurðr', 'Sigurð', 'Sigurði', 'Sigurðar'] },
  Sigmund: { nob: ['Sigmund'], nno: ['Sigmund'], isl: ['Sigmundur', 'Sigmund', 'Sigmundi', 'Sigmundar'], non: ['Sigmundr', 'Sigmund', 'Sigmundi', 'Sigmundar'] },
  Magnus: { nob: ['Magnus'], nno: ['Magnus'], isl: ['Magnús', 'Magnúsi', 'Magnúss', 'Magnúsar'], non: ['Magnús', 'Magnúsi', 'Magnúss'] },
  Svein: { nob: ['Svein', 'Svend'], nno: ['Svein'], isl: ['Sveinn', 'Svein', 'Sveini', 'Sveins'], non: ['Sveinn', 'Svein', 'Sveini', 'Sveins'] },
  Sweyn: { nob: ['Svein', 'Svend'], nno: ['Svein'], isl: ['Sveinn', 'Svein', 'Sveini', 'Sveins'], non: ['Sveinn', 'Svein', 'Sveini', 'Sveins'] },
  Canute: { nob: ['Knut', 'Knud'], nno: ['Knut'], isl: ['Knútur', 'Knút', 'Knúti', 'Knúts'], non: ['Knútr', 'Knút', 'Knúti', 'Knúts'] },
  Gunnhilda: { nob: ['Gunnhild', 'Gunhild'], nno: ['Gunnhild'], isl: ['Gunnhildur', 'Gunnhildi', 'Gunnhildar'], non: ['Gunnhildr', 'Gunnhildi', 'Gunnhildar'] },
  Gunnhild: { nob: ['Gunnhild', 'Gunhild'], nno: ['Gunnhild'], isl: ['Gunnhildur', 'Gunnhildi', 'Gunnhildar'], non: ['Gunnhildr', 'Gunnhildi', 'Gunnhildar'] },
  Gudrid: { nob: ['Gudrid'], nno: ['Gudrid'], isl: ['Guðríður', 'Guðríði', 'Guðríðar'], non: ['Guðríðr', 'Guðríði', 'Guðríðar'] },
  Gudrun: { nob: ['Gudrun'], nno: ['Gudrun'], isl: ['Guðrún', 'Guðrúnu', 'Guðrúnar'], non: ['Guðrún', 'Guðrúnu', 'Guðrúnar'] },
  Bjorn: { nob: ['Bjørn'], nno: ['Bjørn'], isl: ['Björn', 'Birni', 'Bjarnar'], non: ['Bjǫrn', 'Björn', 'Birni', 'Bjarnar'] },
  Biorn: { nob: ['Bjørn'], nno: ['Bjørn'], isl: ['Björn', 'Birni', 'Bjarnar'], non: ['Bjǫrn', 'Björn', 'Birni', 'Bjarnar'] },
  Arinbjorn: { nob: ['Arinbjørn'], nno: ['Arinbjørn'], isl: ['Arinbjörn', 'Arinbirni', 'Arinbjarnar'], non: ['Arinbjǫrn', 'Arinbjörn', 'Arinbirni', 'Arinbjarnar'] },
  Grim: { nob: ['Grim'], nno: ['Grim'], isl: ['Grímur', 'Grím', 'Grími', 'Gríms'], non: ['Grímr', 'Grím', 'Grími', 'Gríms'] },
  Ulf: { nob: ['Ulv', 'Ulf'], nno: ['Ulv'], isl: ['Úlfur', 'Úlf', 'Úlfi', 'Úlfs'], non: ['Úlfr', 'Úlf', 'Úlfi', 'Úlfs'] },
  Ketil: { nob: ['Kjetil', 'Ketil'], nno: ['Kjetil', 'Ketil'], isl: ['Ketill', 'Ketil', 'Katli', 'Ketils'], non: ['Ketill', 'Ketil', 'Katli', 'Ketils'] },
  Arnkel: { nob: ['Arnkjell', 'Arnkel'], nno: ['Arnkjell'], isl: ['Arnkell', 'Arnkel', 'Arnkeli', 'Arnkels'], non: ['Arnkell', 'Arnkel', 'Arnkels'] },
  Snorri: { nob: ['Snorre'], nno: ['Snorre'], isl: ['Snorri', 'Snorra'], non: ['Snorri', 'Snorra'] },
  Odd: { nob: ['Odd'], nno: ['Odd'], isl: ['Oddur', 'Odd', 'Oddi', 'Odds'], non: ['Oddr', 'Odd', 'Oddi', 'Odds'] },
  Ufeig: { nob: ['Ofeig', 'Ufeig'], nno: ['Ofeig'], isl: ['Ófeigur', 'Ófeig', 'Ófeigi', 'Ófeigs'], non: ['Ófeigr', 'Ófeig', 'Ófeigi', 'Ófeigs'] },
  Leif: { nob: ['Leiv', 'Leif'], nno: ['Leiv'], isl: ['Leifur', 'Leif', 'Leifi', 'Leifs'], non: ['Leifr', 'Leif', 'Leifi', 'Leifs'] },
  Helgi: { nob: ['Helge'], nno: ['Helge'], isl: ['Helgi', 'Helga'], non: ['Helgi', 'Helga'] },
  Bard: { nob: ['Bård', 'Baard'], nno: ['Bård'], isl: ['Bárður', 'Bárð', 'Bárði', 'Bárðar'], non: ['Bárðr', 'Bárð', 'Bárði', 'Bárðar'] },
  Gisli: { nob: ['Gisle'], nno: ['Gisle'], isl: ['Gísli', 'Gísla'], non: ['Gísli', 'Gísla'] },
  Kari: { nob: ['Kåre', 'Kaare'], nno: ['Kåre'], isl: ['Kári', 'Kára'], non: ['Kári', 'Kára'] },
  Flosi: { nob: ['Flose'], nno: ['Flose'], isl: ['Flosi', 'Flosa'], non: ['Flosi', 'Flosa'] },
  Bolli: { nob: ['Bolle'], nno: ['Bolle'], isl: ['Bolli', 'Bolla'], non: ['Bolli', 'Bolla'] },
  Kjartan: { nob: ['Kjartan'], nno: ['Kjartan'], isl: ['Kjartan', 'Kjartani', 'Kjartans'], non: ['Kjartan', 'Kjartani', 'Kjartans'] },
  Skarphedin: { nob: ['Skarphedin'], nno: ['Skarphedin'], isl: ['Skarpheðinn', 'Skarpheðin', 'Skarpheðni', 'Skarpheðins'], non: ['Skarpheðinn', 'Skarpheðin', 'Skarpheðni', 'Skarpheðins'] },
  Bergthora: { nob: ['Bergtora'], nno: ['Bergtora'], isl: ['Bergþóra', 'Bergþóru'], non: ['Bergþóra', 'Bergþóru'] },
  Hallgerd: { nob: ['Hallgerd'], nno: ['Hallgerd'], isl: ['Hallgerður', 'Hallgerði', 'Hallgerðar'], non: ['Hallgerðr', 'Hallgerði', 'Hallgerðar'] },
  Freydis: { nob: ['Frøydis'], nno: ['Frøydis'], isl: ['Freydís', 'Freydísi', 'Freydísar'], non: ['Freydís', 'Freydísi', 'Freydísar'] },
  Steinthor: { nob: ['Steintor'], nno: ['Steintor'], isl: ['Steinþór', 'Steinþóri', 'Steinþórs'], non: ['Steinþórr', 'Steinþór', 'Steinþóri', 'Steinþórs'] },
  Stir: { nob: ['Styr'], nno: ['Styr'], isl: ['Styr', 'Styrs'], non: ['Styrr', 'Styr', 'Styrs'] },
  Vermund: { nob: ['Vermund'], nno: ['Vermund'], isl: ['Vermundur', 'Vermund', 'Vermundi', 'Vermundar'], non: ['Vermundr', 'Vermund', 'Vermundi', 'Vermundar'] },
  Breste: { nob: ['Breste'], nno: ['Breste'], isl: ['Brestir', 'Bresti', 'Brestis'], non: ['Brestir', 'Bresti', 'Brestis'] },
  Beine: { nob: ['Beine'], nno: ['Beine'], isl: ['Beinir', 'Beini', 'Beinis'], non: ['Beinir', 'Beini', 'Beinis'] },
  Hafgrim: { nob: ['Havgrim'], nno: ['Havgrim'], isl: ['Hafgrímur', 'Hafgrím', 'Hafgrími', 'Hafgríms'], non: ['Hafgrímr', 'Hafgrím', 'Hafgrími', 'Hafgríms'] },
  // Common saga places by English name
  Norway: { nob: ['Norge', 'Noreg'], nno: ['Noreg', 'Norge'], isl: ['Noregur', 'Noreg', 'Noregi', 'Noregs'], non: ['Noregr', 'Noreg', 'Noregi', 'Noregs', 'Nóregr', 'Nóreg', 'Nóregi', 'Nóregs'] },
  Iceland: { nob: ['Island'], nno: ['Island'], isl: ['Ísland', 'Íslandi', 'Íslands'], non: ['Ísland', 'Íslandi', 'Íslands', 'Íslandz'] },
  Greenland: { nob: ['Grønland'], nno: ['Grønland'], isl: ['Grænland', 'Grænlandi', 'Grænlands'], non: ['Grænland', 'Grænlandi', 'Grænlands', 'Grœnland', 'Grœnlandi'] },
  Denmark: { nob: ['Danmark'], nno: ['Danmark'], isl: ['Danmörk', 'Danmerkur'], non: ['Danmörk', 'Danmǫrk', 'Danmerkr', 'Danmerkur'] },
  Sweden: { nob: ['Sverige', 'Svitjod'], nno: ['Sverige', 'Sverike', 'Svitjod'], isl: ['Svíþjóð', 'Svíþjóðu', 'Svíþjóðar'], non: ['Svíþjóð', 'Svíþjóðu', 'Svíþjóðar'] },
  England: { nob: ['England'], nno: ['England'], isl: ['England', 'Englandi', 'Englands'], non: ['England', 'Englandi', 'Englands'] },
  Scotland: { nob: ['Skottland', 'Skotland'], nno: ['Skottland', 'Skotland'], isl: ['Skotland', 'Skotlandi', 'Skotlands'], non: ['Skotland', 'Skotlandi', 'Skotlands'] },
  Ireland: { nob: ['Irland'], nno: ['Irland'], isl: ['Írland', 'Írlandi', 'Írlands'], non: ['Írland', 'Írlandi', 'Írlands'] },
  Vinland: { nob: ['Vinland', 'Vínland'], nno: ['Vinland', 'Vínland'], isl: ['Vínland', 'Vínlandi', 'Vínlands'], non: ['Vínland', 'Vínlandi', 'Vínlands'] },
  Orkney: { nob: ['Orknøyene', 'Orknøerne'], nno: ['Orknøyane', 'Orknøyene'], isl: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'], non: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'] },
  Orkneys: { nob: ['Orknøyene', 'Orknøerne'], nno: ['Orknøyane', 'Orknøyene'], isl: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'], non: ['Orkneyjar', 'Orkneyjum', 'Orkneyja'] },
  Shetland: { nob: ['Hjaltland', 'Shetland'], nno: ['Hjaltland', 'Shetland'], isl: ['Hjaltland', 'Hjaltlandi', 'Hjaltlands'], non: ['Hjaltland', 'Hjaltlandi', 'Hjaltlands'] },
  Hebrides: { nob: ['Suderøyene', 'Suderøerne', 'Hebridene'], nno: ['Suderøyane', 'Hebridane'], isl: ['Suðureyjar', 'Suðureyjum', 'Suðreyjar'], non: ['Suðreyjar', 'Suðreyjum', 'Suðreyja'] },
  Hafrsfjord: { nob: ['Hafrsfjord', 'Hafrsfjorden', 'Hafsfjord', 'Hafsfjorden'], nno: ['Hafrsfjord', 'Havrsfjorden'], isl: ['Hafrsfjörður', 'Hafrsfjörð', 'Hafrsfirði', 'Hafrsfjarðar'], non: ['Hafrsfjörðr', 'Hafrsfjǫrðr', 'Hafrsfirði', 'Hafrsfjarðar'] },
  Trondhjem: { nob: ['Trondhjem', 'Trondheim', 'Trøndelag'], nno: ['Trondheim', 'Trøndelag'], isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims'], non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims'] },
  Throndheim: { nob: ['Trondhjem', 'Trondheim', 'Trøndelag'], nno: ['Trondheim', 'Trøndelag'], isl: ['Þrándheimur', 'Þrándheim', 'Þrándheimi', 'Þrándheims'], non: ['Þrándheimr', 'Þrándheim', 'Þrándheimi', 'Þrándheims'] },
  Nidaros: { nob: ['Nidaros'], nno: ['Nidaros'], isl: ['Niðarós', 'Niðarósi'], non: ['Niðaróss', 'Niðarós', 'Niðarósi'] },
  Viken: { nob: ['Viken', 'Vika'], nno: ['Vika', 'Viki', 'Viken'], isl: ['Víkin', 'Víkinni', 'Vík'], non: ['Víkin', 'Víkinni', 'Vík'] },
  Hordaland: { nob: ['Hordaland'], nno: ['Hordaland'], isl: ['Hörðaland', 'Hörðalandi', 'Hörðalands'], non: ['Hörðaland', 'Hǫrðaland', 'Hörðalandi', 'Hǫrðalandi'] },
  Rogaland: { nob: ['Rogaland'], nno: ['Rogaland'], isl: ['Rogaland', 'Rogalandi', 'Rogalands'], non: ['Rogaland', 'Rogalandi', 'Rogalands'] },
  Agder: { nob: ['Agder'], nno: ['Agder', 'Agdir'], isl: ['Agðir', 'Ögðum'], non: ['Agðir', 'Ǫgðum', 'Ögðum'] },
  Halogaland: { nob: ['Hålogaland', 'Haalogaland', 'Halogaland'], nno: ['Hålogaland', 'Haalogaland'], isl: ['Hálogaland', 'Hálogalandi', 'Hálogalands'], non: ['Hálogaland', 'Hálogalandi', 'Hálogalands'] },
  Gardarike: { nob: ['Gardarike'], nno: ['Gardarike'], isl: ['Garðaríki', 'Garðaríkis'], non: ['Garðaríki', 'Garðaríkis'] },
  Miklagard: { nob: ['Miklagard', 'Konstantinopel'], nno: ['Miklagard', 'Konstantinopel'], isl: ['Mikligarður', 'Miklagarð', 'Miklagarði'], non: ['Miklagarðr', 'Miklagarð', 'Miklagarði'] },
  // Eddic aliases for Bellows/Anderson English spellings
  Thorr: { nob: ['Tor', 'Tors'], nno: ['Tor', 'Tors'], isl: ['Þór', 'Þórr', 'Þóri', 'Þórs'], non: ['Þórr', 'Þór', 'Þóri', 'Þórs'] },
  Othin: { nob: ['Odin', 'Odins'], nno: ['Odin', 'Odins'], isl: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'], non: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'] },
  Othinn: { nob: ['Odin', 'Odins'], nno: ['Odin', 'Odins'], isl: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'], non: ['Óðinn', 'Óðin', 'Óðni', 'Óðins'] },
  Freya: { nob: ['Frøya', 'Frøyas', 'Freja'], nno: ['Frøya', 'Frøyas'], isl: ['Freyja', 'Freyju'], non: ['Freyja', 'Freyju'] },
  Frey: { nob: ['Frøy', 'Frøys', 'Frej'], nno: ['Frøy', 'Frøys'], isl: ['Freyr', 'Frey', 'Freys'], non: ['Freyr', 'Frey', 'Freys'] },
  Balder: { nob: ['Balder', 'Balders'], nno: ['Balder', 'Balders'], isl: ['Baldur', 'Baldri', 'Baldurs'], non: ['Baldr', 'Baldri', 'Baldrs'] },
  Heimdallr: { nob: ['Heimdall', 'Heimdalls', 'Heimdal'], nno: ['Heimdall', 'Heimdalls'], isl: ['Heimdallur', 'Heimdall', 'Heimdalli', 'Heimdalls'], non: ['Heimdallr', 'Heimdall', 'Heimdalli', 'Heimdalls'] },
  Tyr: { nob: ['Tyr', 'Tyrs', 'Ty'], nno: ['Tyr', 'Tyrs', 'Ty'], isl: ['Týr', 'Tý', 'Týs'], non: ['Týr', 'Tý', 'Týs'] },
  Njord: { nob: ['Njord', 'Njords'], nno: ['Njord', 'Njords'], isl: ['Njörður', 'Njörð', 'Nirði', 'Njarðar'], non: ['Njǫrðr', 'Njörðr', 'Njǫrð', 'Nirði', 'Njarðar'] },
  Skadi: { nob: ['Skade', 'Skades'], nno: ['Skade', 'Skades'], isl: ['Skaði', 'Skaða'], non: ['Skaði', 'Skaða'] },
  Idun: { nob: ['Idunn', 'Idun', 'Iduns'], nno: ['Idunn', 'Idun'], isl: ['Iðunn', 'Iðunni', 'Iðunnar'], non: ['Iðunn', 'Iðunni', 'Iðunnar'] },
  Idunn: { nob: ['Idunn', 'Idun', 'Iduns'], nno: ['Idunn', 'Idun'], isl: ['Iðunn', 'Iðunni', 'Iðunnar'], non: ['Iðunn', 'Iðunni', 'Iðunnar'] },
  Valhall: { nob: ['Valhall', 'Valhal'], nno: ['Valhall'], isl: ['Valhöll', 'Valhöllu', 'Valhallar'], non: ['Valhǫll', 'Valhöll', 'Valhǫllu', 'Valhallar'] },
  Jotunheim: { nob: ['Jotunheim', 'Jotunheimen'], nno: ['Jotunheim', 'Jotunheimen'], isl: ['Jötunheimar', 'Jötunheimur', 'Jötunheimum'], non: ['Jǫtunheimr', 'Jötunheimr', 'Jǫtunheimar', 'Jǫtunheimum'] },
  Bifrost: { nob: ['Bivrost', 'Bifrost'], nno: ['Bivrost', 'Bifrost'], isl: ['Bifröst', 'Bifrastar'], non: ['Bifrǫst', 'Bifröst', 'Bifrastar'] },
  Sigurth: { nob: ['Sigurd Fåvnesbane', 'Sigurd Favnesbane'], nno: ['Sigurd Fåvnesbane', 'Sigurd Favnesbane'], isl: ['Sigurður Fáfnisbani', 'Sigurð Fáfnisbana'], non: ['Sigurðr Fáfnisbani', 'Sigurð Fáfnisbana'] },
  Brynhild: { nob: ['Brynhild', 'Brynhilds'], nno: ['Brynhild', 'Brynhilds'], isl: ['Brynhildur', 'Brynhildi', 'Brynhildar'], non: ['Brynhildr', 'Brynhildi', 'Brynhildar'] },
  Guthrun: { nob: ['Gudrun'], nno: ['Gudrun'], isl: ['Guðrún', 'Guðrúnu', 'Guðrúnar'], non: ['Guðrún', 'Guðrúnu', 'Guðrúnar'] },
})

// ---- CLI args & cache ----

function parseArgs(argv) {
  const args = { cache: null, out: DEFAULT_OUT_PATH }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--cache' && argv[i + 1]) args.cache = argv[++i]
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i]
  }
  return args
}

class JsonlCache {
  constructor(filePath) {
    this.filePath = filePath
    this.map = new Map()
    if (filePath && fs.existsSync(filePath)) {
      for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const [k, v] = JSON.parse(line)
          this.map.set(k, v)
        } catch { /* ignore truncated line */ }
      }
    }
  }
  has(key) { return this.map.has(key) }
  get(key) { return this.map.get(key) }
  set(key, value) {
    this.map.set(key, value)
    if (this.filePath) {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.appendFileSync(this.filePath, `${JSON.stringify([key, value])}\n`)
    }
  }
}

// ---- Polite HTTP client for enwiki & Wikidata ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const BUSY_ERRORS = new Set(['maxlag', 'ratelimited', 'internal_api_error_DBQueryTimeoutError'])

async function fetchJsonWithRetry(url, pauseMs = 180) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url, { headers: { 'user-agent': USER_AGENT } })
    const backoff = Math.min(60, 4 * 2 ** Math.min(attempt, 4))
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after')) || backoff
      process.stderr.write(`  [http] ${response.status}, sleeping ${retryAfter}s...\n`)
      await sleep(retryAfter * 1000)
      continue
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status}: ${body.slice(0, 200)}`)
    }
    const data = await response.json()
    if (data?.error && BUSY_ERRORS.has(data.error.code)) {
      process.stderr.write(`  [wikidata] API busy (${data.error.code}), sleeping ${backoff}s...\n`)
      await sleep(backoff * 1000)
      continue
    }
    if (data?.error) throw new Error(`Wikidata API error: ${data.error.code} ${data.error.info ?? ''}`)
    await sleep(pauseMs)
    return data
  }
  throw new Error(`Request failed after retries: ${url}`)
}

async function resolveWikipediaTitlesToQids(titles, cache) {
  const result = new Map()
  const missing = []
  for (const title of [...new Set(titles)].filter(Boolean)) {
    const key = `wp:${title}`
    if (cache.has(key)) {
      const qid = cache.get(key)
      if (qid) result.set(title, qid)
    } else {
      missing.push(title)
    }
  }
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageprops&ppprop=wikibase_item&titles=${encodeURIComponent(batch.join('|'))}`
    const data = await fetchJsonWithRetry(url, 180)
    const normalizedMap = new Map((data.query?.normalized ?? []).map((x) => [x.from, x.to]))
    const redirectMap = new Map((data.query?.redirects ?? []).map((x) => [x.from, x.to]))
    const qidByFinalTitle = new Map()
    for (const page of Object.values(data.query?.pages ?? {})) {
      if (page?.title && page?.pageprops?.wikibase_item) {
        qidByFinalTitle.set(page.title, page.pageprops.wikibase_item)
      }
    }
    for (const title of batch) {
      let current = normalizedMap.get(title) ?? title.replace(/_/gu, ' ')
      for (let hops = 0; hops < 4 && redirectMap.has(current); hops += 1) {
        current = redirectMap.get(current)
      }
      const qid = qidByFinalTitle.get(current) ?? null
      cache.set(`wp:${title}`, qid)
      if (qid) result.set(title, qid)
    }
  }
  return result
}

async function fetchWikidataEntities(qids, cache) {
  const unique = [...new Set(qids)].filter((id) => /^Q\d+$/u.test(id)).sort()
  const missing = unique.filter((id) => !cache.has(`wd:${id}`))
  process.stderr.write(`[wikidata] Fetching labels/aliases for ${missing.length} uncached QIDs (${unique.length} total)...\n`)
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&maxlag=5&props=labels|aliases|claims&languages=${WIKIDATA_LANGS.join('|')}&ids=${batch.join('|')}`
    const data = await fetchJsonWithRetry(url, 200)
    for (const id of batch) {
      const entity = data.entities?.[id]
      if (!entity || entity.missing !== undefined) {
        cache.set(`wd:${id}`, null)
        continue
      }
      const classes = (entity.claims?.P31 ?? []).map((cl) => cl.mainsnak?.datavalue?.value?.id).filter(Boolean)
      const labels = {}
      for (const [lang, obj] of Object.entries(entity.labels ?? {})) {
        if (obj?.value) labels[lang] = obj.value
      }
      const aliases = {}
      for (const [lang, list] of Object.entries(entity.aliases ?? {})) {
        const vals = (list ?? []).map((item) => item?.value).filter(Boolean)
        if (vals.length > 0) aliases[lang] = vals
      }
      cache.set(`wd:${id}`, { qid: id, classes, labels, aliases })
    }
    if ((i + 50) % 200 === 0 || i + 50 >= missing.length) {
      process.stderr.write(`  fetched ${Math.min(i + 50, missing.length)} / ${missing.length}\n`)
    }
  }
  const out = new Map()
  for (const id of unique) {
    const rec = cache.get(`wd:${id}`)
    if (rec) out.set(id, rec)
  }
  return out
}

// ---- Proper-name cleaning (strictly CC0 proper names only, zero prose/bureaucratic noise) ----

const BUREAUCRATIC_NOISE_RE = /^(?:Kongeriket|Konungariket|Republikken|Fyrstedømmet|Hertugdømmet|Kingdom of|Republic of|County of|Duchy of|Municipality of|List of|Slaget ved|Battle of|Tordenguden|Guden|Gudinna|Gudinnen)\s+/iu
const DESCRIPTIVE_TAIL_RE = /\s+(?:med\s+hammeren|med\s+hammaren|of\s+the\s+Norse)$/iu
const BUREAUCRATIC_SUFFIX_RE = /\s+(?:fylke|kommune|herred|amt|län|kommun|region|municipality|county|province)$/iu
const REGNAL_OF_REALM_RE = /\s+(?:av|af|i|of|de|von)\s+(?:Norge|Noreg|Danmark|Sverige|Island|England|Skottland|Skotland|Irland|Norway|Denmark|Sweden|Iceland|England|Scotland|Ireland|Suède|Norvège|Danemark)$/iu
const ROMAN_NUMERAL_ONLY_TAIL_RE = /\s+[IVX]{1,4}$/u

function cleanWikidataForm(raw, { kind, isMultiWordPerson, fromWikidata = false }) {
  if (typeof raw !== 'string') return null
  let value = raw.trim().replace(/\s+/gu, ' ')
  if (!value) return null
  // Reject parenthetical disambiguations, slashes, digits, quotes, or sentence punctuation.
  if (/[()[\]{}/\\0-9.,;:!?«»"]/u.test(value)) return null
  if (BUREAUCRATIC_NOISE_RE.test(value)) return null
  if (DESCRIPTIVE_TAIL_RE.test(value)) return null
  if (REGNAL_OF_REALM_RE.test(value)) return null
  if (fromWikidata && !/^\p{Lu}/u.test(value)) return null
  if (kind === 'place') value = value.replace(BUREAUCRATIC_SUFFIX_RE, '').trim()
  if (kind === 'person' && ROMAN_NUMERAL_ONLY_TAIL_RE.test(value)) return null
  if (value.length < 3 || value.length > 48) return null
  const words = value.split(/\s+/u)
  if (words.length > 5) return null
  if (!isNameForm(value)) return null
  const lower = value.toLowerCase()
  if (PURE_GENERIC_BLOCKLIST.has(lower)) return null
  // For multi-word historical rulers/persons, never let a bare ambiguous given name leak into `byQid`.
  if (kind === 'person' && isMultiWordPerson && words.length === 1 && SHARED_BARE_GIVEN_NAMES.has(lower)) {
    return null
  }
  return value
}

function addCleanForm(bucket, lang, form, { kind, isMultiWordPerson, expandDeclensions = true, fromWikidata = false }) {
  const cleaned = cleanWikidataForm(form, { kind, isMultiWordPerson, fromWikidata })
  if (!cleaned) return
  if (!bucket[lang]) bucket[lang] = new Set()
  bucket[lang].add(cleaned)
  if (expandDeclensions && lang !== 'eng') {
    for (const declined of declineNorseProperName(cleaned, lang, kind)) {
      const checked = cleanWikidataForm(declined, { kind, isMultiWordPerson, fromWikidata })
      if (checked) bucket[lang].add(checked)
    }
  } else if (lang !== 'eng') {
    for (const variant of norseOrthographicVariants(cleaned, lang)) {
      const checked = cleanWikidataForm(variant, { kind, isMultiWordPerson, fromWikidata })
      if (checked) bucket[lang].add(checked)
    }
  }
}

function finalizeLangBucket(bucket) {
  const out = {}
  for (const lang of TARGET_LANGUAGES) {
    if (!bucket[lang] || bucket[lang].size === 0) continue
    out[lang] = [...bucket[lang]].sort((a, b) => b.length - a.length || a.localeCompare(b))
  }
  return out
}

// ---- Collect QIDs from all canonical local Minnex Study sources ----

function collectLocalQidCatalog() {
  const catalog = new Map() // qid -> { kind, label, sources: Set<string> }
  const register = (qid, kind, label, source) => {
    if (!qid || !/^Q\d+$/u.test(qid)) return
    const existing = catalog.get(qid)
    if (!existing) {
      catalog.set(qid, { kind, label: label ?? '', sources: new Set([source]) })
    } else {
      existing.sources.add(source)
      if (!existing.label && label) existing.label = label
      if (existing.kind === 'other' && kind !== 'other') existing.kind = kind
    }
  }

  // 1. Heimskringla people & places
  for (const p of HEIMSKRINGLA_PEOPLE) register(p.qid, 'person', p.label, 'heimskringla')
  for (const p of HEIMSKRINGLA_PLACES) register(p.qid, 'place', p.label, 'heimskringla')

  // 2. All Norse/Viking saga packs in reviewed-sources/work-names/
  if (fs.existsSync(WORK_NAMES_DIR)) {
    for (const file of fs.readdirSync(WORK_NAMES_DIR).sort()) {
      if (!file.endsWith('.names.json')) continue
      if (!/(?:-saga|heimskringla)\.names\.json$/u.test(file)) continue
      const pack = JSON.parse(fs.readFileSync(path.join(WORK_NAMES_DIR, file), 'utf8'))
      const lists = [
        ['people', 'person'],
        ['places', 'place'],
        ['events', 'event'],
        ['groups', 'group'],
      ]
      for (const [list, kind] of lists) {
        for (const entry of pack[list] ?? []) {
          if (entry.identity?.qid) register(entry.identity.qid, kind, entry.label, `saga:${pack.workId}`)
        }
      }
    }
  }

  // 3. REVIEWED_BOOK_PERSON_ITEMS & CORRECTIONS for sagas
  for (const map of [REVIEWED_BOOK_PERSON_ITEMS, REVIEWED_BOOK_PERSON_CORRECTIONS]) {
    for (const [nodeId, qid] of Object.entries(map)) {
      if (!/-saga:/u.test(nodeId)) continue
      register(qid, 'person', '', 'lineage-people')
    }
  }

  // 4. Viking-Age / Medieval Nordic figures from wikidata-lineage-*.json.gz
  if (fs.existsSync(LINEAGE_DIR)) {
    const lineageFiles = fs.readdirSync(LINEAGE_DIR).filter((f) => /^wikidata-lineage-.*\.json\.gz$/u.test(f)).sort()
    const latest = lineageFiles.at(-1)
    if (latest) {
      const lineage = JSON.parse(gunzipSync(fs.readFileSync(path.join(LINEAGE_DIR, latest))).toString('utf8'))
      const nordicRealms = new Set(['Q20', 'Q34', 'Q35', 'Q189', 'Q2196956', 'Q2460755', 'Q756617', 'Q62389', 'Q3281269', 'Q62567', 'Q62651'])
      const nordicOffices = new Set(['Q1294765', 'Q18341329', 'Q1268572', 'Q97945084', 'Q66428194', 'Q106977627', 'Q65934921'])
      const nordicHouses = new Set(['Q1064630', 'Q1075161', 'Q1518738', 'Q15715740', 'Q2628452', 'Q29239', 'Q2977246', 'Q4582435', 'Q5561996', 'Q913138'])
      const tenuredPeople = new Set()
      for (const tenure of lineage.tenures ?? []) {
        if (!nordicOffices.has(tenure.office) && !nordicRealms.has(tenure.realm)) continue
        const start = tenure.start?.year ?? null
        const end = tenure.end?.year ?? null
        if ((start === null || start <= 1350) && (end === null || end <= 1350)) {
          tenuredPeople.add(tenure.person)
        }
      }
      for (const [qid, person] of Object.entries(lineage.people ?? {})) {
        const born = person.born?.year ?? null
        const died = person.died?.year ?? null
        if ((born !== null && born > 1350) || (died !== null && died > 1380)) continue
        const inHouse = (person.houses ?? []).some((h) => nordicHouses.has(h))
        const inRealm = (person.citizenOf ?? []).some((r) => nordicRealms.has(r))
        if (inHouse || inRealm || tenuredPeople.has(qid)) {
          register(qid, 'person', person.label, 'lineage')
        }
      }
    }
  }

  // 5. Ensure every curated QID is included
  for (const qid of Object.keys(CURATED_BY_QID)) {
    const isPlace = HEIMSKRINGLA_PLACES.some((p) => p.qid === qid) || ['Q179876', 'Q230791', 'Q22890', 'Q3740828', 'Q4148644', 'Q192823', 'Q157070', 'Q1415162'].includes(qid)
    register(qid, isPlace ? 'place' : 'person', '', 'curated')
  }

  return catalog
}

// ---- Main build pipeline ----

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cache = new JsonlCache(args.cache)

  const catalog = collectLocalQidCatalog()
  process.stderr.write(`[local] Collected ${catalog.size} canonical QIDs from Heimskringla, sagas, and lineage.\n`)

  // Resolve core Eddic gods, heroes, realms & Viking places dynamically via enwiki `pageprops`
  const enwikiList = [
    ...CORE_EDDIC_GODS_ENWIKI,
    ...CORE_EDDIC_PLACES_ENWIKI,
    ...CORE_SAGA_HEROES_ENWIKI,
    ...CORE_VIKING_PLACES_ENWIKI,
  ]
  const resolvedWp = await resolveWikipediaTitlesToQids(enwikiList.map(([title]) => title), cache)
  const titleByQid = new Map()
  for (const [title, kind] of enwikiList) {
    const qid = resolvedWp.get(title)
    if (!qid) {
      process.stderr.write(`  [warn] Unresolved Wikipedia title: ${title}\n`)
      continue
    }
    titleByQid.set(qid, title)
    if (!catalog.has(qid)) {
      catalog.set(qid, { kind, label: title.replace(/\s*\([^)]+\)$/u, ''), sources: new Set(['edda-norse-core']) })
    } else {
      catalog.get(qid).sources.add('edda-norse-core')
    }
  }
  process.stderr.write(`[total] Fetching Wikidata CC0 labels & aliases for ${catalog.size} QIDs...\n`)

  const wdEntities = await fetchWikidataEntities([...catalog.keys()], cache)

  const byQid = {}
  const byEntity = {}
  const byName = {}
  const perLanguage = Object.fromEntries(TARGET_LANGUAGES.map((l) => [l, 0]))
  let totalForms = 0

  // 1. Build `byQid`
  for (const [qid, meta] of [...catalog.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const wd = wdEntities.get(qid)
    if (wd && wd.classes.some((cls) => FORBIDDEN_P31.has(cls))) continue
    const enLabel = meta.label || wd?.labels?.en || ''
    const isMultiWordPerson = meta.kind === 'person' && /\s/u.test(enLabel.trim())
    const bucket = {}

    if (wd) {
      for (const [targetLang, wdLangs] of Object.entries(WD_TO_TARGET)) {
        for (const wdLang of wdLangs) {
          if (wd.labels[wdLang]) {
            addCleanForm(bucket, targetLang, wd.labels[wdLang], {
              kind: meta.kind,
              isMultiWordPerson,
              expandDeclensions: targetLang !== 'eng',
              fromWikidata: true,
            })
          }
          for (const alias of wd.aliases[wdLang] ?? []) {
            addCleanForm(bucket, targetLang, alias, {
              kind: meta.kind,
              isMultiWordPerson,
              expandDeclensions: targetLang !== 'eng',
              fromWikidata: true,
            })
          }
        }
      }
    }

    // Merge curated historical/orthographic overrides for this QID
    const curatedQid = CURATED_BY_QID[qid]
    if (curatedQid) {
      for (const [lang, list] of Object.entries(curatedQid)) {
        for (const form of list) {
          addCleanForm(bucket, lang, form, {
            kind: meta.kind,
            isMultiWordPerson,
            expandDeclensions: lang === 'nob' || lang === 'nno',
          })
        }
      }
    }

    // Merge curated Eddic/hero overrides if this QID came from an Eddic/hero Wikipedia title
    const wpTitle = titleByQid.get(qid)
    if (wpTitle && CURATED_EDDIC_AND_HERO_BY_TITLE[wpTitle]) {
      for (const [lang, list] of Object.entries(CURATED_EDDIC_AND_HERO_BY_TITLE[wpTitle])) {
        for (const form of list) {
          addCleanForm(bucket, lang, form, {
            kind: meta.kind,
            isMultiWordPerson,
            expandDeclensions: lang === 'nob' || lang === 'nno',
          })
        }
      }
    }

    const finalized = finalizeLangBucket(bucket)
    const hasNordic = ['nob', 'nno', 'isl', 'non'].some((l) => (finalized[l]?.length ?? 0) > 0)
    if (!hasNordic) continue
    byQid[qid] = finalized
    for (const lang of TARGET_LANGUAGES) {
      if (finalized[lang]?.length > 0) {
        perLanguage[lang] += 1
        totalForms += finalized[lang].length
      }
    }
  }

  // 2. Build `byEntity` (work-scoped overrides & unlinked saga entities)
  for (const [entityKey, langMap] of Object.entries(CURATED_BY_ENTITY).sort((a, b) => a[0].localeCompare(b[0]))) {
    const isPlace = /trondheim|trondelag|halogaland|borgar-firth|the-firths|holyfell|broadfirth|frodis-water|ere|færeys|eastrey|streamsey|southrey|scufey|thorshaven|the-wick|throndham|holmgard|vinland|markland|helluland|brattahlid|midfirth|althing/u.test(entityKey)
    const kind = isPlace ? 'place' : 'person'
    const bucket = {}
    for (const [lang, list] of Object.entries(langMap)) {
      for (const form of list) {
        addCleanForm(bucket, lang, form, {
          kind,
          isMultiWordPerson: false,
          expandDeclensions: lang === 'nob' || lang === 'nno',
        })
      }
    }
    const finalized = finalizeLangBucket(bucket)
    if (Object.keys(finalized).length > 0) {
      byEntity[entityKey] = finalized
      for (const lang of TARGET_LANGUAGES) totalForms += finalized[lang]?.length ?? 0
    }
  }

  // 3. Build `byName` (core single-word Norse names, Eddic gods/worlds, and canonical places)
  const addByNameEntry = (canonicalName, langMap, kind) => {
    if (!byName[canonicalName]) byName[canonicalName] = {}
    const bucket = {}
    for (const [lang, existing] of Object.entries(byName[canonicalName])) {
      bucket[lang] = new Set(existing)
    }
    for (const [lang, list] of Object.entries(langMap)) {
      if (lang === 'eng') continue
      for (const form of list) {
        addCleanForm(bucket, lang, form, {
          kind,
          isMultiWordPerson: false,
          expandDeclensions: lang === 'nob' || lang === 'nno',
        })
      }
    }
    const finalized = finalizeLangBucket(bucket)
    if (Object.keys(finalized).length > 0) byName[canonicalName] = finalized
  }

  for (const [name, langMap] of Object.entries(CURATED_BY_NAME)) {
    const isPlace = ['Norway', 'Iceland', 'Greenland', 'Denmark', 'Sweden', 'England', 'Scotland', 'Ireland', 'Vinland', 'Orkney', 'Orkneys', 'Shetland', 'Hebrides', 'Hafrsfjord', 'Trondhjem', 'Throndheim', 'Nidaros', 'Viken', 'Hordaland', 'Rogaland', 'Agder', 'Halogaland', 'Gardarike', 'Miklagard', 'Valhall', 'Jotunheim', 'Bifrost'].includes(name)
    addByNameEntry(name, langMap, isPlace ? 'place' : 'person')
  }

  // Also expose core Eddic gods, heroes, and worlds cleanly under their clean English names in `byName`
  // so both Edda adapters and future Marvin v3 saga packs can resolve them directly by canonical name!
  for (const [title, langMap] of Object.entries(CURATED_EDDIC_AND_HERO_BY_TITLE)) {
    const cleanTitle = title.replace(/\s*\([^)]+\)$/u, '')
    const isPlace = CORE_EDDIC_PLACES_ENWIKI.some(([t]) => t === title)
    addByNameEntry(cleanTitle, langMap, isPlace ? 'place' : 'person')
  }

  // Also index unambiguous Heimskringla multi-word kings by their canonical English label in `byName`
  // (e.g. `Harald Fairhair`, `Eirik Bloodaxe`, `Olaf Tryggvason`) for future saga packs!
  for (const person of HEIMSKRINGLA_PEOPLE) {
    if (person.qid && byQid[person.qid]) {
      addByNameEntry(person.label, byQid[person.qid], 'person')
      for (const form of person.matchNames) {
        if (/\s/u.test(form)) addByNameEntry(form, byQid[person.qid], 'person')
      }
    }
  }
  for (const place of HEIMSKRINGLA_PLACES) {
    if (place.qid && byQid[place.qid] && place.key !== 'trondheim' && place.key !== 'trondelag') {
      addByNameEntry(place.label, byQid[place.qid], 'place')
    }
  }

  // 4. Build `edda` (canonical Bellows Poetic Edda keys for seamless integration with `edda.mjs`)
  const EDDA_KEY_TO_TITLE = Object.freeze({
    othin: 'Odin',
    thor: 'Thor',
    loki: 'Loki',
    freyja: 'Freyja',
    freyr: 'Freyr',
    frigg: 'Frigg',
    baldr: 'Baldr',
    heimdall: 'Heimdall',
    tyr: 'Týr',
    njorth: 'Njörðr',
    skathi: 'Skaði',
    ithun: 'Iðunn',
    vithar: 'Víðarr',
    hoth: 'Höðr',
    ull: 'Ullr',
    aegir: 'Ægir',
    ymir: 'Ymir',
    thrym: 'Þrymr',
    hymir: 'Hymir',
    vafthruthnir: 'Vafþrúðnir',
    alvis: 'Alvíss',
    volund: 'Wayland the Smith',
    sigurth: 'Sigurd',
    guthrun: 'Gudrun',
    brynhild: 'Brynhildr',
    fafnir: 'Fafnir',
    sinfjotli: 'Sinfjötli',
    volsung: 'Völsung',
    hrungnir: 'Hrungnir',
    surt: 'Surtr',
    fenrir: 'Fenrir',
    sleipnir: 'Sleipnir',
    mimir: 'Mímir',
    asgarth: 'Asgard',
    mithgarth: 'Midgard',
    valhall: 'Valhalla',
    jotunheim: 'Jötunheimr',
    yggdrasil: 'Yggdrasil',
    mjollnir: 'Mjölnir',
  })
  const edda = {}
  for (const [eddaKey, title] of Object.entries(EDDA_KEY_TO_TITLE)) {
    const qid = resolvedWp.get(title)
    const sourceBucket = (qid && byQid[qid]) || CURATED_EDDIC_AND_HERO_BY_TITLE[title] || null
    if (!sourceBucket) continue
    const clean = {}
    for (const lang of ['nob', 'nno', 'isl', 'non']) {
      const forms = sourceBucket[lang]
      if (Array.isArray(forms) && forms.length > 0) clean[lang] = forms
    }
    if (Object.keys(clean).length > 0) edda[eddaKey] = clean
  }

  const sortObject = (obj) => Object.fromEntries(Object.entries(obj).sort((a, b) => a[0].localeCompare(b[0])))
  const sortedByQid = sortObject(byQid)
  const sortedByEntity = sortObject(byEntity)
  const sortedByName = sortObject(byName)
  const sortedEdda = sortObject(edda)

  const countForms = (map) => Object.values(map).reduce(
    (sum, bucket) => sum + Object.values(bucket).reduce((s, list) => s + list.length, 0),
    0,
  )

  const output = {
    format: NORSE_MULTILINGUAL_NAMES_FORMAT,
    generatedAt: new Date().toISOString(),
    license: 'CC0-1.0',
    attribution: 'Multilingual Norse, Icelandic, and Norwegian proper-name forms derived from Wikidata (CC0 1.0 Universal), combined with curated historical/orthographic variants and Old Norse/Icelandic declensions.',
    languages: TARGET_LANGUAGES,
    stats: {
      qidCount: Object.keys(sortedByQid).length,
      entityCount: Object.keys(sortedByEntity).length,
      nameCount: Object.keys(sortedByName).length,
      eddaCount: Object.keys(sortedEdda).length,
      totalForms: countForms(sortedByQid) + countForms(sortedByEntity) + countForms(sortedByName) + countForms(sortedEdda),
      perLanguageQids: perLanguage,
    },
    byQid: sortedByQid,
    byEntity: sortedByEntity,
    byName: sortedByName,
    edda: sortedEdda,
  }

  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  const json = JSON.stringify(output)
  fs.writeFileSync(args.out, `${json}\n`, 'utf8')

  process.stderr.write(`\n=== BUILT ${args.out} ===\n`)
  process.stderr.write(`File size: ${(Buffer.byteLength(json, 'utf8') / 1024).toFixed(1)} KB\n`)
  process.stderr.write(`Stats: ${JSON.stringify(output.stats, null, 2)}\n`)
}

main().catch((error) => {
  process.stderr.write(`ERROR: ${error.stack ?? error.message}\n`)
  process.exit(1)
})
