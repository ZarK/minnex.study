// Exact semantic connections for Bible books outside the 66-book TIPNR reference set.
//
// The installed WEB Updated, King James with Apocrypha, and Douay-Rheims editions are
// themselves the name-attestation source. This module matches only a reviewed list of
// unambiguous printed forms, inside the books where that identity belongs, and retains
// edition-specific UTF-16 offsets. It never guesses a capitalised word, converts a regnal
// year, or assigns a coordinate. Places already present in the pinned TIPNR/OpenBible
// authority reuse that exact identity; otherwise they remain useful unlocated place nodes.

import { buildNormalizedLabelIndex } from './corpus-graph.mjs'
import { indexByEntityId, placesForTipnrEntity } from '../atlas/bible-geography.mjs'
import * as bibleAdapter from '../corpus/bible-adapter.mjs'

export const BIBLE_DEUTEROCANON_RESOURCE_IDS = Object.freeze([
  'web-updated',
  'ebible-eng-kjv',
  'ebible-engdra',
])

export const DEUTEROCANON_BOOK_IDS = Object.freeze([
  'TOB', 'JDT', 'ESG', 'WIS', 'SIR', 'BAR', 'S3Y', 'SUS', 'BEL', '1MA',
  '2MA', '1ES', 'MAN', 'PS2', '2ES', '3MA', '4MA', 'DAG',
])

const DEUTEROCANON_BOOK_ID_SET = new Set(DEUTEROCANON_BOOK_IDS)
const TOBIT = ['TOB']
const JUDITH = ['JDT']
const ESTHER_GREEK = ['ESG']
const WISDOM_BOOKS = ['WIS', 'SIR']
const BARUCH = ['BAR']
const MACCABEES = ['1MA', '2MA']
const ESDRAS = ['1ES', '2ES']
const DANIEL_ADDITIONS = ['S3Y', 'SUS', 'BEL', 'DAG']
const ALL_NARRATIVE_BOOKS = [
  ...TOBIT, ...JUDITH, ...ESTHER_GREEK, ...BARUCH, ...MACCABEES, ...ESDRAS,
  'MAN', '3MA', '4MA', ...DANIEL_ADDITIONS,
]

function identity(id, kind, label, books, forms, options = {}) {
  return Object.freeze({
    id,
    kind,
    label,
    books: Object.freeze([...books]),
    forms: Object.freeze([...(forms ?? [])]),
    ...(options.authorityId ? { authorityId: options.authorityId } : {}),
    ...(options.formsByEdition
      ? {
          formsByEdition: Object.freeze(Object.fromEntries(Object.entries(options.formsByEdition)
            .map(([editionId, editionForms]) => [editionId, Object.freeze([...editionForms])]))),
        }
      : {}),
  })
}

