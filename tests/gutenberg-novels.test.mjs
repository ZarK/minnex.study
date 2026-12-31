// The Project Gutenberg novels of the western shelf: the printed forms their plain-text files
// use, each shown on lines taken from the real file.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseChapteredEdition, parseGutenbergText, strayControlCharacters } from '../server/corpus/chaptered-prose.mjs'
import { capitalsAsTitle, spelledNumber } from '../server/corpus/works/shared/gutenberg-novels.mjs'

const gutenberg = (title, body) => `Title: ${title}\n\n*** START OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()} ***\n\n${body}\n\n*** END OF THE PROJECT GUTENBERG EBOOK ${title.toUpperCase()} ***\n`
const CHAPTERS = [{ pattern: /^CHAPTER ([A-Z-]+)\.?$/u, path: (_match, _part, count) => `c${count}` }]

test('a note set under its paragraph behind a star goes to the paragraph that cites it', () => {
  // Rob Roy (Project Gutenberg #7025): the introduction, and the second volume's chapters.
  const body = [
    'CHAPTER FIRST.',
    'lies buried at the church of Fortingal, where his sepulchre, covered with\na large stone,* is still shown, and where his great strength and courage\nare the theme of many traditions.*',
    '* Note A. The Grey Stone of MacGregor.',
    '** Note B. Dugald Ciar Mhor.',
    'MacGregor\'s brother was one of the very few of the tribe who was slain.',
    'won by ye mony a fair pund sterling--Sae, an it come to the warst, I\'se\neen lay the head o\' the sow to the tail o\' the grice.” *',
    '* _Anglice,_ the head of the sow to the tail of the pig.',
    '“Our loch ne\'er saw the Cawmil lymphads,” * said the bigger Highlander.',
    '* _Lymphads._ The galley which the family of Argyle and others of the *\nClan Campbell carry in their arms.',
    '                  Think of this as you take tobacco.” *',
    '* [The lines here quoted belong to or were altered from a set of verses\nat one time very popular in England.]',
    '* * * * *',
    'I did not altogether understand.',
    // The Heart of Mid-Lothian (#6944) sets one note with no space behind its star.
    'bountith, or sae muckle as a black pair oí cheverons!”*',
    '*Cheverons--gloves.',
  ].join('\n\n')
  const read = (options) => parseGutenbergText(gutenberg('Rob Roy', body), { sections: CHAPTERS, ...options }).books[0].units
  const units = read({ starredNotes: true })
  assert.deepEqual(units.map((unit) => unit.text), [
    'lies buried at the church of Fortingal, where his sepulchre, covered with a large stone, is still shown, and where his great strength and courage are the theme of many traditions.',
    'MacGregor\'s brother was one of the very few of the tribe who was slain.',
    'won by ye mony a fair pund sterling—Sae, an it come to the warst, I\'se een lay the head o\' the sow to the tail o\' the grice.”',
    '“Our loch ne\'er saw the Cawmil lymphads,” said the bigger Highlander.',
    'Think of this as you take tobacco.”',
    'I did not altogether understand.',
    'bountith, or sae muckle as a black pair oí cheverons!”',
  ])
  assert.deepEqual(units[6].footnotes, ['Cheverons—gloves.'])
  assert.deepEqual(units[0].footnotes, ['Note A. The Grey Stone of MacGregor.', 'Note B. Dugald Ciar Mhor.'])
  assert.deepEqual(units[2].footnotes, ['Anglice, the head of the sow to the tail of the pig.'])
  assert.deepEqual(units[3].footnotes, ['Lymphads. The galley which the family of Argyle and others of the Clan Campbell carry in their arms.'])
  assert.deepEqual(units[4].footnotes, ['[The lines here quoted belong to or were altered from a set of verses at one time very popular in England.]'])
  assert.equal(units[1].footnotes, undefined)
  // Without the option nothing moves: an edition that does not print notes this way is read as before.
  assert.equal(read({}).length, 13)
})

