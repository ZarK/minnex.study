// The people the installed books name, as lineage sees them: who each book's own graph records as
// kin, and which of them a source itself ties to a Wikidata item (a book's names file, a curated
// authority id on the record, or a passage-verified reviewed link below). Nothing here matches by
// name or by dates at runtime: a person with no source-given or reviewed item stays a book person,
// and a Wikidata person no source names stays a Wikidata person. Pure functions over loaded graphs.

import { QID_RE, legacyQidOf, normalizeCanonicalEntityId } from '../corpus/entity-ids.mjs'
import { bibleNameForNodeId } from '../graph/bible-names.mjs'
import { lineageEdgesFromGraph } from './lineage-edges.mjs'

export { QID_RE }
const KIN_KINDS = new Set(['parent-of', 'partner-of', 'sibling-of'])
const FAMILY_LIMIT = 160

/**
 * Passage-verified Wikidata QIDs for historical rulers and royal kin whose installed name packs
 * lack an `identity.qid` (e.g. 19th-century Anglicised spellings such as Harold/Harald, Hacon/Haakon,
 * Eric/Eirik, Olave/Olaf, Charles/Charlemagne). Every QID is verified directly against both the
 * work's passages and `reviewed-sources/lineage/wikidata-lineage-*.json.gz` so installed books gain
 * full Lineage & Reign Mode immediately without mutating SHA-256-pinned `.names.json` assets.
 */
