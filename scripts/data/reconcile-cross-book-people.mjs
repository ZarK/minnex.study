#!/usr/bin/env node
// Auditable, zero-hallucination Cross-Book Person Reconciliation & Verification Pipeline.
//
// Reads:
//   - reviewed-sources/work-names/*.names.json (plus optional --staging <dir> overlay)
//   - Hardcoded reviewed runtime name lists (Three Musketeers, Heimskringla)
//   - Catalog metadata (server/corpus/historical-literature-works.mjs)
//   - Offline Wikidata lifespan records (reviewed-sources/lineage/wikidata-lineage-*.json.gz
//     and server/corpus/notable-people.json, plus optional cached/fetched Wikidata metadata)
//   - Strictly read-only installed packs when present (bible-evidence TIPNR, odyssey-annotations,
//     edda-editions) with graceful fallback when absent so CI/tests never depend on user packs.
//
// Outputs:
//   - reviewed-sources/cross-book-people.json (`format: "minnex.cross-book-people/1"`, zero prose)
//
// Examples:
//   node scripts/data/reconcile-cross-book-people.mjs --out reviewed-sources/cross-book-people.json
//   node scripts/data/reconcile-cross-book-people.mjs --staging ~/.cache/minnex-work-names-v3/staging-p10
//   node scripts/data/reconcile-cross-book-people.mjs --fetch-wikidata --out reviewed-sources/cross-book-people.json
//   node scripts/data/reconcile-cross-book-people.mjs --url http://127.0.0.1:8080/v1 --model gemma-4-31b-it

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

import { readTarGzipEntries } from '../../server/archive.mjs'
import { HEIMSKRINGLA_PEOPLE } from '../../server/corpus/heimskringla-names.mjs'
import {
  HISTORICAL_LITERATURE_CORPUS_ID,
  HISTORICAL_LITERATURE_RESOURCES,
  HISTORICAL_LITERATURE_WORKS,
} from '../../server/corpus/historical-literature-works.mjs'
import * as poeticEddaAdapter from '../../server/corpus/poetic-edda-adapter.mjs'
import * as proseEddaAdapter from '../../server/corpus/prose-edda-adapter.mjs'
import { THREE_MUSKETEERS_PEOPLE } from '../../server/corpus/three-musketeers-names.mjs'
import { withoutExcluded } from '../../server/corpus/work-names.mjs'
import {
  CROSS_BOOK_PEOPLE_FORMAT,
  validateCrossBookPeoplePack,
} from '../../server/graph/cross-book-people.mjs'
import { parseAllBookEntities } from '../../server/graph/odyssey-entities.mjs'
import { parseTipnr } from '../../server/graph/tipnr.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_WORK_NAMES_DIR = join(REPO_ROOT, 'reviewed-sources', 'work-names')
const DEFAULT_LINEAGE_DIR = join(REPO_ROOT, 'reviewed-sources', 'lineage')
const DEFAULT_OUT_PATH = join(REPO_ROOT, 'reviewed-sources', 'cross-book-people.json')
const DEFAULT_NOTABLE_PEOPLE_PATH = join(REPO_ROOT, 'server', 'corpus', 'notable-people.json')
const DEFAULT_IDENTITY_EXCLUSIONS_PATH = join(REPO_ROOT, 'server', 'corpus', 'identity-exclusions.json')
const DEFAULT_WIKIDATA_CACHE_PATH = join(homedir(), '.cache', 'minnex-work-names-v3', 'cross-book-wikidata.jsonl')

const TIPNR_MEMBER_RE = /Proper Nouns\/TIPNR.*\.txt$/
const QID_RE = /^Q\d+$/u
const ROMAN_ORDINAL_RE = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii|xiii|xiv|xv|xvi|xvii|xviii|xix|xx)$/u

// Tolerance window for anachronism detection: a real historical person born > 25 years AFTER
// a book's setting endYear cannot be a contemporary figure in that setting.
export const BORN_AFTER_SETTING_SLACK_YEARS = 25

// Acceptable Wikidata P31 classes for a person/character/deity entity.
const PERSON_LIKE_P31 = new Set([
  'Q5', // human
  'Q95074', // fictional character
  'Q15632617', // fictional human
  'Q20643955', // human biblical figure
  'Q4271324', // mythical character
  'Q21070568', // human who may be fictional
  'Q13002315', // legendary figure
  'Q22989102', // Greek deity
  'Q178885', // deity
  'Q11688446', // Roman deity
  'Q205985', // Norse deity
  'Q16513881', // Norse mythical character
  'Q3658341', // literary character
  'Q15773317', // television character (defensive)
  'Q21070598', // human whose existence is disputed
])

// ---- Curated, Wikidata-verified Bible TIPNR <-> Wikidata bridge --------------------------------
// Every QID below has been verified against Wikidata, and every tipnrId is verified against the
// installed STEPBible TIPNR file at reconciliation time (never emitted unless present in TIPNR!).

export const BIBLE_WIKIDATA_BRIDGE = Object.freeze([
  Object.freeze({ qid: 'Q302', tipnrId: 'bible:tipnr:Jesus@Isa.7.14-Rev', label: 'Jesus' }),
  Object.freeze({ qid: 'Q9200', tipnrId: 'bible:tipnr:Paul@Act.7.58-2Pe', label: 'Paul' }),
  Object.freeze({ qid: 'Q9077', tipnrId: 'bible:tipnr:Moses@Exo.2.10-Rev', label: 'Moses' }),
  Object.freeze({ qid: 'Q41370', tipnrId: 'bible:tipnr:David@Rut.4.17-Rev', label: 'David' }),
  Object.freeze({ qid: 'Q9181', tipnrId: 'bible:tipnr:Abraham@Gen.11.26-1Pe', label: 'Abraham' }),
  Object.freeze({ qid: 'Q37085', tipnrId: 'bible:tipnr:Solomon@2Sa.5.14-Act', label: 'Solomon' }),
  Object.freeze({ qid: 'Q33923', tipnrId: 'bible:tipnr:Peter@Mat.4.18-2Pe', label: 'Peter' }),
  Object.freeze({ qid: 'Q40662', tipnrId: 'bible:tipnr:John@Mat.3.1-Act', label: 'John the Baptist' }),
  Object.freeze({ qid: 'Q44015', tipnrId: 'bible:tipnr:John@Mat.4.21-Rev', label: 'John the Apostle' }),
  Object.freeze({ qid: 'Q345', tipnrId: 'bible:tipnr:Mary@Mat.1.16-Act', label: 'Mary' }),
  Object.freeze({ qid: 'Q17131', tipnrId: 'bible:tipnr:Pilate@Mat.27.2-1Ti', label: 'Pontius Pilate' }),
  Object.freeze({ qid: 'Q51672', tipnrId: 'bible:tipnr:Herod@Mat.2.1-Act', label: 'Herod the Great' }),
  Object.freeze({ qid: 'Q1405', tipnrId: 'bible:tipnr:Augustus@Luk.2.1-Act', label: 'Augustus' }),
  Object.freeze({ qid: 'Q1407', tipnrId: 'bible:tipnr:Tiberius@Mat.22.17-Jhn', label: 'Tiberius' }),
  Object.freeze({ qid: 'Q1411', tipnrId: 'bible:tipnr:Claudius@Act.11.28-', label: 'Claudius' }),
  Object.freeze({ qid: 'Q1413', tipnrId: 'bible:tipnr:Nero@Php.4.22-2Ti', label: 'Nero' }),
  Object.freeze({ qid: 'Q8423', tipnrId: 'bible:tipnr:Cyrus@2Ch.36.22-Dan', label: 'Cyrus the Great' }),
  Object.freeze({ qid: 'Q44387', tipnrId: 'bible:tipnr:Darius@Ezr.4.5-Zec', label: 'Darius I' }),
  Object.freeze({ qid: 'Q129165', tipnrId: 'bible:tipnr:Ahasuerus@Ezr.4.6-Dan', label: 'Xerxes I' }),
  Object.freeze({ qid: 'Q12591', tipnrId: 'bible:tipnr:Nebuchadnezzar@2Ki.24.1-Dan', label: 'Nebuchadnezzar II' }),
  Object.freeze({ qid: 'Q158825', tipnrId: 'bible:tipnr:Jeremiah@2Ch.35.25-Mat', label: 'Jeremiah' }),
  Object.freeze({ qid: 'Q171724', tipnrId: 'bible:tipnr:Daniel@Ezk.14.14-Mrk', label: 'Daniel' }),
  Object.freeze({ qid: 'Q133507', tipnrId: 'bible:tipnr:Elijah@1Ki.17.1-Jas', label: 'Elijah' }),
  Object.freeze({ qid: 'Q145746', tipnrId: 'bible:tipnr:Joseph@Gen.30.24-Rev', label: 'Joseph (son of Jacob)' }),
  Object.freeze({ qid: 'Q128267', tipnrId: 'bible:tipnr:Joseph@Mat.1.16-Jhn', label: 'Saint Joseph' }),
  Object.freeze({ qid: 'Q70899', tipnrId: 'bible:tipnr:Adam@Gen.2.19-Jud', label: 'Adam' }),
  Object.freeze({ qid: 'Q830183', tipnrId: 'bible:tipnr:Eve@Gen.3.20-1Ti', label: 'Eve' }),
  Object.freeze({ qid: 'Q81422', tipnrId: 'bible:tipnr:Noah@Gen.5.29-2Pe', label: 'Noah' }),
  Object.freeze({ qid: 'Q289957', tipnrId: 'bible:tipnr:Israel@Gen.25.26-Rev', label: 'Jacob' }),
  Object.freeze({ qid: 'Q671872', tipnrId: 'bible:tipnr:Isaac@Gen.17.19-Jas', label: 'Isaac' }),
  Object.freeze({ qid: 'Q7734', tipnrId: 'bible:tipnr:Joshua@Exo.17.9-Heb', label: 'Joshua' }),
  Object.freeze({ qid: 'Q28730', tipnrId: 'bible:tipnr:Saul@1Sa.9.2-Act', label: 'Saul' }),
  Object.freeze({ qid: 'Q81018', tipnrId: 'bible:tipnr:Judas@Mat.10.4-Act', label: 'Judas Iscariot' }),
  Object.freeze({ qid: 'Q128538', tipnrId: 'bible:tipnr:Luke@2Co.13.13-Phm', label: 'Luke' }),
  Object.freeze({ qid: 'Q31966', tipnrId: 'bible:tipnr:Mark@Act.12.12-1Pe', label: 'Mark' }),
  Object.freeze({ qid: 'Q43600', tipnrId: 'bible:tipnr:Matthew@Mat.9.9-Act', label: 'Matthew' }),
  Object.freeze({ qid: 'Q43999', tipnrId: 'bible:tipnr:James@Mat.4.21-Act', label: 'James the Elder' }),
  Object.freeze({ qid: 'Q43669', tipnrId: 'bible:tipnr:Thomas@Mat.10.3-Act', label: 'Thomas' }),
  Object.freeze({ qid: 'Q313421', tipnrId: 'bible:tipnr:Abel@Gen.4.2-Heb', label: 'Abel' }),
  Object.freeze({ qid: 'Q200902', tipnrId: 'bible:tipnr:Shem@Gen.5.32-Luk', label: 'Shem' }),
  Object.freeze({ qid: 'Q214648', tipnrId: 'bible:tipnr:Samson@Jdg.13.24-Heb', label: 'Samson' }),
])

// ---- Curated, Wikidata-verified Odyssey <-> Literature bridge ----------------------------------
// Strictly unambiguous Homeric mythological figures whose exact `odyssey:person:<slug>` node is
// verified against installed `odyssey-annotations` at reconciliation time (never emitted unless
// present in installed Odyssey!). Generic names reused by real/modern people (Helen, Paris,
// Hector, Nestor, Ajax, Penelope) are deliberately omitted here and handled only via explicit
// Wikidata QID or within `trojan-epic-cycle`.

export const ODYSSEY_WIKIDATA_BRIDGE = Object.freeze([
  Object.freeze({ qid: 'Q47231', odysseyId: 'odyssey:person:odysseus', label: 'Odysseus', forms: Object.freeze(['odysseus', 'ulysses', 'ulises']) }),
  Object.freeze({ qid: 'Q41746', odysseyId: 'odyssey:person:achilles', label: 'Achilles', forms: Object.freeze(['achilles', 'aquiles']) }),
  Object.freeze({ qid: 'Q192482', odysseyId: 'odyssey:person:telemachus', label: 'Telemachus', forms: Object.freeze(['telemachus', 'telemaque']) }),
  Object.freeze({ qid: 'Q128176', odysseyId: 'odyssey:person:agamemnon', label: 'Agamemnon', forms: Object.freeze(['agamemnon']) }),
  Object.freeze({ qid: 'Q171839', odysseyId: 'odyssey:person:menelaus', label: 'Menelaus', forms: Object.freeze(['menelaus']) }),
  Object.freeze({ qid: 'Q187602', odysseyId: 'odyssey:person:circe', label: 'Circe', forms: Object.freeze(['circe']) }),
  Object.freeze({ qid: 'Q48961', odysseyId: 'odyssey:person:calypso', label: 'Calypso', forms: Object.freeze(['calypso']) }),
  Object.freeze({ qid: 'Q170473', odysseyId: 'odyssey:person:priam', label: 'Priam', forms: Object.freeze(['priam']) }),
  Object.freeze({ qid: 'Q34201', odysseyId: 'odyssey:person:zeus', label: 'Zeus', forms: Object.freeze(['zeus']) }),
  Object.freeze({ qid: 'Q41127', odysseyId: 'odyssey:person:poseidon', label: 'Poseidon', forms: Object.freeze(['poseidon']) }),
  Object.freeze({ qid: 'Q37122', odysseyId: 'odyssey:person:athena', label: 'Athena', forms: Object.freeze(['athena', 'athene']) }),
  Object.freeze({ qid: 'Q186271', odysseyId: 'odyssey:person:patroclus', label: 'Patroclus', forms: Object.freeze(['patroclus']) }),
])

