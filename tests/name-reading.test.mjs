// Names read by a model passage by passage, in any language, and how a pack is measured against an independent
// reading. The texts are public-domain excerpts: the opening of Romance of the Three Kingdoms (Chinese, Project
// Gutenberg) and pages of Mhudi (English Wikisource) in tests/fixtures.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { historicalLiteratureEdition } from '../server/corpus/historical-literature-works.mjs'
import { nameKeyOf, uniqueNameKey } from '../server/corpus/name-keys.mjs'
import { cleanForm, coverageCandidateForms, entriesInChapters, gatherEntries, isCaselessText, isParatextDivision, isUnspacedText, measuredChapters, namesInReply, needsKindDecision, packCoverage, questionKey, readingPassages, spread, unitChapter } from '../server/corpus/name-reading.mjs'
import { compileNameClaims, findNameClaims, formIsPrinted, isWrittenWithoutSpaces, timesFormIsPrinted, timesFormIsPrintedOutside } from '../server/corpus/prose-names.mjs'
import { LineCache } from '../scripts/data/build-cache.mjs'
import { isParatextDivision as isParatextEnrich } from '../scripts/data/enrich-work-relations.mjs'
import {
  KIND_TEXT,
  buildBatchedKindQuestion,
  buildCommonWordsJudgeQuestion,
  buildCommonWordsSortQuestion,
  buildKindQuestion,
  buildPersonTitlesJudgeQuestion,
  buildPersonTitlesSortQuestion,
  buildQualityCheckQuestion,
  buildReadingQuestion,
  buildReferenceQuestion,
  buildReferenceVerifyQuestion,
  buildUnitFollowUps,
  buildUnitLeadIns,
  filterMissedReferenceEntries,
  isPrintedAfterTitleStandalone,
  isSentenceStartOnlyLowercaseForm,
  isStandaloneTitleForm,
  resolveMinerOwner,
  runBatchedKindDecisions,
  selectQualityCheckExcerpts,
  selectStage2KindExcerpts,
} from '../scripts/data/build-work-names.mjs'
import { excerptsOf } from '../scripts/data/work-text.mjs'
import { languageName, lookupLanguages } from '../scripts/data/wikidata-names.mjs'
import { dataSourceOfFeature, packDataSources } from '../scripts/data/name-data-sources.mjs'