export const REVIEWED_BOOK_PERSON_ITEMS = Object.freeze({
  // Egil's Saga (W. C. Green, 1893)
  'egils-saga:person:harold': 'Q206123', // Harald Fairhair (46/48 passages, incl. Battle of Hafrsfjord)
  'egils-saga:person:harold-fairhair': 'Q206123', // Harald Fairhair
  'egils-saga:person:harold-fair-hair': 'Q206123', // Harald Fairhair
  'egils-saga:person:harold-shockhead': 'Q206123', // Harald Fairhair (Haraldr lúfa)
  'egils-saga:person:eric': 'Q213791', // Eric Bloodaxe (55/58 passages, primary King Eric of the saga)
  'egils-saga:person:eric-england-s-warder': 'Q213791', // Eric Bloodaxe ("Eric England's warder" / "King Eric")
  'egils-saga:person:bloodaxe': 'Q213791', // Eric Bloodaxe
  'egils-saga:person:hacon': 'Q314477', // Haakon the Good (14/17 passages, King Hacon Athelstan's foster-son)
  'egils-saga:person:hacon-athelstan': 'Q314477', // Haakon the Good ("Hacon Athelstan's foster-son")
  'egils-saga:person:hacon-the-good': 'Q314477', // Haakon the Good
  'egils-saga:person:hacon-the-great': 'Q31704', // Hákon Sigurðsson, Jarl of Lade (Ch. 90)
  'egils-saga:person:gunnhilda': 'Q270541', // Gunnhild, Mother of Kings (30/35 passages, Queen Gunnhilda)
  'egils-saga:person:harold-gormsson': 'Q201041', // Harald Bluetooth, King of Denmark
  'egils-saga:person:harold-gray-fell': 'Q182680', // Harald Greycloak
  'egils-saga:person:harold-son-of-eric': 'Q182680', // Harald Greycloak
  'egils-saga:person:gold-harold': 'Q5892234', // Harald Knutsson (Gold-Harold, Ch. 83)
  'egils-saga:person:harold-knut': 'Q5892234', // Harald Knutsson (Ch. 83)
  'egils-saga:person:halfdan-swarthy': 'Q504932', // Halfdan the Black, father of Harald Fairhair
  'egils-saga:person:halfdan-whitebone': 'Q2521523', // Halfdan Hvitbeinn (Ch. 73)
  'egils-saga:person:gorm': 'Q314490', // Gorm the Old, King of Denmark (Ch. 47)
  'egils-saga:person:olaf-tryggvason': 'Q213801', // Olaf I of Norway (Ch. 92)
  'egils-saga:person:tryggva': 'Q2520347', // Tryggve Olafsson (Ch. 79)
  'egils-saga:person:ragnar-hairy-breeks': 'Q314492', // Ragnar Lodbrok (Ch. 51)
  'egils-saga:person:athelstan-the-faithful': 'Q170017', // Æthelstan, King of England (Ch. 50)
  'egils-saga:person:athelstan-the-victorious': 'Q170017', // Æthelstan, King of England (Ch. 50)
  'egils-saga:person:edward': 'Q187114', // Edward the Elder, father of Æthelstan (Ch. 50–51)

  // Eyrbyggja Saga (Morris & Magnússon)
  'eyrbyggja-saga:person:king-harald': 'Q206123', // Harald Fairhair ("King Harald Hairfair", Ch. 1–3)
  'eyrbyggja-saga:person:harald': 'Q206123', // Harald Fairhair (Ch. 1)
  'eyrbyggja-saga:person:hakon': 'Q31704', // Hákon Sigurðsson, Jarl of Lade (Ch. 25)
  'eyrbyggja-saga:person:eric-the-victorious': 'Q318912', // Eric the Victorious, King of Sweden (Ch. 25)
  'eyrbyggja-saga:person:ragnar-hairy-breeks': 'Q314492', // Ragnar Lodbrok (Ch. 1)
  'eyrbyggja-saga:person:sigurd-worm-in-eye': 'Q41864', // Sigurd Snake-in-the-Eye (Ch. 1)

  // Eirik's Saga the Red (Sephton)
  'eiriks-saga-rauda:person:king-olaf-tryggvason': 'Q213801', // Olaf I of Norway (Ch. 4, 7)
  'eiriks-saga-rauda:person:eirik-the-red': 'Q172345', // Erik the Red
  'eiriks-saga-rauda:person:eirik': 'Q172345', // Erik the Red (8/8 passages)
  'eiriks-saga-rauda:person:halfdan-whiteleg': 'Q2521523', // Halfdan Hvitbeinn (Ch. 1)

  // Færeyinga Saga (York Powell)
  'faereyinga-saga:person:harold-fairhair': 'Q206123', // Harald Fairhair (Ch. 1)
  'faereyinga-saga:person:harold-grayfell': 'Q182680', // Harald Greycloak (Ch. 2, 4, 10)
  'faereyinga-saga:person:harold-gormsson': 'Q201041', // Harald Bluetooth (Ch. 10)
  'faereyinga-saga:person:harald-gormsson': 'Q201041', // Harald Bluetooth (Ch. 2)
  'faereyinga-saga:person:olave-tryggwesson': 'Q213801', // Olaf I of Norway (Ch. 13, 30, 32)
  'faereyinga-saga:person:earl-hacon': 'Q31704', // Hákon Sigurðsson, Jarl of Lade (28/28 passages)
  'faereyinga-saga:person:hacon': 'Q31704', // Hákon Sigurðsson, Jarl of Lade (7/7 passages)
  'faereyinga-saga:person:sweyn-earlsson': 'Q31709', // Sweyn Haakonsson (Ch. 18)

  // Bandamanna Saga (Morris & Magnússon)
  'bandamanna-saga:person:harald-sigurdson': 'Q203647', // Harald III Hardrada (Ch. 11)

  // Asser's Life of King Alfred (Cook)
  'asser-life-of-alfred:person:alfred-the-truth-teller': 'Q83476', // Alfred the Great
  'asser-life-of-alfred:person:æthelbert': 'Q272177', // Æthelberht, King of Wessex
  'asser-life-of-alfred:person:burgred': 'Q852077', // Burgred, King of Mercia
  'asser-life-of-alfred:person:beorhtwulf': 'Q818588', // Beorhtwulf, King of Mercia
  'asser-life-of-alfred:person:offa': 'Q233573', // Offa, King of Mercia
  'asser-life-of-alfred:person:ælla': 'Q271398', // Ælla, King of Northumbria
  'asser-life-of-alfred:person:ceolwulf': 'Q880596', // Ceolwulf II of Mercia
  'asser-life-of-alfred:person:edward': 'Q187114', // Edward the Elder, son of Alfred
  'asser-life-of-alfred:person:æthelflæd': 'Q235250', // Æthelflæd, daughter of Alfred
  'asser-life-of-alfred:person:æthelgivu': 'Q20056428', // Æthelgifu, daughter of Alfred
  'asser-life-of-alfred:person:ælfthryth': 'Q1470395', // Ælfthryth, Countess of Flanders, daughter of Alfred
  'asser-life-of-alfred:person:æthelward': 'Q4418392', // Æthelweard, son of Alfred
  'asser-life-of-alfred:person:charles-king-of-the-alemanni': 'Q150712', // Charles the Fat
  'asser-life-of-alfred:person:arnolf': 'Q154936', // Arnulf of Carinthia
  'asser-life-of-alfred:person:berengar': 'Q274606', // Berengar I of Italy
  'asser-life-of-alfred:person:rudolf': 'Q437435', // Rudolph I of Burgundy
  'asser-life-of-alfred:person:leo': 'Q228205', // Pope Leo IV (anointed Alfred in Rome)

  // Early Lives of Charlemagne (Einhard & Notker, trans. Grant)
  'early-lives-of-charlemagne:person:charles': 'Q3044', // Charlemagne (105/108 passages, primary subject)
  'early-lives-of-charlemagne:person:great-charles': 'Q3044', // Charlemagne
  'early-lives-of-charlemagne:person:carolus-princeps': 'Q3044', // Charlemagne (Aachen basilica inscription)
  'early-lives-of-charlemagne:person:pippin-the-younger': 'Q81212', // Pepin the Short
  'early-lives-of-charlemagne:person:bertrada': 'Q266751', // Bertrada of Laon, mother of Charlemagne
  'early-lives-of-charlemagne:person:hildigard': 'Q234410', // Hildegard of Vinzgouw, queen of Charlemagne
  'early-lives-of-charlemagne:person:liutgard': 'Q261866', // Luitgard, wife of Charlemagne
  'early-lives-of-charlemagne:person:ludovicus': 'Q43974', // Louis the Pious
  'early-lives-of-charlemagne:person:hilderich': 'Q295157', // Childeric III, King of the Franks
  'early-lives-of-charlemagne:person:haroun': 'Q131002', // Harun al-Rashid, Abbasid Caliph
  'early-lives-of-charlemagne:person:pope-leo': 'Q132086', // Pope Leo III
  'early-lives-of-charlemagne:person:hadrian': 'Q103292', // Pope Adrian I
  'early-lives-of-charlemagne:person:pope-stephen': 'Q211789', // Pope Stephen II
  'early-lives-of-charlemagne:person:tassilo': 'Q458847', // Tassilo III, Duke of Bavaria
  'early-lives-of-charlemagne:person:godofrid': 'Q461614', // Gudfred, King of the Danes
  'early-lives-of-charlemagne:person:aldefonsus': 'Q360388', // Alfonso II of Asturias
  'early-lives-of-charlemagne:person:nicephorus': 'Q208754', // Nikephoros I, Byzantine Emperor
  'early-lives-of-charlemagne:person:michael-emperor-of-constantinople': 'Q41652', // Michael I Rangabe
  'early-lives-of-charlemagne:person:arnulf': 'Q154936', // Arnulf of Carinthia
})

