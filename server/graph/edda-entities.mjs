// Derives one Edda corpus's relationship-graph content from a parsed edition
// (server/corpus/edda.mjs): graph nodes for every apparatus name attested in the
// reading text, kinship edges PARSED from the apparatus's own identifying
// descriptions ("BALDER. Son of Odin and Frigg" -> Balder child-of Odin, child-of
// Frigg), and category groups (Gods, Giants, Dwarfs, Valkyries) whose memberships come
// from the same descriptions. Nothing is invented: every node cites the passages the
// matching derived, every edge cites the apparatus entry it was read from, and an
// endpoint that does not resolve to exactly one attested entity is dropped with a
// warning rather than guessed at (the same policy as corpus-graph.mjs
// resolveAuthoredClaims).

import { foldEddaName } from '../corpus/edda.mjs'
import { familyOf, isSymmetric, labelOf } from './relationship-kinds.mjs'

// description opening -> kinship kind, applied to the description's first clause.
// `kind` is the edge FROM this entity TO the named endpoint(s).
const KINSHIP_PATTERNS = [
  { re: /^(?:the |a |an )?(?:eldest |youngest |second )?son of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and | and of )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'child-of' },
  { re: /^(?:the |a |an )?daughter of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and | and of )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'child-of' },
  { re: /^(?:the |a |an )?wife of ([A-ZÆÖ][\p{L}’'-]*)/iu, kind: 'partner-of' },
  { re: /^(?:the |a |an )?husband of ([A-ZÆÖ][\p{L}’'-]*)/iu, kind: 'partner-of' },
  { re: /^(?:the |a |an )?brother of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'sibling-of' },
  { re: /^(?:the |a |an )?sister of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'sibling-of' },
  { re: /^(?:the |a |an )?mother of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'parent-of' },
  { re: /^(?:the |a |an )?father of ([A-ZÆÖ][\p{L}’'-]*)(?:(?:,? and )([A-ZÆÖ][\p{L}’'-]*))?/iu, kind: 'parent-of' },
]

// person corpusCategory -> curated category-group identity. Only categories the
// apparatus actually classifies produce a group.
const CATEGORY_GROUPS = [
  { category: 'deity', slug: 'gods', label: 'Gods' },
  { category: 'giant', slug: 'giants', label: 'Giants' },
  { category: 'dwarf', slug: 'dwarfs', label: 'Dwarfs' },
  { category: 'valkyrie', slug: 'valkyries', label: 'Valkyries' },
]

/**
 * @param {object} parsed parsePoeticEdda/parseProseEdda output
 * @param {object} options
 * @param {string} options.corpusId
 * @param {string} options.editionId
 * @param {(book: string, unit: string) => string} options.unitAddress
 * @param {(book: string, unit: string) => string} options.unitDisplayAddress
 * @param {{ id: string, label: string, kind: string }} options.source apparatus provenance
 */
export function deriveEddaGraph(parsed, { corpusId, editionId, unitAddress, unitDisplayAddress, source }) {
  const warnings = []
  const nodes = []
  const byFolded = new Map()

  for (const entity of parsed.entities) {
    if (entity.ambiguous || (entity.attestations?.length ?? 0) === 0) continue
    const corpusRefs = entity.attestations.map((attestation) => {
      const address = unitAddress(attestation.book, attestation.unit)
      return {
        corpusId,
        editionId,
        start: address,
        end: address,
        displayAddress: unitDisplayAddress(attestation.book, attestation.unit),
      }
    })
    const node = {
      id: `${corpusId}:${entity.kind}:${entity.key}`,
      kind: entity.kind,
      label: entity.label,
      corpusId,
      corpusRefs,
      groupIds: [],
      provenance: [source],
      alternatives: [],
    }
    if (entity.corpusCategory) node.corpusCategory = entity.corpusCategory
    if (entity.description) node.summary = entity.description
    nodes.push(node)
    byFolded.set(foldEddaName(entity.label), { node, entity })
  }

  // ---- kinship edges parsed from the apparatus descriptions --------------------------------
  const edges = []
  const seenEdges = new Set()
  for (const { node, entity } of byFolded.values()) {
    const description = entity.description ?? ''
    for (const { re, kind } of KINSHIP_PATTERNS) {
      const match = description.match(re)
      if (!match) continue
      for (const endpointName of [match[1], match[2]].filter(Boolean)) {
        const endpoint = byFolded.get(foldEddaName(endpointName))
        if (!endpoint) {
          warnings.push(`Dropped ${node.label} ${kind} ${endpointName}: the apparatus name does not resolve to an attested entity.`)
          continue
        }
        if (endpoint.node.id === node.id) continue
        const id = `${corpusId}:kin:${entity.key}:${kind}:${endpoint.entity.key}`
        const mirrorId = `${corpusId}:kin:${endpoint.entity.key}:${kind}:${entity.key}`
        if (seenEdges.has(id) || (isSymmetric(kind) && seenEdges.has(mirrorId))) continue
        seenEdges.add(id)
        edges.push({
          id,
          from: node.id,
          to: endpoint.node.id,
          family: familyOf(kind),
          kind,
          symmetric: isSymmetric(kind),
          label: labelOf(kind),
          evidence: [{ citation: `${source.label}: “${entity.label}. ${description}.”`, source }],
          confidence: 'high',
          status: 'asserted',
          sourceNote: `Read from the edition’s own ${source.label}.`,
        })
      }
      break // first matching clause only: the head of the description is the identity
    }
  }

  // ---- category groups + memberships from the same descriptions ----------------------------
  const groups = []
  for (const { category, slug, label } of CATEGORY_GROUPS) {
    const members = nodes.filter((node) => node.kind === 'person' && node.corpusCategory === category)
    if (members.length === 0) continue
    const groupId = `${corpusId}:group:${slug}`
    groups.push({ id: groupId, corpusId, label, corpusCategory: category, evidence: [{ citation: `${source.label} classifications`, source }], note: `Named in the edition’s ${source.label} as ${category === 'deity' ? 'gods and goddesses' : `${label.toLowerCase()}`}.` })
    for (const member of members) {
      const memberKey = member.id.split(':').pop()
      edges.push({
        id: `${corpusId}:member:${memberKey}:${slug}`,
        from: member.id,
        to: groupId,
        family: familyOf('member-of'),
        kind: 'member-of',
        symmetric: false,
        label: labelOf('member-of'),
        evidence: [{ citation: `${source.label}: “${member.label}. ${member.summary ?? ''}”`, source }],
        confidence: 'high',
        status: 'asserted',
        sourceNote: `Read from the edition’s own ${source.label}.`,
      })
    }
  }

  return { nodes, edges, groups, warnings }
}
