// The family graph for book people, in the same records the Wikidata pack gives (see treeRecord in
// lineage-pack.mjs): each person with every relative's id, so the screen can say how many relatives
// are not shown yet and load them on request.

const PAGE_LIMIT = 80
const KIN_KINDS = ['parent-of', 'partner-of', 'sibling-of']

/** The record of one book person for the graph, with the kin the book calls debated. */
export function bookTreeRecord(index, id) {
  const person = index.people.get(id)
  const { parents, children, partners, siblings } = index.kin
  const kin = {
    parents: parents.get(id) ?? [],
    children: children.get(id) ?? [],
    partners: partners.get(id) ?? [],
    siblings: siblings.get(id) ?? [],
  }
  // A tie is debated when the book's own record says so, in either direction it was written.
  const disputed = [...new Set(Object.values(kin).flat())]
    .filter((other) => KIN_KINDS.some((kind) => index.disputed.has(`${kind}|${id}|${other}`) || index.disputed.has(`${kind}|${other}|${id}`)))
  return {
    id,
    label: person.label,
    ...(person.sex ? { sex: person.sex } : {}),
    houses: [],
    ruled: false,
    ...kin,
    ...(disputed.length > 0 ? { disputed } : {}),
    workId: person.workId,
    ...(person.era ? { era: person.era } : {}),
    ...(person.item ? { item: person.item } : {}),
  }
}

export function bookTreePeople(index, ids) {
  return [...new Set(ids)].slice(0, PAGE_LIMIT).filter((id) => index.people.has(id)).map((id) => bookTreeRecord(index, id))
}

/** A person, their partners, siblings and two generations up and one down. */
export function bookTreeStart(index, entityId, up = 2, down = 1) {
  if (!index.people.has(entityId)) return null
  const { parents, children, partners, siblings } = index.kin
  const ids = new Set([entityId, ...(partners.get(entityId) ?? []), ...(siblings.get(entityId) ?? [])])
  // Two generations up, one down: a person with many descendants opens readable, and each
  // child and grandchild is a press away (the expanders count them).
  for (const [relation, reach] of [[parents, up], [children, down]]) {
    let generation = [entityId]
    for (let step = 0; step < reach; step += 1) {
      generation = generation.flatMap((id) => relation.get(id) ?? [])
      for (const id of generation) ids.add(id)
    }
  }
  for (const id of [...ids]) for (const partner of partners.get(id) ?? []) ids.add(partner)
  const ordered = [entityId, ...[...ids].filter((id) => id !== entityId)]
  return { root: entityId, ids: ordered, people: ordered.slice(0, PAGE_LIMIT).map((id) => bookTreeRecord(index, id)), total: ordered.length }
}

/** One page of a book person's parents, children, partners or siblings. */
export function bookTreeRelatives(index, entityId, relation, offset = 0, limit = 30) {
  if (!index.people.has(entityId) || !Object.hasOwn(index.kin, relation)) return null
  const all = index.kin[relation].get(entityId) ?? []
  return { total: all.length, people: all.slice(offset, offset + Math.min(limit, PAGE_LIMIT)).map((id) => bookTreeRecord(index, id)) }
}
