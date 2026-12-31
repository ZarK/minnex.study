// Wikisource in any language: proofread pages (the Page: namespace) and the main namespace,
// where a work is one page or a page per chapter, often built from proofread pages by
// transclusion. Templates are expanded from reviewed lists per language: a template outside
// the lists stops the parse, because guessing would drop or mangle text.

import { divisionsFromTree, treeFromHeadings } from '../division-detection.mjs'
import { decodeEntities } from '../text-decoding.mjs'

const first = (args) => args[0] ?? ''
const second = (args) => args[1] ?? args[0] ?? ''
const paragraphBreak = () => '\n\n'
const dropped = () => ''
const space = () => ' '
const named = (name, fallback = first) => (args, fields) => fields[name] ?? fallback(args, fields)
const superscript = (text) => () => text
const block = (args) => `\n\n${args[0] ?? ''}\n\n`
// Lines of verse set by a template read as the <poem> they print. A poem that runs over a page
// turn is set in two halves, the first marked as going on ("ds") and the second as going on from
// it ("sf"): where the pages are joined the two are one poem.
const VERSE_GOES_ON = '\u0012'
const VERSE_WENT_ON = '\u0013'
const verse = (args) => {
  const lines = (args[0] ?? '').replace(/<\/?poem>/gu, '\n')
  const wentOn = ['ss', 'sf', 'suite', 's', 'fin', 'f'].includes(args[1])
  const goesOn = ['ds', 'ss', 'début', 'd', 'suite', 's'].includes(args[1])
  return `${wentOn ? VERSE_WENT_ON : '\n\n<poem>'}${lines}${goesOn ? VERSE_GOES_ON : '</poem>\n\n'}`
}
// A title of address with the word it stands before: {{M.|le}} prints "M. le".
const address = (printed) => (args) => (args[0] ? `${printed} ${args[0]}` : printed)
// A French heading may carry its number, printed over the title: {{t3|L’ORAGE|I}} reads "I. L’ORAGE".
const numberedHeading = (level) => (args) => `\n\n${'='.repeat(level)} ${[args[1], args[0]].map((part) => (part ?? '').replace(/\s+/gu, ' ').trim()).filter(Boolean).join('. ')} ${'='.repeat(level)}\n\n`
const heading = (level) => (args) => `\n\n${'='.repeat(level)} ${args[0] ?? ''} ${'='.repeat(level)}\n\n`

// What every Wikisource shares: layout templates that keep their text or nothing.
const SHARED_TEMPLATES = [
  [['nop', 'dhr', 'rule', 'hr', '***', '---', 'separator'], paragraphBreak],
  [['rh', 'running header', 'pagenum', 'anchor', 'anchor+', 'reflist', 'smallrefs', 'references', 'hwe', 'hyphenated word end', 'smaller block/s', 'smaller block/e', 'center block/s', 'center block/e', 'default layout', 'textquality', 'pagequality', 'interprojet', 'interwiki', 'wikipedia', 'commons', 'clear', 'clr', 'nodiv', 'pd-old', 'pd-us', '-', 'block center/s', 'block center/e', 'blockcenter/s', 'blockcenter/e', 'float left', 'outdent'], dropped],
  [['gap', 'br', 'brn', 'sp', 'space', 'espace', 'espacio'], space],
  [[
    'di', 'dropinitial', 'drop initial', 'uc', 'lc', 'sc', 'smallcaps', 'small-caps', 'c', 'center', 'centre', 'larger', 'x-larger', 'xx-larger', 'large',
    'smaller', 'x-smaller', 'xx-smaller', 'small', 'smaller block', 'center block', 'fqm', 'fine', 'block center', 'bc', 'float right', 'right', 'blockquote', 'bq', 'emtext',
    'left', 'nowrap', 'nw', 'italic', 'i', 'bold', 'b', 'u', 'underline', 'sup', 'sub', 'em', 'ls', 'letter-spacing', 'gs', 'tl', 'overline', 'serif', 'sans-serif', 'monospace', 'r', 'quote',
  ], first],
  // A word hyphenated across a page turn is whole on the first page: {{hws|Ra-|Ra-Thaga}}.
  [['hws', 'hyphenated word start'], second],
  [['lang', 'langue', 'sprache', 'lingua', 'lengua', 'polytonic', 'greek', 'grc', 'hebrew', 'he'], (args) => args.at(-1) ?? ''],
  [['. . .'], () => ' . . . '],
  // A poem set with {{ppoem}} reads as one paragraph, its lines apart: "sprite, / Especially".
  [['ppoem'], (args) => (args[0] ?? '').split('\n').map((line) => line.trim()).filter(Boolean).join(' / ')],
  [['sic'], first],
  [['corr', 'correction', 'korr', 'corretto', 'tooltip'], second],
  [['font', 'fs', 'fontsize', 'font-size', 'taille', 'größe'], first],
  [['t', 't1', 'titre1'], heading(2)],
  [['t2', 'titre2'], heading(2)],
  [['t3', 'titre3'], heading(3)],
  [['t4', 'titre4'], heading(4)],
  [['t5', 'titre5'], heading(5)],
]

// The header templates: the page's bibliographic box. Its fields may name the section the page
// holds; the box itself prints nothing.
const HEADER_TEMPLATES = {
  en: { names: ['header', 'header2', 'process header'], section: ['section'] },
  es: { names: ['encabezado', 'encabezado2'], section: ['sección', 'seccion'] },
  fr: { names: ['titre', 'navigateur', 'en-tête', 'entête', 'titre2', 'navigateur2', 'méta', 'meta', 'chapitrenav'], section: ['chapitre', 'sous-titre', 'titre3'], positionalSection: 2 },
  de: { names: ['textdaten', 'kapitelnavigation', 'navigation', 'seitenstatus2', 'zitierempfehlung', 'zitierhilfe', 'textdaten2'], section: ['kapitel', 'subtitel'] },
  it: { names: ['qualità', 'qualita', 'intestazione', 'includiintestazione', 'conteggio pagine', 'riga intestazione', 'rigaintestazione', 'nascondi'], section: ['sottotitolo', 'capitolo'] },
  la: { names: ['titulus', 'titulus2', 'liber', 'navigatio', 'capitulum'], section: ['subtitulus', 'capitulum'] },
  ar: { names: ['ترويسة', 'مطبوعة', 'ويكيبيديا', 'روابط', 'جودة النص', 'مستند'], section: ['باب', 'فصل', 'قسم'] },
  pl: { names: ['dane tekstu'], section: [] },
}