/**
 * Passage-verified corrections for mislinked Wikidata items in pinned `.names.json` assets.
 * Only overrides a single-item record; conflicting multi-item records remain unclaimed.
 */
export const REVIEWED_BOOK_PERSON_CORRECTIONS = Object.freeze({
  // Ch. 70: "king Athelstan was dead. His brother Edmund now ruled England." -> Edmund I (Q190166),
  // not Edmund the Martyr (Q381815, d. 869) stored in the pinned pack.
  'egils-saga:person:edmund': 'Q190166',
})

function resolveCanonicalItem(node) {
  const rawIds = node.authorityIds ?? []
  const wikidataItems = [...new Set(rawIds.map((id) => legacyQidOf(id)).filter(Boolean))]
  // Two different Wikidata items on one record cannot both be right, so the record claims neither.
  if (wikidataItems.length > 1) return { item: null, canonicalItem: null, sourceItem: false }
  if (Object.hasOwn(REVIEWED_BOOK_PERSON_CORRECTIONS, node.id)) {
    const corrected = REVIEWED_BOOK_PERSON_CORRECTIONS[node.id]
    return { item: corrected, canonicalItem: `wikidata:${corrected}`, sourceItem: false }
  }
  if (wikidataItems.length === 1) {
    return { item: wikidataItems[0], canonicalItem: `wikidata:${wikidataItems[0]}`, sourceItem: true }
  }
  if (Object.hasOwn(REVIEWED_BOOK_PERSON_ITEMS, node.id)) {
    const reviewed = REVIEWED_BOOK_PERSON_ITEMS[node.id]
    return { item: reviewed, canonicalItem: `wikidata:${reviewed}`, sourceItem: false }
  }
  const bibleLinked = bibleNameForNodeId(node.id)
  if (bibleLinked?.wikidataId) {
    return { item: bibleLinked.wikidataId, canonicalItem: `wikidata:${bibleLinked.wikidataId}`, sourceItem: false }
  }
  const worldItems = [...new Set(rawIds.map((id) => normalizeCanonicalEntityId(id)).filter((id) => id?.startsWith('world:')))]
  if (worldItems.length === 1) {
    return { item: worldItems[0], canonicalItem: worldItems[0], sourceItem: true }
  }
  return { item: null, canonicalItem: null, sourceItem: false }
}