// Every local identity below is named as a person or place by the installed public-domain text.
// Reused TIPNR ids are deliberately literal: homonymous people (and the two Antiochs) are never
// selected by a loose label lookup. Forms are case-sensitive source spellings, not fuzzy aliases.
export const BIBLE_DEUTEROCANON_IDENTITIES = Object.freeze([
  // Tobit
  identity('tobit', 'person', 'Tobit', TOBIT, ['Tobit']),
  identity('tobias', 'person', 'Tobias', TOBIT, [], {
    // Douay calls both father and son Tobias. Those occurrences are intentionally absent.
    formsByEdition: {
      'web-updated': ['Tobias'],
      'ebible-eng-kjv': ['Tobias'],
    },
  }),
  identity('anna-tobit', 'person', 'Anna', TOBIT, ['Anna']),
  identity('sarah-tobit', 'person', 'Sarah', TOBIT, ['Sarah', 'Sara']),
  identity('raguel', 'person', 'Raguel', TOBIT, ['Raguel']),
  identity('raphael', 'person', 'Raphael', TOBIT, ['Raphael']),
  identity('asmodeus', 'person', 'Asmodeus', TOBIT, ['Asmodaeus', 'Asmodeus']),
  identity('achiacharus', 'person', 'Achiacharus', TOBIT, ['Achiacharus']),
  identity('gabael', 'person', 'Gabael', TOBIT, ['Gabael', 'Gabelus']),
  identity('edna', 'person', 'Edna', TOBIT, ['Edna']),
  identity('enemessar', 'person', 'Enemessar', TOBIT, ['Enemessar']),

  // Judith
  identity('judith', 'person', 'Judith', JUDITH, ['Judith']),
  identity('holofernes', 'person', 'Holofernes', JUDITH, ['Holofernes']),
  identity('achior', 'person', 'Achior', JUDITH, ['Achior']),
  identity('ozias', 'person', 'Ozias', JUDITH, ['Ozias']),
  identity('arphaxad', 'person', 'Arphaxad', JUDITH, ['Arphaxad']),
  identity('bagoas', 'person', 'Bagoas', JUDITH, ['Bagoas']),
  identity('joacim-high-priest', 'person', 'Joacim', JUDITH, ['Joacim', 'Joakim']),
  identity('nebuchadnezzar-judith', 'person', 'Nebuchadnezzar', JUDITH, [
    'Nebuchadnezzar', 'Nabuchodonosor',
  ]),

  // Greek Esther: these are the same named figures as canonical Esther.
  identity('esther', 'person', 'Esther', ESTHER_GREEK, ['Esther'], {
    authorityId: 'bible:tipnr:Esther@Est.2.7-',
  }),
  identity('mordecai', 'person', 'Mordecai', ESTHER_GREEK, ['Mordecai'], {
    authorityId: 'bible:tipnr:Mordecai@Est.2.5-',
  }),
  identity('haman', 'person', 'Haman', ESTHER_GREEK, ['Haman'], {
    authorityId: 'bible:tipnr:Haman@Est.3.1-',
  }),
  identity('ahasuerus', 'person', 'Ahasuerus', ESTHER_GREEK, ['Ahasuerus', 'Artexerxes'], {
    authorityId: 'bible:tipnr:Ahasuerus@Ezr.4.6-Dan',
  }),

  // Baruch and Daniel additions
  identity('baruch', 'person', 'Baruch', BARUCH, ['Baruch'], {
    authorityId: 'bible:tipnr:Baruch@Jer.32.12-',
  }),
  identity('susanna', 'person', 'Susanna', DANIEL_ADDITIONS, ['Susanna']),
  identity('joakim-susanna', 'person', 'Joakim', ['SUS', 'DAG'], ['Joakim']),
  identity('hilkiah-susanna', 'person', 'Hilkiah', ['SUS', 'DAG'], ['Hilkiah']),
  identity('habakkuk', 'person', 'Habakkuk', ['BEL', 'DAG'], ['Habakkuk'], {
    authorityId: 'bible:tipnr:Habakkuk@Hab.1.1-',
  }),

  // Maccabean narratives. Short names shared by several people or kings are omitted; the
  // distinctive forms here resolve to one person throughout the selected books.
  identity('judas-maccabeus', 'person', 'Judas Maccabeus', MACCABEES, [
    'Maccabaeus', 'Maccabeus', 'Machabeus',
  ]),
  identity('mattathias', 'person', 'Mattathias', MACCABEES, ['Mattathias', 'Mathathias']),
  identity('nicanor', 'person', 'Nicanor', MACCABEES, ['Nicanor']),
  identity('bacchides', 'person', 'Bacchides', MACCABEES, ['Bacchides']),
  identity('lysias', 'person', 'Lysias', MACCABEES, ['Lysias']),
  identity('gorgias', 'person', 'Gorgias', MACCABEES, ['Gorgias']),
  identity('alcimus', 'person', 'Alcimus', MACCABEES, ['Alcimus']),
  identity('menelaus', 'person', 'Menelaus', MACCABEES, ['Menelaus']),
  identity('heliodorus', 'person', 'Heliodorus', MACCABEES, ['Heliodorus']),
  identity('tryphon', 'person', 'Tryphon', MACCABEES, ['Tryphon']),
  identity('timotheus', 'person', 'Timotheus', MACCABEES, ['Timotheus']),
  identity('antiochus-epiphanes', 'person', 'Antiochus Epiphanes', MACCABEES, [
    'Antiochus Epiphanes',
  ]),
  identity('alexander-the-macedonian', 'person', 'Alexander the Macedonian', MACCABEES, [
    'Alexander the Macedonian',
  ]),

  // Esdras, the Prayer of Manasseh, and books present in WEB/KJV beyond the shared seven.
  identity('ezra-esdras', 'person', 'Ezra', ESDRAS, ['Ezra', 'Esdras'], {
    authorityId: 'bible:tipnr:Ezra@Ezr.7.1-Neh',
  }),
  identity('uriel-2-esdras', 'person', 'Uriel', ['2ES'], ['Uriel']),
  identity('salathiel-2-esdras', 'person', 'Salathiel', ['2ES'], ['Salathiel']),
  identity('manasseh-king', 'person', 'Manasseh', ['MAN'], ['Manasseh'], {
    authorityId: 'bible:tipnr:Manasseh@2Ki.20.21-Mat',
  }),
  identity('ptolemy-philopator', 'person', 'Ptolemy Philopator', ['3MA'], ['Ptolemy Philopator']),
  identity('arsinoe', 'person', 'Arsinoe', ['3MA'], ['Arsinoe']),
  identity('hermon', 'person', 'Hermon', ['3MA'], ['Hermon']),
  identity('eleazar-4-maccabees', 'person', 'Eleazar', ['4MA'], ['Eleazar']),

  // Named figures revisited in Wisdom, Sirach, Baruch, Maccabees, and the additions.
  identity('abraham', 'person', 'Abraham', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS, 'MAN'], ['Abraham'], {
    authorityId: 'bible:tipnr:Abraham@Gen.11.26-1Pe',
  }),
  identity('isaac', 'person', 'Isaac', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, 'MAN'], ['Isaac'], {
    authorityId: 'bible:tipnr:Isaac@Gen.17.19-Jas',
  }),
  identity('jacob', 'person', 'Jacob', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS, 'MAN'], ['Jacob'], {
    authorityId: 'bible:tipnr:Israel@Gen.25.26-Rev',
  }),
  identity('joseph', 'person', 'Joseph', WISDOM_BOOKS, ['Joseph'], {
    authorityId: 'bible:tipnr:Joseph@Gen.30.24-Rev',
  }),
  identity('enoch', 'person', 'Enoch', WISDOM_BOOKS, ['Enoch', 'Henoch'], {
    authorityId: 'bible:tipnr:Enoch@Gen.5.18-Jud',
  }),
  identity('noah', 'person', 'Noah', WISDOM_BOOKS, ['Noah', 'Noe'], {
    authorityId: 'bible:tipnr:Noah@Gen.5.29-2Pe',
  }),
  identity('moses', 'person', 'Moses', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS], ['Moses'], {
    authorityId: 'bible:tipnr:Moses@Exo.2.10-Rev',
  }),
  identity('aaron', 'person', 'Aaron', [...WISDOM_BOOKS, ...MACCABEES], ['Aaron'], {
    authorityId: 'bible:tipnr:Aaron@Exo.4.14-Heb',
  }),
  identity('phinehas', 'person', 'Phinehas', WISDOM_BOOKS, ['Phinehas', 'Phinees'], {
    authorityId: 'bible:tipnr:Phinehas@Exo.6.25-Psa',
  }),
  identity('joshua', 'person', 'Joshua', WISDOM_BOOKS, ['Joshua', 'Josue'], {
    authorityId: 'bible:tipnr:Joshua@Exo.17.9-Heb',
  }),
  identity('caleb', 'person', 'Caleb', WISDOM_BOOKS, ['Caleb'], {
    authorityId: 'bible:tipnr:Caleb@Num.13.6-1Ch',
  }),
  identity('samuel', 'person', 'Samuel', WISDOM_BOOKS, ['Samuel'], {
    authorityId: 'bible:tipnr:Samuel@1Sa.1.20-Heb',
  }),
  identity('nathan-prophet', 'person', 'Nathan', WISDOM_BOOKS, ['Nathan'], {
    authorityId: 'bible:tipnr:Nathan@2Sa.7.2-Psa',
  }),
  identity('david', 'person', 'David', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS, 'PS2'], ['David'], {
    authorityId: 'bible:tipnr:David@Rut.4.17-Rev',
  }),
  identity('goliath', 'person', 'Goliath', ['PS2'], ['Goliath'], {
    authorityId: 'bible:tipnr:Goliath@1Sa.17.4-1Ch',
  }),
  identity('solomon', 'person', 'Solomon', [...WISDOM_BOOKS, ...MACCABEES], ['Solomon'], {
    authorityId: 'bible:tipnr:Solomon@2Sa.5.14-Act',
  }),
  identity('elijah', 'person', 'Elijah', WISDOM_BOOKS, ['Elijah', 'Elias'], {
    authorityId: 'bible:tipnr:Elijah@1Ki.17.1-Jas',
  }),
  identity('elisha', 'person', 'Elisha', WISDOM_BOOKS, ['Elisha', 'Eliseus'], {
    authorityId: 'bible:tipnr:Elisha@1Ki.19.16-Luk',
  }),
  identity('hezekiah', 'person', 'Hezekiah', WISDOM_BOOKS, ['Hezekiah', 'Ezechias'], {
    authorityId: 'bible:tipnr:Hezekiah@2Ki.16.20-Mat',
  }),
  identity('isaiah', 'person', 'Isaiah', WISDOM_BOOKS, ['Isaiah', 'Isaias'], {
    authorityId: 'bible:tipnr:Isaiah@2Ki.19.2-Rom',
  }),
  identity('josiah', 'person', 'Josiah', WISDOM_BOOKS, ['Josiah', 'Josias'], {
    authorityId: 'bible:tipnr:Josiah@1Ki.13.2-Mat',
  }),
  identity('jeremiah', 'person', 'Jeremiah', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS], ['Jeremiah', 'Jeremias'], {
    authorityId: 'bible:tipnr:Jeremiah@2Ch.35.25-Mat',
  }),
  identity('ezekiel', 'person', 'Ezekiel', WISDOM_BOOKS, ['Ezekiel', 'Ezechiel'], {
    authorityId: 'bible:tipnr:Ezekiel@Ezk.1.3-',
  }),
  identity('job', 'person', 'Job', [...TOBIT, ...WISDOM_BOOKS], ['Job'], {
    authorityId: 'bible:tipnr:Job@Job.1.1-Jas',
  }),
  identity('zerubbabel', 'person', 'Zerubbabel', [...WISDOM_BOOKS, ...ESDRAS], ['Zerubbabel', 'Zorobabel'], {
    authorityId: 'bible:tipnr:Zerubbabel@1Ch.3.19-Mat',
  }),
  identity('nehemiah', 'person', 'Nehemiah', [...WISDOM_BOOKS, ...ESDRAS], ['Nehemiah', 'Nehemias'], {
    authorityId: 'bible:tipnr:Nehemiah@Neh.1.1-',
  }),
  identity('daniel', 'person', 'Daniel', [...WISDOM_BOOKS, ...BARUCH, ...DANIEL_ADDITIONS], ['Daniel'], {
    authorityId: 'bible:tipnr:Daniel@Ezk.14.14-Mrk',
  }),

  // Located places reuse the exact installed Bible place identity. Their coordinate and
  // uncertainty remain OpenBible's; this module contributes only new exact text references.
  identity('jerusalem', 'place', 'Jerusalem', [...ALL_NARRATIVE_BOOKS, ...WISDOM_BOOKS], ['Jerusalem'], {
    authorityId: 'bible:tipnr:Jerusalem@Gen.14.18-Rev',
  }),
  identity('zion', 'place', 'Zion', [...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS], ['Zion', 'Sion'], {
    authorityId: 'bible:tipnr:Jerusalem@Gen.14.18-Rev',
  }),
  identity('nineveh', 'place', 'Nineveh', [...TOBIT, ...JUDITH], ['Nineveh', 'Nineve', 'Ninevah', 'Ninive'], {
    authorityId: 'bible:tipnr:Nineveh@Gen.10.11-Luk',
  }),
  identity('ecbatana', 'place', 'Ecbatana', [...TOBIT, ...JUDITH], ['Ecbatana'], {
    authorityId: 'bible:tipnr:Ecbatana@Ezr.6.2',
  }),
  identity('media', 'place', 'Media', [...TOBIT, ...JUDITH, ...ESTHER_GREEK, ...MACCABEES], ['Media'], {
    authorityId: 'bible:tipnr:Media@2Ki.17.6-Act',
  }),
  identity('judea', 'place', 'Judea', [...TOBIT, ...JUDITH, ...MACCABEES, ...ESDRAS], ['Judea', 'Judaea'], {
    authorityId: 'bible:tipnr:Judea@Ezr.9.9-1Th',
  }),
  identity('galilee', 'place', 'Galilee', [...TOBIT, ...JUDITH, ...MACCABEES], ['Galilee'], {
    authorityId: 'bible:tipnr:Galilee@Jos.12.23-Act',
  }),
  identity('babylon', 'place', 'Babylon', [...JUDITH, ...BARUCH, ...ESDRAS, ...DANIEL_ADDITIONS], ['Babylon'], {
    authorityId: 'bible:tipnr:Babylon@Gen.10.10-Rev',
  }),
  identity('egypt', 'place', 'Egypt', [...JUDITH, ...ESTHER_GREEK, ...WISDOM_BOOKS, ...BARUCH, ...MACCABEES, ...ESDRAS, '3MA'], ['Egypt'], {
    authorityId: 'bible:tipnr:Egypt@Gen.12.10-Rev',
  }),
  identity('ararat', 'place', 'Ararat', TOBIT, ['Ararat', 'Ararath'], {
    authorityId: 'bible:tipnr:Ararat@Gen.8.4-Jer',
  }),
  identity('tigris', 'place', 'Tigris', TOBIT, ['Tigris'], {
    authorityId: 'bible:tipnr:Tigris@Gen.2.14-Dan',
  }),
  identity('susa', 'place', 'Susa', ESTHER_GREEK, ['Susa'], {
    authorityId: 'bible:tipnr:Susa@Ezr.4.9-Dan',
  }),
  identity('persia', 'place', 'Persia', [...ESTHER_GREEK, ...MACCABEES, ...ESDRAS], ['Persia'], {
    authorityId: 'bible:tipnr:Persia@2Ch.36.20-Dan',
  }),
  identity('india', 'place', 'India', ESTHER_GREEK, ['India'], {
    authorityId: 'bible:tipnr:India@Est.1.1-',
  }),
  identity('ethiopia', 'place', 'Ethiopia', [...JUDITH, ...ESTHER_GREEK], ['Ethiopia'], {
    authorityId: 'bible:tipnr:Cush@Gen.2.13-Act',
  }),
  identity('assyria', 'place', 'Assyria', [...TOBIT, ...JUDITH, ...BARUCH], ['Assyria'], {
    authorityId: 'bible:tipnr:Assyria@Gen.2.14-Zec',
  }),
  identity('damascus', 'place', 'Damascus', [...JUDITH, ...MACCABEES], ['Damascus'], {
    authorityId: 'bible:tipnr:Damascus@Gen.14.15-Gal',
  }),
  identity('cilicia', 'place', 'Cilicia', [...JUDITH, ...MACCABEES], ['Cilicia'], {
    authorityId: 'bible:tipnr:Cilicia@Act.6.9-Gal',
  }),
  identity('mesopotamia', 'place', 'Mesopotamia', JUDITH, ['Mesopotamia'], {
    authorityId: 'bible:tipnr:Mesopotamia@Gen.24.10-Act',
  }),
  identity('dothan', 'place', 'Dothan', JUDITH, ['Dothan', 'Dothaim'], {
    authorityId: 'bible:tipnr:Dothan@Gen.37.17-2Ki',
  }),
  identity('antioch', 'place', 'Antioch', MACCABEES, ['Antioch'], {
    authorityId: 'bible:tipnr:Antioch@Act.6.5-Gal',
  }),
  identity('ptolemais', 'place', 'Ptolemais', MACCABEES, ['Ptolemais'], {
    authorityId: 'bible:tipnr:Acco@Jdg.1.31-Act',
  }),
  identity('joppa', 'place', 'Joppa', MACCABEES, ['Joppa', 'Joppe'], {
    authorityId: 'bible:tipnr:Joppa@Jos.19.46-Act',
  }),
  identity('gazara', 'place', 'Gazara', MACCABEES, ['Gazara'], {
    authorityId: 'bible:tipnr:Gezer@Jos.10.33-1Ch',
  }),
  identity('bethsura', 'place', 'Bethsura', MACCABEES, ['Bethsura'], {
    authorityId: 'bible:tipnr:Beth-zur@Jos.15.58-Neh',
  }),
  identity('rome', 'place', 'Rome', MACCABEES, ['Rome'], {
    authorityId: 'bible:tipnr:Rome@Jhn.11.48-Phm',
  }),
  identity('azotus', 'place', 'Azotus', MACCABEES, ['Azotus'], {
    authorityId: 'bible:tipnr:Ashdod@Jos.11.22-Act',
  }),
  identity('gaza', 'place', 'Gaza', MACCABEES, ['Gaza'], {
    authorityId: 'bible:tipnr:Gaza@Gen.10.19-Act',
  }),
  identity('gilead', 'place', 'Gilead', MACCABEES, ['Gilead', 'Galaad'], {
    authorityId: 'bible:tipnr:Gilead@Gen.31.21-Zec',
  }),
  identity('syria', 'place', 'Syria', MACCABEES, ['Syria'], {
    authorityId: 'bible:tipnr:Syria@Jdg.10.6-Gal',
  }),
  identity('samaria', 'place', 'Samaria', MACCABEES, ['Samaria'], {
    authorityId: 'bible:tipnr:Samaria@1Ki.13.32-Act',
  }),
  identity('jordan', 'place', 'Jordan', MACCABEES, ['Jordan'], {
    authorityId: 'bible:tipnr:Jordan@Gen.13.10-Jhn',
  }),
  identity('greece', 'place', 'Greece', [...MACCABEES, ...ESDRAS], ['Greece'], {
    authorityId: 'bible:tipnr:Greece@Isa.66.19-Act',
  }),
  identity('alexandria', 'place', 'Alexandria', ['3MA'], ['Alexandria'], {
    authorityId: 'bible:tipnr:Alexandria@Act.6.9-',
  }),
  identity('red-sea', 'place', 'Red Sea', [...WISDOM_BOOKS, ...MACCABEES], ['Red Sea'], {
    authorityId: 'bible:tipnr:Red_Sea@Exo.10.19-Heb',
  }),

  // Text-attested places with no exact record in the installed OpenBible authority remain
  // unlocated. They still support reading, search, and graph navigation without a false marker.
  identity('rages', 'place', 'Rages', TOBIT, ['Rages']),
  identity('thisbe', 'place', 'Thisbe', TOBIT, ['Thisbe']),
  identity('elymais', 'place', 'Elymais', TOBIT, ['Elymais']),
  identity('bethulia', 'place', 'Bethulia', JUDITH, ['Bethulia']),
  identity('esdraelon', 'place', 'Esdraelon', JUDITH, ['Esdraelon']),
  identity('modin', 'place', 'Modin', MACCABEES, ['Modin']),
  identity('sparta', 'place', 'Sparta', MACCABEES, ['Sparta']),
])

