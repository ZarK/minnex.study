// Lineage as the screens read it, and the one family layout. The layout knows only edge kinds, so
// any source that speaks parent-of and partner-of draws the same way.

import { maxBy, maxNumber, minBy, minNumber } from './array-safe.ts'

export type LineageSex = 'male' | 'female'

/** Subtle factual sex glyph from Wikidata P21 ('♂' | '♀'), or null when unrecorded/unknown. */
export function sexSymbol(sex: LineageSex | undefined | null): string | null {
  if (sex === 'male') return '♂'
  if (sex === 'female') return '♀'
  return null
}

/** Accessible label for factual sex ('Male' | 'Female'), or null when unrecorded/unknown. */
export function sexLabel(sex: LineageSex | undefined | null): string | null {
  if (sex === 'male') return 'Male'
  if (sex === 'female') return 'Female'
  return null
}

/** True only when both people have opposite explicitly recorded sex ('male' + 'female'). */
export function areOppositeRecordedSex(
  left: LineageSex | undefined | null,
  right: LineageSex | undefined | null,
): boolean {
  return (left === 'male' && right === 'female') || (left === 'female' && right === 'male')
}

/** True only when both people have the same explicitly recorded sex. */
export function areSameRecordedSex(
  left: LineageSex | undefined | null,
  right: LineageSex | undefined | null,
): boolean {
  return Boolean(left && right && left === right)
}

/**
 * Clean display normalization for Wikidata office labels without altering raw IDs:
 * capitalizes leading lowercase words ("monarch of the Crown of Aragon" -> "Monarch of the Crown
 * of Aragon", "king of Majorca" -> "King of Majorca") and normalizes "(Iure uxoris)" to "(jure uxoris)".
 */
export function formatOfficeLabel(label: string): string {
  const trimmed = String(label ?? '').trim()
  if (!trimmed) return ''
  const latinNormalized = trimmed.replace(/\(\s*iure\s+uxoris\s*\)/giu, '(jure uxoris)')
  return latinNormalized[0].toLocaleUpperCase('en-US') + latinNormalized.slice(1)
}

export interface LineageDate {
  year: number
  precision?: number
}

export interface LineageOffice {
  id: string
  label: string
  holders: number
  realms?: readonly string[]
}

export interface PlacePoint {
  id: string
  label: string
  point?: readonly [number, number]
}

export interface LineageTitleSpan {
  officeId: string
  label: string
  start?: LineageDate
  end?: LineageDate
}

export interface LineageRegimeLink {
  officeId: string
  label: string
  startYear?: number
  endYear?: number
}

export interface LineageHolder {
  id: string
  label: string
  sex?: LineageSex
  start?: LineageDate
  end?: LineageDate
  heldAs?: string
  follows?: string
  houses: readonly string[]
  // Normalized family/dynasty key when multiple sub-branch names belong to one house.
  primaryHouse?: string
  // Individual Wikidata office tenures merged into a continuous reign on a stitched crown track.
  titles?: readonly LineageTitleSpan[]
  // Book entities tied to this ruler by Wikidata QID, with passage counts when available.
  books?: readonly BookPersonRef[]
}

export interface OfficeSuccession {
  id: string
  label: string
  realms: readonly string[]
  holders: readonly LineageHolder[]
  total: number
  stitchedOffices?: readonly { id: string; label: string }[]
  undatedHolders?: readonly LineageHolder[]
  precededBy?: readonly LineageRegimeLink[]
  continuedBy?: readonly LineageRegimeLink[]
}

export interface LineagePersonRef {
  id: string
  label: string
  // The source itself calls this relation debated.
  disputed?: boolean
  // True when this parent-child link is an adoption rather than biological parentage.
  adopted?: boolean
  // When a Wikidata relative also exists in an installed book, points directly to that Study entity.
  bookEntityId?: string
  workId?: string
}

export interface LineagePerson {
  id: string
  label: string
  sex?: LineageSex
  aliases?: readonly string[]
  summary?: string
  referenceUrl?: string
  enwiki?: string
  worldId?: string
  source?: string
  born?: LineageDate
  died?: LineageDate
  birthplace?: PlacePoint | null
  deathplace?: PlacePoint | null
  houses: readonly string[]
  primaryHouse?: string
  offices: readonly { id: string; label: string; start?: LineageDate; end?: LineageDate }[]
  parents: readonly LineagePersonRef[]
  children: readonly LineagePersonRef[]
  partners: readonly LineagePersonRef[]
  siblings?: readonly LineagePersonRef[]
  // The people the installed books name whom a source itself ties to this canonical item.
  books?: readonly BookPersonRef[]
}