// ---- Explicit literary cycles ------------------------------------------------------------------

const CATALOG_GALDOS_WORKS = HISTORICAL_LITERATURE_WORKS
  .filter((work) => work.id.startsWith('galdos-'))
  .map((work) => work.id)

export const LITERARY_CYCLES = Object.freeze([
  Object.freeze({
    id: 'dumas-dartagnan',
    label: 'The d’Artagnan Romances',
    works: Object.freeze(['three-musketeers', 'twenty-years-after', 'vicomte-de-bragelonne']),
    matchForms: true,
    strictMultiWord: false,
    aliases: Object.freeze([
      Object.freeze({ canonical: "d'Artagnan", forms: Object.freeze(["d'artagnan", "chevalier d'artagnan", "m le chevalier d'artagnan", "monsieur d'artagnan", "captain d'artagnan", "messire d'artagnan"]) }),
      Object.freeze({ canonical: 'Athos', forms: Object.freeze(['athos', 'comte de la fere', 'count de la fere']) }),
      Object.freeze({ canonical: 'Porthos', forms: Object.freeze(['porthos', 'm du vallon', 'du vallon', 'baron du vallon']) }),
      Object.freeze({ canonical: 'Aramis', forms: Object.freeze(['aramis', 'abbe aramis', "chevalier d'herblay", "abbe d'herblay"]) }),
      Object.freeze({ canonical: 'Milady de Winter', forms: Object.freeze(['milady', 'milady de winter', 'lady clarik', 'anne de breuil']) }),
      Object.freeze({ canonical: 'Planchet', forms: Object.freeze(['planchet', 'm planchet', 'sieur planchet']) }),
      Object.freeze({ canonical: 'Grimaud', forms: Object.freeze(['grimaud', 'm grimaud']) }),
      Object.freeze({ canonical: 'Mousqueton', forms: Object.freeze(['mousqueton']) }),
      Object.freeze({ canonical: 'Bazin', forms: Object.freeze(['bazin']) }),
      Object.freeze({ canonical: 'Comte de Rochefort', forms: Object.freeze(['rochefort', 'comte de rochefort']) }),
      Object.freeze({ canonical: 'Laporte', forms: Object.freeze(['laporte', 'la porte', 'm de laporte', 'm laporte']) }),
    ]),
  }),
  Object.freeze({
    id: 'dumas-marie-antoinette',
    label: 'Dumas Marie Antoinette Romances',
    works: Object.freeze([
      'joseph-balsamo',
      'le-collier-de-la-reine',
      'ange-pitou',
      'la-comtesse-de-charny',
      'chevalier-de-maison-rouge',
    ]),
    matchForms: false,
    strictMultiWord: false,
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Princesse de Lamballe', forms: Object.freeze(['princesse de lamballe', 'madame de lamballe']) }),
      Object.freeze({ canonical: 'Marie Antoinette', forms: Object.freeze(['marie antoinette', 'marie-antoinette', "l'autrichienne"]) }),
    ]),
  }),
  Object.freeze({
    id: 'dumas-valois',
    label: 'Dumas Valois Romances',
    works: Object.freeze(['la-reine-margot', 'la-dame-de-monsoreau', 'les-quarante-cinq']),
    matchForms: false,
    strictMultiWord: false,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'undset-kristin',
    label: 'Kristin Lavransdatter',
    works: Object.freeze(['kransen', 'husfrue', 'korset']),
    matchForms: false,
    strictMultiWord: false,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'galdos-episodios',
    label: 'Episodios Nacionales (Galdós)',
    works: Object.freeze(CATALOG_GALDOS_WORKS),
    matchForms: false,
    // 46-book cycle spanning 75 years: require >= 2 meaningful tokens (or regnal ordinal / estate)
    // to prevent bare Spanish given-name or common-surname collisions across generations.
    strictMultiWord: true,
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Gabriel de Araceli', forms: Object.freeze(['gabriel de araceli', 'gabriel araceli']) }),
      Object.freeze({ canonical: 'Salvador Monsalud', forms: Object.freeze(['salvador monsalud']) }),
      Object.freeze({ canonical: 'Don Quijote', forms: Object.freeze(['don quijote', 'd quijote', 'don quixote']) }),
    ]),
  }),
  Object.freeze({
    id: 'sienkiewicz-trilogy',
    label: 'Sienkiewicz Trilogy',
    works: Object.freeze(['with-fire-and-sword', 'the-deluge', 'pan-michael', 'fire-in-the-steppe']),
    matchForms: false,
    strictMultiWord: false,
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Pan Michael Volodyovski', forms: Object.freeze(['pan michael', 'volodyovski', 'michael volodyovski', 'pan michael volodyovski', 'pan volodyovski']) }),
      Object.freeze({ canonical: 'Pan Zagloba', forms: Object.freeze(['zagloba', 'pan zagloba']) }),
      Object.freeze({ canonical: 'Bogdan Hmelnitski', forms: Object.freeze(['hmelnitski', 'bogdan hmelnitski']) }),
      Object.freeze({ canonical: 'Prince Yeremi Vishnyevetski', forms: Object.freeze(['prince yeremi vishnyevetski', 'yeremi vishnyevetski', 'prince yeremi', 'yeremi']) }),
      Object.freeze({ canonical: 'Pan Nikolai Pototski', forms: Object.freeze(['pan pototski', 'pan nikolai pototski', 'nikolai pototski']) }),
      Object.freeze({ canonical: 'Pan Charnetski', forms: Object.freeze(['charnetski', 'pan charnetski', 'stefan charnetski']) }),
      Object.freeze({ canonical: 'Pan Yan Skshetuski', forms: Object.freeze(['pan yan', 'skshetuski', 'pan skshetuski', 'yan skshetuski']) }),
    ]),
  }),
  Object.freeze({
    id: 'rizal-novels',
    label: 'Rizal Novels',
    works: Object.freeze(['noli-me-tangere', 'el-filibusterismo']),
    matchForms: true,
    strictMultiWord: false,
    aliases: Object.freeze([
      Object.freeze({
        canonical: 'Crisóstomo Ibarra / Simoun',
        forms: Object.freeze([
          'ibarra',
          'crisostomo ibarra',
          'don crisostomo',
          'don crisostomo ibarra',
          'don juan crisostomo ibarra',
          'juan crisostomo ibarra',
          'juan crisostomo ibarra y magsalin',
          'simoun',
          'senor simoun',
        ]),
      }),
      Object.freeze({ canonical: 'Padre Damaso', forms: Object.freeze(['padre damaso', 'fray damaso']) }),
      Object.freeze({ canonical: 'Padre Sibyla', forms: Object.freeze(['padre sibyla', 'fray sibyla']) }),
      Object.freeze({ canonical: 'Padre Salvi', forms: Object.freeze(['padre salvi', 'fray salvi']) }),
      Object.freeze({ canonical: 'Capitan Tiago', forms: Object.freeze(['capitan tiago', 'don santiago de los santos']) }),
      Object.freeze({ canonical: 'Don Tiburcio de Espadaña', forms: Object.freeze(['don tiburcio', 'don tiburcio de espadana', 'de espadana']) }),
      Object.freeze({ canonical: 'Doña Victorina', forms: Object.freeze(['dona victorina', 'dona victorina de espadana']) }),
      Object.freeze({ canonical: 'Maria Clara', forms: Object.freeze(['maria clara']) }),
    ]),
  }),
  Object.freeze({
    id: 'trojan-epic-cycle',
    label: 'Trojan & Greek Epic Cycle',
    works: Object.freeze(['iliad', 'odyssey', 'quintus-fall-of-troy', 'aeneid', 'apollonius-argonautica']),
    matchForms: false,
    strictMultiWord: false,
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Odysseus', forms: Object.freeze(['odysseus', 'ulysses']) }),
      Object.freeze({ canonical: 'Zeus', forms: Object.freeze(['zeus', 'jupiter', 'jove']) }),
      Object.freeze({ canonical: 'Athena', forms: Object.freeze(['athena', 'athene', 'pallas athena', 'minerva']) }),
      Object.freeze({ canonical: 'Poseidon', forms: Object.freeze(['poseidon', 'neptune']) }),
      Object.freeze({ canonical: 'Hera', forms: Object.freeze(['hera', 'here', 'juno']) }),
      Object.freeze({ canonical: 'Aphrodite', forms: Object.freeze(['aphrodite', 'venus']) }),
      Object.freeze({ canonical: 'Ares', forms: Object.freeze(['ares', 'mars']) }),
      Object.freeze({ canonical: 'Artemis', forms: Object.freeze(['artemis', 'diana']) }),
      Object.freeze({ canonical: 'Hermes', forms: Object.freeze(['hermes', 'mercury']) }),
      Object.freeze({ canonical: 'Hephaestus', forms: Object.freeze(['hephaestus', 'hephaistos', 'vulcan']) }),
      Object.freeze({ canonical: 'Hades', forms: Object.freeze(['hades', 'pluto']) }),
      Object.freeze({ canonical: 'Heracles', forms: Object.freeze(['heracles', 'herakles', 'hercules']) }),
    ]),
  }),
  Object.freeze({
    id: 'norse-saga-cycle',
    label: 'Norse & Icelandic Sagas',
    works: Object.freeze([
      'heimskringla',
      'egils-saga',
      'eyrbyggja-saga',
      'eiriks-saga-rauda',
      'faereyinga-saga',
      'bandamanna-saga',
      'njals-saga',
      'laxdaela-saga',
      'grettis-saga',
      'orkneyinga-saga',
      'volsunga-saga',
      'gisla-saga',
      'gunnlaugs-saga',
      'haensna-thoris-saga',
      'havardar-saga',
      'heidarviga-saga',
    ]),
    matchForms: false,
    // Old Norse single-word given names (Egil, Thorstein, Olaf, Gunnar, Helgi, etc.) repeat
    // across dozens of unrelated Icelanders; require >= 2 tokens (patronymic/epithet/estate) or
    // explicit unique historical bynames.
    strictMultiWord: true,
    norseOrthography: true,
    uniqueBynames: Object.freeze(['karlsefni']),
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Snorri the Priest (Snorri Goði)', forms: Object.freeze(['snorri the priest', 'snorri godi', 'snorri gothi']) }),
      Object.freeze({ canonical: 'Harald Fairhair', forms: Object.freeze(['harald fairhair', 'harold fairhair', 'harald harfager', 'harald finehair']) }),
      Object.freeze({ canonical: 'Harald Gormsson', forms: Object.freeze(['harald gormson', 'harald gormsson', 'harold gormsson', 'harald bluetooth']) }),
      Object.freeze({ canonical: 'Olaf Tryggvason', forms: Object.freeze(['olaf tryggvason', 'olaf trygvason', 'olave tryggwesson', 'king olaf tryggvason']) }),
      Object.freeze({ canonical: 'Eirik the Red', forms: Object.freeze(['eric the red', 'eirik the red', 'eirik raudi']) }),
      Object.freeze({ canonical: 'Eirik the Victorious', forms: Object.freeze(['eric the victorious', 'eirik the victorious']) }),
      Object.freeze({ canonical: 'Leif Eiriksson', forms: Object.freeze(['leif eiriksson', 'leif ericsson', 'leif the lucky']) }),
    ]),
  }),
  Object.freeze({
    id: 'eddic-myth-cycle',
    label: 'Norse Eddas & Mythic Cycle',
    works: Object.freeze(['poetic-edda', 'prose-edda', 'volsunga-saga']),
    matchForms: false,
    strictMultiWord: false,
    eddicMyth: true,
    aliases: Object.freeze([
      Object.freeze({ canonical: 'Odin', forms: Object.freeze(['odin', 'othin']) }),
      Object.freeze({ canonical: 'Thor', forms: Object.freeze(['thor', 'asathor', 'asa thor']) }),
      Object.freeze({ canonical: 'Loki', forms: Object.freeze(['loki', 'loke']) }),
      Object.freeze({ canonical: 'Baldr', forms: Object.freeze(['baldr', 'balder']) }),
      Object.freeze({ canonical: 'Freyr', forms: Object.freeze(['freyr', 'frey']) }),
      Object.freeze({ canonical: 'Heimdall', forms: Object.freeze(['heimdall', 'heimdal']) }),
      Object.freeze({ canonical: 'Ymir', forms: Object.freeze(['ymir', 'ymer']) }),
      Object.freeze({ canonical: 'Fenrir', forms: Object.freeze(['fenrir', 'fenrer']) }),
      Object.freeze({ canonical: 'Sigurd', forms: Object.freeze(['sigurd', 'sigurth']) }),
      Object.freeze({ canonical: 'Ægir', forms: Object.freeze(['aegir', 'aeger', 'ægir', 'æger']) }),
      Object.freeze({ canonical: 'Skadi', forms: Object.freeze(['skadi', 'skathi', 'skade']) }),
      Object.freeze({ canonical: 'Njord', forms: Object.freeze(['njord', 'njorth', 'niord']) }),
      Object.freeze({ canonical: 'Idun', forms: Object.freeze(['idun', 'ithunn', 'idunn']) }),
      Object.freeze({ canonical: 'Bragi', forms: Object.freeze(['bragi', 'brage']) }),
      Object.freeze({ canonical: 'Hod', forms: Object.freeze(['hod', 'hoth', 'hoder', 'hodr']) }),
      Object.freeze({ canonical: 'Vidar', forms: Object.freeze(['vidar', 'vithar']) }),
      Object.freeze({ canonical: 'Vali', forms: Object.freeze(['vali', 'vale']) }),
      Object.freeze({ canonical: 'Mimir', forms: Object.freeze(['mimir', 'mimer']) }),
    ]),
  }),
])

