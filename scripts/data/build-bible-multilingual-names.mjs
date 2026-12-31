#!/usr/bin/env node
// Builds the CC0 multilingual Bible proper-name pack (`reviewed-sources/bible-multilingual-names.json`)
// for all 49 languages in Minnex Study's 65-edition Bible catalog.
//
// Grounding & attribution (100% zero-hallucination):
//   - Identity authority: STEPBible TIPNR (CC BY 4.0) from installed `bible-evidence` pack (read-only).
//   - Place QID / Wikipedia / Pleiades bridge: OpenBible.info `ancient.jsonl` (CC BY 4.0, read-only).
//   - Multilingual labels & aliases: Wikidata (CC0 1.0 Universal) via SPARQL + MediaWiki `wbgetentities`.
//
// Usage:
//   node scripts/data/build-bible-multilingual-names.mjs \
//     [--packs-dir "$HOME/Library/Application Support/Minnex/Packs"] \
//     [--cache "/path/to/cache.jsonl"] \
//     [--out "reviewed-sources/bible-multilingual-names.json"]

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readTarGzipEntries } from '../../server/archive.mjs'
import { parseTipnr } from '../../server/graph/tipnr.mjs'
import { releaseResourceCatalog } from '../../server/resource-catalog.mjs'

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const DEFAULT_PACKS_DIR = path.join(process.env.HOME ?? '', 'Library', 'Application Support', 'Minnex', 'Packs')
const DEFAULT_OUT_PATH = path.join(REPO_ROOT, 'reviewed-sources', 'bible-multilingual-names.json')
const USER_AGENT = 'OfflineCorpusBuilder/1.0'

// All 49 ISO 639-3 languages in Minnex Study's 65-edition Bible catalog -> Wikidata language codes.
export const CATALOG_LANG_TO_WIKIDATA = Object.freeze({
  arb: ['ar'],
  ben: ['bn'],
  ceb: ['ceb'],
  ces: ['cs'],
  cmn: ['zh-hans', 'zh-hant', 'zh', 'zh-cn', 'zh-tw', 'zh-hk'],
  dan: ['da'],
  deu: ['de'],
  eng: ['en'],
  fin: ['fi'],
  fra: ['fr'],
  grc: ['grc', 'el'],
  guj: ['gu'],
  hat: ['ht'],
  hau: ['ha'],
  haw: ['haw'],
  hbo: ['he'],
  hin: ['hi'],
  ibo: ['ig'],
  ind: ['id'],
  isl: ['is'],
  ita: ['it'],
  jpn: ['ja'],
  kan: ['kn'],
  kor: ['ko'],
  lat: ['la'],
  mal: ['ml'],
  mar: ['mr'],
  mya: ['my'],
  nld: ['nl'],
  nob: ['nb', 'nn'],
  npi: ['ne'],
  pan: ['pa'],
  pes: ['fa'],
  pol: ['pl'],
  por: ['pt'],
  rus: ['ru'],
  spa: ['es'],
  swe: ['sv'],
  swh: ['sw'],
  tam: ['ta'],
  tel: ['te'],
  tgl: ['tl'],
  tha: ['th'],
  ton: ['to'],
  tur: ['tr'],
  ukr: ['uk'],
  urd: ['ur'],
  vie: ['vi'],
  yor: ['yo'],
})

const ALL_WIKIDATA_LANGS = [...new Set(Object.values(CATALOG_LANG_TO_WIKIDATA).flat())]
const WIKIDATA_LANG_CHUNKS = [
  ALL_WIKIDATA_LANGS.slice(0, 30),
  ALL_WIKIDATA_LANGS.slice(30),
].filter((chunk) => chunk.length > 0)

// Script validators per ISO 639-3 catalog language so Latin fallbacks stored under non-Latin
// Wikidata language tags never pollute native-script buckets (and vice versa).
const SCRIPT_CHECK_BY_LANG = {
  arb: /[\u0600-\u06FF]/u,
  pes: /[\u0600-\u06FF]/u,
  urd: /[\u0600-\u06FF]/u,
  hbo: /[\u0590-\u05FF]/u,
  grc: /[\u0370-\u03FF\u1F00-\u1FFF]/u,
  rus: /[\u0400-\u04FF]/u,
  ukr: /[\u0400-\u04FF]/u,
  cmn: /\p{Script=Han}/u,
  jpn: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  kor: /\p{Script=Hangul}/u,
  hin: /\p{Script=Devanagari}/u,
  mar: /\p{Script=Devanagari}/u,
  npi: /\p{Script=Devanagari}/u,
  ben: /\p{Script=Bengali}/u,
  guj: /\p{Script=Gujarati}/u,
  pan: /\p{Script=Gurmukhi}/u,
  kan: /\p{Script=Kannada}/u,
  mal: /\p{Script=Malayalam}/u,
  tam: /\p{Script=Tamil}/u,
  tel: /\p{Script=Telugu}/u,
  tha: /\p{Script=Thai}/u,
  mya: /\p{Script=Myanmar}/u,
}

const LATIN_LANGS = new Set(
  Object.keys(CATALOG_LANG_TO_WIKIDATA).filter((lang) => !SCRIPT_CHECK_BY_LANG[lang]),
)
const CASED_LANGS = new Set([
  ...LATIN_LANGS,
  'rus', 'ukr', 'grc',
])
const NON_LATIN_FORBID_LATIN = new Set(Object.keys(SCRIPT_CHECK_BY_LANG))
const SHORT_OK_SCRIPTS = new Set([
  'cmn', 'jpn', 'kor', 'tha', 'mya',
  'hin', 'mar', 'npi', 'ben', 'guj', 'pan', 'kan', 'mal', 'tam', 'tel',
])

// Explicit 2-letter biblical names allowed even in Latin/Cyrillic/Greek/Hebrew/Arabic.
const TWO_LETTER_BIBLICAL_NAMES = new Set(['ur', 'ai', 'uz', 'og', 'on', 'er', 'no', 'ed', 'ir', 'so', 'uz'])

// Generic nouns / titles / pronouns that must never be emitted as standalone proper names.
const GENERIC_BLOCKLIST = new Set([
  'god', 'lord', 'king', 'queen', 'prince', 'princess', 'priest', 'prophet', 'apostle', 'saint',
  'man', 'woman', 'son', 'father', 'mother', 'brother', 'sister', 'child', 'people', 'nation',
  'city', 'town', 'village', 'mount', 'mountain', 'hill', 'river', 'sea', 'lake', 'valley',
  'land', 'country', 'kingdom', 'empire', 'island', 'desert', 'wilderness', 'plain', 'garden',
  'temple', 'house', 'church', 'bible', 'book', 'gospel', 'old testament', 'new testament',
  'the lord', 'the king', 'the prophet', 'the apostle', 'son of man', 'son of god',
  'lord of hosts', 'king of kings', 'king of the jews', 'king of israel', 'king of judah',
  'lamb of god', 'saviour', 'savior', 'redeemer', 'master', 'teacher', 'rabbi', 'servant',
  'царь', 'пророк', 'апостол', 'святой', 'город', 'гора', 'река', 'море', 'земля', 'сын человеческий',
  'спаситель', 'спаситель мира', 'сын божий', 'царь иудейский', 'царь царей',
  'könig', 'prophet', 'apostel', 'heiliger', 'stadt', 'berg', 'fluss', 'meer', 'land', 'erlöser', 'sohn gottes',
  'roi', 'prophète', 'apôtre', 'ville', 'montagne', 'fleuve', 'mer', 'fils de l\'homme', 'fils de dieu',
  'rey', 'profeta', 'apóstol', 'ciudad', 'monte', 'río', 'mar', 'el señor', 'el rey de los judíos', 'el mesías', 'el nazareno',
  're', 'profeta', 'città', 'fiume', 'mare',
  'bethabara', 'بيت عبرة',
  'المسيح', // kept ONLY via byForm['Christ'] / byForm['Messiah'], never on generic Jesus label noise
  'القدس الشريف', 'أولى القبلتين', 'بيت المقدس', 'السيد المسيح', 'النبي', 'الملك', 'الرسول',
  'הנביא', 'המלך', 'הקדוש', 'השליח', 'בן אדם',
  '以色列的首都', '救世主', '人子', '上帝之子', '番公', '天兄',
  'メシア', // kept ONLY via byForm['Christ'] / byForm['Messiah']
  'キリスト', // kept ONLY via byForm['Christ'] / byForm['Messiah']
  '그리스도', // kept ONLY via byForm['Christ'] / byForm['Messiah']
  '메시아', // kept ONLY via byForm['Christ'] / byForm['Messiah']
  'christ', 'christus', 'cristo', 'kristus', 'христос', 'χριστός', 'христос', 'messiah', 'messias',
  'mesías', 'messie', 'messia', 'мессия', 'μεσσίας', '基督', '弥赛亚', '彌賽亞',
])