export interface ReignNeighbor {
  id: string
  label: string
  start?: LineageDate
  end?: LineageDate
}

export interface ReignRealmSnapshot {
  id: string
  name: string
  wikidataId?: string | null
  startYear: number
  endYear: number
  areaSqKm: number | null
  bbox?: readonly [number, number, number, number]
  extraIds?: readonly string[]
}

export interface ReignNearestSnapshot {
  id: string
  name: string
  wikidataId?: string | null
  startYear: number
  endYear: number
  year: number
  direction: 'before' | 'after'
  bbox?: readonly [number, number, number, number]
}

export interface ReignCapital {
  id: string
  name: string
  longitude: number
  latitude: number
}

export interface ReignConcurrentRealm {
  officeId: string
  officeLabel: string
  name: string
  wikidataId: string | null
  start?: LineageDate
  end?: LineageDate
  snapshots: readonly ReignRealmSnapshot[]
}

export interface ReignContext {
  person: {
    id: string
    label: string
    sex?: LineageSex
    summary?: string
    referenceUrl?: string
    born?: LineageDate
    died?: LineageDate
    houses: readonly { id: string; label: string }[]
    primaryHouse?: string
    birthplace?: PlacePoint | null
    deathplace?: PlacePoint | null
    enwiki?: string
  }
  office: {
    id: string
    label: string
    stitched: boolean
    precededBy?: readonly LineageRegimeLink[]
    continuedBy?: readonly LineageRegimeLink[]
  }
  reign: {
    start?: LineageDate
    end?: LineageDate
    midpoint: number | null
    titles: readonly LineageTitleSpan[]
  }
  before: ReignNeighbor | null
  after: ReignNeighbor | null
  realm: {
    wikidataId: string | null
    name: string
    initialTarget: { id: string; name: string; year: number } | null
    snapshots: readonly ReignRealmSnapshot[]
    capitals: readonly ReignCapital[]
    nearestSnapshot?: ReignNearestSnapshot | null
    nearestMappedRuler?: ReignNeighbor | null
    cameraBounds?: readonly [number, number, number, number] | null
  } | null
  otherRealms?: readonly ReignConcurrentRealm[]
  books: readonly BookPersonRef[]
  mapReady: boolean
}

export interface BookPersonRef extends LineagePersonRef {
  workId: string
  passages?: number
  // Brief biblical or historical role when supplied by a reviewed source (e.g. Bible).
  role?: string
}

/** A person an installed book names, with the kin that book's own record gives them. */
export interface BookPerson extends BookPersonRef {
  item?: string
  sex?: LineageSex
  // Canonical label from the lineage pack when it differs from the book's label (e.g. "Saint Peter" vs "Peter").
  packLabel?: string
  parents: readonly LineagePersonRef[]
  children: readonly LineagePersonRef[]
  partners: readonly LineagePersonRef[]
  siblings: readonly LineagePersonRef[]
  // Kin Wikidata records for this person that the book does not name, as Wikidata people.
  wikidataKin: {
    parents: readonly LineagePersonRef[]
    children: readonly LineagePersonRef[]
    partners: readonly LineagePersonRef[]
    siblings?: readonly LineagePersonRef[]
  }
  // The Wikidata item holds this person, so offices and the wider tree are there.
  inPack: boolean
  lineageInstalled: boolean
  offices: readonly { id: string; label: string; start?: LineageDate; end?: LineageDate }[]
  // Primary stitched sovereign office when this person ruled.
  primaryOffice?: { id: string; label: string; start?: LineageDate; end?: LineageDate }
  // Their recorded life, biographical places, and houses, when the Wikidata item holds them.
  born?: LineageDate
  died?: LineageDate
  birthplace?: PlacePoint | null
  deathplace?: PlacePoint | null
  houses?: readonly string[]
  primaryHouse?: string
  referenceUrl?: string
  summary?: string
  source?: string
  worldId?: string
  // A notable person the Lineage records do not hold, as Wikidata describes them.
  notable?: { description?: string; wikidata: string; wikipedia?: string }
  // The person to open the tree on: the Wikidata item when it holds them, else the book's own id.
  treePerson: string
  hasTree: boolean
}

export interface BookFamiliesOfWork {
  workId: string
  corpusId: string
  // People the book names, how many of them have recorded family, and how many a source ties to Wikidata.
  named: number
  people: number
  linked: number
  matching: number
  top: readonly { id: string; label: string; kin: number; item?: string }[]
}

