// The Bible's relationship-graph builder: streams the installed STEPBible TIPNR asset
// through the pure parser (tipnr.mjs), then layers curated claims and derived co-mention edges
// on top. Declared as the Bible's
// `graph.build` hook in server/corpus/corpus-registry.mjs; graph-service.mjs only memoizes
// and queries what this returns.

import { readTarGzipEntries } from '../archive.mjs'
import { parseOpenBibleNameAuthority, parseOpenBibleNameAuthorityByAddress } from '../atlas/bible-geography.mjs'
import * as bibleAdapter from '../corpus/bible-adapter.mjs'
import { releaseResourceCatalog } from '../resource-catalog.mjs'
import { parseTipnr } from './tipnr.mjs'
import { bibleNameForNodeId } from './bible-names.mjs'
import { BIBLE_RELATIONSHIP_CLAIMS, BIBLE_RELATIONSHIP_GROUPS } from './bible-relationship-claims.mjs'
import { appendAll } from '../array-safe.mjs'
import { deriveCoMentionEdges, emptyGraph, linkMembershipsToGroups, resolveAuthoredClaims, sortEntityReferences, upsertGroupNode } from './corpus-graph.mjs'
import {
  buildInstalledBibleDeuterocanonSemantics,
  mergeBibleDeuterocanonLayer,
} from './bible-deuterocanon-semantics.mjs'

const TIPNR_MEMBER_MATCH = /Proper Nouns\/TIPNR.*\.txt$/
const OPENBIBLE_ANCIENT_MEMBER_MATCH = /\/data\/ancient\.jsonl$/

// A three-segment OSIS body is a VERSE-level address; anything coarser (chapter, book) is
// not. The registry's `graph.exactAddressEntries` hook uses this so a looked-up verse
// answers from the verse-exact attestation index (see graph-service's scope queries).
export const BIBLE_VERSE_ADDRESS_RE = /^bible:osis:[A-Z0-9]{2,4}\.\d+\.\d+$/

const ISRAEL_NODE_ID = 'bible:tipnr:Israel@Gen.25.26-Rev'

export const BIBLE_COLLECTIVE_EDITION_IDS = Object.freeze([
  'web-updated',
  'american-standard',
  'ebible-eng-kjv',
  'ebible-engdra',
])

// TIPNR records several genuine group senses inside a person/place record. Keep those readings
// as their own group nodes so a plural people-name never inherits an ancestor's personal era or a
// homeland's place kind. The identifiers and labels are reviewed; the verse coverage and base
// forms still come from TIPNR's own `Group` sub-records (plus the one explicitly listed
// children-of-Israel phrase used by every installed edition at Deuteronomy 10:6).
export const BIBLE_COLLECTIVE_SENSES = Object.freeze([
  Object.freeze({
    parentId: ISRAEL_NODE_ID,
    id: 'bible:tipnr-collective:people-of-israel',
    label: 'People of Israel',
    // These are complete collective expressions, never the bare name “Israel”. When TIPNR
    // attests the exact Israel identity at a verse, they are safe translation-side candidates:
    // the complete phrase wins overlap matching while a standalone Israel remains Jacob.
    identityForms: Object.freeze(['Israel']),
    forms: Object.freeze([
      'Israelite',
      'Israelites',
      'Israelitess',
      'children of Israel',
      'sons of Israel',
      'people of Israel',
      'house of Israel',
      'Israels barn',
      'Israels børn',
      'Israels sønner',
      'Israels søner',
      'Israels-søner',
      'Israels-sønerne',
      'israelitter',
      'israelittene',
      'israelittane',
      'israelitarne',
    ]),
    installedForms: Object.freeze([
      'Israelites',
      'children of Israel',
      'sons of Israel',
      'people of Israel',
      'house of Israel',
      'Israels barn',
      'Israels børn',
      'Israels sønner',
      'Israels søner',
      'Israels-søner',
      'Israels-sønerne',
      'israelitter',
      'israelittene',
      'israelittane',
      'israelitarne',
    ]),
    local: Object.freeze([{ address: 'bible:osis:DEU.10.6', forms: Object.freeze(['children of Israel', 'Israels-sønerne', 'Israels søner', 'Israels barn']) }]),
  }),
  Object.freeze({
    parentId: 'bible:tipnr:Philistia@Gen.21.32-Zec',
    // This separate TIPNR row describes the Philistines people but is typed Male/Named. Its only
    // two refs are therefore reviewed here as group refs instead of creating a second identity.
    additionalParentIds: Object.freeze(['bible:tipnr:Philistine@Gen.10.14-1Ch']),
    id: 'bible:tipnr-collective:philistines',
    label: 'Philistines',
    forms: Object.freeze(['Philistine', 'Philistines', 'Filistarane', 'Filistrene', 'Filisterne']),
    installedForms: Object.freeze(['Philistines', 'Filistarane', 'Filistrene', 'Filisterne']),
    local: Object.freeze([]),
  }),
  Object.freeze({
    parentId: 'bible:tipnr:Levi@Gen.29.34-Rev',
    id: 'bible:tipnr-collective:levites',
    label: 'Levites',
    forms: Object.freeze(['Levite', 'Levites', 'Levitical', 'Levitarne', 'levittene', 'levittane']),
    installedForms: Object.freeze(['Levites', 'Levitarne', 'levittene', 'levittane']),
    local: Object.freeze([]),
  }),
  Object.freeze({
    parentId: 'bible:tipnr:Jesus@Isa.7.14-Rev',
    id: 'bible:tipnr-collective:christians',
    label: 'Christians',
    forms: Object.freeze(['Christian', 'Christians', 'kristne']),
    installedForms: Object.freeze(['Christians', 'kristne']),
    local: Object.freeze([]),
  }),
])