/** The book people, their kin and their canonical authority items, from the graphs of the installed corpora. */
export function indexBookPeople(graphs) {
  const people = new Map()
  const kin = { parents: new Map(), children: new Map(), partners: new Map(), siblings: new Map() }
  const byItem = new Map()
  // Kin a source itself calls debated, by `kind|subject|object`.
  const disputed = new Set()
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, [])
    if (!map.get(key).includes(value)) map.get(key).push(value)
  }
  for (const { corpusId, graph } of graphs) {
    for (const node of graph.nodes ?? []) {
      if (node.kind !== 'person') continue
      const { item, canonicalItem, sourceItem } = resolveCanonicalItem(node)
      const passages = Array.isArray(node.corpusRefs) ? node.corpusRefs.length : 0
      const sex = node.corpusCategory === 'Male' ? 'male' : node.corpusCategory === 'Female' ? 'female' : undefined
      const role = typeof node.role === 'string' && node.role.trim()
        ? node.role.trim()
        : bibleNameForNodeId(node.id)?.role
      people.set(node.id, {
        id: node.id,
        label: node.label,
        workId: node.workId ?? corpusId,
        corpusId,
        ...(item ? { item } : {}),
        ...(canonicalItem ? { canonicalItem } : {}),
        sourceItem,
        ...(sex ? { sex } : {}),
        ...(role ? { role } : {}),
        ...(node.era ? { era: node.era } : {}),
        passages,
        kin: 0,
      })
      if (item) add(byItem, item, node.id)
      if (canonicalItem && canonicalItem !== item) add(byItem, canonicalItem, node.id)
    }
  }
  const seen = new Set()
  for (const { graph } of graphs) {
    for (const edge of lineageEdgesFromGraph(graph)) {
      if (!KIN_KINDS.has(edge.kind) || !people.has(edge.subject) || !people.has(edge.object) || edge.subject === edge.object) continue
      const key = `${edge.kind}|${edge.subject}|${edge.object}`
      if (seen.has(key)) continue
      seen.add(key)
      if (edge.disputed) disputed.add(key)
      if (edge.kind === 'parent-of') {
        add(kin.children, edge.subject, edge.object)
        add(kin.parents, edge.object, edge.subject)
      } else if (edge.kind === 'partner-of') {
        add(kin.partners, edge.subject, edge.object)
        add(kin.partners, edge.object, edge.subject)
      } else {
        add(kin.siblings, edge.subject, edge.object)
        add(kin.siblings, edge.object, edge.subject)
      }
    }
  }
  for (const person of people.values()) {
    person.kin = [kin.parents, kin.children, kin.partners, kin.siblings].reduce((total, map) => total + (map.get(person.id)?.length ?? 0), 0)
  }
  return { people, kin, byItem, disputed }
}

const refOf = (index, id, debated = false) => ({ id, label: index.people.get(id).label, ...(debated ? { disputed: true } : {}) })

/** One book person's nearest kin, or null when no installed book names them. */
export function bookPerson(index, entityId) {
  const person = index.people.get(entityId)
  if (!person) return null
  // A relation is debated when the book's own record says so, in either direction it was written.
  const debated = (id) => ['parent-of', 'partner-of', 'sibling-of'].some((kind) => index.disputed.has(`${kind}|${entityId}|${id}`) || index.disputed.has(`${kind}|${id}|${entityId}`))
  const list = (map) => (map.get(entityId) ?? []).map((id) => refOf(index, id, debated(id)))
  return {
    id: person.id,
    label: person.label,
    workId: person.workId,
    ...(person.item ? { item: person.item } : {}),
    ...(person.sex ? { sex: person.sex } : {}),
    ...(person.role ? { role: person.role } : {}),
    parents: list(index.kin.parents),
    children: list(index.kin.children),
    partners: list(index.kin.partners),
    siblings: list(index.kin.siblings),
  }
}