export const isWikidataItem = (id: string) => /^Q\d+$/u.test(id)
export const isWorldEntityId = (id: string) => /^world:[a-z0-9][a-z0-9._-]{0,63}:[a-z][a-z0-9-]{0,31}:[a-z0-9][a-z0-9._-]{0,127}$/u.test(id)
export const isLineagePackPerson = (id: string) => isWikidataItem(id) || /^wikidata:Q\d+$/u.test(id) || isWorldEntityId(id)

export function worldIdFromEntityId(id: string | null | undefined): string | null {
  if (!id) return null
  const match = /^world:([a-z0-9][a-z0-9._-]{0,63}):/u.exec(id)
  return match ? match[1] : null
}

export interface FamilyPerson {
  id: string
  label: string
  sex?: LineageSex
  born?: number
  died?: number
  reignStart?: number
  reignEnd?: number
  houses: readonly string[]
  ruled: boolean
}

export interface FamilyEdge {
  kind: 'parent-of' | 'partner-of'
  subject: string
  object: string
  adopted?: boolean
}

export interface FamilyGraph {
  people: readonly FamilyPerson[]
  edges: readonly FamilyEdge[]
  truncated: boolean
}

export interface RealmRulers {
  installed: boolean
  office: { id: string; label: string } | null
  rulers: readonly LineageHolder[]
  before: LineagePersonRef | null
  after: LineagePersonRef | null
}

export interface PlacedPerson extends FamilyPerson {
  x: number
  y: number
}

export interface FamilyLine {
  key: string
  kind: FamilyEdge['kind']
  adopted?: boolean
  from: { x: number; y: number }
  to: { x: number; y: number }
}

export interface FamilyLayout {
  people: readonly PlacedPerson[]
  lines: readonly FamilyLine[]
  width: number
  height: number
  // Top y coordinate of the undated shelf when undated components sit below dated bands.
  undatedY?: number
}

export const FAMILY_CARD_WIDTH = 212
export const FAMILY_CARD_HEIGHT = 72
export const COLUMN_GAP = 24
export const ROW_GAP = 78
const ORDERING_PASSES = 6
export const YEARS_PER_GENERATION = 28

interface Kin {
  parents: Map<string, string[]>
  children: Map<string, string[]>
  partners: Map<string, string[]>
  adoptedParentPairs: Set<string>
}

function kinOf(edges: readonly FamilyEdge[], shown: ReadonlySet<string>): Kin {
  const kin: Kin = { parents: new Map(), children: new Map(), partners: new Map(), adoptedParentPairs: new Set() }
  const add = (map: Map<string, string[]>, key: string, value: string) => map.set(key, [...(map.get(key) ?? []), value])
  for (const { kind, subject, object, adopted } of edges) {
    if (!shown.has(subject) || !shown.has(object)) continue
    if (kind === 'parent-of') {
      add(kin.children, subject, object)
      add(kin.parents, object, subject)
      if (adopted) kin.adoptedParentPairs.add(`${subject}\u0000${object}`)
    } else {
      add(kin.partners, subject, object)
      add(kin.partners, object, subject)
    }
  }
  return kin
}

// The people joined by any link, so one family stands apart from the next.
function families(people: readonly FamilyPerson[], kin: Kin): FamilyPerson[][] {
  const byId = new Map(people.map((person) => [person.id, person]))
  const seen = new Set<string>()
  const found: FamilyPerson[][] = []
  for (const person of people) {
    if (seen.has(person.id)) continue
    const family: FamilyPerson[] = []
    const waiting = [person.id]
    seen.add(person.id)
    while (waiting.length > 0) {
      const id = waiting.pop()!
      family.push(byId.get(id)!)
      for (const map of [kin.parents, kin.children, kin.partners]) {
        for (const other of map.get(id) ?? []) {
          if (!seen.has(other)) {
            seen.add(other)
            waiting.push(other)
          }
        }
      }
    }
    found.push(family)
  }
  return found
}

// Parent links with any loop cut, so a wrong record cannot stand a child above its parent's line.
function descentChildren(people: readonly FamilyPerson[], kin: Kin): Map<string, string[]> {
  const kept = new Map<string, string[]>()
  const state = new Map<string, 'open' | 'done'>()
  const walk = (start: string) => {
    const stack = [{ id: start, next: 0 }]
    state.set(start, 'open')
    while (stack.length > 0) {
      const top = stack[stack.length - 1]
      const children = kin.children.get(top.id) ?? []
      if (top.next === children.length) {
        state.set(top.id, 'done')
        stack.pop()
        continue
      }
      const child = children[top.next]
      top.next += 1
      if (state.get(child) === 'open') continue
      kept.set(top.id, [...(kept.get(top.id) ?? []), child])
      if (!state.has(child)) {
        state.set(child, 'open')
        stack.push({ id: child, next: 0 })
      }
    }
  }
  for (const { id } of people) if (!state.has(id)) walk(id)
  return kept
}