// ---- Anti-collision name guards ---------------------------------------------------------------

// Leading honorifics / titles stripped when evaluating whether a name carries enough identifying
// tokens (e.g. "Don Carlos" -> core ["carlos"] -> rejected as generic single given name;
// "Don Tiburcio de Espadaña" -> core ["tiburcio", "espadana"] -> accepted!).
const HONORIFIC_PREFIX_TOKENS = new Set([
  'don', 'dona', 'd', 'da', 'sr', 'sra', 'senor', 'senora', 'senorita',
  'm', 'mr', 'mrs', 'ms', 'miss', 'monsieur', 'madame', 'mademoiselle', 'mlle', 'mme', 'messire', 'sieur',
  'sir', 'lord', 'lady', 'master', 'mistress', 'pan', 'pani', 'herr', 'frau', 'signor', 'signora',
  'king', 'queen', 'prince', 'princess', 'principe', 'princesa', 'princesse', 'emperor', 'emperador', 'empereur', 'tsar', 'czar', 'kaiser',
  'duke', 'duchess', 'duc', 'duchesse', 'duque', 'duquesa', 'count', 'countess', 'comte', 'comtesse', 'conde', 'condesa',
  'marquis', 'marquise', 'marques', 'marquesa', 'viscount', 'vicomte', 'baron', 'baroness', 'baronne', 'earl', 'jarl', 'chevalier',
  'pope', 'papa', 'cardinal', 'archbishop', 'bishop', 'abbe', 'padre', 'fray', 'father', 'brother', 'sister', 'sor',
  'general', 'marshal', 'marechal', 'admiral', 'colonel', 'major', 'captain', 'capitan', 'capitana', 'lieutenant', 'sergeant', 'doctor', 'dr', 'prof', 'professor',
  'the', 'young', 'old', 'little', 'great', 'good',
])

