// The people, places, events and groups of a Work that has a name pack, as the graph carries them: each
// name a node with every paragraph that prints it, connected only by being named together. No kinship,
// service or allegiance is asserted: the text is not read for relations. The pack is read with the
// installed edition, so a Work that is not installed has no graph.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { historicalLiteratureAdapter } from '../corpus/historical-literature-adapter.mjs'
import { normalizeCanonicalEntityId } from '../corpus/entity-ids.mjs'
import { readWorkEdition, workEdition } from '../corpus/three-musketeers-edition.mjs'
import { NAME_PACK_SOURCE, namePackAssetOf } from '../corpus/work-names.mjs'
import { findResourceDefinition } from '../resource-catalog.mjs'
import { buildNormalizedLabelIndex, deriveCoMentionEdges, sortEntityReferences } from './corpus-graph.mjs'
import { deriveThreeMusketeersNodes } from './three-musketeers-graph.mjs'

/** The graph of a Work with no names to show: no nodes, no edges. */
export function emptyGeneratedWorkGraph(workId) {
  return { workId, nodes: [], edges: [], groups: [], memberships: [], events: [], warnings: [], normalizedLabelIndex: buildNormalizedLabelIndex([]) }
}

// A book's graph is rebuilt from its installed edition and its name pack every time the app starts, which takes
// seconds for a long book. The finished graph is kept in the app's index folder, named by what it was made from
// (the pack, the installed edition's version and this schema), so a new pack or a re-install makes it again.
// The folder is optional: without one the graph is simply built each time.
const GRAPH_SCHEMA = 2
let cacheFolder = null

/** Where finished work graphs are kept (the app's index folder); null keeps none. */
export function useWorkGraphFolder(folder) {
  cacheFolder = folder
}

function cachedGraphFile(workId, fingerprint) {
  return join(cacheFolder, `${workId}-${fingerprint.slice(0, 16)}.json`)
}

export function readCachedGraph(workId, fingerprint) {
  try {
    const stored = JSON.parse(readFileSync(cachedGraphFile(workId, fingerprint), 'utf8'))
    if (stored.schema !== GRAPH_SCHEMA || stored.fingerprint !== fingerprint || stored.graph?.workId !== workId) return null
    const graph = stored.graph
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.normalizedLabelIndex)) return null
    return { ...graph, normalizedLabelIndex: new Map(graph.normalizedLabelIndex) }
  } catch {
    return null
  }
}

export function keepGraph(workId, fingerprint, graph) {
  try {
    mkdirSync(cacheFolder, { recursive: true })
    const file = cachedGraphFile(workId, fingerprint)
    // Written beside and renamed over, so a graph that is half written is never read.
    const partial = `${file}.${process.pid}.tmp`
    writeFileSync(partial, JSON.stringify({ schema: GRAPH_SCHEMA, fingerprint, graph: { ...graph, normalizedLabelIndex: [...graph.normalizedLabelIndex] } }))
    renameSync(partial, file)
  } catch {
    // A graph that cannot be kept is built again next time.
  }
}

// The installed version names the edition and its pack; the pack's pinned checksum is added so a new pack
// of the same text is never read from a graph kept for the old one.
async function fingerprintOf(resourceStore, workId) {
  const edition = workEdition(workId)
  const manifest = edition ? await resourceStore.readActiveManifest(edition.resourceId).catch(() => null) : null
  const names = edition ? namePackAssetOf(findResourceDefinition(edition.resourceId)) : null
  if (!manifest || !names) return null
  return createHash('sha256').update(JSON.stringify([GRAPH_SCHEMA, workId, manifest.sourceVersion, manifest.id ?? null, names.sha256])).digest('hex')
}

export function buildGeneratedWorkGraph(workId) {
  return async (resourceStore) => {
    const fingerprint = cacheFolder ? await fingerprintOf(resourceStore, workId) : null
    const kept = fingerprint ? readCachedGraph(workId, fingerprint) : null
    if (kept) return kept
    const graph = await buildWorkGraph(workId, resourceStore)
    if (fingerprint) keepGraph(workId, fingerprint, graph)
    return graph
  }
}

function referenceDomainLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./iu, '')
  } catch {
    return url
  }
}

function attachCanonicalMetadata(nodes, namePack) {
  if (!namePack) return nodes
  const metaByKey = new Map()
  for (const listName of ['people', 'places', 'events', 'groups']) {
    for (const claim of namePack[listName] ?? []) {
      if (!claim?.key) continue
      const canonicalId = normalizeCanonicalEntityId(claim.authorityId ?? claim.identityId ?? claim.qid)
      metaByKey.set(claim.key, {
        canonicalId,
        referenceUrl: typeof claim.referenceUrl === 'string' ? claim.referenceUrl : null,
      })
    }
  }
  for (const node of nodes) {
    const key = node.id.split(':').slice(2).join(':')
    const meta = metaByKey.get(key)
    if (!meta) continue
    if (meta.canonicalId) {
      const existing = Array.isArray(node.authorityIds) ? node.authorityIds : []
      if (!existing.includes(meta.canonicalId)) node.authorityIds = [...existing, meta.canonicalId]
    }
    if (meta.referenceUrl && !node.provenance.some((item) => item?.url === meta.referenceUrl)) {
      node.provenance = [
        ...node.provenance,
        { id: `reference:${key}`, label: referenceDomainLabel(meta.referenceUrl), kind: 'reference', url: meta.referenceUrl },
      ]
    }
  }
  return nodes
}

async function buildWorkGraph(workId, resourceStore) {
  const { parsed, edition } = await readWorkEdition(resourceStore, workId)
  // A pack holds the forms one edition prints; the reading marks nothing with it in another edition, and
  // carries no pack then.
  if (!parsed.namePack) return emptyGeneratedWorkGraph(workId)
  const nodes = attachCanonicalMetadata(
    deriveThreeMusketeersNodes(parsed, edition.id, { workId, reviewSource: NAME_PACK_SOURCE }),
    parsed.namePack,
  )
  sortEntityReferences(nodes, historicalLiteratureAdapter)
  return {
    workId,
    nodes,
    edges: deriveCoMentionEdges(nodes, []),
    groups: [],
    memberships: [],
    events: [],
    warnings: [],
    normalizedLabelIndex: buildNormalizedLabelIndex(nodes),
  }
}