function hasDagPath(from: string, to: string, children: ReadonlyMap<string, readonly string[]>): boolean {
  if (from === to) return true
  const stack = [...(children.get(from) ?? [])]
  const seen = new Set<string>(stack)
  while (stack.length > 0) {
    const id = stack.pop()!
    if (id === to) return true
    for (const next of children.get(id) ?? []) {
      if (!seen.has(next)) {
        seen.add(next)
        stack.push(next)
      }
    }
  }
  return false
}

// How many generations down from the oldest of a family. A child always stands below its parents.
// Partners (and co-parents) stand level when that keeps the rule, and parentless roots are grounded
// chronologically via iterative partner alignment plus chronological gravity so late-era partners
// or mistresses never hoist above earlier ancestors.
function generations(people: readonly FamilyPerson[], kin: Kin): Map<string, number> {
  const children = descentChildren(people, kin)
  const dagParents = new Map<string, string[]>(people.map((person) => [person.id, []]))
  for (const [parent, list] of children) {
    for (const child of list) dagParents.get(child)!.push(parent)
  }

  const row = new Map(people.map((person) => [person.id, 0]))
  const parentsLeft = new Map(people.map((person) => [person.id, dagParents.get(person.id)!.length]))
  const ready = people.filter((person) => parentsLeft.get(person.id) === 0).map((person) => person.id)
  const topoOrder: string[] = []
  while (ready.length > 0) {
    const id = ready.pop()!
    topoOrder.push(id)
    for (const child of children.get(id) ?? []) {
      row.set(child, Math.max(row.get(child)!, row.get(id)! + 1))
      parentsLeft.set(child, parentsLeft.get(child)! - 1)
      if (parentsLeft.get(child) === 0) ready.push(child)
    }
  }

  // Recorded partners plus exact-two-parent biological co-parents (excluding same-sex or adoptive pairs).
  const personById = new Map(people.map((person) => [person.id, person]))
  const matePeers = new Map<string, Set<string>>(people.map((person) => [person.id, new Set(kin.partners.get(person.id) ?? [])]))
  for (const [childId, parents] of dagParents) {
    const bioParents = parents.filter((parentId) => !kin.adoptedParentPairs.has(`${parentId}\u0000${childId}`))
    if (bioParents.length === 2 && !areSameRecordedSex(personById.get(bioParents[0])?.sex, personById.get(bioParents[1])?.sex)) {
      matePeers.get(bioParents[0])!.add(bioParents[1])
      matePeers.get(bioParents[1])!.add(bioParents[0])
    }
  }

  const room = (id: string) => minBy(children.get(id) ?? [], (child) => row.get(child)! - 1, Infinity)
  const propagateDown = () => {
    for (const id of topoOrder) {
      const parentRow = row.get(id)!
      for (const child of children.get(id) ?? []) {
        if (row.get(child)! <= parentRow) row.set(child, parentRow + 1)
      }
    }
  }

  const alignPartners = () => {
    const maxPasses = Math.min(Math.max(people.length, 4), 24)
    const maxSafeRow = maxNumber(row.values(), 0) + people.length
    for (let pass = 0; pass < maxPasses; pass += 1) {
      let changed = false
      const byDepth = [...people].sort((left, right) => row.get(right.id)! - row.get(left.id)!)
      for (const { id } of byDepth) {
        const level = row.get(id)!
        for (const partner of matePeers.get(id) ?? []) {
          const current = row.get(partner)!
          if (current >= level) continue
          if (level <= room(partner)) {
            row.set(partner, level)
            changed = true
          } else if (dagParents.get(partner)!.length === 0 && level <= maxSafeRow && !hasDagPath(partner, id, children)) {
            // A parentless root whose children only sat shallow because the root began at row 0.
            row.set(partner, level)
            propagateDown()
            changed = true
          }
        }
      }
      if (!changed) break
    }
  }

  alignPartners()

  // People genealogically anchored via a loaded parent, or via a same-row mate chain to one.
  const partnerAnchored = new Set<string>()
  const anchorQueue = people.filter((person) => dagParents.get(person.id)!.length > 0).map((person) => person.id)
  for (const id of anchorQueue) partnerAnchored.add(id)
  while (anchorQueue.length > 0) {
    const id = anchorQueue.pop()!
    const idRow = row.get(id)!
    for (const peer of matePeers.get(id) ?? []) {
      if (!partnerAnchored.has(peer) && row.get(peer) === idRow) {
        partnerAnchored.add(peer)
        anchorQueue.push(peer)
      }
    }
  }

  // Fallback chronological gravity for parentless roots not anchored to a parented partner line.
  const dated = people
    .map((person) => ({ person, year: anchorYear(person) }))
    .filter((entry): entry is { person: FamilyPerson; year: number } => entry.year !== null)
  if (dated.length > 0) {
    const componentBaseYear = minBy(dated, ({ person, year }) => year - row.get(person.id)! * YEARS_PER_GENERATION)
    const gravityById = new Map<string, number>()
    for (const { person, year } of dated) {
      gravityById.set(person.id, Math.max(0, Math.round((year - componentBaseYear) / YEARS_PER_GENERATION)))
    }
    const unanchoredRoots = dated
      .filter(({ person }) => dagParents.get(person.id)!.length === 0 && !partnerAnchored.has(person.id))
      .sort((left, right) => left.year - right.year || left.person.id.localeCompare(right.person.id))
    let shifted = false
    for (const { person } of unanchoredRoots) {
      const gravityRow = gravityById.get(person.id)!
      const current = row.get(person.id)!
      if (gravityRow <= current) continue
      const avail = room(person.id)
      if (gravityRow <= avail) {
        row.set(person.id, gravityRow)
        shifted = true
      } else {
        const hasEarlierCoParent = (children.get(person.id) ?? []).some((child) =>
          (dagParents.get(child) ?? []).some((co) => {
            if (co === person.id) return false
            const coExpected = partnerAnchored.has(co) ? row.get(co)! : Math.max(row.get(co)!, gravityById.get(co) ?? row.get(co)!)
            return coExpected < gravityRow
          }),
        )
        if (hasEarlierCoParent) {
          if (avail > current) {
            row.set(person.id, avail)
            shifted = true
          }
        } else {
          row.set(person.id, gravityRow)
          shifted = true
        }
      }
    }
    if (shifted) {
      propagateDown()
      alignPartners()
    }
  }

  propagateDown()
  const minRow = minNumber(row.values())
  if (minRow !== 0) {
    for (const [id, r] of row) row.set(id, r - minRow)
  }
  return row
}