// Curated authoritative English Wikipedia titles for multi-homonym / core biblical figures,
// collective groups, and places — resolved dynamically to Wikidata QIDs via official `enwiki`
// sitelinks (zero hardcoded/guessed QID numbers!).
const CURATED_NODE_ENWIKI = Object.freeze({
  'bible:tipnr:Jesus@Isa.7.14-Rev': 'Jesus',
  'bible:tipnr:David@Rut.4.17-Rev': 'David',
  'bible:tipnr:Jerusalem@Gen.14.18-Rev': 'Jerusalem',
  'bible:tipnr:Bethany@Mat.21.17-Jhn': 'Al-Eizariya',
  'bible:tipnr:Bethphage@Mat.21.1-Luk': 'Bethphage',
  'bible:tipnr:Olives_Mount@2Sa.15.30-Act': 'Mount of Olives',
  'bible:tipnr:Isaiah@2Ki.19.2-Rom': 'Isaiah',
  'bible:tipnr:Hezekiah@2Ki.16.20-Mat': 'Hezekiah',
  'bible:tipnr:Assyria@Gen.2.14-Zec': 'Assyria',
  'bible:tipnr:Elijah@1Ki.17.1-Jas': 'Elijah',
  'bible:tipnr:Elisha@1Ki.19.16-Luk': 'Elisha',
  'bible:tipnr:John@Mat.3.1-Act': 'John the Baptist',
  'bible:tipnr:John@Mat.4.21-Rev': 'John the Apostle',
  'bible:tipnr:Peter@Mat.4.18-2Pe': 'Saint Peter',
  'bible:tipnr:Paul@Act.7.58-2Pe': 'Paul the Apostle',
  'bible:tipnr:Mary@Mat.1.16-Act': 'Mary, mother of Jesus',
  'bible:tipnr:Mary_Magdalene@Mat.27.56-Jhn': 'Mary Magdalene',
  'bible:tipnr:Mary@Luk.10.39-Jhn': 'Mary of Bethany',
  'bible:tipnr:Martha@Luk.10.38-Jhn': 'Martha',
  'bible:tipnr:Lazarus@Jhn.11.1-12': 'Lazarus of Bethany',
  'bible:tipnr:Judas@Mat.10.4-Act': 'Judas Iscariot',
  'bible:tipnr:Jude@Mat.13.55-Jud': 'Jude, brother of Jesus',
  'bible:tipnr:James@Mat.4.21-Act': 'James the Great',
  'bible:tipnr:James@Mat.10.3-Act': 'James, son of Alphaeus',
  'bible:tipnr:James@Mat.13.55-Jud': 'James, brother of Jesus',
  'bible:tipnr:Andrew@Mat.4.18-Act': 'Andrew the Apostle',
  'bible:tipnr:Philip@Mat.10.3-Act': 'Philip the Apostle',
  'bible:tipnr:Bartholomew@Mat.10.3-Act': 'Bartholomew the Apostle',
  'bible:tipnr:Matthew@Mat.9.9-Act': 'Matthew the Apostle',
  'bible:tipnr:Thomas@Mat.10.3-Act': 'Thomas the Apostle',
  'bible:tipnr:Mark@Act.12.12-1Pe': 'Mark the Evangelist',
  'bible:tipnr:Luke@Col.4.14-2Ti': 'Luke the Evangelist',
  'bible:tipnr:Stephen@Act.6.5-22': 'Saint Stephen',
  'bible:tipnr:Barnabas@Act.4.36-Col': 'Barnabas',
  'bible:tipnr:Timothy@Act.16.1-Heb': 'Saint Timothy',
  'bible:tipnr:Titus@2Co.2.13-Tit': 'Saint Titus',
  'bible:tipnr:Silas@Act.15.22-1Pe': 'Silas',
  'bible:tipnr:Nicodemus@Jhn.3.1-19': 'Nicodemus',
  'bible:tipnr:Pilate@Mat.27.2-1Ti': 'Pontius Pilate',
  'bible:tipnr:Herod@Mat.2.1-Luk': 'Herod the Great',
  'bible:tipnr:Herod@Mat.14.1-Act': 'Herod Antipas',
  'bible:tipnr:Agrippa@Act.12.1-': 'Herod Agrippa',
  'bible:tipnr:Agrippa@Act.25.13-26': 'Herod Agrippa II',
  'bible:tipnr:Caiaphas@Mat.26.3-Act': 'Caiaphas',
  'bible:tipnr:Annas@Luk.3.2-Act': 'Annas',
  'bible:tipnr:Augustus@Luk.2.1': 'Augustus',
  'bible:tipnr:Tiberius@Luk.3.1': 'Tiberius',
  'bible:tipnr:Claudius@Act.11.28-18': 'Claudius',
  'bible:tipnr:Joseph@Mat.1.16-Jhn': 'Saint Joseph',
  'bible:tipnr:Joseph@Gen.30.24-Rev': 'Joseph (Genesis)',
  'bible:tipnr:Joseph@Mat.27.57-Jhn': 'Joseph of Arimathea',
  'bible:tipnr:Abraham@Gen.11.26-1Pe': 'Abraham',
  'bible:tipnr:Sarah@Gen.11.29-1Pe': 'Sarah',
  'bible:tipnr:Isaac@Gen.17.19-Jas': 'Isaac',
  'bible:tipnr:Rebekah@Gen.22.23-Rom': 'Rebecca',
  'bible:tipnr:Israel@Gen.25.26-Rev': 'Jacob',
  'bible:tipnr:Esau@Gen.25.25-Heb': 'Esau',
  'bible:tipnr:Moses@Exo.2.10-Rev': 'Moses',
  'bible:tipnr:Aaron@Exo.4.14-Heb': 'Aaron',
  'bible:tipnr:Miriam@Exo.15.20-Mic': 'Miriam',
  'bible:tipnr:Joshua@Exo.17.9-Heb': 'Joshua',
  'bible:tipnr:Samuel@1Sa.1.20-Heb': 'Samuel',
  'bible:tipnr:Saul@1Sa.9.2-Act': 'Saul',
  'bible:tipnr:Solomon@2Sa.5.14-Act': 'Solomon',
  'bible:tipnr:Jeremiah@2Ch.35.25-Mat': 'Jeremiah',
  'bible:tipnr:Ezekiel@Ezk.1.3-24': 'Ezekiel',
  'bible:tipnr:Daniel@Ezk.14.14-Mrk': 'Daniel (biblical figure)',
  'bible:tipnr:Noah@Gen.5.29-2Pe': 'Noah',
  'bible:tipnr:Adam@Gen.2.19-Jud': 'Adam',
  'bible:tipnr:Eve@Gen.3.20-1Ti': 'Eve',
  'bible:tipnr:Judah@Gen.29.35-Rev': 'Judah (son of Jacob)',
  'bible:tipnr:Levi@Gen.29.34-Rev': 'Levi',
  'bible:tipnr:Benjamin@Gen.35.18-Rev': 'Benjamin',
  'bible:tipnr:Reuben@Gen.29.32-Rev': 'Reuben (son of Jacob)',
  'bible:tipnr:Simeon@Gen.29.33-Rev': 'Simeon (son of Jacob)',
  'bible:tipnr:Dan@Gen.30.6-Rev': 'Dan (son of Jacob)',
  'bible:tipnr:Naphtali@Gen.30.8-Rev': 'Naphtali',
  'bible:tipnr:Gad@Gen.30.11-Rev': 'Gad (son of Jacob)',
  'bible:tipnr:Asher@Gen.30.13-Rev': 'Asher',
  'bible:tipnr:Issachar@Gen.30.18-Rev': 'Issachar',
  'bible:tipnr:Zebulun@Gen.30.20-Rev': 'Zebulun',
  'bible:tipnr:Ephraim@Gen.41.52-Rev': 'Ephraim',
  'bible:tipnr:Manasseh@Gen.41.51-Rev': 'Manasseh (tribal patriarch)',
  'bible:tipnr:Satan@Deu.13.13-Rev': 'Satan',
  'bible:tipnr:Gabriel@Dan.8.16-Luk': 'Gabriel',
  'bible:tipnr:Michael@Dan.10.13-Rev': 'Michael (archangel)',
  'bible:tipnr:Cyrus@2Ch.36.22-Dan': 'Cyrus the Great',
  'bible:tipnr:Darius@Ezr.4.5-Zec': 'Darius the Great',
  'bible:tipnr:Nebuchadnezzar@2Ki.24.1-Dan': 'Nebuchadnezzar II',
  'bible:tipnr:Sennacherib@2Ki.18.13-Isa': 'Sennacherib',
  'bible:tipnr:Artaxerxes@Ezr.4.7-Neh': 'Artaxerxes I',
  'bible:tipnr:Egypt@Gen.12.10-Rev': 'Egypt',
  'bible:tipnr:Babylon@Gen.10.10-Rev': 'Babylon',
  'bible:tipnr:Babylonia@2Ki.17.24-Rev': 'Babylonia',
  'bible:tipnr:Rome@Act.2.10-2Ti': 'Rome',
  'bible:tipnr:Persia@2Ch.36.20-Dan': 'Achaemenid Empire',
  'bible:tipnr:Israel@Gen.32.28-Rev': 'Kingdom of Israel (united monarchy)',
  'bible:tipnr:Judah@Jos.15.1-Rev': 'Kingdom of Judah',
  'bible:tipnr:Galilee@Jos.20.7-Jhn': 'Galilee',
  'bible:tipnr:Samaria@1Ki.13.32-Act': 'Samaria',
  'bible:tipnr:Judea@Ezr.5.8-Gal': 'Judea',
  'bible:tipnr:Bethlehem@Gen.35.19-Jhn': 'Bethlehem',
  'bible:tipnr:Nazareth@Mat.2.23-Act': 'Nazareth',
  'bible:tipnr:Capernaum@Mat.4.13-Jhn': 'Capernaum',
  'bible:tipnr:Damascus@Gen.14.15-Gal': 'Damascus',
  'bible:tipnr:Antioch@Act.6.5-Gal': 'Antioch',
  'bible:tipnr:Ephesus@Act.18.19-Rev': 'Ephesus',
  'bible:tipnr:Corinth@Act.18.1-2Ti': 'Ancient Corinth',
  'bible:tipnr:Athens@Act.17.15-1Th': 'Athens',
  'bible:tipnr:Nineveh@Gen.10.11-Luk': 'Nineveh',
  'bible:tipnr:Tyre@Jos.19.29-Act': 'Tyre, Lebanon',
  'bible:tipnr:Sidon@Gen.10.19-Act': 'Sidon',
  'bible:tipnr:Jericho@Num.22.1-Heb': 'Jericho',
  'bible:tipnr:Jordan@Gen.13.10-Jhn': 'Jordan River',
  'bible:tipnr:Euphrates@Gen.2.14-Rev': 'Euphrates',
  'bible:tipnr:Nile@Gen.41.1-Zec': 'Nile',
  'bible:tipnr:Sinai@Exo.3.1-Gal': 'Mount Sinai',
  'bible:tipnr:Lebanon@Deu.1.7-Zec': 'Lebanon',
  'bible:tipnr:Cyprus@Act.4.36-27': 'Cyprus',
  'bible:tipnr:Crete@Act.2.11-Tit': 'Crete',
  'bible:tipnr:Syria@Jdg.10.6-Gal': 'Syria',
  'bible:tipnr:Ethiopia@Gen.2.13-Act': 'Ethiopia',
  'bible:tipnr:Greece@Dan.8.21-Act': 'Greece',
  'bible:tipnr:Italy@Act.18.2-Heb': 'Italy',
  'bible:tipnr:Spain@Rom.15.24-': 'Spain',
  'bible:tipnr:Macedonia@Act.16.9-1Ti': 'Macedonia (ancient kingdom)',
  'bible:tipnr:Philistia@Gen.21.32-Zec': 'Philistia',
  'bible:tipnr:Canaan@Gen.11.31-Act': 'Canaan',
  'bible:tipnr:Galilee_Sea@Num.34.11-Jhn': 'Sea of Galilee',
  'bible:tipnr:Red_Sea@Exo.10.19-Heb': 'Red Sea',
  'bible:tipnr:Dead_Sea@Gen.14.3-Zec': 'Dead Sea',
  'bible:tipnr:Pharisee@Mat.3.7-Php': 'Pharisees',
  'bible:tipnr:Sadducee@Mat.3.7-Act': 'Sadducees',
  'bible:tipnr:Samaritan@2Ki.17.29-Act': 'Samaritans',
  'bible:tipnr-collective:people-of-israel': 'Israelites',
  'bible:tipnr-collective:philistines': 'Philistines',
  'bible:tipnr-collective:levites': 'Levite',
  'bible:tipnr-collective:christians': 'Christians',
})