const IDENTITIES_BY_BOOK = new Map()
for (const definition of BIBLE_DEUTEROCANON_IDENTITIES) {
  for (const book of definition.books) {
    const bucket = IDENTITIES_BY_BOOK.get(book) ?? []
    bucket.push(definition)
    IDENTITIES_BY_BOOK.set(book, bucket)
  }
}

const WORD_CHARACTER_RE = /[\p{L}\p{M}\p{N}]/u

function isWordCharacter(character) {
  return character !== undefined && WORD_CHARACTER_RE.test(character)
}

function exactFormOccurrences(text, form) {
  const occurrences = []
  if (!form) return occurrences
  let searchFrom = 0
  while (searchFrom <= text.length - form.length) {
    const start = text.indexOf(form, searchFrom)
    if (start === -1) break
    const end = start + form.length
    if (!isWordCharacter(text[start - 1]) && !isWordCharacter(text[end])) {
      occurrences.push({ start, end, label: text.slice(start, end) })
    }
    searchFrom = start + 1
  }
  return occurrences
}

function formsForEdition(definition, editionId) {
  return definition.formsByEdition
    ? (definition.formsByEdition[editionId] ?? [])
    : definition.forms
}

function localNodeId(definition) {
  return `bible:deuterocanon:${definition.kind}:${definition.id}`
}