function compareBookAlias(candidate, existing) {
  if (candidate.passages !== existing.passages) return existing.passages - candidate.passages
  if (candidate.kin !== existing.kin) return existing.kin - candidate.kin
  if (candidate.sourceItem !== existing.sourceItem) return Number(existing.sourceItem) - Number(candidate.sourceItem)
  return candidate.id.localeCompare(existing.id)
}

/**
 * The book people a Wikidata item stands for, as the sources themselves say. When a single work
 * splits one historical ruler across multiple printed aliases (e.g. `Harold`, `Harold Fairhair`,
 * `Harold Shockhead`), keep only the primary highest-passage entity per work so "In your books"
 * stays free of duplicate alias cards.
 */
export function bookPeopleOfItem(index, item) {
  const lookupKey = legacyQidOf(item) ?? normalizeCanonicalEntityId(item) ?? item
  const ids = index.byItem.get(lookupKey) ?? index.byItem.get(item) ?? []
  if (ids.length === 0) return []
  const byWork = new Map()
  for (const id of ids) {
    const person = index.people.get(id)
    if (!person) continue
    const workKey = `${person.corpusId ?? ''}\0${person.workId ?? ''}`
    const existing = byWork.get(workKey)
    if (!existing || compareBookAlias(person, existing) < 0) byWork.set(workKey, person)
  }
  return [...byWork.values()]
    .sort((left, right) => right.passages - left.passages)
    .map(({ id, label, workId, passages, role }) => ({
      id,
      label,
      workId,
      ...(passages > 0 ? { passages } : {}),
      ...(role ? { role } : {}),
    }))
}

/** A person's ancestors and descendants `generations` steps away, and their partners, as a family graph. */
export function bookFamily(index, entityId, generations = 2) {
  if (!index.people.has(entityId)) return null
  const { parents, children, partners, siblings } = index.kin
  const ids = new Set([entityId, ...(partners.get(entityId) ?? []), ...(siblings.get(entityId) ?? [])])
  for (const relation of [parents, children]) {
    let generation = [entityId]
    for (let step = 0; step < generations; step += 1) {
      generation = generation.flatMap((id) => relation.get(id) ?? [])
      for (const id of generation) ids.add(id)
    }
  }
  for (const id of [...ids]) for (const partner of partners.get(id) ?? []) ids.add(partner)
  const shown = [...ids].slice(0, FAMILY_LIMIT)
  const kept = new Set(shown)
  const edges = []
  for (const id of shown) {
    for (const child of children.get(id) ?? []) if (kept.has(child)) edges.push({ kind: 'parent-of', subject: id, object: child })
    for (const partner of partners.get(id) ?? []) if (kept.has(partner) && id < partner) edges.push({ kind: 'partner-of', subject: id, object: partner })
  }
  return {
    person: refOf(index, entityId),
    people: shown.map((id) => ({ ...refOf(index, id), houses: [], ruled: false })),
    edges,
    truncated: ids.size > FAMILY_LIMIT,
  }
}

/**
 * The book people who have kin, most kin first, for the Lineage home: each book with how many of
 * its people have recorded family, how many of all the people it names a source ties to Wikidata, and its largest
 * families (or those matching `query`).
 */
export function bookFamilies(index, { query = '', perBook = 12 } = {}) {
  const wanted = query.trim().toLocaleLowerCase('en-US')
  const books = new Map()
  for (const person of index.people.values()) {
    if (!books.has(person.workId)) books.set(person.workId, { workId: person.workId, corpusId: person.corpusId, named: 0, linked: 0, people: 0, matches: [] })
    const book = books.get(person.workId)
    book.named += 1
    if (person.item) book.linked += 1
    if (person.kin === 0) continue
    book.people += 1
    if (!wanted || person.label.toLocaleLowerCase('en-US').includes(wanted)) book.matches.push(person)
  }
  return [...books.values()]
    .map(({ matches, ...book }) => ({
      ...book,
      matching: matches.length,
      top: matches.sort((left, right) => right.kin - left.kin || left.label.localeCompare(right.label)).slice(0, perBook).map(({ id, label, kin, item }) => ({ id, label, kin, ...(item ? { item } : {}) })),
    }))
    .filter((book) => book.people > 0 && (!wanted || book.matching > 0))
    .sort((left, right) => right.people - left.people || left.workId.localeCompare(right.workId))
}
