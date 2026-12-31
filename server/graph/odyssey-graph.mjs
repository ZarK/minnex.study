// The Odyssey's relationship-graph builder: parses the installed Recogito annotation asset
// through the pure parser (odyssey-entities.mjs) for both person and place entities plus
// line-anchored reading forms, then layers curated claims and derived co-mention edges on top.
// Declared as the Odyssey's `graph.build` hook in server/corpus/corpus-registry.mjs;
// graph-service.mjs only memoizes and queries what this returns.

import * as odysseyAdapter from '../corpus/odyssey-adapter.mjs'
import { ODYSSEY_PERSON_ENGLISH_VARIANTS, parseAllBookOdysseyCorpus } from './odyssey-entities.mjs'
import { ODYSSEY_RELATIONSHIP_CLAIMS, ODYSSEY_RELATIONSHIP_GROUPS } from './odyssey-relationship-claims.mjs'
import { appendAll } from '../array-safe.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, linkMembershipsToGroups, normalizeEntityLabel, resolveAuthoredClaims, sortEntityReferences, upsertGroupNode } from './corpus-graph.mjs'

// Additional unambiguous place spelling aliases for Perseus XML `<placeName>` label joins
// (e.g. Murray/Butler `Ilium`/`Ilios` -> `odyssey:place:troy`, `Pylus` -> `odyssey:place:pylos`).
const ODYSSEY_PLACE_LABEL_ALIASES = Object.freeze({
  troy: ['Ilium', 'Ilios'],
  pylos: ['Pylus'],
  gortyn: ['Gortyna', 'Gortys'],
  sunium: ['Sounion', 'Sunion'],
  cnossus: ['Cnossos', 'Knossos'],
  cythera: ['Cytherea'],
  ephyra: ['Ephyre'],
  ogygia: ['Ogygie'],
  ortygia: ['Ortygie'],
  scheria: ['Scherie'],
  thrinacia: ['Thrinacie'],
  alpheus: ['Alpheius'],
  malea: ['Maleia'],
  parnassus: ['Parnassos'],
  zacynthus: ['Zacynthos'],
  dulichium: ['Dulichion'],
  orchomenus: ['Orchomenos'],
  ismarus: ['Ismaros'],
  erymanthus: ['Erymanthos'],
  geraestus: ['Geraestos'],
  phaestus: ['Phaestos'],
  tenedos: ['Tenedus'],
  pharos: ['Pharus'],
  delos: ['Delus'],
  lemnos: ['Lemnus'],
  lesbos: ['Lesbus'],
  iolcus: ['Iolcos'],
  scyros: ['Scyrus', 'Skyros'],
  amnisus: ['Amnisos'],
  paphos: ['Paphus'],
  temesa: ['Temese'],
  taphos: ['Taphus'],
  egypt: ['Aegyptus'],
  ethiopia: ['Aethiopia'],
  hellas: ['Greece'],
  pytho: ['Delphi'],
})

function buildOdysseyNormalizedLabelIndex(nodes) {
  const index = buildNormalizedLabelIndex(nodes)
  // Collect all canonical labels (including ambiguous ones) so aliases never override or collide
  // with any node's own label.
  const canonicalTaken = new Set()
  for (const node of nodes) {
    const norm = normalizeEntityLabel(node.label)
    if (norm) canonicalTaken.add(norm)
  }

  const aliasCandidates = new Map()
  const recordAlias = (alias, nodeId) => {
    const norm = normalizeEntityLabel(alias)
    if (!norm || canonicalTaken.has(norm)) return
    let ids = aliasCandidates.get(norm)
    if (!ids) { ids = new Set(); aliasCandidates.set(norm, ids) }
    ids.add(nodeId)
  }

  for (const node of nodes) {
    if (node.kind === 'person') {
      const variants = ODYSSEY_PERSON_ENGLISH_VARIANTS[node.label.trim().toLowerCase()] ?? []
      for (const variant of variants) recordAlias(variant, node.id)
    } else if (node.kind === 'place') {
      const slug = node.id.startsWith('odyssey:place:') ? node.id.slice('odyssey:place:'.length) : ''
      const aliases = ODYSSEY_PLACE_LABEL_ALIASES[slug] ?? []
      for (const alias of aliases) recordAlias(alias, node.id)
    }
  }

  for (const [norm, ids] of aliasCandidates) {
    if (ids.size === 1) index.set(norm, [...ids][0])
  }
  return index
}