/**
 * Computes component-local generation rows for a family graph using iterative partner/co-parent
 * alignment and chronological gravity while strictly enforcing row(child) >= row(parent) + 1.
 */
export function computeGenerations(people: readonly FamilyPerson[], edges: readonly FamilyEdge[]): Map<string, number> {
  if (people.length === 0) return new Map()
  const kin = kinOf(edges, new Set(people.map((person) => person.id)))
  const result = new Map<string, number>()
  for (const group of families(people, kin)) {
    const groupRows = generations(group, kin)
    for (const [id, r] of groupRows) result.set(id, r)
  }
  return result
}

const bornSort = (person: FamilyPerson) => person.born ?? person.died ?? Number.MAX_SAFE_INTEGER

// Each person as near as they can stand to where they want to be, one seat apart.
function seat(people: readonly FamilyPerson[], wishes: ReadonlyMap<string, number>, column: Map<string, number>) {
  const ordered = [...people].sort((left, right) => wishes.get(left.id)! - wishes.get(right.id)! || bornSort(left) - bornSort(right))
  const seats: number[] = []
  ordered.forEach((person, index) => seats.push(index === 0 ? wishes.get(person.id)! : Math.max(wishes.get(person.id)!, seats[index - 1] + 1)))
  const drift = ordered.reduce((total, person, index) => total + seats[index] - wishes.get(person.id)!, 0) / ordered.length
  ordered.forEach((person, index) => column.set(person.id, seats[index] - drift))
}

// Seats one family: rows from the top down near parents and partners, then from the bottom up
// near children, which pulls parents over the people they lead to.
function seatFamily(rows: readonly (readonly FamilyPerson[])[], kin: Kin): Map<string, number> {
  const column = new Map<string, number>()
  for (const row of rows) [...row].sort((left, right) => bornSort(left) - bornSort(right) || left.id.localeCompare(right.id)).forEach((person, index) => column.set(person.id, index))
  const sweep = (order: readonly (readonly FamilyPerson[])[], near: Map<string, string[]>) => {
    for (const row of order) {
      const wishes = new Map(row.map((person) => {
        const known = [...(near.get(person.id) ?? []), ...(kin.partners.get(person.id) ?? [])].map((id) => column.get(id)!)
        return [person.id, known.length > 0 ? known.reduce((total, value) => total + value, 0) / known.length : column.get(person.id)!]
      }))
      seat(row, wishes, column)
    }
  }
  for (let pass = 0; pass < ORDERING_PASSES; pass += 1) {
    sweep(rows, kin.parents)
    sweep([...rows].reverse(), kin.children)
  }
  sweep(rows, kin.parents)
  return column
}