function nodeIdForDefinition(definition) {
  return definition.authorityId ?? localNodeId(definition)
}

/**
 * Returns exact, non-overlapping identity spans for one displayed unit. A literal occurrence
 * shared by two identities is dropped, and longer names claim their range before shorter ones.
 */
export function matchDeuterocanonEntitySpans(text, book, editionId, { cap = 64 } = {}) {
  const value = String(text ?? '')
  if (!value || !DEUTEROCANON_BOOK_ID_SET.has(book)) return []
  const candidates = []
  for (const definition of IDENTITIES_BY_BOOK.get(book) ?? []) {
    const nodeId = nodeIdForDefinition(definition)
    for (const form of formsForEdition(definition, editionId)) {
      for (const occurrence of exactFormOccurrences(value, form)) {
        candidates.push({ ...occurrence, key: nodeId, definition, form })
      }
    }
  }

  const keysByOccurrence = new Map()
  for (const candidate of candidates) {
    const occurrenceKey = `${candidate.start}:${candidate.end}`
    const keys = keysByOccurrence.get(occurrenceKey) ?? new Set()
    keys.add(candidate.key)
    keysByOccurrence.set(occurrenceKey, keys)
  }

  candidates.sort((left, right) => (right.end - right.start) - (left.end - left.start)
    || left.start - right.start
    || left.key.localeCompare(right.key))
  const accepted = []
  const seen = new Set()
  for (const candidate of candidates) {
    if (accepted.length >= cap) break
    const occurrenceKey = `${candidate.start}:${candidate.end}`
    if (keysByOccurrence.get(occurrenceKey)?.size !== 1) continue
    const exactKey = `${occurrenceKey}:${candidate.key}`
    if (seen.has(exactKey)) continue
    seen.add(exactKey)
    if (accepted.some((span) => candidate.start < span.end && span.start < candidate.end)) continue
    accepted.push(candidate)
  }
  return accepted.sort((left, right) => left.start - right.start || left.end - right.end)
}