test('a starred paragraph nothing cites stays where it is printed', () => {
  const units = parseGutenbergText(gutenberg('Rob Roy', 'CHAPTER FIRST.\n\nA plain paragraph.\n\n* A line that opens with a star.'), { sections: CHAPTERS, starredNotes: true }).books[0].units
  assert.deepEqual(units.map((unit) => unit.text), ['A plain paragraph.', '* A line that opens with a star.'])
})

test('a glossary keeps each entry on its own line, and a book is named by its heading', () => {
  // Old Mortality (Project Gutenberg #6941): the end of the peroration and the glossary.
  const body = 'VOLUME II.\n\nCHAPTER I.\n\npublic. I rest, esteemed Reader, thine as thou shalt construe me,\n\nJEDEDIAH CLEISHBOTHAM.\nGANDERCLEUGH, Nov. 15, 1816.\n\n\nGLOSSARY.\n\nA’, all.\nA’body, everybody.\nAboon, abune, above.\nAe, one.\n\nYerl, earl.\nYestate, estate.'
  const sections = [
    { pattern: /^VOLUME (I|II)\.$/u, part: (match) => `v${match[1].length}`, partTitle: (match) => `Volume ${match[1]}` },
    { pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: (_match, part, count) => `${part}/c${count}` },
    { pattern: /^GLOSSARY\.$/u, path: () => 'glossary', title: 'Glossary', eachLine: true },
  ]
  const parsed = parseGutenbergText(gutenberg('Old Mortality', body), { sections })
  assert.deepEqual(parsed.dividers, [['v2', 'Volume II']])
  assert.deepEqual(parsed.books.map((book) => book.slug), ['v2/c1', 'glossary'])
  assert.deepEqual(parsed.books[0].units.map((unit) => unit.text), ['public. I rest, esteemed Reader, thine as thou shalt construe me,', 'JEDEDIAH CLEISHBOTHAM. GANDERCLEUGH, Nov. 15, 1816.'])
  assert.deepEqual(parsed.books[1].units.map((unit) => unit.text), ['A’, all.', 'A’body, everybody.', 'Aboon, abune, above.', 'Ae, one.', 'Yerl, earl.', 'Yestate, estate.'])
})

test('a printed contents list that repeats the headings is left out down to its last entry', () => {
  // Kenilworth (Project Gutenberg #1606): the contents, the introduction and the first chapter.
  const body = 'KENILWORTH. by Sir Walter Scott, Bart.\n\n\n\nContents\n\nINTRODUCTION\n\nKENILWORTH\n\nCHAPTER I.\n\nCHAPTER II.\n\nNOTES.\n\n\n\n\nINTRODUCTION\n\nA certain degree of success, real or supposed, in the delineation of\nQueen Mary, naturally induced the author to attempt something similar\n\n\nKENILWORTH\n\n\n\nCHAPTER I.\n\nIt is the privilege of tale-tellers to open their story in an inn, the\n\nCHAPTER II.\n\nSecond.\n\nNOTES.\n\nNote 1. Ch. III.--FOSTER, LAMBOURNE, AND THE BLACK BEAR.'
  const sections = [
    { pattern: /^Contents$/u, skip: true, through: /^NOTES\.$/u },
    { pattern: /^INTRODUCTION$/u, path: () => 'introduction', title: 'Introduction' },
    { pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: (_match, _part, count) => `c${count}` },
    { pattern: /^NOTES\.$/u, path: () => 'notes', title: 'Notes' },
  ]
  const parsed = parseGutenbergText(gutenberg('Kenilworth', body), { sections, leaveOut: /^KENILWORTH$/u })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.units.length]), [['introduction', 1], ['c1', 1], ['c2', 1], ['notes', 1]])
  assert.match(parsed.books[0].units[0].text, /^A certain degree of success/u)
  assert.throws(() => parseGutenbergText(gutenberg('Kenilworth', 'Contents\n\nCHAPTER I.\n\nIt is.'), { sections }), /contents list/u)
})