function normalizeOdysseyLanguage(language) {
  const raw = String(language ?? '').trim().toLowerCase()
  if (raw === 'grc' || raw.endsWith('.perseus-grc2') || raw.includes('grc')) return 'grc'
  return 'eng'
}

/**
 * Pure line-range entity lookup for Odyssey reading decoration. Given a built Odyssey graph
 * (from `buildOdysseyGraph`), a book number/string, an inclusive `[startLine, endLine]` span,
 * and a language (`'grc'` or `'eng'`, or a full Perseus edition URN), returns every Odyssey
 * person and place attested on lines `[startLine, endLine]` with its language-appropriate
 * surface forms (exact Recogito Greek `QUOTE` forms for `'grc'`; English `TAG` + Murray/Butler
 * spelling and Roman equivalents for `'eng'`). Returns `[]` honestly when `graph.readingIndex`
 * is absent (e.g. `odyssey-annotations` not installed) or no entity is attested in range.
 *
 * @param {object|null|undefined} graph
 * @param {string|number} book
 * @param {number} startLine
 * @param {number} [endLine]
 * @param {string} [language]
 * @returns {Array<{ key: string, label: string, kind: 'person'|'place', forms: string[] }>}
 */
export function odysseyReadingEntityEntries(graph, book, startLine, endLine = startLine, language = 'eng') {
  const readingIndex = graph?.readingIndex
  if (!(readingIndex instanceof Map)) return []
  const bookMap = readingIndex.get(String(book))
  if (!(bookMap instanceof Map)) return []

  const from = Math.trunc(Number(startLine))
  const to = Math.trunc(Number(endLine ?? startLine))
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from) return []

  const isGreek = normalizeOdysseyLanguage(language) === 'grc'
  const merged = new Map()

  for (let line = from; line <= to; line += 1) {
    const attested = bookMap.get(line)
    if (!attested) continue
    for (const item of attested) {
      const candidateForms = isGreek ? item.grcForms : item.engForms
      if (!Array.isArray(candidateForms) || candidateForms.length === 0) continue
      let entry = merged.get(item.key)
      if (!entry) {
        entry = { key: item.key, label: item.label, kind: item.kind, forms: new Set() }
        merged.set(item.key, entry)
      }
      for (const form of candidateForms) {
        if (form) entry.forms.add(form)
      }
    }
  }

  const results = []
  for (const entry of merged.values()) {
    if (entry.forms.size === 0) continue
    results.push({
      key: entry.key,
      label: entry.label,
      kind: entry.kind,
      forms: [...entry.forms],
    })
  }
  return results
}

export async function buildOdysseyGraph(resourceStore) {
  const { bytes } = await resourceStore.readInstalledAsset('odyssey-annotations', 'annotations')
  const parsed = parseAllBookOdysseyCorpus(bytes)
  const nodes = [...parsed.personNodes, ...parsed.placeNodes]
  sortEntityReferences(nodes, odysseyAdapter)
  const edges = []
  const groups = []
  const memberships = []
  for (const group of ODYSSEY_RELATIONSHIP_GROUPS) upsertGroupNode(nodes, groups, group)
  const authored = resolveAuthoredClaims(ODYSSEY_RELATIONSHIP_CLAIMS, nodes, groups)
  appendAll(edges, authored.edges)
  linkMembershipsToGroups(authored.edges, groups, nodes, memberships)
  // Same-line co-attestation (a Recogito annotation span expands to its cited lines): most
  // Odyssey figures and places have no curated claim, and without this every one of them
  // opened as a relationship-less singleton (Achilles shares lines with Odysseus, Peleus, and
  // Ajax in the installed data -- real connections the graph must show).
  appendAll(edges, deriveCoMentionEdges(nodes, edges))
  // issue #19: normalized node label -> node id, for corpus-service's Perseus-TEI-key-to-graph
  // reconciliation join (odyssey-adapter's raw <placeName>/<term> `key` never IS a graph node id).
  const normalizedLabelIndex = buildOdysseyNormalizedLabelIndex(nodes)
  return {
    nodes,
    edges,
    groups,
    memberships,
    events: [],
    warnings: [...(parsed.warnings ?? []), ...authored.warnings],
    normalizedLabelIndex,
    readingIndex: parsed.readingIndex,
  }
}
