// Pure parser that surfaces PERSON entity mentions from the installed "Ancient Geographies
// Annotated Odyssey" resource (Zenodo 10.5281/zenodo.17591343, catalog id
// `odyssey-annotations`, asset `ancient-geographies.zip`) for the relationship graph (docs/spec.md
// 7.7, 8.4-8.9; src/domain/graph.ts). server/atlas/odyssey-annotations.mjs already parses this
// same archive for PLACE evidence, but it only computes a `hasPerson` boolean off the PERSON body
// and DISCARDS which person -- this module extends that coverage to actual person identities.
//
// This module takes bytes in and returns plain data out, same discipline as odyssey-annotations.mjs
// (no installed-asset reads). server/graph/graph-service.mjs (a later issue) is responsible for
// reading the installed asset via resource-store.mjs's readInstalledAsset.
//
// WHY THIS IS A SEPARATE MODULE, NOT AN EXTENSION OF odyssey-annotations.mjs: that module's
// XML-anchor-resolution helpers (buildElementTree/resolveElement/resolveAnchorLineNumber/
// parseAnchor) are private (not exported), and its public contract (parseBookAnnotations/
// parseAllBooks) is depended on by the already-shipped atlas feature's tests and service. Rather
// than risk that contract, this module re-implements the small amount of anchor-resolution logic
// it needs, importing the SAME shared corpus-adapter helpers (corpusId/describeScope/
// toCanonicalAddress/workUrn/addressSortKey from ../corpus/odyssey-adapter.mjs) and the same
// ../archive.mjs zip reader odyssey-annotations.mjs uses, so both modules stay byte-for-byte
// consistent about what a CTS reference looks like without one importing the other's internals.
//
// PERSON BODY SHAPE (verified against the real installed archive -- see this module's test file
// for the measured counts): a Recogito PERSON body itself carries NO identifying data at all --
// it is a bare marker `{ type: 'PERSON', last_modified_by, last_modified_at }`. The actual name
// and (optionally) a Wikipedia link live on a SIBLING `TAG` body in the same annotation's `bodies`
// array (`{ type: 'TAG', value: 'Odysseus', uri: 'https://en.wikipedia.org/wiki/Odysseus' }`).
// Neither the PERSON nor the TAG body carries a `status` field (unlike a PLACE body's
// VERIFIED/NOT_IDENTIFIABLE status) in the installed corpus. A handful of annotations carry two
// TAG bodies for one PERSON body -- either a duplicate/corrected tagging of the same name (one
// casing with no uri, a later one properly cased with a uri) or a genuine alternate name for the
// same span (an epithet, e.g. "Helios"/"Hyperion" for the same line). `pickPersonTag` resolves
// this deterministically: prefer the first TAG body that carries both a value and a uri, else the
// first TAG body that carries a value, else none (skipped with a warning -- a small number of
// PERSON annotations in the installed corpus carry no TAG body at all).
//
// DEDUP-BY-NAME DECISION: `parseAllBookEntities` aggregates raw per-annotation mentions into one
// GraphNode per person by case-normalizing the chosen TAG value ("Athena" and "athena" collapse
// to one entity). The node's display `label` is the RAW-CASED variant that occurs most often
// across that entity's mentions (ties keep the first-seen casing), so a rare mis-cased tag never
// wins the display label away from the properly-cased majority. Likewise `externalUri` is the
// most-common non-empty uri seen for that name (undefined if no mention carried one). This module
// deliberately does NOT collapse or resolve genuinely different mythological figures who share a
// surface name, and does NOT invent relationships between entities -- it only surfaces WHO is
// mentioned WHERE; see server/graph/*-relationship-claims.mjs (a later issue) for authored edges.

import { appendAll } from '../array-safe.mjs'
import { listZipEntries, readZipEntry } from '../archive.mjs'
import { addressSortKey, corpusId, describeScope, toCanonicalAddress, workUrn } from '../corpus/odyssey-adapter.mjs'

const GREEK_EDITION_ID = `${workUrn}.perseus-grc2`

const BOOK_ENTRY_PATTERN = /^ancient-geographies\/odyssey\/urn-cts-greekLit-tlg0012\.tlg002\.perseus-grc2-(\d+)\.zip$/

// Provenance for every node this module produces (docs/spec.md 6.3: every surfaced fact carries
// its source). Mirrors server/resource-catalog.mjs's odyssey-annotations entry (rights/sourceUrl).
const RECOGITO_PROVENANCE = Object.freeze({
  id: 'ancient-geographies-odyssey',
  label: 'Ancient Geographies Annotated Odyssey (Recogito)',
  kind: 'Recogito annotation',
  url: 'https://doi.org/10.5281/zenodo.17591343',
  rights: 'CC BY 4.0.',
})

// ---------------------------------------------------------------------------------
// Minimal dependency-free XML element-tree builder and anchor resolver -- deliberately mirrors
// server/atlas/odyssey-annotations.mjs's private implementation (see this module's header comment
// for why it is duplicated here rather than imported).
// ---------------------------------------------------------------------------------

function attr(attrsString, name) {
  const match = attrsString.match(new RegExp(`\\b${name}="([^"]*)"`))
  return match ? match[1] : null
}

function buildElementTree(xml) {
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '')
  const tagPattern = /<(\/)?([A-Za-z][\w:.-]*)([^>]*)>/g
  const documentNode = { tagName: null, attrsRaw: '', children: [] }
  const stack = [documentNode]
  let match
  while ((match = tagPattern.exec(cleaned))) {
    const closing = Boolean(match[1])
    const tagName = match[2]
    let attrsRaw = match[3]
    let selfClosing = false
    if (/\/\s*$/.test(attrsRaw)) {
      selfClosing = true
      attrsRaw = attrsRaw.slice(0, attrsRaw.lastIndexOf('/'))
    }

    if (closing) {
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].tagName === tagName) {
          stack.length = index
          break
        }
      }
      continue
    }

    const node = { tagName, attrsRaw, children: [] }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }

  const root = documentNode.children[0]
  if (!root) throw new Error('The TEI document has no root element.')
  return root
}

function resolveElement(root, path) {
  const steps = path.split('/').filter(Boolean)
  let current = root
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const stepMatch = step.match(/^([A-Za-z][\w:.-]*)\[(\d+)\]$/)
    if (!stepMatch) throw new Error(`Unsupported anchor step "${step}" in path "${path}".`)
    const [, tagName, positionText] = stepMatch
    const position = Number(positionText)

    if (index === 0) {
      if (current.tagName !== tagName) {
        throw new Error(`Anchor path root "${tagName}" does not match the document root "${current.tagName}".`)
      }
      continue
    }

    const siblings = current.children.filter((child) => child.tagName === tagName)
    const next = siblings[position - 1]
    if (!next) throw new Error(`Anchor step "${step}" not found under <${current.tagName}> in path "${path}".`)
    current = next
  }
  return current
}

function resolveAnchorLineNumber(root, path) {
  const element = resolveElement(root, path)
  if (element.tagName !== 'l') {
    throw new Error(`Anchor path "${path}" does not resolve to a <l> element (found <${element.tagName}>).`)
  }
  const lineNumber = attr(element.attrsRaw, 'n')
  if (lineNumber === null) throw new Error(`Anchor path "${path}" resolves to a <l> element with no "n" attribute.`)
  return lineNumber
}

function parseAnchor(anchor) {
  const match = typeof anchor === 'string' && anchor.match(/^from=([^;]+);to=(.+)$/)
  if (!match) throw new Error(`Unsupported anchor grammar: ${JSON.stringify(anchor)}.`)
  const [, fromRaw, toRaw] = match
  return { from: fromRaw.split('::')[0], to: toRaw.split('::')[0] }
}