const HEREDITARY_TITLE_RE = /^(?:the\s+)?(?:duke|duchess|duc|duchesse|duque|earl|marquis|marquise|marques|marquesa|count|countess|comte|comtesse|conde|viscount|vicomte|baron|baroness|lord|lady)\s+(?:of|de|du|d['’])\s+/iu

// Cross-language historical mononym canonicalizer -> English canonical mononym
const MONONYM_CANONICAL_MAP = new Map([
  ['aristote', 'aristotle'],
  ['aristoteles', 'aristotle'],
  ['herodote', 'herodotus'],
  ['herodoto', 'herodotus'],
  ['platon', 'plato'],
  ['ciceron', 'cicero'],
  ['tacite', 'tacitus'],
  ['tacito', 'tacitus'],
  ['strabon', 'strabo'],
  ['virgile', 'virgil'],
  ['virgilio', 'virgil'],
  ['homere', 'homer'],
  ['homero', 'homer'],
  ['horacio', 'horace'],
  ['neron', 'nero'],
  ['machiavel', 'machiavelli'],
  ['carlomagno', 'charlemagne'],
  ['carlos el grande', 'charlemagne'],
  ['charles the great', 'charlemagne'],
  ['great charles', 'charlemagne'],
  ['jesucristo', 'jesus christ'],
])

const CONNECTOR_TOKENS = new Set(['de', 'del', 'la', 'las', 'los', 'le', 'les', 'du', 'des', 'da', 'di', 'van', 'von', 'of', 'the', 'y', 'e', 'el', 'al'])

// Bare titles / roles / religious epithets that must NEVER be merged as a person name on their own.
const BARE_TITLE_OR_COMMON_NOUNS = new Set([
  'king', 'queen', 'prince', 'princess', 'emperor', 'empress', 'pope', 'cardinal', 'archbishop', 'bishop',
  'duke', 'duchess', 'count', 'countess', 'marquis', 'marquise', 'viscount', 'baron', 'earl', 'jarl',
  'captain', 'general', 'colonel', 'major', 'admiral', 'marshal', 'doctor', 'professor', 'governor',
  'father', 'mother', 'brother', 'sister', 'padre', 'fray', 'abbe', 'priest', 'monk', 'friar', 'rabbi',
  'god', 'lord', 'savior', 'saviour', 'almighty', 'providence', 'heaven', 'devil', 'satan',
  'saint', 'sir', 'madame', 'monsieur', 'mademoiselle', 'senor', 'senora', 'don', 'dona', 'pan',
  'gascon', 'austria', 'france', 'spain', 'england', 'italy', 'germany', 'russia', 'prussia', 'rome', 'paris', 'london',
  // Common English nouns that appear in Edda vocabulary lists
  'sun', 'moon', 'earth', 'night', 'day', 'mist', 'saga', 'fate', 'life', 'lif', 've', 'vit', 'vak', 'volsungs',
])

// Generic single-word given names (across English, French, Spanish, German, Italian, Polish,
// Russian, Norse) that MUST NEVER be merged across works without a surname, patronymic,
// ordinal, estate, or QID.
export const GENERIC_SINGLE_GIVEN_NAMES = new Set([
  // English / German / French
  'john', 'jean', 'johann', 'johannes', 'hans', 'jan', 'ivan', 'giovanni', 'juan', 'juanito',
  'peter', 'pierre', 'pedro', 'pietro', 'piotr', 'petr', 'per',
  'paul', 'pablo', 'paolo', 'pavel',
  'james', 'jacques', 'jaime', 'diego', 'santiago', 'jacob', 'jakob', 'giacomo',
  'charles', 'carlos', 'karl', 'carlo', 'charlie',
  'louis', 'luis', 'ludwig', 'luigi', 'lewis',
  'henry', 'henri', 'enrique', 'heinrich', 'enrico', 'harry',
  'george', 'georges', 'jorge', 'georg', 'giorgio',
  'william', 'guillaume', 'guillermo', 'wilhelm', 'guglielmo',
  'richard', 'ricardo', 'edward', 'edouard', 'eduardo', 'robert', 'roberto',
  'thomas', 'tomas', 'tom', 'philip', 'philippe', 'felipe', 'filippo',
  'francis', 'francois', 'francisco', 'franz', 'francesco', 'paco',
  'joseph', 'jose', 'josef', 'giuseppe', 'pepe', 'pepa',
  'michael', 'michel', 'miguel', 'mikhail', 'martin', 'nicholas', 'nicolas', 'nikolai',
  'alexander', 'alexandre', 'alejandro', 'alessandro', 'frederick', 'frederic', 'federico', 'friedrich',
  'ferdinand', 'fernando', 'alfonso', 'alonso', 'antonio', 'antoine', 'anthony', 'anton',
  'manuel', 'manolo', 'rafael', 'raphael', 'gabriel', 'daniel', 'david', 'samuel', 'stephen', 'etienne', 'esteban',
  'andrew', 'andre', 'andres', 'matthew', 'mathieu', 'mateo', 'mark', 'marc', 'marcos', 'luke', 'luc', 'lucas',
  'albert', 'arthur', 'bernard', 'bernardo', 'christian', 'christopher', 'edmund', 'eric', 'eirik',
  'eugene', 'felix', 'gilbert', 'gregory', 'gregorio', 'guido', 'gustav', 'hector', 'hubert', 'hugo', 'hugh',
  'ignacio', 'julian', 'julius', 'jules', 'julio', 'laurence', 'lorenzo', 'laurent', 'leo', 'leon', 'leopold',
  'marcus', 'mario', 'maurice', 'max', 'maximilian', 'oliver', 'olivier', 'oscar', 'otto', 'patrick', 'ramon',
  'raymond', 'roger', 'roland', 'rudolf', 'sebastian', 'simon', 'theodore', 'victor', 'vincent', 'vicente', 'walter',
  // Female given names
  'mary', 'maria', 'marie', 'anna', 'anne', 'ana', 'ann', 'hannah', 'agnes', 'alice', 'amelia', 'antoinette',
  'beatrice', 'beatriz', 'blanche', 'blanca', 'carmen', 'caroline', 'carolina', 'catherine', 'catalina', 'charlotte',
  'carlota', 'clara', 'claire', 'constance', 'cristina', 'christina', 'diana', 'dolores', 'lola', 'dorothy',
  'eleanor', 'elena', 'helen', 'helena', 'helene', 'elizabeth', 'elisabeth', 'isabel', 'isabella', 'isabelle',
  'emily', 'emilie', 'emilia', 'emma', 'esther', 'eva', 'eve', 'florence', 'frances', 'francoise', 'francisca',
  'genevieve', 'gertrude', 'grace', 'henrietta', 'henriette', 'ines', 'inez', 'irene', 'jane', 'jeanne', 'joan',
  'juana', 'josephine', 'julia', 'julie', 'juliet', 'kate', 'laura', 'laure', 'leonor', 'louisa', 'louise', 'luisa',
  'lucia', 'lucy', 'lucie', 'madeleine', 'magdalena', 'margaret', 'marguerite', 'margarita', 'martha', 'marta',
  'matilda', 'mathilde', 'olga', 'pauline', 'paula', 'rachel', 'rebecca', 'rosa', 'rose', 'rosalie', 'ruth',
  'sarah', 'sara', 'sophia', 'sophie', 'sofia', 'susan', 'susanna', 'suzanne', 'teresa', 'theresa', 'therese',
  'victoria', 'virginia',
  // Common Old Norse given names
  'egil', 'thorstein', 'thorolf', 'thorir', 'thord', 'thorkel', 'thorkell', 'thorarin', 'thorvald', 'thorbrand',
  'thorgrim', 'thorlak', 'thorhall', 'thorgeir', 'thorgils', 'thormod', 'thorfinn', 'thora', 'thordis', 'thurid',
  'olaf', 'harald', 'harold', 'hakon', 'hacon', 'magnus', 'sigurd', 'sigmund', 'gunnar', 'gunnlaug', 'gudrun',
  'helgi', 'helga', 'bjorn', 'grim', 'einar', 'ketil', 'odd', 'hall', 'hallstein', 'brand', 'aud', 'snorri',
  'ingolf', 'ottar', 'bergthor', 'mar', 'aslak', 'glum', 'ragnhild', 'sigrid', 'yngvild', 'alfgeir', 'bodvar',
  'osvif', 'thorod', 'alof', 'vestar', 'gro', 'raven', 'thrand', 'uspak', 'grimolf', 'svein', 'knut', 'canute',
  // Generic Spanish / English surnames too common to merge solo without given name
  'gomez', 'perez', 'fernandez', 'garcia', 'lopez', 'martinez', 'rodriguez', 'sanchez', 'gonzalez', 'smith', 'jones', 'brown',
  // Miscellaneous common words / ambiguous classical first names
  'cesar', 'caesar', 'augustus', 'darius', 'cyrus', 'david', 'solomon', 'moses', 'abraham', 'joseph', 'john',
  'paul', 'peter', 'mary', 'herod', 'alexander', 'julian', 'constantine', 'helena', 'philip', 'antony', 'anthony',
  'elias', 'eloise', 'vladislav', 'boguslav', 'yeremi',
])

// Audited allowlist of genuinely distinctive, unique historical mononyms safe for Tier 1B
// missing-QID backfill (ONLY when 0 conflicting QIDs exist across all works AND era-compatible!).
export const UNIQUE_HISTORICAL_MONONYMS = new Set([
  'charlemagne', 'carlomagno',
  'napoleon', 'bonaparte',
  'aristotle', 'aristote', 'aristoteles',
  'herodotus', 'herodote', 'herodoto',
  'plato', 'platon',
  'socrates',
  'cicero', 'ciceron',
  'tacitus', 'tacite', 'tacito',
  'strabo', 'strabon',
  'virgil', 'virgile', 'virgilio',
  'homer', 'homere', 'homero',
  'sophocles', 'euripides', 'aeschylus', 'demosthenes', 'thucydides', 'xenophon',
  'pythagoras', 'archimedes', 'euclid', 'hippocrates', 'eratosthenes',
  'lucretius', 'seneca', 'horace', 'horacio', 'ovid', 'sappho',
  'cambyses', 'xerxes', 'cleopatra', 'hannibal', 'nero', 'neron',
  'tiberius', 'caligula', 'vespasian', 'diocletian', 'trajan', 'hadrian', 'attila',
  'voltaire', 'rousseau', 'diderot', 'montesquieu', 'descartes',
  'moliere', 'corneille', 'racine', 'montaigne', 'machiavelli', 'machiavel', 'cervantes', 'shakespeare',
  'beethoven', 'mozart', 'haydn', 'schiller', 'goya',
  'robespierre', 'marat', 'talleyrand', 'metternich', 'wellington',
  'richelieu', 'mazarin', 'colbert', 'turenne', 'concini',
  'zumalacarregui', 'espartero', 'mendizabal', 'canovas', 'sagasta', 'olozaga', 'narvaez',
  'jesucristo', 'karlsefni', 'magnentius', 'athanasius', 'jovian', 'procopius', 'lamartine',
  'desiderius', 'alcuin',
])

// Cross-language equivalents for multi-word regnal / historical names (applied ONLY when >= 2 tokens).
const MULTILINGUAL_REGNAL_MAP = new Map([
  ['henri', 'henry'],
  ['enrique', 'henry'],
  ['luis', 'louis'],
  ['carlos', 'charles'],
  ['felipe', 'philip'],
  ['philippe', 'philip'],
  ['jorge', 'george'],
  ['federico', 'frederick'],
  ['isabel', 'isabella'],
  ['fernando', 'ferdinand'],
  ['jose', 'joseph'],
  ['julio', 'julius'],
  ['cesar', 'caesar'],
  ['pio', 'pius'],
  ['alejandro', 'alexander'],
  ['pedro', 'peter'],
  ['pablo', 'paul'],
  ['juan', 'john'],
  ['maria', 'mary'],
  ['marie', 'mary'],
  ['antonieta', 'antoinette'],
  ['autriche', 'austria'],
  ['grande', 'great'],
  ['le', 'the'],
  ['el', 'the'],
  ['la', 'the'],
  ['d', 'of'],
  ['de', 'of'],
])

// Old Norse English-translation orthography normalizer (applied ONLY within norse-saga-cycle on
// multi-token names).
const NORSE_TOKEN_MAP = new Map([
  ['harold', 'harald'],
  ['eric', 'eirik'],
  ['eirick', 'eirik'],
  ['hacon', 'hakon'],
  ['haakon', 'hakon'],
  ['snorre', 'snorri'],
  ['olave', 'olaf'],
  ['olav', 'olaf'],
  ['gormsson', 'gormson'],
  ['trygvason', 'tryggvason'],
  ['tryggwesson', 'tryggvason'],
  ['tryggveson', 'tryggvason'],
  ['eiriksson', 'ericsson'],
  ['eriksson', 'ericsson'],
  ['harfager', 'fairhair'],
  ['finehair', 'fairhair'],
  ['gothi', 'godi'],
])

// ---- Name normalization & safety predicates ----------------------------------------------------

/** Normalizes a person name: transliterates Norse/European ligatures, NFKD diacritic strip,
 *  lowercase, keeps single-letter apostrophe prefixes joined (`O'Donnell` -> `odonnell`,
 *  `d'Artagnan` -> `dartagnan`), and collapses punctuation/whitespace. */
export function normalizePersonName(raw) {
  return String(raw ?? '')
    .replace(/[ðÐ]/gu, 'd')
    .replace(/[þÞ]/gu, 'th')
    .replace(/[æÆ]/gu, 'ae')
    .replace(/[œŒ]/gu, 'oe')
    .replace(/[øØ]/gu, 'o')
    .replace(/ß/gu, 'ss')
    .replace(/[łŁ]/gu, 'l')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[’‘`´]/gu, "'")
    // Join single-letter prefixes like O'Donnell / d'Artagnan / l'Autrichienne so they remain 1 token
    .replace(/\b([a-zA-Z])'(?=[a-zA-Z]{2,})/gu, '$1')
    .replace(/['’-]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
}

export function tokensOfName(raw) {
  const norm = normalizePersonName(raw)
  return norm ? norm.split(' ') : []
}

/** Strips leading honorifics/titles (`Don`, `M.`, `King`, etc.) while keeping substantive tokens. */
export function coreTokensOfName(raw) {
  const tokens = tokensOfName(raw)
  let start = 0
  while (start < tokens.length && HONORIFIC_PREFIX_TOKENS.has(tokens[start])) {
    start += 1
  }
  return tokens.slice(start)
}

/** Meaningful (non-connector, non-honorific) tokens in a name. */
export function meaningfulTokensOfName(raw) {
  return coreTokensOfName(raw).filter((tok) => !CONNECTOR_TOKENS.has(tok))
}

/** Whether a name has a regnal ordinal (`Louis XIV`, `Carlos IV`, `Henry III`, `Pius IX`). */
export function hasRegnalOrdinal(raw) {
  const core = coreTokensOfName(raw)
  return core.length >= 2 && ROMAN_ORDINAL_RE.test(core[core.length - 1])
}

// First-token set for genuine ambiguous compound given names (e.g. "Maria Theresa", "María Luisa",
// "María Ignacia", "Marie-Thérèse", "José María", "Juan Martín") so real First+Surname figures
// whose surname happens to be a given name ("Victor Hugo", "Walter Scott") are NOT suppressed.
const COMPOUND_GIVEN_FIRST_NAMES = new Set([
  'maria', 'marie', 'mary', 'ana', 'anna', 'anne',
  'jose', 'juan', 'jean', 'pierre', 'luis', 'carlos', 'francisco', 'pedro', 'miguel', 'antonio', 'manuel',
])

/**
 * Returns true if `raw` consists ONLY of an ambiguous compound given name (e.g. "Maria Theresa",
 * "María Luisa", "María Ignacia", "José María", "Juan Martín", "Marie-Thérèse") without a surname,
 * epithet ("Snorri the Priest"), estate ("Steinthor of Ere"), or regnal ordinal ("Louis XIV").
 */
export function isAmbiguousGivenNameOnly(raw) {
  if (hasRegnalOrdinal(raw)) return false
  const core = coreTokensOfName(raw)
  if (core.length === 0) return true
  // Epithet / byname / estate connectors distinguish a person ("Snorri the Priest", "Steinthor of Ere").
  if (core.includes('the') || core.includes('of')) return false
  const meaningful = core.filter((tok) => !CONNECTOR_TOKENS.has(tok))
  if (meaningful.length === 0) return true
  if (meaningful.some((tok) => tok === 'san' || tok === 'santa' || tok === 'st' || tok === 'saint')) return false
  if (meaningful.length === 1) return GENERIC_SINGLE_GIVEN_NAMES.has(meaningful[0])
  if (meaningful.length === 2) {
    return COMPOUND_GIVEN_FIRST_NAMES.has(meaningful[0]) && GENERIC_SINGLE_GIVEN_NAMES.has(meaningful[1])
  }
  return false
}

/**
 * Returns true if `raw` is a generic single given name, bare title, compound given name without
 * surname (`Maria Theresa`, `José María`), or honorific + generic given name (`Don Carlos`,
 * `Monsieur Louis`, `Archbishop`, `King`, `God`) that must NEVER be merged across books without
 * a surname, patronymic, ordinal, estate, or QID.
 */
export function isGenericSingleName(raw) {
  const norm = normalizePersonName(raw)
  if (!norm) return true
  if (BARE_TITLE_OR_COMMON_NOUNS.has(norm)) return true

  const core = coreTokensOfName(raw)
  if (core.length === 0) return true
  if (hasRegnalOrdinal(raw)) return false

  const meaningful = core.filter((tok) => !CONNECTOR_TOKENS.has(tok))
  if (meaningful.length === 0) return true
  if (meaningful.length === 1) {
    const single = meaningful[0]
    if (single.length <= 2) return true
    if (BARE_TITLE_OR_COMMON_NOUNS.has(single)) return true
    if (GENERIC_SINGLE_GIVEN_NAMES.has(single)) return true
    return false
  }
  // Multi-word name composed strictly of generic given names (e.g. "Maria Theresa", "María Luisa", "José María")
  if (isAmbiguousGivenNameOnly(raw)) return true
  return false
}

/** Whether a name carries a generational disambiguator (`the father`, `the son`, `the younger`). */
function generationalMarker(raw) {
  const norm = normalizePersonName(raw)
  if (/\b(?:the father|father|the elder|elder|senior|sr)\b/u.test(norm)) return 'elder'
  if (/\b(?:the son|son|the younger|younger|junior|jr)\b/u.test(norm)) return 'younger'
  return null
}

/** Canonicalizes multilingual multi-word regnal/historical names (`Julio César` -> `julius caesar`). */
function canonicalMultiWordKey(raw) {
  const core = coreTokensOfName(raw)
  if (core.length < 2) return null
  const meaningful = core.filter((tok) => !CONNECTOR_TOKENS.has(tok))
  if (meaningful.length < 2 && !hasRegnalOrdinal(raw)) return null
  return core.map((tok) => MULTILINGUAL_REGNAL_MAP.get(tok) ?? tok).join(' ')
}

/** Canonicalizes Norse multi-token names (`Harold Fairhair` -> `harald fairhair`). */
function canonicalNorseKey(raw) {
  const core = coreTokensOfName(raw)
  if (core.length < 2) return null
  return core.map((tok) => NORSE_TOKEN_MAP.get(tok) ?? tok).join(' ')
}

function slugifyId(text) {
  return normalizePersonName(text).replace(/\s+/gu, '-').replace(/[^a-z0-9-]/gu, '').replace(/-+/gu, '-').replace(/^-|-$/gu, '') || 'person'
}

// ---- Optional read-only source loaders ---------------------------------------------------------

function defaultPackSearchDirs(extraPacksDir = null) {
  if (extraPacksDir) {
    const resolved = resolve(extraPacksDir)
    return existsSync(resolved) ? [resolved] : []
  }
  const dirs = []
  const home = homedir()
  if (process.env.MINNEX_PACKS_DIR) dirs.push(resolve(process.env.MINNEX_PACKS_DIR))
  if (process.platform === 'darwin') {
    dirs.push(join(home, 'Library', 'Application Support', 'Minnex', 'Packs'))
    dirs.push(join(home, 'Library', 'Application Support', 'Memex', 'Packs'))
  } else if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    dirs.push(join(local, 'Minnex', 'Packs'))
    dirs.push(join(local, 'Memex', 'Packs'))
  } else {
    const xdg = process.env.XDG_DATA_HOME || join(home, '.local', 'share')
    dirs.push(join(xdg, 'minnex', 'packs'))
    dirs.push(join(xdg, 'memex', 'packs'))
  }
  return [...new Set(dirs)].filter((dir) => existsSync(dir))
}

function findPackFile(searchDirs, packName, filenameMatcher) {
  for (const base of searchDirs) {
    const packRoot = join(base, packName)
    if (!existsSync(packRoot)) continue
    let entries
    try {
      entries = readdirSync(packRoot, { withFileTypes: true })
    } catch {
      continue
    }
    // Check direct files first, then versioned subdirectories (most recent name first).
    for (const entry of entries) {
      if (entry.isFile() && filenameMatcher(entry.name)) return join(packRoot, entry.name)
    }
    const subdirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse()
    for (const sub of subdirs) {
      const subPath = join(packRoot, sub)
      let subEntries
      try {
        subEntries = readdirSync(subPath, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of subEntries) {
        if (entry.isFile() && filenameMatcher(entry.name)) return join(subPath, entry.name)
      }
    }
  }
  return null
}

/** Loads Wikidata lineage metadata (read-only) from reviewed-sources/lineage or installed Packs. */
export function loadLineageMetadata({ lineageDir = DEFAULT_LINEAGE_DIR, packSearchDirs = [] } = {}) {
  let gzPath = null
  if (lineageDir && existsSync(lineageDir)) {
    const files = readdirSync(lineageDir).filter((f) => f.endsWith('.json.gz')).sort().reverse()
    if (files.length > 0) gzPath = join(lineageDir, files[0])
  }
  if (!gzPath) {
    gzPath = findPackFile(packSearchDirs, 'lineage', (name) => name.endsWith('.json.gz'))
  }
  if (!gzPath) return { hasLineage: false, people: new Map() }

  try {
    const raw = JSON.parse(gunzipSync(readFileSync(gzPath)).toString('utf8'))
    const people = new Map()
    for (const [qid, info] of Object.entries(raw.people ?? {})) {
      if (!QID_RE.test(qid)) continue
      people.set(qid, {
        qid,
        label: info.label ?? null,
        born: Number.isInteger(info.born?.year) ? info.born.year : null,
        died: Number.isInteger(info.died?.year) ? info.died.year : null,
        enwiki: info.enwiki ?? null,
        source: 'lineage',
      })
    }
    return { hasLineage: true, people }
  } catch {
    return { hasLineage: false, people: new Map() }
  }
}

/** Loads offline notable-people metadata from server/corpus/notable-people.json. */
export function loadNotablePeopleMetadata(filePath = DEFAULT_NOTABLE_PEOPLE_PATH) {
  const people = new Map()
  if (!filePath || !existsSync(filePath)) return people
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'))
    for (const [qid, info] of Object.entries(raw.people ?? {})) {
      if (!QID_RE.test(qid)) continue
      people.set(qid, {
        qid,
        label: info.label ?? null,
        born: Number.isInteger(info.born) ? info.born : null,
        died: Number.isInteger(info.died) ? info.died : null,
        sitelinks: Number.isInteger(info.sitelinks) ? info.sitelinks : null,
        enwiki: info.enwiki ?? null,
        source: 'notable-people',
      })
    }
  } catch {
    // Graceful fallback
  }
  return people
}

/** Loads optional cached Wikidata entity records from a local JSONL cache (read-only unless fetching). */
export function loadCachedWikidataMetadata(cachePath = DEFAULT_WIKIDATA_CACHE_PATH) {
  const people = new Map()
  if (!cachePath || !existsSync(cachePath)) return people
  try {
    for (const line of readFileSync(cachePath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const rec = JSON.parse(line)
      if (!rec?.qid || !QID_RE.test(rec.qid)) continue
      people.set(rec.qid, rec)
    }
  } catch {
    // Graceful fallback
  }
  return people
}

/** Loads server/corpus/identity-exclusions.json (workId + normalized form exclusions). */
export function loadIdentityExclusions(filePath = DEFAULT_IDENTITY_EXCLUSIONS_PATH) {
  const set = new Set()
  if (!filePath || !existsSync(filePath)) return set
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'))
    for (const entry of raw.exclusions ?? []) {
      if (entry?.workId && entry?.form) {
        set.add(`${entry.workId}\0${normalizePersonName(entry.form)}`)
      }
    }
  } catch {
    // Graceful fallback
  }
  return set
}

/** Reads Bible TIPNR persons strictly read-only when installed; returns empty map when absent. */
export async function loadInstalledTipnrPeople(packSearchDirs = []) {
  const tgzPath = findPackFile(packSearchDirs, 'bible-evidence', (name) => /^step-bible.*\.tar\.gz$/u.test(name))
  if (!tgzPath) return { hasBible: false, peopleById: new Map() }

  let handle
  try {
    handle = await open(tgzPath, 'r')
    const members = await readTarGzipEntries(handle, (name) => TIPNR_MEMBER_RE.test(name))
    const buffer = [...members.values()][0]
    if (!buffer) return { hasBible: false, peopleById: new Map() }
    const parsed = parseTipnr(buffer.toString('utf8'))
    const peopleById = new Map()
    for (const node of parsed.nodes ?? []) {
      if (node.kind === 'person') {
        peopleById.set(node.id, {
          entityId: node.id,
          corpusId: 'bible',
          workId: 'bible',
          resourceId: 'bible-evidence',
          label: node.label,
        })
      }
    }
    return { hasBible: peopleById.size > 0, peopleById }
  } catch {
    return { hasBible: false, peopleById: new Map() }
  } finally {
    await handle?.close().catch(() => {})
  }
}

/** Reads Odyssey Recogito persons strictly read-only when installed; returns empty array when absent. */
export function loadInstalledOdysseyPeople(packSearchDirs = []) {
  const zipPath = findPackFile(packSearchDirs, 'odyssey-annotations', (name) => name === 'ancient-geographies.zip')
  if (!zipPath) return { hasOdyssey: false, records: [] }

  try {
    const parsed = parseAllBookEntities(readFileSync(zipPath))
    const records = (parsed.nodes ?? [])
      .filter((node) => node.kind === 'person')
      .map((node) => ({
        entityId: node.id,
        corpusId: 'odyssey',
        workId: 'odyssey',
        resourceId: 'odyssey-annotations',
        label: node.label,
        forms: [node.label],
        qid: null,
        setting: { startYear: -1200, endYear: -700 },
        externalUri: node.provenance?.find((p) => p.id === 'wikipedia')?.url ?? null,
      }))
    return { hasOdyssey: records.length > 0, records }
  } catch {
    return { hasOdyssey: false, records: [] }
  }
}

/** Reads Poetic & Prose Edda persons strictly read-only when installed; returns empty array when absent. */
export function loadInstalledEddaPeople(packSearchDirs = []) {
  const poeticPath = findPackFile(packSearchDirs, 'edda-editions', (name) => name === 'pg73533.txt')
  const prosePath = findPackFile(packSearchDirs, 'edda-editions', (name) => name === 'pg18947.txt')
  if (!poeticPath || !prosePath) return { hasEddas: false, records: [] }

  try {
    const poetic = poeticEddaAdapter.parseEdition(readFileSync(poeticPath))
    const prose = proseEddaAdapter.parseEdition(readFileSync(prosePath))
    const extract = (parsed, corpusId) => (parsed.entities ?? [])
      .filter((entity) => !entity.ambiguous && (entity.attestations?.length ?? 0) > 0 && entity.kind === 'person')
      .map((entity) => ({
        entityId: `${corpusId}:person:${entity.key}`,
        corpusId,
        workId: corpusId,
        resourceId: 'edda-editions',
        label: entity.label,
        forms: [entity.label],
        qid: null,
        corpusCategory: entity.corpusCategory ?? null,
        setting: null,
      }))
    const records = [...extract(poetic, 'poetic-edda'), ...extract(prose, 'prose-edda')]
    return { hasEddas: records.length > 0, records }
  } catch {
    return { hasEddas: false, records: [] }
  }
}

/** Builds catalog lookup for historical-literature works: workId -> { resourceId, setting, excludedParatextNames }. */
export function buildCatalogWorkLookup() {
  const resourceById = new Map(HISTORICAL_LITERATURE_RESOURCES.map((res) => [res.id, res]))
  const lookup = new Map()
  for (const work of HISTORICAL_LITERATURE_WORKS) {
    const resourceId = work.editions?.[0]?.resourceId ?? work.id
    const resource = resourceById.get(resourceId)
    const setting = (
      Number.isInteger(resource?.shelf?.startYear)
      && Number.isInteger(resource?.shelf?.endYear)
    )
      ? { startYear: resource.shelf.startYear, endYear: resource.shelf.endYear }
      : null
    const paratextNames = new Set()
    for (const author of work.authors ?? []) {
      const n = normalizePersonName(author)
      if (n) paratextNames.add(n)
    }
    if (resource?.validator?.translator) {
      const n = normalizePersonName(resource.validator.translator)
      if (n) paratextNames.add(n)
    }
    lookup.set(work.id, { resourceId, setting, paratextNames, seriesId: work.series?.id ?? null })
  }
  return lookup
}

/**
 * Collects all historical-literature person records:
 * - Hardcoded runtime reviewed lists for `three-musketeers` and `heimskringla` (matching the real
 *   runtime GraphNode IDs built by `buildThreeMusketeersGraph` and `buildHeimskringlaGraph`)
 * - All `<workId>.names.json` packs in `workNamesDir` (+ optional `stagingDir` overlay)
 */
export function collectHistoricalLiteratureRecords({
  workNamesDir = DEFAULT_WORK_NAMES_DIR,
  stagingDir = null,
  catalogLookup = buildCatalogWorkLookup(),
} = {}) {
  const records = []
  const workIdsFromFiles = new Set()

  // 1. Hardcoded runtime reviewed works (Three Musketeers + Heimskringla)
  const addReviewed = (workId, list, defaultSetting) => {
    const meta = catalogLookup.get(workId)
    const resourceId = meta?.resourceId ?? workId
    const setting = meta?.setting ?? defaultSetting
    for (const person of list) {
      records.push({
        entityId: `${workId}:person:${person.key}`,
        corpusId: HISTORICAL_LITERATURE_CORPUS_ID,
        workId,
        resourceId,
        label: person.label,
        forms: [...new Set([person.label, ...(person.matchNames ?? [])])],
        qid: person.qid ?? null,
        standing: person.standing ?? null,
        setting,
        source: 'reviewed-runtime',
      })
    }
  }
  addReviewed('three-musketeers', THREE_MUSKETEERS_PEOPLE, { startYear: 1625, endYear: 1628 })
  addReviewed('heimskringla', HEIMSKRINGLA_PEOPLE, { startYear: 850, endYear: 1177 })

  // 2. Scan reviewed work-names + optional staging overlay
  const packPaths = new Map()
  if (workNamesDir && existsSync(workNamesDir)) {
    for (const file of readdirSync(workNamesDir).filter((f) => f.endsWith('.names.json')).sort()) {
      const workId = file.replace(/\.names\.json$/u, '')
      packPaths.set(workId, join(workNamesDir, file))
      workIdsFromFiles.add(workId)
    }
  }
  if (stagingDir && existsSync(stagingDir)) {
    for (const file of readdirSync(stagingDir).filter((f) => f.endsWith('.names.json')).sort()) {
      const workId = file.replace(/\.names\.json$/u, '')
      packPaths.set(workId, join(stagingDir, file))
      workIdsFromFiles.add(workId)
    }
  }

  // Runtime graphs for `three-musketeers` and `heimskringla` are built from their reviewed modules
  // (edition.annotate takes precedence in chaptered-prose-adapter.mjs & corpus-registry.mjs).
  const HARDCODED_RUNTIME_WORKS = new Set(['three-musketeers', 'heimskringla'])

  for (const [workId, filePath] of [...packPaths.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (HARDCODED_RUNTIME_WORKS.has(workId)) continue
    let pack
    try {
      pack = withoutExcluded(JSON.parse(readFileSync(filePath, 'utf8')))
    } catch {
      continue
    }
    const meta = catalogLookup.get(workId)
    const resourceId = meta?.resourceId ?? workId
    const setting = (
      Number.isInteger(pack.setting?.startYear) && Number.isInteger(pack.setting?.endYear)
    )
      ? { startYear: pack.setting.startYear, endYear: pack.setting.endYear }
      : (meta?.setting ?? null)

    for (const person of pack.people ?? []) {
      if (!person?.key || !person?.label) continue
      records.push({
        entityId: `${workId}:person:${person.key}`,
        corpusId: HISTORICAL_LITERATURE_CORPUS_ID,
        workId,
        resourceId,
        label: person.label,
        forms: [...new Set([person.label, ...(person.matchNames ?? [])])],
        qid: person.identity?.qid ?? null,
        setting,
        source: 'work-names',
      })
    }
  }

  return { records, workNamesCount: workIdsFromFiles.size }
}

// ---- Optional polite Wikidata API fetch (only when --fetch-wikidata is passed) -----------------

async function fetchMissingWikidataMetadata(qids, existingMap, cachePath, { pauseMs = 350 } = {}) {
  const missing = [...new Set(qids)].filter((qid) => QID_RE.test(qid) && !existingMap.has(qid))
  if (missing.length === 0) return existingMap

  const sleep = (ms) => new Promise((res) => setTimeout(res, ms))
  const yearOf = (claims) => {
    const time = claims?.[0]?.mainsnak?.datavalue?.value?.time
    const match = time?.match(/^([+-])(\d+)-/u)
    return match ? (match[1] === '-' ? 1 - Number(match[2]) : Number(match[2])) : null
  }

  const fetchedLines = []
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50)
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&maxlag=5&languages=en|mul&props=labels|descriptions|claims|sitelinks&ids=${batch.join('|')}`
    let data = null
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await fetch(url, { headers: { 'user-agent': 'OfflineCorpusBuilder/1.0 (offline pack builder)' } })
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after')) || Math.min(30, 3 * 2 ** attempt)
        await sleep(retryAfter * 1000)
        continue
      }
      if (!response.ok) break
      const text = await response.text()
      try {
        data = JSON.parse(text)
      } catch {
        await sleep(3000 * (attempt + 1))
        continue
      }
      if (data?.error?.code === 'maxlag' || data?.error?.code === 'ratelimited') {
        await sleep(3000 * (attempt + 1))
        data = null
        continue
      }
      break
    }
    if (!data?.entities) continue
    for (const id of batch) {
      const entity = data.entities[id]
      const rec = {
        qid: id,
        missing: entity?.missing !== undefined,
        label: entity?.labels?.en?.value ?? entity?.labels?.mul?.value ?? null,
        desc: entity?.descriptions?.en?.value ?? null,
        born: yearOf(entity?.claims?.P569),
        died: yearOf(entity?.claims?.P570),
        p31: (entity?.claims?.P31 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean),
        sitelinks: Object.keys(entity?.sitelinks ?? {}).length,
        enwiki: entity?.sitelinks?.enwiki?.title ?? null,
      }
      existingMap.set(id, rec)
      fetchedLines.push(JSON.stringify(rec))
    }
    await sleep(pauseMs)
  }

  if (cachePath && fetchedLines.length > 0) {
    mkdirSync(dirname(cachePath), { recursive: true })
    const prior = existsSync(cachePath) ? readFileSync(cachePath, 'utf8') : ''
    writeFileSync(cachePath, `${prior}${prior && !prior.endsWith('\n') ? '\n' : ''}${fetchedLines.join('\n')}\n`, 'utf8')
  }
  return existingMap
}