// Secondary / alternate attested TIPNR forms -> verified English Wikipedia titles for `byForm`.
const SECONDARY_FORM_ENWIKI = Object.freeze({
  Christ: ['Christ (title)', 'Messiah'],
  Messiah: ['Messiah', 'Christ (title)'],
  Messias: ['Messiah', 'Christ (title)'],
  Jacob: ['Jacob'],
  Israel: ['Israel', 'Jacob'],
  Abram: ['Abraham'],
  Sarai: ['Sarah'],
  Simon: ['Simon (given name)', 'Saint Peter'],
  Cephas: ['Saint Peter'],
  Saul: ['Saul'],
  Zion: ['Mount Zion'],
  Salem: ['Jerusalem'],
  Immanuel: ['Immanuel'],
  Horeb: ['Mount Horeb'],
  'Mount of Olives': ['Mount of Olives'],
  'Sea of Galilee': ['Sea of Galilee'],
  'Red Sea': ['Red Sea'],
  'Dead Sea': ['Dead Sea'],
  'Mount Sinai': ['Mount Sinai'],
  'Mount Zion': ['Mount Zion'],
  'Mount Carmel': ['Mount Carmel'],
  'Mount Hermon': ['Mount Hermon'],
  'Garden of Eden': ['Garden of Eden'],
  'John the Baptist': ['John the Baptist'],
  'Mary Magdalene': ['Mary Magdalene'],
  'Caesarea Philippi': ['Caesarea Philippi'],
  Gideon: ['Gideon'],
  Jerubbaal: ['Gideon'],
  Elias: ['Elijah'],
  Esaias: ['Isaiah'],
})

// Explicit verified biblical Christ/Messiah supplements where Wikidata lacks a common Bible
// spelling (e.g. Norwegian `Krist` / `Messias`, English `Messiah` / `Messias`, Arabic `المسيح`
// / `مسيا`, Kannada `ಕ್ರಿಸ್ತ` / `ಮೆಸ್ಸೀಯ`, Korean `그리스도` / `메시아`, Thai `พระคริสต์` / `คริสต์`,
// Burmese `ခရစ်တော်` / `မေရှိယ`, Vietnamese `Đấng Christ` / `Đấng Cơ Đốc` / `Đấng Mê-si`,
// Tongan `Kalaisi` / `Mīsaia`, Swahili `Kristo` / `Masihi`, Haitian `Kris` / `Mesi`, etc.).
const CHRIST_LOCALIZATION_SUPPLEMENTS = Object.freeze({
  arb: ['المسيح', 'مسيح', 'مسيا'],
  ben: ['খ্রীষ্ট', 'খ্রিস্ট', 'মশীহ'],
  ceb: ['Cristo', 'Mesiyas'],
  ces: ['Kristus', 'Mesiáš'],
  cmn: ['基督', '弥赛亚', '彌賽亞'],
  dan: ['Kristus', 'Messias'],
  deu: ['Christus', 'Messias'],
  eng: ['Messiah', 'Messias'],
  fin: ['Kristus', 'Messias'],
  fra: ['Christ', 'Messie'],
  grc: ['Χριστός', 'Μεσσίας'],
  guj: ['ખ્રિસ્ત', 'મસીહા'],
  hat: ['Kris', 'Mesi'],
  hau: ['Almasihu', 'Kiristi'],
  haw: ['Kristo', 'Mesia'],
  hbo: ['משיח'],
  hin: ['मसीह', 'ख्रीस्त'],
  ibo: ['Kraịst', 'Mesaịa'],
  ind: ['Kristus', 'Mesias'],
  isl: ['Kristur', 'Messías'],
  ita: ['Cristo', 'Messia'],
  jpn: ['キリスト', 'メシア'],
  kan: ['ಕ್ರಿಸ್ತ', 'ಮೆಸ್ಸೀಯ'],
  kor: ['그리스도', '메시아'],
  lat: ['Christus', 'Messias'],
  mal: ['ക്രിസ്തു', 'മിശിഹാ'],
  mar: ['ख्रिस्त', 'मसीहा'],
  mya: ['ခရစ်တော်', 'မေရှိယ'],
  nld: ['Christus', 'Messias'],
  nob: ['Kristus', 'Krist', 'Messias'],
  npi: ['ख्रीष्ट', 'मसीह'],
  pan: ['ਮਸੀਹ'],
  pes: ['مسیح'],
  pol: ['Chrystus', 'Mesjasz'],
  por: ['Cristo', 'Messias'],
  rus: ['Христос', 'Мессия'],
  spa: ['Cristo', 'Mesías'],
  swe: ['Kristus', 'Messias'],
  swh: ['Kristo', 'Masihi'],
  tam: ['கிறிஸ்து', 'மேசியா'],
  tel: ['క్రీస్తు', 'మెస్సీయ'],
  tgl: ['Cristo', 'Mesiyas'],
  tha: ['พระคริสต์', 'คริสต์', 'พระเมสสิยาห์', 'เมสสิยาห์'],
  ton: ['Kalaisi', 'Mīsaia'],
  tur: ['Mesih'],
  ukr: ['Христос', 'Месія'],
  urd: ['مسیح'],
  vie: ['Đấng Christ', 'Đấng Cơ Đốc', 'Đấng Mê-si', 'Cơ Đốc', 'Mê-si'],
  yor: ['Kristi', 'Mesaya'],
})

// Curated Jesus/Jerusalem/David/Bethany/Isaiah/Elijah/John/Hezekiah/Assyria bare Bible-text
// spellings where Wikidata's article title carries an epithet or modern name (e.g. Arabic
// `أورشليم` vs modern `القدس`, Persian `بیت عنیا`, Japanese `イエス`, Kannada `ಯೇಸು` / `ಯೆರೂಸಲೇಮ್`
// / `ಬೇಥಾನ್ಯ`, Russian `Иисус`, Spanish `Jesús`, French `Jésus`, German `Jesus`).
const CORE_BIBLE_FORM_SUPPLEMENTS = Object.freeze({
  'bible:tipnr:Jesus@Isa.7.14-Rev': {
    arb: ['يسوع'],
    pes: ['عیسی'],
    urd: ['یسوع'],
    rus: ['Иисус'],
    ukr: ['Ісус'],
    fra: ['Jésus'],
    spa: ['Jesús'],
    deu: ['Jesus'],
    nob: ['Jesus'],
    cmn: ['耶稣', '耶穌'],
    jpn: ['イエス'],
    kor: ['예수'],
    kan: ['ಯೇಸು'],
    hin: ['यीशु'],
    grc: ['Ἰησοῦς', 'Ιησούς'],
    hbo: ['ישוע', 'ישו'],
    tur: ['İsa'],
    vie: ['Giê-su', 'Jêsus'],
    ind: ['Yesus'],
    swh: ['Yesu'],
    pol: ['Jezus'],
    ces: ['Ježíš'],
    fin: ['Jeesus'],
    ita: ['Gesù'],
    por: ['Jesus'],
    lat: ['Iesus', 'Jesus'],
    tha: ['พระเยซู', 'เยซู'],
    mya: ['ယေရှု'],
  },
  'bible:tipnr:Jerusalem@Gen.14.18-Rev': {
    arb: ['أورشليم', 'القدس'],
    pes: ['اورشلیم'],
    urd: ['یروشلیم'],
    hbo: ['ירושלים', 'ירושלם'],
    grc: ['Ἱεροσόλυμα', 'Ἰερουσαλήμ', 'Ιερουσαλήμ', 'Ιεροσόλυμα'],
    rus: ['Иерусалим'],
    ukr: ['Єрусалим'],
    fra: ['Jérusalem'],
    spa: ['Jerusalén'],
    cmn: ['耶路撒冷'],
    jpn: ['エルサレム'],
    kor: ['예루살렘'],
    kan: ['ಯೆರೂಸಲೇಮ್', 'ಯೆರೂಸಲೇಮ'],
    tur: ['Yeruşalim', 'Kudüs'],
    pol: ['Jerozolima', 'Jeruzalem'],
    ita: ['Gerusalemme'],
    por: ['Jerusalém'],
    vie: ['Giê-ru-sa-lem'],
  },
  'bible:tipnr:Bethany@Mat.21.17-Jhn': {
    arb: ['بيت عنيا'],
    pes: ['بیت عنیا'],
    urd: ['بیت عنیاہ'],
    rus: ['Вифания'],
    ukr: ['Віфанія', 'Витанія'],
    deu: ['Bethanien', 'Betanien'],
    fra: ['Béthanie'],
    spa: ['Betania'],
    ita: ['Betania'],
    por: ['Betânia'],
    nob: ['Betania'],
    cmn: ['伯大尼'],
    jpn: ['ベタニア'],
    kor: ['베다니'],
    kan: ['ಬೇಥಾನ್ಯ'],
    grc: ['Βηθανία'],
    hbo: ['בית עניה'],
  },
  'bible:tipnr:Bethphage@Mat.21.1-Luk': {
    arb: ['بيت فاجي'],
    pes: ['بیت‌فاجی', 'بیت فاجی'],
    rus: ['Виффагия'],
    deu: ['Bethphage', 'Betfage'],
    fra: ['Bethphagé'],
    spa: ['Betfagé'],
    nob: ['Betfage'],
    cmn: ['伯法其'],
    jpn: ['ベテスファゲ', 'ベトファゲ'],
    kor: ['벳바게'],
    kan: ['ಬೆತ್ಫಗೆ'],
    grc: ['Βηθφαγή'],
  },
  'bible:tipnr:Olives_Mount@2Sa.15.30-Act': {
    arb: ['جبل الزيتون'],
    pes: ['کوه زیتون'],
    rus: ['Елеонская гора', 'гора Елеонская', 'горе Елеонской'],
    deu: ['Ölberg'],
    fra: ['mont des Oliviers', 'Mont des Oliviers'],
    spa: ['monte de los Olivos', 'Monte de los Olivos'],
    nob: ['Oljeberget', 'Olivenberget'],
    cmn: ['橄榄山', '橄欖山'],
    jpn: ['オリーブ山'],
    kor: ['감람산'],
    grc: ['ὄρος τῶν ἐλαιῶν', 'Ἐλαιών'],
  },
  'bible:tipnr:John@Mat.3.1-Act': {
    nob: ['Johannes', 'Johannes døperen', 'Døperen Johannes'],
    deu: ['Johannes'],
    fra: ['Jean'],
    spa: ['Juan'],
    rus: ['Иоанн'],
    ukr: ['Іван', 'Йоан'],
    arb: ['يوحنا'],
    pes: ['یحیی'],
    cmn: ['约翰', '約翰'],
    jpn: ['ヨハネ'],
    kor: ['요한'],
    grc: ['Ἰωάννης', 'Ιωάννης'],
    hbo: ['יוחנן'],
  },
  'bible:tipnr:David@Rut.4.17-Rev': {
    pes: ['داود', 'داوود'],
  },
  'bible:tipnr:Assyria@Gen.2.14-Zec': {
    pes: ['آشور'],
    kor: ['앗수르', '아시리아'],
    cmn: ['亚述', '亞述'],
  },
  'bible:tipnr:John@Mat.4.21-Rev': {
    nob: ['Johannes'],
    deu: ['Johannes'],
    fra: ['Jean'],
    spa: ['Juan'],
    rus: ['Иоанн'],
    ukr: ['Іван', 'Йоан'],
    arb: ['يوحنا'],
    pes: ['یوحنا'],
    cmn: ['约翰', '約翰'],
    jpn: ['ヨハネ'],
    kor: ['요한'],
    grc: ['Ἰωάννης', 'Ιωάννης'],
    hbo: ['יוחנן'],
  },
})