function parseLineSpan(annotation, root) {
  const { from, to } = parseAnchor(annotation.anchor)
  const fromLine = Number(resolveAnchorLineNumber(root, from))
  const toLine = to === from ? fromLine : Number(resolveAnchorLineNumber(root, to))
  return { fromLine, toLine }
}

function referenceForSpan(bookId, fromLine, toLine) {
  const startAddress = toCanonicalAddress({ book: bookId, lineStart: fromLine, lineEnd: fromLine })
  const endAddress = toCanonicalAddress({ book: bookId, lineStart: toLine, lineEnd: toLine })
  const displayAddress = fromLine === toLine
    ? describeScope({ book: bookId, lineStart: fromLine, lineEnd: fromLine })
    : describeScope({ book: bookId, lineStart: fromLine, lineEnd: toLine })

  return { corpusId, editionId: GREEK_EDITION_ID, start: startAddress, end: endAddress, displayAddress }
}

function hostOf(uri) {
  try {
    return new URL(uri).host
  } catch {
    return null
  }
}

function normalizeGreekForLookup(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ς/g, 'σ')
    .replace(/[\u02BC\u2019'\u1FBD\u1FBF]/g, '')
    .toLowerCase()
    .trim()
}

// Expands a Recogito Greek QUOTE into reading surface forms. Handles the single cross-line
// concatenated quote in the installed corpus (`ΘήβῃςΑἰγυπτίῃς` across 4.126-127) by also
// emitting each word split at an internal lowercase->uppercase letter boundary.
function expandGreekQuoteForms(quote) {
  const trimmed = String(quote ?? '').trim()
  if (!trimmed) return []
  const forms = [trimmed]
  const parts = trimmed.split(/(?<=\p{Ll})(?=\p{Lu})/u)
  if (parts.length > 1) {
    for (const part of parts) {
      const clean = part.trim()
      if (clean && !forms.includes(clean)) forms.push(clean)
    }
  }
  return forms
}

// ---------------------------------------------------------------------------------
// English surface-form variants for Odyssey people (Murray perseus-eng3, Butler
// perseus-eng4 Roman equivalents, and Recogito TAG spelling quirks such as
// "Pesistratus" -> Peisistratus/Pisistratus and "Orsilochus" -> Ortilochus/Orsilochus).
// ---------------------------------------------------------------------------------

export const ODYSSEY_PERSON_ENGLISH_VARIANTS = Object.freeze({
  odysseus: ['Odysseus', 'Ulysses'],
  zeus: ['Zeus', 'Jove'],
  athena: ['Athena', 'Athene', 'Minerva', 'Pallas Athene', 'Pallas Athena', 'Pallas'],
  poseidon: ['Poseidon', 'Neptune'],
  hera: ['Hera', 'Here', 'Juno'],
  hermes: ['Hermes', 'Mercury'],
  aphrodite: ['Aphrodite', 'Venus'],
  apollo: ['Phoebus Apollo', 'Apollo'],
  ares: ['Ares', 'Mars'],
  diomedes: ['Diomedes', 'Diomed'],
  hephaestus: ['Hephaestus', 'Vulcan'],
  artemis: ['Artemis', 'Diana'],
  demeter: ['Demeter', 'Ceres'],
  persephone: ['Persephone', 'Proserpine', 'Proserpina'],
  heracles: ['Heracles', 'Hercules'],
  cronus: ['Cronus', 'Cronos', 'Saturn'],
  eos: ['Eos', 'Dawn'],
  helios: ['Helios', 'Sun'],
  hades: ['Hades', 'Pluto'],
  hadesunderworld: ['Hades', 'Pluto'],
  leto: ['Leto', 'Latona'],
  dionysus: ['Dionysus', 'Bacchus'],
  ino: ['Ino', 'Leucothea'],
  pesistratus: ['Peisistratus', 'Pisistratus', 'Pesistratus'],
  orsilochus: ['Ortilochus', 'Orsilochus'],
  stratichus: ['Stratius', 'Stratichus'],
  jocasta: ['Epicaste', 'Jocasta'],
  aloadae: ['Aloadae', 'Otus', 'Ephialtes'],
  polybusthebes: ['Polybus'],
  ajax: ['Ajax', 'Aias'],
  tiresias: ['Tiresias', 'Teiresias'],
  clytemnestra: ['Clytemnestra', 'Clytaemnestra', 'Clytaemestra'],
  eurycleia: ['Eurycleia', 'Euryclea'],
  cyclopes: ['Cyclopes', 'Cyclops'],
  siren: ['Sirens', 'Siren'],
  cicones: ['Cicones', 'Ciconians'],
  lotuseaters: ['Lotus-eaters', 'Lotus-Eaters', 'Lotophagi'],
  laestrygonians: ['Laestrygonians', 'Laestrygones', 'Laestrygonian'],
  charites: ['Charites', 'Graces'],
  erinyes: ['Erinyes', 'Erinys', 'Furies'],
  muses: ['Muses', 'Muse'],
  naiad: ['Naiads', 'Naiad'],
  moirai: ['Moirai', 'Spinners', 'Fates'],
  boreas: ['Boreas', 'North Wind'],
  paean: ['Paean', 'Paeeon', 'Paeon'],
  nisos: ['Nisus', 'Nisos'],
  tityos: ['Tityus', 'Tityos'],
  aeëtes: ['Aeetes', 'Aeëtes'],
  autonoë: ['Autonoe', 'Autonoë'],
  anticlea: ['Anticleia', 'Anticlea'],
  epeius: ['Epeius', 'Epeus'],
  eurymedousa: ['Eurymedusa', 'Eurymedousa'],
  polypheides: ['Polypheides', 'Polyphides'],
  iphimedeia: ['Iphimedeia', 'Iphimedia'],
  pheidon: ['Pheidon', 'Phidon'],
  peisenor: ['Peisenor', 'Pisenor'],
  philoetius: ['Philoetius', 'Philoitius'],
  eupeithes: ['Eupeithes', 'Eupithes'],
  oedipus: ['Oedipus', 'Oedipodes'],
  adraste: ['Adraste', 'Adreste'],
  phaedra: ['Phaedra', 'Phaedre'],
  periboea: ['Periboea', 'Peribea'],
  hippodamia: ['Hippodamia', 'Hippodameia'],
  iasion: ['Iasion', 'Jasion'],
  leodes: ['Leodes', 'Leiodes'],
  melanthius: ['Melanthius', 'Melantheus'],
  alcmene: ['Alcmene', 'Alcmena'],
  crataeis: ['Crataeis', 'Cratais'],
  eidothea: ['Eidothea', 'Idothea', 'Eidothee'],
  rhadamanthus: ['Rhadamanthus', 'Rhadamanthys'],
  pandareus: ['Pandareus', 'Pandareos'],
  tyndareus: ['Tyndareus', 'Tyndareos'],
  perse: ['Perse', 'Persa'],
  jason: ['Jason', 'Iason'],
  apheidas: ['Apheidas', 'Aphidas'],
  iphicles: ['Iphicles', 'Iphiclus'],
  lampetia: ['Lampetia', 'Lampetie'],
  myrmidons: ['Myrmidons', 'Myrmidon'],
  oceanus: ['Oceanus', 'Ocean'],
  aegisthus: ['Aegisthus', 'Aigisthus'],
  arnaeus: ['Arnaeus', 'Irus'],
  arcesius: ['Arcesius', 'Arceisius'],
  arete: ['Arete'],
})

/**
 * Derives English reading surface forms for one attested Odyssey person mention, combining the
 * person's Recogito TAG label, Murray/Butler spelling and Roman equivalents, and quote-specific
 * patronymic or alternate Greek forms when attested by `quote`.
 *
 * @param {string} label
 * @param {string} [quote]
 * @returns {string[]}
 */
export function englishFormsForOdysseyPerson(label, quote = '') {
  const key = String(label ?? '').trim().toLowerCase()
  const base = ODYSSEY_PERSON_ENGLISH_VARIANTS[key] ?? (label ? [label.trim()] : [])
  const forms = [...base]
  const add = (...items) => {
    for (const item of items) {
      if (item && !forms.includes(item)) forms.push(item)
    }
  }

  const normQuote = normalizeGreekForLookup(quote)
  if (normQuote) {
    if (key === 'apollo' && normQuote.includes('φοιβ')) add('Phoebus')
    if (key === 'atreus' && normQuote.startsWith('ατρειδ')) add('Atreides', 'Atrides')
    if (key === 'peleus' && (normQuote.startsWith('πηλει') || normQuote.startsWith('πηληι'))) add('Peleides', 'Pelides')
    if (key === 'diomedes' && normQuote.startsWith('τυδ')) add('Tydeides', 'Tydides', 'Tydeus')
    if (key === 'nestor' && normQuote.startsWith('νεστοριδ')) add('Nestorides')
    if (key === 'neleus' && normQuote.startsWith('νηληι')) add('Neleides')
    if (key === 'arcesius' && normQuote.startsWith('αρκεισιαδ')) add('Arceisiades', 'Arcesiades')
    if (key === 'aeacus' && normQuote.startsWith('αιακιδ')) add('Aeacides')
    if (key === 'aloadae') {
      if (normQuote.startsWith('ωτ')) return ['Otus']
      if (normQuote.startsWith('εφιαλτ')) return ['Ephialtes']
    }
    if (key === 'arete' && normQuote.startsWith('αρητο')) add('Aretus')
    if (key === 'antilochus' && normQuote.startsWith('αντικλ')) add('Anticlus')
    if (key === 'alcmene' && normQuote.startsWith('αλκμαι')) add('Alcmaeon')
    if (key === 'amphion' && normQuote.startsWith('ζηθ')) add('Zethus')
    if (key === 'oceanus' && normQuote.startsWith('πρωτ')) add('Proteus')
  }

  return forms
}

// ---------------------------------------------------------------------------------
// Canonical Odyssey place catalog for all gazetteer URIs and mythic places attested in
// ancient-geographies.zip. Multiple URIs naming the same ancient site (e.g. Pleiades
// 570640 & 570639 for Pylos, 491677 & geo-kima/3789 for Olympus) merge onto one canonical
// `odyssey:place:<slug>` node while retaining every attested provenance URI.
// ---------------------------------------------------------------------------------

const ODYSSEY_PLACE_DEFS = [
  { slug: 'achaea', label: 'Achaea', uris: ['http://pleiades.stoa.org/places/570028'], forms: ['Achaea', 'Achaeans', 'Achaean', 'Pan-Achaeans', 'Panachaeans'] },
  { slug: 'troy', label: 'Troy', uris: ['http://pleiades.stoa.org/places/550595'], forms: ['Troy', 'Ilium', 'Ilios', 'Trojans', 'Trojan'] },
  { slug: 'ithaca', label: 'Ithaca', uris: ['http://pleiades.stoa.org/places/530906'], forms: ['Ithaca', 'Ithacans', 'Ithacan'] },
  { slug: 'scheria', label: 'Scheria', uris: ['http://geo-kima.org/place/22949'], forms: ['Scheria', 'Scherie', 'Phaeacians', 'Phaeacian'] },
  { slug: 'argos', label: 'Argos', uris: ['http://pleiades.stoa.org/places/570106'], forms: ['Argos', 'Argives', 'Argive'] },
  { slug: 'pylos', label: 'Pylos', uris: ['http://pleiades.stoa.org/places/570640', 'http://pleiades.stoa.org/places/570639'], forms: ['Pylos', 'Pylus', 'Pylians', 'Pylian'] },
  { slug: 'olympus', label: 'Olympus', uris: ['http://pleiades.stoa.org/places/491677', 'http://geo-kima.org/place/3789', 'http://pleiades.stoa.org/places/570531'], forms: ['Olympus', 'Olympian', 'Olympians'] },
  { slug: 'crete', label: 'Crete', uris: ['http://pleiades.stoa.org/places/589748'], forms: ['Crete', 'Cretans', 'Cretan', 'Eteocretans'] },
  { slug: 'egypt', label: 'Egypt', uris: ['http://sws.geonames.org/357994', 'http://pleiades.stoa.org/places/727172'], forms: ['Egypt', 'Egyptians', 'Egyptian', 'Aegyptus'] },
  { slug: 'gerenia', label: 'Gerenia', uris: ['http://pleiades.stoa.org/places/570261'], forms: ['Gerenia', 'Gerenian', 'Gerene'] },
  { slug: 'thebes', label: 'Thebes', uris: ['http://pleiades.stoa.org/places/541138'], forms: ['Thebes', 'Theban', 'Thebans'] },
  { slug: 'egyptian-thebes', label: 'Egyptian Thebes', uris: ['http://pleiades.stoa.org/places/786017'], forms: ['Egyptian Thebes', 'Thebes'] },
  { slug: 'lacedaemon', label: 'Lacedaemon', uris: ['http://pleiades.stoa.org/places/570406'], forms: ['Lacedaemon', 'Lacedaemonian', 'Lacedaemonians'] },
  { slug: 'thrinacia', label: 'Thrinacia', uris: ['http://pleiades.stoa.org/places/462492'], forms: ['Thrinacia', 'Thrinacie', 'Sicels', 'Sicilian', 'Sicilians', 'Sicania', 'Sicily', 'Laestrygonia'] },
  { slug: 'dulichium', label: 'Dulichium', uris: ['http://pleiades.stoa.org/places/530845', 'http://pleiades.stoa.org/places/491576'], forms: ['Dulichium', 'Dulichion', 'Dulichian'] },
  { slug: 'thesprotia', label: 'Thesprotia', uris: ['http://pleiades.stoa.org/places/531117'], forms: ['Thesprotia', 'Thesprotians', 'Thesprotian'] },
  { slug: 'sparta', label: 'Sparta', uris: ['http://pleiades.stoa.org/places/570685'], forms: ['Sparta', 'Spartan', 'Spartans'] },
  { slug: 'phoenicia', label: 'Phoenicia', uris: ['http://pleiades.stoa.org/places/678334'], forms: ['Phoenicia', 'Phoenicians', 'Phoenician'] },
  { slug: 'taphos', label: 'Taphos', uris: ['http://pleiades.stoa.org/places/531114'], forms: ['Taphos', 'Taphus', 'Taphians', 'Taphian'] },
  { slug: 'same', label: 'Same', uris: ['http://pleiades.stoa.org/places/531093'], forms: ['Same', 'Samos'] },
  { slug: 'samos', label: 'Samos', uris: ['http://pleiades.stoa.org/places/599926'], forms: ['Samos', 'Same'] },
  { slug: 'ogygia', label: 'Ogygia', uris: ['http://pleiades.stoa.org/places/465964'], forms: ['Ogygia', 'Ogygie'] },
  { slug: 'hellas', label: 'Hellas', uris: ['http://pleiades.stoa.org/places/1001896'], forms: ['Hellas', 'Greece'] },
  { slug: 'elis', label: 'Elis', uris: ['http://pleiades.stoa.org/places/570220'], forms: ['Elis', 'Elean'] },
  { slug: 'sidon', label: 'Sidon', uris: ['http://pleiades.stoa.org/places/678393'], forms: ['Sidon', 'Sidonians', 'Sidonian'] },
  { slug: 'zacynthus', label: 'Zacynthus', uris: ['http://pleiades.stoa.org/places/531154'], forms: ['Zacynthus', 'Zacynthos'] },
  { slug: 'parnassus', label: 'Parnassus', uris: ['http://pleiades.stoa.org/places/541012'], forms: ['Parnassus', 'Parnassos'] },
  { slug: 'athens', label: 'Athens', uris: ['http://pleiades.stoa.org/places/579885'], forms: ['Athens', 'Athenians'] },
  { slug: 'cyprus', label: 'Cyprus', uris: ['http://pleiades.stoa.org/places/707498', 'http://pleiades.stoa.org/places/981516'], forms: ['Cyprus', 'Cyprian'] },
  { slug: 'cephallenia', label: 'Cephallenia', uris: ['http://pleiades.stoa.org/places/530826'], forms: ['Cephallenia', 'Cephallenians', 'Cephallenian'] },
  { slug: 'euboea', label: 'Euboea', uris: ['http://pleiades.stoa.org/places/540775'], forms: ['Euboea'] },
  { slug: 'pherae', label: 'Pherae', uris: ['http://pleiades.stoa.org/places/541044'], forms: ['Pherae'] },
  { slug: 'lesbos', label: 'Lesbos', uris: ['http://pleiades.stoa.org/places/550696'], forms: ['Lesbos', 'Lesbus'] },
  { slug: 'ethiopia', label: 'Ethiopia', uris: ['http://pleiades.stoa.org/places/334481', 'http://geo-kima.org/place/6924'], forms: ['Ethiopia', 'Ethiopians', 'Ethiopian', 'Aethiopia', 'Aethiopians', 'Aethiopian'] },
  { slug: 'malea', label: 'Malea', uris: ['http://pleiades.stoa.org/places/570455', 'http://pleiades.stoa.org/places/570454'], forms: ['Malea', 'Maleia', 'Cape Malea'] },
  { slug: 'neriton', label: 'Neriton', uris: ['http://pleiades.stoa.org/places/531012'], forms: ['Neriton', 'Neritum', 'Nericus', 'Nerikos'] },
  { slug: 'ossa', label: 'Ossa', uris: ['http://pleiades.stoa.org/places/540993'], forms: ['Ossa', 'Pelion'] },
  { slug: 'lemnos', label: 'Lemnos', uris: ['http://pleiades.stoa.org/places/550693'], forms: ['Lemnos', 'Lemnus'] },
  { slug: 'ephyra', label: 'Ephyra', uris: ['http://pleiades.stoa.org/places/530870'], forms: ['Ephyra', 'Ephyre'] },
  { slug: 'chios', label: 'Chios', uris: ['http://pleiades.stoa.org/places/550497'], forms: ['Chios'] },
  { slug: 'mycenae', label: 'Mycenae', uris: ['http://pleiades.stoa.org/places/570491'], forms: ['Mycenae'] },
  { slug: 'alpheus', label: 'Alpheus', uris: ['http://pleiades.stoa.org/places/570067'], forms: ['Alpheus', 'Alpheius'] },
  { slug: 'cydonia', label: 'Cydonia', uris: ['http://pleiades.stoa.org/places/589886'], forms: ['Cydonia', 'Cydonians', 'Cydonian'] },
  { slug: 'dodona', label: 'Dodona', uris: ['http://pleiades.stoa.org/places/530843'], forms: ['Dodona'] },
  { slug: 'phylace', label: 'Phylace', uris: ['http://pleiades.stoa.org/places/541053'], forms: ['Phylace'] },
  { slug: 'orchomenus', label: 'Orchomenus', uris: ['http://pleiades.stoa.org/places/540987'], forms: ['Orchomenus', 'Orchomenos'] },
  { slug: 'pytho', label: 'Pytho', uris: ['http://pleiades.stoa.org/places/540726'], forms: ['Pytho', 'Delphi'] },
  { slug: 'aeolia', label: 'Aeolia', uris: ['http://pleiades.stoa.org/places/462076'], forms: ['Aeolia', 'Aeolian'] },
  { slug: 'messene', label: 'Messene', uris: ['http://pleiades.stoa.org/places/570479'], forms: ['Messene', 'Messenians', 'Messenian', 'Messenia'] },
  { slug: 'cythera', label: 'Cythera', uris: ['http://pleiades.stoa.org/places/570400'], forms: ['Cythera', 'Cytherea', 'Cytherean'] },
  { slug: 'ismarus', label: 'Ismarus', uris: ['http://pleiades.stoa.org/places/507409'], forms: ['Ismarus', 'Ismaros'] },
  { slug: 'marathon', label: 'Marathon', uris: ['http://pleiades.stoa.org/places/580021'], forms: ['Marathon'] },
  { slug: 'delos', label: 'Delos', uris: ['http://pleiades.stoa.org/places/599587'], forms: ['Delos', 'Delus'] },
  { slug: 'hypereia', label: 'Hypereia', uris: ['http://pleiades.stoa.org/places/573257'], forms: ['Hypereia', 'Hyperia'] },
  { slug: 'erymanthus', label: 'Erymanthus', uris: ['http://pleiades.stoa.org/places/570238'], forms: ['Erymanthus', 'Erymanthos'] },
  { slug: 'libya', label: 'Libya', uris: ['http://pleiades.stoa.org/places/991388', 'http://pleiades.stoa.org/places/716588'], forms: ['Libya'] },
  { slug: 'asteris', label: 'Asteris', uris: ['http://pleiades.stoa.org/places/530816'], forms: ['Asteris'] },
  { slug: 'pharos', label: 'Pharos', uris: ['http://pleiades.stoa.org/places/727197'], forms: ['Pharos', 'Pharus'] },
  { slug: 'ortygia', label: 'Ortygia', uris: ['http://pleiades.stoa.org/places/599840', 'http://pleiades.stoa.org/places/462402'], forms: ['Ortygia', 'Ortygie'] },
  { slug: 'pieria', label: 'Pieria', uris: ['http://pleiades.stoa.org/places/491696'], forms: ['Pieria', 'Pierie'] },
  { slug: 'aegae', label: 'Aegae', uris: ['http://pleiades.stoa.org/places/550404'], forms: ['Aegae'] },
  { slug: 'temesa', label: 'Temesa', uris: ['http://pleiades.stoa.org/places/452469'], forms: ['Temesa', 'Temese'] },
  { slug: 'iardanus', label: 'Iardanus', uris: ['http://pleiades.stoa.org/places/687932'], forms: ['Iardanus', 'Jardanus', 'Iardanos'] },
  { slug: 'geraestus', label: 'Geraestus', uris: ['http://pleiades.stoa.org/places/570259'], forms: ['Geraestus', 'Geraestos'] },
  { slug: 'phaestus', label: 'Phaestus', uris: ['http://pleiades.stoa.org/places/589987'], forms: ['Phaestus', 'Phaestos'] },
  { slug: 'tenedos', label: 'Tenedos', uris: ['http://pleiades.stoa.org/places/550912'], forms: ['Tenedos', 'Tenedus'] },
  { slug: 'sunium', label: 'Sunium', uris: ['http://pleiades.stoa.org/places/579884'], forms: ['Sunium', 'Sounion', 'Sunion'] },
  { slug: 'mimas', label: 'Mimas', uris: ['http://pleiades.stoa.org/places/550744'], forms: ['Mimas'] },
  { slug: 'psyria', label: 'Psyria', uris: ['http://pleiades.stoa.org/places/550846'], forms: ['Psyria', 'Psyrie'] },
  { slug: 'gortyn', label: 'Gortyn', uris: ['http://pleiades.stoa.org/places/589796'], forms: ['Gortyn', 'Gortyna', 'Gortys'] },
  { slug: 'aetolia', label: 'Aetolia', uris: ['http://pleiades.stoa.org/places/540699'], forms: ['Aetolia', 'Aetolian', 'Aetolians'] },
  { slug: 'chalcis', label: 'Chalcis', uris: ['http://pleiades.stoa.org/places/540703'], forms: ['Chalcis'] },
  { slug: 'hyperesia', label: 'Hyperesia', uris: ['http://pleiades.stoa.org/places/573256'], forms: ['Hyperesia', 'Hyperesie'] },
  { slug: 'syrie', label: 'Syrie', uris: ['http://pleiades.stoa.org/places/531109'], forms: ['Syrie', 'Syria', 'Syros'] },
  { slug: 'arethusa', label: 'Arethusa', uris: ['http://pleiades.stoa.org/places/462101'], forms: ['Arethusa'] },
  { slug: 'iolcus', label: 'Iolcus', uris: ['http://pleiades.stoa.org/places/540837'], forms: ['Iolcus', 'Iolcos'] },
  { slug: 'cimmerians', label: 'Cimmerians', uris: ['http://pleiades.stoa.org/places/857711'], forms: ['Cimmerians', 'Cimmerian'] },
  { slug: 'scyros', label: 'Scyros', uris: ['http://pleiades.stoa.org/places/541093'], forms: ['Scyros', 'Scyrus', 'Skyros'] },
  { slug: 'dia', label: 'Dia', uris: ['http://pleiades.stoa.org/places/599590'], forms: ['Dia', 'Die'] },
  { slug: 'panopeus', label: 'Panopeus', uris: ['http://pleiades.stoa.org/places/541008'], forms: ['Panopeus'] },
  { slug: 'phthia', label: 'Phthia', uris: ['http://pleiades.stoa.org/places/541052'], forms: ['Phthia', 'Phthie'] },
  { slug: 'ceteians', label: 'Ceteians', uris: ['http://pleiades.stoa.org/places/589864'], forms: ['Ceteians', 'Ceteian'] },
  { slug: 'styx', label: 'Styx', uris: ['http://pleiades.stoa.org/places/570698'], forms: ['Styx'] },
  { slug: 'acheron', label: 'Acheron', uris: ['http://pleiades.stoa.org/places/530769'], forms: ['Acheron'] },
  { slug: 'lapiths', label: 'Lapiths', uris: ['http://pleiades.stoa.org/places/570414'], forms: ['Lapiths', 'Lapithae'] },
  { slug: 'leucas', label: 'Leucas', uris: ['http://pleiades.stoa.org/places/530975'], forms: ['Leucas', 'Leucadian', 'White Rock'] },
  { slug: 'cyllene', label: 'Cyllene', uris: ['http://pleiades.stoa.org/places/570391'], forms: ['Cyllene', 'Cyllenian'] },
  { slug: 'hellespont', label: 'Hellespont', uris: ['http://geo-kima.org/place/3584'], forms: ['Hellespont'] },
  { slug: 'dorians', label: 'Dorians', uris: ['http://pleiades.stoa.org/places/589899'], forms: ['Dorians', 'Dorian'] },
  { slug: 'cave-of-eileithyia', label: 'Cave of Eileithyia', uris: ['http://pleiades.stoa.org/places/589769'], forms: ['Cave of Eileithyia', 'Eileithyia', 'Ilithyia'] },
  { slug: 'amnisus', label: 'Amnisus', uris: ['http://geo-kima.org/place/4098'], forms: ['Amnisus', 'Amnisos'] },
  { slug: 'cnossus', label: 'Cnossus', uris: ['http://pleiades.stoa.org/places/589872'], forms: ['Cnossus', 'Cnossos', 'Knossos'] },
  { slug: 'sintians', label: 'Sintians', uris: ['http://pleiades.stoa.org/places/491719'], forms: ['Sintians', 'Sintian'] },
  { slug: 'oechalia', label: 'Oechalia', uris: ['http://pleiades.stoa.org/places/540970'], forms: ['Oechalia', 'Oechalian'] },
  { slug: 'thrace', label: 'Thrace', uris: ['http://sws.geonames.org/6697803'], forms: ['Thrace', 'Thracian', 'Thracians'] },
  { slug: 'paphos', label: 'Paphos', uris: ['http://pleiades.stoa.org/places/707586'], forms: ['Paphos', 'Paphus'] },
  // Mythic / literary places with no gazetteer URI in Recogito (NOT_IDENTIFIABLE) that are not
  // already represented as person nodes (HadesUnderworld/Erebus stay person nodes).
  { slug: 'aeaea', label: 'Aeaea', uris: [], forms: ['Aeaea', 'Aeaean'], literary: true },
  { slug: 'taygetus', label: 'Taygetus', uris: [], forms: ['Taygetus'], literary: true },
  { slug: 'gyrae', label: 'Gyrae', uris: [], forms: ['Gyrae', 'Gyraean'], literary: true },
  { slug: 'cocytus', label: 'Cocytus', uris: [], forms: ['Cocytus'], literary: true },
  { slug: 'pyriphlegethon', label: 'Pyriphlegethon', uris: [], forms: ['Pyriphlegethon'], literary: true },
  { slug: 'planctae', label: 'Planctae', uris: [], forms: ['Planctae', 'Wandering Rocks'], literary: true },
  { slug: 'telepylus', label: 'Telepylus', uris: [], forms: ['Telepylus', 'Telepylos'], literary: true },
  { slug: 'artacia', label: 'Artacia', uris: [], forms: ['Artacia', 'Artacie'], literary: true },
  { slug: 'solymi', label: 'Solymi', uris: [], forms: ['Solymi'], literary: true },
  { slug: 'apeira', label: 'Apeira', uris: [], forms: ['Apeira', 'Apeire', 'Apira'], literary: true },
  { slug: 'alybas', label: 'Alybas', uris: [], forms: ['Alybas'], literary: true },
  { slug: 'erembi', label: 'Erembi', uris: [], forms: ['Erembi', 'Erembians'], literary: true },
]

const ODYSSEY_PLACE_BY_URI = new Map()
const ODYSSEY_PLACE_BY_SLUG = new Map()
for (const def of ODYSSEY_PLACE_DEFS) {
  ODYSSEY_PLACE_BY_SLUG.set(def.slug, def)
  for (const uri of def.uris) ODYSSEY_PLACE_BY_URI.set(uri, def)
}

// Lookup for URI-less PLACE quotes (normalized Greek prefix -> canonical place slug).
const LITERARY_QUOTE_PREFIX_TO_SLUG = [
  ['αιαι', 'aeaea'],
  ['αιγυπτ', 'egypt'],
  ['δουλιχ', 'dulichium'],
  ['στυγ', 'styx'],
  ['τηυγετ', 'taygetus'],
  ['γυρ', 'gyrae'],
  ['κωκυτ', 'cocytus'],
  ['πυριφλεγεθ', 'pyriphlegethon'],
  ['πλαγκτ', 'planctae'],
  ['τηλεπυλ', 'telepylus'],
  ['αρτακ', 'artacia'],
  ['σολυμ', 'solymi'],
  ['απειρ', 'apeira'],
  ['αλυβαντ', 'alybas'],
  ['ερεμβ', 'erembi'],
]

// Tags on URI-less PLACE annotations that already belong to existing PERSON nodes (do not create
// duplicate place nodes that would collide with those person nodes on the same line).
const PERSON_OWNED_LITERARY_TAGS = new Set(['hadesunderworld', 'hades', 'erebus'])

function englishFormsForOdysseyPlace(def, quote = '') {
  const normQuote = normalizeGreekForLookup(quote)
  const slug = def.slug
  if (slug === 'achaea') {
    if (normQuote.startsWith('δανα')) return ['Danaans', 'Danaan']
    if (normQuote.startsWith('αργει')) return ['Argives', 'Argive']
    return ['Achaeans', 'Achaean', 'Achaea', 'Pan-Achaeans', 'Panachaeans']
  }
  if (slug === 'argos') {
    if (normQuote.startsWith('δανα')) return ['Danaans', 'Danaan']
    if (normQuote.startsWith('αργει')) return ['Argives', 'Argive', 'Argos']
    return ['Argos', 'Argives', 'Argive']
  }
  if (slug === 'troy') {
    if (normQuote.includes('κακοιλ')) return ['Evil-Ilios', 'Ilios', 'Ilium', 'Troy']
    if (normQuote.startsWith('ιλι')) return ['Ilios', 'Ilium', 'Troy']
    if (normQuote.startsWith('τρω') && !normQuote.startsWith('τροι')) return ['Trojans', 'Trojan', 'Troy']
    return ['Troy', 'Ilium', 'Ilios']
  }
  if (slug === 'ithaca') {
    if (normQuote.includes('ρειθρ')) return ['Rheithron', 'Neion', 'Neium', 'Ithaca']
    return ['Ithaca', 'Ithacans', 'Ithacan']
  }
  if (slug === 'scheria') {
    if (normQuote.startsWith('σχερ')) return ['Scheria', 'Scherie']
    return ['Phaeacians', 'Phaeacian', 'Scheria']
  }
  if (slug === 'crete' && normQuote.startsWith('πελασγ')) {
    return ['Pelasgians', 'Crete']
  }
  if (slug === 'ossa') {
    if (normQuote.startsWith('πηλι')) return ['Pelion']
    return ['Ossa']
  }
  return [...(def.forms ?? [def.label])]
}

function resolvePlaceIdentity(placeBody, tag, quote) {
  const uri = placeBody?.uri || null
  if (uri) {
    const known = ODYSSEY_PLACE_BY_URI.get(uri)
    if (known) return { def: known, uri }
  }

  const tagValue = tag?.value?.trim() || ''
  if (!uri && tagValue && PERSON_OWNED_LITERARY_TAGS.has(tagValue.toLowerCase())) {
    return null
  }

  if (!uri && quote) {
    const normQuote = normalizeGreekForLookup(quote)
    for (const [prefix, slug] of LITERARY_QUOTE_PREFIX_TO_SLUG) {
      if (normQuote.startsWith(prefix)) {
        const known = ODYSSEY_PLACE_BY_SLUG.get(slug)
        if (known) return { def: known, uri: null }
      }
    }
    // Unrecognized URI-less literary annotation without a known place mapping or TAG: skip
    // rather than inventing an unidentifiable node from a Greek inflected form.
    if (!tagValue) return null
  }

  // Fallback for synthetic or newly added gazetteer URIs / TAG-labelled places.
  if (tagValue) {
    const slug = slugify(tagValue) || Buffer.from(tagValue.toLowerCase(), 'utf8').toString('hex').slice(0, 24)
    return { def: { slug, label: tagValue, forms: [tagValue] }, uri }
  }
  if (uri) {
    const pleiadesMatch = uri.match(/pleiades\.stoa\.org\/places\/(\d+)/)
    const fallbackSlug = pleiadesMatch
      ? `pleiades-${pleiadesMatch[1]}`
      : (slugify(quote) || Buffer.from(uri, 'utf8').toString('hex').slice(0, 24))
    const fallbackLabel = quote || (pleiadesMatch ? `Pleiades ${pleiadesMatch[1]}` : fallbackSlug)
    return { def: { slug: fallbackSlug, label: fallbackLabel, forms: [fallbackLabel] }, uri }
  }
  return null
}

// ---------------------------------------------------------------------------------
// PERSON/TAG body resolution
// ---------------------------------------------------------------------------------

// Picks the TAG body that best identifies a PERSON body's span: the first TAG carrying both a
// value and a uri, else the first TAG carrying just a value, else null when no TAG body offers a
// usable name at all (see this module's header comment for the observed multi-TAG cases).
function pickPersonTag(bodies) {
  const tagBodies = bodies.filter((body) => body.type === 'TAG')
  const withUri = tagBodies.find((body) => body.value && body.uri)
  if (withUri) return withUri
  return tagBodies.find((body) => body.value) ?? null
}

// Shared inner-book zip loader returning the TEI root element, parsed JSONL annotations, and any
// malformed-line warnings.
function readBookArchive(bookZipBytes, bookId) {
  const entries = listZipEntries(bookZipBytes)

  const metadataEntry = entries.find((entry) => entry.name === 'metadata.json')
  if (!metadataEntry) throw new Error('The book archive is missing metadata.json.')
  const metadata = JSON.parse(readZipEntry(bookZipBytes, metadataEntry).toString('utf8'))
  const part = metadata.parts?.[0]
  if (!part?.file) throw new Error('The book archive metadata.json declares no TEI part.')

  const xmlEntry = entries.find((entry) => entry.name === `parts/${part.file}`)
  if (!xmlEntry) throw new Error(`The book archive is missing parts/${part.file}.`)
  const root = buildElementTree(readZipEntry(bookZipBytes, xmlEntry).toString('utf8'))

  const jsonlEntry = entries.find((entry) => entry.name === 'annotations.jsonl')
  if (!jsonlEntry) throw new Error('The book archive is missing annotations.jsonl.')
  const jsonl = readZipEntry(bookZipBytes, jsonlEntry).toString('utf8')

  const warnings = []
  const annotations = []
  for (const line of jsonl.split('\n').map((candidate) => candidate.trim()).filter(Boolean)) {
    try {
      annotations.push(JSON.parse(line))
    } catch {
      warnings.push(`Book ${bookId}: skipped a malformed annotation line.`)
    }
  }
  return { root, annotations, warnings }
}

function extractBookEntitiesAndPlaces(bookZipBytes, bookNumber) {
  const bookId = String(bookNumber)
  const { root, annotations, warnings } = readBookArchive(bookZipBytes, bookId)
  const entities = []
  const places = []

  for (const annotation of annotations) {
    const bodies = Array.isArray(annotation.bodies) ? annotation.bodies : []
    const quote = bodies.find((body) => body.type === 'QUOTE')?.value || undefined
    const hasPerson = bodies.some((body) => body.type === 'PERSON')
    const placeBodies = bodies.filter((body) => body.type === 'PLACE')

    let personResolved = false
    if (hasPerson) {
      const tag = pickPersonTag(bodies)
      if (!tag) {
        warnings.push(`Book ${bookId} annotation ${annotation.annotation_id}: PERSON body has no TAG sibling with a usable value; skipped.`)
      } else {
        const { fromLine, toLine } = parseLineSpan(annotation, root)
        entities.push({
          kind: 'person',
          label: tag.value,
          externalUri: tag.uri || undefined,
          ...(quote ? { quote } : {}),
          book: bookId,
          fromLine,
          toLine,
          reference: referenceForSpan(bookId, fromLine, toLine),
          annotationId: annotation.annotation_id,
        })
        personResolved = true
      }
    }

    // Dual-tagged annotations (PERSON + PLACE on the same span, e.g. Enipeus river-god or
    // HadesUnderworld) stay owned by the person entity so reading spans never self-collide.
    if (placeBodies.length > 0 && !personResolved) {
      const tag = pickPersonTag(bodies)
      const resolved = resolvePlaceIdentity(placeBodies[0], tag, quote)
      if (resolved) {
        const { fromLine, toLine } = parseLineSpan(annotation, root)
        const host = resolved.uri ? hostOf(resolved.uri) : null
        const pleiadesUri = host === 'pleiades.stoa.org' ? resolved.uri : undefined
        const externalUri = resolved.uri && !pleiadesUri ? resolved.uri : undefined
        places.push({
          kind: 'place',
          slug: resolved.def.slug,
          label: resolved.def.label,
          ...(quote ? { quote } : {}),
          book: bookId,
          fromLine,
          toLine,
          ...(pleiadesUri ? { pleiadesUri } : {}),
          ...(externalUri ? { externalUri } : {}),
          englishForms: englishFormsForOdysseyPlace(resolved.def, quote),
          reference: referenceForSpan(bookId, fromLine, toLine),
          annotationId: annotation.annotation_id,
        })
      }
    }
  }

  return { entities, places, warnings }
}

// ---------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------

/**
 * @typedef {object} OdysseyEntityMention
 * @property {'person'} kind
 * @property {string} label the resolved TAG body's name (e.g. "Odysseus")
 * @property {string} [externalUri] the resolved TAG body's uri, when present (typically Wikipedia)
 * @property {string} [quote] the Greek QUOTE body's text, when present (e.g. "Ὀδυσῆα")
 * @property {string} book the Odyssey book string ("1"-"24")
 * @property {number} fromLine resolved starting line number
 * @property {number} toLine resolved ending line number
 * @property {import('../../src/domain/corpus').Reference} reference
 * @property {string} annotationId
 */

/**
 * @typedef {object} OdysseyPlaceMention
 * @property {'place'} kind
 * @property {string} slug canonical place slug (e.g. "troy", "sparta", "pylos")
 * @property {string} label canonical English place label (e.g. "Troy", "Sparta", "Pylos")
 * @property {string} [quote] the Greek QUOTE body's text, when present (e.g. "Τροίῃ")
 * @property {string} book the Odyssey book string ("1"-"24")
 * @property {number} fromLine resolved starting line number
 * @property {number} toLine resolved ending line number
 * @property {string} [pleiadesUri]
 * @property {string} [externalUri]
 * @property {string[]} englishForms quote-aware English reading surface forms
 * @property {import('../../src/domain/corpus').Reference} reference
 * @property {string} annotationId
 */

/**
 * Parses one book's Recogito export archive (the inner
 * `urn-cts-greekLit-tlg0012.tlg002.perseus-grc2-<book>.zip`) into raw PERSON entity mentions --
 * one per annotation carrying a PERSON body, in document order. An annotation whose PERSON body
 * has no TAG sibling carrying a usable `value` is skipped and recorded in `warnings` rather than
 * fabricating a name (spec 4: never invent facts the installed data does not support).
 *
 * @param {Buffer} bookZipBytes
 * @param {number|string} bookNumber the Odyssey book this archive covers (1-24)
 * @returns {{ entities: OdysseyEntityMention[], warnings: string[] }}
 */
export function parseBookEntities(bookZipBytes, bookNumber) {
  const { entities, warnings } = extractBookEntitiesAndPlaces(bookZipBytes, bookNumber)
  return { entities, warnings }
}

/**
 * Parses one book's Recogito export archive into resolved PLACE mentions (excluding annotations
 * already claimed by a resolvable PERSON body).
 *
 * @param {Buffer} bookZipBytes
 * @param {number|string} bookNumber
 * @returns {{ places: OdysseyPlaceMention[], warnings: string[] }}
 */
export function parseBookPlaces(bookZipBytes, bookNumber) {
  const { places, warnings } = extractBookEntitiesAndPlaces(bookZipBytes, bookNumber)
  return { places, warnings }
}

// Lowercase, ASCII-safe identifier fragment for a person name (the installed corpus's TAG values
// are all single-token ASCII names, e.g. "Odysseus"/"HadesUnderworld", so this rarely does more
// than lowercase -- but it is defensive against any future name carrying spaces/punctuation).
function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function referenceKey(reference) {
  return `${reference.start}|${reference.end}`
}

function sortedBookEntries(ancientGeographiesZipBytes) {
  const entries = listZipEntries(ancientGeographiesZipBytes)
  return entries
    .map((entry) => ({ entry, match: entry.name.match(BOOK_ENTRY_PATTERN) }))
    .filter(({ match }) => match)
    .map(({ entry, match }) => ({ entry, bookNumber: Number(match[1]) }))
    .sort((left, right) => left.bookNumber - right.bookNumber)
}

function sortCorpusRefs(refsMap) {
  return Array.from(refsMap.values()).sort((left, right) => {
    const leftKey = addressSortKey(left.start) ?? [0, 0]
    const rightKey = addressSortKey(right.start) ?? [0, 0]
    return leftKey[0] - rightKey[0] || leftKey[1] - rightKey[1]
  })
}

function recordLineAttestation(readingIndex, bookId, fromLine, toLine, attestation) {
  let bookMap = readingIndex.get(bookId)
  if (!bookMap) {
    bookMap = new Map()
    readingIndex.set(bookId, bookMap)
  }
  const start = Math.min(fromLine, toLine)
  const end = Math.max(fromLine, toLine)
  for (let line = start; line <= end; line += 1) {
    let byKey = bookMap.get(line)
    if (!byKey) {
      byKey = new Map()
      bookMap.set(line, byKey)
    }
    let existing = byKey.get(attestation.key)
    if (!existing) {
      existing = {
        key: attestation.key,
        kind: attestation.kind,
        label: attestation.label,
        grcForms: new Set(),
        engForms: new Set(),
      }
      byKey.set(attestation.key, existing)
    }
    for (const form of attestation.grcForms) if (form) existing.grcForms.add(form)
    for (const form of attestation.engForms) if (form) existing.engForms.add(form)
  }
}

function finalizeReadingIndex(rawReadingIndex, labelsByNodeId) {
  const finalized = new Map()
  for (const [bookId, bookMap] of rawReadingIndex) {
    const finalizedBook = new Map()
    for (const [line, byKey] of bookMap) {
      const entries = []
      for (const record of byKey.values()) {
        entries.push({
          key: record.key,
          kind: record.kind,
          label: labelsByNodeId.get(record.key) ?? record.label,
          grcForms: [...record.grcForms],
          engForms: [...record.engForms],
        })
      }
      finalizedBook.set(line, entries)
    }
    finalized.set(bookId, finalizedBook)
  }
  return finalized
}

/**
 * Single-pass parser across all 24 per-book archives inside `ancient-geographies.zip`, yielding:
 *   - `personNodes`: the 216 distinct person GraphNodes (identical to `parseAllBookEntities().nodes`)
 *   - `placeNodes`: canonical `odyssey:place:<slug>` GraphNodes for all attested Odyssey places
 *   - `readingIndex`: `Map<bookId, Map<lineNumber, Array<{ key, kind, label, grcForms, engForms }>>>`
 *     indexing every exact line-anchored Greek quote and English reading form for both people and
 *     places, powering `odysseyReadingEntityEntries` in `server/graph/odyssey-graph.mjs`.
 *
 * @param {Buffer} ancientGeographiesZipBytes
 */
export function parseAllBookOdysseyCorpus(ancientGeographiesZipBytes) {
  const bookEntries = sortedBookEntries(ancientGeographiesZipBytes)

  const byPerson = new Map()
  const byPlace = new Map()
  const rawReadingIndex = new Map()
  const warnings = []
  let mentionCount = 0
  let placeMentionCount = 0

  for (const { entry, bookNumber } of bookEntries) {
    let entities
    let places
    try {
      const bookBytes = readZipEntry(ancientGeographiesZipBytes, entry)
      const parsed = extractBookEntitiesAndPlaces(bookBytes, bookNumber)
      entities = parsed.entities
      places = parsed.places
      appendAll(warnings, parsed.warnings)
    } catch (error) {
      warnings.push(`Book ${bookNumber}: skipped entirely (${error instanceof Error ? error.message : String(error)}).`)
      continue
    }

    for (const mention of entities) {
      mentionCount += 1
      const normalizedKey = mention.label.trim().toLowerCase()
      const slug = slugify(normalizedKey) || Buffer.from(normalizedKey, 'utf8').toString('hex').slice(0, 24)
      const nodeId = `odyssey:person:${slug}`
      let record = byPerson.get(normalizedKey)
      if (!record) {
        record = { nodeId, labelCounts: new Map(), uriCounts: new Map(), refs: new Map(), mentionCount: 0 }
        byPerson.set(normalizedKey, record)
      }
      record.mentionCount += 1
      record.labelCounts.set(mention.label, (record.labelCounts.get(mention.label) ?? 0) + 1)
      if (mention.externalUri) record.uriCounts.set(mention.externalUri, (record.uriCounts.get(mention.externalUri) ?? 0) + 1)
      const key = referenceKey(mention.reference)
      if (!record.refs.has(key)) record.refs.set(key, mention.reference)

      recordLineAttestation(rawReadingIndex, mention.book, mention.fromLine, mention.toLine, {
        key: nodeId,
        kind: 'person',
        label: mention.label,
        grcForms: expandGreekQuoteForms(mention.quote),
        engForms: englishFormsForOdysseyPerson(mention.label, mention.quote),
      })
    }

    for (const mention of places) {
      placeMentionCount += 1
      const nodeId = `odyssey:place:${mention.slug}`
      let record = byPlace.get(mention.slug)
      if (!record) {
        record = {
          nodeId,
          slug: mention.slug,
          label: mention.label,
          pleiadesUris: new Set(),
          externalUris: new Set(),
          refs: new Map(),
          mentionCount: 0,
        }
        byPlace.set(mention.slug, record)
      }
      record.mentionCount += 1
      if (mention.pleiadesUri) record.pleiadesUris.add(mention.pleiadesUri)
      if (mention.externalUri) record.externalUris.add(mention.externalUri)
      const key = referenceKey(mention.reference)
      if (!record.refs.has(key)) record.refs.set(key, mention.reference)

      recordLineAttestation(rawReadingIndex, mention.book, mention.fromLine, mention.toLine, {
        key: nodeId,
        kind: 'place',
        label: mention.label,
        grcForms: expandGreekQuoteForms(mention.quote),
        engForms: mention.englishForms,
      })
    }
  }

  const labelsByNodeId = new Map()
  const personNodes = []
  for (const record of byPerson.values()) {
    const label = majority(record.labelCounts)
    const externalUri = record.uriCounts.size > 0 ? majority(record.uriCounts) : undefined
    const corpusRefs = sortCorpusRefs(record.refs)

    const provenance = [RECOGITO_PROVENANCE]
    if (externalUri) provenance.push({ id: 'wikipedia', label: 'Wikipedia', kind: 'identity link', url: externalUri })

    labelsByNodeId.set(record.nodeId, label)
    personNodes.push({
      id: record.nodeId,
      kind: 'person',
      label,
      corpusId,
      corpusRefs,
      groupIds: [],
      provenance,
      alternatives: [],
      __mentionCount: record.mentionCount,
    })
  }
  personNodes.sort((left, right) => right.__mentionCount - left.__mentionCount || left.label.localeCompare(right.label))
  for (const node of personNodes) delete node.__mentionCount

  const placeNodes = []
  for (const record of byPlace.values()) {
    const corpusRefs = sortCorpusRefs(record.refs)
    const provenance = [RECOGITO_PROVENANCE]
    for (const uri of record.pleiadesUris) {
      provenance.push({ id: 'pleiades', label: 'Pleiades', kind: 'gazetteer', url: uri, rights: 'CC BY' })
    }
    for (const uri of record.externalUris) {
      const host = hostOf(uri)
      const gazetteerLabel = host === 'sws.geonames.org' ? 'GeoNames' : host === 'geo-kima.org' ? 'Geo-KIMA' : 'Gazetteer'
      provenance.push({ id: host ?? 'gazetteer', label: gazetteerLabel, kind: 'gazetteer', url: uri })
    }

    labelsByNodeId.set(record.nodeId, record.label)
    placeNodes.push({
      id: record.nodeId,
      kind: 'place',
      label: record.label,
      corpusId,
      corpusRefs,
      groupIds: [],
      provenance,
      alternatives: [],
      __mentionCount: record.mentionCount,
    })
  }
  placeNodes.sort((left, right) => right.__mentionCount - left.__mentionCount || left.label.localeCompare(right.label))
  for (const node of placeNodes) delete node.__mentionCount

  const readingIndex = finalizeReadingIndex(rawReadingIndex, labelsByNodeId)

  return {
    personNodes,
    placeNodes,
    readingIndex,
    mentionCount,
    distinctCount: personNodes.length,
    placeMentionCount,
    placeDistinctCount: placeNodes.length,
    warnings,
  }
}

/**
 * Parses every one of the 24 per-book archives inside the installed `ancient-geographies.zip`
 * asset and aggregates raw PERSON mentions into one GraphNode (src/domain/graph.ts) per distinct
 * person name (case-normalized -- see this module's header comment for the dedup decision).
 *
 * @param {Buffer} ancientGeographiesZipBytes
 * @returns {{ nodes: Array<import('../../src/domain/graph').GraphNode>, mentionCount: number, distinctCount: number, warnings: string[] }}
 */
export function parseAllBookEntities(ancientGeographiesZipBytes) {
  const parsed = parseAllBookOdysseyCorpus(ancientGeographiesZipBytes)
  return {
    nodes: parsed.personNodes,
    mentionCount: parsed.mentionCount,
    distinctCount: parsed.distinctCount,
    warnings: parsed.warnings,
  }
}

/**
 * Parses every one of the 24 per-book archives inside `ancient-geographies.zip` into canonical
 * Odyssey `kind: 'place'` GraphNodes.
 *
 * @param {Buffer} ancientGeographiesZipBytes
 * @returns {{ nodes: Array<import('../../src/domain/graph').GraphNode>, mentionCount: number, distinctCount: number, warnings: string[] }}
 */
export function parseAllBookPlaces(ancientGeographiesZipBytes) {
  const parsed = parseAllBookOdysseyCorpus(ancientGeographiesZipBytes)
  return {
    nodes: parsed.placeNodes,
    mentionCount: parsed.placeMentionCount,
    distinctCount: parsed.placeDistinctCount,
    warnings: parsed.warnings,
  }
}

// Returns the key with the highest count in a Map<string, number> (ties keep insertion order,
// i.e. the first-seen key -- Map iteration order is insertion order in JS).
function majority(counts) {
  let bestKey = null
  let bestCount = -1
  for (const [key, count] of counts) {
    if (count > bestCount) {
      bestKey = key
      bestCount = count
    }
  }
  return bestKey
}