// ---- Optional LLM verification for borderline candidates (--url + --model) ---------------------

async function verifyBorderlineWithLlm(candidates, { url, model }) {
  if (!url || !model || candidates.length === 0) return new Map()
  const decisions = new Map()
  const endpoint = `${url.replace(/\/+$/u, '')}/chat/completions`

  for (let i = 0; i < candidates.length; i += 20) {
    const batch = candidates.slice(i, i + 20)
    const promptLines = batch.map((c, idx) => (
      `${idx + 1}. id="${c.entityId}" work="${c.workId}" (${c.settingLabel}) name="${c.label}" -> candidate "${c.targetLabel}" (${c.qid}, ${c.targetYears})`
    ))
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 1024,
          chat_template_kwargs: { enable_thinking: false },
          messages: [
            {
              role: 'system',
              content: 'You verify historical person identity links across books. Respond ONLY with a JSON object mapping each item number (as string) to true if the book entity unambiguously refers to that exact historical figure, or false if uncertain, anachronistic, or a different person.',
            },
            {
              role: 'user',
              content: `Verify each candidate link (strict precision — answer false when unsure):\n${promptLines.join('\n')}`,
            },
          ],
        }),
      })
      if (!response.ok) continue
      const payload = await response.json()
      const content = payload.choices?.[0]?.message?.content ?? ''
      const jsonMatch = content.match(/\{[\s\S]*\}/u)
      if (!jsonMatch) continue
      const parsed = JSON.parse(jsonMatch[0])
      for (let j = 0; j < batch.length; j += 1) {
        const verdict = parsed[String(j + 1)]
        if (typeof verdict === 'boolean') decisions.set(batch[j].entityId, verdict)
      }
    } catch {
      // Fall back to deterministic rules when LLM endpoint is unreachable.
    }
  }
  return decisions
}