export async function buildBibleGraph(resourceStore) {
  // The optional complete editions extend the installed name index, but TIPNR remains its
  // identity authority. Installing an edition before that authority therefore leaves the graph
  // honestly empty instead of turning a readable Bible resource into a failed preparation.
  if (typeof resourceStore.readActiveManifest === 'function') {
    const evidence = await resourceStore.readActiveManifest('bible-evidence').catch(() => null)
    if (!evidence) return emptyGraph()
  }
  const [parsed, openBibleAuthority, installedCollectives] = await Promise.all([
    parseInstalledTipnr(resourceStore),
    parseInstalledOpenBibleAliases(resourceStore),
    readInstalledBibleCollectiveEditions(resourceStore, releaseResourceCatalog),
  ])
  const nodes = [...parsed.nodes]
  const edges = [...(parsed.edges ?? [])]
  const groups = [...(parsed.groups ?? [])]
  const memberships = [...(parsed.memberships ?? [])]
  // Attach reviewed canonical Wikidata authority IDs & brief biblical roles from
  // reviewed-sources/bible-names.json so shared biblical/historical figures (Saint Peter,
  // King David, Solomon, Augustus, Cyrus, Herod, etc.) connect bidirectionally with Lineage.
  for (const node of nodes) {
    if (node.kind !== 'person') continue
    const linked = bibleNameForNodeId(node.id)
    if (!linked) continue
    const canonical = `wikidata:${linked.wikidataId}`
    const existing = Array.isArray(node.authorityIds) ? node.authorityIds : []
    if (!existing.includes(canonical)) node.authorityIds = [...existing, canonical]
    if (linked.role && !node.role) node.role = linked.role
  }
  const collective = addBibleCollectiveSenses(nodes, groups, parsed.nameAttestationsByNodeId)
  const collectiveEditionLayer = buildBibleCollectiveEditionLayer(installedCollectives)
  addBibleCollectiveEditionReferences(nodes, collectiveEditionLayer.referencesByNodeId)
  // Curated groups (none yet for Bible -- TIPNR already marks tribes/nations) then authored edges.
  for (const group of BIBLE_RELATIONSHIP_GROUPS) upsertGroupNode(nodes, groups, group)
  const authored = resolveAuthoredClaims(BIBLE_RELATIONSHIP_CLAIMS, nodes, groups)
  appendAll(edges, authored.edges)
  linkMembershipsToGroups(authored.edges, groups, nodes, memberships)
  // Same-verse co-attestation, derived from every node's own installed corpusRefs (see
  // deriveCoMentionEdges): places, concepts, and people with no kinship/curated edge still open
  // into their real company instead of a dishonest singleton.
  appendAll(edges, deriveCoMentionEdges(nodes, edges))
  // issue #19: verse address -> attested-entity name forms, built once per parsed graph (the
  // whole built object is memoized by graph-service's #corpusGraph) so corpus-service's per-unit
  // in-text entity matching never re-walks the corpus -- see buildBibleEntityIndex's own comment.
  const nameFormsByNodeId = mergeNameForms(parsed.nameFormsByNodeId, openBibleAuthority.global)
  for (const node of nodes) {
    const aliases = safeFormsForNode(node.id, nameFormsByNodeId.get(node.id) ?? [], collective.divertedFormsByNodeId)
      .filter((form) => form !== node.label)
    if (aliases.length > 0) node.aliases = aliases
  }
  const exactOpenBibleForms = resolveAddressFormTargets(openBibleAuthority.byAddress, nodes)
  mergeAddressForms(exactOpenBibleForms, collective.formsByNodeIdAndAddress)
  const entityIndex = buildBibleEntityIndex(nodes, nameFormsByNodeId, {
    nameAttestationsByNodeId: parsed.nameAttestationsByNodeId,
    formsByNodeIdAndAddress: exactOpenBibleForms,
    divertedFormsByNodeId: collective.divertedFormsByNodeId,
  })
  addVerseLocalBibleForms(entityIndex, nodes)
  const nativeEntityIndex = buildBibleNativeEntityIndex(parsed.nativeAttestationsByNodeId)
  const baseGraph = {
    nodes,
    edges,
    groups,
    memberships,
    events: [],
    warnings: [...(parsed.warnings ?? []), ...authored.warnings],
    entityIndex,
    nativeEntityIndex,
    nativeFormsByNodeId: parsed.nativeFormsByNodeId ?? new Map(),
    collectiveEntityIndex: collectiveEditionLayer.entityIndex,
    editionNameEntityIndex: new Map(),
  }
  const deuterocanon = await buildInstalledBibleDeuterocanonSemantics(
    resourceStore,
    releaseResourceCatalog,
    baseGraph,
  )
  const graph = mergeBibleDeuterocanonLayer(baseGraph, deuterocanon)
  sortEntityReferences(graph.nodes, bibleAdapter, bibleAdapter.buildBookOrderIndex(releaseResourceCatalog))
  return graph
}

