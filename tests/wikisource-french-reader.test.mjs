// What the French Wikisource reader does with the pages of the three Dumas novels beyond the
// contents an index page gives: the options of a work (part headings, paragraphs left out), the
// transcribers' notes, the verse and the headings its templates set, and the words joined over a
// page turn. Lines and pages are the real ones as French Wikisource holds them (Joseph Balsamo,
// Ange Pitou, La Comtesse de Charny); the italic word and the verse that run over a page turn
// have no page in these three works, so those two are set from the shapes the reader documents.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { parseWikisourceMainspace, transcludePages, wikiBlocks } from '../server/corpus/formats/wikisource.mjs'

const fixture = (name) => readFileSync(new URL(`./fixtures/prose-formats/wikisource/${name}`, import.meta.url), 'utf8')
const blocks = (wikitext) => wikiBlocks(wikitext, 'fr', { wiki: 'fr' }).blocks
const page = (index, number, name) => transcludePages(`<pages index="${index}" from=${number} to=${number} />`, (_index, scan) => fixture(`${name}-${scan}.txt`), 'fr')
const BALSAMO = 'Dumas - Joseph Balsamo, Lévy frères, 1872, volume 1.djvu'
const proofread = (text) => `<noinclude><pagequality level="4" user="x" /></noinclude>${text}`

// The scans of the introduction of Joseph Balsamo (11 and 18) and of the last page of the novel (1529).
const SCANS = { 11: 'fr-balsamo-page', 18: 'fr-balsamo-page', 1529: 'fr-balsamo-page' }
const transcluded = (_index, scan) => (SCANS[scan] ? fixture(`${SCANS[scan]}-${scan}.txt`) : null)
const chapterPage = (scan) => `<pages index="${BALSAMO}" from=${scan} to=${scan} />`
const MAIN = '* [[Joseph Balsamo/Introduction I]]\n* [[Joseph Balsamo/Introduction II]]\n* [[Joseph Balsamo/Épilogue]]\n'
const pages = new Map([
  ['Joseph Balsamo/Introduction I', chapterPage(11)],
  ['Joseph Balsamo/Introduction II', chapterPage(18)],
  ['Joseph Balsamo/Épilogue', chapterPage(1529)],
])
const parse = (options) => parseWikisourceMainspace({ index: MAIN, pages, transcluded }, { wiki: 'fr', title: 'Joseph Balsamo', ...options })
const outline = (books) => books.map((book) => [book.slug, book.title])

test('partHeadings: a chapter page that opens with the heading of a part opens that part', () => {
  // Scan 11 prints INTRODUCTION over "I. LE MONT-TONNERRE"; scan 18 opens chapter II alone.
  assert.deepEqual(outline(parse({ partHeadings: true }).books), [
    ['introduction/c1', 'I. LE MONT-TONNERRE'],
    ['introduction/c2', 'II. CELUI QUI EST.'],
    ['epilogue', 'Épilogue'],
  ])
  // Without the option the next chapter page stands outside the part.
  assert.deepEqual(outline(parse({}).books), [['introduction/c1', 'I. LE MONT-TONNERRE'], ['c2', 'II. CELUI QUI EST.'], ['epilogue', 'Épilogue']])
})

test('leaveOutParagraphs: a paragraph the pages print that is no text of the work is dropped, and one never met stops the parse', () => {
  const read = (options) => parse(options).books.at(-1).units.map((unit) => unit.text)
  assert.ok(read({}).includes('FIN DE JOSEPH BALSAMO.'))
  const kept = read({ leaveOutParagraphs: ['FIN DE JOSEPH BALSAMO.'] })
  assert.ok(!kept.includes('FIN DE JOSEPH BALSAMO.'))
  assert.match(kept.at(-1), /^— Demain, elle sera exilée, dit le vieillard\. Adieu, monsieur Marat…$/u)
  assert.throws(() => parse({ leaveOutParagraphs: ['FIN DE JOSEPH BALSAMO.', 'FIN DU TOME TROISIÈME.'] }), /does not print the paragraph it is said to leave out: FIN DU TOME TROISIÈME\./u)
  assert.throws(() => parse({ leaveOutParagraphs: ['A', 'B'] }), /does not print the paragraphs it is said to leave out: A \| B\./u)
})