// ---- Pure 3-Tier Reconciliation Engine ---------------------------------------------------------

function mergeWikidataInfo(qid, lineageMap, notableMap, cachedWikidataMap) {
  const lin = lineageMap?.get(qid) ?? null
  const not = notableMap?.get(qid) ?? null
  const wd = cachedWikidataMap?.get(qid) ?? null
  if (!lin && !not && !wd) return null
  return {
    qid,
    label: lin?.label ?? not?.label ?? wd?.label ?? null,
    born: lin?.born ?? not?.born ?? wd?.born ?? null,
    died: lin?.died ?? not?.died ?? wd?.died ?? null,
    sitelinks: not?.sitelinks ?? wd?.sitelinks ?? null,
    p31: wd?.p31 ?? null,
    missing: Boolean(wd?.missing),
    inLineage: Boolean(lin),
    inNotable: Boolean(not),
  }
}

function chooseBestLabel(members, preferredLabel = null) {
  if (preferredLabel && preferredLabel.trim()) return preferredLabel.trim()
  const counts = new Map()
  for (const member of members) {
    const lbl = String(member.label ?? '').trim()
    if (!lbl) continue
    counts.set(lbl, (counts.get(lbl) ?? 0) + 1)
  }
  const isAllCaps = (s) => s.length >= 3 && s === s.toUpperCase() && s !== s.toLowerCase()
  const candidates = [...counts.entries()].sort((a, b) => (
    Number(isAllCaps(a[0])) - Number(isAllCaps(b[0]))
    || b[1] - a[1]
    || b[0].length - a[0].length
    || a[0].localeCompare(b[0])
  ))
  return candidates[0]?.[0] ?? members[0]?.label ?? 'Unknown'
}

function toClusterMember(record, matchMethod) {
  return {
    entityId: record.entityId,
    corpusId: record.corpusId,
    workId: record.workId,
    ...(record.resourceId ? { resourceId: record.resourceId } : {}),
    label: record.label,
    matchMethod,
  }
}

function distinctWorkCount(members) {
  return new Set(members.map((m) => `${m.corpusId}\0${m.workId}`)).size
}

/**
 * Pure, deterministic 3-tier cross-book person reconciliation over in-memory records.
 * Exported for unit tests and CLI execution without external dependencies.
 *
 * @param {{
 *   records: Array<object>,
 *   lineagePeople?: Map<string, object>,
 *   notablePeople?: Map<string, object>,
 *   cachedWikidata?: Map<string, object>,
 *   tipnrPeopleById?: Map<string, object>,
 *   identityExclusions?: Set<string>,
 *   catalogLookup?: Map<string, object>,
 *   cycles?: ReadonlyArray<object>,
 *   bibleBridge?: ReadonlyArray<object>,
 *   llmDecisions?: Map<string, boolean>,
 *   sources?: { workNamesCount: number, hasBible: boolean, hasLineage: boolean, hasOdyssey: boolean, hasEddas?: boolean },
 *   generatedAt?: string,
 * }} input
 */