const BIBLE_FORM_WORD_CHARACTER_RE = /[\p{L}\p{N}\p{M}]/u

/** Exact, case-insensitive occurrences of an explicitly reviewed complete form. */
export function findReviewedBibleCollectiveOccurrences(text, forms) {
  const source = String(text ?? '')
  const folded = source.toLowerCase()
  const occurrences = []
  const seen = new Set()
  const reviewed = [...new Map((forms ?? []).map((form) => [String(form).toLowerCase(), String(form)])).keys()]
    .sort((left, right) => right.length - left.length)
  for (const wanted of reviewed) {
    if (!wanted) continue
    let from = 0
    while (from <= folded.length - wanted.length) {
      const start = folded.indexOf(wanted, from)
      if (start === -1) break
      const end = start + wanted.length
      const key = `${start}:${end}`
      if (
        !BIBLE_FORM_WORD_CHARACTER_RE.test(source[start - 1] ?? '')
        && !BIBLE_FORM_WORD_CHARACTER_RE.test(source[end] ?? '')
        && !seen.has(key)
      ) {
        seen.add(key)
        occurrences.push({ start, end, form: source.slice(start, end) })
      }
      from = start + 1
    }
  }
  return occurrences.sort((left, right) => left.start - right.start || right.end - left.end)
}

/** Pure edition/address layer built only from exact reviewed strings printed by installed texts. */
export function buildBibleCollectiveEditionLayer(installedEditions) {
  const entityIndex = new Map()
  const referencesByNodeId = new Map()

  const addOccurrence = (definition, descriptor, unit, occurrence) => {
    const entries = entityIndex.get(unit.address) ?? []
    let entry = entries.find((candidate) => candidate.key === definition.id)
    if (!entry) {
      entry = { key: definition.id, formsByEdition: new Map() }
      entries.push(entry)
      entityIndex.set(unit.address, entries)
    }
    const forms = entry.formsByEdition.get(descriptor.id) ?? []
    if (!forms.includes(occurrence.form)) forms.push(occurrence.form)
    entry.formsByEdition.set(descriptor.id, forms)

    const references = referencesByNodeId.get(definition.id) ?? new Map()
    const referenceKey = `${descriptor.id}\0${unit.address}`
    if (!references.has(referenceKey)) {
      references.set(referenceKey, {
        corpusId: 'bible',
        editionId: descriptor.id,
        start: unit.address,
        end: unit.address,
        displayAddress: unit.displayAddress,
      })
    }
    referencesByNodeId.set(definition.id, references)
  }

  for (const installed of installedEditions ?? []) {
    const descriptor = installed.descriptor
    if (!descriptor?.id || !BIBLE_COLLECTIVE_EDITION_IDS.includes(descriptor.id)) continue
    for (const unit of bibleAdapter.readAllUnits(installed.parsed ?? [])) {
      for (const definition of BIBLE_COLLECTIVE_SENSES) {
        for (const occurrence of findReviewedBibleCollectiveOccurrences(unit.text, definition.installedForms)) {
          addOccurrence(definition, descriptor, unit, occurrence)
        }
      }
    }
  }

  return {
    entityIndex,
    referencesByNodeId: new Map([...referencesByNodeId].map(([nodeId, references]) => [nodeId, [...references.values()]])),
  }
}