// How a language community sets its pages, where that differs from blank lines between paragraphs.
// Polish Wikisource opens each paragraph with {{tab}} and ends it with a line break, sets a
// heading as a centred line, indents a line of verse with colons, and marks its own editors'
// notes with {{Przypiswiki}}.
const CENTRED = '\u000e'
const EDITORS_NOTE = '\u000f'
const JOINED_BEFORE = '\u0010'
const JOINED_AFTER = '\u0011'
const centredLine = (args) => `\n\n${CENTRED}${args[0] ?? ''}\n\n`
// French sets a space inside its quotation marks, so a paragraph that opens with "« " keeps it.
const WIKI_CONVENTIONS = {
  pl: { centredLines: true, verseIndents: true },
  fr: { spacedQuotes: true },
}

// The layout templates each language community uses, beyond the shared ones.
const LANGUAGE_TEMPLATES = {
  en: [],
  es: [
    [['may', 'versalitas', 'versal', 'centrar', 'centro', 'derecha', 'izquierda', 'grande', 'pequeño', 'pequeno', 'cursiva', 'negrita', 'tamaño'], first],
    // A word divided over a page turn, {{Pt|pala-|palabra}}: the whole word stays.
    [['pt', 'palabra partida'], second],
    [['brecha', 'linea', 'línea', 'raya'], paragraphBreak],
    [['índice auxiliar', 'indice auxiliar'], dropped],
    [['er'], superscript('er')],
  ],
  fr: [
    [['petites capitales', 'pc', 'romain', 'rom', 'rom-maj', 'rom-min', 'p', 'personnage', 'perso', 'didascalie', 'nobr', 'nld', 'pli'], first],
    // A word divided over a page turn, {{tiret|con|naissance}} at the foot of one page and
    // {{tiret2|con|naissance}} at the head of the next: where the pages are joined the first prints
    // nothing and the second the whole word, its two halves joined.
    [['tiret'], () => JOINED_AFTER],
    [['tiret2'], (args) => `${args[0] ?? ''}${args[1] ?? ''}`],
    // {{lié}} alone is a space that does not break; {{lié|12 juillet}} keeps its words on one line.
    [['lié', 'lie'], (args) => args[0] ?? ' '],
    [['séparateur', 'separateur', 'interligne', 'astérisme', 'asterisme', '***'], paragraphBreak],
    [['brn', 'br0', 'retrait'], space],
    [['bon pour export', 'nr', 'ancre', 'références', 'nodiv', 'table', 'tdm', 'tm', 'index'], dropped],
    [['e', 'exp', 'sup'], (args) => args[0] ?? 'e'],
    [['er'], superscript('er')],
    [['re'], superscript('re')],
    // The abbreviations that print their own first letter or figure: "1er", "Mme".
    [['1er'], address('1er')],
    [['1re'], address('1re')],
    [['me'], superscript('Me')],
    [['mme'], superscript('Mme')],
    [['mlle'], superscript('Mlle')],
    [['mgr'], superscript('Mgr')],
    [['s', 'siècle'], (args) => `${args[0] ?? ''}${args[1] ?? 'e'} siècle`],
    [['°', 'o'], superscript('o')],
    // French Wikisource's {{t|text|size}} sets a size of type and no title.
    [['t', 'taille'], first],
    [['t2'], numberedHeading(2)],
    [['t3'], numberedHeading(3)],
    [['t4'], numberedHeading(4)],
    [['t5'], numberedHeading(5)],
    [['m.'], address('M.')],
    [['mm.'], address('MM.')],
    [['s. a. r.'], address('S. A. R.')],
    // A sovereign's name and number: {{roi|Louis|XV}} prints "Louis XV", {{roi|François|Ier}} "François Ier".
    [['roi', 'reine'], (args) => `${(args[0] ?? '').replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())}${args[1] ? ` ${/^ier$/iu.test(args[1]) ? 'Ier' : args[1].toUpperCase()}` : ''}`],
    [['n°'], (args) => `no ${args[0] ?? ''}`.trim()],
    [['ier'], superscript('Ier')],
    [['1o', '1°'], superscript('1o')],
    [['2o', '2°'], superscript('2o')],
    [['3o', '3°'], superscript('3o')],
    [['4o'], superscript('4o')],
    [['5o'], superscript('5o')],
    [['6o'], superscript('6o')],
    [['7o'], superscript('7o')],
    // A note the page sets by hand: its mark in the text, and its number before the note below.
    [['refl'], (args) => [...(args[0] ?? '')].map((digit) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(digit)] ?? digit).join('')],
    [['refa'], (args) => `${args[0] ?? ''}. `],
    // A paragraph with no indent that runs over a page turn: opened on one page, closed on the next.
    [['sansalinéa/o'], (args) => `\n\n${args[0] ?? ''}`],
    [['sansalinéa/f'], (args) => `${args[0] ?? ''}\n\n`],
    // A short rule across the page.
    [['-'], paragraphBreak],
    [['sic2'], first],
    // A line or block set apart: to the left or right, a signature, a quotation, a paragraph with no indent.
    [['c', 'centré', 'centre', 'centrer', 'g', 'gauche', 'd', 'droite', 'signature', 'citation', 'sa', 'sansalinéa'], block],
    [['pom', 'poem'], verse],
    // Lines set in from the margin inside a poem.
    [['mpom'], first],
    // A measured gap in a line: {{em|3}}.
    [['em'], space],
    // Letters set apart: {{sp|0.2em|COMTESSE DE CHARNY}}.
    [['sp'], second],
    [['corrbandeau', 'cach'], dropped],
    [['il', 'séparateur4', 'sep4', 'sep'], paragraphBreak],
    // A picture of the illustrated edition, with the legend under it: the pictures are not installed.
    [['img float-p'], dropped],
  ],
  de: [
    [['sperrschrift', 'sperrsatz', 'center', 'zentriert', 'kapitälchen', 'antiqua', 'block', 'blocksatz', 'idt', 'idt2', 'einrücken', 'rechts', 'links', 'kursiv', 'fett', 'groß', 'klein', 'gross'], first],
    [['linecentersize', 'linecenter'], (args) => args.at(-1) ?? ''],
    [['blocksatzstart', 'blocksatzende', 'center/start', 'center/ende', 'seite', 'idt/start', 'idt/ende', 'absatz', 'pr-seite', 'rechts/start', 'rechts/ende'], dropped],
    [['linie', 'trennlinie', 'trenner', 'sternchen'], paragraphBreak],
  ],
  it: [
    [['ct', 'centrato', 'centra', 'sc', 'maiuscoletto', 'larger', 'smaller', 'destra', 'sinistra', 'type', 'autorecitato', 'testocitato', 'wl', 'capolettera', 'vb'], first],
    [['pt'], second],
    [['§', 'sezione'], second],
    [['r', 'spazio', 'rientro'], space],
    [['nop', 'a capo', 'acapo'], paragraphBreak],
    [['pagina', 'ancora', 'pg', 'ms'], dropped],
  ],
  la: [
    [['c', 'center', 'maiusculae', 'versalia'], first],
    [['capitulum', 'c-num', 'finis'], dropped],
  ],
  ar: [
    [['وسط', 'توسيط', 'يمين', 'يسار', 'خط عريض', 'مائل'], first],
    [['سطر', 'فاصل'], paragraphBreak],
  ],
  pl: [
    // {{tab}} is the indent that opens a paragraph; {{tab|18}} is a measured gap inside a line.
    [['tab'], (args) => (args.length === 0 ? '\n\n' : ' ')],
    [['c'], centredLine],
    [['rozstrzelony', 'f'], first],
    // A row of dots the page prints: {{...|.........}}.
    [['...'], (args) => args[0] || '...'],
    // A word divided over a page turn: {{pp|oznaj|miając}} ends the first page and
    // {{pk|oznaj|miając}} opens the next, so the first prints the word whole and the second nothing:
    // what follows it ("{{pk|kapła|nów}}, jak bóstwu") stands right after the word.
    [['pp'], (args) => `${args[0] ?? ''}${args[1] ?? ''}`],
    [['pk'], () => JOINED_BEFORE],
    // What the scan prints and what it should read: {{kor|prited|printed}}.
    [['kor'], second],
    // Shown on the scan's own page only; a reading page shows the second argument, if any.
    [['tns'], (args) => args[1] ?? ''],
    [['przypiswiki'], (args) => `${EDITORS_NOTE}${args[0] ?? ''}`],
    [['justowaniestart2', 'justowaniekoniec2', 'centrujstart2', 'centrujkoniec2', 'przypisy', 'tekstpd', 'całość', 'summary'], dropped],
  ],
}