function referenceKey(reference) {
  return `${reference.editionId}\0${reference.start}\0${reference.end ?? ''}`
}

function sourceForEdition(installed) {
  const descriptor = installed.descriptor ?? {}
  const resource = installed.resource ?? {}
  return {
    id: descriptor.resourceId ?? resource.id ?? descriptor.id,
    label: descriptor.label ?? resource.title ?? descriptor.id,
    kind: 'installed Bible edition',
    ...(resource.sourceUrl ? { url: resource.sourceUrl } : {}),
    ...(descriptor.rights || resource.rights ? { rights: descriptor.rights ?? resource.rights } : {}),
  }
}

function addMapSet(map, key, valueKey, value) {
  const bucket = map.get(key) ?? new Map()
  bucket.set(valueKey, value)
  map.set(key, bucket)
}

function dedupeSources(sources) {
  const byId = new Map()
  for (const source of sources ?? []) if (source?.id) byId.set(source.id, source)
  return [...byId.values()]
}

function createLayerNode(nodeId, definitions, baseNodesById, references, printedForms, sources) {
  const definition = definitions[0]
  const base = baseNodesById.get(nodeId)
  const aliases = [...new Set([
    ...(base?.aliases ?? []),
    ...printedForms,
    ...definitions.flatMap((candidate) => candidate.forms),
  ])].filter((form) => form && form !== (base?.label ?? definition.label))
  return {
    ...(base ?? {}),
    id: nodeId,
    kind: base?.kind ?? definition.kind,
    label: base?.label ?? definition.label,
    corpusId: 'bible',
    ...(definition.authorityId ? { authorityIds: [definition.authorityId] } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    corpusRefs: references,
    groupIds: [...(base?.groupIds ?? [])],
    provenance: dedupeSources([...(base?.provenance ?? []), ...sources]),
    alternatives: [...(base?.alternatives ?? [])],
  }
}

function buildEditionExactCoMentions(nodes) {
  const byUnit = new Map()
  for (const node of nodes) {
    for (const reference of node.corpusRefs ?? []) {
      const unitKey = `${reference.editionId}\0${reference.start}`
      const bucket = byUnit.get(unitKey) ?? new Map()
      bucket.set(node.id, { node, reference })
      byUnit.set(unitKey, bucket)
    }
  }

  const pairs = new Map()
  for (const entriesById of byUnit.values()) {
    const entries = [...entriesById.values()].sort((left, right) => left.node.id.localeCompare(right.node.id))
    for (let left = 0; left < entries.length; left += 1) {
      for (let right = left + 1; right < entries.length; right += 1) {
        const first = entries[left]
        const second = entries[right]
        const key = `${first.node.id}|${second.node.id}`
        const pair = pairs.get(key) ?? { first, second, references: new Map() }
        pair.references.set(referenceKey(first.reference), first.reference)
        pairs.set(key, pair)
      }
    }
  }

  return [...pairs.entries()].map(([key, pair]) => {
    const source = pair.first.node.provenance?.[0] ?? pair.second.node.provenance?.[0]
    return {
      id: `co-mention:${key}`,
      from: pair.first.node.id,
      to: pair.second.node.id,
      family: 'reference-derivation',
      kind: 'mentions',
      symmetric: true,
      label: 'mentioned with',
      evidence: [...pair.references.values()].slice(0, 12).map((reference) => ({
        citation: reference.displayAddress ?? reference.start,
        reference,
        ...(source ? { source } : {}),
      })),
      confidence: 'high',
      status: 'asserted',
    }
  })
}

function conservativeEntries(entityIndex, addressEditions) {
  const conservative = new Map()
  for (const [address, entries] of entityIndex) {
    const editions = addressEditions.get(address) ?? new Set()
    if (editions.size === 0) continue
    const accepted = entries.filter((entry) => (
      [...editions].every((editionId) => (entry.spansByEdition.get(editionId)?.length ?? 0) > 0)
    )).map((entry) => ({
      key: entry.key,
      forms: [...new Set([...entry.formsByEdition.values()].flat())],
    }))
    if (accepted.length > 0) conservative.set(address, accepted)
  }
  return conservative
}

/**
 * Builds an edition-aware graph layer from already parsed public-domain Bible editions.
 *
 * @param {Array<{descriptor: object, parsed: ReturnType<typeof bibleAdapter.parseEdition>, resource?: object}>} parsedEditions
 * @param {{nodes?: object[]}|null} [baseGraph]
 */
export function buildBibleDeuterocanonSemanticLayer(parsedEditions, baseGraph = null) {
  const baseNodesById = new Map((baseGraph?.nodes ?? []).map((node) => [node.id, node]))
  const referencesByNodeId = new Map()
  const definitionsByNodeId = new Map()
  const formsByNodeId = new Map()
  const sourcesByNodeId = new Map()
  const entriesByAddress = new Map()
  const addressEditions = new Map()
  let exactMentions = 0

  for (const installed of parsedEditions ?? []) {
    const editionId = installed.descriptor?.id
    if (!editionId || !Array.isArray(installed.parsed)) continue
    const source = sourceForEdition(installed)
    for (const unit of bibleAdapter.readAllUnits(installed.parsed)) {
      if (!DEUTEROCANON_BOOK_ID_SET.has(unit.book)) continue
      const editions = addressEditions.get(unit.address) ?? new Set()
      editions.add(editionId)
      addressEditions.set(unit.address, editions)

      const matches = matchDeuterocanonEntitySpans(unit.text, unit.book, editionId)
      for (const match of matches) {
        exactMentions += 1
        const nodeId = match.key
        const reference = {
          corpusId: 'bible',
          editionId,
          start: unit.address,
          end: unit.address,
          displayAddress: unit.displayAddress,
        }
        addMapSet(referencesByNodeId, nodeId, referenceKey(reference), reference)
        addMapSet(definitionsByNodeId, nodeId, match.definition.id, match.definition)
        addMapSet(formsByNodeId, nodeId, match.label, match.label)
        addMapSet(sourcesByNodeId, nodeId, source.id, source)

        const atAddress = entriesByAddress.get(unit.address) ?? new Map()
        const entry = atAddress.get(nodeId) ?? {
          key: nodeId,
          formsByEdition: new Map(),
          spansByEdition: new Map(),
        }
        const forms = entry.formsByEdition.get(editionId) ?? []
        if (!forms.includes(match.label)) forms.push(match.label)
        entry.formsByEdition.set(editionId, forms)
        const spans = entry.spansByEdition.get(editionId) ?? []
        if (!spans.some((span) => span.start === match.start && span.end === match.end)) {
          spans.push({ start: match.start, end: match.end })
        }
        entry.spansByEdition.set(editionId, spans)
        atAddress.set(nodeId, entry)
        entriesByAddress.set(unit.address, atAddress)
      }
    }
  }

  const nodes = [...referencesByNodeId.keys()].map((nodeId) => createLayerNode(
    nodeId,
    [...definitionsByNodeId.get(nodeId).values()],
    baseNodesById,
    [...referencesByNodeId.get(nodeId).values()],
    [...formsByNodeId.get(nodeId).values()],
    [...sourcesByNodeId.get(nodeId).values()],
  )).sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id))

  const entityIndex = new Map([...entriesByAddress].map(([address, entries]) => [
    address,
    [...entries.values()].map((entry) => ({
      key: entry.key,
      formsByEdition: new Map([...entry.formsByEdition].map(([editionId, forms]) => [editionId, [...forms]])),
      spansByEdition: new Map([...entry.spansByEdition].map(([editionId, spans]) => [editionId, spans.map((span) => ({ ...span }))])),
    })),
  ]))
  const conservativeEntityIndex = conservativeEntries(entityIndex, addressEditions)
  const places = nodes.filter((node) => node.kind === 'place')
  const authorityLinkedPlaces = places.filter((node) => node.authorityIds?.length === 1)

  return {
    nodes,
    edges: buildEditionExactCoMentions(nodes),
    groups: [],
    memberships: [],
    // Regnal numbers in these texts are not absolute years. A pinned chronology source can
    // add events later; silently converting them here would manufacture dates.
    events: [],
    warnings: [],
    entityIndex,
    conservativeEntityIndex,
    addressEditions,
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
    stats: {
      editions: new Set((parsedEditions ?? []).map((installed) => installed.descriptor?.id).filter(Boolean)).size,
      identities: nodes.length,
      people: nodes.filter((node) => node.kind === 'person').length,
      places: places.length,
      authorityLinkedPlaces: authorityLinkedPlaces.length,
      addressedUnits: entityIndex.size,
      exactMentions,
      datedEvents: 0,
    },
  }
}