test('headings in capitals read as titles, and spelled numbers as numbers', () => {
  assert.equal(capitalsAsTitle('THE POOR TORTOISE.  NEW CHANGES FOR NYDIA.'), 'The Poor Tortoise. New Changes for Nydia')
  assert.equal(capitalsAsTitle('THE SAME TO THE SAME (In continuation.)'), 'The Same to the Same (In continuation.)')
  assert.equal(capitalsAsTitle('ALEXANDER FAIRFORD, W.S., TO MR. DARSIE LATIMER'), 'Alexander Fairford, W.S., to Mr. Darsie Latimer')
  assert.equal(capitalsAsTitle('LATIMER’S JOURNAL, IN CONTINUATION'), 'Latimer’s Journal, in Continuation')
  assert.equal(capitalsAsTitle('Preliminary.'), 'Preliminary')
  assert.equal(capitalsAsTitle('TO THE RIGHT HON. C. T. D’EYNCOURT, M.P.'), 'To the Right Hon. C. T. D’Eyncourt, M.P.')
  assert.equal(capitalsAsTitle('\'THE HOUR IS COME!\''), '\'The Hour Is Come!\'')
  assert.equal(capitalsAsTitle('HENRY VIII AND THE TOWER'), 'Henry VIII and the Tower')
  assert.deepEqual(['FIRST', 'TWELFTH', 'THIRTEEN', 'TWENTIETH', 'TWENTY-FIRST', 'TWENTY-EIGHTH', 'THE SECOND', 'FORTY-FOUR'].map(spelledNumber), [1, 12, 13, 20, 21, 28, 2, 44])
  assert.equal(spelledNumber('THIRTEETH'), null)
})

test('a book is named by the line under its number, and the notes at the end go back to what cites them', () => {
  // Harold (Project Gutenberg #7684): the head of the first book, and its first collected note.
  const body = 'CONTENTS\n\nBOOK FIRST\nThe Norman Visitor, the Saxon King, and the Danish Prophetess\n\n\n\nBOOK I.\nTHE NORMAN VISITOR, THE SAXON KING, AND THE DANISH PROPHETESS.\n\n\n\n\nCHAPTER I.\n\nMerry was the month of May in the year of our Lord 1052.  Few were the\nboys, and few the lasses, who overslept themselves on the first of that\nbuxom month.\n\nand from the frequent interruptions of the foliage, you caught long\nglimpses of the road to the shrine of Saint Thomas [7].\n\nFOOTNOTES\n\n[7]  The clergy, with their usual violence against all May sports.\n\nTHE END.'
  const sections = [
    { pattern: /^CONTENTS$/u, skip: true },
    { pattern: /^BOOK ([IVXLC]+)\.$/u, part: (_match, count) => `b${count}`, partTitle: (match) => `Book ${match[1]}`, titled: capitalsAsTitle },
    { pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: (_match, part, count) => `${part}/c${count}` },
    { pattern: /^FOOTNOTES$/u, notes: true },
    { pattern: /^THE END\.$/u, endsNotes: true },
  ]
  const parsed = parseGutenbergText(gutenberg('Harold', body), { sections })
  assert.deepEqual(parsed.dividers, [['b1', 'Book I: The Norman Visitor, the Saxon King, and the Danish Prophetess']])
  assert.deepEqual(parsed.books.map((book) => book.slug), ['b1/c1'])
  assert.equal(parsed.books[0].units.length, 2)
  assert.match(parsed.books[0].units[1].text, /the shrine of Saint Thomas\.$/u)
  assert.deepEqual(parsed.books[0].units[1].footnotes, ['The clergy, with their usual violence against all May sports.'])
})