// Some templates name what they print in a later argument: {{AutoreCitato|Alessandro Manzoni|Manzoni}}.
const LATER_ARGUMENT = new Map([
  ['autorecitato', (args) => args[1] ?? args[0] ?? ''],
  ['testocitato', (args) => args[1] ?? args[0] ?? ''],
  ['wl', (args) => args[1] ?? args[0] ?? ''],
  ['capolettera', (args) => (args[0] ?? '').replace(/\[\[[^|\]]*\|(?:[^|\]]*\|)*([^\]]*)\]\]/gu, '$1')],
])

const templateTables = new Map()

/** The reviewed template table for one Wikisource language. */
export function wikiTemplates(wiki = 'en') {
  if (templateTables.has(wiki)) return templateTables.get(wiki)
  const table = new Map()
  for (const [names, expand] of [...SHARED_TEMPLATES, ...(LANGUAGE_TEMPLATES[wiki] ?? [])]) for (const name of names) table.set(name, expand)
  for (const [name, expand] of LATER_ARGUMENT) if (table.has(name)) table.set(name, expand)
  const header = HEADER_TEMPLATES[wiki] ?? HEADER_TEMPLATES.en
  for (const name of header.names) table.set(name, 'header')
  templateTables.set(wiki, table)
  return table
}

// Arguments split on bars outside links and outside nested templates already expanded.
function splitArguments(body) {
  const parts = []
  let depth = 0
  let current = ''
  for (let index = 0; index < body.length; index += 1) {
    const pair = body.slice(index, index + 2)
    if (pair === '[[') {
      depth += 1
      current += pair
      index += 1
    } else if (pair === ']]' && depth > 0) {
      depth -= 1
      current += pair
      index += 1
    } else if (body[index] === '|' && depth === 0) {
      parts.push(current)
      current = ''
    } else {
      current += body[index]
    }
  }
  parts.push(current)
  return parts
}

const linkLabel = (text) => text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/gu, '$1')

/**
 * Expand the templates of a page, innermost first. Returns the text and the fields of every
 * header template met, so the caller can read the section the page holds.
 */
export function expandWikiTemplates(wikitext, source, { wiki = 'en' } = {}) {
  const table = wikiTemplates(wiki)
  const headers = []
  let text = wikitext.replace(/<!--[\s\S]*?-->/gu, '')
  // Magic words are no text: __NOTOC__, __FORCETOC__.
  text = text.replace(/__[A-Z]+__/gu, '')
  for (;;) {
    const next = text.replace(/\{\{([^{}]*)\}\}/gu, (_whole, body) => {
      const [nameRaw, ...rawArguments] = splitArguments(body)
      const name = nameRaw.trim().replace(/_/gu, ' ').replace(/^(?:template|plantilla|modèle|vorlage|modello|formula|قالب)\s*:/iu, '').toLowerCase()
      // Parser functions and variables ({{#if:…}}, {{PAGENAME}}) do not appear in reviewed text.
      const expand = table.get(name)
      if (!expand) throw new Error(`${source} uses the unreviewed template {{${nameRaw.trim()}}}.`)
      const fields = {}
      const positional = []
      for (const argument of rawArguments) {
        const field = argument.match(/^\s*([\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,39}?)\s*=([\s\S]*)$/u)
        if (field && !/^\d+$/u.test(field[1])) fields[field[1].toLowerCase()] = field[2].trim()
        else positional.push(field ? field[2].trim() : argument.trim())
      }
      if (expand === 'header') {
        headers.push({ name, fields, positional })
        return '\n\n'
      }
      return expand(positional, fields)
    })
    if (next === text) return { text: next, headers }
    text = next
  }
}

const TITLE_FIELDS = ['title', 'título', 'titulo', 'titre', 'titel', 'titolo', 'operaetitulus', 'عنوان']

/** The section a page's header names: "Capítulo I", "باب الحمامة المطوقة". */
export function headerSection(headers, wiki = 'en') {
  const spec = HEADER_TEMPLATES[wiki] ?? HEADER_TEMPLATES.en
  for (const header of headers) {
    // "[[Montes de Oca]] <br> Capítulo I": the line under the work's title names the section.
    for (const field of TITLE_FIELDS) {
      const lines = (header.fields[field] ?? '').split(/<br\s*\/?>/iu)
      const last = lines.length > 1 ? linkLabel(lines.at(-1)).replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim() : ''
      if (last) return last
    }
  }
  for (const header of headers) {
    for (const field of spec.section) {
      const value = header.fields[field]
      if (value) return linkLabel(value).replace(/<[^>]+>/gu, ' ').replace(/[←→]/gu, '').replace(/\s+/gu, ' ').trim()
    }
    if (spec.positionalSection !== undefined && header.name === 'titre' && header.positional[spec.positionalSection]) return linkLabel(header.positional[spec.positionalSection]).trim()
  }
  return ''
}