// Closes the empty bands a family's seating leaves. Stepping by at most one seat keeps every order,
// and no two cards of a row, a seat or more apart, can come closer than one.
function closeEmptyColumns(column: ReadonlyMap<string, number>): Map<string, number> {
  const seats = [...new Set(column.values())].sort((left, right) => left - right)
  const closed = new Map<number, number>()
  seats.forEach((seat, index) => closed.set(seat, index === 0 ? seat : closed.get(seats[index - 1])! + Math.min(seat - seats[index - 1], 1)))
  return new Map([...column].map(([id, seat]) => [id, closed.get(seat)!]))
}

// Best chronological birth-equivalent year for ordering and era placement, inferring from reign
// or death when birth is unrecorded so rulers with partial dates stay in their era.
export function anchorYear(person: FamilyPerson): number | null {
  if (person.born !== undefined) return person.born
  if (person.reignStart !== undefined) return person.died !== undefined ? Math.min(person.died - 40, person.reignStart - 20) : person.reignStart - 25
  if (person.died !== undefined) return person.died - 45
  if (person.reignEnd !== undefined) return person.reignEnd - 35
  return null
}

export function endYearOf(person: FamilyPerson): number | null {
  if (person.died !== undefined) return person.died
  if (person.reignEnd !== undefined) return person.reignEnd
  if (person.reignStart !== undefined) return person.reignStart + 20
  if (person.born !== undefined) return person.born + 55
  return null
}

interface PlacedBandBox {
  x0: number
  x1: number
  y0: number
  y1: number
  start: number
  end: number
}

/**
 * Places a family chart: each connected family keeps its generations in rows, while disconnected
 * dynasties pack into compact era-banded lanes (reusing horizontal space across non-overlapping
 * vertical eras instead of marching diagonally). Truly undated components sit on a tidy horizontal
 * shelf below the dated bands.
 */