/** Reads whichever of the three complete public-domain editions are installed and verified. */
export async function readInstalledBibleDeuterocanonEditions(resourceStore, catalog) {
  const descriptors = new Map(bibleAdapter.editionsMetadata(catalog).map((descriptor) => [descriptor.id, descriptor]))
  const resources = new Map(catalog.map((resource) => [resource.id, resource]))
  const installed = []
  for (const resourceId of BIBLE_DEUTEROCANON_RESOURCE_IDS) {
    const descriptor = descriptors.get(resourceId)
    if (!descriptor) continue
    let asset
    try {
      asset = await resourceStore.openVerifiedInstalledAsset(descriptor.resourceId, descriptor.assetId)
    } catch {
      continue
    }
    try {
      const parsed = bibleAdapter.parseEdition(await asset.handle.readFile(), descriptor)
      installed.push({ descriptor, parsed, resource: resources.get(resourceId) })
    } finally {
      await asset.handle.close()
    }
  }
  return installed
}

export async function buildInstalledBibleDeuterocanonSemantics(resourceStore, catalog, baseGraph = null) {
  const editions = await readInstalledBibleDeuterocanonEditions(resourceStore, catalog)
  return buildBibleDeuterocanonSemanticLayer(editions, baseGraph)
}

/** Edition-aware exact lookup for reader decoration; no edition returns only safe intersection. */
export function bibleDeuterocanonExactAddressEntries(graph, address, editionId) {
  if (!/^bible:osis:[A-Z0-9]{2,4}\.\d+\.\d+$/u.test(address)) return null
  if (!editionId) return graph?.conservativeEntityIndex?.get(address) ?? []
  return (graph?.entityIndex?.get(address) ?? []).flatMap((entry) => {
    const forms = entry.formsByEdition.get(editionId) ?? []
    return forms.length > 0 ? [{ key: entry.key, forms }] : []
  })
}