/** Adds only exact edition/address references to collective nodes already created from TIPNR. */
export function addBibleCollectiveEditionReferences(nodes, referencesByNodeId) {
  const nodesById = new Map((nodes ?? []).map((node) => [node.id, node]))
  for (const [nodeId, additions] of referencesByNodeId ?? []) {
    const node = nodesById.get(nodeId)
    if (!node) continue
    const references = new Map((node.corpusRefs ?? []).map((reference) => [
      `${reference.editionId ?? ''}\0${reference.start ?? ''}\0${reference.end ?? ''}`,
      reference,
    ]))
    for (const reference of additions ?? []) {
      references.set(`${reference.editionId ?? ''}\0${reference.start ?? ''}\0${reference.end ?? ''}`, reference)
    }
    node.corpusRefs = [...references.values()]
  }
  return nodes
}

/** Reads exactly the six reviewed editions when installed; an absent optional edition is skipped. */
export async function readInstalledBibleCollectiveEditions(resourceStore, catalog) {
  if (
    typeof resourceStore?.readActiveManifest !== 'function'
    || typeof resourceStore?.openVerifiedInstalledAsset !== 'function'
  ) return []
  const descriptors = new Map(bibleAdapter.editionsMetadata(catalog).map((descriptor) => [descriptor.id, descriptor]))
  const installed = []
  for (const editionId of BIBLE_COLLECTIVE_EDITION_IDS) {
    const descriptor = descriptors.get(editionId)
    if (!descriptor) continue
    const manifest = await resourceStore.readActiveManifest(descriptor.resourceId).catch(() => null)
    if (!manifest) continue
    const asset = await resourceStore.openVerifiedInstalledAsset(descriptor.resourceId, descriptor.assetId)
    try {
      installed.push({ descriptor, parsed: bibleAdapter.parseEdition(await asset.handle.readFile(), descriptor) })
    } finally {
      await asset.handle.close()
    }
  }
  return installed
}

/** Union used by corpus-level map/graph views; edition-specific reader forms stay separate. */
export function bibleExactAddressEntries(graph, address) {
  if (!BIBLE_VERSE_ADDRESS_RE.test(address)) return null
  const entriesByKey = new Map((graph?.entityIndex?.get(address) ?? []).map((entry) => [entry.key, entry]))
  for (const entry of graph?.collectiveEntityIndex?.get(address) ?? []) {
    if (!entriesByKey.has(entry.key)) entriesByKey.set(entry.key, { key: entry.key, forms: [] })
  }
  return [...entriesByKey.values()]
}