const fixture = (path) => readFileSync(fileURLToPath(new URL(`./fixtures/${path}`, import.meta.url)), 'utf8')
// The opening of chapter 1 of 三國演義, four paragraphs as the edition parses them.
const kingdoms = fixture('three-kingdoms/c1-opening.txt').trim().split(/\n\n/u)
const kingdomUnits = kingdoms.map((text, index) => ({ book: 'c1', address: `c1/${index + 2}`, text }))
// Mhudi, chapter 1, as Wikisource's page text (markup removed for reading).
const mhudi = fixture('mhudi/page-15.txt').replace(/<[^>]+>|\{\{[^}]*\}\}|'''|\}\}/gu, ' ').replace(/[ \t]+/gu, ' ').trim()

test('a key keeps the letters of every script, so names without Latin letters stay apart', () => {
  assert.equal(nameKeyOf('劉備'), '劉備')
  assert.equal(nameKeyOf('d’Artagnan'), 'd-artagnan')
  assert.equal(nameKeyOf('Napoleón Bonaparte'), 'napoleón-bonaparte')
  assert.equal(nameKeyOf('Ἀχιλλεύς'), 'ἀχιλλεύς')
  assert.equal(nameKeyOf('—'), 'name')
  const taken = new Set()
  const keys = ['竇武', '陳蕃', '曹節', '竇武'].map((label) => uniqueNameKey(label, taken))
  assert.deepEqual(keys, ['竇武', '陳蕃', '曹節', '竇武-2'])
})

test('a text is caseless when most of its letters have no case', () => {
  assert.equal(isCaselessText(kingdoms.join('\n')), true)
  assert.equal(isCaselessText(mhudi), false)
  assert.equal(isCaselessText('En uno de los primeros días de Octubre, Gabriel'), false)
})

test('passages join the units of one chapter up to the limit and cut a long unit at sentence ends', () => {
  const passages = readingPassages([...kingdomUnits, { book: 'c2', address: 'c2/1', text: '且說董卓字仲穎，隴西臨洮人也。' }], 400)
  assert.ok(passages.every((passage) => passage.text.length <= 400))
  // A passage never spans two chapters, and every unit is read.
  assert.deepEqual([...new Set(passages.map((passage) => passage.book))], ['c1', 'c2'])
  assert.deepEqual([...new Set(passages.flatMap((passage) => passage.addresses))], [...kingdomUnits.map((unit) => unit.address), 'c2/1'])
  assert.equal(passages.filter((passage) => passage.book === 'c1').map((passage) => passage.text).join('').replace(/\n/gu, ''), kingdoms.join(''))
  // The second paragraph is longer than a short limit, so it is cut after one of its sentences.
  const cut = readingPassages([kingdomUnits[1]], 120)
  assert.ok(cut.length > 1)
  assert.ok(cut.slice(0, -1).every((passage) => /[。；：，]$/u.test(passage.text) || passage.text.length === 120), cut.map((passage) => passage.text).join(' | '))
  assert.equal(cut.map((passage) => passage.text).join(''), kingdoms[1])
})

test('a reply gives only the names the passage prints, with an allowed kind; a reply not in the asked shape is no reply', () => {
  const passage = kingdoms[1]
  const reply = '```json\n{"names":[["竇武","person","竇武"],["陳蕃","person","陳蕃"],["曹節","person","曹節"],["漢朝","group","漢朝"],["劉備","person","劉備"],["秦","state","秦"],["「十常侍」","group","十常侍"]]}\n```'
  assert.deepEqual(namesInReply(reply, passage), [
    { form: '竇武', kind: 'person', full: '竇武' },
    { form: '陳蕃', kind: 'person', full: '陳蕃' },
    { form: '曹節', kind: 'person', full: '曹節' },
    { form: '漢朝', kind: 'group', full: '漢朝' },
  ], '劉備 is not printed here, and "state" is no kind')
  assert.deepEqual(namesInReply('{"names":[["十常侍","group","十常侍"]]}', kingdoms[3]), [{ form: '十常侍', kind: 'group', full: '十常侍' }])
  // In a script with capitals a form must carry a capital, a possessive comes off, and "Bechuana" is printed but "Matabele" is not.
  assert.deepEqual(namesInReply('{"names":[["Bechuana","group","Bechuana"],["Kalahari Desert\'s","place","Kalahari Desert"],["chiefs","group","chiefs"],["Matabele","group","Matabele"]]}', `${mhudi} the Kalahari Desert's edge`), [
    { form: 'Bechuana', kind: 'group', full: 'Bechuana' },
    { form: 'Kalahari Desert', kind: 'place', full: 'Kalahari Desert' },
  ])
  // One character is no name to find: 漢 stands inside 漢朝 and many other words.
  assert.deepEqual(namesInReply('{"names":[["漢","group","漢朝"],["竇武","person","竇武"]]}', passage), [{ form: '竇武', kind: 'person', full: '竇武' }])
  assert.equal(namesInReply('Here are the names: 竇武, 陳蕃', passage), null)
  assert.equal(namesInReply('{"names":[["竇武","person"', passage), null)
  assert.equal(cleanForm(' “Gabriel,” ', false), 'Gabriel')
})

test('forms the passages call by one fullest name are one entry; a form two names share stands alone; the kind is the vote', () => {
  const entries = gatherEntries([
    { form: '張讓', kind: 'person', full: '張讓' },
    { form: '阿父', kind: 'person', full: '張讓' },
    { form: '張讓', kind: 'person', full: '張讓' },
    { form: 'Juan', kind: 'person', full: 'Juan Pérez' },
    { form: 'Juan', kind: 'person', full: 'Juan Pérez' },
    { form: 'Juan', kind: 'person', full: 'Juan García' },
    { form: 'Juan', kind: 'person', full: 'Juan García' },
    { form: 'Juan García', kind: 'person', full: 'Juan García' },
    { form: 'Trafalgar', kind: 'place', full: 'Trafalgar' },
    { form: 'Trafalgar', kind: 'event', full: 'Trafalgar' },
  ])
  const byLabel = new Map(entries.map((entry) => [entry.label, entry]))
  assert.deepEqual(byLabel.get('張讓').forms, ['張讓', '阿父'])
  assert.equal(byLabel.get('Juan').own, true)
  assert.deepEqual(byLabel.get('Juan García').forms, ['Juan García'], 'the shared first name joins neither man')
  assert.equal(byLabel.get('Trafalgar').kindShare, 0.5, 'a split vote is asked again')
  const forms = entries.flatMap((entry) => entry.forms)
  assert.equal(new Set(forms).size, forms.length, 'every form belongs to one entry')
  // A title the passages give to one man in most chapters and to another in the rest joins neither man.
  const title = gatherEntries([
    ...Array.from({ length: 8 }, () => ({ form: '都督', kind: 'person', full: '周瑜' })),
    { form: '都督', kind: 'person', full: '陸遜' },
    { form: '都督', kind: 'person', full: '陸遜' },
    { form: '周瑜', kind: 'person', full: '周瑜' },
    { form: '公瑾', kind: 'person', full: '周瑜' },
    { form: '陸遜', kind: 'person', full: '陸遜' },
  ])
  // A courtesy name the passages mostly give as its own fullest name joins the man their fuller names point to,
  // as the reading of the whole Romance gave 孔明: 174 times itself, 32 times 諸葛亮.
  const courtesy = gatherEntries([
    ...Array.from({ length: 6 }, () => ({ form: '孔明', kind: 'person', full: '孔明' })),
    { form: '孔明', kind: 'person', full: '諸葛亮' },
    { form: '孔明', kind: 'person', full: '諸葛亮' },
    { form: '諸葛亮', kind: 'person', full: '諸葛亮' },
    { form: '諸葛亮', kind: 'person', full: '諸葛亮' },
  ])
  assert.equal(courtesy.length, 1)
  assert.deepEqual(courtesy[0].forms, ['諸葛亮', '孔明'])
  // 玄德 was given itself 118 times, and 劉備 or 劉玄德 (both 劉備's) 72 times: it joins 劉備 though it is
  // its own fullest name in fewer than seven passages of ten.
  const xuande = gatherEntries([
    ...Array.from({ length: 5 }, () => ({ form: '玄德', kind: 'person', full: '玄德' })),
    ...Array.from({ length: 2 }, () => ({ form: '玄德', kind: 'person', full: '劉備' })),
    ...Array.from({ length: 2 }, () => ({ form: '玄德', kind: 'person', full: '劉玄德' })),
    { form: '劉玄德', kind: 'person', full: '劉備' },
    { form: '劉備', kind: 'person', full: '劉備' },
  ])
  assert.deepEqual(xuande.map((entry) => entry.forms), [['劉玄德', '劉備', '玄德']])
  const titled = new Map(title.map((entry) => [entry.label, entry]))
  assert.deepEqual(titled.get('周瑜').forms, ['公瑾', '周瑜'])
  assert.equal(titled.get('都督').own, true)
})

test('a form in a script without capitals is counted and quoted wherever it stands', () => {
  const text = kingdoms.join('\n')
  assert.equal(timesFormIsPrinted(text, '曹節'), 3)
  assert.equal(timesFormIsPrinted(text, '竇武'), 2)
  assert.equal(timesFormIsPrinted(text, '曹節', 2), 2)
  assert.equal(timesFormIsPrinted('Sidney met Ney, and Ney left.', 'Ney'), 2)
  assert.equal(formIsPrinted('Sidney', 'Ney'), false)
  const excerpts = excerptsOf(kingdoms, ['曹節'], { limit: 3, spread: true })
  assert.equal(excerpts.length, 2)
  assert.ok(excerpts.every((excerpt) => excerpt.includes('曹節')))
  // A possessive after a name still finds it, as the reading marks it; a name glued into a longer word does not.
  assert.equal(excerptsOf([mhudi.replace('Bechuana tribes', 'Bechuana’s tribes')], ['Bechuana']).length, 1)
  assert.equal(excerptsOf(['the Sidneys came'], ['Sidney']).length, 0)
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7], 3), [1, 4, 7])
})

// Kalila wa Dimna (Ibn al-Muqaffa), the chapter of the hermit and the guest, as Arabic Wikisource prints it.
const kalila = fixture('kalila-wa-dimna/bab-al-nasik-wal-dayf.txt')

test('a form in a script that puts spaces between words is found only as a word of its own', () => {
  // Arabic has no capitals but separates words: the name Ali (علي) is not in alayka (عليك) or alayhi (عليه).
  assert.equal(isWrittenWithoutSpaces('علي'), false)
  assert.equal(isWrittenWithoutSpaces('曹節'), true)
  assert.equal(kalila.split('علي').length - 1, 4)
  assert.equal(timesFormIsPrinted(kalila, 'علي'), 0)
  assert.equal(excerptsOf([kalila], ['علي']).length, 0)
  // A one-letter word Arabic joins to the next (li-, "to") still leaves the name: "لبيدبا الفيلسوف", to Bidpai the philosopher.
  assert.equal(timesFormIsPrinted(kalila, 'بيدبا'), 1)
  assert.equal(timesFormIsPrinted(kalila, 'الكرخ'), 1)
  assert.equal(excerptsOf([kalila], ['بيدبا']).length, 1)
  // A vowel point Arabic may add after a word leaves it the same word: "عابدٌ".
  assert.equal(timesFormIsPrinted(kalila, 'عابد'), 1)
  // Hebrew joins its one-letter words the same way: "and in Jerusalem".
  assert.equal(timesFormIsPrinted('ובירושלים', 'ירושלים'), 1)
  assert.equal(timesFormIsPrinted('שירושלימה', 'ירושלים'), 0)
  // A Devanagari vowel sign belongs to its word: Rama (राम) is not in Ramayana (रामायण).
  assert.equal(timesFormIsPrinted('रामायण', 'राम'), 0)
  assert.equal(timesFormIsPrinted('राम और सीता', 'राम'), 1)
  // The reading marks the same places as the count finds.
  const books = [{ slug: 'c16', units: [{ unit: '1', text: kalila }] }]
  const claims = [
    { key: 'ali', label: 'علي', kind: 'person', matchNames: ['علي'] },
    { key: 'bidpai', label: 'بيدبا', kind: 'person', matchNames: ['بيدبا'] },
    { key: 'karkh', label: 'الكرخ', kind: 'place', matchNames: ['الكرخ'] },
  ]
  const found = findNameClaims(books, claims)
  assert.deepEqual([...found].map(([key, where]) => [key, where.length]), [['ali', 0], ['bidpai', 1], ['karkh', 1]])
  const { pattern } = compileNameClaims(claims)
  const marked = [...kalila.matchAll(pattern)].map((match) => [match[0], kalila.slice(match.index - 1, match.index + match[0].length)])
  assert.deepEqual(marked, [['بيدبا', 'لبيدبا'], ['الكرخ', ' الكرخ']])
  // A text in Chinese is unspaced, one in Arabic is not.
  assert.equal(isUnspacedText(kingdoms.join('\n')), true)
  assert.equal(isUnspacedText(kalila), false)
  assert.equal(isCaselessText(kalila), true)
})

test('a pack is measured on the first, middle and last chapters of full length', () => {
  const chapters = [{ slug: 'preface', length: 600 }, ...Array.from({ length: 9 }, (_, index) => ({ slug: `c${index + 1}`, length: 9000 + index })), { slug: 'note', length: 40 }]
  assert.deepEqual(measuredChapters(chapters), ['c1', 'c5', 'c9'])
  assert.throws(() => measuredChapters([{ slug: 'c1', length: 10 }, { slug: 'c2', length: 10 }]), /three chapters/u)
})

test('the entries of the measured chapters are found where chapters sit inside books, parts and volumes', () => {
  // War and Peace numbers its chapters inside books and parts, and an epilogue inside its parts.
  const edition = historicalLiteratureEdition('war-and-peace', 'maude-standard-ebooks')
  const measured = ['b1/p1/c1', edition.spinePaths[Math.floor(edition.spinePaths.length / 2)], edition.spinePaths.at(-1)]
  assert.ok(measured.every((slug) => slug.includes('/')))
  const entries = [
    { key: 'pierre', units: ['b1/p1/c1/4', 'b3/p1/c2/1'] },
    { key: 'natasha', units: [`${measured[2]}/7`] },
    { key: 'kutuzov', units: ['b1/p2/c3/7'] },
    // A unit of a chapter whose slug only starts like a measured one is not in it.
    { key: 'dolokhov', units: ['b1/p1/c10/2'] },
    { key: 'counted', count: 3 },
  ]
  assert.deepEqual(entriesInChapters(entries, measured).map((entry) => entry.key), ['pierre', 'natasha'])
  assert.equal(unitChapter('b1/p1/c1/4'), 'b1/p1/c1')
  assert.equal(unitChapter('c2/12'), 'c2')
  // Flat chapter slugs, as Mhudi and Trafalgar have them, keep working.
  assert.deepEqual(entriesInChapters([{ key: 'a', units: ['c1/3'] }, { key: 'b', units: ['c12/3'] }], ['c1', 'c9', 'c17']).map((entry) => entry.key), ['a'])
})

test('coverage counts the names of the reading the work prints three times or more, found by any printed form', () => {
  const text = kingdoms.join('\n')
  const reference = [
    { label: '曹節', forms: ['曹節'] },
    { label: '竇武', forms: ['竇武'] },
    { label: '張讓', forms: ['張讓', '阿父'] },
    { label: '蔡邕', forms: ['蔡邕'] },
  ]
  const times = (form) => timesFormIsPrinted(text, form)
  const measured = packCoverage(reference, new Set(['曹節', '竇武']), times)
  // 曹節 is printed three times; the others fewer, so only it is a recurring name.
  assert.deepEqual(measured, { names: 4, recurring: 1, coverage: 1, missed: [] })
  assert.deepEqual(packCoverage(reference, new Set(['竇武']), times), { names: 4, recurring: 1, coverage: 0, missed: ['曹節'] })
  assert.equal(packCoverage(reference, new Set(), () => 0).coverage, null)
})

test('a name the reading printed with its article or form of address is held by the name alone', () => {
  // Bailén (Galdós), chapters 1, 17 and 34, as the independent reading listed them.
  const reference = [
    { label: 'el Gran Capitán', forms: ['el Gran Capitán'] },
    { label: 'D. Pedro Velarde', forms: ['D. Pedro Velarde', 'don Pedro'] },
    { label: 'Sr. D. Luis de Santorcaz', forms: ['Sr. D. Luis de Santorcaz'] },
    { label: 'D.ª María', forms: ['D.ª María'] },
    { label: 'el Marqués', forms: ['el Marqués'] },
    { label: 'Villarrubia de Santiago', forms: ['Villarrubia de Santiago'] },
  ]
  const measured = packCoverage(reference, new Set(['Gran Capitán', 'Pedro Velarde', 'Luis de Santorcaz', 'María', 'Santiago']), () => 3)
  // A title the pack does not hold, and a place that ends in another name, stay missed.
  assert.deepEqual(measured.missed, ['el Marqués', 'Villarrubia de Santiago'])
  assert.equal(measured.recurring, 6)
})

test('coverage deduplicates leading-article variants, normalizes apostrophes, matches verified book titles, and respects longest-match masking', () => {
  // "the Goat and Bagpipes" and "Goat and Bagpipes" merge into one reference entry rather than double-counting.
  const reference = [
    { label: 'Goat and Bagpipes', forms: ['Goat and Bagpipes'] },
    { label: 'the Goat and Bagpipes', forms: ['the Goat and Bagpipes'] },
    { label: 'Master Hatch', forms: ['Master Hatch'] },
    { label: 'King Olaf', forms: ['King Olaf'] },
    { label: 'St. Mary’s Abbey', forms: ['St. Mary’s Abbey'] },
    { label: 'el Marqués', forms: ['el Marqués'] },
  ]
  const packForms = new Set(['Hatch', 'Olaf', "St. Mary's Abbey"])
  const measured = packCoverage(reference, packForms, () => 3, { titles: new Set(['Master', 'King']) })
  assert.equal(measured.names, 5)
  assert.equal(measured.recurring, 5)
  assert.deepEqual(measured.missed, ['Goat and Bagpipes', 'el Marqués'])

  // Longest-match counting: "Urien" only inside "Owain the son of Urien" / "Urien Rheged" has 0 uncovered prints.
  const text = 'Owain the son of Urien met Urien Rheged. Owain the son of Urien spoke again. John met John Smith, and John laughed with John.'
  assert.equal(timesFormIsPrintedOutside(text, 'Urien', ['Owain the son of Urien', 'Urien Rheged'], 3), 0)
  assert.equal(timesFormIsPrintedOutside(text, 'John', ['John Smith'], 3), 3)
})

test('isParatextDivision excludes editorial front-matter and back-matter while keeping narrative chapters, prologues, and epilogues', () => {
  for (const paratext of [
    { slug: 'v2/list-of-the-more-important-works', title: 'LIST OF THE MORE IMPORTANT WORKS REFERRED TO' },
    { slug: 'appendix', title: 'Appendix' },
    { slug: 'appendix-no-i/commentary-on-the-itinerary', title: 'COMMENTARY ON THE ITINERARY.' },
    { slug: 'introductory', title: 'INTRODUCTORY.' },
    { slug: 'prefatory-note', title: 'PREFATORY NOTE' },
    { slug: 'concerning-the-translation', title: 'Concerning the Translation' },
    { slug: 'concerning-the-original', title: 'Concerning the Original' },
    { slug: 'dissertations-on-cassius-dio', title: 'A List of the More Recent Dissertations on Cassius Dio' },
    { slug: 'articles-on-cassius-dio', title: 'A List of the Principal Articles on Cassius Dio' },
    { slug: 'original-arrangement', title: 'The Original Arrangement of Dio’s Roman History' },
    { slug: 'dedicatory-epistle', title: 'Dedicatory Epistle' },
    { slug: 'subscribers-names', title: 'SUBSCRIBERS’ NAMES.' },
    { slug: 'vocabulary-of-the-mandingo-language', title: 'A VOCABULARY OF THE MANDINGO LANGUAGE.' },
    { slug: 'journey-along-the-banks-of-the/vocabulary-of-the-kensy-and-nouba', title: 'VOCABULARY OF THE KENSY AND NOUBA LANGUAGES:' },
    { slug: 'postscript', title: 'POSTSCRIPT.' },
    { slug: 'contents', title: 'Contents' },
    { slug: 'chronology', title: 'Chronology of the Conspiracy of Catiline' },
    { slug: 'editors-introduction', title: 'Editor’s Introduction to Waverley' },
    { slug: 'v1/translator-s-preface', title: "TRANSLATOR'S PREFACE." },
    { slug: 'v1/author-s-introduction-to-the-first', title: 'AUTHOR’S INTRODUCTION TO THE FIRST VOLUME OF THE ORIGINAL EDITION' },
    { slug: 'v1/publisher-s-note', title: 'Publisher’s Note' },
    { slug: 'advertisement', title: 'ADVERTISEMENT.' },
    { slug: 'advertisement-of-the-editor', title: 'Advertisement of the Editor' },
    { slug: 'notes', title: 'Notes to Rob Roy' },
    { slug: 'notes/b1', title: 'Notes on the First Book' },
    { slug: 'icelandic-chronology', title: 'Icelandic Chronology' },
    { slug: 'summary-of-the-contents', title: 'A Summary of the Contents' },
    { slug: 'epigraph', title: 'Epigraph' },
    { slug: 'appendice', title: 'Appendice' },
    { slug: 'introduccion', title: 'Gerona' },
  ]) {
    assert.equal(isParatextDivision(paratext), true, `${paratext.slug} must be detected as paratext`)
    assert.equal(isParatextEnrich(paratext), true, `${paratext.slug} must match enrich-work-relations paratext`)
  }
  for (const narrative of [
    { slug: 'prologue', title: 'Prologue' },
    { slug: 'epilogue', title: 'Epilogue' },
    { slug: 'epilogue-the-coming-christ/c3', title: 'CHAPTER III' },
    { slug: 'p1/c1', title: 'Chapter 1: Introductory' },
    { slug: 'p2/c43', title: 'Chapter 43: A Postcript Which Should Have Been a Preface' },
    { slug: 'c8', title: 'Chapter 8: Concerning a Court Intrigue' },
    { slug: 'v1/c1', title: 'Chapter I: Introduction' },
    { slug: 'v2/conclusion', title: 'CONCLUSION' },
  ]) {
    assert.equal(isParatextDivision(narrative), false, `${narrative.slug} must remain narrative`)
    assert.equal(isParatextEnrich(narrative), false, `${narrative.slug} must remain narrative in enrich-work-relations`)
  }
})

test('names are looked up in the edition\'s language and the original language', () => {
  assert.deepEqual(lookupLanguages('spa', 'spa'), ['es', 'en'])
  assert.deepEqual(lookupLanguages('eng', 'fra'), ['en', 'fr'])
  assert.deepEqual(lookupLanguages('zho', 'zho', { latin: false }), ['zh', 'zh-hant', 'zh-tw', 'zh-hk'])
  assert.equal(languageName('zho'), 'Chinese')
  assert.equal(languageName('spa'), 'Spanish')
})

test('a location credits the data source its map entry came from', () => {
  assert.equal(dataSourceOfFeature('settlement:reba:madrid'), 'reba-cities')
  assert.equal(dataSourceOfFeature('wikidata:Q2807'), 'wikidata')
  assert.equal(dataSourceOfFeature('river:thames'), null)
  const data = packDataSources(new Set(['wikidata', 'reba-cities']), '2026-12-13')
  assert.deepEqual(data.map((source) => source.id), ['reba-cities', 'wikidata'])
  assert.equal(data[1].version, 'items as read on or before 2026-12-13')
  assert.ok(data.every((source) => source.rights && source.attribution && source.url.startsWith('https://')))
})

test('a build cache keeps every answer as it comes and skips a line a stop cut short', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'names-cache-')), 'reading.jsonl')
  const cache = new LineCache(file)
  let asked = 0
  assert.equal(await cache.through('a', async () => { asked += 1; return '{"names":[]}' }), '{"names":[]}')
  assert.equal(await cache.through('a', async () => { asked += 1; return 'again' }), '{"names":[]}')
  assert.equal(asked, 1)
  appendFileSync(file, '{"key":"b","val')
  const resumed = new LineCache(file)
  assert.equal(resumed.get('a'), '{"names":[]}')
  assert.equal(resumed.has('b'), false)
  writeFileSync(file, '')
  assert.equal(new LineCache(file).has('a'), false)
})

test('Stage 2 and Stage 4 align on named animals, pluralized exemplars, oaths, guardian spirits, territorial designations, masked afterTitle/excerpts, and short dialogue follow-ups', () => {
  // Keep Stage 1 reading.jsonl cache keys byte-for-byte stable.
  assert.equal(
    questionKey('gemma-4-26b-a4b-it', buildReadingQuestion('Sample passage.', { language: 'English' })),
    '302e7ab123bb1c0cba4340e330e0a3912b7dbb7cd0a037cb6e98bcdaed06433a',
  )

  const singleKind = buildKindQuestion('Argos', ['The old hound Argos wagged his tail.'], { language: 'English' })
  const batchedKind = buildBatchedKindQuestion(
    [{ id: 0, label: 'Argos', forms: ['Argos'], excerpts: ['The old hound Argos wagged his tail.'] }],
    { language: 'English' },
  )
  const referencePrompt = buildReferenceQuestion('By Jove! Argos barked near the Duchy.', { language: 'English' })
  const checkPerson = buildQualityCheckQuestion({
    entry: { label: 'Argos', matchNames: ['Argos'], kind: 'person' },
    given: 'Identity or location given: none',
    excerpts: ['The old hound Argos wagged his tail.'],
    language: 'English',
    where: 'Ithaca, -1200–-1180',
  })
  const checkPlace = buildQualityCheckQuestion({
    entry: { label: 'Persia', matchNames: ['Persia'], kind: 'place' },
    given: 'Identity or location given: none',
    excerpts: ['The charger owed its swiftness to the blood of Persia.'],
    language: 'English',
    where: 'Asia, -500–-400',
  })

  for (const [label, prompt] of [
    ['singleKind', singleKind],
    ['batchedKind', batchedKind],
    ['referencePrompt', referencePrompt],
    ['checkPerson', checkPerson],
  ]) {
    assert.match(prompt, /Bucephalus/u, `${label} must exclude named individual animals/mounts`)
    assert.match(prompt, /many Caesars/u, `${label} must exclude pluralized personal names used rhetorically`)
    assert.match(prompt, /by Jove!/u, `${label} must exclude names used solely in oaths/exclamations`)
    assert.match(prompt, /daemon|guardian spirit/iu, `${label} must exclude generic soul/guardian-spirit terms`)
    assert.match(prompt, /Redcoat/u, `${label} must exclude singular ethnic/group epithets`)
  }
  assert.match(KIND_TEXT.person, /never an animal, pet, mount/u)
  assert.match(singleKind, /"the Duchy" or "the Peninsula"/u)
  assert.match(checkPlace, /"blood of Persia"/u)
  assert.match(checkPlace, /"the Duchy"/u)

  // isPrintedAfterTitleStandalone does not let "sor Isabel Monserrat" exempt bare "Isabel" used only in oaths.
  const conventText = '—¡Jesús, Isabel! —gritó la portera. Más tarde habló sor Elena con sor Isabel Monserrat.'
  const titles = new Set(['sor'])
  assert.equal(isPrintedAfterTitleStandalone(conventText, 'Elena', titles, ['Isabel Monserrat']), true)
  assert.equal(isPrintedAfterTitleStandalone(conventText, 'Isabel', titles, ['Isabel Monserrat', 'sor Isabel Monserrat']), false)

  // selectStage2KindExcerpts masks longer forms of other entries and falls back cleanly if all printings are nested.
  const stage2Units = [
    'They crossed the forks of the Wolf river at dawn.',
    'A Wolf scout watched from the ridge.',
  ]
  const maskedStage2 = selectStage2KindExcerpts(stage2Units, ['Wolf'], ['Wolf river'])
  assert.deepEqual(maskedStage2, ['A Wolf scout watched from the ridge.'])
  const nestedOnly = selectStage2KindExcerpts(['They crossed the Wolf river at dawn.'], ['Wolf'], ['Wolf river'])
  assert.deepEqual(nestedOnly, ['They crossed the Wolf river at dawn.'])

  // buildUnitFollowUps attaches same-chapter immediate replies to short (< 140 char) dialogue turns without matching follow-up text.
  const shortUnits = [
    { book: 'c1', address: 'c1/1', text: 'What do you say? "The king fell by the Grenz."' },
    { book: 'c1', address: 'c1/2', text: 'Yes, yes, he fell, but not there; he died upon the White Mountain.' },
    { book: 'c2', address: 'c2/1', text: 'Another chapter begins.' },
  ]
  const followUps = buildUnitFollowUps(shortUnits)
  assert.match(followUps.get('c1/1') ?? '', /^Yes, yes, he fell, but not there;/u)
  assert.equal(followUps.has('c1/2'), false, 'never crosses chapter boundaries')

  const unitByAddress = new Map(shortUnits.map((unit) => [unit.address, unit.text]))
  const checkExcerpts = selectQualityCheckExcerpts(
    { label: 'Grenz', matchNames: ['Grenz'], units: ['c1/1'] },
    { chapterSlugs: ['c1'], otherPackForms: ['White Mountain'], unitByAddress, unitFollowUps: followUps, limit: 2 },
  )
  assert.equal(checkExcerpts.length, 1)
  assert.match(checkExcerpts[0], /by the Grenz\." Yes, yes, he fell, but not there;/u)
  assert.deepEqual(
    excerptsOf(
      shortUnits.map((unit) => (followUps.has(unit.address) ? { text: unit.text, after: followUps.get(unit.address) } : unit.text)),
      ['White Mountain'],
    ),
    ['Yes, yes, he fell, but not there; he died upon the White Mountain.'],
    'follow-up text on c1/1 must never cause c1/1 to match forms printed only in c1/2',
  )
})

test('Stage 2 and Stage 4 handle low-mention multi-word ships, article-only/compound/territorial titles, comma appositives, epigraph attributions, island groups, and inns', () => {
  // Low-mention multi-word person candidates ("Janet Nicoll", "St. Louis") go to Stage 2 excerpt judging,
  // while well-attested multi-word people (mentions >= 3) skip unnecessary excerpt calls.
  assert.equal(
    needsKindDecision({ label: 'Janet Nicoll', forms: ['Janet Nicoll'], kind: 'person', kindShare: 1, mentions: 1, own: false, notName: 0 }, { caseless: false }),
    true,
  )
  assert.equal(
    needsKindDecision({ label: 'Jim Marston', forms: ['Jim Marston'], kind: 'person', kindShare: 1, mentions: 3, own: false, notName: 0 }, { caseless: false }),
    false,
  )

  // Standalone titles capitalized throughout ("the Templar", "the Tsarevitch", "a Sagamore"), compound
  // rank phrases ("Lord Marquis", "Grand Master"), and territorial/order titles without personal names
  // ("Earl of Huntingdon", "the Earl of Salisbury", "Knight of St. John") are recognized as standalone titles,
  // whereas personal names ("Conrade of Montserrat", "David, Earl of Huntingdon", surname "King" in "Mr. King") are not.
  const crusaderText = 'Said the Templar to the Emir. Both spoke with the Tsarevitch and a Sagamore, while Mr. King listened.'
  assert.equal(isStandaloneTitleForm('Templar', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('the Templar', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Tsarevitch', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Sagamore', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Emir', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Lord Marquis', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Earl of Huntingdon', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('the Earl of Salisbury', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Grand Master of the Templars', { fullText: crusaderText }), true)
  assert.equal(isStandaloneTitleForm('Conrade of Montserrat', { fullText: crusaderText }), false)
  assert.equal(isStandaloneTitleForm('Conrade King of Jerusalem', { fullText: crusaderText }), false)
  assert.equal(isStandaloneTitleForm('David, Earl of Huntingdon', { fullText: crusaderText }), false)
  assert.equal(isStandaloneTitleForm('King', { fullText: crusaderText }), false, 'Mr. King alone without "the King" or lowercase "king" stays a surname')

  // Comma-appositive peerage forms ("Conrade, Marquis of Montserrat") match a pack holding "Conrade",
  // whereas inverted subscriber titles ("King, the Rt. Hon. Lord") do not strip to bare "King".
  assert.ok(coverageCandidateForms('Conrade, Marquis of Montserrat').includes('Conrade'))
  assert.equal(coverageCandidateForms('King, the Rt. Hon. Lord').includes('King'), false)
  const appositiveCoverage = packCoverage(
    [{ label: 'Conrade, Marquis of Montserrat', forms: ['Conrade, Marquis of Montserrat'] }],
    new Set(['Conrade of Montserrat', 'Conrade']),
    () => 3,
  )
  assert.deepEqual(appositiveCoverage.missed, [])

  // Epigraph author credits inherit the preceding epigraph quote as leadIn and do NOT glue the opening prose paragraph,
  // and "THE END." does not glue a trailing printer imprint.
  const epigraphUnits = [
    { book: 'c1', address: 'c1/1', text: 'Mine ear is open, and my heart prepared: Say, is my kingdom lost?' },
    { book: 'c1', address: 'c1/2', text: 'Shakespeare' },
    { book: 'c1', address: 'c1/3', text: 'It was a feature peculiar to the colonial wars of North America.' },
    { book: 'c1', address: 'c1/4', text: 'THE END.' },
    { book: 'c1', address: 'c1/5', text: 'BILLING AND SONS, LTD., PRINTERS, GUILDFORD' },
  ]
  const leadIns = buildUnitLeadIns(epigraphUnits)
  const followUps = buildUnitFollowUps(epigraphUnits)
  assert.match(leadIns.get('c1/2') ?? '', /Say, is my kingdom lost\? —$/u)
  assert.equal(followUps.has('c1/2'), false, 'unpunctuated epigraph credit must not glue opening prose paragraph')
  assert.equal(followUps.has('c1/4'), false, 'THE END. must not glue printer colophon')

  // Stage 2 and Stage 4 prompts align on ships, island groups, inns, objects/emblems, scripture titles, and kurens.
  const kindPrompt = buildKindQuestion('Gilbert group', ['Spent four months among the atolls of the Gilbert group.'], { language: 'English' })
  const refPrompt = buildReferenceQuestion('At the Goat and Bagpipes in the Gilbert group.', { language: 'English' })
  const checkGroup = buildQualityCheckQuestion({
    entry: { label: 'Gilbert group', matchNames: ['Gilbert group'], kind: 'group' },
    given: 'Identity or location given: none',
    excerpts: ['Spent four months among the atolls of the Gilbert group.'],
    language: 'English',
    where: 'Pacific Ocean, 1888–1890',
  })
  for (const [name, text] of [['kindPrompt', kindPrompt], ['refPrompt', refPrompt], ['checkGroup', checkGroup]]) {
    assert.match(text, /Gilbert group/u, `${name} must distinguish island groups as place`)
    assert.match(text, /Goat and Bagpipes/u, `${name} must treat named inns/taverns as place`)
    assert.match(text, /Janet Nicoll/u, `${name} must exclude named steamers/ships`)
    assert.match(text, /Couchant Leopard/u, `${name} must exclude heraldic shield emblems/objects`)
    assert.match(text, /chapter in Job/u, `${name} must exclude scripture/book titles`)
  }
  assert.match(KIND_TEXT.group, /never a geographic island group like "Gilbert group"/u)
})

test('Stage 2 commonWords and Stage 4 coverage handle comma-separated dateline places, geographic landforms/oceans, railroads/periodicals, and book-wide verification of missed reference candidates', async () => {
  // 1. Comma-separated compound places ("BOSTON, MASSACHUSETTS", "Paris, France") are covered ONLY when
  // every comma-separated component is already covered by the pack; missing any component keeps it missed.
  const compoundCoverage = packCoverage(
    [
      { label: 'BOSTON, MASSACHUSETTS', forms: ['BOSTON, MASSACHUSETTS'] },
      { label: 'Paris, France', forms: ['Paris, France'] },
      { label: 'Lyon, France', forms: ['Lyon, France'] },
      { label: 'King, the Rt. Hon. Lord', forms: ['King, the Rt. Hon. Lord'] },
    ],
    new Set(['BOSTON', 'MASSACHUSETTS', 'Paris', 'France', 'King']),
    () => 3,
  )
  assert.deepEqual(compoundCoverage.missed, ['Lyon, France', 'King, the Rt. Hon. Lord'])
  assert.equal(compoundCoverage.recurring, 4)

  // 2. Stage 2 commonWords prompts explicitly keep named oceans/landforms/geographic regions even when
  // capitalized from landform words or used attributively alongside geographic mentions, and exclude
  // railroads and newspapers; Stage 4 reference prompt aligns on railroads/companies/newspapers.
  const sortPrompt = buildCommonWordsSortQuestion(['Mediterranean', 'Black Forest', 'the Steppes'], { language: 'English' })
  const judgePrompt = buildCommonWordsJudgeQuestion('Mediterranean', ['Excerpt 1: Sailed across the Mediterranean.'], { language: 'English' })
  const refPrompt = buildReferenceQuestion('Took the Great Western Railway to London and read The Times.', { language: 'English' })
  assert.match(sortPrompt, /named oceans, seas, rivers, mountain ranges, foothills, plains/u)
  assert.match(judgePrompt, /named oceans, seas, rivers, mountain ranges, foothills, plains/u)
  assert.match(judgePrompt, /attributively as long as the book uses it as a proper geographic name/u)
  assert.match(refPrompt, /railroads or railway lines/u)
  assert.match(refPrompt, /newspapers or periodicals/u)

  // 3. Stage 4 book-wide verification prompt & filterMissedReferenceEntries reject single-passage
  // misreadings (e.g. a recurring named horse/mount exposed across book-wide excerpts) while failing
  // closed on genuinely missed places/people and unreadable replies.
  const verifyPrompt = buildReferenceVerifyQuestion({
    label: 'Rocinante',
    forms: ['Rocinante'],
    kind: 'person',
    excerpts: ['He mounted his bony horse Rocinante at dawn.'],
    language: 'English',
    where: 'La Mancha, 1605–1615',
  })
  assert.match(verifyPrompt, /horse, pony, donkey, or mount/u)
  assert.match(verifyPrompt, /railroad\/railway line/u)
  assert.match(verifyPrompt, /attributive-only modifier phrase/u)

  const refEntries = [
    { label: 'Rocinante', kind: 'person', forms: ['Rocinante'] },
    { label: 'the Rocinante', kind: 'person', forms: ['the Rocinante'] },
    { label: 'Black Forest', kind: 'place', forms: ['Black Forest'] },
    { label: 'Unknown Peak', kind: 'place', forms: ['Unknown Peak'] },
    { label: 'Madrid', kind: 'place', forms: ['Madrid'] },
  ]
  const checkedLabels = []
  const filtered = await filterMissedReferenceEntries(
    refEntries,
    ['Rocinante', 'Black Forest', 'Unknown Peak'],
    {
      getExcerpts: (candidate) => (candidate.label === 'Unknown Peak' ? [] : [`Excerpt mentioning ${candidate.label}.`]),
      verifyEntry: async (candidate) => {
        checkedLabels.push(candidate.label)
        return candidate.label !== 'Rocinante'
      },
      concurrency: 2,
    },
  )
  assert.deepEqual(checkedLabels.sort(), ['Black Forest', 'Rocinante'])
  assert.deepEqual(filtered.rejected, ['Rocinante'])
  assert.deepEqual(
    filtered.reference.map((entry) => entry.label),
    ['Black Forest', 'Unknown Peak', 'Madrid'],
    'rejects both article variants of the excluded horse, keeps confirmed missed places, and fails closed when no excerpts exist',
  )
})

test('Stage 2 and Stage 4 align on Classical Chinese/CJK temple & posthumous names, surname+title forms, bare/territorial titles, dialogue tags, and caseless book-wide verification', async () => {
  // Stage 1 reading prompt hash MUST remain byte-for-byte identical so cached Stage 1 readings stay valid.
  assert.equal(
    questionKey('gemma-4-26b-a4b-it', buildReadingQuestion('Sample passage.', { language: 'English' })),
    '302e7ab123bb1c0cba4340e330e0a3912b7dbb7cd0a037cb6e98bcdaed06433a',
  )

  const singleKind = buildKindQuestion('宋仁宗', ['宋仁宗即位，班后与戚夫人侍侧。'], { language: 'Chinese' })
  const batchedKind = buildBatchedKindQuestion(
    [{ id: 0, label: '宋仁宗', forms: ['宋仁宗'], excerpts: ['宋仁宗即位，班后与戚夫人侍侧。'] }],
    { language: 'Chinese' },
  )
  const titlesSort = buildPersonTitlesSortQuestion(['宋仁宗', '班后', '董贵妃', '太子', '吴主'], { language: 'Chinese' })
  const titlesJudge = buildPersonTitlesJudgeQuestion('班后', ['Excerpt 1: 班后问安。'], { language: 'Chinese' })
  const refPrompt = buildReferenceQuestion('宋仁宗问道：“太子何在？”', { language: 'Chinese' })
  const verifyPrompt = buildReferenceVerifyQuestion({
    label: '某人道',
    forms: ['某人道'],
    kind: 'place',
    excerpts: ['某人道：“此事非同小可。”'],
    language: 'Chinese',
    where: 'China, 581–762',
  })
  const checkPerson = buildQualityCheckQuestion({
    entry: { label: '班后', matchNames: ['班后'], kind: 'person' },
    given: 'Identity or location given: none',
    excerpts: ['班后亲临朝会。'],
    language: 'Chinese',
    where: 'China, 1–200',
  })

  for (const [name, prompt] of [
    ['singleKind', singleKind],
    ['batchedKind', batchedKind],
    ['titlesSort', titlesSort],
    ['titlesJudge', titlesJudge],
    ['refPrompt', refPrompt],
    ['verifyPrompt', verifyPrompt],
    ['checkPerson', checkPerson],
  ]) {
    assert.match(prompt, /宋仁宗/u, `${name} must include temple-name guidance`)
    assert.match(prompt, /汉景帝/u, `${name} must include posthumous-name guidance`)
    assert.match(prompt, /班后/u, `${name} must include surname+empress/title guidance`)
    assert.match(prompt, /董贵妃/u, `${name} must include surname+consort guidance`)
    assert.match(prompt, /太子/u, `${name} must exclude bare imperial titles`)
    assert.match(prompt, /吴主/u, `${name} must exclude bare dynastic/territorial ruler titles`)
    assert.match(prompt, /bird\/parrot|birds\/parrots|animal\/pet\/bird\/mount/u, `${name} must exclude named pet birds/parrots`)
  }
  assert.match(KIND_TEXT.person, /宋仁宗/u)
  assert.match(KIND_TEXT.person, /班后/u)
  assert.match(refPrompt, /XX道：/u, 'reference prompt must warn against Classical Chinese <Name>道 dialogue tags')
  assert.match(verifyPrompt, /XX道：/u, 'reference verify prompt must reject Classical Chinese <Name>道 dialogue tags')
  assert.match(singleKind, /XX道：/u, 'Stage 2 kind prompt must reject Classical Chinese <Name>道 dialogue tags')

  // Verify build-work-names.mjs no longer bypasses filterMissedReferenceEntries on caseless scripts.
  const src = readFileSync(fileURLToPath(new URL('../scripts/data/build-work-names.mjs', import.meta.url)), 'utf8')
  assert.equal(src.includes('const { reference: verifiedReference, rejected: referenceRejected } = caseless'), false)
  assert.match(src, /const \{ reference: verifiedReference, rejected: referenceRejected \} = await filterMissedReferenceEntries\(/u)

  // Verify filterMissedReferenceEntries works cleanly on unspaced CJK candidates (rejecting dialogue tags and pet birds while keeping genuine missed names).
  const cjkRef = [
    { label: '某人道', kind: 'place', forms: ['某人道'] },
    { label: '白鹦鹉名', kind: 'person', forms: ['白鹦鹉名'] },
    { label: '宋仁宗', kind: 'person', forms: ['宋仁宗'] },
    { label: '班后', kind: 'person', forms: ['班后'] },
  ]
  const cjkFiltered = await filterMissedReferenceEntries(
    cjkRef,
    ['某人道', '白鹦鹉名', '宋仁宗'],
    {
      getExcerpts: (candidate) => [`包含${candidate.label}的摘录。`],
      verifyEntry: async (candidate) => candidate.label === '宋仁宗',
      concurrency: 2,
    },
  )
  assert.deepEqual(cjkFiltered.rejected.sort(), ['某人道', '白鹦鹉名'])
  assert.deepEqual(cjkFiltered.reference.map((entry) => entry.label), ['宋仁宗', '班后'])
})

test('Stage 2/4 handle sentence-start-only interjections, capitalized-article miner merging, spread batched excerpts, ghosts, book titles, possessives, and descent clans', async () => {
  // Stage 1 reading prompt hash MUST remain byte-for-byte identical so warm reading.jsonl caches stay valid.
  assert.equal(
    questionKey('gemma-4-26b-a4b-it', buildReadingQuestion('Sample passage.', { language: 'English' })),
    '302e7ab123bb1c0cba4340e330e0a3912b7dbb7cd0a037cb6e98bcdaed06433a',
  )

  // 1. isSentenceStartOnlyLowercaseForm flags single-word forms printed lowercase >= 2 times whose
  // capitalized printings occur ONLY at sentence/dialogue/exclamation openers (e.g. minced oaths),
  // without flagging character sobriquets or ordinary names printed mid-sentence capitalized.
  const oathText = [
    '—¡Zounds!... You offend her, sir.',
    '—Oh! zounds, he cried, no more zounds!',
    '—Zounds, well said indeed.',
    '“Peace, little Vengeance,” said her leader. Vengeance and retribution require a long time; revenge and vengeance alike.',
  ].join('\n')
  assert.equal(isSentenceStartOnlyLowercaseForm(oathText, 'Zounds'), true)
  assert.equal(isSentenceStartOnlyLowercaseForm(oathText, 'Vengeance'), false, 'mid-sentence capitalized character sobriquet is not flagged')
  assert.equal(isSentenceStartOnlyLowercaseForm(oathText, 'Peace'), false, 'only printed lowercase 0 times')

  // 2. resolveMinerOwner merges mined bare/article variants into an existing same-kind entry when unambiguous.
  const vengeanceEntry = { label: 'The Vengeance', forms: ['The Vengeance'], kind: 'person' }
  const openHandEntry = { label: 'Open Hand', forms: ['Open Hand'], kind: 'person' }
  const placeEntry = { label: 'The Hague', forms: ['The Hague'], kind: 'place' }
  const known = new Map([
    ['The Vengeance', vengeanceEntry],
    ['Open Hand', openHandEntry],
    ['The Hague', placeEntry],
  ])
  assert.equal(resolveMinerOwner('Vengeance', 'Vengeance', 'person', known), vengeanceEntry)
  assert.equal(resolveMinerOwner('The Open Hand', 'The Open Hand', 'person', known), openHandEntry)
  assert.equal(resolveMinerOwner('Vengeance', 'Vengeance', 'place', known), null, 'never merges across different kinds')
  assert.equal(resolveMinerOwner('Hague', 'Hague', 'place', known), placeEntry)

  // 3. runBatchedKindDecisions spreads 4-element excerpt lists across start/middle/end instead of slicing off Excerpt 4.
  const seenBatchPrompts = []
  const tempDecisions = new LineCache(join(mkdtempSync(join(tmpdir(), 'minnex-batch-spread-')), 'decisions.jsonl'))
  const batched = await runBatchedKindDecisions(
    [
      { label: 'Driver', forms: ['Driver'], excerpts: ['Ex1 start carriage.', 'Ex2 early mules.', 'Ex3 mid bells.', 'Ex4 end widow of Driver.'] },
      { label: 'Town', forms: ['Town'], excerpts: ['Arrived in Town at noon.'] },
    ],
    {
      getExcerpts: (item) => item.excerpts,
      decisions: tempDecisions,
      model: 'test-model',
      language: 'English',
      askBatch: async (question) => {
        seenBatchPrompts.push(question)
        return JSON.stringify({
          results: [
            { id: 0, kind: 'person', full: 'Driver' },
            { id: 1, kind: 'place', full: 'Town' },
          ],
        })
      },
      fallback: async () => null,
    },
  )
  assert.equal(seenBatchPrompts.length, 1)
  assert.match(seenBatchPrompts[0], /Ex1 start carriage\./u)
  assert.match(seenBatchPrompts[0], /Ex4 end widow of Driver\./u, 'batched Stage 2 must preserve the end-of-book spread excerpt')
  assert.equal(batched.results[0]?.kind, 'person')

  // 4. Local historical/regional titles (alkaid, mansa, seniora, tío) are recognized as standalone titles.
  const travelText = 'The Alkaid and the Mansa spoke with the Dooty and a Seniora.'
  assert.equal(isStandaloneTitleForm('Alkaid', { fullText: travelText }), true)
  assert.equal(isStandaloneTitleForm('Mansa', { fullText: travelText }), true)
  assert.equal(isStandaloneTitleForm('Seniora', { fullText: travelText }), true)

  // 5. Stage 2 and Stage 4 prompts align on ghosts/apparitions, inanimate machines, minced oaths,
  // book/novel titles (including names inside titles), possessive person references, character sobriquets,
  // and collective descent clan names ("sons of <Clan>").
  const kindPrompt = buildKindQuestion('Test', ['Excerpt text.'], { language: 'English' })
  const titlesSort = buildPersonTitlesSortQuestion(['Test'], { language: 'English' })
  const titlesJudge = buildPersonTitlesJudgeQuestion('Test', ['Excerpt 1: Test.'], { language: 'English' })
  const commonSort = buildCommonWordsSortQuestion(['Test'], { language: 'English' })
  const commonJudge = buildCommonWordsJudgeQuestion('Test', ['Excerpt 1: Test.'], { language: 'English' })
  const refPrompt = buildReferenceQuestion('Sample text.', { language: 'English' })
  const verifyPrompt = buildReferenceVerifyQuestion({
    label: 'Test',
    forms: ['Test'],
    kind: 'person',
    excerpts: ['Sample excerpt.'],
    language: 'English',
    where: 'Europe, 1775–1795',
  })
  const checkPerson = buildQualityCheckQuestion({
    entry: { label: 'Test', matchNames: ['Test'], kind: 'person' },
    given: 'Identity or location given: none',
    excerpts: ['Sample excerpt.'],
    language: 'English',
    where: 'Europe, 1775–1795',
  })

  for (const [name, prompt] of [
    ['kindPrompt', kindPrompt],
    ['titlesSort', titlesSort],
    ['titlesJudge', titlesJudge],
    ['refPrompt', refPrompt],
    ['verifyPrompt', verifyPrompt],
    ['checkPerson', checkPerson],
  ]) {
    assert.match(prompt, /ghosts?, spectres?, phantoms?, apparitions?|ghost\/spectre\/phantom\/apparition/u, `${name} must exclude ghosts/apparitions`)
    assert.match(prompt, /minced\/colloquial oaths?|minced oath/u, `${name} must exclude minced oaths/dialogue exclamations`)
    assert.match(prompt, /machines?, devices?|machine\/device/u, `${name} must exclude inanimate machines/devices`)
    assert.match(prompt, /solely inside a .*title|solely inside the title/iu, `${name} must exclude names appearing solely inside book/work titles`)
  }
  assert.match(commonSort, /book, novel, play, series, or scripture title/u)
  assert.match(commonJudge, /book, novel, play, series, or scripture title/u)
  assert.match(kindPrompt, /sons of <Clan>/u)
  assert.match(checkPerson, /sons of <Clan>/u)
  assert.match(KIND_TEXT.group, /sons of <Clan>/u)
  assert.match(KIND_TEXT.person, /possessive\/genitive/u)
  assert.match(checkPerson, /possessive or genitive/u)
  assert.match(verifyPrompt, /common-noun building\/court\/institutional/u)
})