// Namespaces whose links are no text: categories, files, and the links to other languages.
const SILENT_NAMESPACES = new Set([
  'category', 'categoría', 'categoria', 'catégorie', 'kategorie', 'kategoria', 'tasnif', 'تصنيف', 'categoria', 'file', 'image', 'archivo', 'imagen', 'fichier', 'datei', 'bild', 'immagine', 'plik', 'ملف', 'صورة', 'media',
])

// An italic or bold tag with a word or a stop right before it and a word or opening punctuation
// right after it: a transcription that dropped the space there ran two words together. The "»"
// that opens a paragraph inside a quotation stands against its first word, tag or no tag.
const EMPHASIS_TAG_BETWEEN_WORDS = /(?<=[\p{L}\p{N},;:.!?])<\/?[ib]>(?=[\p{L}\p{N}¡¿«(])/giu

/**
 * Wikitext to plain text: links keep their label; categories, files and language links go.
 * `spaceAtEmphasisTags` is for a transcription known to leave out the space beside its italic and
 * bold tags: such a tag standing between two words reads as the space between them.
 */
export function wikiPlainText(wikitext, { spaceAtEmphasisTags = false } = {}) {
  return (spaceAtEmphasisTags ? wikitext.replace(EMPHASIS_TAG_BETWEEN_WORDS, ' ') : wikitext)
    .replace(/<!--[\s\S]*?-->/gu, '')
    // An empty <nowiki /> prints nothing: transcribers set it so a page may open with a blank line.
    .replace(/<nowiki\s*\/>/giu, '')
    .replace(/'''''|'''|''/gu, '')
    .replace(/<references\s*\/>|<references>[\s\S]*?<\/references>/giu, '')
    .replace(/<\/?br\s*\/?[\s\\]*>/giu, '\u0006')
    // A block that closes ends its paragraph, whatever stands on the next line.
    .replace(/<\/div\s*>/giu, '\n\n')
    .replace(/<\/?(?:span|div|p|big|small|u|i|b|s|sup|sub|font|center|tt|em|strong|abbr|code|section|includeonly|onlyinclude|blockquote|table|tbody|tr|td|th)\b[^>]*>/giu, '')
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/gu, (_whole, target, label) => {
      const namespace = target.match(/^\s*:?\s*([^:]+):/u)?.[1]?.trim().toLowerCase()
      if (namespace && (SILENT_NAMESPACES.has(namespace) || /^[a-z]{2,3}(?:-[a-z]{2,8})?$/u.test(namespace))) return ''
      return label === undefined ? target.replace(/^:/u, '').replace(/#.*$/u, '') : label.split('|').at(-1)
    })
    .replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/gu, '$1')
    .replace(/&nbsp;/gu, ' ')
}

// Footnotes leave the running text as numbered marks that later rejoin the paragraph citing them.
export function liftWikiFootnotes(wikitext) {
  const notes = []
  const byName = new Map()
  const text = wikitext.replace(/<ref\b([^>/]*)>([\s\S]*?)<\/ref>/giu, (_whole, attributes, note) => {
    // A note is one run of text: lines of verse in it stand in a row.
    const whole = note.replace(/<\/?poem\b[^>]*>/giu, ' ').replace(/\u0006/gu, ' ').replace(/\s+/gu, ' ').trim()
    // A note the transcribers added is theirs, not the book's: Polish Wikisource sets it in its
    // own template, French Wikisource signs it "(note WS)" or "[Note WS]". Words they add to a
    // note of the book stand in brackets after it: "[Note WS : « Foule les lys aux pieds. »]".
    if (whole.includes(EDITORS_NOTE) || /[([]note WS\.?[)\]]\.?$/iu.test(whole)) return ''
    const body = whole.replace(/\s*\[note WS\s*:[^\]]*\]/giu, '').trim()
    // A note carried over a page turn continues the one it follows, where the mark already is.
    const continues = attributes.match(/\bfollow\s*=\s*"?([^\s"]+)/iu)?.[1]
    if (continues && byName.has(continues)) {
      notes[byName.get(continues)] += ` ${body}`
      return ''
    }
    const name = attributes.match(/\bname\s*=\s*"?([^\s"]+)/iu)?.[1]
    if (name) byName.set(name, notes.length)
    notes.push(body)
    return `\u0001${notes.length - 1}\u0002`
  }).replace(/<ref\b[^>]*\/>/giu, '')
  return { text, notes }
}

/** The body of a proofread page: its header and footer (in <noinclude>) are not the text. */
export function proofreadPageBody(wikitext) {
  return wikitext.replace(/<noinclude>[\s\S]*?<\/noinclude>/gu, '').replace(/<\/?noinclude>/gu, '')
}