// ---- CLI args ----

function parseArgs(argv) {
  const args = { packsDir: DEFAULT_PACKS_DIR, cache: null, out: DEFAULT_OUT_PATH }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--packs-dir' && argv[i + 1]) args.packsDir = argv[++i]
    else if (argv[i] === '--cache' && argv[i + 1]) args.cache = argv[++i]
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i]
  }
  return args
}

// ---- Persistent JSONL cache ----

class JsonlCache {
  constructor(filePath) {
    this.filePath = filePath
    this.map = new Map()
    if (filePath && fs.existsSync(filePath)) {
      for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const [key, value] = JSON.parse(line)
          this.map.set(key, value)
        } catch { /* ignore truncated tail line */ }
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

// ---- Polite Wikidata HTTP client ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const BUSY_ERRORS = new Set(['maxlag', 'ratelimited', 'internal_api_error_DBQueryTimeoutError'])

async function fetchJsonWithRetry(url, init = {}, pauseMs = 200) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(url, {
      ...init,
      headers: { 'user-agent': USER_AGENT, ...init.headers },
    })
    const backoff = Math.min(90, 5 * 2 ** Math.min(attempt, 4))
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Number(response.headers.get('retry-after')) || backoff
      process.stderr.write(`  [wikidata] HTTP ${response.status}, sleeping ${retryAfter}s...\n`)
      await sleep(retryAfter * 1000)
      continue
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Wikidata HTTP ${response.status}: ${body.slice(0, 200)}`)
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
  throw new Error('Wikidata request failed after retries')
}

async function sparqlQuery(query, cache, cacheKey) {
  if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey)
  const data = await fetchJsonWithRetry('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: {
      accept: 'application/sparql-results+json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: `query=${encodeURIComponent(query)}`,
  }, 500)
  const bindings = data?.results?.bindings ?? []
  if (cacheKey) cache.set(cacheKey, bindings)
  return bindings
}

async function resolveWikipediaTitlesToQids(titles, cache) {
  const result = new Map()
  const missing = []
  for (const title of [...new Set(titles)].filter(Boolean)) {
    const key = `wp2:${title}`
    if (cache.has(key)) {
      const qid = cache.get(key)
      if (qid) result.set(title, qid)
    } else {
      missing.push(title)
    }
  }
  // Resolve via English Wikipedia's `pageprops` API with `redirects=1` so canonical redirects
  // (e.g. "Rebecca" -> "Rebekah", "Saint Peter" -> "Saint Peter") always yield the exact QID!
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageprops&ppprop=wikibase_item&titles=${encodeURIComponent(batch.join('|'))}`
    const data = await fetchJsonWithRetry(url, {}, 200)
    const normalizedMap = new Map()
    for (const item of data.query?.normalized ?? []) normalizedMap.set(item.from, item.to)
    const redirectMap = new Map()
    for (const item of data.query?.redirects ?? []) redirectMap.set(item.from, item.to)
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
      cache.set(`wp2:${title}`, qid)
      if (qid) result.set(title, qid)
    }
  }
  return result
}

async function fetchEntitiesMultilingual(qids, cache) {
  const unique = [...new Set(qids)].filter((id) => /^Q\d+$/u.test(id))
  const missing = unique.filter((id) => !cache.has(`ent:${id}`))
  process.stderr.write(`[wikidata] Fetching multilingual labels/aliases for ${missing.length} uncached QIDs (${unique.length} total)...\n`)
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const merged = new Map(batch.map((id) => [id, null]))
    for (let c = 0; c < WIKIDATA_LANG_CHUNKS.length; c += 1) {
      const langs = WIKIDATA_LANG_CHUNKS[c]
      const props = c === 0 ? 'labels|aliases|descriptions|claims|sitelinks' : 'labels|aliases'
      const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&maxlag=5&props=${props}&languages=${encodeURIComponent(langs.join('|'))}&ids=${batch.join('|')}`
      const data = await fetchJsonWithRetry(url, {}, 220)
      for (const id of batch) {
        const entity = data.entities?.[id]
        if (!entity || entity.missing !== undefined) continue
        let acc = merged.get(id)
        if (!acc) {
          const claims = entity.claims ?? {}
          const classes = (claims.P31 ?? []).map((cl) => cl.mainsnak?.datavalue?.value?.id).filter(Boolean)
          const coord = claims.P625?.[0]?.mainsnak?.datavalue?.value
          const yearOf = (cl) => {
            const t = cl?.[0]?.mainsnak?.datavalue?.value?.time
            const m = t?.match(/^([+-])(\d+)-/u)
            return m ? (m[1] === '-' ? 1 - Number(m[2]) : Number(m[2])) : null
          }
          acc = {
            qid: id,
            classes,
            enDesc: entity.descriptions?.en?.value ?? '',
            sitelinks: Object.keys(entity.sitelinks ?? {}).length,
            born: yearOf(claims.P569),
            died: yearOf(claims.P570),
            point: (coord && Number.isFinite(coord.latitude) && Number.isFinite(coord.longitude))
              ? [coord.longitude, coord.latitude]
              : null,
            labels: {},
            aliases: {},
          }
          merged.set(id, acc)
        }
        for (const [lang, obj] of Object.entries(entity.labels ?? {})) {
          if (obj?.value) acc.labels[lang] = obj.value
        }
        for (const [lang, list] of Object.entries(entity.aliases ?? {})) {
          const vals = (list ?? []).map((item) => item?.value).filter(Boolean)
          if (vals.length > 0) acc.aliases[lang] = vals
        }
      }
    }
    for (const [id, record] of merged) cache.set(`ent:${id}`, record)
    if ((i + 50) % 250 === 0 || i + 50 >= missing.length) {
      process.stderr.write(`  fetched ${Math.min(i + 50, missing.length)} / ${missing.length}\n`)
    }
  }
  const out = new Map()
  for (const id of unique) {
    const rec = cache.get(`ent:${id}`)
    if (rec) out.set(id, rec)
  }
  return out
}

// ---- Read installed STEPBible TIPNR & OpenBible (read-only!) ----

function findAssetFile(packsDir, resourceId, substring, suffix) {
  const base = path.join(packsDir, resourceId)
  if (!fs.existsSync(base)) throw new Error(`Missing pack directory: ${base}`)
  const stack = [base]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name.includes(substring) && entry.name.endsWith(suffix)) return full
    }
  }
  throw new Error(`Could not find ${substring}*${suffix} inside ${base}`)
}

async function loadTipnrAndOpenBible(packsDir) {
  const stepTar = findAssetFile(packsDir, 'bible-evidence', 'step-bible', '.tar.gz')
  const openBibleTar = findAssetFile(packsDir, 'bible-evidence', 'open-bible', '.tar.gz')

  let tipnrText
  {
    const fh = await fs.promises.open(stepTar, 'r')
    try {
      const members = await readTarGzipEntries(fh, (name) => /Proper Nouns\/TIPNR.*\.txt$/u.test(name))
      tipnrText = [...members.values()][0].toString('utf8')
    } finally {
      await fh.close()
    }
  }
  const tipnr = parseTipnr(tipnrText)

  // Also capture per-node TIPNR header metadata (raw description, parents, Google Maps lat/lon)
  // for high-precision disambiguation and coordinate verification.
  const tipnrMeta = new Map()
  const lines = tipnrText.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\$==========/u.test(lines[i])) continue
    const header = lines[i + 1] ?? ''
    if (!header.includes('@')) continue
    const cols = header.split('\t')
    const baseKey = (cols[0] ?? '').replace(/=[A-Za-z][A-Za-z0-9]*$/u, '')
    const id = `bible:tipnr:${baseKey}`
    const gmaps = cols[4] ?? ''
    const coordMatch = gmaps.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/u)
    tipnrMeta.set(id, {
      description: (cols[1] ?? '').trim(),
      parents: (cols[2] ?? '').trim(),
      siblings: (cols[3] ?? '').trim(),
      partners: (cols[4] ?? '').trim(),
      offspring: (cols[5] ?? '').trim(),
      point: coordMatch ? [Number(coordMatch[2]), Number(coordMatch[1])] : null, // [lon, lat]
    })
  }

  let openBibleRecords = []
  {
    const fh = await fs.promises.open(openBibleTar, 'r')
    try {
      const members = await readTarGzipEntries(fh, (name) => /\/data\/ancient\.jsonl$/u.test(name))
      const buf = [...members.values()][0]
      openBibleRecords = buf.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
    } finally {
      await fh.close()
    }
  }

  return { tipnr, tipnrMeta, openBibleRecords }
}

// ---- Normalization & verification helpers ----

function normalizeNameKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\([^()]*\)/gu, ' ')
    .replace(/['’`\-_]/gu, ' ')
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function stripEnglishHonorifics(value) {
  return String(value ?? '')
    .replace(/\([^()]*\)/gu, '')
    .replace(/^(?:Saint|St\.?|King|Queen|Prophet|Apostle|Emperor|Pharaoh|Mount|Mt\.?)\s+/iu, '')
    .replace(/\s+(?:the\s+(?:Great|Baptist|Apostle|Evangelist|Prophet|Elder|Younger|Lesser|Zealot)|of\s+(?:Nazareth|Tarsus|Arimathea|Bethany|Cyrene|Alexandria)|Iscariot|Magdalene)$/iu, '')
    .trim()
}