/** Uses the source-verified offsets stored at build time; displayed text is never rewritten. */
export function decorateBibleDeuterocanonUnits(units, graph, editionId) {
  return (units ?? []).map((unit) => {
    const entities = []
    for (const entry of graph?.entityIndex?.get(unit.address) ?? []) {
      for (const span of entry.spansByEdition.get(editionId) ?? []) {
        const label = unit.text.slice(span.start, span.end)
        const forms = entry.formsByEdition.get(editionId) ?? []
        if (!forms.includes(label)) continue
        entities.push({ key: entry.key, nodeId: entry.key, label, start: span.start, end: span.end })
      }
    }
    entities.sort((left, right) => left.start - right.start || left.end - right.end)
    return entities.length > 0 ? { ...unit, entities } : unit
  })
}

function mergeReferences(left = [], right = []) {
  return [...new Map([...left, ...right].map((reference) => [referenceKey(reference), reference])).values()]
}

function mergeEdgeEvidence(left = [], right = []) {
  const key = (entry) => `${entry.reference?.editionId ?? ''}\0${entry.reference?.start ?? ''}\0${entry.citation ?? ''}`
  return [...new Map([...left, ...right].map((entry) => [key(entry), entry])).values()]
}

/**
 * Pure integration helper. The shared graph keeps its existing nodes and sources; exact
 * deuterocanonical references, aliases, edges, and the conservative address index are added.
 */
export function mergeBibleDeuterocanonLayer(baseGraph, layer) {
  const nodesById = new Map((baseGraph?.nodes ?? []).map((node) => [node.id, { ...node }]))
  for (const addition of layer?.nodes ?? []) {
    const existing = nodesById.get(addition.id)
    if (!existing) {
      nodesById.set(addition.id, { ...addition })
      continue
    }
    const aliases = [...new Set([...(existing.aliases ?? []), ...(addition.aliases ?? [])])]
    nodesById.set(addition.id, {
      ...existing,
      ...(aliases.length > 0 ? { aliases } : {}),
      corpusRefs: mergeReferences(existing.corpusRefs, addition.corpusRefs),
      provenance: dedupeSources([...(existing.provenance ?? []), ...(addition.provenance ?? [])]),
    })
  }

  const edgesById = new Map((baseGraph?.edges ?? []).map((edge) => [edge.id, { ...edge }]))
  for (const addition of layer?.edges ?? []) {
    const existing = edgesById.get(addition.id)
    edgesById.set(addition.id, existing
      ? { ...existing, evidence: mergeEdgeEvidence(existing.evidence, addition.evidence) }
      : { ...addition })
  }

  const entityIndex = new Map(baseGraph?.entityIndex ?? [])
  for (const [address, additions] of layer?.conservativeEntityIndex ?? []) {
    const entriesByKey = new Map((entityIndex.get(address) ?? []).map((entry) => [entry.key, { ...entry }]))
    for (const addition of additions) {
      const existing = entriesByKey.get(addition.key)
      entriesByKey.set(addition.key, existing
        ? { ...existing, forms: [...new Set([...(existing.forms ?? []), ...(addition.forms ?? [])])] }
        : { ...addition })
    }
    entityIndex.set(address, [...entriesByKey.values()])
  }

  const nodes = [...nodesById.values()]
  return {
    ...(baseGraph ?? {}),
    nodes,
    edges: [...edgesById.values()],
    groups: [...(baseGraph?.groups ?? [])],
    memberships: [...(baseGraph?.memberships ?? [])],
    events: [...(baseGraph?.events ?? [])],
    warnings: [...(baseGraph?.warnings ?? []), ...(layer?.warnings ?? [])],
    entityIndex,
    deuterocanonEntityIndex: layer?.entityIndex ?? new Map(),
    deuterocanonConservativeEntityIndex: layer?.conservativeEntityIndex ?? new Map(),
    deuterocanonAddressEditions: layer?.addressEditions ?? new Map(),
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
  }
}