/** The proofreading level a page carries in its header: 0 no text, 1 not proofread, 2 problematic, 3 proofread, 4 validated. */
export function wikiPageQuality(wikitext) {
  const level = wikitext.match(/<pagequality\b[^>]*\blevel\s*=\s*["']?(\d)/u)?.[1]
  return level === undefined ? null : Number(level)
}

/**
 * Only proofread text is read: a page proofread or validated, or one marked as having no text that
 * holds none. A page left as raw OCR, marked problematic, or with no mark stops the parse.
 */
export function assertWikiPageProofread(wikitext, source) {
  const level = wikiPageQuality(wikitext)
  if (level === 3 || level === 4) return
  if (level === 0 && !proofreadPageBody(wikitext).trim()) return
  if (level === null) throw new Error(`${source} has no proofreading mark.`)
  if (level === 0) throw new Error(`${source} is marked as having no text, yet holds text.`)
  throw new Error(`${source} has not been proofread.`)
}

/** The body of a page that has passed the proofreading check. */
function proofreadText(wikitext, source) {
  assertWikiPageProofread(wikitext, source)
  return proofreadPageBody(wikitext)
}

// Proofread pages joined as one text: a word hyphenated over the turn is one word.
function joinPages(bodies) {
  let raw = ''
  for (const body of bodies) {
    const trimmed = body.trim()
    // A word in italics divided over the turn closes its italics before the hyphen and opens them
    // again on the next page: "l’''ul''-" and "''tima thule''" read "l’''ultima thule''".
    const closes = raw.trimEnd().match(/\p{L}('{2,5})-$/u)
    const opens = trimmed.match(/^('{2,5})\p{Ll}/u)
    if (closes && opens && closes[1] === opens[1]) raw = `${raw.trimEnd().slice(0, -1 - closes[1].length)}${trimmed.slice(opens[1].length)}`
    // The second half of the word may open a template of the next page: "ré-" and "{{SansAlinéa/f|pondriez-vous".
    else if (/\p{L}-$/u.test(raw.trimEnd()) && /^\{\{[^{}|]+\|\p{Ll}/u.test(trimmed)) raw = `${raw.trimEnd().slice(0, -1)}${trimmed}`
    else raw = /\p{L}-$/u.test(raw.trimEnd()) && /^\p{Ll}/u.test(trimmed) ? `${raw.trimEnd().slice(0, -1)}${trimmed}` : `${raw.trimEnd()}${raw ? ' ' : ''}${trimmed}`
  }
  return raw
}

// The part of a page between its <section begin="x"/> and <section end="x"/> marks.
function pageSection(body, name, edge) {
  if (!name) return body
  const begin = body.search(new RegExp(`<section\\s+begin\\s*=\\s*["']?${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}["']?\\s*/>`, 'u'))
  const endMatch = body.match(new RegExp(`<section\\s+end\\s*=\\s*["']?${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}["']?\\s*/>`, 'u'))
  if (edge === 'from') return begin === -1 ? body : body.slice(begin)
  return endMatch ? body.slice(0, endMatch.index) : body
}

// The namespace of proofread pages in each language.
const PAGE_NAMESPACES = new Set(['page', 'página', 'seite', 'pagina', 'strona'])

/**
 * The scans of an index page in the order it lists them: its links to proofread pages
 * ("[[Strona:PL Henryk Sienkiewicz-Quo vadis t.1 009.jpeg|009]]"), and no link to a picture.
 */
export function indexPageOrder(wikitext) {
  const order = []
  for (const match of wikitext.matchAll(/\[\[\s*([^\]|:]+):([^\]|]+)\|[^\]]*\]\]/gu)) {
    const name = match[2].replace(/_/gu, ' ').trim()
    if (PAGE_NAMESPACES.has(match[1].trim().toLowerCase()) && !order.includes(name)) order.push(name)
  }
  return order
}

// The part of a page between the begin and end marks of one named section.
function onlySection(body, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const begin = body.match(new RegExp(`<section\\s+begin\\s*=\\s*["']?${escaped}["']?\\s*/>`, 'u'))
  if (!begin) return ''
  const rest = body.slice(begin.index + begin[0].length)
  const endMatch = rest.match(new RegExp(`<section\\s+end\\s*=\\s*["']?${escaped}["']?\\s*/>`, 'u'))
  return endMatch ? rest.slice(0, endMatch.index) : rest
}

/**
 * Every <pages … /> tag of a page, with the attributes that choose what it transcludes. A tag
 * with an index and neither a range nor a list of pages is `headerOnly`: Wikisource prints for it
 * the header box of the work with the contents the index page gives, and no page of the scan.
 */
export function pagesTags(wikitext) {
  return [...wikitext.matchAll(/<pages\b([^>]*?)\/?>(?:\s*<\/pages>)?/giu)].map((match) => {
    // An attribute written twice holds its last value, as MediaWiki reads it.
    const attribute = (name) => [...match[1].matchAll(new RegExp(`(?<![\\p{L}\\p{N}_-])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'giu'))].at(-1)?.slice(1).find((value) => value !== undefined)
    const tag = { whole: match[0], index: attribute('index'), from: attribute('from'), to: attribute('to'), include: attribute('include'), fromsection: attribute('fromsection'), tosection: attribute('tosection'), header: attribute('header') }
    const unread = ['exclude', 'step', 'onlysection'].filter((name) => attribute(name) !== undefined)
    return { ...tag, unread, headerOnly: Boolean(tag.index) && tag.header !== undefined && tag.from === undefined && tag.to === undefined && tag.include === undefined }
  })
}

// The pages an include list names: include=10, include=614,615, include="3-5,9".
function includedPages(include, source) {
  const pages = []
  for (const part of include.split(',').map((item) => item.trim()).filter(Boolean)) {
    const range = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/u)
    const first = Number(range?.[1])
    const last = Number(range?.[2] ?? range?.[1])
    if (!range || first <= 0 || last < first) throw new Error(`${source} transcludes pages by a list that cannot be read: ${include}.`)
    for (let page = first; page <= last; page += 1) pages.push(page)
  }
  return pages
}

/**
 * The pages a <pages/> tag transcludes, in reading order: its range from … to, the pages its
 * include list adds, or the scans from one name to another in the order `pageOrder(index)` lists
 * them. A header-only tag transcludes none.
 */
export function pagesTagRange(tag, source, pageOrder = () => null) {
  if (tag.unread.length > 0) throw new Error(`${source} transcludes pages with ${tag.unread.join(', ')}, which is not read.`)
  if (tag.headerOnly) return []
  const named = (value) => value !== undefined && !/^\d+$/u.test(value.trim())
  if (tag.index && (named(tag.from) || named(tag.to))) {
    if (tag.include !== undefined) throw new Error(`${source} transcludes pages by name and by a list at once, which is not read.`)
    const order = pageOrder(tag.index)
    if (!order) throw new Error(`${source} transcludes pages of ${tag.index} by name, and its index page is not pinned.`)
    const first = order.indexOf((tag.from ?? '').replace(/_/gu, ' ').trim())
    const last = order.indexOf((tag.to ?? tag.from ?? '').replace(/_/gu, ' ').trim())
    if (first === -1 || last < first) throw new Error(`${source} transcludes pages the index ${tag.index} does not list in that order.`)
    return order.slice(first, last + 1)
  }
  const range = []
  if (tag.from !== undefined || tag.to !== undefined || tag.include === undefined) {
    const from = Number(tag.from)
    const to = Number(tag.to ?? from)
    if (!tag.index || !Number.isInteger(from) || !Number.isInteger(to) || from <= 0 || to < from) throw new Error(`${source} transcludes pages without a page range.`)
    for (let page = from; page <= to; page += 1) range.push(page)
  }
  if (tag.include === undefined) return range
  if (!tag.index) throw new Error(`${source} transcludes pages without a page range.`)
  // Wikisource prints the listed pages with the range, each once, in the order of the scan.
  return [...new Set([...range, ...includedPages(tag.include, source)])].sort((left, right) => left - right)
}

/**
 * The proofread pages an index page gives as the contents of its book: the pages its contents
 * field calls ("{{Page:… .djvu/299}}", "{{Page|… .djvu/555|section=table}}"), in order, as
 * `{ index, page, section }`. The field is the "Sommaire" of a French index page.
 */
export function indexContentsPages(indexWikitext) {
  const field = indexWikitext.match(/^\|\s*Sommaire\s*=([\s\S]*?)(?=^\|\s*[\p{L}_ ]+=|^\}\}\s*$)/imu)?.[1] ?? ''
  const calls = []
  for (const match of field.matchAll(/\{\{\s*([^{}|:]+)(?::|\|)\s*([^{}|]+?)\/(\d+)\s*(?:\|([^{}]*))?\}\}/gu)) {
    if (!PAGE_NAMESPACES.has(match[1].trim().toLowerCase())) continue
    calls.push({ index: match[2].replace(/_/gu, ' ').trim(), page: Number(match[3]), section: match[4]?.match(/(?:^|\|)\s*section\s*=\s*([^|]+)/u)?.[1].trim() ?? null })
  }
  return calls
}

/**
 * Put transcluded proofread pages in place: <pages index="…" from=… to=… /> with the pages its
 * include list adds, and the German {{SeitePR|label|Index/N}}. `pageText(index, page)` returns a
 * page's wikitext or null. A range given by scan names (from="… 0009.jpeg") runs in the order
 * `pageOrder(index)` lists the scans. A header-only tag prints no page of the scan: it is nothing
 * in a text, and with `indexPage(index)`, which returns an index page's wikitext or null, it is
 * the contents that index page gives, for reading the work's list of chapters. Every page put in
 * place has passed the proofreading check.
 */
export function transcludePages(wikitext, pageText, source, pageOrder = () => null, { indexPage = null } = {}) {
  const fetch = (index, page) => {
    const text = pageText(index, page)
    if (typeof text !== 'string') throw new Error(`${source} transcludes page ${page} of ${index}, which is not pinned.`)
    return text
  }
  const tags = pagesTags(wikitext)
  let position = 0
  return wikitext
    .replace(/<pages\b([^>]*?)\/?>(?:\s*<\/pages>)?/giu, () => {
      const tag = tags[position]
      position += 1
      const range = pagesTagRange(tag, source, pageOrder)
      if (tag.headerOnly) {
        if (!indexPage) return '\n\n'
        const index = indexPage(tag.index)
        if (typeof index !== 'string') throw new Error(`${source} shows the contents of the index ${tag.index}, and its index page is not pinned.`)
        const contents = indexContentsPages(index).map(({ index: scan, page, section }) => {
          const body = proofreadText(fetch(scan, page), `Page ${page} of ${scan}`)
          return (section ? onlySection(body, section) : body).replace(/<section\s+(?:begin|end)\s*=[^>]*\/>/giu, '').trim()
        })
        return `\n\n${contents.join('\n')}\n\n`
      }
      const bodies = []
      for (const [place, page] of range.entries()) {
        let body = proofreadText(fetch(tag.index, page), `Page ${page} of ${tag.index}`)
        if (place === 0) body = pageSection(body, tag.fromsection, 'from')
        if (place === range.length - 1) body = pageSection(body, tag.tosection, 'to')
        bodies.push(body.replace(/<section\s+(?:begin|end)\s*=[^>]*\/>/giu, ''))
      }
      return `\n\n${joinPages(bodies)}\n\n`
    })
    .replace(/\{\{\s*SeitePR\s*\|[^|}]*\|([^|}]+)\/(\d+)\s*\}\}\s*/gu, (_whole, index, page) => `\u0007${proofreadText(fetch(index.trim(), Number(page)), `Page ${page} of ${index.trim()}`).trim()}`)
    .replace(/\u0007/gu, (_mark, offset, all) => (offset === 0 ? '' : ' '))
}

// A word hyphenated over a page turn joined after transclusion leaves "ver- wandt": one word.
const MARKS = /[\u0001-\u0006\u000e-\u0010]/gu

/**
 * Blocks of a page of wikitext in reading order: `{ kind: 'heading', level, text }` for
 * `== … ==` lines and paragraph units otherwise, split on blank lines as MediaWiki prints them.
 * With `termHeadings`, a definition term on a line of its own (";Viernes, 3 de agosto") is a
 * heading of the smallest level: some pages set the headings of a journal that way.
 */
export function wikiBlocks(wikitext, source, { wiki = 'en', spaceAtEmphasisTags = false, termHeadings = false } = {}) {
  const conventions = WIKI_CONVENTIONS[wiki] ?? {}
  const { text: withJoins, headers } = expandWikiTemplates(wikitext, source, { wiki })
  const templatesExpanded = withJoins.replace(/\s*\u0010/gu, '').replace(/\u0011\s*/gu, '')
    .replace(/\u0012\s*\u0013/gu, '\n').replace(/\u0012/gu, '</poem>\n\n').replace(/\u0013/gu, '\n\n<poem>')
  // A centred line stands apart from the paragraphs around it.
  const expanded = conventions.centredLines ? templatesExpanded.replace(/<center>([\s\S]*?)<\/center>/giu, (_whole, inner) => centredLine([inner])) : templatesExpanded
  const { text, notes } = liftWikiFootnotes(wikiPlainText(expanded, { spaceAtEmphasisTags }))
  const blocks = []
  // Each stanza of a poem is marked, so the blank lines between stanzas keep it whole.
  const marked = text
    .replace(/<poem\b[^>]*>([\s\S]*?)<\/poem>/gu, (_whole, poem) => `\n\n${poem.trim().split(/\n\s*\n/u).map((stanza) => `\u0003${stanza.trim()}`).join('\n\n')}\n\n`)
    .replace(/^(={2,6})\s*(.+?)\s*\1\s*$/gmu, (_whole, level, title) => `\n\n\u0004${level.length}\u0005${title}\n\n`)
    // A rule across the page ("----") parts two paragraphs and is no text.
    .replace(/^-{4,}[ \t]*$/gmu, '\n\n')
    .replace(/^;[ \t]*([^:\n]+?)[ \t]*$/gmu, (whole, title) => (termHeadings ? `\n\n\u00046\u0005${title}\n\n` : whole))
    // Tables print a row per line, cells apart.
    .replace(/^\{\|[^\n]*$|^\|\}\s*$|^\|-[^\n]*$|^\|\+[^\n]*$/gmu, '\n\n')
    // Cells part only on a table's own rows: "prawa!!..." in a sentence keeps its marks.
    .replace(/^[|!][^\n]*$/gmu, (row) => row.replace(/\s*(?:\|\||!!)\s*/gu, ' · '))
    .replace(/^[|!]\s*(?:[^|\n[\]]*?\|(?!\|))?/gmu, '')
  for (const raw of marked.split(/\n\s*\n/u)) {
    const verse = raw.includes('\u0003')
    const centred = raw.includes(CENTRED)
    const headingMatch = raw.trim().match(/^\u0004(\d)\u0005([\s\S]*)$/u)
    const lines = raw.replace(/\u0003/gu, '').split('\n')
    // Indented and listed lines (":", "*", "#") are lines of their own.
    const joined = verse
      ? lines.map((line) => (conventions.verseIndents ? line.replace(/^:+/u, '') : line).replace(/\u0006/gu, '').replace(/[ \t]+/gu, ' ').trim()).filter(Boolean).join('\n')
      : lines.map((line) => line.replace(/^[:*#;]+\s*/u, '').trim()).filter(Boolean).join(' ').replace(/\u0006/gu, ' ').replace(/\s+/gu, ' ').trim()
    const decoded = decodeEntities(joined)
    const clean = (conventions.spacedQuotes ? decoded : decoded.replace(/^(["“«]) /gmu, '$1')).normalize('NFC')
    if (!clean.replace(MARKS, '').trim()) continue
    const footnotes = [...clean.matchAll(/\u0001(\d+)\u0002/gu)].map((mark) => notes[Number(mark[1])])
    const body = clean.replace(/\s*\u0001\d+\u0002/gu, '').replace(MARKS, '').trim()
    if (!body) continue
    if (headingMatch) {
      blocks.push({ kind: 'heading', level: Number(headingMatch[1]), text: body.replace(/^\d\u0005?/u, '').trim(), chars: body.length, linkChars: 0, ...(footnotes.length > 0 ? { footnotes } : {}) })
      continue
    }
    blocks.push({ kind: 'paragraph', text: body, chars: body.replace(/\s+/gu, '').length, linkChars: 0, ...(verse ? { paragraphStyle: 'verse' } : {}), ...(centred ? { centred: true } : {}), ...(footnotes.length > 0 ? { footnotes } : {}) })
  }
  return { blocks, headers }
}

const normalizedTitle = (title) => title.replace(/_/gu, ' ').replace(/\s+/gu, ' ').trim()

// The page's header box links the previous and next chapters: navigation, not contents.
function withoutHeaderBoxes(wikitext, wiki) {
  const names = new Set((HEADER_TEMPLATES[wiki] ?? HEADER_TEMPLATES.en).names)
  let result = ''
  let index = 0
  while (index < wikitext.length) {
    const start = wikitext.indexOf('{{', index)
    if (start === -1) break
    const name = wikitext.slice(start + 2).match(/^\s*([^|{}]*)/u)[1].trim().replace(/_/gu, ' ').toLowerCase()
    if (!names.has(name)) {
      result += wikitext.slice(index, start + 2)
      index = start + 2
      continue
    }
    let depth = 0
    let end = start
    while (end < wikitext.length) {
      if (wikitext.startsWith('{{', end)) {
        depth += 1
        end += 2
      } else if (wikitext.startsWith('}}', end)) {
        depth -= 1
        end += 2
        if (depth === 0) break
      } else {
        end += 1
      }
    }
    result += wikitext.slice(index, start)
    index = end
  }
  return result + wikitext.slice(index)
}

/**
 * The work's own table of contents: the links on its main page to its own subpages, in order,
 * nested as the page's lists and headings nest them.
 */
export function subpageContents(wikitext, workTitle, wiki = 'en') {
  const work = normalizedTitle(workTitle)
  const roots = []
  const stack = [{ depth: 0, children: roots }]
  const seen = new Set()
  let headingNode = null
  for (const line of withoutHeaderBoxes(wikitext.replace(/<!--[\s\S]*?-->/gu, ''), wiki).split('\n')) {
    const headingLine = line.match(/^(={2,6})\s*(.+?)\s*\1\s*$/u)
    if (headingLine && !/\[\[/u.test(headingLine[2])) {
      headingNode = { title: linkLabel(headingLine[2]).replace(/'''?/gu, '').trim(), target: null, children: [] }
      roots.push(headingNode)
      stack.length = 1
      continue
    }
    const depth = line.match(/^[*#:]+/u)?.[0].length ?? 0
    for (const match of line.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/gu)) {
      const raw = normalizedTitle(match[1])
      const target = raw.startsWith('/') ? `${work}${raw}`.replace(/\/$/u, '') : raw
      if (!target.startsWith(`${work}/`) || seen.has(target)) continue
      seen.add(target)
      const node = { title: (match[2] ?? target.slice(work.length + 1)).replace(/'''?/gu, '').trim(), target, children: [] }
      const parentList = headingNode ? headingNode.children : roots
      if (depth <= 1 || stack.length === 1) {
        parentList.push(node)
        stack.length = 1
        stack.push({ depth, node })
      } else {
        while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop()
        const parent = stack.at(-1).node
        if (parent) parent.children.push(node)
        else parentList.push(node)
        stack.push({ depth, node })
      }
    }
  }
  // Headings with no link under them are the page's own text, not its contents.
  const linked = (node) => node.target !== null || node.children.some(linked)
  return roots.filter(linked)
}

// The contents of a work whose volume or part pages list their own chapters: every link from the
// main page, and from each page it reaches, to a subpage; a subpage sits under the page its title
// continues ("Quo vadis/Tom I/Rozdział 1" under "Quo vadis/Tom I").
function nestedSubpageContents(index, pages, workTitle, wiki) {
  const roots = []
  const byTarget = new Map()
  const queue = []
  const flat = (entries) => entries.flatMap((entry) => [...(entry.target ? [entry] : []), ...flat(entry.children)])
  const add = (wikitext, title) => {
    for (const { target, title: label } of flat(subpageContents(wikitext, title, wiki))) {
      if (byTarget.has(target)) continue
      const node = { title: label, target, children: [] }
      byTarget.set(target, node)
      let parent = target
      let holder = null
      while (!holder && parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'))
        holder = byTarget.get(parent) ?? null
      }
      ;(holder ? holder.children : roots).push(node)
      queue.push(node)
    }
  }
  add(index, normalizedTitle(workTitle))
  for (let position = 0; position < queue.length; position += 1) {
    const wikitext = pages.get(queue[position].target)
    if (typeof wikitext !== 'string') throw new Error(`${queue[position].target} is not pinned.`)
    add(wikitext, queue[position].target)
  }
  for (const node of queue) if (node.children.length > 0) node.contentsPage = true
  return roots
}

/**
 * Parse a work from Wikisource's main namespace. `pages` maps page titles ("Montes de Oca/1")
 * to wikitext; `index` is the work's main page. When the main page links to the work's subpages,
 * those links in their order and nesting are its divisions; otherwise the main page is the text
 * and its own headings divide it. `transcluded(index, page)` returns proofread pages for
 * <pages/> transclusion, `pageOrder(index)` the scans of an index in order, and
 * `indexPage(index)` an index page's wikitext. The main page's contents may stand on proofread
 * pages it transcludes, or on the index page whose contents its header-only <pages/> tag shows
 * ("<pages index=… header=1 />"): the links there count as the main page's own. With
 * `options.nestedContents`, a volume or part page that lists its own subpages holds them: the
 * contents nest as the subpage titles do, and a page that lists others is not read as text.
 * `options.spaceAtEmphasisTags` parts the words a transcription ran together at its italic and
 * bold tags. `options.termHeadings` reads definition terms as headings;
 * `options.openingTitle` is the title the edition gives the text before the first heading.
 * With `options.partHeadings`, a chapter page that opens with the heading of a part over its own
 * heading ("INTRODUCTION" over "I. LE MONT-TONNERRE") opens that part: the chapter pages after it
 * stand inside the part, until a page opens with a heading of the part's level or above.
 * `options.leaveOutParagraphs` lists paragraphs the chapter pages print that are no text of the
 * work, each by its whole text (a half-title repeated over a chapter, the line that ends a
 * volume); one that is never met stops the parse.
 */
export function parseWikisourceMainspace({ index, pages, transcluded = () => null, pageOrder = () => null, indexPage = () => null }, options = {}) {
  const wiki = options.wiki ?? 'en'
  const workTitle = options.title
  if (!workTitle) throw new Error('A Wikisource main-namespace edition needs its page title.')
  const leftOut = new Map((options.leaveOutParagraphs ?? []).map((paragraph) => [paragraph, 0]))
  const blocksOf = (title, wikitext) => {
    const { blocks, headers } = wikiBlocks(transcludePages(wikitext, transcluded, title, pageOrder), title, { wiki, spaceAtEmphasisTags: options.spaceAtEmphasisTags === true, termHeadings: options.termHeadings === true })
    if (leftOut.size === 0) return { blocks, headers }
    return {
      headers,
      blocks: blocks.filter((block) => {
        if (block.kind !== 'paragraph' || !leftOut.has(block.text)) return true
        leftOut.set(block.text, leftOut.get(block.text) + 1)
        return false
      }),
    }
  }
  // A main page with no link of its own to a subpage may transclude its contents: they are put in
  // place, each page of them proofread.
  const linksItsOwn = subpageContents(index, workTitle, wiki).length > 0
  const listed = !linksItsOwn && pagesTags(index).length > 0 ? transcludePages(index, transcluded, workTitle, pageOrder, { indexPage }) : index
  const contents = options.nestedContents ? nestedSubpageContents(listed, pages, workTitle, wiki) : subpageContents(listed, workTitle, wiki)
  let tree
  if (contents.length === 0) {
    tree = treeFromHeadings(blocksOf(workTitle, index).blocks, { levels: options.divisionLevels, opening: options.openingTitle })
  } else {
    const nodeOf = (entry) => {
      if (!entry.target || entry.contentsPage) return { title: entry.title, units: [], children: entry.children.map(nodeOf) }
      const wikitext = pages.get(entry.target)
      if (typeof wikitext !== 'string') throw new Error(`${entry.target} is not pinned.`)
      const { blocks, headers } = blocksOf(entry.target, wikitext)
      const section = headerSection(headers, wiki)
      // The printed heading the subpage opens with is its title.
      const opening = blocks[0]?.kind === 'heading' || blocks[0]?.centred ? blocks[0] : null
      const title = opening?.text || section || entry.title
      // A transcription can print the chapter's heading again under a break: the chapter stays one.
      const repeated = (block) => opening && block.kind === 'heading' && block.level === opening.level && block.text === opening.text
      const body = (opening ? blocks.slice(1) : blocks).filter((block) => !repeated(block))
      const firstHeading = body.findIndex((block) => block.kind === 'heading')
      const units = (firstHeading === -1 ? body : body.slice(0, firstHeading)).map((block) => (block.kind === 'heading' ? { ...block, kind: 'paragraph' } : block))
      const inner = firstHeading === -1 ? [] : treeFromHeadings(body.slice(firstHeading), { levels: options.divisionLevels })
      const level = opening?.kind === 'heading' ? opening.level : null
      // The heading of a part stands over the chapter's own heading, with no text between them.
      const opensPart = level !== null && units.length === 0 && firstHeading === 0 && body[0].level > level
      return { title, units, children: [...inner, ...entry.children.map(nodeOf)], level, opensPart }
    }
    const nodes = contents.map(nodeOf)
    tree = []
    let part = null
    for (const node of nodes) {
      const { level, opensPart, ...division } = node
      if (options.partHeadings && opensPart) {
        part = { ...division, level }
        tree.push(part)
      } else if (options.partHeadings && part && level !== null && level > part.level) {
        part.children.push(division)
      } else {
        part = null
        tree.push(division)
      }
    }
    tree = tree.map(({ level: _level, ...division }) => division)
  }
  const unmet = [...leftOut].filter(([, met]) => met === 0).map(([paragraph]) => paragraph)
  if (unmet.length > 0) throw new Error(`${workTitle} does not print the paragraph${unmet.length === 1 ? '' : 's'} it is said to leave out: ${unmet.join(' | ')}.`)
  const { books, dividers } = divisionsFromTree(tree, { leaveOut: options.leaveOutDivisions })
  return { books, dividers }
}

/**
 * Parse a run of proofread pages whose divisions are found in the text: its `== headings ==`, its
 * heading templates ({{t3|…}}), or the printed heading lines ("CAPITOLO PRIMO.").
 */
export function parseWikisourcePageRun(pages, options = {}) {
  const { from, to } = options
  if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) throw new Error('A run of Wikisource pages needs its first and last page.')
  const bodies = []
  for (let page = from; page <= to; page += 1) {
    const wikitext = pages.get(page)
    if (typeof wikitext !== 'string') throw new Error(`Page ${page} is missing.`)
    bodies.push(proofreadText(wikitext, `Page ${page}`))
  }
  const { blocks } = wikiBlocks(joinPages(bodies), `pages ${from} to ${to}`, { wiki: options.wiki ?? 'en' })
  return divisionsFromTree(treeFromHeadings(blocks, { levels: options.divisionLevels }), { leaveOut: options.leaveOutDivisions })
}