export function layoutFamily(graph: Pick<FamilyGraph, 'people' | 'edges'>): FamilyLayout {
  if (graph.people.length === 0) return { people: [], lines: [], width: FAMILY_CARD_WIDTH, height: FAMILY_CARD_HEIGHT }
  const kin = kinOf(graph.edges, new Set(graph.people.map((person) => person.id)))
  const rawGroups = families(graph.people, kin).map((people) => {
    const rows = generations(people, kin)
    const byRow = new Map<number, FamilyPerson[]>()
    for (const person of people) {
      const r = rows.get(person.id)!
      byRow.set(r, [...(byRow.get(r) ?? []), person])
    }
    const rowLists = [...byRow.keys()].sort((one, other) => one - other).map((row) => byRow.get(row)!)
    const column = closeEmptyColumns(seatFamily(rowLists, kin))
    const columns = [...column.values()]
    const minCol = minNumber(columns)
    const maxCol = maxNumber(columns)
    const widthCols = Math.ceil(maxCol - minCol) + 1
    const heightRows = maxNumber(rows.values()) + 1
    // Per-row horizontal extents [startCol, endCol) relative to minCol so narrow generations of a
    // tall dynasty leave neighboring lanes open for contemporaries.
    const rowSpans = new Map<number, [number, number]>()
    for (const person of people) {
      const r = rows.get(person.id)!
      const c = column.get(person.id)! - minCol
      const prev = rowSpans.get(r)
      rowSpans.set(r, prev ? [Math.min(prev[0], c), Math.max(prev[1], c + 1)] : [c, c + 1])
    }

    const anchors = people.map((person) => ({ person, year: anchorYear(person) })).filter((entry): entry is { person: FamilyPerson; year: number } => entry.year !== null)
    const ends = people.map((person) => endYearOf(person)).filter((year): year is number => year !== null)
    const start = anchors.length > 0 ? minBy(anchors, ({ person, year }) => year - rows.get(person.id)! * YEARS_PER_GENERATION) : null
    const end = start === null ? null : maxNumber(ends.length > 0 ? ends : [start], start + Math.max(0, heightRows - 1) * YEARS_PER_GENERATION + YEARS_PER_GENERATION)
    const tieKey = [...people].map((person) => person.id).sort()[0] ?? ''
    return { people, rows, column, minCol, widthCols, heightRows, rowSpans, start, end, tieKey }
  })

  const datedGroups = rawGroups
    .filter((group): group is typeof group & { start: number; end: number } => group.start !== null && group.end !== null)
    .sort((left, right) => left.start - right.start || right.people.length - left.people.length || left.tieKey.localeCompare(right.tieKey))
  const undatedGroups = rawGroups
    .filter((group) => group.start === null)
    .sort((left, right) => right.people.length - left.people.length || left.tieKey.localeCompare(right.tieKey))

  const widest = maxBy(rawGroups, (group) => group.widthCols, 1)
  // Keep compact horizontal lanes so multi-dynasty views stay readable without sprawling horizontally.
  const maxCols = Math.max(widest, Math.min(6, Math.max(4, Math.ceil(Math.sqrt(graph.people.length * 1.25)))))

  const cellWidth = FAMILY_CARD_WIDTH + COLUMN_GAP
  const rowStep = FAMILY_CARD_HEIGHT + ROW_GAP
  const placed = new Map<string, PlacedPerson>()
  const boxes: PlacedBandBox[] = []
  const rowOccupied = new Map<number, [number, number][]>()

  const canPlaceAt = (group: (typeof rawGroups)[number], colOffset: number, rowOffset: number) => {
    for (const [localRow, [spanStart, spanEnd]] of group.rowSpans) {
      const taken = rowOccupied.get(rowOffset + localRow)
      if (!taken) continue
      const x0 = colOffset + spanStart
      const x1 = colOffset + spanEnd
      if (taken.some(([a, b]) => x0 < b && x1 > a)) return false
    }
    return true
  }

  const commitGroup = (group: (typeof rawGroups)[number], colOffset: number, rowOffset: number) => {
    for (const [localRow, [spanStart, spanEnd]] of group.rowSpans) {
      const row = rowOffset + localRow
      const list = rowOccupied.get(row) ?? []
      list.push([colOffset + spanStart, colOffset + spanEnd])
      rowOccupied.set(row, list)
    }
    for (const person of group.people) {
      const localCol = group.column.get(person.id)! - group.minCol
      const localRow = group.rows.get(person.id)!
      placed.set(person.id, {
        ...person,
        x: (colOffset + localCol) * cellWidth,
        y: (rowOffset + localRow) * rowStep,
      })
    }
  }

  let maxDatedRow = 0
  for (const group of datedGroups) {
    // Strictly later eras sit strictly below earlier finished eras, freeing horizontal lanes to reuse col 0.
    let minRow = 0
    let alignedRow: number | null = null
    for (const box of boxes) {
      if (group.start > box.end) {
        minRow = Math.max(minRow, box.y1)
      } else {
        // Contemporaries within ~2 generations share the same era row; deeper overlaps align cleanly.
        const candidate = box.y0 + Math.floor(Math.max(0, group.start - box.start) / (YEARS_PER_GENERATION * 2))
        alignedRow = alignedRow === null ? candidate : Math.min(alignedRow, candidate)
      }
    }
    const startRow = alignedRow !== null ? Math.max(minRow, Math.min(alignedRow, maxDatedRow)) : minRow
    let chosenCol = 0
    let chosenRow = startRow
    let found = false
    for (let row = startRow; !found; row += 1) {
      const limitCol = Math.max(0, maxCols - group.widthCols)
      for (let col = 0; col <= limitCol; col += 1) {
        if (canPlaceAt(group, col, row)) {
          chosenCol = col
          chosenRow = row
          found = true
          break
        }
      }
    }
    commitGroup(group, chosenCol, chosenRow)
    boxes.push({
      x0: chosenCol,
      x1: chosenCol + group.widthCols,
      y0: chosenRow,
      y1: chosenRow + group.heightRows,
      start: group.start,
      end: group.end,
    })
    maxDatedRow = Math.max(maxDatedRow, chosenRow + group.heightRows)
  }

  // Place truly undated components on a tidy horizontal shelf below all dated era bands.
  let undatedY: number | undefined
  if (undatedGroups.length > 0) {
    const shelfStartRow = datedGroups.length > 0 ? maxDatedRow + 1 : 0
    if (datedGroups.length > 0) undatedY = shelfStartRow * rowStep
    let shelfCol = 0
    let shelfRow = shelfStartRow
    let shelfRowHeight = 0
    for (const group of undatedGroups) {
      if (shelfCol > 0 && shelfCol + group.widthCols > maxCols) {
        shelfRow += Math.max(1, shelfRowHeight)
        shelfCol = 0
        shelfRowHeight = 0
      }
      commitGroup(group, shelfCol, shelfRow)
      shelfCol += group.widthCols
      shelfRowHeight = Math.max(shelfRowHeight, group.heightRows)
    }
  }

  const lines: FamilyLine[] = []
  for (const edge of graph.edges) {
    if (edge.kind !== 'partner-of') continue
    const [one, other] = [placed.get(edge.subject), placed.get(edge.object)]
    if (!one || !other) continue
    const [near, far] = one.x <= other.x ? [one, other] : [other, one]
    lines.push({ key: `partner|${edge.subject}|${edge.object}`, kind: edge.kind, from: { x: near.x + FAMILY_CARD_WIDTH, y: near.y + FAMILY_CARD_HEIGHT / 2 }, to: { x: far.x, y: far.y + FAMILY_CARD_HEIGHT / 2 } })
  }
  // One line to each child, from between the parents.
  for (const [child, parents] of kin.parents) {
    const to = placed.get(child)!
    const from = parents.map((id) => placed.get(id)!)
    const x = from.reduce((total, parent) => total + parent.x, 0) / from.length + FAMILY_CARD_WIDTH / 2
    const y = maxBy(from, (parent) => parent.y) + FAMILY_CARD_HEIGHT
    lines.push({ key: `child|${child}`, kind: 'parent-of', from: { x, y }, to: { x: to.x + FAMILY_CARD_WIDTH / 2, y: to.y } })
  }

  const allPlaced = [...placed.values()]
  const width = maxBy(allPlaced, (person) => person.x + FAMILY_CARD_WIDTH, FAMILY_CARD_WIDTH)
  const height = maxBy(allPlaced, (person) => person.y + FAMILY_CARD_HEIGHT, FAMILY_CARD_HEIGHT)

  return {
    people: allPlaced,
    lines,
    width,
    height,
    ...(undatedY !== undefined ? { undatedY } : {}),
  }
}