export function reconcileCrossBookPeople({
  records = [],
  lineagePeople = new Map(),
  notablePeople = new Map(),
  cachedWikidata = new Map(),
  tipnrPeopleById = new Map(),
  identityExclusions = new Set(),
  catalogLookup = new Map(),
  cycles = LITERARY_CYCLES,
  bibleBridge = BIBLE_WIKIDATA_BRIDGE,
  odysseyBridge = ODYSSEY_WIKIDATA_BRIDGE,
  llmDecisions = new Map(),
  sources = { workNamesCount: 0, hasBible: false, hasLineage: false, hasOdyssey: false, hasEddas: false },
  generatedAt = new Date().toISOString(),
} = {}) {
  const anomalies = []
  const anomalousEntityIds = new Set()
  const excludedForIdentity = (record) => (record.forms ?? [record.label]).some((form) => (
    identityExclusions.has(`${record.workId}\0${normalizePersonName(form)}`)
  ))

  const isParatextCreditName = (record) => {
    const meta = catalogLookup.get(record.workId)
    if (!meta?.paratextNames || meta.paratextNames.size === 0) return false
    return meta.paratextNames.has(normalizePersonName(record.label))
  }

  const getWikidataInfo = (qid) => mergeWikidataInfo(qid, lineagePeople, notablePeople, cachedWikidata)

  // ---- Tier 1A: QID verification & homonym/anachronism audit ----

  const cleanQidRecords = new Map() // qid -> Array<record>
  const qidsByNormLabel = new Map() // normLabel -> Set<qid>
  const qidsByMultiWordKey = new Map() // canonicalMultiWordKey -> Set<qid>
  const qidsByNorseKey = new Map() // canonicalNorseKey -> Set<qid>
  const cleanRecordQid = new Map() // entityId -> verified qid

  const recordQidConflictName = (map, key, qid) => {
    if (!key) return
    if (!map.has(key)) map.set(key, new Set())
    map.get(key).add(qid)
  }

  for (const record of records) {
    const qid = record.qid
    if (!qid || !QID_RE.test(qid)) continue
    if (excludedForIdentity(record)) continue

    const info = getWikidataInfo(qid)
    const setting = record.setting

    // Audit 1: Born > 25 years after book's setting endYear -> homonym/anachronism trap!
    if (
      info?.born !== null
      && info?.born !== undefined
      && Number.isInteger(setting?.endYear)
      && info.born > setting.endYear + BORN_AFTER_SETTING_SLACK_YEARS
    ) {
      anomalies.push({
        entityId: record.entityId,
        workId: record.workId,
        label: record.label,
        qid,
        reason: 'born-after-book-setting',
        detail: `born ${info.born} vs book setting ${setting.startYear}..${setting.endYear}`,
      })
      anomalousEntityIds.add(record.entityId)
      continue
    }

    // Audit 2: Non-person Wikidata item (e.g. battle, book, place)
    if (info?.p31 && info.p31.length > 0 && !info.p31.some((cls) => PERSON_LIKE_P31.has(cls))) {
      anomalies.push({
        entityId: record.entityId,
        workId: record.workId,
        label: record.label,
        qid,
        reason: 'non-person-wikidata-item',
        detail: `Wikidata P31 classes [${info.p31.join(', ')}] do not represent a person`,
      })
      anomalousEntityIds.add(record.entityId)
      continue
    }

    // Audit 3: 0-sitelink undated Wikidata stub (not in lineage or notable-people)
    if (
      info
      && !info.inLineage
      && !info.inNotable
      && (info.missing || (info.sitelinks === 0 && info.born === null && info.died === null))
    ) {
      anomalies.push({
        entityId: record.entityId,
        workId: record.workId,
        label: record.label,
        qid,
        reason: info.missing ? 'missing-wikidata-item' : 'unverified-wikidata-stub',
        detail: info.missing
          ? `Wikidata item ${qid} does not exist`
          : `Wikidata item ${qid} has 0 sitelinks and no lifespan dates`,
      })
      anomalousEntityIds.add(record.entityId)
      continue
    }

    cleanRecordQid.set(record.entityId, qid)
    if (!cleanQidRecords.has(qid)) cleanQidRecords.set(qid, [])
    cleanQidRecords.get(qid).push(record)

    const norm = normalizePersonName(record.label)
    recordQidConflictName(qidsByNormLabel, norm, qid)
    const mwKey = canonicalMultiWordKey(record.label)
    if (mwKey) recordQidConflictName(qidsByMultiWordKey, mwKey, qid)
    const norseKey = canonicalNorseKey(record.label)
    if (norseKey) recordQidConflictName(qidsByNorseKey, norseKey, qid)
  }

  // ---- Tier 1B: Audited missing-QID backfill (`verified-name-era`) ----
  // Build unambiguous name -> qid maps ONLY for names with 0 conflicting QIDs across ALL works.

  // Track the earliest setting startYear of direct QID-tagged records per QID (offline anachronism
  // guard when Wikidata birth year is unknown) AND fuller names per QID (to avoid backfilling
  // bare compound surnames like "Alcalá Galiano" onto a specific son/father "Dionisio Alcalá Galiano").
  const earliestDirectSettingStartByQid = new Map()
  const fullerCoreNamesByQid = new Map()
  for (const [qid, list] of cleanQidRecords) {
    let minStart = Infinity
    const fullNames = new Set()
    for (const rec of list) {
      if (Number.isInteger(rec.setting?.startYear) && rec.setting.startYear < minStart) {
        minStart = rec.setting.startYear
      }
      const core = coreTokensOfName(rec.label).join(' ')
      if (core) fullNames.add(core)
      const mw = canonicalMultiWordKey(rec.label)
      if (mw) fullNames.add(mw)
    }
    const info = getWikidataInfo(qid)
    if (info?.label) {
      const core = coreTokensOfName(info.label).join(' ')
      if (core) fullNames.add(core)
      const mw = canonicalMultiWordKey(info.label)
      if (mw) fullNames.add(mw)
    }
    if (minStart < Infinity) earliestDirectSettingStartByQid.set(qid, minStart)
    fullerCoreNamesByQid.set(qid, [...fullNames])
  }

  // Returns true if `candidateCore` is strictly a trailing surname suffix of a fuller name on this
  // QID (e.g. "alcala galiano" vs "dionisio alcala galiano", "lopez de ayala" vs "jeronimo lopez de ayala")
  // and NOT a curated historical mononym.
  const isBareSurnameSuffixOfQid = (candidateCore, qid) => {
    if (UNIQUE_HISTORICAL_MONONYMS.has(candidateCore)) return false
    if (hasRegnalOrdinal(candidateCore)) return false
    const formsToTest = [candidateCore]
    const mw = canonicalMultiWordKey(candidateCore)
    if (mw && mw !== candidateCore) formsToTest.push(mw)
    const fullNames = fullerCoreNamesByQid.get(qid) ?? []
    return formsToTest.some((cand) => fullNames.some((full) => full.length > cand.length && full.endsWith(` ${cand}`)))
  }

  const uniqueNormToQid = new Map()
  for (const [norm, qidSet] of qidsByNormLabel) {
    if (qidSet.size !== 1) continue
    if (isGenericSingleName(norm) && !UNIQUE_HISTORICAL_MONONYMS.has(norm)) continue
    const [qid] = qidSet
    const coreStr = coreTokensOfName(norm).join(' ')
    if (isBareSurnameSuffixOfQid(coreStr, qid)) continue
    const meaningful = meaningfulTokensOfName(norm)
    if (meaningful.length >= 2 || hasRegnalOrdinal(norm) || UNIQUE_HISTORICAL_MONONYMS.has(norm)) {
      uniqueNormToQid.set(norm, qid)
      const canonicalMono = MONONYM_CANONICAL_MAP.get(norm)
      if (canonicalMono && !uniqueNormToQid.has(canonicalMono)) uniqueNormToQid.set(canonicalMono, qid)
    }
  }

  const uniqueMultiWordToQid = new Map()
  for (const [mwKey, qidSet] of qidsByMultiWordKey) {
    if (qidSet.size !== 1) continue
    if (isGenericSingleName(mwKey)) continue
    const [qid] = qidSet
    if (isBareSurnameSuffixOfQid(mwKey, qid)) continue
    uniqueMultiWordToQid.set(mwKey, qid)
  }

  // Also index unambiguous Wikidata/lineage canonical labels of QIDs already attested in the corpus
  // (e.g., if one work has "Napoleón Bonaparte" -> Q517, lineage label "Napoleon" also maps cleanly
  // when 0 conflicting QIDs claim "napoleon").
  for (const qid of cleanQidRecords.keys()) {
    const info = getWikidataInfo(qid)
    if (!info?.label) continue
    const norm = normalizePersonName(info.label)
    const existingConflict = qidsByNormLabel.get(norm)
    if (existingConflict && (existingConflict.size > 1 || !existingConflict.has(qid))) continue
    if (UNIQUE_HISTORICAL_MONONYMS.has(norm) && !uniqueNormToQid.has(norm)) {
      uniqueNormToQid.set(norm, qid)
    }
    const mwKey = canonicalMultiWordKey(info.label)
    if (mwKey && !isGenericSingleName(mwKey)) {
      const mwConflict = qidsByMultiWordKey.get(mwKey)
      if (!mwConflict || (mwConflict.size === 1 && mwConflict.has(qid))) {
        if (!uniqueMultiWordToQid.has(mwKey)) uniqueMultiWordToQid.set(mwKey, qid)
      }
    }
  }

  const qidClusterMembers = new Map() // qid -> Map<entityId, { record, matchMethod }>
  const entityClusterOwner = new Map() // entityId -> clusterKey

  for (const [qid, list] of cleanQidRecords) {
    const memberMap = new Map()
    for (const record of list) {
      memberMap.set(record.entityId, { record, matchMethod: 'qid' })
    }
    qidClusterMembers.set(qid, memberMap)
  }

  // Evaluate unlinked records for Tier 1B verified-name-era backfill
  for (const record of records) {
    if (record.qid || anomalousEntityIds.has(record.entityId)) continue
    if (excludedForIdentity(record) || isParatextCreditName(record)) continue
    if (record.corpusId === 'poetic-edda' || record.corpusId === 'prose-edda' || record.corpusId === 'odyssey') continue

    const norm = normalizePersonName(record.label)
    if (!norm || BARE_TITLE_OR_COMMON_NOUNS.has(norm)) continue
    // Never backfill generational-disambiguated names ("Buckingham the son") onto a generic label
    if (generationalMarker(record.label)) continue

    const canonicalMono = MONONYM_CANONICAL_MAP.get(norm) ?? norm
    let targetQid = uniqueNormToQid.get(norm) ?? uniqueNormToQid.get(canonicalMono) ?? null
    if (!targetQid) {
      const mwKey = canonicalMultiWordKey(record.label)
      if (mwKey) targetQid = uniqueMultiWordToQid.get(mwKey) ?? null
    }
    if (!targetQid) continue

    // Check optional LLM decision if caller ran borderline verification
    if (llmDecisions.has(record.entityId) && llmDecisions.get(record.entityId) === false) continue

    const info = getWikidataInfo(targetQid)
    const setting = record.setting

    // Era compatibility gate: if target QID's birth year is known and book setting is known,
    // require setting.endYear >= born - 25!
    if (
      info?.born !== null
      && info?.born !== undefined
      && Number.isInteger(setting?.endYear)
      && setting.endYear < info.born - BORN_AFTER_SETTING_SLACK_YEARS
    ) {
      continue
    }

    // Offline era fallback: when target QID's birth year is UNKNOWN, never backfill backwards
    // into an earlier historical setting (prevents e.g. Victor Hugo 1880s -> Cinq-Mars 1640s).
    if (
      (info?.born === null || info?.born === undefined)
      && Number.isInteger(setting?.endYear)
      && earliestDirectSettingStartByQid.has(targetQid)
      && setting.endYear < earliestDirectSettingStartByQid.get(targetQid) - BORN_AFTER_SETTING_SLACK_YEARS
    ) {
      continue
    }

    // Hereditary peerage guard: never backfill a hereditary title ("Duke of Buckingham") onto
    // a predecessor who died > 25 years before this book's setting starts!
    if (
      HEREDITARY_TITLE_RE.test(record.label)
      && info?.died !== null
      && info?.died !== undefined
      && Number.isInteger(setting?.startYear)
      && setting.startYear > info.died + BORN_AFTER_SETTING_SLACK_YEARS
    ) {
      continue
    }

    // Extra safety for single-word mononyms: if birth year is completely unknown, require the
    // QID to be attested directly in >= 1 work with sitelinks >= 25 (or lineage/notable), so an
    // obscure undated single-word QID never pulls in unrelated names.
    const isMononymMatch = meaningfulTokensOfName(norm).length < 2 && !hasRegnalOrdinal(norm)
    if (isMononymMatch && !UNIQUE_HISTORICAL_MONONYMS.has(norm) && !UNIQUE_HISTORICAL_MONONYMS.has(canonicalMono)) continue
    if (isMononymMatch && info && info.born === null && !info.inLineage && !info.inNotable && (info.sitelinks ?? 0) < 25) {
      continue
    }

    const memberMap = qidClusterMembers.get(targetQid)
    if (memberMap && !memberMap.has(record.entityId)) {
      memberMap.set(record.entityId, { record, matchMethod: 'verified-name-era' })
    }
  }

  // ---- Tier 2B: Verified Odyssey Homeric Mythological Bridge ----
  // Only activates when installed `odyssey-annotations` actually contains the exact `odysseyId`.
  const odysseyRecordById = new Map(
    records.filter((r) => r.corpusId === 'odyssey').map((r) => [r.entityId, r]),
  )
  const odysseyLinkedQids = new Set()
  if (odysseyRecordById.size > 0 && Array.isArray(odysseyBridge)) {
    for (const bridge of odysseyBridge) {
      const odyRec = odysseyRecordById.get(bridge.odysseyId)
      if (!odyRec) continue
      const formSet = new Set(bridge.forms.map(normalizePersonName))
      const matched = records.filter((rec) => (
        rec.corpusId !== 'odyssey'
        && rec.corpusId !== 'poetic-edda'
        && rec.corpusId !== 'prose-edda'
        && !anomalousEntityIds.has(rec.entityId)
        && (!cleanRecordQid.has(rec.entityId) || cleanRecordQid.get(rec.entityId) === bridge.qid)
        && formSet.has(normalizePersonName(rec.label))
      ))
      if (matched.length === 0) continue

      let memberMap = qidClusterMembers.get(bridge.qid)
      if (!memberMap) {
        memberMap = new Map()
        qidClusterMembers.set(bridge.qid, memberMap)
      }
      memberMap.set(odyRec.entityId, { record: odyRec, matchMethod: 'odyssey-bridge' })
      for (const rec of matched) {
        if (!memberMap.has(rec.entityId)) {
          memberMap.set(rec.entityId, {
            record: rec,
            matchMethod: cleanRecordQid.get(rec.entityId) === bridge.qid ? 'qid' : 'verified-name-era',
          })
        }
      }
      odysseyLinkedQids.add(bridge.qid)
    }
  }

  // ---- Tier 2: Bible TIPNR <-> Wikidata Bridge ----

  const bibleLinkedQids = new Set()
  if (tipnrPeopleById && tipnrPeopleById.size > 0) {
    for (const bridge of bibleBridge) {
      const tipnrMember = tipnrPeopleById.get(bridge.tipnrId)
      if (!tipnrMember) continue // STRICT: never emit a Bible member unless verified in installed TIPNR!

      const existingMap = qidClusterMembers.get(bridge.qid)
      if (!existingMap || existingMap.size === 0) continue

      // Must have at least 1 non-Bible member linked to this verified QID
      const hasNonBible = [...existingMap.values()].some(({ record }) => record.corpusId !== 'bible')
      if (!hasNonBible) continue

      existingMap.set(tipnrMember.entityId, {
        record: {
          entityId: tipnrMember.entityId,
          corpusId: 'bible',
          workId: 'bible',
          resourceId: tipnrMember.resourceId ?? 'bible-evidence',
          label: tipnrMember.label,
        },
        matchMethod: 'bible-tipnr-bridge',
      })
      bibleLinkedQids.add(bridge.qid)
    }
  }

  // ---- Materialize Tier 1 + Tier 2 clusters (>= 2 distinct works) ----
  // Keep track of single-work QIDs too, so Tier 3 can attach cycle matches to them if appropriate!

  const clusters = []
  const clusterById = new Map()
  const clusterByQid = new Map()

  for (const [qid, memberMap] of qidClusterMembers) {
    const entries = [...memberMap.values()]
    const memberObjects = entries.map(({ record, matchMethod }) => toClusterMember(record, matchMethod))
    if (distinctWorkCount(memberObjects) < 2) continue

    const directQidWorks = new Set(
      entries
        .filter(({ matchMethod }) => matchMethod === 'qid')
        .map(({ record }) => `${record.corpusId}\0${record.workId}`),
    )

    let basis
    if (bibleLinkedQids.has(qid)) basis = 'bible-wikidata'
    else if (directQidWorks.size >= 2) basis = 'wikidata'
    else basis = 'verified-name'

    const info = getWikidataInfo(qid)
    const bridgeEntry = bibleBridge.find((b) => b.qid === qid) ?? odysseyBridge.find((b) => b.qid === qid)
    const label = chooseBestLabel(memberObjects, info?.label ?? bridgeEntry?.label ?? null)
    const id = `cross:wikidata:${qid}`
    const cluster = {
      id,
      label,
      qid,
      basis,
      members: memberObjects,
    }
    clusters.push(cluster)
    clusterById.set(id, cluster)
    clusterByQid.set(qid, cluster)
    for (const member of memberObjects) entityClusterOwner.set(member.entityId, id)
  }

  // ---- Tier 3: Explicit Literary Cycle / Trilogy Character Reconciliation ----

  const recordsByWork = new Map()
  for (const record of records) {
    if (!recordsByWork.has(record.workId)) recordsByWork.set(record.workId, [])
    recordsByWork.get(record.workId).push(record)
  }

  // Helper: check if two record sets have conflicting clean QIDs
  const cleanQidOf = (record) => cleanRecordQid.get(record.entityId) ?? null

  for (const cycle of cycles) {
    const presentWorks = cycle.works.filter((wid) => recordsByWork.has(wid))
    if (presentWorks.length < 2) continue

    const cycleRecords = presentWorks.flatMap((wid) => recordsByWork.get(wid))
      .filter((record) => !anomalousEntityIds.has(record.entityId) && !isParatextCreditName(record))

    // Map cycle bucket key -> { canonicalLabel, members: Map<entityId, { record, matchMethod }> }
    const buckets = new Map()
    const assignedInCycle = new Set()

    const addToBucket = (bucketKey, canonicalLabel, record, matchMethod) => {
      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, { canonicalLabel, members: new Map() })
      }
      const bucket = buckets.get(bucketKey)
      if (!bucket.members.has(record.entityId)) {
        bucket.members.set(record.entityId, { record, matchMethod })
      }
      assignedInCycle.add(record.entityId)
    }

    // 3A. Explicit curated cycle aliases (e.g. d'Artagnan, Crisóstomo Ibarra / Simoun,
    // Snorri the Priest, Olaf Tryggvason, Odin/Othin, Odysseus/Ulysses)
    const aliasFormToDef = new Map()
    for (const aliasDef of cycle.aliases ?? []) {
      for (const form of aliasDef.forms) {
        aliasFormToDef.set(normalizePersonName(form), aliasDef)
      }
    }

    for (const record of cycleRecords) {
      const candidateForms = cycle.matchForms
        ? [record.label, ...(record.forms ?? [])]
        : [record.label]
      let matchedDef = null
      for (const form of candidateForms) {
        const def = aliasFormToDef.get(normalizePersonName(form))
        if (def) { matchedDef = def; break }
      }
      if (!matchedDef) continue
      // Generational guard: never merge "the son" / "the father" into the unqualified alias
      if (generationalMarker(record.label)) continue
      const bucketKey = `alias:${slugifyId(matchedDef.canonical)}`
      addToBucket(bucketKey, matchedDef.canonical, record, 'cycle-alias')
    }

    // 3B. Exact normalized canonical name matching within the cycle
    const uniqueBynames = new Set((cycle.uniqueBynames ?? []).map(normalizePersonName))
    const byKey = new Map() // matchKey -> Array<record>

    for (const record of cycleRecords) {
      if (assignedInCycle.has(record.entityId)) continue
      if (generationalMarker(record.label)) continue

      const norm = normalizePersonName(record.label)
      if (!norm || BARE_TITLE_OR_COMMON_NOUNS.has(norm)) continue

      let matchKey = null
      if (cycle.norseOrthography) {
        const norseKey = canonicalNorseKey(record.label)
        if (norseKey && !isGenericSingleName(norseKey)) matchKey = norseKey
        else if (uniqueBynames.has(norm)) matchKey = norm
      } else if (cycle.eddicMyth) {
        if (!BARE_TITLE_OR_COMMON_NOUNS.has(norm) && !GENERIC_SINGLE_GIVEN_NAMES.has(norm) && norm.length >= 3) {
          matchKey = norm
        }
      } else if (cycle.strictMultiWord) {
        const meaningful = meaningfulTokensOfName(record.label)
        if ((meaningful.length >= 2 || hasRegnalOrdinal(record.label)) && !isGenericSingleName(record.label)) {
          matchKey = coreTokensOfName(record.label).join(' ')
        }
      } else {
        if (!isGenericSingleName(record.label)) {
          // Strip leading honorifics only when >= 2 core tokens remain, otherwise keep exact norm
          // (so "Padre Salvi" / "Capitan Tiago" / "Zagloba" stay intact and never collide).
          matchKey = norm
        }
      }

      if (!matchKey) continue
      if (!byKey.has(matchKey)) byKey.set(matchKey, [])
      byKey.get(matchKey).push(record)
    }

    for (const [matchKey, list] of byKey) {
      if (new Set(list.map((r) => r.workId)).size < 2) continue

      // For Eddic mythological matching, verify corpusCategory does not conflict
      // (e.g. never merge Poetic Edda `Var` dwarf with Prose Edda `Var` deity).
      if (cycle.eddicMyth) {
        const categories = new Set(list.map((r) => r.corpusCategory).filter(Boolean))
        if (categories.size > 1) continue
      }

      const method = cycle.eddicMyth ? 'edda-myth' : 'cycle-name'
      const bucketKey = `name:${slugifyId(matchKey)}`
      for (const record of list) {
        addToBucket(bucketKey, null, record, method)
      }
    }

    // 3C. Finalize cycle buckets with strict anti-collision & QID-compatibility checks
    for (const [bucketKey, bucket] of buckets) {
      const entries = [...bucket.members.values()]
      const distinctWorks = new Set(entries.map(({ record }) => `${record.corpusId}\0${record.workId}`))
      if (distinctWorks.size < 2) continue

      // NEVER merge two records carrying DIFFERENT Wikidata QIDs!
      const qidsPresent = new Set(
        entries.map(({ record }) => cleanQidOf(record)).filter(Boolean),
      )
      // Also check existing Tier 1/2 cluster ownership of any member in this bucket
      const existingClusters = new Set(
        entries.map(({ record }) => entityClusterOwner.get(record.entityId)).filter(Boolean),
      )
      for (const cid of existingClusters) {
        const c = clusterById.get(cid)
        if (c?.qid) qidsPresent.add(c.qid)
      }
      if (qidsPresent.size > 1) continue

      // If any member already belongs to an existing Tier 1/2 QID cluster, attach the remaining
      // compatible unowned members from this cycle bucket directly into that QID cluster
      // (preserving single-cluster-per-entity invariant!).
      if (existingClusters.size === 1) {
        const [targetClusterId] = existingClusters
        const targetCluster = clusterById.get(targetClusterId)
        for (const { record, matchMethod } of entries) {
          if (entityClusterOwner.has(record.entityId)) continue
          // Era compatibility check if target cluster has a QID with known birth year
          if (targetCluster.qid) {
            const info = getWikidataInfo(targetCluster.qid)
            if (
              info?.born !== null
              && info?.born !== undefined
              && Number.isInteger(record.setting?.endYear)
              && record.setting.endYear < info.born - BORN_AFTER_SETTING_SLACK_YEARS
            ) {
              continue
            }
          }
          targetCluster.members.push(toClusterMember(record, matchMethod))
          entityClusterOwner.set(record.entityId, targetClusterId)
        }
        continue
      }
      if (existingClusters.size > 1) continue // Never merge two distinct existing clusters silently

      // Brand-new Tier 3 cycle cluster (no member owned by any prior cluster)
      const unownedEntries = entries.filter(({ record }) => !entityClusterOwner.has(record.entityId))
      if (new Set(unownedEntries.map(({ record }) => `${record.corpusId}\0${record.workId}`)).size < 2) continue

      let singleQid = qidsPresent.size === 1 ? [...qidsPresent][0] : null
      // Bare compound-surname guard inside cycles: if one member carries a specific QID whose
      // fuller name includes a given name (e.g. Dionisio Alcalá Galiano Q1626617 in Trafalgar)
      // while the bucket matches only the bare surname ("Alcalá Galiano"), do NOT merge that
      // QID-pinned father/son with undated bare-surname mentions from later decades!
      if (singleQid && bucketKey.startsWith('name:')) {
        const sampleCore = coreTokensOfName(unownedEntries[0].record.label).join(' ')
        if (sampleCore && isBareSurnameSuffixOfQid(sampleCore, singleQid)) {
          const withoutPinned = unownedEntries.filter(({ record }) => cleanQidOf(record) !== singleQid)
          if (new Set(withoutPinned.map(({ record }) => `${record.corpusId}\0${record.workId}`)).size < 2) continue
          unownedEntries.length = 0
          unownedEntries.push(...withoutPinned)
          singleQid = null
        }
      }
      // Hereditary peerage guard inside cycles: never merge a hereditary peerage title
      // ("Duke of Buckingham") with a predecessor who died > 25 years before the sequel's setting!
      if (singleQid) {
        const qInfo = getWikidataInfo(singleQid)
        if (qInfo?.died !== null && qInfo?.died !== undefined) {
          const filtered = unownedEntries.filter(({ record }) => !(
            !cleanQidOf(record)
            && HEREDITARY_TITLE_RE.test(record.label)
            && Number.isInteger(record.setting?.startYear)
            && record.setting.startYear > qInfo.died + BORN_AFTER_SETTING_SLACK_YEARS
          ))
          if (new Set(filtered.map(({ record }) => `${record.corpusId}\0${record.workId}`)).size < 2) continue
          unownedEntries.length = 0
          unownedEntries.push(...filtered)
        }
      }
      // Ensure QID isn't already owned by another cluster
      if (singleQid && clusterByQid.has(singleQid)) {
        const targetCluster = clusterByQid.get(singleQid)
        for (const { record, matchMethod } of unownedEntries) {
          targetCluster.members.push(toClusterMember(record, matchMethod))
          entityClusterOwner.set(record.entityId, targetCluster.id)
        }
        continue
      }

      const memberObjects = unownedEntries.map(({ record, matchMethod }) => (
        toClusterMember(record, cleanQidOf(record) && singleQid ? 'qid' : matchMethod)
      ))
      const slug = bucketKey.replace(/^(?:alias|name):/u, '')
      const id = `cross:cycle:${cycle.id}:${slug}`
      if (clusterById.has(id)) continue

      const label = chooseBestLabel(memberObjects, bucket.canonicalLabel)
      const cluster = {
        id,
        label,
        ...(singleQid ? { qid: singleQid } : {}),
        basis: 'cycle',
        cycleId: cycle.id,
        members: memberObjects,
      }
      clusters.push(cluster)
      clusterById.set(id, cluster)
      if (singleQid) clusterByQid.set(singleQid, cluster)
      for (const member of memberObjects) entityClusterOwner.set(member.entityId, id)
    }
  }

  // ---- Deterministic sorting & stats ----

  for (const cluster of clusters) {
    cluster.members.sort((left, right) => (
      left.workId.localeCompare(right.workId)
      || left.entityId.localeCompare(right.entityId)
    ))
  }

  clusters.sort((left, right) => (
    distinctWorkCount(right.members) - distinctWorkCount(left.members)
    || right.members.length - left.members.length
    || left.id.localeCompare(right.id)
  ))

  anomalies.sort((left, right) => (
    left.workId.localeCompare(right.workId)
    || left.entityId.localeCompare(right.entityId)
    || left.qid.localeCompare(right.qid)
  ))

  const byBasis = { wikidata: 0, 'bible-wikidata': 0, cycle: 0, 'verified-name': 0 }
  let totalMembers = 0
  for (const cluster of clusters) {
    byBasis[cluster.basis] = (byBasis[cluster.basis] ?? 0) + 1
    totalMembers += cluster.members.length
  }

  return {
    format: CROSS_BOOK_PEOPLE_FORMAT,
    generatedAt,
    sources: {
      workNamesCount: sources.workNamesCount ?? 0,
      hasBible: Boolean(sources.hasBible),
      hasLineage: Boolean(sources.hasLineage),
      hasOdyssey: Boolean(sources.hasOdyssey),
      ...(sources.hasEddas !== undefined ? { hasEddas: Boolean(sources.hasEddas) } : {}),
    },
    stats: {
      clusters: clusters.length,
      members: totalMembers,
      byBasis,
      anomaliesFlagged: anomalies.length,
    },
    clusters,
    anomalies,
  }
}