test('a note the transcribers added is not the book\'s: "(note WS)" drops it, "[Note WS : …]" is cut from the note it follows', () => {
  // Joseph Balsamo, scan 508: the note is the transcribers' alone.
  assert.deepEqual(blocks('mon cœur la donne malgré moi<ref>\'\'Les Confessions\'\', Livre {{rom-maj|IV}} (note WS).</ref>. »').map(({ text, footnotes }) => [text, footnotes]), [['mon cœur la donne malgré moi. »', undefined]])
  // Scan 1026: the note is the book's, and the transcribers' words after it are theirs.
  const [block] = blocks('les lettres mystérieuses {{lié|L. P. D.}}<ref>\'\'{{lang|la|Lilia pedibus destrue}}\'\'. [Note WS : « Foule les lys aux pieds. »]</ref>')
  assert.equal(block.text, 'les lettres mystérieuses L. P. D.')
  assert.deepEqual(block.footnotes, ['Lilia pedibus destrue.'])
})

test('the notes a page sets by hand: {{refl}} marks the text, {{refa}} numbers the note, and the note is no heading', () => {
  // La Comtesse de Charny, scan 628: the page closes with Michelet's note in its own paragraphs.
  const texts = blocks(page('Dumas - La Comtesse de Charny, 1858, tome 2.djvu', 628, 'fr-charny-page')).map((block) => block.text)
  assert.ok(texts.includes('Nous allons le dire en deux mots, pour que sorte à tout jamais de l’obscurité chaque point de cette lugubre histoire¹.'))
  assert.ok(texts.some((text) => /^1\. « L’histoire de ce moment tragique où le roi fut arrêté/u.test(text)))
  assert.ok(texts.includes('(Michelet.)'))
})

test('the numbered headings of French Wikisource: {{t2}} to {{t5}} print the number before the title; {{M.}} and {{MM.}} the title of address', () => {
  assert.deepEqual(blocks(page(BALSAMO, 11, 'fr-balsamo-page')).slice(0, 2).map(({ kind, level, text }) => [kind, level, text]), [
    ['heading', 2, 'INTRODUCTION'],
    ['heading', 3, 'I. LE MONT-TONNERRE'],
  ])
  assert.deepEqual(blocks('{{t4|LE TITRE|IV}}\n\n{{t5|PETIT|V}}\n\n{{t2|SEUL}}').map(({ level, text }) => [level, text]), [[4, 'IV. LE TITRE'], [5, 'V. PETIT'], [2, 'SEUL']])
  // Joseph Balsamo, scan 1001; "MM. de Choiseul" is from La Comtesse de Charny, scan 628.
  assert.equal(blocks('ce serait une bonne occasion pour {{M.|le}} chancelier de déployer')[0].text, 'ce serait une bonne occasion pour M. le chancelier de déployer')
  assert.equal(blocks('là ; {{MM.|de}} Choiseul et de Goguelat')[0].text, 'là ; MM. de Choiseul et de Goguelat')
  assert.equal(blocks('Monsieur {{M.}} dit')[0].text, 'Monsieur M. dit')
})

test('verse set with {{pom}} is a poem of its own, and a poem over a page turn is one poem', () => {
  // Ange Pitou, scan 150.
  const [verse] = blocks('{{pom|Ô ma tendre musette.\nMusette de mes amours !|m=1.5em}}')
  assert.equal(verse.paragraphStyle, 'verse')
  assert.equal(verse.text, 'Ô ma tendre musette.\nMusette de mes amours !')
  // The halves of a poem the two scans share: the first goes on ("ds"), the second went on ("sf").
  const halves = blocks('{{pom|Un vers|ds}}\n\n{{pom|et la suite|sf}}')
  assert.deepEqual(halves.map(({ text, paragraphStyle }) => [text, paragraphStyle]), [['Un vers\net la suite', 'verse']])
  // A poem that does not go on stands apart from the paragraph after it.
  assert.equal(blocks('{{pom|Un vers}}\n\nSuite du texte.').length, 2)
})

test('a paragraph that runs over page turns, and a word divided by one, are read whole', () => {
  // La Comtesse de Charny, scans 250 to 252: {{SansAlinéa/o|…}} opens on 250, "ré-" ends scan 251
  // and {{SansAlinéa/f|pondriez-vous …}} opens scan 252.
  const joined = transcludePages('<pages index="x.djvu" from=250 to=252 />', (_index, scan) => fixture(`fr-charny-page-${scan}.txt`), 'fr')
  const texts = blocks(joined).map((block) => block.text)
  assert.ok(texts.some((text) => text.includes('Je le connais, répondriez-vous ; un seigneur étranger')))
  assert.ok(!texts.some((text) => /ré- |\{\{|SansAlinéa/u.test(text)))
  // A word in italics divided over the turn: "l’''ul''-" and "''tima thule''" read "l’ultima thule".
  const italic = transcludePages('<pages index="x.djvu" from=1 to=2 />', (_index, scan) => proofread(scan === 1 ? 'Il lisait l’\'\'ul\'\'-' : '\'\'tima thule\'\' en riant'), 'fr')
  assert.deepEqual(blocks(italic).map((block) => block.text), ['Il lisait l’ultima thule en riant'])
})