// A handful of public-domain translations print established historical spellings which are
// not present in either TIPNR or OpenBible's translation-name table.  They are accepted only at
// the exact verse where the shared authority already attests the identity; they never become a
// corpus-wide fuzzy rule.  This preserves the literal displayed spelling while keeping every
// language on the same stable person/place identity.
export const BIBLE_VERSE_LOCAL_FORMS = Object.freeze([
  Object.freeze({
    address: 'bible:osis:GEN.14.18',
    nodeId: 'bible:tipnr:LORD@Gen.1.1-Rev',
    forms: Object.freeze(['Gud den Høgste', 'den høieste Gud', 'the most high God']),
  }),
  Object.freeze({
    address: 'bible:osis:EXO.6.23',
    nodeId: 'bible:tipnr:Elisheba@Exo.6.23',
    forms: Object.freeze(['Elizabeth']),
  }),
  Object.freeze({
    address: 'bible:osis:EXO.6.23',
    nodeId: 'bible:tipnr:Nahshon@Exo.6.23-Luk',
    forms: Object.freeze(['Naashon', 'Nahason']),
  }),
  Object.freeze({
    address: 'bible:osis:EXO.6.23',
    nodeId: 'bible:tipnr:Abihu@Exo.6.23-1Ch',
    forms: Object.freeze(['Abiu']),
  }),
  Object.freeze({
    address: 'bible:osis:DEU.10.6',
    nodeId: 'bible:tipnr:Bene-jaakan@Num.33.31-Deu',
    forms: Object.freeze(['Bene-Jaakan', 'Bene Jaakan', 'Beroth', 'Jacan']),
  }),
  Object.freeze({
    address: 'bible:osis:DEU.10.7',
    nodeId: 'bible:tipnr:Hor-haggidgad@Num.33.32-Deu',
    forms: Object.freeze(['Gadgad']),
  }),
  Object.freeze({
    address: 'bible:osis:DEU.10.7',
    nodeId: 'bible:tipnr:Jotbathah@Num.33.33-Deu',
    forms: Object.freeze(['Jetebatha']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:Achor_Valley@Jos.7.24-Hos',
    forms: Object.freeze(['Akordalen', 'Akor-dalen']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:Gilgal@Deu.11.30-Mic',
    forms: Object.freeze(['steinkrinsen', 'Galgal']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:Adummim@Jos.15.7-',
    forms: Object.freeze(['Adummimkleivi', 'Adommin']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:En-shemesh@Jos.15.7-',
    forms: Object.freeze(['En-Semeskjelda', 'fountain of the sun']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:Debir@Jos.15.7',
    forms: Object.freeze(['Debara']),
  }),
  Object.freeze({
    address: 'bible:osis:JOS.15.7',
    nodeId: 'bible:tipnr:En-rogel@Jos.15.7-1Ki',
    forms: Object.freeze(['fountain Rogel']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Zechariah@Neh.8.4',
    forms: Object.freeze(['Zakarja', 'Sakarja', 'Zacharia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Ezra@Ezr.7.1-Neh',
    forms: Object.freeze(['Esdras']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Mattithiah@Neh.8.4',
    forms: Object.freeze(['Mathathias']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Shema@Neh.8.4',
    forms: Object.freeze(['Semeia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Anaiah@Neh.8.4',
    forms: Object.freeze(['Ania']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Hilkiah@Neh.8.4',
    forms: Object.freeze(['Helcia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Maaseiah@Neh.8.4',
    forms: Object.freeze(['Maasia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Pedaiah@Neh.8.4',
    forms: Object.freeze(['Phadaia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Malchijah@Neh.8.4',
    forms: Object.freeze(['Melchia']),
  }),
  Object.freeze({
    address: 'bible:osis:NEH.8.4',
    nodeId: 'bible:tipnr:Meshullam@Neh.8.4',
    forms: Object.freeze(['Mosollam']),
  }),
  Object.freeze({
    address: 'bible:osis:ACT.13.1',
    nodeId: 'bible:tipnr:Antioch@Act.6.5-Gal',
    forms: Object.freeze(['Antiokia']),
  }),
  Object.freeze({
    address: 'bible:osis:ACT.13.1',
    nodeId: 'bible:tipnr:Herod@Mat.14.1-Act',
    forms: Object.freeze(['Herodes']),
  }),
  Object.freeze({
    address: 'bible:osis:ACT.13.1',
    nodeId: 'bible:tipnr:Paul@Act.7.58-2Pe',
    forms: Object.freeze(['Saulus']),
  }),
  Object.freeze({
    address: 'bible:osis:ACT.13.1',
    nodeId: 'bible:tipnr:Simeon@Act.13.1',
    forms: Object.freeze(['Symeon', 'Simon']),
  }),
  Object.freeze({
    address: 'bible:osis:ACT.13.1',
    nodeId: 'bible:tipnr:Manaen@Act.13.1',
    forms: Object.freeze(['Manahen']),
  }),
  Object.freeze({
    address: 'bible:osis:NUM.33.31',
    nodeId: 'bible:tipnr:Bene-jaakan@Num.33.31-Deu',
    forms: Object.freeze(['Benejaacan']),
  }),
  Object.freeze({
    address: 'bible:osis:NUM.33.32',
    nodeId: 'bible:tipnr:Bene-jaakan@Num.33.31-Deu',
    forms: Object.freeze(['Benejaacan']),
  }),
  Object.freeze({
    address: 'bible:osis:NUM.33.32',
    nodeId: 'bible:tipnr:Hor-haggidgad@Num.33.32-Deu',
    forms: Object.freeze(['mount Gadgad']),
  }),
  Object.freeze({
    address: 'bible:osis:NUM.33.33',
    nodeId: 'bible:tipnr:Jotbathah@Num.33.33-Deu',
    forms: Object.freeze(['Jetebatha']),
  }),
])

export function addVerseLocalBibleForms(entityIndex) {
  for (const addition of BIBLE_VERSE_LOCAL_FORMS) {
    const entry = (entityIndex.get(addition.address) ?? [])
      .find((candidate) => candidate.key === addition.nodeId)
    if (!entry) continue
    entry.forms = [...new Set([...(entry.forms ?? []), ...addition.forms])]
  }
  return entityIndex
}

async function parseInstalledOpenBibleAliases(resourceStore) {
  try {
    const asset = await resourceStore.openVerifiedInstalledAsset('bible-evidence', 'open-bible')
    try {
      const members = await readTarGzipEntries(asset.handle, (name) => OPENBIBLE_ANCIENT_MEMBER_MATCH.test(name))
      const buffer = [...members.values()][0]
      return buffer ? {
        global: parseOpenBibleNameAuthority(buffer),
        byAddress: parseOpenBibleNameAuthorityByAddress(buffer),
      } : { global: new Map(), byAddress: new Map() }
    } finally {
      await asset.handle.close()
    }
  } catch {
    // TIPNR remains a complete graph if a legacy evidence pack lacks the OpenBible sidecar.
    return { global: new Map(), byAddress: new Map() }
  }
}

function normalizedBibleForm(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

function isUnsafeIdentityForm(nodeId, form) {
  // TIPNR's Deuteronomy 32:8 textual-variant row prints “God” in some translations and
  // “Israel” in another. It describes a variant token, not an alias: a reader clicking God must
  // never be sent to Jacob/Israel.
  return nodeId === ISRAEL_NODE_ID && normalizedBibleForm(form) === 'god'
}

function safeFormsForNode(nodeId, forms, divertedFormsByNodeId = new Map()) {
  const diverted = divertedFormsByNodeId.get(nodeId) ?? new Set()
  return [...new Set(forms.filter((form) => !isUnsafeIdentityForm(nodeId, form) && !diverted.has(normalizedBibleForm(form))))]
}

function referenceForAddress(address) {
  return { corpusId: 'bible', editionId: 'osis', start: address, end: address, displayAddress: address }
}

/** Adds reviewed group-sense nodes and returns the exact form routing needed by the reader. */
export function addBibleCollectiveSenses(nodes, groups, nameAttestationsByNodeId = new Map()) {
  const divertedFormsByNodeId = new Map()
  const formsByNodeIdAndAddress = new Map()
  const nodesById = new Map(nodes.map((node) => [node.id, node]))

  for (const definition of BIBLE_COLLECTIVE_SENSES) {
    const sources = [definition.parentId, ...(definition.additionalParentIds ?? [])]
      .map((parentId) => nodesById.get(parentId))
      .filter(Boolean)
      .map((parent) => {
        const attestations = nameAttestationsByNodeId.get(parent.id) ?? []
        const reviewedCollectiveParent = (definition.additionalParentIds ?? []).includes(parent.id)
        const explicitGroupForms = new Set(attestations
          .filter((entry) => reviewedCollectiveParent || entry.significance === 'Group')
          .map((entry) => normalizedBibleForm(entry.form)))
        return { parent, attestations, explicitGroupForms, retainedParentAddresses: new Set() }
      })
      .filter((source) => source.explicitGroupForms.size > 0)
    if (sources.length === 0) continue

    const parent = nodesById.get(definition.parentId) ?? sources[0].parent
    const identityForms = new Set((definition.identityForms ?? []).map(normalizedBibleForm))
    const formsByAddress = new Map()
    const referencesByAddress = new Map()
    for (const source of sources) {
      const diverted = divertedFormsByNodeId.get(source.parent.id) ?? new Set()
      for (const form of source.explicitGroupForms) diverted.add(form)
      divertedFormsByNodeId.set(source.parent.id, diverted)
      for (const attestation of source.attestations) {
        const isGroupSense = source.explicitGroupForms.has(normalizedBibleForm(attestation.form))
        for (const reference of attestation.corpusRefs ?? []) {
          if (!isGroupSense) {
            source.retainedParentAddresses.add(reference.start)
            // A translation may render the exact Israel identity as “children of Israel”,
            // “Israels barn”, and the other reviewed complete collective expressions above. Add
            // those as matching candidates at this exact attested verse only. They deliberately do
            // not become corpusRefs on the group node: TIPNR attests Israel here, while the installed
            // translation supplies the collective wording at read time.
            if (identityForms.has(normalizedBibleForm(attestation.form))) {
              formsByAddress.set(reference.start, [...new Set([
                ...(formsByAddress.get(reference.start) ?? []),
                ...definition.forms,
              ])])
            }
          }
          else {
            referencesByAddress.set(reference.start, reference)
            const bucket = formsByAddress.get(reference.start) ?? []
            if (!bucket.includes(attestation.form)) bucket.push(attestation.form)
            formsByAddress.set(reference.start, bucket)
          }
        }
      }
    }
    for (const local of definition.local) {
      referencesByAddress.set(local.address, referenceForAddress(local.address))
      formsByAddress.set(local.address, [...new Set([...(formsByAddress.get(local.address) ?? []), ...local.forms])])
    }
    for (const [address, forms] of formsByAddress) {
      formsByAddress.set(address, [...new Set([...forms, ...definition.forms])])
    }

    const groupAddresses = new Set(referencesByAddress.keys())
    for (const source of sources) {
      source.parent.corpusRefs = (source.parent.corpusRefs ?? []).filter((reference) => (
        !groupAddresses.has(reference.start) || source.retainedParentAddresses.has(reference.start)
      ))
    }
    const node = {
      id: definition.id,
      kind: 'group',
      label: definition.label,
      aliases: [...definition.forms],
      corpusId: 'bible',
      corpusCategory: 'people-group',
      corpusRefs: [...referencesByAddress.values()],
      groupIds: [],
      provenance: [...(parent.provenance ?? [])],
      alternatives: [],
    }
    nodes.push(node)
    groups.push({
      id: node.id,
      kind: 'group',
      label: node.label,
      corpusId: 'bible',
      corpusCategory: node.corpusCategory,
      memberIds: [],
      provenance: node.provenance,
    })
    formsByNodeIdAndAddress.set(node.id, formsByAddress)
  }
  return { divertedFormsByNodeId, formsByNodeIdAndAddress }
}

function mergeNameForms(primary, additions) {
  const merged = new Map()
  for (const [nodeId, forms] of primary ?? []) merged.set(nodeId, [...forms])
  for (const [nodeId, forms] of additions ?? []) {
    let targetId = nodeId
    if (!merged.has(targetId)) {
      const compatible = [...merged.keys()].filter((knownId) =>
        knownId.startsWith(`${nodeId}-`) || nodeId.startsWith(`${knownId}-`))
      if (compatible.length === 1) targetId = compatible[0]
    }
    const bucket = merged.get(targetId) ?? []
    for (const form of forms) if (!bucket.includes(form)) bucket.push(form)
    merged.set(targetId, bucket)
  }
  return merged
}

function compatibleNodeId(nodeId, knownIds) {
  if (knownIds.has(nodeId)) return nodeId
  const compatible = [...knownIds].filter((knownId) => (
    knownId.startsWith(`${nodeId}-`) || nodeId.startsWith(`${knownId}-`)
  ))
  return compatible.length === 1 ? compatible[0] : null
}

function resolveAddressFormTargets(formsByNodeIdAndAddress, nodes) {
  const resolved = new Map()
  const knownIds = new Set(nodes.map((node) => node.id))
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  for (const [sourceId, byAddress] of formsByNodeIdAndAddress ?? []) {
    const targetId = compatibleNodeId(sourceId, knownIds)
    if (!targetId) continue
    const attestedAddresses = new Set((nodesById.get(targetId)?.corpusRefs ?? []).map((reference) => reference.start))
    const target = resolved.get(targetId) ?? new Map()
    for (const [address, forms] of byAddress) {
      // OpenBible can link one place record to synonym TIPNR identities. A spelling may decorate
      // only the identity TIPNR itself attests at this verse; otherwise Moserah/Moseroth-style
      // synonym links become two indistinguishable reader targets.
      if (!attestedAddresses.has(address)) continue
      target.set(address, [...new Set([...(target.get(address) ?? []), ...forms])])
    }
    resolved.set(targetId, target)
  }
  return resolved
}

function mergeAddressForms(target, additions) {
  for (const [nodeId, byAddress] of additions ?? []) {
    const targetByAddress = target.get(nodeId) ?? new Map()
    for (const [address, forms] of byAddress) {
      targetByAddress.set(address, [...new Set([...(targetByAddress.get(address) ?? []), ...forms])])
    }
    target.set(nodeId, targetByAddress)
  }
  return target
}

// Streams the TIPNR proper-noun member out of the installed STEPBible tar.gz once per build
// (the built graph is memoized by sourceVersion in graph-service).
async function parseInstalledTipnr(resourceStore) {
  const asset = await resourceStore.openVerifiedInstalledAsset('bible-evidence', 'step-bible')
  try {
    const members = await readTarGzipEntries(asset.handle, (name) => TIPNR_MEMBER_MATCH.test(name))
    const buffer = [...members.values()][0]
    if (!buffer) return { nodes: [], edges: [], groups: [], memberships: [], warnings: ['TIPNR proper-name file not found in the installed STEPBible asset.'] }
    return parseTipnr(buffer.toString('utf8'))
  } finally {
    await asset.handle.close()
  }
}

// verse address -> [{ key: node id, forms: [name strings] }], built once per parsed Bible graph
// (memoized alongside the graph itself in graph-service's #corpusGraph) from EVERY node's own
// corpusRefs and its tipnr.mjs-derived name forms (falls back to the bare label for a node kind
// tipnr.mjs did not derive forms for, e.g. a curated group node). Keying on the exact verse
// address -- never the containing chapter -- is what keeps corpus-service's per-unit matching
// O(entities actually attested at that ONE verse), not a scan of the chapter or the whole corpus.
export function buildBibleEntityIndex(nodes, nameFormsByNodeId, options = {}) {
  const index = new Map()
  const add = (address, nodeId, forms) => {
    const safeForms = safeFormsForNode(nodeId, forms, options.divertedFormsByNodeId)
    if (!address || safeForms.length === 0) return
    const entries = index.get(address) ?? []
    const entry = entries.find((candidate) => candidate.key === nodeId)
    if (entry) entry.forms = [...new Set([...entry.forms, ...safeForms])]
    else entries.push({ key: nodeId, forms: safeForms })
    index.set(address, entries)
  }

  for (const node of nodes) {
    const attestations = options.nameAttestationsByNodeId?.get(node.id)
    if (Array.isArray(attestations)) {
      for (const attestation of attestations) {
        for (const reference of attestation.corpusRefs ?? []) add(reference.start, node.id, [attestation.form])
      }
    } else {
      // Compatibility path for curated nodes and callers that provide only the original global
      // form map. Production TIPNR nodes always take the exact-attestation branch above.
      const forms = nameFormsByNodeId?.get(node.id) ?? (node.label ? [node.label] : [])
      for (const reference of node.corpusRefs ?? []) add(reference.start, node.id, forms)
    }
    for (const [address, forms] of options.formsByNodeIdAndAddress?.get(node.id) ?? []) add(address, node.id, forms)
  }
  return index
}

/**
 * Verse address -> Map(nodeId -> { hbo: string[], grc: string[] }) built directly from TIPNR's
 * sub-record original-language Hebrew & Greek headwords, keeping every lemma tied to the exact
 * sub-record verses that attest it (e.g. `Χριστός` on John 1:25 vs `Ἰησοῦς` on Matthew 1:21).
 */
export function buildBibleNativeEntityIndex(nativeAttestationsByNodeId) {
  const index = new Map()
  if (!(nativeAttestationsByNodeId instanceof Map)) return index
  for (const [nodeId, attestations] of nativeAttestationsByNodeId) {
    for (const attestation of attestations ?? []) {
      const hbo = attestation.hbo ?? []
      const grc = attestation.grc ?? []
      if (hbo.length === 0 && grc.length === 0) continue
      for (const reference of attestation.corpusRefs ?? []) {
        const address = reference?.start
        if (!address) continue
        let byNode = index.get(address)
        if (!byNode) {
          byNode = new Map()
          index.set(address, byNode)
        }
        let bucket = byNode.get(nodeId)
        if (!bucket) {
          bucket = { hbo: [], grc: [] }
          byNode.set(nodeId, bucket)
        }
        for (const form of hbo) if (!bucket.hbo.includes(form)) bucket.hbo.push(form)
        for (const form of grc) if (!bucket.grc.includes(form)) bucket.grc.push(form)
      }
    }
  }
  return index
}