test('what a book prints between its heading and its first chapter is the book’s opening', () => {
  // Rienzi (Project Gutenberg #1396): the head of the first book, and of the second, which has no motto.
  const body = 'BOOK I. -- THE TIME, THE PLACE, AND THE MEN.\n\n“From his youth he was nourished with the milk of eloquence; a good\ngrammarian, a better rhetorician, well versed in the writings of\nauthors.”--“Life of Cola di Rienzi.”\n\n\n\nChapter 1.I. The Brothers.\n\nThe celebrated name which forms the title to this work will sufficiently\napprise the reader.\n\nBOOK II. THE REVOLUTION\n\nChapter 2.I. The Knight of Provence, and his Proposal.\n\nIt was nearly noon.'
  const sections = [
    { pattern: /^BOOK ([IVXLC]+)\. (?:-- )?(.+?)\.?$/u, part: (_match, count) => `b${count}`, partTitle: (match) => `Book ${match[1]}: ${capitalsAsTitle(match[2])}`, opening: true },
    { pattern: /^Chapter \d+\.([IVXLC]+)\. (.+?)\.?$/u, path: (_match, part, count) => `${part}/c${count}`, title: (match) => `Chapter ${match[1]}: ${match[2]}`, wraps: true, finishTitle: (title) => title.replace(/--/gu, '—') },
  ]
  // A chapter title that runs over two lines, with the typist's double hyphen for a dash.
  const wrapped = parseGutenbergText(gutenberg('Rienzi', 'Chapter 1.II. An Historical Survey--not to Be Passed Over, Except by\nThose Who Dislike to Understand What They Read.\n\nYears had passed away.'), { sections })
  assert.equal(wrapped.books[0].title, 'Chapter II: An Historical Survey—not to Be Passed Over, Except by Those Who Dislike to Understand What They Read')
  const parsed = parseGutenbergText(gutenberg('Rienzi', body), { sections })
  assert.deepEqual(parsed.dividers, [['b1', 'Book I: The Time, the Place, and the Men'], ['b2', 'Book II: The Revolution']])
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.length]), [
    ['b1/opening', 'Book I: The Time, the Place, and the Men', 1],
    ['b1/c1', 'Chapter I: The Brothers', 1],
    ['b2/c2', 'Chapter I: The Knight of Provence, and his Proposal', 1],
  ])
  assert.match(parsed.books[0].units[0].text, /^“From his youth he was nourished with the milk of eloquence/u)
  // Without the option the motto is lost, as before.
  const before = parseGutenbergText(gutenberg('Rienzi', body), { sections: [{ ...sections[0], opening: false }, sections[1]] })
  assert.deepEqual(before.books.map((book) => book.slug), ['b1/c1', 'b2/c2'])
})

test('a collected note nothing cites is kept beside the note before it', () => {
  // Harold (Project Gutenberg #7684): note 298 is printed among the collected notes, and no page cites it.
  // (The file sets notes 193 and 194 with no blank line between them; 297 and 298 are set so here.)
  const body = 'NOTES\n\nmust have been silently settled long before the day in which the Witan\nelected him unanimi omnium consensu. [297]\n\ndisposal of the corpse, he selected his own stoutest baron, William\nMallet, for that purpose. [299]\n\nFOOTNOTES\n\n[297]  Vit. Harold. Chron. Ang. Norm.\n[298]  Laing’s Note to Snorro Sturleson, vol. iii. p. 101.\n\n[299]  This William Mallet was the father of Robert Mallet.\n\nTHE END.'
  const sections = [
    { pattern: /^NOTES$/u, path: () => 'notes', title: 'Notes' },
    { pattern: /^FOOTNOTES$/u, notes: true },
    { pattern: /^THE END\.$/u, endsNotes: true },
  ]
  const kept = parseGutenbergText(gutenberg('Harold', body), { sections, everyCollectedNote: true })
  assert.deepEqual(kept.books[0].units.map((unit) => unit.footnotes), [
    ['Vit. Harold. Chron. Ang. Norm.', 'Laing’s Note to Snorro Sturleson, vol. iii. p. 101.'],
    ['This William Mallet was the father of Robert Mallet.'],
  ])
  // A first note nothing cites has no place to go.
  assert.throws(() => parseGutenbergText(gutenberg('Harold', body.replace(' [297]', '')), { sections, everyCollectedNote: true }), /Note 297 is cited nowhere/u)
})