// ---- Full pipeline orchestrator (reads files, optionally fetches Wikidata / LLM, writes pack) ---

export async function buildCrossBookPeoplePack(options = {}) {
  const workNamesDir = options.workNamesDir ?? DEFAULT_WORK_NAMES_DIR
  const stagingDir = options.stagingDir ?? null
  const lineageDir = options.lineageDir ?? DEFAULT_LINEAGE_DIR
  const notablePath = options.notablePath ?? DEFAULT_NOTABLE_PEOPLE_PATH
  const exclusionsPath = options.exclusionsPath ?? DEFAULT_IDENTITY_EXCLUSIONS_PATH
  const wikidataCachePath = options.wikidataCachePath ?? DEFAULT_WIKIDATA_CACHE_PATH
  const packSearchDirs = options.packSearchDirs ?? defaultPackSearchDirs(options.packsDir ?? null)

  const catalogLookup = buildCatalogWorkLookup()
  const { records: litRecords, workNamesCount } = collectHistoricalLiteratureRecords({
    workNamesDir,
    stagingDir,
    catalogLookup,
  })
  const { hasLineage, people: lineagePeople } = loadLineageMetadata({ lineageDir, packSearchDirs })
  const notablePeople = loadNotablePeopleMetadata(notablePath)
  const cachedWikidata = loadCachedWikidataMetadata(wikidataCachePath)
  const identityExclusions = loadIdentityExclusions(exclusionsPath)

  const [{ hasBible, peopleById: tipnrPeopleById }, { hasOdyssey, records: odysseyRecords }, { hasEddas, records: eddaRecords }] = await Promise.all([
    loadInstalledTipnrPeople(packSearchDirs),
    Promise.resolve(loadInstalledOdysseyPeople(packSearchDirs)),
    Promise.resolve(loadInstalledEddaPeople(packSearchDirs)),
  ])

  const allRecords = [...litRecords, ...odysseyRecords, ...eddaRecords]

  if (options.fetchWikidata) {
    const allQids = allRecords.map((r) => r.qid).filter((q) => q && QID_RE.test(q))
    await fetchMissingWikidataMetadata(allQids, cachedWikidata, wikidataCachePath)
  }

  let llmDecisions = new Map()
  if (options.llmUrl && options.llmModel) {
    // Run a preliminary pass to identify verified-name-era backfill links and verify borderline ones
    const prelim = reconcileCrossBookPeople({
      records: allRecords,
      lineagePeople,
      notablePeople,
      cachedWikidata,
      tipnrPeopleById,
      identityExclusions,
      catalogLookup,
      sources: { workNamesCount, hasBible, hasLineage, hasOdyssey, hasEddas },
    })
    const recordById = new Map(allRecords.map((r) => [r.entityId, r]))
    const borderline = []
    for (const cluster of prelim.clusters) {
      if (!cluster.qid) continue
      const info = mergeWikidataInfo(cluster.qid, lineagePeople, notablePeople, cachedWikidata)
      for (const member of cluster.members) {
        if (member.matchMethod !== 'verified-name-era') continue
        const rec = recordById.get(member.entityId)
        const isMononym = meaningfulTokensOfName(member.label).length < 2 && !hasRegnalOrdinal(member.label)
        if (isMononym || info?.born === null) {
          borderline.push({
            entityId: member.entityId,
            workId: member.workId,
            label: member.label,
            settingLabel: rec?.setting ? `${rec.setting.startYear}..${rec.setting.endYear}` : 'unknown',
            qid: cluster.qid,
            targetLabel: cluster.label,
            targetYears: info?.born !== null ? `${info.born}..${info.died ?? '?'}` : 'undated',
          })
        }
      }
    }
    llmDecisions = await verifyBorderlineWithLlm(borderline, { url: options.llmUrl, model: options.llmModel })
  }

  const pack = reconcileCrossBookPeople({
    records: allRecords,
    lineagePeople,
    notablePeople,
    cachedWikidata,
    tipnrPeopleById,
    identityExclusions,
    catalogLookup,
    llmDecisions,
    sources: { workNamesCount, hasBible, hasLineage, hasOdyssey, hasEddas },
  })

  const problems = validateCrossBookPeoplePack(pack)
  if (problems.length > 0) {
    throw new Error(`Generated cross-book-people pack failed validation: ${problems.slice(0, 5).join('; ')}`)
  }
  return pack
}

// ---- CLI entry point ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = {
    out: DEFAULT_OUT_PATH,
    workNamesDir: DEFAULT_WORK_NAMES_DIR,
    stagingDir: null,
    packsDir: null,
    wikidataCachePath: DEFAULT_WIKIDATA_CACHE_PATH,
    fetchWikidata: false,
    llmUrl: null,
    llmModel: null,
    dryRun: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`)
      i += 1
      return argv[i]
    }
    if (arg === '--out') options.out = resolve(next())
    else if (arg === '--work-names') options.workNamesDir = resolve(next())
    else if (arg === '--staging') options.stagingDir = resolve(next())
    else if (arg === '--packs') options.packsDir = resolve(next())
    else if (arg === '--wikidata-cache') options.wikidataCachePath = resolve(next())
    else if (arg === '--fetch-wikidata') options.fetchWikidata = true
    else if (arg === '--url') options.llmUrl = next()
    else if (arg === '--model') options.llmModel = next()
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: reconcile-cross-book-people.mjs [--out <file>] [--work-names <dir>] [--staging <dir>] [--packs <dir>] [--wikidata-cache <file>] [--fetch-wikidata] [--url <llm-url> --model <id>] [--dry-run]')
      process.exit(0)
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return options
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const pack = await buildCrossBookPeoplePack(opts)

  if (!opts.dryRun) {
    mkdirSync(dirname(opts.out), { recursive: true })
    const tmp = `${opts.out}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(pack, null, 1)}\n`, 'utf8')
    renameSync(tmp, opts.out)
  }

  console.log(
    `Reconciled ${pack.stats.clusters} clusters (${pack.stats.members} members; `
    + `wikidata=${pack.stats.byBasis.wikidata}, bible-wikidata=${pack.stats.byBasis['bible-wikidata']}, `
    + `cycle=${pack.stats.byBasis.cycle}, verified-name=${pack.stats.byBasis['verified-name']}; `
    + `anomalies=${pack.stats.anomaliesFlagged}) from ${pack.sources.workNamesCount} work-names`
    + ` [bible=${pack.sources.hasBible}, lineage=${pack.sources.hasLineage}, odyssey=${pack.sources.hasOdyssey}, eddas=${pack.sources.hasEddas}]`
    + (opts.dryRun ? ' (dry-run)' : ` -> ${opts.out}`),
  )
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectExecution) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error))
    process.exit(1)
  })
}