function rebaseDeuterocanonPlace(place, node) {
  const corpusRefs = mergeReferences(
    place.corpusRefs,
    node.corpusRefs.map((reference) => ({ ...reference })),
  )
  return {
    ...place,
    corpusRefs,
    entityIds: [...new Set([...(place.entityIds ?? []), node.id])],
    provenance: dedupeSources([...(node.provenance ?? []), ...(place.provenance ?? [])]),
    alternatives: (place.alternatives ?? []).map((alternative) => ({
      ...alternative,
      corpusRefs,
      entityIds: [...new Set([...(alternative.entityIds ?? []), node.id])],
      provenance: dedupeSources([...(node.provenance ?? []), ...(alternative.provenance ?? [])]),
    })),
  }
}

/**
 * Maps only exact TIPNR-linked place nodes onto the installed OpenBible records. `index` is the
 * cross-edition conservative address map; `indexByEdition` powers exact reader-to-map navigation.
 */
export function buildBibleDeuterocanonPlaceIndex(graph, openBiblePlaces) {
  const authorityIndex = indexByEntityId(openBiblePlaces ?? [])
  const placesById = new Map()
  const entityIndex = new Map()
  for (const node of graph?.nodes ?? []) {
    if (node.kind !== 'place' || node.authorityIds?.length !== 1) continue
    for (const place of placesForTipnrEntity(authorityIndex, node.authorityIds[0])) {
      const rebased = rebaseDeuterocanonPlace(place, node)
      const existing = placesById.get(rebased.id)
      placesById.set(rebased.id, existing
        ? { ...existing, corpusRefs: mergeReferences(existing.corpusRefs, rebased.corpusRefs) }
        : rebased)
      const entityPlaces = entityIndex.get(node.id) ?? []
      if (!entityPlaces.some((candidate) => candidate.id === rebased.id)) entityPlaces.push(rebased)
      entityIndex.set(node.id, entityPlaces)
    }
  }

  const indexByEdition = new Map()
  for (const [address, entries] of graph?.entityIndex ?? []) {
    for (const entry of entries) {
      for (const editionId of entry.spansByEdition.keys()) {
        const editionIndex = indexByEdition.get(editionId) ?? new Map()
        const bucket = editionIndex.get(address) ?? []
        for (const place of entityIndex.get(entry.key) ?? []) {
          if (!bucket.some((candidate) => candidate.id === place.id)) bucket.push(place)
        }
        if (bucket.length > 0) editionIndex.set(address, bucket)
        indexByEdition.set(editionId, editionIndex)
      }
    }
  }

  const index = new Map()
  for (const [address, entries] of graph?.conservativeEntityIndex ?? []) {
    const bucket = []
    for (const entry of entries) {
      for (const place of entityIndex.get(entry.key) ?? []) {
        if (!bucket.some((candidate) => candidate.id === place.id)) bucket.push(place)
      }
    }
    if (bucket.length > 0) index.set(address, bucket)
  }
  return { places: [...placesById.values()], index, indexByEdition, entityIndex }
}

function mergePlaceRecords(left, right) {
  const alternativesById = new Map((left?.alternatives ?? []).map((alternative) => [alternative.id, alternative]))
  for (const alternative of right?.alternatives ?? []) {
    const existing = alternativesById.get(alternative.id)
    alternativesById.set(alternative.id, existing ? mergePlaceRecords(existing, alternative) : alternative)
  }
  return {
    ...left,
    ...right,
    corpusRefs: mergeReferences(left?.corpusRefs, right?.corpusRefs),
    entityIds: [...new Set([...(left?.entityIds ?? []), ...(right?.entityIds ?? [])])],
    provenance: dedupeSources([...(left?.provenance ?? []), ...(right?.provenance ?? [])]),
    alternatives: [...alternativesById.values()],
  }
}

function mergePlaceBuckets(left = [], right = [], placesById) {
  const ids = [...new Set([...left, ...right].map((place) => place.id))]
  return ids.map((id) => placesById.get(id)).filter(Boolean)
}

/** Adds extra-book references to the normal OpenBible indexes without duplicating markers. */
export function mergeBibleDeuterocanonPlaceIndex(base, addition) {
  const placesById = new Map((base?.places ?? []).map((place) => [place.id, place]))
  for (const place of addition?.places ?? []) {
    const existing = placesById.get(place.id)
    placesById.set(place.id, existing ? mergePlaceRecords(existing, place) : place)
  }

  const mergeIndex = (left = new Map(), right = new Map()) => {
    const merged = new Map()
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const bucket = mergePlaceBuckets(left.get(key), right.get(key), placesById)
      if (bucket.length > 0) merged.set(key, bucket)
    }
    return merged
  }

  const indexByEdition = new Map()
  for (const [editionId, editionIndex] of addition?.indexByEdition ?? []) {
    indexByEdition.set(editionId, mergeIndex(new Map(), editionIndex))
  }
  return {
    places: [...placesById.values()],
    index: mergeIndex(base?.index, addition?.index),
    entityIndex: mergeIndex(base?.entityIndex, addition?.entityIndex),
    indexByEdition,
  }
}