function compactYearRange(from: number, to: number, formatYear: (year: number) => string): string {
  if (from === to) return formatYear(from)
  const start = formatYear(from)
  const end = formatYear(to)
  const startSpace = start.lastIndexOf(' ')
  const endSpace = end.lastIndexOf(' ')
  if (startSpace > 0 && endSpace > 0 && start.slice(startSpace) === end.slice(endSpace)) {
    return `${start.slice(0, startSpace)}–${end}`
  }
  return `${start}–${end}`
}

/** Honest header summary for an office's succession, accounting explicitly for undated tenures. */
export function formatOfficeSpan(
  line: Pick<OfficeSuccession, 'holders'>,
  range: { from?: number; to?: number },
  formatYear: (year: number) => string,
): string {
  const dated = line.holders.flatMap((holder) => [holder.start?.year, holder.end?.year]).filter((year): year is number => year !== undefined)
  const undated = line.holders.filter((holder) => !holder.start && !holder.end).length
  const from = range.from ?? (dated.length > 0 ? minNumber(dated) : null)
  const to = range.to ?? (dated.length > 0 ? maxNumber(dated) : null)
  const count = `${line.holders.length.toLocaleString('en-US')} ${line.holders.length === 1 ? 'holder' : 'holders'}`
  const span = from !== null && to !== null
    ? compactYearRange(from, to, formatYear)
    : undated > 0
      ? 'Dates not recorded'
      : null
  const undatedPart = undated > 0 && from !== null && to !== null ? `+${undated.toLocaleString('en-US')} undated` : null
  return [count, span, undatedPart, 'Incomplete in places (Wikidata)'].filter((part): part is string => part !== null).join(' · ')
}

/** "1073 to 1085", "from 1073", "until 1085", or null when nothing is recorded. */
export function tenureLabel(start: LineageDate | undefined, end: LineageDate | undefined, formatYear: (year: number) => string): string | null {
  if (start && end) return start.year === end.year ? formatYear(start.year) : `${formatYear(start.year)} to ${formatYear(end.year)}`
  if (start) return `from ${formatYear(start.year)}`
  if (end) return `until ${formatYear(end.year)}`
  return null
}

/** The year a holder is best seen on the map: the middle of their time, else its one known edge. */
export function tenureYear(holder: { start?: LineageDate; end?: LineageDate }): number | null {
  if (holder.start && holder.end) return Math.round((holder.start.year + holder.end.year) / 2)
  return holder.start?.year ?? holder.end?.year ?? null
}

/** Two or more house names read one colour and shape each, in the order they first appear. */
export function houseMarks(people: readonly { houses: readonly string[] }[]): ReadonlyMap<string, number> {
  const marks = new Map<string, number>()
  for (const person of people) {
    for (const house of person.houses) if (!marks.has(house)) marks.set(house, marks.size)
  }
  return marks
}