test('a note in brackets that runs over a blank line is one note', () => {
  // Hereward (Project Gutenberg #7815), chapter I: a footnote that ends in a couplet.
  const body = 'CHAPTER I.\n\nof fairy and fay. [Footnote: Wace, author of the “Roman de Rou,” went to\nBrittany a generation later, to see those same fairies: but had no\nsport; and sang,--\n\n   “Fol i alai, fol m’en revins;\n    Folie quis, por fol me tins”]\n\nHe went to the war.'
  const options = { sections: [{ pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: () => 'c1' }], characters: [[/\[Footnote: /gu, '[Note: ']], verseIndent: 3 }
  const units = parseGutenbergText(gutenberg('Hereward', body), { ...options, notesOverParagraphs: true }).books[0].units
  assert.deepEqual(units.map((unit) => unit.text), ['of fairy and fay.', 'He went to the war.'])
  assert.deepEqual(units[0].footnotes, ['Wace, author of the “Roman de Rou,” went to Brittany a generation later, to see those same fairies: but had no sport; and sang,—\n\n“Fol i alai, fol m’en revins;\nFolie quis, por fol me tins”'])
  // A note that never closes is a fault of the file, not text to lose.
  assert.throws(() => parseGutenbergText(gutenberg('Hereward', body.replace('tins”]', 'tins”')), { ...options, notesOverParagraphs: true }), /never closes/u)
})

test('a numbered note set under its chapter can run over a blank line', () => {
  // De Kerels van Vlaanderen (Project Gutenberg #13625), chapter II: a note that ends in its source.
  const body = 'II\n\nen verdween achter St-Christoffels-kapelle.[17]\n\nVOETNOTEN:\n\n[Voetnoot 17: "Burchard, die wreede, woedende, onversaagde krijgsman,\nbegaafd met eene wonderlijke lichaamskracht."\n\nGALBERTUS, uitgegeven door Guizot, _Collection des Mém. rel. à l\'hist.\nde Fr._, tom. VIII, pag. 314.]\n\nIII\n\nDe zon was op.'
  const options = { sections: [{ pattern: /^([IVXLC]+)$/u, path: (_match, _part, count) => `c${count}` }], leaveOut: /^VOETNOTEN:$/u, characters: [[/_+/gu, '']], notesOverParagraphs: true }
  const books = parseGutenbergText(gutenberg('De Kerels van Vlaanderen', body), options).books
  assert.deepEqual(books.map((book) => book.units.map((unit) => unit.text)), [['en verdween achter St-Christoffels-kapelle.'], ['De zon was op.']])
  assert.deepEqual(books[0].units[0].footnotes, ['"Burchard, die wreede, woedende, onversaagde krijgsman, begaafd met eene wonderlijke lichaamskracht."\n\nGALBERTUS, uitgegeven door Guizot, Collection des Mém. rel. à l\'hist. de Fr., tom. VIII, pag. 314.'])
})

test('a file read in the wrong Latin encoding shows as control characters, and is caught when measured', () => {
  // Quatrevingt-treize (Project Gutenberg #9645) carries its œ and Œ as the Windows-1252 bytes 0x9C and 0x8C.
  const sections = [{ pattern: /^([IVXLC]+)\.\s+([^\p{Ll}]+)$/u, path: (_match, _part, count) => `c${count}`, title: (match) => `${match[1]}. ${match[2]}` }]
  const bytes = Buffer.from(gutenberg('Quatrevingt-treize', 'VI.  SEIN GUÉRI, C\u008cUR SAIGNANT\n\nGauvain avait un chef-d\'\u009cuvre à faire.'), 'latin1')
  const read = (encoding) => parseChapteredEdition({ format: 'gutenberg-text', encoding, textAssetId: 'text', sections }, new Map([['text', bytes]]))
  assert.deepEqual(strayControlCharacters(read('latin1')), [{ division: 'c1', where: 'title', character: 'U+008C' }, { division: 'c1', where: 'paragraph 1', character: 'U+009C' }])
  const windows = read('windows-1252')
  assert.deepEqual(strayControlCharacters(windows), [])
  assert.equal(windows.books[0].title, 'VI. SEIN GUÉRI, CŒUR SAIGNANT')
  assert.equal(windows.books[0].units[0].text, 'Gauvain avait un chef-d\'œuvre à faire.')
})

test('Quatrevingt-treize is read as Windows-1252, the encoding its œ is in', async () => {
  const { WORK } = await import('../server/corpus/works/quatrevingt-treize.mjs')
  assert.equal(WORK.editions[0].encoding, 'windows-1252')
})