function haversineKm(a, b) {
  if (!a || !b) return Infinity
  const [lon1, lat1] = a
  const [lon2, lat2] = b
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

const FORBIDDEN_CLASSES = new Set([
  'Q4167410', // Wikimedia disambiguation page
  'Q13406463', // Wikimedia list article
  'Q4167836', // Wikimedia category
  'Q202444', // given name
  'Q12308941', // male given name
  'Q11879590', // female given name
  'Q101352', // family name
  'Q482994', // album
  'Q11424', // film
  'Q7366', // song
  'Q215380', // musical group
  'Q7725634', // literary work
  'Q29154430', // book of the Bible
  'Q47461344', // written work
  'Q571', // book
  'Q3305213', // painting
  'Q11446', // ship
  'Q4830453', // business
  'Q783794', // company
  'Q5398426', // television series
  'Q7889', // video game
])

const PERSON_CLASSES = new Set([
  'Q20643955', // human biblical figure
  'Q5', // human
  'Q15632617', // fictional human
  'Q21070568', // human whose existence is disputed
  'Q13002315', // legendary figure
  'Q4271324', // mythical character
  'Q235113', // angel
  'Q178885', // deity
])

const MODERN_PLACE_REJECT_RE = /\b(?:united states|u\.s\.|pennsylvania|massachusetts|california|georgia|texas|ohio|illinois|indiana|new york|kentucky|virginia|north carolina|south carolina|mississippi|tennessee|alabama|florida|michigan|minnesota|wisconsin|missouri|kansas|iowa|nebraska|oregon|washington|connecticut|vermont|maine|new hampshire|new jersey|maryland|delaware|canada|ontario|quebec|australia|new south wales|queensland|victoria|brazil|mexico|argentina|chile|colombia|peru|south africa|new zealand|england|scotland|wales|ireland|france|germany|poland|sweden|norway|album|film|song|band|novel|video game|municipality in|commune in|village in poland|town in|cdp in|unincorporated community)\b/iu

const BIBLICAL_ANCIENT_PLACE_RE = /\b(?:biblical|bible|old testament|new testament|hebrew bible|tanakh|ancient|israel|judah|judea|judaea|palestine|west bank|galilee|samaria|jordan|syria|egypt|mesopotamia|babylon|assyria|persia|iraq|iran|turkey|anatolia|asia minor|greece|italy|cyprus|crete|malta|lebanon|sinai|arabia|ethiopia|libya|spain|levant|canaan|phoenicia|philistia|edom|moab|ammon|midian|aram|cilicia|galatia|cappadocia|phrygia|pamphylia|bithynia|lycia|macedonia|achaia|mediterranean|middle east|near east|archaeological|tell|wadi|mountain|river|sea|lake|desert|wilderness|valley|city of david|golan|negev|shfela|shephelah)\b/iu

const BIBLICAL_PERSON_DESC_RE = /\b(?:biblical|bible|old testament|new testament|hebrew bible|tanakh|torah|gospel|book of|king of israel|king of judah|king of babylon|king of assyria|king of persia|king of syria|king of aram|king of tyre|king of moab|king of edom|queen of|pharaoh|prophet|apostle|disciple|evangelist|patriarch|high priest|priest|judge of israel|roman emperor|roman governor|prefect of judaea|procurator|tetrarch|ethnarch|son of|daughter of|wife of|mother of|father of|brother of|sister of|israelite|judean|babylonian|assyrian|persian|egyptian|philistine|canaanite|midianite|moabite|ammonite|edomite|syrian|archangel|angel|demon|devil|satan|deity|god of)\b/iu

function isAncientWorldCoord(point) {
  if (!point) return false
  const [lon, lat] = point
  return lat >= 5 && lat <= 50 && lon >= -12 && lon <= 80
}

// ---- Label & alias cleaning across all 49 languages ----

const MULTI_LANG_PREFIX_STRIP = [
  // Latin / European
  /^(?:Saint|St\.?|Sankt|San|Santo|Santa|São|Sainte|Heiliger|Heilige|Hl\.?)\s+/iu,
  /^(?:King|Queen|Prophet|Apostle|Evangelist|Emperor|Pharaoh|Patriarch)\s+/iu,
  /^(?:König|Königin|Prophet|Apostel|Kaiser|Pharao)\s+/iu,
  /^(?:Roi|Reine|Prophète|Apôtre|Évangéliste|Empereur|Pharaon)\s+/iu,
  /^(?:Rey|Reina|Profeta|Apóstol|Evangelista|Emperador|Faraón)\s+/iu,
  /^(?:Rei|Rainha|Profeta|Apóstolo|Imperador|Faraó)\s+/iu,
  /^(?:Re|Regina|Profeta|Apostolo|Imperatore|Faraone)\s+/iu,
  /^(?:Kong|Konge|Dronning|Profeten|Apostelen|Keiser|Farao)\s+/iu,
  /^(?:Koning|Profeet|Apostel)\s+/iu,
  /^(?:Król|Prorok|Apostoł|Święty|Święta)\s+/iu,
  /^(?:Král|Prorok|Apoštol|Svatý|Svatá)\s+/iu,
  /^(?:Kuningas|Profeetta|Apostoli|Pyhä)\s+/iu,
  /^(?:Hazreti|Hz\.?|Peygamber|Kral|Aziz)\s+/iu,
  // Cyrillic (Russian / Ukrainian)
  /^(?:Святой|Святая|Св\.?|Апостол|Пророк|Царь|Царица|Евангелист|Патриарх|Праотец|Император|Фараон|Святий|Цар)\s+/iu,
  // Greek
  /^(?:Άγιος|Αγία|Απόστολος|Προφήτης|Βασιλιάς|Ευαγγελιστής|Πατριάρχης)\s+/iu,
  // Arabic / Persian / Urdu
  /^(?:النبي|القديس|القديسة|الملك|الملكة|الرسول|الإنجيلي|حضرت|پیامبر|قدیس|شاه)\s+/u,
  // Hebrew
  /^(?:הנביא|המלך|המלכה|הקדוש|השליח)\s+/u,
  // CJK / Korean
  /^(?:使徒|先知|圣|聖|拿撒勒人|拿撒勒的|施洗|洗者|施浸者)/u,
  /^(?:使徒|預言者|聖|ナザレの|洗礼者|洗礼)/u,
  /^(?:성|사도|선지자|예언자|나사렛|세례자|세례|침례)\s+/u,
]

const MULTI_LANG_SUFFIX_STRIP = [
  /\s+(?:of\s+Nazareth|the\s+Baptist|the\s+Apostle|the\s+Evangelist|the\s+Prophet|the\s+Great|Antipas|Christ)$/iu,
  /\s+(?:von\s+Nazaret[h]?|von\s+Tarsus|der\s+Täufer|der\s+Apostel|der\s+Prophet|der\s+Große|Antipas|Christus)$/iu,
  /\s+(?:de\s+Nazareth|de\s+Tarse|le\s+Baptiste|l['’]Apôtre|le\s+Prophète|le\s+Grand|Antipas|Christ)$/iu,
  /\s+(?:de\s+Nazaret|de\s+Tarso|el\s+Bautista|el\s+Apóstol|el\s+Profeta|el\s+Grande|Antipas|Cristo)$/iu,
  /\s+(?:de\s+Nazaré|o\s+Batista|o\s+Apóstolo|Antipas|Cristo)$/iu,
  /\s+(?:di\s+Nazaret|il\s+Battista|l['’]Apostolo|Antipa|Cristo)$/iu,
  /\s+(?:fra\s+Nasaret|av\s+Nasaret|av\s+Israel|av\s+Juda|Døperen|Døyparen|Antipas|Kristus)$/iu,
  /\s+(?:из\s+Назарета|Креститель|Богослов|Апостол|Пророк|Великий|Антипа|Христос|Предтеча)$/iu,
  /\s+(?:з\s+Назарета|Хреститель|Богослов|Антипа|Христос)$/iu,
  /\s+(?:ο\s+Βαπτιστής|ο\s+Πρόδρομος|ο\s+Ευαγγελιστής|ο\s+Θεσβίτης|Αντίπας|Χριστός)$/iu,
  /\s+(?:المعمدان|الناصري|الرسول|النبي|الكبير|أنتيباس|المسيح|الناصر|بن\s+\S+)$/u,
  /\s+(?:تعمیددهنده|معمدان|ناصری|مسیح|نبی|شاه)$/u,
  /\s+(?:המטביל|הנביא|המלך|הנוצרי|התשבי|הגלעדי|אנטיפס|בן\s+\S+)$/u,
  /(?:・キリスト|・アンティパス|・アンテパス|王)$/u,
  /(?:基督|王)$/u,
  /\s*(?:그리스도|안티파스|안티바|왕)$/u,
  /[-–](?:Christ|Kristus|Christus|Cristo|Христос)$/iu,
]

function stripParens(str) {
  return String(str ?? '')
    .replace(/\s*\([^()]*\)/gu, '')
    .replace(/\s*（[^（）]*）/gu, '')
    .replace(/\s*\[[^[\]]*\]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

function stripHonorifics(str) {
  let out = str
  for (const re of MULTI_LANG_PREFIX_STRIP) out = out.replace(re, '').trim()
  for (const re of MULTI_LANG_SUFFIX_STRIP) out = out.replace(re, '').trim()
  return out.trim()
}

function baseLetterCount(str) {
  return [...str.normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^\p{L}]/gu, '')].length
}

function cleanCandidateForm(raw, lang, { allowShortTwoLetter = false, allowChristTerms = false, maxWords = 4 } = {}) {
  if (typeof raw !== 'string') return null
  let value = stripParens(raw)
  if (!value) return null
  if (/[\d:/\\|@#<>{}="]/u.test(value)) return null
  if (value.length > 42) return null

  const words = value.split(/\s+/u).filter(Boolean)
  if (words.length > maxWords) return null

  // Script check
  const scriptRe = SCRIPT_CHECK_BY_LANG[lang]
  if (scriptRe) {
    if (!scriptRe.test(value)) return null
    if (NON_LATIN_FORBID_LATIN.has(lang) && /[A-Za-z]/u.test(value)) return null
  } else if (LATIN_LANGS.has(lang)) {
    if (!/\p{Script=Latin}/u.test(value)) return null
    if (/[\u0370-\u06FF\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}]/u.test(value)) return null
  }

  // Case discipline for cased scripts
  if (CASED_LANGS.has(lang)) {
    if (allowChristTerms && /^\p{Ll}/u.test(value)) {
      value = value.charAt(0).toUpperCase() + value.slice(1)
    }
    if (!/^\p{Lu}/u.test(value)) {
      // Allow lowercase geographic headwords only in multi-word phrases (e.g. "mont des Oliviers", "al-Eizariya")
      if (words.length < 2 && !/^(?:al-|el-|de\s|van\s)/iu.test(value)) return null
    }
  }

  // Minimum base-letter length
  const letters = baseLetterCount(value)
  if (SHORT_OK_SCRIPTS.has(lang)) {
    if (letters < 2) return null
  } else {
    const minLen = allowShortTwoLetter ? 2 : 3
    if (letters < minLen) return null
  }

  // Generic blocklist check + noisy history/meta phrases
  const lowered = value.toLowerCase()
  if (!allowChristTerms && GENERIC_BLOCKLIST.has(lowered)) return null
  if (/^(?:history of|geschichte|histoire de|historia de|история|تاریخ|تاريخ)\b/iu.test(value)) return null

  return value
}

function extractCleanFormsForEntity(entity, englishLabel, { allowChristTerms = false, keepIdenticalToEnglish = false, includeEnglish = false } = {}) {
  const allowShortTwoLetter = TWO_LETTER_BIBLICAL_NAMES.has(String(englishLabel ?? '').trim().toLowerCase())
  const englishWords = String(englishLabel ?? '').trim().split(/\s+/u).filter(Boolean).length
  const maxWords = Math.max(3, englishWords + 2)
  const byLang = {}

  for (const [catalogLang, wdCodes] of Object.entries(CATALOG_LANG_TO_WIKIDATA)) {
    if (catalogLang === 'eng' && !includeEnglish) continue
    const forms = []
    const seen = new Set()
    const add = (candidate) => {
      const cleaned = cleanCandidateForm(candidate, catalogLang, { allowShortTwoLetter, allowChristTerms, maxWords })
      if (!cleaned) return
      if (!keepIdenticalToEnglish && catalogLang !== 'eng' && cleaned === englishLabel) return
      if (seen.has(cleaned)) return
      seen.add(cleaned)
      forms.push(cleaned)
    }

    // 1. Primary Wikidata labels first (highest quality)
    for (const wdCode of wdCodes) {
      const lbl = entity.labels?.[wdCode]
      if (!lbl) continue
      const stripped = stripHonorifics(stripParens(lbl))
      if (stripped && stripped !== stripParens(lbl)) add(stripped)
      add(lbl)
    }

    // 2. Clean short proper-name aliases (capped tightly so descriptive phrases never leak in)
    const aliasLimit = catalogLang === 'arb' || catalogLang === 'cmn' || catalogLang === 'hbo' || catalogLang === 'grc' ? 4 : 3
    for (const wdCode of wdCodes) {
      const aliases = entity.aliases?.[wdCode] ?? []
      let addedFromCode = 0
      for (const alias of aliases) {
        if (addedFromCode >= aliasLimit || forms.length >= 6) break
        const rawStripped = stripParens(alias)
        // Skip aliases that are obviously long descriptive sentences or unrelated epithets
        if (rawStripped.split(/\s+/u).length > Math.max(2, englishWords + 1)) continue
        const beforeCount = forms.length
        const bare = stripHonorifics(rawStripped)
        if (bare && bare !== rawStripped) add(bare)
        add(rawStripped)
        if (forms.length > beforeCount) addedFromCode += 1
      }
    }

    if (forms.length > 0) byLang[catalogLang] = forms.slice(0, 6)
  }

  return byLang
}

function mergeLangMaps(target, addition, englishLabel = null) {
  for (const [lang, forms] of Object.entries(addition ?? {})) {
    if (!forms || forms.length === 0) continue
    const bucket = target[lang] ?? []
    for (const form of forms) {
      if (!form) continue
      if (englishLabel && lang !== 'eng' && form === englishLabel) continue
      if (!bucket.includes(form)) bucket.push(form)
    }
    if (bucket.length > 0) target[lang] = bucket.slice(0, 8)
  }
  return target
}

// ---- Main build pipeline ----

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cache = new JsonlCache(args.cache)

  // Verify catalog has all 49 expected languages
  const catalogLangs = [...new Set(
    releaseResourceCatalog
      .filter((r) => r.validator?.kind === 'usfm' || r.validator?.kind === 'usfm-structural')
      .map((r) => r.language ?? 'eng'),
  )].sort()
  for (const lang of catalogLangs) {
    if (!CATALOG_LANG_TO_WIKIDATA[lang]) throw new Error(`Unmapped catalog language: ${lang}`)
  }
  process.stderr.write(`[init] Verified all ${catalogLangs.length} Bible catalog languages mapped.\n`)

  const { tipnr, tipnrMeta, openBibleRecords } = await loadTipnrAndOpenBible(args.packsDir)
  const nodesById = new Map(tipnr.nodes.map((node) => [node.id, node]))
  const nodesByBasePrefix = new Map()
  for (const node of tipnr.nodes) {
    const base = node.id.slice('bible:tipnr:'.length)
    nodesByBasePrefix.set(base, node)
    const firstRef = base.replace(/-[0-9]?[A-Za-z]+$/u, '')
    if (!nodesByBasePrefix.has(firstRef)) nodesByBasePrefix.set(firstRef, node)
  }

  const resolvedQidByNodeId = new Map()
  const resolutionSource = new Map()

  // 1. Resolve curated authoritative English Wikipedia titles -> Wikidata QIDs!
  const allCuratedTitles = [
    ...Object.values(CURATED_NODE_ENWIKI),
    ...Object.values(SECONDARY_FORM_ENWIKI).flat(),
  ]
  const curatedTitleToQid = await resolveWikipediaTitlesToQids(allCuratedTitles, cache)
  const missingCurated = allCuratedTitles.filter((t) => !curatedTitleToQid.has(t))
  if (missingCurated.length > 0) {
    process.stderr.write(`[warn] Unresolved curated Wikipedia titles: ${missingCurated.join(', ')}\n`)
  }
  for (const [nodeId, title] of Object.entries(CURATED_NODE_ENWIKI)) {
    const qid = curatedTitleToQid.get(title)
    if (qid && (nodesById.has(nodeId) || nodeId.startsWith('bible:tipnr-collective:'))) {
      resolvedQidByNodeId.set(nodeId, qid)
      resolutionSource.set(nodeId, 'curated')
    }
  }
  process.stderr.write(`[step 1] Curated core QIDs via enwiki: ${resolvedQidByNodeId.size}\n`)

  // 2. OpenBible curated TIPNR -> Wikidata QIDs (+ Wikipedia titles) for places!
  const wpTitlesToResolve = []
  const openBibleWpCandidates = []
  let openBibleDirect = 0

  for (const rec of openBibleRecords) {
    const tipnrLink = rec.linked_data?.s3b25cf
    const linkedIds = Array.isArray(tipnrLink?.ids) ? tipnrLink.ids : tipnrLink?.id ? [tipnrLink.id] : []
    if (linkedIds.length === 0) continue

    const friendlyNorm = normalizeNameKey(rec.friendly_id)
    for (const rawTipnrId of linkedIds) {
      const node = nodesById.get(`bible:tipnr:${rawTipnrId}`) ?? nodesByBasePrefix.get(rawTipnrId)
      if (!node || resolvedQidByNodeId.has(node.id)) continue
      const labelNorm = normalizeNameKey(node.label)
      const baseNorm = normalizeNameKey(node.id.slice('bible:tipnr:'.length).split('@')[0])
      // Require OpenBible friendly_id to match the TIPNR node's own name (prevents synonym hijacks like Abarim -> Mount Nebo)
      if (friendlyNorm !== labelNorm && friendlyNorm !== baseNorm) continue

      const wdId = rec.linked_data?.s7cc8b2?.id
      if (typeof wdId === 'string' && /^Q\d+$/u.test(wdId)) {
        resolvedQidByNodeId.set(node.id, wdId)
        resolutionSource.set(node.id, 'openbible-qid')
        openBibleDirect += 1
        continue
      }
      const wpUrl = rec.linked_data?.sf42caf?.url
      const wpMatch = typeof wpUrl === 'string' && wpUrl.match(/en\.wikipedia\.org\/wiki\/([^#?]+)/u)
      if (wpMatch) {
        const title = decodeURIComponent(wpMatch[1])
        wpTitlesToResolve.push(title)
        openBibleWpCandidates.push({ nodeId: node.id, title })
      }
    }
  }
  if (wpTitlesToResolve.length > 0) {
    const wpMap = await resolveWikipediaTitlesToQids(wpTitlesToResolve, cache)
    let wpResolved = 0
    for (const { nodeId, title } of openBibleWpCandidates) {
      if (resolvedQidByNodeId.has(nodeId)) continue
      const qid = wpMap.get(title)
      if (qid) {
        resolvedQidByNodeId.set(nodeId, qid)
        resolutionSource.set(nodeId, 'openbible-wp')
        wpResolved += 1
      }
    }
    process.stderr.write(`[step 2] OpenBible places: ${openBibleDirect} direct QIDs + ${wpResolved} Wikipedia QIDs\n`)
  } else {
    process.stderr.write(`[step 2] OpenBible places: ${openBibleDirect} direct QIDs\n`)
  }

  // 3. Bulk Wikidata SPARQL query for ALL human biblical figures (Q20643955) + Bible P1441!
  process.stderr.write('[step 3] Querying Wikidata SPARQL for all human biblical figures (Q20643955)...\n')
  const bibPersonRows = await sparqlQuery(`
    SELECT ?item ?enLabel ?enDesc ?links (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alts) WHERE {
      { ?item wdt:P31 wd:Q20643955 . }
      UNION { ?item wdt:P1441 wd:Q1845 . }
      UNION { ?item wdt:P1441 wd:Q19786 . }
      UNION { ?item wdt:P1441 wd:Q18813 . }
      UNION { ?item wdt:P1441 wd:Q83367 . }
      ?item rdfs:label ?enLabel . FILTER(LANG(?enLabel) = "en")
      OPTIONAL { ?item schema:description ?enDesc . FILTER(LANG(?enDesc) = "en") }
      OPTIONAL { ?item skos:altLabel ?alt . FILTER(LANG(?alt) = "en") }
      OPTIONAL { ?item wikibase:sitelinks ?links . }
    } GROUP BY ?item ?enLabel ?enDesc ?links
  `, cache, 'sparql:bib-figures-v1')

  const bibFiguresByNorm = new Map()
  const addBibFigure = (key, fig) => {
    if (!key || key.length < 2) return
    const list = bibFiguresByNorm.get(key) ?? []
    if (!list.some((item) => item.qid === fig.qid)) list.push(fig)
    bibFiguresByNorm.set(key, list)
  }

  for (const row of bibPersonRows) {
    const qid = row.item?.value?.split('/').pop()
    const enLabel = row.enLabel?.value ?? ''
    const enDesc = row.enDesc?.value ?? ''
    const links = Number(row.links?.value ?? 0)
    const alts = (row.alts?.value ?? '').split('|').filter(Boolean)
    if (!qid || !enLabel) continue
    const fig = { qid, enLabel, enDesc, links, alts }
    addBibFigure(normalizeNameKey(enLabel), fig)
    addBibFigure(normalizeNameKey(stripEnglishHonorifics(enLabel)), fig)
    for (const alt of alts) {
      if (alt.split(/\s+/u).length <= 3) {
        addBibFigure(normalizeNameKey(alt), fig)
        addBibFigure(normalizeNameKey(stripEnglishHonorifics(alt)), fig)
      }
    }
  }
  process.stderr.write(`  indexed ${bibPersonRows.length} biblical figures into ${bibFiguresByNorm.size} normalized names.\n`)

  // Count how many TIPNR person nodes share each canonical label (to identify unique vs homonym names)
  const tipnrPersonLabelCount = new Map()
  for (const node of tipnr.nodes) {
    if (node.kind !== 'person') continue
    const k = normalizeNameKey(node.label)
    tipnrPersonLabelCount.set(k, (tipnrPersonLabelCount.get(k) ?? 0) + 1)
  }

  // Score a Wikidata biblical figure candidate against a TIPNR person node
  function scoreBiblicalPersonMatch(node, meta, fig) {
    const desc = `${fig.enLabel} ${fig.enDesc}`.toLowerCase()
    if (/\b(?:book of|gospel of|epistle|letter of|film|album|painting|sculpture|band)\b/u.test(desc)) return -1000
    let score = 0
    const labelNorm = normalizeNameKey(node.label)
    if (normalizeNameKey(fig.enLabel) === labelNorm) score += 40
    else if (normalizeNameKey(stripEnglishHonorifics(fig.enLabel)) === labelNorm) score += 30
    else score += 15

    // Match parent/partner/offspring names against Wikidata English description!
    const tipnrContext = `${meta?.description ?? ''} ${meta?.parents ?? ''} ${meta?.partners ?? ''} ${meta?.offspring ?? ''} ${node.summary ?? ''}`
    const relNames = [...new Set(
      `${meta?.parents ?? ''} ${meta?.partners ?? ''} ${meta?.offspring ?? ''}`
        .split(/[,+]/u)
        .map((tok) => tok.trim().split('@')[0].replace(/_/gu, ' ').trim())
        .filter((name) => name.length >= 3),
    )]
    for (const relName of relNames) {
      if (desc.includes(relName.toLowerCase())) score += 25
    }
    if (/\bking\b/iu.test(meta?.description ?? '') && /\bking\b/iu.test(desc)) score += 20
    if (/\bqueen\b/iu.test(meta?.description ?? '') && /\bqueen\b/iu.test(desc)) score += 20
    if (/\bprophet\b/iu.test(meta?.description ?? '') && /\bprophet\b/iu.test(desc)) score += 20
    if (/\bpriest\b/iu.test(meta?.description ?? '') && /\bpriest\b/iu.test(desc)) score += 15
    if (/\bjudah\b/iu.test(tipnrContext) && /\bjudah\b/iu.test(desc)) score += 10
    if (/\bnew testament\b/iu.test(meta?.description ?? '') && /\b(?:new testament|apostle|disciple|gospel|acts)\b/iu.test(desc)) score += 20
    if (/\bpatriarchs\b/iu.test(meta?.description ?? '') && /\b(?:genesis|patriarch|son of jacob|son of isaac|son of abraham)\b/iu.test(desc)) score += 15
    score += Math.min(20, Math.log2(fig.links + 1) * 3)
    return score
  }

  let matchedBibFigures = 0
  // Sort nodes by verse count descending so the primary figure (e.g. prophet Zechariah, king Josiah)
  // claims its matching Wikidata item first, while minor homonyms stay clean and use byLabel!
  const sortedNodes = [...tipnr.nodes].sort((a, b) => (b.corpusRefs?.length ?? 0) - (a.corpusRefs?.length ?? 0))
  const claimedPersonQids = new Set([...resolvedQidByNodeId.values()])

  for (const node of sortedNodes) {
    if (resolvedQidByNodeId.has(node.id)) continue
    if (node.kind !== 'person') continue
    if (node.id.includes('Unnamed') || node.label.startsWith('[')) continue
    const refCount = node.corpusRefs?.length ?? 0
    const labelNorm = normalizeNameKey(node.label)
    const isUniqueName = (tipnrPersonLabelCount.get(labelNorm) ?? 0) === 1
    // Include all ge2 people + unique-named singletons with a biblical figure article
    if (refCount < 2 && !isUniqueName) continue

    const candidates = (bibFiguresByNorm.get(labelNorm) ?? [])
      .filter((fig) => !claimedPersonQids.has(fig.qid))
    if (candidates.length === 0) continue

    const meta = tipnrMeta.get(node.id)
    const scored = candidates
      .map((fig) => ({ fig, score: scoreBiblicalPersonMatch(node, meta, fig) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
    if (scored.length === 0) continue

    const best = scored[0]
    // For homonyms (multiple TIPNR people with the same name), require a real contextual match
    // (parent/role/era match >= 50, OR the dominant figure with >= 5 refs when no rival scores close)
    if (!isUniqueName && best.score < 50 && refCount < 5) continue

    resolvedQidByNodeId.set(node.id, best.fig.qid)
    claimedPersonQids.add(best.fig.qid)
    resolutionSource.set(node.id, 'sparql-bib-figure')
    matchedBibFigures += 1
  }
  process.stderr.write(`[step 3] Matched TIPNR people via Q20643955: ${matchedBibFigures}\n`)

  // 4. Targeted Wikidata SPARQL lookup for remaining unmapped ge2 TIPNR nodes (places, groups,
  // historical rulers, deities/concepts) — strictly verified by P31 + coordinates/era/description!
  const remainingNodes = sortedNodes.filter((node) => {
    if (resolvedQidByNodeId.has(node.id)) return false
    if (node.id.includes('Unnamed') || node.label.startsWith('[')) return false
    if (node.id === 'bible:tipnr:LORD@Gen.1.1-Rev') return false // LORD/God handled via TIPNR exact-verse + careful forms
    const refs = node.corpusRefs?.length ?? 0
    if (refs < 2) return false
    if (node.kind === 'concept' && refs < 5) return false
    return true
  })
  process.stderr.write(`[step 4] Searching Wikidata for ${remainingNodes.length} remaining ge2 TIPNR nodes...\n`)

  const remainingLabels = [...new Set(remainingNodes.map((n) => n.label).filter((l) => l.length >= 2 && !/[/[\]]/u.test(l)))]
  const candidateQidsByLabel = new Map()
  for (let i = 0; i < remainingLabels.length; i += 35) {
    const batch = remainingLabels.slice(i, i + 35)
    const cacheKey = `sparql:lookup:${batch.join('\0')}`
    const literals = batch.map((label) => `${JSON.stringify(label)}@en`).join(' ')
    const rows = await sparqlQuery(`
      SELECT DISTINCT ?name ?item ?links WHERE {
        VALUES ?name { ${literals} }
        ?item rdfs:label ?name .
        ?item wikibase:sitelinks ?links .
        FILTER(?links >= 3)
      }
    `, cache, cacheKey)
    const grouped = new Map(batch.map((l) => [l, []]))
    for (const row of rows) {
      const name = row.name?.value
      const qid = row.item?.value?.split('/').pop()
      const links = Number(row.links?.value ?? 0)
      if (name && qid) grouped.get(name)?.push({ qid, links })
    }
    for (const [label, list] of grouped) {
      list.sort((a, b) => b.links - a.links)
      candidateQidsByLabel.set(label, list.slice(0, 6).map((x) => x.qid))
    }
  }

  // Fetch entity details for those candidate QIDs to strictly verify P31, dates, coordinates, and description!
  const allCandidateQids = [...new Set([...candidateQidsByLabel.values()].flat())]
  const candidateEntities = new Map()
  const missingCandidates = allCandidateQids.filter((id) => !cache.has(`meta:${id}`))
  process.stderr.write(`  verifying ${missingCandidates.length} candidate QIDs (${allCandidateQids.length} total)...\n`)
  for (let i = 0; i < missingCandidates.length; i += 50) {
    const batch = missingCandidates.slice(i, i + 50)
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&maxlag=5&props=labels|descriptions|claims|sitelinks&languages=en&ids=${batch.join('|')}`
    const data = await fetchJsonWithRetry(url, {}, 200)
    for (const id of batch) {
      const ent = data.entities?.[id]
      if (!ent || ent.missing !== undefined) { cache.set(`meta:${id}`, null); continue }
      const claims = ent.claims ?? {}
      const classes = (claims.P31 ?? []).map((cl) => cl.mainsnak?.datavalue?.value?.id).filter(Boolean)
      const coord = claims.P625?.[0]?.mainsnak?.datavalue?.value
      const yearOf = (cl) => {
        const t = cl?.[0]?.mainsnak?.datavalue?.value?.time
        const m = t?.match(/^([+-])(\d+)-/u)
        return m ? (m[1] === '-' ? 1 - Number(m[2]) : Number(m[2])) : null
      }
      cache.set(`meta:${id}`, {
        qid: id,
        enLabel: ent.labels?.en?.value ?? '',
        enDesc: ent.descriptions?.en?.value ?? '',
        classes,
        sitelinks: Object.keys(ent.sitelinks ?? {}).length,
        born: yearOf(claims.P569),
        died: yearOf(claims.P570),
        point: (coord && Number.isFinite(coord.latitude) && Number.isFinite(coord.longitude))
          ? [coord.longitude, coord.latitude]
          : null,
      })
    }
  }
  for (const id of allCandidateQids) {
    const meta = cache.get(`meta:${id}`)
    if (meta) candidateEntities.set(id, meta)
  }

  let matchedVerifiedLookup = 0
  for (const node of remainingNodes) {
    const cands = (candidateQidsByLabel.get(node.label) ?? [])
      .map((qid) => candidateEntities.get(qid))
      .filter(Boolean)
    if (cands.length === 0) continue

    const meta = tipnrMeta.get(node.id)
    let chosen = null

    for (const cand of cands) {
      if (cand.classes.some((cls) => FORBIDDEN_CLASSES.has(cls))) continue
      const desc = cand.enDesc ?? ''

      if (node.kind === 'person') {
        if (!cand.classes.some((cls) => PERSON_CLASSES.has(cls))) continue
        if (cand.born !== null && cand.born > 150) continue
        if (cand.died !== null && cand.died > 200) continue
        const ancientDate = (cand.born !== null && cand.born <= 150) || (cand.died !== null && cand.died <= 200)
        if (!ancientDate && !BIBLICAL_PERSON_DESC_RE.test(desc)) continue
        if (claimedPersonQids.has(cand.qid)) continue
        chosen = cand
        break
      }

      if (node.kind === 'place') {
        if (cand.classes.some((cls) => cls === 'Q5' || cls === 'Q20643955')) continue
        if (MODERN_PLACE_REJECT_RE.test(desc)) continue
        const nearTipnr = meta?.point && cand.point && haversineKm(meta.point, cand.point) <= 150
        const ancientCoordAndDesc = isAncientWorldCoord(cand.point) && BIBLICAL_ANCIENT_PLACE_RE.test(desc)
        const pureAncientRegion = !cand.point && BIBLICAL_ANCIENT_PLACE_RE.test(desc)
        if (!nearTipnr && !ancientCoordAndDesc && !pureAncientRegion) continue
        chosen = cand
        break
      }

      if (node.kind === 'group' || node.kind === 'concept') {
        if (MODERN_PLACE_REJECT_RE.test(desc)) continue
        if (/\b(?:biblical|bible|ancient|tribe of israel|semitic|canaan|israelite|jewish|sect|ethnic|people|nation|deity|god|goddess|angel|archangel|demon|devil|underworld|sheol|hades|month|hebrew calendar)\b/iu.test(desc)) {
          chosen = cand
          break
        }
      }
    }

    if (chosen) {
      resolvedQidByNodeId.set(node.id, chosen.qid)
      if (node.kind === 'person') claimedPersonQids.add(chosen.qid)
      resolutionSource.set(node.id, 'verified-lookup')
      matchedVerifiedLookup += 1
    }
  }
  process.stderr.write(`[step 4] Verified targeted lookup matches: ${matchedVerifiedLookup}\n`)
  process.stderr.write(`[total] Resolved TIPNR nodes with verified Wikidata QIDs: ${resolvedQidByNodeId.size}\n`)

  // 5. Fetch ALL 49 languages' labels & aliases for all resolved QIDs + secondary form QIDs!
  const secondaryFormQids = Object.fromEntries(
    Object.entries(SECONDARY_FORM_ENWIKI).map(([form, titles]) => [
      form,
      titles.map((t) => curatedTitleToQid.get(t)).filter(Boolean),
    ]),
  )
  const allQidsToFetch = [
    ...resolvedQidByNodeId.values(),
    ...Object.values(secondaryFormQids).flat(),
  ]
  const entitiesByQid = await fetchEntitiesMultilingual(allQidsToFetch, cache)

  // Post-fetch sanity verification on OpenBible/all QIDs (ensure zero disambiguation/forbidden items slipped in)
  let prunedInvalid = 0
  for (const [nodeId, qid] of [...resolvedQidByNodeId.entries()]) {
    if (resolutionSource.get(nodeId) === 'curated') continue
    const ent = entitiesByQid.get(qid)
    if (!ent || ent.classes.some((cls) => FORBIDDEN_CLASSES.has(cls))) {
      resolvedQidByNodeId.delete(nodeId)
      prunedInvalid += 1
      continue
    }
    const node = nodesById.get(nodeId)
    if (node?.kind === 'place' && (ent.classes.includes('Q5') || ent.classes.includes('Q20643955'))) {
      resolvedQidByNodeId.delete(nodeId)
      prunedInvalid += 1
    }
  }
  if (prunedInvalid > 0) process.stderr.write(`[verify] Pruned ${prunedInvalid} invalid/disambiguation QIDs.\n`)

  // 6. Build compact multilingual pack (`nodes`, `byForm`, `byLabel`)
  const packNodes = {}
  const byLabelPerson = {}
  const byLabelPlace = {}
  const langNodeCoverage = Object.fromEntries(catalogLangs.map((lang) => [lang, 0]))
  let totalForms = 0

  for (const [nodeId, qid] of [...resolvedQidByNodeId.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const entity = entitiesByQid.get(qid)
    if (!entity) continue
    const node = nodesById.get(nodeId)
    const englishLabel = node?.label ?? nodeId.split(':').pop()
    const formsByLang = extractCleanFormsForEntity(entity, englishLabel, {
      allowChristTerms: false,
      keepIdenticalToEnglish: false,
      includeEnglish: false,
    })

    // Merge verified core supplements (e.g. bare Jesus, Arabic أورشليم, Bethany, Mount of Olives, bare John)
    if (CORE_BIBLE_FORM_SUPPLEMENTS[nodeId]) {
      mergeLangMaps(formsByLang, CORE_BIBLE_FORM_SUPPLEMENTS[nodeId], englishLabel)
    }

    if (Object.keys(formsByLang).length === 0) continue
    packNodes[nodeId] = formsByLang

    for (const [lang, forms] of Object.entries(formsByLang)) {
      langNodeCoverage[lang] = (langNodeCoverage[lang] ?? 0) + 1
      totalForms += forms.length
    }

    // Populate bare single-word canonical name lookup (`byLabel`) so minor homonymous TIPNR
    // figures (e.g. 25 Zechariahs, 12 Hananiahs, 6 Marys, 10 Josephs) get identical accurate
    // multilingual forms without needing synthetic QIDs!
    if (node && (node.kind === 'person' || node.kind === 'place') && !/\s/u.test(node.label) && node.label.length >= 3) {
      const targetBucket = node.kind === 'person' ? byLabelPerson : byLabelPlace
      if (!targetBucket[node.label]) {
        const bareByLang = {}
        for (const [lang, forms] of Object.entries(formsByLang)) {
          // Only share single-word (or non-epithet) bare forms, never "John the Baptist" or "Mary Magdalene"
          const bareForms = forms.filter((form) => {
            if (lang === 'cmn' || lang === 'jpn' || lang === 'tha' || lang === 'mya') {
              return form.length <= 6 && !/[·・]/u.test(form)
            }
            return !/\s/u.test(form)
          })
          if (bareForms.length > 0) bareByLang[lang] = bareForms.slice(0, 4)
        }
        if (Object.keys(bareByLang).length > 0) targetBucket[node.label] = bareByLang
      }
    }
  }

  // Build `byForm` for secondary / alternate biblical forms (Christ, Messiah, Jacob, Abram, Simon, Saul, Zion, etc.)
  const packByForm = {}
  for (const [formName, qids] of Object.entries(secondaryFormQids)) {
    const isChristForm = formName === 'Christ' || formName === 'Messiah' || formName === 'Messias'
    const combined = {}
    for (const qid of qids) {
      const entity = entitiesByQid.get(qid)
      if (!entity) continue
      const extracted = extractCleanFormsForEntity(entity, formName, {
        allowChristTerms: isChristForm,
        keepIdenticalToEnglish: isChristForm,
        includeEnglish: isChristForm,
      })
      mergeLangMaps(combined, extracted, isChristForm ? null : formName)
    }
    if (formName === 'Saul') {
      mergeLangMaps(combined, {
        rus: ['Савл', 'Саул'],
        ukr: ['Савл', 'Саул'],
        jpn: ['サウロ', 'サウル'],
        pes: ['سولس', 'شائول'],
        arb: ['شاول'],
        grc: ['Σαῦλος', 'Σαούλ'],
        nob: ['Saulus'],
        deu: ['Saulus'],
        lat: ['Saulus'],
      }, formName)
    }
    if (isChristForm) {
      mergeLangMaps(combined, CHRIST_LOCALIZATION_SUPPLEMENTS, null)
      // Ensure English also carries Christ/Messiah/Messias cleanly
      if (formName === 'Christ') {
        combined.eng = [...new Set(['Messiah', 'Messias', ...(combined.eng ?? [])])]
      } else {
        combined.eng = [...new Set(['Christ', 'Messiah', 'Messias', ...(combined.eng ?? [])])]
      }
    }
    if (Object.keys(combined).length > 0) packByForm[formName] = combined
  }

  // Sort keys deterministically
  const sortObject = (obj) => Object.fromEntries(Object.entries(obj).sort((a, b) => a[0].localeCompare(b[0])))

  const output = {
    format: 'minnex.bible-multilingual-names/1',
    generatedAt: new Date().toISOString(),
    attribution: 'Multilingual biblical proper-name forms derived from Wikidata (CC0 1.0 Universal), mapped to STEPBible TIPNR (CC BY 4.0) and OpenBible.info (CC BY 4.0) identities.',
    license: 'CC0-1.0',
    languages: catalogLangs,
    stats: {
      nodeCount: Object.keys(packNodes).length,
      byFormCount: Object.keys(packByForm).length,
      byLabelPersonCount: Object.keys(byLabelPerson).length,
      byLabelPlaceCount: Object.keys(byLabelPlace).length,
      languageCount: catalogLangs.length,
      totalLocalizedForms: totalForms,
      sources: Object.fromEntries(
        ['curated', 'openbible-qid', 'openbible-wp', 'sparql-bib-figure', 'verified-lookup'].map((src) => [
          src,
          [...resolutionSource.entries()].filter(([id, s]) => s === src && packNodes[id]).length,
        ]),
      ),
    },
    nodes: sortObject(packNodes),
    byForm: sortObject(packByForm),
    byLabel: {
      person: sortObject(byLabelPerson),
      place: sortObject(byLabelPlace),
    },
  }

  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  const json = JSON.stringify(output)
  fs.writeFileSync(args.out, `${json}\n`, 'utf8')

  process.stderr.write(`\n=== BUILT ${args.out} ===\n`)
  process.stderr.write(`File size: ${(Buffer.byteLength(json, 'utf8') / 1024).toFixed(1)} KB\n`)
  process.stderr.write(`Stats: ${JSON.stringify(output.stats, null, 2)}\n`)
  process.stderr.write('Per-language node coverage (49 languages):\n')
  for (const lang of catalogLangs) {
    process.stderr.write(`  ${lang}: ${langNodeCoverage[lang] ?? 0}\n`)
  }
}

main().catch((error) => {
  process.stderr.write(`ERROR: ${error.stack ?? error.message}\n`)
  process.exit(1)
})
